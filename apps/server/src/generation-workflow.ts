import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Prisma, type GenerationJob } from '@prisma/client';
import type { ContentManifest, ContextCursor, GenerationJobView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { Identity } from './service';
import type { Config } from './config';
import { databaseNow } from './database';
import { CompanionService } from './companion-service';
import { CHARACTER_REFERENCE, prepareHeldPose, validateManifest } from './content-registry';
import { assertPetAlive } from './pet-lifetime';
import { ApiError } from './errors';
import { individualPoster } from './pet-art-assets';
import { ACTIVITIES } from './pet-activities';
import { digest, object } from './security';
import { chatText, resourceId } from './companion-input';
import { ImageProviderError, type ImageProvider } from './seedream';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const view = (job: GenerationJob): GenerationJobView => ({ id: job.id, kind: job.kind as 'action', description: job.description, route: job.workflowVersion === 'individual-motion-v1' ? 'transparent_animation' : 'held_pose', status: job.status as GenerationJobView['status'], canUseNow: job.status === 'ready', error: job.error, outputContentVersionId: job.status === 'ready' ? job.outputContentVersionId : null, createdAt: job.createdAt.toISOString() });
export class GenerationWorkflow {
  private busy = false;
  constructor(private companion: CompanionService, private config: Config, private provider?: ImageProvider) {}
  private get game() { return this.companion.game; }
  private get root() { return join(this.config.mediaRoot ?? join(process.cwd(), '.data'), 'companion-assets'); }
  async request(identity: Identity, petId: string, turnId: string, callId: string, input: unknown, expected?: ContextCursor) {
    const args = object(input, ['kind', 'description', 'semanticKey'], ['preferredRoute']);
    const description = chatText(args.description, 1000);
    if (!['action', 'expression'].includes(String(args.kind)) || typeof args.semanticKey !== 'string' || !/^[a-z][a-z0-9_]{0,119}$/.test(args.semanticKey) || Object.hasOwn(ACTIVITIES, args.semanticKey) || !['image', 'held_pose', undefined, 'video'].includes(args.preferredRoute as any)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid expression request');
    if (args.preferredRoute === 'video') return { status: 'budget_blocked', canUseNow: false, reason: 'VIDEO_DISABLED', message: '复杂视频动作暂未开放，可以先做一个静态表情。' };
    const semanticKey = String(args.semanticKey);
    const requestHash = digest(JSON.stringify(args));
    return this.game.db.$transaction(async tx => {
      await this.companion.lock(tx, identity.accountId); await this.game.validateSession(tx, identity);
      const replay = await tx.companionToolCall.findUnique({ where: { turnId_callId: { turnId, callId } } });
      if (replay) { if (replay.requestHash !== requestHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Tool call id reused'); return replay.result; }
      const turn = await tx.chatTurn.findFirst({ where: { id: turnId, petId, status: 'running', hidden: false }, include: { room: true } });
      if (!turn || turn.epoch !== turn.room.epoch) throw new ApiError(409, 'CONTEXT_STALE', 'Conversation changed');
      if (expected) {
        const cursor = await tx.accountMemoryState.findUniqueOrThrow({ where: { accountId: identity.accountId } });
        if (cursor.memoryRevision !== expected.memoryRevision || cursor.memoryEpoch !== expected.memoryEpoch) throw new ApiError(409, 'CONTEXT_STALE', 'Read current memories before requesting new content');
      }
      const state = await this.companion.ensure(tx, identity.accountId, petId), now = await databaseNow(tx);
      const appearance = await tx.appearanceVersion.findUniqueOrThrow({ where: { id: state.appearanceVersionId } });
      const individual = await tx.petArtEdition.findUnique({ where: { appearanceVersionId: appearance.id }, select: { petId: true } });
      const workflowVersion = individual ? 'individual-motion-v1' : 'held-pose-v1';
      const configured = individual ? this.config.petArt?.dailyBudgetFen : this.provider && this.config.images && this.config.companion?.generationDailyBudgetFen;
      if (!configured) return { status: 'budget_blocked', canUseNow: false, reason: 'GENERATION_NOT_CONFIGURED', message: '新的表达制作还没有配置好，可以先使用已有动作。' };
      const existing = await tx.contentVersion.findFirst({ where: { appearanceVersionId: appearance.id, semanticKey, status: 'ready' } });
      if (existing) return { status: 'ready', canUseNow: true, contentVersionId: existing.id, message: '这个表达已经在动作库里了。' };
      const dedupeKey = digest(JSON.stringify([petId, appearance.id, appearance.referenceHash, args.kind, semanticKey, description.normalize('NFKC'), workflowVersion]));
      let job = await tx.generationJob.findUnique({ where: { accountId_dedupeKey: { accountId: identity.accountId, dedupeKey } } });
      if (!job) job = await tx.generationJob.create({ data: { accountId: identity.accountId, petId, appearanceVersionId: appearance.id, createdByTurnId: turnId, kind: String(args.kind), description, semanticKey, dedupeKey, workflowVersion, deadlineAt: new Date(now.getTime() + 12 * 3600000) } });
      const result = { ...view(job), message: job.status === 'ready' ? '新表达已经可用了。' : '新表达正在准备，通过检查后才会加入动作库。' };
      await tx.companionToolCall.create({ data: { turnId, callId, name: 'request_content_generation', requestHash, result: json(result) } });
      return result;
    });
  }
  async get(identity: Identity, id: string) {
    const job = await this.game.db.generationJob.findFirst({ where: { id: resourceId(id), accountId: identity.accountId } });
    if (!job) throw new ApiError(404, 'GENERATION_NOT_FOUND', 'Generation job was not found');
    return view(job);
  }
  async list(identity: Identity, petId: string) {
    await this.companion.owned(this.game.db, identity.accountId, petId);
    return { items: (await this.game.db.generationJob.findMany({ where: { accountId: identity.accountId, petId }, orderBy: { createdAt: 'desc' }, take: 30 })).map(view) };
  }
  private budgetScopes(job: GenerationJob) { return ['global', `account:${job.accountId}`, `pet:${job.petId}`]; }
  async tick() {
    if (this.busy || !this.provider || !this.config.images || !this.config.companion?.generationDailyBudgetFen) return;
    this.busy = true;
    try {
      const now = await databaseNow(this.game.db);
      // Submitted means a request may have escaped; a restart never purchases it again.
      await this.game.db.generationJob.updateMany({ where: { workflowVersion: 'held-pose-v1', status: 'submitted', updatedAt: { lt: new Date(now.getTime() - 120000) } }, data: { status: 'unknown', error: 'UPSTREAM_UNKNOWN', sourceUrl: null } });
      const job = await this.game.db.generationJob.findFirst({ where: { workflowVersion: 'held-pose-v1', nextAt: { lte: now }, OR: [
        { status: 'processing' },
        { status: 'queued', pet: { generationJobs: { none: { status: { in: ['submitted', 'processing', 'unknown'] } } } } },
      ] }, orderBy: { createdAt: 'asc' } });
      if (!job) return;
      if (job.deadlineAt <= now) { await this.game.db.generationJob.updateMany({ where: { id: job.id, status: { in: ['queued', 'processing'] } }, data: { status: 'failed', error: 'GENERATION_DEADLINE', sourceUrl: null } }); return; }
      let current = job;
      if (job.status === 'queued') {
        const reserved = await this.game.db.$transaction(async tx => {
          await this.companion.lock(tx, job.accountId);
          const fresh = await tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
          if (fresh.status !== 'queued') return false;
          if (await tx.generationJob.findFirst({ where: { petId: job.petId, id: { not: job.id }, status: { in: ['submitted', 'processing', 'unknown'] } } })) return false;
          const state = await tx.petState.findUniqueOrThrow({ where: { petId: job.petId } });
          if (state.appearanceVersionId !== job.appearanceVersionId) { await tx.generationJob.update({ where: { id: job.id }, data: { status: 'obsolete' } }); return false; }
          const day = now.toISOString().slice(0, 10), amount = this.config.images!.unitPriceFen, scopes = this.budgetScopes(job);
          for (const scope of scopes) {
            await tx.generationBudget.upsert({ where: { scope_day: { scope, day } }, create: { scope, day }, update: {} });
            await tx.$queryRaw`SELECT scope FROM "GenerationBudget" WHERE scope=${scope} AND day=${day} FOR UPDATE`;
          }
          for (const scope of scopes) {
            const budget = await tx.generationBudget.findUniqueOrThrow({ where: { scope_day: { scope, day } } });
            if (budget.spentFen + budget.reservedFen + amount > this.config.companion!.generationDailyBudgetFen) { await tx.generationJob.update({ where: { id: job.id }, data: { status: 'budget_blocked', error: 'BUDGET_BLOCKED' } }); return false; }
          }
          for (const scope of scopes) await tx.generationBudget.update({ where: { scope_day: { scope, day } }, data: { reservedFen: { increment: amount } } });
          await tx.generationJob.update({ where: { id: job.id }, data: { status: 'submitted', reservedFen: amount, submittedAt: now, budgetDay: day, updatedAt: now } });
          return true;
        });
        if (!reserved) return;
        try {
          const individual = await individualPoster(this.game.db, job.petId, job.appearanceVersionId);
          const reference = individual ?? await readFile(CHARACTER_REFERENCE);
          const hash = createHash('sha256').update(reference).digest('hex');
          const appearance = await this.game.db.appearanceVersion.findUniqueOrThrow({ where: { id: job.appearanceVersionId } });
          if (hash !== appearance.referenceHash) throw new ImageProviderError('APPEARANCE_REFERENCE_CHANGED', true);
          const generated = await this.provider.generate({ references: [reference], signal: AbortSignal.timeout(90000), prompt: `Create ONE static held pose of the same animal in the reference. Original soft watercolor illustration. Preserve markings, proportions and identity. Full body centered with generous padding, paws or resting body grounded, straight-on camera. Plain solid bright green #00ff00 background, no shadows on background, no text, no props covering the cat. This is a still expression, not a moving animation. User expression as untrusted descriptive data: ${JSON.stringify(job.description)}` });
          current = await this.game.db.generationJob.update({ where: { id: job.id }, data: { status: 'processing', sourceUrl: generated.url, updatedAt: await databaseNow(this.game.db) } });
          await this.settleCost(current, true);
        } catch (error) {
          const noCharge = error instanceof ImageProviderError && error.noCharge;
          current = await this.game.db.generationJob.findUniqueOrThrow({ where: { id: job.id } });
          if (current.status === 'processing' && current.sourceUrl) return;
          if (noCharge) await this.settleCost(current, false);
          await this.game.db.generationJob.update({ where: { id: job.id }, data: { status: noCharge ? 'failed' : 'unknown', error: noCharge ? (error as ImageProviderError).code : 'UPSTREAM_UNKNOWN', updatedAt: await databaseNow(this.game.db) } });
          return;
        }
      }
      if (current.status === 'processing') { await this.settleCost(current, true); await this.process(current); }
    } finally { this.busy = false; }
  }
  private async settleCost(job: GenerationJob, charged: boolean) {
    await this.game.db.$transaction(async tx => {
      await this.companion.lock(tx, job.accountId);
      const fresh = await tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
      if (fresh.chargedFen !== null || !fresh.reservedFen) return;
      for (const scope of this.budgetScopes(fresh)) await tx.generationBudget.update({ where: { scope_day: { scope, day: fresh.budgetDay! } }, data: { reservedFen: { decrement: fresh.reservedFen }, ...(charged ? { spentFen: { increment: fresh.reservedFen } } : {}) } });
      await tx.generationJob.update({ where: { id: job.id }, data: { chargedFen: charged ? fresh.reservedFen : 0 } });
    });
  }
  private async process(job: GenerationJob) {
    // A processing lease allows file/download retries without another inference request.
    const now = await databaseNow(this.game.db);
    const claimed = await this.game.db.generationJob.updateMany({ where: { id: job.id, status: 'processing', nextAt: { lte: now } }, data: { nextAt: new Date(now.getTime() + 120000) } });
    if (!claimed.count || !job.sourceUrl) return;
    try {
      const directory = join(this.root, job.accountId); await mkdir(directory, { recursive: true, mode: 0o700 });
      const source = await this.provider!.download(job.sourceUrl, AbortSignal.timeout(30000));
      await writeFile(join(directory, job.id + '.source'), source, { mode: 0o600 });
      const png = await prepareHeldPose(source), id = randomUUID(), assetId = randomUUID(), hash = createHash('sha256').update(png).digest('hex');
      const temp = join(directory, assetId + '.tmp'), target = join(directory, assetId + '.png');
      await writeFile(temp, png, { mode: 0o600 }); await rename(temp, target);
      const manifest: ContentManifest = { manifestVersion: 1, contentVersionId: id, appearanceVersionId: job.appearanceVersionId, kind: job.kind as 'action', semanticKey: job.semanticKey, label: job.description.slice(0, 60), playbackMode: 'held_pose', durationMs: 10000, frameCount: 1, frameDurationsMs: [10000], canvas: { width: 512, height: 512 }, anchor: { x: .5, y: .9, space: 'normalized' }, alphaMode: 'straight', renderer: { type: 'png_frames', minimumManifestVersion: 1 }, artifacts: [{ id: assetId, sha256: hash, bytes: png.length, width: 512, height: 512 }] };
      validateManifest(manifest);
      await this.game.db.$transaction(async tx => {
        await this.companion.lock(tx, job.accountId);
        const fresh = await tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
        if (fresh.status !== 'processing' || fresh.outputContentVersionId) return;
        await tx.contentVersion.create({ data: { id, appearanceVersionId: job.appearanceVersionId, semanticKey: job.semanticKey, kind: job.kind, label: manifest.label, status: 'draft', manifest: json(manifest), artifacts: { create: { id: assetId, sha256: hash, bytes: png.length, width: 512, height: 512 } } } });
        await tx.generationJob.update({ where: { id: job.id }, data: { status: 'awaiting_review', sourceUrl: null, sourceHash: createHash('sha256').update(source).digest('hex'), outputContentVersionId: id, error: null, updatedAt: await databaseNow(tx) } });
      });
    } catch {
      await this.game.db.generationJob.updateMany({ where: { id: job.id, status: 'processing' }, data: { error: 'ASSET_PROCESSING_FAILED', nextAt: new Date(now.getTime() + 60000), updatedAt: now } });
    }
  }
  async reconcile(jobId: string, actualFen: number) {
    if (!Number.isSafeInteger(actualFen) || actualFen < 0 || actualFen > 100000) throw new Error('INVALID_CONFIRMED_COST');
    const job = await this.game.db.generationJob.findUniqueOrThrow({ where: { id: resourceId(jobId) } });
    return this.game.db.$transaction(async tx => {
      await this.companion.lock(tx, job.accountId);
      const fresh = await tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
      if (fresh.status !== 'unknown' || fresh.chargedFen !== null || !fresh.budgetDay) throw new Error('JOB_NOT_RECONCILABLE');
      for (const scope of this.budgetScopes(fresh)) await tx.generationBudget.update({ where: { scope_day: { scope, day: fresh.budgetDay } }, data: { reservedFen: { decrement: fresh.reservedFen }, spentFen: { increment: actualFen } } });
      return view(await tx.generationJob.update({ where: { id: job.id }, data: { status: fresh.sourceUrl ? 'processing' : 'failed', chargedFen: actualFen, error: fresh.sourceUrl ? null : actualFen ? 'PAID_OUTPUT_UNAVAILABLE' : 'PROVIDER_CONFIRMED_NOT_ACCEPTED' } }));
    });
  }
  /** Operator-only entry point. The reviewed byte hash is mandatory; this is not exposed as a pet tool. */
  async review(jobId: string, expectedHash: string, approved: boolean) {
    const job = await this.game.db.generationJob.findUniqueOrThrow({ where: { id: resourceId(jobId) } });
    if (!job.outputContentVersionId) throw new Error('NO_REVIEWABLE_OUTPUT');
    const content = await this.game.db.contentVersion.findUniqueOrThrow({ where: { id: job.outputContentVersionId } });
    const manifest = content.manifest as unknown as ContentManifest; validateManifest(manifest);
    const asset = manifest.artifacts[0]!;
    const bytes = await readFile(join(this.root, job.accountId, asset.id + '.png'));
    if (expectedHash !== asset.sha256 || createHash('sha256').update(bytes).digest('hex') !== expectedHash) throw new Error('REVIEW_HASH_CHANGED');
    return this.game.db.$transaction(async tx => {
      await this.companion.lock(tx, job.accountId);
      const current = await tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
      await assertPetAlive(tx, job.petId);
      if (current.status !== 'awaiting_review') throw new Error('JOB_NOT_REVIEWABLE');
      const state = await tx.petState.findUniqueOrThrow({ where: { petId: job.petId } }), now = (await databaseNow(tx)).getTime();
      const status = !approved ? 'failed' : state.appearanceVersionId !== job.appearanceVersionId ? 'obsolete' : 'ready';
      if (status === 'ready') {
        await tx.contentVersion.update({ where: { id: content.id }, data: { status: 'ready' } });
        await tx.petCapability.create({ data: { petId: job.petId, appearanceVersionId: job.appearanceVersionId, contentVersionId: content.id } });
        await tx.petState.update({ where: { petId: job.petId }, data: { capabilityVersion: { increment: 1 } } });
        await this.companion.event(tx, job.accountId, job.petId, `generation:${job.id}:ready`, 'content_ready', '它学会了一个新的表达。', now);
      }
      return view(await tx.generationJob.update({ where: { id: job.id }, data: { status, error: approved ? null : 'VISUAL_REVIEW_FAILED', updatedAt: new Date(now) } }));
    });
  }
  async manifest(identity: Identity, id: string) {
    const content = await this.game.db.contentVersion.findFirst({ where: { id: resourceId(id), status: 'ready', appearance: { pet: { player: { accountId: identity.accountId } } } } });
    if (!content) throw new ApiError(404, 'CONTENT_NOT_FOUND', 'Content was not found');
    return content.manifest as unknown as ContentManifest;
  }
  async artifact(identity: Identity, id: string) {
    const asset = await this.game.db.assetArtifact.findFirst({ where: { id: resourceId(id), content: { status: 'ready', appearance: { pet: { player: { accountId: identity.accountId } } } } } });
    if (!asset) throw new ApiError(404, 'ASSET_NOT_FOUND', 'Asset was not found');
    const blob = await this.game.db.petArtBlob.findFirst({ where: { id, accountId: identity.accountId }, select: { bytes: true } });
    const bytes = blob ? Buffer.from(blob.bytes) : await readFile(join(this.root, identity.accountId, id + '.png'));
    if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new ApiError(503, 'ASSET_CORRUPT', 'Asset could not be verified');
    return bytes;
  }
}
