import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSectorKey,
  fetchSectorPOIs,
  fetchLiveWeather,
  fetchParcelElevation,
  reverseGeocodeSector,
} from '../src/api-client.js';

const SECTOR_SURVEY_TTL_MS = 86400000;
const WEATHER_FEED_TTL_MS = 900000;
const GAZETTEER_MIN_SPACING_MS = 1200;

const ATX = { lat: 30.357, lon: -97.972 };
const NOON_UTC = Date.UTC(2026, 6, 4, 13, 30);
const WITCHING_HOUR_UTC = Date.UTC(2026, 6, 5, 2, 15);

// --- offline field-kit doubles -------------------------------------------------

function makeLedgerDoubles() {
  const store = new Map();
  const writes = [];
  return {
    writes,
    ledger: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        writes.push(k);
        store.set(k, String(v));
      },
    },
  };
}

function makeSurveyClock(start = 0) {
  let t = start;
  return {
    nowMs: () => t,
    advance: (ms) => {
      t += ms;
    },
  };
}

function makeRelayLog(rules) {
  const log = [];
  const fetchImpl = async (url, init) => {
    log.push({ url, init });
    for (const rule of rules) {
      if (url.includes(rule.fragment)) return rule.reply(url, init);
    }
    throw new Error(`unmatched relay probe: ${url}`);
  };
  return { fetchImpl, log };
}

function relayAnswer(body, status = 200) {
  return () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

const overpassPayload = {
  elements: [
    { type: 'node', id: 101, lat: 30.3561, lon: -97.9711, tags: { leisure: 'park' } },
    { type: 'way', id: 202, center: { lat: 30.3556, lon: -97.9716 }, tags: { power: 'substation' } },
    { type: 'node', id: 303, lat: 30.3551, lon: -97.9701, tags: { amenity: 'cafe' } },
    { type: 'node', id: 404, lat: 30.3566, lon: -97.9726, tags: { shop: 'hardware' } },
    { type: 'node', id: 505, lat: 30.3552, lon: -97.9702, tags: { amenity: 'restaurant' } },
    { type: 'way', id: 606, tags: { leisure: 'park' } },
  ],
};

// --- sector key quantization ----------------------------------------------------

test('getSectorKey quantizes to the 0.005-degree grid with exact decimals', () => {
  assert.equal(getSectorKey(30.357, -97.972), '30.355_-97.975');
});

test('getSectorKey collapses every coordinate in one sector to one key', () => {
  assert.equal(getSectorKey(30.357, -97.972), getSectorKey(30.3552, -97.9748));
});

test('getSectorKey floors south and west of the origin', () => {
  assert.equal(getSectorKey(-30.357, -97.972), '-30.360_-97.975');
});

test('getSectorKey always renders three decimal places', () => {
  assert.equal(getSectorKey(30.001, -97.0), '30.000_-97.000');
});

// --- sector survey (Overpass) ---------------------------------------------------

test('fetchSectorPOIs dispatches a four-tag Overpass survey within 600m', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 1);
  assert.equal(log[0].url, 'https://overpass-api.de/api/interpreter');
  const surveyQuery = decodeURIComponent(String(log[0].init.body).replace(/^data=/, ''));
  assert.match(surveyQuery, /"leisure"="park"/);
  assert.match(surveyQuery, /"power"="substation"/);
  assert.match(surveyQuery, /"amenity"="cafe"/);
  assert.match(surveyQuery, /"shop"="hardware"/);
  assert.match(surveyQuery, /around:600,30\.357,-97\.972/);
  assert.match(surveyQuery, /out center/);
});

test('fetchSectorPOIs maps surveyed features to deterministic Resource Nodes', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(nodes.length, 4);
  assert.deepEqual(
    nodes.map((n) => n.resource),
    ['biomass', 'high_voltage_salvage', 'community_credit', 'solar_copper']
  );
  assert.deepEqual(nodes.map((n) => n.type), ['park', 'substation', 'cafe', 'hardware']);
  assert.deepEqual(Object.keys(nodes[0]).sort(), ['amount', 'id', 'lat', 'lon', 'resource', 'type']);
  // center-based geometry from way/relation records must resolve
  assert.equal(nodes[1].lat, 30.3556);
  assert.equal(nodes[1].lon, -97.9716);
  // features without usable geometry are dropped from the census
  assert.ok(!nodes.some((n) => String(n.id).includes('606')));
});

