import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { authBrush } from '../assets/auth/brush';
import { authLabels } from '../assets/auth/labels';
import { PanelContext } from '../components/PanelContext';
import type { Session, SessionState } from '../session/Session';
import { AuthBrush } from './AuthBrush';
import { titleFont } from './shared';

type Box = { x: number; y: number; width: number; height: number };
type Ink = Box & { source: ImageSourcePropType };
type Face = keyof typeof authLabels;
type FieldName = 'email' | 'username' | 'password';
const INK = '#261d18';
const TOP_SAFE_MARGIN = 84;
const BOTTOM_SAFE_MARGIN = 52;
const fieldNames = { email: '邮箱', username: '用户名', password: '密码' };

function bounds(box: Box, unit: number) {
  return {
    position: 'absolute' as const,
    left: box.x * unit,
    top: box.y * unit,
    width: box.width * unit,
    height: box.height * unit,
  };
}

function Lettering({ art, unit, origin }: { art: Ink; unit: number; origin?: Box }) {
  return (
    <Image
      accessible={false}
      importantForAccessibility="no"
      fadeDuration={0}
      source={art.source}
      resizeMode="stretch"
      style={bounds({ ...art, x: art.x - (origin?.x ?? 0), y: art.y - (origin?.y ?? 0) }, unit)}
    />
  );
}

// Keep the mascot and both paper edges proportional when large type needs a taller form.
function PaperBand({
  art,
  from,
  to,
  width,
  fill = false,
}: {
  art: Ink;
  from: number;
  to: number;
  width: number;
  fill?: boolean;
}) {
  const [bodyHeight, setBodyHeight] = useState(0);
  const scaleY = fill ? bodyHeight / (to - from) : width / art.width;
  return (
    <View
      pointerEvents="none"
      accessible={false}
      onLayout={fill ? e => setBodyHeight(e.nativeEvent.layout.height) : undefined}
      style={[
        styles.stage,
        fill ? StyleSheet.absoluteFill : { width, height: (to - from) * scaleY },
      ]}
    >
      <Image
        source={art.source}
        fadeDuration={0}
        accessible={false}
        resizeMode="stretch"
        style={{ width, height: art.height * scaleY, top: -from * scaleY }}
      />
    </View>
  );
}

type FieldProps = {
  name: FieldName;
  label: Ink;
  rule: Ink;
  value: string;
  setValue: (value: string) => void;
  unit: number;
  reflow: boolean;
  registration: boolean;
  busy: boolean;
  problem: string;
  inputRef: React.RefObject<TextInput | null>;
  onNext: () => void;
  onFocusInput: () => void;
};

function PaperField({
  name,
  label,
  rule,
  value,
  setValue,
  unit,
  reflow,
  registration,
  busy,
  inputRef,
  onNext,
  onFocusInput,
  problem,
}: FieldProps) {
  const [focused, setFocused] = useState(false);
  const [visited, setVisited] = useState(false);
  const showProblem = visited && !!value && !!problem;
  const editing = focused || !!value;
  const password = name === 'password';
  const inputKind: TextInputProps['textContentType'] = password
    ? registration
      ? 'newPassword'
      : 'password'
    : name === 'email'
    ? 'emailAddress'
    : 'nickname';
  const height = Math.max(rule.y + rule.height - label.y + 8, 46 / unit);
  const box = { x: rule.x, y: rule.y + rule.height - height, width: rule.width, height };
  return (
    <View style={reflow ? styles.flowField : bounds(box, unit)}>
      {reflow || editing ? (
        <Text
          accessible={false}
          importantForAccessibility="no"
          pointerEvents="none"
          style={reflow ? styles.flowLabel : styles.floatingLabel}
        >
          {fieldNames[name]}
        </Text>
      ) : (
        <Lettering art={label} origin={box} unit={unit} />
      )}
      <TextInput
        ref={inputRef}
        accessibilityLabel={fieldNames[name]}
        accessibilityHint={showProblem ? problem : password ? '密码长度为 9 至 128 个字符' : undefined}
        value={value}
        onChangeText={setValue}
        editable={!busy}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={name === 'email' ? 'email-address' : 'default'}
        textContentType={inputKind}
        autoComplete={
          password
            ? registration
              ? 'new-password'
              : 'current-password'
            : name === 'email'
            ? 'email'
            : 'nickname'
        }
        secureTextEntry={password}
        returnKeyType={password ? 'done' : 'next'}
        submitBehavior={password ? 'blurAndSubmit' : 'submit'}
        onSubmitEditing={onNext}
        underlineColorAndroid="transparent"
        selectionColor="#9c6041"
        onFocus={() => {
          setFocused(true);
          onFocusInput();
        }}
        onBlur={() => {
          setFocused(false);
          setVisited(true);
        }}
        placeholder={focused && password && !value ? '9–128 个字符' : undefined}
        placeholderTextColor="#807570"
        style={[styles.input, reflow ? styles.flowInput : styles.inkInput]}
      />
      {!reflow && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Lettering art={rule} origin={box} unit={unit} />
        </View>
      )}
      {showProblem && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[styles.problem, !reflow && styles.inkProblem]}
        >
          {problem}
        </Text>
      )}
    </View>
  );
}

