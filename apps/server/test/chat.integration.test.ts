import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { Database } from '../src/database';
import { GameService } from '../src/service';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { CompanionService } from '../src/companion-service';
import { JevDecisions } from '../src/jev';
import { SpeechService } from '../src/speech-service';
import type { AgentRequest } from '../src/pet-agent';
import { CodexPetAgent } from '../src/pet-agent';
import { wav } from './chat.test';
const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
test('chat authentication, cancellation, replay and restart acceptance', async t => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173', TOKEN_HUB_API_KEY: 'synthetic', PET_CHAT_ENABLED: 'true' });
  let app = await createApp(config); await app.listen(0, '127.0.0.1');
  let game = app.get(GameService), db = app.get(Database), chats = app.get(ChatService), companion = app.get(CompanionService);
  let behavior = async (request: AgentRequest) => { await request.text('你好，今天过得怎么样？'); };
  const configure = () => {
    app.get(ChatExpressions).selector = async () => 'calm';
    chats.agent = { run: request => behavior(request) };
    app.get(JevDecisions).select = async (_context, candidates) => {
      const choice = Object.entries(candidates).find(([, c]) => c.kind === 'hold')![0];
      return { request: { candidates }, response: { choice }, choice, error: null, httpStatus: 200, latencyMs: 1 };
    };
  };
  configure();
  const auth = await game.register(`chat_${randomUUID()}@example.test`, '测试主人', 'chat test password 12345');
  const identity = await game.authenticate('Bearer ' + auth.accessToken), initial = (await game.initialize(identity, 'init')).snapshot;
  const other = await game.register(`chat_${randomUUID()}@example.test`, '另一位主人', 'other chat password 12345');
  const http = async (path: string, body?: unknown, token = auth.accessToken) => {
    const response = await fetch(await app.getUrl() + '/v1/me/pet/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  const wait = async (condition: () => Promise<boolean>) => { for (let i = 0; i < 300; i++) { await chats.tick(); if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error('Timed out'); };
  const done = async (id: string) => { await wait(async () => !['queued', 'running'].includes((await db.chatTurn.findUniqueOrThrow({ where: { id } })).status)); return db.chatTurn.findUniqueOrThrow({ where: { id } }); };
  const send = async (text: string) => (await chats.submit(identity, randomUUID(), { text, surface: 'interior' })).body.id;
  try {
    await t.test('accepted messages start without waiting for the periodic queue scan', async () => {
      clearInterval((chats as any).timer);
      const previous = behavior; let started = false;
      behavior = async request => { started = true; await request.text('立即开始回复。'); };
      try {
        const result = await chats.submit(identity, randomUUID(), { text: '立即开始', surface: 'interior' });
        for (let n = 0; n < 200 && !started; n++) await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(started, true, 'submission must wake the worker even when its periodic scan is disabled');
        assert.equal((await done(result.body.id)).reply, '立即开始回复。');
      } finally { behavior = previous; chats.onModuleInit(); }
    });
    await t.test('a submission during an empty queue scan is dispatched without a periodic tick', async () => {
      clearInterval((chats as any).timer);
      const previous = behavior, findMany = db.chatTurn.findMany;
      const passiveWait = async (condition: () => Promise<boolean> | boolean) => {
        for (let n = 0; n < 300; n++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
        throw new Error('Immediate dispatch did not finish without a periodic tick');
      };
      let release!: () => void, scanned = false, intercepted = false;
      const gate = new Promise<void>(resolve => { release = resolve; });
      let scan: Promise<void> | undefined;
      try {
        await passiveWait(() => !(chats as any).ticking && (chats as any).running.size === 0);
        behavior = async request => { await request.text('扫描期间的消息也立即回复。'); };
        (db.chatTurn as any).findMany = async (args: any) => {
          const rows = await findMany.call(db.chatTurn, args);
          if (!intercepted && args?.where?.status === 'queued') {
            intercepted = true; assert.equal(rows.length, 0); scanned = true; await gate;
          }
          return rows;
        };
        scan = chats.tick();
        await passiveWait(() => scanned);
        const result = await chats.submit(identity, randomUUID(), { text: '扫描期间发送', surface: 'interior' });
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: result.body.id } })).status, 'queued');
        release(); await scan;
        await passiveWait(async () => (await db.chatTurn.findUniqueOrThrow({ where: { id: result.body.id } })).status === 'completed');
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: result.body.id } })).reply, '扫描期间的消息也立即回复。');
      } finally {
        release(); await scan; (db.chatTurn as any).findMany = findMany; behavior = previous; chats.onModuleInit();
      }
    });
    await t.test('retry wakes the worker without periodic or manual ticks', async () => {
      clearInterval((chats as any).timer);
      const previous = behavior;
      const passiveStatus = async (id: string, status: string) => {
        for (let n = 0; n < 300; n++) {
          const turn = await db.chatTurn.findUniqueOrThrow({ where: { id } });
          if (turn.status === status) return turn;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        throw new Error(`Retry did not reach ${status} without a periodic tick`);
      };
      try {
        behavior = async () => { throw new Error('Synthetic initial model failure'); };
        const result = await chats.submit(identity, randomUUID(), { text: '立即重试', surface: 'interior' });
        await passiveStatus(result.body.id, 'failed');
        behavior = async request => { await request.text('重试立即恢复。'); };
        await chats.control(identity, randomUUID(), result.body.id, 'retry');
        const retried = await passiveStatus(result.body.id, 'completed');
        assert.equal(retried.attempt, 2); assert.equal(retried.reply, '重试立即恢复。');
      } finally { behavior = previous; chats.onModuleInit(); }
    });
    await t.test('authentication, input validation and concurrent idempotency preserve inventory', async () => {
      assert.equal((await http('chat', undefined, '')).status, 401);
      assert.equal((await http('chat', { text: 'hi', surface: 'interior', accountId: other.account.id })).status, 400);
      const key = randomUUID(), input = { text: '今天想聊聊', surface: 'interior' };
      const results = await Promise.all(Array.from({ length: 25 }, () => chats.submit(identity, key, input)));
      assert.equal(new Set(results.map(r => r.body.id)).size, 1);
      assert.equal((await done(results[0]!.body.id)).status, 'completed');
      assert.equal((await http(`chat/${results[0]!.body.id}/events`, undefined, other.accessToken)).status, 404);
      await assert.rejects(chats.submit(identity, key, { ...input, text: 'different' }));
      assert.deepEqual((await game.snapshot(identity)).inventory, initial.inventory);
      assert.equal(await db.memoryTask.count({ where: { turn: { petId: initial.pet.id } } }), 0);
    });
    await t.test('real provider deltas cross the SDK proxy into events before the model finishes', async () => {
      let release!: () => void, id: string | undefined;
      const streamAbort = new AbortController();
      const gate = new Promise<void>(resolve => { release = resolve; }), previous = chats.agent;
      const upstream = createServer((req, res) => { void (async () => {
        for await (const _chunk of req) { /* Consume the SDK request without recording private input. */ }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' }); let sequence = 0;
        const emit = (value: Record<string, unknown>) => res.write('data: ' + JSON.stringify({ ...value, sequence_number: sequence++ }) + '\n\n');
        const item = { id: 'msg-stream', type: 'message', role: 'assistant', status: 'in_progress', phase: 'final_answer', content: [] };
        emit({ type: 'response.created', response: { id: 'resp-stream', object: 'response', status: 'in_progress', output: [] } });
        emit({ type: 'response.output_item.added', output_index: 0, item });
        emit({ type: 'response.content_part.added', item_id: item.id, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
        emit({ type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: '正在' });
        await gate;
        const text = '正在流式回复。', complete = { ...item, status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
        emit({ type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: '流式回复。' });
        emit({ type: 'response.output_text.done', item_id: item.id, output_index: 0, content_index: 0, text });
        emit({ type: 'response.output_item.done', output_index: 0, item: complete });
        emit({ type: 'response.completed', response: { id: 'resp-stream', object: 'response', status: 'completed', output: [complete], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } });
        res.end();
      })().catch(() => res.destroy()); });
      await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
      const address = upstream.address(); assert.ok(address && typeof address !== 'string');
      chats.agent = new CodexPetAgent({ ...config.chat!, baseUrl: `http://127.0.0.1:${address.port}/v1` });
      try {
        id = await send('流式测试');
        for (let n = 0; n < 1200; n++) { await chats.tick(); if ((await db.chatTurn.findUniqueOrThrow({ where: { id } })).reply) break; await new Promise(resolve => setTimeout(resolve, 10)); }
        const partial = await chats.events(identity, id, 0);
        assert.equal(partial.turn.reply, '正在'); assert.equal(partial.turn.status, 'running');
        const response = await fetch(await app.getUrl() + `/v1/me/pet/chat/${id}/stream`, { signal: streamAbort.signal, headers: { Authorization: 'Bearer ' + auth.accessToken } });
        assert.equal(response.status, 200); assert.match(response.headers.get('content-type')!, /text\/event-stream/);
        const reader = response.body!.getReader(), decoder = new TextDecoder(); let frames = '';
        while (!frames.includes('"reply":"正在"')) { const chunk = await reader.read(); assert.equal(chunk.done, false); frames += decoder.decode(chunk.value, { stream: true }); }
        assert.doesNotMatch(frames, /event: done/);
        release(); const result = await done(id);
        assert.equal(result.status, 'completed'); assert.equal(result.reply, '正在流式回复。');
        while (!frames.includes('event: done')) { const chunk = await reader.read(); assert.equal(chunk.done, false); frames += decoder.decode(chunk.value, { stream: true }); }
        assert.match(frames, /"reply":"正在流式回复。"/);
      } finally {
        streamAbort.abort();
        release();
        if (id && ['queued', 'running'].includes((await db.chatTurn.findUniqueOrThrow({ where: { id } })).status)) await chats.control(identity, randomUUID(), id, 'stop');
        chats.agent = previous; upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve()));
      }
    });
    await t.test('a failed model reply replays the same decision tool without another inference', async () => {
      behavior = async r => { await r.tool('request_pet_decision', { intent: '陪我安静待着' }, 'decision'); throw new Error('synthetic failure'); };
      const id = await send('陪我安静待着'); assert.equal((await done(id)).status, 'failed');
      const count = await db.behaviorRun.count({ where: { turnId: id } }), before = (await companion.snapshot(identity, initial.pet.id)).life.revision;
      behavior = async r => { const result = await r.tool('request_pet_decision', { intent: '陪我安静待着' }, 'decision') as any; assert.equal(result.status, 'held'); await r.text('我继续陪着你。'); };
      await chats.control(identity, randomUUID(), id, 'retry'); assert.equal((await done(id)).status, 'completed');
      assert.equal(await db.behaviorRun.count({ where: { turnId: id } }), count);
      assert.equal((await companion.snapshot(identity, initial.pet.id)).life.revision, before);
    });
    await t.test('stop invalidates a delayed tool before it can mutate life', async () => {
      let entered = false, release!: () => void;
      behavior = async r => { entered = true; await new Promise<void>(resolve => { release = resolve; }); await r.tool('request_pet_decision', { intent: '休息' }, 'late'); };
      const id = await send('稍等一下'); await wait(async () => entered);
      await chats.control(identity, randomUUID(), id, 'stop'); release();
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id } })).status, 'cancelled');
      assert.equal(await db.behaviorRun.count({ where: { turnId: id } }), 0);
    });
    await t.test('direct profile and memory forms are retired after companion activation', async () => {
      const result = await http('memories/clear', {});
      assert.equal(result.status, 409); assert.equal(result.body.code, 'MEMORY_VIA_CHAT');
      assert.equal((await http('profile', { expectedRevision: 1, nickname: '随意覆盖', description: '', voice: 'gentle', temperament: { curiosity: 1, sociability: 1, sensitivity: 1 } })).body.code, 'PROFILE_VIA_CHAT');
    });
    await t.test('speech creates a transcript but never sends a chat or executes a pet tool automatically', async () => {
      const speech = app.get(SpeechService); speech.transcribe = async () => '过来陪我';
      const count = await db.chatTurn.count(), key = randomUUID();
      const first = await speech.submit(identity, key, { audio: wav().toString('base64') });
      await wait(async () => (await speech.get(identity, first.body.id)).status === 'completed');
      assert.equal((await speech.get(identity, first.body.id)).text, '过来陪我');
      assert.equal(await db.chatTurn.count(), count);
      assert.equal((await http(`speech/${first.body.id}`, undefined, other.accessToken)).status, 404);
    });
    await t.test('travel offers only hold and mood candidates while conversation stays available', async () => {
      const snapshot = await game.snapshot(identity);
      await game.startTrip(identity, randomUUID(), { loadoutItemIds: ['test_food'], expectedRevision: snapshot.revision });
      const inventory = (await game.snapshot(identity)).inventory;
      const original = app.get(JevDecisions).select;
      app.get(JevDecisions).select = async (...args) => { assert.ok(Object.values(args[1]).every(c => c.kind !== 'action')); return original.apply(app.get(JevDecisions), args); };
      behavior = async r => { const result = await r.tool('request_pet_decision', { intent: '陪我聊聊' }, 'travel') as any; assert.equal(result.status, 'held'); await r.text('旅途中也能陪你聊聊。'); };
      assert.equal((await done(await send('旅途上聊聊'))).status, 'completed');
      assert.deepEqual((await game.snapshot(identity)).inventory, inventory);
    });
    await t.test('restart preserves history and marks abandoned work without replaying its tools', async () => {
      const id = await send('重启测试');
      await db.chatTurn.update({ where: { id }, data: { status: 'running', updatedAt: new Date(Date.now() - 150000) } });
      await app.close(); app = await createApp(config); await app.listen(0, '127.0.0.1');
      game = app.get(GameService); db = app.get(Database); chats = app.get(ChatService); companion = app.get(CompanionService); configure();
      await chats.tick(); assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id } })).error, 'CHAT_INTERRUPTED');
      assert.ok((await chats.history(identity)).turns.length > 1);
    });
  } finally { await app.close(); }
});
