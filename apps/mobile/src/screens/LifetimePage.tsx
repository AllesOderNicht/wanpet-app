import React, {useEffect, useState} from 'react';
import {Image, Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {ChatTurnView, LifetimeCareRequest, PetLifeStage} from '../../../../packages/contracts/src/index';
import type {Session} from '../session/Session';
import {history} from '../session/chat-wire';
import {Action, colors, Copy, Icon, Page, titleFont} from './shared';
import {Picture} from './Images';

export const stageNames: Record<PetLifeStage,string> = {infant:'幼年期',young:'青年期',mature:'成熟期',mating:'交配期',middle:'中年期',elder:'老年期'};
function day(value: string, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:zone, year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date(value));
  const part = (name: string) => parts.find(item=>item.type===name)?.value ?? '';
  return part('year')+'年'+part('month')+'月'+part('day')+'日';
}

export function LifetimePage({session, events, chat, photos, memories}: {session: Session; events:()=>void; chat:()=>void; photos:()=>void; memories:()=>void}) {
  const life = session.state.lifetime;
  const [busy, setBusy] = useState(false), [feedback,setFeedback] = useState('');
  const [artError, setArtError] = useState(false);
  const [selectedMonth,setSelectedMonth] = useState<number>();
  const art = session.state.monthArt ?? [];
  const selectedArt = art.find(a => a.month === selectedMonth);
  async function loadArt() {
    if (!session.readMonthArt) return;
    try {await session.readMonthArt(); setArtError(false);} catch {setArtError(true);}
  }
  useEffect(()=>{void loadArt();},[session,life?.petId,life?.month]);
  async function care(input: LifetimeCareRequest) {
    if (busy) return;
    setBusy(true); setFeedback('');
    try {
      await session.lifetimeCare(input);
      setFeedback(input.action === 'stock' ? '已把一份粮放在它能吃到的地方。' : input.action === 'tend' ? '照护已记下，身体状态已更新。' : '已经查看这次觅食的结果。');
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : '';
      if (code === 'CARE_NOT_NEEDED') {
        setFeedback('它现在暂时不需要照护。');
      } else {
        setFeedback(code === 'PREVIOUS_ACTION_CONFIRMED' ? '上一次照护已确认，请查看最新状态。' : '这次照护还没有确认，请查看状态后重试。');
      }
    } finally {setBusy(false);}
  }
  if (!life) return <Page title="成长手记"><Copy>暂时读不到它的成长记录。</Copy><Action label="重新读取" outline onPress={() => void session.refreshPetWorld()}/></Page>;
  const nickname = session.state.snapshot?.pet.nickname || '小伙伴', appearance = session.state.appearance ?? art.at(-1);
  const disabled = busy || !session.state.online;
  const month = '第 ' + life.month + ' 个月';
  const dateLabel = life.origin === 'legacy' ? '开始记录' : '出生';
  const heading = life.diedAt ? '纪念册' : '成长手记';
  return <Page title={heading} variant="album">
    <View style={styles.sheet}>
      <Portrait key={appearance?.posterPath} session={session} path={appearance?.posterPath} name={nickname} memorial={!!life.diedAt}/>
      <View style={styles.sheetText}><Text style={styles.kicker}>{life.diedAt ? '留在小屋的日子' : month + ' · ' + stageNames[life.stage]}</Text>
        <Text accessibilityRole="header" style={styles.name}>{nickname}</Text>
        <Text style={styles.caption}>{dateLabel}于{day(life.bornAt, life.birthTimezone)}</Text>
        {life.diedAt && <Text style={styles.caption}>告别于{day(life.diedAt, life.birthTimezone)}</Text>}
      </View>
    </View>
    {life.diedAt ? <>
      <Text style={styles.headline}>它留下的回忆</Text>
      <Action label="翻看共同经历" primary onPress={events}/>
      <Action label="读以前的对话" outline onPress={chat}/>
      <Action label="翻开相册" outline onPress={photos}/>
      <Action label="查看长期记忆" outline onPress={memories}/>
    </> : <>
      <Text style={styles.headline}>照料</Text>
      <Text style={styles.values}>健康 {Math.round(life.health)}　·　饱腹 {Math.round(life.fullness)}</Text>
      <Copy>家中备粮 {life.portions} 份，行囊中还有 {life.inventoryFood} 份。你离开时，它也能自己取食。</Copy>
      <Action label="从行囊备一份粮" primary disabled={disabled || life.inventoryFood < 1} onPress={()=>void care({action:'stock',portions:1})}/>
      <Action label="照护它" outline disabled={disabled || life.health >= 100 || !!life.nextTendAt && Date.parse(life.nextTendAt)>Date.parse(life.serverNow)} onPress={()=>void care({action:'tend'})}/>
      <Action label="陪它去觅食" outline disabled={disabled || !!life.nextForageAt && Date.parse(life.nextForageAt)>Date.parse(life.serverNow)} onPress={()=>void care({action:'forage'})}/>
      {!!feedback && <Text accessibilityLiveRegion="polite" style={styles.caption}>{feedback}</Text>}
      <Action label="查看生活事件" outline onPress={events}/>
    </>}
    <Text style={styles.headline}>逐月成长</Text>
    {selectedArt && <Modal visible transparent animationType="none" onRequestClose={()=>setSelectedMonth(undefined)} accessibilityViewIsModal>
      <SafeAreaView style={styles.photoOverlay}><View style={styles.monthPreview}>
        <Text accessibilityRole="header" style={styles.headline}>第 {selectedArt.month} 个月的{nickname}</Text>
        <Image source={session.personalArtSource(selectedArt.posterPath)} resizeMode="contain" accessibilityLabel={'第 '+selectedArt.month+' 个月的形象'} style={styles.monthPortrait}/>
        <Action label="收起照片" outline onPress={()=>setSelectedMonth(undefined)}/>
      </View></SafeAreaView></Modal>}
    {artError && <Action label="重新读取成长照片" outline onPress={()=>void loadArt()}/>}
    {life.months.slice().reverse().map(m => {
      const photo=art.find(a=>a.month===m.month);
      const label=m.month===1?'初生模样':m.month===life.month?'最近的模样':stageNames[m.stage];
      const row=<><View style={styles.monthArt}>{photo?<Image source={session.personalArtSource(photo.posterPath)} resizeMode="contain" style={styles.monthThumb}/>:<Icon name="leaf" size={16} color={colors.muted}/>}</View>
        <View style={styles.sheetText}><Text style={styles.monthNum}>第 {m.month} 个月 · {label}</Text>
        <Text style={styles.caption}>{day(m.startedAt,life.birthTimezone)} · {stageNames[m.stage]}</Text></View>
        {photo&&<Icon name="arrow" size={15} color={colors.green}/>}</>;
      return photo?<Pressable key={m.month} accessibilityRole="button" accessibilityLabel={'看第 '+m.month+' 个月的照片，'+label} onPress={()=>setSelectedMonth(m.month)} style={styles.month}>{row}</Pressable>:<View key={m.month} style={styles.month}>{row}</View>;
    })}
    {!!life.birthPillars?.length && <Copy>{nickname}的生辰　{life.birthPillars.join(' · ')}</Copy>}
  </Page>;
}

