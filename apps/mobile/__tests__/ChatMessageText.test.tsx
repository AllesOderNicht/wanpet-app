import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Linking, ScrollView, StyleSheet, Text} from 'react-native';
import {ChatMessageText, type TextPresentation} from '../src/components/chat/ChatMessageText';

type Node = Renderer.ReactTestRendererJSON | Renderer.ReactTestRendererJSON[] | string | null;
let mounted: Renderer.ReactTestRenderer | undefined;
const textContent = (node: Node): string => typeof node === 'string' ? node : Array.isArray(node)
  ? node.map(textContent).join('') : node?.children?.map(textContent).join('') ?? '';
function fadeNodes(node: Node): Renderer.ReactTestRendererJSON[] {
  if (Array.isArray(node)) return node.flatMap(fadeNodes);
  if (!node || typeof node === 'string') return [];
  return node.props.testID === 'chat-fade-span' ? [node] : node.children?.flatMap(fadeNodes) ?? [];
}
function textLeaves(node: Node): string[] {
  if (Array.isArray(node)) return node.flatMap(textLeaves);
  if (typeof node === 'string') return [node];
  return node?.children?.flatMap(textLeaves) ?? [];
}
const body = () => textContent(mounted!.toJSON());
const fadingText = () => fadeNodes(mounted!.toJSON()).map(textContent).join('');
async function show(props: React.ComponentProps<typeof ChatMessageText>, key = 'current') {
  await act(async () => {
    const element = <ChatMessageText key={key} {...props} />;
    if (mounted) mounted.update(element); else mounted = Renderer.create(element);
  });
}
async function advance(ms: number) {
  // Flush React between release slots so each displayed group can schedule its successor.
  for (let left = ms; left > 0; left -= 140) await act(async () => { jest.advanceTimersByTime(Math.min(140, left)); });
}
async function drainSource(text: string) { await advance(140 * Math.ceil(text.length / 2)); }
async function finishFade() { await advance(250); }
beforeEach(() => { jest.useFakeTimers(); });
afterEach(async () => { await act(async () => { mounted?.unmount(); }); mounted = undefined; jest.restoreAllMocks(); jest.useRealTimers(); });

test('a large burst shows two graphemes immediately, then reveals at most two every 140 ms without accelerating', async () => {
  const onVisibleText = jest.fn();
  await show({text: '', streaming: true, onVisibleText});
  const text = '丸宠回家看花吹风'.repeat(100);
  await show({text, streaming: true, onVisibleText});
  expect(body()).toBe('丸宠'); expect(fadingText()).toBe('丸宠');
  expect(onVisibleText).toHaveBeenLastCalledWith('丸宠');
  const opacity = () => StyleSheet.flatten(fadeNodes(mounted!.toJSON())[0].props.style).opacity;
  expect(opacity()).toBe(0);
  await advance(64); expect(opacity()).toBeGreaterThan(0); expect(opacity()).toBeLessThan(1);
  await advance(75); expect(body()).toBe('丸宠');
  await advance(1); expect(body()).toBe('丸宠回家');
  const latestFade = fadeNodes(mounted!.toJSON()).find(node => textContent(node) === '回家');
  expect(StyleSheet.flatten(latestFade!.props.style).opacity).toBe(0);
  await advance(140); expect(body()).toBe('丸宠回家看花');
  expect(fadingText()).not.toContain('丸宠');
  await advance(140); expect(body()).toBe('丸宠回家看花吹风');
});

test('rapid successive network deltas share one pace, then a slow trickle can show when its next slot is due', async () => {
  await show({text: '甲', streaming: true});
  await advance(30); await show({text: '甲乙', streaming: true});
  await advance(30); await show({text: '甲乙丙丁', streaming: true});
  await advance(30); await show({text: '甲乙丙丁戊己', streaming: true});
  expect(body()).toBe('甲');
  await advance(50); expect(body()).toBe('甲乙丙');
  await advance(140); expect(body()).toBe('甲乙丙丁戊');
  await advance(140); expect(body()).toBe('甲乙丙丁戊己');
  await advance(500); await show({text: '甲乙丙丁戊己庚', streaming: true});
  expect(body()).toBe('甲乙丙丁戊己庚');
});

