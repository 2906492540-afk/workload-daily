// v1.20.0 worker tests: formal records + version/baseVersion + conflicts + review
import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, extra) { if (cond) passed++; else { failed++; failures.push(name + ' :: ' + (extra || '')); } }
const BASE = 'https://workload-cloud.example.workers.dev';
const env = () => ({ DB: new MockD1(), ALLOWED_ORIGINS: '*' });
function req(method, path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (opts.team !== undefined) headers['X-Team-Code'] = encodeURIComponent(opts.team);
  if (opts.password !== undefined) headers['X-Admin-Password'] = encodeURIComponent(opts.password);
  let body;
  if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
  return new Request(BASE + path, { method, headers, body });
}
async function call(e, method, path, opts) {
  const res = await worker.fetch(req(method, path, opts), e);
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch (_) { data = text; }
  return { status: res.status, data };
}
const team = '606', pass = 'secret6';
const A = { team, password: pass };
const W = { team };
function rec(id, date, updatedAt, parts, extra) {
  return Object.assign({ id, date, updatedAt, team: '606', labor: { main: { cn: 1, pk: 0, ag: 0, otPeople: 0, otHours: 0 }, rig: { cn: 0, pk: 0, ag: 0, otPeople: 0, otHours: 0 } }, machinery: [], works: [], tasks: [], parts: parts || [] }, extra || {});
}
function part(id, mark) { return { id, mark, spec: 'HN400', kind: 'beam', qty: 1 }; }

