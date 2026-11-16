import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import type { Session, SessionState } from '../session/Session';
import { Action, art, Art, catalog, colors, Copy, Empty, Icon, Page, Postcard, s, titleFont } from './shared';
import { PostcardPictures } from './Images';
export {CollectionPage, DetailPage} from './TravelMailbox';

export type PageName =
  | 'home'
  | 'bag'
  | 'trip'
  | 'collection'
  | 'return'
  | 'settings'
  | 'door'
  | 'account'
  | 'password'
  | 'logout'
  | 'detail'
  | 'auth'
  | 'cat-life'
  | 'chat'
  | 'pet-profile'
  | 'create'
  | 'memories'
  | 'environment'
  | 'journal';

export type PageProps = {
  session: Session;
  state: SessionState;
  open: (page: PageName) => void;
};

export type Preferences = {
  automatic: boolean;
  reduced: boolean;
  labels?: boolean;
};

function Field({
  label,
  value,
  onChange,
  secret = false,
  placeholder,
  email = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  secret?: boolean;
  placeholder?: string;
  email?: boolean;
}) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholder={placeholder ?? label}
        placeholderTextColor={colors.muted}
        value={value}
        onChangeText={onChange}
        autoCorrect={false}
        autoCapitalize="none"
        secureTextEntry={secret}
        keyboardType={email ? 'email-address' : 'default'}
        textContentType={email ? 'emailAddress' : secret ? 'password' : 'nickname'}
        style={s.input}
      />
    </View>
  );
}

export function AuthPage({ session, state }: Pick<PageProps, 'session' | 'state'>) {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [registration, setRegistration] = useState(false);
  const passwordLength = Array.from(password).length;
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const validName = !!username.trim() && Array.from(username.trim()).length <= 32;

  return (
    <Page
      variant="form"
      title={registration ? '留一盏属于你的灯' : '推门，回到小屋'}
      subtitle={registration ? '和小猫开启安静的日常' : '窗边的阳光还为你留着'}
      footer={
        <>
          <Action
            label={state.busy ? '正在打开小屋…' : registration ? '创建账号并回家' : '登录并回家'}
            busy={state.busy}
            themeRole="primary"
            primary
            disabled={
              state.busy ||
              !validEmail ||
              (registration && !validName) ||
              passwordLength < 9 ||
              passwordLength > 128
            }
            onPress={() => {
              const secret = password;
              setPassword('');
              void session.authenticate(
                email.trim().toLowerCase(),
                secret,
                registration,
                registration ? username.trim() : undefined,
              );
            }}
          />
          <Action
            label={registration ? '已有账号，去登录' : '第一次来，创建账号'}
            themeRole="secondary"
            outline
            disabled={state.busy}
            onPress={() => {
              setRegistration(!registration);
              setPassword('');
              session.clearError();
            }}
          />
        </>
      }>
      <View style={styles.authCard}>
        <Field label="邮箱" value={email} onChange={setEmail} email placeholder="用于登录的邮箱" />
        {registration && (
          <Field label="用户名" value={username} onChange={setUsername} placeholder="希望宠物叫你什么" />
        )}
        <Field label="密码" value={password} onChange={setPassword} secret placeholder="至少 9 个字符" />
        <Copy style={styles.fine}>登录后会记住你，关闭应用后也不用重新登录。</Copy>
      </View>
    </Page>
  );
}

