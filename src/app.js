// BoHoGiC commons console — the browser-side steward of the homestead grid.
// Wires the simulation engine, terrain relays, and workshop acoustics into the
// radar map, district grid, 3D incubator, and AR scanner modes.

import {
  createInitialState,
  stepSimulationTick,
  computeMarketEfficiency,
  getPermitDelaySeconds,
  reconcileStewardLedger,
  incubatorTierForNetWorth,
  INCUBATOR_THRESHOLDS,
} from './sim-engine.js';
import {
  getSectorKey,
  fetchSectorPOIs,
  fetchLiveWeather,
  fetchParcelElevation,
  reverseGeocodeSector,
  fetchRemoteSector,
  postParcelClaim,
  fetchRemotePlayer,
  postPlayerLedger,
} from './api-client.js';
import { createAudioSynth } from './audio-synth.js';
import {
  createMapAvatarLayer,
  mountIncubatorScene,
  startARScanner,
} from './spatial-3d.js';
import { sanitizeStyleFilter } from './spatial.js';

export { sanitizeStyleFilter };

// --- commons constants -------------------------------------------------------------

const HOME_BASE = [-97.975, 30.355];
const LEDGER_KEY = 'bohogic:commons-ledger';
const PLAYER_ID_KEY = 'bohogic_player_id';
const STAKE_COST = 150;
const HARVEST_RADIUS_M = 40;
const SCANNER_RADIUS_M = 120;
const WALK_NUDGE_DEG = 0.00025;
const HARVEST_NODE_CAPITAL_BONUS = 25;
const HARVEST_NODE_ENERGY_BONUS = 15;
const TICK_MS = 1000;
const WEATHER_RECHECK_MS = 10 * 60 * 1000;

const NODE_BLUEPRINTS = {
  'solar-array': { kind: 'solar', tier: 1, cost: 200, heightM: 5, label: 'Solar Array' },
  'battery-bank': { kind: 'battery', tier: 1, cost: 220, heightM: 6, label: 'Battery Bank' },
  'hydro-farm': { kind: 'wind', tier: 2, cost: 420, heightM: 14, label: 'Hydro-Farm' },
  makerspace: { kind: 'makerspace', tier: 2, cost: 520, heightM: 10, label: 'Makerspace' },
};

const BATTERY_BANK_CAPACITY_KWH = 100;

// --- policy lab presets: three neighborhood rulebooks, one tap each -------------------
// Each preset only moves the three Commons Compact dials — the sim engine's own
// feedback loops (price-ceiling brownouts, permit queues, levy-driven capital
// flight, auto-build crews) do the demonstrating.
export const POLICY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'command-equity',
    label: 'Command & Equity',
    blurb: 'Strict price caps, heavy permitting, and a high sharing levy.',
    policies: Object.freeze({ priceCapStrictness: 0.8, permitStrictness: 0.7, redistributionRate: 0.45 }),
  }),
  Object.freeze({
    id: 'mixed-commons',
    label: 'Mixed Commons',
    blurb: 'Moderate regulation and balanced sharing.',
    policies: Object.freeze({ priceCapStrictness: 0.3, permitStrictness: 0.25, redistributionRate: 0.15 }),
  }),
  Object.freeze({
    id: 'open-homestead',
    label: 'Open Homestead & Voluntary Exchange',
    blurb: 'Uncapped market pricing, streamlined permitting, low redistribution.',
    policies: Object.freeze({ priceCapStrictness: 0, permitStrictness: 0, redistributionRate: 0.05 }),
  }),
]);

const POLICY_SLIDER_IDS = Object.freeze({
  priceCapStrictness: 'slider-price-cap',
  permitStrictness: 'slider-permit',
  redistributionRate: 'slider-redistribution',
});

const LAFFER_FLIGHT_LEVY = 0.18;
const PRICE_CAP_BITE = 0.4;
const PERMIT_FREE_STRICTNESS = 0.05;

const RESOURCE_HUES = {
  biomass: '#7fae7a',
  high_voltage_salvage: '#f2b134',
  community_credit: '#e6d158',
  solar_copper: '#e2874f',
};

// --- commons ledger persistence ------------------------------------------------------
function stewardBadgeIdSafe() {
  try {
    return stewardBadgeId ?? globalThis.localStorage?.getItem?.(PLAYER_ID_KEY) ?? null;
  } catch {
    return globalThis.localStorage?.getItem?.(PLAYER_ID_KEY) ?? null;
  }
}

function isStewardParcelOwner(parcel, stewardId = stewardBadgeIdSafe()) {
  if (!parcel) return false;
  if (parcel.owner === 'player' || parcel.steward === true) return true;
  if (!stewardId) return false;
  return (
    parcel.owner === stewardId ||
    parcel.player_id === stewardId ||
    parcel.owner_player_id === stewardId
  );
}

const BATTERY_NODE_ALIASES = new Set(['battery', 'battery-bank', 'batterybank']);

function batteryNodeAliasToken(value) {
  if (typeof value !== 'string') return null;
  const token = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return BATTERY_NODE_ALIASES.has(token) ? token : null;
}

function isBatteryNode(node) {
  if (!node) return false;
  return [node.kind, node.type, node.node_type, node.blueprint, node.label].some(
    (value) => batteryNodeAliasToken(value) !== null
  );
}

function batteryNodeCapacityKwh(node) {
  const raw =
    node?.capacityKwh ??
    node?.storageCapacityKwh ??
    node?.capacity ??
    node?.capacity_kwh ??
    BATTERY_BANK_CAPACITY_KWH;
  const capacity = Number.parseFloat(raw);
  return Number.isFinite(capacity) ? Math.max(0, capacity) : BATTERY_BANK_CAPACITY_KWH;
}

export function summarizeStakedAssets(parcels = [], stewardId = stewardBadgeId) {
  const playerParcels = (Array.isArray(parcels) ? parcels : []).filter((parcel) =>
    isStewardParcelOwner(parcel, stewardId)
  );

  let batteryCount = 0;
  let batteryCapacityKwh = 0;
  for (const parcel of playerParcels) {
    for (const node of parcel.nodes ?? []) {
      if (!isBatteryNode(node)) continue;
      batteryCount += 1;
      batteryCapacityKwh += batteryNodeCapacityKwh(node);
    }
  }

  return {
    parcelCount: playerParcels.length,
    batteryCount,
    batteryCapacityKwh,
    storageCapacityKwh: batteryCapacityKwh,
  };
}

export function formatStakedAssets(assets) {
  const parcelWord = assets.parcelCount === 1 ? 'parcel' : 'parcels';
  const batteryWord = assets.batteryCount === 1 ? 'battery' : 'batteries';
  return `${assets.parcelCount} ${parcelWord} · ${assets.batteryCount} ${batteryWord} · ${assets.batteryCapacityKwh} kWh storage`;
}
export function migrateStewardLedger(stewardState = null) {
  if (!stewardState || typeof stewardState !== 'object') return stewardState;
  if (stewardState.batteryChargeMigrated) return stewardState;

  const stewardId = stewardBadgeIdSafe();
  const capacity = Math.max(
    0,
    Math.min(
      stewardState.energyCapacity ?? 0,
      summarizeStakedAssets(stewardState.parcels ?? [], stewardId).batteryCapacityKwh ?? 0
    )
  );
  if (capacity > 0) {
    stewardState.energyStored = Math.min(
      stewardState.energyCapacity ?? 0,
      (stewardState.energyStored ?? 0) + capacity
    );
  }
  stewardState.batteryChargeMigrated = true;
  return stewardState;
}

function loadLedger() {
  let state;
  try {
    const raw = globalThis.localStorage?.getItem?.(LEDGER_KEY);
    if (!raw) return createInitialState();
    state = JSON.parse(raw);
  } catch {
    return createInitialState();
  }

  if (
    !state ||
    typeof state.capital !== 'number' ||
    !Array.isArray(state.parcels) ||
    !state.policies ||
    !state.avatar
  ) {
    return createInitialState();
  }

  try {
    return migrateStewardLedger(state);
  } catch {
    // a migration hiccup should never erase parcels the steward already filed
    return state;
  }
}

function saveLedger(state) {
  try {
    globalThis.localStorage.setItem(LEDGER_KEY, JSON.stringify(state));
  } catch {
    // a full browser vault must never interrupt the grid
  }
}

// --- survey geometry helpers ------------------------------------------------------------

