import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Database, databaseNow } from '../src/database';
import { GameService } from '../src/service';
import type { LifeEventsSnapshot } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { CompanionService } from '../src/companion-service';
import { EnvironmentService } from '../src/environment';
import { LifeEventsService, closeLifeEvents } from '../src/life-events';
import { JevDecisions } from '../src/jev';
import { ImportantMemoryService } from '../src/important-memory';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { createLifetime, settleLifetime } from '../src/pet-lifetime';
import { ChatService } from '../src/chat-service';
import { HOUR, monthBoundary } from '../src/lifetime-rules';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');

test('Jev → original cards → distinct owner or autonomous outcomes survive races and retries', {timeout:45000}, async () => {
  const db = new Database({ datasources: { db: { url } } });
  try {
    const game = new GameService(db);
    const jev = new JevDecisions();
    const companion = new CompanionService(game, new EnvironmentService(game), jev);
    let roll = 20, choice = 'c_event', calls = 0;
    const contexts: Record<string,unknown>[] = [];
    jev.eventCandidateRoll = () => roll;
    jev.select = async (state, candidates) => {
      contexts.push(state);
      const selected = Object.hasOwn(candidates, choice) ? choice : 'c_hold';
      return { request: {}, response: {}, choice: selected, error: null, latencyMs: 0, httpStatus: 200 };
    };
    let targetId: string | null = null, subject = '雷雨中的小毯子', newsSourceId: string | null = null, evidenceIds: string[] = [];
    let beforeModelReturn: (() => Promise<void>) | null = null;
    const events = new LifeEventsService(companion, undefined, { run: async r => {
      const { task } = JSON.parse(r.prompt);
      calls++;
      if (beforeModelReturn) await beforeModelReturn();
      const draft = { targetId, newsSourceId, evidenceIds, subject, currentState: '在等雨停', expectedDuration: '一整个下午', possibleImpact: '对雨的感受', content: '它从窗边向你看过来。', options: [
        { label: '把毯子铺在它身边', reaction: '它钻进了毯子。', effect: 'relaxed' }, { label: '添入一份背包口粮', reaction: '它闻了闻食盆。', effect: 'feed' }
      ], autonomous: { reaction: '它在椅子下面独自等雨停。', effect: 'none' } };
      await r.text(JSON.stringify(task === 'draft' ? draft : { reaction: '它在你留下的纸箱里坐下。', effect: 'curious' }));
    } });
    async function createOwner() {
      const account = await game.register(randomUUID() + '@example.test','主人','a synthetic password');
      const id = await game.authenticate('Bearer ' + account.accessToken);
      const pet = (await game.initialize(id, randomUUID())).snapshot.pet.id;
      await companion.snapshot(id, pet);
      return { id, pet, token: account.accessToken };
    }
    const one = await createOwner(), two = await createOwner();
    const decide = (owner = one, key = randomUUID()) => companion.decide(owner.id.accountId, owner.pet, { key, intent: '雷雨' }, owner.id);
    const cards = async (owner = one) => (await events.list(owner.id, owner.pet)).snapshot.events;
    assert.equal((await decide()).kind, 'hold');
    assert.ok(!Object.hasOwn(contexts.at(-1)!.candidates as object, 'c_event'));
    roll = 19; choice = 'c_hold';
    assert.equal((await decide()).kind, 'hold');
    assert.ok(Object.hasOwn(contexts.at(-1)!.candidates as object, 'c_event'));
    choice = 'c_event';
    const key = randomUUID();
    assert.equal((await decide(one, key)).kind, 'event');
    await decide(one, key); await Promise.all([events.tick(),events.tick()]);
    assert.equal(calls, 1);
    const first = (await cards())[0]!;
    assert.equal(Date.parse(first.expiresAt) - Date.parse(first.createdAt), 86400000);
    targetId = first.id;
    await decide(); await events.tick();
    const updated = (await cards())[0]!;
    assert.equal(updated.id, first.id); assert.equal(updated.revision, 2); assert.equal(updated.expiresAt, first.expiresAt);
    targetId = null; subject = '一只空箱子';
    await decide(); await events.tick();
    assert.equal((await cards()).filter(v => v.status === 'open').length, 2);
    await assert.rejects(events.list(two.id, one.pet));
    const option = { expectedRevision: 2, optionId: 'option-1' };
    const result = await Promise.allSettled([events.respond(one.id,one.pet,first.id,key,option),events.respond(one.id,one.pet,first.id,randomUUID(),option)]);
    assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
    const memory = await db.memoryEntry.findUniqueOrThrow({ where: { sourceEventId: first.id } });
    assert.match(memory.text, /毯子/); assert.doesNotMatch(memory.text, /食盆|口粮/);
    const box = (await cards()).find(c => c.status === 'open')!;
    const accepted = await events.respond(one.id, one.pet, box.id, randomUUID(), { expectedRevision: box.revision, text: '那就给你留下这个纸箱' });
    assert.equal(accepted.body.value.status, 'responding');
    await db.petStoryEvent.update({ where: { id: box.id }, data: { expiresAt: new Date(0) } });
    await Promise.all([events.tick(),events.tick()]);
    const free = (await cards()).find(c => c.id === box.id)!;
    assert.equal(free.outcome?.actor,'owner'); assert.match(free.outcome!.reaction,/纸箱/);
    subject = '雷雨中的窗户';
    await decide(two); await events.tick();
    const solo = (await cards(two))[0]!;
    await db.petStoryEvent.update({ where: { id: solo.id }, data: { expiresAt: new Date(Date.now() - 30) } });
    await events.respond(two.id,two.pet,solo.id,randomUUID(),{ expectedRevision: 1, text:'错过期限的回应' });
    const alone = await db.memoryEntry.findUniqueOrThrow({ where: { sourceEventId: solo.id } });
    assert.match(alone.text,/独自/); assert.doesNotMatch(alone.text,/错过期限|毯子/);
    choice = 'c_hold'; await decide(two);
    assert.ok(JSON.stringify(contexts.at(-1)!.memories).includes(alone.id)); assert.ok(!JSON.stringify(contexts.at(-1)!.memories).includes(memory.id));

    choice = 'c_event'; await decide(two); await events.tick(); await decide(two); await events.tick();
    const open = (await cards(two)).filter(c => c.status === 'open');
    await db.$transaction(async tx => {
      await companion.lock(tx,two.id.accountId);
      const now = await databaseNow(tx);
      await tx.petStoryEvent.update({ where: { id: open[0]!.id }, data: { expiresAt: new Date(+now - 1000) } });
      await closeLifeEvents(tx,two.pet,now);
    });
    const closed = await cards(two);
    assert.equal(closed.find(c => c.id === open[0]!.id)?.outcome?.actor,'pet');
    assert.equal(closed.find(c => c.id === open[1]!.id)?.status,'closed');

    // Two independent choices commit against a single physical ration.
    if (!await db.petLifetime.findUnique({ where: { petId: one.pet } })) {
      await db.$transaction(async tx => createLifetime(tx, one.pet, await databaseNow(tx), 'UTC', 'legacy', 0));
    }
    const player = await db.player.findUniqueOrThrow({ where: { accountId: one.id.accountId } });
    await db.inventory.update({ where: { playerId_itemId: { playerId: player.id, itemId: 'test_food' } }, data: { quantity: 1 } });
    await decide(); await events.tick(); await decide(); await events.tick();
    const feedCards = (await cards()).filter(c => c.status === 'open');
    const feeds = await Promise.all(feedCards.map(card => events.respond(one.id,one.pet,card.id,randomUUID(),{ expectedRevision: card.revision, optionId:'option-2' })));
    assert.deepEqual(feeds.map(r => r.body.value.outcome?.effect).sort(), ['feed','none']);

    // A confirmed interest is the only connection between this pet and a global news item.
    const source = await db.memoryEntry.create({ data: { accountId: one.id.accountId, petId: one.pet, scope: 'pet', scopeOwnerKey:'pet:' + one.pet,
      kind:'preference', canonicalKey:'test.space', text:'它喜欢看航天发射。' } });
    newsSourceId = randomUUID();
    await db.worldBulletin.create({ data: { id: newsSourceId, occurredAt: await databaseNow(db), topic:'space', source:'NASA', title:'合成测试发射公告', url:'https://www.nasa.gov/' } });
    evidenceIds = [source.id];
    await decide(); await events.tick();
    const newsCard = (await cards()).find(card => card.news?.id === newsSourceId)!;
    assert.equal(newsCard.news?.source, 'NASA');
    await decide(); await events.tick();
    assert.equal((await cards()).filter(card => card.news?.id === newsSourceId).length,1);
    await events.respond(one.id,one.pet,newsCard.id,randomUUID(),{expectedRevision:1,optionId:'option-1'});
    const newsMemory = await db.memoryEntry.findUniqueOrThrow({ where: { sourceEventId:newsCard.id } });
    newsSourceId = null;
    evidenceIds = [newsMemory.id];
    await decide(); await events.tick();
    const child = (await cards()).find(card => card.status === 'open')!;
    await events.respond(one.id,one.pet,child.id,randomUUID(),{expectedRevision:1,optionId:'option-1'});

    // Change an upstream fact during another generation. Persist the original play record,
    // suppress transitive memories and reject the already-outdated model result.
    const memories = new ImportantMemoryService(companion);
    async function changeFact(action: 'update_memory' | 'delete_memory') {
      const room = await db.chatRoom.upsert({ where:{petId:one.pet},create:{petId:one.pet},update:{} });
      const atCursor = await memories.cursor(one.id.accountId);
      const turn = await db.chatTurn.create({data:{petId:one.pet, sessionId:one.id.sessionId, epoch:room.epoch, memoryEpoch:atCursor.memoryEpoch, userText:'请更正或忘记这个偏好',status:'running'}});
      const latest = await db.memoryEntry.findUniqueOrThrow({ where:{id:source.id} });
      await memories.call(one.id,one.pet,turn.id,randomUUID(),action,{ memoryId:source.id,expectedRevision:latest.revision,...(action === 'update_memory' ? {text:'它喜欢看海。'} : {}) },atCursor);
      await db.chatTurn.update({ where:{id:turn.id},data:{status:'completed'} });
    }
    evidenceIds = [source.id];
    const late = await decide();
    beforeModelReturn = () => changeFact('update_memory');
    await events.tick(); beforeModelReturn = null;
    assert.equal((await db.petStoryDraftJob.findUniqueOrThrow({ where:{runId:late.runId} })).status,'obsolete');
    for (const card of [newsCard, child]) {
      assert.equal((await db.memoryEntry.findUniqueOrThrow({ where:{sourceEventId:card.id} })).status,'deleted');
      assert.equal((await cards()).find(c => c.id === card.id)?.status,'resolved');
    }
    // If the evidence is forgotten while a free response is in flight, the model draft cannot write its proposed reaction or recreate the fact.
    await decide(); await events.tick();
    const awaiting = (await cards()).find(c => c.status === 'open')!;
    await events.respond(one.id,one.pet,awaiting.id,randomUUID(),{expectedRevision:1,text:'一起去看看'});
    beforeModelReturn = () => changeFact('delete_memory');
    await events.tick(); beforeModelReturn = null;
    const forgotten = (await cards()).find(c => c.id === awaiting.id)!;
    assert.equal(forgotten.outcome?.source,'rules');
    assert.equal(await db.memoryEntry.count({where:{sourceEventId:awaiting.id}}),0);

    evidenceIds = []; await decide(); await events.tick();
    const wire = (await cards()).find(c => c.status === 'open')!;
    // A season of archived events can fill Node's socket buffer before its first drain.
    const historyRuns = Array.from({length: 30}, () => randomUUID());
    const writtenAt = new Date(Date.parse(wire.createdAt) - 60000);
    await db.behaviorRun.createMany({data: historyRuns.map(id => ({
      id, accountId: one.id.accountId, petId: one.pet, source:'scheduled', sourceKey:id,
      requestHash:'0'.repeat(64), status:'applied', timezone:'UTC', localDate:writtenAt.toISOString().slice(0,10),
    }))});
    await db.petStoryEvent.createMany({data: historyRuns.map(originRunId => ({
      originRunId, accountId:one.id.accountId, petId:one.pet, status:'closed', memoryEpoch:0,
      createdAt:writtenAt, expiresAt:new Date(+writtenAt+86400000), draft:{
        subject: '窗前的雨', currentState:'雨还在下。'.repeat(24), expectedDuration:'一个下午',
        content:'窗外有雨。'.repeat(120), possibleImpact:'下次再遇见雷雨。'.repeat(25),
        options:[{label:'留下一条旧毯子'}, {label:'陪它等雨停'}],
      },
    }))});
    const app = await createApp(loadConfig({ NODE_ENV:'test', DATABASE_URL:url, CLIENT_ORIGIN:'http://localhost:5173', PORT:'0' }));
    const stop = new AbortController();
    try {
      await app.listen(0,'127.0.0.1');
      const path = (await app.getUrl()) + '/v1/me/pets/' + one.pet + '/events';
      const headers = { Authorization:'Bearer ' + one.token };
      const connect = async () => {
        const response = await fetch(path + '/stream',{headers,signal:stop.signal});
        assert.equal(response.status,200);
        const reader = response.body!.getReader(), decoder = new TextDecoder();
        let remaining = '';
        return { reader, next: async () => {
          for (;;) {
            const end = remaining.indexOf('\n\n');
            if (end >= 0) {
              const frame = remaining.slice(0,end); remaining = remaining.slice(end+2);
              if (frame.startsWith('data: ')) return JSON.parse(frame.slice(6));
            } else {
              const part = await reader.read();
              assert.ok(!part.done);
              remaining += decoder.decode(part.value,{stream:true});
            }
          }
        }};
      };
      const firstStream = await connect();
      assert.equal((await firstStream.next()).type,'RUN_STARTED');
      const initialSnapshot = await firstStream.next();
      assert.equal(initialSnapshot.type,'STATE_SNAPSHOT');
      assert.ok(Buffer.byteLength(JSON.stringify(initialSnapshot)) > 65536);
      let activity = await firstStream.next();
      assert.equal(activity.type,'ACTIVITY_SNAPSHOT');
      while (activity.messageId !== 'a2ui-surface-' + wire.id) activity = await firstStream.next();
      assert.equal(activity.content.a2ui_operations[0].createSurface.surfaceId,wire.id);
      const body = { version:'v0.9.1', action:{name:'respond',surfaceId:wire.id,sourceComponentId:'root',timestamp:'2038-01-01T00:00:00.000Z',context:{expectedRevision:wire.revision,optionId:'option-1'}} };
      const http = await fetch(path + '/' + wire.id + '/respond',{method:'POST',headers:{...headers,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify(body)});
      assert.equal(http.status,200);
      assert.equal((await http.json() as any).value.outcome.actor,'owner');
      do { activity = await firstStream.next(); } while (activity.type !== 'ACTIVITY_SNAPSHOT' || activity.messageId !== 'a2ui-surface-' + wire.id);
      assert.equal(activity.content.a2ui_operations.length,1);
      assert.equal(activity.content.a2ui_operations[0].updateDataModel.value.status,'resolved');
      const secondStream = await connect();
      await secondStream.next();
      const snapshot = await secondStream.next();
      assert.equal(snapshot.snapshot.events.find((v: any) => v.id === wire.id).status,'resolved');
      await db.petLifetime.update({ where: { petId: one.pet }, data: { diedAt: await databaseNow(db), deathReason: 'old_age' } });
      const personal = await db.memoryEntry.findUniqueOrThrow({ where: { sourceEventId:wire.id } });
      const edit = await fetch((await app.getUrl()) + '/v1/me/pet/memories/' + personal.id + '/update', {method:'POST', headers:{...headers,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({ expectedRevision:personal.revision,text:'那一晚，主人给它留了熟悉的布垫。' })});
      assert.equal(edit.status,200);
      const forgetKey = randomUUID();
      const base = await app.getUrl();
      const forget = () => fetch((base + '/v1/me/pet/memories/' + personal.id + '/delete'), {method:'POST', headers:{...headers,'Content-Type':'application/json','Idempotency-Key':forgetKey},body:JSON.stringify({ expectedRevision:personal.revision + 1 })});
      assert.equal((await forget()).status,200);
      assert.equal((await forget()).status,200);
      assert.equal((await db.memoryEntry.findUniqueOrThrow({where:{id:personal.id}})).status,'deleted');
      assert.equal((await cards()).find(c => c.id === wire.id)?.outcome?.actor,'owner');
      await game.logout(one.id);
      let terminal;
      do { terminal = await secondStream.next(); } while (terminal.type !== 'RUN_ERROR');
      assert.equal(terminal.type,'RUN_ERROR');
    } finally { stop.abort(); await app.close(); }
  } finally { await db.$disconnect(); }
});

test('the next thunderstorm retrieves only the lived branch for each household over HTTP and PostgreSQL', { timeout: 30000 }, async () => {
  const config = loadConfig({ NODE_ENV: 'test', CLIENT_ORIGIN: 'http://localhost', PORT: '0', DATABASE_URL: url });
  const app = await createApp(config);
  try {
    await app.listen(0, '127.0.0.1');
    const db = app.get(Database), game = app.get(GameService), base = await app.getUrl();
    const storm = { subject: '窗外响起雷声', currentState: '在窗边听雨', expectedDuration: '一场阵雨', possibleImpact: '下次打雷时的反应',
      content: '雷声响起来，它向窗边张望。', targetId: null, evidenceIds: [], options: [
        { label: '留一条蓝毯子', reaction: '它钻进主人留下的蓝毯子。', effect: 'none' },
        { label: '拿出一盏纸灯', reaction: '它围着纸灯坐下了。', effect: 'none' },
      ], autonomous: { reaction: '它独自在矮凳下等雨停。', effect: 'none' } };
    let create = true;
    const jev = new JevDecisions({ model: 'jev-test', apiKey: 'synthetic', baseUrl: 'https://example.test/v1', dailyCalls: 100 }, async (_url, init) => {
      const { state, questions } = JSON.parse(String(init?.body));
      assert.equal(state.environment.weatherCode, 'thunderstorm');
      const texts = state.memories.map((m: {text:string}) => m.text).join('\n');
      const choice = create ? 'c_event' : texts.includes('蓝毯子') ? 'c_mood_sleepy' : texts.includes('矮凳下') ? 'c_mood_uneasy' : 'c_hold';
      assert.ok(Object.hasOwn(questions.activity.criteria, choice));
      return Response.json({ answers: { activity: { type: 'choice', choice, confidence: 1, probabilities: Object.fromEntries(Object.keys(questions.activity.criteria).map(id => [id, Number(id === choice)])) } } });
    });
    jev.eventCandidateRoll = () => create ? 0 : 99;
    const companion = new CompanionService(game, new EnvironmentService(game, true, async () => { throw new Error('Unexpected weather download'); }), jev);
    const events = new LifeEventsService(companion, undefined, { run: async req => { await req.text(JSON.stringify(storm)); } });
    const now = await databaseNow(db), cityId = 'storm-fixture-' + randomUUID();
    await db.cityWeather.create({data:{ cityId, fetchedAt: now, payload: { code: 'thunderstorm', temperatureC: 18, asOf: +now, sunrise: null, sunset: null } }});
    const owner = async () => {
      const account = await game.register(randomUUID() + '@example.test', '主人', 'synthetic password');
      const identity = await game.authenticate('Bearer ' + account.accessToken), { snapshot } = await game.initialize(identity, randomUUID());
      const pet = snapshot.pet.id, headers = { Authorization: 'Bearer ' + account.accessToken };
      await db.environmentPreference.create({data:{ accountId: identity.accountId, consent: 'granted', consentRevision: 1, revision: 1,
        timezone: 'Asia/Shanghai', cityId, cityLabel: '合成测试城', latitude: 30, longitude: 120 }});
      const path = base + '/v1/me/pets/' + pet + '/events';
      return { pet, identity, headers, path, decide: () => companion.decide(identity.accountId, pet, {key:randomUUID(), intent:'看看现在想做什么'}, identity) };
    };
    const a = await owner(), b = await owner();
    for (const player of [a,b]) assert.equal((await player.decide()).kind,'event');
    await events.tick();
    const read = async (player: typeof a) => {
      const res = await fetch(player.path,{headers:player.headers});
      assert.equal(res.status,200);
      const payload = await res.json() as LifeEventsSnapshot;
      assert.equal(payload.snapshot.events.length,1);
      return payload.snapshot.events[0]!;
    };
    const first = await read(a), second = await read(b);
    assert.equal(first.content,second.content); assert.deepEqual(first.options,second.options); assert.notEqual(first.id,second.id);
    const post = await fetch(a.path + '/' + first.id + '/respond',{method:'POST',headers:{...a.headers,'Content-Type':'application/json','Idempotency-Key':randomUUID()},
      body:JSON.stringify({expectedRevision:first.revision,optionId:'option-1'})});
    assert.equal(post.status,200);
    const deadline = new Date(+await databaseNow(db) - 1);
    await db.petStoryEvent.update({where:{id:second.id},data:{createdAt:new Date(+deadline-86400000),expiresAt:deadline}});
    await events.tick();
    assert.equal((await read(a)).outcome?.actor,'owner'); assert.equal((await read(b)).outcome?.actor,'pet');
    const rememberedA = await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:first.id}}), rememberedB = await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:second.id}});
    create = false;
    for (const [player, own, other, expected, forbidden, mood] of [
      [a, rememberedA, rememberedB, '蓝毯子', '矮凳下', 'sleepy'], [b, rememberedB, rememberedA, '矮凳下', '蓝毯子', 'uneasy'],
    ] as const) {
      // Move the storm memory out of the default eight-most-recent window. A weather match must recover it.
      const later = new Date(+await databaseNow(db) + 1);
      await db.memoryEntry.createMany({data:Array.from({length:10},(_,i)=>({ accountId:player.identity.accountId,petId:player.pet,scope:'pet',scopeOwnerKey:'pet:'+player.pet,
        kind:'fact',canonicalKey:'daily.'+i,text:'今天午后打了个盹。',updatedAt:later }))});
      const next = await player.decide();
      const run = await db.behaviorRun.findUniqueOrThrow({where:{id:next.runId}});
      // Check the actual persisted systemone request, including evidence IDs, not just the visible mood.
      const request = run.request as unknown as {state:{environment:{weatherCode:string};memories:Array<{id:string;text:string}>}};
      assert.equal(request.state.environment.weatherCode,'thunderstorm');
      const ownEvidence = request.state.memories.find(m => m.id === own.id);
      assert.ok(ownEvidence?.text.includes(expected));
      assert.ok(!request.state.memories.some(m => m.id === other.id || m.text.includes(forbidden) || m.text.includes('纸灯')));
      assert.equal(next.status,'applied'); assert.equal((await companion.snapshot(player.identity,player.pet)).life.mood?.label,mood);
    }
  } finally { await app.close(); }
});

