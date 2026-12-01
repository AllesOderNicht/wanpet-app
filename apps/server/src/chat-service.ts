import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, ChatTurn } from '@prisma/client';
import type { CatActivity, CatSurface, ChatEvents, ChatHistory, ChatStreamState, ChatTurnView, PetInvitation, PetMemories } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { GameService, Identity } from './service';
import { CatLifeService } from './cat-life-service';
import { Config } from './config';
import { databaseNow, Transaction } from './database';
import { ApiError } from './errors';
import { object } from './security';
import { AgentRunner, PET_ACTIVITIES } from './pet-agent';
import { MemoryBackend, StoredMemory } from './memory-gateway';
import { mayRemember } from './memory-policy';
import { CompanionService } from './companion-service';
import { retractEventEvidence } from './event-evidence';
import { ImportantMemoryService } from './important-memory';
import { GenerationWorkflow } from './generation-workflow';
import type { ContextCursor } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { digest } from './security';
import { randomInt } from 'node:crypto';
import { ImageService, explicitImageRequest, giftTopic } from './image-service';
import { ChatExpressions } from './chat-expressions';
import { conversationContext } from './chat-context';
import { chatTiming, type ChatTiming } from './chat-stream-timing';
import { ChatLiveHub } from './chat-live-hub';
import { assertPetAlive } from './pet-lifetime';
import { ChatTravel } from './chat-travel';

