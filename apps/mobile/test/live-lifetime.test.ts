import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {test} from 'node:test';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import sharp from 'sharp';
import type {LifeEventTransport} from '../src/session/life-event-stream';
import type {NativeChatStreamEvent} from '../src/session/chat-stream';
import type {PetMemories} from '../../../packages/contracts/src/index';
import {history} from '../src/session/chat-wire';
import {media} from '../src/session/image-wire';
import {Session, type Journal} from '../src/session/Session';
import {memoryCredentials} from './credentials';

// Nest's controllers need the decorator metadata emitted by the server test compiler.
const backend = createRequire(resolve(__dirname, '../../server/.test-dist/src/bootstrap.js'));
const database = backend('./database.js') as typeof import('../../server/src/database');
const {createApp} = backend('./bootstrap.js') as typeof import('../../server/src/bootstrap');
const {loadConfig} = backend('./config.js') as typeof import('../../server/src/config');
const {GameService} = backend('./service.js') as typeof import('../../server/src/service');
const {ChatService} = backend('./chat-service.js') as typeof import('../../server/src/chat-service');
const {ChatExpressions} = backend('./chat-expressions.js') as typeof import('../../server/src/chat-expressions');
const {CompanionService} = backend('./companion-service.js') as typeof import('../../server/src/companion-service');
const {JevDecisions} = backend('./jev.js') as typeof import('../../server/src/jev');
const {LifeEventsService} = backend('./life-events.js') as typeof import('../../server/src/life-events');
const {PetBirthService} = backend('./pet-birth.js') as typeof import('../../server/src/pet-birth');
const {monthBoundary} = backend('./lifetime-rules.js') as typeof import('../../server/src/lifetime-rules');
const {fixtureArt} = backend('../test/pet-art-fixture.js') as typeof import('../../server/test/pet-art-fixture');

// Exercise the native line transport contract against the real HTTP server.
function httpEventStream(baseURL: string): LifeEventTransport {
  const listeners = new Set<(event: NativeChatStreamEvent) => void>();
  const requests = new Map<string,AbortController>();
  return {
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    async stop(id) { requests.get(id)?.abort(); requests.delete(id); },
    async start(connectionId, petId, token) {
      const controller = new AbortController();
      requests.set(connectionId, controller);
      let seq = 0;
      const emit = (event: NativeChatStreamEvent) => { for (const listener of listeners) listener(event); };
      try {
        const response = await fetch(baseURL + '/me/pets/' + petId + '/events/stream', {headers:{Authorization:'Bearer ' + token}, signal:controller.signal});
        assert.equal(response.status, 200);
        assert.match(response.headers.get('Content-Type') ?? '', /^text\/event-stream/);
        emit({connectionId, seq:++seq, type:'open'});
        const lines = createInterface({input:Readable.fromWeb(response.body!), crlfDelay:Infinity});
        for await (const line of lines) emit({connectionId, seq:++seq, type:'lines', lines:[line]});
        emit({connectionId, seq:++seq, type:'closed', reason:'eof'});
      } catch (error) { if (!controller.signal.aborted) throw error; }
      finally { requests.delete(connectionId); }
    },
  };
}

function waitForEvents(session: Session, condition: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    let release = () => {};
    const deadline = setTimeout(() => { release(); reject(new Error('Timed out waiting for a streamed pet event')); }, 12000);
    const check = () => {
      if (condition()) { clearTimeout(deadline); release(); resolve(); }
    };
    release = session.subscribe(check);
    check();
  });
}

function deviceStorage(directory: string): Journal {
  const file = (key: string) => join(directory, createHash('sha256').update(key).digest('hex'));
  return {
    async read(key) {
      try { return await readFile(file(key), 'utf8'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    },
    async write(key, value) {
      const staging = file(key) + '.' + randomUUID();
      await writeFile(staging, value, {mode: 0o600});
      await rename(staging, file(key));
    },
    async remove(key) { await rm(file(key), {force: true}); },
  };
}

function isolatedDatabase() {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url && url === process.env.DATABASE_URL, 'Set DATABASE_URL and TEST_DATABASE_URL to the same dedicated local database');
  const target = new URL(url);
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname));
  const host = target.searchParams.get('host');
  assert.ok(host === null || host.startsWith('/') || ['localhost','127.0.0.1','::1'].includes(host));
  assert.match(target.pathname, /^\/wanpet_test(?:_[a-z0-9]+)?$/);
  return target;
}