test('deleting raw source chat retracts authored cards and their descendants without losing independently confirmed memories', { timeout: 30000 }, async () => {
  const app = await createApp(loadConfig({ NODE_ENV: 'test', CLIENT_ORIGIN: 'http://localhost', PORT: '0', DATABASE_URL: url }));
  const db = app.get(Database), game = app.get(GameService), chat = app.get(ChatService), jev = new JevDecisions();
  const companion = new CompanionService(game, new EnvironmentService(game), jev);
  jev.eventCandidateRoll = () => 0;
  jev.select = async () => ({ request:{}, response:{}, choice:'c_event', error:null, latencyMs:1, httpStatus:200 });
  const secret = '阁楼那条星星毯子';
  let selected: string[] = [], targetId: string | null = null, duringDraft: (() => Promise<unknown>) | undefined;
  let supplied: string[] = [], visibleCards: string[] = [];
  const stories = new LifeEventsService(companion, undefined, { run: async request => {
    const { task,context } = JSON.parse(request.prompt);
    if (task === 'draft') {
      supplied = context.history.map((h: { id: string }) => h.id);
      visibleCards = context.ongoingEvents.map((card:{id:string}) => card.id);
      await duringDraft?.();
      await request.text(JSON.stringify({ targetId, evidenceIds:selected, subject:secret, currentState:'在阁楼等候', expectedDuration:'这一晚',
        possibleImpact:'留下今晚的经历', content:'今晚它想起了' + secret, options:[
          { label:'在毯子旁坐下', effect:'curious', reaction:'它探头看了看星星。' }, { label:'一起听雨', effect:'none', reaction:'它静静地趴下。' },
        ], autonomous:{ effect:'relaxed', reaction:'它等到雨停。' } }));
    } else { await request.text(JSON.stringify({effect:'none',reaction:'它看着那条毯子。'})); }
  } });
  try {
    const account = await game.register(randomUUID()+'@example.test','主人','a synthetic password');
    const owner = await game.authenticate('Bearer '+account.accessToken), petId = (await game.initialize(owner, randomUUID())).snapshot.pet.id;
    await companion.snapshot(owner, petId);
    const room = await db.chatRoom.upsert({where:{petId},create:{petId},update:{}});
    const turn = (userText:string) => db.chatTurn.create({data:{petId,sessionId:owner.sessionId,epoch:room.epoch,userText,status:'completed',reply:'我听到了。'}});
    const source = await turn('我有'+secret);
    const decide = () => companion.decide(owner.accountId,petId,{ key:randomUUID(), intent:'毯子' },owner);
    const create = async () => {
      const run = await decide(); await stories.tick();
      return db.petStoryEvent.findUniqueOrThrow({where:{originRunId:run.runId}});
    };
    const respond = (id:string,key=randomUUID()) => stories.respond(owner,petId,id,key,{expectedRevision:1,optionId:'option-1'});
    const first = await create(), receipt = randomUUID();
    assert.deepEqual(supplied,[source.id]);
    await respond(first.id,receipt);
    const original = await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:first.id}});
    const corrected = await create(); await respond(corrected.id);
    const kept = await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:corrected.id}});
    await chat.manageMemory(owner,randomUUID(),'update',kept.id,'主人另外确认：它喜欢安静的午后。',kept.revision);
    const open = await create();
    // The original turn falls outside the exact window. Continuing its card and
    // opening a different card from the visible story both inherit its source.
    for (let n=0;n<11;n++) await turn('数一数窗边的小花 '+n);
    targetId=open.id; await decide(); await stories.tick(); targetId=null;
    assert.ok(!supplied.includes(source.id));
    const ambient=await create();
    assert.ok(!supplied.includes(source.id)); assert.ok(visibleCards.includes(open.id));
    assert.equal(await db.petStoryEvidence.count({where:{eventId:ambient.id}}),0);
    assert.equal(await db.petStoryTurnEvidence.count({where:{eventId:ambient.id,turnId:source.id}}),1);
    await respond(ambient.id);
    selected=[original.id];
    const child = await create(); selected=[];
    assert.equal(await db.petStoryTurnEvidence.count({where:{eventId:child.id,turnId:source.id}}),1);
    await respond(child.id);
    const childMemory = await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:child.id}});
    const free = await create();
    await stories.respond(owner,petId,free.id,randomUUID(),{expectedRevision:1,text:'陪它听雨'});
    const late = await decide();
    duringDraft=()=>chat.control(owner,randomUUID(),source.id,'delete');
    await stories.tick();
    assert.equal((await db.petStoryDraftJob.findUniqueOrThrow({where:{runId:late.runId}})).status,'obsolete');
    assert.equal(await db.petStoryEvent.count({where:{originRunId:late.runId}}),0);
    for (const id of [original.id,childMemory.id,(await db.memoryEntry.findUniqueOrThrow({where:{sourceEventId:ambient.id}})).id]) {
      const memory = await db.memoryEntry.findUniqueOrThrow({where:{id}});
      assert.equal(memory.status,'deleted'); assert.equal(memory.text,'');
    }
    assert.equal((await db.memoryEntry.findUniqueOrThrow({where:{id:kept.id}})).status,'active');
    const list = (await stories.list(owner,petId)).snapshot;
    assert.ok(!JSON.stringify(list).includes(secret));
    const completed = list.events.find(c=>c.id===first.id)!;
    assert.equal(completed.status,'resolved'); assert.equal(completed.outcome?.actor,'owner'); assert.equal(completed.outcome?.effect,'curious');
    assert.equal(completed.outcome?.response,'选择了第 1 项');
    assert.equal(completed.outcome?.at,(await respond(first.id,receipt)).body.value.outcome?.at);
    assert.equal((await respond(first.id,receipt)).body.value.subject,completed.subject);
    assert.equal(list.events.find(c=>c.id===free.id)?.outcome?.actor,'owner');
    assert.equal(list.events.find(c=>c.id===free.id)?.outcome?.response,'提交了自己的回应');
    assert.equal(list.events.find(c=>c.id===open.id)?.status,'closed');
    assert.equal(await db.memoryEntry.count({where:{sourceEventId:free.id,status:'active'}}),0);
    await assert.rejects(stories.respond(owner,petId,open.id,randomUUID(),{expectedRevision:2,optionId:'option-1'}),/Refresh the event/);
    // A month subsequently replays deadlines. Closed cards must not become
    // evidence and a separately corrected fact must still reach this month.
    const born = new Date(Date.now()-3600000), anniversary = monthBoundary(born,'UTC',1);
    await db.$transaction(async tx => {
      await game.lock(tx,owner.accountId);
      await createLifetime(tx,petId,born,'UTC','legacy');
      const life = await tx.petLifetime.update({where:{petId},data:{settledHours:Math.floor((+anniversary-+born)/HOUR)-1,nextAt:anniversary}});
      await settleLifetime(tx,life,anniversary);
      await closeLifeEvents(tx,petId,new Date(+anniversary+1000));
    });
    const month = await db.petLifeMonth.findUniqueOrThrow({where:{petId_month:{petId,month:2}}});
    assert.ok(JSON.stringify(month.profile).includes(kept.id));
    assert.ok(!JSON.stringify(month.profile).includes(original.id));
    assert.equal(await db.memoryEntry.count({where:{sourceEventId:open.id}}),0);
  } finally { await app.close(); }
});

