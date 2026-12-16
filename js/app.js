import { parseDrawingPdf } from './pdf-parse.js';

const STORE_KEY = 'workload-db-v1';
const DEFAULT_TEMPLATE = `【{team}队施工日报】{date}
一、人工：{labor}
二、机具：{machinery}
三、工程量：{work}
四、累计：{cumulative}`;
const TYPE_ORDER = ['C', 'B', 'Hb', 'Lp', 'Vb'];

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
    version: 1,
    settings: { team: '606', template: DEFAULT_TEMPLATE },
    areas: [],
    records: [],
    drafts: {}
  };
}

function loadDb() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyDb();
    const d = JSON.parse(raw);
    const base = emptyDb();
    return {
      version: 1,
      settings: Object.assign(base.settings, d.settings || {}),
      areas: Array.isArray(d.areas) ? d.areas : [],
      records: Array.isArray(d.records) ? d.records : [],
      drafts: (d.drafts && typeof d.drafts === 'object') ? d.drafts : {}
    };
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
  const map = new Map(); // areaId -> Map(code -> date)
  const recs = [...db.records].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
  for (const rec of recs) {
    if (rec.id === excludeRecordId) continue;
    for (const w of rec.works || []) {
      const area = areaById(w.areaId);
      if (!area) continue;
      let codes = map.get(area.id);
      if (!codes) {
        codes = new Map();
        map.set(area.id, codes);
      }
      const valid = new Set((area.items || []).map(it => it.code));
      for (const code of w.codes || []) {
        if (valid.has(code) && !codes.has(code)) codes.set(code, rec.date);
      }
    }
  }
  return map;
}

function progressForArea(area, baseMap, extraCodes = []) {
  const base = baseMap ? baseMap.get(area.id) : null;
  const installed = new Set();
  const valid = new Set((area.items || []).map(it => it.code));
  for (const code of valid) {
    if (base && base.has(code)) installed.add(code);
  }
  for (const code of extraCodes) {
    if (valid.has(code)) installed.add(code);
  }
  let doneQty = 0;
  let doneWeight = 0;
  let totalQty = 0;
  let totalWeight = 0;
  for (const it of area.items || []) {
    const qty = Number(it.qty) || 0;
    const wt = Number(it.total) || 0;
    totalQty += qty;
    totalWeight += wt;
    if (installed.has(it.code)) {
      doneQty += qty;
      doneWeight += wt;
    }
  }
  return {
    installed,
    doneCodes: installed.size,
    totalCodes: (area.items || []).length,
    doneQty,
    totalQty,
    doneWeight,
    totalWeight
  };
}

/* ================= 人工 / 机具 / 文本生成 ================= */

function blankLabor() {
  return {
    main: { cn: 0, pk: 0, otPeople: 0, otHours: 0 },
    rig: { cn: 0, pk: 0, otPeople: 0, otHours: 0 }
  };
}

function normalizeLabor(l) {
  const b = blankLabor();
  for (const g of ['main', 'rig']) {
    for (const k of ['cn', 'pk', 'otPeople', 'otHours']) {
      b[g][k] = num(l && l[g] ? l[g][k] : 0);
    }
  }
  return b;
}

function laborTotals(l) {
  const L = normalizeLabor(l);
  const cn = L.main.cn + L.rig.cn;
  const pk = L.main.pk + L.rig.pk;
  const ot = L.main.otPeople * L.main.otHours + L.rig.otPeople * L.rig.otHours;
  const people = cn + pk;
  return { cn, pk, people, ot, workHours: people * 8 + ot };
}

function laborText(l) {
  const L = normalizeLabor(l);
  const cn = L.main.cn + L.rig.cn;
  const pk = L.main.pk + L.rig.pk;
  if (cn + pk === 0) return '无。';
  let s = `中方${fmtNum(cn)}人（主体${fmtNum(L.main.cn)}+起重${fmtNum(L.rig.cn)}），巴工${fmtNum(pk)}人（主体${fmtNum(L.main.pk)}+起重${fmtNum(L.rig.pk)}）。`;
  const parts = [];
  if (L.main.otPeople > 0 && L.main.otHours > 0) {
    parts.push(`主体${fmtNum(L.main.otPeople)}人×${fmtNum(L.main.otHours)}h`);
  }
  if (L.rig.otPeople > 0 && L.rig.otHours > 0) {
    parts.push(`起重${fmtNum(L.rig.otPeople)}人×${fmtNum(L.rig.otHours)}h`);
  }
  const totalOt = L.main.otPeople * L.main.otHours + L.rig.otPeople * L.rig.otHours;
  if (parts.length) s += `加班：${parts.join('，')}，合计${fmtNum(totalOt)}人·时。`;
  else s += '加班：无。';
  return s;
}

