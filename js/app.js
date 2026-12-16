import { parseDrawingPdf } from './pdf-parse.js';

const STORE_KEY = 'workload-db-v1';
const DB_VERSION = 2;
const OLD_DEFAULT_TEMPLATE = `【{team}队施工日报】{date}
一、人工：{labor}
二、机具：{machinery}
三、工程量：{work}
四、累计：{cumulative}`;
const V11_DEFAULT_TEMPLATE = `每日施工日报
日期：{date}  队伍（{team}）：
一、人工
{labor}
二、机具
{machinery}
三、工程量
{work}
四、明日计划
{plan}`;
const DEFAULT_TEMPLATE = `每日施工日报
日期：{date}　队伍（{team}）：

一、人工
{labor}

二、机具
{machinery}

三、工程量
{work}

四、明日计划
{plan}`;
const TYPE_ORDER = ['C', 'B', 'H', 'Hb', 'LP', 'Lp', 'V', 'Vb'];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ================= 基础工具 ================= */

function pad2(n) { return String(n).padStart(2, '0'); }

function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function fmtDateDot(iso) {
  const p = String(iso || '').split('-');
  if (p.length !== 3) return iso || '';
  return `${p[0]}.${p[1]}.${p[2]}`;
}

function fmtNum(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return String(v);
}

function fmtWeight(n) { return (Number(n) || 0).toFixed(2); }

function pctText(a, b) {
  if (!b) return '0.0';
  return ((a / b) * 100).toFixed(1);
}

function pctNum(a, b) {
  if (!b) return 0;
  return Math.min(100, Math.max(0, (a / b) * 100));
}

function num(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function uid(prefix = 'id') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2400);
}

function showLoading(on) {
  $('#appLoading').hidden = !on;
}

/* ================= 数据存取 ================= */

function emptyDb() {
  return {
    version: DB_VERSION,
    settings: { team: '606', template: DEFAULT_TEMPLATE },
    areas: [],
    records: [],
    drafts: {}
  };
}

function migrateDb(d) {
  const base = emptyDb();
  const srcVersion = Number(d.version) || 1;
  const settings = Object.assign({}, base.settings, d.settings || {});
  const tpl = String(settings.template || '').trim();
  if (!tpl || tpl === OLD_DEFAULT_TEMPLATE.trim() || tpl === V11_DEFAULT_TEMPLATE.trim()) {
    settings.template = DEFAULT_TEMPLATE;
  }

  const areas = Array.isArray(d.areas) ? d.areas : [];
  const areaMap = new Map(areas.map(a => [a.id, a]));
  const validCodesByArea = new Map(areas.map(a => [a.id, new Set((a.items || []).map(it => it.code))]));

  const migrateWork = w => {
    const area = areaMap.get(String(w.areaId || ''));
    const raw = Array.isArray(w.codes) ? w.codes.filter(c => typeof c === 'string') : [];
    let codes;
    if (srcVersion < 2) {
      // v1 里“选中编号”代表该 BOM 项全部完成；v2 改为按件计数，迁移时展开为对应件数。
      codes = [];
      const valid = validCodesByArea.get(w.areaId) || null;
      for (const code of new Set(raw)) {
        if (valid && !valid.has(code)) continue;
        const it = area ? (area.items || []).find(x => x.code === code) : null;
        const qty = it ? Math.max(1, Math.round(Number(it.qty) || 1)) : 1;
        for (let k = 0; k < qty; k++) codes.push(code);
      }
    } else {
      const valid = validCodesByArea.get(w.areaId) || null;
      codes = valid ? raw.filter(c => valid.has(c)) : raw;
    }
    return { areaId: String(w.areaId || ''), desc: String(w.desc || ''), codes };
  };

  const migrateRecord = rec => ({
    ...rec,
    plan: typeof rec.plan === 'string' ? rec.plan : '',
    works: (Array.isArray(rec.works) ? rec.works : []).map(migrateWork)
  });

  const records = (Array.isArray(d.records) ? d.records : []).map(migrateRecord);
  const drafts = {};
  const srcDrafts = (d.drafts && typeof d.drafts === 'object') ? d.drafts : {};
  for (const date of Object.keys(srcDrafts)) {
    drafts[date] = migrateRecord(srcDrafts[date]);
  }
  return { version: DB_VERSION, settings, areas, records, drafts };
}

function loadDb() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyDb();
    return migrateDb(JSON.parse(raw));
  } catch (e) {
    return emptyDb();
  }
}

function saveDb() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(db));
  } catch (e) {
    toast('保存失败：手机存储空间可能不足');
  }
}

let db = loadDb();
let state = {
  view: 'today',
  form: null,
  editingId: null,
  baseInstalled: new Map(),
  pending: null,
  lastOutput: '',
  dirty: false
};
let draftTimer = null;

/* ================= 编号 / 区域 工具 ================= */

function codeType(code) {
  const i = code.lastIndexOf('-');
  return i > 0 ? code.slice(0, i) : code;
}

function codeNum(code) {
  const i = code.lastIndexOf('-');
  return parseInt(code.slice(i + 1), 10) || 0;
}

function typeRank(t) {
  const idx = TYPE_ORDER.findIndex(x => x.toLowerCase() === String(t).toLowerCase());
  return idx === -1 ? 99 : idx;
}

function compareCodes(a, b) {
  const ta = codeType(a);
  const tb = codeType(b);
  const ra = typeRank(ta);
  const rb = typeRank(tb);
  if (ra !== rb) return ra - rb;
  const c = ta.localeCompare(tb, 'en', { sensitivity: 'base' });
  if (c) return c;
  return codeNum(a) - codeNum(b);
}

function codeCounts(codes) {
  const m = new Map();
  for (const c of codes || []) {
    if (typeof c !== 'string') continue;
    m.set(c, (m.get(c) || 0) + 1);
  }
  return m;
}

function formatCodeGroups(codes) {
  const sorted = [...new Set(codes)].sort(compareCodes);
  const groups = [];
  let cur = null;
  for (const code of sorted) {
    const codeParts = code.split('-');
    const last = codeParts.pop();
    const prefix = codeParts.join('-');
    if (!cur || cur.prefix.toLowerCase() !== prefix.toLowerCase()) {
      cur = { prefix, nums: [] };
      groups.push(cur);
    }
    cur.nums.push(last);
  }
  return groups.map(g => g.nums.length ? `${g.prefix}-${g.nums.join('/')}` : g.prefix).join('；');
}

function areaById(id) {
  return db.areas.find(a => a.id === id);
}

function shortAreaName(name) {
  return String(name || '').replace(/^PR-\d+-/i, '');
}

function areaTotals(area) {
  let qty = 0;
  let weight = 0;
  for (const it of area.items || []) {
    qty += Number(it.qty) || 0;
    weight += Number(it.total) || 0;
  }
  return { codes: (area.items || []).length, qty, weight: round2(weight) };
}

function inferAreaFromFull(full) {
  const parts = String(full || '').split('-');
  if (parts.length >= 5 && /^WP$/i.test(parts[0])) {
    return parts.slice(2, -2).join('-').replace(/^PR(\d+)/i, 'PR-$1');
  }
  return '';
}

/* ================= 累计进度 ================= */

function computeInstalledMap(excludeRecordId) {
  const map = new Map(); // areaId -> Map(code -> { count, date })
  const recs = [...db.records].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
  for (const rec of recs) {
    if (rec.id === excludeRecordId) continue;
    for (const w of rec.works || []) {
      const area = areaById(w.areaId);
      if (!area) continue;
      let areaMap = map.get(area.id);
      if (!areaMap) {
        areaMap = new Map();
        map.set(area.id, areaMap);
      }
      const valid = new Set((area.items || []).map(it => it.code));
      for (const [code, n] of codeCounts(w.codes)) {
        if (!valid.has(code)) continue;
        const cur = areaMap.get(code) || { count: 0, date: rec.date };
        cur.count += n;
        if (!cur.date) cur.date = rec.date;
        areaMap.set(code, cur);
      }
    }
  }
  return map;
}

function progressForArea(area, baseMap, extraCodes = []) {
  const base = baseMap ? baseMap.get(area.id) : null;
  const extra = extraCodes instanceof Map ? extraCodes : codeCounts(extraCodes);
  const installed = new Map(); // code -> 完成件数（不超过 BOM 数量）
  let doneQty = 0;
  let doneWeight = 0;
  let totalQty = 0;
  let totalWeight = 0;
  let doneCodes = 0;
  for (const it of area.items || []) {
    const qty = Number(it.qty) || 0;
    const wt = Number(it.total) || 0;
    const baseCount = base && base.get(it.code) ? Number(base.get(it.code).count) || 0 : 0;
    const done = Math.min(qty, baseCount + (extra.get(it.code) || 0));
    installed.set(it.code, done);
    totalQty += qty;
    totalWeight += wt;
    doneQty += done;
    if (qty > 0 && done >= qty) {
      doneCodes += 1;
      doneWeight += wt;
    } else if (qty > 0) {
      doneWeight += wt * (done / qty);
    }
  }
  return {
    installed,
    doneCodes,
    totalCodes: (area.items || []).length,
    doneQty,
    totalQty,
    doneWeight: round2(doneWeight),
    totalWeight
  };
}

