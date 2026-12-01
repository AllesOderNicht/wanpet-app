const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const {observation} = require('./record.cjs');
const {providers} = require('./providers.cjs');
const {replayWorld, HOUR, DAY, CITY, TIMEZONE} = require('./world.cjs');

const durationMs = 8 * HOUR;
const stepMs = 12 * HOUR;
const root = path.resolve(__dirname, '../..');
const assets = path.join(root, '.tools/life-year');
const backend = name => require(path.join(root, 'apps/server/dist', name));
const messages = [
  '初次见面，我给你取名叫栗枝。我喜欢地质、观云和野生动物，请记住。你想待在小屋的什么地方？',
  '今天我只想在窗边静静坐一会儿。你最近观察到什么？',
  '如果窗外天气突然变了，你通常会先去看看窗户，还是回窝里？',
  '还记得我喜欢研究什么吗？有实际见闻的话，可以聊聊，说不记得也没关系。',
  '我把一根干净的小树枝放在窗台，先不要碰。你觉得它像什么？',
  '想请你陪我在屋里放松一下。你可以选择继续忙自己的事。',
  '如果你觉得有意思，可以聊聊这段时间真正发生过的一件事。',
  '今天我特别期待听到你的好消息。你会用什么神情告诉我？',
  '天冷的时候我喜欢热茶，请记住这个小习惯。你呢？',
  '有想到过一次小小的出门吗？请先说说你自己的想法。',
  '我现在只想聊聊天，暂时不安排出门。最近的小屋还好吗？',
  '如果要留一封短短的信给将来的我们，你会写哪一句？',
];

