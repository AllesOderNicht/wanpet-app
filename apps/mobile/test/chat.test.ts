import {memoryCredentials} from './credentials';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Session} from '../src/session/Session';
import * as wire from '../src/session/chat-wire';
import {CHAT_EXPRESSION_BUILTINS, CHAT_FACE_HEADER, CHAT_FACE_VERSION} from '../../../packages/contracts/src/index';
const id='00000000-0000-0000-0000-000000000001';
function fixture(saveImage?:(imageId:string,token:string)=>Promise<void>){
 const readHeaders:Array<{route:string;face:string|null}>=[];
 const disk=new Map<string,string>(),calls:Array<{key:string|null;body:unknown}>=[];let owner='cat',lost=false,bad=false,count=0,delayed=false,release=()=>{};
 const session=new Session({saveImage,credentials:memoryCredentials(),baseURL:'https://example.test/v1',development:false,journal:{read:async k=>disk.get(k)??null,write:async(k,v)=>{disk.set(k,v);},remove:async k=>{disk.delete(k);}},key:()=>`chat-key-${String(++count).padStart(12,'0')}`,now:()=>0,fetch:async(path,init)=>{
  const route=String(path).split('/v1')[1];let value:unknown={};
  if(init?.method==='GET')readHeaders.push({route,face:new Headers(init.headers).get(CHAT_FACE_HEADER)});
  if(route==='/auth/login'){owner=JSON.parse(String(init?.body)).email;value={account:{id:owner,email:owner,username:owner},accessToken:'a'.repeat(43),expiresAt:'2026-10-24T00:00:00Z'};}
  else if(route==='/me/snapshot')value={player:{id:owner,accountId:owner,username:owner},pet:{id,nickname:'猫',speciesId:'cat',status:'AT_HOME'},revision:1,serverNow:'2026-10-23T00:00:00Z',configVersion:'test',inventory:[],collection:[],activeTrip:null};
  else if(init?.method==='POST'&&(route==='/me/pet/chat'||route?.startsWith('/me/pet/images/'))){
   calls.push({key:new Headers(init?.headers).get('Idempotency-Key'),body:JSON.parse(String(init?.body))});
   if(lost){lost=false;throw Error('lost reply');}
   if(delayed)await new Promise<void>(resolve=>{release=resolve;});value={id:bad?'wrong':id};
  }
  return new Response(JSON.stringify(value));
 }});
 return {session,disk,calls,readHeaders,lose:()=>{lost=true;},bad:()=>{bad=true;},delay:()=>{delayed=true;},release:()=>release()};
}
test('chat receipt survives unknown response and reuses the original key',async()=>{
 const f=fixture();await f.session.authenticate('cat','pw');f.lose();
 await assert.rejects(f.session.chatWrite('/me/pet/chat',{text:'你好',surface:'interior'}));assert.equal(f.session.state.chatPending,true);
 await assert.rejects(f.session.chatWrite('/me/pet/chat',{text:'再来一条',surface:'interior'}),/CHAT_PENDING/);
 await f.session.retryChatWrite();assert.equal(f.calls.length,2);assert.equal(f.calls[0].key,f.calls[1].key);assert.deepEqual(f.calls[0].body,f.calls[1].body);assert.equal(f.disk.size,0);
});
test('image confirmation and regeneration reuse the same durable receipt after disconnection',async()=>{
 const f=fixture();await f.session.authenticate('cat','pw');f.lose();
 await assert.rejects(f.session.chatWrite(`/me/pet/images/${id}/confirm`,{}));
 await f.session.retryChatWrite();assert.equal(f.calls.length,2);assert.equal(f.calls[0].key,f.calls[1].key);assert.deepEqual(f.calls[0].body,f.calls[1].body);
 await f.session.chatWrite(`/me/pet/images/${id}/retry`,{});assert.notEqual(f.calls[2].key,f.calls[1].key);
 assert.throws(()=>f.session.imageSource('../../secrets'));assert.equal(f.session.imageSource(id).headers.Authorization,'Bearer '+'a'.repeat(43));
});
test('malformed successful response retains its durable receipt',async()=>{
 const f=fixture();await f.session.authenticate('cat','pw');f.bad();await assert.rejects(f.session.chatWrite('/me/pet/chat',{text:'你好',surface:'interior'}),/INVALID_RESPONSE/);assert.equal(f.disk.size,1);
});
test('account switch rejects late chat results and preserves only the old owner receipt',async()=>{
 const f=fixture();await f.session.authenticate('cat','pw');f.delay();const pending=f.session.chatWrite('/me/pet/chat',{text:'你好',surface:'interior'});const rejected=assert.rejects(pending,/ACCOUNT_CHANGED/);
 for(let i=0;i<20&&!f.calls.length;i++)await new Promise<void>(resolve=>setImmediate(resolve));
 await f.session.authenticate('other','pw');f.release();await rejected;assert.equal(f.session.state.chatPending,false);assert.ok([...f.disk.keys()][0].includes('cat'));
});
test('chat wire rejects unknown operations and invalid memory contents',()=>{
 assert.equal(wire.turn({id,userText:'a',reply:'b',status:'completed',createdAt:'2026-10-23T00:00:00Z',error:null,invitation:null,memoryStatus:'ready'}),true);
 assert.equal(wire.turn({id,status:'execute'}),false);assert.equal(wire.memories({items:[{id,text:5}],status:'ready'}),false);
 assert.throws(()=>wire.replyId({id:'wrong'}));
});
test('chat presentation validates expression frames, durations, names and image ratios',()=>{
 const expression={id:'happy',key:'happy',label:'开心',frames:[],frameDurationsMs:[1800,120,120,1600]};
 const history={petId:id,turns:[],before:null,chatEnabled:true,speechEnabled:false,displayName:null,expression};
 assert.equal(wire.history(history),true);
 assert.equal(wire.history({...history,expressionRevision:0,pendingExpressionTurnId:id}),true);
 assert.equal(wire.history({...history,expressionRevision:2,pendingExpressionTurnId:null}),true);
 for(const invalid of [-1,0.5,'1',Number.MAX_SAFE_INTEGER+1])assert.equal(wire.history({...history,expressionRevision:invalid}),false);
 assert.equal(wire.history({...history,pendingExpressionTurnId:'elsewhere'}),false);
 assert.equal(wire.history({...history,displayName:{text:'fake'}}),false);
 assert.equal(wire.history({...history,expression:{...expression,key:'unknown'}}),false);
 const frame={id,width:256,height:256,kind:'chat'};
 assert.equal(wire.expression({...expression,id:'custom',key:'custom.happy',frames:[frame],frameDurationsMs:[800]}),true);
 assert.equal(wire.expression({...expression,frames:[frame],frameDurationsMs:[10]}),false);
 assert.equal(wire.expression({...expression,frames:[frame],frameDurationsMs:[]}),false);
});

