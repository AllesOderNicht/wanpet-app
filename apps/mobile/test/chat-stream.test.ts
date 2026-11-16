import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SSEParser,ChatTurnWatcher,type ChatStreamTransport,type NativeChatStreamEvent} from '../src/session/chat-stream';
import {Session} from '../src/session/Session';
import {memoryCredentials} from './credentials';
import type {ChatStreamState} from '../../../packages/contracts/src/index';
const id='00000000-0000-0000-0000-000000000001';
const state=(reply='',attempt=1,cursor=1):ChatStreamState=>({attempt,cursor,turn:{id,userText:'你好',reply,status:'running',createdAt:'2026-11-02T00:00:00Z',error:null,invitation:null,memoryStatus:'ready'},pending:{text:true,image:false,expression:false}});
const flush=async()=>{for(let n=0;n<6;n++)await Promise.resolve();};
function transportFixture(){
 const listeners=new Set<(event:NativeChatStreamEvent)=>void>(),starts:Array<{id:string;turn:string;token:string;after:number}>=[],stops:string[]=[];
 const seq=new Map<string,number>();
 const transport:ChatStreamTransport={subscribe:fn=>{listeners.add(fn);return()=>{listeners.delete(fn);};},start:async(id,turn,token,after)=>{starts.push({id,turn,token,after});},stop:async id=>{stops.push(id);}};
 function emit(event:Record<string,unknown>,connectionId=starts.at(-1)!.id){const n=(seq.get(connectionId)??0)+1;seq.set(connectionId,n);for(const listener of [...listeners])listener({connectionId,seq:n,...event} as NativeChatStreamEvent);}
 function frame(event:string,value:unknown,connectionId=starts.at(-1)!.id){const cursor=(value as {cursor?:number}).cursor;emit({type:'lines',lines:[...(cursor!==undefined?['id: '+cursor]:[]),'event: '+event,'data: '+JSON.stringify(value),'']},connectionId);}
 return {transport,listeners,starts,stops,emit,frame};
}

test('SSE fields preserve Chinese, multiline data, first BOM, ids, comments and retry; EOF does not dispatch',()=>{
 const events:unknown[]=[],retries:number[]=[],parser=new SSEParser(frame=>events.push(frame),ms=>retries.push(ms));
 ['\uFEFF: 心跳','id: 7','retry: 1200','event: state','data: 第一行🐱','data:  第二行','','id: bad\0id','retry: 1x','data: unfinished'].forEach(line=>parser.line(line));
 assert.deepEqual(events,[{event:'state',data:'第一行🐱\n 第二行',id:'7',retry:1200}]);assert.deepEqual(retries,[1200]);
 parser.line('');assert.equal((events[1] as {id:string}).id,'7');
 assert.throws(()=>new SSEParser(()=>{}).line('x\ny'),/SSE_PROTOCOL_ERROR/);
 assert.throws(()=>new SSEParser(()=>{}).line('data: '+'猫'.repeat(45000)),/SSE_PROTOCOL_ERROR/);
 const bounded=new SSEParser(()=>{});bounded.line('data: '+'a'.repeat(120000));bounded.line('data: '+'a'.repeat(120000));assert.throws(()=>bounded.line('data: '+'a'.repeat(25000)),/SSE_PROTOCOL_ERROR/);
});

test('an open connection delivers partial text before done, accepts same-cursor status and isolates attempts',async()=>{
 const f=transportFixture(),seen:ChatStreamState[]=[];let done=0;
 const watcher=new ChatTurnWatcher({transport:f.transport,turnId:id,token:'a'.repeat(43),key:()=> 'stream-key-123456789',current:()=>true,expire:async()=>{},callbacks:{state:v=>seen.push(v),done:()=>done++}});
 await flush();f.emit({type:'open'});f.frame('state',state('第一段'));assert.equal(seen[0].turn.reply,'第一段');assert.equal(done,0);assert.equal(f.stops.length,0);
 f.frame('state',state('重试中的正文',2,2));f.frame('state',state('旧任务',1,1));assert.equal(seen.length,2);
 const final={...state('重试中的正文',2,2),turn:{...state().turn,reply:'重试中的正文',status:'cancelled' as const},pending:{text:false,image:false,expression:false}};
 f.frame('state',final);assert.equal(seen.at(-1)!.turn.status,'cancelled');f.frame('done',{attempt:2,cursor:2});
 assert.equal(done,1);assert.equal(f.listeners.size,0);assert.equal(f.stops.length,1);watcher.stop();assert.equal(f.stops.length,1);
});

