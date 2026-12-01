import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import {AppState,Linking,Image,PanResponder,StyleSheet,Text,TextInput} from 'react-native';
import {launchCamera,launchImageLibrary} from 'react-native-image-picker';
import {ChatPage} from '../src/screens/ChatPage';
import {CollectionPage, DetailPage, type MailboxSelection} from '../src/screens/TravelMailbox';
import {ImageBudget,ImageTask,PostcardPictures} from '../src/screens/Images';
import {ChatStreamRegistry,type ChatWatchCallbacks} from '../src/session/chat-stream';
import type {Session} from '../src/session/Session';
import type {PlatformBridge} from '../src/session/platform';
const id='00000000-0000-0000-0000-000000000001',imageId='00000000-0000-0000-0000-000000000002';
const image={id:imageId,width:320,height:200,kind:'upload' as const};
let mounted:Renderer.ReactTestRenderer|undefined;
const button=(label:string)=>mounted!.root.findAll(n=>n.props.accessibilityLabel===label&&typeof n.props.onPress==='function')[0];
function fixture(){
 let key=0;const subscriptions=new Map<string,ChatWatchCallbacks>();
 const watchChatTurn=jest.fn((turnId:string,callbacks:ChatWatchCallbacks)=>{subscriptions.set(turnId,callbacks);return()=>{if(subscriptions.get(turnId)===callbacks)subscriptions.delete(turnId);};});
 const store=new ChatStreamRegistry((turnId,callbacks)=>watchChatTurn(turnId,callbacks));
 const session={subscribeChat:store.subscribe,getChatSnapshot:store.getSnapshot,openChatView:(active:boolean)=>store.openView(active),reportChatCommit:jest.fn(),watchChatTurn,state:{account:{id},online:true,snapshot:{pet:{id},collection:[]}},checkChatPending:jest.fn(async()=>{}),refresh:jest.fn(async()=>{}),acceptChatLife:jest.fn(),chatRead:jest.fn(async()=>({petId:id,turns:[],before:null,chatEnabled:true,speechEnabled:false,imageEnabled:true})),chatWrite:jest.fn(async(path:string)=>{if(path.startsWith('/me/pet/images/'))store.resumeImage(path.split('/')[4]);return {id};}),imageUpload:jest.fn(async()=>image),discardImage:jest.fn(async()=>({id:imageId})),imageSource:()=>({uri:'https://example.test/image'})} as unknown as Session;
 session.sendChat=jest.fn(async input=>{const result=await session.chatWrite('/me/pet/chat',input);store.accepted(id,{id,userText:input.text,reply:'',status:'queued',createdAt:'2026-11-02T00:00:00Z',error:null,invitation:null,memoryStatus:'pending'});return result as {id:string};});
 return {store,subscriptions,session,platform:{newKey:()=>String(++key).padStart(48,'a'),cancelRecording:jest.fn(async()=>{})} as unknown as PlatformBridge};
}
beforeEach(()=>{AppState.currentState='active';jest.clearAllMocks();});
afterEach(async()=>{await act(async()=>mounted?.unmount());mounted=undefined;jest.useRealTimers();});
test('uploading a photo alone does not send a message or request generation',async()=>{
 const f=fixture();(launchImageLibrary as jest.Mock).mockResolvedValueOnce({assets:[{uri:'file:///test.jpg',base64:'AAAA',fileSize:3}]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('选图片').props.onPress());
 expect(f.session.imageUpload).toHaveBeenCalledTimes(1);expect(f.session.chatWrite).not.toHaveBeenCalled();
 expect(button('发送').props.disabled).toBe(false);
 await act(async()=>button('发送').props.onPress());
 expect(f.session.chatWrite).toHaveBeenCalledWith('/me/pet/chat',{text:'',surface:'interior',imageIds:[imageId]});
 expect(button('移除图片')).toBeUndefined();
});
async function selectChatPhotos(...photos: string[]) {
 (launchImageLibrary as jest.Mock).mockResolvedValueOnce({
  assets:photos.map(data => ({uri:'file:///'+data+'.jpg',base64:data,fileSize:3})),
 });
 await act(async()=>button('添加图片').props.onPress());
 await act(async()=>button('选图片').props.onPress());
}

function holdNextUpload(session:Session) {
 let finish!:()=>void;
 (session.imageUpload as jest.Mock).mockImplementationOnce(()=>new Promise(resolve=>{
  finish=()=>resolve(image);
 }));
 return ()=>act(async()=>{finish();});
}

test.each(['unmount','leave and return','switch account'] as const)(
 'a photo batch stops before the next upload on %s', async transition=>{
  const f=fixture();
  const page=(active=true)=><ChatPage {...f} surface="interior" active={active}/>;
  await act(async()=>{mounted=Renderer.create(page());});
  const finish=holdNextUpload(f.session);
  await selectChatPhotos('AAAA','BBBB');
  expect(f.session.imageUpload).toHaveBeenCalledTimes(1);

  if(transition==='unmount') {
   await act(async()=>{mounted!.unmount();mounted=undefined;});
  } else if(transition==='leave and return') {
   await act(async()=>mounted!.update(page(false)));
   await act(async()=>mounted!.update(page()));
  } else {
   f.session.state.account={...f.session.state.account!,id:'another-account'};
   await act(async()=>mounted!.update(page()));
  }
  await finish();
  expect((f.session.imageUpload as jest.Mock).mock.calls.map(([data])=>data)).toEqual(['AAAA']);
 });

test('a late photo from the previous account cannot unlock the new upload',async()=>{
 const f=fixture();
 const page=()=><ChatPage {...f} surface="interior"/>;
 await act(async()=>{mounted=Renderer.create(page());});
 const finishOld=holdNextUpload(f.session);
 await selectChatPhotos('AAAA','BBBB');
 f.session.state.account={...f.session.state.account!,id:'another-account'};
 await act(async()=>mounted!.update(page()));
 const finishNew=holdNextUpload(f.session);
 await selectChatPhotos('CCCC');
 await finishOld();
 await act(async()=>button('添加图片').props.onPress());
 expect(button('选图片').props.disabled).toBe(true);
 expect((f.session.imageUpload as jest.Mock).mock.calls.map(([data])=>data)).toEqual(['AAAA','CCCC']);
 await finishNew();
 expect(button('选图片').props.disabled).toBe(false);
});

test('a picker opened before reauthentication cannot start a photo upload',async()=>{
 const f=fixture();
 let generation=1;
 Object.defineProperty(f.session,'accountGeneration',{get:()=>generation});
 let finishPicker!:()=>void;
 (launchImageLibrary as jest.Mock).mockImplementationOnce(()=>new Promise(resolve=>{
  finishPicker=()=>resolve({assets:[{uri:'file:///old.jpg',base64:'AAAA',fileSize:3}]});
 }));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());
 await act(async()=>button('选图片').props.onPress());
 // The credential can change before React receives the new account snapshot.
 generation++;
 await act(async()=>finishPicker());
 expect(f.session.imageUpload).not.toHaveBeenCalled();
});

