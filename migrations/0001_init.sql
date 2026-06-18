-- Canonical, queryable run metadata. Full bodies live in R2; these rows hold pointers + counts.

CREATE TABLE IF NOT EXISTS runs (
  id            TEXT PRIMARY KEY,
  prompt_r2_key TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',
  web_search    INTEGER NOT NULL DEFAULT 0,
  judge_model   TEXT,
  fuser_model   TEXT,
  preset        TEXT,
  panel_count   INTEGER NOT NULL DEFAULT 0,
  fused_r2_key  TEXT,
  created_at    INTEGER,
  completed_at  INTEGER,
  error         TEXT
);

CREATE TABLE IF NOT EXISTS panel_responses (
  run_id      TEXT NOT NULL,
  model       TEXT NOT NULL,
  label       TEXT,
  body_r2_key TEXT,
  preview     TEXT,
  PRIMARY KEY (run_id, model)
);

CREATE TABLE IF NOT EXISTS analyses (
  run_id            TEXT PRIMARY KEY,
  agreement_count   INTEGER NOT NULL DEFAULT 0,
  differences_count INTEGER NOT NULL DEFAULT 0,
  partial_count     INTEGER NOT NULL DEFAULT 0,
  insights_count    INTEGER NOT NULL DEFAULT 0,
  blindspots_count  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_runs_created ON runs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_panel_run ON panel_responses (run_id);
