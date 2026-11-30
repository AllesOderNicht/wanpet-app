import { randomUUID } from 'node:crypto';
import { Prisma, type PetUtteranceJob } from '@prisma/client';
import type { LatestUtterance, UtteranceMode } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { CompanionService } from './companion-service';
import { conversationContext, proactiveAllowed } from './chat-context';
import { databaseNow, type Transaction } from './database';
import type { AgentRunner } from './pet-agent';
import type { Config } from './config';
import type { Identity } from './service';
import { petCanAct } from './pet-lifetime';
import { ApiError } from './errors';

const json = (value: unknown) => value as Prisma.InputJsonValue;
const modes = ['question', 'monologue', 'thought'];
export function utteranceText(value: string) {
  const text = value.trim();
  return text && Array.from(text).length <= 60 && !/[\u0000-\u0008\u000b-\u001f\u007f]|```/.test(text) ? text : null;
}
type Context = { stateVersion: number; profileRevision: number; playerRevision: number; memoryRevision: number; memoryEpoch: number;
  appearanceVersionId: string; capabilityVersion: number; environment: { revision: number }; chatEpoch: number; latestUserTurnId: string | null; latestUserChangedAt: string | null };
type Job = PetUtteranceJob & { run: { accountId: string; petId: string } };

export class UtteranceService {
  private owner = randomUUID();
  private ticking = false;
  private stopped = false;
  private running = new Map<string, { abort: AbortController; done: Promise<void> }>();
  constructor(private companion: CompanionService, private config: Config, public agent?: AgentRunner) {}
  private get db() { return this.companion.game.db; }
  private async latestIn(tx: Transaction, petId: string): Promise<LatestUtterance> {
    const room = await tx.chatRoom.findUnique({ where: { petId }, include: { latestUtterance: true } });
    const turn = room?.latestUtterance;
    return { petId, revision: room?.utteranceRevision ?? 0, utterance: turn && turn.origin === 'pet' && !turn.hidden && !turn.handledAt ? {
      id: turn.id, mode: turn.utteranceMode as UtteranceMode, text: turn.reply, createdAt: turn.createdAt.toISOString(),
    } : null };
  }
  async latest(identity: Identity, petId: string) {
    return this.db.$transaction(async tx => { await this.companion.owned(tx, identity.accountId, petId); return this.latestIn(tx, petId); });
  }
  async acknowledge(identity: Identity, petId: string, id: string, key: string) {
    return this.companion.game.mutate(identity, key, 'utterance.acknowledge', { petId, id }, async tx => {
      await this.companion.owned(tx, identity.accountId, petId);
      const turn = await tx.chatTurn.findFirst({ where: { id, petId, origin: 'pet' } });
      if (!turn) throw new ApiError(404, 'CHAT_NOT_FOUND', 'Conversation was not found');
      await tx.chatTurn.updateMany({ where: { id, handledAt: null }, data: { handledAt: await databaseNow(tx) } });
      // A late acknowledgement must never hide a newer expression.
      await tx.chatRoom.updateMany({ where: { petId, latestUtteranceId: id }, data: { latestUtteranceId: null, utteranceRevision: { increment: 1 } } });
      return { status: 200, body: await this.latestIn(tx, petId) };
    });
  }
  private async valid(tx: Transaction, job: Job) {
    if (!job.context || !modes.includes(job.mode) || !await petCanAct(tx, job.run.petId)) return false;
    const context = job.context as unknown as Context;
    const [state, memory, pet, pref, chat] = await Promise.all([
      tx.petState.findUnique({ where: { petId: job.run.petId } }),
      tx.accountMemoryState.findUnique({ where: { accountId: job.run.accountId } }),
      this.companion.owned(tx, job.run.accountId, job.run.petId),
      tx.environmentPreference.findUnique({ where: { accountId: job.run.accountId } }),
      conversationContext(tx, job.run.petId, context.memoryEpoch),
    ]);
    const now = await databaseNow(tx);
    return proactiveAllowed(chat.latestUserInputAt, now.getTime()) && !!state?.enabled && state.revision === context.stateVersion && state.appearanceVersionId === context.appearanceVersionId && state.capabilityVersion === context.capabilityVersion
      && (pet.profile?.revision ?? 0) === context.profileRevision && pet.player.revision === context.playerRevision
      && memory?.memoryRevision === context.memoryRevision && memory.memoryEpoch === context.memoryEpoch
      && (pref?.revision ?? 0) === context.environment.revision && !chat.busy && chat.epoch === context.chatEpoch && chat.latestUserTurnId === context.latestUserTurnId && chat.latestUserChangedAt === context.latestUserChangedAt;
  }
  private async claim(id: string): Promise<Job | null> {
    const initial = await this.db.petUtteranceJob.findUniqueOrThrow({ where: { runId: id }, include: { run: true } });
    return this.db.$transaction(async tx => {
      await this.companion.lock(tx, initial.run.accountId);
      const job = await tx.petUtteranceJob.findUniqueOrThrow({ where: { runId: id }, include: { run: true } });
      if (job.status !== 'queued') return null;
      const now = await databaseNow(tx);
      if (now.getTime() - job.createdAt.getTime() >= 120000) {
        await tx.petUtteranceJob.update({ where: { runId: id }, data: { status: 'cancelled', error: 'UTTERANCE_EXPIRED', context: Prisma.DbNull, finishedAt: now } });
        return null;
      }
      if (!await this.valid(tx, job)) {
        await tx.petUtteranceJob.update({ where: { runId: id }, data: { status: 'cancelled', error: 'CONTEXT_STALE', context: Prisma.DbNull, finishedAt: now } });
        return null;
      }
      // Once claimed, a request may have been sent. Recovery never regenerates it.
      return tx.petUtteranceJob.update({ where: { runId: id }, data: { status: 'generating', startedAt: now, leaseOwner: this.owner, leaseUntil: new Date(now.getTime() + 150000) }, include: { run: true } });
    });
  }
  private async generate(job: Job, abort: AbortController) {
    const timeout = setTimeout(() => abort.abort(), 120000), started = performance.now();
    let text = '', usage: unknown = null;
    try {
      const name = await this.db.memoryEntry.findFirst({ where: { accountId: job.run.accountId, petId: job.run.petId, status: 'active', canonicalKey: 'pet.display_name' } });
      await this.agent!.run({ purpose: 'utterance', signal: abort.signal,
        prompt: JSON.stringify({ mode: job.mode, displayName: name?.text ?? null, context: job.context }),
        tool: async () => { throw new Error('TOOL_NOT_ALLOWED'); }, text: async value => { text = value; }, usage: value => { usage = value; } });
      const content = utteranceText(text);
      if (!content) throw new Error('INVALID_UTTERANCE');
      await this.db.$transaction(async tx => {
        await this.companion.lock(tx, job.run.accountId);
        const current = await tx.petUtteranceJob.findUniqueOrThrow({ where: { runId: job.runId }, include: { run: true } }), now = await databaseNow(tx);
        if (current.status !== 'generating' || current.leaseOwner !== this.owner) return;
        if (abort.signal.aborted || !current.leaseUntil || current.leaseUntil <= now || !await this.valid(tx, current)) {
          await tx.petUtteranceJob.update({ where: { runId: job.runId }, data: { status: 'cancelled', error: 'CONTEXT_STALE', context: Prisma.DbNull, finishedAt: now, usage: json({ tokens: usage, model: this.config.chat?.model, latencyMs: Math.round(performance.now() - started) }) } });
          return;
        }
        const context = current.context as unknown as Context;
        await tx.chatRoom.upsert({ where: { petId: job.run.petId }, create: { petId: job.run.petId }, update: {} });
        const turn = await tx.chatTurn.create({ data: { petId: job.run.petId, sessionId: null, origin: 'pet', utteranceMode: job.mode, utteranceRunId: job.runId,
          epoch: context.chatEpoch, memoryEpoch: context.memoryEpoch, memoryRevision: context.memoryRevision, userText: '', reply: content, status: 'completed', createdAt: now } });
        await tx.chatRoom.update({ where: { petId: job.run.petId }, data: { latestUtteranceId: turn.id, utteranceRevision: { increment: 1 } } });
        await tx.petUtteranceJob.update({ where: { runId: job.runId }, data: { status: 'completed', context: Prisma.DbNull, finishedAt: now,
          usage: json({ tokens: usage, model: this.config.chat?.model, latencyMs: Math.round(performance.now() - started) }) } });
      });
    } catch (error) {
      await this.db.petUtteranceJob.updateMany({ where: { runId: job.runId, status: 'generating', leaseOwner: this.owner }, data: {
        status: error instanceof Error && error.message === 'INVALID_UTTERANCE' ? 'failed' : 'unknown', error: error instanceof Error && error.message === 'INVALID_UTTERANCE' ? 'INVALID_UTTERANCE' : 'GENERATION_UNKNOWN',
        context: Prisma.DbNull, finishedAt: await databaseNow(this.db), usage: json({ tokens: usage, model: this.config.chat?.model, latencyMs: Math.round(performance.now() - started) }),
      } });
    } finally {
      clearTimeout(timeout);
      await this.db.petUtteranceJob.updateMany({ where: { runId: job.runId, leaseOwner: this.owner }, data: { usage: json({ tokens: usage, model: this.config.chat?.model, latencyMs: Math.round(performance.now() - started) }) } });
    }
  }
  async tick() {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      const now = await databaseNow(this.db);
      await this.db.petUtteranceJob.updateMany({ where: { status: 'generating', leaseUntil: { lte: now } }, data: { status: 'unknown', error: 'WORKER_INTERRUPTED', context: Prisma.DbNull, finishedAt: now } });
      await this.db.petUtteranceJob.updateMany({ where: { status: 'queued', createdAt: { lte: new Date(now.getTime() - 120000) } }, data: { status: 'cancelled', error: 'UTTERANCE_EXPIRED', context: Prisma.DbNull, finishedAt: now } });
      if (!this.agent) return;
      const queued = await this.db.petUtteranceJob.findMany({ where: { status: 'queued' }, orderBy: { createdAt: 'asc' }, take: Math.max(0, 4 - this.running.size) });
      for (const candidate of queued) {
        const job = await this.claim(candidate.runId);
        if (!job) continue;
        const abort = new AbortController(), done = this.generate(job, abort).catch(() => {}).finally(() => this.running.delete(job.runId));
        this.running.set(job.runId, { abort, done });
      }
    } finally { this.ticking = false; }
  }
  async close() { this.stopped = true; for (const run of this.running.values()) run.abort.abort(); await Promise.allSettled([...this.running.values()].map(run => run.done)); }
  async onModuleDestroy() { await this.close(); }
}
