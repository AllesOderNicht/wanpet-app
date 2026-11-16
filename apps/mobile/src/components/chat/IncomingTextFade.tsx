import React, {useLayoutEffect, useState} from 'react';
import {Text} from 'react-native';
import {graphemeSegments} from 'unicode-segmenter/grapheme';

export const fadeDuration = 200;
export type FadeRange = {start: number; end: number; at: number; paintedAt?: number};

// Only painted spans subscribe. One clock drives overlapping chunks without waking the list or Markdown parser.
const listeners = new Set<(now: number) => void>();
let clock: ReturnType<typeof setInterval> | undefined;
function subscribe(listener: (now: number) => void) {
  listeners.add(listener);
  clock ??= setInterval(() => { const now = Date.now(); for (const tick of listeners) tick(now); }, 16);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && clock !== undefined) { clearInterval(clock); clock = undefined; }
  };
}

export function FadingSpan({range, children}: {range: FadeRange; children: string}) {
  const [now, setNow] = useState(() => range.paintedAt === undefined ? range.at : Date.now());
  useLayoutEffect(() => {
    range.paintedAt ??= Date.now();
    const end = range.paintedAt + fadeDuration;
    if (Date.now() >= end) { setNow(Date.now()); return; }
    const stop = subscribe(time => { setNow(time); if (time >= end) stop(); });
    return stop;
  }, [range]);
  const phase = Math.min(1, Math.max(0, (now - (range.paintedAt ?? range.at)) / fadeDuration));
  if (phase === 1) return <>{children}</>;
  return <Text testID="chat-fade-span" style={{opacity: 1 - (1 - phase) ** 2}}>{children}</Text>;
}

export function clusterBounds(text: string, offset: number) {
  if (offset <= 0 || offset >= text.length) return {start: offset, end: offset};
  for (const cluster of graphemeSegments(text)) {
    if (cluster.index === offset) break;
    const end = cluster.index + cluster.segment.length;
    if (end > offset) return {start: cluster.index, end};
  }
  return {start: offset, end: offset};
}

export function appendRange(previous: string, next: string, rawDelta: string, now: number, prefixRendersAs: (removed: number, expected: string) => boolean): FadeRange | undefined {
  let start = previous.length;
  if (!next.startsWith(previous)) {
    // Closing Markdown syntax can remove old, previously visible delimiters. Preserve the old glyphs.
    start = 0;
    for (let i = 0; i < previous.length && start < next.length; i++) {
      if (previous[i] === next[start]) start++;
    }
    start = Math.max(start, next.length - rawDelta.length);
    // Hidden syntax may contain the same characters as the new suffix (e.g. [猫](猫)猫).
    // Verify that removing that literal tail produces exactly the earlier visible part.
    let literal = 0;
    while (literal < rawDelta.length && literal < next.length && rawDelta[rawDelta.length - literal - 1] === next[next.length - literal - 1]) literal++;
    const boundary = next.length - literal;
    if (literal && boundary < start && prefixRendersAs(literal, next.slice(0, boundary))) start = boundary;
  }
  if (start >= next.length) return;
  // A delta can complete an existing emoji/combining sequence. Keep that shared glyph solid.
  start = clusterBounds(next, start).end;
  if (start < next.length) return {start, end: next.length, at: now};
}