test('every emitted group preserves multi-unit emoji and combining marks', async () => {
  const clusters = ['👩🏽‍💻', 'e\u0301', '丸', '🇨🇳', '👨‍👩‍👧', '家'];
  await show({text: clusters.join(''), streaming: true});
  expect(body()).toBe(clusters.slice(0, 2).join(''));
  await advance(140); expect(body()).toBe(clusters.slice(0, 4).join(''));
  await advance(140); expect(body()).toBe(clusters.join(''));
});

test.each([['e', 'e\u0301'], ['👩', '👩🏽‍💻']])('a new delta extending %s keeps the entire grapheme together during an existing fade', async (first, combined) => {
  await show({text: first, streaming: true});
  expect(fadingText()).toBe(first);
  await advance(48);
  await show({text: combined + '丸', streaming: true});
  await advance(92);
  expect(body()).toBe(combined + '丸');
  expect(textLeaves(mounted!.toJSON()).some(run => run.includes(combined))).toBe(true);
  expect(fadingText()).toContain('丸');
});

test('a fast terminal snapshot drains on the same schedule without revealing the backlog at completion', async () => {
  const onVisibleText = jest.fn();
  await show({text: '', streaming: true, onVisibleText});
  await show({text: '第一批文字', streaming: true, onVisibleText});
  const final = '第一批文字，最后一批。';
  await advance(48); await show({text: final, streaming: false, onVisibleText});
  expect(body()).toBe('第一'); expect(onVisibleText).toHaveBeenLastCalledWith('第一');
  await advance(92); expect(body()).toBe('第一批文');
  await advance(140); expect(body()).toBe('第一批文字，');
  await advance(280); expect(body()).toBe('第一批文字，最后一批');
  await advance(140); expect(body()).toBe(final); expect(onVisibleText).toHaveBeenLastCalledWith(final);
  const commits = onVisibleText.mock.calls.length;
  await finishFade(); expect(fadingText()).toBe(''); expect(onVisibleText).toHaveBeenCalledTimes(commits);
});

test('completion with unchanged text lets the original fade finish on its original schedule', async () => {
  const onVisibleText = jest.fn();
  await show({text: '最后', streaming: true, onVisibleText});
  expect(fadingText()).toBe('最后');
  await advance(120);
  await show({text: '最后', streaming: false, onVisibleText});
  expect(body()).toBe('最后'); expect(fadingText()).toBe('最后');
  await advance(120);
  expect(fadingText()).toBe(''); expect(onVisibleText).toHaveBeenCalledTimes(1);
});

test('canonical replacement drops a stale suffix and renders the corrected reply fully opaque', async () => {
  await show({text: '旧内容', streaming: true});
  await show({text: '旧内容还没结束', streaming: true});
  await show({text: '修正后的完整回复', streaming: false});
  expect(body()).toBe('修正后的完整回复'); expect(fadingText()).toBe('');
  await finishFade(); expect(body()).toBe('修正后的完整回复');
});

test('correcting only the unshown suffix keeps the visible prefix and its original next release time', async () => {
  await show({text: '原文还没展示', streaming: true});
  expect(body()).toBe('原文');
  await advance(70); await show({text: '原文替换尾部', streaming: false});
  expect(body()).toBe('原文');
  await advance(69); expect(body()).toBe('原文');
  await advance(1); expect(body()).toBe('原文替换');
  await advance(140); expect(body()).toBe('原文替换尾部');
});

test('history and reduced motion display solid text, and restoring motion does not replay it', async () => {
  await show({text: '一条历史消息', streaming: false});
  expect(body()).toBe('一条历史消息'); expect(fadingText()).toBe('');
  await show({text: '新的消息', streaming: true, reducedMotion: true}, 'live');
  await show({text: '新的消息已收到', streaming: true, reducedMotion: true}, 'live');
  expect(body()).toBe('新的消息已收到'); expect(fadingText()).toBe('');
  await show({text: '新的消息已收到', streaming: true, reducedMotion: false}, 'live');
  expect(fadingText()).toBe('');
});

