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
  'hud-energy',
  'hud-grid-status',
  'hud-staked-assets',
  'hud-weather',
  'hud-networth',
  'hud-cashflow',
  'hud-energy',
  'hud-grid-status',
  'hud-weather',
  'btn-mute-audio',
  'btn-commons-help',
  'commons-help-panel',
  'btn-close-commons-help',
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
  'btn-stake-battery',
  'purchase-cost-popup',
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

// --- commons field guide: the i-in-a-circle HUD explainer ----------------------------

const COMMONS_HELP_COPY_MARKS = [
  'Commons Field Guide',
  'Net Worth',
  'Passive Cashflow',
  'Stored Energy',
  'Grid Status',
  'Staked Assets',
  'Sky &amp; Breeze',
  'Sound',
  'Steward Badge',
  'Solar Array',
  'Battery Bank',
  'Hydro-Farm',
  'Makerspace',
  'Stake Parcel',
  'Commons Compact',
  'Dev Walk',
  'Incubator',
  'AR Scanner',
  'map tap',
  'tap the Radar Map',
  '100 kWh',
  'actively discharge',
  '10 kWh/tick',
];

test('the HUD carries an i-in-a-circle field guide hatch beside a hidden help panel', async () => {
  const { status, body } = await probeFeed('/index.html');
  assert.equal(status, 200, 'the console shell should be served');

  assert.match(
    body,
    /<button[^>]*id="btn-commons-help"[^>]*aria-expanded="false"[^>]*aria-controls="commons-help-panel"/,
    'the HUD should carry an #btn-commons-help help hatch that controls the panel'
  );
  assert.ok(
    body.includes('Open commons help') && body.includes('>ⓘ</button>'),
    'the help hatch should expose an i-in-a-circle affordance and an accessible label'
  );

  const panelTag = /<section[^>]*id="commons-help-panel"[^>]*>/.exec(body);
  assert.ok(panelTag, 'the console shell should rig #commons-help-panel');
  assert.match(panelTag[0], /\brole="dialog"/, 'the field guide should be a dialog');
  assert.match(panelTag[0], /\baria-modal="true"/, 'the field guide should announce modal semantics');
  assert.match(panelTag[0], /\bhidden\b/, 'the field guide should start closed');

  assert.ok(
    body.includes('<button type="button" class="hud-btn help-close-btn" id="btn-close-commons-help" aria-label="Close commons help">Close</button>'),
    'the field guide should carry a close hatch'
  );

  for (const mark of COMMONS_HELP_COPY_MARKS) {
    assert.ok(body.includes(mark), `the commons field guide is missing "${mark}"`);
  }
});

test('the commons help hatch opens and closes the field guide panel', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.attachCommonsHelp, 'function', 'the console should expose attachCommonsHelp');

  const benchElements = {};
  const make = (id, extra = {}) => {
    const listeners = {};
    const attributes = {};
    const el = {
      id,
      hidden: false,
      textContent: '',
      setAttribute: (name, value) => {
        attributes[name] = String(value);
      },
      getAttribute: (name) => attributes[name] ?? null,
      addEventListener: (type, handler) => {
        (listeners[type] ??= []).push(handler);
      },
      fire: (type, event = {}) => {
        for (const handler of listeners[type] ?? []) handler(event);
      },
      ...extra,
    };
    return el;
  };

  benchElements['btn-commons-help'] = make('btn-commons-help');
  benchElements['commons-help-panel'] = make('commons-help-panel', { hidden: true });
  benchElements['btn-close-commons-help'] = make('btn-close-commons-help');

  const doc = {
    getElementById: (id) => benchElements[id] ?? null,
    elements: benchElements,
  };

  const guide = app.attachCommonsHelp({ doc });
  assert.ok(guide, 'the help hatch should wire up on a rigged console');

  const hatch = benchElements['btn-commons-help'];
  const panel = benchElements['commons-help-panel'];

  assert.equal(panel.hidden, true, 'the field guide starts closed');
  assert.equal(hatch.getAttribute('aria-expanded'), 'false', 'the hatch starts announcing closed');

  hatch.fire('click');
  assert.equal(panel.hidden, false, 'tapping the hatch should open the field guide');
  assert.equal(hatch.getAttribute('aria-expanded'), 'true', 'the hatch should announce the open guide');
  assert.equal(guide.isOpen(), true, 'the controller should report the guide open');

  hatch.fire('click');
  assert.equal(panel.hidden, true, 'a second hatch tap should close the guide');
  assert.equal(hatch.getAttribute('aria-expanded'), 'false', 'the hatch should announce the closed guide');

  hatch.fire('click');
  benchElements['btn-close-commons-help'].fire('click');
  assert.equal(panel.hidden, true, 'the close hatch should fold the guide away');

  hatch.fire('click');
  guide.close();
  assert.equal(panel.hidden, true, 'the controller close path should fold the guide away');
});

test('the commons help hatch and field guide ride canopy tokens as large touch targets', async () => {
  const { body } = await probeFeed('/styles.css');

  const hatch = stageBlock(body, '.hud-help-btn');
  assert.match(hatch, /min-width:\s*44px/, 'the help hatch should be a 44px touch target');
  assert.match(hatch, /min-height:\s*44px/, 'the help hatch should be a 44px touch target');
  assert.match(hatch, /border-radius:\s*999px/, 'the help hatch should read as a circle');
  assert.match(hatch, /var\(--accent-amber\)/, 'the help hatch should light amber');

  const panel = stageBlock(body, '.commons-help-panel');
  assert.match(panel, /position:\s*fixed/, 'the field guide should float above the commons');
  assert.match(panel, /z-index:\s*70/, 'the field guide should sit above the HUD and mode switcher');
  assert.match(panel, /var\(--bg-forest\)/, 'the field guide should sit on the dark forest canopy');
  assert.match(panel, /var\(--ink-leaf\)/, 'the field guide copy should stay legible on the dark canopy');
  assert.match(panel, /env\(safe-area-inset-top\)/, 'the field guide should clear the iPad Safari notch');
});

test('the commons console rig harnesses the help hatch', async () => {
  const { body } = await probeFeed('/src/app.js');
  assert.ok(body.includes('attachCommonsHelp();'), 'rigCommonsConsole should wake the help hatch');
});

// --- Steward Badge: one commons ledger, every device -------------------------------

const STEWARD_INSTRUMENT_IDS = [
  'btn-steward-badge',
  'steward-badge-drawer',
  'btn-copy-steward-id',
  'input-steward-id',
  'btn-link-steward-id',
  'steward-sync-status',
];

test('the HUD rigs a Steward Badge button beside a collapsible steward drawer', async () => {
  const { status, body } = await probeFeed('/index.html');
  assert.equal(status, 200, 'the console shell should still be served');
  for (const instrument of STEWARD_INSTRUMENT_IDS) {
    assert.ok(body.includes(`id="${instrument}"`), `the console shell is missing #${instrument}`);
  }

  assert.match(
    body,
    /<button[^>]*type="button"[^>]*id="btn-steward-badge"[^>]*aria-expanded="false"[^>]*aria-controls="steward-badge-drawer"/,
    '#btn-steward-badge should advertise its collapsed state and control the drawer'
  );

  const drawerTag = /<[^>]*id="steward-badge-drawer"[^>]*>/.exec(body);
  assert.ok(drawerTag, 'the steward drawer should be rigged in the console shell');
  assert.match(drawerTag[0], /\bhidden\b/, 'the steward drawer should start collapsed');

  assert.match(
    body,
    /<input[^>]*id="input-steward-id"[^>]*>/,
    'the steward drawer should carry a #input-steward-id field'
  );
  assert.match(
    body,
    /<p[^>]*id="steward-sync-status"[^>]*role="status"[^>]*aria-live="polite"/,
    'the steward sync readout should announce politely'
  );
});

