import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { ChatEvents, ChatHistory, ChatStreamState } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1)) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) throw new Error('Isolated loopback TEST_DATABASE_URL required');

type HistoryEntry = { user: string; assistant: string };
type JevRequest = { state: { surface: string; history: HistoryEntry[] }; questions: { activity: { criteria: Record<string, string> } } };

// One actual Responses SSE reply, completed immediately so a second user turn can be admitted.
function modelReply(response: ServerResponse) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  let sequence = 0;
  const emit = (value: object) => response.write('data: ' + JSON.stringify({ ...value, sequence_number: sequence++ }) + '\n\n');
  const text = '我在听。', item = { id: 'msg-face', type: 'message', role: 'assistant', status: 'in_progress', phase: 'final_answer', content: [] };
  const completed = { ...item, status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
  emit({ type: 'response.created', response: { id: 'resp-face', object: 'response', status: 'in_progress', output: [] } });
  emit({ type: 'response.output_item.added', output_index: 0, item });
  emit({ type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: text });
  emit({ type: 'response.output_item.done', output_index: 0, item: completed });
  emit({ type: 'response.completed', response: { id: 'resp-face', object: 'response', status: 'completed', output: [completed] } });
  response.end();
}

async function until(predicate: () => boolean | Promise<boolean>, message: string | (() => string)) {
  const end = Date.now() + 5000;
  while (!await predicate()) {
    if (Date.now() >= end) assert.fail(typeof message === 'string' ? message : message());
    await delay(40);
  }
}

