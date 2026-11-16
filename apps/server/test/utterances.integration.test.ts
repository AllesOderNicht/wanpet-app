import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { GameService } from '../src/service';
import { CompanionService } from '../src/companion-service';
import { UtteranceService } from '../src/utterances';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { databaseNow } from '../src/database';
import type { UtteranceMode } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { AgentRequest } from '../src/pet-agent';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');
const wait = async (fn: () => Promise<boolean>) => { for (let i=0;i<250;i++) { if (await fn()) return; await new Promise(resolve=>setTimeout(resolve,20)); } throw new Error('Timed out'); };
test('durable autonomous utterances and shared bubble state', { timeout: 60000 }, async t => {
  const config = loadConfig({ NODE_ENV:'test', DATABASE_URL:url, PORT:'0', CLIENT_ORIGIN:'http://localhost:5173', TOKEN_HUB_API_KEY:'synthetic', PET_CHAT_ENABLED:'true' });
  const app = await createApp(config), game=app.get(GameService), companion=app.get(CompanionService), utterances=app.get(UtteranceService), chats=app.get(ChatService), db=game.db;
  app.get(ChatExpressions).selector=async()=> 'calm';
  chats.agent={run:async input=>{await input.text('我在听。');}};
  let mode:UtteranceMode='question', calls=0, last:AgentRequest|undefined, seen:Record<string,any>={};
  let write:(request:AgentRequest)=>Promise<void>=async request=>{await request.text(mode==='question'?'上次说的散步，后来去了吗？':mode==='thought'?'阳光暖暖的，好想再趴一会儿。':'窗边的光慢慢移过来了。');request.usage?.({input_tokens:10,cached_input_tokens:0,output_tokens:10});};
  utterances.agent={run:async request=>{calls++;last=request;await write(request);}};
  companion.jev.select=async(context,candidates)=>{seen=candidates;const choice=Object.entries(candidates).find(([,c])=>c.kind==='utterance'&&c.mode===mode)?.[0]??'c_hold';return {choice,request:{fixture:true},response:{choice},error:null,httpStatus:200,latencyMs:1};};
  await app.listen(0,'127.0.0.1');
  const account=await game.register(`utterance_${randomUUID()}@example.test`,'测试主人','utterance test password 123'),identity=await game.authenticate('Bearer '+account.accessToken), petId=(await game.initialize(identity,'init')).snapshot.pet.id;
  await companion.snapshot(identity,petId);
  const schedule=async()=>{
    const now=await databaseNow(db);
    const state=await db.petState.update({where:{petId},data:{scheduleToken:{increment:1},scheduleLeaseUntil:new Date(+now+45000)}});
    const source={key:`scheduled:${petId}:${state.scheduleToken}`,intent:'Autonomous daily life.',scheduleToken:state.scheduleToken};
    return {result:await companion.decide(identity.accountId,petId,source),source};
  };
  const complete=async()=>{const scheduled=await schedule();assert.equal(scheduled.result.kind,'utterance');await utterances.tick();await wait(async()=>!['queued','generating'].includes((await db.petUtteranceJob.findUniqueOrThrow({where:{runId:scheduled.result.runId}})).status));return scheduled;};
  const http=async(path:string,body?:unknown,token=account.accessToken,key=randomUUID())=>{const response=await fetch(await app.getUrl()+'/v1/'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json() as any};};
  const route=`me/pets/${petId}/utterances`;
  try {
    await t.test('offline generation publishes all three modes exactly once without a user session or state change',async()=>{
      const before=await db.petState.findUniqueOrThrow({where:{petId}});
      for(const next of ['question','monologue','thought'] as const){mode=next;const {result,source}=await complete();const bubble=await utterances.latest(identity,petId);assert.equal(bubble.utterance?.mode,next);assert.equal(last?.purpose,'utterance');await assert.rejects(last!.tool('create_memory',{}),/TOOL_NOT_ALLOWED/);assert.equal(JSON.parse(last!.prompt).displayName,null);const replay=await companion.decide(identity.accountId,petId,source);assert.equal(replay.runId,result.runId);await utterances.tick();}
      assert.equal(calls,3);assert.equal(await db.chatTurn.count({where:{petId,origin:'pet',userText:'',sessionId:null}}),3);assert.equal(await db.chatUsage.count({where:{accountId:identity.accountId}}),0);
      const after=await db.petState.findUniqueOrThrow({where:{petId}});assert.deepEqual(after.state,before.state);assert.equal(after.revision,before.revision);
      assert.equal((await chats.history(identity)).turns.filter(turn=>turn.origin==='pet').length,3);
    });
    await t.test('cross-device acknowledgements are idempotent and old reads cannot clear a new bubble',async()=>{
      const old=(await utterances.latest(identity,petId)).utterance!;const key=randomUUID();
      const first=await http(`${route}/${old.id}/acknowledge`,{},undefined,key),again=await http(`${route}/${old.id}/acknowledge`,{},undefined,key);assert.equal(first.status,200);assert.deepEqual(first.body,again.body);assert.equal(first.body.utterance,null);
      mode='question';await complete();const next=(await utterances.latest(identity,petId)).utterance!;assert.notEqual(next.id,old.id);
      assert.equal((await http(`${route}/${old.id}/acknowledge`,{})).body.utterance.id,next.id);
      assert.equal((await http(`${route}/latest`)).body.utterance.id,next.id);
      const other=await game.register(`other_${randomUUID()}@example.test`,'别的主人','utterance test password 123');assert.equal((await http(`${route}/latest`,undefined,other.accessToken)).status,404);assert.equal((await http(`${route}/${next.id}/acknowledge`,{},other.accessToken)).status,404);assert.equal((await http(`${route}/latest`,undefined,'')).status,401);
    });
    await t.test('deleting the latest message clears the bubble without resurfacing old ones',async()=>{
      const latest=(await utterances.latest(identity,petId)).utterance!;await chats.control(identity,randomUUID(),latest.id,'delete');assert.equal((await utterances.latest(identity,petId)).utterance,null);
    });
    await t.test('queued and running user replies remove only the utterance candidates',async()=>{
      const room=await db.chatRoom.findUniqueOrThrow({where:{petId}});const turn=await db.chatTurn.create({data:{petId,sessionId:identity.sessionId,epoch:room.epoch,userText:'你好',status:'running'}});
      const result=await schedule();assert.equal(result.result.kind,'hold');assert.ok(!Object.values(seen).some(c=>c.kind==='utterance'));assert.ok(Object.values(seen).some(c=>c.kind==='mood'));
      await db.chatTurn.update({where:{id:turn.id},data:{status:'completed',reply:'我在这里。'}});
      assert.equal((await schedule()).result.kind,'hold');
      await db.chatTurn.update({where:{id:turn.id},data:{createdAt:new Date(Date.now()-600001)}});

    });
    await t.test('new user input takes priority over a proactive generation in flight',async()=>{
      let release=()=>{},entered=false;const gate=new Promise<void>(resolve=>{release=resolve;});const original=write;
      write=async request=>{entered=true;await gate;await request.text('要不要一起看看窗外？');};
      const {result}=await schedule();await utterances.tick();await wait(async()=>entered);
      const submitted=await chats.submit(identity,randomUUID(),{text:'现在想和你聊聊',surface:'interior'}) as {body:{id:string}};
      release();await wait(async()=> (await db.petUtteranceJob.findUniqueOrThrow({where:{runId:result.runId}})).status==='cancelled');assert.equal(await db.chatTurn.count({where:{utteranceRunId:result.runId}}),0);
      await chats.tick();await wait(async()=> (await db.chatTurn.findUniqueOrThrow({where:{id:submitted.body.id}})).status==='completed');
      assert.equal((await schedule()).result.kind,'hold');
      await db.chatTurn.update({where:{id:submitted.body.id},data:{createdAt:new Date(Date.now()-600001)}});write=original;
    });
    await t.test('changed memories invalidate in-flight content',async()=>{
      let release=()=>{},entered=false;const gate=new Promise<void>(resolve=>{release=resolve;});const original=write;
      write=async request=>{entered=true;await gate;await request.text('刚才提到的事情怎么样了？');};
      const {result}=await schedule();await utterances.tick();await wait(async()=>entered);await db.accountMemoryState.update({where:{accountId:identity.accountId},data:{memoryRevision:{increment:1},memoryEpoch:{increment:1}}});release();await wait(async()=> (await db.petUtteranceJob.findUniqueOrThrow({where:{runId:result.runId}})).status==='cancelled');assert.equal(await db.chatTurn.count({where:{utteranceRunId:result.runId}}),0);write=original;
    });
    await t.test('multiple workers claim one request and failures never create partial messages or auto-retry',async()=>{
      const second=new UtteranceService(companion,config,utterances.agent), original=write;
      try{const before=calls;const {result}=await schedule();await Promise.all([utterances.tick(),second.tick()]);await wait(async()=> (await db.petUtteranceJob.findUniqueOrThrow({where:{runId:result.runId}})).status==='completed');assert.equal(calls,before+1);
        write=async request=>{await request.text('猫'.repeat(61));};const invalid=await complete();assert.equal((await db.petUtteranceJob.findUniqueOrThrow({where:{runId:invalid.result.runId}})).status,'failed');
        write=async()=>{throw new Error('synthetic timeout');};const failed=await complete(),count=calls;await utterances.tick();assert.equal(calls,count);assert.equal(await db.chatTurn.count({where:{utteranceRunId:failed.result.runId}}),0);assert.equal((await db.petUtteranceJob.findUniqueOrThrow({where:{runId:failed.result.runId}})).status,'unknown');
      }finally{write=original;await second.close();}
    });
    await t.test('interrupted dispatched jobs become unknown without replay',async()=>{
      const {result}=await schedule(),before=calls;await db.petUtteranceJob.update({where:{runId:result.runId},data:{status:'generating',leaseOwner:randomUUID(),leaseUntil:new Date(0)}});await utterances.tick();assert.equal(calls,before);assert.equal((await db.petUtteranceJob.findUniqueOrThrow({where:{runId:result.runId}})).status,'unknown');
    });
    await t.test('offline expressions do not push the last ten user conversations out of context',async()=>{
      const room=await db.chatRoom.findUniqueOrThrow({where:{petId}}),memory=await db.accountMemoryState.findUniqueOrThrow({where:{accountId:identity.accountId}});
      for(let i=0;i<10;i++)await db.chatTurn.create({data:{petId,sessionId:identity.sessionId,epoch:room.epoch,memoryEpoch:memory.memoryEpoch,userText:`旧话题${i}`,reply:'我记得这段对话。',status:'completed',createdAt:new Date(Date.now()-86400000+i*1000)}});
      for(let i=0;i<12;i++)await complete();
      const history=JSON.parse(last!.prompt).context.history as Array<{origin:string;user?:string}>;
      assert.equal(history.filter(turn=>turn.origin==='user').length,10);assert.equal(history.filter(turn=>turn.origin==='pet').length,10);assert.ok(history.some(turn=>turn.user==='旧话题0'));
      const context=JSON.parse(last!.prompt).context;assert.ok(!('user' in history.find(turn=>turn.origin==='pet')!));assert.equal(context.memoryEpoch,memory.memoryEpoch);
    });
    await t.test('a proactive message cannot invalidate the facial selection for the last user message',async()=>{
      const expressions=app.get(ChatExpressions),original=expressions.selector;let release:(value:string)=>void=()=>{},entered=false;
      expressions.selector=async()=>{entered=true;return new Promise<string>(resolve=>{release=resolve;});};
      try{
        const submitted=await chats.submit(identity,randomUUID(),{text:'今天很开心',surface:'interior'}) as {body:{id:string}};
        await chats.tick();await wait(async()=>entered&&(await db.chatTurn.findUniqueOrThrow({where:{id:submitted.body.id}})).status==='completed');
        await db.chatTurn.update({where:{id:submitted.body.id},data:{createdAt:new Date(Date.now()-600001)}});
        await complete();release('happy');await wait(async()=>{await expressions.tick();return (await expressions.view(identity,petId)).expression.key==='happy';});
      }finally{release('calm');expressions.selector=original;}
    });
    await t.test('worker recovery cancels old unsent expressions instead of generating stale history',async()=>{
      const {result}=await schedule(),before=calls;
      await db.petUtteranceJob.update({where:{runId:result.runId},data:{createdAt:new Date(Date.now()-121000)}});
      await utterances.tick();const job=await db.petUtteranceJob.findUniqueOrThrow({where:{runId:result.runId}});
      assert.equal(job.status,'cancelled');assert.equal(job.error,'UTTERANCE_EXPIRED');assert.equal(job.context,null);assert.equal(calls,before);
    });
  }finally{await utterances.close();await app.close();}
});
