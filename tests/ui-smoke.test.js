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
  'btn-mute-audio',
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

// --- overlay egress: always return cleanly to the Radar Map ----------------------------

function stageBlock(body, selector) {
  const start = body.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `the ${selector} rule should be chartered`);
  const end = body.indexOf('}', start);
  return body.slice(start, end === -1 ? body.length : end);
}

test('every domain stage rigs an explicit Return to Radar Map egress hatch', async () => {
  const { body } = await probeFeed('/index.html');

  const incubatorBay = /<section id="incubator-container"[\s\S]*?<\/section>/.exec(body);
  assert.ok(incubatorBay, 'the 3D incubator bay should be rigged');
  assert.match(
    incubatorBay[0],
    /<button[^>]*type="button"[^>]*id="btn-exit-incubator"[^>]*>\s*Return to Radar Map\s*<\/button>/,
    'the incubator bay should carry a #btn-exit-incubator egress hatch'
  );

  const arLens = /<div id="ar-overlay"[\s\S]*?<\/div>/.exec(body);
  assert.ok(arLens, 'the AR scanner overlay should be rigged');
  assert.match(
    arLens[0],
    /<button[^>]*type="button"[^>]*id="btn-exit-ar"[^>]*>\s*Return to Radar Map\s*<\/button>/,
    'the AR scanner overlay should carry a #btn-exit-ar egress hatch'
  );
});

test('the canopy stacks the mode switcher above the domain stages and clears the iPad safe-area', async () => {
  const { body } = await probeFeed('/styles.css');

  const switcher = stageBlock(body, '.mode-switcher');
  const stage = stageBlock(body, '.domain-stage');
  const switcherZ = Number(/z-index:\s*(\d+)/.exec(switcher)?.[1]);
  const stageZ = Number(/z-index:\s*(\d+)/.exec(stage)?.[1]);
  assert.ok(
    Number.isFinite(switcherZ) && Number.isFinite(stageZ) && switcherZ > stageZ,
    'the mode switcher must stack above the domain stages so egress stays reachable'
  );
  assert.match(stage, /100dvh/, 'the domain stages should size to the dynamic viewport (100dvh)');
  assert.ok(
    body.includes('calc(1rem + env(safe-area-inset-top))'),
    'top controls should clear the iPad Safari safe-area with calc(1rem + env(safe-area-inset-top))'
  );
});

function forgeBenchElement(id, { mode } = {}) {
  const listeners = {};
  const classLedger = new Set();
  return {
    id,
    hidden: false,
    textContent: '',
    dataset: mode ? { mode } : {},
    classList: {
      add: (name) => classLedger.add(name),
      remove: (name) => classLedger.delete(name),
      contains: (name) => classLedger.has(name),
      toggle: (name, force) => {
        const should = force === undefined ? !classLedger.has(name) : Boolean(force);
        if (should) classLedger.add(name);
        else classLedger.delete(name);
        return should;
      },
    },
    addEventListener: (type, handler) => {
      (listeners[type] ??= []).push(handler);
    },
    fire: (type, event = {}) => {
      for (const handler of listeners[type] ?? []) handler(event);
    },
  };
}

function forgeBenchConsole() {
  const benchElements = {
    'mode-switcher': forgeBenchElement('mode-switcher'),
    'incubator-container': forgeBenchElement('incubator-container'),
    'ar-overlay': forgeBenchElement('ar-overlay'),
    'ar-video': forgeBenchElement('ar-video'),
    'ar-canvas': forgeBenchElement('ar-canvas'),
    'ar-hint': forgeBenchElement('ar-hint'),
    'btn-exit-incubator': forgeBenchElement('btn-exit-incubator'),
    'btn-exit-ar': forgeBenchElement('btn-exit-ar'),
  };
  const modeButtons = {};
  for (const mode of ['map', 'district', 'incubator', 'ar']) {
    modeButtons[mode] = forgeBenchElement(`mode-btn-${mode}`, { mode });
  }
  modeButtons.map.classList.add('is-active');
  return {
    body: { dataset: { mode: 'map' } },
    getElementById: (id) => benchElements[id] ?? null,
    querySelectorAll: (selector) =>
      selector === '.mode-btn[data-mode]' ? Object.values(modeButtons) : [],
    elements: benchElements,
    modeButtons,
  };
}

