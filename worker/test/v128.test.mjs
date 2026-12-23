// v1.28.0: a team can belong to multiple projects/pipelines
import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';
let passed = 0, failed = 0; const failures = [];
function ok(name, cond, extra) { if (cond) passed++; else { failed++; failures.push(name + ' :: ' + (extra || '')); } }
const BASE = 'https://workload-cloud.example.workers.dev';
function makeEnv() { return { DB: new MockD1(), ALLOWED_ORIGINS: '*', ORG_ADMIN_USER: 'project', ORG_ADMIN_PASS: 'org-pass-1' }; }
function req(method, path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(BASE + path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
}
async function call(e, method, path, opts) { const res = await worker.fetch(req(method, path, opts), e); const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { status: res.status, data }; }
const auth = t => ({ Authorization: 'Bearer ' + t });
async function main() {
  const e = makeEnv();
  let r = await call(e, 'POST', '/api/org/login', { body: { username: 'project', password: 'org-pass-1' } });
  const token = r.data.token;
  const P = (code, name, areas, extra) => call(e, 'POST', '/api/org/projects', { headers: auth(token), body: { code, name, config: Object.assign({ template: code + ' template', areas, areaPresets: areas.map(a => a.id), defaultArea: areas[0].id, gridLayouts: { [areas[0].id]: { swap: true, nums: [['1', 0]], lets: [['A', 0]] } }, gridAxes: { [areas[0].id]: { nums: ['1'], letters: ['A'] } } }, extra || {}) } });
  await P('PR-05', 'PR-05 管廊', [{ id: 'PR-05-M1', name: 'M1', totalTon: 49.696 }, { id: 'PR-05-M2', name: 'M2', totalTon: 68.744 }]);
  await P('PR-09', 'PR-09 管线', [{ id: 'PR-09-M4', name: 'M4', totalTon: 56.902 }]);
  await P('PR-12', 'PR-12 管廊', [{ id: 'PR-12-M2', name: 'M2', totalTon: 66.556 }]);

  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { teamCode: '111', teamName: '111队', projectCodes: ['PR-05', 'PR-09'] } });
  ok('create team with 2 projects', r.status === 200 && r.data.team.projectCode === 'PR-05' && JSON.stringify(r.data.team.projectCodes) === JSON.stringify(['PR-05', 'PR-09']), JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { teamCode: '606', teamName: '606队', projectCode: 'PR-12' } });
  ok('legacy single projectCode still works', r.status === 200 && JSON.stringify(r.data.team.projectCodes) === JSON.stringify(['PR-12']), JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { teamCode: '609', teamName: '609队', projectCodes: ['PR-05', 'NOPE'] } });
  ok('unknown project in list rejected 404', r.status === 404 && r.data.code === 'PROJECT_NOT_FOUND', JSON.stringify(r.data));

  r = await call(e, 'POST', '/api/team/check', { body: { teamCode: '111' } });
  const cfg = r.data.config || {};
  ok('team check returns merged multi-project config', r.status === 200 && cfg.projectKey === 'PR-05' && JSON.stringify(cfg.projectKeys) === JSON.stringify(['PR-05', 'PR-09']), JSON.stringify(cfg));
  ok('team check merges areas from all projects', JSON.stringify((cfg.areas || []).map(a => a.id)) === JSON.stringify(['PR-05-M1', 'PR-05-M2', 'PR-09-M4']), JSON.stringify(cfg.areas));
  ok('team check merges grid layouts from all projects', !!(cfg.gridLayouts && cfg.gridLayouts['PR-05-M1'] && cfg.gridLayouts['PR-09-M4']), JSON.stringify(Object.keys(cfg.gridLayouts || {})));
  ok('team check merges areaPresets', JSON.stringify(cfg.areaPresets) === JSON.stringify(['PR-05-M1', 'PR-05-M2', 'PR-09-M4']), JSON.stringify(cfg.areaPresets));
  ok('team check primary template + projectCodes', cfg.template === 'PR-05 template' && Array.isArray(r.data.projectCodes) && r.data.projectCodes.length === 2, JSON.stringify({ tpl: cfg.template, codes: r.data.projectCodes }));

  r = await call(e, 'GET', '/api/org/overview', { headers: auth(token) });
  const p05 = r.data.projects.find(p => p.code === 'PR-05'), p09 = r.data.projects.find(p => p.code === 'PR-09'), p12 = r.data.projects.find(p => p.code === 'PR-12');
  ok('overview lists team 111 under PR-05', p05.teams.some(t => t.teamCode === '111') && JSON.stringify(p05.teams.find(t => t.teamCode === '111').projectCodes) === JSON.stringify(['PR-05', 'PR-09']));
  ok('overview lists same team 111 under PR-09', p09.teams.some(t => t.teamCode === '111'));
  ok('overview team 606 only under PR-12', p12.teams.some(t => t.teamCode === '606') && !p09.teams.some(t => t.teamCode === '606'));

  r = await call(e, 'POST', '/api/org/teams', { headers: auth(token), body: { action: 'save', teamCode: '111', teamName: '111队', projectCodes: ['PR-05', 'PR-09', 'PR-12'] } });
  ok('update team to 3 projects', r.status === 200 && r.data.team.projectCodes.length === 3, JSON.stringify(r.data));
  r = await call(e, 'POST', '/api/team/check', { body: { teamCode: '111' } });
  ok('team check 3 projects areas', (r.data.config.areas || []).length === 4 && r.data.config.projectKeys.length === 3, JSON.stringify(r.data.config.projectKeys));
  r = await call(e, 'POST', '/api/org/projects', { headers: auth(token), body: { action: 'delete', code: 'PR-09' } });
  ok('project delete blocked when any team includes it', r.status === 409 && r.data.code === 'PROJECT_HAS_TEAMS', JSON.stringify(r.data));
  r = await call(e, 'GET', '/api/team/config', { headers: { 'X-Team-Code': encodeURIComponent('111') } });
  ok('team config GET returns projectCodes', r.status === 200 && Array.isArray(r.data.projectCodes) && r.data.projectCodes.length === 3, JSON.stringify(r.data));
  // legacy single-project team unaffected
  r = await call(e, 'POST', '/api/team/check', { body: { teamCode: '606' } });
  ok('single-project team config unchanged shape', r.status === 200 && r.data.config.projectKey === 'PR-12' && JSON.stringify(r.data.config.projectKeys) === JSON.stringify(['PR-12']) && r.data.config.areas.length === 1, JSON.stringify(r.data.config));
  console.log('v1.28 worker tests: passed=' + passed + ' failed=' + failed + (failed ? ' :: ' + failures.join(' | ') : ''));
  if (failed) process.exitCode = 1;
}
main().catch(e => { console.error('CRASH', e); process.exitCode = 1; });