export function BagPage({
  session,
  state,
  open,
  draft,
  onDraftChange,
}: PageProps & { draft?: string[]; onDraftChange?: (value: string[]) => void }) {
  const [local, setLocal] = useState<string[]>([]);
  const selected = draft ?? local;
  const change = onDraftChange ?? setLocal;
  const { width } = useWindowDimensions();
  const items = ['test_food', 'test_supply'];
  const quantity = (id: string) => state.snapshot?.inventory.find(i => i.itemId === id)?.quantity ?? 0;
  const conflict = selected.some(id => quantity(id) < 1);
  const unavailable = state.busy || !state.online || !!state.pending || !!state.snapshot?.activeTrip;

  async function depart() {
    const owner = state.account?.id;
    await session.startTrip(selected);
    if (session.state.account?.id === owner && session.state.snapshot?.activeTrip && !session.state.pending) {
      change([]);
      open('trip');
    }
  }

  return (
    <Page
      title="带一点心意"
      subtitle="挑选这次出门带上的物品"
      footer={
        <Action
          label={
            state.busy ? '正在准备出门…' : state.snapshot?.activeTrip ? '已有旅途，暂不能出发' : '带好行囊，出发'
          }
          busy={state.busy}
          themeRole="primary"
          primary
          icon="paw"
          disabled={!selected.length || conflict || unavailable}
          onPress={() => {
            void depart();
          }}
        />
      }>
      <View style={styles.bagContent}>
        <View style={styles.bundleTray}>
          <View style={styles.bundleLeft}>
            <Image source={art.bundle} resizeMode="contain" style={styles.bundleImage} />
            <View style={styles.bundleBadge}>
              <Text style={styles.bundleBadgeText}>已装好 {selected.length} / 2 件</Text>
            </View>
          </View>
          <View style={styles.slotList}>
            {[0, 1].map(slotIndex => {
              const itemId = selected[slotIndex];
              const entry = itemId ? catalog[itemId] : undefined;
              return (
                <View key={slotIndex} style={[styles.slotBox, !!entry && styles.slotBoxFilled]}>
                  {entry ? (
                    <>
                      <View style={styles.slotArtWrap}>
                        <Art source={entry.art} height={36} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.slotItemName}>{entry.short ?? entry.name}</Text>
                        <Text style={styles.slotItemHint}>带 1 份</Text>
                      </View>
                    </>
                  ) : (
                    <Text style={styles.slotEmptyText}>行囊空位 {slotIndex + 1}</Text>
                  )}
                </View>
              );
            })}
          </View>
        </View>

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionLabel}>小物件托盘</Text>
          <Text style={styles.sectionHint}>轻点放入或取出 · 每种带 1 份</Text>
        </View>

        <View style={s.row}>
          {items.map(id => {
            const entry = catalog[id];
            const checked = selected.includes(id);
            const count = quantity(id);
            const disabled = state.busy || !!state.pending || (!checked && count < 1);
            return (
              <Pressable
                key={id}
                accessibilityRole="checkbox"
                accessibilityLabel={entry.name}
                accessibilityState={{ checked, disabled }}
                disabled={disabled}
                onPress={() => change(checked ? selected.filter(v => v !== id) : [...selected, id])}
                style={[s.item, checked && s.selected, disabled && { opacity: 0.55 }]}>
                <View style={styles.stickerTopRow}>
                  <View style={[s.check, checked && s.checkSelected]}>
                    {checked && <Icon name="check" size={12} color="#FFFDF8" />}
                  </View>
                  <View style={[styles.stockPill, count < 1 && styles.stockPillEmpty]}>
                    <Text style={[styles.stockPillText, count < 1 && styles.stockPillTextEmpty]}>
                      {count ? `拥有 ${count} 份` : '已用完'}
                    </Text>
                  </View>
                </View>
                <Art source={entry.art} height={width < 340 ? 64 : 74} />
                <Text style={s.itemTitle}>{entry.short ?? entry.name}</Text>
              </Pressable>
            );
          })}
        </View>

        {conflict && <Copy style={s.center}>物品数量已更新，请调整已用完的物品。</Copy>}
        {state.snapshot?.activeTrip && <Copy style={s.center}>小猫已有一段旅途，回来后再整理新的行囊。</Copy>}
      </View>
    </Page>
  );
}

