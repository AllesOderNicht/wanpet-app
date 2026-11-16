import {useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {graphemeSegments} from 'unicode-segmenter/grapheme';

const batchSize = 2;
const batchIntervalMs = 140;
function clockNow() {
  const runtime = globalThis as typeof globalThis & {performance?: {now(): number}};
  return runtime.performance?.now() ?? Date.now();
}

// Per message and attempt: a recycled FlashList cell resumes the same presentation.
export type TextPresentation = {text: string; streaming: boolean; received?: string; source?: string; nextAt?: number};
type Playhead = {received: string; source: string; text: string; count: number; nextAt: number; streaming: boolean; reduced: boolean};

function step(previous: Playhead, received: string, source: string, ends: number[], streaming: boolean, reduced: boolean, now: number): Playhead {
  const pacing = streaming || previous.streaming || previous.text !== previous.received;
  // A real correction to displayed text wins immediately. Edits to the unseen tail keep their slot.
  // Appending Markdown may reinterpret earlier glyphs (e.g. closing a link); keep the visible count in that case.
  const correctedVisibleText = !source.startsWith(previous.source) && !received.startsWith(previous.text);
  let count = Math.min(previous.count, ends.length);
  let nextAt = previous.nextAt;
  if (reduced || !pacing || correctedVisibleText) {
    count = ends.length;
  } else if (count < ends.length && now >= nextAt) {
    count = Math.min(ends.length, count + batchSize);
    // Use the actual reveal time: returning from background never empties the buffer in a burst.
    nextAt = now + batchIntervalMs;
  }
  const text = count ? received.slice(0, ends[count - 1]) : '';
  return {received, source, text, count, nextAt, streaming, reduced};
}

export function usePacedReply(received: string, streaming: boolean, reduced: boolean, progress?: TextPresentation, source = received) {
  const ends = useMemo(() => Array.from(graphemeSegments(received), g => g.index + g.segment.length), [received]);
  const [previous, setPrevious] = useState<Playhead>(() => {
    const seen = progress?.text ?? '';
    const saved = {received: progress?.received ?? seen, source: progress?.source ?? seen, text: seen,
      count: Array.from(graphemeSegments(seen)).length, nextAt: progress?.nextAt ?? 0, streaming: progress?.streaming ?? streaming, reduced};
    return step(saved, received, source, ends, streaming, reduced, clockNow());
  });
  let state = previous;
  if (state.received !== received || state.source !== source || state.streaming !== streaming || state.reduced !== reduced) {
    state = step(previous, received, source, ends, streaming, reduced, clockNow());
    setPrevious(state);
  }
  const pending = state.text !== received;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      const now = clockNow();
      setPrevious(current => current === state ? step(current, received, source, ends, streaming, reduced, now) : current);
    }, Math.max(0, Math.ceil(state.nextAt - clockNow())));
    return () => clearTimeout(timer);
  }, [pending, state, received, source, ends, streaming, reduced]);
  const presenting = streaming || pending;
  useLayoutEffect(() => {
    if (progress) Object.assign(progress, {text: state.text, streaming: presenting, received, source, nextAt: state.nextAt});
  }, [progress, state.text, presenting, received, source, state.nextAt]);
  return {text: state.text, presenting};
}
