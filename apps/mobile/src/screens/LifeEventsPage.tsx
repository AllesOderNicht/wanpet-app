import React, {useEffect, useState} from 'react';
import {Linking, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import type {LifeEventCard} from '../../../../packages/contracts/src/index';
import type {Session} from '../session/Session';
import {Action, colors, Copy, Icon, Page, titleFont} from './shared';

const labels = {open: '等你回应', responding: '正在回应', resolved: '已经发生', closed: '已结束'};
const dateTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export function EventRow({card, onPress}: {card: LifeEventCard; onPress: () => void}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${card.subject}，${labels[card.status]}`} onPress={onPress}
    style={({pressed}) => [styles.row, pressed && styles.pressed]}>
    <View style={styles.rowText}><Text style={styles.meta}>{labels[card.status]} · {dateTime(card.createdAt)}</Text>
      <Text style={styles.title}>{card.subject}</Text><Text style={styles.preview} numberOfLines={2}>{card.outcome?.reaction || card.currentState}</Text></View>
    <Icon name="arrow" size={17} color={colors.muted}/>
  </Pressable>;
}

export function LifeEventsPage({session, initialId, onSelect, historyOnly = false}: {session: Session; initialId?: string; onSelect:(id:string)=>void; historyOnly?: boolean}) {
  const [selected, select] = useState(initialId);
  const [free, setFree] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const events = session.state.eventCards ?? [];
  const card = events.find(item => item.id === selected);
  useEffect(() => { select(initialId); setFree(false); setDraft(''); setError(''); }, [initialId]);

  async function respond(optionId?: string) {
    if (!card || sending || (!optionId && !draft.trim())) return;
    setSending(true); setError('');
    try {
      await session.respondLifeEvent(card, optionId ? {optionId} : {text: draft.trim()});
      setFree(false); setDraft('');
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : '';
      setError(/STALE|REVISION|CHANGED|EXPIRED|CLOSED|RESOLVED|DECEASED/.test(code) ? '这件事有了新进展，已重新读取。' : '回应还没有得到确认，可以再试一次。');
    } finally { setSending(false); }
  }
  async function load(more = false) {
    if (loading) return;
    setLoading(true); setError('');
    try { await session.readLifeEvents(more); }
    catch { setError('暂时读不到生活手记，请稍后再试。'); }
    finally { setLoading(false); }
  }
  const errorView = error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null;
  if (card) {
    const canRespond = !historyOnly && card.status === 'open';
    return <Page title="生活事件" footer={free && canRespond ?
      <Action primary label={sending ? '正在送达…' : '送出回应'} disabled={sending || !draft.trim() || !session.state.online} onPress={() => void respond()}/> : undefined}>
      <Text style={styles.meta}>{labels[card.status]} · {dateTime(card.createdAt)}</Text>
      <Text style={styles.storyTitle} accessibilityRole="header">{card.subject}</Text>
      <Text style={styles.story}>{card.content}</Text>
      {card.news&&<View style={styles.result}><Text style={styles.meta}>{card.news.source} · 与它有关的消息</Text>
        <Text style={styles.story}>{card.news.title}</Text><Text style={styles.preview}>{card.news.relevance}</Text>
        <Pressable accessibilityRole="link" accessibilityLabel="阅读新闻来源" onPress={()=>void Linking.openURL(card.news!.url).catch(()=>setError('暂时无法打开新闻来源。'))} style={styles.source}><Text style={styles.sourceText}>阅读新闻来源 ↗</Text></Pressable></View>}
      <View style={styles.facts}>
        <Fact label="当前状态" value={card.currentState}/><Fact label="预计周期" value={card.expectedDuration}/>
        <Fact label="可能影响" value={card.possibleImpact}/>
        {card.status === 'open' && <Fact label="回应截止" value={dateTime(card.expiresAt)}/>}
      </View>
      {card.outcome && <View style={styles.result}><Text style={styles.meta}>{card.outcome.actor === 'pet' ? '它自己做了决定' : '你们一起经历了'} · {dateTime(card.outcome.at)}</Text>
        {!!card.outcome.response && <Text style={styles.preview}>你的回应 · {card.outcome.response}</Text>}
        <Text style={styles.story}>{card.outcome.reaction}</Text></View>}
      {card.status === 'responding' && <Copy>回应已送达，它正在想怎样做。</Copy>}
      {canRespond && <View style={styles.answers}>
        <Text style={styles.title}>你想怎样回应？</Text>
        {card.options.map(option => <Action key={option.id} label={option.label} outline disabled={sending || !session.state.online} onPress={() => void respond(option.id)}/>)}
        {free ? <TextInput accessibilityLabel="自由回应" multiline maxLength={500} autoFocus placeholder="写下你想怎样做…" placeholderTextColor={colors.muted}
          value={draft} onChangeText={setDraft} style={styles.input}/> : <Action label="我想这样做…" outline disabled={sending || !session.state.online} onPress={() => setFree(true)}/>}
      </View>}{errorView}
    </Page>;
  }
  const open = events.filter(event => ['open', 'responding'].includes(event.status));
  const ended = events.filter(event => ['resolved', 'closed'].includes(event.status));
  return <Page title={historyOnly ? '共同经历' : '生活手记'}>
    {!historyOnly && !!open.length && <><Text style={styles.section}>正在发生</Text>{open.map(item => <EventRow key={item.id} card={item} onPress={() => onSelect(item.id)}/>)}</>}
    {!!ended.length && <><Text style={styles.section}>留下的经历</Text>{ended.map(item => <EventRow key={item.id} card={item} onPress={() => onSelect(item.id)}/>)}</>}
    {(!session.state.eventCards || (!ended.length && (historyOnly || !open.length))) && <Copy>
      {session.state.eventCards ? '等它有了自己的经历，这里就会留下一页。' : '正在翻开生活手记…'}
    </Copy>}
    {(error || session.state.worldError) && <Action label="重新读取手记" outline disabled={loading} onPress={() => void load()}/>}
    {session.state.eventsBefore && <Action label={loading ? '正在翻页…' : '查看更早的经历'} outline disabled={loading} onPress={() => void load(true)}/>}
    {errorView}
  </Page>;
}
function Fact({label, value}: {label: string; value: string}) {
  return <View style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>;
}
const styles = StyleSheet.create({
  source: {minHeight:44,justifyContent:'center'}, sourceText:{fontSize:14,color:colors.green,textDecorationLine:'underline'},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 76, gap: 12, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line},
  rowText: {flex: 1, gap: 4}, pressed: {opacity: .7},
  section: {fontFamily: titleFont, fontSize: 19, lineHeight: 27, color: colors.green, marginTop: 6},
  meta: {fontSize: 12, lineHeight: 19, color: colors.muted},
  title: {fontFamily: titleFont, fontSize: 20, lineHeight: 29, color: colors.ink},
  preview: {fontSize: 14, lineHeight: 22, color: colors.muted},
  storyTitle: {fontFamily: titleFont, fontSize: 29, lineHeight: 40, color: colors.ink},
  story: {fontSize: 16, lineHeight: 27, color: colors.ink},
  facts: {borderLeftWidth: 3, borderLeftColor: colors.coral, paddingHorizontal: 14, paddingVertical: 4, gap: 9},
  fact: {flexDirection: 'row', alignItems: 'baseline', gap: 10}, factLabel: {fontSize: 13, lineHeight: 22, color: colors.muted},
  factValue: {flex: 1, fontSize: 14, lineHeight: 22, color: colors.ink}, answers: {gap: 10, marginVertical: 4},
  input: {backgroundColor: colors.lift, minHeight: 88, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.line, fontSize: 16, color: colors.ink, textAlignVertical: 'top'},
  result: {backgroundColor: colors.mint, borderRadius: 16, padding: 16, gap: 8}, error: {color: colors.error, fontSize: 15},
});
