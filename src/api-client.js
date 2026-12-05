// BoHoGiC terrain telemetry relay.
// Dispatches sector surveys, weather feeds, elevation gauges, and gazetteer
// lookups for the micro-grid simulation. All field-kit dependencies (relay
// transport, storage ledger, survey clock) are injectable so the operations
// bunker can rehearse entirely offline.

const SECTOR_GRID_RESOLUTION_DEG = 0.005;
const WEATHER_CELL_RESOLUTION_DEG = 0.05;

const SECTOR_SURVEY_TTL_MS = 86400000;
const CONDITIONS_CACHE_TTL_MS = 900000;
const GAZETTEER_MIN_SPACING_MS = 1200;

const CONDITIONS_FEED_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const ELEVATION_GAUGE_ENDPOINT = 'https://api.open-meteo.com/v1/elevation';
const PHOTON_GAZETTEER_ENDPOINT = 'https://photon.komoot.io/reverse';
const NOMINATIM_GAZETTEER_ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';

const CONDITIONS_PANEL =
  'temperature_2m,cloud_cover,wind_speed_10m,shortwave_radiation,direct_radiation,is_day';
const LOWLAND_REFERENCE_ELEVATION_M = 100;
const GAZETTEER_BEACON_KEY = 'bohogic:gazetteer-beacon';

// Resource roster: which surveyed features seed which stockpiles on the grid map.
const RESOURCE_SURVEY_ROSTER = [
  { tagKey: 'leisure', tagValue: 'park', kind: 'park', stockpile: 'biomass' },
  { tagKey: 'power', tagValue: 'substation', kind: 'substation', stockpile: 'high_voltage_salvage' },
  { tagKey: 'amenity', tagValue: 'cafe', kind: 'cafe', stockpile: 'community_credit' },
  { tagKey: 'shop', tagValue: 'hardware', kind: 'hardware', stockpile: 'solar_copper' },
];

// --- dependency provisioning ----------------------------------------------------

let internalLedgerInstance = null;

function resolveFieldLedger(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  const browserVault = globalThis.localStorage;
  if (
    browserVault &&
    typeof browserVault.getItem === 'function' &&
    typeof browserVault.setItem === 'function'
  ) {
    return browserVault;
  }
  if (!internalLedgerInstance) {
    const cachedSectors = new Map();
    internalLedgerInstance = {
      getItem: (key) => (cachedSectors.has(key) ? cachedSectors.get(key) : null),
      setItem: (key, value) => {
        cachedSectors.set(key, value);
      },
    };
  }
  return internalLedgerInstance;
}

function resolveRelayTransport(fetchImpl) {
  if (typeof fetchImpl === 'function') return fetchImpl;
  return (endpoint, relayInit) => globalThis.fetch(endpoint, relayInit);
}

function resolveSurveyClock(nowMs) {
  if (typeof nowMs === 'function') return nowMs;
  return () => Date.now();
}

