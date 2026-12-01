import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Database, databaseNow } from '../src/database';
import { GameService } from '../src/service';
import { createLifetime, LifetimeService, petIsAlive, settleLifetime } from '../src/pet-lifetime';
import { HOUR, monthBoundary } from '../src/lifetime-rules';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
test('old save enrollment, concurrent care, monthly history, terminal state and household isolation', async () => {
  const db = new Database({ datasources: { db: { url } } });
  const game = new GameService(db), service = new LifetimeService(game);
  async function player() {
    const auth = await game.register(randomUUID()+'@test.invalid','小丸','a reasonable test password');
    return game.authenticate('Bearer '+auth.accessToken);
  }
  try {
    const owner = await player(), stranger = await player();
    const { snapshot } = await game.initialize(owner,'init');
    const petId = snapshot.pet.id;
    const [a,b] = await Promise.all([service.get(owner,petId),service.get(owner,petId)]);
    assert.equal(a.origin,'legacy'); assert.equal(a.birthPillars,null); assert.equal(a.bornAt,b.bornAt);
    await assert.rejects(service.get(stranger,petId), /Pet was not found/);
    const stock = () => service.care(owner,petId,'stock-all',{action:'stock',portions:3});
    const [one,two] = await Promise.all([stock(),stock()]);
    assert.deepEqual(one.body,two.body); assert.equal(one.body.inventoryFood,0); assert.equal(one.body.portions,a.portions+3);
    assert.equal(await db.petCareLedger.count({where:{petId,source:'stock'}}),1);
    await assert.rejects(service.care(owner,petId,'stock-all',{action:'stock',portions:2}),/another request/);
    const birth = new Date(a.bornAt);
    await db.$transaction(async tx => {
      await game.lock(tx,owner.accountId);
      const row = await tx.petLifetime.update({where:{petId},data:{healthSeed:"79a07523-387a-410a-8197-52de2c02c905"}});
      const after = await settleLifetime(tx,row,new Date(+birth+96*HOUR));
      assert.ok(after.portions < one.body.portions); assert.equal(after.diedAt,null);
    });
    // Resume at each month boundary with a healthy, fed body to exercise all persisted transitions.
    for (let i=1;i<=12;i++) {
      const at=monthBoundary(birth,a.birthTimezone,i);
      await db.$transaction(async tx => {
        await game.lock(tx,owner.accountId);
        const row = await tx.petLifetime.update({where:{petId},data:{health:100,fullnessUnits:10000,portions:3,settledHours:Math.floor((+at-+birth)/HOUR)-1}});
        await settleLifetime(tx,row,at);
      });
    }
    assert.equal(await db.petLifeMonth.count({where:{petId}}),12);
    assert.equal(await db.petArtJob.count({where:{petId}}),11);
    const dead = await db.petLifetime.findUniqueOrThrow({where:{petId}});
    assert.equal(dead.deathReason,'old_age'); assert.equal(+dead.diedAt!,+dead.anniversaryAt);
    assert.ok(await petIsAlive(db,petId,new Date(+dead.diedAt!-1))); assert.equal(await petIsAlive(db,petId,dead.diedAt!),false);
    await assert.rejects(service.care(owner,petId,'after',{action:'forage'}),/passed away/);
    const now = await databaseNow(db);
    const orphan = randomUUID();
    await assert.rejects(db.$transaction(tx=>createLifetime(tx,orphan,now,'UTC','birth')));
  } finally { await db.$disconnect(); }
});

import { EnvironmentService } from '../src/environment';
import { CompanionService } from '../src/companion-service';
import { CatLifeService } from '../src/cat-life-service';
import { JevDecisions } from '../src/jev';
import { BehaviorScheduler } from '../src/behavior-scheduler';
import { ImageService } from '../src/image-service';
import { loadConfig } from '../src/config';
import { readEventDraft } from '../src/life-event-rules';