/* ================= 人工 / 机具 / 文本生成 ================= */

function blankLabor() {
  return {
    main: { cn: 0, pk: 0, ag: 0, otPeople: 0, otHours: 0 },
    rig: { cn: 0, pk: 0, ag: 0, otPeople: 0, otHours: 0 }
  };
}

function normalizeLabor(l) {
  const b = blankLabor();
  for (const g of ['main', 'rig']) {
    for (const k of ['cn', 'pk', 'ag', 'otPeople', 'otHours']) {
      b[g][k] = num(l && l[g] ? l[g][k] : 0);
    }
  }
  return b;
}

function laborGroupPeople(g) {
  return num(g.cn) + num(g.pk) + num(g.ag);
}

function laborGroupOvertimePeople(g) {
  return Math.min(num(g.otPeople), laborGroupPeople(g));
}

function laborTotals(l) {
  const L = normalizeLabor(l);
  const cn = L.main.cn + L.rig.cn;
  const pk = L.main.pk + L.rig.pk;
  const ag = L.main.ag + L.rig.ag;
  const ot = laborGroupOvertimePeople(L.main) * L.main.otHours +
    laborGroupOvertimePeople(L.rig) * L.rig.otHours;
  const people = cn + pk + ag;
  return { cn, pk, ag, people, ot, workHours: people * 8 + ot };
}

function laborGroupLine(label, g) {
  const people = laborGroupPeople(g);
  if (people <= 0) return '';
  const parts = [];
  if (num(g.cn) > 0) parts.push(`中方${fmtNum(g.cn)}人`);
  if (num(g.pk) > 0) parts.push(`巴工${fmtNum(g.pk)}人`);
  if (num(g.ag) > 0) parts.push(`阿工${fmtNum(g.ag)}人`);
  let s = `${label}${parts.join('、')}`;
  const otPeople = laborGroupOvertimePeople(g);
  const otHours = num(g.otHours);
  if (otPeople > 0 && otHours > 0) {
    s += otPeople >= people
      ? `（全员加班${fmtNum(otHours)}小时）`
      : `（加班${fmtNum(otPeople)}人×${fmtNum(otHours)}小时）`;
  }
  return s;
}

function laborText(l) {
  const L = normalizeLabor(l);
  const lines = [];
  const mainLine = laborGroupLine('主体：', L.main);
  if (mainLine) lines.push(mainLine);
  const rigLine = laborGroupLine('起重：', L.rig);
  if (rigLine) lines.push(rigLine);
  return lines.length ? lines.join('\n') : '无。';
}

function machineryText(list) {
  const parts = (list || [])
    .filter(m => m && String(m.name || '').trim() && num(m.qty) > 0)
    .map(m => `${String(m.name).trim()}${fmtNum(m.qty)}${m.unit || '辆'}`);
  return parts.length ? parts.join('，') : '无。';
}

function recordToForm(rec) {
  const base = {
    date: rec.date,
    team: rec.team || db.settings.team,
    plan: rec.plan || '',
    labor: normalizeLabor(rec.labor),
    machines: (rec.machines || []).map(m => ({
      name: m && m.name ? String(m.name) : '',
      qty: Number(m && m.qty) || 0,
      unit: (m && m.unit) || '辆'
    })),
    works: (rec.works || []).map(w => {
      const area = areaById(w.areaId);
      const codes = area ? selectedEntries(area, w.codes || []).flatMap(e => Array(e.count).fill(e.it.code)) : [];
      return { areaId: w.areaId || '', desc: w.desc || '', codes };
    })
  };
  return base;
}

function cloneForm(f) {
  return {
    date: f.date,
    team: f.team,
    plan: f.plan || '',
    labor: {
      main: { ...f.labor.main },
      rig: { ...f.labor.rig }
    },
    machines: f.machines.map(m => ({ ...m })),
    works: f.works.map(w => ({ areaId: w.areaId, desc: w.desc, codes: [...w.codes] }))
  };
}

function defaultAreaId() {
  const recs = [...db.records].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  for (const r of recs) {
    for (const w of r.works || []) {
      if (areaById(w.areaId)) return w.areaId;
    }
  }
  return db.areas[0] ? db.areas[0].id : null;
}

function newForm(date) {
  const areaId = defaultAreaId();
  return {
    date,
    team: db.settings.team || '',
    plan: '',
    labor: blankLabor(),
    machines: [],
    works: areaId ? [{ areaId, desc: '', codes: [] }] : []
  };
}

function selectedEntries(area, codes) {
  const counts = codeCounts(codes);
  const entries = [];
  for (const it of area.items || []) {
    const qty = Math.max(0, Math.round(Number(it.qty) || 0));
    const count = Math.min(qty, counts.get(it.code) || 0);
    if (count > 0) entries.push({ it, count });
  }
  return entries;
}

function remainingForCode(area, code, baseMap) {
  const it = (area.items || []).find(x => x.code === code);
  if (!it) return 0;
  const qty = Math.max(0, Math.round(Number(it.qty) || 0));
  const areaMap = baseMap ? baseMap.get(area.id) : null;
  const rec = areaMap ? areaMap.get(code) : null;
  const prior = rec ? Number(rec.count) || 0 : 0;
  return Math.max(0, qty - prior);
}

function entryQty(entries) {
  return entries.reduce((s, e) => s + e.count, 0);
}

function entryWeight(entries) {
  let wt = 0;
  for (const { it, count } of entries) {
    const qty = Number(it.qty) || 0;
    const total = Number(it.total) || 0;
    wt += qty > 0 ? total * Math.min(1, count / qty) : 0;
  }
  return round2(wt);
}

function codeNumberText(code) {
  const i = code.lastIndexOf('-');
  return i >= 0 ? code.slice(i + 1) : code;
}

function reportGroupLines(area, entries) {
  const groups = new Map();
  for (const e of entries) {
    const t = codeType(e.it.code);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(e);
  }
  const types = [...groups.keys()].sort((a, b) => typeRank(a) - typeRank(b) || a.localeCompare(b));
  return types.map(t => {
    const list = groups.get(t).sort((a, b) => codeNum(a.it.code) - codeNum(b.it.code));
    let base = '';
    for (const { it } of list) {
      const full = String(it.full || '').trim();
      const code = String(it.code || '');
      if (full && full.length > code.length && full.toLowerCase().endsWith(code.toLowerCase())) {
        base = full.slice(0, full.length - code.length) + t + '-';
        break;
      }
    }
    const prefix = base || `${t}-`;
    const nums = list.map(({ it, count }) => `${codeNumberText(it.code)}${count > 1 ? 'x' + fmtNum(count) : ''}`).join('/');
    return `${prefix}${nums}`;
  });
}

function buildReportText(rec) {
  const base = computeInstalledMap(rec.id);
  const team = String(rec.team || db.settings.team || '').trim();
  const labor = laborText(rec.labor);
  const machinery = machineryText(rec.machines);
  const workBlocks = [];
  const areaExtras = new Map();
  let workNo = 0;

  for (const w of rec.works || []) {
    const area = areaById(w.areaId);
    if (!area) continue;
    const entries = selectedEntries(area, w.codes || []);
    const desc = String(w.desc || '').trim();
    if (!entries.length && !desc) continue;
    workNo += 1;
    const blockLines = [`${workNo}. ${area.name}`];
    if (entries.length) {
      const prev = areaExtras.get(area.id) || new Map();
      for (const { it, count } of entries) {
        prev.set(it.code, (prev.get(it.code) || 0) + count);
      }
      areaExtras.set(area.id, prev);
      blockLines.push(...reportGroupLines(area, entries).map(line => `   ${line}`));
    }
    if (desc) blockLines.push(`   说明：${desc}`);
    workBlocks.push(blockLines.join('\n'));
  }

  const work = workBlocks.length ? workBlocks.join('\n\n') : '无。';

  const cumParts = [];
  for (const [areaId, codeMap] of areaExtras) {
    const area = areaById(areaId);
    if (!area) continue;
    const p = progressForArea(area, base, codeMap);
    cumParts.push(
      `${shortAreaName(area.name)} 累计完成 ${p.doneCodes}/${p.totalCodes} 个编号（${pctText(p.doneCodes, p.totalCodes)}%）、` +
      `${fmtNum(p.doneQty)}/${fmtNum(p.totalQty)} 件（${pctText(p.doneQty, p.totalQty)}%）、` +
      `${fmtWeight(p.doneWeight)}/${fmtWeight(p.totalWeight)}t（${pctText(p.doneWeight, p.totalWeight)}%）`
    );
  }
  const cumulative = cumParts.length ? cumParts.join('；') + '。' : '无。';

  const template = db.settings.template || DEFAULT_TEMPLATE;
  const map = {
    team,
    date: fmtDateDot(rec.date),
    labor,
    machinery,
    work,
    plan: String(rec.plan || '').trim() || '暂无。',
    cumulative
  };
  return template.replace(/\{(team|date|labor|machinery|work|plan|cumulative)\}/g, (_, k) => map[k] ?? '');
}

