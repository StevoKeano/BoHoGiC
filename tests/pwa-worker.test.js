import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../cloudflare/worker.js';

const surveyPlot = join(dirname(fileURLToPath(import.meta.url)), '..');
const readCharter = (relPath) => readFileSync(join(surveyPlot, relPath), 'utf8');

// ---------------------------------------------------------------------------
// PWA charter — manifest.json
// ---------------------------------------------------------------------------

test('manifest.json charters the console as an installable standalone kit', () => {
  const charter = JSON.parse(readCharter('manifest.json'));
  assert.equal(charter.name, 'BoHoGiC');
  assert.equal(charter.short_name, 'BoHoGiC');
  assert.equal(charter.display, 'standalone');
  assert.equal(charter.start_url, './index.html');
  assert.ok(Array.isArray(charter.icons) && charter.icons.length > 0, 'icons must not be empty');
  assert.ok(
    charter.icons.some((icon) => icon.src === './icon.svg'),
    'icons should point at ./icon.svg'
  );
});

// ---------------------------------------------------------------------------
// canopy courier — sw.js service worker
// ---------------------------------------------------------------------------

const SHELL_CARGO = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './icon.svg',
  './src/app.js',
  './src/sim-engine.js',
  './src/api-client.js',
  './src/audio-synth.js',
  './src/spatial-3d.js',
  './src/spatial.js',
];

const LIVE_RELAY_ROUTES = ['/api/', 'overpass', 'open-meteo', 'photon', 'nominatim'];