test('saving an image uses only the authenticated media id and does not submit chat or generation',async()=>{
 const saved:Array<{id:string;token:string}>=[],f=fixture(async(id,token)=>{saved.push({id,token});});
 await assert.rejects(f.session.saveImage(id),/UNAUTHENTICATED/);
 await f.session.authenticate('cat','pw');
 await assert.rejects(f.session.saveImage('../secrets'),/INVALID_INPUT/);
 await f.session.saveImage(id);assert.deepEqual(saved,[{id,token:'a'.repeat(43)}]);assert.equal(f.calls.length,0);assert.equal(f.disk.size,0);
});

test('saving refuses unavailable native support and discards completion after an account change',async()=>{
 const unavailable=fixture();await unavailable.session.authenticate('cat','pw');await assert.rejects(unavailable.session.saveImage(id),/IMAGE_SAVE_UNAVAILABLE/);
 let finish!:()=>void;const f=fixture(()=>new Promise<void>(resolve=>{finish=resolve;}));await f.session.authenticate('cat','pw');
 const save=f.session.saveImage(id),rejected=assert.rejects(save,/ACCOUNT_CHANGED/);await f.session.authenticate('other','pw');finish();await rejected;
});


test('history, pagination and event reads negotiate all twelve bundled chat faces',async()=>{
 const f=fixture();await f.session.authenticate('cat','pw');
 for (const route of ['/me/pet/chat',`/me/pet/chat?before=${id}`,`/me/pet/chat/${id}/events?after=0`]) await f.session.chatRead(route);
 assert.equal(f.readHeaders.find(entry=>entry.route==='/me/snapshot')?.face,null);
 assert.deepEqual(f.readHeaders.filter(entry=>entry.route.startsWith('/me/pet/chat')).map(entry=>entry.face),Array(3).fill(CHAT_FACE_VERSION));
 for(const [key,label] of Object.entries(CHAT_EXPRESSION_BUILTINS)){
  assert.ok(wire.expression({key,id:key,label,frames:[],frameDurationsMs:[]}));
 }
 assert.equal(wire.expression({key:'constructor',id:'unknown',label:'unknown',frames:[],frameDurationsMs:[]}),false);
});