function Portrait({session,path,name,memorial}: {session:Session;path?:string;name:string;memorial:boolean}) {
  const [failed,setFailed]=useState(false);
  return path&&!failed ? <Image accessibilityLabel={name+'的肖像'} resizeMode="contain" source={session.personalArtSource(path)} style={styles.portrait} onError={()=>setFailed(true)}/> :
    <View style={styles.imprint}><Icon name={memorial?'leaf':'paw'} size={32} color={colors.green}/></View>;
}

export function ChatArchive({session}: {session:Session}) {
  const [turns, setTurns] = useState<ChatTurnView[]>([]);
  const [before, setBefore] = useState<string|null>(null);
  const [error, setError] = useState(false), [busy,setBusy] = useState(false), [loaded,setLoaded] = useState(false);
  const petId = session.state.snapshot?.pet.id;
  async function load(cursor?:string) {
    if (busy) return;
    setBusy(true); setError(false);
    try {
      const response = await session.chatRead('/me/pet/chat' + (cursor ? '?before=' + encodeURIComponent(cursor) : ''));
      if (!history(response) || response.petId !== petId) throw new Error('INVALID_RESPONSE');
      setTurns(previous => cursor ? [...response.turns.filter(a => !previous.some(b => a.id === b.id)),...previous] : response.turns);
      setBefore(response.before); setLoaded(true);
    } catch {setError(true);} finally {setBusy(false);}
  }
  useEffect(() => {void load();}, [petId]);
  return <Page title="以前的对话">
    {before && <Action label="查看更早的对话" outline disabled={busy} onPress={()=>void load(before)}/>}
    {error && <Action label="重新读取对话" outline disabled={busy} onPress={()=>void load(before ?? undefined)}/>}
    {!turns.length && <Copy>{loaded ? '这里还没有保存的对话。' : '正在翻开对话…'}</Copy>}
    {turns.map(turn => <View key={turn.id} style={styles.turn}>
      <Text style={styles.kicker}>{new Date(turn.createdAt).toLocaleDateString()}</Text>
      {!!turn.userText && <Text selectable style={styles.values}>你 · {turn.userText}</Text>}
      {turn.images?.map(image => <Picture key={image.id} session={session} image={image} download/>)}
      {!!turn.reply && <Text selectable style={styles.values}>{session.state.snapshot?.pet.nickname} · {turn.reply}</Text>}
      {turn.imageJob?.image && <Picture session={session} image={turn.imageJob.image} download/>}
    </View>)}
  </Page>;
}

const styles = StyleSheet.create({
  photoOverlay:{flex:1,backgroundColor:'rgba(56,43,32,.56)',justifyContent:'center',padding:24},monthPreview:{gap:12,backgroundColor:colors.paper,padding:18,borderRadius:20},monthPortrait:{width:'100%',height:215},
  sheet:{flexDirection:'row',alignItems:'center',gap:14,backgroundColor:colors.slip,padding:17,borderTopLeftRadius:26,borderTopRightRadius:9,borderBottomLeftRadius:9,borderBottomRightRadius:20},
  sheetText:{flex:1,gap:4}, portrait:{width:72,height:82}, imprint:{width:58,height:68,alignItems:'center',justifyContent:'center'},
  kicker:{fontSize:13,lineHeight:20,color:colors.green}, name:{fontFamily:titleFont,fontSize:26,lineHeight:38,color:colors.ink},
  headline:{fontFamily:titleFont,fontSize:21,lineHeight:30,color:colors.ink,marginTop:12}, caption:{fontSize:13,lineHeight:21,color:colors.muted},
  values:{color:colors.ink,fontSize:16,lineHeight:25},monthThumb:{width:48,height:52},monthArt:{width:48,minHeight:46,backgroundColor:colors.lift,borderRadius:10,alignItems:'center',justifyContent:'center'},month:{flexDirection:'row',alignItems:'center',gap:12,paddingVertical:9,borderBottomWidth:StyleSheet.hairlineWidth,borderColor:colors.line},monthNum:{fontFamily:titleFont,fontSize:17,color:colors.green},
  turn:{gap:7,paddingVertical:12,borderBottomWidth:StyleSheet.hairlineWidth,borderColor:colors.line},
});
