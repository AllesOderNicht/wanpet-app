import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { ChatStreams, streamCursor } from '../src/chat-stream';
import { ApiError } from '../src/errors';
import { chatTiming, chatTrace, type ChatTimingRecord } from '../src/chat-stream-timing';
import { ChatService } from '../src/chat-service';
import { ChatLiveHub } from '../src/chat-live-hub';
import { PetTextStream } from '../src/pet-text-stream';
import type { ChatStreamState } from '@wanpet/contracts' with { 'resolution-mode': 'import' };

const timing = { pollMs: 2, heartbeatMs: 10, lifetimeMs: 1000, drainMs: 100 };
const state = (reply = '', pending = true): ChatStreamState => ({ attempt: 1, cursor: 7,
  turn: { id: 'synthetic', userText: 'hello', reply, status: pending ? 'running' : 'completed', createdAt: new Date(0).toISOString(), error: null, invitation: null, memoryStatus: 'ready' },
  pending: { text: pending, image: false, expression: false } });
class Response extends EventEmitter {
  headers = new Map<string, string>(); frames: string[] = []; headersSent = false; writableEnded = false; destroyed = false; blocked = false;
  setHeader(key: string, value: string) { this.headers.set(key, value); }
  flushHeaders() { this.headersSent = true; }
  write(frame: string) { this.frames.push(frame); return !this.blocked; }
  end() { this.writableEnded = true; this.emit('close'); }
  destroy() { this.destroyed = true; this.emit('close'); }
  get raw() { return this as unknown as ServerResponse; }
}
async function until(check: () => boolean) { for (let n = 0; n < 200; n++) { if (check()) return; await delay(2); } throw new Error('stream unit timeout'); }