function circlePolygon(lng, lat, radiusMeters, steps = 64) {
  const dLat = radiusMeters / 111320;
  const dLng = radiusMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  const ring = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([lng + dLng * Math.cos(angle), lat + dLat * Math.sin(angle)]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

function sectorSquareGeometry(sectorLat, sectorLon) {
  const east = sectorLon + 0.005;
  const north = sectorLat + 0.005;
  return {
    type: 'Polygon',
    coordinates: [[[sectorLon, sectorLat], [east, sectorLat], [east, north], [sectorLon, north], [sectorLon, sectorLat]]],
  };
}

function parseSectorKey(key) {
  const [latPart, lonPart] = key.split('_');
  return { lat: Number.parseFloat(latPart), lon: Number.parseFloat(lonPart) };
}

// --- boot the commons ---------------------------------------------------------------------

let weather = { shortwave_radiation: 800, wind_speed_10m: 8 };
let surveyPosition = { lng: HOME_BASE[0], lat: HOME_BASE[1] };
let surveyHeadingDeg = 0; // the compass line the steward last walked
let resourceNodes = [];
let activeBlueprint = null;
let stakeArmed = false;
let tickCount = 0;
let lastSectorKey = null;
let incubatorHandle = null;
let scannerHandle = null;

// keeps the build-tray selection glints honest when stake and blueprint
// states shift together (combined hatch, arming, field taps)
function syncBuildTraySelection(doc = globalThis.document) {
  const tray = doc?.getElementById?.('build-tray');
  if (!tray?.querySelectorAll) return;
  doc.getElementById('btn-stake-parcel')?.classList?.toggle('is-selected', stakeArmed);
  for (const buildBtn of tray.querySelectorAll('.build-btn[data-blueprint]')) {
    buildBtn.classList?.toggle('is-selected', activeBlueprint === buildBtn.dataset.blueprint);
  }
  doc
    .getElementById('btn-stake-battery')
    ?.classList?.toggle('is-selected', stakeArmed && activeBlueprint === COMBINED_STAKE_BLUEPRINT);
}

// the steward badge presented to the edge commons ledger — minted once and
// etched into the local vault so the same stewardship survives browser restarts
function forgeStewardBadge() {
  const fresh =
    globalThis.crypto?.randomUUID?.() ??
    `steward-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
  try {
    const vault = globalThis.localStorage;
    if (vault) {
      const etched = vault.getItem(PLAYER_ID_KEY);
      if (etched) return etched;
      vault.setItem(PLAYER_ID_KEY, fresh);
    }
  } catch {
    // vault dark — the badge only lives for this session
  }
  return fresh;
}

// the badge is mutable because a steward may link a different device's id at
// runtime — every edge-ledger filing reads it fresh through stewardBadge()
let stewardBadgeId = forgeStewardBadge();

let state = loadLedger();

export function getLedgerState() {
  return state;
}

// the steward badge relay: throttle, charter, and the filed-ledger shelf
const STEWARD_BADGE_SHELF = 'bohogic:steward-badge';
const STEWARD_FILING_INTERVAL_MS = 15000; // a purse shift files at most every 15s
const STEWARD_ID_CHARTER = /^[A-Za-z0-9-]{6,64}$/; // >= 6 alphanumeric / hyphen chars

const synth = createAudioSynth();

// post the canopy courier so the commons console stays serviceable off-grid
globalThis.navigator?.serviceWorker?.register?.('./sw.js');

// the survey chart CDN can run dark on an off-grid install — the console then
// drops to HUD-only mode while the commons heartbeat keeps on beating
const maplibregl = globalThis.maplibregl;

let map = null;
let avatarMarker = null;

if (maplibregl) {
  map = new maplibregl.Map({
    container: 'map',
    style: 'https://tiles.openfreemap.org/styles/liberty',
    center: HOME_BASE,
    zoom: 16.5,
    pitch: 60,
    attributionControl: true,
  });

  // the vector gauntlets shipped with the chart style compare against
  // properties some tiles omit, so the chart worker grumbles mid-sweep —
  // re-shield every layer's gauntlet whenever a style lands
  map.on('style.load', () => {
    for (const layer of map.getStyle()?.layers || []) {
      if (Array.isArray(layer.filter)) {
        map.setFilter(layer.id, sanitizeStyleFilter(layer.filter));
      }
    }
  });

  // patch any missing POI sprite wells with a transparent pixel so the chart
  // console stays quiet instead of spamming glyph warnings
  map.on('styleimagemissing', (e) => {
    if (e?.id && !map.hasImage(e.id)) {
      map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    }
  });

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

  avatarMarker = new maplibregl.Marker({ element: document.createElement('div') })
    .setLngLat([surveyPosition.lng, surveyPosition.lat])
    .addTo(map);
  avatarMarker.getElement().classList.add('avatar-marker');
}

function emptyFeatureCollection() {
  return { type: 'FeatureCollection', features: [] };
}

if (maplibregl) {
  map.on('load', () => {
    raiseDistrictBuildings();

  map.addSource('commons-rings', { type: 'geojson', data: emptyFeatureCollection() });
  map.addLayer({
    id: 'harvest-halo',
    type: 'fill',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'harvest'],
    paint: { 'fill-color': '#f2b134', 'fill-opacity': 0.14 },
  });
  map.addLayer({
    id: 'harvest-rim',
    type: 'line',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'harvest'],
    paint: { 'line-color': '#f2b134', 'line-width': 1.4, 'line-opacity': 0.7 },
  });
  map.addLayer({
    id: 'scanner-rim',
    type: 'line',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'scanner'],
    paint: { 'line-color': '#33c98b', 'line-width': 1.6, 'line-dasharray': [2, 3], 'line-opacity': 0.85 },
  });
  map.addLayer({
    id: 'staked-parcels',
    type: 'fill',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'parcel'],
    paint: { 'fill-color': '#33c98b', 'fill-opacity': 0.08 },
  });
  map.addLayer({
    id: 'parcel-fenceline',
    type: 'line',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'parcel'],
    paint: { 'line-color': '#33c98b', 'line-width': 1.2, 'line-dasharray': [1, 2] },
  });

  map.addLayer({
    id: 'neighbor-parcels',
    type: 'fill',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'neighbor-parcel'],
    paint: { 'fill-color': '#e2874f', 'fill-opacity': 0.07 },
  });
  map.addLayer({
    id: 'neighbor-fenceline',
    type: 'line',
    source: 'commons-rings',
    filter: ['==', ['get', 'ringKind'], 'neighbor-parcel'],
    paint: { 'line-color': '#e2874f', 'line-width': 1, 'line-dasharray': [2, 3] },
  });

  map.addSource('resource-nodes', { type: 'geojson', data: emptyFeatureCollection() });
  map.addLayer({
    id: 'resource-beacons',
    type: 'circle',
    source: 'resource-nodes',
    paint: {
      'circle-radius': 5,
      'circle-color': ['match', ['get', 'resource'], ...Object.entries(RESOURCE_HUES).flat(), '#9aa79a'],
      'circle-stroke-color': '#10241c',
      'circle-stroke-width': 1.5,
      'circle-opacity': 0.9,
    },
  });

  map.addSource('homestead-structures', { type: 'geojson', data: emptyFeatureCollection() });
  map.addLayer({
    id: 'homestead-structures-3d',
    type: 'fill-extrusion',
    source: 'homestead-structures',
    paint: {
      'fill-extrusion-color': ['match', ['get', 'kind'], 'solar', '#f2b134', 'battery', '#e2874f', 'makerspace', '#33c98b', '#7fae7a'],
      'fill-extrusion-height': ['get', 'heightM'],
      'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.92,
    },
  });

    map.addLayer(
      createMapAvatarLayer(
        () => [surveyPosition.lng, surveyPosition.lat],
        () => surveyHeadingDeg
      )
    );

    wakeTheCommons();
  });
}

// The commons heartbeat boots whether or not the chart CDN answered: HUD
// readouts, sector survey, weather relay, and the one-second simulation pulse.
function wakeTheCommons() {
  renderAll();
  settleSatelliteFix();
  runSectorSurvey();
  fetchWeatherFeed();
  setInterval(simulationTick, TICK_MS);
  setInterval(fetchWeatherFeed, WEATHER_RECHECK_MS);
}

// the DOM wiring and HUD-only heartbeat boot are deferred into
// rigCommonsConsole() so the commons console only wakes aboard a real browser
// (the survey bench imports this module inert)

function raiseDistrictBuildings() {
  // lift the district's building ledger so the evening canopy casts grid shadows;
  // the filter only rides along when the base ledger really carries one, since a
  // phantom undefined filter trips the chart's style validation
  const chartLayers = map.getStyle()?.layers || [];
  const baseBuildingLayer = chartLayers.find((layer) => layer['source-layer'] === 'building');

  const extrusionBlueprint = {
    id: 'building-extruded',
    type: 'fill-extrusion',
    source: baseBuildingLayer?.source ?? 'openmaptiles',
    'source-layer': baseBuildingLayer?.['source-layer'] ?? 'building',
    paint: {
      'fill-extrusion-color': '#22402f',
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 8],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
      'fill-extrusion-opacity': 0.8,
    },
  };
  if (Array.isArray(baseBuildingLayer?.filter)) {
    extrusionBlueprint.filter = baseBuildingLayer.filter;
  }
  map.addLayer(extrusionBlueprint);

  if (baseBuildingLayer) {
    map.setLayoutProperty(baseBuildingLayer.id, 'visibility', 'none');
  }
}

// --- satellite fix + dev walk -----------------------------------------------------------------

function settleSatelliteFix() {
  if (!('geolocation' in globalThis.navigator)) return;
  globalThis.navigator.geolocation.watchPosition(
    (fix) => {
      surveyPosition = { lng: fix.coords.longitude, lat: fix.coords.latitude };
      avatarMarker?.setLngLat(surveyPosition);
      onStewardMoved();
    },
    () => {
      // no fix, no fuss — the steward keeps walking from the last known berth
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
  );
}

function nudgeSteward(direction) {
  if (direction === 'n') {
    surveyPosition.lat += WALK_NUDGE_DEG;
    surveyHeadingDeg = 0;
  } else if (direction === 's') {
    surveyPosition.lat -= WALK_NUDGE_DEG;
    surveyHeadingDeg = 180;
  } else if (direction === 'e') {
    surveyPosition.lng += WALK_NUDGE_DEG;
    surveyHeadingDeg = 90;
  } else if (direction === 'w') {
    surveyPosition.lng -= WALK_NUDGE_DEG;
    surveyHeadingDeg = 270;
  } else {
    surveyPosition = { lng: HOME_BASE[0], lat: HOME_BASE[1] };
    surveyHeadingDeg = 0;
  }
  avatarMarker?.setLngLat(surveyPosition);
  map?.easeTo({ center: [surveyPosition.lng, surveyPosition.lat], duration: 300 });
  onStewardMoved();
}

function onStewardMoved() {
  const sectorKey = getSectorKey(surveyPosition.lat, surveyPosition.lng);
  if (sectorKey !== lastSectorKey) runSectorSurvey();
  renderRings();
  map?.triggerRepaint();
}

if (map) {
  map.on('click', async (event) => {
    surveyPosition = { lng: event.lngLat.lng, lat: event.lngLat.lat };
    avatarMarker?.setLngLat(surveyPosition);

    const tapped = await handleCommonsFieldTap({
      berth: surveyPosition,
      stakeArmed,
      blueprint: activeBlueprint,
      onStakeParcel: (berth) => stakeCurrentParcel(berth),
      onRaiseStructure: (blueprint, berth) => raiseStructure(blueprint, berth),
      onSurveyMoved: () => onStewardMoved(),
    });

    stakeArmed = tapped.stakeArmed;
    syncBuildTraySelection();
    globalThis.document
      ?.getElementById('btn-stake-battery')
      ?.setAttribute?.('aria-pressed', String(stakeArmed && activeBlueprint === COMBINED_STAKE_BLUEPRINT));
  });
}

// --- terrain relays ------------------------------------------------------------------------------

async function runSectorSurvey() {
  lastSectorKey = getSectorKey(surveyPosition.lat, surveyPosition.lng);
  const features = await fetchSectorPOIs(surveyPosition.lat, surveyPosition.lng);
  resourceNodes = features;
  const census = {
    type: 'FeatureCollection',
    features: resourceNodes.map((node) => ({
      type: 'Feature',
      properties: { id: node.id, type: node.type, resource: node.resource, amount: node.amount },
      geometry: { type: 'Point', coordinates: [node.lon, node.lat] },
    })),
  };
  const source = map?.getSource('resource-nodes');
  if (source) source.setData(census);

  // cross-check the edge commons ledger so stakes filed by fellow stewards
  // surface on the shared sector map; a dark wire simply keeps the solo census
  const filedLedger = await fetchRemoteSector(lastSectorKey);
  let neighborArrived = false;
  for (const filedParcel of filedLedger.parcels) {
    const parcelId = filedParcel.parcel_id ?? filedParcel.id;
    const owner = filedParcel.owner ?? filedParcel.owner_player_id ?? 'neighboring steward';
    if (!parcelId || owner === stewardBadgeId) continue;
    if (state.parcels.some((parcel) => parcel.id === parcelId)) continue;
    state.parcels.push({
      id: parcelId,
      lat: Number(filedParcel.lat ?? surveyPosition.lat),
      lon: Number(filedParcel.lon ?? surveyPosition.lng),
      elevation: Number(filedParcel.elevation ?? 100),
      owner,
      neighbor: true,
      integrity: Number(filedParcel.integrity ?? 60),
      nodes: [],
    });
    neighborArrived = true;
  }
  if (neighborArrived) renderRings();

  const place = await reverseGeocodeSector(surveyPosition.lat, surveyPosition.lng);
  if (place) {
    document.getElementById('hud-weather').dataset.place = place.label;
  }
}

async function fetchWeatherFeed() {
  const sky = await fetchLiveWeather(surveyPosition.lat, surveyPosition.lng);
  weather = {
    shortwave_radiation: sky.shortwave_radiation ?? 800,
    wind_speed_10m: sky.wind_speed_10m ?? 8,
  };
  const sunMark = sky.is_day ? '☀' : '☾';
  const skyShare = Math.round(sky.cloud_cover ?? 0);
  document.getElementById('hud-weather').textContent =
    `${Math.round(sky.temperature_2m ?? 24)}°C · ${sunMark} · sky ${skyShare}% · breeze ${Math.round(weather.wind_speed_10m)} km/h`;
}

export async function stakeCurrentParcel(berth = surveyPosition, deps = {}) {
  const stewardState = deps.stewardState ?? state;
  const stewardId = deps.stewardId ?? stewardBadgeId;
  const doc = deps.doc ?? globalThis.document;
  const workshop = deps.audioWorkshop ?? synth;
  const readElevation = deps.fetchElevation ?? fetchParcelElevation;
  const fileClaim = deps.fileClaim ?? postParcelClaim;
  const syncPurse = deps.syncPurse ?? ((options) => stewardSyncHandle?.syncPurse?.(options));

  const lat = Number(berth?.lat);
  const lon = Number(berth?.lng ?? berth?.lon);
  const sectorKey = getSectorKey(lat, lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    if ((stewardState.parcels ?? []).some((parcel) => parcel.id === sectorKey && isStewardParcelOwner(parcel, stewardId))) {
      return null;
    }
  }
  if ((stewardState.capital ?? 0) < STAKE_COST) return null;

  const elevation = await readElevation(lat, lon);
  stewardState.capital -= STAKE_COST;
  const quant = parseSectorKey(sectorKey);
  stewardState.parcels = stewardState.parcels ?? [];
  stewardState.parcels.push({
    id: sectorKey,
    lat: quant.lat,
    lon: quant.lon,
    elevation,
    owner: 'player',
    integrity: 60,
    nodes: [],
  });

  workshop.playDividend();
  saveLedger(stewardState);
  renderAll({ doc, stewardState, stewardId });

  // file the claim deed with the edge commons ledger in the background —
  // local stewardship never waits on the wire
  void fileClaim({
    sector_id: sectorKey,
    parcel_id: sectorKey,
    player_id: stewardId,
    lat: quant.lat,
    lon: quant.lon,
    policy_snapshot: { ...(stewardState.policies ?? {}) },
  });

  // a stake is a purse shift the badge relay should hear about immediately
  void syncPurse({ urgent: true });
  return stewardState.parcels.at(-1);
}

export async function handleCommonsFieldTap({
  berth,
  stakeArmed = false,
  blueprint = null,
  onStakeParcel,
  onRaiseStructure,
  onSurveyMoved,
} = {}) {
  if (stakeArmed && typeof onStakeParcel === 'function') {
    await onStakeParcel(berth);
  }
  if (blueprint && typeof onRaiseStructure === 'function') {
    await onRaiseStructure(blueprint, berth);
  }
  if (typeof onSurveyMoved === 'function') {
    await onSurveyMoved(berth);
  }

  return {
    stakeArmed: false,
    blueprint: blueprint ?? null,
  };
}

export function raiseStructure(blueprintKey, berth, deps = {}) {
  const blueprint = NODE_BLUEPRINTS[blueprintKey];
  if (!blueprint) return;

  const doc = deps.doc ?? globalThis.document;
  const stewardState = deps.stewardState ?? state;
  const stewardId = deps.stewardId ?? stewardBadgeId;
  const surveyChart = deps.map ?? map;
  const workshop = deps.audioWorkshop ?? synth;

  const lon = berth?.lng ?? berth?.lon;
  const sectorKey = getSectorKey(berth?.lat, lon);
  const parcel = (stewardState.parcels ?? []).find(
    (candidate) => candidate.id === sectorKey && isStewardParcelOwner(candidate, stewardId)
  );
  if (!parcel || (stewardState.capital ?? 0) < blueprint.cost) return;

  stewardState.capital = (stewardState.capital ?? 0) - blueprint.cost;
  parcel.nodes = parcel.nodes ?? [];

  const capacityKwh = blueprint.kind === 'battery' ? BATTERY_BANK_CAPACITY_KWH : null;
  const node = {
    id: `${blueprintKey}-${stewardState.tick ?? 0}-${parcel.nodes.length}`,
    type: blueprint.kind,
    kind: blueprint.kind,
    tier: blueprint.tier,
    efficiency: 1.0,
  };
  if (capacityKwh) {
    node.capacityKwh = capacityKwh;
    stewardState.energyCapacity = (stewardState.energyCapacity ?? 0) + capacityKwh;
    stewardState.energyStored = Math.min(
      stewardState.energyCapacity,
      (stewardState.energyStored ?? 0) + capacityKwh
    );
    stewardState.batteryChargeMigrated = true;
  }
  parcel.nodes.push(node);

  const source = surveyChart?.getSource?.('homestead-structures');
  if (source) {
    const census = source.getData ? source.getData() : emptyFeatureCollection();
    census.features.push({
      type: 'Feature',
      properties: { kind: blueprint.kind, heightM: blueprint.heightM },
      geometry: circlePolygon(lon, berth.lat, 6, 12),
    });
    source.setData(census);
  }

  workshop.playHarvest();
  saveLedger(stewardState);
  renderAll({ doc, stewardState, stewardId });
}

// --- map rendering ---------------------------------------------------------------------------------

function renderRings({ stewardState = state, stewardId = stewardBadgeId } = {}) {
  const features = [];
  features.push({
    type: 'Feature',
    properties: { ringKind: 'scanner' },
    geometry: { type: 'LineString', coordinates: circlePolygon(surveyPosition.lng, surveyPosition.lat, SCANNER_RADIUS_M).coordinates[0] },
  });
  for (const parcel of stewardState.parcels ?? []) {
    if (!isStewardParcelOwner(parcel, stewardId)) {
      // stakes filed by fellow stewards on the edge ledger — worn amber so the
      // commons grid shows shared occupation at a glance
      features.push({
        type: 'Feature',
        properties: { ringKind: 'neighbor-parcel' },
        geometry: sectorSquareGeometry(parcel.lat, parcel.lon),
      });
      continue;
    }
    features.push({
      type: 'Feature',
      properties: { ringKind: 'parcel' },
      geometry: sectorSquareGeometry(parcel.lat, parcel.lon),
    });
    for (const node of parcel.nodes ?? []) {
      features.push({
        type: 'Feature',
        properties: { ringKind: 'harvest' },
        geometry: circlePolygon(parcel.lon, parcel.lat, HARVEST_RADIUS_M),
      });
    }
  }
  const source = map?.getSource('commons-rings');
  if (source) source.setData({ type: 'FeatureCollection', features });
}

export function renderAll({ doc = globalThis.document, stewardState = state, stewardId = stewardBadgeId } = {}) {
  renderRings({ stewardState, stewardId });
  renderHud({ doc, stewardState, stewardId });
  renderPolicyReadouts({ doc, stewardState });
  renderIncubatorLadder({ doc, stewardState });
}

// --- HUD + citizen chatter ---------------------------------------------------------------------------

const currency = (value) => `$${Math.round(value).toLocaleString('en-US')}`;

export function renderHud({ doc = globalThis.document, stewardState = state, stewardId = stewardBadgeId } = {}) {
  if (!doc || !stewardState) return;

  const setReadout = (id, value) => {
    const readout = doc.getElementById(id);
    if (readout) readout.textContent = value;
  };

  setReadout('hud-networth', currency(stewardState.netWorth ?? stewardState.capital ?? 0));
  setReadout('hud-cashflow', `$${(stewardState.passiveCashflowDelta ?? 0).toFixed(2)}/tick`);
  setReadout(
    'hud-energy',
    `${Math.round(stewardState.energyStored ?? 0)} / ${stewardState.energyCapacity ?? 0} kWh`
  );

  const gridReadout = doc.getElementById('hud-grid-status');
  if (gridReadout) {
    gridReadout.textContent = stewardState.gridStatus ?? 'OPERATIONAL';
    if (!gridReadout.dataset) gridReadout.dataset = {};
    gridReadout.dataset.state = stewardState.gridStatus ?? 'OPERATIONAL';
  }

  const assets = summarizeStakedAssets(stewardState.parcels ?? [], stewardId);
  setReadout('hud-staked-assets', formatStakedAssets(assets));

  // keep the purchase popup's purse line live while a hatch is hovered or focused
  updatePurchaseCostPopup({ doc, stewardState });
}

// --- purchase cost popup: live purse vs. $150 / $220 / $370 hatches ---------------------
// The hover/focus popover spells out what stakeCurrentParcel() and raiseStructure()
// actually spend, in which order, and when they silently skip — plus the
// localStorage ledger check and Ctrl+F5 PWA cache refresh that clear stale reads.

const PURCHASE_POPUP_ID = 'purchase-cost-popup';
const COMBINED_STAKE_BLUEPRINT = 'battery-bank';
let purchasePopupFocus = null;

export function composePurchasePopupCopy({ blueprintKey = null, combined = false, stewardState = state } = {}) {
  const capital = Math.max(0, Math.round(stewardState?.capital ?? 0));
  const capitalLine = `Liquid capital: ${currency(capital)}`;
  const hintLine =
    "Stale HUD? Read localStorage.getItem('bohogic:commons-ledger') → capital, then refresh the PWA cache with Ctrl+F5.";

  if (combined) {
    const batteryCost = NODE_BLUEPRINTS[COMBINED_STAKE_BLUEPRINT]?.cost ?? 220;
    return {
      capitalLine,
      costs: [STAKE_COST, batteryCost, STAKE_COST + batteryCost],
      affordable: capital >= STAKE_COST + batteryCost,
      costsLine: `Stake Parcel $${STAKE_COST} + Battery Bank $${batteryCost} = $${STAKE_COST + batteryCost} combined`,
      orderLine: `Tap order: stakeCurrentParcel() first ($${STAKE_COST}), then raiseStructure('battery-bank') ($${batteryCost}).`,
      failureLine: `Silent skip: no battery lands unless the berth parcel is owned by 'player' and at least $${batteryCost} liquid capital remains after the $${STAKE_COST} stake ($${STAKE_COST + batteryCost} combined).`,
      hintLine,
    };
  }

  if (blueprintKey) {
    const blueprint = NODE_BLUEPRINTS[blueprintKey];
    if (!blueprint) return null;
    return {
      capitalLine,
      costs: [blueprint.cost],
      affordable: capital >= blueprint.cost,
      costsLine: `${blueprint.label}: $${blueprint.cost}`,
      orderLine: `raiseStructure('${blueprintKey}', berth) lands on the parcel under the survey reticle.`,
      failureLine: `Silent skip: nothing is raised unless the berth parcel is owned by 'player' and liquid capital covers $${blueprint.cost}.`,
      hintLine,
    };
  }

  return {
    capitalLine,
    costs: [STAKE_COST],
    affordable: capital >= STAKE_COST,
    costsLine: `Stake Parcel: $${STAKE_COST}`,
    orderLine: 'stakeCurrentParcel() claims the sector under the survey reticle for the steward.',
    failureLine: `Silent skip: no deed is filed if the sector is already the steward's or liquid capital drops under $${STAKE_COST}.`,
    hintLine,
  };
}

function paintPurchasePopupLines(doc, copy) {
  const setText = (id, value) => {
    const readout = doc?.getElementById?.(id);
    if (readout) readout.textContent = value;
  };
  setText('purchase-popup-capital', copy.capitalLine);
  setText('purchase-popup-costs', copy.costsLine);
  setText('purchase-popup-order', copy.orderLine);
  setText('purchase-popup-failure', copy.failureLine);
  setText('purchase-popup-hint', copy.hintLine);

  const capitalReadout = doc?.getElementById?.('purchase-popup-capital');
  if (capitalReadout?.classList) {
    capitalReadout.classList.toggle('is-affordable', copy.affordable);
    capitalReadout.classList.toggle('is-shortfall', !copy.affordable);
  }
}

export function updatePurchaseCostPopup({ doc = globalThis.document, stewardState = state } = {}) {
  if (!doc?.getElementById) return;
  const copy = composePurchasePopupCopy({
    blueprintKey: purchasePopupFocus?.blueprint ?? null,
    combined: purchasePopupFocus?.combined ?? false,
    stewardState,
  });
  if (!copy) return;
  paintPurchasePopupLines(doc, copy);
}

export function attachPurchaseCostPopup({ doc = globalThis.document, getState = () => state } = {}) {
  if (!doc?.querySelectorAll) return null;
  const popup = doc.getElementById?.(PURCHASE_POPUP_ID);
  const buttons = [...doc.querySelectorAll('#build-tray .build-btn')];
  if (!popup || buttons.length === 0) return null;

  const focusForButton = (button) =>
    button?.dataset?.combinedStake
      ? { combined: true, blueprint: null }
      : { combined: false, blueprint: button?.dataset?.blueprint ?? null };

  const isKeyboardFocus = (button) => {
    try {
      return typeof button?.matches !== 'function' ? true : button.matches(':focus-visible');
    } catch {
      return true;
    }
  };

  const placeWithinViewport = (button) => {
    const win = doc.defaultView ?? globalThis;
    const rect = button?.getBoundingClientRect?.() ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const vw = Number.isFinite(win?.innerWidth) ? win.innerWidth : 1024;
    const vh = Number.isFinite(win?.innerHeight) ? win.innerHeight : 768;
    const w = Number.isFinite(popup.offsetWidth) ? popup.offsetWidth : 300;
    const h = Number.isFinite(popup.offsetHeight) ? popup.offsetHeight : 160;

    let left = rect.right + 12;
    if (left + w > vw - 8) left = rect.left - w - 12;
    const maxLeft = Math.max(8, vw - w - 8);
    left = Math.min(Math.max(8, left), maxLeft);

    let top = rect.top;
    if (top + h > vh - 8) top = vh - h - 8;
    top = Math.max(8, top);

    if (popup.style) {
      popup.style.left = `${Math.round(left)}px`;
      popup.style.top = `${Math.round(top)}px`;
    }
  };

  const reveal = (button) => {
    purchasePopupFocus = focusForButton(button);
    updatePurchaseCostPopup({ doc, stewardState: getState() });
    placeWithinViewport(button);
    popup.classList?.add?.('is-open');
    popup.setAttribute?.('aria-hidden', 'false');
    button.setAttribute?.('aria-describedby', PURCHASE_POPUP_ID);
  };

  const conceal = (button) => {
    popup.classList?.remove?.('is-open');
    popup.setAttribute?.('aria-hidden', 'true');
    button?.removeAttribute?.('aria-describedby');
  };

  for (const button of buttons) {
    button.addEventListener?.('pointerenter', () => reveal(button));
    button.addEventListener?.('pointerleave', () => conceal(button));
    button.addEventListener?.('focus', () => {
      if (isKeyboardFocus(button)) reveal(button);
    });
    button.addEventListener?.('blur', () => conceal(button));
  }

  return {
    popup,
    refresh: () => updatePurchaseCostPopup({ doc, stewardState: getState() }),
    close: () => {
      conceal(purchasePopupFocus ? buttons.at(-1) : undefined);
      purchasePopupFocus = null;
    },
  };
}

const CHATTER_MIN_SPACING_TICKS = 12;
const CHATTER_MAX_BUBBLES = 2;
const CHATTER_BUBBLE_LIFETIME_MS = 5000;
const internalChatterLedger = { lastChatterUtterance: null, lastChatterTick: null };

export function releaseCitizenChatter({
  doc = globalThis.document,
  bubbles = state.npcBubbles,
  tick = tickCount,
  chatterLedger = internalChatterLedger,
  setTimeoutImpl = globalThis.setTimeout,
} = {}) {
  if (!doc) return;

  const layer = doc.getElementById('npc-bubble-layer');
  if (!layer) return;

  const candidate = Array.isArray(bubbles) ? bubbles[0] ?? null : null;
  const rested =
    chatterLedger.lastChatterTick === null ||
    tick - chatterLedger.lastChatterTick >= CHATTER_MIN_SPACING_TICKS;

  if (candidate && candidate !== chatterLedger.lastChatterUtterance && rested) {
    chatterLedger.lastChatterUtterance = candidate;
    chatterLedger.lastChatterTick = tick;

    const bubble = doc.createElement('div');
    bubble.className = 'npc-bubble';
    bubble.textContent = candidate;
    layer.appendChild(bubble);

    if (typeof setTimeoutImpl === 'function') {
      setTimeoutImpl(() => bubble.remove?.(), CHATTER_BUBBLE_LIFETIME_MS);
    }
  }

  while (layer.children && layer.children.length > CHATTER_MAX_BUBBLES) {
    const oldest = layer.children[0];
    if (oldest?.remove) oldest.remove();
    else break;
  }
}

// policy-driven citizen reactions: shortages, blackouts, permit queues, exodus
// rumors, and surplus booms read straight off the steward's current dials. These
// ride alongside the engine's own bubbles so the neighborhood reacts to whichever
// rulebook the steward is testing in the Policy Lab.
export function composePolicyChatter(stewardState = state) {
  const policies = stewardState.policies ?? {};
  const priceCap = policies.priceCapStrictness ?? 0;
  const levy = policies.redistributionRate ?? 0;
  const stored = Math.max(0, Math.round(stewardState.energyStored ?? 0));
  const capacity = Math.max(0, stewardState.energyCapacity ?? 0);
  const share = capacity > 0 ? stored / capacity : 1;
  const permitDelay = stewardState.permitDelaySeconds ?? getPermitDelaySeconds(policies);
  const tieredWorkshops = (stewardState.parcels ?? []).reduce(
    (sum, parcel) => sum + (parcel.nodes ?? []).filter((node) => node.tier >= 2).length,
    0
  );

  const bubbles = [];
  if (stewardState.gridStatus === 'BROWNOUT') {
    bubbles.push(
      'The lights are sagging — the price ceiling is throttling supply. Ease the cap and the grid steadies.'
    );
  } else if (capacity > 0 && share <= 0.15) {
    bubbles.push(
      `Batteries read ${stored} of ${capacity} kWh — a storage drought. Banks go up fastest with light permits.`
    );
  }
  if (permitDelay > 0) {
    bubbles.push(
      `New builds wait ${permitDelay}s in the permit queue — streamlined paperwork lets crews raise banks and arrays sooner.`
    );
  }
  if (levy > LAFFER_FLIGHT_LEVY && tieredWorkshops > 0) {
    bubbles.push(
      'Word on the lane: high-tier workshops are packing up — levies past 18% make the benches walk.'
    );
  }
  if (
    stewardState.gridStatus !== 'BROWNOUT' &&
    share >= 0.6 &&
    priceCap <= 0.15 &&
    (stewardState.passiveCashflowDelta ?? 0) > 0
  ) {
    bubbles.push(
      'Storage is brimming and the build crews are busy — voluntary exchange keeps the commons humming.'
    );
  }
  return bubbles;
}

// --- the heartbeat: one simulation tick per second ------------------------------------------------------

function simulationTick() {
  tickCount += 1;
  const previous = state;
  state = stepSimulationTick(state, weather);
  soundingTheSignals(previous, state);
  releaseCitizenChatter({ bubbles: [...(state.npcBubbles ?? []), ...composePolicyChatter(state)] });
  renderAll();
  saveLedger(state);
  // the badge relay files a shifted purse on its 15s throttle, and right away
  // when the steward just climbed an incubator tier
  const tierUp = state.avatar.incubatorTier > previous.avatar.incubatorTier;
  void stewardSyncHandle?.syncPurse?.({ urgent: tierUp });
  incubatorHandle?.update?.();
}

// adopt a ledger the steward relay handed back (hydration / badge link): the
// merged purse becomes the local truth, etched to the vault and re-rendered so
// staked parcels and battery banks surface in the HUD the moment they hydrate
export function adoptFiledLedger(merged, { doc = globalThis.document, stewardId = stewardBadgeId } = {}) {
  if (!merged) return false;
  state = merged;
  saveLedger(state);
  renderAll({ doc, stewardState: state, stewardId });
  renderIncubatorLadder({ doc, stewardState: state });
  incubatorHandle?.update?.();
  return true;
}

export function soundingTheSignals(previous, next, { synth: workshop = synth } = {}) {
  if (next.gridStatus === 'BROWNOUT' && previous.gridStatus !== 'BROWNOUT') {
    workshop.playBrownout();
  } else if (next.permitDelaySeconds > 0 && previous.permitDelaySeconds === 0) {
    workshop.playPermitFriction();
  } else if (next.avatar.incubatorTier > previous.avatar.incubatorTier) {
    workshop.playDividend();
  } else if (
    (next.passiveCashflowDelta ?? 0) > 0 &&
    (previous.passiveCashflowDelta ?? 0) <= 0
  ) {
    workshop.playHarvest();
  }
}

// --- commons compact (policy drawer) ---------------------------------------------------------------------
// the drawer toggle and policy sliders are harnessed in rigCommonsConsole()

export function renderPolicyReadouts({ doc = globalThis.document, stewardState = state } = {}) {
  if (!doc || !stewardState) return;

  const policies = stewardState.policies ?? {};
  const setReadout = (id, value) => {
    const readout = doc.getElementById(id);
    if (readout) readout.textContent = value;
  };

  const efficiency = computeMarketEfficiency(policies);
  setReadout('readout-market-efficiency', `${Math.round(efficiency * 100)}%`);
  setReadout('readout-permit-delay', `${getPermitDelaySeconds(policies)} s`);

  const tieredWorkshops = (stewardState.parcels ?? []).reduce(
    (sum, parcel) => sum + (parcel.nodes ?? []).filter((node) => node.tier >= 2).length,
    0
  );
  const flightRisk = (policies.redistributionRate ?? 0) > LAFFER_FLIGHT_LEVY && tieredWorkshops > 0;
  const flightReadout = doc.getElementById('readout-capital-flight');
  if (flightReadout) {
    flightReadout.textContent = flightRisk ? 'makerspace exodus risk' : 'stable';
    flightReadout.classList?.toggle('is-flight-risk', flightRisk);
  }

  const impact = doc.getElementById('policy-impact-readout');
  if (impact) impact.textContent = describePolicyImpact(stewardState);
}

// plain-language cause and effect for the Commons Compact drawer: why the current
// dials are easing or squeezing builds, storage, and cashflow. Descriptive, not
// prescriptive — the meters carry the argument, the note just reads them aloud.
export function describePolicyImpact(stewardState = state) {
  const policies = stewardState.policies ?? {};
  const priceCap = policies.priceCapStrictness ?? 0;
  const permitStrictness = policies.permitStrictness ?? 0;
  const levy = policies.redistributionRate ?? 0;
  const efficiency = computeMarketEfficiency(policies);

  const stored = Math.max(0, Math.round(stewardState.energyStored ?? 0));
  const capacity = Math.max(0, stewardState.energyCapacity ?? 0);
  const share = capacity > 0 ? stored / capacity : 1;
  const permitDelay = getPermitDelaySeconds(policies);

  const lines = [];
  if (priceCap > PRICE_CAP_BITE) {
    lines.push(
      `Price ceilings at ${Math.round(priceCap * 100)}% bite past the supply line — expect brownouts, drained banks, and stalled new builds.`
    );
  } else if (priceCap > 0.15) {
    lines.push(`Mild price caps shave market efficiency to ${Math.round(efficiency * 100)}% — harvest income dips a little.`);
  }
  if (permitDelay > 0) {
    lines.push(`Permit strictness queues every new build behind ~${permitDelay}s of paperwork — arrays and banks rise slower.`);
  }
  if (levy > LAFFER_FLIGHT_LEVY) {
    lines.push(
      `A ${Math.round(levy * 100)}% levy rides past 18%: high-tier workshops thin out and some migrate — that is capital flight in the meters.`
    );
  }
  if (priceCap <= 0.15 && permitStrictness <= PERMIT_FREE_STRICTNESS && levy <= LAFFER_FLIGHT_LEVY) {
    lines.push(
      `Caps off, permits streamlined, levy at ${Math.round(levy * 100)}% — efficiency near ${Math.round(efficiency * 100)}%, so crews deploy battery banks and solar arrays fast.`
    );
  }
  if (capacity > 0 && share < 0.25) {
    lines.push(`Stored Energy runs thin at ${stored} of ${capacity} kWh — trim the price cap or raise Battery Banks before the grid sags.`);
  } else if (capacity > 0 && share > 0.6) {
    lines.push(`Storage is brimming at ${stored} of ${capacity} kWh — the commons has room to grow.`);
  }
  return lines.join(' ') || 'The dials sit loose — watch Passive Cashflow climb as the crews build.';
}

// one-tap policy preset: set the three dials, light the matching preset hatch, and
// repaint the drawer readouts so the sim's next tick carries the experiment forward.
export function applyPolicyPreset(presetId, { doc = globalThis.document, stewardState = state } = {}) {
  const preset = POLICY_PRESETS.find((candidate) => candidate.id === presetId);
  if (!preset) return null;

  stewardState.policies = { ...(stewardState.policies ?? {}), ...preset.policies };

  if (doc) {
    for (const [policyKey, sliderId] of Object.entries(POLICY_SLIDER_IDS)) {
      const slider = doc.getElementById?.(sliderId);
      if (slider) slider.value = String(Math.round((preset.policies[policyKey] ?? 0) * 100));
    }
    for (const button of doc.querySelectorAll?.('.policy-preset[data-preset]') ?? []) {
      button.classList?.toggle('is-active', button.dataset?.preset === preset.id);
    }
  }

  renderPolicyReadouts({ doc, stewardState });
  saveLedger(stewardState);
  return preset;
}

// harness the Policy Lab presets and the three sliders onto the drawer; sliders stay
// fully manual, and nudging one steps the preset lighting aside.
export function attachPolicyLab({ doc = globalThis.document, getState = () => state } = {}) {
  if (!doc) return null;
  const drawer = doc.getElementById?.('policy-drawer');
  if (!drawer) return null;

  const policiesOf = () => {
    const stewardState = getState();
    stewardState.policies = stewardState.policies ?? {};
    return stewardState.policies;
  };
  const dimPresets = () => {
    for (const button of doc.querySelectorAll?.('.policy-preset[data-preset]') ?? []) {
      button.classList?.remove('is-active');
    }
  };

  for (const [policyKey, sliderId] of Object.entries(POLICY_SLIDER_IDS)) {
    doc.getElementById?.(sliderId)?.addEventListener?.('input', (event) => {
      policiesOf()[policyKey] = Number(event.target.value) / 100;
      dimPresets();
      renderPolicyReadouts({ doc, stewardState: getState() });
    });
  }

  for (const button of doc.querySelectorAll?.('.policy-preset[data-preset]') ?? []) {
    button.addEventListener?.('click', () => {
      applyPolicyPreset(button.dataset?.preset, { doc, stewardState: getState() });
    });
  }

  // boot paint: hydrate the dials from the filed ledger, light a matching preset hatch,
  // and read the telemetry aloud so the drawer speaks before the first tap.
  const bootPolicies = policiesOf();
  for (const [policyKey, sliderId] of Object.entries(POLICY_SLIDER_IDS)) {
    const slider = doc.getElementById?.(sliderId);
    if (slider && typeof bootPolicies[policyKey] === 'number') {
      slider.value = String(Math.round(bootPolicies[policyKey] * 100));
    }
  }
  const matchingPreset = POLICY_PRESETS.find((preset) =>
    Object.entries(preset.policies).every(
      ([policyKey, value]) => Math.abs((bootPolicies[policyKey] ?? 0) - value) < 0.001
    )
  );
  for (const button of doc.querySelectorAll?.('.policy-preset[data-preset]') ?? []) {
    button.classList?.toggle('is-active', Boolean(matchingPreset) && button.dataset?.preset === matchingPreset.id);
  }
  renderPolicyReadouts({ doc, stewardState: getState() });

  return { apply: (presetId) => applyPolicyPreset(presetId, { doc, stewardState: getState() }) };
}

// --- welcome modal: mutual-aid framing, then the policy-dial tour ----------------------

const WELCOME_SEEN_KEY = 'bohogic:welcome-seen';

// show the commons welcome once per device; the lab hatch unfolds the Commons Compact
// drawer so the three presets are one tap away. Every path is vault/DOM guarded.
export function attachCommonsWelcome({
  doc = globalThis.document,
  storage = globalThis.localStorage,
  onOpenPolicyLab = null,
} = {}) {
  const modal = doc?.getElementById?.('commons-welcome-modal');
  if (!modal) return null;

  let seen = false;
  try {
    seen = Boolean(storage?.getItem?.(WELCOME_SEEN_KEY));
  } catch {
    seen = false;
  }
  if (!seen) modal.hidden = false;

  const dismiss = () => {
    modal.hidden = true;
    try {
      storage?.setItem?.(WELCOME_SEEN_KEY, '1');
    } catch {
      // a dark vault just means the welcome rides along next visit too
    }
  };

  doc.getElementById?.('btn-commons-welcome-close')?.addEventListener?.('click', dismiss);
  doc.getElementById?.('btn-commons-welcome-lab')?.addEventListener?.('click', () => {
    dismiss();
    if (typeof onOpenPolicyLab === 'function') {
      onOpenPolicyLab();
      return;
    }
    const drawer = doc.getElementById?.('policy-drawer');
    drawer?.classList?.remove('is-collapsed');
    doc.getElementById?.('btn-policy-toggle')?.setAttribute?.('aria-expanded', 'true');
  });

  return {
    isOpen: () => !modal.hidden,
    open: () => {
      modal.hidden = false;
    },
    close: dismiss,
  };
}

// --- incubator bay ---------------------------------------------------------------------------------------

function renderIncubatorLadder({ doc = globalThis.document, stewardState = state } = {}) {
  if (!doc || !stewardState) return;
  const ladder = doc.getElementById('incubator-ladder');
  if (!ladder) return;

  const tier = stewardState.avatar?.incubatorTier ?? 1;
  ladder.textContent = '';
  INCUBATOR_THRESHOLDS.forEach((threshold, index) => {
    const rung = doc.createElement('li');
    rung.className = 'incubator-rung';
    const rungTier = index + 1;
    if (rungTier === tier) rung.classList?.add('is-current');
    rung.textContent = `Tier ${rungTier} — ${currency(threshold)} net worth`;
    ladder.appendChild(rung);
  });

  const nextThreshold = INCUBATOR_THRESHOLDS[tier];
  const hint = doc.getElementById('incubator-next-hint');
  if (hint) {
    hint.textContent = nextThreshold
      ? `next charter tier at ${currency(nextThreshold)} net worth`
      : 'grand charter tier reached — the commons hums at full tilt';
  }
}

// --- AR scanner ---------------------------------------------------------------------------------------------

// the domain mode switcher, egress hatches, and the Escape key all funnel
// through setDomainMode() / attachDomainSwitcher() near the foot of this file,
// so every exit tears the WebGL + camera rig down the same way and lands the
// steward back on the Radar Map.

// --- AR scanner ---------------------------------------------------------------------------------------------

function bankHarvestNode() {
  state.capital += HARVEST_NODE_CAPITAL_BONUS;
  state.energyStored = Math.min(
    state.energyCapacity,
    state.energyStored + HARVEST_NODE_ENERGY_BONUS
  );
  synth.playHarvest();
  saveLedger(state);
  renderAll();
}

// --- domain egress: one switch that always lands on the Radar Map -------------------------

// the commons console only wakes its DOM wiring aboard a real browser — the
// survey bench imports this module inert, so the switcher must probe for a
// live console before it touches a single node
function hasCommonsConsole() {
  return (
    typeof globalThis.document !== 'undefined' &&
    typeof globalThis.document.getElementById === 'function' &&
    Boolean(globalThis.document.getElementById('mode-switcher'))
  );
}

// the field kit the switcher leans on is injectable so the operations bunker can
// rehearse egress with a benched chart and a dummy lens instead of real hardware
const DOMAIN_DEPS = {
  doc: () => globalThis.document,
  mapRef: () => map,
  mountIncubator: mountIncubatorScene,
  startScanner: startARScanner,
};

// the single gate between domains — mode selectors, both egress hatches, and the
// Escape key all funnel through here so every exit dismantles the WebGL/camera
// rig identically, re-lights the Radar Map selector, and resizes the chart
export function setDomainMode(mode, deps = DOMAIN_DEPS) {
  const doc = deps.doc();
  if (!doc) return;
  const surveyChart = deps.mapRef();

  doc.body.dataset.mode = mode;
  const incubatorContainer = doc.getElementById('incubator-container');
  const arOverlay = doc.getElementById('ar-overlay');
  if (incubatorContainer) incubatorContainer.hidden = mode !== 'incubator';
  if (arOverlay) arOverlay.hidden = mode !== 'ar';

  for (const button of doc.querySelectorAll('.mode-btn[data-mode]')) {
    button.classList.toggle('is-active', button.dataset.mode === mode);
  }

  if (mode === 'map') surveyChart?.easeTo?.({ pitch: 60, zoom: 16.5, duration: 700 });
  if (mode === 'district') surveyChart?.easeTo?.({ pitch: 0, zoom: 15, duration: 700 });

  if (mode !== 'incubator') {
    incubatorHandle?.dispose?.();
    incubatorHandle = null;
  } else if (!incubatorHandle) {
    incubatorHandle = deps.mountIncubator(incubatorContainer, () => state);
  }

  if (mode !== 'ar') {
    scannerHandle?.stop?.();
    scannerHandle = null;
  } else if (!scannerHandle) {
    const hint = doc.getElementById('ar-hint');
    if (hint) {
      hint.textContent = 'tap the lens to bank a crystallized harvest node into the commons vault';
    }
    scannerHandle = deps.startScanner(
      doc.getElementById('ar-video'),
      doc.getElementById('ar-canvas'),
      bankHarvestNode
    );
  }

  if (mode === 'map') surveyChart?.resize?.();
  if (globalThis.document) renderIncubatorLadder();
}

// harness the mode switcher, both Return-to-Radar-Map hatches, and the Escape
// key onto setDomainMode so egress stays reachable on desktop and iPad Safari
export function attachDomainSwitcher(deps = DOMAIN_DEPS) {
  const doc = deps.doc();
  if (!doc) return;

  for (const button of doc.querySelectorAll('.mode-btn[data-mode]')) {
    button.addEventListener('click', () => setDomainMode(button.dataset.mode, deps));
  }

  doc.getElementById('btn-exit-incubator')?.addEventListener('click', () => setDomainMode('map', deps));
  doc.getElementById('btn-exit-ar')?.addEventListener('click', () => setDomainMode('map', deps));

  globalThis.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const currentMode = doc.body?.dataset?.mode;
    if (currentMode === 'incubator' || currentMode === 'ar') setDomainMode('map', deps);
  });
}

