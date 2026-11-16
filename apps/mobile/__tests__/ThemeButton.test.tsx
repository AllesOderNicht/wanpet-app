import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Animated, AppState, StyleSheet, Text, type AppStateStatus } from 'react-native';
import { ThemeButton } from '../src/components/buttons/ThemeButton';
import { motionGeometry } from '../src/components/buttons/theme';

const label = '带好行囊，出发';
const mounted: Renderer.ReactTestRenderer[] = [];
const faceStyle = { minHeight: 48, borderRadius: 16, paddingHorizontal: 18 };
const labelStyle = { fontSize: 16, lineHeight: 22 };

async function render(props: Partial<React.ComponentProps<typeof ThemeButton>> = {}) {
  const onPress = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(
      <ThemeButton
        role="primary"
        label={label}
        onPress={onPress}
        faceStyle={faceStyle}
        labelStyle={labelStyle}
        {...props}
      />,
    );
  });
  mounted.push(tree);
  return { tree, onPress };
}

const hit = (tree: Renderer.ReactTestRenderer) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const face = (tree: Renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'theme-button-face' })[0];
const facePaint = (tree: Renderer.ReactTestRenderer) =>
  StyleSheet.flatten(tree.root.findByType(Text).parent!.props.style);

function pose(tree: Renderer.ReactTestRenderer) {
  const transform = StyleSheet.flatten(face(tree).props.style).transform as Array<Record<string, unknown>>;
  return Object.assign(
    {},
    ...transform.map(item =>
      Object.fromEntries(
        Object.entries(item).map(([key, value]) => [
          key,
          value && typeof value === 'object' && '__getValue' in value
            ? (value as { __getValue: () => unknown }).__getValue()
            : value,
        ]),
      ),
    ),
  );
}

function pointer(pointerType: 'mouse' | 'touch' = 'mouse') {
  return { nativeEvent: { identifier: 0, pointerType, locationX: 160, locationY: 24 } };
}

async function layout(tree: Renderer.ReactTestRenderer, width = 320) {
  await act(async () => hit(tree).props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 48 } } }));
}

beforeEach(() => {
  AppState.currentState = 'active';
  jest
    .spyOn(Animated, 'timing')
    .mockImplementation(require('react-native/Libraries/Animated/AnimatedMock').default.timing);
});

afterEach(async () => {
  await act(async () => mounted.splice(0).forEach(tree => tree.unmount()));
  jest.restoreAllMocks();
});

test('Japanese tactile button compresses down and straightens on press while hover tilts gently', () => {
  const g320 = motionGeometry(320, 'primary');
  expect(g320.hoverScale).toBeCloseTo(1.015625);
  expect(g320.pressedScale).toBeLessThan(1);
  expect(g320.pressedScale).toBeGreaterThanOrEqual(0.955);
  expect(g320.pressedAngle).toBe(0);
  const gDanger = motionGeometry(320, 'danger');
  expect(gDanger.hoverAngle).toBe(0);
  expect(gDanger.pressedScale).toBeLessThan(1);
  expect(gDanger.pressedAngle).toBe(0);
});

test.each([
  ['primary', '#6E9877', '#5D8566', '#FFFDF8'],
  ['warm', '#E5987B', '#D48568', '#4B301F'],
  ['secondary', '#FBF6EC', '#EFE6D5', '#4B301F'],
  ['ghost', '#F2ECE1', '#E5DDD0', '#536B46'],
  ['danger', '#D96B66', '#C25A55', '#FFFDF8'],
] as const)('%s uses the Japanese storybook game palette and tactile rounded corners', async (role, normal, pressed, text) => {
  const { tree } = await render({ role });
  expect(facePaint(tree).backgroundColor).toBe(normal);
  expect(facePaint(tree)).toMatchObject({
    borderWidth: 1.5,
    borderRadius: 16,
  });
  expect(StyleSheet.flatten(tree.root.findByType(Text).props.style).color).toBe(text);
  await act(async () => hit(tree).props.onPressIn(pointer()));
  expect(facePaint(tree).backgroundColor).toBe(pressed);
  await act(async () => hit(tree).props.onPressOut(pointer()));
  expect(facePaint(tree).backgroundColor).toBe(normal);
});

test.each(['primary', 'secondary', 'danger'] as const)(
  '%s touch press compresses in 65ms, then valid release rebounds to neutral',
  async role => {
    const { tree, onPress } = await render({ role });
    await layout(tree);
    await act(async () => hit(tree).props.onPressIn(pointer('touch')));
    expect(pose(tree).scale).toBeLessThan(1);
    expect(pose(tree).rotate).toBe('0deg');
    expect(jest.mocked(Animated.timing).mock.calls.slice(-2).map(([, config]) => config.duration)).toEqual([65, 65]);
    expect(onPress).not.toHaveBeenCalled();
    await act(async () => hit(tree).props.onPress(pointer('touch')));
    expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
    expect(onPress).toHaveBeenCalledTimes(1);
  },
);

