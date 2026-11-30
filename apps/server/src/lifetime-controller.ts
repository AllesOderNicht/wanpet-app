import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { LifetimeCareRequest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { GameService } from './service';
import { LifetimeService } from './pet-lifetime';
import { ApiError } from './errors';
import { resourceId } from './companion-input';
import { idempotencyKey, object, RateLimits } from './security';

type Request = { headers: Record<string, string | string[] | undefined> };
@Controller('me/pets/:petId/lifetime')
export class LifetimeController {
  private limits = new RateLimits();
  constructor(@Inject(GameService) private game: GameService, @Inject(LifetimeService) private life: LifetimeService) {}
  @Get() async get(@Req() req: Request, @Param('petId') petId: string) {
    const identity = await this.game.authenticate(req.headers.authorization);
    this.limits.take('lifetime-read:' + identity.accountId, 180, 60_000);
    return this.life.get(identity, resourceId(petId));
  }
  @Post('care') @HttpCode(200)
  async care(@Req() req: Request, @Param('petId') petId: string, @Body() raw: unknown) {
    const identity = await this.game.authenticate(req.headers.authorization);
    this.limits.take('lifetime-care:' + identity.accountId, 60, 60_000);
    const data = object(raw, ['action'], ['portions']);
    const action = data.action;
    let input: LifetimeCareRequest;
    if (action === 'stock' && Number.isSafeInteger(data.portions) && Number(data.portions) >= 1 && Number(data.portions) <= 100) input = { action, portions: Number(data.portions) };
    else if ((action === 'tend' || action === 'forage') && !Object.hasOwn(data, 'portions')) input = { action };
    else throw new ApiError(400, 'INVALID_INPUT', 'Invalid care request');
    return (await this.life.care(identity, resourceId(petId), idempotencyKey(req.headers['idempotency-key']), input)).body;
  }
}