function readLedgerEntry(ledger, key) {
  try {
    const raw = ledger.getItem(key);
    if (raw === null || raw === undefined) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeLedgerEntry(ledger, key, value) {
  try {
    ledger.setItem(key, JSON.stringify(value));
  } catch {
    // ledger overflow never strands the survey
  }
}

async function relayPayload(endpoint, transport, relayInit) {
  try {
    const response = await transport(endpoint, relayInit);
    if (!response || response.ok !== true) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// --- sector grid ------------------------------------------------------------------

export function getSectorKey(lat, lon) {
  const quantize = (v) => (Math.floor(v / SECTOR_GRID_RESOLUTION_DEG) * SECTOR_GRID_RESOLUTION_DEG).toFixed(3);
  return quantize(lat) + '_' + quantize(lon);
}

function weatherCellKey(lat, lon) {
  const quantize = (v) => (Math.floor(v / WEATHER_CELL_RESOLUTION_DEG) * WEATHER_CELL_RESOLUTION_DEG).toFixed(2);
  return quantize(lat) + '_' + quantize(lon);
}

// --- sector survey ------------------------------------------------------------------

function deriveNodeStock(osmId) {
  return 100 + (Math.abs(Number(osmId) || 0) % 900);
}

function classifySurveyFeature(feature) {
  const tags = feature && feature.tags;
  if (!tags) return null;
  const roster = RESOURCE_SURVEY_ROSTER.find((r) => tags[r.tagKey] === r.tagValue);
  if (!roster) return null;
  const lat = Number.isFinite(feature.lat) ? feature.lat : (feature.center ? feature.center.lat : undefined);
  const lon = Number.isFinite(feature.lon) ? feature.lon : (feature.center ? feature.center.lon : undefined);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    id: `${feature.type || 'way'}/${feature.id}`,
    type: roster.kind,
    resource: roster.stockpile,
    lat,
    lon,
    amount: deriveNodeStock(feature.id),
  };
}

// when both far survey relays run dark or rate-limit, the sector still carries
// a modest homestead harvest: solarpunk anchors projected a short walk around
// the steward's berth, deterministic so repeat surveys tell the same story
const LOCAL_ANCHOR_ROSTER = [
  { kind: 'rooftop', stockpile: 'solar_copper', dLat: 0.0009, dLon: 0.0006 },
  { kind: 'substation', stockpile: 'high_voltage_salvage', dLat: -0.0007, dLon: 0.0011 },
  { kind: 'cistern', stockpile: 'biomass', dLat: -0.0011, dLon: -0.0004 },
  { kind: 'microgrid', stockpile: 'community_credit', dLat: 0.0004, dLon: -0.0012 },
];

function projectLocalSurveyAnchors(lat, lon) {
  const berthSeed = Math.abs(Math.round(lat * 1e6) * 31 + Math.round(lon * 1e6) * 7);
  return LOCAL_ANCHOR_ROSTER.map((anchor, berth) => ({
    id: `local/${berthSeed}-${berth}`,
    type: anchor.kind,
    resource: anchor.stockpile,
    lat: lat + anchor.dLat,
    lon: lon + anchor.dLon,
    amount: 120 + ((berthSeed + berth * 37) % 400),
  }));
}

export async function fetchSectorPOIs(lat, lon, { fetchImpl, storage, nowMs, baseUrl = EDGE_API_BASE } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  const ledger = resolveFieldLedger(storage);
  const surveyClock = resolveSurveyClock(nowMs);
  const surveyCacheKey = `bohogic:sector-survey:${getSectorKey(lat, lon)}`;

  const cachedSurvey = readLedgerEntry(ledger, surveyCacheKey);
  if (cachedSurvey && surveyClock() - cachedSurvey.surveyedAtMs < SECTOR_SURVEY_TTL_MS) {
    return cachedSurvey.resourceNodes;
  }

  // The browser sends the POI drone through the edge relay — the open Overpass
  // wire draws CORS refusals from the console.
  const poiEndpoint = `${baseUrl}/api/poi?lat=${lat}&lon=${lon}`;
  const census = await relayPayload(poiEndpoint, transport);
  const features = census && Array.isArray(census.elements) ? census.elements : [];
  const resourceNodes = features.map(classifySurveyFeature).filter((node) => node !== null);
  if (resourceNodes.length === 0) return projectLocalSurveyAnchors(lat, lon);

  writeLedgerEntry(ledger, surveyCacheKey, { surveyedAtMs: surveyClock(), resourceNodes });
  return resourceNodes;
}

// --- live weather feed --------------------------------------------------------------

function projectDiurnalBeacon(nowMs) {
  // Fabricated conditions ride a cosine solar arc peaking at 13:00 UTC so an
  // offline surveyor still gets plausible irradiance, wind, and day cycle.
  const hoursIntoDay = (nowMs % 86400000) / 3600000;
  const solarArc = Math.max(0, Math.cos(((hoursIntoDay - 13) / 24) * 2 * Math.PI));
  const windSurge = Math.abs(Math.sin(((hoursIntoDay - 9) / 12) * Math.PI));
  return {
    temperature_2m: Math.round((14 + 11 * solarArc) * 10) / 10,
    cloud_cover: Math.round(35 - 20 * solarArc),
    wind_speed_10m: Math.round((4 + 5 * windSurge) * 10) / 10,
    shortwave_radiation: Math.round(1000 * solarArc),
    direct_radiation: Math.round(700 * solarArc),
    is_day: solarArc > 0 ? 1 : 0,
    fallback: true,
  };
}

export async function fetchLiveWeather(lat, lon, { fetchImpl, storage, nowMs } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  const ledger = resolveFieldLedger(storage);
  const surveyClock = resolveSurveyClock(nowMs);
  const conditionsCacheKey = `bohogic:conditions-cache:${weatherCellKey(lat, lon)}`;

  const cachedConditions = readLedgerEntry(ledger, conditionsCacheKey);
  if (cachedConditions && surveyClock() - cachedConditions.observedAtMs < CONDITIONS_CACHE_TTL_MS) {
    return cachedConditions.conditions;
  }

  const feedEndpoint =
    `${CONDITIONS_FEED_ENDPOINT}?latitude=${lat}&longitude=${lon}&current=${CONDITIONS_PANEL}`;
  const feedPayload = await relayPayload(feedEndpoint, transport);
  if (feedPayload && feedPayload.current && typeof feedPayload.current === 'object') {
    writeLedgerEntry(ledger, conditionsCacheKey, {
      observedAtMs: surveyClock(),
      conditions: feedPayload.current,
    });
    return feedPayload.current;
  }
  return projectDiurnalBeacon(surveyClock());
}

// --- parcel elevation -----------------------------------------------------------------

export async function fetchParcelElevation(lat, lon, { fetchImpl, storage } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  const ledger = resolveFieldLedger(storage);
  const siteKey = lat.toFixed(4) + '_' + lon.toFixed(4);
  const elevationCacheKey = `bohogic:parcel-elevation:${siteKey}`;

  const cachedElevation = readLedgerEntry(ledger, elevationCacheKey);
  if (typeof cachedElevation === 'number' && Number.isFinite(cachedElevation)) {
    return cachedElevation;
  }

  const gaugeEndpoint = `${ELEVATION_GAUGE_ENDPOINT}?latitude=${lat}&longitude=${lon}`;
  const gaugePayload = await relayPayload(gaugeEndpoint, transport);
  const gaugeReading =
    gaugePayload && Array.isArray(gaugePayload.elevation) ? gaugePayload.elevation[0] : undefined;
  if (Number.isFinite(gaugeReading)) {
    writeLedgerEntry(ledger, elevationCacheKey, gaugeReading);
    return gaugeReading;
  }
  return LOWLAND_REFERENCE_ELEVATION_M;
}

// --- sector gazetteer ---------------------------------------------------------------------

async function observeGazetteerSpacing(ledger, surveyClock) {
  // Token beacon: public gazetteers are polite territory, so dispatches are
  // spaced by a minimum quiet window regardless of caller enthusiasm.
  const now = surveyClock();
  const beacon = readLedgerEntry(ledger, GAZETTEER_BEACON_KEY);
  const windowOpenMs =
    beacon && Number.isFinite(beacon.nextWindowOpenMs) ? beacon.nextWindowOpenMs : now;
  const quietMs = Math.max(0, windowOpenMs - now);
  if (quietMs > 0) {
    await new Promise((resolveQuiet) => setTimeout(resolveQuiet, quietMs));
  }
  const dispatchedAtMs = Math.max(now, windowOpenMs);
  writeLedgerEntry(ledger, GAZETTEER_BEACON_KEY, {
    lastDispatchMs: dispatchedAtMs,
    nextWindowOpenMs: dispatchedAtMs + GAZETTEER_MIN_SPACING_MS,
  });
}

function distillPlaceLabel(gazetteerPayload) {
  const feature =
    gazetteerPayload && Array.isArray(gazetteerPayload.features)
      ? gazetteerPayload.features[0]
      : null;
  const properties = feature && feature.properties;
  if (!properties) return null;
  const premise = properties.street
    ? [properties.street, properties.housenumber].filter(Boolean).join(' ')
    : properties.name;
  const locality = properties.city || properties.town || properties.village || properties.county;
  const labelParts = [
    premise,
    locality,
    properties.state,
    properties.countrycode || properties.country,
  ].filter(Boolean);
  if (labelParts.length === 0) return null;
  return labelParts.join(', ');
}

export async function reverseGeocodeSector(lat, lon, { fetchImpl, storage, nowMs } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  const ledger = resolveFieldLedger(storage);
  const surveyClock = resolveSurveyClock(nowMs);
  const gazetteerCacheKey = `bohogic:sector-name:${getSectorKey(lat, lon)}`;

  const etchedName = readLedgerEntry(ledger, gazetteerCacheKey);
  if (etchedName && typeof etchedName.label === 'string') {
    return etchedName;
  }

  await observeGazetteerSpacing(ledger, surveyClock);
  const photonEndpoint = `${PHOTON_GAZETTEER_ENDPOINT}?lat=${lat}&lon=${lon}`;
  let gazetteerPayload = await relayPayload(photonEndpoint, transport);
  if (!gazetteerPayload) {
    const nominatimEndpoint =
      `${NOMINATIM_GAZETTEER_ENDPOINT}?format=geocodejson&lat=${lat}&lon=${lon}`;
    gazetteerPayload = await relayPayload(nominatimEndpoint, transport);
  }
  const label = distillPlaceLabel(gazetteerPayload);
  if (!label) return null;
  const gazetteerEntry = { label };
  writeLedgerEntry(ledger, gazetteerCacheKey, gazetteerEntry);
  return gazetteerEntry;
}

// --- edge commons relay (workers edge + d1 stewardship ledger) ---------------------

// The edge relay posts shared sector ledgers so every steward's stakes and
// standings converge on one commons grid. All edge reads degrade to a solo
// survey when the wire is dark — the homestead never waits on the relay.
export const EDGE_API_BASE = 'https://bohogic-edge.ppsel03.workers.dev';

async function readEdgePacket(transport, endpoint, relayInit) {
  try {
    const response = await transport(endpoint, relayInit);
    if (!response || response.ok !== true) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function fetchRemoteSector(sectorId, { fetchImpl, baseUrl = EDGE_API_BASE } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  const packet = await readEdgePacket(
    transport,
    `${baseUrl}/api/sector?sector_id=${encodeURIComponent(sectorId)}`
  );
  if (!packet) return { sector_id: sectorId, parcels: [], offline: true };
  return {
    sector_id: packet.sector_id ?? sectorId,
    parcels: Array.isArray(packet.parcels) ? packet.parcels : [],
  };
}

export async function postParcelClaim(claimPayload, { fetchImpl, baseUrl = EDGE_API_BASE } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  try {
    const response = await transport(`${baseUrl}/api/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(claimPayload),
    });
    if (!response) return { ok: false, status: 0, error: 'edge relay dark' };
    let packet = null;
    try {
      packet = await response.json();
    } catch {
      packet = null;
    }
    if (response.ok === true) return { ...(packet ?? {}), ok: true };
    return {
      ok: false,
      status: response.status ?? 0,
      error: (packet && packet.error) || 'edge relay balked at the claim deed',
    };
  } catch {
    return { ok: false, status: 0, error: 'edge relay wire dark' };
  }
}

export async function fetchSectorLeaderboard(sectorId, { fetchImpl, baseUrl = EDGE_API_BASE } = {}) {
  const transport = resolveRelayTransport(fetchImpl);
  const packet = await readEdgePacket(
    transport,
    `${baseUrl}/api/leaderboard?sector_id=${encodeURIComponent(sectorId)}`
  );
  if (!packet) return { sector_id: sectorId, leaderboard: [], offline: true };
  return {
    sector_id: packet.sector_id ?? sectorId,
    leaderboard: Array.isArray(packet.leaderboard) ? packet.leaderboard : [],
  };
}

// --- steward badge relay (cross-device commons ledger, milestones 2 & 3) ----------

// One badge, many devices: a steward files their purse papers (capital,
// net_worth, incubator tier, energy surplus) at the edge so a phone, an iPad,
// and the workshop PC all read the same commons standing. Every leg answers a
// plain packet — no leg ever throws at the console, because a steward tending
// the grid offline must never watch the page fall over.
export const EDGE_BASE_URL = EDGE_API_BASE;

// an injected transport wins; `null`/`false` asks for the dark wire (no fetch at
// all), and a browser or node with fetch on board supplies the real wire
function resolveBadgeTransport(fetchImpl) {
  if (typeof fetchImpl === 'function') return fetchImpl;
  if (fetchImpl === null || fetchImpl === false) return null;
  if (typeof globalThis.fetch === 'function') {
    return (endpoint, relayInit) => globalThis.fetch(endpoint, relayInit);
  }
  return null;
}

function distillFiledPlayer(packet) {
  const player = packet ? packet.player : null;
  return player && typeof player === 'object' ? player : null;
}

export async function fetchRemotePlayer(playerId, { fetchImpl, baseUrl = EDGE_BASE_URL } = {}) {
  const transport = resolveBadgeTransport(fetchImpl);
  if (!transport) return { ok: false, offline: true };
  const badgeId = typeof playerId === 'string' ? playerId.trim() : String(playerId ?? '').trim();
  const endpoint = `${baseUrl}/api/player?player_id=${encodeURIComponent(badgeId)}`;

  let response = null;
  try {
    response = await transport(endpoint, { method: 'GET', headers: { Accept: 'application/json' } });
  } catch {
    return { ok: false, offline: true };
  }
  if (!response) return { ok: false, offline: true };
  if (response.status === 404) return { ok: false, notFound: true };
  if (response.ok !== true) return { ok: false, offline: true };

  let packet = null;
  try {
    packet = typeof response.json === 'function' ? await response.json() : null;
  } catch {
    return { ok: false, offline: true };
  }
  const player = distillFiledPlayer(packet);
  if (!player) return { ok: false, offline: true };
  return { ok: true, player };
}

export async function postPlayerLedger(payload, { fetchImpl, baseUrl = EDGE_BASE_URL } = {}) {
  const transport = resolveBadgeTransport(fetchImpl);
  if (!transport) return { ok: false, offline: true };
  let response = null;
  try {
    response = await transport(`${baseUrl}/api/player`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    });
  } catch {
    return { ok: false, offline: true };
  }
  if (!response || response.ok !== true) return { ok: false, offline: true };

  let packet = null;
  try {
    packet = typeof response.json === 'function' ? await response.json() : null;
  } catch {
    return { ok: false, offline: true };
  }
  const player = distillFiledPlayer(packet);
  if (!player) return { ok: false, offline: true };
  return { ok: true, player };
}
