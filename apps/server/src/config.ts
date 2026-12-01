import { resolve } from 'node:path';
import { CHARACTER_REFERENCE } from './paths';
export interface Config {
  lifetimeRollout?: { birthPercent: number; legacyPercent: number; generateArt: boolean };
  cos?: { bucket: string; region: string; secretId: string; secretKey: string };
  databaseUrl: string;
  port: number;
  host: string;
  origins: string[];
  mode: 'development' | 'test' | 'production';
  jev?: { baseUrl: string; apiKey: string; model: string; dailyCalls: number };
  eventAuthor?: { baseUrl: string; apiKey: string; model: string };
  chat?: { baseUrl: string; apiKey: string; model: string; dailyTurns: number };
  memory?: { databaseUrl: string; apiKey: string };
  speech?: { apiKey: string; baseUrl: string; model: string };
  mediaRoot?: string;
  teamoArt?: { baseUrl: string; apiKey: string };
  petArt?: { dailyBudgetFen: number; unitReserveFen: number };
  companion?: { weather: boolean; generationDailyBudgetFen: number };
  images?: { apiKey: string; baseUrl: string; model: string; size: '2K'; unitPriceFen: number; dailyBudgetFen: number; referencePath: string };
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mode = env.NODE_ENV;
  if (!['development', 'test', 'production'].includes(mode ?? '')) throw new Error('NODE_ENV must be development, test or production');
  let url: URL;
  try { url = new URL(env.DATABASE_URL ?? ''); } catch { throw new Error('DATABASE_URL is required'); }
  if (url.protocol !== 'mysql:' || !url.hostname || url.pathname === '/') throw new Error('Invalid DATABASE_URL');
  const port = Number(env.PORT ?? 3100);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port === 0 && mode !== 'test')) throw new Error('Invalid PORT');
  const host = env.HOST ?? '127.0.0.1';
  if (!['127.0.0.1', '::1'].includes(host)) throw new Error('This development service must listen on loopback');
  const origins = (env.CLIENT_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!origins.length) throw new Error('CLIENT_ORIGIN is required');
  for (const origin of origins) {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { throw new Error('Invalid CLIENT_ORIGIN'); }
    if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid CLIENT_ORIGIN');
    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) throw new Error('Non-loopback origins require HTTPS');
  }
  let jev: Config['jev'];
  if (env.TOKEN_HUB_API_KEY) {
    const baseUrl = env.TOKEN_HUB_API_BASE_URL ?? 'https://us-api.tokenhub.com/v1';
    let endpoint: URL;
    try { endpoint = new URL(baseUrl); } catch { throw new Error('Invalid TOKEN_HUB_API_BASE_URL'); }
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/v1') throw new Error('TOKEN_HUB_API_BASE_URL must be an HTTPS /v1 endpoint');
    const model = env.PET_LIFE_MODEL ?? 'jev-1.14';
    if (!/^jev-[a-z0-9.-]+$/.test(model)) throw new Error('PET_LIFE_MODEL must name a Jev decision model');
    const dailyCalls = Number(env.PET_LIFE_DAILY_CALLS ?? 240);
    if (!Number.isInteger(dailyCalls) || dailyCalls < 1 || dailyCalls > 2000) throw new Error('PET_LIFE_DAILY_CALLS must be 1–2000');
    jev = { baseUrl, apiKey: env.TOKEN_HUB_API_KEY, model, dailyCalls };
  } else if (env.TOKEN_HUB_API_BASE_URL || env.PET_LIFE_MODEL || env.PET_LIFE_DAILY_CALLS) throw new Error('TOKEN_HUB_API_KEY is required for configured Jev decisions');
  let chat: Config['chat'];
  if (env.PET_CHAT_ENABLED === 'true') {
    if (!jev) throw new Error('TOKEN_HUB_API_KEY is required for pet chat');
    const model = env.PET_CHAT_MODEL ?? 'claude-haiku-5.5';
    if (!/^claude-haiku-[a-z0-9.-]+$/.test(model)) throw new Error('PET_CHAT_MODEL must name a Haiku model');
    const dailyTurns = Number(env.PET_CHAT_DAILY_TURNS ?? 100);
    if (!Number.isInteger(dailyTurns) || dailyTurns < 1 || dailyTurns > 10000) throw new Error('Invalid PET_CHAT_DAILY_TURNS');
    chat = { apiKey: jev.apiKey, baseUrl: jev.baseUrl, model, dailyTurns };
  } else if (env.PET_CHAT_ENABLED && env.PET_CHAT_ENABLED !== 'false') throw new Error('PET_CHAT_ENABLED must be true or false');
  if (env.PET_EVENTS_ENABLED !== undefined && !['true', 'false'].includes(env.PET_EVENTS_ENABLED)) throw new Error('Invalid PET_EVENTS_ENABLED');
  const enableEvents = env.PET_EVENTS_ENABLED === 'true' || (env.PET_EVENTS_ENABLED === undefined && !!jev);
  if (enableEvents && !jev) throw new Error('TOKEN_HUB_API_KEY is required for life events');
  const eventModel = env.PET_EVENT_MODEL ?? chat?.model ?? 'claude-haiku-5.5';
  if (enableEvents && !/^claude-haiku-[a-z0-9.-]+$/.test(eventModel)) throw new Error('PET_EVENT_MODEL must name a supported TokenHub text model');
  const eventAuthor = enableEvents && jev ? { baseUrl: jev.baseUrl, apiKey: jev.apiKey, model: eventModel } : undefined;
  let memory: Config['memory'];
  if (env.MEM0_DATABASE_URL) {
    if (!chat) throw new Error('Pet chat must be enabled for mem0');
    const db = new URL(env.MEM0_DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname || db.pathname === '/') throw new Error('Invalid MEM0_DATABASE_URL');
    const apiKey = env.HUOSHAN_API_KEY || env.ARK_API_KEY;
    if (!apiKey) throw new Error('HUOSHAN_API_KEY or ARK_API_KEY is required for mem0 embeddings');
    memory = { databaseUrl: db.toString(), apiKey };
  }
  let speech: Config['speech'];
  if (env.ASR_API_KEY) {
    const base = new URL(env.ASR_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !base.pathname.endsWith('/v1')) throw new Error('Invalid ASR_BASE_URL');
    const model = env.ASR_MODEL ?? 'qwen3-asr-flash';
    if (!/^qwen[\w.-]+asr[\w.-]*$/.test(model)) throw new Error('Invalid ASR_MODEL');
    speech = { apiKey: env.ASR_API_KEY, baseUrl: base.toString().replace(/\/$/, ''), model };
  }
  function percent(key: string, fallback: number) {
    const value = env[key] === undefined ? fallback : Number(env[key]);
    if (!Number.isInteger(value) || value < 0 || value > 100 || env[key] === '') throw new Error('Invalid ' + key);
    return value;
  }
  if (env.PET_ART_GENERATION_ENABLED !== undefined && !['true','false'].includes(env.PET_ART_GENERATION_ENABLED)) throw new Error('Invalid PET_ART_GENERATION_ENABLED');
  if (env.PET_EDITORIAL_FEED_URL) {
    const editorial = new URL(env.PET_EDITORIAL_FEED_URL);
    if (editorial.protocol !== 'https:' || editorial.username || editorial.password || editorial.hash) throw new Error('Invalid PET_EDITORIAL_FEED_URL');
  }
  const lifetimeRollout = { birthPercent: percent('PET_BIRTH_ROLLOUT_PERCENT',100),
    legacyPercent: percent('PET_LEGACY_LIFETIME_PERCENT', mode === 'production' ? 0 : 100),
    generateArt: env.PET_ART_GENERATION_ENABLED !== 'false' };
  if (env.PET_NEWS_ENABLED !== undefined && !['true','false'].includes(env.PET_NEWS_ENABLED)) throw new Error('Invalid PET_NEWS_ENABLED');
  let teamoArt: Config['teamoArt'];
  if (env.TEAMOROUTER_API_KEY) {
    const baseUrl = env.TEAMOROUTER_BASE_URL?.replace(/\/+$/, '');
    if (baseUrl !== 'https://api.teamorouter.com/v1') throw new Error('Invalid TEAMOROUTER_BASE_URL');
    teamoArt = { baseUrl, apiKey: env.TEAMOROUTER_API_KEY };
  }
  let petArt: Config['petArt'];
  if (env.PET_ART_DAILY_BUDGET_FEN !== undefined || env.PET_ART_UNIT_RESERVE_FEN !== undefined) {
    const dailyBudgetFen = Number(env.PET_ART_DAILY_BUDGET_FEN);
    const unitReserveFen = Number(env.PET_ART_UNIT_RESERVE_FEN);
    if (!Number.isSafeInteger(dailyBudgetFen) || dailyBudgetFen < 0 || !Number.isSafeInteger(unitReserveFen) || unitReserveFen < 1
      || dailyBudgetFen > 2147483647 || unitReserveFen > 100000) throw new Error('Configure the pet art budget and per-call reservation in fen');
    petArt = { dailyBudgetFen, unitReserveFen };
  }
  let images: Config['images'];
  if (env.SEEDREAM_API_KEY) {
    const base = new URL(env.SEEDREAM_BASE_URL ?? 'https://ark.cn-beijing.volces.com/api/v3');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !base.pathname.endsWith('/api/v3')) throw new Error('Invalid SEEDREAM_BASE_URL');
    const model = env.SEEDREAM_MODEL ?? 'doubao-seedream-5-0-flash-260915';
    if (model !== 'doubao-seedream-5-0-flash-260915' && !(mode === 'test' && model === 'doubao-seedream-test')) throw new Error('Unsupported SEEDREAM_MODEL; verify the adapter and price before changing models');
    const unitPriceFen = Number(env.SEEDREAM_UNIT_PRICE_FEN), dailyBudgetFen = Number(env.IMAGE_DAILY_BUDGET_FEN ?? 1000);
    if (!Number.isSafeInteger(unitPriceFen) || unitPriceFen < 1 || unitPriceFen > 10000) throw new Error('Configure a verified SEEDREAM_UNIT_PRICE_FEN');
    if (model === 'doubao-seedream-5-0-flash-260915' && unitPriceFen < 12) throw new Error('SEEDREAM_UNIT_PRICE_FEN is below the verified 2K price');
    if (!Number.isSafeInteger(dailyBudgetFen) || dailyBudgetFen < 1 || dailyBudgetFen > 100000) throw new Error('Invalid IMAGE_DAILY_BUDGET_FEN');
    images = { apiKey: env.SEEDREAM_API_KEY, baseUrl: base.toString().replace(/\/$/, ''), model, size: '2K', unitPriceFen, dailyBudgetFen, referencePath: resolve(env.PET_IMAGE_REFERENCE_PATH ?? CHARACTER_REFERENCE) };
  }
  const generationDailyBudgetFen = Number(env.PET_CONTENT_DAILY_BUDGET_FEN ?? 0);
  if (!Number.isSafeInteger(generationDailyBudgetFen) || generationDailyBudgetFen < 0 || generationDailyBudgetFen > 100000) throw new Error('Invalid PET_CONTENT_DAILY_BUDGET_FEN');
  if (env.PET_WEATHER_ENABLED && !['true', 'false'].includes(env.PET_WEATHER_ENABLED)) throw new Error('Invalid PET_WEATHER_ENABLED');
  const cos = env.COS_BUCKET && env.COS_REGION && env.COS_SECRET_ID && env.COS_SECRET_KEY
    ? { bucket: env.COS_BUCKET, region: env.COS_REGION, secretId: env.COS_SECRET_ID, secretKey: env.COS_SECRET_KEY } : undefined;
  if (!cos && (mode !== 'test' || env.COS_BUCKET || env.COS_REGION || env.COS_SECRET_ID || env.COS_SECRET_KEY)) throw new Error('Complete COS configuration required');
  return { cos, teamoArt, lifetimeRollout, ...(petArt ? { petArt } : {}), companion: { weather: env.PET_WEATHER_ENABLED === 'true', generationDailyBudgetFen }, databaseUrl: url.toString(), port, host, origins, mode: mode as Config['mode'], mediaRoot: resolve(env.PET_MEDIA_DIR ?? '.data/pet-images'), ...(eventAuthor ? { eventAuthor } : {}), ...(images ? { images } : {}), ...(jev ? { jev } : {}), ...(chat ? { chat } : {}), ...(memory ? { memory } : {}), ...(speech ? { speech } : {}) };
}
