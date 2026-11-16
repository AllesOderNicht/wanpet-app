import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { prepareExpressionFrames, validateExpressionFrames, validateFaceTemplate } from '../src/chat-expression-assets';
import { ImageStore } from '../src/image-store';
import { confirmedPetName } from '../src/chat-naming';
import { ChatExpressions, explicitExpressionDeletion } from '../src/chat-expressions';
import { CHAT_EXPRESSION_BUILTINS } from '../src/chat-face-contract';
import { createExpressionSelector, ExpressionProviderError } from '../src/chat-expression-provider';
import type { Config } from '../src/config';

test('Jev receives contextual selection guidance while public labels stay short', async t => {
  const service = new ChatExpressions({} as never, { jev: { baseUrl: 'https://provider.example', apiKey: 'fixture', model: 'test' } } as Config, {} as never);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { state, questions } = JSON.parse(String(init.body));
    const criteria = questions.activity.criteria;
    assert.equal(state.history.at(-1).user, '谢谢你担心我');
    for (const [key, label] of Object.entries(CHAT_EXPRESSION_BUILTINS)) {
      assert.match(label, /^\p{Script=Han}{2,4}$/u);
      assert.ok(criteria[key].startsWith(label + '：') && criteria[key].length > label.length + 5);
    }
    assert.equal(criteria.custom_1, '已有自定义表情：专属笑脸');
    calls++;
    return new Response(JSON.stringify({ answers: { activity: { type: 'choice', choice: 'worried', confidence: 1, probabilities: Object.fromEntries(Object.keys(criteria).map(key => [key, key === 'worried' ? 1 : 0])) } } }));
  });
  assert.equal(await service.selector([{ user: '谢谢你担心我', assistant: '' }], { ...CHAT_EXPRESSION_BUILTINS, custom_1: '专属笑脸' }), 'worried');
  assert.equal(calls, 1);
});

test('an explicit allowed chat face remains usable in an ambiguous twelve-way choice', async t => {
  const service = new ChatExpressions({} as never, { jev: { baseUrl: 'https://provider.example', apiKey: 'fixture', model: 'test' } } as Config, {} as never);
  const probabilities = Object.fromEntries(Object.keys(CHAT_EXPRESSION_BUILTINS).map(key => [key, 1 / 12]));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ answers: { activity: { type: 'choice', choice: 'curious', confidence: 0.09, probabilities } } }));
  assert.equal(await service.selector([{ user: '嗯？', assistant: '' }], CHAT_EXPRESSION_BUILTINS), 'curious');
});

test('HTTP rejections and outages expose only a safe status and retry classification', async t => {
  const service = new ChatExpressions({} as never, { jev: { baseUrl: 'https://provider.example', apiKey: 'fixture', model: 'test' } } as Config, {} as never);
  let status = 403;
  t.mock.method(globalThis, 'fetch', async () => new Response('provider-private-error', { status }));
  for (const code of [403, 422, 429, 503]) {
    status = code;
    await assert.rejects(service.selector([], CHAT_EXPRESSION_BUILTINS), (e: any) => e.code === 'JEV_HTTP_ERROR' && e.httpStatus === code && e.retryable === (code === 429 || code === 503) && !e.message.includes('private'));
  }
});

const jevConfig: NonNullable<Config['jev']> = { baseUrl: 'https://provider.example/v1', apiKey: 'fixture', model: 'jev-1.14', dailyCalls: 1 };

test('only an explicit allowed activity choice is accepted; missing scores leave a valid face selectable', async () => {
  const chosen = { answers: { activity: { type: 'choice', choice: 'shy' } } };
  const select = createExpressionSelector(jevConfig, async () => Response.json(chosen));
  assert.equal(await select([], CHAT_EXPRESSION_BUILTINS), 'shy');
  for (const answer of [{ type: 'choice', choice: 'toString' }, { type: 'choice', choice: 'start_trip' }, { type: 'text', choice: 'shy' }, { type: 'choice', probabilities: { shy: 1 } }, null]) {
    const invalid = createExpressionSelector(jevConfig, async () => Response.json({ answers: { activity: answer } }));
    await assert.rejects(invalid([], CHAT_EXPRESSION_BUILTINS), (error: unknown) => error instanceof ExpressionProviderError && error.code === 'JEV_INVALID_RESPONSE' && !error.retryable && error.httpStatus === 200);
  }
  const oversized = createExpressionSelector(jevConfig, async () => Response.json({ ...chosen, padding: 'x'.repeat(65536) }));
  await assert.rejects(oversized([], CHAT_EXPRESSION_BUILTINS), (error: unknown) => error instanceof ExpressionProviderError && error.code === 'JEV_INVALID_RESPONSE' && !error.retryable);
});

