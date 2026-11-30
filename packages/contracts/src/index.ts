/** Public wire types. The server validates input at runtime. */
export interface Credentials { email: string; password: string }
export interface RegisterRequest extends Credentials { username: string }
export interface SessionResponse {
  account: { id: string; email: string; username: string };
  expiresAt: string | null;
}
export interface AuthResponse extends SessionResponse {
  accessToken: string;
}
export interface ChangePasswordRequest { currentPassword: string; newPassword: string }
export interface ApiErrorResponse { code: string; message: string; requestId: string }
export type TripStatus = 'TRAVELING' | 'READY_TO_CLAIM' | 'CLAIMED';
export interface TripView {
  id: string;
  status: TripStatus;
  startedAt: string;
  returnAt: string;
  configVersion: string;
  destinationId: string;
}
export interface CollectionLine extends RewardLine { firstCollectedAt: string }
export interface PlayerSnapshot {
  player: { id: string; accountId: string; username: string };
  configVersion: string;
  pet: { id: string; speciesId: string; nickname: string; status: 'AT_HOME' | 'TRAVELING' };
  inventory: RewardLine[];
  // Fresh snapshots include this; frozen initialize receipts from the foundation version may omit it.
  collection?: CollectionLine[];
  revision: number;
  serverNow: string;
  activeTrip: TripView | null;
}
export interface StartTripRequest {
  loadoutItemIds: string[];
  expectedRevision: number;
}
export interface StartTripResponse { trip: TripView; snapshot: PlayerSnapshot }
export interface ChatTravelProposal {
  proposalId: string;
  status: 'proposed';
  destinationId: string;
  durationSeconds: number;
  loadout: RewardLine[];
  expectedRevision: number;
  confirmationText: string;
}
export interface ChatTravelDeparture { status: 'departed'; proposalId: string; trip: TripView; snapshot: PlayerSnapshot }