/* ================= 今日表单 ================= */

function showOutput(text) {
  state.lastOutput = text;
  const wrap = $('#reportOutputWrap');
  wrap.hidden = false;
  $('#reportOutput').value = text;
  fitReportEditor();
  requestAnimationFrame(fitReportEditor);
}

function hideOutput() {
  state.lastOutput = '';
  $('#reportOutputWrap').hidden = true;
  $('#reportOutput').value = '';
  $('#reportOutput').style.height = '';
}

function fitReportEditor() {
  const wrap = $('#reportOutputWrap');
  const ta = $('#reportOutput');
  if (!wrap || !ta || wrap.hidden) return;
  ta.style.height = 'auto';
  const maxH = Math.round((window.innerHeight || 800) * 0.72);
  const h = Math.min(Math.max(220, ta.scrollHeight + 6), maxH);
  ta.style.height = `${h}px`;
}

function savingDraftNow() {
  if (!state.form) return;
  if (!state.dirty) return;
  const f = cloneForm(state.form);
  f.updatedAt = Date.now();
  db.drafts[f.date] = f;
  saveDb();
}

function scheduleDraft() {
  state.dirty = true;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(savingDraftNow, 350);
}

function loadToday(date) {
  clearTimeout(draftTimer);
  const rec = db.records.find(r => r.date === date);
  const draft = db.drafts[date];
  let useDraft = false;
  if (draft && (!rec || (Number(draft.updatedAt) || 0) > (Number(rec.updatedAt) || 0))) {
    useDraft = true;
  }

  if (useDraft) {
    const merged = {
      ...draft,
      team: draft.team || (rec ? rec.team : db.settings.team)
    };
    state.form = recordToForm(merged);
  } else if (rec) {
    state.form = recordToForm(rec);
  } else {
    state.form = newForm(date);
  }

  state.editingId = rec ? rec.id : null;
  state.baseInstalled = computeInstalledMap(state.editingId);
  refreshTodayUI();
  state.dirty = false;

  if (rec && !useDraft) {
    showOutput(buildReportText(rec));
  } else {
    hideOutput();
  }
}

function updateHeaderTitle() {
  const team = (state.form && state.form.team) || db.settings.team || '';
  const title = team ? `${team}队施工日报` : '施工日报';
  $('#appTitle').textContent = title;
  document.title = title;
}

function refreshTodayUI() {
  if (!state.form) return;
  const f = state.form;

  $('#reportDate').value = f.date;
  $('#teamInput').value = f.team || '';
  const planInput = $('#planInput');
  if (planInput) planInput.value = f.plan || '';

  $$('[data-labor]').forEach(inp => {
    const [g, k] = inp.dataset.labor.split('.');
    const v = f.labor && f.labor[g] ? f.labor[g][k] : 0;
    inp.value = v ? v : '';
  });

  updateLaborSummary();
  renderMachineList();
  renderWorkList();
  updateHeaderTitle();
}

function updateLaborSummary() {
  const el = $('#laborSummary');
  if (!el || !state.form) return;
  const t = laborTotals(state.form.labor);
  el.innerHTML =
    `<span>合计 <b>${fmtNum(t.people)}</b> 人</span>` +
    `<span>中方 ${fmtNum(t.cn)} · 巴工 ${fmtNum(t.pk)} · 阿工 ${fmtNum(t.ag)}</span>` +
    `<span>加班 <b>${fmtNum(t.ot)}</b> 人·时</span>` +
    `<span>按 8h/人 折合约 ${fmtNum(t.workHours)} 工时</span>`;
}