test('every accepted chat input reaches Jev under load and only the latest face reaches the client', async t => {
  const first = '今天有点难过。', second = '明天一起玩捉迷藏。';
  const blockers = Array.from({ length: 4 }, (_, i) => '今天第' + (i + 1) + '次见面。');
  const fixtureInputs = new Set([...blockers, first, second]);
  const calls: HistoryEntry[][] = [], held = new Map<string, () => void>();
  const upstream = createServer((request, response) => { void (async () => {
    let body = '';
    for await (const chunk of request) body += chunk.toString();
    if (request.url === '/v1/responses') return modelReply(response);
    if (request.method !== 'POST' || request.url !== '/v1/systemone') { response.writeHead(404).end(); return; }
    const { state, questions } = JSON.parse(body) as JevRequest;
    assert.equal(state.surface, 'chat_expression');
    const user = state.history.at(-1)!.user;
    // A shared integration database may still have queued synthetic turns from other suites.
    if (fixtureInputs.has(user)) calls.push(state.history);
    const key = user === first ? 'sad' : user === second ? 'playful' : 'curious';
    const keys = Object.keys(questions.activity.criteria);
    assert.ok(keys.includes(key), 'expected Jev candidate ' + key);
    const answer = () => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      answers: { activity: { type: 'choice', choice: key, confidence: 1,
        probabilities: Object.fromEntries(keys.map(k => [k, Number(k === key)])) } },
    }));
    if (blockers.includes(user) || user === first) held.set(user, answer);
    else answer();
  })().catch(() => response.destroy()); });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  });
  const address = upstream.address();
  assert.ok(address && typeof address !== 'string');
  const provider = 'http://127.0.0.1:' + address.port + '/v1';
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173',
    TOKEN_HUB_API_KEY: 'synthetic', PET_CHAT_ENABLED: 'true' });
  config.jev!.baseUrl = provider;
  config.chat!.baseUrl = provider;
  let app = await createApp(config);
  const release = (user: string) => { held.get(user)?.(); held.delete(user); };
  try {
    await app.listen(0, '127.0.0.1');
    let base = await app.getUrl() + '/v1/';
    async function api<T>(path: string, status: number, token?: string, body?: object, key?: string): Promise<T> {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(8000),
        headers: { 'X-Wanpet-Chat-Faces': '2', ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      assert.equal(response.status, status, path);
      return await response.json() as T;
    }
    async function owner() {
      const auth = await api<{ accessToken: string }>('auth/register', 201, undefined,
        { email: randomUUID() + '@example.test', username: '测试主人', password: 'synthetic password 123' });
      await api('me/initialize', 201, auth.accessToken, {}, randomUUID());
      return auth.accessToken;
    }
    const send = (token: string, text: string, key = randomUUID()) =>
      api<{ id: string }>('me/pet/chat', 202, token, { text, surface: 'interior' }, key);
    const people = await Promise.all(Array.from({ length: 5 }, owner));
    const subject = people[4]!;
    await Promise.all(blockers.map((text, i) => send(people[i]!, text)));
    await until(() => blockers.every(text => held.has(text)), 'four different pet selections must be in flight');

    const key = randomUUID();
    const [one, replay] = await Promise.all([send(subject, first, key), send(subject, first, key)]);
    assert.equal(one.id, replay.id);
    await until(async () => (await api<ChatEvents>('me/pet/chat/' + one.id + '/events', 200, subject)).turn.status === 'completed',
      'assistant text should finish while all expression selectors are occupied');
    const two = await send(subject, second);
    const pendingHistory = await api<ChatHistory>('me/pet/chat', 200, subject);
    const stream = await fetch(base + 'me/pet/chat/' + two.id + '/stream', { signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + subject, 'X-Wanpet-Chat-Faces': '2' } });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type')!, /text\/event-stream/);
    blockers.forEach(release);
    const frames = await stream.text();
    assert.match(frames, /event: done/);
    const states = frames.split('\n\n').filter(frame => frame.includes('event: state')).map(frame =>
      JSON.parse(frame.split('\n').find(line => line.startsWith('data: '))!.slice(6)) as ChatStreamState);
    assert.ok(states.some(state => state.pending.expression));
    assert.equal(states.at(-1)?.expression?.key, 'playful');
    assert.equal(states.at(-1)?.pending.expression, false);

    // Newer and older jobs may start on different worker ticks.
    await until(() => calls.length >= blockers.length + 2, () =>
      'Jev missed an accepted user input; observed: ' + calls.map(history => history.at(-1)!.user).join(', '));
    const lastUsers = calls.map(history => history.at(-1)!.user);
    assert.deepEqual([...lastUsers].sort(), [...blockers, first, second].sort(), 'Jev must receive every distinct accepted turn exactly once, including the older queued input');
    assert.deepEqual(calls.find(history => history.at(-1)!.user === first), [{ user: first, assistant: '' }]);
    assert.deepEqual(calls.find(history => history.at(-1)!.user === second),
      [{ user: first, assistant: '我在听。' }, { user: second, assistant: '' }]);
    const pendingRevision = states.find(state => state.pending.expression)?.expressionRevision;
    const settledRevision = states.at(-1)?.expressionRevision;
    assert.equal(pendingHistory.pendingExpressionTurnId, two.id);
    assert.equal(pendingHistory.expressionRevision, pendingRevision);
    assert.ok(typeof pendingRevision === 'number' && typeof settledRevision === 'number' && settledRevision > pendingRevision);

    // The older result returns after the newer face reached SSE. A graceful restart drains
    // in-flight model writes before we check which face was actually persisted.
    release(first);
    const oldStream = await fetch(base + 'me/pet/chat/' + one.id + '/stream', { signal: AbortSignal.timeout(6000),
      headers: { Authorization: 'Bearer ' + subject, 'X-Wanpet-Chat-Faces': '2' } });
    assert.equal(oldStream.status, 200);
    assert.match(await oldStream.text(), /event: done/);
    await app.close();
    app = await createApp(config);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/v1/';
    const history = await api<ChatHistory>('me/pet/chat', 200, subject);
    assert.deepEqual(history.turns.map(turn => turn.id), [one.id, two.id]);
    assert.equal(history.expression?.key, 'playful');
    assert.equal(history.expressionRevision, settledRevision);
    assert.equal(history.pendingExpressionTurnId, null);
    assert.equal((await api<ChatHistory>('me/pet/chat', 200, people[0])).expression?.key, 'curious');
  } finally {
    for (const user of held.keys()) release(user);
    await app.close();
  }
});
