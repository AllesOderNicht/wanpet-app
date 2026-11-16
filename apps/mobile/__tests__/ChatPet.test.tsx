import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import {AccessibilityInfo,AppState,Image,StyleSheet,type AppStateStatus} from 'react-native';
import {ChatPet} from '../src/components/chat/ChatPet';
import {PanelContext} from '../src/screens/shared';
import type {Session} from '../src/session/Session';
import {CHAT_EXPRESSION_BUILTINS} from '../../../packages/contracts/src/index';
const id='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
beforeEach(()=>{AppState.currentState='active';jest.spyOn(AppState,'addEventListener').mockReturnValue({remove:jest.fn()});});
afterEach(()=>jest.restoreAllMocks());
test('remote facial frames preload once before timed playback, keeping a fixed pet anchor',async()=>{
 jest.useFakeTimers();let tree:Renderer.ReactTestRenderer|undefined;
 const session={imageSource:jest.fn((value:string)=>({uri:`https://example.test/${value}`,headers:{Authorization:'Bearer synthetic'},cache:'reload'}))} as unknown as Session;
 const expression={id:'custom-face',key:'shy',label:'害羞',frames:[id,other].map(value=>({id:value,width:256,height:256,kind:'chat' as const})),frameDurationsMs:[400,120]};
 try{
  await act(async()=>{tree=Renderer.create(<ChatPet session={session} expression={expression}/>);});
  const images=()=>tree!.root.findAllByType(Image).filter(n=>!!n.props.source.uri);
  expect(images()).toHaveLength(2);expect(images().every(n=>StyleSheet.flatten(n.props.style).opacity===0)).toBe(true);
  await act(async()=>images()[0].props.onLoad());
  expect(images().every(n=>StyleSheet.flatten(n.props.style).opacity===0)).toBe(true);
  await act(async()=>images()[1].props.onLoad());
  expect(StyleSheet.flatten(images()[0].props.style).opacity).toBe(1);
  await act(async()=>{jest.advanceTimersByTime(400);});
  expect(StyleSheet.flatten(images()[1].props.style).opacity).toBe(1);
  expect(session.imageSource).toHaveBeenCalledTimes(2);
  expect(StyleSheet.flatten(tree!.root.findByProps({pointerEvents:'none'}).props.style).transform).toBeUndefined();
 }finally{await act(async()=>tree?.unmount());jest.useRealTimers();}
});

const happy={id:'happy',key:'happy',label:'开心',frames:[],frameDurationsMs:[]};
const custom=(start:number)=>({id:`custom-${start}`,key:'custom.curious',label:'好奇',frames:Array.from({length:4},(_,i)=>({id:`00000000-0000-0000-0000-${String(start+i).padStart(12,'0')}`,width:256,height:256,kind:'chat' as const})),frameDurationsMs:[400,120,120,120]});
const source=(value:string)=>({uri:`https://example.test/${value}`,headers:{Authorization:'Bearer synthetic'},cache:'reload' as const});
test('a pending or failed custom face keeps the previous ready expression playing',async()=>{
 jest.useFakeTimers();let tree:Renderer.ReactTestRenderer|undefined;
 const session={imageSource:jest.fn(source)} as unknown as Session,a=custom(10),b=custom(20);
 try{
  await act(async()=>{tree=Renderer.create(<ChatPet session={session} expression={happy}/>);});
  const visible=()=>tree!.root.findAllByType(Image).find(node=>(StyleSheet.flatten(node.props.style).opacity??1)===1)!;
  await act(async()=>tree!.update(<ChatPet session={session} expression={a}/>));
  const pending=tree!.root.findAllByType(Image).filter(node=>!!node.props.source.uri);
  await act(async()=>{pending[0].props.onLoad();pending[1].props.onLoad();jest.advanceTimersByTime(2200);});
  expect(visible().props.source.testUri).toContain('happy.gif');
  await act(async()=>{pending[2].props.onLoad();pending[3].props.onLoad();});
  expect(visible().props.source.uri).toContain(a.frames[0].id);
  await act(async()=>tree!.update(<ChatPet session={session} expression={b}/>));
  const next=tree!.root.findAllByType(Image).filter(node=>b.frames.some(frame=>node.props.source.uri?.includes(frame.id)));
  await act(async()=>{next[0].props.onLoad();next[1].props.onError();next[2].props.onLoad();next[3].props.onLoad();jest.advanceTimersByTime(400);});
  expect(visible().props.source.uri).toContain(a.frames[1].id);
 }finally{await act(async()=>tree?.unmount());jest.useRealTimers();}
});
test('late downloads cannot overtake a newer custom expression target',async()=>{
 let tree:Renderer.ReactTestRenderer|undefined;const session={imageSource:jest.fn(source)} as unknown as Session,a=custom(30),b=custom(40),c=custom(50);
 try{
  await act(async()=>{tree=Renderer.create(<ChatPet session={session} expression={happy}/>);});
  const visible=()=>tree!.root.findAllByType(Image).find(node=>(StyleSheet.flatten(node.props.style).opacity??1)===1)!;
  await act(async()=>tree!.update(<ChatPet session={session} expression={a}/>));
  const old=tree!.root.findAllByType(Image).filter(node=>!!node.props.source.uri).map(node=>node.props.onLoad);
  await act(async()=>tree!.update(<ChatPet session={session} expression={b}/>));
  const next=tree!.root.findAllByType(Image).filter(node=>!!node.props.source.uri).map(node=>node.props.onLoad);
  await act(async()=>old.forEach(load=>load()));
  expect(visible().props.source.testUri).toContain('happy.gif');
  await act(async()=>next.forEach(load=>load()));
  expect(visible().props.source.uri).toContain(b.frames[0].id);
  await act(async()=>tree!.update(<ChatPet session={session} expression={c}/>));
  const latest=tree!.root.findAllByType(Image).filter(node=>c.frames.some(frame=>node.props.source.uri?.includes(frame.id))).map(node=>node.props.onLoad);
  await act(async()=>latest.forEach(load=>load()));
  await act(async()=>{old.forEach(load=>load());next.forEach(load=>load());});
  expect(visible().props.source.uri).toContain(c.frames[0].id);
 }finally{await act(async()=>tree?.unmount());}
});

