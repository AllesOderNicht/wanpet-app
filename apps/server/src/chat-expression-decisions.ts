import type { ChatExpressionDecision, ChatTurn } from '@prisma/client';
import type { CompanionService } from './companion-service';
import { databaseNow, type Transaction } from './database';
import { CHAT_EXPRESSION_BUILTINS } from './chat-face-contract';
import { ExpressionProviderError, type ExpressionSelector } from './chat-expression-provider';
import type { Identity } from './service';

type Context = Pick<ChatExpressionDecision, 'accountId' | 'sessionId' | 'petId' | 'turnId' | 'epoch' | 'appearanceVersionId'>;
const concurrency = 4;
const maxAttempts = 3;
const leaseMs = 30_000;

export async function validExpressionContext(tx: Transaction, job: Context, requireSameSession = true) {
  const now = await databaseNow(tx);
  const [pet, session, turn, state, memory] = await Promise.all([
    tx.pet.findFirst({ where: { id: job.petId, player: { accountId: job.accountId } }, include: { player: true } }),
    tx.session.findFirst({ where: { id: job.sessionId, accountId: job.accountId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
    tx.chatTurn.findFirst({ where: { id: job.turnId, petId: job.petId, hidden: false, epoch: job.epoch,
      ...(requireSameSession ? { sessionId: job.sessionId, origin: 'user', memorySuppressed: false } : {}), status: { not: 'cancelled' } }, include: { room: true } }),
    tx.petState.findUnique({ where: { petId: job.petId } }),
    tx.accountMemoryState.findUnique({ where: { accountId: job.accountId } }),
  ]);
  return !!pet && !!session && !!turn && turn.room.epoch === job.epoch &&
    state?.appearanceVersionId === job.appearanceVersionId && turn.memoryEpoch === memory?.memoryEpoch &&
    (!pet.player.activePetId || pet.player.activePetId === job.petId);
}

/** One durable decision per accepted user turn. Only the current turn may publish to the pet. */
export class ChatExpressionDecisions {
  private active = new Set<Promise<void>>();
  private scanning?: Promise<void>;
  private rescan = false;
  private stopped = false;

  constructor(private companion: CompanionService, private select: ExpressionSelector) {}
  private get db() { return this.companion.game.db; }

  async enqueue(tx: Transaction, identity: Identity, turn: ChatTurn) {
    const pet = await this.companion.ensure(tx, identity.accountId, turn.petId);
    const request = { accountId: identity.accountId, petId: turn.petId, sessionId: identity.sessionId, turnId: turn.id, epoch: turn.epoch, appearanceVersionId: pet.appearanceVersionId };
    await tx.chatExpressionDecision.create({ data: request });
    const previous = await tx.chatExpressionState.findUnique({ where: { petId: turn.petId } });
    const reset = previous?.appearanceVersionId !== pet.appearanceVersionId;
    await tx.chatExpressionState.upsert({ where: { petId: turn.petId }, create: request,
      update: { ...request, revision: { increment: 1 }, status: 'ready', error: null,
        ...(reset ? { expressionId: null, key: 'calm', label: CHAT_EXPRESSION_BUILTINS.calm } : {}) } });
  }

  async close() {
    this.stopped = true;
    await this.scanning;
    await Promise.allSettled(this.active);
  }

  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.scanning) { this.rescan = true; return this.scanning; }
    this.scanning = (async () => {
      do {
        this.rescan = false;
        await this.claimAvailable();
      } while (this.rescan && !this.stopped);
    })().catch(() => { /* The periodic scan recovers database failures and expired leases. */ })
      .finally(() => { this.scanning = undefined; if (this.rescan && !this.stopped) void this.tick(); });
    return this.scanning;
  }

  private async claimAvailable() {
    const capacity = concurrency - this.active.size;
    if (capacity <= 0) return;
    const now = await databaseNow(this.db);
    await this.db.chatExpressionDecision.updateMany({ where: { status: 'running', nextAt: { lte: now }, attempts: { gte: maxAttempts } },
      data: { status: 'failed', error: 'EXPRESSION_SELECTION_INTERRUPTED' } });
    const due = await this.db.chatExpressionDecision.findMany({
      where: { status: { in: ['queued', 'running'] }, attempts: { lt: maxAttempts }, nextAt: { lte: now } },
      orderBy: [{ nextAt: 'asc' }, { createdAt: 'asc' }, { turnId: 'asc' }], take: capacity,
    });
    for (const job of due) {
      if (this.stopped) break;
      const attempt = job.attempts + 1;
      const claimed = await this.db.chatExpressionDecision.updateMany({ where: { turnId: job.turnId, status: job.status, attempts: job.attempts, nextAt: { lte: now } },
        data: { status: 'running', attempts: attempt, nextAt: new Date(now.getTime() + leaseMs) } });
      if (!claimed.count) continue;
      const work = this.decide(job, attempt).catch(() => { /* An unfinished claim is recoverable. */ });
      this.active.add(work);
      void work.finally(() => { this.active.delete(work); void this.tick(); });
    }
  }

  private async inputs(job: ChatExpressionDecision) {
    const [turn, earlierFaces] = await Promise.all([
      this.db.chatTurn.findUniqueOrThrow({ where: { id: job.turnId } }),
      this.db.chatExpression.findMany({ where: { petId: job.petId, accountId: job.accountId, appearanceVersionId: job.appearanceVersionId, status: 'ready', deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);
    const [earlier, media] = await Promise.all([
      this.db.chatTurn.findMany({ where: { petId: job.petId, origin: 'user', epoch: job.epoch, memoryEpoch: turn.memoryEpoch, memorySuppressed: false, hidden: false, status: 'completed',
        OR: [{ createdAt: { lt: turn.createdAt } }, { createdAt: turn.createdAt, id: { lt: turn.id } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 9 }),
      this.db.mediaAsset.findMany({ where: { id: { in: earlierFaces.flatMap(r => (r.frameIds as string[])) }, accountId: job.accountId, kind: 'chat', turnId: null, deletedAt: null }, select: { id: true } }),
    ]);
    const availableIds = new Set(media.map(m => m.id));
    const custom = new Map<string, (typeof earlierFaces)[number]>(earlierFaces.filter(r => new Set((r.frameIds as string[])).size === 4 && (r.frameIds as string[]).length === 4 && (r.frameIds as string[]).every(id => availableIds.has(id)))
      .map((face, index) => [`custom_${index + 1}`, face] as const));
    const candidates: Record<string, string> = { ...CHAT_EXPRESSION_BUILTINS, ...Object.fromEntries([...custom].map(([id, face]) => [id, face.label])) };
    const history = [...earlier.reverse().map(t => ({ user: t.userText, assistant: t.reply })), { user: turn.userText, assistant: '' }];
    return { candidates, history, custom };
  }

  private async decide(job: ChatExpressionDecision, attempt: number) {
    const claim = { turnId: job.turnId, attempts: attempt, status: 'running' };
    try {
      if (!await validExpressionContext(this.db, job)) {
        await this.db.chatExpressionDecision.updateMany({ where: claim, data: { status: 'obsolete', error: 'EXPRESSION_CONTEXT_CHANGED' } });
        return;
      }
      const { candidates, history, custom } = await this.inputs(job);
      const choice = await this.select(history, candidates);
      if (!choice || !Object.hasOwn(candidates, choice)) {
        await this.db.chatExpressionDecision.updateMany({ where: claim, data: { status: 'failed', error: 'EXPRESSION_SELECTION_UNAVAILABLE' } });
        return;
      }
      const selected = custom.get(choice);
      await this.db.$transaction(async tx => {
        await this.companion.lock(tx, job.accountId);
        if (!await validExpressionContext(tx, job)) {
          await tx.chatExpressionDecision.updateMany({ where: claim, data: { status: 'obsolete', error: 'EXPRESSION_CONTEXT_CHANGED' } });
          return;
        }
        const state = await tx.chatExpressionState.findUnique({ where: { petId: job.petId } });
        const faceKey = selected?.key ?? choice;
        if (state?.turnId !== job.turnId) {
          await tx.chatExpressionDecision.updateMany({ where: claim, data: { status: 'superseded', choice: faceKey, error: null } });
          return;
        }
        if (selected) {
          const asset = await tx.chatExpression.findFirst({ where: { id: selected.id, accountId: job.accountId, petId: job.petId, appearanceVersionId: job.appearanceVersionId, deletedAt: null, status: 'ready' } });
          const frames = asset && (asset.frameIds as string[]).length === 4 ? await tx.mediaAsset.count({ where: { id: { in: (asset.frameIds as string[]) }, accountId: job.accountId, kind: 'chat', turnId: null, deletedAt: null } }) : 0;
          if (frames !== 4) {
            await tx.chatExpressionDecision.updateMany({ where: claim, data: { status: 'failed', error: 'EXPRESSION_UNAVAILABLE' } });
            return;
          }
        }
        const completed = await tx.chatExpressionDecision.updateMany({ where: claim, data: { status: 'ready', choice: faceKey, error: null } });
        if (completed.count) await tx.chatExpressionState.update({ where: { petId: job.petId },
          data: { key: faceKey, label: candidates[choice]!, expressionId: selected?.id ?? null, revision: { increment: 1 } } });
      });
    } catch (error) {
      const provider = error instanceof ExpressionProviderError ? error : undefined;
      const retry = attempt < maxAttempts && (provider?.retryable ?? true);
      const code = provider?.httpStatus ? `${provider.code}_${provider.httpStatus}` : provider?.code ?? 'EXPRESSION_SELECTION_FAILED';
      const now = await databaseNow(this.db);
      await this.db.chatExpressionDecision.updateMany({ where: claim, data: { status: retry ? 'queued' : 'failed', error: code, nextAt: new Date(now.getTime() + attempt * 1000) } });
    }
  }
}
