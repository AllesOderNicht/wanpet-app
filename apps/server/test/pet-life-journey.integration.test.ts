import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { Database } from '../src/database';
import { GameService } from '../src/service';
import { JevDecisions } from '../src/jev';
import { EnvironmentService } from '../src/environment';
import { CompanionService } from '../src/companion-service';
import { LifeEventsService } from '../src/life-events';
import { PetBirthService } from '../src/pet-birth';
import { settleLifetime } from '../src/pet-lifetime';
import { HOUR, monthBoundary } from '../src/lifetime-rules';
import { fixtureArt } from './pet-art-fixture';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');

test('one pet through HTTP birth, Jev, owner response, remembered behavior, growth and memorial', {timeout:45000}, async () => {
  const config = { ...loadConfig({NODE_ENV:'test',DATABASE_URL:url,PORT:'0',CLIENT_ORIGIN:'http://localhost:5173'}), petArt:{unitReserveFen:1,dailyBudgetFen:1000000} };
  const app = await createApp(config);
  await app.listen(0,'127.0.0.1');
  try {
    const db = app.get(Database), game = app.get(GameService), root = await app.getUrl();
    const auth = await game.register(randomUUID()+'@test.invalid','雨窗','a generated test password');
    const identity = await game.authenticate('Bearer '+auth.accessToken);
    async function request(path: string, data?: unknown) {
      const r = await fetch(root+'/v1'+path,{method:data === undefined?'GET':'POST',
        headers:{Authorization:'Bearer '+auth.accessToken,'Content-Type':'application/json','Idempotency-Key':randomUUID()},
        body:data === undefined?undefined:JSON.stringify(data)});
      const body = await r.json() as any;
      assert.ok(r.ok, path+' '+r.status+' '+String(body?.code ?? ''));
      return body;
    }
    const jev = new JevDecisions();
    jev.eventCandidateRoll = () => 0;
    let recalled = false;
    jev.select = async (context,candidates) => {
      recalled = JSON.stringify(context.memories).includes('旧毯');
      const choice = recalled ? 'c_hold' : 'c_event';
      assert.ok(Object.hasOwn(candidates,choice));
      return {request:{},response:{},choice,error:null,httpStatus:200,latencyMs:0};
    };
    const companion = new CompanionService(game,new EnvironmentService(game),jev,false,true);
    const art = new PetBirthService(game,companion,config,{create: async ({sheet}) => fixtureArt(sheet)});
    const story = new LifeEventsService(companion,undefined,{run: async r => {
      await r.text(JSON.stringify({targetId:null,subject:'窗边那条旧毯子',content:'雷声响起，它看向你手里的毯子。',currentState:'在窗边等待',expectedDuration:'等到雨停',possibleImpact:'今后怎样等雨停',options:[
        {label:'铺开旧毯',effect:'relaxed',reaction:'它钻进旧毯，慢慢安心下来。'}, {label:'陪它看雨',effect:'curious',reaction:'它轻轻探头。'}],
        autonomous:{effect:'none',reaction:'它自己等到了雨停。'}}));
    }});
    assert.equal((await request('/me/pet-birth')).status,'empty');
    const birth = await request('/me/pet-birth',{timezone:'Asia/Shanghai',text:'一只喜欢听雨的小生物'});
    const petId = birth.petId, path = '/me/pets/'+petId;
    for (let i=0;i<4;i++) await art.tick(identity.accountId);
    assert.equal((await request('/me/pet-birth')).status,'ready');
    assert.equal((await request('/me/snapshot')).pet.id,petId);
    assert.match((await request('/me/pet/profile')).description, /喜欢听雨/);
    const first = (await request(path+'/appearance')).appearance;
    assert.equal(first.month,1);
    const initial = await request(path+'/lifetime');
    assert.equal(initial.origin,'birth'); assert.equal(initial.birthPillars.length,4);
    await companion.decide(identity.accountId,petId,{key:randomUUID(),intent:'雷雨又来了。'},identity);
    await story.tick();
    const [card] = (await request(path+'/events')).snapshot.events;
    assert.equal(card.subject,'窗边那条旧毯子');
    const result = await request(path+'/events/'+card.id+'/respond',{expectedRevision:card.revision,optionId:card.options[0].id});
    assert.equal(result.value.outcome.actor,'owner');
    await companion.decide(identity.accountId,petId,{key:randomUUID(),intent:'又下雨了。'},identity);
    assert.equal(recalled,true);
    // Advance only the server-side fixture clock. Normal HTTP reads, memory and art queues stay in use.
    const clockOrigin = new Date(Date.parse(initial.bornAt)-32*24*HOUR);
    const secondMonth = monthBoundary(clockOrigin,initial.birthTimezone,1);
    const anniversary = monthBoundary(clockOrigin,initial.birthTimezone,12);
    await db.$transaction(async tx=>{
      await game.lock(tx,identity.accountId);
      await tx.petLifeMonth.update({where:{petId_month:{petId,month:1}},data:{startedAt:clockOrigin}});
      await tx.memoryEntry.updateMany({where:{petId,sourceEventId:card.id},data:{updatedAt:new Date(+secondMonth-1000)}});
      const row = await tx.petLifetime.update({where:{petId},data:{bornAt:clockOrigin,anniversaryAt:anniversary,nextAt:new Date(+clockOrigin+HOUR),settledHours:Math.floor((+secondMonth-+clockOrigin)/HOUR)-1}});
      await settleLifetime(tx,row,secondMonth);
    });
    for(let i=0;i<3;i++) await art.tick(identity.accountId);
    assert.equal((await request(path+'/appearance')).appearance.month,2);
    await db.$transaction(async tx=>{
      await game.lock(tx,identity.accountId);
      const row = await tx.petLifetime.update({where:{petId},data:{settledHours:Math.floor((+anniversary-+clockOrigin)/HOUR)-1}});
      await settleLifetime(tx,row,anniversary);
    });
    assert.equal((await request(path+'/lifetime')).deathReason,'old_age');
    assert.match((await request(path+'/events')).snapshot.events[0].outcome.reaction,/旧毯/);
    const asset = await fetch(root+'/v1'+first.posterPath,{headers:{Authorization:'Bearer '+auth.accessToken}});
    assert.equal(asset.status,200); assert.equal(asset.headers.get('content-type'),'image/png');
    await asset.arrayBuffer();
  } finally { await app.close(); }
});
