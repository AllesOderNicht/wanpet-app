const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [output, ...directories] = process.argv.slice(2);
assert.ok(output && directories.length, 'Usage: node scripts/life-year/export-lives.cjs <output.json> <run-directory> [...]');
const petIds = new Set();
const runIds = new Set();

function read(directory, name, optional = false) {
  const file = path.join(directory, name);
  if (optional && !fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function readLines(directory, name) {
  const file = path.join(directory, name);
  return fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').trimEnd().split('\n').filter(Boolean).map(line => JSON.parse(line))
    : [];
}

const pets = directories.map(input => {
  const directory = path.resolve(input);
  const life = read(directory, 'pet-life.json');
  const costs = read(directory, 'costs.json');
  const progress = read(directory, 'progress.json');
  assert.match(life.runId, /^[a-f0-9]{32}$/);
  assert.equal(path.basename(directory), life.runId);
  assert.equal(life.runId, progress.runId);
  assert.ok(['complete', 'ended_early', 'failed'].includes(life.status), 'Observation must be terminal');
  assert.equal(life.status, progress.status);
  assert.deepEqual(life.cost, costs);
  assert.ok(!runIds.has(life.runId), 'Duplicate observation run');
  runIds.add(life.runId);
  if (life.petId) {
    assert.ok(!petIds.has(life.petId), 'Duplicate pet');
    petIds.add(life.petId);
  }
  const sourceDirectory = path.relative(path.dirname(path.resolve(output)), directory) || '.';
  return {...life, sourceDirectory, inputs: read(directory, 'inputs.json', true),
    screenshots: readLines(directory, 'screenshots.jsonl'), clientIncidents: readLines(directory, 'client-incidents.jsonl')};
});

const expenses = pets.map(({runId, petId, cost}) => ({
  runId, petId, teamoRouterByCurrency: cost.teamoRouter.totals, teamoRouterUnresolved: cost.teamoRouter.unresolved.length,
  tokenHubEstimatedUsd: cost.tokenHub.estimateUsd, tokenHubMissingUsage: cost.tokenHub.withoutUsage,
}));
const archive = {schemaVersion: 1, exportedAt: new Date().toISOString(), observationCount: pets.length,
  petCount: petIds.size, expenses, pets};
const temporary = path.resolve(output) + '.tmp';
fs.writeFileSync(temporary, JSON.stringify(archive) + '\n', {mode: 0o600, flag: 'wx'});
fs.renameSync(temporary, path.resolve(output));
