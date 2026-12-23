const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

class Element {
  constructor() { this.value = ''; this.textContent = ''; this.options = []; this.open = false; this.events = {}; this.innerHTML = ''; }
  set innerHTML(value) {
    this._html = value;
    this.options = [...value.matchAll(/<option value="([^"]*)"/g)].map(m => ({ value: m[1] }));
    if (this.options.length && !this.options.some(o => o.value === this.value)) this.value = this.options[0].value;
  }
  get innerHTML() { return this._html; }
  addEventListener(name, fn) { this.events[name] = fn; }
  querySelectorAll() { return []; }
}
function context() {
  const elements = new Map();
  const document = { querySelector(selector) {
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  } };
  const ctx = vm.createContext({ document, URL, URLSearchParams, console,
    location: { href: 'http://localhost/admin.html' },
    fetch: async url => ({ ok: true, json: async () => String(url).includes('/bom.json') ?
      { rows: [{ mark: 'B-1', single: 200 }] } : { parts: [{ id: 'p', weight: 200 }] } }) });
  ctx.globalThis = ctx;
  for (const file of ['js/part-areas.js', 'js/report-tools.js', 'js/report-view.js', 'js/worker-report-ui.js', 'js/org-area-audit.js'])
    vm.runInContext(read(file), ctx, { filename: file });
  return { ctx, el: selector => document.querySelector(selector) };
}

test('review detail renders differences and model weight estimates', async () => {
  const { ctx } = context();
  const body = new Element(), details = new Element();
  details.open = true; details.querySelector = () => body;
  ctx.ReportView.bindDiff(details,
    { works: [{ areaId: 'PR-12-M2', codes: ['B-1'] }] },
    { works: [{ areaId: 'PR-12-M2', codes: ['B-1', 'B-1'] }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(body.innerHTML, /工程量/);
  assert.match(body.innerHTML, /0.200 t/);
});
test('local and cloud sync panels show draft and retry states', () => {
  const { ctx } = context(), panel = new Element();
  const records = [{ id: 'r', date: '2026-12-20', updatedAt: 2 }];
  ctx.WorkerReportUI.renderSync(panel, {
    configured: true, records, drafts: { '2026-12-21': { updatedAt: 3 } }, formal: [],
    stateFor: () => ({ pending: true, error: '连接失败', online: true })
  }, { retry() {}, reconcile() {} });
  assert.match(panel.innerHTML, /上传失败/);
  assert.match(panel.innerHTML, /重试同步/);
  assert.match(panel.innerHTML, /本地草稿/);
  ctx.WorkerReportUI.renderSync(panel, {
    configured: false, records, drafts: {}, formal: [], stateFor: () => ({ online: false })
  }, {});
  assert.match(panel.innerHTML, /仅保存在本机/);
});
test('project audit filters dates and teams after checking the full project ledger', async () => {
  const { ctx, el } = context();
  const project = { code: 'PR-12', name: '管廊', config: { areas: [{ id: 'PR-12-M1' }, { id: 'PR-12-M2' }] },
    teams: [{ teamCode: '606', teamName: '606队' }] };
  let queried;
  ctx.OrgAreaAudit.init({ projects: () => [project], unassigned: () => [], toast() {},
    formal: async q => {
      queried = q.toString();
      return { records: [{ teamCode: '606', teamName: '606队', projectCode: 'PR-12', recordId: 'r',
        date: '2026-12-20', version: 1, status: 'approved',
        payload: { parts: [{ id: '908488', mark: 'Lp-18', spec: 'PL12×75', areaId: 'PR-12-M1' }] } }] };
    } });
  el('#auditTeam').value = '606'; el('#auditFrom').value = '2026-12-19';
  await ctx.OrgAreaAudit.open();
  assert.doesNotMatch(queried, /teamCode|from=/);
  assert.match(el('#auditList').innerHTML, /归属异常/);
  assert.match(el('#auditList').innerHTML, /PR-12-M2/);
});
test('both application pages load shared review modules before their entry point', () => {
  for (const [page, entry] of [['index.html', './js/app.js'], ['admin.html', './js/admin-console.js']]) {
    const html = read(page), entryAt = html.indexOf(entry);
    for (const name of ['./js/part-areas.js', './js/report-tools.js', './js/report-view.js'])
      assert.ok(html.indexOf(name) >= 0 && html.indexOf(name) < entryAt, page + ' ' + name);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, page + ' duplicate IDs');
  }
});