test('sw.js declares a versioned cache and pre-carries the full shell cargo', () => {
  const courierSource = readCharter('sw.js');
  const cacheNameMatch = /CACHE_NAME\s*=\s*['"](bohogic-shell-v\d+)['"]/.exec(courierSource);
  assert.ok(cacheNameMatch, 'sw.js should define CACHE_NAME as "bohogic-shell-vN"');
  assert.equal(
    cacheNameMatch[1],
    'bohogic-shell-v15',
    'the purchase cost popup milestone must charter bohogic-shell-v15 so deployed browsers drop the old shell cargo'
  );
  for (const cargo of SHELL_CARGO) {
    assert.ok(courierSource.includes(cargo), `shell cargo ${cargo} missing from sw.js`);
  }
  for (const relay of LIVE_RELAY_ROUTES) {
    assert.ok(courierSource.includes(relay), `live relay route ${relay} missing from sw.js`);
  }

  const bench = harnessCanopyCourier();
  const waits = [];
  bench.listeners.install({ waitUntil: (p) => waits.push(p) });
  return Promise.all(waits).then(() => {
    assert.deepEqual(bench.addedToShell, SHELL_CARGO, 'install should pre-cache the shell cargo');
    assert.ok(bench.openedCaches.includes(cacheNameMatch[1]));
  });
});

test('sw.js sweeps stale caches aside on activate', async () => {
  const courierSource = readCharter('sw.js');
  const cacheName = /CACHE_NAME\s*=\s*['"]([^'"]+)['"]/.exec(courierSource)[1];
  const bench = harnessCanopyCourier();
  bench.keysResult = ['bohogic-shell-v0', cacheName];
  const waits = [];
  bench.listeners.activate({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.ok(bench.deletedCaches.includes('bohogic-shell-v0'), 'old caches should be swept');
  assert.ok(!bench.deletedCaches.includes(cacheName), 'the current cache must survive the sweep');
});

test('sw.js rides network-first on live terrain relays even when a stale copy sits in cache', async () => {
  const bench = harnessCanopyCourier();
  const stale = { status: 200, ok: true, stale: true, clone: () => stale };
  const liveSectorUrl = 'https://bohogic.example/api/sector?sector_id=30.355_-97.975';
  const liveOverpassUrl = 'https://overpass-api.de/api/interpreter?data=out';
  bench.cacheStore.set(liveSectorUrl, stale);
  bench.cacheStore.set(liveOverpassUrl, stale);

  const sectorResponse = await bench.dispatchFetch(liveSectorUrl);
  assert.equal(sectorResponse, bench.networkResponse, 'network beats the stale cache copy');
  assert.equal(bench.fetchCalls.length, 1, 'network-first should hit the relay once');

  const overpassResponse = await bench.dispatchFetch(liveOverpassUrl);
  assert.equal(overpassResponse, bench.networkResponse);
  assert.equal(bench.fetchCalls.length, 2, 'overpass relays ride network-first too');
});

test('sw.js serves static shell cargo cache-first without touching the wire', async () => {
  const bench = harnessCanopyCourier();
  const cached = { status: 200, ok: true, cached: true, clone: () => cached };
  bench.cacheStore.set('https://bohogic.example/styles.css', cached);
  const served = await bench.dispatchFetch('https://bohogic.example/styles.css');
  assert.equal(served, cached, 'the cached shell copy should win');
  assert.equal(bench.fetchCalls.length, 0, 'cache-first should not touch the network on a hit');
});

function harnessCanopyCourier() {
  const source = readCharter('sw.js');
  const listeners = {};
  const fetchCalls = [];
  const cacheStore = new Map();
  const openedCaches = [];
  const deletedCaches = [];
  const state = { addedToShell: null, keysResult: [] };

  const networkResponse = { status: 200, ok: true, live: true, clone: () => networkResponse };

  const cacheHandle = {
    addAll: async (paths) => {
      state.addedToShell = paths;
    },
    put: async (request, response) => {
      cacheStore.set(String(request.url ?? request), response);
    },
  };

  const caches = {
    open: async (name) => {
      openedCaches.push(name);
      return cacheHandle;
    },
    match: async (request) => cacheStore.get(String(request.url ?? request)),
    keys: async () => state.keysResult,
    delete: async (name) => {
      deletedCaches.push(name);
      return true;
    },
  };

  const fetchMock = (request) => {
    fetchCalls.push(request);
    return Promise.resolve(networkResponse);
  };

  const self = {
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };

  new Function('self', 'caches', 'fetch', source)(self, caches, fetchMock);

  const dispatchFetch = (url, method = 'GET') => {
    let responded;
    listeners.fetch({
      request: { url, method },
      respondWith: (p) => {
        responded = p;
      },
    });
    return responded;
  };

  return {
    listeners,
    fetchCalls,
    cacheStore,
    openedCaches,
    deletedCaches,
    networkResponse,
    dispatchFetch,
    get addedToShell() {
      return state.addedToShell;
    },
    set keysResult(names) {
      state.keysResult = names;
    },
  };
}

// ---------------------------------------------------------------------------
// D1 charter — cloudflare/schema.sql
// ---------------------------------------------------------------------------

test('schema.sql charters the players and parcels ledgers with a sector index', () => {
  const schema = readCharter('cloudflare/schema.sql');
  assert.match(schema, /create table\s+(if not exists\s+)?players\b/i);
  assert.match(schema, /create table\s+(if not exists\s+)?parcels\b/i);
  assert.match(
    schema,
    /create index\s+(if not exists\s+)?idx_parcels_sector\s+on\s+parcels\s*\(\s*sector_id\s*\)\s*;/i
  );
});

// ---------------------------------------------------------------------------
// edge relay — cloudflare/worker.js
// ---------------------------------------------------------------------------

function makeCommonsLedger({ playerRow = null, parcelRows = [] } = {}) {
  const prepared = [];
  const batchedStatements = [];
  const directRuns = [];

  const db = {
    prepare(sql) {
      const statement = {
        sql,
        params: [],
        bind(...params) {
          statement.params.push(...params);
          return statement;
        },
        async first() {
          return /from players/i.test(sql) ? playerRow : null;
        },
        async all() {
          return { results: /from parcels/i.test(sql) ? parcelRows : [] };
        },
        async run() {
          directRuns.push({ sql, params: [...statement.params] });
          return { success: true, meta: {} };
        },
      };
      prepared.push(statement);
      return statement;
    },
    async batch(statements) {
      batchedStatements.push(statements.map((s) => ({ sql: s.sql, params: [...s.params] })));
      return statements.map(() => ({ success: true, meta: {} }));
    },
  };

  return { DB: db, prepared, batchedStatements, directRuns };
}

const SAMPLE_PARCELS = [
  { parcel_id: 'parcel-a', player_id: 'steward-1', lat: 30.355, lon: -97.975, energy_surplus: 42 },
  { parcel_id: 'parcel-b', player_id: 'steward-2', lat: 30.356, lon: -97.974, energy_surplus: 17 },
];

test('the edge relay answers CORS preflight with a 204 open gate', async () => {
  const ledger = makeCommonsLedger();
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/sector', { method: 'OPTIONS' }),
    ledger
  );
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(ledger.prepared.length, 0, 'preflight should never touch the ledger');
});

test('GET /api/sector demands a sector_id before the survey drone lifts off', async () => {
  const ledger = makeCommonsLedger();
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/sector'),
    ledger
  );
  assert.equal(response.status, 400);
  assert.equal(ledger.prepared.length, 0, 'no survey should run without a sector_id');
});

test('GET /api/sector walks the indexed sector lane, never a full-table scan', async () => {
  const ledger = makeCommonsLedger({ parcelRows: SAMPLE_PARCELS });
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/sector?sector_id=30.355_-97.975'),
    ledger
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sector_id, '30.355_-97.975');
  assert.deepEqual(body.parcels, SAMPLE_PARCELS);

  const parcelQueries = ledger.prepared.filter((s) => /from parcels/i.test(s.sql));
  assert.ok(parcelQueries.length >= 1, 'the survey should query the parcels ledger');
  for (const query of parcelQueries) {
    assert.match(query.sql, /where sector_id = \?/i, 'sector lookups must stay parameterized');
    assert.ok(
      query.params.includes('30.355_-97.975'),
      'the sector_id must be bound, not interpolated'
    );
  }
});

