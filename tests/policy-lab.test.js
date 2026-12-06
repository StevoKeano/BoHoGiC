import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const readCharter = (name) => readFileSync(join(root, name), 'utf8');

const app = await import('../src/app.js');
const { createInitialState, stepSimulationTick, computeMarketEfficiency } = await import(
  '../src/sim-engine.js'
);

// --- console shell: welcome modal, Policy Lab presets, telemetry readout ---------------

const WELCOME_SHELL_MARKS = [
  'Build a resilient neighborhood commons together',
  'Policy Lab',
  'Command &amp; Equity',
  'Mixed Commons',
  'Open Homestead &amp; Voluntary Exchange',
  'Grid Status',
  'Stored Energy',
  'Passive Cashflow',
  'Net Worth',
  'Open the Policy Lab',
];

test('the console shell rigs a welcoming commons modal with the policy-dial tour', () => {
  const body = readCharter('index.html');

  const modalTag = /<section[^>]*id="commons-welcome-modal"[^>]*>/.exec(body);
  assert.ok(modalTag, 'the console shell should rig #commons-welcome-modal');
  assert.match(modalTag[0], /\brole="dialog"/, 'the welcome should be a dialog');
  assert.match(modalTag[0], /\baria-modal="true"/, 'the welcome should announce modal semantics');
  assert.match(modalTag[0], /\baria-labelledby="commons-welcome-title"/, 'the welcome should name its title');
  assert.match(modalTag[0], /\bhidden\b/, 'the welcome starts folded until the steward arrives');

  for (const instrument of [
    'commons-welcome-title',
    'btn-commons-welcome-close',
    'btn-commons-welcome-lab',
  ]) {
    assert.ok(body.includes(`id="${instrument}"`), `the welcome modal is missing #${instrument}`);
  }

  for (const mark of WELCOME_SHELL_MARKS) {
    assert.ok(body.includes(mark), `the welcome modal is missing "${mark}"`);
  }
});

test('the policy drawer carries three one-tap Policy Lab presets and a live impact readout', () => {
  const body = readCharter('index.html');

  for (const instrument of ['policy-lab', 'preset-command-equity', 'preset-mixed-commons', 'preset-open-homestead']) {
    assert.ok(body.includes(`id="${instrument}"`), `the policy drawer is missing #${instrument}`);
  }

  const drawer = /<aside id="policy-drawer"[\s\S]*?<\/aside>/.exec(body);
  assert.ok(drawer, 'the commons compact drawer should be rigged');
  for (const presetId of app.POLICY_PRESETS.map((preset) => preset.id)) {
    assert.ok(
      drawer[0].includes(`data-preset="${presetId}"`),
      `the drawer should carry a [data-preset="${presetId}"] hatch`
    );
  }
  for (const slider of ['slider-price-cap', 'slider-permit', 'slider-redistribution']) {
    assert.ok(drawer[0].includes(`id="${slider}"`), `the drawer keeps its #${slider} dial`);
  }

  assert.match(
    drawer[0],
    /<p[^>]*id="policy-impact-readout"[^>]*role="status"[^>]*aria-live="polite"/,
    'the drawer should carry a polite #policy-impact-readout telemetry note'
  );
});

test('the field guide speaks the civic welcome and maps the Policy Lab presets', () => {
  const body = readCharter('index.html');
  const guide = /<section id="commons-help-panel"[\s\S]*?<\/section>/.exec(body);
  assert.ok(guide, 'the commons field guide should be rigged');

  assert.match(guide[0], /resilient neighborhood commons together/i, 'the guide should open with civic framing');
  assert.ok(guide[0].includes('Policy Lab presets'), 'the guide should carry a Policy Lab row');
  assert.ok(guide[0].includes('Command &amp; Equity'), 'the guide should name the equity preset');
  assert.ok(guide[0].includes('Open Homestead &amp; Voluntary Exchange'), 'the guide should name the open preset');
  assert.match(guide[0], /experiment/i, 'the guide should invite experimentation, not lecture');
  assert.match(guide[0], /meters, not the copy, do the persuading/, 'the meters carry the argument');
});

// --- preset charter: contrasting rulebooks on the three dials --------------------------