// acoustic damper hatch: one switch between the feedback workshop's audible
// signals and quiet stewardship — aria-pressed carries the pressed state
function setMuteHatchState(button, workshop) {
  const quiet = Boolean(workshop.isMuted());
  button.setAttribute('aria-pressed', String(quiet));
  button.textContent = quiet ? 'Sound: Off' : 'Sound: On';
}

export function attachMuteToggle({ doc = globalThis.document, audioWorkshop = synth } = {}) {
  if (!doc) return;

  const hatch = doc.getElementById('btn-mute-audio');
  if (!hatch) return;

  setMuteHatchState(hatch, audioWorkshop);
  hatch.addEventListener('click', () => {
    audioWorkshop.setMuted(!audioWorkshop.isMuted());
    setMuteHatchState(hatch, audioWorkshop);
  });
}

// commons field guide: an i-in-a-circle HUD hatch for the readouts, build tray,
// policies, and map actions. The panel ships hidden in the console shell so the
// survey bench can inspect it without waking a modal overlay in Node.
export function attachCommonsHelp({ doc = globalThis.document } = {}) {
  const hatch = doc?.getElementById?.('btn-commons-help');
  const panel = doc?.getElementById?.('commons-help-panel');
  if (!hatch || !panel) return null;

  hatch.setAttribute?.('aria-expanded', 'false');

  const announce = (open) => hatch.setAttribute('aria-expanded', String(open));
  const closeGuide = () => {
    panel.hidden = true;
    announce(false);
  };
  const openGuide = () => {
    panel.hidden = false;
    announce(true);
  };
  const toggleGuide = () => (panel.hidden ? openGuide() : closeGuide());

  hatch.addEventListener('click', toggleGuide);

  const closeHatch = doc.getElementById?.('btn-close-commons-help');
  closeHatch?.addEventListener?.('click', closeGuide);

  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('keydown', (event) => {
      if (event?.key === 'Escape') closeGuide();
    });
  }

  return {
    isOpen: () => !panel.hidden,
    open: openGuide,
    close: closeGuide,
    toggle: toggleGuide,
  };
}

