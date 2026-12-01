import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { type ChatExpression, Prisma } from '@prisma/client';
import type { ChatExpressionView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CompanionService } from './companion-service';
import type { Config } from './config';
import { databaseNow, type Transaction } from './database';
import { ImageService } from './image-service';
import type { ImageProvider } from './seedream';
import type { Identity } from './service';
import { petCanAct } from './pet-lifetime';
import { ApiError } from './errors';
import { digest, object } from './security';
import { resourceId } from './companion-input';
import { createExpressionSelector, type ExpressionSelector } from './chat-expression-provider';
export type { ExpressionSelector } from './chat-expression-provider';
import { PROJECT_ROOT } from './paths';
import { ChatExpressionDecisions, validExpressionContext } from './chat-expression-decisions';
import { prepareExpressionFrames, validateFaceTemplate } from './chat-expression-assets';

import { CHAT_EXPRESSION_BUILTINS, isBuiltin } from './chat-face-contract';
export { CHAT_EXPRESSION_BUILTINS } from './chat-face-contract';
const json = (value: unknown) => value as Prisma.InputJsonValue;
const calm = (): ChatExpressionView => ({ id: 'calm', key: 'calm', label: CHAT_EXPRESSION_BUILTINS.calm, frames: [], frameDurationsMs: [] });
export function explicitExpressionDeletion(user: string) {
  if (/(?:不要|不用|别|不想|不能|不可以|不希望|无需|不必).{0,12}(?:删|移除|去掉)|不.{0,3}(?:删除|删掉|移除|去掉)|\b(?:don't|do not|never|must not|should not|no need to)\b.{0,20}(?:delete|remove)/i.test(user)) return false;
  return /(?:删除|删掉|移除|去掉|delete|remove)/i.test(user) && /(?:表情|expression|face)/i.test(user);
}

export class ChatExpressions implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  private stopped = false;
  private work = new Map<string, Promise<void>>();
  public provider?: ImageProvider;
  public selector: ExpressionSelector;
  readonly decisions: ChatExpressionDecisions;
  constructor(private companion: CompanionService, config: Config, private images: ImageService) {
    this.selector = createExpressionSelector(config.jev);
    this.decisions = new ChatExpressionDecisions(companion, (history, candidates) => this.selector(history, candidates));
  }
  private get db() { return this.companion.game.db; }
  onModuleInit() { this.timer = setInterval(() => { void this.tick(); }, 1000); this.timer.unref(); }
  async onModuleDestroy() { this.stopped = true; clearInterval(this.timer); await this.decisions.close(); await Promise.allSettled(this.work.values()); }

  private async validJob(tx: Transaction, job: ChatExpression) {
    if (!await petCanAct(tx, job.petId)) return false;
    return !job.deletedAt && validExpressionContext(tx, { ...job, turnId: job.createdByTurnId }, false);
  }
  async view(identity: Identity, petId: string, db: Transaction = this.db) {
    await this.companion.game.validateSession(db, identity);
    await this.companion.owned(db, identity.accountId, petId);
    const [name, state] = await Promise.all([
      db.memoryEntry.findFirst({ where: { accountId: identity.accountId, petId, scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', status: 'active' }, orderBy: { updatedAt: 'desc' } }),
      db.chatExpressionState.findFirst({ where: { petId, accountId: identity.accountId } }),
    ]);
    let expression = calm();
    const appearance = state ? await db.petState.findUnique({ where: { petId } }) : null;
    let pendingExpressionTurnId: string | null = null;
    const staleAppearance = !!state && appearance?.appearanceVersionId !== state.appearanceVersionId;
    if (state && !staleAppearance) {
      const [decision, legacyAsset] = await Promise.all([
        db.chatExpressionDecision.findUnique({ where: { turnId: state.turnId }, select: { status: true } }),
        state.expressionId ? db.chatExpression.findFirst({ where: { id: state.expressionId, petId, accountId: identity.accountId, deletedAt: null }, select: { status: true } }) : null,
      ]);
      if (['queued', 'running'].includes(decision?.status ?? '') || ['queued', 'submitted', 'saving', 'processing'].includes(legacyAsset?.status ?? '')) {
        const turn = await db.chatTurn.findFirst({ where: { id: state.turnId, petId, hidden: false, status: { not: 'cancelled' }, room: { epoch: state.epoch } }, select: { id: true } });
        pendingExpressionTurnId = turn?.id ?? null;
      }
      const key = state.key;
      const builtin = isBuiltin(key);
      if (builtin) expression = { id: key, key, label: CHAT_EXPRESSION_BUILTINS[key], frames: [], frameDurationsMs: [] };
      const lookups: Prisma.ChatExpressionWhereInput[] = [
        ...(state.expressionId ? [{ id: state.expressionId }] : []),
        ...(!builtin ? [{ key: state.key }] : []),
      ];
      for (const lookup of lookups) {
        const asset = await db.chatExpression.findFirst({ where: { ...lookup, petId, accountId: identity.accountId, appearanceVersionId: state.appearanceVersionId, status: 'ready', deletedAt: null }, orderBy: { createdAt: 'desc' } });
        if (asset) {
          const frames = await db.mediaAsset.findMany({ where: { id: { in: (asset.frameIds as string[]) }, accountId: identity.accountId, deletedAt: null, kind: 'chat', turnId: null } });
          if (frames.length === (asset.frameIds as string[]).length && frames.length === 4) {
            expression = { id: asset.id, key: asset.key, label: asset.label,
              frames: (asset.frameIds as string[]).map(id => { const f = frames.find(frame => frame.id === id)!; return { id, width: f.width, height: f.height, kind: 'chat' }; }), frameDurationsMs: asset.frameDurationsMs as number[] };
            break;
          }
        }
      }
    }
    // An appearance change invalidates the previous face even before the next user turn.
    const expressionRevision = (state?.revision ?? 0) * 2 + Number(staleAppearance);
    return { displayName: name?.text.trim() || null, expression, expressionRevision, pendingExpressionTurnId };
  }
  async catalog(identity: Identity, petId: string) {
    const rows = await this.db.chatExpression.findMany({ where: { accountId: identity.accountId, petId, deletedAt: null, status: 'ready' }, select: { id: true, key: true, label: true } });
    return rows;
  }
  private async template() {
    const root = join(PROJECT_ROOT, 'assets/ui/chat-pet');
    const [png, manifest] = await Promise.all([readFile(join(root, 'template.png')), readFile(join(root, 'manifest.json'), 'utf8')]);
    return { png, manifest: validateFaceTemplate(JSON.parse(manifest)) };
  }
  private async save(job: ChatExpression) {
    const ids: string[] = [];
    try {
      const provider = this.provider || this.images.provider;
      if (!provider || !job.sourceUrl) throw new Error('EXPRESSION_OUTPUT_UNAVAILABLE');
      const template = await this.template();
      const frames = await prepareExpressionFrames(await provider.download(job.sourceUrl, AbortSignal.timeout(30000)), template.png, template.manifest);
      for (const frame of frames) { const id = randomUUID(); ids.push(id); await this.images.store.savePng(id, frame, job.accountId); }
      const published = await this.db.$transaction(async tx => {
        await this.companion.lock(tx, job.accountId);
        const current = await tx.chatExpression.findUniqueOrThrow({ where: { id: job.id } });
        if (current.status !== 'processing' || !await this.validJob(tx, current)) { if (current.status === 'processing') await tx.chatExpression.update({ where: { id: job.id }, data: { status: 'obsolete', sourceUrl: null } }); return false; }
        for (let n = 0; n < frames.length; n++) await tx.mediaAsset.create({ data: { id: ids[n]!, accountId: job.accountId, kind: 'chat', width: template.manifest.width, height: template.manifest.height, bytes: frames[n]!.length } });
        await tx.chatExpression.update({ where: { id: job.id }, data: { status: 'ready', frameIds: ids, frameDurationsMs: [700, 160, 180, 700], sourceUrl: null, error: null } });
        await tx.chatExpressionState.updateMany({ where: { petId: job.petId, accountId: job.accountId, appearanceVersionId: job.appearanceVersionId, expressionId: job.id }, data: { key: job.key, label: job.label, revision: { increment: 1 } } });
        return true;
      });
      if (!published) await Promise.all(ids.map(id => this.images.store.remove(id,job.accountId)));
    } catch (error) {
      await Promise.allSettled(ids.map(id => this.images.store.remove(id,job.accountId)));
      await this.db.chatExpression.updateMany({ where: { id: job.id, status: 'processing' }, data: { status: 'failed', sourceUrl: null, error: error instanceof Error && /^EXPRESSION_/.test(error.message) ? error.message : 'EXPRESSION_VALIDATION_FAILED' } });
    }
  }
  async remove(identity: Identity, petId: string, turnId: string, callId: string, input: unknown) {
    const args = object(input, ['expressionId']), id = resourceId(args.expressionId), hash = digest(JSON.stringify(args));
    if (!/^[A-Za-z0-9_.:-]{1,160}$/.test(callId)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid tool call id');
    const result = await this.db.$transaction(async tx => {
      await this.companion.lock(tx, identity.accountId); await this.companion.game.validateSession(tx, identity);
      const prior = await tx.companionToolCall.findUnique({ where: { turnId_callId: { turnId, callId } } });
      if (prior) { if (prior.name !== 'delete_chat_expression' || prior.requestHash !== hash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Tool call id reused'); return prior.result as Record<string, unknown>; }
      const turn = await tx.chatTurn.findFirst({ where: { id: turnId, petId, sessionId: identity.sessionId, hidden: false, status: 'running' }, include: { room: true } });
      if (!turn || turn.room.epoch !== turn.epoch) throw new ApiError(409, 'CHAT_CONTEXT_CHANGED', 'Chat context changed');
      if (!explicitExpressionDeletion(turn.userText)) throw new ApiError(409, 'EXPRESSION_DELETE_NOT_REQUESTED', 'The owner must explicitly request expression deletion');
      await this.companion.owned(tx, identity.accountId, petId);
      const expression = await tx.chatExpression.findFirst({ where: { id, petId, accountId: identity.accountId, deletedAt: null } });
      if (!expression) throw new ApiError(404, 'EXPRESSION_NOT_FOUND', 'Owned expression was not found');
      const now = await databaseNow(tx);
      await tx.mediaAsset.updateMany({ where: { id: { in: (expression.frameIds as string[]) }, accountId: identity.accountId }, data: { deletedAt: now } });
      await tx.chatExpression.update({ where: { id }, data: { status: 'deleted', deletedAt: now, sourceUrl: null } });
      await tx.chatExpressionState.updateMany({ where: { petId, expressionId: id }, data: { expressionId: null, key: 'calm', label: CHAT_EXPRESSION_BUILTINS.calm, revision: { increment: 1 } } });
      const value = { status: 'deleted', expressionId: id };
      await tx.companionToolCall.create({ data: { turnId, callId, name: 'delete_chat_expression', requestHash: hash, result: json(value) } });
      return value;
    });
    return result;
  }
  async tick() {
    await Promise.all([this.decisions.tick(), this.recoverAssets()]);
  }
  private async recoverAssets() {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      const now = await databaseNow(this.db);
      await this.db.chatExpression.updateMany({ where: { status: 'queued' }, data: { status: 'obsolete', error: 'EXPRESSION_GENERATION_DISABLED' } });
      await this.db.chatExpression.updateMany({ where: { status: 'submitted', updatedAt: { lt: new Date(now.getTime() - 130000) } }, data: { status: 'unknown', chargeStatus: 'uncertain', error: 'EXPRESSION_RESULT_UNKNOWN' } });
      await this.db.chatExpression.updateMany({ where: { status: 'processing', updatedAt: { lt: new Date(now.getTime() - 90000) }, deletedAt: null }, data: { status: 'saving' } });
      if (this.work.size >= 4) return;
      const jobs = await this.db.chatExpression.findMany({ where: { status: 'saving', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: Math.max(0, 4 - this.work.size) });
      for (const job of jobs) {
        if (this.work.has(job.id)) continue;
        {
          const claim = await this.db.chatExpression.updateMany({ where: { id: job.id, status: 'saving' }, data: { status: 'processing' } });
          if (claim.count) this.track(job.id, this.save(job));
        }
      }
    } catch { /* Durable claims are recovered on the next bounded poll; never resubmit a paid unknown. */ }
    finally { this.ticking = false; }
  }
  private track(id: string, work: Promise<void>) {
    this.work.set(id, work);
    void work.catch(() => {}).finally(() => this.work.delete(id));
  }
}