function renderMachineList() {
  const wrap = $('#machineList');
  if (!wrap || !state.form) return;
  if (!state.form.machines.length) {
    wrap.innerHTML = '<div class="empty-tip">暂无，点下方快捷按钮添加</div>';
    return;
  }
  wrap.innerHTML = state.form.machines.map((m, i) => `
    <div class="machine-row" data-idx="${i}">
      <input type="text" list="machineOptions" value="${esc(m.name)}" placeholder="机具名称" data-mfield="name">
      <input type="number" inputmode="numeric" min="0" step="1" value="${m.qty ? esc(m.qty) : ''}" placeholder="数量" data-mfield="qty">
      <select data-mfield="unit">${['辆', '台', '套', '个', '件'].map(u => `<option ${m.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
      <button type="button" class="icon-btn" data-mdel="${i}" aria-label="删除机具">×</button>
    </div>
  `).join('');
}

function addMachine(name = '', qty = 0) {
  if (!state.form) return;
  if (name) {
    const found = state.form.machines.find(m => String(m.name || '').trim() === name);
    if (found) {
      found.qty = num(found.qty) + (qty || 1);
      renderMachineList();
      scheduleDraft();
      return;
    }
  }
  state.form.machines.push({ name, qty, unit: '辆' });
  renderMachineList();
  scheduleDraft();
}

/* ---------- 工作区域块 ---------- */

function chipsHTML(w, i, area) {
  if (!area) return '<div class="block-hint">请选择区域</div>';
  if (!area.items || !area.items.length) return '<div class="block-hint">该区域清单为空</div>';
  const selectedCounts = codeCounts(w.codes);
  const instMap = state.baseInstalled ? state.baseInstalled.get(area.id) : null;
  const groups = new Map();
  for (const it of area.items) {
    const t = codeType(it.code);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(it);
  }
  const types = [...groups.keys()].sort((a, b) => typeRank(a) - typeRank(b) || a.localeCompare(b));
  return types.map(t => {
    const list = groups.get(t).sort((a, b) => codeNum(a.code) - codeNum(b.code));
    return `<div class="chip-group">
      <div class="chip-type">${esc(t)} <span>· ${list.length}</span></div>
      <div class="chip-row">
        ${list.map(it => {
          const sel = selectedCounts.get(it.code) || 0;
          const prior = instMap && instMap.get(it.code) ? Number(instMap.get(it.code).count) || 0 : 0;
          const qty = Math.max(0, Math.round(Number(it.qty) || 0));
          const remain = Math.max(0, qty - prior);
          const on = sel > 0;
          const cls = ['chip'];
          if (on) cls.push('on');
          if (prior > 0 || remain <= 0) cls.push('installed');
          if (remain <= 0) cls.push('done');
          if (on && sel >= remain) cls.push('full');
          const title = `${it.code}｜${it.spec || ''}｜图量${qty}件｜${fmtWeight(it.total)}kg` +
            (prior > 0 ? `｜此前已完成${prior}件` : '') +
            (remain <= 0 ? '｜已全部完成' : `｜剩余可填${remain}件`);
          const badge = on ? `<span class="chip-cnt">×${fmtNum(sel)}</span>` : '';
          const minus = on
            ? `<button type="button" class="chip-minus" data-minus="${esc(it.code)}" data-idx="${i}" aria-label="减少 ${esc(it.code)}">−</button>`
            : '';
          return `<span class="chip-wrap">
            <button type="button" class="${cls.join(' ')}" data-code="${esc(it.code)}" data-idx="${i}" data-spec="${esc(String(it.spec || '').toLowerCase())}" title="${esc(title)}">${esc(it.code)}${badge}</button>${minus}
          </span>`;
        }).join('')}
      </div>
    </div>`;
  }).join('');
}

function workBlockHTML(w, i) {
  const area = areaById(w.areaId);
  const options = [`<option value="">（请选择区域）</option>`]
    .concat(db.areas.map(a => `<option value="${esc(a.id)}" ${a.id === w.areaId ? 'selected' : ''}>${esc(a.name)}</option>`))
    .join('');
  return `<div class="work-block" data-idx="${i}">
    <div class="work-head">
      <select class="w-area" aria-label="区域">${options}</select>
      <button type="button" class="btn mini" data-wclear="${i}" ${w.codes.length ? '' : 'disabled'}>清空</button>
      <button type="button" class="icon-btn" data-wdel="${i}" aria-label="删除区域块">×</button>
    </div>
    <div class="work-desc-row">
      <input type="text" class="w-desc" value="${esc(w.desc)}" placeholder="${area ? '本区域状态说明（选填，如：已安装完）' : '请先选择区域'}">
    </div>
    <details class="code-picker">
      <summary>
        <span>选择 / 输入编号 <span class="selected-badge" data-count>已选 ${w.codes.length} 件</span></span>
      </summary>
      <input type="text" class="w-search" placeholder="搜索编号或规格，如 B-3 / HN400">
      <div class="bulk-row">
        <textarea class="w-bulk" rows="1" placeholder="批量输入：C-14/15x2；B-3x3/4；或粘贴 WP-...-C-8/13"></textarea>
        <button type="button" class="btn" data-bulk="${i}">解析</button>
      </div>
      <div class="chips" data-chips="${i}">${chipsHTML(w, i, area)}</div>
      <div class="block-hint">点编号 = 加 1 件，连点同一编号可累计多件；点「−」减少。可填上限 = 图纸数量 − 此前已完成；橙色圆点 = 此前已做过。</div>
    </details>
    <div class="work-summary" data-wsummary="${i}"></div>
  </div>`;
}

function renderWorkList() {
  const wrap = $('#workList');
  if (!wrap || !state.form) return;
  if (!db.areas.length) {
    wrap.innerHTML = `<div class="empty-tip">还没有图纸清单，请先导入图纸 PDF。<br>
      <button type="button" class="btn small" data-goto="data" style="margin-top:8px">去导入图纸 PDF</button></div>`;
    return;
  }
  if (!state.form.works.length) {
    wrap.innerHTML = '<div class="empty-tip">今日暂无完成工程量。点右上角「＋ 区域」添加。</div>';
    return;
  }
  wrap.innerHTML = state.form.works.map((w, i) => workBlockHTML(w, i)).join('');
  state.form.works.forEach((_, i) => updateWorkMeta(i));
}

function updateWorkMeta(i) {
  const w = state.form.works[i];
  if (!w) return;
  const blockEl = document.querySelector(`#workList .work-block[data-idx="${i}"]`);
  if (!blockEl) return;
  const area = areaById(w.areaId);
  const countEl = blockEl.querySelector('[data-count]');
  if (countEl) countEl.textContent = `已选 ${w.codes.length} 件`;
  const clearBtn = blockEl.querySelector('[data-wclear]');
  if (clearBtn) clearBtn.disabled = !w.codes.length;
  const sumEl = blockEl.querySelector(`[data-wsummary="${i}"]`);
  if (!sumEl) return;
  if (!area) {
    sumEl.textContent = '请选择区域';
    return;
  }
  const entries = selectedEntries(area, w.codes);
  const qty = entryQty(entries);
  const wt = entryWeight(entries);
  let html = `已选 <b>${fmtNum(qty)}</b> 件（<b>${entries.length}</b> 个编号），折合 <b>${fmtWeight(wt)} t</b>`;
  const instMap = state.baseInstalled ? state.baseInstalled.get(area.id) : null;
  if (instMap) {
    let over = 0;
    let doneBefore = 0;
    for (const { it, count } of entries) {
      const rec = instMap.get(it.code);
      const prior = rec ? Number(rec.count) || 0 : 0;
      if (prior > 0) doneBefore += 1;
      if (prior + count > (Number(it.qty) || 0)) over += 1;
    }
    if (doneBefore) html += ` <span class="warn">· 其中 ${doneBefore} 个编号此前已做过</span>`;
    if (over) html += ` <span class="warn">· ${over} 个编号超出图纸数量，将按图纸数量封顶</span>`;
  }
  sumEl.innerHTML = html;
}

function clearLaborSection() {
  if (!state.form) return;
  state.form.labor = blankLabor();
  $$('[data-labor]').forEach(inp => { inp.value = ''; });
  updateLaborSummary();
  scheduleDraft();
  toast('已清空人工');
}

function clearMachineSection() {
  if (!state.form) return;
  if (!state.form.machines.length) { toast('机具已是空的'); return; }
  state.form.machines = [];
  renderMachineList();
  scheduleDraft();
  toast('已清空机具');
}

function clearAllWorkCodes() {
  if (!state.form) return;
  let count = 0;
  for (const w of state.form.works) {
    count += w.codes.length;
    w.codes = [];
  }
  if (!count) { toast('当前没有选中的工程量'); return; }
  renderWorkList();
  scheduleDraft();
  toast('已清空全部已选工程量');
}

function renderChipsFor(i) {
  const w = state.form.works[i];
  if (!w) return;
  const blockEl = document.querySelector(`#workList .work-block[data-idx="${i}"]`);
  if (!blockEl) return;
  const chips = blockEl.querySelector(`[data-chips="${i}"]`);
  if (chips) chips.innerHTML = chipsHTML(w, i, areaById(w.areaId));
  updateWorkMeta(i);
  applyChipFilter(i);
}

function applyChipFilter(i) {
  const blockEl = document.querySelector(`#workList .work-block[data-idx="${i}"]`);
  if (!blockEl) return;
  const q = String(blockEl.querySelector('.w-search') ? blockEl.querySelector('.w-search').value : '').trim().toLowerCase();
  blockEl.querySelectorAll('.chip').forEach(ch => {
    const hay = `${ch.dataset.code || ''} ${ch.dataset.spec || ''}`.toLowerCase();
    ch.style.display = !q || hay.includes(q) ? '' : 'none';
    const wrap = ch.closest('.chip-wrap');
    if (wrap) wrap.style.display = ch.style.display;
  });
  blockEl.querySelectorAll('.chip-group').forEach(group => {
    const any = Array.from(group.querySelectorAll('.chip')).some(ch => ch.style.display !== 'none');
    group.style.display = any ? '' : 'none';
  });
}

function parseBulkCodes(text, area) {
  const wanted = new Map();
  const unknown = [];
  const map = new Map((area.items || []).map(it => [it.code.toLowerCase(), it.code]));
  const tokens = String(text || '').split(/[，,;；、\s]+/).filter(Boolean);
  let prefix = null;

  const tryAdd = (candidate, mult, raw) => {
    const hit = map.get(candidate.toLowerCase());
    if (hit) {
      wanted.set(hit, (wanted.get(hit) || 0) + mult);
    } else {
      unknown.push(raw || candidate);
    }
  };

  for (const tok of tokens) {
    const parts = tok.split('/');
    for (let pi = 0; pi < parts.length; pi++) {
      let part = parts[pi].trim();
      if (!part) continue;
      let mult = 1;
      const mm = part.match(/^(.+?)\s*[xX×*]\s*(\d+)$/);
      if (mm) {
        part = mm[1].trim();
        mult = Math.max(1, parseInt(mm[2], 10) || 1);
      }
      const m = part.match(/^([A-Za-z]+)-?(\d+)$/);
      if (m) {
        prefix = m[1];
        tryAdd(`${prefix}-${m[2]}`, mult, part);
      } else if (/^\d+$/.test(part) && prefix) {
        tryAdd(`${prefix}-${part}`, mult, `${prefix}-${part}`);
      } else {
        const mEnd = part.match(/([A-Za-z]+)-?(\d+)$/);
        if (mEnd) {
          prefix = mEnd[1];
          tryAdd(`${prefix}-${mEnd[2]}`, mult, part);
        } else {
          unknown.push(part);
        }
      }
    }
  }
  return { wanted, unknown: unknown.slice(0, 8), unknownCount: unknown.length };
}

function addWorkBlock() {
  if (!db.areas.length) {
    toast('请先在「数据」页导入图纸 PDF');
    return;
  }
  const used = new Set((state.form.works || []).map(w => w.areaId));
  const unused = db.areas.find(a => !used.has(a.id));
  const areaId = unused ? unused.id : (defaultAreaId() || db.areas[0].id);
  state.form.works.push({ areaId, desc: '', codes: [] });
  renderWorkList();
  scheduleDraft();
  const blocks = $$('#workList .work-block');
  if (blocks.length) blocks[blocks.length - 1].scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ================= 保存与生成 ================= */

function formToRecord() {
  const f = state.form;
  const now = Date.now();
  const existing = db.records.find(r => r.date === f.date);
  const works = [];
  for (const w of f.works) {
    const area = areaById(w.areaId);
    if (!area) continue;
    const entries = selectedEntries(area, w.codes || []);
    const codes = entries.flatMap(e => Array(e.count).fill(e.it.code));
    const desc = String(w.desc || '').trim();
    if (!codes.length && !desc) continue;
    works.push({ areaId: w.areaId, desc, codes });
  }
  return {
    id: existing ? existing.id : uid('rec'),
    date: f.date,
    team: String(f.team || db.settings.team || '').trim(),
    plan: String(f.plan || '').trim(),
    labor: normalizeLabor(f.labor),
    machines: f.machines
      .filter(m => m && String(m.name || '').trim() && num(m.qty) > 0)
      .map(m => ({ name: String(m.name).trim(), qty: num(m.qty), unit: m.unit || '辆' })),
    works,
    createdAt: existing ? (existing.createdAt || now) : now,
    updatedAt: now
  };
}

function generateFromForm() {
  if (!state.form) return;
  if (!db.areas.length) {
    toast('还没有图纸清单，请先到「数据」页导入图纸 PDF');
    showView('data');
    return;
  }
  const rec = formToRecord();
  if (!rec.works.length && laborTotals(rec.labor).people === 0 && !rec.machines.length) {
    toast('还没有填写任何内容');
    return;
  }

  clearTimeout(draftTimer);
  const idx = db.records.findIndex(r => r.id === rec.id);
  if (idx >= 0) db.records[idx] = rec;
  else db.records.push(rec);
  delete db.drafts[rec.date];
  saveDb();

  state.form = recordToForm(rec);
  state.editingId = rec.id;
  state.baseInstalled = computeInstalledMap(rec.id);
  state.dirty = false;
  refreshTodayUI();

  const text = buildReportText(rec);
  showOutput(text);
  toast('已保存并生成日报');

  const out = $('#reportOutputWrap');
  if (out && out.scrollIntoView) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ================= 复制 / 分享 ================= */

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

async function handleCopyOutput() {
  const text = $('#reportOutput').value;
  if (!text) { toast('还没有日报文本'); return; }
  const ok = await copyText(text);
  toast(ok ? '已复制，可直接粘贴到微信群' : '复制失败，请长按文本框全选复制');
}

async function handleShareOutput() {
  const text = $('#reportOutput').value;
  if (!text) { toast('还没有日报文本'); return; }
  if (navigator.share) {
    try {
      await navigator.share({ title: '施工日报', text });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  const ok = await copyText(text);
  toast(ok ? '已复制，去微信群粘贴发送' : '分享失败，请长按文本框复制');
}

/* ================= 累计页 ================= */

function weekStartISO() {
  const now = new Date();
  const day = now.getDay() || 7;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1));
  return isoDate(mon);
}

function weeklyStats() {
  const start = weekStartISO();
  const end = isoDate();
  const recs = [...db.records].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
  const installed = new Map(); // areaId -> Map(code -> 累计完成件数)
  let newCodes = 0;
  let newQty = 0;
  let newWeight = 0;
  let peopleDays = 0;
  let otHours = 0;
  let recordCount = 0;

  for (const rec of recs) {
    const inWeek = rec.date >= start && rec.date <= end;
    for (const w of rec.works || []) {
      const area = areaById(w.areaId);
      if (!area) continue;
      let codeMap = installed.get(area.id);
      if (!codeMap) { codeMap = new Map(); installed.set(area.id, codeMap); }
      for (const { it, count } of selectedEntries(area, w.codes || [])) {
        const prev = codeMap.get(it.code) || 0;
        const qty = Number(it.qty) || 0;
        const accepted = Math.min(count, Math.max(0, qty - prev));
        if (accepted <= 0) continue;
        codeMap.set(it.code, prev + accepted);
        if (inWeek) {
          if (prev === 0) newCodes += 1;
          newQty += accepted;
          newWeight += qty > 0 ? (Number(it.total) || 0) * accepted / qty : 0;
        }
      }
    }
    if (inWeek) {
      recordCount += 1;
      const t = laborTotals(rec.labor);
      peopleDays += t.people;
      otHours += t.ot;
    }
  }
  return { start, end, recordCount, newCodes, newQty, newWeight: round2(newWeight), peopleDays, otHours };
}

function recordBrief(rec) {
  const parts = [];
  for (const w of rec.works || []) {
    const area = areaById(w.areaId);
    if (!area) continue;
    const entries = selectedEntries(area, w.codes || []);
    if (entries.length) {
      const qty = entryQty(entries);
      const wt = entryWeight(entries);
      let seg = `${shortAreaName(area.name)} ${entries.length}个编号 · ${fmtNum(qty)}件 · ${fmtWeight(wt)}t`;
      if (w.desc) seg += ` · ${w.desc}`;
      parts.push(seg);
    } else if (w.desc) {
      parts.push(`${shortAreaName(area.name)} ${w.desc}`);
    }
  }
  let s = parts.length ? parts.join('；') : '无工程量';
  const lt = laborTotals(rec.labor);
  s += ` · 人工${fmtNum(lt.people)}人`;
  if (lt.ot > 0) s += ` · 加班${fmtNum(lt.ot)}人·时`;
  return s;
}

function renderProgress() {
  const el = $('#progressContent');
  if (!el) return;
  if (!db.areas.length) {
    el.innerHTML = `<div class="card"><div class="empty-tip">还没有导入图纸清单，暂无累计数据。<br>
      <button type="button" class="btn small" data-goto="data" style="margin-top:8px">去导入图纸 PDF</button></div></div>`;
    return;
  }

  const installedMap = computeInstalledMap(null);
  const areaStats = [];
  let totalCodes = 0, totalDoneCodes = 0;
  let totalQty = 0, totalDoneQty = 0;
  let totalWeight = 0, totalDoneWeight = 0;

  for (const area of db.areas) {
    const p = progressForArea(area, installedMap, []);
    areaStats.push({ area, p });
    totalCodes += p.totalCodes;
    totalDoneCodes += p.doneCodes;
    totalQty += p.totalQty;
    totalDoneQty += p.doneQty;
    totalWeight += p.totalWeight;
    totalDoneWeight += p.doneWeight;
  }

  const w = weeklyStats();
  const records = [...db.records].sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) ||
    String(b.updatedAt || 0).localeCompare(String(a.updatedAt || 0))
  );

  let html = `
    <div class="card">
      <div class="card-head"><h2>总体进度</h2><span class="hint-inline">${db.areas.length} 个区域</span></div>
      <div class="stat-grid">
        <div class="stat"><b>${totalDoneCodes} / ${totalCodes}</b><span>完成编号（${pctText(totalDoneCodes, totalCodes)}%）</span></div>
        <div class="stat"><b>${fmtNum(totalDoneQty)} / ${fmtNum(totalQty)}</b><span>完成件数（${pctText(totalDoneQty, totalQty)}%）</span></div>
        <div class="stat"><b>${fmtWeight(totalDoneWeight)} t</b><span>完成重量 / 总重 ${fmtWeight(totalWeight)} t</span></div>
        <div class="stat"><b>${pctText(totalDoneWeight, totalWeight)}%</b><span>重量进度</span></div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>本周新增</h2><span class="hint-inline">${fmtDateDot(w.start)} – ${fmtDateDot(w.end)}</span></div>
      <div class="stat-grid">
        <div class="stat"><b>${w.newCodes}</b><span>新完成编号（${w.recordCount} 天日报）</span></div>
        <div class="stat"><b>${fmtNum(w.newQty)} 件</b><span>折合工程量 ${fmtWeight(w.newWeight)} t</span></div>
        <div class="stat"><b>${fmtNum(w.peopleDays)} 人日</b><span>出勤人工</span></div>
        <div class="stat"><b>${fmtNum(w.otHours)} 人·时</b><span>加班</span></div>
      </div>
    </div>
  `;

  for (const { area, p } of areaStats) {
    const valid = (area.items || []).map(it => it.code);
    const qtyByCode = new Map((area.items || []).map(it => [it.code, Math.max(0, Math.round(Number(it.qty) || 0))]));
    const doneCodes = valid.filter(c => {
      const qty = qtyByCode.get(c) || 0;
      return qty > 0 && (p.installed.get(c) || 0) >= qty;
    }).sort(compareCodes);
    const remainCodes = valid.filter(c => !doneCodes.includes(c)).sort(compareCodes);
    html += `
      <div class="card area-card">
        <h3>${esc(area.name)} <small>${esc(area.drawingNo || '')}</small></h3>
        <div class="progress-line">
          <div class="progress-label"><span>编号</span><b>${p.doneCodes}/${p.totalCodes}（${pctText(p.doneCodes, p.totalCodes)}%）</b></div>
          <div class="bar"><i style="width:${pctNum(p.doneCodes, p.totalCodes).toFixed(1)}%"></i></div>
        </div>
        <div class="progress-line">
          <div class="progress-label"><span>件数</span><b>${fmtNum(p.doneQty)}/${fmtNum(p.totalQty)}（${pctText(p.doneQty, p.totalQty)}%）</b></div>
          <div class="bar"><i style="width:${pctNum(p.doneQty, p.totalQty).toFixed(1)}%"></i></div>
        </div>
        <div class="progress-line">
          <div class="progress-label"><span>重量</span><b>${fmtWeight(p.doneWeight)}/${fmtWeight(p.totalWeight)} t（${pctText(p.doneWeight, p.totalWeight)}%）</b></div>
          <div class="bar"><i style="width:${pctNum(p.doneWeight, p.totalWeight).toFixed(1)}%"></i></div>
        </div>
        <details class="fold">
          <summary>已完成编号（${doneCodes.length}）</summary>
          <div class="code-tags">${doneCodes.length ? doneCodes.map(c => `<span class="code-tag">${esc(c)}</span>`).join('') : '<span class="hint">暂无</span>'}</div>
        </details>
        <details class="fold">
          <summary>未完成编号（${remainCodes.length}）</summary>
          <div class="code-tags">${remainCodes.length ? remainCodes.map(c => {
            const done = p.installed.get(c) || 0;
            const qty = qtyByCode.get(c) || 0;
            return `<span class="code-tag">${esc(c)}${done > 0 ? ` (${fmtNum(done)}/${fmtNum(qty)})` : ''}</span>`;
          }).join('') : '<span class="hint">全部完成</span>'}</div>
        </details>
      </div>
    `;
  }

  html += `<div class="card">
    <div class="card-head"><h2>日报记录</h2><span class="hint-inline">${records.length} 天</span></div>
    ${records.length ? records.map(rec => `
      <div class="record-item">
        <div class="record-top">
          <div class="record-date">${fmtDateDot(rec.date)}${rec.team ? ` · ${esc(rec.team)}队` : ''}</div>
          <div class="record-actions">
            <button type="button" class="btn small" data-edit-record="${esc(rec.id)}">编辑</button>
            <button type="button" class="btn small danger ghost" data-del-record="${esc(rec.id)}">删除</button>
          </div>
        </div>
        <div class="record-desc">${esc(recordBrief(rec))}</div>
      </div>
    `).join('') : '<div class="empty-tip">还没有保存的日报记录。</div>'}
  </div>`;

  el.innerHTML = html;
}

/* ================= 数据页 ================= */

function renderAreas() {
  const el = $('#areaList');
  if (!el) return;
  if (!db.areas.length) {
    el.innerHTML = '<div class="empty-tip">还没有区域清单。请在上面导入图纸 PDF。</div>';
    return;
  }
  el.innerHTML = db.areas.map(area => {
    const t = areaTotals(area);
    return `<div class="area-item">
      <div>
        <div class="area-name">${esc(area.name)}</div>
        <div class="area-meta">${area.drawingNo ? esc(area.drawingNo) + ' · ' : ''}${t.codes} 个编号 · ${fmtNum(t.qty)} 件 · ${fmtWeight(t.weight)} kg</div>
      </div>
      <button type="button" class="btn small danger ghost" data-del-area="${esc(area.id)}">删除</button>
    </div>`;
  }).join('');
}

function renderPendingPreview() {
  const box = $('#pendingPreview');
  if (!box) return;
  const p = state.pending;
  if (!p) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <div class="pending-grid">
      <label class="field"><span>区域名称</span><input type="text" id="pendingArea" value="${esc(p.areaName)}" placeholder="如 PR-12-M2"></label>
      <label class="field"><span>图号（选填）</span><input type="text" id="pendingDrawing" value="${esc(p.drawingNo || '')}" placeholder="图号"></label>
    </div>
    <div class="pending-totals">${p.items.length} 个编号 · ${fmtNum(p.totals.qty)} 件 · ${fmtWeight(p.totals.weight)} kg（总重）</div>
    <div class="bom-table-wrap">
      <table class="bom-table">
        <thead><tr><th>编号</th><th>规格</th><th>数量</th><th>单重kg</th><th>总重kg</th></tr></thead>
        <tbody>
          ${p.items.map(it => `<tr>
            <td>${esc(it.code)}</td>
            <td>${esc(it.spec || '')}</td>
            <td class="num">${fmtNum(it.qty)}</td>
            <td class="num">${fmtWeight(it.single)}</td>
            <td class="num">${fmtWeight(it.total)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="btn-row">
      <button type="button" class="btn primary" id="savePendingBtn">保存为区域清单</button>
      <button type="button" class="btn" id="cancelPendingBtn">取消</button>
    </div>
    <div class="hint">保存后可在「今日」页选择该区域填报；同名区域会替换图纸清单，已保存的日报不会被删除。</div>
  `;
  const saveBtn = $('#savePendingBtn');
  if (saveBtn) saveBtn.addEventListener('click', savePendingArea);
  const cancelBtn = $('#cancelPendingBtn');
  if (cancelBtn) cancelBtn.addEventListener('click', () => {
    const src = state.pending ? state.pending.source : '';
    state.pending = null;
    renderPendingPreview();
    if (src === 'pdf') $('#pdfStatus').textContent = '';
    else $('#manualStatus').textContent = '';
  });
}

function savePendingArea() {
  const p = state.pending;
  if (!p) return;
  const name = String($('#pendingArea').value || '').trim();
  const drawingNo = String($('#pendingDrawing').value || '').trim();
  if (!name) { toast('请填写区域名称'); return; }
  const items = p.items
    .map(it => ({
      code: String(it.code || '').trim(),
      full: String(it.full || it.code || '').trim(),
      spec: String(it.spec || '').trim(),
      length: Number(it.length) || 0,
      qty: Number(it.qty) || 0,
      single: Number(it.single) || 0,
      total: Number(it.total) || 0
    }))
    .filter(it => it.code && it.qty > 0);
  if (!items.length) { toast('清单为空，无法保存'); return; }

  const seen = new Set();
  const dup = new Set();
  for (const it of items) {
    if (seen.has(it.code)) dup.add(it.code);
    seen.add(it.code);
  }
  if (dup.size) {
    toast('清单里有重复编号：' + [...dup].slice(0, 5).join('、'));
    return;
  }

  const existing = db.areas.find(a => a.name === name);
  if (existing) {
    if (!confirm(`已存在区域「${name}」，是否替换它的图纸清单？\n已保存的日报记录不会删除。`)) return;
    existing.items = items;
    existing.drawingNo = drawingNo;
    existing.updatedAt = Date.now();
  } else {
    db.areas.push({
      id: uid('area'),
      name,
      drawingNo,
      items,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
  }
  saveDb();

  state.pending = null;
  renderPendingPreview();
  $('#pdfStatus').textContent = '';
  $('#manualStatus').textContent = '';
  renderAreas();

  if (state.form && !state.form.works.length) {
    state.form.works.push({
      areaId: existing ? existing.id : db.areas[db.areas.length - 1].id,
      desc: '',
      codes: []
    });
    scheduleDraft();
  }
  refreshTodayUI();
  toast(existing ? '已替换区域清单' : '已保存区域清单');
}

function parseManualBom(text) {
  const items = [];
  const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(编号|code)\b/i.test(line)) continue;
    let fields;
    if (/[,\t，]/.test(line)) fields = line.split(/[,\t，]/).map(s => s.trim());
    else fields = line.split(/\s+/).map(s => s.trim());
    fields = fields.filter((f, idx) => !(idx === fields.length - 1 && f === ''));
    if (fields.length < 5) {
      if (i === 0 && !/\d/.test(line)) continue;
      throw new Error(`第 ${i + 1} 行字段不足（至少：编号,规格,长度,数量,单重）`);
    }
    let rawCode = fields[0];
    if (!rawCode) throw new Error(`第 ${i + 1} 行缺少编号`);
    const spec = fields[1] || '';
    const length = Number(fields[2]) || 0;
    const qty = Number(fields[3]);
    const single = Number(fields[4]) || 0;
    const total = fields[5] != null && fields[5] !== '' ? Number(fields[5]) : qty * single;
    if (!Number.isFinite(qty) || qty <= 0) {
      if (i === 0 && !/\d/.test(line)) continue;
      throw new Error(`第 ${i + 1} 行数量不正确：${fields[3] || ''}`);
    }
    let full = rawCode;
    let code = rawCode;
    if (/^WP-/i.test(rawCode)) {
      const parts = rawCode.split('-');
      code = parts.slice(-2).join('-');
    }
    items.push({
      code,
      full,
      spec,
      length,
      qty,
      single: round2(single),
      total: round2(total)
    });
  }
  if (!items.length) throw new Error('没有识别到有效条目');
  items.sort((a, b) => compareCodes(a.code, b.code));
  return items;
}

async function handlePdfFile(file) {
  const status = $('#pdfStatus');
  status.textContent = '正在解析 PDF…';
  state.pending = null;
  renderPendingPreview();
  showLoading(true);
  await new Promise(r => setTimeout(r, 60));
  try {
    const buf = await file.arrayBuffer();
    const result = await parseDrawingPdf(buf, file.name || '');
    state.pending = {
      source: 'pdf',
      areaName: result.areaName,
      drawingNo: result.drawingNo,
      items: result.items,
      totals: result.totals
    };
    renderPendingPreview();
    status.textContent = `已识别 ${result.items.length} 个编号、${fmtNum(result.totals.qty)} 件、${fmtWeight(result.totals.weight)} kg（总重）。请核对后保存。`;
  } catch (err) {
    state.pending = null;
    renderPendingPreview();
    status.textContent = '解析失败：' + (err && err.message ? err.message : err);
    toast('PDF 解析失败');
  } finally {
    showLoading(false);
  }
}

/* ================= 备份 / 恢复 ================= */

async function exportBackup() {
  const status = $('#backupStatus');
  const data = {
    app: 'workload-daily',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: db.settings,
    areas: db.areas,
    records: db.records
  };
  const json = JSON.stringify(data, null, 2);
  const name = `施工日报备份-${isoDate().replace(/-/g, '')}.json`;

  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      status.textContent = '备份已通过系统分享保存（可存到「文件」或发给自己）。';
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }

  try {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    status.textContent = '已下载备份文件：' + name + '（可在「文件」里查看）';
  } catch (e) {
    status.textContent = '导出失败：' + (e && e.message ? e.message : e);
    toast('导出失败');
  }
}

async function handleImportFile(file) {
  const status = $('#backupStatus');
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.areas) || !Array.isArray(data.records)) {
      throw new Error('文件格式不正确，不是本应用的备份');
    }
    if (!confirm('导入备份会覆盖当前手机里的全部数据，确定继续？')) return;
    db = migrateDb(data);
    saveDb();
    state.pending = null;
    state.editingId = null;
    renderPendingPreview();
    const curDate = (state.form && state.form.date) || isoDate();
    loadToday(curDate);
    renderAreas();
    renderProgress();
    syncSettingsUI();
    updateHeaderTitle();
    status.textContent = `已导入：${db.areas.length} 个区域、${db.records.length} 条日报记录。`;
    toast('备份已导入');
  } catch (err) {
    status.textContent = '导入失败：' + (err && err.message ? err.message : err);
  }
}