test('POST /api/claim rejects malformed claim papers with a 400', async () => {
  const ledger = makeCommonsLedger();
  const incomplete = { sector_id: '30.355_-97.975', parcel_id: 'parcel-a', player_id: 'steward-1' };
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/claim', {
      method: 'POST',
      body: JSON.stringify(incomplete),
    }),
    ledger
  );
  assert.equal(response.status, 400);
  assert.equal(ledger.batchedStatements.length, 0, 'malformed papers must not commit to the ledger');
});

test('POST /api/claim catches impossible steward teleporting with a 422', async () => {
  const ledger = makeCommonsLedger({
    playerRow: {
      player_id: 'steward-1',
      last_lat: 30.455,
      last_lon: -97.975,
      last_claim_ms: Date.now() - 2000,
    },
  });
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/claim', {
      method: 'POST',
      body: JSON.stringify({
        sector_id: '30.355_-97.975',
        parcel_id: 'parcel-a',
        player_id: 'steward-1',
        lat: 30.355,
        lon: -97.975,
        policy_snapshot: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0.05 },
      }),
    }),
    ledger
  );
  assert.equal(response.status, 422, 'a 0.1 degree jump in 2 seconds outpaces any hiking steward');
  assert.equal(ledger.batchedStatements.length, 0, 'teleporting claims must never commit');
});

test('POST /api/claim commits players and parcels atomically through the ledger batch', async () => {
  const ledger = makeCommonsLedger({
    playerRow: {
      player_id: 'steward-1',
      last_lat: 30.355,
      last_lon: -97.975,
      last_claim_ms: Date.now() - 100000,
    },
  });
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/claim', {
      method: 'POST',
      body: JSON.stringify({
        sector_id: '30.355_-97.975',
        parcel_id: 'parcel-a',
        player_id: 'steward-1',
        lat: 30.3551,
        lon: -97.9749,
        policy_snapshot: { priceCapStrictness: 0.1, permitStrictness: 0, redistributionRate: 0.05 },
      }),
    }),
    ledger
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { ok: true, parcel_id: 'parcel-a', sector_id: '30.355_-97.975' });

  assert.equal(ledger.batchedStatements.length, 1, 'the claim should commit in one atomic batch');
  const statements = ledger.batchedStatements[0];
  assert.equal(statements.length, 2, 'the batch should upsert the player berth and the parcel');
  assert.match(statements[0].sql, /players/i);
  assert.match(statements[1].sql, /parcels/i);
  for (const statement of statements) {
    assert.ok(statement.params.length >= 5, 'ledger writes must stay parameterized');
  }
  assert.equal(ledger.directRuns.length, 0, 'no ledger write should bypass the batch');
});

test('GET /api/leaderboard ranks the sector by energy surplus, parameterized and capped at 20', async () => {
  const ledger = makeCommonsLedger({ parcelRows: SAMPLE_PARCELS });
  const response = await worker.fetch(
    new Request('https://relay.bohogic.example/api/leaderboard?sector_id=30.355_-97.975'),
    ledger
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sector_id, '30.355_-97.975');
  assert.deepEqual(body.leaderboard, SAMPLE_PARCELS);

  const queries = ledger.prepared.filter((s) => /from parcels/i.test(s.sql));
  assert.ok(queries.length >= 1);
  for (const query of queries) {
    assert.match(query.sql, /where sector_id = \?/i);
    assert.match(query.sql, /order by energy_surplus desc/i);
    assert.match(query.sql, /limit 20/i);
    assert.ok(query.params.includes('30.355_-97.975'));
  }
});

// ---------------------------------------------------------------------------
// POI drone — GET /api/poi (Overpass proxy with mirror failover + edge cache)
// ---------------------------------------------------------------------------