test('press feedback never executes business and native activation is the only execution path', async () => {
  const { tree, onPress } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onHoverIn(pointer()));
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () => hit(tree).props.onPressOut(pointer()));
  await act(async () => hit(tree).props.onHoverOut(pointer()));
  expect(onPress).not.toHaveBeenCalled();
  await act(async () => hit(tree).props.onPress(pointer()));
  expect(onPress).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      hit(tree).props.onPressIn(pointer());
      hit(tree).props.onPressOut(pointer());
      hit(tree).props.onPress(pointer());
    });
  }
  expect(onPress).toHaveBeenCalledTimes(6);
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
});

test('the hit stays stationary while the tactile face compresses, preserving label and layout size', async () => {
  const { tree } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onPressIn(pointer()));
  const hitStyle =
    typeof hit(tree).props.style === 'function' ? hit(tree).props.style({ pressed: true }) : hit(tree).props.style;
  expect(StyleSheet.flatten(hitStyle)?.transform).toBeUndefined();
  expect(face(tree).props.pointerEvents).toBe('none');
  expect(facePaint(tree)).toMatchObject({
    minHeight: faceStyle.minHeight,
    paddingHorizontal: faceStyle.paddingHorizontal,
  });
  expect(facePaint(tree).opacity ?? 1).toBe(1);
  expect(pose(tree).scale).toBeCloseTo(1 - 6 / 320);
  expect(pose(tree).rotate).toBe('0deg');
  expect(StyleSheet.flatten(tree.root.findByType(Text).props.style)).toMatchObject(labelStyle);
});

test('touch input does not fake hover and keyboard focus does not tilt the face', async () => {
  const { tree, onPress } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onHoverIn({ nativeEvent: { pointerType: 'touch' } }));
  expect(facePaint(tree).backgroundColor).toBe('#6E9877');
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  await act(async () => hit(tree).props.onFocus());
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  const outerRing = tree.root.findAll(node => StyleSheet.flatten(node.props.style)?.borderColor === '#536B46');
  expect(outerRing.length).toBeGreaterThan(0);
  expect(face(tree).findAll(node => StyleSheet.flatten(node.props.style)?.borderColor === '#536B46')).toHaveLength(0);
  expect(onPress).not.toHaveBeenCalled();
});

test('disabled resets feedback and rejects a previously captured activation callback', async () => {
  const onPress = jest.fn();
  const { tree } = await render({ onPress });
  await layout(tree);
  const latePress = hit(tree).props.onPress;
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () =>
    tree.update(
      <ThemeButton role="primary" label={label} onPress={onPress} disabled faceStyle={faceStyle} labelStyle={labelStyle} />,
    ),
  );
  await act(async () => latePress(pointer()));
  expect(onPress).not.toHaveBeenCalled();
  expect(hit(tree).props.disabled).toBe(true);
  expect(hit(tree).props.accessibilityState.disabled).toBe(true);
  expect(facePaint(tree).backgroundColor).toBe('#E4E2D8');
  expect(StyleSheet.flatten(tree.root.findByType(Text).props.style).color).toBe('#8C8273');
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
});

test('reduced motion enabled during press immediately neutralizes geometry and keeps a static press cue', async () => {
  const onPress = jest.fn();
  const { tree } = await render({ onPress });
  await layout(tree);
  await act(async () => hit(tree).props.onPressIn(pointer()));
  expect(pose(tree).scale).toBeLessThan(1);
  await act(async () =>
    tree.update(
      <ThemeButton role="primary" label={label} onPress={onPress} reduced faceStyle={faceStyle} labelStyle={labelStyle} />,
    ),
  );
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  expect(tree.root.findAllByProps({ testID: 'theme-button-pressed-mark' }).length).toBeGreaterThan(0);
  await act(async () => hit(tree).props.onPressOut(pointer()));
  expect(tree.root.findAllByProps({ testID: 'theme-button-pressed-mark' })).toHaveLength(0);
  expect(onPress).not.toHaveBeenCalled();
});

test('drag-out, drag-back, system cancellation and focus loss preserve input semantics', async () => {
  const { tree, onPress } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () => hit(tree).props.onTouchMove({ nativeEvent: { locationX: -1, locationY: 24 } }));
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  await act(async () => hit(tree).props.onTouchMove(pointer()));
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  await act(async () => hit(tree).props.onPressIn(pointer()));
  expect(pose(tree).scale).toBeCloseTo(1 - 6 / 320);
  await act(async () => hit(tree).props.onTouchCancel());
  await act(async () => hit(tree).props.onPress(pointer()));
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () => hit(tree).props.onPressOut(pointer()));
  await act(async () => hit(tree).props.onTouchMove(pointer()));
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () => hit(tree).props.onBlur(pointer()));
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  expect(onPress).not.toHaveBeenCalled();
});

