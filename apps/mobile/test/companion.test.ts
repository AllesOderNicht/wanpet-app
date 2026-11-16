import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CompanionSnapshot, ContentManifest, EnvironmentView, PlayerSnapshot } from '../../../packages/contracts/src/index';
import * as wire from '../src/session/companion-wire';
import { Session } from '../src/session/Session';
import { memoryCredentials } from './credentials';

const petId = '00000000-0000-0000-0000-000000000001', contentId = '00000000-0000-0000-0000-000000000002';
const appearance = '00000000-0000-0000-0000-000000000003', at = '2026-10-31T00:00:00.000Z';
const environment: EnvironmentView = { revision: 0, consentRevision: 0, serverNow: at, timezone: 'Asia/Shanghai', localDate: '2026-10-31', localTime: '08:00:00', daylightPhase: 'day', daylightSource: 'local_time', cityId: null, cityLabel: null, consent: 'unset', weatherCode: 'unknown', temperatureC: null, asOf: null, fetchedAt: null, freshness: 'unknown', weatherSource: 'unknown', weatherVisualKey: null };
const content: ContentManifest = { manifestVersion: 1, contentVersionId: contentId, appearanceVersionId: appearance, kind: 'action', semanticKey: 'read', label: '看书', playbackMode: 'loop', durationMs: 30000, frameCount: 1, frameDurationsMs: [30000], canvas: { width: 512, height: 512 }, anchor: { x: .5, y: .86, space: 'normalized' }, alphaMode: 'straight', renderer: { type: 'builtin', minimumManifestVersion: 1 }, artifacts: [] };
const snapshot: CompanionSnapshot = { protocolVersion: 3, appearanceVersionId: appearance, capabilityVersion: 1, environment, content,
  execution: { id: petId, contentVersionId: contentId, stateVersion: 1, status: 'active', endsAt: '2026-10-31T00:00:30.000Z' },
  life: { petId, revision: 1, serverNow: at, version: 3, automatic: true, cushion: 'shelter', temperament: { curiosity: .5, sensitivity: .5, sociability: .5 }, needs: { hunger: .2, fatigue: .3, stimulation: .4, alertness: .1 }, preferences: { sunny: .5, shelter: .5, food: .5, nearby: .5 }, decisionSource: 'jev', memories: [], intent: { id: petId, activity: 'read', semanticKey: 'read', contentVersionId: contentId, spot: 'reading', surface: 'interior', protocolVersion: 3, stage: 'active', startedAt: at, usingAt: at, durationSeconds: 30 } } };

test('modern active/completed actions reach the renderer; version, alpha and dimensions are checked', () => {
  assert.ok(wire.companion(snapshot));
  assert.ok(wire.companion({ ...snapshot, life: { ...snapshot.life, intent: { ...snapshot.life.intent, stage: 'completed' } } }));
  assert.equal(wire.companion({ ...snapshot, execution: { ...snapshot.execution, stateVersion: undefined } }), false);
  assert.equal(wire.companion({ ...snapshot, content: { ...content, appearanceVersionId: petId } }), false);
  assert.equal(wire.content({ ...content, alphaMode: 'premultiplied' }), false);
  assert.equal(wire.content({ ...content, renderer: { type: 'png_frames', minimumManifestVersion: 1 }, artifacts: [{ id: petId, sha256: 'a'.repeat(64), bytes: 1000, width: 513, height: 512 }] }), false);
});
test('invalid journal timezone and fabricated ready status are rejected before display', () => {
  assert.equal(wire.journal({ items: [{ id: petId, at, localDate: '2026-10-31', timezone: 'Mars/Test', kind: 'held', text: '休息' }] }), false);
  assert.equal(wire.generationJobs({ items: [{ id: petId, kind: 'expression', description: '害羞', route: 'held_pose', status: 'awaiting_review', canUseNow: true, error: null, outputContentVersionId: null, createdAt: at }] }), false);
});
test('weather status remains optional for older servers and rejects unknown status values', () => {
  assert.ok(wire.environment(environment));
  for (const weatherStatus of ['ready', 'unavailable', 'disabled', 'not_authorized']) assert.ok(wire.environment({ ...environment, weatherStatus }));
  assert.equal(wire.environment({ ...environment, weatherStatus: 'loading' }), false);
  assert.equal(wire.environment({ ...environment, weatherStatus: null }), false);
});
test('session accepts protocol 3, advances server-calibrated time, and sends no arrival or completion mutation', async () => {
  let monotonic = 1000;
  const writes: string[] = [], disk = new Map<string, string>();
  const save: PlayerSnapshot = { player: { id: petId, accountId: petId, username: '测试' }, pet: { id: petId, nickname: '小猫', speciesId: 'cat', status: 'AT_HOME' }, revision: 1, serverNow: at, configVersion: 'test', inventory: [], collection: [], activeTrip: null };
  const fetcher: typeof fetch = async (url, init) => {
    const path = String(url).split('/v1')[1];
    if (init?.method === 'POST') writes.push(path);
    if (path === '/auth/login') return Response.json({ account: { id: petId, email: 'qa@example.test', username: '测试' }, accessToken: 'a'.repeat(43), expiresAt: null });
    if (path === '/me/snapshot') return Response.json(save);
    if (path === `/me/pets/${petId}/companion`) { monotonic += 40; return Response.json(snapshot); }
    return Response.json({});
  };
  const session = new Session({ credentials: memoryCredentials(), baseURL: 'https://example.test/v1', development: false, fetch: fetcher,
    journal: { read: async key => disk.get(key) ?? null, write: async (key, value) => { disk.set(key, value); }, remove: async key => { disk.delete(key); } }, key: () => 'companion_test_key_0001', now: () => monotonic });
  await session.authenticate('qa@example.test', 'synthetic password'); await session.refreshCompanion();
  assert.equal(session.state.companion?.execution?.status, 'active');
  const calibrated = session.companionNow()!; monotonic += 10000;
  assert.equal(session.companionNow()! - calibrated, 10000);
  await session.advanceLife({ surface: 'interior', event: 'complete', intentId: petId, target: null, automatic: true });
  assert.deepEqual(writes, ['/auth/login']); assert.equal(disk.size, 0);
});