async function main() {
  let r = await call(env(), 'POST', '/api/admin/init', { body: { teamCode: team, adminPassword: pass, teamName: '606队' } });
  ok('init team', r.status === 200);
  const e = env();
  await call(e, 'POST', '/api/admin/init', { body: { teamCode: team, adminPassword: pass, teamName: '606队' } });

  // 1) submit V1 -> pending, formal empty
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-2026-12-20', date: '2026-12-20', updatedAt: 1000, baseVersion: 0, payload: rec('rec-2026-12-20', '2026-12-20', 1000, [part('P1', 'B-1')]) }] } });
  ok('submit V1 ok', r.status === 200 && r.data.results[0].status === 'pending' && r.data.results[0].version === 1, JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/formal', W);
  ok('formal empty before approve', r.status === 200 && r.data.records.length === 0, JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/status', { ...W, body: { deviceId: 'devA' } });
  ok('status shows pending before approve', r.data.items[0].status === 'pending' && r.data.items[0].formalVersion === 0);

  // 2) admin pull default returns pending; counts
  r = await call(e, 'GET', '/api/records', A);
  ok('admin sees pending', r.status === 200 && r.data.records[0].status === 'pending' && r.data.counts.pending === 1 && r.data.records[0].version === 1);
  ok('no conflicts for first record', r.data.records[0].conflicts.length === 0);

  // 3) approve V1 -> formal V1
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-20', decision: 'approve', version: 1 } });
  ok('approve V1', r.status === 200 && r.data.status === 'approved' && r.data.formalVersion === 1, JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/formal', W);
  ok('formal has V1', r.data.count === 1 && r.data.records[0].version === 1 && r.data.records[0].payload.parts.length === 1);

  // 4) worker edits with baseVersion 1 -> pending V2, formal still V1
  const u2 = 2000;
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-2026-12-20', date: '2026-12-20', updatedAt: u2, baseVersion: 1, payload: rec('rec-2026-12-20', '2026-12-20', u2, [part('P1', 'B-1'), part('P2', 'B-2')]) }] } });
  ok('resubmit V2 pending', r.status === 200 && r.data.results[0].status === 'pending' && r.data.results[0].version === 2 && r.data.results[0].formalVersion === 1, JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/formal', W);
  ok('formal still V1 while pending', r.data.records[0].version === 1 && r.data.records[0].payload.parts.length === 1);
  r = await call(e, 'POST', '/api/status', { ...W, body: { deviceId: 'devA' } });
  ok('status pending version 2 base 1 formalVersion 1', r.data.items[0].status === 'pending' && r.data.items[0].version === 2 && r.data.items[0].baseVersion === 1 && r.data.items[0].formalVersion === 1, JSON.stringify(r.data.items[0]));
  // stale review version
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-20', decision: 'approve', version: 1 } });
  ok('review old version -> 409 STALE_REVIEW', r.status === 409 && r.data.code === 'STALE_REVIEW', JSON.stringify(r.data));
  // approve V2
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-20', decision: 'approve', version: 2 } });
  ok('approve V2', r.status === 200 && r.data.formalVersion === 2, JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/formal', W);
  ok('formal V2 part count 2', r.data.records[0].version === 2 && r.data.records[0].payload.parts.length === 2);

  // 5) duplicate conflict across records/days
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devB', records: [{ id: 'rec-2026-12-21', date: '2026-12-21', updatedAt: 3000, baseVersion: 0, payload: rec('rec-2026-12-21', '2026-12-21', 3000, [part('P1', 'B-1')]) }] } });
  ok('submit record with duplicate part -> pending + conflicts', r.status === 200 && r.data.results[0].status === 'pending' && r.data.results[0].conflicts.some(c => c.type === 'duplicate' && c.key === 'P1'), JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-21', decision: 'approve' } });
  ok('approve duplicate without allow -> 409 REVIEW_CONFLICTS', r.status === 409 && r.data.code === 'REVIEW_CONFLICTS' && Array.isArray(r.data.conflicts), JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/records?status=pending', A);
  ok('pending list includes conflicts', r.data.records.length === 1 && r.data.records[0].conflicts.some(c => c.type === 'duplicate'));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-21', decision: 'approve', allowConflicts: true } });
  ok('approve duplicate with allowConflicts', r.status === 200 && r.data.status === 'approved', JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/formal', W);
  ok('formal has 2 records after conflict approve', r.data.count === 2);

  // 6) stale data conflict: submit based on old formal version for an existing formal record
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devC', records: [{ id: 'rec-2026-12-20', date: '2026-12-20', updatedAt: 4000, baseVersion: 0, payload: rec('rec-2026-12-20', '2026-12-20', 4000, [part('P1', 'B-1')]) }] } });
  ok('stale submit flagged stale', r.status === 200 && r.data.results[0].conflicts.some(c => c.type === 'stale' && c.formalVersion === 2), JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-20', decision: 'approve' } });
  ok('approve stale -> 409 STALE_DATA', r.status === 409 && r.data.code === 'STALE_DATA', JSON.stringify(r.data));

  // 7) reject flow + resubmit resets pending + baseVersion auto
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-2026-12-20', decision: 'reject', note: '请核对人数' } });
  ok('reject ok', r.status === 200 && r.data.status === 'rejected' && r.data.reviewNote === '请核对人数');
  r = await call(e, 'POST', '/api/status', { ...W, body: { deviceId: 'devC' } });
  ok('status rejected with note', r.data.items.find(i => i.recordId === 'rec-2026-12-20').status === 'rejected' && r.data.items.find(i => i.recordId === 'rec-2026-12-20').reviewNote === '请核对人数');
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devC', records: [{ id: 'rec-2026-12-20', date: '2026-12-20', updatedAt: 5000, baseVersion: 2, payload: rec('rec-2026-12-20', '2026-12-20', 5000, [part('P1', 'B-1')]) }] } });
  ok('resubmit after reject -> pending version 4 base 2 (version increments each submit)', r.status === 200 && r.data.results[0].status === 'pending' && r.data.results[0].version === 4 && r.data.results[0].baseVersion === 2 && r.data.results[0].formalVersion === 2, JSON.stringify(r.data));

  // 8) pull by admin status filter approved returns formal payload/current version
  r = await call(e, 'GET', '/api/records?status=approved', A);
  const ap = r.data.records.find(x => x.recordId === 'rec-2026-12-20');
  ok('records status=approved lists only currently-approved rows (pending V4 excluded)', !ap, JSON.stringify(ap));
  r = await call(e, 'GET', '/api/formal', W);
  const fm = r.data.records.find(x => x.recordId === 'rec-2026-12-20');
  ok('formal stays at V2 while V4 pending', !!fm && fm.version === 2 && fm.payload.parts.length === 2, JSON.stringify(fm));
  r = await call(e, 'GET', '/api/records?status=pending', A);
  ok('records status=pending counts', r.data.counts.pending === 1 && r.data.records.length === 1);

  // 9) team code rename cascades formal_records
  r = await call(e, 'POST', '/api/admin/team-code', { ...A, body: { newTeamCode: '607' } });
  ok('team rename ok', r.status === 200);
  r = await call(e, 'GET', '/api/formal', { team: '607' });
  ok('formal follow new team code', r.status === 200 && r.data.count === 2, JSON.stringify(r.data));

  console.log('worker v1.20 review tests: passed=' + passed + ' failed=' + failed);
  if (failures.length) console.log('FAILURES:\n' + failures.join('\n'));
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('CRASH', e); process.exit(2); });