function machineryText(list) {
  const parts = (list || [])
    .filter(m => m && String(m.name || '').trim() && num(m.qty) > 0)
    .map(m => `${String(m.name).trim()}${fmtNum(m.qty)}${m.unit || '辆'}`);
  return parts.length ? parts.join('、') + '。' : '无。';
}

function recordToForm(rec) {
  const base = {
    date: rec.date,
    team: rec.team || db.settings.team,
    labor: normalizeLabor(rec.labor),
    machines: (rec.machines || []).map(m => ({
      name: m && m.name ? String(m.name) : '',
      qty: Number(m && m.qty) || 0,
      unit: (m && m.unit) || '辆'
    })),
    works: (rec.works || []).map(w => {
      const area = areaById(w.areaId);
      const valid = area ? new Set((area.items || []).map(it => it.code)) : null;
      const codes = valid
        ? [...new Set(w.codes || [])].filter(c => valid.has(c))
        : [];
      return { areaId: w.areaId || '', desc: w.desc || '', codes };
    })
  };
  return base;
}

function cloneForm(f) {
  return {
    date: f.date,
    team: f.team,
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
    labor: blankLabor(),
    machines: [],
    works: areaId ? [{ areaId, desc: '', codes: [] }] : []
  };
}

function buildReportText(rec) {
  const base = computeInstalledMap(rec.id);
  const team = String(rec.team || db.settings.team || '').trim();
  const labor = laborText(rec.labor);
  const machinery = machineryText(rec.machines);
  const workParts = [];
  const areaExtras = new Map();

  for (const w of rec.works || []) {
    const area = areaById(w.areaId);
    if (!area) continue;
    const validSet = new Set((area.items || []).map(it => it.code));
    const codes = [...new Set(w.codes || [])].filter(c => validSet.has(c)).sort(compareCodes);
    const desc = String(w.desc || '').trim();
    if (codes.length) {
      const prev = areaExtras.get(area.id) || new Set();
      for (const c of codes) prev.add(c);
      areaExtras.set(area.id, prev);
      const items = codes.map(c => (area.items || []).find(it => it.code === c)).filter(Boolean);
      const qty = items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
      const wt = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
      let seg = `${area.name} 完成${codes.length}个组装件（${formatCodeGroups(codes)}），折合${fmtNum(qty)}件、${fmtWeight(wt)}t`;
      if (desc) seg += `，${desc}`;
      workParts.push(seg);
    } else if (desc) {
      workParts.push(`${area.name} ${desc}`);
    }
  }

  const work = workParts.length ? workParts.join('；') + '。' : '无。';

  const cumParts = [];
  for (const [areaId, codeSet] of areaExtras) {
    const area = areaById(areaId);
    if (!area) continue;
    const p = progressForArea(area, base, [...codeSet]);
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
    cumulative
  };
  return template.replace(/\{(team|date|labor|machinery|work|cumulative)\}/g, (_, k) => map[k] ?? '');
}

/* ================= 今日表单 ================= */

function showOutput(text) {
  state.lastOutput = text;
  const wrap = $('#reportOutputWrap');
  wrap.hidden = false;
  $('#reportOutput').value = text;
}

