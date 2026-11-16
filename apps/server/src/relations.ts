import type { Transaction } from './database';

export const RELATION_PREDICATES = ['likes', 'knows', 'lives_with', 'shared_experience', 'is_family_of', 'sibling_of', 'parent_of', 'friend_of', 'colleague_of', 'comforted_by'] as const;
export async function readRelations(tx: Transaction, accountId: string, petId: string) {
  const rows = await tx.memoryRelation.findMany({ where: { accountId, petId, status: 'confirmed', evidence: { status: 'active' } }, orderBy: { validFrom: 'desc' }, take: 12 });
  const entities = await tx.memoryEntity.findMany({ where: { accountId, scopeOwnerKey: `relationship:${petId}`, id: { in: rows.flatMap(r => [r.subjectId, r.objectId]) } } });
  const byId = new Map(entities.map(e => [e.id, { id: e.id, name: e.canonicalName, type: e.entityType }]));
  return rows.filter(r => byId.has(r.subjectId) && byId.has(r.objectId)).map(r => ({ id: r.id, revision: r.revision, predicate: r.predicate, subject: byId.get(r.subjectId)!, object: byId.get(r.objectId)!, evidenceMemoryId: r.evidenceMemoryId, validFrom: r.validFrom.toISOString() }));
}
