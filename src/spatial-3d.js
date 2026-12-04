// BoHoGiC spatial rig — the three-dimensional face of the commons:
// a steward figurine + solar beacon flying over the radar map, an isometric
// cutaway of the maker incubator, and the AR scanner lens that ghosts a
// crystalline energy node across the physical world.
//
// The THREE courier is fetched lazily via loadThree() so the Node survey
// bench never trips over the cloud relay's URL scheme — no static sky-imports.

const EARTH_RADIUS_M = 6378137; // WGS84 equatorial radius of the homestead globe
const DEG_TO_RAD = Math.PI / 180;

const INCUBATOR_CHARTER = Object.freeze([
  Object.freeze(['basement_desk', 'soldering_bench', 'starter_laptop']),
  Object.freeze(['dual_monitors', 'battery_wall_pack']),
  Object.freeze(['hydroponic_rack', 'server_cabinet']),
  Object.freeze(['espresso_bar', 'rooftop_skylight']),
  Object.freeze(['penthouse_loft_expansion', 'holographic_grid_table']),
]);

export async function loadThree(threeOverride) {
  return (
    threeOverride ||
    globalThis.THREE ||
    (await import('https://cdnjs.cloudflare.com/ajax/libs/three.js/0.187.0/three.module.min.js'))
  );
}

export function lngLatToWorldOffset(originLngLat, targetLngLat) {
  const [originLng, originLat] = originLngLat;
  const [targetLng, targetLat] = targetLngLat;
  const latCompression = Math.cos(originLat * DEG_TO_RAD);
  return {
    x: (targetLng - originLng) * DEG_TO_RAD * EARTH_RADIUS_M * latCompression,
    y: 0,
    z: (originLat - targetLat) * DEG_TO_RAD * EARTH_RADIUS_M,
  };
}

export function getIncubatorPropsForTier(tier) {
  const charterRung = Math.min(5, Math.max(1, tier));
  const crate = [];
  for (let rung = 0; rung < charterRung; rung += 1) crate.push(...INCUBATOR_CHARTER[rung]);
  return crate;
}

// --- radar-map avatar layer ---------------------------------------------------------------

function assembleStewardFigurine(THREE) {
  const steward = new THREE.Group();
  const fieldJacket = new THREE.MeshLambertMaterial({ color: 0x3a6b52 });
  const workSkin = new THREE.MeshLambertMaterial({ color: 0xd9b38c });
  const satchel = new THREE.MeshLambertMaterial({ color: 0xf2b134 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.92, 0.36), fieldJacket);
  torso.position.y = 0.86;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), workSkin);
  head.position.y = 1.5;
  const gearSatchel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.52, 0.2), satchel);
  gearSatchel.position.set(0, 0.92, -0.3);

  steward.add(torso, head, gearSatchel);
  return steward;
}

function forgeSolarBeacon(THREE) {
  const beacon = new THREE.Group();
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.07, 2.4, 8),
    new THREE.MeshLambertMaterial({ color: 0x8a8f98 })
  );
  mast.position.y = 2.4;
  const cell = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.3),
    new THREE.MeshBasicMaterial({ color: 0xffcf5c })
  );
  cell.position.y = 3.75;
  beacon.add(mast, cell);
  return beacon;
}

export function createMapAvatarLayer(getPlayerLngLat, getHeadingDeg, { threeOverride } = {}) {
  let skyRig = null;
  let map = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let steward = null;
  let beacon = null;
  let beaconTurns = 0;
  let rigAssembled = false;

  return {
    id: 'bohogic-avatar-3d',
    type: 'custom',
    renderingMode: '3d',

    onAdd(maplibreMap, gl) {
      map = maplibreMap;
      loadThree(threeOverride).then((courierRig) => {
        skyRig = courierRig;
        renderer = new skyRig.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;
        scene = new skyRig.Scene();
        camera = new skyRig.Camera();
        scene.add(new skyRig.HemisphereLight(0xfff2cf, 0x24402f, 1.1));
        steward = assembleStewardFigurine(skyRig);
        beacon = forgeSolarBeacon(skyRig);
        steward.add(beacon);
        scene.add(steward);
        rigAssembled = true;
        map.triggerRepaint();
      });
    },

    render(gl, matrix) {
      if (!rigAssembled) return;
      const [lng, lat] = getPlayerLngLat();
      const berth = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
      const meterUnits = berth.meterInMercatorCoordinateUnits();

      steward.rotation.y = (getHeadingDeg() ?? 0) * DEG_TO_RAD;
      beaconTurns += 0.05; // the beacon keeps its slow lighthouse sweep
      beacon.rotation.y = beaconTurns;

      const chartFrame = new skyRig.Matrix4().fromArray(matrix);
      const berthFrame = new skyRig.Matrix4()
        .makeTranslation(berth.x, berth.y, 0)
        .scale(new skyRig.Vector3(meterUnits, meterUnits, meterUnits))
        .makeRotationX(-Math.PI / 2);
      camera.projectionMatrix = chartFrame.multiply(berthFrame);

      renderer.resetState(); // hand the GL bench back so maplibre's buffers stay intact
      renderer.render(scene, camera);
      map.triggerRepaint();
    },
  };
}