export function AuthPage({ session, state }: { session: Session; state: SessionState }) {
  const { width, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { notice, reduced } = useContext(PanelContext);
  const [face, setFace] = useState<Face>('login');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [turning, setTurning] = useState(false);
  const turn = useRef(new Animated.Value(0)).current;
  const turnInProgress = useRef(false);
  const hinge = useRef<'6% 18%' | '94% 18%'>('94% 18%');
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const emailInput = useRef<TextInput>(null),
    nameInput = useRef<TextInput>(null),
    passwordInput = useRef<TextInput>(null);
  const activeInput = useRef<TextInput | null>(null);
  const submitButton = useRef<View>(null);

  const registration = face === 'register';
  const paper = authLabels[face];
  const brush = authBrush[face];
  const pageWidth = Math.min(width - insets.left - insets.right, 510);
  const unit = pageWidth / paper.paper.width;
  // Artwork and controls share the paper's coordinates. OS bars live outside this area.
  const stageHeight = (paper.paper.height - TOP_SAFE_MARGIN - BOTTOM_SAFE_MARGIN) * unit;
  const reflow = Math.abs(fontScale - 1) > 0.06;
  const passwordLength = Array.from(password).length;
  const emailProblem = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? '' : '请输入完整的邮箱地址';
  const nameProblem =
    username.trim() && Array.from(username.trim()).length <= 32 ? '' : '用户名需要 1–32 个字符';
  const passwordProblem = passwordLength >= 9 && passwordLength <= 128 ? '' : '密码需要 9–128 个字符';
  const valid = !emailProblem && !passwordProblem && (!registration || !nameProblem);
  const title = registration ? '注册丸宠' : '登录丸宠';
  const action = registration ? '创建账号' : '登录';
  const switchLabel = registration ? '已有账号？去登录' : '第一次来？去注册';

  useEffect(() => () => turn.stopAnimation(), [turn]);
  useEffect(() => {
    if (state.error) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [state.error]);

  const lastFace = useRef(face);
  useEffect(() => {
    if (lastFace.current === face) return;
    lastFace.current = face;
    scroll.current?.scrollTo({ y: 0, animated: false });
    AccessibilityInfo.announceForAccessibility(title);
  }, [face, title]);

  const keepInputVisible = useCallback(() => {
    const input = activeInput.current;
    if (!input?.isFocused()) return;
    requestAnimationFrame(() => {
      scroll.current?.getNativeScrollRef()?.measureInWindow((_x, top, _w, height) => {
        input.measureInWindow((_ix, y, _iw, h) => {
          if (!input.isFocused() || !height || !h) return;
          const reveal = (bottom: number) => {
            if (!input.isFocused()) return;
            // On very short screens, keep the field visible even if the button must scroll.
            const delta = Math.min(y - top - 12, Math.max(0, bottom + 12 - top - height));
            if (Math.abs(delta) > 1) {
              scroll.current?.scrollTo({ y: Math.max(0, offset.current + delta), animated: false });
            }
          };
          if (input === passwordInput.current && submitButton.current) {
            submitButton.current.measureInWindow((_bx, by, _bw, bh) => reveal(Math.max(y + h, by + bh)));
          } else {
            reveal(y + h);
          }
        });
      });
    });
  }, []);

  useEffect(() => {
    const keyboard = Keyboard.addListener('keyboardDidShow', keepInputVisible);
    return () => keyboard.remove();
  }, [keepInputVisible]);

  function submit() {
    if (!valid || state.busy || turnInProgress.current) return;
    Keyboard.dismiss();
    setPassword('');
    return session.authenticate(
      email.trim().toLowerCase(),
      password,
      registration,
      registration ? username.trim() : undefined,
    );
  }

  function flip() {
    if (state.busy || turnInProgress.current) return;
    Keyboard.dismiss();
    activeInput.current = null;
    setPassword('');
    session.clearError();
    const next = registration ? 'login' : 'register';
    if (reduced) {
      setFace(next);
      return;
    }
    hinge.current = registration ? '6% 18%' : '94% 18%';
    turnInProgress.current = true;
    setTurning(true);
    const direction = registration ? -1 : 1;
    Animated.timing(turn, {
      toValue: direction,
      duration: 140,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) return;
      turn.setValue(-direction);
      setFace(next);
      Animated.timing(turn, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(({ finished: landed }) => {
        if (landed) {
          turnInProgress.current = false;
          setTurning(false);
        }
      });
    });
  }

  const fields = (
    <>
      <PaperField
        name="email"
        label={paper.email}
        rule={paper.emailRule}
        value={email}
        setValue={setEmail}
        unit={unit}
        reflow={reflow}
        registration={registration}
        busy={state.busy}
        problem={emailProblem}
        inputRef={emailInput}
        onFocusInput={() => {
          activeInput.current = emailInput.current;
          keepInputVisible();
        }}
        onNext={() => (registration ? nameInput : passwordInput).current?.focus()}
      />
      {registration && (
        <PaperField
          name="username"
          label={authLabels.register.username}
          rule={authLabels.register.usernameRule}
          value={username}
          setValue={setUsername}
          unit={unit}
          reflow={reflow}
          registration
          busy={state.busy}
          problem={nameProblem}
          inputRef={nameInput}
          onFocusInput={() => {
            activeInput.current = nameInput.current;
            keepInputVisible();
          }}
          onNext={() => passwordInput.current?.focus()}
        />
      )}
      <PaperField
        name="password"
        label={paper.password}
        rule={paper.passwordRule}
        value={password}
        setValue={setPassword}
        unit={unit}
        reflow={reflow}
        registration={registration}
        busy={state.busy}
        problem={passwordProblem}
        inputRef={passwordInput}
        onFocusInput={() => {
          activeInput.current = passwordInput.current;
          keepInputVisible();
        }}
        onNext={submit}
      />
    </>
  );
  const actionWidth = reflow ? pageWidth * 0.8 : brush.width * unit;
  const actionHeight = reflow ? Math.max(56, 38 * fontScale + 16) : brush.height * unit;
  const switchBox = {
    x: brush.x,
    width: brush.width,
    y: paper.switchLink.y - 16,
    height: Math.max(82, 48 / unit),
  };
  const rotation = turn.interpolate({ inputRange: [-1, 1], outputRange: ['-90deg', '90deg'] });
  return (
    <ScrollView
      ref={scroll}
      style={styles.screen}
      contentContainerStyle={styles.scrollBody}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      onLayout={keepInputVisible}
      onScroll={e => {
        offset.current = e.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={16}
    >
      <View style={{ width: pageWidth }}>{notice}</View>
      <Animated.View
        pointerEvents={turning ? 'none' : 'auto'}
        style={[
          styles.stage,
          {
            width: pageWidth,
            height: reflow ? undefined : stageHeight,
            transformOrigin: hinge.current,
            transform: [{ perspective: 1000 }, { rotateY: rotation }],
          },
        ]}
      >
        <View
          style={
            reflow
              ? styles.flow
              : { width: pageWidth, height: paper.paper.height * unit, top: -TOP_SAFE_MARGIN * unit }
          }
        >
          {reflow ? (
            <PaperBand art={paper.paper} from={TOP_SAFE_MARGIN} to={525} width={pageWidth} />
          ) : (
            <Lettering art={paper.paper} unit={unit} />
          )}
          <View style={reflow ? styles.flowBody : StyleSheet.absoluteFill}>
            {reflow && <PaperBand art={paper.paper} from={525} to={1100} width={pageWidth} fill />}
            {reflow ? (
              <Text accessibilityRole="header" style={styles.flowTitle}>
                {title}
              </Text>
            ) : (
              <Image
                source={paper.title.source}
                accessible
                accessibilityRole="header"
                accessibilityLabel={title}
                resizeMode="stretch"
                fadeDuration={0}
                style={bounds(paper.title, unit)}
              />
            )}
            {fields}
            <Pressable
              ref={submitButton}
              accessibilityRole="button"
              accessibilityLabel={action}
              disabled={state.busy || turning || !valid}
              accessibilityState={{ busy: state.busy, disabled: state.busy || turning || !valid }}
              onPress={submit}
              style={({ pressed }) => [
                reflow
                  ? { width: actionWidth, height: actionHeight, marginTop: 24 }
                  : bounds(brush, unit),
                styles.center,
                pressed && styles.pressed,
              ]}
            >
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <AuthBrush
                  d={brush.path}
                  fill={brush.fill}
                  viewBox={brush.viewBox}
                  width={actionWidth}
                  height={actionHeight}
                />
              </View>
              {state.busy || reflow ? (
                <Text style={styles.actionText}>{state.busy ? '请稍候…' : action}</Text>
              ) : (
                <Lettering art={paper.submit} origin={brush} unit={unit} />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={switchLabel}
              disabled={state.busy || turning}
              onPress={flip}
              style={({ pressed }) => [
                reflow ? styles.flowSwitch : bounds(switchBox, unit),
                styles.center,
                pressed && styles.pressed,
              ]}
            >
              {reflow ? (
                <Text style={styles.switchText}>{switchLabel}</Text>
              ) : (
                <Lettering art={paper.switchLink} origin={switchBox} unit={unit} />
              )}
            </Pressable>
          </View>
          {reflow && (
            <PaperBand
              art={paper.paper}
              from={1100}
              to={paper.paper.height - BOTTOM_SAFE_MARGIN}
              width={pageWidth}
            />
          )}
        </View>
      </Animated.View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  scrollBody: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  stage: { overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.74 },
  input: { color: INK, fontSize: 18, padding: 0, includeFontPadding: false },
  inkInput: { ...StyleSheet.absoluteFillObject, paddingTop: 13, paddingBottom: 3 },
  floatingLabel: { position: 'absolute', top: 0, left: 0, color: '#6c5548', fontSize: 12 },
  problem: { fontSize: 12, lineHeight: 16, color: '#893e2e' },
  inkProblem: { position: 'absolute', left: 0, top: '100%' },
  flow: { alignItems: 'center' },
  flowBody: { alignItems: 'center', width: '100%' },
  flowTitle: {
    alignSelf: 'stretch',
    marginHorizontal: '8%',
    marginVertical: 12,
    textAlign: 'center',
    color: INK,
    fontFamily: titleFont,
    fontSize: 32,
  },
  flowField: { width: '80%', marginTop: 14, borderBottomColor: INK, borderBottomWidth: 1 },
  flowLabel: { fontSize: 16, fontFamily: titleFont, color: INK },
  flowInput: { minHeight: 44 },
  actionText: { color: '#fff', fontFamily: titleFont, fontSize: 21 },
  flowSwitch: { minHeight: 48, maxWidth: '80%', margin: 12 },
  switchText: {
    fontFamily: titleFont,
    color: INK,
    fontSize: 17,
    textDecorationLine: 'underline',
    textAlign: 'center',
  },
});
