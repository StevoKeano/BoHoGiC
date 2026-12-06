import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  computeMarketEfficiency,
  getPermitDelaySeconds,
  stepSimulationTick,
  reconcileStewardLedger,
} from '../src/sim-engine.js';

const round = (x) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------------------
// createInitialState
// ---------------------------------------------------------------------------

test('createInitialState returns the default economic baseline', () => {
  const s = createInitialState();
  assert.equal(s.capital, 500);
  assert.equal(s.netWorth, 500);
  assert.equal(s.energyStored, 50);
  assert.equal(s.energyCapacity, 200);
  assert.deepEqual(s.policies, {
    priceCapStrictness: 0.0,
    permitStrictness: 0.0,
    redistributionRate: 0.05,
  });
  assert.deepEqual(s.parcels, []);
  assert.deepEqual(s.npcBubbles, []);
  assert.deepEqual(s.avatar, {
    energy: 100,
    techSkill: 1,
    passiveCashflow: 0,
    incubatorTier: 1,
  });
});

test('createInitialState parcel shape contract', () => {
  const s = createInitialState();
  s.parcels.push({
    id: 'p1',
    lat: 12.5,
    lon: -8.25,
    elevation: 300,
    owner: null,
    integrity: 60,
    nodes: [],
  });
  const p = s.parcels[0];
  for (const key of ['id', 'lat', 'lon', 'elevation', 'owner', 'integrity', 'nodes']) {
    assert.ok(key in p, `parcel should expose "${key}"`);
  }
});

// ---------------------------------------------------------------------------
// computeMarketEfficiency
// ---------------------------------------------------------------------------

test('computeMarketEfficiency uses the prescribed policy formula', () => {
  const policies = { priceCapStrictness: 0.25, permitStrictness: 0.1, redistributionRate: 0.3 };
  const expected =
    (1 - Math.pow(0.3, 1.6)) * (1 - 0.65 * 0.25) * (1 - 0.4 * 0.1);
  assert.equal(computeMarketEfficiency(policies), expected);
});

test('computeMarketEfficiency: fully floating market returns exactly 1.0', () => {
  assert.equal(
    computeMarketEfficiency({ priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 }),
    1.0
  );
});

test('computeMarketEfficiency: heavy controls drop efficiency below 0.25', () => {
  const e = computeMarketEfficiency({
    priceCapStrictness: 0.8,
    permitStrictness: 0.8,
    redistributionRate: 0.5,
  });
  assert.ok(e < 0.25, `expected < 0.25, got ${e}`);
});

test('computeMarketEfficiency: result stays clamped within [0, 1]', () => {
  for (const policies of [
    { priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0 },
    { priceCapStrictness: 1, permitStrictness: 1, redistributionRate: 1 },
    { priceCapStrictness: 0.9, permitStrictness: 0.4, redistributionRate: 0.6 },
  ]) {
    const e = computeMarketEfficiency(policies);
    assert.ok(e >= 0 && e <= 1, `efficiency ${e} out of [0,1] for ${JSON.stringify(policies)}`);
  }
});

// ---------------------------------------------------------------------------
// getPermitDelaySeconds
// ---------------------------------------------------------------------------

test('getPermitDelaySeconds: negligible strictness yields zero delay', () => {
  assert.equal(getPermitDelaySeconds({ permitStrictness: 0.0 }), 0);
  assert.equal(getPermitDelaySeconds({ permitStrictness: 0.05 }), 0);
});

test('getPermitDelaySeconds: scales with strictness using default base', () => {
  assert.equal(getPermitDelaySeconds({ permitStrictness: 0.1 }), 30);
  assert.equal(getPermitDelaySeconds({ permitStrictness: 0.5 }), 150);
  assert.equal(getPermitDelaySeconds({ permitStrictness: 0.8 }), Math.round(60 * 0.8 * 5));
});

test('getPermitDelaySeconds: respects a custom base duration', () => {
  assert.equal(getPermitDelaySeconds({ permitStrictness: 0.3 }, 120), 180);
});

// ---------------------------------------------------------------------------
// stepSimulationTick — purity
// ---------------------------------------------------------------------------

test('stepSimulationTick is pure: frozen input is never mutated', () => {
  const state = createInitialState();
  state.capital = 0;
  state.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 1.0 }],
  });
  Object.freeze(state);
  Object.freeze(state.policies);
  Object.freeze(state.avatar);
  Object.freeze(state.parcels);
  Object.freeze(state.parcels[0]);
  Object.freeze(state.parcels[0].nodes);
  Object.freeze(state.parcels[0].nodes[0]);
  Object.freeze(state.npcBubbles);

  const next = stepSimulationTick(state);
  assert.notStrictEqual(next, state);
  assert.equal(next.parcels[0].nodes.length, 1);
  assert.equal(next.parcels[0].integrity, 100);
});

