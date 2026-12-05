// Steward Badge milestone — the edge relay behind cross-device stewardship.
// The bench ledger is a real in-memory SQLite database wearing the D1
// prepare/bind/first/all/run coat, so the shipped charter, the COALESCE-keeping
// upsert, and the pre-migration fallbacks are exercised with genuine SQL
// semantics instead of a canned row.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../cloudflare/worker.js';

const SURVEY_PLOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readCharter = (relPath) => readFileSync(join(SURVEY_PLOT, relPath), 'utf8');
const LEDGER_CHARTER = readCharter('cloudflare/schema.sql');

// the berth ledger exactly as it was etched before the Steward Badge milestone
const ANTIQUE_LEDGER_CHARTER = `
CREATE TABLE players (
  player_id TEXT PRIMARY KEY,
  last_lat REAL NOT NULL DEFAULT 0,
  last_lon REAL NOT NULL DEFAULT 0,
  last_claim_ms INTEGER NOT NULL DEFAULT 0,
  policy_snapshot TEXT NOT NULL DEFAULT '{}',
  chartered_ms INTEGER NOT NULL DEFAULT 0
);
`;

const LEDGER_ROUTE = 'https://relay.bohogic.example/api/player';
const BADGE_FIELDS = [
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

// --- a bench D1 with real SQL semantics ------------------------------------------

function forgeCommonsLedger({ charter = LEDGER_CHARTER, sealSchemaEdits = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(charter);
  const queries = [];

  const env = {
    DB: {
      prepare(sql) {
        if (sealSchemaEdits && /^\s*(alter|create|drop)\b/i.test(sql)) {
          throw new Error('the berth ledger vault is sealed against schema edits');
        }
        const statement = db.prepare(sql);
        const entry = { sql, params: [] };
        queries.push(entry);
        const handle = {
          sql,
          bind(...params) {
            entry.params = params;
            return handle;
          },
          async first() {
            return statement.get(...entry.params) ?? null;
          },
          async all() {
            return { results: statement.all(...entry.params) };
          },
          async run() {
            const receipt = statement.run(...entry.params);
            return { success: true, meta: { changes: Number(receipt.changes) } };
          },
        };
        return handle;
      },
      async batch(statements) {
        for (const statement of statements) await statement.run?.();
        return { success: true, results: [] };
      },
    },
  };

  return { db, env, queries };
}

function ledgerColumns(db) {
  return db
    .prepare('PRAGMA table_info(players)')
    .all()
    .map((column) => column.name);
}

function seatSteward(db, steward) {
  const available = ledgerColumns(db);
  const etched = Object.entries(steward).filter(([key]) => available.includes(key));
  db.prepare(
    `INSERT INTO players (${etched.map(([key]) => key).join(', ')}) ` +
      `VALUES (${etched.map(() => '?').join(', ')})`
  ).run(...etched.map(([, value]) => value));
}

function harvestStewardRow(db, playerId) {
  return db.prepare('SELECT * FROM players WHERE player_id = ?').get(playerId);
}

function countStewards(db) {
  return Number(db.prepare('SELECT COUNT(*) AS total FROM players').get().total);
}

async function raiseLedgerRequest(env, { method = 'GET', url = LEDGER_ROUTE, body } = {}) {
  const init = { method };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const response = await worker.fetch(new Request(url, init), env, { waitUntil() {} });
  const payload = response.status === 204 ? null : await response.json();
  return { status: response.status, body: payload, headers: response.headers };
}

const lookupLedger = (env, playerId) =>
  raiseLedgerRequest(env, {
    url: `${LEDGER_ROUTE}?player_id=${encodeURIComponent(playerId)}`,
  });

const fileLedger = (env, body) => raiseLedgerRequest(env, { method: 'POST', body });

const CEDAR_LEDGER = {
  player_id: 'steward-a1b2c3',
  handle: 'Cedar',
  capital: 3120.5,
  net_worth: 4400.25,
  incubator_tier: 3,
  energy_surplus: 21.5,
  last_lat: 30.355,
  last_lon: -97.975,
  updated_ms: 1700000000000,
};

// --- the charter itself ----------------------------------------------------------

test('the shipped charter etches the steward ledger shelves the badge reads back', () => {
  assert.match(LEDGER_CHARTER, /create table\s+(?:if\s+not\s+exists\s+)?players/i);
  assert.match(LEDGER_CHARTER, /net_worth\s+REAL\s+NOT NULL\s+DEFAULT 0/i);
  assert.match(LEDGER_CHARTER, /incubator_tier\s+INTEGER\s+NOT NULL\s+DEFAULT 1/i);
  assert.match(LEDGER_CHARTER, /updated_ms\s+INTEGER\s+NOT NULL/i);
  assert.match(LEDGER_CHARTER, /energy_surplus\s+REAL\s+NOT NULL\s+DEFAULT 0/i);
  assert.match(LEDGER_CHARTER, /handle\s+TEXT/i);

  const { db } = forgeCommonsLedger();
  for (const field of BADGE_FIELDS) {
    assert.ok(ledgerColumns(db).includes(field), `the charter is missing ${field}`);
  }
  // the claim deed still has its shelves, so the parcel path never regresses
  for (const shelf of ['last_claim_ms', 'policy_snapshot', 'chartered_ms']) {
    assert.ok(ledgerColumns(db).includes(shelf), `the charter dropped the claim shelf ${shelf}`);
  }
});

// --- GET /api/player -------------------------------------------------------------

test('a badge lookup without a steward id is rebuked before the ledger opens', async () => {
  const { env, queries } = forgeCommonsLedger();

  const bare = await raiseLedgerRequest(env);
  assert.equal(bare.status, 400);
  assert.equal(bare.body.error, 'player_id required');

  const blank = await raiseLedgerRequest(env, { url: `${LEDGER_ROUTE}?player_id=` });
  assert.equal(blank.status, 400);
  assert.equal(blank.body.error, 'player_id required');

  const whitespace = await raiseLedgerRequest(env, { url: `${LEDGER_ROUTE}?player_id=%20%20` });
  assert.equal(whitespace.status, 400);
  assert.equal(queries.length, 0, 'a rebuked lookup must not touch the ledger');
});

test('an unknown steward id answers as a missing record, not a silent zero', async () => {
  const { env } = forgeCommonsLedger();
  const answer = await lookupLedger(env, 'steward-nobody');
  assert.equal(answer.status, 404);
  assert.equal(answer.body.error, 'Steward record not found');
  assert.equal(answer.body.player_id, 'steward-nobody');
  assert.equal(answer.body.player, undefined);
});

test('a filed steward ledger comes back whole across the badge relay', async () => {
  const { env, db } = forgeCommonsLedger();
  seatSteward(db, CEDAR_LEDGER);

  const answer = await lookupLedger(env, CEDAR_LEDGER.player_id);
  assert.equal(answer.status, 200);
  assert.deepEqual(Object.keys(answer.body.player).sort(), [...BADGE_FIELDS].sort());
  assert.equal(answer.body.player.player_id, 'steward-a1b2c3');
  assert.equal(answer.body.player.handle, 'Cedar');
  assert.equal(answer.body.player.capital, 3120.5);
  assert.equal(answer.body.player.net_worth, 4400.25);
  assert.equal(answer.body.player.incubator_tier, 3);
  assert.equal(answer.body.player.energy_surplus, 21.5);
  assert.equal(answer.body.player.last_lat, 30.355);
  assert.equal(answer.body.player.last_lon, -97.975);
  assert.equal(answer.body.player.updated_ms, 1700000000000);
});

test('the badge relay answers with a commons-wide CORS window', async () => {
  const { env, db } = forgeCommonsLedger();
  seatSteward(db, CEDAR_LEDGER);

  const answer = await lookupLedger(env, CEDAR_LEDGER.player_id);
  assert.equal(answer.headers.get('access-control-allow-origin'), '*');

  const filed = await fileLedger(env, {
    player_id: 'steward-window',
    capital: 10,
    net_worth: 10,
  });
  assert.equal(filed.headers.get('access-control-allow-origin'), '*');

  const preflight = await worker.fetch(
    new Request(LEDGER_ROUTE, { method: 'OPTIONS' }),
    env,
    { waitUntil() {} }
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
});

// --- POST /api/player ------------------------------------------------------------

test('the badge relay files a new steward ledger and reads it back', async () => {
  const { env, db } = forgeCommonsLedger();

  const filed = await fileLedger(env, {
    player_id: 'steward-ipad',
    handle: 'Juniper',
    capital: 980.25,
    net_worth: 2610,
    incubator_tier: 2,
    energy_surplus: 4.5,
    last_lat: 30.2618,
    last_lon: -97.7357,
  });

  assert.equal(filed.status, 200);
  assert.equal(filed.body.ok, true);
  assert.deepEqual(Object.keys(filed.body.player).sort(), [...BADGE_FIELDS].sort());
  assert.equal(filed.body.player.player_id, 'steward-ipad');
  assert.equal(filed.body.player.handle, 'Juniper');
  assert.equal(filed.body.player.capital, 980.25);
  assert.equal(filed.body.player.net_worth, 2610);
  assert.equal(filed.body.player.incubator_tier, 2);
  assert.equal(filed.body.player.energy_surplus, 4.5);
  assert.equal(countStewards(db), 1);

  const answer = await lookupLedger(env, 'steward-ipad');
  assert.equal(answer.status, 200);
  assert.equal(answer.body.player.net_worth, 2610);
  assert.equal(answer.body.player.incubator_tier, 2);
});

test('refiling the same steward updates the berth instead of forking it', async () => {
  const { env, db } = forgeCommonsLedger();
  seatSteward(db, CEDAR_LEDGER);

  const filed = await fileLedger(env, {
    player_id: CEDAR_LEDGER.player_id,
    handle: 'Cedar',
    capital: 5120,
    net_worth: 7400,
    incubator_tier: 4,
    energy_surplus: 30,
  });

  assert.equal(filed.status, 200);
  assert.equal(countStewards(db), 1, 'the steward must stay on one row');
  assert.equal(filed.body.player.capital, 5120);
  assert.equal(filed.body.player.net_worth, 7400);
  assert.equal(filed.body.player.incubator_tier, 4);
  assert.equal(harvestStewardRow(db, CEDAR_LEDGER.player_id).net_worth, 7400);
});

test('the incubator tier is clamped onto the five charter rungs', async () => {
  const probes = [
    [0, 1],
    [-4, 1],
    [5, 5],
    [9, 5],
    [2.6, 3],
  ];

  for (const [tier, rung] of probes) {
    const { env } = forgeCommonsLedger();
    const filed = await fileLedger(env, {
      player_id: `steward-tier-${tier}`,
      capital: 100,
      net_worth: 100,
      incubator_tier: tier,
    });
    assert.equal(filed.status, 200);
    assert.equal(filed.body.player.incubator_tier, rung, `tier ${tier} should land on rung ${rung}`);
    assert.ok(
      Number.isInteger(filed.body.player.incubator_tier) &&
        filed.body.player.incubator_tier >= 1 &&
        filed.body.player.incubator_tier <= 5,
      'the tier must stay an integer between 1 and 5'
    );
  }
});

test('an omitted handle and berth keep what the ledger already held', async () => {
  const { env, db } = forgeCommonsLedger();
  seatSteward(db, CEDAR_LEDGER);

  const filed = await fileLedger(env, {
    player_id: CEDAR_LEDGER.player_id,
    capital: 4000,
    net_worth: 5000,
  });

  assert.equal(filed.status, 200);
  assert.equal(filed.body.player.handle, 'Cedar');
  assert.equal(filed.body.player.last_lat, 30.355);
  assert.equal(filed.body.player.last_lon, -97.975);
  assert.equal(filed.body.player.energy_surplus, 21.5);
  assert.equal(harvestStewardRow(db, CEDAR_LEDGER.player_id).last_lon, -97.975);
});

test('an omitted incubator tier keeps the rung the steward already reached', async () => {
  const { env, db } = forgeCommonsLedger();
  seatSteward(db, CEDAR_LEDGER);

  const filed = await fileLedger(env, {
    player_id: CEDAR_LEDGER.player_id,
    capital: 120,
    net_worth: 900,
  });

  assert.equal(filed.status, 200);
  assert.equal(filed.body.player.incubator_tier, CEDAR_LEDGER.incubator_tier);
});

test('the badge relay refuses an unreadable steward ledger', async () => {
  const rebukes = [
    { player_id: '', capital: 10, net_worth: 10 },
    { player_id: '   ', capital: 10, net_worth: 10 },
    { player_id: 42, capital: 10, net_worth: 10 },
    { player_id: 'steward-broke', capital: 'lots of acorns', net_worth: 10 },
    { player_id: 'steward-broke', capital: 10 },
    { player_id: 'steward-broke', capital: Number.NaN, net_worth: 10 },
    { player_id: 'steward-broke', capital: 10, net_worth: 'sunlight' },
    { capital: 10, net_worth: 10 },
  ];

  for (const payload of rebukes) {
    const { env, db } = forgeCommonsLedger();
    const filed = await fileLedger(env, payload);
    assert.equal(filed.status, 400, `${JSON.stringify(payload)} should be rebuked`);
    assert.equal(typeof filed.body.error, 'string');
    assert.ok(filed.body.error.length > 0);
    assert.equal(countStewards(db), 0, 'a rebuked filing must not etch a berth');
  }

  const { env, db } = forgeCommonsLedger();
  const garbled = await fileLedger(env, 'this json is a knot, not a ledger');
  assert.equal(garbled.status, 400);
  assert.equal(typeof garbled.body.error, 'string');
  assert.equal(countStewards(db), 0);
});

test('a filed ledger stamps the commons clock forward', async () => {
  const { env, db } = forgeCommonsLedger();
  seatSteward(db, CEDAR_LEDGER);

  const filed = await fileLedger(env, {
    player_id: CEDAR_LEDGER.player_id,
    capital: 3200,
    net_worth: 4500,
  });

  assert.equal(filed.status, 200);
  assert.ok(Number.isFinite(filed.body.player.updated_ms));
  assert.ok(
    filed.body.player.updated_ms >= CEDAR_LEDGER.updated_ms,
    'the badge relay must never rewind the steward clock'
  );
  assert.ok(filed.body.player.updated_ms <= Date.now());
});

// --- pre-migration ledgers --------------------------------------------------------

test('a berth ledger etched before the badge milestone migrates on read', async () => {
  const { env, db, queries } = forgeCommonsLedger({ charter: ANTIQUE_LEDGER_CHARTER });
  seatSteward(db, {
    player_id: 'steward-antique',
    last_lat: 30.35,
    last_lon: -97.97,
    last_claim_ms: 1600000000000,
    chartered_ms: 1500000000000,
  });

  const answer = await lookupLedger(env, 'steward-antique');
  assert.equal(answer.status, 200);
  assert.equal(answer.body.player.player_id, 'steward-antique');
  assert.equal(answer.body.player.capital, 0);
  assert.equal(answer.body.player.net_worth, 0);
  assert.equal(answer.body.player.incubator_tier, 1);
  assert.equal(answer.body.player.energy_surplus, 0);
  assert.equal(answer.body.player.last_lon, -97.97);
  assert.equal(answer.body.player.updated_ms, 1600000000000);

  for (const shelf of ['net_worth', 'incubator_tier', 'energy_surplus', 'updated_ms']) {
    assert.ok(ledgerColumns(db).includes(shelf), `the missing shelf ${shelf} was never etched`);
  }
  assert.ok(
    queries.some((entry) => /^\s*alter table players add column net_worth/i.test(entry.sql)),
    'the relay should etch the missing ledger shelves instead of only failing around them'
  );

  const again = await lookupLedger(env, 'steward-antique');
  assert.equal(again.status, 200, 'the migrated ledger answers cleanly the next time round');
});

test('a vault sealed against schema edits still reads the antique berth ledger', async () => {
  const { env, db } = forgeCommonsLedger({
    charter: ANTIQUE_LEDGER_CHARTER,
    sealSchemaEdits: true,
  });
  seatSteward(db, {
    player_id: 'steward-sealed',
    last_lat: 29.4241,
    last_lon: -98.4936,
    last_claim_ms: 0,
    chartered_ms: 1400000000000,
  });

  const answer = await lookupLedger(env, 'steward-sealed');
  assert.equal(answer.status, 200);
  assert.equal(answer.body.player.player_id, 'steward-sealed');
  assert.equal(answer.body.player.net_worth, 0);
  assert.equal(answer.body.player.incubator_tier, 1);
  assert.equal(answer.body.player.last_lat, 29.4241);
  assert.equal(answer.body.player.updated_ms, 1400000000000);

  const missing = await lookupLedger(env, 'steward-ghost');
  assert.equal(missing.status, 404);
});

test('a vault sealed against schema edits still accepts a steward ledger filing', async () => {
  const { env, db } = forgeCommonsLedger({
    charter: ANTIQUE_LEDGER_CHARTER,
    sealSchemaEdits: true,
  });
  seatSteward(db, {
    player_id: 'steward-sealed',
    last_lat: 29.4241,
    last_lon: -98.4936,
    last_claim_ms: 0,
    chartered_ms: 1400000000000,
  });

  const filed = await fileLedger(env, {
    player_id: 'steward-sealed',
    handle: 'Sedgwick',
    capital: 4200,
    net_worth: 9100,
    incubator_tier: 5,
    last_lat: 29.43,
    last_lon: -98.5,
  });

  assert.equal(filed.status, 200);
  assert.equal(filed.body.ok, true);
  const row = harvestStewardRow(db, 'steward-sealed');
  assert.equal(Number(row.last_lon), -98.5);
  assert.ok(Number(row.last_claim_ms) >= 1400000000000);
});

// --- the neighbours already on the wire -------------------------------------------

test('unmapped relay paths still answer as json, not as html', async () => {
  const { env } = forgeCommonsLedger();
  const answer = await raiseLedgerRequest(env, {
    url: 'https://relay.bohogic.example/api/narnia',
  });
  assert.equal(answer.status, 404);
  assert.equal(answer.body.error, 'this relay path is unknown to the commons edge');
});

test('a badge relay route without a ledger database is rebuked, not thrown', async () => {
  const response = await worker.fetch(
    new Request(`${LEDGER_ROUTE}?player_id=steward-orphan`),
    {},
    { waitUntil() {} }
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(typeof body.error, 'string');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
});