test('EOF reconnects from the last committed cursor, while explicit stop never starts or reconnects',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=transportFixture(),seen:ChatStreamState[]=[];
 const watcher=new ChatTurnWatcher({transport:f.transport,turnId:id,token:'t',key:()=> 'stream-key-123456789',current:()=>true,expire:async()=>{},callbacks:{state:v=>seen.push(v)}});
 await flush();const old=f.starts[0].id;f.frame('state',state('已保存',1,9));f.emit({type:'closed',reason:'eof'});t.mock.timers.tick(40000);await flush();
 assert.equal(f.starts.length,2);assert.equal(f.starts[1].after,9);assert.notEqual(f.starts[1].id,old);f.frame('state',state('旧连接'),old);assert.equal(seen.length,1);
 watcher.stop();t.mock.timers.tick(100000);await flush();assert.equal(f.starts.length,2);
 const early=new ChatTurnWatcher({transport:f.transport,turnId:id,token:'t',key:()=> 'x',current:()=>true,expire:async()=>{},callbacks:{state:()=>{}}});early.stop();await flush();assert.equal(f.starts.length,2);
});

test('late unauthorized events cannot expire a changed account, and permanent errors release listeners',async()=>{
 const f=transportFixture();let current=true,expired=0;
 const watcher=new ChatTurnWatcher({transport:f.transport,turnId:id,token:'t',key:()=> 'stream-key-123456789',current:()=>current,expire:async()=>{expired++;},callbacks:{state:()=>{}}});
 await flush();const oldListener=[...f.listeners][0],old=f.starts[0].id;current=false;oldListener({connectionId:old,seq:1,type:'error',code:'UNAUTHENTICATED',status:401});assert.equal(expired,0);watcher.stop();
 current=true;new ChatTurnWatcher({transport:f.transport,turnId:id,token:'t',key:()=> 'stream-key-123456789',current:()=>current,expire:async()=>{expired++;},callbacks:{state:()=>{}}});await flush();f.emit({type:'error',code:'CHAT_NOT_FOUND',status:404});assert.equal(f.listeners.size,0);assert.equal(expired,0);
});