// ---------------------------------------------------------------------------
// Property Rights rule
// ---------------------------------------------------------------------------

test('property rights: unowned parcels decay, staked parcels accrue integrity', () => {
  const s = createInitialState();
  s.parcels.push(
    { id: 'unowned', lat: 0, lon: 0, elevation: 100, owner: null, integrity: 50, nodes: [] },
    { id: 'staked', lat: 1, lon: 1, elevation: 100, owner: 'player', integrity: 50, nodes: [] }
  );
  const next = stepSimulationTick(s);
  assert.equal(next.parcels[0].integrity, 49.5);
  assert.equal(next.parcels[1].integrity, 50.2);
  assert.equal(next.unownedYieldMultiplier, 0.35);
  assert.equal(next.stakedYieldMultiplier, 1.15);
});

test('property rights: integrity clamps at 0 and 100', () => {
  const s = createInitialState();
  s.parcels.push(
    { id: 'dying', lat: 0, lon: 0, elevation: 100, owner: null, integrity: 0.2, nodes: [] },
    { id: 'solid', lat: 1, lon: 1, elevation: 100, owner: 'player', integrity: 99.9, nodes: [] }
  );
  const next = stepSimulationTick(s);
  assert.equal(next.parcels[0].integrity, 0);
  assert.equal(next.parcels[1].integrity, 100);
});

// ---------------------------------------------------------------------------
// Solar & wind weather scaling
// ---------------------------------------------------------------------------

test('stepSimulationTick defaults to the reference weather when omitted', () => {
  const base = createInitialState();
  base.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 1.0 }],
  });

  const def = stepSimulationTick(structuredClone(base));
  const calm = stepSimulationTick(structuredClone(base), {
    shortwave_radiation: 100,
    wind_speed_10m: 1,
  });

  assert.equal(def.solarFactor, 0.8);
  assert.equal(def.windFactor, 8 / 12);
  assert.ok(
    def.energyStored > calm.energyStored,
    `default weather (${def.energyStored}) should generate more stored energy than calm (${calm.energyStored})`
  );
});

test('wind scaling is capped at 1.5 and gains an elevation bonus', () => {
  const s = createInitialState();
  s.parcels.push({
    id: 'mesa',
    lat: 0,
    lon: 0,
    elevation: 500,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'wind', tier: 1, efficiency: 1.0 }],
  });
  const next = stepSimulationTick(s, { shortwave_radiation: 500, wind_speed_10m: 12 });
  assert.equal(next.windFactor, 1.4);
  const capped = stepSimulationTick(createInitialState(), {
    shortwave_radiation: 500,
    wind_speed_10m: 60,
  });
  assert.equal(capped.windFactor, 1.5);
});

// ---------------------------------------------------------------------------
// Price Ceiling rule
// ---------------------------------------------------------------------------

test('price ceiling: brownout when cap bites and demand exceeds effective supply', () => {
  const s = createInitialState();
  s.capital = 5000;
  s.parcels.push(
    {
      id: 'busy',
      lat: 0,
      lon: 0,
      elevation: 100,
      owner: 'player',
      integrity: 100,
      nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 1.0 }],
    },
    { id: 'empty', lat: 1, lon: 1, elevation: 100, owner: 'player', integrity: 100, nodes: [] }
  );
  s.policies.priceCapStrictness = 0.6;

  const next = stepSimulationTick(s);
  assert.equal(next.gridStatus, 'BROWNOUT');
  assert.equal(next.autoBuildEnabled, false);
  const empty = next.parcels.find((p) => p.id === 'empty');
  assert.equal(empty.nodes.length, 0, 'brownout must halt automatic node construction');
  assert.equal(next.permitDelaySeconds, 0);
});

test('price ceiling: mild caps never trip the brownout rule', () => {
  const s = createInitialState();
  s.policies.priceCapStrictness = 0.4;
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 1.0 }],
  });
  const next = stepSimulationTick(s);
  assert.equal(next.gridStatus, 'OPERATIONAL');
  assert.equal(next.autoBuildEnabled, true);
});

