// BoHoGiC edge relay — the stateless commons post between stewards.
// It surveys staked sectors, stamps claim papers (with a hiking-speed
// reality check), and ranks each sector's energy surplus from the D1
// commons ledger. No session, no memory — just the ledger and the sky.

const EARTH_RADIUS_M = 6378137; // WGS84 equatorial radius of the homestead globe
const MAX_STEWARD_SPEED_M_PER_S = 35; // nothing on the homestead grid outpaces a brisk hike

const GATE_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
};

const OVERPASS_SURVEY_FEEDS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const POI_CENSUS_CACHE_TTL_S = 86400;

function relayPayload(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function poiCensusResponse(elements) {
  return new Response(JSON.stringify({ elements }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': `public, max-age=${POI_CENSUS_CACHE_TTL_S}`,
    },
  });
}

function parseBerthCoord(url, name) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return null;
  const berth = Number(raw);
  return Number.isFinite(berth) ? berth : null;
}

function draftPoiCensus(lat, lon) {
  const surveyWindow = `around:600,${lat},${lon}`;
  return [
    '[out:json][timeout:25];',
    '(',
    `  nwr["leisure"="park"](${surveyWindow});`,
    `  nwr["power"="substation"](${surveyWindow});`,
    `  nwr["amenity"="cafe"](${surveyWindow});`,
    `  nwr["shop"="hardware"](${surveyWindow});`,
    ');',
    'out center;',
  ].join('\n');
}

async function askOverpassCensus(feed, census) {
  try {
    const response = await fetch(feed, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      },
      body: `data=${encodeURIComponent(census)}`,
    });
    if (!response || !response.ok) return null;
    const packet = await response.json().catch(() => null);
    if (!packet || !Array.isArray(packet.elements)) return null;
    return packet;
  } catch {
    return null;
  }
}

async function flyPoiDrone(url) {
  const lat = parseBerthCoord(url, 'lat');
  const lon = parseBerthCoord(url, 'lon');
  if (lat === null || lon === null) {
    return relayPayload({ error: 'a real berth of lat and lon is required to fly the POI drone' }, 400);
  }

  const censusKey = new Request(`https://poi.bohogic.example/census/${lat}/${lon}`);
  const edgeCache = globalThis.caches?.default;
  if (edgeCache) {
    const remembered = await edgeCache.match(censusKey).catch(() => null);
    if (remembered) return remembered;
  }

  const census = draftPoiCensus(lat, lon);
  let surveyPacket = null;
  for (const feed of OVERPASS_SURVEY_FEEDS) {
    surveyPacket = await askOverpassCensus(feed, census);
    if (surveyPacket !== null) break;
  }

  const answer = poiCensusResponse(surveyPacket ? surveyPacket.elements : []);
  if (surveyPacket !== null && edgeCache) {
    await edgeCache.put(censusKey, answer.clone()).catch(() => {});
  }
  return answer;
}

function haversineMeters(aLat, aLon, bLat, bLon) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const halfChord =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(halfChord));
}

function stewardBerth(url) {
  return url.searchParams.get('sector_id');
}

async function surveySector(url, env) {
  const sectorId = stewardBerth(url);
  if (!sectorId) {
    return relayPayload({ error: 'a sector_id is required to fly the survey drone' }, 400);
  }
  const { results } = await env.DB.prepare(
    'SELECT parcel_id, sector_id, player_id, lat, lon, integrity, energy_surplus, claimed_ms ' +
      'FROM parcels WHERE sector_id = ? ORDER BY energy_surplus DESC'
  )
    .bind(sectorId)
    .all();
  return relayPayload({ sector_id: sectorId, parcels: results ?? [] });
}

