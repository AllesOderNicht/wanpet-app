import React,{useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {Alert,Animated,AppState,Keyboard,PermissionsAndroid,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View,useWindowDimensions} from 'react-native';
import {FlashList,type FlashListRef} from '@shopify/flash-list';
import type {CatSurface,ChatHistory,ChatTurnView,PetMemories} from '../../../../packages/contracts/src/index';
import {Session} from '../session/Session';
import type {PlatformBridge} from '../session/platform';
import * as wire from '../session/chat-wire';
import type {ChatViewLease} from '../session/chat-stream';
import {Action,bodyFont,colors,Copy,Page,PanelContext,s,titleFont} from './shared';
import {Picture,ImageTask,useImageDraft,imageErrors} from './Images';
import {ChatIcon,type ChatIconName} from '../components/chat/ChatIcon';
import {PetLoading} from '../components/PetLoading';
import {useReducedMotion,useMenuReveal} from '../components/chat/ChatMotion';
import {ChatPet} from '../components/chat/ChatPet';
import {ChatMessageText,type TextPresentation} from '../components/chat/ChatMessageText';
import {WashiPaper,WashiSurface} from '../components/washi/WashiSurface';

const errors:Record<string,string>={
 MEMORY_NOT_ALLOWED:'这段内容无法保存为记忆。',
 NETWORK:'连接中断，正在重新连接。',
 CHAT_STREAM_UNAVAILABLE:'请重新安装最新版应用以连接实时聊天。',
 SSE_PROTOCOL_ERROR:'聊天连接暂时异常，请重新进入聊天。',
 CHAT_PENDING:'请先核对上次操作。',
 CHAT_BUSY:'正在回复，稍后再发送。',
 CHAT_NOT_CONFIGURED:'聊天暂不可用。',
 CHAT_DAILY_LIMIT:'今天的聊天额度已用完。',
 CHAT_CONTEXT_CHANGED:'记忆已更新，请重新发送。',
 ASR_NOT_CONFIGURED:'语音暂不可用。',
 ASR_BUSY:'正在识别上一段录音。',
 ASR_FAILED:'未能识别，请重新录音。',
 ASR_TIMEOUT:'识别超时，请重新录音。',
 MICROPHONE_DENIED:'请允许麦克风访问，或继续打字。',
 STORAGE:'未能保存操作，请稍后重试。',
 INVALID_AUDIO:'录音无效，请重新录制。',
};
const message=(e:unknown)=>errors[e instanceof Error?e.message:String(e)]??imageErrors[e instanceof Error?e.message:String(e)]??'暂时未能完成，请重试。';
const imageRunning=(turn:ChatTurnView)=>!!turn.imageJob&&['queued','submitted','saving'].includes(turn.imageJob.status);
const textRunning=(turn:ChatTurnView)=>['queued','running'].includes(turn.status);
const compareTurns=(a:ChatTurnView,b:ChatTurnView)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.id.localeCompare(b.id);

function timestamp(value:string){
 const date=new Date(value),today=new Date();
 return `${date.toDateString()===today.toDateString()?'今天':`${date.getMonth()+1}月${date.getDate()}日`} ${date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}`;
}

function IconButton({label,icon,onPress,disabled=false,filled=false,active=false}:{label:string;icon:ChatIconName;onPress:()=>void;disabled?:boolean;filled?:boolean;active?:boolean}){
 const reduced=useReducedMotion(),scale=useRef(new Animated.Value(1)).current;
 function press(value:number){
  scale.stopAnimation();
  if(reduced)scale.setValue(1);
  else Animated.timing(scale,{toValue:value,duration:90,useNativeDriver:true}).start();
 }
 return (
  <Pressable
   accessibilityRole="button"
   accessibilityLabel={label}
   accessibilityState={{disabled}}
   disabled={disabled}
   onPress={onPress}
   onPressIn={()=>press(.94)}
   onPressOut={()=>press(1)}
   style={({pressed})=>[styles.iconButton,pressed&&!disabled&&styles.pressed]}>
   <Animated.View style={[styles.iconFace,filled&&styles.sendFace,disabled&&filled&&styles.disabledFace,active&&styles.sendFace,{transform:[{scale}]}]}>
    <ChatIcon name={icon} color={disabled&&!active?colors.disabledText:filled?'#FFFDF8':colors.ink} size={icon==='plus'?22:20}/>
   </Animated.View>
  </Pressable>
 );
}

export function ChatPage({session,platform,surface,initialMode='chat',focusTurnId,active=true}:{session:Session;platform:PlatformBridge;surface:CatSurface;initialMode?:'chat'|'create'|'memories';focusTurnId?:string;active?:boolean}) {
 const {back,close,notice}=useContext(PanelContext);
 const window=useWindowDimensions(),fontScale=window.fontScale,lineHeight=25*fontScale,compactHeight=Math.max(48,Math.ceil(lineHeight+18));
 const[history,setHistory]=useState<ChatHistory|null>(null),[older,setOlder]=useState<ChatTurnView[]>([]),[olderCursor,setOlderCursor]=useState<string|null|undefined>();
 const[readingOlder,setReadingOlder]=useState(false);
 const[draft,setDraft]=useState(''),[error,setError]=useState(''),[readError,setReadError]=useState(''),[busy,setBusy]=useState(false),[showMemories,setShowMemories]=useState(initialMode==='memories'),[recording,setRecording]=useState(false),[speechId,setSpeechId]=useState<string|null>(null),[seconds,setSeconds]=useState(0);
 const[foreground,setForeground]=useState(AppState.currentState==='active');
 const chat=useSyncExternalStore(session.subscribeChat,session.getChatSnapshot,session.getChatSnapshot),lease=useRef<ChatViewLease|null>(null);
 const[menu,setMenu]=useState<'add'|'more'|null>(null),[inputFocused,setInputFocused]=useState(false),[inputHeight,setInputHeight]=useState(0),[composerWidth,setComposerWidth]=useState(350),[showLatest,setShowLatest]=useState(false);
 const[sentLayout,setSentLayout]=useState<{height:number;minimum:number;fontScale:number;width:number}|null>(null),composerHeight=useRef(0);
 const menuReveal=useMenuReveal(!!menu),inputRef=useRef<TextInput>(null),reduced=useReducedMotion();
 const alive=useRef(true),locked=useRef(false),recordingRef=useRef(false),speechRef=useRef<string|null>(null),stopTimer=useRef<ReturnType<typeof setTimeout>|null>(null),latest=useRef<ChatHistory|null>(null),scroll=useRef<FlashListRef<ChatTurnView>>(null),atEnd=useRef(true),contentHeight=useRef(0),scrollY=useRef(0);
 const terminalHomeRefresh=useRef<{version:number;name:string|null|undefined}|null>(null);
 const bottomFrame=useRef<number|null>(null),historyRead=useRef(0),committed=useRef(new Map<string,number>());
 const viewport=useRef(0),pendingFocus=useRef<string|null>(null),readTimer=useRef<ReturnType<typeof setTimeout>|null>(null),reader=useRef(()=>{});
 const owner=session.state.account?.id,petId=session.state.snapshot?.pet.id;
 const identity=useMemo(()=>({owner,petId}),[owner,petId]),identityRef=useRef(identity);identityRef.current=identity;
 const textPresentations=useMemo(()=>new Map<string,TextPresentation>(),[identity]);
 const completedRefresh=useMemo(()=>new Map<string,string>(),[identity]);
 const current=()=>alive.current&&identityRef.current===identity&&session.state.account?.id===owner&&session.state.snapshot?.pet.id===petId;
 const pageActive=useRef(active&&!showMemories);pageActive.current=active&&!showMemories;
 const images=useImageDraft(session,platform,current,`${owner}:${petId}`,active&&!showMemories),[imageIntent,setImageIntent]=useState(initialMode==='create'),pendingSend=useRef(false);

 function accept(next:ChatHistory){
  if(!current()||next.petId!==petId)return;
  latest.current=next;setHistory(next);
  for(const t of next.turns)if(t.invitation?.life)session.acceptChatLife(t.invitation.life);
 }
 async function refresh(){
  const request=++historyRead.current;
  const data=await session.chatRead('/me/pet/chat');
  if(!current()||request!==historyRead.current)return;
  if(!wire.history(data)||data.petId!==petId)throw new Error('INVALID_RESPONSE');
  accept(data);
 }
 async function action(work:()=>Promise<unknown>,reload=true){
  if(locked.current)return;locked.current=true;setBusy(true);setError('');
  try{await work();if(current()&&reload)await refresh();}
  catch(e){if(current())setError(message(e));}
  finally{locked.current=false;if(current())setBusy(false);}
 }
 async function imageAction(turnId:string,path:string){
  await action(async()=>{
   await session.chatWrite(path,{});
   const result=await session.chatRead(`/me/pet/chat/${turnId}/events?after=0`);
   if(!wire.events(result)||result.turn.id!==turnId)throw new Error('INVALID_RESPONSE');
   if(current()){lease.current?.acceptFace(result);setOlder(previous=>previous.map(turn=>turn.id===turnId?result.turn:turn));}
  });
 }

 useEffect(()=>{
  alive.current=true;lease.current=session.openChatView(active&&foreground&&!showMemories);const ownedLease=lease.current;
  committed.current.clear();latest.current=null;
  setHistory(null);setOlder([]);setOlderCursor(undefined);setReadingOlder(false);setDraft('');setError('');setReadError('');setMenu(null);setSentLayout(null);setInputHeight(0);setRecording(false);setSpeechId(null);setImageIntent(initialMode==='create');
  atEnd.current=!focusTurnId;let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   if(!current())return;
   if(AppState.currentState==='active'&&pageActive.current)try{
    await refresh();
    if(speechRef.current){
     const result=await session.chatRead('/me/pet/speech/'+speechRef.current);
     if(!wire.speech(result))throw new Error('INVALID_RESPONSE');
     if(current()&&['completed','failed','cancelled'].includes(result.status)){
      speechRef.current=null;setSpeechId(null);
      if(result.status==='completed')setDraft(previous=>[previous,result.text].filter(Boolean).join('\n').slice(0,4000));
      else if(result.error)setError(message(new Error(result.error)));
     }
    }
    if(current())setReadError('');
   }catch(e){if(current())setReadError(message(e));}
   if(current())timer=setTimeout(poll,speechRef.current?1000:5000);
  };
  void session.checkChatPending().catch(()=>{if(current())setError(errors.STORAGE);});
  timer=setTimeout(poll,5000);
  const sub=AppState.addEventListener('change',state=>{
   setForeground(state==='active');
   if(state!=='active'){ownedLease.setActive(false);cancelBottomScroll();}
   if(state!=='active'&&recordingRef.current){
    recordingRef.current=false;void platform.cancelRecording?.();setRecording(false);
    if(stopTimer.current)clearTimeout(stopTimer.current);
   }
  });
  return()=>{
   alive.current=false;cancelBottomScroll();ownedLease.close();
   if(lease.current===ownedLease)lease.current=null;
   clearTimeout(timer);sub.remove();
   if(readTimer.current)clearTimeout(readTimer.current);
   if(stopTimer.current)clearTimeout(stopTimer.current);
   void platform.cancelRecording?.();
   const job=speechRef.current;speechRef.current=null;
   if(job&&session.state.account?.id===owner)void session.speechWrite(`/me/pet/speech/${job}/cancel`,{},platform.newKey()).catch(()=>{});
  };
 },[session,platform,identity]);

 useEffect(()=>{lease.current?.setActive(active&&foreground&&!showMemories);if(!active||!foreground||showMemories)cancelBottomScroll();},[session,identity,active,foreground,showMemories]);
 useEffect(()=>{if(history&&history.petId===petId)lease.current?.setTurns([...older,...history.turns],history);},[session,identity,petId,history,older]);
 useEffect(()=>{let valid=true;if(active&&foreground&&!showMemories)void refresh().then(()=>{if(valid&&current())setReadError('');}).catch(e=>{if(valid&&current())setReadError(message(e));});return()=>{valid=false;};},[session,identity,active,foreground,showMemories]);
 useEffect(()=>{
  if(!active||!foreground||showMemories||!current())return;
  for(const entry of chat.entries){
   const turn=entry.turn;
   if(turn&&turn.origin!=='pet'){
    const attempt=entry.state?.attempt??1,key=`${entry.id}:${attempt}`;
    if(textRunning(turn))completedRefresh.set(key,'active');
    else if((completedRefresh.get(key)==='active'||entry.local)&&completedRefresh.get(key)!=='done'){
     completedRefresh.set(key,'done');
     terminalHomeRefresh.current={version:chat.version,name:entry.state?.displayName};
     // A tool can commit before the model fails or is stopped; reconcile the authoritative home in either case.
     void session.refresh().catch(()=>{});
    }
   }
   if(entry.state&&committed.current.get(entry.id)!==entry.version){
    committed.current.set(entry.id,entry.version);
    if(entry.state.turn.invitation?.life)session.acceptChatLife(entry.state.turn.invitation.life);
   }
  }
 },[session,chat,active,foreground,showMemories]);

 async function send(){
  const text=draft.trim();
  if(locked.current||recording||activeTurn||session.state.chatPending||(!text&&!images.ids.length)||!images.ready)return;
  if(expandedDraft)setSentLayout({height:draftHeight,minimum:composerHeight.current,fontScale,width:composerWidth});
  inputRef.current?.blur();Keyboard.dismiss();setInputFocused(false);setMenu(null);atEnd.current=true;setShowLatest(false);
  await action(async()=>{
   pendingSend.current=true;
   await session.sendChat({text,surface,...(images.ids.length?{imageIds:images.ids}:{}),...(imageIntent?{imageIntent:true}:{})});
   if(current()){pendingSend.current=false;setDraft('');setInputHeight(0);images.clear();setImageIntent(false);}
  },false);
  if(current())void refresh().catch(e=>{if(current())setReadError(message(e));});
 }
 function cancelRecording(){if(stopTimer.current)clearTimeout(stopTimer.current);recordingRef.current=false;void platform.cancelRecording?.();setRecording(false);}
 async function stopRecording(){
  if(stopTimer.current)clearTimeout(stopTimer.current);recordingRef.current=false;setRecording(false);
  await action(async()=>{
   const audio=await platform.stopRecording!();if(!current())return;
   const id=wire.replyId(await session.speechWrite('/me/pet/speech',audio,platform.newKey()));
   if(current()){speechRef.current=id;setSpeechId(id);}
  });
 }
 async function startRecording(){
  if(locked.current)return;
  if(!platform.startRecording||!platform.stopRecording){setError('请更新应用以启用录音。');return;}
  Keyboard.dismiss();setInputFocused(false);locked.current=true;setBusy(true);
  try{
   if(Platform.OS==='android'&&await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('MICROPHONE_DENIED');
   await platform.startRecording();
   if(!current()||AppState.currentState!=='active'){await platform.cancelRecording?.();return;}
   setMenu(null);setError('');setSeconds(0);recordingRef.current=true;setRecording(true);
   stopTimer.current=setTimeout(()=>{void stopRecording();},60000);
  }catch(e){if(current())setError(message(e));}
  finally{locked.current=false;if(current())setBusy(false);}
 }
 useEffect(()=>{if(!recording)return;const timer=setInterval(()=>setSeconds(n=>n+1),1000);return()=>clearInterval(timer);},[recording]);

 const shown=history?.petId===petId?history:null;
 const byId=new Map(chat.entries.filter(entry=>entry.turn).map(entry=>[entry.id,entry.turn!]));
 // Legacy servers have no pet-wide revision. An older turn must never reclaim the face on a text/image event.
 const userTurns=[...(shown?.turns??[]),...byId.values()].filter(t=>t.origin!=='pet'&&!chat.deleted.includes(t.id));
 const newest=userTurns.reduce<ChatTurnView|undefined>((previous,t)=>!previous||compareTurns(previous,t)<0?t:previous,undefined);
 const live=chat.entries.find(entry=>entry.id===newest?.id);
 const displayName=(!shown||live?.namePending)&&live?.state?.displayName!==undefined?live.state.displayName:shown?.displayName;
 let expression=(!shown||live?.facePending)&&live?.state?.expression!==undefined?live.state.expression:shown?.expression;
 if(chat.face)expression=chat.face.expression;
 if(shown?.expressionRevision!==undefined&&shown.expression!==undefined&&(!chat.face||shown.expressionRevision>chat.face.revision))expression=shown.expression;
 const previousName=useRef<{identity:object;name:string|null|undefined}>({identity,name:undefined});
 useEffect(()=>{
  const previous=previousName.current;previousName.current={identity,name:displayName};
  if(previous.identity===identity&&previous.name!==undefined&&displayName!==undefined&&previous.name!==displayName
   &&!(terminalHomeRefresh.current?.version===chat.version&&terminalHomeRefresh.current.name===displayName))void session.refresh().catch(()=>{});
 },[session,identity,displayName]);

 const before=olderCursor===undefined?shown?.before:olderCursor;
 const known=[...older.filter(t=>!shown?.turns.some(n=>n.id===t.id)),...(shown?.turns??[])];
 const turns=[...known.map(turn=>byId.get(turn.id)??turn),...chat.entries.filter(entry=>entry.local&&entry.turn&&!known.some(turn=>turn.id===entry.id)).map(entry=>entry.turn!)].filter(turn=>!chat.deleted.includes(turn.id)).sort(compareTurns);
 const activeTurn=[...turns].reverse().find(t=>textRunning(t)||imageRunning(t));

 function queueBottomScroll(){
  if(bottomFrame.current!==null)return;
  bottomFrame.current=requestAnimationFrame(()=>{
   bottomFrame.current=null;
   if(current()&&pageActive.current&&AppState.currentState==='active'&&atEnd.current&&!pendingFocus.current)scroll.current?.scrollToEnd({animated:false});
  });
 }
 function cancelBottomScroll(){if(bottomFrame.current!==null){cancelAnimationFrame(bottomFrame.current);bottomFrame.current=null;}}
 function focusMessage(){
  const id=pendingFocus.current,index=turns.findIndex(turn=>turn.id===id);
  if(index>=0&&scroll.current){pendingFocus.current=null;atEnd.current=false;void scroll.current.scrollToIndex({index,viewOffset:12,animated:false});scheduleRead();return true;}
  return false;
 }
 function scheduleRead(){if(readTimer.current)clearTimeout(readTimer.current);readTimer.current=setTimeout(()=>reader.current(),500);}
 reader.current=()=>{
  if(!current()||!active||showMemories||AppState.currentState!=='active'||viewport.current<=0)return;
  for(const [index,turn] of turns.entries()){
   if(turn.origin!=='pet')continue;
   const position=scroll.current?.getLayout(index);if(!position)continue;
   const visible=Math.min(position.y+position.height,scrollY.current+viewport.current)-Math.max(position.y,scrollY.current);
   if(position.height>0&&visible>=Math.min(position.height,viewport.current)*.6)void session.acknowledgeUtterance?.(turn.id);
  }
 };
 useEffect(()=>{
  if(!focusTurnId)return;pendingFocus.current=focusTurnId;atEnd.current=false;setShowLatest(true);let cancelled=false;
  void(async()=>{
   try{
    const data=await session.chatRead(`/me/pet/chat/${focusTurnId}/events?after=0`);
    if(!wire.events(data)||data.turn.id!==focusTurnId)throw new Error('INVALID_RESPONSE');
    if(!cancelled&&current()){lease.current?.acceptFace(data);setOlder(previous=>[...previous.filter(t=>t.id!==focusTurnId),data.turn]);requestAnimationFrame(focusMessage);}
   }catch(e){if(!cancelled&&current()){pendingFocus.current=null;atEnd.current=true;setError(e instanceof Error&&e.message==='CHAT_NOT_FOUND'?'这条消息已删除。':message(e));}}
  })();
  return()=>{cancelled=true;};
 },[focusTurnId,identity]);
 useEffect(()=>{scheduleRead();},[active,shown,showMemories]);

 const compactRight=44+(imageIntent?60:0);
 const compactTextHeight=Math.min(compactHeight-1,Math.ceil(20*fontScale));
 const explicitLines=draft.split('\n').length;
 const estimatedWrapLines=draft?Math.max(1,Math.ceil(Array.from(draft).length/Math.max(10,Math.floor((composerWidth-88)/(16*fontScale))))):1;
 const draftLines=Math.max(explicitLines,estimatedWrapLines);
 const heldLayout=sentLayout?.fontScale===fontScale&&sentLayout.width===composerWidth?sentLayout:null;
 const expandedDraft=recording||inputFocused||draftLines>1||inputHeight>lineHeight+8||images.items.length>0||!!images.error||!!heldLayout;
 const heightLimit=Math.max(Math.ceil(lineHeight+16),Math.min(Math.ceil(132*Math.max(1,fontScale)),Math.floor(window.height*.34)));
 const draftHeight=Math.min(heightLimit,Math.max(52,draftLines*lineHeight+16,inputHeight,heldLayout?.height??0));
 const streamError=[...chat.entries].reverse().find(entry=>entry.error)?.error;
 const shownReadError=streamError?message(new Error(streamError)):readError;
 const disabled=busy||recording||!!session.state.chatPending||(!activeTurn&&(images.working||!images.ready||(!draft.trim()&&!images.ids.length)||!shown?.chatEnabled));

 function deleteTurn(turn:ChatTurnView){
  if(busy||recording)return;
  Alert.alert(
   '删除对话',
   turn.imageJob?.image?'一并删除这一问一答及图片。已保存的记忆可单独管理。':turn.origin==='pet'?'删除这条宠物消息。已保存的记忆可单独管理。':'删除这一问一答。已保存的记忆可单独管理。',
   [
    {text:'取消',style:'cancel'},
    {text:'删除',style:'destructive',onPress:()=>{void action(async()=>{await session.chatWrite(`/me/pet/chat/${turn.id}/delete`,{});if(current())setOlder(previous=>previous.filter(item=>item.id!==turn.id));});}},
   ],
  );
 }

 if(showMemories)return <MemoryPage key={`${owner}:${petId}`} session={session} request={text=>{setShowMemories(false);setDraft(text);}} close={()=>{setShowMemories(false);void refresh().catch(e=>{if(current())setError(message(e));});}}/>;

 return (
  <View style={styles.screen}>
   <WashiPaper/>
   <View style={styles.header}>
    <IconButton label="返回上一页" icon="back" onPress={()=>{setMenu(null);(back??close)?.();}}/>
    <Text accessibilityRole="header" numberOfLines={1} style={styles.name}>{displayName??''}</Text>
    <IconButton label="聊天菜单" icon="more" onPress={()=>setMenu(menu==='more'?null:'more')}/>
   </View>
   <View style={styles.reading}>
    <FlashList
     key={`${owner}:${petId}`}
     ref={scroll}
     data={turns}
     keyExtractor={turn=>turn.id}
     extraData={{busy,recording,reduced,active,pending:session.state.chatPending}}
     contentContainerStyle={styles.messages}
     keyboardShouldPersistTaps="handled"
     keyboardDismissMode="on-drag"
     onLayout={event=>{viewport.current=event.nativeEvent.layout.height;if(!focusMessage()&&atEnd.current)queueBottomScroll();scheduleRead();}}
     scrollEventThrottle={60}
     maintainVisibleContentPosition={{startRenderingFromBottom:!focusTurnId}}
     onScroll={event=>{
      const n=event.nativeEvent;scrollY.current=n.contentOffset.y;viewport.current=n.layoutMeasurement.height;
      atEnd.current=n.contentOffset.y+n.layoutMeasurement.height>=n.contentSize.height-65;
      setShowLatest(!atEnd.current);scheduleRead();
     }}
     onContentSizeChange={(_,height)=>{
      const previous=contentHeight.current;contentHeight.current=height;
      if(focusMessage())return;
      if(!pendingFocus.current&&atEnd.current&&height!==previous)queueBottomScroll();
      scheduleRead();
     }}
     ListHeaderComponent={<>
     {notice}
     {!!before&&(
      <Action
       size="small"
       themeRole="secondary"
       outline
       label={readingOlder?'正在读取更早的消息…':'查看更早的消息'}
       busy={readingOlder}
       disabled={busy}
       onPress={()=>{
        void action(async()=>{
         setReadingOlder(true);
         try{
          const data=await session.chatRead('/me/pet/chat?before='+before);
          if(!wire.history(data)||data.petId!==petId)throw new Error('INVALID_RESPONSE');
          if(current()){lease.current?.acceptFace(data);setOlder(previous=>[...data.turns,...previous]);setOlderCursor(data.before);}
         }finally{if(current())setReadingOlder(false);}
        },false);
       }}
      />
     )}
     {!shown&&!turns.length&&!shownReadError&&active&&foreground&&<View style={s.loadingSection}><PetLoading size={110} accessibilityLabel="正在读取聊天记录"/></View>}
     {shown&&!shown.chatEnabled&&<Text style={styles.status}>聊天暂不可用</Text>}
     </>}
     renderItem={({item:turn,index})=>{
      const presentationKey=`${owner}:${petId}:${turn.id}:${chat.entries.find(entry=>entry.id===turn.id)?.state?.attempt??1}`;
      let textPresentation=textPresentations.get(presentationKey);
      if(!textPresentation){textPresentation={text:'',streaming:textRunning(turn)};textPresentations.set(presentationKey,textPresentation);}
      const isThought=turn.origin==='pet'&&turn.utteranceMode==='thought';
      const hasReplyContent=!!turn.reply||textRunning(turn)||turn.status==='cancelled'||turn.status==='failed';
      return (
       <View
        testID={`chat-turn-${turn.id}`}
        onLayout={()=>{focusMessage();scheduleRead();}}
        style={styles.exchange}>
        {(index===0||new Date(turn.createdAt).getTime()-new Date(turns[index-1].createdAt).getTime()>30*60*1000)&&(
         <View style={styles.timePill}><Text style={styles.time}>{timestamp(turn.createdAt)}</Text></View>
        )}
        {turn.origin!=='pet'&&(
         <Pressable accessible={false} onLongPress={()=>deleteTurn(turn)} style={styles.user}>
          <WashiSurface tone="blue" style={StyleSheet.absoluteFill}/>
          {!!turn.userText&&(
           <Text
            accessible
            accessibilityRole="text"
            accessibilityActions={[{name:'delete',label:'删除这段对话'}]}
            onAccessibilityAction={event=>{if(event.nativeEvent.actionName==='delete')deleteTurn(turn);}}
            selectable
            style={styles.userText}>
            {turn.userText}
           </Text>
          )}
          {!!turn.images?.length&&(
           <View style={styles.uploaded}>
            {turn.images.map(image=><Picture key={image.id} session={session} image={image} small onDelete={()=>deleteTurn(turn)}/>)}
           </View>
          )}
         </Pressable>
        )}
        {hasReplyContent&&(
         <Pressable
          accessible={false}
          onLongPress={()=>deleteTurn(turn)}
          style={[styles.petBubble,isThought&&styles.thoughtBubble]}>
          {isThought&&(
           <View style={styles.thoughtBadge}>
            <Text style={styles.thoughtBadgeText}>心里想</Text>
           </View>
          )}
          <ChatMessageText
           key={presentationKey}
           progress={textPresentation}
           text={turn.reply}
           streaming={textRunning(turn)}
           reducedMotion={reduced}
           onVisibleText={text=>{
            const state=chat.entries.find(entry=>entry.id===turn.id)?.state;
            if(state&&current()&&active&&foreground)session.reportChatCommit(turn.id,{...state,turn:{...state.turn,reply:text}});
           }}
           onDelete={()=>deleteTurn(turn)}
          />
          {!turn.reply&&(textRunning(turn)?<View style={{minHeight:Math.ceil(24*fontScale),justifyContent:'center'}}><PetLoading size={56} active={active} accessibilityLabel="正在思考"/></View>:turn.status==='cancelled'?<Text style={styles.status}>已停止</Text>:turn.status==='failed'?<Text style={styles.status}>回复未完成</Text>:null)}
         </Pressable>
        )}
        {turn.imageJob&&(
         <ImageTask
          session={session}
          active={active}
          job={turn.imageJob}
          busy={busy||recording||!!session.state.chatPending}
          write={path=>{void imageAction(turn.id,path);}}
          onDelete={()=>deleteTurn(turn)}
         />
        )}
        {turn.status==='failed'&&(
         <Action
          size="small"
          themeRole="secondary"
          outline
          label="重试回复"
          disabled={busy||!!activeTurn||recording}
          onPress={()=>{void action(()=>session.chatWrite(`/me/pet/chat/${turn.id}/retry`,{}));}}
         />
        )}
       </View>
      );
     }}
    />
    {showLatest&&(
     <View style={styles.latest}>
      <IconButton label="回到最新消息" icon="down" onPress={()=>{atEnd.current=true;setShowLatest(false);scroll.current?.scrollToEnd({animated:!reduced});}}/>
     </View>
    )}
   </View>
   {menu&&<Pressable accessibilityLabel="关闭菜单" onPress={()=>setMenu(null)} style={StyleSheet.absoluteFill}/>}
   <View style={styles.footer}>
    {!!(error||shownReadError)&&<Text accessibilityRole="alert" style={styles.error}>{error||shownReadError}</Text>}
    {!!speechId&&<PetLoading size={56} active={active} accessibilityLabel="正在识别语音"/>}
    {session.state.chatPending&&(
     <Action
      size="small"
      themeRole="primary"
      primary
      label="核对并重试上次操作"
      disabled={busy}
      onPress={()=>{
       void action(async()=>{
        await session.retryChatWrite();
        if(current()&&pendingSend.current){pendingSend.current=false;setDraft('');images.clear();setImageIntent(false);}
       });
      }}
     />
    )}
    {recording&&(
     <View style={styles.recording}>
      <IconButton label="取消录音" icon="close" onPress={cancelRecording}/>
      <Text style={styles.recordingTime}>{seconds}s</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="完成录音" onPress={()=>{void stopRecording();}} style={({pressed})=>[styles.recordingDone,pressed&&styles.pressed]}>
       <WashiSurface tone="blue" style={StyleSheet.absoluteFill}/>
       <Text style={styles.recordingDoneText}>完成录音</Text>
      </Pressable>
     </View>
    )}
    <View style={styles.composerHost} onLayout={event=>setComposerWidth(event.nativeEvent.layout.width)}>
     <ChatPet session={session} expression={expression} active={active}/>
     <View
      testID="chat-composer"
      onLayout={event=>{composerHeight.current=event.nativeEvent.layout.height;}}
      style={[
       styles.composer,
       expandedDraft?styles.expanded:{minHeight:compactHeight,borderRadius:compactHeight/2},
       heldLayout&&{minHeight:heldLayout.minimum},
      ]}>
      <WashiSurface style={[StyleSheet.absoluteFill,styles.composerPaper]}/>
      {!recording&&images.previews}
      <View style={expandedDraft?undefined:{height:compactHeight-1,justifyContent:'center'}}>
       <TextInput
        ref={inputRef}
        accessibilityLabel="聊天消息"
        placeholder={imageIntent?'描述想画的画面':images.items.length?'你想和它聊聊图里的什么？':'今天想聊些什么？'}
        placeholderTextColor={colors.muted}
        value={draft}
        onFocus={()=>{setSentLayout(null);setInputFocused(true);}}
        onBlur={()=>setInputFocused(false)}
        onChangeText={text=>{
         setSentLayout(null);setDraft(text);
         if(!text)setInputHeight(0);
        }}
        multiline
        maxLength={4000}
        onContentSizeChange={event=>setInputHeight(Math.max(0,event.nativeEvent.contentSize.height))}
        style={[
         styles.input,
         expandedDraft
          ?{marginLeft:16,marginRight:16,height:draftHeight,paddingTop:8,paddingBottom:8}
          :[styles.compactInput,{marginRight:compactRight,height:compactTextHeight,lineHeight:undefined,textAlignVertical:'center',paddingTop:0,paddingBottom:0}],
        ]}
        editable={!recording&&!busy&&!session.state.chatPending}
        scrollEnabled={expandedDraft}
        selectionColor={colors.green}
       />
      </View>
      <View pointerEvents="box-none" style={[styles.toolbar,{height:expandedDraft?48:compactHeight-1}]}>
       <IconButton label="添加图片" icon="plus" disabled={busy||recording} onPress={()=>setMenu(menu==='add'?null:'add')}/>
       <View pointerEvents="none" style={{flex:1}}/>
       {imageIntent&&(
        <Pressable accessibilityRole="button" accessibilityLabel="取消生图模式" onPress={()=>setImageIntent(false)} style={styles.modeTouch}>
         <View style={styles.mode}>
          <Text style={styles.modeText}>生图</Text>
          <ChatIcon name="close" color={colors.muted} size={11}/>
         </View>
        </Pressable>
       )}
       {!!shown?.speechEnabled&&expandedDraft&&(
        <IconButton
         label={speechId?'正在识别语音':recording?'正在录音':'语音输入'}
         icon="mic"
         active={recording}
         disabled={busy||recording||!!speechId}
         onPress={()=>{void startRecording();}}
        />
       )}
       <IconButton
        label={activeTurn?'停止回复':imageIntent?'发送绘图请求':'发送'}
        icon={activeTurn?'stop':'send'}
        filled
        disabled={disabled}
        onPress={()=>{void(activeTurn?action(()=>session.chatWrite(`/me/pet/chat/${activeTurn.id}/stop`,{})):send());}}
       />
      </View>
     </View>
     {menu==='add'&&(
      <Animated.View style={[styles.addMenu,styles.menuElevation,menuReveal]}>
       <View pointerEvents="none" accessible={false} style={styles.addMenuPointer}/>
       <View style={styles.menuPanel}>
        <WashiSurface style={StyleSheet.absoluteFill}/>
        <Pressable accessibilityRole="button" accessibilityLabel="选图片" disabled={images.working||images.items.length>=4} onPress={()=>{setMenu(null);void images.pick(false);}} style={styles.menuItem}>
         <ChatIcon name="photo" size={20}/>
         <Text style={styles.menuText}>照片</Text>
        </Pressable>
        <View pointerEvents="none" style={styles.menuDivider}/>
        <Pressable accessibilityRole="button" accessibilityLabel="拍照片" disabled={images.working||images.items.length>=4} onPress={()=>{setMenu(null);void images.pick(true);}} style={styles.menuItem}>
         <ChatIcon name="camera" size={20}/>
         <Text style={styles.menuText}>拍照</Text>
        </Pressable>
        {!!shown?.imageEnabled&&(
         <>
          <View pointerEvents="none" style={styles.menuDivider}/>
          <Pressable accessibilityRole="button" accessibilityLabel={imageIntent?'取消生图模式':'画一张'} onPress={()=>{setImageIntent(!imageIntent);setMenu(null);}} style={styles.menuItem}>
           <ChatIcon name="paint" size={20}/>
           <Text style={styles.menuText}>{imageIntent?'取消生图':'画一张'}</Text>
          </Pressable>
         </>
        )}
       </View>
      </Animated.View>
     )}
    </View>
   </View>
   {menu==='more'&&(
    <Animated.View style={[styles.moreMenu,styles.menuElevation,menuReveal]}>
     <View pointerEvents="none" accessible={false} style={styles.moreMenuPointer}/>
     <View style={styles.menuPanel}>
      <WashiSurface style={StyleSheet.absoluteFill}/>
      <Pressable accessibilityRole="button" accessibilityLabel="管理长期记忆" disabled={recording||busy} onPress={()=>{setMenu(null);setShowMemories(true);}} style={[styles.menuItem,styles.moreMenuItem]}>
       <Text style={[styles.menuText,styles.moreMenuText]}>它记得的事</Text>
      </Pressable>
     </View>
    </Animated.View>
   )}
  </View>
 );
}

export function MemoryPage({session,close,request}:{session:Session;close:()=>void;request?:(text:string)=>void}) {
 const[data,setData]=useState<PetMemories|null>(null),[error,setError]=useState('');
 const [editing,setEditing]=useState<string|null>(null),[draft,setDraft]=useState(''),[working,setWorking]=useState(false),[reload,setReload]=useState(0);
 const owner=session.state.account?.id,petId=session.state.snapshot?.pet.id;
 async function change(item:PetMemories['items'][number], remove:boolean){
  if(working||typeof item.revision!=='number')return;
  setWorking(true);setError('');
  try {
   await session.chatWrite('/me/pet/memories/'+item.id+'/'+(remove?'delete':'update'),{expectedRevision:item.revision,...(remove?{}:{text:draft.trim()})});
   setEditing(null);setDraft('');
  }catch(e){setError(message(e));}
  finally{setWorking(false);setReload(n=>n+1);}
 }
 function forget(item:PetMemories['items'][number]){
  Alert.alert('忘记这条记忆？','它会从保存的长期记忆中移除。',[{text:'取消',style:'cancel'},{text:'忘记',style:'destructive',onPress:()=>void change(item,true)}]);
 }
 useEffect(()=>{
  let alive=true;
  void session.chatRead('/me/pet/memories').then(result=>{
   if(!wire.memories(result))throw new Error('INVALID_RESPONSE');
   if(alive&&session.state.account?.id===owner&&session.state.snapshot?.pet.id===petId)setData(result);
  }).catch(e=>{if(alive)setError(message(e));});
  return()=>{alive=false;};
 },[session,owner,petId,reload]);

 return (
  <Page
   title="它记得的事"
   variant="compact"
   footer={<Action label={request ? "回到聊天" : "回到纪念册"} themeRole="secondary" outline onPress={close}/>}>
   {request && <Copy>想纠正或忘记一件事，告诉它就好。</Copy>}
   {!!error&&<Text accessibilityRole="alert" style={s.alertCopy}>{error}</Text>}
   {!data&&!error&&<View style={s.loadingSection}><PetLoading size={110} accessibilityLabel="正在读取记忆"/></View>}
   {data?.items.length===0&&<Copy>还没有保存重点记忆。</Copy>}
   {data?.items.map(item=>(
    <View key={item.id} style={styles.memoryItem}>
     <View style={styles.memoryText}>
      <Copy style={styles.memoryCopy}>{item.text}</Copy>
      <Copy style={styles.note}>{new Date(item.updatedAt).toLocaleDateString()} · {item.sourceEventId?'生活事件中留下':item.verification==='legacy_unverified'?'旧版记忆，待你核对':'已保存'}</Copy>
     </View>
     {item.sourceEventId && typeof item.revision==='number' ? <View style={styles.actions}>
      {editing===item.id ? <View style={{flex:1,gap:8}}>
       <TextInput accessibilityLabel="修改这段记忆" multiline maxLength={1000} value={draft} onChangeText={setDraft} style={{color:colors.ink,minHeight:56,borderWidth:1,borderColor:colors.line,padding:8}}/>
       <Action size="small" label="保存更正" primary disabled={working||!draft.trim()} onPress={()=>void change(item,false)}/>
       <Action size="small" label="取消更正" outline onPress={()=>setEditing(null)}/>
      </View> : <><Action size="small" label="更正记忆" outline disabled={working} onPress={()=>{setEditing(item.id);setDraft(item.text);}}/>
       <Action size="small" label="忘记这条记忆" themeRole="ghost" disabled={working} onPress={()=>forget(item)}/></>}
     </View> : request && <View style={styles.actions}>
      <Action
       size="small"
       themeRole="secondary"
       outline
       label="聊聊这件事"
       onPress={()=>request(item.verification==='legacy_unverified'?`请核对这条旧版记忆：${item.text}。`:`关于你记得的“${item.text}”，我想纠正一下：`)}
      />
      <Action
       size="small"
       themeRole="ghost"
       label="请它忘记"
       onPress={()=>request(`请忘记这条记忆：${item.text}`)}
      />
     </View>}
    </View>
   ))}
  </Page>
 );
}

const styles=StyleSheet.create({
 screen:{flex:1,backgroundColor:colors.paper},
 header:{height:54,paddingHorizontal:12,flexDirection:'row',alignItems:'center',justifyContent:'space-between',borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:colors.line},
 name:{flex:1,textAlign:'center',fontFamily:titleFont,fontSize:18,lineHeight:26,color:colors.ink,marginHorizontal:16},
 iconButton:{width:44,height:44,alignItems:'center',justifyContent:'center'},
 iconFace:{width:34,height:34,alignItems:'center',justifyContent:'center',borderRadius:17},
 sendFace:{backgroundColor:'#6E9877'},
 disabledFace:{backgroundColor:colors.disabled},
 pressed:{opacity:.82},
 reading:{flex:1},
 messages:{paddingHorizontal:16,paddingTop:18,paddingBottom:36},
 exchange:{gap:12,paddingBottom:18},
 timePill:{alignSelf:'center',backgroundColor:colors.slip,paddingHorizontal:10,paddingVertical:3,borderRadius:10},
 time:{fontFamily:bodyFont,fontSize:11,lineHeight:16,textAlign:'center',color:colors.muted,fontVariant:['tabular-nums']},
 user:{
  alignSelf:'flex-end',
  maxWidth:'84%',
  paddingHorizontal:15,
  paddingVertical:10,
  borderTopLeftRadius:18,
  borderTopRightRadius:6,
  borderBottomLeftRadius:18,
  borderBottomRightRadius:18,
  backgroundColor:colors.selected,
  borderWidth:1,
  borderColor:'#CFD8BC',
  overflow:'hidden',
  gap:8,
 },
 userText:{fontFamily:bodyFont,fontSize:15,lineHeight:23,color:colors.ink},
 uploaded:{flexDirection:'row',flexWrap:'wrap',gap:6},
 petBubble:{
  alignSelf:'flex-start',
  maxWidth:'88%',
  backgroundColor:colors.lift,
  borderWidth:1,
  borderColor:'#DED3C1',
  borderTopLeftRadius:6,
  borderTopRightRadius:18,
  borderBottomLeftRadius:18,
  borderBottomRightRadius:18,
  paddingHorizontal:15,
  paddingVertical:11,
  gap:6,
  shadowColor:colors.ink,
  shadowOffset:{width:0,height:1},
  shadowRadius:3,
  shadowOpacity:.05,
  elevation:1,
 },
 thoughtBubble:{
  backgroundColor:'#FAF5EB',
  borderStyle:'dashed',
  borderColor:'#C5B69E',
 },
 thoughtBadge:{
  alignSelf:'flex-start',
  backgroundColor:colors.slip,
  paddingHorizontal:8,
  paddingVertical:2,
  borderRadius:8,
  marginBottom:2,
 },
 thoughtBadgeText:{
  fontFamily:titleFont,
  fontSize:11,
  lineHeight:16,
  color:colors.muted,
 },
 status:{fontFamily:bodyFont,fontSize:13,lineHeight:20,color:colors.muted},
 latest:{position:'absolute',bottom:8,alignSelf:'center',backgroundColor:colors.lift,borderRadius:22,borderWidth:1,borderColor:colors.line,shadowColor:colors.ink,shadowOffset:{width:0,height:2},shadowRadius:5,shadowOpacity:.08,elevation:2},
 footer:{paddingHorizontal:14,paddingTop:6,paddingBottom:12,gap:8},
 error:{fontFamily:bodyFont,fontSize:12,lineHeight:18,color:colors.error,paddingHorizontal:8},
 composerHost:{marginTop:26,zIndex:2},
 composer:{minHeight:48,borderWidth:1.2,borderColor:'#B5A58E',borderRadius:24,backgroundColor:colors.lift},
 composerPaper:{borderRadius:23},
 expanded:{paddingBottom:48,borderRadius:22},
 input:{fontFamily:bodyFont,fontSize:15,lineHeight:24,color:colors.ink,textAlignVertical:'top',padding:0},
 compactInput:{marginLeft:44,marginRight:44,height:47,paddingTop:0,paddingBottom:0},
 toolbar:{position:'absolute',left:0,right:3,bottom:0,height:47,flexDirection:'row',alignItems:'center'},
 modeTouch:{minWidth:60,minHeight:44,alignItems:'center',justifyContent:'center'},
 mode:{minHeight:26,paddingHorizontal:9,alignItems:'center',justifyContent:'center',flexDirection:'row',gap:5,borderRadius:13,backgroundColor:colors.selected},
 modeText:{fontFamily:bodyFont,fontSize:12,lineHeight:18,color:colors.green},
 addMenu:{position:'absolute',left:0,bottom:'100%',marginBottom:18,minWidth:150,zIndex:5},
 moreMenu:{position:'absolute',right:10,top:48,minWidth:132,zIndex:6},
 menuElevation:{borderRadius:14,backgroundColor:colors.lift,shadowColor:colors.ink,shadowOffset:{width:0,height:3},shadowRadius:9,shadowOpacity:.08,elevation:6},
 menuPanel:{paddingVertical:2,borderRadius:14,borderWidth:1,borderColor:colors.line,backgroundColor:colors.lift,overflow:'hidden'},
 addMenuPointer:{position:'absolute',left:16,bottom:-7,width:14,height:14,backgroundColor:colors.lift,borderBottomWidth:1,borderRightWidth:1,borderColor:colors.line,transform:[{rotate:'45deg'}]},
 moreMenuPointer:{position:'absolute',right:18,top:-7,width:14,height:14,backgroundColor:colors.lift,borderTopWidth:1,borderLeftWidth:1,borderColor:colors.line,transform:[{rotate:'45deg'}]},
 menuDivider:{height:StyleSheet.hairlineWidth,marginHorizontal:10,backgroundColor:colors.line,opacity:.6},
 menuItem:{minHeight:46,paddingHorizontal:16,flexDirection:'row',alignItems:'center',gap:10},
 menuText:{fontFamily:bodyFont,fontSize:14,lineHeight:22,color:colors.ink},
 moreMenuItem:{minHeight:44,paddingHorizontal:14},
 moreMenuText:{fontSize:14,lineHeight:22},
 recording:{minHeight:46,paddingRight:7,flexDirection:'row',alignItems:'center',justifyContent:'space-between',borderRadius:23,borderWidth:1,borderColor:colors.line,backgroundColor:colors.lift},
 recordingTime:{fontFamily:bodyFont,fontSize:14,lineHeight:22,color:colors.muted,fontVariant:['tabular-nums']},
 recordingDone:{minHeight:36,minWidth:88,alignItems:'center',justifyContent:'center',paddingHorizontal:14,borderRadius:18,overflow:'hidden',backgroundColor:colors.selected},
 recordingDoneText:{fontFamily:bodyFont,fontSize:13,lineHeight:20,color:colors.ink},
 actions:{flexDirection:'row',alignItems:'center',gap:8},
 note:{fontFamily:bodyFont,fontSize:12,lineHeight:18,color:colors.muted},
 memoryItem:{backgroundColor:colors.lift,borderRadius:14,borderWidth:1,borderColor:colors.line,padding:14,gap:10,marginBottom:8},
 memoryText:{gap:4},
 memoryCopy:{fontSize:15,lineHeight:23,color:colors.ink},
});
