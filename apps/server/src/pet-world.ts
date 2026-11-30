import { XMLParser } from 'fast-xml-parser';
import { createHash } from 'node:crypto';
import type { EnvironmentView } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import { type Database, type Transaction, databaseNow } from './database';
import { boundedBody } from './seedream';
import { lifeStage } from './lifetime-rules';

const DAY = 86_400_000;
const feeds = {
  NASA: 'https://www.nasa.gov/news-release/feed/',
  USGS: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.geojson',
} as const;
type PublicSource = keyof typeof feeds;
type Source = PublicSource | 'editorial';
interface Bulletin { id: string; source: string; title: string; url: string; topic: string; occurredAt: Date; latitude: number | null; longitude: number | null }

function bulletin(source: Source, title: unknown, url: unknown, time: unknown, now: Date, latitude: number | null, longitude: number | null): Bulletin | null {
  if (typeof title !== 'string' || typeof url !== 'string' || !title.trim() || !/^https:\/\//.test(url)) return null;
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  const domain = source === 'NASA' ? 'nasa.gov' : source === 'USGS' ? 'usgs.gov' : null;
  if (!host || (domain && host !== domain && !host.endsWith('.' + domain))) return null;
  const target = new URL(url);
  if (target.username || target.password) return null;
  const occurredAt = new Date(typeof time === 'number' ? time : String(time));
  if (!Number.isFinite(+occurredAt) || +occurredAt < +now - 7 * DAY || +occurredAt > +now) return null;
  const id = createHash('sha256').update(url).digest('hex');
  return { id, source, title: title.trim().slice(0,320), url, occurredAt, topic: source === 'NASA' ? 'space' : 'earthquake', latitude, longitude };
}

export function parseBulletins(source: Source, bytes: Buffer, now: Date): Bulletin[] {
  const items: Bulletin[] = [];
  if (source === 'editorial') {
    const payload: unknown = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(payload)) throw new Error('Invalid editorial feed');
    for (const article of payload.slice(0,100)) {
      if (!article || article.importance !== 'major' || typeof article.source !== 'string' || !article.source.trim()
        || typeof article.topic !== 'string' || !Object.hasOwn(topicInterests, article.topic)) continue;
      const loc = article.location;
      if (loc && (!Number.isFinite(loc.latitude) || Math.abs(loc.latitude)>90 || !Number.isFinite(loc.longitude) || Math.abs(loc.longitude)>180)) continue;
      const b = bulletin(source,article.title,article.url,article.occurredAt,now,loc?.latitude ?? null,loc?.longitude ?? null);
      if (b) items.push({...b, source: article.source.slice(0,80), topic: article.topic});
    }
  } else if (source === 'USGS') {
    const parsed: unknown = JSON.parse(bytes.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || !('features' in parsed) || !Array.isArray(parsed.features)) throw new Error('Invalid significant-earthquake feed');
    for (const feature of parsed.features.slice(0,100)) {
      const [lon, lat] = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || feature?.properties?.type !== 'earthquake') continue;
      const b = bulletin(source, feature.properties.title, feature.properties.url, feature.properties.time, now, lat, lon);
      if (b) items.push(b);
    }
  } else {
    const parser = new XMLParser({ processEntities: false, ignoreAttributes: true, isArray: tag => tag === 'item' });
    const entries = parser.parse(bytes.toString('utf8'))?.rss?.channel?.item;
    if (!Array.isArray(entries)) throw new Error('Invalid NASA news feed');
    for (const item of entries.slice(0,100)) {
      const headline = String(item.title);
      const milestone = /launch|lands? on|landing|discover|first[- ]ever|first images|return(?:s|ed)? (?:to earth|from space)|liftoff|splashdown/i;
      const routine = /media advisory|media accreditation|sets coverage|invites media|news conference|broadcast schedule/i;
      if (!milestone.test(headline) || routine.test(headline)) continue;
      const b = bulletin(source, item.title, item.link, item.pubDate, now, null, null);
      if (b) items.push(b);
    }
  }
  return items;
}