export function TripPage({ session, state, open }: PageProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const trip = state.snapshot?.activeTrip;
  const seconds = session.secondsRemaining();
  const ready = trip?.status === 'READY_TO_CLAIM';

  async function claim() {
    const owner = state.account?.id;
    await session.claimTrip();
    if (session.state.account?.id === owner && !session.state.pending && session.state.rewards.length) {
      open('return');
    }
  }

  if (!trip) {
    return (
      <Page
        title="门外，还有些风景"
        subtitle="行囊备好后，就可以出发看看"
        footer={<Action label="整理行囊" themeRole="primary" primary icon="bag" onPress={() => open('bag')} />}>
        <Empty
          icon="bag"
          title="远方还在等它"
          artSource={require('../../../../assets/ui/washi-v2/trip-bag.png')}
          artHeight={156}>
          <Copy style={s.center}>带上一点心意，{'\n'}去遇见下一段小小的风景。</Copy>
        </Empty>
      </Page>
    );
  }

  if (ready) {
    return (
      <Page
        title="听，是回家的声音"
        subtitle="它带回了一份新的回忆"
        footer={
          <Action
            label={state.busy ? '正在打开…' : '打开带回的礼物'}
            busy={state.busy}
            themeRole="primary"
            primary
            icon="mail"
            disabled={state.busy || !state.online || !!state.pending}
            onPress={() => {
              void claim();
            }}
          />
        }>
        <Empty
          icon="mail"
          title="小猫回来了"
          artSource={require('../../../../assets/ui/washi-v2/trip-envelope.png')}
          artHeight={148}>
          <Copy style={s.center}>风景和故事都装好了，{'\n'}一起打开看看吧。</Copy>
          <Copy style={s.center}>打开后，回忆会收进相册。</Copy>
        </Empty>
      </Page>
    );
  }

  return (
    <Page
      title="在路上，慢慢来"
      subtitle="小屋会一直为它留着"
      footer={
        <Action
          label="查看最新状态"
          themeRole="secondary"
          outline
          disabled={state.busy}
          onPress={() => {
            void session.refresh();
          }}
        />
      }>
      <Postcard itemId="test_postcard_forest" />
      <View style={styles.tripCard}>
        <View style={styles.tripPath}>
          <View style={styles.pathStop}>
            <Icon name="home" size={18} color={colors.green} />
            <Copy style={styles.fine}>小屋</Copy>
          </View>
          <View style={styles.pathLine} />
          <Icon name="cat" size={24} color={colors.green} />
          <View style={styles.pathLine} />
          <View style={styles.pathStop}>
            <Icon name="tree" size={18} color={colors.green} />
            <Copy style={styles.fine}>林间</Copy>
          </View>
        </View>
        <Text style={styles.tripStatus}>正在旅行</Text>
        <Copy style={s.center}>去看看远处的风景，回来时再听它慢慢说。</Copy>
        <View style={styles.etaBadge}>
          <Text style={styles.etaText}>
            {seconds
              ? `约 ${
                  seconds >= 3600
                    ? `${Math.floor(seconds / 3600)} 小时 ${Math.floor((seconds % 3600) / 60)} 分钟`
                    : seconds >= 60
                      ? `${Math.floor(seconds / 60)} 分钟`
                      : `${seconds} 秒`
                }后归来`
              : '正在确认归来状态…'}
          </Text>
        </View>
      </View>
    </Page>
  );
}

export function ReturnPage({
  state,
  session,
  open,
}: Pick<PageProps, 'state' | 'open'> & Partial<Pick<PageProps, 'session'>>) {
  return (
    <Page
      title="它带着回忆回来了"
      subtitle="这一份小小的风景，送给你"
      footer={<Action label="翻开相册" themeRole="primary" primary icon="book" onPress={() => open('collection')} />}>
      {state.rewards
        .filter(item => catalog[item.itemId]?.kind === 'postcard')
        .map(item => (
          <View key={item.itemId}>
            {session && catalog[item.itemId]?.kind === 'postcard' ? (
              <PostcardPictures session={session} theme={item.itemId} tripId={state.lastClaimTripId} latest>
                <Postcard itemId={item.itemId} />
              </PostcardPictures>
            ) : (
              <Postcard itemId={item.itemId} />
            )}
            <Text style={styles.reward}>{catalog[item.itemId]?.name ?? item.itemId} × {item.quantity}</Text>
          </View>
        ))}
      {state.rewards
        .filter(item => catalog[item.itemId]?.kind !== 'postcard')
        .map(item => (
          <View key={item.itemId} style={styles.rewardRow}>
            <View style={{ width: 48 }}>
              <Art source={catalog[item.itemId]?.art} height={42} />
            </View>
            <Text style={styles.rewardSupply}>{catalog[item.itemId]?.name ?? item.itemId} × {item.quantity}</Text>
          </View>
        ))}
      <Copy style={s.center}>{state.rewards.length ? '已收进相册，好好留着。' : '已经收好的回忆，可以去相册查看。'}</Copy>
    </Page>
  );
}

