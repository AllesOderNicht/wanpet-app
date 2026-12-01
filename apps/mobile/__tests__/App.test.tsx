import React from 'react';
import {AppState,KeyboardAvoidingView,Platform,SafeAreaView,StyleSheet,Switch,Text,TextInput,View} from 'react-native';
import Renderer,{act} from 'react-test-renderer';
import {AppShell} from '../src/AppShell';
import {PetLoading} from '../src/components/PetLoading';
import type {Session,SessionState} from '../src/session/Session';
import {ChatStreamRegistry} from '../src/session/chat-stream';
import type {PlatformBridge} from '../src/session/platform';
import type {CatLifeView,PetProfileView,EnvironmentView} from '../../../packages/contracts/src/index';
let mockRoomReady=true;
jest.mock('../src/game/GameSurface',()=>({GameSurface:(props:any)=>{
 const react=require('react');
 react.useEffect(()=>{if(mockRoomReady)props.onStartupSettled();},[props.onStartupSettled]);
 return react.createElement('GameSurface',props);
}}));
jest.mock('../src/game/engine',()=>({sendScene:jest.fn(async()=>true)}));
const state:SessionState={restoring:false,restorePending:false,account:{id:'a',email:'cat@example.test',username:'cat'},snapshot:{player:{id:'p',accountId:'a',username:'cat'},pet:{id:'c',speciesId:'cat',nickname:'小猫',status:'AT_HOME'},inventory:[],collection:[],revision:1,configVersion:'v1',serverNow:'2026-10-20T00:00:00Z',activeTrip:null},online:true,busy:false,pending:null,error:null,rewards:[]};
const petId='00000000-0000-0000-0000-000000000001',memoryId='00000000-0000-0000-0000-000000000002';
const profile:PetProfileView={petId,revision:7,nickname:'小丸',speciesId:'cat',description:'喜欢安静的窗边',voice:'gentle',temperament:{curiosity:.4,sociability:.5,sensitivity:.3},updatedAt:'2026-10-29T00:00:00Z'};
const life:CatLifeView={petId,revision:9,serverNow:profile.updatedAt,temperament:profile.temperament,needs:{hunger:.3,fatigue:.2,stimulation:.5,alertness:.1},preferences:{sunny:.5,shelter:.5,food:.5,nearby:.5},cushion:'shelter',automatic:true,intent:null,memories:[],decisionSource:'rules',version:2,body:{thirst:.4,bowel:.3,cleanliness:.8},facilities:{food:{portions:1,reservedBy:null},water:{portions:1,reservedBy:null},toilet:{cleanliness:.5,uses:2},reading:{bookId:'book',sessions:1}},profile:{...profile,revision:6,nickname:'旧名字'},activities:[{id:'read',label:'看绘本',spot:'reading',available:true,reason:null}]};
const careState:SessionState={...state,snapshot:{...state.snapshot!,pet:{...state.snapshot!.pet,id:petId}},life,profile};
const trees:Renderer.ReactTestRenderer[]=[];
beforeEach(()=>{AppState.currentState='active';mockRoomReady=true;});
afterEach(async()=>{await act(async()=>trees.splice(0).forEach(t=>t.unmount()));});
function bridge(){return {resourcePath:'/bundle',apiBaseURL:'https://example.test/v1',readCredential:jest.fn(async()=>null),writeCredential:jest.fn(async()=>{}),removeCredential:jest.fn(async()=>{}),read:jest.fn(async()=>null),write:jest.fn(async()=>{}),remove:jest.fn(async()=>{}),newKey:()=> 'a'.repeat(48),nowMilliseconds:()=>100,request:jest.fn()} as PlatformBridge;}
async function render(value=state,platform=bridge()){const chat=new ChatStreamRegistry(()=>()=>{});const session={subscribeChat:chat.subscribe,getChatSnapshot:chat.getSnapshot,openChatView:(active:boolean)=>chat.openView(active),reportChatCommit:()=>{},resumeChatTurn:()=>{},sendChat:async(input:Record<string,unknown>)=>session.chatWrite('/me/pet/chat',input),state:value,getSnapshot:()=>session.state,subscribe:()=>()=>{},restore:jest.fn(async()=>{}),refresh:jest.fn(async()=>{}),advanceLife:jest.fn(async()=>{}),care:jest.fn(async()=>{}),saveProfile:jest.fn(async()=>{}),checkChatPending:jest.fn(async()=>{}),acceptChatLife:jest.fn(),chatWrite:jest.fn(async()=>({id:memoryId})),chatRead:jest.fn(async(path:string)=>path==='/me/pet/memories'?{items:[{id:memoryId,text:'它喜欢靠窗的软垫',sourceTurnId:null,updatedAt:profile.updatedAt}],status:'ready'}:path==='/me/pet/images/budget'?null:{petId:value.snapshot?.pet.id,turns:[],before:null,chatEnabled:true,speechEnabled:false,imageEnabled:true}),companionNow:()=>null,refreshCompanion:jest.fn(async()=>{}),refreshUtterance:jest.fn(async()=>{}),acknowledgeUtterance:jest.fn(async()=>{}),environmentWrite:jest.fn(async()=>{}),renderReceipt:jest.fn(async()=>{}),secondsRemaining:()=>0} as unknown as Session;let tree!:Renderer.ReactTestRenderer;await act(async()=>{tree=Renderer.create(<AppShell session={session} platform={platform}/>);});trees.push(tree);return tree;}
const sessionOf=(tree:Renderer.ReactTestRenderer)=>tree.root.findByType(AppShell).props.session as jest.Mocked<Session>;
const field=(tree:Renderer.ReactTestRenderer,label:string)=>tree.root.findAllByType(TextInput).find(n=>n.props.accessibilityLabel===label)!;
async function click(tree:Renderer.ReactTestRenderer,label:string){const control=tree.root.findAll(n=>n.props.accessibilityLabel===label&&typeof n.props.onPress==='function')[0];expect(control).toBeDefined();await act(async()=>control.props.onPress());}
const dockControls=(tree:Renderer.ReactTestRenderer)=>tree.root.findAll(n=>typeof n.props.onPress==='function'&&['聊天','照料','相册','行囊'].includes(n.props.accessibilityLabel),{deep:false}).slice(-4);
async function clickDock(tree:Renderer.ReactTestRenderer,label:string){const control=dockControls(tree).find(n=>n.props.accessibilityLabel===label);expect(control).toBeDefined();await act(async()=>control!.props.onPress());}
test('home to bag and back keeps one game host mounted',async()=>{const tree=await render();const original=tree.root.findByType('GameSurface' as any);await click(tree,'行囊');expect(JSON.stringify(tree.toJSON())).toContain('带一点心意');expect(tree.root.findByType('GameSurface' as any)).toBe(original);await click(tree,'返回上一页');expect(tree.root.findByType('GameSurface' as any)).toBe(original);});
test('returning from system settings synchronizes denied city permission without re-proposing an unchanged timezone',async()=>{
 const environment:EnvironmentView={revision:3,consentRevision:1,serverNow:profile.updatedAt,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,localDate:'2026-10-29',localTime:'08:00:00',daylightPhase:'day',daylightSource:'local_time',cityId:'qa-city',cityLabel:'测试城市',consent:'granted',weatherCode:'unknown',temperatureC:null,asOf:null,fetchedAt:null,freshness:'unknown',weatherSource:'unknown',weatherVisualKey:null};
 const platform=bridge();platform.cityPermission=jest.fn(async()=>'granted');
 let change!:(value:string)=>void;
 const original=(AppState.addEventListener as jest.Mock).getMockImplementation();
 const listener=(AppState.addEventListener as jest.Mock).mockImplementation((event,fn)=>{if(event==='change')change=fn as (value:string)=>void;return{remove:jest.fn()};});
 const tree=await render({...careState,companion:{protocolVersion:3,life:{...life,version:3},environment,appearanceVersionId:petId,capabilityVersion:1,content:null,execution:null}},platform),session=sessionOf(tree);
 expect(session.environmentWrite).not.toHaveBeenCalledWith('revoke');
 await act(async()=>change('background'));
 (platform.cityPermission as jest.Mock).mockResolvedValue('denied');
 await act(async()=>change('active'));
 expect(session.environmentWrite).toHaveBeenCalledWith('revoke');
 expect(session.environmentWrite.mock.calls.every(args=>args[0]===undefined||args[0]==='revoke')).toBe(true);
 listener.mockImplementation(original);
});
test('settings opens city and weather and returns to the indoor home',async()=>{
 const tree=await render();
 await click(tree,'设置');
 await click(tree,'城市与天气');
 expect(JSON.stringify(tree.toJSON())).toContain('授权并同步所在城市');
 await click(tree,'返回上一页');
 expect(JSON.stringify(tree.toJSON())).toContain('减少动态');
 await click(tree,'返回上一页');
 expect(tree.root.findByType('GameSurface' as any).props.surface).toBe('interior');
});
test('dock chat opens full screen and returns to its source without recreating the indoor scene',async()=>{
 const tree=await render(),original=tree.root.findByType('GameSurface' as any);
 for(const source of ['home','照料','相册','行囊']){
  if(source!=='home')await clickDock(tree,source);
  await clickDock(tree,'聊天');expect(field(tree,'聊天消息')).toBeDefined();
  expect(tree.root.findAll(n=>n.props.accessibilityLabel==='行囊'&&typeof n.props.onPress==='function')).toHaveLength(0);
  await click(tree,'返回上一页');
  expect(dockControls(tree).map(n=>n.props.accessibilityLabel)).toEqual(['聊天','照料','相册','行囊']);
  if(source==='照料')expect(JSON.stringify(tree.toJSON())).toContain('添一点吃喝');
  if(source==='相册')expect(JSON.stringify(tree.toJSON())).toContain('旅行信箱');
  if(source==='行囊')expect(JSON.stringify(tree.toJSON())).toContain('带一点心意');
  expect(tree.root.findByType('GameSurface' as any)).toBe(original);expect(original.props.surface).toBe('interior');
 }
});
test('unauthenticated state renders login and never starts game host',async()=>{const tree=await render({...state,account:null,snapshot:null});expect(JSON.stringify(tree.toJSON())).toContain('登录丸宠');expect(tree.root.findAllByType('GameSurface' as any)).toHaveLength(0);});
test('corrupt pending journal has no retry write action',async()=>{const tree=await render({...state,pending:'invalid'});await click(tree,'设置');expect(JSON.stringify(tree.toJSON())).toContain('待确认记录损坏');expect(tree.root.findAll(n=>n.props.accessibilityLabel==='核对并重试')).toHaveLength(0);});

