export interface LifeEventOption { id: string; label: string }
export interface LifeEventOutcome {
  actor: 'owner' | 'pet';
  effect: 'none' | 'relaxed' | 'curious' | 'happy' | 'uneasy' | 'feed';
  response: string | null;
  reaction: string;
  source: 'agent' | 'rules';
  at: string;
}
export interface LifeEventCard {
  id: string;
  revision: number;
  status: 'open' | 'responding' | 'resolved' | 'closed';
  subject: string;
  currentState: string;
  expectedDuration: string;
  possibleImpact: string;
  content: string;
  options: LifeEventOption[];
  news?: { id: string; title: string; url: string; occurredAt: string; source: string; relevance: string };
  createdAt: string;
  expiresAt: string;
  outcome: LifeEventOutcome | null;
}
export interface LifeEventsSnapshot {
  type: 'STATE_SNAPSHOT';
  snapshot: { petId: string; events: LifeEventCard[]; a2ui_operations?: LifeEventSurfaceOperation[]; before: string | null };
}
export type LifeEventResponse = { expectedRevision: number } & ({ optionId: string; text?: never } | { text: string; optionId?: never });
export interface LifeEventUpdate {
  type: 'CUSTOM';
  name: 'wanpet.life-event.updated';
  value: LifeEventCard;
}

export type LifeEventSurfaceOperation = { version: 'v0.9.1' } & (
  { createSurface: { surfaceId: string; catalogId: 'urn:wanpet:life-events:1' } }
  | { updateComponents: { surfaceId: string; components: [{ id: 'root'; component: 'LifeEventCard'; event: { path: '/event' }; action: { event: { name: 'respond' } } }] } }
  | { updateDataModel: { surfaceId: string; path: '/event'; value: LifeEventCard } }
  | { deleteSurface: { surfaceId: string } }
);
export interface LifeEventAction {
  version: 'v0.9.1';
  action: { name: 'respond'; surfaceId: string; sourceComponentId: 'root'; timestamp: string; context: LifeEventResponse };
}