test('selector distinguishes missing configuration, network failure and timeout without returning provider text', async () => {
  await assert.rejects(createExpressionSelector(undefined)([], CHAT_EXPRESSION_BUILTINS), (e: unknown) => e instanceof ExpressionProviderError && e.code === 'JEV_NOT_CONFIGURED' && !e.retryable && e.httpStatus === null);
  const failures = [[new TypeError('private network detail'), 'JEV_NETWORK_ERROR'], [new DOMException('private timeout detail', 'TimeoutError'), 'JEV_TIMEOUT']] as const;
  for (const [cause, code] of failures) {
    const selector = createExpressionSelector(jevConfig, async () => { throw cause; });
    await assert.rejects(selector([], CHAT_EXPRESSION_BUILTINS), (e: unknown) => e instanceof ExpressionProviderError && e.code === code && e.retryable && e.message === code && e.httpStatus === null);
  }
});

export const faceManifest = { width: 256, height: 256, faceRect: { x: 80, y: 75, width: 96, height: 80 } };
test('pet names require explicit naming or confirmation of a concrete suggestion', () => {
  assert.equal(confirmedPetName('以后就叫你团团，请记住。', '团团'), true);
  assert.equal(confirmedPetName('请把你的名字改成豆豆', '豆豆'), true);
  for (const text of ['帮我把名字改成豆豆', '改名为豆豆', '以后叫豆豆', '你能改名叫豆豆吗？', '我给你起名豆豆', '请记住，你以后叫豆豆', '我决定叫你豆豆']) assert.equal(confirmedPetName(text, '豆豆'), true, text);
  for (const text of ['朋友想改名为豆豆', '你觉得改名为豆豆怎么样？', '如果改名为豆豆', '不要改名为豆豆']) assert.equal(confirmedPetName(text, '豆豆'), false, text);
  assert.equal(confirmedPetName('我朋友的猫叫团团', '团团'), false);
  assert.equal(confirmedPetName('不要叫你团团', '团团'), false);
  assert.equal(confirmedPetName('好，就用这个名字吧。', '团团', '你可以叫我团团，喜欢这个名字吗？'), true);
  assert.equal(confirmedPetName('好', '团团', '你的朋友团团今天来了吗？'), false);
  assert.equal(confirmedPetName('你觉得阿明这个名字怎么样？', '阿明'), false);
  assert.equal(confirmedPetName('你想叫阿明吗？', '阿明'), false);
  for (const text of ['你知道我家另一只猫叫团子', '你知道我朋友的猫名字是团子', '我给另一只猫起名团子，你也叫它团子就好']) assert.equal(confirmedPetName(text, '团子'), false, text);
  assert.equal(confirmedPetName('你叫团子吗？', '团子'), false);
  assert.equal(confirmedPetName('好', '团子', '你可以叫我豆豆，我朋友的猫叫团子。'), false);
  assert.equal(confirmedPetName('好', '豆豆', '你可以叫我豆豆，我朋友的猫叫团子。'), true);
  assert.equal(confirmedPetName('Please rename yourself to Bean.', 'Bean'), true);
  assert.equal(confirmedPetName('Could you rename yourself to Bean?', 'Bean'), true);
  assert.equal(confirmedPetName('yes', 'Bean', 'You can call me Bean. My friend is Kitty.'), true);
  assert.equal(confirmedPetName('yes', 'Kitty', 'You can call me Bean. My friend is Kitty.'), false);
  assert.equal(confirmedPetName('请记住'.repeat(1000) + '团子', '团子'), false);
  assert.equal(explicitExpressionDeletion('删除这个害羞表情'), true);
  assert.equal(explicitExpressionDeletion('不要删除这个害羞表情，我们继续聊天'), false);
  assert.equal(explicitExpressionDeletion('Do not delete this expression'), false);
});
export async function expressionFixture() {
  const raw = Buffer.alloc(256 * 256 * 4);
  for (let y = 30; y < 220; y++) for (let x = 30; x < 226; x++) { const p = (y * 256 + x) * 4; raw[p] = 225; raw[p + 1] = 185; raw[p + 2] = 140; raw[p + 3] = 255; }
  for (const eye of [104, 146]) for (let y = 106; y < 114; y++) for (let x = eye; x < eye + 8; x++) { const p = (y * 256 + x) * 4; raw[p] = raw[p + 1] = raw[p + 2] = 20; }
  const template = await sharp(raw, { raw: { width: 256, height: 256, channels: 4 } }).png().toBuffer();
  const tiles: Buffer[] = [];
  for (let n = 0; n < 4; n++) {
    const frame = Buffer.from(raw);
    for (const eye of [104, 146]) for (let y = 106; y < 114; y++) for (let x = eye; x < eye + 8; x++) { const p = (y * 256 + x) * 4; frame[p] = 225; frame[p + 1] = 185; frame[p + 2] = 140; }
    const heights = [8, 5, 3, 6];
    for (const eye of [104, 146]) for (let y = 114 - heights[n]!; y < 114; y++) for (let x = eye; x < eye + 8; x++) { const p = (y * 256 + x) * 4; frame[p] = frame[p + 1] = frame[p + 2] = 20; }
    tiles.push(await sharp(frame, { raw: { width: 256, height: 256, channels: 4 } }).resize(768, 768).png().toBuffer());
  }
  const sheet = await sharp({ create: { width: 1536, height: 1536, channels: 4, background: '#00ff00' } })
    .composite(tiles.map((input, n) => ({ input, left: n % 2 * 768, top: Math.floor(n / 2) * 768 }))).png().toBuffer();
  return { template, sheet };
}
test('expression sprites are four different alpha frames with immutable head and paws outside the face', async () => {
  const { template, sheet } = await expressionFixture();
  const frames = await prepareExpressionFrames(sheet, template, faceManifest);
  assert.equal(frames.length, 4);
  await validateExpressionFrames(frames, template, faceManifest);
  const first = await sharp(frames[0]).ensureAlpha().raw().toBuffer();
  const original = await sharp(template).ensureAlpha().raw().toBuffer();
  assert.deepEqual(first.subarray(200 * 256 * 4, 201 * 256 * 4), original.subarray(200 * 256 * 4, 201 * 256 * 4));
  const changed = Buffer.from(first); changed[200 * 256 * 4 + 50 * 4] = 0;
  const moved = await sharp(changed, { raw: { width: 256, height: 256, channels: 4 } }).png().toBuffer();
  await assert.rejects(validateExpressionFrames([moved, ...frames.slice(1)], template, faceManifest), /POSE_CHANGED/);
  await assert.rejects(validateExpressionFrames([frames[0]!, frames[0]!, ...frames.slice(2)], template, faceManifest), /DUPLICATE_FRAMES/);
  await assert.rejects(prepareExpressionFrames(Buffer.from('not a picture'), template, faceManifest));
  const flat = await sharp({ create: { width: 1536, height: 1536, channels: 4, background: '#3c3c3c' } }).png().toBuffer();
  await assert.rejects(prepareExpressionFrames(flat, template, faceManifest), /FACE_STRUCTURE_CHANGED|FACE_MISALIGNED/);
  assert.throws(() => validateFaceTemplate({ ...faceManifest, faceRect: { x: 0, y: 0, width: 256, height: 256 } }));
});
test('expression media keeps transparency in both authenticated image variants', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wanpet-expression-unit-'));
  try {
    const { template } = await expressionFixture(), store = new ImageStore(directory), id = randomUUID();
    await store.savePng(id, template);
    for (const preview of [false, true]) {
      const bytes = await store.read(id, preview), meta = await sharp(bytes).metadata();
      assert.equal(meta.format, 'png'); assert.equal(meta.hasAlpha, true); assert.equal(meta.width, 256);
      const pixels = await sharp(bytes).ensureAlpha().raw().toBuffer(); assert.equal(pixels[3], 0);
    }
    await store.remove(id); await assert.rejects(store.read(id));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
