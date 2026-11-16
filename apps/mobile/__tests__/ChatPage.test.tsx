import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import {Alert,Animated,AppState,Dimensions,Keyboard,Modal,ScrollView,StyleSheet,Text,TextInput} from 'react-native';
import {FlashList} from '@shopify/flash-list';
import {MarkdownIt} from 'react-native-markdown-display';
import {ChatPage} from '../src/screens/ChatPage';
import {ImageTask} from '../src/screens/Images';
import {ChatPet} from '../src/components/chat/ChatPet';
import {ChatStreamRegistry,type ChatWatchCallbacks} from '../src/session/chat-stream';
import {Session} from '../src/session/Session';
import {memoryCredentials} from '../test/credentials';
import type {NativeChatStreamEvent} from '../src/session/chat-stream';
import type {PlatformBridge} from '../src/session/platform';
const id='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
let mounted:Renderer.ReactTestRenderer|undefined;
const button=(tree:Renderer.ReactTestRenderer,label:string)=>tree.root.findAll(n=>n.props.accessibilityLabel===label&&typeof n.props.onPress==='function')[0];
const textContent=(node:Renderer.ReactTestRendererJSON|Renderer.ReactTestRendererJSON[]|string|null):string=>typeof node==='string'?node:Array.isArray(node)?node.map(textContent).join(''):node?.children?.map(textContent).join('')??'';
async function advanceGroups(count:number){for(let i=0;i<count;i++)await act(async()=>{jest.advanceTimersByTime(140);});}
const turn={id,userText:'你还记得我吗？',reply:'',status:'running',createdAt:'2026-10-31T00:00:00Z',error:null,invitation:null,memoryStatus:'ready'};
const base={petId:id,turns:[],before:null,chatEnabled:true,speechEnabled:false,imageEnabled:true,displayName:null};
function fixture(read:(path:string)=>Promise<unknown>=async()=>base){
 const subscriptions=new Map<string,ChatWatchCallbacks>(),pending=new Set<string>();
 const watchChatTurn=jest.fn((turnId:string,callbacks:ChatWatchCallbacks)=>{if(subscriptions.size>=4)throw new Error('STREAM_LIMIT');const wrapped={...callbacks,state:(value:Parameters<ChatWatchCallbacks['state']>[0])=>{if(Object.values(value.pending).some(Boolean))pending.add(turnId);else pending.delete(turnId);callbacks.state(value);}};subscriptions.set(turnId,wrapped);return()=>{if(subscriptions.get(turnId)===wrapped)subscriptions.delete(turnId);};});
 const store=new ChatStreamRegistry((turnId,callbacks)=>watchChatTurn(turnId,callbacks));
 const session={subscribeChat:store.subscribe,getChatSnapshot:store.getSnapshot,openChatView:(active:boolean)=>store.openView(active),reportChatCommit:jest.fn(),resumeChatTurn:(turnId:string)=>store.resume(turnId),watchChatTurn,pendingChatTurns:()=>store.pending(),state:{account:{id},snapshot:{pet:{id}}},checkChatPending:jest.fn(async()=>{}),refresh:jest.fn(async()=>{}),acceptChatLife:jest.fn(),chatRead:jest.fn(read),chatWrite:jest.fn(async(path:string)=>{if(path.endsWith('/delete'))store.remove(path.split('/')[4]);else if(path.endsWith('/retry'))store.resume(path.split('/')[4],true);return {id};}),imageSource:jest.fn(()=>({uri:'https://example.test/image.png'}))} as unknown as Session;
 session.sendChat=jest.fn(async input=>{const result=await session.chatWrite('/me/pet/chat',input);store.accepted(id,{...turn,userText:input.text,status:'queued'} as never);return result as {id:string};});
 const platform={newKey:()=> 'a'.repeat(48),cancelRecording:jest.fn(async()=>{})} as unknown as PlatformBridge;
 return {session,platform,emit:(value:Record<string,unknown>,extras:Record<string,unknown>={})=>{const callbacks=subscriptions.get(String(value.id)),state={turn:value,attempt:1,cursor:1,pending:{text:['queued','running'].includes(String(value.status)),image:!!(value.imageJob&&['queued','submitted','saving'].includes(String((value.imageJob as {status:string}).status))),expression:false},...extras};callbacks?.state(state as never);if(!Object.values(state.pending).some(Boolean))callbacks?.done?.();},subscriptions};
}
beforeEach(()=>{jest.spyOn(Dimensions,'get').mockReturnValue({width:393,height:852,scale:3,fontScale:1});});
afterEach(async()=>{await act(async()=>mounted?.unmount());mounted=undefined;jest.useRealTimers();jest.restoreAllMocks();});
test('compact composer sends real text; unnamed header stays blank and unavailable voice is hidden',async()=>{
 AppState.currentState='active';const f=fixture();
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('');
 expect(button(mounted!,'语音待配置')).toBeUndefined();
 const input=mounted!.root.findByType(TextInput);expect(StyleSheet.flatten(input.parent!.props.style).height).toBe(47);expect(StyleSheet.flatten(input.parent!.props.style).justifyContent).toBe('center');expect(StyleSheet.flatten(input.props.style).textAlignVertical).toBe('center');
 await act(async()=>input.props.onChangeText('过来陪我'));
 await act(async()=>button(mounted!,'发送').props.onPress());
 expect(f.session.chatWrite).toHaveBeenCalledWith('/me/pet/chat',{text:'过来陪我',surface:'interior'});
 expect(mounted!.root.findByType(TextInput).props.value).toBe('');
 expect(button(mounted!,'删除这段对话')).toBeUndefined();
});
test('thinking line is replaced by actual partial text; stop also covers an image after text completion',async()=>{
 jest.useFakeTimers();AppState.currentState='active';let reply='',status='running';
 const imageJob={id,origin:'request',status:'submitted',prompt:'一棵树',image:null,error:null,attempt:1,width:1024,height:1536};
 const f=fixture(async path=>path.includes('/events')?{turn:{...turn,reply,status,imageJob},events:[],cursor:1,displayName:'团团'}:{...base,displayName:reply?'团团':null,turns:[{...turn,reply,status,imageJob}]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(mounted!.root.findAllByProps({accessibilityLabel:'正在思考'}).length).toBeGreaterThan(0);
 reply='我在这里';status='completed';
 await act(async()=>{f.emit({...turn,reply,status,imageJob},{displayName:'团团'});});
 expect(f.session.chatRead).not.toHaveBeenCalledWith(expect.stringContaining('/events'));
 expect(mounted!.root.findAllByProps({accessibilityLabel:'正在思考'})).toHaveLength(0);
 expect(textContent(mounted!.toJSON())).toContain('我在');await advanceGroups(1);
 expect(textContent(mounted!.toJSON())).toContain('我在这里');
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('团团');
 expect(button(mounted!,'停止回复')).toBeDefined();
 await act(async()=>button(mounted!,'停止回复').props.onPress());
 expect(f.session.chatWrite).toHaveBeenCalledWith(`/me/pet/chat/${id}/stop`,{});
});
test('memory management is behind header menu and prepares a correction without writing',async()=>{
 AppState.currentState='active';
 const f=fixture(async path=>path.endsWith('memories')?{items:[{id,text:'主人喜欢苹果',sourceTurnId:id,updatedAt:'2026-10-23T00:00:00Z'}],status:'ready'}:base);
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(button(mounted!,'管理长期记忆')).toBeUndefined();
 await act(async()=>button(mounted!,'聊天菜单').props.onPress());
 await act(async()=>button(mounted!,'管理长期记忆').props.onPress());
 await act(async()=>button(mounted!,'请它忘记').props.onPress());
 expect(mounted!.root.findByType(TextInput).props.value).toBe('请忘记这条记忆：主人喜欢苹果');
 expect(f.session.chatWrite).not.toHaveBeenCalled();
});
test('pet switch discards a late history response and does not leak the previous draft',async()=>{
 AppState.currentState='active';let resolve:(data:unknown)=>void=()=>{};const f=fixture(()=>new Promise(value=>{resolve=value;}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('旧宠物的草稿'));
 const oldResolve=resolve;f.session.state.snapshot!.pet.id=other;
 await act(async()=>{mounted!.update(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{oldResolve({...base,displayName:'旧名字',turns:[{...turn,status:'completed',reply:'旧的回复'}]});});
 expect(mounted!.root.findByType(TextInput).props.value).toBe('');
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('旧的回复');
 expect(mounted!.root.findByType(ChatPet).props.expression).toBeUndefined();
});
test('image frame keeps its reserved ratio when the result arrives, with no preview caption',async()=>{
 const f=fixture(),job={id,origin:'request' as const,status:'submitted' as const,prompt:'一棵树',image:null,error:null,attempt:1,width:1024,height:1536};
 await act(async()=>{mounted=Renderer.create(<ImageTask session={f.session} job={job} busy={false} write={()=>{}}/>);});
 const ratios=()=>mounted!.root.findAll(n=>n.props.style&&StyleSheet.flatten(n.props.style)?.aspectRatio).map(n=>StyleSheet.flatten(n.props.style).aspectRatio);
 expect(ratios()).toContain(2/3);expect(button(mounted!,'取消等待图片')).toBeDefined();
 await act(async()=>mounted!.update(<ImageTask session={f.session} job={{...job,status:'completed',image:{id,width:1024,height:1536,kind:'chat'}}} busy={false} write={()=>{}}/>));
 expect(ratios()).toContain(2/3);expect(JSON.stringify(mounted!.toJSON())).not.toContain('生成图片');
 expect(button(mounted!,'查看图片')).toBeDefined();
});

test('pasted multiline draft expands before a native content-size event arrives',async()=>{
 AppState.currentState='active';const f=fixture();
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('想和你一起看看窗外，\n等阳光照进来的时候，\n再慢慢说今天发生的事。'));
 const input=mounted!.root.findByType(TextInput);
 expect(input.props.value.split('\n')).toHaveLength(3);
 expect(StyleSheet.flatten(input.props.style).height).toBeGreaterThanOrEqual(3*25+16);
 expect(StyleSheet.flatten(input.props.style).height).toBeLessThanOrEqual(132);
 await act(async()=>input.props.onChangeText('短句'));
 expect(StyleSheet.flatten(mounted!.root.findByType(TextInput).parent!.props.style).height).toBe(47);
});

test('message content, links and images stay accessible with a delete action',async()=>{
 AppState.currentState='active';const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
 const userText='今天有点累',reply='我在这里，看看[这张图](https://example.test)。';
 const f=fixture(async()=>({...base,turns:[{...turn,userText,reply,status:'completed',images:[{id:other,width:300,height:200,kind:'upload'}]}]}));
 try{
  await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
  const user=mounted!.root.findAllByType(Text).find(node=>node.props.children===userText)!;
  expect(user.props.accessible).toBe(true);expect(user.props.accessibilityLabel).toBeUndefined();
  expect(user.props.accessibilityActions).toEqual([{name:'delete',label:'删除这段对话'}]);
  const replyText=mounted!.root.findAllByType(Text).find(node=>Array.isArray(node.props.children)&&node.props.children.some((child:unknown)=>typeof child==='string'&&child.startsWith('我在这里，')))!;
  expect(replyText.props.accessible).toBe(true);expect(replyText.props.accessibilityLabel).toBeUndefined();
  expect(mounted!.root.findAllByProps({accessibilityRole:'link'}).some(node=>node.props.accessible===true)).toBe(true);
  expect(button(mounted!,'查看图片')).toBeDefined();
  expect(mounted!.root.findAllByProps({accessibilityLabel:'用户消息'})).toHaveLength(0);
  expect(mounted!.root.findAllByProps({accessibilityLabel:'宠物回复'})).toHaveLength(0);
  await act(async()=>user.props.onAccessibilityAction({nativeEvent:{actionName:'delete'}}));
  expect(alert).toHaveBeenCalledWith('删除对话',expect.any(String),expect.any(Array));
 }finally{alert.mockRestore();}
});
test('image mode keeps a 44pt touch target inside the compact composer',async()=>{
 AppState.currentState='active';const f=fixture();
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} initialMode="create" surface="interior"/>);});
 const target=button(mounted!,'取消生图模式'),style=StyleSheet.flatten(target.props.style);
 expect(style.minHeight).toBeGreaterThanOrEqual(44);expect(style.minWidth).toBeGreaterThanOrEqual(44);
 expect(StyleSheet.flatten(mounted!.root.findByType(TextInput).parent!.props.style).height).toBe(47);
});