function clearAllData() {
  if (!confirm('确定清空全部数据？\n区域清单、日报记录都会被删除，且无法恢复。\n建议先导出备份。')) return;
  db = emptyDb();
  saveDb();
  state.pending = null;
  state.editingId = null;
  state.lastOutput = '';
  renderPendingPreview();
  hideOutput();
  loadToday(isoDate());
  renderAreas();
  renderProgress();
  syncSettingsUI();
  $('#pdfStatus').textContent = '';
  $('#manualStatus').textContent = '';
  $('#backupStatus').textContent = '';
  toast('已清空全部数据');
}

/* ================= 设置 ================= */

function syncSettingsUI() {
  const teamInput = $('#settingsTeam');
  const tplInput = $('#settingsTemplate');
  if (teamInput) teamInput.value = db.settings.team || '';
  if (tplInput) tplInput.value = db.settings.template || DEFAULT_TEMPLATE;
  updateHeaderTitle();
}

function saveSettings() {
  const oldTeam = db.settings.team || '';
  const team = String($('#settingsTeam').value || '').trim() || '606';
  const template = String($('#settingsTemplate').value || '').trim() || DEFAULT_TEMPLATE;
  db.settings.team = team;
  db.settings.template = template;
  saveDb();
  syncSettingsUI();
  if (state.form && (!state.form.team || state.form.team === oldTeam) && team !== oldTeam) {
    state.form.team = team;
    scheduleDraft();
  }
  refreshTodayUI();
  toast('设置已保存');
}

