import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {TextInput} from 'react-native';
import type {LifeEventCard, PetLifetimeView} from '../../../packages/contracts/src/index';
import {LifeEventsPage} from '../src/screens/LifeEventsPage';
import {MemoryPage} from '../src/screens/ChatPage';
import {BirthPage} from '../src/screens/BirthPage';
import {LifetimePage} from '../src/screens/LifetimePage';
import {PanelContext} from '../src/components/PanelContext';
import type {Session} from '../src/session/Session';
import type {PlatformBridge} from '../src/session/platform';
const id = '00000000-0000-4000-8000-000000000001';
const time = '2026-11-25T00:00:00.000Z';
const event: LifeEventCard = {id, revision:1,status:'open',subject:'它守在毯子旁边',currentState:'蜷在门口',expectedDuration:'到今晚',possibleImpact:'可能熟悉新家',content:'箱子已经收好，它把毯子拖过来。',createdAt:time,expiresAt:'2026-11-26T00:00:00.000Z',options:[{id:'stay',label:'陪它坐一会儿'},{id:'pack',label:'一起收拾'}],outcome:null};
const life: PetLifetimeView = {petId:id,origin:'birth',bornAt:time,birthTimezone:'Asia/Shanghai',birthPillars:null,anniversaryAt:'2027-11-25T00:00:00.000Z',serverNow:time,month:1,stage:'infant',diedAt:null,deathReason:null,health:100,fullness:90,portions:4,inventoryFood:2,nextForageAt:null,nextTendAt:null,months:[{month:1,stage:'infant',startedAt:time}]};
const trees: Renderer.ReactTestRenderer[]=[];
afterEach(async()=>{await act(async()=>{trees.splice(0).forEach(t=>t.unmount());});});
const mockSession = (fields:Record<string,unknown>={}) => ({state:{account:{id},online:true,snapshot:{pet:{id,nickname:'苔团'}},eventCards:[event],...fields},respondLifeEvent:jest.fn(async()=>{}),submitBirth:jest.fn(async()=>{}),lifetimeCare:jest.fn(async()=>{})});
async function show(ui:React.ReactNode){
 let tree!:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<PanelContext.Provider value={{notice:null,fullScreen:true,sheet:false,reduced:true,maxHeight:760}}>{ui}</PanelContext.Provider>);});
 trees.push(tree);return tree;
}
function button(tree:Renderer.ReactTestRenderer,label:string){return tree.root.findAll(n=>n.props.accessibilityLabel===label && typeof n.props.onPress==='function')[0];}
test('text-only birth waits for input and submits the same description to the individual pet endpoint',async()=>{
 const session=mockSession({birth:{status:'empty',error:null,petId:null}});
 const tree=await show(<BirthPage session={session as unknown as Session} platform={{} as PlatformBridge}/>);
 expect(button(tree,'迎接我的幼宠').props.accessibilityState.disabled).toBe(true);
 const field=tree.root.findByType(TextInput);
 await act(async()=>field.props.onChangeText('一只白耳朵的小兽'));
 const submit=tree.root.findAll(n=>n.props.primary&&typeof n.props.onPress==='function')[0];
 await act(async()=>submit.props.onPress());
 expect(session.submitBirth).toHaveBeenCalledWith(expect.objectContaining({text:'一只白耳朵的小兽',imageIds:[]}));
});
test('an invalid motion sheet retries the existing birth with its saved portrait',async()=>{
 const session=mockSession({birth:{status:'failed',error:'ART_INVALID_FRAMES',petId:id}});
 const tree=await show(<BirthPage session={session as unknown as Session} platform={{} as PlatformBridge}/>);
 expect(JSON.stringify(tree.toJSON())).toContain('它的肖像已保存');
 await act(async()=>button(tree,'重绘动作').props.onPress());
 expect(session.submitBirth.mock.calls).toEqual([[]]);
});
test('an unconfirmed image purchase can check progress without ordering again',async()=>{
 const session={...mockSession({birth:{status:'failed',error:'ART_UPSTREAM_UNKNOWN',petId:id}}),refresh:jest.fn()};
 const tree=await show(<BirthPage session={session as unknown as Session} platform={{} as PlatformBridge}/>);
 await act(async()=>button(tree,'查看绘制进度').props.onPress());
 expect(session.refresh).toHaveBeenCalledTimes(1);
 expect(session.submitBirth).not.toHaveBeenCalled();
});
test('event options, free response and previous outcome each reflect the event lifecycle',async()=>{
 const session=mockSession(), tree=await show(<LifeEventsPage session={session as unknown as Session} initialId={id} onSelect={()=>{}}/>);
 expect(button(tree,'陪它坐一会儿')).toBeDefined();
 await act(async()=>button(tree,'我想这样做…').props.onPress());
 await act(async()=>tree.root.findByType(TextInput).props.onChangeText('把毯子铺在后座'));
 await act(async()=>button(tree,'送出回应').props.onPress());
 expect(session.respondLifeEvent).toHaveBeenCalledWith(event,{text:'把毯子铺在后座'});
 const done=mockSession({eventCards:[{...event,status:'resolved',outcome:{actor:'pet',source:'rules',effect:'none',response:null,reaction:'它把毯子藏进了箱子。',at:time}}]});
 const history=await show(<LifeEventsPage session={done as unknown as Session} initialId={id} historyOnly onSelect={()=>{}}/>);
 expect(JSON.stringify(history.toJSON())).toContain('它把毯子藏进了箱子。'); expect(button(history,'一起收拾')).toBeUndefined();
});
test('memorial retains history and photos and removes all care actions',async()=>{
 const session=mockSession({lifetime:{...life,diedAt:time,deathReason:'old_age'}}),events=jest.fn();
 const tree=await show(<LifetimePage session={session as unknown as Session} events={events} photos={()=>{}} chat={()=>{}} memories={()=>{}}/>);
 expect(button(tree,'照护它')).toBeUndefined(); expect(button(tree,'翻开相册')).toBeDefined();
 await act(async()=>button(tree,'翻看共同经历').props.onPress());expect(events).toHaveBeenCalledTimes(1);
});