test('the steward badge canopy rides dark-emerald/amber tokens with 44px targets and safe-area clearance', async () => {
  const { body } = await probeFeed('/styles.css');

  const badgeBtn = stageBlock(body, '.steward-badge-btn');
  assert.match(badgeBtn, /min-height:\s*44px/, 'the badge hatch should be a 44px touch target');
  assert.match(badgeBtn, /var\(--accent-emerald\)/, 'the badge hatch should light emerald');

  const drawer = stageBlock(body, '.steward-badge-drawer');
  assert.match(
    drawer,
    /env\(safe-area-inset-top\)/,
    'the steward drawer should clear the iPad Safari notch'
  );
  assert.match(drawer, /var\(--bg-forest\)/, 'the drawer should sit on the dark forest canopy');
  assert.match(drawer, /var\(--ink-leaf\)/, 'the drawer copy should stay legible on the dark canopy');

  for (const selector of ['.steward-copy-btn', '.steward-link-btn', '.steward-link-row input']) {
    const rule = stageBlock(body, selector);
    assert.match(rule, /min-height:\s*44px/, `${selector} should be a 44px touch target`);
  }
  assert.match(stageBlock(body, '.steward-copy-btn'), /var\(--accent-amber\)/, 'the copy hatch should light amber');
});

test('the console controller imports in Node with no DOM globals and exposes the steward relays', async () => {
  assert.equal(globalThis.document, undefined, 'these assertions run without a DOM');
  const app = await import('../src/app.js');
  for (const relay of [
    'sanitizeStewardBadgeId',
    'stewardLedgerPapers',
    'stewardLedgerFilingDue',
    'localLedgerOutpacesFiling',
    'attachStewardBadge',
    'hydrateStewardLedger',
    'rigCommonsConsole',
  ]) {
    assert.equal(typeof app[relay], 'function', `src/app.js should export ${relay}`);
  }
});

test('the steward id charter takes at least six alphanumeric or hyphen characters', async () => {
  const app = await import('../src/app.js');
  assert.equal(app.sanitizeStewardBadgeId('steward-77'), 'steward-77');
  assert.equal(app.sanitizeStewardBadgeId('  Motherra-9  '), 'Motherra-9', 'the id should be trimmed');
  assert.equal(app.sanitizeStewardBadgeId('abcdef'), 'abcdef', 'exactly six characters is legal');
  assert.equal(app.sanitizeStewardBadgeId('abcde'), null, 'five characters is too short to file');
  assert.equal(app.sanitizeStewardBadgeId('motherra!'), null, 'punctuation cannot ride a steward id');
  assert.equal(app.sanitizeStewardBadgeId('motherra two'), null, 'spaces cannot ride a steward id');
  assert.equal(app.sanitizeStewardBadgeId(''), null, 'an empty id cannot be filed');
  assert.equal(app.sanitizeStewardBadgeId('   '), null, 'whitespace is not a steward id');
  assert.equal(app.sanitizeStewardBadgeId(null), null, 'a null id is not a steward id');
});

function forgeVault(initial = {}) {
  const shelf = new Map(Object.entries(initial));
  return {
    getItem: (key) => (shelf.has(key) ? shelf.get(key) : null),
    setItem: (key, value) => shelf.set(key, String(value)),
    removeItem: (key) => shelf.delete(key),
    peekAll: () => Object.fromEntries(shelf),
  };
}

function forgeStewardBench({ activeBadgeId = null } = {}) {
  const benchElements = {};
  const keydownHandlers = [];
  const make = (id, extra = {}) => {
    const listeners = {};
    const attributes = {};
    const el = {
      id,
      hidden: false,
      value: '',
      textContent: '',
      dataset: {},
      setAttribute: (name, value) => {
        attributes[name] = String(value);
      },
      getAttribute: (name) => attributes[name] ?? null,
      addEventListener: (type, handler) => {
        (listeners[type] ??= []).push(handler);
      },
      fire: (type, event = {}) => {
        for (const handler of listeners[type] ?? []) handler(event);
      },
      ...extra,
    };
    return el;
  };

  benchElements['btn-steward-badge'] = make('btn-steward-badge');
  benchElements['steward-badge-drawer'] = make('steward-badge-drawer', { hidden: true });
  benchElements['btn-copy-steward-id'] = make('btn-copy-steward-id');
  benchElements['input-steward-id'] = make('input-steward-id');
  benchElements['btn-link-steward-id'] = make('btn-link-steward-id');
  benchElements['steward-sync-status'] = make('steward-sync-status');

  const doc = {
    body: { dataset: { mode: 'map' } },
    getElementById: (id) => benchElements[id] ?? null,
    addEventListener: (type, handler) => {
      if (type === 'keydown') keydownHandlers.push(handler);
    },
    pressEscape: () => {
      for (const handler of keydownHandlers) handler({ key: 'Escape' });
    },
    elements: benchElements,
  };

  const filings = { badge: [], ledger: [] };
  const transport = async (endpoint, init = {}) => {
    if (init.method === 'POST') {
      filings.ledger.push(JSON.parse(init.body ?? '{}'));
      return { ok: true, status: 200, json: async () => ({ player: JSON.parse(init.body ?? '{}') }) };
    }
    const wanted = /player_id=([^&]*)/.exec(endpoint)?.[1] ?? '';
    const badgeId = decodeURIComponent(wanted);
    filings.badge.push(badgeId);
    if (badgeId === 'ghost-badge') {
      return { ok: false, status: 404, json: async () => ({ error: 'no ledger filed under that badge' }) };
    }
    if (badgeId === 'dark-relay') throw new Error('relay unreachable');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        player: {
          player_id: badgeId,
          capital: 4200,
          net_worth: 12000,
          energy_surplus: 88.5,
          incubator_tier: 4,
          updated_ms: 1_700_000_000_000,
        },
      }),
    };
  };

  const vault = forgeVault(activeBadgeId ? { bohogic_player_id: activeBadgeId } : {});
  return { doc, transport, filings, vault, keydownHandlers };
}

test('the steward badge hatch folds the drawer open and shut, and Escape closes it', async () => {
  const app = await import('../src/app.js');
  const bench = forgeStewardBench({ activeBadgeId: 'steward-77' });
  const controller = app.attachStewardBadge({
    doc: bench.doc,
    getState: () => null,
    storage: bench.vault,
    fetchImpl: bench.transport,
  });

  assert.ok(controller, 'the steward badge should wire up on a rigged console');
  const drawer = bench.doc.elements['steward-badge-drawer'];
  const hatch = bench.doc.elements['btn-steward-badge'];

  assert.equal(controller.badgeId(), 'steward-77', 'the active badge should be read from local storage');
  assert.equal(drawer.hidden, true, 'the steward drawer starts collapsed');
  assert.equal(hatch.getAttribute('aria-expanded'), 'false', 'the hatch starts announcing collapsed');

  hatch.fire('click');
  assert.equal(drawer.hidden, false, 'tapping the hatch should unfold the steward drawer');
  assert.equal(hatch.getAttribute('aria-expanded'), 'true', 'the hatch should announce the unfolded drawer');

  hatch.fire('click');
  assert.equal(drawer.hidden, true, 'a second tap should fold the drawer away');

  hatch.fire('click');
  bench.doc.pressEscape();
  assert.equal(drawer.hidden, true, 'Escape should fold the steward drawer away');
  assert.equal(hatch.getAttribute('aria-expanded'), 'false', 'Escape should reset the hatch announcement');

  controller.open();
  assert.equal(drawer.hidden, false, 'the controller should be able to unfold the drawer');
  controller.close();
  assert.equal(drawer.hidden, true, 'the controller should be able to fold the drawer');
});

