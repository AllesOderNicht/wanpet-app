import React, {useEffect, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import type {CollectionLine, PostcardView} from '../../../../packages/contracts/src';
import {PetLoading} from '../components/PetLoading';
import {ImageViewer} from '../components/chat/ImageViewer';
import type {Session} from '../session/Session';
import type {PageProps} from './Pages';
import {Action, bodyFont, catalog, colors, Copy, Empty, Icon, Page, s, titleFont} from './shared';
import {isPainting, useTravelPostcards} from './useTravelPostcards';

export type MailboxSelection =
  | {kind: 'trip'; card: PostcardView; before: string | null}
  | {kind: 'theme' | 'souvenir'; item: CollectionLine};
type MailboxProps = Pick<PageProps, 'state'> & Partial<Pick<PageProps, 'session' | 'open'>> & {
  onSelect?: (selection: MailboxSelection) => void;
};

function dateText(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日` : '';
}

function describe(selection: MailboxSelection) {
  const itemId = selection.kind === 'trip' ? selection.card.theme : selection.item.itemId;
  const date = dateText(selection.kind === 'trip' ? selection.card.createdAt : selection.item.firstCollectedAt);
  const title = catalog[itemId]?.name ?? (selection.kind === 'souvenir' ? '旅行纪念品' : '旅途明信片');
  const quantity = selection.kind !== 'trip' && selection.item.quantity > 1 ? ` · ${selection.item.quantity} 份` : '';
  return {itemId, title, date, quantity, dateLabel: selection.kind === 'trip' ? '出行日期' : '首次收藏'};
}

function Artwork({selection, session, full = false}: {selection: MailboxSelection; session?: Session; full?: boolean}) {
  const {itemId, title} = describe(selection);
  const asset = catalog[itemId]?.art;
  const image = selection.kind === 'trip' && !isPainting(selection.card) ? selection.card.job.image : null;
  const [failedId, setFailedId] = useState<string>();
  const [viewing, setViewing] = useState(false);
  const remote = session?.state.account && session.state.online !== false && image && image.id !== failedId ? image : null;
  const source = remote && session ? session.imageSource(remote.id, !full) : asset;
  const isObject = selection.kind === 'souvenir';
  const body = source ? (
    <Image accessible={false} source={source} resizeMode={full || isObject ? 'contain' : 'cover'}
      style={styles.fill} onError={remote ? () => setFailedId(remote.id) : undefined}/>
  ) : <Icon name={isObject ? 'leaf' : 'book'} size={32} color={colors.muted}/>;
  if (!full) return <View style={[styles.paper, styles.cover]}>
    <View style={[styles.imageWell, isObject && styles.objectWell]}>{body}</View>
  </View>;
  const ratio = remote ? remote.width / remote.height : isObject ? 1 : 4 / 3;
  return <View style={styles.paper}>
    {remote && session ? <>
      <Pressable accessibilityRole="button" accessibilityLabel={`查看${title}原图`} onPress={() => setViewing(true)}
        style={[styles.imageWell, {aspectRatio: ratio}]}>{body}</Pressable>
      {viewing && <ImageViewer session={session} image={remote} visible onClose={() => setViewing(false)}/>}
    </> : <View accessible accessibilityRole="image" accessibilityLabel={title}
      style={[styles.imageWell, {aspectRatio: ratio}, isObject && styles.objectWell]}>{body}</View>}
  </View>;
}

function keyOf(entry: MailboxSelection) {
  return entry.kind === 'trip' ? entry.card.tripId : entry.item.itemId;
}

function CardGrid({entries, session, onSelect}: {
  entries: MailboxSelection[]; session?: Session; onSelect?: MailboxProps['onSelect'];
}) {
  const {width, fontScale} = useWindowDimensions();
  // Reserve enough space for Chinese titles and the date as Dynamic Type grows.
  const [gridWidth, setGridWidth] = useState<number>();
  const columns = ((gridWidth ?? width - 40) - 14) / 2 >= 141 * Math.max(1, fontScale) ? 2 : 1;
  const rows: React.ReactNode[] = [];
  for (let start = 0; start < entries.length; start += columns) {
    const cells = entries.slice(start, start + columns);
    rows.push(<View key={keyOf(cells[0])} style={styles.row}>
      {cells.map(entry => {
        const {title, date, dateLabel, quantity} = describe(entry);
        return <Pressable key={keyOf(entry)} accessibilityRole="button"
          accessibilityLabel={`打开${title}，${dateLabel} ${date}${quantity}`}
          onPress={() => onSelect?.(entry)} style={({pressed}) => [styles.cell, pressed && styles.pressed]}>
          <Artwork selection={entry} session={session}/>
          <Text style={styles.cardTitle} numberOfLines={2}>{title}</Text>
          <Text style={styles.date}>{date}{quantity}</Text>
        </Pressable>;
      })}
      {cells.length < columns && <View style={styles.cell} accessible={false}/>}
    </View>);
  }
  return <View style={styles.grid} onLayout={event => setGridWidth(event.nativeEvent.layout.width)}>{rows}</View>;
}

export function CollectionPage(props: MailboxProps) {
  return <Mailbox key={props.state.account?.id} {...props}/>;
}

function Mailbox({state, session, open, onSelect}: MailboxProps) {
  const [tab, setTab] = useState<'postcards' | 'souvenirs'>('postcards');
  const feed = useTravelPostcards(session, tab === 'postcards' && state.online);
  const inventory = [...(state.snapshot?.collection ?? [])].sort((a, b) => b.firstCollectedAt.localeCompare(a.firstCollectedAt));
  const trips = (feed.history?.items ?? []).filter(card => card.claimed);
  const counts = new Map<string, number>();
  const cards: MailboxSelection[] = trips.map((card, i) => {
    counts.set(card.theme, (counts.get(card.theme) ?? 0) + 1);
    return {kind: 'trip', card, before: trips[i - 1]?.job.id ?? null};
  });
  const themes = inventory.filter(item => !catalog[item.itemId] || catalog[item.itemId].kind === 'postcard');
  const summaries: MailboxSelection[] = !feed.history?.before ? themes
    .filter(item => item.quantity > (counts.get(item.itemId) ?? 0)).map(item => ({kind: 'theme', item})) : [];
  const souvenirs: MailboxSelection[] = inventory.filter(item => catalog[item.itemId]?.kind === 'supply')
    .map(item => ({kind: 'souvenir', item}));
  const grid = (entries: MailboxSelection[]) => <CardGrid entries={entries} session={session} onSelect={onSelect}/>;
  const loading = !!session && state.online && !feed.history && !feed.readError;

  return <Page title="旅行信箱" variant="album" titleStyle={styles.title} contentStyle={styles.content}>
    <View style={styles.tabs} accessibilityRole="tablist">
      {(['postcards', 'souvenirs'] as const).map(id => {
        const selected = tab === id;
        return <Pressable key={id} accessibilityRole="tab" accessibilityState={{selected}}
          onPress={() => setTab(id)} style={styles.tab}>
          <Text style={[styles.tabText, selected && styles.selected]}>{id === 'postcards' ? '明信片' : '纪念品'}</Text>
          <View style={[styles.underline, selected && styles.activeLine]}/>
        </Pressable>;
      })}
    </View>
    {tab === 'souvenirs' ? souvenirs.length ? grid(souvenirs) : (
      <View style={styles.emptySouvenirs}>
        <Icon name="leaf" size={30} color={colors.green}/>
        <Copy style={styles.emptyCopy}>旅途带回的小小纪念，会收在这里。</Copy>
      </View>
    ) : <>
      {!!cards.length && grid(cards)}
      {!!summaries.length && <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.groupTitle}>按主题收藏</Text>
        {grid(summaries)}
      </View>}
      {!cards.length && !summaries.length && (loading ? <View style={s.loadingSection}>
        <PetLoading size={116} accessibilityLabel="正在读取明信片"/>
      </View> : !feed.readError && (state.online || !session) ? (
        <Empty icon="book" title="第一张明信片，还在路上">
          <Action size="small" themeRole="primary" primary label="为下一段旅途整理行囊" onPress={() => open?.('bag')}/>
        </Empty>
      ) : null)}
      {feed.history?.before && <Action label={feed.readingMore ? '正在读取明信片…' : '查看更多明信片'}
        busy={feed.readingMore} disabled={!state.online} onPress={() => {void feed.more();}}/>}
      {(feed.readError || feed.moreError) && <Text accessibilityRole="alert" style={styles.date}>明信片暂时未能同步。</Text>}
    </>}
  </Page>;
}

export function DetailPage({selection, session}: {selection: MailboxSelection | null; session?: Session}) {
  if (!selection) return <Page title="旅行信箱"><Copy>请返回信箱选择一份收藏。</Copy></Page>;
  return <MailboxDetail key={selection.kind === 'trip' ? selection.card.tripId : selection.item.itemId}
    selection={selection} session={session}/>;
}

function MailboxDetail({selection, session}: {selection: MailboxSelection; session?: Session}) {
  // A paginated selection already contains its picture. Only a pending job needs a new read.
  const pending = selection.kind === 'trip' && isPainting(selection.card);
  const [finished, setFinished] = useState(false);
  const feed = useTravelPostcards(session, pending && !finished && session?.state.online !== false, selection.kind === 'trip' ? selection.before : null);
  const refreshed = selection.kind === 'trip' && feed.history?.items.find(card => card.claimed && card.tripId === selection.card.tripId);
  useEffect(() => { if (refreshed && !isPainting(refreshed)) setFinished(true); }, [refreshed]);
  const current = selection.kind === 'trip' && refreshed ? {...selection, card: refreshed} : selection;
  const {itemId, title, date, quantity, dateLabel} = describe(current);
  return <Page title={title}>
    <Artwork selection={current} session={session} full/>
    <Text style={styles.detailDate}>{dateLabel} · {date}{quantity}</Text>
    {!!catalog[itemId]?.detail && current.kind !== 'souvenir' && <Copy style={styles.detailCopy}>{catalog[itemId].detail}</Copy>}
    {current.kind === 'trip' && isPainting(current.card) && <Copy style={styles.date}>明信片绘制中</Copy>}
  </Page>;
}

const styles = StyleSheet.create({
  title: {fontFamily: titleFont, fontSize: 29, lineHeight: 40, color: colors.ink, textAlign: 'left'},
  content: {paddingHorizontal: 20, paddingTop: 0, paddingBottom: 24, gap: 8},
  tabs: {flexDirection: 'row', gap: 24, alignItems: 'flex-start'},
  tab: {minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center', gap: 5},
  tabText: {fontFamily: titleFont, fontSize: 16, lineHeight: 23, color: colors.muted},
  selected: {color: colors.ink},
  underline: {width: 18, height: 2, borderRadius: 1},
  activeLine: {backgroundColor: colors.ink},
  grid: {gap: 24},
  row: {flexDirection: 'row', columnGap: 14, alignItems: 'stretch'},
  cell: {flex: 1, minWidth: 0},
  pressed: {opacity: .78},
  paper: {
    padding: 6, borderRadius: 4, backgroundColor: colors.lift,
    shadowColor: '#554131', shadowOpacity: .14, shadowOffset: {width: 0, height: 2}, shadowRadius: 3, elevation: 2,
  },
  cover: {width: '100%', aspectRatio: 4 / 5},
  imageWell: {flexGrow: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: 2},
  objectWell: {padding: '12%'},
  fill: {width: '100%', height: '100%'},
  cardTitle: {flexGrow: 1, marginTop: 9, marginHorizontal: 2, fontFamily: titleFont, fontSize: 17, lineHeight: 24, color: colors.ink, textAlign: 'center'},
  date: {marginTop: 2, fontFamily: bodyFont, fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center'},
  group: {gap: 12},
  groupTitle: {fontFamily: titleFont, fontSize: 16, lineHeight: 23, color: colors.muted},
  emptySouvenirs: {alignItems: 'center', paddingVertical: 36, gap: 12},
  emptyCopy: {textAlign: 'center', color: colors.muted},
  detailDate: {fontFamily: bodyFont, fontSize: 14, lineHeight: 22, color: colors.muted, textAlign: 'center'},
  detailCopy: {alignSelf: 'center', textAlign: 'center', paddingHorizontal: 12},
});
