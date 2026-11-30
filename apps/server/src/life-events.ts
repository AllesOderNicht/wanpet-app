import { randomUUID } from 'node:crypto';
import { Prisma, type PetStoryEvent } from '@prisma/client';
import type { LifeEventOutcome, LifeEventResponse, LifeEventsSnapshot, LifeEventUpdate } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { CompanionService } from './companion-service';
import { CodexPetAgent, type AgentRunner } from './pet-agent';
import type { Config } from './config';
import { databaseNow, type Transaction } from './database';
import { eventCard, readEventDraft, readFreeReaction, RESPONSE_WINDOW_MS, type EventDraft, type Reaction } from './life-event-rules';
import { assertPetAlive, petCanAct, petIsActive, settleLifetime, stockLifetimeFood } from './pet-lifetime';
import type { Identity } from './service';
import type { CatState } from './cat-life';
import { eventSurface } from './event-surfaces';
import { invalidEventEvidence } from './event-evidence';
import { ApiError } from './errors';
import { proposeTrait } from './profile-evidence';
import { mayRemember } from './memory-policy';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const active = ['open', 'responding'];
type DraftContext = {
  memoryRevision: number; memoryEpoch: number; profileRevision: number; appearanceVersionId: string;
  environment: { revision: number; consentRevision: number }; chatEpoch: number; latestUserTurnId: string | null; latestUserChangedAt: string | null;
  ongoingEvents: Array<{ id: string; revision: number }>; profile: unknown; memories: Array<{ id: string; revision: number; text: string }>;
  recentLife: unknown; history: Array<{ id: string }>; world: { news: Array<NonNullable<EventDraft['news']>> }; current: unknown;
};

// All callers hold the account row lock. Terminal state and its memory/effect commit together.
async function resolveStory(tx: Transaction, row: PetStoryEvent, reaction: Reaction, actor: LifeEventOutcome['actor'], response: string | null, source: LifeEventOutcome['source'], at: Date, status: 'resolved' | 'closed' = 'resolved') {
  let { effect } = reaction, text = reaction.reaction;
  if (effect === 'feed') {
    if (!await stockLifetimeFood(tx, row.accountId, row.petId, 1, at)) { effect = 'none'; text = '当时没能添进口粮，它先在食盆旁歇了一会儿。'; source = 'rules'; }
  } else if (effect !== 'none') {
    const state = await tx.petState.findUniqueOrThrow({ where: { petId: row.petId } });
    const next = structuredClone(state.state as unknown as CatState);
    next.mood.label = effect;
    const saved = await tx.petState.update({ where: { petId: row.petId }, data: { state: json(next), revision: { increment: 1 } } });
    await tx.petLife.update({ where: { petId: row.petId }, data: { state: json(next), revision: saved.revision } });
  }
  const outcome: LifeEventOutcome = { actor, response, reaction: text, source, at: at.toISOString(), effect };
  const saved = await tx.petStoryEvent.update({ where: { id: row.id }, data: { revision: { increment: 1 }, status, outcome: json(outcome), leaseToken: null, leaseUntil: null } });
  const cursor = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId: row.accountId } });
  const body = (row.draft as unknown as EventDraft);
  const memory = `${body.subject}。${actor === 'pet' ? '它独自作了决定。' : '主人提出了「' + response + '」。'}${text}`;
  const consent = await tx.environmentPreference.findUnique({ where: { accountId: row.accountId } });
  const invalid = await invalidEventEvidence(tx, [row.id]);
  if (!row.chatEvidenceBefore && cursor.memoryEpoch === row.memoryEpoch && row.consentRevision === (consent?.consentRevision ?? 0) && !invalid.size && mayRemember(memory)) {
    const evidence = await tx.memoryEntry.create({ data: { accountId: row.accountId, petId: row.petId, scope: 'pet', scopeOwnerKey: 'pet:' + row.petId, kind: 'event',
      canonicalKey: 'event.' + row.id, sourceEventId: row.id, text: memory.slice(0,1000), updatedAt: at } });
    if (status === 'resolved' && effect === 'curious') {
      await proposeTrait(tx, row.accountId, row.petId, 'curiosity', .02, evidence, at);
    }
    await tx.accountMemoryState.update({ where: { accountId: row.accountId }, data: { memoryRevision: { increment: 1 } } });
  }
  return saved;
}

