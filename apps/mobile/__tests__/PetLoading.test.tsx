import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {AccessibilityInfo, AppState, Image, StyleSheet} from 'react-native';
import {PetLoading} from '../src/components/PetLoading';
import {PanelContext} from '../src/components/PanelContext';

afterEach(() => jest.restoreAllMocks());

test('one loader keeps its launch poster until the GIF decodes, and honors motion preferences', async () => {
  AppState.currentState = 'active';
  let resolveMotion!: (value: boolean) => void;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(new Promise(done => {resolveMotion = done;}));
  const render = (reduced: boolean) => <PanelContext.Provider value={{maxHeight: 660, reduced}}>
    <PetLoading size={100} accessibilityLabel="正在读取存档"/>
  </PanelContext.Provider>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {tree = Renderer.create(render(false));});
    const images = () => tree.root.findAllByType(Image);
    const names = () => images().map(i => i.props.source.testUri.split('/').at(-1));
    expect(names()).toEqual(['pet-parade-poster.png']);
    expect(tree.root.findAllByProps({accessibilityRole:'progressbar', accessibilityLabel:'正在读取存档'}).length).toBeGreaterThan(0);
    await act(async () => {resolveMotion(false);});
    expect(names()).toEqual(['pet-parade-poster.png','pet-parade.gif']);
    expect(StyleSheet.flatten(images()[1].props.style).opacity).toBe(0);
    await act(async () => {images()[1].props.onLoad();});
    expect(names()).toEqual(['pet-parade-poster.png','pet-parade.gif']);
    expect(StyleSheet.flatten(images()[0].props.style).opacity).toBe(0);
    await act(async () => {images()[1].props.onError();});
    expect(names()).toContain('pet-parade-poster.png');
    await act(async () => {tree.update(render(true));});
    expect(names()).toEqual(['pet-parade-poster.png']);
  } finally { await act(async () => tree?.unmount()); }
});

test.each(['poster','gif'])('launch readiness follows the first decoded %s only once',async(first)=>{
  AppState.currentState='active';
  let motion!:(value:boolean)=>void;
  jest.spyOn(AccessibilityInfo,'isReduceMotionEnabled').mockReturnValue(new Promise(done=>{motion=done;}));
  const ready=jest.fn();let tree!:Renderer.ReactTestRenderer;
  try{
    await act(async()=>{tree=Renderer.create(<PetLoading onReady={ready}/>);});
    const poster=tree.root.findByType(Image);
    expect(ready).not.toHaveBeenCalled();
    if(first==='poster')await act(async()=>poster.props.onLoad());
    await act(async()=>motion(false));
    const images=tree.root.findAllByType(Image);
    expect(images[0]).toBe(poster);
    if(first==='gif')expect(ready).not.toHaveBeenCalled();
    await act(async()=>images[1].props.onLoad());
    expect(StyleSheet.flatten(images[1].props.style).opacity).not.toBe(0);
    await act(async()=>poster.props.onLoad());
    expect(ready).toHaveBeenCalledTimes(1);
    await act(async()=>tree.update(<PetLoading active={false} onReady={ready}/>));
    expect(tree.root.findByType(Image)).toBe(poster);
    expect(StyleSheet.flatten(poster.props.style).opacity).not.toBe(0);
  }finally{await act(async()=>tree?.unmount());}
});
