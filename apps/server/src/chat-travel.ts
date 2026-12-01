import { randomUUID } from 'node:crypto';
import type { ChatTurn, Prisma } from '@prisma/client';
import type { ChatTravelProposal, ChatTravelDeparture } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { type Transaction } from './database';
import { GameService, type Identity } from './service';
import { ApiError } from './errors';
import { digest, object } from './security';
import { resourceId } from './companion-input';
import { startTripRequest, TEST_TRIP } from './travel';

const json = (value: unknown) => value as Prisma.InputJsonValue;
const items = { test_food: '测试口粮', test_supply: '测试补给' };
/** Short affirmative replies only; questions, edits and unrelated agreement cannot spend inventory. */
export function confirmsTrip(text: string): boolean {
  const reply = text.trim().toLowerCase().replace(/[\s，,。.!！]/g, '');
  return /^(?:好(?:的|啊|呀|吧)?|可以(?:的|啊|呀)?|行(?:的|啊|呀)?|嗯(?:嗯|好|可以)?|同意|确认|确定|没问题|去吧|出发(?:吧)?|就这样|就按这个(?:方案)?|按这个方案(?:出发)?|我同意(?:这个旅行方案)?|yes|ok(?:ay)?|sure|agreed|let'?sgo)$/.test(reply)
    || /^(?:好(?:的)?|可以|那就)(?:那就)?(?:按这个方案)?出发吧?$/.test(reply);
}

export class ChatTravel {
  constructor(private game: GameService) {}

  private async guard(tx: Transaction, identity: Identity, original: ChatTurn) {
    await this.game.validateSession(tx, identity);
    const turn = await tx.chatTurn.findFirst({ where: { id: original.id, petId: original.petId }, include: { room: true } });
    const pet = await tx.pet.findFirst({ where: { id: original.petId, player: { accountId: identity.accountId } }, include: { player: true } });
    const memory = await tx.accountMemoryState.findUnique({ where: { accountId: identity.accountId } });
    if (!turn || !pet || turn.sessionId !== identity.sessionId || turn.origin !== 'user' || turn.hidden || turn.memorySuppressed || turn.status !== 'running'
      || turn.attempt !== original.attempt || turn.epoch !== original.epoch || turn.room.epoch !== turn.epoch || turn.memoryEpoch !== memory?.memoryEpoch
      || pet.player.activePetId && pet.player.activePetId !== pet.id) throw new ApiError(409, 'CHAT_CONTEXT_CHANGED', 'Travel conversation changed');
    if ((await this.admittedTurn(tx, turn.petId))?.id !== turn.id) throw new ApiError(409, 'CHAT_CONTEXT_CHANGED', 'A later user message replaced this context');
    return turn;
  }

  private async proposal(tx: Transaction, source: ChatTurn | null): Promise<ChatTravelProposal | null> {
    if (!source || source.origin !== 'user' || source.hidden || source.memorySuppressed || source.status !== 'completed') return null;
    const row = await tx.companionToolCall.findFirst({ where: { turnId: source.id, name: 'propose_trip' } });
    const proposal = row?.result as unknown as ChatTravelProposal | undefined;
    // The canonical summary is appended before completion; an interrupted reply is never authorization.
    return proposal?.status === 'proposed' && source.reply.includes(proposal.confirmationText) ? proposal : null;
  }

  async admit(tx: Transaction, turn: ChatTurn) {
    const event = await tx.chatEvent.create({ data: { turnId: turn.id, type: 'status', data: { status: 'queued', admission: true } } });
    await tx.companionToolCall.create({ data: { turnId: turn.id, callId: '__admission', name: '__chat_admission', requestHash: digest('admission'), result: { sequenceId: event.id } } });
  }

  private async admittedTurn(tx: Transaction, petId: string, before = Number.MAX_SAFE_INTEGER) {
    // Receipt survives message hiding/event deletion, so deleting an intervening reply cannot revive consent.
    const rows = await tx.$queryRaw<Array<{ turnId: string }>>`
      SELECT c.\`turnId\` FROM \`CompanionToolCall\` c JOIN \`ChatTurn\` t ON t.id=c.\`turnId\`
      WHERE t.\`petId\`=${petId} AND t.origin='user' AND c.name='__chat_admission'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(c.result, '$.sequenceId')) AS UNSIGNED) < ${before}
      ORDER BY CAST(JSON_UNQUOTE(JSON_EXTRACT(c.result, '$.sequenceId')) AS UNSIGNED) DESC LIMIT 1`;
    return rows[0] ? tx.chatTurn.findUnique({ where: { id: rows[0].turnId } }) : null;
  }

  private async previous(tx: Transaction, turn: ChatTurn) {
    const admission = await tx.companionToolCall.findUnique({ where: { turnId_callId: { turnId: turn.id, callId: '__admission' } } });
    const sequence = (admission?.result as { sequenceId?: number } | undefined)?.sequenceId;
    return sequence ? this.admittedTurn(tx, turn.petId, sequence) : null;
  }

  async facts(identity: Identity, petId: string) {
    return this.game.db.$transaction(async tx => {
      await this.game.validateSession(tx, identity);
      const pet = await tx.pet.findFirst({ where: { id: petId, player: { accountId: identity.accountId } } });
      if (!pet) throw new ApiError(404, 'PET_NOT_FOUND', 'Pet was not found');
      const snapshot = await this.game.snapshotIn(tx, identity.accountId);
      const latest = await this.admittedTurn(tx, petId);
      const source = latest && ['queued', 'running'].includes(latest.status) ? await this.previous(tx, latest) : latest;
      const room = await tx.chatRoom.findUnique({ where: { petId } });
      const memory = await tx.accountMemoryState.findUnique({ where: { accountId: identity.accountId } });
      const pendingProposal = source?.epoch === room?.epoch && source?.memoryEpoch === memory?.memoryEpoch ? await this.proposal(tx, source) : null;
      return { destinations: [{ id: TEST_TRIP.destinationId, label: '测试森林', durationSeconds: TEST_TRIP.durationSeconds }],
        availableItems: snapshot.inventory.filter(item => item.quantity > 0 && TEST_TRIP.allowedItemIds.some(id => id === item.itemId)).map(item => ({ ...item, label: items[item.itemId as keyof typeof items] })),
        activeTrip: snapshot.activeTrip, pendingProposal };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async tool(identity: Identity, original: ChatTurn, name: string, input: unknown, callId: string) {
    if (!['propose_trip', 'confirm_trip'].includes(name)) throw new ApiError(400, 'TOOL_NOT_ALLOWED', 'Unknown travel tool');
    if (!callId || callId.length > 160) throw new ApiError(400, 'INVALID_INPUT', 'Invalid tool call ID');
    const args = name === 'propose_trip' ? object(input, ['loadoutItemIds']) : object(input, ['proposalId']);
    const requestHash = digest(JSON.stringify(args));
    return this.game.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`Account\` WHERE id=${identity.accountId} FOR UPDATE`;
      const turn = await this.guard(tx, identity, original);
      const prior = await tx.companionToolCall.findUnique({ where: { turnId_callId: { turnId: turn.id, callId } } });
      if (prior) {
        if (prior.name !== name || prior.requestHash !== requestHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Tool call ID reused');
        return prior.result;
      }
      let result: ChatTravelProposal | ChatTravelDeparture;
      if (name === 'propose_trip') {
        const snapshot = await this.game.snapshotIn(tx, identity.accountId);
        if (snapshot.pet.id !== turn.petId) throw new ApiError(409, 'CHAT_CONTEXT_CHANGED', 'Active pet changed');
        if (snapshot.activeTrip) throw new ApiError(409, 'ACTIVE_TRIP_EXISTS', 'Claim the current trip before proposing another');
        const request = startTripRequest({ ...args, expectedRevision: snapshot.revision });
        if (request.loadoutItemIds.some(id => !snapshot.inventory.some(item => item.itemId === id && item.quantity >= 1))) throw new ApiError(409, 'INSUFFICIENT_INVENTORY', 'A selected item is unavailable');
        const existing = await tx.companionToolCall.findFirst({ where: { turnId: turn.id, name: 'propose_trip' } });
        if (existing) {
          const proposal = existing.result as unknown as ChatTravelProposal;
          if (JSON.stringify(proposal.loadout.map(item => item.itemId)) !== JSON.stringify(request.loadoutItemIds)) throw new ApiError(409, 'TRIP_PROPOSAL_EXISTS', 'Only one concrete proposal can be presented per turn');
          result = proposal;
        } else {
          const supplies = request.loadoutItemIds.map(id => `${items[id as keyof typeof items]} ×1`).join('、');
          result = { proposalId: randomUUID(), status: 'proposed', destinationId: TEST_TRIP.destinationId, durationSeconds: TEST_TRIP.durationSeconds,
            loadout: request.loadoutItemIds.map(itemId => ({ itemId, quantity: 1 })), expectedRevision: request.expectedRevision,
            confirmationText: `旅行方案：前往测试森林，预计 ${TEST_TRIP.durationSeconds} 秒，消耗${supplies}。如果同意，请下一条直接回复“好”或“出发吧”；其他回复会使本方案失效。` };
        }
      } else {
        const proposalId = resourceId(args.proposalId);
        const source = await this.previous(tx, turn);
        const proposal = source?.epoch === turn.epoch && source.memoryEpoch === turn.memoryEpoch ? await this.proposal(tx, source) : null;
        if (!proposal || proposal.proposalId !== proposalId || !confirmsTrip(turn.userText)) throw new ApiError(409, 'TRIP_NOT_CONFIRMED', 'Only the next affirmative reply confirms the displayed proposal');
        const receipt = await tx.companionToolCall.findFirst({ where: { turnId: turn.id, name: 'confirm_trip' } });
        if (receipt) result = receipt.result as unknown as ChatTravelDeparture;
        else {
          const departure = await this.game.startTripIn(tx, identity, { loadoutItemIds: proposal.loadout.map(item => item.itemId), expectedRevision: proposal.expectedRevision });
          result = { status: 'departed', proposalId, ...departure.body };
        }
      }
      await tx.companionToolCall.create({ data: { turnId: turn.id, callId, name, requestHash, result: json(result) } });
      await tx.chatEvent.create({ data: { turnId: turn.id, type: 'tool', data: json({ name, result }) } });
      return result;
    }, { maxWait: 20000, timeout: 10000 });
  }

  /** Called after model completion and before committing the completed turn. */
  async presentation(identity: Identity, original: ChatTurn): Promise<string | null> {
    const row = await this.game.db.companionToolCall.findFirst({ where: { turnId: original.id, name: 'propose_trip' } });
    if (!row) return null;
    return this.game.db.$transaction(async tx => {
      const turn = await this.guard(tx, identity, original);
      const proposal = row.result as unknown as ChatTravelProposal;
      if (turn.reply.includes(proposal.confirmationText)) return null;
      return `${turn.reply.trim()}${turn.reply.trim() ? '\n\n' : ''}${proposal.confirmationText}`;
    });
  }
}