const active = ['queued', 'running'];
const json = (value: unknown) => value as Prisma.InputJsonValue;
export { chatText, resourceId } from './companion-input';
import { chatText, resourceId } from './companion-input';
const view = (turn: ChatTurn): ChatTurnView => ({ id: turn.id, origin: turn.origin as 'user' | 'pet', utteranceMode: turn.utteranceMode as ChatTurnView['utteranceMode'], userText: turn.userText, reply: turn.reply, status: turn.status as ChatTurnView['status'], createdAt: turn.createdAt.toISOString(), error: turn.error, invitation: turn.invitation as unknown as PetInvitation | null, memoryStatus: turn.memoryStatus as ChatTurnView['memoryStatus'] });
export class ChatService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  readonly live = new ChatLiveHub();
  private running = new Map<string, { attempt: number; abort: AbortController; done: Promise<void> }>();
  private ticking = false;
  private tickRequested = false;
  private stopped = false;
  private travel: ChatTravel;
  constructor(private game: GameService, private cats: CatLifeService, private config: Config, public agent: AgentRunner | undefined, public memory: MemoryBackend, public images: ImageService | undefined, private companion: CompanionService, private important: ImportantMemoryService, private generation: GenerationWorkflow, private expressions: ChatExpressions) { this.travel = new ChatTravel(game); }
  onModuleInit() { this.timer = setInterval(() => { void this.tick(); }, 1000); this.timer.unref(); }
  async onModuleDestroy() {
    this.stopped = true; clearInterval(this.timer);
    for (const run of this.running.values()) run.abort.abort();
    this.live.close();
    this.memory.close(); await Promise.allSettled([...this.running.values()].map(r => r.done));
  }
  private async room(identity: Identity, db: Transaction = this.game.db) {
    const player = await db.player.findUnique({ where: { accountId: identity.accountId }, include: { pets: { orderBy: { id: 'asc' } } } });
    const pet = player?.pets.find(p => p.id === player.activePetId) ?? (player?.pets.length === 1 ? player.pets[0] : undefined);
    if (!pet) throw new ApiError(409, 'PLAYER_NOT_INITIALIZED', 'Initialize your save first');
    return db.chatRoom.upsert({ where: { petId: pet.id }, create: { petId: pet.id }, update: {} });
  }
  private async owned(identity: Identity, id: string, db: Transaction = this.game.db) {
    const turn = await db.chatTurn.findFirst({ where: { id, hidden: false, room: { pet: { player: { accountId: identity.accountId } } } } });
    if (!turn) throw new ApiError(404, 'CHAT_NOT_FOUND', 'Conversation was not found');
    return turn;
  }
  async history(identity: Identity, before?: string): Promise<ChatHistory> {
    const room = await this.room(identity);
    return this.game.db.$transaction(async tx => {
      const cursor = before ? await this.owned(identity, resourceId(before), tx) : null;
      const turns = await tx.chatTurn.findMany({ where: { petId: room.petId, hidden: false, ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30 });
      const pictures = await this.images?.annotate(turns, tx);
      const presentation = await this.expressions.view(identity, room.petId, tx);
      return { petId: room.petId, turns: turns.map(t => ({ ...view(t), ...pictures?.get(t.id) })).reverse(), before: turns.length === 30 ? turns.at(-1)!.id : null, chatEnabled: !!this.config.chat, speechEnabled: !!this.config.speech, imageEnabled: this.images?.enabled ?? false, ...presentation };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async events(identity: Identity, id: string, after: number): Promise<ChatEvents> {
    if (!Number.isSafeInteger(after) || after < 0) throw new ApiError(400, 'INVALID_INPUT', 'Invalid event cursor');
    return this.game.db.$transaction(async tx => {
      const turn = await this.owned(identity, id, tx);
      const events = await tx.chatEvent.findMany({ where: { turnId: id, id: { gt: after } }, orderBy: { id: 'asc' }, take: 100 });
      const pictures = await this.images?.annotate([turn], tx);
      const { displayName, expression, expressionRevision } = await this.expressions.view(identity, turn.petId, tx);
      return { turn: { ...view(turn), ...pictures?.get(id) }, events: events.map(e => ({ id: e.id, type: e.type as ChatEvents['events'][number]['type'], data: e.data as Record<string, unknown> })), cursor: events.at(-1)?.id ?? after, displayName, expression, expressionRevision };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async streamState(identity: Identity, id: string): Promise<ChatStreamState> {
    return this.game.db.$transaction(async tx => {
      await this.game.validateSession(tx, identity);
      const turn = await this.owned(identity, id, tx);
      const event = await tx.chatEvent.findFirst({ where: { turnId: id }, orderBy: { id: 'desc' }, select: { id: true } });
      const pictures = await this.images?.annotate([turn], tx);
      const { pendingExpressionTurnId, ...presentation } = await this.expressions.view(identity, turn.petId, tx);
      const annotated = { ...view(turn), ...pictures?.get(id) };
      return { turn: annotated, attempt: turn.attempt, cursor: event?.id ?? 0, ...presentation,
        pending: { text: active.includes(turn.status), image: ['queued', 'submitted', 'saving'].includes(annotated.imageJob?.status ?? ''), expression: pendingExpressionTurnId === id } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 2000, timeout: 5000 });
  }
  private async reserve(tx: Transaction, identity: Identity) {
    const day = (await databaseNow(tx)).toISOString().slice(0, 10);
    const usage = await tx.chatUsage.upsert({ where: { accountId_day: { accountId: identity.accountId, day } }, create: { accountId: identity.accountId, day }, update: {} });
    if (usage.turns >= (this.config.chat?.dailyTurns ?? 100)) throw new ApiError(429, 'CHAT_DAILY_LIMIT', 'Daily chat limit reached');
    await tx.chatUsage.update({ where: { accountId_day: { accountId: identity.accountId, day } }, data: { turns: { increment: 1 } } });
  }
  async submit(identity: Identity, key: string, input: unknown) {
    const body = object(input, ['surface'], ['text', 'imageIds', 'imageIntent']);
    const imageIds = body.imageIds ?? [];
    if (!Array.isArray(imageIds) || imageIds.length > 4 || imageIds.some(id => typeof id !== 'string') || (body.imageIntent !== undefined && typeof body.imageIntent !== 'boolean')) throw new ApiError(400, 'INVALID_INPUT', 'Invalid image attachments');
    const text = imageIds.length && (body.text === '' || body.text === undefined) ? '看看这张图片。' : chatText(body.text);
    if (!['interior', 'courtyard'].includes(String(body.surface))) throw new ApiError(400, 'INVALID_INPUT', 'Invalid surface');
    if (!this.agent) throw new ApiError(503, 'CHAT_NOT_CONFIGURED', 'Chat is not configured');
    let created = false;
    const result = await this.game.mutate(identity, key, 'chat.send', { text, surface: body.surface, ...(imageIds.length ? { imageIds } : {}), ...(body.imageIntent ? { imageIntent: true } : {}) }, async tx => {
      const room = await this.room(identity, tx);
      await assertPetAlive(tx, room.petId);
      if (await tx.chatTurn.findFirst({ where: { petId: room.petId, status: { in: active } } })) throw new ApiError(409, 'CHAT_BUSY', 'Wait for the current reply');
      await this.reserve(tx, identity);
      await tx.petUtteranceJob.updateMany({ where: { run: { petId: room.petId }, status: { in: ['queued', 'generating'] } }, data: { status: 'cancelled', error: 'USER_MESSAGE', context: Prisma.DbNull, finishedAt: await databaseNow(tx) } });
      const cursor = await this.important.cursor(identity.accountId, tx);
      const turn = await tx.chatTurn.create({ data: { memoryRevision: cursor.memoryRevision, memoryEpoch: cursor.memoryEpoch, petId: room.petId, sessionId: identity.sessionId, epoch: room.epoch, userText: text, surface: String(body.surface), imageRoll: randomInt(100), imageIntent: body.imageIntent === true, createdAt: await databaseNow(tx) } });
      await this.travel.admit(tx, turn);
      if (imageIds.length) {
        if (!this.images) throw new ApiError(503, 'IMAGES_NOT_CONFIGURED', 'Images are not configured');
        await this.images.bind(tx, identity, turn.id, imageIds as string[]);
      }
      await this.expressions.decisions.enqueue(tx, identity, turn);
      created = true;
      return { status: 202, body: { id: turn.id } };
    });
    // Selection is independently durable and never awaits the chat reply or runs again on an idempotent replay.
    if (created) { void this.tick(); void this.expressions.decisions.tick(); }
    return result;
  }
  async control(identity: Identity, key: string, id: string, action: 'stop' | 'retry' | 'delete') {
    let controlledAttempt: number | undefined, hold: ReturnType<ChatLiveHub['hold']>;
    let result;
    try { result = await this.game.mutate(identity, key, 'chat.' + action, { id }, async tx => {
      const turn = await this.owned(identity, id, tx), room = await this.room(identity, tx);
      await tx.$queryRaw`SELECT \`petId\` FROM \`ChatRoom\` WHERE \`petId\`=${room.petId} FOR UPDATE`;
      controlledAttempt = turn.attempt;
      if (action === 'retry') {
        await assertPetAlive(tx, turn.petId);
        if (turn.origin !== 'user') throw new ApiError(409, 'CHAT_NOT_RETRYABLE', 'Only user replies may be retried');
        if (!this.agent) throw new ApiError(503, 'CHAT_NOT_CONFIGURED', 'Chat is not configured');
        if (turn.status !== 'failed') throw new ApiError(409, 'CHAT_NOT_RETRYABLE', 'Only failed replies may be retried');
        if (turn.epoch !== room.epoch) throw new ApiError(409, 'CHAT_CONTEXT_CHANGED', 'Send a new message after memory changes');
        if (await tx.chatTurn.findFirst({ where: { petId: turn.petId, status: { in: active } } })) throw new ApiError(409, 'CHAT_BUSY', 'Wait for the current reply');
        await this.reserve(tx, identity);
        await tx.petUtteranceJob.updateMany({ where: { run: { petId: turn.petId }, status: { in: ['queued', 'generating'] } }, data: { status: 'cancelled', error: 'USER_MESSAGE', context: Prisma.DbNull, finishedAt: await databaseNow(tx) } });
        await tx.chatTurn.update({ where: { id }, data: { status: 'queued', reply: '', error: null, sessionId: identity.sessionId, attempt: { increment: 1 } } });
      } else if (action === 'stop') {
        if (active.includes(turn.status)) {
          hold = this.live.hold(id, turn.attempt);
          const reply = hold?.text ?? turn.reply;
          await tx.chatTurn.update({ where: { id }, data: { status: 'cancelled', error: 'CHAT_CANCELLED', reply } });
          if (reply !== turn.reply) await tx.chatEvent.create({ data: { turnId: id, type: 'text', data: { text: reply } } });
        }
        await tx.imageJob.updateMany({ where: { turnId: id, status: { in: ['proposed', 'queued', 'submitted', 'saving'] } }, data: { status: 'cancelled', resultUrl: null } });
      } else {
        await this.images?.cancelContext(tx, room.petId, id);
        await tx.chatTurn.update({ where: { id }, data: { hidden: true, userText: '', reply: '', invitation: Prisma.DbNull, status: 'cancelled' } });
        await tx.chatRoom.updateMany({ where: { petId: turn.petId, latestUtteranceId: id }, data: { latestUtteranceId: null, utteranceRevision: { increment: 1 } } });
        await tx.chatEvent.deleteMany({ where: { turnId: id } });
        await tx.memoryTask.deleteMany({ where: { turnId: id } });
        await tx.longMemory.updateMany({ where: { petId: room.petId, sourceTurnId: id }, data: { sourceTurnId: null } });
        await this.changeContext(tx, room.petId, room.epoch);
      }
      return { status: 200, body: { id } };
    }); } catch (error) { hold?.rollback(); throw error; }
    // Idempotent replays never invalidate a later attempt that happens to share the turn UUID.
    hold?.commit();
    if (controlledAttempt !== undefined) {
      this.live.invalidate(id, controlledAttempt);
      const running = this.running.get(id); if (running?.attempt === controlledAttempt) running.abort.abort();
      if (action === 'delete') await this.abortObsolete();
    }
    if (action === 'retry') void this.tick();
    return result;
  }
  private async changeContext(tx: Transaction, petId: string, epoch: number) {
    await this.images?.cancelContext(tx, petId);
    await tx.chatRoom.update({ where: { petId }, data: { epoch: { increment: 1 }, needsReindex: true } });
    await tx.memoryGarbage.upsert({ where: { scope: `${petId}:${epoch}` }, create: { scope: `${petId}:${epoch}` }, update: {} });
    await tx.chatTurn.updateMany({ where: { petId, status: { in: active } }, data: { status: 'cancelled', reply: '', error: 'CHAT_CONTEXT_CHANGED' } });
  }
  private async abortObsolete() {
    for (const [id, run] of this.running) {
      const turn = await this.game.db.chatTurn.findUnique({ where: { id } });
      if (!turn || turn.status !== 'running' || turn.attempt !== run.attempt) { this.live.invalidate(id, run.attempt); run.abort.abort(); }
    }
  }
  async memories(identity: Identity): Promise<PetMemories> {
    const room = await this.room(identity), result = await this.important.list(identity, room.petId, '', true);
    return { items: result.items.map(m => ({ id: m.id, text: m.text, sourceTurnId: m.sourceTurnId, sourceEventId: m.sourceEventId, revision: m.revision, updatedAt: m.updatedAt, verification: m.verification })), status: 'ready' };
  }
  async manageMemory(identity: Identity, key: string, action: 'update' | 'delete' | 'clear', id?: string, text?: string, revision?: unknown): Promise<{ status: number; body: { changed: boolean } }> {
    if (action === 'clear' || !id) throw new ApiError(409, 'MEMORY_VIA_CHAT', 'Manage other important memories through chat');
    return this.game.mutate(identity, key, 'event-memory.' + action, { id, text: text ?? null, revision: revision ?? null }, async tx => {
      const room = await this.room(identity, tx);
      const entry = await tx.memoryEntry.findFirst({ where: { id, accountId: identity.accountId, petId: room.petId, status: 'active' } });
      if (!entry?.sourceEventId) throw new ApiError(409, 'MEMORY_VIA_CHAT', 'Manage other important memories through chat');
      if (revision !== entry.revision) throw new ApiError(409, 'REVISION_CONFLICT', 'Refresh the event memory');
      if (action === 'update' && (!text || !mayRemember(text, true))) throw new ApiError(400, 'MEMORY_NOT_ALLOWED', 'This content cannot be saved');
      const at = await databaseNow(tx);
      await tx.memoryEntry.update({ where: { id }, data: { text: action === 'delete' ? '' : text, status: action === 'delete' ? 'deleted' : 'active',
        sourceTurnId: null, revision: { increment: 1 }, updatedAt: at } });
      await retractEventEvidence(tx, identity.accountId, id, at);
      await tx.accountMemoryState.update({ where: { accountId: identity.accountId }, data: { memoryRevision: { increment: 1 }, ...(action === 'delete' && { memoryEpoch: { increment: 1 } }) } });
      return { status: 200, body: { changed: true } };
    });
  }
  private async guard(tx: Transaction, original: ChatTurn) {
    await assertPetAlive(tx, original.petId);
    await tx.$queryRaw`SELECT \`petId\` FROM \`ChatRoom\` WHERE \`petId\`=${original.petId} FOR UPDATE`;
    const current = await tx.chatTurn.findUniqueOrThrow({ where: { id: original.id }, include: { room: true } });
    if (!current.sessionId || current.origin !== 'user' || current.hidden || current.status !== 'running' || current.attempt !== original.attempt || current.room.epoch !== original.epoch) throw new Error('CHAT_CONTEXT_CHANGED');
    const session = await tx.session.findFirst({ where: { id: current.sessionId, OR: [{ expiresAt: null }, { expiresAt: { gt: await databaseNow(tx) } }] } });
    if (!session) throw new Error('CHAT_SESSION_EXPIRED');
    return current;
  }
  private async emit(original: ChatTurn, type: 'text' | 'status' | 'memory', data: Record<string, unknown>, update: Prisma.ChatTurnUpdateInput = {}, cursor?: ContextCursor, timing?: ChatTiming) {
    if (!original.sessionId) throw new Error('CHAT_SESSION_EXPIRED');
    const sessionId = original.sessionId;
    let committedCursor: number | undefined;
    await this.game.db.$transaction(async tx => {
      const owner = await tx.pet.findUniqueOrThrow({ where: { id: original.petId }, include: { player: true } });
      await this.companion.lock(tx, owner.player.accountId);
      if (cursor) await this.requireCursor({ accountId: owner.player.accountId, sessionId }, cursor, tx);
      const current = await this.guard(tx, original);
      if (type === 'text' && current.reply === data.text) return;
      await tx.chatTurn.update({ where: { id: original.id }, data: update });
      committedCursor = (await tx.chatEvent.create({ data: { turnId: original.id, type, data: json(data) } })).id;
    });
    if (type === 'text' && committedCursor !== undefined) timing?.('db_text_commit', { chars: typeof data.text === 'string' ? data.text.length : 0, cursor: committedCursor });
  }
  private async facts(identity: Identity, petId: string) {
    const companion = await this.companion.snapshot(identity, petId);
    const memory = await this.game.db.accountMemoryState.findUniqueOrThrow({ where: { accountId: identity.accountId } });
    const account = await this.game.db.account.findUniqueOrThrow({ where: { id: identity.accountId } });
    const presentation = await this.expressions.view(identity, petId);
    const nickname = presentation?.displayName ?? '';
    return { owner: { name: memory.preferredAddress ?? account.username }, pet: { id: petId, nickname, displayName: presentation?.displayName ?? null }, life: { ...companion.life, ...(companion.life.profile ? { profile: { ...companion.life.profile, nickname } } : {}), memories: [] }, environment: companion.environment, content: companion.content,
      chatExpressions: await this.expressions.catalog(identity, petId), travel: await this.travel.facts(identity, petId) };
  }
  private async tool(turn: ChatTurn, identity: Identity, name: string, args: unknown, cursor: ContextCursor, hasImages: boolean, callId = digest(JSON.stringify([name, args])).slice(0, 40)): Promise<any> {
    await this.game.db.$transaction(tx => this.guard(tx, turn));
    if (name === 'propose_trip' || name === 'confirm_trip') return this.travel.tool(identity, turn, name, args, callId);
    if (['generate_image', 'propose_image', 'gift_image'].includes(name)) {
      if (!this.images) throw new ApiError(503, 'IMAGE_GENERATION_NOT_CONFIGURED', 'Image generation is not configured');
      return this.game.db.$transaction(async tx => { await this.companion.lock(tx, identity.accountId); await this.requireCursor(identity, cursor, tx); await this.guard(tx, turn); return this.images!.fromTool(tx, turn, identity.accountId, name, args); });
    }
    if (name === 'get_pet_state') { object(args, []); return { ...await this.facts(identity, turn.petId), memories: await this.important.list(identity, turn.petId), cursor: await this.important.cursor(identity.accountId) }; }
    if (name === 'delete_chat_expression') {
      return this.expressions.remove(identity, turn.petId, turn.id, callId, args);
    }
    if (['search_memory', 'create_memory', 'update_memory', 'delete_memory', 'rename_pet', 'upsert_relation', 'propose_profile_change'].includes(name)) return this.important.call(identity, turn.petId, turn.id, callId, name, args, cursor, hasImages);
    if (name === 'request_content_generation') return this.generation.request(identity, turn.petId, turn.id, callId, args, cursor);
    if (name === 'get_generation_job') { const body = object(args, ['jobId']); return this.generation.get(identity, resourceId(body.jobId)); }
    if (name === 'invite_pet' || name === 'request_pet_decision') {
      const body = name === 'invite_pet' ? object(args, ['activity']) : object(args, ['intent']);
      if (name === 'invite_pet' && !PET_ACTIVITIES.includes(body.activity as CatActivity)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid activity');
      const intent = name === 'invite_pet' ? `The user asks to ${body.activity}.` : chatText(body.intent, 1000);
      const result = await this.companion.decide(identity.accountId, turn.petId, { key: `chat:${turn.id}:${callId}`, intent, turnId: turn.id, callId, cursor }, identity);
      await this.game.db.chatEvent.create({ data: { turnId: turn.id, type: 'tool', data: json({ name: 'request_pet_decision', result }) } });
      return { ...result, life: (await this.companion.snapshot(identity, turn.petId)).life };
    }
    throw new ApiError(400, 'TOOL_NOT_ALLOWED', 'Unknown pet tool');
  }
  private async run(turn: ChatTurn, identity: Identity, abort: AbortController) {
    const timeout = setTimeout(() => abort.abort(), 120000);
    const timing = chatTiming(turn.id, turn.attempt); timing('turn_start');
    let chars = 0, publisher: ReturnType<ChatLiveHub['begin']> | undefined, failureCursor: ContextCursor | undefined;
    try {
      const [saved, facts] = await Promise.all([
        this.important.list(identity, turn.petId), this.facts(identity, turn.petId),
      ]);
      let cursor = saved.cursor; failureCursor = cursor;
      timing('facts_ready');
      const memories = saved.items.slice(0, 8);
      await this.emit(turn, 'memory', { status: 'ready' }, { memoryStatus: 'ready', memoryRevision: cursor.memoryRevision, memoryEpoch: cursor.memoryEpoch });
      const conversation = await conversationContext(this.game.db, turn.petId, cursor.memoryEpoch);
      const history = conversation.turns;
      const pictures = await this.images?.context([turn, ...history], identity.accountId) ?? [];
      const petPortrait = pictures.length && this.images?.enabled && (turn.imageIntent || explicitImageRequest(turn.userText))
        ? await this.images.chatPortrait(turn.petId).catch(() => null) : null;
      const prompt = JSON.stringify({ history: history.map(t => {
        const invitation = t.invitation as unknown as PetInvitation | null;
        return { ...(t.origin === 'pet' ? { origin: 'pet', mode: t.utteranceMode } : { user: t.userText }), at: t.createdAt.toISOString(), assistant: t.reply, ...(invitation ? { invitation: { activity: invitation.activity, outcome: invitation.outcome, stage: invitation.stage } } : {}) };
      }), memories, relations: saved.relations, facts, contextCursor: cursor, user: turn.userText, turnId: turn.id,
        images: pictures.map(({ load: _load, ...picture }, index) => ({ ...picture, index: index + 1 })),
        imageCapabilities: { enabled: this.images?.enabled ?? false, explicitRequest: turn.imageIntent, giftEligible: !!this.images?.enabled && !pictures.some(p => p.turnId === turn.id && p.kind === 'upload') && turn.imageRoll < 5 && giftTopic(turn.userText) } });
      timing('context_ready', { bytes: Buffer.byteLength(prompt) });
      await this.game.db.$transaction(tx => this.guard(tx, turn));
      if (abort.signal.aborted) throw new Error('CHAT_CANCELLED');
      publisher = this.live.begin(turn.id, turn.attempt, abort.signal);
      timing('agent_run_start', { bytes: Buffer.byteLength(prompt) });
      await this.agent!.run({ prompt, images: pictures.map(p => p.load), petPortrait: petPortrait ?? undefined, signal: abort.signal, timing, live: publisher.publish, tool: async (name, args, callId) => { const result = await this.tool(turn, identity, name, args, cursor, pictures.length > 0, callId); if (result?.cursor) { cursor = result.cursor; failureCursor = cursor; } return result; }, text: async text => { await this.emit(turn, 'text', { text }, { reply: text }, cursor, timing); chars = text.length; }, progress: (tool, status) => this.emit(turn, 'status', { tool, status }) });
      const proposalText = await this.travel.presentation(identity, turn);
      if (proposalText) {
        publisher.publish(proposalText);
        await this.emit(turn, 'text', { text: proposalText }, { reply: proposalText }, cursor, timing);
        chars = proposalText.length;
      }
      await this.game.db.$transaction(async tx => {
        await this.companion.lock(tx, identity.accountId);
        await this.guard(tx, turn);
        await this.requireCursor(identity, cursor, tx);
        await tx.chatTurn.update({ where: { id: turn.id }, data: { status: 'completed', memoryStatus: 'ready', memoryRevision: cursor.memoryRevision, memoryEpoch: cursor.memoryEpoch } });
        await tx.chatEvent.create({ data: { turnId: turn.id, type: 'status', data: { status: 'completed' } } });
      });
      publisher.finish();
      timing('turn_complete', { chars });
    } catch {
      timing(abort.signal.aborted ? 'turn_aborted' : 'turn_failed', { chars });
      let hold: ReturnType<ChatLiveHub['hold']>;
      try {
        await this.game.db.$transaction(async tx => {
          await this.companion.lock(tx, identity.accountId);
          const current = await this.guard(tx, turn);
          if (failureCursor) await this.requireCursor(identity, failureCursor, tx);
          hold = this.live.hold(turn.id, turn.attempt);
          const reply = hold?.text ?? current.reply;
          await tx.chatTurn.update({ where: { id: turn.id }, data: { reply, status: 'failed', error: abort.signal.aborted ? 'CHAT_TIMEOUT' : 'CHAT_GENERATION_FAILED' } });
          if (reply !== current.reply) await tx.chatEvent.create({ data: { turnId: turn.id, type: 'text', data: { text: reply } } });
        });
        hold?.commit();
      } catch {
        hold?.rollback();
        // Stale/session-invalid contexts may fail closed, but must not save their live text.
        await this.game.db.chatTurn.updateMany({ where: { id: turn.id, attempt: turn.attempt, status: 'running' }, data: { status: 'failed', error: abort.signal.aborted ? 'CHAT_TIMEOUT' : 'CHAT_GENERATION_FAILED' } }).catch(() => {});
      }
    } finally { this.live.invalidate(turn.id, turn.attempt); clearTimeout(timeout); }
  }
  async tick() {
    if (this.stopped) return;
    if (this.ticking) { this.tickRequested = true; return; }
    this.ticking = true;
    this.tickRequested = false;
    try {
      // A process restart never replays a possibly executed tool automatically.
      await this.game.db.chatTurn.updateMany({ where: { status: { in: active }, updatedAt: { lt: new Date(Date.now() - 130000) }, id: { notIn: [...this.running.keys()] } }, data: { status: 'failed', error: 'CHAT_INTERRUPTED' } });
      if (this.agent && this.running.size < 4) {
        const pending = await this.game.db.chatTurn.findMany({ where: { status: 'queued', origin: 'user' }, orderBy: { createdAt: 'asc' }, take: 4 - this.running.size, include: { room: { include: { pet: { include: { player: true } } } } } });
        for (const turn of pending) {
          if (!turn.sessionId || this.running.has(turn.id)) continue;
          const claimed = await this.game.db.chatTurn.updateMany({ where: { id: turn.id, status: 'queued' }, data: { status: 'running' } });
          if (!claimed.count) continue;
          const abort = new AbortController();
          const done = this.run(turn, { accountId: turn.room.pet.player.accountId, sessionId: turn.sessionId }, abort).finally(() => {
            if (this.running.get(turn.id)?.abort === abort) this.running.delete(turn.id);
            void this.tick();
          });
          this.running.set(turn.id, { attempt: turn.attempt, abort, done });
        }
      }

    } catch { /* Readiness reports unavailable databases/migrations; the worker retries later. */ }
    finally {
      this.ticking = false;
      if (this.tickRequested && !this.stopped) queueMicrotask(() => { void this.tick(); });
    }
  }
  private async requireCursor(identity: Identity, cursor: ContextCursor, tx: Transaction = this.game.db) {
    const current = await this.important.cursor(identity.accountId, tx);
    if (current.memoryRevision !== cursor.memoryRevision || current.memoryEpoch !== cursor.memoryEpoch) throw new ApiError(409, 'CONTEXT_STALE', 'Important facts changed during this reply');
  }
}
