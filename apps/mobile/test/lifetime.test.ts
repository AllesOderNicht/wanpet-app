import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Session, type Journal} from '../src/session/Session';
import {surfaceCards} from '../src/session/lifetime-wire';
import type {NativeChatStreamEvent} from '../src/session/chat-stream';
import type {LifeEventTransport} from '../src/session/life-event-stream';
import {memoryCredentials} from './credentials';
import type {LifeEventCard, LifeEventsSnapshot} from '../../../packages/contracts/src/index';

const petId='00000000-0000-4000-8000-000000000001';
const card:LifeEventCard={id:'00000000-0000-4000-8000-000000000002',status:'open',revision:1,subject:'毯子',currentState:'等候',expectedDuration:'半天',possibleImpact:'安心',content:'它把毯子拖到门边。',options:[{id:'watch',label:'看看'}],createdAt:'2026-11-25T00:00:00.000Z',expiresAt:'2026-11-26T00:00:00.000Z',outcome:null};
const entry: LifeEventsSnapshot['snapshot']={petId,events:[card],before:null,a2ui_operations:[
 {version:'v0.9.1',createSurface:{surfaceId:card.id,catalogId:'urn:wanpet:life-events:1'}},
 {version:'v0.9.1',updateComponents:{surfaceId:card.id,components:[{id:'root',component:'LifeEventCard',event:{path:'/event'},action:{event:{name:'respond'}}}]}},
 {version:'v0.9.1',updateDataModel:{surfaceId:card.id,path:'/event',value:card}},
]};
test('only the native event catalog, component, action and same-pet cards are rendered',()=>{
 assert.deepEqual(surfaceCards(entry),[card]);
 for(const [from,to] of [['urn:wanpet:life-events:1','other'],['LifeEventCard','WebView'],['respond','navigate']]){
  assert.throws(()=>surfaceCards(JSON.parse(JSON.stringify(entry).replace(from,to))),/INVALID_RESPONSE/);
 }
 assert.deepEqual(surfaceCards({...entry,a2ui_operations:undefined}),[card]);
});
test('no-save accounts open birth and an interrupted event response replays the identical action timestamp and key',async()=>{
 const disk=new Map<string,string>();const journal:Journal={read:async k=>disk.get(k)??null,write:async(k,v)=>{disk.set(k,v);},remove:async k=>{disk.delete(k);}};
 let n=0,newAccount=true,available=false,owner='account-1';
 const actions:Array<{body:unknown;key:string|null}>=[];
 const paths:string[]=[];
 const session=new Session({baseURL:'https://example.test/v1',development:false,now:()=>100,key:()=>String(++n).padStart(48,'0'),journal,credentials:memoryCredentials(),
  fetch:async(input,init)=>{
   const path=String(input).replace('https://example.test/v1','');paths.push(path);let status=200,data:unknown;
   if(path==='/auth/login')data={account:{id:owner,email:'cat@example.test',username:'cat'},accessToken:'x'.repeat(43),expiresAt:'2030-11-25T00:00:00.000Z'};
   else if(path==='/me/snapshot'){if(newAccount){status=409;data={code:'PLAYER_NOT_INITIALIZED'};}else data={player:{id:'p',accountId:'account-1',username:'cat'},pet:{id:petId,speciesId:'pet',nickname:'苔团',status:'AT_HOME'},configVersion:'v1',inventory:[],collection:[],revision:1,serverNow:card.createdAt,activeTrip:null};}
   else if(path==='/me/pet-birth')data={status:'empty',petId:null,error:null};
   else if(path.endsWith('/events'))data={type:'STATE_SNAPSHOT',snapshot:entry};
   else if(path.endsWith('/respond')){
    actions.push({key:new Headers(init?.headers).get('Idempotency-Key'),body:JSON.parse(String(init?.body))});
    if(!available)throw Error('offline');
    data={type:'CUSTOM',name:'wanpet.life-event.updated',value:{...card,status:'responding',revision:2}};
   }else {status=404;data={code:'NOT_FOUND'};}
   return new Response(JSON.stringify(data),{status});
  }});
 await session.authenticate('cat@example.test','password1');
 assert.equal(session.state.birth?.status,'empty');assert.ok(!paths.includes('/me/initialize'));
 newAccount=false;await session.refresh();await session.readLifeEvents();
 await assert.rejects(session.respondLifeEvent(card,{text:'把毯子留在车上'}),/NETWORK/);
 available=true;await session.respondLifeEvent(card,{text:'把毯子留在车上'});
 assert.equal(actions.length,2);assert.deepEqual(actions[0],actions[1]);
 const body=actions[1]!.body as {action:{surfaceId:string;context:{text:string};timestamp:string}};
 assert.equal(body.action.surfaceId,card.id);assert.equal(body.action.context.text,'把毯子留在车上');
 assert.ok(Number.isFinite(Date.parse(body.action.timestamp)));assert.equal(session.state.eventCards?.[0]?.revision,2);
 owner='account-2'; newAccount=true;
 await session.authenticate('other@example.test','password2');
 assert.equal(session.state.account?.id,owner);
 assert.equal(session.state.birth?.status,'empty');
 assert.equal(session.state.eventCards,undefined);
 assert.equal(session.state.snapshot,null);
});