test('archived siblings and ambiguous legacy households cannot act or spend; a switched pet rejects an in-flight decision', async () => {
  const db = new Database({ datasources:{db:{url}} }), game = new GameService(db), jev = new JevDecisions();
  const companion = new CompanionService(game,new EnvironmentService(game),jev);
  try {
    const auth = await game.register(randomUUID()+'@test.invalid','测试','a reasonable test password');
    const owner = await game.authenticate('Bearer '+auth.accessToken);
    const { snapshot } = await game.initialize(owner,'test');
    const id = snapshot.pet.id, playerId = snapshot.player.id;
    const sibling = await db.pet.create({data:{playerId,speciesId:'test_species',nickname:'另一只'}});
    const life = await companion.snapshot(owner,id);
    const past = new Date(0);
    let calls = 0;
    jev.select = async () => {
      calls++;
      await db.$transaction(async tx => {
        await game.lock(tx,owner.accountId);
        await tx.player.update({where:{id:playerId},data:{activePetId:sibling.id}});
      });
      return {request:{},response:{},choice:'c_mood_happy',error:null,httpStatus:200,latencyMs:1};
    };
    assert.equal((await companion.decide(owner.accountId,id,{key:'switch',intent:'在窗边看看'},owner)).status,'stale_rejected');
    assert.equal(calls,1);
    await assert.rejects(companion.care(owner,id,randomUUID(),{operation:'feed',source:'inventory',expectedRevision:life.life.revision}),/active/);
    await assert.rejects(companion.decide(owner.accountId,id,{key:'late',intent:'继续'},owner),/active/);
    assert.equal(calls,1);
    await db.petState.update({where:{petId:id},data:{nextDecisionAt:past}});
    await db.player.update({where:{id:playerId},data:{activePetId:null}});
    const scheduler = new BehaviorScheduler(companion);
    await scheduler.tick();
    assert.equal((await db.petState.findUniqueOrThrow({where:{petId:id}})).scheduleToken,0);
    assert.equal(await db.petState.count({where:{petId:sibling.id}}),0);
    assert.equal((await db.inventory.findUniqueOrThrow({where:{playerId_itemId:{playerId,itemId:'test_food'}}})).quantity,3);

    await db.player.update({where:{id:playerId},data:{activePetId:sibling.id}});
    const now = await databaseNow(db);
    await db.$transaction(async tx => {
      await createLifetime(tx,sibling.id,new Date(+now-3600000),'UTC','legacy');
      await tx.petLifetime.update({where:{petId:sibling.id},data:{diedAt:now,deathReason:'illness'}});
    });
    const legacy = new CatLifeService(game,jev);
    jev.decide = async () => { throw new Error('Dead pet reached legacy Jev'); };
    await assert.rejects(legacy.advance(owner,randomUUID(),{protocolVersion:2,surface:'interior',automatic:true,event:'observe',intentId:null,expectedRevision:0,target:null}),/passed away/);
  } finally { await db.$disconnect(); }
});

test('claiming an interrupted trip before lifetime settlement preserves its uncertain postcard charge', async t => {
  const db = new Database({ datasources: { db: { url } } }), game = new GameService(db);
  const images = new ImageService(game, loadConfig({ NODE_ENV: 'test', CLIENT_ORIGIN: 'http://localhost', PORT: '0', DATABASE_URL: url }));
  t.after(() => db.$disconnect());
  const start = new Date('2026-03-10T11:00:00Z');
  let now = start;
  t.mock.method(require('../src/database'), 'databaseNow', async () => now);
  const auth = await game.register(randomUUID() + '@test.invalid', '途中告别', 'local trip test password');
  const owner = await game.authenticate('Bearer ' + auth.accessToken);
  const { snapshot } = await game.initialize(owner, randomUUID()), petId = snapshot.pet.id;
  // The first hourly hunger settlement will fall 30 seconds into the 60-second trip.
  const diesAt = new Date(+start + 30000), day = start.toISOString().slice(0, 10), amountFen = 12;
  await db.$transaction(async tx => {
    await createLifetime(tx, petId, new Date(+diesAt - HOUR), 'UTC', 'legacy');
    await tx.petLifetime.update({ where: { petId }, data: { fullnessUnits: 1, portions: 0 } });
  });
  const departure = await game.startTrip(owner, randomUUID(), { expectedRevision: snapshot.revision, loadoutItemIds: ['test_food'] });
  const tripId = departure.body.trip.id;
  const { job, budget } = await db.$transaction(async tx => {
    const job = await tx.imageJob.update({ where: { tripId }, data: { status: 'submitted', submittedAt: start } });
    const budget = await tx.imageBudget.upsert({ where: { day }, create: { day, usedFen: amountFen }, update: { usedFen: { increment: amountFen } } });
    await tx.imageCharge.create({ data: { jobId: job.id, attempt: job.attempt, day, amountFen, status: 'reserved' } });
    return { job, budget };
  });
  now = new Date(departure.body.trip.returnAt);
  assert.ok(now > diesAt);
  assert.equal((await db.petLifetime.findUniqueOrThrow({ where: { petId } })).diedAt, null);

  const result = await game.claimTrip(owner, 'claim-first', tripId);
  const charge = () => db.imageCharge.findUniqueOrThrow({ where: { jobId_attempt: { jobId: job.id, attempt: job.attempt } } });
  assert.deepEqual(result.body.rewards, []);
  assert.equal((await charge()).status, 'uncertain');
  await db.$transaction(async tx => {
    await game.lock(tx, owner.accountId);
    const life = await tx.petLifetime.findUniqueOrThrow({ where: { petId } });
    assert.equal((await settleLifetime(tx, life, now)).diedAt?.getTime(), +diesAt);
  });
  assert.deepEqual((await game.claimTrip(owner, 'claim-again', tripId)).body, result.body);
  const ledger = await db.tripLedger.findMany({ where: { tripId, kind: 'CLAIM' } });
  assert.deepEqual(ledger.map(row => row.items), [[]]);
  assert.equal(await db.collectionEntry.count({ where: { playerId: snapshot.player.id } }), 0);
  assert.equal((await charge()).status, 'uncertain');
  assert.equal((await db.imageBudget.findUniqueOrThrow({ where: { day } })).usedFen, budget.usedFen);
  const cancelled = await db.imageJob.findUniqueOrThrow({ where: { tripId } });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.error, 'TRIP_INTERRUPTED');
  assert.equal(cancelled.imageId, null);
  assert.deepEqual((await images.postcards(owner)).items, []);
  await assert.rejects(images.postcards(owner, job.id), /Postcard was not found/);
});

