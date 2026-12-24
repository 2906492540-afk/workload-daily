import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { submitCorrection } from '../area-corrections.js';
import '../../js/part-areas.js';
import '../../js/report-tools.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const R = globalThis.WorkloadReports;
let passed = 0, failed = 0;
function ok(name, cond, extra) { if (cond) { passed++; console.log('PASS ' + name); } else { failed++; console.log('FAIL ' + name + ' ' + JSON.stringify(extra || '')); } }

// 取 678 个 PR-12-M2 编号唯一的构件（模拟老记录：parts 没有 areaId）
const parts = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'models', 'PR-12-M2', 'parts.json'), 'utf8'));
const areas = ['PR-12-M1', 'PR-12-M2', 'PR-12-M3', 'PR-12-M4', 'PR-12-M5'].map(id => ({ id }));
const picked = [];
for (const p of (Array.isArray(parts) ? parts : parts.parts || [])) {
  if (!p || !p.id || picked.some(x => x.id === String(p.id))) continue;
  const cand = R.candidates({ id: p.id, mark: p.mark || '', spec: p.spec || '' }, areas);
  if (cand.length === 1 && cand[0] === 'PR-12-M2') {
    picked.push({ id: String(p.id), mark: p.mark || '', spec: p.spec || '', kind: p.kind || 'part', installed: true });
  }
  if (picked.length >= 678) break;
}
ok('fixture picks 678 M2 parts', picked.length === 678, picked.length);
const payload = { date: '2026-12-14', team: '606', parts: picked };
const changes = picked.map((p, i) => ({ index: i, partId: p.id, fromAreaId: '', toAreaId: 'PR-12-M2' }));
const areasCfg = JSON.stringify({ areas });

async function call(changesIn, subRow = null) {
  let inserts = 0;
  const stmt = (kind) => ({ kind, values: null, bind(...v) { this.values = v; return this; }, async first() { return null; }, async all() { return { results: [] }; }, async run() { return { meta: { changes: 1 } }; } });
  const env = { DB: {
    prepare(sql) {
      if (sql.includes('SELECT config_json FROM projects')) { const s = stmt('proj'); s.first = async () => ({ config_json: areasCfg }); return s; }
      if (sql.includes('SELECT * FROM area_corrections')) return stmt('prior');
      if (sql.includes('SELECT * FROM formal_records')) { const s = stmt('formal'); s.first = async () => ({ team_code: '606', record_id: 'rec1', date: '2026-12-14', version: 1, payload_json: JSON.stringify(payload) }); return s; }
      if (sql.includes('SELECT * FROM submissions')) { const s = stmt('sub'); s.first = async () => subRow; return s; }
      if (sql.includes('INSERT INTO area_corrections')) { inserts++; return stmt('insCorr'); }
      if (sql.includes('INSERT INTO submissions')) { inserts++; return stmt('insSub'); }
      return stmt('other');
    },
    async batch(list) { return list.map(() => ({ meta: { changes: 1 } })); }
  } };
  return await submitCorrection(env, { team_code: '606', project_code: 'PR-12' }, { requestId: 'req-' + Math.random().toString(36).slice(2), recordId: 'rec1', baseVersion: 1, changes: changesIn }, 'project', () => [], []);
}
try {
  const r = await call(changes);
  ok('678 changes accepted (was blocked at >500)', r && r.ok === true && r.version === 2, r);
} catch (e) { ok('678 changes accepted (was blocked at >500)', false, e.message); }
try {
  await call(changes.concat([changes[0]]).concat(Array.from({ length: 4324 }, (_, i) => ({ index: i, partId: 'x', fromAreaId: '', toAreaId: 'PR-12-M2' }))));
  ok('more than 5000 changes rejected with clear error', false, 'no throw');
} catch (e) { ok('more than 5000 changes rejected with clear error', e.code === 'TOO_MANY_CHANGES' && /5000/.test(e.message), { code: e.code, message: e.message }); }
try {
  const legacy = await call(changes, { team_code: '606', record_id: 'rec1', status: 'approved', version: 0, base_version: 0 });
  ok('legacy approved submission version=0 does not block correction when formal version=1', legacy && legacy.ok === true && legacy.version === 2, legacy);
} catch (e) { ok('legacy approved submission version=0 does not block correction when formal version=1', false, { code: e.code, message: e.message }); }
try {
  await call(changes, { team_code: '606', record_id: 'rec1', status: 'pending', version: 1, base_version: 0 });
  ok('pending submission still blocks correction', false, 'no throw');
} catch (e) { ok('pending submission still blocks correction', e.code === 'PENDING_CHANGE', { code: e.code, message: e.message }); }
console.log('PASS', passed, 'FAIL', failed);
process.exit(failed ? 1 : 0);