test('foreground event snapshots and surfaces are scoped, revisions are monotonic, REST takes over offline and background releases the connection', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let key = 0, listing = 0, lag = false;
  let release!: () => void;
  const paused = new Promise<void>(done => { release = done; });
  const streams: string[] = [], stopped: string[] = [];
  const listeners = new Set<(event: NativeChatStreamEvent) => void>();
  const seq = new Map<string,number>();
  const transport: LifeEventTransport = {
    async start(id, ownedPet, token) { assert.equal(ownedPet, petId); assert.equal(token, 'x'.repeat(43)); streams.push(id); },
    async stop(id) { stopped.push(id); },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  function frame(value: unknown, connectionId = streams.at(-1)!) {
    const n = (seq.get(connectionId) ?? 0) + 1; seq.set(connectionId, n);
    for (const listener of listeners) listener({connectionId, seq:n, type:'lines', lines:['data: ' + JSON.stringify(value), '']});
  }
  const start = {type:'RUN_STARTED', threadId:petId, runId:'00000000-0000-4000-8000-000000000003'};
  const snapshot = {type:'STATE_SNAPSHOT', snapshot:{petId, events:[card], before:null}};
  const update = (revision: number) => ({type:'CUSTOM', name:'wanpet.life-event.updated', value:{...card, revision, currentState:'第' + revision + '版'}});
  const session = new Session({
    baseURL:'https://example.test/v1', development:false, now:() => 100, key:() => String(++key).padStart(48,'0'), journal:memoryCredentials(), credentials:memoryCredentials(),
    lifeEventStream:transport, fetch:async input => {
      const path = String(input).replace('https://example.test/v1','');
      if (path === '/auth/login') return Response.json({account:{id:'owner',email:'cat@example.test',username:'cat'},accessToken:'x'.repeat(43),expiresAt:'2030-11-25T00:00:00.000Z'});
      if (path === '/me/snapshot') return Response.json({player:{id:'p',accountId:'owner',username:'cat'},pet:{id:petId,speciesId:'pet',nickname:'苔团',status:'AT_HOME'},configVersion:'v1',inventory:[],collection:[],revision:1,serverNow:card.createdAt,activeTrip:null});
      if (path.endsWith('/events')) { listing++; if (lag) await paused; return Response.json({...snapshot, snapshot:{...snapshot.snapshot,events:[]}}); }
      return Response.json({code:'NOT_FOUND'},{status:404});
    },
  });
  await session.authenticate('cat@example.test','password1');
  const stop = session.watchLifeEvents()!;
  t.after(stop);
  const first = streams[0]!;
  frame({...start,threadId:card.id}); // A different pet cannot start this run.
  frame(snapshot, first);
  assert.equal(session.state.eventCards,undefined);
  t.mock.timers.tick(1000);
  assert.equal(streams.length,2);
  frame(start);
  frame({...snapshot,snapshot:{...snapshot.snapshot,petId:card.id}});
  assert.equal(session.state.eventCards,undefined);
  t.mock.timers.tick(2000);
  lag = true;
  const pending = session.readLifeEvents();
  frame(start); frame(snapshot); frame(update(4)); frame(update(3)); frame({...update(4),value:{...card,revision:4,subject:'重复'}}); frame(update(99),first);
  frame({type:'ACTIVITY_SNAPSHOT', activityType:'a2ui-surface', messageId:'a2ui-surface-'+card.id,replace:true,content:{a2ui_operations:entry.a2ui_operations}});
  release(); await pending;
  assert.equal(session.state.eventCards?.[0]?.revision,4);
  assert.equal(session.state.eventCards?.[0]?.subject,card.subject);
  const reads = listing;
  await session.refreshPetWorld();
  assert.equal(listing,reads,'healthy stream replaces event polling');
  const third = streams.at(-1)!;
  frame({type:'ACTIVITY_SNAPSHOT',activityType:'a2ui-surface',messageId:'a2ui-surface-'+card.id,replace:true,content:{a2ui_operations:[{version:'v0.9.1',deleteSurface:{surfaceId:card.id}}]}});
  assert.deepEqual(session.state.eventCards,[]);
  frame({type:'RUN_FINISHED', threadId:petId, runId:start.runId});
  lag = false;
  await session.refreshPetWorld();
  assert.equal(listing,reads+1,'polling resumes as soon as the stream closes');
  t.mock.timers.tick(1000); assert.equal(streams.length,4); assert.notEqual(streams.at(-1),third);
  for (const listener of [...listeners]) listener({connectionId:streams.at(-1)!,seq:1,type:'closed',reason:'background'});
  t.mock.timers.tick(60000); assert.equal(streams.length,4); assert.equal(listeners.size,0);
  stop();
  const resumed = session.watchLifeEvents()!;
  assert.equal(streams.length,5);
  frame(start); frame({...snapshot,snapshot:{...snapshot.snapshot,events:[{...card,revision:5}]}});
  assert.equal(session.state.eventCards?.[0]?.revision,5);
  const resumedId=streams.at(-1)!;
  await session.logout();
  assert.equal(listeners.size,0);
  assert.ok(stopped.includes(resumedId));
  frame(update(99),resumedId);
  assert.equal(session.state.eventCards,undefined);
  resumed();
});