test('settings block overlapping saves and retain confirmed preferences on failure',async()=>{
 const platform=bridge();let reject!:(reason:Error)=>void;
 (platform.write as jest.Mock).mockImplementationOnce(()=>new Promise<void>((_,fail)=>{reject=fail;}));
 const tree=await render(state,platform);await click(tree,'设置');
 await act(async()=>tree.root.findAllByType(Switch)[0].props.onValueChange(true));
 expect(tree.root.findAllByType(Switch).every(n=>n.props.disabled)).toBe(true);
 await act(async()=>tree.root.findAllByType(Switch)[0].props.onValueChange(false));
 expect(platform.write).toHaveBeenCalledTimes(1);
 await act(async()=>reject(new Error('disk unavailable')));
 expect(tree.root.findAllByType(Switch)[0].props.value).toBe(false);
 expect(tree.root.findAllByType(Switch).every(n=>!n.props.disabled)).toBe(true);
 expect(JSON.stringify(tree.toJSON())).toContain('设置没有保存');
});

test('home opens cat observations without recreating the game host',async()=>{const tree=await render(careState);const original=tree.root.findByType('GameSurface' as any);await clickDock(tree,'照料');expect(JSON.stringify(tree.toJSON())).toContain('饱腹度');expect(JSON.stringify(tree.toJSON())).toContain('留一处舒服的位置');expect(JSON.stringify(tree.toJSON())).toContain('最近的小事');await click(tree,'返回上一页');expect(tree.root.findByType('GameSurface' as any)).toBe(original);});

