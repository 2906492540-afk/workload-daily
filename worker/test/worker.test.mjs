import assert from 'node:assert/strict';
import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { passed++; } else { failed++; failures.push(`${name} :: ${extra || ''}`); }
}

const BASE = 'https://workload-cloud.example.workers.dev';

function makeEnv() { return { DB: new MockD1(), ALLOWED_ORIGINS: '*' }; }
function req(method, path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (opts.team !== undefined) headers['X-Team-Code'] = encodeURIComponent(opts.team);
  if (opts.password !== undefined) headers['X-Admin-Password'] = encodeURIComponent(opts.password);
  let body;
  if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
  return new Request(BASE + path, { method, headers, body });
}
async function call(env, method, path, opts) {
  const res = await worker.fetch(req(method, path, opts), env);
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch (e) { data = text; }
  return { status: res.status, data, headers: res.headers };
}

async function main() {
  const env = makeEnv();

  // health & CORS
  let r = await call(env, 'GET', '/api/health');
  ok('health 200', r.status === 200 && r.data.ok === true);
  r = await call(env, 'OPTIONS', '/api/submit');
  ok('preflight 204 + CORS', r.status === 204 && r.headers.get('access-control-allow-origin') === '*');

  // team check before init
  r = await call(env, 'POST', '/api/team/check', { body: { teamCode: '606' } });
  ok('team check not found 404', r.status === 404 && r.data.code === 'TEAM_NOT_FOUND');

  // init validation
  r = await call(env, 'POST', '/api/admin/init', { body: { teamCode: 'a b', adminPassword: '123456' } });
  ok('init rejects bad team code', r.status === 400 && r.data.code === 'BAD_TEAM_CODE');
  r = await call(env, 'POST', '/api/admin/init', { body: { teamCode: '606', adminPassword: '123' } });
  ok('init rejects short password', r.status === 400 && r.data.code === 'BAD_PASSWORD');

  // init ok
  r = await call(env, 'POST', '/api/admin/init', { body: { teamCode: '606', adminPassword: 'secret6', teamName: '606队' } });
  ok('init ok', r.status === 200 && r.data.ok && r.data.teamCode === '606' && r.data.teamName === '606队');
  const stored = env.DB.teams.get('606');
  ok('password hashed', stored && /^pbkdf2\$/.test(stored.admin_hash) && !stored.admin_hash.includes('secret6'));
  r = await call(env, 'POST', '/api/admin/init', { body: { teamCode: '606', adminPassword: 'whatever6' } });
  ok('duplicate init 409', r.status === 409 && r.data.code === 'TEAM_EXISTS');

  // login
  r = await call(env, 'POST', '/api/admin/login', { team: '606', password: 'wrongpw' });
  ok('login wrong password 401', r.status === 401 && r.data.code === 'BAD_ADMIN_PASSWORD');
  r = await call(env, 'POST', '/api/admin/login', { team: '606', password: 'secret6' });
  ok('login ok', r.status === 200 && r.data.teamName === '606队' && r.data.teamCode === '606');
  r = await call(env, 'POST', '/api/admin/login', { team: 'nope', password: 'secret6' });
  ok('login unknown team 404', r.status === 404 && r.data.code === 'TEAM_NOT_FOUND');

  // team check
  r = await call(env, 'POST', '/api/team/check', { body: { teamCode: '606' } });
  ok('team check ok', r.status === 200 && r.data.teamName === '606队' && r.data.hasConfig === false);
  // Chinese team code
  r = await call(env, 'POST', '/api/admin/init', { body: { teamCode: '606队', adminPassword: 'secret6', teamName: '606队' } });
  ok('Chinese team code init ok', r.status === 200 && r.data.teamCode === '606队');
  r = await call(env, 'POST', '/api/admin/login', { team: '606队', password: 'secret6' });
  ok('Chinese team code login ok', r.status === 200);

  // submit requirements
  r = await call(env, 'POST', '/api/submit', { body: { records: [] } });
  ok('submit requires team 401', r.status === 401 && r.data.code === 'TEAM_REQUIRED');
  r = await call(env, 'POST', '/api/submit', { team: 'nope', body: { records: [{ id: 'r1', date: '2026-12-20', payload: { id: 'r1' } }] } });
  ok('submit unknown team 404', r.status === 404 && r.data.code === 'TEAM_NOT_FOUND');
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { records: [] } });
  ok('submit empty 400', r.status === 400 && r.data.code === 'NO_RECORDS');

  const rec = { id: 'rec-1', date: '2026-12-20', team: '606', labor: { people: 2 }, updatedAt: 100 };
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { deviceId: 'devA', records: [{ id: 'rec-1', date: '2026-12-20', updatedAt: 100, payload: rec }] } });
  ok('submit ok', r.status === 200 && r.data.ok && r.data.accepted === 1);
  ok('submission stored', env.DB.submissions.size === 1 && env.DB.submissions.get('606\u0000rec-1').payload_json.includes('"people":2'));

  // update newer version accepted
  const rec2 = { id: 'rec-1', date: '2026-12-20', team: '606', labor: { people: 5 }, updatedAt: 200 };
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { deviceId: 'devA', records: [{ id: 'rec-1', date: '2026-12-20', updatedAt: 200, payload: rec2 }] } });
  ok('submit newer accepted', r.status === 200 && env.DB.submissions.get('606\u0000rec-1').payload_json.includes('"people":5'));
  // older version ignored
  const rec3 = { id: 'rec-1', date: '2026-12-20', team: '606', labor: { people: 9 }, updatedAt: 50 };
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { records: [{ id: 'rec-1', date: '2026-12-20', updatedAt: 50, payload: rec3 }] } });
  ok('submit older ignored', r.status === 200 && env.DB.submissions.get('606\u0000rec-1').payload_json.includes('"people":5'));

  // second record
  const recB = { id: 'rec-2', date: '2026-12-19', team: '606', updatedAt: 100 };
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { deviceId: 'devA', records: [{ id: 'rec-2', date: '2026-12-19', updatedAt: 100, payload: recB }] } });
  ok('submit second ok', r.status === 200 && env.DB.submissions.size === 2);

  // validation
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { records: [{ id: 'x', date: 'bad-date', payload: {} }] } });
  ok('submit bad date 400', r.status === 400 && r.data.code === 'BAD_RECORD');
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { records: [{ id: '', date: '2026-12-20', payload: {} }] } });
  ok('submit bad id 400', r.status === 400);
  const big = { id: 'big', date: '2026-12-20', blob: 'x'.repeat(210 * 1024) };
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { records: [{ id: 'big', date: '2026-12-20', payload: big }] } });
  ok('submit too large 413', r.status === 413 && r.data.code === 'RECORD_TOO_LARGE');
  const many = Array.from({ length: 51 }, (_, i) => ({ id: 'm' + i, date: '2026-12-20', payload: { id: 'm' + i } }));
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { records: many } });
  ok('submit too many 400', r.status === 400 && r.data.code === 'TOO_MANY_RECORDS');

  // records read (admin only)
  r = await call(env, 'GET', '/api/records', { team: '606' });
  ok('records require password 401', r.status === 401);
  r = await call(env, 'GET', '/api/records', { team: '606', password: 'bad' });
  ok('records bad password 401', r.status === 401 && r.data.code === 'BAD_ADMIN_PASSWORD');
  r = await call(env, 'GET', '/api/records', { team: '606', password: 'secret6' });
  ok('records list ok', r.status === 200 && r.data.count === 2 && r.data.records.length === 2 && r.data.teamName === '606队');
  const r1 = r.data.records.find(x => x.recordId === 'rec-1');
  ok('records payload intact', r1 && r1.payload.labor.people === 5 && r1.date === '2026-12-20');

  // review workflow
  ok('new submissions default pending', r1 && r1.status === 'pending' && typeof r1.reviewedAt === 'string' && typeof r1.reviewNote === 'string');
  r = await call(env, 'GET', '/api/records', { team: '606', password: 'secret6' });
  ok('records includes counts', r.status === 200 && r.data.counts.pending === 2 && r.data.counts.approved === 0 && r.data.counts.rejected === 0);
  r = await call(env, 'POST', '/api/status', { team: '606', body: { deviceId: 'devA' } });
  ok('worker status lists own submissions', r.status === 200 && r.data.count === 2 && r.data.items.every(x => x.status === 'pending') && r.data.counts.pending === 2);
  r = await call(env, 'POST', '/api/status', { team: '606', body: { deviceId: 'devB' } });
  ok('worker status only own device', r.status === 200 && r.data.count === 0);
  r = await call(env, 'POST', '/api/status', { team: '606', body: {} });
  ok('worker status requires device', r.status === 400 && r.data.code === 'DEVICE_REQUIRED');
  r = await call(env, 'POST', '/api/review', { team: '606', body: { recordId: 'rec-1', decision: 'approve' } });
  ok('review requires admin 401', r.status === 401);
  r = await call(env, 'POST', '/api/review', { team: '606', password: 'secret6', body: { recordId: 'rec-1', decision: 'maybe' } });
  ok('review bad decision 400', r.status === 400 && r.data.code === 'BAD_DECISION');
  r = await call(env, 'POST', '/api/review', { team: '606', password: 'secret6', body: { recordId: 'nope', decision: 'approve' } });
  ok('review unknown record 404', r.status === 404 && r.data.code === 'RECORD_NOT_FOUND');
  r = await call(env, 'POST', '/api/review', { team: '606', password: 'secret6', body: { recordId: 'rec-1', decision: 'approve' } });
  ok('review approve ok', r.status === 200 && r.data.status === 'approved' && r.data.reviewedAt);
  r = await call(env, 'POST', '/api/review', { team: '606', password: 'secret6', body: { recordId: 'rec-2', decision: 'reject', note: '工程量偏少，请补充' } });
  ok('review reject with note ok', r.status === 200 && r.data.status === 'rejected' && r.data.reviewNote.includes('工程量偏少'));
  r = await call(env, 'GET', '/api/records?status=approved', { team: '606', password: 'secret6' });
  ok('records filter approved', r.status === 200 && r.data.count === 1 && r.data.records[0].recordId === 'rec-1' && r.data.records[0].status === 'approved');
  r = await call(env, 'GET', '/api/records?status=pending', { team: '606', password: 'secret6' });
  ok('records filter pending', r.status === 200 && r.data.count === 0);
  r = await call(env, 'POST', '/api/status', { team: '606', body: { deviceId: 'devA' } });
  ok('worker sees review result', r.status === 200 && r.data.counts.approved === 1 && r.data.counts.rejected === 1);
  const rejected = r.data.items.find(x => x.recordId === 'rec-2');
  ok('worker sees reject note', rejected && rejected.status === 'rejected' && rejected.reviewNote.includes('工程量偏少'));
  // re-upload revised record resets to pending and clears old review
  const rec4 = { id: 'rec-1', date: '2026-12-20', team: '606', labor: { people: 6 }, updatedAt: 300 };
  r = await call(env, 'POST', '/api/submit', { team: '606', body: { deviceId: 'devA', records: [{ id: 'rec-1', date: '2026-12-20', updatedAt: 300, payload: rec4 }] } });
  ok('resubmit newer resets to pending', r.status === 200);
  r = await call(env, 'GET', '/api/records', { team: '606', password: 'secret6' });
  const rr1 = r.data.records.find(x => x.recordId === 'rec-1');
  ok('resubmit clears review state', rr1 && rr1.status === 'pending' && rr1.reviewedAt === '' && rr1.reviewNote === '' && rr1.payload.labor.people === 6);
  // approve again for later assertions
  r = await call(env, 'POST', '/api/review', { team: '606', password: 'secret6', body: { recordId: 'rec-1', decision: 'approve' } });
  ok('re-approve after revision ok', r.status === 200 && r.data.status === 'approved');

  // config
  r = await call(env, 'GET', '/api/config', { team: '606' });
  ok('config initial empty', r.status === 200 && r.data.config === null);
  r = await call(env, 'PUT', '/api/config', { team: '606', password: 'bad', body: { config: { team: '606' } } });
  ok('config put bad pass 401', r.status === 401);
  r = await call(env, 'PUT', '/api/config', { team: '606', password: 'secret6', body: { config: ['x'] } });
  ok('config put array rejected 400', r.status === 400 && r.data.code === 'BAD_CONFIG');
  r = await call(env, 'PUT', '/api/config', { team: '606', password: 'secret6', body: { config: { teamName: '606队', taskCatalog: [{ key: 'install', name: '安装' }] } } });
  ok('config put ok', r.status === 200 && r.data.ok);
  r = await call(env, 'GET', '/api/config', { team: '606' });
  ok('config get ok', r.status === 200 && r.data.config.teamName === '606队' && r.data.config.taskCatalog[0].name === '安装' && r.data.updatedAt);

  // change password
  r = await call(env, 'POST', '/api/admin/password', { team: '606', password: 'secret6', body: { newPassword: '123' } });
  ok('change password short 400', r.status === 400);
  r = await call(env, 'POST', '/api/admin/password', { team: '606', password: 'secret6', body: { newPassword: 'newpass8' } });
  ok('change password ok', r.status === 200);
  r = await call(env, 'POST', '/api/admin/login', { team: '606', password: 'secret6' });
  ok('old password rejected', r.status === 401);
  r = await call(env, 'POST', '/api/admin/login', { team: '606', password: 'newpass8' });
  ok('new password works', r.status === 200);

  // change team code
  r = await call(env, 'POST', '/api/admin/team-code', { team: '606', password: 'newpass8', body: { newTeamCode: '606队' } });
  ok('change team code conflict 409', r.status === 409 && r.data.code === 'TEAM_EXISTS');
  r = await call(env, 'POST', '/api/admin/team-code', { team: '606', password: 'newpass8', body: { newTeamCode: '607' } });
  ok('change team code ok', r.status === 200 && r.data.teamCode === '607');
  ok('teams renamed', !env.DB.teams.has('606') && env.DB.teams.has('607'));
  ok('submissions renamed', env.DB.submissions.size === 2 && [...env.DB.submissions.values()].every(x => x.team_code === '607'));
  r = await call(env, 'POST', '/api/team/check', { body: { teamCode: '606' } });
  ok('old team code gone', r.status === 404);
  r = await call(env, 'GET', '/api/records', { team: '607', password: 'newpass8' });
  ok('new team code records ok', r.status === 200 && r.data.count === 2);

  // bad JSON & unknown route
  const res = await worker.fetch(new Request(BASE + '/api/submit', { method: 'POST', headers: { 'X-Team-Code': '607', 'Content-Type': 'application/json' }, body: '{bad' }), env);
  ok('bad json 400', res.status === 400);
  r = await call(env, 'GET', '/api/nope');
  ok('404 unknown', r.status === 404 && r.data.code === 'NOT_FOUND');

  // missing DB binding
  const res2 = await worker.fetch(new Request(BASE + '/api/health'), {});
  ok('missing DB blocked 500', res2.status === 500);

  console.log(`worker tests: passed=${passed} failed=${failed}`);
  if (failed) { console.log(failures.join('\n')); process.exit(1); }
}
main().catch(e => { console.error(e); process.exit(1); });
