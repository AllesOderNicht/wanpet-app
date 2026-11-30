import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { resourceId } from './companion-input';
import { PetBirthService } from './pet-birth';
import { idempotencyKey, object, RateLimits } from './security';

type Request = { headers: Record<string, string | string[] | undefined> };
@Controller('me')
export class PetBirthController {
  private limits = new RateLimits();
  constructor(@Inject(PetBirthService) private readonly births: PetBirthService) {}
  private async identity(request: Request) {
    const user = await this.births.game.authenticate(request.headers.authorization);
    this.limits.take('pet-art:' + user.accountId, 180, 60_000);
    return user;
  }
  @Get('pet-birth')
  async status(@Req() req: Request) { return this.births.status(await this.identity(req)); }
  @Post('pet-birth') @HttpCode(202)
  async create(@Req() req: Request, @Body() body: unknown) {
    return this.births.start(await this.identity(req), idempotencyKey(req.headers['idempotency-key']), body);
  }
  @Post('pet-birth/retry') @HttpCode(202)
  async retry(@Req() req: Request, @Body() body: unknown) {
    object(body, []);
    return this.births.retry(await this.identity(req), idempotencyKey(req.headers['idempotency-key']));
  }
  @Get('pets/:petId/appearance')
  async appearance(@Req() req: Request, @Param('petId') pet: string) {
    return { appearance: await this.births.appearance(await this.identity(req), resourceId(pet)) };
  }
  @Get('pets/:petId/appearances')
  async history(@Req() req: Request, @Param('petId') pet: string) {
    return this.births.history(await this.identity(req), resourceId(pet));
  }
  @Get('pets/:petId/art/:edition/:format')
  async image(@Req() req: Request, @Param('petId') pet: string, @Param('edition') edition: string, @Param('format') format: string,
    @Res() res: { setHeader(key: string, value: string): void; end(bytes: Buffer): void }) {
    const bytes = await this.births.file(await this.identity(req), resourceId(pet), resourceId(edition), format);
    res.setHeader('Content-Type', (format === 'gif' || format === 'motion') ? 'image/gif' : 'image/png');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(bytes);
  }
}
