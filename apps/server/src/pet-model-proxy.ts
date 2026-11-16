import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentConfig } from './pet-agent';
import type { ResponseTextObserver } from './pet-text-stream';
import type { ChatTiming } from './chat-stream-timing';
export const PET_TOOL_NAMES = ['propose_trip', 'confirm_trip', 'get_pet_state', 'invite_pet', 'generate_image', 'propose_image', 'gift_image', 'request_pet_decision', 'search_memory', 'create_memory', 'update_memory', 'delete_memory', 'rename_pet', 'upsert_relation', 'propose_profile_change', 'request_content_generation', 'get_generation_job', 'delete_chat_expression'];
const petTools = PET_TOOL_NAMES;
export function restrictPetTools(request: Record<string, any>) {
  const namespace = request.tools?.find((tool: any) => tool.type === 'namespace' && tool.name === 'mcp__pet');
  if (!namespace || !Array.isArray(namespace.tools)) throw new Error('PET_TOOLS_MISSING');
  const tools = namespace.tools.filter((tool: any) => tool.type === 'function' && petTools.includes(tool.name));
  if (tools.length !== petTools.length || new Set(tools.map((tool: any) => tool.name)).size !== petTools.length) throw new Error('PET_TOOLS_MISSING');
  return { ...request, tools: [{ ...namespace, tools }] };
}
export function assertPetToolCalls(value: unknown, textOnly = false): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { value.forEach(item => assertPetToolCalls(item, textOnly)); return; }
  const item = value as Record<string, unknown>;
  if (typeof item.type === 'string' && item.type.endsWith('_call')) {
    const allowed = item.type === 'function_call' && ((item.namespace === 'mcp__pet' && petTools.includes(String(item.name))) || (item.namespace == null && petTools.some(name => item.name === `mcp__pet__${name}`)));
    if (textOnly || !allowed) throw new Error('UNEXPECTED_AGENT_TOOL');
  }
  Object.values(item).forEach(value => assertPetToolCalls(value, textOnly));
}
/** Fail closed before any upstream tool call reaches the CLI executor. No arbitrary destination or headers. */
export async function proxyPetResponse(req: IncomingMessage, res: ServerResponse, config: AgentConfig, signal: AbortSignal, textOnly = false, observer?: ResponseTextObserver, timing?: ChatTiming) {
  const cancelled = new AbortController();
  res.on('close', () => cancelled.abort());
  try {
    let body = ''; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 48 * 1024 * 1024) throw new Error('Too large'); }
    timing?.('model_proxy_received', { bytes: Buffer.byteLength(body) });
    const raw = JSON.parse(body);
    const request = { ...(textOnly ? { ...raw, tools: [], tool_choice: 'none' } : restrictPetTools(raw)), stream: true };
    const encoded = JSON.stringify(request);
    timing?.('model_request', { bytes: Buffer.byteLength(encoded) });
    const upstream = await fetch(config.baseUrl + '/responses', { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, cancelled.signal]), headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Accept-Encoding': 'identity' }, body: encoded });
    timing?.('model_headers');
    if (!upstream.ok || !upstream.body || !/^text\/event-stream(?:\s*;|$)/i.test(upstream.headers.get('content-type')?.trim() ?? '')) throw new Error('MODEL_REQUEST_FAILED');
    const { createParser } = await import('eventsource-parser');
    const reader = upstream.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let size = 0, terminal: string | undefined, firstByte = true, terminalPeerClose = false;
    const forward = (frame: string) => {
      if (!res.headersSent) {
        res.socket?.setNoDelay(true);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform' }); res.flushHeaders();
      }
      res.write(frame);
    };
    const parser = createParser({ maxBufferSize: 8 * 1024 * 1024,
      onEvent: event => {
        if (event.data && event.data !== '[DONE]') {
          const value: unknown = JSON.parse(event.data); assertPetToolCalls(value, textOnly); observer?.event(value);
          if (value && typeof value === 'object' && 'type' in value && ['response.completed', 'response.failed', 'response.incomplete', 'error'].includes(String(value.type))) terminal = String(value.type);
        }
        forward((event.id === undefined ? '' : `id: ${event.id}\n`) + (event.event ? `event: ${event.event}\n` : '') + event.data.split('\n').map(line => `data: ${line}\n`).join('') + '\n');
      },
      onComment: comment => forward(`: ${comment}\n\n`),
      onRetry: retry => forward(`retry: ${retry}\n\n`),
      onError: error => { if (error.type === 'max-buffer-size-exceeded') throw new Error('MODEL_REPLY_TOO_LARGE'); },
    });
    try {
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try { chunk = await reader.read(); }
        catch (error) {
          // The CLI closes its HTTP response after the complete terminal event. Only that read abort is normal.
          if (terminal === 'response.completed' && cancelled.signal.aborted && !signal.aborted && error instanceof Error && error.name === 'AbortError') { terminalPeerClose = true; break; }
          throw error;
        }
        if (chunk.done) break;
        if (firstByte && chunk.value.length) { firstByte = false; timing?.('model_first_byte', { bytes: chunk.value.length }); }
        size += chunk.value.length; if (size > 8 * 1024 * 1024) throw new Error('MODEL_REPLY_TOO_LARGE');
        parser.feed(decoder.decode(chunk.value, { stream: true }));
      }
      if (!terminalPeerClose) parser.feed(decoder.decode());
      // An unfinished data block is never forwarded; Responses must deliver a terminal event.
      if (!terminal) throw new Error('MODEL_REPLY_INCOMPLETE');
      parser.reset();
      await observer?.finish();
      timing?.('model_stream_end');
      res.end();
    } finally { await reader.cancel().catch(() => {}); }
  } catch {
    timing?.('model_error');
    if (res.headersSent) res.destroy();
    else res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'Pet model request failed', type: 'upstream_error' } }));
  }
}