test('home profile entry is read-only and leads to conversation without remounting the game',async()=>{
 const tree=await render(careState),session=sessionOf(tree),original=tree.root.findByType('GameSurface' as any);
 await clickDock(tree,'照料');await click(tree,'认识这位小伙伴');expect(JSON.stringify(tree.toJSON())).toContain('小丸');expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
 await click(tree,'在聊天里认识它');expect(session.saveProfile).not.toHaveBeenCalled();expect(tree.root.findByType('GameSurface' as any)).toBe(original);
});
test('home care entry forwards food sources, invites and cushion moves on the indoor surface',async()=>{
 const tree=await render(careState),session=sessionOf(tree);await clickDock(tree,'照料');
 await click(tree,'添一份基础口粮');await click(tree,'用一份背包食物');await click(tree,'邀请它看绘本');
 expect(session.care.mock.calls).toEqual([['feed','basic'],['feed','inventory']]);
 expect(session.advanceLife).toHaveBeenLastCalledWith({surface:'interior',event:'invite',intentId:null,target:'sunny',invitedActivity:'read',automatic:true});
 await click(tree,'把软垫放到亮处');
 expect(session.advanceLife).toHaveBeenLastCalledWith({surface:'interior',event:'move_cushion',intentId:null,target:'sunny',automatic:true});
});
test('home creation entry sends an image request through chat',async()=>{
 const tree=await render(careState),session=sessionOf(tree),original=tree.root.findByType('GameSurface' as any);await click(tree,'聊天');await click(tree,'添加图片');await click(tree,'画一张');
 await act(async()=>field(tree,'聊天消息').props.onChangeText('画一间有蓝色窗帘的小屋'));await click(tree,'发送绘图请求');
 expect(session.chatWrite).toHaveBeenCalledWith('/me/pet/chat',{text:'画一间有蓝色窗帘的小屋',surface:'interior',imageIntent:true});
 await click(tree,'返回上一页');expect(tree.root.findByType('GameSurface' as any)).toBe(original);
});