test('backfill settles pre-month evidence, cuts off same-instant events and travel; pre-death travel stays earnable', async () => {
  const db = new Database({datasources:{db:{url}}}), game = new GameService(db);
  const companion = new CompanionService(game,new EnvironmentService(game),new JevDecisions());
  const images = new ImageService(game,loadConfig({NODE_ENV:'test',CLIENT_ORIGIN:'http://localhost',PORT:'0',DATABASE_URL:url}));
  try {
    const auth = await game.register(randomUUID()+'@test.invalid','晚归之家','a reasonable test password'), owner = await game.authenticate('Bearer '+auth.accessToken);
    const {snapshot} = await game.initialize(owner,randomUUID()), petId = snapshot.pet.id;
    await companion.snapshot(owner,petId);
    const departure = await game.startTrip(owner,randomUUID(),{expectedRevision:snapshot.revision,loadoutItemIds:['test_food']});
    const tripId = departure.body.trip.id;
    const now = await databaseNow(db), born = new Date(+now - 36 * 24 * HOUR);
    const month = monthBoundary(born,'UTC',1), terminal = new Date(+month + HOUR);
    const life = await db.$transaction(async tx => {
      await createLifetime(tx,petId,born,'UTC','legacy');
      return tx.petLifetime.update({where:{petId},data:{nextAt:month,anniversaryAt:terminal,settledHours:Math.floor((+month-+born)/HOUR)-1}});
    });
    const draft = readEventDraft({targetId:null,subject:'雷雨中的毯子',content:'它等着雨停。',currentState:'躲在屋里',possibleImpact:'心情',expectedDuration:'一晚',
      options:[{label:'铺毯子',reaction:'卧在毯子上。',effect:'relaxed'},{label:'陪它听雨',reaction:'它探出头。',effect:'curious'}],autonomous:{reaction:'它守着毯子。',effect:'none'}});
    const addEvent = async (end:Date) => {
      const run = await db.behaviorRun.create({data:{petId,accountId:owner.accountId,source:'scheduled',sourceKey:randomUUID(),requestHash:'0'.repeat(64),timezone:'UTC',localDate:'2026-01-01'}});
      return db.petStoryEvent.create({data:{petId,accountId:owner.accountId,originRunId:run.id,createdAt:new Date(+end-86400000),expiresAt:end,draft:JSON.parse(JSON.stringify(draft)),memoryEpoch:0}});
    };
    const early = await addEvent(new Date(+month-1)), equal = await addEvent(terminal);
    await db.trip.update({where:{id:tripId},data:{startedAt:new Date(+terminal-60000),returnAt:terminal}});
    const postcard = await db.imageJob.update({where:{tripId},data:{status:'submitted',submittedAt:new Date(+terminal-100)}});
    await db.imageCharge.create({data:{jobId:postcard.id,attempt:postcard.attempt,day:'2026-01-01',amountFen:12}});
    const state = await db.petState.findUniqueOrThrow({ where:{petId} });
    const content = await db.petCapability.findFirstOrThrow({where:{petId}});
    const execution = await db.actionExecution.create({data:{petId,contentVersionId:content.contentVersionId,startedAt:new Date(+terminal-60000),endsAt:terminal,stateVersion:state.revision}});
    await db.petState.update({where:{petId},data:{executionId:execution.id}});
    await db.$transaction(async tx => { await game.lock(tx,owner.accountId); await settleLifetime(tx,life,now); });
    assert.equal((await db.petStoryEvent.findUniqueOrThrow({where:{id:equal.id}})).status,'closed');
    const evidence = await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:early.id}});
    const monthly = await db.petLifeMonth.findUniqueOrThrow({where:{petId_month:{petId,month:2}}});
    assert.ok(JSON.stringify(monthly.profile).includes(evidence.id));
    const claim = await game.claimTrip(owner,'lost',tripId);
    assert.deepEqual(claim.body.rewards,[]);
    assert.deepEqual((await game.claimTrip(owner,'lost-replay',tripId)).body,claim.body);
    assert.equal(await db.tripLedger.count({where:{tripId,kind:'CLAIM'}}),1);
    assert.equal((await db.imageJob.findUniqueOrThrow({where:{tripId}})).status,'cancelled');
    assert.equal((await db.imageCharge.findFirstOrThrow({where:{jobId:postcard.id}})).status,'uncertain');
    assert.equal((await db.actionExecution.findUniqueOrThrow({where:{id:execution.id}})).status,'interrupted');
    assert.equal(await db.actionEffectLedger.count({where:{executionId:execution.id,phase:'interrupted'}}),1);
    const room = await companion.snapshot(owner,petId);
    assert.equal(room.execution,null); assert.equal(room.content,null); assert.equal(room.life.intent,null);
    assert.ok(!(await images.postcards(owner)).items.some(c => c.tripId === tripId));
    assert.equal(await db.collectionEntry.count({where:{playerId:snapshot.player.id}}),0);
    const prior = await db.trip.create({data:{playerId:snapshot.player.id,petId:null,configVersion:'legacy',destinationId:'test_forest',loadout:[],rewards:[{itemId:'test_postcard_forest',quantity:1,collectible:true}],startedAt:new Date(+terminal-60001),returnAt:new Date(+terminal-1)}});
    assert.deepEqual((await game.claimTrip(owner,'old-earned',prior.id)).body.rewards,[{itemId:'test_postcard_forest',quantity:1}]);
    const unknown = await db.trip.create({data:{playerId:snapshot.player.id,petId:null,configVersion:'legacy',destinationId:'test_forest',loadout:[],rewards:[{itemId:'test_food',quantity:1,collectible:false}],startedAt:new Date(+terminal-60000),returnAt:terminal}});
    await db.pet.create({data:{playerId:snapshot.player.id,nickname:'旧伙伴',speciesId:'test_species'}});
    await assert.rejects(game.claimTrip(owner,'ambiguous',unknown.id),/unambiguous/);
    assert.equal(await db.tripLedger.count({where:{tripId:unknown.id,kind:'CLAIM'}}),0);
  } finally { await images.onModuleDestroy(); await db.$disconnect(); }
});

