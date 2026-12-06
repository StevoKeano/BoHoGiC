// BoHoGiC deterministic free-market simulation engine.
// Pure ES module: no DOM, no network, no randomness. Every tick is a
// deterministic function of (state, weather).

const DEFAULT_WEATHER = Object.freeze({ shortwave_radiation: 800, wind_speed_10m: 8 });

export const INCUBATOR_THRESHOLDS = Object.freeze([500, 1500, 4000, 10000, 25000]);

const UNOWNED_INTEGRITY_DECAY = 0.5;
const STAKED_INTEGRITY_GROWTH = 0.2;
const UNOWNED_YIELD_MULTIPLIER = 0.35;
const STAKED_YIELD_MULTIPLIER = 1.15;

const SOLAR_NODE_OUTPUT = 5;
const WIND_NODE_OUTPUT = 4;
const BASE_GRID_DEMAND = 10;
const PER_NODE_GRID_DEMAND = 2;
const BATTERY_BANK_CAPACITY_KWH = 100;
const BATTERY_DISCHARGE_OUTPUT_KWH = 10;

const NODE_BUILD_COST = 200;
const MAX_NODES_PER_PARCEL = 4;
const MIN_INTEGRITY_FOR_BUILD = 40;

const PRICE_CAP_BROWNOUT_TRIGGER = 0.4;
const PERMIT_FREE_STRICTNESS = 0.05;
const PERMIT_DELAY_MULTIPLIER = 5;

const LAFFER_FLIGHT_THRESHOLD = 0.18;
const FLIGHT_EFFICIENCY_DECAY = 2.5;
const FLIGHT_MIGRATION_EFFICIENCY = 0.2;

export function createInitialState() {
  return {
    tick: 0,
    capital: 500,
    netWorth: 500,
    energyStored: 50,
    energyCapacity: 200,
    batteryChargeMigrated: true,
    policies: {
      priceCapStrictness: 0.0,
      permitStrictness: 0.0,
      redistributionRate: 0.05,
    },
    parcels: [],
    avatar: {
      energy: 100,
      techSkill: 1,
      passiveCashflow: 0,
      incubatorTier: 1,
    },
    npcBubbles: [],
    gridStatus: 'OPERATIONAL',
    autoBuildEnabled: true,
    permitDelaySeconds: 0,
    solarFactor: DEFAULT_WEATHER.shortwave_radiation / 1000,
    windFactor: Math.min(1.5, DEFAULT_WEATHER.wind_speed_10m / 12),
    unownedYieldMultiplier: UNOWNED_YIELD_MULTIPLIER,
    stakedYieldMultiplier: STAKED_YIELD_MULTIPLIER,
    nodeCostSpent: 0,
    passiveCashflowDelta: 0,
  };
}

export function computeMarketEfficiency(policies) {
  const priceCapStrictness = policies.priceCapStrictness ?? 0;
  const permitStrictness = policies.permitStrictness ?? 0;
  const redistributionRate = policies.redistributionRate ?? 0;
  const efficiency =
    (1 - Math.pow(redistributionRate, 1.6)) *
    (1 - 0.65 * priceCapStrictness) *
    (1 - 0.4 * permitStrictness);
  return Math.min(1, Math.max(0, efficiency));
}

export function getPermitDelaySeconds(policies, baseSeconds = 60) {
  const permitStrictness = policies.permitStrictness ?? 0;
  if (permitStrictness <= PERMIT_FREE_STRICTNESS) return 0;
  return Math.round(baseSeconds * permitStrictness * PERMIT_DELAY_MULTIPLIER);
}

function windFactorFor(parcel, wind) {
  const capped = Math.min(1.5, wind / 12);
  const elevationBonus = Math.max(0, (parcel.elevation || 100) - 100) * 0.001;
  return capped * (1 + elevationBonus);
}

function isBatteryNode(node) {
  if (!node) return false;
  return (
    node.kind === 'battery' ||
    node.type === 'battery' ||
    node.blueprint === 'battery-bank' ||
    node.label === 'Battery Bank'
  );
}

function batteryNodeDischargeKwh(node) {
  const raw =
    node?.capacityKwh ??
    node?.storageCapacityKwh ??
    node?.capacity ??
    node?.capacity_kwh ??
    BATTERY_BANK_CAPACITY_KWH;
  const capacity = Number.parseFloat(raw);
  const fallback = Number.isFinite(capacity) ? Math.max(0, capacity) : BATTERY_BANK_CAPACITY_KWH;
  return Math.max(0, (fallback / BATTERY_BANK_CAPACITY_KWH) * BATTERY_DISCHARGE_OUTPUT_KWH);
}

function incubatorTierFor(netWorth) {
  let tier = 0;
  for (const threshold of INCUBATOR_THRESHOLDS) {
    if (netWorth >= threshold) tier += 1;
  }
  return Math.max(1, Math.min(5, tier));
}

