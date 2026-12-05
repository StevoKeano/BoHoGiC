-- BoHoGiC steward badge migration — one-shot ALTERs for a pre-milestone players ledger.
--
-- Apply once against an existing berth:
--   wrangler d1 execute bohogic-db --file=./cloudflare/migrations/0002-steward-badge.sql
--
-- SQLite answers "duplicate column name" when a shelf already exists, so re-running
-- this file after a partial migration needs each statement applied on its own. The
-- edge relay (cloudflare/worker.js) also attempts these same ALTERs on the first
-- steward badge request and keeps serving from the shelves that exist if the vault
-- is sealed against schema edits.

ALTER TABLE players ADD COLUMN handle TEXT;
ALTER TABLE players ADD COLUMN capital REAL NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN net_worth REAL NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN incubator_tier INTEGER NOT NULL DEFAULT 1;
ALTER TABLE players ADD COLUMN energy_surplus REAL NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN updated_ms INTEGER NOT NULL DEFAULT 0;