test('the copy hatch files the active steward id onto the clipboard, and says so when the clipboard is dark', async () => {
  const app = await import('../src/app.js');
  const bench = forgeStewardBench({ activeBadgeId: 'steward-77' });
  const copied = [];
  const controller = app.attachStewardBadge({
    doc: bench.doc,
    getState: () => null,
    storage: bench.vault,
    fetchImpl: bench.transport,
    clipboard: { writeText: async (text) => copied.push(text) },
  });

  await controller.copyBadgeId();
  assert.deepEqual(copied, ['steward-77'], 'the active steward id should reach the clipboard');
  assert.match(bench.doc.elements['steward-sync-status'].textContent, /steward-77/, 'the readout should confirm the copy');

  const unclaimed = forgeStewardBench();
  const quietController = app.attachStewardBadge({
    doc: unclaimed.doc,
    getState: () => null,
    storage: unclaimed.vault,
    fetchImpl: unclaimed.transport,
  });
  const filed = await quietController.copyBadgeId();
  assert.equal(filed, false, 'there is nothing to copy before a badge is claimed');
  assert.match(unclaimed.doc.elements['steward-sync-status'].textContent, /claim|link/i, 'the readout should point the steward at claiming a badge');
});

test('linking another device badge imports its purse, files the id, and refreshes the HUD', async () => {
  const app = await import('../src/app.js');
  const { createInitialState } = await import('../src/sim-engine.js');
  const bench = forgeStewardBench({ activeBadgeId: 'steward-77' });

  let localState = createInitialState();
  const adopted = [];
  let incubatorProps = 0;
  const controller = app.attachStewardBadge({
    doc: bench.doc,
    getState: () => localState,
    adoptState: (next) => {
      localState = next;
      adopted.push(next);
    },
    storage: bench.vault,
    fetchImpl: bench.transport,
    refreshIncubatorProps: () => (incubatorProps += 1),
  });

  bench.doc.elements['input-steward-id'].value = '  newcomer-12  ';
  const linked = await controller.linkStewardId();

  assert.equal(linked, true, 'a filed ledger should link cleanly');
  assert.deepEqual(bench.filings.badge, ['newcomer-12'], 'the relay should be queried for the typed badge');
  assert.equal(bench.vault.getItem('bohogic_player_id'), 'newcomer-12', 'the linked id should be remembered');

  assert.equal(adopted.length, 1, 'the merged ledger should be handed back to the console');
  assert.equal(localState.capital, 4200, 'forceRemote reconciliation adopts the imported purse');
  assert.equal(localState.netWorth, 12000, 'the imported net worth should raise the standing');
  assert.equal(localState.energySurplus, 88.5, 'the imported stored surplus should land on the ledger');
  assert.equal(localState.avatar.incubatorTier, 4, 'the incubator ladder should follow the imported purse');
  assert.equal(incubatorProps, 1, 'the 3D incubator props should be re-cut after the import');

  const ledgerShelf = JSON.parse(bench.vault.getItem('bohogic:steward-badge') ?? 'null');
  assert.ok(ledgerShelf, 'the imported ledger should be persisted locally');
  assert.equal(ledgerShelf.player_id, 'newcomer-12');
  assert.equal(ledgerShelf.net_worth, 12000);
  assert.match(bench.doc.elements['steward-sync-status'].textContent, /newcomer-12/, 'the readout should confirm the new badge');
});

test('an unknown badge or a thin id draws a warning without overwriting the active steward id', async () => {
  const app = await import('../src/app.js');
  const { createInitialState } = await import('../src/sim-engine.js');
  const bench = forgeStewardBench({ activeBadgeId: 'steward-77' });

  let localState = createInitialState();
  const controller = app.attachStewardBadge({
    doc: bench.doc,
    getState: () => localState,
    adoptState: (next) => (localState = next),
    storage: bench.vault,
    fetchImpl: bench.transport,
  });

  bench.doc.elements['input-steward-id'].value = 'short';
  assert.equal(await controller.linkStewardId(), false, 'a five-character id should be refused');
  assert.equal(bench.filings.badge.length, 0, 'a refused id should never reach the relay');
  assert.match(bench.doc.elements['steward-sync-status'].textContent, /six|at least/i, 'the readout should explain the charter');

  bench.doc.elements['input-steward-id'].value = 'ghost-badge';
  assert.equal(await controller.linkStewardId(), false, 'an unknown badge should not link');
  assert.deepEqual(bench.filings.badge, ['ghost-badge'], 'the unknown badge should still be queried');
  assert.equal(bench.vault.getItem('bohogic_player_id'), 'steward-77', 'a 404 must not overwrite the active badge');
  assert.match(bench.doc.elements['steward-sync-status'].textContent, /ghost-badge/, 'the readout should name the badge it could not find');

  bench.doc.elements['input-steward-id'].value = 'dark-relay';
  assert.equal(await controller.linkStewardId(), false, 'a dark relay should not link');
  assert.equal(bench.vault.getItem('bohogic_player_id'), 'steward-77', 'an offline relay must not overwrite the active badge');
  assert.equal(localState.capital, 500, 'a failed link must not touch the local purse');
});

test('the steward ledger filing throttles to 15 seconds unless a stake or tier-up forces it', async () => {
  const app = await import('../src/app.js');

  assert.equal(
    app.stewardLedgerFilingDue({ nowMs: 100_000, lastFiledMs: 90_000, purseChanged: true }),
    false,
    'a purse shift inside the throttle window should wait'
  );
  assert.equal(
    app.stewardLedgerFilingDue({ nowMs: 115_000, lastFiledMs: 100_000, purseChanged: true }),
    true,
    'the filing window opens at exactly 15 seconds'
  );
  assert.equal(
    app.stewardLedgerFilingDue({ nowMs: 900_000, lastFiledMs: 100_000, purseChanged: false }),
    false,
    'an unchanged purse has nothing to file'
  );
  assert.equal(
    app.stewardLedgerFilingDue({ nowMs: 100_001, lastFiledMs: 100_000, purseChanged: true, urgent: true }),
    true,
    'a parcel stake or incubator tier-up files immediately'
  );
  assert.equal(
    app.stewardLedgerFilingDue({ nowMs: 100_001, lastFiledMs: 0, purseChanged: false, urgent: true }),
    false,
    'an urgent nudge still needs a purse that moved'
  );

  const { createInitialState } = await import('../src/sim-engine.js');
  const bench = forgeStewardBench({ activeBadgeId: 'steward-77' });
  let localState = createInitialState();
  let clockNow = 1_000_000;
  const controller = app.attachStewardBadge({
    doc: bench.doc,
    getState: () => localState,
    adoptState: (next) => (localState = next),
    storage: bench.vault,
    fetchImpl: bench.transport,
    clock: () => clockNow,
  });

  assert.equal(await controller.syncPurse(), true, 'the first purse should be filed');
  assert.equal(bench.filings.ledger.length, 1);
  assert.equal(bench.filings.ledger[0].player_id, 'steward-77', 'the filing should carry the badge id');
  assert.equal(bench.filings.ledger[0].capital, 500);
  assert.equal(bench.filings.ledger[0].net_worth, 500);
  assert.equal(bench.filings.ledger[0].incubator_tier, 1);

  clockNow += 5_000;
  localState = { ...localState, capital: 640, netWorth: 900 };
  assert.equal(await controller.syncPurse(), false, 'a purse shift inside 15s should hold the filing');
  assert.equal(bench.filings.ledger.length, 1, 'no extra filing should reach the relay');

  clockNow += 10_000;
  assert.equal(await controller.syncPurse(), true, 'the filing window should open past 15s');
  assert.equal(bench.filings.ledger.length, 2);
  assert.equal(bench.filings.ledger[1].capital, 640);

  clockNow += 1_000;
  localState = { ...localState, capital: 490, netWorth: 12_400 };
  assert.equal(await controller.syncPurse({ urgent: true }), true, 'a tier-up should file at once');
  assert.equal(bench.filings.ledger.length, 3);
  assert.equal(bench.filings.ledger[2].incubator_tier, 4, 'the filing should carry the ladder rung');

  clockNow += 1_000;
  assert.equal(await controller.syncPurse(), false, 'an idle tick should file nothing');
});

