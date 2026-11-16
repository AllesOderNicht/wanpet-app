import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Linking, Platform, ScrollView, StyleSheet, Text, View} from 'react-native';
import Markdown, {MarkdownIt, parser, type ASTNode, type RenderRule} from 'react-native-markdown-display';
import {appendRange, clusterBounds, fadeDuration, FadingSpan, type FadeRange} from './IncomingTextFade';
import {usePacedReply, type TextPresentation} from './usePacedReply';
import {bodyFont, colors, titleFont} from '../../screens/shared';

const markdownItInstance = new MarkdownIt({typographer: false});

export type {TextPresentation} from './usePacedReply';

type Document = {nodes: ASTNode[]; bounds: Map<ASTNode, {start: number; end: number}>; glyphs: string};
function leafText(node: ASTNode) {
  if (node.type === 'text' || node.type === 'code_inline') return node.content ?? '';
  if (node.type === 'fence' || node.type === 'code_block') return (node.content ?? '').replace(/\n$/, '');
  return undefined;
}
function parseText(source: string): Document {
  const nodes = parser(source, (ast: ASTNode[]) => ast, markdownItInstance);
  const bounds: Document['bounds'] = new Map();
  let glyphs = '';
  function visit(items: ASTNode[], path: string) {
    items.forEach((node, i) => {
      node.key = `${path}/${i}:${node.type}`;
      const start = glyphs.length, content = leafText(node);
      if (content !== undefined) glyphs += content;
      else if (node.type === 'softbreak' || node.type === 'hardbreak') glyphs += '\n';
      else if (node.children) visit(node.children, node.key);
      bounds.set(node, {start, end: glyphs.length});
    });
  }
  visit(nodes, 'body');
  return {nodes, bounds, glyphs};
}

// Keep the Markdown structure of the received source. Render only containers whose content has been reached.
function visibleNodes(doc: Document, limit: number) {
  if (limit === doc.glyphs.length) return doc.nodes;
  function clip(nodes: ASTNode[]): ASTNode[] {
    const result: ASTNode[] = [];
    for (const node of nodes) {
      const {start, end} = doc.bounds.get(node)!;
      if (start >= limit) break;
      result.push(end <= limit || !node.children?.length ? node : {...node, children: clip(node.children)});
    }
    return result;
  }
  return clip(doc.nodes);
}

type Snapshot = {source: string; text: string; streaming: boolean; reduced: boolean; ranges: FadeRange[]};
function snapshot(previous: Snapshot, source: string, text: string, streaming: boolean, reduced: boolean): Snapshot {
  const now = Date.now();
  let ranges: FadeRange[] = [];
  if (!reduced) {
    if (text.startsWith(previous.text) && previous.ranges.length) {
      const stableEnd = clusterBounds(text, previous.text.length).start;
      ranges = previous.ranges.filter(range => range.start < stableEnd && (range.paintedAt ?? range.at) + fadeDuration > now)
        .map(range => range.end > stableEnd ? {...range, end: stableEnd} : range);
    }
    const sourceAppended = source.startsWith(previous.source);
    if (text !== previous.text && (sourceAppended || text.startsWith(previous.text)) && (streaming || previous.streaming)) {
      const newSource = sourceAppended && source !== previous.source;
      const delta = newSource ? source.slice(previous.source.length) : text.slice(previous.text.length);
      const range = appendRange(previous.text, text, delta, now,
        (removed, expected) => newSource && parseText(source.slice(0, -removed)).glyphs === expected);
      if (range) ranges.push(range);
    }
  }
  return {source, text, streaming, reduced, ranges};
}

