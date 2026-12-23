#!/usr/bin/env node
// Local and CI release checks. No deployment is performed.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
function check(condition, message) { if (!condition) throw new Error(message); }
function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(cmd + ' ' + args.join(' ') + ' failed');
}
try {
  const version = JSON.parse(read('version.json')).version;
  check(/^v\d+\.\d+\.\d+$/.test(version), 'Invalid version');
  check(JSON.parse(read('updates.json')).latest === version, 'updates.json version mismatch');
  check(read('sw.js').includes("const VERSION = '" + version + "'"), 'Service Worker version mismatch');
  check(read('js/app.js').includes("const APP_VERSION = '" + version + "'"), 'Worker UI version mismatch');
  check(read('js/admin-console.js').includes("const ADMIN_VERSION = '" + version + "'"), 'Admin UI version mismatch');
  const block = /const ASSETS = \[([\s\S]*?)\];/.exec(read('sw.js'));
  check(block, 'Missing offline asset list');
  const assets = [...block[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const cached = new Set(assets.map(a => a.replace(/^\.\//, '')));
  for (const a of assets) check(fs.existsSync(path.join(root, a)), 'Missing cached file ' + a);
  for (const html of ['index.html', 'admin.html']) {
    const sources = [...read(html).matchAll(/(?:src|href)="(\.\/(?:js\/|css\/|vendor\/)[^"]+)"/g)];
    for (const [, url] of sources) {
      const file = url.split('?')[0].replace(/^\.\//, '');
      check(cached.has(file), html + ' missing offline asset ' + file);
    }
  }
  for (const file of ['js/app.js', 'js/admin-console.js', 'js/report-tools.js', 'js/report-view.js',
    'js/org-area-audit.js', 'js/worker-report-ui.js', 'js/model-search.js', 'js/part-areas.js', 'worker/worker.js', 'worker/area-corrections.js'])
    run(process.execPath, ['--check', file]);
  run(process.platform === 'win32' ? 'python' : 'python3', ['tools/update_part_area_collisions.py', '--check']);
  run(process.execPath, ['--test', 'scripts/test-area-regression.cjs', 'scripts/test-v126.cjs', 'scripts/test-report-ui.cjs', 'scripts/test-model-search.cjs']);
  console.log('Release checks passed for ' + version);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
