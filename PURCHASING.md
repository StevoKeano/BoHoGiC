# BoHoGiC Purchasing & Staking Mechanics

## 1. Net Worth vs. Liquid Capital (Why High Net Worth Does Not Mean Cash on Hand)
- **Net Worth (`state.netWorth`):** Displayed on the HUD as a cumulative/high-water valuation metric, not spendable cash.
- **Spendable Cash (`state.capital`):** Every stake and structure build deducts directly from `state.capital`, persisted in browser storage under `localStorage.getItem('bohogic:commons-ledger')` (`capital`).
- **Automatic Construction Drain:** Because staked parcels trigger automatic solar/infrastructure buildouts as ticks advance, `state.capital` can drop below structure costs even when Net Worth and Passive Cashflow remain high.

## 2. Costs & Minimum Cash Thresholds
- **Stake Parcel (`STAKE_COST`):** `$150`
- **Battery Bank (`NODE_BLUEPRINTS['battery-bank']`):** `$220` (`+100 kWh` storage capacity)
- **Combined Tap (`Stake Parcel + Battery Bank ($370)` on `#btn-stake-battery`, or arming Stake Parcel with Battery Bank selected):** Requires **`>= $370`** in liquid `state.capital` (`$150` stake + `$220` battery) on an unowned parcel.
- **Battery-Only Tap on an Already-Owned Parcel:** Requires **`>= $220`** in liquid `state.capital`.

## 3. Execution Order & Silent-Failure Conditions
When triggering the combined **Stake Parcel + Battery Bank** action (`src/app.js` — the `#btn-stake-battery` hatch arms `stakeArmed` plus the `'battery-bank'` blueprint, and the next field tap flows through `handleCommonsFieldTap()`):
1. **`stakeCurrentParcel()` runs first:**
   - Checks that the current sector (`getSectorKey(surveyPosition.lat, surveyPosition.lng)`) is not already owned by `'player'`.
   - Checks `state.capital >= STAKE_COST` (`$150`). If false, returns early without staking.
   - Deducts `$150` from `state.capital`, fetches parcel elevation, appends the new parcel to `state.parcels` (`owner: 'player'`), plays audio, saves the ledger, and files the edge claim asynchronously.
2. **`raiseStructure('battery-bank', berth)` runs second:**
   - Looks up `const parcel = state.parcels.find((p) => p.id === sectorKey && p.owner === 'player')`.
   - Checks `state.capital >= blueprint.cost` (`$220`).
   - **Silent Failure Rule:** If you do not own the target parcel (for example, `stakeCurrentParcel()` aborted due to insufficient cash or sector mismatch) **or** if remaining `state.capital < $220` after deducting the `$150` stake cost, `raiseStructure()` silently returns without adding a battery node.

## 4. Troubleshooting Failed Purchases
0. **Read the In-Game Purchase Popup:** Hovering or keyboard-focusing any build-tray hatch (`#btn-stake-parcel`, `#btn-stake-battery`, blueprint buttons) opens the `#purchase-cost-popup` (`role="tooltip"`, `aria-describedby`) showing the live liquid `state.capital` against the `$150` / `$220` / `$370` thresholds, the `stakeCurrentParcel()` → `raiseStructure()` tap order, the silent-skip rules, and this ledger/cache check.
1. **Check Liquid Cash in DevTools Console:**
   - Run `JSON.parse(localStorage.getItem('bohogic:commons-ledger'))?.capital` in the browser console.
   - Confirm `capital >= 370` when staking a new parcel + battery, or `capital >= 220` when adding a battery to an already-staked parcel.
2. **Verify Parcel Ownership at the Cursor/Berth:**
   - Ensure the survey reticle/berth sits inside a sector owned by `'player'` (staked ring shown on the radar map).
3. **Clear Stale PWA / Service Worker Cache:**
   - If `capital >= 370` on a fresh sector and the combined tap still fails or HUD readouts lag, force-reload (`Ctrl+F5` / `Cmd+Shift+R`) or unregister the service worker (`sw.js`) so the latest `bohogic-shell-v*` cache loads.
