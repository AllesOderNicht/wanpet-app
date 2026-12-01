import type { Transaction } from './database';

export async function invalidEventEvidence(tx: Transaction, eventIds: string[]): Promise<Set<string>> {
  if (!eventIds.length) return new Set();
  const [withdrawn, links] = await Promise.all([
    tx.petStoryEvent.findMany({ where: { id: { in: eventIds }, chatEvidenceWithdrawn: true }, select: { id: true } }),
    tx.petStoryEvidence.findMany({ where: { eventId: { in: eventIds } } }),
  ]);
  const invalid = new Set(withdrawn.map(event => event.id));
  if (!links.length) return invalid;
  const sources = await tx.memoryEntry.findMany({ where: { id: { in: links.map(l => l.memoryId) }, status: 'active' }, select: { id: true, revision: true } });
  const versions = new Map(sources.map(s => [s.id,s.revision]));
  for (const link of links) if (versions.get(link.memoryId) !== link.revision) invalid.add(link.eventId);
  return invalid;
}

// Called within the same owner-locked transaction as an explicit correction or deletion.
// Event history is the play record. Only downstream model memories and projections are retracted.
export async function retractEventEvidence(tx: Transaction, accountId: string, changedId: string, at: Date) {
  const descendants = await tx.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE affected(id) AS (
      SELECT ${changedId}
      UNION
      SELECT m.id FROM affected a JOIN \`PetStoryEvidence\` s ON s.\`memoryId\` = a.id
      JOIN \`MemoryEntry\` m ON m.\`sourceEventId\` = s.\`eventId\` WHERE m.\`accountId\` = ${accountId} AND m.revision=1 AND m.status='active'
    ) SELECT id FROM affected
  `;
  const ids = descendants.map(r => r.id);
  await tx.memoryEntry.updateMany({ where: { id: { in: ids.filter(id => id !== changedId) }, status: 'active' }, data: { status: 'deleted', text: '', sourceTurnId: null, revision: { increment: 1 }, updatedAt: at } });
  await tx.profileChangeProposal.updateMany({ where: { evidenceMemoryId: { in: ids }, status: 'pending' }, data: { status: 'cancelled' } });
  await tx.memoryRelation.updateMany({ where: { evidenceMemoryId: { in: ids }, status: 'confirmed' }, data: { status: 'retracted', validTo: at, revision: { increment: 1 } } });
}
