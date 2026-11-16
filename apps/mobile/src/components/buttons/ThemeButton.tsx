import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import {
  buttonShape,
  buttonTheme,
  motionGeometry,
  motionTiming,
  releaseCurve,
  type ButtonRole,
} from './theme';
import { PetLoading } from '../PetLoading';

type Props = {
  role: ButtonRole;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  reduced?: boolean;
  icon?: ReactNode;
  faceStyle?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
};

export function ThemeButton({
  role,
  label,
  onPress,
  disabled: unavailable = false,
  busy = false,
  reduced = false,
  icon,
  faceStyle,
  labelStyle,
}: Props) {
  const disabled = unavailable || busy;
  const scale = useRef(new Animated.Value(1)).current;
  const angle = useRef(new Animated.Value(0)).current;
  const generation = useRef(0);
  const mounted = useRef(true);
  const live = useRef({ disabled, reduced, onPress });
  live.current = { disabled, reduced, onPress };
  const foreground = useRef(AppState.currentState == null || AppState.currentState === 'active');
  const cancelled = useRef(false);
  const held = useRef(false);
  const hovered = useRef(false);
  const bounds = useRef({ width: 1, height: 1 });
  const pressTime = useRef(0);
  const [pressed, setPressed] = useState(false);
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const [width, setWidth] = useState(1);

  const geometry = motionGeometry(width, role);
  const timing = motionTiming[role === 'danger' || role === 'ghost' ? 'quiet' : 'tactile'];
  const paint = buttonTheme[role];
  const shape = StyleSheet.flatten(faceStyle) ?? {};
  const radius = typeof shape.borderRadius === 'number' ? shape.borderRadius : buttonShape.borderRadius;
  const corners = {
    borderRadius: radius,
    borderTopLeftRadius: radius,
    borderTopRightRadius: radius,
    borderBottomLeftRadius: radius,
    borderBottomRightRadius: radius,
  };
  const paddingVertical =
    typeof shape.paddingVertical === 'number' ? Math.max(0, shape.paddingVertical - 1) : shape.paddingVertical;
  const depthOffset = role === 'ghost' ? (pressed ? 0.5 : 1.5) : pressed ? 1 : 3;

  function neutral() {
    generation.current++;
    scale.stopAnimation();
    angle.stopAnimation();
    scale.setValue(1);
    angle.setValue(0);
  }

  function move(toScale: number, toAngle: number, duration: number, k = 0) {
    if (live.current.disabled || live.current.reduced || !foreground.current) {
      neutral();
      return;
    }
    const current = ++generation.current;
    let ready = 0;
    const start = () => {
      if (++ready !== 2 || !mounted.current || current !== generation.current) return;
      Animated.parallel([
        Animated.timing(scale, {
          toValue: toScale,
          duration,
          easing: releaseCurve(k),
          useNativeDriver: true,
        }),
        Animated.timing(angle, {
          toValue: toAngle,
          duration,
          easing: releaseCurve(k),
          useNativeDriver: true,
        }),
      ]).start();
    };
    scale.stopAnimation(value => {
      if (current === generation.current) {
        scale.setValue(value);
        start();
      }
    });
    angle.stopAnimation(value => {
      if (current === generation.current) {
        angle.setValue(value);
        start();
      }
    });
  }

  function cancel() {
    cancelled.current = true;
    held.current = false;
    hovered.current = false;
    setPressed(false);
    setHover(false);
    neutral();
  }

  function hoverTo(inside: boolean) {
    if (!mounted.current || live.current.disabled || !foreground.current || hovered.current === inside) return;
    hovered.current = inside;
    setHover(inside);
    if (!held.current) {
      move(
        inside ? geometry.hoverScale : 1,
        inside ? geometry.hoverAngle : 0,
        inside ? timing.hover : timing.cancel,
      );
    }
  }

  useEffect(() => {
    mounted.current = true;
    const listener = AppState.addEventListener('change', state => {
      foreground.current = state === 'active';
      if (!foreground.current) {
        setFocused(false);
        cancel();
      }
    });
    return () => {
      mounted.current = false;
      held.current = false;
      hovered.current = false;
      cancelled.current = true;
      generation.current++;
      scale.stopAnimation();
      angle.stopAnimation();
      listener.remove();
    };
  }, []);

  useEffect(() => {
    if (disabled) {
      setFocused(false);
      cancel();
    } else if (reduced) {
      neutral();
    }
  }, [disabled, reduced]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      android_disableSound
      pressRetentionOffset={{ top: 0, right: 0, bottom: 0, left: 0 }}
      onLayout={event => {
        const next = event.nativeEvent.layout;
        bounds.current = next;
        setWidth(next.width);
        if (next.width !== width) {
          neutral();
          const target = motionGeometry(next.width, role);
          if (held.current) move(target.pressedScale, target.pressedAngle, timing.press);
          else if (hovered.current) move(target.hoverScale, target.hoverAngle, timing.hover);
        }
      }}
      onHoverIn={event => {
        if ((event?.nativeEvent as { pointerType?: string })?.pointerType !== 'touch') hoverTo(true);
      }}
      onHoverOut={() => hoverTo(false)}
      onPointerEnter={event => {
        if (event.nativeEvent.pointerType === 'mouse') hoverTo(true);
      }}
      onPointerLeave={event => {
        if (event.nativeEvent.pointerType === 'mouse') hoverTo(false);
      }}
      onPointerDown={event => {
        if (event.nativeEvent.pointerType !== 'mouse') hoverTo(false);
      }}
      onFocus={() => {
        setFocused(true);
        if (!held.current) cancelled.current = false;
      }}
      onBlur={() => {
        setFocused(false);
        cancel();
      }}
      onTouchCancel={cancel}
      onPressIn={event => {
        if (!mounted.current || live.current.disabled || !foreground.current) return;
        pressTime.current = event?.nativeEvent?.timestamp ?? 0;
        cancelled.current = false;
        held.current = true;
        setPressed(true);
        move(geometry.pressedScale, geometry.pressedAngle, timing.press);
      }}
      onTouchMove={event => {
        if (!mounted.current || cancelled.current || live.current.disabled || !foreground.current) return;
        const { locationX: x, locationY: y } = event.nativeEvent;
        const inside = x >= 0 && y >= 0 && x <= bounds.current.width && y <= bounds.current.height;
        if (!held.current || inside) return;
        held.current = false;
        setPressed(false);
        move(1, 0, timing.cancel);
      }}
      onPressOut={event => {
        if (!mounted.current || !held.current || (event?.nativeEvent?.timestamp ?? 0) < pressTime.current) return;
        held.current = false;
        setPressed(false);
        move(1, 0, timing.cancel);
      }}
      onPress={event => {
        const directActivation = event?.nativeEvent?.identifier == null;
        if (
          !mounted.current ||
          live.current.disabled ||
          !foreground.current ||
          (cancelled.current && !directActivation)
        ) {
          return;
        }
        held.current = false;
        setPressed(false);
        move(
          hovered.current ? geometry.hoverScale : 1,
          hovered.current ? geometry.hoverAngle : 0,
          timing.release,
          timing.rebound,
        );
        live.current.onPress();
      }}>
      {focused && !disabled && (
        <View pointerEvents="none" accessible={false} style={[styles.focusOuter, corners]}>
          <View style={[styles.focusInner, corners]} />
        </View>
      )}
      <Animated.View
        testID="theme-button-face"
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          transform: [
            { scale },
            {
              rotate: angle.interpolate({
                inputRange: [-3, 3],
                outputRange: ['-3deg', '3deg'],
              }),
            },
          ],
        }}>
        {!disabled && (
          <View
            style={[
              StyleSheet.absoluteFill,
              corners,
              {
                backgroundColor: paint.depth,
                transform: [{ translateY: depthOffset }],
              },
            ]}
          />
        )}
        <View
          style={[
            faceStyle,
            corners,
            buttonShape,
            {
              borderRadius: radius,
              paddingVertical,
              backgroundColor: disabled
                ? buttonTheme.disabled.surface
                : pressed
                  ? paint.pressed
                  : hover
                    ? paint.hover
                    : paint.normal,
              borderColor: disabled ? buttonTheme.disabled.border : paint.border,
            },
          ]}>
          {busy ? <PetLoading size={52} active={!reduced} /> : icon}
          <Text style={[styles.label, labelStyle, { color: disabled ? buttonTheme.disabled.label : paint.label }]}>
            {label}
          </Text>
          {reduced && pressed && !disabled && (
            <View testID="theme-button-pressed-mark" style={[styles.pressedMark, { backgroundColor: paint.label }]} />
          )}
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { flexShrink: 1 },
  focusOuter: {
    ...StyleSheet.absoluteFillObject,
    top: -4,
    right: -4,
    bottom: -4,
    left: -4,
    borderWidth: 2,
    borderColor: buttonTheme.focus.outer,
  },
  focusInner: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2,
    borderColor: buttonTheme.focus.inner,
  },
  pressedMark: {
    position: 'absolute',
    bottom: 4,
    width: 22,
    height: 2,
    borderRadius: 1,
    alignSelf: 'center',
  },
});
