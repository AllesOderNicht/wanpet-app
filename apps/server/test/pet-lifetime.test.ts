import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceBody, birthPillars, HOUR, lifeStage, monthBoundary } from '../src/lifetime-rules';
import { parseBulletins } from '../src/pet-world';

const bornAt = new Date('2024-01-31T04:00:00Z');
const base = { bornAt, anniversaryAt: monthBoundary(bornAt,'Asia/Shanghai',12), healthSeed: 'stable-sample', health: 100,
  fullnessUnits: 10000, portions: 8, settledHours: 0, diedAt: null, deathReason: null };
test('month anniversaries use the original birth day, local timezone and leap day', () => {
  assert.equal(monthBoundary(bornAt, 'Asia/Shanghai', 1).toISOString(), '2024-02-29T04:00:00.000Z');
  assert.equal(monthBoundary(bornAt, 'Asia/Shanghai', 2).toISOString(), '2024-03-31T04:00:00.000Z');
  assert.equal(monthBoundary(new Date('2024-02-29T17:00:00Z'), 'America/New_York', 1).toISOString(),'2024-03-29T16:00:00.000Z');
  assert.equal(monthBoundary(new Date('2024-02-29T17:00:00Z'), 'America/New_York', 12).toISOString(),'2025-02-28T17:00:00.000Z');
  assert.deepEqual(Array.from({length:12},(_,i)=>lifeStage(i+1)), ['infant','infant','young','young','mature','mature','mating','middle','middle','middle','elder','elder']);
  assert.deepEqual(birthPillars(new Date('2024-02-10T04:00:00Z'), 'Asia/Shanghai'), ['甲辰','丙寅','甲辰','庚午']);
});
test('four days of offline meals equal hourly settlement, down to every ledger entry', () => {
  const through = (hours: number) => new Date(+bornAt + hours * HOUR);
  const once = advanceBody(base,through(96));
  assert.equal(once.diedAt,null);
  assert.ok(once.portions < base.portions && once.portions >= 0);
  let body: Parameters<typeof advanceBody>[0] = base;
  const changes: typeof once.changes = [];
  for(let i=1;i<=96;i++) {
    const tick = advanceBody(body,through(i)); changes.push(...tick.changes); body = {...body,...tick};
  }
  assert.deepEqual(changes, once.changes);
  assert.equal(body.fullnessUnits,once.fullnessUnits); assert.equal(body.health,once.health);
  assert.equal(advanceBody(body,through(96)).changes.length,0);
  const hungry = advanceBody({...base, portions:0, fullnessUnits:125},through(500));
  assert.equal(hungry.deathReason,'hunger'); assert.equal(+hungry.diedAt!,+through(1));
  assert.deepEqual(advanceBody({...base,...hungry},through(600)).changes,[]);
});
test('a full year of adequate food and regular care ends exactly once at the original anniversary', () => {
  let body: Parameters<typeof advanceBody>[0] = {...base, portions: 900};
  for (let day=1; day<366; day++) {
    const result = advanceBody(body,new Date(+bornAt + day * 24 * HOUR));
    assert.equal(result.diedAt,null); body = { ...body,...result,health: Math.min(100,result.health+30) };
  }
  const ended = advanceBody(body, new Date(+base.anniversaryAt + HOUR));
  assert.equal(ended.deathReason,'old_age'); assert.equal(+ended.diedAt!,+base.anniversaryAt);
});
test('public world sources reject stale, future and unrelated URLs while retaining real source and time', () => {
  const now = new Date('2026-11-26T08:00:00Z');
  const xml = '<rss><channel><item><title>Artemis mission launch</title><link>https://www.nasa.gov/news-release/artemis</link><pubDate>Thu, 26 Nov 2026 05:00:00 GMT</pubDate></item></channel></rss>';
  const [story] = parseBulletins('NASA',Buffer.from(xml),now);
  assert.equal(story?.source,'NASA'); assert.equal(story?.topic,'space');
  assert.equal(parseBulletins('NASA',Buffer.from(xml.replace('www.nasa.gov','nasa.gov.example')),now).length,0);
  assert.equal(parseBulletins('NASA',Buffer.from(xml),new Date('2027-01-01')).length,0);
  assert.equal(parseBulletins('NASA',Buffer.from(xml),bornAt).length,0);
  const quake = { properties: { type:'earthquake', title:'M 6', time:+now, url:'https://earthquake.usgs.gov/earthquakes/eventpage/a' },geometry:{coordinates:[120,30,10]} };
  assert.equal(parseBulletins('USGS',Buffer.from(JSON.stringify({features:[quake]})),now)[0]?.latitude,30);
});
test('editorial news must be major, fresh, attributed, and tagged for matching', () => {
  const now = new Date('2026-11-26T08:00:00Z');
  const base = {title:'候鸟迁徙季',source:'测试自然中心',topic:'wildlife',importance:'major',url:'https://example.org/wildlife',occurredAt:now.toISOString()};
  const entries = parseBulletins('editorial',Buffer.from(JSON.stringify([base,{...base,importance:'routine'},{...base,topic:'unknown'},{...base,source:''}])),now);
  assert.deepEqual(entries.map(x => [x.source,x.title,x.topic]),[['测试自然中心','候鸟迁徙季','wildlife']]);
});
test('birth pillars cross the local spring term and midnight with the recorded birth zone', () => {
  assert.deepEqual(birthPillars(new Date('2024-02-04T03:00:00Z'),'Asia/Shanghai').slice(0,2),['癸卯','乙丑']);
  assert.deepEqual(birthPillars(new Date('2024-02-04T11:00:00Z'),'Asia/Shanghai').slice(0,2),['甲辰','丙寅']);
  const instant = new Date('2024-02-10T17:00:00Z');
  assert.notEqual(birthPillars(instant,'Asia/Shanghai')[2],birthPillars(instant,'America/New_York')[2]);
});
