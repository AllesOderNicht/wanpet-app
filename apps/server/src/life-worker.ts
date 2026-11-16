import 'reflect-metadata';
import { loadConfig } from './config';
import { Database } from './database';
import { GameService } from './service';
import { EnvironmentService } from './environment';
import { CompanionService } from './companion-service';
import { JevDecisions } from './jev';
import { BehaviorScheduler } from './behavior-scheduler';
import { GenerationWorkflow } from './generation-workflow';
import { SeedreamProvider } from './seedream';
import { UtteranceService } from './utterances';
import { CodexPetAgent } from './pet-agent';

async function main() {
  const config = loadConfig(), db = new Database({ datasources: { db: { url: config.databaseUrl } } });
  const game = new GameService(db, config);
  await game.ready();
  if (!config.jev) throw new Error('A configured JEV model is required for the life worker');
  const companion = new CompanionService(game, new EnvironmentService(game, config.companion?.weather), new JevDecisions(config.jev), !!config.chat);
  const utterances = new UtteranceService(companion, config, config.chat ? new CodexPetAgent(config.chat) : undefined);
  const scheduler = new BehaviorScheduler(companion), generation = new GenerationWorkflow(companion, config, config.images ? new SeedreamProvider(config.images) : undefined);
  let stopped = false;
  const stop = () => { stopped = true; };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  while (!stopped) {
    try { await Promise.all([scheduler.tick(), generation.tick(), utterances.tick()]); }
    catch { console.error(JSON.stringify({ event: 'companion_worker_tick_failed' })); }
    if (!stopped) await new Promise(resolve => setTimeout(resolve, 2000));
  }
  await utterances.close();
  await db.$disconnect();
}
void main().catch(() => { console.error('Companion worker could not start; check configuration and migrations.'); process.exitCode = 1; });
