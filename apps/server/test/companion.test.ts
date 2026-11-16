import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { nextDecisionAt } from '../src/behavior-scheduler';
import { proactiveAllowed } from '../src/chat-context';
import { EnvironmentService, environmentRequest, environmentView, localTime, weatherCode } from '../src/environment';
import type { GameService } from '../src/service';
import { initialCat } from '../src/cat-life';
import { beginAction, driftLife, finishAction } from '../src/life-executor';
import { builtinManifest, prepareHeldPose, validateManifest } from '../src/content-registry';
import { JevDecisions, LIFE_POLICY_HASH, nextCheckMinutes } from '../src/jev';

test('adaptive schedule bounds and silence are based on accepted user input', () => {
  const now = Date.parse('2026-11-05T10:00:00Z');
  for (const [input, expected] of [[10, 10], [30, 30], [1, 10], [100, 30], [NaN, 20]]) {
    assert.equal(nextDecisionAt(now, input).getTime(), now + expected * 60000);
  }
  assert.equal(proactiveAllowed(null, now), true);
  assert.equal(proactiveAllowed(new Date(now - 599999).toISOString(), now), false);
  assert.equal(proactiveAllowed(new Date(now - 600000).toISOString(), now), true);
  assert.equal(proactiveAllowed(new Date(now + 1).toISOString(), now), false);
  const response = { answers: { next_check: { type: 'choice', choice: '15', confidence: .8, probabilities: { '10': 0, '15': 1, '20': 0, '25': 0, '30': 0 } } } };
  assert.equal(nextCheckMinutes(response), 15);
  assert.equal(nextCheckMinutes({}), 20);
  response.answers.next_check.choice = '1';
  assert.equal(nextCheckMinutes(response), 20);
  response.answers.next_check.choice = '15'; response.answers.next_check.confidence = .1;
  assert.equal(nextCheckMinutes(response), 20);
  assert.equal(localTime(now, 'Asia/Shanghai').localTime, '18:00:00');
});
test('environment preserves unknown and old weather; a fetch cannot make old model data fresh', () => {
  const now = Date.parse('2026-10-30T15:10:00Z');
  assert.equal(environmentView(null, null, now).weatherCode, 'unknown');
  const pref = { revision: 2, consentRevision: 1, timezone: 'Asia/Shanghai', consent: 'granted', cityId: '1', cityLabel: '测试城市' } as any;
  const cache = { fetchedAt: new Date(now), payload: { code: 'rain', temperatureC: 18, asOf: now - 40 * 60000, sunrise: null, sunset: null } } as any;
  const view = environmentView(pref, cache, now);
  assert.equal(view.freshness, 'stale'); assert.equal(view.weatherVisualKey, 'rain-night');
  assert.equal(environmentView(pref, { ...cache, payload: { ...cache.payload, asOf: now - 3 * 3600000 } }, now).weatherCode, 'unknown');
  assert.equal(environmentView({ ...pref, consent: 'revoked' }, cache, now).cityLabel, null);
  assert.equal(environmentView(pref, { ...cache, payload: { ...cache.payload, code: 'fog' } }, now).weatherVisualKey, null);
  assert.equal(weatherCode(95), 'thunderstorm');
  assert.throws(() => environmentRequest({ expectedRevision: 0, timezone: 'invalid/zone' }));
  assert.throws(() => environmentRequest({ expectedRevision: 0, timezone: 'UTC', city: { name: '城', countryCode: 'CN', latitude: NaN, longitude: 120 } }));
});