/* ================= 视图切换 ================= */

function showView(view) {
  state.view = view;
  $$('.view').forEach(sec => { sec.hidden = sec.id !== 'view-' + view; });
  $$('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.view === view));

  if (view === 'today') refreshTodayUI();
  if (view === 'progress') renderProgress();
  if (view === 'data') renderAreas();
  if (view === 'settings') syncSettingsUI();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/* ================= 事件绑定 ================= */

function bindEvents() {
  // 底部导航
  $$('.tab').forEach(btn => btn.addEventListener('click', () => showView(btn.dataset.view)));

  // 日期 / 队伍
  $('#reportDate').addEventListener('change', e => {
    const val = e.target.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
    if (state.form) {
      clearTimeout(draftTimer);
      savingDraftNow();
    }
    loadToday(val);
  });

  $('#teamInput').addEventListener('input', e => {
    if (!state.form) return;
    state.form.team = e.target.value;
    updateHeaderTitle();
    scheduleDraft();
  });

  $('#planInput').addEventListener('input', e => {
    if (!state.form) return;
    state.form.plan = e.target.value;
    scheduleDraft();
  });

  const reportOutput = $('#reportOutput');
  if (reportOutput) reportOutput.addEventListener('input', fitReportEditor);
  window.addEventListener('resize', fitReportEditor);

  // 人工输入
  $('#view-today').addEventListener('input', e => {
    const inp = e.target.closest('[data-labor]');
    if (!inp || !state.form) return;
    const [g, k] = inp.dataset.labor.split('.');
    state.form.labor[g][k] = num(inp.value);
    const group = state.form.labor[g];
    const people = laborGroupPeople(group);
    if (num(group.otPeople) > people) {
      group.otPeople = people;
      const otInput = $(`[data-labor="${g}.otPeople"]`);
      if (otInput) otInput.value = people || '';
    }
    updateLaborSummary();
    scheduleDraft();
  });
  $('#view-today').addEventListener('click', e => {
    const btn = e.target.closest('[data-ot-all]');
    if (!btn || !state.form) return;
    const g = btn.dataset.otAll;
    if (!state.form.labor[g]) return;
    const L = state.form.labor[g];
    const people = laborGroupPeople(L);
    if (people <= 0) {
      toast('请先填写该组人数');
      return;
    }
    L.otPeople = people;
    if (!num(L.otHours)) L.otHours = 1;
    $$(`[data-labor="${g}.otPeople"]`).forEach(inp => { inp.value = L.otPeople; });
    $$(`[data-labor="${g}.otHours"]`).forEach(inp => { inp.value = L.otHours; });
    updateLaborSummary();
    scheduleDraft();
  });
  $('#clearLaborBtn').addEventListener('click', clearLaborSection);

  // 机具
  const updateMachineField = e => {
    const row = e.target.closest('.machine-row');
    if (!row || !state.form) return;
    const idx = Number(row.dataset.idx);
    const f = e.target.dataset.mfield;
    const m = state.form.machines[idx];
    if (!m || !f) return;
    m[f] = f === 'qty' ? num(e.target.value) : e.target.value;
    scheduleDraft();
  };
  $('#machineList').addEventListener('input', updateMachineField);
  $('#machineList').addEventListener('change', updateMachineField);
  $('#machineList').addEventListener('click', e => {
    const btn = e.target.closest('[data-mdel]');
    if (!btn || !state.form) return;
    state.form.machines.splice(Number(btn.dataset.mdel), 1);
    renderMachineList();
    scheduleDraft();
  });
  $('#addMachineBtn').addEventListener('click', () => addMachine('', 0));
  $('#clearMachineBtn').addEventListener('click', clearMachineSection);
  $('#machineQuick').addEventListener('click', e => {
    const btn = e.target.closest('[data-machine]');
    if (!btn) return;
    addMachine(btn.dataset.machine, 1);
  });

  // 完成工程量（区域块）
  $('#addWorkBtn').addEventListener('click', addWorkBlock);
  $('#clearWorksBtn').addEventListener('click', clearAllWorkCodes);
  $('#clearPlanBtn').addEventListener('click', () => {
    if (!state.form) return;
    if (!state.form.plan) { toast('明日计划已是空的'); return; }
    state.form.plan = '';
    $('#planInput').value = '';
    scheduleDraft();
    toast('已清空明日计划');
  });
  const workList = $('#workList');
  workList.addEventListener('change', e => {
    if (!state.form) return;
    if (e.target.matches('.w-area')) {
      const block = e.target.closest('.work-block');
      const idx = Number(block.dataset.idx);
      const w = state.form.works[idx];
      if (!w) return;
      w.areaId = e.target.value;
      const area = areaById(w.areaId);
      const valid = new Set((area && area.items || []).map(it => it.code));
      w.codes = w.codes.filter(c => valid.has(c));
      renderWorkList();
      scheduleDraft();
    }
  });
  workList.addEventListener('input', e => {
    if (!state.form) return;
    if (e.target.matches('.w-desc')) {
      const idx = Number(e.target.closest('.work-block').dataset.idx);
      const w = state.form.works[idx];
      if (w) { w.desc = e.target.value; scheduleDraft(); }
    } else if (e.target.matches('.w-search')) {
      const idx = Number(e.target.closest('.work-block').dataset.idx);
      applyChipFilter(idx);
    }
  });
  workList.addEventListener('click', e => {
    if (!state.form) return;
    const wclear = e.target.closest('[data-wclear]');
    if (wclear) {
      const idx = Number(wclear.dataset.wclear);
      const w = state.form.works[idx];
      if (!w || !w.codes.length) return;
      w.codes = [];
      renderWorkList();
      scheduleDraft();
      toast('已清空本区域选择');
      return;
    }
    const minus = e.target.closest('.chip-minus');
    if (minus) {
      const idx = Number(minus.dataset.idx);
      const code = minus.dataset.minus;
      const w = state.form.works[idx];
      if (!w) return;
      const pos = w.codes.lastIndexOf(code);
      if (pos >= 0) w.codes.splice(pos, 1);
      renderChipsFor(idx);
      scheduleDraft();
      return;
    }
    const chip = e.target.closest('.chip');
    if (chip) {
      const idx = Number(chip.dataset.idx);
      const code = chip.dataset.code;
      const w = state.form.works[idx];
      if (!w) return;
      const area = areaById(w.areaId);
      if (!area) return;
      const cur = w.codes.filter(c => c === code).length;
      const maxTotal = remainingForCode(area, code, state.baseInstalled);
      if (maxTotal <= 0) {
        toast(`${code} 此前已完成，累计数量已达到图纸数量`);
        return;
      }
      if (cur >= maxTotal) {
        toast(`${code} 今日最多可填 ${maxTotal} 件（已选 ${cur} 件，可点「−」减少）`);
        return;
      }
      w.codes.push(code);
      renderChipsFor(idx);
      scheduleDraft();
      return;
    }
    const bulkBtn = e.target.closest('[data-bulk]');
    if (bulkBtn) {
      const idx = Number(bulkBtn.dataset.bulk);
      const w = state.form.works[idx];
      const blockEl = bulkBtn.closest('.work-block');
      if (!w) return;
      const area = areaById(w.areaId);
      if (!area) { toast('请先选择区域'); return; }
      const textArea = blockEl.querySelector('.w-bulk');
      const res = parseBulkCodes(textArea ? textArea.value : '', area);
      let addedPieces = 0;
      let addedCodes = 0;
      let cappedPieces = 0;
      for (const [code, want] of res.wanted) {
        const cur = w.codes.filter(c => c === code).length;
        const maxTotal = remainingForCode(area, code, state.baseInstalled);
        const add = Math.max(0, Math.min(want, maxTotal - cur));
        for (let k = 0; k < add; k++) w.codes.push(code);
        addedPieces += add;
        if (add > 0) addedCodes += 1;
        cappedPieces += want - add;
      }
      if (textArea) textArea.value = '';
      renderChipsFor(idx);
      scheduleDraft();
      const msgs = [];
      if (addedPieces > 0) msgs.push(`已添加 ${addedPieces} 件（${addedCodes} 个编号）`);
      else if (!res.unknownCount && !cappedPieces) msgs.push('没有可添加的编号');
      if (cappedPieces > 0) msgs.push(`${cappedPieces} 件超出剩余可填数量，已忽略`);
      if (res.unknownCount > 0) msgs.push(`未识别 ${res.unknownCount} 个：${res.unknown.join('、')}`);
      toast(msgs.join('；') || '没有可添加的编号');
      return;
    }
    const delBtn = e.target.closest('[data-wdel]');
    if (delBtn) {
      const idx = Number(delBtn.dataset.wdel);
      state.form.works.splice(idx, 1);
      renderWorkList();
      scheduleDraft();
    }
  });

  // 全局跳转按钮
  document.addEventListener('click', e => {
    const gotoBtn = e.target.closest('[data-goto]');
    if (gotoBtn) showView(gotoBtn.dataset.goto);
  });

  // 生成 / 复制 / 分享
  $('#generateBtn').addEventListener('click', generateFromForm);
  $('#copyOutputBtn').addEventListener('click', handleCopyOutput);
  $('#shareOutputBtn').addEventListener('click', handleShareOutput);

  // 累计页记录操作
  $('#progressContent').addEventListener('click', e => {
    const editBtn = e.target.closest('[data-edit-record]');
    if (editBtn) {
      const rec = db.records.find(r => r.id === editBtn.dataset.editRecord);
      if (!rec) return;
      loadToday(rec.date);
      showView('today');
      return;
    }
    const delBtn = e.target.closest('[data-del-record]');
    if (delBtn) {
      const rec = db.records.find(r => r.id === delBtn.dataset.delRecord);
      if (!rec) return;
      if (!confirm(`删除 ${fmtDateDot(rec.date)} 的日报？\n累计进度会自动重算。`)) return;
      db.records = db.records.filter(r => r.id !== rec.id);
      delete db.drafts[rec.date];
      saveDb();
      if (state.form && state.form.date === rec.date) loadToday(rec.date);
      renderProgress();
      toast('已删除该日报');
    }
  });

  // 图纸 PDF
  $('#pdfInput').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    await handlePdfFile(file);
  });

  // 手动粘贴清单
  $('#manualParseBtn').addEventListener('click', () => {
    const status = $('#manualStatus');
    try {
      const items = parseManualBom($('#manualBom').value);
      let areaName = String($('#manualArea').value || '').trim();
      if (!areaName) {
        const full = items.find(it => /^WP-/i.test(it.full));
        areaName = full ? inferAreaFromFull(full.full) : '';
      }
      if (!areaName) throw new Error('请填写区域名称');
      const totals = {
        codes: items.length,
        qty: items.reduce((s, it) => s + it.qty, 0),
        weight: round2(items.reduce((s, it) => s + it.total, 0))
      };
      state.pending = {
        source: 'manual',
        areaName,
        drawingNo: String($('#manualDrawing').value || '').trim(),
        items,
        totals
      };
      renderPendingPreview();
      status.textContent = `已识别 ${items.length} 个编号、${fmtNum(totals.qty)} 件、${fmtWeight(totals.weight)} kg（总重）。请核对后保存。`;
    } catch (err) {
      state.pending = null;
      renderPendingPreview();
      status.textContent = '解析失败：' + (err && err.message ? err.message : err);
    }
  });

  // 区域清单删除
  $('#areaList').addEventListener('click', e => {
    const btn = e.target.closest('[data-del-area]');
    if (!btn) return;
    const area = areaById(btn.dataset.delArea);
    if (!area) return;
    if (!confirm(`删除区域「${area.name}」的图纸清单？\n已保存的日报不会被删除，但该区域不再计入累计。`)) return;
    db.areas = db.areas.filter(a => a.id !== area.id);
    saveDb();
    renderAreas();
    refreshTodayUI();
    toast('已删除区域清单');
  });

  // 备份 / 恢复 / 清空
  $('#exportBtn').addEventListener('click', exportBackup);
  $('#importFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    await handleImportFile(file);
  });
  $('#clearBtn').addEventListener('click', clearAllData);

  // 设置
  $('#saveSettingsBtn').addEventListener('click', saveSettings);
  $('#resetTemplateBtn').addEventListener('click', () => {
    $('#settingsTemplate').value = DEFAULT_TEMPLATE;
    toast('已填入默认模板，请点「保存设置」');
  });

  // 网络状态
  window.addEventListener('online', updateNetBadge);
  window.addEventListener('offline', updateNetBadge);

  // 切到后台 / 关闭前立即保存草稿，避免 iOS 杀进程丢最后输入
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(draftTimer);
      savingDraftNow();
    }
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(draftTimer);
    savingDraftNow();
  });
}

function updateNetBadge() {
  const el = $('#netBadge');
  if (!el) return;
  if (navigator.onLine) {
    el.textContent = '离线可用';
    el.classList.remove('offline');
  } else {
    el.textContent = '已离线 · 仍可使用';
    el.classList.add('offline');
  }
}

function initKeyboardGuard() {
  const body = document.body;
  const vv = window.visualViewport;
  if (vv) {
    const update = () => {
      const shrunk = (window.innerHeight - vv.height) > 120;
      body.classList.toggle('keyboard-open', shrunk && (vv.scale || 1) <= 1.02);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();
    return;
  }
  const editable = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
  document.addEventListener('focusin', e => {
    if (editable(e.target)) body.classList.add('keyboard-open');
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!editable(document.activeElement)) body.classList.remove('keyboard-open');
    }, 50);
  });
}

/* ================= Service Worker ================= */

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 首次注册失败不影响当前使用
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}

/* ================= 启动 ================= */

function init() {
  bindEvents();
  initKeyboardGuard();
  syncSettingsUI();
  updateNetBadge();
  loadToday(isoDate());
  showView('today');
  registerSW();
}

init();