test('startup hydration adopts an ahead ledger and files back when local progress leads', async () => {
  const app = await import('../src/app.js');
  const { createInitialState } = await import('../src/sim-engine.js');

  // the filed ledger is ahead: hydrate, persist, and do not file backwards
  const ahead = forgeStewardBench({ activeBadgeId: 'steward-77' });
  let aheadState = createInitialState();
  const aheadAdopted = [];
  const hydrated = await app.hydrateStewardLedger({
    doc: ahead.doc,
    getState: () => aheadState,
    adoptState: (next) => {
      aheadState = next;
      aheadAdopted.push(next);
    },
    storage: ahead.vault,
    fetchImpl: ahead.transport,
  });

  assert.equal(hydrated.ok, true, 'the relay answer should hydrate the console');
  assert.equal(hydrated.ahead, false, 'local progress did not lead');
  assert.equal(hydrated.filed, false, 'an ahead ledger must not be filed back down');
  assert.equal(aheadAdopted.length, 1, 'the hydrated ledger should reach the console HUD');
  assert.equal(aheadState.netWorth, 12000, 'the ahead filing should raise the local standing');
  assert.equal(ahead.filings.ledger.length, 0, 'no ledger should be POSTed when local progress trails');
  assert.match(ahead.doc.elements['steward-sync-status'].textContent, /steward-77/, 'the readout should name the badge');

  // local progress is ahead: the merged ledger should be filed back to the relay
  const leading = forgeStewardBench({ activeBadgeId: 'steward-77' });
  let leadingState = createInitialState();
  leadingState = { ...leadingState, capital: 9000, netWorth: 30000, avatar: { ...leadingState.avatar, incubatorTier: 5 } };
  const leadingHydration = await app.hydrateStewardLedger({
    doc: leading.doc,
    getState: () => leadingState,
    adoptState: () => {},
    storage: leading.vault,
    fetchImpl: leading.transport,
  });

  assert.equal(leadingHydration.ahead, true, 'the local purse out ranks the filed ledger');
  assert.equal(leadingHydration.filed, true, 'the ahead local ledger should be pushed back');
  assert.equal(leading.filings.ledger.length, 1, 'exactly one ledger should be filed');
  assert.equal(leading.filings.ledger[0].net_worth, 30000, 'the filed net worth should be the local figure');
  assert.equal(leading.filings.ledger[0].incubator_tier, 5);

  // no badge claimed yet: stay local and say so
  const unclaimed = forgeStewardBench();
  const quiet = await app.hydrateStewardLedger({
    doc: unclaimed.doc,
    getState: () => createInitialState(),
    adoptState: () => {
      throw new Error('nothing should be adopted without a badge');
    },
    storage: unclaimed.vault,
    fetchImpl: unclaimed.transport,
  });
  assert.equal(quiet.ok, false, 'an unclaimed badge cannot be hydrated');
  assert.equal(unclaimed.filings.badge.length, 0, 'no relay query should fly without a badge');
  assert.match(unclaimed.doc.elements['steward-sync-status'].textContent, /badge|link/i, 'the readout should invite the steward to claim a badge');

  // relay offline: keep local progress and warn
  const dark = forgeStewardBench({ activeBadgeId: 'dark-relay' });
  let darkState = createInitialState();
  darkState = { ...darkState, capital: 777, netWorth: 777 };
  const offline = await app.hydrateStewardLedger({
    doc: dark.doc,
    getState: () => darkState,
    adoptState: (next) => (darkState = next),
    storage: dark.vault,
    fetchImpl: dark.transport,
  });
  assert.equal(offline.ok, false, 'a dark relay should not hydrate');
  assert.equal(darkState.capital, 777, 'offline progress must stay intact');
  assert.match(dark.doc.elements['steward-sync-status'].textContent, /offline|dark/i, 'the readout should admit the relay is dark');
});

// --- staked asset visibility ---------------------------------------------------------

function forgeHudConsole(ids = [
  'hud-networth',
  'hud-cashflow',
  'hud-energy',
  'hud-grid-status',
  'hud-staked-assets',
]) {
  const doc = {
    elements: {},
    getElementById(id) {
      return this.elements[id] ?? null;
    },
    createElement(tag) {
      return { tag, textContent: '', className: '' };
    },
  };
  for (const id of ids) {
    doc.elements[id] = {
      textContent: '',
      dataset: {},
      classList: { toggle() {} },
    };
  }
  return doc;
}

test('staked-asset counting tallies steward parcels and battery banks across field aliases', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.summarizeStakedAssets, 'function', 'the console should expose staked-asset counting');

  const assets = app.summarizeStakedAssets(
    [
      {
        id: '30.355_-97.975',
        owner: 'player',
        nodes: [
          { type: 'battery', capacityKwh: 50 },
          { type: 'solar' },
        ],
      },
      {
        id: '30.360_-97.970',
        owner: 'steward-badge',
        nodes: [
          { kind: 'battery' },
          { blueprint: 'battery-bank' },
        ],
      },
      {
        id: '30.365_-97.965',
        owner: 'neighboring steward',
        nodes: [{ kind: 'battery' }],
      },
      null,
    ],
    'steward-badge'
  );

  assert.equal(assets.parcelCount, 2, 'steward-owned parcels should survive owner-id drift');
  assert.equal(assets.batteryCount, 3, 'battery banks should count from type, kind, and blueprint aliases');
  assert.equal(assets.batteryCapacityKwh, 250, 'battery capacity should accumulate known kWh');
  assert.equal(assets.storageCapacityKwh, 250, 'the HUD summary should expose a storage-capacity alias');
});

test('saved battery banks get a one-time Stored Energy reserve so discharge has something to spend', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.migrateStewardLedger, 'function', 'the console should expose ledger migration');

  const migrated = app.migrateStewardLedger({
    energyStored: 0,
    energyCapacity: 900,
    parcels: [
      {
        id: '30.360_-97.970',
        owner: 'player',
        nodes: [
          { type: 'battery', capacityKwh: 100 },
          { type: 'solar' },
        ],
      },
      {
        id: '30.365_-97.965',
        owner: 'player',
        nodes: [{ kind: 'battery' }],
      },
    ],
  });

  assert.equal(migrated.energyStored, 200, 'known filed banks should receive their rated charge once');
  assert.equal(migrated.batteryChargeMigrated, true, 'the reserve top-up should be remembered in the ledger');

  const idempotent = app.migrateStewardLedger(migrated);
  assert.equal(idempotent.energyStored, 200, 'a migrated ledger should not refill after discharge');
});

