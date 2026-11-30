import { Body, Controller, Get, HttpCode, Inject, OnModuleDestroy, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { once } from 'node:events';
import { LifeEventsService } from './life-events';
import { GameService } from './service';
import { resourceId } from './companion-input';
import { randomUUID } from 'node:crypto';
import { eventAction, eventSurface } from './event-surfaces';
import { ApiError } from './errors';
import type { LifeEventSurfaceOperation } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { idempotencyKey, RateLimits } from './security';

@Controller('me/pets/:petId/events')
export class LifeEventsController implements OnModuleDestroy {
  private streams = new Map<ServerResponse, string>();
  onModuleDestroy() { for (const res of this.streams.keys()) res.end(); }
  private limits = new RateLimits();
  constructor(@Inject(GameService) private game: GameService, @Inject(LifeEventsService) private events: LifeEventsService) {}
  private async identity(req: IncomingMessage) {
    const identity = await this.game.authenticate(req.headers.authorization);
    this.limits.take('life-events:' + identity.accountId, 180, 60000);
    return identity;
  }
  @Get()
  async list(@Req() req: IncomingMessage, @Param('petId') petId: string, @Query('before') before?: string) {
    return this.events.list(await this.identity(req), resourceId(petId), before === undefined ? undefined : resourceId(before));
  }
  @Post(':eventId/respond') @HttpCode(200)
  async respond(@Req() req: IncomingMessage, @Param('petId') petId: string, @Param('eventId') eventId: string, @Body() body: unknown) {
    return (await this.events.respond(await this.identity(req), resourceId(petId), resourceId(eventId), idempotencyKey(req.headers['idempotency-key']), eventAction(body, eventId))).body;
  }
  @Get('stream')
  async stream(@Req() req: IncomingMessage, @Res() res: ServerResponse, @Param('petId') petId: string) {
    const identity = await this.identity(req), id = resourceId(petId);
    let current = await this.events.list(identity, id);
    if (res.destroyed || res.writableEnded) return;
    if (this.streams.size >= 256 || [...this.streams.values()].filter(owner => owner === identity.accountId).length >= 4) {
      throw new ApiError(429, 'RATE_LIMITED', 'Too many open event streams');
    }
    this.streams.set(res, identity.accountId);
    const runId = randomUUID(), deadline = Date.now() + 90000;
    let timer: ReturnType<typeof setTimeout>;
    const closed = new AbortController();
    res.once('close', () => { closed.abort(); this.streams.delete(res); clearTimeout(timer); });
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const send = async (message: unknown) => {
      if (res.writableEnded || res.destroyed) return false;
      if (!res.write('data: ' + JSON.stringify(message) + '\n\n')) {
        // A full history may exceed the Node write buffer even on a healthy connection.
        try { await once(res, 'drain', {signal: AbortSignal.any([closed.signal, AbortSignal.timeout(15000)])}); }
        catch { res.destroy(); return false; }
      }
      return true;
    };
    const surface = (cardId: string, ops: LifeEventSurfaceOperation[]) => send({
      type: 'ACTIVITY_SNAPSHOT', messageId: 'a2ui-surface-' + cardId, activityType: 'a2ui-surface',
      content: { a2ui_operations: ops }, replace: true,
    });
    if (!await send({ type: 'RUN_STARTED', threadId: id, runId })) return;
    if (!await send({ type: 'STATE_SNAPSHOT', snapshot: { ...current.snapshot, a2ui_operations: undefined } })) return;
    for (const card of current.snapshot.events) if (!await surface(card.id, eventSurface(card, true))) return;
    const poll = async () => {
      if (res.writableEnded || res.destroyed) return;
      try {
        const next = await this.events.list(identity, id);
        if (res.writableEnded || res.destroyed) return;
        const prior = new Map(current.snapshot.events.map(e => [e.id, e.revision]));
        for (const e of next.snapshot.events) {
          if (prior.get(e.id) !== e.revision) {
            if (!await send({ type: 'CUSTOM', name: 'wanpet.life-event.updated', value: e })) return;
            if (!await surface(e.id, eventSurface(e, !prior.has(e.id)))) return;
          }
          prior.delete(e.id);
        }
        for (const surfaceId of prior.keys()) {
          if (!await surface(surfaceId, [{ version: 'v0.9.1', deleteSurface: { surfaceId } }])) return;
        }
        current = next;
        if (Date.now() >= deadline) {
          await send({ type: 'RUN_FINISHED', threadId: id, runId });
          res.end();
        } else {
          if (!res.writableEnded) res.write(': keep-alive\n\n');
          timer = setTimeout(poll, 5000);
        }
      } catch {
        await send({ type: 'RUN_ERROR', message: 'Event stream ended. Reconnect to refresh the snapshot.' });
        res.end();
      }
    };
    timer = setTimeout(poll, 5000);
  }
}
