import sharp from 'sharp';
import { createHash } from 'node:crypto';

export const CELL = 256;
export const DURATIONS = [650, 150, 150, 350];

interface Cut { crop: Buffer; width: number; height: number; left: number; top: number; balance: number }

/** Decode and inspect real alpha; a white backdrop, checkerboard or empty cell is invalid. */
async function cut(png: Buffer): Promise<Cut> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const columnMass = new Float64Array(info.width); let mass = 0;
  let left = info.width, right = -1, top = info.height, bottom = -1, occupied = 0, clearEdges = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const alpha = data[(y * info.width + x) * 4 + 3]!;
    if (x === 0 || y === 0 || x === info.width - 1 || y === info.height - 1) {
      if (alpha < 12) clearEdges++;
    }
    if (alpha < 32) continue;
    occupied++; mass += alpha; columnMass[x] += alpha; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const coverage = occupied / (info.width * info.height);
  if (coverage < .012 || coverage > .84 || clearEdges < (2 * info.width + 2 * info.height - 4) * .96) throw new Error('ART_INVALID_FRAMES');
  // Include faint translucent watercolor pixels around the body solid enough to measure.
  left = Math.max(0, left - 3); right = Math.min(info.width - 1, right + 3);
  top = Math.max(0, top - 3); bottom = Math.min(info.height - 1, bottom + 3);
  let middle = left, accumulated = 0;
  while (middle < right && accumulated + columnMass[middle]! < mass / 2) accumulated += columnMass[middle++]!;
  const width = right - left + 1, height = bottom - top + 1;
  return { left, top, balance: middle - left, crop: await sharp(png).extract({ left, top, width, height }).png().toBuffer(), width, height };
}

async function centered(cutout: Cut, ratio: number, anchorX = cutout.balance, lift = 0) {
  const width = Math.max(1, Math.round(cutout.width * ratio)), height = Math.max(1, Math.round(cutout.height * ratio));
  const image = await sharp(cutout.crop).resize(width, height).png().toBuffer();
  return sharp({ create: { width: CELL, height: CELL, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: image, left: Math.max(0, Math.min(CELL - width, Math.round(CELL / 2 - anchorX * ratio))), top: 232 - height - Math.round(lift * ratio) }]).png().toBuffer();
}

async function inspect(source: Buffer) {
  if (!source.length || source.length > 16 * 1024 * 1024) throw new Error('ART_INVALID_FRAMES');
  const meta = await sharp(source, { limitInputPixels: 10_000_000 }).metadata();
  if (meta.format !== 'png' || !meta.hasAlpha || !meta.width || !meta.height || meta.width < 128 || meta.height < 128 || (meta.pages ?? 1) !== 1) throw new Error('ART_INVALID_FRAMES');
  return { width: meta.width, height: meta.height };
}
export async function petPoster(source: Buffer) {
  await inspect(source);
  const tile = await cut(source);
  return centered(tile, Math.min(110 / Math.max(tile.balance, tile.width - tile.balance), 210 / tile.height));
}

// Some providers center a narrower four-column board on the requested canvas.
async function insetBoundaries(sheet: Buffer, width: number): Promise<number[] | null> {
  const {data, info} = await sharp(sheet).extractChannel('alpha').raw().toBuffer({resolveWithObject:true});
  const bands: Array<{left:number; right:number}> = [];
  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < info.height && data[y * width + x]! < 12) y++;
    if (y === info.height) continue;
    const last = bands.at(-1);
    if (!last || x - last.right > 3) bands.push({left:x,right:x});
    else last.right = x;
  }
  if (bands.length !== 4 || bands[0]!.left < width * .07 || width - bands[3]!.right < width * .07) return null;
  const centers = bands.map(b => (b.left + b.right) / 2);
  const pitch = (centers[3]! - centers[0]!) / 3;
  if (pitch < width * .12 || pitch > width * .235) return null;
  if (bands.some((b,i) => b.right - b.left < pitch * .35 || i > 0 &&
    (Math.abs(centers[i]! - centers[i-1]! - pitch) > pitch * .15 || b.left - bands[i-1]!.right < 6))) return null;
  return [Math.max(0,Math.floor(centers[0]! - pitch/2)),
    ...bands.slice(1).map((b,i) => Math.round((bands[i]!.right+b.left)/2)),
    Math.min(width,Math.ceil(centers[3]! + pitch/2))];
}

export async function petMotion(sheet: Buffer, preserveTravel = false) {
  const size = await inspect(sheet);
  if (size.width % 4 || size.height % 2) throw new Error('ART_INVALID_FRAMES');
  const width = size.width / 4, height = size.height / 2;
  const extractCells = async (edges: number[]) => {
    const result: Cut[] = [];
    for (let i = 0; i < 8; i++) {
      const col = i % 4;
      const png = await sharp(sheet).extract({ left:edges[col]!, top:Math.floor(i/4)*height,
        width:edges[col+1]!-edges[col]!, height }).png().toBuffer();
      result.push(await cut(png));
    }
    return result;
  };
  let cells: Cut[];
  try { cells = await extractCells([0,width,width*2,width*3,width*4]); }
  catch (error) {
    if (!(error instanceof Error) || error.message !== 'ART_INVALID_FRAMES') throw error;
    const edges = await insetBoundaries(sheet,size.width);
    if (!edges) throw error;
    cells = await extractCells(edges);
  }
  // Center resting poses on body mass so a waving tail cannot drag the feet sideways.
  // A travelling action keeps the source cells' shared origin, including vertical movement.
  const anchor = cells.reduce((sum, c) => sum + c.left + c.balance, 0) / cells.length;
  const baseline = Math.max(...cells.map(c => c.top + c.height));
  const origins = cells.map(c => ({ x: preserveTravel ? anchor - c.left : c.balance, lift: preserveTravel ? baseline - c.top - c.height : 0 }));
  const extent = Math.max(...cells.map((c, i) => Math.max(origins[i]!.x, c.width - origins[i]!.x)));
  const up = Math.max(...cells.map((c, i) => c.height + origins[i]!.lift));
  const ratio = Math.min(110 / extent, 210 / up);
  const frames = await Promise.all(cells.map((c, i) => centered(c, ratio, origins[i]!.x, origins[i]!.lift)));
  for (const group of [frames.slice(0, 4), frames.slice(4)]) {
    if (new Set(group.map(frame => createHash('sha256').update(frame).digest('hex'))).size < 2) throw new Error('ART_INVALID_FRAMES');
  }
  const raw = await Promise.all(frames.slice(0, 4).map(frame => sharp(frame).ensureAlpha().raw().toBuffer()));
  const gif = await sharp(Buffer.concat(raw), { raw: { width: CELL, height: CELL * 4, channels: 4, pageHeight: CELL } })
    .gif({ loop: 0, delay: DURATIONS, dither: 0, keepDuplicateFrames: true }).toBuffer();
  const decoded = await sharp(gif, { animated: true }).metadata();
  if (decoded.pages !== 4 || !decoded.hasAlpha || decoded.loop !== 0 || String(decoded.delay) !== String(DURATIONS)) throw new Error('ART_INVALID_FRAMES');
  return { idle: frames.slice(0, 4), eat: frames.slice(4), gif };
}
