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

function relayPayload(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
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

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: GATE_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === '/api/sector') return surveySector(url, env);
    if (url.pathname === '/api/claim' && request.method === 'POST') return stampClaim(request, env);
    if (url.pathname === '/api/leaderboard') return sectorLeaderboard(url, env);
    return relayPayload({ error: 'off the survey grid — no relay post at this pathname' }, 404);
  },
};