// --- isometric incubator bay --------------------------------------------------------------

function bayPlank(THREE, material, w, h, d, x, y, z) {
  const plank = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  plank.position.set(x, y, z);
  return plank;
}

function bayDrum(THREE, material, radius, height, x, y, z) {
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 12), material);
  drum.position.set(x, y, z);
  return drum;
}

const PROP_BERTHS = Object.freeze([
  [-4, -4], [-4, 0], [-4, 4], [0, -4], [0, 4], [4, -4],
  [4, 0], [4, 4], [0, 0], [-2, 3], [3, -2],
]);

function fabricateIncubatorProp(THREE, propId) {
  const prop = new THREE.Group();
  const timber = new THREE.MeshLambertMaterial({ color: 0x9a7250 });
  const steel = new THREE.MeshLambertMaterial({ color: 0x77838c });
  const charcoal = new THREE.MeshLambertMaterial({ color: 0x2c3a36 });
  const leaf = new THREE.MeshLambertMaterial({ color: 0x63b06a });
  const amberGlow = new THREE.MeshBasicMaterial({ color: 0xf2b134 });
  const glassPane = new THREE.MeshLambertMaterial({ color: 0x9fd8c8, transparent: true, opacity: 0.55 });

  switch (propId) {
    case 'basement_desk': {
      prop.add(bayPlank(THREE, timber, 1.7, 0.1, 0.85, 0, 0.78, 0));
      for (const [lx, lz] of [[-0.7, -0.3], [0.7, -0.3], [-0.7, 0.3], [0.7, 0.3]]) {
        prop.add(bayDrum(THREE, timber, 0.05, 0.76, lx, 0.38, lz));
      }
      break;
    }
    case 'soldering_bench': {
      prop.add(bayPlank(THREE, steel, 1.5, 0.1, 0.8, 0, 0.85, 0));
      prop.add(bayDrum(THREE, timber, 0.06, 0.84, -0.6, 0.42, 0));
      prop.add(bayDrum(THREE, timber, 0.06, 0.84, 0.6, 0.42, 0));
      prop.add(bayPlank(THREE, amberGlow, 0.22, 0.14, 0.22, 0.3, 0.99, 0)); // soldering lamp
      break;
    }
    case 'starter_laptop': {
      prop.add(bayPlank(THREE, charcoal, 0.6, 0.04, 0.42, 0, 0.86, 0));
      const screen = bayPlank(THREE, charcoal, 0.6, 0.4, 0.03, 0, 1.06, -0.19);
      screen.rotation.x = -0.35;
      prop.add(screen, bayPlank(THREE, amberGlow, 0.5, 0.3, 0.01, 0, 1.06, -0.17));
      break;
    }
    case 'dual_monitors': {
      prop.add(bayDrum(THREE, steel, 0.07, 0.5, 0, 1.1, 0));
      prop.add(bayPlank(THREE, charcoal, 0.8, 0.48, 0.05, -0.45, 1.5, 0));
      prop.add(bayPlank(THREE, charcoal, 0.8, 0.48, 0.05, 0.45, 1.5, 0));
      break;
    }
    case 'battery_wall_pack': {
      prop.add(bayPlank(THREE, steel, 1.8, 1.6, 0.12, 0, 1.0, -0.5));
      for (const cx of [-0.6, 0, 0.6]) {
        for (const cy of [0.55, 1.1, 1.65]) {
          prop.add(bayDrum(THREE, amberGlow, 0.16, 0.3, cx, cy, -0.28));
        }
      }
      break;
    }
    case 'hydroponic_rack': {
      for (const [ry, shade] of [[0.5, leaf], [1.1, leaf], [1.7, leaf]]) {
        prop.add(bayPlank(THREE, steel, 1.5, 0.08, 0.6, 0, ry, 0));
        prop.add(bayPlank(THREE, shade, 1.2, 0.18, 0.4, 0, ry + 0.16, 0));
      }
      prop.add(bayDrum(THREE, steel, 0.05, 2.0, -0.7, 1.0, 0), bayDrum(THREE, steel, 0.05, 2.0, 0.7, 1.0, 0));
      break;
    }
    case 'server_cabinet': {
      prop.add(bayPlank(THREE, charcoal, 0.9, 2.0, 0.7, 0, 1.0, 0));
      for (const cy of [0.6, 1.1, 1.6]) {
        prop.add(bayPlank(THREE, amberGlow, 0.6, 0.06, 0.02, 0, cy, 0.36));
      }
      break;
    }
    case 'espresso_bar': {
      prop.add(bayPlank(THREE, timber, 1.6, 0.9, 0.7, 0, 0.45, 0));
      prop.add(bayPlank(THREE, timber, 1.7, 0.1, 0.8, 0, 0.95, 0));
      prop.add(bayDrum(THREE, steel, 0.18, 0.4, -0.4, 1.2, 0)); // steam drum
      prop.add(bayDrum(THREE, amberGlow, 0.1, 0.16, 0.35, 1.08, 0)); // portafilter ember
      break;
    }
    case 'rooftop_skylight': {
      prop.add(bayPlank(THREE, timber, 1.8, 0.12, 1.2, 0, 2.4, 0));
      prop.add(bayPlank(THREE, glassPane, 1.6, 0.06, 1.0, 0, 2.55, 0));
      prop.add(
        bayDrum(THREE, timber, 0.06, 0.5, -0.8, 2.2, -0.5),
        bayDrum(THREE, timber, 0.06, 0.5, 0.8, 2.2, -0.5),
        bayDrum(THREE, timber, 0.06, 0.5, -0.8, 2.2, 0.5),
        bayDrum(THREE, timber, 0.06, 0.5, 0.8, 2.2, 0.5)
      );
      break;
    }
    case 'penthouse_loft_expansion': {
      prop.add(bayPlank(THREE, timber, 2.6, 0.14, 2.2, 0, 2.6, 0));
      for (const [cx, cz] of [[-1.1, -0.9], [1.1, -0.9], [-1.1, 0.9], [1.1, 0.9]]) {
        prop.add(bayDrum(THREE, steel, 0.09, 2.6, cx, 1.3, cz));
      }
      prop.add(bayPlank(THREE, timber, 2.6, 0.5, 0.08, 0, 2.95, 1.05)); // loft railing
      break;
    }
    case 'holographic_grid_table': {
      prop.add(bayPlank(THREE, timber, 1.8, 0.1, 1.1, 0, 0.8, 0));
      prop.add(bayDrum(THREE, steel, 0.2, 0.8, 0, 0.4, 0));
      prop.add(bayPlank(THREE, amberGlow, 1.3, 0.7, 0.9, 0, 1.25, 0)); // ghosted grid projection
      break;
    }
    default: {
      prop.add(bayPlank(THREE, timber, 0.8, 0.8, 0.8, 0, 0.4, 0)); // uncharted crate
    }
  }
  return prop;
}