test.each([undefined,'read'])('scene invite %s cannot navigate or authorize a life mutation',async invitedActivity=>{
 const tree=await render(careState),session=sessionOf(tree);
 await act(async()=>tree.root.findByType('GameSurface' as any).props.onEvent({type:'life_request',surface:'interior',event:'invite',intentId:null,target:'sunny',invitedActivity}));
 expect(session.advanceLife).not.toHaveBeenCalled();expect(field(tree,'聊天消息')).toBeUndefined();
 expect(tree.root.findByType('GameSurface' as any).props.active).toBe(true);
});
test('scene observations still refresh the companion without opening chat',async()=>{
 const tree=await render(careState),session=sessionOf(tree),before=session.refreshCompanion.mock.calls.length;
 await act(async()=>tree.root.findByType('GameSurface' as any).props.onEvent({type:'life_request',surface:'interior',event:'observe',intentId:null,target:null}));
 expect(session.refreshCompanion).toHaveBeenCalledTimes(before+1);expect(field(tree,'聊天消息')).toBeUndefined();
});
test.each([['相册','旅行信箱'],['行囊','带一点心意'],['设置','减少动态'],['照料','最近的小事与新表达']])('%s cannot be replaced by a delayed scene invite',async(label,content)=>{
 const tree=await render(careState),session=sessionOf(tree),game=tree.root.findByType('GameSurface' as any);
 await click(tree,label);
 expect(game.props.active).toBe(false);
 await act(async()=>game.props.onEvent({type:'life_request',surface:'interior',event:'invite',intentId:null,target:'sunny',invitedActivity:'read'}));
 expect(JSON.stringify(tree.toJSON())).toContain(content);expect(field(tree,'聊天消息')).toBeUndefined();
 expect(session.advanceLife).not.toHaveBeenCalled();
});
test('bubble close stays home and bubble content opens its message without a scene action',async()=>{
 const utterance={id:memoryId,mode:'thought' as const,text:'阳光暖暖的。',createdAt:profile.updatedAt};
 const tree=await render({...careState,utteranceState:{petId,revision:1,utterance}}),session=sessionOf(tree);
 await act(async()=>tree.root.findByType('GameSurface' as any).props.onEvent({type:'pet_anchor',surface:'interior',visible:true,x:.2,y:.5,width:.3,height:.2}));
 await click(tree,'收起宠物气泡');expect(field(tree,'聊天消息')).toBeUndefined();
 await act(async()=>tree.root.findByType('GameSurface' as any).props.onEvent({type:'life_request',surface:'interior',event:'invite',intentId:null,target:'sunny'}));
 expect(field(tree,'聊天消息')).toBeUndefined();
 expect(session.acknowledgeUtterance).toHaveBeenLastCalledWith(memoryId);
 await click(tree,'它心里想：阳光暖暖的。');expect(field(tree,'聊天消息')).toBeDefined();
 expect(session.acknowledgeUtterance).toHaveBeenCalledTimes(2);expect(session.advanceLife).not.toHaveBeenCalled();
});
test('home memories entry opens the actual memory list',async()=>{
 const tree=await render(careState),session=sessionOf(tree);await click(tree,'聊天');await click(tree,'聊天菜单');await click(tree,'管理长期记忆');
 expect(session.chatRead).toHaveBeenCalledWith('/me/pet/memories');expect(JSON.stringify(tree.toJSON())).toContain('它喜欢靠窗的软垫');
 expect(field(tree,'聊天消息')).toBeUndefined();expect(session.chatWrite).not.toHaveBeenCalled();
});
test('reduced motion affects presentation while obsolete engine acknowledgements cannot mutate life',async()=>{
 const tree=await render(careState),session=sessionOf(tree);await click(tree,'设置');const calls=session.advanceLife.mock.calls.length;
 await act(async()=>tree.root.findAllByType(Switch)[0].props.onValueChange(true));
 const game=tree.root.findByType('GameSurface' as any);expect(game.props.reduced).toBe(true);expect(game.props.automatic).toBe(true);
 await act(async()=>game.props.onEvent({type:'life_request',surface:'interior',event:'arrived',intentId:memoryId,target:null}));
 expect(session.advanceLife).toHaveBeenCalledTimes(calls);
});

