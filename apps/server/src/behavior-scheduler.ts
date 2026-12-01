import { activePetPredicate, petCanAct } from './pet-lifetime';
import { Prisma } from '@prisma/client';
import { CompanionService } from './companion-service';
import { databaseNow } from './database';

export function nextDecisionAt(now: number, minutes = 20) {
  const bounded = Number.isFinite(minutes) ? Math.max(10, Math.min(30, minutes)) : 20;
  return new Date(now + bounded * 60000);
}
export class BehaviorScheduler {
  private cursor: string | undefined;
  private busy = false;
  constructor(private companion: CompanionService) {}
  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      const db = this.companion.game.db, now = await databaseNow(db), ms = now.getTime();
      const pets = await db.pet.findMany({ orderBy: { id: 'asc' }, ...(this.cursor ? { cursor: { id: this.cursor }, skip: 1 } : {}), take: 100, include: { player: true } });
      this.cursor = pets.length === 100 ? pets.at(-1)!.id : undefined;
      for (const pet of pets) await db.$transaction(async tx => {
        await this.companion.lock(tx, pet.player.accountId);
        if (!await petCanAct(tx, pet.id)) return;
        await this.companion.settle(tx, await this.companion.ensure(tx, pet.player.accountId, pet.id));
      });
      const stuck = await db.behaviorRun.findMany({ where: { status: 'pending', startedAt: { lt: new Date(ms - 60000) } }, take: 100 });
      for (const run of stuck) await db.$transaction(async tx => {
        await this.companion.lock(tx, run.accountId);
        const result = { runId: run.id, status: 'unknown', kind: null, reason: 'WORKER_INTERRUPTED', revision: 0 };
        const changed = await tx.behaviorRun.updateMany({ where: { id: run.id, status: 'pending' }, data: { status: 'unknown', result, finishedAt: now, traceExpiresAt: new Date(ms + 172800000) } });
        if (!changed.count) return;
        if (run.slotId) await tx.behaviorScheduleSlot.updateMany({ where: { id: run.slotId, status: 'dispatched' }, data: { status: 'unknown' } });
        await tx.petState.updateMany({ where: { petId: run.petId, decisionOwner: run.id }, data: { decisionOwner: null, decisionUntil: null } });
      });
      const claims = await db.$transaction(async tx => {
        const claimNow = (await databaseNow(tx)).getTime();
        const due = await tx.$queryRaw<Array<{ petId: string }>>`SELECT s.\`petId\` FROM \`PetState\` s JOIN \`Pet\` p ON p.id=s.\`petId\` JOIN \`Player\` u ON u.id=p.\`playerId\` WHERE s.enabled=true AND ${activePetPredicate} AND s.\`nextDecisionAt\`<=${new Date(claimNow)} AND (s.\`scheduleLeaseUntil\` IS NULL OR s.\`scheduleLeaseUntil\`<=${new Date(claimNow)}) ORDER BY s.\`nextDecisionAt\` LIMIT 4 FOR UPDATE SKIP LOCKED`;
        const rows = [];
        for (const pet of due) rows.push(await tx.petState.update({ where: { petId: pet.petId }, data: {
          // Reserve the fallback before inference: a crashed/unknown request is never replayed.
          nextDecisionAt: nextDecisionAt(claimNow), scheduleToken: { increment: 1 }, scheduleLeaseUntil: new Date(claimNow + 45000),
        } }));
        return rows;
      });
      await Promise.all(claims.map(async state => {
        try {
          await this.companion.decide(state.accountId, state.petId, { key: `scheduled:${state.petId}:${state.scheduleToken}`, intent: 'Choose the next moment of autonomous daily life.', scheduleToken: state.scheduleToken });
        } catch {
          // Keep the durable fallback after failures; no immediate retries or catch-up bursts.
        } finally {
          await db.petState.updateMany({ where: { petId: state.petId, scheduleToken: state.scheduleToken }, data: { scheduleLeaseUntil: null } });
        }
      }));
      await db.$transaction(async tx => {
        const expired = await tx.behaviorRun.findMany({ where: { traceExpiresAt: { lte: now }, context: { not: Prisma.DbNull } }, select: { id: true }, take: 500 });
        const ids = expired.map(r => r.id);
        await tx.renderReceipt.deleteMany({ where: { runId: { in: ids } } });
        await tx.behaviorRun.updateMany({ where: { id: { in: ids } }, data: { context: Prisma.DbNull, request: Prisma.DbNull, response: Prisma.DbNull, steps: Prisma.DbNull } });
        await tx.lifeEvent.deleteMany({ where: { createdAt: { lt: new Date(ms - 172800000) } } });
      });
    } finally { this.busy = false; }
  }
}
