import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSectorKey,
  fetchSectorPOIs,
  fetchLiveWeather,
  fetchParcelElevation,
  reverseGeocodeSector,
  EDGE_API_BASE,
  EDGE_BASE_URL,
  fetchRemoteSector,
  fetchRemotePlayer,
  postParcelClaim,
  postPlayerLedger,
  fetchSectorLeaderboard,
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

// --- sector survey (edge POI relay) -------------------------------------------

const EDGE_POI_FRAGMENT = 'bohogic-edge.ppsel03.workers.dev';

function makeEdgeSurveyRounds(payload = overpassPayload) {
  return makeRelayLog([{ fragment: EDGE_POI_FRAGMENT, reply: relayAnswer(payload) }]);
}

function makeDarkEdgeRounds() {
  return makeRelayLog([
    { fragment: EDGE_POI_FRAGMENT, reply: () => ({ ok: false, status: 503, json: async () => ({}) }) },
  ]);
}

test('fetchSectorPOIs flies the POI drone through the edge relay, never the open Overpass wire', async () => {
  const { fetchImpl, log } = makeEdgeSurveyRounds();
  const { ledger } = makeLedgerDoubles();
  await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 1);
  assert.equal(log[0].url, `${EDGE_API_BASE}/api/poi?lat=${ATX.lat}&lon=${ATX.lon}`);
  assert.ok(
    !log.some((entry) => entry.url.includes('overpass-api.de')),
    'the browser console must not call the CORS-stricken open Overpass wire'
  );
  assert.ok(
    !log.some((entry) => entry.url.includes('overpass.kumi.systems')),
    'the browser console must not call the CORS-stricken mirror Overpass wire'
  );
});

test('fetchSectorPOIs maps edge elements to deterministic Resource Nodes', async () => {
  const { fetchImpl } = makeEdgeSurveyRounds();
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
  const { fetchImpl } = makeEdgeSurveyRounds();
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
  const { fetchImpl, log } = makeEdgeSurveyRounds();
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
  const { fetchImpl, log } = makeEdgeSurveyRounds();
  const { ledger } = makeLedgerDoubles();
  const clock = makeSurveyClock(100000);
  await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  clock.advance(SECTOR_SURVEY_TTL_MS + 1);
  await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: clock.nowMs });
  assert.equal(log.length, 2);
});

test('fetchSectorPOIs projects local anchors when the edge relay answers empty elements', async () => {
  const { fetchImpl, log } = makeEdgeSurveyRounds({ elements: [] });
  const { ledger, writes } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(log.length, 1);
  assert.equal(nodes.length, 4);
  assert.deepEqual(
    new Set(nodes.map((node) => node.resource)),
    new Set(['biomass', 'community_credit', 'high_voltage_salvage', 'solar_copper'])
  );
  assert.equal(writes.length, 0, 'an empty relay census must not masquerade as a live survey');
});

test('fetchSectorPOIs projects local anchors when the edge relay is dark', async () => {
  const firstRound = makeDarkEdgeRounds();
  const first = await fetchSectorPOIs(ATX.lat, ATX.lon, {
    fetchImpl: firstRound.fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => 0,
  });
  const secondRound = makeDarkEdgeRounds();
  const second = await fetchSectorPOIs(ATX.lat, ATX.lon, {
    fetchImpl: secondRound.fetchImpl,
    storage: makeLedgerDoubles().ledger,
    nowMs: () => 0,
  });
  assert.equal(secondRound.log.length, 1, 'the edge relay should be probed once before projecting anchors');
  assert.equal(first.length, 4);
  assert.deepEqual(second, first, 'local anchors must be deterministic per berth');
  assert.equal(new Set(first.map((node) => node.resource)).size, 4);
  assert.deepEqual(
    new Set(first.map((node) => node.resource)),
    new Set(['biomass', 'community_credit', 'high_voltage_salvage', 'solar_copper'])
  );
  for (const node of first) {
    assert.ok(Math.abs(node.lat - ATX.lat) < 0.002, 'local anchors sit a short walk from the berth');
    assert.ok(Math.abs(node.lon - ATX.lon) < 0.002);
    assert.ok(Number.isFinite(node.amount) && node.amount > 0);
  }
});

