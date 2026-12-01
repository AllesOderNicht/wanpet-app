// Replay the production alpha and GIF pipeline against the shipping watercolor artwork.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import samples from './personal-art-samples.cjs';

const require = createRequire(import.meta.url);
const { petMotion, petPoster, DURATIONS } = require('../apps/server/dist/pet-art-frames.js');
const out = resolve(process.argv[2] ?? '.tools/personal-art-qa');
const cell = 256;
const { poster, sheet, bad } = await samples.watercolorBoards();
for (const [reason, board] of Object.entries(bad)) {
  await assert.rejects(petMotion(board), /ART_INVALID_FRAMES/, reason + ' board must be rejected');
}
const { idle, gif } = await petMotion(sheet);
const meta = await sharp(gif, { animated: true }).metadata();
assert.equal(meta.pages, 4); assert.deepEqual(meta.delay, DURATIONS); assert.ok(meta.hasAlpha);
const comparison = [], metrics = [];
for (const [row, background] of ['#fbf6ec', '#28313f'].entries()) {
  for (let i = 0; i < 4; i++) {
    const rgba = await sharp(idle[i]).ensureAlpha().raw().toBuffer();
    const encoded = await sharp(gif, { page: i }).png().toBuffer();
    const png = await sharp(idle[i]).flatten({ background }).removeAlpha().raw().toBuffer();
    const decoded = await sharp(encoded).flatten({ background }).removeAlpha().raw().toBuffer();
    const errors = [];
    let count = 0, sum = 0;
    for (let p = 0; p < rgba.length / 4; p++) {
      if (rgba[p * 4 + 3] !== 0) count++;
      const delta = (Math.abs(png[p * 3] - decoded[p * 3]) + Math.abs(png[p * 3 + 1] - decoded[p * 3 + 1]) + Math.abs(png[p * 3 + 2] - decoded[p * 3 + 2])) / 3;
      sum += delta;
      if (rgba[p * 4 + 3] > 0 && rgba[p * 4 + 3] < 255) errors.push(delta);
    }
    assert.ok(count > 128 && errors.length > 64);
    errors.sort((a, b) => a - b);
    metrics.push({ background, frame: i + 1, softEdgePixels: errors.length, edgeP95: +errors[Math.floor(errors.length * .95)].toFixed(2), meanRGBError: +(sum / (cell * cell)).toFixed(2) });
    comparison.push({ input: await sharp(idle[i]).flatten({ background }).png().toBuffer(), left: i * cell, top: row * 2 * cell });
    comparison.push({ input: await sharp(encoded).flatten({ background }).png().toBuffer(), left: i * cell, top: (row * 2 + 1) * cell });
  }
}
await mkdir(out, { recursive: true });
await Promise.all([
  writeFile(resolve(out, 'poster.png'), await petPoster(poster)),
  writeFile(resolve(out, 'rest.gif'), gif),
  sharp({ create: { width: 4 * cell, height: 4 * cell, channels: 3, background: 'white' } }).composite(comparison).png().toFile(resolve(out, 'comparison.png')),
  writeFile(resolve(out, 'metrics.json'), JSON.stringify({ rejectedBoards: Object.keys(bad), gifBytes: gif.length, durationsMs: meta.delay, loopCount: meta.loop, metrics }, null, 2) + '\n'),
]);
console.log(JSON.stringify({ rejectedBoards: Object.keys(bad), gifBytes: gif.length, metrics }));