function hideOutput() {
  state.lastOutput = '';
  $('#reportOutputWrap').hidden = true;
  $('#reportOutput').value = '';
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
  el.textContent = `合计 ${fmtNum(t.people)} 人 · 加班 ${fmtNum(t.ot)} 人·时（按8h计约 ${fmtNum(t.workHours)} 工时）`;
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
  const selected = new Set(w.codes);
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
          const on = selected.has(it.code);
          const instDate = instMap ? instMap.get(it.code) : null;
          const cls = ['chip'];
          if (on) cls.push('on');
          if (instDate) cls.push('installed');
          const title = `${it.code}｜${it.spec || ''}｜${it.qty}件｜${fmtWeight(it.total)}kg${instDate ? '｜已于 ' + instDate + ' 完成' : ''}`;
          return `<button type="button" class="${cls.join(' ')}" data-code="${esc(it.code)}" data-idx="${i}" data-spec="${esc(String(it.spec || '').toLowerCase())}" title="${esc(title)}">${esc(it.code)}</button>`;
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
      <button type="button" class="icon-btn" data-wdel="${i}" aria-label="删除区域块">×</button>
    </div>
    <div class="work-desc-row">
      <input type="text" class="w-desc" value="${esc(w.desc)}" placeholder="${area ? '完成内容说明（选填，如：剩余部分完成）' : '请先选择区域'}">
    </div>
    <details class="code-picker">
      <summary>
        <span>选择 / 输入编号 <span class="selected-badge" data-count>已选 ${w.codes.length} 个</span></span>
      </summary>
      <input type="text" class="w-search" placeholder="搜索编号或规格，如 B-3 / HN400">
      <div class="bulk-row">
        <textarea class="w-bulk" rows="1" placeholder="批量输入：C-14/15/20；B-3/4/44"></textarea>
        <button type="button" class="btn" data-bulk="${i}">解析</button>
      </div>
      <div class="chips" data-chips="${i}">${chipsHTML(w, i, area)}</div>
      <div class="block-hint">橙色圆点 = 其他日期已完成（累计只计一次）。再次选择已完成的编号请确认是否重复。</div>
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
  if (countEl) countEl.textContent = `已选 ${w.codes.length} 个`;
  const sumEl = blockEl.querySelector(`[data-wsummary="${i}"]`);
  if (!sumEl) return;
  if (!area) {
    sumEl.textContent = '请选择区域';
    return;
  }
  const validSet = new Set((area.items || []).map(it => it.code));
  const codes = w.codes.filter(c => validSet.has(c));
  const items = codes.map(c => (area.items || []).find(it => it.code === c)).filter(Boolean);
  const qty = items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
  const wt = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
  let html = `已选 <b>${codes.length}</b> 个编号，折合 <b>${fmtNum(qty)}</b> 件、<b>${fmtWeight(wt)} t</b>`;
  const instMap = state.baseInstalled ? state.baseInstalled.get(area.id) : null;
  if (instMap) {
    const dup = codes.filter(c => instMap.has(c));
    if (dup.length) html += ` <span class="warn">· 其中 ${dup.length} 个在其他日期已完成</span>`;
  }
  sumEl.innerHTML = html;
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
  });
  blockEl.querySelectorAll('.chip-group').forEach(group => {
    const any = Array.from(group.querySelectorAll('.chip')).some(ch => ch.style.display !== 'none');
    group.style.display = any ? '' : 'none';
  });
}

function parseBulkCodes(text, area) {
  const added = [];
  const unknown = [];
  const map = new Map((area.items || []).map(it => [it.code.toLowerCase(), it.code]));
  const tokens = String(text || '').split(/[，,;；\s]+/).filter(Boolean);
  let prefix = null;

  const tryAdd = (candidate, raw) => {
    const hit = map.get(candidate.toLowerCase());
    if (hit) {
      if (!added.includes(hit)) added.push(hit);
    } else {
      unknown.push(raw || candidate);
    }
  };

  for (const tok of tokens) {
    const parts = tok.split('/');
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi].trim();
      if (!part) continue;
      const m = part.match(/^([A-Za-z]+)-?(\d+)$/);
      if (m) {
        prefix = m[1];
        tryAdd(`${prefix}-${m[2]}`, part);
      } else if (/^\d+$/.test(part) && prefix) {
        tryAdd(`${prefix}-${part}`, `${prefix}-${part}`);
      } else {
        unknown.push(part);
      }
    }
  }
  return { added, unknown: unknown.slice(0, 8), unknownCount: unknown.length };
}

