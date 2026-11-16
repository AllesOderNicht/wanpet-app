type TextItem = { index: number; parts: Map<number, string> };
import type { ChatTiming } from './chat-stream-timing';
export interface ResponseTextObserver { event(value: unknown): void; finish(): Promise<void> }
const record = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const index = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** One turn owns the collector; provider IDs are scoped to each HTTP response. */
export class PetTextStream {
  private responses: Array<{ items: Map<string, TextItem>; done: boolean }> = [];
  private pending?: string;
  private written = '';
  private writing?: Promise<void>;
  private failure?: unknown;
  private timer?: ReturnType<typeof setTimeout>;
  private nextAt = 0;
  private closed = false;
  private visibleDeltaSeen = false;
  private liveText?: string;
  private stop = () => { clearTimeout(this.timer); this.timer = undefined; this.pending = undefined; };
  constructor(private send: (text: string) => Promise<void>, private signal: AbortSignal, private timing?: ChatTiming, private live?: (text: string) => void) { signal.addEventListener('abort', this.stop, { once: true }); }
  private publish(text: string) {
    if (this.closed || this.signal.aborted || this.failure) return;
    const clipped = text.slice(0, 16000);
    if (clipped !== this.liveText) { this.liveText = clipped; this.live?.(clipped); }
    this.pending = clipped; this.schedule();
  }
  private schedule() {
    if (this.closed || this.signal.aborted || this.failure || this.writing || this.timer || this.pending === undefined) return;
    if (this.pending === this.written) { this.pending = undefined; return; }
    const delay = this.nextAt - Date.now();
    if (delay > 0) this.timer = setTimeout(() => { this.timer = undefined; this.write(); }, delay);
    else this.write();
  }
  private write() {
    if (this.writing || this.pending === undefined || this.signal.aborted || this.closed || this.failure) return;
    const text = this.pending; this.pending = undefined;
    if (text === this.written) return;
    this.writing = Promise.resolve().then(() => {
      if (!this.signal.aborted && !this.closed) return this.send(text).then(() => { this.written = text; });
    }).catch(error => { this.failure = error; }).finally(() => { this.nextAt = Date.now() + 200; this.writing = undefined; this.schedule(); });
  }
  async flush() {
    clearTimeout(this.timer); this.timer = undefined;
    while (this.writing || this.pending !== undefined) {
      if (this.failure) throw this.failure;
      if (this.signal.aborted || this.closed) break;
      if (!this.writing) this.write();
      if (this.writing) await this.writing;
      clearTimeout(this.timer); this.timer = undefined;
    }
    if (this.failure) throw this.failure;
    if (this.signal.aborted) throw new Error('CHAT_CANCELLED');
  }
  response(): ResponseTextObserver {
    const state = { items: new Map<string, TextItem>(), done: false }; this.responses.push(state);
    let sequence = -1;
    const item = (value: unknown, outputIndex: unknown, complete: boolean) => {
      if (!record(value) || typeof value.id !== 'string' || !index(outputIndex)) return;
      const visible = value.type === 'message' && value.role === 'assistant'
        && (value.phase == null || ['commentary', 'final_answer'].includes(value.phase))
        && (value.channel == null || ['commentary', 'final', 'final_answer'].includes(value.channel));
      if (!visible) { state.items.delete(value.id); return; }
      const message = state.items.get(value.id) ?? { index: outputIndex, parts: new Map<number, string>() };
      if (complete && Array.isArray(value.content)) {
        message.parts.clear();
        value.content.forEach((part: unknown, partIndex: number) => { if (record(part) && part.type === 'output_text' && typeof part.text === 'string') message.parts.set(partIndex, part.text.slice(0, 16000)); });
      }
      state.items.set(value.id, message);
    };
    const publish = () => {
      const messages: string[] = [];
      for (const response of this.responses) {
        messages.push(...[...response.items.values()].sort((a, b) => a.index - b.index).map(message => [...message.parts].sort(([a], [b]) => a - b).map(([, text]) => text).join('')).filter(Boolean));
        if (!response.done) break;
      }
      const text = messages.join('\n\n'); this.publish(text); return text;
    };
    return {
      event: value => {
        if (!record(value) || this.closed || this.signal.aborted) return;
        if (this.failure) throw this.failure;
        const delta = value.type === 'response.output_text.delta'; let accepted = false;
        if (index(value.sequence_number)) {
          if (value.sequence_number <= sequence) { if (delta) this.timing?.('model_delta_ignored'); return; }
          sequence = value.sequence_number;
        }
        if (value.type === 'response.output_item.added' || value.type === 'response.output_item.done') item(value.item, value.output_index, value.type.endsWith('.done'));
        else if (value.type === 'response.output_text.delta' || value.type === 'response.output_text.done') {
          const message = state.items.get(value.item_id);
          if (message && message.index === value.output_index && index(value.content_index)) {
            if (delta && typeof value.delta === 'string') { message.parts.set(value.content_index, ((message.parts.get(value.content_index) ?? '') + value.delta).slice(0, 16000)); accepted = true; }
            if (value.type.endsWith('.done') && typeof value.text === 'string') message.parts.set(value.content_index, value.text.slice(0, 16000));
          }
        } else if (value.type === 'response.completed') {
          if (record(value.response) && Array.isArray(value.response.output)) value.response.output.forEach((output: unknown, outputIndex: number) => item(output, outputIndex, true));
          state.done = true;
        }
        const text = publish();
        if (delta) {
          this.timing?.(accepted ? 'model_delta_accepted' : 'model_delta_ignored', { chars: text.length });
          if (accepted && !this.visibleDeltaSeen && value.delta.trim()) {
            this.visibleDeltaSeen = true; this.timing?.('model_first_visible_delta', { chars: text.length });
          }
        } else if (['response.output_text.done', 'response.output_item.done', 'response.completed'].includes(value.type)) this.timing?.('model_snapshot', { chars: text.length });
      },
      finish: async () => { state.done = true; publish(); await this.flush(); },
    };
  }
  async finish(text: string) { this.publish(text); await this.flush(); }
  async close() { this.closed = true; this.stop(); this.signal.removeEventListener('abort', this.stop); await this.writing; }
}