test('home contains only the scene controls and ordered dock',async()=>{
 const tree=await render(careState),json=JSON.stringify(tree.toJSON());
 for(const text of ['的小家','认识这位小伙伴','今天，也一起慢慢过','共同记忆','画点新想法'])expect(json).not.toContain(text);
 const controls=dockControls(tree);
 expect(tree.root.findAll(n=>n.props.accessibilityLabel==='聊天'&&typeof n.props.onPress==='function',{deep:false})).toHaveLength(1);
 expect(controls.map(n=>n.props.accessibilityLabel)).toEqual(['聊天','照料','相册','行囊']);
 expect(controls.map(n=>n.props.accessibilityRole)).toEqual(['button','tab','tab','tab']);
 expect(controls.every(n=>n.findAllByType(Text).length===0)).toBe(true);
 expect(controls.map(n=>n.props.accessibilityState?.selected)).toEqual([undefined,false,false,false]);expect(json).not.toContain('门外');
});

test('home displays read-only vitals and updates when the life snapshot arrives',async()=>{
 const tree=await render({...careState,life:undefined});
 const bars=()=>tree.root.findAll(node=>node.props.accessibilityRole==='progressbar',{deep:false});
 expect(bars().map(bar=>bar.props.accessibilityLabel)).toEqual(['健康','活力','饱腹度']);
 expect(bars().map(bar=>bar.props.accessibilityValue)).toEqual(Array(3).fill({text:'暂无数据'}));
 await showState(tree,careState);
 expect(bars().map(bar=>bar.props.accessibilityValue)).toEqual([82,80,70].map(now=>({min:0,max:100,now})));
 for(const bar of bars()){
  for(let part:Renderer.ReactTestInstance|null=bar;part;part=part.parent)expect(typeof part.props.onPress).not.toBe('function');
 }
 await clickDock(tree,'照料');
 await showState(tree,{...careState,life:{...life,needs:{...life.needs,hunger:.08}}});
 await click(tree,'返回上一页');
 expect(bars()[2].props.accessibilityValue.now).toBe(92);
 expect(JSON.stringify(tree.toJSON())).not.toContain('查看时间天气和城市授权');
 expect(tree.root.findAll(n=>n.props.accessibilityLabel==='状态'&&typeof n.props.onPress==='function')).toHaveLength(0);
});

test.each([[1,56],[2,72]])('compact dock at font scale %s keeps four 48 point targets and the matching page inset',async(fontScale,height)=>{
 const dimensions=jest.spyOn(require('react-native'),'useWindowDimensions').mockReturnValue({width:390,height:844,scale:3,fontScale});
 try{
 const tree=await render(careState);
 const dock=tree.root.findAll(node=>{
  const style=typeof node.props.style==='object'?StyleSheet.flatten(node.props.style):undefined;
  return style?.position==='absolute'&&typeof style?.width==='number'&&style.width>=4*48&&style?.height===height;
 })[0];
 expect(dock).toBeDefined();expect(StyleSheet.flatten(dock.props.style).bottom).toBe(12);
 expect(dockControls(tree).every(control=>StyleSheet.flatten(control.props.style({pressed:false})).minHeight>=48)).toBe(true);
 await clickDock(tree,'行囊');
 expect(tree.root.findAll(node=>{
  const style=typeof node.props.style==='object'?StyleSheet.flatten(node.props.style):undefined;
  return style?.paddingTop===0&&style?.paddingBottom===12+height+12;
 }).length).toBeGreaterThan(0);
 }finally{dimensions.mockRestore();}
});

test.each([false,true])('Android keeps the chat above the keyboard when native adjustResize is %s',async(resized)=>{
 const os=Object.getOwnPropertyDescriptor(Platform,'OS')!;
 Object.defineProperty(Platform,'OS',{value:'android',configurable:true});
 try{
  const tree=await render(careState);await clickDock(tree,'聊天');
  const frame=tree.root.findByType(KeyboardAvoidingView),instance=frame.instance as any;
  const layout=async(height:number)=>{await act(async()=>{await instance._onLayout({persist:()=>{},nativeEvent:{layout:{x:0,y:0,width:390,height}}});});};
  const style=()=>StyleSheet.flatten(frame.findAllByType(View)[0].props.style);
  await layout(800);
  if(resized)await layout(500);
  await act(async()=>{instance._onKeyboardChange({duration:0,easing:'keyboard',endCoordinates:{screenX:0,screenY:500,width:390,height:300}});});
  expect(style().height??(resized?500:800)).toBe(500);
  await layout(500);
  expect(style().height??500).toBe(500);
  await act(async()=>{instance._onKeyboardHide();});
  expect(style().height).toBeUndefined();
 }finally{Object.defineProperty(Platform,'OS',os);}
});