export function ChatMessageText({
  text: received, streaming: generating = false, reducedMotion = false, onDelete, onVisibleText, progress,
}: {
  text: string; streaming?: boolean; reducedMotion?: boolean; onDelete?: () => void;
  onVisibleText?: (text: string) => void; progress?: TextPresentation;
}) {
  const doc = useMemo(() => parseText(received), [received]);
  const {text, presenting: streaming} = usePacedReply(doc.glyphs, generating, reducedMotion, progress, received);
  const [previous, setPrevious] = useState<Snapshot>(() => {
    const base = {source: progress?.source ?? '', text: progress?.text ?? '', streaming: progress?.streaming ?? streaming,
      reduced: reducedMotion, ranges: []};
    return snapshot(base, received, text, streaming, reducedMotion);
  });
  let current = previous;
  if (previous.source !== received || previous.text !== text || previous.streaming !== streaming || previous.reduced !== reducedMotion) {
    current = snapshot(previous, received, text, streaming, reducedMotion);
    setPrevious(current);
  }
  const latestDelete = useRef(onDelete); latestDelete.current = onDelete;
  const deleteMessage = useCallback(() => latestDelete.current?.(), []);
  const visibleCallback = useRef(onVisibleText); visibleCallback.current = onVisibleText;
  useEffect(() => { visibleCallback.current?.(text); }, [text]);
  if (!received) return null;
  return <View style={styles.container}><MarkdownText doc={doc} limit={text.length} ranges={current.ranges} onDelete={onDelete ? deleteMessage : undefined}/></View>;
}

