import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import {TextInput} from 'react-native';
import type {CatLifeView,PetProfileView} from '../../../packages/contracts/src/index';
import {CatLifePage} from '../src/screens/CatLifePage';
import {PetProfilePage} from '../src/screens/PetProfilePage';

const id='00000000-0000-0000-0000-000000000001';
const profile:PetProfileView={petId:id,revision:7,nickname:'小丸',speciesId:'calico',description:'爱晒太阳',voice:'gentle',temperament:{curiosity:.37,sociability:.5,sensitivity:.7},updatedAt:'2026-10-29T00:00:00Z'};
const life:CatLifeView={petId:id,revision:8,serverNow:profile.updatedAt,temperament:profile.temperament,needs:{hunger:.3,fatigue:.2,stimulation:.5,alertness:.1},preferences:{sunny:.5,shelter:.5,food:.5,nearby:.5},cushion:'shelter',automatic:true,intent:null,memories:[],decisionSource:'rules',version:2,body:{thirst:.4,bowel:.3,cleanliness:.8},mood:{label:'relaxed',pleasure:.8,energy:.9,safety:.9},facilities:{food:{portions:1,reservedBy:null},water:{portions:2,reservedBy:null},toilet:{cleanliness:.5,uses:2},reading:{bookId:'book',sessions:1}},profile,activities:[{id:'read',label:'看绘本',spot:'reading',available:true,reason:null},{id:'toilet',label:'上厕所',spot:'toilet',available:true,reason:null}]};
const mounted:Renderer.ReactTestRenderer[]=[];
async function render(node:React.ReactElement){let tree!:Renderer.ReactTestRenderer;await act(async()=>{tree=Renderer.create(node);});mounted.push(tree);return tree;}
const button=(tree:Renderer.ReactTestRenderer,label:string)=>tree.root.findAll(n=>n.props.accessibilityLabel===label&&typeof n.props.onPress==='function')[0];
const field=(tree:Renderer.ReactTestRenderer,label:string)=>tree.root.findAllByType(TextInput).find(n=>n.props.accessibilityLabel===label)!;
afterEach(async()=>{await act(async()=>mounted.splice(0).forEach(tree=>tree.unmount()));});

test('care dispatches distinct sources and available activities without inventing new stock',async()=>{
 const onCare=jest.fn(),onInvite=jest.fn();const tree=await render(<CatLifePage life={life} close={()=>{}} onCushion={()=>{}} onCare={onCare} onInvite={onInvite}/>);
 for(const label of ['添一份基础口粮','用一份背包食物','添满清水','清理猫砂盆','邀请它看绘本','邀请它上厕所'])await act(async()=>button(tree,label).props.onPress());
 expect(onCare.mock.calls).toEqual([['feed','basic'],['feed','inventory'],['refill_water','basic'],['clean_toilet','basic']]);
 expect(onInvite.mock.calls).toEqual([['read'],['toilet']]);expect(JSON.stringify(tree.toJSON())).toContain('食盆里还有 1 份');
 expect(JSON.stringify(tree.toJSON())).toContain('饱腹度');expect(JSON.stringify(tree.toJSON())).toContain('70%');
});
test('full bowls, occupied toilet, unavailable activities, busy state and missing records disable their controls',async()=>{
 const full:CatLifeView={...life,intent:{id,activity:'toilet',spot:'toilet',surface:'interior',startedAt:profile.updatedAt,durationSeconds:30},facilities:{...life.facilities!,food:{portions:3,reservedBy:null},water:{portions:3,reservedBy:null}},activities:[{id:'read',label:'看绘本',spot:'reading',available:false,reason:'先安静休息一会儿'}]};
 const props={close:()=>{},onCushion:()=>{},onCare:jest.fn(),onInvite:jest.fn()};const tree=await render(<CatLifePage {...props} life={full}/>);
 for(const label of ['添一份基础口粮','用一份背包食物','添满清水','清理猫砂盆','邀请它看绘本'])expect(button(tree,label).props.disabled).toBe(true);
 expect(JSON.stringify(tree.toJSON())).toContain('先安静休息一会儿');
 await act(async()=>tree.update(<CatLifePage {...props} life={life} busy/>));expect(button(tree,'邀请它看绘本').props.disabled).toBe(true);expect(button(tree,'把软垫放到亮处').props.disabled).toBe(true);
 const legacy={...life,body:undefined,facilities:undefined,activities:undefined};await act(async()=>tree.update(<CatLifePage {...props} life={legacy}/>));
 expect(button(tree,'添一份基础口粮').props.disabled).toBe(true);expect(JSON.stringify(tree.toJSON())).toContain('食盆的份数还没更新');expect(JSON.stringify(tree.toJSON())).not.toContain('食盆里还有 0 份');
});
test('profile offers conversation instead of nickname or personality forms',async()=>{
 const onSave=jest.fn(),onChat=jest.fn();const tree=await render(<PetProfilePage profile={profile} onSave={onSave} onChat={onChat} close={()=>{}}/>);
 expect(tree.root.findAllByType(TextInput)).toHaveLength(0);expect(JSON.stringify(tree.toJSON())).toContain('小丸');
 await act(async()=>button(tree,'在聊天里认识它').props.onPress());expect(onChat).toHaveBeenCalledTimes(1);expect(onSave).not.toHaveBeenCalled();
});
