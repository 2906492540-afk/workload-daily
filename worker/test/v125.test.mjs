// v1.25.1 worker test: part-id collisions across areas must not create false duplicate conflicts
import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';
let passed = 0, failed = 0; const failures = [];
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
  const text = await res.text(); let data = null; try { data = JSON.parse(text); } catch (_) { data = text; }
  return { status: res.status, data };
}
const team = '606', pass = 'secret6', A = { team, password: pass }, W = { team };
const rec = (id, date, parts, works) => ({ id, date, updatedAt: 1000, team, labor: {}, machinery: [], works: works || [], tasks: [], parts: parts || [] });
const part = (id, mark, spec, areaId, kind) => ({ id, mark, spec, areaId, kind: kind || 'plate', qty: 1 });

async function main() {
  const e = env();
  let r = await call(e, 'POST', '/api/admin/init', { body: { teamCode: team, adminPassword: pass, teamName: '606队' } });
  ok('init team', r.status === 200, JSON.stringify(r.data));

  // legacy formal 12-13: M1 Lp-8 (id 908488), no part.areaId, works single area M1
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-13', date: '2026-12-13', updatedAt: 100, baseVersion: 0, payload: rec('rec-12-13', '2026-12-13', [part('908488', 'Lp-8', 'L90×10', '', 'angle')], [{ areaId: 'PR-12-M1', codes: ['Lp-8'] }]) }] } });
  ok('submit 12-13', r.status === 200 && r.data.results[0].conflicts.length === 0, JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-12-13', decision: 'approve', version: 1 } });
  ok('approve 12-13', r.status === 200, JSON.stringify(r.data));

  // pending 12-21: M2 Lp-18 same id 908488 + C-26; multi-area works M2/M4
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-21', date: '2026-12-21', updatedAt: 200, baseVersion: 0, payload: rec('rec-12-21', '2026-12-21', [part('908488', 'Lp-18', 'PL12×75', 'PR-12-M2'), { id: '746545', areaId: 'PR-12-M2', mark: 'C-26', spec: 'HM340×250×9×14', kind: 'column', qty: 1 }], [{ areaId: 'PR-12-M2', codes: ['C-26'] }, { areaId: 'PR-12-M4', codes: ['B-1'] }]) }] } });
  ok('same id different area+mark not conflict', r.status === 200 && r.data.results[0].conflicts.length === 0, JSON.stringify(r.data.results && r.data.results[0]));
  r = await call(e, 'GET', '/api/records', A);
  const recB = r.data.records.find(x => x.recordId === 'rec-12-21');
  ok('admin list 12-21 conflicts empty', recB && recB.conflicts.length === 0, JSON.stringify(recB && recB.conflicts));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-12-21', decision: 'approve', version: 1 } });
  ok('approve 12-21 without allowConflicts', r.status === 200, JSON.stringify(r.data));

  // 12-22: same M2 Lp-18 as 12-21 -> true duplicate
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-22', date: '2026-12-22', updatedAt: 300, baseVersion: 0, payload: rec('rec-12-22', '2026-12-22', [part('908488', 'Lp-18', 'PL12×75', 'PR-12-M2')], [{ areaId: 'PR-12-M2', codes: ['Lp-18'] }]) }] } });
  const cf = r.data.results && r.data.results[0] && r.data.results[0].conflicts || [];
  ok('same area true duplicate flagged', r.status === 200 && cf.length === 1 && cf[0].type === 'duplicate' && cf[0].key === '908488' && cf[0].date === '2026-12-21', JSON.stringify(cf));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-12-22', decision: 'approve', version: 1 } });
  ok('duplicate approval blocked without allowConflicts', r.status === 409 && r.data.code === 'REVIEW_CONFLICTS', JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-12-22', decision: 'approve', version: 1, allowConflicts: true } });
  ok('duplicate approval with allowConflicts ok', r.status === 200, JSON.stringify(r.data));

  // explicit different area, same id+mark+spec -> not conflict
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-23', date: '2026-12-23', updatedAt: 400, baseVersion: 0, payload: rec('rec-12-23', '2026-12-23', [part('777001', 'Lp-99', 'PL12×75', 'PR-12-M2')], [{ areaId: 'PR-12-M2', codes: ['Lp-99'] }]) }] } });
  await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-12-23', decision: 'approve', version: 1 } });
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-24', date: '2026-12-24', updatedAt: 500, baseVersion: 0, payload: rec('rec-12-24', '2026-12-24', [part('777001', 'Lp-99', 'PL12×75', 'PR-12-M4')], [{ areaId: 'PR-12-M4', codes: ['Lp-99'] }]) }] } });
  ok('same id+mark+spec different explicit area not conflict', r.status === 200 && r.data.results[0].conflicts.length === 0, JSON.stringify(r.data.results && r.data.results[0]));

  // legacy area-less formal with multi-area works + same id/mark/spec -> conservative fallback still flags duplicate
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-25', date: '2026-12-25', updatedAt: 600, baseVersion: 0, payload: rec('rec-12-25', '2026-12-25', [part('888002', 'Lp-88', 'PL12×75', '')], [{ areaId: 'PR-12-M2', codes: ['x'] }, { areaId: 'PR-12-M4', codes: ['y'] }]) }] } });
  await call(e, 'POST', '/api/review', { ...A, body: { recordId: 'rec-12-25', decision: 'approve', version: 1 } });
  r = await call(e, 'POST', '/api/submit', { ...W, body: { deviceId: 'devA', records: [{ id: 'rec-12-26', date: '2026-12-26', updatedAt: 700, baseVersion: 0, payload: rec('rec-12-26', '2026-12-26', [part('888002', 'Lp-88', 'PL12×75', 'PR-12-M2')], [{ areaId: 'PR-12-M2', codes: ['Lp-88'] }]) }] } });
  ok('legacy area-less same mark/spec still flagged', r.status === 200 && r.data.results[0].conflicts.length === 1, JSON.stringify(r.data.results && r.data.results[0]));

  console.log('passed=' + passed + ' failed=' + failed);
  if (failures.length) console.log(failures.join('\n'));
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