test('backgrounding cancels a held press, drops stale activation and removes its listener on unmount', async () => {
  const listeners: Array<(state: AppStateStatus) => void> = [];
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    listeners.push(listener);
    return { remove };
  });
  const { tree, onPress } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onPressIn(pointer()));
  const latePress = hit(tree).props.onPress;
  await act(async () => listeners.forEach(listener => listener('background')));
  await act(async () => latePress(pointer()));
  expect(onPress).not.toHaveBeenCalled();
  expect(pose(tree)).toEqual({ scale: 1, rotate: '0deg' });
  await act(async () => tree.unmount());
  mounted.splice(mounted.indexOf(tree), 1);
  expect(remove).toHaveBeenCalledTimes(1);
});

test('a delayed press-out after a valid short tap cannot replace its release animation', async () => {
  const { tree, onPress } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () => hit(tree).props.onPress(pointer()));
  const timing = jest.mocked(Animated.timing);
  const releaseCalls = timing.mock.calls.length;
  expect(timing.mock.calls.slice(-2).map(([, config]) => config.duration)).toEqual([165, 165]);
  await act(async () => hit(tree).props.onPressOut(pointer()));
  expect(timing).toHaveBeenCalledTimes(releaseCalls);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('an old gesture press-out cannot cancel a newer held press', async () => {
  const { tree, onPress } = await render();
  await layout(tree);
  await act(async () => hit(tree).props.onPressIn({ nativeEvent: { ...pointer().nativeEvent, timestamp: 100 } }));
  await act(async () => hit(tree).props.onPress({ nativeEvent: { ...pointer().nativeEvent, timestamp: 120 } }));
  await act(async () => hit(tree).props.onPressIn({ nativeEvent: { ...pointer().nativeEvent, timestamp: 150 } }));
  const timing = jest.mocked(Animated.timing);
  const pressingCalls = timing.mock.calls.length;
  await act(async () => hit(tree).props.onPressOut({ nativeEvent: { ...pointer().nativeEvent, timestamp: 120 } }));
  expect(timing).toHaveBeenCalledTimes(pressingCalls);
  expect(facePaint(tree).backgroundColor).toBe('#5D8566');
  expect(pose(tree).scale).toBeCloseTo(1 - 6 / 320);
  await act(async () => hit(tree).props.onPressOut({ nativeEvent: { ...pointer().nativeEvent, timestamp: 160 } }));
  expect(facePaint(tree).backgroundColor).toBe('#6E9877');
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('unmounting rejects a queued activation from the removed native button', async () => {
  const { tree, onPress } = await render();
  await act(async () => hit(tree).props.onPressIn(pointer()));
  const latePress = hit(tree).props.onPress;
  await act(async () => tree.unmount());
  mounted.splice(mounted.indexOf(tree), 1);
  await act(async () => latePress(pointer()));
  expect(onPress).not.toHaveBeenCalled();
});

test('resizing a hovered button applies the new width budget without another pointer entry', async () => {
  const { tree } = await render();
  await layout(tree, 96);
  await act(async () => hit(tree).props.onHoverIn(pointer()));
  expect(pose(tree).scale).toBeCloseTo(1.04);
  await layout(tree, 320);
  expect(pose(tree).scale).toBeCloseTo(1.015625);
  expect(parseFloat(pose(tree).rotate)).toBeCloseTo((Math.asin(3 / 320) * 180) / Math.PI);
});

test('re-enabling a button permits a direct native assistive activation without press-in', async () => {
  const onPress = jest.fn();
  const { tree } = await render({ onPress, disabled: true });
  await act(async () => hit(tree).props.onPress({ nativeEvent: {} }));
  expect(onPress).not.toHaveBeenCalled();
  await act(async () =>
    tree.update(<ThemeButton role="primary" label={label} onPress={onPress} faceStyle={faceStyle} labelStyle={labelStyle} />),
  );
  await act(async () => hit(tree).props.onPress({ nativeEvent: {} }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test.each(['blur', 'background'] as const)(
  '%s cancellation permits a new focused native activation without press-in',
  async reason => {
    const listeners: Array<(state: AppStateStatus) => void> = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    });
    const { tree, onPress } = await render();
    await act(async () => hit(tree).props.onPressIn(pointer()));
    await act(async () => {
      if (reason === 'blur') hit(tree).props.onBlur();
      else listeners.forEach(listener => listener('background'));
    });
    if (reason === 'background') await act(async () => listeners.forEach(listener => listener('active')));
    await act(async () => hit(tree).props.onFocus());
    await act(async () => hit(tree).props.onPress({ nativeEvent: {} }));
    expect(onPress).toHaveBeenCalledTimes(1);
  },
);

test('a cancelled touch stays rejected while a new direct assistive activation remains usable', async () => {
  const { tree, onPress } = await render();
  await act(async () => hit(tree).props.onPressIn(pointer()));
  await act(async () => hit(tree).props.onBlur());
  await act(async () => hit(tree).props.onPress(pointer()));
  expect(onPress).not.toHaveBeenCalled();
  await act(async () => hit(tree).props.onPress({ nativeEvent: {} }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
