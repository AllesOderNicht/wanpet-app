import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { Database } from '../src/database';
import { GameService } from '../src/service';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { ImageService } from '../src/image-service';
import { CompanionService } from '../src/companion-service';
import { PetTextStream } from '../src/pet-text-stream';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
type Event = { name: string; cursor: number; data: any };
test('SSE committed snapshots, auth, resume and asynchronous presentation acceptance', async t => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173' });
  const app = await createApp(config); await app.listen(0, '127.0.0.1');
  const game = app.get(GameService), db = app.get(Database), chats = app.get(ChatService), companion = app.get(CompanionService);
  // These fixtures model committed worker updates; no provider or background request is exercised.
  for (const service of [chats, app.get(ChatExpressions), app.get(ImageService)]) clearInterval((service as any).timer);
  // Disable both interval and immediate dispatch: these tests publish worker states explicitly.
  (chats as any).stopped = true;
  chats.agent = { run: async () => { throw new Error('No model calls in snapshot fixtures'); } };
  const writer = new Database({ datasources: { db: { url } } });
  const base = await app.getUrl() + '/v1/me/pet/chat/';
  const owner = async () => {
    const auth = await game.register(`sse_${randomUUID()}@example.test`, 'SSE测试', 'stream password 12345');
    const identity = await game.authenticate('Bearer ' + auth.accessToken), snapshot = (await game.initialize(identity, randomUUID())).snapshot;
    const pet = await db.$transaction(tx => companion.ensure(tx, identity.accountId, snapshot.pet.id));
    const room = await db.chatRoom.upsert({ where: { petId: pet.petId }, create: { petId: pet.petId }, update: {} });
    const turn = await db.chatTurn.create({ data: { petId: pet.petId, sessionId: identity.sessionId, epoch: room.epoch, userText: 'synthetic', reply: 'partial', status: 'running' } });
    return { auth, identity, pet, turn };
  };
  const streams = new Set<() => void>();
  const open = async (person: Awaited<ReturnType<typeof owner>>, suffix = '', headers: Record<string, string> = {}) => {
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 8000); timer.unref();
    const response = await fetch(base + person.turn.id + '/stream' + suffix, { signal: abort.signal, headers: { Authorization: 'Bearer ' + person.auth.accessToken, ...headers } });
    const reader = response.body!.getReader(), decoder = new TextDecoder(); let text = '';
    const close = () => { clearTimeout(timer); abort.abort(); streams.delete(close); }; streams.add(close);
    const next = async (): Promise<Event> => {
      while (true) {
        const boundary = text.indexOf('\n\n');
        if (boundary >= 0) {
          const frame = text.slice(0, boundary); text = text.slice(boundary + 2);
          const name = frame.match(/^event: (.+)$/m)?.[1], data = frame.match(/^data: (.+)$/m)?.[1];
          if (name && data) return { name, data: JSON.parse(data), cursor: Number(frame.match(/^id: (\d+)$/m)?.[1] ?? 0) };
          continue;
        }
        const chunk = await reader.read(); if (chunk.done) throw new Error('Unexpected SSE EOF'); text += decoder.decode(chunk.value, { stream: true });
      }
    };
    const until = async (predicate: (event: Event) => boolean) => { while (true) { const event = await next(); if (predicate(event)) return event; } };
    return { response, next, until, close };
  };
  try {
    await t.test('an unauthorized or rolled-back stop does not terminate live delivery, including text received while the transaction held its locks', async () => {
      const person = await owner(), other = await owner(), publisher = chats.live.begin(person.turn.id, 1, new AbortController().signal);
      publisher.publish('visible before stop'); const stream = await open(person); assert.equal((await stream.next()).data.turn.reply, 'visible before stop');
      await assert.rejects(chats.control(other.identity, randomUUID(), person.turn.id, 'stop'), (error: any) => error.code === 'CHAT_NOT_FOUND');
      publisher.publish('visible after unauthorized stop'); assert.equal((await stream.until(e => e.data.turn?.reply === 'visible after unauthorized stop')).data.pending.text, true);
      const mutate = game.mutate.bind(game); let release!: () => void, held!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { held = resolve; });
      (game as any).mutate = (identity: unknown, key: string, operation: string, input: unknown, execute: (tx: unknown) => Promise<unknown>) => mutate(identity as any, key, operation, input, async tx => {
        await execute(tx); held(); await gate; throw new Error('synthetic stop rollback');
      });
      const stopping = chats.control(person.identity, randomUUID(), person.turn.id, 'stop');
      try {
        await ready; publisher.publish('latest text received during rolled-back stop'); release(); await assert.rejects(stopping, /synthetic stop rollback/);
        const resumed = await stream.until(e => e.data.turn?.reply === 'latest text received during rolled-back stop'); assert.equal(resumed.data.turn.status, 'running');
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: person.turn.id } })).reply, 'partial');
      } finally { release(); (game as any).mutate = mutate; }
      await chats.control(person.identity, randomUUID(), person.turn.id, 'stop');
      const stopped = await stream.until(e => e.data.turn?.status === 'cancelled'); assert.equal(stopped.data.turn.reply, 'latest text received during rolled-back stop'); assert.equal((await stream.next()).name, 'done'); stream.close();
    });
    await t.test('stopping saves a displayed live tail while its older persistence is blocked; an old idempotent stop cannot stop a retry', async () => {
      const person = await owner(), abort = new AbortController(), publisher = chats.live.begin(person.turn.id, 1, abort.signal), stopKey = randomUUID();
      let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
      const pump = new PetTextStream(async text => { await gate; await (chats as any).emit(person.turn, 'text', { text }, { reply: text }); }, abort.signal, undefined, publisher.publish);
      const observer = pump.response(); observer.event({ type: 'response.output_item.added', output_index: 0, item: { id: 'a', type: 'message', role: 'assistant' } });
      observer.event({ type: 'response.output_text.delta', item_id: 'a', output_index: 0, content_index: 0, delta: 'partial visible tail' });
      const stream = await open(person);
      try {
        assert.equal((await stream.next()).data.turn.reply, 'partial visible tail');
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: person.turn.id } })).reply, 'partial');
        await chats.control(person.identity, stopKey, person.turn.id, 'stop');
        const stopped = await stream.until(e => e.data.turn?.status === 'cancelled');
        assert.equal(stopped.data.turn.reply, 'partial visible tail'); assert.equal((await stream.next()).name, 'done');
        release(); await assert.rejects(pump.flush(), /CHAT_CONTEXT_CHANGED/);
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: person.turn.id } })).reply, 'partial visible tail');
        await db.chatTurn.update({ where: { id: person.turn.id }, data: { status: 'failed' } });
        await chats.control(person.identity, randomUUID(), person.turn.id, 'retry');
        const newer = chats.live.begin(person.turn.id, 2, new AbortController().signal); newer.publish('new attempt');
        await chats.control(person.identity, stopKey, person.turn.id, 'stop'); newer.publish('new attempt still live'); publisher.publish('old attempt must not write');
        assert.equal(chats.live.source(person.turn.id).current()!.text, 'new attempt still live');
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: person.turn.id } })).status, 'queued'); chats.live.invalidate(person.turn.id, 2);
      } finally { release(); abort.abort(); stream.close(); await pump.close(); }
    });
    await t.test('upstream failure preserves the already visible partial tail under current session and attempt guards', async () => {
      const person = await owner(), previous = chats.agent; let fail!: () => void;
      const gate = new Promise<void>(resolve => { fail = resolve; });
      chats.agent = { run: async request => { request.live?.('partial before upstream failure'); await gate; throw new Error('Synthetic upstream failure'); } };
      const stream = await open(person), run = (chats as any).run(person.turn, person.identity, new AbortController());
      try {
        const live = await stream.until(e => e.data.turn?.reply === 'partial before upstream failure'); assert.equal(live.data.pending.text, true);
        fail(); await run;
        const failed = await stream.until(e => e.data.turn?.status === 'failed'); assert.equal(failed.data.turn.reply, 'partial before upstream failure');
        assert.equal(failed.data.turn.error, 'CHAT_GENERATION_FAILED'); assert.equal((await stream.next()).name, 'done');
        assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: person.turn.id } })).reply, 'partial before upstream failure');
      } finally { fail(); await run; chats.agent = previous; stream.close(); }
    });
    await t.test('snapshot cursor and cumulative turn use one RepeatableRead snapshot despite another connection committing between reads', async () => {
      const person = await owner(), first = await db.chatEvent.create({ data: { turnId: person.turn.id, type: 'text', data: { text: 'partial' } } });
      const original = (chats as any).owned.bind(chats); let inserted = false, nextCursor = 0;
      (chats as any).owned = async (...args: any[]) => {
        const row = await original(...args);
        if (!inserted) {
          inserted = true;
          nextCursor = await writer.$transaction(async tx => {
            await tx.chatTurn.update({ where: { id: row.id }, data: { reply: 'committed later' } });
            return (await tx.chatEvent.create({ data: { turnId: row.id, type: 'text', data: { text: 'committed later' } } })).id;
          });
        }
        return row;
      };
      try {
        const before = await chats.streamState(person.identity, person.turn.id); assert.equal(before.turn.reply, 'partial'); assert.equal(before.cursor, first.id);
      } finally { (chats as any).owned = original; }
      const after = await chats.streamState(person.identity, person.turn.id); assert.equal(after.turn.reply, 'committed later'); assert.equal(after.cursor, nextCursor);
    });
    await t.test('HTTP stream delivers partial text, cross-connection updates, same-cursor failure and final state before done; reconnect always sends state', async () => {
      const person = await owner(), stream = await open(person, '?after=999999');
      assert.equal(stream.response.status, 200); assert.match(stream.response.headers.get('content-type')!, /text\/event-stream/);
      assert.equal(stream.response.headers.get('x-accel-buffering'), 'no'); assert.equal(stream.response.headers.get('cache-control'), 'no-store, no-transform');
      const first = await stream.next(); assert.equal(first.name, 'state'); assert.equal(first.data.turn.reply, 'partial'); assert.equal(first.cursor, 0);
      await writer.$transaction(async tx => { await tx.chatTurn.update({ where: { id: person.turn.id }, data: { reply: 'partial plus' } }); await tx.chatEvent.create({ data: { turnId: person.turn.id, type: 'text', data: { text: 'partial plus' } } }); });
      const second = await stream.until(e => e.data.turn?.reply === 'partial plus'); assert.ok(second.cursor > first.cursor);
      stream.close();
      const resumed = await open(person, '', { 'Last-Event-ID': String(second.cursor) });
      const resumedState = await resumed.next(); assert.equal(resumedState.name, 'state'); assert.equal(resumedState.data.turn.reply, 'partial plus');
      await writer.chatTurn.update({ where: { id: person.turn.id }, data: { status: 'failed', error: 'CHAT_GENERATION_FAILED' } });
      const final = await resumed.until(e => e.data.turn?.status === 'failed'); assert.equal(final.cursor, second.cursor); assert.equal(final.data.pending.text, false);
      const done = await resumed.next(); assert.equal(done.name, 'done'); assert.deepEqual(done.data, { attempt: 1, cursor: second.cursor }); resumed.close();
      const terminal = await open(person, '', { 'Last-Event-ID': String(second.cursor) }); assert.equal((await terminal.next()).name, 'state'); assert.equal((await terminal.next()).name, 'done'); terminal.close();
      assert.equal((await chats.events(person.identity, person.turn.id, second.cursor)).turn.status, 'failed');
    });
    await t.test('a separate process publishes a committed update to an already open SSE connection', async () => {
      const person = await owner(), stream = await open(person); await stream.next();
      await promisify(execFile)(process.execPath, ['-e', `
        const { PrismaClient } = require('@prisma/client');
        const db = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
        (async () => {
          await db.$transaction(async tx => {
            await tx.chatTurn.update({ where: { id: process.env.SSE_TEST_TURN }, data: { reply: 'other process', status: 'completed' } });
            await tx.chatEvent.create({ data: { turnId: process.env.SSE_TEST_TURN, type: 'text', data: { text: 'other process' } } });
          });
        })().catch(() => { process.exitCode = 1; }).finally(() => db.$disconnect());
      `], { env: { ...process.env, SSE_TEST_TURN: person.turn.id } });
      const published = await stream.until(e => e.data.turn?.reply === 'other process'); assert.equal(published.name, 'state'); assert.ok(published.cursor > 0);
      assert.equal((await stream.next()).name, 'done'); stream.close();
    });
    await t.test('text completion waits for the image and this turn expression; unknown and proposed jobs end without repurchasing', async () => {
      const person = await owner(); await db.chatTurn.update({ where: { id: person.turn.id }, data: { status: 'completed' } });
      const image = await db.imageJob.create({ data: { accountId: person.identity.accountId, petId: person.pet.petId, turnId: person.turn.id, epoch: person.turn.epoch, origin: 'request', prompt: 'synthetic', status: 'submitted', submittedAt: new Date() } });
      const expression = await db.chatExpression.create({ data: { accountId: person.identity.accountId, petId: person.pet.petId, createdByTurnId: person.turn.id, appearanceVersionId: person.pet.appearanceVersionId, sessionId: person.identity.sessionId, epoch: person.turn.epoch, key: 'synthetic', label: 'synthetic', quotaDay: '2099-01-01', status: 'processing' } });
      await db.chatExpressionState.create({ data: { petId: person.pet.petId, accountId: person.identity.accountId, sessionId: person.identity.sessionId, turnId: person.turn.id, appearanceVersionId: person.pet.appearanceVersionId, epoch: person.turn.epoch, status: 'ready', expressionId: expression.id } });
      const stream = await open(person), initial = await stream.next(); assert.deepEqual(initial.data.pending, { text: false, image: true, expression: true });
      await writer.imageJob.update({ where: { id: image.id }, data: { status: 'unknown' } });
      const imageFinished = await stream.until(e => e.data.pending?.image === false); assert.equal(imageFinished.data.pending.expression, true);
      await writer.chatExpression.update({ where: { id: expression.id }, data: { status: 'unknown' } });
      const final = await stream.next(); assert.equal(final.name, 'state'); assert.deepEqual(final.data.pending, { text: false, image: false, expression: false }); assert.equal((await stream.next()).name, 'done'); stream.close();
      await db.imageJob.update({ where: { id: image.id }, data: { status: 'proposed' } }); assert.equal((await chats.streamState(person.identity, person.turn.id)).pending.image, false);
      assert.equal(await db.imageCharge.count({ where: { jobId: image.id } }), 0);
    });
    await t.test('stop without events is pushed; retry includes a new attempt; hidden/deleted turns close as SSE errors', async () => {
      const person = await owner(), stream = await open(person); await stream.next();
      await chats.control(person.identity, randomUUID(), person.turn.id, 'stop');
      const cancelled = await stream.next(); assert.equal(cancelled.name, 'state'); assert.equal(cancelled.data.turn.status, 'cancelled'); assert.equal(cancelled.cursor, 0); assert.equal((await stream.next()).name, 'done'); stream.close();
      await db.chatTurn.update({ where: { id: person.turn.id }, data: { status: 'failed' } });
      await chats.control(person.identity, randomUUID(), person.turn.id, 'retry');
      const retry = await open(person), next = await retry.next(); assert.equal(next.data.attempt, 2); assert.equal(next.data.turn.status, 'queued');
      await chats.control(person.identity, randomUUID(), person.turn.id, 'delete');
      const error = await retry.next(); assert.equal(error.name, 'error'); assert.deepEqual(error.data, { code: 'CHAT_NOT_FOUND', retryable: false }); retry.close();
    });
    await t.test('HTTP auth, malformed cursor, CORS, ownership and revoked sessions are enforced', async () => {
      const person = await owner(), other = await owner(), path = base + person.turn.id + '/stream';
      assert.equal((await fetch(path)).status, 401);
      assert.equal((await fetch(path, { headers: { Authorization: 'Bearer ' + other.auth.accessToken } })).status, 404);
      for (const cursor of ['-1', 'abc', '9007199254740992']) assert.equal((await fetch(path, { headers: { Authorization: 'Bearer ' + person.auth.accessToken, 'Last-Event-ID': cursor } })).status, 400);
      const cors = await fetch(path, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Authorization,Last-Event-ID' } });
      assert.match(cors.headers.get('access-control-allow-headers')!, /Last-Event-ID/i);
      const stream = await open(person); await stream.next(); await game.logout(person.identity);
      const error = await stream.next(); assert.equal(error.name, 'error'); assert.deepEqual(error.data, { code: 'UNAUTHENTICATED', retryable: false }); stream.close();
      assert.equal((await fetch(path, { headers: { Authorization: 'Bearer ' + person.auth.accessToken } })).status, 401);
      const passwordOwner = await owner(), passwordStream = await open(passwordOwner); await passwordStream.next();
      await game.changePassword(passwordOwner.identity, 'stream password 12345', 'changed stream password 12345');
      const revoked = await passwordStream.next(); assert.equal(revoked.name, 'error'); assert.deepEqual(revoked.data, { code: 'UNAUTHENTICATED', retryable: false }); passwordStream.close();
      const login = await game.login(passwordOwner.auth.account.email!, 'changed stream password 12345');
      const fresh = await open({ ...passwordOwner, auth: login }); assert.equal((await fresh.next()).data.turn.id, passwordOwner.turn.id); fresh.close();
    });
  } finally { for (const close of [...streams]) close(); await app.close(); await writer.$disconnect(); }
});
