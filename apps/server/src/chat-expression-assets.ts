import sharp from 'sharp';
import { createHash } from 'node:crypto';

export interface FaceTemplate {
  width: number; height: number;
  faceRect: { x: number; y: number; width: number; height: number };
}
export function validateFaceTemplate(value: unknown): FaceTemplate {
  const v = value as FaceTemplate | null, r = v?.faceRect;
  if (!v || v.width !== 256 || v.height !== 256 || !r || ![r.x, r.y, r.width, r.height].every(Number.isInteger)
    || r.x < 1 || r.y < 1 || r.width < 16 || r.height < 16 || r.x + r.width >= v.width || r.y + r.height >= v.height
    || r.width > 160 || r.height > 120) throw new Error('EXPRESSION_INVALID_TEMPLATE');
  return v;
}
function inFace(x: number, y: number, template: FaceTemplate) {
  const r = template.faceRect;
  return ((x - r.x - r.width / 2) / (r.width / 2)) ** 2 + ((y - r.y - r.height / 2) / (r.height / 2)) ** 2 < .9;
}
async function rgba(bytes: Buffer) {
  return sharp(bytes, { limitInputPixels: 16_777_216, animated: false, failOn: 'warning' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}
function validateSourceFace(source: Buffer, base: Buffer, template: FaceTemplate) {
  const r = template.faceRect; let count = 0, changed = 0, distance = 0, sum = 0, squares = 0, baseSum = 0, baseSquares = 0;
  const eyes = [0, 1].map(() => ({ n: 0, x: 0, y: 0, baseN: 0, baseX: 0, baseY: 0 }));
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) {
    const p = (y * template.width + x) * 4;
    if (!inFace(x, y, template) || base[p + 3]! < 240) continue;
    const light = (source[p]! + source[p + 1]! + source[p + 2]!) / 3, original = (base[p]! + base[p + 1]! + base[p + 2]!) / 3;
    const delta = Math.max(...[0, 1, 2].map(c => Math.abs(source[p + c]! - base[p + c]!)));
    count++; distance += delta; if (delta > 70) changed++; sum += light; squares += light * light; baseSum += original; baseSquares += original * original;
    const rx = (x - r.x) / r.width, ry = (y - r.y) / r.height;
    if (ry < .08 || ry > .6) continue;
    const eye = rx >= .03 && rx <= .48 ? eyes[0] : rx >= .52 && rx <= .97 ? eyes[1] : undefined;
    if (eye) {
      if (light < 90) { eye.n++; eye.x += x; eye.y += y; }
      if (original < 90) { eye.baseN++; eye.baseX += x; eye.baseY += y; }
    }
  }
  const variance = squares / count - (sum / count) ** 2, baseVariance = baseSquares / count - (baseSum / count) ** 2;
  if (!count || distance / count > 45 || changed / count > .38 || variance < Math.max(20, baseVariance * .08)) throw new Error('EXPRESSION_FACE_STRUCTURE_CHANGED');
  for (const eye of eyes) {
    if (eye.baseN < 8 || eye.n < Math.max(8, eye.baseN * .12) || eye.n > eye.baseN * 3
      || Math.abs(eye.x / eye.n - eye.baseX / eye.baseN) > r.width * .12
      || Math.abs(eye.y / eye.n - eye.baseY / eye.baseN) > r.height * .13) throw new Error('EXPRESSION_FACE_MISALIGNED');
  }
}
/** Never trust a generator to preserve anatomy: only its facial pixels may enter the immutable template. */
export async function prepareExpressionFrames(sheet: Buffer, templatePng: Buffer, rawTemplate: unknown): Promise<Buffer[]> {
  const template = validateFaceTemplate(rawTemplate);
  if (!sheet.length || sheet.length > 10 * 1024 * 1024) throw new Error('EXPRESSION_INVALID_SHEET');
  const meta = await sharp(sheet, { limitInputPixels: 16_777_216, animated: false }).metadata();
  if (!['png', 'jpeg', 'webp'].includes(meta.format ?? '') || (meta.pages ?? 1) !== 1 || !meta.width || meta.width !== meta.height
    || meta.width < 512 || meta.width > 4096 || meta.width % 2) throw new Error('EXPRESSION_INVALID_SHEET');
  const original = await rgba(templatePng);
  if (original.info.width !== template.width || original.info.height !== template.height) throw new Error('EXPRESSION_INVALID_TEMPLATE');
  const frames: Buffer[] = [], tile = meta.width / 2;
  for (let n = 0; n < 4; n++) {
    const patch = await sharp(sheet).extract({ left: n % 2 * tile, top: Math.floor(n / 2) * tile, width: tile, height: tile })
      .resize(template.width, template.height, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
    validateSourceFace(patch, original.data, template);
    const data = Buffer.from(original.data); let face = 0, green = 0;
    for (let y = 0; y < template.height; y++) for (let x = 0; x < template.width; x++) {
      const p = (y * template.width + x) * 4;
      if (!inFace(x, y, template) || original.data[p + 3]! < 240) continue;
      face++;
      if (patch[p + 1]! > 130 && patch[p + 1]! > patch[p]! * 1.5 && patch[p + 1]! > patch[p + 2]! * 1.5) green++;
      for (let c = 0; c < 3; c++) data[p + c] = patch[p + c]!;
    }
    if (face < 200 || green / face > .03) throw new Error('EXPRESSION_FACE_MISALIGNED');
    frames.push(await sharp(data, { raw: { width: template.width, height: template.height, channels: 4 } }).png().toBuffer());
  }
  await validateExpressionFrames(frames, templatePng, template);
  return frames;
}
/** A separate acceptance pass checks decoded output rather than trusting the compositor. */
export async function validateExpressionFrames(frames: Buffer[], templatePng: Buffer, rawTemplate: unknown) {
  const template = validateFaceTemplate(rawTemplate), base = await rgba(templatePng);
  if (frames.length !== 4 || base.info.width !== template.width || base.info.height !== template.height) throw new Error('EXPRESSION_INVALID_FRAMES');
  const hashes = new Set<string>(), decoded: Buffer[] = [];
  for (const frame of frames) {
    const meta = await sharp(frame).metadata(), { data, info } = await rgba(frame);
    if (meta.format !== 'png' || !meta.hasAlpha || info.width !== template.width || info.height !== template.height) throw new Error('EXPRESSION_INVALID_FRAMES');
    validateSourceFace(data, base.data, template);
    for (let y = 0; y < template.height; y++) for (let x = 0; x < template.width; x++) {
      const p = (y * template.width + x) * 4;
      if (data[p + 3] !== base.data[p + 3]) throw new Error('EXPRESSION_ALPHA_CHANGED');
      if ((!inFace(x, y, template) || base.data[p + 3]! < 240) && !data.subarray(p, p + 4).equals(base.data.subarray(p, p + 4))) throw new Error('EXPRESSION_POSE_CHANGED');
    }
    hashes.add(createHash('sha256').update(data).digest('hex')); decoded.push(data);
  }
  if (hashes.size !== frames.length) throw new Error('EXPRESSION_DUPLICATE_FRAMES');
  for (let n = 1; n < decoded.length; n++) {
    let count = 0, changed = 0, distance = 0;
    for (let y = 0; y < template.height; y++) for (let x = 0; x < template.width; x++) {
      const p = (y * template.width + x) * 4;
      if (!inFace(x, y, template) || base.data[p + 3]! < 240) continue;
      count++;
      const delta = Math.max(...[0, 1, 2].map(c => Math.abs(decoded[n]![p + c]! - decoded[n - 1]![p + c]!)));
      distance += delta; if (delta >= 12) changed++;
    }
    if (changed < Math.max(4, count * .001) || distance / count > 85) throw new Error('EXPRESSION_INVALID_MICROMOTION');
  }
}
