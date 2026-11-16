import type { EnvironmentRequest, EnvironmentView, WeatherCode } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { EnvironmentPreference, CityWeather } from '@prisma/client';
import { GameService, type Identity } from './service';
import { databaseNow } from './database';
import { ApiError } from './errors';
import { object } from './security';
import { boundedBody } from './seedream';
import { createHash } from 'node:crypto';

export function timezone(value: unknown): string {
  if (typeof value !== 'string' || value.length > 80) throw new ApiError(400, 'INVALID_INPUT', 'Invalid timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); } catch { throw new ApiError(400, 'INVALID_INPUT', 'Invalid timezone'); }
  return value;
}
export function localTime(now: number, zone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(p => [p.type, p.value]));
  return { localDate: `${parts.year}-${parts.month}-${parts.day}`, localTime: `${parts.hour}:${parts.minute}:${parts.second}`, hour: Number(parts.hour) };
}
export function environmentRequest(input: unknown): EnvironmentRequest {
  const body = object(input, ['expectedRevision', 'timezone'], ['city']);
  if (!Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 0) throw new ApiError(400, 'INVALID_INPUT', 'Invalid environment revision');
  timezone(body.timezone);
  if (body.city !== undefined) {
    const city = object(body.city, ['name', 'countryCode', 'latitude', 'longitude']);
    if (typeof city.name !== 'string' || !city.name.trim() || city.name.length > 100 || typeof city.countryCode !== 'string' || !/^[A-Z]{2}$/.test(city.countryCode) ||
      typeof city.latitude !== 'number' || !Number.isFinite(city.latitude) || Math.abs(city.latitude) > 90 || typeof city.longitude !== 'number' || !Number.isFinite(city.longitude) || Math.abs(city.longitude) > 180) throw new ApiError(400, 'INVALID_INPUT', 'Invalid city');
  }
  return body as unknown as EnvironmentRequest;
}
export function weatherCode(code: unknown): WeatherCode {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly_cloudy';
  if (code === 3) return 'overcast';
  if ([45, 48].includes(Number(code))) return 'fog';
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(Number(code))) return 'rain';
  if ([71, 73, 75, 77, 85, 86].includes(Number(code))) return 'snow';
  if ([95, 96, 99].includes(Number(code))) return 'thunderstorm';
  return 'unknown';
}
export interface WeatherData { code: WeatherCode; temperatureC: number; asOf: number; sunrise: number | null; sunset: number | null }
export function environmentView(pref: EnvironmentPreference | null, cache: CityWeather | null, now: number, status?: EnvironmentView['weatherStatus']): EnvironmentView {
  const zone = pref?.timezone ?? 'UTC', local = localTime(now, zone);
  const data = cache?.payload as unknown as WeatherData | undefined;
  const age = data ? now - data.asOf : Infinity;
  const usable = pref?.consent === 'granted' && data && age >= -300000 && age <= 7200000;
  const code = usable ? data.code : 'unknown';
  const sunValid = !!(usable && data.sunrise && data.sunset && localTime(data.sunrise, zone).localDate === local.localDate);
  const phase = sunValid ? now >= data!.sunrise! && now < data!.sunset! ? 'day' : 'night' : local.hour >= 6 && local.hour < 18 ? 'day' : 'night';
  const visual = ['clear', 'partly_cloudy', 'overcast', 'rain', 'snow'].includes(code) ? `${code === 'partly_cloudy' || code === 'overcast' ? 'cloudy' : code}-${phase}` : null;
  return { revision: pref?.revision ?? 0, consentRevision: pref?.consentRevision ?? 0, serverNow: new Date(now).toISOString(), timezone: zone, localDate: local.localDate, localTime: local.localTime,
    daylightPhase: phase, daylightSource: sunValid ? 'sunrise_sunset' : 'local_time', cityId: pref?.consent === 'granted' ? pref.cityId : null, cityLabel: pref?.consent === 'granted' ? pref.cityLabel : null,
    consent: (pref?.consent ?? 'unset') as EnvironmentView['consent'], weatherCode: code, temperatureC: usable ? data.temperatureC : null, asOf: usable ? new Date(data.asOf).toISOString() : null,
    fetchedAt: usable ? cache!.fetchedAt.toISOString() : null, freshness: usable ? age > 1800000 ? 'stale' : 'fresh' : 'unknown', weatherSource: usable ? 'open_meteo_model' : 'unknown', weatherVisualKey: visual,
    weatherStatus: pref?.consent !== 'granted' || !pref.cityId ? 'not_authorized' : status ?? (usable ? 'ready' : 'unavailable') };
}
export class EnvironmentService {
  private pending = new Map<string, Promise<CityWeather | null>>();
  private retry = new Map<string, { failures: number; nextAt: number }>();
  constructor(private game: GameService, private enabled = false, private transport: typeof fetch = fetch) {}
  private view(pref: EnvironmentPreference | null, cache: CityWeather | null, now: number) {
    return environmentView(pref, cache, now, !this.enabled ? 'disabled' : pref?.cityId && this.retry.has(pref.cityId) ? 'unavailable' : undefined);
  }
  private async get(url: URL) {
    const response = await this.transport(url, { redirect: 'error', signal: AbortSignal.timeout(7000) });
    if (!response.ok) { await response.body?.cancel(); throw new Error('WEATHER_UNAVAILABLE'); }
    return JSON.parse((await boundedBody(response, 256 * 1024)).toString());
  }
  async update(identity: Identity, key: string, input: EnvironmentRequest) {
    return this.game.mutate(identity, key, 'environment.update', input, async tx => {
      const previous = await tx.environmentPreference.findUnique({ where: { accountId: identity.accountId } });
      if ((previous?.revision ?? 0) !== input.expectedRevision) throw new ApiError(409, 'REVISION_CONFLICT', 'Refresh the environment first');
      let city: { cityId: string; cityLabel: string; latitude: number; longitude: number } | undefined;
      if (input.city) {
        // Persist only a city-scale grid; saving consent must not depend on the weather provider.
        const latitude = Math.round(input.city.latitude * 10) || 0, longitude = Math.round(input.city.longitude * 10) || 0;
        const grid = createHash('sha256').update(`${input.city.countryCode}|${latitude}|${longitude}`).digest('hex');
        city = { cityId: `grid-v1:${grid}`, cityLabel: input.city.name.trim(), latitude: latitude / 10, longitude: longitude / 10 };
      }
      const data = { timezone: input.timezone, revision: (previous?.revision ?? 0) + 1, updatedAt: await databaseNow(tx), ...(city ? { ...city, consent: 'granted', consentRevision: (previous?.consentRevision ?? 0) + 1 } : {}) };
      const pref = await tx.environmentPreference.upsert({ where: { accountId: identity.accountId }, create: { accountId: identity.accountId, ...data }, update: data });
      return { status: 200, body: this.view(pref, null, (await databaseNow(tx)).getTime()) };
    });
  }
  async revoke(identity: Identity, key: string) {
    return this.game.mutate(identity, key, 'environment.revoke', {}, async tx => {
      const data = { consent: 'revoked', cityId: null, cityLabel: null, latitude: null, longitude: null, updatedAt: await databaseNow(tx) };
      const pref = await tx.environmentPreference.upsert({ where: { accountId: identity.accountId }, create: { accountId: identity.accountId, ...data, revision: 1, consentRevision: 1 }, update: { ...data, revision: { increment: 1 }, consentRevision: { increment: 1 } } });
      return { status: 200, body: this.view(pref, null, (await databaseNow(tx)).getTime()) };
    });
  }
  async snapshot(accountId: string) {
    const pref = await this.game.db.environmentPreference.findUnique({ where: { accountId } });
    let cache = pref?.consent === 'granted' && pref.cityId ? await this.game.db.cityWeather.findUnique({ where: { cityId: pref.cityId } }) : null;
    const now = (await databaseNow(this.game.db)).getTime();
    if (this.enabled && pref?.consent === 'granted' && pref.cityId && pref.latitude !== null && pref.longitude !== null && (!cache || now - cache.fetchedAt.getTime() >= 300000) && now >= (this.retry.get(pref.cityId)?.nextAt ?? 0)) {
      let pending = this.pending.get(pref.cityId);
      if (!pending) {
        const cityId = pref.cityId;
        pending = this.refresh(pref).then(value => { this.retry.delete(cityId); return value; }).catch(async () => {
          const failures = Math.min(4, (this.retry.get(cityId)?.failures ?? 0) + 1);
          this.retry.set(cityId, { failures, nextAt: (await databaseNow(this.game.db)).getTime() + [30000, 60000, 120000, 300000][failures - 1]! });
          return cache;
        }).finally(() => this.pending.delete(cityId));
        this.pending.set(pref.cityId, pending);
      }
      cache = await pending;
    }
    // Revocation or a second device changing city during a request always wins.
    const current = await this.game.db.environmentPreference.findUnique({ where: { accountId } });
    if (current?.revision !== pref?.revision) return this.view(current, null, (await databaseNow(this.game.db)).getTime());
    return this.view(current, cache, (await databaseNow(this.game.db)).getTime());
  }
  private async refresh(pref: EnvironmentPreference): Promise<CityWeather> {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({ latitude: String(pref.latitude), longitude: String(pref.longitude), current: 'temperature_2m,weather_code', daily: 'sunrise,sunset', timezone: 'UTC', timeformat: 'unixtime', forecast_days: '2' }).toString();
    const raw = await this.get(url), current = raw.current;
    if (!current || !Number.isFinite(current.time) || !Number.isFinite(current.temperature_2m) || Math.abs(current.temperature_2m) > 100) throw new Error('WEATHER_INVALID');
    const now = await databaseNow(this.game.db), day = localTime(now.getTime(), pref.timezone).localDate;
    const index = Array.isArray(raw.daily?.sunrise) ? raw.daily.sunrise.findIndex((v: number) => Number.isFinite(v) && localTime(v * 1000, pref.timezone).localDate === day) : -1;
    const payload: WeatherData = { code: weatherCode(current.weather_code), temperatureC: current.temperature_2m, asOf: current.time * 1000, sunrise: index >= 0 ? raw.daily.sunrise[index] * 1000 : null, sunset: index >= 0 ? raw.daily.sunset[index] * 1000 : null };
    return this.game.db.cityWeather.upsert({ where: { cityId: pref.cityId! }, create: { cityId: pref.cityId!, payload: payload as any, fetchedAt: now }, update: { payload: payload as any, fetchedAt: now } });
  }
}