// --- steward badge: one commons standing, every device ---------------------------------
//
// The edge commons ledger files a purse per steward id — capital, net worth, stored
// surplus, and incubator tier. Claim that id once and a phone, an iPad, and a
// workshop PC all read the same standing: startup hydration pulls the filed ledger
// (never clawing back offline progress), the purse is filed back on a 15s throttle,
// and a parcel stake or charter tier-up files immediately. Every path below is
// DOM/vault guarded so the survey bench keeps importing this module inert.

// the last ledger this device read or filed, kept beside the badge id
let stewardSyncHandle = null;

export function sanitizeStewardBadgeId(rawId) {
  const badgeId = typeof rawId === 'string' ? rawId.trim() : '';
  return STEWARD_ID_CHARTER.test(badgeId) ? badgeId : null;
}

// the papers the relay expects on POST /api/player
export function stewardLedgerPapers(ledger, badgeId, nowMs = Date.now()) {
  const netWorthVal = Number(ledger?.netWorth) || 0;
  let thresholdTier = 1;
  if (Array.isArray(INCUBATOR_THRESHOLDS)) {
    for (let i = 0; i < INCUBATOR_THRESHOLDS.length; i += 1) {
      if (netWorthVal >= INCUBATOR_THRESHOLDS[i]) thresholdTier = i + 1;
    }
  }
  const avatarTier = Number.isFinite(ledger?.avatar?.incubatorTier) ? ledger.avatar.incubatorTier : 1;
  const rung = Math.min(
    Array.isArray(INCUBATOR_THRESHOLDS) ? INCUBATOR_THRESHOLDS.length : 5,
    Math.max(1, thresholdTier, avatarTier)
  );
  return {
    player_id: badgeId,
    capital: Number(ledger?.capital) || 0,
    net_worth: Number(ledger?.netWorth) || 0,
    energy_surplus: Number(ledger?.energySurplus) || 0,
    incubator_tier: rung,
    updated_ms: nowMs,
  };
}