test('the egress hatch (and Escape) tears the overlay rig down and returns the steward to the Radar Map', async () => {
  const hadAddEventListener = 'addEventListener' in globalThis;
  const previousAddEventListener = globalThis.addEventListener;
  const keydownHandlers = [];
  globalThis.addEventListener = (type, handler) => {
    if (type === 'keydown') keydownHandlers.push(handler);
  };

  const benchConsole = forgeBenchConsole();
  let mapResized = false;
  let disposedIncubator = 0;
  let stoppedScanner = 0;
  const benchDeps = {
    doc: () => benchConsole,
    mapRef: () => ({ resize: () => (mapResized = true), easeTo: () => {} }),
    mountIncubator: () => ({ dispose: () => (disposedIncubator += 1) }),
    startScanner: () => ({ stop: () => (stoppedScanner += 1) }),
  };

  try {
    const consoleController = await import('../src/app.js');
    assert.equal(typeof consoleController.attachDomainSwitcher, 'function', 'the console should expose attachDomainSwitcher');
    consoleController.attachDomainSwitcher(benchDeps);

    // the steward steps into the 3D incubator, then reaches for the egress hatch
    benchConsole.modeButtons.incubator.fire('click');
    assert.equal(benchConsole.body.dataset.mode, 'incubator', 'the incubator stage should have opened');
    assert.equal(benchConsole.elements['incubator-container'].hidden, false, 'the incubator bay should be visible');

    benchConsole.elements['btn-exit-incubator'].fire('click');
    assert.equal(benchConsole.body.dataset.mode, 'map', 'the egress hatch should drop the steward back to the Radar Map');
    assert.equal(benchConsole.elements['incubator-container'].hidden, true, 'the incubator bay should be hidden on egress');
    assert.equal(benchConsole.elements['ar-overlay'].hidden, true, 'the AR lens should stay hidden on egress');
    assert.equal(disposedIncubator, 1, 'the WebGL incubator rig should be dismantled on egress');
    assert.equal(mapResized, true, 'the survey chart should be resized after the overlay clears');
    assert.equal(benchConsole.modeButtons.map.classList.contains('is-active'), true, 'the Radar Map selector should be re-lit');
    assert.equal(benchConsole.modeButtons.incubator.classList.contains('is-active'), false, 'the incubator selector should dim');

    // the steward steps into the AR scanner, then taps Escape to escape the lens
    benchConsole.modeButtons.ar.fire('click');
    assert.equal(benchConsole.body.dataset.mode, 'ar', 'the AR lens should have opened');
    assert.equal(benchConsole.elements['ar-overlay'].hidden, false, 'the AR lens should be visible');

    for (const handler of keydownHandlers) handler({ key: 'Escape' });
    assert.equal(benchConsole.body.dataset.mode, 'map', 'Escape should return the steward to the Radar Map');
    assert.equal(benchConsole.elements['ar-overlay'].hidden, true, 'the AR lens should be hidden on Escape');
    assert.equal(stoppedScanner, 1, 'the camera lens should be shuttered on Escape');
  } finally {
    if (hadAddEventListener) globalThis.addEventListener = previousAddEventListener;
    else delete globalThis.addEventListener;
  }
});

test('the commons controller routes egress through setDomainMode wired to the hatch and Escape', async () => {
  const { body } = await probeFeed('/src/app.js');
  assert.match(body, /function setDomainMode\(/, 'the console should extract a setDomainMode helper');
  assert.ok(body.includes('attachDomainSwitcher'), 'the console should wire the switcher through attachDomainSwitcher');
  assert.ok(body.includes("getElementById('btn-exit-incubator')"), 'the incubator egress hatch should be wired');
  assert.ok(body.includes("getElementById('btn-exit-ar')"), 'the AR egress hatch should be wired');
  assert.match(body, /addEventListener\(['"]keydown['"]/, 'the console should ride a keydown listener');
  assert.ok(body.includes("'Escape'") || body.includes('"Escape"'), 'Escape should be the egress key');
  assert.match(body, /\.resize\?\.\(\)/, 'exiting an overlay should call map.resize()');
});

// --- acoustic damper + citizen chatter -------------------------------------------------

function forgeChatterLayer() {
  const layer = { children: [] };
  layer.appendChild = (child) => {
    layer.children.push(child);
    child.parentElement = layer;
  };
  return layer;
}

function forgeChatterConsole() {
  const layer = forgeChatterLayer();
  const doc = {
    getElementById: (id) => (id === 'npc-bubble-layer' ? layer : null),
    createElement: (tag) => {
      const child = {
        tag,
        textContent: '',
        className: '',
        parentElement: null,
        remove: () => {
          const index = layer.children.indexOf(child);
          if (index >= 0) layer.children.splice(index, 1);
        },
      };
      return child;
    },
  };
  return { doc, layer };
}

test('the harvest swell chimes only when passive cashflow crosses into the black', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.soundingTheSignals, 'function', 'the console should expose soundingTheSignals');

  const chimes = [];
  const quietWorkshop = {
    playBrownout: () => chimes.push('brownout'),
    playPermitFriction: () => chimes.push('friction'),
    playDividend: () => chimes.push('dividend'),
    playHarvest: () => chimes.push('harvest'),
  };

  let previous = {
    gridStatus: 'OPERATIONAL',
    permitDelaySeconds: 0,
    avatar: { incubatorTier: 1 },
    passiveCashflowDelta: 0,
  };
  const flowing = { ...previous, passiveCashflowDelta: 12 };

  for (let tick = 1; tick <= 8; tick += 1) {
    app.soundingTheSignals(previous, flowing, { synth: quietWorkshop, tick });
    previous = flowing;
  }

  assert.equal(
    chimes.filter((chime) => chime === 'harvest').length,
    1,
    'a steady passive drip must not ring the harvest swell every four ticks'
  );
});

test('citizen chatter keeps to two bubbles, avoids consecutive parrots, and rests between utterances', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.releaseCitizenChatter, 'function', 'the console should expose releaseCitizenChatter');

  const chatter = forgeChatterConsole();
  const chatterLedger = { lastChatterUtterance: null, lastChatterTick: null };
  const timers = [];
  const setTimeoutImpl = (fn, ms) => {
    timers.push({ fn, ms });
    return timers.length;
  };

  const speak = (utterances, tick) =>
    app.releaseCitizenChatter({
      doc: chatter.doc,
      bubbles: utterances,
      tick,
      chatterLedger,
      setTimeoutImpl,
    });

  speak(['permit friction bites', 'permit friction bites', 'surplus boom'], 0);
  assert.equal(chatter.layer.children.length, 1, 'one citizen bubble should drift in');
  assert.equal(timers.length, 1, 'a fresh bubble should be chartered for a short life');
  assert.equal(timers[0].ms, 5000, 'citizen bubbles should clear after 5 seconds');

  speak(['permit friction bites'], 1);
  speak(['permit friction bites'], 2);
  assert.equal(chatter.layer.children.length, 1, 'the commons should not parrot the same bubble back to back');
  assert.equal(timers.length, 1, 'a parroted bubble should not schedule another drift');

  speak(['surplus boom'], 11);
  assert.equal(chatter.layer.children.length, 1, 'the citizen chatter cooldown should quiet rapid-fire bubbles');

  speak(['surplus boom'], 12);
  assert.equal(chatter.layer.children.length, 2, 'a rested new utterance may join the commons');

  speak(['permit friction bites'], 13);
  assert.equal(chatter.layer.children.length, 2, 'the chatter layer must not pile past two bubbles');

  speak(['permit friction bites'], 24);
  assert.equal(chatter.layer.children.length, 2, 'the chatter layer must still cap at two bubbles');

  for (const timer of timers) timer.fn();
  assert.equal(chatter.layer.children.length, 0, 'spent bubbles should be swept from the commons');
});

