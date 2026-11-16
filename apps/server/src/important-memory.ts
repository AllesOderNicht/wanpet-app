import { Prisma } from '@prisma/client';
import type { ContextCursor, ImportantMemoryView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { CompanionService } from './companion-service';
import { type Transaction, databaseNow } from './database';
import type { Identity } from './service';
import { ApiError } from './errors';
import { digest, object } from './security';
import { chatText, resourceId } from './companion-input';
import { mayRemember, explicitlyRemember } from './memory-policy';
import { localTime } from './environment';
import { defaultPetProfile } from './pet-profile';
import { initialCat } from './cat-life';
import { readRelations, RELATION_PREDICATES } from './relations';
import { confirmedPetName } from './chat-naming';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const scopes = ['user', 'pet', 'relationship'];
const kinds = ['fact', 'preference', 'event', 'profile_fact'];
export class ImportantMemoryService {
  constructor(private companion: CompanionService) {}
  private get game() { return this.companion.game; }
  async cursor(accountId: string, tx: Transaction = this.game.db): Promise<ContextCursor> {
    const state = await tx.accountMemoryState.upsert({ where: { accountId }, create: { accountId }, update: {} });
    return { memoryRevision: state.memoryRevision, memoryEpoch: state.memoryEpoch };
  }
  async list(identity: Identity, petId: string, query = '', includeLegacy = false) {
    return this.game.db.$transaction(async tx => {
      await this.companion.owned(tx, identity.accountId, petId);
      const items = await tx.memoryEntry.findMany({ where: { accountId: identity.accountId, status: { in: includeLegacy ? ['active', 'legacy_unverified'] : ['active'] }, OR: [{ scope: 'user' }, { petId }], ...(query ? { text: { contains: query.slice(0, 200), mode: 'insensitive' } } : {}) }, orderBy: { updatedAt: 'desc' }, take: 100 });
      return { items: items.map((m): ImportantMemoryView => ({ id: m.id, scope: m.scope as ImportantMemoryView['scope'], kind: m.kind as ImportantMemoryView['kind'], canonicalKey: m.canonicalKey, text: m.text, revision: m.revision, sourceTurnId: m.sourceTurnId, updatedAt: m.updatedAt.toISOString(), verification: m.status as ImportantMemoryView['verification'] })), relations: await readRelations(tx, identity.accountId, petId), cursor: await this.cursor(identity.accountId, tx), status: 'ready' as const };
    }, { isolationLevel: 'RepeatableRead' });
  }
  private async project(tx: Transaction, accountId: string, petId: string, canonicalKey: string, text: string) {
    if (canonicalKey === 'user.preferred_address') await tx.accountMemoryState.update({ where: { accountId }, data: { preferredAddress: text || null } });
    if (canonicalKey === 'pet.display_name') {
      const pet = await this.companion.owned(tx, accountId, petId), now = (await databaseNow(tx)).getTime();
      const defaults = defaultPetProfile(pet, initialCat(petId, now).temperament, now);
      await tx.pet.update({ where: { id: petId }, data: { nickname: text || '小伙伴' } });
      await tx.petProfile.upsert({ where: { petId }, create: { petId, revision: 1, description: defaults.description, voice: defaults.voice, temperament: json(defaults.temperament) }, update: { revision: { increment: 1 } } });
      await tx.player.update({ where: { id: pet.playerId }, data: { revision: { increment: 1 } } });
    }
  }
  private async requirePetName(tx: Transaction, turn: { id: string; petId: string; epoch: number; memoryEpoch: number; userText: string; createdAt: Date }, name: string) {
    const previous = await tx.chatTurn.findFirst({ where: { petId: turn.petId, epoch: turn.epoch, memoryEpoch: turn.memoryEpoch, hidden: false, memorySuppressed: false, status: 'completed', id: { not: turn.id },
      OR: [{ createdAt: { lt: turn.createdAt } }, { createdAt: turn.createdAt, id: { lt: turn.id } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    if (!confirmedPetName(turn.userText, name, previous?.reply)) throw new ApiError(409, 'PET_NAME_NOT_CONFIRMED', 'The owner must explicitly name the pet in chat');
  }
  async call(identity: Identity, petId: string, turnId: string, callId: string, name: string, input: unknown, expected: ContextCursor) {
    if (name === 'search_memory') {
      const args = object(input, ['query'], ['scope', 'includeLegacy']);
      const query = typeof args.query === 'string' && args.query.length <= 200 ? args.query : (() => { throw new ApiError(400, 'INVALID_INPUT', 'Invalid memory query'); })();
      if (args.includeLegacy !== undefined && typeof args.includeLegacy !== 'boolean') throw new ApiError(400, 'INVALID_INPUT', 'Invalid legacy review option');
      const result = await this.list(identity, petId, query, args.includeLegacy === true);
      if (args.scope !== undefined && !scopes.includes(String(args.scope))) throw new ApiError(400, 'INVALID_INPUT', 'Invalid memory scope');
      return { ...result, items: args.scope ? result.items.filter(m => m.scope === args.scope) : result.items };
    }
    if (!/^[A-Za-z0-9_.:-]{1,160}$/.test(callId)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid tool call id');
    const requestHash = digest(JSON.stringify({ name, input }));
    return this.game.db.$transaction(async tx => {
      await this.companion.lock(tx, identity.accountId); await this.game.validateSession(tx, identity);
      await this.companion.owned(tx, identity.accountId, petId);
      const prior = await tx.companionToolCall.findUnique({ where: { turnId_callId: { turnId, callId } } });
      if (prior) { if (prior.requestHash !== requestHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Tool call id reused'); return prior.result as Record<string, any>; }
      const turn = await tx.chatTurn.findFirst({ where: { id: turnId, petId, status: 'running', hidden: false }, include: { room: true } });
      if (!turn || turn.epoch !== turn.room.epoch) throw new ApiError(409, 'CONTEXT_STALE', 'Chat context changed');
      const cursor = await this.cursor(identity.accountId, tx);
      if (cursor.memoryRevision !== expected.memoryRevision || cursor.memoryEpoch !== expected.memoryEpoch) throw new ApiError(409, 'CONTEXT_STALE', 'Read current memories before changing them');
      const now = await databaseNow(tx);
      let deleted = false, result: Record<string, unknown>;
      if (name === 'rename_pet') {
        const args = object(input, ['name']), text = chatText(args.name, 24);
        await this.requirePetName(tx, turn, text);
        if (!mayRemember(text, true) || !mayRemember(turn.userText, explicitlyRemember(turn.userText))) throw new ApiError(400, 'MEMORY_NOT_ALLOWED', 'This content cannot be saved');
        const existing = await tx.memoryEntry.findFirst({ where: { accountId: identity.accountId, petId, scope: 'pet', kind: 'profile_fact', canonicalKey: 'pet.display_name', status: 'active' } });
        const entry = existing ? await tx.memoryEntry.update({ where: { id: existing.id }, data: { text, revision: { increment: 1 }, sourceTurnId: turnId, updatedAt: now } })
          : await tx.memoryEntry.create({ data: { accountId: identity.accountId, petId, scope: 'pet', scopeOwnerKey: `pet:${petId}`, kind: 'profile_fact', canonicalKey: 'pet.display_name', text, sourceTurnId: turnId, updatedAt: now } });
        await this.project(tx, identity.accountId, petId, 'pet.display_name', text);
        result = { status: 'saved', operation: name, name: text, memoryId: entry.id, revision: entry.revision, changedFields: ['pet.display_name'] };
      } else if (['create_memory', 'update_memory', 'delete_memory'].includes(name)) {
        const args = name === 'create_memory' ? object(input, ['scope', 'kind', 'canonicalKey', 'text']) : name === 'update_memory' ? object(input, ['memoryId', 'expectedRevision', 'text']) : object(input, ['memoryId', 'expectedRevision']);
        const text = name === 'delete_memory' ? '' : chatText(args.text, 1000);
        if (text && (!mayRemember(text, explicitlyRemember(turn.userText)) || !mayRemember(turn.userText, explicitlyRemember(turn.userText)))) throw new ApiError(400, 'MEMORY_NOT_ALLOWED', 'This content cannot be saved');
        let entry;
        if (name === 'create_memory') {
          if (!scopes.includes(String(args.scope)) || !kinds.includes(String(args.kind)) || typeof args.canonicalKey !== 'string' || !/^[a-z][a-z0-9_.-]{0,179}$/.test(args.canonicalKey)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid memory');
          if (args.kind === 'profile_fact' && !['user.preferred_address', 'pet.display_name'].includes(args.canonicalKey) || args.kind !== 'profile_fact' && ['user.preferred_address', 'pet.display_name'].includes(args.canonicalKey)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid profile fact');
          if (args.canonicalKey === 'user.preferred_address' && (args.scope !== 'user' || text.length > 80) || args.canonicalKey === 'pet.display_name' && (args.scope !== 'pet' || text.length > 24)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid name scope');
          if (args.canonicalKey === 'pet.display_name') await this.requirePetName(tx, turn, text);
          const scopeOwnerKey = args.scope === 'user' ? `user:${identity.accountId}` : `${args.scope}:${petId}`;
          const existing = await tx.memoryEntry.findFirst({ where: { accountId: identity.accountId, scopeOwnerKey, canonicalKey: args.canonicalKey, status: 'active' } });
          if (existing) {
            if (existing.text !== text) throw new ApiError(409, 'MEMORY_EXISTS', 'Read and update the existing fact');
            entry = existing;
          } else {
            const tombstone = await tx.memoryEntry.findFirst({ where: { accountId: identity.accountId, scopeOwnerKey, canonicalKey: args.canonicalKey, status: 'deleted' } });
            if (tombstone && !explicitlyRemember(turn.userText)) throw new ApiError(409, 'MEMORY_FORGOTTEN', 'A deleted fact requires a new explicit request to remember it');
            entry = await tx.memoryEntry.create({ data: { accountId: identity.accountId, petId: args.scope === 'user' ? null : petId, scope: String(args.scope), scopeOwnerKey, kind: String(args.kind), canonicalKey: args.canonicalKey, text, sourceTurnId: turnId, updatedAt: now } });
          }
        } else {
          entry = await tx.memoryEntry.findFirst({ where: { id: resourceId(args.memoryId), accountId: identity.accountId, status: { in: ['active', 'legacy_unverified'] }, OR: [{ scope: 'user' }, { petId }] } });
          if (!entry) throw new ApiError(404, 'MEMORY_NOT_FOUND', 'Memory was not found');
          if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision !== entry.revision) throw new ApiError(409, 'REVISION_CONFLICT', 'Read the memory again');
          if (entry.kind === 'profile_fact' && text.length > (entry.canonicalKey === 'pet.display_name' ? 24 : 80)) throw new ApiError(400, 'INVALID_INPUT', 'Name is too long');
          if (entry.canonicalKey === 'pet.display_name' && name !== 'delete_memory') await this.requirePetName(tx, turn, text);
          deleted = name === 'delete_memory';
          if (deleted) await tx.chatTurn.updateMany({ where: { id: { in: [turnId, ...(entry.sourceTurnId ? [entry.sourceTurnId] : [])] } }, data: { memorySuppressed: true } });
          entry = await tx.memoryEntry.update({ where: { id: entry.id }, data: { text, revision: { increment: 1 }, status: deleted ? 'deleted' : 'active', sourceTurnId: deleted ? null : turnId, updatedAt: now } });
          if (deleted) {
            await tx.memoryRelation.updateMany({ where: { evidenceMemoryId: entry.id, status: 'confirmed' }, data: { status: 'retracted', validTo: now, revision: { increment: 1 } } });
            await tx.profileChangeProposal.updateMany({ where: { evidenceMemoryId: entry.id, status: 'pending' }, data: { status: 'cancelled' } });
          }
        }
        if (entry.kind === 'profile_fact') await this.project(tx, identity.accountId, petId, entry.canonicalKey, text);
        result = { status: 'saved', operation: name, memoryId: entry.id, revision: entry.revision, changedFields: entry.kind === 'profile_fact' ? [entry.canonicalKey] : [] };
      } else if (name === 'propose_profile_change') {
        const args = object(input, ['traitKey', 'delta', 'evidenceMemoryId']);
        if (!['curiosity', 'sociability', 'sensitivity'].includes(String(args.traitKey)) || typeof args.delta !== 'number' || !Number.isFinite(args.delta) || Math.abs(args.delta) > .05 || args.delta === 0) throw new ApiError(400, 'INVALID_INPUT', 'Invalid personality proposal');
        const evidence = await tx.memoryEntry.findFirst({ where: { id: resourceId(args.evidenceMemoryId), accountId: identity.accountId, petId, status: 'active' } });
        if (!evidence) throw new ApiError(404, 'MEMORY_NOT_FOUND', 'Pet-specific evidence is required');
        const pref = await tx.environmentPreference.findUnique({ where: { accountId: identity.accountId } });
        const day = localTime(evidence.updatedAt.getTime(), pref?.timezone ?? 'UTC').localDate;
        await tx.profileChangeProposal.upsert({ where: { petId_traitKey_evidenceMemoryId: { petId, traitKey: String(args.traitKey), evidenceMemoryId: evidence.id } }, create: { petId, traitKey: String(args.traitKey), delta: args.delta, evidenceMemoryId: evidence.id, localDate: day }, update: {} });
        const proposals = await tx.profileChangeProposal.findMany({ where: { petId, traitKey: String(args.traitKey), status: 'pending', delta: args.delta > 0 ? { gt: 0 } : { lt: 0 }, evidence: { status: 'active' } } });
        const recent = await tx.profileChangeProposal.findMany({ where: { petId, traitKey: String(args.traitKey), status: 'applied', appliedAt: { gte: new Date(now.getTime() - 7 * 86400000) } } });
        const allowance = Math.max(0, .05 - recent.reduce((sum, p) => sum + Math.abs(p.delta), 0));
        let applied = false;
        if (new Set(proposals.map(p => p.localDate)).size >= 3 && allowance > 0) {
          const pet = await this.companion.owned(tx, identity.accountId, petId), defaultProfile = defaultPetProfile(pet, initialCat(petId, now.getTime()).temperament, now.getTime());
          const temperament = { ...(pet.profile?.temperament ?? defaultProfile.temperament) as Record<string, number> };
          const delta = Math.sign(args.delta) * Math.min(.02, Math.abs(args.delta), allowance);
          temperament[String(args.traitKey)] = Math.min(1, Math.max(0, temperament[String(args.traitKey)]! + delta));
          await tx.petProfile.upsert({ where: { petId }, create: { petId, temperament: json(temperament) }, update: { temperament: json(temperament), revision: { increment: 1 } } });
          await tx.profileChangeProposal.updateMany({ where: { id: { in: proposals.map(p => p.id) } }, data: { status: 'consumed' } });
          await tx.profileChangeProposal.update({ where: { id: proposals[0]!.id }, data: { status: 'applied', delta, appliedAt: now } });
          applied = true;
        }
        result = { status: applied ? 'applied' : 'evidence_pending', traitKey: args.traitKey };
      } else if (name === 'upsert_relation') {
        const args = object(input, ['subject', 'predicate', 'object', 'evidenceMemoryId'], ['replacesRelationId', 'expectedRevision']);
        if (!(RELATION_PREDICATES as readonly string[]).includes(String(args.predicate))) throw new ApiError(400, 'INVALID_INPUT', 'Unknown relation predicate');
        const evidence = await tx.memoryEntry.findFirst({ where: { id: resourceId(args.evidenceMemoryId), accountId: identity.accountId, status: 'active', OR: [{ scope: 'user' }, { petId }] } });
        if (!evidence) throw new ApiError(404, 'MEMORY_NOT_FOUND', 'Verified evidence is required');
        if (args.replacesRelationId !== undefined) {
          const old = await tx.memoryRelation.findFirst({ where: { id: resourceId(args.replacesRelationId), accountId: identity.accountId, petId, status: 'confirmed' } });
          if (!old) throw new ApiError(404, 'RELATION_NOT_FOUND', 'Read the relation before correcting it');
          if (old.revision !== args.expectedRevision) throw new ApiError(409, 'REVISION_CONFLICT', 'Read the relation again');
          await tx.memoryRelation.update({ where: { id: old.id }, data: { status: 'retracted', validTo: now, revision: { increment: 1 } } });
        } else if (args.expectedRevision !== undefined) throw new ApiError(400, 'INVALID_INPUT', 'A revision requires a relation to replace');
        const entity = async (raw: unknown) => {
          const value = object(raw, [], ['id', 'name', 'type']);
          if (value.id) {
            const found = await tx.memoryEntity.findFirst({ where: { id: resourceId(value.id), accountId: identity.accountId, scopeOwnerKey: `relationship:${petId}` } });
            if (!found) throw new ApiError(404, 'ENTITY_NOT_FOUND', 'Entity was not found'); return found;
          }
          if (!['person', 'pet', 'event', 'object'].includes(String(value.type))) throw new ApiError(400, 'INVALID_INPUT', 'Invalid entity type');
          return tx.memoryEntity.create({ data: { accountId: identity.accountId, scopeOwnerKey: `relationship:${petId}`, entityType: String(value.type), canonicalName: chatText(value.name, 160) } });
        };
        const subject = await entity(args.subject), target = await entity(args.object);
        const relation = await tx.memoryRelation.upsert({ where: { petId_subjectId_predicate_objectId: { petId, subjectId: subject.id, predicate: String(args.predicate), objectId: target.id } }, create: { accountId: identity.accountId, petId, subjectId: subject.id, predicate: String(args.predicate), objectId: target.id, evidenceMemoryId: evidence.id, validFrom: now }, update: { evidenceMemoryId: evidence.id, status: 'confirmed', validFrom: now, validTo: null, revision: { increment: 1 } } });
        result = { status: 'saved', relationId: relation.id, subjectId: subject.id, objectId: target.id };
      } else throw new ApiError(400, 'TOOL_NOT_ALLOWED', 'Unknown memory tool');
      const updated = await tx.accountMemoryState.update({ where: { accountId: identity.accountId }, data: { memoryRevision: { increment: 1 }, ...(deleted ? { memoryEpoch: { increment: 1 } } : {}) } });
      const output = { ...result, cursor: { memoryRevision: updated.memoryRevision, memoryEpoch: updated.memoryEpoch } };
      await tx.companionToolCall.create({ data: { turnId, callId, name, requestHash, result: json(output) } });
      await tx.chatEvent.create({ data: { turnId, type: 'tool', data: { name, result: json(output) } } });
      return output;
    });
  }
}