function safeError(error) {
  return String(error?.message ?? error).replace(/(?:Bearer\s+|sk-)[^\s"']+/gi, '[redacted]')
    .replace(/(?:mysql|postgres(?:ql)?):\/\/[^\s"']+/gi, '[redacted]').slice(0, 500);
}

async function main() {
  const directory = path.resolve(process.env.WANPET_YEAR_DIR ?? '');
  assert.equal(path.dirname(directory), assets);
  const runId = path.basename(directory);
  assert.match(runId, /^[a-f0-9]{32}$/);
  const target = new URL(process.env.DATABASE_URL);
  assert.equal(target.hostname, 'localhost');
  assert.equal(target.pathname, '/wanpet_test_year_' + runId);
  assert.equal(target.protocol, 'mysql:');
  assert.equal(target.searchParams.get('socket'), '/tmp/mysql.sock');
  assert.ok(!target.password);
  assert.equal(fs.readFileSync(path.join(directory, 'database'), 'utf8').trim(), target.pathname.slice(1));
  const {loadConfig} = backend('config');
  const config = loadConfig({...process.env, PORT: process.env.WANPET_YEAR_PORT ?? '3198', HOST: '127.0.0.1',
    NODE_ENV: 'test', COS_BUCKET: undefined, COS_REGION: undefined, COS_SECRET_ID: undefined, COS_SECRET_KEY: undefined, CLIENT_ORIGIN: 'http://localhost:5173', PET_LEGACY_LIFETIME_PERCENT: '0',
    PET_BIRTH_ROLLOUT_PERCENT: '100', PET_CHAT_ENABLED: 'true', PET_EVENTS_ENABLED: 'true',
    PET_WEATHER_ENABLED: 'true', PET_MEDIA_DIR: path.join(directory, 'media'), PET_ART_GENERATION_ENABLED: 'true',
    MEM0_DATABASE_URL: undefined});
  assert.ok(config.jev && config.chat && config.eventAuthor && config.teamoArt && config.petArt,
    'Live Jev, text, TeamoRouter and art budget must be configured');
  assert.equal(config.jev.model, 'jev-1.14');
  assert.equal(config.chat.model, 'claude-haiku-5.5');
  assert.equal(config.eventAuthor.model, 'claude-haiku-5.5');
  assert.equal(config.jev.baseUrl, 'https://us-api.tokenhub.com/v1');
  assert.ok(config.petArt.dailyBudgetFen >= config.petArt.unitReserveFen * 2);
  assert.ok(config.port > 1024);

  let gameNow = Math.ceil(Date.now() / 1000) * 1000 + 60_000;
  const {record, write, sample, snapshot, records, close} = observation(directory, () => gameNow);
  let status = 'starting', step = 0, expectedSteps = null, petId, accountId, startedRealAt, dueRealAt, lifetime, error;
  let app, db, utterances;
  const billing = providers(record, config);
  const database = backend('database');
  database.databaseNow = async () => new Date(gameNow);
  billing.instrument(backend('pet-agent').OpenAIPetAgent);
  const {createApp} = backend('bootstrap');
  const {LifetimeService} = backend('pet-lifetime');
  const {PetBirthService} = backend('pet-birth');
  const {EnvironmentService} = backend('environment');
  const {CompanionService} = backend('companion-service');
  const {BehaviorScheduler} = backend('behavior-scheduler');
  const {LifeEventsService} = backend('life-events');
  const {UtteranceService} = backend('utterances');
  const {parseBulletins} = backend('pet-world');
  const {monthBoundary} = backend('lifetime-rules');
  const world = replayWorld({weatherPath: path.join(assets, 'shanghai-weather.json'), newsPath: path.join(assets, 'usgs-world.json'),
    anchor: gameNow, maximumLifeMs: monthBoundary(new Date(gameNow), TIMEZONE, 12).getTime() - gameNow,
    now: () => gameNow, parseBulletins, record});
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  const checkpoint = () => write('progress.json', {
    runId, status, pid: process.pid, api: 'http://127.0.0.1:' + config.port + '/v1',
    realUpdatedAt: new Date().toISOString(), startedRealAt, dueRealAt, step, expectedSteps,
    gameAt: new Date(gameNow).toISOString(), petId, lifetime, timelineRecords: records.length, providerCalls: billing.counts, error,
  });
  const work = new Map();
  const tasks = new Set();
  function lane(name, action) {
    if (work.has(name)) return work.get(name);
    const promise = Promise.resolve().then(action).catch(error => {
      record('lane_error', {lane: name, error: safeError(error)});
    }).finally(() => { work.delete(name); tasks.delete(promise); });
    tasks.add(promise);
    work.set(name, promise);
    return promise;
  }

  let token;
  const base = 'http://127.0.0.1:' + config.port + '/v1';
  async function request(method, endpoint, body, operation) {
    const headers = {...(token ? {Authorization: 'Bearer ' + token} : {})};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = createHash('sha256').update(runId + ':' + (operation ?? step) + ':' + endpoint + ':' + JSON.stringify(body)).digest('hex');
    }
    const res = await fetch(base + endpoint, {method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000)});
    const response = res.status === 204 ? null : await res.json();
    if (!res.ok) {
      const code = response?.code ?? 'UNEXPECTED_RESPONSE';
      record('api_error', {method, endpoint, status: res.status, code, requestId: res.headers.get('x-request-id')});
      throw Object.assign(new Error(code), {status: res.status, code});
    }
    return response;
  }

  const seenCards = new Set();
  let cardIndex = 0;
  let lastTripMonth = 0;
  async function ownerActions(scheduled) {
    const prefix = '/me/pets/' + petId;
    lifetime = await request('GET', prefix + '/lifetime');
    if (lifetime.diedAt) return;
    const eligible = at => !at || Date.parse(at) <= gameNow;
    const care = async action => {
      lifetime = await request('POST', prefix + '/lifetime/care', {action});
      record('owner_care', {action, health: lifetime.health, food: lifetime.portions, fullness: lifetime.fullness});
    };
    if (lifetime.health <= 80 && eligible(lifetime.nextTendAt)) await care('tend');
    if (eligible(lifetime.nextForageAt)) await care('forage');
    if (lifetime.portions <= 1 && lifetime.inventoryFood) {
      lifetime = await request('POST', prefix + '/lifetime/care', {action: 'stock', portions: 1});
      record('owner_care', {action: 'stock', health: lifetime.health, food: lifetime.portions, fullness: lifetime.fullness});
    }

    const {snapshot} = await request('GET', prefix + '/events');
    const cards = snapshot.events.filter(card => card.status === 'open').reverse();
    for (const card of cards) {
      if (seenCards.has(card.id)) continue;
      seenCards.add(card.id);
      const branch = cardIndex++ % 3;
      if (branch === 2 || !card.options[0]?.id) {
        record('owner_leaves_event_open', {eventId: card.id, deadline: card.expiresAt});
        continue;
      }
      const input = branch === 0 ? {optionId: card.options[0].id} : {text: '我先陪你安静看一会儿，再让你自己决定接下来怎么做。'};
      const result = await request('POST', prefix + '/events/' + card.id + '/respond', {
        version: 'v0.9.1', action: {name: 'respond', surfaceId: card.id, sourceComponentId: 'root',
          timestamp: new Date().toISOString(), context: {expectedRevision: card.revision, ...input}},
      }, card.id);
      record('owner_event_response', {eventId: card.id, ...input, result});
    }
    if (scheduled % 14 === 1) {
      const text = messages[Math.floor(scheduled / 14) % messages.length];
      const reply = await request('POST', '/me/pet/chat', {text, surface: 'interior'});
      record('owner_chat', {turnId: reply.id, text});
    }
    const save = await request('GET', '/me/snapshot');
    if (save.activeTrip?.status === 'READY_TO_CLAIM') {
      await request('POST', '/me/trips/' + save.activeTrip.id + '/claim', {});
      record('owner_trip_claim', {tripId: save.activeTrip.id});
    } else if (!save.activeTrip && lifetime.month !== lastTripMonth && scheduled % 7 === 0 && save.inventory.some(v => v.itemId === 'test_food' && v.quantity > 0)) {
      const trip = await request('POST', '/me/trips', {loadoutItemIds: ['test_food'], expectedRevision: save.revision});
      lastTripMonth = lifetime.month;
      record('owner_trip_departure', {trip: trip.trip, month: lastTripMonth});
    }
    record('body_snapshot', {lifetime});
  }

  let heartbeat;
  try {
    app = await createApp(config);
    db = app.get(database.Database);
    assert.equal(await db.account.count(), 0, 'A new empty observation database is required');
    const environment = app.get(EnvironmentService);
    environment.transport = world.forecast;
    const birth = app.get(PetBirthService);
    const bodies = app.get(LifetimeService);
    const events = app.get(LifeEventsService);
    const scheduler = new BehaviorScheduler(app.get(CompanionService));
    utterances = app.get(UtteranceService);
    await app.listen(config.port, '127.0.0.1');
    await request('GET', '/ready');
    record('environment_ready', {runId, backend: 'NestJS + MySQL', weather: 'Open-Meteo Shanghai archive',
      world: 'USGS magnitude >= 6 archive', archiveOffsetMs: world.archiveOffsetMs, archiveStart: world.sourceAnchor,
      archivedEarthquakes: world.archivedEarthquakes,
      durationMs, stepMs});
    const email = 'wanpet-year-' + runId.slice(0, 10) + '@example.test';
    const password = 'PetYear!' + randomUUID();
    const auth = await request('POST', '/auth/register', {email, username: '栗枝的主人', password});
    token = auth.accessToken;
    accountId = auth.account.id;
    write('simulator-login.private.json', {api: base, email, password});
    await request('POST', '/me/environment', {expectedRevision: 0, timezone: TIMEZONE, city: CITY});
    const initial = await request('POST', '/me/pet-birth', {timezone: TIMEZONE,
      text: '一只名叫栗枝的原创小猫。栗棕色，白色尾尖，左耳有一块浅金色小斑，胸口有小小奶油色月牙。自然四足、柔和水彩簿册。个性细心，愿意观察窗外天气。'});
    petId = initial.petId;
    status = 'birth_generating';
    record('birth_requested', {petId, origin: 'public HTTP registration and birth'});
    checkpoint();
    heartbeat = setInterval(() => {
      void lane('recorder', async () => { await sample(db, petId, accountId); checkpoint(); });
      void lane('billing', billing.reconcile);
    }, 5000);

    for (let attempt = 0; attempt < 6 && !stopping; attempt++) {
      gameNow = Math.max(gameNow, Date.now());
      await birth.tick(accountId);
      const state = await request('GET', '/me/pet-birth');
      record('birth_status', {state, attempt: attempt + 1});
      if (state.status === 'ready') break;
      if (state.status === 'failed' && ['ART_INVALID_FRAMES', 'ART_INVALID_BASE'].includes(state.error) && attempt < 5) {
        await request('POST', '/me/pet-birth/retry', {}, 'birth-retry-' + attempt);
      } else if (state.status === 'failed') throw new Error(state.error ?? 'BIRTH_FAILED');
      await sleep(1000);
    }
    if (stopping) throw new Error('Observation interrupted before birth');
    const state = await request('GET', '/me/pet-birth');
    assert.equal(state.status, 'ready');
    lifetime = await request('GET', '/me/pets/' + petId + '/lifetime');
    const born = Date.parse(lifetime.bornAt);
    const anniversary = Date.parse(lifetime.anniversaryAt);
    expectedSteps = Math.ceil((anniversary - born) / stepMs);
    const monotonicStart = performance.now();
    startedRealAt = new Date().toISOString();
    dueRealAt = new Date(Date.parse(startedRealAt) + durationMs).toISOString();
    status = 'observing';
    record('year_started', {startedRealAt, dueRealAt, bornAt: lifetime.bornAt, anniversaryAt: lifetime.anniversaryAt,
      expectedSteps, intervalMs: durationMs / expectedSteps});
    checkpoint();

    for (step = 0; step <= expectedSteps && !stopping; step++) {
      const deadline = monotonicStart + step * durationMs / expectedSteps;
      while (!stopping && performance.now() < deadline) await sleep(Math.min(1000, Math.max(1, deadline - performance.now())));
      if (stopping) break;
      gameNow = Math.min(anniversary, born + step * stepMs);
      record('clock_step', {step, expectedSteps, wallDriftMs: Math.round(performance.now() - deadline)});
      await world.publish(db);
      await bodies.tick(accountId);
      const ownerAndDecision = lane('owner', async () => {
        await ownerActions(step);
        if (lifetime.diedAt) return;
        await lane('decision', () => scheduler.tick());
        await Promise.all([lane('events', () => events.tick()), lane('utterances', () => utterances.tick())]);
      });
      void lane('art', () => birth.tick(accountId));
      if (step >= expectedSteps) {
        await ownerAndDecision;
        lifetime = await request('GET', '/me/pets/' + petId + '/lifetime');
        break;
      }
    }

    status = 'settling';
    checkpoint();
    if (stopping) throw new Error('Observation interrupted');
    await Promise.allSettled([...tasks]);
    await bodies.tick(accountId);
    await events.tick();
    await billing.reconcile();
    lifetime = await request('GET', '/me/pets/' + petId + '/lifetime');
    const memorial = {
      lifetime, appearances: await request('GET', '/me/pets/' + petId + '/appearances'),
      chat: await request('GET', '/me/pet/chat'), events: await request('GET', '/me/pets/' + petId + '/events'),
    };
    status = lifetime.diedAt === lifetime.anniversaryAt && lifetime.months.length === 12 ? 'complete' : 'ended_early';
    record('year_finished', {status, memorial, elapsedWallMs: Math.round(performance.now() - monotonicStart)});
  } catch (cause) {
    status = 'failed';
    error = safeError(cause);
    record('run_error', {error});
    process.exitCode = 1;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    await Promise.allSettled([...tasks]);
    if (db) {
      try { await sample(db, petId, accountId); } catch (cause) { record('sample_error', {error: safeError(cause)}); }
    }
    const costs = billing.costs();
    write('costs.json', costs);
    write('pet-life.json', {schemaVersion: 1, runId, status, startedRealAt, dueRealAt, observedRealAt: new Date().toISOString(),
      petId, lifetime, world: {timezone: TIMEZONE, city: CITY, archiveOffsetMs: world.archiveOffsetMs,
        archiveStart: world.sourceAnchor, archivedEarthquakes: world.archivedEarthquakes},
      cost: costs, ...snapshot(), timeline: records, error});
    checkpoint();
    await utterances?.close();
    await app?.close();
    close();
  }
}
void main().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
