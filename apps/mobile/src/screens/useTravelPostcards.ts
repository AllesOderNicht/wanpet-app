import {useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import type {Postcards, PostcardView} from '../../../../packages/contracts/src';
import {postcards} from '../session/image-wire';
import type {Session} from '../session/Session';

async function readPage(session: Session, cursor: string | null) {
  const body = await session.chatRead(cursor ? '/me/postcards?before=' + cursor : '/me/postcards');
  if (!postcards(body)) throw new Error('INVALID_RESPONSE');
  return body;
}

// Keep the first page live. Once a reader opens older pages, preserve the seam
// between them when a newly claimed trip pushes a row off the first page.
type History = Postcards & {paged: boolean};
function mergeHead(previous: History | null, head: Postcards): History {
  if (!previous?.paged || !head.before) return {...head, paged: false};
  const ids = new Set(head.items.map(card => card.tripId));
  if (!previous.items.some(card => ids.has(card.tripId))) return {...head, paged: false};
  return {...previous, items: [...head.items, ...previous.items.filter(card => !ids.has(card.tripId))]};
}

export function useTravelPostcards(session?: Session, enabled = true, initialCursor: string | null = null) {
  const owner = session?.state.account?.id;
  const [history, setHistory] = useState<History | null>(null);
  const [readError, setReadError] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [readingMore, setReadingMore] = useState(false);
  const epoch = useRef(0);
  const paginationLock = useRef(false);

  useEffect(() => {
    const current = ++epoch.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    paginationLock.current = false;
    setReadingMore(false);
    if (!session || !owner || !enabled) return;
    const activeSession = session;
    async function poll() {
      try {
        if (AppState.currentState === 'active') {
          const page = await readPage(activeSession, initialCursor);
          if (epoch.current !== current || activeSession.state.account?.id !== owner) return;
          setHistory(previous => mergeHead(previous, page));
          setReadError(false);
        }
      } catch {
        if (epoch.current === current) setReadError(true);
      }
      if (epoch.current === current) timer = setTimeout(poll, 1000);
    }
    void poll();
    return () => { epoch.current++; if (timer !== undefined) clearTimeout(timer); };
  }, [session, owner, enabled, initialCursor]);

  async function more() {
    const cursor = history?.before;
    if (!session || !cursor || paginationLock.current) return;
    const current = epoch.current;
    paginationLock.current = true;
    setReadingMore(true);
    try {
      const page = await readPage(session, cursor);
      if (epoch.current !== current || session.state.account?.id !== owner) return;
      setHistory(previous => {
        if (!previous || previous.before !== cursor) return previous;
        const ids = new Set(previous.items.map(card => card.tripId));
        return {items: [...previous.items, ...page.items.filter(card => !ids.has(card.tripId))], before: page.before, paged: true};
      });
      setMoreError(false);
    } catch {
      if (epoch.current === current) setMoreError(true);
    } finally {
      if (epoch.current === current) {
        paginationLock.current = false;
        setReadingMore(false);
      }
    }
  }

  return {history, readError, moreError, readingMore, more};
}

export const isPainting = (card: PostcardView) => ['queued', 'submitted', 'saving'].includes(card.job.status);
