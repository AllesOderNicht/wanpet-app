import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { GameService, Identity } from '../src/service';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { ImageService } from '../src/image-service';
import { ImageProvider, ImageProviderError } from '../src/seedream';
import { planPostcard, POSTCARD_STYLE } from '../src/postcard-images';
import type { AgentRequest } from '../src/pet-agent';
import { Database } from '../src/database';
import { CompanionService } from '../src/companion-service';
import { EnvironmentService } from '../src/environment';
import { JevDecisions } from '../src/jev';
import { PetBirthService, queueMonthlyArt } from '../src/pet-birth';
import { createLifetime } from '../src/pet-lifetime';
import { fixtureArt } from './pet-art-fixture';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
test('private images, budget ledger, durable generation and postcards', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wanpet-images-integration-'));
  const bytes = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#ac6532' } }).png().toBuffer();
  const reference = join(root, 'reference.png'); await writeFile(reference, bytes);
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173', TOKEN_HUB_API_KEY: 'synthetic', PET_CHAT_ENABLED: 'true', PET_MEDIA_DIR: join(root, 'media'), SEEDREAM_API_KEY: 'synthetic', SEEDREAM_MODEL: 'doubao-seedream-test', SEEDREAM_UNIT_PRICE_FEN: '22', PET_IMAGE_REFERENCE_PATH: reference });
  let app = await createApp(config); await app.listen(0, '127.0.0.1');
  app.get(ChatExpressions).selector = async () => 'calm';
  let game = app.get(GameService), db = game.db, images = app.get(ImageService), chats = app.get(ChatService);
  let calls = 0, downloads = 0, failDownloads = 0;
  let generate: ImageProvider['generate'] = async () => ({ url: 'https://test.tos-cn-beijing.volces.com/synthetic.jpg' });
  const provider: ImageProvider = { generate: async input => { calls++; return generate(input); }, download: async () => { downloads++; if (failDownloads-- > 0) throw new Error('temporary file failure'); return bytes; } };
  images.provider = provider;
  const systemReference = (await images.store.normalize(bytes)).data;
  const generateWithReference = provider.generate;
  provider.generate = async input => {
    assert.ok(input.references.length >= 1);
    assert.deepEqual(input.references[0], systemReference);
    return generateWithReference(input);
  };
  const budgetCeiling = (await images.budget()).usedFen + 1000; config.images!.dailyBudgetFen = budgetCeiling;
  let behavior = async (r: AgentRequest) => { await r.text('收到。'); };
  chats.agent = { run: r => behavior(r) };
  const owner = await game.register(('img_' + randomUUID().slice(0, 12).replaceAll('-', '')) + "@example.test", 'img_' + randomUUID().slice(0, 12).replaceAll('-', ''), 'images test password 12345');
  const identity = await game.authenticate('Bearer ' + owner.accessToken), initial = (await game.initialize(identity, 'init')).snapshot;
  const other = await game.register(('img_' + randomUUID().slice(0, 12).replaceAll('-', '')) + "@example.test", 'img_' + randomUUID().slice(0, 12).replaceAll('-', ''), 'images test password 12345');
  const outsider = await game.authenticate('Bearer ' + other.accessToken); await game.initialize(outsider, 'init');
  const http = async (path: string, body?: unknown, auth = owner.accessToken, key = randomUUID()) => fetch((await app.getUrl()) + '/v1/me/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth, 'Idempotency-Key': key }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const wait = async (condition: () => Promise<boolean>) => { for (let i = 0; i < 500; i++) { await chats.tick(); await images.tick(); if (await condition()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('Timed out'); };
  const send = async (text: string, imageIds: string[] = [], who: Identity = identity) => { const id = (await chats.submit(who, randomUUID(), { text, imageIds, surface: 'interior' })).body.id; await wait(async () => (await db.chatTurn.findUniqueOrThrow({ where: { id } })).status === 'completed'); return id; };
  const jobFor = async (turnId: string) => db.imageJob.findUniqueOrThrow({ where: { turnId } });
  const settled = async (turnId: string) => { await wait(async () => !['queued', 'submitted', 'saving'].includes((await jobFor(turnId)).status)); return jobFor(turnId); };
  const request = async (who = identity) => { behavior = async r => { await r.tool('generate_image', { prompt: '原创猫咪插画', referenceIds: [] }); await r.text('正在绘制。'); }; return send('画一张猫', [], who); };
  let upload = '';
  try {
    await t.test('authenticated decoded uploads replay once and cannot be read or attached by another account', async () => {
      assert.equal((await http('media', { data: bytes.toString('base64') }, '')).status, 401);
      const key = randomUUID(), input = { data: bytes.toString('base64') };
      const uploads = await Promise.all(Array.from({ length: 8 }, () => images.upload(identity, key, input)));
      upload = uploads[0].body.id; assert.equal(new Set(uploads.map(x => x.body.id)).size, 1);
      assert.equal((await http(`media/${upload}/content`, undefined, other.accessToken)).status, 404);
      assert.equal((await http(`media/${upload}/content`)).headers.get('content-type'), 'image/jpeg');
      await assert.rejects(chats.submit(outsider, randomUUID(), { text: '看图', surface: 'interior', imageIds: [upload] }));
      await assert.rejects(images.upload(identity, key, { data: Buffer.from('different').toString('base64') }));
      assert.equal(await db.mediaAsset.count({ where: { accountId: identity.accountId } }), 1);
      const records = await db.idempotencyRecord.findMany({ where: { accountId: identity.accountId, operation: 'image.upload' } });
      assert.ok(!JSON.stringify(records).includes(bytes.toString('base64')));
    });
    await t.test('pictures enter explicit Codex input; neither image chat nor a normal follow-up triggers memory extraction', async () => {
      const captured: Array<{ scope: string; text: string; sourceTurnId: string }> = []; config.memory = { databaseUrl: url!, apiKey: 'synthetic' };
      chats.memory = { search: async () => [], extract: async (scope, text, sourceTurnId) => { captured.push({ scope, text, sourceTurnId }); return []; }, rebuild: async () => [], purge: async () => {}, close() {} };
      behavior = async r => { assert.ok(r.images?.length); assert.equal(r.petPortrait, undefined); assert.ok(JSON.parse(r.prompt).images.some((i: any) => i.id === upload)); await r.text('图片里是测试色块。'); };
      const turn = await send('记住这张图里的人和地点', [upload]);
      await wait(async () => !(await db.memoryTask.findUnique({ where: { turnId: turn } })));
      assert.deepEqual(captured.filter(entry => entry.scope.startsWith(initial.pet.id + ':') || entry.sourceTurnId === turn), []);
      behavior = async r => { assert.ok(r.images?.length); await r.text('仍然可以查看近期图片。'); };
      const textTurn = await send('继续看刚才的图片');
      await wait(async () => !(await db.memoryTask.findUnique({ where: { turnId: textTurn } })));
      assert.deepEqual(captured, []);
      assert.equal(await db.memoryEntry.count({ where: { accountId: identity.accountId } }), 0);
      await chats.control(identity, randomUUID(), turn, 'delete');
      assert.equal((await http(`media/${upload}/content`)).status, 404);
      behavior = async r => { assert.equal(r.images?.length, 0); assert.ok(!r.prompt.includes(upload)); await r.text('图片已删除。'); };
      await send('现在还能看到吗'); config.memory = undefined;
    });
    await t.test('proposals require confirmation, and duplicate confirmation generates once', async () => {
      const before = calls;
      behavior = async r => { const denied = await r.tool('generate_image', { prompt: '星空', referenceIds: [] }) as any; assert.equal(denied.status, 'not_authorized'); await r.tool('propose_image', { prompt: '星空下的猫', referenceIds: [] }); await r.text('要画一张吗？'); };
      const turn = await send('今晚的星空真漂亮'), job = await jobFor(turn); assert.equal(job.status, 'proposed'); assert.equal(calls, before);
      assert.equal((await http(`pet/images/${job.id}/confirm`, {}, other.accessToken)).status, 404);
      const key = randomUUID(); await Promise.all(Array.from({ length: 12 }, () => images.control(identity, key, job.id, 'confirm')));
      const done = await settled(turn); assert.equal(done.status, 'completed'); assert.equal(calls, before + 1); assert.ok(done.imageId);
    });
    await t.test('chat generation retains four private references after the system pet reference', async () => {
      const ids: string[] = [];
      for (let n = 0; n < 4; n++) ids.push((await images.upload(identity, randomUUID(), { data: bytes.toString('base64') })).body.id);
      const privateReferences = await Promise.all(ids.map(id => images.store.read(id)));
      generate = async input => {
        assert.deepEqual(input.references, [systemReference, ...privateReferences]);
        assert.match(input.prompt, /第一张参考图.*主角/);
        return { url: 'https://test.volces.com/references.jpg' };
      };
      behavior = async r => {
        assert.ok(r.petPortrait?.equals(systemReference));
        const attachments = JSON.parse(r.prompt).images as Array<{ id: string }>;
        assert.equal(attachments.length, r.images?.length);
        assert.equal(attachments.filter(image => ids.includes(image.id)).length, 4);
        await r.tool('generate_image', { prompt: '保留宠物身份，参考主人的四张图片', referenceIds: ids });
        await r.text('正在画。');
      };
      assert.equal((await settled(await send('画一张宠物图', ids))).status, 'completed');
      generate = async () => ({ url: 'https://test.volces.com/synthetic.jpg' });
    });
    await t.test('a missing system reference fails before reserving budget or calling the provider', async () => {
      const path = config.images!.referencePath, before = calls, budget = (await images.budget()).usedFen;
      try {
        config.images!.referencePath = join(root, 'missing-reference.png');
        const turn = await request(), job = await settled(turn);
        assert.equal(job.status, 'failed'); assert.equal(job.error, 'PET_IMAGE_REFERENCE_UNAVAILABLE');
        assert.equal(calls, before); assert.equal((await images.budget()).usedFen, budget);
        assert.equal(await db.imageCharge.count({ where: { jobId: job.id } }), 0);
      } finally { config.images!.referencePath = path; }
    });
    await t.test('reserved image geometry survives confirmation and provider mismatch', async () => {
      let submittedSize: { width: number; height: number } | undefined;
      generate = async input => { submittedSize = input.size; return { url: 'https://test.volces.com/ratio.jpg' }; };
      behavior = async r => { await r.tool('propose_image', { prompt: '横版水彩猫咪', referenceIds: [], aspectRatio: 'landscape' }); await r.text('好呀。'); };
      const turn = await send('画一张3:4的猫'), reserved = await jobFor(turn);
      assert.equal(reserved.status, 'proposed'); assert.equal(reserved.width, 1776); assert.equal(reserved.height, 2368);
      const before = (await chats.history(identity)).turns.find(t => t.id === turn)!.imageJob!;
      assert.equal(before.width, 1776); assert.equal(before.height, 2368);
      await images.control(identity, randomUUID(), reserved.id, 'confirm');
      const done = await settled(turn); assert.equal(done.status, 'completed');
      assert.deepEqual(submittedSize, { width: 1776, height: 2368 });
      const asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: done.imageId! } });
      assert.equal(asset.width, reserved.width); assert.equal(asset.height, reserved.height);
      const meta = await sharp(await images.store.read(asset.id)).metadata();
      assert.equal(meta.width, reserved.width); assert.equal(meta.height, reserved.height);
      const after = (await chats.history(identity)).turns.find(t => t.id === turn)!.imageJob!;
      assert.equal(after.width, before.width); assert.equal(after.height, before.height);
      generate = async () => ({ url: 'https://test.tos-cn-beijing.volces.com/synthetic.jpg' });
    });
    await t.test('daily gift gate survives retries and refuses reference photos', async () => {
      const make = async (roll: number) => {
        const room = await db.chatRoom.findUniqueOrThrow({ where: { petId: initial.pet.id } });
        return db.chatTurn.create({ data: { petId: room.petId, sessionId: identity.sessionId, epoch: room.epoch, userText: '我梦见星空', status: 'completed', imageRoll: roll } });
      };
      const missed = await make(5);
      assert.equal((await db.$transaction(tx => images.fromTool(tx, missed, identity.accountId, 'gift_image', { prompt: '星空' })) as any).status, 'not_selected');
      const withPhoto = await make(0);
      await db.mediaAsset.create({data:{id:randomUUID(),accountId:identity.accountId,turnId:withPhoto.id,kind:'upload',width:20,height:20,bytes:100}});
      assert.equal((await db.$transaction(tx => images.fromTool(tx, withPhoto, identity.accountId, 'gift_image', {prompt:'星空'})) as any).status, 'not_selected');
      const hit = await make(4); await db.$transaction(tx => images.fromTool(tx, hit, identity.accountId, 'gift_image', { prompt: '星空' }));
      const again = await make(0); assert.equal((await db.$transaction(tx => images.fromTool(tx, again, identity.accountId, 'gift_image', { prompt: '星空' })) as any).status, 'daily_limit');
      await assert.rejects(db.$transaction(tx => images.fromTool(tx, again, identity.accountId, 'gift_image', { prompt: '星空', referenceIds: [upload] })));
      await settled(hit.id);
    });
    await t.test('download failures retry only the existing result, never the paid generation', async () => {
      const before = calls, previousDownloads = downloads; failDownloads = 1;
      const turn = await request(), job = await settled(turn);
      assert.equal(job.status, 'completed'); assert.equal(calls, before + 1); assert.ok(downloads >= previousDownloads + 2);
    });
    await t.test('unknown provider outcome retains the reservation; explicit retry is idempotent and separately charged', async () => {
      const before = calls, spent = (await images.budget()).usedFen;
      generate = async () => { throw new Error('connection lost after upstream accepted'); };
      const turn = await request(), job = await settled(turn); assert.equal(job.status, 'unknown'); assert.equal(calls, before + 1); assert.equal((await images.budget()).usedFen, spent + 22);
      await images.tick(); assert.equal(calls, before + 1);
      generate = async () => ({ url: 'https://test.tos-cn-beijing.volces.com/synthetic.jpg' });
      const key = randomUUID(); await Promise.all(Array.from({ length: 10 }, () => images.control(identity, key, job.id, 'retry')));
      assert.equal((await settled(turn)).status, 'completed'); assert.equal(calls, before + 2); assert.equal((await images.budget()).usedFen, spent + 44);
    });
    await t.test('known pre-inference rejection releases its reservation', async () => {
      const spent = (await images.budget()).usedFen;
      generate = async () => { throw new ImageProviderError('IMAGE_PROVIDER_FAILED', true); };
      const turn = await request(); assert.equal((await settled(turn)).status, 'failed'); assert.equal((await images.budget()).usedFen, spent);
      generate = async () => ({ url: 'https://test.tos-cn-beijing.volces.com/synthetic.jpg' });
    });
    await t.test('deleting context during generation prevents late publication without refunding an accepted image', async () => {
      let release!: () => void, entered = false;
      generate = async () => { entered = true; await new Promise<void>(r => { release = r; }); return { url: 'https://test.tos-cn-beijing.volces.com/synthetic.jpg' }; };
      const turn = await request(); await wait(async () => entered);
      const job = await jobFor(turn); await chats.control(identity, randomUUID(), turn, 'delete'); release();
      await wait(async () => (await db.imageCharge.findUniqueOrThrow({ where: { jobId_attempt: { jobId: job.id, attempt: 1 } } })).status === 'charged');
      assert.equal((await jobFor(turn)).status, 'cancelled'); assert.equal(await db.mediaAsset.count({ where: { id: job.id } }), 0);
      generate = async () => ({ url: 'https://test.tos-cn-beijing.volces.com/synthetic.jpg' });
    });
    await t.test('all accounts share one atomic budget reservation limit', async () => {
      const spent = (await images.budget()).usedFen; config.images!.dailyBudgetFen = spent + 22;
      const before = calls, [first, second] = await Promise.all([request(), request(outsider)]);
      const statuses = [(await settled(first)).status, (await settled(second)).status];
      assert.equal(statuses.filter(s => s === 'completed').length, 1); assert.equal(calls, before + 1); assert.equal((await images.budget()).usedFen, config.images!.dailyBudgetFen);
      config.images!.dailyBudgetFen = budgetCeiling;
    });
    await t.test('strict 10 percent branch, empty pool fallback and appearance-filtered same-account reuse', async () => {
      const fixture = async (roll: number, speciesId = 'test_species') => db.$transaction(async tx => {
        const trip = await tx.trip.create({ data: { playerId: initial.player.id, configVersion: 'test', destinationId: 'test_forest', loadout: [], rewards: [], startedAt: new Date(Date.now() - 120000), returnAt: new Date(Date.now() - 60000), claimedAt: new Date(), claimResponse: {} } });
        return planPostcard(tx, { tripId: trip.id, accountId: identity.accountId, petId: initial.pet.id, speciesId, destination: 'fixture_' + identity.accountId, theme: 'test_postcard_forest' }, roll);
      });
      const empty = await fixture(10); assert.equal(empty.status, 'fallback');
      const fresh = await fixture(9); assert.equal(fresh.status, 'queued');
      await wait(async () => (await db.imageJob.findUniqueOrThrow({ where: { id: fresh.id } })).status === 'completed');
      const published = await db.mediaAsset.findUniqueOrThrow({ where: { id: fresh.id } }); assert.equal(published.accountId, identity.accountId); assert.equal(published.style, POSTCARD_STYLE);
      const reused = await fixture(99); assert.equal(reused.imageId, published.id); assert.equal(reused.status, 'completed');
      assert.equal((await fixture(99, 'orange_cat')).status, 'fallback');
      assert.equal((await http(`media/${published.id}/content`, undefined, other.accessToken)).status, 404);
      const before = calls; await images.tick(); assert.equal(calls, before);
    });
    for (const outcome of ['charged', 'released'] as const) {
      await t.test(`a late postcard receipt settles the interrupted trip's original attempt as ${outcome}`, async () => {
        const auth = await game.register(randomUUID() + '@example.test', '旅伴', 'local postcard test password');
        const owner = await game.authenticate('Bearer ' + auth.accessToken);
        const { snapshot } = await game.initialize(owner, 'init'), petId = snapshot.pet.id;
        const returnAt = new Date(Date.now() - 1000), startedAt = new Date(+returnAt - 60000);
        const before = (await images.budget()).usedFen, callsBefore = calls, downloadsBefore = downloads;
        const original = generate;
        let entered = false, release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        generate = async () => {
          entered = true;
          await gate;
          if (outcome === 'released') throw new ImageProviderError('IMAGE_PROVIDER_FAILED', true);
          return { url: 'https://test.volces.com/late-postcard.jpg' };
        };
        try {
          const job = await db.$transaction(async tx => {
            const trip = await tx.trip.create({ data: { playerId: snapshot.player.id, petId, configVersion: 'test',
              destinationId: 'test_forest', loadout: [], rewards: [], startedAt, returnAt } });
            return planPostcard(tx, { tripId: trip.id, accountId: owner.accountId, petId, speciesId: 'test_species',
              destination: 'test_forest', theme: 'test_postcard_forest' }, 0);
          });
          await wait(async () => entered);
          const charge = () => db.imageCharge.findUniqueOrThrow({ where: { jobId_attempt: { jobId: job.id, attempt: job.attempt } } });
          const reserved = await charge();
          assert.equal(reserved.status, 'reserved');
          assert.equal(reserved.amountFen, config.images!.unitPriceFen);
          // Backfill the pet's offline clock while the provider holds its receipt.
          await db.$transaction(async tx => {
            await createLifetime(tx, petId, new Date(+returnAt - 3600000), 'UTC', 'legacy');
            await tx.petLifetime.update({ where: { petId }, data: { fullnessUnits: 1, portions: 0 } });
          });
          const claim = await game.claimTrip(owner, randomUUID(), job.tripId!);
          assert.deepEqual(claim.body.rewards, []);
          assert.deepEqual(await charge(), { ...reserved, status: 'uncertain' });
          assert.equal((await images.budget()).usedFen, before + reserved.amountFen);

          release();
          await wait(async () => (await charge()).status === outcome);
          assert.deepEqual(await game.claimTrip(owner, randomUUID(), job.tripId!), claim);
          await images.tick();
          assert.deepEqual(await charge(), { ...reserved, status: outcome });
          assert.equal((await images.budget()).usedFen, before + (outcome === 'charged' ? reserved.amountFen : 0));
          const current = await db.imageJob.findUniqueOrThrow({ where: { id: job.id } });
          assert.equal(current.status, 'cancelled');
          assert.equal(current.error, 'TRIP_INTERRUPTED');
          assert.equal(current.resultUrl, null);
          assert.equal(current.imageId, null);
          assert.equal(await db.mediaAsset.count({ where: { id: job.id } }), 0);
          assert.equal(calls, callsBefore + 1);
          assert.equal(downloads, downloadsBefore);
        } finally { release(); generate = original; }
      });
    }
    await t.test('trip departure and claim retries never redraw or block economic rewards', async () => {
      const snapshot = await game.snapshot(identity), key = randomUUID();
      const started = await game.startTrip(identity, key, { loadoutItemIds: ['test_food'], expectedRevision: snapshot.revision });
      const job = await db.imageJob.findUniqueOrThrow({ where: { tripId: started.body.trip.id } });
      assert.ok(!(await images.postcards(identity)).items.some(i => i.tripId === started.body.trip.id));
      const replay = await game.startTrip(identity, key, { loadoutItemIds: ['test_food'], expectedRevision: snapshot.revision }); assert.equal(replay.body.trip.id, started.body.trip.id);
      assert.equal((await db.imageJob.findUniqueOrThrow({ where: { tripId: started.body.trip.id } })).id, job.id);
      await db.imageJob.update({ where: { id: job.id }, data: { status: 'submitted', submittedAt: new Date() } });
      await db.trip.update({ where: { id: started.body.trip.id }, data: { startedAt: new Date(Date.now() - 120000), returnAt: new Date(Date.now() - 60000) } });
      const claimed = await game.claimTrip(identity, randomUUID(), started.body.trip.id);
      const claimedAgain = await game.claimTrip(identity, randomUUID(), started.body.trip.id); assert.deepEqual(claimedAgain.body, claimed.body);
      assert.equal((await db.imageJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'submitted');
      assert.ok((await images.postcards(identity)).items.some(i => i.tripId === started.body.trip.id && i.claimed));
    });
    await t.test('restart never resubmits an accepted task and recovers queued or saved-result work', async () => {
      const turn = await request(); await settled(turn);
      const job = await jobFor(turn);
      await db.imageJob.update({ where: { id: job.id }, data: { status: 'submitted', submittedAt: new Date(Date.now() - 180000) } });
      const before = calls;
      await app.close();
      // Persist fixtures while no worker is running, at the three crash boundaries.
      await db.$connect();
      const room = await db.chatRoom.findUniqueOrThrow({where:{petId:initial.pet.id}});
      const fixture = async (status: string) => {
        const t = await db.chatTurn.create({data:{petId:room.petId,sessionId:identity.sessionId,epoch:room.epoch,userText:'画一张猫',status:'completed'}});
        return db.imageJob.create({data:{accountId:identity.accountId,petId:room.petId,turnId:t.id,epoch:room.epoch,origin:'request',status,prompt:'原创猫咪',...(status==='saving'?{resultUrl:'https://test.volces.com/saved.jpg'}:{})}});
      };
      const queued = await fixture('queued'), saving = await fixture('saving'), previousDownloads = downloads;
      await db.$disconnect();
      app = await createApp(config); await app.listen(0, '127.0.0.1');
      app.get(ChatExpressions).selector = async () => 'calm';
      game = app.get(GameService); db = game.db; images = app.get(ImageService); images.provider = provider; chats = app.get(ChatService); chats.agent = { run: r => behavior(r) };
      await images.tick(); assert.equal((await db.imageJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'unknown');
      await wait(async () => await db.imageJob.count({where:{id:{in:[queued.id,saving.id]},status:'completed'}}) === 2);
      assert.equal(calls, before + 1); assert.equal(downloads, previousDownloads + 2);
    });
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('chat and travel illustrate the individual pet from the edition pinned when requested', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wanpet-pet-photos-'));
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, CLIENT_ORIGIN: 'http://localhost:5173',
    PET_MEDIA_DIR: root, SEEDREAM_API_KEY: 'synthetic', SEEDREAM_MODEL: 'doubao-seedream-test', SEEDREAM_UNIT_PRICE_FEN: '12' });
  const db = new Database({ datasources: { db: { url } } });
  const game = new GameService(db, config), companion = new CompanionService(game, new EnvironmentService(game), new JevDecisions());
  let portrait = await fixtureArt(false, '#406989');
  const sheet = await fixtureArt(true);
  const births = new PetBirthService(game, companion, { ...config, petArt: { unitReserveFen: 1, dailyBudgetFen: 100000 } },
    { create: async request => request.sheet ? sheet : portrait });
  const calls: Array<Parameters<ImageProvider['generate']>[0]> = [];
  const images = new ImageService(game, config, {
    generate: async input => { calls.push(input); return { url: 'https://test.volces.com/pet.jpg' }; },
    download: async () => portrait,
  });
  try {
    config.images!.dailyBudgetFen += (await images.budget()).usedFen;
    const account = await game.register(randomUUID() + '@example.test', '团团', 'test-photo-' + randomUUID());
    const owner = await game.authenticate('Bearer ' + account.accessToken);
    const { petId: id } = await births.start(owner, randomUUID(), { timezone: 'UTC', text: '一只蓝耳、白尾尖的小狗' });
    const petId = id!;
    await births.tick(owner.accountId);
    const first = (await births.appearance(owner, petId))!;
    const firstPoster = await births.file(owner, petId, first.appearanceVersionId, 'poster');
    const room = await db.chatRoom.create({ data: { petId } });
    const attachment = await images.upload(owner, randomUUID(), { data: sheet.toString('base64') });
    const uploadBytes = await images.store.read(attachment.body.id);
    const chat = (name: string, prompt: string, referenceIds: string[] = []) => db.$transaction(async tx => {
      const turn = await tx.chatTurn.create({ data: { petId, sessionId: owner.sessionId, epoch: room.epoch, status: 'completed',
        userText: name === 'gift_image' ? '梦见了星空' : '画一张你在户外的图', imageRoll: 0 } });
      if (referenceIds.length) await images.bind(tx, owner, turn.id, referenceIds);
      await images.fromTool(tx, turn, owner.accountId, name, name === 'gift_image' ? { prompt } : { prompt, referenceIds });
      return tx.imageJob.findUniqueOrThrow({ where: { turnId: turn.id } });
    });
    const settle = async (ids: string[]) => {
      for (let n = 0; n < 300; n++) {
        await images.tick();
        if (!await db.imageJob.count({ where: { id: { in: ids }, status: { in: ['queued', 'submitted', 'saving'] } } })) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.fail('Image worker did not finish the selected jobs');
    };

    const request = await chat('generate_image', '参考附图的奔跑姿势', [attachment.body.id]);
    const proposal = await chat('propose_image', '坐在窗前看雨');
    const gift = await chat('gift_image', '趴在山坡上看星空');
    const { player } = await game.snapshot(owner);
    const trip = await db.trip.create({ data: { playerId: player.id, petId, configVersion: 'test', destinationId: 'forest', loadout: [], rewards: [],
      startedAt: new Date(), returnAt: new Date(Date.now() + 60000) } });
    const postcard = await db.$transaction(tx => planPostcard(tx, { accountId: owner.accountId, petId, tripId: trip.id,
      speciesId: 'custom_pet', destination: 'forest', theme: 'test_postcard_stream' }, 0));

    portrait = await fixtureArt(false, '#89b858');
    await db.$transaction(async tx => {
      await tx.petLifetime.update({ where: { petId }, data: { month: 2 } });
      await tx.petLifeMonth.create({ data: { petId, month: 2, startedAt: new Date(), profile: {} } });
      await queueMonthlyArt(tx, owner.accountId, petId, 2);
    });
    await births.tick(owner.accountId);
    const second = (await births.appearance(owner, petId))!;
    const secondPoster = await births.file(owner, petId, second.appearanceVersionId, 'poster');
    assert.notDeepEqual(firstPoster, secondPoster);
    await images.control(owner, randomUUID(), proposal.id, 'confirm');
    const current = await chat('generate_image', '在树下打盹');
    const jobs = [request, proposal, gift, postcard, current];
    await settle(jobs.map(job => job.id));

    await t.test('all four entry points send the original portrait first and name it as the visible subject', async () => {
      assert.equal(calls.length, jobs.length);
      for (const job of jobs) {
        const isCurrent = job.id === current.id;
        assert.equal(job.appearance, 'individual:' + (isCurrent ? second : first).appearanceVersionId);
        const input = calls.find(call => call.prompt.includes(job.prompt));
        assert.ok(input, job.origin);
        const expected = isCurrent ? secondPoster : firstPoster;
        assert.ok(input.references[0]?.equals(expected), 'First image must be the exact PNG of the pinned edition for ' + job.origin);
        assert.deepEqual(input.references.slice(1), job.id === request.id ? [uploadBytes] : []);
        assert.match(input.prompt, /第一张参考图.*主角/);
        assert.match(input.prompt, /物种/);
        assert.doesNotMatch(input.prompt, /仅描绘目的地风景|三花猫/);
        assert.equal((await db.imageJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'completed');
      }
    });
    await t.test('a custom pet missing its current portrait cannot use the public calico or spend budget', async () => {
      await db.petArtEdition.delete({ where: { appearanceVersionId: second.appearanceVersionId } });
      const before = calls.length, spent = (await images.budget()).usedFen;
      const missing = await chat('generate_image', '在海边散步');
      await settle([missing.id]);
      const result = await db.imageJob.findUniqueOrThrow({ where: { id: missing.id } });
      assert.equal(result.status, 'failed');
      assert.equal(result.error, 'PET_IMAGE_REFERENCE_UNAVAILABLE');
      assert.equal(calls.length, before);
      assert.equal((await images.budget()).usedFen, spent);
      assert.equal(await db.imageCharge.count({ where: { jobId: missing.id } }), 0);
    });
  } finally {
    await images.onModuleDestroy();
    await db.$disconnect();
    await rm(root, { recursive: true, force: true });
  }
});
