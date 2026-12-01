import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {AppState,Image,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {launchCamera,launchImageLibrary} from 'react-native-image-picker';
import type {ImageJobView,MediaView,ImageBudgetView} from '../../../../packages/contracts/src/index';
import {Session} from '../session/Session';
import type {PlatformBridge} from '../session/platform';
import * as wire from '../session/image-wire';
import {Action,bodyFont,Copy,Postcard,catalog,formatDate,colors,s} from './shared';
import {PetLoading} from '../components/PetLoading';
import {ChatIcon} from '../components/chat/ChatIcon';
import {isPainting, useTravelPostcards} from './useTravelPostcards';
import {ImageViewer} from '../components/chat/ImageViewer';

export const imageErrors:Record<string,string>={INVALID_IMAGE_SIZE:'这个图片尺寸暂不支持，请换个比例。',IMAGE_GENERATION_NOT_CONFIGURED:'生图服务待配置，看图和文字聊天仍可使用。',IMAGE_BUDGET_EXHAUSTED:'今天的绘图额度已用完，明天再画吧。',IMAGE_PROVIDER_LIMIT:'绘图服务繁忙，请稍后手动重试。',IMAGE_PROVIDER_FAILED:'这次没有画成功，可以手动重试。',IMAGE_RESULT_UNKNOWN:'暂时无法确认是否已经生成，再次生成可能再次计费。',IMAGE_SAVE_FAILED:'图片未能保存，可以手动重新生成。',IMAGE_REFERENCE_UNAVAILABLE:'参考图片暂不可用。',IMAGE_TOO_LARGE:'每张图片最多 10 MiB。',INVALID_IMAGE:'请选择有效的 JPEG、PNG、WebP 或支持的 HEIC 图片。',IMAGE_NOT_FOUND:'这张图片已删除或不可用，请重新选择。',IMAGE_UPLOAD_LIMIT:'待发送图片太多，请先移除不用的图片。'};
export function Picture({session,image,small=false,fill=false,onDelete,open:requestedOpen=false,onClose,onOpen,postcard=false,download=false,label="查看图片"}:{session:Session;image:MediaView;small?:boolean;fill?:boolean;onDelete?:()=>void;open?:boolean;onClose?:()=>void;onOpen?:()=>void;postcard?:boolean;download?:boolean;label?:string}) {
 const[open,setOpen]=useState(false),[failed,setFailed]=useState(false);
 useEffect(()=>setFailed(false),[image.id]);
 function close(){setOpen(false);onClose?.();}
 return <><Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityActions={onDelete?[{name:'delete',label:'删除这段对话'}]:undefined} onAccessibilityAction={event=>{if(event.nativeEvent.actionName==='delete')onDelete?.();}} onPress={()=>onOpen?onOpen():setOpen(true)} style={fill?StyleSheet.absoluteFill:postcard?{width:'100%'}:{maxWidth:'100%'}}>
  <Image source={session.imageSource(image.id)} resizeMode={fill||postcard?'cover':'contain'} onError={()=>setFailed(true)} style={fill?styles.fillImage:postcard?{width:'100%',height:undefined,aspectRatio:small?1.14:onOpen?1.7:1.48,borderRadius:7,backgroundColor:colors.slip}:{width:small?92:260,height:small?82:Math.min(300,260*image.height/image.width),borderRadius:small?12:16,backgroundColor:colors.slip}}/>
  {failed&&<View style={styles.imageError}><Text style={styles.note}>图片未能加载</Text></View>}
 </Pressable><ImageViewer session={session} image={image} visible={open||requestedOpen} onClose={close} download={download}/></>;
}
export function ImageTask({session,job,busy,write,onDelete,active=true}:{session:Session;job:ImageJobView;busy:boolean;write:(path:string)=>void;onDelete?:()=>void;active?:boolean}) {
 const pending=['queued','submitted','saving'].includes(job.status),proposed=job.status==='proposed';
 const aspect=(job.width&&job.height?job.width/job.height:job.image?job.image.width/job.image.height:1);
 const[ratio]=useState(()=>aspect);
 const failed=['failed','unknown','fallback'].includes(job.status);
 const failureMessage = job.error === 'PET_IMAGE_REFERENCE_UNAVAILABLE' ? '宠物参考图暂不可用。' : '这次没有画好';
 const label = job.status === 'cancelled' ? '已取消'
   : job.status === 'unknown' ? '结果待确认，重试可能再次计费'
   : failed ? failureMessage : '';
 return <View style={styles.task}>
  <View style={[styles.imageFrame,{aspectRatio:ratio}]}>
   {job.image?<Picture session={session} image={job.image} fill download onDelete={onDelete}/>:null}
   {!job.image&&<View pointerEvents="box-none" style={styles.frameCenter}>
    {pending&&<PetLoading size={110} active={active} accessibilityLabel="正在生成图片"/>}
    {!!label&&<Text accessibilityRole={failed?'alert':'text'} style={styles.imageStatus}>{label}</Text>}
    {proposed&&<Action label="好呀，画一张" disabled={busy} onPress={()=>write(`/me/pet/images/${job.id}/confirm`)}/>}
    {failed&&['request','proposal'].includes(job.origin)&&<Action label="重新生成图片" disabled={busy} onPress={()=>write(`/me/pet/images/${job.id}/retry`)}/>}
   </View>}
   {(pending||proposed)&&<Pressable accessibilityRole="button" accessibilityLabel={proposed?'这次不画':'取消等待图片'} disabled={busy} onPress={()=>write(`/me/pet/images/${job.id}/cancel`)} style={styles.cancelImage}><View style={styles.cancelFace}><ChatIcon name="close" size={18}/></View></Pressable>}
  </View>

 </View>;
}
export function ImageBudget({session}:{session:Session}){
 const[value,setValue]=useState<ImageBudgetView|null>(null);
 useEffect(()=>{let alive=true;const owner=session.state.account?.id;
  const refresh=async()=>{try{const data=await session.chatRead('/me/pet/images/budget');if(alive&&session.state.account?.id===owner&&wire.budget(data))setValue(data);}catch{/* Submitting still checks the authoritative budget. */}};
  void refresh();const timer=setInterval(()=>{if(AppState.currentState==='active')void refresh();},30000);
  return()=>{alive=false;clearInterval(timer);};
 },[session]);
 return value?<Copy style={styles.note}>今日共享绘图额度还剩 ¥{(Math.max(0,value.limitFen-value.usedFen)/100).toFixed(2)} · {new Date(value.resetsAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})} 重置</Copy>:null;
}
type DraftImage={key:string;uri:string;data:string;asset?:MediaView;error?:string;previewFailed?:boolean};
export function useImageDraft(session:Session,platform:PlatformBridge,current:()=>boolean,identity:string,active=true) {
 const[items,setItems]=useState<DraftImage[]>([]),[working,setWorking]=useState(false),[error,setError]=useState('');
 const removed=useRef(new Set<string>()),all=useRef<DraftImage[]>([]);all.current=items;
 const generation=session.accountGeneration;
 const view=useMemo<{visible:boolean;batch:symbol|null}>(()=>({visible:false,batch:null}),[session,identity,generation,active]);
 useLayoutEffect(()=>{
  setItems([]);setError('');setWorking(false);removed.current.clear();
 },[session,identity,generation]);
 useLayoutEffect(()=>{
  view.visible=active;
  if(!active) {
   setItems(previous=>previous.filter(item=>item.asset||item.error));
   setWorking(false);
  }
  return ()=>{view.visible=false;view.batch=null;};
 },[view,active]);

 function beginBatch() {
  if(!view.visible||view.batch||!current()||session.accountGeneration!==generation)return;
  const token=Symbol();
  view.batch=token;setWorking(true);
  return token;
 }
 function ownsBatch(token:symbol) {
  return view.batch===token && current() && session.accountGeneration===generation;
 }
 function finishBatch(token:symbol) {
  if(!ownsBatch(token))return;
  view.batch=null;setWorking(false);
 }
 async function upload(item:DraftImage,token:symbol){
  try{const result=await session.imageUpload(item.data,item.key);if(!ownsBatch(token))return;if(!wire.media(result))throw new Error('INVALID_RESPONSE');
   if(removed.current.has(item.key)){void session.discardImage(result.id,platform.newKey()).catch(()=>{});return;}
   setItems(previous=>previous.map(p=>p.key===item.key?{...p,asset:result,error:undefined,previewFailed:false,data:''}:p));
  }catch(e){if(ownsBatch(token))setItems(previous=>previous.map(p=>p.key===item.key?{...p,error:imageErrors[e instanceof Error?e.message:'']??'上传中断，可以重试。'}:p));}
 }
 async function pick(camera:boolean){
  if(all.current.length>=4)return;
  const token=beginBatch();if(!token)return;
  setError('');
  try{const options={mediaType:'photo' as const,includeBase64:true,maxWidth:2048,maxHeight:2048,quality:0.9 as const,selectionLimit:4-all.current.length,assetRepresentationMode:'compatible' as const};
   const result=await(camera?launchCamera({...options,saveToPhotos:false}):launchImageLibrary(options));if(!ownsBatch(token)||result.didCancel)return;
   if(result.errorCode)throw new Error(result.errorCode==='permission'?'请允许相机或照片访问，也可以继续文字聊天。':'暂时无法打开照片，请稍后再试。');
   const picked:DraftImage[]=[];
   for(const asset of (result.assets??[]).slice(0,4-all.current.length)){if(!asset.base64||!asset.uri)throw new Error('无法读取这张图片。');if((asset.fileSize??0)>10*1024*1024)throw new Error(imageErrors.IMAGE_TOO_LARGE);picked.push({key:platform.newKey(),uri:asset.uri,data:asset.base64});}
   setItems(previous=>[...previous,...picked]);
   for(const item of picked) {
    if(!ownsBatch(token))break;
    await upload(item,token);
   }
  }catch(e){if(ownsBatch(token))setError(e instanceof Error?e.message:'无法选择图片。');}finally{finishBatch(token);}
 }
 async function retry(item:DraftImage){
  const token=beginBatch();if(!token)return;
  setItems(previous=>previous.map(p=>p.key===item.key?{...p,error:undefined}:p));
  try{await upload(item,token);}finally{finishBatch(token);}
 }
 function remove(item:DraftImage){removed.current.add(item.key);setItems(previous=>previous.filter(p=>p.key!==item.key));if(item.asset)void session.discardImage(item.asset.id,platform.newKey()).catch(()=>{});}
 function clear(){setItems([]);setError('');removed.current.clear();}
 function previewState(item:DraftImage,failed:boolean){
  if(!current())return;
  setItems(previous=>{
   const currentItem=previous.find(p=>p.key===item.key&&p.asset?.id===item.asset?.id);
   if(!currentItem||!!currentItem.previewFailed===failed)return previous;
   return previous.map(p=>p===currentItem?{...p,previewFailed:failed}:p);
  });
 }
 const previews=<>
  {!!error&&<Text accessibilityRole="alert" style={s.alertCopy}>{error}</Text>}
  {!!items.length&&<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.previewRow}>{items.map(item=><View key={item.key} style={styles.preview}>
   <Image key={item.asset?.id??item.uri} accessibilityLabel="待发送图片" source={item.asset&&session.state.account?session.imageSource(item.asset.id):{uri:item.uri}} resizeMode="cover" onError={()=>previewState(item,true)} onLoad={()=>previewState(item,false)} style={styles.previewImage}/>
   {item.previewFailed&&<View pointerEvents="none" style={styles.imageError}><Text style={styles.note}>预览暂不可用</Text></View>}
   <Pressable accessibilityRole="button" accessibilityLabel="移除图片" onPress={()=>remove(item)} style={styles.remove}><View style={styles.cancelFace}><ChatIcon name="close" size={15}/></View></Pressable>
   {item.error?<Pressable accessibilityRole="button" accessibilityLabel="重试上传" disabled={working} onPress={()=>{void retry(item);}} style={styles.uploadState}><Text style={styles.uploadStateText}>重试上传</Text></Pressable>:!item.asset?<View pointerEvents="none" style={styles.uploading}><PetLoading size={52} accessibilityLabel="正在上传图片"/></View>:null}
  </View>)}</ScrollView>}
 </>;
 return {items,working,error,previews,pick,clear,ready:items.every(i=>!!i.asset),ids:items.flatMap(i=>i.asset?[i.asset.id]:[])};
}
type PostcardProps = {session: Session; theme?: string; tripId?: string; latest?: boolean; children?: React.ReactNode};
export function PostcardPictures(props: PostcardProps) {
  return <ReturnPostcards key={props.session.state.account?.id} {...props}/>;
}