test('open market: surplus energy stores and capital grows via passive cashflow', () => {
  const s = createInitialState();
  s.capital = 3000;
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 1.0 }],
  });
  const next = stepSimulationTick(s);
  assert.equal(next.parcels[0].nodes.length, 2, 'a free market should auto-expand the makerspace');
  assert.ok(next.passiveCashflowDelta > 0);
  assert.equal(next.capital, 3000 - next.nodeCostSpent + next.passiveCashflowDelta);
  assert.ok(next.energyStored < 50 && next.energyStored > 0, 'grid draw nets against storage');
  assert.equal(next.gridStatus, 'OPERATIONAL');
});

// ---------------------------------------------------------------------------
// Battery bank dispatch
// ---------------------------------------------------------------------------

test('battery banks actively discharge into the grid when demand outruns harvest supply', () => {
  const s = createInitialState();
  s.capital = 0;
  s.energyStored = 100;
  s.energyCapacity = 300;
  s.parcels.push({
    id: 'batt',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [
      {
        id: 'b1',
        type: 'battery',
        kind: 'battery',
        tier: 1,
        efficiency: 1.0,
        capacityKwh: 100,
      },
    ],
  });

  const next = stepSimulationTick(s, {
    shortwave_radiation: 0,
    wind_speed_10m: 0,
  });

  assert.equal(next.energyStored, 100, 'battery discharge should offset the base grid draw at night');
  assert.equal(next.passiveCashflowDelta, 0, 'battery banks should not masquerade as harvest revenue');
  assert.equal(next.gridStatus, 'OPERATIONAL');
});

test('battery discharge cannot pull stored energy below empty', () => {
  const s = createInitialState();
  s.capital = 0;
  s.energyStored = 0;
  s.energyCapacity = 300;
  s.parcels.push({
    id: 'batt',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [
      {
        id: 'b1',
        type: 'battery',
        kind: 'battery',
        tier: 1,
        efficiency: 1.0,
        capacityKwh: 100,
      },
    ],
  });

  const next = stepSimulationTick(s, {
    shortwave_radiation: 0,
    wind_speed_10m: 0,
  });

  assert.equal(next.energyStored, 0, 'a drained bank should report an empty grid, not negative reserve');
});

// ---------------------------------------------------------------------------
// Laffer Curve / Capital Flight rule
// ---------------------------------------------------------------------------

test('capital flight: heavy levies degrade and expel high-tier nodes', () => {
  const s = createInitialState();
  s.policies.redistributionRate = 0.25;
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'wind', tier: 2, efficiency: 0.3 }],
  });

  const next = stepSimulationTick(s);
  const nodes = next.parcels[0].nodes;
  assert.ok(
    nodes.every((n) => n.id !== 'n1'),
    'a tier-2 node dragged below 0.2 efficiency must migrate away'
  );
  assert.ok(
    next.npcBubbles.some((b) => /exodus|makerspace/i.test(b)),
    'citizens should react to the makerspace exodus'
  );
});

test('capital flight: levy threshold of 0.18 leaves high-tier nodes untouched', () => {
  const s = createInitialState();
  s.policies.redistributionRate = 0.18;
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'wind', tier: 2, efficiency: 0.25 }],
  });
  const next = stepSimulationTick(s);
  assert.equal(next.parcels[0].nodes[0].id, 'n1');
  assert.equal(next.parcels[0].nodes[0].efficiency, 0.25);
});

test('capital flight: marginal levy erodes tier-2 efficiency each tick', () => {
  const s = createInitialState();
  s.policies.redistributionRate = 0.2;
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'wind', tier: 2, efficiency: 0.5 }],
  });
  const next = stepSimulationTick(s);
  const node = next.parcels[0].nodes.find((n) => n.id === 'n1');
  assert.ok(node, 'node at 0.45 efficiency should survive this tick');
  assert.equal(round(node.efficiency), round(0.5 - (0.2 - 0.18) * 2.5));
});

// ---------------------------------------------------------------------------
// Reactive NPC bubbles
// ---------------------------------------------------------------------------

test('npc bubbles: permit bureaucracy dominates the citizen chatter', () => {
  const s = createInitialState();
  s.policies.permitStrictness = 0.6;
  const next = stepSimulationTick(s);
  assert.equal(next.permitDelaySeconds, 180);
  assert.ok(
    next.npcBubbles.some((b) => /permit/i.test(b)),
    'expected solarpunk permit-delay chatter'
  );
  assert.ok(!next.npcBubbles.some((b) => /brownout/i.test(b)));
});