export function stewardLedgerFilingDue({
  nowMs = Date.now(),
  lastFiledMs = 0,
  purseChanged = false,
  urgent = false,
  intervalMs = STEWARD_FILING_INTERVAL_MS,
} = {}) {
  if (!purseChanged) return false;
  if (urgent) return true;
  const since = Number.isFinite(lastFiledMs) ? lastFiledMs : 0;
  return nowMs - since >= intervalMs;
}

// local progress leads the filed ledger, so the merged purse should be pushed back
export function localLedgerOutpacesFiling(ledger, remotePlayer) {
  if (!ledger || !remotePlayer) return false;
  const capital = Number(ledger.capital) || 0;
  const netWorth = Number(ledger.netWorth) || 0;
  return (
    netWorth > (Number(remotePlayer.net_worth) || 0) ||
    capital > (Number(remotePlayer.capital) || 0)
  );
}

function readStewardBadgeId(storage = globalThis.localStorage) {
  try {
    const etched = storage?.getItem?.(PLAYER_ID_KEY);
    return typeof etched === 'string' && etched.trim() ? etched.trim() : null;
  } catch {
    return null; // a dark vault simply means no badge claimed on this device
  }
}

function etchStewardShelf(key, value, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(key, value);
  } catch {
    // a full browser vault must never interrupt the grid
  }
}

