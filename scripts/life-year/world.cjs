const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CITY = {name: '上海', countryCode: 'CN', latitude: 31.2, longitude: 121.5};
const TIMEZONE = 'Asia/Shanghai';

function replayWorld({weatherPath, newsPath, anchor, maximumLifeMs, now, parseBulletins, record}) {
  const weather = JSON.parse(readFileSync(weatherPath, 'utf8'));
  const hourly = weather.hourly;
  const daily = weather.daily;
  const features = JSON.parse(readFileSync(newsPath, 'utf8')).features;
  const firstHour = hourly.time[0] * 1000;
  // Keep local time of day aligned while choosing a complete, already archived interval.
  const sourceAnchor = firstHour + ((anchor - firstHour) % DAY + DAY) % DAY;
  const offset = anchor - sourceAnchor;
  const lastRequiredHour = Math.floor((sourceAnchor + maximumLifeMs + HOUR - firstHour) / HOUR);
  assert.ok(lastRequiredHour < hourly.time.length, 'Weather archive does not cover the full simulation and birth preparation');
  for (let i = 0; i <= lastRequiredHour; i++) {
    const day = Math.floor(i / 24);
    assert.equal(hourly.time[i] * 1000, firstHour + i * HOUR, 'Weather archive has a missing hour');
    assert.ok([hourly.weather_code[i], hourly.temperature_2m[i], daily.sunrise[day], daily.sunset[day]].every(Number.isFinite),
      'Weather archive has missing observations');
  }
  const timeline = features.filter(event => Number.isFinite(event.properties?.time))
    .map(event => ({event, at: event.properties.time + offset}))
    .sort((a, b) => a.at - b.at);
  let newsIndex = timeline.findIndex(item => item.at >= anchor - 7 * DAY);
  if (newsIndex < 0) newsIndex = timeline.length;
  let lastHour;

  async function forecast(input) {
    const url = new URL(input);
    assert.equal(url.hostname, 'api.open-meteo.com');
    assert.equal(url.pathname, '/v1/forecast');
    assert.equal(Number(url.searchParams.get('latitude')), CITY.latitude);
    assert.equal(Number(url.searchParams.get('longitude')), CITY.longitude);
    const at = now();
    const index = Math.floor((at - offset - firstHour) / HOUR);
    assert.ok(index >= 0 && index < hourly.time.length, 'Simulation clock is outside the weather archive');
    const convert = seconds => (seconds * 1000 + offset) / 1000;
    const day = Math.floor(index / 24);
    const current = {
      time: convert(hourly.time[index]), weather_code: hourly.weather_code[index],
      temperature_2m: hourly.temperature_2m[index],
    };
    if (current.time !== lastHour) {
      lastHour = current.time;
      record('weather_input', {...current, sourceTime: new Date(hourly.time[index] * 1000).toISOString(),
        source: 'Open-Meteo historical weather', coordinates: CITY});
    }
    return Response.json({current, daily: {sunrise: [convert(daily.sunrise[day])], sunset: [convert(daily.sunset[day])]}});
  }

  async function publish(db) {
    const at = now();
    while (newsIndex < timeline.length && timeline[newsIndex].at <= at) {
      const {event, at: occurrence} = timeline[newsIndex++];
      const payload = {...event, properties: {...event.properties, time: occurrence}};
      const items = parseBulletins('USGS', Buffer.from(JSON.stringify({features: [payload]})), new Date(at));
      for (const item of items) {
        await db.worldBulletin.upsert({where: {id: item.id}, create: item, update: item});
        record('world_input', {...item, originalOccurredAt: new Date(event.properties.time),
          magnitude: event.properties.mag, source: 'USGS historical earthquake catalog'});
      }
    }
    await db.worldBulletin.deleteMany({where: {occurredAt: {lt: new Date(at - 7 * DAY)}}});
  }
  return {forecast, publish, archiveOffsetMs: offset, sourceAnchor: new Date(sourceAnchor).toISOString(), archivedEarthquakes: features.length};
}

module.exports = {replayWorld, HOUR, DAY, CITY, TIMEZONE};
