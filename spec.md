# BoHoGiC Specification: Cross-Device Steward Ledger Sync & Badge Control

## 1. Objective & Architectural Context
Enable seamless state continuity across devices (PC desktop and iPad Safari) for **BoHoGiC** (`~/BoHoGiC`) so that a Steward's `capital`, `netWorth`, `energySurplus`, and derived **Incubator Tier (1–5)** persist in Cloudflare D1 (`bohogic-db`) via `bohogic-edge` and can be linked across devices using a **Steward Badge** control in the HUD.

### Invariants & Constraints
- **Zero Runtime Dependencies:** Pure ES2022+ modules (`"type": "module"`). No bundlers or external npm libraries.
- **Node Test Import Safety:** Every browser global (`window`, `document`, `navigator`, `localStorage`, `crypto`) accessed in `src/*.js` MUST be guarded so `node --test tests/*.test.js` imports all modules cleanly without `ReferenceError`.
- **Offline-First & Monotonic Safety:** If `bohogic-edge` is unreachable or returns an error, local `localStorage` state continues operating uninterrupted. Remote hydration on startup or Steward Badge link MUST reconcile cleanly without wiping higher local progress unless explicitly switched to a different `player_id`.
- **Service Worker Cache Hygiene:** Increment `CACHE_NAME` in `sw.js` from `'bohogic-shell-v9'` to `'bohogic-shell-v10'` and update `tests/pwa-worker.test.js` to assert `'bohogic-shell-v10'`.
- **Solarpunk Voice:** All UI labels, status messages, and identifiers follow the established solarpunk commons/stewardship aesthetic.

---

## 2. Database & Edge Worker Specification (`cloudflare/`)