// Called under the account lock before freezing a month. Automatic responses cannot spend food.
export async function settleStoryDeadlines(tx: Transaction, petId: string, until: Date) {
  const due = await tx.petStoryEvent.findMany({ where: { petId, status: 'open', expiresAt: { lte: until } }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }] });
  for (const event of due) {
    await resolveStory(tx, event, (event.draft as unknown as EventDraft).autonomous, 'pet', null, 'agent', event.expiresAt);
  }
}

export async function closeLifeEvents(tx: Transaction, petId: string, at: Date) {
  const pending = await tx.petStoryEvent.findMany({ where: { petId, status: { in: active } }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }] });
  for (const event of pending) {
    if (event.status === 'open' && event.expiresAt < at) {
      await resolveStory(tx, event, (event.draft as unknown as EventDraft).autonomous, 'pet', null, 'agent', event.expiresAt);
    } else if (event.status === 'responding' && event.acceptedAt && event.acceptedAt < at) {
      await resolveStory(tx, event, { effect: 'none', reaction: '已收到主人的回应，未记录到后续反应。' }, 'owner', event.responseText, 'rules', at, 'closed');
    }
  }
  await tx.petStoryEvent.updateMany({ where: { petId, status: { in: active } }, data: { status: 'closed', revision: { increment: 1 }, leaseToken: null, leaseUntil: null } });
  await tx.petStoryDraftJob.updateMany({ where: { petId, status: { in: ['queued', 'working'] } }, data: { status: 'obsolete' } });
}