test('POLICY_PRESETS ships three contrasting rulebooks with the prescribed dial settings', () => {
  const ids = app.POLICY_PRESETS.map((preset) => preset.id);
  assert.deepEqual(ids, ['command-equity', 'mixed-commons', 'open-homestead']);

  const byId = Object.fromEntries(app.POLICY_PRESETS.map((preset) => [preset.id, preset.policies]));

  assert.ok(byId['command-equity'].priceCapStrictness > 0.4, 'command & equity must bite past the brownout trigger');
  assert.ok(byId['command-equity'].permitStrictness >= 0.5, 'command & equity should stack heavy permitting');
  assert.ok(byId['command-equity'].redistributionRate > 0.18, 'command & equity should levy past the flight threshold');

  assert.equal(byId['open-homestead'].priceCapStrictness, 0, 'open homestead keeps pricing uncapped');
  assert.ok(byId['open-homestead'].permitStrictness <= 0.05, 'open homestead keeps permitting streamlined');
  assert.ok(byId['open-homestead'].redistributionRate <= 0.18, 'open homestead keeps levies light');

  assert.ok(
    byId['mixed-commons'].priceCapStrictness > 0 && byId['mixed-commons'].priceCapStrictness <= 0.4,
    'mixed commons should regulate moderately without tripping brownouts'
  );
  assert.ok(
    byId['mixed-commons'].permitStrictness > 0.05 && byId['mixed-commons'].permitStrictness < 0.5,
    'mixed commons should queue some paperwork'
  );
  assert.ok(
    byId['mixed-commons'].redistributionRate > 0 && byId['mixed-commons'].redistributionRate <= 0.18,
    'mixed commons should share without triggering flight'
  );

  for (const preset of app.POLICY_PRESETS) {
    assert.ok(preset.label, 'each preset should carry a label');
    assert.ok(preset.blurb, 'each preset should carry a plain-language blurb');
  }
});

function tendThreeParcels(presetId, ticks = 12) {
  let s = createInitialState();
  s.capital = 4000;
  s.parcels.push(
    { id: 'p0', lat: 0, lon: 0, elevation: 100, owner: 'player', integrity: 100, nodes: [{ id: 'n0', type: 'solar', tier: 2, efficiency: 1.0 }] },
    { id: 'p1', lat: 1, lon: 0, elevation: 100, owner: 'player', integrity: 100, nodes: [{ id: 'n1', type: 'solar', tier: 2, efficiency: 1.0 }] },
    { id: 'p2', lat: 2, lon: 0, elevation: 100, owner: 'player', integrity: 100, nodes: [{ id: 'n2', type: 'solar', tier: 2, efficiency: 1.0 }] }
  );
  s.policies = { ...app.POLICY_PRESETS.find((preset) => preset.id === presetId).policies };
  for (let tick = 0; tick < ticks; tick += 1) s = stepSimulationTick(s);
  return s;
}

test('the sim proves the presets out: scarcity under command & equity, abundance under open homestead', () => {
  const command = tendThreeParcels('command-equity');
  const mixed = tendThreeParcels('mixed-commons');
  const open = tendThreeParcels('open-homestead');

  const nodeCount = (s) => s.parcels.reduce((sum, parcel) => sum + parcel.nodes.length, 0);

  // command & equity: brownout, permit queue, storage drought, stalled builds
  assert.equal(command.gridStatus, 'BROWNOUT', 'strict caps should brownout the grid');
  assert.ok(command.permitDelaySeconds > 0, 'heavy permitting should stretch the queue');
  assert.equal(command.energyStored, 0, 'scarcity pressure should drain the banks to a storage drought');
  assert.ok(nodeCount(command) < 3, 'brownouts halt builds and heavy levies thin the workshops');
  assert.ok(command.npcBubbles.some((b) => /brownout|load-shedding/i.test(b)), 'citizens should notice the brownout');

  // open homestead: resilient grid, rapid deployment, abundant storage, richer cashflow
  assert.equal(open.gridStatus, 'OPERATIONAL', 'open exchange should keep the grid resilient');
  assert.equal(open.permitDelaySeconds, 0, 'streamlined permits should keep crews moving');
  assert.ok(nodeCount(open) >= 12, 'open markets should auto-deploy the build crews to the parcel cap');
  assert.ok(open.energyStored > 0.75 * open.energyCapacity, 'open markets should brim the banks');
  assert.ok(open.passiveCashflowDelta > mixed.passiveCashflowDelta, 'voluntary exchange should earn more per tick');
  assert.ok(open.netWorth > mixed.netWorth, 'the surplus should compound into higher net worth');

  // mixed commons: steady service, capped growth, some paperwork
  assert.equal(mixed.gridStatus, 'OPERATIONAL', 'moderate regulation should keep the lights on');
  assert.ok(mixed.permitDelaySeconds > 0, 'mixed commons still queues some paperwork');
  assert.ok(mixed.passiveCashflowDelta > command.passiveCashflowDelta);
  assert.ok(mixed.passiveCashflowDelta < open.passiveCashflowDelta, 'moderate controls should cap growth');
  assert.ok(mixed.energyStored > command.energyStored, 'mixed commons should hold storage command cannot');

  const eff = (id) => computeMarketEfficiency(app.POLICY_PRESETS.find((p) => p.id === id).policies);
  assert.ok(eff('mixed-commons') > eff('command-equity'));
  assert.ok(eff('open-homestead') > eff('mixed-commons'));
});