test('city consent and active interest evidence determine which public news a pet can know', async () => {
  const { petWorldContext } = await import('../src/pet-world.js');
  const { EnvironmentService } = await import('../src/environment.js');
  const db = new Database({datasources:{db:{url}}});
  const game = new GameService(db);
  try {
    const auth = await game.register(randomUUID()+'@test.invalid','看星星','local test owner password');
    const owner = await game.authenticate('Bearer '+auth.accessToken);
    const petId = (await game.initialize(owner,'init')).snapshot.pet.id;
    const env = new EnvironmentService(game), time = await databaseNow(db);
    const common = { source:'fixture',url:'https://example.org/news/'+petId,occurredAt:time };
    const space = await db.worldBulletin.create({data:{...common,id:randomUUID(),topic:'space',title:'火箭升空'}});
    const local = await db.worldBulletin.create({data:{...common,id:randomUUID(),topic:'earthquake',title:'测试地震',latitude:45,longitude:88}});
    const current = async () => (await petWorldContext(db,petId,await env.snapshot(owner.accountId),+time)).news;
    const relevant = (items: Awaited<ReturnType<typeof current>>, id: string) => items.some(n=>n.id===id);
    assert.ok(!relevant(await current(),space.id));
    await env.update(owner,'test-city',{expectedRevision:0,timezone:'UTC',city:{name:'测试城市',countryCode:'CN',latitude:45,longitude:88}});
    assert.ok(relevant(await current(),local.id));
    await env.revoke(owner,'test-revoke');
    assert.ok(!relevant(await current(),local.id));
    const evidence = await db.memoryEntry.create({ data:{accountId:owner.accountId,petId,scope:'pet',scopeOwnerKey:'pet:'+petId,kind:'preference',canonicalKey:'space.interest',text:'主人很喜欢航天发射。'}});
    assert.ok(relevant(await current(),space.id));
    await db.memoryEntry.update({where:{id:evidence.id},data:{status:'deleted'}});
    assert.ok(!relevant(await current(),space.id));
    await db.worldBulletin.deleteMany({where:{id:{in:[space.id,local.id]}}});
  } finally {await db.$disconnect();}
});