async function stampClaim(request, env) {
  const papers = await request.json().catch(() => null);
  const REQUIRED_PAPERS = ['sector_id', 'parcel_id', 'player_id', 'lat', 'lon', 'policy_snapshot'];
  if (!papers || REQUIRED_PAPERS.some((field) => papers[field] === undefined || papers[field] === null)) {
    return relayPayload({ error: 'claim papers are incomplete — the registrar turns them away' }, 400);
  }
  const lat = Number(papers.lat);
  const lon = Number(papers.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return relayPayload({ error: 'claim papers must carry a real berth of lat and lon' }, 400);
  }
  const { sector_id: sectorId, parcel_id: parcelId, player_id: playerId } = papers;

  const prior = await env.DB.prepare(
    'SELECT player_id, last_lat, last_lon, last_claim_ms FROM players WHERE player_id = ?'
  )
    .bind(playerId)
    .first();

  if (
    prior &&
    prior.last_claim_ms > 0 &&
    Number.isFinite(prior.last_lat) &&
    Number.isFinite(prior.last_lon)
  ) {
    const nowMs = Date.now();
    const strideMeters = haversineMeters(prior.last_lat, prior.last_lon, lat, lon);
    const elapsedSeconds = Math.max((nowMs - prior.last_claim_ms) / 1000, 0.001);
    if (strideMeters / elapsedSeconds > MAX_STEWARD_SPEED_M_PER_S) {
      return relayPayload(
        {
          error: 'impossible travel — no steward hikes the commons that fast',
          stride_m: Math.round(strideMeters),
          elapsed_s: Math.round(elapsedSeconds),
        },
        422
      );
    }
  }

  const claimMs = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO players (player_id, last_lat, last_lon, last_claim_ms, policy_snapshot) ' +
        'VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(player_id) DO UPDATE SET ' +
        'last_lat = excluded.last_lat, last_lon = excluded.last_lon, ' +
        'last_claim_ms = excluded.last_claim_ms, policy_snapshot = excluded.policy_snapshot'
    ).bind(playerId, lat, lon, claimMs, JSON.stringify(papers.policy_snapshot)),
    env.DB.prepare(
      'INSERT INTO parcels (parcel_id, sector_id, player_id, lat, lon, claimed_ms) ' +
        'VALUES (?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(parcel_id) DO UPDATE SET ' +
        'player_id = excluded.player_id, sector_id = excluded.sector_id, claimed_ms = excluded.claimed_ms'
    ).bind(parcelId, sectorId, playerId, lat, lon, claimMs),
  ]);

  return relayPayload({ ok: true, parcel_id: parcelId, sector_id: sectorId });
}

async function sectorLeaderboard(url, env) {
  const sectorId = stewardBerth(url);
  if (!sectorId) {
    return relayPayload({ error: 'a sector_id is required to read the sector honors board' }, 400);
  }
  const { results } = await env.DB.prepare(
    'SELECT player_id, parcel_id, energy_surplus, claimed_ms ' +
      'FROM parcels WHERE sector_id = ? ORDER BY energy_surplus DESC LIMIT 20'
  )
    .bind(sectorId)
    .all();
  return relayPayload({ sector_id: sectorId, leaderboard: results ?? [] });
}

// --- steward badge relay (cross-device commons ledger) -----------------------------
//
// GET  /api/player?player_id=<id>   read one steward's filed ledger from any device
// POST /api/player                  file/update that same ledger (PC ⇄ iPad continuity)
//
// The charter charters the badge shelves (handle / capital / net_worth /
// incubator_tier / energy_surplus / updated_ms), but a D1 berth chartered before
// this milestone does not carry them. So every badge request first surveys which
// shelves the berth really has, raises the missing ones with the one-shot ALTERs,
// and — when the vault is sealed against schema edits — keeps answering from the
// columns that do exist: the commons clock then rides on last_claim_ms and the
// purse shelves read as zero until the migration lands.

const BADGE_SHELVES = [
  'player_id',
  'handle',
  'capital',
  'net_worth',
  'incubator_tier',
  'energy_surplus',
  'last_lat',
  'last_lon',
  'updated_ms',
];

// each shelf the steward badge needs, with the one-shot ALTER that raises it
const BADGE_MIGRATIONS = [
  { column: 'handle', alter: 'ALTER TABLE players ADD COLUMN handle TEXT' },
  { column: 'capital', alter: 'ALTER TABLE players ADD COLUMN capital REAL NOT NULL DEFAULT 0' },
  { column: 'net_worth', alter: 'ALTER TABLE players ADD COLUMN net_worth REAL NOT NULL DEFAULT 0' },
  { column: 'incubator_tier', alter: 'ALTER TABLE players ADD COLUMN incubator_tier INTEGER NOT NULL DEFAULT 1' },
  { column: 'energy_surplus', alter: 'ALTER TABLE players ADD COLUMN energy_surplus REAL NOT NULL DEFAULT 0' },
  { column: 'updated_ms', alter: 'ALTER TABLE players ADD COLUMN updated_ms INTEGER NOT NULL DEFAULT 0' },
];

// antique claim shelves a berth always carries — they hold the commons clock when
// the ledger never grew an updated_ms column
const CLAIM_CLOCK_SHELVES = ['last_claim_ms', 'chartered_ms'];

function clampIncubatorTier(value) {
  const tier = Number(value);
  if (!Number.isFinite(tier)) return 1;
  return Math.min(5, Math.max(1, Math.round(tier)));
}

function shelfNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

// a filed purse must be a real number — null, true, {} and friends read as NaN
function filedNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? number : Number.NaN;
  }
  return Number.NaN;
}

function trimmedBadgeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// which columns this D1 berth really carries (null when the survey is unsupported,
// in which case the relay assumes the chartered shape)
async function surveyLedgerShelves(db) {
  try {
    const surveyed = await db.prepare('PRAGMA table_info(players)').all();
    const found = new Set((surveyed?.results ?? []).map((column) => column.name));
    return found.size ? found : null;
  } catch {
    return null;
  }
}

// raise the badge shelves a pre-milestone berth is missing, shrugging off both a
// duplicate column (already migrated) and a vault sealed against schema edits
async function ensureLedgerShelves(db) {
  let shelves = await surveyLedgerShelves(db);
  if (!shelves) return null;
  let raisedShelf = false;
  for (const migration of BADGE_MIGRATIONS) {
    if (shelves.has(migration.column)) continue;
    raisedShelf = true;
    try {
      await db.prepare(migration.alter).run();
      shelves.add(migration.column);
    } catch {
      // sealed vault — the badge relay keeps working off the shelves that remain
    }
  }
  if (raisedShelf) {
    const resurveyed = await surveyLedgerShelves(db);
    if (resurveyed) shelves = resurveyed;
  }
  return shelves;
}

function ledgerSelectList(shelves) {
  const columns = BADGE_SHELVES.filter((shelf) => !shelves || shelves.has(shelf));
  for (const shelf of CLAIM_CLOCK_SHELVES) {
    if (shelves && !shelves.has(shelf)) continue;
    if (!columns.includes(shelf)) columns.push(shelf);
  }
  return columns.join(', ');
}

// project a raw ledger row into the badge payload shape: every shelf always
// answers, and a blank/absent updated_ms falls back to the antique claim clock
function projectStewardLedger(row) {
  const filedClock =
    row.updated_ms === null || row.updated_ms === undefined ? 0 : shelfNumber(row.updated_ms);
  const antiqueClock = Math.max(
    shelfNumber(row.last_claim_ms),
    shelfNumber(row.chartered_ms)
  );
  return {
    player_id: String(row.player_id ?? ''),
    handle: typeof row.handle === 'string' ? row.handle : null,
    capital: shelfNumber(row.capital),
    net_worth: shelfNumber(row.net_worth),
    incubator_tier: clampIncubatorTier(row.incubator_tier),
    energy_surplus: shelfNumber(row.energy_surplus),
    last_lat: shelfNumber(row.last_lat),
    last_lon: shelfNumber(row.last_lon),
    updated_ms: filedClock > 0 ? filedClock : antiqueClock,
  };
}

async function readStewardLedger(db, stewardId, shelves) {
  const ledger = await db
    .prepare(`SELECT ${ledgerSelectList(shelves)} FROM players WHERE player_id = ?1`)
    .bind(stewardId)
    .first();
  return ledger ?? null;
}

// GET /api/player?player_id=<id>
async function readStewardBadge(request, env) {
  const stewardId = trimmedBadgeText(new URL(request.url).searchParams.get('player_id'));
  if (!stewardId) return relayPayload({ error: 'player_id required' }, 400);
  if (!env || !env.DB) throw new Error('the relay sails without a D1 commons ledger');

  const shelves = await ensureLedgerShelves(env.DB);
  const row = await readStewardLedger(env.DB, stewardId, shelves);
  if (!row) {
    return relayPayload({ error: 'Steward record not found', player_id: stewardId }, 404);
  }
  return relayPayload({ player: projectStewardLedger(row) });
}