// --- applying a preset: dials, hatch lighting, telemetry -------------------------------

function forgeDrawerBench() {
  const sliders = {};
  for (const id of ['slider-price-cap', 'slider-permit', 'slider-redistribution']) {
    sliders[id] = { id, value: '0' };
  }
  const presets = {};
  for (const preset of app.POLICY_PRESETS) {
    const listeners = {};
    const classLedger = new Set();
    presets[preset.id] = {
      id: `preset-${preset.id}`,
      dataset: { preset: preset.id },
      value: '',
      textContent: '',
      datasetAttrs: {},
      addEventListener: (type, handler) => {
        (listeners[type] ??= []).push(handler);
      },
      fire: (type, event = {}) => {
        for (const handler of listeners[type] ?? []) handler(event);
      },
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
    };
  }
  const elements = {
    'policy-drawer': { classList: { add() {}, remove() {}, contains: () => false, toggle() {} } },
    'readout-market-efficiency': { textContent: '', classList: { toggle() {} } },
    'readout-permit-delay': { textContent: '', classList: { toggle() {} } },
    'readout-capital-flight': { textContent: '', classList: { toggle() {} } },
    'policy-impact-readout': { textContent: '', classList: { toggle() {} } },
  };
  for (const [id, slider] of Object.entries(sliders)) {
    const listeners = {};
    slider.addEventListener = (type, handler) => {
      (listeners[type] ??= []).push(handler);
    };
    slider.fire = (type, event = {}) => {
      for (const handler of listeners[type] ?? []) handler(event);
    };
    elements[id] = slider;
  }
  for (const [id, button] of Object.entries(presets)) elements[`preset-${id}`] = button;

  const doc = {
    elements,
    sliders,
    presets,
    getElementById: (id) => elements[id] ?? null,
    querySelectorAll: (selector) =>
      selector === '.policy-preset[data-preset]' ? Object.values(presets) : [],
  };
  return doc;
}

const benchLedger = () => ({
  capital: 1000,
  netWorth: 1000,
  energyStored: 50,
  energyCapacity: 200,
  gridStatus: 'OPERATIONAL',
  policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0.05 },
  avatar: { incubatorTier: 1 },
  parcels: [],
});

