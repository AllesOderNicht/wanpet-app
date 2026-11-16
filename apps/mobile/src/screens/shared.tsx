import {PanelContext} from '../components/PanelContext';
export {PanelContext} from '../components/PanelContext';
import React, {
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { WashiPaper, type WashiTone } from '../components/washi/WashiSurface';
import { ThemeButton } from '../components/buttons/ThemeButton';
import { buttonTheme, type ButtonRole } from '../components/buttons/theme';

// Japanese minimalist hand-drawn storybook palette.
export const colors = {
  paper: '#fffaf0',
  ink: '#4b301f',
  muted: '#715b48',
  accent: '#6E9877',
  green: '#536b46',
  selected: '#e9edda',
  line: '#d5c8b4',
  disabled: '#e4e2d8',
  canvas: '#fffaf0',
  slip: '#f4eedf',
  lift: '#fffdf6',
  sakura: '#f8d6c7',
  mint: '#e1edeb',
  blue: '#e6f0f3',
  coral: '#efb991',
  primaryText: '#fffdf8',
  disabledText: '#8c8273',
  warning: '#fff0cf',
  error: '#8a3d37',
};

export const titleFont = 'LXGWWenKai-Regular';
export const bodyFont = 'LXGWWenKai-Regular';

const icons = {
  close: require('../../../../assets/ui/doodle/close.png'),
  check: require('../../../../assets/ui/doodle/check.png'),
  arrow: require('../../../../assets/ui/doodle/arrow-right.png'),
  home: require('../../../../assets/ui/doodle/home.png'),
  bag: require('../../../../assets/ui/doodle/gift-bag.png'),
  book: require('../../../../assets/ui/doodle/book-open.png'),
  leaf: require('../../../../assets/ui/doodle/leaf.png'),
  tree: require('../../../../assets/ui/doodle/tree-pine.png'),
  mail: require('../../../../assets/ui/doodle/mail.png'),
  settings: require('../../../../assets/ui/doodle/gear.png'),
  heart: require('../../../../assets/ui/doodle/heart.png'),
  paw: require('../../../../assets/ui/doodle/paw-print.png'),
  person: require('../../../../assets/ui/doodle/user.png'),
  sun: require('../../../../assets/ui/doodle/sun.png'),
  cat: require('../../../../assets/ui/doodle/cat.png'),
  refresh: require('../../../../assets/ui/doodle/refresh-cw.png'),
  chat: require('../../../../assets/ui/doodle/chat.png'),
  collection: require('../../../../assets/ui/doodle/image.png'),
  status: require('../../../../assets/ui/doodle/paw-print.png'),
  chevron: require('../../../../assets/ui/doodle/chevron-left.png'),
  plus: require('../../../../assets/ui/doodle/plus.png'),
  send: require('../../../../assets/ui/doodle/arrow-up.png'),
  stop: require('../../../../assets/ui/doodle/close.png'),
  mic: require('../../../../assets/ui/doodle/mic.png'),
  more: require('../../../../assets/ui/doodle/ellipsis.png'),
  down: require('../../../../assets/ui/doodle/chevron-down.png'),
  photo: require('../../../../assets/ui/doodle/image.png'),
  camera: require('../../../../assets/ui/doodle/camera.png'),
  paint: require('../../../../assets/ui/doodle/brush.png'),
  back: require('../../../../assets/ui/doodle/arrow-left.png'),
};

export type IconName = keyof typeof icons;

export function Icon({
  name,
  size = 20,
  color = colors.ink,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return <Image source={icons[name]} accessible={false} style={{ width: size, height: size, tintColor: color }} />;
}

export const art = {
  room: require('../../../../assets/godot/loft/room-washi-v2.png'),
  courtyard: require('../../../../assets/godot/morning/courtyard.png'),
  bundle: require('../../../../assets/ui/washi-v2/travel-bundle.png'),
};

export const catalog: Record<
  string,
  { name: string; short?: string; detail: string; kind: 'supply' | 'postcard'; art: ImageSourcePropType }
> = {
  test_food: {
    name: '旅行食物',
    short: '食物',
    detail: '出发时使用 1 份',
    kind: 'supply',
    art: require('../../../../assets/ui/washi-v2/travel-food.png'),
  },
  test_supply: {
    name: '旅行用品',
    short: '水壶',
    detail: '出发时使用 1 份',
    kind: 'supply',
    art: require('../../../../assets/ui/washi-v2/travel-water.png'),
  },
  test_postcard_forest: {
    name: '林间来信',
    detail: '穿过树影，风带着草木的气息。把这一小段安静，也带回家。',
    kind: 'postcard',
    art: require('../../../../assets/ui/washi-v2/forest.png'),
  },
  test_postcard_stream: {
    name: '溪边的午后',
    detail: '溪水绕过石头，留下细细的声音。路边的风景，值得慢慢看。',
    kind: 'postcard',
    art: require('../../../../assets/ui/washi-v2/stream.png'),
  },
  test_postcard_meadow: {
    name: '草地上的风',
    detail: '草地上的白色小花，轻轻点着头。今天也有许多小小的美好。',
    kind: 'postcard',
    art: require('../../../../assets/ui/washi-v2/meadow.png'),
  },
};



export function Page({
  title,
  subtitle,
  children,
  footer,
  followEnd = false,
  variant = 'default',
  titleStyle,
  subtitleStyle,
  contentStyle,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  followEnd?: boolean;
  variant?: 'default' | 'form' | 'compact' | 'status' | 'album';
  titleStyle?: StyleProp<TextStyle>;
  subtitleStyle?: StyleProp<TextStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const { close, back, notice, maxHeight, fullScreen, sheet } = useContext(PanelContext);
  const [body, setBody] = useState(0);
  const [head, setHead] = useState(64);
  const [foot, setFoot] = useState(footer ? 76 : 0);
  const titleRef = useRef<Text>(null);
  const scrollRef = useRef<ScrollView>(null);
  const atEnd = useRef(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      const handle = findNodeHandle(titleRef.current);
      if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
    }, 220);
    return () => clearTimeout(timer);
  }, [title]);

  const bodyLimit = Math.max(60, maxHeight - head - foot);
  const navBack = back ?? close;

  return (
    <View style={[s.page, fullScreen && !sheet && s.screenPage, sheet && s.sheetPage]}>
      <WashiPaper />
      {sheet && (
        <View accessible={false} style={s.sheetHandleRow}>
          <View style={s.sheetHandle} />
        </View>
      )}
      <View
        onLayout={e => setHead(e.nativeEvent.layout.height)}
        style={[
          s.panelHeader,
          fullScreen && !sheet && s.screenHeader,
          sheet && s.sheetHeader,
          variant === 'form' && !navBack && s.authHeader,
          variant === 'album' && s.albumHeader,
        ]}>
        {navBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回上一页"
            onPress={navBack}
            style={[s.backButton, variant === 'album' && s.albumBack]}>
            <Icon name="back" size={18} color={colors.ink} />
          </Pressable>
        ) : (
          <View style={s.headerSpacer} />
        )}
        <View style={variant === 'album' ? s.albumHeading : s.heading}>
          <Text ref={titleRef} accessibilityRole="header" style={[s.title, titleStyle]}>
            {title}
          </Text>
          {!!subtitle && <Copy style={[s.subtitle, subtitleStyle]}>{subtitle}</Copy>}
        </View>
        {variant !== 'album' && <View style={s.headerSpacer} />}
      </View>
      <ScrollView
        ref={scrollRef}
        style={fullScreen ? { flex: 1 } : { height: Math.min(body || bodyLimit, bodyLimit), flexGrow: 0 }}
        contentContainerStyle={[s.pageContent, variant === 'form' && s.formContent, contentStyle]}
        onScroll={e => {
          const n = e.nativeEvent;
          atEnd.current = n.contentOffset.y + n.layoutMeasurement.height >= n.contentSize.height - 40;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={(_, h) => {
          setBody(h);
          if (followEnd && atEnd.current) {
            requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
          }
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets={!fullScreen && Platform.OS === 'ios'}
        showsVerticalScrollIndicator={false}>
        {notice}
        {children}
      </ScrollView>
      {footer && (
        <View style={s.footer} onLayout={e => setFoot(e.nativeEvent.layout.height)}>
          {footer}
        </View>
      )}
    </View>
  );
}

export function Copy({ children, style }: PropsWithChildren<{ style?: StyleProp<TextStyle> }>) {
  return <Text style={[s.copy, style]}>{children}</Text>;
}

type ActionProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  primary?: boolean;
  icon?: IconName;
  tone?: WashiTone;
  outline?: boolean;
  size?: 'default' | 'small';
  themeRole?: ButtonRole;
  faceStyle?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
};

export function Action(props: ActionProps) {
  const { reduced } = useContext(PanelContext);
  const {
    label,
    onPress,
    disabled,
    primary,
    outline,
    tone,
    icon,
    size = 'default',
    themeRole,
    faceStyle,
    labelStyle,
  } = props;

  const resolvedRole: ButtonRole =
    themeRole ?? (primary ? (tone === 'peach' ? 'warm' : 'primary') : outline ? 'secondary' : 'ghost');
  const isSmall = size === 'small';
  const baseFace = isSmall ? s.smallAction : primary ? s.primary : outline ? s.outlineAction : s.ghostAction;
  const baseLabel = [s.actionText, isSmall && s.smallActionText];

  return (
    <ThemeButton
      role={resolvedRole}
      label={label}
      onPress={onPress}
      disabled={disabled}
      busy={props.busy}
      reduced={reduced}
      icon={
        icon && (
          <Icon
            name={icon}
            size={isSmall ? 16 : 19}
            color={disabled ? buttonTheme.disabled.label : buttonTheme[resolvedRole].label}
          />
        )
      }
      faceStyle={[baseFace, faceStyle]}
      labelStyle={[...baseLabel, labelStyle]}
    />
  );
}

export function Art({ source, height = 140 }: { source?: ImageSourcePropType; height?: number }) {
  return source ? (
    <Image source={source} resizeMode="contain" accessibilityIgnoresInvertColors style={{ width: '100%', height }} />
  ) : null;
}

export function Empty({
  icon,
  title,
  children,
  artSource,
  artHeight = 148,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
  artSource?: ImageSourcePropType;
  artHeight?: number;
}) {
  return (
    <View style={[s.empty, !!artSource && { gap: 14, paddingVertical: 12 }]}>
      {artSource ? (
        <Image source={artSource} resizeMode="contain" accessible={false} style={{ width: '100%', height: artHeight }} />
      ) : (
        <View style={s.emptyIconCircle}>
          <Icon name={icon} size={32} color={colors.green} />
        </View>
      )}
      {!!title && <Text style={s.emptyTitle}>{title}</Text>}
      {children}
    </View>
  );
}

export function Postcard({
  itemId,
  date,
  quantity = 1,
  small = false,
  collection = false,
}: {
  itemId: string;
  date?: string;
  quantity?: number;
  small?: boolean;
  collection?: boolean;
}) {
  const entry = catalog[itemId];
  return (
    <View style={[s.postcard, small && s.smallPostcard, collection && { marginVertical: 0 }]}>
      <WashiPaper />
      {entry ? (
        <Image
          source={entry.art}
          resizeMode="cover"
          accessibilityLabel={entry.name}
          style={{
            width: '100%',
            height: undefined,
            aspectRatio: small ? 1.22 : collection ? 1.55 : 1.42,
            borderRadius: small ? 8 : 10,
          }}
        />
      ) : (
        <View style={[s.unknownArt, { height: small ? 104 : 180 }]}>
          <Icon name="book" size={28} color={colors.muted} />
        </View>
      )}
      <View style={s.cardCaption}>
        <Text numberOfLines={1} style={[s.cardTitle, small && { fontSize: 14, lineHeight: 20 }]}>
          {entry?.name ?? itemId}
        </Text>
        {(date || quantity > 1) && (
          <View style={s.stampBadge}>
            <Text style={s.cardDate}>
              {date ? formatDate(date) : ''}
              {date && quantity > 1 ? ' · ' : ''}
              {quantity > 1 ? `×${quantity}` : ''}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? `${date.getMonth() + 1}月${date.getDate()}日` : '';
}

export const s = StyleSheet.create({
  loadingSection: { alignItems: 'center', paddingVertical: 14 },
  page: {
    backgroundColor: colors.paper,
    borderRadius: 24,
    overflow: 'hidden',
  },
  screenPage: {
    flex: 1,
    borderRadius: 0,
  },
  sheetPage: {
    flex: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopWidth: 1.5,
    borderColor: '#D5C8B4',
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: -4 },
    shadowRadius: 14,
    shadowOpacity: 0.1,
    elevation: 8,
  },
  sheetHandleRow: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 2,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#C9BBA5',
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 12,
    paddingBottom: 10,
    paddingHorizontal: 18,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  screenHeader: {
    paddingTop: 10,
    paddingBottom: 10,
  },
  sheetHeader: {
    paddingTop: 6,
    paddingBottom: 10,
  },
  albumHeader: {
    flexDirection: 'column', alignItems: 'flex-start', gap: 0,
    borderBottomWidth: 0, paddingHorizontal: 20, paddingTop: 0, paddingBottom: 0,
  },
  albumBack: {
    width: 48, height: 48, marginLeft: -14, marginBottom: -5,
    borderWidth: 0, backgroundColor: 'transparent',
  },
  albumHeading: {alignItems: 'flex-start'},
  authHeader: {
    paddingTop: 48,
    paddingBottom: 16,
    borderBottomWidth: 0,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.slip,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 38,
    height: 38,
  },
  heading: {
    flex: 1,
    alignItems: 'center',
  },
  title: {
    fontFamily: titleFont,
    fontSize: 20,
    lineHeight: 28,
    color: colors.ink,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: bodyFont,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 2,
    color: colors.muted,
    textAlign: 'center',
  },
  pageContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 18,
    gap: 12,
  },
  formContent: {
    paddingTop: 16,
    gap: 16,
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 14,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  copy: {
    fontFamily: bodyFont,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
  },
  primary: {
    position: 'relative',
    overflow: 'hidden',
    minHeight: 48,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  outlineAction: {
    position: 'relative',
    overflow: 'hidden',
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  ghostAction: {
    position: 'relative',
    overflow: 'hidden',
    minHeight: 42,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  smallAction: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  actionText: {
    fontFamily: titleFont,
    fontSize: 16,
    lineHeight: 22,
    textAlign: 'center',
  },
  smallActionText: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  input: {
    minHeight: 48,
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    fontFamily: bodyFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.lift,
  },
  field: {
    gap: 6,
    marginVertical: 2,
  },
  label: {
    fontFamily: titleFont,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  item: {
    flex: 1,
    minHeight: 136,
    padding: 12,
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.lift,
  },
  selected: {
    backgroundColor: '#EEF3E8',
    borderColor: '#6E9877',
  },
  itemTitle: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  check: {
    width: 22,
    height: 22,
    borderWidth: 1.5,
    borderColor: '#B8A68E',
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.paper,
  },
  checkSelected: {
    backgroundColor: '#6E9877',
    borderColor: '#4E7056',
  },
  bundle: {
    minHeight: 112,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.lift,
    padding: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  packed: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  packedItem: {
    width: 72,
    alignItems: 'center',
  },
  summary: {
    fontFamily: bodyFont,
    textAlign: 'center',
    fontSize: 13,
    lineHeight: 20,
    color: colors.muted,
  },
  postcard: {
    backgroundColor: colors.lift,
    borderWidth: 1,
    borderColor: '#DFD2C0',
    borderRadius: 14,
    overflow: 'hidden',
    padding: 9,
    paddingBottom: 11,
    marginVertical: 4,
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 5,
    shadowOpacity: 0.06,
    elevation: 1,
  },
  smallPostcard: {
    marginVertical: 0,
    padding: 7,
    paddingBottom: 9,
    borderRadius: 12,
  },
  cardCaption: {
    paddingTop: 7,
    paddingHorizontal: 2,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  cardTitle: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
    flexShrink: 1,
  },
  stampBadge: {
    backgroundColor: colors.slip,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cardDate: {
    fontFamily: bodyFont,
    fontSize: 11,
    lineHeight: 16,
    color: colors.muted,
  },
  unknownArt: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.slip,
    borderRadius: 8,
  },
  center: {
    textAlign: 'center',
  },
  empty: {
    paddingVertical: 24,
    paddingHorizontal: 14,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.slip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontFamily: titleFont,
    fontSize: 18,
    lineHeight: 26,
    color: colors.ink,
    textAlign: 'center',
  },
  switchRow: {
    minHeight: 68,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.lift,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  switchTitle: {
    fontFamily: titleFont,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  switchHelp: {
    fontFamily: bodyFont,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 2,
  },
  alert: {
    backgroundColor: colors.warning,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5CFA0',
    padding: 12,
    gap: 6,
  },
  alertCopy: {
    fontFamily: bodyFont,
    color: colors.error,
    fontSize: 13,
    lineHeight: 20,
  },
});
