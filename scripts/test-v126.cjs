
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
require('../js/part-areas.js');
require('../js/report-tools.js');
const R = globalThis.WorkloadReports;
const M1 = 'PR-12-M1', M2 = 'PR-12-M2';
const oldPart = { id: '908488', mark: 'Lp-18', spec: 'PL12×75', kind: 'plate', qty: 1, areaId: M1 };
const areas = [{ id: M1 }, { id: M2 }];
const payload = () => ({ id: 'r1', date: '2026-12-20', parts: [{ ...oldPart }], works: [{ areaId: M2, codes: [] }] });
const change = { index: 0, partId: oldPart.id, fromAreaId: M1, toAreaId: M2 };

test('audit distinguishes collisions, missing, wrong and unresolved parts', () => {
  const issues = R.auditRecord({ parts: [
    oldPart, { ...oldPart, areaId: '' }, { ...oldPart, areaId: M2 }, { id: '908488' }, { id: 'unknown' }
  ] }, areas);
  assert.deepEqual(issues.map(i => i.kind), ['wrong', 'missing', 'collision', 'unresolved', 'unresolved']);
  assert.equal(issues[0].toAreaId, M2);
  const original = payload(), updated = R.applyAreaChanges(original, areas, [change]);
  assert.equal(original.parts[0].areaId, M1);
  assert.equal(updated.parts[0].areaId, M2);
  assert.deepEqual({ ...updated.parts[0], areaId: M1 }, original.parts[0]);
  assert.throws(() => R.applyAreaChanges(original, areas, [{ ...change, toAreaId: M1 }]));
  assert.throws(() => R.applyAreaChanges(original, areas, [{ ...change, partId: 'other' }]));
});
test('ledger duplicates stay scoped to project and area', () => {
  const records = [
    { projectCode: 'PR-12', date: '1', teamCode: 'a', payload: { parts: [{ ...oldPart, areaId: M2 }] } },
    { projectCode: 'PR-12', date: '2', teamCode: 'b', payload: { parts: [{ ...oldPart, areaId: M2 }] } },
    { projectCode: 'PR-09', date: '3', teamCode: 'c', payload: { parts: [{ ...oldPart, areaId: M2 }] } }
  ];
  const findings = R.auditLedger(records, () => areas);
  assert.equal(findings[1].issues.some(i => i.kind === 'duplicate'), true);
  assert.equal(findings[2].issues.some(i => i.kind === 'duplicate'), false);
});
test('review differences show moves, quantity and weight changes', () => {
  const before = payload(), after = R.applyAreaChanges(before, areas, [change]);
  after.parts[0].qty = 2;
  after.machinery = [{ name: '吊车', unit: '辆', count: 2, hours: 8 }];
  const d = R.diffReports(before, after, a => a === M1 ? 100 : 150);
  assert.equal(d.groups.find(g => g.name === '构件').rows[0].kind, '工段变化');
  assert.equal(d.groups.some(g => g.name === '机具'), true);
  assert.ok(Math.abs(d.tonDelta - 0.2) < 1e-9);
  assert.match(R.diffHtml(null, after), /首次提交/);
  assert.equal(R.estimateChange({ ...change, qty: 2 }, a => a === M1 ? 100 : 150), 0.1);
});
test('sync labels retain offline and retry information', () => {
  assert.equal(R.syncState({ hasDraft: true, online: false }).label, '本地草稿');
  assert.equal(R.syncState({ pending: true, uploading: true, online: true }).label, '上传中');
  const s = R.syncState({ pending: true, error: '断网', online: false, confirmedAt: '2026-12-20' });
  assert.equal(s.label, '上传失败');
  assert.equal(s.canRetry, false);
  assert.equal(s.offline, true);
  assert.equal(s.confirmedAt, '2026-12-20');
  for (const [review, label] of [['pending', '待审核'], ['approved', '已通过'], ['rejected', '已退回']])
    assert.equal(R.syncState({ review, online: true }).label, label);
});

