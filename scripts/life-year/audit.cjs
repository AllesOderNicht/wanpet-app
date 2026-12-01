const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {estimateTokenHub} = require('./providers.cjs');

const directory = path.resolve(process.argv[2] ?? '');
const read = name => {
  const file = path.join(directory, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};
const readLines = name => {
  const file = path.join(directory, name);
  if (!fs.existsSync(file)) return [];
  const data = fs.readFileSync(file, 'utf8');
  // An ongoing writer may not yet have finished the last line.
  return data.slice(0, data.lastIndexOf('\n') + 1).trimEnd().split('\n').filter(Boolean).map(line => JSON.parse(line));
};
const timeline = readLines('timeline.jsonl');
const progress = read('progress.json');
const environment = timeline.find(row => row.kind === 'environment_ready');
const start = timeline.find(row => row.kind === 'year_started');
const end = timeline.findLast(row => row.kind === 'year_finished');
const clock = timeline.filter(row => row.kind === 'clock_step');
const persisted = timeline.filter(row => row.kind === 'row');
const calls = timeline.filter(row => row.kind === 'provider_dispatch');
const bills = timeline.filter(row => row.kind === 'provider_bill');
const usage = new Map(timeline.filter(row => row.kind === 'provider_usage').map(row => [row.id, row.usage]));
const tokenHubEstimates = calls.filter(row => row.provider === 'TokenHub')
  .map(row => estimateTokenHub(row.model, usage.get(row.id)));
const confirmedArtIds = new Set(bills.map(row => row.id));
const content = read('pet-life.json');
const costs = read('costs.json');
const birth = timeline.find(row => row.kind === 'birth_status' && row.state.status === 'ready');
const elapsed = start && end ? Date.parse(end.realAt) - Date.parse(start.realAt) : null;
const arrivalElapsed = start && clock.at(-1)?.gameAt === start.anniversaryAt
  ? Date.parse(clock.at(-1).realAt) - Date.parse(start.startedRealAt) : null;
const finalMonth = content?.lifetime?.month ?? progress?.lifetime?.month ?? null;
const counts = list => list.reduce((out, row) => {
  out[row] = (out[row] ?? 0) + 1;
  return out;
}, {});
const ids = (entity, condition = () => true) => new Set(persisted
  .filter(row => row.entity === entity && condition(row.value)).map(row => row.id));
const latestDecisions = [...new Map(persisted.filter(row => row.entity === 'decisions').map(row => [row.id, row.value])).values()];
const timelines = counts(timeline.map(row => row.kind));
const confirmedHundredMillionths = bills.reduce((total, row) => {
  if (row.amount.currency !== 'USD') return total;
  const [units, decimal = ''] = row.amount.value.split('.');
  return total + BigInt(units) * 100_000_000n + BigInt(decimal.padEnd(8, '0').slice(0, 8));
}, 0n);
const assetEntries = timeline.filter(row => row.kind === 'asset');
const clientIncidents = readLines('client-incidents.jsonl');
const allNativeShots = readLines('screenshots.jsonl');
const nativeShots = allNativeShots.filter(shot => clientIncidents
  .findLast(incident => Date.parse(incident.realAt) <= Date.parse(shot.observedAt))?.kind !== 'native_capture_interrupted');
const terminalShot = nativeShots.findLast(row => row.status === 'complete');
const liveTerminalShot = nativeShots.findLast(row => row.status === 'complete' && row.source !== 'terminal_archive_verification');
function validScreenshot(row) {
  if (!row || row.petId !== progress?.petId || !/^screenshots\/\d{8}T\d{6}Z-step-\d+\.png$/.test(row.file)) return false;
  const file = path.join(directory, row.file);
  return fs.existsSync(file) && fs.readFileSync(file).subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
}
function validAsset(row) {
  if (!/^art\/month-\d\d\.(png|gif)$/.test(row.file)) return false;
  const file = path.join(directory, row.file);
  if (!fs.existsSync(file)) return false;
  const bytes = fs.readFileSync(file);
  return bytes.length === row.bytes && createHash('sha256').update(bytes).digest('hex') === row.sha256;
}
const evidence = {
  time: {
    reported: progress?.status ?? 'starting', recordedSteps: clock.length,
    first: clock[0]?.gameAt ?? null, last: clock.at(-1)?.gameAt ?? null,
    expectedSteps: start?.expectedSteps ?? null, actualElapsedMs: elapsed, dueRealAt: start?.dueRealAt ?? null,
    arrivalElapsedMs: arrivalElapsed,
    maxAbsoluteDriftMs: clock.reduce((largest, row) => Math.max(largest, Math.abs(row.wallDriftMs)), 0),
  },
  lifetime: {
    petId: progress?.petId ?? null, bornAt: start?.bornAt ?? null, finalMonth,
    deathReason: content?.lifetime?.deathReason ?? progress?.lifetime?.deathReason ?? null,
    careRecords: ids('care').size, publishedAppearanceMonths: [...new Set(assetEntries.filter(validAsset).map(row => row.month))].sort((a,b) => a-b),
  },
  observed: {
    weatherSamples: timelines.weather_input ?? 0,
    weatherCodes: [...new Set(timeline.filter(row => row.kind === 'weather_input').map(row => row.weather_code))].sort((a,b) => a-b),
    publicEvents: timelines.world_input ?? 0,
    companionDecisions: latestDecisions.length, actionExecutions: ids('actions').size,
    decisionOutcomes: counts(latestDecisions.map(row => row.result?.kind ?? row.result?.reason ?? row.status)),
    lifeEventCandidates: latestDecisions.filter(row => row.context?.candidates?.c_event).length,
    lifeEventChoices: latestDecisions.filter(row => row.response?.answers?.activity?.choice === 'c_event').length,
    chatTurns: ids('chats').size, expressions: ids('expressions').size, proactiveSpeech: ids('proactive').size,
    storyCards: ids('stories').size,
    storyResolvedByOwner: ids('stories', row => row.status === 'resolved' && row.outcome?.actor === 'owner').size,
    storyResolvedByPet: ids('stories', row => row.status === 'resolved' && row.outcome?.actor === 'pet').size,
    travel: ids('trips').size, memory: ids('memories').size, renderReceipts: ids('render_receipts').size,
    errors: counts(timeline.filter(row => ['lane_error','api_error','run_error','sample_error'].includes(row.kind)).map(row =>
      [row.kind, row.lane ?? row.code ?? row.error ?? 'unknown'].join(':'))),
  },
  native: {
    screenshots: nativeShots.length,
    excludedDuringInterruption: allNativeShots.length - nativeShots.length,
    incidents: clientIncidents,
    firstScreenshotAt: nativeShots[0]?.observedAt ?? null,
    lastScreenshotAt: nativeShots.at(-1)?.observedAt ?? null,
    terminalScreenshot: validScreenshot(terminalShot) ? terminalShot.file : null,
    liveTerminalScreenshot: validScreenshot(liveTerminalShot) ? liveTerminalShot.file : null,
  },
  provider: {
    attempts: counts(calls.map(row => row.family)), artBillsConfirmed: confirmedArtIds.size,
    artUnresolved: calls.filter(row => row.family === 'art' && !confirmedArtIds.has(row.id)).length,
    teamoConfirmedUsd: (confirmedHundredMillionths / 100_000_000n) + '.' + (confirmedHundredMillionths % 100_000_000n).toString().padStart(8, '0'),
    tokenHubCallsWithUsage: calls.filter(row => row.provider === 'TokenHub' && usage.has(row.id)).length,
    tokenHubCallsMissingUsage: calls.filter(row => row.provider === 'TokenHub' && !usage.has(row.id)).length,
    tokenHubEstimateUsd: costs?.tokenHub?.estimateUsd ?? tokenHubEstimates.reduce((sum, item) => sum + (item ?? 0), 0),
    tokenHubCallsWithEstimate: tokenHubEstimates.filter(item => item !== null).length,
  },
};

const gaps = [];
function requireEvidence(condition, message) {
  if (!condition) gaps.push(message);
}
if (end || process.argv.includes('--require-complete')) {
  requireEvidence(!!birth && !!start, 'Successful birth and a year start');
  const eightHours = 8 * 3_600_000;
  requireEvidence(elapsed >= eightHours && end.elapsedWallMs >= eightHours,
    'Eight hours of recorded wall and monotonic time');
  requireEvidence(arrivalElapsed !== null && Math.abs(arrivalElapsed - eightHours) <= 1000,
    'The anniversary arrived at the eight-hour deadline within one second');
  const born = Date.parse(start?.bornAt), anniversary = Date.parse(start?.anniversaryAt);
  requireEvidence(environment?.stepMs > 0 && start?.expectedSteps === Math.ceil((anniversary - born) / environment.stepMs) &&
    clock.length === start?.expectedSteps + 1 && clock.every((row, index) =>
      row.step === index && Date.parse(row.gameAt) === Math.min(anniversary, born + index * environment.stepMs)),
    'Every scheduled game clock step and its expected simulated time');
  requireEvidence(!!start && clock.at(-1)?.gameAt === start.anniversaryAt, 'The last game clock step is the anniversary');
  requireEvidence(content?.status === 'complete' && content.lifetime.diedAt === content.lifetime.anniversaryAt &&
    content.lifetime.deathReason === 'old_age' && content.lifetime.months.length === 12, 'Full lifetime and memorial archive');
  requireEvidence(timeline.every((row, index) => row.seq === index + 1) && isDeepStrictEqual(content?.timeline, timeline),
    'Continuous journal and complete JSON export');
  const validAssets = new Set(assetEntries.filter(validAsset).map(row => row.file));
  requireEvidence(validAssets.size === 24 && evidence.lifetime.publishedAppearanceMonths.length === 12,
    'Verified PNG and GIF for each month');
  for (const [key, condition] of Object.entries({
    weather: evidence.observed.weatherCodes.length > 1, publicWorld: !!evidence.observed.publicEvents,
    expressions: !!evidence.observed.expressions, actions: !!evidence.observed.actionExecutions,
    chat: !!evidence.observed.chatTurns, lifeEvents: !!evidence.observed.storyCards,
  })) requireEvidence(condition, 'Observed real game evidence for ' + key);
  requireEvidence(evidence.provider.artUnresolved === 0, 'Confirmed TeamoRouter charges');
  requireEvidence(evidence.provider.tokenHubCallsMissingUsage === 0, 'Usage on all observed TokenHub requests');
  requireEvidence(evidence.native.screenshots > 1 && evidence.native.terminalScreenshot, 'Native launch and terminal capture');
  requireEvidence(evidence.native.liveTerminalScreenshot, 'Native terminal capture from the original observation');
}
console.log(JSON.stringify({directory, ...evidence, completionEvidenceGaps: gaps}, null, 2));
if (process.argv.includes('--require-complete') && gaps.length) process.exitCode = 1;
