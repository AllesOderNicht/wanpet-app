import type { Transaction } from './database';
import { initialCat } from './cat-life';
import { localTime } from './environment';
import { defaultPetProfile } from './pet-profile';
import { knownTemperament, recordTemperament, traitsOf } from './pet-temperament';

export async function proposeTrait(tx: Transaction, accountId: string, petId: string, traitKey: string, delta: number,
  evidence: { id: string; updatedAt: Date }, now: Date) {
  const pref = await tx.environmentPreference.findUnique({ where: { accountId } });
  const day = localTime(evidence.updatedAt.getTime(), pref?.timezone ?? 'UTC').localDate;
  await tx.profileChangeProposal.upsert({ where: { petId_traitKey_evidenceMemoryId: { petId, traitKey, evidenceMemoryId: evidence.id } }, create: { petId, traitKey, delta, evidenceMemoryId: evidence.id, localDate: day }, update: {} });
  const proposals = await tx.profileChangeProposal.findMany({ where: { petId, traitKey, status: 'pending', delta: delta > 0 ? { gt: 0 } : { lt: 0 }, evidence: { status: 'active', updatedAt: { lte: now } } } });
  const recent = await tx.profileChangeProposal.findMany({ where: { petId, traitKey, status: 'applied', appliedAt: { gte: new Date(now.getTime() - 7 * 86400000), lte: now } } });
  const allowance = Math.max(0, .05 - recent.reduce((sum, p) => sum + Math.abs(p.delta), 0));
  let applied = false;
  if (new Set(proposals.map(p => p.localDate)).size >= 3 && allowance > 0) {
    const pet = await tx.pet.findFirstOrThrow({ where: { id: petId, player: { accountId } }, include: { profile: true } }), defaultProfile = defaultPetProfile(pet, initialCat(petId, now.getTime()).temperament, now.getTime());
    const observed = await knownTemperament(tx, petId, now)
      ?? (pet.profile ? pet.profile.updatedAt <= now ? traitsOf(pet.profile.temperament) : null : defaultProfile.temperament);
    if (!observed) return false;
    const temperament: Record<string, number> = { ...observed };
    const bounded = Math.sign(delta) * Math.min(.02, Math.abs(delta), allowance);
    temperament[traitKey] = Math.min(1, Math.max(0, temperament[traitKey]! + bounded));
    // A late event has an effective time at its deadline. Preserve a subsequent known temperament.
    const later = await tx.petTemperamentSnapshot.findFirst({ where: { petId, effectiveAt: { gt: now } }, select: { id: true } });
    if (!later) await tx.petProfile.upsert({ where: { petId }, create: { petId, temperament }, update: { temperament, revision: { increment: 1 } } });
    await recordTemperament(tx, petId, now, temperament);
    await tx.profileChangeProposal.updateMany({ where: { id: { in: proposals.map(p => p.id) } }, data: { status: 'consumed' } });
    await tx.profileChangeProposal.update({ where: { id: proposals[0]!.id }, data: { status: 'applied', delta: bounded, appliedAt: now } });
    applied = true;
  }
  return applied;
}
