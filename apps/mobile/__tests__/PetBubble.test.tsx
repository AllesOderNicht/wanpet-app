import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import {ScrollView,StyleSheet} from 'react-native';
import {PetBubble,bubblePosition} from '../src/components/PetBubble';
const anchor={type:'pet_anchor' as const,surface:'interior' as const,visible:true,x:.3,y:.6,width:.4,height:.2};
test('bubble stays in usable screen space above or below the actual pet',()=>{
 const above=bubblePosition(anchor,390,844,268,120,120,120);expect(above.below).toBe(false);expect(above.top+120).toBeLessThan(anchor.y*844);expect(above.left).toBeGreaterThanOrEqual(16);
 const below=bubblePosition({...anchor,y:.1},390,844,268,120,120,120);expect(below.below).toBe(true);expect(below.top).toBeGreaterThanOrEqual(120);expect(below.top+120).toBeLessThanOrEqual(724);
 const edge=bubblePosition({...anchor,x:.9},320,700,288,200,80,100);expect(edge.left).toBe(16);expect(edge.tail).toBeLessThanOrEqual(242);
 const tall=bubblePosition(anchor,390,844,268,400,247,114);expect(tall.below).toBe(false);expect(tall.maxHeight).toBe(241);expect(tall.top+tall.maxHeight).toBeLessThan(anchor.y*844);
});
test('thoughts have native text and separate accessible open and close controls',async()=>{
 const open=jest.fn(),close=jest.fn();let tree:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<PetBubble utterance={{id:'test',mode:'thought',text:'阳光暖暖的。',createdAt:'2026-10-31T00:00:00Z'}} anchor={anchor} top={100} bottom={100} onOpen={open} onClose={close}/>);});
 const button=(label:string)=>tree!.root.findAll(n=>n.props.accessibilityLabel===label&&typeof n.props.onPress==='function')[0];
 const host=tree!.root.findByProps({testID:'pet-bubble'});
 expect(host.props.pointerEvents).toBe('box-none');expect(StyleSheet.flatten(host.props.style).width).toBeLessThan(390);
 await act(async()=>button('它心里想：阳光暖暖的。').props.onPress());await act(async()=>button('收起宠物气泡').props.onPress());expect(open).toHaveBeenCalledTimes(1);expect(close).toHaveBeenCalledTimes(1);expect(StyleSheet.flatten(button('收起宠物气泡').props.style({pressed:false})).width).toBe(48);
 await act(async()=>tree!.unmount());
});

test('a replacement bubble gets a new native scroll surface',async()=>{
 let tree:Renderer.ReactTestRenderer;const props={anchor,top:100,bottom:100,onOpen:()=>{},onClose:()=>{}};
 await act(async()=>{tree=Renderer.create(<PetBubble {...props} utterance={{id:'first',mode:'thought',text:'阳光暖暖的。',createdAt:'2026-10-31T00:00:00Z'}}/>);});
 const first=tree!.root.findByType(ScrollView);
 await act(async()=>tree!.update(<PetBubble {...props} utterance={{id:'second',mode:'question',text:'今天想去哪里？',createdAt:'2026-10-31T00:01:00Z'}}/>));
 expect(tree!.root.findByType(ScrollView)).not.toBe(first);
 await act(async()=>tree!.unmount());
});
