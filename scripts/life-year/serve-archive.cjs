const assert = require('node:assert/strict');
const fs = require('node:fs');
const {userInfo} = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const backend = name => require(path.join(root, 'apps/server/dist', name));

async function main() {
  const directory = fs.realpathSync(process.argv[2] ?? '');
  assert.equal(path.dirname(directory), path.join(root, '.tools/life-year'));
  const runId = path.basename(directory);
  assert.match(runId, /^[a-f0-9]{32}$/);
  const progress = JSON.parse(fs.readFileSync(path.join(directory, 'progress.json'), 'utf8'));
  assert.ok(['complete', 'ended_early'].includes(progress.status), 'The observation still owns its server');
  assert.equal(progress.runId, runId);
  assert.equal(progress.petId, progress.lifetime?.petId);
  assert.ok(progress.lifetime?.diedAt, 'There is no memorial to open');
  const gameNow = Date.parse(progress.gameAt);
  assert.ok(Number.isFinite(gameNow) && gameNow >= Date.parse(progress.lifetime.diedAt));
  const api = new URL(progress.api);
  assert.equal(api.origin, 'http://127.0.0.1:' + api.port);
  const databaseName = 'wanpet_test_year_' + runId;
  assert.equal(fs.readFileSync(path.join(directory, 'database'), 'utf8').trim(), databaseName);

  const database = backend('database');
  database.databaseNow = async () => new Date(gameNow);
  const config = backend('config').loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'mysql://root@localhost/' + databaseName + '?socket=%2Ftmp%2Fmysql.sock',
    HOST: '127.0.0.1',
    PORT: api.port,
    CLIENT_ORIGIN: 'http://localhost:5173',
    PET_ART_GENERATION_ENABLED: 'false',
    PET_MEDIA_DIR: path.join(directory, 'media'),
  });
  const app = await backend('bootstrap').createApp(config);
  try {
    const db = app.get(database.Database);
    assert.equal(await db.account.count(), 1);
    assert.equal(await db.pet.count(), 1);
    const observed = await db.petLifetime.findUnique({where: {petId: progress.petId}, select: {diedAt: true}});
    assert.equal(observed?.diedAt?.toISOString(), progress.lifetime.diedAt, 'Database does not match the archive');
    app.use((request, response, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method) ||
          (request.method === 'POST' && request.path === '/v1/auth/login')) return next();
      response.status(405).json({code: 'ARCHIVE_READ_ONLY'});
    });
    await app.listen(config.port, '127.0.0.1');
    console.log('Memorial verification server ready for three minutes.');
    await new Promise(resolve => setTimeout(resolve, 180_000));
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Unable to open the observation archive');
  process.exitCode = 1;
});