function dismantlePropCrate(propCrate) {
  for (const prop of [...propCrate.children]) {
    prop.traverse((piece) => {
      if (piece.isMesh) {
        piece.geometry.dispose();
        piece.material.dispose();
      }
    });
    propCrate.remove(prop);
  }
}

export function mountIncubatorScene(containerEl, getState, { threeOverride } = {}) {
  let skyRig = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let propCrate = null;
  let viewWidth = 0;
  let viewHeight = 0;
  let frameHandle = 0;
  let bayAssembled = false;
  let bayDiscarded = false;
  let forgedTier = 0;

  let orbitAzimuth = Math.PI / 4; // the isometric default berth
  let orbitElevation = 0.6;
  let dragBerth = null;

  const HALF_SPAN = 8;
  const BAY_CENTER = { x: 0, y: 1.3, z: 0 };

  const readTier = () => getState()?.avatar?.incubatorTier || 1;

  const onBayPointerDown = (event) => {
    dragBerth = { x: event.clientX, y: event.clientY };
    event.target.setPointerCapture?.(event.pointerId);
  };
  const onBayPointerMove = (event) => {
    if (!dragBerth) return;
    orbitAzimuth -= (event.clientX - dragBerth.x) * 0.011;
    orbitElevation = Math.min(1.4, Math.max(0.12, orbitElevation + (event.clientY - dragBerth.y) * 0.008));
    dragBerth = { x: event.clientX, y: event.clientY };
  };
  const onBayPointerUp = () => {
    dragBerth = null;
  };

  function forgePropCharter(tier) {
    dismantlePropCrate(propCrate);
    const charter = getIncubatorPropsForTier(tier);
    charter.forEach((propId, index) => {
      const prop = fabricateIncubatorProp(skyRig, propId);
      const [berthX, berthZ] = PROP_BERTHS[index % PROP_BERTHS.length];
      prop.position.set(berthX, 0, berthZ);
      propCrate.add(prop);
    });
    forgedTier = tier;
  }

  function sweepTheBay() {
    frameHandle = globalThis.requestAnimationFrame(sweepTheBay);
    if (bayDiscarded) return;

    const width = Math.max(1, containerEl.clientWidth || 640);
    const height = Math.max(1, containerEl.clientHeight || 480);
    if (width !== viewWidth || height !== viewHeight) {
      viewWidth = width;
      viewHeight = height;
      renderer.setSize(width, height);
      const aspect = width / height;
      camera.left = -HALF_SPAN * aspect;
      camera.right = HALF_SPAN * aspect;
      camera.updateProjectionMatrix();
    }

    const reach = 26;
    camera.position.set(
      BAY_CENTER.x + reach * Math.sin(orbitAzimuth) * Math.cos(orbitElevation),
      BAY_CENTER.y + reach * Math.sin(orbitElevation),
      BAY_CENTER.z + reach * Math.cos(orbitAzimuth) * Math.cos(orbitElevation)
    );
    camera.lookAt(BAY_CENTER);
    renderer.render(scene, camera);
  }

  loadThree(threeOverride).then((courierRig) => {
    if (bayDiscarded) return;
    skyRig = courierRig;

    renderer = new skyRig.WebGLRenderer({ antialias: true });
    renderer.setClearColor(0x15251d, 1);
    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.style.touchAction = 'none';
    containerEl.appendChild(renderer.domElement);

    scene = new skyRig.Scene();
    scene.add(new skyRig.HemisphereLight(0xffd9a6, 0x2c4634, 1.0)); // warm solarpunk canopy light
    const sunLamp = new skyRig.DirectionalLight(0xffb347, 2.2);
    sunLamp.position.set(9, 15, 7);
    const lantern = new skyRig.PointLight(0xf2b134, 40, 24, 1.6);
    lantern.position.set(0, 4.6, 0);
    scene.add(sunLamp, lantern);

    const timber = new skyRig.MeshLambertMaterial({ color: 0x6d5138 });
    const adobe = new skyRig.MeshLambertMaterial({ color: 0x4a5b48 });
    const cutawayBay = new skyRig.Group();
    cutawayBay.add(
      bayPlank(skyRig, timber, 12, 0.3, 12, 0, -0.15, 0), // bay floor
      bayPlank(skyRig, adobe, 0.3, 5.4, 12, -6, 2.7, 0), // north wall
      bayPlank(skyRig, adobe, 12, 5.4, 0.3, 0, 2.7, -6) // west wall — near faces stay open for the cutaway
    );
    scene.add(cutawayBay);

    propCrate = new skyRig.Group();
    scene.add(propCrate);

    camera = new skyRig.OrthographicCamera(-HALF_SPAN, HALF_SPAN, HALF_SPAN, -HALF_SPAN, -100, 200);

    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', onBayPointerDown);
    canvas.addEventListener('pointermove', onBayPointerMove);
    canvas.addEventListener('pointerup', onBayPointerUp);
    canvas.addEventListener('pointerleave', onBayPointerUp);

    forgePropCharter(readTier());
    bayAssembled = true;
    sweepTheBay();
  });

  return {
    update() {
      if (!bayAssembled || bayDiscarded) return;
      const tier = readTier();
      if (tier !== forgedTier) forgePropCharter(tier);
    },
    dispose() {
      bayDiscarded = true;
      if (frameHandle) globalThis.cancelAnimationFrame(frameHandle);
      if (renderer) {
        const canvas = renderer.domElement;
        canvas.removeEventListener('pointerdown', onBayPointerDown);
        canvas.removeEventListener('pointermove', onBayPointerMove);
        canvas.removeEventListener('pointerup', onBayPointerUp);
        canvas.removeEventListener('pointerleave', onBayPointerUp);
        scene?.traverse((piece) => {
          if (piece.isMesh) {
            piece.geometry.dispose();
            piece.material.dispose();
          }
        });
        renderer.dispose();
        canvas.remove();
      }
    },
  };
}