test('the boot ledger should preserve saved steward parcels while topping up battery reserves', async () => {
  const savedLedger = {
    capital: 362375,
    netWorth: 362375,
    energyStored: 0,
    energyCapacity: 200,
    policies: {},
    avatar: { energy: 100 },
    parcels: [
      {
        id: '30.360_-97.970',
        owner: 'steward-badge',
        nodes: [{ type: 'battery', capacityKwh: 100 }],
      },
    ],
  };
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem(key) {
      if (key === 'bohogic:commons-ledger') return JSON.stringify(savedLedger);
      if (key === 'bohogic_player_id') return 'steward-badge';
      return null;
    },
    setItem() {},
    removeItem() {},
  };

  try {
    const app = await import(`../src/app.js?boot-ledger-test=${encodeURIComponent(String(Math.random()))}`);
    assert.equal(typeof app.getLedgerState, 'function', 'the console should expose its loaded ledger for the survey bench');

    const bootState = app.getLedgerState();
    assert.equal(bootState.parcels.length, 1, 'saved parcels should survive console boot');
    assert.equal(bootState.energyStored, 100, 'saved battery banks should receive their boot reserve without wiping the ledger');
    assert.equal(bootState.batteryChargeMigrated, true, 'the boot migration should remember that it topped up the reserve');
  } finally {
    globalThis.localStorage = previousLocalStorage;
  }
});

test('the HUD repaints steward parcels, batteries, and storage capacity without a browser DOM', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.renderHud, 'function', 'the console should expose HUD rendering for the survey bench');

  const doc = forgeHudConsole();
  app.renderHud({
    doc,
    stewardId: 'steward-badge',
    stewardState: {
      netWorth: 206191,
      passiveCashflowDelta: 44.74,
      energyStored: 0,
      energyCapacity: 400,
      gridStatus: 'OPERATIONAL',
      parcels: [
        { id: 'a', owner: 'player', nodes: [{ kind: 'battery', capacityKwh: 100 }] },
        { id: 'b', owner: 'steward-badge', nodes: [{ type: 'battery', capacity: 100 }] },
        { id: 'c', owner: 'neighboring steward', nodes: [{ kind: 'battery' }] },
      ],
    },
  });

  assert.equal(doc.elements['hud-networth'].textContent, '$206,191');
  assert.equal(doc.elements['hud-cashflow'].textContent, '$44.74/tick');
  assert.equal(doc.elements['hud-energy'].textContent, '0 / 400 kWh');
  assert.equal(doc.elements['hud-grid-status'].textContent, 'OPERATIONAL');
  assert.equal(doc.elements['hud-grid-status'].dataset.state, 'OPERATIONAL');
  assert.equal(
    doc.elements['hud-staked-assets'].textContent,
    '2 parcels · 2 batteries · 200 kWh storage',
    'the staked-assets HUD should surface accumulated batteries immediately'
  );
});

test('raising a battery bank grows steward storage and repaints the HUD in the same motion', async () => {
  const app = await import('../src/app.js');
  const { getSectorKey } = await import('../src/api-client.js');
  assert.equal(typeof app.raiseStructure, 'function', 'the console should expose structure raising for the survey bench');

  const berth = { lat: 30.355, lon: -97.975 };
  const parcelId = getSectorKey(berth.lat, berth.lon);
  const doc = forgeHudConsole();
  let harvests = 0;
  const stewardState = {
    capital: 1000,
    netWorth: 1000,
    energyStored: 0,
    energyCapacity: 200,
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 },
    avatar: { incubatorTier: 1 },
    parcels: [{ id: parcelId, owner: 'player', nodes: [] }],
  };

  app.raiseStructure('battery-bank', berth, {
    doc,
    map: null,
    stewardId: 'player',
    stewardState,
    audioWorkshop: { playHarvest: () => { harvests += 1; } },
  });

  assert.equal(harvests, 1, 'raising a structure should still ring the harvest signal');
  assert.equal(stewardState.capital, 780, 'the battery bank should draw its construction cost');
  assert.equal(stewardState.parcels[0].nodes.length, 1, 'the battery bank should land on the staked parcel');
  assert.equal(stewardState.parcels[0].nodes[0].type, 'battery', 'the node should carry the sim-engine node type');
  assert.equal(stewardState.parcels[0].nodes[0].kind, 'battery', 'the node should also carry the blueprint kind for HUD counting');
  assert.equal(stewardState.energyCapacity, 300, 'battery banks should grow the local energy vault');
  assert.equal(stewardState.energyStored, 100, 'battery banks should file usable charge into Stored Energy');
  assert.match(
    doc.elements['hud-staked-assets'].textContent,
    /1 battery.*100 kWh storage/,
    'the HUD should count the battery immediately after construction'
  );
});

test('battery raising accepts the map click lng alias, not just the survey lon alias', async () => {
  const app = await import('../src/app.js');
  const { getSectorKey } = await import('../src/api-client.js');

  const berth = { lat: 30.355, lng: -97.975 };
  const parcelId = getSectorKey(berth.lat, berth.lng);
  const doc = forgeHudConsole();
  const stewardState = {
    capital: 1000,
    netWorth: 1000,
    energyStored: 0,
    energyCapacity: 200,
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 },
    avatar: { incubatorTier: 1 },
    parcels: [{ id: parcelId, owner: 'player', nodes: [] }],
  };

  app.raiseStructure('battery-bank', berth, {
    doc,
    map: null,
    stewardId: 'player',
    stewardState,
    audioWorkshop: { playHarvest() {} },
  });

  assert.equal(stewardState.parcels[0].nodes.length, 1, 'the map click lng berth should find the same parcel');
  assert.equal(stewardState.energyCapacity, 300, 'the battery bank should still grow the local energy vault');
  assert.equal(stewardState.energyStored, 100, 'the battery bank should still file usable charge');
});

test('staking and arming Battery Bank raises the bank from one field tap', async () => {
  const app = await import('../src/app.js');
  const { getSectorKey } = await import('../src/api-client.js');
  assert.equal(typeof app.handleCommonsFieldTap, 'function', 'the console should expose one field tap for stake and build hatches');

  const berth = { lat: 30.355, lng: -97.975 };
  const parcelId = getSectorKey(berth.lat, berth.lng);
  const doc = forgeHudConsole();
  const stewardState = {
    capital: 2000,
    netWorth: 2000,
    energyStored: 0,
    energyCapacity: 200,
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 },
    avatar: { incubatorTier: 1 },
    parcels: [],
  };
  const actions = [];

  const result = await app.handleCommonsFieldTap({
    berth,
    stakeArmed: true,
    blueprint: 'battery-bank',
    onStakeParcel: async () => {
      actions.push('stake');
      stewardState.capital -= 150;
      stewardState.parcels.push({ id: parcelId, owner: 'player', nodes: [] });
    },
    onRaiseStructure: (blueprint, targetBerth) => {
      actions.push('raise');
      app.raiseStructure(blueprint, targetBerth, {
        doc,
        map: null,
        stewardId: 'player',
        stewardState,
        audioWorkshop: { playHarvest() {} },
      });
    },
    onSurveyMoved: () => actions.push('move'),
  });

  assert.deepEqual(actions, ['stake', 'raise', 'move'], 'the stake should file before the battery bank is raised');
  assert.equal(result.stakeArmed, false, 'the field tap should consume only the stake arm');
  assert.equal(stewardState.energyCapacity, 300, 'one combined tap should raise battery capacity immediately');
  assert.equal(stewardState.energyStored, 100, 'one combined tap should file usable charge into Stored Energy');
  assert.equal(stewardState.parcels[0].nodes.length, 1, 'one combined tap should leave a battery node on the parcel');
  assert.match(
    doc.elements['hud-staked-assets'].textContent,
    /1 parcel · 1 battery · 100 kWh storage/,
    'the HUD should show the battery after the combined field tap'
  );
});

