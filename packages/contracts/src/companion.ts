import type { CatLifeView, PetMood } from './index.js';

export type WeatherCode = 'clear' | 'partly_cloudy' | 'overcast' | 'rain' | 'snow' | 'thunderstorm' | 'fog' | 'unknown';
export interface EnvironmentView {
  revision: number; consentRevision: number; serverNow: string; timezone: string;
  localDate: string; localTime: string; daylightPhase: 'day' | 'night';
  daylightSource: 'sunrise_sunset' | 'local_time'; cityId: string | null; cityLabel: string | null;
  consent: 'unset' | 'granted' | 'revoked'; weatherCode: WeatherCode;
  temperatureC: number | null; asOf: string | null; fetchedAt: string | null;
  freshness: 'fresh' | 'stale' | 'unknown'; weatherSource: 'open_meteo_model' | 'unknown';
  weatherStatus?: 'ready' | 'unavailable' | 'disabled' | 'not_authorized';
  weatherVisualKey: string | null;
}
export interface EnvironmentRequest {
  expectedRevision: number; timezone: string;
  city?: { name: string; countryCode: string; latitude: number; longitude: number };
}
export interface CompanionSnapshot {
  protocolVersion: 3; life: CatLifeView; environment: EnvironmentView;
  appearanceVersionId: string; capabilityVersion: number;
  execution: { id: string; stateVersion: number; status: 'active' | 'completed'; contentVersionId: string; endsAt: string } | null;
  content: ContentManifest | null;
}
export type DecisionCandidate =
  | { kind: 'hold' | 'event'; description: string }
  | { kind: 'utterance'; mode: UtteranceMode; description: string }
  | { kind: 'mood'; mood: PetMood['label']; description: string }
  | { kind: 'action'; semanticKey: string; contentVersionId: string; description: string };
export interface DecisionResult {
  runId: string; status: 'applied' | 'held' | 'deferred' | 'stale_rejected' | 'failed' | 'unknown';
  kind: 'action' | 'mood' | 'hold' | 'utterance' | 'event' | null; reason: string; revision: number;
}
export type UtteranceMode = 'question' | 'monologue' | 'thought';
export interface PetUtteranceView { id: string; mode: UtteranceMode; text: string; createdAt: string }
export interface LatestUtterance { petId: string; revision: number; utterance: PetUtteranceView | null }
export interface ContentManifest {
  manifestVersion: 1; contentVersionId: string; appearanceVersionId: string;
  kind: 'action' | 'expression'; semanticKey: string; label: string;
  playbackMode: 'loop' | 'one_shot' | 'held_pose'; durationMs: number;
  frameCount: number; frameDurationsMs: number[]; canvas: { width: number; height: number };
  anchor: { x: number; y: number; space: 'normalized' }; alphaMode: 'straight';
  renderer: { type: 'builtin' | 'png_frames'; minimumManifestVersion: 1 };
  artifacts: Array<{ id: string; sha256: string; bytes: number; width: number; height: number }>;
}
export interface GenerationJobView {
  id: string; kind: 'action' | 'expression'; description: string; route: 'held_pose' | 'transparent_animation';
  status: 'queued' | 'submitted' | 'processing' | 'awaiting_review' | 'ready' | 'failed' | 'unknown' | 'budget_blocked' | 'obsolete' | 'cancelled';
  canUseNow: boolean; error: string | null; outputContentVersionId: string | null; createdAt: string;
}
export interface JournalEvent { id: string; at: string; localDate: string; timezone: string; text: string; kind: string }
export interface ContextCursor { memoryRevision: number; memoryEpoch: number }
export interface ImportantMemoryView {
  id: string; scope: 'user' | 'pet' | 'relationship'; kind: 'fact' | 'preference' | 'event' | 'profile_fact';
  canonicalKey: string; text: string; revision: number; sourceTurnId: string | null; sourceEventId?: string | null; updatedAt: string;
  verification: 'active' | 'legacy_unverified';
}
export interface RenderReceiptRequest {
  deviceSessionId: string; executionId: string; stateVersion: number; contentVersionId: string;
  kind: 'asset_ready' | 'render_started' | 'render_failed' | 'render_completed';
}