test('dock preserves selection and the indoor scene through collection details and page switches',async()=>{
 const tree=await render({...state,snapshot:{...state.snapshot!,collection:[{itemId:'test_postcard_forest',quantity:1,firstCollectedAt:profile.updatedAt}]}}),original=tree.root.findByType('GameSurface' as any);
 await clickDock(tree,'相册');
 expect(dockControls(tree).map(n=>n.props.accessibilityState?.selected)).toEqual([undefined,false,true,false]);
 await click(tree,`打开林间来信，首次收藏 ${new Date(profile.updatedAt).getFullYear()}年${new Date(profile.updatedAt).getMonth()+1}月${new Date(profile.updatedAt).getDate()}日`);
 expect(dockControls(tree).map(n=>n.props.accessibilityState?.selected)).toEqual([undefined,false,true,false]);
 await clickDock(tree,'行囊');
 expect(dockControls(tree).map(n=>n.props.accessibilityState?.selected)).toEqual([undefined,false,false,true]);
 await click(tree,'返回上一页');
 expect(dockControls(tree).map(n=>n.props.accessibilityState?.selected)).toEqual([undefined,false,false,false]);
 expect(tree.root.findByType('GameSurface' as any)).toBe(original);expect(original.props.surface).toBe('interior');
});

test('care is a dock tab and profile and settings return through their parents',async()=>{
 const tree=await render(careState);await clickDock(tree,'照料');
 expect(dockControls(tree).map(n=>n.props.accessibilityState?.selected)).toEqual([undefined,true,false,false]);
 await click(tree,'认识这位小伙伴');await click(tree,'返回上一页');expect(JSON.stringify(tree.toJSON())).toContain('准备下一段旅途');
 await click(tree,'返回上一页');await click(tree,'设置');await click(tree,'管理账号');await click(tree,'返回上一页');
 expect(JSON.stringify(tree.toJSON())).toContain('减少动态');
});

test('bag draft survives tab switches without changing the game host',async()=>{
 const tree=await render({...state,snapshot:{...state.snapshot!,inventory:[{itemId:'test_food',quantity:2}]}});
 const original=tree.root.findByType('GameSurface' as any);await click(tree,'行囊');await click(tree,'旅行食物');
 await click(tree,'相册');await click(tree,'行囊');
 expect(tree.root.findAll(n=>n.props.accessibilityLabel==='旅行食物'&&n.props.accessibilityRole==='checkbox')[0].props.accessibilityState.checked).toBe(true);
 expect(tree.root.findByType('GameSurface' as any)).toBe(original);
});


test('ready trip is reached through care while the home stays quiet',async()=>{
 const readyState:SessionState={...careState,snapshot:{...careState.snapshot!,activeTrip:{id:'t',status:'READY_TO_CLAIM',startedAt:profile.updatedAt,returnAt:profile.updatedAt,configVersion:'v1',destinationId:'forest'}}};
 const tree=await render(readyState),original=tree.root.findByType('GameSurface' as any);
 expect(dockControls(tree).find(n=>n.props.accessibilityLabel==='照料')?.props.accessibilityHint).toContain('待领取');
 expect(JSON.stringify(tree.toJSON())).not.toContain('小猫在路上');
 await clickDock(tree,'照料');await click(tree,'领取归来礼物');expect(JSON.stringify(tree.toJSON())).toContain('打开带回的礼物');
 await click(tree,'返回上一页');expect(JSON.stringify(tree.toJSON())).toContain('认识这位小伙伴');
 expect(tree.root.findByType('GameSurface' as any)).toBe(original);
});