test('applyPolicyPreset sets the dials, lights the preset hatch, and paints the telemetry', () => {
  assert.equal(typeof app.applyPolicyPreset, 'function', 'the console should expose applyPolicyPreset');

  const doc = forgeDrawerBench();
  const stewardState = benchLedger();

  const applied = app.applyPolicyPreset('command-equity', { doc, stewardState });
  assert.ok(applied, 'a known preset should apply');
  assert.deepEqual(stewardState.policies, {
    priceCapStrictness: 0.8,
    permitStrictness: 0.7,
    redistributionRate: 0.45,
  });
  assert.equal(doc.sliders['slider-price-cap'].value, '80', 'the price cap dial should follow the preset');
  assert.equal(doc.sliders['slider-permit'].value, '70', 'the permit dial should follow the preset');
  assert.equal(doc.sliders['slider-redistribution'].value, '45', 'the levy dial should follow the preset');

  assert.ok(doc.presets['command-equity'].classList.contains('is-active'), 'the tapped preset should light');
  assert.ok(!doc.presets['open-homestead'].classList.contains('is-active'), 'the untapped presets should dim');

  const impact = doc.elements['policy-impact-readout'].textContent;
  assert.match(impact, /price ceilings at 80% bite/i, 'the telemetry should read the price cap aloud');
  assert.match(impact, /paperwork|queue/i, 'the telemetry should name the permit queue');
  assert.match(impact, /flight|migrat/i, 'the telemetry should name capital flight');

  app.applyPolicyPreset('open-homestead', { doc, stewardState });
  assert.equal(stewardState.policies.priceCapStrictness, 0, 'the open preset should uncap pricing');
  assert.ok(doc.presets['open-homestead'].classList.contains('is-active'), 'the open preset hatch should light');
  assert.match(doc.elements['policy-impact-readout'].textContent, /caps off|streamlined/i, 'the telemetry should switch to the open-exchange read');

  assert.equal(app.applyPolicyPreset('nope', { doc, stewardState }), null, 'an unknown preset should be refused');
});

test('attachPolicyLab wires the preset hatches and keeps the sliders fully manual', () => {
  assert.equal(typeof app.attachPolicyLab, 'function', 'the console should expose attachPolicyLab');

  const doc = forgeDrawerBench();
  const stewardState = benchLedger();
  const lab = app.attachPolicyLab({ doc, getState: () => stewardState });
  assert.ok(lab, 'the policy lab should wire up on a rigged drawer');
  assert.match(
    doc.elements['policy-impact-readout'].textContent,
    /\S/,
    'the lab should read the telemetry aloud at boot, before any tap'
  );

  doc.presets['mixed-commons'].fire('click');
  assert.deepEqual(
    { ...stewardState.policies },
    { priceCapStrictness: 0.3, permitStrictness: 0.25, redistributionRate: 0.15 },
    'a preset tap should move the live policies'
  );
  assert.ok(doc.presets['mixed-commons'].classList.contains('is-active'));

  doc.sliders['slider-price-cap'].fire('input', { target: { value: '40' } });
  assert.equal(stewardState.policies.priceCapStrictness, 0.4, 'a slider nudge should stay manual');
  assert.ok(
    !doc.presets['mixed-commons'].classList.contains('is-active'),
    'hand-moving a dial should step the preset lighting aside'
  );

  doc.sliders['slider-permit'].fire('input', { target: { value: '10' } });
  doc.sliders['slider-redistribution'].fire('input', { target: { value: '30' } });
  assert.equal(stewardState.policies.permitStrictness, 0.1);
  assert.equal(stewardState.policies.redistributionRate, 0.3);
  assert.match(
    doc.elements['readout-capital-flight'].textContent,
    /stable|exodus/i,
    'the flight readout should still be repainted by drawer edits'
  );
});

// --- cause-and-effect telemetry --------------------------------------------------------

test('describePolicyImpact reads the meters in plain terms for each rulebook', () => {
  assert.equal(typeof app.describePolicyImpact, 'function', 'the console should expose describePolicyImpact');

  const command = {
    ...benchLedger(),
    policies: { ...app.POLICY_PRESETS.find((p) => p.id === 'command-equity').policies },
    energyStored: 0,
  };
  const commandNote = app.describePolicyImpact(command);
  assert.match(commandNote, /price ceilings at 80% bite/i);
  assert.match(commandNote, /paperwork|queue/i);
  assert.match(commandNote, /levy rides past 18%|capital flight/i);
  assert.match(commandNote, /stored energy runs thin/i, 'a drained bank should be called out');

  const mixed = app.describePolicyImpact({
    ...benchLedger(),
    policies: { ...app.POLICY_PRESETS.find((p) => p.id === 'mixed-commons').policies },
  });
  assert.match(mixed, /permit strictness queues/i);
  assert.ok(!/flight/i.test(mixed), 'a light levy should not be described as flight');

  const open = app.describePolicyImpact({
    ...benchLedger(),
    policies: { ...app.POLICY_PRESETS.find((p) => p.id === 'open-homestead').policies },
    energyStored: 182,
  });
  assert.match(open, /caps off/i);
  assert.match(open, /brimming/i, 'abundant storage should read as room to grow');
});

