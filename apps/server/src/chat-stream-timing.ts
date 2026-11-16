import { createHash } from 'node:crypto';

type Stage = 'turn_start' | 'facts_ready' | 'context_ready' | 'agent_run_start' | 'home_ready' | 'bridge_listening'
  | 'sdk_iterator_start' | 'sdk_thread_started' | 'sdk_turn_started' | 'mcp_initialize' | 'tools_list_ready'
  | 'model_proxy_received' | 'model_headers' | 'model_request' | 'model_first_byte' | 'model_delta_accepted' | 'model_delta_ignored'
  | 'model_first_visible_delta' | 'model_snapshot' | 'model_stream_end' | 'model_error' | 'tool_flush' | 'sdk_complete'
  | 'db_text_commit' | 'turn_complete' | 'turn_failed' | 'turn_aborted'
  | 'sse_open' | 'sse_state_write' | 'sse_done' | 'sse_error' | 'sse_close' | 'sse_backpressure' | 'sse_drain';
type Metrics = { attempt?: number; chars?: number; cursor?: number; bytes?: number };
export type ChatTimingRecord = { stage: Stage; trace: string; attempt: number; timestampMs: number; elapsedMs: number } & Metrics;
export type ChatTiming = (stage: Stage, metrics?: Metrics) => void;
export const chatTrace = (turnId: string) => createHash('sha256').update(turnId).digest('hex').slice(0, 12);

/** Only numeric metadata and a digest of the random turn UUID may enter this diagnostic log. */
export function chatTiming(turnId: string, attempt: number, sink?: (record: ChatTimingRecord) => void): ChatTiming {
  if (!sink && process.env.PET_CHAT_STREAM_DIAGNOSTICS !== 'true') return () => {};
  const trace = chatTrace(turnId), started = Date.now();
  const lastDelta = new Map<Stage, number>();
  return (stage, metrics = {}) => {
    const timestampMs = Date.now();
    if (stage === 'model_delta_accepted' || stage === 'model_delta_ignored') {
      const previous = lastDelta.get(stage);
      if (previous !== undefined && timestampMs - previous < 200) return;
      lastDelta.set(stage, timestampMs);
    }
    const record: ChatTimingRecord = { stage, trace, attempt, timestampMs, elapsedMs: Math.max(0, timestampMs - started) };
    for (const key of ['attempt', 'chars', 'cursor', 'bytes'] as const) {
      const value = metrics[key]; if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) record[key] = value;
    }
    try { if (sink) sink(record); else console.info('[wanpet.chat.stream] ' + JSON.stringify(record)); } catch { /* Diagnostics cannot fail a chat. */ }
  };
}
