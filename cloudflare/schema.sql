-- BoHoGiC D1 charter — the multiplayer edge ledger of the homestead grid.
-- Berths (players) and staked commons blocks (parcels) shared across stewards.

CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  last_lat REAL NOT NULL DEFAULT 0,
  last_lon REAL NOT NULL DEFAULT 0,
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
CREATE INDEX idx_parcels_sector ON parcels(sector_id);