async function registerSession(baseURL: string) {
  const session = new Session({baseURL, development: true, credentials: memoryCredentials(), journal: memoryCredentials(),
    fetch, key: randomUUID, now: () => performance.now()});
  const name = 'rn_' + randomUUID().slice(0, 8);
  assert.equal(await session.authenticate(name + '@example.test', randomUUID(), true, name), true);
  assert.equal(session.state.birth?.status, 'empty');
  return session;
}

test('RN Session restores a born pet, responds to a card and keeps memories and monthly art after death over HTTP',
  {timeout: 60000}, async t => {
    const target = isolatedDatabase(), url = target.href;

    const dir = await mkdtemp(join(tmpdir(), 'wanpet-rn-lifetime-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    let serverTime = Date.now() + 60000;
    t.mock.method(database, 'databaseNow', async () => new Date(serverTime));
    const config = loadConfig({
      NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173',
      TOKEN_HUB_API_KEY: 'local-fixture', TOKEN_HUB_API_BASE_URL: 'https://unused.invalid/v1',
      PET_EVENTS_ENABLED: 'true', PET_CHAT_ENABLED: 'true', PET_MEDIA_DIR: join(dir, 'media'),
      PET_ART_UNIT_RESERVE_FEN: '1', PET_ART_DAILY_BUDGET_FEN: '100000',
    });
    const app = await createApp(config);
    t.after(() => app.close());
    await app.listen(0, '127.0.0.1');
    const baseURL = await app.getUrl() + '/v1';
    const connect = (lifeEventStream?: LifeEventTransport) => new Session({
      baseURL, development: true, credentials: deviceStorage(dir), journal: deviceStorage(dir),
      fetch, lifeEventStream, key: randomUUID, now: () => performance.now(),
    });
    const db = app.get(database.Database);
    let fixture = db;
    if (process.env.TEST_FIXTURE_DATABASE_URL) {
      const adminTarget = new URL(process.env.TEST_FIXTURE_DATABASE_URL);
      const sameRole = new URL(adminTarget);
      sameRole.username = target.username;
      sameRole.password = target.password;
      assert.ok(sameRole.href === target.href, 'Fixture and runtime roles must connect to the same local test database');
      fixture = new database.Database({datasources: {db: {url: adminTarget.href}}});
      t.after(() => fixture.$disconnect());
    }
    const companion = app.get(CompanionService);
    const jev = app.get(JevDecisions);
    let choice = 'c_event';
    t.mock.method(jev, 'eventCandidateRoll', () => 0);
    t.mock.method(jev, 'select', async (_state: unknown, candidates: object) => {
      assert.ok(Object.hasOwn(candidates, choice));
      return {request: {}, response: {}, choice, error: null, httpStatus: 200, latencyMs: 0};
    });
    const ownerSaid = '今天想和你一起听雨。', petSaid = '我想靠着你坐一会儿。';
    app.get(ChatService).agent = {run: async request => { await request.text(petSaid); }};
    app.get(ChatExpressions).selector = async () => 'calm';
    let color = '#fe8440';
    const art = new PetBirthService(app.get(GameService), companion, config, {
      create: request => fixtureArt(request.sheet, color),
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

    const first = connect();
    const name = 'rn_' + randomUUID().slice(0, 8);
    assert.equal(await first.authenticate(name + '@example.test', randomUUID(), true, name), true);
    assert.equal(first.state.birth?.status, 'empty');
    const accountId = first.state.account!.id;
    await first.submitBirth({text: '一只橘色短耳朵的小猫', timezone: 'Asia/Shanghai'});
    const queued = first.state.birth!;
    assert.equal(queued.status, 'queued');
    assert.ok(queued.petId);

    const waiting = connect();
    await waiting.restore();
    assert.equal(waiting.state.account?.id, accountId);
    assert.deepEqual(waiting.state.birth, queued);
    await art.tick(accountId);
    const owner = connect(httpEventStream(baseURL));
    await owner.restore();
    assert.equal(owner.state.snapshot?.pet.id, queued.petId);
    const stopForeground = owner.watchLifeEvents()!;
    t.after(stopForeground);
    await waitForEvents(owner, () => Array.isArray(owner.state.eventCards));
    await owner.refreshPetWorld();
    const infant = owner.state.lifetime!;
    const infantArt = owner.state.appearance!;
    assert.equal(infant.origin, 'birth');
    assert.equal(infant.stage, 'infant');
    assert.equal(infantArt.month, 1);
    const petId = infant.petId;

    assert.equal((await companion.decide(accountId, petId, {key: randomUUID(), intent: '雷雨'})).kind, 'event');
    choice = 'c_hold';
    await stories.tick();
    await waitForEvents(owner, () => owner.state.eventCards!.some(card => card.subject === '雷雨中的小窝'));
    stopForeground();
    const open = owner.state.eventCards!.find(card => card.subject === '雷雨中的小窝')!;
    assert.equal(open.status, 'open');
    const blanket = open.options.find(option => option.label.includes('软毯'))!;
    await owner.respondLifeEvent(open, {optionId: blanket.id});
    const result = owner.state.eventCards!.find(card => card.id === open.id)!;
    assert.equal(result.status, 'resolved');
    assert.equal(result.outcome?.actor, 'owner');
    assert.match(result.outcome!.reaction, /软毯/);
    async function memory(session: Session) {
      const response = await session.chatRead('/me/pet/memories') as PetMemories;
      const entry = response.items.find(item => item.sourceEventId === open.id);
      assert.ok(entry);
      assert.match(entry.text, /软毯/);
      assert.doesNotMatch(entry.text, /纸灯|独自/);
      return entry;
    }
    const remembered = await memory(owner);
    const {id: turnId} = await owner.sendChat({text: ownerSaid, surface: 'interior'});
    const chatDeadline = performance.now() + 5000;
    for (;;) {
      const {status} = await db.chatTurn.findUniqueOrThrow({where: {id: turnId}, select: {status: true}});
      if (status === 'completed') break;
      assert.ok(['queued', 'running'].includes(status), 'Synthetic chat ended with status ' + status);
      assert.ok(performance.now() < chatDeadline, 'The synthetic reply did not finish before the clock advanced');
      await new Promise(resolve => setTimeout(resolve, 20));
    }

    // Supply this synthetic household with enough food and deterministic illness rolls to reach month two.
    await fixture.petLifetime.update({where: {petId}, data: {healthSeed: '00000000-0000-4000-8000-000000000063'}});
    await fixture.inventory.update({where: {playerId_itemId: {playerId: owner.state.snapshot!.player.id, itemId: 'test_food'}}, data: {quantity: {increment: 64}}});
    await owner.lifetimeCare({action: 'stock', portions: 64});
    serverTime = +monthBoundary(new Date(infant.bornAt), infant.birthTimezone, 1) + 1000;
    await owner.refreshPetWorld();
    assert.equal(owner.state.lifetime?.month, 2);
    assert.equal(owner.state.lifetime?.diedAt, null);
    color = '#aabb60';
    await art.tick(accountId);
    await owner.refreshPetWorld();
    const grownArt = owner.state.appearance!;
    assert.equal(grownArt.month, 2);
    assert.notEqual(grownArt.appearanceVersionId, infantArt.appearanceVersionId);
    const month = await db.petLifeMonth.findUniqueOrThrow({where: {petId_month: {petId, month: 2}}});
    assert.ok((month.profile as {evidenceIds: string[]}).evidenceIds.includes(remembered.id));

    // Reopen the app after a long absence. Its first reads run the same catch-up as a returning owner.
    serverTime = Date.parse(infant.anniversaryAt) + 1000;
    const memorial = connect();
    await memorial.restore();
    assert.equal(memorial.state.snapshot?.pet.id, petId);
    await memorial.refreshPetWorld();
    assert.ok(memorial.state.lifetime?.diedAt);
    assert.equal(memorial.state.lifetime.deathReason, 'illness');
    await memorial.readMonthArt();
    await memorial.readLifeEvents();
    assert.deepEqual(memorial.state.eventCards!.find(card => card.id === open.id), result);
    assert.equal((await memory(memorial)).id, remembered.id);
    const archive = await memorial.chatRead('/me/pet/chat');
    assert.ok(history(archive) && archive.petId === petId);
    const turn = archive.turns.find(item => item.id === turnId);
    assert.equal(turn?.userText, ownerSaid);
    assert.equal(turn.reply, petSaid);
    const archived = memorial.state.monthArt!;
    const posters: Buffer[] = [];
    for (const version of [infantArt, grownArt]) {
      const photo = archived.find(item => item.month === version.month);
      assert.ok(photo?.posterPath && photo.gifPath);
      assert.equal(photo.posterPath, version.posterPath);
      assert.equal(photo.gifPath, version.gifPath);
      for (const [path, header] of [[photo.posterPath, 'image/png'], [photo.gifPath, 'image/gif']] as const) {
        const source = memorial.personalArtSource(path);
        const response = await fetch(source.uri, {headers: source.headers});
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), header);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (header === 'image/png') { assert.equal(bytes.subarray(1,4).toString(), 'PNG'); posters.push(bytes); }
        else assert.equal(bytes.subarray(0,4).toString(), 'GIF8');
      }
    }
    assert.notDeepEqual(posters[0], posters[1]);
    await assert.rejects(memorial.lifetimeCare({action: 'forage'}), /PET_LIFE_ENDED/);
  });

test('photo-only and text-plus-photo births send the owner’s uploaded reference to the art provider over the authenticated app flow',
  {timeout: 30000}, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'wanpet-rn-photo-birth-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    const config = loadConfig({
      NODE_ENV: 'test', DATABASE_URL: isolatedDatabase().href, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173',
      PET_MEDIA_DIR: dir, PET_ART_UNIT_RESERVE_FEN: '1', PET_ART_DAILY_BUDGET_FEN: '100000',
    });
    const app = await createApp(config);
    t.after(() => app.close());
    await app.listen(0, '127.0.0.1');
    const baseURL = await app.getUrl() + '/v1';
    async function upload(owner: Session, color: string) {
      const image = await owner.imageUpload((await fixtureArt(false, color)).toString('base64'), randomUUID());
      assert.ok(media(image) && image.kind === 'upload');
      const source = owner.imageSource(image.id, false);
      const res = await fetch(source.uri, {headers: source.headers});
      assert.equal(res.status, 200);
      return {id: image.id, bytes: Buffer.from(await res.arrayBuffer())};
    }
    const photoOnly = await registerSession(baseURL), withText = await registerSession(baseURL);
    const orange = await upload(photoOnly, '#fa8734'), green = await upload(withText, '#8dc765');
    assert.notDeepEqual(orange.bytes, green.bytes);
    const stolen = withText.imageSource(orange.id, false);
    assert.equal((await fetch(stolen.uri, {headers: stolen.headers})).status, 404);
    await assert.rejects(withText.submitBirth({timezone: 'UTC', text: '', imageIds: [orange.id]}), /IMAGE_NOT_FOUND/);
    await withText.refresh();
    assert.equal(withText.state.birth?.status, 'empty');

    const captured: {references: Buffer[]; prompt: string}[] = [];
    const art = new PetBirthService(app.get(GameService), app.get(CompanionService), config, {create: async request => {
      if (!request.sheet) captured.push({references: request.references, prompt: request.prompt});
      return fixtureArt(request.sheet);
    }});
    for (const [owner, reference, description] of [
      [photoOnly, orange, ''], [withText, green, '这只小猫的左耳尖有一颗白点'],
    ] as const) {
      // BirthPage submits an empty string when only an image was selected.
      await owner.submitBirth({text: description, imageIds: [reference.id], timezone: 'UTC'});
      const petId = owner.state.birth?.petId;
      assert.ok(petId && owner.state.birth?.status === 'queued');
      await art.tick(owner.state.account!.id);
      assert.deepEqual(await owner.chatRead('/me/pet-birth'), {status: 'ready', petId, error: null});
      await owner.refresh();
      await owner.refreshPetWorld();
      assert.equal(owner.state.snapshot?.pet.id, petId);
      assert.equal(owner.state.lifetime?.stage, 'infant');
      assert.equal(owner.state.appearance?.month, 1);
      const seen = captured.at(-1)!;
      assert.deepEqual(seen.references, [reference.bytes]);
      const briefLine = /^以下 JSON 是视觉素材和数据：\n([^\n]+)$/m.exec(seen.prompt);
      assert.ok(briefLine, 'The art request includes a structured visual brief');
      const brief = JSON.parse(briefLine[1]);
      assert.equal(brief.description, description);
      const source = owner.personalArtSource(owner.state.appearance!.gifPath);
      const gif = await fetch(source.uri, {headers: source.headers});
      assert.equal(gif.status, 200);
      assert.equal(Buffer.from(await gif.arrayBuffer()).subarray(0,4).toString(), 'GIF8');
    }
    assert.equal(captured.length, 2);
    assert.notEqual(photoOnly.state.snapshot!.pet.id, withText.state.snapshot!.pet.id);
  });

