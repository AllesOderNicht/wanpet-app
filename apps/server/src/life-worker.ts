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
import { LifetimeService } from './pet-lifetime';
import { LifeEventsService } from './life-events';
import { PetBirthService } from './pet-birth';
import { WorldNewsWorker } from './pet-world';
import { CodexPetAgent } from './pet-agent';

async function main() {
  const config = loadConfig(), db = new Database({ datasources: { db: { url: config.databaseUrl } } });
  const game = new GameService(db, config);
  await game.ready();
  const companion = new CompanionService(game, new EnvironmentService(game, config.companion?.weather), new JevDecisions(config.jev), !!config.chat, !!config.eventAuthor);
  const utterances = new UtteranceService(companion, config, config.chat ? new CodexPetAgent(config.chat) : undefined);
  const scheduler = new BehaviorScheduler(companion), generation = new GenerationWorkflow(companion, config, config.images ? new SeedreamProvider(config.images) : undefined);
  let stopped = false;
  const stop = () => { stopped = true; };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  const lifetime = new LifetimeService(game), events = new LifeEventsService(companion, config.eventAuthor);
  const birth = new PetBirthService(game, companion, config), news = new WorldNewsWorker(db);
  // Independent lanes let objective time advance even during a slow inference or media request.
  async function run(name: string, work: () => Promise<unknown>, interval = 2000) {
    while (!stopped) {
      try { await work(); }
      catch { console.error(JSON.stringify({ event: 'companion_worker_tick_failed', lane: name })); }
      if (!stopped) await new Promise(resolve => setTimeout(resolve, interval));
    }
  }
  const lanes = [run('lifetime', () => lifetime.tick()), run('events', () => events.tick()),
    run('pet-art', () => birth.tick()), run('generation', () => generation.tick())];
  if (process.env.PET_NEWS_ENABLED !== 'false') lanes.push(run('news', () => news.tick(), 10000));
  if (config.jev) lanes.push(run('decisions', () => scheduler.tick()));
  if (config.chat) lanes.push(run('utterance', () => utterances.tick()));
  await Promise.all(lanes);
  await utterances.close();
  await db.$disconnect();
}
void main().catch(() => { console.error('Companion worker could not start; check configuration and migrations.'); process.exitCode = 1; });
