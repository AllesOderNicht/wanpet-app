import React, {useEffect, useRef, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import type {PlatformBridge} from '../session/platform';
import type {Session} from '../session/Session';
import {PetLoading} from '../components/PetLoading';
import {Action, art, colors, Copy, Icon, Page, titleFont} from './shared';
import {useImageDraft} from './Images';

const failures: Record<string, string> = {
  ART_NOT_CONFIGURED: '绘图服务还在准备。你的出生请求已经保存，可以稍后再来。',
  ART_UPSTREAM_UNKNOWN: '画稿还没有得到确认。再次查看可以核对原来的请求。',
  BIRTH_ROLLOUT_PAUSED: '这段时间暂停接收新幼宠。你可以稍后回来提交。',
  IMAGE_NOT_FOUND: '有一张参考图已失效，请移除后重新上传。',
  ART_INVALID_BASE: '第一张设定图还没画好，可以用原来的描述重新绘制。',
  ART_DAILY_LIMIT: '今天的绘图额度已用完，你的描述和图片已经保存。',
  ART_INVALID_FRAMES: '它的肖像已保存。再试一次，会沿用这张肖像绘制动作。',
  ART_PROVIDER_FAILED: '这次绘制暂时中断，可以用原来的描述重试。',
  NETWORK: '暂时连不上小屋。检查网络后可以再试一次。',
};

export function BirthPage({session, platform}: {session: Session; platform: PlatformBridge}) {
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const owner = session.state.account?.id ?? '';
  const current = () => mounted.current && session.state.account?.id === owner;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const photos = useImageDraft(session, platform, current, owner);
  const birth = session.state.birth;
  const pending = birth?.status === 'queued' || birth?.status === 'generating' || birth?.status === 'ready';
  const failed = birth?.status === 'failed';
  const awaitingReceipt = failed && birth?.error === 'ART_UPSTREAM_UNKNOWN';
  const redrawMotion = failed && birth?.error === 'ART_INVALID_FRAMES';
  const retryLabel = awaitingReceipt ? '查看绘制进度' : redrawMotion ? '重绘动作' : '重新绘制';
  const statusError = birth?.error ? failures[birth.error] : '';
  async function submit() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (awaitingReceipt) await session.refresh();
      else if (failed) await session.submitBirth();
      else await session.submitBirth({text: description.trim(), imageIds: photos.ids, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'});
    } catch (cause) {
      if (current()) setError(failures[cause instanceof Error ? cause.message : ''] ?? '请求没有得到确认，请再试一次。');
    } finally { if (current()) setBusy(false); }
  }
  if (pending || failed) {
    return <Page title={failed ? '小家还在等它' : '小家正在等它'} variant="form"
      footer={failed ? <Action label={busy ? '正在确认…' : retryLabel} primary disabled={busy} onPress={() => void submit()}/> : undefined}>
      <View style={styles.window}><Image source={art.room} style={styles.room} resizeMode="cover" accessible={false}/></View>
      <Text accessibilityRole="header" style={styles.heading}>{awaitingReceipt ? '正在确认画稿进度' : redrawMotion ? '它的动作还没画好' : failed ? '这次绘制中断了' : birth?.status === 'queued' ? '已经收到你的想法' : birth?.status === 'ready' ? '它准备好回家了' : '正在绘制它的模样和动作'}</Text>
      <Copy>{failed ? statusError || '原来的描述和参考图还在。再试一次就能继续。' : '你可以先离开。再回来的时候，会接着查看这一次的进度。'}</Copy>
      {!failed && <PetLoading size={120} accessibilityLabel="正在准备幼宠"/>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </Page>;
  }
  return <Page title="初次相遇" variant="form" footer={<Action label={busy ? '已提交，正在确认…' : '迎接我的幼宠'} primary
    disabled={busy || photos.working || !photos.ready || (!description.trim() && !photos.ids.length)} onPress={() => void submit()}/>}>
    <View style={styles.window}><Image source={art.room} style={styles.room} resizeMode="cover" accessible={false}/></View>
    <Text accessibilityRole="header" style={styles.heading}>你想遇见怎样的它？</Text>
    <Copy>写下它的模样，或放一张参考照片。它也可以是你想象中独有的小生物。</Copy>
    <TextInput accessibilityLabel="幼宠描述" placeholder="比如，背上长着绒苔，听见雨声就会探头……" placeholderTextColor={colors.muted}
      multiline maxLength={1000} editable={!busy} value={description} onChangeText={setDescription} style={styles.input}/>
    {photos.previews}
    <Pressable accessibilityRole="button" disabled={busy || photos.working || photos.items.length >= 4}
      accessibilityState={{disabled: busy || photos.working || photos.items.length >= 4}} onPress={() => void photos.pick(false)}
      style={({pressed}) => [styles.photo, pressed && styles.pressed]}>
      <Icon name="photo" size={20}/><Text style={styles.photoText}>{photos.working ? '正在上传参考图…' : '添加参考照片'}</Text>
    </Pressable>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </Page>;
}
const styles = StyleSheet.create({
  window: {height: 142, overflow: 'hidden', borderTopLeftRadius: 38, borderTopRightRadius: 38, borderBottomLeftRadius: 9, borderBottomRightRadius: 9, backgroundColor: colors.slip},
  room: {width: '100%', height: '100%'},
  heading: {fontFamily: titleFont, fontSize: 25, lineHeight: 35, color: colors.ink, marginTop: 7},
  input: {minHeight: 112, color: colors.ink, backgroundColor: colors.lift, borderColor: colors.line, borderWidth: 1, borderRadius: 14, paddingHorizontal: 15, paddingVertical: 13, fontSize: 16, lineHeight: 23, textAlignVertical: 'top'},
  photo: {alignSelf: 'flex-start', flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 48, paddingHorizontal: 4},
  photoText: {fontFamily: titleFont, color: colors.green, fontSize: 16}, pressed: {opacity: .7}, error: {color: colors.error, fontSize: 15},
});