function collectCitizenBubbles(state, marketEfficiency, migratedCount) {
  const bubbles = [];
  const { policies, gridStatus, permitDelaySeconds, parcels } = state;
  const flightPenalty =
    policies.redistributionRate > LAFFER_FLIGHT_THRESHOLD
      ? (policies.redistributionRate - LAFFER_FLIGHT_THRESHOLD) * FLIGHT_EFFICIENCY_DECAY
      : 0;
  const highTierNodes = parcels.reduce(
    (sum, p) => sum + p.nodes.filter((n) => n.tier >= 2).length,
    0
  );
  const nodeCount = parcels.reduce((sum, p) => sum + p.nodes.length, 0);
  const openBottleneck =
    gridStatus !== 'BROWNOUT' &&
    permitDelaySeconds === 0 &&
    flightPenalty === 0;

  if (gridStatus === 'BROWNOUT') {
    bubbles.push(
      'Load-shedding tonight! The price ceiling is throttling our grid into brownouts.'
    );
  }
  if (permitDelaySeconds > 0) {
    bubbles.push(
      `Every bolt needs three stamps — the permit queue has stretched to ${permitDelaySeconds} seconds.`
    );
  }
  if (flightPenalty > 0 && (migratedCount > 0 || highTierNodes > 0)) {
    bubbles.push(
      migratedCount > 0
        ? 'The makerspace exodus is on — high-tier fabricators are migrating to looser jurisdictions.'
        : `Levies are bleeding the automated workshops — market efficiency sits at ${(marketEfficiency * 100).toFixed(0)}%.`
    );
  }
  if (openBottleneck && parcels.length > 0 && state.passiveCashflowDelta > 0) {
    bubbles.push(
      nodeCount > 0
        ? 'Open markets, open ledgers — solar surplus boom, the co-op commons overflows!'
        : 'Permits are free and levies are light — the incubator hums, waiting for makers.'
    );
  }
  return bubbles;
}

export function stepSimulationTick(state, weather = DEFAULT_WEATHER) {
  const next = structuredClone(state);
  next.tick = (next.tick ?? 0) + 1;
  next.parcels = next.parcels ?? [];
  next.npcBubbles = [];

  const { policies } = next;
  next.permitDelaySeconds = getPermitDelaySeconds(policies);
  const marketEfficiency = computeMarketEfficiency(policies);

  const radiation = weather.shortwave_radiation ?? DEFAULT_WEATHER.shortwave_radiation;
  const wind = weather.wind_speed_10m ?? DEFAULT_WEATHER.wind_speed_10m;
  const solarFactor = radiation / 1000;
  next.solarFactor = solarFactor;
  next.windFactor = Math.min(1.5, wind / 12);

  // Property rights: integrity drift; Laffer curve: high-tier efficiency decay.
  const flightPenalty =
    policies.redistributionRate > LAFFER_FLIGHT_THRESHOLD
      ? (policies.redistributionRate - LAFFER_FLIGHT_THRESHOLD) * FLIGHT_EFFICIENCY_DECAY
      : 0;
  let migratedCount = 0;

  for (const parcel of next.parcels) {
    if (parcel.owner === 'player') {
      parcel.integrity = Math.min(100, parcel.integrity + STAKED_INTEGRITY_GROWTH);
    } else {
      parcel.integrity = Math.max(0, parcel.integrity - UNOWNED_INTEGRITY_DECAY);
    }
    next.windFactor = windFactorFor(parcel, wind);

    if (flightPenalty > 0) {
      const survivors = [];
      for (const node of parcel.nodes) {
        if (node.tier >= 2) {
          node.efficiency -= flightPenalty;
          if (node.efficiency < FLIGHT_MIGRATION_EFFICIENCY) {
            migratedCount += 1;
            continue;
          }
        }
        survivors.push(node);
      }
      parcel.nodes = survivors;
    }
  }

  // Effective supply vs demand, and the price-ceiling brownout rule.
  // Battery banks are dispatchable storage: they add reserve, not harvest.
  let effectiveSupply = 0;
  let harvestNodeCount = 0;
  let batteryDischargeCapacity = 0;
  let nodeValue = 0;
  let revenue = 0;
  for (const parcel of next.parcels) {
    const yieldMultiplier =
      parcel.owner === 'player' ? STAKED_YIELD_MULTIPLIER : UNOWNED_YIELD_MULTIPLIER;
    const windFactor = windFactorFor(parcel, wind);
    for (const node of parcel.nodes) {
      nodeValue += 100 * node.tier;

      if (isBatteryNode(node)) {
        batteryDischargeCapacity += batteryNodeDischargeKwh(node);
        continue;
      }

      harvestNodeCount += 1;
      const output =
        node.type === 'wind' ? WIND_NODE_OUTPUT * windFactor : SOLAR_NODE_OUTPUT * solarFactor;
      const scaledOutput = output * node.efficiency * (parcel.integrity / 100);
      effectiveSupply += scaledOutput;
      revenue += (1 + scaledOutput * 0.5) * yieldMultiplier * marketEfficiency;
    }
  }

  const brownout =
    policies.priceCapStrictness > PRICE_CAP_BROWNOUT_TRIGGER &&
    BASE_GRID_DEMAND + PER_NODE_GRID_DEMAND * harvestNodeCount > effectiveSupply;
  next.gridStatus = brownout ? 'BROWNOUT' : 'OPERATIONAL';
  next.autoBuildEnabled = !brownout;

  // Automatic makerspace construction (halted during brownouts).
  next.nodeCostSpent = 0;
  if (next.autoBuildEnabled) {
    for (const parcel of next.parcels) {
      if (
        parcel.owner === 'player' &&
        parcel.integrity >= MIN_INTEGRITY_FOR_BUILD &&
        parcel.nodes.length < MAX_NODES_PER_PARCEL &&
        next.capital >= NODE_BUILD_COST
      ) {
        parcel.nodes.push({
          id: `node-${next.tick}-${parcel.id}-${parcel.nodes.length}`,
          type: 'solar',
          tier: 1,
          efficiency: 1.0,
        });
        next.capital -= NODE_BUILD_COST;
        next.nodeCostSpent += NODE_BUILD_COST;
      }
    }
  }

  // Energy ledger and cashflow. Battery banks shave the shortfall first.
  const gridDemand = BASE_GRID_DEMAND + PER_NODE_GRID_DEMAND * harvestNodeCount;
  const currentStored = Math.max(0, next.energyStored ?? 0);
  const deficit = Math.max(0, gridDemand - effectiveSupply);
  const batteryDischarge = Math.min(deficit, batteryDischargeCapacity, currentStored);
  next.energyStored = Math.min(
    next.energyCapacity ?? 0,
    Math.max(0, currentStored + effectiveSupply - gridDemand + batteryDischarge)
  );
  next.passiveCashflowDelta = revenue;
  next.avatar.passiveCashflow = revenue;
  next.capital += revenue;
  next.netWorth = Math.max(next.netWorth, next.capital + nodeValue);
  next.avatar.incubatorTier = incubatorTierFor(next.netWorth);

  next.npcBubbles = collectCitizenBubbles(next, marketEfficiency, migratedCount);
  return next;
}