export interface RewardLine { itemId: string; quantity: number }
export interface ClaimTripResponse {
  tripId: string;
  ledgerEntryId: string;
  rewards: RewardLine[];
  snapshot: PlayerSnapshot;
}
export const PET_ACTIVITIES = ['sleep', 'eat', 'drink', 'toilet', 'read', 'watch', 'sniff', 'rest', 'approach', 'retreat'] as const;
export type CatActivity = typeof PET_ACTIVITIES[number];
export const PET_SPOTS = ['sunny', 'shelter', 'food', 'water', 'toilet', 'reading', 'nearby'] as const;
export type CatSpot = typeof PET_SPOTS[number];
export type CatSurface = 'interior' | 'courtyard';
export interface CatIntent {
  id: string; activity: CatActivity; spot: CatSpot; surface: CatSurface;
  startedAt: string; durationSeconds: number;
  protocolVersion?: 2 | 3; stage?: 'moving' | 'using' | 'active' | 'completed'; usingAt?: string;
  contentVersionId?: string; semanticKey?: string;
}
export interface CatMemory {
  id: string; at: string; activity: CatActivity; spot: CatSpot;
  kind: 'observed' | 'away'; text: string;
}
export interface CatLifeView {
  petId: string; revision: number; serverNow: string;
  temperament: { curiosity: number; sociability: number; sensitivity: number };
  needs: { hunger: number; fatigue: number; stimulation: number; alertness: number };
  preferences: Record<'sunny' | 'shelter' | 'food' | 'nearby', number> & Partial<Record<CatSpot, number>>;
  cushion: 'sunny' | 'shelter'; automatic: boolean; intent: CatIntent | null; memories: CatMemory[];
  decisionSource: 'jev' | 'rules' | 'continuity';
  version?: 2 | 3;
  body?: PetBody;
  mood?: PetMood;
  facilities?: PetFacilities;
  profile?: PetProfileView;
  activities?: PetActivityView[];
}
export interface CatLifeRequest {
  surface: CatSurface; event: 'observe' | 'started' | 'arrived' | 'complete' | 'blocked' | 'stroke' | 'invite' | 'move_cushion';
  automatic: boolean;
  intentId: string | null; expectedRevision: number; target: 'sunny' | 'shelter' | null;
  invitedActivity?: CatActivity;
  protocolVersion?: 2;
}
export interface PetBody { thirst: number; bowel: number; cleanliness: number }
export interface PetMood { label: 'relaxed' | 'curious' | 'happy' | 'sleepy' | 'uneasy'; pleasure: number; energy: number; safety: number }
export interface PetFacilities {
  food: { portions: number; reservedBy: string | null };
  water: { portions: number; reservedBy: string | null };
  toilet: { cleanliness: number; uses: number };
  reading: { bookId: string; sessions: number };
}
export interface PetActivityView { id: CatActivity; label: string; spot: CatSpot; available: boolean; reason: string | null }
export interface PetProfileView {
  petId: string; revision: number; nickname: string; speciesId: string; description: string;
  voice: 'gentle' | 'playful' | 'quiet';
  temperament: { curiosity: number; sociability: number; sensitivity: number };
  updatedAt: string;
}
export interface PetProfileRequest {
  expectedRevision: number; nickname: string; description: string; voice: PetProfileView['voice'];
  temperament: PetProfileView['temperament'];
}
export interface PetCareRequest {
  operation: 'feed' | 'refill_water' | 'clean_toilet';
  source: 'basic' | 'inventory'; expectedRevision: number;
}
export interface PetCareResult { life: CatLifeView; snapshot: PlayerSnapshot }
export type ChatTurnStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export interface PetInvitation {
  activity: CatActivity;
  outcome: 'accepted' | 'declined' | 'deferred' | 'unavailable';
  stage: 'requested' | 'started' | 'completed' | 'blocked';
  intentId: string | null;
  life: CatLifeView | null;
}
export interface ChatTurnView {
  origin?: 'user' | 'pet'; utteranceMode?: import('./companion.js').UtteranceMode | null;
  id: string; userText: string; reply: string; status: ChatTurnStatus; createdAt: string;
  error: string | null; invitation: PetInvitation | null; memoryStatus: 'pending' | 'ready' | 'unavailable';
  images?: MediaView[];
  imageJob?: ImageJobView | null;
}
export interface ChatEventView { id: number; type: 'status' | 'text' | 'tool' | 'memory' | 'image'; data: Record<string, unknown> }
export const CHAT_FACE_HEADER = 'X-Wanpet-Chat-Faces';
export const CHAT_FACE_VERSION = '2';
/** Frame-less chat expressions rendered from assets bundled in the mobile app. */
export const CHAT_EXPRESSION_BUILTINS = {
  calm: '安静陪伴', happy: '开心', curious: '好奇', thinking: '思考', sad: '难过', sleepy: '困倦',
  shy: '害羞', surprised: '惊讶', loving: '亲昵', worried: '担心', proud: '得意', playful: '调皮',
} as const;
export type ChatBuiltinExpressionKey = keyof typeof CHAT_EXPRESSION_BUILTINS;
export interface ChatExpressionView { id: string; key: string; label: string; frames: MediaView[]; frameDurationsMs: number[] }
/** Ordered within the pet; independent of any individual turn's text cursor. */
export interface ChatPresentation { displayName?: string | null; expression?: ChatExpressionView | null; expressionRevision?: number }
export interface ChatHistory extends ChatPresentation { petId: string; turns: ChatTurnView[]; before: string | null; chatEnabled: boolean; speechEnabled: boolean; imageEnabled?: boolean; pendingExpressionTurnId?: string | null }
export interface ChatEvents extends ChatPresentation { turn: ChatTurnView; events: ChatEventView[]; cursor: number }
/** SSE state is cumulative. The same cursor may accompany a status change without a ChatEvent. */
export interface ChatStreamState extends ChatPresentation {
  turn: ChatTurnView; attempt: number; cursor: number;
  delta?: string;
  pending: { text: boolean; image: boolean; expression: boolean };
}
/** Compute 0-100 satiety percentage (100 - hunger) as defined in CONTEXT.md. */
export function petSatietyPercent(life?: CatLifeView | null): number | null {
  const hunger = life?.needs?.hunger;
  if (typeof hunger !== 'number' || !Number.isFinite(hunger)) return null;
  return Math.round(Math.max(0, Math.min(1, 1 - hunger)) * 100);
}
/** Compute 0-100 vitality/energy percentage from mood energy or inverse fatigue. */
export function petVitalityPercent(life?: CatLifeView | null): number | null {
  const raw = life?.mood?.energy ?? (typeof life?.needs?.fatigue === 'number' ? 1 - life.needs.fatigue : undefined);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.round(Math.max(0, Math.min(1, raw)) * 100);
}
/** Compute 0-100 health percentage from explicit health or body condition. */
export function petHealthPercent(life?: CatLifeView | null, health?: number): number | null {
  if (typeof health === 'number' && Number.isFinite(health)) {
    const normalized = health > 1 ? health / 100 : health;
    return Math.round(Math.max(0, Math.min(1, normalized)) * 100);
  }
  if (life?.body) {
    const penalty = Math.max(0, life.body.thirst * 0.2 + life.body.bowel * 0.2 + (1 - life.body.cleanliness) * 0.2);
    return Math.round(Math.max(0.6, Math.min(1, 1 - penalty)) * 100);
  }
  return null;
}
export interface ChatStreamDone { attempt: number; cursor: number }
export interface ChatStreamError { code: string; retryable: boolean }
export interface PetMemoryView { sourceEventId?: string | null; revision?: number; id: string; text: string; sourceTurnId: string | null; updatedAt: string; verification?: 'active' | 'legacy_unverified' }
export interface PetMemories { items: PetMemoryView[]; status: 'ready' | 'unavailable' | 'pending' }
export interface SpeechJobView { id: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; text: string; error: string | null }
export interface MediaView { id: string; width: number; height: number; kind: 'upload' | 'chat' | 'postcard' }
export type ImageJobStatus = 'proposed' | 'queued' | 'submitted' | 'saving' | 'completed' | 'failed' | 'unknown' | 'cancelled' | 'fallback';
export interface ImageJobView {
  id: string; origin: 'request' | 'proposal' | 'gift' | 'postcard'; status: ImageJobStatus;
  prompt: string; image: MediaView | null; error: string | null; attempt: number; referenceIds?: string[]; width?: number; height?: number;
}
export interface PostcardView {
  tripId: string; destinationId: string; theme: string; createdAt: string; claimed: boolean;
  job: ImageJobView;
}
export interface Postcards { items: PostcardView[]; before: string | null }
export interface ImageBudgetView { limitFen: number; usedFen: number; resetsAt: string; enabled: boolean }
// Mutating requests require an Idempotency-Key header.
// The authenticated identity comes from the session, never a body-supplied playerId.
export type * from './companion.js';
export type * from './life-events.js';

export type { PetBirthInput, PetBirthView, PetAppearanceView } from './pet-birth.js';
export type * from './lifetime.js';