function addWorkBlock() {
  if (!db.areas.length) {
    toast('请先在「数据」页导入图纸 PDF');
    return;
  }
  const areaId = defaultAreaId() || db.areas[0].id;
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
    const valid = new Set((area.items || []).map(it => it.code));
    const codes = [...new Set((w.codes || []).filter(c => valid.has(c)))];
    const desc = String(w.desc || '').trim();
    if (!codes.length && !desc) continue;
    works.push({ areaId: w.areaId, desc, codes });
  }
  return {
    id: existing ? existing.id : uid('rec'),
    date: f.date,
    team: String(f.team || db.settings.team || '').trim(),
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
  const installed = new Map();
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
      let set = installed.get(area.id);
      if (!set) { set = new Set(); installed.set(area.id, set); }
      const valid = new Set((area.items || []).map(it => it.code));
      for (const code of w.codes || []) {
        if (!valid.has(code) || set.has(code)) continue;
        set.add(code);
        if (inWeek) {
          const it = (area.items || []).find(x => x.code === code);
          newCodes += 1;
          if (it) {
            newQty += Number(it.qty) || 0;
            newWeight += Number(it.total) || 0;
          }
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
  return { start, end, recordCount, newCodes, newQty, newWeight, peopleDays, otHours };
}

function recordBrief(rec) {
  const parts = [];
  for (const w of rec.works || []) {
    const area = areaById(w.areaId);
    if (!area) continue;
    const valid = new Set((area.items || []).map(it => it.code));
    const codes = [...new Set(w.codes || [])].filter(c => valid.has(c));
    if (codes.length) {
      const items = codes.map(c => (area.items || []).find(it => it.code === c)).filter(Boolean);
      const qty = items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
      const wt = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
      let seg = `${shortAreaName(area.name)} ${codes.length}个编号 · ${fmtNum(qty)}件 · ${fmtWeight(wt)}t`;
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
    const doneCodes = valid.filter(c => p.installed.has(c)).sort(compareCodes);
    const remainCodes = valid.filter(c => !p.installed.has(c)).sort(compareCodes);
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
          <div class="code-tags">${remainCodes.length ? remainCodes.map(c => `<span class="code-tag">${esc(c)}</span>`).join('') : '<span class="hint">全部完成</span>'}</div>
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
    const base = emptyDb();
    db = {
      version: 1,
      settings: Object.assign(base.settings, data.settings || {}),
      areas: data.areas,
      records: data.records,
      drafts: {}
    };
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

  // 人工输入
  $('#view-today').addEventListener('input', e => {
    const inp = e.target.closest('[data-labor]');
    if (!inp || !state.form) return;
    const [g, k] = inp.dataset.labor.split('.');
    state.form.labor[g][k] = num(inp.value);
    updateLaborSummary();
    scheduleDraft();
  });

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
  $('#machineQuick').addEventListener('click', e => {
    const btn = e.target.closest('[data-machine]');
    if (!btn) return;
    addMachine(btn.dataset.machine, 1);
  });

  // 完成工程量（区域块）
  $('#addWorkBtn').addEventListener('click', addWorkBlock);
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
    const chip = e.target.closest('.chip');
    if (chip) {
      const idx = Number(chip.dataset.idx);
      const code = chip.dataset.code;
      const w = state.form.works[idx];
      if (!w) return;
      const pos = w.codes.indexOf(code);
      if (pos >= 0) w.codes.splice(pos, 1);
      else w.codes.push(code);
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
      let addedCount = 0;
      for (const code of res.added) {
        if (!w.codes.includes(code)) { w.codes.push(code); addedCount += 1; }
      }
      if (textArea) textArea.value = '';
      renderChipsFor(idx);
      scheduleDraft();
      if (addedCount === 0 && res.unknownCount === 0) toast('这些编号已经在清单里选中了');
      else if (res.unknownCount > 0) toast(`已添加 ${addedCount} 个；未识别 ${res.unknownCount} 个：${res.unknown.join('、')}`);
      else toast(`已添加 ${addedCount} 个编号`);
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
  syncSettingsUI();
  updateNetBadge();
  loadToday(isoDate());
  showView('today');
  registerSW();
}

init();