test('a legacy card without a trace keeps its story and memory until an actual possible source is withdrawn', async () => {
  const app = await createApp(loadConfig({ NODE_ENV:'test', CLIENT_ORIGIN:'http://localhost', PORT:'0', DATABASE_URL:url }));
  const db=app.get(Database), game=app.get(GameService), chat=app.get(ChatService), companion=app.get(CompanionService);
  const stories=new LifeEventsService(companion);
  try {
    const auth=await game.register(randomUUID()+'@example.test','主人','a synthetic password');
    const owner=await game.authenticate('Bearer '+auth.accessToken),petId=(await game.initialize(owner,randomUUID())).snapshot.pet.id;
    await companion.snapshot(owner,petId);
    const now=await databaseNow(db),cutoff=new Date(+now-120000);
    const room=await db.chatRoom.upsert({where:{petId},create:{petId},update:{}});
    const turn=(at:Date)=>db.chatTurn.create({data:{petId,sessionId:owner.sessionId,epoch:room.epoch,status:'completed',userText:'园子里开花了',createdAt:at}});
    const possible=await turn(new Date(+cutoff-1000)), unrelated=await turn(new Date(+cutoff+1000));
    const run=await db.behaviorRun.create({data:{petId,accountId:owner.accountId,source:'scheduled',sourceKey:randomUUID(),requestHash:'0'.repeat(64),timezone:'UTC',localDate:'2026-11-26'}});
    const card=await db.petStoryEvent.create({data:{petId,accountId:owner.accountId,originRunId:run.id,memoryEpoch:0,
      chatEvidenceBefore:cutoff,status:'resolved',createdAt:cutoff,expiresAt:new Date(+cutoff+86400000),
      draft:{subject:'花园初开',currentState:'已看过',expectedDuration:'一个早晨',possibleImpact:'花园中的记忆',content:'一起看过了园子里的花。',options:[]},
      outcome:{actor:'owner',at:cutoff.toISOString(),response:'陪它看花',reaction:'它安静地坐下。',source:'agent',effect:'relaxed'}}});
    const memory=await db.memoryEntry.create({data:{petId,accountId:owner.accountId,sourceEventId:card.id,scope:'pet',scopeOwnerKey:'pet:'+petId,kind:'event',canonicalKey:'event.'+card.id,text:'一起看过了园子里的花。'}});
    const view=async()=>(await stories.list(owner,petId)).snapshot.events.find(c=>c.id===card.id)!;
    assert.equal((await view()).subject,'花园初开');
    await chat.control(owner,randomUUID(),unrelated.id,'delete');
    assert.equal((await view()).subject,'花园初开');
    assert.equal((await db.memoryEntry.findUniqueOrThrow({where:{id:memory.id}})).status,'active');
    await chat.control(owner,randomUUID(),possible.id,'delete');
    const redacted=await view();
    assert.equal(redacted.status,'resolved'); assert.equal(redacted.outcome?.at,cutoff.toISOString());
    assert.equal(redacted.outcome?.actor,'owner'); assert.equal(redacted.outcome?.effect,'relaxed');
    assert.doesNotMatch(JSON.stringify(redacted),/花园|看花/);
    assert.equal((await db.memoryEntry.findUniqueOrThrow({where:{id:memory.id}})).status,'deleted');
  } finally {await app.close();}
});
