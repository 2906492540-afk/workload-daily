// 简易 D1 mock：只实现 worker.js 用到的 SQL 形状，用于本地单测
export class MockD1 {
  constructor() {
    this.teams = new Map();
    this.submissions = new Map(); // key: `${team}\u0000${id}`
  }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
}

class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql.replace(/\s+/g, ' ').trim(); this.args = []; }
  bind(...args) { this.args = args; return this; }
  async first() {
    if (/^SELECT .* FROM teams WHERE team_code = \?/i.test(this.sql)) {
      return this.db.teams.get(this.args[0]) || null;
    }
    throw new Error('mock unsupported first: ' + this.sql);
  }
  async all() {
    if (/^SELECT record_id, date, payload_json, client_updated_at, uploaded_at FROM submissions WHERE team_code = \?/i.test(this.sql)) {
      let rows = [];
      for (const row of this.db.submissions.values()) {
        if (row.team_code !== this.args[0]) continue;
        if (this.args.length > 1 && !(row.uploaded_at > this.args[1])) continue;
        rows.push(row);
      }
      rows.sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at) || a.record_id.localeCompare(b.record_id));
      return { results: rows.slice(0, 2000) };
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
    if (/^UPDATE teams SET team_code = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const old = this.db.teams.get(a[2]);
      if (old) {
        const copy = Object.assign({}, old, { team_code: a[0], updated_at: a[1] });
        this.db.teams.delete(a[2]);
        this.db.teams.set(a[0], copy);
        for (const [k, row] of [...this.db.submissions.entries()]) {
          if (row.team_code === a[2]) {
            const nrow = Object.assign({}, row, { team_code: a[0] });
            this.db.submissions.delete(k);
            this.db.submissions.set(`${a[0]}\u0000${row.record_id}`, nrow);
          }
        }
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
    if (/^INSERT INTO submissions \(team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id\) VALUES/i.test(sql)) {
      const key = `${a[0]}\u0000${a[1]}`;
      const existing = this.db.submissions.get(key);
      const row = { team_code: a[0], record_id: a[1], date: a[2], payload_json: a[3], client_updated_at: Number(a[4]) || 0, uploaded_at: a[5], device_id: a[6] };
      if (existing && !(Number(a[4]) >= Number(existing.client_updated_at))) return { success: true, changes: 0 };
      this.db.submissions.set(key, row);
      return { success: true, changes: 1 };
    }
    if (/^UPDATE teams SET config_json = \?, config_updated_at = \?, updated_at = \? WHERE team_code = \?$/i.test(sql)) {
      const t = this.db.teams.get(a[3]);
      if (t) { t.config_json = a[0]; t.config_updated_at = a[1]; t.updated_at = a[2]; }
      return { success: true };
    }
    throw new Error('mock unsupported run: ' + sql);
  }
}
