// v1.22.0 worker tests: GPP org account/projects/teams/team-config/org review
import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, extra) { if (cond) passed++; else { failed++; failures.push(name + ' :: ' + (extra || '')); } }
const BASE = 'https://workload-cloud.example.workers.dev';
function makeEnv(extra) { return Object.assign({ DB: new MockD1(), ALLOWED_ORIGINS: '*', ORG_ADMIN_USER: 'project', ORG_ADMIN_PASS: 'org-pass-1' }, extra || {}); }
function req(method, path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(BASE + path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
}
async function call(e, method, path, opts) {
  const res = await worker.fetch(req(method, path, opts), e);
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch (_) { data = text; }
  return { status: res.status, data, res };
}
function auth(token) { return { Authorization: 'Bearer ' + token }; }

async function main() {
  const e = makeEnv();
  let r = await call(e, 'GET', '/api/health');
  ok('health version 3', r.status === 200 && r.data.version === 3, JSON.stringify(r.data));

  r = await call(e, 'POST', '/api/org/login', { body: { username: 'project', password: 'wrong-pass' } });
  ok('org login wrong password 401', r.status === 401 && r.data.code === 'ORG_BAD_LOGIN');
  r = await call(e, 'POST', '/api/org/login', { body: { username: 'project', password: 'org-pass-1' } });
  ok('org login env fallback 200 returns token', r.status === 200 && !!r.data.token, JSON.stringify(r.data));
  const token = r.data.token;

  r = await call(e, 'GET', '/api/org/overview');
  ok('org overview without token 401', r.status === 401 && r.data.code === 'ORG_LOGIN_REQUIRED');

  r = await call(e, 'POST', '/api/org/projects', { headers: auth(token), body: { code: 'PR-12', name: 'PR-12 管廊', config: { template: '每日施工日报\n{work}', areas: [{ id: 'PR-12-M2', name: '钢结构', totalTon: 66.5 }], machineCatalog: [{ name: '50t吊车', unit: '辆', defaultHours: 10 }] } } });
  ok('org create project PR-12', r.status === 200 && r.data.project.code === 'PR-12', JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/org/projects', { headers: auth(token), body: { code: 'PR-09', name: 'PR-09 管廊', config: { template: 'T', areas: [] } } });
  ok('org create project PR-09', r.status === 200);

  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { teamCode: '606', teamName: '606队', projectCode: 'PR-12' } });
  ok('org create team under PR-12', r.status === 200 && r.data.team.projectCode === 'PR-12', JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { teamCode: '607', teamName: '607队', projectCode: 'PR-09', adminPassword: 'secret7' } });
  ok('org create team 607 under PR-09', r.status === 200);
  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { teamCode: '608', teamName: '608队', projectCode: 'NOPE' } });
  ok('org team unknown project 404', r.status === 404 && r.data.code === 'PROJECT_NOT_FOUND');

  // team check merges project template + team config
  r = await call(e, 'POST', '/api/team/check', { body: { teamCode: '606' } });
  ok('team check returns projectCode PR-12', r.status === 200 && r.data.projectCode === 'PR-12' && r.data.projectName === 'PR-12 管廊', JSON.stringify(r.data));
  ok('team check merged project template config', r.data.config && r.data.config.template === '每日施工日报\n{work}' && Array.isArray(r.data.config.areas) && r.data.config.areas[0].id === 'PR-12-M2', JSON.stringify(r.data.config));
  ok('team check config carries projectKey for worker project switch', r.data.config && r.data.config.projectKey === 'PR-12', JSON.stringify(r.data.config && r.data.config.projectKey));

  r = await call(e, 'PUT', '/api/team/config', { headers: { 'X-Team-Code': encodeURIComponent('606') }, body: { config: { workerNames: ['张三', '李四'], machineCatalog: [{ name: '5t叉车', unit: '台', defaultHours: 10 }] } } });
  ok('team technician saves team config', r.status === 200 && r.data.ok, JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/team/config', { headers: { 'X-Team-Code': encodeURIComponent('606') } });
  ok('team config GET returns roster/machines', r.status === 200 && r.data.config.workerNames.length === 2 && r.data.config.machineCatalog[0].name === '5t叉车');
  r = await call(e, 'POST', '/api/team/check', { body: { teamCode: '606' } });
  ok('team check config merges project+team (template+names+machines)', r.data.config.template === '每日施工日报\n{work}' && r.data.config.workerNames && r.data.config.workerNames[0] === '张三' && r.data.config.machineCatalog && r.data.config.machineCatalog[0].defaultHours === 10, JSON.stringify(r.data.config));
  r = await call(e, 'PUT', '/api/team/config', { headers: { 'X-Team-Code': encodeURIComponent('606') }, body: { config: { workerNames: ['张三'], machineCatalog: [], bad: 1 } } });
  r = await call(e, 'GET', '/api/team/config', { headers: { 'X-Team-Code': encodeURIComponent('606') } });
  ok('team config PUT sanitizes unknown keys', r.data.config.bad === undefined && r.data.config.workerNames.length === 1);

  // submit as team 606, list via org records, approve via org review without team admin password
  const payload = { id: 'rec-2026-12-21', date: '2026-12-21', updatedAt: 1000, team: '606', labor: { main: { cn: 2 } }, machinery: [], issues: [], parts: [], works: [], plan: '' };
  r = await call(e, 'POST', '/api/submit', { headers: { 'X-Team-Code': encodeURIComponent('606') }, body: { deviceId: 'devA', records: [{ id: 'rec-2026-12-21', date: '2026-12-21', updatedAt: 1000, baseVersion: 0, payload }] } });
  ok('submit as team 606 accepted', r.status === 200 && r.data.accepted === 1, JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/org/records?projectCode=PR-12&status=pending', { headers: auth(token) });
  ok('org records pending lists team 606 record with team metadata', r.status === 200 && r.data.count === 1 && r.data.records[0].teamCode === '606' && r.data.records[0].status === 'pending', JSON.stringify(r.data));
  const rec = r.data.records[0];
  r = await call(e, 'POST', '/api/org/review', { headers: auth(token), body: { teamCode: '606', recordId: 'rec-2026-12-21', version: rec.version, decision: 'approve' } });
  ok('org review approve without team admin password', r.status === 200 && r.data.status === 'approved', JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/org/records?projectCode=PR-12&status=approved', { headers: auth(token) });
  ok('org records approved shows record', r.data.count === 1 && r.data.records[0].status === 'approved');
  r = await call(e, 'GET', '/api/org/records?projectCode=PR-09', { headers: auth(token) });
  ok('org records filters by project PR-09 (none)', r.data.count === 0);

  r = await call(e, 'GET', '/api/org/overview', { headers: auth(token) });
  ok('org overview projects/teams/pending/formal counts', r.status === 200 && r.data.projects.length === 2 && r.data.projects.find(p => p.code === 'PR-12').teams[0].teamCode === '606' && r.data.totals.formal === 1, JSON.stringify(r.data.totals));

  // org projects update & delete guards
  r = await call(e, 'POST', '/api/org/projects', { headers: auth(token), body: { action: 'delete', code: 'PR-12' } });
  ok('project delete blocked when teams exist', r.status === 409 && r.data.code === 'PROJECT_HAS_TEAMS');
  r = await call(e, 'POST', '/api/org/projects', { headers: auth(token), body: { action: 'save', code: 'PR-12', name: 'PR-12 改名', config: { template: 'T2' } } });
  ok('project update preserves new config', r.status === 200 && r.data.project.name === 'PR-12 改名' && r.data.project.config.template === 'T2');
  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { action: 'update', teamCode: '606', teamName: '606 安装队', projectCode: 'PR-09' } });
  ok('team update moves project', r.status === 200 && r.data.team.projectCode === 'PR-09');
  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { action: 'delete', teamCode: '606' } });
  ok('team delete blocked when records exist', r.status === 409 && r.data.code === 'TEAM_HAS_RECORDS');

  // org password change creates D1 account and persists
  r = await call(e, 'POST', '/api/org/password', { headers: auth(token), body: { newPassword: 'new-pass-99' } });
  ok('org password change ok', r.status === 200 && r.data.passwordChanged === true);
  r = await call(e, 'POST', '/api/org/login', { body: { username: 'project', password: 'org-pass-1' } });
  ok('old env password rejected after change', r.status === 401);
  r = await call(e, 'POST', '/api/org/login', { body: { username: 'project', password: 'new-pass-99' } });
  ok('new org password logs in', r.status === 200 && !!r.data.token);
  const token2 = r.data.token;
  r = await call(e, 'POST', '/api/org/logout', { headers: auth(token2) });
  ok('org logout ok', r.status === 200);
  r = await call(e, 'GET', '/api/org/overview', { headers: auth(token2) });
  ok('token invalid after logout', r.status === 401);

  // CORS preflight allows Authorization
  const pre = await worker.fetch(new Request(BASE + '/api/org/overview', { method: 'OPTIONS', headers: { Origin: 'https://2906492540-afk.github.io', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } }), e);
  ok('CORS allows Authorization header', /Authorization/i.test(pre.headers.get('Access-Control-Allow-Headers') || ''));

  console.log('worker v1.22 tests: passed=' + passed + ' failed=' + failed);
  if (failed) { console.log(failures.join('\n')); process.exit(1); }
}
main().catch(e => { console.error(e); process.exit(1); });
