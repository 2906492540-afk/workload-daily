// 简易 D1 mock：实现 worker.js v1.20.0 用到的 SQL 形状，用于本地单测
export class MockD1 {
  constructor() {
    this.teams = new Map();
    this.submissions = new Map(); // key: `${team}\u0000${recordId}`
    this.formal = new Map(); // key: `${team}\u0000${recordId}` -> 正式已通过版本
    this.projects = new Map(); // code -> project
    this.orgAccounts = new Map(); // username -> {username, pass_hash, created_at, updated_at}
    this.orgSessions = new Map(); // token -> {token, username, expires_at, created_at}
  }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    const out = [];
    for (const s of stmts) {
      const r = await s.run();
      out.push(Object.assign({ success: true, meta: { changes: Number(r && r.changes) || 0 } }, r || {}));
    }
    return out;
  }
  _renameTeam(oldCode, newCode) {
    const t = this.teams.get(oldCode);
    if (t) {
      const copy = Object.assign({}, t, { team_code: newCode });
      this.teams.delete(oldCode);
      this.teams.set(newCode, copy);
    }
    for (const store of [this.submissions, this.formal]) {
      for (const [k, row] of [...store.entries()]) {
        if (row.team_code === oldCode) {
          const nrow = Object.assign({}, row, { team_code: newCode });
          store.delete(k);
          store.set(`${newCode}\u0000${row.record_id}`, nrow);
        }
      }
    }
  }
}