function reportStewardSync(doc, message, kind = 'info') {
  const readout = doc?.getElementById?.('steward-sync-status');
  if (!readout) return;
  readout.textContent = message;
  readout.dataset.state = kind;
}

// harness the badge hatch, its drawer, the copy hatch, and the id link field.
// Returns the controller the heartbeat and the stake handler lean on, or null
// when the console shell was never rigged with the badge hardware.
export function attachStewardBadge({
  doc = globalThis.document,
  getState = () => state,
  adoptState = null,
  storage = globalThis.localStorage,
  fetchImpl = globalThis.fetch,
  clock = () => Date.now(),
  clipboard = globalThis.navigator?.clipboard,
  refreshIncubatorProps = null,
  onBadgeLinked = null,
} = {}) {
  const hatch = doc?.getElementById?.('btn-steward-badge');
  const drawer = doc?.getElementById?.('steward-badge-drawer');
  if (!hatch || !drawer) return null;
  hatch.setAttribute?.('aria-expanded', 'false');

  const copyHatch = doc.getElementById('btn-copy-steward-id');
  const idField = doc.getElementById('input-steward-id');
  const linkHatch = doc.getElementById('btn-link-steward-id');

  let activeBadgeId = readStewardBadgeId(storage);
  let lastFiledMs = 0;
  let lastFiledPurse = null;

  const announce = (unfolded) => hatch.setAttribute('aria-expanded', String(unfolded));
  const foldDrawer = () => {
    drawer.hidden = true;
    announce(false);
  };
  const unfoldDrawer = () => {
    drawer.hidden = false;
    announce(true);
  };

  hatch.addEventListener('click', () => {
    if (drawer.hidden) unfoldDrawer();
    else foldDrawer();
  });

  // Escape folds the drawer the same way the egress hatches do
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('keydown', (event) => {
      if (event?.key === 'Escape') foldDrawer();
    });
  }

  async function copyBadgeId() {
    if (!activeBadgeId) {
      reportStewardSync(
        doc,
        'no steward badge claimed on this device yet — type an id below and tap Link id',
        'warn'
      );
      return false;
    }
    if (typeof clipboard?.writeText === 'function') {
      try {
        await clipboard.writeText(activeBadgeId);
        reportStewardSync(doc, `badge ${activeBadgeId} copied — show it to your other device`, 'good');
        return true;
      } catch {
        // the clipboard denied us; read the id out into the status line instead
      }
    }
    reportStewardSync(doc, `badge ${activeBadgeId} — copy it by hand: ${activeBadgeId}`, 'info');
    return false;
  }

  async function fileLedger({ nowMs = clock() } = {}) {
    const ledger = getState();
    if (!ledger || !activeBadgeId) return false;
    const papers = stewardLedgerPapers(ledger, activeBadgeId, nowMs);
    const filed = await postPlayerLedger(papers, { fetchImpl });
    if (!filed.ok) {
      reportStewardSync(doc, 'the steward relay is dark — this device keeps tending the ledger', 'warn');
      return false;
    }
    lastFiledMs = nowMs;
    lastFiledPurse = { capital: papers.capital, netWorth: papers.net_worth };
    etchStewardShelf(STEWARD_BADGE_SHELF, JSON.stringify(papers), storage);
    reportStewardSync(doc, `commons ledger filed for badge ${activeBadgeId}`, 'good');
    return true;
  }

  // the heartbeat hook: file a shifted purse at most every 15 seconds, unless a
  // parcel stake or an incubator tier-up demands the filing right now
  async function syncPurse({ urgent = false, nowMs = clock() } = {}) {
    const ledger = getState();
    if (!ledger || !activeBadgeId) return false;
    const purse = { capital: Number(ledger.capital) || 0, netWorth: Number(ledger.netWorth) || 0 };
    const purseChanged =
      !lastFiledPurse ||
      purse.capital !== lastFiledPurse.capital ||
      purse.netWorth !== lastFiledPurse.netWorth;
    if (!stewardLedgerFilingDue({ nowMs, lastFiledMs, purseChanged, urgent })) return false;
    return fileLedger({ nowMs });
  }

  async function linkStewardId(rawId) {
    const badgeId = sanitizeStewardBadgeId(rawId ?? idField?.value);
    if (!badgeId) {
      reportStewardSync(
        doc,
        `a steward id needs at least six letters, digits, or hyphens — your badge stays ${activeBadgeId ?? 'unclaimed'}`,
        'warn'
      );
      return false;
    }

    reportStewardSync(doc, `querying the steward relay for ${badgeId}…`, 'pending');
    const packet = await fetchRemotePlayer(badgeId, { fetchImpl });
    if (!packet.ok) {
      // never overwrite the active badge on a 404 or a dark relay
      reportStewardSync(
        doc,
        packet.notFound
          ? `no ledger is filed under ${badgeId} — your badge stays ${activeBadgeId ?? 'unclaimed'}`
          : `the steward relay is offline — your badge stays ${activeBadgeId ?? 'unclaimed'}`,
        'warn'
      );
      return false;
    }

    const merged = reconcileStewardLedger(getState(), packet.player, { forceRemote: true });
    activeBadgeId = badgeId;
    stewardBadgeId = badgeId;
    etchStewardShelf(PLAYER_ID_KEY, badgeId, storage);
    etchStewardShelf(
      STEWARD_BADGE_SHELF,
      JSON.stringify(stewardLedgerPapers(merged, badgeId, clock())),
      storage
    );
    adoptState?.(merged, { doc });
    refreshIncubatorProps?.();
    onBadgeLinked?.(badgeId);
    lastFiledMs = clock();
    lastFiledPurse = {
      capital: Number(merged.capital) || 0,
      netWorth: Number(merged.netWorth) || 0,
    };
    reportStewardSync(doc, `badge ${badgeId} linked — this device now tends that commons standing`, 'good');
    return true;
  }

  copyHatch?.addEventListener('click', () => {
    void copyBadgeId();
  });
  linkHatch?.addEventListener('click', () => {
    void linkStewardId();
  });

  reportStewardSync(
    doc,
    activeBadgeId
      ? `badge ${activeBadgeId} claimed on this device`
      : 'no steward badge claimed on this device yet — type an id below and tap Link id',
    'info'
  );

  return {
    badgeId: () => activeBadgeId,
    isOpen: () => !drawer.hidden,
    open: unfoldDrawer,
    close: foldDrawer,
    toggle: () => (drawer.hidden ? unfoldDrawer() : foldDrawer()),
    copyBadgeId,
    linkStewardId,
    fileLedger,
    syncPurse,
  };
}

