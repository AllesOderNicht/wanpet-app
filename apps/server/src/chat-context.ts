import type { Transaction } from './database';

export async function conversationContext(tx: Transaction, petId: string, memoryEpoch: number) {
  const room = await tx.chatRoom.findUnique({ where: { petId } });
  const valid = { petId, epoch: room?.epoch ?? 0, memoryEpoch, memorySuppressed: false, hidden: false, status: 'completed' };
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
  const [users, utterances, latestUser, busy] = await Promise.all([
    tx.chatTurn.findMany({ where: { ...valid, origin: 'user' }, orderBy, take: 10 }),
    tx.chatTurn.findMany({ where: { ...valid, origin: 'pet' }, orderBy, take: 10 }),
    tx.chatTurn.findFirst({ where: { petId, origin: 'user' }, orderBy, select: { id: true, updatedAt: true, createdAt: true } }),
    tx.chatTurn.count({ where: { petId, origin: 'user', status: { in: ['queued', 'running'] } } }),
  ]);
  const turns = [...users, ...utterances].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return { epoch: room?.epoch ?? 0, latestUserTurnId: latestUser?.id ?? null, latestUserChangedAt: latestUser?.updatedAt.toISOString() ?? null, latestUserInputAt: latestUser?.createdAt.toISOString() ?? null, busy: busy > 0, turns,
    history: turns.map(t => ({ id: t.id, at: t.createdAt.toISOString(), origin: t.origin,
      ...(t.origin === 'user' ? { user: t.userText } : { mode: t.utteranceMode, handled: !!t.handledAt }), assistant: t.reply })) };
}

/** Silence follows accepted input time, not a later model completion or edit. */
export function proactiveAllowed(latestUserInputAt: string | null, now: number) {
  return latestUserInputAt === null || now - Date.parse(latestUserInputAt) >= 10 * 60000;
}
