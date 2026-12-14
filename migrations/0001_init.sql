-- LOCKSTEP persistent progression schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS players (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,      -- SHA-256 of the bearer token, the raw token is never stored
  name        TEXT NOT NULL,
  coins       INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
  loadout     TEXT NOT NULL,             -- JSON: { style, face, hat, colors }
  matches     INTEGER NOT NULL DEFAULT 0,
  wins        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory (
  player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, item_id)
);

-- One row per (match, player): the primary key makes reward grants idempotent.
CREATE TABLE IF NOT EXISTS match_rewards (
  match_id    TEXT NOT NULL,
  player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  coins       INTEGER NOT NULL,
  won         INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS matches (
  id          TEXT PRIMARY KEY,
  mode        TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER NOT NULL,
  result      TEXT NOT NULL              -- JSON of the agreed MatchResult
);

CREATE INDEX IF NOT EXISTS idx_rewards_player ON match_rewards(player_id);
