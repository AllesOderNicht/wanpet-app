import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from '../src/database';
import { GameService } from '../src/service';
import { EnvironmentService } from '../src/environment';
import { JevDecisions } from '../src/jev';
import { CompanionService } from '../src/companion-service';
import { PetBirthService, queueMonthlyArt } from '../src/pet-birth';
import { planPostcard, POSTCARD_STYLE } from '../src/postcard-images';
import { ImageService } from '../src/image-service';
import { GenerationWorkflow } from '../src/generation-workflow';
import { loadConfig } from '../src/config';
import { fixtureArt } from './pet-art-fixture';
import { PROJECT_ROOT } from '../src/paths';
import { petMotion } from '../src/pet-art-frames';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
test('birth survives concurrent submits, retains input and publishes version-owned art atomically across months', async () => {
  const db = new Database({ datasources: { db: { url } } });
  const root = await mkdtemp(join(tmpdir(), 'wanpet-born-'));
  const config = { ...loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173' }), petArt: { unitReserveFen: 1, dailyBudgetFen: 100000 }, mediaRoot: root };
  const game = new GameService(db, config), companion = new CompanionService(game, new EnvironmentService(game), new JevDecisions());
  const images = new ImageService(game, config), workflow = new GenerationWorkflow(companion, config);
  const idFor = async () => {
    const auth = await game.register(randomUUID() + '@example.test', '丸宠', 'test-password-' + randomUUID());
    return game.authenticate('Bearer ' + auth.accessToken);
  };
  try {
    const identity = await idFor(), other = await idFor();
    const png = await fixtureArt(false), sheet = await fixtureArt(true);
    const upload = await images.upload(identity, randomUUID(), { data: png.toString('base64') });
    const input = { imageIds: [upload.body.id], timezone: 'Asia/Shanghai', text: '耳朵尖上有两个黑点' };
    const requests: number[] = [];
    let invalidate = false, confirmMotif = false;
    const births = new PetBirthService(game, companion, config, { create: async request => { requests.push(request.references.length);
      if (invalidate && !request.sheet) {
        invalidate = false;
        await db.accountMemoryState.update({ where: { accountId: identity.accountId }, data: { memoryRevision: { increment: 1 } } });
      }
      if (confirmMotif && !request.sheet) { assert.match(request.prompt, /依恋软毯/); assert.doesNotMatch(request.prompt, /SECRET_OWNER_TEXT/); }
      return request.sheet ? sheet : png; } });
    assert.equal((await births.status(identity)).status, 'empty');
    const [first, duplicate] = await Promise.all([births.start(identity, randomUUID(), input), births.start(identity, randomUUID(), input)]);
    assert.equal(first.petId, duplicate.petId); const petId = first.petId!;
    await assert.rejects(births.start(other, randomUUID(), input), /reference/i);
    const paused = new PetBirthService(game, companion, { ...config, lifetimeRollout: { birthPercent: 0, legacyPercent: 100, generateArt: false } }, { create: async () => { throw new Error('paused provider ran'); } });
    await assert.rejects(paused.start(other, randomUUID(), { text: '小鹿', timezone: 'UTC' }), /paused/i);
    await paused.tick(identity.accountId);
    assert.equal((await paused.status(identity)).status, 'queued');
    const capped = new PetBirthService(game, companion, { ...config, petArt: { dailyBudgetFen: 0, unitReserveFen: 1 } }, { create: async () => { throw new Error('budget exceeded'); } });
    await capped.tick(identity.accountId);
    assert.equal((await capped.status(identity)).error, 'ART_DAILY_LIMIT');
    assert.equal((await births.retry(identity, randomUUID())).status, 'queued');
    await images.removeUpload(identity, randomUUID(), upload.body.id);
    await images.store.remove(upload.body.id);
    const drain = async (n: number) => { for (let i = 0; i < n; i++) await births.tick(identity.accountId); };
    await drain(2);
    assert.deepEqual(await births.status(identity), { status: 'ready', petId, error: null });
    assert.equal((await game.snapshot(identity)).pet.id, petId);
    const firstArt = (await births.appearance(identity, petId))!;
    assert.equal(firstArt.month, 1);
    assert.deepEqual(requests, [1, 1]);
    assert.equal((await births.file(identity, petId, firstArt.appearanceVersionId, 'gif')).subarray(0, 3).toString(), 'GIF');
    await assert.rejects(births.file(other, petId, firstArt.appearanceVersionId, 'poster'));
    assert.equal((await workflow.artifact(identity, firstArt.action.artifacts[0]!.id)).length, firstArt.action.artifacts[0]!.bytes);
    await assert.rejects(workflow.artifact(other, firstArt.action.artifacts[0]!.id));
    const memory = await db.memoryEntry.create({ data: { accountId: identity.accountId, petId, scope: 'pet', scopeOwnerKey: 'pet:' + petId, kind: 'event', canonicalKey: 'fixture', text: '它把软毯抱在怀里。SECRET_OWNER_TEXT' } });
    confirmMotif = true;
    await db.$transaction(async tx => {
      await tx.petLifetime.update({ where: { petId }, data: { month: 2 } });
      await tx.petLifeMonth.create({ data: { petId, month: 2, startedAt: new Date(), profile: { stage: 'young', temperament: {}, evidenceIds: [memory.id], ownerSecret: 'SECRET_OWNER_TEXT' } } });
      await queueMonthlyArt(tx, identity.accountId, petId, 2); await queueMonthlyArt(tx, identity.accountId, petId, 2);
    });
    invalidate = true;
    await births.tick(identity.accountId);
    assert.equal((await births.appearance(identity, petId))!.month, 1);
    const stale = await db.petArtJob.findUniqueOrThrow({ where: { petId_month: { petId, month: 2 } } });
    assert.equal(stale.error, 'ART_EVIDENCE_CHANGED'); assert.equal(stale.baseImage, null);
    await db.petArtJob.update({ where: { id: stale.id }, data: { notBefore: new Date(0) } });
    await drain(2);
    const second = (await births.appearance(identity, petId))!;
    assert.equal(second.month, 2); assert.notEqual(second.appearanceVersionId, firstArt.appearanceVersionId);
    assert.deepEqual(requests, [1, 1, 2, 2, 1]);
    assert.ok(await births.file(identity, petId, firstArt.appearanceVersionId, 'gif'));
    assert.equal(await db.petArtJob.count({ where: { petId } }), 2);
    const room = await db.chatRoom.create({ data: { petId } });
    const turn = await db.chatTurn.create({ data: { petId, sessionId: identity.sessionId, epoch: room.epoch, userText: '做一个开心跳跃的表情', status: 'running' } });
    const action = await workflow.request(identity, petId, turn.id, randomUUID(), { kind: 'expression', semanticKey: 'happy', description: '开心地跳跃' });
    assert.equal((action as { route: string }).route, 'transparent_animation');
    await births.tick(identity.accountId);
    const updated = (await births.appearance(identity, petId))!;
    const path = updated.expressions?.happy?.gifPath;
    assert.ok(path);
    const contentId = path.split('/').at(-2)!;
    assert.equal((await births.file(identity, petId, contentId, 'motion')).subarray(0, 3).toString(), 'GIF');
    await assert.rejects(births.file(other, petId, contentId, 'motion'));
    const samples = await (require(join(PROJECT_ROOT, 'scripts/personal-art-samples.cjs')).watercolorBoards() as Promise<{ poster: Buffer; sheet: Buffer; bad: Record<string, Buffer> }>);
    const boards = { ...samples.bad, accepted: samples.sheet };
    for (const [name, board] of Object.entries(boards)) {
      const result = await workflow.request(identity, petId, turn.id, randomUUID(), { kind: 'expression', semanticKey: 'watercolor_' + name.toLowerCase(), description: '水彩猫动一动尾巴' }) as { id: string };
      const act = new PetBirthService(game, companion, config, { create: async ({ references }) => { assert.equal(references.length, 1); return board; } });
      await act.tick(identity.accountId);
      const job = await db.generationJob.findUniqueOrThrow({ where: { id: result.id } });
      // A provider can bill a returned sheet even when local quality checks reject the motion.
      assert.equal((await act.reconcileCall(result.id, 3)).status, 'returned');
      assert.equal((await db.generationJob.findUniqueOrThrow({ where: { id: result.id } })).status, job.status);
      if (name !== 'accepted') {
        assert.equal(job.status, 'failed'); assert.equal(job.error, 'ART_INVALID_FRAMES');
        assert.equal(job.outputContentVersionId, null);
        continue;
      }
      assert.equal(job.status, 'ready');
      const manifest = await workflow.manifest(identity, job.outputContentVersionId!);
      assert.equal(manifest.frameCount, 4); assert.deepEqual(manifest.frameDurationsMs, [650, 150, 150, 350]);
      const original = await petMotion(board, true);
      for (let i = 0; i < 4; i++) {
        const received = await workflow.artifact(identity, manifest.artifacts[i]!.id);
        assert.deepEqual(received, original.idle[i]);
      }
      assert.deepEqual(await act.file(identity, petId, manifest.contentVersionId, 'motion'), original.gif);
    }
    assert.deepEqual((await births.history(identity, petId)).months.map(entry => entry.month), [1, 2]);
    await assert.rejects(births.history(other, petId));
    const travel = await game.snapshot(identity);
    const trip = await db.trip.create({ data: { playerId: travel.player.id, petId, configVersion: 'test', destinationId: 'test_forest', loadout: [], rewards: [], startedAt: new Date(Date.now() - 120000), returnAt: new Date(Date.now() - 60000), claimedAt: new Date(), claimResponse: {} } });
    const postcard = await db.mediaAsset.create({ data: { kind: 'postcard', accountId: identity.accountId, width: 64, height: 64, bytes: 100, destination: 'fixture', appearance: 'individual:' + second.appearanceVersionId, theme: 'test', style: POSTCARD_STYLE } });
    const delivery = await db.$transaction(tx => planPostcard(tx, { accountId: identity.accountId, petId, tripId: trip.id, destination: 'fixture', theme: 'test', speciesId: 'custom_pet' }, 99));
    assert.equal(delivery.imageId, postcard.id);
    await assert.rejects(images.asset(other, postcard.id));
    const retrying = new PetBirthService(game, companion, config, { create: async () => { throw new Error('synthetic disconnect after submission'); } });
    const lost = await retrying.start(other, randomUUID(), { text: '幼年的鹿', timezone: 'UTC' });
    await retrying.tick(other.accountId);
    assert.equal((await retrying.status(other)).error, 'ART_UPSTREAM_UNKNOWN');
    assert.equal((await retrying.retry(other, randomUUID())).status, 'failed');
    const lostJob = await db.petArtJob.findUniqueOrThrow({ where: { petId_month: { petId: lost.petId!, month: 1 } } });
    const call = await db.petArtCall.findFirstOrThrow({ where: { jobId: lostJob.id, status: 'unknown' } });
    const cancelled = await retrying.reconcileCall(call.id, 0);
    assert.equal(cancelled.status, 'rejected');
    assert.deepEqual(await retrying.reconcileCall(call.id, 0), cancelled);
    await assert.rejects(retrying.reconcileCall(call.id, 1), /ART_RECONCILIATION_CONFLICT/);
    assert.equal((await retrying.retry(other, randomUUID())).status, 'queued');
    confirmMotif = false;
    await births.tick(other.accountId);
    assert.equal((await births.status(other)).petId, lost.petId);
    // Simulate reopening after missing ten monthly transitions. Build historical identities in order;
    // only the current month's finished version may replace the visible one.
    await db.$transaction(async tx => {
      await tx.petLifetime.update({ where: { petId }, data: { month: 12 } });
      for (let month = 3; month <= 12; month++) {
        await tx.petLifeMonth.create({ data: { petId, month, startedAt: new Date(), profile: { stage: 'mature', evidenceIds: [] } } });
        await queueMonthlyArt(tx, identity.accountId, petId, month);
      }
    });
    await births.tick(identity.accountId);
    assert.equal((await births.appearance(identity, petId))!.month, 2);
    await drain(10);
    assert.deepEqual((await births.history(identity, petId)).months.map(entry => entry.month), Array.from({ length: 12 }, (_, i) => i + 1));
    assert.equal((await births.appearance(identity, petId))!.month, 12);
    const otherPet = lost.petId!;
    await db.$transaction(async tx => {
      await tx.petLifetime.update({ where: { petId: otherPet }, data: { month: 4 } });
      for (let month = 2; month <= 4; month++) {
        await tx.petLifeMonth.create({ data: { petId: otherPet, month, startedAt: new Date(), profile: {} } });
        await queueMonthlyArt(tx, other.accountId, otherPet, month);
      }
    });
    let lateCalls = 0;
    const late = new PetBirthService(game, companion, config, { create: async request => {
      lateCalls++;
      if (request.sheet) await db.petLifetime.update({ where: { petId: otherPet }, data: { diedAt: new Date(), deathReason: 'illness' } });
      return request.sheet ? sheet : png;
    } });
    await late.tick(other.accountId);
    assert.equal(lateCalls, 2);
    assert.equal((await births.appearance(other, otherPet))!.month, 1);
    assert.equal((await db.petArtJob.findUniqueOrThrow({ where: { petId_month: { petId: otherPet, month: 2 } } })).status, 'ready');
    await births.tick(other.accountId); await births.tick(other.accountId);
    const recollections = await births.history(other, otherPet);
    assert.deepEqual(recollections.months.map(item => item.month), [1, 2, 3, 4]);
    for (const past of recollections.months.slice(1)) {
      assert.ok((await births.file(other, otherPet, past.appearanceVersionId, 'gif')).length);
      assert.equal((await db.appearanceVersion.findUniqueOrThrow({ where: { id: past.appearanceVersionId } })).status, 'historical');
      assert.equal(await db.petCapability.count({ where: { appearanceVersionId: past.appearanceVersionId } }), 0);
    }
    assert.equal((await births.appearance(other, otherPet))!.month, 1);

  } finally { await db.$disconnect(); await rm(root, { recursive: true, force: true }); }
});

import { LifetimeService } from '../src/pet-lifetime';
import { HOUR, lifeStage, monthBoundary } from '../src/lifetime-rules';
import { databaseNow } from '../src/database';

test('production lifetime and art workers advance one healthy year through all twelve linked images and stop at its anniversary', async () => {
  const db = new Database({ datasources: { db: { url } } });
  const config = { ...loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173' }), petArt: { unitReserveFen: 1, dailyBudgetFen: 100000 } };
  const game = new GameService(db, config), companion = new CompanionService(game, new EnvironmentService(game), new JevDecisions());
  // Only the clock and the remote image provider are substituted. Tick selection, month boundaries,
  // outbox writes, version publication and the terminal transition all use their production entry points.
  let at = new Date(+(await databaseNow(db)) + 5000);
  const clock = async () => at, life = new LifetimeService(game, 100, clock), zone = 'Asia/Shanghai';
  const sheet = await fixtureArt(true);
  const colors = Array.from({ length: 12 }, (_, month) => '#' + (0xcd7710 + month * 5).toString(16));
  const refs: Buffer[][] = [];
  const birth = new PetBirthService(game, companion, config, { create: async input => {
    if (input.sheet) return sheet;
    refs.push(input.references);
    return fixtureArt(false, colors[refs.length - 1]);
  } }, clock);
  try {
    const account = await game.register(randomUUID() + '@example.test', '岁岁', 'test-only-password-' + randomUUID());
    const identity = await game.authenticate('Bearer ' + account.accessToken);
    const { petId } = await birth.start(identity, randomUUID(), { text: '一只耳尖带斑点的幼宠', timezone: zone });
    await birth.tick(identity.accountId);
    const born = new Date(at), anniversary = monthBoundary(born, zone, 12);
    await db.petLifetime.update({ where: { petId: petId! }, data: { healthSeed: 'a69b712a-ba72-4f65-a38a-2d16ab29473c' } });
    const expectedIds: string[] = [], posters: Buffer[] = [];
    let reached = 1;
    const record = async () => {
      const art = (await birth.appearance(identity, petId!))!;
      assert.equal(art.month, reached);
      expectedIds.push(art.appearanceVersionId);
      posters.push(await birth.file(identity, petId!, art.appearanceVersionId, 'poster'));
      if (reached > 1) assert.deepEqual(refs[reached - 1], [posters[0], posters[reached - 2]]);
    };
    await record(); assert.deepEqual(refs[0], []);
    while (+at < +anniversary) {
      // Simulate a well-cared-for pet to exercise the maximum lifespan. All elapsed hours still
      // pass through normal body settlement; the fixture restores care between three-day visits.
      await db.petLifetime.update({ where: { petId: petId! }, data: { health: 100, portions: 12 } });
      const nextMonth = monthBoundary(born, zone, reached);
      at = new Date(Math.min(+at + 72 * HOUR, +nextMonth, +anniversary));
      await life.tick(identity.accountId);
      await birth.tick(identity.accountId);
      if (+at === +nextMonth && +at < +anniversary) { reached++; await record(); }
    }
    assert.equal(reached, 12);
    const final = await db.petLifetime.findUniqueOrThrow({ where: { petId: petId! } });
    assert.equal(final.deathReason, 'old_age'); assert.equal(+final.diedAt!, +anniversary);
    at = new Date(+anniversary + 3 * 24 * HOUR);
    await life.tick(identity.accountId); await birth.tick(identity.accountId);
    const months = await db.petLifeMonth.findMany({ where: { petId: petId! }, orderBy: { month: 'asc' } });
    assert.deepEqual(months.map(m => m.month), Array.from({ length: 12 }, (_, i) => i + 1));
    for (const month of months) {
      assert.equal(+month.startedAt, +monthBoundary(born, zone, month.month - 1));
      assert.equal((month.profile as { stage: string }).stage, lifeStage(month.month));
    }
    assert.deepEqual((await birth.history(identity, petId!)).months.map(m => m.appearanceVersionId), expectedIds);
    assert.equal(new Set(expectedIds).size, 12); assert.equal(refs.length, 12);
    assert.equal(await db.petArtJob.count({ where: { petId: petId!, status: 'ready' } }), 12);
    assert.equal(await db.petArtJob.count({ where: { petId: petId!, month: { gt: 12 } } }), 0);
  } finally { await db.$disconnect(); }
});

test('a returned art bill settles exactly once, keeps its estimate and controls later reservations across accounts', async () => {
  const db = new Database({ datasources: { db: { url } } });
  const config = { ...loadConfig({ NODE_ENV:'test', DATABASE_URL:url, PORT:'0', CLIENT_ORIGIN:'http://localhost:5173' }),
    petArt:{ unitReserveFen:10, dailyBudgetFen:20 } };
  const game = new GameService(db, config), companion = new CompanionService(game, new EnvironmentService(game), new JevDecisions());
  try {
    // Isolate the global daily ledger while allowing any earlier run's data to remain in the database.
    let day: string;
    do { day = new Date(Date.UTC(2200, 0, randomInt(1, 35000))).toISOString().slice(0, 10); } while (await db.petArtCall.count({ where: { day } }));
    const at = new Date(day + 'T08:00:00Z');
    const calls: string[] = [];
    const art: PetBirthService = new PetBirthService(game, companion, config, { create: async input => {
      calls.push(input.requestId);
      await assert.rejects(art.reconcileCall(input.requestId, 0), /ART_CALL_NOT_RECONCILABLE/);
      return fixtureArt(input.sheet);
    } }, async () => at);
    const register = async () => {
      const auth = await game.register(randomUUID() + '@example.test', '账单', 'test-password-' + randomUUID());
      const owner = await game.authenticate('Bearer ' + auth.accessToken);
      await art.start(owner, randomUUID(), { text:'海蓝色幼猫', timezone:'UTC' });
      return owner;
    };
    const owner = await register(), other = await register();
    await art.tick(owner.accountId);
    assert.equal((await art.status(owner)).status, 'ready');
    const [base, sheet] = calls;
    assert.equal(calls.length, 2);
    const before = await db.petArtCall.findUniqueOrThrow({ where:{id:base!} });
    assert.equal(before.actualFen, null);
    const [settled, replay] = await Promise.all([art.reconcileCall(base!, 4), art.reconcileCall(base!, 4)]);
    assert.deepEqual(replay, settled);
    assert.deepEqual(settled, { callId:base, status:'returned', actualFen:4, reconciledAt:at.toISOString() });
    const conflicts = await Promise.allSettled([art.reconcileCall(sheet!, 20), art.reconcileCall(sheet!, 21)]);
    assert.equal(conflicts.filter(r => r.status === 'fulfilled').length, 1);
    const losing = conflicts.find(r => r.status === 'rejected');
    assert.match(String(losing?.reason), /ART_RECONCILIATION_CONFLICT/);
    const second = await db.petArtCall.findUniqueOrThrow({ where:{id:sheet!} });
    const charged = 4 + second.actualFen!;
    const audited = await db.petArtCall.findUniqueOrThrow({ where:{id:base!} });
    assert.equal(audited.reservedFen, 10);
    assert.deepEqual(audited.finishedAt, before.finishedAt);
    assert.equal((await art.status(owner)).status, 'ready');
    config.petArt.dailyBudgetFen = charged + 9;
    await art.tick(other.accountId);
    assert.equal((await art.status(other)).error, 'ART_DAILY_LIMIT');
    assert.equal(calls.length, 2);
    config.petArt.dailyBudgetFen++;
    await art.retry(other, randomUUID());
    await art.tick(other.accountId);
    assert.equal(calls.length, 3);
    assert.equal((await art.status(other)).error, 'ART_DAILY_LIMIT'); // The base returned, its unconfirmed estimate still holds 10.
    assert.equal((await art.reconcileCall(calls[2]!, 0)).status, 'returned');
    await art.retry(other, randomUUID());
    await art.tick(other.accountId);
    assert.equal((await art.status(other)).status, 'ready');
    assert.equal(calls.length, 4); // Only the remaining sheet was dispatched.
    const uncertain = await register();
    config.petArt.dailyBudgetFen += 10;
    let unknownId: string | undefined;
    const interrupted = new PetBirthService(game, companion, config, { create: async input => {
      unknownId = input.requestId; throw new Error('provider accepted connection, then response was lost');
    } }, async () => at);
    await interrupted.tick(uncertain.accountId);
    assert.equal((await interrupted.retry(uncertain, randomUUID())).error, 'ART_UPSTREAM_UNKNOWN');
    assert.ok(unknownId);
    const missing = await interrupted.reconcileCall(unknownId, 12);
    assert.equal(missing.status, 'paid_lost');
    assert.deepEqual(await interrupted.reconcileCall(unknownId, 12), missing);
    await assert.rejects(interrupted.reconcileCall(unknownId, 0), /ART_RECONCILIATION_CONFLICT/);
    const lost = await db.petArtCall.findUniqueOrThrow({ where:{ id:unknownId } });
    assert.equal(lost.reservedFen, 10); assert.equal(lost.actualFen, 12);
    assert.equal((await interrupted.status(uncertain)).error, 'ART_PAID_OUTPUT_UNAVAILABLE');
    // The provider's final invoice can exceed the configured per-call reservation ceiling.
    await assert.rejects(art.reconcileCall(calls[3]!, 2147483648), /Invalid confirmed cost/);
    assert.equal((await art.reconcileCall(calls[3]!, 100001)).actualFen, 100001);
  } finally { await db.$disconnect(); }
});