test('local fallback anchors never stain the survey ledger cache', async () => {
  const { fetchImpl } = makeDarkEdgeRounds();
  const { ledger, writes } = makeLedgerDoubles();
  const nodes = await fetchSectorPOIs(ATX.lat, ATX.lon, { fetchImpl, storage: ledger, nowMs: () => 0 });
  assert.equal(nodes.length, 4);
  assert.equal(writes.length, 0, 'projected anchors must not masquerade as a live survey');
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

// --- edge commons relay (workers edge + d1 stewardship ledger) ---------------------

const EDGE_RELAY_FRAGMENT = 'bohogic-edge.ppsel03.workers.dev';
const CLAIMED_SECTOR = '30.355_-97.975';

test('the client charters the edge commons relay at its deployed workers.dev post', () => {
  assert.equal(EDGE_API_BASE, 'https://bohogic-edge.ppsel03.workers.dev');
});

test('fetchRemoteSector reads the filed stewardship ledger for a sector off the edge relay', async () => {
  const filedLedger = {
    sector_id: CLAIMED_SECTOR,
    parcels: [
      { parcel_id: '30.355_-97.975', owner: 'steward-77', lat: 30.355, lon: -97.975 },
    ],
  };
  const { fetchImpl, log } = makeRelayLog([
    { fragment: EDGE_RELAY_FRAGMENT, reply: relayAnswer(filedLedger) },
  ]);
  const survey = await fetchRemoteSector(CLAIMED_SECTOR, { fetchImpl });
  assert.equal(
    log[0].url,
    `${EDGE_API_BASE}/api/sector?sector_id=${encodeURIComponent(CLAIMED_SECTOR)}`
  );
  assert.deepEqual(survey, filedLedger);
});

test('fetchRemoteSector url-encodes unruly sector designators and honors a custom post', async () => {
  const { fetchImpl, log } = makeRelayLog([
    { fragment: 'custom-post.example', reply: relayAnswer({ sector_id: 'dock 9/omega', parcels: [] }) },
  ]);
  await fetchRemoteSector('dock 9/omega', { fetchImpl, baseUrl: 'https://custom-post.example' });
  assert.equal(log[0].url, 'https://custom-post.example/api/sector?sector_id=dock%209%2Fomega');
});

test('fetchRemoteSector degrades to an offline empty census when the edge relay answers poorly', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: EDGE_RELAY_FRAGMENT, reply: relayAnswer({ error: 'ledger offline' }, 503) },
  ]);
  const survey = await fetchRemoteSector(CLAIMED_SECTOR, { fetchImpl });
  assert.deepEqual(survey, { sector_id: CLAIMED_SECTOR, parcels: [], offline: true });
});

test('fetchRemoteSector degrades to an offline empty census when the wire itself is dark', async () => {
  const { fetchImpl } = makeRelayLog([]);
  const survey = await fetchRemoteSector(CLAIMED_SECTOR, { fetchImpl });
  assert.deepEqual(survey, { sector_id: CLAIMED_SECTOR, parcels: [], offline: true });
});

test('postParcelClaim files the claim deed on the edge ledger with a json packet', async () => {
  const deed = {
    sector_id: CLAIMED_SECTOR,
    parcel_id: CLAIMED_SECTOR,
    player_id: 'steward-42',
    lat: 30.355,
    lon: -97.975,
    policy_snapshot: { priceCapStrictness: 0.4 },
  };
  const { fetchImpl, log } = makeRelayLog([
    {
      fragment: EDGE_RELAY_FRAGMENT,
      reply: relayAnswer({ ok: true, parcel_id: CLAIMED_SECTOR, sector_id: CLAIMED_SECTOR }),
    },
  ]);
  const receipt = await postParcelClaim(deed, { fetchImpl });
  assert.equal(log[0].url, `${EDGE_API_BASE}/api/claim`);
  assert.equal(log[0].init.method, 'POST');
  assert.equal(log[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(log[0].init.body), deed);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.parcel_id, CLAIMED_SECTOR);
});

test('postParcelClaim reports an edge rebuke with its status without throwing', async () => {
  const { fetchImpl } = makeRelayLog([
    {
      fragment: EDGE_RELAY_FRAGMENT,
      reply: relayAnswer({ error: 'impossible steward velocity' }, 422),
    },
  ]);
  const receipt = await postParcelClaim(
    { sector_id: CLAIMED_SECTOR, parcel_id: CLAIMED_SECTOR, player_id: 'steward-42', lat: 30.36, lon: -97.975, policy_snapshot: {} },
    { fetchImpl }
  );
  assert.equal(receipt.ok, false);
  assert.equal(receipt.status, 422);
  assert.ok(typeof receipt.error === 'string' && receipt.error.length > 0);
});

