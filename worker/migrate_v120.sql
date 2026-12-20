ALTER TABLE submissions ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN base_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN conflicts_json TEXT NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS formal_records (
  team_code TEXT NOT NULL,
  record_id TEXT NOT NULL,
  date TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  approved_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (team_code, record_id)
);
CREATE INDEX IF NOT EXISTS idx_formal_team_date ON formal_records (team_code, date);
-- v1.19 已审核通过的旧记录迁入 formal_records（新版本号从 1 开始）
INSERT OR REPLACE INTO formal_records (team_code, record_id, date, payload_json, version, approved_at)
SELECT team_code, record_id, date, payload_json,
       CASE WHEN version > 0 THEN version ELSE 1 END,
       COALESCE(reviewed_at, '')
FROM submissions WHERE status = 'approved';
