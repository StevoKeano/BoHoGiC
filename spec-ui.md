# BoHoGiC Specification: Client Steward Sync & HUD Badge (Milestones 2 & 3)

## Scope (Backend & `sw.js` are ALREADY complete — do NOT modify `cloudflare/` or `sw.js`)
Implement the client-side relay, state reconciliation, and HUD Steward Badge UI for **BoHoGiC** (`~/BoHoGiC`), keeping all 148 existing tests green and adding unit + UI smoke tests.

### Invariants
- Zero runtime dependencies (pure ES2022+ modules).
- Guard all browser globals (`window`, `document`, `navigator`, `localStorage`) so `node --test tests/*.test.js` imports every `src/*.js` module cleanly.
- Do NOT leave `.bak` files in the workspace.

---

## 1. Client Relay (`src/api-client.js` & `tests/api-client.test.js`)
1. Write tests in `tests/api-client.test.js` first, then export two async functions from `src/api-client.js` (accepting injectable `fetchImpl = globalThis.fetch` and `baseUrl = EDGE_BASE_URL`):
   - `fetchRemotePlayer(playerId, options = {})`:
     - Calls `GET ${baseUrl}/api/player?player_id=${encodeURIComponent(playerId)}`.
     - Returns `{ ok: true, player }` on `200`, `{ ok: false, notFound: true }` on `404`, or `{ ok: false, offline: true }` on network/5xx error without throwing.
   - `postPlayerLedger(payload, options = {})`:
     - Calls `POST ${baseUrl}/api/player` with JSON body.
     - Returns `{ ok: true, player }` on `200`, or `{ ok: false, offline: true }` on error without throwing.

## 2. State Reconciliation (`src/sim-engine.js` & `tests/sim-engine.test.js`)
1. Write tests in `tests/sim-engine.test.js` first, then export pure `reconcileStewardLedger(localState, remotePlayer, { forceRemote = false } = {})`:
   - If `!remotePlayer`, return `{ ...localState }`.
   - When `forceRemote === true` (importing another device's Steward Badge), adopt `remotePlayer.capital`, `remotePlayer.net_worth`, `remotePlayer.energy_surplus`, and compute/apply `incubatorTier` (clamped `1..5`) from `INCUBATOR_THRESHOLDS`.
   - When `forceRemote === false` (startup hydration), keep the higher `netWorth` / `capital` snapshot so offline progress is never overwritten by a stale ledger.
   - Never mutate `localState`.

## 3. HUD Steward Badge UI & Sync Lifecycle (`index.html`, `styles.css`, `src/app.js`, `tests/ui-smoke.test.js`)
1. Write assertions in `tests/ui-smoke.test.js` first for:
   - `#btn-steward-badge`, `#steward-badge-drawer`, `#btn-copy-steward-id`, `#input-steward-id`, `#btn-link-steward-id`, and `#steward-sync-status` present in `index.html`.
   - `src/app.js` importing cleanly in Node without DOM globals.
2. Add `#btn-steward-badge` and collapsible `#steward-badge-drawer` (`hidden` by default, `Escape` closes it) in `index.html`, styled in `styles.css` with dark-emerald/amber solarpunk tokens, `min-height: 44px` touch targets, and `env(safe-area-inset-top)` clearance.
3. Wire `src/app.js`:
   - On startup (`rigCommonsConsole()`), call `fetchRemotePlayer(playerId)` asynchronously, merge via `reconcileStewardLedger(state, remotePlayer, { forceRemote: false })`, persist to `localStorage`, update HUD readouts, and push merged state back via `postPlayerLedger` if local progress was ahead.
   - Throttle `postPlayerLedger(...)` every 15 seconds when `capital` or `netWorth` changed, and immediately on parcel stake or Incubator tier-up.
   - On `#btn-link-steward-id` click: validate trimmed ID (at least 6 alphanumeric/hyphen chars), call `fetchRemotePlayer(newId)`, and if `ok: true`, save `bohogic_player_id`, reconcile with `{ forceRemote: true }`, save ledger, refresh HUD + 3D Incubator props if active, and show confirmation in `#steward-sync-status` (or a solarpunk warning on `404`/invalid ID without overwriting the active ID).
4. Run `npm test` and confirm 100% pass rate.
