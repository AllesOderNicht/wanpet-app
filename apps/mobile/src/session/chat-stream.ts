import {createParser,type EventSourceParser} from 'eventsource-parser';
import EventSource from 'react-native-sse';
import {CHAT_FACE_HEADER,CHAT_FACE_VERSION,type ChatStreamState,type ChatTurnView,type ChatHistory,type ChatPresentation,type ChatExpressionView} from '../../../../packages/contracts/src/index';
import * as wire from './chat-wire';

type NativeMetadata={trace?:string;receivedAtMs?:number};
export type NativeChatStreamEvent = NativeMetadata & (
 | {connectionId:string;seq:number;type:'open'}
 | {connectionId:string;seq:number;type:'lines';lines:string[]}
 | {connectionId:string;seq:number;type:'closed';reason:'eof'|'cancelled'|'background'}
 | {connectionId:string;seq:number;type:'error';code:string;status?:number;retryAfterMs?:number});
export interface ChatStreamTransport {
 start(connectionId:string,turnId:string,token:string,after:number):Promise<void>;
 stop(connectionId:string):Promise<void>;
 subscribe(listener:(event:NativeChatStreamEvent)=>void):()=>void;
}
/** Standard third-party SSE transport powered by react-native-sse EventSource. */
export function createRNSseTransport(baseURL:string):ChatStreamTransport {
 const listeners=new Set<(event:NativeChatStreamEvent)=>void>();
 const active=new Map<string,{es:EventSource<'state'|'done'|'error'>;seq:number}>();
 const emit=(event:NativeChatStreamEvent)=>{for(const listener of [...listeners])listener(event);};
 return {
  subscribe:listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  start:async(connectionId,turnId,token,after)=>{
   const existing=active.get(connectionId);if(existing){existing.es.close();active.delete(connectionId);}
   const url=`${baseURL}/me/pet/chat/${turnId}/stream?after=${after}`;
   const es=new EventSource<'state'|'done'|'error'>(url,{
    headers:{Authorization:`Bearer ${token}`,[CHAT_FACE_HEADER]:CHAT_FACE_VERSION,...(after>0?{'Last-Event-ID':String(after)}:{})},
    pollingInterval:0,
   });
   const entry={es,seq:0};active.set(connectionId,entry);
   es.addEventListener('open',()=>{if(active.get(connectionId)===entry)emit({connectionId,seq:++entry.seq,type:'open',receivedAtMs:Date.now()});});
   for(const eventName of ['state','done','error'] as const){
    es.addEventListener(eventName,(ev:any)=>{
     if(active.get(connectionId)!==entry||typeof ev?.data!=='string')return;
     const lines:string[]=[];
     if(ev.lastEventId)lines.push(`id: ${ev.lastEventId}`);
     lines.push(`event: ${eventName}`);
     for(const part of String(ev.data).split('\n'))lines.push(`data: ${part}`);
     lines.push('');
     emit({connectionId,seq:++entry.seq,type:'lines',lines,receivedAtMs:Date.now()});
    });
   }
   es.addEventListener('error',(ev:any)=>{
    if(active.get(connectionId)!==entry)return;
    active.delete(connectionId);es.close();
    const status=typeof ev?.xhrStatus==='number'?ev.xhrStatus:undefined;
    emit({connectionId,seq:++entry.seq,type:'error',code:status===401?'UNAUTHENTICATED':status===404?'CHAT_NOT_FOUND':'NETWORK',...(status?{status}:{})});
   });
  },
  stop:async connectionId=>{
   const entry=active.get(connectionId);
   if(entry){active.delete(connectionId);entry.es.removeAllEventListeners();entry.es.close();}
  },
 };
}
type Frame={event:string;data:string;id:string;retry?:number};
function byteLength(value:string){let bytes=0;for(const ch of value){const n=ch.codePointAt(0)!;bytes+=n<=0x7f?1:n<=0x7ff?2:n<=0xffff?3:4;}return bytes;}
/** Native owns UTF-8 decoding and line boundaries; the core parser owns SSE framing. */
export class SSEParser {
 private parser:EventSourceParser;private id='';private retry:number|undefined;private bytes=0;
 constructor(dispatch:(frame:Frame)=>void,onRetry?:(ms:number)=>void){
  this.parser=createParser({maxBufferSize:256*1024,onId:id=>{this.id=id;},onEvent:frame=>{if(frame.id!==undefined)this.id=frame.id;dispatch({event:frame.event||'message',data:frame.data,id:this.id,...(this.retry!==undefined?{retry:this.retry}:{})});this.retry=undefined;},onRetry:ms=>{if(Number.isSafeInteger(ms)){this.retry=ms;onRetry?.(ms);}},onError:error=>{if(error.type==='max-buffer-size-exceeded')throw new Error('SSE_PROTOCOL_ERROR');}});
 }
 line(raw:string){
  if(typeof raw!=='string'||byteLength(raw)>128*1024||/[\r\n]/.test(raw))throw new Error('SSE_PROTOCOL_ERROR');
  const line=raw;
  if(line.startsWith('data:')||line==='data'){this.bytes+=byteLength(line)+1;if(this.bytes>256*1024)throw new Error('SSE_PROTOCOL_ERROR');}
  if(line==='')this.bytes=0;
  this.parser.feed(line+'\n');
 }
}
export type ChatConnectionStatus='connecting'|'open'|'retrying'|'paused'|'done'|'error';
export interface ChatWatchCallbacks {
 state(value:ChatStreamState):void;
 error?(error:Error):void;
 done?():void;
 status?(status:ChatConnectionStatus):void;
 metadata?(value:NativeMetadata):void;
}
export class ChatTurnWatcher {
 private disposed=false;private connection:string|null=null;private unsubscribe:(()=>void)|null=null;
 private timer:ReturnType<typeof setTimeout>|undefined;private cursor:number;private attempt:number;private count=0;private failures=0;
 private last:ChatStreamState|undefined;private retryHint=1000;
 constructor(private options:{transport:ChatStreamTransport;turnId:string;token:string;key:()=>string;current:()=>boolean;expire:()=>Promise<void>;release?:()=>void;callbacks:ChatWatchCallbacks;seed?:ChatStreamState;minimumAttempt?:number}){
  this.last=options.seed;this.cursor=options.seed?.cursor??0;this.attempt=Math.max(options.seed?.attempt??0,options.minimumAttempt??0);void Promise.resolve().then(()=>this.connect());
 }
 stop=()=>{if(this.disposed)return;this.disposed=true;if(this.timer!==undefined)clearTimeout(this.timer);this.closeConnection();this.options.release?.();};
 private current(){return !this.disposed&&this.options.current();}
 private closeConnection(){const id=this.connection;this.connection=null;this.unsubscribe?.();this.unsubscribe=null;if(id)void this.options.transport.stop(id).catch(()=>{});}
 private fail(code:string,status?:number,retryable=true,retryAfterMs?:number){
  if(!this.current()){this.stop();return;}
  this.closeConnection();if(code!=='CHAT_STREAM_ROTATE')this.options.callbacks.error?.(new Error(code));
  if(status===401||code==='UNAUTHENTICATED'){this.options.callbacks.status?.('error');this.stop();if(this.options.current())void this.options.expire();return;}
  if(!retryable||status===403||status===404||code==='CHAT_NOT_FOUND'||code==='FORBIDDEN'){this.options.callbacks.status?.('error');this.stop();return;}
  this.options.callbacks.status?.('retrying');
  const backoff=Math.min(30000,1000*2**Math.min(this.failures++,5));
  const hint=typeof retryAfterMs==='number'&&Number.isFinite(retryAfterMs)?Math.min(60000,Math.max(0,retryAfterMs)):this.retryHint;
  const delay=Math.max(backoff,hint)*(0.85+Math.random()*.3);
  this.timer=setTimeout(()=>{this.timer=undefined;this.connect();},delay);
 }
 private connect(){try{this.open();}catch{this.fail('SSE_PROTOCOL_ERROR',undefined,false);}}
 private open(){
  if(!this.current()){this.stop();return;}
  const connectionId=this.options.key().slice(0,90)+'-'+String(++this.count);this.connection=connectionId;let seq=0;
  this.options.callbacks.status?.('connecting');
  const parser=new SSEParser(frame=>{
   if(!this.current()||this.connection!==connectionId)return;
   if(!['state','done','error'].includes(frame.event))return;
   let value:unknown;try{value=JSON.parse(frame.data);}catch{throw new Error('SSE_PROTOCOL_ERROR');}
   if(frame.event==='state'){
    if(!wire.streamState(value)||value.turn.id!==this.options.turnId||frame.id!==String(value.cursor))throw new Error('SSE_PROTOCOL_ERROR');
    if(value.attempt<this.attempt||(value.attempt===this.attempt&&value.cursor<this.cursor))return;
    const progressed=!this.last||value.attempt>this.last.attempt||value.cursor>this.last.cursor||JSON.stringify(value)!==JSON.stringify(this.last);
    this.cursor=value.cursor;this.attempt=value.attempt;this.last=value;if(progressed)this.failures=0;this.options.callbacks.state(value);
   }else if(frame.event==='done'){
    if(!wire.streamDone(value))throw new Error('SSE_PROTOCOL_ERROR');
    if(value.attempt<this.attempt)return;
    if(!this.last||value.attempt!==this.attempt||value.cursor!==this.cursor||Object.values(this.last.pending).some(Boolean))throw new Error('SSE_PROTOCOL_ERROR');
    this.options.callbacks.status?.('done');this.stop();this.options.callbacks.done?.();
   }else{
    if(!wire.streamError(value))throw new Error('SSE_PROTOCOL_ERROR');this.fail(value.code,undefined,value.retryable);
   }
  },ms=>{this.retryHint=Math.min(30000,Math.max(1000,ms));});
  this.unsubscribe=this.options.transport.subscribe(event=>{
   if(!this.current()||this.connection!==connectionId||event.connectionId!==connectionId)return;
   if(!Number.isSafeInteger(event.seq)||event.seq<=seq)return;
   if(event.seq!==seq+1){this.fail('SSE_PROTOCOL_ERROR',undefined,false);return;}seq=event.seq;
   this.options.callbacks.metadata?.({...(typeof event.trace==='string'&&/^[a-f0-9]{12}$/.test(event.trace)?{trace:event.trace}:{}),...(Number.isFinite(event.receivedAtMs)?{receivedAtMs:event.receivedAtMs}:{})});
   if(event.type==='lines'){
    try{if(!Array.isArray(event.lines)||event.lines.length>4096)throw new Error('SSE_PROTOCOL_ERROR');for(const line of event.lines){if(this.connection!==connectionId)break;parser.line(line);}}
    catch{this.fail('SSE_PROTOCOL_ERROR',undefined,false);}
   }else if(event.type==='open')this.options.callbacks.status?.('open');
   else if(event.type==='error'){
    if(event.code==='STREAM_BACKGROUND'){this.options.callbacks.status?.('paused');this.stop();return;}
    this.fail(event.code,event.status,!['SSE_PROTOCOL_ERROR','INVALID_INPUT','CHAT_STREAM_UNAVAILABLE'].includes(event.code),event.retryAfterMs);
   }else if(event.type==='closed'){
    if(event.reason==='background'||event.reason==='cancelled'){this.options.callbacks.status?.('paused');this.stop();}else this.fail('NETWORK');
   }
  });
  void this.options.transport.start(connectionId,this.options.turnId,this.options.token,this.cursor).catch(error=>{
   if(this.connection===connectionId&&this.current()){const e=error as {code?:string;message?:string};const code=e.code??e.message??'NETWORK';this.fail(code,undefined,!['INVALID_INPUT','SSE_PROTOCOL_ERROR','CHAT_STREAM_UNAVAILABLE'].includes(code));}
  });
 }
}

