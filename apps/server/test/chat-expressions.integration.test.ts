import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { Database } from '../src/database';
import { GameService } from '../src/service';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { ExpressionProviderError } from '../src/chat-expression-provider';
import { CompanionService } from '../src/companion-service';
import { CHAT_EXPRESSION_BUILTINS, CHAT_FACE_HEADER, CHAT_FACE_VERSION } from '../src/chat-face-contract';
import { ImageService } from '../src/image-service';
import type { AgentRequest } from '../src/pet-agent';
import { expressionFixture, faceManifest } from './chat-expressions.test';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
test('chat expression receipt, persistence, generation and ownership acceptance', async t => {
  const media = await mkdtemp(join(tmpdir(), 'wanpet-expression-integration-'));
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173', TOKEN_HUB_API_KEY: 'synthetic', PET_CHAT_ENABLED: 'true', SEEDREAM_API_KEY: 'synthetic', SEEDREAM_UNIT_PRICE_FEN: '12', PET_MEDIA_DIR: media });
  const app = await createApp(config); await app.listen(0, '127.0.0.1');
  const db = app.get(Database), game = app.get(GameService), chats = app.get(ChatService), expressions = app.get(ChatExpressions), images = app.get(ImageService);
  config.images!.dailyBudgetFen = (await images.budget()).usedFen + 1000;
  const fixture = await expressionFixture();
  (expressions as any).template = async () => ({ png: fixture.template, manifest: faceManifest });
  let behavior = async (request: AgentRequest) => { await request.text('在这里陪你。'); };
  chats.agent = { run: request => behavior(request) };
  expressions.selector = async () => 'calm';
  const wait = async (predicate: () => Promise<boolean>) => { for (let n = 0; n < 400; n++) { await chats.tick(); await expressions.tick(); if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error('Expression acceptance timed out'); };
  const owner = async () => {
    const auth = await game.register(`expression_${randomUUID()}@example.test`, '测试主人', 'expression password 12345');
    const identity = await game.authenticate('Bearer ' + auth.accessToken), snapshot = (await game.initialize(identity, 'init')).snapshot;
    const send = async (text: string, key = randomUUID()) => (await chats.submit(identity, key, { text, surface: 'interior' })).body.id;
    return { auth, identity, petId: snapshot.pet.id, send };
  };
  const readFace = async (accessToken: string, path: string, version?: string) => {
    const response = await fetch(await app.getUrl() + '/v1/me/pet/chat' + path, { headers: { Authorization: 'Bearer ' + accessToken, ...(version ? { [CHAT_FACE_HEADER]: version } : {}) }, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    if (path.endsWith('/stream')) {
      const first = (await response.text()).split('\n').find(line => line.startsWith('data: '));
      assert.ok(first); return JSON.parse(first.slice(6)).expression;
    }
    return (await response.json() as any).expression;
  };
  const decision = (turnId: string) => db.chatExpressionDecision.findUniqueOrThrow({ where: { turnId } });
  const done = (id: string) => wait(async () => !['queued', 'running'].includes((await db.chatTurn.findUniqueOrThrow({ where: { id } })).status));
  try {
    await t.test('Jev can select all twelve built-ins and each chat endpoint negotiates six-face callers independently', async () => {
      const person = await owner();
      const keys = ['calm', 'happy', 'curious', 'thinking', 'sad', 'sleepy', 'shy', 'surprised', 'loving', 'worried', 'proud', 'playful'] as const;
      let turnId = '';
      for (const key of keys) {
        expressions.selector = async (_history, candidates) => { assert.deepEqual(Object.keys(candidates).sort(), [...keys].sort()); return key; };
        turnId = await person.send('一起聊聊'); await done(turnId);
        await wait(async () => (await decision(turnId)).status === 'ready');
        assert.deepEqual((await expressions.view(person.identity, person.petId)).expression, { id: key, key, label: CHAT_EXPRESSION_BUILTINS[key], frames: [], frameDurationsMs: [] });
      }
      for (const path of ['', `/${turnId}/events`, `/${turnId}/stream`]) {
        assert.equal((await readFace(person.auth.accessToken, path)).key, 'happy', path);
        assert.equal((await readFace(person.auth.accessToken, path, CHAT_FACE_VERSION)).key, 'playful', path);
      }
      assert.equal((await readFace(person.auth.accessToken, '', 'future')).key, 'happy');
      assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'playful');
    });
    await t.test('first receipt selects in parallel once; duplicate sends, retry and completed polling do not reselect', async () => {
      const person = await owner(); let release!: (key: string) => void, calls = 0;
      expressions.selector = async () => { calls++; return new Promise(resolve => { release = resolve; }); };
      const key = randomUUID(), ids = await Promise.all(Array.from({ length: 10 }, () => person.send('今天很开心', key)));
      assert.equal(new Set(ids).size, 1);
      await wait(async () => calls === 1); await done(ids[0]!);
      assert.equal((await decision(ids[0]!)).status, 'running');
      const pending = await chats.history(person.identity);
      assert.equal(pending.pendingExpressionTurnId, ids[0]);
      assert.ok(Number.isSafeInteger(pending.expressionRevision));
      release('happy'); await wait(async () => (await expressions.view(person.identity, person.petId)).expression.key === 'happy');
      const settled = await chats.history(person.identity); await expressions.tick(); assert.equal(calls, 1);
      assert.equal(settled.pendingExpressionTurnId, null);
      assert.ok(typeof settled.expressionRevision === 'number' && typeof pending.expressionRevision === 'number' && settled.expressionRevision > pending.expressionRevision);
      assert.equal((await chats.events(person.identity, ids[0]!, 0)).expressionRevision, settled.expressionRevision);
      behavior = async () => { throw new Error('synthetic failure'); };
      expressions.selector = async () => { calls++; return 'happy'; };
      const failed = await person.send('失败后核对'); await done(failed);
      await wait(async () => (await decision(failed)).status === 'ready');
      const count = calls; behavior = async r => { await r.text('重试已完成。'); };
      await chats.control(person.identity, randomUUID(), failed, 'retry'); await done(failed); await expressions.tick();
      assert.equal(calls, count);
      assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'happy');
    });
    await t.test('Jev gets exactly nine valid completed turns and the current user message without its reply', async () => {
      const person = await owner(); const first = await person.send('准备历史'); await done(first);
      const current = await db.chatTurn.findUniqueOrThrow({ where: { id: first } });
      for (let n = 0; n < 14; n++) await db.chatTurn.create({ data: { petId: person.petId, sessionId: person.identity.sessionId, epoch: current.epoch, memoryEpoch: current.memoryEpoch, userText: `history-${n}`, reply: `reply-${n}`, status: 'completed', createdAt: new Date(Date.now() - 60000 + n * 1000) } });
      for (const bad of [{ hidden: true }, { memorySuppressed: true }, { memoryEpoch: current.memoryEpoch + 1 }]) await db.chatTurn.create({ data: { petId: person.petId, sessionId: person.identity.sessionId, epoch: current.epoch, userText: 'excluded', reply: 'excluded', status: 'completed', ...bad } });
      let history: Array<{ user: string; assistant: string }> = [];
      expressions.selector = async values => { history = values; return 'thinking'; };
      await done(await person.send('最新的消息'));
      await wait(async () => history.length > 0);
      assert.equal(history.length, 10); assert.deepEqual(history.at(-1), { user: '最新的消息', assistant: '' });
      assert.ok(history.slice(0, -1).every(turn => turn.user !== 'excluded' && turn.assistant));
    });
    await t.test('delayed selection cannot overwrite a newer turn or a logged-out session', async () => {
      const person = await owner(); let firstRelease!: (key: string) => void, calls = 0;
      expressions.selector = async () => ++calls === 1 ? new Promise(resolve => { firstRelease = resolve; }) : 'curious';
      const first = await person.send('先等等'); await done(first); await wait(async () => calls === 1);
      const next = await person.send('新的话题'); await done(next); await wait(async () => (await decision(next)).status === 'ready');
      const newer = await chats.history(person.identity);
      firstRelease('sad'); await wait(async () => (await decision(first)).status === 'superseded');
      const afterLateReply = await chats.history(person.identity);
      assert.equal(afterLateReply.expression?.key, 'curious'); assert.equal(afterLateReply.expressionRevision, newer.expressionRevision);
      let logoutRelease!: (key: string) => void;
      expressions.selector = async () => new Promise(resolve => { logoutRelease = resolve; });
      const last = await person.send('退出前的消息'); await done(last); await wait(async () => !!logoutRelease);
      await game.logout(person.identity); logoutRelease('happy');
      await wait(async () => (await decision(last)).status === 'obsolete');
      const login = await game.login(person.auth.account.email!, 'expression password 12345');
      const relogged = await game.authenticate('Bearer ' + login.accessToken);
      assert.equal((await expressions.view(relogged, person.petId)).expression.key, 'curious');
    });
    await t.test('only an active chat-assigned pet display name appears in the header', async () => {
      const person = await owner(); assert.equal((await chats.history(person.identity)).displayName, null);
      expressions.selector = async () => 'calm';
      behavior = async r => { await assert.rejects(r.tool('create_memory', { scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', text: '团团' }, 'unconfirmed'), (error: any) => error.code === 'PET_NAME_NOT_CONFIRMED'); await r.text('那是朋友的名字。'); };
      await done(await person.send('我朋友的猫叫团团。'));
      assert.equal((await chats.history(person.identity)).displayName, null);
      behavior = async r => { await assert.rejects(r.tool('create_memory', { scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', text: '阿明' }, 'tentative-name'), (error: any) => error.code === 'PET_NAME_NOT_CONFIRMED'); await r.text('可以再想想。'); };
      await done(await person.send('你觉得阿明这个名字怎么样？'));
      assert.equal((await chats.history(person.identity)).displayName, null);
      behavior = async r => { await r.tool('create_memory', { scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', text: '团团' }, 'name'); await r.text('记住啦，我叫团团。'); };
      await done(await person.send('以后就叫你团团，请记住这个名字。'));
      assert.equal((await chats.history(person.identity)).displayName, '团团');
      assert.equal((await db.pet.findUniqueOrThrow({ where: { id: person.petId } })).nickname, '团团');
      const saved = await db.memoryEntry.findFirstOrThrow({ where: { petId: person.petId, canonicalKey: 'pet.display_name', status: 'active' } });
      behavior = async r => { await r.tool('delete_memory', { memoryId: saved.id, expectedRevision: saved.revision }, 'forget-name'); await r.text('已经忘记。'); };
      await done(await person.send('请忘记你的名字。'));
      assert.equal((await chats.history(person.identity)).displayName, null);
      behavior = async r => { await r.text('在这里陪你。'); };
    });
    await t.test('rename_pet atomically creates and changes the name, with idempotent replay and owner confirmation', async () => {
      const person = await owner(), other = await owner(); expressions.selector = async () => 'calm';
      behavior = async r => {
        const results = await Promise.all(Array.from({ length: 8 }, () => r.tool('rename_pet', { name: '团团' }, 'rename')));
        assert.equal(new Set(results.map((result: any) => result.revision)).size, 1);
        await r.text('我叫团团。');
      };
      const first = await person.send('以后叫团团'); await done(first);
      assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: first } })).status, 'completed');
      const saved = await db.memoryEntry.findFirstOrThrow({ where: { petId: person.petId, canonicalKey: 'pet.display_name', status: 'active' } });
      assert.equal(saved.revision, 1); assert.equal((await chats.history(person.identity)).displayName, '团团');
      behavior = async r => { await r.text('收到。'); await r.tool('rename_pet', { name: '豆豆' }, 'rename'); await r.text('改好啦，我叫豆豆。'); };
      const renamed = await person.send('你能改名叫豆豆吗？'); await done(renamed);
      assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: renamed } })).status, 'completed');
      const updated = await db.memoryEntry.findUniqueOrThrow({ where: { id: saved.id } });
      assert.equal(updated.text, '豆豆'); assert.equal(updated.revision, 2);
      assert.equal((await chats.events(person.identity, renamed, 0)).displayName, '豆豆');
      assert.equal((await game.snapshot(person.identity)).pet.nickname, '豆豆');
      assert.equal((await chats.history(other.identity)).displayName, null);
      behavior = async r => {
        await assert.rejects(r.tool('rename_pet', { name: '朋友' }, 'unconfirmed'), (e: any) => e.code === 'PET_NAME_NOT_CONFIRMED');
        await assert.rejects(r.tool('rename_pet', { name: '豆豆', petId: other.petId }, 'foreign'), (e: any) => e.code === 'INVALID_INPUT');
        await r.text('先保持现在的名字。');
      };
      await done(await person.send('朋友想改名为朋友'));
      assert.equal((await chats.history(person.identity)).displayName, '豆豆');
      for (const text of ['你知道我家另一只猫叫团子', '你知道我朋友的猫名字是团子', '我给另一只猫起名团子，你也叫它团子就好']) {
        behavior = async r => {
          for (const [tool, args] of [
            ['rename_pet', { name: '团子' }],
            ['create_memory', { scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', text: '团子' }],
            ['update_memory', { memoryId: saved.id, expectedRevision: 2, text: '团子' }],
          ] as const) await assert.rejects(r.tool(tool, args, `mention-${tool}`), (e: any) => e.code === 'PET_NAME_NOT_CONFIRMED');
          await r.text('那是另一只猫的名字。');
        };
        const mention = await person.send(text); await done(mention);
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: mention } })).status, 'completed');
        assert.equal((await chats.history(person.identity)).displayName, '豆豆');
        assert.equal((await db.memoryEntry.findUniqueOrThrow({ where: { id: saved.id } })).revision, 2);
      }
      behavior = async r => { await r.text('在这里陪你。'); };
    });
    await t.test('unavailable selections retain the current face and never purchase generation', async () => {
      const person = await owner(); let paid = 0;
      expressions.provider = { generate: async () => { paid++; throw new Error('must not generate'); }, download: async () => fixture.sheet };
      expressions.selector = async () => 'happy';
      await done(await person.send('今天很开心'));
      await wait(async () => (await expressions.view(person.identity, person.petId)).expression.key === 'happy');
      for (const choice of ['not_available', undefined]) {
        expressions.selector = async (_history, candidates) => {
          assert.ok(!Object.hasOwn(candidates, 'not_available')); return choice;
        };
        const invalid = await person.send('继续聊天'); await done(invalid);
        await wait(async () => (await decision(invalid)).status === 'failed');
        assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'happy');
      }
      assert.equal(paid, 0);
      assert.equal(await db.chatExpression.count({ where: { petId: person.petId } }), 0);
    });
    await t.test('a transient rate limit retries one durable decision; permanent rejection keeps the previous face', async () => {
      const person = await owner(), key = randomUUID();
      let requests = 0;
      expressions.selector = async () => {
        if (++requests === 1) throw new ExpressionProviderError('JEV_HTTP_ERROR', true, 429);
        return 'loving';
      };
      const ids = await Promise.all(Array.from({ length: 8 }, () => person.send('在吗', key)));
      assert.equal(new Set(ids).size, 1);
      const id = ids[0]!;
      await wait(async () => { const job = await decision(id); return job.status === 'queued' && job.attempts === 1; });
      assert.equal(await db.chatExpressionDecision.count({ where: { petId: person.petId } }), 1);
      await db.chatExpressionDecision.update({ where: { turnId: id }, data: { nextAt: new Date(0) } });
      await wait(async () => (await decision(id)).status === 'ready');
      assert.equal((await decision(id)).attempts, 2); assert.equal(requests, 2);
      assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'loving');
      await done(id);
      expressions.selector = async () => { requests++; throw new ExpressionProviderError('JEV_HTTP_ERROR', false, 403); };
      const rejected = await person.send('继续说');
      await wait(async () => (await decision(rejected)).status === 'failed');
      await expressions.tick();
      assert.equal((await decision(rejected)).attempts, 1); assert.equal(requests, 3);
      assert.match((await decision(rejected)).error ?? '', /JEV_HTTP_ERROR/);
      assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'loving');
      await done(rejected);
    });
    await t.test('repeated transient failures stop after three attempts even when the receipt is replayed', async () => {
      const person = await owner(), key = randomUUID(); let calls = 0;
      expressions.selector = async () => { calls++; throw new ExpressionProviderError('JEV_HTTP_ERROR', true, 503); };
      const id = await person.send('服务暂时不可用', key);
      for (let attempt = 1; attempt < 3; attempt++) {
        await wait(async () => { const job = await decision(id); return job.status === 'queued' && job.attempts === attempt; });
        await db.chatExpressionDecision.update({ where: { turnId: id }, data: { nextAt: new Date(0) } });
      }
      await wait(async () => (await decision(id)).status === 'failed');
      assert.equal(await person.send('服务暂时不可用', key), id);
      await expressions.tick(); assert.equal((await decision(id)).attempts, 3); assert.equal(calls, 3);
      assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'calm');
      await done(id);
    });
    await t.test('an expired running lease can recover and its late original response cannot replace the recovered face', async sub => {
      const person = await owner(), companion = app.get(CompanionService);
      const original = new ChatExpressions(companion, config, images), recovery = new ChatExpressions(companion, config, images);
      // Run only the two workers involved in this failover; the app still handles the actual chat receipt.
      sub.mock.method(expressions.decisions, 'tick', async () => {});
      let resolveOriginal: ((key: string) => void) | undefined, recoveredCalls = 0;
      original.selector = async () => new Promise(resolve => { resolveOriginal = resolve; });
      recovery.selector = async () => { recoveredCalls++; return 'proud'; };
      try {
        const turnId = await person.send('一起等回复');
        await wait(async () => { await original.tick(); return !!resolveOriginal; });
        assert.equal((await decision(turnId)).attempts, 1);
        await db.chatExpressionDecision.update({ where: { turnId }, data: { nextAt: new Date(0) } });
        await wait(async () => { await recovery.tick(); return (await decision(turnId)).status === 'ready'; });
        const settled = await decision(turnId);
        assert.equal(recoveredCalls, 1); assert.equal(settled.attempts, 2); assert.equal(settled.choice, 'proud');
        const presented = await db.chatExpressionState.findUniqueOrThrow({ where: { petId: person.petId } });
        resolveOriginal!('sad'); await original.onModuleDestroy();
        assert.deepEqual(await decision(turnId), settled);
        assert.equal((await db.chatExpressionState.findUniqueOrThrow({ where: { petId: person.petId } })).revision, presented.revision);
        assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'proud');
        await done(turnId);
      } finally { resolveOriginal?.('sad'); await original.onModuleDestroy(); await recovery.onModuleDestroy(); }
    });
    await t.test('reading a completed pre-upgrade turn neither enqueues it nor changes its text or the settled face', async () => {
      const person = await owner(); let calls = 0;
      expressions.selector = async () => { calls++; return 'thinking'; };
      const latest = await person.send('当前消息'); await done(latest); await wait(async () => (await decision(latest)).status === 'ready');
      const current = await db.chatTurn.findUniqueOrThrow({ where: { id: latest } });
      const history = await db.chatTurn.create({ data: { petId: current.petId, sessionId: current.sessionId, epoch: current.epoch, memoryEpoch: current.memoryEpoch,
        status: 'completed', userText: '旧消息', reply: '原来的回复', createdAt: new Date(current.createdAt.getTime() - 86400000) } });
      const before = await db.chatExpressionState.findUniqueOrThrow({ where: { petId: person.petId } });
      await chats.history(person.identity); await chats.events(person.identity, history.id, 0);
      const oldState = await chats.streamState(person.identity, history.id); await expressions.tick();
      assert.equal(oldState.turn.reply, '原来的回复'); assert.equal(oldState.pending.expression, false);
      assert.equal(await db.chatExpressionDecision.count({ where: { turnId: history.id } }), 0); assert.equal(calls, 1);
      assert.deepEqual(await db.chatExpressionState.findUniqueOrThrow({ where: { petId: person.petId } }), before);
    });
    await t.test('ready custom faces are selectable, ownership protected and deletion revokes them', async () => {
      const person = await owner(); expressions.selector = async () => 'calm';
      const source = await person.send('准备表情'); await done(source);
      const state = await db.chatExpressionState.findUniqueOrThrow({ where: { petId: person.petId } });
      const frames = [];
      for (let n = 0; n < 4; n++) {
        const id = randomUUID(); await images.store.savePng(id, fixture.template);
        frames.push(await db.mediaAsset.create({ data: { id, accountId: person.identity.accountId, kind: 'chat', width: 256, height: 256, bytes: fixture.template.length } }));
      }
      const face = await db.chatExpression.create({ data: { accountId: person.identity.accountId, petId: person.petId, appearanceVersionId: state.appearanceVersionId, createdByTurnId: source,
        sessionId: person.identity.sessionId, epoch: state.epoch, key: 'shy', label: '害羞', status: 'ready', frameIds: frames.map(f => f.id), frameDurationsMs: [150,150,150,150], quotaDay: '2026-11-05' } });
      expressions.selector = async (_history, candidates) => { assert.equal(candidates.shy, '害羞'); assert.equal(candidates.custom_1, '害羞'); return 'custom_1'; };
      await done(await person.send('有点害羞'));
      await wait(async () => (await expressions.view(person.identity, person.petId)).expression.id === face.id);
      const legacyFace = await readFace(person.auth.accessToken, '');
      assert.equal(legacyFace.id, face.id); assert.equal(legacyFace.key, 'shy'); assert.equal(legacyFace.frames.length, 4);
      const other = await owner();
      await assert.rejects(images.asset(other.identity, frames[0]!.id));
      expressions.selector = async () => 'calm';
      behavior = async r => { await assert.rejects(r.tool('delete_chat_expression', { expressionId: face.id }, 'no'), (e: any) => e.code === 'EXPRESSION_DELETE_NOT_REQUESTED'); await r.text('保留。'); };
      await done(await person.send('不要删除这个表情'));
      behavior = async r => { await r.tool('delete_chat_expression', { expressionId: face.id }, 'yes'); await r.text('已删除。'); };
      await done(await person.send('删除这个表情'));
      await assert.rejects(images.asset(person.identity, frames[0]!.id));
      behavior = async r => { await r.text('陪着你。'); };
      expressions.selector = async (_history, candidates) => { assert.ok(Object.hasOwn(candidates, 'shy')); assert.ok(!Object.hasOwn(candidates, 'custom_1')); return 'happy'; };
      await done(await person.send('继续'));
      await wait(async () => (await expressions.view(person.identity, person.petId)).expression.key === 'happy');
    });
    await t.test('an appearance change rejects an in-flight selection without choosing again', async () => {
      const person = await owner(); let release!: (key: string) => void, calls = 0;
      expressions.selector = async () => { calls++; return new Promise(resolve => { release = resolve; }); };
      const turnId = await person.send('换个新样子'); await done(turnId); await wait(async () => !!release);
      const previous = await db.petState.findUniqueOrThrow({ where: { petId: person.petId } });
      const appearance = await db.appearanceVersion.findUniqueOrThrow({ where: { id: previous.appearanceVersionId } });
      const next = await db.appearanceVersion.create({ data: { petId: person.petId, version: appearance.version + 1, referenceHash: appearance.referenceHash } });
      await db.petState.update({ where: { petId: person.petId }, data: { appearanceVersionId: next.id } }); release('happy');
      await wait(async () => (await decision(turnId)).status === 'obsolete');
      assert.equal((await expressions.view(person.identity, person.petId)).expression.key, 'calm'); assert.equal(calls, 1);
    });
    await t.test('historical submitted paid jobs become unknown without resubmitting', async () => {
      const person = await owner(); expressions.selector = async () => 'calm';
      const source = await person.send('恢复历史记录'); await done(source);
      const state = await db.chatExpressionState.findUniqueOrThrow({ where: { petId: person.petId } });
      let calls = 0; expressions.provider = { generate: async () => { calls++; throw new Error('must not replay'); }, download: async () => fixture.sheet };
      const job = await db.chatExpression.create({ data: { accountId: person.identity.accountId, petId: person.petId, appearanceVersionId: state.appearanceVersionId,
        createdByTurnId: source, sessionId: person.identity.sessionId, epoch: state.epoch, key: 'worried', label: '担心', quotaDay: '2026-11-05', status: 'submitted', chargeStatus: 'reserved', updatedAt: new Date(Date.now() - 150000) } });
      await expressions.tick();
      const recovered = await db.chatExpression.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(recovered.status, 'unknown'); assert.equal(recovered.chargeStatus, 'uncertain'); assert.equal(calls, 0);
      await db.chatExpression.update({ where: { id: job.id }, data: { status: 'queued', chargeStatus: 'none' } });
      await expressions.tick();
      assert.equal((await db.chatExpression.findUniqueOrThrow({ where: { id: job.id } })).status, 'obsolete');
      assert.equal(calls, 0);
    });
  } finally { await app.close(); await rm(media, { recursive: true, force: true }); }
});
