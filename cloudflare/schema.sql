-- BoHoGiC D1 charter — the multiplayer edge ledger of the homestead grid.
-- Berths (players) and staked commons blocks (parcels) shared across stewards.
--
-- The players berth now carries the steward badge shelves too: the handle a steward
-- shares between devices, the commons purse (capital / net_worth / energy_surplus),
-- the incubator tier rung (1..5), and updated_ms — the commons clock the badge relay
-- stamps on every filing so a PC can hand its ledger to an iPad.

CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  handle TEXT,
  capital REAL NOT NULL DEFAULT 0,
  net_worth REAL NOT NULL DEFAULT 0,
  incubator_tier INTEGER NOT NULL DEFAULT 1,
  energy_surplus REAL NOT NULL DEFAULT 0,
  last_lat REAL NOT NULL DEFAULT 0,
  last_lon REAL NOT NULL DEFAULT 0,
  updated_ms INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000),
  last_claim_ms INTEGER NOT NULL DEFAULT 0,
  policy_snapshot TEXT NOT NULL DEFAULT '{}',
  chartered_ms INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
);

CREATE TABLE IF NOT EXISTS parcels (
  parcel_id TEXT PRIMARY KEY,
  sector_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  integrity REAL NOT NULL DEFAULT 60,
  energy_surplus REAL NOT NULL DEFAULT 0,
  claimed_ms INTEGER NOT NULL,
  FOREIGN KEY (player_id) REFERENCES players(player_id)
);

-- indexed sector lane: the survey drone and leaderboard always land here
CREATE INDEX IF NOT EXISTS idx_parcels_sector ON parcels(sector_id);

-- --- steward badge migration (idempotent) -------------------------------------------
-- A D1 berth chartered before the cross-device steward ledger milestone carries no
-- handle / capital / net_worth / incubator_tier / energy_surplus / updated_ms shelves.
-- SQLite has no "ADD COLUMN IF NOT EXISTS", so the one-shot statements are charted in
-- cloudflare/migrations/0002-steward-badge.sql (apply with
-- `wrangler d1 execute bohogic-db --file=./cloudflare/migrations/0002-steward-badge.sql`).
-- cloudflare/worker.js also raises those same ALTERs on the first steward badge
-- request: each ALTER is wrapped, so a duplicate column (already migrated) or a vault
-- sealed against schema edits is shrugged off and the badge relay keeps answering
-- from the shelves that do exist.
