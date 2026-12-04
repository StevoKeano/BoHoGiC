import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  lngLatToWorldOffset,
  getIncubatorPropsForTier,
  loadThree,
  createMapAvatarLayer,
  mountIncubatorScene,
  startARScanner,
} from '../src/spatial-3d.js';

const HOME_BERTH = [-97.975, 30.355];
const surveyPlot = join(dirname(fileURLToPath(import.meta.url)), '..');

const TIER_PROPS = [
  ['basement_desk', 'soldering_bench', 'starter_laptop'],
  ['basement_desk', 'soldering_bench', 'starter_laptop', 'dual_monitors', 'battery_wall_pack'],
  [
    'basement_desk',
    'soldering_bench',
    'starter_laptop',
    'dual_monitors',
    'battery_wall_pack',
    'hydroponic_rack',
    'server_cabinet',
  ],
  [
    'basement_desk',
    'soldering_bench',
    'starter_laptop',
    'dual_monitors',
    'battery_wall_pack',
    'hydroponic_rack',
    'server_cabinet',
    'espresso_bar',
    'rooftop_skylight',
  ],
  [
    'basement_desk',
    'soldering_bench',
    'starter_laptop',
    'dual_monitors',
    'battery_wall_pack',
    'hydroponic_rack',
    'server_cabinet',
    'espresso_bar',
    'rooftop_skylight',
    'penthouse_loft_expansion',
    'holographic_grid_table',
  ],
];

// ---------------------------------------------------------------------------
// lngLatToWorldOffset — WGS84 berth → local ENU metres
// ---------------------------------------------------------------------------

test('lngLatToWorldOffset anchors the origin berth at the local ENU zero point', () => {
  assert.deepEqual(lngLatToWorldOffset(HOME_BERTH, HOME_BERTH), { x: 0, y: 0, z: 0 });
});

test('lngLatToWorldOffset walks north as negative z at WGS84 scale', () => {
  const off = lngLatToWorldOffset(HOME_BERTH, [-97.975, 30.356]);
  assert.equal(off.y, 0, 'the survey plane stays flat');
  assert.equal(off.x, 0, 'a pure latitude walk drifts no east–west metres');
  assert.ok(off.z < 0, 'north should land on negative z');
  assert.ok(
    Math.abs(off.z - -111.32) <= 0.5,
    `+0.001° lat should sit within 0.5 m of z = -111.32, got ${off.z}`
  );
});

test('lngLatToWorldOffset walks east as +x compressed by the origin latitude', () => {
  const off = lngLatToWorldOffset(HOME_BERTH, [-97.974, 30.355]);
  assert.equal(off.y, 0, 'the survey plane stays flat');
  assert.equal(off.z, 0, 'a pure longitude walk drifts no north–south metres');
  assert.ok(
    Math.abs(off.x - 96.06) <= 0.5,
    `+0.001° lng should sit within 0.5 m of x = 96.06, got ${off.x}`
  );
});

// ---------------------------------------------------------------------------
// getIncubatorPropsForTier — cumulative charter build-out
// ---------------------------------------------------------------------------

test('getIncubatorPropsForTier returns the cumulative prop charter for each tier', () => {
  for (let tier = 1; tier <= 5; tier += 1) {
    assert.deepEqual(
      getIncubatorPropsForTier(tier),
      TIER_PROPS[tier - 1],
      `charter tier ${tier} should unlock its cumulative props in order`
    );
  }
});

test('getIncubatorPropsForTier clamps tiers below 1 and above 5', () => {
  for (const low of [0, -1, -99]) {
    assert.deepEqual(getIncubatorPropsForTier(low), TIER_PROPS[0], `tier ${low} should clamp to 1`);
  }
  for (const high of [6, 7, 999]) {
    assert.deepEqual(
      getIncubatorPropsForTier(high),
      TIER_PROPS[4],
      `tier ${high} should clamp to the grand charter`
    );
  }
});

test('getIncubatorPropsForTier hands out a fresh crate every call', () => {
  const first = getIncubatorPropsForTier(3);
  const second = getIncubatorPropsForTier(3);
  assert.notStrictEqual(first, second, 'each call should hand back a fresh array');
  first.push('contraband_capacitor');
  assert.equal(second.length, 7, 'mutating one crate must not spoil the next');
});

// ---------------------------------------------------------------------------
// spatial rig export contracts — mount points + lazy THREE courier
// ---------------------------------------------------------------------------

test('the spatial rig exports its mount points and the lazy THREE courier', () => {
  for (const [name, fn] of Object.entries({
    createMapAvatarLayer,
    mountIncubatorScene,
    startARScanner,
    loadThree,
  })) {
    assert.equal(typeof fn, 'function', `${name} should be an exported function`);
  }
});

test('loadThree delivers an injected workshop rig without touching the cloud cache', async () => {
  const injectedRig = { marker: 'benched-three-rig' };
  assert.strictEqual(await loadThree(injectedRig), injectedRig);
});

test('loadThree falls back to the cached global THREE before reaching for the relay', async () => {
  const cachedRig = { marker: 'commons-cached-three' };
  const hadRig = 'THREE' in globalThis;
  const previousRig = globalThis.THREE;
  globalThis.THREE = cachedRig;
  try {
    assert.strictEqual(await loadThree(), cachedRig);
  } finally {
    if (hadRig) globalThis.THREE = previousRig;
    else delete globalThis.THREE;
  }
});

test('createMapAvatarLayer yields a maplibre custom-layer contract', () => {
  const layer = createMapAvatarLayer(() => HOME_BERTH, () => 0, { threeOverride: {} });
  assert.equal(layer.id, 'bohogic-avatar-3d');
  assert.equal(layer.type, 'custom');
  assert.equal(layer.renderingMode, '3d');
  for (const hook of ['onAdd', 'render']) {
    assert.equal(typeof layer[hook], 'function', `custom layer should expose ${hook}()`);
  }
});

// ---------------------------------------------------------------------------
// commons console wiring — app.js must harness the spatial rig
// ---------------------------------------------------------------------------

test('app.js harnesses the spatial rig for the survey loop and both domain stages', () => {
  const consoleSource = readFileSync(join(surveyPlot, 'src', 'app.js'), 'utf8');
  assert.ok(
    consoleSource.includes("from './spatial-3d.js'"),
    "app.js should import from './spatial-3d.js'"
  );
  for (const mountPoint of ['createMapAvatarLayer', 'mountIncubatorScene', 'startARScanner']) {
    assert.ok(
      consoleSource.includes(mountPoint),
      `app.js should reference the spatial rig mount point ${mountPoint}`
    );
  }
});

test('the commons console parses cleanly on the survey bench', () => {
  execFileSync(process.execPath, ['--check', join(surveyPlot, 'src', 'app.js')], {
    stdio: 'ignore',
  });
});
