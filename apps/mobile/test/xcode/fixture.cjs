const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {join} = require('node:path');

const backend = '../../../server/.test-dist';
const database = require(backend + '/src/database');
const {createApp} = require(backend + '/src/bootstrap');
const {loadConfig} = require(backend + '/src/config');
const {GameService} = require(backend + '/src/service');
const {CompanionService} = require(backend + '/src/companion-service');
const {JevDecisions} = require(backend + '/src/jev');
const {ChatService} = require(backend + '/src/chat-service');
const {ChatExpressions} = require(backend + '/src/chat-expressions');
const {LifeEventsService} = require(backend + '/src/life-events');
const {PetBirthService} = require(backend + '/src/pet-birth');
const {fixtureArt} = require(backend + '/test/pet-art-fixture');

async function main() {
  const {DATABASE_URL, WANPET_QA_KEY, WANPET_QA_DIRECTORY, WANPET_QA_PORT} = process.env;
  const target = new URL(DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname));
  assert.match(target.pathname, /^\/wanpet_test_xcode[a-f0-9]+$/);
  assert.equal(target.protocol, 'mysql:');
  assert.equal(target.searchParams.get('socket'), '/tmp/mysql.sock');
  assert.match(WANPET_QA_KEY, /^[a-f0-9-]{36}$/);
  assert.ok(WANPET_QA_DIRECTORY);
  const port = Number(WANPET_QA_PORT);
  assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
  let advancedTo;
  const realNow = database.databaseNow;
  database.databaseNow = tx => advancedTo === undefined ? realNow(tx) : new Date(advancedTo);
  const config = loadConfig({
    NODE_ENV: 'test', DATABASE_URL, PORT: String(port), CLIENT_ORIGIN: 'http://localhost:5173',
    TOKEN_HUB_API_KEY: 'local-xcode-fixture', TOKEN_HUB_API_BASE_URL: 'https://unused.invalid/v1',
    PET_CHAT_ENABLED: 'true', PET_EVENTS_ENABLED: 'true', PET_MEDIA_DIR: join(WANPET_QA_DIRECTORY, 'media'),
    PET_ART_UNIT_RESERVE_FEN: '1', PET_ART_DAILY_BUDGET_FEN: '100000',
  });
  const app = await createApp(config);
  const db = app.get(database.Database);
  const companion = app.get(CompanionService);
  const game = app.get(GameService);
  const art = new PetBirthService(game, companion, config, {
    create: request => fixtureArt(request.sheet, '#fe8440'),
  });
  app.get(ChatService).agent = {run: async request => { await request.text('我想靠着你坐一会儿。'); }};
  app.get(ChatExpressions).selector = async () => 'calm';

  const jev = app.get(JevDecisions);
  let requestEvent = false;
  jev.eventCandidateRoll = () => 0;
  jev.select = async (_state, candidates) => ({
    request: {}, response: {},
    choice: requestEvent && Object.hasOwn(candidates, 'c_event') ? 'c_event' : 'c_hold',
    error: null, httpStatus: 200, latencyMs: 0,
  });
  const stories = new LifeEventsService(companion, undefined, {run: async request => {
    await request.text(JSON.stringify({
      targetId: null, evidenceIds: [], subject: '雷雨中的小窝', currentState: '它蜷在窗边。',
      expectedDuration: '一场雷雨', possibleImpact: '对小窝的依恋', content: '雷响时它抖了抖耳朵，看向你。',
      options: [
        {label: '把软毯铺在窝里', reaction: '它钻进软毯里打了个滚。', effect: 'relaxed'},
        {label: '点亮小纸灯', reaction: '它伸爪碰了碰纸灯。', effect: 'curious'},
      ], autonomous: {reaction: '它独自在椅子下等雨停。', effect: 'none'},
    }));
  }});
  let online = true;
  const streams = new Map();
  app.use('/v1', (req, res, next) => {
    if (!online) return req.socket.destroy();
    if (req.get('accept') === 'text/event-stream') {
      if (/^\/me\/pet\/chat\/[^/]+\/stream$/.test(req.path)) streams.set('chat-stream', res);
      if (/^\/me\/pets\/[^/]+\/events\/stream$/.test(req.path)) streams.set('event-stream', res);
    }
    next();
  });
  app.getHttpAdapter().getInstance().post('/__qa/:action', async (req, res) => {
    if (req.get('x-wanpet-fixture') !== WANPET_QA_KEY) return res.sendStatus(404);
    try {
      const email = req.get('x-wanpet-account');
      assert.match(email ?? '', /^xcode-[a-f0-9]{12}@example\.test$/);
      const playerForAccount = () => db.player.findFirstOrThrow({
        where: {account: {email}}, select: {id: true, accountId: true, activePetId: true},
      });
      switch (req.params.action) {
        case 'reset':
          online = true;
          advancedTo = undefined;
          streams.clear();
          await db.session.deleteMany({where: {account: {email: {endsWith: '@example.test'}}}});
          break;
        case 'prepare': {
          const {accessToken, account} = await game.register(email, 'CatTester', 'Fixture12345!');
          const identity = await game.authenticate('Bearer ' + accessToken);
          await art.start(identity, randomUUID(), {timezone: 'UTC', text: 'Watercolor kitten with orange ears.'});
          await art.tick(account.id);
          break;
        }
        case 'offline': online = false; break;
        case 'online': online = true; break;
        case 'chat-stream':
        case 'event-stream': {
          const stream = streams.get(req.params.action);
          assert.equal(stream?.statusCode, 200);
          assert.ok(stream.headersSent);
          assert.match(stream.getHeader('content-type'), /^text\/event-stream/);
          break;
        }
        case 'care-needed': {
          const player = await playerForAccount();
          assert.ok(player.activePetId);
          await db.petLifetime.update({where: {petId: player.activePetId}, data: {health: 65}});
          break;
        }
        case 'event': {
          const player = await playerForAccount();
          assert.ok(player.activePetId);
          requestEvent = true;
          try {
            assert.equal((await companion.decide(player.accountId, player.activePetId, {
              key: randomUUID(), intent: '雷雨',
            })).kind, 'event');
          } finally {
            requestEvent = false;
          }
          await stories.tick();
          break;
        }
        case 'return': {
          const player = await playerForAccount();
          const trip = await db.trip.findFirstOrThrow({
            where: {playerId: player.id, claimedAt: null}, select: {returnAt: true},
          });
          advancedTo = +trip.returnAt + 1000;
          break;
        }
        case 'memorial': {
          const player = await playerForAccount();
          assert.ok(player.activePetId);
          const life = await db.petLifetime.findUniqueOrThrow({
            where: {petId: player.activePetId}, select: {anniversaryAt: true},
          });
          advancedTo = +life.anniversaryAt + 1000;
          break;
        }
        default: return res.sendStatus(404);
      }
      res.json({ok: true});
    } catch (error) {
      console.error(error);
      res.status(500).json({error: error.message});
    }
  });
  await app.listen(port, '127.0.0.1');
  const jobs = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void art.tick().catch(console.error).finally(() => { ticking = false; });
  }, 300);
  let ticking = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => clearInterval(jobs));
  console.log('WANPET_XCODE_FIXTURE_READY');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