test('renderPolicyReadouts paints the live impact note into the drawer', async () => {
  const appConsole = await import('../src/app.js');
  const doc = forgeDrawerBench();
  const stewardState = {
    ...benchLedger(),
    policies: { ...appConsole.POLICY_PRESETS.find((p) => p.id === 'command-equity').policies },
    parcels: [
      { id: 'p0', owner: 'player', nodes: [{ type: 'makerspace', tier: 2, efficiency: 1 }] },
    ],
  };

  appConsole.renderPolicyReadouts({ doc, stewardState });
  assert.match(doc.elements['policy-impact-readout'].textContent, /\S/, 'the impact note should carry copy');
  assert.equal(
    doc.elements['readout-capital-flight'].textContent,
    'makerspace exodus risk',
    'the flight readout should still fire under the command preset'
  );
});

// --- citizen chatter reacting to the steward's dials ------------------------------------

test('composePolicyChatter reacts to blackouts, storage droughts, permit queues, exodus, and booms', () => {
  assert.equal(typeof app.composePolicyChatter, 'function', 'the console should expose composePolicyChatter');

  const blackout = app.composePolicyChatter({
    gridStatus: 'BROWNOUT',
    policies: { priceCapStrictness: 0.8, permitStrictness: 0, redistributionRate: 0.05 },
    energyStored: 40,
    energyCapacity: 200,
    permitDelaySeconds: 0,
    parcels: [],
  });
  assert.ok(blackout.some((b) => /sagging|price ceiling/i.test(b)), 'citizens should notice the sagging grid');

  const drought = app.composePolicyChatter({
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0.1, permitStrictness: 0, redistributionRate: 0.05 },
    energyStored: 10,
    energyCapacity: 200,
    permitDelaySeconds: 0,
    parcels: [],
  });
  assert.ok(drought.some((b) => /storage drought|batteries read/i.test(b)), 'a drained bank should stir chatter');

  const queue = app.composePolicyChatter({
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0.5, redistributionRate: 0.05 },
    energyStored: 100,
    energyCapacity: 200,
    permitDelaySeconds: 150,
    parcels: [],
  });
  assert.ok(queue.some((b) => /permit queue|paperwork/i.test(b)), 'a permit queue should stir chatter');

  const exodus = app.composePolicyChatter({
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0.45 },
    energyStored: 100,
    energyCapacity: 200,
    permitDelaySeconds: 0,
    parcels: [{ owner: 'player', nodes: [{ type: 'makerspace', tier: 2, efficiency: 1 }] }],
  });
  assert.ok(exodus.some((b) => /packing up|levies past 18/.test(b)), 'a heavy levy should stir exodus rumors');

  const boom = app.composePolicyChatter({
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0.05 },
    energyStored: 180,
    energyCapacity: 200,
    permitDelaySeconds: 0,
    passiveCashflowDelta: 22,
    parcels: [],
  });
  assert.ok(boom.some((b) => /brimming|humming/i.test(b)), 'a surplus boom should cheer the commons');

  const quiet = app.composePolicyChatter({
    gridStatus: 'OPERATIONAL',
    policies: { priceCapStrictness: 0.2, permitStrictness: 0, redistributionRate: 0.1 },
    energyStored: 100,
    energyCapacity: 200,
    permitDelaySeconds: 0,
    passiveCashflowDelta: 4,
    parcels: [],
  });
  assert.deepEqual(quiet, [], 'a steady middle path should not force chatter');
});

