import { createHash, randomUUID } from 'node:crypto';
import { type PetArtJob, Prisma } from '@prisma/client';
import type { ContentManifest, PetAppearanceView, PetBirthView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { readFile } from 'node:fs/promises';
import { GameService, type Identity } from './service';
import { CompanionService } from './companion-service';
import { databaseNow, type Transaction } from './database';
import type { Config } from './config';
import { ImageStore } from './image-store';
import { ApiError } from './errors';
import { resourceId, chatText } from './companion-input';
import { object } from './security';
import { petCanAct, petIsActive, isLifetimeCohort, visualMotifs } from './pet-lifetime';
import { individualPoster } from './pet-art-assets';
import { CHARACTER_REFERENCE, builtinManifest, validateManifest } from './content-registry';
import { ACTIVITIES } from './pet-activities';
import { teamoPetArt } from './teamo-pet-art';
import { ArtFailure, PetArtAgent, petArtSkillHash, type PetArtProvider } from './pet-art-agent';
import { petPoster, petMotion, CELL, DURATIONS } from './pet-art-frames';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => value as Prisma.InputJsonValue;
const leaseMs = 8 * 60_000;
const selectStatus = { petId: true, status: true, error: true } as const;
type StateRow = { petId: string; status: string; error: string | null };
function state(row: StateRow | null): PetBirthView {
  if (!row) return { status: 'empty', petId: null, error: null };
  return { status: row.status === 'obsolete' ? 'failed' : row.status as PetBirthView['status'], petId: row.petId, error: row.error };
}
export async function queueMonthlyArt(tx: Transaction, accountId: string, petId: string, month: number) {
  if (month < 2 || month > 12 || !Number.isInteger(month)) return;
  await tx.petArtJob.upsert({ where: { petId_month: { petId, month } }, create: { accountId, petId, month, timezone: 'UTC', references: [] }, update: {} });
}

export class PetBirthService {
  private busy = false;
  private readonly store: ImageStore;
  private readonly agent?: PetArtAgent;
  constructor(readonly game: GameService, private readonly companion: CompanionService, private readonly config: Config, provider?: PetArtProvider, private readonly clock = databaseNow) {
    this.store = new ImageStore(config.mediaRoot ?? '.data/pet-images',config.cos);
    provider ??= config.teamoArt && teamoPetArt(config.teamoArt.baseUrl, config.teamoArt.apiKey);
    this.agent = provider ? new PetArtAgent(provider) : undefined;
  }

  private async readState(tx: Transaction, accountId: string): Promise<PetBirthView> {
    const player = await tx.player.findUnique({ where: { accountId }, select: { activePetId: true, pets: { select: { id: true }, take: 2 } } });
    if (player) {
      const petId = player.activePetId ?? (player.pets.length === 1 ? player.pets[0]!.id : null);
      if (!petId) throw new ApiError(409, 'AMBIGUOUS_PET_SAVE', 'An existing save needs its active pet restored');
      return { status: 'ready', petId, error: null };
    }
    return state(await tx.petArtJob.findFirst({ where: { accountId, month: 1 }, select: selectStatus }));
  }
  async status(identity: Identity) {
    return this.game.db.$transaction(async tx => { await this.game.validateSession(tx, identity); return this.readState(tx, identity.accountId); });
  }
  async start(identity: Identity, key: string, input: unknown) {
    const raw = object(input, ['timezone'], ['text', 'imageIds']);
    if (typeof raw.timezone !== 'string' || !raw.timezone || raw.timezone.length > 80) throw new ApiError(400, 'INVALID_INPUT', 'Invalid birth timezone');
    let timezone: string;
    try { timezone = new Intl.DateTimeFormat('en', { timeZone: raw.timezone }).resolvedOptions().timeZone; }
    catch { throw new ApiError(400, 'INVALID_INPUT', 'Invalid birth timezone'); }
    const text = raw.text == null || raw.text === '' ? '' : chatText(raw.text, 1200);
    const ids = raw.imageIds ?? [];
    if (!Array.isArray(ids) || ids.length > 4 || new Set(ids).size !== ids.length || (!text && !ids.length)) throw new ApiError(400, 'INVALID_INPUT', 'Describe or show the pet');
    const imageIds = ids.map(resourceId);
    return (await this.game.mutate(identity, key, 'pet.birth', { timezone, text, imageIds }, async tx => {
      const existing = await this.readState(tx, identity.accountId);
      if (existing.status !== 'empty') return { status: 200, body: existing };
      if (!isLifetimeCohort(identity.accountId, this.config.lifetimeRollout?.birthPercent ?? 100)) throw new ApiError(503, 'BIRTH_ROLLOUT_PAUSED', 'New pet births are paused');
      const refs: string[] = [];
      for (const id of imageIds) {
        const media = await tx.mediaAsset.findFirst({ where: { id, accountId: identity.accountId, kind: 'upload', turnId: null, deletedAt: null } });
        if (!media) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Birth reference is unavailable');
        // Durable, privately-owned copies outlive the unbound chat-upload cleanup.
        refs.push(await this.store.objects.content(identity.accountId, await this.store.read(id,false,identity.accountId)));
      }
      const created = await tx.petArtJob.create({ data: { accountId: identity.accountId, petId: randomUUID(), month: 1, timezone, description: text, references: refs }, select: selectStatus });
      return { status: 202, body: state(created) };
    })).body;
  }
  async retry(identity: Identity, key: string) {
    return (await this.game.mutate(identity, key, 'pet.birth.retry', {}, async tx => {
      const row = await tx.petArtJob.findFirst({ where: { accountId: identity.accountId, month: 1 }, select: selectStatus });
      if (!row) throw new ApiError(404, 'BIRTH_NOT_FOUND', 'Request a pet first');
      if (row.status === 'failed' && row.error !== 'ART_UPSTREAM_UNKNOWN') {
        const job = await tx.petArtJob.update({ where: { petId_month: { petId: row.petId, month: 1 } }, data: { status: 'queued', error: null, notBefore: await this.clock(tx), lease: null }, select: selectStatus });
        return { status: 202, body: state(job) };
      }
      return { status: 200, body: state(row) };
    })).body;
  }
  async appearance(identity: Identity, petId: string): Promise<PetAppearanceView | null> {
    const { db } = this.game;
    await this.companion.owned(db, identity.accountId, petId);
    const current = await db.petState.findUnique({ where: { petId }, select: { appearanceVersionId: true } });
    if (!current) return null;
    const edition = await db.petArtEdition.findFirst({ where: { petId, accountId: identity.accountId, appearanceVersionId: current.appearanceVersionId } });
    if (!edition) return null;
    const content = await db.contentVersion.findUniqueOrThrow({ where: { id: edition.contentVersionId } });
    const prefix = '/me/pets/' + petId + '/art/' + edition.appearanceVersionId;
    const faces = await db.generationJob.findMany({ where: { petId, accountId: identity.accountId, appearanceVersionId: edition.appearanceVersionId, status: 'ready', kind: 'expression', workflowVersion: 'individual-motion-v1', outputContentVersionId: { not: null } }, orderBy: { createdAt: 'asc' }, take: 100, select: { semanticKey: true, outputContentVersionId: true } });
    const expressions = Object.fromEntries(faces.map(face => {
      const path = '/me/pets/' + petId + '/art/' + face.outputContentVersionId;
      return [face.semanticKey, { gifPath: path + '/motion', posterPath: path + '/still' }];
    }));
    return { month: edition.month, appearanceVersionId: edition.appearanceVersionId, action: content.manifest as unknown as ContentManifest, posterPath: prefix + '/poster', gifPath: prefix + '/gif', expressions };
  }
  async history(identity: Identity, petId: string) {
    await this.companion.owned(this.game.db, identity.accountId, petId);
    const months = await this.game.db.petArtEdition.findMany({ where: { petId, accountId: identity.accountId }, select: { month: true, appearanceVersionId: true }, orderBy: { month: 'asc' } });
    return { months: months.map(month => {
      const path = '/me/pets/' + petId + '/art/' + month.appearanceVersionId;
      return { ...month, posterPath: path + '/poster', gifPath: path + '/gif' };
    }) };
  }
  async file(identity: Identity, petId: string, appearanceVersionId: string, format: string) {
    if (format === 'motion' || format === 'still') {
      const version = await this.game.db.contentVersion.findFirst({ where: { id: appearanceVersionId, status: 'ready', appearance: { petId, pet: { player: { accountId: identity.accountId } } } } });
      if (version) {
        const manifest = version.manifest as unknown as ContentManifest;
        const id = format === 'motion' ? version.id : manifest.artifacts[0]?.id;
        const image = id && await this.game.db.petArtBlob.findFirst({ where: { accountId: identity.accountId, id }, select: { objectKey: true } });
        if (image) return this.store.objects.get(identity.accountId,image.objectKey);
      }
      throw new ApiError(404, 'ART_NOT_FOUND', 'Motion asset was not found');
    }
    const edition = await this.game.db.petArtEdition.findFirst({ where: { petId, appearanceVersionId, accountId: identity.accountId } });
    if (!edition || !['gif', 'poster'].includes(format)) throw new ApiError(404, 'ART_NOT_FOUND', 'Pet art was not found');
    const blob = await this.game.db.petArtBlob.findFirstOrThrow({ where: { accountId: identity.accountId, id: format === 'gif' ? edition.gifId : edition.posterId } });
    return this.store.objects.get(identity.accountId,blob.objectKey);
  }

  /** Record a supplier bill for one purchase. Unknown deliveries require a stopped job. */
  async reconcileCall(callId: string, confirmedCostFen: number) {
    if (!Number.isSafeInteger(confirmedCostFen) || confirmedCostFen < 0 || confirmedCostFen > 2147483647) throw new Error('Invalid confirmed cost');
    const id = resourceId(callId);
    return this.game.db.$transaction(async tx => {
      const { jobId } = await tx.petArtCall.findUniqueOrThrow({ where: { id }, select: { jobId: true } });
      const { accountId } = await tx.petArtJob.findUniqueOrThrow({ where: { id: jobId }, select: { accountId: true } });
      // Dispatch takes the same two locks in this order before checking the daily total.
      await this.companion.lock(tx, accountId);
      await tx.$queryRaw`SELECT name FROM TransactionLock WHERE name='pet-art' FOR UPDATE`;
      const call = await tx.petArtCall.findUniqueOrThrow({ where: { id } });
      if (call.actualFen !== null && call.reconciledAt) {
        if (call.actualFen !== confirmedCostFen) throw new Error('ART_RECONCILIATION_CONFLICT');
        return { callId: id, status: call.status, actualFen: call.actualFen, reconciledAt: call.reconciledAt.toISOString() };
      }
      const now = await this.clock(tx);
      let status = call.status;
      if (status !== 'returned') {
        const job = await tx.petArtJob.findUniqueOrThrow({ where: { id: jobId }, select: { month: true, status: true, error: true } });
        const action = call.step === 'expression';
        const state = action ? await tx.generationJob.findUnique({ where: { id }, select: { status: true, error: true } }) : job;
        if (!['submitted', 'unknown'].includes(status) || state?.error !== 'ART_UPSTREAM_UNKNOWN'
          || !['failed', 'unknown'].includes(state.status)) throw new Error('ART_CALL_NOT_RECONCILABLE');
        status = confirmedCostFen ? 'paid_lost' : 'rejected';
        const error = confirmedCostFen ? 'ART_PAID_OUTPUT_UNAVAILABLE' : 'ART_PROVIDER_FAILED';
        if (action) await tx.generationJob.update({ where: { id }, data: { error, status: 'failed' } });
        else await tx.petArtJob.update({ where: { id: jobId }, data: {
          status: job.month === 1 ? 'failed' : 'queued', error, lease: null, notBefore: now,
        } });
      }
      const updated = await tx.petArtCall.updateMany({ where: { id, status: call.status, actualFen: null },
        data: { status, actualFen: confirmedCostFen, reconciledAt: now, ...(call.finishedAt ? {} : { finishedAt: now }) } });
      if (updated.count !== 1) throw new Error('ART_CALL_NOT_RECONCILABLE');
      return { callId: id, status, actualFen: confirmedCostFen, reconciledAt: now.toISOString() };
    });
  }
  private async eligibleMonth(tx: Transaction, job: PetArtJob, now: Date) {
    if (job.month === 1) return !await tx.player.findUnique({ where: { accountId: job.accountId }, select: { id: true } });
    const [life, month] = await Promise.all([
      tx.petLifetime.findUnique({ where: { petId: job.petId }, select: { month: true, diedAt: true } }),
      tx.petLifeMonth.findUnique({ where: { petId_month: { petId: job.petId, month: job.month } }, select: { startedAt: true } }),
    ]);
    // A recorded month reached while alive remains part of the pet's history after death.
    return !!life && !!month && job.month <= life.month && month.startedAt <= now && (!life.diedAt || month.startedAt < life.diedAt) && await petIsActive(tx, job.petId);
  }

  private async inputs(job: PetArtJob) {
    if (job.month === 1) return { references: await Promise.all((job.references as string[]).map(key => this.store.objects.get(job.accountId,key))), cues: {} };
    const db = this.game.db;
    const previous = await db.petArtEdition.findFirst({ where: { petId: job.petId, month: job.month - 1 } });
    const birth = await db.petArtEdition.findUnique({ where: { petId_month: { petId: job.petId, month: 1 } } });
    const reference = async (id?: string) => {
      if (id) return this.store.objects.get(job.accountId,(await db.petArtBlob.findFirstOrThrow({ where: { id, accountId: job.accountId } })).objectKey);
      const pet = await db.pet.findUniqueOrThrow({ where: { id: job.petId }, select: { speciesId: true } });
      if (pet.speciesId !== 'test_species') throw new ArtFailure('ART_REFERENCE_UNAVAILABLE');
      return readFile(CHARACTER_REFERENCE);
    };
    if (job.month > 2 && !previous) throw new ArtFailure('ART_PREVIOUS_MONTH_PENDING');
    const cues = await db.$transaction(async tx => {
      await this.companion.lock(tx, job.accountId);
      const fresh = await this.memoryCursor(tx, job.accountId);
      if (job.contextRevision !== null && (job.contextRevision !== fresh.contextRevision || job.contextEpoch !== fresh.contextEpoch)) {
        throw new ArtFailure('ART_EVIDENCE_CHANGED');
      }
      Object.assign(job, fresh);
      await tx.petArtJob.updateMany({ where: { id: job.id, lease: job.lease }, data: fresh });
      const frozen = await tx.petLifeMonth.findUniqueOrThrow({ where: { petId_month: { petId: job.petId, month: job.month } } });
      const profile = frozen.profile && typeof frozen.profile === 'object' && !Array.isArray(frozen.profile) ? frozen.profile : {};
      const ids = Array.isArray(profile.evidenceIds) ? profile.evidenceIds.filter((id): id is string => typeof id === 'string') : [];
      const evidence = await tx.memoryEntry.findMany({ where: { id: { in: ids }, petId: job.petId, accountId: job.accountId, status: 'active', kind: 'event', updatedAt: { lte: frozen.startedAt } }, select: { text: true } });
      return { temperament: profile.temperament, stage: profile.stage, visualMotifs: visualMotifs(evidence.map(e => e.text)) };
    });
    return { references: [await reference(birth?.posterId), await reference(previous?.posterId)], cues };
  }

  private async memoryCursor(tx: Transaction, accountId: string) {
    const state = await tx.accountMemoryState.findUnique({ where: { accountId }, select: { memoryRevision: true, memoryEpoch: true } });
    return { contextRevision: state?.memoryRevision ?? 0, contextEpoch: state?.memoryEpoch ?? 0 };
  }
  private async checkEvidence(tx: Transaction, job: PetArtJob) {
    if (job.month === 1) return;
    const fresh = await this.memoryCursor(tx, job.accountId);
    if (fresh.contextRevision !== job.contextRevision || fresh.contextEpoch !== job.contextEpoch) throw new ArtFailure('ART_EVIDENCE_CHANGED');
  }

  private async reserve(tx: Transaction, id: string, jobId: string, step: string, day: string) {
    await tx.$queryRaw`SELECT name FROM TransactionLock WHERE name='pet-art' FOR UPDATE`;
    const [total] = await tx.$queryRaw<Array<{ used: bigint }>>`
      SELECT COALESCE(SUM(COALESCE(\`actualFen\`, CASE WHEN \`status\` = 'rejected' THEN 0 ELSE \`reservedFen\` END)), 0) AS used
      FROM \`PetArtCall\` WHERE \`day\` = ${day}`;
    const costs = this.config.petArt;
    if (!costs || BigInt(costs.dailyBudgetFen - costs.unitReserveFen) < total!.used) throw new ArtFailure('ART_DAILY_LIMIT');
    await tx.petArtCall.create({ data: { id, jobId, step, day, status: 'submitted', reservedFen: costs.unitReserveFen } });
  }

  // Persist an estimate before dispatch. Unknown submissions retain their reservation across restarts.
  private async purchase(job: PetArtJob, step: 'baseImage' | 'actionSheet', invoke: (requestId: string) => Promise<Buffer>) {
    const id = randomUUID(), db = this.game.db;
    await db.$transaction(async tx => {
      await this.companion.lock(tx, job.accountId);
      const now = await this.clock(tx), day = now.toISOString().slice(0, 10);
      const owned = await tx.petArtJob.findFirst({ where: { id: job.id, lease: job.lease, status: 'generating' }, select: { id: true } });
      if (!owned || !await this.eligibleMonth(tx, job, now)) throw new ArtFailure('ART_OBSOLETE');
      await this.checkEvidence(tx, job);
      await this.reserve(tx, id, job.id, step, day);
    });
    let bytes: Buffer;
    try { bytes = await invoke(id); }
    catch (err) {
      const rejected = err instanceof ArtFailure && err.code === 'ART_PROVIDER_FAILED';
      await db.petArtCall.updateMany({ where: { id, status: 'submitted', actualFen: null }, data: { status: rejected ? 'rejected' : 'unknown', finishedAt: await this.clock(db) } });
      throw new ArtFailure(rejected ? 'ART_PROVIDER_FAILED' : 'ART_UPSTREAM_UNKNOWN');
    }
    // Store the returned source and success in the same transaction before local image processing.
    await db.$transaction(async tx => {
      const current = await tx.petArtJob.updateMany({ where: { id: job.id, status: 'generating', lease: job.lease }, data: { [step]: await this.store.objects.content(job.accountId, bytes), notBefore: new Date((await this.clock(tx)).getTime() + leaseMs) } });
      if (current.count !== 1) throw new ArtFailure('ART_OBSOLETE');
      await tx.petArtCall.update({ where: { id }, data: { status: 'returned', finishedAt: await this.clock(tx) } });
    });
    return bytes;
  }

  async tick(accountId?: string) {
    if (this.config.lifetimeRollout?.generateArt === false) return;
    if (this.busy) return;
    this.busy = true;
    const db = this.game.db;
    try {
      const now = await this.clock(db);
      const expired = await db.petArtJob.findMany({ where: { accountId, status: 'generating', notBefore: { lte: now } }, select: { id: true, lease: true }, take: 8 });
      for (const row of expired) {
        await db.$transaction(async tx => {
          const unknown = await tx.petArtCall.count({ where: { jobId: row.id, status: { in: ['submitted', 'unknown'] } } });
          await tx.petArtJob.updateMany({ where: { ...row, status: 'generating', notBefore: { lte: now } }, data: { status: unknown ? 'failed' : 'queued', error: unknown ? 'ART_UPSTREAM_UNKNOWN' : null, lease: null } });
        });
      }
      const queued = await db.petArtJob.findFirst({ where: { accountId, status: 'queued', notBefore: { lte: now } }, orderBy: [{ notBefore: 'asc' }, { month: 'asc' }], select: { id: true } });
      if (!queued) { await this.actionTick(now, accountId); return; }
      const lease = randomUUID();
      const claim = await db.petArtJob.updateMany({ where: { id: queued.id, status: 'queued' }, data: { status: 'generating', error: null, attempt: { increment: 1 }, lease, skillHash: petArtSkillHash, notBefore: new Date(now.getTime() + leaseMs) } });
      if (!claim.count) return;
      const job = await db.petArtJob.findUniqueOrThrow({ where: { id: queued.id } });
      try {
        if (!await this.eligibleMonth(db, job, now)) throw new ArtFailure('ART_OBSOLETE');
        if (!this.agent) throw new ArtFailure('ART_NOT_CONFIGURED');
        const { references, cues } = await this.inputs(job);
        const base = job.baseImage ? await this.store.objects.get(job.accountId,job.baseImage) : await this.purchase(job, 'baseImage', id => this.agent!.base(id, job.month, job.description, cues, references));
        let poster: Buffer;
        try { poster = await petPoster(base); } catch { throw new ArtFailure('ART_INVALID_BASE'); }
        const sheet = job.actionSheet ? await this.store.objects.get(job.accountId,job.actionSheet) : await this.purchase(job, 'actionSheet', id => this.agent!.animation(id, poster));
        let animation: Awaited<ReturnType<typeof petMotion>>;
        try { animation = await petMotion(sheet); } catch { throw new ArtFailure('ART_INVALID_FRAMES'); }
        await this.publish(job, poster, animation);
      } catch (err) {
        // DB loss must leave the lease intact for recovery; it may follow a successful purchase.
        if (!(err instanceof ArtFailure)) throw err;
        const transient = ['ART_PREVIOUS_MONTH_PENDING', 'ART_DAILY_LIMIT', 'ART_NOT_CONFIGURED', 'ART_EVIDENCE_CHANGED'].includes(err.code);
        const retry = job.month > 1 && (transient || job.attempt < 3 && ['ART_PROVIDER_FAILED', 'ART_INVALID_BASE', 'ART_INVALID_FRAMES'].includes(err.code));
        const next = err.code === 'ART_DAILY_LIMIT' ? new Date(Date.parse(now.toISOString().slice(0, 10)) + 86400000) : new Date(now.getTime() + 60_000);
        await db.petArtJob.updateMany({ where: { id: job.id, status: 'generating', lease }, data: {
          status: err.code === 'ART_OBSOLETE' ? 'obsolete' : retry ? 'queued' : 'failed',
          error: err.code, lease: null, notBefore: next,
          ...(err.code === 'ART_EVIDENCE_CHANGED' ? { baseImage: null, actionSheet: null, contextRevision: null, contextEpoch: null } : err.code === 'ART_INVALID_BASE' ? { baseImage: null, actionSheet: null } : err.code === 'ART_INVALID_FRAMES' ? { actionSheet: null } : {}),
        } });
      }
    } finally { this.busy = false; }
  }

  private async actionTick(now: Date, accountId?: string) {
    const db = this.game.db, workflowVersion = 'individual-motion-v1';
    await db.generationJob.updateMany({ where: { accountId, workflowVersion, status: 'submitted', updatedAt: { lte: new Date(+now - leaseMs) } }, data: { status: 'unknown', error: 'ART_UPSTREAM_UNKNOWN' } });
    const job = await db.generationJob.findFirst({ where: { accountId, workflowVersion, status: { in: ['queued', 'processing'] }, nextAt: { lte: now } }, orderBy: { createdAt: 'asc' } });
    if (!job) return;
    try {
      if (!this.agent) throw new ArtFailure('ART_NOT_CONFIGURED');
      const claimed = await db.$transaction(async tx => {
        await this.companion.lock(tx, job.accountId);
        const current = await tx.petState.findUnique({ where: { petId: job.petId } });
        if (current?.appearanceVersionId !== job.appearanceVersionId || !await petCanAct(tx, job.petId, now)) throw new ArtFailure('ART_OBSOLETE');
        const status = job.status === 'queued' ? 'submitted' : 'processing';
        const claim = await tx.generationJob.updateMany({ where: { id: job.id, status: job.status, nextAt: { lte: now } }, data: { status, nextAt: new Date(+now + leaseMs) } });
        if (!claim.count) return false;
        if (job.status === 'queued') {
          if (job.deadlineAt <= now) throw new ArtFailure('ART_GENERATION_DEADLINE');
          const edition = await tx.petArtEdition.findUniqueOrThrow({ where: { appearanceVersionId: job.appearanceVersionId } });
          const source = await tx.petArtJob.findUniqueOrThrow({ where: { petId_month: { petId: job.petId, month: edition.month } }, select: { id: true } });
          await this.reserve(tx, job.id, source.id, 'expression', now.toISOString().slice(0, 10));
        }
        return true;
      });
      if (!claimed) return;
      let source: Buffer;
      if (job.status === 'queued') {
        const reference = await individualPoster(db, job.petId, job.appearanceVersionId,this.store.objects);
        if (!reference) throw new ArtFailure('ART_OBSOLETE');
        try { source = await this.agent.expression(job.id, job.description, reference); }
        catch (err) {
          const rejected = err instanceof ArtFailure && err.code === 'ART_PROVIDER_FAILED';
          await db.petArtCall.updateMany({ where: { id: job.id, status: 'submitted', actualFen: null }, data: { status: rejected ? 'rejected' : 'unknown', finishedAt: await this.clock(db) } });
          throw new ArtFailure(rejected ? 'ART_PROVIDER_FAILED' : 'ART_UPSTREAM_UNKNOWN');
        }
        await db.$transaction(async tx => {
          const held = await tx.generationJob.updateMany({ where: { id: job.id, status: 'submitted' }, data: { status: 'processing' } });
          if (!held.count) throw new ArtFailure('ART_OBSOLETE');
          await tx.petArtBlob.create({ data: { id: job.id, accountId: job.accountId, objectKey: await this.store.objects.content(job.accountId, source) } });
          await tx.petArtCall.update({ where: { id: job.id }, data: { status: 'returned', finishedAt: await this.clock(tx) } });
        });
      } else {
        source = await this.store.objects.get(job.accountId,(await db.petArtBlob.findUniqueOrThrow({ where: { id: job.id } })).objectKey);
      }
      let motion: Awaited<ReturnType<typeof petMotion>>;
      try { motion = await petMotion(source, true); } catch { throw new ArtFailure('ART_INVALID_FRAMES'); }
      await db.$transaction(async tx => {
        await this.companion.lock(tx, job.accountId);
        const current = await tx.petState.findUniqueOrThrow({ where: { petId: job.petId } });
        if (current.appearanceVersionId !== job.appearanceVersionId || !await petCanAct(tx, job.petId)) throw new ArtFailure('ART_OBSOLETE');
        const locked = await tx.generationJob.updateMany({ where: { id: job.id, status: 'processing', outputContentVersionId: null }, data: { status: 'ready' } });
        if (!locked.count) return;
        const id = await this.saveMotion(tx, job, job.appearanceVersionId, job.semanticKey, motion.idle, true, job.description.slice(0, 60), job.kind as 'action' | 'expression');
        await tx.petArtBlob.create({ data: { id, accountId: job.accountId, objectKey: await this.store.objects.content(job.accountId, motion.gif) } });
        await tx.petArtBlob.delete({ where: { id: job.id } });
        await tx.generationJob.update({ where: { id: job.id }, data: { outputContentVersionId: id, sourceHash: sha(source), error: null } });
        await tx.petState.update({ where: { petId: job.petId }, data: { capabilityVersion: { increment: 1 } } });
      });
    } catch (err) {
      if (!(err instanceof ArtFailure)) throw err;
      const status = err.code === 'ART_OBSOLETE' ? 'obsolete' : err.code === 'ART_DAILY_LIMIT' ? 'budget_blocked' : err.code === 'ART_UPSTREAM_UNKNOWN' ? 'unknown' : 'failed';
      await db.$transaction(async tx => {
        const changed = await tx.generationJob.updateMany({ where: { id: job.id, status: { in: ['queued', 'submitted', 'processing'] } }, data: { status, error: err.code } });
        if (changed.count && status !== 'unknown') await tx.petArtBlob.deleteMany({ where: { id: job.id, accountId: job.accountId } });
      });
    }
  }

  private async publish(job: PetArtJob, poster: Buffer, animation: Awaited<ReturnType<typeof petMotion>>) {
    return this.game.db.$transaction(async tx => {
      await this.companion.lock(tx, job.accountId);
      const now = await this.clock(tx);
      const current = await tx.petArtJob.findFirst({ where: { id: job.id, lease: job.lease, status: 'generating' }, select: { id: true } });
      if (!current || !await this.eligibleMonth(tx, job, now)) throw new ArtFailure('ART_OBSOLETE');
      await this.checkEvidence(tx, job);
      if (job.month === 1) await this.game.activateBirth(tx, job.accountId, job.petId, job.timezone, now, job.description);
      const life = await tx.petLifetime.findUniqueOrThrow({ where: { petId: job.petId } });
      const activate = life.month === job.month && await petCanAct(tx, job.petId, now);
      const row = activate ? await this.companion.ensure(tx, job.accountId, job.petId, sha(poster)) : null;
      const appearance = job.month === 1
        ? await tx.appearanceVersion.update({ where: { id: row!.appearanceVersionId }, data: { referenceHash: sha(poster) } })
        : await tx.appearanceVersion.create({ data: { petId: job.petId, version: job.month, referenceHash: sha(poster), status: activate ? 'active' : 'historical' } });
      const posterId = randomUUID(), gifId = randomUUID();
      await tx.petArtBlob.createMany({ data: [
        { id: posterId, accountId: job.accountId, objectKey: await this.store.objects.content(job.accountId, poster) },
        { id: gifId, accountId: job.accountId, objectKey: await this.store.objects.content(job.accountId, animation.gif) },
      ] });
      const baseContentId = await this.saveMotion(tx, job, appearance.id, 'rest', animation.idle, activate);
      await this.saveMotion(tx, job, appearance.id, 'eat', animation.eat, activate);
      if (activate && job.month > 1) {
        for (const semanticKey of Object.keys(ACTIVITIES).filter(key => key !== 'rest' && key !== 'eat')) {
          const id = randomUUID(), manifest = builtinManifest(id, appearance.id, semanticKey);
          await tx.contentVersion.create({ data: { id, appearanceVersionId: appearance.id, semanticKey, kind: 'action', label: manifest.label, manifest: json(manifest), capabilities: { create: { petId: job.petId, appearanceVersionId: appearance.id } } } });
        }
      }
      await tx.petArtEdition.create({ data: { appearanceVersionId: appearance.id, accountId: job.accountId, petId: job.petId, month: job.month, contentVersionId: baseContentId, posterId, gifId } });
      if (row) {
        if (row.appearanceVersionId !== appearance.id) await tx.appearanceVersion.update({ where: { id: row.appearanceVersionId }, data: { status: 'historical' } });
        await tx.petState.update({ where: { petId: job.petId }, data: { appearanceVersionId: appearance.id, capabilityVersion: { increment: 1 }, revision: { increment: 1 } } });
      }
      await tx.petArtJob.update({ where: { id: job.id }, data: { lease: null, status: 'ready', error: null, baseImage: null, actionSheet: null } });
    }, { timeout: 20_000 });
  }

  private async saveMotion(tx: Transaction, job: Pick<PetArtJob, 'accountId' | 'petId'>, appearanceVersionId: string, semanticKey: string, frames: Buffer[], enable: boolean, label: string = ACTIVITIES[semanticKey as keyof typeof ACTIVITIES]?.label ?? semanticKey, kind: 'action' | 'expression' = 'action') {
    const contentVersionId = randomUUID();
    const artifacts = frames.map(frame => ({ id: randomUUID(), sha256: sha(frame), bytes: frame.length, width: CELL, height: CELL }));
    const manifest: ContentManifest = {
      manifestVersion: 1, contentVersionId, appearanceVersionId, kind, semanticKey, label,
      playbackMode: 'loop', durationMs: DURATIONS.reduce((sum, value) => sum + value, 0), frameCount: frames.length, frameDurationsMs: DURATIONS,
      canvas: { width: CELL, height: CELL }, anchor: { x: .5, y: 232 / CELL, space: 'normalized' }, alphaMode: 'straight',
      renderer: { type: 'png_frames', minimumManifestVersion: 1 }, artifacts,
    };
    validateManifest(manifest);
    if (enable) await tx.petCapability.updateMany({ where: { petId: job.petId, appearanceVersionId, content: { semanticKey } }, data: { enabled: false } });
    await tx.contentVersion.create({ data: { id: contentVersionId, appearanceVersionId, semanticKey, kind, label: manifest.label, manifest: json(manifest), ...(enable ? { capabilities: { create: { petId: job.petId, appearanceVersionId } } } : {}), artifacts: { create: artifacts } } });
    await tx.petArtBlob.createMany({ data: await Promise.all(frames.map(async (frame, i) => ({ id: artifacts[i]!.id, accountId: job.accountId, objectKey: await this.store.objects.content(job.accountId, frame) }))) });
    return contentVersionId;
  }
}