test('facial animation pauses in the background and resumes without replaying elapsed frames',async()=>{
 jest.useFakeTimers();const listeners:Array<(state:AppStateStatus)=>void>=[];
 const events=jest.spyOn(AppState,'addEventListener').mockImplementation((_,listener)=>{listeners.push(listener);return {remove:jest.fn()};});
 let tree:Renderer.ReactTestRenderer|undefined;const session={imageSource:jest.fn(source)} as unknown as Session;
 try{
  await act(async()=>{tree=Renderer.create(<ChatPet session={session} expression={happy}/>);});
  const visible=()=>tree!.root.findAllByType(Image).find(node=>(StyleSheet.flatten(node.props.style).opacity??1)===1)!;
  await act(async()=>{jest.advanceTimersByTime(2200);});
  expect(visible().props.source.testUri).toContain('happy.gif');
  await act(async()=>listeners.forEach(listener=>listener('background')));
  await act(async()=>{jest.advanceTimersByTime(10000);});
  expect(visible().props.source.testUri).toContain('posters/happy.png');
  await act(async()=>listeners.forEach(listener=>listener('active')));
  await act(async()=>{jest.advanceTimersByTime(2200);});
  expect(visible().props.source.testUri).toContain('happy.gif');
 }finally{await act(async()=>tree?.unmount());events.mockRestore();jest.useRealTimers();}
});


test.each(Object.keys(CHAT_EXPRESSION_BUILTINS))('packaged %s face selects a native GIF and a matching poster',async key=>{
 let tree:Renderer.ReactTestRenderer|undefined;
 const session={imageSource:jest.fn(source)} as unknown as Session;
 const face=(active:boolean,reduced:boolean)=> <PanelContext.Provider value={{maxHeight:660,reduced}}>
  <ChatPet session={session} active={active} expression={key==='calm'?undefined:{id:key,key,label:key,frames:[],frameDurationsMs:[]}}/>
 </PanelContext.Provider>;
 const image=()=>tree!.root.findByType(Image);
 try{
  await act(async()=>{tree=Renderer.create(face(true,false));});
  expect(image().props.source.testUri).toContain(`chat-pet-gifs/${key}.gif`);
  expect(StyleSheet.flatten(tree!.root.findByProps({pointerEvents:'none'}).props.style)).toMatchObject({width:72,height:62,left:14,top:-52});
  await act(async()=>tree!.update(face(false,false)));
  expect(image().props.source.testUri).toContain(`posters/${key}.png`);
  await act(async()=>tree!.update(face(true,true)));
  expect(image().props.source.testUri).toContain(`posters/${key}.png`);
  await act(async()=>tree!.update(face(true,false)));
  expect(image().props.source.testUri).toContain(`chat-pet-gifs/${key}.gif`);
  await act(async()=>image().props.onError());
  expect(image().props.source.testUri).toContain(`posters/${key}.png`);
  expect(session.imageSource).not.toHaveBeenCalled();
 }finally{await act(async()=>tree?.unmount());}
});


test('cold start keeps the poster until the operating system allows motion',async()=>{
 let select!:(value:boolean)=>void;
 jest.spyOn(AccessibilityInfo,'isReduceMotionEnabled').mockReturnValue(new Promise(resolve=>{select=resolve;}));
 const session={imageSource:jest.fn(source)} as unknown as Session;
 let tree:Renderer.ReactTestRenderer|undefined;
 try{
  await act(async()=>{tree=Renderer.create(<ChatPet session={session}/>);});
  expect(tree!.root.findByType(Image).props.source.testUri).toContain('posters/calm.png');
  await act(async()=>select(false));
  expect(tree!.root.findByType(Image).props.source.testUri).toContain('chat-pet-gifs/calm.gif');
 }finally{await act(async()=>tree?.unmount());}
});