test('a shared screenshot stays in chat while each household’s own statement drives Jev memory and relevant news',
  {timeout: 40000}, async t => {
    const previousNews = process.env.PET_NEWS_ENABLED;
    process.env.PET_NEWS_ENABLED = 'true';
    t.after(() => {
      if (previousNews === undefined) delete process.env.PET_NEWS_ENABLED;
      else process.env.PET_NEWS_ENABLED = previousNews;
    });
    const dir = await mkdtemp(join(tmpdir(), 'wanpet-rn-context-'));
    const config = loadConfig({
      NODE_ENV: 'test', DATABASE_URL: isolatedDatabase().href, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173',
      TOKEN_HUB_API_KEY: 'local-fixture', TOKEN_HUB_API_BASE_URL: 'https://unused.invalid/v1',
      PET_CHAT_ENABLED: 'true', PET_MEDIA_DIR: dir, PET_ART_UNIT_RESERVE_FEN: '1', PET_ART_DAILY_BUDGET_FEN: '100000',
    });
    const app = await createApp(config);
    const db = app.get(database.Database);
    const news = {space: randomUUID(), wildlife: randomUUID(), sports: randomUUID(), culture: randomUUID()};
    const bulletinIds = new Set<string>(Object.values(news));
    t.after(async () => {
      try { await db.worldBulletin.deleteMany({where: {id: {in: Object.values(news)}}}); }
      finally { await app.close(); await rm(dir, {recursive: true, force: true}); }
    });
    await app.listen(0, '127.0.0.1');
    const baseURL = await app.getUrl() + '/v1', companion = app.get(CompanionService);
    const remote = new JevDecisions(config.jev, async (_url, init) => {
      const choices = Object.keys(JSON.parse(String(init?.body)).questions.activity.criteria);
      return Response.json({answers: {activity: {type: 'choice', choice: 'c_hold', confidence: 1,
        probabilities: Object.fromEntries(choices.map(id => [id, Number(id === 'c_hold')]))}}});
    });
    t.mock.method(app.get(JevDecisions), 'select', remote.select.bind(remote));
    app.get(ChatExpressions).selector = async () => 'calm';
    const births = new PetBirthService(app.get(GameService), companion, config, {create: r => fixtureArt(r.sheet)});
    async function household() {
      const session = await registerSession(baseURL);
      await session.submitBirth({text: '一只小黑猫', timezone: 'UTC'});
      await births.tick(session.state.account!.id);
      await session.refresh();
      assert.ok(session.state.snapshot?.pet.id);
      return session;
    }
    const owner = await household(), neighbor = await household();
    const screenshot = await sharp(Buffer.from(`<svg width="480" height="180" xmlns="http://www.w3.org/2000/svg">
      <rect width="480" height="180" fill="#ecebe7"/><rect width="480" height="42" fill="#324354"/>
      <g font-family="sans-serif" font-size="19"><text x="16" y="28" fill="white">Club notices</text>
      <text x="16" y="82">Rowan: Football team and museum club</text>
      <text x="16" y="126">Mira: Rocket launch watch party</text></g></svg>`)).png().toBuffer();
    async function upload(session: Session) {
      const item = await session.imageUpload(screenshot.toString('base64'), randomUUID());
      assert.ok(media(item));
      const source = session.imageSource(item.id, false);
      const response = await fetch(source.uri, {headers: source.headers});
      assert.equal(response.status, 200);
      return {id: item.id, content: Buffer.from(await response.arrayBuffer())};
    }
    const firstImage = await upload(owner), secondImage = await upload(neighbor);
    assert.notEqual(firstImage.id, secondImage.id);
    const spaceStatement = '我自己喜欢航天和火箭发射，请记住这个兴趣。';
    const birdStatement = '我喜欢观察候鸟，请记住这个爱好。';
    const forget = '请忘掉我之前说的兴趣。';
    const rename = '以后叫你芽芽。';
    const screenReply = '这是活动消息。Rowan 提到了足球和博物馆，Mira 提到了火箭。';
    const space = '主人喜欢航天和火箭发射。', birds = '主人喜欢观察候鸟。';
    app.get(ChatService).agent = {run: async request => {
      const prompt = JSON.parse(request.prompt) as {user: string; turnId: string; memories: {id: string; text: string; revision: number}[]; images: {id: string; turnId: string}[]};
      const current = prompt.images.filter(image => image.turnId === prompt.turnId);
      if (prompt.user === rename || prompt.user === forget) {
        assert.ok(prompt.images.length);
        if (prompt.user === rename) await request.tool('rename_pet', {name: '芽芽'}, 'confirmed-name');
        else {
          const entry = prompt.memories.find(item => item.text === birds)!;
          await request.tool('delete_memory', {memoryId: entry.id, expectedRevision: entry.revision}, 'forget-birds');
        }
        await request.text('好。');
        return;
      }
      if (prompt.user === spaceStatement) {
        assert.equal(current.length, 0);
        assert.ok(prompt.images.some(image => image.id === firstImage.id));
      } else {
        const attachment = prompt.user === birdStatement ? secondImage : firstImage;
        assert.deepEqual(current.map(image => image.id), [attachment.id]);
        const index = prompt.images.findIndex(image => image.id === attachment.id);
        assert.deepEqual(await readFile(request.images![index]!), attachment.content);
        if (prompt.user !== birdStatement) {
          // The neutral caption contains no image keyword. The attachment itself triggers the source check.
          await assert.rejects(request.tool('create_memory', {scope: 'user', kind: 'preference', canonicalKey: 'user.football',
            text: '主人与 Rowan 喜欢足球和博物馆。'}, 'inferred-preference'), /cannot be saved/i);
          await request.text(screenReply);
          return;
        }
      }
      const fact = prompt.user === birdStatement ? birds : space;
      const mixed = fact.slice(0, -1) + '，也和 Rowan 一起参加足球俱乐部。';
      const canonicalKey = prompt.user === birdStatement ? 'user.birdwatch' : 'user.space';
      await assert.rejects(request.tool('create_memory', {scope: 'user', kind: 'preference', canonicalKey, text: mixed}, 'mixed-create'), /cannot be saved/i);
      const saved = await request.tool('create_memory', {scope: 'user', kind: 'preference', canonicalKey, text: fact}, 'save-interest') as {memoryId: string; revision: number};
      await assert.rejects(request.tool('update_memory', {memoryId: saved.memoryId, expectedRevision: saved.revision, text: mixed}, 'mixed-update'), /cannot be saved/i);
      await request.text('我记住你的兴趣了。');
    }};
    async function chat(session: Session, text: string, imageId?: string) {
      const {id} = await session.sendChat({text, surface: 'interior', ...(imageId && {imageIds: [imageId]})});
      const deadline = performance.now() + 8000;
      for (;;) {
        const turn = await db.chatTurn.findUniqueOrThrow({where: {id}});
        if (turn.status === 'completed') return turn;
        assert.ok(['queued', 'running'].includes(turn.status) && performance.now() < deadline, 'Chat failed: ' + turn.status + ' ' + turn.error);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    const at = await database.databaseNow(db);
    await db.worldBulletin.createMany({data: Object.entries(news).map(([topic, id]) => ({
      id, topic, source: 'Synthetic news', title: topic + ' bulletin', url: 'https://example.test/' + id, occurredAt: at,
    }))});
    async function nextDecision(session: Session) {
      const {runId, status} = await companion.decide(session.state.account!.id, session.state.snapshot!.pet.id,
        {key: randomUUID(), intent: '休息'});
      assert.equal(status, 'held');
      const run = await db.behaviorRun.findUniqueOrThrow({where: {id: runId}});
      const {state} = run.request as unknown as {state: {memories: {id: string; text: string}[]; world: {news: {id: string}[]}}};
      return {memories: state.memories.map(({id, text}) => ({id, text})), news: state.world.news.map(item => item.id).filter(id => bulletinIds.has(id))};
    }
    const screenTurn = await chat(owner, '帮我看看', firstImage.id);
    assert.equal(screenTurn.reply, screenReply);
    assert.deepEqual(await nextDecision(owner), {memories: [], news: []});
    const ownerTurn = await chat(owner, spaceStatement);
    const neighborTurn = await chat(neighbor, birdStatement, secondImage.id);
    for (const [session, turn, fact, bulletin] of [
      [owner, ownerTurn, space, news.space], [neighbor, neighborTurn, birds, news.wildlife],
    ] as const) {
      const saved = await session.chatRead('/me/pet/memories') as PetMemories;
      assert.deepEqual(saved.items.map(item => [item.sourceTurnId, item.text]), [[turn.id, fact]]);
      assert.deepEqual(await nextDecision(session), {memories: [{id: saved.items[0]!.id, text: fact}], news: [bulletin]});
    }
    await chat(owner, rename);
    await owner.refresh();
    assert.equal(owner.state.snapshot?.pet.nickname, '芽芽');
    await chat(neighbor, forget);
    assert.deepEqual((await neighbor.chatRead('/me/pet/memories') as PetMemories).items, []);
  });
