import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { Database, databaseNow } from '../src/database';
import { GameService } from '../src/service';
import { CompanionService } from '../src/companion-service';
import { ImportantMemoryService } from '../src/important-memory';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { BehaviorScheduler } from '../src/behavior-scheduler';
import { JevDecisions } from '../src/jev';
import { GenerationWorkflow } from '../src/generation-workflow';
import { EnvironmentService } from '../src/environment';
import { createLifetime } from '../src/pet-lifetime';
import { HOUR } from '../src/lifetime-rules';
import type { CatState } from '../src/cat-life';
import type { AgentRequest } from '../src/pet-agent';
import type { ContentManifest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
const wait = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 150; i++) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error('Test did not reach a terminal state'); };

test('server-owned companion acceptance', { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'wanpet-companion-test-'));
  const config = { ...loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173', TOKEN_HUB_API_KEY: 'synthetic', PET_CHAT_ENABLED: 'true' }), mediaRoot: root };
  const app = await createApp(config);
  app.get(ChatExpressions).selector = async () => 'calm';
  const db = app.get(Database), game = app.get(GameService), companion = app.get(CompanionService), memory = app.get(ImportantMemoryService), chats = app.get(ChatService), jev = app.get(JevDecisions);
  let behavior = 'hold', modelCalls = 0;
  jev.select = async (context, candidates) => {
    modelCalls++;
    const choice = Object.entries(candidates).find(([, c]) => behavior === 'hold' ? c.kind === 'hold' : behavior === 'happy' ? c.kind === 'mood' && c.mood === 'happy' : c.kind === 'action' && c.semanticKey === behavior)?.[0];
    return { choice, request: { synthetic: true, context, candidates }, response: { choice }, error: choice ? null : 'NO_CANDIDATE', httpStatus: 200, latencyMs: 1 };
  };
  let agent: (input: AgentRequest) => Promise<void> = async input => { await input.text('陪你待一会儿。'); };
  chats.agent = { run: input => agent(input) };
  await app.listen(0, '127.0.0.1');
  const account = await game.register(`companion_${randomUUID()}@example.test`, '小陈', 'companion test password 123');
  const identity = await game.authenticate('Bearer ' + account.accessToken), initial = (await game.initialize(identity, 'init')).snapshot, petId = initial.pet.id;
  const http = async (path: string, body?: unknown, token = account.accessToken) => {
    const response = await fetch(await app.getUrl() + '/v1/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  const send = async (text: string) => {
    const submitted = await chats.submit(identity, randomUUID(), { text, surface: 'interior' }) as { body: { id: string } };
    await chats.tick();
    await wait(async () => ['completed', 'failed', 'cancelled'].includes((await db.chatTurn.findUniqueOrThrow({ where: { id: submitted.body.id } })).status));
    return db.chatTurn.findUniqueOrThrow({ where: { id: submitted.body.id } });
  };
  const runningTurn = async (text = '请记住重要事实') => {
    const room = await db.chatRoom.upsert({ where: { petId }, create: { petId }, update: {} });
    await db.chatTurn.updateMany({ where: { petId, status: { in: ['running','queued'] } }, data: { status: 'completed' } });
    return db.chatTurn.create({ data: { petId, sessionId: identity.sessionId, epoch: room.epoch, userText: text, status: 'running' } });
  };
  try {
    await t.test('migration preserves identity and blocks the old arrival/consumption protocol', async () => {
      const snapshot = await companion.snapshot(identity, petId);
      assert.equal(snapshot.protocolVersion, 3); assert.equal(snapshot.life.petId, petId); assert.equal(snapshot.environment.weatherCode, 'unknown');
      assert.equal(snapshot.life.intent, null);
      const result = await http('me/pet/life', { protocolVersion: 2, surface: 'interior', event: 'observe', intentId: null, expectedRevision: snapshot.life.revision, target: null, automatic: true });
      assert.equal(result.status, 409); assert.equal(result.body.code, 'CLIENT_PROTOCOL_RETIRED');
      assert.equal((await game.snapshot(identity)).pet.id, initial.pet.id);
    });
    await t.test('normal chat does not create a long-term memory or extraction task', async () => {
      const turn = await send('今天想随便聊聊');
      assert.equal(turn.status, 'completed'); assert.equal(await db.memoryTask.count({ where: { turnId: turn.id } }), 0);
      assert.equal((await memory.list(identity, petId)).items.length, 0);
    });
    await t.test('authorized city persists without weather or geocoding, and revoke wins over a late forecast', async () => {
      let calls = 0, enter!: () => void, finish!: () => void;
      const started = new Promise<void>(resolve => { enter = resolve; }), release = new Promise<void>(resolve => { finish = resolve; });
      const disabled = new EnvironmentService(game, false, async () => { calls++; throw new Error('Weather must not block consent'); });
      const request = { expectedRevision: 0, timezone: 'Asia/Shanghai', city: { name: '测试城市', countryCode: 'CN', latitude: 31.234567, longitude: 121.478912 } };
      const first = await disabled.update(identity, 'authorized-city', request);
      assert.deepEqual(await disabled.update(identity, 'authorized-city', request), first); assert.equal(calls, 0);
      assert.equal(first.body.cityLabel, '测试城市'); assert.equal(first.body.consent, 'granted'); assert.equal(first.body.weatherCode, 'unknown');
      assert.match(first.body.cityId!, /^grid-v1:[a-f0-9]{64}$/);
      const stored = await db.environmentPreference.findUniqueOrThrow({ where: { accountId: identity.accountId } });
      assert.equal(stored.latitude, 31.2); assert.equal(stored.longitude, 121.5); assert.equal(stored.revision, 1);
      const environment = new EnvironmentService(game, true, async input => {
        calls++;
        const url = new URL(String(input));
        assert.equal(url.hostname, 'api.open-meteo.com'); assert.equal(url.searchParams.get('latitude'), '31.2'); assert.equal(url.searchParams.get('longitude'), '121.5');
        enter(); await release;
        return new Response(JSON.stringify({ current: { time: Math.floor(Date.now() / 1000), temperature_2m: 18, weather_code: 61 } }));
      });
      // Force the request being revoked to reach this test's delayed provider, even on a reused DB.
      await db.cityWeather.deleteMany({ where: { cityId: first.body.cityId! } });
      const pending = environment.snapshot(identity.accountId); await started;
      await environment.revoke(identity, 'revoke-city'); finish();
      const after = await pending;
      assert.equal(after.consent, 'revoked'); assert.equal(after.cityId, null); assert.equal(after.weatherCode, 'unknown');
      assert.equal((await db.environmentPreference.findUniqueOrThrow({ where: { accountId: identity.accountId } })).latitude, null);
    });
    await t.test('a forecast outage preserves city consent and recovers without another location request', async () => {
      let available = false, calls = 0;
      const forecast: typeof fetch = async () => {
        calls++;
        if (!available) return new Response('{}', { status: 503 });
        return new Response(JSON.stringify({ current: { time: Math.floor(Date.now() / 1000), temperature_2m: 20, weather_code: 0 } }));
      };
      const environment = new EnvironmentService(game, true, forecast);
      const previous = await db.environmentPreference.findUniqueOrThrow({ where: { accountId: identity.accountId } });
      const request = { expectedRevision: previous.revision, timezone: 'Asia/Shanghai', city: { name: '杭州', countryCode: 'CN', latitude: 30.27, longitude: 120.15 } };
      const saved = await environment.update(identity, 'city-weather-outage', request);
      // This case exercises an uncached city while the provider is down, even on a reused test database.
      await db.cityWeather.deleteMany({ where: { cityId: saved.body.cityId! } });
      const unavailable = await environment.snapshot(identity.accountId);
      assert.equal(unavailable.cityLabel, '杭州'); assert.equal(unavailable.consent, 'granted'); assert.equal(unavailable.weatherCode, 'unknown');
      assert.equal(unavailable.weatherStatus, 'unavailable');
      available = true;
      await environment.snapshot(identity.accountId); assert.equal(calls, 1, 'an outage does not retry on every snapshot');
      // Backoff is process-local; a restarted service recovers from the saved city without another location request.
      const recovered = await new EnvironmentService(game, true, forecast).snapshot(identity.accountId);
      assert.equal(recovered.weatherCode, 'clear'); assert.equal(recovered.cityId, saved.body.cityId); assert.equal(recovered.revision, saved.body.revision);
      assert.equal(recovered.weatherStatus, 'ready');
      const stored = await db.environmentPreference.findUniqueOrThrow({ where: { accountId: identity.accountId } });
      assert.equal(stored.latitude, 30.3); assert.equal(stored.longitude, 120.2);
    });
    await t.test('memory tool renames the real pet and continues its own chat, with idempotent replay', async () => {
      let saved: any;
      agent = async input => {
        saved = await input.tool('create_memory', { scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', text: '团子' }, 'rename');
        const replay = await input.tool('create_memory', { scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', text: '团子' }, 'rename');
        assert.deepEqual(replay, saved);
        await input.text('好，以后我就叫团子。');
      };
      const turn = await send('你以后叫团子，请记住。');
      assert.equal(turn.status, 'completed'); assert.equal((await game.snapshot(identity)).pet.nickname, '团子');
      assert.equal(await db.memoryEntry.count({ where: { accountId: identity.accountId, status: 'active' } }), 1);
      assert.equal(await db.memoryTask.count({ where: { turnId: turn.id } }), 0);
      assert.equal(saved.cursor.memoryRevision, 1);
    });
    await t.test('deleting a memory does not cancel its own turn or re-inject the deleted source', async () => {
      let id = '', revision = 0;
      agent = async input => {
        const existing = await input.tool('search_memory', { query: '' }) as any;
        id = existing.items[0].id; revision = existing.items[0].revision;
        await input.tool('delete_memory', { memoryId: id, expectedRevision: revision }, 'forget');
        await input.text('这件事已忘记。');
      };
      const deleted = await send('请忘记刚才给你起的名字');
      assert.equal(deleted.status, 'completed');
      assert.equal((await memory.list(identity, petId)).items.length, 0);
      assert.equal((await db.memoryEntry.findUniqueOrThrow({ where: { id } })).text, '');
      let prompt = '';
      agent = async input => { prompt = input.prompt; await input.text('我们继续聊吧。'); };
      assert.equal((await send('你好')).status, 'completed');
      assert.ok(!prompt.includes('团子')); assert.equal((await game.snapshot(identity)).pet.id, initial.pet.id);
    });
    await t.test('legacy memories require review and do not enter normal model facts', async () => {
      const legacy = await db.memoryEntry.create({ data: { accountId: identity.accountId, petId, scope: 'pet', scopeOwnerKey: `pet:${petId}`, kind: 'fact', canonicalKey: 'legacy.review_test', text: '旧版待核对事实', status: 'legacy_unverified' } });
      assert.equal((await memory.list(identity, petId)).items.length, 0);
      assert.equal((await chats.memories(identity)).items[0]!.verification, 'legacy_unverified');
      const turn = await runningTurn('请核对这条旧版记忆：这件事确实发生过，请记住。');
      const found = await memory.call(identity, petId, turn.id, 'legacy-search', 'search_memory', { query: '', includeLegacy: true }, await memory.cursor(identity.accountId));
      assert.ok('items' in found);
      assert.equal(found.items[0].id, legacy.id);
      await memory.call(identity, petId, turn.id, 'legacy-confirm', 'update_memory', { memoryId: legacy.id, expectedRevision: 1, text: '用户确认过的重要经历' }, await memory.cursor(identity.accountId));
      assert.equal((await memory.list(identity, petId)).items[0]!.verification, 'active');
    });
    await t.test('stable personality needs evidence on three different dates and respects the weekly allowance', async () => {
      const turn = await runningTurn(), before = await companion.snapshot(identity, petId), now = await databaseNow(db);
      for (let day = 0; day < 6; day++) {
        const evidence = await db.memoryEntry.create({ data: { accountId: identity.accountId, petId, scope: 'pet', scopeOwnerKey: `pet:${petId}`, kind: 'event', canonicalKey: `pet.curiosity_evidence_${day}`, text: '一起探索了一个新话题', updatedAt: new Date(now.getTime() - day * 86400000) } });
        const result = await memory.call(identity, petId, turn.id, `trait-${day}`, 'propose_profile_change', { traitKey: 'curiosity', delta: .05, evidenceMemoryId: evidence.id }, await memory.cursor(identity.accountId));
        assert.ok('status' in result);
        assert.equal(result.status, day % 3 === 2 ? 'applied' : 'evidence_pending');
      }
      const after = await companion.snapshot(identity, petId);
      assert.ok(Math.abs(after.life.profile!.temperament.curiosity - before.life.profile!.temperament.curiosity - .04) < 1e-6);
      assert.equal(await db.profileChangeProposal.count({ where: { petId, status: 'applied' } }), 2);
    });
    await t.test('relation correction reuses explicit entities, retracts the old edge and deleting evidence hides the replacement', async () => {
      const turn = await runningTurn('请记住小林是我姐姐，之前说同事是我说错了。');
      const evidence = await db.memoryEntry.create({ data: { accountId: identity.accountId, petId, scope: 'relationship', scopeOwnerKey: `relationship:${petId}`, kind: 'fact', canonicalKey: 'relationship.xiaolin', text: '小林与主人相识' } });
      const original = await memory.call(identity, petId, turn.id, 'relation-create', 'upsert_relation', { subject: { name: '主人', type: 'person' }, predicate: 'colleague_of', object: { name: '小林', type: 'person' }, evidenceMemoryId: evidence.id }, await memory.cursor(identity.accountId)) as Record<string, any>;
      const found = (await memory.list(identity, petId)).relations[0]!;
      assert.equal(found.id, original.relationId); assert.equal(found.object.name, '小林');
      await memory.call(identity, petId, turn.id, 'relation-correct', 'upsert_relation', { subject: { id: original.subjectId }, predicate: 'sibling_of', object: { id: original.objectId }, evidenceMemoryId: evidence.id, replacesRelationId: original.relationId, expectedRevision: found.revision }, await memory.cursor(identity.accountId));
      assert.equal((await memory.list(identity, petId)).relations[0]!.predicate, 'sibling_of');
      const replaced = await db.memoryRelation.findUniqueOrThrow({ where: { id: original.relationId } });
      assert.equal(replaced.status, 'retracted'); assert.ok(replaced.validTo);
      await assert.rejects(memory.call(identity, petId, turn.id, 'relation-foreign-entity', 'upsert_relation', { subject: { id: randomUUID() }, predicate: 'knows', object: { id: original.objectId }, evidenceMemoryId: evidence.id }, await memory.cursor(identity.accountId)), /Entity was not found/);
      await memory.call(identity, petId, turn.id, 'relation-forget', 'delete_memory', { memoryId: evidence.id, expectedRevision: 1 }, await memory.cursor(identity.accountId));
      assert.equal((await memory.list(identity, petId)).relations.length, 0);
    });
    await t.test('hold is a recorded success; action and mood affect one independent dimension', async () => {
      const turn = await runningTurn();
      const cursor = await memory.cursor(identity.accountId);
      const before = await companion.snapshot(identity, petId);
      behavior = 'hold';
      const held = await companion.decide(identity.accountId, petId, { key: 'chat:hold', intent: '晚安', turnId: turn.id, cursor }, identity);
      assert.equal(held.status, 'held'); assert.equal(held.revision, before.life.revision);
      const row = await db.behaviorRun.findUniqueOrThrow({ where: { id: held.runId } });
      assert.ok(row.request && row.response && row.context && row.steps);
      behavior = 'eat';
      const action = await companion.decide(identity.accountId, petId, { key: 'chat:eat', intent: '吃点东西', turnId: turn.id, cursor }, identity);
      assert.equal(action.status, 'applied');
      const eating = await companion.snapshot(identity, petId);
      assert.equal(eating.life.facilities!.food.portions, before.life.facilities!.food.portions - 1);
      assert.equal(eating.life.mood!.label, before.life.mood!.label);
      behavior = 'happy';
      await companion.decide(identity.accountId, petId, { key: 'chat:mood', intent: '开心一点', turnId: turn.id, cursor }, identity);
      const happy = await companion.snapshot(identity, petId);
      assert.equal(happy.life.intent!.id, eating.life.intent!.id); assert.equal(happy.life.mood!.label, 'happy');
      const count = modelCalls;
      assert.equal((await companion.decide(identity.accountId, petId, { key: 'chat:eat', intent: '吃点东西', turnId: turn.id, cursor }, identity)).runId, action.runId);
      assert.equal(modelCalls, count);
      await assert.rejects(companion.decide(identity.accountId, petId, { key: 'chat:eat', intent: '不同内容', turnId: turn.id, cursor }, identity), /Decision key reused/);
    });
    await t.test('device completion receipts cannot finish business; server settlement credits once without a device', async () => {
      const current = await companion.snapshot(identity, petId), execution = current.execution!;
      const receipt = { executionId: execution.id, contentVersionId: execution.contentVersionId, stateVersion: execution.stateVersion, kind: 'render_completed' as const };
      await Promise.all(['device_session_aaaa', 'device_session_bbbb'].map(deviceSessionId => companion.receipt(identity, petId, randomUUID(), { ...receipt, deviceSessionId })));
      assert.equal((await db.actionExecution.findUniqueOrThrow({ where: { id: execution.id } })).status, 'active');
      await db.$transaction(async tx => {
        const now = (await databaseNow(tx)).getTime(), row = await tx.petState.findUniqueOrThrow({ where: { petId } }), state = row.state as unknown as CatState;
        state.updatedAt = now - 40000; state.intent!.startedAt = new Date(now - 40000).toISOString(); state.intent!.usingAt = state.intent!.startedAt;
        await tx.petState.update({ where: { petId }, data: { state: state as any } });
        await tx.actionExecution.update({ where: { id: execution.id }, data: { startedAt: new Date(now - 40000), endsAt: new Date(now - 1000) } });
      });
      const snapshots = await Promise.all(Array.from({ length: 8 }, () => companion.snapshot(identity, petId)));
      assert.ok(snapshots.every(s => s.execution!.status === 'completed'));
      assert.equal(await db.actionEffectLedger.count({ where: { executionId: execution.id, phase: 'completed' } }), 1);
      assert.equal(new Set(snapshots.map(s => s.life.facilities!.food.portions)).size, 1);
    });
    await t.test('a memory update can commit during inference; the older model result cannot overwrite it', async () => {
      const turn = await runningTurn(), cursor = await memory.cursor(identity.accountId), original = jev.select;
      let enter!: () => void, finish!: () => void;
      const started = new Promise<void>(resolve => { enter = resolve; }), release = new Promise<void>(resolve => { finish = resolve; });
      jev.select = async (...args) => { enter(); await release; return original.apply(jev, args); };
      const pending = companion.decide(identity.accountId, petId, { key: 'chat:slow', intent: '慢慢想', turnId: turn.id, cursor }, identity);
      await started;
      await memory.call(identity, petId, turn.id, 'new-fact', 'create_memory', { scope: 'user', kind: 'preference', canonicalKey: 'user.favorite_fruit', text: '喜欢蓝莓' }, cursor);
      finish(); assert.equal((await pending).status, 'stale_rejected'); jev.select = original;
    });
    await t.test('two schedulers claim one durable due time and recovery never backfills old ticks', async () => {
      const now = (await databaseNow(db)).getTime();
      await db.petState.update({ where: { petId }, data: { nextDecisionAt: new Date(now - 86400000), scheduleLeaseUntil: null } });
      const before = await db.behaviorRun.count({ where: { petId, source: 'scheduled' } });
      const a = new BehaviorScheduler(companion), b = new BehaviorScheduler(companion); behavior = 'hold';
      await Promise.all([a.tick(), b.tick()]);
      assert.equal(await db.behaviorRun.count({ where: { petId, source: 'scheduled' } }), before + 1);
      const state = await db.petState.findUniqueOrThrow({ where: { petId } });
      assert.ok(state.nextDecisionAt.getTime() >= now + 20 * 60000);
      assert.ok(state.nextDecisionAt.getTime() < now + 21 * 60000);
      assert.equal(state.scheduleLeaseUntil, null);
      await new BehaviorScheduler(companion).tick();
      assert.equal(await db.behaviorRun.count({ where: { petId, source: 'scheduled' } }), before + 1);
    });
    await t.test('schedule uses the model interval and cannot replay a crashed lease', async () => {
      const original = jev.select, now = (await databaseNow(db)).getTime();
      let calls = 0;
      jev.select = async (context, candidates) => { calls++; const result = await original(context, candidates); return { ...result, nextCheckMinutes: 10 }; };
      try {
        await db.petState.update({ where: { petId }, data: { nextDecisionAt: new Date(now - 1) } });
        await new BehaviorScheduler(companion).tick();
        const state = await db.petState.findUniqueOrThrow({ where: { petId } });
        assert.ok(state.nextDecisionAt.getTime() >= now + 10 * 60000 && state.nextDecisionAt.getTime() < now + 11 * 60000);
        await db.petState.update({ where: { petId }, data: { scheduleLeaseUntil: new Date(now - 1) } });
        await new BehaviorScheduler(companion).tick();
        assert.equal(calls, 1);
      } finally { jev.select = original; }
    });
    await t.test('unknown scheduled requests use a durable 20-minute fallback without retry', async () => {
      const original = jev.select, now = (await databaseNow(db)).getTime();
      let calls = 0;
      jev.select = async () => { calls++; return { request: {}, response: null, error: 'UPSTREAM_UNKNOWN', httpStatus: null, latencyMs: 1, nextCheckMinutes: 10 }; };
      try {
        await db.petState.update({ where: { petId }, data: { nextDecisionAt: new Date(now - 1), scheduleLeaseUntil: null } });
        await new BehaviorScheduler(companion).tick();
        const state = await db.petState.findUniqueOrThrow({ where: { petId } });
        assert.ok(state.nextDecisionAt.getTime() >= now + 20 * 60000 && state.nextDecisionAt.getTime() < now + 21 * 60000);
        const run = await db.behaviorRun.findUniqueOrThrow({ where: { accountId_sourceKey: { accountId: identity.accountId, sourceKey: `scheduled:${petId}:${state.scheduleToken}` } } });
        assert.equal(run.status, 'unknown');
        await new BehaviorScheduler(companion).tick();
        assert.equal(calls, 1);
      } finally { jev.select = original; }
    });
    await t.test('unknown upstream calls retain a durable terminal result and are never sent a second time', async () => {
      const turn = await runningTurn(), original = jev.select;
      let count = 0;
      jev.select = async () => { count++; return { request: { fake: true }, response: null, choice: undefined, error: 'UPSTREAM_UNKNOWN', httpStatus: null, latencyMs: 1 }; };
      const input = { key: 'chat:unknown', intent: '想一想', turnId: turn.id, cursor: await memory.cursor(identity.accountId) };
      assert.equal((await companion.decide(identity.accountId, petId, input, identity)).status, 'unknown');
      await companion.decide(identity.accountId, petId, input, identity); assert.equal(count, 1); jev.select = original;
    });
    await t.test('departure atomically interrupts the home action and duplicate travel cannot consume it again', async () => {
      const turn = await runningTurn(); behavior = 'drink';
      await companion.decide(identity.accountId, petId, { key: 'chat:pre-trip', intent: '出发前喝水', turnId: turn.id, cursor: await memory.cursor(identity.accountId) }, identity);
      const before = await companion.snapshot(identity, petId), save = await game.snapshot(identity), key = randomUUID();
      const input = { expectedRevision: save.revision, loadoutItemIds: ['test_food', 'test_supply'] };
      const trip = await game.startTrip(identity, key, input);
      assert.deepEqual(await game.startTrip(identity, key, input), trip);
      const after = await companion.snapshot(identity, petId);
      assert.equal(after.life.intent, null); assert.equal(after.execution, null);
      assert.equal(after.life.facilities!.water.portions, before.life.facilities!.water.portions);
      assert.equal(await db.actionEffectLedger.count({ where: { executionId: before.execution!.id, phase: 'interrupted' } }), 1);
      const active = (await game.snapshot(identity)).activeTrip!;
      await db.trip.update({ where: { id: active.id }, data: { startedAt: new Date(Date.now() - 120000), returnAt: new Date(Date.now() - 1000) } });
      await game.claimTrip(identity, randomUUID(), active.id);
    });
    await t.test('generation reserves once, preserves alpha, waits for review, then becomes an executable capability', async () => {
      let generations = 0;
      const png = await sharp({ create: { width: 512, height: 512, channels: 4, background: '#00ff00' } }).composite([{ input: Buffer.from('<svg width="512" height="512"><ellipse cx="256" cy="300" rx="120" ry="150" fill="#ad784b"/></svg>') }]).png().toBuffer();
      const generatedConfig = { ...config, companion: { weather: false, generationDailyBudgetFen: 10000 }, images: { apiKey: 'fake', baseUrl: 'https://example.test/api/v3', model: 'doubao-seedream-test', unitPriceFen: 12, dailyBudgetFen: 100, referencePath: '', size: '2K' as const } };
      const provider = { generate: async () => { generations++; return { url: 'https://example.test/asset.png' }; }, download: async () => png };
      const workflow = new GenerationWorkflow(companion, generatedConfig, provider), otherWorker = new GenerationWorkflow(companion, generatedConfig, provider);
      const turn = await runningTurn('做一个抱尾巴的静态表情');
      const args = { kind: 'expression', description: '抱着尾巴害羞', semanticKey: 'shy_tail_hug' };
      const job = await workflow.request(identity, petId, turn.id, 'generate-once', args) as any;
      assert.equal(job.canUseNow, false);
      await Promise.all([workflow.tick(), otherWorker.tick()]);
      const pending = await workflow.get(identity, job.id); assert.equal(pending.status, 'awaiting_review'); assert.equal(generations, 1);
      const row = await db.generationJob.findUniqueOrThrow({ where: { id: job.id } });
      const content = await db.contentVersion.findUniqueOrThrow({ where: { id: row.outputContentVersionId! } }), manifest = content.manifest as unknown as ContentManifest;
      assert.equal(content.status, 'draft'); assert.equal(await db.petCapability.count({ where: { contentVersionId: content.id } }), 0);
      assert.equal(row.chargedFen, 12);
      await workflow.review(row.id, manifest.artifacts[0]!.sha256, true);
      assert.equal((await workflow.get(identity, row.id)).canUseNow, true);
      assert.equal(await db.petCapability.count({ where: { contentVersionId: content.id } }), 1);
      assert.ok((await workflow.artifact(identity, manifest.artifacts[0]!.id)).equals(await readFile(join(root, 'wanpet-app', 'accounts', identity.accountId, manifest.artifacts[0]!.id + '.png'))));
      behavior = 'shy_tail_hug';
      const result = await companion.decide(identity.accountId, petId, { key: 'chat:dynamic', intent: '表演新表情', turnId: turn.id, cursor: await memory.cursor(identity.accountId) }, identity);
      assert.equal(result.status, 'applied'); assert.equal((await companion.snapshot(identity, petId)).content!.contentVersionId, content.id);
      const unknownProvider = { generate: async () => { generations++; throw new Error('connection lost after dispatch'); }, download: provider.download };
      const uncertain = new GenerationWorkflow(companion, generatedConfig, unknownProvider);
      const unknownJob = await uncertain.request(identity, petId, turn.id, 'unknown-generation', { kind: 'expression', description: '抬起一只爪子打招呼', semanticKey: 'unknown_greeting' }) as any;
      await uncertain.tick(); assert.equal((await uncertain.get(identity, unknownJob.id)).status, 'unknown');
      await new GenerationWorkflow(companion, generatedConfig, unknownProvider).tick(); assert.equal(generations, 2);
      assert.equal((await db.generationJob.findUniqueOrThrow({ where: { id: unknownJob.id } })).chargedFen, null);
      await uncertain.reconcile(unknownJob.id, 0);
      const reconciled = await db.generationJob.findUniqueOrThrow({ where: { id: unknownJob.id } });
      assert.equal(reconciled.status, 'failed'); assert.equal(reconciled.chargedFen, 0);
      await assert.rejects(uncertain.reconcile(unknownJob.id, 0), /JOB_NOT_RECONCILABLE/);
      const blocked = new GenerationWorkflow(companion, { ...generatedConfig, companion: { weather: false, generationDailyBudgetFen: 1 } }, provider);
      const blockedJob = await blocked.request(identity, petId, turn.id, 'budget-blocked', { kind: 'expression', description: '眯起眼睛', semanticKey: 'squint_test' }) as any;
      await blocked.tick(); assert.equal((await blocked.get(identity, blockedJob.id)).status, 'budget_blocked'); assert.equal(generations, 2);
      const obsoleteJob = await workflow.request(identity, petId, turn.id, 'old-appearance', { kind: 'expression', description: '低头看爪子', semanticKey: 'look_at_paws' }) as any;
      await workflow.tick();
      const obsoleteRow = await db.generationJob.findUniqueOrThrow({ where: { id: obsoleteJob.id } }), obsoleteContent = await db.contentVersion.findUniqueOrThrow({ where: { id: obsoleteRow.outputContentVersionId! } });
      const nextAppearance = await db.appearanceVersion.create({ data: { petId, version: 2, referenceHash: '0'.repeat(64) } });
      await db.petState.update({ where: { petId }, data: { appearanceVersionId: nextAppearance.id, executionId: null } });
      assert.equal((await workflow.review(obsoleteJob.id, (obsoleteContent.manifest as unknown as ContentManifest).artifacts[0]!.sha256, true)).status, 'obsolete');
      assert.equal(await db.petCapability.count({ where: { contentVersionId: obsoleteContent.id } }), 0);
    });
    await t.test('account boundaries reject another account and trace cleanup retains business identities', async () => {
      const other = await game.register(`other_${randomUUID()}@example.test`, '别人', 'other test password 123');
      assert.equal((await http(`me/pets/${petId}/companion`, undefined, other.accessToken)).status, 404);
      const otherIdentity = await game.authenticate('Bearer ' + other.accessToken), otherSave = (await game.initialize(otherIdentity, 'init')).snapshot;
      const otherCompanion = await companion.snapshot(otherIdentity, otherSave.pet.id);
      await assert.rejects(db.player.update({ where: { id: initial.player.id }, data: { activePetId: otherSave.pet.id } }));
      await assert.rejects(db.petCapability.create({ data: { petId, appearanceVersionId: otherCompanion.appearanceVersionId, contentVersionId: (await db.contentVersion.findFirstOrThrow({ where: { appearanceVersionId: otherCompanion.appearanceVersionId } })).id } }));
      assert.equal((await game.snapshot(identity)).pet.id, petId);
      const run = await db.behaviorRun.findFirstOrThrow({ where: { petId } });
      await db.behaviorRun.update({ where: { id: run.id }, data: { traceExpiresAt: new Date(Date.now() - 1000) } });
      await new BehaviorScheduler(companion).tick();
      const purged = await db.behaviorRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(purged.context, null); assert.equal(purged.request, null); assert.ok(purged.result);
      assert.ok(await db.actionEffectLedger.count({ where: { execution: { petId } } }) > 0);
    });
    await t.test('choosing drink again holds the active execution, including after it took the last water portion', async sub => {
      const previousBehavior = behavior;
      sub.after(() => { behavior = previousBehavior; });
      behavior = 'drink';
      for (const portions of [2, 1]) {
        const account = await game.register(`${randomUUID()}@example.test`, '小陈', 'local companion test password');
        const owner = await game.authenticate('Bearer ' + account.accessToken);
        const petId = (await game.initialize(owner, 'init')).snapshot.pet.id;
        const initial = await companion.snapshot(owner, petId);
        const room = await db.chatRoom.create({ data: { petId } });
        const turn = await db.chatTurn.create({ data: {
          petId, sessionId: owner.sessionId, epoch: room.epoch, userText: '喝点水吧', status: 'running',
        } });
        const row = await db.petState.findUniqueOrThrow({ where: { petId } });
        const state = row.state as unknown as CatState;
        state.facilities.water.portions = portions;
        await db.petState.update({ where: { petId }, data: { state: JSON.parse(JSON.stringify(state)) } });
        const decide = (key: string) => companion.decide(owner.accountId, petId, { key, intent: '喝点水吧', turnId: turn.id }, owner);
        assert.equal((await decide('first-drink')).status, 'applied');
        const drinking = await companion.snapshot(owner, petId);
        assert.equal(drinking.execution?.status, 'active');
        assert.equal(drinking.life.facilities!.water.portions, portions - 1);

        const first = await db.contentVersion.findUniqueOrThrow({ where: { id: drinking.execution!.contentVersionId } });
        assert.ok(first.manifest && typeof first.manifest === 'object' && !Array.isArray(first.manifest));
        const id = randomUUID(), appearanceVersionId = initial.appearanceVersionId;
        await db.contentVersion.create({ data: { id, appearanceVersionId, semanticKey: 'drink', label: '换个姿势喝水',
          kind: 'action', manifest: { ...first.manifest, contentVersionId: id },
          capabilities: { create: { petId, appearanceVersionId } },
        } });

        const held = await decide('continue-drinking');
        assert.equal(held.status, 'held');
        assert.equal(held.kind, 'hold');
        const after = await companion.snapshot(owner, petId);
        assert.deepEqual(after.execution, drinking.execution);
        assert.equal(after.life.facilities!.water.portions, portions - 1);
        assert.equal(await db.actionExecution.count({ where: { petId } }), 1);
        const effects = await db.actionEffectLedger.findMany({ where: { executionId: drinking.execution!.id } });
        assert.deepEqual(effects.map(effect => effect.phase), ['active']);
      }
    });
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

for (const scenario of [
  { name: 'invitation commits first at the reading deadline', offsetMs: 0, snapshotFirst: false, completed: true },
  { name: 'snapshot settles reading before the invitation commits', offsetMs: 1, snapshotFirst: true, completed: true },
  { name: 'invitation interrupts reading before its deadline', offsetMs: -1, snapshotFirst: false, completed: false },
  { name: 'unrelated care changes the revision after reading was already settled', offsetMs: 1, snapshotFirst: false, completed: true, conflict: 'care' },
  { name: 'a due life event changes mood and memory during inference', offsetMs: 1, snapshotFirst: false, completed: true, conflict: 'story' },
]) {
  const outcome = scenario.conflict ? 'is rejected' : 'changes reading to drinking once';
  test(`a chat invitation ${outcome} when ${scenario.name}`, async t => {
    const db = new Database({ datasources: { db: { url } } });
    t.after(() => db.$disconnect());
    const game = new GameService(db);
    const jev = new JevDecisions();
    const companion = new CompanionService(game, new EnvironmentService(game), jev);
    let now = (await databaseNow(db)).getTime();
    t.mock.method(require('../src/database'), 'databaseNow', async () => new Date(now));
    const account = await game.register(`${randomUUID()}@example.test`, '小陈', 'local companion test password');
    const owner = await game.authenticate('Bearer ' + account.accessToken);
    const petId = (await game.initialize(owner, 'init')).snapshot.pet.id;
    const room = await db.chatRoom.create({ data: { petId } });
    const turn = await db.chatTurn.create({ data: {
      petId, sessionId: owner.sessionId, epoch: room.epoch, status: 'running', userText: '去喝点水吧',
    } });

    let calls = 0;
    let beforeReply = async () => {};
    jev.select = async (_context, candidates) => {
      calls++;
      const activity = calls === 1 ? 'read' : 'drink';
      const choice = Object.entries(candidates).find(([, c]) => c.kind === 'action' && c.semanticKey === activity)?.[0];
      assert.ok(choice, `Expected ${activity} in the offered candidates`);
      await beforeReply();
      return { request: {}, response: { choice }, choice, error: null, httpStatus: 200, latencyMs: 1 };
    };
    const initial = await companion.snapshot(owner, petId);
    const reading = await companion.decide(owner.accountId, petId, { key: 'start-reading', intent: '看书' }, owner);
    assert.equal(reading.status, 'applied');
    const execution = await db.actionExecution.findFirstOrThrow({ where: { petId, runId: reading.runId } });
    now = execution.endsAt.getTime() - 1000;
    const storyId = randomUUID();
    if (scenario.conflict === 'story') {
      const deadline = execution.endsAt.getTime();
      await db.$transaction(async tx => {
        await createLifetime(tx, petId, new Date(deadline - 25 * HOUR), 'UTC', 'legacy');
        await tx.petLifetime.update({ where: { petId }, data: { settledHours: 24, nextAt: execution.endsAt } });
        await tx.petStoryEvent.create({ data: {
          id: storyId, petId, accountId: owner.accountId, originRunId: reading.runId, memoryEpoch: 0,
          createdAt: new Date(deadline - 24 * HOUR), expiresAt: execution.endsAt, draft: {
            targetId: null, subject: '窗外的响声', content: '窗外传来一声响。', currentState: '等候回应',
            expectedDuration: '一天', possibleImpact: '心情', autonomous: { reaction: '它有些不安。', effect: 'uneasy' },
            options: [{ label: '看看窗外', reaction: '它抬起头。', effect: 'curious' },
              { label: '陪它坐坐', reaction: '它放松下来。', effect: 'relaxed' }],
          },
        } });
      });
    }
    if (scenario.conflict === 'care') {
      now = execution.endsAt.getTime();
      assert.equal((await companion.snapshot(owner, petId)).execution?.status, 'completed');
    }

    // Advance the business clock while Jev is outside the transaction. A separate
    // snapshot can win the account lock before Jev returns its selected action.
    beforeReply = async () => {
      now = execution.endsAt.getTime() + scenario.offsetMs;
      if (scenario.snapshotFirst) {
        const settled = await companion.snapshot(owner, petId);
        assert.equal(settled.execution?.status, 'completed');
      }
      if (scenario.conflict === 'care') {
        const beforeCare = await companion.snapshot(owner, petId);
        const care = await companion.care(owner, petId, randomUUID(), {
          operation: 'clean_toilet', source: 'basic', expectedRevision: beforeCare.life.revision,
        });
        assert.equal(care.body.life.revision, beforeCare.life.revision + 1);
      }
    };
    const invitation = { key: 'invite-drink', intent: '去喝点水吧', turnId: turn.id, callId: 'invite-drink' };
    const drink = await companion.decide(owner.accountId, petId, invitation, owner);
    assert.equal(drink.status, scenario.conflict ? 'stale_rejected' : 'applied');
    if (scenario.conflict === 'story') {
      const state = await db.petState.findUniqueOrThrow({ where: { petId } });
      assert.equal((state.state as unknown as CatState).mood.label, 'uneasy');
      assert.equal((await db.petStoryEvent.findUniqueOrThrow({ where: { id: storyId } })).status, 'resolved');
      assert.equal(await db.memoryEntry.count({ where: { sourceEventId: storyId, status: 'active' } }), 1);
    }
    assert.deepEqual(await companion.decide(owner.accountId, petId, invitation, owner), drink);
    assert.equal(calls, 2);

    const after = await companion.snapshot(owner, petId);
    assert.equal(after.life.intent?.activity, scenario.conflict ? 'read' : 'drink');
    assert.equal(after.execution?.status, scenario.conflict ? 'completed' : 'active');
    if (scenario.conflict) assert.equal(after.execution?.id, execution.id);
    const startedDrinks = scenario.conflict ? 0 : 1;
    assert.equal(after.life.facilities!.water.portions, initial.life.facilities!.water.portions - startedDrinks);
    assert.equal(after.life.facilities!.reading.sessions, initial.life.facilities!.reading.sessions + Number(scenario.completed));
    const previous = await db.actionExecution.findUniqueOrThrow({ where: { id: execution.id }, include: { effects: true } });
    const phase = scenario.completed ? 'completed' : 'interrupted';
    assert.equal(previous.status, phase);
    assert.equal(previous.completedAt?.getTime(), scenario.completed ? execution.endsAt.getTime() : now);
    assert.deepEqual(previous.effects.map(effect => effect.phase).sort(), ['active', phase]);
    const completedNotes = await db.lifeEvent.count({ where: { petId, kind: 'completed' } });
    assert.equal(completedNotes, Number(scenario.completed));
    assert.equal(await db.actionExecution.count({ where: { petId, runId: drink.runId } }), startedDrinks);
  });
}
