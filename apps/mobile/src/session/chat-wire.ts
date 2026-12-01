import type {ChatHistory,ChatEvents,ChatTurnView,PetMemories,SpeechJobView,ChatExpressionView,ChatStreamState,ChatStreamDone,ChatStreamError} from '../../../../packages/contracts/src/index';
import {CHAT_EXPRESSION_BUILTINS, PET_ACTIVITIES} from '../../../../packages/contracts/src/index';
import {record,catLife} from './wire';
import {media,job} from './image-wire';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const text=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max;
const statuses=['queued','running','completed','failed','cancelled'];
const member=(v:unknown,values:readonly string[]):v is string=>typeof v==='string'&&values.includes(v);
export function expression(v:unknown):v is ChatExpressionView {
 if(!record(v)||!text(v.id,128)||!String(v.id).length||!text(v.key,100)||!text(v.label,100)||!Array.isArray(v.frames)||v.frames.length>24||!v.frames.every(media)||!Array.isArray(v.frameDurationsMs)||v.frameDurationsMs.length>24||!v.frameDurationsMs.every(n=>Number.isSafeInteger(n)&&Number(n)>=40&&Number(n)<=10000))return false;
 if(v.frames.length)return v.frames.length===v.frameDurationsMs.length;
 return Object.hasOwn(CHAT_EXPRESSION_BUILTINS, String(v.key));
}
function presentation(v:Record<string,unknown>){return (v.displayName===undefined||v.displayName===null||text(v.displayName,100))&&(v.expression===undefined||v.expression===null||expression(v.expression))&&(v.expressionRevision===undefined||Number.isSafeInteger(v.expressionRevision)&&Number(v.expressionRevision)>=0);}
export function turn(v:unknown):v is ChatTurnView {
 if(!record(v)||!id(v.id)||!text(v.userText,4000)||!text(v.reply,16000)||!member(v.status,statuses)||!text(v.createdAt,30)||!Number.isFinite(Date.parse(String(v.createdAt)))||!(v.error===null||text(v.error,80))||!member(v.memoryStatus,['pending','ready','unavailable']))return false;
 if(v.origin!==undefined&&!member(v.origin,['user','pet']))return false;
 if(v.origin==='pet') {if(v.userText!==''||!member(v.utteranceMode,['question','monologue','thought'])||v.status!=='completed'||typeof v.reply!=='string'||!v.reply.trim()||Array.from(v.reply).length>60)return false;}
 else if(v.utteranceMode!==undefined&&v.utteranceMode!==null)return false;
 if(v.invitation!==null){const i=v.invitation;if(!record(i)||!member(i.activity,PET_ACTIVITIES)||!member(i.outcome,['accepted','declined','deferred','unavailable'])||!member(i.stage,['requested','started','completed','blocked'])||!(i.intentId===null||id(i.intentId))||!(i.life===null||catLife(i.life)))return false;}
 if(v.images!==undefined&&(!Array.isArray(v.images)||v.images.length>4||!v.images.every(media)))return false;
 if(v.imageJob!==undefined&&v.imageJob!==null&&!job(v.imageJob))return false;
 return true;
}
export function history(v:unknown):v is ChatHistory {return record(v)&&id(v.petId)&&Array.isArray(v.turns)&&v.turns.length<=30&&v.turns.every(turn)&&(v.before===null||id(v.before))&&typeof v.chatEnabled==='boolean'&&typeof v.speechEnabled==='boolean'&&(v.imageEnabled===undefined||typeof v.imageEnabled==='boolean')&&(v.pendingExpressionTurnId==null||id(v.pendingExpressionTurnId))&&presentation(v);}
export function events(v:unknown):v is ChatEvents {return record(v)&&turn(v.turn)&&Number.isSafeInteger(v.cursor)&&Number(v.cursor)>=0&&Array.isArray(v.events)&&v.events.length<=100&&v.events.every(e=>record(e)&&Number.isSafeInteger(e.id)&&member(e.type,['status','text','tool','memory','image'])&&record(e.data))&&presentation(v);}
export function streamDone(v:unknown):v is ChatStreamDone {return record(v)&&Number.isSafeInteger(v.attempt)&&Number(v.attempt)>=1&&Number.isSafeInteger(v.cursor)&&Number(v.cursor)>=0;}
export function streamState(v:unknown):v is ChatStreamState {if(!streamDone(v)||!record(v)||!turn(v.turn)||!presentation(v)||!record(v.pending))return false;const pending=v.pending;return ['text','image','expression'].every(k=>typeof pending[k]==='boolean');}
export function streamError(v:unknown):v is ChatStreamError {return record(v)&&typeof v.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(v.code)&&typeof v.retryable==='boolean';}
export function memories(v:unknown):v is PetMemories {return record(v)&&member(v.status,['ready','pending','unavailable'])&&Array.isArray(v.items)&&v.items.length<=100&&v.items.every(m=>record(m)&&id(m.id)&&(m.sourceEventId===undefined||m.sourceEventId===null||id(m.sourceEventId))&&(m.revision===undefined||Number.isSafeInteger(m.revision)&&Number(m.revision)>0)&&text(m.text,1000)&&(m.sourceTurnId===null||id(m.sourceTurnId))&&typeof m.updatedAt==='string'&&Number.isFinite(Date.parse(m.updatedAt))&&(m.verification===undefined||member(m.verification,['active','legacy_unverified'])));}
export function speech(v:unknown):v is SpeechJobView {return record(v)&&id(v.id)&&member(v.status,statuses)&&text(v.text,4000)&&(v.error===null||text(v.error,80));}
export function replyId(v:unknown):string {if(!record(v)||!id(v.id))throw new Error('INVALID_RESPONSE');return v.id;}
