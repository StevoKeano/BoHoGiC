1. Inspect `index.html`, `styles.css`, `src/app.js`, `src/sim-engine.js`, and `tests/ui-smoke.test.js` to verify how staked parcels, battery banks, and `#hud-staked-assets` are tracked, updated on structure placement (`raiseStructure` / `renderAll`), and rendered in the HUD.
2. Ensure staked player parcels and installed battery banks (`battery` / `battery-bank`) are accurately counted and displayed in `#hud-staked-assets`, including immediate UI refresh when structures are raised or hydrated.
3. Add or update unit/smoke tests covering staked parcel and battery bank HUD counts alongside existing tests.
4. Run `npm test` and confirm 0 failures before finishing.