test('postParcelClaim reports a dark wire without throwing', async () => {
  const { fetchImpl } = makeRelayLog([]);
  const receipt = await postParcelClaim({ sector_id: CLAIMED_SECTOR, parcel_id: CLAIMED_SECTOR }, { fetchImpl });
  assert.equal(receipt.ok, false);
  assert.ok(Number.isFinite(receipt.status));
  assert.ok(typeof receipt.error === 'string' && receipt.error.length > 0);
});

test('fetchSectorLeaderboard ranks a shared sector off the edge relay', async () => {
  const board = [
    { player_id: 'steward-77', energy_surplus: 144 },
    { player_id: 'steward-42', energy_surplus: 96 },
  ];
  const { fetchImpl, log } = makeRelayLog([
    { fragment: EDGE_RELAY_FRAGMENT, reply: relayAnswer({ sector_id: CLAIMED_SECTOR, leaderboard: board }) },
  ]);
  const ranking = await fetchSectorLeaderboard(CLAIMED_SECTOR, { fetchImpl });
  assert.equal(
    log[0].url,
    `${EDGE_API_BASE}/api/leaderboard?sector_id=${encodeURIComponent(CLAIMED_SECTOR)}`
  );
  assert.deepEqual(ranking, { sector_id: CLAIMED_SECTOR, leaderboard: board });
});

test('fetchSectorLeaderboard degrades to an offline empty board when the edge relay balks', async () => {
  const { fetchImpl } = makeRelayLog([
    { fragment: EDGE_RELAY_FRAGMENT, reply: relayAnswer({ error: 'ledger offline' }, 404) },
  ]);
  const ranking = await fetchSectorLeaderboard(CLAIMED_SECTOR, { fetchImpl });
  assert.deepEqual(ranking, { sector_id: CLAIMED_SECTOR, leaderboard: [], offline: true });
});

// --- steward badge relay (cross-device commons ledger, milestone 2) ---------------

const FILED_LEDGER = {
  player_id: 'steward-42',
  handle: 'mosspunk',
  capital: 1840.25,
  net_worth: 3120.5,
  incubator_tier: 3,
  energy_surplus: 88.5,
  last_lat: 30.355,
  last_lon: -97.975,
  updated_ms: 1751000000000,
};

const PLAYER_RULE = (body = { player: FILED_LEDGER }, status = 200) => ({
  fragment: EDGE_RELAY_FRAGMENT,
  reply: relayAnswer(body, status),
});

test('the badge relay shares one charter post with the sector relays', () => {
  assert.equal(EDGE_BASE_URL, EDGE_API_BASE);
});

test('fetchRemotePlayer knocks on the edge ledger post with the badge id url-encoded', async () => {
  const { fetchImpl, log } = makeRelayLog([PLAYER_RULE()]);
  const reading = await fetchRemotePlayer('steward-42', { fetchImpl });
  assert.equal(log.length, 1);
  assert.equal(log[0].url, `${EDGE_BASE_URL}/api/player?player_id=steward-42`);
  assert.equal(log[0].init.method, 'GET');
});

test('fetchRemotePlayer encodes unruly badge ids and honors a custom charter post', async () => {
  const { fetchImpl, log } = makeRelayLog([
    {
      fragment: 'custom-post.example',
      reply: relayAnswer({ player: { ...FILED_LEDGER, player_id: 'dock 9/omega' } }),
    },
  ]);
  await fetchRemotePlayer('dock 9/omega', { fetchImpl, baseUrl: 'https://custom-post.example' });
  assert.equal(log[0].url, 'https://custom-post.example/api/player?player_id=dock%209%2Fomega');
});

test('fetchRemotePlayer hands back the filed player on a 200 ledger read', async () => {
  const { fetchImpl } = makeRelayLog([PLAYER_RULE()]);
  const reading = await fetchRemotePlayer('steward-42', { fetchImpl });
  assert.equal(reading.ok, true);
  assert.ok(!reading.notFound);
  assert.ok(!reading.offline);
  assert.deepEqual(reading.player, FILED_LEDGER);
});

