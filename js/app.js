import { parseDrawingPdf } from './pdf-parse.js';

const STORE_KEY = 'workload-db-v1';
const DB_VERSION = 4;
const APP_VERSION = 'v1.28.5';
const APP_ROLE = (document.body && document.body.dataset && document.body.dataset.role === 'admin') ? 'admin' : 'worker';
const IS_WORKER = APP_ROLE === 'worker';
const ADMIN_PASS_KEY = 'workload-admin-pass-v1';
const ADMIN_UNLOCK_KEY = 'workload-admin-unlocked';
const PRE_V3_BACKUP_KEY = 'workload-db-pre-v3';
const PRE_V4_BACKUP_KEY = 'workload-db-pre-v4';
const DEFAULT_MODEL_AREA = 'PR-12-M2';
// 地面轴网：按安装图 PDF 的轴线尺寸固定（单位 mm，与模型坐标一致）；未配置的工段仍按柱轴线推算
const MODEL_GRID_LAYOUTS = {
  'PR-12-M1': { nums: [['01', -32000], ['02', -26000], ['03', -20000], ['04', -14000]], lets: [['A', 15000], ['B', 21000]] },
  'PR-12-M2': { nums: [['05', 0], ['06', 6000], ['07', 12000], ['08', 18000], ['09', 24000], ['10', 30000], ['11', 36000], ['12', 42000]], lets: [['A', 15000], ['B', 21000]] },
  'PR-12-M3': { nums: [['13', 0], ['14', 6000], ['15', 12000], ['16', 18000], ['17', 24000], ['18', 30000], ['19', 36000]], lets: [['A', 0], ['B', 3800], ['C', 9800]] },
  'PR-12-M4': { nums: [['20', 0], ['21', 6000], ['22', 12000], ['23', 18000], ['24', 24000], ['25', 30000], ['26', 36000], ['27', 42000]], lets: [['A', 0], ['B', 6000], ['C', 10410], ['D', 13010]] },
  'PR-12-M5': { nums: [['28', 0], ['29', 6000], ['30', 12000], ['31', 18000], ['32', 24000], ['33', 30000], ['34', 36000]], lets: [['A', -30000], ['B', -24000]] },  'PR-09-M4': { nums: [['25', 0], ['26', 6000], ['27', 12000], ['28', 18000], ['29', 24000], ['30', 30000], ['31', 35000]], lets: [['9A', 0], ['9B', 6000]] },
  'PR-05-M1': { swap: true, nums: [['1/R05', 0], ['2/R05', 6000], ['3/R05', 12000], ['4/R05', 27000], ['5/R05', 31500]], lets: [['5A', 0], ['5B', 6000]] },
  'PR-05-M2': { swap: true, nums: [['6/R05', 0], ['7/R05', 6000], ['8/R05', 12000], ['9/R05', 18000], ['10/R05', 24000], ['11/R05', 30000], ['12/R05', 36000], ['13/R05', 42000]], lets: [['1/5A', 0], ['5A', 11000], ['5B', 17000]] },
};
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
const V12_DEFAULT_TEMPLATE = `每日施工日报
日期：{date}　队伍（{team}）：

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

四、问题与报验
{issues}

五、明日工作安排
{plan}`;
const DEFAULT_TRADES = ['阿工', '起重', '司机'];
const PRE_V114_UNITS = ['片', '框', '根', '个', '包', '车', '件', '处', '项', '人', '吨', '米', '套', '辆', '台', '组'];
const DEFAULT_UNITS = ['件', '套', '根', '片', '块', '条', '个', '组', '吨', '米', '台', '辆', '车', '包', '处', '项', '人'];
const PRE_V114_MACHINE_CATALOG = [
  { name: '50t吊车', unit: '辆', hours: 10 },
  { name: '100t吊车', unit: '辆', hours: 10 },
  { name: '5t叉车', unit: '台', hours: 10 },
  { name: '发电机', unit: '台', hours: 8 },
  { name: '曲臂车', unit: '台', hours: 10 },
  { name: '焊机', unit: '台', hours: 8 }
];
const DEFAULT_MACHINE_CATALOG = [
  { name: '50t吊车', unit: '辆', hours: 10 },
  { name: '100t吊车', unit: '辆', hours: 10 },
  { name: '5t叉车', unit: '台', hours: 10 },
  { name: '平板车', unit: '辆', hours: 10 },
  { name: '发电机', unit: '台', hours: 8 },
  { name: '曲臂车', unit: '台', hours: 10 },
  { name: '焊机', unit: '台', hours: 8 }
];
const PRE_V114_TASK_NAMES = ['组对', '安装', '螺栓紧固', '倒运', '装车', '卸车', '掏箱', '清点标记', '分拣', '养护', '凿毛', '自检', '检查', '其他'];
const DEFAULT_TASK_CATALOG = [
  { key: 'fitup', name: '组对', unit: '件', stage: 'fitup', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'install', name: '安装', unit: '件', stage: 'install', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'bolt', name: '螺栓紧固', unit: '套', stage: 'bolt', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'transport', name: '倒运', unit: '车', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'load', name: '装车', unit: '车', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'unload', name: '卸车', unit: '车', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'unpack', name: '掏箱', unit: '包', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'count', name: '清点标记', unit: '件', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'sort', name: '分拣', unit: '件', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'cure', name: '养护', unit: '个', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'chisel', name: '凿毛', unit: '个', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'selfcheck', name: '自检', unit: '处', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'inspect', name: '检查', unit: '项', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'other', name: '其他', unit: '项', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'steelcol', name: '钢柱安装', unit: '件', stage: 'install', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'steelbeam', name: '钢梁安装', unit: '件', stage: 'install', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'brace', name: '支撑安装', unit: '件', stage: 'install', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' },
  { key: 'plate', name: '连接板安装', unit: '件', stage: 'install', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' }
];
const MODEL_GRID_AXES = {
  'PR-12-M1': { nums: ['01', '02', '03', '04'], letters: ['A', 'B'] },
  'PR-12-M2': { nums: ['05', '06', '07', '08', '09', '10', '11', '12'], letters: ['A', 'B'] },
  'PR-12-M3': { nums: ['13', '14', '15', '16', '17', '18', '19'], letters: ['A', 'B', 'C'] },
  'PR-12-M4': { nums: ['21', '22', '23', '24', '25', '26', '27'], letters: ['A', 'B', 'C', 'D'] },
  'PR-12-M5': { nums: ['28', '29', '30', '31', '32', '33', '34'], letters: ['A', 'B'] }  ,'PR-09-M4': { nums: ['25', '26', '27', '28', '29', '30', '31'], letters: ['9A', '9B'] },
  'PR-05-M1': { nums: ['1/R05', '2/R05', '3/R05', '4/R05', '5/R05'], letters: ['5A', '5B'] },
  'PR-05-M2': { nums: ['6/R05', '7/R05', '8/R05', '9/R05', '10/R05', '11/R05', '12/R05', '13/R05'], letters: ['1/5A', '5A', '5B'] }
};

// v1.21.0：项目/模型配置化。models/projects.json 是唯一配置来源，这里内置一份兜底，离线/加载失败时照常可用。
const BUILTIN_PROJECTS = {
  'PR-12': {
    name: 'PR-12 管廊', use3d: true,
    areas: ['PR-12-M1', 'PR-12-M2', 'PR-12-M3', 'PR-12-M4', 'PR-12-M5'],
    defaultArea: 'PR-12-M2',
    areaPresets: ['PR-12-M1', 'PR-12-M2', 'PR-12-M3', 'PR-12-M4', 'PR-12-M5'],
    gridLayouts: MODEL_GRID_LAYOUTS,
    gridAxes: MODEL_GRID_AXES
  },
  'PR-09': {
    name: 'PR-09 管线', use3d: true,
    areas: ['PR-09-M4'], defaultArea: 'PR-09-M4', areaPresets: ['PR-09-M4'],
    gridLayouts: { 'PR-09-M4': MODEL_GRID_LAYOUTS['PR-09-M4'] },
    gridAxes: { 'PR-09-M4': MODEL_GRID_AXES['PR-09-M4'] }
  },
  'PR-05': {
    name: 'PR-05 管廊', use3d: true,
    areas: ['PR-05-M1', 'PR-05-M2'], defaultArea: 'PR-05-M1', areaPresets: ['PR-05-M1', 'PR-05-M2'],
    gridLayouts: { 'PR-05-M1': MODEL_GRID_LAYOUTS['PR-05-M1'], 'PR-05-M2': MODEL_GRID_LAYOUTS['PR-05-M2'] },
    gridAxes: { 'PR-05-M1': MODEL_GRID_AXES['PR-05-M1'], 'PR-05-M2': MODEL_GRID_AXES['PR-05-M2'] }
  }
};
let PROJECTS_CFG = JSON.parse(JSON.stringify(BUILTIN_PROJECTS));
function normalizeProjectsCfg(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw.projects && typeof raw.projects === 'object' ? raw.projects : null;
  if (!src) return null;
  const out = {};
  for (const [key, val] of Object.entries(src)) {
    if (!val || typeof val !== 'object') continue;
    const k = String(key).trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(k)) continue;
    out[k] = {
      name: String(val.name || k),
      use3d: val.use3d !== false,
      areas: Array.isArray(val.areas) ? val.areas.map(x => String(x || '').trim()).filter(Boolean) : [],
      defaultArea: String(val.defaultArea || '').trim(),
      areaPresets: Array.isArray(val.areaPresets) ? val.areaPresets.map(x => String(x || '').trim()).filter(Boolean) : [],
      gridLayouts: (val.gridLayouts && typeof val.gridLayouts === 'object' && !Array.isArray(val.gridLayouts)) ? val.gridLayouts : {},
      gridAxes: (val.gridAxes && typeof val.gridAxes === 'object' && !Array.isArray(val.gridAxes)) ? val.gridAxes : {}
    };
  }
  if (!out['PR-12']) out['PR-12'] = JSON.parse(JSON.stringify(BUILTIN_PROJECTS['PR-12']));
  return out;
}
async function loadProjectsConfig() {
  try {
    const res = await fetch('./models/projects.json?v=' + APP_VERSION, { cache: 'no-store' });
    if (!res || !res.ok) return false;
    const data = await res.json();
    const cfg = normalizeProjectsCfg(data);
    if (!cfg) return false;
    PROJECTS_CFG = cfg;
    const key = projectKeyOf(db.settings);
    db.settings.projectKey = key;
    const p = projectCfg(key);
    const allowed = teamAreaList();
    let cur = String(db.settings.currentArea || '').trim();
    if (allowed.length && !allowed.includes(cur)) {
      cur = projectDefaultAreaFor(key);
      db.settings.currentArea = cur;
      saveDb();
    }
    applyProjectUi();
    syncSettingsUI();
    return true;
  } catch (e) {
    return false;
  }
}
function projectCfg(key) {
  const k = String(key || 'PR-12').trim().toUpperCase();
  return PROJECTS_CFG[k] || PROJECTS_CFG['PR-12'] || BUILTIN_PROJECTS['PR-12'];
}
function projectKeyOf(settings) {
  const k = String((settings && settings.projectKey) || 'PR-12').trim().toUpperCase();
  return PROJECTS_CFG[k] ? k : 'PR-12';
}
function projectAreaList(key) {
  const p = projectCfg(key);
  return Array.isArray(p.areas) ? p.areas.slice() : [];
}

function validProjectKeys(settings) {
  const raw = Array.isArray(settings && settings.teamProjects) ? settings.teamProjects : [];
  const out = [];
  for (const x of raw) {
    const u = String(x || '').trim().toUpperCase();
    if ((PROJECTS_CFG[u] || BUILTIN_PROJECTS[u]) && !out.includes(u)) out.push(u);
  }
  const pk = String((settings && settings.projectKey) || 'PR-12').trim().toUpperCase();
  const safe = (PROJECTS_CFG[pk] || BUILTIN_PROJECTS[pk]) ? pk : 'PR-12';
  if (!out.includes(safe)) out.unshift(safe);
  return out;
}
function teamProjectKeys(settings) { return validProjectKeys(settings || (typeof db !== 'undefined' ? db.settings : {})); }
function teamAreaListFor(settings) {
  const keys = teamProjectKeys(settings);
  const out = [];
  for (const k of keys) for (const a of projectAreaList(k)) if (!out.includes(a)) out.push(a);
  return out;
}
function teamAreaList() { return teamAreaListFor(typeof db !== 'undefined' ? db.settings : {}); }
function teamSupports3d(settings) {
  return teamProjectKeys(settings || (typeof db !== 'undefined' ? db.settings : {})).some(k => projectSupports3d(k));
}
function projectDefaultAreaFor(key) {
  const p = projectCfg(key);
  const areas = Array.isArray(p.areas) ? p.areas : [];
  if (p.defaultArea && (!areas.length || areas.includes(p.defaultArea))) return p.defaultArea;
  return areas[0] || '';
}
function projectSupports3d(key) {
  const p = projectCfg(key);
  return p.use3d !== false && Array.isArray(p.areas) && p.areas.length > 0;
}
function projectAreaPresetsFor(key) {
  const p = projectCfg(key);
  const presets = (Array.isArray(p.areaPresets) && p.areaPresets.length) ? p.areaPresets : (p.areas || []);
  return presets.length ? presets.slice() : ['PR-12-M1', 'PR-12-M2', 'PR-12-M3', 'PR-12-M4', 'PR-12-M5'];
}
function projectGridLayouts(key) {
  const k = String(key || currentProjectKey()).trim().toUpperCase();
  const keys = (k === currentProjectKey()) ? teamProjectKeys() : [k];
  const out = {};
  for (const pk of keys) Object.assign(out, projectCfg(pk).gridLayouts || {});
  return out;
}
function projectGridAxes(key) {
  const k = String(key || currentProjectKey()).trim().toUpperCase();
  const keys = (k === currentProjectKey()) ? teamProjectKeys() : [k];
  const out = {};
  for (const pk of keys) Object.assign(out, projectCfg(pk).gridAxes || {});
  return out;
}
function currentProjectKey() { return projectKeyOf(typeof db !== 'undefined' && db ? db.settings : null); }
function applyProjectUi() {
  const key = currentProjectKey();
  const has3d = teamSupports3d();
  const tab = document.querySelector('.tab[data-view="model"]');
  if (tab) { tab.hidden = !has3d; if (!has3d) tab.classList.remove('active'); }
  const openBtn = document.querySelector('#openModelBtn');
  if (openBtn) openBtn.hidden = !has3d;
  const card = openBtn ? openBtn.closest('.card') : null;
  if (card) card.hidden = !has3d;
  if (!has3d && state && state.view === 'model') {
    try { closeModelView(); } catch (e) {}
    try { showView('today'); } catch (e) {}
  }
  try { renderModelTabbar(); } catch (e) {}
}
function renderModelTabbar() {
  // 工人端「今日 / 选件 / 更多」中的 选件 是否显示由 applyProjectUi 控制。
  const tab = document.querySelector('.tab[data-view="model"]');
  if (tab) tab.hidden = !teamSupports3d();
}
const RECOMMENDED_SETTINGS_REV = 'v1.14';
const TASK_STATUS_OPTIONS = [
  { value: 'done', label: '完成' },
  { value: 'partial', label: '部分完成' },
  { value: 'blocked', label: '问题/暂停' }
];
const AREA_STATUS_OPTIONS = [
  { value: 'installing', label: '安装中' },
  { value: 'pending_inspection', label: '安装完成待报验' },
  { value: 'accepted', label: '报验通过' }
];
const TASK_STAGES = [
  { value: 'none', label: '—' },
  { value: 'fitup', label: '组对' },
  { value: 'install', label: '安装' },
  { value: 'bolt', label: '螺栓紧固' }
];
const TYPE_ORDER = ['C', 'B', 'H', 'Hb', 'LP', 'Lp', 'V', 'Vb'];
const DEFAULT_WORKERS = [];
const DEFAULT_TASK_PRESETS = {
  area: ['PR-12-M1', 'PR-12-M2', 'PR-12-M3', 'PR-12-M4', 'PR-12-M5'],
  axis: [],
  desc: ['钢柱', '钢梁', '水平支撑', '垂直支撑', '连接板', '高强螺栓', '斜撑', '组对', '焊接', '倒运', '卸车', '其他']
};
const TASK_PRESET_KINDS = [
  { key: 'area', label: '区域' },
  { key: 'axis', label: '轴线' },
  { key: 'desc', label: '内容' }
];
const UPDATE_IGNORE_KEY = 'workload-update-ignored-v1';
const TASK_RECENT_KEY = 'workload-task-recent-v1';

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

function fmtTon(t) { return String(Math.round((Number(t) || 0) * 1000) / 1000); }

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

function cleanList(arr) {
  return (Array.isArray(arr) ? arr : []).map(v => String(v || '').trim()).filter(Boolean);
}

function normalizeWorkers(list) {
  return [...new Set(cleanList(list))];
}

function normalizeTaskPresets(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const k of ['area', 'axis', 'desc']) out[k] = [...new Set(cleanList(r[k]))];
  return out;
}

function modelAreaKeyFromText(text) {
  const up = String(text || '').trim().toUpperCase();
  const axes = projectGridAxes(currentProjectKey());
  const layouts = projectGridLayouts(currentProjectKey());
  const keys = [...new Set([...teamAreaList(), ...Object.keys(axes), ...Object.keys(layouts)])];
  const hit = keys.find(k => up === k.toUpperCase() || up.includes(k.toUpperCase()));
  if (hit) return hit;
  const m = up.match(/PR-\d+-M\d+/);
  return m ? m[0] : up;
}

function axisDefaultsForArea(areaText) {
  const def = projectGridAxes(currentProjectKey())[modelAreaKeyFromText(areaText)];
  if (!def) return [];
  const nums = Array.isArray(def.nums) ? def.nums : [];
  const lets = Array.isArray(def.letters) ? def.letters : [];
  return [...nums.map(n => n + '轴'), ...lets.map(l => l + '轴')];
}

function normalizeTaskCatalog(list) {
  const src = Array.isArray(list) && list.length ? list : DEFAULT_TASK_CATALOG;
  return src.map(t => ({
    key: String((t && t.key) || uid('t')),
    name: String((t && t.name) || '').trim(),
    unit: String((t && t.unit) || '件').trim(),
    stage: String((t && t.stage) || 'none'),
    template: String((t && t.template) || '{area} {axis} {desc}{type} {qty}{unit}{persons}').trim()
  })).filter(t => t.name);
}

function normalizeMachineName(name) {
  const s = String(name || '').trim();
  // 旧版快捷按钮里叉车没有吨位，统一补成 5t叉车
  if (s === '叉车') return '5t叉车';
  return s;
}

function normalizeMachineCatalog(list) {
  const src = Array.isArray(list) && list.length ? list : DEFAULT_MACHINE_CATALOG;
  const out = [];
  const seen = new Set();
  for (const m of src) {
    const name = normalizeMachineName(m && m.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      unit: String((m && m.unit) || '辆').trim(),
      hours: num(m && m.hours)
    });
  }
  return out;
}

function normalizeSettings(raw) {
  const base = emptyDb().settings;
  const s = Object.assign({}, base, raw || {});
  const rawObj = raw && typeof raw === 'object' ? raw : {};
  const needRecommend = !rawObj.presetRev;
  if (needRecommend) {
    const rawUnits = Array.isArray(rawObj.units) ? cleanList(rawObj.units) : null;
    if (!rawUnits || !rawUnits.length) s.units = [...DEFAULT_UNITS];
    else if (JSON.stringify(rawUnits) === JSON.stringify(PRE_V114_UNITS)) s.units = [...DEFAULT_UNITS];
    const rawMachines = Array.isArray(rawObj.machineCatalog) ? normalizeMachineCatalog(rawObj.machineCatalog) : null;
    if (rawMachines && JSON.stringify(rawMachines.map(m => ({ name: m.name, unit: m.unit, hours: num(m.hours) }))) === JSON.stringify(PRE_V114_MACHINE_CATALOG)) {
      s.machineCatalog = DEFAULT_MACHINE_CATALOG.map(m => ({ ...m }));
    }
    if (Array.isArray(rawObj.taskCatalog) && rawObj.taskCatalog.length) {
      const names = rawObj.taskCatalog.map(t => t && t.name);
      if (JSON.stringify(names) === JSON.stringify(PRE_V114_TASK_NAMES)) {
        s.taskCatalog = DEFAULT_TASK_CATALOG.map(t => ({ ...t }));
      } else {
        s.taskCatalog = rawObj.taskCatalog.map(t => {
          if (!t) return t;
          let unit = t.unit;
          if (t.name === '组对' && unit === '片') unit = '件';
          if (t.name === '安装' && unit === '根') unit = '件';
          if (t.name === '螺栓紧固' && unit === '片') unit = '套';
          return Object.assign({}, t, { unit });
        });
      }
    }
    const rawPresets = rawObj.taskPresets && typeof rawObj.taskPresets === 'object' ? rawObj.taskPresets : null;
    const areaDefaults = projectAreaPresetsFor(s.projectKey);
    if (rawPresets) {
      const emptyAll = ['area', 'axis', 'desc'].every(k => !cleanList(rawPresets[k]).length);
      if (emptyAll) s.taskPresets = { area: [...areaDefaults], axis: [], desc: [...DEFAULT_TASK_PRESETS.desc] };
    } else {
      s.taskPresets = { area: [...areaDefaults], axis: [], desc: [...DEFAULT_TASK_PRESETS.desc] };
    }
    s.presetRev = RECOMMENDED_SETTINGS_REV;
  }
  const tpl = String(s.template || '').trim();
  s.template = (!tpl || tpl === OLD_DEFAULT_TEMPLATE.trim() || tpl === V11_DEFAULT_TEMPLATE.trim() || tpl === V12_DEFAULT_TEMPLATE.trim())
    ? DEFAULT_TEMPLATE : tpl;
  s.team = String(s.team || '606').trim() || '606';
  s.units = cleanList(s.units);
  if (!s.units.length) s.units = [...DEFAULT_UNITS];
  s.machineCatalog = normalizeMachineCatalog(s.machineCatalog);
  s.taskCatalog = normalizeTaskCatalog(s.taskCatalog);
  s.workerNames = normalizeWorkers(s.workerNames);
  s.taskPresets = normalizeTaskPresets(s.taskPresets);
  const pk = String(s.projectKey || 'PR-12').trim().toUpperCase();
  s.projectKey = PROJECTS_CFG[pk] ? pk : 'PR-12';
  const rawTPS = (Array.isArray(rawObj.teamProjects) ? rawObj.teamProjects : (Array.isArray(rawObj.projectKeys) ? rawObj.projectKeys : (Array.isArray(s.teamProjects) ? s.teamProjects : [])));
  s.teamProjects = validProjectKeys({ projectKey: s.projectKey, teamProjects: rawTPS });
  const pAreas = teamAreaListFor(s);
  const curRaw = String(rawObj.currentArea !== undefined ? rawObj.currentArea : s.currentArea || '').trim();
  if (pAreas.length) s.currentArea = pAreas.includes(curRaw) ? curRaw : projectDefaultAreaFor(s.projectKey);
  else s.currentArea = curRaw || projectDefaultAreaFor(s.projectKey);
  s.theme = s.theme === 'dark' ? 'dark' : 'light';
  s.largeFont = !!s.largeFont;
  s.presetRev = String(s.presetRev || RECOMMENDED_SETTINGS_REV);
  return s;
}

function emptyDb() {
  return {
    version: DB_VERSION,
    settings: {
      team: '606',
      projectKey: 'PR-12',
      teamProjects: ['PR-12'],
      template: DEFAULT_TEMPLATE,
      units: [...DEFAULT_UNITS],
      machineCatalog: DEFAULT_MACHINE_CATALOG.map(m => ({ ...m })),
      taskCatalog: DEFAULT_TASK_CATALOG.map(t => ({ ...t })),
      workerNames: [...DEFAULT_WORKERS],
      taskPresets: { area: projectAreaPresetsFor('PR-12'), axis: [...DEFAULT_TASK_PRESETS.axis], desc: [...DEFAULT_TASK_PRESETS.desc] },
      presetRev: RECOMMENDED_SETTINGS_REV,
      currentArea: 'PR-12-M2',
      theme: 'light',
      largeFont: false
    },
    areas: [],
    records: [],
    drafts: {}
  };
}

function migrateDb(d) {
  const base = emptyDb();
  const srcVersion = Number(d.schemaVersion != null ? d.schemaVersion : (d.version != null ? d.version : 1));
  const settings = normalizeSettings(d.settings || {});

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

  const migrateMachinery = rec => {
    if (Array.isArray(rec.machinery)) return normalizeMachinery(rec.machinery);
    return normalizeMachinery((rec.machines || []).map(m => ({
      name: m && m.name, count: m && m.qty, unit: m && m.unit, hours: 0
    })));
  };

  const migrateRecord = rec => {
    // 人工主数据是 v1.2 结构（主体 / 起重 × 中方、巴工、阿工 + 加班人数/时长）；
    // v1.3 里只有 manpower 的记录则从 manpower 折算回来。
    const labor = (rec.labor && typeof rec.labor === 'object' && rec.labor.main)
      ? normalizeLabor(rec.labor)
      : legacyLaborFromManpower(rec.manpower || {});
    const works = (Array.isArray(rec.works) ? rec.works : []).map(migrateWork);
    // 旧构件结合本条日报的工段和模型信息归属。
    const legacyPartAreas = window.recordPartAreas({ parts: rec.parts, works });
    const out = {
      ...rec,
      plan: typeof rec.plan === 'string' ? rec.plan : '',
      labor,
      // v1.3 兼容镜像字段（回退到 v1.3 时仍可读取人工）
      manpower: legacyLaborToManpower(labor),
      machinery: migrateMachinery(rec),
      tasks: (Array.isArray(rec.tasks) ? rec.tasks : []).map(normalizeTask),
      areaStatus: Object.assign({}, rec.areaStatus && typeof rec.areaStatus === 'object' ? rec.areaStatus : {}),
      works,
      parts: normalizeParts(rec.parts, legacyPartAreas),
      ignored: normalizeIgnored(rec.ignored),
      manualIssues: normalizeManualIssues(rec.manualIssues)
    };
    // v1.2 兼容镜像字段：如果回退到旧版，旧版仍能读取人工与机具
    out.machines = legacyMachinesFromMachinery(out.machinery);
    return out;
  };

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
    const parsed = JSON.parse(raw);
    const srcVersion = Number(parsed && (parsed.schemaVersion != null ? parsed.schemaVersion : (parsed.version != null ? parsed.version : 1)));
    if (srcVersion < 4) {
      // 升级到 v4 前留存一份原始数据（便于回退）
      try {
        if (!localStorage.getItem(PRE_V4_BACKUP_KEY)) localStorage.setItem(PRE_V4_BACKUP_KEY, raw);
      } catch (e) { /* 存储空间不足时忽略 */ }
    }
    if (srcVersion < 3) {
      // 升级前自动留存一份旧版原始数据，作为无法动弹时的兜底
      try {
        if (!localStorage.getItem(PRE_V3_BACKUP_KEY)) localStorage.setItem(PRE_V3_BACKUP_KEY, raw);
      } catch (e) { /* 存储空间不足时忽略，不阻塞启动 */ }
    }
    return migrateDb(parsed);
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
  dirty: false,
  copiedFrom: '',
  lastOp: null,
  progressArea: 'all',
  moreTab: 'progress',
  settingsDirty: false,
  settingsTimer: null,
  wizardStep: 1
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


/* ================= 3D 零件累计（与项目部管理端同一口径） ================= */
// v1.28.5：日报/工程量页的「累计吨位」原先按旧图纸 BOM 编号（works codes）估算，
// 3D 选件后同一批构件在管理端按模型零件计重，导致日报显示 90% 而管理端已 100%。
// 这里缓存各工段 parts.json 的精简清单（id/kind/weight/mark/qty），按正式版记录+当前填报的零件去重计重。
const PARTS_SUM_KEY = 'workload-parts-summary-v1';
const PARTS_SUM_TTL = 12 * 3600 * 1000;
let partsSummaryWarming = false;

function partsSummaryAll() {
  try {
    const o = JSON.parse(localStorage.getItem(PARTS_SUM_KEY) || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}
function savePartsSummaryAll(all) {
  try { localStorage.setItem(PARTS_SUM_KEY, JSON.stringify(all)); } catch (e) {}
}
function partsSummaryForArea(areaId) {
  const id = String(areaId || '');
  const e = partsSummaryAll()[id];
  if (!e || !Array.isArray(e.list) || !e.list.length) return null;
  if (e.byId && e.parts) return e;
  const parts = []; const byId = new Map();
  for (const row of e.list) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const p = { id: String(row[0]), kind: String(row[1] || 'part'), weight: Number(row[2]) || 0, mark: String(row[3] || ''), qty: Number(row[4]) || 1 };
    parts.push(p); byId.set(p.id, p);
  }
  if (!parts.length) return null;
  try {
    Object.defineProperty(e, 'parts', { value: parts, enumerable: false, configurable: true, writable: true });
    Object.defineProperty(e, 'byId', { value: byId, enumerable: false, configurable: true, writable: true });
  } catch (err) { e.parts = parts; e.byId = byId; }
  return e;
}
function cachePartsSummaryFromList(areaId, partsList) {
  const id = String(areaId || '');
  if (!id || !Array.isArray(partsList) || !partsList.length) return;
  const all = partsSummaryAll();
  all[id] = {
    fetchedAt: Date.now(),
    list: partsList.map(p => [String(p.id), String(p.kind || 'part'), Number(p.weight) || 0, String(p.mark || ''), Number(p.qty) || 1])
  };
  savePartsSummaryAll(all);
}
function cachePartsSummaryFromJson(areaId, partsJson) {
  if (!partsJson) return;
  const list = Array.isArray(partsJson) ? partsJson : (Array.isArray(partsJson.parts) ? partsJson.parts : []);
  cachePartsSummaryFromList(areaId, list);
}
async function refreshPartsSummary(areaId) {
  try {
    const res = await fetch('./models/' + encodeURIComponent(areaId) + '/parts.json');
    if (!res.ok) return false;
    cachePartsSummaryFromJson(areaId, await res.json());
    return true;
  } catch (e) { return false; }
}
function warmPartsSummaries(force) {
  if (partsSummaryWarming) return;
  let areas = [];
  try { areas = projectAreaList(currentProjectKey()).slice(); } catch (e) {}
  if (!areas.length) areas = (db.areas || []).map(a => String(a.id)).filter(Boolean);
  const all = partsSummaryAll(); const now = Date.now();
  const todo = areas.filter(id => force || !all[id] || !Array.isArray(all[id].list) || !all[id].list.length || (now - (Number(all[id].fetchedAt) || 0)) > PARTS_SUM_TTL);
  if (!todo.length) return;
  partsSummaryWarming = true;
  (async () => { for (const id of todo) { await refreshPartsSummary(id); } })()
    .catch(() => {}).finally(() => { partsSummaryWarming = false; });
}
function recordPartAreaOf(rec, p) {
  if (typeof window.resolvePartArea === 'function') {
    try { return window.resolvePartArea(p, window.recordPartAreas ? window.recordPartAreas(rec) : []); } catch (e) {}
  }
  return String((p && p.areaId) || '');
}
function installedPartIdsForArea(areaId, cat, records) {
  const explicit = new Set(); const oldCounts = new Map();
  for (const rec of records || []) {
    const pl = rec || {};
    const parts = Array.isArray(pl.parts) ? pl.parts : [];
    for (const p of parts) {
      if (!p || !p.id) continue;
      if (recordPartAreaOf(pl, p) !== areaId) continue;
      if (cat.byId.has(String(p.id))) explicit.add(String(p.id));
    }
    for (const w of (Array.isArray(pl.works) ? pl.works : [])) {
      if (String((w && w.areaId) || '') !== areaId) continue;
      for (const c of ((w && Array.isArray(w.codes)) ? w.codes : [])) oldCounts.set(String(c), (oldCounts.get(String(c)) || 0) + 1);
    }
  }
  // 与项目部管理端 loadCumulative 一致：显式零件先抵消同编号 works，剩余 works 按编号匹配模型件
  const covered = new Map();
  for (const id of explicit) {
    const p = cat.byId.get(id);
    if (p && p.kind !== 'bolt' && p.mark) covered.set(String(p.mark), (covered.get(String(p.mark)) || 0) + 1);
  }
  for (const [mk, n] of covered) {
    const left = (oldCounts.get(mk) || 0) - n;
    if (left > 0) oldCounts.set(mk, left); else oldCounts.delete(mk);
  }
  for (const p of cat.parts) {
    if (!p || p.kind === 'bolt' || !p.mark) continue;
    const mk = String(p.mark);
    const left = oldCounts.get(mk) || 0;
    if (left > 0 && !explicit.has(String(p.id))) { explicit.add(String(p.id)); oldCounts.set(mk, left - 1); }
  }
  return explicit;
}
function partsAreaStats(area, rec) {
  const cat = partsSummaryForArea(area.id);
  if (!cat) return null;
  const baseRecs = cloudSourceRecords(rec && rec.id);
  const curRec = rec || {};
  const baseIds = installedPartIdsForArea(area.id, cat, baseRecs);
  const cumIds = installedPartIdsForArea(area.id, cat, baseRecs.concat([curRec]));
  let planKg = 0, baseKg = 0, cumKg = 0;
  for (const p of cat.parts) {
    if (p.kind === 'bolt') continue;
    planKg += p.weight;
    if (baseIds.has(p.id)) baseKg += p.weight;
    if (cumIds.has(p.id)) cumKg += p.weight;
  }
  if (cumKg < baseKg) cumKg = baseKg;
  return {
    todayKg: Math.max(0, cumKg - baseKg), cumKg, planKg,
    installedCount: cumIds.size, totalParts: cat.parts.length
  };
}

/* ================= 累计进度 ================= */

function computeInstalledMap(excludeRecordId) {
  const map = new Map(); // areaId -> Map(code -> { count, date })
  // v1.20：云端已审核的正式版本是唯一正式数据；未配置云端或未拉取过正式版时回退本机记录
  const recs = cloudSourceRecords(excludeRecordId);
  for (const rec of recs) {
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

/* ---------- 人工（人数快录） ---------- */

function blankManpower(tradeNames = DEFAULT_TRADES) {
  return {
    amTotal: 0,
    pmTotal: 0,
    otPersons: 0,
    otHours: 0,
    trades: (tradeNames || []).map(name => ({ name, count: 0 }))
  };
}

function normalizeManpower(m, tradeNames = null) {
  const b = blankManpower(tradeNames || []);
  if (!m || typeof m !== 'object') return b;
  b.amTotal = num(m.amTotal);
  b.pmTotal = num(m.pmTotal);
  b.otPersons = num(m.otPersons);
  b.otHours = num(m.otHours);
  const seen = new Map();
  for (const t of (Array.isArray(m.trades) ? m.trades : [])) {
    if (!t) continue;
    const name = String(t.name || '').trim();
    if (!name) continue;
    seen.set(name, (seen.get(name) || 0) + num(t.count));
  }
  if (tradeNames && tradeNames.length) {
    b.trades = tradeNames.map(name => ({ name, count: seen.get(name) || 0 }));
    for (const [name, count] of seen) {
      if (!tradeNames.includes(name)) b.trades.push({ name, count });
    }
  } else {
    b.trades = [...seen].map(([name, count]) => ({ name, count }));
  }
  return b;
}

function manpowerTotals(m) {
  const M = normalizeManpower(m || {});
  const people = Math.max(M.amTotal, M.pmTotal);
  return {
    am: M.amTotal, pm: M.pmTotal, ot: M.otPersons,
    people, workHours: people * 8 + M.otPersons * 4
  };
}

function manpowerText(m) {
  const M = normalizeManpower(m || {});
  const t = manpowerTotals(M);
  const lines = [];
  const parts = [];
  if (t.am > 0) parts.push(`上午${fmtNum(t.am)}人`);
  if (t.pm > 0) parts.push(`下午${fmtNum(t.pm)}人`);
  if (parts.length) {
    let s = parts.join('，');
    if (t.ot > 0) s += `（中午加班${fmtNum(t.ot)}人）`;
    lines.push(s);
  } else if (t.ot > 0) {
    lines.push(`中午加班${fmtNum(t.ot)}人`);
  }
  const tradeParts = M.trades.filter(x => x.count > 0).map(x => `${x.name}${fmtNum(x.count)}人`);
  if (tradeParts.length) lines.push(tradeParts.join('，'));
  return lines.length ? lines.join('\n') : '无。';
}

/* ---------- 人工（v1.2 版：主体 / 起重 × 中方、巴工、阿工 + 加班人数/时长） ---------- */

function blankLabor() {
  return {
    workers: [],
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
  b.workers = normalizeWorkers(l && l.workers);
  return b;
}

function laborGroupPeople(g) {
  return num(g && g.cn) + num(g && g.pk) + num(g && g.ag);
}

function laborGroupOvertimePeople(g) {
  return Math.min(num(g && g.otPeople), laborGroupPeople(g));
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
  if (L.workers.length) lines.push(`出勤人员：${L.workers.join('、')}`);
  const mainLine = laborGroupLine('主体：', L.main);
  if (mainLine) lines.push(mainLine);
  const rigLine = laborGroupLine('起重：', L.rig);
  if (rigLine) lines.push(rigLine);
  return lines.length ? lines.join('\n') : '无。';
}

// 旧版 labor（主体/起重 × 中方/巴工/阿工）转新版 manpower，仅用于兼容旧数据
function legacyLaborToManpower(l) {
  const g = x => {
    const cn = num(x && x.cn);
    const pk = num(x && x.pk);
    const ag = num(x && x.ag);
    return { cn, pk, ag, people: cn + pk + ag, otPeople: Math.min(num(x && x.otPeople), cn + pk + ag), otHours: num(x && x.otHours) };
  };
  const m = g(l && l.main);
  const r = g(l && l.rig);
  const total = m.people + r.people;
  const trades = [];
  const push = (name, count) => { if (count > 0) trades.push({ name, count }); };
  push('中方', m.cn + r.cn);
  push('巴工', m.pk + r.pk);
  push('阿工', m.ag + r.ag);
  push('起重', r.people);
  return {
    amTotal: total,
    pmTotal: total,
    otPersons: Math.min(total, m.otPeople + r.otPeople),
    otHours: Math.max(m.otHours, r.otHours),
    trades
  };
}

/* ---------- 机具 ---------- */

function normalizeMachinery(list) {
  return (Array.isArray(list) ? list : []).map(m => ({
    name: normalizeMachineName(m && m.name),
    count: m && m.count != null ? num(m.count) : num(m && m.qty),
    unit: String((m && m.unit) || '辆').trim() || '辆',
    hours: num(m && m.hours)
  })).filter(m => m.name || m.count > 0);
}

/* ---------- 旧版 v1.2 兼容字段（版本回退用） ---------- */

function legacyLaborFromManpower(m) {
  const M = normalizeManpower(m || {});
  const by = name => (M.trades || []).reduce((s, t) => s + (t.name === name ? num(t.count) : 0), 0);
  const total = Math.max(M.amTotal, M.pmTotal);
  const mainPk = by('巴工');
  const mainAg = by('阿工');
  const rigPeople = by('起重') + by('司机');
  let mainCn = by('中方');
  const known = mainCn + mainPk + mainAg + rigPeople;
  if (total > known) mainCn += total - known; // 总人数多于工种明细时，差额计入主体中方，旧版仍能看到总人数
  return {
    main: { cn: mainCn, pk: mainPk, ag: mainAg, otPeople: M.otPersons, otHours: M.otHours },
    rig: { cn: rigPeople, pk: 0, ag: 0, otPeople: 0, otHours: 0 }
  };
}

function legacyMachinesFromMachinery(list) {
  return (Array.isArray(list) ? list : [])
    .filter(m => m && String(m.name || '').trim() && num(m.count) > 0)
    .map(m => ({ name: String(m.name).trim(), qty: num(m.count), unit: m.unit || '辆' }));
}

function machineryText(list) {
  const parts = (list || [])
    .filter(m => m && String(m.name || '').trim() && num(m.count != null ? m.count : m.qty) > 0)
    .map(m => {
      const count = num(m.count != null ? m.count : m.qty);
      const unit = m.unit || '辆';
      const hours = num(m.hours);
      return `${String(m.name).trim()}${fmtNum(count)}${unit}${hours > 0 ? ' ' + fmtNum(hours) + '小时' : ''}`;
    });
  return parts.length ? parts.join('，') : '无。';
}

/* ---------- 任务类型库 / 机具模板 ---------- */

function taskCatalog() {
  const list = db && db.settings && db.settings.taskCatalog;
  return Array.isArray(list) && list.length ? list : DEFAULT_TASK_CATALOG;
}

function machineCatalog() {
  const list = db && db.settings && db.settings.machineCatalog;
  return Array.isArray(list) && list.length ? list : DEFAULT_MACHINE_CATALOG;
}

function taskTypeByKey(key) {
  return taskCatalog().find(t => t.key === key) || null;
}

function normalizeTask(t) {
  const src = t || {};
  let issue = '';
  if (typeof src.issue === 'string') issue = src.issue;
  else if (src.issue && typeof src.issue === 'object') issue = [src.issue.reason, src.issue.text].filter(Boolean).join(' ');
  return {
    id: String(src.id || uid('tk')),
    typeKey: String(src.typeKey || src.type || 'other'),
    area: String(src.area || ''),
    axis: String(src.axis || ''),
    desc: String(src.desc || ''),
    qty: num(src.qty),
    unit: String(src.unit || ''),
    persons: num(src.persons),
    status: ['done', 'partial', 'blocked'].includes(src.status) ? src.status : 'done',
    issue: String(issue || '').trim(),
    planInclude: src.planInclude !== false
  };
}

function taskSentence(task) {
  const def = taskTypeByKey(task.typeKey);
  const typeName = def ? def.name : '其他';
  const vals = {
    area: String(task.area || '').trim(),
    axis: String(task.axis || '').trim(),
    desc: String(task.desc || '').trim(),
    type: typeName,
    qty: num(task.qty) > 0 ? fmtNum(task.qty) : '',
    unit: String(task.unit || (def && def.unit) || '').trim(),
    persons: num(task.persons) > 0 ? `（${fmtNum(task.persons)}人）` : '',
    note: String(task.issue || '').trim() ? `（${String(task.issue).trim()}）` : ''
  };
  let tpl = String((def && def.template) || '{area} {axis} {desc}{type} {qty}{unit}{persons}').trim();
  if (!vals.qty) tpl = tpl.replace(/\{qty\}\s*\{unit\}/g, '').replace(/\{unit\}/g, '');
  let s = tpl.replace(/\{(area|axis|desc|type|qty|unit|persons|note)\}/g, (_, k) => vals[k] || '');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) s = [vals.area, vals.axis, vals.desc, typeName, vals.qty + vals.unit].filter(Boolean).join(' ');
  return s;
}

function taskStatusSuffix(status, issue) {
  const reason = String(issue || '').trim();
  if (status === 'blocked') return `（${reason ? reason + '，' : ''}未完成）`;
  if (status === 'partial') return `（${reason ? reason + '，' : ''}部分完成）`;
  return '';
}

function taskReportSentence(task) {
  return taskSentence(task) + taskStatusSuffix(task.status, task.issue);
}

function taskHasContent(t) {
  return !!(String((t && t.area) || '').trim() || String((t && t.axis) || '').trim() ||
    String((t && t.desc) || '').trim() || num(t && t.qty) > 0 || num(t && t.persons) > 0 ||
    String((t && t.issue) || '').trim());
}

function recordToForm(rec) {
  return {
    date: rec.date,
    team: rec.team || db.settings.team || '',
    plan: typeof rec.plan === 'string' ? rec.plan : '',
    labor: normalizeLabor(rec.labor || legacyLaborFromManpower(rec.manpower)),
    machinery: normalizeMachinery(rec.machinery || ((rec.machines || []).map(m => ({
      name: m && m.name, count: m && m.qty, unit: m && m.unit, hours: 0
    })))),
    tasks: (Array.isArray(rec.tasks) ? rec.tasks : []).map(normalizeTask),
    areaStatus: Object.assign({}, rec.areaStatus && typeof rec.areaStatus === 'object' ? rec.areaStatus : {}),
    works: (rec.works || []).map(w => {
      const area = areaById(w.areaId);
      const codes = area ? selectedEntries(area, w.codes || []).flatMap(e => Array(e.count).fill(e.it.code)) : [];
      return { areaId: w.areaId || '', desc: w.desc || '', codes };
    }),
    parts: normalizeParts(rec.parts, window.recordPartAreas(rec)),
    ignored: normalizeIgnored(rec.ignored),
    manualIssues: normalizeManualIssues(rec.manualIssues)
  };
}

function cloneForm(f) {
  return {
    date: f.date,
    team: f.team,
    plan: f.plan || '',
    labor: normalizeLabor(f.labor),
    machinery: f.machinery.map(m => ({ ...m })),
    tasks: f.tasks.map(t => ({ ...t })),
    areaStatus: { ...f.areaStatus },
    works: f.works.map(w => ({ areaId: w.areaId, desc: w.desc, codes: [...w.codes] })),
    parts: (f.parts || []).map(p => ({ ...p })),
    ignored: [...(f.ignored || [])],
    manualIssues: (f.manualIssues || []).map(m => ({ ...m }))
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
    machinery: [],
    tasks: [],
    areaStatus: {},
    works: areaId ? [{ areaId, desc: '', codes: [] }] : [],
    parts: [],
    ignored: [],
    manualIssues: []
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

function areaStatsLines(rec) {
  if (!db.areas.length) return [];
  const base = computeInstalledMap(rec.id);
  const extraByArea = new Map();
  for (const w of rec.works || []) {
    if (!areaById(w.areaId)) continue;
    if (!extraByArea.has(w.areaId)) extraByArea.set(w.areaId, []);
    extraByArea.get(w.areaId).push(...(w.codes || []));
  }
  const lines = [];
  for (const area of db.areas) {
    const extra = extraByArea.get(area.id) || [];
    const statusVal = rec.areaStatus && rec.areaStatus[area.id] ? rec.areaStatus[area.id] : '';
    const st = AREA_STATUS_OPTIONS.find(o => o.value === statusVal);
    const hasOverride = area.planTons != null && area.planTons !== '' && Number.isFinite(Number(area.planTons));
    const ps = partsAreaStats(area, rec);
    if (ps && ps.planKg > 0) {
      const todayKg = ps.todayKg;
      const cumTon = ps.cumKg / 1000;
      const planTon = hasOverride ? Number(area.planTons) : ps.planKg / 1000;
      if (todayKg <= 0 && cumTon <= 0 && !statusVal) continue;
      lines.push(`${shortAreaName(area.name)}：今日 ${fmtTon(todayKg / 1000)}t，累计 ${fmtTon(cumTon)}/${fmtTon(planTon)}t（${pctText(cumTon, planTon)}%${st ? '，' + st.label : ''}）`);
      continue;
    }
    const baseP = progressForArea(area, base, []);
    const cumP = progressForArea(area, base, extra);
    const todayKg = Math.max(0, cumP.doneWeight - baseP.doneWeight);
    if (todayKg <= 0 && cumP.doneWeight <= 0 && !statusVal) continue;
    const cumTon = cumP.doneWeight / 1000;
    const autoPlan = areaTotals(area).weight / 1000;
    const planTon = hasOverride ? Number(area.planTons) : autoPlan;
    lines.push(`${shortAreaName(area.name)}：今日 ${fmtTon(todayKg / 1000)}t，累计 ${fmtTon(cumTon)}/${fmtTon(planTon)}t（${pctText(cumTon, planTon)}%${st ? '，' + st.label : ''}）`);
  }
  return lines;
}

function buildReportText(rec) {
  const base = computeInstalledMap(rec.id);
  const team = String(rec.team || db.settings.team || '').trim();
  const labor = laborText(rec.labor || legacyLaborFromManpower(rec.manpower));
  const machinery = machineryText(rec.machinery || []);
  const workBlocks = [];
  const areaExtras = new Map();
  let workNo = 0;

  for (const t of (rec.tasks || [])) {
    if (!taskHasContent(t)) continue;
    workNo += 1;
    workBlocks.push(`${workNo}. ${taskReportSentence(t)}`);
  }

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

  const boltGroups = new Map();
  for (const p of (rec.parts || [])) {
    if (!p || p.kind !== 'bolt') continue;
    const spec = String(p.spec || '螺栓').trim() || '螺栓';
    boltGroups.set(spec, (boltGroups.get(spec) || 0) + Math.max(1, Math.round(Number(p.qty) || 1)));
  }
  if (boltGroups.size) {
    workNo += 1;
    const txt = [...boltGroups.entries()].map(([spec, n]) => `${spec} ×${fmtNum(n)} 套`).join('、');
    workBlocks.push(`${workNo}. 螺栓\n   螺栓：${txt}`);
  }
  const coveredMarks = new Set();
  for (const w of rec.works || []) {
    const area = areaById(w.areaId);
    if (!area) continue;
    for (const { it } of selectedEntries(area, w.codes || [])) coveredMarks.add(it.code);
  }
  const extraMarks = new Map();
  for (const p of (rec.parts || [])) {
    if (!p || p.kind === 'bolt') continue;
    const mark = String(p.mark || '').trim();
    if (!mark || coveredMarks.has(mark)) continue;
    extraMarks.set(mark, (extraMarks.get(mark) || 0) + 1);
  }
  if (extraMarks.size) {
    workNo += 1;
    workBlocks.push(`${workNo}. 模型选件\n   ${[...extraMarks.entries()].map(([m, n]) => `${m}×${n}`).join('、')}`);
  }

  const statLines = areaStatsLines(rec);
  let work = workBlocks.length ? workBlocks.join('\n\n') : '无。';
  if (statLines.length) work += (work === '无。' ? '' : '\n\n') + '区域统计：\n' + statLines.join('\n');

  const cumParts = [];
  for (const [areaId, codeMap] of areaExtras) {
    const area = areaById(areaId);
    if (!area) continue;
    const p = progressForArea(area, base, codeMap);
    cumParts.push(
      `${shortAreaName(area.name)} 累计完成 ${p.doneCodes}/${p.totalCodes} 个编号（${pctText(p.doneCodes, p.totalCodes)}%）、` +
      `${fmtNum(p.doneQty)}/${fmtNum(p.totalQty)} 件（${pctText(p.doneQty, p.totalQty)}%）、` +
      `${fmtTon(p.doneWeight / 1000)}/${fmtTon(p.totalWeight / 1000)}t（${pctText(p.doneWeight, p.totalWeight)}%）`
    );
  }
  const cumulative = cumParts.length ? cumParts.join('；') + '。' : '无。';

  const issueArr = issueLinesForRecord(rec);
  const issues = issueArr.length ? issueArr.join('\n') : '无。';
  const plan = planTextForReport(rec);

  const template = db.settings.template || DEFAULT_TEMPLATE;
  const map = {
    team,
    date: fmtDateDot(rec.date),
    labor,
    machinery,
    work,
    issues,
    plan,
    cumulative
  };
  return template.replace(/\{(team|date|labor|machinery|work|issues|plan|cumulative)\}/g, (_, k) => map[k] ?? '');
}

/* ================= 今日表单 ================= */

function showOutput(text) {
  state.lastOutput = text;
  const wrap = $('#reportOutputWrap');
  wrap.hidden = false;
  const er = $('#emptyReport'); if (er) er.hidden = true;
  $('#reportOutput').value = text;
  fitReportEditor();
  requestAnimationFrame(fitReportEditor);
}

function hideOutput() {
  state.lastOutput = '';
  $('#reportOutputWrap').hidden = true;
  const er = $('#emptyReport'); if (er) er.hidden = false;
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
  f.manpower = legacyLaborToManpower(f.labor);
  f.machines = legacyMachinesFromMachinery(f.machinery);
  f.updatedAt = Date.now();
  db.drafts[f.date] = f;
  saveDb();
  renderCloudSyncDetails();
  state.dirty = false;
  updateLastSaved();
}

function scheduleDraft() {
  state.dirty = true;
  updateLastSaved();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(savingDraftNow, 700);
}

function prevRecord(date) {
  const recs = db.records.filter(r => String(r.date) < String(date))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) ||
      String(a.updatedAt || 0).localeCompare(String(b.updatedAt || 0)));
  return recs.length ? recs[recs.length - 1] : null;
}

function loadToday(date) {
  clearTimeout(draftTimer);
  const rec = db.records.find(r => r.date === date);
  const draft = db.drafts[date];
  let useDraft = false;
  if (draft && (!rec || (Number(draft.updatedAt) || 0) > (Number(rec.updatedAt) || 0))) {
    useDraft = true;
  }

  state.copiedFrom = '';
  state.lastOp = null;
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
    const prev = prevRecord(date);
    if (prev) {
      state.form.labor = normalizeLabor(prev.labor || legacyLaborFromManpower(prev.manpower));
      state.form.machinery = normalizeMachinery(prev.machinery || []).map(m => ({ ...m }));
      state.copiedFrom = prev.date;
    }
  }

  state.editingId = rec ? rec.id : null;
  state.baseInstalled = computeInstalledMap(state.editingId);
  state.wizardStep = (rec && !useDraft) ? 4 : 1;
  refreshTodayUI();
  state.dirty = false;
  updateLastSaved();

  if (rec && !useDraft) {
    showOutput(buildReportText(rec));
  } else {
    hideOutput();
  }
  applyWizardUI({ noPreview: true });
}

function updateHeaderTitle() {
  const team = (state.form && state.form.team) || db.settings.team || '';
  const baseTitle = team ? `${team}队施工日报` : '施工日报';
  const title = IS_WORKER ? baseTitle : `${baseTitle} · 管理端`;
  $('#appTitle').textContent = title;
  document.title = title;
  const sub = $('#appbarSub');
  if (sub && state.form) {
    const isToday = state.form.date === isoDate();
    sub.textContent = `现场施工日报 · ${fmtDateDot(state.form.date)}${isToday ? '（今天）' : '（已切换日期）'}`;
  }
}

function refreshTodayUI() {
  if (!state.form) return;
  const f = state.form;

  $('#reportDate').value = f.date;
  $('#teamInput').value = f.team || '';
  const planInput = $('#planInput');
  if (planInput) planInput.value = f.plan || '';

  setLaborInputs();
  updateLaborSummary();
  renderMachineList();
  renderTaskTypeQuick();
  renderTaskList();
  renderWorkList();
  renderDerived();
  renderTodayModelPanel();
  updateHeaderTitle();
  updateAreaBadge();
  updateLastSaved();
  updateDateLabels();
  updateDayFoldSummaries();
  applyWizardUI({ noPreview: true });
}

/* ================= v1.20 工人端 123 分步填报 ================= */
const WIZARD_TITLES = ['人工', '机具', '工程量', '确认提交'];
function applyWizardUI(opts) {
  opts = opts || {};
  const view = $('#view-today');
  if (!view || !state.form) return;
  const n = Math.min(4, Math.max(1, Number(state.wizardStep) || 1));
  state.wizardStep = n;
  const show = (el, on) => { if (el) el.hidden = !on; };
  const folds = [null, $('#foldLabor'), $('#foldMachine'), $('#foldWorks')];
  for (let k = 1; k <= 3; k++) {
    const el = folds[k];
    if (!el) continue;
    el.hidden = (k !== n);
    const body = el.querySelector('.day-fold-body');
    if (body) body.hidden = false;
    el.classList.add('open');
    const head = el.querySelector('.day-block-head, .day-fold-head');
    if (head) head.hidden = true;
  }
  ['#bomFold', '#tonnageFold'].forEach(sel => { const el = $(sel); if (el) el.hidden = true; });
  const conf = $('#wizardConfirm'); if (conf) conf.hidden = n !== 4;
  const out = $('#reportOutputWrap'); if (out) out.hidden = n !== 4;
  const er = $('#emptyReport'); if (er) er.hidden = true;
  show($('#wizardNextBar'), n < 4);
  show($('#generateBar'), n === 4);
  const nextBtn = $('#wizardNextBtn');
  if (nextBtn) nextBtn.textContent = n === 1 ? '下一步：机具 ›' : n === 2 ? '下一步：工程量 ›' : '下一步：确认提交 ›';
  $$('.wizard-step').forEach(b => {
    const s = Number(b.dataset.wizardStep);
    b.classList.toggle('active', s === n);
    b.classList.toggle('done', s < n);
  });
  if (n === 3) { const tf = $('#taskFold'); if (tf) tf.open = true; }
  if (n === 4 && !opts.noPreview) renderWizardConfirm();
  else if (n < 4) {
    const wrap = $('#reportOutputWrap'); if (wrap) wrap.hidden = true;
  }
}

function renderWizardConfirm() {
  if (!state.form) return;
  let rec;
  try { rec = formToRecord(); } catch (e) { rec = null; }
  let text = '';
  if (rec) { try { text = buildReportText(rec); } catch (e) { text = ''; } }
  if (text) showOutput(text);
  const hint = $('#wizardConfirmHint');
  if (hint) {
    hint.textContent = text
      ? '下面是按你今天填写的内容自动生成的日报文本。请先核对；需要修改可点上方步骤返回，确认无误后点最下方「保存并生成日报」。'
      : '今天还没有填写内容。请点上方步骤返回填写后再提交。';
  }
  renderWizardReviewBox();
}

function renderWizardReviewBox() {
  const box = $('#wizardReviewBox');
  if (!box) return;
  const c = cloudCfg();
  if (!cloudConfigured(c)) { box.hidden = true; return; }
  box.hidden = false;
  const st = cloudReviewStats();
  let html = '<b>云端状态</b>：已通过 ' + st.approved + ' 条 · 待审核 ' + st.pending + ' 条 · 被退回 ' + st.rejected + ' 条';
  if (st.conflicts > 0) html += ' · <span class="warn">有冲突 ' + st.conflicts + ' 条</span>';
  if (st.rejectedList.length) {
    html += st.rejectedList.map(r => '<div class="cloud-review-reject">✗ ' + esc(fmtDateDot(r.date)) + ' 被退回' + (r.note ? '：' + esc(r.note) : '（未填原因）') + '</div>').join('');
    html += '<div class="cloud-review-tip">修改被退回的内容后重新保存，会自动提交新版本重新审核。</div>';
  } else if (st.pending > 0) {
    html += '<div class="cloud-review-tip">已上传的日报需管理端审核通过后才计入正式历史与累计；未通过前只是待审核草稿。</div>';
  } else if (IS_WORKER && st.approved > 0) {
    html += '<div class="cloud-review-tip">修改已通过的日报后重新保存，会提交新版本，管理端重新审核通过后正式数据才更新。</div>';
  }
  box.innerHTML = html;
}

function wizardNext() {
  if (!state.form) return;
  const n = Math.min(4, Math.max(1, Number(state.wizardStep) || 1));
  if (n < 4) {
    state.wizardStep = n + 1;
    applyWizardUI();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function bindWizardEvents() {
  $$('.wizard-step').forEach(btn => btn.addEventListener('click', () => {
    const n = Number(btn.dataset.wizardStep) || 1;
    state.wizardStep = n;
    applyWizardUI();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }));
  const nextBtn = $('#wizardNextBtn');
  if (nextBtn) nextBtn.addEventListener('click', wizardNext);
}

function setLaborInputs() {
  if (!state.form) return;
  $$('[data-labor]').forEach(inp => {
    const [g, k] = String(inp.dataset.labor || '').split('.');
    const v = state.form.labor && state.form.labor[g] ? state.form.labor[g][k] : 0;
    inp.value = v ? v : '';
  });
  renderLaborWorkers();
}

function renderLaborWorkers() {
  const wrap = $('#laborWorkers');
  const cnt = $('#workersCount');
  if (!wrap || !state.form) return;
  const names = normalizeWorkers(db.settings.workerNames);
  const sel = normalizeWorkers(state.form.labor && state.form.labor.workers);
  const box = wrap.closest('.workers-box');
  if (box) box.hidden = IS_WORKER && !names.length;
  if (cnt) cnt.textContent = names.length ? `已选 ${sel.length}/${names.length}` : '未设置名单';
  if (!names.length) {
    wrap.innerHTML = IS_WORKER ? '' : '<span class="hint">未设置名单，点「管理名单」添加</span>';
    return;
  }
  wrap.innerHTML = names.map(n => `<button type="button" class="worker-chip${sel.includes(n) ? ' active' : ''}" data-worker="${esc(n)}" aria-pressed="${sel.includes(n)}">${esc(n)}</button>`).join('');
}

function toggleWorker(name) {
  if (!state.form) return;
  const l = state.form.labor;
  l.workers = normalizeWorkers(l.workers);
  const at = l.workers.indexOf(name);
  if (at >= 0) l.workers.splice(at, 1);
  else l.workers.push(name);
  renderLaborWorkers();
  scheduleDraft();
}

function updateLaborSummary() {
  const el = $('#laborSummary');
  if (!el || !state.form) return;
  const t = laborTotals(state.form.labor);
  el.innerHTML =
    `<span>合计 ${fmtNum(t.people)} 人 · 加班 ${fmtNum(t.ot)} 人·时</span>` +
    (state.copiedFrom ? `<span class="warn">已复制 ${fmtDateDot(state.copiedFrom)} 的人工与机具，请按今天修改</span>` : '');
  updateDayFoldSummaries();
}

function renderMachineList() {
  const wrap = $('#machineList');
  const dl = $('#machineOptions');
  const quick = $('#machineQuick');
  if (!wrap || !state.form) return;
  const catalog = machineCatalog();
  if (dl) dl.innerHTML = [...new Set(catalog.map(m => m.name))].map(n => `<option value="${esc(n)}"></option>`).join('');
  if (quick) quick.innerHTML = catalog.map(m => `<button type="button" class="quick-chip" data-machine="${esc(m.name)}">${esc(m.name)}</button>`).join('');
  if (!state.form.machinery.length) {
    wrap.innerHTML = '<div class="empty-tip">暂无，点下方快捷按钮添加</div>';
    return;
  }
  const units = ['辆', '台', '套', '个', '件', '组'];
  wrap.innerHTML = state.form.machinery.map((m, i) => {
    const unit = m.unit || '辆';
    const unitList = units.includes(unit) ? units : units.concat([unit]);
    return `<div class="machine-row" data-idx="${i}">
      <input type="text" list="machineOptions" value="${esc(m.name)}" placeholder="机具名称" data-mfield="name">
      <input type="number" inputmode="decimal" min="0" step="1" value="${m.count ? esc(m.count) : ''}" placeholder="数量" data-mfield="count">
      <select data-mfield="unit">${unitList.map(u => `<option ${unit === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>
      <input type="number" inputmode="decimal" min="0" step="0.5" value="${m.hours ? esc(m.hours) : ''}" placeholder="小时" data-mfield="hours">
      <button type="button" class="icon-btn" data-mdel="${i}" aria-label="删除机具">×</button>
    </div>`;
  }).join('');
  updateDayFoldSummaries();
}

function machineEditorRowHTML(m) {
  return `<div class="ms-row">
    <input type="text" data-mname value="${esc(m && m.name ? m.name : '')}" placeholder="名称">
    <input type="text" data-munit value="${esc(m && m.unit ? m.unit : '台')}" placeholder="单位">
    <input type="number" inputmode="decimal" min="0" step="0.5" data-mhours value="${m && m.hours ? esc(m.hours) : ''}" placeholder="小时">
    <button type="button" class="icon-btn" data-mup aria-label="上移">↑</button>
    <button type="button" class="icon-btn" data-mdown aria-label="下移">↓</button>
    <button type="button" class="icon-btn" data-mdel2 aria-label="删除">×</button>
  </div>`;
}

function renderMachineEditor(wrap, list) {
  if (!wrap) return;
  wrap.innerHTML = (list || []).map(machineEditorRowHTML).join('');
}

function readMachineEditor(wrap) {
  const out = [];
  if (!wrap) return out;
  for (const row of wrap.querySelectorAll('.ms-row')) {
    const name = String((row.querySelector('[data-mname]') || {}).value || '').trim();
    if (!name) continue;
    const unit = String((row.querySelector('[data-munit]') || {}).value || '').trim() || '台';
    const hours = num((row.querySelector('[data-mhours]') || {}).value);
    out.push({ name, unit, hours });
  }
  return out;
}

function setupMachineEditorEvents(wrap) {
  if (!wrap) return;
  wrap.addEventListener('click', e => {
    const row = e.target.closest('.ms-row');
    if (!row) return;
    if (e.target.closest('[data-mdel2]')) { row.remove(); showSettingsDirty(); return; }
    if (e.target.closest('[data-mup]')) {
      const prev = row.previousElementSibling;
      if (prev) { row.parentNode.insertBefore(row, prev); showSettingsDirty(); }
      return;
    }
    if (e.target.closest('[data-mdown]')) {
      const next = row.nextElementSibling;
      if (next) { row.parentNode.insertBefore(next, row); showSettingsDirty(); }
    }
  });
  wrap.addEventListener('input', e => { if (e.target.closest('.ms-row')) showSettingsDirty(); });
}

function addMachine(name = '', count = 0) {
  if (!state.form) return;
  const def = name ? machineCatalog().find(m => m.name === name) : null;
  if (name) {
    const found = state.form.machinery.find(m => String(m.name || '').trim() === name);
    if (found) {
      found.count = num(found.count) + (count || 1);
      renderMachineList();
      scheduleDraft();
      return;
    }
  }
  state.form.machinery.push({ name, count, unit: def ? def.unit : '辆', hours: def ? def.hours : 0 });
  renderMachineList();
  scheduleDraft();
}

/* ---------- 任务（组对/安装/螺栓...） ---------- */

function renderTaskTypeQuick() {
  const wrap = $('#taskTypeQuick');
  if (!wrap) return;
  wrap.innerHTML = taskCatalog().map(t => `<button type="button" class="type-chip" data-add-type="${esc(t.key)}">＋ ${esc(t.name)}</button>`).join('');
}

function unitOptions(selected) {
  const units = [...(db.settings.units || DEFAULT_UNITS)];
  if (selected && !units.includes(selected)) units.push(selected);
  return units.map(u => `<option ${selected === u ? 'selected' : ''}>${esc(u)}</option>`).join('');
}

function taskRecentList(field) {
  if (!['area', 'axis', 'desc'].includes(field)) return [];
  const store = readLsJson(TASK_RECENT_KEY, {});
  return cleanList(store && store[field]);
}

function noteTaskRecent(field, value) {
  if (!['area', 'axis', 'desc'].includes(field)) return;
  const v = String(value || '').trim();
  if (!v) return;
  const store = readLsJson(TASK_RECENT_KEY, {});
  const arr = Array.isArray(store[field]) ? store[field] : [];
  store[field] = [v, ...arr.filter(x => x !== v)].slice(0, 5);
  writeLsJson(TASK_RECENT_KEY, store);
}

function taskFieldPresetList(field, current, area) {
  const preset = (db.settings && db.settings.taskPresets && db.settings.taskPresets[field]) || [];
  const recent = taskRecentList(field);
  const out = [];
  const seen = new Set();
  const add = v => { const x = String(v || '').trim(); if (!x || seen.has(x)) return; seen.add(x); out.push(x); };
  if (field === 'axis') for (const v of axisDefaultsForArea(area)) add(v);
  for (const v of preset) add(v);
  for (const v of recent) add(v);
  if (field === 'area') for (const k of projectAreaPresetsFor(currentProjectKey())) add(k);
  return out;
}

function taskPresetOptionsHTML(field, current, area) {
  const list = taskFieldPresetList(field, current, area);
  return '<option value="">预设</option>' + list.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
}

function refreshTaskCardAxisPresets(card) {
  if (!card || !state.form) return;
  const t = state.form.tasks[Number(card.dataset.idx)];
  if (!t) return;
  const sel = card.querySelector('select[data-tpreset="axis"]');
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = taskPresetOptionsHTML('axis', t.axis, t.area);
  sel.value = cur && [...sel.options].some(o => o.value === cur) ? cur : '';
}

function taskCardHTML(t, i) {
  const def = taskTypeByKey(t.typeKey);
  const typeOpts = taskCatalog().map(x => `<option value="${esc(x.key)}" ${x.key === t.typeKey ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const statusOpts = TASK_STATUS_OPTIONS.map(x => `<option value="${x.value}" ${x.value === t.status ? 'selected' : ''}>${esc(x.label)}</option>`).join('');
  return `<div class="task-card" data-idx="${i}">
    <div class="task-head">
      <select data-tf="typeKey" aria-label="任务类型">${typeOpts}</select>
      <button type="button" class="icon-btn" data-tdel="${i}" aria-label="删除任务">×</button>
    </div>
    <div class="task-grid">
      <label class="tp-field"><span>区域</span><span class="tp-line"><input type="text" data-tf="area" value="${esc(t.area)}" placeholder="如 PR-12-M3"><select class="tp-select" data-tpreset="area" aria-label="选择区域预设">${taskPresetOptionsHTML('area', t.area)}</select></span></label>
      <label class="tp-field"><span>轴线</span><span class="tp-line"><input type="text" data-tf="axis" value="${esc(t.axis)}" placeholder="如 12-13轴"><select class="tp-select" data-tpreset="axis" aria-label="选择轴线预设">${taskPresetOptionsHTML('axis', t.axis, t.area)}</select></span></label>
      <label class="wide tp-field"><span>内容</span><span class="tp-line"><input type="text" data-tf="desc" value="${esc(t.desc)}" placeholder="如 横梁 / 斜撑 / 倒运"><select class="tp-select" data-tpreset="desc" aria-label="选择内容预设">${taskPresetOptionsHTML('desc', t.desc)}</select></span></label>
      <label><span>数量</span><input type="number" inputmode="decimal" min="0" step="1" data-tf="qty" value="${t.qty ? esc(t.qty) : ''}" placeholder="0"></label>
    </div>
    <details class="task-adv"><summary>更多（单位 / 人数）</summary>
      <div class="task-adv-grid">
        <label><span>单位</span><select data-tf="unit">${unitOptions(t.unit || (def && def.unit) || '件')}</select></label>
        <label><span>人数</span><input type="number" inputmode="numeric" min="0" step="1" data-tf="persons" value="${t.persons ? esc(t.persons) : ''}" placeholder="0"></label>
      </div>
    </details>
    <div class="task-status-row">
      <label><span>状态</span><select data-tf="status">${statusOpts}</select></label>
      ${t.status !== 'done' ? `<label class="task-issue"><span>原因</span><input type="text" data-tf="issue" value="${esc(t.issue)}" placeholder="如 待材料 / 与土建冲突"></label>` : ''}
    </div>
    <div class="task-preview" data-tpreview>${esc(taskReportSentence(t))}</div>
  </div>`;
}

function renderTaskList() {
  const wrap = $('#taskList');
  if (!wrap || !state.form) return;
  if (!state.form.tasks.length) {
    wrap.innerHTML = '<div class="empty-tip">暂无任务，点上方类型按钮添加（组对、安装、螺栓紧固、倒运…）。</div>';
    return;
  }
  wrap.innerHTML = state.form.tasks.map((t, i) => taskCardHTML(t, i)).join('');
}

function addTaskOfType(key) {
  if (!state.form) return;
  const def = taskTypeByKey(key) || { unit: '件' };
  const task = normalizeTask({ typeKey: key, unit: def.unit || '件' });
  state.form.tasks.push(task);
  renderTaskList();
  renderDerived();
  scheduleDraft();
  const cards = $$('#taskList .task-card');
  if (cards.length) cards[cards.length - 1].scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function updateTaskPreview(i) {
  const t = state.form.tasks[i];
  if (!t) return;
  const card = document.querySelector(`#taskList .task-card[data-idx="${i}"]`);
  if (!card) return;
  const pv = card.querySelector('[data-tpreview]');
  if (pv) pv.textContent = taskReportSentence(t);
}

/* ---------- 问题与报验 / 吨位 / 明日安排 ---------- */

function issueLinesForForm(f) {
  const lines = [];
  for (const m of normalizeManualIssues(f.manualIssues)) {
    lines.push(m.area ? `${m.area}：${m.text}` : m.text);
  }
  for (const t of (f.tasks || [])) {
    if (t.status && t.status !== 'done') lines.push(taskReportSentence(t));
  }
  for (const [areaId, status] of Object.entries(f.areaStatus || {})) {
    if (status !== 'pending_inspection') continue;
    const area = areaById(areaId);
    if (area) lines.push(`${area.name}：安装完成待报验`);
  }
  return lines;
}

function issueLinesForRecord(rec) {
  return issueLinesForForm({ tasks: rec.tasks || [], areaStatus: rec.areaStatus || {}, manualIssues: rec.manualIssues || [] });
}

function planTextForReport(rec) {
  const lines = [];
  for (const l of String(rec.plan || '').split(/\r?\n/)) {
    const s = l.trim();
    if (s) lines.push(s);
  }
  for (const t of (rec.tasks || [])) {
    if (t.status === 'done' || t.planInclude === false) continue;
    const s = taskSentence(t);
    if (s && !lines.includes(s)) lines.push(s);
  }
  for (const m of normalizeManualIssues(rec.manualIssues)) {
    if (!m.toPlan) continue;
    const s = m.area ? `${m.area}：${m.text}` : m.text;
    if (s && !lines.includes(s)) lines.push(s);
  }
  return lines.length ? lines.join('\n') : '暂无。';
}

function manualIssueHTML(m, i) {
  return `<div class="manual-issue-item">
    <div class="mi-main"><span class="mi-area">${m.area ? esc(m.area) : '未指定区域'}</span>${esc(m.text)}${m.toPlan ? ' <span class="hint-inline">带入明日安排</span>' : ''}</div>
    <button type="button" class="btn mini" data-del-manual-issue="${i}">删除</button>
  </div>`;
}

function renderIssues() {
  if (!state.form) return;
  const el = $('#issueList');
  const lines = issueLinesForForm(state.form);
  const manual = normalizeManualIssues(state.form.manualIssues);
  const auto = [];
  for (const t of (state.form.tasks || [])) {
    if (t.status && t.status !== 'done') auto.push(taskReportSentence(t));
  }
  for (const [areaId, status] of Object.entries(state.form.areaStatus || {})) {
    if (status !== 'pending_inspection') continue;
    const area = areaById(areaId);
    if (area) auto.push(`${area.name}：安装完成待报验`);
  }
  if (el) {
    el.innerHTML = auto.length
      ? `<ul class="issue-list">${auto.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`
      : '<div class="empty-tip">暂无自动问题与报验</div>';
  }
  const mel = $('#manualIssueList');
  if (mel) mel.innerHTML = manual.length ? manual.map(manualIssueHTML).join('') : '';
  const sc = $('#issueStripCount');
  if (sc) sc.textContent = `${lines.length} 条`;
  updatePlanStripCount();
}

function renderTonnage() {
  const el = $('#tonnageList');
  if (!el || !state.form) return;
  if (!db.areas.length) {
    el.innerHTML = '<div class="empty-tip">还没有图纸清单，导入安装图 PDF 后自动计算区域吨位。</div>';
    return;
  }
  const f = state.form;
  const base = state.baseInstalled || new Map();
  const extraByArea = new Map();
  for (const w of f.works || []) {
    if (!w.areaId) continue;
    if (!extraByArea.has(w.areaId)) extraByArea.set(w.areaId, []);
    extraByArea.get(w.areaId).push(...(w.codes || []));
  }
  const curRec = { id: state.editingId, date: f.date, team: f.team, parts: f.parts || [], works: f.works || [] };
  el.innerHTML = db.areas.map(area => {
    const extra = extraByArea.get(area.id) || [];
    const hasOverride = area.planTons != null && area.planTons !== '' && Number.isFinite(Number(area.planTons));
    const autoPlan = areaTotals(area).weight / 1000;
    let todayKg, cumTon, planTon;
    const ps = partsAreaStats(area, curRec);
    if (ps && ps.planKg > 0) {
      todayKg = ps.todayKg;
      cumTon = ps.cumKg / 1000;
      planTon = hasOverride ? Number(area.planTons) : ps.planKg / 1000;
    } else {
      const baseP = progressForArea(area, base, []);
      const cumP = progressForArea(area, base, extra);
      todayKg = Math.max(0, cumP.doneWeight - baseP.doneWeight);
      cumTon = cumP.doneWeight / 1000;
      planTon = hasOverride ? Number(area.planTons) : autoPlan;
    }
    const statusVal = f.areaStatus[area.id] || '';
    const statusOpts = ['<option value="">状态</option>'].concat(
      AREA_STATUS_OPTIONS.map(o => `<option value="${o.value}" ${statusVal === o.value ? 'selected' : ''}>${o.label}</option>`)
    ).join('');
    return `<div class="ton-row" data-area-id="${esc(area.id)}">
      <div class="ton-head">
        <b>${esc(shortAreaName(area.name))}</b>
        <select data-area-status="${esc(area.id)}" aria-label="区域状态">${statusOpts}</select>
      </div>
      <div class="ton-line">
        今日 <b>${fmtTon(todayKg / 1000)}</b> t · 累计 <b>${fmtTon(cumTon)}</b> / 计划
        <input type="number" inputmode="decimal" min="0" step="0.01" data-area-plan="${esc(area.id)}" value="${hasOverride ? esc(fmtTon(area.planTons)) : ''}" placeholder="${fmtTon(autoPlan)}" aria-label="计划吨位"> t（${pctText(cumTon, planTon)}%）
      </div>
      <div class="bar"><i style="width:${pctNum(cumTon, planTon).toFixed(1)}%"></i></div>
    </div>`;
  }).join('');
}

function renderAutoPlan() {
  const el = $('#autoPlanList');
  if (!el || !state.form) return;
  const items = [];
  state.form.tasks.forEach((t, idx) => {
    if (t.status !== 'done') items.push({ t, idx });
  });
  el.innerHTML = items.length ? items.map(({ t, idx }) =>
    `<label class="auto-plan-item"><input type="checkbox" data-task-idx="${idx}" ${t.planInclude !== false ? 'checked' : ''}><span>${esc(taskSentence(t))}</span></label>`
  ).join('') : '';
}

function renderYesterdayTodo() {
  const card = $('#yesterdayCard');
  const list = $('#yesterdayList');
  const from = $('#yesterdayFrom');
  if (!card || !state.form) return;
  const hasRec = db.records.some(r => r.date === state.form.date);
  const prev = prevRecord(state.form.date);
  if (hasRec || !prev) { card.hidden = true; return; }
  const text = planTextForReport(prev);
  if (!text || text === '暂无。') { card.hidden = true; return; }
  card.hidden = false;
  if (from) from.textContent = `来自 ${fmtDateDot(prev.date)} 的计划`;
  if (list) list.innerHTML = text.split('\n').map(l => `<li>${esc(l)}</li>`).join('');
}

function updateBomBadge() {
  const el = $('#bomBadge');
  if (!el || !state.form) return;
  let n = 0;
  for (const w of state.form.works || []) n += (w.codes || []).length;
  el.textContent = `${n} 件`;
}

function renderDerived() {
  if (!state.form) return;
  renderIssues();
  renderTonnage();
  renderAutoPlan();
  renderYesterdayTodo();
  updateBomBadge();
  updateDayFoldSummaries();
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
  renderTonnage();
  updateBomBadge();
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
  let html = `已选 <b>${fmtNum(qty)}</b> 件（<b>${entries.length}</b> 个编号），折合 <b>${fmtTon(wt / 1000)} t</b>`;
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
  state.copiedFrom = '';
  setLaborInputs();
  renderLaborWorkers();
  updateLaborSummary();
  scheduleDraft();
  toast('已清空人工');
}

function clearMachineSection() {
  if (!state.form) return;
  if (!state.form.machinery.length) { toast('机具已是空的'); return; }
  state.form.machinery = [];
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
  renderTonnage();
  updateBomBadge();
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
  const tasks = (f.tasks || []).filter(taskHasContent).map(t => normalizeTask(t));
  const areaStatus = {};
  for (const [id, st] of Object.entries(f.areaStatus || {})) {
    if (id && ['installing', 'pending_inspection', 'accepted'].includes(st)) areaStatus[id] = st;
  }
  const lp = normalizeLabor(f.labor);
  const machinery = (f.machinery || [])
    .filter(m => m && String(m.name || '').trim() && num(m.count) > 0)
    .map(m => ({ name: String(m.name).trim(), count: num(m.count), unit: m.unit || '辆', hours: num(m.hours) }));
  return {
    id: existing ? existing.id : uid('rec'),
    date: f.date,
    team: String(f.team || db.settings.team || '').trim(),
    plan: String(f.plan || '').trim(),
    // 人工主数据（v1.2 版结构：主体 / 起重 × 人种 + 加班）
    labor: lp,
    // v1.3 兼容镜像字段：回退到 v1.3 后仍可读取人工
    manpower: legacyLaborToManpower(lp),
    machinery,
    // v1.2 兼容镜像字段：回退旧版后旧版仍可读取
    machines: legacyMachinesFromMachinery(machinery),
    tasks,
    areaStatus,
    works,
    parts: normalizeParts(f.parts, window.recordPartAreas(f)),
    ignored: normalizeIgnored(f.ignored),
    manualIssues: normalizeManualIssues(f.manualIssues),
    createdAt: existing ? (existing.createdAt || now) : now,
    updatedAt: now
  };
}

function generateFromForm() {
  if (!state.form) return;
  if (!db.areas.length && projectSupports3d(currentProjectKey())) {
    toast('还没有图纸清单，请先到「数据」页导入图纸 PDF');
    showView('data');
    return;
  }
  const rec = formToRecord();
  const lt = laborTotals(rec.labor);
  if (!rec.works.length && !rec.tasks.length && !rec.machinery.length && !Object.keys(rec.areaStatus).length && !(rec.parts || []).length && lt.people === 0 && !rec.plan && !normalizeManualIssues(rec.manualIssues).length) {
    toast('还没有填写任何内容');
    return;
  }

  clearTimeout(draftTimer);
  const idx = db.records.findIndex(r => r.id === rec.id);
  if (idx >= 0) db.records[idx] = rec;
  else db.records.push(rec);
  delete db.drafts[rec.date];
  saveDb();
  cloudAfterLocalSave();

  const savedDate = rec.date;
  const backToToday = savedDate !== isoDate();
  if (backToToday) {
    clearTimeout(draftTimer);
    loadToday(isoDate());
    showView('today');
    toast(`已保存 ${fmtDateDot(savedDate)} 日报，已回到今天`);
    return;
  }
  state.form = recordToForm(rec);
  state.editingId = rec.id;
  state.baseInstalled = computeInstalledMap(rec.id);
  state.dirty = false;
  state.copiedFrom = '';
  state.wizardStep = 4;
  refreshTodayUI();
  updateLastSaved();

  showView('today');
  const text = buildReportText(rec);
  showOutput(text);
  applyWizardUI({ noPreview: true });
  toast('已保存并生成日报');

  const out = $('#reportOutputWrap');
  if (out) {
    out.classList.remove('flash');
    void out.offsetWidth;
    out.classList.add('flash');
  }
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
      const t = laborTotals(rec.labor || legacyLaborFromManpower(rec.manpower));
      peopleDays += t.people;
      otHours += t.ot;
    }
  }
  return { start, end, recordCount, newCodes, newQty, newWeight: round2(newWeight), peopleDays, otHours };
}

function recordBrief(rec) {
  const parts = [];
  for (const t of (rec.tasks || [])) {
    if (taskHasContent(t)) parts.push(taskReportSentence(t));
  }
  for (const w of rec.works || []) {
    const area = areaById(w.areaId);
    if (!area) continue;
    const entries = selectedEntries(area, w.codes || []);
    if (entries.length) {
      const qty = entryQty(entries);
      const wt = entryWeight(entries);
      let seg = `${shortAreaName(area.name)} ${entries.length}个编号 · ${fmtNum(qty)}件 · ${fmtTon(wt / 1000)}t`;
      if (w.desc) seg += ` · ${w.desc}`;
      parts.push(seg);
    } else if (w.desc) {
      parts.push(`${shortAreaName(area.name)} ${w.desc}`);
    }
  }
  let s = parts.length ? parts.join('；') : '无工程量';
  const lt = laborTotals(rec.labor || legacyLaborFromManpower(rec.manpower));
  s += ` · 人工${fmtNum(lt.people)}人`;
  if (lt.ot > 0) s += ` · 加班${fmtNum(lt.ot)}人·时`;
  if ((rec.machinery || []).length) s += ` · 机具${rec.machinery.length}项`;
  return s;
}

function areaStatusLabel(st) {
  return st === 'installing' ? '安装中' : st === 'pending_inspection' ? '安装完成待报验' : st === 'accepted' ? '报验通过' : '';
}

function dailyAddedStats() {
  const recs = [...db.records].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.updatedAt || 0).localeCompare(String(b.updatedAt || 0)));
  const installed = new Map();
  const seen = new Set();
  const areaById = new Map(db.areas.map(a => [String(a.id), a]));
  const out = [];
  for (const rec of recs) {
    if (seen.has(rec.date)) continue;
    seen.add(rec.date);
    let qty = 0, weight = 0;
    const codes = new Set();
    for (const w of (rec.works || [])) {
      const aid = String(w.areaId || '');
      const area = areaById.get(aid);
      if (!area) continue;
      if (!installed.has(aid)) installed.set(aid, new Map());
      const im = installed.get(aid);
      const items = area.items || [];
      const totalByCode = new Map();
      for (const it of items) totalByCode.set(it.code, it);
      for (const code of (w.codes || [])) {
        const it = totalByCode.get(code);
        if (!it) continue;
        const limit = Math.max(0, Math.round(Number(it.qty) || 0));
        const cur = im.get(code) || 0;
        if (cur >= limit) continue;
        im.set(code, cur + 1);
        qty += 1;
        weight += limit > 0 ? (Number(it.total) || 0) / limit : 0;
        codes.add(code);
      }
    }
    out.push({ date: rec.date, qty, weight, codes, record: rec });
  }
  return out;
}

function renderProgress() {
  const el = $('#progressContent');
  if (!el) return;
  const filter = $('#progressAreaFilter');
  const curFilter = String(state.progressArea || 'all');
  if (filter) {
    filter.innerHTML = '<option value="all">全部工段</option>' + db.areas.map(a =>
      `<option value="${esc(a.id)}" ${curFilter === a.id ? 'selected' : ''}>${esc(a.name || a.id)}</option>`).join('');
    filter.value = (curFilter !== 'all' && db.areas.some(a => a.id === curFilter)) ? curFilter : 'all';
  }
  if (!db.areas.length) {
    el.innerHTML = `<div class="card"><div class="empty-tip">还没有导入图纸清单，暂无累计数据。<br>
      <button type="button" class="btn small" data-goto="data" style="margin-top:8px">去导入图纸 PDF</button></div></div>`;
    return;
  }

  const installedMap = computeInstalledMap(null);
  const areasToShow = db.areas.filter(a => curFilter === 'all' || a.id === curFilter);
  const areaStats = [];
  let totalCodes = 0, totalDoneCodes = 0;
  let totalQty = 0, totalDoneQty = 0;
  let totalWeight = 0, totalDoneWeight = 0;
  for (const area of areasToShow) {
    const p = progressForArea(area, installedMap, []);
    areaStats.push({ area, p });
    totalCodes += p.totalCodes;
    totalDoneCodes += p.doneCodes;
    totalQty += p.totalQty;
    totalDoneQty += p.doneQty;
    totalWeight += p.totalWeight;
    totalDoneWeight += p.doneWeight;
  }

  const latestStatus = new Map();
  const sortedRecs = [...db.records].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.updatedAt || 0).localeCompare(String(b.updatedAt || 0)));
  for (const rec of sortedRecs) {
    for (const [aid, st] of Object.entries(rec.areaStatus || {})) latestStatus.set(String(aid), st);
  }

  const w = weeklyStats();
  const records = [...db.records].sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) ||
    String(b.updatedAt || 0).localeCompare(String(a.updatedAt || 0))
  );

  const addedByDate = new Map(dailyAddedStats().map(x => [x.date, x]));
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = isoDate(d);
    const ad = addedByDate.get(key);
    days.push({ key, weight: ad ? ad.weight : 0, qty: ad ? ad.qty : 0 });
  }
  const maxDayWeight = Math.max(1, ...days.map(d => d.weight));
  const weekChart = `<div class="week-chart">${days.map(d =>
    `<div class="week-col"><div class="week-bar" style="height:${Math.max(4, Math.round(d.weight / maxDayWeight * 100))}%" title="${d.key} ${fmtTon(d.weight / 1000)} t"></div><span>${d.key.slice(5).replace('-', '.')}</span><em>${d.weight ? fmtTon(d.weight / 1000) : ''}</em></div>`).join('')}</div>`;

  let html = `
    <div class="card">
      <div class="card-head"><h2>总体进度</h2><span class="hint-inline">${areasToShow.length} 个区域</span></div>
      <div class="stat-grid">
        <div class="stat"><b>${totalDoneCodes} / ${totalCodes}</b><span>完成编号（${pctText(totalDoneCodes, totalCodes)}%）</span></div>
        <div class="stat"><b>${fmtNum(totalDoneQty)} / ${fmtNum(totalQty)}</b><span>完成件数（${pctText(totalDoneQty, totalQty)}%）</span></div>
        <div class="stat"><b>${fmtTon(totalDoneWeight / 1000)} t</b><span>完成重量 / 总重 ${fmtTon(totalWeight / 1000)} t</span></div>
        <div class="stat"><b>${pctText(totalDoneWeight, totalWeight)}%</b><span>重量进度</span></div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>近 7 天新增吨位</h2><span class="hint-inline">按编号完成折算</span></div>
      ${weekChart}
      <div class="hint">柱子上方数字单位 t（今日新增 = 当天成功保存的日报里新完成的编号折算重量）。</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>本周新增</h2><span class="hint-inline">${fmtDateDot(w.start)} – ${fmtDateDot(w.end)}</span></div>
      <div class="stat-grid">
        <div class="stat"><b>${w.newCodes}</b><span>新完成编号（${w.recordCount} 天日报）</span></div>
        <div class="stat"><b>${fmtNum(w.newQty)} 件</b><span>折合工程量 ${fmtTon(w.newWeight / 1000)} t</span></div>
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
    const st = latestStatus.get(String(area.id)) || '';
    const stLabel = areaStatusLabel(st);
    const barCls = st === 'accepted' ? 'bar bar-accepted' : st === 'pending_inspection' ? 'bar bar-pending' : 'bar';
    html += `
      <div class="card area-card status-${st || 'none'}">
        <div class="card-head"><h3>${esc(area.name)} <small>${esc(area.drawingNo || '')}</small></h3>
          ${stLabel ? `<span class="area-stat-status ${st === 'accepted' ? 'accepted' : st === 'pending_inspection' ? 'pending' : ''}">${esc(stLabel)}</span>` : ''}</div>
        <div class="progress-line">
          <div class="progress-label"><span>编号</span><b>${p.doneCodes}/${p.totalCodes}（${pctText(p.doneCodes, p.totalCodes)}%）</b></div>
          <div class="${barCls}"><i style="width:${pctNum(p.doneCodes, p.totalCodes).toFixed(1)}%"></i></div>
        </div>
        <div class="progress-line">
          <div class="progress-label"><span>件数</span><b>${fmtNum(p.doneQty)}/${fmtNum(p.totalQty)}（${pctText(p.doneQty, p.totalQty)}%）</b></div>
          <div class="${barCls}"><i style="width:${pctNum(p.doneQty, p.totalQty).toFixed(1)}%"></i></div>
        </div>
        <div class="progress-line">
          <div class="progress-label"><span>重量</span><b>${fmtTon(p.doneWeight / 1000)}/${fmtTon(p.totalWeight / 1000)} t（${pctText(p.doneWeight, p.totalWeight)}%）</b></div>
          <div class="${barCls}"><i style="width:${pctNum(p.doneWeight, p.totalWeight).toFixed(1)}%"></i></div>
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
        <div class="area-meta">${area.drawingNo ? esc(area.drawingNo) + ' · ' : ''}${t.codes} 个编号 · ${fmtNum(t.qty)} 件 · ${fmtWeight(t.weight)} kg${area.planTons != null ? ' · 计划 ' + fmtTon(area.planTons) + ' t' : ''}</div>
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
    version: DB_VERSION,
    schemaVersion: DB_VERSION,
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

function settingsNowLabel() {
  const d = new Date();
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function setSettingsStatus(text) {
  const el = $('#settingsDirtyHint');
  if (!el) return;
  const t = $('#settingsSaveText');
  if (t) t.textContent = text;
  else el.textContent = text;
}

function showSettingsDirty() {
  state.settingsDirty = true;
  const el = $('#settingsDirtyHint');
  if (el) el.classList.add('dirty');
  setSettingsStatus('有修改，正在自动保存…');
  scheduleSettingsAutoSave();
}

function clearSettingsDirty(text) {
  state.settingsDirty = false;
  const el = $('#settingsDirtyHint');
  if (el) el.classList.remove('dirty');
  setSettingsStatus(text || '设置修改后会自动保存');
}

function scheduleSettingsAutoSave() {
  clearTimeout(state.settingsTimer);
  state.settingsTimer = setTimeout(() => {
    state.settingsTimer = null;
    saveAllSettings({ auto: true, silent: true });
  }, 450);
}

function flushSettingsAutoSave() {
  if (!state.settingsDirty) return false;
  clearTimeout(state.settingsTimer);
  state.settingsTimer = null;
  return saveAllSettings({ auto: true, silent: true });
}

function restoreRecommendedSettings() {
  if (!confirm('按 M1–M5 模型图纸恢复推荐预制（设备模板、任务类型库、字段预设、单位列表）？\n不会修改队伍名称、日报模板、人员名单和已保存的日报。')) return;
  db.settings.machineCatalog = DEFAULT_MACHINE_CATALOG.map(m => ({ ...m }));
  db.settings.taskCatalog = DEFAULT_TASK_CATALOG.map(t => ({ ...t }));
  db.settings.taskPresets = { area: projectAreaPresetsFor(currentProjectKey()), axis: [...DEFAULT_TASK_PRESETS.axis], desc: [...DEFAULT_TASK_PRESETS.desc] };
  db.settings.units = [...DEFAULT_UNITS];
  db.settings.presetRev = RECOMMENDED_SETTINGS_REV;
  saveDb();
  syncSettingsUI();
  renderMachineList();
  clearSettingsDirty('已恢复推荐预制 ' + settingsNowLabel());
  toast('已恢复推荐预制');
}

function workerRowHTML(name) {
  return `<div class="pe-row" data-pe-row><input type="text" data-worker-input value="${esc(name || '')}" placeholder="姓名"><button type="button" class="icon-btn" data-pe-up aria-label="上移">↑</button><button type="button" class="icon-btn" data-pe-down aria-label="下移">↓</button><button type="button" class="icon-btn" data-pe-del aria-label="删除">×</button></div>`;
}

function renderWorkerSettingsEditor() {
  const wrap = $('#workerSettings');
  if (!wrap) return;
  const names = normalizeWorkers(db.settings.workerNames);
  wrap.innerHTML = names.length ? names.map(workerRowHTML).join('') : '<div class="empty-tip">还没有人员，点下方「添加人员」</div>';
}

function collectWorkerSettings() {
  const wrap = $('#workerSettings');
  if (!wrap) return [];
  return normalizeWorkers($$('[data-worker-input]', wrap).map(i => i.value));
}

function presetRowHTML(value) {
  return `<div class="pe-row" data-pe-row><input type="text" data-preset-input value="${esc(value || '')}" placeholder="输入预设值"><button type="button" class="icon-btn" data-pe-up aria-label="上移">↑</button><button type="button" class="icon-btn" data-pe-down aria-label="下移">↓</button><button type="button" class="icon-btn" data-pe-del aria-label="删除">×</button></div>`;
}

function renderTaskPresetsEditor() {
  const presets = normalizeTaskPresets(db.settings.taskPresets);
  for (const { key } of TASK_PRESET_KINDS) {
    const wrap = $('#taskPreset' + key.charAt(0).toUpperCase() + key.slice(1));
    if (!wrap) continue;
    wrap.innerHTML = presets[key].length ? presets[key].map(presetRowHTML).join('') : '<div class="empty-tip">暂无预设，点上方「添加」</div>';
  }
}

function collectTaskPresetsFromEditor() {
  const out = {};
  for (const { key } of TASK_PRESET_KINDS) {
    const wrap = $('#taskPreset' + key.charAt(0).toUpperCase() + key.slice(1));
    out[key] = wrap ? [...new Set($$('[data-preset-input]', wrap).map(i => String(i.value || '').trim()).filter(Boolean))] : [];
  }
  return normalizeTaskPresets(out);
}

function syncSettingsUI() {
  const teamInput = $('#settingsTeam');
  const tplInput = $('#settingsTemplate');
  const projSel = $('#projectSelect');
  const verEl = $('#appVersionText');
  if (verEl) verEl.textContent = APP_VERSION;
  if (teamInput) teamInput.value = db.settings.team || '';
  if (projSel) {
    const pk = currentProjectKey();
    projSel.innerHTML = Object.keys(PROJECTS_CFG).map(k => `<option value="${esc(k)}" ${k === pk ? 'selected' : ''}>${esc(projectCfg(k).name || k)}</option>`).join('');
    projSel.value = pk;
  }
  if (tplInput) tplInput.value = db.settings.template || DEFAULT_TEMPLATE;
  renderMachineEditor($('#machineSettingsRows'), machineCatalog());
  const units = $('#settingsUnits');
  if (units) units.value = (db.settings.units || []).join('、');
  renderTaskCatalogEditor(db.settings.taskCatalog || DEFAULT_TASK_CATALOG);
  renderWorkerSettingsEditor();
  renderTaskPresetsEditor();
  applyDisplayPrefs();
  renderModelSettingsPanel();
  updateHeaderTitle();
  updateAreaBadge();
  applyProjectUi();
}

function taskTypeEditorRowHTML(t) {
  const stages = TASK_STAGES.map(s => `<option value="${s.value}" ${s.value === (t.stage || 'none') ? 'selected' : ''}>${s.label}</option>`).join('');
  return `<div class="tt-row" data-key="${esc(t.key || '')}">
    <div class="tt-line">
      <input type="text" data-tt="name" value="${esc(t.name || '')}" placeholder="类型名，如 安装">
      <input type="text" data-tt="unit" value="${esc(t.unit || '')}" placeholder="单位">
      <select data-tt="stage">${stages}</select>
      <button type="button" class="icon-btn" data-tt-del aria-label="删除类型">×</button>
    </div>
    <input type="text" data-tt="template" value="${esc(t.template || '')}" placeholder="{area} {axis} {desc}{type} {qty}{unit}{persons}">
  </div>`;
}

function renderTaskCatalogEditor(list) {
  const wrap = $('#taskTypeSettings');
  if (!wrap) return;
  const arr = Array.isArray(list) && list.length ? list : DEFAULT_TASK_CATALOG;
  wrap.innerHTML = arr.map(taskTypeEditorRowHTML).join('');
}

function collectTaskCatalogFromEditor() {
  const rows = $$('#taskTypeSettings .tt-row');
  const out = [];
  for (const row of rows) {
    const name = String((row.querySelector('[data-tt="name"]') || {}).value || '').trim();
    if (!name) continue;
    const unit = String((row.querySelector('[data-tt="unit"]') || {}).value || '').trim() || '件';
    const stage = String((row.querySelector('[data-tt="stage"]') || {}).value || 'none');
    const template = String((row.querySelector('[data-tt="template"]') || {}).value || '').trim() ||
      '{area} {axis} {desc}{type} {qty}{unit}{persons}';
    out.push({ key: row.dataset.key || uid('t'), name, unit, stage, template });
  }
  return out;
}

function parseMachineCatalogText(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    let parts = s.split(/[，,\t]+/).map(x => x.trim()).filter(Boolean);
    if (parts.length === 1) parts = s.split(/\s+/).filter(Boolean);
    const name = parts[0] || '';
    if (!name) continue;
    out.push({ name, unit: parts[1] || '辆', hours: num(parts[2]) });
  }
  return out;
}

function saveAllSettings(opts = {}) {
  if (!state.settingsDirty && opts.auto) return false;
  const teamEl = $('#settingsTeam');
  if (!teamEl) return false;
  const oldTeam = db.settings.team || '';
  const oldProject = currentProjectKey();
  const team = String(teamEl.value || '').trim() || '606';
  const projSel = $('#projectSelect');
  const newProject = (projSel && PROJECTS_CFG[String(projSel.value || '').trim().toUpperCase()]) ? String(projSel.value).trim().toUpperCase() : oldProject;
  const template = String(($('#settingsTemplate') || {}).value || '').trim() || DEFAULT_TEMPLATE;
  const mcat = readMachineEditor($('#machineSettingsRows'));
  const unitsRaw = String(($('#settingsUnits') || {}).value || '');
  const units = [...new Set(unitsRaw.split(/[，,、\s]+/).map(x => x.trim()).filter(Boolean))];
  const tc = collectTaskCatalogFromEditor();
  db.settings.team = team;
  db.settings.projectKey = newProject;
  db.settings.teamProjects = [newProject];
  if (newProject !== oldProject) {
    db.settings.currentArea = projectDefaultAreaFor(newProject);
    db.settings.taskPresets = Object.assign({}, db.settings.taskPresets, { area: projectAreaPresetsFor(newProject) });
    applyProjectUi();
    try { resetModelViewer(); } catch (e) {}
  }
  db.settings.template = template;
  db.settings.machineCatalog = mcat.length ? normalizeMachineCatalog(mcat) : DEFAULT_MACHINE_CATALOG.map(m => ({ ...m }));
  db.settings.units = units.length ? units : [...DEFAULT_UNITS];
  db.settings.taskCatalog = tc.length ? normalizeTaskCatalog(tc) : DEFAULT_TASK_CATALOG.map(t => ({ ...t }));
  db.settings.workerNames = collectWorkerSettings();
  db.settings.taskPresets = collectTaskPresetsFromEditor();
  db.settings.presetRev = RECOMMENDED_SETTINGS_REV;
  saveDb();
  if (state.form && (!state.form.team || state.form.team === oldTeam) && team !== oldTeam) {
    state.form.team = team;
    scheduleDraft();
  }
  clearSettingsDirty((opts.auto ? '已自动保存 ' : '已保存 ') + settingsNowLabel());
  updateHeaderTitle();
  updateAreaBadge();
  refreshTodayUI();
  renderModelSettingsPanel();
  renderMachineList();
  if (!opts.silent) toast(opts.toastText || '全部设置已保存');
  return true;
}

function saveSettings() {
  return saveAllSettings({ toastText: '全部设置已保存' });
}

function saveConfig() {
  return saveAllSettings({ toastText: '全部设置已保存' });
}

/* ================= 版本与回退 ================= */

// 生成 v1.2 旧版可直接导入的备份数据（回退旧版时使用）
function buildLegacyBackupData() {
  return {
    app: 'workload-daily',
    version: 2,
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    settings: { team: db.settings.team, template: V12_DEFAULT_TEMPLATE },
    areas: db.areas,
    records: db.records.map(rec => ({
      id: rec.id,
      date: rec.date,
      team: rec.team,
      plan: rec.plan || '',
      labor: rec.labor || legacyLaborFromManpower(rec.manpower),
      machines: legacyMachinesFromMachinery(rec.machinery ||
        (rec.machines || []).map(m => ({ name: m && m.name, count: m && m.qty, unit: m && m.unit }))),
      works: rec.works || [],
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt
    })),
    drafts: {}
  };
}

async function exportLegacyBackup() {
  const status = $('#versionStatus');
  const data = buildLegacyBackupData();
  const json = JSON.stringify(data, null, 2);
  const name = `施工日报回退备份-v1.2兼容-${isoDate().replace(/-/g, '')}.json`;
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      if (status) status.textContent = '旧版兼容备份已通过系统分享保存。';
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
    if (status) status.textContent = '已下载旧版兼容备份：' + name;
  } catch (e) {
    if (status) status.textContent = '导出失败：' + (e && e.message ? e.message : e);
  }
}

let pendingUpdate = null;
let lastUpdateCheckAt = 0;

function versionNums(v) {
  return String(v || '').trim().replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0);
}

function isNewerVersion(remote, local) {
  const a = versionNums(remote);
  const b = versionNums(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

async function fetchJsonNoCache(url) {
  const res = await fetch(url + (url.includes('?') ? '&' : '?') + '_t=' + Date.now(), { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function updateNotesFromData(data, version) {
  if (!data) return [];
  if (Array.isArray(data)) {
    const hit = data.find(x => x && String(x.version || '') === version);
    return hit && Array.isArray(hit.notes) ? hit.notes.map(String) : [];
  }
  if (Array.isArray(data.notes)) return data.notes.map(String);
  if (data.notes && Array.isArray(data.notes[version])) return data.notes[version].map(String);
  if (Array.isArray(data.items)) {
    const hit = data.items.find(x => x && String(x.version || '') === version);
    if (!hit) return [];
    return Array.isArray(hit.notes) ? hit.notes.map(String) : [String(hit.notes || '')].filter(Boolean);
  }
  if (data.items && Array.isArray(data.items[version])) return data.items[version].map(String);
  return [];
}

function showAppUpdateBanner(version) {
  const banner = $('#appUpdateBanner');
  const text = $('#appUpdateText');
  if (text) text.textContent = `发现新版本 ${version}（当前 ${APP_VERSION}）`;
  if (banner) banner.hidden = false;
}

function hideAppUpdateBanner() {
  const banner = $('#appUpdateBanner');
  if (banner) banner.hidden = true;
}

function openUpdateSheet() {
  if (!pendingUpdate) return;
  const title = $('#updateSheetTitle');
  if (title) title.textContent = `更新内容 ${pendingUpdate.version}`;
  const body = $('#updateNotesBody');
  if (body) {
    const notes = Array.isArray(pendingUpdate.notes) ? pendingUpdate.notes : [];
    body.innerHTML = `<p class="hint">当前版本 ${esc(APP_VERSION)} → 新版本 ${esc(pendingUpdate.version)}</p>` +
      (notes.length ? `<ul class="update-list">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p>发现新版本，建议更新体验最新内容。</p>') +
      '<p class="hint">点「立即更新」会先保存草稿，只清理页面缓存并刷新；本地数据和已下载的 3D 模型不会丢失。</p>';
  }
  const sheet = $('#updateSheet');
  if (sheet) sheet.hidden = false;
}

async function checkAppUpdate(opts = {}) {
  const manual = !!opts.manual;
  const now = Date.now();
  if (!manual && now - lastUpdateCheckAt < 15000) return { skipped: true };
  lastUpdateCheckAt = now;
  const status = $('#versionStatus');
  if (manual && status) status.textContent = '正在检查更新…';
  if (!navigator.onLine) {
    if (manual) {
      toast('当前离线，联网后再检查更新');
      if (status) status.textContent = '离线，联网后再检查更新';
    }
    return { online: false, hasUpdate: false };
  }
  try {
    const ver = await fetchJsonNoCache('./version.json');
    const rv = String((ver && (ver.version || ver.appVersion)) || '').trim();
    if (!rv) throw new Error('版本信息为空');
    if (!isNewerVersion(rv, APP_VERSION)) {
      pendingUpdate = null;
      hideAppUpdateBanner();
      if (manual) {
        if (status) status.textContent = `已是最新版本（${APP_VERSION}）`;
        toast('已是最新版本');
      }
      return { online: true, hasUpdate: false, version: rv };
    }
    let notes = [];
    try {
      const up = await fetchJsonNoCache('./updates.json');
      notes = updateNotesFromData(up, rv);
    } catch (e) { /* 更新说明可不存在 */ }
    pendingUpdate = { version: rv, notes };
    const ignored = (() => { try { return localStorage.getItem(UPDATE_IGNORE_KEY) || ''; } catch (e) { return ''; } })();
    if (manual || ignored !== rv) showAppUpdateBanner(rv);
    else hideAppUpdateBanner();
    if (manual) {
      if (status) status.textContent = `发现新版本 ${rv}（当前 ${APP_VERSION}）`;
      openUpdateSheet();
    }
    return { online: true, hasUpdate: true, version: rv };
  } catch (e) {
    if (manual) {
      const msg = e && e.message ? e.message : String(e);
      if (status) status.textContent = '检查更新失败：' + msg;
      toast('检查更新失败，请稍后再试');
    }
    return { online: !!navigator.onLine, hasUpdate: false, error: String(e) };
  }
}

async function checkForUpdate() {
  return checkAppUpdate({ manual: true });
}

async function applyAppUpdate() {
  try { savingDraftNow(); } catch (e) {}
  toast('正在更新…');
  const status = $('#versionStatus');
  if (status) status.textContent = '正在更新到新版本…';
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        if (reg.update) await reg.update();
      }
    }
  } catch (e) { /* 忽略，继续清缓存刷新 */ }
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      for (const k of keys) {
        if (String(k).startsWith('workload-') && !String(k).startsWith('workload-models-')) await caches.delete(k);
      }
    }
  } catch (e) {}
  try {
    const url = new URL(location.href);
    url.searchParams.set('_v', String(Date.now()));
    location.replace(url.toString());
  } catch (e) {
    window.location.reload();
  }
}

/* ================= 视图切换 ================= */

function showView(view, sub) {
  if (state.view === 'more' && state.moreTab === 'settings' && state.settingsDirty) flushSettingsAutoSave();
  if (view === 'model') {
    if (!projectSupports3d(currentProjectKey())) { toast('当前项目未配置 3D 模型'); return; }
    openModelView(); return;
  }
  if (view === 'labor' || view === 'machine' || view === 'works') {
    state.wizardStep = view === 'labor' ? 1 : view === 'machine' ? 2 : 3;
    showView('today');
    return;
  }
  const legacy = { progress: 'more', data: 'more', settings: 'more' };
  let target = legacy[view] || view;
  let moreTab = legacy[view] ? view : sub;
  state.view = target;
  $$('.view').forEach(sec => { sec.hidden = sec.id !== 'view-' + target; });
  $$('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.view === target));
  const moreBtn = $('#moreBtn');
  if (moreBtn) moreBtn.classList.toggle('active', target === 'more');

  if (target === 'more') {
    showMoreTab(moreTab || state.moreTab || 'progress');
  } else if (target === 'today' || target === 'labor' || target === 'machine' || target === 'works') {
    refreshTodayUI();
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function showMoreTab(tab) {
  const t = (tab === 'progress' || tab === 'data' || tab === 'settings') ? tab : 'progress';
  if (state.moreTab === 'settings' && t !== 'settings' && state.settingsDirty) flushSettingsAutoSave();
  state.moreTab = t;
  $$('.more-tab').forEach(btn => btn.classList.toggle('active', btn.dataset.moreTab === t));
  $$('.more-pane').forEach(p => { p.hidden = p.id !== 'view-' + t; });
  if (t === 'progress') renderProgress();
  if (t === 'data') renderAreas();
  if (t === 'settings') {
    if (state.settingsDirty) flushSettingsAutoSave();
    syncSettingsUI();
    renderModelSettingsPanel();
  }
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

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { lastHiddenAt = Date.now(); return; }
    if (document.visibilityState === 'visible' && lastHiddenAt && (Date.now() - lastHiddenAt) > 800) resetToTodayOnOpen();
  });
  window.addEventListener('pageshow', e => { if (e.persisted) resetToTodayOnOpen(); });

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

  // 人工输入（v1.2 版：主体/起重 × 中方/巴工/阿工 + 加班人数/时长）
  $('#view-labor').addEventListener('input', e => {
    if (!state.form) return;
    const inp = e.target.closest('[data-labor]');
    if (!inp) return;
    const [g, k] = String(inp.dataset.labor || '').split('.');
    if (!state.form.labor[g]) return;
    state.form.labor[g][k] = num(inp.value);
    updateLaborSummary();
    scheduleDraft();
  });
  $('#view-labor').addEventListener('click', e => {
    const btn = e.target.closest('[data-ot-all]');
    if (!btn || !state.form) return;
    const g = btn.dataset.otAll;
    if (!state.form.labor[g]) return;
    const L = state.form.labor[g];
    const people = laborGroupPeople(L);
    if (people <= 0) { toast('请先填写该组人数'); return; }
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
    const m = state.form.machinery[idx];
    if (!m || !f) return;
    m[f] = (f === 'count' || f === 'hours') ? num(e.target.value) : e.target.value;
    scheduleDraft();
  };
  $('#machineList').addEventListener('input', updateMachineField);
  $('#machineList').addEventListener('change', updateMachineField);
  $('#machineList').addEventListener('click', e => {
    const btn = e.target.closest('[data-mdel]');
    if (!btn || !state.form) return;
    state.form.machinery.splice(Number(btn.dataset.mdel), 1);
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

  // 任务（组对/安装/螺栓...）
  $('#taskTypeQuick').addEventListener('click', e => {
    const btn = e.target.closest('[data-add-type]');
    if (!btn || !state.form) return;
    addTaskOfType(btn.dataset.addType);
  });
  const taskList = $('#taskList');
  taskList.addEventListener('input', e => {
    if (!state.form) return;
    const card = e.target.closest('.task-card');
    const field = e.target.dataset.tf;
    if (!card || !field) return;
    const idx = Number(card.dataset.idx);
    const t = state.form.tasks[idx];
    if (!t) return;
    if (field === 'qty' || field === 'persons') t[field] = num(e.target.value);
    else if (field !== 'typeKey' && field !== 'status' && field !== 'unit') t[field] = e.target.value;
    if (field === 'area') refreshTaskCardAxisPresets(card);
    updateTaskPreview(idx);
    renderIssues();
    renderAutoPlan();
    scheduleDraft();
  });
  taskList.addEventListener('change', e => {
    if (!state.form) return;
    const card = e.target.closest('.task-card');
    const field = e.target.dataset.tf;
    if (!card || !field) return;
    const idx = Number(card.dataset.idx);
    const t = state.form.tasks[idx];
    if (!t) return;
    if (field === 'typeKey') {
      t.typeKey = e.target.value;
      const def = taskTypeByKey(t.typeKey);
      if (def) {
        t.unit = def.unit || t.unit;
        const sel = card.querySelector('[data-tf="unit"]');
        if (sel) {
          if (!Array.from(sel.options).some(o => o.value === t.unit)) sel.add(new Option(t.unit, t.unit));
          sel.value = t.unit;
        }
      }
      updateTaskPreview(idx);
      renderAutoPlan();
      scheduleDraft();
    } else if (field === 'status') {
      t.status = e.target.value;
      renderTaskList();
      renderDerived();
      scheduleDraft();
    } else if (field === 'unit') {
      t.unit = e.target.value;
      updateTaskPreview(idx);
      renderIssues();
      renderAutoPlan();
      scheduleDraft();
    }
  });
  taskList.addEventListener('click', e => {
    const del = e.target.closest('[data-tdel]');
    if (!del || !state.form) return;
    state.form.tasks.splice(Number(del.dataset.tdel), 1);
    renderTaskList();
    renderDerived();
    scheduleDraft();
  });

  // 区域状态 / 计划吨位 / 自动明日安排
  const tonnageList = $('#tonnageList');
  if (tonnageList) {
    tonnageList.addEventListener('change', e => {
      if (!state.form) return;
      const st = e.target.closest('[data-area-status]');
      if (st) {
        const id = st.dataset.areaStatus;
        if (st.value) state.form.areaStatus[id] = st.value;
        else delete state.form.areaStatus[id];
        renderIssues();
        scheduleDraft();
        return;
      }
      const pl = e.target.closest('[data-area-plan]');
      if (pl) {
        const area = areaById(pl.dataset.areaPlan);
        if (!area) return;
        const v = String(pl.value || '').trim();
        area.planTons = v === '' ? null : num(v);
        saveDb();
        renderTonnage();
        toast('已更新计划吨位');
      }
    });
  }
  const autoPlanList = $('#autoPlanList');
  if (autoPlanList) {
    autoPlanList.addEventListener('change', e => {
      const cb = e.target.closest('[data-task-idx]');
      if (!cb || !state.form) return;
      const t = state.form.tasks[Number(cb.dataset.taskIdx)];
      if (t) {
        t.planInclude = cb.checked;
        scheduleDraft();
      }
    });
  }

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
  const saveAllBtn = $('#saveSettingsBtn');
  if (saveAllBtn) saveAllBtn.addEventListener('click', saveSettings);
  const resetTplBtn = $('#resetTemplateBtn');
  if (resetTplBtn) resetTplBtn.addEventListener('click', () => {
    $('#settingsTemplate').value = DEFAULT_TEMPLATE;
    showSettingsDirty();
    toast('已恢复默认模板，正在保存');
  });
  const saveConfigBtn = $('#saveConfigBtn');
  if (saveConfigBtn) saveConfigBtn.addEventListener('click', saveConfig);
  const restoreBtn = $('#restoreRecommendedBtn');
  if (restoreBtn) restoreBtn.addEventListener('click', restoreRecommendedSettings);
  const addTaskTypeBtn = $('#addTaskTypeBtn');
  if (addTaskTypeBtn) addTaskTypeBtn.addEventListener('click', () => {
    const wrap = $('#taskTypeSettings');
    if (!wrap) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = taskTypeEditorRowHTML({ key: '', name: '', unit: '件', stage: 'none', template: '{area} {axis} {desc}{type} {qty}{unit}{persons}' });
    wrap.appendChild(tmp.firstElementChild);
    showSettingsDirty();
  });
  const resetTaskTypesBtn = $('#resetTaskTypesBtn');
  if (resetTaskTypesBtn) resetTaskTypesBtn.addEventListener('click', () => {
    renderTaskCatalogEditor(DEFAULT_TASK_CATALOG);
    showSettingsDirty();
    toast('已恢复推荐任务类型，正在保存');
  });
  const checkUpdateBtn = $('#checkUpdateBtn');
  if (checkUpdateBtn) checkUpdateBtn.addEventListener('click', checkForUpdate);
  const exportLegacyBtn = $('#exportLegacyBtn');
  if (exportLegacyBtn) exportLegacyBtn.addEventListener('click', exportLegacyBackup);
  const ttWrap = $('#taskTypeSettings');
  if (ttWrap) ttWrap.addEventListener('click', e => {
    const del = e.target.closest('[data-tt-del]');
    if (!del) return;
    const row = del.closest('.tt-row');
    if (row) { row.remove(); showSettingsDirty(); }
  });

  // 网络状态
  window.addEventListener('online', updateNetBadge);
  window.addEventListener('offline', updateNetBadge);

  // 切到后台 / 关闭前立即保存草稿，避免 iOS 杀进程丢最后输入
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(draftTimer);
      savingDraftNow();
      if (state.settingsDirty) flushSettingsAutoSave();
    }
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(draftTimer);
    savingDraftNow();
    if (state.settingsDirty) flushSettingsAutoSave();
  });
}

function updateNetBadge(skipCloud) {
  const el = $('#netBadge');
  if (!el) return;
  if (navigator.onLine) {
    el.textContent = '离线可用';
    el.classList.remove('offline');
  } else {
    el.textContent = '已离线 · 仍可使用';
    el.classList.add('offline');
  }
  updateCloudPill();
  if (!skipCloud && navigator.onLine && cloudConfigured()) cloudAutoSync({ silent: true });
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

/* ================= v1.28.5: 3D 组件按需加载（启动时不再下载/解析 600KB three.js） ================= */
let threeLoaderPromise = null;
function ensureThree() {
  if (window.THREE) return Promise.resolve(window.THREE);
  if (!threeLoaderPromise) {
    threeLoaderPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = './vendor/three.min.js';
      s.async = true;
      s.onload = () => {
        if (window.THREE) resolve(window.THREE);
        else { threeLoaderPromise = null; reject(new Error('3D 组件加载失败，请刷新重试')); }
      };
      s.onerror = () => { threeLoaderPromise = null; s.remove(); reject(new Error('3D 组件加载失败，请检查网络后重试')); };
      document.head.appendChild(s);
    });
  }
  return threeLoaderPromise;
}

/* ================= 3D 模型选件（v1.5） ================= */

const MODEL_INDEX_CACHE_KEY = 'workload-model-index-v1';

function readLsJson(key, fallback) {
  try {
    const s = localStorage.getItem(key);
    return s ? JSON.parse(s) : fallback;
  } catch (e) { return fallback; }
}

function writeLsJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 忽略存储异常 */ }
}

function modelManifestCacheKey(areaId) { return 'workload-model-manifest-' + areaId; }
function modelCacheName(areaId, version) { return 'workload-models-' + areaId + '-' + version; }
function modelFileUrl(areaId, file, version) {
  return `./models/${encodeURIComponent(areaId)}/${String(file).replace(/^\.\//, '')}?v=${encodeURIComponent(version)}`;
}

function normalizePart(p, recordAreas = []) {
  if (!p || typeof p !== 'object') return null;
  const id = String(p.id || '').trim();
  if (!id) return null;
  const out = {
    id,
    areaId: window.resolvePartArea(p, recordAreas),
    mark: String(p.mark || '').trim(),
    kind: String(p.kind || 'part').trim(),
    spec: String(p.spec || '').trim(),
    qty: Math.max(1, Math.round(Number(p.qty) || 1)),
    len: Number.isFinite(Number(p.len)) ? Number(p.len) : 0,
    mainId: String(p.mainId || '').trim(),
    via: String(p.via || p.mainId || id).trim(),
    source: 'model'
  };
  if (p.axis) out.axis = String(p.axis).trim();
  if (p.elevation !== undefined && p.elevation !== null && p.elevation !== '') out.elevation = String(p.elevation).trim();
  if (p.orientText) out.orientText = String(p.orientText).trim();
  if (p.installed) out.installed = true;
  return out;
}

function normalizeParts(list, recordAreas = []) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const p = normalizePart(raw, recordAreas);
    if (!p) continue;
    if (p.areaId) {
      const key = p.areaId + '\u0000' + p.id;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(p);
  }
  return out;
}

function normalizeIgnored(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(x => String(x || '').trim()).filter(Boolean))];
}

function partKindLabel(kind) {
  const map = { column: '钢柱', beam: '钢梁', brace: '支撑', plate: '连接板', angle: '角钢', bolt: '螺栓' };
  return map[kind] || kind || '零件';
}

/* ---------- 已装台账 / 与旧记录的兼容 ---------- */

function computeInstalledParts(excludeRecordId, areaId = '') {
  const explicit = new Map();
  const oldCounts = new Map();
  const wantArea = String(areaId || '').trim();
  for (const rec of cloudSourceRecords(excludeRecordId)) {
    const skipRec = false;
    const parts = Array.isArray(rec.parts) ? rec.parts : [];
    const coveredByMark = new Map();
    for (const p of parts) {
      if (!p || !p.id) continue;
      if (wantArea && String(p.areaId || '') !== wantArea) continue;
      if (skipRec && !p.installed) continue;
      explicit.set(String(p.id), rec.date);
      if (p.kind !== 'bolt' && p.mark) {
        const m = String(p.mark);
        coveredByMark.set(m, (coveredByMark.get(m) || 0) + 1);
      }
    }
    if (skipRec) continue;
    const fromWorks = new Map();
    for (const w of rec.works || []) {
      if (wantArea && String(w.areaId || '') !== wantArea) continue;
      for (const c of w.codes || []) fromWorks.set(c, (fromWorks.get(c) || 0) + 1);
    }
    for (const [mark, count] of fromWorks) {
      const rem = Math.max(0, count - (coveredByMark.get(mark) || 0));
      if (rem <= 0) continue;
      const cur = oldCounts.get(mark) || { count: 0, date: '' };
      cur.count += rem;
      if (!cur.date || String(rec.date) > String(cur.date)) cur.date = rec.date;
      oldCounts.set(mark, cur);
    }
  }
  return { explicit, oldCounts };
}

function greenSetForModel(model, installed) {
  const green = new Map();
  if (!installed) return green;
  for (const [id, date] of installed.explicit) green.set(String(id), date);
  if (!model || !Array.isArray(model.parts) || !installed.oldCounts.size) return green;
  const byMark = new Map();
  for (const p of model.parts) {
    if (!p || p.kind === 'bolt' || !p.mark) continue;
    const m = String(p.mark);
    if (!byMark.has(m)) byMark.set(m, []);
    byMark.get(m).push(p);
  }
  for (const [mark, oc] of installed.oldCounts) {
    const list = byMark.get(mark) || [];
    let left = oc.count;
    for (const p of list) {
      if (left <= 0) break;
      const id = String(p.id);
      if (green.has(id)) continue;
      green.set(id, oc.date);
      left -= 1;
    }
  }
  return green;
}

/* ---------- 区域 / 编号联动 ---------- */

function modelAreaId() {
  const pk = currentProjectKey();
  const areas = teamAreaList();
  const cur = String((db.settings && db.settings.currentArea) || '').trim();
  if (areas.length) return areas.includes(cur) ? cur : projectDefaultAreaFor(pk);
  return cur || projectDefaultAreaFor(pk);
}

function modelArea() {
  const id = modelAreaId();
  const exact = (db.areas || []).find(a => String(a.id) === id || String(a.name || '').includes(id) || String(a.drawingNo || '').includes(id));
  if (exact) return exact;
  const parts = id.split('-');
  const short = parts.slice(-2).join('-');
  const byShort = (db.areas || []).find(a => {
    const nm = String(a.name || '') + ' ' + String(a.drawingNo || '');
    return nm.includes(short) || (parts.length > 1 && nm.includes(parts[parts.length - 1]));
  });
  if (byShort) return byShort;
  return (db.areas || []).length === 1 ? db.areas[0] : null;
}

function ensureWorksForArea(areaId) {
  let w = (state.form.works || []).find(x => x.areaId === areaId);
  if (!w) {
    w = { areaId, desc: '', codes: [] };
    state.form.works.push(w);
  }
  return w;
}

function partBomLimit(area, mark) {
  const it = (area.items || []).find(x => x.code === mark);
  if (!it) return 0;
  return Math.max(0, Math.round(Number(it.qty) || 0));
}

function addCodeForPart(part) {
  if (!part || part.kind === 'bolt' || !state.form) return false;
  const mark = String(part.mark || '').trim();
  if (!mark) return false;
  const area = modelArea();
  if (!area) return false;
  const limit = partBomLimit(area, mark);
  if (!limit) return false;
  const w = ensureWorksForArea(area.id);
  const used = (w.codes || []).filter(c => c === mark).length;
  if (used >= limit) return false;
  w.codes.push(mark);
  return true;
}

function removeCodeForPart(part) {
  if (!part || part.kind === 'bolt' || !state.form) return;
  const mark = String(part.mark || '').trim();
  if (!mark) return;
  const areas = state.form.works || [];
  const area = modelArea();
  const ordered = area ? areas.filter(w => w.areaId === area.id).concat(areas.filter(w => w.areaId !== area.id)) : areas;
  for (const w of ordered) {
    const codes = w.codes || [];
    const idx = codes.lastIndexOf(mark);
    if (idx >= 0) { codes.splice(idx, 1); return; }
  }
}

function takeSelectionSnapshot() {
  if (!state.form) return null;
  return {
    parts: JSON.parse(JSON.stringify(state.form.parts || [])),
    ignored: [...(state.form.ignored || [])],
    works: JSON.parse(JSON.stringify(state.form.works || []))
  };
}

function restoreSelectionSnapshot(snap) {
  if (!snap || !state.form) return;
  state.form.parts = (snap.parts || []).map(p => ({ ...p }));
  state.form.ignored = [...(snap.ignored || [])];
  state.form.works = (snap.works || []).map(w => ({ areaId: w.areaId, desc: w.desc || '', codes: [...(w.codes || [])] }));
}

function addPartEntry(part, viaId, extra) {
  if (!state.form || !part) return false;
  const id = String(part.id);
  const entryArea = String(part.areaId || (mv && mv.areaId) || modelAreaId() || '').trim();
  if ((state.form.parts || []).some(p => String(p.id) === id && String(p.areaId || entryArea) === entryArea)) return false;
  const mp = (mv && mv.partsById) ? mv.partsById.get(id) : null;
  const src = (part && (part.axis || part.elevation !== undefined || part.orientText)) ? part : (mp || part);
  const entry = {
    id,
    areaId: entryArea,
    mark: part.mark || '',
    kind: part.kind || 'part',
    spec: part.spec || '',
    qty: Math.max(1, Math.round(Number(part.qty) || 1)),
    len: Number(part.length || part.len) || 0,
    mainId: part.mainId || viaId || id,
    via: viaId || id,
    source: 'model'
  };
  if (src && src.axis) entry.axis = String(src.axis).trim();
  if (src && src.elevation !== undefined && src.elevation !== null && src.elevation !== '') entry.elevation = String(src.elevation).trim();
  if (src && src.orientText) entry.orientText = String(src.orientText).trim();
  if (extra && typeof extra === 'object') Object.assign(entry, extra);
  if (!state.form.parts) state.form.parts = [];
  if (!state.form.ignored) state.form.ignored = [];
  state.form.parts.push(entry);
  addCodeForPart(entry);
  return true;
}

function countFormParts(parts) {
  let mains = 0, links = 0, boltSets = 0;
  for (const p of parts || []) {
    if (p.kind === 'bolt') boltSets += Math.max(1, Math.round(Number(p.qty) || 1));
    else if (String(p.via || p.id) === String(p.id)) mains += 1;
    else links += 1;
  }
  return { mains, links, boltSets };
}

function todayPartsDetailHTML() {
  const parts = (state.form && state.form.parts) || [];
  if (!parts.length) return '<div class="empty-tip">今天还没有模型选件</div>';
  const mains = parts.filter(p => String(p.via || p.id) === String(p.id));
  const children = new Map();
  const orphans = [];
  for (const p of parts) {
    const via = String(p.via || p.id);
    if (via === String(p.id)) continue;
    if (parts.some(x => String(x.id) === via)) {
      if (!children.has(via)) children.set(via, []);
      children.get(via).push(p);
    } else orphans.push(p);
  }
  const undoBtn = id => `<button type="button" class="btn mini" data-undo-part="${esc(id)}">撤销</button>`;
  const partsText = list => list.map(c => {
    if (c.kind === 'bolt') return `螺栓 ${esc(c.spec || '')} ×${fmtNum(c.qty)} 套`;
    return `${esc(c.mark ? c.mark + ' ' : '')}${esc(c.spec || '')}${(Number(c.qty) || 1) > 1 ? ' ×' + fmtNum(c.qty) : ''}`;
  }).join('、');
  let html = '';
  for (const m of mains) {
    const ch = children.get(String(m.id)) || [];
    const title = `${esc(m.mark ? m.mark + ' · ' : '')}${esc(m.spec || partKindLabel(m.kind))}${m.len ? ' · 长 ' + fmtNum(m.len) : ''}`;
    html += `<div class="today-model-item">
      <div class="tmi-head"><div class="tmi-title">${title}</div><div class="tmi-btns">${undoBtn(m.id)}</div></div>
      <div class="tmi-sub">${ch.length ? '配套：' + partsText(ch) : '无配套连接件'}</div>
    </div>`;
  }
  for (const o of orphans) {
    html += `<div class="today-model-item">
      <div class="tmi-head"><div class="tmi-title">${esc(o.mark ? o.mark + ' · ' : '')}${esc(o.spec || partKindLabel(o.kind))}</div><div class="tmi-btns">${undoBtn(o.id)}</div></div>
      <div class="tmi-sub">${o.kind === 'bolt' ? `螺栓 ×${fmtNum(o.qty)} 套` : '连接件'}</div>
    </div>`;
  }
  return html;
}

function openFormPartDetail(partId) {
  const id = String(partId || '');
  const parts = (state.form && state.form.parts) || [];
  const fp = parts.find(p => String(p.id) === id);
  if (!fp) return;
  const sheet = $('#detailSheet'), body = $('#detailBody'), actions = $('#detailActions');
  if (!body) return;
  mv.detailPartId = '';
  const rows = [];
  rows.push(['编号', `<b>${esc(fp.mark || '—')}</b>`]);
  rows.push(['规格', esc(fp.spec || '—')]);
  rows.push(['长度', fp.len ? fmtNum(fp.len) + ' mm' : '—']);
  rows.push(['类型', esc(partKindLabel(fp.kind))]);
  if (fp.axis) rows.push(['轴线', esc(fp.axis)]);
  if (fp.elevation) rows.push(['标高', esc(fp.elevation)]);
  if (fp.orientText) rows.push(['安装位置', esc(fp.orientText)]);
  rows.push(['状态', fp.installed ? '已标已装（今日）' : '今日已选']);
  body.innerHTML = rows.map(r => `<div class="db-row"><span class="db-label">${r[0]}</span><span>${r[1]}</span></div>`).join('') +
    '<div class="hint">打开 3D 模型可查看配套连接件和模型内定位。</div>';
  if (actions) actions.innerHTML = fp.installed
    ? `<button type="button" class="btn small danger ghost" data-form-undo-installed="${esc(id)}">撤销已装</button>`
    : `<button type="button" class="btn small danger ghost" data-form-remove="${esc(id)}">移出今日</button>`;
  if (sheet) sheet.hidden = false;
}

function openTodayPartDetail(partId) {
  const id = String(partId || '');
  if (!id) return;
  if (mv.partsById.has(id)) openPartDetail(id);
  else openFormPartDetail(id);
}

function renderTodayModelPanel() {
  const wrap = $('#todayModelList');
  const sum = $('#modelTodaySummary');
  const countEl = $('#todayPartsCount');
  if (!wrap || !state.form) return;
  const parts = state.form.parts || [];
  const counts = countFormParts(parts);
  if (sum) {
    sum.textContent = parts.length
      ? `今日模型选件：主件 ${counts.mains} 件 · 连接板/角钢 ${counts.links} 件 · 螺栓 ${fmtNum(counts.boltSets)} 套`
      : '今日还没有模型选件；点「打开 3D 模型选件」在模型里点选主件。';
  }
  const mains = parts.filter(p => String(p.via || p.id) === String(p.id));
  if (countEl) countEl.textContent = `${mains.length} 件`;
  if (!parts.length) { wrap.innerHTML = '<div class="empty-tip">今天还没有模型选件</div>'; return; }
  if (!mains.length) { wrap.innerHTML = `<div class="tmi-compact">今日连接件/螺栓 ${parts.length} 件（无主件）</div>`; return; }
  wrap.className = 'today-model-chips';
  wrap.innerHTML = mains.map(m => {
    const ch = parts.filter(p => String(p.via || '') === String(m.id) && String(p.id) !== String(m.id));
    const label = m.mark || m.spec || partKindLabel(m.kind);
    const tip = [m.mark, m.spec, m.axis, m.installed ? '已装' : '', ch.length ? ('配套 ' + ch.length + ' 项') : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="tm-chip${m.installed ? ' installed' : ''}" data-today-detail="${esc(m.id)}" title="${esc(tip)}">${esc(label)}${ch.length ? `<em>+${ch.length}</em>` : ''}</button>`;
  }).join('');
  updateDayFoldSummaries();
}

function removePartsFromForm(idSet, areaId = '') {
  if (!state.form) return;
  const a = String(areaId || '');
  const inArea = p => (!a || !p || !p.areaId || String(p.areaId) === a);
  const removed = (state.form.parts || []).filter(p => idSet.has(String(p.id)) && inArea(p));
  state.form.parts = (state.form.parts || []).filter(p => !(idSet.has(String(p.id)) && inArea(p)));
  for (const p of removed) removeCodeForPart(p);
  state.form.ignored = (state.form.ignored || []).filter(id => !idSet.has(String(id)));
  state.lastOp = null;
  scheduleDraft();
  refreshTodayUI();
}

function removeTodayPartByTap(part) {
  if (!state.form || !part) return false;
  const id = String(part.id);
  const curArea = String(part.areaId || (mv && mv.areaId) || modelAreaId() || '');
  const inArea = p => { const a = String((p && p.areaId) || ''); return !a || a === curArea; };
  const parts = state.form.parts || [];
  if (!parts.some(p => String(p.id) === id && inArea(p))) return false;
  const snapshot = takeSelectionSnapshot();
  // 主件移出时，连带移除通过它加入的配套连接件/螺栓（只处理当前工段）
  const removeIds = new Set([id]);
  for (const p of parts) {
    if (String(p.id) === id || !inArea(p)) continue;
    if (String(p.via || '') === id || String(p.mainId || '') === id) removeIds.add(String(p.id));
  }
  const removed = parts.filter(p => removeIds.has(String(p.id)) && inArea(p));
  state.form.parts = parts.filter(p => !(removeIds.has(String(p.id)) && inArea(p)));
  for (const p of removed) removeCodeForPart(p);
  state.form.ignored = (state.form.ignored || []).filter(x => !removeIds.has(String(x)));
  const label = part.mark || part.spec || '主件';
  const extra = removed.length > 1 ? `（含配套 ${removed.length - 1} 件）` : '';
  const text = `已移出今日：${label}${extra}`;
  state.lastOp = { type: 'modelAdd', snapshot, text };
  refreshTodayUI();
  syncModelSelectionState();
  scheduleDraft();
  showModelToast(text);
  return true;
}

function undoTodayPart(partId) {
  if (!state.form) return;
  const curArea = modelAreaId();
  const all = state.form.parts || [];
  const sameArea = p => { const a = String((p && p.areaId) || ''); return !a || a === curArea; };
  const part = all.find(p => String(p.id) === String(partId) && sameArea(p)) || all.find(p => String(p.id) === String(partId));
  if (!part) return;
  const partArea = String(part.areaId || '');
  const inPartArea = p => { const a = String((p && p.areaId) || ''); return !partArea || !a || a === partArea; };
  const isMain = String(part.via || part.id) === String(part.id);
  const set = new Set([String(partId)]);
  if (isMain) {
    const linked = (state.form.parts || []).filter(p => inPartArea(p) && String(p.via) === String(part.id) && String(p.id) !== String(part.id));
    if (linked.length) {
      const join = confirm(`撤销主件「${part.mark || part.spec || partKindLabel(part.kind)}」时，要把它配套加入的 ${linked.length} 件连接件/螺栓一起撤销吗？\n确定＝一起撤销；取消＝只撤销主件。`);
      if (join) for (const p of linked) set.add(String(p.id));
    } else if (!confirm(`确定撤销「${part.mark || part.spec || partKindLabel(part.kind)}」？`)) {
      return;
    }
  } else if (!confirm(`确定撤销这行模型选件（${part.mark || part.spec || partKindLabel(part.kind)}）？`)) {
    return;
  }
  removePartsFromForm(set, partArea);
  toast('已撤销');
}

/* ---------- 漏检逻辑 ---------- */

function linksForMain(model, mainId, mark) {
  const mains = model && model.links && model.links.mains ? model.links.mains : null;
  if (mains && mains[String(mainId)] && Array.isArray(mains[String(mainId)].connectors)) {
    return mains[String(mainId)].connectors;
  }
  const marks = model && model.links && model.links.marks ? model.links.marks : null;
  if (marks && mark && marks[String(mark)] && Array.isArray(marks[String(mark)].connectors)) {
    return marks[String(mark)].connectors;
  }
  return [];
}

function connectorPartObject(model, c, main) {
  const cp = model.partsById.get(String(c.partId));
  return {
    id: String(c.partId),
    mark: c.mark || (cp && cp.mark) || '',
    kind: c.kind || (cp && cp.kind) || 'plate',
    spec: c.spec || (cp && cp.spec) || '',
    qty: Math.max(1, Math.round(Number(c.qty) || (cp && cp.qty) || 1)),
    len: cp ? (Number(cp.length) || 0) : 0,
    length: cp ? (Number(cp.length) || 0) : 0,
    mainId: main ? String(main.id) : '',
    selectable: false
  };
}

function missingConnectorsFor(mainPart, todayIds, green, ignored) {
  const list = linksForMain(mv, mainPart.id, mainPart.mark);
  const seen = new Set();
  const out = [];
  for (const c of list) {
    const id = String(c.partId || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (green.has(id) || todayIds.has(id) || ignored.has(id)) continue;
    out.push(connectorPartObject(mv, c, mainPart));
  }
  return out;
}

/* ---------- 3D 查看器 ---------- */

const mv = {
  open: false,
  loaded: false,
  eventsBound: false,
  areaId: '',
  version: '',
  manifest: null,
  parts: [],
  partsById: new Map(),
  links: { mains: {}, marks: {} },
  connectorMains: new Map(),
  scene: null,
  camera: null,
  renderer: null,
  mesh: null,
  colors: null,
  gridGroup: null,
  facePart: null,
  fullIndex: null,
  fullFacePart: null,
  faceCount: 0,
  filterMode: 'all',
  recentIds: [],
  raycaster: null,
  green: new Map(),
  todayIds: new Set(),
  selectedId: null,
  center: null,
  target: null,
  bounds: null,
  baseRadius: 0,
  radius: 0,
  theta: Math.PI / 4,
  phi: Math.PI / 6,
  flashId: '',
  flashIds: null,
  flashOn: false,
  flashTimer: null,
  leak: null,
  miss: null,
  toastSnapshot: null,
  filterRest: false,
  selectionBox: null,
  legendMode: '',
  batchMode: false,
  batchIds: new Set(),
  detailPartId: null,
  review: null
};
let modelPromptAction = null;
let modelIndexAreas = [];
let modelInstalledVersions = {};
let modelInstalledScanned = false;

/* ---------- 3D 分类筛选 / 最近点选（v1.10） ---------- */

const MODEL_RECENT_LS_PREFIX = 'workload-model-recent-v1:';
function modelRecentStorageKey(areaId) { return MODEL_RECENT_LS_PREFIX + String(areaId || modelAreaId()); }
function loadModelRecentIds(areaId) {
  const arr = readLsJson(modelRecentStorageKey(areaId), []);
  return Array.isArray(arr) ? arr.map(String).filter(Boolean) : [];
}
function saveModelRecentIds(areaId, ids) { writeLsJson(modelRecentStorageKey(areaId), ids.slice(0, 6)); }
function pushModelRecent(partId) {
  const id = String(partId || '');
  if (!id || !mv.partsById.has(id)) return;
  const list = loadModelRecentIds(mv.areaId).filter(x => x !== id);
  list.unshift(id);
  const trimmed = list.slice(0, 6);
  saveModelRecentIds(mv.areaId, trimmed);
  mv.recentIds = trimmed;
  renderModelRecent();
}
function renderModelRecent() {
  const row = $('#modelRecentRow');
  const box = $('#modelRecentChips');
  if (!row || !box) return;
  const ids = (mv.recentIds || []).map(String).filter(id => mv.partsById.has(id) && mv.partsById.get(id).selectable);
  if (!ids.length) { row.hidden = true; box.innerHTML = ''; return; }
  row.hidden = false;
  box.innerHTML = ids.map(id => {
    const p = mv.partsById.get(id);
    const label = p.mark || p.spec || partKindLabel(p.kind);
    return `<button type="button" class="mr-chip" data-recent-id="${esc(id)}">${esc(label)}</button>`;
  }).join('');
}
function modelPartState(id) {
  const sid = String(id);
  if (mv.green.has(sid)) return 'green';
  if (mv.todayIds.has(sid)) return 'today';
  return 'rest';
}
function modelFilterMatch(p) {
  const mode = mv.filterMode || 'all';
  if (mode === 'all') return true;
  return modelPartState(p.id) === mode;
}
function updateModelFilterChips() {
  const el = $('#modelFilterChips');
  if (!el) return;
  const counts = { rest: 0, today: 0, green: 0 };
  for (const p of mv.parts) counts[modelPartState(p.id)] += 1;
  const mode = mv.filterMode || 'all';
  const btn = (m, label, n) => `<button type="button" class="mf-chip${mode === m ? ' active' : ''}" data-mfilter="${m}" aria-pressed="${mode === m ? 'true' : 'false'}">${label} <b>${fmtNum(n)}</b></button>`;
  el.innerHTML = btn('all', '全部', mv.parts.length) + btn('rest', '未装', counts.rest) + btn('today', '今日已选', counts.today) + btn('green', '已装', counts.green);
}
function rebuildModelFilter() {
  if (!mv.mesh || !mv.fullFacePart || !mv.fullIndex || !window.THREE) return;
  const TH = window.THREE;
  const geom = mv.mesh.geometry;
  const mode = mv.filterMode || 'all';
  if (mode === 'all') {
    if (!geom.index || geom.index.array !== mv.fullIndex) geom.setIndex(new TH.BufferAttribute(mv.fullIndex, 1));
    mv.facePart = mv.fullFacePart;
    mv.mesh.visible = true;
  } else {
    let totalFaces = 0;
    const groups = [];
    for (let i = 0; i < mv.parts.length; i++) {
      const p = mv.parts[i];
      if (!modelFilterMatch(p)) continue;
      const f0 = Math.max(0, Math.floor(Number(p.istart) || 0));
      const fn = Math.max(0, Math.floor(Number(p.icount) || 0));
      if (fn <= 0) continue;
      groups.push([i, f0, fn]);
      totalFaces += fn;
    }
    const Ctor = mv.fullIndex.constructor || Uint32Array;
    const newIndex = new Ctor(totalFaces * 3);
    const newFace = new Int32Array(totalFaces);
    let fi = 0, ii = 0;
    for (const [pi, f0, fn] of groups) {
      for (let k = 0; k < fn; k++) {
        const f = f0 + k;
        if (f >= mv.fullFacePart.length) continue;
        newIndex[ii++] = mv.fullIndex[f * 3];
        newIndex[ii++] = mv.fullIndex[f * 3 + 1];
        newIndex[ii++] = mv.fullIndex[f * 3 + 2];
        newFace[fi++] = pi;
      }
    }
    const idx = fi * 3 === newIndex.length ? newIndex : newIndex.subarray(0, fi * 3);
    const fpart = fi === newFace.length ? newFace : newFace.subarray(0, fi);
    geom.setIndex(new TH.BufferAttribute(idx, 1));
    mv.facePart = fpart;
    mv.mesh.visible = fi > 0;
  }
  if (geom.index) geom.index.needsUpdate = true;
  if (mv.selectedId) {
    const sp = mv.partsById.get(String(mv.selectedId));
    if (sp && !modelFilterMatch(sp)) { mv.selectedId = null; updateModelSelectionBox(); updateModelCard(); }
  }
  updateModelFilterChips();
}
function setModelFilter(mode) {
  const m = ['all', 'rest', 'today', 'green'].includes(mode) ? mode : 'all';
  if ((mv.filterMode || 'all') === m && m !== 'all') return;
  mv.filterMode = m;
  if (mv.mesh && window.THREE) {
    rebuildModelFilter();
    applyModelColors();
    renderModel();
  } else {
    updateModelFilterChips();
  }
}
function ensureModelPartVisible(partId) {
  const p = mv.partsById.get(String(partId));
  if (p && !modelFilterMatch(p) && (mv.filterMode || 'all') !== 'all') setModelFilter('all');
}

function showModelPrompt(title, text, btnLabel, action) {
  const box = $('#modelPrompt');
  if (!box) return;
  const t = $('#modelPromptTitle'), tx = $('#modelPromptText'), b = $('#modelDownloadBtn'), p = $('#modelProgress');
  if (t) t.textContent = title;
  if (tx) tx.textContent = text;
  if (b) { b.textContent = btnLabel; b.disabled = false; }
  if (p) p.textContent = '';
  box.hidden = false;
  modelPromptAction = action;
}

function hideModelPrompt() {
  const box = $('#modelPrompt');
  if (box) box.hidden = true;
  modelPromptAction = null;
}

function installedVersionForArea(areaId) {
  const cur = String(areaId || '');
  if (!cur) return '';
  if (modelInstalledVersions && Object.prototype.hasOwnProperty.call(modelInstalledVersions, cur)) {
    return String(modelInstalledVersions[cur] || '');
  }
  if (!modelInstalledScanned) {
    const mf = readLsJson(modelManifestCacheKey(cur), null);
    return (mf && mf.version) ? String(mf.version) : '';
  }
  return '';
}

async function scanModelInstalledVersions(areas) {
  const list = Array.isArray(areas) ? areas : [];
  const found = {};
  if ('caches' in window) {
    try {
      const names = await caches.keys();
      for (const name of names) {
        if (!name.startsWith('workload-models-')) continue;
        const rest = name.slice('workload-models-'.length);
        let bestId = '', bestVer = '';
        for (const a of list) {
          const id = String((a && a.id) || '');
          if (!id) continue;
          const pref = id + '-';
          if (rest.startsWith(pref) && rest.length > pref.length && id.length > bestId.length) {
            bestId = id;
            bestVer = rest.slice(pref.length);
          }
        }
        if (bestId) {
          const old = found[bestId];
          if (!old || String(bestVer).localeCompare(String(old)) > 0) found[bestId] = bestVer;
        }
      }
      modelInstalledScanned = true;
    } catch (e) { modelInstalledScanned = false; }
  }
  for (const a of list) {
    const id = String((a && a.id) || '');
    if (!id || found[id]) continue;
    if (!('caches' in window)) {
      const mf = readLsJson(modelManifestCacheKey(id), null);
      if (mf && mf.version) found[id] = String(mf.version);
    }
  }
  modelInstalledVersions = found;
  return found;
}

async function cacheManifestForVersion(areaId, version) {
  const ver = String(version || '');
  try {
    const cached = readLsJson(modelManifestCacheKey(areaId), null);
    if (cached && String(cached.version) === ver && Array.isArray(cached.files) && cached.files.length) return cached;
    if (!('caches' in window)) return null;
    const name = modelCacheName(areaId, ver);
    const names = await caches.keys();
    if (!names.includes(name)) return null;
    const cache = await caches.open(name);
    const reqs = await cache.keys();
    const have = new Set();
    for (const req of reqs) {
      try { const p = String(req && req.url || '').split('?')[0].split('/').pop(); if (p) have.add(p); } catch (e) {}
    }
    const order = ['parts.json', 'links.json', 'model.glb', 'bom.json'];
    const files = [];
    for (const fn of order) {
      if (!have.has(fn)) continue;
      let size = 0;
      try {
        const res = await cache.match(modelFileUrl(areaId, fn, ver));
        if (res) size = (await res.clone().arrayBuffer()).byteLength;
      } catch (e) {}
      files.push({ url: './' + fn, size, sha256: '' });
    }
    if (!files.length) return null;
    return { area: areaId, name: areaId, version: ver, files };
  } catch (e) { return null; }
}

function checkModelUpdateAvailable(areaId) {
  const cur = String(areaId || modelAreaId());
  const idx = readLsJson(MODEL_INDEX_CACHE_KEY, { areas: [] });
  const info = ((idx && idx.areas) || []).find(a => String(a.id) === cur);
  const installed = installedVersionForArea(cur);
  if (info && info.version && installed && String(info.version) !== installed) {
    return { areaId: cur, version: String(info.version), cachedVersion: installed, name: info.name || cur };
  }
  return null;
}

function updateModelUpdateBanner() {
  const btn = $('#modelUpdateBanner');
  const notice = $('#modelUpdateNotice');
  const offline = navigator.onLine === false;
  const up = offline ? null : checkModelUpdateAvailable(mv.open ? (mv.areaId || modelAreaId()) : modelAreaId());
  if (btn) {
    if (up && mv.open) {
      btn.hidden = false;
      btn.disabled = false;
      btn.dataset.area = up.areaId;
      btn.textContent = `发现新模型 ${up.version}（本地 ${up.cachedVersion}），点此更新`;
    } else {
      btn.hidden = true;
    }
  }
  if (notice) {
    if (up) {
      notice.hidden = false;
      notice.dataset.area = up.areaId;
      notice.textContent = `模型有更新：线上 ${up.version}（本地 ${up.cachedVersion}），点此更新模型`;
    } else {
      notice.hidden = true;
    }
  }
}

function bomCacheKey(areaId) { return 'workload-bom-' + areaId + '-v1'; }

async function syncAreaFromBom(areaId, areaName) {
  if (!areaId) return;
  let data = null;
  try {
    const res = await fetch('./models/' + encodeURIComponent(areaId) + '/bom.json?ts=' + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      data = await res.json();
      if (data && Array.isArray(data.rows)) writeLsJson(bomCacheKey(areaId), data);
    }
  } catch (e) { /* 离线用缓存 */ }
  if (!data) data = readLsJson(bomCacheKey(areaId), null);
  if (!data || !Array.isArray(data.rows) || !data.rows.length) return;
  const items = data.rows.map(r => ({
    code: String(r.mark || '').trim(),
    full: String(r.full || r.mark || '').trim(),
    spec: String(r.spec || '').trim(),
    length: Number(r.length) || 0,
    qty: Number(r.qty) || 0,
    single: Number(r.single) || 0,
    total: Number(r.total) || 0
  })).filter(it => it.code && it.qty > 0);
  if (!items.length) return;
  let area = (db.areas || []).find(a => String(a.id) === areaId)
    || (db.areas || []).find(a => String(a.name || '').includes(areaId) || String(a.drawingNo || '').includes(areaId));
  const now = new Date().toISOString();
  if (!area) {
    area = { id: areaId, name: (areaName || areaId), drawingNo: items[0].full || '', items, createdAt: now, updatedAt: now };
    db.areas.push(area);
  } else {
    if (!area.id) area.id = areaId;
    const existing = new Set((area.items || []).map(x => x.code));
    const missing = items.filter(it => !existing.has(it.code));
    if (!(area.items || []).length) area.items = items;
    else if (missing.length) area.items = area.items.concat(missing);
    if (!area.drawingNo) area.drawingNo = items[0].full || '';
    area.updatedAt = now;
  }
  saveDb();
  if (state.form && state.view === 'today') refreshTodayUI();
  if (typeof renderAreas === 'function' && $('#areaList')) renderAreas();
}

async function fetchModelIndex(forceOnline) {
  let onlineAreas = null;
  if (navigator.onLine !== false || forceOnline) {
    try {
      const res = await fetch('./models/index.json?ts=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.areas)) {
          onlineAreas = data.areas;
          writeLsJson(MODEL_INDEX_CACHE_KEY, data);
        }
      }
    } catch (e) { /* 离线或网络失败时用缓存 */ }
  }
  const cached = readLsJson(MODEL_INDEX_CACHE_KEY, { areas: [] });
  const areas = onlineAreas || (cached && Array.isArray(cached.areas) ? cached.areas : []);
  modelIndexAreas = areas;
  const scanAreas = (areas || []).slice();
  const curArea = modelAreaId();
  if (!scanAreas.some(a => String(a.id) === String(curArea))) scanAreas.push({ id: curArea, name: curArea });
  await scanModelInstalledVersions(scanAreas);
  updateModelUpdateBanner();
  return { online: !!onlineAreas, areas };
}

async function fetchModelManifest(areaId) {
  try {
    const res = await fetch(`./models/${encodeURIComponent(areaId)}/manifest.json?ts=` + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      const mf = await res.json();
      if (mf && mf.version) {
        return { online: true, manifest: mf };
      }
    }
  } catch (e) { /* 离线 */ }
  const cached = readLsJson(modelManifestCacheKey(areaId), null);
  return { online: false, manifest: cached };
}

async function modelFilesCached(areaId, version, manifest) {
  if (!('caches' in window)) return false;
  try {
    const cache = await caches.open(modelCacheName(areaId, version));
    for (const f of (manifest.files || [])) {
      const url = modelFileUrl(areaId, f.url, version);
      if (!(await cache.match(url))) return false;
    }
    return true;
  } catch (e) { return false; }
}

async function downloadModelFiles(areaId, version, manifest, onProgress) {
  const cache = await caches.open(modelCacheName(areaId, version));
  const files = manifest.files || [];
  const total = files.reduce((a, f) => a + (Number(f.size) || 0), 0) || 1;
  let done = 0;
  for (const f of files) {
    const name = String(f.url || '').replace(/^\.\//, '');
    const url = modelFileUrl(areaId, name, version);
    if (onProgress) onProgress(`正在下载 ${name}（${(done / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB）`);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`下载失败：${name}（${res.status}）`);
    await cache.put(url, res.clone());
    done += (Number(f.size) || 0);
  }
  try {
    const names = await caches.keys();
    for (const n of names) {
      if (n.startsWith('workload-models-' + areaId + '-') && n !== modelCacheName(areaId, version)) await caches.delete(n);
    }
  } catch (e) { /* 清理旧缓存失败不影响使用 */ }
  writeLsJson(modelManifestCacheKey(areaId), manifest);
  modelInstalledVersions[String(areaId)] = String(version);
  modelInstalledScanned = true;
}

async function readModelPackage(areaId, version, manifest) {
  const cache = await caches.open(modelCacheName(areaId, version));
  const get = async name => {
    const res = await cache.match(modelFileUrl(areaId, name, version));
    if (!res) throw new Error('模型缓存不完整，请重新下载');
    return res;
  };
  const partsJson = await (await get('parts.json')).json();
  cachePartsSummaryFromJson(areaId, partsJson);
  const linksJson = await (await get('links.json')).json();
  const glbBuf = await (await get('model.glb')).arrayBuffer();
  return { partsJson, linksJson, glbBuf };
}

function parseGLB(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('模型文件格式错误');
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= buffer.byteLength) {
    const len = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    const start = offset + 8;
    if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, len)));
    else if (type === 0x004E4942) bin = buffer.slice(start, start + len);
    offset = start + len;
  }
  if (!json || !bin) throw new Error('模型文件内容不完整');
  const prim = json.meshes && json.meshes[0] && json.meshes[0].primitives && json.meshes[0].primitives[0];
  if (!prim) throw new Error('模型文件缺少几何数据');
  const posAcc = json.accessors[prim.attributes.POSITION];
  const posBv = json.bufferViews[posAcc.bufferView];
  const bdv = new DataView(bin);
  const posOff = (posBv.byteOffset || 0) + (posAcc.byteOffset || 0);
  const stride = posBv.byteStride || 12;
  const positions = new Float32Array(posAcc.count * 3);
  if (stride === 12) {
    const arr = new Float32Array(bin, posOff, posAcc.count * 3);
    positions.set(arr);
  } else {
    for (let i = 0; i < posAcc.count; i++) {
      const o = posOff + i * stride;
      for (let k = 0; k < 3; k++) positions[i * 3 + k] = bdv.getFloat32(o + k * 4, true);
    }
  }
  let indices;
  if (prim.indices != null) {
    const indAcc = json.accessors[prim.indices];
    const indBv = json.bufferViews[indAcc.bufferView];
    const iOff = (indBv.byteOffset || 0) + (indAcc.byteOffset || 0);
    if (indAcc.componentType === 5125) {
      indices = new Uint32Array(bin, iOff, indAcc.count).slice();
    } else if (indAcc.componentType === 5123) {
      const raw = new Uint16Array(bin, iOff, indAcc.count);
      indices = new Uint32Array(indAcc.count);
      for (let i = 0; i < indAcc.count; i++) indices[i] = raw[i];
    } else {
      const raw = new Uint8Array(bin, iOff, indAcc.count);
      indices = new Uint32Array(indAcc.count);
      for (let i = 0; i < indAcc.count; i++) indices[i] = raw[i];
    }
  } else {
    indices = new Uint32Array(posAcc.count);
    for (let i = 0; i < posAcc.count; i++) indices[i] = i;
  }
  return { positions, indices };
}

function initModelScene() {
  const TH = window.THREE;
  if (!TH) throw new Error('3D 组件未加载，请刷新页面后重试');
  const canvas = $('#modelCanvas');
  if (!canvas) throw new Error('缺少 3D 画布');
  const renderer = new TH.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new TH.Scene();
  scene.background = new TH.Color(0xe9eef5);
  const camera = new TH.PerspectiveCamera(45, 1, 1, 600000);
  camera.up.set(0, 0, 1);
  scene.add(new TH.HemisphereLight(0xffffff, 0x5b6b7a, 1.05));
  const d1 = new TH.DirectionalLight(0xffffff, 0.85);
  d1.position.set(0.6, -0.8, 1);
  scene.add(d1);
  const d2 = new TH.DirectionalLight(0xffffff, 0.35);
  d2.position.set(-0.7, 0.5, 0.4);
  scene.add(d2);
  mv.scene = scene;
  mv.camera = camera;
  mv.renderer = renderer;
  mv.raycaster = new TH.Raycaster();
  return { TH, canvas, renderer, scene, camera };
}

function resetModelViewer() {
  setModelSearchAvailable(false);
  stopModelFlash();
  clearModelDirectionArrow();
  if (mv.renderer) { try { mv.renderer.dispose(); } catch (e) {} }
  if (mv.scene) {
    try {
      mv.scene.traverse(o => {
        if (o.geometry && o.geometry.dispose) o.geometry.dispose();
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m && m.map && m.map.dispose) { try { m.map.dispose(); } catch (e) {} }
            if (m && m.dispose) m.dispose();
          }
        }
      });
    } catch (e) {}
  }
  const old = $('#modelCanvas');
  if (old && old.parentNode) {
    const c = old.cloneNode(false);
    old.parentNode.replaceChild(c, old);
  }
  mv.loaded = false;
  mv.eventsBound = false;
  mv.scene = null; mv.camera = null; mv.renderer = null; mv.mesh = null; mv.colors = null;
  mv.facePart = null; mv.raycaster = null;
  mv.fullIndex = null; mv.fullFacePart = null; mv.faceCount = 0; mv.filterMode = 'all'; mv.recentIds = [];
  mv.parts = []; mv.partsById = new Map(); mv.links = { mains: {}, marks: {} }; mv.connectorMains = new Map();
  mv.green = new Map(); mv.todayIds = new Set(); mv.selectedId = null;
  mv.center = null; mv.target = null; mv.bounds = null; mv.radius = 0; mv.baseRadius = 0;
  mv.areaId = ''; mv.version = ''; mv.manifest = null;
  mv.miss = null; mv.toastSnapshot = null;
  mv.cardConnFocus = ''; mv.lastCardId = ''; mv.dirArrow = null; mv.gridGroup = null;
  mv.selectionBox = null; mv.filterRest = false; mv.legendMode = '';
  mv.seqPick = false; mv.seqGroupKey = ''; mv.seqHighlightIds = null;
  mv.seqGroups = null; mv.seqGroupByKey = null; mv.seqPartGroup = null; mv.seqTab = 'frame';
  hideModelPickHint();
  updateGroupBar();
  clearFlashMarkers();
  mv.markerTex = null;
  updateModelFilterChips();
  renderModelRecent();
}

function computeModelBounds() {
  const TH = window.THREE;
  let b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of mv.parts) {
    if (!Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    for (let i = 0; i < 3; i++) {
      if (Number.isFinite(p.bbox[i])) b[i] = Math.min(b[i], p.bbox[i]);
      if (Number.isFinite(p.bbox[i + 3])) b[i + 3] = Math.max(b[i + 3], p.bbox[i + 3]);
    }
  }
  if (!Number.isFinite(b[0]) || !Number.isFinite(b[3])) b = [0, 0, 0, 1000, 1000, 1000];
  // 把地面轴网（含轴号圆圈）也纳入取景范围，保证默认视角看得到全部轴号
  const gd = (typeof modelGridData === 'function') ? modelGridData(mv.parts, mv.areaId) : null;
  if (gd) {
    const pad = (gd.size || 800) * 0.55;
    for (const ln of gd.lines) {
      b[0] = Math.min(b[0], ln.x1, ln.x2); b[3] = Math.max(b[3], ln.x1, ln.x2);
      b[1] = Math.min(b[1], ln.y1, ln.y2); b[4] = Math.max(b[4], ln.y1, ln.y2);
    }
    for (const lb of gd.labels) {
      b[0] = Math.min(b[0], lb.x - pad); b[3] = Math.max(b[3], lb.x + pad);
      b[1] = Math.min(b[1], lb.y - pad); b[4] = Math.max(b[4], lb.y + pad);
    }
  }
  mv.bounds = b;
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  const diag = Math.sqrt(dx * dx + dy * dy + dz * dz) || 10000;
  mv.center = new TH.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  mv.target = mv.center.clone();
  mv.baseRadius = diag * 1.15;
  mv.radius = mv.baseRadius;
}

function computeModelFitRadius() {
  if (!mv.bounds || !mv.camera || !mv.center) return (mv.baseRadius || 10000);
  const a = mv.camera.aspect || 1;
  const vHalf = (mv.camera.fov * Math.PI / 180) / 2;
  const tanV = Math.tan(vHalf), tanH = tanV * a;
  const b = mv.bounds, tx = mv.center.x, ty = mv.center.y, tz = mv.center.z;
  const cosT = Math.cos(mv.theta || 0), sinT = Math.sin(mv.theta || 0);
  const cosP = Math.cos(mv.phi || 0), sinP = Math.sin(mv.phi || 0);
  let maxH = 0, maxV = 0;
  for (const x of [b[0], b[3]]) for (const y of [b[1], b[4]]) for (const z of [b[2], b[5]]) {
    const dx = x - tx, dy = y - ty, dz = z - tz;
    const h = Math.abs(dx * cosT + dy * sinT);
    const v = Math.abs(-sinP * sinT * dx + sinP * cosT * dy + cosP * dz);
    if (h > maxH) maxH = h;
    if (v > maxV) maxV = v;
  }
  return Math.max(maxH / Math.max(tanH, 1e-4), maxV / Math.max(tanV, 1e-4), 500) * 1.08;
}

function updateModelCamera() {
  if (!mv.camera || !mv.target) return;
  const r = mv.radius || 1;
  const cp = Math.cos(mv.phi), sp = Math.sin(mv.phi);
  mv.camera.position.set(
    mv.target.x + r * cp * Math.sin(mv.theta),
    mv.target.y - r * cp * Math.cos(mv.theta),
    mv.target.z + r * sp
  );
  mv.camera.up.set(0, 0, 1);
  mv.camera.near = Math.max(1, r / 200);
  mv.camera.far = Math.max(r * 60, 100000);
  mv.camera.lookAt(mv.target);
  mv.camera.updateProjectionMatrix();
}

function resizeModelCanvas() {
  if (!mv.renderer || !mv.camera) return;
  const canvas = mv.renderer.domElement;
  const w = canvas.clientWidth || window.innerWidth || 360;
  const h = canvas.clientHeight || Math.max(240, (window.innerHeight || 640) - 60);
  const aspect = w / Math.max(1, h);
  if (canvas.width !== w || canvas.height !== h || Math.abs(mv.camera.aspect - aspect) > 1e-4) {
    mv.renderer.setSize(w, h, false);
    mv.camera.aspect = aspect;
    mv.camera.updateProjectionMatrix();
    if (mv.center && mv.baseRadius > 0) {
      const keepRatio = mv.radius > 0 ? mv.radius / mv.baseRadius : 1;
      mv.baseRadius = computeModelFitRadius();
      mv.radius = mv.baseRadius * keepRatio;
    }
  }
}

function renderModel() {
  if (!mv.renderer || !mv.scene || !mv.camera) return;
  updateModelCamera();
  mv.renderer.render(mv.scene, mv.camera);
}

function setModelView(name) {
  if (!mv.center) return;
  mv.target = mv.center.clone();
  if (name === 'top') { mv.theta = 0; mv.phi = Math.PI / 2 - 0.02; }
  else if (name === 'front') { mv.theta = 0; mv.phi = 0.03; }
  else { mv.theta = Math.PI / 4; mv.phi = Math.PI / 6; }
  mv.baseRadius = computeModelFitRadius();
  mv.radius = mv.baseRadius;
  renderModel();
}

function applyModelColors() {
  if (!mv.mesh || !mv.colors) return;
  const c = mv.colors;
  const BLUE = [0.49, 0.6, 0.71], YELLOW = [0.94, 0.71, 0.16], GREEN = [0.25, 0.71, 0.42], FLASH = [1, 0.22, 0.05], GROUP_HI = [0.62, 0.35, 0.9];
  const flashSet = (mv.flashIds && mv.flashIds.size) ? mv.flashIds : (mv.flashId ? new Set([mv.flashId]) : null);
  if (mv.review) {
    const r = mv.review;
    const conflictIds = r.conflictIds || new Set();
    const candidateIds = r.candidateIds || new Set();
    const formalIds = r.formalIds || new Set();
    for (let i = 0; i < mv.parts.length; i++) {
      const p = mv.parts[i];
      const id = String(p.id);
      let col = BLUE;
      if (formalIds.has(id)) col = GREEN;
      if (candidateIds.has(id)) col = YELLOW;
      if (conflictIds.has(id)) col = mv.flashOn ? FLASH : [0.72, 0.15, 0.10];
      const v0 = Math.max(0, Number(p.vstart) || 0);
      const vn = Math.max(0, Number(p.vcount) || 0);
      for (let k = v0; k < v0 + vn && k * 3 + 2 < c.length; k++) {
        c[k * 3] = col[0]; c[k * 3 + 1] = col[1]; c[k * 3 + 2] = col[2];
      }
    }
    if (mv.mesh.geometry && mv.mesh.geometry.attributes.color) mv.mesh.geometry.attributes.color.needsUpdate = true;
    return;
  }
  for (let i = 0; i < mv.parts.length; i++) {
    const p = mv.parts[i];
    const id = String(p.id);
    let col = mv.green.has(id) ? (mv.filterRest ? [0.78, 0.82, 0.86] : GREEN) : ((mv.todayIds.has(id) || mv.selectedId === id || (mv.batchMode && mv.batchIds.has(id))) ? YELLOW : BLUE);
    if (mv.seqHighlightIds && mv.seqHighlightIds.has(id)) col = GROUP_HI;
    if (flashSet && flashSet.has(id) && mv.flashOn) col = FLASH;
    const v0 = Math.max(0, Number(p.vstart) || 0);
    const vn = Math.max(0, Number(p.vcount) || 0);
    for (let k = v0; k < v0 + vn && k * 3 + 2 < c.length; k++) {
      c[k * 3] = col[0];
      c[k * 3 + 1] = col[1];
      c[k * 3 + 2] = col[2];
    }
  }
  if (mv.mesh.geometry && mv.mesh.geometry.attributes.color) {
    mv.mesh.geometry.attributes.color.needsUpdate = true;
  }
}

function clearFlashMarkers() {
  if (mv.markerPoints && mv.scene) {
    mv.scene.remove(mv.markerPoints);
    try { if (mv.markerPoints.geometry) mv.markerPoints.geometry.dispose(); } catch (e) {}
    try { if (mv.markerPoints.material) mv.markerPoints.material.dispose(); } catch (e) {}
  }
  mv.markerPoints = null;
}

function getFlashMarkerTexture() {
  if (mv.markerTex) return mv.markerTex;
  const TH = window.THREE;
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const ctx = cv.getContext('2d');
  ctx.beginPath(); ctx.arc(32, 32, 22, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,70,0,0.95)'; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  mv.markerTex = new TH.CanvasTexture(cv);
  return mv.markerTex;
}

function buildFlashMarkers(ids) {
  clearFlashMarkers();
  const TH = window.THREE;
  if (!mv.scene) return;
  const pts = [];
  for (const id of ids) {
    const p = mv.partsById.get(String(id));
    if (!p || !Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    const b = p.bbox;
    const cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2;
    if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cz)) pts.push(cx, cy, cz);
  }
  if (!pts.length) return;
  const g = new TH.BufferGeometry();
  g.setAttribute('position', new TH.BufferAttribute(new Float32Array(pts), 3));
  const m = new TH.PointsMaterial({
    map: getFlashMarkerTexture(), color: 0xff4a00, size: 1100, sizeAttenuation: true,
    transparent: true, depthTest: false, depthWrite: false, alphaTest: 0.2
  });
  const points = new TH.Points(g, m);
  points.renderOrder = 999;
  points.visible = false;
  mv.scene.add(points);
  mv.markerPoints = points;
}

function stopModelFlash() {
  if (mv.flashTimer) { clearInterval(mv.flashTimer); mv.flashTimer = null; }
  mv.flashId = '';
  mv.flashIds = null;
  mv.flashOn = false;
  clearFlashMarkers();
  if (mv.mesh) { applyModelColors(); renderModel(); }
}

function startModelFlash(partIds, persistent) {
  stopModelFlash();
  const arr = (Array.isArray(partIds) ? partIds : [partIds]).map(String).filter(Boolean);
  if (!arr.length) return;
  if (arr.some(pid => { const fp = mv.partsById.get(pid); return fp && !modelFilterMatch(fp); })) setModelFilter('all');
  mv.flashIds = new Set(arr);
  mv.flashId = arr[0];
  mv.flashOn = false;
  buildFlashMarkers(arr);
  let n = 0;
  mv.flashTimer = setInterval(() => {
    n += 1;
    mv.flashOn = !mv.flashOn;
    if (mv.markerPoints) mv.markerPoints.visible = mv.flashOn;
    applyModelColors();
    renderModel();
    if (!persistent && n >= 9) {
      stopModelFlash();
      applyModelColors();
      renderModel();
    }
  }, 240);
}

function focusModelPart(partId) {
  const p = mv.partsById.get(String(partId));
  if (!p || !Array.isArray(p.bbox) || !mv.center) return;
  ensureModelPartVisible(partId);
  const TH = window.THREE;
  const b = p.bbox;
  mv.target = new TH.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  const diag = Math.sqrt(dx * dx + dy * dy + dz * dz) || 500;
  mv.radius = Math.max(diag * 2.6, 500);
  mv.cardConnFocus = '';
  startModelFlash(String(partId));
  renderModel();
  updateModelCard();
}

function clearModelDirectionArrow() {
  if (!mv.dirArrow) return;
  try {
    mv.dirArrow.traverse(o => {
      if (o.geometry && o.geometry.dispose) o.geometry.dispose();
      if (o.material && o.material.dispose) o.material.dispose();
    });
    if (mv.dirArrow.parent) mv.dirArrow.parent.remove(mv.dirArrow);
  } catch (e) {}
  mv.dirArrow = null;
}

function updateModelDirectionArrow(part) {
  clearModelDirectionArrow();
  const TH = window.THREE;
  if (!TH || !mv.scene || !mv.center || !part || !part.selectable) return;
  if (!Array.isArray(part.bbox) || part.bbox.length !== 6 || !Array.isArray(part.dir)) return;
  const d = part.dir.map(Number);
  if (d.length < 3 || !d.every(Number.isFinite)) return;
  const v = new TH.Vector3(d[0], d[1], d[2]);
  if (v.lengthSq() < 1e-9) return;
  v.normalize();
  const b = part.bbox;
  const cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2;
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  const span = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), Number(part.length) || 0) || 1000;
  const helpLen = span * 0.84;
  if (helpLen <= 1) return;
  const start = new TH.Vector3(cx, cy, cz).addScaledVector(v, -span * 0.42);
  const arrow = new TH.ArrowHelper(v, start, helpLen, 0x6a1b9a, helpLen * 0.16, helpLen * 0.08);
  try {
    arrow.traverse(o => {
      if (o.material) { o.material.depthTest = false; o.material.transparent = true; o.material.opacity = 0.95; }
      o.renderOrder = 900;
    });
  } catch (e) {}
  mv.scene.add(arrow);
  mv.dirArrow = arrow;
}

function modelCardConnectorGroups(part) {
  if (!part || !part.selectable) return [];
  const list = linksForMain(mv, part.id, part.mark);
  const map = new Map();
  for (const c of list) {
    const cp = connectorPartObject(mv, c, part);
    const key = [cp.kind, cp.spec, cp.mark].join('|');
    let g = map.get(key);
    if (!g) { g = { key, kind: cp.kind, spec: cp.spec, mark: cp.mark, ids: [], qty: 0 }; map.set(key, g); }
    if (cp.id && !g.ids.includes(cp.id)) { g.ids.push(cp.id); g.qty += cp.qty; }
  }
  return Array.from(map.values());
}

function renderModelCardParts(part) {
  const box = $('#modelCardParts');
  if (!box) return;
  if (!part || !part.selectable) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  const groups = modelCardConnectorGroups(part);
  if (!groups.length) {
    box.innerHTML = '<div class="mcp-title">配套连接件</div><div class="mcp-empty">无（该主件没有单独连接件）</div>';
    return;
  }
  let html = '<div class="mcp-title">配套连接件（点一行定位并在 3D 中闪烁）</div>';
  for (const g of groups) {
    let green = 0, today = 0;
    for (const id of g.ids) { if (mv.green.has(id)) green += 1; else if (mv.todayIds.has(id)) today += 1; }
    const rest = g.ids.length - green - today;
    const status = rest > 0 ? (green + today > 0 ? `已装${green}·今日${today}·待装${rest}` : '未装') : (today > 0 ? '今日已选' : '已装');
    const cls = rest > 0 ? 'todo' : (today > 0 ? 'today' : 'done');
    const active = mv.cardConnFocus === g.key ? ' active' : '';
    const label = leakItemLabel({ kind: g.kind, spec: g.spec, qty: g.qty });
    html += `<button type="button" class="mcp-row${active}" data-conn-locate="${esc(g.ids.join(','))}" data-conn-key="${esc(g.key)}">` +
      `<span class="mcp-name">${esc(label)}</span>` +
      `<span class="mcp-st ${cls}">${esc(status)}</span></button>`;
  }
  box.innerHTML = html;
}

function locateModelConnectorGroup(ids, key) {
  if (!Array.isArray(ids) || !ids.length || !window.THREE || !mv.center) return;
  const TH = window.THREE;
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let n = 0;
  for (const id of ids) {
    const p = mv.partsById.get(String(id));
    if (!p || !Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    for (let i = 0; i < 3; i++) {
      b[i] = Math.min(b[i], p.bbox[i]);
      b[i + 3] = Math.max(b[i + 3], p.bbox[i + 3]);
    }
    n += 1;
  }
  if (!n) return;
  mv.cardConnFocus = key || '';
  mv.target = new TH.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  const diag = Math.sqrt(dx * dx + dy * dy + dz * dz) || 500;
  mv.radius = Math.max(diag * 5, 1500, (mv.baseRadius || 0) * 0.3);
  startModelFlash(ids, true);
  renderModel();
  updateModelCard();
}

function pickModelHit(clientX, clientY) {
  if (!mv.mesh || !mv.raycaster || !mv.camera) return null;
  const TH = window.THREE;
  const canvas = mv.renderer.domElement;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ndc = new TH.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  mv.raycaster.setFromCamera(ndc, mv.camera);
  const hits = mv.raycaster.intersectObject(mv.mesh, false);
  if (!hits.length || hits[0].faceIndex == null || !mv.facePart) return null;
  const pi = mv.facePart[hits[0].faceIndex];
  return pi != null && mv.parts[pi] ? { part: mv.parts[pi], point: hits[0].point } : null;
}

function pickModelPart(clientX, clientY) {
  const hit = pickModelHit(clientX, clientY);
  return hit ? hit.part : null;
}

function pointToBboxDist2(pt, b) {
  if (!pt || !Array.isArray(b) || b.length !== 6) return 0;
  let s = 0;
  for (let i = 0; i < 3; i++) {
    const v = pt && pt.getComponent ? pt.getComponent(i) : Number(pt && pt[i]) || 0;
    let d = 0;
    if (v < b[i]) d = b[i] - v;
    else if (v > b[i + 3]) d = v - b[i + 3];
    s += d * d;
  }
  return s;
}

function ownerMainsForConnector(partId) {
  const id = String(partId);
  if (mv.connectorMains instanceof Map) return mv.connectorMains.get(id) || [];
  const out = [];
  for (const [mid, m] of Object.entries((mv.links && mv.links.mains) || {})) {
    for (const c of (m.connectors || [])) {
      if (String(c.partId) === id) { out.push(String(mid)); break; }
    }
  }
  return out;
}

let modelPickHintTimer = null;
function showModelPickHint(text) {
  const el = $('#modelPickHint');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
  if (modelPickHintTimer) clearTimeout(modelPickHintTimer);
  modelPickHintTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
function hideModelPickHint() {
  const el = $('#modelPickHint');
  if (el) { el.hidden = true; el.textContent = ''; }
  if (modelPickHintTimer) { clearTimeout(modelPickHintTimer); modelPickHintTimer = null; }
}

function selectModelPart(partId) {
  if (mv.seqPick || mv.seqGroupKey || mv.seqHighlightIds) clearSeqState();
  mv.selectedId = partId ? String(partId) : null;
  const selP = mv.selectedId ? mv.partsById.get(String(mv.selectedId)) : null;
  if (selP && selP.selectable) pushModelRecent(selP.id);
  updateModelSelectionBox();
  updateModelCard();
  applyModelColors();
  renderModel();
}

function selectPartByTap(clientX, clientY) {
  if (mv.review) return;
  const hit = pickModelHit(clientX, clientY);
  if (!hit || !hit.part) {
    if (mv.batchMode || mv.seqPick) return;
    hideModelPickHint(); selectModelPart(null); return;
  }
  let part = hit.part;
  if (mv.seqPick) {
    const target = seqGroupForHit(part, hit);
    if (target) selectSeqGroup(target.key, { focus: true });
    else showSeqPickHint('这个构件暂时没有归入分组');
    return;
  }
  if (mv.batchMode) {
    let target = null;
    if (part.selectable) target = part;
    else {
      const owners = ownerMainsForConnector(part.id)
        .map(mid => mv.partsById.get(String(mid))).filter(Boolean)
        .sort((a, b) => pointToBboxDist2(hit.point, a.bbox) - pointToBboxDist2(hit.point, b.bbox));
      target = owners[0] || null;
    }
    if (target) toggleBatchPart(String(target.id));
    else showModelPickHint('批量模式：点主件选择，点连接件会选中它的主件');
    return;
  }
  if (part.selectable) {
    hideModelPickHint();
    const pid = String(part.id);
    if (mv.green.has(pid)) {
      selectModelPart(pid);
      return;
    }
    // 今日已选的黄色主件：点选只选中查看，不自动移出；要移出请点卡片上的「移出今日」按钮
    if (mv.todayIds.has(pid)) {
      selectModelPart(pid);
      return;
    }
    selectModelPart(pid);
    return;
  }
  const owners = ownerMainsForConnector(part.id)
    .map(mid => mv.partsById.get(String(mid)))
    .filter(Boolean);
  const label = part.mark ? `${part.mark}（${partKindLabel(part.kind)}）` : partKindLabel(part.kind);
  if (owners.length) {
    owners.sort((a, b) => pointToBboxDist2(hit.point, a.bbox) - pointToBboxDist2(hit.point, b.bbox));
    const owner = owners[0];
    showModelPickHint(`已选中${label} 的所属主件 ${owner.mark || owner.spec}`);
    selectModelPart(String(owner.id));
    if (!(mv.leak && mv.leak.open)) startModelFlash(part.id, false);
  } else {
    showModelPickHint('该件是连接件/螺栓，请点选所属主件');
    selectModelPart(String(part.id));
  }
}

function panModel(dx, dy) {
  if (!mv.camera || !mv.target) return;
  const TH = window.THREE;
  if (!TH) return;
  const canvas = mv.renderer ? mv.renderer.domElement : null;
  const h = (canvas && canvas.clientHeight) || 1;
  const scale = 2 * mv.radius * Math.tan((mv.camera.fov * Math.PI / 180) / 2) / h;
  const right = new TH.Vector3().setFromMatrixColumn(mv.camera.matrixWorld, 0);
  const up = new TH.Vector3().setFromMatrixColumn(mv.camera.matrixWorld, 1);
  mv.target.addScaledVector(right, -dx * scale);
  mv.target.addScaledVector(up, dy * scale);
}

function bindModelCanvasEventsOnce() {
  if (mv.eventsBound) return;
  const canvas = $('#modelCanvas');
  if (!canvas) return;
  mv.eventsBound = true;
  const pts = new Map();
  let start = null, moved = false, lastPinch = null, startType = '';
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const center = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = false; startType = e.pointerType || ''; }
    else { moved = true; lastPinch = null; }
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) {} }
  });
  canvas.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 1) {
      const tapThreshold = startType === 'touch' ? 12 : 6;
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > tapThreshold) moved = true;
      if (moved) {
        mv.theta -= dx * 0.008;
        mv.phi = Math.max(-1.5, Math.min(1.56, mv.phi + dy * 0.006));
        renderModel();
      }
    } else if (pts.size === 2) {
      const arr = [...pts.values()];
      const d = dist(arr[0], arr[1]);
      const c = center(arr[0], arr[1]);
      if (lastPinch && lastPinch.d > 0) {
        mv.radius = Math.max(mv.baseRadius * 0.15, Math.min(mv.baseRadius * 6, mv.radius * (lastPinch.d / Math.max(1, d))));
        panModel(c.x - lastPinch.cx, c.y - lastPinch.cy);
      }
      lastPinch = { d, cx: c.x, cy: c.y };
      renderModel();
    }
  });
  const endPointer = (e, allowPick) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size === 0) {
      if (allowPick && !moved && start) {
        selectPartByTap(e.clientX, e.clientY);
      }
      start = null; moved = false; lastPinch = null; startType = '';
    } else {
      const arr = [...pts.values()];
      if (arr.length === 1) { start = { x: arr[0].x, y: arr[0].y }; moved = true; }
      lastPinch = null;
    }
  };
  canvas.addEventListener('pointerup', e => endPointer(e, true));
  canvas.addEventListener('pointercancel', e => endPointer(e, false));
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const k = Math.exp((e.deltaY || 0) * 0.0012);
    mv.radius = Math.max(mv.baseRadius * 0.15, Math.min(mv.baseRadius * 6, mv.radius * k));
    renderModel();
  }, { passive: false });
}

function updateModelLegend() {
  const el = $('#modelLegend');
  if (!el || !mv.parts.length) return;
  if (mv.review) {
    const r = mv.review;
    const inSet = (set) => { let n = 0; for (const p of mv.parts) if (set && set.has(String(p.id))) n++; return n; };
    let overlap = 0;
    for (const p of mv.parts) { const id = String(p.id); if (r.candidateIds && r.candidateIds.has(id) && r.formalIds && r.formalIds.has(id)) overlap++; }
    const overlapNote = overlap ? '（含正式版原有 ' + overlap + ' 件，显示为黄）' : '';
    el.innerHTML = '<span class="lg-review">审核查看：黄=本次提交 ' + inSet(r.candidateIds) + ' 件' + overlapNote + ' · 绿=当前正式版 ' + inSet(r.formalIds) + ' 件 · 红=冲突 ' + inSet(r.conflictIds) + ' 件</span>';
    return;
  }
  let green = 0, today = 0;
  for (const p of mv.parts) {
    const id = String(p.id);
    if (mv.green.has(id)) green += 1;
    else if (mv.todayIds.has(id)) today += 1;
  }
  const rest = Math.max(0, mv.parts.length - green - today);
  el.innerHTML =
    `<span data-legend="rest" title="未选入今日的件" class="${mv.filterRest ? 'lg-active' : ''}"><i class="lg-dot" style="background:#7d9ab5"></i>未装 ${rest}</span>` +
    `<span data-legend="today" title="当前日期已选的件（保存日报后成为已装）"><i class="lg-dot" style="background:#f0b429"></i>今日已选 ${today}</span>` +
    `<span data-legend="green" title="所有已保存日报中登记的已装件（跨日期累计）"><i class="lg-dot" style="background:#3fb56b"></i>已装 ${green}</span>`;
  updateModelFilterChips();
}

function updateModelCard() {
  const card = $('#modelCard');
  if (!card) return;
  if (mv.review) { card.hidden = true; clearModelDirectionArrow(); return; }
  if (mv.seqPick || mv.seqGroupKey) { card.hidden = true; clearModelDirectionArrow(); mv.lastCardId = ''; return; }
  const part = mv.selectedId ? mv.partsById.get(String(mv.selectedId)) : null;
  if (!part) { card.hidden = true; clearModelDirectionArrow(); mv.lastCardId = ''; return; }
  if (mv.leak && mv.leak.open && !mv.leak.collapsed) { card.hidden = true; clearModelDirectionArrow(); return; }
  card.hidden = false;
  const btn = $('#modelCardBtn'), undo = $('#modelCardUndo');
  const title = $('#modelCardTitle'), meta = $('#modelCardMeta'), orient = $('#modelCardOrient');
  const id = String(part.id);
  if (mv.lastCardId !== id) { mv.lastCardId = id; mv.cardConnFocus = ''; }
  const greenDate = mv.green.get(id);
  const isToday = mv.todayIds.has(id);
  const length = Number(part.length) || 0;
  if (title) {
    title.textContent = `${part.mark ? part.mark + ' · ' : ''}${part.spec || partKindLabel(part.kind)}` +
      (length ? ' · 长 ' + fmtNum(length) : '') +
      (part.kind === 'bolt' && Number(part.qty) > 1 ? ` ×${fmtNum(part.qty)} 套` : '');
  }
  const metaBits = [`类型：${partKindLabel(part.kind)}`];
  if (part.axis) metaBits.push('轴线 ' + part.axis);
  if (part.elevation) metaBits.push('标高 ' + part.elevation);
  if (greenDate) metaBits.push('已装（' + fmtDateDot(greenDate) + '）');
  else if (isToday) metaBits.push('今日已选');
  else if (!part.selectable) metaBits.push('连接件/螺栓随主件加入');
  else metaBits.push('未装');
  if (meta) meta.textContent = metaBits.join(' · ');
  if (orient) { orient.hidden = true; orient.textContent = ''; }
  const cardPartsEl = $('#modelCardParts');
  if (cardPartsEl) { cardPartsEl.hidden = true; cardPartsEl.innerHTML = ''; }
  updateModelDirectionArrow(part);
  const detailBtn = $('#modelCardDetail');
  if (detailBtn) detailBtn.hidden = false;
  const locateBtn = $('#modelCardLocate');
  if (locateBtn) locateBtn.hidden = !part.selectable;
  if (btn && undo) {
    btn.hidden = false; undo.hidden = true; btn.disabled = false; btn.textContent = '加入今日';
    if (greenDate) {
      btn.hidden = true;
      undo.hidden = false;
    } else if (isToday) {
      btn.textContent = '移出今日';
      btn.disabled = false;
    } else if (!part.selectable) {
      btn.hidden = true;
    }
  }
}

function showModelToast(text) {
  const box = $('#modelToast');
  if (!box) return;
  const t = $('#modelToastText');
  if (t) t.textContent = text;
  box.hidden = false;
}

function hideModelToast() {
  const box = $('#modelToast');
  if (box) box.hidden = true;
}

function updateModelDateLabel() {
  const el = $('#modelDateLabel');
  if (!el) return;
  if (mv.review) { el.textContent = fmtDateDot(mv.review.date || '') + ' 审核'; return; }
  if (!state.form) return;
  el.textContent = fmtDateDot(state.form.date) + (state.form.date === isoDate() ? ' 今天' : '');
}

function renderModelTodayRow() {
  const box = $('#modelTodayChips');
  if (!box) return;
  if (mv.review) { box.innerHTML = ''; return; }
  const curArea = String((mv && mv.areaId) || modelAreaId() || ''); 
  const parts = ((state.form && state.form.parts) || []).filter(p => { const a = String((p && p.areaId) || ''); return !a || a === curArea; });
  const mains = parts.filter(p => String(p.via || p.id) === String(p.id));
  if (!mains.length) { box.innerHTML = '<span class="mt-empty">暂无，点选主件加入今日</span>'; return; }
  box.innerHTML = mains.map(m => {
    const label = m.mark || m.spec || partKindLabel(m.kind);
    const tip = [m.mark, m.spec, m.axis].filter(Boolean).join(' · ');
    return `<button type="button" class="mr-chip mt-chip" data-today-chip="${esc(m.id)}" title="${esc(tip)}">${esc(label)}</button>`;
  }).join('');
}

function syncModelSelectionState() {
  if (mv.review) {
    mv.todayIds = new Set();
    mv.green = new Map();
    mv.selectedId = null;
    mv.filterMode = 'all';
    rebuildModelFilter();
    updateModelSelectionBox();
    applyModelColors();
    updateModelCard();
    updateModelLegend();
    updateModelDateLabel();
    renderModel();
    return;
  }
  if (!state.form) return;
  const curArea = String((mv && mv.areaId) || modelAreaId() || ''); 
  // v1.21.0：选件按工段隔离——只把当前工段的选件算进本模型的今日/已装/漏检
  const formParts = (state.form.parts || []).filter(p => { const a = String((p && p.areaId) || ''); return !a || a === curArea; });
  // v1.10：今日「标已装」的件带 installed 标记，计入已装而非今日已选
  mv.todayIds = new Set(formParts.filter(p => !p.installed).map(p => String(p.id)));
  if (mv.parts.length) {
    const installed = computeInstalledParts(state.editingId, curArea);
    mv.green = greenSetForModel({ parts: mv.parts }, installed);
    for (const p of formParts) {
      if (p && p.installed && mv.partsById.has(String(p.id))) mv.green.set(String(p.id), state.form.date || isoDate());
    }
  }
  if (mv.selectedId && !mv.partsById.has(String(mv.selectedId))) mv.selectedId = null;
  if (mv.seqGroupKey) {
    ensureSeqGroups();
    const sg = mv.seqGroupByKey.get(mv.seqGroupKey);
    if (sg) mv.seqHighlightIds = seqHighlightSet(sg);
    else { mv.seqGroupKey = ''; mv.seqHighlightIds = null; }
  }
  rebuildModelFilter();
  updateModelSelectionBox();
  applyModelColors();
  updateModelCard();
  updateModelLegend();
  updateLeakButton();
  refreshLegendPanel();
  renderModelTodayRow();
  updateModelDateLabel();
  updateGroupBar();
}

async function loadModelForView() {
  const loading = $('#modelLoading');
  const prompt = $('#modelPrompt');
  try {
    if (loading) loading.hidden = false;
    if (prompt) prompt.hidden = true;
    const idx = await fetchModelIndex(false);
    let areas = idx.areas || [];
    const allowed = teamAreaList();
    if (allowed.length) areas = areas.filter(a => allowed.includes(String(a.id)));
    const want = modelAreaId();
    if (!want) throw new Error('当前项目未配置工段');
    let info = areas.find(a => String(a.id) === want) || areas[0] || { id: want, name: want, version: '' };
    const areaId = String(info.id || want);
    await syncAreaFromBom(areaId, info.name);
    const mfRes = await fetchModelManifest(areaId);
    const installedVer = installedVersionForArea(areaId);
    let manifest = mfRes.manifest;
    if (!manifest && installedVer) manifest = await cacheManifestForVersion(areaId, installedVer);
    if (!manifest || !Array.isArray(manifest.files)) {
      if (loading) loading.hidden = true;
      const offline = navigator.onLine === false;
      showModelPrompt(
        offline ? '需要联网下载当前工段模型' : '还没有下载该工段模型',
        offline ? '当前没有网络，也没有已缓存的模型。请联网后点「重试」（约 3–5 MB）；其它功能照常可用。' : `无法获取 ${areaId} 的模型信息。请联网后点「重试」。`,
        '重试',
        async () => { await loadModelForView(); }
      );
      return;
    }
    const version = String(manifest.version || info.version || '0');
    const isUpdate = !!(installedVer && String(installedVer) !== version);
    const cached = await modelFilesCached(areaId, version, manifest);
    if (!cached) {
      const total = (manifest.files || []).reduce((a, f) => a + (Number(f.size) || 0), 0);
      if (loading) loading.hidden = true;
      const offline = navigator.onLine === false;
      const label = info.name || areaId;
      if (offline) {
        showModelPrompt('需要联网下载当前工段模型',
          `工段：${label}（${areaId}），约 ${(total / 1048576).toFixed(1)} MB。当前没有网络，请联网后点「重试下载」；其它功能照常可用。`,
          '重试下载', async () => { await loadModelForView(); });
        return;
      }
      if (isUpdate) {
        showModelPrompt(`发现新模型 ${version}`,
          `工段：${label}（${areaId}）。本地已下载版本 ${installedVer}，线上最新版本 ${version}（约 ${(total / 1048576).toFixed(1)} MB）。点「更新模型」下载新版本，更新后可离线使用。`,
          '更新模型', async () => {
            const btn = $('#modelDownloadBtn');
            const prog = $('#modelProgress');
            if (btn) btn.disabled = true;
            try {
              if (prog) prog.textContent = '准备下载…';
              await downloadModelFiles(areaId, version, manifest, msg => { if (prog) prog.textContent = msg; });
              hideModelPrompt();
              await loadModelFromCacheAndRender(areaId, version, manifest);
              updateModelUpdateBanner();
            } catch (err) {
              if (prog) prog.textContent = '更新失败：' + (err && err.message ? err.message : err) + '，请检查网络后重试。';
              if (btn) { btn.disabled = false; btn.textContent = '重试更新'; }
            }
          });
        return;
      }
      showModelPrompt('下载当前工段模型',
        `工段：${label}（${areaId}），约 ${(total / 1048576).toFixed(1)} MB。首次使用需联网下载，下载后可离线使用。`,
        '下载模型', async () => {
          const btn = $('#modelDownloadBtn');
          const prog = $('#modelProgress');
          if (btn) btn.disabled = true;
          try {
            if (prog) prog.textContent = '准备下载…';
            await downloadModelFiles(areaId, version, manifest, msg => { if (prog) prog.textContent = msg; });
            hideModelPrompt();
            await loadModelFromCacheAndRender(areaId, version, manifest);
            updateModelUpdateBanner();
          } catch (err) {
            if (prog) prog.textContent = '下载失败：' + (err && err.message ? err.message : err) + '，请检查网络后重试。';
            if (btn) { btn.disabled = false; btn.textContent = '重试下载'; }
          }
        });
      return;
    }
    await loadModelFromCacheAndRender(areaId, version, manifest);
  } catch (e) {
    if (loading) loading.hidden = true;
    showModelPrompt('模型加载失败', String(e && e.message ? e.message : e), '重试', async () => { await loadModelForView(); });
  }
}

function modelGridData(parts, areaId) {
  // 地面轴网：优先按安装图 PDF 的轴网坐标（MODEL_GRID_LAYOUTS / models/projects.json）；
  // 默认 nums 为横向线（y 坐标）、lets 为纵向线（x 坐标）；
  // 若工段的 layout 带 swap:true（如 PR-05-M1/M2），则 nums 为纵向线（x 坐标）、lets 为横向线（y 坐标）。
  const pList = parts || [];
  let minZ = Infinity;
  for (const p of pList) {
    if (Array.isArray(p.bbox) && p.bbox.length === 6) {
      const z0 = Number(p.bbox[2]);
      if (Number.isFinite(z0)) minZ = Math.min(minZ, z0);
    }
  }
  const areaKey = String(areaId || (typeof mv !== 'undefined' && mv ? mv.areaId : '') || '').trim();
  const layout = projectGridLayouts(currentProjectKey())[areaKey];
  const swap = !!(layout && layout.swap);
  let nums, lets;
  if (layout && Array.isArray(layout.nums) && layout.nums.length && Array.isArray(layout.lets) && layout.lets.length) {
    nums = layout.nums.map(([label, pos]) => ({ label: String(label), pos: Number(pos) }))
      .sort((a, b) => swap ? a.pos - b.pos : Number(a.label) - Number(b.label));
    lets = layout.lets.map(([label, pos]) => ({ label: String(label), pos: Number(pos) }))
      .sort((a, b) => a.pos - b.pos);
  } else {
    const numVals = new Map(), letVals = new Map();
    for (const p of pList) {
      if (p.kind !== 'column') continue;
      const ax = String(p.axis || '');
      const nm = ax.match(/(\d+)\s*轴/);
      const lm = ax.match(/([A-Za-z])\s*轴/);
      if (!nm || !lm) continue;
      const pos = p.pos || [];
      const x = Number(pos[0]), y = Number(pos[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const nk = String(nm[1]);
      if (!numVals.has(nk)) numVals.set(nk, []);
      numVals.get(nk).push(y);
      const lk = lm[1].toUpperCase();
      if (!letVals.has(lk)) letVals.set(lk, []);
      letVals.get(lk).push(x);
    }
    if (!numVals.size || !letVals.size) return null;
    const med = arr => {
      const a = arr.slice().sort((x, y) => x - y);
      const m = Math.floor(a.length / 2);
      return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
    };
    nums = [...numVals.entries()].map(([label, vals]) => ({ label, pos: med(vals) }))
      .sort((a, b) => Number(a.label) - Number(b.label));
    lets = [...letVals.entries()].map(([label, vals]) => ({ label, pos: med(vals) }))
      .sort((a, b) => a.pos - b.pos);
  }
  const nMin = Math.min(...nums.map(o => o.pos)), nMax = Math.max(...nums.map(o => o.pos));
  const lMin = Math.min(...lets.map(o => o.pos)), lMax = Math.max(...lets.map(o => o.pos));
  const minX = swap ? nMin : lMin, maxX = swap ? nMax : lMax;
  const minY = swap ? lMin : nMin, maxY = swap ? lMax : nMax;
  const span = Math.max(nMax - nMin, lMax - lMin, 3000);
  const margin = Math.max(1200, Math.min(4000, span * 0.08));
  const labelOff = Math.max(450, margin * 0.35);
  const size = Math.max(650, Math.min(1600, span * 0.03));
  const z = (Number.isFinite(minZ) ? minZ : 0) - 10;
  const lines = [], labels = [];
  if (swap) {
    for (const n of nums) {
      lines.push({ kind: 'num', label: n.label, x1: n.pos, y1: minY - margin, x2: n.pos, y2: maxY + margin });
      labels.push({ kind: 'num', text: n.label, x: n.pos, y: minY - margin - labelOff });
    }
    for (const l of lets) {
      lines.push({ kind: 'let', label: l.label, x1: minX - margin, y1: l.pos, x2: maxX + margin, y2: l.pos });
      labels.push({ kind: 'let', text: l.label, x: minX - margin - labelOff, y: l.pos });
    }
  } else {
    for (const n of nums) {
      lines.push({ kind: 'num', label: n.label, x1: minX - margin, y1: n.pos, x2: maxX + margin, y2: n.pos });
      labels.push({ kind: 'num', text: n.label, x: minX - margin - labelOff, y: n.pos });
    }
    for (const l of lets) {
      lines.push({ kind: 'let', label: l.label, x1: l.pos, y1: minY - margin, x2: l.pos, y2: maxY + margin });
      labels.push({ kind: 'let', text: l.label, x: l.pos, y: minY - margin - labelOff });
    }
  }
  return { z, size, lines, labels, numCount: nums.length, letCount: lets.length };
}

function modelGridLabelTexture(text) {
  const TH = window.THREE;
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.beginPath();
  ctx.arc(64, 64, 50, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#0f6b5c';
  ctx.stroke();
  ctx.fillStyle = '#17231f';
  const txt = String(text || '');
  const fs = txt.length >= 5 ? 25 : txt.length >= 4 ? 30 : txt.length === 3 ? 37 : 52;
  ctx.font = 'bold ' + fs + 'px "Arial", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(txt, 64, 66);
  const tex = new TH.CanvasTexture(cv);
  tex.minFilter = TH.LinearFilter;
  tex.magFilter = TH.LinearFilter;
  return tex;
}

function buildModelGrid() {
  const TH = window.THREE;
  if (!TH || !mv.scene) return;
  if (mv.gridGroup) {
    try { mv.scene.remove(mv.gridGroup); } catch (e) {}
    mv.gridGroup = null;
  }
  const data = modelGridData(mv.parts, mv.areaId);
  if (!data) return;
  const group = new TH.Group();
  group.name = 'modelGrid';
  const verts = [];
  for (const ln of data.lines) {
    verts.push(ln.x1, ln.y1, data.z, ln.x2, ln.y2, data.z);
  }
  const geo = new TH.BufferGeometry();
  geo.setAttribute('position', new TH.BufferAttribute(new Float32Array(verts), 3));
  const mat = new TH.LineBasicMaterial({ color: 0x6f8aa0, transparent: true, opacity: 0.9, depthWrite: false });
  group.add(new TH.LineSegments(geo, mat));
  for (const lb of data.labels) {
    const tex = modelGridLabelTexture(lb.text);
    const sm = new TH.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
    const sp = new TH.Sprite(sm);
    sp.position.set(lb.x, lb.y, data.z + 5);
    sp.scale.set(data.size, data.size, 1);
    sp.renderOrder = 500;
    group.add(sp);
  }
  mv.scene.add(group);
  mv.gridGroup = group;
}

async function loadModelFromCacheAndRender(areaId, version, manifest) {
  const loading = $('#modelLoading');
  if (loading) loading.hidden = false;
  try {
    const prevMf = readLsJson(modelManifestCacheKey(areaId), null);
    if (!prevMf || String(prevMf.version) !== String(version)) writeLsJson(modelManifestCacheKey(areaId), manifest);
    modelInstalledVersions[String(areaId)] = String(version);
    modelInstalledScanned = true;
  } catch (e) {}
  const pkg = await readModelPackage(areaId, version, manifest);
  const parts = Array.isArray(pkg.partsJson && pkg.partsJson.parts) ? pkg.partsJson.parts : [];
  const links = pkg.linksJson && typeof pkg.linksJson === 'object' ? pkg.linksJson : { mains: {}, marks: {} };
  const { TH, renderer, scene, camera } = initModelScene();
  const glb = parseGLB(pkg.glbBuf);
  const geom = new TH.BufferGeometry();
  geom.setAttribute('position', new TH.BufferAttribute(glb.positions, 3));
  geom.setIndex(new TH.BufferAttribute(glb.indices, 1));
  const colors = new Float32Array(glb.positions.length);
  geom.setAttribute('color', new TH.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  const mat = new TH.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05, flatShading: true, side: TH.DoubleSide });
  const mesh = new TH.Mesh(geom, mat);
  scene.add(mesh);
  mv.areaId = areaId;
  mv.version = version;
  mv.manifest = manifest;
  mv.parts = parts;
  mv.partsById = new Map(parts.map(p => [String(p.id), p]));
  mv.links = links;
  const connectorMains = new Map();
  for (const [mid, m] of Object.entries((links && links.mains) || {})) {
    for (const c of (m.connectors || [])) {
      const key = String(c.partId);
      if (!connectorMains.has(key)) connectorMains.set(key, []);
      connectorMains.get(key).push(String(mid));
    }
  }
  mv.connectorMains = connectorMains;
  mv.seqPick = false; mv.seqGroupKey = ''; mv.seqHighlightIds = null;
  mv.seqGroups = null; mv.seqGroupByKey = null; mv.seqPartGroup = null; mv.seqTab = 'frame';
  mv.mesh = mesh;
  mv.colors = colors;
  const faceCount = Math.floor(glb.indices.length / 3);
  const facePart = new Int32Array(faceCount).fill(-1);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    // parts.json 的 istart / icount 以三角形为单位（构建器传入的是三角形列表），
    // raycaster 回调的 faceIndex 也是三角形序号 —— 直接使用，不能再除 3。
    const f0 = Math.max(0, Math.floor(Number(p.istart) || 0));
    const fn = Math.max(0, Math.floor(Number(p.icount) || 0));
    for (let f = f0; f < f0 + fn && f < faceCount; f++) facePart[f] = i;
  }
  mv.facePart = facePart;
  mv.fullIndex = glb.indices;
  mv.fullFacePart = facePart;
  mv.faceCount = faceCount;
  mv.filterMode = 'all';
  mv.selectedId = null;
  mv.recentIds = loadModelRecentIds(areaId).filter(rid => mv.partsById.has(rid) && mv.partsById.get(rid).selectable);
  renderModelRecent();
  resizeModelCanvas();
  computeModelBounds();
  buildModelGrid();
  setModelView('iso');
  mv.loaded = true;
  mv.filterRest = false;
  mv.legendMode = '';
  closeLegendPanel();
  setModelSearchAvailable(true);
  const title = $('#modelTitle');
  if (title) title.innerHTML = `3D 选件 · ${esc(areaId)} <span class="mt-caret">▾</span>`;
  if (loading) loading.hidden = true;
  hideModelPrompt();
  bindModelCanvasEventsOnce();
  syncModelSelectionState();
  renderModel();
  updateModelUpdateBanner();
  if (mv.review) {
    focusModelReviewParts();
    applyModelColors();
    renderModel();
    updateModelLegend();
    updateModelCard();
    updateModelDateLabel();
  }
}

async function openModelView() {
  const sec = $('#viewModel');
  if (!sec) return;
  if (!projectSupports3d(currentProjectKey())) {
    toast('当前项目未配置 3D 模型，请直接在 工程量 / 工序任务 里填写');
    return;
  }
  try { await ensureThree(); }
  catch (e) { toast(e.message || '3D 组件加载失败'); return; }
  state.view = 'model';
  $$('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.view === 'model'));
  const moreBtn = $('#moreBtn'); if (moreBtn) moreBtn.classList.remove('active');
  mv.open = true;
  sec.hidden = false;
  updateModelDateLabel();
  renderModelTodayRow();
  hideModelToast();
  const card = $('#modelCard');
  if (card) card.hidden = true;
  clearModelDirectionArrow();
  hideModelDialog();
  closeLegendPanel();
  clearSeqState();
  if (!mv.loaded) {
    await loadModelForView();
  } else {
    if (mv.areaId !== modelAreaId()) { resetModelViewer(); await loadModelForView(); return; }
    syncModelSelectionState();
    resizeModelCanvas();
    renderModel();
  }
}

function closeModelView() {
  const sec = $('#viewModel');
  if (sec) sec.hidden = true;
  mv.open = false;
  stopModelFlash();
  closeLegendPanel();
  clearSeqState();
  if (modelSearchController) modelSearchController.reset();
  mv.leak = null;
  const leakPanel = $('#leakPanel');
  if (leakPanel) leakPanel.hidden = true;
  const leakPage = leakPanel ? leakPanel.closest('.model-page') : null;
  if (leakPage) leakPage.classList.remove('leak-open');
  hideModelDialog();
  hideModelToast();
  closePartDetail();
  const instSheet0 = $('#installedDateSheet'); if (instSheet0) instSheet0.hidden = true; mv.pendingInstall = null;
  if (mv.batchMode) setBatchMode(false, true);
  showView('today');
}

function addModelMainWithCheck(mainPart) {
  if (!state.form || !mainPart) return;
  const curArea = String((mv && mv.areaId) || modelAreaId() || '');
  const todayIds = new Set((state.form.parts || [])
    .filter(p => { const a = String((p && p.areaId) || ''); return !a || a === curArea; })
    .map(p => String(p.id)));
  if (todayIds.has(String(mainPart.id))) return;
  const snapshot = takeSelectionSnapshot();
  addPartEntry({
    id: mainPart.id, mark: mainPart.mark, kind: mainPart.kind, spec: mainPart.spec,
    qty: 1, length: mainPart.length || 0, mainId: mainPart.id
  }, String(mainPart.id));
  mv.toastSnapshot = { snapshot, mainPart };
  refreshTodayUI();
  syncModelSelectionState();
  finishModelAddToast(mainPart, []);
}

function finishModelAddToast(mainPart, connectorsAdded) {
  const conn = connectorsAdded || [];
  let text = `已加入今日：${mainPart.mark || mainPart.spec || '主件'}`;
  if (conn.length) {
    const plates = conn.filter(c => c.kind !== 'bolt');
    const bolts = conn.filter(c => c.kind === 'bolt');
    const bits = [];
    if (plates.length) bits.push(`连接件×${plates.length}`);
    if (bolts.length) bits.push(`螺栓×${fmtNum(bolts.reduce((a, c) => a + (Number(c.qty) || 1), 0))}套`);
    if (bits.length) text += ' ＋ ' + bits.join('、');
  }
  state.lastOp = {
    type: 'modelAdd',
    snapshot: mv.toastSnapshot ? mv.toastSnapshot.snapshot : null,
    text
  };
  showModelToast(text);
  scheduleDraft();
}

function openModelDialog(mainPart, missing) {
  const dlg = $('#missDialog');
  const list = $('#missList');
  if (!dlg || !list) return;
  mv.miss = { mainPart, list: missing };
  const title = $('#missTitle');
  if (title) title.textContent = `「${mainPart.mark || mainPart.spec || '主件'}」还有 ${missing.length} 类连接件没装`;
  list.innerHTML = missing.map(c => {
    const label = c.kind === 'bolt'
      ? `螺栓 ${esc(c.spec || '')} ×${fmtNum(c.qty)} 套`
      : `${c.kind === 'angle' ? '角钢' : '连接板'} ${esc(c.mark ? c.mark + ' ' : '')}${esc(c.spec || '')}`;
    return `<div class="miss-item">
      <div class="mi-text"><div>${label}</div><div class="mi-sub">随主件 ${esc(mainPart.mark || '')} 配套</div></div>
      <button type="button" class="btn mini" data-miss-locate="${esc(c.id)}">定位</button>
    </div>`;
  }).join('');
  dlg.hidden = false;
}

function hideModelDialog() {
  const dlg = $('#missDialog');
  if (dlg) dlg.hidden = true;
  mv.miss = null;
}

function confirmModelDialogAdd() {
  const ctx = mv.miss;
  if (!ctx) return;
  const mainPart = ctx.mainPart;
  const list = ctx.list || [];
  let added = 0;
  for (const c of list) {
    if (addPartEntry({ ...c, mainId: mainPart.id }, String(mainPart.id))) added += 1;
  }
  hideModelDialog();
  refreshTodayUI();
  syncModelSelectionState();
  finishModelAddToast(mainPart, added ? list : []);
  toast('已加入今日');
}

function confirmModelDialogIgnore() {
  const ctx = mv.miss;
  if (!ctx) return;
  const mainPart = ctx.mainPart;
  const list = ctx.list || [];
  if (!Array.isArray(state.form.ignored)) state.form.ignored = [];
  for (const c of list) {
    if (!state.form.ignored.includes(String(c.id))) state.form.ignored.push(String(c.id));
  }
  hideModelDialog();
  scheduleDraft();
  syncModelSelectionState();
  const snap = state.lastOp;
  state.lastOp = {
    type: 'modelAdd',
    snapshot: mv.toastSnapshot ? mv.toastSnapshot.snapshot : (snap ? snap.snapshot : null),
    text: `已加入今日：${mainPart.mark || mainPart.spec || '主件'}（漏件本次忽略）`
  };
  showModelToast(state.lastOp.text);
}

function undoModelToast() {
  const op = state.lastOp;
  if (!op || op.type !== 'modelAdd' || !op.snapshot) { hideModelToast(); return; }
  restoreSelectionSnapshot(op.snapshot);
  state.lastOp = null;
  mv.toastSnapshot = null;
  hideModelToast();
  refreshTodayUI();
  syncModelSelectionState();
  scheduleDraft();
  toast('已撤销本次加入');
}

function undoInstalledPart(partId) {
  const id = String(partId);
  const uArea = modelAreaId();
  // v1.10：今天「标已装」的件还在今日表单里（可能尚未生成记录），直接从今日移出
  const uInArea = p => { const a = String((p && p.areaId) || ''); return !a || a === uArea; };
  const formPart = state.form ? ((state.form.parts || []).find(p => String(p.id) === id && p.installed && uInArea(p)) || (state.form.parts || []).find(p => String(p.id) === id && p.installed)) : null;
  if (formPart) {
    if (!confirm(`撤销已装：${formPart.mark || formPart.spec || partKindLabel(formPart.kind)}？
会从今天的选件中移出这一件，并去掉对应工作量。`)) return false;
    removePartsFromForm(new Set([id]), formPart.areaId || '');
    syncModelSelectionState();
    if (mv.selectedId && String(mv.selectedId) === id) updateModelCard();
    toast('已撤销已装');
    return true;
  }
  for (const rec of db.records || []) {
    if (!Array.isArray(rec.parts)) continue;
    let idx = rec.parts.findIndex(p => String(p.id) === id && (!p.areaId || String(p.areaId) === uArea));
    if (idx < 0) idx = rec.parts.findIndex(p => String(p.id) === id);
    if (idx < 0) continue;
    const part = rec.parts[idx];
    const label = `${rec.date} 的 ${part.mark || part.spec || partKindLabel(part.kind)}`;
    if (!confirm(`撤销已装：${label}？\n会从该天记录移除这一件，并同步扣减对应工作量。`)) return false;
    rec.parts.splice(idx, 1);
    if (part.kind !== 'bolt' && part.mark) {
      for (const w of rec.works || []) {
        const codes = w.codes || [];
        const ci = codes.lastIndexOf(part.mark);
        if (ci >= 0) { codes.splice(ci, 1); break; }
      }
    }
    rec.updatedAt = Date.now();
    saveDb();
    state.lastOp = null;
    refreshTodayUI();
    syncModelSelectionState();
    toast('已撤销已装');
    return true;
  }
  toast('该件来自旧记录汇总或不在可选记录中，无法单独撤销');
  return false;
}

/* ---------- 自动补漏（今天的选件填完后统一检查） ---------- */

function computeModelLeakItems() {
  const form = state.form;
  if (!form) return [];
  const curArea = String((mv && mv.areaId) || modelAreaId() || '');
  const curParts = (form.parts || []).filter(p => { const a = String((p && p.areaId) || ''); return !a || a === curArea; });
  const todayIds = new Set(curParts.filter(p => p && p.id && !p.installed).map(p => String(p.id)));
  const green = mv.green || new Map();
  const ignored = new Set((form.ignored || []).map(String));
  const seenMain = new Set();
  const activeMains = [];
  const addMain = m => {
    if (!m || !m.selectable) return;
    const id = String(m.id);
    if (seenMain.has(id)) return;
    if (!(green.has(id) || todayIds.has(id))) return;
    seenMain.add(id);
    activeMains.push(m);
  };
  for (const ent of curParts) addMain(mv.partsById.get(String(ent.id)));
  for (const id of green.keys()) addMain(mv.partsById.get(String(id)));
  const groups = new Map();
  const seenConn = new Set();
  for (const m of activeMains) {
    for (const c of linksForMain(mv, m.id, m.mark)) {
      const cid = String((c && c.partId) || '');
      if (!cid || seenConn.has(cid)) continue;
      const cp = mv.partsById.get(cid);
      if (!cp) continue;
      seenConn.add(cid);
      if (green.has(cid) || todayIds.has(cid) || ignored.has(cid)) continue;
      if (!connectorOwnersInstalled(cid, todayIds, green)) continue;
      const kind = c.kind || cp.kind || 'plate';
      const spec = c.spec || cp.spec || '';
      const mark = c.mark || cp.mark || '';
      const qty = Math.max(1, Math.round(Number(c.qty) || Number(cp.qty) || 1));
      const key = [kind, spec, mark, qty].join('|');
      let g = groups.get(key);
      if (!g) {
        g = { key, kind, spec, mark, qty, length: Number(cp.length) || 0, owners: [], ownerIds: [], mainId: '', ids: [], groupCount: 0 };
        groups.set(key, g);
      }
      if (!g.ids.includes(cid)) { g.ids.push(cid); g.groupCount += 1; }
      if (!g.length) g.length = Number(cp.length) || 0;
      const owners = ownerMainsForConnector(cid);
      for (const oid of owners) {
        const op = mv.partsById.get(String(oid));
        if (!op || !op.selectable) continue;
        const id = String(op.id);
        if (!g.ownerIds.includes(id)) g.ownerIds.push(id);
        const olabel = op.mark || op.spec || '主件';
        if (!g.owners.includes(olabel)) g.owners.push(olabel);
        if (!g.mainId || todayIds.has(id)) g.mainId = id;
      }
    }
  }
  const kindOrder = { plate: 0, angle: 1, bolt: 2 };
  return [...groups.values()].sort((a, b) => {
    const ak = kindOrder[a.kind] ?? 9, bk = kindOrder[b.kind] ?? 9;
    if (ak !== bk) return ak - bk;
    const sc = String(a.spec || '').localeCompare(String(b.spec || ''), 'zh');
    if (sc) return sc;
    return String(a.owners[0] || '').localeCompare(String(b.owners[0] || ''), 'zh');
  });
}

function leakItemLabel(item) {
  const base = item.kind === 'bolt'
    ? `螺栓 ${item.spec || ''} ×${fmtNum(item.qty)} 套`
    : `${item.kind === 'angle' ? '角钢' : '连接板'} ${item.mark ? item.mark + ' ' : ''}${item.spec || ''}`;
  return item.groupCount > 1 ? base + ` ×${item.groupCount} 组` : base;
}

function leakRowIds(lk, key) {
  const it = lk.items.find(x => x.key === key);
  return it ? it.ids : [];
}

function openModelLeakPanel() {
  if (!state.form || !mv.loaded) return;
  const items = computeModelLeakItems();
  if (!items.length) {
    const active = new Set();
    const aArea = String((mv && mv.areaId) || modelAreaId() || '');
    for (const e of (state.form.parts || [])) {
      const ea = String((e && e.areaId) || '');
      if (ea && ea !== aArea) continue;
      const p = mv.partsById.get(String(e.id));
      if (p && p.selectable) active.add(String(p.id));
    }
    for (const id of (mv.green || new Map()).keys()) {
      const p = mv.partsById.get(String(id));
      if (p && p.selectable) active.add(String(p.id));
    }
    toast(active.size ? '没有待补小件（已装/今日主件的配套连接件都已计入或忽略）' : '还没有已装或今日选中的主件');
    return;
  }
  if (mv.seqPick || mv.seqGroupKey) exitSeqMode();
  closeLegendPanel();
  mv.leak = { open: true, collapsed: false, items, checked: new Set() };
  renderLeakPanel();
  stopModelFlash();
  updateModelCard();
}

function closeModelLeakPanel() {
  mv.leak = null;
  const panel = $('#leakPanel');
  if (panel) panel.hidden = true;
  const pageEl = panel ? panel.closest('.model-page') : null;
  if (pageEl) pageEl.classList.remove('leak-open');
  stopModelFlash();
  updateModelCard();
}

function leakStats(items) {
  const ids = new Set();
  let total = 0;
  for (const it of items) {
    for (const id of it.ids) ids.add(id);
    total += (Number(it.qty) || 1) * (it.ids.length || 1);
  }
  return { rows: items.length, ids: ids.size, total };
}

function renderLeakPanel() {
  const panel = $('#leakPanel');
  const list = $('#leakList');
  if (!panel || !list) return;
  if (!mv.leak || !mv.leak.open) {
    panel.hidden = true;
    const page0 = panel.closest('.model-page'); if (page0) page0.classList.remove('leak-open');
    return;
  }
  const lk = mv.leak;
  panel.hidden = false;
  panel.classList.toggle('collapsed', !!lk.collapsed);
  const pageEl = panel.closest('.model-page');
  if (pageEl) pageEl.classList.toggle('leak-open', !lk.collapsed);
  const toggle = $('#leakToggleBtn');
  if (toggle) toggle.textContent = lk.collapsed ? '展开' : '收起';
  const title = $('#leakTitle');
  const stats = leakStats(lk.items);
  if (title) title.textContent = '待补小件';
  const count = $('#leakCount');
  if (count) count.textContent = `${stats.rows} 项 / ${fmtNum(stats.total)} 件`;
  const all = $('#leakAll');
  if (all) {
    all.checked = lk.items.length > 0 && lk.checked.size === lk.items.length;
    all.indeterminate = lk.checked.size > 0 && lk.checked.size < lk.items.length;
  }
  if (!lk.collapsed) {
    list.innerHTML = lk.items.map(it => {
      const checked = lk.checked.has(it.key);
      const owners = it.owners.length > 1 ? `所属 ${it.owners.join('、')}` : `所属 ${it.owners[0] || '主件'}`;
      return `<label class="leak-item${checked ? ' checked' : ''}" data-leak-item="${esc(it.key)}">
        <input type="checkbox" data-leak-check="${esc(it.key)}" ${checked ? 'checked' : ''}>
        <span class="li-text"><span class="li-label">${esc(leakItemLabel(it))}</span><span class="li-sub">${esc(owners)}</span></span>
      </label>`;
    }).join('');
  }
  const addBtn = $('#leakAddBtn');
  if (addBtn) {
    let selQty = 0;
    for (const it of lk.items) if (lk.checked.has(it.key)) selQty += (Number(it.qty) || 1) * (it.ids.length || 1);
    addBtn.disabled = lk.checked.size === 0;
    addBtn.textContent = lk.checked.size ? `加入所选（${lk.checked.size} 项 / ${fmtNum(selQty)} 件）` : '加入所选';
  }
}

function refreshLeakFlash() {
  const lk = mv.leak;
  if (!lk || !lk.open) return;
  const ids = [];
  for (const key of lk.checked) for (const id of leakRowIds(lk, key)) ids.push(id);
  if (!ids.length) { stopModelFlash(); applyModelColors(); renderModel(); return; }
  startModelFlash(ids, true);
}

function toggleLeakItem(key, checked) {
  const lk = mv.leak;
  if (!lk || !lk.open) return;
  const k = String(key);
  if (checked === undefined) {
    if (lk.checked.has(k)) lk.checked.delete(k); else lk.checked.add(k);
  } else if (checked) lk.checked.add(k); else lk.checked.delete(k);
  refreshLeakFlash();
  renderLeakPanel();
}

function leakToggleAll(checked) {
  const lk = mv.leak;
  if (!lk || !lk.open) return;
  lk.checked = new Set();
  if (checked) for (const it of lk.items) lk.checked.add(it.key);
  refreshLeakFlash();
  renderLeakPanel();
}

function leakAddSelected() {
  const lk = mv.leak;
  if (!lk || !lk.open) return;
  if (!lk.checked.size) { toast('请先勾选要补的小件'); return; }
  const snapshot = takeSelectionSnapshot();
  let plates = 0, bolts = 0, added = 0;
  for (const it of lk.items) {
    if (!lk.checked.has(it.key)) continue;
    for (const cid of it.ids) {
      const cp = mv.partsById.get(String(cid)) || {};
      const ok = addPartEntry({
        id: String(cid),
        mark: cp.mark || it.mark || '',
        kind: cp.kind || it.kind,
        spec: cp.spec || it.spec || '',
        qty: Number(cp.qty) || Number(it.qty) || 1,
        length: cp.length || it.length || 0,
        mainId: it.mainId
      }, it.mainId);
      if (!ok) continue;
      added += 1;
      if ((cp.kind || it.kind) === 'bolt') bolts += Number(cp.qty) || Number(it.qty) || 1; else plates += 1;
    }
  }
  closeModelLeakPanel();
  refreshTodayUI();
  syncModelSelectionState();
  const bits = [];
  if (plates) bits.push(`连接件×${plates}`);
  if (bolts) bits.push(`螺栓×${fmtNum(bolts)}套`);
  const text = '已补入今日：' + (added ? bits.join('、') : '没有新小件');
  state.lastOp = { type: 'modelAdd', snapshot, text };
  showModelToast(text);
  scheduleDraft();
  toast(added ? '已补入今日' : '所选小件今天已经加入过了');
}

function leakToggleCollapse() {
  if (!mv.leak || !mv.leak.open) return;
  mv.leak.collapsed = !mv.leak.collapsed;
  renderLeakPanel();
  updateModelCard();
}

/* ---------- 设置页：工段模型管理 ---------- */

function renderModelSettingsPanel() {
  const info = $('#modelSettingsInfo');
  const sel = $('#modelAreaSelect');
  const status = $('#modelSettingsStatus');
  const cur = modelAreaId();
  if (info) info.textContent = `当前工段：${cur}`;
  if (sel) {
    const cached = readLsJson(MODEL_INDEX_CACHE_KEY, { areas: [] });
    const allowed = teamAreaList();
    let areas = (cached && Array.isArray(cached.areas) && cached.areas.length) ? cached.areas.slice() : [];
    if (allowed.length) areas = areas.filter(a => allowed.includes(String(a.id)));
    if (allowed.length) for (const id of allowed) if (!areas.some(a => String(a.id) === id)) areas.push({ id, name: id });
    if (!areas.length && cur) areas.push({ id: cur, name: cur });
    sel.innerHTML = areas.map(a => `<option value="${esc(a.id)}" ${String(a.id) === cur ? 'selected' : ''}>${esc(a.name || a.id)}</option>`).join('');
    if (!areas.some(a => String(a.id) === cur) && cur) {
      sel.insertAdjacentHTML('afterbegin', `<option value="${esc(cur)}" selected>${esc(cur)}</option>`);
    }
  }
  if (status) {
    const installed = installedVersionForArea(cur);
    const idx = readLsJson(MODEL_INDEX_CACHE_KEY, { areas: [] });
    const info = ((idx && idx.areas) || []).find(a => String(a.id) === cur);
    if (installed) {
      const mf = readLsJson(modelManifestCacheKey(cur), null);
      let msg = `本地已下载模型：${installed}`;
      if (mf && String(mf.version) === installed && mf.files) {
        const total = mf.files.reduce((a, f) => a + (Number(f.size) || 0), 0);
        msg += ` · 约 ${(total / 1048576).toFixed(1)} MB（实际缓存以浏览器为准）`;
      }
      if (info && info.version && String(info.version) !== installed) msg += `；线上有新版本 ${info.version}`;
      else if (info && info.version) msg += '；已是最新版本';
      status.textContent = msg;
    } else {
      status.textContent = '还没有下载过该工段模型；首次打开 3D 选件时会联网下载（约 3–5 MB）。';
    }
  }
}

async function refreshModelSettings(showToast) {
  const status = $('#modelSettingsStatus');
  if (status) status.textContent = '正在检查模型更新…';
  const idx = await fetchModelIndex(true);
  const cur = modelAreaId();
  const infoArea = (idx.areas || []).find(a => String(a.id) === cur);
  const installed = installedVersionForArea(cur);
  let msg;
  if (!idx.online && !(idx.areas || []).length) msg = '当前离线，无法检查模型更新。';
  else if (!infoArea) msg = '在线列表里没有当前工段，请到设置里重新选择工段。';
  else if (installed && String(infoArea.version) !== installed) msg = `发现新版本 ${infoArea.version}（本地 ${installed}），工程量页和 3D 选件页会提示更新，点一下即可更新模型。`;
  else if (installed) msg = `已是最新模型版本：${infoArea.version}`;
  else msg = `线上可用模型版本：${infoArea.version}，首次打开 3D 选件时下载。`;
  if (status) status.textContent = msg;
  renderModelSettingsPanel();
  if (status) status.textContent = msg;
  if (showToast) toast(msg);
}

async function clearModelCaches() {
  if (!('caches' in window)) { toast('当前浏览器不支持缓存管理'); return; }
  if (!confirm('清除已下载的 3D 模型缓存？\n只删除模型文件，不影响日报数据；下次打开 3D 选件需重新联网下载。')) return;
  try {
    const names = await caches.keys();
    let n = 0;
    for (const name of names) {
      if (name.startsWith('workload-models-')) { await caches.delete(name); n += 1; }
    }
    try {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('workload-model-manifest-')) localStorage.removeItem(k);
      }
    } catch (e) {}
    modelInstalledVersions = {};
    modelInstalledScanned = ('caches' in window);
    resetModelViewer();
    updateModelUpdateBanner();
    toast(n ? `已清除 ${n} 个模型缓存` : '没有已下载的模型缓存');
    renderModelSettingsPanel();
  } catch (e) {
    toast('清除失败');
  }
}

function preloadModelIndex() {
  fetchModelIndex(false).then(() => {
    updateModelUpdateBanner();
    if (state.view === 'more' && state.moreTab === 'settings') renderModelSettingsPanel();
  }).catch(() => {});
}

/* ---------- 3D 选件事件绑定 ---------- */

function bindModelEvents() {
  const openBtn = $('#openModelBtn');
  if (openBtn) openBtn.addEventListener('click', openModelView);
  const backBtn = $('#modelBackBtn');
  if (backBtn) backBtn.addEventListener('click', closeModelView);

  const dlBtn = $('#modelDownloadBtn');
  if (dlBtn) dlBtn.addEventListener('click', () => { if (modelPromptAction) modelPromptAction(); });

  $$('[data-mview]').forEach(btn => btn.addEventListener('click', () => setModelView(btn.dataset.mview)));

  const leakBtn = $('#modelLeakBtn');
  if (leakBtn) leakBtn.addEventListener('click', openModelLeakPanel);
  const leakToggle = $('#leakToggleBtn');
  if (leakToggle) leakToggle.addEventListener('click', leakToggleCollapse);
  const leakClose = $('#leakCloseBtn');
  if (leakClose) leakClose.addEventListener('click', closeModelLeakPanel);
  const leakAll = $('#leakAll');
  if (leakAll) leakAll.addEventListener('change', () => leakToggleAll(leakAll.checked));
  const leakAdd = $('#leakAddBtn');
  if (leakAdd) leakAdd.addEventListener('click', leakAddSelected);
  const leakList = $('#leakList');
  if (leakList) leakList.addEventListener('change', e => {
    const cb = e.target.closest('[data-leak-check]');
    if (!cb) return;
    toggleLeakItem(cb.dataset.leakCheck, cb.checked);
  });
  if (leakList) leakList.addEventListener('click', e => {
    const row = e.target.closest('[data-leak-item]');
    if (!row || e.target.closest('input')) return;
    const cb = row.querySelector('input[type="checkbox"]');
    toggleLeakItem(row.dataset.leakItem, cb ? !cb.checked : undefined);
  });

  const cardBtn = $('#modelCardBtn');
  if (cardBtn) cardBtn.addEventListener('click', () => {
    const part = mv.selectedId ? mv.partsById.get(String(mv.selectedId)) : null;
    if (!part || !part.selectable) return;
    if (mv.todayIds.has(String(part.id))) {
      removeTodayPartByTap(part);
      selectModelPart(String(part.id));
    } else {
      addModelMainWithCheck(part);
    }
  });
  const cardUndo = $('#modelCardUndo');
  if (cardUndo) cardUndo.addEventListener('click', () => {
    if (mv.selectedId) undoInstalledPart(mv.selectedId);
  });
  const cardLocate = $('#modelCardLocate');
  if (cardLocate) cardLocate.addEventListener('click', () => { if (mv.selectedId) focusModelPart(mv.selectedId); });
  const cardPartsBox = $('#modelCardParts');
  if (cardPartsBox) cardPartsBox.addEventListener('click', e => {
    const row = e.target.closest('[data-conn-locate]');
    if (!row) return;
    const ids = String(row.dataset.connLocate || '').split(',').map(x => x.trim()).filter(Boolean);
    locateModelConnectorGroup(ids, row.dataset.connKey || '');
  });
  const runModelUpdate = async (btn) => {
    if (!btn || btn.disabled) return;
    const areaId = btn.dataset.area || (mv.open ? (mv.areaId || modelAreaId()) : modelAreaId());
    const wasOpen = mv.open;
    btn.disabled = true;
    try {
      btn.textContent = '正在获取新模型信息…';
      await fetchModelIndex(true);
      const mfRes = await fetchModelManifest(areaId);
      const manifest = mfRes && mfRes.manifest;
      if (!manifest || !Array.isArray(manifest.files)) throw new Error('无法获取模型信息');
      const version = String(manifest.version || '');
      await downloadModelFiles(areaId, version, manifest, msg => { btn.textContent = msg; });
      if (wasOpen) {
        resetModelViewer();
        hideModelPrompt(); hideModelToast(); hideModelDialog();
        await loadModelFromCacheAndRender(areaId, version, manifest);
      }
      toast('模型已更新到 ' + version);
      renderModelSettingsPanel();
      if (state.view === 'more' && state.moreTab === 'settings') renderModelSettingsPanel();
    } catch (e) {
      toast('模型更新失败：' + (e && e.message ? e.message : e));
    } finally {
      btn.disabled = false;
      updateModelUpdateBanner();
    }
  };
  const updateBanner = $('#modelUpdateBanner');
  if (updateBanner) updateBanner.addEventListener('click', () => runModelUpdate(updateBanner));
  const updateNotice = $('#modelUpdateNotice');
  if (updateNotice) updateNotice.addEventListener('click', () => runModelUpdate(updateNotice));

  const toastUndo = $('#modelUndoBtn');
  if (toastUndo) toastUndo.addEventListener('click', undoModelToast);
  const toastClose = $('#modelToastClose');
  if (toastClose) toastClose.addEventListener('click', () => { state.lastOp = null; hideModelToast(); });

  const missAdd = $('#missAddBtn');
  if (missAdd) missAdd.addEventListener('click', confirmModelDialogAdd);
  const missIgnore = $('#missIgnoreBtn');
  if (missIgnore) missIgnore.addEventListener('click', confirmModelDialogIgnore);
  const missClose = $('#missClose');
  if (missClose) missClose.addEventListener('click', confirmModelDialogIgnore);
  const missList = $('#missList');
  if (missList) missList.addEventListener('click', e => {
    const btn = e.target.closest('[data-miss-locate]');
    if (!btn) return;
    focusModelPart(btn.dataset.missLocate || '');
  });

  const todayList = $('#todayModelList');
  if (todayList) todayList.addEventListener('click', e => {
    const row = e.target.closest('[data-today-detail]');
    if (row) { openTodayPartDetail(row.dataset.todayDetail || ''); return; }
    const btn = e.target.closest('[data-undo-part]');
    if (!btn) return;
    undoTodayPart(btn.dataset.undoPart || '');
  });

  const areaSel = $('#modelAreaSelect');
  if (areaSel) areaSel.addEventListener('change', () => {
    switchModelArea(areaSel.value);
  });
  const refreshBtn = $('#modelRefreshBtn');
  if (refreshBtn) refreshBtn.addEventListener('click', () => refreshModelSettings(true));
  const openFromSettings = $('#modelOpenFromSettingsBtn');
  if (openFromSettings) openFromSettings.addEventListener('click', openModelView);
  const clearBtn = $('#modelClearCacheBtn');
  if (clearBtn) clearBtn.addEventListener('click', clearModelCaches);

  const clearModelCachesInData = $('#clearModelCachesBtn');
  if (clearModelCachesInData) clearModelCachesInData.addEventListener('click', clearModelCachesEvent);

  window.addEventListener('resize', () => {
    if (!mv.open || !mv.renderer) return;
    resizeModelCanvas();
    renderModel();
  });
}

function clearModelCachesEvent() {
  clearModelCaches();
}

/* ================= v1.8 交互增强 ================= */

const AREA_STATUS_NAMES = { installing: '安装中', pending_inspection: '安装完成待报验', accepted: '报验通过' };

function updateLastSaved() {
  const el = $('#lastSaved');
  if (!el) return;
  if (state.dirty) { el.textContent = '有未保存修改'; el.classList.add('dirty'); return; }
  el.classList.remove('dirty');
  if (!state.form) { el.textContent = ''; return; }
  const rec = state.editingId ? db.records.find(r => r.id === state.editingId) : null;
  if (rec) {
    const d = new Date(Number(rec.updatedAt) || 0);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    el.textContent = `已保存 ${hh}:${mm}`;
  } else {
    el.textContent = '尚未保存';
  }
}

function applyDisplayPrefs() {
  const dark = db.settings.theme === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  document.body.classList.toggle('large-font', !!db.settings.largeFont);
  const dt = $('#darkModeToggle');
  if (dt) dt.checked = dark;
  const lt = $('#largeFontToggle');
  if (lt) lt.checked = !!db.settings.largeFont;
}

function decorateSteppers(root) {
  if (!root) return;
  root.querySelectorAll('.num-box input[type="number"]').forEach(inp => {
    if (inp.dataset.stepper) return;
    inp.dataset.stepper = '1';
    const box = inp.parentElement;
    const step = document.createElement('span');
    step.className = 'stepper';
    const minus = document.createElement('button');
    minus.type = 'button'; minus.className = 'step-btn'; minus.textContent = '−'; minus.setAttribute('aria-label', '减少');
    const plus = document.createElement('button');
    plus.type = 'button'; plus.className = 'step-btn'; plus.textContent = '+'; plus.setAttribute('aria-label', '增加');
    box.insertBefore(step, inp);
    step.appendChild(minus); step.appendChild(inp); step.appendChild(plus);
    const apply = (delta) => {
      const stepVal = Math.abs(parseFloat(inp.step || '1')) || 1;
      let v = parseFloat(inp.value);
      if (!isFinite(v)) v = 0;
      v = Math.max(0, Math.round((v + delta * stepVal) * 1000) / 1000);
      inp.value = String(v);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    };
    minus.addEventListener('click', () => apply(-1));
    plus.addEventListener('click', () => apply(1));
  });
}

function updateAreaBadge() {
  const el = $('#areaBadge');
  if (!el) return;
  const def = projectDefaultAreaFor(currentProjectKey());
  el.textContent = modelAreaId() || def || db.settings.team || '日报';
}

function switchModelArea(id) {
  const v = String(id || '').trim() || projectDefaultAreaFor(currentProjectKey()) || modelAreaId();
  db.settings.currentArea = v;
  saveDb();
  resetModelViewer();
  closeAreaSheet();
  renderModelSettingsPanel();
  updateModelUpdateBanner();
  refreshTodayUI();
  updateAreaBadge();
  toast('已切换工段：' + v);
}

function renderAreaSheet() {
  const list = $('#areaSheetList');
  if (!list) return;
  const cur = modelAreaId();
  const cached = readLsJson(MODEL_INDEX_CACHE_KEY, { areas: [] });
  const allowed = teamAreaList();
  let areas = (cached && Array.isArray(cached.areas)) ? cached.areas.slice() : [];
  if (allowed.length) areas = areas.filter(a => allowed.includes(String(a.id)));
  if (allowed.length) for (const id of allowed) if (!areas.some(a => String(a.id) === id)) areas.push({ id, name: id });
  if (cur && !areas.some(a => String(a.id) === cur)) areas.unshift({ id: cur, name: cur });
  list.innerHTML = areas.map(a => {
    const id = String(a.id);
    const isCur = id === cur;
    const downloaded = !!installedVersionForArea(id);
    const size = Number(a.size) || 0;
    const tags = [];
    if (isCur) tags.push('<span class="ao-tag">当前</span>');
    tags.push(downloaded ? '<span class="ao-tag">已下载</span>' : '<span class="ao-tag off">未下载</span>');
    if (size) tags.push(`<span class="ao-tag off">${(size / 1048576).toFixed(1)} MB</span>`);
    return `<button type="button" class="area-opt ${isCur ? 'cur' : ''}" data-area-switch="${esc(id)}">
      <span class="ao-main"><b>${esc(a.name || id)}</b><small>${esc(a.version ? '模型版本 ' + a.version : '')}</small></span>
      <span class="ao-tags">${tags.join('')}</span>
    </button>`;
  }).join('');
}

function openAreaSheet() {
  if (mv.open) closeModelView();
  renderAreaSheet();
  const sheet = $('#areaSheet');
  if (sheet) sheet.hidden = false;
}

function closeAreaSheet() {
  const sheet = $('#areaSheet');
  if (sheet) sheet.hidden = true;
}

let modelSearchSource = null;
let modelSearchIndex = [];
let modelSearchController = null;

function setModelSearchAvailable(available) {
  const bar = $('#modelSearchBar');
  if (bar) bar.hidden = !available;
  if (!available) {
    if (modelSearchController) modelSearchController.reset();
    modelSearchSource = null;
    modelSearchIndex = [];
  }
}

function currentModelSearchIndex() {
  if (!mv.loaded || !window.ModelSearch) return [];
  if (modelSearchSource !== mv.parts) {
    modelSearchSource = mv.parts;
    modelSearchIndex = window.ModelSearch.createIndex(mv.parts, partKindLabel);
  }
  return modelSearchIndex;
}

function closeModelSearchResults() {
  if (modelSearchController) modelSearchController.close();
}

function bindModelSearch() {
  if (!window.ModelSearch) return;
  modelSearchController = window.ModelSearch.bind({
    document,
    getIndex: currentModelSearchIndex,
    getRecent: () => (mv.recentIds || []).map(id => mv.partsById.get(String(id))).filter(p => p && p.selectable),
    getState: modelPartState,
    labelForKind: partKindLabel,
    canOpen: () => mv.loaded && !mv.review,
    onLocate: p => {
      if (!mv.loaded || mv.review || !mv.partsById.has(String(p.id))) return;
      selectModelPart(p.id);
      focusModelPart(p.id);
    }
  });
}

function legendPartsFor(mode) {
  if (mode === 'today') return mv.parts.filter(p => mv.todayIds.has(String(p.id)));
  if (mode === 'green') return mv.parts.filter(p => mv.green.has(String(p.id)));
  if (mode === 'rest') return mv.parts.filter(p => !mv.green.has(String(p.id)) && !mv.todayIds.has(String(p.id)));
  return [];
}

function renderLegendPanel() {
  const panel = $('#legendPanel');
  if (!panel) return;
  const mode = mv.legendMode || '';
  if (!mode) { panel.hidden = true; return; }
  const title = $('#legendTitle');
  const list = $('#legendList');
  const names = { today: '今日已选', green: '已装', rest: '未装' };
  if (title) title.textContent = names[mode] || '';
  const items = legendPartsFor(mode);
  if (list) {
    list.innerHTML = items.length ? items.map(p => {
      const sub = [p.spec || '', p.length ? '长 ' + fmtNum(p.length) : '', p.axis ? '轴 ' + p.axis : ''].filter(Boolean).join(' · ');
      return `<div class="legend-row"><button type="button" class="btn small" data-legend-part="${esc(p.id)}">${esc(p.mark || partKindLabel(p.kind))}</button><span>${esc(sub)}</span></div>`;
    }).join('') : '<div class="empty-tip">暂无构件</div>';
  }
  panel.hidden = false;
}

function legendDotColor(mode) {
  return mode === 'today' ? '#f0b429' : mode === 'green' ? '#3fb56b' : '#7d9ab5';
}

function openLegendPanel(mode) {
  if (!mv.loaded) return;
  if (mv.seqPick || mv.seqGroupKey) exitSeqMode();
  if (mv.legendMode === mode) { closeLegendPanel(); return; }
  if (mv.leak && mv.leak.open) closeModelLeakPanel();
  mv.legendMode = mode;
  mv.filterRest = mode === 'rest';
  renderLegendPanel();
  applyModelColors();
  renderModel();
  updateModelLegend();
}

function closeLegendPanel() {
  const was = mv.legendMode;
  mv.legendMode = '';
  const panel = $('#legendPanel');
  if (panel) panel.hidden = true;
  if (was && mv.filterRest) {
    mv.filterRest = false;
    applyModelColors();
    renderModel();
    updateModelLegend();
  }
}

function refreshLegendPanel() {
  if (mv.legendMode) renderLegendPanel();
}

function updateModelSelectionBox() {
  const TH = window.THREE;
  if (!TH || !mv.scene) return;
  if (mv.selectionBox) {
    try { mv.scene.remove(mv.selectionBox); } catch (e) {}
    try { if (mv.selectionBox.geometry) mv.selectionBox.geometry.dispose(); } catch (e) {}
    try { if (mv.selectionBox.material) mv.selectionBox.material.dispose(); } catch (e) {}
    mv.selectionBox = null;
  }
  if (!mv.selectedId) return;
  const p = mv.partsById.get(String(mv.selectedId));
  if (!p || !Array.isArray(p.bbox) || p.bbox.length < 6) return;
  const box = new TH.Box3(
    new TH.Vector3(p.bbox[0], p.bbox[1], p.bbox[2]),
    new TH.Vector3(p.bbox[3], p.bbox[4], p.bbox[5])
  );
  box.expandByScalar(30);
  const helper = new TH.Box3Helper(box, 0xffffff);
  if (helper.material) {
    helper.material.depthTest = false;
    helper.material.transparent = true;
    helper.material.opacity = 0.95;
    helper.renderOrder = 950;
  }
  mv.selectionBox = helper;
  mv.scene.add(helper);
}

function updateLeakButton() {
  const btn = $('#modelLeakBtn');
  const badge = $('#modelToolsBadge');
  const curArea = String((mv && mv.areaId) || modelAreaId() || '');
  const mains = (state.form && state.form.parts || []).filter(e => {
    const a = String((e && e.areaId) || '');
    if (a && a !== curArea) return false;
    const p = mv.partsById.get(String(e.id));
    return p && p.selectable;
  }).length;
  const items = mains && mv.loaded ? computeModelLeakItems() : [];
  const stats = mains ? leakStats(items) : { total: 0 };
  if (btn) btn.textContent = !mains ? '自动补漏' : (stats.total ? `自动补漏 ${fmtNum(stats.total)}` : '已补齐');
  // v1.21.0：工具按钮不再重复显示漏检数量（只保留「自动补漏」按钮上的计数）
  if (badge) { badge.hidden = true; badge.textContent = ''; }
}

function connectorOwnersInstalled(connectorId, todayIds, green) {
  const owners = ownerMainsForConnector(connectorId);
  if (!owners.length) return true;
  for (const mid of owners) {
    const m = mv.partsById.get(String(mid));
    if (!m) continue;
    const id = String(m.id);
    if (!(todayIds.has(id) || green.has(id))) return false;
  }
  return true;
}

function buildTodayPartsText() {
  const f = state.form;
  if (!f) return '';
  const parts = f.parts || [];
  if (!parts.length) return '';
  const lines = [`${fmtDateDot(f.date)} 今日选件（${modelAreaId()}）`];
  const mains = parts.filter(e => {
    const p = mv.partsById.get(String(e.id));
    return !e.mainId || String(e.mainId) === String(e.id) || (p && p.selectable);
  });
  for (const e of parts) {
    const bt = Number(e.qty) || 1;
    const nm = e.mark || e.spec || '构件';
    if (e.mainId && String(e.mainId) === String(e.id)) {
      lines.push(`${nm} ${e.spec || ''}${e.length ? ' 长' + fmtNum(e.length) : ''}`.trim());
    } else if (String(e.kind) === 'bolt') {
      lines.push(`  螺栓 ${e.spec || ''} ×${fmtNum(bt)} 套`);
    } else {
      lines.push(`  ${e.kind === 'angle' ? '角钢' : '连接板'} ${e.mark ? e.mark + ' ' : ''}${e.spec || ''} ×${fmtNum(bt)}`);
    }
  }
  return lines.join('\n');
}

function buildWeekSummaryText() {
  const w = weeklyStats();
  const added = dailyAddedStats();
  const recs = [...db.records].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const lines = [];
  lines.push('工作量本周汇总');
  lines.push(`周期：${fmtDateDot(w.start)} – ${fmtDateDot(w.end)}`);
  lines.push(`新增完成编号：${w.newCodes} 个`);
  lines.push(`新增工程量：${fmtNum(w.newQty)} 件，折合 ${fmtTon(w.newWeight / 1000)} t`);
  lines.push(`出勤人工：${fmtNum(w.peopleDays)} 人日；加班：${fmtNum(w.otHours)} 人·时`);
  lines.push('');
  lines.push('每日明细：');
  for (const a of added) {
    if (a.date < w.start || a.date > w.end) continue;
    const rec = a.record || {};
    const team = rec.team ? `${rec.team}队` : '';
    lines.push(`${fmtDateDot(a.date)} ${team}：新增 ${a.qty} 件 / ${fmtTon(a.weight / 1000)} t`);
  }
  lines.push('');
  lines.push(`生成时间：${new Date().toLocaleString()}`);
  return lines.join('\n');
}

function bindV18Events() {
  const badge = $('#areaBadge');
  if (badge) badge.addEventListener('click', openAreaSheet);
  const modelTitle = $('#modelTitle');
  if (modelTitle) modelTitle.addEventListener('click', openAreaSheet);
  const sheetClose = $('#areaSheetClose');
  if (sheetClose) sheetClose.addEventListener('click', closeAreaSheet);
  const sheet = $('#areaSheet');
  if (sheet) sheet.addEventListener('click', e => {
    if (e.target === sheet) closeAreaSheet();
    const opt = e.target.closest('[data-area-switch]');
    if (opt) switchModelArea(opt.dataset.areaSwitch || '');
  });

  bindModelSearch();

  const legend = $('#modelLegend');
  if (legend) legend.addEventListener('click', e => {
    const sp = e.target.closest('[data-legend]');
    if (sp) openLegendPanel(sp.dataset.legend || '');
  });
  const legendClose = $('#legendCloseBtn');
  if (legendClose) legendClose.addEventListener('click', closeLegendPanel);
  const legendList = $('#legendList');
  if (legendList) legendList.addEventListener('click', e => {
    const btn = e.target.closest('[data-legend-part]');
    if (!btn) return;
    const id = btn.dataset.legendPart || '';
    closeLegendPanel();
    selectModelPart(id);
    focusModelPart(id);
  });

  $$('[data-fold]').forEach(btn => btn.addEventListener('click', () => {
    const body = $('#' + btn.dataset.fold);
    if (!body) return;
    body.hidden = !body.hidden;
    const open = !body.hidden;
    btn.textContent = open ? '收起' : '展开';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }));

  const dark = $('#darkModeToggle');
  if (dark) dark.addEventListener('change', () => {
    db.settings.theme = dark.checked ? 'dark' : 'light';
    saveDb();
    applyDisplayPrefs();
  });
  const large = $('#largeFontToggle');
  if (large) large.addEventListener('change', () => {
    db.settings.largeFont = large.checked;
    saveDb();
    applyDisplayPrefs();
  });

  const progFilter = $('#progressAreaFilter');
  if (progFilter) progFilter.addEventListener('change', () => {
    state.progressArea = progFilter.value || 'all';
    renderProgress();
  });

  const copyToday = $('#copyTodayPartsBtn');
  if (copyToday) copyToday.addEventListener('click', async () => {
    const text = buildTodayPartsText();
    if (!text) { toast('今天还没有选件'); return; }
    const ok = await copyText(text);
    toast(ok ? '今日选件清单已复制' : '复制失败，请长按日报手动复制');
  });
  const weekBtn = $('#exportWeekBtn');
  if (weekBtn) weekBtn.addEventListener('click', async () => {
    if (!db.records.length) { toast('还没有日报记录'); return; }
    const text = buildWeekSummaryText();
    const ok = await copyText(text);
    toast(ok ? '本周汇总已复制，可粘贴到微信' : '复制失败');
  });

  const preload = $('#modelPreloadAllBtn');
  if (preload) preload.addEventListener('click', preloadAllModels);

  window.addEventListener('beforeunload', e => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

async function preloadAllModels() {
  const status = $('#modelSettingsStatus');
  const btn = $('#modelPreloadAllBtn');
  if (btn) btn.disabled = true;
  try {
    const idx = await fetchModelIndex(true);
    const areas = idx.areas || [];
    if (!areas.length) { if (status) status.textContent = '在线模型列表为空，无法预下载'; return; }
    let done = 0;
    for (const a of areas) {
      const id = String(a.id);
      const mfRes = await fetchModelManifest(id);
      const manifest = mfRes.manifest;
      if (!manifest) continue;
      try {
        await downloadModelFiles(id, String(manifest.version || a.version || ''), manifest, (msg) => {
          if (status) status.textContent = `预下载 ${id}（${done + 1}/${areas.length}）：${msg || ''}`;
        });
        done += 1;
      } catch (e) {}
    }
    if (status) status.textContent = `已预下载 ${done}/${areas.length} 个工段`;
    renderModelSettingsPanel();
    toast(`已预下载 ${done} 个工段模型`);
  } catch (e) {
    if (status) status.textContent = '预下载失败：' + (e && e.message ? e.message : e);
  } finally {
    if (btn) btn.disabled = false;
  }
}


/* ================= v1.9 信息架构改版 ================= */

function normalizeManualIssues(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (!m) continue;
    if (typeof m === 'string') {
      const text = m.trim();
      if (text) out.push({ text, area: '', toPlan: false });
      continue;
    }
    const text = String(m.text || '').trim();
    if (!text) continue;
    out.push({ text, area: String(m.area || '').trim(), toPlan: !!m.toPlan });
  }
  return out;
}

let lastHiddenAt = 0;
function resetToTodayOnOpen() {
  if (!state.form) return;
  if (state.dirty || mv.open) return;
  if (state.form.date === isoDate()) return;
  clearTimeout(draftTimer);
  loadToday(isoDate());
}

function updateDateLabels() {
  if (!state.form) return;
  const d = fmtDateDot(state.form.date);
  const a = $('#laborDateLabel'); if (a) a.textContent = d;
  const b = $('#machineDateLabel'); if (b) b.textContent = d;
  const c = $('#worksDateLabel'); if (c) c.textContent = d;
  const hint = $('#todayHint');
  if (hint) hint.textContent = state.form.date === isoDate() ? '今天' : (state.form.date < isoDate() ? '历史日期' : '未来日期');
}

function shiftDate(delta) {
  if (!state.form) return;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(state.form.date);
  if (!m) return;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setDate(d.getDate() + Number(delta || 0));
  const next = isoDate(d);
  clearTimeout(draftTimer);
  savingDraftNow();
  loadToday(next);
}

function updatePlanStripCount() {
  const pc = $('#planStripCount');
  if (!pc || !state.form) return;
  const txt = planTextForReport({ plan: state.form.plan, tasks: state.form.tasks, manualIssues: state.form.manualIssues });
  const n = txt && txt !== '暂无。' ? txt.split('\n').filter(Boolean).length : 0;
  pc.textContent = `${n} 条`;
}

function openSheet(id) {
  const el = $('#' + id);
  if (el) el.hidden = false;
}
function closeSheet(id) {
  const el = $('#' + id);
  if (el) el.hidden = true;
  if (id === 'numSheet') numSheetTarget = null;
}

function addManualIssue() {
  if (!state.form) return;
  const areaEl = $('#manualIssueArea');
  const textEl = $('#manualIssueText');
  const planEl = $('#manualIssueToPlan');
  const text = String((textEl && textEl.value) || '').trim();
  if (!text) { toast('请填写问题内容'); return; }
  if (!Array.isArray(state.form.manualIssues)) state.form.manualIssues = [];
  state.form.manualIssues.push({ text, area: String((areaEl && areaEl.value) || '').trim(), toPlan: !!(planEl && planEl.checked) });
  if (textEl) textEl.value = '';
  renderIssues();
  scheduleDraft();
  toast('已添加问题');
}

/* ---- 3D 选件：施工顺序分组（按榀 / 连系梁 / 层片，v1.11） ---- */

function seqBboxCenter(b) { return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; }
function seqBoxesTouch(a, b, tol) {
  const t = tol == null ? 80 : tol;
  return a[0] <= b[3] + t && b[0] <= a[3] + t && a[1] <= b[4] + t && b[1] <= a[4] + t && a[2] <= b[5] + t && b[2] <= a[5] + t;
}
function seqAxisNum(part) {
  const m = String((part && part.axis) || '').match(/(\d+)\s*轴/);
  return m ? parseInt(m[1], 10) : null;
}
function seqOrientGridNums(part) {
  const m = String((part && part.orientText) || '').match(/\d+\s*轴/g);
  return m ? m.map(s => parseInt(s, 10)) : [];
}
function seqIsXBeam(p) {
  const d = (p && p.dir) || [0, 0, 0];
  return p.kind === 'beam' && Math.abs(d[0]) >= Math.abs(d[1]) && Math.abs(d[0]) >= Math.abs(d[2]);
}
function seqLayerOf(p) { return Math.round(Number(p.elevation) || 0); }
function seqPad(n) { return String(n).padStart(2, '0'); }
function seqBayOf(y, grids, gridY) {
  const gy = g => (gridY && typeof gridY.get === 'function') ? gridY.get(g) : (gridY ? gridY[g] : undefined);
  if (!grids.length) return [0, 0];
  if (grids.length === 1) return [grids[0], grids[0]];
  if (y <= gy(grids[0])) return [grids[0], grids[1]];
  const last = grids[grids.length - 1];
  if (y >= gy(last)) return [grids[grids.length - 2], last];
  for (let i = 0; i < grids.length - 1; i++) {
    const ga = grids[i], gb = grids[i + 1];
    if (y >= gy(ga) && y <= gy(gb)) return [ga, gb];
  }
  return [grids[0], grids[1]];
}
function seqGridY(mains) {
  const acc = new Map();
  for (const p of mains) {
    if (p.kind !== 'column' || !Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    const g = seqAxisNum(p);
    if (g == null) continue;
    if (!acc.has(g)) acc.set(g, []);
    acc.get(g).push(seqBboxCenter(p.bbox)[1]);
  }
  const gy = new Map();
  for (const [g, arr] of acc) {
    arr.sort((a, b) => a - b);
    gy.set(g, arr[Math.floor(arr.length / 2)]);
  }
  return gy;
}
function seqConnectorEntriesOfMain(main) {
  const out = [];
  const seen = new Set();
  for (const c of linksForMain(mv, main.id, main.mark)) {
    const cid = String((c && c.partId) || '');
    if (!cid || seen.has(cid) || !mv.partsById.has(cid)) continue;
    seen.add(cid);
    out.push({ cid, c });
  }
  return out;
}
function seqConnIdsOfMains(mains) {
  const out = [];
  const seen = new Set();
  for (const main of mains) for (const e of seqConnectorEntriesOfMain(main)) {
    if (seen.has(e.cid)) continue;
    seen.add(e.cid);
    out.push(e.cid);
  }
  return out;
}
function ensureSeqGroups() {
  if (mv.seqGroups && mv.seqGroupByKey && mv.seqPartGroup) return mv.seqGroups;
  const mains = (mv.parts || []).filter(p => p.selectable);
  const gy = seqGridY(mains);
  const grids = [...gy.keys()].sort((a, b) => gy.get(a) - gy.get(b));
  const groups = [];
  const used = new Set();
  const xBeamByGrid = new Map();
  for (const p of mains) {
    if (!seqIsXBeam(p)) continue;
    const nums = seqOrientGridNums(p);
    const g = nums.length ? nums[0] : seqAxisNum(p);
    if (g == null) continue;
    if (!xBeamByGrid.has(g)) xBeamByGrid.set(g, []);
    xBeamByGrid.get(g).push(p);
  }
  for (const g of grids) {
    const base = mains.filter(p => p.kind === 'column' && seqAxisNum(p) === g).concat(xBeamByGrid.get(g) || []);
    if (!base.length) continue;
    const par = base.map((_, i) => i);
    const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[b] = a; };
    for (let i = 0; i < base.length; i++) for (let k = i + 1; k < base.length; k++) {
      if (seqBoxesTouch(base[i].bbox, base[k].bbox, 80)) uni(i, k);
    }
    const comps = new Map();
    for (let i = 0; i < base.length; i++) {
      const r = find(i);
      if (!comps.has(r)) comps.set(r, []);
      comps.get(r).push(base[i]);
    }
    const pieces = [];
    for (const comp of comps.values()) {
      if (!comp.some(p => p.kind === 'column')) continue;
      const x0 = Math.min(...comp.map(p => p.bbox[0]));
      const x1 = Math.max(...comp.map(p => p.bbox[3]));
      pieces.push({ x0, x1, parts: comp });
    }
    pieces.sort((a, b) => a.x0 - b.x0);
    const merged = [];
    for (const pc of pieces) {
      const last = merged[merged.length - 1];
      if (last && pc.x0 <= last.x1 + 250) { last.x1 = Math.max(last.x1, pc.x1); last.parts = last.parts.concat(pc.parts); }
      else merged.push({ x0: pc.x0, x1: pc.x1, parts: pc.parts.slice() });
    }
    merged.forEach((pc, idx) => {
      const name = `${seqPad(g)}轴榀` + (merged.length > 1 ? String(idx + 1) : '');
      groups.push({ key: `frame:${g}:${idx + 1}`, type: 'frame', sort: g * 1000 + idx, name, mains: pc.parts.slice(), connIds: [] });
      for (const p of pc.parts) used.add(p.id);
    });
  }
  const s2 = new Map();
  for (const p of mains) {
    if (used.has(p.id) || p.kind !== 'beam') continue;
    const d = p.dir || [0, 0, 0];
    if (Math.abs(d[0]) >= Math.abs(d[1]) && Math.abs(d[0]) >= Math.abs(d[2])) continue;
    if ((Number(p.length) || 0) < 4000) continue;
    if (!Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    const pair = seqBayOf(seqBboxCenter(p.bbox)[1], grids, gy).slice().sort((a, b) => a - b);
    const lay = seqLayerOf(p);
    const key = `${pair[0]}:${pair[1]}:${lay}`;
    if (!s2.has(key)) s2.set(key, { pair, lay, mains: [] });
    s2.get(key).mains.push(p);
    used.add(p.id);
  }
  for (const { pair, lay, mains: arr } of s2.values()) {
    groups.push({ key: `link:${pair[0]}:${pair[1]}:${lay}`, type: 'link', sort: pair[0] * 100000 + lay * 100 + pair[1], name: `${seqPad(pair[0])}–${seqPad(pair[1])}轴 EL${lay} 连系梁`, mains: arr, connIds: [] });
  }
  const s3 = new Map();
  for (const p of mains) {
    if (used.has(p.id)) continue;
    if (!Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    const pair = seqBayOf(seqBboxCenter(p.bbox)[1], grids, gy).slice().sort((a, b) => a - b);
    const lay = seqLayerOf(p);
    const key = `${pair[0]}:${pair[1]}:${lay}`;
    if (!s3.has(key)) s3.set(key, { pair, lay, mains: [] });
    s3.get(key).mains.push(p);
    used.add(p.id);
  }
  for (const { pair, lay, mains: arr } of s3.values()) {
    groups.push({ key: `layer:${pair[0]}:${pair[1]}:${lay}`, type: 'layer', sort: pair[0] * 100000 + lay * 100 + pair[1], name: `${seqPad(pair[0])}–${seqPad(pair[1])}轴 EL${lay} 层片`, mains: arr, connIds: [] });
  }
  const partGroup = new Map();
  for (const g of groups) {
    g.connIds = seqConnIdsOfMains(g.mains);
    for (const m of g.mains) partGroup.set(String(m.id), g.key);
    for (const cid of g.connIds) if (!partGroup.has(String(cid))) partGroup.set(String(cid), g.key);
  }
  groups.sort((a, b) => a.sort - b.sort);
  mv.seqGroups = groups;
  mv.seqGroupByKey = new Map(groups.map(g => [g.key, g]));
  mv.seqPartGroup = partGroup;
  return groups;
}

function seqGroupStats(g) {
  const st = { mains: g.mains.length, conns: g.connIds.length, rest: 0, today: 0, green: 0, addCount: 0, installCount: 0 };
  const addSet = new Set(), installSet = new Set();
  const groupMainIds = new Set(g.mains.map(m => String(m.id)));
  const ownersOk = (cid, allowToday) => {
    const owners = ownerMainsForConnector(cid);
    if (!owners.length) return false;
    for (const oid of owners) {
      const op = mv.partsById.get(String(oid));
      if (!op) continue;
      const id = String(op.id);
      const stt = modelPartState(id);
      if (stt === 'green' || groupMainIds.has(id) || (allowToday && stt === 'today')) continue;
      return false;
    }
    return true;
  };
  for (const m of g.mains) {
    const s = modelPartState(m.id);
    if (s === 'green') st.green++; else if (s === 'today') st.today++; else st.rest++;
    if (s === 'rest') addSet.add('m:' + m.id);
    if (s !== 'green') installSet.add('m:' + m.id);
  }
  for (const cid of g.connIds) {
    const s = modelPartState(cid);
    if (s === 'green') st.green++; else if (s === 'today') st.today++; else st.rest++;
  }
  for (const main of g.mains) {
    if (modelPartState(main.id) === 'green') continue;
    for (const e of seqConnectorEntriesOfMain(main)) {
      const cst = modelPartState(e.cid);
      if (cst === 'rest' && ownersOk(e.cid, true)) addSet.add('c:' + e.cid);
      if (cst !== 'green' && ownersOk(e.cid, false)) installSet.add('c:' + e.cid);
    }
  }
  st.addCount = addSet.size;
  st.installCount = installSet.size;
  return st;
}

function renderSeqSheet() {
  const list = $('#seqSheetList');
  if (!list) return;
  const groups = ensureSeqGroups();
  const counts = { frame: 0, link: 0, layer: 0 };
  for (const g of groups) counts[g.type] = (counts[g.type] || 0) + 1;
  $$('#seqTabs [data-seq-tab]').forEach(btn => {
    const t = btn.dataset.seqTab || 'frame';
    btn.classList.toggle('active', t === (mv.seqTab || 'frame'));
    const b = btn.querySelector('b');
    if (b) b.textContent = String(counts[t] || 0);
  });
  const tab = ['frame', 'link', 'layer'].includes(mv.seqTab) ? mv.seqTab : 'frame';
  const arr = groups.filter(g => g.type === tab).sort((a, b) => a.sort - b.sort);
  if (!arr.length) { list.innerHTML = '<div class="empty-tip">当前模型没有这一类的分组</div>'; return; }
  list.innerHTML = arr.map(g => {
    const s = seqGroupStats(g);
    return `<div class="seq-row${g.key === mv.seqGroupKey ? ' active' : ''}" data-seq-row="${esc(g.key)}">
      <div class="seq-main"><b>${esc(g.name)}</b><span>主件 ${s.mains} · 小件 ${s.conns} ｜ 未装 ${s.rest} · 今日 ${s.today} · 已装 ${s.green}</span></div>
      <div class="seq-acts">
        <button type="button" class="btn mini" data-seq-add="${esc(g.key)}" ${s.addCount ? '' : 'disabled'}>加入今日</button>
        <button type="button" class="btn mini primary" data-seq-install="${esc(g.key)}" ${s.installCount ? '' : 'disabled'}>标已装</button>
      </div>
    </div>`;
  }).join('');
}

function openSeqSheet() {
  if (!mv.loaded) { toast('模型还没加载完成，请稍候'); return; }
  exitSeqMode();
  closeLegendPanel();
  closeModelSearchResults();
  renderSeqSheet();
  openSheet('seqSheet');
}

function selectSeqGroup(key, opts) {
  ensureSeqGroups();
  const g = mv.seqGroupByKey.get(String(key));
  if (!g) return;
  const wasPick = !!mv.seqPick;
  mv.seqGroupKey = g.key;
  mv.seqHighlightIds = seqHighlightSet(g);
  mv.selectedId = null;
  mv.cardConnFocus = '';
  seqEnsureGroupVisible(g);
  if (opts && opts.focus) seqFocusGroup(g);
  applyModelColors();
  updateModelSelectionBox();
  updateModelCard();
  updateGroupBar();
  renderModel();
  if (wasPick) showSeqPickHint('施工顺序：再点其他构件可换组（点「退出」结束）');
}

function seqHighlightSet(g) {
  const s = new Set();
  for (const m of g.mains) s.add(String(m.id));
  for (const cid of g.connIds) s.add(String(cid));
  return s;
}

function seqEnsureGroupVisible(g) {
  let need = false;
  for (const p of g.mains) { if (!modelFilterMatch(p)) { need = true; break; } }
  if (!need) for (const cid of g.connIds) { const p = mv.partsById.get(cid); if (p && !modelFilterMatch(p)) { need = true; break; } }
  if (need && (mv.filterMode || 'all') !== 'all') setModelFilter('all');
}

function seqFocusGroup(g) {
  if (!mv.center || !window.THREE) return;
  let b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of g.mains) {
    if (!Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], p.bbox[i]); b[i + 3] = Math.max(b[i + 3], p.bbox[i + 3]); }
  }
  if (!Number.isFinite(b[0]) || !Number.isFinite(b[3])) return;
  const TH = window.THREE;
  mv.target = new TH.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  const diag = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1000;
  mv.radius = Math.max(diag * 1.75, 800);
}

function seqGroupByKeyForPart(part) {
  const k = mv.seqPartGroup ? mv.seqPartGroup.get(String(part.id)) : null;
  return k ? mv.seqGroupByKey.get(k) : null;
}
function seqGroupForHit(part, hit) {
  ensureSeqGroups();
  if (part.selectable) return seqGroupByKeyForPart(part);
  const owners = ownerMainsForConnector(part.id)
    .map(mid => mv.partsById.get(String(mid))).filter(Boolean)
    .sort((a, b) => pointToBboxDist2(hit.point, a.bbox) - pointToBboxDist2(hit.point, b.bbox));
  return owners.length ? seqGroupByKeyForPart(owners[0]) : null;
}

function showSeqPickHint(text) {
  const el = $('#modelPickHint');
  if (!el) return;
  if (modelPickHintTimer) { clearTimeout(modelPickHintTimer); modelPickHintTimer = null; }
  el.textContent = text || '施工顺序：点模型里的构件，查看它属于哪一组（点「退出」结束）';
  el.hidden = false;
}

function setSeqPick(on) {
  if (on) {
    if (!mv.loaded) return;
    if (mv.batchMode) setBatchMode(false, true);
    closeLegendPanel();
    if (mv.leak && mv.leak.open) closeModelLeakPanel();
    mv.seqGroupKey = ''; mv.seqHighlightIds = null; mv.selectedId = null;
    if ((mv.filterMode || 'all') !== 'all') setModelFilter('all');
    mv.seqPick = true;
    hideModelToast();
    updateGroupBar();
    updateModelCard();
    applyModelColors();
    updateModelSelectionBox();
    renderModel();
    showSeqPickHint();
  } else {
    exitSeqMode();
  }
}

function clearSeqState() {
  const had = !!(mv.seqPick || mv.seqGroupKey || mv.seqHighlightIds);
  mv.seqPick = false; mv.seqGroupKey = ''; mv.seqHighlightIds = null;
  hideModelPickHint();
  updateGroupBar();
  return had;
}

function exitSeqMode() {
  const had = !!(mv.seqPick || mv.seqGroupKey || mv.seqHighlightIds);
  clearSeqState();
  if (!had) return;
  applyModelColors();
  updateModelSelectionBox();
  updateModelCard();
  renderModel();
}

function updateGroupBar() {
  const bar = $('#groupBar');
  if (!bar) return;
  const g = mv.seqGroupKey && mv.seqGroupByKey ? mv.seqGroupByKey.get(mv.seqGroupKey) : null;
  if (!g) { bar.hidden = true; return; }
  bar.hidden = false;
  const st = seqGroupStats(g);
  const title = $('#groupBarTitle'), meta = $('#groupBarMeta');
  const addBtn = $('#groupAddBtn'), instBtn = $('#groupInstallBtn');
  if (title) title.textContent = g.name;
  if (meta) meta.textContent = `主件 ${st.mains} · 小件 ${st.conns} ｜ 未装 ${st.rest} · 今日 ${st.today} · 已装 ${st.green}`;
  if (addBtn) { addBtn.disabled = !st.addCount; addBtn.textContent = st.addCount ? `加入今日（${st.addCount}）` : '已在今日/已装'; }
  if (instBtn) { instBtn.disabled = !st.installCount; instBtn.textContent = st.installCount ? `标已装（${st.installCount}）` : '已全部安装'; }
}

function seqGroupAddToToday(key) {
  if (!state.form) return false;
  const groups = ensureSeqGroups();
  const g = groups.find(x => x.key === String(key));
  if (!g) return false;
  const snapshot = takeSelectionSnapshot();
  const groupMainIds = new Set(g.mains.map(m => String(m.id)));
  const ownersOk = (cid) => {
    const owners = ownerMainsForConnector(cid);
    if (!owners.length) return false;
    for (const oid of owners) {
      const op = mv.partsById.get(String(oid));
      if (!op) continue;
      const id = String(op.id);
      if (mv.green.has(id) || mv.todayIds.has(id) || groupMainIds.has(id)) continue;
      return false;
    }
    return true;
  };
  let addedMain = 0, addedConn = 0;
  const seenConn = new Set();
  for (const main of g.mains) {
    const mst = modelPartState(main.id);
    if (mst === 'green') continue;
    if (mst !== 'today') {
      if (addPartEntry(main, main.id)) addedMain += 1;
    }
    for (const e of seqConnectorEntriesOfMain(main)) {
      if (seenConn.has(e.cid)) continue;
      seenConn.add(e.cid);
      const cst = modelPartState(e.cid);
      if (cst === 'green' || cst === 'today') continue;
      if (!ownersOk(e.cid)) continue;
      const cp = mv.partsById.get(e.cid);
      if (!cp) continue;
      const ok = addPartEntry({
        id: e.cid,
        mark: cp.mark || e.c.mark || '',
        kind: cp.kind || e.c.kind || 'plate',
        spec: cp.spec || e.c.spec || '',
        qty: Number(cp.qty) || Number(e.c.qty) || 1,
        length: cp.length || 0,
        mainId: String(main.id)
      }, String(main.id));
      if (ok) addedConn += 1;
    }
  }
  if (!addedMain && !addedConn) { toast(`${g.name} 的构件已全部在今日或已装`); return false; }
  const text = `已加入今日：${g.name} 主件 ${addedMain} 件、小件 ${addedConn} 件`;
  state.lastOp = { type: 'modelAdd', snapshot, text };
  refreshTodayUI();
  syncModelSelectionState();
  scheduleDraft();
  showModelToast(text);
  toast(text);
  return true;
}

function seqGroupMarkInstalled(key) {
  if (!state.form) return false;
  const groups = ensureSeqGroups();
  const g = groups.find(x => x.key === String(key));
  if (!g) return false;
  const groupMainIds = new Set(g.mains.map(m => String(m.id)));
  const ownersOk = (cid) => {
    const owners = ownerMainsForConnector(cid);
    if (!owners.length) return false;
    for (const oid of owners) {
      const op = mv.partsById.get(String(oid));
      if (!op) continue;
      const id = String(op.id);
      if (mv.green.has(id) || groupMainIds.has(id)) continue;
      return false;
    }
    return true;
  };
  const toMark = new Map();
  for (const main of g.mains) {
    const mst = modelPartState(main.id);
    if (mst === 'green') continue;
    toMark.set(String(main.id), { part: main, via: String(main.id) });
    for (const e of seqConnectorEntriesOfMain(main)) {
      if (toMark.has(e.cid)) continue;
      if (modelPartState(e.cid) === 'green') continue;
      if (!ownersOk(e.cid)) continue;
      const cp = mv.partsById.get(e.cid);
      if (!cp) continue;
      toMark.set(e.cid, { part: cp, via: String(main.id) });
    }
  }
  if (!toMark.size) { toast(`${g.name} 没有需要标已装的构件`); return false; }
  mv.pendingInstall = { key: String(key), name: g.name, entries: [...toMark.values()].map(x => ({ partId: String(x.part.id), via: String(x.via) })) };
  const sheet = $('#installedDateSheet');
  const input = $('#installedDateInput');
  const hint = $('#installedDateHint');
  if (!sheet || !input) { toast('缺少日期选择界面'); return false; }
  input.value = state.form.date || isoDate();
  if (hint) hint.textContent = `「${g.name}」共 ${toMark.size} 件：将计入所选日期的工程量（吨位、模型选件与螺栓清单），不会自动算到今天。`;
  sheet.hidden = false;
  return true;
}

function ensureInstalledWorkCodes(rec, marks) {
  if (!rec || !Array.isArray(marks) || !marks.length) return;
  const area = modelArea();
  const areaId = area ? area.id : modelAreaId();
  if (!areaId) return;
  if (!Array.isArray(rec.works)) rec.works = [];
  let w = rec.works.find(x => x.areaId === areaId);
  if (!w) { w = { areaId, desc: '', codes: [] }; rec.works.push(w); }
  if (!Array.isArray(w.codes)) w.codes = [];
  for (const mark of marks) {
    if (!mark) continue;
    let limit = 0;
    if (area) { const it = (area.items || []).find(x => x.code === mark); limit = it ? Math.max(0, Math.round(Number(it.qty) || 0)) : 0; }
    const used = w.codes.filter(c => c === mark).length;
    if (limit && used >= limit) continue;
    w.codes.push(mark);
  }
}

function applyGroupInstalled(dateStr) {
  const pending = mv.pendingInstall;
  if (!pending || !state.form) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) { toast('请选择正确的日期'); return; }
  const targetDate = String(dateStr);
  const entries = pending.entries.map(x => {
    const part = mv.partsById.get(String(x.partId));
    return part ? { part, via: String(x.via || part.id) } : null;
  }).filter(Boolean);
  if (!entries.length) { mv.pendingInstall = null; return; }
  let marked = 0;
  if (targetDate === state.form.date) {
    for (const { part, via } of entries) {
      const id = String(part.id);
      const existing = (state.form.parts || []).find(p => String(p.id) === id);
      if (existing) {
        if (existing.installed) continue;
        existing.installed = true;
        marked += 1;
      } else if (addPartEntry(part, via, { installed: true })) {
        marked += 1;
      }
    }
    refreshTodayUI();
    syncModelSelectionState();
    scheduleDraft();
  } else {
    let rec = db.records.find(r => r.date === targetDate);
    const isNew = !rec;
    if (!rec) {
      const lb = blankLabor();
      rec = {
        id: uid('rec'), date: targetDate, team: db.settings.team || '', plan: '',
        labor: lb, manpower: legacyLaborToManpower(lb), machinery: [], machines: [],
        tasks: [], areaStatus: {}, works: [], parts: [], ignored: [], manualIssues: [],
        createdAt: Date.now(), updatedAt: Date.now()
      };
      db.records.push(rec);
    }
    if (!Array.isArray(rec.parts)) rec.parts = [];
    if (!Array.isArray(rec.ignored)) rec.ignored = [];
    const marks = [];
    for (const { part, via } of entries) {
      const id = String(part.id);
      if (rec.parts.some(p => String(p.id) === id)) continue;
      const entry = {
        id, mark: part.mark || '', kind: part.kind || 'part', spec: part.spec || '',
        qty: Math.max(1, Math.round(Number(part.qty) || 1)),
        len: Number(part.length || part.len) || 0,
        mainId: part.mainId || via, via: via || id, source: 'model', installed: true
      };
      if (part.axis) entry.axis = String(part.axis).trim();
      if (part.elevation !== undefined && part.elevation !== null && part.elevation !== '') entry.elevation = String(part.elevation).trim();
      if (part.orientText) entry.orientText = String(part.orientText).trim();
      rec.parts.push(entry);
      if (part.kind !== 'bolt' && part.mark) marks.push(String(part.mark));
      marked += 1;
    }
    ensureInstalledWorkCodes(rec, marks);
    rec.updatedAt = Date.now();
    saveDb();
    refreshTodayUI();
    syncModelSelectionState();
  }
  const sheet = $('#installedDateSheet'); if (sheet) sheet.hidden = true;
  mv.pendingInstall = null;
  const msg = targetDate === isoDate() ? `已标已装并计入今天工作量：${pending.name} ${marked} 件` : `已标已装并计入 ${fmtDateDot(targetDate)} 工作量：${pending.name} ${marked} 件`;
  state.lastOp = null;
  toast(msg);
}

/* ---- 3D 选件：批量 / 一键清空 / 详情 ---- */

function updateBatchBar() {
  const bar = $('#batchBar');
  if (!bar) return;
  bar.hidden = !mv.batchMode;
  const cnt = $('#batchCount');
  if (cnt) cnt.textContent = `已选 ${mv.batchIds.size} 件主件`;
  const addBtn = $('#batchAddBtn');
  if (addBtn) { addBtn.disabled = mv.batchIds.size === 0; addBtn.textContent = mv.batchIds.size ? `加入今日（${mv.batchIds.size}）` : '加入今日'; }
  const bbtn = $('#modelBatchBtn');
  if (bbtn) { bbtn.classList.toggle('primary', mv.batchMode); bbtn.textContent = mv.batchMode ? '退出批量' : '批量'; }
  if (mv.batchMode) showModelPickHint('批量模式：点主件加入/移出待加入列表，点「加入今日」一次提交');
  else hideModelPickHint();
}

function setBatchMode(on, silent) {
  mv.batchMode = !!on;
  if (!mv.batchMode) mv.batchIds = new Set();
  if (mv.batchMode) { closeLegendPanel(); hideModelPickHint(); clearSeqState(); }
  applyModelColors();
  renderModel();
  updateBatchBar();
  if (!silent && mv.batchMode) updateModelCard();
}

function toggleBatchPart(id) {
  if (!mv.batchMode) return;
  const key = String(id);
  const p = mv.partsById.get(key);
  if (!p || !p.selectable) return;
  if (mv.batchIds.has(key)) mv.batchIds.delete(key);
  else {
    if (mv.green.has(key)) { toast('该件已安装，不能重复加入'); return; }
    if (mv.todayIds.has(key)) { toast('该件今天已经加入过了'); return; }
    mv.batchIds.add(key);
  }
  applyModelColors();
  renderModel();
  updateBatchBar();
}

function batchAddSelected() {
  if (!state.form || !mv.batchMode) return;
  const ids = [...mv.batchIds];
  if (!ids.length) { toast('请先点选主件'); return; }
  const snapshot = takeSelectionSnapshot();
  let added = 0;
  for (const id of ids) {
    const p = mv.partsById.get(String(id));
    if (!p || !p.selectable) continue;
    if (mv.green.has(String(id))) continue;
    const ok = addPartEntry({
      id: p.id, mark: p.mark, kind: p.kind, spec: p.spec,
      qty: 1, length: p.length || 0, mainId: p.id
    }, String(p.id));
    if (ok) added += 1;
  }
  mv.batchMode = false;
  mv.batchIds = new Set();
  applyModelColors();
  renderModel();
  updateBatchBar();
  refreshTodayUI();
  syncModelSelectionState();
  if (!added) { toast('这些主件今天已经加入过了'); return; }
  state.lastOp = { type: 'modelAdd', snapshot, text: `已加入今日：${added} 件主件` };
  showModelToast(state.lastOp.text);
  scheduleDraft();
  toast(`已加入今日：${added} 件主件`);
}

function clearTodayModelParts() {
  if (!state.form) return;
  const parts = state.form.parts || [];
  if (!parts.length) { toast('今天还没有模型选件'); return; }
  const mains = parts.filter(p => String(p.via || p.id) === String(p.id)).length;
  if (!confirm(`清空今日已选的 ${mains} 件主件（共 ${parts.length} 个模型选件）？\n对应的今日工程量编号也会一起移除，可用底部「撤销」恢复。`)) return;
  const snapshot = takeSelectionSnapshot();
  const removed = parts.slice();
  state.form.parts = [];
  for (const p of removed) removeCodeForPart(p);
  state.form.ignored = [];
  refreshTodayUI();
  syncModelSelectionState();
  state.lastOp = { type: 'modelAdd', snapshot, text: `已清空今日选件：${mains} 件主件 / ${parts.length} 个构件` };
  showModelToast(state.lastOp.text);
  scheduleDraft();
  toast('已清空今日选件，可点底部「撤销」恢复');
}

function closePartDetail() {
  const sheet = $('#detailSheet');
  if (sheet) sheet.hidden = true;
  mv.detailPartId = null;
}

function detailConnectorsHTML(part) {
  if (!part.selectable) return '';
  const groups = modelCardConnectorGroups(part);
  if (!groups.length) return '<div class="hint">该主件没有配套连接件/螺栓。</div>';
  return '<div class="detail-parts">' + groups.map(g => {
    let green = 0, today = 0;
    const greenIds = [];
    for (const id of g.ids) {
      const sid = String(id);
      if (mv.green.has(sid)) { green += 1; greenIds.push(sid); }
      else if (mv.todayIds.has(sid)) today += 1;
    }
    const rest = g.ids.length - green - today;
    const status = rest > 0 ? (green + today > 0 ? `已装${green}·今日${today}·待装${rest}` : '未装') : (today > 0 ? '今日已选' : '已装');
    const undos = greenIds.map((cid, i) => {
      const cp = mv.partsById.get(cid) || {};
      const nm = cp.mark || cp.spec || cid;
      const tag = greenIds.length > 1 ? ` (${i + 1})` : '';
      return `<button type="button" class="btn mini danger ghost mcp-undo-btn" data-detail-conn-undo="${esc(cid)}">撤销 ${esc(nm)}${tag}</button>`;
    }).join('');
    return `<div class="mcp-row detail-conn-row">
      <button type="button" class="mcp-main-btn" data-detail-conn="${esc(g.key)}">
        <span class="mcp-name">${esc(leakItemLabel({ kind: g.kind, spec: g.spec, mark: g.mark, qty: g.qty }))}</span>
        <span class="mcp-tag">${status}</span>
      </button>
      ${undos ? '<span class="mcp-undolist">' + undos + '</span>' : ''}
    </div>`;
  }).join('') + '</div>';
}

function openPartDetail(partId) {
  const sheet = $('#detailSheet');
  const body = $('#detailBody');
  const actions = $('#detailActions');
  if (!sheet || !body) return;
  const part = partId ? mv.partsById.get(String(partId)) : null;
  if (!part) return;
  if (mv.batchMode) setBatchMode(false, true);
  mv.detailPartId = String(part.id);
  const id = String(part.id);
  const greenDate = mv.green.get(id);
  const isToday = mv.todayIds.has(id);
  const statusText = greenDate ? `已装（${fmtDateDot(greenDate)}）` : (isToday ? '今日已选' : (part.selectable ? '未装' : '连接件/螺栓（随主件加入）'));
  let html = `<div class="db-row"><span class="db-label">编号</span><b>${esc(part.mark || '—')}</b></div>` +
    `<div class="db-row"><span class="db-label">规格</span><span>${esc(part.spec || '—')}</span></div>` +
    `<div class="db-row"><span class="db-label">长度</span><span>${part.length ? fmtNum(part.length) + ' mm' : '—'}</span></div>` +
    `<div class="db-row"><span class="db-label">类型</span><span>${esc(partKindLabel(part.kind))}</span></div>` +
    (part.axis ? `<div class="db-row"><span class="db-label">轴线</span><span>${esc(part.axis)}</span></div>` : '') +
    (part.elevation ? `<div class="db-row"><span class="db-label">标高</span><span>${esc(part.elevation)}</span></div>` : '') +
    `<div class="db-row"><span class="db-label">状态</span><span>${esc(statusText)}</span></div>` +
    (part.orientText ? `<div class="db-row"><span class="db-label">安装位置</span><span>${esc(part.orientText)}</span></div>` : '');
  if (part.selectable) {
    const gs = modelCardConnectorGroups(part);
    const connText = gs.length ? gs.map(g => leakItemLabel({ kind: g.kind, spec: g.spec, mark: g.mark, qty: g.qty })).join('、') : '无';
    html += `<div class="db-row"><span class="db-label">配套连接件</span><span>${esc(connText)}</span></div>`;
    html += detailConnectorsHTML(part);
  }
  body.innerHTML = html;
  let act = `<button type="button" class="btn small" data-detail-locate="${esc(id)}">定位</button>`;
  if (part.selectable) {
    if (greenDate) act += `<button type="button" class="btn small danger ghost" data-detail-undo-installed="${esc(id)}">撤销已装</button>`;
    else if (isToday) act += `<button type="button" class="btn small danger ghost" data-detail-remove="${esc(id)}">移出今日</button>`;
    else act += `<button type="button" class="btn small primary" data-detail-add="${esc(id)}">加入今日</button>`;
  }
  if (actions) actions.innerHTML = act;
  sheet.hidden = false;
}

let numSheetTarget = null;
let numSheetValues = [];
let numSheetIndex = 0;
let numSheetWheelRAF = 0;
let numSheetWheelBound = false;
const NUM_WHEEL_ITEM_H = 48;

function numSheetFmt(v) { return String(Math.round(v * 1000) / 1000); }
function numSheetRange(inp) {
  const step = Math.abs(parseFloat(inp.step || '1')) || 1;
  let min = parseFloat(inp.min);
  if (!isFinite(min) || min < 0) min = 0;
  let max = parseFloat(inp.max);
  if (!isFinite(max) || max <= min) max = step < 1 ? 24 : 99;
  const cur = parseFloat(num(inp.value));
  if (isFinite(cur) && cur > max) max = Math.ceil(cur / step) * step;
  return { min, max, step };
}
function numSheetBuildValues(inp) {
  const { min, max, step } = numSheetRange(inp);
  const arr = [];
  const n = Math.floor((max - min) / step + 1e-9);
  for (let i = 0; i <= n; i++) arr.push(Math.round((min + i * step) * 1000) / 1000);
  return arr;
}
function numSheetNearestIndex(v) {
  if (!numSheetValues.length) return 0;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < numSheetValues.length; i++) {
    const d = Math.abs(numSheetValues[i] - v);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
function numSheetSetActive(idx) {
  const list = $('#numSheetWheelList');
  if (!list) return;
  const items = list.querySelectorAll('.num-wheel-item');
  for (let i = 0; i < items.length; i++) items[i].classList.toggle('active', i === idx);
}
function numSheetScrollTo(idx, smooth) {
  const wheel = $('#numSheetWheel');
  if (!wheel) return;
  const top = Math.max(0, idx * NUM_WHEEL_ITEM_H);
  if (smooth && typeof wheel.scrollTo === 'function') {
    try { wheel.scrollTo({ top, behavior: 'smooth' }); return; } catch (e) {}
  }
  wheel.scrollTop = top;
}
function numSheetPickIndex(idx) {
  if (!numSheetValues.length) return;
  idx = Math.max(0, Math.min(numSheetValues.length - 1, idx));
  numSheetIndex = idx;
  numSheetSetActive(idx);
  const input = $('#numSheetInput');
  if (input) input.value = numSheetFmt(numSheetValues[idx]);
}
function numSheetStep(delta) {
  const input = $('#numSheetInput');
  const cur = input ? parseFloat(num(input.value)) : NaN;
  let idx = isFinite(cur) ? numSheetNearestIndex(cur) : numSheetIndex;
  idx = Math.max(0, Math.min(numSheetValues.length - 1, idx + delta));
  numSheetPickIndex(idx);
  numSheetScrollTo(idx, false);
}
function bindNumSheetEvents() {
  if (numSheetWheelBound) return;
  const wheel = $('#numSheetWheel');
  const list = $('#numSheetWheelList');
  if (!wheel || !list) return;
  numSheetWheelBound = true;
  wheel.addEventListener('scroll', () => {
    if (numSheetWheelRAF) return;
    numSheetWheelRAF = requestAnimationFrame(() => {
      numSheetWheelRAF = 0;
      const sheet = $('#numSheet');
      if (!sheet || sheet.hidden) return;
      const idx = Math.max(0, Math.min(numSheetValues.length - 1, Math.round(wheel.scrollTop / NUM_WHEEL_ITEM_H)));
      if (idx !== numSheetIndex) numSheetPickIndex(idx);
    });
  }, { passive: true });
  list.addEventListener('click', e => {
    const item = e.target.closest('.num-wheel-item');
    if (!item) return;
    const idx = Number(item.dataset.numI) || 0;
    numSheetPickIndex(idx);
    numSheetScrollTo(idx, true);
  });
  const minus = $('#numSheetMinus');
  const plus = $('#numSheetPlus');
  if (minus) minus.addEventListener('click', () => numSheetStep(-1));
  if (plus) plus.addEventListener('click', () => numSheetStep(1));
  const input = $('#numSheetInput');
  if (input) {
    input.addEventListener('input', () => {
      const v = parseFloat(num(input.value));
      if (!isFinite(v)) return;
      const idx = numSheetNearestIndex(v);
      if (numSheetValues[idx] === v) {
        numSheetIndex = idx;
        numSheetSetActive(idx);
        numSheetScrollTo(idx, false);
      }
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); applyNumSheet(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); numSheetStep(1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); numSheetStep(-1); }
      else if (e.key === 'Escape') { e.preventDefault(); closeNumSheet(); }
    });
  }
  wheel.addEventListener('keydown', e => {
    if (e.key === 'ArrowUp') { e.preventDefault(); numSheetStep(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); numSheetStep(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); applyNumSheet(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeNumSheet(); }
  });
}
function openNumSheetFor(inp) {
  if (!inp || inp.disabled || inp.readOnly) return;
  if (inp.closest('#numSheet')) return;
  const sheet = $('#numSheet');
  const input = $('#numSheetInput');
  if (!sheet || !input) return;
  numSheetTarget = inp;
  const title = $('#numSheetTitle');
  let label = '';
  const field = inp.closest('.num-field');
  if (field) { const lab = field.querySelector('.num-label'); if (lab) label = lab.textContent.trim(); }
  if (!label && inp.placeholder) label = inp.placeholder;
  if (!label) label = String(inp.getAttribute('aria-label') || '') || '选择数字';
  if (title) title.textContent = label;
  input.step = inp.step || '1';
  input.min = inp.min || '0';
  input.max = inp.max || '';
  numSheetValues = numSheetBuildValues(inp);
  const cur = parseFloat(num(inp.value));
  const safeCur = isFinite(cur) && cur >= 0 ? cur : 0;
  input.value = numSheetFmt(safeCur);
  numSheetIndex = numSheetNearestIndex(safeCur);
  sheet.hidden = false;
  bindNumSheetEvents();
  const list = $('#numSheetWheelList');
  if (list) {
    list.innerHTML = numSheetValues.map((v, i) =>
      `<button type="button" class="num-wheel-item" data-num-i="${i}" role="option">${numSheetFmt(v)}</button>`).join('');
  }
  numSheetSetActive(numSheetIndex);
  numSheetScrollTo(numSheetIndex, false);
  const wheel = $('#numSheetWheel');
  if (wheel) { try { wheel.focus({ preventScroll: true }); } catch (e) {} }
}
function closeNumSheet() {
  const sheet = $('#numSheet');
  if (sheet) sheet.hidden = true;
  numSheetTarget = null;
}
function applyNumSheet() {
  const input = $('#numSheetInput');
  if (!numSheetTarget || !input) { closeNumSheet(); return; }
  const target = numSheetTarget;
  let v = num(input.value);
  if (!isFinite(v) || v < 0) v = 0;
  target.value = String(v);
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.dispatchEvent(new Event('change', { bubbles: true }));
  closeNumSheet();
}

function openDayFold(kind) {
  const k = kind === 'labor' ? 'Labor' : kind === 'machine' ? 'Machine' : 'Works';
  const fold = $('#fold' + k);
  if (!fold) return;
  const body = fold.querySelector('.day-fold-body');
  const head = fold.querySelector('.day-fold-head');
  if (body) body.hidden = false;
  fold.classList.add('open');
  if (head) { head.setAttribute('aria-expanded','true'); const a = head.querySelector('.dfh-arrow'); if (a) a.textContent = '收起 ›'; }
  setTimeout(() => { try { fold.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }, 30);
}

function updateDayFoldSummaries() {
  if (!state.form) return;
  const f = state.form;
  const l = $('#foldLaborSum');
  if (l) {
    const lines = [];
    const a = laborGroupLine('主体：', f.labor && f.labor.main || {});
    const b = laborGroupLine('起重：', f.labor && f.labor.rig || {});
    if (a) lines.push(a.replace(/：/, ' '));
    if (b) lines.push(b.replace(/：/, ' '));
    l.textContent = lines.length ? lines.join(' · ') : '未填，点开填写';
  }
  const m = $('#foldMachineSum');
  if (m) {
    const list = (f.machinery || []).filter(x => x && (x.name || x.count || x.hours));
    m.textContent = list.length ? list.map(x => `${x.name || '机具'} ${num(x.count)}${x.unit || '台'}`).join(' · ') : '未填，点开填写';
  }
  const w = $('#foldWorksSum');
  if (w) {
    const tasks = f.tasks || [];
    const bits = [];
    if (tasks.length) bits.push('任务 ' + tasks.length + ' 条');
    const outParts = (f.parts || []).filter(p => p && p.kind !== 'bolt' && p.kind !== 'plate' && p.kind !== 'angle');
    if (outParts.length) bits.push('今日已选 ' + outParts.length + ' 件');
    const areas = (f.works || []).filter(x => x && x.items && x.items.length);
    if (areas.length) bits.push('图纸编号 ' + areas.length + ' 区');
    w.textContent = bits.length ? bits.join(' · ') : '未填，点开填写';
  }
}

function bindV115Events() {
  $$('.day-fold-head').forEach(btn => btn.addEventListener('click', () => {
    const fold = btn.closest('.day-fold');
    if (!fold) return;
    const body = fold.querySelector('.day-fold-body');
    if (!body) return;
    body.hidden = !body.hidden;
    fold.classList.toggle('open', !body.hidden);
    btn.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
    const a = btn.querySelector('.dfh-arrow');
    if (a) a.textContent = body.hidden ? '展开 ›' : '收起 ›';
    if (!body.hidden) updateDayFoldSummaries();
  }));
  const toolsBtn = $('#modelToolsBtn');
  const toolSheet = $('#modelToolsSheet');
  if (toolsBtn) toolsBtn.addEventListener('click', () => { if (toolSheet) toolSheet.hidden = false; });
  if (toolSheet) toolSheet.addEventListener('click', e => {
    if (e.target.closest('[data-close-sheet], [data-mview], #modelLeakBtn, #modelBatchBtn, #modelClearBtn, #modelSeqBtn, .mf-chip, [data-search-part]')) toolSheet.hidden = true;
  });
  const instSheet = $('#installedDateSheet');
  if (instSheet) instSheet.addEventListener('click', e => {
    if (e.target === instSheet) { instSheet.hidden = true; mv.pendingInstall = null; }
    if (e.target.closest('[data-close-sheet]')) mv.pendingInstall = null;
  });
  const instOk = $('#installedDateOkBtn');
  if (instOk) instOk.addEventListener('click', () => {
    const inp = $('#installedDateInput');
    applyGroupInstalled(inp ? inp.value : '');
  });
}

function bindV19Events() {
  const moreBtn = $('#moreBtn');
  if (moreBtn) moreBtn.addEventListener('click', () => showView('more'));
  const moreClose = $('#moreCloseBtn');
  if (moreClose) moreClose.addEventListener('click', () => showView('today'));
  $$('.more-tab').forEach(btn => btn.addEventListener('click', () => showMoreTab(btn.dataset.moreTab)));

  const prev = $('#prevDayBtn'); if (prev) prev.addEventListener('click', () => shiftDate(-1));
  const next = $('#nextDayBtn'); if (next) next.addEventListener('click', () => shiftDate(1));
  const todayBtn = $('#todayBtn'); if (todayBtn) todayBtn.addEventListener('click', () => { savingDraftNow(); loadToday(isoDate()); showMoreTabIfNeededForToday(); });

  const issueStrip = $('#issueStrip'); if (issueStrip) issueStrip.addEventListener('click', () => openSheet('issueSheet'));
  const planStrip = $('#planStrip'); if (planStrip) planStrip.addEventListener('click', () => openSheet('planSheet'));
  $$('[data-close-sheet]').forEach(btn => btn.addEventListener('click', () => closeSheet(btn.dataset.closeSheet)));
  $$('.sheet-mask').forEach(mask => mask.addEventListener('click', e => { if (e.target === mask) mask.hidden = true; }));

  const addIssue = $('#addManualIssueBtn'); if (addIssue) addIssue.addEventListener('click', addManualIssue);
  const manualList = $('#manualIssueList');
  if (manualList) manualList.addEventListener('click', e => {
    const del = e.target.closest('[data-del-manual-issue]');
    if (!del || !state.form) return;
    state.form.manualIssues = normalizeManualIssues(state.form.manualIssues);
    state.form.manualIssues.splice(Number(del.dataset.delManualIssue), 1);
    renderIssues(); scheduleDraft();
  });
  const planLine = $('#planAddLineBtn');
  if (planLine) planLine.addEventListener('click', () => {
    if (!state.form) return;
    const inp = $('#planLineInput');
    const text = String((inp && inp.value) || '').trim();
    if (!text) { toast('请输入明日安排内容'); return; }
    state.form.plan = String(state.form.plan || '').trim();
    state.form.plan = state.form.plan ? state.form.plan + '\n' + text : text;
    const ta = $('#planInput'); if (ta) ta.value = state.form.plan;
    if (inp) inp.value = '';
    updatePlanStripCount();
    scheduleDraft();
  });

  const detailBtn = $('#todayPartsDetailBtn');
  if (detailBtn) detailBtn.addEventListener('click', () => {
    const sheet = $('#detailSheet'), body = $('#detailBody'), actions = $('#detailActions');
    if (!sheet || !body) return;
    mv.detailPartId = '';
    body.innerHTML = todayPartsDetailHTML();
    if (actions) actions.innerHTML = '';
    sheet.hidden = false;
  });
  const detailBodyEl = $('#detailBody');
  if (detailBodyEl) detailBodyEl.addEventListener('click', e => {
    const formRem = e.target.closest('[data-form-remove]');
    if (formRem) {
      const fp = (state.form && state.form.parts || []).find(x => String(x.id) === String(formRem.dataset.formRemove));
      if (fp && removeTodayPartByTap(fp)) closePartDetail();
      return;
    }
    const formUndo = e.target.closest('[data-form-undo-installed]');
    if (formUndo) {
      if (undoInstalledPart(formUndo.dataset.formUndoInstalled || '')) closePartDetail();
      return;
    }
    const btn = e.target.closest('[data-undo-part]');
    if (!btn) return;
    undoTodayPart(btn.dataset.undoPart || '');
    const body = $('#detailBody');
    const sheet = $('#detailSheet');
    if (body && sheet && !sheet.hidden && !mv.detailPartId) body.innerHTML = todayPartsDetailHTML();
  });
  const clearToday = $('#clearTodayPartsBtn');
  if (clearToday) clearToday.addEventListener('click', clearTodayModelParts);

  const batchBtn = $('#modelBatchBtn');
  if (batchBtn) batchBtn.addEventListener('click', () => setBatchMode(!mv.batchMode));
  const batchAdd = $('#batchAddBtn'); if (batchAdd) batchAdd.addEventListener('click', batchAddSelected);
  const batchCancel = $('#batchCancelBtn'); if (batchCancel) batchCancel.addEventListener('click', () => setBatchMode(false));
  const modelClear = $('#modelClearBtn'); if (modelClear) modelClear.addEventListener('click', clearTodayModelParts);
  const cardDetail = $('#modelCardDetail');
  if (cardDetail) cardDetail.addEventListener('click', () => { if (mv.selectedId) openPartDetail(mv.selectedId); });
  const detailSheet = $('#detailSheet');
  if (detailSheet) detailSheet.addEventListener('click', e => {
    if (e.target === detailSheet) { closePartDetail(); return; }
    const formRem = e.target.closest('[data-form-remove]');
    if (formRem) {
      const fp = (state.form && state.form.parts || []).find(x => String(x.id) === String(formRem.dataset.formRemove));
      if (fp && removeTodayPartByTap(fp)) closePartDetail();
      return;
    }
    const formUndo = e.target.closest('[data-form-undo-installed]');
    if (formUndo) {
      if (undoInstalledPart(formUndo.dataset.formUndoInstalled || '')) closePartDetail();
      return;
    }
    const loc = e.target.closest('[data-detail-locate]');
    if (loc) {
      const id = loc.dataset.detailLocate || mv.detailPartId;
      if (mv.detailPartId) closePartDetail();
      if (id) { selectModelPart(id); focusModelPart(id); }
      return;
    }
    const connUndo = e.target.closest('[data-detail-conn-undo]');
    if (connUndo) {
      const cid = connUndo.dataset.detailConnUndo || '';
      if (cid && undoInstalledPart(cid)) {
        if (mv.detailPartId) openPartDetail(mv.detailPartId);
      }
      return;
    }
    const conn = e.target.closest('[data-detail-conn]');
    if (conn && mv.detailPartId) {
      const part = mv.partsById.get(String(mv.detailPartId));
      const groups = part ? modelCardConnectorGroups(part) : [];
      const g = groups.find(x => String(x.key) === conn.dataset.detailConn);
      if (g) { closePartDetail(); locateModelConnectorGroup(g.ids, g.key); }
      return;
    }
    const add = e.target.closest('[data-detail-add]');
    if (add) {
      const p = mv.partsById.get(String(add.dataset.detailAdd));
      if (p) { addModelMainWithCheck(p); if (mv.detailPartId) openPartDetail(p.id); }
      return;
    }
    const rem = e.target.closest('[data-detail-remove]');
    if (rem) {
      const p = mv.partsById.get(String(rem.dataset.detailRemove));
      if (p && removeTodayPartByTap(p)) {
        if (mv.detailPartId) openPartDetail(p.id);
        if (mv.selectedId && String(mv.selectedId) === String(p.id)) selectModelPart(String(p.id));
      }
      return;
    }
    const undo = e.target.closest('[data-detail-undo-installed]');
    if (undo) {
      if (undoInstalledPart(undo.dataset.detailUndoInstalled || '')) {
        if (mv.detailPartId) openPartDetail(mv.detailPartId);
      }
    }
  });

  document.addEventListener('click', e => {
    const inp = e.target.closest && e.target.closest('input[type="number"]');
    if (!inp) return;
    if (inp.closest('#numSheet') || inp.closest('.model-page')) return;
    if (inp === numSheetTarget) return;
    if (inp.offsetParent === null) return;
    e.preventDefault();
    openNumSheetFor(inp);
  });
  const numOk = $('#numSheetOk'); if (numOk) numOk.addEventListener('click', applyNumSheet);
  const numCancel = $('#numSheetCancel'); if (numCancel) numCancel.addEventListener('click', closeNumSheet);
  bindNumSheetEvents();
}

function bindV110Events() {
  const chips = $('#modelFilterChips');
  if (chips) chips.addEventListener('click', e => {
    const btn = e.target.closest('[data-mfilter]');
    if (!btn) return;
    setModelFilter(btn.dataset.mfilter || 'all');
  });
  const recent = $('#modelRecentChips');
  if (recent) recent.addEventListener('click', e => {
    const btn = e.target.closest('[data-recent-id]');
    if (!btn) return;
    const id = btn.dataset.recentId || '';
    const p = mv.partsById.get(String(id));
    if (!p) return;
    if (!modelFilterMatch(p)) setModelFilter('all');
    selectModelPart(id);
    focusModelPart(id);
    closeModelSearchResults();
  });
  const todayChips = $('#modelTodayChips');
  if (todayChips) todayChips.addEventListener('click', e => {
    const btn = e.target.closest('[data-today-chip]');
    if (!btn) return;
    const id = btn.dataset.todayChip || '';
    const p = mv.partsById.get(String(id));
    if (!p) { openTodayPartDetail(id); return; }
    if (!modelFilterMatch(p)) setModelFilter('all');
    selectModelPart(id);
    focusModelPart(id);
    openPartDetail(id);
  });
  const seqBtn = $('#modelSeqBtn');
  if (seqBtn) seqBtn.addEventListener('click', openSeqSheet);
  const seqTabs = $('#seqTabs');
  if (seqTabs) seqTabs.addEventListener('click', e => {
    const tabBtn = e.target.closest('[data-seq-tab]');
    if (!tabBtn) return;
    mv.seqTab = tabBtn.dataset.seqTab || 'frame';
    renderSeqSheet();
  });
  const seqPick = $('#seqPickBtn');
  if (seqPick) seqPick.addEventListener('click', () => {
    closeSheet('seqSheet');
    setSeqPick(true);
  });
  const seqList = $('#seqSheetList');
  if (seqList) seqList.addEventListener('click', e => {
    const addBtn = e.target.closest('[data-seq-add]');
    if (addBtn) {
      const key = addBtn.dataset.seqAdd || '';
      if (seqGroupAddToToday(key)) { closeSheet('seqSheet'); selectSeqGroup(key, { focus: true }); }
      return;
    }
    const instBtn = e.target.closest('[data-seq-install]');
    if (instBtn) {
      const key = instBtn.dataset.seqInstall || '';
      if (seqGroupMarkInstalled(key)) { closeSheet('seqSheet'); selectSeqGroup(key, { focus: true }); }
      return;
    }
    const row = e.target.closest('[data-seq-row]');
    if (row) {
      const key = row.dataset.seqRow || '';
      closeSheet('seqSheet');
      selectSeqGroup(key, { focus: true });
    }
  });
  const gbClose = $('#groupBarClose');
  if (gbClose) gbClose.addEventListener('click', exitSeqMode);
  const gbAdd = $('#groupAddBtn');
  if (gbAdd) gbAdd.addEventListener('click', () => { if (mv.seqGroupKey) seqGroupAddToToday(mv.seqGroupKey); });
  const gbInst = $('#groupInstallBtn');
  if (gbInst) gbInst.addEventListener('click', () => { if (mv.seqGroupKey) seqGroupMarkInstalled(mv.seqGroupKey); });
}

function bindV113Events() {
  const laborWorkers = $('#laborWorkers');
  if (laborWorkers) laborWorkers.addEventListener('click', e => {
    const btn = e.target.closest('[data-worker]');
    if (btn && state.form) toggleWorker(btn.dataset.worker || '');
  });
  const workersManage = $('#workersManageBtn');
  if (workersManage) workersManage.addEventListener('click', () => {
    showView('more', 'settings');
    setTimeout(() => {
      const wrap = $('#workerSettings');
      if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  });

  // 机具：快捷项编辑器（设置页 + 机具页弹层共用同一套行）
  setupMachineEditorEvents($('#machineSettingsRows'));
  setupMachineEditorEvents($('#machineQuickEditor'));
  const addMt = $('#addMachineTemplateBtn');
  if (addMt) addMt.addEventListener('click', () => {
    const wrap = $('#machineSettingsRows');
    if (!wrap) return;
    wrap.insertAdjacentHTML('beforeend', machineEditorRowHTML({ name: '', unit: '台', hours: '' }));
    showSettingsDirty();
  });
  const editQuick = $('#editMachineQuickBtn');
  if (editQuick) editQuick.addEventListener('click', () => {
    renderMachineEditor($('#machineQuickEditor'), machineCatalog());
    openSheet('machineQuickSheet');
  });
  const addQuickRow = $('#addMachineQuickRowBtn');
  if (addQuickRow) addQuickRow.addEventListener('click', () => {
    const wrap = $('#machineQuickEditor');
    if (wrap) wrap.insertAdjacentHTML('beforeend', machineEditorRowHTML({ name: '', unit: '台', hours: '' }));
  });
  const saveQuick = $('#saveMachineQuickSheetBtn');
  if (saveQuick) saveQuick.addEventListener('click', () => {
    const list = readMachineEditor($('#machineQuickEditor'));
    if (!list.length) { toast('至少保留一个设备'); return; }
    db.settings.machineCatalog = normalizeMachineCatalog(list);
    saveDb();
    syncSettingsUI();
    renderMachineList();
    closeSheet('machineQuickSheet');
    toast('快捷项已保存');
  });
  const saveCurrentQuick = $('#saveMachineQuickBtn');
  if (saveCurrentQuick) saveCurrentQuick.addEventListener('click', () => {
    if (!state.form || !state.form.machinery.length) { toast('今天还没有机具'); return; }
    const cat = machineCatalog().map(m => ({ ...m }));
    let added = 0;
    for (const m of state.form.machinery) {
      const name = normalizeMachineName(m.name);
      if (!name) continue;
      if (cat.some(x => x.name === name)) continue;
      cat.push({ name, unit: String(m.unit || '台').trim() || '台', hours: num(m.hours) });
      added += 1;
    }
    if (!added) { toast('当前机具都已在快捷项里'); return; }
    db.settings.machineCatalog = normalizeMachineCatalog(cat);
    saveDb();
    syncSettingsUI();
    renderMachineList();
    toast(`已添加 ${added} 个快捷项`);
  });

  // 设置：人员名单 / 任务预设 / 未保存提示
  const settingsView = $('#view-settings');
  if (settingsView) {
    settingsView.addEventListener('input', e => {
      if (e.target.closest('#displayCard')) return;
      showSettingsDirty();
    });
    settingsView.addEventListener('change', e => {
      if (e.target.closest('#displayCard')) return;
      showSettingsDirty();
    });
    settingsView.addEventListener('click', e => {
      const peDel = e.target.closest('[data-pe-del]');
      if (peDel) {
        const row = peDel.closest('[data-pe-row]');
        if (row) { row.remove(); showSettingsDirty(); }
        return;
      }
      const peUp = e.target.closest('[data-pe-up]');
      if (peUp) {
        const row = peUp.closest('[data-pe-row]');
        if (row && row.previousElementSibling) { row.parentNode.insertBefore(row, row.previousElementSibling); showSettingsDirty(); }
        return;
      }
      const peDown = e.target.closest('[data-pe-down]');
      if (peDown) {
        const row = peDown.closest('[data-pe-row]');
        if (row && row.nextElementSibling) { row.parentNode.insertBefore(row.nextElementSibling, row); showSettingsDirty(); }
        return;
      }
      const tpAdd = e.target.closest('[data-tp-add]');
      if (tpAdd) {
        const editor = tpAdd.closest('.tp-editor');
        const kind = tpAdd.dataset.tpAdd;
        const wrap = editor ? editor.querySelector('.tp-rows') : null;
        if (wrap) {
          if (wrap.querySelector('.empty-tip')) wrap.innerHTML = '';
          wrap.insertAdjacentHTML('beforeend', presetRowHTML(''));
          showSettingsDirty();
        }
      }
    });
  }
  const addWorker = $('#addWorkerBtn');
  if (addWorker) addWorker.addEventListener('click', () => {
    const wrap = $('#workerSettings');
    if (!wrap) return;
    if (wrap.querySelector('.empty-tip')) wrap.innerHTML = '';
    wrap.insertAdjacentHTML('beforeend', workerRowHTML(''));
    showSettingsDirty();
  });
  const presetBatchAdd = $('#presetBatchAddBtn');
  if (presetBatchAdd) presetBatchAdd.addEventListener('click', () => {
    const kind = String(($('#presetBatchKind') || {}).value || 'area');
    const textEl = $('#presetBatchText');
    const lines = String((textEl && textEl.value) || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    if (!lines.length) { toast('请输入预设，每行一条'); return; }
    const wrap = $('#taskPreset' + kind.charAt(0).toUpperCase() + kind.slice(1));
    if (!wrap) return;
    const existing = new Set($$('[data-preset-input]', wrap).map(i => String(i.value || '').trim()).filter(Boolean));
    let added = 0;
    for (const line of lines) {
      if (existing.has(line)) continue;
      existing.add(line);
      if (wrap.querySelector('.empty-tip')) wrap.innerHTML = '';
      wrap.insertAdjacentHTML('beforeend', presetRowHTML(line));
      added += 1;
    }
    if (textEl) textEl.value = '';
    if (added) { showSettingsDirty(); toast(`已添加 ${added} 条预设，正在保存`); }
    else toast('这些预设已存在');
  });

  // 任务字段：预设下拉 + 自动记住最近输入
  const taskList = $('#taskList');
  if (taskList) {
    taskList.addEventListener('change', e => {
      if (!state.form) return;
      const sel = e.target.closest('[data-tpreset]');
      if (sel) {
        const card = sel.closest('.task-card');
        const idx = Number(card && card.dataset.idx);
        const t = state.form.tasks[idx];
        const field = sel.dataset.tpreset;
        if (t && field) {
          const val = sel.value;
          if (val) {
            t[field] = val;
            const inp = card.querySelector(`[data-tf="${field}"]`);
            if (inp) inp.value = val;
            if (field === 'area') refreshTaskCardAxisPresets(card);
            noteTaskRecent(field, val);
            updateTaskPreview(idx);
            renderIssues();
            renderAutoPlan();
            scheduleDraft();
          }
          sel.value = '';
        }
        return;
      }
      const tf = e.target.dataset && e.target.dataset.tf;
      if (tf === 'area' || tf === 'axis' || tf === 'desc') noteTaskRecent(tf, e.target.value);
    });
  }

  // 更新提示 / 更新内容
  const upNow = $('#appUpdateNowBtn');
  if (upNow) upNow.addEventListener('click', applyAppUpdate);
  const upNotes = $('#appUpdateNotesBtn');
  if (upNotes) upNotes.addEventListener('click', openUpdateSheet);
  const upIgnore = $('#appUpdateIgnoreBtn');
  if (upIgnore) upIgnore.addEventListener('click', () => {
    if (pendingUpdate) {
      try { localStorage.setItem(UPDATE_IGNORE_KEY, pendingUpdate.version); } catch (e) {}
      toast('已忽略该版本');
    }
    hideAppUpdateBanner();
  });
  const showNotes = $('#showUpdateNotesBtn');
  if (showNotes) showNotes.addEventListener('click', async () => {
    if (pendingUpdate) openUpdateSheet();
    else await checkAppUpdate({ manual: true });
  });
  const usNow = $('#updateSheetNowBtn');
  if (usNow) usNow.addEventListener('click', applyAppUpdate);
  const usLater = $('#updateSheetLaterBtn');
  if (usLater) usLater.addEventListener('click', () => closeSheet('updateSheet'));

  window.addEventListener('online', () => {
    updateNetBadge();
    checkAppUpdate({ manual: false });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkAppUpdate({ manual: false });
  });
}

function showMoreTabIfNeededForToday() {
  if (state.view === 'more') showView('today');
}


/* ================= 启动 ================= */



/* ================= v1.18.0 云端同步（Cloudflare Worker + D1） ================= */
const CLOUD_CFG_KEY = 'workload-cloud-v1';
const CLOUD_UPLOADED_KEY = 'workload-cloud-uploaded-v1';
const CLOUD_DEVICE_KEY = 'workload-cloud-device-v1';
const CLOUD_REVIEW_KEY = 'workload-cloud-review-v1';
const CLOUD_DETAIL_KEY = 'workload-cloud-detail-v1';
const cloudUploadingIds = new Set();
let cloudSyncing = false;
let cloudResyncQueued = false;
let cloudLastError = '';

function cloudNormalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.replace(/\/+$/, '');
}

function normalizeSavedTeams(list) {
  const out = [];
  const seen = new Set();
  for (const raw of (Array.isArray(list) ? list : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const url = cloudNormalizeUrl(raw.url);
    const teamCode = String(raw.teamCode || '').trim();
    if (!url || !teamCode) continue;
    const k = url + '|' + teamCode;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ url, teamCode, teamName: String(raw.teamName || teamCode).slice(0, 80), lastSyncAt: String(raw.lastSyncAt || '') });
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeCloudCfg(c) {
  const o = c && typeof c === 'object' ? c : {};
  return {
    url: cloudNormalizeUrl(o.url),
    teamCode: String(o.teamCode || '').trim(),
    adminPassword: String(o.adminPassword || ''),
    initKey: String(o.initKey || ''),
    savedTeams: normalizeSavedTeams(o.savedTeams),
    cfgUpdatedAt: String(o.cfgUpdatedAt || ''),
    lastSyncAt: String(o.lastSyncAt || '')
  };
}

// v1.21.0: multi-team. Keep a list of recently used teams (admin only) so the
// technical department can switch between teams; a worker phone binds one team.
function cloudRememberTeam(url, teamCode, teamName) {
  const c = cloudCfg();
  const list = normalizeSavedTeams(c.savedTeams);
  const k = url + '|' + teamCode;
  const idx = list.findIndex(t => t.url + '|' + t.teamCode === k);
  const item = { url, teamCode, teamName: teamName || (idx >= 0 ? list[idx].teamName : teamCode), lastSyncAt: idx >= 0 ? list[idx].lastSyncAt : '' };
  if (idx >= 0) list[idx] = item; else list.unshift(item);
  c.savedTeams = list.slice(0, 8);
  saveCloudCfg(c);
}

function cloudWorkerTeamGuard(nextUrl, nextTeam) {
  if (!IS_WORKER) return;
  const cur = cloudCfg();
  const hasLocal = (Array.isArray(db.records) && db.records.length > 0) || (Array.isArray(db.areas) && db.areas.some(a => a && a.items && a.items.length));
  const bound = (cur.teamCode && cur.teamCode !== nextTeam && (hasLocal || (cur.url && cur.url !== nextUrl) || cur.url === nextUrl))
    || (hasLocal && (cur.savedTeams || []).some(t => t.teamCode !== nextTeam && t.teamCode !== cur.teamCode));
  if (bound) {
    const names = (cur.teamCode && cur.teamCode !== nextTeam ? [cur.teamCode] : (cur.savedTeams || []).map(t => t.teamCode).filter(t => t !== nextTeam));
    throw new Error('这台手机已加入团队「' + (names[0] || cur.teamCode || '') + '」，工人端一台手机只能绑定一个队，不能直接改团队码；换队请联系管理员或清除本站数据');
  }
  // 当本地已有数据且配置中列过多个队时，也禁止工人端自行切换（必须由管理员处理）
  if (hasLocal && (cur.savedTeams || []).length > 1) {
    throw new Error('这台手机已有本地数据，工人端不能自行切换团队，请联系管理员');
  }
}

function cloudCfg() {
  try { return normalizeCloudCfg(JSON.parse(localStorage.getItem(CLOUD_CFG_KEY) || '{}')); }
  catch (e) { return normalizeCloudCfg({}); }
}

function saveCloudCfg(c) {
  try { localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(normalizeCloudCfg(c))); } catch (e) {}
  updateCloudPill();
}

function cloudConfigured(c) {
  c = c || cloudCfg();
  return !!(c.url && c.teamCode);
}

function cloudDeviceId() {
  let id = '';
  try { id = localStorage.getItem(CLOUD_DEVICE_KEY) || ''; } catch (e) {}
  if (!id) {
    id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem(CLOUD_DEVICE_KEY, id); } catch (e) {}
  }
  return id;
}

function cloudTeamKey() {
  const c = cloudCfg();
  return c.url + '|' + c.teamCode;
}

/* ---------- v1.20 云端正式版本缓存（管理端审核通过的唯一正式数据） ---------- */
const CLOUD_FORMAL_KEY = 'workload-cf-formal-v1';
function cloudFormalAll() {
  try {
    const o = JSON.parse(localStorage.getItem(CLOUD_FORMAL_KEY) || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}
function cloudFormalEntry() {
  const all = cloudFormalAll();
  const e = all[cloudTeamKey()];
  return (e && typeof e === 'object') ? e : {};
}
function cloudFormalVersionFor(recordId) {
  const e = cloudFormalEntry();
  const list = Array.isArray(e.records) ? e.records : [];
  const hit = list.find(x => x && String(x.recordId || '') === String(recordId || ''));
  return hit ? (Number(hit.version) || 0) : 0;
}
function cloudAuthoritativeRecords(excludeRecordId) {
  if (!cloudConfigured()) return null;
  const e = cloudFormalEntry();
  if (!e.fetchedAt) return null;
  const list = Array.isArray(e.records) ? e.records : [];
  return list.map(x => {
    if (!x) return null;
    const raw = Object.assign({}, x.payload || {});
    raw.id = raw.id || x.recordId;
    raw.date = raw.date || x.date;
    // 云端旧日报可能没有构件工段，使用本条日报的工段和模型信息归属。
    const works = (Array.isArray(raw.works) ? raw.works : []).map(w => ({
      areaId: String((w && w.areaId) || '').trim(),
      desc: String((w && w.desc) || ''),
      codes: (w && Array.isArray(w.codes)) ? w.codes.slice() : []
    }));
    const recordAreas = window.recordPartAreas({ parts: raw.parts, works });
    raw.works = works;
    raw.parts = normalizeParts(raw.parts || [], recordAreas);
    return raw;
  }).filter(r => r && r.id && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) && String(r.id) !== String(excludeRecordId || ''));
}
function cloudSourceRecords(excludeRecordId) {
  const auth = cloudAuthoritativeRecords(excludeRecordId);
  const list = auth !== null ? auth : (db.records || []).filter(r => String(r.id) !== String(excludeRecordId || ''));
  return list.slice().sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
}
function saveCloudFormalRecords(records) {
  const all = cloudFormalAll();
  all[cloudTeamKey()] = { fetchedAt: new Date().toISOString(), records: Array.isArray(records) ? records : [] };
  try { localStorage.setItem(CLOUD_FORMAL_KEY, JSON.stringify(all)); } catch (e) {}
}
async function cloudFetchFormal() {
  if (!cloudConfigured()) return null;
  const res = await cloudApi('/api/formal');
  saveCloudFormalRecords(Array.isArray(res.records) ? res.records : []);
  return res;
}

function cloudUploadedAll() {
  try {
    const o = JSON.parse(localStorage.getItem(CLOUD_UPLOADED_KEY) || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}

function cloudUploadedMap() {
  const all = cloudUploadedAll();
  const k = cloudTeamKey();
  if (!all[k] || typeof all[k] !== 'object' || Array.isArray(all[k])) all[k] = {};
  return all[k];
}

function saveCloudUploadedMap(map) {
  const all = cloudUploadedAll();
  all[cloudTeamKey()] = map;
  try { localStorage.setItem(CLOUD_UPLOADED_KEY, JSON.stringify(all)); } catch (e) {}
}

function cloudReviewAll() {
  try {
    const o = JSON.parse(localStorage.getItem(CLOUD_REVIEW_KEY) || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}

function cloudReviewMap() {
  const all = cloudReviewAll();
  const k = cloudTeamKey();
  if (!all[k] || typeof all[k] !== 'object' || Array.isArray(all[k])) all[k] = {};
  return all[k];
}

function saveCloudReviewMap(map) {
  const all = cloudReviewAll();
  all[cloudTeamKey()] = map;
  try { localStorage.setItem(CLOUD_REVIEW_KEY, JSON.stringify(all)); } catch (e) {}
}

function cloudReviewStats() {
  const map = cloudReviewMap();
  let pending = 0, approved = 0, rejected = 0, conflicts = 0;
  const rejectedList = [];
  const conflictList = [];
  for (const rec of (db.records || [])) {
    const st = map[rec.id];
    if (!st || !st.status) continue;
    if (st.status === 'pending') {
      pending++;
      if (Array.isArray(st.conflicts) && st.conflicts.length) { conflicts++; conflictList.push({ id: rec.id, date: rec.date, conflicts: st.conflicts }); }
    } else if (st.status === 'approved') approved++;
    else if (st.status === 'rejected') {
      rejected++;
      rejectedList.push({ id: rec.id, date: rec.date, note: st.reviewNote || '' });
    }
  }
  return { pending, approved, rejected, conflicts, rejectedList, conflictList };
}

function renderCloudReviewBox() {
  const box = $('#cloudReviewBox');
  if (!box) return;
  if (!cloudConfigured()) { box.hidden = true; return; }
  box.hidden = false;
  if (IS_WORKER) {
    const st = cloudReviewStats();
    let html = '<b>云端审核</b>：待审核 ' + st.pending + ' 条 · 已通过 ' + st.approved + ' 条 · 被退回 ' + st.rejected + ' 条';
    if (st.conflicts > 0) {
      html += '<div class="cloud-review-reject">⚠ 有 ' + st.conflicts + ' 条日报与云端正式数据冲突，管理端审核时需查看 3D 后确认。</div>';
    }
    if (st.rejectedList.length) {
      html += st.rejectedList.map(r => '<div class="cloud-review-reject">✗ ' + esc(fmtDateDot(r.date)) + ' 被退回' + (r.note ? '：' + esc(r.note) : '（未填原因）') + '</div>').join('');
      html += '<div class="cloud-review-tip">修改被退回的日报内容后重新点「保存并生成日报」，会自动提交新版本重新审核。</div>';
    } else if (!st.pending && !st.approved) {
      html += '<div class="cloud-review-tip">上传日报后，这里会显示管理端的审核结果；管理端审核通过前不计入正式历史。</div>';
    } else if (st.pending > 0) {
      html += '<div class="cloud-review-tip">已上传，等待管理端审核；审核通过后才计入正式历史台账与累计。</div>';
    }
    box.innerHTML = html;
  } else {
    box.innerHTML = '<b>审核流程</b>：工人端上传的日报先进入「待审核」，不会直接计入正式历史台账与累计；点下方「审核云端日报」逐条查看 3D、通过或驳回，通过后才成为云端正式数据。';
  }
  try { renderWizardReviewBox(); } catch (e) {}
}

async function cloudRefreshStatuses() {
  if (!cloudConfigured()) return null;
  const previous = cloudReviewMap(), map = { ...previous }, details = cloudDetails();
  const uploaded = cloudUploadedMap(), confirmedAt = new Date().toISOString();
  // v1.28.5: 只向云端查询本机已上传过或已有审核状态的记录，避免每次启动把全部本地记录都 POST 一遍
  const ids = (db.records || []).map(r => r && r.id).filter(id => id && (uploaded[id] || previous[id]));
  if (!ids.length) return { items: [] };
  // Preserve the local copy's last known base before refreshing server status.
  for (const id of ids) {
    if (!uploaded[id] || details[id]) continue;
    const old = previous[id], d = {};
    if (old && !old.isAreaCorrection && Number(old.version) > 0) {
      d.sentVersion = Number(old.version);
      d.baseVersion = old.status === 'approved' ? Number(old.formalVersion || old.version) : Number(old.baseVersion) || 0;
    } else d.baseUnknown = true;
    details[id] = d;
  }
  const items = [];
  for (let i = 0; i < ids.length; i += 200) {
    const res = await cloudApi('/api/status', { method: 'POST', body: { deviceId: cloudDeviceId(), recordIds: ids.slice(i, i + 200) } });
    items.push(...(res.items || []));
  }
  for (const it of items) {
    if (!it || !it.recordId) continue;
    map[it.recordId] = {
      status: it.status || 'pending', reviewNote: it.reviewNote || '', reviewedAt: it.reviewedAt || '',
      updatedAt: Number(it.updatedAt) || 0, version: Number(it.version) || 0,
      baseVersion: Number(it.baseVersion) || 0, formalVersion: Number(it.formalVersion) || 0,
      conflicts: Array.isArray(it.conflicts) ? it.conflicts : [],
      isAreaCorrection: !!it.isAreaCorrection, isOtherDevice: !!it.isOtherDevice, confirmedAt
    };
    const d = details[it.recordId];
    if (d && d.sentVersion === Number(it.version) && it.status === 'approved' && !it.isAreaCorrection) {
      d.baseVersion = Number(it.formalVersion) || 0; d.baseUnknown = false;
    }
  }
  saveCloudDetails(details); saveCloudReviewMap(map); renderCloudReviewBox();
  return { items };
}

function cloudRecordStamp(rec) {
  const n = Number(rec && rec.updatedAt);
  return Number.isFinite(n) ? n : 0;
}

function cloudPendingRecords() {
  if (!cloudConfigured()) return [];
  const map = cloudUploadedMap();
  return db.records.filter(r => {
    if (!r || !r.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) return false;
    const up = Number(map[r.id] || 0);
    return !up || cloudRecordStamp(r) > up;
  });
}

async function cloudApi(path, opts) {
  opts = opts || {};
  const c = opts.cfg || cloudCfg();
  if (!c.url) throw new Error('请先填写云端地址');
  const headers = { 'Accept': 'application/json' };
  if (opts.headers && typeof opts.headers === 'object') Object.assign(headers, opts.headers);
  headers['X-Team-Code'] = encodeURIComponent(c.teamCode || '');
  if (opts.withAdmin) {
    if (!c.adminPassword) throw new Error('请先填写云端管理口令');
    headers['X-Admin-Password'] = encodeURIComponent(c.adminPassword);
  }
  let body;
  if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, typeof opts.timeout === 'number' ? opts.timeout : 15000) : null;
  let res;
  try {
    res = await fetch(c.url + path, { method: opts.method || 'GET', headers, body, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
  } catch (e) {
    if (timer) clearTimeout(timer);
    throw new Error('连接不上云端，请检查网络和云端地址');
  }
  if (timer) clearTimeout(timer);
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
  if (!res.ok || (data && data.ok === false)) {
    const msg = (data && (data.error || data.message)) || ('云端返回错误（' + res.status + '）');
    const err = new Error(msg);
    err.status = res.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

function cloudSetStatus(msg, kind) {
  const el = $('#cloudStatus');
  if (!el) return;
  el.textContent = msg || '';
  el.style.color = kind === 'err' ? '#b3261e' : (kind === 'ok' ? 'var(--brand)' : '');
}

function fmtCloudTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const p = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function updateCloudPill() {
  renderCloudSyncDetails();
  const el = $('#cloudPill');
  if (!el) return;
  const c = cloudCfg();
  el.classList.remove('pending', 'synced', 'busy');
  if (!cloudConfigured(c)) { el.textContent = '云同步'; el.title = '云端同步未设置，点这里设置'; return; }
  if (cloudSyncing) { el.textContent = '云·同步中'; el.classList.add('busy'); el.title = '正在同步'; return; }
  if (cloudLastError) { el.textContent = '云·失败'; el.title = cloudLastError; return; }
  if (IS_WORKER) {
    const pending = cloudPendingRecords().length;
    if (pending > 0) {
      el.textContent = '云·待传' + pending;
      el.classList.add('pending');
      el.title = '点击打开云端同步';
      return;
    }
    const rs = cloudReviewStats();
    if (rs.conflicts > 0) {
      el.textContent = '云·冲突' + rs.conflicts;
      el.classList.add('pending');
      el.title = '有日报与正式数据冲突，等待管理端审核确认';
      return;
    }
    if (rs.rejected > 0) {
      el.textContent = '云·退回' + rs.rejected;
      el.classList.add('pending');
      el.title = '有日报被管理端退回，点开查看原因';
      return;
    }
    if (rs.pending > 0) {
      el.textContent = '云·待审' + rs.pending;
      el.classList.add('busy');
      el.title = '已上传，等待管理端审核';
      return;
    }
  }
  if (!navigator.onLine) {
    el.textContent = '云·离线';
    el.classList.add('pending');
  } else {
    el.textContent = '云·已同步';
    el.classList.add('synced');
  }
  el.title = '点击打开云端同步';
}

function cloudBuildConfigPayload() {
  const st = db.settings;
  return {
    schema: 1,
    appVersion: APP_VERSION,
    team: st.team,
    projectKey: currentProjectKey(),
    projectKeys: teamProjectKeys(db.settings),
    template: st.template,
    units: st.units,
    machineCatalog: st.machineCatalog,
    taskCatalog: st.taskCatalog,
    workerNames: st.workerNames,
    taskPresets: st.taskPresets,
    presetRev: st.presetRev,
    areas: (db.areas || []).map(a => JSON.parse(JSON.stringify(a)))
  };
}

function cloudApplyConfig(config, updatedAt, opts) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
  const opts2 = opts || {};
  // v1.22.0: 项目模板不再覆盖队技术员维护的本队名单与机具（它们走 /api/team/config）
  const keys = ['team', 'projectKey', 'template', 'units', 'taskCatalog', 'taskPresets', 'presetRev'];
  if (!opts2.projectOnly) keys.push('machineCatalog', 'workerNames');
  const patch = {};
  for (const k of keys) if (config[k] !== undefined) patch[k] = config[k];
  const cfgProjects = Array.isArray(config.projectKeys) ? config.projectKeys : (Array.isArray(config.teamProjects) ? config.teamProjects : null);
  if (cfgProjects) patch.teamProjects = cfgProjects;
  else if (config.projectKey) patch.teamProjects = [config.projectKey];
  const merged = Object.assign({}, db.settings, patch, {
    theme: db.settings.theme, largeFont: db.settings.largeFont, currentArea: db.settings.currentArea
  });
  const oldProject = currentProjectKey();
  db.settings = normalizeSettings(merged);
  const newProject = currentProjectKey();
  if (newProject !== oldProject) {
    db.settings.currentArea = projectDefaultAreaFor(newProject);
    db.settings.taskPresets = Object.assign({}, db.settings.taskPresets, { area: projectAreaPresetsFor(newProject) });
    try { resetModelViewer(); } catch (e) {}
  }
  if (config.areas !== undefined) {
    const list = Array.isArray(config.areas) ? config.areas : [];
    db.areas = list.filter(a => a && typeof a === 'object' && a.id).map(a => JSON.parse(JSON.stringify(a)));
  }
  saveDb();
  if (state.form && !state.dirty) state.form.team = db.settings.team;
  syncSettingsUI();
  applyDisplayPrefs();
  updateHeaderTitle();
  try { if (typeof renderLaborWorkers === 'function') renderLaborWorkers(); } catch (e) {}
  const c = cloudCfg();
  c.cfgUpdatedAt = String(updatedAt || '');
  saveCloudCfg(c);
  return true;
}

function cloudApplyTeamConfig(teamCfg) {
  if (!teamCfg || typeof teamCfg !== 'object' || Array.isArray(teamCfg)) return false;
  let changed = false;
  if (Array.isArray(teamCfg.workerNames)) { db.settings.workerNames = normalizeWorkers(teamCfg.workerNames); changed = true; }
  if (Array.isArray(teamCfg.machineCatalog) && teamCfg.machineCatalog.length) { db.settings.machineCatalog = normalizeMachineCatalog(teamCfg.machineCatalog); changed = true; }
  if (!changed) return false;
  saveDb();
  syncSettingsUI();
  try { if (state.form) { renderLaborWorkers(); renderMachineList(); } } catch (e) {}
  return true;
}

async function cloudSyncTeamConfig(pushLocal) {
  if (!cloudConfigured()) return { ok: false };
  const c = cloudCfg();
  if (!c.teamCode) return { ok: false };
  const localCfg = {
    workerNames: normalizeWorkers(db.settings.workerNames),
    machineCatalog: normalizeMachineCatalog(db.settings.machineCatalog)
  };
  if (pushLocal) {
    await cloudApi('/api/team/config', { method: 'PUT', body: { config: localCfg } });
    return { ok: true, pushed: true };
  }
  const res = await cloudApi('/api/team/config');
  if (res && res.config && typeof res.config === 'object') {
    cloudApplyTeamConfig(res.config);
    return { ok: true, pulled: true };
  }
  // 云端还没有本队配置：由本机作为首次配置上传（队技术员之后可再改）
  await cloudApi('/api/team/config', { method: 'PUT', body: { config: localCfg } });
  return { ok: true, pushed: true };
}

async function cloudPullConfigWorker() {
  // v1.22.0: /api/team/check 返回「项目模板 + 队级配置」合并结果，并带版本时间
  const c = cloudCfg();
  if (!c.teamCode) return false;
  const res = await cloudApi('/api/team/check', { method: 'POST', body: { teamCode: c.teamCode } });
  let changed = false;
  if (res.config && res.configUpdatedAt && res.configUpdatedAt !== c.cfgUpdatedAt) {
    cloudApplyConfig(res.config, res.configUpdatedAt, { projectOnly: true });
    changed = true;
  } else if (res.config && !c.cfgUpdatedAt) {
    cloudApplyConfig(res.config, res.configUpdatedAt || '', { projectOnly: true });
    changed = true;
  }
  try {
    if (res.teamConfig && typeof res.teamConfig === 'object' && Object.keys(res.teamConfig).length) {
      if (cloudApplyTeamConfig(res.teamConfig)) changed = true;
    } else if (!res.teamConfigUpdatedAt) {
      await cloudSyncTeamConfig(false);
    }
  } catch (e) {}
  return changed;
}

function cloudDetails() {
  try {
    const all = JSON.parse(localStorage.getItem(CLOUD_DETAIL_KEY) || '{}');
    return all[cloudTeamKey()] || {};
  } catch { return {}; }
}
function saveCloudDetails(details) {
  try {
    const all = JSON.parse(localStorage.getItem(CLOUD_DETAIL_KEY) || '{}');
    all[cloudTeamKey()] = details;
    localStorage.setItem(CLOUD_DETAIL_KEY, JSON.stringify(all));
  } catch {}
}
function cloudRecordState(rec, snapshot) {
  const stamp = cloudRecordStamp(rec);
  if (!cloudConfigured()) return { hasDraft: false, online: navigator.onLine };
  const uploaded = Number((snapshot ? snapshot.uploaded : cloudUploadedMap())[rec.id]) || 0;
  const review = (snapshot ? snapshot.review : cloudReviewMap())[rec.id] || {};
  const detail = (snapshot ? snapshot.details : cloudDetails())[rec.id] || {};
  const cachedVersion = snapshot ? Number(snapshot.formal.get(rec.id)) || 0 : cloudFormalVersionFor(rec.id) || 0;
  const formalVersion = Math.max(Number(review.formalVersion) || 0, cachedVersion);
  const base = detail.baseVersion != null ? Number(detail.baseVersion) :
    (review.isAreaCorrection ? Number(review.baseVersion) || 0 :
      review.status === 'approved' ? formalVersion : Number(review.baseVersion) || formalVersion);
  const pending = !uploaded || stamp > uploaded;
  const remotePending = review.status === 'pending' &&
    (review.isOtherDevice || (review.isAreaCorrection && detail.sentVersion !== review.version));
  const cloudChanged = remotePending || (!!review.isAreaCorrection && detail.ackCorrectionVersion !== review.version) ||
    (!!detail.sentVersion && formalVersion > detail.sentVersion) ||
    (!!review.isOtherDevice && Number(review.version) > (Number(detail.sentVersion) || 0));
  const needsReconcile = pending && (detail.baseUnknown || remotePending || formalVersion > base ||
    (!!review.isAreaCorrection && detail.ackCorrectionVersion !== review.version));
  const error = detail.attemptedStamp === stamp ? detail.error || '' : '';
  return { hasDraft: false, pending, uploading: cloudUploadingIds.has(rec.id), error,
    review: review.status || '', localStamp: stamp, uploadedStamp: uploaded, online: navigator.onLine,
    confirmedAt: review.confirmedAt || detail.confirmedAt || '', cloudChanged, needsReconcile, remotePending, base, formalVersion };
}
function renderCloudSyncDetails() {
  const el = document.querySelector('#cloudSyncDetails');
  if (!el) return;
  const wrap = document.querySelector('#cloudSyncDetailWrap');
  if (wrap) wrap.hidden = !IS_WORKER;
  if (!IS_WORKER || (wrap && !wrap.open)) return;
  const formal = cloudFormalEntry().records || [];
  const snapshot = { uploaded: cloudUploadedMap(), review: cloudReviewMap(), details: cloudDetails(),
    formal: new Map(formal.map(r => [r.recordId, r.version])) };
  WorkerReportUI.renderSync(el, {
    configured: cloudConfigured(), records: db.records || [], drafts: db.drafts || {},
    formal, stateFor: r => cloudRecordState(r, snapshot)
  }, {
    retry: id => cloudAutoSync({ manual: true, onlyId: id }).then(r => {
      if (!r.ok) toast(r.error || '同步失败');
    }),
    reconcile: id => cloudReconcileRecord(id).catch(err => toast(err.message))
  });
}
async function cloudReconcileRecord(id) {
  if (!navigator.onLine) throw new Error('请联网后核对');
  await cloudRefreshStatuses();
  await cloudFetchFormal();
  const rec = (db.records || []).find(r => r.id === id);
  const formal = (cloudFormalEntry().records || []).find(r => r.recordId === id);
  const review = cloudReviewMap()[id] || {};
  if (!rec || !formal) throw new Error('未找到对应正式版，请刷新');
  if ((review.isAreaCorrection || review.isOtherDevice) && review.status === 'pending') throw new Error('云端已有待审修改，请先处理');
  if (!cloudRecordState(rec).pending) throw new Error('本机没有待提交的修改');
  if (!window.confirm('请先查看本机与云端差异。确认以当前本机内容为基础，重新提交审核吗？')) return;
  const details = cloudDetails(), d = details[id] || {};
  d.baseVersion = Number(formal.version) || 0; d.baseUnknown = false;
  d.ackCorrectionVersion = review.version;
  d.error = ''; d.attemptedStamp = cloudRecordStamp(rec);
  details[id] = d; saveCloudDetails(details);
  const result = await cloudAutoSync({ manual: true, onlyId: id });
  if (!result.ok) throw new Error(result.error || '重新提交失败');
}
async function cloudUploadPending(manual, onlyId) {
  if (!cloudConfigured()) {
    if (manual) throw new Error('请先填写云端地址和团队码');
    return { uploaded: 0, total: 0 };
  }
  const pending = cloudPendingRecords().filter(r => !onlyId || r.id === onlyId);
  const map = cloudUploadedMap(), rmap = cloudReviewMap(), details = cloudDetails();
  let uploaded = 0, blocked = 0;
  const eligible = [];
  for (const r of pending) {
    const st = cloudRecordState(r), d = details[r.id] || {};
    if (st.needsReconcile) {
      d.error = st.remotePending ? '云端已有待审修改，请先处理' : '正式版已变化，请查看差异后重新提交';
      d.attemptedStamp = cloudRecordStamp(r);
      details[r.id] = d; blocked++; continue;
    }
    eligible.push({ record: r, base: st.base });
  }
  saveCloudDetails(details);
  for (let i = 0; i < eligible.length; i += 20) {
    const chunk = eligible.slice(i, i + 20);
    const records = chunk.map(({ record: r, base }) => ({
      id: r.id, date: r.date, updatedAt: cloudRecordStamp(r), baseVersion: base, payload: r
    }));
    chunk.forEach(({ record }) => cloudUploadingIds.add(record.id));
    renderCloudSyncDetails();
    try {
      const sub = await cloudApi('/api/submit', { method: 'POST', body: { deviceId: cloudDeviceId(), records } });
      for (const { record: r, base } of chunk) {
        const res = (sub.results || []).find(x => x && String(x.recordId) === String(r.id));
        const d = details[r.id] || {};
        d.attemptedStamp = cloudRecordStamp(r);
        if (!res || res.blocked) {
          d.error = res && res.reason || '云端未确认保存，请重试'; blocked++;
          details[r.id] = d; continue;
        }
        map[r.id] = cloudRecordStamp(r);
        d.baseVersion = base; d.baseUnknown = false; d.sentVersion = Number(res.version) || 0;
        d.error = ''; d.confirmedAt = new Date().toISOString(); details[r.id] = d;
        rmap[r.id] = { ...(rmap[r.id] || {}), status: res.status || 'pending', version: d.sentVersion,
          baseVersion: Number(res.baseVersion) || 0, formalVersion: Number(res.formalVersion) || 0,
          conflicts: Array.isArray(res.conflicts) ? res.conflicts : [], isAreaCorrection: false, isOtherDevice: false, confirmedAt: d.confirmedAt };
        uploaded++;
      }
    } catch (err) {
      for (const { record: r } of chunk) {
        details[r.id] = { ...(details[r.id] || {}), attemptedStamp: cloudRecordStamp(r), error: err.message || '上传失败' };
      }
      throw err;
    } finally {
      chunk.forEach(({ record }) => cloudUploadingIds.delete(record.id));
      saveCloudUploadedMap(map); saveCloudReviewMap(rmap); saveCloudDetails(details);
      renderCloudSyncDetails();
    }
  }
  if (uploaded) {
    const c = cloudCfg(); c.lastSyncAt = new Date().toISOString(); saveCloudCfg(c);
  }
  return { uploaded, total: pending.length, blocked };
}

let cloudLastFullSyncAt = 0;
async function cloudAutoSync(opts) {
  opts = opts || {};
  if (!cloudConfigured()) { updateCloudPill(); return { ok: false, error: '未配置云端同步' }; }
  // v1.19.0: admin端只做显式「上传本机日报」；自动同步不把已审核/已拉取的记录再传回云端
  if (!IS_WORKER && !opts.manual) { updateCloudPill(); return { ok: true, uploaded: 0, total: 0, manualSkipped: true }; }
  if (cloudSyncing) { cloudResyncQueued = true; return { ok: false, queued: true }; }
  if (!navigator.onLine) { updateCloudPill(); return { ok: false, error: '当前离线，日报已存本机，联网后会自动上传' }; }
  // v1.28.5: 非手动自动同步做节流，避免回前台/联网/保存草稿反复全量拉取
  if (!opts.manual && !opts.uploadOnly) {
    const now = Date.now();
    if (cloudLastFullSyncAt && now - cloudLastFullSyncAt < 15000) {
      updateCloudPill();
      return { ok: true, skipped: true, uploaded: 0, total: 0 };
    }
    cloudLastFullSyncAt = now;
  }
  cloudSyncing = true;
  cloudLastError = '';
  updateCloudPill();
  let uploaded = 0, total = 0, changedConfig = false, cfgError = '';
  try {
    if (IS_WORKER && !opts.uploadOnly) {
      try { changedConfig = await cloudPullConfigWorker(); }
      catch (e) { cfgError = e.message || '云端配置拉取失败'; }
      // 状态与正式版清单并行拉取，只拉一次
      await Promise.allSettled([cloudRefreshStatuses(), cloudFetchFormal()]);
    }
    const r = await cloudUploadPending(false, opts.onlyId);
    uploaded = r.uploaded; total = r.total;
    if (r.blocked) cloudLastError = '有 ' + r.blocked + ' 份日报需要核对后重新提交';
    if (IS_WORKER) {
      // 刚提交的是待审核数据，不会改变正式版，因此上传后不再重复拉 /api/formal
      if (uploaded > 0) { try { await cloudRefreshStatuses(); } catch (e) {} }
      if (state.form && (uploaded > 0 || changedConfig)) { try { refreshTodayUI(); } catch (e) {} }
    } else if (!opts.uploadOnly) {
      try { await cloudFetchFormal(); } catch (e) {}
    }
    const c = cloudCfg();
    c.lastSyncAt = new Date().toISOString();
    saveCloudCfg(c);
    if (changedConfig && !opts.silent) toast('云端配置已自动更新');
  } catch (e) {
    cloudLastError = e.message || '同步失败';
  } finally {
    cloudSyncing = false;
    updateCloudPill();
  }
  if (cloudResyncQueued) {
    cloudResyncQueued = false;
    setTimeout(() => { cloudAutoSync({ silent: true, uploadOnly: !!opts.uploadOnly }); }, 300);
  }
  return { ok: !cloudLastError, uploaded, total, changedConfig, cfgError, error: cloudLastError };
}

function cloudAfterLocalSave() {
  try {
    updateCloudPill();
    if (IS_WORKER && cloudConfigured() && navigator.onLine) cloudAutoSync({ silent: true, uploadOnly: true });
  } catch (e) {}
}

async function cloudSaveWorkerFromForm() {
  const url = cloudNormalizeUrl((($('#cloudUrl') || {}).value) || '');
  const team = String((($('#cloudTeam') || {}).value) || '').trim();
  if (!url) throw new Error('请填写云端地址');
  if (!team) throw new Error('请填写团队码');
  const old = cloudCfg();
  cloudWorkerTeamGuard(url, team);
  const same = old.url === url && old.teamCode === team;
  const next = normalizeCloudCfg({
    url, teamCode: team, adminPassword: old.adminPassword,
    initKey: old.initKey, savedTeams: same ? old.savedTeams : (old.savedTeams || []),
    cfgUpdatedAt: same ? old.cfgUpdatedAt : '', lastSyncAt: same ? old.lastSyncAt : ''
  });
  const chk = await cloudApi('/api/team/check', { method: 'POST', body: { teamCode: team }, cfg: next });
  saveCloudCfg(next);
  cloudRememberTeam(url, team, chk.teamName || team);
  if (chk.config) cloudApplyConfig(chk.config, chk.configUpdatedAt || '', { projectOnly: true });
  try {
    if (chk.teamConfig && typeof chk.teamConfig === 'object' && Object.keys(chk.teamConfig).length) {
      cloudApplyTeamConfig(chk.teamConfig);
    } else {
      await cloudSyncTeamConfig(false);
    }
  } catch (e) {}
  return chk;
}

async function cloudSaveAdminFromForm() {
  const url = cloudNormalizeUrl((($('#cloudUrl') || {}).value) || '');
  const team = String((($('#cloudTeam') || {}).value) || '').trim();
  const pass = String((($('#cloudAdminPass') || {}).value) || '');
  if (!url) throw new Error('请填写云端地址');
  if (!team) throw new Error('请填写团队码');
  if (!pass) throw new Error('请填写云端管理口令');
  const old = cloudCfg();
  const same = old.url === url && old.teamCode === team;
  const initKeyEl = $('#cloudInitKey');
  const next = normalizeCloudCfg({
    url, teamCode: team, adminPassword: pass,
    initKey: initKeyEl ? String(initKeyEl.value || '').trim() : old.initKey,
    savedTeams: old.savedTeams,
    cfgUpdatedAt: same ? old.cfgUpdatedAt : '', lastSyncAt: same ? old.lastSyncAt : ''
  });
  const chk = await cloudApi('/api/admin/login', { method: 'POST', withAdmin: true, cfg: next });
  saveCloudCfg(next);
  cloudRememberTeam(url, team, chk.teamName || team);
  return chk;
}

async function cloudPullConfigNow(useAdmin) {
  const res = await cloudApi('/api/config', { withAdmin: !!useAdmin });
  if (!res.config) return false;
  cloudApplyConfig(res.config, res.updatedAt || '');
  return true;
}

function cloudMergeRecords(records) {
  let added = 0, updated = 0, skipped = 0;
  const merged = [];
  const list = Array.isArray(records) ? records : [];
  for (const item of list) {
    const payload = item && item.payload;
    if (!payload || typeof payload !== 'object') { skipped++; continue; }
    // v1.19.0: tolerate payloads whose id/date live on the envelope (recordId/date)
    const rid = String(payload.id || (item && item.recordId) || '');
    const rdate = String(payload.date || (item && item.date) || '');
    if (!rid || !/^\d{4}-\d{2}-\d{2}$/.test(rdate)) { skipped++; continue; }
    const remote = (payload.id === rid && payload.date === rdate) ? payload : Object.assign({}, payload, { id: rid, date: rdate });
    const idx = db.records.findIndex(r => r.id === remote.id);
    if (idx < 0) { db.records.push(remote); added++; merged.push(remote); continue; }
    const lu = cloudRecordStamp(db.records[idx]);
    const ru = cloudRecordStamp(remote);
    if (ru > lu) { db.records[idx] = remote; updated++; merged.push(remote); } else skipped++;
  }
  if (added || updated) {
    // v1.19.0: records merged from cloud are already in cloud; never re-upload them as pending
    try {
      const up = cloudUploadedMap();
      let dirty = false;
      for (const r of merged) { if (r && r.id) { up[r.id] = cloudRecordStamp(r); dirty = true; } }
      if (dirty) saveCloudUploadedMap(up);
    } catch (e) {}
    saveDb();
    try {
      if (state.view === 'more' && state.moreTab === 'progress' && typeof renderProgress === 'function') renderProgress();
    } catch (e) {}
  }
  return { added, updated, skipped };
}

function cloudWorkerJoinLink() {
  const c = cloudCfg();
  const base = location.href.split('?')[0].split('#')[0].replace(/[^/]*$/, 'index.html');
  const u = new URL(base);
  u.searchParams.set('cloud', c.url);
  u.searchParams.set('team', c.teamCode);
  return u.href;
}

function renderCloudTeamHistory() {
  const box = $('#cloudTeamHistory');
  if (!box) return;
  const c = cloudCfg();
  const list = IS_WORKER ? [] : (c.savedTeams || []);
  if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const title = document.createElement('div');
  title.className = 'hint';
  title.textContent = '已保存的团队（点一下填入，再点「保存并连接」）：';
  box.innerHTML = '';
  box.appendChild(title);
  const wrap = document.createElement('div');
  wrap.className = 'cloud-team-list';
  for (const t of list) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cloud-team-chip' + (t.url === c.url && t.teamCode === c.teamCode ? ' active' : '');
    b.textContent = (t.teamName || t.teamCode) + ' · ' + t.teamCode;
    b.setAttribute('data-team-url', t.url);
    b.setAttribute('data-team-code', t.teamCode);
    wrap.appendChild(b);
  }
  box.appendChild(wrap);
}

function openCloudSheet() {
  const c = cloudCfg();
  const u = $('#cloudUrl'); if (u) u.value = c.url;
  const t = $('#cloudTeam'); if (t) t.value = c.teamCode;
  const p = $('#cloudAdminPass'); if (p) p.value = c.adminPassword || '';
  const ik = $('#cloudInitKey'); if (ik) ik.value = c.initKey || '';
  const ikField = $('#cloudInitKeyField'); if (ikField) ikField.hidden = IS_WORKER;
  const passField = $('#cloudPassField'); if (passField) passField.hidden = IS_WORKER;
  const adminBox = $('#cloudAdminOps'); if (adminBox) adminBox.hidden = IS_WORKER;
  renderCloudTeamHistory();
  const title = $('#cloudSheetTitle'); if (title) title.textContent = IS_WORKER ? '云端同步（工人端）' : '云端同步（管理端）';
  const hint = $('#cloudSheetHint');
  if (hint) hint.textContent = IS_WORKER
    ? '向管理员要「云端地址」和「团队码」，点保存并加入。每天保存日报会自动上传；上传后需管理端审核通过才计入正式历史，离线时先存本机，联网后自动补传。'
    : '首次使用先「创建云端队伍」；之后可下发当前配置到云端（工人手机联网后自动更新）；工人上传的日报需先点「审核云端日报」通过或驳回，通过后才合并进本机历史（也可拉取已审核日报）。云端只存日报和配置，不存 3D 模型。';
  const saveBtn = $('#cloudSaveBtn'); if (saveBtn) saveBtn.textContent = IS_WORKER ? '保存并加入' : '保存并连接';
  const syncBtn = $('#cloudSyncBtn'); if (syncBtn) syncBtn.textContent = IS_WORKER ? '立即同步' : '上传本机日报';
  if (!cloudConfigured(c)) cloudSetStatus('尚未配置云端同步', '');
  else if (c.lastSyncAt) cloudSetStatus('上次同步：' + fmtCloudTime(c.lastSyncAt), '');
  else cloudSetStatus('已填写，尚未同步', '');
  renderCloudReviewBox();
  updateCloudPill();
  openSheet('cloudSheet');
  if (IS_WORKER && cloudConfigured(c) && navigator.onLine) {
    cloudRefreshStatuses().then(() => { renderCloudReviewBox(); updateCloudPill(); }).catch(() => {});
  }
}

function cloudInitFromUrl() {
  if (!IS_WORKER) return false;
  let sp;
  try { sp = new URLSearchParams(location.search || ''); } catch (e) { return false; }
  const cloud = sp.get('cloud') || '';
  const team = sp.get('team') || '';
  if (!cloud && !team) return false;
  const old = cloudCfg();
  const next = normalizeCloudCfg({
    url: cloud || old.url,
    teamCode: team || old.teamCode,
    adminPassword: old.adminPassword,
    initKey: old.initKey,
    savedTeams: old.savedTeams,
    cfgUpdatedAt: old.cfgUpdatedAt,
    lastSyncAt: old.lastSyncAt
  });
  saveCloudCfg(next);
  try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
  openCloudSheet();
  cloudSetStatus('管理员邀请你加入「' + (team || next.teamCode || '') + '」，点「保存并加入」完成。', '');
  return true;
}

function initCloudUi() {
  updateCloudPill();
  const invited = cloudInitFromUrl();
  if (!invited && cloudConfigured() && navigator.onLine) {
    // v1.28.5: 等首屏渲染完、浏览器空闲时再后台同步，不拖慢打开速度
    const kick = () => {
      updateCloudPill();
      if (IS_WORKER) cloudAutoSync({ silent: true });
      else cloudFetchFormal().catch(() => {});
    };
    setTimeout(() => {
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(kick, { timeout: 2500 });
      } else kick();
    }, 1200);
  }
}

async function cloudRunButton(btn, fn) {
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) {
    const msg = (e && e.message) ? e.message : '操作失败';
    cloudSetStatus(msg, 'err');
    toast(msg);
  }
  finally { if (btn) btn.disabled = false; updateCloudPill(); }
}

let pendingReviewItems = [];
let reviewAllItems = [];
let reviewCounts = { pending: 0, approved: 0, rejected: 0, conflicts: 0 };
let reviewFilter = 'pending';
const reviewViewedIds = new Set();

function reviewConflictText(c) {
  if (!c) return '';
  if (c.type === 'stale') return '工人基于旧版本（V' + (c.baseVersion || 0) + '）提交，当前正式版已是 V' + (c.formalVersion || 0) + '；请驳回，让工人刷新后再交。';
  if (c.type === 'duplicate') return '构件 ' + (c.mark || c.key || '') + (c.spec ? '（' + c.spec + '）' : '') + ' 已在 ' + fmtDateDot(c.date || '') + ' 通过的日报中，可能重复';
  return String(c.type || '冲突');
}

async function cloudFetchPendingReviews() {
  const res = await cloudApi('/api/records', { withAdmin: true });
  reviewAllItems = Array.isArray(res.records) ? res.records : [];
  const base = res.counts || {};
  reviewCounts = {
    pending: Number(base.pending) || 0,
    approved: Number(base.approved) || 0,
    rejected: Number(base.rejected) || 0
  };
  reviewCounts.conflicts = reviewAllItems.filter(r => r && r.status === 'pending' && Array.isArray(r.conflicts) && r.conflicts.length > 0).length;
  pendingReviewItems = reviewAllItems.filter(r => r && r.status === 'pending');
  return res;
}

function reviewFilteredItems() {
  if (reviewFilter === 'conflicts') return reviewAllItems.filter(r => r && r.status === 'pending' && Array.isArray(r.conflicts) && r.conflicts.length > 0);
  if (reviewFilter === 'approved') return reviewAllItems.filter(r => r && r.status === 'approved');
  if (reviewFilter === 'rejected') return reviewAllItems.filter(r => r && r.status === 'rejected');
  return reviewAllItems.filter(r => r && r.status === 'pending');
}

function renderReviewSheet() {
  const list = $('#reviewList');
  if (!list) return;
  const stEl = $('#reviewStatus');
  if (stEl) stEl.textContent = '待审核 ' + (reviewCounts.pending || 0) + ' 条（其中有冲突 ' + (reviewCounts.conflicts || 0) + ' 条）· 已通过 ' + (reviewCounts.approved || 0) + ' 条 · 已驳回 ' + (reviewCounts.rejected || 0) + ' 条';
  $$('#reviewFilter [data-review-filter]').forEach(b => b.classList.toggle('active', b.dataset.reviewFilter === reviewFilter));
  const items = reviewFilteredItems();
  if (!items.length) {
    const tips = {
      pending: '没有待审核的日报。<br>工人端上传后会出现在这里。',
      conflicts: '没有带冲突的待审核日报。',
      approved: '还没有已通过的日报。',
      rejected: '没有被驳回的日报。'
    };
    list.innerHTML = '<div class="review-empty">' + (tips[reviewFilter] || tips.pending) + '</div>';
    return;
  }
  list.innerHTML = items.map(item => {
    const rec = item.payload || {};
    let brief = '';
    try { brief = recordBrief(rec); } catch (e) { brief = ''; }
    let full = '';
    try { full = buildReportText(rec); } catch (e) { full = ''; }
    const date = fmtDateDot(rec.date || item.date || '');
    const up = item.uploadedAt ? fmtCloudTime(item.uploadedAt) : '';
    const conflicts = Array.isArray(item.conflicts) ? item.conflicts : [];
    const hasStale = conflicts.some(c => c && c.type === 'stale');
    const statusTag = item.status === 'approved' ? '<span class="rev-tag ok">已通过</span>' : item.status === 'rejected' ? '<span class="rev-tag rej">已驳回</span>' : '<span class="rev-tag wait">待审核</span>';
    const viewed = reviewViewedIds.has(String(item.recordId)) ? ' · 已在 3D 查看' : '';
    const ver = Number(item.version) || 1;
    const baseVer = Number(item.baseVersion) || 0;
    const verText = '第 ' + ver + ' 版' + (baseVer ? '（基于正式版 V' + baseVer + '）' : '');
    const conflictHtml = conflicts.length
      ? '<div class="review-conflicts"><b>冲突 ' + conflicts.length + ' 处</b>' + conflicts.map(c => '<div class="rc-line">⚠ ' + esc(reviewConflictText(c)) + '</div>').join('') + '</div>'
      : '';
    const rejectNote = (item.status === 'rejected' && item.reviewNote) ? '<div class="review-note">驳回原因：' + esc(item.reviewNote) + '</div>' : '';
    const actions = item.status === 'pending'
      ? '<div class="review-actions">' +
        '<button type="button" class="btn primary" data-review-3d="' + esc(item.recordId) + '">在 3D 中查看</button>' +
        (hasStale
          ? '<button type="button" class="btn danger ghost" data-review-action="reject" data-record-id="' + esc(item.recordId) + '">驳回</button>'
          : '<button type="button" class="btn" data-review-action="approve" data-record-id="' + esc(item.recordId) + '" data-allow-conflicts="' + (conflicts.length ? '1' : '') + '">' + (conflicts.length ? '仍然通过' : '通过') + '</button>' +
            '<button type="button" class="btn danger ghost" data-review-action="reject" data-record-id="' + esc(item.recordId) + '">驳回</button>') +
        '</div>'
      : '<div class="review-actions"><button type="button" class="btn" data-review-3d="' + esc(item.recordId) + '">在 3D 中查看</button></div>';
    return '<div class="review-card' + (conflicts.length ? ' has-conflict' : '') + '" data-record-id="' + esc(item.recordId) + '">' +
      '<div class="review-card-head"><span class="review-card-title">' + esc(date) + ' · ' + esc(rec.team || '') + ' · ' + esc(verText) + ' ' + statusTag + '</span><span class="hint">' + (up ? '上传 ' + esc(up) : '') + '</span></div>' +
      '<div class="review-card-brief">' + esc((brief || '（无摘要）') + viewed) + '</div>' +
      conflictHtml + rejectNote +
      (item.status === 'pending' ? '<details class="simple-more" data-legacy-diff="' + esc(item.recordId) + '"><summary>对比正式版与本次提交</summary><div class="report-diff-body"></div></details>' : '') +
      '<details class="simple-more"><summary>查看日报全文</summary><pre>' + esc(full || brief || '（无内容）') + '</pre></details>' +
      actions + '</div>';
  }).join('');
  list.querySelectorAll('[data-legacy-diff]').forEach(el => {
    const item = items.find(x => String(x.recordId) === el.dataset.legacyDiff);
    if (item) ReportView.bindDiff(el, item.formalPayload, item.payload);
  });
}

async function cloudOpenReviewSheet() {
  if (!cloudConfigured()) throw new Error('请先填写云端地址和团队码');
  if (!cloudCfg().adminPassword) throw new Error('请先填写云端管理口令');
  reviewFilter = 'pending';
  await cloudFetchPendingReviews();
  renderReviewSheet();
  closeSheet('cloudSheet');
  openSheet('reviewSheet');
}

async function cloudReviewAction(recordId, decision, allowConflicts) {
  const item = reviewAllItems.find(x => String(x.recordId) === String(recordId));
  let note = '';
  if (decision === 'reject') {
    const v = (typeof window.prompt === 'function') ? window.prompt('驳回原因（工人端会看到，可留空）', '') : '';
    if (v === null) return;
    note = String(v);
  }
  if (decision === 'approve' && item) {
    const conflicts = Array.isArray(item.conflicts) ? item.conflicts : [];
    if (conflicts.some(c => c && c.type === 'stale')) throw new Error('该日报基于旧版本提交，请驳回并让工人刷新后重新提交');
    if (conflicts.length && !allowConflicts) {
      const ok = (typeof window.confirm === 'function') ? window.confirm('这条日报有 ' + conflicts.length + ' 处冲突：\n' + conflicts.map(reviewConflictText).join('\n') + '\n\n核对 3D 后确认仍然通过吗？') : true;
      if (!ok) return;
      allowConflicts = true;
    }
  }
  const body = { recordId, decision, note };
  if (decision === 'approve') { body.allowConflicts = allowConflicts === true; if (item) body.version = item.version; }
  const res = await cloudApi('/api/review', { method: 'POST', withAdmin: true, body });
  if (decision === 'approve' && item && item.payload) {
    const m = cloudMergeRecords([{ payload: item.payload, recordId: item.recordId, date: item.date, updatedAt: item.updatedAt }]);
    const msg = '已通过 ' + fmtDateDot(item.date || '') + ' 并合并到本机历史（新增 ' + m.added + '、更新 ' + m.updated + '）';
    cloudSetStatus(msg, 'ok');
    toast('已通过：' + fmtDateDot(item.date || ''));
  } else {
    const msg = '已驳回 ' + fmtDateDot((item && item.date) || '') + (note ? '：' + note : '');
    cloudSetStatus(msg, 'ok');
    toast('已驳回：' + fmtDateDot((item && item.date) || ''));
  }
  try { await cloudFetchFormal(); } catch (e) {}
  await cloudFetchPendingReviews();
  renderReviewSheet();
  try { if (state.form) refreshTodayUI(); } catch (e) {}
  try { renderCloudReviewBox(); } catch (e) {}
  return res;
}

function reviewPayloadPartsSet(payload) {
  const out = new Set();
  if (!payload) return out;
  for (const p of (Array.isArray(payload.parts) ? payload.parts : [])) {
    if (p && p.id !== undefined && p.id !== null && String(p.id)) out.add(String(p.id));
  }
  return out;
}
function reviewConflictIds(conflicts) {
  const out = new Set();
  for (const c of (Array.isArray(conflicts) ? conflicts : [])) {
    if (c && c.type === 'duplicate' && c.kind === 'part' && c.key) out.add(String(c.key));
    else if (c && c.key && c.kind === 'part') out.add(String(c.key));
  }
  return out;
}
function reviewAreaForPayload(payload) {
  const works = (payload && Array.isArray(payload.works)) ? payload.works : [];
  for (const w of works) { if (w && w.areaId && areaById(w.areaId)) return String(w.areaId); }
  return String(modelAreaId() || (db.areas[0] && db.areas[0].id) || DEFAULT_MODEL_AREA);
}

async function cloudOpenReview3D(recordId) {
  const item = reviewAllItems.find(x => String(x.recordId) === String(recordId));
  if (!item) throw new Error('没有找到这条日报，请刷新审核列表');
  const rec = item.payload || {};
  const areaId = reviewAreaForPayload(rec);
  const prevArea = db.settings.currentArea;
  if (areaId && areaId !== prevArea) {
    db.settings.currentArea = areaId;
    resetModelViewer();
  }
  mv.review = {
    recordId: String(item.recordId),
    item,
    date: rec.date || item.date || '',
    prevArea,
    candidateIds: reviewPayloadPartsSet(rec),
    formalIds: reviewPayloadPartsSet(item.formalPayload),
    conflictIds: reviewConflictIds(item.conflicts)
  };
  reviewViewedIds.add(String(item.recordId));
  closeSheet('reviewSheet');
  closeSheet('cloudSheet');
  const sec = $('#viewModel');
  if (sec) sec.classList.add('review-mode');
  const banner = $('#modelReviewBanner');
  const btxt = $('#modelReviewBannerText');
  if (btxt) btxt.textContent = '审核查看：' + fmtDateDot(mv.review.date) + ' · 待审核 · 黄=本次提交 绿=当前正式版 红=冲突/重复';
  if (banner) banner.hidden = false;
  await openModelView();
  if (mv.review) {
    if (mv.review.conflictIds.size) startModelFlash([...mv.review.conflictIds], true);
    if (mv.loaded) {
      focusModelReviewParts();
      applyModelColors();
      renderModel();
      updateModelLegend();
      updateModelCard();
      updateModelDateLabel();
    }
  }
}

// 审核 3D：把镜头对准本次审核涉及的构件（提交 + 正式版 + 冲突），否则在整榀模型里太小看不清
function focusModelReviewParts() {
  const r = mv.review;
  if (!r || !mv.camera) return false;
  const TH = window.THREE;
  if (!TH) return false;
  const ids = new Set([...(r.candidateIds || []), ...(r.formalIds || []), ...(r.conflictIds || [])]);
  let minx = Infinity, miny = Infinity, minz = Infinity, maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
  let any = false;
  for (const id of ids) {
    const p = mv.partsById.get(String(id));
    if (!p || !Array.isArray(p.bbox) || p.bbox.length !== 6) continue;
    const b = p.bbox.map(Number);
    if (!b.every(Number.isFinite)) continue;
    any = true;
    minx = Math.min(minx, b[0]); miny = Math.min(miny, b[1]); minz = Math.min(minz, b[2]);
    maxx = Math.max(maxx, b[3]); maxy = Math.max(maxy, b[4]); maxz = Math.max(maxz, b[5]);
  }
  if (!any) return false;
  mv.target = new TH.Vector3((minx + maxx) / 2, (miny + maxy) / 2, (minz + maxz) / 2);
  const diag = Math.sqrt((maxx - minx) ** 2 + (maxy - miny) ** 2 + (maxz - minz) ** 2) || 500;
  mv.radius = Math.max(diag * 2.2, 600);
  return true;
}

function exitReview3D() {
  const r = mv.review;
  if (!r) return;
  stopModelFlash();
  mv.review = null;
  const sec = $('#viewModel');
  if (sec) sec.classList.remove('review-mode');
  const banner = $('#modelReviewBanner');
  if (banner) banner.hidden = true;
  const prev = r.prevArea;
  if (prev && prev !== db.settings.currentArea) {
    db.settings.currentArea = prev;
    resetModelViewer();
  }
  closeModelView();
  renderReviewSheet();
  openSheet('reviewSheet');
}

function bindCloudEvents() {
  const syncWrap = document.querySelector('#cloudSyncDetailWrap');
  if (syncWrap) syncWrap.addEventListener('toggle', () => { if (syncWrap.open) renderCloudSyncDetails(); });
  const auditBtn = document.querySelector('#localAuditRun');
  if (auditBtn) auditBtn.onclick = () => {
    const el = document.querySelector('#localAreaAudit'), select = el.querySelector('[data-local-area]');
    const selected = select.value;
    select.innerHTML = '<option value="">全部工段</option>' + (db.areas || []).map(a =>
      '<option value="' + esc(a.id) + '">' + esc(a.name || a.id) + '</option>').join('');
    select.value = selected;
    let raw = db.records || [];
    try { const stored = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); if (Array.isArray(stored.records)) raw = stored.records; } catch {}
    WorkerReportUI.localAudit(el, raw, db.areas || [], cloudConfigured(), id => {
      const rec = (db.records || []).find(r => r.id === id);
      if (!rec) return toast('未找到本机日报');
      loadToday(rec.date); showView('today');
    });
  };
  const pill = $('#cloudPill');
  if (pill) pill.addEventListener('click', openCloudSheet);

  const saveBtn = $('#cloudSaveBtn');
  if (saveBtn) saveBtn.addEventListener('click', () => cloudRunButton(saveBtn, async () => {
    if (IS_WORKER) {
      const chk = await cloudSaveWorkerFromForm();
      cloudSetStatus('已连接：' + (chk.teamName || cloudCfg().teamCode), 'ok');
      toast('已加入：' + (chk.teamName || '队伍'));
      await cloudAutoSync({ silent: true });
      const left = cloudPendingRecords().length;
      cloudSetStatus('已连接：' + (chk.teamName || cloudCfg().teamCode) + (left ? '（待传 ' + left + ' 条，联网后自动上传）' : '（日报已同步）'), 'ok');
    } else {
      const chk = await cloudSaveAdminFromForm();
      cloudSetStatus('连接成功：' + (chk.teamName || cloudCfg().teamCode), 'ok');
      toast('云端连接成功');
      await cloudAutoSync({ silent: true });
    }
  }));

  const syncBtn = $('#cloudSyncBtn');
  if (syncBtn) syncBtn.addEventListener('click', () => cloudRunButton(syncBtn, async () => {
    const r = await cloudAutoSync({ manual: true });
    if (r.queued) { cloudSetStatus('正在同步，请稍候…', ''); return; }
    if (!r.ok) { cloudSetStatus('同步失败：' + (r.error || ''), 'err'); toast('同步失败：' + (r.error || '')); return; }
    let msg = r.uploaded ? ('已上传本机日报 ' + r.uploaded + ' 条') : '云端已是最新，没有待传日报';
    if (r.changedConfig) msg += '；云端配置已自动更新';
    if (r.cfgError) msg += '；配置拉取失败：' + r.cfgError;
    cloudSetStatus(msg, r.cfgError ? '' : 'ok');
    toast(msg);
  }));

  const clearBtn = $('#cloudClearBtn');
  if (clearBtn) clearBtn.addEventListener('click', () => cloudRunButton(clearBtn, async () => {
    const keep = cloudCfg();
    saveCloudCfg(normalizeCloudCfg({ initKey: keep.initKey, savedTeams: keep.savedTeams }));
    renderCloudTeamHistory();
    cloudLastError = '';
    const u = $('#cloudUrl'); if (u) u.value = '';
    const t = $('#cloudTeam'); if (t) t.value = '';
    const p = $('#cloudAdminPass'); if (p) p.value = '';
    cloudSetStatus('已断开云端连接（本机数据保留）', '');
    toast('已断开云端连接');
    updateCloudPill();
  }));

  const teamHist = $('#cloudTeamHistory');
  if (teamHist) teamHist.addEventListener('click', (e) => {
    const b = (e.target && typeof e.target.closest === 'function') ? e.target.closest('button[data-team-code]') : null;
    if (!b) return;
    const u = $('#cloudUrl'); if (u) u.value = b.getAttribute('data-team-url') || '';
    const t = $('#cloudTeam'); if (t) t.value = b.getAttribute('data-team-code') || '';
    const p = $('#cloudAdminPass'); if (p) p.value = '';
    cloudSetStatus('已填入团队「' + (b.getAttribute('data-team-code') || '') + '」，请输入该队的云端管理口令后点「保存并连接」', '');
  });

  const reviewBtn = $('#cloudReviewBtn');
  if (reviewBtn) reviewBtn.addEventListener('click', () => cloudRunButton(reviewBtn, async () => {
    await cloudOpenReviewSheet();
  }));

  const reviewList = $('#reviewList');
  if (reviewList) reviewList.addEventListener('click', async (e) => {
    if (!e.target || typeof e.target.closest !== 'function') return;
    const viewBtn = e.target.closest('button[data-review-3d]');
    if (viewBtn) {
      await cloudRunButton(viewBtn, async () => { await cloudOpenReview3D(viewBtn.getAttribute('data-review-3d')); });
      return;
    }
    const btn = e.target.closest('button[data-review-action]');
    if (!btn) return;
    await cloudRunButton(btn, async () => {
      await cloudReviewAction(btn.getAttribute('data-record-id'), btn.getAttribute('data-review-action'), btn.getAttribute('data-allow-conflicts') === '1');
    });
  });
  const reviewFilterEl = $('#reviewFilter');
  if (reviewFilterEl) reviewFilterEl.addEventListener('click', (e) => {
    const b = (e.target && typeof e.target.closest === 'function') ? e.target.closest('button[data-review-filter]') : null;
    if (!b) return;
    reviewFilter = String(b.getAttribute('data-review-filter') || 'pending');
    renderReviewSheet();
  });
  const reviewExit = $('#modelReviewExitBtn');
  if (reviewExit) reviewExit.addEventListener('click', () => exitReview3D());

  const initBtn = $('#cloudInitBtn');
  if (initBtn) initBtn.addEventListener('click', () => cloudRunButton(initBtn, async () => {
    const url = cloudNormalizeUrl((($('#cloudUrl') || {}).value) || '');
    const team = String((($('#cloudTeam') || {}).value) || '').trim();
    const pass = String((($('#cloudAdminPass') || {}).value) || '');
    const initKey = String((($('#cloudInitKey') || {}).value) || '').trim();
    if (!url) throw new Error('请填写云端地址');
    if (!team) throw new Error('请填写团队码');
    if (!pass) throw new Error('请填写云端管理口令');
    const cfg = normalizeCloudCfg({ url, teamCode: team, adminPassword: pass, initKey, savedTeams: cloudCfg().savedTeams });
    const res = await cloudApi('/api/admin/init', {
      method: 'POST', withAdmin: true, cfg,
      headers: { 'X-Team-Init-Key': encodeURIComponent(initKey) },
      body: { teamCode: team, adminPassword: pass, teamName: (db.settings.team || team) + '队' }
    });
    saveCloudCfg(cfg);
    cloudRememberTeam(url, team, res.teamName || team);
    renderCloudTeamHistory();
    cloudSetStatus('已创建云端队伍：' + (res.teamName || team), 'ok');
    toast('云端队伍创建成功');
  }));

  const pushBtn = $('#cloudPushConfigBtn');
  if (pushBtn) pushBtn.addEventListener('click', () => cloudRunButton(pushBtn, async () => {
    if (!cloudConfigured()) throw new Error('请先填写云端地址和团队码，并保存连接');
    if (!cloudCfg().adminPassword) throw new Error('请先填写云端管理口令，并保存连接');
    const res = await cloudApi('/api/config', { method: 'PUT', withAdmin: true, body: { config: cloudBuildConfigPayload() } });
    const c = cloudCfg();
    c.cfgUpdatedAt = res.updatedAt || '';
    saveCloudCfg(c);
    cloudSetStatus('当前配置已下发到云端（其他手机联网后会自动更新）', 'ok');
    toast('配置已下发到云端');
  }));

  const pullCfgBtn = $('#cloudPullConfigBtn');
  if (pullCfgBtn) pullCfgBtn.addEventListener('click', () => cloudRunButton(pullCfgBtn, async () => {
    if (!cloudConfigured()) throw new Error('请先填写云端地址和团队码，并保存连接');
    const ok = await cloudPullConfigNow(true);
    if (ok) { cloudSetStatus('已拉取并应用云端配置', 'ok'); toast('云端配置已更新'); }
    else { cloudSetStatus('云端还没有保存过配置', ''); toast('云端暂无配置'); }
  }));

  const pullRecBtn = $('#cloudPullRecordsBtn');
  if (pullRecBtn) pullRecBtn.addEventListener('click', () => cloudRunButton(pullRecBtn, async () => {
    if (!cloudConfigured()) throw new Error('请先填写云端地址和团队码，并保存连接');
    if (!cloudCfg().adminPassword) throw new Error('请先填写云端管理口令，并保存连接');
    // v1.20.1: 拉取「正式版」而不是 /api/records?status=approved —— 正式版是唯一权威数据，
    // 即使工人正在提交新修改（待审核），已通过的旧正式版仍然有效、也能被合并。
    const res = await cloudApi('/api/formal', { method: 'GET' });
    const m = cloudMergeRecords(res.records || []);
    try { await cloudFetchFormal(); } catch (e) {}
    try { if (state.form) refreshTodayUI(); } catch (e) {}
    cloudSetStatus('云端已审核日报 ' + (res.count || 0) + ' 条（正式版）：新增 ' + m.added + '、更新 ' + m.updated + '、跳过 ' + m.skipped + '（本地较新或重复）', 'ok');
    toast('已拉取已审核日报：新增 ' + m.added + '，更新 ' + m.updated);
  }));

  const linkBtn = $('#cloudCopyLinkBtn');
  if (linkBtn) linkBtn.addEventListener('click', () => cloudRunButton(linkBtn, async () => {
    if (!cloudConfigured()) throw new Error('请先填写云端地址和团队码，并保存连接');
    const link = cloudWorkerJoinLink();
    const ok = await copyText(link);
    cloudSetStatus(ok ? ('已复制工人加入链接：' + link) : ('复制失败，请手动复制：' + link), ok ? 'ok' : 'err');
    toast(ok ? '已复制工人加入链接' : '复制失败，请手动复制');
  }));
}

/* ================= v1.22.0 工人端：本队设置（队技术员维护人员名单与机具） ================= */
function teamMachinesToText(list) {
  return (list || []).map(m => `${m.name}|${m.unit || '台'}|${Number(m.defaultHours) || 8}`).join('\n');
}

function parseTeamMachinesText(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/[|｜]/).map(x => x.trim());
    const name = parts[0] || '';
    if (!name) continue;
    const unit = parts[1] || '台';
    const hours = Math.max(0, Math.min(24, Number(parts[2]) || 8));
    out.push({ name, unit, defaultHours: hours });
  }
  return normalizeMachineCatalog(out);
}

function renderTeamSheet() {
  const name = ($('#teamSheetTitle') || {});
  if (name) name.textContent = '本队设置 · ' + (db.settings.team || '');
  const names = $('#teamNamesInput');
  const mach = $('#teamMachinesInput');
  if (names) names.value = normalizeWorkers(db.settings.workerNames).join('\n');
  if (mach) mach.value = teamMachinesToText(machineCatalog());
}

function bindV122Events() {
  const btn = $('#teamSettingsBtn');
  if (btn) btn.addEventListener('click', () => {
    renderTeamSheet();
    openSheet('teamSheet');
  });
  const saveBtn = $('#teamSaveBtn');
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    const names = normalizeWorkers(String(($('#teamNamesInput') || {}).value || '').split(/\r?\n/).map(x => x.trim()));
    const machines = parseTeamMachinesText(($('#teamMachinesInput') || {}).value || '');
    db.settings.workerNames = names;
    db.settings.machineCatalog = machines.length ? machines : DEFAULT_MACHINE_CATALOG.map(m => ({ ...m }));
    saveDb();
    syncSettingsUI();
    try { if (state.form) { renderLaborWorkers(); renderMachineList(); } } catch (e) {}
    closeSheet('teamSheet');
    if (cloudConfigured() && navigator.onLine) {
      try {
        await cloudSyncTeamConfig(true);
        toast('本队设置已保存并同步到云端');
        return;
      } catch (e) {
        toast('本队设置已保存；同步云端失败：' + (e.message || ''));
        return;
      }
    }
    toast('本队设置已保存');
  });
}

/* ================= v1.17.0 工人端 / 管理端 ================= */
function applyRoleUi() {
  document.body.classList.add(IS_WORKER ? 'role-worker' : 'role-admin');
  if (IS_WORKER) {
    const saveCur = $('#saveMachineQuickBtn');
    if (saveCur && saveCur.parentElement) saveCur.parentElement.hidden = true;
    const hint = $('#machineHint');
    if (hint) hint.textContent = '数量、小时用滚轮选择或点数字输入；点下方快捷名称可直接添加。';
    const title = $('#modelTitle');
    if (title) title.removeAttribute('title');
  } else {
    const t = $('#appTitle');
    if (t) t.textContent = '606队施工日报 · 管理端';
  }
}

function setupAdminGate() {
  if (APP_ROLE !== 'admin') return;
  let pass = '';
  try { pass = localStorage.getItem(ADMIN_PASS_KEY) || ''; } catch (e) {}
  let unlocked = false;
  try { unlocked = sessionStorage.getItem(ADMIN_UNLOCK_KEY) === '1'; } catch (e) {}
  if (pass && unlocked) return;
  const setup = !pass;
  const overlay = document.createElement('div');
  overlay.id = 'adminGate';
  overlay.className = 'admin-gate';
  overlay.innerHTML = `
    <div class="admin-gate-card">
      <div class="ag-badge">管理端</div>
      <h1>606队施工日报</h1>
      <p class="ag-sub">${setup ? '首次进入管理端，请设置本机管理口令（至少 4 位）。' : '请输入管理口令进入管理端。'}</p>
      <label class="ag-field"><span>${setup ? '设置口令' : '管理口令'}</span>
        <input type="password" id="adminGatePass" autocomplete="new-password" placeholder="${setup ? '至少 4 位' : '输入口令'}">
      </label>
      ${setup ? '<label class="ag-field"><span>确认口令</span><input type="password" id="adminGatePass2" autocomplete="new-password" placeholder="再输一遍"></label>' : ''}
      <div class="ag-error" id="adminGateError" hidden></div>
      <button type="button" class="btn primary big ag-submit" id="adminGateSubmit">${setup ? '设置口令并进入' : '进入管理端'}</button>
      <p class="ag-hint">口令只保存在本机浏览器；忘记口令需清除本站数据重新设置（会清空本机数据）。</p>
      <a class="ag-link" href="./index.html">← 返回工人端</a>
    </div>`;
  document.body.appendChild(overlay);
  document.body.classList.add('admin-locked');
  const p1 = $('#adminGatePass');
  const p2 = $('#adminGatePass2');
  const err = $('#adminGateError');
  const showErr = msg => { if (err) { err.textContent = msg; err.hidden = false; } };
  const unlock = () => {
    try { sessionStorage.setItem(ADMIN_UNLOCK_KEY, '1'); } catch (e) {}
    overlay.remove();
    document.body.classList.remove('admin-locked');
  };
  const submit = () => {
    const v1 = p1 ? String(p1.value || '').trim() : '';
    if (!v1) { showErr(setup ? '请设置管理口令' : '请输入管理口令'); return; }
    if (setup) {
      if (v1.length < 4) { showErr('口令至少 4 位'); return; }
      const v2 = p2 ? String(p2.value || '').trim() : '';
      if (v1 !== v2) { showErr('两次输入的口令不一致'); return; }
      try { localStorage.setItem(ADMIN_PASS_KEY, v1); } catch (e) {}
      unlock();
      return;
    }
    if (v1 !== pass) { showErr('口令不正确，请重新输入'); if (p1) p1.select(); return; }
    unlock();
  };
  const btn = $('#adminGateSubmit');
  if (btn) btn.addEventListener('click', submit);
  [p1, p2].forEach(el => { if (el) el.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); }); });
  if (p1) setTimeout(() => { try { p1.focus(); } catch (e) {} }, 30);
}

function init() {
  applyRoleUi();
  setupAdminGate();
  bindEvents();
  bindModelEvents();
  bindV18Events();
  bindV19Events();
  bindV110Events();
  bindV113Events();
  bindV115Events();
  bindWizardEvents();
  bindV122Events();
  bindCloudEvents();
  initKeyboardGuard();
  applyDisplayPrefs();
  syncSettingsUI();
  updateNetBadge(true);
  loadToday(isoDate());
  showView('today');
  try { loadProjectsConfig(); } catch (e) {}
  initCloudUi();
  registerSW();
  preloadModelIndex();
  setTimeout(() => warmPartsSummaries(false), 900);
  setTimeout(() => checkAppUpdate({ manual: false }), 1200);
}

init();