test('Session closes streams at account-switch start and late 401 cannot remove the next account',async()=>{
 const f=transportFixture();let owner='one',key=0;
 const disk=new Map<string,string>();const session=new Session({chatStream:f.transport,baseURL:'https://example.test/v1',development:false,credentials:memoryCredentials(),journal:{read:async k=>disk.get(k)??null,write:async(k,v)=>{disk.set(k,v);},remove:async k=>{disk.delete(k);}},key:()=> 'stream-test-key-'+(++key),now:()=>0,fetch:async(path,init)=>{
  const route=String(path).split('/v1')[1];let body:unknown={};
  if(route==='/auth/login'){owner=JSON.parse(String(init?.body)).email;body={account:{id:owner,email:owner,username:owner},accessToken:'a'.repeat(43),expiresAt:'2026-11-03T00:00:00Z'};}
  if(route==='/me/snapshot')body={player:{id:owner,accountId:owner,username:owner},pet:{id,nickname:'猫',speciesId:'cat',status:'AT_HOME'},revision:1,serverNow:'2026-11-02T00:00:00Z',configVersion:'test',inventory:[],collection:[],activeTrip:null};
  return new Response(JSON.stringify(body));
 }});
 await session.authenticate('one','pw');const first=session.watchChatTurn(id,{state:()=>{}});await flush();
 const completed={...state('文字完成'),turn:{...state().turn,reply:'文字完成',status:'completed' as const}};
 f.frame('state',{...completed,pending:{text:false,image:false,expression:true}});first();assert.deepEqual(session.pendingChatTurns(),[id]);
 session.watchChatTurn(id,{state:()=>{}});await flush();f.frame('state',{...completed,pending:{text:false,image:false,expression:false}});assert.deepEqual(session.pendingChatTurns(),[]);f.frame('done',{attempt:1,cursor:1});
 session.watchChatTurn(id,{state:()=>{}});await flush();const listener=[...f.listeners][0],old=f.starts.at(-1)!.id;
 await session.authenticate('two','pw');assert.ok(f.stops.includes(old));assert.equal(f.listeners.size,0);
 listener({connectionId:old,seq:1,type:'error',code:'UNAUTHENTICATED',status:401});await flush();assert.equal(session.state.account?.id,'two');
 const starts=f.starts.length;const duplicateStops=Array.from({length:4},()=>session.watchChatTurn(id,{state:()=>{}}));await flush();assert.equal(f.starts.length,starts+1,'same turn shares one native transport');duplicateStops.slice(0,3).forEach(stop=>stop());assert.equal(f.listeners.size,1);duplicateStops[3]();assert.equal(f.listeners.size,0);
 const stops=Array.from({length:4},(_,i)=>session.watchChatTurn(`00000000-0000-0000-0000-${String(i+10).padStart(12,'0')}`,{state:()=>{}}));assert.throws(()=>session.watchChatTurn('00000000-0000-0000-0000-000000000020',{state:()=>{}}),/STREAM_LIMIT/);stops.forEach(stop=>stop());await flush();assert.equal(f.listeners.size,0);
});

