import {NativeEventEmitter,NativeModules,PermissionsAndroid,Platform} from 'react-native';
import {Session, type Journal} from './Session';
import type {NativeChatStreamEvent} from './chat-stream';
export type ChatStreamEvent=NativeChatStreamEvent;
export interface PlatformBridge extends Journal {
  apiBaseURL: string;
  resourcePath: string;
  newKey(): string;
  nowMilliseconds(): number;
  readCredential(key: string): Promise<string | null>;
  writeCredential(key: string, value: string): Promise<void>;
  removeCredential(key: string): Promise<void>;
  request(url: string, method: string, headers: Record<string,string>, body: string | null): Promise<{status: number; body: string}>;
  startChatStream?(connectionId:string,turnId:string,token:string,after:number):Promise<void>;
  startLifeEventStream?(connectionId:string,petId:string,token:string):Promise<void>;
  stopChatStream?(connectionId:string):Promise<void>;
  onChatStream?(listener:(event:NativeChatStreamEvent)=>void):()=>void;
  recordChatTiming?(metadata:Record<string,unknown>):Promise<void>;
  locateCity?():Promise<{name:string;countryCode:string;latitude:number;longitude:number}>;
  cityPermission?():Promise<'granted'|'denied'|'undetermined'>;
  cacheAsset?(url:string,token:string,accountId:string,version:string,hash:string,bytes:number):Promise<string>;
  saveImage?(imageId:string,token:string):Promise<void>;
  startRecording?():Promise<void>;
  stopRecording?():Promise<{audio:string}>;
  cancelRecording?():Promise<void>;
  completeLaunch?():void;
}
export function createSession(bridge: PlatformBridge, development: boolean) {
  return new Session({baseURL:bridge.apiBaseURL,development,journal:bridge,credentials:{read:key=>bridge.readCredential(key),write:(key,value)=>bridge.writeCredential(key,value),remove:key=>bridge.removeCredential(key)},now:()=>bridge.nowMilliseconds(),key:()=>{
    const key=bridge.newKey();if(!/^[a-f0-9]{48}$/.test(key))throw new Error('STORAGE');return key;
  },chatStream:bridge.startChatStream&&bridge.stopChatStream&&bridge.onChatStream?{start:(...args)=>bridge.startChatStream!(...args),stop:id=>bridge.stopChatStream!(id),subscribe:listener=>bridge.onChatStream!(listener)}:undefined,
  lifeEventStream:bridge.startLifeEventStream&&bridge.stopChatStream&&bridge.onChatStream?{start:(...args)=>bridge.startLifeEventStream!(...args),stop:id=>bridge.stopChatStream!(id),subscribe:listener=>bridge.onChatStream!(listener)}:undefined,
  chatDiagnostic:bridge.recordChatTiming?value=>{void bridge.recordChatTiming!({...value}).catch(()=>{});}:undefined,
  cacheAsset:bridge.cacheAsset?(...args)=>bridge.cacheAsset!(...args):undefined,saveImage:bridge.saveImage?(...args)=>bridge.saveImage!(...args):undefined,fetch:async(input,init)=>{
    const headers:Record<string,string>={};new Headers(init?.headers).forEach((value,key)=>{headers[key]=value;});
    const response=await bridge.request(String(input),init?.method??'GET',headers,init?.body?String(init.body):null);
    return new Response(response.status===204?null:response.body,{status:response.status});
  }});
}
/** The setup error view can also uncover itself if construction of the full bridge failed. */
export function completeNativeLaunch():void {
  if(Platform.OS!=='android')return;
  try{NativeModules.WanpetPlatform?.completeLaunch?.();}catch{/* The activity also releases its cover on native startup failure. */}
}
export function nativePlatform():PlatformBridge {
  const platform=NativeModules.WanpetPlatform;
  if(!platform)throw new Error('原生平台模块未安装，请重新构建应用。');
  // Native module properties may be lazy/non-enumerable under the new architecture.
  const constants=typeof platform.getConstants==='function'?platform.getConstants():platform;
  const streaming=typeof platform.startChatStream==='function'&&typeof platform.stopChatStream==='function'&&typeof platform.addListener==='function'&&typeof platform.removeListeners==='function';
  let streamEvents:NativeEventEmitter|undefined;
  return {apiBaseURL:constants.apiBaseURL,resourcePath:constants.resourcePath,
    completeLaunch:typeof platform.completeLaunch==='function'?completeNativeLaunch:undefined,
    newKey:()=>platform.newKey(),nowMilliseconds:()=>platform.nowMilliseconds(),
    read:key=>platform.read(key),write:(key,value)=>platform.write(key,value),remove:key=>platform.remove(key),
    readCredential:key=>platform.readCredential(key),writeCredential:(key,value)=>platform.writeCredential(key,value),removeCredential:key=>platform.removeCredential(key),
    request:(...args)=>platform.request(...args),cacheAsset:(...args)=>platform.cacheAsset(...args),
    startChatStream:streaming?async(...args)=>{try{await platform.startChatStream(...args);}catch(e){throw new Error((e as {code?:string}).code??'NETWORK');}}:undefined,
    startLifeEventStream:streaming&&typeof platform.startLifeEventStream==='function'?(...args)=>platform.startLifeEventStream(...args):undefined,
    stopChatStream:streaming?async id=>{await platform.stopChatStream(id);}:undefined,
    onChatStream:streaming?listener=>{streamEvents??=new NativeEventEmitter(platform);const subscription=streamEvents.addListener('WanpetChatStream',listener);return()=>subscription.remove();}:undefined,
    recordChatTiming:typeof platform.recordChatTiming==='function'?async metadata=>{try{await platform.recordChatTiming(metadata);}catch(e){throw new Error((e as {code?:string}).code??'CHAT_TIMING_STORAGE');}}:undefined,
    saveImage:typeof platform.saveImage==='function'?async(...args)=>{try{await platform.saveImage(...args);}catch(e){throw new Error((e as {code?:string}).code??'IMAGE_SAVE_FAILED');}}:undefined,
    startRecording:()=>platform.startRecording(),stopRecording:()=>platform.stopRecording(),cancelRecording:()=>platform.cancelRecording(),
    cityPermission:Platform.OS==='android'?async()=>await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION)?'granted':'denied':typeof platform.cityPermission==='function'?async()=>platform.cityPermission():undefined,
    locateCity:async()=>{
    if(Platform.OS==='android'){
      const permission=await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION);
      if(permission!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('LOCATION_DENIED');
    }
    try{return await platform.locateCity();}catch(e){throw new Error((e as {code?:string}).code??'LOCATION_UNAVAILABLE');}
  }};
}