// startup hydration: pull this badge's filed ledger, reconcile it against local
// progress (never overwriting offline ground), and push the merged purse back
// when this device was the one that led
export async function hydrateStewardLedger({
  doc = globalThis.document,
  getState = () => state,
  adoptState = null,
  storage = globalThis.localStorage,
  fetchImpl = globalThis.fetch,
  clock = () => Date.now(),
  badgeId,
} = {}) {
  const claimed = badgeId ?? readStewardBadgeId(storage);
  const localLedger = getState();

  if (!claimed) {
    reportStewardSync(
      doc,
      'no steward badge claimed on this device yet — open the Steward Badge hatch to link one',
      'info'
    );
    return { ok: false, reason: 'unclaimed', state: localLedger, ahead: false, filed: false };
  }

  const packet = await fetchRemotePlayer(claimed, { fetchImpl });
  if (!packet.ok) {
    reportStewardSync(
      doc,
      packet.notFound
        ? `no ledger is filed under ${claimed} yet — this device keeps the ledger`
        : 'the steward relay is offline — tending the commons from local progress',
      'warn'
    );
    return { ok: false, reason: packet.notFound ? 'not-found' : 'offline', state: localLedger, ahead: false, filed: false };
  }

  const merged = reconcileStewardLedger(localLedger, packet.player, { forceRemote: false });
  adoptState?.(merged, { doc });
  etchStewardShelf(
    STEWARD_BADGE_SHELF,
    JSON.stringify(stewardLedgerPapers(merged, claimed, clock())),
    storage
  );

  const ahead = localLedgerOutpacesFiling(localLedger, packet.player);
  const filed = ahead
    ? (await postPlayerLedger(stewardLedgerPapers(merged, claimed, clock()), { fetchImpl })).ok
    : false;

  reportStewardSync(
    doc,
    ahead
      ? `badge ${claimed} hydrated — local progress led, so this device filed the ledger`
      : `badge ${claimed} hydrated — the filed ledger leads, this device follows`,
    'good'
  );
  return { ok: true, reason: 'hydrated', state: merged, ahead, filed };
}