export function SettingsPage({
  state,
  open,
  preferences,
  preferencesBusy = false,
  onPreferences,
}: PageProps & {
  preferences: Preferences;
  preferencesBusy?: boolean;
  onPreferences: (next: Preferences) => void;
}) {
  return (
    <Page variant="form" title="小屋里的小习惯" subtitle="画面偏好与主人账号">
      <Action label="城市与天气" themeRole="secondary" outline icon="sun" onPress={() => open('environment')} />
      {([['reduced', '减少动态', '减少动画播放，宠物的生活仍会继续']] as const).map(([key, label, help]) => (
        <View key={key} style={s.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.switchTitle}>{label}</Text>
            <Copy style={s.switchHelp}>{help}</Copy>
          </View>
          <Switch
            accessibilityLabel={label}
            value={preferences[key] ?? true}
            disabled={preferencesBusy}
            onValueChange={v => onPreferences({ ...preferences, [key]: v })}
            trackColor={{ false: colors.disabled, true: '#6E9877' }}
            thumbColor={colors.lift}
          />
        </View>
      ))}
      <View style={styles.accountCard}>
        <View style={styles.accountAvatar}>
          <Icon name="person" size={20} color={colors.green} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.accountName}>{state.account?.username}</Text>
          <Copy style={styles.fine}>主人账号</Copy>
        </View>
        <Action size="small" themeRole="secondary" outline label="管理账号" onPress={() => open('account')} />
      </View>
    </Page>
  );
}

export function AccountPage({ state, open }: Pick<PageProps, 'state' | 'open'>) {
  return (
    <Page variant="form" title="这间小屋的主人" subtitle="账号与安全设置">
      <View style={styles.accountCard}>
        <View style={styles.accountAvatar}>
          <Icon name="person" size={20} color={colors.green} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.accountName}>{state.account?.username}</Text>
          <Copy style={styles.fine}>{state.account?.email}</Copy>
        </View>
      </View>
      <Choice icon="settings" title="修改密码" copy="让小屋的钥匙更安心" onPress={() => open('password')} />
      <Choice icon="home" title="退出登录" copy="退出后，下次需要重新登录" onPress={() => open('logout')} />
    </Page>
  );
}

export function PasswordPage({ session, state }: PageProps) {
  const [old, setOld] = useState('');
  const [fresh, setFresh] = useState('');
  return (
    <Page
      variant="form"
      title="换一把小屋的钥匙"
      subtitle="修改成功后，需要重新登录"
      footer={
        <Action
          label={state.busy ? '正在修改…' : '确认修改'}
          busy={state.busy}
          themeRole="primary"
          primary
          disabled={state.busy || !old || Array.from(fresh).length < 9 || Array.from(fresh).length > 128}
          onPress={() => {
            const current = old;
            const next = fresh;
            setOld('');
            setFresh('');
            void session.changePassword(current, next);
          }}
        />
      }>
      <Field label="当前密码" value={old} onChange={setOld} secret />
      <Field label="新密码" value={fresh} onChange={setFresh} secret placeholder="至少 9 个字符" />
    </Page>
  );
}

export function LogoutPage({ session, state }: PageProps) {
  return (
    <Page
      variant="form"
      title="暂时离开小屋？"
      footer={
        <Action
          label="退出登录"
          themeRole="danger"
          primary
          disabled={state.busy}
          onPress={() => {
            void session.logout();
          }}
        />
      }>
      <Empty icon="home" title="">
        <Copy style={s.center}>退出后需要重新登录。{'\n'}未出发的行囊选择会清空。</Copy>
      </Empty>
    </Page>
  );
}