function environmentFixture(enabled: boolean, transport: typeof fetch) {
  let preference: any = null;
  let now = Date.now();
  const cache = new Map<string, any>(), receipts = new Map<string, { input: string; result: any }>();
  const tx = {
    $queryRaw: async () => [{ now: new Date(now) }],
    environmentPreference: {
      findUnique: async () => preference && structuredClone(preference),
      upsert: async ({ create, update }: any) => {
        const data = preference ? update : create;
        preference ??= { revision: 0, consentRevision: 0, consent: 'unset', timezone: 'UTC', cityId: null, cityLabel: null, latitude: null, longitude: null };
        for (const [key, value] of Object.entries(data)) preference[key] = value && typeof value === 'object' && 'increment' in value ? preference[key] + value.increment : value;
        return structuredClone(preference);
      },
    },
    cityWeather: {
      findUnique: async ({ where }: any) => cache.get(where.cityId) ?? null,
      upsert: async ({ where, create }: any) => { cache.set(where.cityId, create); return create; },
    },
    idempotencyRecord: { findUnique: async () => null },
  };
  const game = { db: tx, mutate: async (_identity: unknown, key: string, operation: string, input: unknown, execute: (tx: any) => Promise<any>) => {
    const scope = `${operation}:${key}`, prior = receipts.get(scope), raw = JSON.stringify(input);
    if (prior) { if (prior.input !== raw) throw new Error('IDEMPOTENCY_CONFLICT'); return structuredClone(prior.result); }
    const result = await execute(tx); receipts.set(scope, { input: raw, result: structuredClone(result) }); return result;
  } } as unknown as GameService;
  return { service: new EnvironmentService(game, enabled, transport), stored: () => preference, cache, advance: (ms: number) => { now += ms; }, now: () => now };
}
const cityIdentity = { accountId: 'city-owner', sessionId: 'city-session' };
const cityRequest = { expectedRevision: 0, timezone: 'Asia/Shanghai', city: { name: ' 测试城市 ', countryCode: 'CN', latitude: 31.234567, longitude: 121.478912 } };

test('authorized cities persist without weather or geocoding, with coarse coordinates and stable replay', async () => {
  let calls = 0;
  const fixture = environmentFixture(false, async () => { calls++; throw new Error('must not request weather'); });
  const first = await fixture.service.update(cityIdentity, 'authorize', cityRequest);
  assert.equal(first.status, 200); assert.equal(first.body.consent, 'granted'); assert.equal(first.body.cityLabel, '测试城市');
  assert.equal(first.body.weatherCode, 'unknown'); assert.equal(first.body.freshness, 'unknown');
  assert.equal(first.body.weatherStatus, 'disabled');
  assert.equal(fixture.stored().latitude, 31.2); assert.equal(fixture.stored().longitude, 121.5);
  assert.match(first.body.cityId!, /^grid-v1:[a-f0-9]{64}$/);
  assert.deepEqual(await fixture.service.update(cityIdentity, 'authorize', cityRequest), first);
  assert.equal(fixture.stored().revision, 1); assert.equal(fixture.stored().consentRevision, 1);
  assert.equal(cityRequest.city.latitude, 31.234567);
  await assert.rejects(fixture.service.update(cityIdentity, 'authorize', { ...cityRequest, city: { ...cityRequest.city, latitude: 31.21 } }), /IDEMPOTENCY_CONFLICT/);
  const sameGrid = await fixture.service.update(cityIdentity, 'same-grid', { ...cityRequest, expectedRevision: 1, city: { ...cityRequest.city, name: '另一种城市译名', latitude: 31.21 } });
  assert.equal(sameGrid.body.cityId, first.body.cityId);
  const moved = await fixture.service.update(cityIdentity, 'different-grid', { ...cityRequest, expectedRevision: 2, city: { ...cityRequest.city, latitude: 31.4 } });
  assert.notEqual(moved.body.cityId, first.body.cityId);
  assert.equal((await fixture.service.snapshot(cityIdentity.accountId)).cityLabel, '测试城市'); assert.equal(calls, 0);
});

