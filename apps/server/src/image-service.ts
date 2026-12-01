import { petCanAct, petIsAlive } from './pet-lifetime';
import { CALICO_APPEARANCE, imageAppearance, individualPoster } from './pet-art-assets';
import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChatTurn, ImageJob, MediaAsset, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import type { ImageJobView, MediaView, Postcards, ImageBudgetView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { Config } from './config';
import { databaseNow, Transaction } from './database';
import { GameService, Identity } from './service';
import { ApiError } from './errors';
import { digest, object } from './security';
import { ImageStore, uploadedBytes } from './image-store';
import { ImageProvider, ImageProviderError, ImageSize, validImageSize } from './seedream';

const processing = ['queued', 'submitted', 'saving'];
const json = (data: unknown) => data as Prisma.InputJsonValue;
const imageId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
export const mediaView = (a: MediaAsset): MediaView => ({ id: a.id, width: a.width, height: a.height, kind: a.kind as MediaView['kind'] });
export const imageJobView = (j: ImageJob & { image?: MediaAsset | null }): ImageJobView => ({ id: j.id, origin: j.origin as ImageJobView['origin'], status: j.status as ImageJobView['status'], prompt: j.prompt, referenceIds: j.referenceIds as string[], width: j.image?.width ?? j.width, height: j.image?.height ?? j.height, image: j.image && !j.image.deletedAt ? mediaView(j.image) : null, error: j.error, attempt: j.attempt });
const imageSizes: Record<string, ImageSize> = {
  '1:1': { width: 2048, height: 2048 }, '4:3': { width: 2368, height: 1776 }, '3:4': { width: 1776, height: 2368 },
  '16:9': { width: 2816, height: 1584 }, '9:16': { width: 1584, height: 2816 }, '3:2': { width: 2496, height: 1664 },
  '2:3': { width: 1664, height: 2496 }, '21:9': { width: 3136, height: 1344 },
};
const aspectSizes = { square: imageSizes['1:1'], landscape: imageSizes['4:3'], portrait: imageSizes['3:4'] };
function ratioSize(width: number, height: number): ImageSize {
  const ratio = width / height;
  if (!Number.isFinite(ratio) || ratio < 1 / 16 || ratio > 16 || width <= 0 || height <= 0) throw new ApiError(400, 'INVALID_IMAGE_SIZE', 'Choose an image ratio between 1:16 and 16:1');
  const preset = Object.entries(imageSizes).find(([key]) => { const [w, h] = key.split(':').map(Number); return Math.abs(w / h - ratio) < .00001; });
  if (preset) return preset[1];
  let w = Math.round(width * 1000), h = Math.round(height * 1000), a = w, b = h;
  while (b) { const remainder = a % b; a = b; b = remainder; }
  w /= a; h /= a;
  const scale = Math.floor(Math.sqrt(4194304 / (w * h)));
  const size = { width: w * scale, height: h * scale };
  if (!validImageSize(size)) throw new ApiError(400, 'INVALID_IMAGE_SIZE', 'Choose a supported image ratio');
  return size;
}
const negatedSize = (text: string, index: number) => /(?:不要|不用|别|不是|不想要|not\s*|no\s*)(?:用|做成|的|a\s*|an\s*)?\s*$/i.test(text.slice(Math.max(0, index - 20), index));
function explicitSize(text: string): ImageSize | undefined {
  const pixels = [...text.matchAll(/\b(\d{3,8})\s*[x×*]\s*(\d{3,8})\b/gi)].filter(m => !negatedSize(text, m.index!)).at(-1);
  if (pixels) {
    const size = { width: Number(pixels[1]), height: Number(pixels[2]) };
    if (!validImageSize(size)) throw new ApiError(400, 'INVALID_IMAGE_SIZE', 'Choose supported image dimensions');
    return size;
  }
  const ratios = [...text.matchAll(/(\d{1,5}(?:\.\d{1,3})?)\s*[:：/]\s*(\d{1,5}(?:\.\d{1,3})?)/g)].filter(m => {
    if (negatedSize(text, m.index!)) return false;
    const hint = text.slice(Math.max(0, m.index! - 20), m.index!);
    return Object.hasOwn(imageSizes, `${Number(m[1])}:${Number(m[2])}`) || /(?:比例|画幅|宽高比|aspect\s*ratio|ratio)[^\d]{0,10}$/i.test(hint);
  }).at(-1);
  if (ratios) return ratioSize(Number(ratios[1]), Number(ratios[2]));
  const words = [...text.matchAll(/正方形|方(?:图|形|幅)|square|横(?:图|版|幅|向)|landscape|horizontal|竖(?:图|版|幅|向)|portrait|vertical|手机壁纸/gi)].filter(m => !negatedSize(text, m.index!)).at(-1);
  if (words) return /正方|方|square/i.test(words[0]) ? aspectSizes.square : /横|landscape|horizontal/i.test(words[0]) ? aspectSizes.landscape : aspectSizes.portrait;
}
export function imageDimensions(userText: string, prompt: string, aspectRatio?: unknown): ImageSize {
  if (aspectRatio !== undefined && (typeof aspectRatio !== 'string' || !Object.hasOwn(aspectSizes, aspectRatio))) throw new ApiError(400, 'INVALID_IMAGE_SIZE', 'Choose square, landscape or portrait');
  const explicit = explicitSize(userText);
  if (explicit) return explicit;
  if (aspectRatio !== undefined) return aspectSizes[aspectRatio as keyof typeof aspectSizes];
  return explicitSize(prompt) ?? (/风景|全景|海边|山川|landscape|scenery|panorama/i.test(prompt) ? aspectSizes.landscape : aspectSizes.square);
}
export function explicitImageRequest(text: string) {
  if (/(?:不要|不用|别|无需).{0,12}(?:画|生图|生成|修改图片)|\b(?:don't|do not)\b.{0,20}(?:draw|generate|edit)/i.test(text)) return false;
  return /(?:^|请|帮我|给我|替我|麻烦|能不能|可以|我想要|我想请你|你)(?:.{0,8})(?:画(?:一|个|张|幅|出|下)|绘制|生图|生成.{0,8}(?:图|照片|插画)|修改.{0,8}(?:图|照片)|把.{0,60}(?:画成|改成|变成))|^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:draw|paint|generate|create|edit)\b/i.test(text.trim());
}
export function giftTopic(text: string) { return /风景|旅行|森林|海边|星空|花园|梦|故事|画面|想象|日落|下雪|春天|秋天|scenery|dream|story|garden|sunset/i.test(text); }

export class ImageService implements OnModuleInit, OnModuleDestroy {
  readonly store: ImageStore;
  private timer?: ReturnType<typeof setInterval>;
  private running = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private ticking = false;
  private stopped = false;
  private lastCleanup = 0;
  private lastFailure = 0;
  private report(phase: string, error: unknown) {
    if (Date.now() - this.lastFailure < 10000) return; this.lastFailure = Date.now();
    console.warn(JSON.stringify({ event: 'image_worker_error', phase, type: error instanceof Error ? error.name : 'unknown', code: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined }));
  }
  constructor(private game: GameService, private config: Config, public provider?: ImageProvider) { this.store = new ImageStore(config.mediaRoot ?? resolve('.data/pet-images'),config.cos); }
  get enabled() { return !!this.provider && !!this.config.images; }
  onModuleInit() { this.timer = setInterval(() => { void this.tick(); }, 1000); this.timer.unref(); }
  async onModuleDestroy() { this.stopped = true; clearInterval(this.timer); for (const r of this.running.values()) r.abort.abort(); await Promise.allSettled([...this.running.values()].map(r => r.done)); }
  async upload(identity: Identity, key: string, input: unknown) {
    const body = object(input, ['data']), bytes = uploadedBytes(body.data);
    const prepared = await this.store.normalize(bytes);
    let id: string | undefined;
    try {
      return await this.game.mutate(identity, key, 'image.upload', { digest: digest(bytes.toString('base64')) }, async tx => {
        const count = await tx.mediaAsset.count({ where: { accountId: identity.accountId, turnId: null, deletedAt: null, kind: 'upload' } });
        if (count >= 20) throw new ApiError(429, 'IMAGE_UPLOAD_LIMIT', 'Remove unused uploads before adding more');
        id = randomUUID();
        await this.store.save(id, prepared, identity.accountId);
        const asset = await tx.mediaAsset.create({ data: { id, accountId: identity.accountId, kind: 'upload', width: prepared.width, height: prepared.height, bytes: prepared.bytes } });
        return { status: 201, body: mediaView(asset) };
      });
    } catch (error) {
      // A lost commit response may still have published the metadata.
      if (id && !await this.game.db.mediaAsset.findUnique({ where: { id }, select: { id: true } })) {
        await this.store.remove(id, identity.accountId);
      }
      throw error;
    }
  }
  async bind(tx: Transaction, identity: Identity, turnId: string, ids: string[]) {
    if (ids.length > 4 || new Set(ids).size !== ids.length || ids.some(id => !imageId(id))) throw new ApiError(400, 'INVALID_IMAGE', 'Choose at most four images');
    const found = await tx.mediaAsset.findMany({ where: { id: { in: ids }, accountId: identity.accountId, deletedAt: null, turnId: null, kind: 'upload' } });
    if (found.length !== ids.length) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Image is missing or already attached');
    await tx.mediaAsset.updateMany({ where: { id: { in: ids } }, data: { turnId } });
  }
  async asset(identity: Identity, id: string) {
    if (!imageId(id)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid image id');
    const row = await this.game.db.mediaAsset.findFirst({ where: { id, deletedAt: null, accountId: identity.accountId, OR: [{ turnId: null }, { turn: { hidden: false } }] } });
    if (!row) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Image was not found');
    if (row.kind === 'postcard' && row.accountId && !await this.game.db.imageJob.findFirst({ where: { accountId: identity.accountId, imageId: row.id, origin: 'postcard', status: { not: 'cancelled' }, trip: { claimedAt: { not: null } } }, select: { id: true } })) {
      throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Image was not found');
    }
    return row;
  }
  async removeUpload(identity: Identity, key: string, id: string) {
    return this.game.mutate(identity, key, 'image.remove-upload', { id }, async tx => {
      const changed = await tx.mediaAsset.updateMany({ where: { id, accountId: identity.accountId, turnId: null, kind: 'upload', deletedAt: null }, data: { deletedAt: await databaseNow(tx) } });
      if (!changed.count) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Unused image was not found');
      return { status: 200, body: { id } };
    });
  }
  async annotate(turns: ChatTurn[], db: Transaction = this.game.db) {
    const ids = turns.map(t => t.id), assets = await db.mediaAsset.findMany({ where: { turnId: { in: ids }, kind: 'upload', deletedAt: null }, orderBy: { createdAt: 'asc' } });
    const jobs = await db.imageJob.findMany({ where: { turnId: { in: ids } }, include: { image: true } });
    return new Map(turns.map(t => [t.id, { images: assets.filter(a => a.turnId === t.id).map(mediaView), imageJob: jobs.find(j => j.turnId === t.id) ? imageJobView(jobs.find(j => j.turnId === t.id)!) : null }]));
  }
  async context(turns: ChatTurn[], accountId: string) {
    const rows = await this.game.db.mediaAsset.findMany({ where: { accountId, turnId: { in: turns.map(t => t.id) }, deletedAt: null, turn: { hidden: false } }, orderBy: { createdAt: 'desc' }, take: 12 });
    return rows.reverse().map(row => ({ id: row.id, turnId: row.turnId, kind: row.kind, load: () => this.store.read(row.id, row.turnId !== turns[0]?.id || row.kind !== 'upload', accountId) }));
  }
  private async references(tx: Transaction, turn: ChatTurn, accountId: string, ids: string[]) {
    const found = await tx.mediaAsset.findMany({ where: { id: { in: ids }, accountId, deletedAt: null, turn: { petId: turn.petId, hidden: false, epoch: turn.epoch } } });
    if (found.length !== ids.length) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Reference image is unavailable');
  }
  async fromTool(tx: Transaction, turn: ChatTurn, accountId: string, name: string, args: unknown) {
    const body = object(args, name === 'gift_image' ? ['prompt'] : ['prompt', 'referenceIds'], ['aspectRatio']);
    if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 2000 || body.prompt.includes('\0')) throw new ApiError(400, 'INVALID_INPUT', 'Invalid image prompt');
    const ids = body.referenceIds ?? [];
    if (!Array.isArray(ids) || ids.length > 4 || ids.some(id => !imageId(id)) || new Set(ids).size !== ids.length) throw new ApiError(400, 'INVALID_IMAGE', 'Invalid references');
    const existing = await tx.imageJob.findUnique({ where: { turnId: turn.id }, include: { image: true } });
    if (existing) return imageJobView(existing);
    if (name === 'generate_image' && !turn.imageIntent && !explicitImageRequest(turn.userText)) return { status: 'not_authorized', reason: '先使用 propose_image 提议，主人确认后再生成。' };
    if (name === 'gift_image') {
      if (await tx.mediaAsset.count({ where: { turnId: turn.id, kind: 'upload' } }) || !this.enabled || turn.imageIntent || explicitImageRequest(turn.userText) || !giftTopic(turn.userText) || turn.imageRoll >= 5) return { status: 'not_selected', reason: '本轮不主动生图，继续文字聊天。' };
      const day = (await databaseNow(tx)).toISOString().slice(0, 10);
      if (await tx.imageGift.findUnique({ where: { petId_day: { petId: turn.petId, day } } })) return { status: 'daily_limit', reason: '今天已经送过图片，继续文字聊天。' };
      await tx.imageGift.create({ data: { petId: turn.petId, day, turnId: turn.id } });
    }
    await this.references(tx, turn, accountId, ids as string[]);
    const proposed = name === 'propose_image';
    const size = imageDimensions(turn.userText, body.prompt, body.aspectRatio);
    const appearance = await imageAppearance(tx, turn.petId);
    const job = await tx.imageJob.create({ data: { accountId, petId: turn.petId, turnId: turn.id, epoch: turn.epoch, prompt: body.prompt.trim(), referenceIds: ids as string[], ...size, appearance,
      origin: proposed ? 'proposal' : name === 'gift_image' ? 'gift' : 'request', status: proposed ? 'proposed' : this.enabled ? 'queued' : 'failed', error: !proposed && !this.enabled ? 'IMAGE_GENERATION_NOT_CONFIGURED' : null } });
    await this.event(tx, job); return imageJobView(job);
  }
  private async event(tx: Transaction, job: ImageJob) {
    if (job.turnId) await tx.chatEvent.create({ data: { turnId: job.turnId, type: 'image', data: { jobId: job.id, status: job.status, error: job.error, width: job.width, height: job.height } } });
  }
  private async valid(tx: Transaction, job: ImageJob) {
    await this.game.lock(tx, job.accountId);
    const now = await databaseNow(tx);
    const trip = job.tripId ? await tx.trip.findUnique({ where: { id: job.tripId }, select: { returnAt: true, petId: true } }) : null;
    const eligible = trip && trip.returnAt <= now
      ? (!trip.petId || trip.petId === job.petId) && await petIsAlive(tx, job.petId, trip.returnAt)
      : await petCanAct(tx, job.petId, now);
    if (!eligible) {
      await tx.imageCharge.updateMany({ where: { jobId: job.id, attempt: job.attempt, status: 'reserved' }, data: { status: 'uncertain' } });
      await tx.imageJob.updateMany({ where: { id: job.id, attempt: job.attempt, status: { in: ['proposed', ...processing] } },
        data: { status: 'cancelled', imageId: null, resultUrl: null, error: trip ? 'TRIP_INTERRUPTED' : 'PET_LIFE_ENDED' } });
      return false;
    }
    if (!job.turnId) return true;
    await tx.$queryRaw`SELECT \`petId\` FROM \`ChatRoom\` WHERE \`petId\`=${job.petId} FOR UPDATE`;
    return !!await tx.chatTurn.findFirst({ where: { id: job.turnId, hidden: false, epoch: job.epoch!, room: { epoch: job.epoch! } } });
  }
  async control(identity: Identity, key: string, id: string, action: 'confirm' | 'retry' | 'cancel') {
    const result = await this.game.mutate(identity, key, 'image.' + action, { id }, async tx => {
      const job = await tx.imageJob.findFirst({ where: { id, accountId: identity.accountId, turn: { hidden: false } } });
      if (!job) throw new ApiError(404, 'IMAGE_JOB_NOT_FOUND', 'Image task was not found');
      if (!await this.valid(tx, job)) throw new ApiError(409, 'CHAT_CONTEXT_CHANGED', 'Context changed; send a new request');
      if (action === 'cancel') {
        if (['proposed', ...processing].includes(job.status)) { const updated = await tx.imageJob.update({ where: { id }, data: { status: 'cancelled', resultUrl: null } }); await this.event(tx, updated); }
      } else {
        if (!this.enabled) throw new ApiError(503, 'IMAGE_GENERATION_NOT_CONFIGURED', 'Image generation is not configured');
        if (action === 'confirm' && job.status !== 'proposed') return { status: 200, body: { id } };
        if (action === 'retry' && (!['failed', 'unknown'].includes(job.status) || !['request', 'proposal'].includes(job.origin))) throw new ApiError(409, 'IMAGE_NOT_RETRYABLE', 'Only explicitly requested failed images can be retried');
        const updated = await tx.imageJob.update({ where: { id }, data: { status: 'queued', error: null, resultUrl: null, nextAt: await databaseNow(tx), saveAttempts: 0, ...(action === 'retry' ? { attempt: { increment: 1 } } : {}) } }); await this.event(tx, updated);
      }
      return { status: 200, body: { id } };
    });
    if (action === 'cancel') this.running.get(id)?.abort.abort(); return result;
  }
  async cancelContext(tx: Transaction, petId: string, removedTurnId?: string) {
    const removed = removedTurnId ? await tx.mediaAsset.findMany({ where: { turnId: removedTurnId, deletedAt: null } }) : [];
    if (removed.length) await tx.mediaAsset.updateMany({ where: { id: { in: removed.map(a => a.id) } }, data: { deletedAt: await databaseNow(tx) } });
    await tx.imageJob.updateMany({ where: { petId, turnId: { not: null }, status: { in: ['proposed', ...processing] } }, data: { status: 'cancelled', resultUrl: null, error: 'CHAT_CONTEXT_CHANGED' } });
    if (removedTurnId) await tx.imageJob.updateMany({ where: { turnId: removedTurnId }, data: { prompt: '', referenceIds: [], resultUrl: null, status: 'cancelled' } });
  }
  async budget(): Promise<ImageBudgetView> {
    const now = await databaseNow(this.game.db), day = now.toISOString().slice(0, 10);
    return { enabled: this.enabled, limitFen: this.config.images?.dailyBudgetFen ?? 1000, usedFen: (await this.game.db.imageBudget.findUnique({ where: { day } }))?.usedFen ?? 0, resetsAt: new Date(Date.parse(day) + 86400000).toISOString() };
  }
  async postcards(identity: Identity, before?: string): Promise<Postcards> {
    const prior = before ? await this.game.db.imageJob.findFirst({ where: { id: before, accountId: identity.accountId, origin: 'postcard', status: { not: 'cancelled' }, trip: { claimedAt: { not: null } } } }) : null;
    if (before && !prior) throw new ApiError(404, 'IMAGE_JOB_NOT_FOUND', 'Postcard was not found');
    const jobs = await this.game.db.imageJob.findMany({ where: { accountId: identity.accountId, origin: 'postcard', status: { not: 'cancelled' }, trip: { claimedAt: { not: null } }, ...(prior ? { OR: [{ createdAt: { lt: prior.createdAt } }, { createdAt: prior.createdAt, id: { lt: prior.id } }] } : {}) }, include: { image: true, trip: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30 });
    return { items: jobs.map(j => ({ tripId: j.tripId!, destinationId: j.destination!, theme: j.theme!, createdAt: j.createdAt.toISOString(), claimed: !!j.trip?.claimedAt, job: imageJobView(j) })), before: jobs.length === 30 ? jobs.at(-1)!.id : null };
  }
  private async fallback(tx: Transaction, job: ImageJob, error: string, unknown = false) {
    if (!await this.valid(tx, job)) return;
    const current = await tx.imageJob.findUniqueOrThrow({ where: { id: job.id } });
    if (current.status === 'cancelled' || current.attempt !== job.attempt) return;
    const image = job.origin === 'postcard' ? await tx.mediaAsset.findFirst({ where: { kind: 'postcard', accountId: job.accountId, deletedAt: null, destination: job.destination, appearance: job.appearance, theme: job.theme, style: job.style }, orderBy: { createdAt: 'desc' } }) : null;
    const updated = await tx.imageJob.update({ where: { id: job.id }, data: { status: job.origin === 'postcard' ? 'fallback' : unknown ? 'unknown' : 'failed', error, resultUrl: null, imageId: image?.id } });
    await this.event(tx, updated);
  }
  async chatPortrait(petId: string) {
    const appearance = await imageAppearance(this.game.db, petId);
    return this.petReference(petId, appearance);
  }
  private async petReference(petId: string, appearance: string | null) {
    if (appearance?.startsWith('individual:')) {
      const png = await individualPoster(this.game.db, petId, appearance.slice('individual:'.length), this.store.objects);
      if (!png || (await sharp(png).metadata()).format !== 'png') return null;
      return png;
    }
    if (appearance !== CALICO_APPEARANCE || !this.config.images) return null;
    return (await this.store.normalize(await readFile(this.config.images.referencePath))).data;
  }
  private async dispatch(original: ImageJob, abort: AbortController) {
    let references: Buffer[];
    let referenceError = 'PET_IMAGE_REFERENCE_UNAVAILABLE';
    try {
      if (!this.config.images) throw new Error('Image generation unavailable');
      let appearance = original.appearance;
      // A chat job predating appearance keys is only identifiable if its pet is still the built-in calico.
      if (!appearance && original.turnId && await imageAppearance(this.game.db, original.petId) === CALICO_APPEARANCE) appearance = CALICO_APPEARANCE;
      const pet = await this.petReference(original.petId, appearance);
      if (!pet) throw new Error('Pet portrait unavailable');
      referenceError = 'IMAGE_REFERENCE_UNAVAILABLE';
      references = [pet, ...await Promise.all((original.referenceIds as string[]).map(id => this.store.read(id,false,original.accountId)))];
    } catch {
      await this.game.db.$transaction(async tx => { const j = await tx.imageJob.findUniqueOrThrow({ where: { id: original.id } }); if (j.status === 'queued' && j.attempt === original.attempt) await this.fallback(tx, j, this.enabled ? referenceError : 'IMAGE_GENERATION_NOT_CONFIGURED'); }); return;
    }
    const job = await this.game.db.$transaction(async tx => {
      if (!await this.valid(tx, original)) return null;
      const current = await tx.imageJob.findUniqueOrThrow({ where: { id: original.id } });
      if (current.status !== 'queued' || current.attempt !== original.attempt) return null;
      if (!this.enabled) { await this.fallback(tx, current, 'IMAGE_GENERATION_NOT_CONFIGURED'); return null; }
      const config = this.config.images!, day = (await databaseNow(tx)).toISOString().slice(0, 10);
      await tx.$queryRaw`SELECT name FROM TransactionLock WHERE name='image' FOR UPDATE`;
      const budget = await tx.imageBudget.upsert({ where: { day }, create: { day }, update: {} });
      if (budget.usedFen + config.unitPriceFen > config.dailyBudgetFen) { await this.fallback(tx, current, 'IMAGE_BUDGET_EXHAUSTED'); return null; }
      await tx.imageBudget.update({ where: { day }, data: { usedFen: { increment: config.unitPriceFen } } });
      await tx.imageCharge.create({ data: { jobId: current.id, attempt: current.attempt, day, amountFen: config.unitPriceFen } });
      const updated = await tx.imageJob.update({ where: { id: current.id }, data: { status: 'submitted', model: config.model, submittedAt: await databaseNow(tx) } }); await this.event(tx, updated); return updated;
    });
    if (!job) return;
    try {
      const directions = ['基于第一张参考图里的这只宠物作画，让它作为清晰可见的主角出现在画面中。保留它的物种、脸型、耳形、配色、花纹位置、身体比例和尾巴等可辨认的特征。'];
      if ((job.referenceIds as string[]).length) directions.push('第二张起只借用所需的姿势、构图、场景、道具或画风。逐处对照第一张图画主角的脸和身体，其他动物身上的斑纹、印记、颜色和肢体都留在原图。');
      directions.push('请画这只宠物参与下面的场景。文字描述与图一外貌冲突时，以图一为准。', job.prompt);
      const prompt = directions.join('\n');
      const result = await this.provider!.generate({ prompt, references, size: { width: job.width, height: job.height }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(120000)]) });
      await this.game.db.$transaction(async tx => {
        const valid = await this.valid(tx, job), current = await tx.imageJob.findUniqueOrThrow({ where: { id: job.id } });
        await tx.imageCharge.updateMany({ where: { jobId: job.id, attempt: job.attempt, status: { in: ['reserved', 'uncertain'] } }, data: { status: 'charged' } });
        if (!valid || current.status !== 'submitted' || current.attempt !== job.attempt) return;
        const updated = await tx.imageJob.update({ where: { id: job.id }, data: { status: 'saving', resultUrl: result.url, nextAt: await databaseNow(tx) } }); await this.event(tx, updated);
      });
    } catch (error) {
      const noCharge = error instanceof ImageProviderError && error.noCharge;
      await this.game.db.$transaction(async tx => {
        await this.valid(tx, job);
        const current = await tx.imageJob.findUniqueOrThrow({ where: { id: job.id } });
        const charge = await tx.imageCharge.findUniqueOrThrow({ where: { jobId_attempt: { jobId: job.id, attempt: job.attempt } } });
        if (charge.status === 'reserved' || (charge.status === 'uncertain' && noCharge)) {
          await tx.imageCharge.update({ where: { jobId_attempt: { jobId: job.id, attempt: job.attempt } }, data: { status: noCharge ? 'released' : 'uncertain' } });
          if (noCharge) { await tx.$queryRaw`SELECT name FROM TransactionLock WHERE name='image' FOR UPDATE`; await tx.imageBudget.update({ where: { day: charge.day }, data: { usedFen: { decrement: charge.amountFen } } }); }
        }
        if (current.status === 'submitted' && current.attempt === job.attempt) await this.fallback(tx, current, error instanceof ImageProviderError ? error.code : 'IMAGE_RESULT_UNKNOWN', !noCharge);
      });
    }
  }
  private async save(job: ImageJob, abort: AbortController) {
    try {
      if (!this.provider || !job.resultUrl) throw new Error('No result');
      const source = await this.store.normalize(await this.provider.download(job.resultUrl, AbortSignal.any([abort.signal, AbortSignal.timeout(30000)])), Math.max(job.width, job.height));
      // Keep the pre-announced canvas even if the provider returns a different aspect; preserve all artwork.
      const encoded = source.width === job.width && source.height === job.height ? source.data : await sharp(source.data).resize(job.width, job.height, { fit: 'contain', background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
      const data = { data: encoded, width: job.width, height: job.height, bytes: encoded.length };
      await this.store.save(job.id, data, job.accountId);
      const published = await this.game.db.$transaction(async tx => {
        const valid = await this.valid(tx, job), current = await tx.imageJob.findUniqueOrThrow({ where: { id: job.id } });
        if (!valid || current.status !== 'saving' || current.attempt !== job.attempt) return false;
        const shared = job.origin === 'postcard';
        const asset = await tx.mediaAsset.create({ data: { id: job.id, accountId: job.accountId, turnId: job.turnId, kind: shared ? 'postcard' : 'chat', width: data.width, height: data.height, bytes: data.bytes, ...(shared ? { destination: job.destination, appearance: job.appearance, theme: job.theme, style: job.style } : {}) } });
        const updated = await tx.imageJob.update({ where: { id: job.id }, data: { status: 'completed', imageId: asset.id, resultUrl: null } }); await this.event(tx, updated); return true;
      });
      if (!published && !await this.game.db.mediaAsset.findFirst({ where: { id: job.id, deletedAt: null } })) await this.store.remove(job.id,job.accountId);
    } catch {
      await this.game.db.$transaction(async tx => {
        await this.valid(tx, job);
        const current = await tx.imageJob.findUniqueOrThrow({ where: { id: job.id } });
        if (current.status !== 'saving' || current.attempt !== job.attempt) return;
        if (job.saveAttempts >= 7) await this.fallback(tx, current, 'IMAGE_SAVE_FAILED');
        else await tx.imageJob.update({ where: { id: job.id }, data: { saveAttempts: { increment: 1 }, nextAt: new Date(Date.now() + Math.min(300000, 1000 * 2 ** job.saveAttempts)) } });
      });
    }
  }
  async tick() {
    if (this.ticking || this.stopped) return; this.ticking = true;
    try {
      for (const [id, run] of this.running) { const row = await this.game.db.imageJob.findUnique({ where: { id } }); if (row?.status === 'cancelled') run.abort.abort(); }
      const stranded = await this.game.db.imageJob.findMany({ where: { status: 'submitted', submittedAt: { lt: new Date(Date.now() - 130000) }, id: { notIn: [...this.running.keys()] } }, take: 20 });
      for (const job of stranded) await this.game.db.$transaction(async tx => {
        await this.valid(tx, job); const current = await tx.imageJob.findUniqueOrThrow({ where: { id: job.id } });
        if (current.status !== 'submitted' || current.attempt !== job.attempt) return;
        await tx.imageCharge.updateMany({ where: { jobId: job.id, attempt: job.attempt, status: 'reserved' }, data: { status: 'uncertain' } });
        await this.fallback(tx, current, 'IMAGE_RESULT_UNKNOWN', true);
      });
      const jobs = await this.game.db.imageJob.findMany({ where: { status: { in: ['queued', 'saving'] }, nextAt: { lte: new Date() }, id: { notIn: [...this.running.keys()] } }, orderBy: { createdAt: 'asc' }, take: Math.max(0, 2 - this.running.size) });
      for (const job of jobs) {
        const abort = new AbortController();
        const done = (job.status === 'saving' ? this.save(job, abort) : this.dispatch(job, abort)).catch(error => this.report(job.status, error)).finally(() => this.running.delete(job.id));
        this.running.set(job.id, { abort, done });
      }
      if (Date.now() - this.lastCleanup > 60000) { this.lastCleanup = Date.now(); await this.cleanup(); }
    } catch (error) { this.report('tick', error); }
    finally { this.ticking = false; }
  }
  private async cleanup() {
    await this.game.db.mediaAsset.updateMany({ where: { kind: 'upload', turnId: null, deletedAt: null, createdAt: { lt: new Date(Date.now() - 86400000) } }, data: { deletedAt: new Date() } });
    const deleted = await this.game.db.mediaAsset.findMany({ where: { deletedAt: { not: null }, purgedAt: null }, take: 100 });
    for (const row of deleted) {
      await this.store.remove(row.id, row.accountId!);
      await this.game.db.mediaAsset.update({ where: { id: row.id }, data: { purgedAt: new Date() } });
    }
    if (this.config.cos) return;
    const kept = await this.game.db.mediaAsset.findMany({ where: { deletedAt: null }, select: { id: true } });
    await this.store.cleanOrphans(new Set(kept.map(r => r.id)), Date.now() - 86400000);
  }
}
