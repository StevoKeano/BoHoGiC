import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeStyleFilter } from '../src/spatial.js';

const surveyPlot = resolve(fileURLToPath(import.meta.url), '../..');

const CHART_ATLAS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, 'http://127.0.0.1');
  let plotPath = decodeURIComponent(requestUrl.pathname);
  if (plotPath === '/') plotPath = '/index.html';
  const target = resolve(surveyPlot, '.' + plotPath);
  if (!target.startsWith(surveyPlot)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 — beyond the commons fence line');
    return;
  }
  try {
    const parcel = await readFile(target);
    res.writeHead(200, { 'Content-Type': CHART_ATLAS[extname(target)] ?? 'application/octet-stream' });
    res.end(parcel);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404 — off the survey grid');
  }
});

let feedBase = '';

before(async () => {
  await new Promise((settled) => server.listen(0, '127.0.0.1', settled));
  feedBase = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolveClose) => server.close(resolveClose)));

async function probeFeed(path) {
  const response = await fetch(feedBase + path);
  const body = await response.text();
  return { status: response.status, body };
}

const REQUIRED_INSTRUMENT_IDS = [
  'map',
  'hud-networth',
  'hud-cashflow',
  'hud-energy',
  'hud-grid-status',
  'hud-weather',
  'btn-dev-walk',
  'dev-dpad',
  'policy-drawer',
  'slider-price-cap',
  'slider-permit',
  'slider-redistribution',
  'incubator-container',
  'ar-overlay',
  'ar-video',
  'ar-canvas',
];

test('GET /index.html answers 200 with the full instrument panel rigged', async () => {
  const { status, body } = await probeFeed('/index.html');
  assert.equal(status, 200, 'console shell should be served');
  assert.match(body, /<title>BoHoGiC — Bohemian Homestead Grid Commons<\/title>/);
  for (const instrument of REQUIRED_INSTRUMENT_IDS) {
    assert.ok(body.includes(`id="${instrument}"`), `console shell is missing #${instrument}`);
  }
});

test('GET /index.html rigs the four domain-mode selectors', async () => {
  const { body } = await probeFeed('/index.html');
  for (const mode of ['map', 'district', 'incubator', 'ar']) {
    assert.ok(body.includes(`data-mode="${mode}"`), `mode selector missing [data-mode="${mode}"]`);
  }
});

test('GET /styles.css answers 200 with the solarpunk palette tokens', async () => {
  const { status, body } = await probeFeed('/styles.css');
  assert.equal(status, 200, 'canopy stylesheet should be served');
  for (const token of ['--bg-forest', '--accent-amber', '--accent-emerald']) {
    assert.ok(body.includes(token), `palette token ${token} not declared`);
  }
});

test('GET /src/app.js answers 200 wired to the simulation relays', async () => {
  const { status, body } = await probeFeed('/src/app.js');
  assert.equal(status, 200, 'console controller should be served');
  assert.ok(body.includes("from './sim-engine.js'"), 'missing sim-engine relay import');
  assert.ok(body.includes("from './api-client.js'"), 'missing api-client relay import');
  assert.ok(body.includes("from './audio-synth.js'"), 'missing audio-synth relay import');
});

test('the console shell hauls the chart CDN on the v5 line with an unpkg fallback', async () => {
  const { body } = await probeFeed('/index.html');
  assert.ok(!body.includes('6.20.0'), 'no stale 6.20.0 chart tags should linger');
  assert.ok(
    body.includes('https://cdn.jsdelivr.net/npm/maplibre-gl@5/dist/maplibre-gl.css'),
    'chart styles should ride the jsdelivr @5 line'
  );
  assert.ok(
    body.includes('https://cdn.jsdelivr.net/npm/maplibre-gl@5/dist/maplibre-gl.js'),
    'chart courier should ride the jsdelivr @5 line'
  );
  assert.ok(
    body.includes("this.src='https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.js'"),
    'chart courier should fall back to unpkg when jsdelivr goes dark'
  );
});

test('the console controller guards the chart CDN global so the commons boots HUD-only when dark', async () => {
  const { body } = await probeFeed('/src/app.js');
  assert.ok(
    body.includes('const maplibregl = globalThis.maplibregl;'),
    'app.js should read the chart CDN global through a guarded reference'
  );
});

test('the extrusion blueprint never smuggles a phantom filter and POI sprite wells stay quiet', async () => {
  const { body } = await probeFeed('/src/app.js');
  assert.ok(body.includes('building-extruded'), 'the district grid should raise a building-extruded ledger');
  assert.match(
    body,
    /Array\.isArray\(baseBuildingLayer\?\.filter\)/,
    'building-extruded should only carry a filter when the base ledger really has one'
  );
  assert.ok(
    !/filter:\s*(baseBuildingLayer\?\.filter|layer\.filter)(\s*[,}])/.test(body),
    'a filter key must never be attached unconditionally'
  );
  assert.ok(
    body.includes("map.on('styleimagemissing'"),
    'missing POI sprites should be patched with a transparent pixel'
  );
});

// --- chart gauge maintenance (sanitizeStyleFilter) ------------------------------------

test('sanitizeStyleFilter shields numeric gauntlets with coalesced lookups', () => {
  assert.deepEqual(
    sanitizeStyleFilter(['<', ['get', 'height_m'], 20]),
    ['<', ['coalesce', ['get', 'height_m'], 999999], 20]
  );
  assert.deepEqual(
    sanitizeStyleFilter(['<=', 'render_height', 12]),
    ['<=', ['coalesce', ['get', 'render_height'], 999999], 12]
  );
  assert.deepEqual(
    sanitizeStyleFilter(['>', ['get', 'floors'], 3]),
    ['>', ['coalesce', ['get', 'floors'], -999999], 3]
  );
  assert.deepEqual(
    sanitizeStyleFilter(['>=', 'year_built', 1990]),
    ['>=', ['coalesce', ['get', 'year_built'], -999999], 1990]
  );
});

test('sanitizeStyleFilter descends compound gauntlets and leaves calm filters and scalars alone', () => {
  assert.deepEqual(
    sanitizeStyleFilter([
      'all',
      ['<', ['get', 'height_m'], 20],
      ['==', ['get', 'kind'], 'roof'],
      ['any', ['>', 'slope', 4], ['!', ['has', 'material']]],
    ]),
    [
      'all',
      ['<', ['coalesce', ['get', 'height_m'], 999999], 20],
      ['==', ['get', 'kind'], 'roof'],
      ['any', ['>', ['coalesce', ['get', 'slope'], -999999], 4], ['!', ['has', 'material']]],
    ]
  );
  assert.equal(sanitizeStyleFilter(null), null);
  assert.deepEqual(sanitizeStyleFilter(['==', ['get', 'x'], 5]), ['==', ['get', 'x'], 5]);
  const shielded = sanitizeStyleFilter(['<', ['get', 'h'], 20]);
  assert.deepEqual(sanitizeStyleFilter(shielded), shielded, 'shielding must be idempotent');
});

test('the console re-harnesses chart layer gauntlets on every style load', async () => {
  const { body } = await probeFeed('/src/app.js');
  assert.ok(
    body.includes("from './spatial.js'"),
    'app.js should carry the chart gauge keeper aboard'
  );
  assert.ok(
    body.includes("map.on('style.load'"),
    'the console should re-harness layer filters whenever a style lands'
  );
  assert.ok(body.includes('sanitizeStyleFilter(layer.filter)'), 'layer gauntlets should be shielded');
});
