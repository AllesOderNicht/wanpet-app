import { AccountObjects } from './account-objects';
import type { Transaction } from './database';

export const CALICO_APPEARANCE = 'calico-v1';

export async function imageAppearance(tx: Transaction, petId: string, speciesId?: string) {
  const current = await tx.petState.findUnique({ where: { petId }, select: { appearance: { select: { id: true, version: true } } } });
  const species = speciesId ?? (await tx.pet.findUniqueOrThrow({ where: { id: petId }, select: { speciesId: true } })).speciesId;
  if (current) {
    const version = current.appearance.id;
    // Custom pets always own their appearance. Starter pets can also acquire a monthly edition.
    if (species === 'custom_pet' || current.appearance.version > 1 || await tx.petArtEdition.findFirst({ where: { petId, appearanceVersionId: version }, select: { posterId: true } })) {
      return 'individual:' + version;
    }
  }
  if (species === 'custom_pet') return null;
  return species === 'test_species' ? CALICO_APPEARANCE : 'species:' + species;
}
export async function individualPoster(tx: Transaction, petId: string, version: string, objects: AccountObjects) {
  const edition = await tx.petArtEdition.findFirst({ where: { petId, appearanceVersionId: version } });
  if (!edition) return null;
  const blob = await tx.petArtBlob.findFirstOrThrow({ where: { id: edition.posterId, accountId: edition.accountId }, select: { objectKey: true } });
  return objects.get(edition.accountId,blob.objectKey);
}