const SAMPLE_POI_ELEMENTS = [
  { type: 'node', id: 101, lat: 30.3561, lon: -97.9711, tags: { leisure: 'park' } },
  { type: 'way', id: 202, center: { lat: 30.3556, lon: -97.9716 }, tags: { power: 'substation' } },
  { type: 'node', id: 303, lat: 30.3551, lon: -97.9701, tags: { amenity: 'cafe' } },
  { type: 'node', id: 404, lat: 30.3566, lon: -97.9726, tags: { shop: 'hardware' } },
];

const POI_URL = 'https://relay.bohogic.example/api/poi?lat=30.355&lon=-97.975';

function overpassCensusReply(elements, status = 200) {
  return () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ elements }),
  });
}

function overpassBalkReply(status) {
  return () => ({ ok: false, status, json: async () => ({}) });
}

function overpassDarkReply() {
  return () => {
    throw new Error('the survey relay refused the drone');
  };
}

// stubs the edge's upstream wire (and optionally its cache) so the worker's
// Overpass survey can be reheared without leaving the survey bench
function makeUpstreamBench(rules, { cache = null } = {}) {
  const calls = [];
  const fetchMock = async (reqUrl, init) => {
    calls.push({ url: String(reqUrl), init });
    for (const rule of rules) {
      if (String(reqUrl).includes(rule.fragment)) return rule.reply(reqUrl, init);
    }
    throw new Error(`unmatched upstream probe: ${reqUrl}`);
  };
  const previousFetch = globalThis.fetch;
  const hadCaches = 'caches' in globalThis;
  const previousCaches = globalThis.caches;
  globalThis.fetch = fetchMock;
  if (cache) globalThis.caches = { default: cache };
  return {
    calls,
    probe: (url) => worker.fetch(new Request(url), makeCommonsLedger()),
    restore() {
      globalThis.fetch = previousFetch;
      if (hadCaches) globalThis.caches = previousCaches;
      else delete globalThis.caches;
    },
  };
}

function makeEdgeCache() {
  const store = new Map();
  const puts = [];
  const cache = {
    async match(request) {
      return store.get(String(request.url)) ?? null;
    },
    async put(request, response) {
      puts.push({ key: String(request.url), response });
      store.set(String(request.url), response);
    },
  };
  return { cache, puts, store };
}

test('GET /api/poi demands a real berth of lat and lon before the drone lifts off', async () => {
  const bench = makeUpstreamBench([
    { fragment: 'overpass-api.de', reply: overpassCensusReply(SAMPLE_POI_ELEMENTS) },
  ]);
  try {
    for (const url of [
      'https://relay.bohogic.example/api/poi',
      'https://relay.bohogic.example/api/poi?lat=30.355',
      'https://relay.bohogic.example/api/poi?lon=-97.975',
      'https://relay.bohogic.example/api/poi?lat=dusk&lon=-97.975',
    ]) {
      const response = await bench.probe(url);
      assert.equal(response.status, 400, `${url} must be turned away with a 400`);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    }
    assert.equal(bench.calls.length, 0, 'an invalid berth must never fly the Overpass drone');
  } finally {
    bench.restore();
  }
});

test('GET /api/poi flies a four-tag census as a form-encoded Overpass post', async () => {
  const bench = makeUpstreamBench([
    { fragment: 'overpass-api.de', reply: overpassCensusReply(SAMPLE_POI_ELEMENTS) },
  ]);
  try {
    const response = await bench.probe(POI_URL);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    const body = await response.json();
    assert.deepEqual(body, { elements: SAMPLE_POI_ELEMENTS });

    assert.equal(bench.calls.length, 1, 'the drone should survey once off the primary mirror');
    const probe = bench.calls[0];
    assert.ok(probe.url.startsWith('https://overpass-api.de/api/interpreter'));
    assert.equal(probe.init.method, 'POST', 'Overpass surveys ride a form-encoded post');
    assert.match(
      probe.init.headers['Content-Type'],
      /^application\/x-www-form-urlencoded/,
      'the census must ride a standard form-encoded post'
    );
    assert.ok(
      String(probe.init.body).startsWith('data='),
      'the survey query must ride the data= form field'
    );
    const census = decodeURIComponent(String(probe.init.body).replace(/^data=/, ''));
    assert.match(census, /"leisure"="park"/);
    assert.match(census, /"power"="substation"/);
    assert.match(census, /"amenity"="cafe"/);
    assert.match(census, /"shop"="hardware"/);
    assert.match(census, /around:600,30\.355,-97\.975/);
    assert.match(census, /out center/);
  } finally {
    bench.restore();
  }
});