test('npc bubbles: brownouts dominate the citizen chatter', () => {
  const s = createInitialState();
  s.policies.priceCapStrictness = 0.8;
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 1.0 }],
  });
  const next = stepSimulationTick(s);
  assert.ok(next.npcBubbles.some((b) => /brownout/i.test(b)));
});

test('npc bubbles: open markets spark surplus-boom chatter', () => {
  const s = createInitialState();
  s.parcels.push({
    id: 'p1',
    lat: 0,
    lon: 0,
    elevation: 100,
    owner: 'player',
    integrity: 100,
    nodes: [{ id: 'n1', type: 'solar', tier: 1, efficiency: 0.95 }],
  });
  const next = stepSimulationTick(s);
  assert.ok(
    next.npcBubbles.some((b) => /surplus|boom/i.test(b)),
    'expected solarpunk surplus-boom chatter under open markets'
  );
  assert.ok(!next.npcBubbles.some((b) => /permit|brownout|exodus/i.test(b)));
});

// ---------------------------------------------------------------------------
// Incubator tier progression
// ---------------------------------------------------------------------------

test('incubator tier progresses at the netWorth thresholds', () => {
  const probes = [
    [0, 1],
    [499, 1],
    [500, 1],
    [1499, 1],
    [1500, 2],
    [3999, 2],
    [4000, 3],
    [9999, 3],
    [10000, 4],
    [24999, 4],
    [25000, 5],
    [999999, 5],
  ];
  for (const [netWorth, expectedTier] of probes) {
    const s = createInitialState();
    s.netWorth = netWorth;
    const next = stepSimulationTick(s);
    assert.equal(
      next.avatar.incubatorTier,
      expectedTier,
      `netWorth ${netWorth} should map to incubator tier ${expectedTier}`
    );
    assert.ok(next.avatar.incubatorTier >= 1 && next.avatar.incubatorTier <= 5);
  }
});

// ---------------------------------------------------------------------------
// reconcileStewardLedger — one steward standing across every device
// ---------------------------------------------------------------------------

const filedLedger = (overrides = {}) => ({
  player_id: 'steward-77',
  handle: 'motherra',
  capital: 4200,
  net_worth: 12000,
  energy_surplus: 88.5,
  incubator_tier: 5,
  updated_ms: 1_700_000_000_000,
  ...overrides,
});

test('reconcileStewardLedger hands back a plain copy when no remote ledger answers', () => {
  const local = createInitialState();
  local.capital = 900;
  local.netWorth = 1400;

  for (const absentee of [null, undefined]) {
    const merged = reconcileStewardLedger(local, absentee);
    assert.notStrictEqual(merged, local, 'the merge must hand back a fresh state object');
    assert.deepEqual(merged, local, 'an absent ledger changes nothing');
  }

  assert.deepEqual(reconcileStewardLedger(local), local, 'the options bag may be omitted entirely');
});

test('reconcileStewardLedger force-imports another device purse, surplus, and tier', () => {
  const local = createInitialState();
  local.capital = 500;
  local.netWorth = 500;

  const merged = reconcileStewardLedger(local, filedLedger(), { forceRemote: true });

  assert.equal(merged.capital, 4200, 'the imported purse should be adopted');
  assert.equal(merged.netWorth, 12000, 'the imported net worth should be adopted');
  assert.equal(merged.energySurplus, 88.5, 'the imported stored surplus should be adopted');
  assert.equal(merged.avatar.incubatorTier, 4, '12000 net worth sits on the fourth charter rung');

  assert.equal(local.capital, 500, 'the local ledger must never be mutated');
  assert.equal(local.netWorth, 500, 'the local net worth must never be mutated');
  assert.equal(local.avatar.incubatorTier, 1, 'the local avatar must never be mutated');
  assert.notStrictEqual(merged.avatar, local.avatar, 'the merged avatar should be its own object');
});

test('the imported tier rides INCUBATOR_THRESHOLDS and clamps to the 1..5 ladder', () => {
  const ladder = [
    [-250, 1],
    [0, 1],
    [499, 1],
    [500, 1],
    [1500, 2],
    [3999.5, 2],
    [4000, 3],
    [10000, 4],
    [24999, 4],
    [25000, 5],
    [9_999_999, 5],
  ];

  for (const [netWorth, tier] of ladder) {
    const merged = reconcileStewardLedger(
      createInitialState(),
      filedLedger({ net_worth: netWorth, capital: netWorth }),
      { forceRemote: true }
    );
    assert.equal(
      merged.avatar.incubatorTier,
      tier,
      `${netWorth} net worth should land on incubator tier ${tier}`
    );
    assert.ok(
      merged.avatar.incubatorTier >= 1 && merged.avatar.incubatorTier <= 5,
      'the imported tier must stay inside the 1..5 ladder'
    );
  }
});