// --- AR scanner lens ----------------------------------------------------------------------

function forgeCrystallineEnergyNode(THREE) {
  const node = new THREE.Group();
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.85),
    new THREE.MeshBasicMaterial({ color: 0x33c98b, wireframe: true })
  );
  const heart = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.42),
    new THREE.MeshBasicMaterial({ color: 0xffcf5c, transparent: true, opacity: 0.85 })
  );
  const cradleRing = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 1.1, 0.05, 6),
    new THREE.MeshBasicMaterial({ color: 0xf2b134, transparent: true, opacity: 0.6 })
  );
  cradleRing.rotation.x = Math.PI / 2.4;
  node.add(crystal, heart, cradleRing);
  return node;
}

function shroudLensInTwilightGrid(canvasEl) {
  // camera dark — drape the simulated twilight grid over the lens instead
  const stage = canvasEl.parentElement ?? canvasEl;
  stage.style.background = 'linear-gradient(180deg, #16283a 0%, #2a2438 55%, #402c3a 100%)';
  canvasEl.style.background =
    'repeating-linear-gradient(0deg, rgba(51,201,139,0.16) 0 1px, transparent 1px 34px),' +
    'repeating-linear-gradient(90deg, rgba(51,201,139,0.16) 0 1px, transparent 1px 34px)';
}