// --- Steward Badge reconciliation (cross-device commons standing) -----------------
//
// One steward, many devices. The edge ledger files { capital, net_worth,
// energy_surplus, incubator_tier } per player_id; this pure merge decides which
// purse keeps the seat. `forceRemote: true` is the steward explicitly importing
// another device's badge; the default hydration path only ever moves the purse
// upward, so offline progress is never clawed back by a stale filing.
// `localState` is never mutated.

const STEWARD_TIER_FLOOR = 1;
const STEWARD_TIER_CEILING = INCUBATOR_THRESHOLDS.length;

function finiteShelf(value, fallback) {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

// the charter rung a purse sits on, clamped to the 1..5 ladder
export function incubatorTierForNetWorth(netWorth) {
  const rung = incubatorTierFor(finiteShelf(netWorth, 0));
  return Math.min(STEWARD_TIER_CEILING, Math.max(STEWARD_TIER_FLOOR, rung));
}

export function reconcileStewardLedger(localState, remotePlayer, { forceRemote = false } = {}) {
  const local = { ...(localState ?? createInitialState()) };
  if (!remotePlayer || typeof remotePlayer !== 'object') return local;

  const localCapital = finiteShelf(local.capital, 0);
  const localNetWorth = finiteShelf(local.netWorth, 0);
  const localSurplus = finiteShelf(local.energySurplus, 0);

  const filedCapital = finiteShelf(remotePlayer.capital, localCapital);
  const filedNetWorth = finiteShelf(remotePlayer.net_worth, localNetWorth);
  const filedSurplus = finiteShelf(remotePlayer.energy_surplus, localSurplus);

  let capital = localCapital;
  let netWorth = localNetWorth;
  let energySurplus = localSurplus;

  if (forceRemote) {
    // the steward is carrying their standing across devices: the filed ledger wins
    capital = filedCapital;
    netWorth = filedNetWorth;
    energySurplus = filedSurplus;
  } else {
    // startup hydration: keep the higher snapshot so offline progress survives
    capital = Math.max(localCapital, filedCapital);
    netWorth = Math.max(localNetWorth, filedNetWorth);
    energySurplus = filedNetWorth > localNetWorth ? filedSurplus : localSurplus;
  }

  const avatar = { ...(local.avatar ?? {}) };
  avatar.incubatorTier = incubatorTierForNetWorth(netWorth);

  return { ...local, capital, netWorth, energySurplus, avatar };
}
