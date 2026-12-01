import React, { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CatActivity, CatLifeView } from '../../../../packages/contracts/src/index';
import { PetVitals } from '../components/PetVitals';
import { Action, colors, Copy as BodyCopy, Empty, Icon, Page, titleFont } from './shared';

type Props = {
  life?: CatLifeView | null;
  health?: number;
  fullness?: number;
  savedPortions?: number;
  onStock?: () => void;
  nickname?: string;
  overview?: ReactNode;
  close: () => void;
  onChat?: () => void;
  onCushion: (spot: 'sunny' | 'shelter') => void;
  busy?: boolean;
  onCare?: (operation: 'feed' | 'refill_water' | 'clean_toilet', source: 'basic' | 'inventory') => void;
  onInvite?: (activity: CatActivity) => void;
};

function Copy({ style, ...props }: React.ComponentProps<typeof BodyCopy>) {
  return <BodyCopy {...props} style={[{ fontSize: 13, lineHeight: 20 }, style]} />;
}

function percent(value?: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(1, value)) * 100)
    : null;
}

function PortionDots({ count, max = 3 }: { count: number; max?: number }) {
  return (
    <View accessible={false} style={styles.dotsRow}>
      {Array.from({ length: max }, (_, i) => (
        <View key={i} style={[styles.portionDot, i < count && styles.portionDotActive]} />
      ))}
    </View>
  );
}