test('large-font multiline editing uses scaled metrics and scrolls content beyond the viewport cap',async()=>{
 AppState.currentState='active';const dimensions=jest.spyOn(Dimensions,'get').mockReturnValue({width:393,height:852,scale:3,fontScale:2});
 const f=fixture();
 try{
  await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
  let input=mounted!.root.findByType(TextInput);
  expect(StyleSheet.flatten(input.parent!.props.style).height).toBeGreaterThanOrEqual(25*2+18-1);expect(StyleSheet.flatten(input.props.style).height).toBeGreaterThanOrEqual(16*2);
  expect(input.props.allowFontScaling).not.toBe(false);
  await act(async()=>input.props.onChangeText('想和你一起看看窗外，\n等阳光照进来的时候，\n再慢慢说今天发生的事。'));
  input=mounted!.root.findByType(TextInput);
  expect(StyleSheet.flatten(input.props.style).height).toBeGreaterThanOrEqual(3*25*2+16);
  await act(async()=>input.props.onContentSizeChange({nativeEvent:{contentSize:{width:318,height:300}}}));
  input=mounted!.root.findByType(TextInput);
  expect(StyleSheet.flatten(input.props.style).height).toBe(264);
  expect(input.props.scrollEnabled).toBe(true);
  await act(async()=>input.props.onContentSizeChange({nativeEvent:{contentSize:{width:318,height:1100}}}));
  input=mounted!.root.findByType(TextInput);
  expect(StyleSheet.flatten(input.props.style).height).toBe(264);
  expect(input.props.scrollEnabled).toBe(true);
  await act(async()=>input.props.onChangeText('第一行\n第二行'));
  await act(async()=>mounted!.root.findByType(TextInput).props.onContentSizeChange({nativeEvent:{contentSize:{width:318,height:116}}}));
  expect(StyleSheet.flatten(mounted!.root.findByType(TextInput).props.style).height).toBe(116);
 }finally{await act(async()=>mounted?.unmount());mounted=undefined;dimensions.mockRestore();}
});