test('a recycled cell finishing offscreen resumes its displayed prefix and drains the remaining groups', async () => {
  const progress: TextPresentation = {text: '', streaming: false};
  const final = '原有段落与新消息';
  await show({text: final, streaming: true, progress});
  await advance(140); expect(body()).toBe('原有段落');
  await act(async () => { mounted!.unmount(); }); mounted = undefined;
  await show({text: final, streaming: false, progress});
  expect(body()).toBe('原有段落'); expect(fadingText()).toBe('');
  await advance(140); expect(body()).toBe('原有段落与新'); expect(fadingText()).toBe('与新');
  await advance(140); expect(body()).toBe(final);
});

test('a long Markdown link consumes only its visible label in the display budget', async () => {
  const href = 'https://example.test/' + 'long-segment/'.repeat(30);
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const onVisibleText = jest.fn();
  await show({text: `[猫](${href})好呀`, streaming: true, onVisibleText});
  expect(body()).toBe('猫好'); expect(fadingText()).toBe('猫好');
  expect(onVisibleText).toHaveBeenLastCalledWith('猫好');
  const link = mounted!.root.findAllByType(Text).find(node => node.props.accessibilityRole === 'link');
  expect(link).toBeDefined(); await act(async () => { link!.props.onPress(); });
  expect(openURL).toHaveBeenCalledWith(href);
  await advance(139); expect(body()).toBe('猫好');
  await advance(1); expect(body()).toBe('猫好呀'); expect(onVisibleText).toHaveBeenLastCalledWith('猫好呀');
});

test('a future Markdown block occupies no layout until one of its glyphs is revealed', async () => {
  const source = '丸宠回家。\n\n```js\nhello\n```';
  await show({text: source, streaming: true});
  expect(body()).toBe('丸宠');
  expect(mounted!.root.findAllByType(ScrollView).filter(node => node.props.horizontal)).toHaveLength(0);
  await advance(140); expect(body()).toBe('丸宠回家');
  expect(mounted!.root.findAllByType(ScrollView).filter(node => node.props.horizontal)).toHaveLength(0);
  await drainSource('。hello');
  expect(mounted!.root.findAllByType(ScrollView).some(node => node.props.horizontal)).toBe(true);
  expect(body()).toBe('丸宠回家。hello');
});

test('appending to a later paragraph preserves a stable paragraph and its accessible Markdown link', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const first = '看[丸宠文档](https://example.test/pets)。';
  await show({text: first, streaming: true});
  await drainSource(first); await finishFade();
  const link = mounted!.root.findAllByType(Text).find(node => node.props.accessibilityRole === 'link')!;
  expect(link).toBeDefined();
  await show({text: first + '\n\n```js\nconst cat = 1;', streaming: true});
  await drainSource('\n\n```js\nconst cat = 1;');
  expect(mounted!.root.findAllByType(Text).find(node => node.props.accessibilityRole === 'link')).toBe(link);
  await act(async () => { link.props.onPress(); });
  expect(openURL).toHaveBeenCalledWith('https://example.test/pets');
  expect(mounted!.root.findAllByType(ScrollView).some(node => node.props.horizontal)).toBe(true);
  expect(body()).toContain('const cat = 1;');
  await show({text: first + '\n\n```js\nconst cat = 1;\n```', streaming: false});
  await drainSource('\n```');
  expect(body()).toContain('const cat = 1;'); expect(body()).not.toContain('```');
});

test.each([
  {incomplete: '[猫](猫', complete: '[猫](猫)猫', rendered: '猫猫', newText: '猫'},
  {incomplete: '[)](cat', complete: '[)](cat)', rendered: ')', newText: ''},
])('closing $incomplete keeps the existing link label opaque and fades only genuinely new text', async ({incomplete, complete, rendered, newText}) => {
  await show({text: incomplete, streaming: true});
  await drainSource(incomplete); await finishFade();
  await show({text: complete, streaming: true});
  const link = mounted!.root.findAllByType(Text).find(node => node.props.accessibilityRole === 'link');
  expect(link).toBeDefined();
  expect(link!.findAllByProps({testID: 'chat-fade-span'})).toHaveLength(0);
  expect(body()).toBe(rendered);
  expect(fadingText()).toBe(newText);
});
