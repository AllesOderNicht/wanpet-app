import React,{useEffect,useRef,useState} from 'react';
import {Animated,Pressable,ScrollView,StyleSheet,Text,View,useWindowDimensions} from 'react-native';
import type {PetUtteranceView} from '../../../../packages/contracts/src/index';
import type {PetAnchor} from '../game/engine';
import {colors,bodyFont} from '../screens/shared';
import {WashiPaper} from './washi/WashiSurface';
import {ChatIcon} from './chat/ChatIcon';

export function bubblePosition(anchor:{x:number;y:number;width:number;height:number},width:number,height:number,panelWidth:number,panelHeight:number,top:number,bottom:number){
 const center=(anchor.x+anchor.width/2)*width,petTop=anchor.y*height,petBottom=(anchor.y+anchor.height)*height;
 const aboveSpace=Math.max(0,petTop-top-18),belowSpace=Math.max(0,height-bottom-petBottom-18);
 const below=belowSpace>aboveSpace,maxHeight=Math.max(48,Math.floor(Math.max(aboveSpace,belowSpace))),shownHeight=Math.min(panelHeight,maxHeight);
 const y=below?petBottom+18:petTop-shownHeight-18;
 const left=Math.max(16,Math.min(width-panelWidth-16,center-panelWidth/2));
 return {left,top:Math.max(top,Math.min(height-bottom-shownHeight,y)),below,maxHeight,tail:Math.max(18,Math.min(panelWidth-46,center-left-14))};
}
export function PetBubble({utterance,anchor,top,bottom,onOpen,onClose,reduced=false}:{utterance:PetUtteranceView;anchor:PetAnchor;top:number;bottom:number;onOpen:()=>void;onClose:()=>void;reduced?:boolean}){
 const window=useWindowDimensions(),[height,setHeight]=useState(0);
 const fade=useRef(new Animated.Value(reduced?1:0)).current;
 useEffect(()=>{fade.stopAnimation();if(reduced)fade.setValue(1);else{fade.setValue(0);Animated.timing(fade,{toValue:1,duration:180,useNativeDriver:true}).start();}return()=>fade.stopAnimation();},[fade,reduced,utterance.id]);
 const width=Math.min(210,window.width-32),position=bubblePosition(anchor,window.width,window.height,width,height||110,top,bottom),thought=utterance.mode==='thought';
 return <Animated.View testID="pet-bubble" pointerEvents="box-none" style={[styles.host,{width,left:position.left,top:position.top,opacity:height?fade:0}]}>
  <View onLayout={event=>setHeight(event.nativeEvent.layout.height)} style={[styles.paper,thought&&styles.thought]}>
   <WashiPaper/>
   <ScrollView key={utterance.id} style={{maxHeight:position.maxHeight-2}} bounces={false}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${thought?'它心里想':'它想说'}：${utterance.text}`} accessibilityHint="打开聊天，查看这条消息" onPress={onOpen} style={({pressed})=>[styles.content,pressed&&styles.pressed]}>
     {thought&&<Text accessible={false} style={styles.label}>心里想</Text>}
     <Text style={styles.text}>{utterance.text}</Text>
    </Pressable>
   </ScrollView>
   <Pressable accessibilityRole="button" accessibilityLabel="收起宠物气泡" onPress={onClose} style={({pressed})=>[styles.close,pressed&&styles.pressed]}><ChatIcon name="close" size={16} color={colors.muted}/></Pressable>
  </View>
  <View pointerEvents="none" style={{position:'absolute',width:28,height:19,left:position.tail,top:position.below?-17:height-1,transform:[{scaleY:position.below?-1:1}]}}>
   {thought?<><View style={[styles.dot,{width:10,height:10,borderRadius:5,left:4,top:0}]}/><View style={[styles.dot,{width:6,height:6,borderRadius:3,left:16,top:12}]}/></>:<View style={styles.tail}/>}
  </View>
 </Animated.View>;
}
const styles=StyleSheet.create({host:{position:'absolute',shadowColor:colors.ink,shadowOffset:{width:0,height:2},shadowRadius:4,shadowOpacity:.08},paper:{backgroundColor:colors.paper,borderColor:'#dfcda8',borderWidth:1.2,borderRadius:24,overflow:'hidden'},thought:{borderRadius:28},content:{paddingVertical:16,paddingLeft:16,paddingRight:36,minHeight:64},text:{fontFamily:bodyFont,fontSize:14,lineHeight:22,color:colors.ink},label:{fontFamily:bodyFont,fontSize:11,lineHeight:17,color:colors.muted,marginBottom:4},close:{position:'absolute',right:0,top:0,width:48,height:48,alignItems:'center',justifyContent:'center'},tail:{position:'absolute',left:5,top:-8,width:16,height:16,backgroundColor:colors.paper,borderRightWidth:1,borderBottomWidth:1,borderColor:'#dfcda8',transform:[{rotate:'45deg'}]},dot:{position:'absolute',backgroundColor:colors.paper,borderWidth:1,borderColor:'#dfcda8'},pressed:{opacity:.7}});