// The library's parser accepts its own AST as input, bypassing tokenization on presentation changes.
const ParsedMarkdown = Markdown as unknown as React.ComponentType<Omit<React.ComponentProps<typeof Markdown>, 'children'> & {children: ASTNode[]}>;
const MarkdownText = React.memo(function MarkdownText({doc, limit, ranges, onDelete}: {
  doc: Document; limit: number; ranges: FadeRange[]; onDelete?: () => void;
}) {
  const nodes = useMemo(() => visibleNodes(doc, limit), [doc, limit]);
  const renderLeaf = useCallback((node: ASTNode) => {
    const offset = doc.bounds.get(node)!.start;
    const value = (leafText(node) ?? '').slice(0, Math.max(0, limit - offset));
    let position = 0;
    const parts: React.ReactNode[] = [];
    for (const range of ranges) {
      const start = Math.max(0, range.start - offset), end = Math.min(value.length, range.end - offset);
      if (end <= start) continue;
      if (start > position) parts.push(value.slice(position, start));
      parts.push(<FadingSpan key={range.start} range={range}>{value.slice(start, end)}</FadingSpan>);
      position = end;
    }
    if (!parts.length) return value;
    if (position < value.length) parts.push(value.slice(position));
    return parts;
  }, [doc, limit, ranges]);
  const accessibility = useMemo(
    () => ({
      accessible: true,
      accessibilityRole: 'text' as const,
      accessibilityActions: onDelete ? [{name: 'delete', label: '删除这段对话'}] : undefined,
      onAccessibilityAction: (event: {nativeEvent: {actionName: string}}) => {
        if (event.nativeEvent.actionName === 'delete') onDelete?.();
      },
    }),
    [onDelete],
  );

  const rules = useMemo<Record<string, RenderRule>>(
    () => ({
      body: (node, children) => (
        <View style={styles.root}>
          {children}
        </View>
      ),
      paragraph: (node, children) => <React.Fragment key={node.key}>{children}</React.Fragment>,
      heading1: (node, children) => (
        <Text key={node.key} {...accessibility} selectable style={[styles.body, styles.heading]}>
          {children}
        </Text>
      ),
      heading2: (node, children) => (
        <Text key={node.key} {...accessibility} selectable style={[styles.body, styles.heading]}>
          {children}
        </Text>
      ),
      heading3: (node, children) => (
        <Text key={node.key} {...accessibility} selectable style={[styles.body, styles.heading]}>
          {children}
        </Text>
      ),
      textgroup: (node, children) => (
        <Text key={node.key} {...accessibility} selectable style={styles.body}>
          {children}
        </Text>
      ),
      text: node => renderLeaf(node),
      strong: (node, children) => (
        <Text key={node.key} style={styles.bold}>
          {children}
        </Text>
      ),
      code_inline: node => (
        <Text key={node.key} style={styles.inlineCode}>
          {renderLeaf(node)}
        </Text>
      ),
      link: (node, children) => {
        const href = String(node.attributes?.href ?? '');
        return (
          <Text
            key={node.key}
            accessible
            accessibilityRole="link"
            style={styles.link}
            onPress={() => {
              if (/^https?:\/\//i.test(href)) void Linking.openURL(href).catch(() => {});
            }}>
            {children}
          </Text>
        );
      },
      fence: node => (
        <ScrollView horizontal key={node.key} style={styles.codeBlock}>
          <Text {...accessibility} selectable style={styles.code}>
            {renderLeaf(node)}
          </Text>
        </ScrollView>
      ),
      code_block: node => (
        <ScrollView horizontal key={node.key} style={styles.codeBlock}>
          <Text {...accessibility} selectable style={styles.code}>
            {renderLeaf(node)}
          </Text>
        </ScrollView>
      ),
      bullet_list: (node, children) => (
        <View key={node.key} style={styles.list}>
          {children}
        </View>
      ),
      ordered_list: (node, children) => (
        <View key={node.key} style={styles.list}>
          {children}
        </View>
      ),
      list_item: (node, children, parent) => {
        const isOrdered = parent.some(p => p.type === 'ordered_list');
        const prefix = isOrdered ? `${(node.index ?? 0) + 1}. ` : '· ';
        return (
          <View key={node.key} style={styles.listItem}>
            <Text accessible={false} style={styles.listBullet}>
              {prefix}
            </Text>
            <View style={styles.listContent}>{children}</View>
          </View>
        );
      },
      table: (node, children) => (
        <ScrollView horizontal key={node.key} showsHorizontalScrollIndicator>
          <View style={styles.table}>{children}</View>
        </ScrollView>
      ),
      thead: (node, children) => <View key={node.key}>{children}</View>,
      tbody: (node, children) => <View key={node.key}>{children}</View>,
      tr: (node, children) => (
        <View key={node.key} style={styles.tableRow}>
          {children}
        </View>
      ),
      th: (node, children) => (
        <View key={node.key} style={styles.cellBox}>
          <Text {...accessibility} selectable style={[styles.cell, styles.bold]}>
            {children}
          </Text>
        </View>
      ),
      td: (node, children) => (
        <View key={node.key} style={styles.cellBox}>
          <Text {...accessibility} selectable style={styles.cell}>
            {children}
          </Text>
        </View>
      ),
    }),
    [accessibility, renderLeaf],
  );

  return (
    <ParsedMarkdown markdownit={markdownItInstance} rules={rules} mergeStyle={false}>
      {nodes}
    </ParsedMarkdown>
  );
});

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
  },
  root: {
    gap: 4,
    flexShrink: 1,
  },
  body: {
    fontFamily: bodyFont,
    fontSize: 15,
    lineHeight: 24,
    color: colors.ink,
  },
  heading: {
    fontFamily: titleFont,
    fontWeight: '600',
    fontSize: 17,
    lineHeight: 26,
    marginTop: 6,
  },
  bold: {
    fontWeight: '600',
  },
  inlineCode: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 13,
    backgroundColor: colors.selected,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  link: {
    color: colors.green,
    textDecorationLine: 'underline',
  },
  codeBlock: {
    backgroundColor: colors.slip,
    borderRadius: 12,
    marginVertical: 6,
  },
  code: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    lineHeight: 20,
    color: colors.ink,
    padding: 12,
  },
  list: {
    gap: 4,
    marginVertical: 2,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  listBullet: {
    fontFamily: bodyFont,
    fontSize: 15,
    lineHeight: 24,
    color: colors.green,
    width: 18,
  },
  listContent: {
    flex: 1,
  },
  table: {
    marginVertical: 6,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  cellBox: {
    width: 140,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  cell: {
    fontFamily: bodyFont,
    fontSize: 14,
    lineHeight: 22,
    color: colors.ink,
  },

});
