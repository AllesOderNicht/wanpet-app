const {AsyncLocalStorage} = require('node:async_hooks');
const {randomUUID} = require('node:crypto');

const rates = {
  'jev-1.14': {input: 0.042, cached: 0.042, output: 0, source: 'https://tokenhub.com/models/jev-1-14'},
  'claude-haiku-5.5': {input: 0.1, cached: 0.01, output: 0.5, source: 'https://tokenhub.com/models/claude-haiku-5-5'},
};
const caps = {jev: 1050, text: 450, art: 48};

function estimateTokenHub(model, usage) {
  const rate = rates[model];
  const input = usage?.input_tokens ?? usage?.prompt_tokens;
  if (!rate || !Number.isFinite(input)) return null;
  const cached = Math.min(input, usage?.cached_input_tokens ?? usage?.cached_read_tokens ?? 0);
  const output = usage?.output_tokens ?? usage?.completion_tokens ?? 0;
  return ((input - cached) * rate.input + cached * rate.cached + output * rate.output) / 1_000_000;
}

function providers(record, config) {
  const nativeFetch = globalThis.fetch;
  const context = new AsyncLocalStorage();
  const attempts = [];
  const counts = {jev: 0, text: 0, art: 0};
  const pendingArt = new Map();
  const bills = new Map();
  const tokenHost = new URL(config.jev.baseUrl).origin;
  const artHost = new URL(config.teamoArt.baseUrl).origin;
  const requestIds = new Map();

  async function observedFetch(input, init) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = init?.method ?? input.method ?? 'GET';
    const kind = method.toUpperCase() !== 'POST' ? null
      : url.origin === artHost && /^\/v1\/images\/(generations|edits)$/.test(url.pathname) ? 'art'
      : url.origin === tokenHost && /\/systemone$/.test(url.pathname) ? 'jev'
      : url.origin === tokenHost && /\/responses$/.test(url.pathname) ? 'text'
      : null;
    if (!kind) return nativeFetch(input, init);
    if (counts[kind] >= caps[kind]) {
      record('provider_budget_rejected', {family: kind, limit: caps[kind]});
      throw new Error('LIFE_YEAR_PROVIDER_CALL_CAP');
    }
    counts[kind]++;
    const body = typeof init?.body === 'string' ? init.body : null;
    const model = body ? JSON.parse(body).model : kind === 'art' ? 'gpt-image-2.6-flare' : null;
    const id = randomUUID();
    const ctx = context.getStore();
    if (ctx) ctx.attemptId = id;
    const headers = new Headers(init?.headers ?? input.headers);
    const trace = {id, provider: kind === 'art' ? 'TeamoRouter' : 'TokenHub', family: kind, model,
      endpoint: url.pathname, purpose: ctx?.purpose, clientRequestId: headers.get('x-client-request-id'), startedRealAt: new Date().toISOString()};
    attempts.push(trace);
    requestIds.set(id, trace);
    record('provider_dispatch', trace);
    const start = performance.now();
    try {
      const response = await nativeFetch(input, init);
      trace.status = response.status;
      trace.latencyMs = Math.round(performance.now() - start);
      trace.requestId = response.headers.get('x-request-id') ?? response.headers.get('request-id');
      record('provider_headers', {id, status: trace.status, requestId: trace.requestId, latencyMs: trace.latencyMs});
      if (kind === 'art' && trace.requestId && /^[a-zA-Z0-9_-]{1,128}$/.test(trace.requestId)) {
        pendingArt.set(trace.requestId, {trace, next: Date.now() + 3000, tries: 0});
      }
      if (kind === 'jev' && response.ok) {
        const copy = response.clone();
        void copy.json().then(data => {
          if (data.usage) {
            trace.usage = data.usage;
            record('provider_usage', {id, usage: data.usage});
          }
        }).catch(() => {});
      }
      return response;
    } catch (error) {
      trace.error = error.cause?.code ?? error.name;
      record('provider_transport_error', {id, error: trace.error});
      throw error;
    }
  }

  function instrument(Agent) {
    const run = Agent.prototype.run;
    Agent.prototype.run = async function (input) {
      this.client.fetch = observedFetch;
      const ctx = {purpose: input.purpose ?? 'chat', attemptId: null};
      return context.run(ctx, () => run.call(this, {...input, usage: value => {
        if (ctx.attemptId) {
          const trace = requestIds.get(ctx.attemptId);
          trace.usage = value;
          record('provider_usage', {id: ctx.attemptId, usage: value});
        }
        input.usage?.(value);
      }}));
    };
  }

  async function reconcile() {
    for (const [requestId, entry] of pendingArt) {
      if (entry.next > Date.now()) continue;
      entry.tries++;
      entry.next = Date.now() + Math.min(300_000, 5000 * 2 ** Math.min(entry.tries, 6));
      try {
        const response = await nativeFetch(config.teamoArt.baseUrl + '/billing/requests/' + encodeURIComponent(requestId),
          {headers: {Authorization: 'Bearer ' + config.teamoArt.apiKey}, redirect: 'error', signal: AbortSignal.timeout(8000)});
        const bill = await response.json();
        if (response.ok && bill.request_id === requestId && typeof bill.amount?.value === 'string' && /^\d+(\.\d+)?$/.test(bill.amount.value)) {
          const item = {id: entry.trace.id, clientRequestId: entry.trace.clientRequestId, requestId, amount: bill.amount, usage: bill.usage, model: bill.model};
          bills.set(requestId, item);
          pendingArt.delete(requestId);
          record('provider_bill', item);
        }
      } catch { /* The next read retries only billing, never a generation. */ }
    }
  }

  function costs() {
    const confirmed = [...bills.values()];
    const totals = {};
    for (const item of confirmed) {
      const [whole, fraction = ''] = item.amount.value.split('.');
      const units = BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, '0').slice(0, 8));
      totals[item.amount.currency] = (totals[item.amount.currency] ?? 0n) + units;
    }
    const artTotals = Object.fromEntries(Object.entries(totals).map(([currency, units]) =>
      [currency, (units / 100_000_000n).toString() + '.' + (units % 100_000_000n).toString().padStart(8, '0')]));
    const tokenHub = attempts.filter(a => a.provider === 'TokenHub')
      .map(a => ({...a, estimateUsd: estimateTokenHub(a.model, a.usage)}));
    return {caps, counts: {...counts}, teamoRouter: {confirmed, totals: artTotals,
      unresolved: attempts.filter(a => a.family === 'art' && !bills.has(a.requestId))},
    tokenHub: {billingStatus: 'usage_based_estimate', rates, calls: tokenHub,
      estimateUsd: tokenHub.reduce((sum, item) => sum + (item.estimateUsd ?? 0), 0),
      withoutUsage: tokenHub.filter(item => item.estimateUsd === null).length}};
  }

  globalThis.fetch = observedFetch;
  return {instrument, reconcile, costs, counts};
}

module.exports = {providers, estimateTokenHub};
