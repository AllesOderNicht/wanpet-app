import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PetTextStream } from '../src/pet-text-stream';
import { proxyPetResponse, PET_TOOL_NAMES } from '../src/pet-model-proxy';
import { chatTiming, type ChatTimingRecord } from '../src/chat-stream-timing';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

const added = (id: string, output_index = 0, extra = {}) => ({ type: 'response.output_item.added', output_index, item: { id, type: 'message', role: 'assistant', ...extra } });
const delta = (item_id: string, text: string, output_index = 0) => ({ type: 'response.output_text.delta', item_id, output_index, content_index: 0, delta: text });

test('provider text is visible before completion and SDK reconciliation replaces rather than appends', async () => {
  const values: string[] = [], pump = new PetTextStream(async text => { values.push(text); }, new AbortController().signal);
  try {
    const response = pump.response(); response.event(added('a')); response.event(delta('a', '你'));
    await pump.flush(); assert.deepEqual(values, ['你']);
    response.event(delta('a', '好')); response.event({ type: 'response.output_text.done', item_id: 'a', output_index: 0, content_index: 0, text: '你好。' });
    await response.finish(); await pump.finish('你好。');
    assert.deepEqual(values, ['你', '你好。']);
  } finally { await pump.close(); }
});

test('only classified assistant output text is published, with separate response IDs and stable ordering', async () => {
  const values: string[] = [], pump = new PetTextStream(async text => { values.push(text); }, new AbortController().signal);
  try {
    const first = pump.response(), second = pump.response();
    first.event(delta('unknown', 'SECRET'));
    first.event(added('reason', 0, { type: 'reasoning' })); first.event(delta('reason', 'SECRET'));
    first.event(added('analysis', 0, { channel: 'analysis' })); first.event(delta('analysis', 'SECRET'));
    first.event({ type: 'response.reasoning_summary_text.delta', delta: 'SECRET' });
    first.event({ type: 'response.function_call_arguments.delta', delta: 'SECRET' });
    second.event(added('same')); second.event(delta('same', '工具完成。'));
    await pump.flush(); assert.deepEqual(values, []);
    first.event(added('same')); first.event({ ...delta('same', '我先看看。'), sequence_number: 2 });
    first.event({ ...delta('same', '重复'), sequence_number: 2 });
    await first.finish(); await second.finish();
    assert.equal(values.at(-1), '我先看看。\n\n工具完成。');
    assert.ok(!values.join('').includes('SECRET')); assert.ok(!values.join('').includes('重复'));
  } finally { await pump.close(); }
});

test('bursts coalesce while a write is pending and flush forms a tool barrier', async () => {
  const values: string[] = []; let release!: () => void;
  const pump = new PetTextStream(async text => { values.push(text); if (values.length === 1) await new Promise<void>(resolve => { release = resolve; }); }, new AbortController().signal);
  try {
    const response = pump.response(); response.event(added('a')); response.event(delta('a', '一'));
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 0; i < 50; i++) response.event(delta('a', '二'));
    let flushed = false; const barrier = pump.flush().then(() => { flushed = true; });
    await new Promise(resolve => setImmediate(resolve)); assert.equal(flushed, false); assert.equal(values.length, 1);
    release(); await barrier; assert.equal(values.length, 2); assert.equal(values[1], '一' + '二'.repeat(50));
  } finally { await pump.close(); }
});

test('aborting drops delayed writes and a failed write is propagated without an unhandled rejection', async () => {
  const values: string[] = [], abort = new AbortController(), pump = new PetTextStream(async text => { values.push(text); }, abort.signal);
  const response = pump.response(); response.event(added('a')); response.event(delta('a', '一')); await pump.flush();
  response.event(delta('a', '二')); abort.abort(); await pump.close();
  await new Promise(resolve => setTimeout(resolve, 220)); assert.deepEqual(values, ['一']);
  const failed = new PetTextStream(async () => { throw new Error('write failed'); }, new AbortController().signal);
  const stream = failed.response(); stream.event(added('a')); stream.event(delta('a', '一'));
  await assert.rejects(failed.flush(), /write failed/); await failed.close();
});

test('the 200ms window coalesces tokens and the final flush preserves the tail', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const values: string[] = [], pump = new PetTextStream(async text => { values.push(text); }, new AbortController().signal);
  try {
    const response = pump.response(); response.event(added('a')); response.event(delta('a', '一')); await pump.flush();
    response.event(delta('a', '二')); response.event(delta('a', '三'));
    t.mock.timers.tick(199); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(values, ['一']);
    t.mock.timers.tick(1); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(values, ['一', '一二三']);
    response.event(delta('a', '四')); await response.finish(); assert.equal(values.at(-1), '一二三四');
  } finally { await pump.close(); t.mock.timers.reset(); }
});