export class LifeEventsService {
  private readonly agent?: AgentRunner;
  constructor(private companion: CompanionService, chat?: Config['eventAuthor'], agent?: AgentRunner) {
    this.agent = agent ?? (chat ? new CodexPetAgent(chat) : undefined);
  }
  private get db() { return this.companion.game.db; }
  private async author(task: 'draft' | 'reply', context: unknown): Promise<unknown> {
    if (!this.agent) throw new Error('EVENT_AGENT_UNAVAILABLE');
    let output = '';
    await this.agent.run({ purpose: 'life-event', prompt: JSON.stringify({ task, context }), signal: AbortSignal.timeout(20000),
      tool: async () => { throw new Error('UNEXPECTED_AGENT_TOOL'); }, text: async value => { output = value; } });
    return JSON.parse(output.trim());
  }
  async list(identity: Identity, petId: string, before?: string): Promise<LifeEventsSnapshot> {
    return this.db.$transaction(async tx => {
      await this.companion.game.validateSession(tx, identity);
      await this.companion.owned(tx, identity.accountId, petId);
      const scope = { petId, accountId: identity.accountId };
      const cursor = before ? await tx.petStoryEvent.findFirst({ where: { ...scope, id: before } }) : null;
      if (before && !cursor) throw new ApiError(400, 'INVALID_INPUT', 'Unknown event history cursor');
      const open = before ? [] : await tx.petStoryEvent.findMany({ where: { ...scope, status: { in: active } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      const history = await tx.petStoryEvent.findMany({ where: { ...scope, status: { in: ['closed','resolved'] }, ...(cursor && { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 31 });
      const events = [...open, ...history.slice(0,30)].map(eventCard);
      return { type: 'STATE_SNAPSHOT', snapshot: { petId, events, a2ui_operations: events.flatMap(card => eventSurface(card, true)), before: history.length > 30 ? history[29]!.id : null } };
    }, { isolationLevel: 'RepeatableRead' });
  }
  async respond(identity: Identity, petId: string, id: string, key: string, input: LifeEventResponse) {
    const result = await this.companion.game.mutate<LifeEventUpdate>(identity, key, 'event.respond', { id, petId, ...input }, async tx => {
      await this.companion.owned(tx, identity.accountId, petId);
      const now = await databaseNow(tx);
      await assertPetAlive(tx, petId, now);
      let row = await tx.petStoryEvent.findFirst({ where: { id, petId, accountId: identity.accountId } });
      if (!row) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event was not found');
      if (row.status !== 'open' || row.revision !== input.expectedRevision) throw new ApiError(409, 'EVENT_CHANGED', 'Refresh the event');
      if (row.expiresAt <= now) {
        // Return the actual automatic result. Throwing here would roll back the deadline settlement.
        row = await resolveStory(tx, row, (row.draft as unknown as EventDraft).autonomous, 'pet', null, 'agent', row.expiresAt);
      } else if (input.optionId) {
        const choice = (row.draft as unknown as EventDraft).options[Number(input.optionId.slice(7)) - 1];
        if (!choice) throw new ApiError(400, 'INVALID_INPUT', 'Option was not offered');
        row = await resolveStory(tx, row, choice, 'owner', choice.label, 'agent', now);
      } else {
        row = await tx.petStoryEvent.update({ where: { id }, data: { status: 'responding', acceptedAt: now, responseText: input.text, revision: { increment: 1 } } });
      }
      return { status: 200, body: { type: 'CUSTOM', name: 'wanpet.life-event.updated', value: eventCard(row) } };
    });
    // Idempotency receipts retain the original response. A withdrawn card must
    // also be redacted when a client replays a request after deleting its source.
    const withdrawn = await this.db.petStoryEvent.findFirst({ where: { id, accountId: identity.accountId, petId, chatEvidenceWithdrawn: true } });
    if (withdrawn) result.body = { ...result.body, value: eventCard(withdrawn) };
    return result;
  }
  private async draftCurrent(tx: Transaction, petId: string, accountId: string, context: DraftContext, now: Date) {
    if (!await petCanAct(tx, petId, now)) return false;
    const memory = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId } });
    const pref = await tx.environmentPreference.findUnique({ where: { accountId } });
    const profile = await tx.petProfile.findUnique({ where: { petId } });
    const pet = await tx.petState.findUniqueOrThrow({ where: { petId } });
    const room = await tx.chatRoom.findUnique({ where: { petId } });
    const latest = await tx.chatTurn.findFirst({ where: { petId, origin: 'user' }, orderBy: [{ createdAt: 'desc' },{ id: 'desc' }], select: { id: true, updatedAt: true } });
    // The snapshot contains exactly the completed turns that the author sees.
    // Completed text is immutable until withdrawal; a later room epoch alone
    // does not invalidate old cards from an unrelated, still-visible turn.
    if (!Array.isArray(context.history)) return false;
    const turns = context.history.map(turn => turn.id);
    const supplied = await tx.chatTurn.count({ where: { petId, id: { in: turns }, epoch: context.chatEpoch,
      memoryEpoch: context.memoryEpoch, status: 'completed', hidden: false, memorySuppressed: false } });
    if (supplied !== turns.length) return false;
    if (context.ongoingEvents.length) {
      const cards = await tx.petStoryEvent.count({ where: { petId, accountId, status: 'open', OR: context.ongoingEvents.map(({ id, revision }) => ({ id, revision })) } });
      if (cards !== context.ongoingEvents.length || (await invalidEventEvidence(tx, context.ongoingEvents.map(event => event.id))).size) return false;
    }
    return memory.memoryEpoch === context.memoryEpoch && memory.memoryRevision === context.memoryRevision && context.environment.revision === (pref?.revision ?? 0) &&
      context.profileRevision === (profile?.revision ?? 0) && context.appearanceVersionId === pet.appearanceVersionId && context.chatEpoch === (room?.epoch ?? 0) &&
      context.latestUserTurnId === (latest?.id ?? null) && context.latestUserChangedAt === (latest?.updatedAt.toISOString() ?? null);
  }
  private async draft(runId: string) {
    const run = await this.db.behaviorRun.findUniqueOrThrow({ where: { id: runId } });
    const { petId, accountId } = run, ctx = run.context as unknown as DraftContext | null;
    const claimed = await this.db.$transaction(async tx => {
      await this.companion.lock(tx, accountId);
      const now = await databaseNow(tx);
      const valid = ctx && now.getTime() - run.startedAt.getTime() < 10 * 60000 && await this.draftCurrent(tx, petId, accountId, ctx, now);
      const claim = await tx.petStoryDraftJob.updateMany({ where: { runId, status: 'queued' }, data: { status: valid ? 'working' : 'obsolete', updatedAt: now } });
      return valid && claim.count > 0;
    });
    if (!ctx || !claimed) return;
    try {
      const proposal = readEventDraft(await this.author('draft', { profile: ctx.profile, current: ctx.current, memories: ctx.memories, recentLife: ctx.recentLife, history: ctx.history, ongoingEvents: ctx.ongoingEvents, environment: ctx.environment, world: ctx.world }));
      await this.db.$transaction(async tx => {
        await this.companion.lock(tx, accountId);
        const now = await databaseNow(tx);
        const job = await tx.petStoryDraftJob.findUniqueOrThrow({ where: { runId } });
        if (job.status !== 'working') return;
        let valid = await this.draftCurrent(tx, petId, accountId, ctx, now);
        let eventId: string | undefined;
        const evidence = ctx.memories.filter(m => proposal.evidenceIds?.includes(m.id));
        if (evidence.length !== (proposal.evidenceIds?.length ?? 0) || (ctx.memories.length && !proposal.evidenceIds)) valid = false;
        if (proposal.newsSourceId) {
          const source = ctx.world.news.find(n => n.id === proposal.newsSourceId);
          const existing = await tx.petStoryEvent.findUnique({ where: { petId_newsSourceId: { petId, newsSourceId: proposal.newsSourceId } } });
          if (!source || +now - Date.parse(source.occurredAt) > 7 * 86400000 || (existing && existing.id !== proposal.targetId)) valid = false;
          else proposal.news = source;
        }
        if (valid && proposal.targetId) {
          const target = ctx.ongoingEvents.find(e => e.id === proposal.targetId);
          const old = target && await tx.petStoryEvent.findFirst({ where: { id: target.id, petId, accountId, revision: target.revision, status: 'open', expiresAt: { gt: now } } });
          valid = !!old && (!old.newsSourceId || !proposal.newsSourceId || old.newsSourceId === proposal.newsSourceId);
          if (old && valid) {
            proposal.news ??= (old.draft as unknown as EventDraft).news;
            await tx.petStoryEvent.update({ where: { id: old.id }, data: { draft: json(proposal), newsSourceId: proposal.newsSourceId ?? old.newsSourceId, revision: { increment: 1 } } });
            eventId = old.id;
          }
        } else if (valid) {
          const created = await tx.petStoryEvent.create({ data: { accountId, petId, originRunId: runId, draft: json(proposal), newsSourceId: proposal.newsSourceId, consentRevision: ctx.environment.consentRevision,
            memoryEpoch: ctx.memoryEpoch, createdAt: now, expiresAt: new Date(now.getTime() + RESPONSE_WINDOW_MS) } });
          eventId = created.id;
        }
        if (eventId) {
          const target = eventId;
          if (evidence.length) await tx.petStoryEvidence.createMany({ data: evidence.map(m => ({ eventId: target, memoryId: m.id, revision: m.revision })), skipDuplicates: true });
          // Ongoing card narratives are additional inputs. Carry their chat
          // sources forwards even after the original turns leave recent history.
          const originalMemories = await tx.memoryEntry.findMany({ where: { id: { in: evidence.map(m => m.id) }, revision: 1, sourceEventId: { not: null } }, select: { sourceEventId: true } });
          const inputs = [...ctx.ongoingEvents.map(e => e.id), ...originalMemories.flatMap(m => m.sourceEventId ? [m.sourceEventId] : [])];
          const inherited = await tx.petStoryTurnEvidence.findMany({ where: { eventId: { in: inputs } }, select: { turnId: true } });
          const uncertain = await tx.petStoryEvent.aggregate({ where: { id: { in: inputs } }, _max: { chatEvidenceBefore: true } });
          const cutoff = uncertain._max.chatEvidenceBefore;
          if (cutoff) await tx.petStoryEvent.updateMany({ where: { id: target, OR: [{ chatEvidenceBefore: null }, { chatEvidenceBefore: { lt: cutoff } }] }, data: { chatEvidenceBefore: cutoff } });
          const turns = new Set([...ctx.history.map(turn => turn.id), ...inherited.map(link => link.turnId)]);
          if (turns.size) await tx.petStoryTurnEvidence.createMany({ data: [...turns].map(turnId => ({ eventId: target, turnId })), skipDuplicates: true });
        }
        await tx.petStoryDraftJob.update({ where: { runId }, data: { status: valid ? 'completed' : 'obsolete', updatedAt: now } });
      });
    } catch {
      await this.db.petStoryDraftJob.updateMany({ where: { runId, status: 'working' }, data: { status: 'failed' } });
    }
  }
  private async advance(id: string, accountId: string) {
    const work = await this.db.$transaction(async tx => {
      await this.companion.lock(tx, accountId);
      const row = await tx.petStoryEvent.findUniqueOrThrow({ where: { id } }), now = await databaseNow(tx);
      if (!active.includes(row.status)) return;
      if (!await petIsActive(tx, row.petId)) {
        await tx.petStoryEvent.update({ where: { id }, data: { status: 'closed', leaseUntil: null, leaseToken: null, revision: { increment: 1 } } });
        return;
      }
      if (!await petCanAct(tx, row.petId, now)) {
        const life = await tx.petLifetime.findUniqueOrThrow({ where: { petId: row.petId } });
        if (life.diedAt) await closeLifeEvents(tx, row.petId, life.diedAt);
        else await settleLifetime(tx, life, now);
        return;
      }
      if (row.status === 'open') {
        if (row.expiresAt <= now) await resolveStory(tx, row, (row.draft as unknown as EventDraft).autonomous, 'pet', null, 'agent', row.expiresAt);
        return;
      }
      if (row.leaseUntil && row.leaseUntil > now) return;
      const token = randomUUID();
      await tx.petStoryEvent.update({ where: { id }, data: { leaseToken: token, leaseUntil: new Date(now.getTime() + 45000) } });
      const profile = await tx.petProfile.findUnique({ where: { petId: row.petId } });
      const memory = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId } });
      const preference = await tx.environmentPreference.findUnique({ where: { accountId } });
      const consentRevision = preference?.consentRevision ?? 0;
      const currentEvidence = !row.chatEvidenceBefore && !(await invalidEventEvidence(tx, [row.id])).size && memory.memoryEpoch === row.memoryEpoch && row.consentRevision === consentRevision;
      return { row, token, profile, memory, consentRevision, allowInference: !row.leaseToken && currentEvidence };
    });
    if (!work) return;
    // A crashed attempt may already have reached the model. Finish conservatively without submitting it twice.
    let answer: Reaction = { reaction: '它听完主人的想法，在熟悉的角落安静地待了一会儿。', effect: 'none' }, source: LifeEventOutcome['source'] = 'rules';
    if (work.allowInference) try {
      answer = readFreeReaction(await this.author('reply', { card: eventCard(work.row), ownerResponse: work.row.responseText, profile: work.profile }), work.row.responseText!, work.row.draft as unknown as EventDraft);
      source = 'agent';
    } catch { /* The accepted choice still completes when the provider is unavailable. */ }
    await this.db.$transaction(async tx => {
      await this.companion.lock(tx, accountId);
      const row = await tx.petStoryEvent.findUniqueOrThrow({ where: { id } }), now = await databaseNow(tx);
      if (row.status !== 'responding' || row.leaseToken !== work.token) return;
      if (!await petIsActive(tx, row.petId)) {
        await tx.petStoryEvent.update({ where: { id }, data: { status: 'closed', leaseUntil: null, leaseToken: null, revision: { increment: 1 } } });
        return;
      }
      if (!await petCanAct(tx, row.petId, now)) {
        const life = await tx.petLifetime.findUniqueOrThrow({ where: { petId: row.petId } });
        if (life.diedAt) await closeLifeEvents(tx, row.petId, life.diedAt);
        else await settleLifetime(tx, life, now);
        return;
      }
      const memory = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId } });
      const pref = await tx.environmentPreference.findUnique({ where: { accountId } });
      const profile = await tx.petProfile.findUnique({ where: { petId: row.petId }, select: { revision: true } });
      if (memory.memoryEpoch !== work.memory.memoryEpoch || memory.memoryRevision !== work.memory.memoryRevision || (pref?.consentRevision ?? 0) !== work.consentRevision || (profile?.revision ?? 0) !== (work.profile?.revision ?? 0)) {
        answer = { effect: 'none', reaction: '主人留下了回应，这次没有改变它的状态。' };
        source = 'rules';
      }
      await resolveStory(tx, row, answer, 'owner', row.responseText, source, now);
    });
  }
  async tick() {
    const now = await databaseNow(this.db);
    await this.db.petStoryDraftJob.updateMany({ where: { status: 'working', updatedAt: { lt: new Date(now.getTime() - 60000) } }, data: { status: 'failed' } });
    const [due, drafts] = await Promise.all([
      this.db.petStoryEvent.findMany({ where: { OR: [{ status: 'open', expiresAt: { lte: now } }, { status: 'responding', OR: [{ leaseUntil: null },{ leaseUntil: { lte: now } }] }] }, orderBy: { expiresAt: 'asc' }, select: { id: true, accountId: true }, take: 12 }),
      this.db.petStoryDraftJob.findMany({ where: { status: 'queued' }, orderBy: { updatedAt: 'asc' }, take: 4 }),
    ]);
    await Promise.all([...due.map(e => this.advance(e.id, e.accountId)), ...drafts.map(j => this.draft(j.runId))]);
  }
}