class LocalD1 {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
    this.db.exec(fs.readFileSync(path.join(root, 'worker/migrate_v126.sql'), 'utf8'));
  }
  prepare(sql) {
    const db = this.db;
    function statement(args) {
      return { sql, args,
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async first() { return db.prepare(sql).get(...args) || null; },
        async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; }
      };
    }
    return { bind: (...args) => statement(args), ...statement([]) };
  }
  async batch(statements) {
    this.db.exec('BEGIN');
    try {
      const results = [];
      for (const s of statements) {
        const result = this.db.prepare(s.sql).run(...s.args);
        results.push({ meta: { changes: Number(result.changes) } });
      }
      this.db.exec('COMMIT');
      return results;
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}
async function fixture() {
  const DB = new LocalD1(), db = DB.db;
  db.prepare('INSERT INTO projects (code, name, config_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run('PR-12', '管廊', JSON.stringify({ areas }), '', '');
  db.prepare('INSERT INTO teams (team_code, team_name, admin_hash, project_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('606', '606队', '', 'PR-12', '', '');
  db.prepare('INSERT INTO org_sessions (token, username, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run('fixture-session', '项目部', '2099-01-01T00:00:00Z', '');
  const json = JSON.stringify(payload());
  db.prepare('INSERT INTO formal_records (team_code, record_id, date, payload_json, version, approved_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('606', 'r1', '2026-12-20', json, 1, '2026-12-20');
  db.prepare('INSERT INTO submissions (team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, version, base_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('606', 'r1', '2026-12-20', json, 100, '2026-12-20', 'device-a', 'approved', 1, 0);
  const worker = (await import('../worker/worker.js')).default;
  async function call(route, body, org = true) {
    const headers = { 'Content-Type': 'application/json', ...(org ? { Authorization: 'Bearer fixture-session' } : { 'X-Team-Code': '606' }) };
    const req = new Request('https://local.test' + route, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const response = await worker.fetch(req, { DB });
    return { status: response.status, body: await response.json() };
  }
  const correction = (id = 'c1', baseVersion = 1) => ({ requestId: id, teamCode: '606', recordId: 'r1', baseVersion, changes: [change] });
  return { DB, db, call, correction };
}
test('correction stays pending until review and preserves original and history', async () => {
  const f = await fixture();
  const submitted = await f.call('/api/org/area-corrections', f.correction());
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.version, 2);
  const formal = await f.call('/api/org/records?status=formal');
  assert.equal(formal.body.format, 'formal-v1');
  assert.equal(formal.body.records[0].version, 1);
  assert.equal(formal.body.records[0].submissionStatus, 'pending');
  const reviews = await f.call('/api/org/records?status=pending');
  assert.equal(reviews.body.records[0].formalPayload.parts[0].areaId, M1);
  assert.equal(reviews.body.records[0].payload.parts[0].areaId, M2);
  const approved = await f.call('/api/org/review', { teamCode: '606', recordId: 'r1', version: 2, decision: 'approve' });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const result = await f.call('/api/org/records?status=formal');
  assert.equal(result.body.records[0].version, 2);
  assert.equal(result.body.records[0].payload.parts[0].areaId, M2);
  const history = await f.call('/api/org/area-corrections');
  assert.equal(history.body.corrections[0].status, 'approved');
  assert.equal(history.body.corrections[0].original.parts[0].areaId, M1);
  const retry = await f.call('/api/org/area-corrections', f.correction());
  assert.equal(retry.body.unchanged, true);
  f.db.close();
});
test('pending correction blocks competing submissions and stale corrections', async () => {
  const f = await fixture();
  assert.equal((await f.call('/api/org/area-corrections', f.correction())).status, 200);
  assert.equal((await f.call('/api/org/area-corrections', f.correction('c2'))).status, 409);
  const upload = await f.call('/api/submit', { deviceId: 'device-a', records: [
    { id: 'r1', date: '2026-12-20', updatedAt: 999, baseVersion: 1, payload: payload() }
  ] }, false);
  assert.equal(upload.body.results[0].blocked, true);
  const status = await f.call('/api/status', { deviceId: 'device-a' }, false);
  assert.equal(status.body.items[0].isAreaCorrection, true);
  const rejected = await f.call('/api/org/review', { teamCode: '606', recordId: 'r1', version: 2, decision: 'reject', note: '现场复核' });
  assert.equal(rejected.status, 200);
  assert.equal((await f.call('/api/org/records?status=formal')).body.records[0].version, 1);
  assert.equal((await f.call('/api/org/area-corrections')).body.corrections[0].status, 'rejected');
  f.db.close();
});
test('ordinary submission can be rejected and resubmitted without changing formal data', async () => {
  const f = await fixture(), record = { id: 'r1', date: '2026-12-20', updatedAt: 200, baseVersion: 1, payload: payload() };
  const first = await f.call('/api/submit', { deviceId: 'device-a', records: [record] }, false);
  assert.equal(first.body.results[0].version, 2);
  await f.call('/api/org/review', { teamCode: '606', recordId: 'r1', version: 2, decision: 'reject', note: '修改' });
  assert.equal((await f.call('/api/org/records?status=formal')).body.records[0].version, 1);
  const second = await f.call('/api/submit', { deviceId: 'device-a', records: [{ ...record, updatedAt: 300 }] }, false);
  assert.equal(second.body.results[0].version, 3);
  const stale = await f.call('/api/org/review', { teamCode: '606', recordId: 'r1', version: 2, decision: 'approve' });
  assert.equal(stale.status, 409);
  const approved = await f.call('/api/org/review', { teamCode: '606', recordId: 'r1', version: 3, decision: 'approve' });
  assert.equal(approved.status, 200);
  f.db.close();
});

function declaration(source, name) {
  const start = new RegExp('^(?:async\\s+)?function\\s+' + name + '\\s*\\(', 'm').exec(source);
  if (!start) throw new Error('Missing ' + name);
  const rest = source.slice(start.index + start[0].length);
  const next = /^(?:async\s+)?function\s+\w+\s*\(/m.exec(rest);
  return source.slice(start.index, next ? start.index + start[0].length + next.index : source.length);
}
test('offline upload retains failed records and retry acknowledges only accepted records', async () => {
  const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
  const record = { id: 'r', date: '2026-12-20', updatedAt: 200 };
  const uploaded = {}, review = {}, detail = {};
  let fail = true;
  const ctx = vm.createContext({
    navigator: { onLine: true }, cloudConfigured: () => true, cloudPendingRecords: () => uploaded.r === 200 ? [] : [record],
    cloudUploadedMap: () => uploaded, cloudReviewMap: () => review, cloudDetails: () => detail,
    cloudRecordStamp: r => r.updatedAt, cloudFormalVersionFor: () => 0,
    saveCloudDetails() {}, saveCloudUploadedMap() {}, saveCloudReviewMap() {}, renderCloudSyncDetails() {},
    cloudUploadingIds: new Set(), cloudDeviceId: () => 'device', cloudCfg: () => ({}), saveCloudCfg() {},
    cloudApi: async () => { if (fail) throw new Error('离线'); return { results: [{ recordId: 'r', version: 1, status: 'pending' }] }; }
  });
  for (const name of ['cloudRecordState', 'cloudUploadPending']) vm.runInContext(declaration(app, name), ctx);
  await assert.rejects(ctx.cloudUploadPending(false), /离线/);
  assert.equal(uploaded.r, undefined);
  assert.equal(detail.r.error, '离线');
  fail = false;
  const result = await ctx.cloudUploadPending(false);
  assert.equal(result.uploaded, 1);
  assert.equal(uploaded.r, 200);
  assert.equal(review.r.status, 'pending');
  assert.equal(ctx.cloudUploadingIds.size, 0);
});

test('legacy BOM quantities contribute weight without counting explicit parts twice', () => {
  const before = { works: [{ areaId: M2, codes: ['B-1'] }] };
  const after = { parts: [{ id: 'p', areaId: M2, mark: 'B-1', qty: 1 }],
    works: [{ areaId: M2, codes: ['B-1', 'B-1'] }] };
  const diff = R.diffReports(before, after, () => 200, () => 200);
  assert.ok(Math.abs(diff.tonDelta - 0.2) < 1e-9);
  assert.equal(R.diffReports(before, after, () => 200).tonDelta, null);
});
test('other-device pending revisions are reported and retained until review', async () => {
  const f = await fixture();
  const record = { id: 'r1', date: '2026-12-20', updatedAt: 200, baseVersion: 1, payload: payload() };
  const first = await f.call('/api/submit', { deviceId: 'device-a', records: [record] }, false);
  assert.equal(first.body.results[0].version, 2);
  const status = await f.call('/api/status', { deviceId: 'device-b', recordIds: ['r1'] }, false);
  assert.equal(status.body.items[0].isOtherDevice, true);
  assert.equal(status.body.items[0].status, 'pending');
  const competing = await f.call('/api/submit', { deviceId: 'device-b', records: [{ ...record, updatedAt: 300 }] }, false);
  assert.equal(competing.body.results[0].blocked, true);
  await f.call('/api/org/review', { teamCode: '606', recordId: 'r1', version: 2, decision: 'approve' });
  const stale = await f.call('/api/submit', { deviceId: 'device-b', records: [{ ...record, updatedAt: 300 }] }, false);
  assert.equal(stale.body.results[0].blocked, true);
  const next = await f.call('/api/submit', { deviceId: 'device-b', records: [{ ...record, updatedAt: 300, baseVersion: 2 }] }, false);
  assert.equal(next.body.results[0].version, 3);
  f.db.close();
});
test('formal ledger pagination includes records with pending submissions', async () => {
  const f = await fixture();
  const insert = f.db.prepare('INSERT INTO formal_records (team_code, record_id, date, payload_json, version, approved_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 105; i++) {
    const id = 'extra-' + String(i).padStart(3, '0');
    insert.run('606', id, '2026-12-19', JSON.stringify({ id, date: '2026-12-19' }), 1, '');
  }
  await f.call('/api/org/area-corrections', f.correction());
  const first = await f.call('/api/org/records?status=formal&projectCode=PR-12');
  assert.equal(first.body.records.length, 100);
  assert.ok(first.body.nextCursor);
  const second = await f.call('/api/org/records?status=formal&projectCode=PR-12&cursor=' + encodeURIComponent(first.body.nextCursor));
  assert.equal(second.body.records.length, 6);
  assert.equal(second.body.nextCursor, '');
  assert.equal([...first.body.records, ...second.body.records].find(r => r.recordId === 'r1').submissionStatus, 'pending');
  f.db.close();
});
test('same ID in two areas does not hide an actual duplicate in the second area', async () => {
  const f = await fixture();
  const p = { id: 'r2', date: '2026-12-21', parts: [
    { ...oldPart, areaId: M2 },
    { id: oldPart.id, areaId: M1, mark: 'Lp-8', spec: 'L90×10', kind: 'angle' }
  ] };
  const sent = await f.call('/api/submit', { deviceId: 'device-a', records: [
    { id: p.id, date: p.date, updatedAt: 200, baseVersion: 0, payload: p }
  ] }, false);
  assert.equal(sent.body.results[0].conflicts.some(c => c.type === 'duplicate'), true);
  f.db.close();
});
test('local sync requires reconciliation for a newer remote revision', () => {
  const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
  const uploaded = { r: 100 }, review = { r: { status: 'pending', version: 2, formalVersion: 1, isOtherDevice: true } };
  const details = { r: { baseVersion: 1, sentVersion: 1 } };
  const ctx = vm.createContext({
    navigator: { onLine: true }, cloudConfigured: () => true,
    cloudUploadedMap: () => uploaded, cloudReviewMap: () => review, cloudDetails: () => details,
    cloudRecordStamp: r => r.updatedAt, cloudFormalVersionFor: () => 1, cloudUploadingIds: new Set()
  });
  vm.runInContext(declaration(app, 'cloudRecordState'), ctx);
  const state = ctx.cloudRecordState({ id: 'r', updatedAt: 200 });
  assert.equal(state.remotePending, true);
  assert.equal(state.needsReconcile, true);
  assert.equal(state.cloudChanged, true);
  assert.equal(uploaded.r, 100);
});

test('concurrent correction requests do not overwrite or duplicate a revision', async () => {
  const f = await fixture();
  const [a, b] = await Promise.all([
    f.call('/api/org/area-corrections', f.correction('race-a')),
    f.call('/api/org/area-corrections', f.correction('race-b'))
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const history = await f.call('/api/org/area-corrections');
  assert.equal(history.body.corrections.length, 1);
  assert.equal((await f.call('/api/org/records?status=formal')).body.records[0].version, 1);
  f.db.close();
});
test('concurrent retries of the same correction are idempotent', async () => {
  const f = await fixture();
  const [a, b] = await Promise.all([
    f.call('/api/org/area-corrections', f.correction('same')),
    f.call('/api/org/area-corrections', f.correction('same'))
  ]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal((await f.call('/api/org/area-corrections')).body.corrections.length, 1);
  f.db.close();
});