/** Only public feeds are fetched. Pets' interests, chats and positions stay inside the matching transaction. */
export class WorldNewsWorker {
  private nextPoll = 0;
  constructor(private db: Database, private request = fetch) {}
  async tick() {
    const now = await databaseNow(this.db);
    if (+now < this.nextPoll) return;
    this.nextPoll = +now + 30 * 60_000;
    const targets: Array<[Source,string]> = Object.entries(feeds) as Array<[PublicSource,string]>;
    if (process.env.PET_EDITORIAL_FEED_URL) targets.push(['editorial',process.env.PET_EDITORIAL_FEED_URL]);
    await Promise.all(targets.map(async ([source,url]) => {
      try {
        const res = await this.request(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
        if (!res.ok) throw new Error('Feed unavailable');
        const entries = parseBulletins(source, await boundedBody(res, 1_500_000), now);
        await this.db.$transaction(entries.map(entry => this.db.worldBulletin.upsert({ where: { id: entry.id }, create: entry, update: entry })));
      } catch { console.warn(JSON.stringify({ event: 'public_news_unavailable', source })); }
    }));
    await this.db.worldBulletin.deleteMany({ where: { occurredAt: { lt: new Date(+now - 7 * DAY) } } });
  }
}

function nearby(lat: number, lon: number, otherLat: number, otherLon: number) {
  const radians = Math.PI / 180;
  const a = Math.sin((lat-otherLat)*radians/2)**2 + Math.cos(lat*radians)*Math.cos(otherLat*radians)*Math.sin((lon-otherLon)*radians/2)**2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1,a))) <= 300;
}

const topicInterests: Record<string,RegExp> = {
  space: /航天|天文|火箭|宇航|太空|astronomy|rocket|spaceflight/i, weather: /气象|观云|观雨|meteorology/i,
  wildlife: /野生动物|候鸟|观鸟|birdwatch|wildlife/i, sports: /体育|足球|马拉松|球赛|sports|football|marathon/i,
  science: /科学|科研|物理|science|physics/i, culture: /文化|艺术|美术馆|博物馆|museum|culture/i,
  earthquake: /地质|地震学|geology|seismology/i,
};
const topicLabels: Record<string,string> = {
  space: '航天', weather: '气象', wildlife: '野生动物', sports: '体育',
  science: '科学', culture: '艺术和文化', earthquake: '地质',
};

export async function petWorldContext(tx: Transaction, petId: string, env: EnvironmentView, now: number) {
  const pet = await tx.pet.findUniqueOrThrow({ where: { id: petId }, select: { player: { select: { accountId: true } } } });
  const accountId = pet.player.accountId;
  const [life, pref, interests, recent] = await Promise.all([
    tx.petLifetime.findUnique({ where: { petId } }),
    env.consent === 'granted' ? tx.environmentPreference.findUnique({ where: { accountId } }) : null,
    tx.memoryEntry.findMany({ where: { accountId, status: 'active', kind: 'preference', OR: [{ scope: 'user' },{ petId }] }, orderBy: { updatedAt: 'desc' }, take: 40, select: { text: true } }),
    process.env.PET_NEWS_ENABLED === 'false' ? [] : tx.worldBulletin.findMany({ where: { occurredAt: { gte: new Date(now - 7*DAY), lte: new Date(now) } }, orderBy: { occurredAt: 'desc' }, take: 100 }),
  ]);
  const interested = new Set(Object.entries(topicInterests).filter(([, words]) => interests.some(m =>
    words.test(m.text) && !/不喜欢|没兴趣|討厭|讨厌|dislike|not interested/i.test(m.text)
  )).map(([topic]) => topic));
  const news = [];
  for (const b of recent) {
    const local = pref?.consent === 'granted' && pref.latitude != null && pref.longitude != null && b.latitude != null && b.longitude != null && nearby(pref.latitude,pref.longitude,b.latitude,b.longitude);
    if (local || interested.has(b.topic)) news.push({ id: b.id, title: b.title, url: b.url, source: b.source, occurredAt: b.occurredAt.toISOString(), relevance: local ? '这件事发生在你们所在城市附近。' : '你曾和它聊起对' + topicLabels[b.topic] + '的兴趣。' });
    if (news.length === 3) break;
  }
  return { news, life: life ? { month: life.month, stage: lifeStage(life.month), birthPillars: life.birthPillars, health: life.health, fullness: life.fullnessUnits/100, food: life.portions } : null };
}
