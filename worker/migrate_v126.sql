-- Additive migration for v1.26.0. Apply before the v1.26 Worker.
CREATE TABLE IF NOT EXISTS area_corrections (
  request_id TEXT PRIMARY KEY,
  team_code TEXT NOT NULL,
  record_id TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  submission_version INTEGER NOT NULL,
  original_json TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  revised_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT NOT NULL DEFAULT '',
  UNIQUE (team_code, record_id, submission_version)
);
CREATE INDEX IF NOT EXISTS idx_area_corrections_team_status ON area_corrections (team_code, status);
