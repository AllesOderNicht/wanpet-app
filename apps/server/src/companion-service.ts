import { randomUUID } from 'node:crypto';
import { petWorldContext } from './pet-world';
import { applyLifetimeVitals, assertPetAlive, consumeLifetimeMeal, loadSettledLifetime, petCanAct, petIsActive, petIsAlive, projectLifetime } from './pet-lifetime';
import { invalidEventEvidence } from './event-evidence';
import { eventCard, eventMemoryTerms } from './life-event-rules';
import { Prisma, type PetState } from '@prisma/client';
import type { CatLifeView, CompanionSnapshot, ContentManifest, DecisionCandidate, DecisionResult, EnvironmentView, PetCareRequest, RenderReceiptRequest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { GameService, type Identity } from './service';
import { databaseNow, type Transaction } from './database';
import { ApiError } from './errors';
import { digest } from './security';
import { initialCat, migrateCat, catView, applyCare, activityUnavailable, type CatState } from './cat-life';
import { ACTIVITIES } from './pet-activities';
import { defaultPetProfile, profileContext } from './pet-profile';
import { EnvironmentService, environmentView, localTime } from './environment';
import { JevDecisions, LIFE_POLICY_HASH } from './jev';
import { beginAction, driftLife, finishAction, legacyLife } from './life-executor';
import { builtinManifest, referenceHash } from './content-registry';
import { readRelations } from './relations';
import { conversationContext, proactiveAllowed } from './chat-context';

const json = (value: unknown) => value as Prisma.InputJsonValue;
const traceWindow = 48 * 3600000;

function isRunning(intent: CatState['intent'], semanticKey: string, contentId: string) {
  return intent?.stage === 'active' && (intent.semanticKey === semanticKey || intent.contentVersionId === contentId);
}

function canStartAction(state: CatState, key: string, fullness?: number) {
  if (key === 'eat' && fullness !== undefined && fullness > 7500) return false;
  return !Object.hasOwn(ACTIVITIES, key) || !activityUnavailable(state, key as keyof typeof ACTIVITIES);
}

function onlyFinishedPreviousAction(before: PetState, after: PetState) {
  const previous = (before.state as unknown as CatState).intent;
  const current = (after.state as unknown as CatState).intent;
  // Natural completion alone keeps the execution ID and advances its active intent by one revision.
  return after.revision === before.revision + 1 && before.executionId !== null && after.executionId === before.executionId
    && previous?.id === before.executionId && previous.stage === 'active'
    && current?.id === before.executionId && current.stage === 'completed';
}

export class CompanionService {
  constructor(readonly game: GameService, readonly environment: EnvironmentService, readonly jev: JevDecisions, private utterancesEnabled = false, private eventsEnabled = true) {}
  async lock(tx: Transaction, accountId: string) { await tx.$queryRaw`SELECT id FROM "Account" WHERE id=${accountId}::uuid FOR UPDATE`; }
  async owned(tx: Transaction, accountId: string, petId: string) {
    const pet = await tx.pet.findFirst({ where: { id: petId, player: { accountId } }, include: { profile: true, life: true, player: true } });
    if (!pet) throw new ApiError(404, 'PET_NOT_FOUND', 'Pet was not found');
    return pet;
  }
  async ensure(tx: Transaction, accountId: string, petId: string, initialReferenceHash?: string) {
    const pet = await this.owned(tx, accountId, petId);
    if (!await petIsActive(tx, petId)) throw new ApiError(409, 'PET_NOT_ACTIVE', 'Pet is not the active companion');
    let row = await tx.petState.findUnique({ where: { petId } });
    if (!row) {
      const now = (await databaseNow(tx)).getTime();
      const state = legacyLife(pet.life ? migrateCat(pet.life.state, petId, now) : initialCat(petId, now), now);
      const appearance = await tx.appearanceVersion.create({ data: { petId, referenceHash: initialReferenceHash ?? referenceHash() } });
      row = await tx.petState.create({ data: { petId, accountId, state: json(state), revision: (pet.life?.revision ?? 0) + 1, appearanceVersionId: appearance.id } });
      for (const semanticKey of Object.keys(ACTIVITIES)) {
        const id = randomUUID(), manifest = builtinManifest(id, appearance.id, semanticKey);
        await tx.contentVersion.create({ data: { id, appearanceVersionId: appearance.id, semanticKey, kind: 'action', label: manifest.label, manifest: json(manifest), capabilities: { create: { petId, appearanceVersionId: appearance.id } } } });
      }
      await this.mirror(tx, row, state, now);
    }
    await tx.accountMemoryState.upsert({ where: { accountId }, create: { accountId }, update: {} });
    return row;
  }
  private async mirror(tx: Transaction, row: PetState, state: CatState, now: number) {
    await tx.petLife.upsert({ where: { petId: row.petId }, create: { petId: row.petId, revision: row.revision, state: json(state), updatedAt: new Date(now) }, update: { revision: row.revision, state: json(state), updatedAt: new Date(now) } });
  }
  async event(tx: Transaction, accountId: string, petId: string, eventKey: string, kind: string, text: string, now: number) {
    const pref = await tx.environmentPreference.findUnique({ where: { accountId } });
    const zone = pref?.timezone ?? 'UTC';
    await tx.lifeEvent.upsert({ where: { eventKey }, create: { accountId, petId, eventKey, kind, text, timezone: zone, localDate: localTime(now, zone).localDate, createdAt: new Date(now) }, update: {} });
  }
  async settle(tx: Transaction, row: PetState, at?: number): Promise<PetState> {
    const now = at ?? (await databaseNow(tx)).getTime();
    let state = row.state as unknown as CatState;
    const execution = row.executionId ? await tx.actionExecution.findUnique({ where: { id: row.executionId } }) : null;
    if (execution?.status === 'active' && execution.endsAt.getTime() <= now && await petIsAlive(tx, row.petId, execution.endsAt)) {
      state = finishAction(state, execution.endsAt.getTime());
      await tx.actionEffectLedger.create({ data: { executionId: execution.id, phase: 'completed', effect: { settledAt: new Date(now).toISOString() } } });
      await tx.actionExecution.update({ where: { id: execution.id }, data: { status: 'completed', completedAt: execution.endsAt } });
      const content = await tx.contentVersion.findUniqueOrThrow({ where: { id: execution.contentVersionId } });
      await this.event(tx, row.accountId, row.petId, `execution:${execution.id}:completed`, 'completed', `它${content.label}了一会儿。`, execution.endsAt.getTime());
      row = await tx.petState.update({ where: { petId: row.petId }, data: { revision: { increment: 1 }, state: json(state), updatedAt: new Date(now) } });
      await this.mirror(tx, row, state, now);
    }
    return row;
  }
  async snapshot(identity: Identity, petId: string): Promise<CompanionSnapshot> {
    await this.environment.snapshot(identity.accountId);
    return this.game.db.$transaction(async tx => {
      await this.lock(tx, identity.accountId); await this.game.validateSession(tx, identity);
      const row = await this.settle(tx, await this.ensure(tx, identity.accountId, petId));
      const pet = await this.owned(tx, identity.accountId, petId), now = (await databaseNow(tx)).getTime();
      const profile = pet.profile ? { petId, nickname: pet.nickname, speciesId: pet.speciesId, revision: pet.profile.revision, description: pet.profile.description, voice: pet.profile.voice as 'gentle', temperament: pet.profile.temperament as any, updatedAt: pet.profile.updatedAt.toISOString() } : defaultPetProfile(pet, (row.state as unknown as CatState).temperament, now);
      const state = driftLife(row.state as unknown as CatState, now);
      const lifetime = await projectLifetime(tx, petId, state, new Date(now));
      if (lifetime?.diedAt) state.intent = null;
      state.temperament = { ...profile.temperament };
      const life: CatLifeView = { ...catView(petId, row.revision, state, now), version: 3, mood: state.mood, profile };
      const execution = !lifetime?.diedAt && row.executionId ? await tx.actionExecution.findUnique({ where: { id: row.executionId } }) : null;
      const content = execution ? await tx.contentVersion.findUnique({ where: { id: execution.contentVersionId } }) : null;
      const pref = await tx.environmentPreference.findUnique({ where: { accountId: identity.accountId } });
      const cache = pref?.consent === 'granted' && pref.cityId ? await tx.cityWeather.findUnique({ where: { cityId: pref.cityId } }) : null;
      const safeEnvironment = environmentView(pref, cache, now);
      return { protocolVersion: 3, life, environment: { ...safeEnvironment, serverNow: new Date(now).toISOString() }, appearanceVersionId: row.appearanceVersionId, capabilityVersion: row.capabilityVersion,
        execution: execution && ['active', 'completed'].includes(execution.status) ? { id: execution.id, stateVersion: execution.stateVersion, status: execution.status as 'active', contentVersionId: execution.contentVersionId, endsAt: execution.endsAt.toISOString() } : null,
        content: content?.manifest as unknown as ContentManifest ?? null };
    });
  }
  async care(identity: Identity, petId: string, key: string, input: PetCareRequest) {
    return this.game.mutate(identity, key, 'companion.care', { petId, ...input }, async tx => {
      let row = await this.settle(tx, await this.ensure(tx, identity.accountId, petId));
      if (row.revision !== input.expectedRevision) throw new ApiError(409, 'REVISION_CONFLICT', 'Refresh pet state');
      const now = (await databaseNow(tx)).getTime();
      await assertPetAlive(tx, petId, new Date(now));
      const before = driftLife(row.state as unknown as CatState, now);
      const body = await projectLifetime(tx, petId, before, new Date(now));
      const state = applyCare(before, input);
      if (body && input.operation === 'feed') {
        await tx.petLifetime.update({ where: { petId }, data: { portions: { increment: 1 } } });
        await tx.petCareLedger.create({ data: { petId, at: new Date(now), source: 'stock_' + input.source, quantity: 1 } });
      }
      state.mood.label = (row.state as unknown as CatState).mood.label;
      const pet = await this.owned(tx, identity.accountId, petId);
      if (input.operation === 'feed' && input.source === 'inventory') {
        const used = await tx.inventory.updateMany({ where: { playerId: pet.playerId, itemId: 'test_food', quantity: { gte: 1 } }, data: { quantity: { decrement: 1 } } });
        if (!used.count) throw new ApiError(409, 'INSUFFICIENT_INVENTORY', 'No food remains');
        await tx.player.update({ where: { id: pet.playerId }, data: { revision: { increment: 1 } } });
      }
      row = await tx.petState.update({ where: { petId }, data: { revision: { increment: 1 }, state: json(state), updatedAt: new Date(now) } });
      await this.mirror(tx, row, state, now);
      return { status: 200, body: { life: { ...catView(petId, row.revision, state, now), version: 3 as const, mood: state.mood }, snapshot: await this.game.snapshotIn(tx, identity.accountId) } };
    });
  }
  private async prepare(tx: Transaction, accountId: string, petId: string, environment: EnvironmentView, source: { key: string; intent: string; turnId?: string; callId?: string; cursor?: { memoryRevision: number; memoryEpoch: number }; scheduleToken?: number }, identity?: Identity) {
    await this.lock(tx, accountId);
    if (identity) await this.game.validateSession(tx, identity);
    const requestHash = digest(JSON.stringify({ petId, intent: source.intent }));
    const replay = await tx.behaviorRun.findUnique({ where: { accountId_sourceKey: { accountId, sourceKey: source.key } } });
    if (replay) {
      if (replay.requestHash !== requestHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Decision key reused');
      return { replay: replay.result as unknown as DecisionResult ?? { runId: replay.id, status: 'deferred' as const, kind: null, reason: 'DECISION_IN_PROGRESS', revision: 0 } };
    }
    let row = await this.settle(tx, await this.ensure(tx, accountId, petId));
    const now = (await databaseNow(tx)).getTime();
    await assertPetAlive(tx, petId, new Date(now));
    if (source.scheduleToken !== undefined && (!row.enabled || row.scheduleToken !== source.scheduleToken || !row.scheduleLeaseUntil || row.scheduleLeaseUntil.getTime() <= now)) throw new ApiError(409, 'RUN_EXPIRED', 'Schedule lease changed');
    if (row.decisionUntil && row.decisionUntil.getTime() > now) return { replay: { runId: '', status: 'deferred' as const, kind: null, reason: 'PET_DECISION_BUSY', revision: row.revision } };
    if (source.turnId) {
      const minuteCalls = await tx.behaviorRun.count({ where: { petId, source: 'chat', startedAt: { gte: new Date(now - 60000) } } });
      const turnCalls = await tx.behaviorRun.count({ where: { petId, turnId: source.turnId } });
      if (minuteCalls >= 10 || turnCalls >= 3) return { replay: { runId: '', status: 'deferred' as const, kind: null, reason: 'CHAT_DECISION_LIMIT', revision: row.revision } };
      const turn = await tx.chatTurn.findFirst({ where: { id: source.turnId, petId, hidden: false, status: 'running' }, include: { room: true } });
      if (!turn || turn.epoch !== turn.room.epoch) throw new ApiError(409, 'CONTEXT_STALE', 'Chat context changed');
    }
    const memory = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId } });
    if (source.cursor && (memory.memoryRevision !== source.cursor.memoryRevision || memory.memoryEpoch !== source.cursor.memoryEpoch)) throw new ApiError(409, 'CONTEXT_STALE', 'Read the changed memories before deciding');
    const pref = await tx.environmentPreference.findUnique({ where: { accountId } });
    if ((pref?.revision ?? 0) !== environment.revision) throw new ApiError(409, 'CONTEXT_STALE', 'Environment changed');
    const pet = await this.owned(tx, accountId, petId), state = driftLife(row.state as unknown as CatState, now);
    const living = await projectLifetime(tx, petId, state, new Date(now));
    if (pet.profile) state.temperament = pet.profile.temperament as unknown as CatState['temperament'];
    const travel = await tx.trip.findFirst({ where: { petId, returnAt: { gt: new Date(now) } } });
    const candidates: Record<string, DecisionCandidate> = { c_hold: { kind: 'hold', description: 'Keep the current main activity and mood.' } };
    const eventCandidateRoll = this.jev.eventCandidateRoll();
    if (this.eventsEnabled && eventCandidateRoll < 20) candidates.c_event = { kind: 'event', description: 'Start a new original pet-life situation, or report real progress on an open story. Choose only if something worth asking the owner about arises.' };
    const storyRows = await tx.petStoryEvent.findMany({ where: { petId, memoryEpoch: memory.memoryEpoch, consentRevision: environment.consentRevision, status: 'open', expiresAt: { gt: new Date(now) } }, orderBy: { createdAt: 'desc' }, take: 100 });
    const invalidStories = await invalidEventEvidence(tx, storyRows.map(r => r.id));
    const ongoingEvents = storyRows.filter(row => !invalidStories.has(row.id)).map(row => {
      const card = eventCard(row);
      return { id: card.id, revision: card.revision, subject: card.subject, currentState: card.currentState, content: card.content };
    });
    const conversation = await conversationContext(tx, petId, memory.memoryEpoch);
    const pendingUtterance = await tx.petUtteranceJob.count({ where: { run: { petId }, status: { in: ['queued', 'generating'] } } });
    if ((source.scheduleToken !== undefined) && this.utterancesEnabled && !conversation.busy && proactiveAllowed(conversation.latestUserInputAt, now) && !pendingUtterance) {
      for (const [mode, description] of Object.entries({ question: 'Ask the owner one relevant, gentle question.', monologue: 'Share a short spontaneous remark with the owner.', thought: 'Express a private inner thought, rather than addressing the owner.' })) {
        candidates[`c_utterance_${mode}`] = { kind: 'utterance', mode: mode as 'question' | 'monologue' | 'thought', description: `${description} Preserve the current main activity and mood. A chat model will write the words from history and real life context.` };
      }
    }
    for (const mood of ['relaxed', 'curious', 'happy', 'sleepy', 'uneasy'] as const) if (mood !== state.mood.label) candidates[`c_mood_${mood}`] = { kind: 'mood', mood, description: `Only change mood to ${mood}; preserve the current activity and compatible pose.` };
    const capabilities = await tx.petCapability.findMany({ where: { petId, appearanceVersionId: row.appearanceVersionId, enabled: true, content: { status: 'ready' } }, include: { content: true }, orderBy: { content: { createdAt: 'desc' } }, take: 100 });
    if (!travel) for (const { content } of capabilities) {
      if (Object.keys(candidates).length >= (candidates.c_utterance_question ? 23 : 20) + (candidates.c_event ? 1 : 0)) break;
      const continuing = !!source.turnId && isRunning(state.intent, content.semanticKey, content.id);
      if (!source.turnId && state.intent?.stage === 'active' && state.intent.contentVersionId === content.id) continue;
      if (!continuing && !canStartAction(state, content.semanticKey, living?.fullnessUnits)) continue;
      candidates[`c_action_${Object.keys(candidates).length}`] = { kind: 'action', semanticKey: content.semanticKey, contentVersionId: content.id,
        description: continuing ? `Continue ${content.label} if it is still in progress.` : `${content.label}. Only change main action; preserve mood.` };
    }
    const topics = eventMemoryTerms(environment.weatherCode, [...ongoingEvents.map(e => e.subject), ...conversation.turns.slice(-2).map(t => t.userText), source.intent]);
    const [recentEntries, relevantEvents] = await Promise.all([
      tx.memoryEntry.findMany({ where: { accountId, status: 'active', OR: [{ scope: 'user' }, { petId }] }, orderBy: { updatedAt: 'desc' }, take: 8 }),
      topics.length ? tx.memoryEntry.findMany({ where: { accountId, petId, status: 'active', sourceEventId: { not: null }, OR: topics.map(term => ({ text: { contains: term } })) }, orderBy: { updatedAt: 'desc' }, take: 4 }) : [],
    ]);
    const entries = [...new Map([...relevantEvents, ...recentEntries].map(entry => [entry.id, entry])).values()];
    const relations = await readRelations(tx, accountId, petId);
    const profile = pet.profile ? { ...pet.profile, temperament: pet.profile.temperament } : null;
    const recentLife = await tx.lifeEvent.findMany({ where: { accountId, petId }, orderBy: { createdAt: 'desc' }, take: 8, select: { kind: true, text: true, createdAt: true } });
    const context = { world: await petWorldContext(tx, petId, environment, now), eventCandidateRoll, ongoingEvents, stateVersion: row.revision, profileRevision: pet.profile?.revision ?? 0, playerRevision: pet.player.revision, memoryRevision: memory.memoryRevision, memoryEpoch: memory.memoryEpoch, capabilityVersion: row.capabilityVersion, appearanceVersionId: row.appearanceVersionId, environment, current: state, profile: profile ? { nickname: pet.nickname, ...profileContext({ ...profile, petId, nickname: pet.nickname, speciesId: pet.speciesId, voice: profile.voice as 'gentle', temperament: profile.temperament as any, updatedAt: profile.updatedAt.toISOString() }) } : { nickname: pet.nickname }, preferredAddress: memory.preferredAddress,
      memories: entries.map(e => ({ id: e.id, revision: e.revision, text: e.text })), relations, history: conversation.history, chatEpoch: conversation.epoch, latestUserTurnId: conversation.latestUserTurnId, latestUserChangedAt: conversation.latestUserChangedAt,
      recentLife: recentLife.map(e => ({ ...e, createdAt: e.createdAt.toISOString() })), candidates, intent: source.intent, policy: { id: 'wanpet-time-weather', version: '1.2.0', sha256: LIFE_POLICY_HASH } };
    const run = await tx.behaviorRun.create({ data: { accountId, petId, source: source.scheduleToken !== undefined ? 'scheduled' : 'chat', sourceKey: source.key, turnId: source.turnId, requestHash, context: json(context), timezone: environment.timezone, localDate: environment.localDate, startedAt: new Date(now) } });
    row = await tx.petState.update({ where: { petId }, data: { decisionOwner: run.id, decisionUntil: new Date(now + 45000), fencingToken: { increment: 1 } } });
    return { row, run, context, candidates };
  }
  async decide(accountId: string, petId: string, source: Parameters<CompanionService['prepare']>[4], identity?: Identity): Promise<DecisionResult> {
    const environment = await this.environment.snapshot(accountId);
    const ready = await this.game.db.$transaction(tx => this.prepare(tx, accountId, petId, environment, source, identity), { maxWait: 20000, timeout: 10000 });
    if ('replay' in ready) return ready.replay!;
    const { row, run, context, candidates } = ready;
    // No inventory, pet or account lock is held during inference. The durable run consumes one request allowance.
    const answer = await this.jev.select(context, candidates, async request => { await this.game.db.behaviorRun.update({ where: { id: run.id }, data: { request: json(request) } }); });
    return this.game.db.$transaction(async tx => {
      await this.lock(tx, accountId);
      const at = await databaseNow(tx), now = at.getTime();
      let candidate = answer.choice ? candidates[answer.choice] : undefined;
      let sessionValid = true;
      if (identity) { try { await this.game.validateSession(tx, identity); } catch { sessionValid = false; } }
      const canAct = sessionValid && await petCanAct(tx, petId, at);
      const settlingAction = canAct && candidate?.kind === 'action';
      // A due life event can change mood and memory. Read their revisions after settlement.
      const body = settlingAction ? await loadSettledLifetime(tx, petId, at) : null;
      let current = await tx.petState.findUniqueOrThrow({ where: { petId } });
      if (settlingAction) current = await this.settle(tx, current, now);
      const memory = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId } });
      const pet = await this.owned(tx, accountId, petId), pref = await tx.environmentPreference.findUnique({ where: { accountId } });
      const turn = source.turnId ? await tx.chatTurn.findUnique({ where: { id: source.turnId }, include: { room: true } }) : null;
      const leaseValid = current.decisionOwner === run.id && current.fencingToken === row.fencingToken && !!current.decisionUntil && current.decisionUntil.getTime() > now;
      const contextValid = canAct && (source.scheduleToken === undefined || current.enabled && current.scheduleToken === source.scheduleToken)
        && current.appearanceVersionId === row.appearanceVersionId && current.capabilityVersion === row.capabilityVersion
        && (pet.profile?.revision ?? 0) === context.profileRevision && pet.player.revision === context.playerRevision
        && memory.memoryRevision === context.memoryRevision && memory.memoryEpoch === context.memoryEpoch && (pref?.revision ?? 0) === environment.revision
        && (!source.turnId || turn?.status === 'running' && !turn.hidden && turn.epoch === turn.room.epoch);
      const versionsValid = contextValid && (current.revision === row.revision
        || (!!source.turnId && candidate?.kind === 'action' && onlyFinishedPreviousAction(row, current)));
      if (source.turnId && leaseValid && versionsValid && candidate?.kind === 'action' && isRunning((current.state as unknown as CatState).intent, candidate.semanticKey, candidate.contentVersionId)) {
        candidate = candidates.c_hold;
      }
      let status: DecisionResult['status'] = !leaseValid || !versionsValid ? 'stale_rejected' : !candidate ? answer.error === 'UPSTREAM_UNKNOWN' ? 'unknown' : 'failed' : candidate.kind === 'hold' ? 'held' : 'applied';
      if (status === 'applied' && candidate?.kind === 'event') {
        await tx.petStoryDraftJob.create({ data: { runId: run.id, petId } });
      } else if (status === 'applied' && candidate?.kind === 'utterance') {
        const chat = await conversationContext(tx, petId, memory.memoryEpoch);
        const pending = await tx.petUtteranceJob.count({ where: { run: { petId }, status: { in: ['queued', 'generating'] } } });
        if (chat.busy || !proactiveAllowed(chat.latestUserInputAt, now) || pending || chat.epoch !== context.chatEpoch || chat.latestUserTurnId !== context.latestUserTurnId || chat.latestUserChangedAt !== context.latestUserChangedAt) status = 'stale_rejected';
        else await tx.petUtteranceJob.create({ data: { runId: run.id, mode: candidate.mode, context: json(context), createdAt: new Date(now) } });
      } else if (status === 'applied' && candidate?.kind === 'action') {
        const content = await tx.contentVersion.findFirst({ where: { id: candidate.contentVersionId, status: 'ready', appearanceVersionId: current.appearanceVersionId, capabilities: { some: { petId, enabled: true } } } });
        const old = current.executionId ? await tx.actionExecution.findUniqueOrThrow({ where: { id: current.executionId } }) : null;
        let state = current.state as unknown as CatState;
        if (old?.status === 'active') state = finishAction(state, now, true);
        applyLifetimeVitals(state, body);
        if (!content || !canStartAction(state, candidate.semanticKey, body?.fullnessUnits)
          || await tx.trip.findFirst({ where: { petId, returnAt: { gt: new Date(now) } } })) status = 'stale_rejected';
        else {
          if (old?.status === 'active') {
            await tx.actionEffectLedger.create({ data: { executionId: old.id, phase: 'interrupted', effect: { at: new Date(now).toISOString() } } });
            await tx.actionExecution.update({ where: { id: old.id }, data: { status: 'interrupted', completedAt: new Date(now) } });
          }
          const id = randomUUID(), manifest = content.manifest as unknown as ContentManifest;
          if (body && candidate.semanticKey === 'eat') await consumeLifetimeMeal(tx, petId, body, new Date(now));
          state = beginAction(state, manifest, id, now);
          const execution = await tx.actionExecution.create({ data: { id, petId, contentVersionId: content.id, runId: run.id, startedAt: new Date(now), endsAt: new Date(now + manifest.durationMs), stateVersion: current.revision + 1, effects: { create: { phase: 'active', effect: { food: candidate.semanticKey === 'eat' ? -1 : 0, water: candidate.semanticKey === 'drink' ? -1 : 0 } } } } });
          current = await tx.petState.update({ where: { petId }, data: { state: json(state), revision: { increment: 1 }, executionId: execution.id, updatedAt: new Date(now) } });
          await this.mirror(tx, current, state, now);
          await this.event(tx, accountId, petId, `run:${run.id}`, 'action', `它开始${content.label}。`, now);
        }
      } else if (status === 'applied' && candidate?.kind === 'mood') {
        const state = driftLife(current.state as unknown as CatState, now); state.mood.label = candidate.mood;
        current = await tx.petState.update({ where: { petId }, data: { state: json(state), revision: { increment: 1 }, updatedAt: new Date(now) } });
        await this.mirror(tx, current, state, now);
        const labels = { relaxed: '放松', curious: '好奇', happy: '开心', sleepy: '困倦', uneasy: '有些不安' };
        await this.event(tx, accountId, petId, `run:${run.id}`, 'mood', `它此刻${labels[candidate.mood]}。`, now);
      } else if (status === 'held') await this.event(tx, accountId, petId, `run:${run.id}`, 'hold', '它继续着原来的小日子。', now);
      const result: DecisionResult = { runId: run.id, status, kind: candidate?.kind ?? null, reason: status === 'stale_rejected' ? 'CONTEXT_STALE' : answer.error ?? (status === 'held' ? 'CONTINUE_CURRENT_STATE' : candidate?.kind === 'utterance' ? 'UTTERANCE_QUEUED' : candidate?.kind === 'event' ? 'EVENT_QUEUED' : 'COMMITTED'), revision: current.revision };
      await tx.behaviorRun.update({ where: { id: run.id }, data: { status, result: json(result), request: json(answer.request), response: answer.response === null ? Prisma.DbNull : json(answer.response), steps: json([{ kind: 'context', policyHash: LIFE_POLICY_HASH }, { kind: 'model', httpStatus: answer.httpStatus, latencyMs: answer.latencyMs, error: answer.error }, { kind: 'commit', before: row.revision, after: current.revision, executionId: current.executionId, leaseValid, versionsValid }]), finishedAt: new Date(now), traceExpiresAt: new Date(now + traceWindow) } });
      if (leaseValid) await tx.petState.update({ where: { petId }, data: { decisionOwner: null, decisionUntil: null } });
      if (source.scheduleToken !== undefined) {
        const minutes = !answer.error && (status === 'held' || status === 'applied') && typeof answer.nextCheckMinutes === 'number' && Number.isFinite(answer.nextCheckMinutes) ? Math.max(10, Math.min(30, answer.nextCheckMinutes)) : 20;
        await tx.petState.updateMany({ where: { petId, scheduleToken: source.scheduleToken }, data: { nextDecisionAt: new Date(now + minutes * 60000), scheduleLeaseUntil: null } });
      }
      return result;
    }, { maxWait: 20000, timeout: 10000 });
  }
  async journal(identity: Identity, petId: string) {
    await this.owned(this.game.db, identity.accountId, petId);
    const now = await databaseNow(this.game.db);
    const events = await this.game.db.lifeEvent.findMany({ where: { accountId: identity.accountId, petId, createdAt: { gte: new Date(now.getTime() - traceWindow) } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200 });
    return { items: events.map(e => ({ id: e.id, at: e.createdAt.toISOString(), timezone: e.timezone, localDate: e.localDate, text: e.text, kind: e.kind })) };
  }
  async receipt(identity: Identity, petId: string, key: string, input: RenderReceiptRequest) {
    return this.game.mutate(identity, key, 'companion.receipt', { petId, ...input }, async tx => {
      await this.owned(tx, identity.accountId, petId);
      const now = (await databaseNow(tx)).getTime();
      const execution = await tx.actionExecution.findFirst({ where: { id: input.executionId, petId, contentVersionId: input.contentVersionId, stateVersion: input.stateVersion } });
      const run = execution?.runId ? await tx.behaviorRun.findFirst({ where: { id: execution.runId, accountId: identity.accountId, traceExpiresAt: { gt: new Date(now) }, finishedAt: { gte: new Date(now - 1800000) } } }) : null;
      if (!run || !execution) return { status: 200, body: { accepted: false } };
      const scope = { runId: run.id, deviceSessionId: input.deviceSessionId, kind: input.kind };
      if (await tx.renderReceipt.findUnique({ where: { runId_deviceSessionId_kind: scope } })) return { status: 200, body: { accepted: true } };
      await tx.renderReceipt.create({ data: { ...scope, executionId: input.executionId, contentVersionId: input.contentVersionId, stateVersion: input.stateVersion, createdAt: new Date(now) } });
      await tx.behaviorRun.update({ where: { id: run.id }, data: { traceExpiresAt: new Date(now + traceWindow) } });
      return { status: 200, body: { accepted: true } };
    });
  }
}
