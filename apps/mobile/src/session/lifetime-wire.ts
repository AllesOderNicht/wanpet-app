import type {LifeEventCard, LifeEventsSnapshot, PetAppearanceView, PetBirthView, PetLifetimeView} from '../../../../packages/contracts/src/index';
import {record} from './wire';
import {content} from './companion-wire';

export const uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const text = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;
const date = (v: unknown): v is string => text(v, 40) && Number.isFinite(Date.parse(v));
const range = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const month = (v: unknown) => Number.isInteger(v) && range(v, 1, 12);
const stage = (v: unknown) => ['infant','young','mature','mating','middle','elder'].includes(String(v));

export function birth(v: unknown): v is PetBirthView {
  return record(v) && ['empty','queued','generating','failed','ready'].includes(String(v.status))
    && (v.status === 'ready' ? uuid(v.petId) : v.petId === null || uuid(v.petId)) && (v.error === null || text(v.error, 160));
}
export function lifetime(v: unknown, petId: string): v is PetLifetimeView {
  return record(v) && v.petId === petId && ['birth','legacy'].includes(String(v.origin))
    && date(v.bornAt) && date(v.anniversaryAt) && date(v.serverNow) && text(v.birthTimezone, 100)
    && (v.birthPillars === null || Array.isArray(v.birthPillars) && v.birthPillars.length <= 4 && v.birthPillars.every(p => text(p, 50)))
    && (v.diedAt === null || date(v.diedAt)) && (v.deathReason === null || ['old_age','hunger','illness'].includes(String(v.deathReason)))
    && month(v.month) && stage(v.stage) && range(v.health, 0, 100) && range(v.fullness, 0, 100)
    && Number.isSafeInteger(v.portions) && Number(v.portions) >= 0 && Number.isSafeInteger(v.inventoryFood) && Number(v.inventoryFood) >= 0
    && (v.nextTendAt === null || date(v.nextTendAt)) && (v.nextForageAt === null || date(v.nextForageAt))
    && Array.isArray(v.months) && v.months.length <= 12 && v.months.every(m => record(m) && month(m.month) && stage(m.stage) && date(m.startedAt));
}
export function appearance(v: unknown, petId: string): v is {appearance: PetAppearanceView | null} {
  if (!record(v)) return false;
  const a = v.appearance;
  if (a === null) return true;
  if (!record(a) || !month(a.month) || !uuid(a.appearanceVersionId) || !content(a.action) || a.action.appearanceVersionId !== a.appearanceVersionId) return false;
  const base = '/me/pets/' + petId + '/art/' + a.appearanceVersionId;
  if (a.gifPath !== base + '/gif' || a.posterPath !== base + '/poster') return false;
  if (a.expressions === undefined) return true;
  if (!record(a.expressions) || Object.keys(a.expressions).length > 64) return false;
  const prefix = '/me/pets/' + petId + '/art/';
  return Object.entries(a.expressions).every(([key, art]) => {
    if (!/^[a-z][a-z0-9_]{0,119}$/.test(key) || !record(art) || !text(art.gifPath) || !text(art.posterPath)) return false;
    const version = art.gifPath.slice(prefix.length).split('/')[0];
    return uuid(version) && art.gifPath === prefix + version + '/motion' && art.posterPath === prefix + version + '/still';
  });
}
export function eventCard(v: unknown): v is LifeEventCard {
  if (!record(v) || !uuid(v.id) || !Number.isSafeInteger(v.revision) || Number(v.revision) < 0
    || !['open','responding','resolved','closed'].includes(String(v.status)) || ![v.subject,v.content,v.currentState,v.expectedDuration,v.possibleImpact].every(s => text(s))
    || !date(v.createdAt) || !date(v.expiresAt) || !Array.isArray(v.options) || v.options.length > 3
    || !v.options.every(o => record(o) && text(o.id, 150) && text(o.label, 500))) return false;
  if (v.news !== undefined && (!record(v.news) || ![v.news.id,v.news.title,v.news.source,v.news.relevance].every(n => text(n))
    || !date(v.news.occurredAt) || !text(v.news.url,2000) || !/^https:\/\//.test(v.news.url))) return false;
  const o = v.outcome;
  return o === null || record(o) && ['owner','pet'].includes(String(o.actor)) && (o.response === null || text(o.response))
    && text(o.reaction) && ['none','relaxed','curious','happy','uneasy','feed'].includes(String(o.effect)) && ['agent','rules'].includes(String(o.source)) && date(o.at);
}
export function events(v: unknown, petId: string): v is LifeEventsSnapshot {
  return record(v) && v.type === 'STATE_SNAPSHOT' && record(v.snapshot) && v.snapshot.petId === petId
    && (v.snapshot.before === null || text(v.snapshot.before, 512)) && Array.isArray(v.snapshot.events)
    && v.snapshot.events.length <= 500 && v.snapshot.events.every(eventCard);
}

/** Only this native component and its two data/action bindings are accepted from the catalog. */
export function surfaceCards(snapshot: LifeEventsSnapshot['snapshot']): LifeEventCard[] {
  const ops: unknown = snapshot.a2ui_operations;
  if (ops === undefined) return snapshot.events;
  if (!Array.isArray(ops) || ops.length !== snapshot.events.length * 3) throw new Error('INVALID_RESPONSE');
  const projections = new Map<string,LifeEventCard>();
  const approved = new Map(snapshot.events.map(card => [card.id, card]));
  for (let i = 0; i < ops.length; i += 3) {
    const [a,b,c] = ops.slice(i,i+3);
    if (![a,b,c].every(op => record(op) && op.version === 'v0.9.1')) throw new Error('INVALID_RESPONSE');
    const create=a.createSurface, body=b.updateComponents, data=c.updateDataModel;
    const root=body?.components?.[0];
    if (!record(create) || create.catalogId !== 'urn:wanpet:life-events:1' || !uuid(create.surfaceId)
      || !approved.has(create.surfaceId) || projections.has(create.surfaceId) || body?.surfaceId !== create.surfaceId
      || !Array.isArray(body.components) || body.components.length !== 1 || root?.id !== 'root' || root.component !== 'LifeEventCard'
      || root.event?.path !== '/event' || root.action?.event?.name !== 'respond' || data?.surfaceId !== create.surfaceId || data.path !== '/event'
      || !eventCard(data.value) || data.value.id !== create.surfaceId || data.value.revision !== approved.get(create.surfaceId)?.revision) throw new Error('INVALID_RESPONSE');
    projections.set(create.surfaceId, data.value);
  }
  return snapshot.events.map(card => projections.get(card.id)!);
}

export type MonthArt = Pick<PetAppearanceView,'month'|'appearanceVersionId'|'posterPath'|'gifPath'>;
export function monthArt(v: unknown, petId: string): v is {months: MonthArt[]} {
  return record(v) && Array.isArray(v.months) && v.months.length <= 12 && v.months.every(a => {
    if (!record(a) || !month(a.month) || !uuid(a.appearanceVersionId)) return false;
    const base='/me/pets/'+petId+'/art/'+a.appearanceVersionId;
    return a.posterPath === base+'/poster' && a.gifPath === base+'/gif';
  });
}
