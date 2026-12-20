-- 606队施工日报 云端 D1 schema
-- 部署前执行： wrangler d1 execute workload-cloud --file=./schema.sql --remote
-- 本地开发执行： wrangler d1 execute workload-cloud --file=./schema.sql --local

CREATE TABLE IF NOT EXISTS teams (
  team_code TEXT PRIMARY KEY,
  team_name TEXT NOT NULL DEFAULT '',
  admin_hash TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '',
  config_updated_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS submissions (
  team_code TEXT NOT NULL,
  record_id TEXT NOT NULL,
  date TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  client_updated_at INTEGER NOT NULL DEFAULT 0,
  uploaded_at TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_at TEXT NOT NULL DEFAULT '',
  review_note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (team_code, record_id)
);

CREATE INDEX IF NOT EXISTS idx_submissions_team_date ON submissions (team_code, date);
CREATE INDEX IF NOT EXISTS idx_submissions_team_uploaded ON submissions (team_code, uploaded_at);