test('weather outages keep the authorized city and a later snapshot recovers from stored coarse coordinates', async () => {
  let available = false, calls = 0;
  const fixture = environmentFixture(true, async input => {
    calls++; const url = new URL(String(input));
    assert.equal(url.hostname, 'api.open-meteo.com'); assert.equal(url.searchParams.get('latitude'), '31.2'); assert.equal(url.searchParams.get('longitude'), '121.5');
    if (!available) throw new Error('WEATHER_UNAVAILABLE');
    return Response.json({ current: { time: Math.floor(Date.now() / 1000), temperature_2m: 18, weather_code: 61 } });
  });
  await fixture.service.update(cityIdentity, 'authorize', cityRequest); assert.equal(calls, 0);
  const unavailable = await fixture.service.snapshot(cityIdentity.accountId);
  assert.equal(unavailable.cityLabel, '测试城市'); assert.equal(unavailable.consent, 'granted'); assert.equal(unavailable.weatherCode, 'unknown');
  assert.equal(unavailable.weatherStatus, 'unavailable');
  available = true;
  fixture.advance(30000);
  const recovered = await fixture.service.snapshot(cityIdentity.accountId);
  assert.equal(recovered.weatherCode, 'rain'); assert.equal(recovered.cityId, unavailable.cityId); assert.equal(recovered.revision, unavailable.revision);
  assert.equal(recovered.weatherStatus, 'ready');
});

test('same-city snapshots share one pending forecast and cache successful fetches for five minutes', async () => {
  let calls = 0, finish!: (response: Response) => void;
  const fixture = environmentFixture(true, async () => { calls++; return new Promise<Response>(resolve => { finish = resolve; }); });
  await fixture.service.update(cityIdentity, 'authorize', cityRequest);
  const waiting = [fixture.service.snapshot('first'), fixture.service.snapshot('second'), fixture.service.snapshot('third')];
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  finish(Response.json({ current: { time: Math.floor(fixture.now() / 1000), temperature_2m: 18, weather_code: 0 } }));
  const views = await Promise.all(waiting);
  assert.ok(views.every(view => view.weatherStatus === 'ready' && view.weatherCode === 'clear'));
  fixture.advance(299999); await fixture.service.snapshot('first'); assert.equal(calls, 1);
  fixture.advance(1);
  const next = fixture.service.snapshot('second');
  while (calls < 2) await new Promise(resolve => setImmediate(resolve));
  finish(Response.json({ current: { time: Math.floor(fixture.now() / 1000), temperature_2m: 19, weather_code: 61 } }));
  assert.equal((await next).weatherCode, 'rain'); assert.equal(calls, 2);
});

test('weather failures back off 30s, 60s, 2m and 5m, and success resets the delay', async () => {
  let calls = 0, available = false;
  const fixture = environmentFixture(true, async () => {
    calls++; if (!available) throw new Error('WEATHER_UNAVAILABLE');
    return Response.json({ current: { time: Math.floor(fixture.now() / 1000), temperature_2m: 18, weather_code: 0 } });
  });
  await fixture.service.update(cityIdentity, 'authorize', cityRequest);
  assert.equal((await fixture.service.snapshot('owner')).weatherStatus, 'unavailable');
  for (const delay of [30000, 60000, 120000, 300000, 300000]) {
    const before = calls;
    fixture.advance(delay - 1); await fixture.service.snapshot('owner'); assert.equal(calls, before);
    fixture.advance(1); await fixture.service.snapshot('owner'); assert.equal(calls, before + 1);
  }
  available = true; fixture.advance(300000);
  assert.equal((await fixture.service.snapshot('owner')).weatherStatus, 'ready');
  available = false; fixture.advance(300000);
  const failed = await fixture.service.snapshot('owner'), before = calls;
  assert.equal(failed.weatherStatus, 'unavailable'); assert.equal(failed.weatherCode, 'clear');
  assert.equal(failed.freshness, 'fresh'); assert.ok(failed.asOf);
  fixture.advance(29999); await fixture.service.snapshot('owner'); assert.equal(calls, before);
  fixture.advance(1); await fixture.service.snapshot('owner'); assert.equal(calls, before + 1);
});