test('inactive app-switcher transition preserves rendering until background',async()=>{
 const spy=jest.mocked(AppState.addEventListener);spy.mockClear();
 const tree=await render();
 try{
  const dispatch=(state:'inactive'|'background'|'active')=>{for(const [event,listener] of spy.mock.calls)if(event==='change')listener(state);};
  await act(async()=>dispatch('inactive'));
  expect(tree.root.findByType('GameSurface' as any).props.active).toBe(true);
  expect(tree.root.findByType('GameSurface' as any).props.surface).toBe('interior');
  await act(async()=>dispatch('background'));
  expect(tree.root.findByType('GameSurface' as any).props.active).toBe(false);
  await act(async()=>dispatch('active'));
  expect(tree.root.findByType('GameSurface' as any).props.surface).toBe('interior');
 }finally{spy.mockClear();}
});

async function showState(tree:Renderer.ReactTestRenderer,next:SessionState){
 const shell=tree.root.findByType(AppShell),session=sessionOf(tree);
 session.state=next;
 await act(async()=>{tree.update(<AppShell session={session} platform={shell.props.platform}/>);});
}
const loader=(tree:Renderer.ReactTestRenderer)=>tree.root.findAllByProps({testID:'startup-loading'})[0];
test('restoring, reading the save and mounting the room keep one centered loader until the first viewport',async()=>{
 mockRoomReady=false;
 const tree=await render({...state,account:null,snapshot:null,online:false,restoring:true}),initial=loader(tree);
 expect(initial).toBeDefined();
 expect(JSON.stringify(tree.toJSON())).not.toMatch(/正在找回你的小屋|登录丸宠|重新连接/);
 await showState(tree,{...state,snapshot:null});
 expect(loader(tree)).toBe(initial);
 await showState(tree,{...state,snapshot:null,busy:true,pending:{operation:'initialize',key:'key',accountId:'a',path:'/me/initialize',body:{}}});
 expect(loader(tree)).toBe(initial);
 await showState(tree,state);
 expect(loader(tree)).toBe(initial);
 expect(dockControls(tree)).toHaveLength(0);
 await act(async()=>tree.root.findByType('GameSurface' as any).props.onStartupSettled());
 expect(loader(tree)).toBeUndefined();
 await clickDock(tree,'行囊');await click(tree,'返回上一页');
 expect(loader(tree)).toBeUndefined();
});
test('login, failed restore, unreadable save and offline home are immediately actionable',async()=>{
 mockRoomReady=false;
 const tree=await render({...state,account:null,snapshot:null,online:false,restoring:true});
 await showState(tree,{...state,account:null,snapshot:null,online:false});
 expect(loader(tree)).toBeUndefined();expect(JSON.stringify(tree.toJSON())).toContain('登录丸宠');
 await showState(tree,{...state,account:null,snapshot:null,restorePending:true,online:false,error:'NETWORK'});
 expect(loader(tree)).toBeUndefined();await click(tree,'重新连接');
 expect(sessionOf(tree).restore).toHaveBeenCalledTimes(2);
 await showState(tree,{...state,snapshot:null,online:false,error:'NETWORK'});
 expect(loader(tree)).toBeUndefined();await click(tree,'重新读取存档');
 expect(sessionOf(tree).refresh).toHaveBeenCalledWith(true);
 await showState(tree,{...state,online:false,error:'NETWORK'});
 expect(loader(tree)).toBeUndefined();await click(tree,'查看连接与待确认状态');
 expect(JSON.stringify(tree.toJSON())).toContain('重新连接');
});
test('an old startup callback cannot dismiss a subsequent login to the same pet',async()=>{
 mockRoomReady=false;const tree=await render(),old=tree.root.findByType('GameSurface' as any).props.onStartupSettled;
 await act(async()=>old());await showState(tree,{...state,account:null,snapshot:null});
 await showState(tree,state);expect(loader(tree)).toBeDefined();
 await act(async()=>old());expect(loader(tree)).toBeDefined();
 await act(async()=>tree.root.findByType('GameSurface' as any).props.onStartupSettled());expect(loader(tree)).toBeUndefined();
 await act(async()=>old());expect(loader(tree)).toBeUndefined();
});

test('refreshing an optional action asset leaves the home interactive',async()=>{
 const tree=await render({...state,contentLoading:true});
 expect(loader(tree)).toBeUndefined();
 expect(tree.root.findByType(PetLoading).props.size).toBe(56);
 const original=tree.root.findByType('GameSurface' as any);
 await click(tree,'设置');await click(tree,'返回上一页');
 expect(tree.root.findByType('GameSurface' as any)).toBe(original);
 await showState(tree,{...state,contentLoading:false,contentError:true});
 expect(tree.root.findAllByType(PetLoading)).toHaveLength(0);
 expect(JSON.stringify(tree.toJSON())).toContain('新动作画面暂未更新');
});

