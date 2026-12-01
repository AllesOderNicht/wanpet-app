const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const encode = value => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item);

function observation(directory, now) {
  const journal = fs.openSync(path.join(directory, 'timeline.jsonl'), 'ax', 0o600);
  const records = [];
  const entities = new Map();
  const hashes = new Map();
  const assetDir = path.join(directory, 'art');
  fs.mkdirSync(assetDir, {mode: 0o700});
  function record(kind, body = {}) {
    const entry = {seq: records.length + 1, realAt: new Date().toISOString(), gameAt: new Date(now()).toISOString(), kind, ...body};
    fs.writeSync(journal, encode(entry) + '\n');
    records.push(entry);
  }
  function write(name, payload) {
    const file = path.join(directory, name);
    fs.writeFileSync(file + '.tmp', encode(payload) + '\n', {mode: 0o600});
    fs.renameSync(file + '.tmp', file);
    fs.fsyncSync(journal);
  }
  function rows(entity, values) {
    let bucket = entities.get(entity);
    if (!bucket) entities.set(entity, bucket = new Map());
    for (const value of values) {
      const id = String((value.callId ? value.turnId + ':' + value.callId : value.id) ?? value.runId ?? value.turnId ?? value.appearanceVersionId ?? value.month ?? value.petId);
      const key = entity + ':' + id;
      const digest = createHash('sha256').update(encode(value)).digest('hex');
      if (hashes.get(key) === digest) continue;
      // The normal scheduler purges old traces. Preserve earlier evidence after the purge.
      const prior = bucket.get(id);
      if (entity === 'decisions' && prior?.context && !value.context) continue;
      hashes.set(key, digest);
      bucket.set(id, value);
      record('row', {entity, id, value});
    }
  }

  async function sample(db, petId, accountId) {
    if (!petId) return;
    const scope = {petId};
    const recent = new Date(now() - 72 * 3_600_000);
    const tables = await Promise.all([
      ['decisions', db.behaviorRun.findMany({where: {...scope, startedAt: {gte: recent}}})],
      ['actions', db.actionExecution.findMany({where: scope, include: {effects: true, content: {select: {semanticKey: true, label: true}}}})],
      ['chats', db.chatTurn.findMany({where: scope, include: {events: {orderBy: {id: 'asc'}}}})],
      ['expressions', db.chatExpressionDecision.findMany({where: scope})],
      ['expression_state', db.chatExpressionState.findMany({where: scope})],
      ['proactive', db.petUtteranceJob.findMany({where: {run: scope}, omit: {context: true, leaseOwner: true}})],
      ['stories', db.petStoryEvent.findMany({where: scope, omit: {leaseToken: true}})],
      ['story_drafts', db.petStoryDraftJob.findMany({where: scope})],
      ['life_events', db.lifeEvent.findMany({where: {...scope, createdAt: {gte: recent}}})],
      ['memories', db.memoryEntry.findMany({where: {accountId}})],
      ['temperament', db.petTemperamentSnapshot.findMany({where: scope})],
      ['care', db.petCareLedger.findMany({where: scope})],
      ['months', db.petLifeMonth.findMany({where: scope})],
      ['art_editions', db.petArtEdition.findMany({where: scope})],
      ['art_jobs', db.petArtJob.findMany({where: scope, omit: {baseImage: true, actionSheet: true, references: true, lease: true}})],
      ['art_calls', db.petArtCall.findMany()],
      ['render_receipts', db.renderReceipt.findMany({where: {run: {...scope, startedAt: {gte: recent}}}})],
      ['tool_calls', db.companionToolCall.findMany()],
      ['trips', db.trip.findMany({where: scope})],
    ].map(async ([name, request]) => [name, await request]));
    for (const [name, values] of tables) rows(name, values);
    for (const edition of tables.find(([name]) => name === 'art_editions')[1]) {
      for (const [id, extension] of [[edition.posterId, 'png'], [edition.gifId, 'gif']]) {
        const name = 'month-' + String(edition.month).padStart(2, '0') + '.' + extension;
        const file = path.join(assetDir, name);
        if (fs.existsSync(file)) continue;
        const blob = await db.petArtBlob.findUniqueOrThrow({where: {id}});
        fs.writeFileSync(file, blob.bytes, {mode: 0o600});
        record('asset', {month: edition.month, file: 'art/' + name, bytes: blob.bytes.length,
          sha256: createHash('sha256').update(blob.bytes).digest('hex')});
      }
    }
  }

  const snapshot = () => Object.fromEntries([...entities].map(([kind, bucket]) => [kind, [...bucket.values()]]));
  return {record, write, sample, snapshot, records, close: () => fs.closeSync(journal)};
}
module.exports = {observation};