test('completed attachments stay available after leaving and reopening the chat',async()=>{
 const f=fixture();
 const page=(active=true)=><ChatPage {...f} surface="interior" active={active}/>;
 const secondId='00000000-0000-0000-0000-000000000003';
 (f.session.imageUpload as jest.Mock).mockResolvedValueOnce(image).mockResolvedValueOnce({...image,id:secondId});
 await act(async()=>{mounted=Renderer.create(page());});
 await selectChatPhotos('AAAA','BBBB');
 await act(async()=>mounted!.update(page(false)));
 await act(async()=>mounted!.update(page()));
 await act(async()=>button('发送').props.onPress());
 expect(f.session.chatWrite).toHaveBeenCalledWith('/me/pet/chat',{text:'',surface:'interior',imageIds:[imageId,secondId]});
});

test('only the reopened chat can retry its failed attachment',async()=>{
 const f=fixture();
 const page=(active=true)=><ChatPage {...f} surface="interior" active={active}/>;
 (f.session.imageUpload as jest.Mock).mockRejectedValueOnce(Error('NETWORK'));
 await act(async()=>{mounted=Renderer.create(page());});
 await selectChatPhotos('AAAA');
 const oldRetry=button('重试上传').props.onPress;
 await act(async()=>mounted!.update(page(false)));
 await act(async()=>mounted!.update(page()));
 await act(async()=>oldRetry());
 expect(f.session.imageUpload).toHaveBeenCalledTimes(1);
 await act(async()=>button('重试上传').props.onPress());
 const calls=(f.session.imageUpload as jest.Mock).mock.calls;
 expect(calls).toEqual([['AAAA',calls[0][1]],['AAAA',calls[0][1]]]);
});

