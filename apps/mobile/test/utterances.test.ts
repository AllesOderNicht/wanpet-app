import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/session/Session';
import { memoryCredentials } from './credentials';
import { latestUtterance } from '../src/session/companion-wire';
import { turn } from '../src/session/chat-wire';
const id='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002',at='2026-10-31T00:00:00Z';
const item={id,mode:'question' as const,text:'今天过得怎么样？',createdAt:at};
function fixture(disk=new Map<string,string>()){
 let latest={petId:id,revision:1,utterance:item as typeof item|null},lose=false,number=0,delay:Promise<void>|undefined,journalDelay:Promise<void>|undefined,badKey=false;
 const acks:Array<{id:string;key:string|null}>=[],replays=new Map<string,unknown>();
 const session=new Session({baseURL:'https://example.test/v1',development:false,credentials:memoryCredentials(),journal:{read:async k=>{if(k.includes('utterance-acks')&&journalDelay)await journalDelay;return disk.get(k)??null;},write:async(k,v)=>{disk.set(k,v);},remove:async k=>{disk.delete(k);}},key:()=>badKey?'invalid':`utterance-${String(++number).padStart(16,'0')}`,now:()=>0,fetch:async(url,init)=>{
  const path=String(url).split('/v1')[1];
  if(path==='/auth/login'){const owner=JSON.parse(String(init?.body)).email;return Response.json({account:{id:owner,email:owner,username:'测试'},accessToken:'a'.repeat(43),expiresAt:null});}
  if(path==='/me/snapshot')return Response.json({player:{id,accountId:session.state.account!.id,username:'测试'},pet:{id,nickname:'小伙伴',speciesId:'cat',status:'AT_HOME'},revision:1,serverNow:at,configVersion:'test',inventory:[],collection:[],activeTrip:null});
  if(path.endsWith('/utterances/latest')){const value=latest;if(delay)await delay;return Response.json(value);}
  if(path.endsWith('/acknowledge')){const turnId=path.split('/').at(-2)!,key=new Headers(init?.headers).get('Idempotency-Key');acks.push({id:turnId,key});
   if(!replays.has(key!)){if(latest.utterance?.id===turnId)latest={...latest,revision:latest.revision+1,utterance:null};replays.set(key!,latest);}
   if(lose){lose=false;throw new Error('lost response');}return Response.json(replays.get(key!));}
  if(path==='/me/pet/chat')return Response.json({id});return Response.json({});
 }});
 return {session,disk,acks,lose:()=>{lose=true;},next:()=>{latest={petId:id,revision:latest.revision+1,utterance:{...item,id:other}};},delay:(gate:Promise<void>)=>{delay=gate;},delayJournal:(gate?:Promise<void>)=>{journalDelay=gate;},badKey:()=>{badKey=true;}};
}
test('wire distinguishes proactive messages without inventing user text',()=>{
 assert.ok(latestUtterance({petId:id,revision:1,utterance:item}));assert.equal(latestUtterance({petId:id,revision:-1,utterance:item}),false);assert.equal(latestUtterance({petId:id,revision:1,utterance:{...item,text:'猫'.repeat(61)}}),false);
 const message={id,userText:'',reply:item.text,status:'completed',createdAt:at,error:null,invitation:null,memoryStatus:'ready',origin:'pet',utteranceMode:'question'};
 assert.ok(turn(message));assert.equal(turn({...message,userText:'伪造的用户消息'}),false);assert.equal(turn({...message,utteranceMode:'unknown'}),false);assert.equal(turn({...message,status:'running'}),false);
});
test('unknown acknowledgement is durable, replays its key, and never blocks user chat',async()=>{
 const f=fixture();await f.session.authenticate(id,'password');await f.session.refreshUtterance();assert.equal(f.session.state.utteranceState?.utterance?.id,id);
 f.lose();await f.session.acknowledgeUtterance(id);assert.equal(f.session.state.utteranceState?.utterance,null);assert.equal(f.session.state.chatPending,false);
 await f.session.chatWrite('/me/pet/chat',{text:'你好',surface:'interior'});assert.equal(f.session.state.chatPending,false);
 f.next();await f.session.refreshUtterance();assert.equal(f.acks.length,2);assert.equal(f.acks[0].key,f.acks[1].key);assert.equal(f.session.state.utteranceState?.utterance?.id,other);
});
test('a pending close survives app restart and an older replay cannot hide the newest bubble',async()=>{
 const f=fixture();await f.session.authenticate(id,'password');await f.session.refreshUtterance();f.lose();await f.session.acknowledgeUtterance(id);
 const next=fixture(f.disk);await next.session.authenticate(id,'password');next.next();await next.session.refreshUtterance();assert.equal(next.acks.length,1);assert.equal(next.acks[0].key,f.acks[0].key);assert.equal(next.session.state.utteranceState?.utterance?.id,other);
});
test('late reads and stored acknowledgements stay isolated across account changes',async()=>{
 const f=fixture();await f.session.authenticate(id,'password');let release=()=>{};f.delay(new Promise<void>(resolve=>{release=resolve;}));const pending=f.session.refreshUtterance();
 await new Promise<void>(resolve=>setImmediate(resolve));await f.session.authenticate(other,'password');release();await pending;assert.equal(f.session.state.utteranceState,null);
});
test('logout during an unpersisted close does not prevent closing after signing back in',async()=>{
 const f=fixture();await f.session.authenticate(id,'password');await f.session.refreshUtterance();let release=()=>{};
 f.delayJournal(new Promise<void>(resolve=>{release=resolve;}));const pending=f.session.acknowledgeUtterance(id);await new Promise<void>(resolve=>setImmediate(resolve));
 await f.session.logout();release();await pending;f.delayJournal();await f.session.authenticate(id,'password');await f.session.refreshUtterance();await f.session.acknowledgeUtterance(id);
 assert.equal(f.acks.length,1);assert.equal(f.session.state.utteranceState?.utterance,null);
});
test('an invalid acknowledgement key cannot poison its durable journal',async()=>{
 const f=fixture();await f.session.authenticate(id,'password');await f.session.refreshUtterance();f.badKey();await f.session.acknowledgeUtterance(id);
 assert.equal(f.acks.length,0);assert.equal(f.session.state.error,'STORAGE');assert.ok(![...f.disk.keys()].some(k=>k.includes('utterance-acks')));
});
