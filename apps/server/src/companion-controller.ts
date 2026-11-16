import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { CompanionService } from './companion-service';
import { EnvironmentService, environmentRequest } from './environment';
import { ImportantMemoryService } from './important-memory';
import { GenerationWorkflow } from './generation-workflow';
import { idempotencyKey, object, RateLimits } from './security';
import { resourceId } from './companion-input';
import { petCareRequest } from './cat-life';
import { ApiError } from './errors';
import { UtteranceService } from './utterances';
import type { RenderReceiptRequest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };

type Request = { headers: Record<string, string | string[] | undefined> };
@Controller('me')
export class CompanionController {
  private limits = new RateLimits();
  constructor(@Inject(CompanionService) private companion: CompanionService, @Inject(EnvironmentService) private environment: EnvironmentService,
    @Inject(ImportantMemoryService) private memories: ImportantMemoryService, @Inject(GenerationWorkflow) private generation: GenerationWorkflow,
    @Inject(UtteranceService) private utterances: UtteranceService) {}
  private async identity(request: Request) {
    const identity = await this.companion.game.authenticate(request.headers.authorization);
    this.limits.take(`companion:${identity.accountId}`, 180, 60000);
    return identity;
  }
  @Get('pets/:petId/companion')
  async snapshot(@Req() req: Request, @Param('petId') petId: string) { return this.companion.snapshot(await this.identity(req), resourceId(petId)); }
  @Get('pets/:petId/utterances/latest')
  async latestUtterance(@Req() req: Request, @Param('petId') petId: string) { return this.utterances.latest(await this.identity(req), resourceId(petId)); }
  @Post('pets/:petId/utterances/:id/acknowledge') @HttpCode(200)
  async acknowledgeUtterance(@Req() req: Request, @Param('petId') petId: string, @Param('id') id: string, @Body() body: unknown) {
    object(body, []);
    return (await this.utterances.acknowledge(await this.identity(req), resourceId(petId), resourceId(id), idempotencyKey(req.headers['idempotency-key']))).body;
  }
  @Get('pets/:petId/journal')
  async journal(@Req() req: Request, @Param('petId') petId: string) { return this.companion.journal(await this.identity(req), resourceId(petId)); }
  @Get('pets/:petId/important-memories')
  async memory(@Req() req: Request, @Param('petId') petId: string) { return this.memories.list(await this.identity(req), resourceId(petId), '', true); }
  @Post('pets/:petId/care') @HttpCode(200)
  async care(@Req() req: Request, @Param('petId') petId: string, @Body() body: unknown) { return (await this.companion.care(await this.identity(req), resourceId(petId), idempotencyKey(req.headers['idempotency-key']), petCareRequest(body))).body; }
  @Post('environment') @HttpCode(200)
  async updateEnvironment(@Req() req: Request, @Body() body: unknown) { return (await this.environment.update(await this.identity(req), idempotencyKey(req.headers['idempotency-key']), environmentRequest(body))).body; }
  @Post('environment/revoke') @HttpCode(200)
  async revokeEnvironment(@Req() req: Request, @Body() body: unknown) { object(body, []); return (await this.environment.revoke(await this.identity(req), idempotencyKey(req.headers['idempotency-key']))).body; }
  @Get('pets/:petId/generation-jobs')
  async jobs(@Req() req: Request, @Param('petId') petId: string) { return this.generation.list(await this.identity(req), resourceId(petId)); }
  @Get('generation-jobs/:id')
  async job(@Req() req: Request, @Param('id') id: string) { return this.generation.get(await this.identity(req), id); }
  @Get('content-versions/:id/manifest')
  async manifest(@Req() req: Request, @Param('id') id: string) { return this.generation.manifest(await this.identity(req), id); }
  @Get('content-assets/:id')
  async artifact(@Req() req: Request, @Param('id') id: string, @Res() res: { setHeader(k: string, v: string): void; end(v: Buffer): void }) {
    const bytes = await this.generation.artifact(await this.identity(req), id);
    res.setHeader('Content-Type', 'image/png'); res.setHeader('Cache-Control', 'private, no-store'); res.end(bytes);
  }
  @Post('pets/:petId/render-receipts') @HttpCode(200)
  async receipt(@Req() req: Request, @Param('petId') petId: string, @Body() raw: unknown) {
    const body = object(raw, ['deviceSessionId', 'executionId', 'contentVersionId', 'stateVersion', 'kind']);
    resourceId(body.executionId); resourceId(body.contentVersionId);
    if (typeof body.deviceSessionId !== 'string' || !/^[a-zA-Z0-9_-]{16,120}$/.test(body.deviceSessionId) || !Number.isSafeInteger(body.stateVersion) || Number(body.stateVersion) < 1 || !['asset_ready', 'render_started', 'render_failed', 'render_completed'].includes(String(body.kind))) throw new ApiError(400, 'INVALID_INPUT', 'Invalid render receipt');
    return (await this.companion.receipt(await this.identity(req), resourceId(petId), idempotencyKey(req.headers['idempotency-key']), body as unknown as RenderReceiptRequest)).body;
  }
}