test('late monthly settlement uses the last known temperament at each boundary, including same-time edits and past event evidence', async t => {
  const db = new Database({ datasources:{db:{url}} }), game = new GameService(db);
  const profiles = new CatLifeService(game, new JevDecisions()), life = new LifetimeService(game);
  const { proposeTrait } = await import('../src/profile-evidence.js');
  let at = new Date('2026-01-15T10:00:00Z');
  t.mock.method(require('../src/database'), 'databaseNow', async () => at);
  async function owner() {
    const auth = await game.register(randomUUID()+'@test.invalid','月历','local test owner password');
    const identity = await game.authenticate('Bearer '+auth.accessToken);
    const { snapshot } = await game.initialize(identity, 'init');
    return { identity, petId:snapshot.pet.id };
  }
  const set = async (person: Awaited<ReturnType<typeof owner>>, curiosity: number, nickname = '绵绵') => {
    const previous = await profiles.profile(person.identity);
    return profiles.updateProfile(person.identity, randomUUID(), { expectedRevision:previous.revision, nickname,
      description:'一只小猫', voice:'gentle', temperament:{curiosity,sensitivity:.3,sociability:.7} });
  };
  try {
    const seen = await owner(), blank = await owner();
    await set(seen,.1);
    for (const person of [seen,blank]) {
      await life.get(person.identity, person.petId);
      await db.petLifetime.update({ where:{petId:person.petId}, data:{nextAt:new Date('2026-06-01T00:00:00Z')} });
    }
    at = new Date('2026-03-05T10:00:00Z');
    await set(seen,.4); await set(seen,.6); // Both writes have the same PostgreSQL effective millisecond.
    await set(blank,.2);
    await set(seen,.6,'后来换的名字');
    assert.equal(await db.petTemperamentSnapshot.count({where:{petId:seen.petId}}),3);
    at = new Date('2026-04-15T10:00:00Z');
    await set(seen,.8);
    at = new Date('2026-04-17T10:00:00Z');
    await set(seen,.9);
    for (const day of [9,10,11]) {
      const deadline = new Date('2026-03-' + String(day).padStart(2,'0') + 'T09:00:00Z');
      const evidence = await db.memoryEntry.create({ data:{accountId:seen.identity.accountId,petId:seen.petId,scope:'pet',scopeOwnerKey:'pet:'+seen.petId,kind:'event',canonicalKey:randomUUID(),text:'它好奇地观察雨滴。',updatedAt:deadline} });
      await db.$transaction(async tx => {
        await game.lock(tx,seen.identity.accountId);
        assert.equal(await proposeTrait(tx,seen.identity.accountId,seen.petId,'curiosity',.02,evidence,deadline),day===11);
      });
    }
    assert.equal((await profiles.profile(seen.identity)).temperament.curiosity,.9);
    for (const person of [seen,blank]) {
      await db.$transaction(async tx => {
        await game.lock(tx,person.identity.accountId);
        const row = await tx.petLifetime.findUniqueOrThrow({where:{petId:person.petId}});
        const active = await tx.petLifetime.update({where:{petId:person.petId},data:{nextAt:row.bornAt,settledHours:Math.floor((+at-+row.bornAt)/HOUR)-1}});
        await settleLifetime(tx,active,at);
      });
    }
    async function months(petId: string) {
      return (await db.petLifeMonth.findMany({where:{petId},orderBy:{month:'asc'}})).map(row => (row.profile as {temperament?:{curiosity:number}|null}).temperament?.curiosity ?? null);
    }
    assert.deepEqual(await months(seen.petId),[.1,.1,.62,.8]);
    assert.deepEqual(await months(blank.petId),[null,null,.2,.2]);
  } finally { await db.$disconnect(); }
});