class ProxyResponse extends EventEmitter {
  headersSent = false; statusCode = 0; frames: string[] = []; destroyed = false; flushed = false;
  writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; }
  flushHeaders() { this.flushed = true; }
  write(frame: string) { this.frames.push(frame); return true; }
  end(frame?: string) { if (frame) this.frames.push(frame); this.emit('close'); }
  destroy() { this.destroyed = true; this.emit('close'); }
  get raw() { return this as unknown as ServerResponse; }
}
const request = (body: unknown) => Readable.from([JSON.stringify(body)]) as IncomingMessage;
const tools = [{ type: 'namespace', name: 'mcp__pet', tools: PET_TOOL_NAMES.map(name => ({ type: 'function', name })) }];
const config = { apiKey: 'synthetic', baseUrl: 'https://example.test/v1', model: 'synthetic' };
const frame = (value: unknown) => 'event: message\r\ndata: ' + JSON.stringify(value).replace(',', ',\r\ndata: ') + '\r\n\r\n';

test('core SSE proxy handles BOM, split CRLF, multiline JSON and every UTF-8 byte before completion, and forces stream true', async () => {
  const previous = globalThis.fetch, values: string[] = [], logs: ChatTimingRecord[] = [];
  const diagnostic = chatTiming('00000000-0000-4000-8000-000000000001', 1, record => logs.push(record));
  const pump = new PetTextStream(async text => { values.push(text); }, new AbortController().signal, diagnostic);
  let release!: () => void, captured: any, requestedEncoding: string | undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = Buffer.from('\uFEFF: heartbeat\r\n\r\nretry: 1000\r\n\r\n' + frame(added('a')) + frame(delta('a', '你好')));
  const complete = { id: 'a', type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '你好，完成。' }] };
  const tail = Buffer.from(frame(delta('a', '，完成。')) + frame({ type: 'response.completed', response: { output: [complete] } }));
  const bytes = (async function* () { for (const byte of first) yield Uint8Array.of(byte); await gate; for (const byte of tail) yield Uint8Array.of(byte); })();
  globalThis.fetch = async (_url, init) => {
    captured = JSON.parse(String(init?.body));
    requestedEncoding = new Headers(init?.headers).get('Accept-Encoding') ?? undefined;
    return new Response(new ReadableStream({ async pull(controller) { const next = await bytes.next(); if (next.done) controller.close(); else controller.enqueue(next.value); } }), { headers: { 'Content-Type': 'Text/Event-Stream; charset=utf-8' } });
  };
  const response = new ProxyResponse();
  const running = proxyPetResponse(request({ tools, stream: false }), response.raw, config, new AbortController().signal, false, pump.response(), diagnostic);
  try {
    for (let n = 0; n < 200 && !values.length; n++) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(values, ['你好']); assert.equal(captured.stream, true); assert.equal(captured.tools.length, 1); assert.equal(requestedEncoding, 'identity'); assert.equal(response.flushed, true);
    assert.equal(response.destroyed, false); assert.equal(logs.filter(l => l.stage === 'model_first_visible_delta').length, 1);
    assert.ok(logs.findIndex(l => l.stage === 'model_first_byte') < logs.findIndex(l => l.stage === 'model_first_visible_delta'));
    assert.ok(!logs.some(l => l.stage === 'model_stream_end'));
    release(); await running; await pump.finish('你好，完成。');
    assert.equal(values.at(-1), '你好，完成。'); assert.equal(response.statusCode, 200);
    assert.doesNotMatch(JSON.stringify(logs), /你好|完成|synthetic|example\.test/);
    const { createParser } = await import('eventsource-parser'); const forwarded: string[] = [];
    createParser({ onEvent: event => forwarded.push(event.data) }).feed(response.frames.join(''));
    assert.equal(forwarded.length, 4); assert.equal(JSON.parse(forwarded[1]!).delta, '你好');
  } finally { release(); await running; globalThis.fetch = previous; await pump.close(); }
});