test('fetchSectorPOIs resource-node stocks are deterministic per feature', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: relayAnswer(overpassPayload) },
  ]);
  const first = await fetchSectorPOIs(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => 0,
  });
  const second = await fetchSectorPOIs(30.382, -97.901, {
    fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => 0,
  });
  for (const node of first) {
    assert.ok(Number.isFinite(node.amount) && node.amount > 0);
    assert.equal(second.find((n) => n.id === node.id).amount, node.amount);
  }
});

test('fetchSectorPOIs re-serves a sector survey cached inside the 24h window', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(100000);
  const first = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  clock.advance(1000);
  const second = await fetchSectorPOIs(30.3553, -97.9749, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  assert.equal(log.length, 1);
  assert.deepEqual(second, first);
});

test('fetchSectorPOIs re-surveys once the sector cache ages past 24h', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(100000);
  await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  clock.advance(SECTOR_SURVEY_TTL_MS + 1);
  await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  assert.equal(log.length, 2);
});

test('fetchSectorPOIs fails over to the private-coffee mirror on 429', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: () => ({ ok: false, status: 429, json: async () => ({}) }) },
    { fragment: 'overpass.private.coffee', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 2);
  assert.ok(log[0].url.startsWith('https://overpass-api.de/api/interpreter'));
  assert.ok(log[1].url.startsWith('https://overpass.private.coffee/api/interpreter'));
  assert.equal(nodes.length, 4);
});

test('fetchSectorPOIs fails over to the mirror on a 504 gateway timeout', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: () => ({ ok: false, status: 504, json: async () => ({}) }) },
    { fragment: 'overpass.private.coffee', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 2);
  assert.equal(nodes.length, 4);
});

test('fetchSectorPOIs fails over when the primary relay outright rejects', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: () => { throw new Error('relay refused'); } },
    { fragment: 'overpass.private.coffee', reply: relayAnswer(overpassPayload) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 2);
  assert.equal(nodes.length, 4);
});

test('fetchSectorPOIs with both relays dark reports an empty census and caches nothing', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'overpass-api.de', reply: () => ({ ok: false, status: 500, json: async () => ({}) }) },
    { fragment: 'overpass.private.coffee', reply: () => ({ ok: false, status: 500, json: async () => ({}) }) },
  ]);
  const { ledger, writes } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.deepEqual(nodes, []);
  assert.equal(log.length, 2);
  assert.equal(writes.length, 0);
});

// --- live weather feed -----------------------------------------------------------

const WEATHER_ANSWER = {
  current: {
    temperature_2m: 31.4,
    cloud_cover: 22,
    wind_speed_10m: 8.3,
    shortwave_radiation: 812,
    direct_radiation: 640,
    is_day: 1,
  },
};

const WX_RULES = [{ fragment: 'api.open-meteo.com/v1/forecast', reply: relayAnswer(WEATHER_ANSWER) }];

