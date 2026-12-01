import React,{useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {AccessibilityInfo,AppState,Image,Keyboard,KeyboardAvoidingView,Platform,Pressable,StatusBar,StyleSheet,Text,View,useWindowDimensions} from 'react-native';
import {CommonActions,DefaultTheme,NavigationContainer,StackActions,useNavigationContainerRef} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {SafeAreaProvider,initialWindowMetrics,useSafeAreaInsets} from 'react-native-safe-area-context';
import {Session} from './session/Session';
import type {PlatformBridge} from './session/platform';
import {AccountPage,AuthPage,BagPage,CollectionPage,DetailPage,LogoutPage,PasswordPage,ReturnPage,SettingsPage,TripPage,type PageName,type Preferences} from './screens/Pages';
import {Action,art,colors,Copy,Icon,Page,PanelContext,s,titleFont,type IconName} from './screens/shared';
import {GlassIcon,GlassSurface} from './components/GlassSurface';
import {WashiPaper} from './components/washi/WashiSurface';
import type {MailboxSelection} from './screens/TravelMailbox';
import {GameSurface} from './game/GameSurface';
import {PetLoading,PET_LOADING_WIDTH,PET_LOADING_BACKGROUND} from './components/PetLoading';
import {type SceneEvent,type PetAnchor} from './game/engine';
import {PetBubble} from './components/PetBubble';
import {PetProfilePage} from './screens/PetProfilePage';
import {CatLifePage} from './screens/CatLifePage';
import {ChatPage,MemoryPage} from './screens/ChatPage';
import {BirthPage} from './screens/BirthPage';
import {LifeEventsPage} from './screens/LifeEventsPage';
import {ChatArchive,LifetimePage,stageNames} from './screens/LifetimePage';
import {PetVitals} from './components/PetVitals';
import {EnvironmentPage,CompanionRecords} from './screens/CompanionPages';

const messages:Record<string,string>={
 NETWORK:'暂时无法连接，请检查网络后重试。',
 CREDENTIAL_STORAGE:'无法读取或保存登录信息，请重试。',
 INVALID_EMAIL:'请填写有效的邮箱地址。',
 INVALID_USERNAME:'称呼需要填写1–32个字符。',
 INVALID_PASSWORD:'密码需要9–128个字符。',
 EMAIL_TAKEN:'这个邮箱已注册，请直接登录。',
 STORAGE:'无法读写本地待确认记录，写操作已停止。',
 INVALID_RESPONSE:'服务返回了无法识别的数据，请重试。',
 INVALID_CREDENTIALS:'邮箱或密码不正确。',
 USERNAME_TAKEN:'用户名已被使用。',
 UNAUTHENTICATED:'登录已失效，请重新登录。',
 INVALID_INPUT:'请检查填写内容，密码至少9个字符。',
 INSUFFICIENT_INVENTORY:'物品数量不足，已重新读取背包。',
 REVISION_CONFLICT:'存档已更新，请重新选择行囊。',
 ACTIVE_TRIP_EXISTS:'已有旅行，请先领取归来物品。',
 TRIP_NOT_READY:'小猫还在旅途中。',
 RATE_LIMITED:'操作较频繁，请稍后重试。',
 PET_BUSY:'正在保存，请稍候。',
 PET_PENDING:'上一条照顾或画像操作尚待确认，请先核对。',
 BOWL_FULL:'碗已经满了，等它吃一点再添。',
 FACILITY_BUSY:'它正在使用猫砂盆，出来后再清理。',
};

const screens=['home','bag','collection','detail','chat','cat-life','pet-profile','trip','return','settings','account','password','logout','create','memories','environment','journal','lifetime','events','event-detail'] as const;
type ScreenName=typeof screens[number];
type Routes=Record<ScreenName,undefined>;
const Stack=createNativeStackNavigator<Routes>();
const theme={...DefaultTheme,colors:{...DefaultTheme.colors,background:'transparent',card:colors.paper,text:colors.ink,primary:colors.accent,border:colors.line}};
const dockHeight=(scale:number)=>Math.max(56,36+18*scale);
const dockBottom=(inset:number)=>Math.max(inset,8)+4;
const dockItems = [
 {page:'chat',label:'聊天',icon:'chat'},
 {page:'cat-life',label:'照料',icon:'care'},
 {page:'collection',label:'相册',icon:'collection'},
 {page:'bag',label:'行囊',icon:'bag'},
] as const;
const isDockTab=(page:PageName)=>page==='cat-life'||page==='collection'||page==='bag';
const hasDock=(page:ScreenName)=>page==='home'||page==='detail'||isDockTab(page);
const isSheetScreen=(page:ScreenName)=>['bag','cat-life','trip','return','environment','pet-profile','settings','account','password','logout','journal'].includes(page);

export function AppShell(props:{session:Session;platform:PlatformBridge}) {
 // SafeAreaProvider normally omits its children until its first native layout event.
 const {width,height}=useWindowDimensions();
 const metrics=initialWindowMetrics??{frame:{x:0,y:0,width,height},insets:{top:0,right:0,bottom:0,left:0}};
 return <SafeAreaProvider initialMetrics={metrics}><Home {...props}/></SafeAreaProvider>;
}

function StatusLink({label,icon,onPress}:{label:string;icon:IconName;onPress:()=>void}){
 return (
  <Pressable
   accessibilityRole="button"
   accessibilityLabel={label}
   onPress={onPress}
   style={({pressed})=>[styles.statusLink,pressed&&styles.statusLinkPressed]}>
   <View style={styles.statusLinkIcon}>
    <Icon name={icon} color={colors.green} size={17}/>
   </View>
   <Text numberOfLines={1} style={styles.statusLinkText}>{label}</Text>
   <Icon name="arrow" color={colors.muted} size={13}/>
  </Pressable>
 );
}

function ScreenFrame({children,notice,back,withDock=false,sheet=false,whitePaper=false,keyboardVisible=false,reduced=false,onLayout}:{children:ReactNode;notice:ReactNode;back?:()=>void;withDock?:boolean;sheet?:boolean;whitePaper?:boolean;keyboardVisible?:boolean;reduced?:boolean;onLayout?:()=>void}) {
 const insets=useSafeAreaInsets(),window=useWindowDimensions();
 const bottom=keyboardVisible?8:withDock?dockBottom(insets.bottom)+dockHeight(window.fontScale)+12:Math.max(insets.bottom,12);
 return (
  <KeyboardAvoidingView onLayout={onLayout} style={[styles.screen,!sheet&&{backgroundColor:whitePaper?'#fff':colors.paper}]} behavior={Platform.OS==='ios'?'padding':'height'}>
   {!sheet&&!whitePaper&&<WashiPaper/>}
   <View style={[styles.screen,{paddingTop:insets.top,paddingBottom:bottom}]}>
    {sheet&&back&&(
     <Pressable
      accessibilityRole="button"
      accessibilityLabel="收起抽屉"
      onPress={back}
      style={styles.sheetBackdrop}
     />
    )}
    <PanelContext.Provider value={{notice,back,fullScreen:true,sheet,maxHeight:sheet?Math.round(window.height*0.68):window.height,reduced}}>
     {children}
    </PanelContext.Provider>
   </View>
  </KeyboardAvoidingView>
 );
}

function Home({session,platform}:{session:Session;platform:PlatformBridge}) {
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const insets=useSafeAreaInsets(),window=useWindowDimensions(),navigation=useNavigationContainerRef<Routes>();
 const[page,setPage]=useState<ScreenName>('home');
 const room='interior';
 const [eventId,setEventId]=useState<string>();
 const deceased=!!state.lifetime?.diedAt;
 const [vitalsHeight,setVitalsHeight]=useState(90);
 const[petAnchor,setPetAnchor]=useState<PetAnchor|null>(null),[chatFocus,setChatFocus]=useState<string|undefined>();
 const[draft,setDraft]=useState<string[]>([]),[selected,setSelected]=useState<MailboxSelection|null>(null);
 const[prefs,setPrefs]=useState<Preferences>({automatic:true,reduced:false,labels:true});
 const[systemReduced,setSystemReduced]=useState(false),[focused,setFocused]=useState(AppState.currentState==='active');
 const[localError,setLocalError]=useState(''),[preferencesBusy,setPreferencesBusy]=useState(true),[keyboardVisible,setKeyboardVisible]=useState(false);
 const preferencesLocked=useRef(true);

 const open=useCallback((next:PageName,focusTurnId?:string)=>{
  Keyboard.dismiss();
  if(next==='chat')setChatFocus(focusTurnId);
  if(!navigation.isReady())return;
  if(next==='door'){navigation.dispatch(StackActions.popTo('home'));return;}
  if(next==='auth')return;
  const current=navigation.getRootState();
  if(!current)return;
  if(next==='home'){navigation.dispatch(StackActions.popTo('home'));return;}
  if(isDockTab(next)){
   if(navigation.getCurrentRoute()?.name===next)return;
   const existing=current.routes.find(route=>route.name===next);
   navigation.resetRoot({index:1,routes:[{key:current.routes[0].key,name:'home'},{key:existing?.key,name:next}]});
   return;
  }
  if(current.routes.some(route=>route.name===next))navigation.dispatch(StackActions.popTo(next));
  else navigation.dispatch(CommonActions.navigate(next));
 },[navigation]);

 const back=useCallback(()=>{Keyboard.dismiss();if(navigation.canGoBack())navigation.goBack();},[navigation]);
 const onEvent=useCallback((event:SceneEvent)=>{
  if(event.type==='pet_anchor'){if(event.surface===room)setPetAnchor(event);return;}
  if(event.type==='life_request'&&event.surface===room&&event.event==='observe')void session.refreshCompanion();
 },[session,room]);

 useEffect(()=>{void session.restore();},[session]);
 useEffect(()=>{setPetAnchor(null);},[state.account?.id,state.snapshot?.pet.id]);
 useEffect(()=>{
  if(deceased||!focused||page!=='home'||!state.snapshot||!state.account)return;
  void session.refreshUtterance();const timer=setInterval(()=>{void session.refreshUtterance();},5000);
  return()=>clearInterval(timer);
 },[session,focused,deceased,page,room,state.account?.id,state.snapshot?.pet.id]);
 useEffect(()=>{
  if(deceased||!focused||!state.snapshot)return;
  void session.refreshCompanion();
 },[session,focused,deceased,room,state.snapshot?.pet.id,state.snapshot?.pet.status]);

 useEffect(()=>{
  if(focused&&state.account&&state.snapshot)return session.watchLifeEvents?.();
 },[session,focused,state.account?.id,state.snapshot?.pet.id]);
 useEffect(()=>{
  if(!focused||!state.account||!state.snapshot||!session.refreshPetWorld)return;
  void session.refreshPetWorld();
  const timer=setInterval(()=>{void session.refreshPetWorld();},page==='events'||page==='event-detail'?5000:30000);
  return()=>clearInterval(timer);
 },[session,focused,page,state.account?.id,state.snapshot?.pet.id]);
 useEffect(()=>{
  if(!focused||!state.birth||state.snapshot||state.birth.status==='empty'||state.birth.status==='failed')return;
  const timer=setInterval(()=>{void session.refresh();},3500);
  return()=>clearInterval(timer);
 },[session,focused,state.birth?.status,!!state.snapshot]);
 useEffect(()=>{
  if(deceased&&navigation.isReady())navigation.dispatch(StackActions.popTo('home'));
 },[deceased,navigation]);
 const timezoneSeen=useRef('');
 useEffect(()=>{
  if(deceased||!focused||!state.companion||!state.account)return;
  const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone,key=`${state.account.id}:${timezone}`;
  const proposeTimezone=timezoneSeen.current!==key;timezoneSeen.current=key;
  const owner=state.account.id;
  void (async()=>{
   await session.environmentWrite();if(session.state.account?.id!==owner)return;
   if(session.state.companion?.environment.consent==='granted'&&platform.cityPermission&&await platform.cityPermission()==='denied'){
    if(session.state.account?.id!==owner)return;
    await session.environmentWrite('revoke');
   }
   if(session.state.account?.id!==owner)return;
   if(proposeTimezone&&session.state.companion?.environment.timezone!==timezone)await session.environmentWrite({expectedRevision:session.state.companion?.environment.revision??0,timezone});
  })().catch(()=>{});
 },[session,platform,focused,state.account?.id,!!state.companion]);

 useEffect(()=>{setDraft([]);setSelected(null);setPage('home');},[state.account?.id]);
 useEffect(()=>{
  let alive=true;
  void platform.read('preferences-v1').then(raw=>{
   if(!alive||!raw)return;const value=JSON.parse(raw);
   if(typeof value.automatic==='boolean'&&typeof value.reduced==='boolean')setPrefs({automatic:value.automatic,reduced:value.reduced,labels:typeof value.labels==='boolean'?value.labels:true});
  }).catch(()=>{if(alive)setLocalError('无法读取小屋设置。');}).finally(()=>{if(alive){preferencesLocked.current=false;setPreferencesBusy(false);}});
  void AccessibilityInfo.isReduceMotionEnabled().then(value=>{if(alive)setSystemReduced(value);});
  const sub=AccessibilityInfo.addEventListener('reduceMotionChanged',setSystemReduced);
  return()=>{alive=false;sub.remove();};
 },[platform]);
 useEffect(()=>{const sub=AppState.addEventListener('change',next=>{if(next!=='inactive')setFocused(next==='active');if(next==='active')void session.refresh();});return()=>sub.remove();},[session]);
 useEffect(()=>{
  if(!state.account||!focused)return;
  const id=setInterval(()=>{if(!session.state.busy)void session.refresh();},state.snapshot?.activeTrip?5000:30000);
  return()=>clearInterval(id);
 },[session,state.account,!!state.snapshot?.activeTrip,focused]);
 useEffect(()=>{
  const show=Keyboard.addListener(Platform.OS==='ios'?'keyboardWillShow':'keyboardDidShow',()=>setKeyboardVisible(true));
  const hide=Keyboard.addListener(Platform.OS==='ios'?'keyboardWillHide':'keyboardDidHide',()=>setKeyboardVisible(false));
  return()=>{show.remove();hide.remove();};
 },[]);

 async function preferences(next:Preferences){
  if(preferencesLocked.current)return;preferencesLocked.current=true;setPreferencesBusy(true);
  try{await platform.write('preferences-v1',JSON.stringify(next));setPrefs(next);setLocalError('');}
  catch{setLocalError('设置没有保存，请重试。');}
  finally{preferencesLocked.current=false;setPreferencesBusy(false);}
 }
 async function retry(){
  const owner=state.account?.id,operation=state.pending!=='invalid'?state.pending?.operation:undefined;
  await session.retryPending();if(session.state.account?.id!==owner||session.state.pending)return;
  if(operation==='claim'&&session.state.rewards.length)open('return');
  else if(operation==='start'&&session.state.snapshot?.activeTrip){setDraft([]);open('trip');}
 }

 const loggedIn=!!state.account,playable=loggedIn&&!!state.snapshot&&!state.restoring&&!state.restorePending;
 const roomOwner=useMemo(()=>({}),[playable,state.account?.id,state.snapshot?.pet.id,platform.resourcePath]);
 const [presentedRoom,setPresentedRoom]=useState<object|null>(null);
 const currentRoom=useRef(roomOwner);currentRoom.current=roomOwner;
 const onRoomSettled=useCallback(()=>{if(currentRoom.current===roomOwner)setPresentedRoom(roomOwner);},[roomOwner]);
 const trip=state.snapshot?.activeTrip,ready=trip?.status==='READY_TO_CLAIM';
 const networkMessage=state.error==='NETWORK'&&(state.pending&&state.pending!=='invalid'||state.petPending||state.chatPending)?'暂时无法连接，未确认操作已保留。':undefined;
 const error=localError||(state.petError?(messages[state.petError]??'照顾操作尚未确认，请核对后重试。'):'')||(state.error?(networkMessage??messages[state.error]??'服务暂时不可用，请重试。'):'');
 const notice=(
  <>
   {state.petPending&&<View style={s.alert}><Copy>有一条照顾或画像操作还没确认，内容已经留好。</Copy><Action size="small" themeRole="primary" primary label="核对宠物操作" disabled={state.petBusy||!state.online} onPress={()=>{void session.retryPetCommand().catch(()=>{});}}/></View>}
   {!!error&&<View style={s.alert}><Text accessibilityRole="alert" style={s.alertCopy}>{error}</Text></View>}
   {loggedIn&&!state.online&&<View style={s.alert}><Copy>暂时离线，回忆仍在这里。</Copy><Action size="small" themeRole="secondary" outline label="重新连接" disabled={state.busy} onPress={()=>{void session.refresh(true);}}/></View>}
   {state.pending&&<View style={s.alert}><Copy>{state.pending==='invalid'?'待确认记录损坏，请保留文件以便检查。':'有一个操作尚待确认，核对后再继续。'}</Copy>{state.pending!=='invalid'&&<Action size="small" themeRole="primary" primary label="核对并重试" disabled={state.busy||!state.online} onPress={()=>{void retry();}}/>}</View>}
  </>
 );
 const props={session,state,open};
 const showLifetime=()=> <LifetimePage session={session} events={()=>open('events')} chat={()=>open('chat')} photos={()=>open('collection')} memories={()=>open('memories')}/>;
 const openEvent=(id:string)=>{setEventId(id);open('event-detail');};
 const unfinished=(state.eventCards??[]).filter(card=>card.status==='open'||card.status==='responding');
 const personalExpected=state.lifetime?.origin==='birth'||(!state.lifetime&&state.snapshot?.pet.speciesId==='custom_pet');
 const needsPersonalArt=personalExpected&&!state.appearancePaths?.length;


 function content(name:ScreenName):ReactNode {
  if(deceased&&name==='chat')return <ChatArchive session={session}/>;
  if(deceased&&name==='memories')return <MemoryPage session={session} close={back}/>;
  if(deceased&&!['collection','detail','events','event-detail','settings','account','logout','password'].includes(name))return showLifetime();
  switch(name){
   case 'lifetime':return showLifetime();
   case 'events':case 'event-detail':return <LifeEventsPage session={session} initialId={name==='event-detail'?eventId:undefined} onSelect={openEvent} historyOnly={deceased}/>;
   case 'chat':case 'create':case 'memories':return <ChatPage session={session} platform={platform} surface="interior" active={page===name} focusTurnId={name==='chat'?chatFocus:undefined} initialMode={name==='create'?'create':name==='memories'?'memories':'chat'}/>;
   case 'environment':return <EnvironmentPage session={session} platform={platform} close={back}/>;
   case 'journal':return <CompanionRecords session={session} close={()=>open('home')} chat={()=>open('chat')}/>;
   case 'pet-profile':return <PetProfilePage profile={state.profile??state.life?.profile} close={back} closeLabel="返回照料" onChat={()=>open('chat')}/>;
   case 'bag':return <BagPage {...props} draft={draft} onDraftChange={setDraft}/>;
   case 'trip':return <TripPage {...props}/>;
   case 'return':return <ReturnPage {...props}/>;
   case 'collection':return <CollectionPage {...props} onSelect={selection=>{setSelected(selection);open('detail');}}/>;
   case 'detail':return <DetailPage session={session} selection={selected}/>;
   case 'settings':return <SettingsPage {...props} preferences={prefs} preferencesBusy={preferencesBusy} onPreferences={next=>{void preferences(next);}}/>;
   case 'cat-life':return (
    <CatLifePage
     life={state.life}
     health={state.lifetime?.health} fullness={state.lifetime?.fullness} savedPortions={state.lifetime?.portions} onStock={()=>open('lifetime')}
     nickname={state.profile?.nickname}
     close={()=>open('home')}
     busy={!!state.petBusy||!!state.petPending||!state.online||state.snapshot?.pet.status!=='AT_HOME'}
     overview={
      <View style={styles.overview}>
       <View style={styles.statusRow}>
        <Text style={styles.statusName}>{state.profile?.nickname??state.snapshot?.pet.nickname}</Text>
        <View style={styles.statusLocationPill}>
         <Text style={styles.statusLocation}>{trip?(ready?'已归来 · 礼物待领取':'旅行中'):'在小屋'}</Text>
        </View>
       </View>
       <View style={styles.statusLinksGrid}>
        {state.lifetime&&<StatusLink label={'成长与备粮 · 第 '+state.lifetime.month+' 个月'} icon="leaf" onPress={()=>open('lifetime')}/>}
        <StatusLink label="认识这位小伙伴" icon="cat" onPress={()=>open('pet-profile')}/>
        <StatusLink label="最近的小事与新表达" icon="book" onPress={()=>open('journal')}/>
        <StatusLink label={ready?'领取归来礼物':trip?'查看旅途':'准备下一段旅途'} icon={ready?'mail':'leaf'} onPress={()=>open('trip')}/>
       </View>
      </View>
     }
     onChat={()=>open('chat')}
     onCare={(operation,source)=>{void session.care(operation,source).catch(()=>{});}}
     onInvite={invitedActivity=>{void session.advanceLife({surface:'interior',event:'invite',intentId:null,target:'sunny',invitedActivity,automatic:prefs.automatic});}}
     onCushion={target=>{void session.advanceLife({surface:'interior',event:'move_cushion',intentId:null,target,automatic:prefs.automatic});}}
    />
   );
   case 'account':return <AccountPage {...props}/>;
   case 'password':return <PasswordPage {...props}/>;
   case 'logout':return <LogoutPage {...props}/>;
   default:return null;
  }
 }

 // A pending first initialization is automatically reconciled by Session.refresh(true).
 const waitingForSave=loggedIn&&!state.snapshot&&!state.birth&&state.online&&!error&&!state.petPending&&(!state.pending||(state.pending!=='invalid'&&state.pending.operation==='initialize'));
 const animateLoading=focused&&!preferencesBusy&&!prefs.reduced&&!systemReduced;
 const warning=!!(error||state.pending||state.petPending||loggedIn&&!state.online);
 const startupLoading=state.restoring||!state.restorePending&&(waitingForSave||playable&&!deceased&&!needsPersonalArt&&page==='home'&&!warning&&presentedRoom!==roomOwner);
 const loadingNow=useRef(startupLoading);loadingNow.current=startupLoading;
 const launchReleased=useRef(false);
 const completeLaunch=useCallback((fromLoader:boolean)=>{
   if(launchReleased.current||!platform.completeLaunch||fromLoader!==loadingNow.current)return;
   platform.completeLaunch();launchReleased.current=true;
 },[platform]);
 const onLoaderReady=useCallback(()=>completeLaunch(true),[completeLaunch]);
 const onContentLayout=useCallback(()=>completeLaunch(false),[completeLaunch]);
 let gate:ReactNode;
 if(state.restorePending)gate=<Page title="连接后就能回家" footer={<><Action label="重新连接" themeRole="primary" primary onPress={()=>{void session.restore();}}/><Action label="重新登录" themeRole="secondary" outline onPress={()=>{void session.logout();}}/></>}><Copy>已保存的账号可以重新连接。</Copy></Page>;
 else if(!loggedIn)gate=<AuthPage {...props}/>;
 else if(!state.snapshot&&state.birth)gate=<BirthPage key={state.account!.id} session={session} platform={platform}/>;
 else if(!state.snapshot)gate=<Page title="暂时无法读取存档"><Action label="重新读取存档" themeRole="primary" primary disabled={state.busy} onPress={()=>{void session.refresh(true);}}/></Page>;

 const bottom=dockBottom(insets.bottom),height=dockHeight(window.fontScale);
 return (
  <View style={styles.root}>
   <StatusBar barStyle="dark-content" backgroundColor="transparent" translucent/>
   {playable&&!deceased&&!needsPersonalArt&&(
    <View collapsable={false} style={StyleSheet.absoluteFill} pointerEvents={page==='home'?'auto':'none'} accessibilityElementsHidden={page!=='home'} importantForAccessibility={page==='home'?'auto':'no-hide-descendants'}>
     <GameSurface
      key={JSON.stringify([state.account!.id,state.snapshot!.pet.id,platform.resourcePath])}
      resourcePath={platform.resourcePath}
      surface={room}
      active={focused&&page==='home'}
      available={state.snapshot!.pet.status==='AT_HOME'}
      automatic={prefs.automatic}
      reduced={prefs.reduced||systemReduced}
      life={state.life}
      companion={state.companion}
      appearance={state.appearance} appearancePaths={state.appearancePaths} poster={state.appearance?session.personalArtSource(state.appearance.posterPath):undefined}
      contentPaths={state.contentPaths}
      onContent={ok=>{void session.renderReceipt(ok?'render_started':'render_failed');}}
      onEvent={onEvent}
      onStartupSettled={onRoomSettled}
     />
    </View>
   )}
   {playable&&!deceased&&needsPersonalArt&&<View style={StyleSheet.absoluteFill} pointerEvents="none"><Image source={art.room} style={styles.roomFallback} resizeMode="cover" accessible={false}/>
    {state.appearance&&state.snapshot?.pet.status==='AT_HOME'&&<Image accessibilityLabel={state.snapshot.pet.nickname} source={session.personalArtSource(state.appearance.posterPath)} resizeMode="contain" style={styles.petFallback}/>}</View>}
   {!startupLoading&&(playable?(
    <>
     <View onLayout={platform.completeLaunch?onContentLayout:undefined} style={StyleSheet.absoluteFill} pointerEvents={page==='home'&&!deceased?'none':'auto'}>
      <NavigationContainer key={state.account!.id} ref={navigation} theme={theme} onReady={()=>setPage(navigation.getCurrentRoute()?.name??'home')} onStateChange={()=>setPage(navigation.getCurrentRoute()?.name??'home')}>
       <Stack.Navigator initialRouteName="home" screenOptions={{headerShown:false,gestureEnabled:true,animation:prefs.reduced||systemReduced?'none':'slide_from_bottom',contentStyle:{backgroundColor:'transparent'}}}>
        {screens.map(name=>(
         <Stack.Screen key={name} name={name} options={{contentStyle:{backgroundColor:name==='home'||isSheetScreen(name)?'transparent':colors.paper}}}>
          {()=>name==='home'&&deceased?(<ScreenFrame notice={notice} keyboardVisible={keyboardVisible}>{showLifetime()}</ScreenFrame>):name==='home'?(
           <View pointerEvents="none" style={StyleSheet.absoluteFill}/>
          ):(
           <ScreenFrame
            notice={notice}
            back={back}
            withDock={hasDock(name)&&!deceased&&(!state.lifetime||!isSheetScreen(name))}
            sheet={isSheetScreen(name)}
            keyboardVisible={keyboardVisible}
            reduced={prefs.reduced||systemReduced}>
            {content(name)}
           </ScreenFrame>
          )}
         </Stack.Screen>
        ))}
       </Stack.Navigator>
      </NavigationContainer>
     </View>
     {page==='home'&&!deceased&&(
      <View pointerEvents="none" onLayout={e=>setVitalsHeight(e.nativeEvent.layout.height)} style={[styles.vitals,{top:insets.top+12}]}>
       <PetVitals compact life={state.life} health={state.lifetime?.health} fullness={state.lifetime?.fullness}/>
      </View>
     )}
     {page==='home'&&!deceased&&state.lifetime&&(
       <Pressable accessibilityRole="button" accessibilityLabel={'成长手记，第 '+state.lifetime.month+' 个月，'+stageNames[state.lifetime.stage]} onPress={()=>open('lifetime')} style={[styles.ageTag,{top:insets.top+(window.width-Math.min(window.width-96,116+58*window.fontScale)<155?vitalsHeight+22:10)}]}>
        <Icon name="leaf" size={16} color={colors.green}/><Text style={styles.ageText}>{stageNames[state.lifetime.stage]} · 第 {state.lifetime.month} 个月</Text>
       </Pressable>
     )}
     {page==='home'&&!deceased&&state.lifetime&&(
       <Pressable accessibilityRole="button" accessibilityLabel={'生活事件，'+unfinished.length+' 件进行中'} onPress={()=>open('events')} style={[styles.eventsNote,{bottom:bottom+height+(warning||state.contentLoading||state.contentError?62:12)}]}>
        <Icon name="mail" size={22} color={colors.green}/><View style={styles.eventCaption}><Text style={styles.ageText} numberOfLines={2}>{unfinished[0]?.subject ?? '生活手记'}</Text>
        {!!unfinished.length&&<Text style={styles.eventCount}>{unfinished.length} 件进行中</Text>}</View><Icon name="arrow" size={14}/>
       </Pressable>
     )}
     {page==='home'&&!deceased&&focused&&state.snapshot?.pet.status==='AT_HOME'&&petAnchor?.visible&&petAnchor.surface===room&&state.utteranceState?.petId===state.snapshot.pet.id&&state.utteranceState.utterance&&(
      <PetBubble
       reduced={prefs.reduced||systemReduced}
       utterance={state.utteranceState.utterance}
       anchor={petAnchor}
       top={insets.top+188}
       bottom={bottom+height+24}
       onOpen={()=>{const id=state.utteranceState!.utterance!.id;void session.acknowledgeUtterance(id);open('chat',id);}}
       onClose={()=>{void session.acknowledgeUtterance(state.utteranceState!.utterance!.id);}}
      />
     )}
     {page==='home'&&!deceased&&!warning&&(state.contentLoading||state.contentError)&&(
      <View pointerEvents="none" style={[styles.contentNotice,state.contentError&&styles.contentError,{bottom:bottom+height+12}]}>
       {state.contentError?<Text style={styles.noticeText}>新动作画面暂未更新，仍在这里陪你</Text>:<PetLoading size={56} active={animateLoading}/>}
      </View>
     )}
     {page==='home'&&!deceased&&(
      <View pointerEvents="box-none" style={[styles.utilities,{top:insets.top+vitalsHeight+20}]}>
       <GlassSurface style={styles.round}>
        <Pressable accessibilityRole="button" accessibilityLabel="设置" onPress={()=>open('settings')}
         style={({pressed})=>[styles.roundPress,pressed&&styles.pressed]}>
         <GlassIcon name="settings"/>
        </Pressable>
       </GlassSurface>
      </View>
     )}
     {hasDock(page)&&(!state.lifetime||!isSheetScreen(page))&&!deceased&&(
      <GlassSurface style={[styles.dock,{bottom,width:Math.min(window.width-24,68*dockItems.length),height,borderRadius:height/2}]}>
       <View style={styles.dockRow}>
        {dockItems.map(item=>{
         const active=page===item.page||(item.page==='collection'&&page==='detail');
         const giftReady=item.page==='cat-life'&&ready;
         return (
          <Pressable
           key={item.page}
           accessibilityRole={item.page==='chat'?'button':'tab'}
           accessibilityLabel={item.label}
           accessibilityHint={giftReady?'有归来礼物待领取':undefined}
           accessibilityState={item.page==='chat'?undefined:{selected:active}}
           onPress={()=>open(item.page)}
           style={({pressed})=>[styles.dockItem,pressed&&styles.pressed]}>
           <GlassIcon name={item.icon} size={23} selected={active}/>
           {active&&<View accessible={false} style={styles.activeMark}/>}
           {giftReady&&<View accessible={false} style={styles.dot}/>}
          </Pressable>
         );
        })}
       </View>
      </GlassSurface>
     )}
     {page==='home'&&!deceased&&warning&&(
      <Pressable accessibilityRole="button" accessibilityLabel="查看连接与待确认状态" onPress={()=>open('settings')} style={[styles.noticePill,{bottom:bottom+height+12}]}>
       <Icon name="refresh" size={16}/>
       <Text style={styles.noticeText}>{state.pending||state.petPending?'有一个操作待确认':!state.online?'暂时离线 · 轻点查看':'轻点查看提示'}</Text>
      </Pressable>
     )}
    </>
   ):(
    <ScreenFrame whitePaper={!loggedIn&&!state.restorePending} onLayout={platform.completeLaunch?onContentLayout:undefined} notice={notice} keyboardVisible={keyboardVisible} reduced={prefs.reduced||systemReduced}>{gate}</ScreenFrame>
   ))}
   {startupLoading&&<View testID="startup-loading" style={styles.startup}><PetLoading size={PET_LOADING_WIDTH} active={animateLoading} onReady={platform.completeLaunch?onLoaderReady:undefined}/></View>}
  </View>
 );
}

const styles=StyleSheet.create({
 root:{flex:1,backgroundColor:PET_LOADING_BACKGROUND},
 startup:{...StyleSheet.absoluteFillObject,backgroundColor:PET_LOADING_BACKGROUND,alignItems:'center',justifyContent:'center'},
 screen:{flex:1,backgroundColor:'transparent'},
 sheetBackdrop:{height:'26%',minHeight:140,backgroundColor:'rgba(75, 48, 31, 0.14)'},
 vitals:{position:'absolute',right:16},
 ageTag:{position:'absolute',left:12,alignItems:'center',flexDirection:'row',maxWidth:'44%',gap:5,backgroundColor:colors.paper,paddingHorizontal:9,minHeight:44,borderRadius:16},
 ageText:{fontFamily:titleFont,fontSize:15,lineHeight:22,flexShrink:1,color:colors.ink},eventsNote:{position:'absolute',alignSelf:'center',maxWidth:'88%',flexDirection:'row',alignItems:'center',gap:10,minHeight:48,paddingHorizontal:14,paddingVertical:7,borderRadius:15,backgroundColor:colors.paper,borderColor:colors.line,borderWidth:1},
 eventCaption:{flexShrink:1},eventCount:{color:colors.muted,fontSize:12,lineHeight:17},
 roomFallback:{width:'100%',height:'100%'},petFallback:{position:'absolute',left:'38%',top:'53%',width:'24%',height:'18%'},
 contentNotice:{position:'absolute',alignSelf:'center'},
 contentError:{backgroundColor:colors.paper,padding:12,borderRadius:12},
 utilities:{position:'absolute',right:16,gap:10},
 round:{width:48,height:48,borderRadius:24},
 roundPress:{flex:1,alignItems:'center',justifyContent:'center',borderRadius:24},
 dock:{position:'absolute',alignSelf:'center'},
 dockRow:{flex:1,flexDirection:'row',padding:4,gap:2},
 dockItem:{flex:1,minHeight:48,borderRadius:32,justifyContent:'center',alignItems:'center',paddingVertical:3},
 activeMark:{position:'absolute',bottom:4,height:3,width:18,borderRadius:2,backgroundColor:colors.green},
 pressed:{opacity:.76},
 dot:{position:'absolute',top:7,right:7,width:7,height:7,borderRadius:4,backgroundColor:colors.green},
 overview:{
  backgroundColor:colors.lift,
  borderRadius:18,
  borderWidth:1,
  borderColor:colors.line,
  padding:14,
  gap:10,
 },
 statusRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'},
 statusName:{fontFamily:titleFont,fontSize:20,lineHeight:28,color:colors.ink},
 statusLocationPill:{backgroundColor:colors.selected,paddingHorizontal:10,paddingVertical:4,borderRadius:12},
 statusLocation:{fontFamily:titleFont,fontSize:13,lineHeight:18,color:colors.green},
 statusLinksGrid:{gap:8},
 statusLink:{
  flexDirection:'row',
  alignItems:'center',
  gap:10,
  minHeight:42,
  paddingHorizontal:12,
  paddingVertical:8,
  borderRadius:12,
  backgroundColor:colors.slip,
  borderWidth:1,
  borderColor:colors.line,
 },
 statusLinkPressed:{backgroundColor:colors.selected,transform:[{scale:0.985}]},
 statusLinkIcon:{
  width:28,
  height:28,
  borderRadius:14,
  backgroundColor:colors.lift,
  alignItems:'center',
  justifyContent:'center',
 },
 statusLinkText:{flex:1,fontFamily:titleFont,fontSize:14,lineHeight:20,color:colors.ink},
 noticePill:{position:'absolute',alignSelf:'center',flexDirection:'row',alignItems:'center',gap:6,backgroundColor:`${colors.paper}f5`,paddingHorizontal:14,minHeight:44,borderRadius:22},
 noticeText:{fontSize:12,color:colors.ink},
});