test('fetchRemotePlayer flags a missing ledger shelf as notFound on 404', async () => {
  const { fetchImpl } = makeRelayLog([
    PLAYER_RULE({ error: 'Steward record not found', player_id: 'steward-ghost' }, 404),
  ]);
  const reading = await fetchRemotePlayer('steward-ghost', { fetchImpl });
  assert.equal(reading.ok, false);
  assert.equal(reading.notFound, true);
  assert.ok(reading.player === undefined || reading.player === null);
});

test('fetchRemotePlayer degrades to offline on 5xx, a dark wire, and a missing wire', async () => {
  const rebuke = await fetchRemotePlayer('steward-42', {
    fetchImpl: makeRelayLog([PLAYER_RULE({ error: 'relay fault' }, 500)]).fetchImpl,
  });
  assert.deepEqual(rebuke, { ok: false, offline: true });

  const dark = await fetchRemotePlayer('steward-42', { fetchImpl: makeRelayLog([]).fetchImpl });
  assert.deepEqual(dark, { ok: false, offline: true });

  const noWire = await fetchRemotePlayer('steward-42', { fetchImpl: null });
  assert.deepEqual(noWire, { ok: false, offline: true });
});

test('fetchRemotePlayer reads a mangled ledger packet as offline, never a phantom player', async () => {
  const emptyHull = await fetchRemotePlayer('steward-42', {
    fetchImpl: makeRelayLog([PLAYER_RULE({ ok: true })]).fetchImpl,
  });
  assert.equal(emptyHull.ok, false);
  assert.ok(emptyHull.offline === true || emptyHull.notFound === true);
  assert.ok(emptyHull.player === undefined || emptyHull.player === null);

  const tornPacket = await fetchRemotePlayer('steward-42', {
    fetchImpl: async () => ({ ok: true, status: 200, json: null }),
  });
  assert.equal(tornPacket.ok, false);
  assert.equal(tornPacket.player ?? null, null);
});

test('postPlayerLedger files the purse papers as a json packet and reads the stamped ledger back', async () => {
  const papers = {
    player_id: 'steward-42',
    handle: 'mosspunk',
    capital: 1840.25,
    net_worth: 3120.5,
    incubator_tier: 3,
    energy_surplus: 88.5,
    last_lat: 30.355,
    last_lon: -97.975,
  };
  const { fetchImpl, log } = makeRelayLog([PLAYER_RULE({ ok: true, player: FILED_LEDGER })]);
  const receipt = await postPlayerLedger(papers, { fetchImpl });
  assert.equal(log.length, 1);
  assert.equal(log[0].url, `${EDGE_BASE_URL}/api/player`);
  assert.equal(log[0].init.method, 'POST');
  assert.equal(log[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(log[0].init.body), papers);
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.player, FILED_LEDGER);
});

test('postPlayerLedger shrugs off an edge rebuke without throwing', async () => {
  for (const status of [400, 404, 422, 500, 503]) {
    const receipt = await postPlayerLedger(
      { player_id: 'steward-42', capital: 1, net_worth: 2 },
      { fetchImpl: makeRelayLog([PLAYER_RULE({ error: 'the relay stumbled' }, status)]).fetchImpl }
    );
    assert.equal(receipt.ok, false, `status ${status} must not read as a filed ledger`);
    assert.equal(receipt.offline, true, `status ${status} must read as offline`);
  }
});

test('postPlayerLedger shrugs off a dark wire and a missing wire without throwing', async () => {
  const dark = await postPlayerLedger(
    { player_id: 'steward-42', capital: 1, net_worth: 2 },
    { fetchImpl: makeRelayLog([]).fetchImpl }
  );
  assert.deepEqual(dark, { ok: false, offline: true });

  const noWire = await postPlayerLedger(
    { player_id: 'steward-42', capital: 1, net_worth: 2 },
    { fetchImpl: null }
  );
  assert.deepEqual(noWire, { ok: false, offline: true });
});

test('the badge relay stays silent instead of throwing when the packet body is torn', async () => {
  const reading = await fetchRemotePlayer('steward-42', {
    fetchImpl: async () => {
      throw new TypeError('body used already for: /api/player');
    },
  });
  assert.deepEqual(reading, { ok: false, offline: true });

  const receipt = await postPlayerLedger({ player_id: 'steward-42' }, {
    fetchImpl: async () => {
      throw new TypeError('body used already for: /api/player');
    },
  });
  assert.deepEqual(receipt, { ok: false, offline: true });
});