test('fetchLiveWeather probes open-meteo for the full current-conditions panel', async () => {
  const { fetchImpl, log } = makeRelayLog(WX_RULES);
  const { ledger } = makeLedgerDoubles();
  await fetchLiveWeather(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 1);
  assert.match(log[0].url, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
  assert.match(
    log[0].url,
    /current=temperature_2m,cloud_cover,wind_speed_10m,shortwave_radiation,direct_radiation,is_day/
  );
  assert.match(log[0].url, /30\.357/);
  assert.match(log[0].url, /-97\.972/);
});

test('fetchLiveWeather returns the reported conditions verbatim', async () => {
  const { fetchImpl } = makeRelayLog(WX_RULES);
  const { ledger } = makeLedgerDoubles();
  const wx = await fetchLiveWeather(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.deepEqual(wx, WEATHER_ANSWER.current);
  assert.ok(!('fallback' in wx));
});

test('fetchLiveWeather serves cached conditions for its 0.05-degree cell within 15 minutes', async () => {
  const { fetchImpl, log } = makeRelayLog(WX_RULES);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(0);
  const first = await fetchLiveWeather(30.269, -97.741, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  clock.advance(WEATHER_FEED_TTL_MS - 1);
  // a hectometer southeast still falls in the same 0.05-degree weather cell
  const second = await fetchLiveWeather(30.274, -97.744, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  assert.equal(log.length, 1);
  assert.deepEqual(second, first);
});

test('fetchLiveWeather re-probes once the 15-minute conditions cache lapses', async () => {
  const { fetchImpl, log } = makeRelayLog(WX_RULES);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(0);
  await fetchLiveWeather(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  clock.advance(WEATHER_FEED_TTL_MS + 1);
  await fetchLiveWeather(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  assert.equal(log.length, 2);
});

test('fetchLiveWeather falls back to a diurnal beacon when the relay is dark, without throwing', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: 'api.open-meteo.com', reply: () => { throw new Error('offline'); } },
  ]);
  const { ledger, writes } = makeLedgerDoubles();
  const wx = await fetchLiveWeather(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: ledger,
    nowMs: () => NOON_UTC,
  });
  assert.equal(wx.fallback, true);
  for (const key of [
    'temperature_2m',
    'cloud_cover',
    'wind_speed_10m',
    'shortwave_radiation',
    'direct_radiation',
  ]) {
    assert.ok(Number.isFinite(wx[key]), `${key} must be numeric`);
  }
  assert.equal(wx.is_day, 1);
  assert.ok(wx.shortwave_radiation > 850);
  assert.ok(wx.direct_radiation > 500);
  assert.ok(wx.wind_speed_10m >= 0);
  assert.equal(writes.length, 0, 'a fabricated beacon must never poison the cache');
});

test('diurnal beacon tracks the solar cycle across the day and stays deterministic', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: 'api.open-meteo.com', reply: () => { throw new Error('offline'); } },
  ]);
  const noon = await fetchLiveWeather(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => NOON_UTC,
  });
  const noonAgain = await fetchLiveWeather(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => NOON_UTC,
  });
  const midnight = await fetchLiveWeather(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => WITCHING_HOUR_UTC,
  });
  assert.deepEqual(noonAgain, noon);
  assert.equal(midnight.fallback, true);
  assert.equal(midnight.is_day, 0);
  assert.equal(midnight.shortwave_radiation, 0);
  assert.equal(midnight.direct_radiation, 0);
  assert.ok(noon.shortwave_radiation > midnight.shortwave_radiation);
});

// --- parcel elevation ------------------------------------------------------------

test('fetchParcelElevation reads the open-meteo elevation gauge and returns meters', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'api.open-meteo.com/v1/elevation', reply: relayAnswer({ elevation: [151.2] }) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const elevation = await fetchParcelElevation(30.2671, -97.7428, { fetchImpl, storage: ledger });
  assert.equal(elevation, 151.2);
  assert.equal(log.length, 1);
  assert.match(log[0].url, /^https:\/\/api\.open-meteo\.com\/v1\/elevation\?/);
  assert.match(log[0].url, /30\.2671/);
  assert.match(log[0].url, /-97\.7428/);
});

test('fetchParcelElevation caches permanently at four-decimal site precision', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'api.open-meteo.com/v1/elevation', reply: relayAnswer({ elevation: [151.2] }) },
  ]);
  const { ledger, writes } = makeLedgerDoubles();
  const first = await fetchParcelElevation(30.2671, -97.7428, { fetchImpl, storage: ledger });
  // a survey point 1 meter off reads as the same staked parcel
  const second = await fetchParcelElevation(30.26714, -97.74283, { fetchImpl, storage: ledger });
  assert.equal(first, 151.2);
  assert.equal(second, 151.2);
  assert.equal(log.length, 1);
  assert.equal(writes.length, 1);
});

test('fetchParcelElevation assumes a lowland datum of 100m when the gauge is unreachable', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: 'api.open-meteo.com/v1/elevation', reply: () => { throw new Error('offline'); } },
  ]);
  const { ledger, writes } = makeLedgerDoubles();
  const elevation = await fetchParcelElevation(29.4241, -98.4936, { fetchImpl, storage: ledger });
  assert.equal(elevation, 100);
  assert.equal(writes.length, 0);
});

// --- sector gazetteer (reverse geocode) -------------------------------------------

const photonAnswer = {
  features: [
    {
      type: 'Feature',
      properties: { name: 'Montopolos', city: 'Austin', state: 'TX', countrycode: 'US' },
      geometry: { type: 'Point', coordinates: [-97.972, 30.357] },
    },
  ],
};

const nominatimAnswer = {
  features: [
    {
      type: 'Feature',
      properties: {
        name: 'Austin Energy Cloud Campus',
        city: 'Austin',
        state: 'TX',
        countrycode: 'US',
      },
    },
  ],
};

