import type { CompanionSnapshot, ContentManifest, EnvironmentView, GenerationJobView, JournalEvent, LatestUtterance } from '../../../../packages/contracts/src/index';
import { record, catLife } from './wire';

const integer = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= 2147483647;
const iso = (v: unknown): v is string => typeof v === 'string' && v.length <= 30 && Number.isFinite(Date.parse(v));
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const member = (v: unknown, values: string[]) => typeof v === 'string' && values.includes(v);
export function latestUtterance(v: unknown): v is LatestUtterance {
  if (!record(v) || !id(v.petId) || !integer(v.revision)) return false;
  const item = v.utterance;
  return item === null || record(item) && id(item.id) && member(item.mode, ['question', 'monologue', 'thought']) && iso(item.createdAt)
    && typeof item.text === 'string' && item.text.trim().length > 0 && Array.from(item.text).length <= 60;
}
const zone = (v: unknown): v is string => {
  if (!text(v, 80)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: v }).format(); return true; } catch { return false; }
};
export function environment(v: unknown): v is EnvironmentView {
  if (!record(v) || !integer(v.revision) || !integer(v.consentRevision) || !iso(v.serverNow) || !zone(v.timezone)) return false;
  return typeof v.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.localDate)
    && typeof v.localTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(v.localTime)
    && member(v.daylightPhase, ['day', 'night']) && member(v.daylightSource, ['sunrise_sunset', 'local_time'])
    && member(v.consent, ['unset', 'granted', 'revoked']) && member(v.freshness, ['fresh', 'stale', 'unknown'])
    && member(v.weatherSource, ['open_meteo_model', 'unknown'])
    && (v.weatherStatus === undefined || member(v.weatherStatus, ['ready', 'unavailable', 'disabled', 'not_authorized']))
    && member(v.weatherCode, ['clear', 'partly_cloudy', 'overcast', 'rain', 'snow', 'thunderstorm', 'fog', 'unknown'])
    && (v.cityId === null || text(v.cityId, 100)) && (v.cityLabel === null || text(v.cityLabel, 100))
    && (v.temperatureC === null || typeof v.temperatureC === 'number' && Number.isFinite(v.temperatureC) && Math.abs(v.temperatureC) <= 100)
    && (v.asOf === null || iso(v.asOf)) && (v.fetchedAt === null || iso(v.fetchedAt))
    && (v.weatherVisualKey === null || typeof v.weatherVisualKey === 'string' && /^(clear|cloudy|rain|snow)-(day|night)$/.test(v.weatherVisualKey));
}
export function content(v: unknown): v is ContentManifest {
  if (!record(v) || v.manifestVersion !== 1 || !id(v.contentVersionId) || !id(v.appearanceVersionId)
    || typeof v.semanticKey !== 'string' || !/^[a-z][a-z0-9_]{0,119}$/.test(v.semanticKey) || !text(v.label, 80)
    || !member(v.kind, ['action', 'expression']) || !member(v.playbackMode, ['loop', 'one_shot', 'held_pose']) || v.alphaMode !== 'straight'
    || !record(v.renderer) || !member(v.renderer.type, ['builtin', 'png_frames']) || v.renderer.minimumManifestVersion !== 1
    || !record(v.canvas) || !record(v.anchor) || v.anchor.space !== 'normalized' || !Array.isArray(v.artifacts) || !Array.isArray(v.frameDurationsMs)) return false;
  if (!integer(v.durationMs, 1000) || v.durationMs > 180000 || !integer(v.frameCount, 1) || v.frameCount > 120
    || v.frameDurationsMs.length !== v.frameCount || v.frameDurationsMs.some(n => !integer(n, 16))
    || v.frameDurationsMs.reduce((a, b) => a + b, 0) !== v.durationMs) return false;
  const canvas = v.canvas;
  return [canvas.width, canvas.height].every(n => integer(n, 64) && n <= 2048)
    && [v.anchor.x, v.anchor.y].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)
    && (v.renderer.type === 'builtin' ? v.artifacts.length === 0 : v.artifacts.length === v.frameCount && v.artifacts.every(a => record(a)
      && id(a.id) && typeof a.sha256 === 'string' && /^[a-f0-9]{64}$/.test(a.sha256) && integer(a.bytes, 1) && a.bytes <= 4194304
      && a.width === canvas.width && a.height === canvas.height));
}
export function companion(v: unknown): v is CompanionSnapshot {
  if (!record(v) || v.protocolVersion !== 3 || !catLife(v.life) || v.life.version !== 3 || !environment(v.environment)
    || !id(v.appearanceVersionId) || !integer(v.capabilityVersion)) return false;
  if (v.content !== null && (!content(v.content) || v.content.appearanceVersionId !== v.appearanceVersionId)) return false;
  return v.execution === null || record(v.execution) && id(v.execution.id) && integer(v.execution.stateVersion, 1)
    && member(v.execution.status, ['active', 'completed']) && id(v.execution.contentVersionId) && iso(v.execution.endsAt)
    && v.content !== null && (v.content as ContentManifest).contentVersionId === v.execution.contentVersionId;
}
export function generationJobs(v: unknown): v is { items: GenerationJobView[] } {
  return record(v) && Array.isArray(v.items) && v.items.length <= 30 && v.items.every(j => record(j) && id(j.id)
    && member(j.kind, ['action', 'expression']) && text(j.description, 1000) && member(j.route, ['held_pose', 'transparent_animation'])
    && member(j.status, ['queued', 'submitted', 'processing', 'awaiting_review', 'ready', 'failed', 'unknown', 'budget_blocked', 'obsolete', 'cancelled'])
    && typeof j.canUseNow === 'boolean' && j.canUseNow === (j.status === 'ready')
    && (j.error === null || text(j.error, 160)) && (j.outputContentVersionId === null || id(j.outputContentVersionId)) && iso(j.createdAt));
}
export function journal(v: unknown): v is { items: JournalEvent[] } {
  return record(v) && Array.isArray(v.items) && v.items.length <= 200 && v.items.every(e => record(e) && id(e.id) && iso(e.at)
    && typeof e.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.localDate) && zone(e.timezone) && text(e.text, 1000) && text(e.kind, 80));
}
