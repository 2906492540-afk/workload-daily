const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const search = require('../js/model-search.js');
const label = kind => ({ beam: '钢梁', column: '钢柱' }[kind] || kind);
const parts = [
  { id: '101', mark: 'B-26', fullMark: 'WP-PR12-B-26', kind: 'beam', spec: 'HN400×200×8×13', axis: '10轴', elevation: 107, selectable: true },
  { id: '102', mark: 'B-260', kind: 'beam', spec: 'HN450×200×8×13', axis: '11轴', selectable: true },
  { id: '103', mark: 'B-26', kind: 'beam', spec: 'HN400×200×8×13', axis: '12轴', selectable: true },
  { id: '104', mark: 'P-1', kind: 'plate', selectable: false }
];
const index = search.createIndex(parts, label);
const ids = query => search.search(index, query).map(p => p.id);

test('number matching tolerates punctuation and ranks exact marks before prefixes', () => {
  assert.deepEqual(ids('Ｂ－２６'), ['101', '103', '102']);
  assert.deepEqual(ids('b26'), ['101', '103', '102']);
  assert.deepEqual(ids('B - 26'), ['101', '103', '102']);
});
test('specification, full marks, IDs and multiple fields can be searched', () => {
  assert.deepEqual(ids('HN400x200x8x13'), ['101', '103']);
  assert.deepEqual(ids('HN 400 12轴'), ['103']);
  assert.deepEqual(ids('钢梁 10轴'), ['101']);
  assert.deepEqual(ids('WP-PR12-B-26'), ['101']);
  assert.deepEqual(ids('102'), ['102']);
  assert.deepEqual(ids('P-1'), []);
  assert.deepEqual(ids(''), []);
});
test('same mark retains distinct model instances', () => {
  assert.deepEqual(ids('B-26').slice(0, 2), ['101', '103']);
});

class Element {
  constructor(id) {
    this.id = id; this.value = ''; this.hidden = false; this.attrs = {};
    this.events = {}; this.dataset = {}; this.children = []; this.innerHTML = '';
  }
  set innerHTML(value) {
    this.html = value;
    this.children = [...value.matchAll(/id="(modelSearchOption\d+)" data-search-part="([^"]+)"/g)]
      .map(m => { const el = new Element(m[1]); el.dataset.searchPart = m[2]; return el; });
  }
  get innerHTML() { return this.html; }
  setAttribute(key, value) { this.attrs[key] = value; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(type, fn) { this.events[type] = fn; }
  fire(type, extra = {}) {
    const event = { target: this, preventDefault() { this.prevented = true; }, ...extra };
    if (this.events[type]) this.events[type](event);
    return event;
  }
  querySelectorAll() { return this.children; }
  contains(el) { return el === this || this.children.includes(el); }
  focus() { this.fire('focus'); }
  blur() { this.blurred = true; }
  scrollIntoView() { this.scrolled = true; }
}
function ui(data = parts, viewport = null) {
  const names = ['Bar', 'Input', 'Results', 'List', 'Count', 'Clear', 'More', 'Filters'];
  const els = Object.fromEntries(names.map(n => [n, new Element('modelSearch' + n)]));
  const doc = new Element('document');
  if (viewport) {
    doc.defaultView = { visualViewport: viewport, addEventListener() {} };
    els.Results.getBoundingClientRect = () => ({ top: 100 });
    els.List.style = {};
    els.Filters.offsetHeight = 36;
    els.Count.offsetHeight = 20;
    els.More.offsetHeight = 36;
  }
  doc.getElementById = id => Object.values(els).find(el => el.id === id);
  els.Bar.children = Object.values(els);
  els.Filters.children = ['all', 'rest', 'today', 'green'].map(mode => {
    const el = new Element(mode); el.dataset.searchFilter = mode; return el;
  });
  const located = [];
  const controller = search.bind({
    document: doc, getIndex: () => search.createIndex(data, label), getRecent: () => data.slice(0, 2),
    getState: id => id === '101' ? 'today' : 'rest', labelForKind: label,
    onLocate: p => located.push(p.id)
  });
  return { els, doc, located, controller };
}
test('keyboard selection, escape and clear locate without adding a part', () => {
  const { els, located } = ui();
  els.Input.value = 'B26'; els.Input.fire('input');
  assert.equal(els.Results.hidden, false);
  assert.match(els.Count.textContent, /3/);
  assert.equal(els.Input.attrs['aria-activedescendant'], 'modelSearchOption0');
  els.Input.fire('keydown', { key: 'ArrowDown' });
  els.Input.fire('keydown', { key: 'Enter' });
  assert.deepEqual(located, ['103']);
  assert.equal(els.Results.hidden, true);
  els.Clear.fire('click');
  assert.equal(els.Input.value, '');
  assert.equal(els.Results.hidden, false);
  els.Input.fire('keydown', { key: 'Escape' });
  assert.equal(els.Results.hidden, true);
});
test('status filters, recent items and composition work', () => {
  const { els, located, controller } = ui();
  els.Input.fire('focus');
  assert.match(els.Count.textContent, /最近/);
  const btn = els.Filters.children[2];
  btn.closest = () => btn;
  els.Filters.fire('click', { target: btn });
  assert.equal(btn.attrs['aria-pressed'], 'true');
  assert.equal(els.List.children.length, 1);
  els.Input.fire('compositionstart');
  els.Input.value = '钢梁'; els.Input.fire('input');
  els.Input.fire('keydown', { key: 'Enter', isComposing: true });
  assert.deepEqual(located, []);
  els.Input.fire('compositionend');
  assert.equal(els.List.children.length, 1);
  controller.reset();
  assert.equal(els.Input.value, '');
  assert.equal(els.Results.hidden, true);
});
test('tapping a result locates the matching instance and outside taps dismiss results', () => {
  const { els, doc, located } = ui();
  els.Input.value = 'B26'; els.Input.fire('input');
  const row = els.List.children[1];
  row.closest = () => row;
  els.List.fire('click', { target: row });
  assert.deepEqual(located, ['103']);
  assert.equal(els.Results.hidden, true);
  els.Input.fire('click');
  doc.fire('pointerdown', { target: new Element('canvas') });
  assert.equal(els.Results.hidden, true);
});
test('large result sets show a count and load more', () => {
  const many = Array.from({ length: 67 }, (_, i) => ({ id: String(i + 200), mark: 'B-' + i, kind: 'beam', selectable: true }));
  const { els } = ui(many);
  els.Input.value = 'B'; els.Input.fire('input');
  assert.match(els.Count.textContent, /67/);
  assert.equal(els.List.children.length, 30);
  els.More.fire('click');
  assert.equal(els.List.children.length, 60);
  els.More.fire('click');
  assert.equal(els.List.children.length, 67);
  assert.equal(els.More.hidden, true);
});
test('result height follows the visible viewport when the mobile keyboard opens', () => {
  const viewport = { offsetTop: 0, height: 600, addEventListener(type, fn) { this[type] = fn; } };
  const { els } = ui(parts, viewport);
  els.Input.fire('focus');
  assert.equal(els.List.style.maxHeight, '340px');
  viewport.height = 280;
  viewport.resize();
  assert.equal(els.List.style.maxHeight, '92px');
});
test('search is available in the page and cached for offline use', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.equal((html.match(/id="modelSearchInput"/g) || []).length, 1);
  assert.ok(html.indexOf('./js/model-search.js') < html.indexOf('./js/app.js'));
  assert.match(sw, /\.\/js\/model-search\.js/);
});
