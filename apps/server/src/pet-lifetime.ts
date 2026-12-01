import { createHash } from 'node:crypto';
import { Prisma, type PetLifetime } from '@prisma/client';
import type { PetLifetimeView, LifetimeCareRequest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { databaseNow, type Transaction } from './database';
import { ApiError } from './errors';
import { advanceBody, birthPillars, HOUR, lifeStage, monthBoundary } from './lifetime-rules';
import { stopRoomAction } from './life-executor';
import type { CatState } from './cat-life';
import type { GameService, Identity } from './service';
import { queueMonthlyArt } from './pet-birth';
import { closeLifeEvents, settleStoryDeadlines } from './life-events';
import { knownTemperament, recordTemperament, traitsOf } from './pet-temperament';

const json = (v: unknown) => v as Prisma.InputJsonValue;

export function isLifetimeCohort(accountId: string, percent: number) {
  return createHash('sha256').update('wanpet-lifetime:' + accountId).digest().readUInt32BE(0) % 100 < percent;
}

export function visualMotifs(memories: string[]): string[] {
  const details: [RegExp, string][] = [[/毯子|软毯|blanket/i, '依恋软毯'], [/看雨|探雨|听雨/, '常在窗边听雨'],
    [/晒太阳|日光浴|sunbath/i, '喜欢朝向阳光'], [/探头|好奇地|探索/, '习惯探头观察'], [/躲在|怕雷|害怕雷/, '习惯蜷起身体']];
  return details.filter(([test]) => memories.some(text => test.test(text))).map(([, motif]) => motif);
}

export async function createLifetime(tx: Transaction, petId: string, at: Date, zone: string, origin: 'birth' | 'legacy', initialPortions = 3, temperament?: Record<string,number>) {
  const row = await tx.petLifetime.create({ data: {
    petId, origin, bornAt: at, birthTimezone: zone, anniversaryAt: monthBoundary(at, zone, 12),
    birthPillars: origin === 'birth' ? birthPillars(at, zone) : Prisma.DbNull,
    nextAt: new Date(+at + HOUR), portions: initialPortions,
  } });
  if (temperament) await recordTemperament(tx, petId, at, temperament);
  await tx.petLifeMonth.create({ data: { petId, month: 1, startedAt: at, profile: json({ stage: lifeStage(1), evidenceIds: [], ...(temperament ? { temperament } : {}), ...(row.birthPillars ? { birthPillars: row.birthPillars } : {}) }) } });
  return row;
}

export async function petIsAlive(tx: Transaction, petId: string, now?: Date): Promise<boolean> {
  const row = await tx.petLifetime.findUnique({ where: { petId } });
  if (!row) return true;
  if (row.diedAt) return !!now && +row.diedAt > +now;
  const at = now ?? await databaseNow(tx);
  return +at < +row.nextAt || !advanceBody(row, at).diedAt;
}

// Used by the indexed worker queries below. p and u are the Pet and Player aliases.
// A legacy save without a selection is unambiguous only when it contains exactly one pet.
export const activePetPredicate = Prisma.sql`(u."activePetId" = p.id OR (u."activePetId" IS NULL AND NOT EXISTS (
  SELECT 1 FROM "Pet" sibling WHERE sibling."playerId" = p."playerId" AND sibling.id <> p.id)))`;

export async function petIsActive(tx: Transaction, petId: string) {
  const [result] = await tx.$queryRaw<Array<{ active: boolean }>>`SELECT EXISTS(
    SELECT 1 FROM "Pet" p JOIN "Player" u ON u.id = p."playerId" WHERE p.id = ${petId}::uuid AND ${activePetPredicate}) AS active`;
  return result?.active === true;
}

async function livingActionStatus(tx: Transaction, petId: string, now?: Date) {
  if (!await petIsActive(tx, petId)) return 'inactive';
  const life = await tx.petLifetime.findUnique({ where: { petId } });
  if (!life) return 'living';
  if (life.diedAt) return 'ended';
  const at = now ?? await databaseNow(tx);
  return at < life.nextAt || !advanceBody(life, at).diedAt ? 'living' : 'ended';
}
export async function petCanAct(tx: Transaction, petId: string, now?: Date) {
  return await livingActionStatus(tx, petId, now) === 'living';
}
export async function assertPetAlive(tx: Transaction, petId: string, now?: Date) {
  const status = await livingActionStatus(tx, petId, now);
  if (status === 'inactive') throw new ApiError(409, 'PET_NOT_ACTIVE', 'Pet is not the active companion');
  if (status === 'ended') throw new ApiError(409, 'PET_LIFE_ENDED', 'This pet has passed away');
}

async function activePet(tx: Transaction, accountId: string, petId: string) {
  const player = await tx.player.findUnique({ where: { accountId }, select: { id: true, activePetId: true, pets: { select: { id: true }, take: 2 } } });
  const active = player?.activePetId ?? (player?.pets.length === 1 ? player.pets[0]!.id : null);
  if (!player || active !== petId) throw new ApiError(404, 'PET_NOT_FOUND', 'Pet was not found');
  return player;
}

/** Caller holds the account lock. Past-month snapshots store evidence IDs so withdrawn text is never copied. */
export async function settleLifetime(tx: Transaction, row: PetLifetime, at: Date) {
  if (row.diedAt || +row.nextAt > +at) return row;
  const { changes, ...body } = advanceBody(row, at);
  if (changes.length) await tx.petCareLedger.createMany({ data: changes.map(change => ({ petId: row.petId, ...change })) });
  let month = row.month;
  let boundary = monthBoundary(row.bornAt, row.birthTimezone, month);
  while (month < 12 && +boundary <= +at && (!body.diedAt || +boundary < +body.diedAt)) {
    month++;
    await settleStoryDeadlines(tx, row.petId, boundary);
    const pet = await tx.pet.findUniqueOrThrow({ where: { id: row.petId }, select: { player: { select: { accountId: true } } } });
    const temperament = await knownTemperament(tx, row.petId, boundary);
    const evidence = await tx.memoryEntry.findMany({ where: { petId: row.petId, status: 'active', updatedAt: { lte: boundary } }, select: { id: true, text: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 24 });
    await tx.petLifeMonth.create({ data: { petId: row.petId, month, startedAt: boundary, profile: json({
      stage: lifeStage(month), temperament,
      evidenceIds: evidence.map(entry => entry.id),
      visualMotifs: visualMotifs(evidence.map(entry => entry.text)),
    }) } });
    await queueMonthlyArt(tx, pet.player.accountId, row.petId, month);
    boundary = monthBoundary(row.bornAt, row.birthTimezone, month);
  }
  const nextAt = new Date(Math.min(+row.bornAt + (body.settledHours + 1) * HOUR, +boundary, +row.anniversaryAt));
  if (!body.diedAt) await settleStoryDeadlines(tx, row.petId, at);
  const saved = await tx.petLifetime.update({ where: { petId: row.petId }, data: { ...body, month, nextAt } });
  if (body.diedAt) {
    const petId = row.petId, atDeath = body.diedAt;
    await closeLifeEvents(tx, petId, atDeath);
    await stopRoomAction(tx, petId, +atDeath, 'PET_LIFE_ENDED');
    await tx.chatTurn.updateMany({ where: { petId, status: { in: ['queued','running'] } }, data: { status: 'cancelled', error: 'PET_LIFE_ENDED' } });
    await tx.petUtteranceJob.updateMany({ where: { run: { petId }, status: { in: ['queued','generating'] } }, data: { status: 'cancelled', error: 'PET_LIFE_ENDED', context: Prisma.DbNull, finishedAt: atDeath } });
    await tx.imageCharge.updateMany({ where: { status: 'reserved', job: { petId, status: 'submitted', OR: [{ turnId: { not: null } }, { trip: { returnAt: { gte: atDeath } } }] } }, data: { status: 'uncertain' } });
    // A pre-rendered card is awarded only when the pet completed this trip before death.
    await tx.imageJob.updateMany({ where: { petId, origin: 'postcard', trip: { returnAt: { gte: atDeath } } },
      data: { status: 'cancelled', error: 'TRIP_INTERRUPTED', imageId: null, resultUrl: null } });
    await tx.imageJob.updateMany({ where: { petId, turnId: { not: null }, status: { in: ['proposed','queued','submitted','saving'] } },
      data: { status: 'cancelled', error: 'PET_LIFE_ENDED', resultUrl: null } });
  }
  return saved;
}

export async function loadSettledLifetime(tx: Transaction, petId: string, at: Date) {
  const row = await tx.petLifetime.findUnique({ where: { petId } });
  return row ? settleLifetime(tx, row, at) : null;
}

/** Bring the legacy body/food presentation in line with the authoritative living body. */
export function applyLifetimeVitals(state: CatState, life: PetLifetime | null) {
  if (!life) return;
  // The v3 room protocol displays up to three visible bowl portions; the pantry can hold more.
  state.facilities.food.portions = Math.min(3, life.portions);
  state.needs.hunger = 1 - life.fullnessUnits / 10000;
}

export async function projectLifetime(tx: Transaction, petId: string, state: CatState, at: Date) {
  const life = await loadSettledLifetime(tx, petId, at);
  applyLifetimeVitals(state, life);
  return life;
}

export async function consumeLifetimeMeal(tx: Transaction, petId: string, life: PetLifetime, at: Date) {
  if (life.diedAt || life.portions < 1) throw new ApiError(409, 'NO_FOOD', 'Food is unavailable');
  await tx.petLifetime.update({ where: { petId }, data: { portions: { decrement: 1 }, fullnessUnits: Math.min(10000, life.fullnessUnits + 2500) } });
  await tx.petCareLedger.create({ data: { petId, at, quantity: -1, source: 'meal' } });
}

/** Used by event settlement as well as the care endpoint, inside their account-locked transaction. */
export async function stockLifetimeFood(tx: Transaction, accountId: string, petId: string, portions: number, at: Date) {
  if (!Number.isSafeInteger(portions) || portions < 1 || portions > 100) return false;
  const player = await activePet(tx, accountId, petId);
  const existing = await tx.petLifetime.findUnique({ where: { petId } });
  if (!existing || (await settleLifetime(tx, existing, at)).diedAt) return false;
  const spent = await tx.inventory.updateMany({ where: { playerId: player.id, itemId: 'test_food', quantity: { gte: portions } }, data: { quantity: { decrement: portions } } });
  if (!spent.count) return false;
  await tx.petLifetime.update({ where: { petId }, data: { portions: { increment: portions } } });
  await tx.petCareLedger.create({ data: { petId, source: 'stock', at, quantity: portions } });
  await tx.player.update({ where: { id: player.id }, data: { revision: { increment: 1 } } });
  return true;
}

export class LifetimeService {
  constructor(private game: GameService, private legacyPercent = 100, private readonly clock = databaseNow) {}
  private async load(tx: Transaction, accountId: string, petId: string, at: Date) {
    const player = await activePet(tx, accountId, petId);
    let lifetime = await tx.petLifetime.findUnique({ where: { petId } });
    if (!lifetime) {
      if (!isLifetimeCohort(accountId, this.legacyPercent)) throw new ApiError(409, 'LEGACY_LIFE_NOT_ENROLLED', 'Legacy lifetime migration is not enabled for this pet');
      const [env, state, oldState, profile] = await Promise.all([
        tx.environmentPreference.findUnique({ where: { accountId } }),
        tx.petState.findUnique({ where: { petId } }), tx.petLife.findUnique({ where: { petId } }),
        tx.petProfile.findUnique({ where: { petId } }),
      ]);
      const prior = (state?.state ?? oldState?.state) as { facilities?: { food?: { portions?: number } } } | null;
      const portions = prior?.facilities?.food?.portions;
      // Enrolment can attest to an existing saved observation; an untouched old save has none.
      const observed = [profile && { at: profile.updatedAt, traits: traitsOf(profile.temperament) },
        ...[state, oldState].map(row => row && { at: row.updatedAt, traits: traitsOf((row.state as { temperament?: unknown } | null)?.temperament) })]
        .filter(row => row && row.at <= at && row.traits).sort((a, b) => +b!.at - +a!.at)[0];
      const temperament = profile && profile.updatedAt <= at ? traitsOf(profile.temperament) : observed?.traits;
      lifetime = await createLifetime(tx, petId, at, env?.timezone ?? 'UTC', 'legacy', Number.isInteger(portions) ? Math.max(0, Math.min(3, portions!)) : 3, temperament ?? undefined);
    }
    return { player, row: await settleLifetime(tx, lifetime, at) };
  }
  private async view(tx: Transaction, row: PetLifetime, playerId: string, at: Date): Promise<PetLifetimeView> {
    const [months, food] = await Promise.all([
      tx.petLifeMonth.findMany({ where: { petId: row.petId }, orderBy: { month: 'asc' }, select: { month: true, startedAt: true } }),
      tx.inventory.findUnique({ where: { playerId_itemId: { playerId, itemId: 'test_food' } } }),
    ]);
    return { petId: row.petId, bornAt: row.bornAt.toISOString(), origin: row.origin as PetLifetimeView['origin'],
      birthTimezone: row.birthTimezone, birthPillars: Array.isArray(row.birthPillars) ? row.birthPillars as string[] : null,
      anniversaryAt: row.anniversaryAt.toISOString(), serverNow: at.toISOString(), month: row.month, stage: lifeStage(row.month),
      diedAt: row.diedAt?.toISOString() ?? null, deathReason: row.deathReason as PetLifetimeView['deathReason'],
      health: row.health, fullness: row.fullnessUnits / 100, portions: row.portions, inventoryFood: food?.quantity ?? 0,
      nextForageAt: row.nextForageAt?.toISOString() ?? null, nextTendAt: row.nextTendAt?.toISOString() ?? null,
      months: months.map(m => ({ month: m.month, startedAt: m.startedAt.toISOString(), stage: lifeStage(m.month) })),
    };
  }
  async get(identity: Identity, petId: string) {
    return this.game.db.$transaction(async tx => {
      await this.game.lock(tx, identity.accountId);
      await this.game.validateSession(tx, identity);
      const at = await databaseNow(tx), { row, player } = await this.load(tx, identity.accountId, petId, at);
      return this.view(tx, row, player.id, at);
    });
  }
  async care(identity: Identity, petId: string, key: string, input: LifetimeCareRequest) {
    return this.game.mutate(identity, key, 'lifetime.care', { petId, ...input }, async tx => {
      const at = await databaseNow(tx), { row, player } = await this.load(tx, identity.accountId, petId, at);
      if (row.diedAt) throw new ApiError(409, 'PET_LIFE_ENDED', 'This pet has passed away');
      if (input.action === 'stock') {
        if (!await stockLifetimeFood(tx, identity.accountId, petId, input.portions, at)) throw new ApiError(409, 'INSUFFICIENT_INVENTORY', 'Not enough food');
      } else if (input.action === 'tend') {
        if (row.health >= 100 || (row.nextTendAt && +row.nextTendAt > +at)) throw new ApiError(409, 'CARE_NOT_NEEDED', 'Care is not available now');
        const restored = Math.min(30, 100 - row.health);
        await tx.petLifetime.update({ where: { petId }, data: { health: { increment: restored }, nextTendAt: new Date(+at + 6 * HOUR) } });
        await tx.petCareLedger.create({ data: { petId, at, quantity: restored, source: 'tend' } });
      } else {
        if (row.nextForageAt && +row.nextForageAt > +at) throw new ApiError(409, 'FORAGE_NOT_READY', 'Supplies have already been gathered');
        await tx.petLifetime.update({ where: { petId }, data: { nextForageAt: new Date(+at + 12 * HOUR), portions: { increment: 1 } } });
        await tx.petCareLedger.create({ data: { petId, at, quantity: 1, source: 'forage' } });
      }
      const fresh = await tx.petLifetime.findUniqueOrThrow({ where: { petId } });
      return { status: 200, body: await this.view(tx, fresh, player.id, at) };
    });
  }
  async tick(accountId?: string) {
    const now = await this.clock(this.game.db);
    const due = await this.game.db.$queryRaw<Array<{ petId: string }>>`SELECT l."petId" FROM "PetLifetime" l
      JOIN "Pet" p ON p.id = l."petId" JOIN "Player" u ON u.id = p."playerId" WHERE l."diedAt" IS NULL
      AND l."nextAt" <= ${now} AND ${activePetPredicate} ${accountId ? Prisma.sql`AND u."accountId" = ${accountId}::uuid` : Prisma.empty} ORDER BY l."nextAt" LIMIT 64`;
    for (const { petId } of due) {
      await this.game.db.$transaction(async tx => {
        const pet = await tx.pet.findUniqueOrThrow({ where: { id: petId }, select: { player: { select: { accountId: true } } } });
        await this.game.lock(tx, pet.player.accountId);
        if (!await petIsActive(tx, petId)) return;
        await settleLifetime(tx, await tx.petLifetime.findUniqueOrThrow({ where: { petId } }), await this.clock(tx));
      });
    }
  }
}
