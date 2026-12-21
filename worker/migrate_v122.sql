-- v1.22.0 升级：现有云库执行（每条单独跑；已存在会报 duplicate column，可忽略对应那条）
ALTER TABLE teams ADD COLUMN project_code TEXT NOT NULL DEFAULT '';
ALTER TABLE teams ADD COLUMN team_config_json TEXT NOT NULL DEFAULT '';
ALTER TABLE teams ADD COLUMN team_config_updated_at TEXT NOT NULL DEFAULT '';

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
