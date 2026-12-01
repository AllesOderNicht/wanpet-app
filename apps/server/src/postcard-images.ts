import { imageAppearance } from './pet-art-assets';
import { randomInt } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Transaction } from './database';
export const POSTCARD_STYLE = 'watercolor-calico-v1';

/** Caller holds the account lock. Cancelling delivery does not confirm or refund a provider charge. */
export async function cancelInterruptedPostcards(tx: Transaction, where: Prisma.ImageJobWhereInput) {
  const jobs = await tx.imageJob.findMany({
    where: { ...where, origin: 'postcard' },
    select: { id: true, attempt: true },
  });
  if (!jobs.length) return;
  await tx.imageJob.updateMany({ where: { id: { in: jobs.map(job => job.id) } }, data: { status: 'cancelled', error: 'TRIP_INTERRUPTED', imageId: null, resultUrl: null } });
  await tx.imageCharge.updateMany({
    where: { status: 'reserved', OR: jobs.map(({ id, attempt }) => ({ jobId: id, attempt })) },
    data: { status: 'uncertain' },
  });
}

export async function planPostcard(tx: Transaction, input: { tripId: string; accountId: string; petId: string; speciesId: string; destination: string; theme: string }, roll = randomInt(100), generationEnabled = true) {
  const appearance = await imageAppearance(tx, input.petId, input.speciesId);
  const fresh = roll < 10 && generationEnabled;
  const image = fresh || !appearance ? null : await tx.mediaAsset.findFirst({ where: { kind: 'postcard', deletedAt: null, accountId: input.accountId, destination: input.destination, appearance, theme: input.theme, style: POSTCARD_STYLE }, orderBy: { createdAt: 'desc' } });
  const scenery = input.theme === 'test_postcard_stream' ? '林间溪流' : input.theme === 'test_postcard_meadow' ? '森林边的草地' : '森林小径';
  return tx.imageJob.create({ data: { accountId: input.accountId, petId: input.petId, tripId: input.tripId, origin: 'postcard',
    destination: input.destination, theme: input.theme, appearance, style: POSTCARD_STYLE,
    status: fresh ? 'queued' : image ? 'completed' : 'fallback', imageId: image?.id,
    prompt: `画一张原创清透水彩旅行明信片，让这只宠物以自然的姿态出现在${scenery}的前景，周围画出目的地风景。光线柔和，画面留白，无文字、无人名、无标志。` } });
}