test('the heartbeat merges policy chatter with the engine bubbles and the console rigs the lab', () => {
  const body = readCharter('src/app.js');
  assert.ok(
    body.includes('releaseCitizenChatter({ bubbles: [...(state.npcBubbles ?? []), ...composePolicyChatter(state)] })'),
    'the heartbeat should ride engine bubbles and policy chatter together'
  );
  assert.ok(body.includes('attachPolicyLab();'), 'rigCommonsConsole should harness the Policy Lab');
  assert.ok(body.includes('attachCommonsWelcome();'), 'rigCommonsConsole should wake the welcome modal');
  assert.ok(
    !/getElementById\(['"]slider-price-cap['"]\)\.addEventListener/.test(body),
    'slider wiring should live inside attachPolicyLab, not the rig body'
  );
});

// --- welcome modal lifecycle -------------------------------------------------------------

function forgeVault(initial = {}) {
  const shelf = new Map(Object.entries(initial));
  return {
    getItem: (key) => (shelf.has(key) ? shelf.get(key) : null),
    setItem: (key, value) => shelf.set(key, String(value)),
  };
}

function forgeWelcomeBench() {
  const make = (id, extra = {}) => {
    const listeners = {};
    const attributes = {};
    const classLedger = new Set(['is-collapsed']);
    return {
      id,
      hidden: true,
      textContent: '',
      value: '',
      setAttribute: (name, value) => {
        attributes[name] = String(value);
      },
      getAttribute: (name) => attributes[name] ?? null,
      classList: {
        add: (name) => classLedger.add(name),
        remove: (name) => classLedger.delete(name),
        contains: (name) => classLedger.has(name),
      },
      addEventListener: (type, handler) => {
        (listeners[type] ??= []).push(handler);
      },
      fire: (type, event = {}) => {
        for (const handler of listeners[type] ?? []) handler(event);
      },
      ...extra,
    };
  };
  const elements = {
    'commons-welcome-modal': make('commons-welcome-modal'),
    'btn-commons-welcome-close': make('btn-commons-welcome-close'),
    'btn-commons-welcome-lab': make('btn-commons-welcome-lab'),
    'policy-drawer': make('policy-drawer'),
    'btn-policy-toggle': make('btn-policy-toggle'),
  };
  return { elements, doc: { getElementById: (id) => elements[id] ?? null, elements } };
}

test('the welcome modal greets first-time stewards and stays folded once dismissed', () => {
  assert.equal(typeof app.attachCommonsWelcome, 'function', 'the console should expose attachCommonsWelcome');

  const vault = forgeVault();
  const first = forgeWelcomeBench();
  const guide = app.attachCommonsWelcome({ doc: first.doc, storage: vault });
  assert.ok(guide, 'the welcome should wire up on a rigged console');
  assert.equal(first.elements['commons-welcome-modal'].hidden, false, 'a first visit should greet the steward');
  assert.equal(guide.isOpen(), true);

  first.elements['btn-commons-welcome-close'].fire('click');
  assert.equal(first.elements['commons-welcome-modal'].hidden, true, 'the close hatch should fold the welcome away');
  assert.ok(vault.getItem('bohogic:welcome-seen'), 'the dismissal should be remembered on the device');

  const second = forgeWelcomeBench();
  const revisit = app.attachCommonsWelcome({ doc: second.doc, storage: vault });
  assert.equal(second.elements['commons-welcome-modal'].hidden, true, 'returning stewards keep the welcome folded');
  assert.equal(revisit.isOpen(), false);
});

test('the welcome lab hatch unfolds the Commons Compact drawer beside its presets', () => {
  const vault = forgeVault();
  const bench = forgeWelcomeBench();
  app.attachCommonsWelcome({ doc: bench.doc, storage: vault });

  bench.elements['btn-commons-welcome-lab'].fire('click');

  assert.equal(bench.elements['commons-welcome-modal'].hidden, true, 'the lab hatch should clear the welcome');
  assert.equal(bench.elements['policy-drawer'].classList.contains('is-collapsed'), false, 'the drawer should unfold');
  assert.equal(bench.elements['btn-policy-toggle'].getAttribute('aria-expanded'), 'true', 'the toggle should announce the open drawer');
  assert.ok(vault.getItem('bohogic:welcome-seen'), 'the lab path should also record the greeting');
});

test('the welcome modal stays inert when the console shell never rigged it', () => {
  assert.equal(
    app.attachCommonsWelcome({ doc: { getElementById: () => null }, storage: forgeVault() }),
    null,
    'a console without the welcome shell should shrug'
  );
  assert.equal(app.attachPolicyLab({ doc: null }), null, 'attachPolicyLab should guard an absent console');
});
