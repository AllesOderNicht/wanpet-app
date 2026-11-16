import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Image,Linking,Modal,PanResponder,Pressable,StyleSheet,Text,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {MediaView} from '../../../../../packages/contracts/src/index';
import type {Session} from '../../session/Session';
import {bodyFont,colors} from '../../screens/shared';
import {ChatIcon} from './ChatIcon';
import {useReducedMotion} from './ChatMotion';
import {PetLoading} from '../PetLoading';

const saveErrors:Record<string,string>={PHOTO_PERMISSION_DENIED:'请允许保存图片到相册后重试。',IMAGE_NOT_FOUND:'这张图片已不可用。',UNAUTHENTICATED:'登录已失效，请重新登录后下载。',IMAGE_SAVE_UNAVAILABLE:'请更新应用后保存图片。',IMAGE_DOWNLOAD_FAILED:'原图下载失败，请检查连接后重试。'};
export function ImageViewer({session,image,visible,onClose,download=false}:{session:Session;image:MediaView;visible:boolean;onClose:()=>void;download?:boolean}){
 const insets=useSafeAreaInsets(),reduced=useReducedMotion(),owner=session.state.account?.id;
 const[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[denied,setDenied]=useState(false),[failed,setFailed]=useState(false);
 const generation=useRef(0),saving=useRef(false);
 useEffect(()=>{generation.current++;saving.current=false;setBusy(false);setStatus('');setDenied(false);setFailed(false);return()=>{generation.current++;};},[visible,owner,image.id]);
 async function save(){
  if(saving.current||!visible)return;saving.current=true;setBusy(true);setStatus('');setDenied(false);
  const epoch=generation.current,current=()=>generation.current===epoch&&session.state.account?.id===owner;
  try{await session.saveImage(image.id);if(current())setStatus('已保存到相册');}
  catch(error){if(current()){const code=error instanceof Error?error.message:'';setDenied(code==='PHOTO_PERMISSION_DENIED');setStatus(saveErrors[code]??'图片未能保存，请重试。');}}
  finally{if(current()){saving.current=false;setBusy(false);}}
 }
 return <Modal visible={visible} presentationStyle="fullScreen" animationType={reduced?'none':'fade'} onRequestClose={onClose}>
  <View style={[styles.viewer,{paddingTop:insets.top,paddingBottom:Math.max(insets.bottom,12)}]}>
   <View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel="关闭图片" onPress={onClose} style={styles.button}><ChatIcon name="close" size={23}/></Pressable></View>
   {visible&&<ZoomImage key={image.id} session={session} image={image} onError={()=>setFailed(true)}/>}
   {failed&&<Text accessibilityRole="alert" style={styles.status}>原图未能加载，请稍后重新打开。</Text>}
   {download&&<View style={styles.footer}>
    <Pressable accessibilityRole="button" accessibilityLabel="下载图片" accessibilityState={{disabled:busy,busy}} disabled={busy} onPress={()=>{void save();}} style={({pressed})=>[styles.button,styles.download,(busy||pressed)&&styles.dim]}><ChatIcon name="download" size={24}/></Pressable>
    {busy&&<PetLoading size={64} accessibilityLabel="正在保存图片"/>}
    {!!status&&<Text accessibilityLiveRegion="polite" style={styles.status}>{status}</Text>}
    {denied&&<Pressable accessibilityRole="button" accessibilityLabel="打开系统设置" onPress={()=>{void Linking.openSettings().catch(()=>setStatus('请在系统设置中允许保存图片后重试。'));}} style={styles.settings}><Text style={styles.settingsText}>打开系统设置</Text></Pressable>}
   </View>}
  </View>
 </Modal>;
}

function ZoomImage({session,image,onError}:{session:Session;image:MediaView;onError:()=>void}){
 const[box,setBox]=useState({width:0,height:0}),[transform,setTransform]=useState({scale:1,x:0,y:0});
 const[reading,setReading]=useState(false);
 const current=useRef(transform),last=useRef({span:0,x:0,y:0});current.current=transform;
 const fitted=Math.min(box.width/image.width,box.height/image.height);
 const clamp=(value:number,limit:number)=>Math.max(-limit,Math.min(limit,value));
 const responder=useMemo(()=>PanResponder.create({
  onStartShouldSetPanResponder:event=>event.nativeEvent.touches.length>1||current.current.scale>1,
  onMoveShouldSetPanResponder:event=>event.nativeEvent.touches.length>1||current.current.scale>1,
  onPanResponderGrant:()=>{last.current={span:0,x:0,y:0};},
  onPanResponderMove:(event,gesture)=>{
   const touches=event.nativeEvent.touches,span=touches.length>1?Math.hypot(touches[0].pageX-touches[1].pageX,touches[0].pageY-touches[1].pageY):0;
   const old=current.current,scale=span&&last.current.span?Math.max(1,Math.min(4,old.scale*span/last.current.span)):old.scale;
   const x=span?old.x:old.x+gesture.dx-last.current.x,y=span?old.y:old.y+gesture.dy-last.current.y;
   const next={scale,x:clamp(x,Math.max(0,(image.width*fitted*scale-box.width)/2)),y:clamp(y,Math.max(0,(image.height*fitted*scale-box.height)/2))};
   last.current={span,x:gesture.dx,y:gesture.dy};current.current=next;setTransform(next);
  },
  onPanResponderTerminationRequest:()=>false,
 }),[box.width,box.height,image.width,image.height]);
 return <View testID="image-zoom" {...responder.panHandlers} onLayout={event=>{setBox(event.nativeEvent.layout);setTransform({scale:1,x:0,y:0});}} style={styles.imageArea}>
  <Image accessible accessibilityRole="image" accessibilityLabel="图片原图，可双指缩放" source={session.imageSource(image.id,false)} onLoadStart={()=>setReading(true)} onLoadEnd={()=>setReading(false)} onError={()=>{setReading(false);onError();}} resizeMode="contain" style={[StyleSheet.absoluteFill,{transform:[{translateX:transform.x},{translateY:transform.y},{scale:transform.scale}]}]}/>
  {reading&&<View pointerEvents="none" style={styles.loading}><PetLoading size={116} accessibilityLabel="正在读取原图"/></View>}
 </View>;
}
const styles=StyleSheet.create({viewer:{flex:1,backgroundColor:colors.canvas},header:{height:52,paddingHorizontal:12,justifyContent:'center'},button:{width:48,height:48,alignItems:'center',justifyContent:'center'},loading:{...StyleSheet.absoluteFillObject,alignItems:'center',justifyContent:'center'},imageArea:{flex:1,overflow:'hidden',marginHorizontal:12},footer:{alignItems:'center',paddingHorizontal:20,paddingTop:8,gap:8},download:{borderRadius:24,backgroundColor:colors.mint},dim:{opacity:.5},status:{fontFamily:bodyFont,fontSize:14,lineHeight:22,color:colors.ink,textAlign:'center',paddingHorizontal:12},settings:{minHeight:48,justifyContent:'center',paddingHorizontal:16},settingsText:{fontFamily:bodyFont,fontSize:15,lineHeight:23,color:colors.green,textDecorationLine:'underline'}});