test('city grids normalize signed zero, accept coordinate bounds, and preserve legacy weather cache keys', async () => {
  const fixture = environmentFixture(false, async () => { throw new Error('must not request weather'); });
  const zero = await fixture.service.update(cityIdentity, 'zero', { ...cityRequest, city: { ...cityRequest.city, latitude: 0, longitude: -0 } });
  const negativeZero = await fixture.service.update(cityIdentity, 'negative-zero', { ...cityRequest, expectedRevision: 1, city: { ...cityRequest.city, latitude: -0, longitude: 0 } });
  assert.equal(zero.body.cityId, negativeZero.body.cityId); assert.equal(Object.is(fixture.stored().longitude, -0), false);
  await fixture.service.update(cityIdentity, 'bounds', { ...cityRequest, expectedRevision: 2, city: { ...cityRequest.city, latitude: -90, longitude: 180 } });
  assert.equal(fixture.stored().latitude, -90); assert.equal(fixture.stored().longitude, 180);
  fixture.stored().cityId = '123';
  fixture.cache.set('123', { cityId: '123', fetchedAt: new Date(), payload: { code: 'clear', temperatureC: 20, asOf: Date.now(), sunrise: null, sunset: null } });
  const legacy = await fixture.service.snapshot(cityIdentity.accountId);
  assert.equal(legacy.cityId, '123'); assert.equal(legacy.weatherCode, 'clear');
});

test('a city changed on another device wins over weather from the previous grid', async () => {
  let finish!: (response: Response) => void;
  const fixture = environmentFixture(true, async () => new Promise<Response>(resolve => { finish = resolve; }));
  await fixture.service.update(cityIdentity, 'authorize', cityRequest);
  const pending = fixture.service.snapshot(cityIdentity.accountId);
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  const moved = await fixture.service.update(cityIdentity, 'move-city', { ...cityRequest, expectedRevision: 1, city: { name: '杭州', countryCode: 'CN', latitude: 30.27, longitude: 120.15 } });
  finish(Response.json({ current: { time: Math.floor(Date.now() / 1000), temperature_2m: 18, weather_code: 61 } }));
  const after = await pending;
  assert.equal(after.cityId, moved.body.cityId); assert.equal(after.cityLabel, '杭州'); assert.equal(after.weatherCode, 'unknown');
});