export function startARScanner(videoEl, canvasEl, onCaptureSuccess, { threeOverride } = {}) {
  let skyRig = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let energyNode = null;
  let lensStream = null;
  let frameHandle = 0;
  let lensShut = false;
  let tiltBeta = 0;
  let tiltGamma = 0;

  const onDeviceTilt = (event) => {
    tiltBeta = (event.beta ?? 0) * DEG_TO_RAD;
    tiltGamma = (event.gamma ?? 0) * DEG_TO_RAD;
  };
  const onLensTap = () => onCaptureSuccess();

  canvasEl.addEventListener('click', onLensTap);
  globalThis.addEventListener('deviceorientation', onDeviceTilt);

  const lensPromise = globalThis.navigator?.mediaDevices?.getUserMedia
    ? globalThis.navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    : Promise.reject(new Error('no lens fitted on this rig'));

  lensPromise
    .then((stream) => {
      if (lensShut) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      lensStream = stream;
      videoEl.srcObject = stream;
      videoEl.play?.();
    })
    .catch(() => {
      if (!lensShut) shroudLensInTwilightGrid(canvasEl);
    });

  function ghostTheNode() {
    frameHandle = globalThis.requestAnimationFrame(ghostTheNode);
    if (lensShut) return;
    const width = Math.max(1, canvasEl.clientWidth || 480);
    const height = Math.max(1, canvasEl.clientHeight || 640);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const drift = performance.now() * 0.0012;
    energyNode.rotation.set(tiltBeta + drift * 0.7, drift, tiltGamma);
    renderer.render(scene, camera);
  }

  loadThree(threeOverride).then((courierRig) => {
    if (lensShut) return;
    skyRig = courierRig;
    renderer = new skyRig.WebGLRenderer({ canvas: canvasEl, alpha: true, antialias: true });
    renderer.setClearColor(0x000000, 0); // ghost the node over the live lens feed
    scene = new skyRig.Scene();
    camera = new skyRig.PerspectiveCamera(52, 1, 0.01, 120);
    camera.position.set(0, 0.3, 3.4);
    energyNode = forgeCrystallineEnergyNode(skyRig);
    scene.add(energyNode);
    ghostTheNode();
  });

  return {
    stop() {
      lensShut = true;
      if (frameHandle) globalThis.cancelAnimationFrame(frameHandle);
      if (lensStream) {
        for (const track of lensStream.getTracks()) track.stop();
        lensStream = null;
      }
      if (videoEl.srcObject) videoEl.srcObject = null;
      canvasEl.removeEventListener('click', onLensTap);
      globalThis.removeEventListener('deviceorientation', onDeviceTilt);
      if (renderer) {
        scene?.traverse((piece) => {
          if (piece.isMesh) {
            piece.geometry.dispose();
            piece.material.dispose();
          }
        });
        renderer.dispose();
      }
    },
  };
}