test('core SSE proxy never forwards an unfinished message or an unsafe tool call', async () => {
  const previous = globalThis.fetch;
  try {
    for (const body of ['data: {"type":"response.completed"}', frame({ type: 'response.output_item.done', item: { type: 'function_call', name: 'shell', arguments: 'PRIVATE' } })]) {
      globalThis.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
      const response = new ProxyResponse(); let observed = false, finished = false;
      await proxyPetResponse(request({ tools }), response.raw, config, new AbortController().signal, false, { event: () => { observed = true; }, finish: async () => { finished = true; } });
      assert.equal(response.statusCode, 502); assert.equal(observed, false); assert.equal(finished, false); assert.doesNotMatch(response.frames.join(''), /PRIVATE|function_call|response.completed/);
    }
  } finally { globalThis.fetch = previous; }
});

test('core SSE proxy drops a trailing partial frame after a complete terminal event', async () => {
  const previous = globalThis.fetch, response = new ProxyResponse(); let observed = 0, finished = false;
  try {
    globalThis.fetch = async () => new Response(frame({ type: 'response.completed', response: { output: [] } }) + 'data: {"type":"unfinished', { headers: { 'Content-Type': 'text/event-stream' } });
    await proxyPetResponse(request({ tools }), response.raw, config, new AbortController().signal, false, { event: () => { observed++; }, finish: async () => { finished = true; } });
    assert.equal(response.statusCode, 200); assert.equal(response.destroyed, false); assert.equal(observed, 1); assert.equal(finished, true); assert.doesNotMatch(response.frames.join(''), /unfinished/);
  } finally { globalThis.fetch = previous; }
});

test('a CLI peer close after completed is normal, while an early close, failed terminal, turn abort and persistence failure remain errors', async () => {
  const previous = globalThis.fetch;
  try {
    for (const mode of ['completed', 'early', 'failed', 'turn-abort', 'persistence-failure']) {
      const logs: ChatTimingRecord[] = [], abort = new AbortController(), response = new ProxyResponse(); let finished = false;
      const wire = mode === 'early' ? ': first\n\n' : frame({ type: mode === 'failed' ? 'response.failed' : 'response.completed', response: { output: [] } });
      globalThis.fetch = async (_url, init) => new Response(new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.from(wire));
        init!.signal!.addEventListener('abort', () => controller.error(new DOMException('synthetic read abort', 'AbortError')), { once: true });
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
      const write = response.write.bind(response);
      response.write = value => { const result = write(value); if (mode === 'turn-abort') abort.abort(); response.emit('close'); return result; };
      await proxyPetResponse(request({ tools }), response.raw, config, abort.signal, false, { event: () => {}, finish: async () => { if (mode === 'persistence-failure') throw new Error('synthetic persistence failure'); finished = true; } }, chatTiming('synthetic', 1, r => logs.push(r)));
      if (mode === 'completed') { assert.equal(finished, true); assert.equal(response.destroyed, false); assert.ok(logs.some(r => r.stage === 'model_stream_end')); assert.ok(!logs.some(r => r.stage === 'model_error')); }
      else { assert.equal(finished, false); assert.equal(response.destroyed, true); assert.ok(logs.some(r => r.stage === 'model_error')); }
      assert.ok(logs.some(r => r.stage === 'model_proxy_received')); assert.ok(logs.some(r => r.stage === 'model_headers'));
      assert.ok(logs.find(r => r.stage === 'model_request')!.bytes! > 0);
    }
  } finally { globalThis.fetch = previous; }
});

test('visible-delta diagnostics distinguish whitespace and rejected fields from terminal snapshots without exposing text', async () => {
  const logs: ChatTimingRecord[] = [], pump = new PetTextStream(async () => {}, new AbortController().signal, chatTiming('synthetic', 1, r => logs.push(r)));
  try {
    const stream = pump.response(); stream.event(added('a')); stream.event(delta('a', '\n')); await pump.flush();
    assert.ok(!logs.some(r => r.stage === 'model_first_visible_delta'));
    stream.event({ ...delta('a', 'PRIVATE'), output_index: 9 });
    stream.event(added('reason', 1, { channel: 'analysis' })); stream.event(delta('reason', 'PRIVATE', 1));
    stream.event(delta('a', '可见')); await pump.flush();
    assert.equal(logs.filter(r => r.stage === 'model_delta_ignored').length, 1);
    assert.equal(logs.filter(r => r.stage === 'model_first_visible_delta').length, 1);
    assert.equal(logs.find(r => r.stage === 'model_first_visible_delta')!.chars, 3);
    assert.doesNotMatch(JSON.stringify(logs), /PRIVATE|可见|analysis/);
  } finally { await pump.close(); }
});