async function liveSession(){
 const f=transportFixture(),disk=memoryCredentials(),diagnostics:unknown[]=[];let key=0;
 const session=new Session({chatStream:f.transport,chatDiagnostic:value=>diagnostics.push(value),baseURL:'https://example.test/v1',development:false,journal:disk,credentials:memoryCredentials(),key:()=> 'stream-test-key-'+(++key),now:()=>0,fetch:async(path,init)=>{
  const route=String(path).split('/v1')[1];let body:unknown={};
  if(route==='/auth/login')body={account:{id:'owner',email:'cat@example.test',username:'cat'},accessToken:'a'.repeat(43),expiresAt:'2026-12-03T00:00:00Z'};
  if(route==='/me/snapshot')body={player:{id:'owner',accountId:'owner',username:'cat'},pet:{id,nickname:'猫',speciesId:'cat',status:'AT_HOME'},revision:1,serverNow:'2026-11-02T00:00:00Z',configVersion:'test',inventory:[],collection:[],activeTrip:null};
  if(init?.method==='POST'&&(route==='/me/pet/chat'||route?.startsWith('/me/pet/chat/')||route?.startsWith('/me/pet/images/')))body={id:route==='/me/pet/chat'?id:route.split('/')[4]};
  return new Response(JSON.stringify(body));
 }});await session.authenticate('cat@example.test','pw');return {...f,session,disk,diagnostics};
}
test('Session sends from its receipt, deduplicates observers and consumes final state then business done exactly once',async()=>{
 const f=await liveSession(),view=f.session.openChatView();
 assert.deepEqual(await f.session.sendChat({text:'你好',surface:'interior'}),{id});await flush();assert.equal(f.starts.length,1);
 let done=0;const stop=f.session.watchChatTurn(id,{state:()=>{},done:()=>done++});await flush();assert.equal(f.starts.length,1);
 const final={...state('最终正文',1,3),turn:{...state().turn,reply:'最终正文',status:'completed' as const},pending:{text:false,image:false,expression:false}};
 f.frame('state',final);assert.equal(f.listeners.size,1,'final state must not preempt the business done frame');assert.equal(done,0);
 view.setTurns([{...state().turn,reply:'',status:'running'}]);assert.equal(f.listeners.size,1);
 f.frame('done',{attempt:1,cursor:3});assert.equal(done,1);assert.equal(f.listeners.size,0);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'最终正文');
 stop();view.close();
});
test('Session retries a new attempt without accepting old attempt frames and delete tombstones survive stale history',async()=>{
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();
 const failed={...state('旧残段',1,3),turn:{...state().turn,reply:'旧残段',status:'failed' as const},pending:{text:false,image:false,expression:false}};
 f.frame('state',failed);f.frame('done',{attempt:1,cursor:3});
 await f.session.chatWrite(`/me/pet/chat/${id}/retry`,{});await flush();assert.equal(f.starts.length,2);assert.equal(f.starts[1].after,0);
 view.setTurns([failed.turn]);assert.equal(f.session.getChatSnapshot().entries[0].turn?.status,'queued');
 f.frame('state',failed);assert.equal(f.session.getChatSnapshot().entries[0].turn?.status,'queued');
 f.frame('state',state('新一轮首段',2,4));assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'新一轮首段');
 await f.session.chatWrite(`/me/pet/chat/${id}/delete`,{});view.setTurns([state().turn]);await flush();assert.equal(f.listeners.size,0);assert.equal(f.session.getChatSnapshot().entries.length,0);assert.deepEqual(f.session.getChatSnapshot().deleted,[id]);view.close();
});
test('permanent asynchronous native errors release the slot, foreground resumes without waiting for history and old leases cannot stop it',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=await liveSession(),first=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();f.frame('state',state('已收到',1,5));
 f.emit({type:'error',code:'SSE_PROTOCOL_ERROR'});assert.equal(f.listeners.size,0);assert.equal(f.session.getChatSnapshot().entries[0].status,'error');
 const next=f.session.openChatView();await flush();assert.equal(f.starts.length,2);assert.equal(f.starts[1].after,5);first.close();assert.equal(f.listeners.size,1);
 f.frame('state',state('恢复后续段',1,6));t.mock.timers.tick(33);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'恢复后续段');next.setActive(false);assert.equal(f.listeners.size,0);next.setActive(true);await flush();assert.equal(f.starts.length,3);next.close();
});
test('an older image confirmation receipt resumes its parent turn and metadata diagnostics exclude contents and ids',async()=>{
 const f=await liveSession(),view=f.session.openChatView(),jobId='00000000-0000-0000-0000-000000000008';
 const old={...state().turn,status:'completed' as const,imageJob:{id:jobId,origin:'proposal' as const,status:'proposed' as const,prompt:'一张秘密图片',image:null,error:null,attempt:1,width:1024,height:1536}};
 view.setTurns([old]);assert.equal(f.starts.length,0);
 await f.session.chatWrite(`/me/pet/images/${jobId}/confirm`,{});await flush();assert.equal(f.starts.length,1);assert.equal(f.starts[0].turn,id);
 f.emit({type:'lines',trace:'232a373eb43a',receivedAtMs:Date.now()-7,lines:['id: 1','event: state','data: '+JSON.stringify(state('私密正文')),'']});
 f.session.reportChatCommit(id);const records=f.diagnostics as Array<Record<string,unknown>>;
 assert.ok(records.some(record=>record.stage==='ui_commit'&&record.trace==='232a373eb43a'&&record.chars===4));
 for(const record of records){assert.ok(Number.isFinite(record.timestampMs));for(const key of Object.keys(record))assert.ok(['stage','trace','timestampMs','attempt','elapsedMs','chars','cursor'].includes(key));}
 assert.ok(!JSON.stringify(records).includes(id));assert.ok(!JSON.stringify(records).includes('私密'));view.close();
});
test('a retained final probes differing history once and a newer server attempt becomes authoritative',async()=>{
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();
 const final={...state('第一轮完成',1,3),turn:{...state().turn,reply:'第一轮完成',status:'completed' as const},pending:{text:false,image:false,expression:false}};
 f.frame('state',final);f.frame('done',{attempt:1,cursor:3});view.setTurns([state().turn]);await flush();assert.equal(f.starts.length,2);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'第一轮完成');
 f.frame('state',final);f.frame('done',{attempt:1,cursor:3});view.setTurns([state().turn]);await flush();assert.equal(f.starts.length,2,'the same stale history may probe only once');
 view.setTurns([{...state().turn,reply:'新一轮已开始'}]);await flush();assert.equal(f.starts.length,3);f.frame('state',state('第二轮流式内容',2,4));assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'第二轮流式内容');view.close();
});