test('startup waits for local motion preferences before animating',async()=>{
 let complete!:(value:string)=>void;
 const platform=bridge();
 (platform.read as jest.Mock).mockReturnValueOnce(new Promise(resolve=>{complete=resolve;}));
 const tree=await render({...state,account:null,snapshot:null,online:false,restoring:true},platform);
 expect(tree.root.findByType(PetLoading).props.active).toBe(false);
 await act(async()=>complete(JSON.stringify({reduced:true,automatic:true})));
 expect(tree.root.findByType(PetLoading).props.active).toBe(false);
});

test('the launch cover waits for the startup image to decode and releases only once',async()=>{
 const platform=bridge();platform.completeLaunch=jest.fn();
 const tree=await render({...state,account:null,snapshot:null,online:false,restoring:true},platform);
 const ready=tree.root.findByType(PetLoading).props.onReady;
 expect(platform.completeLaunch).not.toHaveBeenCalled();
 await act(async()=>{ready();ready();});expect(platform.completeLaunch).toHaveBeenCalledTimes(1);
 await showState(tree,{...state,account:null,snapshot:null});
 await act(async()=>tree.root.findByType(KeyboardAvoidingView).props.onLayout());
 expect(platform.completeLaunch).toHaveBeenCalledTimes(1);
});
test.each(['login','offline','home'])('a fast %s transition releases native on real content layout',async(destination)=>{
 const platform=bridge();platform.completeLaunch=jest.fn();
 const tree=await render({...state,account:null,snapshot:null,online:false,restoring:true},platform);
 const oldReady=tree.root.findByType(PetLoading).props.onReady;
 await showState(tree,destination==='home'?state:destination==='login'?{...state,account:null,snapshot:null}:
   {...state,account:null,snapshot:null,online:false,restorePending:true,error:'NETWORK'});
 expect(loader(tree)).toBeUndefined();
 await act(async()=>oldReady());expect(platform.completeLaunch).not.toHaveBeenCalled();
 const layout=destination==='home'?
   tree.root.findAllByType(View).find(n=>n.props.pointerEvents==='none'&&typeof n.props.onLayout==='function')!.props.onLayout:
   tree.root.findByType(KeyboardAvoidingView).props.onLayout;
 await act(async()=>{layout();layout();});
 expect(platform.completeLaunch).toHaveBeenCalledTimes(1);
});

test('a bridge setup failure uncovers its real error view after layout',async()=>{
 const platform=require('../src/session/platform');
 const bridge=jest.spyOn(platform,'nativePlatform').mockImplementationOnce(()=>{throw new Error('fixture bridge offline');});
 const done=jest.spyOn(platform,'completeNativeLaunch').mockImplementation(()=>{});
 const assets=jest.spyOn(require('../src/game/dev-assets'),'installMetroAssets').mockImplementation(()=>{});
 const App=require('../App').default;let tree!:Renderer.ReactTestRenderer;
 try{
  await act(async()=>{tree=Renderer.create(<App/>);});
  expect(JSON.stringify(tree.toJSON())).toContain('fixture bridge offline');expect(done).not.toHaveBeenCalled();
  await act(async()=>tree.root.findByType(SafeAreaView).props.onLayout());
  expect(done).toHaveBeenCalledTimes(1);
 }finally{if(tree)await act(async()=>tree.unmount());assets.mockRestore();bridge.mockRestore();done.mockRestore();}
});

test('a deceased pet opens its memorial and both history routes remain readable without a composer or care controls',async()=>{
 const tree=await render({...careState,lifetime:{petId,origin:'birth',bornAt:'2025-11-05T00:00:00Z',birthTimezone:'Asia/Shanghai',birthPillars:null,
  anniversaryAt:'2026-11-05T00:00:00Z',serverNow:'2026-11-06T00:00:00Z',month:12,stage:'elder',diedAt:'2026-11-05T00:00:00Z',
  deathReason:'old_age',health:85,fullness:78,portions:2,inventoryFood:1,nextTendAt:null,nextForageAt:null,months:[]}});
 expect(JSON.stringify(tree.toJSON())).toContain('它留下的回忆');
 expect(dockControls(tree)).toHaveLength(0);
 await click(tree,'读以前的对话');
 expect(sessionOf(tree).chatRead).toHaveBeenCalledWith('/me/pet/chat');
 expect(field(tree,'聊天消息')).toBeUndefined();
 await click(tree,'返回上一页');await click(tree,'查看长期记忆');
 expect(JSON.stringify(tree.toJSON())).toContain('它喜欢靠窗的软垫');
 expect(field(tree,'聊天消息')).toBeUndefined();
});