test('tending is available only when the pet needs it and the cooldown has elapsed', async () => {
 const page = (lifetime: PetLifetimeView) => <LifetimePage session={mockSession({lifetime}) as unknown as Session}
   events={()=>{}} photos={()=>{}} chat={()=>{}} memories={()=>{}}/>;
 const healthy = await show(page(life));
 expect(button(healthy, '照护它').props.accessibilityState.disabled).toBe(true);
 const injured = await show(page({...life, health: 65}));
 expect(button(injured, '照护它').props.accessibilityState.disabled).toBe(false);
 const waiting = await show(page({...life, health: 95, nextTendAt: '2026-11-25T06:00:00.000Z'}));
 expect(button(waiting, '照护它').props.accessibilityState.disabled).toBe(true);
});

test('an event memory can be corrected directly from the memorial',async()=>{
 const session={...mockSession(),chatRead:jest.fn(async()=>({status:'ready',items:[{id,sourceEventId:id,revision:3,sourceTurnId:null,text:'以前的描述',updatedAt:time}]})),chatWrite:jest.fn(async()=>({changed:true}))};
 const tree=await show(<MemoryPage session={session as unknown as Session} close={()=>{}}/>);
 await act(async()=>button(tree,'更正记忆').props.onPress());
 await act(async()=>tree.root.findByType(TextInput).props.onChangeText('后来它自己找到了毯子'));
 await act(async()=>button(tree,'保存更正').props.onPress());
 expect(session.chatWrite).toHaveBeenCalledWith('/me/pet/memories/'+id+'/update',{expectedRevision:3,text:'后来它自己找到了毯子'});
 expect(session.chatRead).toHaveBeenCalledTimes(2);
});