export type ChatDiagnostic={stage:'post_accepted'|'subscribe'|'native_delivery'|'state'|'ui_commit';timestampMs:number;trace?:string;attempt?:number;elapsedMs:number;chars?:number;cursor?:number};
export type ChatStreamEntry={id:string;turn?:ChatTurnView;state?:ChatStreamState;status:ChatConnectionStatus;error?:string;trace?:string;version:number;local:boolean;namePending:boolean;facePending:boolean};
type VersionedFace={revision:number;expression:ChatExpressionView|null};
type ChatHistoryPresentation=Pick<ChatHistory,keyof ChatPresentation|'pendingExpressionTurnId'>;
export type ChatStoreSnapshot={face?:VersionedFace;version:number;entries:readonly ChatStreamEntry[];deleted:readonly string[]};
export type ChatViewLease={acceptFace(presentation:ChatPresentation):void;setActive(active:boolean):void;setTurns(turns:readonly ChatTurnView[],presentation?:ChatHistoryPresentation):void;close():void};
type Run=ChatStreamEntry & {pending:boolean;blocked:boolean;stop?:()=>void;ticket?:object;observers:Set<ChatWatchCallbacks>;startedAt:number;pretrace:ChatDiagnostic[];optimistic?:boolean;awaitingDone?:boolean;probeSignature?:string;minimumAttempt?:number;priority:number};
const running=(turn:ChatTurnView)=>['queued','running'].includes(turn.status)||!!turn.imageJob&&['queued','submitted','saving'].includes(turn.imageJob.status);
/** One registry per authenticated Session. Page leases declare visibility, never own transports. */
export class ChatStreamRegistry {
 private deleted=new Set<string>();private runs=new Map<string,Run>();private views=new Set<{active:boolean;turns:readonly ChatTurnView[]}>();private listeners=new Set<()=>void>();private version=0;private priority=0;private hadView=false;
 private notifyTimer:ReturnType<typeof setTimeout>|undefined;private publishedAt=0;
 private face?:VersionedFace;
 private lastExpressionHint?:{id:string|null;revision?:number};
 private snapshot:ChatStoreSnapshot={version:0,entries:[],deleted:[]};
 constructor(private connect:(id:string,callbacks:ChatWatchCallbacks,seed?:ChatStreamState,minimumAttempt?:number)=>()=>void,private diagnostic:(value:ChatDiagnostic)=>void=()=>{}){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 getSnapshot=()=>this.snapshot;
 private publish(){if(this.notifyTimer!==undefined){clearTimeout(this.notifyTimer);this.notifyTimer=undefined;}this.publishedAt=Date.now();this.snapshot={version:++this.version,deleted:[...this.deleted],face:this.face,entries:[...this.runs.values()].map(({id,turn,state,status,error,trace,version,local,namePending,facePending})=>({id,turn,state,status,error,trace,version,local,namePending,facePending}))};this.listeners.forEach(fn=>fn());}
 private publishState(immediate:boolean){
  if(immediate){this.publish();return;}
  if(this.notifyTimer!==undefined)return;
  const delay=Math.max(0,33-Math.max(0,Date.now()-this.publishedAt));
  if(!delay){this.publish();return;}
  this.notifyTimer=setTimeout(()=>{this.notifyTimer=undefined;this.publish();},delay);
 }
 private acceptFace({expressionRevision:revision,expression}:ChatPresentation){
  if(revision===undefined||expression===undefined||(this.face&&this.face.revision>=revision))return false;
  this.face={revision,expression};return true;
 }
 private ensure(id:string){let run=this.runs.get(id);if(!run){run={id,status:'paused',version:0,local:false,namePending:false,facePending:false,pending:true,blocked:false,observers:new Set(),startedAt:Date.now(),pretrace:[],priority:++this.priority};this.runs.set(id,run);}return run;}
 clear(){for(const run of this.runs.values()){run.ticket=undefined;run.stop?.();}this.runs.clear();this.deleted.clear();this.face=undefined;this.lastExpressionHint=undefined;this.publish();}
 pending(){return [...this.runs.values()].filter(run=>run.pending).map(run=>run.id);}
 accepted(id:string,turn:ChatTurnView,startedAt=Date.now()){
  const run=this.ensure(id);if(!run.state&&!run.optimistic)run.turn=turn;run.local=true;run.optimistic=true;run.pending=true;run.blocked=false;run.startedAt=startedAt;run.priority=++this.priority;this.report('post_accepted',id);this.publish();this.sync();
 }
 resume(id:string,retry=false){const run=this.ensure(id);run.ticket=undefined;run.stop?.();run.stop=undefined;run.pending=true;run.blocked=false;run.error=undefined;run.priority=++this.priority;if(retry){run.optimistic=true;run.minimumAttempt=(run.state?.attempt??0)+1;run.state=undefined;if(run.turn)run.turn={...run.turn,reply:'',status:'queued',error:null};}this.publish();this.sync();}
 resumeImage(jobId:string){const turn=[...this.views].flatMap(view=>view.turns).find(turn=>turn.imageJob?.id===jobId)??[...this.runs.values()].find(run=>run.turn?.imageJob?.id===jobId)?.turn;if(turn)this.resume(turn.id);}
 remove(id:string){this.deleted.add(id);const run=this.runs.get(id);if(run){run.ticket=undefined;run.stop?.();this.runs.delete(id);}this.publish();this.sync();}
 private acceptHistoryPresentation(presentation:ChatHistoryPresentation){
  let changed=this.acceptFace(presentation);
  for(const run of this.runs.values()){
   if(run.namePending&&run.state?.displayName===presentation.displayName){run.namePending=false;changed=true;}
   if(run.facePending&&JSON.stringify(run.state?.expression)===JSON.stringify(presentation.expression)){run.facePending=false;changed=true;}
  }
  // Text can finish before Jev. Subscribe to the outstanding choice even when its turn is off the page.
  const id=presentation.pendingExpressionTurnId,revision=presentation.expressionRevision;
  if(id!==undefined&&(!this.lastExpressionHint||id!==this.lastExpressionHint.id||revision!==this.lastExpressionHint.revision)){
   this.lastExpressionHint={id,revision};
   if(id&&!this.deleted.has(id)&&(revision===undefined||!this.face||revision>=this.face.revision)){
    const run=this.ensure(id);
    run.pending=true;run.blocked=false;
   }
  }
  return changed;
 }
 openView(active:boolean):ChatViewLease {
  const view={active,turns:[] as readonly ChatTurnView[]};this.hadView=true;this.views.add(view);if(active)this.unblock();this.sync();let closed=false;
  return {acceptFace:presentation=>{if(!closed&&this.acceptFace(presentation))this.publish();},setActive:value=>{if(closed||view.active===value)return;view.active=value;if(value)this.unblock();this.sync();},setTurns:(turns,presentation)=>{if(closed)return;view.turns=turns;let acknowledged=false;
    if(presentation)acknowledged=this.acceptHistoryPresentation(presentation);
    if(acknowledged)this.publish();for(const turn of turns){if(this.deleted.has(turn.id))continue;const run=this.runs.get(turn.id);if(run){run.local=false;
     if(run.state&&!run.pending&&!run.stop&&(turn.status!==run.state.turn.status||turn.reply!==run.state.turn.reply||JSON.stringify(turn.imageJob)!==JSON.stringify(run.state.turn.imageJob))){
      const signature=JSON.stringify([turn.status,turn.reply,turn.imageJob]);if(signature!==run.probeSignature){run.probeSignature=signature;run.pending=true;run.blocked=false;run.priority=++this.priority;}
     }
     if(run.error==='STREAM_LIMIT'){run.blocked=false;run.error=undefined;}if(!run.state&&!run.optimistic)run.turn=turn;}else if(running(turn)){const added=this.ensure(turn.id);added.turn=turn;}}this.sync();},close:()=>{if(closed)return;closed=true;this.views.delete(view);this.sync();}};
 }
 private unblock(){for(const run of this.runs.values()){if(run.pending||run.awaitingDone){run.blocked=false;run.error=undefined;run.probeSignature=undefined;}}}
 watch(id:string,callbacks:ChatWatchCallbacks){
  const existing=this.runs.get(id);if(!existing?.observers.size&&[...this.runs.values()].filter(run=>run.observers.size).length>=4)throw new Error('STREAM_LIMIT');
  const run=this.ensure(id);run.observers.add(callbacks);run.blocked=false;run.pending=true;if(run.state)callbacks.state(run.state);this.sync();
  return()=>{run.observers.delete(callbacks);this.sync();};
 }
 report(stage:ChatDiagnostic['stage'],id:string,elapsedMs?:number,committed?:ChatStreamState){
  const run=this.runs.get(id);if(!run)return;
  const value=committed??run.state;
  const record:ChatDiagnostic={stage,timestampMs:Date.now(),...(run.trace?{trace:run.trace}:{}),...(value?{attempt:value.attempt,chars:value.turn.reply.length,cursor:value.cursor}:{}),elapsedMs:Math.max(0,elapsedMs??Date.now()-run.startedAt)};
  if(!run.trace&&(stage==='post_accepted'||stage==='subscribe')){if(run.pretrace.length<4)run.pretrace.push(record);return;}
  this.diagnostic(record);
 }
 private sync(){
  const active=[...this.views].some(view=>view.active);
  const candidates=[...this.runs.values()].filter(run=>(run.pending||run.awaitingDone)&&!run.blocked&&(run.observers.size>0||(this.hadView?active:run.local))).sort((a,b)=>a.priority-b.priority);
  const wanted=new Set(candidates.slice(-4).map(run=>run.id));let changed=false;
  // Release all displaced slots before opening replacements.
  for(const run of this.runs.values())if(run.stop&&!wanted.has(run.id)){run.ticket=undefined;run.stop();run.stop=undefined;run.status=run.pending||run.awaitingDone?'paused':'done';changed=true;}
  for(const run of candidates.slice(-4)){
   if(run.stop)continue;const ticket={};run.ticket=ticket;run.status='connecting';run.error=undefined;changed=true;
   const current=()=>this.runs.get(run.id)===run&&run.ticket===ticket;
   try{const stop=this.connect(run.id,{
    state:value=>{if(!current())return;const previous=run.state;
     const identical=!!previous&&JSON.stringify(value)===JSON.stringify(previous);
     if(identical&&run.status==='open'&&!run.error){this.report('state',run.id);return;}
     const firstBody=!!value.turn.reply&&(!previous?.turn.reply||value.attempt>previous.attempt);
     const terminal=!Object.values(value.pending).some(Boolean)||!!previous&&(['text','image','expression'] as const).some(key=>previous.pending[key]&&!value.pending[key])||value.turn.status!==previous?.turn.status&&['completed','failed','cancelled'].includes(value.turn.status);
     const faceChanged=this.acceptFace(value);
     if(value.displayName!==undefined&&value.displayName!==previous?.displayName)run.namePending=true;
     if(value.expression!==undefined&&JSON.stringify(value.expression)!==JSON.stringify(previous?.expression))run.facePending=true;
     run.state=value;run.optimistic=false;run.turn=value.turn;run.minimumAttempt=value.attempt;run.pending=Object.values(value.pending).some(Boolean);run.awaitingDone=!run.pending;run.error=undefined;run.version=++this.priority;run.status='open';this.report('state',run.id);for(const observer of run.observers)observer.state(value);this.publishState(!previous||firstBody||terminal||faceChanged);},
    error:error=>{if(!current())return;run.error=error.message;for(const observer of run.observers)observer.error?.(error);this.publish();},
    status:status=>{if(!current())return;run.status=status;if(status==='done')run.awaitingDone=false;if(status==='error'||status==='paused'){run.ticket=undefined;run.stop=undefined;if(status==='error')run.awaitingDone=false;run.blocked=true;if(run.error==='CHAT_NOT_FOUND'||run.error==='FORBIDDEN'){this.remove(run.id);return;}this.publish();this.sync();}else this.publish();},
    done:()=>{if(!current())return;run.pending=false;run.awaitingDone=false;run.status='done';for(const observer of run.observers)observer.done?.();this.publish();this.sync();},
    metadata:metadata=>{
     if(!current())return;
     if(!run.trace&&metadata.trace&&/^[a-f0-9]{12}$/.test(metadata.trace)){run.trace=metadata.trace;for(const record of run.pretrace.splice(0))this.diagnostic({...record,trace:run.trace});}
     if(metadata.receivedAtMs!==undefined)this.report('native_delivery',run.id,Date.now()-metadata.receivedAtMs);
    },
   },run.state,run.minimumAttempt);if(current())run.stop=stop;else stop();this.report('subscribe',run.id);
   }catch(error){run.ticket=undefined;run.stop=undefined;run.blocked=true;run.status='error';run.error=error instanceof Error?error.message:'CHAT_STREAM_UNAVAILABLE';}
  }
  // Bound retained completed bodies while keeping every in-flight operation.
  const complete=[...this.runs.values()].filter(run=>!run.pending&&!run.awaitingDone&&!run.stop&&!run.observers.size);for(const run of complete.slice(0,Math.max(0,this.runs.size-60)))this.runs.delete(run.id);
  if(changed)this.publish();
 }
}
