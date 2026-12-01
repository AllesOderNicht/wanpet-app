import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Image,StyleSheet,Text,View,useWindowDimensions,type ImageSourcePropType,type LayoutChangeEvent} from 'react-native';
import {RTNGodotView} from '@borndotcom/react-native-godot';
import {pauseEngine,resumeEngine,sceneEvents,sendScene,startEngine,stopEngine,type SceneEvent,type Surface,type RoomFrame} from './engine';
import type {CatLifeView,CompanionSnapshot,PetAppearanceView} from '../../../../packages/contracts/src/index';
import {art,colors} from '../screens/shared';
export function GameSurface({resourcePath,surface,active,available,automatic,reduced,life,companion,appearance,appearancePaths,poster,contentPaths,onContent,onEvent,onStartupSettled}:{resourcePath:string;surface:Surface;active:boolean;available:boolean;automatic:boolean;reduced:boolean;life?:CatLifeView|null;companion?:CompanionSnapshot|null;appearance?:PetAppearanceView|null;appearancePaths?:string[];poster?:ImageSourcePropType;contentPaths?:string[];onContent?:(success:boolean)=>void;onEvent:(event:SceneEvent)=>void;onStartupSettled?:()=>void}) {
 const appliedSurface=useRef<Surface|null>(null),settled=useRef(false),framePresented=useRef(false);
 const {scale}=useWindowDimensions();
 const [layout,setLayout]=useState({width:0,height:0});
 const width=Math.round(layout.width*scale),height=Math.round(layout.height*scale);
 const desiredSurface=surface==='home'?'interior':surface;
 const onLayout=useCallback(({nativeEvent:{layout:bounds}}:LayoutChangeEvent)=>{
   setLayout(previous=>previous.width===bounds.width&&previous.height===bounds.height?previous:{width:bounds.width,height:bounds.height});
 },[]);
 const eventHandler=useRef(onEvent);eventHandler.current=onEvent;
 const startupHandler=useRef(onStartupSettled);startupHandler.current=onStartupSettled;
 const [ready,setReady]=useState(false),[error,setError]=useState(false),[viewportTimedOut,setViewportTimedOut]=useState(false);
 const settleStartup=useCallback(()=>{
   if(!settled.current){settled.current=true;startupHandler.current?.();}
 },[]);
 const checkFrame=useCallback((frame:RoomFrame)=>{
   if(appliedSurface.current===surface&&frame.surface===desiredSurface&&width>0&&height>0&&
      Math.abs(frame.width-width)<=1&&Math.abs(frame.height-height)<=1){
     framePresented.current=true;setViewportTimedOut(false);settleStartup();
   }
 },[width,height,surface,desiredSurface,settleStartup]);
 const fail=useCallback(()=>{setError(true);settleStartup();},[settleStartup]);
 useEffect(()=>{
   appliedSurface.current=null;settled.current=false;framePresented.current=false;
   setReady(false);setError(false);setViewportTimedOut(false);
   let alive=true;
   void startEngine(resourcePath).then(()=>{if(alive)setReady(true);}).catch(()=>{if(alive)fail();});
   return()=>{alive=false;void stopEngine().catch(()=>{});};
 },[resourcePath,fail]);
 // Cover the native bridge startup as well as the first sized viewport. Pause while hidden.
 useEffect(()=>{
   if(!active||settled.current)return;
   const timer=setTimeout(()=>{if(!settled.current){setViewportTimedOut(true);if(__DEV__)console.info('[wanpet.scene] frame timeout');settleStartup();}},10000);
   return()=>clearTimeout(timer);
 },[resourcePath,active,settleStartup]);
 useEffect(()=>{
   if(!ready)return;
   if(active)resumeEngine();else pauseEngine();
 },[ready,active]);
 useEffect(()=>{
   if(!ready||!active)return;
   let alive=true;
   const dispatch=async(command:Record<string,unknown>)=>{
     if(!alive)return false;
     const accepted=await sendScene(command);
     if(!alive)return false;
     if(!accepted){
       if(__DEV__)console.info('[wanpet.scene] command rejected',String(command.type));
       throw new Error('SCENE_COMMAND_REJECTED');
     }
     return true;
   };
   void (async()=>{
     if(!await dispatch({type:'state',available,automatic,reduced}))return;
     if(appliedSurface.current!==surface){
       // An in-flight switch invalidates the old room, even if its effect is cancelled.
       appliedSurface.current=null;
       if(!await dispatch({type:'surface',value:surface}))return;
       appliedSurface.current=surface;
     }
     if(!framePresented.current&&width>0&&height>0&&!await dispatch({type:'request_frame',surface:desiredSurface,width,height}))return;
     // The room can change before its new authoritative intention arrives.
     if(appearance&&appearancePaths?.length && !await dispatch({type:'appearance',manifest:appearance.action,paths:appearancePaths,month:appearance.month}))return;
     if(life&&(life.version===3||!life.intent||life.intent.surface===desiredSurface)){
       if(!await dispatch({type:'life',value:{...life,appearanceVersionId:companion?.appearanceVersionId,executionStateVersion:companion?.execution?.stateVersion,playbackMode:companion?.content?.playbackMode}}))return;
       if(companion?.execution&&companion.content?.renderer.type==='builtin'&&alive)onContent?.(true);
       if(companion?.content?.renderer.type==='png_frames'&&contentPaths?.length){
         const accepted=await sendScene({type:'content',manifest:companion.content,paths:contentPaths});if(alive)onContent?.(accepted);
       }
     }
     if(alive)setError(false);
   })().catch(()=>{if(alive)fail();});
   return()=>{alive=false;};
 },[ready,active,surface,available,automatic,reduced,life,companion,appearance,appearancePaths,contentPaths,width,height,desiredSurface,fail]);
 useEffect(()=>{
   if(!ready||!active)return;
   let alive=true,reading=false;
   const timer=setInterval(()=>{if(!alive||reading)return;reading=true;
     void sceneEvents().then(events=>{
       for(const event of events){
         if(!alive)return;
         if(event.type==='room_frame')checkFrame(event);
         else eventHandler.current(event);
       }
     }).catch(()=>{if(alive)fail();}).finally(()=>{reading=false;});
   },250);
   return()=>{alive=false;clearInterval(timer);};
 },[ready,active,checkFrame,fail]);
 return <View onLayout={onLayout} collapsable={false} style={StyleSheet.absoluteFill} pointerEvents={active?'auto':'none'}>
   <RTNGodotView style={StyleSheet.absoluteFill}/>
   {(error||viewportTimedOut)&&(poster ? <View style={StyleSheet.absoluteFill} pointerEvents="none">
     <Image source={art.room} style={styles.backdrop} accessible={false} resizeMode="cover"/>
     {available&&<Image accessibilityLabel="宠物当前的静态形象" source={poster} resizeMode="contain" style={styles.stillPet}/>}
   </View>:<View style={styles.notice}><Text accessibilityRole="alert" style={styles.text}>小屋暂时无法打开，请重新启动应用。</Text></View>)}
 </View>;
}
const styles=StyleSheet.create({backdrop:{width:'100%',height:'100%'},stillPet:{position:'absolute',left:'38%',top:'53%',width:'24%',height:'18%'},notice:{...StyleSheet.absoluteFillObject,backgroundColor:colors.paper,justifyContent:'center',alignItems:'center',padding:24},text:{color:colors.ink,fontSize:16}});