test('battery counting reads blueprint-shaped node aliases and refuses look-alikes', async () => {
  const app = await import('../src/app.js');

  const assets = app.summarizeStakedAssets(
    [
      {
        id: '30.355_-97.975',
        owner: 'player',
        nodes: [
          { type: 'battery-bank' },
          { kind: 'Battery Bank' },
          { node_type: 'battery_bank' },
          { kind: 'battery-storage' },
          { label: 'Battery Bank Cart' },
          { blueprint: 'solar-array' },
        ],
      },
    ],
    'player'
  );

  assert.equal(assets.parcelCount, 1, 'the staked parcel should be counted once');
  assert.equal(assets.batteryCount, 3, 'type, kind, and node_type battery aliases should all tally');
  assert.equal(assets.batteryCapacityKwh, 300, 'alias banks without a filed kWh should fall back to the 100 kWh charter');
});

test('staking a parcel repaints the staked-assets HUD before any bank is raised', async () => {
  const app = await import('../src/app.js');
  const { getSectorKey } = await import('../src/api-client.js');

  const berth = { lat: 30.355, lng: -97.975 };
  const parcelId = getSectorKey(berth.lat, berth.lng);
  const doc = forgeHudConsole();
  let dividends = 0;
  const stewardState = {
    capital: 1000,
    netWorth: 1000,
    energyStored: 0,
    energyCapacity: 200,
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 },
    avatar: { incubatorTier: 1 },
    parcels: [],
  };

  const parcel = await app.stakeCurrentParcel(berth, {
    doc,
    stewardId: 'player',
    stewardState,
    fetchElevation: async () => 118,
    fileClaim: async () => ({ ok: true }),
    syncPurse: async () => true,
    audioWorkshop: { playDividend: () => { dividends += 1; } },
  });

  assert.ok(parcel, 'a solvent steward should be able to stake the berth');
  assert.equal(parcel.id, parcelId, 'the staked parcel should be keyed to the surveyed sector');
  assert.equal(dividends, 1, 'staking should still ring the dividend signal');
  assert.equal(stewardState.capital, 850, 'the stake should draw its filing cost');
  assert.equal(
    doc.elements['hud-staked-assets'].textContent,
    '1 parcel · 0 batteries · 0 kWh storage',
    'the HUD should count the fresh stake immediately, with an empty bank tally'
  );
});

test('hydrating a filed ledger paints staked parcels and installed banks into the HUD', async () => {
  const app = await import('../src/app.js');
  const { createInitialState } = await import('../src/sim-engine.js');
  assert.equal(typeof app.adoptFiledLedger, 'function', 'the console should expose ledger adoption for the survey bench');

  const bench = forgeStewardBench({ activeBadgeId: 'steward-77' });
  for (const id of ['hud-networth', 'hud-cashflow', 'hud-energy', 'hud-grid-status', 'hud-staked-assets']) {
    bench.doc.elements[id] = { textContent: '', dataset: {}, classList: { toggle() {} } };
  }

  const localState = {
    ...createInitialState(),
    capital: 3000,
    netWorth: 9000,
    energyStored: 40,
    energyCapacity: 400,
    parcels: [
      {
        id: '30.355_-97.975',
        owner: 'steward-77',
        nodes: [{ type: 'battery', capacity_kwh: 100 }, { type: 'battery' }],
      },
      { id: '30.360_-97.970', player_id: 'steward-77', nodes: [{ label: 'Battery Bank' }] },
      { id: '30.365_-97.965', owner: 'neighboring steward', nodes: [{ type: 'battery' }] },
    ],
  };

  const result = await app.hydrateStewardLedger({
    doc: bench.doc,
    badgeId: 'steward-77',
    getState: () => localState,
    adoptState: (merged, deps = {}) => app.adoptFiledLedger(merged, { ...deps, stewardId: 'steward-77' }),
    storage: bench.vault,
    fetchImpl: bench.transport,
  });

  assert.equal(result.ok, true, 'the filed ledger should hydrate over a rigged console');
  assert.equal(
    bench.doc.elements['hud-staked-assets'].textContent,
    '2 parcels · 3 batteries · 300 kWh storage',
    'hydration should paint staked parcels and installed banks without waiting on a tick'
  );
  assert.equal(bench.doc.elements['hud-energy'].textContent, '40 / 400 kWh', 'the adopted vault should reach the energy readout');
  assert.equal(bench.doc.elements['hud-networth'].textContent, '$12,000', 'the filed net worth should lead the HUD');
});

test('the console shell seeds the staked-assets readout in the formatter\'s own phrasing', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.formatStakedAssets, 'function', 'the console should expose the staked-assets phrasing');

  const { body } = await probeFeed('/index.html');
  const seeded = body.match(/<dd id="hud-staked-assets">([^<]*)<\/dd>/)?.[1] ?? '';
  assert.equal(
    seeded,
    app.formatStakedAssets(app.summarizeStakedAssets([], 'nobody')),
    'the static HUD seed should match what an empty purse renders, so no flash of mismatched copy'
  );
});

// --- purchase cost popup: hover/focus popover over the buying hatches ------------------

const PURCHASE_HATCH_IDS = ['btn-stake-parcel', 'btn-stake-battery'];

test('the build tray rigs a combined Stake Parcel + Battery Bank hatch beside an aria tooltip', async () => {
  const { status, body } = await probeFeed('/index.html');
  assert.equal(status, 200, 'the console shell should be served');

  for (const hatch of PURCHASE_HATCH_IDS) {
    assert.ok(body.includes(`id="${hatch}"`), `the console shell is missing #${hatch}`);
  }

  const combinedTag = /<button[^>]*id="btn-stake-battery"[^>]*>/.exec(body);
  assert.ok(combinedTag, 'the combined Stake Parcel + Battery Bank hatch should be rigged');
  assert.match(combinedTag[0], /data-combined-stake="battery-bank"/, 'the combined hatch should name its blueprint');
  assert.match(combinedTag[0], /aria-pressed="false"/, 'the combined hatch should announce its disarmed start state');
  assert.match(combinedTag[0], /aria-describedby="purchase-cost-popup"/, 'the combined hatch should be described by the popup');
  assert.ok(
    body.includes('Stake Parcel + Battery Bank ($370)'),
    'the combined hatch label should carry the $370 combined cost'
  );

  const describedHatches = [...body.matchAll(/aria-describedby="purchase-cost-popup"/g)];
  assert.equal(describedHatches.length, 6, 'all six purchase hatches should point at the popup');

  const popupTag = /<div[^>]*id="purchase-cost-popup"[^>]*>/.exec(body);
  assert.ok(popupTag, 'the purchase cost popup should be rigged');
  assert.match(popupTag[0], /role="tooltip"/, 'the popup should carry tooltip semantics');
  assert.match(popupTag[0], /aria-hidden="true"/, 'the popup should start hidden from assistive tech');

  for (const mark of [
    '$150',
    '$220',
    '$370',
    'stakeCurrentParcel()',
    "raiseStructure('battery-bank')",
    "owned by 'player'",
    "localStorage.getItem('bohogic:commons-ledger')",
    'Ctrl+F5',
    'Silent skip',
  ]) {
    assert.ok(body.includes(mark), `the purchase popup is missing "${mark}"`);
  }
});