test('reverseGeocodeSector names the sector via photon and caches it permanently per grid key', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'photon.komoot.io', reply: relayAnswer(photonAnswer) },
  ]);
  const { ledger, writes } = makeLedgerDoubles();
  const clock = makeSurveyClock(10000);
  const place = await reverseGeocodeSector(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  assert.equal(log.length, 1);
  assert.match(log[0].url, /^https:\/\/photon\.komoot\.io\/reverse\?/);
  assert.match(log[0].url, /lat=30\.357/);
  assert.match(log[0].url, /lon=-97\.972/);
  assert.match(place.label, /Austin/);
  // another probe inside the same 0.005-degree sector is served from the gazetteer ledger
  const cached = await reverseGeocodeSector(30.3568, -97.9739, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  assert.deepEqual(cached, place);
  assert.equal(log.length, 1);
  assert.ok(writes.length >= 1);
});

test('reverseGeocodeSector falls back to the nominatim geocodejson relay when photon balks', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'photon.komoot.io', reply: () => ({ ok: false, status: 503, json: async () => ({}) }) },
    { fragment: 'nominatim.openstreetmap.org', reply: relayAnswer(nominatimAnswer) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(500000);
  const place = await reverseGeocodeSector(29.951, -90.072, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  assert.equal(log.length, 2);
  assert.ok(log[0].url.includes('photon.komoot.io/reverse'));
  assert.ok(log[1].url.includes('nominatim.openstreetmap.org/reverse'));
  assert.match(log[1].url, /format=geocodejson/);
  assert.match(place.label, /Austin/);
});

test('reverseGeocodeSector with both gazetteers silent reports an unnamed sector', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'photon.komoot.io', reply: () => { throw new Error('dark'); } },
    { fragment: 'nominatim.openstreetmap.org', reply: () => ({ ok: false, status: 500, json: async () => ({}) }) },
  ]);
  const { ledger, writes } = makeLedgerDoubles();
  const place = await reverseGeocodeSector(13.113, 123.6, {
    fetchImpl,
    storage: ledger,
    nowMs: () => 42000,
  });
  assert.equal(place, null);
  assert.equal(log.length, 2);
  assert.ok(!writes.some((k) => k.includes('13.113')), 'an unnamed sector must not be etched in the ledger');
});

test('reverseGeocodeSector paces gazetteer dispatches with a 1200ms minimum spacing', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'photon.komoot.io', reply: relayAnswer(photonAnswer) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(0);
  await reverseGeocodeSector(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  clock.advance(GAZETTEER_MIN_SPACING_MS + 1);
  await reverseGeocodeSector(29.951, -90.072, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  assert.equal(log.length, 2);

  // next dispatch on an uncharted sector at the same clock instant must wait out the spacing
  const startedAt = Date.now();
  const third = await reverseGeocodeSector(13.113, 123.6, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  const waitedMs = Date.now() - startedAt;
  assert.equal(log.length, 3);
  assert.ok(third.label);
  assert.ok(
    waitedMs >= GAZETTEER_MIN_SPACING_MS - 150,
    `gazetteer spacing collapsed: dispatch resumed after only ${waitedMs}ms`
  );
});

test('reverseGeocodeSector serves the ledger without touching the spacing beacon', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'photon.komoot.io', reply: relayAnswer(photonAnswer) },
  ]);
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(0);
  const first = await reverseGeocodeSector(ATX.lat, ATX.lon, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  const startedAt = Date.now();
  const second = await reverseGeocodeSector(30.3552, -97.9748, {
    fetchImpl,
    storage: ledger,
    nowMs: clock.nowMs,
  });
  const elapsedMs = Date.now() - startedAt;
  assert.deepEqual(second, first);
  assert.equal(log.length, 1);
  assert.ok(elapsedMs < 600, `cached gazetteer reads must not wait on the beacon (${elapsedMs}ms)`);
});

// --- default wiring (no dependency injection) -------------------------------------

test('the client persists an internal survey ledger when the browser vault is absent', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'api.open-meteo.com/v1/elevation', reply: relayAnswer({ elevation: [41.5] }) },
  ]);
  const first = await fetchParcelElevation(45.5152, -122.6784, { fetchImpl });
  const second = await fetchParcelElevation(45.5152, -122.6784, { fetchImpl });
  assert.equal(first, 41.5);
  assert.equal(second, 41.5);
  assert.equal(log.length, 1, 'the default ledger must persist across calls');
});
