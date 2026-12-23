-- 606队施工日报 云端 D1 schema（v1.22.0：GPP 多项目 / 多施工队 / 项目部账号）
-- 新库部署： wrangler d1 execute workload-cloud --file=./schema.sql --remote
-- 旧库（v1.18/1.19）升级需先执行：
--   ALTER TABLE submissions ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
--   ALTER TABLE submissions ADD COLUMN base_version INTEGER NOT NULL DEFAULT 0;
--   ALTER TABLE submissions ADD COLUMN conflicts_json TEXT NOT NULL DEFAULT '[]';
-- 再执行本文件创建 formal_records。

CREATE TABLE IF NOT EXISTS teams (
  team_code TEXT PRIMARY KEY,
  team_name TEXT NOT NULL DEFAULT '',
  admin_hash TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '',
  config_updated_at TEXT NOT NULL DEFAULT '',
  project_code TEXT NOT NULL DEFAULT '',
  team_config_json TEXT NOT NULL DEFAULT '',
  team_config_updated_at TEXT NOT NULL DEFAULT '',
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
  version INTEGER NOT NULL DEFAULT 0,
  base_version INTEGER NOT NULL DEFAULT 0,
  conflicts_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (team_code, record_id)
);

-- 唯一正式数据：每条日报只有最新已通过版本（通过前/被驳回的修改只留在 submissions 待审）
CREATE TABLE IF NOT EXISTS formal_records (
  team_code TEXT NOT NULL,
  record_id TEXT NOT NULL,
  date TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  approved_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (team_code, record_id)
);

CREATE INDEX IF NOT EXISTS idx_submissions_team_date ON submissions (team_code, date);
CREATE INDEX IF NOT EXISTS idx_submissions_team_uploaded ON submissions (team_code, uploaded_at);
CREATE INDEX IF NOT EXISTS idx_formal_team_date ON formal_records (team_code, date);

-- v1.22.0: GPP 项目部（一个项目部 → 多条管线项目 → 多个施工队）
CREATE TABLE IF NOT EXISTS projects (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  config_updated_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS org_accounts (
  username TEXT PRIMARY KEY,
  pass_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS org_sessions (
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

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
