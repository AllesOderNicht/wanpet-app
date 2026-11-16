// Rebuild the bundled animations from the original expression posters and blink poses.
// Usage: node scripts/pack-chat-pet-gifs.mjs [expression ...]
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

const asset = name => fileURLToPath(new URL('../assets/ui/' + name, import.meta.url));
const width = 288;
const height = 220;
const channels = 4;

// Coordinates are in pixels on the shared Washi canvas. Soft edges keep the
// generated fur and cheek markings intact when a lid, gaze or mouth moves.
const features = {
  leftEye: [107, 130, 33, 25],
  rightEye: [191, 131, 33, 25],
  mouth: [147, 172, 34, 18],
  leftCheek: [89, 151, 30, 17],
  rightCheek: [203, 151, 30, 17],
};
const eyes = ['leftEye', 'rightEye'];
const motions = {
  // [alternate painted pose, moving features, timing in ms: hold, in, accent, out, settle]
  happy: ['half', [...eyes, 'mouth'], [1060, 90, 200, 80, 400]],
  curious: ['open', eyes, [1450, 80, 420, 80, 330]],
  thinking: ['open', ['leftEye', 'rightEye'], [1510, 100, 310, 100, 480]],
  sad: ['closed', eyes, [1610, 100, 250, 110, 500]],
  sleepy: ['closed', [...eyes, 'mouth'], [1220, 170, 680, 160, 650]],
  shy: ['half', [...eyes, 'leftCheek', 'rightCheek'], [1570, 140, 340, 130, 450]],
  surprised: ['half', [...eyes, 'mouth'], [860, 80, 210, 70, 700]],
  loving: ['half', [...eyes, 'leftCheek', 'rightCheek'], [1310, 130, 400, 140, 500]],
  worried: ['open', ['leftEye', 'rightEye', 'mouth'], [1140, 90, 260, 80, 430]],
  proud: ['closed', ['leftEye', 'mouth'], [1450, 110, 240, 90, 450]],
  playful: ['open', ['leftEye', 'mouth'], [960, 70, 280, 80, 470]],
};

async function pixels(path) {
  const {data, info} = await sharp(asset(path)).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  assert.deepEqual([info.width, info.height, info.channels], [width, height, channels], path);
  return data;
}

function featureWeight(x, y, [cx, cy, rx, ry]) {
  const radius = Math.hypot((x - cx) / rx, (y - cy) / ry);
  const t = Math.max(0, Math.min(1, (1 - radius) / 0.36));
  return t * t * (3 - 2 * t);
}

function accentFrame(poster, alternate, regions, amount) {
  const frame = Buffer.from(poster);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const weight = amount * Math.max(...regions.map(region => featureWeight(x, y, region)));
      if (!weight) continue;
      const i = (y * width + x) * channels;
      for (let c = 0; c < 3; c++) frame[i + c] = Math.round(poster[i + c] + weight * (alternate[i + c] - poster[i + c]));
    }
  }
  return frame;
}

async function encode(key, frames, delay) {
  const gifPath = asset('chat-pet-gifs/' + key + '.gif');
  await sharp(Buffer.concat(frames), {raw: {width, height: height * frames.length, channels, pageHeight: height}})
    .gif({loop: 0, delay, colours: 256, dither: 0, effort: 9})
    .toFile(gifPath);
  const metadata = await sharp(gifPath, {animated: true}).metadata();
  assert.equal(metadata.loop, 0, key);
  assert.equal(metadata.pages, frames.length, key);
  assert.deepEqual(metadata.delay, delay, key);
}

const poses = Object.fromEntries(await Promise.all(['open', 'half', 'closed'].map(async name =>
  [name, await pixels('chat-pet-idle/' + name + '.png')])));
const keys = process.argv.length > 2 ? process.argv.slice(2) : ['calm', ...Object.keys(motions)];
for (const key of keys) {
  const poster = await pixels('chat-pet-gifs/posters/' + key + '.png');
  if (key === 'calm') {
    await encode(key, [poster, poses.half, poses.closed, poses.half], [2200, 90, 120, 90]);
    continue;
  }
  const [pose, names, timing] = motions[key];
  const regions = names.map(name => features[name]);
  const frame = strength => accentFrame(poster, poses[pose], regions, strength);
  // A partial release at the end closes the loop without a hard cut.
  await encode(key, [poster, frame(0.48), frame(1), frame(0.55), frame(0.12)], timing);
}