test('GET /api/poi fails over to the kumi mirror when the primary mirror balks', async () => {
  const bench = makeUpstreamBench([
    { fragment: 'overpass-api.de', reply: overpassBalkReply(429) },
    { fragment: 'overpass.kumi.systems', reply: overpassCensusReply(SAMPLE_POI_ELEMENTS) },
  ]);
  try {
    const response = await bench.probe(POI_URL);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.elements, SAMPLE_POI_ELEMENTS);
    assert.equal(bench.calls.length, 2, 'both mirrors should be probed on failover');
    assert.ok(bench.calls[0].url.startsWith('https://overpass-api.de/api/interpreter'));
    assert.ok(bench.calls[1].url.startsWith('https://overpass.kumi.systems/api/interpreter'));
  } finally {
    bench.restore();
  }
});

test('GET /api/poi fails over when the primary mirror outright rejects the drone', async () => {
  const bench = makeUpstreamBench([
    { fragment: 'overpass-api.de', reply: overpassDarkReply() },
    { fragment: 'overpass.kumi.systems', reply: overpassCensusReply(SAMPLE_POI_ELEMENTS) },
  ]);
  try {
    const response = await bench.probe(POI_URL);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.elements, SAMPLE_POI_ELEMENTS);
    assert.equal(bench.calls.length, 2);
    assert.ok(bench.calls[1].url.startsWith('https://overpass.kumi.systems/api/interpreter'));
  } finally {
    bench.restore();
  }
});

test('GET /api/poi returns an empty census with a 200 when both mirrors run dark', async () => {
  const bench = makeUpstreamBench([
    { fragment: 'overpass-api.de', reply: overpassBalkReply(500) },
    { fragment: 'overpass.kumi.systems', reply: overpassDarkReply() },
  ]);
  try {
    const response = await bench.probe(POI_URL);
    assert.equal(response.status, 200, 'the relay never strands the console with an error status');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    const body = await response.json();
    assert.deepEqual(body, { elements: [] });
    assert.equal(bench.calls.length, 2, 'both mirrors should be tried before giving up');
  } finally {
    bench.restore();
  }
});

test('GET /api/poi caches a live census for 24h and answers later flyovers from the edge cache', async () => {
  const edgeCache = makeEdgeCache();
  const bench = makeUpstreamBench(
    [{ fragment: 'overpass-api.de', reply: overpassCensusReply(SAMPLE_POI_ELEMENTS) }],
    { cache: edgeCache.cache }
  );
  try {
    const first = await bench.probe(POI_URL);
    assert.equal(first.status, 200);
    assert.deepEqual((await first.json()).elements, SAMPLE_POI_ELEMENTS);

    assert.equal(edgeCache.puts.length, 1, 'a live census should be cached at the edge');
    assert.equal(
      edgeCache.puts[0].response.headers.get('Cache-Control'),
      'public, max-age=86400',
      'a cached census should carry a 24-hour max-age'
    );
    assert.equal(
      edgeCache.puts[0].response.headers.get('Access-Control-Allow-Origin'),
      '*',
      'the cached census must stay CORS-open'
    );

    const second = await bench.probe(POI_URL);
    assert.deepEqual((await second.json()).elements, SAMPLE_POI_ELEMENTS);
    assert.equal(bench.calls.length, 1, 'a cached census must not re-probe the Overpass wire');
  } finally {
    bench.restore();
  }
});

test('GET /api/poi does not cache an empty census when the mirrors are unreachable', async () => {
  const edgeCache = makeEdgeCache();
  const bench = makeUpstreamBench(
    [
      { fragment: 'overpass-api.de', reply: overpassDarkReply() },
      { fragment: 'overpass.kumi.systems', reply: overpassDarkReply() },
    ],
    { cache: edgeCache.cache }
  );
  try {
    const response = await bench.probe(POI_URL);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).elements, []);
    assert.equal(edgeCache.puts.length, 0, 'a dark-mirror empty census must never poison the edge cache');
  } finally {
    bench.restore();
  }
});

// ---------------------------------------------------------------------------
// console wiring — index.html + app.js
// ---------------------------------------------------------------------------

test('the console shell advertises its installable charter', () => {
  const shell = readCharter('index.html');
  assert.ok(shell.includes('rel="manifest"'), 'index.html should link the PWA charter');
  assert.ok(shell.includes('href="./manifest.json"'), 'the charter link should point at ./manifest.json');
  assert.ok(shell.includes('rel="icon"'), 'index.html should carry the commons banner');
  assert.ok(shell.includes('href="./icon.svg"'), 'the banner should point at ./icon.svg');
});

test('app.js posts the canopy courier to keep the commons serviceable off-grid', () => {
  const consoleSource = readCharter('src/app.js');
  assert.ok(
    consoleSource.includes("serviceWorker?.register?.('./sw.js')"),
    'app.js should register the canopy courier'
  );
});