test('repeated identical reconnect snapshots do not reset exponential retry backoff',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});t.mock.method(Math,'random',()=>.5);
 const f=transportFixture(),watcher=new ChatTurnWatcher({transport:f.transport,turnId:id,token:'t',key:()=> 'key',current:()=>true,expire:async()=>{},callbacks:{state:()=>{}}});
 await flush();f.frame('state',state('没有新进展',1,1));f.emit({type:'closed',reason:'eof'});t.mock.timers.tick(1000);await flush();assert.equal(f.starts.length,2);
 f.frame('state',state('没有新进展',1,1));f.emit({type:'closed',reason:'eof'});t.mock.timers.tick(1000);await flush();assert.equal(f.starts.length,2);t.mock.timers.tick(1000);await flush();assert.equal(f.starts.length,3);
 f.frame('state',state('没有新进展',1,1));f.emit({type:'closed',reason:'eof'});t.mock.timers.tick(2000);await flush();assert.equal(f.starts.length,3);t.mock.timers.tick(2000);await flush();assert.equal(f.starts.length,4);
 f.frame('state',state('这次有新字了',1,2));f.frame('state',state('旧游标不能回退',1,1));f.emit({type:'closed',reason:'eof'});t.mock.timers.tick(1000);await flush();assert.equal(f.starts.length,5);assert.equal(f.starts[4].after,2);watcher.stop();
});

test('background between final state and done retains the handshake and foreground resumes it exactly once',async()=>{
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();let done=0;
 const stop=f.session.watchChatTurn(id,{state:()=>{},done:()=>done++});
 const final={...state('最终正文',1,7),turn:{...state().turn,reply:'最终正文',status:'completed' as const},pending:{text:false,image:false,expression:false}};
 f.frame('state',final);f.emit({type:'closed',reason:'background'});assert.equal(f.listeners.size,0);assert.equal(done,0);
 view.setActive(false);view.setActive(true);await flush();assert.equal(f.starts.length,2);assert.equal(f.starts[1].after,7);
 f.frame('state',final);f.frame('done',{attempt:1,cursor:7});assert.equal(done,1);assert.equal(f.listeners.size,0);view.setActive(false);view.setActive(true);await flush();assert.equal(f.starts.length,2);stop();view.close();
});

test('pretrace POST and subscribe diagnostics join the first valid native trace without changing their original timestamps',async t=>{
 let now=1000;t.mock.method(Date,'now',()=>now);
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'不要记录这段正文',surface:'interior'});await flush();
 assert.equal(f.starts.length,1,'diagnostic buffering never delays subscription');assert.equal(f.diagnostics.length,0);
 now=1250;f.emit({type:'open',trace:'invalid trace'});assert.equal(f.diagnostics.length,0);
 now=1500;f.emit({type:'lines',trace:'232a373eb43a',receivedAtMs:1490,lines:['id: 1','event: state','data: '+JSON.stringify(state('也不要记录回复')),'']});
 now=1510;f.session.reportChatCommit(id);
 const records=(f.diagnostics as Array<Record<string,unknown>>).filter(record=>['post_accepted','subscribe','state','ui_commit'].includes(String(record.stage)));
 assert.deepEqual(records.map(record=>record.stage),['post_accepted','subscribe','state','ui_commit']);assert.ok(records.every(record=>record.trace==='232a373eb43a'));
 assert.equal(records[0].timestampMs,1000);assert.equal(records[0].elapsedMs,0);assert.equal(records[1].timestampMs,1000);assert.equal(records[2].timestampMs,1500);assert.equal(records[3].timestampMs,1510);
 assert.ok(!JSON.stringify(records).includes('正文'));assert.ok(!JSON.stringify(records).includes(id));view.close();
});