test('HTTP live text bypasses held database commit and read, coalesces real 20ms deltas, and waits for durability before done', async () => {
  const hub = new ChatLiveHub(), abort = new AbortController(), publisher = hub.begin('synthetic', 1, abort.signal), streams = new ChatStreams({ ...timing, pollMs: 5, heartbeatMs: 1000 });
  let commit!: () => void, releaseRead!: () => void, current = state(), reads = 0, modelFinished = false;
  const commitGate = new Promise<void>(resolve => { commit = resolve; }), readGate = new Promise<void>(resolve => { releaseRead = resolve; });
  const read = async () => { if (reads++) await readGate; return current; };
  const server = createServer((_req, response) => { void streams.open('s', response, read, undefined, hub.source('synthetic')); });
  const pump = new PetTextStream(async text => { await commitGate; current = { ...current, turn: { ...current.turn, reply: text } }; }, abort.signal, undefined, publisher.publish);
  const responseText = pump.response(), received: ChatStreamState[] = [];
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const connection = new AbortController();
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/stream`, { signal: connection.signal });
    const reader = response.body!.getReader(), decoder = new TextDecoder(); let buffered = '';
    const consuming = (async () => {
      try {
        for (;;) { const chunk = await reader.read(); if (chunk.done) return; buffered += decoder.decode(chunk.value, { stream: true });
          let end: number; while ((end = buffered.indexOf('\n\n')) >= 0) { const frame = buffered.slice(0, end); buffered = buffered.slice(end + 2); if (frame.includes('event: state\n')) received.push(JSON.parse(frame.match(/^data: (.+)$/m)![1]!)); }
        }
      } catch (error) { if (!connection.signal.aborted) throw error; }
    })();
    await until(() => reads >= 2);
    responseText.event({ type: 'response.output_item.added', output_index: 0, item: { id: 'a', type: 'message', role: 'assistant' } });
    for (let i = 0; i < 7; i++) { responseText.event({ type: 'response.output_text.delta', item_id: 'a', output_index: 0, content_index: 0, delta: '文' }); await delay(20); }
    await until(() => received.some(s => s.turn.reply.length === 7));
    assert.equal(modelFinished, false); assert.equal(current.turn.reply, ''); assert.equal(reads, 2);
    assert.ok(received.filter(s => s.turn.reply.length > 0).length >= 3);
    assert.ok(received.every(s => s.pending.text));
    const canonical = pump.finish('最终校准'); await until(() => received.some(s => s.turn.reply === '最终校准'));
    assert.equal(current.turn.reply, ''); commit(); await canonical; modelFinished = true;
    current = { ...current, turn: { ...current.turn, status: 'completed' }, pending: { ...current.pending, text: false } }; publisher.finish(); releaseRead();
    await consuming; assert.equal(received.at(-1)!.turn.reply, '最终校准'); assert.equal(received.at(-1)!.pending.text, false);
  } finally { commit(); releaseRead(); abort.abort(); connection.abort(); streams.close(); await pump.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); hub.close(); }
});

test('live hub isolates attempts, preserves final cache, and rolls back a guarded stop hold', () => {
  const hub = new ChatLiveHub(), signal = new AbortController(), first = hub.begin('turn', 1, signal.signal), source = hub.source('turn');
  first.publish('已显示'); const hold = hub.hold('turn', 1)!;
  const nested = hub.hold('turn', 1)!;
  first.publish('已显示尾段'); assert.equal(source.current()!.text, '已显示'); hold.rollback(); hold.rollback(); assert.equal(source.current()!.text, '已显示'); nested.rollback(); assert.equal(source.current()!.text, '已显示尾段');
  const stop = hub.hold('turn', 1)!; first.publish('停止后的旧token'); stop.commit(); first.publish('仍旧'); assert.equal(source.current()!.text, '已显示尾段');
  const second = hub.begin('turn', 2, new AbortController().signal); first.publish('旧轮'); second.publish('新轮'); hub.invalidate('turn', 1);
  assert.equal(source.current()!.attempt, 2); assert.equal(source.current()!.text, '新轮'); second.finish(); assert.equal(source.current()!.text, '新轮'); hub.close();
});

test('live reconnect overlays a stale DB base and a blocked writer recomputes instead of replaying queued intermediate frames', async () => {
  const hub = new ChatLiveHub(), publisher = hub.begin('synthetic', 1, new AbortController().signal); publisher.publish('最新尾段'); publisher.finish();
  const response = new Response(), streams = new ChatStreams(timing); let current = state('旧');
  const running = streams.open('s', response.raw, async () => current, undefined, hub.source('synthetic'));
  await until(() => response.frames.some(f => f.includes('最新尾段'))); assert.doesNotMatch(response.frames.join(''), /"reply":"旧"/);
  current = state('最新尾段', false); await running;
  const active = hub.begin('synthetic', 2, new AbortController().signal), blocked = new Response(); current = { ...state(), attempt: 2 };
  const pending = streams.open('s', blocked.raw, async () => current, undefined, hub.source('synthetic'));
  await until(() => blocked.frames.some(f => f.includes('event: state'))); blocked.blocked = true; active.publish('一');
  await until(() => blocked.frames.some(f => f.includes('"reply":"一"')));
  active.publish('一二'); active.publish('一二三'); await delay(45);
  blocked.blocked = false; blocked.emit('drain'); await until(() => blocked.frames.some(f => f.includes('一二三')));
  assert.doesNotMatch(blocked.frames.join(''), /"reply":"一二"/);
  current = { ...state('一二三', false), attempt: 2 }; active.finish(); await pending; hub.close();
});

test('SSE cursor is a bounded decimal resume hint; header takes precedence', () => {
  assert.equal(streamCursor(undefined), 0); assert.equal(streamCursor('12', '3'), 12); assert.equal(streamCursor(undefined, '4'), 4);
  for (const value of ['', '-1', '1.2', 'Infinity', 'NaN', '1e3', ' 1', '9007199254740992', ['1']]) assert.throws(() => streamCursor(value));
});
test('SSE sends a partial cumulative snapshot before completion, including same-cursor status changes', async () => {
  const streams = new ChatStreams(timing), response = new Response(); let current = state('first');
  const running = streams.open('session', response.raw, async () => current);
  await until(() => response.frames.some(f => f.includes('"reply":"first"')));
  assert.equal(response.writableEnded, false); assert.equal(response.headers.get('X-Accel-Buffering'), 'no');
  current = state('first second', false); await running;
  const frames = response.frames.join('');
  assert.equal((frames.match(/event: state/g) ?? []).length, 2);
  assert.equal((frames.match(/id: 7/g) ?? []).length, 3);
  assert.ok(frames.indexOf('"reply":"first second"') < frames.indexOf('event: done'));
});
test('SSE errors before headers remain HTTP errors; subsequent errors are sanitized SSE only', async () => {
  const streams = new ChatStreams(timing), initial = new Response();
  await assert.rejects(streams.open('s', initial.raw, async () => { throw new ApiError(404, 'CHAT_NOT_FOUND', 'missing'); }));
  assert.equal(initial.headersSent, false); assert.deepEqual(initial.frames, []);
  for (const error of [new ApiError(401, 'UNAUTHENTICATED', 'private message'), new Error('postgresql://do-not-serialize')]) {
    const response = new Response(); let reads = 0;
    await streams.open('s', response.raw, async () => { if (reads++) throw error; return state(); });
    const frames = response.frames.join(''); assert.match(frames, /event: error/); assert.doesNotMatch(frames, /private message|postgresql/);
    assert.match(frames, error instanceof ApiError ? /"retryable":false/ : /"retryable":true/);
  }
});
test('SSE connection limit, client close and shutdown release every session slot and timer', async () => {
  const streams = new ChatStreams(timing), responses = Array.from({ length: 4 }, () => new Response()); let reads = 0;
  const read = async () => { reads++; return state(); };
  const running = responses.map(r => streams.open('s', r.raw, read));
  await assert.rejects(streams.open('s', new Response().raw, read), (error: any) => error.code === 'CHAT_STREAM_LIMIT');
  responses[0]!.destroy(); await running[0];
  const replacement = new Response(), extra = streams.open('s', replacement.raw, read);
  streams.close(); await Promise.all([...running, extra]);
  const count = reads; await delay(15); assert.equal(reads, count);
  const terminal = new Response(); await streams.open('s', terminal.raw, async () => state('', false)); assert.equal(terminal.writableEnded, true);
  const failed = new Response(), job = streams.open('s', failed.raw, read);
  await until(() => failed.headersSent); failed.emit('error', new Error('socket failure')); await job;
  assert.equal(failed.destroyed, true); assert.equal(failed.listenerCount('drain'), 0);
});
test('SSE backpressure pauses reads and bounds queued frames, drain resumes the latest full snapshot', async () => {
  const streams = new ChatStreams(timing), response = new Response(); response.blocked = true; let current = state('old'), reads = 0;
  const running = streams.open('s', response.raw, async () => { reads++; return current; });
  await until(() => response.frames.length > 0); await delay(15);
  assert.equal(reads, 1); assert.equal(response.frames.length, 1);
  current = state('latest', false); response.blocked = false; response.emit('drain'); await running;
  assert.match(response.frames.join(''), /"reply":"latest"/);
  const stalled = new Response(); stalled.blocked = true;
  await new ChatStreams({ ...timing, drainMs: 5 }).open('s', stalled.raw, async () => state());
  assert.equal(stalled.destroyed, true); assert.equal(stalled.frames.length, 1);
});
test('SSE emits heartbeat comments and rotates active connections without a misleading done', async () => {
  const response = new Response();
  await new ChatStreams({ ...timing, heartbeatMs: 5, lifetimeMs: 20 }).open('s', response.raw, async () => state());
  const frames = response.frames.join(''); assert.match(frames, /: ping\n\n/); assert.match(frames, /CHAT_STREAM_ROTATE/); assert.doesNotMatch(frames, /event: done/);
  assert.equal((frames.match(/event: state/g) ?? []).length, 1);
});
test('diagnostics correlate by a short turn digest and whitelist numeric metadata without user content', async () => {
  const logs: ChatTimingRecord[] = [], identifier = '00000000-0000-4000-8000-000000000001';
  const diagnostic = chatTiming(identifier, 2, record => logs.push(record));
  diagnostic('model_first_byte', { bytes: 3, text: 'PRIVATE', accountId: 'PRIVATE', token: 'PRIVATE' } as any);
  assert.equal(logs[0]!.trace, chatTrace(identifier)); assert.match(logs[0]!.trace, /^[a-f0-9]{12}$/);
  assert.equal(logs[0]!.attempt, 2); assert.equal(logs[0]!.bytes, 3); assert.doesNotMatch(JSON.stringify(logs), /PRIVATE|00000000-/);
  assert.deepEqual(Object.keys(logs[0]!).sort(), ['attempt', 'bytes', 'elapsedMs', 'stage', 'timestampMs', 'trace']);
  const response = new Response(), streams = new ChatStreams(timing);
  await streams.open('private-session', response.raw, async () => state('private reply', false), diagnostic);
  assert.deepEqual(logs.slice(1).map(r => r.stage), ['sse_open', 'sse_state_write', 'sse_done', 'sse_close']);
  assert.doesNotMatch(JSON.stringify(logs), /private-session|private reply/); assert.equal(logs[2]!.chars, 13); assert.equal(logs[2]!.cursor, 7);
});

test('DB text timing is emitted after transaction commit and excludes rolled-back or duplicate text', async () => {
  const logs: ChatTimingRecord[] = [], original = { id: 'synthetic', petId: 'private-pet', sessionId: 'private-session', attempt: 1 };
  const diagnostic = chatTiming(original.id, 1, r => logs.push(r));
  let release!: () => void, rejectCommit = false, currentReply = '', inserted = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tx = { pet: { findUniqueOrThrow: async () => ({ player: { accountId: 'private-account' } }) }, chatTurn: { update: async () => {} }, chatEvent: { create: async () => ({ id: ++inserted }) } };
  const service = Object.assign(Object.create(ChatService.prototype), {
    game: { db: { $transaction: async (work: (tx: unknown) => Promise<void>) => { await work(tx); await gate; if (rejectCommit) throw new Error('synthetic rollback'); } } },
    companion: { lock: async () => {} }, guard: async () => ({ reply: currentReply }),
  });
  const writing = service.emit(original, 'text', { text: 'private reply' }, { reply: 'private reply' }, undefined, diagnostic);
  await delay(2); assert.equal(logs.length, 0); release(); await writing;
  assert.deepEqual(logs.map(r => r.stage), ['db_text_commit']); assert.equal(logs[0]!.cursor, 1); assert.equal(logs[0]!.chars, 13);
  currentReply = 'private reply'; await service.emit(original, 'text', { text: 'private reply' }, {}, undefined, diagnostic); assert.equal(inserted, 1); assert.equal(logs.length, 1);
  currentReply = ''; rejectCommit = true;
  await assert.rejects(service.emit(original, 'text', { text: 'different' }, {}, undefined, diagnostic), /synthetic rollback/);
  assert.equal(logs.length, 1); assert.doesNotMatch(JSON.stringify(logs), /private|different/);
});

test('diagnostics are disabled by default and enabled logs retain only the metadata whitelist', () => {
  const previous = process.env.PET_CHAT_STREAM_DIAGNOSTICS, output: string[] = [], info = console.info;
  try {
    console.info = value => { output.push(String(value)); }; delete process.env.PET_CHAT_STREAM_DIAGNOSTICS;
    chatTiming('private-turn', 1)('turn_start'); assert.deepEqual(output, []);
    process.env.PET_CHAT_STREAM_DIAGNOSTICS = 'true'; chatTiming('private-turn', 1)('turn_start');
    assert.equal(output.length, 1); assert.match(output[0]!, /^\[wanpet\.chat\.stream\] /); assert.doesNotMatch(output[0]!, /private-turn/);
    assert.doesNotThrow(() => chatTiming('synthetic', 1, () => { throw new Error('diagnostic failure'); })('turn_start'));
  } finally { console.info = info; if (previous === undefined) delete process.env.PET_CHAT_STREAM_DIAGNOSTICS; else process.env.PET_CHAT_STREAM_DIAGNOSTICS = previous; }
});

test('delta diagnostics log first immediately then at most every 200ms, without delaying first visible delta', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  try {
    const logs: ChatTimingRecord[] = [], diagnostic = chatTiming('synthetic', 1, r => logs.push(r));
    diagnostic('model_delta_accepted', { chars: 1 }); diagnostic('model_delta_accepted', { chars: 2 });
    diagnostic('model_delta_ignored'); diagnostic('model_delta_ignored'); diagnostic('model_first_visible_delta', { chars: 2 });
    t.mock.timers.tick(199); diagnostic('model_delta_accepted', { chars: 3 });
    assert.deepEqual(logs.map(r => r.stage), ['model_delta_accepted', 'model_delta_ignored', 'model_first_visible_delta']);
    t.mock.timers.tick(1); diagnostic('model_delta_accepted', { chars: 4 });
    assert.equal(logs.at(-1)!.chars, 4); assert.equal(logs.at(-1)!.elapsedMs, 200);
  } finally { t.mock.timers.reset(); }
});
