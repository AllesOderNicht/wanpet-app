import type { ServerResponse } from 'node:http';
import { Subject, Subscription } from 'rxjs';
import type { ChatStreamDone, ChatStreamError, ChatStreamState } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { ApiError } from './errors';
import { chatTiming, type ChatTiming } from './chat-stream-timing';
import type { ChatLiveSource } from './chat-live-hub';

export function streamCursor(header: string | string[] | undefined, after = '0') {
  const value = header ?? after;
  if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new ApiError(400, 'INVALID_INPUT', 'Invalid event cursor');
  }
  return Number(value);
}

const defaults = { pollMs: 200, heartbeatMs: 15000, lifetimeMs: 300000, drainMs: 10000 };
const closed = () => new Error('CHAT_STREAM_CLOSED');

export class ChatStreams {
  private sessions = new Map<string, Set<() => void>>();
  constructor(private timing = defaults) {}

  close() {
    for (const connections of this.sessions.values()) {
      for (const stop of [...connections]) stop();
    }
  }

  async open(
    sessionId: string,
    response: ServerResponse,
    read: () => Promise<ChatStreamState>,
    diagnostic?: ChatTiming,
    live?: ChatLiveSource,
  ) {
    const connections = this.sessions.get(sessionId) ?? new Set<() => void>();
    if (connections.size >= 4) throw new ApiError(429, 'CHAT_STREAM_LIMIT', 'Too many chat streams', 1);

    const abort = new AbortController();
    const subscriptions = new Subscription();
    const triggers$ = new Subject<void>();
    let cleaned = false;
    let backpressured = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let throttleTimer: ReturnType<typeof setTimeout> | undefined;
    let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
    let lifetimeTimer: ReturnType<typeof setTimeout> | undefined;
    let timing = diagnostic;
    let latest: ChatStreamState | undefined;

    const stop = () => {
      cleanup();
      if (!response.writableEnded) response.end();
    };
    const failed = () => {
      cleanup();
      response.destroy();
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      timing?.('sse_close', { attempt: latest?.attempt, chars: latest?.turn.reply.length, cursor: latest?.cursor });
      abort.abort();
      connections.delete(stop);
      clearTimeout(pollTimer);
      clearTimeout(throttleTimer);
      clearTimeout(heartbeatTimer);
      clearTimeout(lifetimeTimer);
      subscriptions.unsubscribe();
      triggers$.complete();
      if (!connections.size) this.sessions.delete(sessionId);
      response.off('close', cleanup);
      response.off('error', failed);
    };

    this.sessions.set(sessionId, connections);
    connections.add(stop);
    response.once('close', cleanup);
    response.once('error', failed);

    const write = async (frame: string, queued?: () => void) => {
      if (abort.signal.aborted || response.destroyed || response.writableEnded) throw closed();
      if (Buffer.byteLength(frame) > 256 * 1024) throw new Error('CHAT_STREAM_TOO_LARGE');
      const ready = response.write(frame);
      queued?.();
      if (ready) return;
      backpressured = true;
      timing?.('sse_backpressure', { bytes: Buffer.byteLength(frame) });
      await new Promise<void>((resolve, reject) => {
        const done = (error?: Error) => {
          clearTimeout(timer);
          response.off('drain', drain);
          abort.signal.removeEventListener('abort', cancel);
          error ? reject(error) : resolve();
        };
        const drain = () => done();
        const cancel = () => done(closed());
        const timer = setTimeout(() => done(closed()), this.timing.drainMs);
        timer.unref();
        response.once('drain', drain);
        abort.signal.addEventListener('abort', cancel, { once: true });
      });
      backpressured = false;
      timing?.('sse_drain');
    };

    const event = (
      name: 'state' | 'done' | 'error',
      value: ChatStreamState | ChatStreamDone | ChatStreamError,
      cursor?: number,
    ) =>
      write(
        `${cursor === undefined ? '' : `id: ${cursor}\n`}event: ${name}\ndata: ${JSON.stringify(value)}\n\n`,
        () => {
          timing?.(name === 'state' ? 'sse_state_write' : name === 'done' ? 'sse_done' : 'sse_error', {
            attempt: latest?.attempt,
            chars: latest?.turn.reply.length,
            cursor,
          });
        },
      );

    try {
      let base = await read();
      if (abort.signal.aborted) return;
      latest = base;
      timing ??= chatTiming(base.turn.id, base.attempt);
      timing('sse_open', { cursor: base.cursor, chars: base.turn.reply.length });

      response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      response.setHeader('Cache-Control', 'no-store, no-transform');
      response.setHeader('X-Accel-Buffering', 'no');
      response.socket?.setNoDelay(true);
      response.flushHeaders();
      await write('retry: 1000\n\n');

      const started = Date.now();
      let sent = '';
      let heartbeat = started;
      let liveWrittenAt = 0;
      let pollError: unknown;

      const signalChange = () => {
        if (!abort.signal.aborted && !triggers$.closed) triggers$.next();
      };

      if (live) {
        if ('changes$' in live && live.changes$) {
          subscriptions.add(live.changes$.subscribe(() => signalChange()));
        } else {
          const unsub = live.subscribe(signalChange);
          subscriptions.add(() => unsub());
        }
      }

      const scheduleHeartbeat = () => {
        clearTimeout(heartbeatTimer);
        if (abort.signal.aborted) return;
        const delay = Math.max(1, this.timing.heartbeatMs - (Date.now() - heartbeat));
        heartbeatTimer = setTimeout(() => signalChange(), delay);
      };

      lifetimeTimer = setTimeout(() => signalChange(), Math.max(1, this.timing.lifetimeMs - (Date.now() - started)));

      const poll = async () => {
        if (abort.signal.aborted) return;
        try {
          if (!backpressured) {
            const state = await read();
            if (
              !abort.signal.aborted &&
              (state.attempt > base.attempt || (state.attempt === base.attempt && state.cursor >= base.cursor))
            ) {
              base = state;
            }
            signalChange();
          }
        } catch (error) {
          pollError = error;
          signalChange();
        } finally {
          if (!abort.signal.aborted && !pollError) {
            pollTimer = setTimeout(() => {
              void poll();
            }, this.timing.pollMs);
          }
        }
      };
      pollTimer = setTimeout(() => {
        void poll();
      }, this.timing.pollMs);
      scheduleHeartbeat();

      await new Promise<void>((resolve, reject) => {
        let pumping = false;
        let dirty = true;

        const finish = (err?: unknown) => {
          err !== undefined ? reject(err) : resolve();
        };

        const pump = async () => {
          if (pumping) {
            dirty = true;
            return;
          }
          pumping = true;
          try {
            while (dirty && !abort.signal.aborted) {
              dirty = false;
              clearTimeout(throttleTimer);
              throttleTimer = undefined;

              if (pollError) {
                finish(pollError);
                return;
              }

              const overlay = live?.current();
              const waitingForAttempt = !!overlay && overlay.attempt > base.attempt;
              const useLive = !!overlay?.published && overlay.attempt === base.attempt && base.pending.text;
              const state = useLive ? { ...base, turn: { ...base.turn, reply: overlay.text } } : base;
              latest = state;
              const serialized = JSON.stringify(state);
              const elapsedLive = Date.now() - liveWrittenAt;
              const throttled = useLive && liveWrittenAt > 0 && elapsedLive < 24;

              if (!waitingForAttempt && serialized !== sent && !throttled) {
                await event('state', state, state.cursor);
                sent = serialized;
                heartbeat = Date.now();
                scheduleHeartbeat();
                if (useLive && overlay.text) liveWrittenAt = Date.now();
                dirty = true;
                continue;
              }

              if (throttled && !waitingForAttempt && serialized !== sent) {
                const remain = Math.max(1, 24 - elapsedLive);
                throttleTimer = setTimeout(() => signalChange(), remain);
              }

              if (!waitingForAttempt && serialized === sent && !Object.values(state.pending).some(Boolean)) {
                await event('done', { attempt: state.attempt, cursor: state.cursor }, state.cursor);
                response.end();
                finish();
                return;
              }

              if (Date.now() - started >= this.timing.lifetimeMs) {
                await event('error', { code: 'CHAT_STREAM_ROTATE', retryable: true });
                response.end();
                finish();
                return;
              }

              if (Date.now() - heartbeat >= this.timing.heartbeatMs) {
                await write(': ping\n\n');
                heartbeat = Date.now();
                scheduleHeartbeat();
              }
            }
          } catch (err) {
            finish(err);
          } finally {
            pumping = false;
          }
        };

        subscriptions.add(
          triggers$.subscribe({
            next: () => {
              dirty = true;
              void pump();
            },
          }),
        );
        abort.signal.addEventListener('abort', () => finish(), { once: true });
        void pump();
      });
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error instanceof Error && error.message === 'CHAT_STREAM_CLOSED') {
        response.destroy();
        return;
      }
      if (!response.headersSent) throw error;
      const value: ChatStreamError =
        error instanceof ApiError
          ? { code: error.code, retryable: error.getStatus() >= 500 || error.getStatus() === 429 }
          : { code: 'CHAT_STREAM_UNAVAILABLE', retryable: true };
      try {
        await event('error', value);
        response.end();
      } catch {
        response.destroy();
      }
    } finally {
      cleanup();
    }
  }
}