test('stale citizen chatter piles are swept back to the commons limit', async () => {
  const app = await import('../src/app.js');
  const chatter = forgeChatterConsole();

  for (const text of ['first', 'second', 'third', 'fourth']) {
    const bubble = chatter.doc.createElement('div');
    bubble.className = 'npc-bubble';
    bubble.textContent = text;
    chatter.layer.appendChild(bubble);
  }

  app.releaseCitizenChatter({
    doc: chatter.doc,
    bubbles: [],
    tick: 0,
    chatterLedger: { lastChatterUtterance: null, lastChatterTick: null },
    setTimeoutImpl: () => 0,
  });

  assert.equal(chatter.layer.children.length, 2, 'the bubble layer should never keep more than two stale bubbles');
});

test('the commons HUD carries an acoustic damper hatch', async () => {
  const { body } = await probeFeed('/index.html');
  assert.ok(
    body.includes('<button type="button" class="hud-btn" id="btn-mute-audio" aria-pressed="false">Sound: On</button>'),
    'the HUD should carry a #btn-mute-audio acoustic damper'
  );
});

test('the acoustic damper hatch toggles the feedback workshop and lights its state', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.attachMuteToggle, 'function', 'the console should expose attachMuteToggle');

  const listeners = {};
  const attributes = { 'aria-pressed': 'false' };
  const button = {
    textContent: 'Sound: On',
    addEventListener: (type, handler) => {
      (listeners[type] ??= []).push(handler);
    },
    fire: (type) => {
      for (const handler of listeners[type] ?? []) handler({});
    },
    setAttribute: (name, value) => {
      attributes[name] = String(value);
    },
    getAttribute: (name) => attributes[name] ?? null,
  };
  const doc = { getElementById: (id) => (id === 'btn-mute-audio' ? button : null) };
  const workshop = {
    muted: false,
    isMuted: () => workshop.muted,
    setMuted: (flag) => {
      workshop.muted = Boolean(flag);
    },
  };

  app.attachMuteToggle({ doc, audioWorkshop: workshop });

  assert.equal(workshop.muted, false, 'the feedback workshop starts awake');
  assert.equal(button.getAttribute('aria-pressed'), 'false', 'the damper starts unpressed');
  assert.equal(button.textContent, 'Sound: On', 'the damper starts as Sound: On');

  button.fire('click');
  assert.equal(workshop.muted, true, 'the hatch should dampen the feedback workshop');
  assert.equal(button.getAttribute('aria-pressed'), 'true', 'the damper should report itself pressed');
  assert.match(button.textContent, /Sound: (?:Off|Muted)/, 'the damper label should show the quiet state');

  button.fire('click');
  assert.equal(workshop.muted, false, 'a second tap should wake the feedback workshop');
  assert.equal(button.getAttribute('aria-pressed'), 'false', 'the damper should report itself unpressed again');
  assert.match(button.textContent, /Sound: On/, 'the damper label should show the audible state');
});
