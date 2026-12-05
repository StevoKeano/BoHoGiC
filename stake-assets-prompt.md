# Staked Parcel Asset Visibility & Steward Badge Continuity

## Objective
Make assets accumulated by staking parcels (such as battery banks, generation/storage capacity, and staked holdings) clearly visible in the BoHoGiC HUD and console controls while keeping all 178 existing tests passing and adding tests for the new asset readout.

## Observed Context
- Current console HUD shows Net Worth ($206,191), Passive Cashflow ($44.74/tick), Stored Energy (0 / 200 kWh), and Grid Status (OPERATIONAL), with Steward Badge ledger filing active (`commons ledger filed for badge e51ecaf6-54e9-4bbb-be1a-b017eff8b394`).
- Players staking parcels accumulate assets (such as battery banks and storage capacity) that are currently hard to spot at a glance in the HUD/drawer.

## Requirements
1. Inspect `index.html`, `styles.css`, `src/sim-engine.js`, `src/app.js`, and `tests/ui-smoke.test.js` to see how staked parcels, battery banks, and storage/asset totals are represented in state and rendered in the HUD/drawer.
2. Surface staked parcel assets (including battery bank count/capacity and staked parcel tally/breakdown) clearly in the UI without breaking existing HUD layout, 44px touch targets, or safe-area rules.
3. Add or update unit/smoke tests so the new staked asset readout is verified alongside the existing suite.
4. Run `npm test` and confirm 0 failures before finishing.