test('the imported tier is computed, never trusted from the filed ledger shelf', () => {
  const merged = reconcileStewardLedger(
    createInitialState(),
    filedLedger({ net_worth: 499, capital: 100, incubator_tier: 5 }),
    { forceRemote: true }
  );
  assert.equal(merged.avatar.incubatorTier, 1, 'a thin purse cannot import a grand charter tier');
});

test('startup hydration keeps the fatter local purse so offline progress survives', () => {
  const local = createInitialState();
  local.capital = 8000;
  local.netWorth = 20000;
  local.energySurplus = 140;
  local.avatar.incubatorTier = 4;

  const stale = filedLedger({ capital: 500, net_worth: 500, energy_surplus: 5 });
  const merged = reconcileStewardLedger(local, stale, { forceRemote: false });

  assert.equal(merged.capital, 8000, 'a stale ledger must not claw back offline earnings');
  assert.equal(merged.netWorth, 20000, 'the fatter net worth keeps the seat');
  assert.equal(merged.energySurplus, 140, 'the local surplus out ranks the stale filing');
  assert.equal(merged.avatar.incubatorTier, 4, 'the tier should track the surviving purse');
});

test('startup hydration adopts a ledger that is genuinely ahead', () => {
  const local = createInitialState(); // 500 / 500 on the first rung
  const merged = reconcileStewardLedger(local, filedLedger(), { forceRemote: false });

  assert.equal(merged.capital, 4200, 'a filed ledger ahead of local progress is adopted');
  assert.equal(merged.netWorth, 12000, 'adopted net worth should raise the standing');
  assert.equal(merged.energySurplus, 88.5, 'the ahead filing carries the surplus too');
  assert.equal(merged.avatar.incubatorTier, 4, 'the charter ladder follows the adopted purse');
});

test('startup hydration never files backwards across equal ledgers', () => {
  const local = createInitialState();
  local.capital = 4200;
  local.netWorth = 12000;
  local.energySurplus = 88.5;
  local.avatar.incubatorTier = 4;

  const merged = reconcileStewardLedger(local, filedLedger(), { forceRemote: false });

  assert.deepEqual(
    { capital: merged.capital, netWorth: merged.netWorth, energySurplus: merged.energySurplus },
    { capital: 4200, netWorth: 12000, energySurplus: 88.5 },
    'equal ledgers reconcile to a no-op so no device loses ground'
  );
  assert.equal(merged.avatar.incubatorTier, 4);
});

test('reconcileStewardLedger shrugs off muddled shelves and keeps local figures', () => {
  const local = createInitialState();
  local.capital = 1200;
  local.netWorth = 6000;
  local.avatar.incubatorTier = 3;

  const muddled = filedLedger({ capital: 'lots', net_worth: null, energy_surplus: NaN });

  const forced = reconcileStewardLedger(local, muddled, { forceRemote: true });
  assert.equal(forced.capital, 1200, 'a non-numeric shelf cannot wipe the purse');
  assert.equal(forced.netWorth, 6000, 'a null shelf cannot wipe the net worth');
  assert.equal(forced.energySurplus, 0, 'an absent surplus lands on zero rather than NaN');
  assert.equal(forced.avatar.incubatorTier, 3, 'the ladder follows the surviving purse');

  const hydrated = reconcileStewardLedger(local, muddled, { forceRemote: false });
  assert.equal(hydrated.netWorth, 6000, 'hydration never drags the ledger below local progress');
  assert.equal(hydrated.avatar.incubatorTier, 3);
});

test('reconcileStewardLedger never mutates a frozen local state', () => {
  const local = createInitialState();
  local.capital = 700;
  local.netWorth = 1500;
  for (const shelf of [local, local.avatar, local.policies, local.parcels, local.npcBubbles]) {
    Object.freeze(shelf);
  }
  const before = JSON.stringify(local);

  const merged = reconcileStewardLedger(local, filedLedger(), { forceRemote: true });

  assert.equal(JSON.stringify(local), before, 'the local ledger must be untouched');
  assert.equal(merged.netWorth, 12000, 'the merged copy still carries the import');
  assert.equal(merged.parcels, local.parcels, 'the copy stays shallow like { ...localState }');
});