class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql.replace(/\s+/g, ' ').trim(); this.args = []; }
  bind(...args) { this.args = args; return this; }
  async first() {
    if (/^SELECT .* FROM teams WHERE team_code = \?$/i.test(this.sql)) {
      return this.db.teams.get(this.args[0]) || null;
    }
    if (/^SELECT username, pass_hash FROM org_accounts WHERE username = \?$/i.test(this.sql)) {
      return this.db.orgAccounts.get(this.args[0]) || null;
    }
    if (/^SELECT username FROM org_accounts WHERE username = \?$/i.test(this.sql)) {
      const a = this.db.orgAccounts.get(this.args[0]);
      return a ? { username: a.username } : null;
    }
    if (/^SELECT token, username, expires_at FROM org_sessions WHERE token = \?$/i.test(this.sql)) {
      return this.db.orgSessions.get(this.args[0]) || null;
    }
    if (/^SELECT \* FROM projects WHERE code = \?$/i.test(this.sql)) {
      return this.db.projects.get(this.args[0]) || null;
    }
    if (/^SELECT code FROM projects WHERE code = \?$/i.test(this.sql)) {
      const p = this.db.projects.get(this.args[0]);
      return p ? { code: p.code } : null;
    }
    throw new Error('mock unsupported first: ' + this.sql);
  }
  async all() {
    if (/^SELECT \* FROM submissions WHERE team_code = \?/i.test(this.sql)) {
      let rows = [];
      for (const row of this.db.submissions.values()) {
        if (row.team_code !== this.args[0]) continue;
        rows.push(Object.assign({ status: 'pending', reviewed_at: '', review_note: '', device_id: '', version: 0, base_version: 0, conflicts_json: '[]' }, row));
      }
      rows.sort((a, b) => String(a.uploaded_at).localeCompare(String(b.uploaded_at)) || String(a.record_id).localeCompare(String(b.record_id)));
      return { results: rows.slice(0, 2000) };
    }
    if (/^SELECT \* FROM formal_records WHERE team_code = \?/i.test(this.sql)) {
      const rows = [];
      for (const row of this.db.formal.values()) {
        if (row.team_code === this.args[0]) rows.push(Object.assign({}, row));
      }
      rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.record_id).localeCompare(String(b.record_id)));
      return { results: rows.slice(0, 2000) };
    }
    if (/^SELECT record_id, submission_version FROM area_corrections WHERE team_code = \?$/i.test(this.sql)) {
      return { results: [] };
    }
    if (/^SELECT \* FROM projects ORDER BY sort ASC, code ASC$/i.test(this.sql)) {
      const rows = [...this.db.projects.values()].sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.code).localeCompare(String(b.code)));
      return { results: rows.map(r => Object.assign({}, r)) };
    }
    if (/^SELECT team_code, team_name, project_code, config_json, config_updated_at, team_config_json, team_config_updated_at, created_at, updated_at FROM teams ORDER BY/i.test(this.sql)) {
      const rows = [...this.db.teams.values()].sort((a, b) => String(a.project_code || '').localeCompare(String(b.project_code || '')) || String(a.team_code).localeCompare(String(b.team_code)));
      return { results: rows.map(r => Object.assign({ team_name: '', config_json: '', config_updated_at: '', project_code: '', team_config_json: '', team_config_updated_at: '', created_at: '', updated_at: '' }, r)) };
    }
    if (/^SELECT team_code, COUNT\(\*\) AS n FROM submissions WHERE status = 'pending' GROUP BY team_code$/i.test(this.sql)) {
      const m = new Map();
      for (const row of this.db.submissions.values()) if ((row.status || 'pending') === 'pending') m.set(row.team_code, (m.get(row.team_code) || 0) + 1);
      return { results: [...m.entries()].map(([team_code, n]) => ({ team_code, n })) };
    }
    if (/^SELECT team_code, COUNT\(\*\) AS n FROM formal_records GROUP BY team_code$/i.test(this.sql)) {
      const m = new Map();
      for (const row of this.db.formal.values()) m.set(row.team_code, (m.get(row.team_code) || 0) + 1);
      return { results: [...m.entries()].map(([team_code, n]) => ({ team_code, n })) };
    }
    if (/^SELECT record_id FROM submissions WHERE team_code = \? LIMIT 1$/i.test(this.sql)) {
      const row = [...this.db.submissions.values()].find(r => r.team_code === this.args[0]);
      return { results: row ? [{ record_id: row.record_id }] : [] };
    }
    if (/^SELECT record_id FROM formal_records WHERE team_code = \? LIMIT 1$/i.test(this.sql)) {
      const row = [...this.db.formal.values()].find(r => r.team_code === this.args[0]);
      return { results: row ? [{ record_id: row.record_id }] : [] };
    }
    if (/^SELECT team_code FROM teams WHERE project_code = \?$/i.test(this.sql)) {
      const rows = [...this.db.teams.values()].filter(t => String(t.project_code || '').split(',').includes(String(this.args[0]))).map(t => ({ team_code: t.team_code }));
      return { results: rows };
    }
    if (/area_corrections WHERE team_code = \? AND status = 'pending'/i.test(this.sql)) {
      return { results: [] };
    }
    if (/^SELECT team_code, project_code FROM teams$/i.test(this.sql)) {
      const rows = [...this.db.teams.values()].map(t => ({ team_code: t.team_code, project_code: t.project_code || '' }));
      return { results: rows };
    }
    throw new Error('mock unsupported all: ' + this.sql);
  }
  async run() {
    const sql = this.sql;
    const a = this.args;
    if (/^INSERT INTO teams \(team_code, team_name, admin_hash, config_json, config_updated_at, created_at, updated_at\) VALUES/i.test(sql)) {
      if (this.db.teams.has(a[0])) throw new Error('UNIQUE constraint failed: teams.team_code');
      this.db.teams.set(a[0], { team_code: a[0], team_name: a[1], admin_hash: a[2], config_json: a[3], config_updated_at: a[4], created_at: a[5], updated_at: a[6] });
      return { success: true };
    }
    if (/^UPDATE teams SET admin_hash = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const t = this.db.teams.get(a[2]);
      if (t) { t.admin_hash = a[0]; t.updated_at = a[1]; }
      return { success: true };
    }
    if (/^UPDATE teams SET config_json = \?, config_updated_at = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const t = this.db.teams.get(a[3]);
      if (t) { t.config_json = a[0]; t.config_updated_at = a[1]; t.updated_at = a[2]; }
      return { success: true };
    }
    if (/^UPDATE teams SET team_code = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const old = this.db.teams.get(a[2]);
      if (old) {
        const copy = Object.assign({}, old, { team_code: a[0], updated_at: a[1] });
        this.db.teams.delete(a[2]);
        this.db.teams.set(a[0], copy);
      }
      return { success: true };
    }
    if (/^UPDATE submissions SET team_code = \? WHERE team_code = \?$/i.test(sql)) {
      for (const [k, row] of [...this.db.submissions.entries()]) {
        if (row.team_code === a[1]) {
          const nrow = Object.assign({}, row, { team_code: a[0] });
          this.db.submissions.delete(k);
          this.db.submissions.set(`${a[0]}\u0000${row.record_id}`, nrow);
        }
      }
      return { success: true };
    }
    if (/^UPDATE formal_records SET team_code = \? WHERE team_code = \?$/i.test(sql)) {
      for (const [k, row] of [...this.db.formal.entries()]) {
        if (row.team_code === a[1]) {
          const nrow = Object.assign({}, row, { team_code: a[0] });
          this.db.formal.delete(k);
          this.db.formal.set(`${a[0]}\u0000${row.record_id}`, nrow);
        }
      }
      return { success: true };
    }
    if (/^INSERT INTO submissions \(team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note, version, base_version, conflicts_json\) VALUES/i.test(sql)) {
      const key = `${a[0]}\u0000${a[1]}`;
      this.db.submissions.set(key, {
        team_code: a[0], record_id: a[1], date: a[2], payload_json: a[3], client_updated_at: Number(a[4]) || 0,
        uploaded_at: a[5], device_id: a[6], status: a[7] || 'pending', reviewed_at: a[8] || '', review_note: a[9] || '',
        version: Number(a[10]) || 0, base_version: Number(a[11]) || 0, conflicts_json: a[12] || '[]'
      });
      return { success: true, changes: 1 };
    }
    if (/^UPDATE submissions SET date = \?, payload_json = \?, client_updated_at = \?, uploaded_at = \?, device_id = \?, status = \?, reviewed_at = \?, review_note = \?, version = \?, base_version = \?, conflicts_json = \? WHERE team_code = \? AND record_id = \?$/i.test(sql)) {
      const key = `${a[11]}\u0000${a[12]}`;
      const row = this.db.submissions.get(key);
      if (!row) return { success: true, changes: 0 };
      row.date = a[0]; row.payload_json = a[1]; row.client_updated_at = Number(a[2]) || 0; row.uploaded_at = a[3],
      row.device_id = a[4]; row.status = a[5]; row.reviewed_at = a[6]; row.review_note = a[7];
      row.version = Number(a[8]) || 0; row.base_version = Number(a[9]) || 0; row.conflicts_json = a[10] || '[]';
      return { success: true, changes: 1 };
    }
    if (/^UPDATE submissions SET status = \?, reviewed_at = \?, review_note = \?, conflicts_json = \? WHERE team_code = \? AND record_id = \?$/i.test(sql)) {
      const row = this.db.submissions.get(`${a[4]}\u0000${a[5]}`);
      if (!row) return { success: true, changes: 0 };
      row.status = a[0]; row.reviewed_at = a[1]; row.review_note = a[2]; row.conflicts_json = a[3] || '[]';
      return { success: true, changes: 1 };
    }
    if (/^INSERT INTO formal_records \(team_code, record_id, date, payload_json, version, approved_at\) VALUES/i.test(sql)) {
      if (this.db.formal.has(`${a[0]}\u0000${a[1]}`)) throw new Error('UNIQUE constraint failed: formal_records');
      this.db.formal.set(`${a[0]}\u0000${a[1]}`, { team_code: a[0], record_id: a[1], date: a[2], payload_json: a[3], version: Number(a[4]) || 1, approved_at: a[5] });
      return { success: true, changes: 1 };
    }
    if (/^UPDATE formal_records SET date = \?, payload_json = \?, version = \?, approved_at = \? WHERE team_code = \? AND record_id = \?$/i.test(sql)) {
      const row = this.db.formal.get(`${a[4]}\u0000${a[5]}`);
      if (!row) return { success: true, changes: 0 };
      row.date = a[0]; row.payload_json = a[1]; row.version = Number(a[2]) || 1; row.approved_at = a[3];
      return { success: true, changes: 1 };
    }
    if (/^INSERT INTO org_sessions \(token, username, expires_at, created_at\) VALUES/i.test(sql)) {
      this.db.orgSessions.set(a[0], { token: a[0], username: a[1], expires_at: a[2], created_at: a[3] });
      return { success: true };
    }
    if (/^DELETE FROM org_sessions WHERE token = \?$/i.test(sql)) {
      this.db.orgSessions.delete(a[0]); return { success: true };
    }
    if (/^UPDATE org_accounts SET pass_hash = \?, updated_at = \? WHERE username = \?$/i.test(sql)) {
      const acc = this.db.orgAccounts.get(a[2]); if (acc) { acc.pass_hash = a[0]; acc.updated_at = a[1]; }
      return { success: true };
    }
    if (/^INSERT INTO org_accounts \(username, pass_hash, created_at, updated_at\) VALUES/i.test(sql)) {
      this.db.orgAccounts.set(a[0], { username: a[0], pass_hash: a[1], created_at: a[2], updated_at: a[3] });
      return { success: true };
    }
    if (/^UPDATE teams SET team_config_json = \?, team_config_updated_at = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const t = this.db.teams.get(a[3]); if (t) { t.team_config_json = a[0]; t.team_config_updated_at = a[1]; t.updated_at = a[2]; }
      return { success: true };
    }
    if (/^UPDATE projects SET name = \?, sort = \?, config_json = \?, config_updated_at = \?, updated_at = \? WHERE code = \?$/i.test(sql)) {
      const pr = this.db.projects.get(a[5]); if (pr) { pr.name = a[0]; pr.sort = a[1]; pr.config_json = a[2]; pr.config_updated_at = a[3]; pr.updated_at = a[4]; }
      return { success: true, changes: 1 };
    }
    if (/^INSERT INTO projects \(code, name, sort, config_json, config_updated_at, created_at, updated_at\) VALUES/i.test(sql)) {
      if (this.db.projects.has(a[0])) throw new Error('UNIQUE constraint failed: projects.code');
      this.db.projects.set(a[0], { code: a[0], name: a[1], sort: Number(a[2]) || 0, config_json: a[3], config_updated_at: a[4], created_at: a[5], updated_at: a[6] });
      return { success: true, changes: 1 };
    }
    if (/^DELETE FROM projects WHERE code = \?$/i.test(sql)) { this.db.projects.delete(a[0]); return { success: true, changes: 1 }; }
    if (/^UPDATE teams SET team_name = \?, project_code = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const t = this.db.teams.get(a[3]); if (t) { t.team_name = a[0]; t.project_code = a[1]; t.updated_at = a[2]; }
      return { success: true, changes: 1 };
    }
    if (/^UPDATE teams SET team_name = \?, project_code = \?, admin_hash = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const t = this.db.teams.get(a[4]); if (t) { t.team_name = a[0]; t.project_code = a[1]; t.admin_hash = a[2]; t.updated_at = a[3]; }
      return { success: true, changes: 1 };
    }
    if (/^INSERT INTO teams \(team_code, team_name, admin_hash, config_json, config_updated_at, project_code, team_config_json, team_config_updated_at, created_at, updated_at\) VALUES/i.test(sql)) {
      if (this.db.teams.has(a[0])) throw new Error('UNIQUE constraint failed: teams.team_code');
      this.db.teams.set(a[0], { team_code: a[0], team_name: a[1], admin_hash: a[2], config_json: a[3], config_updated_at: a[4], project_code: a[5], team_config_json: a[6], team_config_updated_at: a[7], created_at: a[8], updated_at: a[9] });
      return { success: true };
    }
    if (/^DELETE FROM teams WHERE team_code = \?$/i.test(sql)) { this.db.teams.delete(a[0]); return { success: true, changes: 1 }; }
    throw new Error('mock unsupported run: ' + sql);
  }
}