test('one hundred identical cumulative states publish only the first visible update',async()=>{
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();let notifications=0;const stop=f.session.subscribeChat(()=>notifications++);
 for(let n=0;n<100;n++)f.frame('state',state('同一段正文',1,1));
 assert.equal(notifications,1);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'同一段正文');stop();view.close();
});
test('real twenty millisecond growth coalesces within 33ms while the first body and terminal state publish immediately',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let now=1000;t.mock.method(Date,'now',()=>now);
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();let notifications=0;const stop=f.session.subscribeChat(()=>notifications++);
 f.frame('state',state('',1,1));f.frame('state',state('首',1,1));assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'首');const firstCount=notifications;
 now+=20;t.mock.timers.tick(20);f.frame('state',state('首段',1,1));assert.equal(notifications,firstCount);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'首');
 f.session.reportChatCommit(id,f.session.getChatSnapshot().entries[0].state);assert.equal((f.diagnostics.at(-1) as {chars:number}).chars,1,'UI diagnostics describe the committed snapshot, not a newer buffered raw state');
 now+=13;t.mock.timers.tick(13);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'首段');assert.equal(notifications,firstCount+1);
 now+=7;t.mock.timers.tick(7);f.frame('state',state('首段继续',1,1));assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'首段');
 const final={...state('实际最终全文',1,2),turn:{...state().turn,reply:'实际最终全文',status:'completed' as const},pending:{text:false,image:false,expression:false}};
 f.frame('state',final);assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'实际最终全文');f.frame('done',{attempt:1,cursor:2});const doneCount=notifications;now+=100;t.mock.timers.tick(100);assert.equal(notifications,doneCount);stop();view.close();
});

for(const lifecycle of ['background','leave','account'] as const)test(`queued UI notification is cancelled on ${lifecycle}`,async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let now=1000;t.mock.method(Date,'now',()=>now);
 const f=await liveSession(),view=f.session.openChatView();await f.session.sendChat({text:'你好',surface:'interior'});await flush();let notifications=0;const stop=f.session.subscribeChat(()=>notifications++);
 f.frame('state',state('首段',1,1));now+=20;t.mock.timers.tick(20);f.frame('state',state('下一次真实增量',1,2));assert.equal(f.session.getChatSnapshot().entries[0].turn?.reply,'首段');
 if(lifecycle==='background')view.setActive(false);else if(lifecycle==='leave')view.close();else await f.session.authenticate('other','pw');
 const stopped=notifications;now+=100;t.mock.timers.tick(100);assert.equal(notifications,stopped);if(lifecycle==='account')assert.equal(f.session.getChatSnapshot().entries.length,0);stop();view.close();
});

test('a cold expression subscription resumes at the same cursor, commits the new face and clears it on logout',async()=>{
 const f=await liveSession(),view=f.session.openChatView(false);
 const face=(key:string)=>({id:key,key,label:key,frames:[],frameDurationsMs:[]});
 const complete={...state('最终正文',1,3),turn:{...state().turn,reply:'最终正文',status:'completed' as const}};
 const history={expression:face('calm'),expressionRevision:2,pendingExpressionTurnId:id};
 // A turn outside the history page may still own pending work.
 view.setTurns([],history);await flush();assert.equal(f.starts.length,0);
 view.setActive(true);await flush();assert.equal(f.starts.length,1);
 f.frame('state',{...complete,expression:face('calm'),expressionRevision:2,pending:{text:false,image:false,expression:true}});
 view.setActive(false);assert.equal(f.listeners.size,0);
 view.setActive(true);await flush();assert.equal(f.starts.at(-1)?.after,3);
 f.frame('state',{...complete,expression:face('proud'),expressionRevision:3,pending:{text:false,image:false,expression:false}});
 f.frame('done',{attempt:1,cursor:3});
 view.setTurns([],history);await flush();assert.equal(f.starts.length,2);
 assert.deepEqual(f.session.getChatSnapshot().face,{revision:3,expression:face('proud')});
 await f.session.logout();assert.equal(f.session.getChatSnapshot().face,undefined);view.close();
});
