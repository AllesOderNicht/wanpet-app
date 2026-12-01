import type {LifeEventCard, LifeEventsSnapshot} from '../../../../packages/contracts/src/index';
import {SSEParser, type ChatStreamTransport} from './chat-stream';
import * as wire from './lifetime-wire';
import {record} from './wire';

export interface LifeEventTransport extends Pick<ChatStreamTransport,'subscribe'|'stop'> {
  start(connectionId: string, petId: string, token: string): Promise<void>;
}
type Watch = {
  petId: string; token: string; key(): string; current(): boolean; expire(): void;
  ready(value: boolean): void;
  snapshot(cards: LifeEventCard[], before: string | null): void;
  update(card: LifeEventCard): void;
  remove(id: string): void;
};

function applySurface(message: Record<string,unknown>, callbacks: Watch) {
  if (message.activityType !== 'a2ui-surface') return;
  const id = typeof message.messageId === 'string' && message.messageId.replace(/^a2ui-surface-/, '');
  if (!wire.uuid(id) || message.messageId !== 'a2ui-surface-' + id || message.replace !== true
    || !record(message.content) || !Array.isArray(message.content.a2ui_operations)) throw Error('INVALID_SURFACE');
  const ops = message.content.a2ui_operations;
  const last = ops.at(-1);
  if (!record(last) || last.version !== 'v0.9.1') throw Error('INVALID_SURFACE');
  if (ops.length === 1 && record(last.deleteSurface) && last.deleteSurface.surfaceId === id) {
    callbacks.remove(id);
    return;
  }
  const update = last.updateDataModel;
  if (!record(update) || update.surfaceId !== id || update.path !== '/event' || !wire.eventCard(update.value) || update.value.id !== id) throw Error('INVALID_SURFACE');
  if (ops.length === 3) {
    wire.surfaceCards({petId:callbacks.petId, before:null, events:[update.value], a2ui_operations:ops as LifeEventsSnapshot['snapshot']['a2ui_operations']});
  } else if (ops.length !== 1) throw Error('INVALID_SURFACE');
  callbacks.update(update.value);
}

/** Each new connection begins with an owned snapshot, including after a foreground return. */
export function watchLifeEventStream(transport: LifeEventTransport, callbacks: Watch) {
  let disposed = false, attempt = 0, connection: string | undefined;
  let unsubscribe: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  function close() {
    const id = connection;
    connection = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    if (id) void transport.stop(id).catch(() => {});
    callbacks.ready(false);
  }
  function stop() {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    close();
  }
  function retry() {
    close();
    if (!disposed && callbacks.current()) timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(attempt++,5)));
  }
  function connect() {
    if (disposed || !callbacks.current()) {stop(); return;}
    const id = 'life-' + callbacks.key();
    connection = id;
    let seq = 0, run: string | undefined, hasSnapshot = false;
    const parser = new SSEParser(frame => {
      const message: unknown = JSON.parse(frame.data);
      if (!record(message)) throw Error('INVALID_RESPONSE');
      if (message.type === 'RUN_STARTED') {
        if (run || message.threadId !== callbacks.petId || !wire.uuid(message.runId)) throw Error('INVALID_RUN');
        run = message.runId;
      } else if (message.type === 'RUN_ERROR') {
        retry();
      } else if (!run) throw Error('INVALID_RUN');
      else if (message.type === 'STATE_SNAPSHOT') {
        if (!wire.events(message, callbacks.petId)) throw Error('INVALID_RESPONSE');
        callbacks.snapshot(wire.surfaceCards(message.snapshot), message.snapshot.before);
        hasSnapshot = true;
        attempt = 0;
        callbacks.ready(true);
      } else if (!hasSnapshot) throw Error('MISSING_SNAPSHOT');
      else if (message.type === 'CUSTOM' && message.name === 'wanpet.life-event.updated') {
        if (!wire.eventCard(message.value)) throw Error('INVALID_CARD');
        callbacks.update(message.value);
      } else if (message.type === 'ACTIVITY_SNAPSHOT') applySurface(message, callbacks);
      else if (message.type === 'RUN_FINISHED') {
        if (message.threadId !== callbacks.petId || message.runId !== run) throw Error('INVALID_RUN');
        retry();
      }
    });
    unsubscribe = transport.subscribe(event => {
      if (disposed || connection !== id || event.connectionId !== id || !callbacks.current()) return;
      if (event.seq <= seq) return;
      if (!Number.isSafeInteger(event.seq) || event.seq !== ++seq) {retry(); return;}
      if (event.type === 'lines') {
        try {
          if (!Array.isArray(event.lines) || event.lines.length > 4096) throw Error('INVALID_LINES');
          for (const line of event.lines) {if (connection !== id) break; parser.line(line);}
        } catch {retry();}
      } else if (event.type === 'error' && (event.status === 401 || event.code === 'UNAUTHENTICATED')) {
        stop(); callbacks.expire();
      } else if (event.type === 'error' && (event.status === 403 || event.status === 404 || event.code === 'STREAM_BACKGROUND')
        || event.type === 'closed' && event.reason === 'background') stop();
      else if (event.type === 'error' || event.type === 'closed') retry();
    });
    void transport.start(id, callbacks.petId, callbacks.token).catch(() => {
      if (connection === id && !disposed) retry();
    });
  }
  connect();
  return stop;
}