// the steward's field rig: every HUD control, tray, and drawer harnessed once a
// live console is aboard. Kept out of the module top level so the survey bench
// can import the controller without tripping over absent DOM hardware.
export function rigCommonsConsole() {
  globalThis.addEventListener('pointerdown', () => synth.unlock(), { once: true });
  attachMuteToggle();
  attachCommonsHelp();
  attachCommonsWelcome();

  document.getElementById('btn-dev-walk').addEventListener('click', () => {
    const pad = document.getElementById('dev-dpad');
    const toggle = document.getElementById('btn-dev-walk');
    pad.hidden = !pad.hidden;
    toggle.setAttribute('aria-expanded', String(!pad.hidden));
  });

  for (const padBtn of document.querySelectorAll('#dev-dpad .dpad-btn')) {
    padBtn.addEventListener('click', () => nudgeSteward(padBtn.dataset.nudge));
  }

  for (const buildBtn of document.querySelectorAll('#build-tray .build-btn[data-blueprint]')) {
    buildBtn.addEventListener('click', () => {
      if (activeBlueprint === buildBtn.dataset.blueprint) {
        activeBlueprint = null;
        buildBtn.classList.remove('is-selected');
      } else {
        document.querySelectorAll('#build-tray .build-btn').forEach((b) => b.classList.remove('is-selected'));
        activeBlueprint = buildBtn.dataset.blueprint;
        buildBtn.classList.add('is-selected');
        if (stakeArmed) document.getElementById('btn-stake-parcel')?.classList.add('is-selected');
      }
    });
  }

  document.getElementById('btn-stake-parcel').addEventListener('click', () => {
    stakeArmed = !stakeArmed;
    document.getElementById('btn-stake-parcel').classList.toggle('is-selected', stakeArmed);
    syncBuildTraySelection();
  });

  // the combined Stake Parcel + Battery Bank hatch arms both halves at once:
  // the next field tap runs stakeCurrentParcel() ($150) then
  // raiseStructure('battery-bank', berth) ($220) — $370 liquid total.
  const combinedHatch = document.getElementById('btn-stake-battery');
  combinedHatch?.addEventListener('click', () => {
    const engaged = stakeArmed && activeBlueprint === COMBINED_STAKE_BLUEPRINT;
    stakeArmed = !engaged;
    activeBlueprint = engaged ? null : COMBINED_STAKE_BLUEPRINT;
    combinedHatch.setAttribute('aria-pressed', String(!engaged));
    syncBuildTraySelection();
  });

  attachPurchaseCostPopup({ doc: document, getState: () => state });

  const drawer = document.getElementById('policy-drawer');
  document.getElementById('btn-policy-toggle').addEventListener('click', () => {
    drawer.classList.toggle('is-collapsed');
    const expanded = !drawer.classList.contains('is-collapsed');
    document.getElementById('btn-policy-toggle').setAttribute('aria-expanded', String(expanded));
  });

  // Policy Lab: one-tap preset hatches plus the three manual dials, all harness
  // onto the drawer so the sim's feedback loops carry each experiment forward.
  attachPolicyLab();

  attachDomainSwitcher();

  // the steward badge relay: hatch + drawer + copy/link hatches get their
  // handlers here, startup hydration pulls the filed ledger, and the heartbeat
  // / stake paths file the purse back through stewardSyncHandle
  stewardSyncHandle = attachStewardBadge({
    getState: () => state,
    adoptState: adoptFiledLedger,
    refreshIncubatorProps: () => {
      renderIncubatorLadder();
      incubatorHandle?.update?.();
    },
    onBadgeLinked: () => renderIncubatorLadder(),
  });

  void hydrateStewardLedger({ getState: () => state, adoptState: adoptFiledLedger });

  // chart CDN dark — wake the HUD-only heartbeat only once a real console is aboard
  if (!map) wakeTheCommons();
}

if (hasCommonsConsole()) rigCommonsConsole();