### 2.1 D1 Schema Update (`cloudflare/schema.sql`)
Extend the `players` table to persist `net_worth` and `incubator_tier` alongside existing columns:
```sql
CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  handle TEXT,
  capital REAL NOT NULL DEFAULT 0,
  net_worth REAL NOT NULL DEFAULT 0,
  incubator_tier INTEGER NOT NULL DEFAULT 1,
  energy_surplus REAL NOT NULL DEFAULT 0,
  last_lat REAL,
  last_lon REAL,
  updated_ms INTEGER NOT NULL
);
(Note: Also provide an idempotent migration snippet or safe fallback in cloudflare/worker.js if net_worth / incubator_tier columns are queried against an existing D1 table before migration.)

2.2 Edge Endpoints (cloudflare/worker.js)
Add two CORS-enabled JSON routes (Access-Control-Allow-Origin: *):

GET /api/player?player_id=<id>

Validation: If player_id is missing or empty, return 400 { error: "player_id required" }.

Lookup: Query SELECT player_id, handle, capital, net_worth, incubator_tier, energy_surplus, last_lat, last_lon, updated_ms FROM players WHERE player_id = ?1.

Not Found: Return 404 { error: "Steward record not found", player_id }.

Success (200): Return { player: { player_id, handle, capital, net_worth, incubator_tier, energy_surplus, last_lat, last_lon, updated_ms } }.

POST /api/player

Payload: { player_id, handle?, capital, net_worth, incubator_tier?, energy_surplus?, last_lat?, last_lon? }

Validation: Require non-empty string player_id and finite numbers for capital and net_worth (return 400 on invalid payload). Clamp incubator_tier to integer [1, 5].

Upsert Logic: Insert or update players by player_id using updated_ms = Date.now(), preserving existing handle or last_lat/last_lon via COALESCE when omitted in the request body.

Success (200): Return { ok: true, player: { ...persistedRow } }.

3. Client Relay & Reconciliation (src/api-client.js & src/sim-engine.js)
3.1 src/api-client.js Additions
Export two pure async functions (accepting injectable fetchImpl = globalThis.fetch and baseUrl = EDGE_BASE_URL matching existing api-client.js patterns):

fetchRemotePlayer(playerId, options = {})

Calls GET ${baseUrl}/api/player?player_id=${encodeURIComponent(playerId)}.

Returns { ok: true, player } on 200, { ok: false, notFound: true } on 404, or { ok: false, offline: true } on network/5xx failure without throwing uncaught exceptions.

postPlayerLedger(payload, options = {})

Calls POST ${baseUrl}/api/player with JSON body.

Returns { ok: true, player } on 200, or { ok: false, offline: true } on failure.

3.2 State Reconciliation Helper (src/sim-engine.js)
Export a pure deterministic function reconcileStewardLedger(localState, remotePlayer, { forceRemote = false } = {}):

When forceRemote === true (used when importing another device's Steward Badge ID), adopt remotePlayer.capital, remotePlayer.net_worth, remotePlayer.energy_surplus, and recompute/apply incubatorTier from INCUBATOR_THRESHOLDS.

When forceRemote === false (same-device startup hydration), merge by taking the higher netWorth / capital snapshot (or newer updated_ms when remotePlayer.net_worth >= localState.netWorth) so offline progress earned on one device is never overwritten by a stale ledger.

Return a new state object without mutating localState.

4. HUD Steward Badge UI & Sync Lifecycle (index.html, styles.css, src/app.js)
4.1 Markup (index.html)
Add a compact, accessible Steward Badge control in the HUD / Commons drawer:

Trigger button #btn-steward-badge displaying truncated Steward ID (e.g., Steward · a1b2c3) and sync status dot.

Collapsible popover/modal #steward-badge-drawer (with hidden attribute by default, z-index layered cleanly above .domain-stage, Escape key closes it) containing:

Read-only display / copy button #btn-copy-steward-id showing the full bohogic_player_id and current Incubator Tier (Tier 1–Tier 5).

Input #input-steward-id + button #btn-link-steward-id ("Link Steward Badge") to paste a Steward ID from another device (e.g., PC → iPad).

Status feedback line #steward-sync-status (e.g., "Ledger synced with Commons Edge" / "Offline mode — cached locally").

4.2 Styling (styles.css)
Style #btn-steward-badge and #steward-badge-drawer in the existing dark-emerald/amber solarpunk HUD palette with iPad Safari touch targets (min-height: 44px) and env(safe-area-inset-top) clearance.

4.3 Controller Wiring (src/app.js)
On boot (rigCommonsConsole()):

Call fetchRemotePlayer(playerId) asynchronously after local state loads; reconcile with reconcileStewardLedger(state, remotePlayer, { forceRemote: false }), persist to localStorage, refresh HUD readouts, and push merged state back via postPlayerLedger if local progress was ahead.

During active simulation:

Debounce/throttle postPlayerLedger(...) every 15 seconds (when capital or netWorth changed since last sync) AND immediately upon stakeParcel or Incubator tier-up transitions.

On #btn-link-steward-id click:

Trim and validate the entered Steward ID (minimum 6 alphanumeric/hyphen characters).

Query fetchRemotePlayer(newId). If found (ok: true), overwrite localStorage.setItem('bohogic_player_id', newId), reconcile with { forceRemote: true }, save ledger to localStorage, update HUD + 3D Incubator tier props if active, and display confirmation in #steward-sync-status. If 404 or invalid, display a clear solarpunk warning without corrupting the active Steward ID.

5. TDD Execution Plan (Write Tests First, Then Implement)
Milestone 1: Edge Worker & D1 Schema Tests (tests/edge-worker.test.js)
Add tests for GET /api/player (400 missing player_id, 404 unknown Steward, 200 returning capital, net_worth, incubator_tier, energy_surplus).

Add tests for POST /api/player (400 invalid payload, 200 upsert creating/updating player row and clamping incubator_tier to 1..5).

Update cloudflare/schema.sql and cloudflare/worker.js until all tests/edge-worker.test.js pass.

Milestone 2: Client Relay & Reconciliation Tests (tests/api-client.test.js, tests/sim-engine.test.js)
In tests/api-client.test.js, add tests for fetchRemotePlayer (200, 404, network failure fallback) and postPlayerLedger (200, offline fallback).

In tests/sim-engine.test.js, add tests for reconcileStewardLedger (forceRemote: false preserves higher local netWorth; forceRemote: true adopts remote Tier 5 ledger cleanly).

Implement in src/api-client.js and src/sim-engine.js.

Milestone 3: UI Smoke, App Wiring & Service Worker Bump (tests/ui-smoke.test.js, tests/pwa-worker.test.js)
In tests/ui-smoke.test.js, assert #btn-steward-badge, #steward-badge-drawer, #btn-copy-steward-id, #input-steward-id, #btn-link-steward-id, and #steward-sync-status exist in index.html, and verify src/app.js imports cleanly in Node without DOM globals.

In tests/pwa-worker.test.js, update expected CACHE_NAME to 'bohogic-shell-v10'.

Update index.html, styles.css, src/app.js, and sw.js.

Run npm test and confirm 100% pass rate (all 131 existing tests + all new tests).