test('proactive thought has no fabricated user bubble and is handled only after being visible',async()=>{
 jest.useFakeTimers();AppState.currentState='active';const proactive={...turn,userText:'',reply:'阳光暖暖的。',status:'completed',origin:'pet',utteranceMode:'thought'};
 const f=fixture(async()=>({...base,turns:[proactive]}));f.session.acknowledgeUtterance=jest.fn(async()=>{});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('心里想');expect(f.session.acknowledgeUtterance).not.toHaveBeenCalled();
 const row=mounted!.root.findByProps({testID:`chat-turn-${id}`});
 const list=mounted!.root.findAll(n=>typeof n.props.onScroll==='function'&&typeof n.props.onContentSizeChange==='function')[0];
 await act(async()=>{row.props.onLayout({nativeEvent:{layout:{x:0,y:20,width:350,height:100}}});list.props.onScroll({nativeEvent:{contentOffset:{y:0},layoutMeasurement:{height:400},contentSize:{height:700}}});jest.advanceTimersByTime(500);});
 expect(f.session.acknowledgeUtterance).toHaveBeenCalledWith(id);
});

test('focus fetches an older proactive message and merges it without replacing newer history',async()=>{
 AppState.currentState='active';const old={...turn,id:other,userText:'',reply:'你上次说的散步，后来去了吗？',status:'completed',origin:'pet',utteranceMode:'question',createdAt:'2026-10-30T00:00:00Z'};
 const f=fixture(async path=>path.includes('/events')?{turn:old,events:[],cursor:0}:{...base,turns:[{...turn,status:'completed',reply:'新的回复'}]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior" focusTurnId={other}/>);});
 expect(f.session.chatRead).toHaveBeenCalledWith(`/me/pet/chat/${other}/events?after=0`);expect(JSON.stringify(mounted!.toJSON())).toContain(old.reply);expect(JSON.stringify(mounted!.toJSON())).toContain('新的回复');
});

test('a proactive message taller than the viewport can still be handled when displayed',async()=>{
 jest.useFakeTimers();AppState.currentState='active';const proactive={...turn,userText:'',reply:'阳光暖暖的。',status:'completed',origin:'pet',utteranceMode:'thought'};
 const f=fixture(async()=>({...base,turns:[proactive]}));f.session.acknowledgeUtterance=jest.fn(async()=>{});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 const list=mounted!.root.findByType(FlashList);
 jest.spyOn(list.props.ref.current,'getLayout').mockReturnValue({x:0,y:20,width:350,height:800});
 await act(async()=>{list.props.onScroll({nativeEvent:{contentOffset:{y:100},layoutMeasurement:{height:400},contentSize:{height:1000}}});jest.advanceTimersByTime(500);});
 expect(f.session.acknowledgeUtterance).toHaveBeenCalledWith(id);
});

test('voice is revealed by editing and recording dismisses the keyboard without sending',async()=>{
 AppState.currentState='active';const dismiss=jest.spyOn(Keyboard,'dismiss'),f=fixture(async()=>({...base,speechEnabled:true}));
 f.platform.startRecording=jest.fn(async()=>{});f.platform.stopRecording=jest.fn(async()=>({audio:'AAAA'}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(button(mounted!,'语音输入')).toBeUndefined();
 await act(async()=>mounted!.root.findByType(TextInput).props.onFocus());
 expect(button(mounted!,'语音输入')).toBeDefined();
 await act(async()=>button(mounted!,'语音输入').props.onPress());
 expect(dismiss).toHaveBeenCalled();expect(f.platform.startRecording).toHaveBeenCalledTimes(1);
 expect(mounted!.root.findByType(TextInput).props.editable).toBe(false);
 expect(button(mounted!,'完成录音')).toBeDefined();expect(f.session.chatWrite).not.toHaveBeenCalled();
 await act(async()=>button(mounted!,'取消录音').props.onPress());
 expect(f.platform.cancelRecording).toHaveBeenCalled();expect(mounted!.root.findByType(TextInput).props.editable).toBe(true);
});

test('completed image opens directly with a download icon and no action row',async()=>{
 AppState.currentState='active';const imageJob={id,origin:'request',status:'completed',prompt:'雨天',image:{id:other,width:1200,height:800,kind:'chat'},error:null,attempt:1};
 const f=fixture(async()=>({...base,turns:[{...turn,status:'completed',reply:'画好啦',imageJob}]}));
 f.session.saveImage=jest.fn(async()=>{});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(button(mounted!,'查看成图')).toBeUndefined();expect(button(mounted!,'重新绘制')).toBeUndefined();expect(button(mounted!,'删除成图对话')).toBeUndefined();
 await act(async()=>button(mounted!,'查看图片').props.onPress());
 expect(mounted!.root.findByType(Modal).props.visible).toBe(true);
 await act(async()=>button(mounted!,'下载图片').props.onPress());
 expect(f.session.saveImage).toHaveBeenCalledWith(other);
 expect(JSON.stringify(mounted!.toJSON())).toContain('已保存到相册');
 await act(async()=>button(mounted!,'关闭图片').props.onPress());
 expect(mounted!.root.findByType(Modal).props.visible).toBe(false);
});

test('send dismisses the keyboard immediately and preserves expanded input height',async()=>{
 AppState.currentState='active';const dismiss=jest.spyOn(Keyboard,'dismiss'),f=fixture();let release!:()=>void;
 f.session.chatWrite=jest.fn(()=>new Promise<void>(resolve=>{release=resolve;}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{const input=mounted!.root.findByType(TextInput);input.props.onFocus();input.props.onChangeText('第一行\n第二行\n第三行');});
 const height=StyleSheet.flatten(mounted!.root.findByType(TextInput).props.style).height;
 await act(async()=>button(mounted!,'发送').props.onPress());
 expect(dismiss).toHaveBeenCalledTimes(1);
 await act(async()=>{release();});
 expect(mounted!.root.findByType(TextInput).props.value).toBe('');
 expect(StyleSheet.flatten(mounted!.root.findByType(TextInput).props.style).height).toBe(height);
});

test('a failed send keeps the draft and expanded height for retry',async()=>{
 AppState.currentState='active';const f=fixture();f.session.chatWrite=jest.fn(async()=>{throw Error('NETWORK');});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('第一行\n第二行'));
 const height=StyleSheet.flatten(mounted!.root.findByType(TextInput).props.style).height;
 await act(async()=>button(mounted!,'发送').props.onPress());
 expect(mounted!.root.findByType(TextInput).props.value).toBe('第一行\n第二行');
 expect(StyleSheet.flatten(mounted!.root.findByType(TextInput).props.style).height).toBe(height);
 expect(JSON.stringify(mounted!.toJSON())).toContain('连接中断');
});

test('a streamed name change refreshes the authoritative home and profile snapshot',async()=>{
 jest.useFakeTimers();AppState.currentState='active';const f=fixture(async path=>path.includes('/events')?{turn:{...turn,reply:'以后叫我豆豆吧',status:'completed'},events:[],cursor:1,displayName:'豆豆'}:{...base,turns:[turn]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{f.emit({...turn,reply:'以后叫我豆豆吧',status:'completed'},{displayName:'豆豆'});});
 expect(f.session.refresh).toHaveBeenCalledTimes(1);expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('豆豆');
});

test('successful polling clears a read outage but keeps an uncertain send error and its draft',async()=>{
 jest.useFakeTimers();AppState.currentState='active';let first=true;
 const f=fixture(async()=>{if(first){first=false;throw Error('NETWORK');}return base;});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('连接中断');
 await act(async()=>{jest.advanceTimersByTime(5000);});expect(JSON.stringify(mounted!.toJSON())).not.toContain('连接中断');
 f.session.chatWrite=jest.fn(async()=>{throw Error('NETWORK');});
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('保留这条消息'));
 await act(async()=>button(mounted!,'发送').props.onPress());await act(async()=>{jest.advanceTimersByTime(5000);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('连接中断');expect(mounted!.root.findByType(TextInput).props.value).toBe('保留这条消息');
});

test('SSE immediately presents the first group and preserves paced text when an earlier history request resolves',async()=>{
 jest.useFakeTimers();AppState.currentState='active';let reads=0,finish:(value:unknown)=>void=()=>{};
 const f=fixture(async()=>{reads++;if(reads===2)return new Promise(resolve=>{finish=resolve;});return {...base,turns:[turn]};});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(f.subscriptions.size).toBe(1);
 await act(async()=>{f.emit({...turn,reply:'首段已经到了'});});
 expect(textContent(mounted!.toJSON())).toContain('首段');expect(textContent(mounted!.toJSON())).not.toContain('首段已经到了');
 await advanceGroups(2);expect(textContent(mounted!.toJSON())).toContain('首段已经到了');expect(f.session.chatRead).toHaveBeenCalledTimes(1);
 await act(async()=>{jest.advanceTimersByTime(4720);});expect(reads).toBe(2);
 await act(async()=>{f.emit({...turn,reply:'首段已经到了，后续也到了'});finish({...base,turns:[{...turn,reply:'旧快照'}]});});
 expect(textContent(mounted!.toJSON())).not.toContain('旧快照');await advanceGroups(3);
 expect(textContent(mounted!.toJSON())).toContain('首段已经到了，后续也到了');
 await act(async()=>{jest.advanceTimersByTime(5000);});
 expect(textContent(mounted!.toJSON())).toContain('后续也到了');
 expect(f.session.chatRead).not.toHaveBeenCalledWith(expect.stringContaining('/events'));
});

test('text completion continues watching a pending expression and page inactivity closes streams',async()=>{
 AppState.currentState='active';let completed=false;const f=fixture(async()=>({...base,turns:[{...turn,...(completed?{status:'completed',reply:'等表情完成'}:{})}]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 completed=true;await act(async()=>{f.emit({...turn,status:'completed',reply:'等表情完成'},{pending:{text:false,image:false,expression:true}});});
 expect(f.subscriptions.size).toBe(1);
 await act(async()=>{mounted!.update(<ChatPage {...f} surface="interior" active={false}/>);});expect(f.subscriptions.size).toBe(0);
 await act(async()=>{mounted!.update(<ChatPage {...f} surface="interior" active/>);});expect(f.subscriptions.size).toBe(1);
 await act(async()=>{f.emit({...turn,status:'completed',reply:'完成'},{pending:{text:false,image:false,expression:false}});});expect(f.subscriptions.size).toBe(0);
});

test.each([false,true])('a new running turn replaces an older pending stream and recovers from a transient limit=%s',async rejectOnce=>{
 jest.useFakeTimers();AppState.currentState='active';
 const old=Array.from({length:4},(_,index)=>{
  const turnId=`00000000-0000-0000-0000-${String(index+10).padStart(12,'0')}`;
  return {...turn,id:turnId,status:'completed',reply:'图片还在准备',createdAt:`2026-10-31T00:0${index}:00Z`,imageJob:{id:turnId,origin:'request',status:'submitted',prompt:'一棵树',image:null,error:null,attempt:1,width:1024,height:1536}};
 });
 const fresh={...turn,createdAt:'2026-10-31T01:00:00Z'};
 let history:Array<Record<string,unknown>>=[...old];
 const f=fixture(async()=>({...base,turns:history}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect([...f.subscriptions.keys()]).toEqual(old.map(item=>item.id));
 await act(async()=>{old.forEach(item=>f.emit(item));});
 expect(f.session.pendingChatTurns()).toHaveLength(4);
 const start=f.session.watchChatTurn as jest.Mock,original=start.getMockImplementation()!;
 let rejected=false;
 start.mockImplementation((turnId:string,callbacks:ChatWatchCallbacks)=>{
  if(rejectOnce&&!rejected&&turnId===fresh.id){rejected=true;throw new Error('STREAM_LIMIT');}
  return original(turnId,callbacks);
 });
 history=[...old,fresh];
 await act(async()=>{jest.advanceTimersByTime(5000);});
 expect(f.subscriptions.has(old[0].id)).toBe(false);
 if(rejectOnce){expect(f.subscriptions.size).toBe(3);await act(async()=>{jest.advanceTimersByTime(5000);});}
 expect([...f.subscriptions.keys()]).toEqual([...old.slice(1).map(item=>item.id),fresh.id]);
 expect(start.mock.results.filter(result=>result.type==='throw')).toHaveLength(rejectOnce?1:0);
 await act(async()=>{f.emit({...fresh,reply:'新的回复正在流式到达'});});
 expect(textContent(mounted!.toJSON())).toContain('新的');await advanceGroups(4);
 expect(textContent(mounted!.toJSON())).toContain('新的回复正在流式到达');
 expect(f.session.chatRead).not.toHaveBeenCalledWith(expect.stringContaining('/events'));
});


test.each(['delayed','failed','completed'] as const)('real send subscribes on the POST receipt before %s history can hide the live reply',async mode=>{
 jest.useFakeTimers();jest.spyOn(Animated,'loop').mockReturnValue({start:()=>{},stop:()=>{},reset:()=>{}} as never);
 const listeners=new Set<(event:NativeChatStreamEvent)=>void>(),starts:Array<{connectionId:string;turnId:string}>=[];
 let reads=0,finish!:(data:unknown)=>void;
 const response=(body:unknown)=>({status:200,ok:true,text:async()=>JSON.stringify(body)} as Response);
 const session=new Session({chatDiagnostic:()=>{},baseURL:'https://example.test/v1',development:false,journal:memoryCredentials(),credentials:memoryCredentials(),key:()=> 'a'.repeat(48),now:()=>Date.now(),fetch:async(url,init)=>{
  const path=String(url).split('/v1')[1];
  if(path==='/auth/login')return response({account:{id,email:'cat@example.test',username:'cat'},accessToken:'a'.repeat(43),expiresAt:'2026-12-01T00:00:00Z'});
  if(path==='/me/snapshot')return response({player:{id,accountId:id,username:'cat'},pet:{id,nickname:'猫',speciesId:'cat',status:'AT_HOME'},revision:1,serverNow:'2026-11-02T00:00:00Z',configVersion:'test',inventory:[],collection:[],activeTrip:null});
  if(path==='/me/pet/chat'&&init?.method==='POST')return response({id});
  if(path==='/me/pet/chat'){
   if(++reads===1)return response(base);
   if(mode==='failed')throw new Error('NETWORK');
   if(mode==='completed')return response({...base,turns:[{...turn,status:'completed',reply:'历史整段回复'}]});
   return response(await new Promise(resolve=>{finish=resolve;}));
  }
  return response({});
 },chatStream:{subscribe:listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},start:async(connectionId,turnId)=>{starts.push({connectionId,turnId});},stop:async()=>{}}});
 await session.authenticate('cat@example.test','pw');const platform={newKey:()=> 'a'.repeat(48),cancelRecording:async()=>{}} as unknown as PlatformBridge;
 await act(async()=>{mounted=Renderer.create(<ChatPage session={session} platform={platform} surface="interior"/>);});
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('现在陪我聊聊'));
 let sent:Promise<void>|undefined;
 await act(async()=>{sent=button(mounted!,'发送').props.onPress();});
 expect(starts).toHaveLength(1);
 await act(async()=>{for(const listener of listeners)listener({connectionId:starts[0].connectionId,seq:1,type:'lines',lines:['id: 1','event: state','data: '+JSON.stringify({attempt:1,cursor:1,turn:{...turn,userText:'现在陪我聊聊',reply:'实时首段'},pending:{text:true,image:false,expression:false}}),'']});});
 expect(textContent(mounted!.toJSON())).toContain('实时');expect(textContent(mounted!.toJSON())).not.toContain('实时首段');
 await act(async()=>{for(const listener of [...listeners])listener({connectionId:starts[0].connectionId,seq:2,type:'lines',lines:['id: 2','event: state','data: '+JSON.stringify({attempt:1,cursor:2,turn:{...turn,userText:'现在陪我聊聊',status:'completed',reply:'实时首段和最终正文'},pending:{text:false,image:false,expression:false}}),'','event: done','data: '+JSON.stringify({attempt:1,cursor:2}),'']});});
 expect(listeners.size).toBe(0);
 if(mode==='delayed')await act(async()=>{finish({...base,turns:[{...turn,status:'completed',reply:'旧历史整段'}]});await sent;});
 else await sent;
 await advanceGroups(4);expect(textContent(mounted!.toJSON())).toContain('实时首段和最终正文');
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('旧历史整段');
});


test('retry and delete callers invalidate retained stream state while stale history cannot restore it',async()=>{
 jest.useFakeTimers();const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
 const stale={...turn,status:'failed',reply:'旧失败正文'};const f=fixture(async()=>({...base,turns:[stale]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{await f.session.sendChat({text:turn.userText,surface:'interior'});f.emit(stale);});
 await act(async()=>button(mounted!,'重试回复').props.onPress());
 expect(f.session.chatWrite).toHaveBeenCalledWith(`/me/pet/chat/${id}/retry`,{});
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('旧失败正文');
 await act(async()=>{f.emit({...turn,reply:'第二轮首段'},{attempt:2,cursor:2});});
 expect(textContent(mounted!.toJSON())).toContain('第二');await advanceGroups(2);expect(textContent(mounted!.toJSON())).toContain('第二轮首段');
 await act(async()=>{f.emit({...turn,status:'completed',reply:'第二轮最终正文'},{attempt:2,cursor:3});});
 const user=mounted!.root.findAllByType(Text).find(node=>node.props.children===turn.userText)!;
 await act(async()=>user.props.onAccessibilityAction({nativeEvent:{actionName:'delete'}}));
 const confirm=alert.mock.calls.at(-1)![2]!.find(item=>item.text==='删除')!;
 await act(async()=>{confirm.onPress!();});
 expect(f.session.chatWrite).toHaveBeenCalledWith(`/me/pet/chat/${id}/delete`,{});
 await act(async()=>jest.advanceTimersByTime(5000));
 expect(mounted!.root.findAllByProps({testID:`chat-turn-${id}`})).toHaveLength(0);
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('第二轮最终正文');
});

test('history acknowledges a streamed presentation once so a later device rename and expression are not masked by the retained final',async()=>{
 jest.useFakeTimers();
 const happy={id:'happy',key:'happy',label:'开心',frames:[],frameDurationsMs:[1000]},calm={id:'calm',key:'calm',label:'平静',frames:[],frameDurationsMs:[1000]};
 let name:string|null=null,expression:typeof happy|null=null;
 const f=fixture(async()=>({...base,displayName:name,expression,turns:[turn]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{f.emit({...turn,status:'completed',reply:'以后叫豆豆'},{displayName:'豆豆',expression:happy});});
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('豆豆');
 await act(async()=>jest.advanceTimersByTime(5000));
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('豆豆');
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('happy');
 name='豆豆';expression=happy;await act(async()=>jest.advanceTimersByTime(5000));
 name='另一台改的名字';expression=calm;await act(async()=>jest.advanceTimersByTime(5000));
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('另一台改的名字');
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('calm');
 await act(async()=>{f.emit({...turn,status:'completed',reply:'正文继续'},{displayName:'豆豆',expression:happy});});
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('另一台改的名字');
 await act(async()=>{mounted!.unmount();mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(mounted!.root.findAllByProps({accessibilityRole:'header'})[0].props.children).toBe('另一台改的名字');
});

test('streaming one reply never reparses twenty nine unchanged Markdown replies',async()=>{
 jest.useFakeTimers();const oldReplies=Array.from({length:29},(_,index)=>`稳定旧回复 ${index} **重点**\n- 原文保留`),old=new Set(oldReplies);
 const parse=jest.spyOn(MarkdownIt.prototype,'parse');
 const countOld=()=>parse.mock.calls.filter(([source])=>old.has(String(source).trim())).length;
 const past=oldReplies.map((reply,index)=>({...turn,id:`00000000-0000-0000-0000-${String(index+10).padStart(12,'0')}`,reply,status:'completed',createdAt:'2026-10-30T00:00:00Z'}));
 const f=fixture(async()=>({...base,turns:[...past,turn]}));await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});expect(countOld()).toBeGreaterThan(0);parse.mockClear();
 await act(async()=>{f.emit({...turn,reply:'真实首段'});});
 await act(async()=>{jest.advanceTimersByTime(20);f.emit({...turn,reply:'真实首段继续'});});
 await advanceGroups(3);
 expect(textContent(mounted!.toJSON())).toContain('真实首段继续');expect(countOld()).toBe(0);
});


test('content growth queues one bottom scroll frame and leaving cancels it',async()=>{
 let next=0;const queued=new Map<number,(time:number)=>void>();
 const request=jest.spyOn(globalThis,'requestAnimationFrame').mockImplementation(callback=>{queued.set(++next,callback);return next;});
 const cancel=jest.spyOn(globalThis,'cancelAnimationFrame').mockImplementation(frame=>{queued.delete(frame);});
 const f=fixture();await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 const reading=mounted!.root.findByType(ScrollView);request.mockClear();
 await act(async()=>{reading.props.onContentSizeChange(300,100);reading.props.onContentSizeChange(300,200);reading.props.onContentSizeChange(300,300);});
 expect(request).toHaveBeenCalledTimes(1);const frame=next;
 await act(async()=>{mounted!.update(<ChatPage {...f} surface="interior" active={false}/>);});
 expect(cancel).toHaveBeenCalledWith(frame);expect(queued.has(frame)).toBe(false);
});


test('first history read ends in an actionable error without a lingering progress indicator',async()=>{
 AppState.currentState='active';
 let reject!:(error:Error)=>void;
 const f=fixture(()=>new Promise((_resolve,fail)=>{reject=fail;}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar'}).map(node=>node.props.accessibilityLabel)).toContain('正在读取聊天记录');
 await act(async()=>{reject(Error('NETWORK'));});
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
 expect(textContent(mounted!.toJSON())).toContain('连接中断');
});

test('reading older messages disables bottom follow when live content grows',async()=>{
 jest.useFakeTimers();const f=fixture(async()=>({...base,turns:[turn]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 const list=mounted!.root.findByType(FlashList);
 await act(async()=>{list.props.onScroll({nativeEvent:{contentOffset:{y:100},layoutMeasurement:{height:400},contentSize:{height:1600}}});});
 expect(button(mounted!,'回到最新消息')).toBeDefined();
 const scroll=jest.spyOn(list.props.ref.current,'scrollToEnd');
 await act(async()=>{list.props.onContentSizeChange(350,1800);jest.advanceTimersByTime(100);});
 expect(scroll).not.toHaveBeenCalled();
});

test('UI diagnostics report displayed groups while an already completed network reply drains',async()=>{
 jest.useFakeTimers();const f=fixture(async()=>({...base,turns:[turn]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 const reply='直接展示'.repeat(100);
 await act(async()=>{f.emit({...turn,reply,status:'completed'});});
 const calls=(f.session.reportChatCommit as jest.Mock).mock.calls;
 expect(textContent(mounted!.toJSON())).toContain('直接');expect(textContent(mounted!.toJSON())).not.toContain(reply);
 expect(calls.at(-1)?.[1].turn.reply).toBe('直接');
 await advanceGroups(1);expect(calls.at(-1)?.[1].turn.reply).toBe('直接展示');
});

test.each(['completed','failed','cancelled'])('a user turn %s reconciles home once even if more expression events arrive',async status=>{
 const f=fixture(async()=>({...base,turns:[turn]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{f.emit({...turn,reply:'已处理',status});});
 expect(f.session.refresh).toHaveBeenCalledTimes(1);
 await act(async()=>{f.emit({...turn,reply:'已处理',status},{cursor:2,pending:{text:false,image:false,expression:true}});});
 expect(f.session.refresh).toHaveBeenCalledTimes(1);
});

const face=(key:string)=>({id:key,key,label:key,frames:[],frameDurationsMs:[]});
const laterTurn={...turn,id:other,createdAt:'2026-11-01T00:00:01Z'};
test.each([true,false])('a late older stream cannot replace the newer pet expression (revision support %s)',async versioned=>{
 jest.useFakeTimers();const rev=(n:number)=>versioned?{expressionRevision:n}:{};
 const f=fixture(async()=>({...base,expression:face('calm'),...rev(1),turns:[turn,laterTurn]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{f.emit({...turn,reply:'旧'}, {expression:face('sad'),...rev(2)});});
 await act(async()=>{f.emit({...laterTurn,reply:'新'}, {expression:face('happy'),...rev(3)});});
 await act(async()=>{f.emit({...turn,reply:'旧图仍在生成'}, {expression:face('sad'),...rev(2)});});
 await act(async()=>{jest.advanceTimersByTime(40);});
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('happy');
});
test('an authoritative newer history face wins even when it never matched the retained stream',async()=>{
 jest.useFakeTimers();let revision=1;
 const f=fixture(async()=>({...base,expression:face(revision===1?'calm':'loving'),expressionRevision:revision,turns:[turn]}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{f.emit({...turn,reply:'我在'}, {expression:face('happy'),expressionRevision:2});});
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('happy');
 revision=3;await act(async()=>{jest.advanceTimersByTime(5000);});
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('loving');
 await act(async()=>{f.emit({...turn,reply:'我在这里'}, {expression:face('happy'),expressionRevision:2});jest.advanceTimersByTime(40);});
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('loving');
});
test('a retained live face renders while the first history request is pending',async()=>{
 let finish!:(data:unknown)=>void;
 const f=fixture(()=>new Promise(resolve=>{finish=resolve;}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>{await f.session.sendChat({text:'陪我',surface:'interior'});});
 await act(async()=>{f.emit(turn,{expression:face('curious'),expressionRevision:4});});
 expect(mounted!.root.findByType(ChatPet).props.expression?.key).toBe('curious');
 await act(async()=>finish({...base,turns:[turn],expression:face('calm'),expressionRevision:3}));
 expect(mounted!.root.findByType(ChatPet).props.expression?.key).toBe('curious');
});
test('opening a completed turn with a pending Jev choice subscribes until the face arrives',async()=>{
 jest.useFakeTimers();const complete={...turn,status:'completed',reply:'说完了'};
 const f=fixture(async()=>({...base,turns:[complete],expression:face('calm'),expressionRevision:1,pendingExpressionTurnId:id}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 expect(f.subscriptions.has(id)).toBe(true);
 await act(async()=>{f.emit(complete,{expression:face('playful'),expressionRevision:2});});
 expect(mounted!.root.findByType(ChatPet).props.expression.key).toBe('playful');
 expect(f.subscriptions.has(id)).toBe(false);
 await act(async()=>{jest.advanceTimersByTime(5000);});
 expect(f.subscriptions.has(id)).toBe(false);
});

test('a deep-linked turn supplies the current pet face even before history finishes',async()=>{
 let finish!:(value:unknown)=>void;
 const f=fixture(async path=>path.includes('/events')?{turn:{...laterTurn,status:'completed'},events:[],cursor:1,expression:face('loving'),expressionRevision:4}:new Promise(resolve=>{finish=resolve;}));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior" focusTurnId={other}/>);});
 expect(mounted!.root.findByType(ChatPet).props.expression?.key).toBe('loving');
 await act(async()=>finish({...base,expression:face('calm'),expressionRevision:3}));
 expect(mounted!.root.findByType(ChatPet).props.expression?.key).toBe('loving');
});