async function environmentSession() {
  const disk = new Map<string, string>(), writes: { path: string; key: string | null; body: unknown }[] = [];
  const controls = {
    post: async (_path: string, _body: unknown) => Response.json({ ...environment, revision: 1, consentRevision: 1, consent: 'granted', cityId: 'grid-v1:test', cityLabel: '杭州' }),
    read: async () => Response.json(snapshot),
  };
  const save: PlayerSnapshot = { player: { id: petId, accountId: petId, username: '测试' }, pet: { id: petId, nickname: '小猫', speciesId: 'cat', status: 'AT_HOME' }, revision: 1, serverNow: at, configVersion: 'test', inventory: [], collection: [], activeTrip: null };
  const session = new Session({ credentials: memoryCredentials(), baseURL: 'https://example.test/v1', development: false, key: () => 'environment_test_key_001', now: () => 1000,
    journal: { read: async key => disk.get(key) ?? null, write: async (key, value) => { disk.set(key, value); }, remove: async key => { disk.delete(key); } },
    fetch: async (url, init) => {
      const path = String(url).split('/v1')[1];
      if (path === '/auth/login') return Response.json({ account: { id: petId, email: 'qa@example.test', username: '测试' }, accessToken: 'a'.repeat(43), expiresAt: null });
      if (path === '/me/snapshot') return Response.json(save);
      if (path.includes('/companion')) return controls.read();
      writes.push({ path, key: new Headers(init?.headers).get('Idempotency-Key'), body: JSON.parse(String(init?.body)) });
      return controls.post(path, writes.at(-1)!.body);
    },
  });
  await session.authenticate('qa@example.test', 'synthetic password');
  return { session, disk, writes, controls };
}
const authorizedCity = { expectedRevision: 0, timezone: 'Asia/Shanghai', city: { name: '杭州', countryCode: 'CN', latitude: 30.3, longitude: 120.2 } };

test('city save immediately updates its confirmed environment without waiting for weather refresh', async () => {
  const { session, disk, controls } = await environmentSession();
  let finish!: (response: Response) => void, completed = false;
  controls.read = () => new Promise(resolve => { finish = resolve; });
  const writing = session.environmentWrite(authorizedCity).then(() => { completed = true; });
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.equal(completed, true); assert.equal(session.state.companion?.environment.cityLabel, '杭州');
    assert.equal(session.state.companion?.environment.weatherCode, 'unknown'); assert.equal(session.state.environmentPending, false); assert.equal(disk.size, 0);
  } finally { finish(Response.json(snapshot)); await writing; }
  assert.equal(session.state.companion?.environment.cityLabel, '杭州', 'an older concurrent companion response must not replace the confirmed city');
});

test('definite weather configuration rejection releases pending while uncertain network writes replay the same key', async () => {
  const { session, disk, controls, writes } = await environmentSession();
  controls.post = async () => Response.json({ code: 'WEATHER_NOT_CONFIGURED' }, { status: 503 });
  await assert.rejects(session.environmentWrite(authorizedCity), /WEATHER_NOT_CONFIGURED/);
  assert.equal(session.state.environmentPending, false); assert.equal(disk.size, 0);
  controls.post = async () => { throw new Error('offline'); };
  await assert.rejects(session.environmentWrite(authorizedCity), /NETWORK/);
  assert.equal(session.state.environmentPending, true); assert.equal(disk.size, 1);
  controls.post = async () => Response.json({ ...environment, revision: 1, consentRevision: 1, consent: 'granted', cityId: 'grid-v1:test', cityLabel: '杭州' });
  await session.environmentWrite();
  assert.equal(session.state.environmentPending, false); assert.equal(disk.size, 0);
  assert.equal(writes.at(-1)?.key, writes.at(-2)?.key); assert.deepEqual(writes.at(-1)?.body, authorizedCity);
});

test('an existing environment journal replays on upgrade and confirms the city without a new authorization', async () => {
  const { session, disk, writes } = await environmentSession();
  disk.set(JSON.stringify(['https://example.test/v1', petId]) + ':environment', JSON.stringify({ accountId: petId, key: 'legacy_environment_key_01', path: '/me/environment', body: authorizedCity }));
  await session.environmentWrite();
  assert.equal(writes[0].key, 'legacy_environment_key_01'); assert.equal(session.state.companion?.environment.cityLabel, '杭州'); assert.equal(disk.size, 0);
});
