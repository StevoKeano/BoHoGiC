// BoHoGiC canopy courier — the service worker that keeps the commons console
// serviceable on a steward's device: the shell cargo is cached for grid
// outages, while live terrain relays are always chased for fresh sky first.

const CACHE_NAME = 'bohogic-shell-v15';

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

// live terrain relays — the commons ledger and sky feed must never go stale
const LIVE_RELAY_ROUTES = ['/api/', 'overpass', 'open-meteo', 'photon', 'nominatim'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_CARGO))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

function ridesTheLiveRelay(url) {
  return LIVE_RELAY_ROUTES.some((route) => url.href.includes(route));
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (ridesTheLiveRelay(url)) {
    event.respondWith(networkFirstRelay(event.request));
  } else {
    event.respondWith(cacheFirstShell(event.request));
  }
});

// Network-First: fresh sky or a stale-but-serviceable survey if the relay is dark.
async function networkFirstRelay(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const staleSurvey = await caches.match(request);
    return staleSurvey ?? new Response('the canopy courier is off-grid', { status: 503 });
  }
}

// Cache-First: the shell cargo is already chartered; only reach the wire when cargo is missing.
async function cacheFirstShell(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(CACHE_NAME);
    cache.put(request, response.clone());
  }
  return response;
}