// POST /api/player — file the steward ledger so another device can pick it up
async function fileStewardBadge(request, env) {
  let papers = null;
  try {
    const body = await request.json();
    papers = body && typeof body === 'object' ? body : null;
  } catch {
    papers = null;
  }

  const stewardId = trimmedBadgeText(papers?.player_id);
  const capital = filedNumber(papers?.capital);
  const netWorth = filedNumber(papers?.net_worth);
  if (!papers || !stewardId || !Number.isFinite(capital) || !Number.isFinite(netWorth)) {
    return relayPayload(
      { error: 'claim papers need a steward id with finite capital and net_worth numbers' },
      400
    );
  }

  if (!env || !env.DB) throw new Error('the relay sails without a D1 commons ledger');

  const shelves = await ensureLedgerShelves(env.DB);
  const holds = (shelf) => !shelves || shelves.has(shelf);

  // COALESCE each optional shelf against whatever the berth already filed, so an
  // omitted handle, berth, tier, or surplus never blanks the steward's record
  const filed = await readStewardLedger(env.DB, stewardId, shelves).catch(() => null);
  const carried = (field) => papers[field] !== undefined && papers[field] !== null;
  const keepText = (field, held) => {
    if (!carried(field)) return typeof held === 'string' ? held : null;
    const text = trimmedBadgeText(papers[field]);
    return text || (typeof held === 'string' ? held : null);
  };
  const keepNumber = (field, held) =>
    carried(field) ? shelfNumber(papers[field], shelfNumber(held)) : shelfNumber(held);

  const handle = keepText('handle', filed?.handle);
  const lastLat = keepNumber('last_lat', filed?.last_lat);
  const lastLon = keepNumber('last_lon', filed?.last_lon);
  const energySurplus = keepNumber('energy_surplus', filed?.energy_surplus);
  const incubatorTier = carried('incubator_tier')
    ? clampIncubatorTier(papers.incubator_tier)
    : clampIncubatorTier(filed?.incubator_tier ?? 1);

  // the commons clock only runs forward: a filing never rewinds a steward's stamp
  const commonsClock = Math.max(Date.now(), shelfNumber(filed?.updated_ms));

  const columns = ['player_id'];
  const bindings = [stewardId];
  if (holds('handle')) { columns.push('handle'); bindings.push(handle); }
  if (holds('capital')) { columns.push('capital'); bindings.push(capital); }
  if (holds('net_worth')) { columns.push('net_worth'); bindings.push(netWorth); }
  if (holds('incubator_tier')) { columns.push('incubator_tier'); bindings.push(incubatorTier); }
  if (holds('energy_surplus')) { columns.push('energy_surplus'); bindings.push(energySurplus); }
  if (holds('last_lat')) { columns.push('last_lat'); bindings.push(lastLat); }
  if (holds('last_lon')) { columns.push('last_lon'); bindings.push(lastLon); }
  if (holds('updated_ms')) {
    columns.push('updated_ms');
    bindings.push(commonsClock);
  } else if (holds('last_claim_ms')) {
    // no updated_ms shelf aboard this antique berth — the commons clock rides on
    // the claim ledger so a later badge read still finds the filing stamp
    columns.push('last_claim_ms');
    bindings.push(Math.max(commonsClock, shelfNumber(filed?.last_claim_ms)));
  }

  const placeholders = columns.map((_, index) => `?${index + 1}`).join(', ');
  const assignments = columns
    .filter((column) => column !== 'player_id')
    .map((column) => {
      if (column === 'capital' || column === 'net_worth') return `${column} = excluded.${column}`;
      if (column === 'updated_ms') return 'updated_ms = MAX(players.updated_ms, excluded.updated_ms)';
      if (column === 'last_claim_ms') return 'last_claim_ms = MAX(players.last_claim_ms, excluded.last_claim_ms)';
      return `${column} = COALESCE(excluded.${column}, players.${column})`;
    })
    .join(', ');

  await env.DB
    .prepare(
      `INSERT INTO players (${columns.join(', ')}) VALUES (${placeholders}) ` +
        `ON CONFLICT(player_id) DO UPDATE SET ${assignments}`
    )
    .bind(...bindings)
    .run();

  const persisted = await readStewardLedger(env.DB, stewardId, shelves).catch(() => null);
  const player = projectStewardLedger(
    persisted ?? {
      player_id: stewardId,
      handle,
      capital,
      net_worth: netWorth,
      incubator_tier: incubatorTier,
      energy_surplus: energySurplus,
      last_lat: lastLat,
      last_lon: lastLon,
      updated_ms: commonsClock,
    }
  );
  return relayPayload({ ok: true, player });
}

// every badge route answers JSON and shrugs off a missing vault instead of
// throwing an opaque wall back at the commons console
async function atTheBadgeRelay(handler) {
  try {
    return await handler();
  } catch (error) {
    const fault = (error && error.message) || 'unknown relay fault';
    return relayPayload({ error: `the steward ledger relay stumbled: ${fault}` }, 500);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: GATE_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === '/api/sector') return surveySector(url, env);
    if (url.pathname === '/api/poi' && request.method === 'GET') return flyPoiDrone(url);
    if (url.pathname === '/api/claim' && request.method === 'POST') return stampClaim(request, env);
    if (url.pathname === '/api/leaderboard') return sectorLeaderboard(url, env);
    if (url.pathname === '/api/player' && request.method === 'GET') {
      return atTheBadgeRelay(() => readStewardBadge(request, env));
    }
    if (url.pathname === '/api/player' && request.method === 'POST') {
      return atTheBadgeRelay(() => fileStewardBadge(request, env));
    }
    return relayPayload({ error: 'this relay path is unknown to the commons edge' }, 404);
  },
};