test('the purchase popup rides canopy tokens, opens on hover/focus outlines, and never blocks clicks', async () => {
  const { body } = await probeFeed('/styles.css');

  const popup = stageBlock(body, '.purchase-cost-popup');
  assert.match(popup, /position:\s*fixed/, 'the popup should float over the commons');
  assert.match(popup, /pointer-events:\s*none/, 'the popup should never intercept a tap, open or closed');
  assert.match(popup, /visibility:\s*hidden/, 'the popup should start out of the hit-test and reading order');
  assert.match(popup, /opacity:\s*0/, 'the popup should fade in from clear');
  assert.match(popup, /var\(--glass-hull\)/, 'the popup should sit on the glass canopy hull');
  assert.match(popup, /var\(--ink-leaf\)/, 'the popup copy should stay legible on the dark canopy');

  const openRule = stageBlock(body, '.purchase-cost-popup.is-open');
  assert.match(openRule, /opacity:\s*1/, 'the opened popup should fade in');
  assert.match(openRule, /visibility:\s*visible/, 'the opened popup should enter the reading order');

  const hoverRule = stageBlock(body, '.build-btn:hover');
  assert.match(hoverRule, /outline/, 'hovered purchase hatches should glow a focus outline');
  const focusRule = stageBlock(body, '.build-btn:focus-visible');
  assert.match(focusRule, /outline/, 'keyboard-focused purchase hatches should glow a focus outline');

  assert.ok(
    /\.build-tray \{[^}]*pointer-events:\s*none/.test(body),
    'the build tray shell should be click-transparent so gutters never block the map'
  );
  assert.ok(
    /\.build-tray \.build-btn \{[^}]*pointer-events:\s*auto/.test(body),
    'purchase hatches themselves should stay tappable'
  );
});

test('rigCommonsConsole wakes the purchase popup and wires the combined stake hatch', async () => {
  const { body } = await probeFeed('/src/app.js');
  assert.ok(body.includes('attachPurchaseCostPopup({ doc: document'), 'rigCommonsConsole should wake the purchase cost popup');
  assert.ok(body.includes("getElementById('btn-stake-battery')"), 'the combined Stake Parcel + Battery Bank hatch should be wired');
  assert.ok(body.includes("addEventListener('click', () => {\n    const engaged = stakeArmed && activeBlueprint === COMBINED_STAKE_BLUEPRINT;"), 'the combined hatch should arm stake and battery-bank together');
  assert.ok(body.includes("':focus-visible'"), 'the popup should gate on :focus-visible for keyboard users');
  assert.ok(body.includes('innerWidth') && body.includes('innerHeight'), 'the popup should clamp against the viewport');
  assert.ok(body.includes('syncBuildTraySelection'), 'tray selection glints should stay in step with the arms');
});

test('the purchase popup hovers, focuses, and clamps inside the viewport from the console controller', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.attachPurchaseCostPopup, 'function', 'the console should expose the purchase popup rig');
  assert.equal(typeof app.updatePurchaseCostPopup, 'function', 'the console should expose live popup repaints');

  const listenersOf = (el) => el.__listeners;

  const makeHatch = (id, { dataset = {}, rect = { left: 10, top: 300, right: 120, bottom: 330 } } = {}) => {
    const listeners = {};
    const attributes = {};
    const classes = new Set();
    const el = {
      id,
      dataset,
      style: {},
      getBoundingClientRect: () => rect,
      setAttribute: (name, value) => {
        attributes[name] = String(value);
      },
      getAttribute: (name) => attributes[name] ?? null,
      removeAttribute: (name) => delete attributes[name],
      addEventListener: (type, handler) => {
        (listeners[type] ??= []).push(handler);
      },
      fire: (type, event = {}) => {
        for (const handler of listeners[type] ?? []) handler(event);
      },
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
        contains: (name) => classes.has(name),
      },
      __classes: classes,
      matches: (sel) => sel === ':focus-visible',
    };
    Object.defineProperty(el, '__listeners', { value: listeners });
    return el;
  };

  const elements = {};
  for (const id of ['purchase-popup-capital', 'purchase-popup-costs', 'purchase-popup-order', 'purchase-popup-failure', 'purchase-popup-hint']) {
    const classes = new Set();
    elements[id] = { textContent: '', classList: { toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)), contains: (n) => classes.has(n) }, __classes: classes };
  }

  const popup = makeHatch('purchase-cost-popup', { rect: { left: 0, top: 0, right: 0, bottom: 0 } });
  popup.offsetWidth = 300;
  popup.offsetHeight = 160;
  elements['purchase-cost-popup'] = popup;

  const combinedHatch = makeHatch('btn-stake-battery', {
    dataset: { combinedStake: 'battery-bank' },
    rect: { left: 10, top: 600, right: 250, bottom: 630 },
  });
  const batteryHatch = makeHatch('btn-battery', {
    dataset: { blueprint: 'battery-bank' },
    rect: { left: 10, top: 100, right: 120, bottom: 130 },
  });
  elements['btn-stake-battery'] = combinedHatch;

  const doc = {
    getElementById: (id) => elements[id] ?? null,
    querySelectorAll: (sel) => (sel === '#build-tray .build-btn' ? [combinedHatch, batteryHatch] : []),
    defaultView: { innerWidth: 360, innerHeight: 640 },
  };

  let purse = { capital: 300 };
  const rig = app.attachPurchaseCostPopup({ doc, getState: () => purse });
  assert.ok(rig, 'the purchase popup should rig on a tray console');

  // keyboard focus on the combined hatch opens the popup with live purse copy
  combinedHatch.fire('focus');
  assert.ok(popup.__classes.has('is-open'), 'keyboard focus should open the purchase popup');
  assert.equal(popup.getAttribute('aria-hidden'), 'false', 'the opened popup should announce itself to assistive tech');
  assert.equal(combinedHatch.getAttribute('aria-describedby'), 'purchase-cost-popup', 'the focused hatch should be described by the popup');
  assert.match(elements['purchase-popup-capital'].textContent, /\$300/, 'the popup should show the live liquid capital');
  assert.match(elements['purchase-popup-costs'].textContent, /\$370/, 'the combined hatch should surface the $370 combined cost');
  assert.ok(elements['purchase-popup-capital'].__classes.has('is-shortfall'), 'a $300 purse against $370 should read as a shortfall');

  // viewport clamp: the popup hugs the 8px margin when the hatch crowds the edge
  assert.equal(popup.style.left, '8px', 'the popup should clamp inside the viewport width');
  assert.equal(popup.style.top, '472px', 'the popup should flip up when the hatch crowds the viewport bottom');

  combinedHatch.fire('blur');
  assert.ok(!popup.__classes.has('is-open'), 'blur should fold the popup away');
  assert.equal(combinedHatch.getAttribute('aria-describedby'), null, 'the closed hatch should drop the popup description');

  // pointer hover on a plain blueprint hatch shows its single-cost copy
  batteryHatch.fire('pointerenter');
  assert.ok(popup.__classes.has('is-open'), 'hovering a purchase hatch should open the popup');
  assert.match(elements['purchase-popup-costs'].textContent, /Battery Bank: \$220/, 'the battery hatch should surface its $220 cost');
  assert.match(elements['purchase-popup-order'].textContent, /raiseStructure\('battery-bank', berth\)/, 'the popup should spell out the raise order');
  assert.match(elements['purchase-popup-failure'].textContent, /owned by 'player'/, 'the popup should spell out the silent-skip ownership rule');
  assert.match(elements['purchase-popup-hint'].textContent, /Ctrl\+F5/, 'the popup should carry the PWA cache refresh check');

  batteryHatch.fire('pointerleave');
  assert.ok(!popup.__classes.has('is-open'), 'pointer leave should fold the popup away');

  // a focus without :focus-visible (mouse click) should not open the popup
  batteryHatch.matches = () => false;
  batteryHatch.fire('focus');
  assert.ok(!popup.__classes.has('is-open'), 'a mouse focus without :focus-visible should not open the popup');
  void listenersOf;
});