function ReturnPostcards({session, theme, tripId, latest, children}: PostcardProps) {
  const {history, readError, moreError, readingMore, more} = useTravelPostcards(session);
  const matching = (history?.items ?? []).filter(p => p.claimed && (!theme || p.theme === theme) && (!tripId || p.tripId === tripId));
  const shown = latest ? matching.slice(0, 1) : matching;
  return <>
    {shown.length ? shown.map(p => {
      const quantity = session.state.snapshot?.collection?.find(item => item.itemId === p.theme)?.quantity ?? 1;
      return <View key={p.tripId}>
        {p.job.image ? <View style={styles.card}>
          <Picture session={session} image={p.job.image} postcard/>
          <View style={s.cardCaption}><Text style={s.cardTitle}>{catalog[p.theme]?.name ?? '旅途明信片'}</Text>
            <Copy style={styles.note}>{formatDate(p.createdAt)}{quantity > 1 ? ` · ×${quantity}` : ''}</Copy>
          </View>
        </View> : <Postcard itemId={p.theme} date={p.createdAt} quantity={quantity}/>}
        {isPainting(p) && <Copy style={styles.note}>明信片绘制中，旅行奖励已领取</Copy>}
      </View>;
    }) : children}
    {!latest && history?.before && <Action label={readingMore ? '正在读取明信片…' : '查看更多明信片'} busy={readingMore} onPress={() => {void more();}}/>}
    {(readError || moreError) && <Text accessibilityRole="alert" style={styles.note}>明信片暂时未能同步。</Text>}
  </>;
}
const styles=StyleSheet.create({row:{flexDirection:'row',gap:8,alignItems:'center'},task:{width:'100%',maxWidth:292,alignSelf:'flex-start'},imageFrame:{width:'100%',overflow:'hidden',borderRadius:16,backgroundColor:colors.slip},fillImage:{width:'100%',height:'100%'},frameCenter:{...StyleSheet.absoluteFillObject,justifyContent:'center',alignItems:'center',padding:30,gap:7},imageStatus:{fontFamily:bodyFont,fontSize:13,lineHeight:22,color:colors.muted,textAlign:'center',backgroundColor:colors.slip+'e8',paddingHorizontal:10,paddingVertical:3,borderRadius:8},cancelImage:{position:'absolute',top:2,right:2,width:44,height:44,alignItems:'center',justifyContent:'center'},cancelFace:{width:25,height:25,borderRadius:13,backgroundColor:colors.lift+'ed',alignItems:'center',justifyContent:'center'},imageError:{...StyleSheet.absoluteFillObject,alignItems:'center',justifyContent:'center',backgroundColor:colors.slip+'e8'},note:{fontFamily:bodyFont,fontSize:12,lineHeight:19,color:colors.muted},card:{borderWidth:.8,borderColor:'#ddb980',alignItems:'stretch',padding:12,gap:8,backgroundColor:colors.lift,borderRadius:8,marginVertical:8},previewRow:{gap:8,padding:12,paddingBottom:4},preview:{width:88,height:88,borderRadius:13,overflow:'hidden'},previewImage:{width:88,height:88},remove:{position:'absolute',right:-4,top:-4,width:44,height:44,alignItems:'center',justifyContent:'center'},uploading:{position:'absolute',left:0,bottom:0},uploadState:{position:'absolute',left:0,right:0,bottom:0,minHeight:25,justifyContent:'center',alignItems:'center',backgroundColor:colors.ink+'d9'},uploadStateText:{fontFamily:bodyFont,color:colors.lift,fontSize:11,lineHeight:19}});