export function CatLifePage({
  life,
  health,
  fullness,
  savedPortions,
  onStock,
  nickname,
  overview,
  close,
  onCushion,
  busy = false,
  onCare,
  onInvite,
  onChat,
}: Props) {
  const temperament = life?.profile?.temperament ?? life?.temperament;
  const facilities = life?.facilities;
  const traits = temperament
    ? [
        temperament.curiosity > 0.5 ? '喜欢四处看看' : '喜欢熟悉的地方',
        temperament.sociability > 0.5 ? '愿意靠近你' : '亲近也有自己的节奏',
        temperament.sensitivity > 0.5 ? '对动静比较敏感' : '遇事慢悠悠',
      ]
    : [];
  const mood = life?.mood
    ? {
        relaxed: '悠闲自在',
        curious: '有些好奇',
        happy: '心情不错',
        sleepy: '有点困了',
        uneasy: '想安静一会儿',
      }[life.mood.label]
    : null;

  const careDisabled = busy || !facilities || !onCare;
  const toiletOccupied = life?.intent?.activity === 'toilet' && life.intent.stage !== 'completed';
  const foodFull = !!facilities && facilities.food.portions >= 3;
  const waterFull = !!facilities && facilities.water.portions >= 3;
  const toiletClean = !!facilities && facilities.toilet.uses === 0 && facilities.toilet.cleanliness >= 1;

  return (
    <Page
      variant="status"
      title="照料"
      subtitle={
        nickname || life?.profile
          ? `${nickname ?? life?.profile?.nickname}的吃喝、休息和一点陪伴`
          : '看看它需要什么，也留一点自己的时间'
      }>
      {overview}

      <View style={styles.statusCard}>
        <View style={styles.statusCardHeader}>
          <Text style={styles.cardTitle}>状态指标</Text>
          {mood && (
            <View style={styles.moodBadge}>
              <Text style={styles.moodBadgeText}>此刻 · {mood}</Text>
            </View>
          )}
        </View>
        <PetVitals life={life} health={health} fullness={fullness} />
        {(!life?.body || !facilities) && (
          <Copy style={styles.note}>
            {life ? '新的照顾记录还没送到。已有的小事和软垫位置会保留。' : '还没收到小屋的生活记录，稍后回来看看。'}
          </Copy>
        )}
      </View>

      <View style={styles.careCard}>
        <View style={styles.facilityHeader}>
          <View style={styles.facilityTitleRow}>
            <Icon name="heart" size={16} color={colors.green} />
            <Text accessibilityRole="header" style={styles.heading}>
              添一点吃喝
            </Text>
          </View>
          {savedPortions === undefined && facilities && <PortionDots count={facilities.food.portions} />}
        </View>
        {savedPortions !== undefined ? <>
          <Copy>家里备有 {savedPortions} 份粮。它饿了会自己吃。</Copy>
          <Action label="查看备粮与照护" outline onPress={onStock ?? (()=>{})}/>
        </> : <><Copy>
          {facilities
            ? `食盆里还有 ${facilities.food.portions} 份${foodFull ? '，已经盛满了。' : '。'}`
            : '食盆的份数还没更新。'}
        </Copy>
        <View style={styles.actions}>
          <View style={styles.action}>
            <Action
              size="small"
              label="添一份基础口粮"
              primary
              tone="peach"
              disabled={careDisabled || foodFull}
              onPress={() => onCare?.('feed', 'basic')}
            />
          </View>
          <View style={styles.action}>
            <Action
              size="small"
              label="用一份背包食物"
              outline
              disabled={careDisabled || foodFull}
              onPress={() => onCare?.('feed', 'inventory')}
            />
          </View>
        </View>
        <Copy style={styles.note}>选用背包食物会扣除 1 份旅行食物。</Copy></>}

        <View style={styles.facilityDivider} />

        <View style={styles.facilityRowInline}>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={styles.facilityHeader}>
              <Text style={styles.subHeading}>清水碗</Text>
              {facilities && <PortionDots count={facilities.water.portions} />}
            </View>
            <Copy>
              {facilities
                ? `水碗里还有 ${facilities.water.portions} 份${waterFull ? '，已经添满了。' : '。'}`
                : '水碗的份数还没更新。'}
            </Copy>
          </View>
          <Action
            size="small"
            label="添满清水"
            outline
            disabled={careDisabled || waterFull}
            onPress={() => onCare?.('refill_water', 'basic')}
          />
        </View>

        <View style={styles.facilityDivider} />

        <View style={styles.facilityRowInline}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text accessibilityRole="header" style={styles.subHeading}>
              收拾猫砂盆
            </Text>
            <Copy>
              {facilities
                ? `干净程度 ${percent(facilities.toilet.cleanliness)}% · 已使用 ${facilities.toilet.uses} 次`
                : '猫砂盆的记录还没更新。'}
            </Copy>
            {toiletOccupied && <Copy style={styles.note}>它正在使用，等它出来再清理。</Copy>}
          </View>
          <Action
            size="small"
            label={toiletClean ? '猫砂盆还很干净' : '清理猫砂盆'}
            outline
            disabled={careDisabled || toiletOccupied || toiletClean}
            onPress={() => onCare?.('clean_toilet', 'basic')}
          />
        </View>
      </View>

      {life?.version === 3 ? (
        <View style={styles.careCard}>
          <Text accessibilityRole="header" style={styles.heading}>
            陪它聊一会儿
          </Text>
          <Copy>想一起看书或休息，都可以直接告诉它。</Copy>
          {onChat && (
            <Action size="small" label="去和它聊聊" themeRole="primary" primary icon="chat" onPress={onChat} />
          )}
        </View>
      ) : (
        <View style={styles.careCard}>
          <Text accessibilityRole="header" style={styles.heading}>
            想邀请它做什么
          </Text>
          <Copy>轻轻招呼一声。它会按自己的状态决定，不一定马上过来。</Copy>
          {life?.activities?.length ? (
            <View style={styles.actions}>
              {life.activities.map(activity => (
                <View key={activity.id} style={styles.action}>
                  <Action
                    size="small"
                    outline
                    label={`邀请它${activity.label}`}
                    disabled={busy || !onInvite || !activity.available}
                    onPress={() => onInvite?.(activity.id)}
                  />
                  {!activity.available && activity.reason && <Copy style={styles.reason}>{activity.reason}</Copy>}
                </View>
              ))}
            </View>
          ) : (
            <Copy style={styles.note}>等活动记录更新后，再邀请它做点小事。</Copy>
          )}
          {!!traits.length && (
            <View style={styles.traits}>
              {traits.map(text => (
                <Text key={text} style={styles.trait}>
                  {text}
                </Text>
              ))}
            </View>
          )}

          <View style={styles.facilityDivider} />

          <Text accessibilityRole="header" style={styles.heading}>
            留一处舒服的位置
          </Text>
          <Copy>把软垫放好，等它自己来。它也可能更喜欢原来的角落。</Copy>
          <View style={styles.actions}>
            <View style={styles.action}>
              <Action
                size="small"
                outline={life?.cushion !== 'sunny'}
                label={life?.cushion === 'sunny' ? '软垫在亮处' : '把软垫放到亮处'}
                disabled={busy || !life || life.cushion === 'sunny'}
                onPress={() => onCushion('sunny')}
              />
            </View>
            <View style={styles.action}>
              <Action
                size="small"
                outline={life?.cushion !== 'shelter'}
                label={life?.cushion === 'shelter' ? '软垫在安静角落' : '把软垫放到安静角落'}
                disabled={busy || !life || life.cushion === 'shelter'}
                onPress={() => onCushion('shelter')}
              />
            </View>
          </View>
        </View>
      )}

      {life?.version !== 3 && (
        <View style={styles.careCard}>
          <Text accessibilityRole="header" style={styles.heading}>
            最近的小事
          </Text>
          {life?.memories.length ? (
            life.memories.map(memory => (
              <View key={memory.id} style={styles.memory}>
                <Text style={styles.time}>
                  {new Date(memory.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                  {memory.kind === 'away' ? ' · 离开期间' : ''}
                </Text>
                <Copy>{memory.text}</Copy>
              </View>
            ))
          ) : (
            <Empty icon="paw" title="先陪它待一会儿">
              <Copy>吃饭、打盹、张望过的片刻，会慢慢留在这里。</Copy>
            </Empty>
          )}
        </View>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  statusCard: {
    backgroundColor: colors.lift,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 14,
    gap: 10,
  },
  statusCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  moodBadge: {
    backgroundColor: colors.selected,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
  },
  moodBadgeText: {
    fontFamily: titleFont,
    fontSize: 12,
    lineHeight: 18,
    color: colors.green,
  },
  careCard: {
    backgroundColor: colors.lift,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 14,
    gap: 10,
  },
  facilityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  facilityTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 5,
  },
  portionDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E4DAC8',
  },
  portionDotActive: {
    backgroundColor: '#6E9877',
  },
  facilityDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.line,
    marginVertical: 2,
  },
  facilityRowInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heading: {
    fontFamily: titleFont,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
  },
  subHeading: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
  },
  traits: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  trait: {
    fontSize: 12,
    color: colors.ink,
    backgroundColor: colors.mint,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  action: {
    flexGrow: 1,
    flexBasis: '45%',
    minWidth: 120,
    gap: 4,
  },
  reason: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
  memory: {
    borderLeftWidth: 2,
    borderColor: colors.green,
    backgroundColor: colors.slip,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  time: {
    fontSize: 11,
    color: colors.muted,
  },
  note: {
    fontSize: 12,
    lineHeight: 18,
  },
});