test('the purchase popup copy spells out order, thresholds, and the ledger check per hatch', async () => {
  const app = await import('../src/app.js');
  assert.equal(typeof app.composePurchasePopupCopy, 'function', 'the console should expose popup copy composition');

  const rich = app.composePurchasePopupCopy({ combined: true, stewardState: { capital: 400 } });
  assert.equal(rich.affordable, true, 'a $400 purse clears the $370 combined tap');
  assert.deepEqual(rich.costs, [150, 220, 370], 'the combined copy should carry the $150/$220/$370 ladder');
  assert.match(rich.orderLine, /stakeCurrentParcel\(\).*raiseStructure\('battery-bank'\)/, 'the stake must be listed before the raise');
  assert.match(rich.failureLine, /owned by 'player'.*\$220.*stake/s, 'the silent-skip rule should name the ownership and $220-after-stake gates');
  assert.match(rich.hintLine, /localStorage\.getItem\('bohogic:commons-ledger'\)/, 'the hint should point at the stored ledger');
  assert.match(rich.hintLine, /Ctrl\+F5/, 'the hint should carry the PWA cache refresh');

  const poor = app.composePurchasePopupCopy({ combined: true, stewardState: { capital: 300 } });
  assert.equal(poor.affordable, false, 'a $300 purse cannot cover the $370 combined tap');

  const stake = app.composePurchasePopupCopy({ stewardState: { capital: 200 } });
  assert.deepEqual(stake.costs, [150], 'the stake hatch should quote $150');
  assert.equal(stake.affordable, true);

  const battery = app.composePurchasePopupCopy({ blueprintKey: 'battery-bank', stewardState: { capital: 219 } });
  assert.match(battery.costsLine, /\$220/, 'the battery hatch should quote $220');
  assert.equal(battery.affordable, false, 'a $219 purse falls short of the battery bank');
});

test('renderHud repaints the purchase popup with the live liquid purse', async () => {
  const app = await import('../src/app.js');

  const elements = {};
  for (const id of ['hud-networth', 'hud-cashflow', 'hud-energy', 'hud-grid-status', 'hud-staked-assets']) {
    elements[id] = { textContent: '', dataset: {}, classList: { toggle() {} } };
  }
  const classes = new Set();
  elements['purchase-popup-capital'] = {
    textContent: '',
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (n) => classes.has(n) },
    __classes: classes,
  };
  for (const id of ['purchase-popup-costs', 'purchase-popup-order', 'purchase-popup-failure', 'purchase-popup-hint']) {
    elements[id] = { textContent: '' };
  }
  const doc = { getElementById: (id) => elements[id] ?? null };

  app.renderHud({
    doc,
    stewardId: 'player',
    stewardState: {
      capital: 412,
      netWorth: 900,
      passiveCashflowDelta: 1,
      energyStored: 0,
      energyCapacity: 200,
      gridStatus: 'OPERATIONAL',
      parcels: [],
    },
  });

  assert.match(elements['purchase-popup-capital'].textContent, /Liquid capital: \$412/, 'the popup should track state.capital, not the high-water Net Worth');
  assert.ok(classes.has('is-affordable'), 'a $412 purse should read as affordable against $370');
});

test('the combined Stake + Battery hatch flows stake-then-raise and silently skips the bank when the purse falls short', async () => {
  const app = await import('../src/app.js');
  const { getSectorKey } = await import('../src/api-client.js');

  const berth = { lat: 30.355, lng: -97.975 };
  const parcelId = getSectorKey(berth.lat, berth.lng);
  const doc = forgeHudConsole();
  const stewardState = {
    capital: 250,
    netWorth: 250,
    energyStored: 0,
    energyCapacity: 200,
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 },
    avatar: { incubatorTier: 1 },
    parcels: [],
  };
  const actions = [];

  const commonDeps = {
    doc,
    stewardId: 'player',
    stewardState,
    fetchElevation: async () => 110,
    fileClaim: async () => ({ ok: true }),
    syncPurse: async () => true,
    audioWorkshop: { playDividend() {}, playHarvest() {} },
  };

  await app.handleCommonsFieldTap({
    berth,
    stakeArmed: true,
    blueprint: 'battery-bank',
    onStakeParcel: async (target) => {
      actions.push('stake');
      await app.stakeCurrentParcel(target, commonDeps);
    },
    onRaiseStructure: (blueprint, target) => {
      actions.push('raise');
      app.raiseStructure(blueprint, target, { ...commonDeps, map: null });
    },
    onSurveyMoved: () => actions.push('move'),
  });

  assert.deepEqual(actions, ['stake', 'raise', 'move'], 'the stake should file before the raise attempt');
  assert.equal(stewardState.parcels.length, 1, 'the $250 purse still covers the $150 stake');
  assert.equal(stewardState.parcels[0].nodes.length, 0, 'only $100 liquid remains after the stake, so the battery bank silently skips');
  assert.equal(stewardState.capital, 100, 'the silent skip should not charge the $220 battery cost');
  assert.equal(stewardState.energyCapacity, 200, 'the silent skip should leave battery capacity untouched');

  // a $400 purse covers the full $370 combined tap on the same fresh-sector path
  stewardState.capital = 400;
  stewardState.netWorth = 400;
  stewardState.parcels = [];
  stewardState.energyCapacity = 200;

  await app.handleCommonsFieldTap({
    berth: { lat: 30.355, lng: -97.99 },
    stakeArmed: true,
    blueprint: 'battery-bank',
    onStakeParcel: async (target) => app.stakeCurrentParcel(target, commonDeps),
    onRaiseStructure: (blueprint, target) => app.raiseStructure(blueprint, target, { ...commonDeps, map: null }),
    onSurveyMoved: () => {},
  });

  assert.equal(stewardState.parcels.length, 1, 'the fresh sector should be staked by the second combined tap');
  assert.equal(stewardState.parcels[0].nodes.length, 1, '$370 liquid should land the battery bank on the fresh stake');
  assert.equal(stewardState.capital, 30, 'the combined tap should draw $150 + $220 from liquid capital');
  assert.equal(stewardState.energyCapacity, 300, 'the raised bank should grow the energy vault immediately');
});
