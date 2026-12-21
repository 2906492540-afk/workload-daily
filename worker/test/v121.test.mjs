// v1.21.0 worker tests: init-key lock + CORS header for init key
import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, extra) { if (cond) passed++; else { failed++; failures.push(name + ' :: ' + (extra || '')); } }
const BASE = 'https://workload-cloud.example.workers.dev';
function makeEnv(extra) { return Object.assign({ DB: new MockD1(), ALLOWED_ORIGINS: '*' }, extra || {}); }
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

async function main() {
  const locked = makeEnv({ TEAM_INIT_KEY: 'init-secret-606' });
  let r = await call(locked, 'POST', '/api/admin/init', { body: { teamCode: '606', adminPassword: 'secret6' } });
  ok('init without key -> 403 TEAM_INIT_LOCKED', r.status === 403 && r.data.code === 'TEAM_INIT_LOCKED', JSON.stringify(r.data));
  r = await call(locked, 'POST', '/api/admin/init', { headers: { 'X-Team-Init-Key': 'wrong' }, body: { teamCode: '606', adminPassword: 'secret6' } });
  ok('init wrong key -> 403', r.status === 403 && r.data.code === 'TEAM_INIT_LOCKED');
  r = await call(locked, 'POST', '/api/admin/init', { headers: { 'X-Team-Init-Key': encodeURIComponent('init-secret-606') }, body: { teamCode: '606', adminPassword: 'secret6' } });
  ok('init correct key -> 200', r.status === 200 && r.data.teamCode === '606', JSON.stringify(r.data));
  // URL-encoded header value works too (front-end encodes)
  r = await call(locked, 'POST', '/api/admin/init', { headers: { 'X-Team-Init-Key': encodeURIComponent('init-secret-606') }, body: { teamCode: '607', adminPassword: 'secret7' } });
  ok('init second team with key -> 200', r.status === 200 && r.data.teamCode === '607', JSON.stringify(r.data));

  const legacy = makeEnv();
  r = await call(legacy, 'POST', '/api/admin/init', { body: { teamCode: '606', adminPassword: 'secret6' } });
  ok('legacy env without TEAM_INIT_KEY still allows init', r.status === 200);

  // CORS preflight advertises X-Team-Init-Key and restricts to configured origin
  const corsEnv = makeEnv({ ALLOWED_ORIGINS: 'https://2906492540-afk.github.io' });
  const pre = await worker.fetch(new Request(BASE + '/api/admin/init', {
    method: 'OPTIONS',
    headers: { Origin: 'https://2906492540-afk.github.io', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type, x-team-init-key' }
  }), corsEnv);
  const allowOrigin = pre.headers.get('Access-Control-Allow-Origin');
  const allowHeaders = pre.headers.get('Access-Control-Allow-Headers') || '';
  ok('CORS allows origins.github.io', allowOrigin === 'https://2906492540-afk.github.io', String(allowOrigin));
  ok('CORS allow-headers includes X-Team-Init-Key', /X-Team-Init-Key/i.test(allowHeaders), allowHeaders);
  ok('CORS methods include POST', /POST/.test(pre.headers.get('Access-Control-Allow-Methods') || ''));

  console.log('worker v1.21 tests: passed=' + passed + ' failed=' + failed);
  if (failed) { console.log(failures.join('\n')); process.exit(1); }
}
main().catch(e => { console.error(e); process.exit(1); });
