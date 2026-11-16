import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from './paths';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { ContentManifest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { ACTIVITIES } from './pet-activities';

export { PROJECT_ROOT } from './paths';
export const CHARACTER_REFERENCE = join(PROJECT_ROOT, 'assets/characters/calico/calico-character-reference-v1.png');
export function referenceHash() { return createHash('sha256').update(readFileSync(CHARACTER_REFERENCE)).digest('hex'); }
export function builtinManifest(id: string, appearance: string, key: string): ContentManifest {
  const activity = ACTIVITIES[key as keyof typeof ACTIVITIES];
  if (!activity) throw new Error('UNKNOWN_BUILTIN');
  return { manifestVersion: 1, contentVersionId: id, appearanceVersionId: appearance, kind: 'action', semanticKey: key, label: activity.label, playbackMode: ['sleep', 'rest', 'read', 'watch'].includes(key) ? 'loop' : 'one_shot', durationMs: activity.seconds * 1000, frameCount: 1, frameDurationsMs: [activity.seconds * 1000], canvas: { width: 512, height: 512 }, anchor: { x: .5, y: .86, space: 'normalized' }, alphaMode: 'straight', renderer: { type: 'builtin', minimumManifestVersion: 1 }, artifacts: [] };
}
export function validateManifest(value: ContentManifest): void {
  if (value.manifestVersion !== 1 || !/^[a-f0-9-]{36}$/.test(value.contentVersionId) || !/^[a-f0-9-]{36}$/.test(value.appearanceVersionId) || !/^[a-z][a-z0-9_]{0,119}$/.test(value.semanticKey) || !['action', 'expression'].includes(value.kind) || !value.label || value.label.length > 80 || !['loop', 'one_shot', 'held_pose'].includes(value.playbackMode) || !Number.isSafeInteger(value.durationMs) || value.durationMs < 1000 || value.durationMs > 180000 || value.alphaMode !== 'straight') throw new Error('ASSET_INVALID_MANIFEST');
  if (!Number.isInteger(value.frameCount) || value.frameCount < 1 || value.frameCount > 120 || value.frameDurationsMs.length !== value.frameCount || value.frameDurationsMs.some(n => !Number.isInteger(n) || n < 16) || value.frameDurationsMs.reduce((a, b) => a + b, 0) !== value.durationMs) throw new Error('ASSET_INVALID_TIMING');
  if (!['builtin', 'png_frames'].includes(value.renderer.type) || value.renderer.minimumManifestVersion !== 1 || value.anchor.space !== 'normalized' || ![value.anchor.x, value.anchor.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) || ![value.canvas.width, value.canvas.height].every(n => Number.isInteger(n) && n >= 64 && n <= 2048)) throw new Error('ASSET_INVALID_GEOMETRY');
  if (value.renderer.type === 'png_frames' && (value.artifacts.length !== value.frameCount || value.artifacts.some(a => !/^[a-f0-9]{64}$/.test(a.sha256) || !/^[a-f0-9-]{36}$/.test(a.id) || a.width !== value.canvas.width || a.height !== value.canvas.height || !Number.isSafeInteger(a.bytes) || a.bytes < 1 || a.bytes > 4194304))) throw new Error('ASSET_INVALID_ARTIFACT');
}
/** Only a border-connected chroma background is removed; enclosed colors on the character stay intact. */
export async function prepareHeldPose(bytes: Buffer): Promise<Buffer> {
  if (bytes.length > 20 * 1024 * 1024) throw new Error('ASSET_TOO_LARGE');
  const { data, info } = await sharp(bytes, { limitInputPixels: 16777216, animated: false }).rotate().resize(512, 512, { fit: 'contain', background: { r: 0, g: 255, b: 0, alpha: 0 } }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const seen = new Uint8Array(info.width * info.height), queue = new Uint32Array(seen.length); let head = 0, tail = 0;
  const push = (index: number) => {
    if (seen[index]) return; seen[index] = 1;
    const p = index * 4, green = data[p + 1]!;
    if (data[p + 3] === 0 || green > 130 && green > data[p]! * 1.5 && green > data[p + 2]! * 1.5) queue[tail++] = index;
  };
  for (let x = 0; x < info.width; x++) { push(x); push((info.height - 1) * info.width + x); }
  for (let y = 0; y < info.height; y++) { push(y * info.width); push(y * info.width + info.width - 1); }
  while (head < tail) { const index = queue[head++]!; data[index * 4 + 3] = 0; const x = index % info.width, y = Math.floor(index / info.width); if (x) push(index - 1); if (x < info.width - 1) push(index + 1); if (y) push(index - info.width); if (y < info.height - 1) push(index + info.width); }
  let opaque = 0; for (let p = 3; p < data.length; p += 4) if (data[p]! > 32) opaque++;
  const coverage = opaque / seen.length;
  if (coverage < .03 || coverage > .9) throw new Error('ASSET_ALPHA_VALIDATION_FAILED');
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}
