import type { PetProfileView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { Transaction } from './database';

export type Temperament = PetProfileView['temperament'];
export function traitsOf(input: unknown): Temperament | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { curiosity, sociability, sensitivity } = input as Record<string,unknown>;
  const trait = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
  return trait(curiosity) && trait(sociability) && trait(sensitivity) ? { curiosity, sociability, sensitivity } : null;
}

export async function knownTemperament(tx: Transaction, petId: string, at: Date) {
  const row = await tx.petTemperamentSnapshot.findFirst({ where: { petId, effectiveAt: { lte: at } }, orderBy: [{ effectiveAt: 'desc' }, { id: 'desc' }] });
  // A restored or pre-migration save can have frozen months without an individual profile revision.
  const months = await tx.petLifeMonth.findMany({ where: { petId, startedAt: { lte: at, ...(row ? { gt: row.effectiveAt } : {}) } },
    orderBy: { month: 'desc' }, select: { profile: true }, take: 12 });
  for (const month of months) {
    const traits = traitsOf((month.profile as { temperament?: unknown } | null)?.temperament);
    if (traits) return traits;
  }
  return traitsOf(row);
}

// Profile writers are serialized by the account lock. The identity column orders edits in the same millisecond.
export async function recordTemperament(tx: Transaction, petId: string, at: Date, value: unknown) {
  const next = traitsOf(value);
  if (!next) return;
  const prior = await knownTemperament(tx, petId, at);
  if (prior && prior.curiosity === next.curiosity && prior.sociability === next.sociability && prior.sensitivity === next.sensitivity) return;
  await tx.petTemperamentSnapshot.create({ data: { petId, effectiveAt: at, ...next } });
}