test('revocation wins over late weather and clears saved city coordinates', async () => {
  let finish!: (response: Response) => void;
  const fixture = environmentFixture(true, async () => new Promise<Response>(resolve => { finish = resolve; }));
  await fixture.service.update(cityIdentity, 'authorize', cityRequest);
  const pending = fixture.service.snapshot(cityIdentity.accountId);
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  await fixture.service.revoke(cityIdentity, 'revoke');
  finish(Response.json({ current: { time: Math.floor(Date.now() / 1000), temperature_2m: 18, weather_code: 61 } }));
  const after = await pending;
  assert.equal(after.consent, 'revoked'); assert.equal(after.cityId, null); assert.equal(after.cityLabel, null); assert.equal(after.weatherCode, 'unknown');
  assert.equal(after.weatherStatus, 'not_authorized');
  assert.equal(fixture.stored().latitude, null); assert.equal(fixture.stored().longitude, null);
  assert.equal(fixture.stored().revision, 2); assert.equal(fixture.stored().consentRevision, 2);
});
test('server execution consumes one portion at start, settles once and never fabricates away care', () => {
  const now = Date.now(), initial = initialCat(randomUUID(), now), manifest = builtinManifest(randomUUID(), randomUUID(), 'eat');
  const started = beginAction(initial, manifest, randomUUID(), now);
  assert.equal(started.facilities.food.portions, initial.facilities.food.portions - 1);
  const done = finishAction(started, now + manifest.durationMs);
  assert.equal(done.intent?.stage, 'completed'); assert.deepEqual(finishAction(done, now + manifest.durationMs), done);
  assert.equal(done.facilities.food.portions, started.facilities.food.portions);
  const empty = structuredClone(initial); empty.facilities.food.portions = 0;
  assert.throws(() => beginAction(empty, manifest, randomUUID(), now), /CAPABILITY_NOT_READY/);
  assert.equal(driftLife(empty, now + 86400000).facilities.food.portions, 0);
  assert.equal(driftLife(empty, now + 86400000).memories.length, 0);
  const partial = finishAction(started, now + manifest.durationMs / 2, true);
  assert.ok(partial.needs.hunger < started.needs.hunger); assert.equal(partial.intent, null);
  assert.deepEqual(finishAction(partial, now + manifest.durationMs / 2, true), partial);
});
test('JEV really receives the versioned policy, supports hold and does not retry unknown responses', async () => {
  let calls = 0;
  const candidates = { c_hold: { kind: 'hold' as const, description: 'Keep sleeping' } };
  const adapter = new JevDecisions({ apiKey: 'synthetic-secret', baseUrl: 'https://example.test/v1', model: 'jev-test', dailyCalls: 100 }, async (_url, init) => {
    calls++; const body = JSON.parse(String(init?.body));
    assert.match(body.questions.activity.instructions, /Unknown weather stays unknown/);
    assert.deepEqual(Object.keys(body.questions.next_check.criteria), ['10', '15', '20', '25', '30']);
    assert.ok(!JSON.stringify(body).includes('synthetic-secret'));
    return Response.json({ answers: { activity: { type: 'choice', choice: 'c_hold', confidence: .8, probabilities: { c_hold: 1 } } } });
  });
  let persisted = false;
  const answer = await adapter.select({ environment: { weatherCode: 'unknown' } }, candidates, async () => { persisted = true; });
  assert.equal(answer.choice, 'c_hold'); assert.equal(calls, 1); assert.equal(persisted, true); assert.match(LIFE_POLICY_HASH, /^[a-f0-9]{64}$/);
  const broken = new JevDecisions({ apiKey: 'fake', baseUrl: 'https://example.test/v1', model: 'jev-test', dailyCalls: 100 }, async () => { calls++; throw new Error('network'); });
  assert.equal((await broken.select({}, candidates)).error, 'UPSTREAM_UNKNOWN'); assert.equal(calls, 2);
});
test('invalid activity cannot override the 20-minute fallback with a valid interval', async () => {
  const adapter = new JevDecisions({ apiKey: 'synthetic', baseUrl: 'https://example.test/v1', model: 'jev-test', dailyCalls: 100 }, async () => Response.json({ answers: {
    activity: { type: 'choice', choice: 'unknown', confidence: .9, probabilities: { c_hold: 1 } },
    next_check: { type: 'choice', choice: '10', confidence: .9, probabilities: { '10': 1, '15': 0, '20': 0, '25': 0, '30': 0 } },
  } }));
  const result = await adapter.select({}, { c_hold: { kind: 'hold', description: 'Continue resting' } });
  assert.equal(result.error, 'INVALID_MODEL_CHOICE');
  assert.equal(result.nextCheckMinutes, 20);
});
test('asset validation rejects timing/hash placeholders; chroma processing preserves actual alpha', async () => {
  const manifest = builtinManifest(randomUUID(), randomUUID(), 'rest'); validateManifest(manifest);
  assert.throws(() => validateManifest({ ...manifest, frameDurationsMs: [1] }));
  assert.throws(() => validateManifest({ ...manifest, renderer: { type: 'png_frames', minimumManifestVersion: 1 }, artifacts: [{ id: randomUUID(), sha256: 'placeholder', bytes: 10, width: 512, height: 512 }] }));
  const source = await sharp({ create: { width: 512, height: 512, channels: 4, background: '#00ff00' } }).composite([{ input: Buffer.from('<svg width="512" height="512"><rect x="128" y="128" width="256" height="300" fill="#8c5b3b"/></svg>') }]).png().toBuffer();
  const png = await prepareHeldPose(source), meta = await sharp(png).metadata();
  assert.equal(meta.format, 'png'); assert.equal(meta.hasAlpha, true); assert.equal(meta.width, 512);
  const stats = await sharp(png).stats(); assert.equal(stats.channels[3]!.min, 0); assert.equal(stats.channels[3]!.max, 255);
});
