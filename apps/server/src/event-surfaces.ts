import type { LifeEventCard, LifeEventSurfaceOperation } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { eventResponse } from './life-event-rules';
import { ApiError } from './errors';
import { object } from './security';

export function eventSurface(card: LifeEventCard, create: boolean): LifeEventSurfaceOperation[] {
  const version = 'v0.9.1', surfaceId = card.id;
  const operations: LifeEventSurfaceOperation[] = [];
  if (create) operations.push(
    { version, createSurface: { surfaceId, catalogId: 'urn:wanpet:life-events:1' } },
    { version, updateComponents: { surfaceId, components: [{ id: 'root', component: 'LifeEventCard', event: { path: '/event' }, action: { event: { name: 'respond' } } }] } },
  );
  operations.push({ version, updateDataModel: { surfaceId, path: '/event', value: card } });
  return operations;
}
export function eventAction(body: unknown, cardId: string) {
  if (!body || typeof body !== 'object' || !('action' in body)) return eventResponse(body);
  const envelope = object(body, ['version','action']);
  const action = object(envelope.action, ['name','surfaceId','sourceComponentId','timestamp','context']);
  if (envelope.version !== 'v0.9.1' || action.name !== 'respond' || action.surfaceId !== cardId || action.sourceComponentId !== 'root' || typeof action.timestamp !== 'string' || !Number.isFinite(Date.parse(action.timestamp))) {
    throw new ApiError(400,'INVALID_INPUT','Unknown event surface or action');
  }
  // Client time is transport metadata. Only the database acceptance time decides the deadline.
  return eventResponse(action.context);
}