function Choice({
  icon,
  title,
  copy,
  onPress,
}: {
  icon: 'home' | 'leaf' | 'mail' | 'settings';
  title: string;
  copy: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, pressed && styles.choicePressed]}>
      <View style={styles.choiceIconWrap}>
        <Icon name={icon} size={20} color={colors.green} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.choiceTitle}>{title}</Text>
        <Copy style={{ fontSize: 12, lineHeight: 18, marginTop: 2 }}>{copy}</Copy>
      </View>
      <Icon name="arrow" size={14} color={colors.muted} />
    </Pressable>
  );
}

export function DoorPage({
  state,
  open,
  courtyard,
  onSwitch,
}: {
  state: SessionState;
  open: PageProps['open'];
  courtyard: boolean;
  onSwitch: () => void;
}) {
  const ready = state.snapshot?.activeTrip?.status === 'READY_TO_CLAIM';
  return (
    <Page title={courtyard ? '要回小屋吗？' : '推开门，走走吧'}>
      <Choice
        icon={courtyard ? 'home' : 'leaf'}
        title={courtyard ? '回到小屋' : '去庭院坐坐'}
        copy={courtyard ? '窗边还留着一片阳光' : '风从门外轻轻吹进来'}
        onPress={onSwitch}
      />
      <Choice
        icon="mail"
        title={ready ? '它已经回家了' : '看看旅途'}
        copy={ready ? '打开它带回的小小回忆' : state.snapshot?.activeTrip ? '正在林间慢慢散步' : '准备下一段远方的风景'}
        onPress={() => open('trip')}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  bagContent: { gap: 12 },
  authCard: {
    backgroundColor: colors.lift,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 14,
  },
  fine: { fontSize: 12, lineHeight: 18 },
  bundleTray: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.lift,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 12,
  },
  bundleLeft: {
    width: 108,
    alignItems: 'center',
    gap: 6,
  },
  bundleImage: {
    width: 96,
    height: 76,
  },
  bundleBadge: {
    backgroundColor: colors.selected,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  bundleBadgeText: {
    fontFamily: titleFont,
    fontSize: 11,
    lineHeight: 16,
    color: colors.green,
  },
  slotList: {
    flex: 1,
    gap: 8,
  },
  slotBox: {
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#C5B69E',
    backgroundColor: colors.paper,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  slotBoxFilled: {
    borderStyle: 'solid',
    borderColor: '#6E9877',
    backgroundColor: '#EEF3E8',
  },
  slotArtWrap: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  slotItemName: {
    fontFamily: titleFont,
    fontSize: 14,
    lineHeight: 19,
    color: colors.ink,
  },
  slotItemHint: {
    fontSize: 11,
    lineHeight: 15,
    color: colors.green,
  },
  slotEmptyText: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionLabel: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  sectionHint: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  stickerTopRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stockPill: {
    backgroundColor: colors.slip,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  stockPillEmpty: {
    backgroundColor: '#F3E5E3',
  },
  stockPillText: {
    fontSize: 11,
    lineHeight: 16,
    color: colors.muted,
  },
  stockPillTextEmpty: {
    color: colors.error,
  },
  tripCard: {
    backgroundColor: colors.lift,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 14,
    gap: 10,
    alignItems: 'center',
  },
  tripPath: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 10,
    height: 40,
  },
  pathStop: { alignItems: 'center', gap: 2 },
  pathLine: {
    flex: 1,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
  },
  tripStatus: {
    fontFamily: titleFont,
    fontSize: 18,
    lineHeight: 26,
    color: colors.ink,
    textAlign: 'center',
  },
  etaBadge: {
    backgroundColor: colors.selected,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  etaText: {
    fontFamily: titleFont,
    fontSize: 13,
    lineHeight: 18,
    color: colors.green,
  },
  rewardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: colors.lift,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 10,
  },
  rewardSupply: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  reward: {
    fontFamily: titleFont,
    fontSize: 17,
    lineHeight: 24,
    textAlign: 'center',
    color: colors.ink,
    marginTop: 4,
  },
  accountCard: {
    backgroundColor: colors.lift,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  accountAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.selected,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountName: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
  },
  choice: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: colors.lift,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
  },
  choicePressed: {
    backgroundColor: colors.slip,
  },
  choiceIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.slip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceTitle: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
});