test('an uncertain upload retries with the same idempotency key; explicit drawing marks the request',async()=>{
 const f=fixture();(launchImageLibrary as jest.Mock).mockResolvedValueOnce({assets:[{uri:'file:///test.jpg',base64:'AAAA',fileSize:3}]});
 (f.session.imageUpload as jest.Mock).mockRejectedValueOnce(Error('NETWORK'));
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('选图片').props.onPress());expect(button('发送').props.disabled).toBe(true);
 await act(async()=>button('重试上传').props.onPress());
 const calls=(f.session.imageUpload as jest.Mock).mock.calls;expect(calls[0][1]).toBe(calls[1][1]);
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('画一张').props.onPress());
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('把照片画成水彩'));
 await act(async()=>button('发送绘图请求').props.onPress());
 expect(f.session.chatWrite).toHaveBeenCalledWith('/me/pet/chat',{text:'把照片画成水彩',surface:'interior',imageIds:[imageId],imageIntent:true});
});
test('camera refusal leaves normal text chat usable',async()=>{
 const f=fixture();(launchCamera as jest.Mock).mockResolvedValueOnce({errorCode:'permission'});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('拍照片').props.onPress());
 expect(JSON.stringify(mounted!.toJSON())).toContain('也可以继续文字聊天');
 await act(async()=>mounted!.root.findByType(TextInput).props.onChangeText('你好'));
 await act(async()=>button('发送').props.onPress());expect(f.session.chatWrite).toHaveBeenCalledWith('/me/pet/chat',{text:'你好',surface:'interior'});
});
test('a proposed image waits for confirmation and uncertain outcomes explain paid retry',async()=>{
 const f=fixture(),write=jest.fn(),job={id,origin:'proposal' as const,status:'proposed' as const,prompt:'海边的猫',referenceIds:[imageId],image:null,error:null,attempt:1};
 await act(async()=>{mounted=Renderer.create(<ImageTask session={f.session} job={job} busy={false} write={write}/>);});expect(write).not.toHaveBeenCalled();
 expect(button('好呀，画一张')).toBeDefined();expect(button('这次不画')).toBeDefined();
 await act(async()=>button('好呀，画一张').props.onPress());expect(write).toHaveBeenCalledWith(`/me/pet/images/${id}/confirm`);
 await act(async()=>mounted!.update(<ImageTask session={f.session} job={{...job,status:'unknown',error:'IMAGE_RESULT_UNKNOWN'}} busy={false} write={write}/>));
 expect(JSON.stringify(mounted!.toJSON())).toContain('重试可能再次计费');expect(button('重新生成图片')).toBeDefined();
 await act(async()=>mounted!.update(<ImageTask session={f.session} job={{...job,status:'failed',error:'PET_IMAGE_REFERENCE_UNAVAILABLE'}} busy={false} write={write}/>));
 expect(JSON.stringify(mounted!.toJSON())).toContain('宠物参考图暂不可用');expect(button('重新生成图片')).toBeDefined();
});
test.each(['success','failure'] as const)('empty album waits for the first read and distinguishes %s from no postcards',async outcome=>{
 const f=fixture();let finish!:()=>void;
 (f.session.chatRead as jest.Mock).mockImplementation(()=>new Promise((resolve,reject)=>{
  finish=()=>outcome==='success'?resolve({items:[],before:null}):reject(Error('NETWORK'));
 }));
 await act(async()=>{mounted=Renderer.create(<CollectionPage session={f.session} state={f.session.state}/>);});
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar',accessibilityLabel:'正在读取明信片'}).length).toBeGreaterThan(0);
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('第一张明信片');
 await act(async()=>{finish();});
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
 const output=JSON.stringify(mounted!.toJSON());
 expect(output).toContain(outcome==='success'?'第一张明信片':'明信片暂时未能同步');
 if(outcome==='failure')expect(output).not.toContain('第一张明信片');
});
test('a cached postcard is immediately usable while artwork refreshes',async()=>{
 const f=fixture();
 f.session.state.snapshot!.collection=[{itemId:'test_postcard_forest',quantity:1,firstCollectedAt:'2026-10-26T00:00:00Z'}];
 (f.session.chatRead as jest.Mock).mockImplementation(()=>new Promise(()=>{}));
 await act(async()=>{mounted=Renderer.create(<CollectionPage session={f.session} state={f.session.state}/>);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('按主题收藏');
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
});
test('a collected postcard updates its image independently of reward claims',async()=>{
 jest.useFakeTimers();const f=fixture();let ready=false;
 (f.session.chatRead as jest.Mock).mockImplementation(async()=>({items:[{tripId:id,destinationId:'test_forest',theme:'test_postcard_forest',createdAt:'2026-10-23T00:00:00Z',claimed:true,job:{id,origin:'postcard',status:ready?'completed':'submitted',prompt:'风景',image:ready?{...image,kind:'postcard'}:null,error:null,attempt:1}}],before:null}));
 await act(async()=>{mounted=Renderer.create(<PostcardPictures session={f.session}/>);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('旅行奖励已领取');ready=true;
 await act(async()=>{jest.advanceTimersByTime(1000);});
 expect(button('查看图片')).toBeDefined();expect(f.session.chatWrite).not.toHaveBeenCalled();
});
test('drawing shows remaining shared budget and its reset time without starting a job',async()=>{
 jest.useFakeTimers();const f=fixture();let usedFen=36;
 (f.session.chatRead as jest.Mock).mockImplementation(async()=>({enabled:true,limitFen:1000,usedFen,resetsAt:'2026-10-27T00:00:00Z'}));
 await act(async()=>{mounted=Renderer.create(<ImageBudget session={f.session}/>);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('9.64');expect(JSON.stringify(mounted!.toJSON())).toContain('重置');
 usedFen=1000;await act(async()=>{jest.advanceTimersByTime(30000);});
 expect(JSON.stringify(mounted!.toJSON())).toContain('0.00');expect(f.session.chatWrite).not.toHaveBeenCalled();
});
test('confirming an earlier proposal watches its SSE after it leaves the latest history page',async()=>{
 jest.useFakeTimers();const f=fixture();let status='proposed';
 const earlier=()=>({id,userText:'聊聊森林',reply:'想画一张吗',status:'completed',createdAt:'2026-10-23T00:00:00Z',error:null,memoryStatus:'ready',invitation:null,imageJob:{id,origin:'proposal',status,prompt:'森林里的猫',image:status==='completed'?image:null,error:null,attempt:1}});
 const latest={id:imageId,userText:'你好',reply:'你好呀',status:'completed',createdAt:'2026-10-24T00:00:00Z',error:null,memoryStatus:'ready',invitation:null};
 (f.session.chatRead as jest.Mock).mockImplementation(async(path:string)=>path.includes('/events')?{turn:earlier(),events:[],cursor:0}:{petId:id,turns:path.includes('?before=')?[earlier()]:[latest],before:path.includes('?before=')?null:imageId,chatEnabled:true,speechEnabled:false,imageEnabled:true});
 (f.session.chatWrite as jest.Mock).mockImplementation(async()=>{status='queued';f.store.resumeImage(id);return {id};});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('查看更早的消息').props.onPress());
 await act(async()=>button('好呀，画一张').props.onPress());
 expect(mounted!.root.findAllByProps({accessibilityLabel:'正在生成图片'}).length).toBeGreaterThan(0);expect(JSON.stringify(mounted!.toJSON())).not.toContain('排队中');
 expect(f.subscriptions.has(id)).toBe(true);status='completed';await act(async()=>{f.subscriptions.get(id)!.state({turn:earlier(),attempt:1,cursor:2,pending:{text:false,image:false,expression:false}} as never);});
 expect(button('查看图片')).toBeDefined();expect(button('好呀，画一张')).toBeUndefined();expect(f.session.getChatSnapshot().entries.find(entry=>entry.id===id)?.turn?.imageJob?.status).toBe('completed');
 expect(f.session.chatWrite).toHaveBeenCalledTimes(1);
});
test('return postcard uses the claimed trip even when a newer postcard shares its theme',async()=>{
 const f=fixture(),otherImage='00000000-0000-0000-0000-000000000003';
 const postcard=(tripId:string,assetId:string)=>({tripId,destinationId:'test_forest',theme:'test_postcard_forest',createdAt:'2026-10-26T00:00:00Z',claimed:true,job:{id:tripId,origin:'postcard',status:'completed',prompt:'森林',image:{...image,id:assetId,kind:'postcard'},error:null,attempt:1}});
 (f.session.chatRead as jest.Mock).mockResolvedValue({items:[postcard(imageId,otherImage),postcard(id,imageId)],before:null});
 f.session.imageSource=jest.fn(()=>({uri:'https://example.test/image',headers:{Authorization:'Bearer synthetic'},cache:'reload' as const}));
 await act(async()=>{mounted=Renderer.create(<PostcardPictures session={f.session} theme="test_postcard_forest" tripId={id} latest/>);});
 expect(f.session.imageSource).toHaveBeenCalledWith(imageId);expect(f.session.imageSource).not.toHaveBeenCalledWith(otherImage);
});

test('each trip opens its own original, including a second trip of the same theme on an older page',async()=>{
 const f=fixture(),onSelect=jest.fn(),olderId='00000000-0000-4000-9000-000000000003';
 const card=(tripId:string,assetId:string,date:string)=>({tripId,destinationId:'test_forest',theme:'test_postcard_forest',createdAt:date,claimed:true,job:{id:tripId,origin:'postcard',status:'completed',prompt:'',image:{...image,id:assetId,kind:'postcard'},error:null,attempt:1}});
 const recent=card(id,imageId,'2026-11-06T09:00:00Z'),old=card(olderId,id,'2026-11-01T09:00:00Z');
 (f.session.chatRead as jest.Mock).mockImplementation(async(path:string)=>path.includes('before=')?{items:[old],before:null}:{items:[recent],before:id});
 f.session.imageSource=jest.fn((assetId,preview=true)=>({uri:'https://example.test/'+assetId+'?preview='+preview,headers:{Authorization:'Bearer synthetic'},cache:'reload' as const}));
 await act(async()=>{mounted=Renderer.create(<CollectionPage session={f.session} state={f.session.state} onSelect={onSelect}/>);});
 await act(async()=>button('打开林间来信，出行日期 2026年11月6日').props.onPress());
 expect(onSelect.mock.lastCall[0].card).toEqual(recent);
 await act(async()=>button('查看更多明信片').props.onPress());
 expect(f.session.chatRead).toHaveBeenCalledWith('/me/postcards?before='+id);
 expect(button('打开林间来信，出行日期 2026年11月6日')).toBeDefined();
 await act(async()=>button('打开林间来信，出行日期 2026年11月1日').props.onPress());
 const selected:MailboxSelection=onSelect.mock.lastCall[0];
 expect(selected).toMatchObject({kind:'trip',card:old});
 (f.session.imageSource as jest.Mock).mockClear();
 await act(async()=>mounted!.update(<DetailPage session={f.session} selection={selected}/>));
 expect(f.session.imageSource).toHaveBeenCalledWith(id,false);
 expect(f.session.imageSource).not.toHaveBeenCalledWith(imageId,false);
 expect(JSON.stringify(mounted!.toJSON())).toContain('2026年11月1日');
 const painting=mounted!.root.findAllByType(Image).find(node=>node.props.source?.uri?.includes('?preview=false'))!;
 await act(async()=>painting.props.onError());
 expect(mounted!.root.findAllByType(Image).map(node=>node.props.source)).toContain(require('../../../assets/ui/washi-v2/forest.png'));
 expect(f.session.chatWrite).not.toHaveBeenCalled();
});

test('only unresolved theme totals are shown separately once trip history is exhausted',async()=>{
 const f=fixture(), name='test_postcard_forest', createdAt='2026-11-06T08:00:00Z';
 f.session.state.snapshot!.collection=[{itemId:name,firstCollectedAt:createdAt,quantity:1},{itemId:'test_postcard_stream',firstCollectedAt:createdAt,quantity:4}];
 const travel={tripId:id,theme:name,claimed:true,destinationId:'test_forest',createdAt,job:{id,origin:'postcard',status:'fallback',prompt:'',image:null,error:null,attempt:1}};
 (f.session.chatRead as jest.Mock).mockImplementation(async(path:string)=>path.includes('before=')?{items:[],before:null}:{items:[travel],before:id});
 await act(async()=>{mounted=Renderer.create(<CollectionPage session={f.session} state={f.session.state}/>);});
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('按主题收藏');
 await act(async()=>button('查看更多明信片').props.onPress());
 expect(JSON.stringify(mounted!.toJSON())).toContain('按主题收藏');
 expect(button('打开溪边的午后，首次收藏 2026年11月6日 · 4 份')).toBeDefined();
 expect(button('打开林间来信，首次收藏 2026年11月6日')).toBeUndefined();
 expect(button('打开溪边的午后，出行日期 2026年11月6日')).toBeUndefined();
});

test('attachment thumbnails sit inside the shared composer above the text input',async()=>{
 const f=fixture();(launchImageLibrary as jest.Mock).mockResolvedValueOnce({assets:[{uri:'file:///test.jpg',base64:'AAAA',fileSize:3}]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('选图片').props.onPress());
 const composer=mounted!.root.findByProps({testID:'chat-composer'});
 expect(composer.findAllByProps({accessibilityLabel:'待发送图片'}).length).toBeGreaterThan(0);
 expect(composer.findAllByType(TextInput)).toHaveLength(1);
});

test('saving a generated image prevents duplicate saves and allows retry after refusal',async()=>{
 const f=fixture();let reject!:(error:Error)=>void;
 f.session.saveImage=jest.fn(()=>new Promise<void>((_resolve,fail)=>{reject=fail;}));
 const job={id,origin:'request' as const,status:'completed' as const,prompt:'小猫',image:{...image,kind:'chat' as const},error:null,attempt:1};
 await act(async()=>{mounted=Renderer.create(<ImageTask session={f.session} job={job} busy={false} write={()=>{}}/>);});
 await act(async()=>button('查看图片').props.onPress());
 await act(async()=>{button('下载图片').props.onPress();button('下载图片').props.onPress();});
 expect(f.session.saveImage).toHaveBeenCalledTimes(1);
 expect(button('下载图片').props.disabled).toBe(true);
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar',accessibilityLabel:'正在保存图片'}).length).toBeGreaterThan(0);
 await act(async()=>reject(Error('PHOTO_PERMISSION_DENIED')));
 expect(button('下载图片').props.disabled).toBe(false);
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
 expect(button('打开系统设置')).toBeDefined();
 const settings=jest.spyOn(Linking,'openSettings').mockResolvedValue();
 await act(async()=>button('打开系统设置').props.onPress());expect(settings).toHaveBeenCalledTimes(1);settings.mockRestore();
 f.session.saveImage=jest.fn(async()=>{});
 await act(async()=>button('下载图片').props.onPress());expect(JSON.stringify(mounted!.toJSON())).toContain('已保存到相册');
});

test('late save feedback is discarded when the account changes',async()=>{
 const f=fixture();let release!:()=>void;f.session.saveImage=jest.fn(()=>new Promise<void>(resolve=>{release=resolve;}));
 const job={id,origin:'request' as const,status:'completed' as const,prompt:'小猫',image:{...image,kind:'chat' as const},error:null,attempt:1};
 await act(async()=>{mounted=Renderer.create(<ImageTask session={f.session} job={job} busy={false} write={()=>{}}/>);});
 await act(async()=>button('查看图片').props.onPress());await act(async()=>button('下载图片').props.onPress());
 f.session.state.account!.id='another-account';
 await act(async()=>{release();});expect(JSON.stringify(mounted!.toJSON())).not.toContain('已保存到相册');
});

test('full-screen image pinch zoom stays within one to four times its fitted size',async()=>{
 const create=jest.spyOn(PanResponder,'create'),f=fixture();
 const job={id,origin:'request' as const,status:'completed' as const,prompt:'小猫',image:{...image,kind:'chat' as const},error:null,attempt:1};
 await act(async()=>{mounted=Renderer.create(<ImageTask session={f.session} job={job} busy={false} write={()=>{}}/>);});
 await act(async()=>button('查看图片').props.onPress());
 const original=mounted!.root.findByProps({accessibilityLabel:'图片原图，可双指缩放'});
 await act(async()=>original.props.onLoadStart());
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar',accessibilityLabel:'正在读取原图'}).length).toBeGreaterThan(0);
 await act(async()=>original.props.onLoadEnd());
 expect(mounted!.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
 await act(async()=>mounted!.root.findByProps({testID:'image-zoom'}).props.onLayout({nativeEvent:{layout:{x:0,y:0,width:300,height:600}}}));
 const handlers=create.mock.calls.at(-1)![0],gesture={dx:0,dy:0} as any;
 const pinch=(distance:number)=>({nativeEvent:{touches:[{pageX:0,pageY:0},{pageX:distance,pageY:0}]}} as any);
 await act(async()=>{handlers.onPanResponderGrant?.(pinch(100),gesture);handlers.onPanResponderMove?.(pinch(100),gesture);handlers.onPanResponderMove?.(pinch(200),gesture);});
 const scale=()=>StyleSheet.flatten(mounted!.root.findByProps({accessibilityLabel:'图片原图，可双指缩放'}).props.style).transform.at(-1).scale;
 expect(scale()).toBe(2);await act(async()=>handlers.onPanResponderMove?.(pinch(10000),gesture));expect(scale()).toBe(4);
 await act(async()=>handlers.onPanResponderMove?.(pinch(1),gesture));expect(scale()).toBe(1);create.mockRestore();
});

test('uploaded attachment previews use the authenticated server thumbnail and show load failures',async()=>{
 const f=fixture();f.session.imageSource=jest.fn(()=>({uri:'https://example.test/owned-thumbnail',headers:{Authorization:'Bearer synthetic'},cache:'reload' as const}));
 (launchImageLibrary as jest.Mock).mockResolvedValueOnce({assets:[{uri:'file:///temporary-picker.jpg',base64:'AAAA',fileSize:3}]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('选图片').props.onPress());
 const preview=mounted!.root.findByProps({accessibilityLabel:'待发送图片'});expect(preview.props.source.uri).toBe('https://example.test/owned-thumbnail');
 await act(async()=>preview.props.onError());expect(JSON.stringify(mounted!.toJSON())).toContain('预览暂不可用');
 expect(button('发送').props.disabled).toBe(false);
});

test('stale local preview errors cannot cover an uploaded thumbnail and a later load clears same-batch errors',async()=>{
 const f=fixture();let uploaded!:(value:typeof image)=>void;f.session.imageUpload=jest.fn(()=>new Promise(resolve=>{uploaded=resolve;}));
 (launchImageLibrary as jest.Mock).mockResolvedValueOnce({assets:[{uri:'file:///temporary-picker.jpg',base64:'AAAA',fileSize:3}]});
 await act(async()=>{mounted=Renderer.create(<ChatPage {...f} surface="interior"/>);});
 await act(async()=>button('添加图片').props.onPress());await act(async()=>button('选图片').props.onPress());
 const localError=mounted!.root.findByProps({accessibilityLabel:'待发送图片'}).props.onError;
 await act(async()=>uploaded(image));
 await act(async()=>localError({nativeEvent:{error:'cancelled old local request'}}));
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('预览暂不可用');
 const handlers=mounted!.root.findByProps({accessibilityLabel:'待发送图片'}).props;
 await act(async()=>{handlers.onError({nativeEvent:{error:'temporary failure'}});handlers.onLoad();});
 expect(JSON.stringify(mounted!.toJSON())).not.toContain('预览暂不可用');
});
