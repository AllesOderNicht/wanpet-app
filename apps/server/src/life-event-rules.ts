import type { LifeEventCard, LifeEventOutcome, LifeEventResponse } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { PetStoryEvent } from '@prisma/client';
import { ApiError } from './errors';
import { chatText, resourceId } from './companion-input';
import { object } from './security';

export const RESPONSE_WINDOW_MS = 24 * 3600000;
export type EventEffect = 'none' | 'relaxed' | 'curious' | 'happy' | 'uneasy' | 'feed';
export interface Reaction { reaction: string; effect: EventEffect }
export interface EventDraft {
  targetId: string | null;
  evidenceIds?: string[];
  newsSourceId?: string | null;
  news?: { id: string; title: string; url: string; occurredAt: string; source: string; relevance: string };
  subject: string;
  currentState: string;
  expectedDuration: string;
  possibleImpact: string;
  content: string;
  options: Array<Reaction & { label: string }>;
  autonomous: Reaction;
}

function narrative(v: unknown, max: number) {
  const text = chatText(v, max);
  if (/[\p{Cc}\p{Cs}]/u.test(text) || /(?:https?:\/\/|data:\w+\/)/i.test(text)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid event prose');
  return text;
}
export function readReaction(input: unknown, feedAllowed = false): Reaction {
  const v = object(input, ['reaction','effect']);
  const effects = ['none','relaxed','curious','happy','uneasy', ...(feedAllowed ? ['feed'] : [])];
  if (!effects.includes(String(v.effect))) throw new ApiError(400, 'INVALID_INPUT', 'Unsupported event effect');
  return { reaction: narrative(v.reaction, 240), effect: v.effect as EventEffect };
}
function explicitFood(text: string) {
  // The proposed cost and source must be explicit in the actual owner's text.
  return /背包/u.test(text) && /(一份|1份|一袋)/u.test(text) && /(口粮|猫粮|食物)/u.test(text) && !/(不要|不想|别|不准|不能|如果|假如|假设|吗|么|[?？])/u.test(text);
}
export function readFreeReaction(input: unknown, response: string, draft: EventDraft): Reaction {
  return readReaction(input, explicitFood(response) && draft.options.some(option => option.effect === 'feed'));
}
export function readEventDraft(input: unknown): EventDraft {
  const v = object(input, ['targetId','subject','currentState','expectedDuration','possibleImpact','content','options','autonomous'], ['evidenceIds','newsSourceId']);
  if (!Array.isArray(v.options) || v.options.length < 2 || v.options.length > 3) throw new ApiError(400, 'INVALID_INPUT', 'Expected two or three responses');
  const options = v.options.map(value => {
    const item = object(value, ['label','reaction','effect']);
    const label = narrative(item.label, 80);
    if (item.effect === 'feed' && !explicitFood(label)) throw new ApiError(400, 'INVALID_INPUT', 'Food consumption must be disclosed');
    return { label, ...readReaction({ reaction: item.reaction, effect: item.effect }, true) };
  });
  if (new Set(options.map(o => o.label)).size !== options.length) throw new ApiError(400, 'INVALID_INPUT', 'Duplicate event response');
  if (v.evidenceIds !== undefined && (!Array.isArray(v.evidenceIds) || v.evidenceIds.length > 6)) throw new ApiError(400, 'INVALID_INPUT', 'Too many memory references');
  const evidenceIds = Array.isArray(v.evidenceIds) ? [...new Set(v.evidenceIds.map(resourceId))] : undefined;
  const newsSourceId = v.newsSourceId == null ? null : narrative(v.newsSourceId,160);
  return { ...(evidenceIds && { evidenceIds }), ...(newsSourceId && { newsSourceId }), targetId: v.targetId === null ? null : resourceId(v.targetId), subject: narrative(v.subject,100), currentState: narrative(v.currentState,180),
    expectedDuration: narrative(v.expectedDuration,80), possibleImpact: narrative(v.possibleImpact,220), content: narrative(v.content,600), options, autonomous: readReaction(v.autonomous) };
}
export function eventResponse(input: unknown): LifeEventResponse {
  const v = object(input, ['expectedRevision'], ['text', 'optionId']);
  if (!Number.isSafeInteger(v.expectedRevision) || Number(v.expectedRevision) < 1 || (v.optionId === undefined) === (v.text === undefined)) throw new ApiError(400,'INVALID_INPUT','Provide one response and a positive revision');
  const expectedRevision = Number(v.expectedRevision);
  if (v.text !== undefined) return { expectedRevision, text: chatText(v.text, 500) };
  if (typeof v.optionId !== 'string' || !/^option-[123]$/.test(v.optionId)) throw new ApiError(400,'INVALID_INPUT','Invalid option');
  return { expectedRevision, optionId: v.optionId };
}
export function eventCard(row: PetStoryEvent): LifeEventCard {
  if (row.chatEvidenceWithdrawn) {
    const previous = row.outcome as unknown as LifeEventOutcome | null;
    const ownerActed = previous?.actor === 'owner' || !!row.acceptedAt;
    const options = (row.draft as unknown as EventDraft).options;
    const chosen = ownerActed && !row.acceptedAt ? options.findIndex(option => option.label === previous?.response) : -1;
    const action = !ownerActed ? null : row.acceptedAt ? '提交了自己的回应' : chosen >= 0 ? '选择了第 ' + (chosen + 1) + ' 项' : '回应了这次事件';
    const outcome: LifeEventOutcome | null = previous || row.acceptedAt ? {
      actor: previous?.actor ?? 'owner', at: previous?.at ?? row.acceptedAt!.toISOString(), response: action,
      source: 'rules', effect: previous?.effect ?? 'none', reaction: '原始依据已不可用，回应详情已收起。',
    } : null;
    return { id: row.id, revision: row.revision, status: row.status === 'resolved' ? 'resolved' : 'closed',
      subject: '已收起的生活事件', currentState: '已归档', expectedDuration: '已结束', possibleImpact: '这段记录已停止用于记忆。',
      content: '原始依据已不可用，事件详情已收起。', options: [], createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), outcome };
  }
  const d = row.draft as unknown as EventDraft;
  return { id: row.id, revision: row.revision, status: row.status as LifeEventCard['status'], ...(d.news && { news: d.news }), subject: d.subject, currentState: d.currentState,
    expectedDuration: d.expectedDuration, possibleImpact: d.possibleImpact, content: d.content, options: d.options.map((o,i) => ({ id: 'option-' + (i + 1), label: o.label })),
    createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), outcome: row.outcome as unknown as LifeEventOutcome | null };
}

const subjectWords = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const filler = new Set(['这个','那个','今天','我们','现在','什么','自己','主人','没有','可以','一起','这里','一下','怎么','还是','可能','知道']);
export function eventMemoryTerms(weather: string, topics: string[]): string[] {
  const weatherWords: Record<string, string[]> = { thunderstorm: ['雷','暴雨','闪电'], rain: ['雨'], snow: ['雪'], fog: ['雾'] };
  const words = new Set(weatherWords[weather] ?? []);
  for (const topic of topics) {
    for (const { segment, isWordLike } of subjectWords.segment(topic.slice(0,160))) {
      if (isWordLike && segment.length > 1 && segment.length <= 20 && !filler.has(segment)) words.add(segment);
      if (words.size >= 10) return [...words];
    }
  }
  return [...words];
}
