// GPP 项目部管理端（v1.25.0）：多项目 / 多施工队 / 审核 / 台账 / 3D 选件式审阅
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DEFAULT_SERVER = 'https://workload-cloud.workload606.workers.dev';
const ORG_SESSION_KEY = 'workload-org-session-v1';
const ORG_URL_KEY = 'workload-org-url-v1';
const ADMIN_VERSION = 'v1.28.7';
window.__ADMIN_VERSION = ADMIN_VERSION;

const state = {
  server: DEFAULT_SERVER, token: '', username: '',
  tab: 'overview', overview: null,
  editingProject: null, editingTeam: null,
  reviewProject: '', reviewTeam: '', reviewStatus: 'pending',
  recProject: '', recTeam: '', recSearch: '',
  reviewRecords: [], countInfo: {},
  cum: { loading: false, loadedAt: 0, error: '', progress: '', projects: {}, installedByArea: {} },
  modelCache: new Map(), modelPartsCache: new Map(), cur3D: null
};

/* ---------- 基础 ---------- */
function toast(msg, ms = 2400) {
  const el = $('#orgToast');
  if (!el) return;
  el.textContent = String(msg || '');
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, ms);
}
function fmtTime(iso) {
  const s = String(iso || '');
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function banday(iso) { return String(iso || '').replace(/\//g, '-'); }
function linesOf(text) { return String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean); }

function setServer(v) {
  const s = String(v || '').trim().replace(/\/+$/, '') || DEFAULT_SERVER;
  state.server = s;
  try { localStorage.setItem(ORG_URL_KEY, s); } catch (e) {}
}
function saveSession() {
  try { localStorage.setItem(ORG_SESSION_KEY, JSON.stringify({ token: state.token, username: state.username, server: state.server })); } catch (e) {}
}
function clearSession() {
  state.token = ''; state.username = '';
  try { localStorage.removeItem(ORG_SESSION_KEY); } catch (e) {}
}

async function api(path, opts = {}) {
  const headers = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  const res = await fetch(state.server + path, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, cache: 'no-store'
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (res.status === 401 && path !== '/api/org/login') {
    orgLogoutLocal();
    throw new Error('登录已过期，请重新登录');
  }
  if (!res.ok) {
    const err = new Error((data && (data.error || data.message)) || `请求失败（${res.status}）`);
    err.payload = data || {};
    throw err;
  }
  return data || {};
}

/* ---------- 弹窗 ---------- */
let dialogResolve = null;
function openDialog(opt = {}) {
  return new Promise(resolve => {
    dialogResolve = resolve;
    const mask = $('#orgDialogMask');
    $('#orgDialogTitle').textContent = opt.title || '确认';
    $('#orgDialogBody').textContent = opt.body || '';
    $('#orgDialogBody').hidden = !opt.body;
    const iw = $('#orgDialogInputWrap');
    const inp = $('#orgDialogInput');
    if (opt.inputLabel) {
      iw.hidden = false;
      $('#orgDialogInputLabel').textContent = opt.inputLabel;
      inp.value = opt.inputValue || '';
      inp.placeholder = opt.placeholder || '';
    } else { iw.hidden = true; inp.value = ''; }
    const ok = $('#orgDialogOk');
    ok.textContent = opt.okText || '确定';
    ok.className = 'btn ' + (opt.danger ? 'danger' : 'primary');
    $('#orgDialogCancel').textContent = opt.cancelText || '取消';
    $('#orgDialogCancel').hidden = !!opt.hideCancel;
    mask.hidden = false;
    setTimeout(() => { if (opt.inputLabel) inp.focus(); }, 30);
  });
}
function closeDialog(result) {
  $('#orgDialogMask').hidden = true;
  if (dialogResolve) { const r = dialogResolve; dialogResolve = null; r(result); }
}
function bindDialog() {
  $('#orgDialogX').onclick = () => closeDialog({ ok: false });
  $('#orgDialogCancel').onclick = () => closeDialog({ ok: false });
  $('#orgDialogMask').addEventListener('click', e => { if (e.target.id === 'orgDialogMask') closeDialog({ ok: false }); });
  $('#orgDialogOk').onclick = async () => {
    const btn = $('#orgDialogOk'); btn.disabled = true;
    try {
      const input = $('#orgDialogInputWrap').hidden ? '' : $('#orgDialogInput').value.trim();
      const res = await window.__orgDialogSubmit(input);
      closeDialog({ ok: true, value: input, res });
    } catch (e) { toast(e.message || String(e)); }
    finally { btn.disabled = false; }
  };
}
// 弹窗点确定时调用的处理函数；抛错则保持弹窗并提示
let dialogHandler = async () => true;
const origOpenDialog = openDialog;
function askDialog(opt) {
  dialogHandler = opt.onOk || (async () => true);
  // 覆写全局处理引用
  window.__orgDialogSubmit = dialogHandler;
  return openDialog(opt);
}

/* ---------- 登录 ---------- */
async function doLogin(e) {
  if (e) e.preventDefault();
  const user = $('#orgLoginUser').value.trim();
  const pass = $('#orgLoginPass').value;
  const url = $('#orgServerUrl').value.trim();
  const err = $('#orgLoginError');
  err.hidden = true;
  if (!user || !pass) { err.textContent = '请输入项目部账号和密码'; err.hidden = false; return; }
  setServer(url);
  const btn = $('#orgLoginBtn'); btn.disabled = true; btn.textContent = '正在登录…';
  try {
    const data = await api('/api/org/login', { method: 'POST', body: { username: user, password: pass } });
    state.token = data.token || '';
    state.username = data.username || user;
    saveSession();
    $('#orgLoginPass').value = '';
    await enterApp();
  } catch (e2) {
    err.textContent = e2.message || '登录失败';
    err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = '登录项目部管理端'; }
}
function orgLogoutLocal() {
  clearSession();
  $('#orgApp').hidden = true;
  $('#orgLogin').hidden = false;
  $('#orgLoginUser').value = '';
  $('#orgLoginPass').value = '';
  $('#orgServerUrl').value = state.server;
  $('#orgLogin').style.display = '';
}
async function doLogout() {
  try { if (state.token) await api('/api/org/logout', { method: 'POST', body: {} }); } catch (e) {}
  orgLogoutLocal();
}
async function enterApp() {
  $('#orgLogin').hidden = true;
  $('#orgLogin').style.display = 'none';
  $('#orgApp').hidden = false;
  $('#orgUserLabel').textContent = '项目部 · ' + state.username;
  $('#orgSetUser').textContent = state.username;
  $('#orgSetServer').textContent = state.server;
  await refreshOverview(true);
  showTab(state.tab || 'overview');
}

/* ---------- 总览 / 导航 ---------- */
async function refreshOverview(render = true) {
  const data = await api('/api/org/overview');
  state.overview = data;
  const pending = Number(data.totals && data.totals.pending) || 0;
  const badge = $('#orgPendingBadge');
  badge.hidden = pending <= 0;
  badge.textContent = pending > 99 ? '99+' : String(pending);
  if (render) {
    fillSelects();
    if (state.tab === 'overview') renderOverview();
    else if (state.tab === 'projects') renderProjectList();
    else if (state.tab === 'teams') renderTeamList();
  }
  return data;
}
function showTab(tab) {
  state.tab = tab;
  $$('.org-tab').forEach(b => b.classList.toggle('active', b.dataset.orgTab === tab));
  $$('.org-view').forEach(v => { v.hidden = v.id !== 'orgView-' + tab; });
  if (tab === 'overview') renderOverview();
  else if (tab === 'projects') renderProjectList();
  else if (tab === 'teams') renderTeamList();
  else if (tab === 'review') loadReview();
  else if (tab === 'records') loadRecords();
  else if (tab === 'audit') OrgAreaAudit.open();
  else if (tab === 'settings') { $('#orgSetUser').textContent = state.username; $('#orgSetServer').textContent = state.server; }
}
function teamChips(teams) {
  if (!teams || !teams.length) return '<span class="org-chip">暂无施工队</span>';
  return teams.map(t => `<span class="org-chip ${t.pending ? 'pending' : ''}"><span class="dot"></span>${esc(t.teamCode)}${t.teamName && t.teamName !== t.teamCode ? ' ' + esc(t.teamName) : ''}${t.pending ? ' · 待审' + t.pending : ''}</span>`).join('');
}
function renderOverview() {
  const d = state.overview; if (!d) return;
  const t = d.totals || {};
  $('#orgStats').innerHTML = `
    <div class="org-stat"><div class="num">${esc(t.projects || 0)}</div><div class="lab">项目 / 管线</div></div>
    <div class="org-stat"><div class="num">${esc(t.teams || 0)}</div><div class="lab">施工队</div></div>
    <div class="org-stat ${(t.pending || 0) > 0 ? 'warn' : ''}"><div class="num">${esc(t.pending || 0)}</div><div class="lab">待审核日报</div></div>
    <div class="org-stat"><div class="num">${esc(t.formal || 0)}</div><div class="lab">正式日报（已通过）</div></div>`;
  const projects = d.projects || [];
  $('#orgOverviewProjects').innerHTML = projects.length ? projects.map(p => `
    <div class="org-pcard" data-proj="${esc(p.code)}">
      <div class="org-pcard-head">
        <div><div class="org-pcard-code">${esc(p.code)}</div><div class="org-pcard-name">${esc(p.name)}</div></div>
        <button type="button" class="btn mini" data-org-act="edit-project" data-code="${esc(p.code)}">编辑</button>
      </div>
      <div class="org-pcard-meta">${(p.teams || []).length} 个施工队 · 待审 ${(p.teams || []).reduce((a, t2) => a + (t2.pending || 0), 0)} 条 · 正式 ${(p.teams || []).reduce((a, t2) => a + (t2.formal || 0), 0)} 条</div>
      <div class="org-pcard-teams">${teamChips(p.teams)}</div>
      <div class="org-pcard-actions">
        <button type="button" class="btn mini primary" data-org-act="review-project" data-code="${esc(p.code)}">审核待审</button>
        <button type="button" class="btn mini" data-org-act="records-project" data-code="${esc(p.code)}">查看台账</button>
      </div>
    </div>`).join('') : '<div class="org-empty">还没有项目。先到「项目管线」新建一条管线（如 PR-12），再给施工队挂上去。</div>';
  renderCumulative();
  if (!state.cum.loadedAt && !state.cum.loading) loadCumulative();
  const un = d.unassignedTeams || [];
  $('#orgOverviewUnassigned').innerHTML = un.length ? `<div class="org-card"><h3>未分配项目的施工队（${un.length}）</h3><div class="org-pcard-teams">${un.map(t2 => `<span class="org-chip pending">${esc(t2.teamCode)} ${esc(t2.teamName || '')}</span>`).join('')}</div><div class="org-pcard-actions"><button type="button" class="btn mini" data-org-act="go-teams">去分配项目</button></div></div>` : '';
}

/* ---------- 项目管线 ---------- */
function openProjectEditor(code) {
  if (!state.overview) return;
  const p = code ? (state.overview.projects || []).find(x => x.code === code) : null;
  state.editingProject = p ? p.code : 'NEW';
  const ed = $('#orgProjectEditor'); ed.hidden = false;
  $('#orgProjectEditorTitle').textContent = p ? `编辑项目 · ${p.code}` : '新建项目';
  const cfg = (p && p.config) || {};
  const codeInput = $('#orgProjCode');
  codeInput.value = p ? p.code : '';
  codeInput.disabled = !!p;
  $('#orgProjName').value = p ? p.name : '';
  $('#orgProjSort').value = p ? (p.sort || 100) : 100;
  $('#orgProjTemplate').value = cfg.template || '';
  $('#orgProjAreas').value = (Array.isArray(cfg.areas) ? cfg.areas : []).map(a => `${a.id}|${a.name || ''}|${a.totalTon || 0}`).join('\n');
  $('#orgProjMachines').value = (Array.isArray(cfg.machineCatalog) ? cfg.machineCatalog : []).map(m => `${m.name || ''}|${m.unit || '台'}|${m.defaultHours || m.hours || 10}`).join('\n');
  $('#orgProjTaskCatalog').value = Array.isArray(cfg.taskCatalog) && cfg.taskCatalog.length ? JSON.stringify(cfg.taskCatalog, null, 2) : '';
  $('#orgProjDeleteBtn').hidden = !p;
  ed.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeProjectEditor() {
  $('#orgProjectEditor').hidden = true;
  state.editingProject = null;
}
async function saveProject() {
  const editing = state.editingProject && state.editingProject !== 'NEW';
  const code = $('#orgProjCode').value.trim().toUpperCase();
  const name = $('#orgProjName').value.trim();
  const sort = Number($('#orgProjSort').value) || 0;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(code)) return toast('项目编码需为 1–40 位字母、数字、_ 或 -');
  if (!name) return toast('请输入项目/管线名称');
  const existing = (state.overview.projects || []).find(x => x.code === code);
  const cfg = (existing && existing.config) ? Object.assign({}, existing.config) : {};
  const areas = [];
  for (const line of linesOf($('#orgProjAreas').value)) {
    const m = line.split('|').map(x => x.trim());
    if (!m[0]) continue;
    areas.push({ id: m[0].toUpperCase(), name: m[1] || m[0], totalTon: Number(m[2]) || 0, items: [] });
  }
  const machines = [];
  for (const line of linesOf($('#orgProjMachines').value)) {
    const m = line.split('|').map(x => x.trim());
    if (!m[0]) continue;
    machines.push({ name: m[0], unit: m[1] || '台', defaultHours: Number(m[2]) || 10 });
  }
  let taskCatalog;
  const tcText = $('#orgProjTaskCatalog').value.trim();
  if (tcText) {
    try {
      taskCatalog = JSON.parse(tcText);
      if (!Array.isArray(taskCatalog)) throw new Error('需要 JSON 数组');
    } catch (e) { return toast('任务类型模板 JSON 格式不正确：' + e.message); }
  }
  cfg.template = $('#orgProjTemplate').value;
  cfg.areas = areas;
  cfg.machineCatalog = machines;
  if (tcText) cfg.taskCatalog = taskCatalog; else delete cfg.taskCatalog;
  cfg.projectKey = code;
  try {
    await api('/api/org/projects', { method: 'POST', body: { action: 'save', code, name, sort, config: cfg } });
    toast(editing ? '项目已保存' : '项目已创建');
    closeProjectEditor();
    await refreshOverview(false);
    renderProjectList();
  } catch (e) { toast(e.message); }
}
async function deleteProject() {
  const code = state.editingProject;
  if (!code || code === 'NEW') return;
  const res = await askDialog({
    title: '删除项目', danger: true, okText: '确认删除',
    body: `确定删除项目 ${code} 吗？\n如果该项目下还有施工队，需要先把施工队改挂/删除。`,
    onOk: async () => { await api('/api/org/projects', { method: 'POST', body: { action: 'delete', code } }); return true; }
  }).then(r => r).catch(e => ({ ok: false, err: e.message }));
  if (res && res.ok) {
    toast('项目已删除'); closeProjectEditor(); await refreshOverview(false); renderProjectList();
  } else if (res && res.err) toast(res.err);
}
function renderProjectList() {
  if (!state.overview) return;
  const projects = state.overview.projects || [];
  $('#orgProjectList').innerHTML = projects.length ? projects.map(p => {
    const teams = p.teams || [];
    const pending = teams.reduce((a, t) => a + (t.pending || 0), 0);
    const formal = teams.reduce((a, t) => a + (t.formal || 0), 0);
    return `<div class="org-row">
      <div class="org-row-main">
        <div class="org-row-title">${esc(p.name)} <span class="tag">${esc(p.code)}</span></div>
        <div class="org-row-sub">施工队 ${teams.length} 个 · 待审 ${pending} · 正式 ${formal} · 模板区域 ${(p.config && Array.isArray(p.config.areas) ? p.config.areas.length : 0)} 个</div>
        <div class="org-row-sub">${esc(teams.map(t => `${t.teamCode}${t.teamName ? ' ' + t.teamName : ''}`).join('、') || '还没有施工队')}</div>
      </div>
      <div class="org-row-actions">
        <button type="button" class="btn mini" data-org-act="edit-project" data-code="${esc(p.code)}">编辑</button>
        <button type="button" class="btn mini" data-org-act="new-team-project" data-code="${esc(p.code)}">+ 施工队</button>
      </div>
    </div>`;
  }).join('') : '<div class="org-empty">还没有项目，点右上角「+ 新建项目」。</div>';
}

/* ---------- 施工队 ---------- */
function openTeamEditor(code, presetProject) {
  if (!state.overview) return;
  const allTeams = (state.overview.projects || []).flatMap(p => p.teams || []).concat(state.overview.unassignedTeams || []);
  const t = code ? allTeams.find(x => x.teamCode === code) : null;
  state.editingTeam = t ? t.teamCode : 'NEW';
  const ed = $('#orgTeamEditor'); ed.hidden = false;
  $('#orgTeamEditorTitle').textContent = t ? `编辑施工队 · ${t.teamCode}` : '新建施工队';
  const codeInput = $('#orgTeamCode');
  codeInput.value = t ? t.teamCode : '';
  codeInput.disabled = !!t;
  $('#orgTeamNameInput').value = t ? (t.teamName || '') : '';
  const projects = state.overview.projects || [];
  let chosen = t ? (Array.isArray(t.projectCodes) && t.projectCodes.length ? t.projectCodes.slice() : [t.projectCode || '']) : (presetProject ? [presetProject] : []);
  if (!chosen.length && t) chosen = ((state.overview.unassignedTeams || []).find(x => x.teamCode === t.teamCode)?.projectCodes) || [];
  const box = $('#orgTeamProjects');
  box.innerHTML = projects.length ? projects.map(p => `<label class="org-proj-check"><input type="checkbox" name="orgTeamProjectCheck" value="${esc(p.code)}" ${chosen.includes(p.code) ? 'checked' : ''}><span>${esc(p.code)} ${esc(p.name)}</span></label>`).join('') : '<span class="hint">暂无项目</span>';
  $('#orgTeamPassword').value = '';
  $('#orgTeamPasswordHint').textContent = t ? '留空则不修改本队管理口令（工人端「云同步」加入或修改本队设置时使用）。' : '新建施工队时设置本队管理口令，队技术员在工人端用它验证身份。';
  $('#orgTeamDeleteBtn').hidden = !t;
  ed.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeTeamEditor() { $('#orgTeamEditor').hidden = true; state.editingTeam = null; }
async function saveTeam() {
  const editing = state.editingTeam && state.editingTeam !== 'NEW';
  const teamCode = $('#orgTeamCode').value.trim();
  const teamName = $('#orgTeamNameInput').value.trim();
  let projectCodes = [...document.querySelectorAll('input[name="orgTeamProjectCheck"]:checked')].map(x => x.value);
  const pw = $('#orgTeamPassword').value;
  if (!teamCode || /\s/.test(teamCode) || teamCode.length < 2) return toast('团队码需 2–40 位且不能含空格');
  if (pw && pw.length < 6) return toast('本队管理口令至少 6 位');
  // 新建模式下若输入的团队码已存在：保留它原来挂的项目，把这次勾选的项目合并进去，避免误覆盖旧项目
  let mergedExisting = false;
  if (!editing) {
    const existingTeams = [];
    for (const p of (state.overview?.projects || [])) for (const t of (p.teams || [])) existingTeams.push(t);
    for (const t of (state.overview?.unassignedTeams || [])) existingTeams.push(t);
    const old = existingTeams.find(t => String(t.teamCode) === teamCode);
    if (old) {
      const oldCodes = Array.isArray(old.projectCodes) && old.projectCodes.length ? old.projectCodes : [old.projectCode].filter(Boolean);
      projectCodes = [...new Set([...oldCodes, ...projectCodes])];
      mergedExisting = true;
    }
  }
  const body = { action: 'save', teamCode, teamName, projectCodes };
  if (pw) body.adminPassword = pw;
  try {
    await api('/api/org/teams', { method: 'POST', body });
    toast(editing ? '施工队已保存' : (mergedExisting ? '已加入所选项目（保留原有项目）' : '施工队已创建'));
    closeTeamEditor();
    await refreshOverview(false);
    renderTeamList();
  } catch (e) { toast(e.message); }
}
async function deleteTeam() {
  const code = state.editingTeam;
  if (!code || code === 'NEW') return;
  const res = await askDialog({
    title: '删除施工队', danger: true, okText: '确认删除',
    body: `确定删除施工队 ${code} 吗？\n如果该队已有日报记录将不能删除，可改为改挂到其他项目。`,
    onOk: async () => { await api('/api/org/teams', { method: 'POST', body: { action: 'delete', teamCode: code } }); return true; }
  }).catch(e => ({ ok: false, err: e.message }));
  if (res && res.ok) { toast('施工队已删除'); closeTeamEditor(); await refreshOverview(false); renderTeamList(); }
  else if (res && res.err) toast(res.err);
}
function renderTeamList() {
  if (!state.overview) return;
  const map = new Map();
  for (const p of state.overview.projects || []) for (const t of p.teams || []) if (!map.has(t.teamCode)) map.set(t.teamCode, Object.assign({}, t));
  for (const t of state.overview.unassignedTeams || []) if (!map.has(t.teamCode)) map.set(t.teamCode, Object.assign({}, t));
  const rows = [...map.values()];
  const projNames = codes => (codes && codes.length ? codes.map(c => ((state.overview.projects || []).find(p => p.code === c) || {}).name || c).join('、') : '未分配');
  $('#orgTeamList').innerHTML = rows.length ? rows.map(t => {
    const codes = Array.isArray(t.projectCodes) && t.projectCodes.length ? t.projectCodes : (t.projectCode ? [t.projectCode] : []);
    return `
    <div class="org-row">
      <div class="org-row-main">
        <div class="org-row-title">${esc(t.teamName || (t.teamCode + '队'))} <span class="tag">团队码 ${esc(t.teamCode)}</span></div>
        <div class="org-row-sub">项目：${esc(projNames(codes))} · 待审 ${t.pending || 0} · 正式 ${t.formal || 0}${t.hasLegacyConfig ? ' · 有旧版云端配置' : ''}</div>
      </div>
      <div class="org-row-actions">
        <button type="button" class="btn mini" data-org-act="edit-team" data-code="${esc(t.teamCode)}">编辑</button>
        <button type="button" class="btn mini" data-org-act="review-team" data-code="${esc(t.teamCode)}">审核</button>
      </div>
    </div>`; }).join('') : '<div class="org-empty">还没有施工队。先在「项目管线」建项目，再点「+ 新建施工队」。</div>';
}

/* ---------- 审核 ---------- */
function fillSelects() {
  if (!state.overview) return;
  const projects = state.overview.projects || [];
  const teams = [];
  for (const p of projects) for (const t of p.teams || []) teams.push(t);
  for (const t of state.overview.unassignedTeams || []) teams.push(t);
  const pOpts = '<option value="">全部项目</option>' + projects.map(p => `<option value="${esc(p.code)}">${esc(p.code)} ${esc(p.name)}</option>`).join('');
  const tOpts = '<option value="">全部施工队</option>' + teams.map(t => `<option value="${esc(t.teamCode)}">${esc(t.teamCode)} ${esc(t.teamName || '')}</option>`).join('');
  for (const id of ['#orgReviewProject', '#orgRecProject']) { const el = $(id); if (el) { el.innerHTML = pOpts; el.value = (id === '#orgReviewProject' ? state.reviewProject : state.recProject) || ''; } }
  for (const id of ['#orgReviewTeam', '#orgRecTeam']) { const el = $(id); if (el) { el.innerHTML = tOpts; el.value = (id === '#orgReviewTeam' ? state.reviewTeam : state.recTeam) || ''; } }
}
async function loadReview() {
  fillSelects();
  try {
    const q = new URLSearchParams();
    if (state.reviewStatus) q.set('status', state.reviewStatus);
    if (state.reviewProject) q.set('projectCode', state.reviewProject);
    if (state.reviewTeam) q.set('teamCode', state.reviewTeam);
    const data = await api('/api/org/records?' + q.toString());
    state.reviewRecords = data.records || [];
    state.countInfo = data.counts || {};
    renderReview();
  } catch (e) { toast(e.message); $('#orgReviewList').innerHTML = `<div class="org-empty">${esc(e.message)}</div>`; }
}
function statusLabel(st) { return st === 'pending' ? '待审核' : (st === 'approved' ? '已通过' : '已驳回'); }
function recordSummaryText(rec) {
  const p = rec.payload || {};
  const l = p.labor || {};
  const main = l.main || {}; const rig = l.rig || {};
  const laborTotal = (Number(main.cn) || 0) + (Number(main.wp) || 0) + (Number(main.kg) || 0) + (Number(rig.cn) || 0) + (Number(rig.wp) || 0) + (Number(rig.kg) || 0);
  const mach = Array.isArray(p.machinery) ? p.machinery.length : 0;
  const tasks = Array.isArray(p.tasks) ? p.tasks.length : 0;
  const works = Array.isArray(p.works) ? p.works.length : 0;
  const parts = Array.isArray(p.parts) ? p.parts.length : 0;
  const lines = [];
  lines.push(`人工 ${laborTotal} 人 · 机具 ${mach} 项 · 任务 ${tasks} 条 · 工程量 ${works} 项 · 选件 ${parts} 件`);
  if (p.plan) lines.push('明日安排：' + p.plan);
  if (Array.isArray(p.manualIssues) && p.manualIssues.length) lines.push('问题报验：' + p.manualIssues.map(x => String(x.reason || x.text || x)).join('；'));
  if (Array.isArray(p.tasks)) for (const t of p.tasks) {
    lines.push(`任务：${[t.area, t.axis, t.desc, t.typeName, t.qty != null ? (t.qty + (t.unit || '')) : '', t.status === 'partial' ? '部分完成' : (t.status === 'blocked' ? '未完成' : '')].filter(Boolean).join(' ')}${t.issue ? '（' + t.issue + '）' : ''}`);
  }
  if (Array.isArray(p.works)) for (const w of p.works) lines.push(`工程量：${w.areaId || ''} ${w.desc || ''} ${Array.isArray(w.codes) ? w.codes.join('、') : ''}`.trim());
  if (Array.isArray(p.parts) && parts) lines.push('选件：' + p.parts.map(x => String(x.mark || x.id || '')).filter(Boolean).join('、'));
  return lines.join('\n');
}
function recMetaHtml(rec) {
  return `<div class="org-rec-meta">施工队 ${esc(rec.teamName || rec.teamCode)}（${esc(rec.teamCode)}） · 日期 ${esc(rec.date)} · 上传 ${esc(fmtTime(rec.uploadedAt))} · 版本 v${esc(rec.version)}${rec.formalVersion ? ' / 正式版 v' + esc(rec.formalVersion) : ''}${rec.reviewedAt ? ' · 审核 ' + esc(fmtTime(rec.reviewedAt)) : ''}</div>`;
}
function conflictsHtml(rec) {
  const cs = Array.isArray(rec.conflicts) ? rec.conflicts : [];
  if (!cs.length) return '';
  const lines = cs.map(c => {
    if (c.type === 'stale') return `⚠ 基于旧正式版（提交基于 v${c.baseVersion || 0}，当前正式版 v${c.formalVersion}）`;
    if (c.type === 'duplicate') return `⚠ 同一构件可能重复：${c.mark || c.key}${c.spec ? ' ' + c.spec : ''}（已在 ${c.date || '?'} 正式版）`;
    return '⚠ ' + JSON.stringify(c);
  });
  return `<div class="org-rec-conflicts"><b>冲突 ${cs.length} 处</b>\n${lines.map(esc).join('\n')}</div>`;
}
function renderReview() {
  const c = state.countInfo || {};
  $('#orgReviewCounts').textContent = `待审核 ${c.pending || 0} 条 · 已通过 ${c.approved || 0} 条 · 已驳回 ${c.rejected || 0} 条`;
  const list = state.reviewRecords || [];
  if (!list.length) { $('#orgReviewList').innerHTML = `<div class="org-empty">${state.reviewStatus === 'pending' ? '没有待审核的日报，太棒了。' : '没有符合条件的日报。'}</div>`; return; }
  $('#orgReviewList').innerHTML = list.map((rec, index) => {
    const st = rec.status || 'pending';
    const canReview = st === 'pending';
    const stale = (rec.conflicts || []).some(c => c.type === 'stale');
    return `<div class="org-rec ${esc(st)}" data-rec="${esc(rec.teamCode)}|${esc(rec.recordId)}|${esc(rec.version)}">
      <div class="org-rec-head">
        <div>
          <div class="org-rec-title">${esc(rec.date)} · ${esc(rec.teamName || rec.teamCode)} <span class="org-rec-pill ${esc(st)}">${esc(statusLabel(st))}</span></div>
          ${recMetaHtml(rec)}
        </div>
      </div>
      ${conflictsHtml(rec)}
      ${rec.reviewNote ? `<div class="org-rec-note">驳回原因：${esc(rec.reviewNote)}</div>` : ''}
      <div class="org-rec-actions">
        <button type="button" class="btn mini" data-org-act="rec-full" data-team="${esc(rec.teamCode)}" data-id="${esc(rec.recordId)}">查看全文</button>
        <button type="button" class="btn mini" data-org-act="rec-3d" data-team="${esc(rec.teamCode)}" data-id="${esc(rec.recordId)}">3D 查看</button>
        ${canReview && !stale ? `<button type="button" class="btn mini primary" data-org-act="approve" data-team="${esc(rec.teamCode)}" data-id="${esc(rec.recordId)}" data-ver="${esc(rec.version)}">通过</button>
        ` : ''}
        ${canReview ? `<button type="button" class="btn mini danger" data-org-act="reject" data-team="${esc(rec.teamCode)}" data-id="${esc(rec.recordId)}" data-ver="${esc(rec.version)}">驳回</button>` : ''}
      </div>
      ${canReview ? `<details class="org-rec-details" data-review-diff="${index}"><summary>对比正式版与本次提交</summary><div class="report-diff-body"></div></details>` : ''}
      <details class="org-rec-details"><summary>查看日报全文</summary><pre>${esc(recordSummaryText(rec))}</pre></details>
    </div>`;
  }).join('');
  $('#orgReviewList').querySelectorAll('[data-review-diff]').forEach(el => {
    const rec = list[Number(el.dataset.reviewDiff)];
    ReportView.bindDiff(el, rec.formalPayload, rec.payload);
  });
}
function findReviewRec(team, id) { return (state.reviewRecords || []).find(r => r.teamCode === team && String(r.recordId) === String(id)); }
async function approveRecord(team, id, ver) {
  const rec = findReviewRec(team, id);
  if (!rec) return;
  if ((rec.conflicts || []).some(c => c.type === 'stale')) return toast('正式版已变化，请刷新后重新核对');
  const conflicts = Array.isArray(rec.conflicts) ? rec.conflicts : [];
  const bodyText = `施工队：${rec.teamName || rec.teamCode}（${rec.teamCode}）\n日期：${rec.date}\n提交版本：v${rec.version}\n\n${recordSummaryText(rec)}` + (conflicts.length ? `\n\n注意：该日报有 ${conflicts.length} 处冲突（${conflicts.filter(x => x.type === 'duplicate').length ? '重复构件' : ''}${conflicts.some(x => x.type === 'stale') ? ' 基于旧版修改' : ''}）。通过后会成为正式版，请确认无误。` : '') + '\n\n通过后进入正式台账并计入累计工作量。';
  const res = await askDialog({
    title: '审核通过', okText: conflicts.length ? '忽略冲突并通过' : '通过并入正式版', body: bodyText,
    onOk: async () => {
      await api('/api/org/review', { method: 'POST', body: { teamCode: team, recordId: id, version: Number(ver), decision: 'approve', allowConflicts: conflicts.length ? true : undefined } });
      return true;
    }
  }).catch(e => ({ ok: false, err: e.message }));
  if (res && res.ok) {
    toast('已通过，进入正式台账');
    state.cum.loadedAt = 0;
    await refreshOverview(false);
    await loadReview();
  } else if (res && res.err) toast(res.err);
}
async function rejectRecord(team, id, ver) {
  const rec = findReviewRec(team, id);
  if (!rec) return;
  const res = await askDialog({
    title: '驳回日报', danger: true, okText: '确认驳回',
    inputLabel: '驳回原因（必填，工人端会看到）', placeholder: '例如：构件数量与现场不符，请核对后重新提交',
    body: `驳回 ${rec.teamName || rec.teamCode} ${rec.date} 的日报。驳回后工人端会显示退回原因，工人修改重交后会再次进入待审核。`,
    onOk: async (note) => {
      if (!note) throw new Error('请填写驳回原因');
      await api('/api/org/review', { method: 'POST', body: { teamCode: team, recordId: id, version: Number(ver), decision: 'reject', note } });
      return true;
    }
  }).catch(e => ({ ok: false, err: e.message }));
  if (res && res.ok) {
    toast('已驳回并退回工人端');
    state.cum.loadedAt = 0;
    await refreshOverview(false);
    await loadReview();
  } else if (res && res.err) toast(res.err);
}

/* ---------- 台账 ---------- */
function formalRecords(records) { return (records || []).filter(r => r.status === 'approved'); }
async function fetchFormalRecords(params = new URLSearchParams()) {
  const q = new URLSearchParams(params);
  q.set('status', 'formal');
  const records = [], cursors = new Set();
  do {
    const data = await api('/api/org/records?' + q.toString());
    if (data.format !== 'formal-v1') throw new Error('云端版本尚不支持完整正式台账，请先更新 Worker');
    records.push(...(data.records || []));
    if (!data.nextCursor) break;
    if (cursors.has(data.nextCursor)) throw new Error('台账分页异常，请刷新');
    cursors.add(data.nextCursor); q.set('cursor', data.nextCursor);
  } while (true);
  return { records };
}
async function loadRecords() {
  fillSelects();
  try {
    const q = new URLSearchParams({ status: 'approved' });
    if (state.recProject) q.set('projectCode', state.recProject);
    if (state.recTeam) q.set('teamCode', state.recTeam);
    const data = await fetchFormalRecords(q);
    state.recRecords = formalRecords(data.records || []);
    renderRecords();
  } catch (e) { toast(e.message); $('#orgRecList').innerHTML = `<div class="org-empty">${esc(e.message)}</div>`; }
}
function renderRecords() {
  const kw = state.recSearch.trim().toLowerCase();
  const list = (state.recRecords || []).filter(r => !kw || (r.date + ' ' + (r.teamName || '') + ' ' + r.teamCode + ' ' + JSON.stringify(r.payload || {})).toLowerCase().includes(kw));
  if (!list.length) { $('#orgRecList').innerHTML = '<div class="org-empty">没有符合条件的正式日报。</div>'; return; }
  $('#orgRecList').innerHTML = list.map(rec => `<div class="org-rec approved">
    <div class="org-rec-head"><div>
      <div class="org-rec-title">${esc(rec.date)} · ${esc(rec.teamName || rec.teamCode)} <span class="org-rec-pill approved">正式版 v${esc(rec.version)}</span></div>
      ${recMetaHtml(rec)}
    </div></div>
    <div class="org-rec-actions">
      <button type="button" class="btn mini" data-org-act="rec-full" data-team="${esc(rec.teamCode)}" data-id="${esc(rec.recordId)}" data-source="records">查看全文</button>
      <button type="button" class="btn mini" data-org-act="rec-3d" data-team="${esc(rec.teamCode)}" data-id="${esc(rec.recordId)}" data-source="records">3D 查看</button>
    </div>
    <details class="org-rec-details"><summary>查看日报全文</summary><pre>${esc(recordSummaryText(rec))}</pre></details>
  </div>`).join('');
}

let threeLoaderPromise = null;
function ensureThree() {
  if (window.THREE) return Promise.resolve(window.THREE);
  if (!threeLoaderPromise) {
    threeLoaderPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = './vendor/three.min.js';
      s.async = true;
      s.onload = () => { if (window.THREE) resolve(window.THREE); else { threeLoaderPromise = null; reject(new Error('3D 组件加载失败，请刷新重试')); } };
      s.onerror = () => { threeLoaderPromise = null; s.remove(); reject(new Error('3D 组件加载失败，请检查网络后重试')); };
      document.head.appendChild(s);
    });
  }
  return threeLoaderPromise;
}

/* ---------- 3D 选件式审核查看（v1.25.0） ---------- */
let viewer = null;
function parseGLB(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('模型文件格式错误');
  let offset = 12, json = null, bin = null;
  while (offset + 8 <= buffer.byteLength) {
    const len = dv.getUint32(offset, true), type = dv.getUint32(offset + 4, true), start = offset + 8;
    if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, len)));
    else if (type === 0x004E4942) bin = buffer.slice(start, start + len);
    offset = start + len;
  }
  if (!json || !bin) throw new Error('模型文件内容不完整');
  const prim = json.meshes && json.meshes[0] && json.meshes[0].primitives && json.meshes[0].primitives[0];
  if (!prim) throw new Error('模型文件缺少几何数据');
  const posAcc = json.accessors[prim.attributes.POSITION], posBv = json.bufferViews[posAcc.bufferView];
  const bdv = new DataView(bin), posOff = (posBv.byteOffset || 0) + (posAcc.byteOffset || 0), stride = posBv.byteStride || 12;
  const positions = new Float32Array(posAcc.count * 3);
  if (stride === 12) positions.set(new Float32Array(bin, posOff, posAcc.count * 3));
  else for (let i = 0; i < posAcc.count; i++) for (let k = 0; k < 3; k++) positions[i * 3 + k] = bdv.getFloat32(posOff + i * 4 + k * 4, true);
  let indices;
  if (prim.indices != null) {
    const indAcc = json.accessors[prim.indices], indBv = json.bufferViews[indAcc.bufferView], iOff = (indBv.byteOffset || 0) + (indAcc.byteOffset || 0);
    if (indAcc.componentType === 5125) indices = new Uint32Array(bin, iOff, indAcc.count).slice();
    else if (indAcc.componentType === 5123) { const raw = new Uint16Array(bin, iOff, indAcc.count); indices = new Uint32Array(indAcc.count); for (let i = 0; i < indAcc.count; i++) indices[i] = raw[i]; }
    else { const raw = new Uint8Array(bin, iOff, indAcc.count); indices = new Uint32Array(indAcc.count); for (let i = 0; i < indAcc.count; i++) indices[i] = raw[i]; }
  } else { indices = new Uint32Array(posAcc.count); for (let i = 0; i < posAcc.count; i++) indices[i] = i; }
  return { positions, indices };
}
function disposeViewer() {
  if (!viewer) return;
  try { viewer.renderer.dispose(); } catch (e) {}
  try {
    viewer.scene.traverse(o => {
      if (o.geometry) try { o.geometry.dispose(); } catch (e) {}
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          try { if (m.map) m.map.dispose(); } catch (e) {}
          try { m.dispose(); } catch (e) {}
        }
      }
    });
  } catch (e) {}
  if (viewer._flashTimer) { clearInterval(viewer._flashTimer); viewer._flashTimer = null; }
  viewer = null;
}
function close3D() {
  const ov = $('#org3dOverlay'); if (ov) ov.hidden = true;
  disposeViewer();
  state.cur3D = null;
  const d = $('#org3dDetail'); if (d) d.hidden = true;
  const c = $('#org3dConflicts'); if (c) c.hidden = true;
}
function makeLabelSprite(TH, text, color = '#e74c3c') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  const r = 20; g.beginPath(); g.moveTo(r, 6); g.lineTo(512 - r, 6); g.quadraticCurveTo(506, 6, 506, 6 + r); g.lineTo(506, 90 - r); g.quadraticCurveTo(506, 90, 506 - r, 90); g.lineTo(r, 90); g.quadraticCurveTo(6, 90, 6, 90 - r); g.lineTo(6, 6 + r); g.quadraticCurveTo(6, 6, r, 6); g.closePath();
  g.fillStyle = color; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 6; g.stroke();
  g.font = 'bold 42px "Microsoft YaHei", "PingFang SC", sans-serif'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(text || '').slice(0, 18), 256, 49, 470);
  const tex = new TH.CanvasTexture(c); tex.minFilter = TH.LinearFilter;
  const sp = new TH.Sprite(new TH.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  sp.scale.set(3200, 600, 1); sp.renderOrder = 999;
  return sp;
}
function addBox(TH, scene, bbox, color, opacity, withEdges = true, opts = {}) {
  if (!Array.isArray(bbox) || bbox.length !== 6) return null;
  const b = bbox.map(Number); if (!b.every(Number.isFinite)) return null;
  const group = new TH.Group();
  const sx = Math.max(20, b[3] - b[0]), sy = Math.max(20, b[4] - b[1]), sz = Math.max(20, b[5] - b[2]);
  const geo = new TH.BoxGeometry(sx, sy, sz);
  const mesh = new TH.Mesh(geo, new TH.MeshBasicMaterial({ color, transparent: true, opacity: opacity == null ? 0.38 : opacity, depthWrite: false }));
  mesh.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  group.add(mesh);
  const edges = new TH.LineSegments(new TH.EdgesGeometry(geo), new TH.LineBasicMaterial({ color, transparent: true, opacity: 0.95 }));
  edges.position.copy(mesh.position); group.add(edges);
  if (opts.label) {
    const sp = makeLabelSprite(TH, opts.label, opts.labelColor || '#e74c3c');
    sp.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, b[5] + 700);
    group.add(sp);
  }
  scene.add(group);
  return { group, mesh, edges, partId: String(opts.partId || ''), kind: opts.kind || '', baseOpacity: opacity == null ? 0.38 : opacity };
}
function draw3D() {
  if (!viewer) return;
  const v = viewer;
  const w = v.canvas.clientWidth || 800, h = v.canvas.clientHeight || 600;
  v.renderer.setSize(w, h, false);
  v.camera.aspect = w / h; v.camera.updateProjectionMatrix();
  const cx = v.target.x + v.radius * Math.cos(v.el) * Math.cos(v.az);
  const cy = v.target.y + v.radius * Math.cos(v.el) * Math.sin(v.az);
  const cz = v.target.z + v.radius * Math.sin(v.el);
  v.camera.position.set(cx, cy, cz);
  v.camera.up.set(0, 0, 1);
  v.camera.lookAt(v.target);
  v.renderer.render(v.scene, v.camera);
}
function pick3DPart(clientX, clientY) {
  const v = viewer; if (!v) return null;
  const TH = window.THREE; const rect = v.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
  const rc = new TH.Raycaster(); rc.setFromCamera(new TH.Vector2(nx, ny), v.camera);
  const tmp = new TH.Vector3(); let best = null, bestDist = Infinity;
  for (const p of (v.md.partsJson.parts || [])) {
    const b = p && p.bbox; if (!Array.isArray(b) || b.length !== 6) continue;
    const bb = b.map(Number); if (!bb.every(Number.isFinite)) continue;
    const box = new TH.Box3(new TH.Vector3(bb[0], bb[1], bb[2]), new TH.Vector3(bb[3], bb[4], bb[5]));
    const hit = rc.ray.intersectBox(box, tmp);
    if (hit) { const d = v.camera.position.distanceTo(hit); if (d < bestDist) { bestDist = d; best = p; } }
  }
  return best;
}
function setupPointerRotate(canvas) {
  const pointers = new Map();
  let pinch = null, down = null;
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) down = { x: e.clientX, y: e.clientY, moved: 0, t: Date.now() };
    else { pinch = null; down = null; }
  });
  canvas.addEventListener('pointermove', e => {
    if (!viewer || !pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size >= 2) {
      const pts = [...pointers.values()];
      const a = pts[0], b = pts[1];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch) {
        const ratio = pinch.dist / dist;
        viewer.radius = Math.max(viewer.minR, Math.min(viewer.maxR || 2000000, viewer.radius * ratio));
        const dx = mid.x - pinch.mid.x, dy = mid.y - pinch.mid.y;
        const h = viewer.canvas.clientHeight || 600; const scale = viewer.radius * 0.0019;
        const cp = viewer.camera.position;
        const right = { x: cp.x - viewer.target.x, y: cp.y - viewer.target.y, z: 0 };
        const rl = Math.hypot(right.x, right.y) || 1; right.x /= rl; right.y /= rl;
        // 屏幕右方向 = 相机前向 × 上向（Z up）的简化水平分量；垂直分量沿世界 Z
        viewer.target.x -= right.x * dx * scale; viewer.target.y -= right.y * dx * scale;
        viewer.target.z += dy * scale;
      }
      pinch = { dist, mid };
      draw3D();
      return;
    }
    if (!down) return;
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    down.moved += Math.abs(dx) + Math.abs(dy);
    viewer.az -= dx * 0.008;
    viewer.el = Math.max(-0.35, Math.min(1.45, viewer.el + dy * 0.006));
    draw3D();
  });
  const end = e => {
    if (pointers.size === 1 && down && e.type === 'pointerup') {
      const moved = down.moved + Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 8 && Date.now() - down.t < 700 && viewer && typeof viewer.onPick === 'function') {
        const p = pick3DPart(e.clientX, e.clientY);
        if (p) viewer.onPick(p);
      }
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) down = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', e => {
    if (!viewer) return; e.preventDefault();
    viewer.radius = Math.max(viewer.minR, Math.min(viewer.maxR || 2000000, viewer.radius * (e.deltaY > 0 ? 1.12 : 0.9)));
    draw3D();
  }, { passive: false });
  canvas.addEventListener('dblclick', () => reset3DView());
}
/* ---------- 工段反查 / 累计进度（v1.23.0） ---------- */
function partAreaOfAdmin(p, recordAreas = []) {
  return window.resolvePartArea(p, recordAreas);
}
function fetchWithTimeout(url, options = {}, ms = 25000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...options, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}
// 累计统计只需要 parts.json（清单小）；不拉 model.glb，且允许浏览器/http 缓存复用
async function loadModelParts(area) {
  const key = String(area || '');
  if (state.modelPartsCache.has(key)) return state.modelPartsCache.get(key);
  const promise = (async () => {
    try {
      const res = await fetchWithTimeout(`./models/${encodeURIComponent(key)}/parts.json`, {}, 20000);
      if (!res.ok) return null;
      const partsJson = await res.json();
      const byId = new Map((partsJson.parts || []).map(p => [String(p.id), p]));
      return { area: key, partsJson, byId };
    } catch (e) { return null; }
  })();
  state.modelPartsCache.set(key, promise);
  return promise;
}
async function loadModelData(area) {
  const key = String(area || '');
  if (state.modelCache.has(key)) return state.modelCache.get(key);
  const promise = (async () => {
    const [md, glbRes] = await Promise.all([
      loadModelParts(key),
      fetchWithTimeout(`./models/${encodeURIComponent(key)}/model.glb`, {}, 60000).catch(() => null)
    ]);
    if (!md || !glbRes || !glbRes.ok) return null;
    let glb;
    try { glb = parseGLB(await glbRes.arrayBuffer()); } catch (e) { return null; }
    return { area: key, partsJson: md.partsJson, byId: md.byId, glb };
  })();
  state.modelCache.set(key, promise);
  return promise;
}

async function loadCumulative(force = false) {
  if (!force && state.cum.loadedAt) return;
  if (state.cum.loading) return;
  state.cum.loading = true; state.cum.error = ''; state.cum.progress = '正在按正式版日报计算累计进度…';
  renderCumulative();
  try {
    const [ov, data] = await Promise.all([
      api('/api/org/overview'),
      fetchFormalRecords()
    ]);
    state.overview = ov;
    const recs = Array.isArray(data.records) ? data.records : [];
    const teamProject = {};
    for (const p of (ov.projects || [])) for (const t of (p.teams || [])) if (t && t.teamCode) teamProject[String(t.teamCode)] = p;
    // 并行预取所有工段的 parts.json（只读清单，最多几百 KB/个），并显示进度
    const allAreas = [];
    for (const proj of (ov.projects || [])) {
      for (const a of ((proj.config && Array.isArray(proj.config.areas)) ? proj.config.areas : [])) {
        const id = String(a && a.id || '').trim();
        if (id && !allAreas.includes(id)) allAreas.push(id);
      }
    }
    const partsMap = {}; const failedParts = new Set(); let partsDone = 0;
    const updateProgress = () => {
      state.cum.progress = '正在读取工段模型清单 ' + partsDone + '/' + allAreas.length + '…';
      if (state.cum.loading && !state.cum.loadedAt) renderCumulative();
    };
    updateProgress();
    const getParts = (typeof loadModelParts === 'function') ? loadModelParts : loadModelData;
    await Promise.all(allAreas.map(async id => {
      const md = await getParts(id);
      if (md) partsMap[id] = md; else failedParts.add(id);
      partsDone++; updateProgress();
    }));
    const res = {}; const installedByArea = {};
    for (const proj of (ov.projects || [])) {
      const areas = (proj.config && Array.isArray(proj.config.areas)) ? proj.config.areas : [];
      const projRecs = recs.filter(r => {
        const tp = teamProject[String(r.teamCode)];
        return tp && String(tp.code) === String(proj.code);
      });
      let totalDone = 0, totalPlan = 0;
      const unresolvedPartCount = projRecs.reduce((count, rec) => {
        const pl = rec.payload || {};
        const areas = window.recordPartAreas(pl);
        return count + (Array.isArray(pl.parts) ? pl.parts : [])
          .filter(p => p && p.id && !partAreaOfAdmin(p, areas)).length;
      }, 0);
      const areaRows = [];
      for (const a of areas) {
        const areaId = String(a && a.id || '').trim();
        if (!areaId) continue;
        const aName = String((a && a.name) || areaId);
        const md = partsMap[areaId] || null;
        let totalParts = 0, installedCount = 0, doneTon = 0, planTon = Number(a && a.totalTon) || 0, hasModel = !!md;
        if (md) {
          const parts = md.partsJson.parts || [];
          totalParts = parts.length;
          const explicit = new Set();
          const oldCounts = new Map();
          for (const rec of projRecs) {
            const pl = rec.payload || {};
            const recAreas = window.recordPartAreas(pl);
            for (const p of (Array.isArray(pl.parts) ? pl.parts : [])) {
              if (!p || !p.id) continue;
              if (partAreaOfAdmin(p, recAreas) !== areaId) continue;
              explicit.add(String(p.id));
            }
            for (const w of (Array.isArray(pl.works) ? pl.works : [])) {
              if (String((w && w.areaId) || '') !== areaId) continue;
              for (const c of ((w && Array.isArray(w.codes)) ? w.codes : [])) oldCounts.set(String(c), (oldCounts.get(String(c)) || 0) + 1);
            }
          }
          // 显式选件已覆盖的非螺栓件按 mark 抵消 works 里的数量，剩余 works 按 mark 顺次归入模型件
          const covered = new Map();
          for (const id of explicit) {
            const p = md.byId.get(id);
            if (p && p.kind !== 'bolt' && p.mark) covered.set(String(p.mark), (covered.get(String(p.mark)) || 0) + 1);
          }
          for (const [mk, n] of covered) {
            const left = (oldCounts.get(mk) || 0) - n;
            if (left > 0) oldCounts.set(mk, left); else oldCounts.delete(mk);
          }
          for (const p of parts) {
            if (!p || p.kind === 'bolt' || !p.mark) continue;
            const mk = String(p.mark);
            const left = oldCounts.get(mk) || 0;
            if (left > 0 && !explicit.has(String(p.id))) { explicit.add(String(p.id)); oldCounts.set(mk, left - 1); }
          }
          const installed = new Set([...explicit].filter(id => md.byId.has(id)));
          installedCount = installed.size;
          let nonBoltTon = 0;
          for (const p of parts) {
            const w = Number(p.weight) || 0;
            if (p.kind === 'bolt') continue;
            nonBoltTon += w;
            if (installed.has(String(p.id))) doneTon += w;
          }
          doneTon /= 1000; nonBoltTon /= 1000;
          if (!(planTon > 0)) planTon = nonBoltTon;
          installedByArea[areaId] = installed;
        } else {
          // 暂无模型：按该项目该工段的 works codes 粗略统计已报工程量（去重 mark 数）
          const codes = new Set();
          for (const rec of projRecs) {
            const pl = rec.payload || {};
            for (const w of (Array.isArray(pl.works) ? pl.works : [])) {
              if (String((w && w.areaId) || '') !== areaId) continue;
              for (const c of ((w && Array.isArray(w.codes)) ? w.codes : [])) codes.add(String(c));
            }
          }
          installedCount = codes.size;
        }
        const pct = planTon > 0 ? Math.max(0, Math.min(100, doneTon / planTon * 100)) : 0;
        totalDone += doneTon; totalPlan += planTon;
        areaRows.push({ id: areaId, name: aName, hasModel, modelFailed: failedParts.has(areaId), totalParts, installedCount, doneTon, planTon, pct });
      }
      res[proj.code] = {
        code: proj.code, name: proj.name, totalDone, totalPlan, unresolvedPartCount,
        pct: totalPlan > 0 ? Math.max(0, Math.min(100, totalDone / totalPlan * 100)) : 0,
        areas: areaRows
      };
    }
    state.cum.projects = res;
    state.cum.installedByArea = installedByArea;
    state.cum.loadedAt = Date.now();
    state.cum.progress = '';
  } catch (e) {
    state.cum.error = e && e.message ? e.message : String(e);
  }
  state.cum.loading = false;
  renderCumulative();
}

function renderCumulative() {
  const el = $('#orgCumulative'); if (!el) return;
  if (state.cum.loading && !state.cum.loadedAt) { el.innerHTML = '<div class="org-empty">' + esc(state.cum.progress || '正在按正式版日报计算累计进度…') + '</div>'; return; }
  if (state.cum.error) { el.innerHTML = `<div class="org-empty">累计统计失败：${esc(state.cum.error)} <button type="button" class="btn mini" id="orgCumRetry">重试</button></div>`; const rb = $('#orgCumRetry'); if (rb) rb.onclick = () => { state.cum.error = ''; state.cum.loadedAt = 0; loadCumulative(true); }; return; }
  const projects = Object.values(state.cum.projects || {});
  if (!projects.length) { el.innerHTML = '<div class="org-empty">还没有可统计的项目（需先配置工程区域并同步模型）。</div>'; return; }
  el.innerHTML = projects.map(p => `
    <div class="org-cum-proj">
      <div class="org-cum-projhead">
        <div class="org-cum-title"><b>${esc(p.code)}</b> ${esc(p.name)}</div>
        <div class="org-cum-total">累计 ${p.totalDone.toFixed(2)} / 计划 ${p.totalPlan.toFixed(2)} t · <b>${p.pct.toFixed(1)}%</b></div>
      </div>
      ${p.unresolvedPartCount ? `<div class="org-empty">${p.unresolvedPartCount} 条选件记录无法确定工段，未按构件计入累计，请核对旧日报。</div>` : ''}
      <div class="org-cum-areas">
        ${p.areas.length ? p.areas.map(a => `
          <div class="org-cum-area">
            <div class="org-cum-aname"><b>${esc(a.id)}</b><span>${esc(a.name)}</span></div>
            ${a.hasModel ? `<div class="org-cum-bar"><i style="width:${a.pct.toFixed(1)}%"></i></div>
            <div class="org-cum-aval">${a.doneTon.toFixed(2)} / ${a.planTon.toFixed(2)} t（${a.pct.toFixed(1)}%）· 已装 ${a.installedCount}/${a.totalParts} 件</div>
            <button type="button" class="btn mini" data-org-act="cum-3d" data-project="${esc(p.code)}" data-area="${esc(a.id)}">3D 看累计</button>`
            : (a.modelFailed ? `<div class="org-cum-aval">模型清单读取失败或超时（可点「刷新累计」重试）</div>`
            : `<div class="org-cum-aval">暂无 3D 模型（已报 ${a.installedCount} 项工程量）</div>`)}
          </div>`).join('') : '<div class="org-empty">该项目还没有配置工程区域</div>'}
      </div>
    </div>`).join('');
}

/* ---------- 3D 查看（审核 / 累计，v1.25.0） ---------- */
function reviewGroups(rec) {
  const groups = new Map();
  const ensure = a => { if (!groups.has(a)) groups.set(a, { candidate: new Set(), formal: new Set(), conflict: new Set(), conflictLabels: new Map() }); return groups.get(a); };
  const payload = rec.payload || {};
  const candAreas = window.recordPartAreas(payload);
  const candAreasById = new Map();
  for (const p of (Array.isArray(payload.parts) ? payload.parts : [])) {
    if (!p || !(p.id || p.mark)) continue;
    const id = p.id ? String(p.id) : 'm:' + String(p.mark);
    const area = partAreaOfAdmin(p, candAreas);
    if (!area) continue;
    ensure(area).candidate.add(id);
    if (p.id) {
      if (!candAreasById.has(String(p.id))) candAreasById.set(String(p.id), new Set());
      candAreasById.get(String(p.id)).add(area);
    }
  }
  const formalAreas = window.recordPartAreas(rec.formalPayload);
  const formalParts = (rec.formalPayload && Array.isArray(rec.formalPayload.parts)) ? rec.formalPayload.parts : [];
  for (const p of formalParts) {
    if (!p || !p.id) continue;
    const id = String(p.id);
    const area = partAreaOfAdmin(p, formalAreas);
    if (!area) continue;
    ensure(area).formal.add(id);
  }
  for (const c of (rec.conflicts || [])) {
    if (!c || c.type !== 'duplicate' || !c.key) continue;
    const key = String(c.key);
    const candidates = candAreasById.get(key);
    const area = String(c.areaId || '').trim() ||
      (candidates && candidates.size === 1 ? [...candidates][0] : '') ||
      partAreaOfAdmin({ id: key, mark: c.mark, spec: c.spec }, candAreas);
    if (!area) continue;
    const g = ensure(area); g.conflict.add(key);
    g.conflictLabels.set(key, `${c.mark || key}${c.spec ? ' ' + c.spec : ''}${c.date ? '（与 ' + c.date + ' 正式版重复）' : ''}`);
  }
  return groups;
}

function viewerStatusOf(id) {
  if (!viewer) return { key: 'rest', label: '未装', color: '#8ea7c4' };
  const opt = viewer.opt, sid = String(id);
  if (opt.conflictIds && opt.conflictIds.has(sid)) return { key: 'conflict', label: '冲突 / 重复', color: '#e74c3c' };
  if (opt.candidateIds && opt.candidateIds.has(sid)) return { key: 'today', label: opt.mode === 'review' ? '本次提交' : '已装', color: '#f2c744' };
  if (opt.formalIds && opt.formalIds.has(sid)) return { key: 'formal', label: opt.mode === 'review' ? '当前正式版' : '已装', color: '#2fbf71' };
  return { key: 'rest', label: '未装', color: '#8ea7c4' };
}
function hide3DDetail() { const d = $('#org3dDetail'); if (d) { d.hidden = true; d.innerHTML = ''; } }
function show3DPartDetail(p) {
  const d = $('#org3dDetail'); if (!d || !viewer) return;
  const st = viewerStatusOf(p.id); const id = String(p.id);
  const kind = ({ column: '钢柱', beam: '钢梁', plate: '连接板', angle: '角钢', brace: '支撑', bolt: '螺栓' }[p.kind] || p.kind || '构件');
  const conflictNote = st.key === 'conflict' ? (viewer.opt.conflictLabels && viewer.opt.conflictLabels.get(id)) : '';
  d.innerHTML = `<div class="org3d-detail-head"><b>${esc(p.mark || id)}</b><span class="org3d-badge ${esc(st.key)}">${esc(st.label)}</span><button type="button" class="org3d-detail-x" data-3d-close-detail>×</button></div>
    <div class="org3d-detail-meta">编号 ${esc(id)} · ${esc(kind)}${p.spec ? ' · ' + esc(p.spec) : ''}${p.len ? ' · 长 ' + esc(p.len) : ''} · ${esc(p.areaId || (viewer && viewer.opt.area) || '')}</div>
    ${st.key === 'conflict' && conflictNote ? `<div class="org3d-detail-conflict">⚠ ${esc(conflictNote)}</div>` : ''}
    <div class="org3d-detail-actions"><button type="button" class="btn mini" data-3d-locate="${esc(id)}">定位此件</button></div>`;
  d.hidden = false;
}
function apply3DFilter(mode) {
  if (!viewer) return;
  viewer.filter = mode || 'all';
  const f = viewer.filter;
  for (const kind of ['today', 'formal']) {
    const show = f === 'all' || f === kind;
    for (const o of viewer.highlights[kind]) o.group.visible = show;
  }
  // 冲突件永远保持标记；只看冲突时隐藏其它高亮
  for (const o of viewer.highlights.conflict) o.group.visible = true;
  $$('#org3dFilters [data-3d-filter]').forEach(b => b.classList.toggle('active', b.getAttribute('data-3d-filter') === f));
}
function reset3DView() {
  if (!viewer || !viewer.home) return;
  viewer.target.copy(viewer.home.target); viewer.radius = viewer.home.radius;
  viewer.az = viewer.home.az; viewer.el = viewer.home.el; draw3D();
}
function focus3DPart(id, flash) {
  if (!viewer) return; const p = viewer.md.byId.get(String(id)); if (!p || !Array.isArray(p.bbox)) return;
  const b = p.bbox.map(Number); if (!b.every(Number.isFinite)) return;
  const TH = window.THREE;
  viewer.target.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  const span = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2], 400);
  viewer.radius = Math.max(span * 3.0, 700);
  draw3D();
  show3DPartDetail(p);
  if (flash) {
    const all = [...viewer.highlights.today, ...viewer.highlights.formal, ...viewer.highlights.conflict];
    const targets = all.filter(o => o.partId === String(id));
    if (targets.length) {
      if (viewer._flashTimer) clearInterval(viewer._flashTimer);
      let tick = 0;
      viewer._flashTimer = setInterval(() => {
        tick++;
        for (const o of targets) { const op = (tick % 2 ? 0.95 : 0.15); o.mesh.material.opacity = o.kind === 'conflict' ? op : Math.min(op, 0.55); }
        draw3D();
        if (tick >= 8) { clearInterval(viewer._flashTimer); viewer._flashTimer = null; for (const o of targets) o.mesh.material.opacity = o.baseOpacity; draw3D(); }
      }, 220);
    }
  }
}

async function open3DScene(opt) {
  const overlay = $('#org3dOverlay'); overlay.hidden = false;
  const mode = opt.mode || 'review';
  $('#org3dTitle').textContent = opt.title || `3D 选件 · ${opt.area}`;
  const noteEl = $('#org3dNote');
  if (noteEl) { noteEl.textContent = opt.note || ''; noteEl.hidden = !opt.note; }
  const legendEl = $('#org3dLegend');
  const conflictN = (opt.conflictIds && opt.conflictIds.size) || 0;
  const todayN = (opt.candidateIds && opt.candidateIds.size) || 0;
  const formalN = (opt.formalIds && opt.formalIds.size) || 0;
  if (mode === 'review') {
    legendEl.innerHTML = `<span class="lg"><i style="background:#2fbf71"></i>当前正式版 ${formalN}</span><span class="lg"><i style="background:#f2c744"></i>本次提交 ${todayN}</span><span class="lg"><i style="background:#e74c3c"></i>冲突 ${conflictN}</span>`;
  } else {
    legendEl.innerHTML = `<span class="lg"><i style="background:#2fbf71"></i>已装 ${formalN}</span><span class="lg"><i style="background:#b7c6da"></i>未装 ${opt.restCount == null ? '' : opt.restCount}</span>`;
  }
  $('#org3dFoot').textContent = '模型加载中…';
  hide3DDetail();
  const chipsEl = $('#org3dAreas');
  const chips = opt.chips || [];
  if (chips.length > 1) {
    chipsEl.hidden = false;
    chipsEl.innerHTML = chips.map(a => `<button type="button" class="org3d-chip${a === opt.area ? ' active' : ''}" data-3d-area="${esc(a)}">${esc(a)}</button>`).join('');
  } else { chipsEl.hidden = true; chipsEl.innerHTML = ''; }
  // 筛选按钮
  const filtersEl = $('#org3dFilters');
  const restN = opt.restCount == null ? 0 : opt.restCount;
  if (mode === 'review') {
    filtersEl.innerHTML = [['all', '全部'], ['today', `本次提交 ${todayN}`], ['formal', `正式版 ${formalN}`], ['conflict', `冲突 ${conflictN}`], ['rest', '未装']]
      .map(([k, t]) => `<button type="button" class="org3d-filter${k === 'all' ? ' active' : ''}" data-3d-filter="${k}">${esc(t)}</button>`).join('');
  } else {
    filtersEl.innerHTML = [['all', '全部'], ['formal', `已装 ${formalN}`], ['rest', '未装']]
      .map(([k, t]) => `<button type="button" class="org3d-filter${k === 'all' ? ' active' : ''}" data-3d-filter="${k}">${esc(t)}</button>`).join('');
  }
  // 冲突条：把每个冲突件列出来，点击定位 + 闪烁
  const cEl = $('#org3dConflicts');
  const cIds = [...((opt.conflictIds) || new Set())];
  if (mode === 'review' && cIds.length) {
    cEl.hidden = false;
    cEl.innerHTML = `<span class="org3d-conflicts-title">⚠ 冲突件 ${cIds.length}：</span>` + cIds.map(id => {
      const p = opt.byId && opt.byId.get(String(id));
      const txt = (opt.conflictLabels && opt.conflictLabels.get(String(id))) || (p ? `${p.mark || id}${p.spec ? ' ' + p.spec : ''}` : id);
      return `<button type="button" class="org3d-conflict-chip" data-3d-conflict="${esc(id)}">${esc(txt)} · 定位</button>`;
    }).join('');
  } else { cEl.hidden = true; cEl.innerHTML = ''; }
  state.cur3D = opt.context || null;
  const canvas = $('#org3dCanvas');
  let TH = window.THREE;
  if (!TH) {
    try { TH = await ensureThree(); }
    catch (e) { $('#org3dFoot').textContent = (e && e.message) || '3D 组件加载失败'; return; }
  }
  try {
    const md = await loadModelData(opt.area);
    if (!md) throw new Error('该工段的 3D 模型文件不存在（未上传模型包）');
    const byId = md.byId, glb = md.glb;
    disposeViewer();
    const renderer = new TH.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const scene = new TH.Scene(); scene.background = new TH.Color(0xe9eef5);
    scene.add(new TH.HemisphereLight(0xffffff, 0x5b6b7a, 1.05));
    const d1 = new TH.DirectionalLight(0xffffff, 0.85); d1.position.set(0.6, -0.8, 1); scene.add(d1);
    const geo = new TH.BufferGeometry();
    geo.setAttribute('position', new TH.BufferAttribute(glb.positions, 3));
    geo.setIndex(new TH.BufferAttribute(glb.indices, 1));
    geo.computeVertexNormals();
    scene.add(new TH.Mesh(geo, new TH.MeshLambertMaterial({ color: 0xb7c6da })));
    const candidateIds = opt.candidateIds || new Set();
    const formalIds = opt.formalIds || new Set();
    const conflictIds = opt.conflictIds || new Set();
    const totalBoxes = candidateIds.size + formalIds.size + conflictIds.size;
    const withEdges = totalBoxes <= 400;
    const highlights = { today: [], formal: [], conflict: [] };
    let minB = [Infinity, Infinity, Infinity], maxB = [-Infinity, -Infinity, -Infinity]; let anyBox = false;
    const grow = b => { if (!b) return; anyBox = true; for (let i = 0; i < 3; i++) { minB[i] = Math.min(minB[i], b[i]); maxB[i] = Math.max(maxB[i], b[i + 3]); } };
    for (const id of conflictIds) {
      const p = byId.get(String(id)); if (!p) continue;
      const label = (opt.conflictLabels && opt.conflictLabels.get(String(id))) || `${p.mark || '冲突'} ${p.spec || ''}`.trim();
      const o = addBox(TH, scene, p.bbox, 0xe74c3c, 0.62, true, { partId: id, kind: 'conflict', label: label.slice(0, 14) });
      if (o) { highlights.conflict.push(o); grow(p.bbox); }
    }
    for (const id of formalIds) {
      if (conflictIds.has(id) || candidateIds.has(id)) continue;
      const p = byId.get(String(id)); if (!p) continue;
      const o = addBox(TH, scene, p.bbox, 0x2fbf71, 0.3, withEdges, { partId: id, kind: 'formal' });
      if (o) { highlights.formal.push(o); grow(p.bbox); }
    }
    for (const id of candidateIds) {
      if (conflictIds.has(id)) continue;
      const p = byId.get(String(id)); if (!p) continue;
      const o = addBox(TH, scene, p.bbox, 0xf2c744, 0.45, withEdges, { partId: id, kind: 'today' });
      if (o) { highlights.today.push(o); grow(p.bbox); }
    }
    let sceneMin = [Infinity, Infinity, Infinity], sceneMax = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < glb.positions.length; i += 3) for (let k = 0; k < 3; k++) { sceneMin[k] = Math.min(sceneMin[k], glb.positions[i + k]); sceneMax[k] = Math.max(sceneMax[k], glb.positions[i + k]); }
    const target = new TH.Vector3((sceneMin[0] + sceneMax[0]) / 2, (sceneMin[1] + sceneMax[1]) / 2, (sceneMin[2] + sceneMax[2]) / 2);
    if (anyBox) target.set((minB[0] + maxB[0]) / 2, (minB[1] + maxB[1]) / 2, (minB[2] + maxB[2]) / 2);
    const span = Math.max(sceneMax[0] - sceneMin[0], sceneMax[1] - sceneMin[1], sceneMax[2] - sceneMin[2]) || 10000;
    let focusSpan = anyBox ? Math.max(maxB[0] - minB[0], maxB[1] - minB[1], maxB[2] - minB[2]) : span;
    focusSpan = Math.max(focusSpan, 800);
    const homeRadius = Math.max(focusSpan * 1.65, 1400);
    const camera = new TH.PerspectiveCamera(45, 1, 10, 3000000);
    viewer = {
      canvas, renderer, scene, camera, target, az: -0.85, el: 0.62, radius: homeRadius, minR: 250, maxR: span * 8,
      md, opt, highlights, conflictLabels: opt.conflictLabels || new Map(), filter: 'all',
      home: { target: target.clone(), radius: homeRadius, az: -0.85, el: 0.62 }, onPick: null
    };
    viewer.onPick = p => show3DPartDetail(p);
    $('#org3dFoot').textContent = opt.foot || '';
    draw3D();
  } catch (e) {
    $('#org3dFoot').textContent = '3D 模型加载失败：' + (e.message || e);
  }
}

async function openReview3D(rec, areaOverride = '') {
  const groups = reviewGroups(rec);
  if (!groups.size) {
    const payload = rec.payload || {};
    const hasParts = Array.isArray(payload.parts) && payload.parts.length > 0;
    toast(hasParts ? '这条日报的选件无法对应到任何工段模型，无法定位 3D' : '这条日报没有 3D 选件记录，只能看文字内容');
    return;
  }
  const sorted = [...groups.keys()].sort((a, b) => groups.get(b).candidate.size + groups.get(b).conflict.size - (groups.get(a).candidate.size + groups.get(a).conflict.size));
  const area = (areaOverride && groups.has(areaOverride)) ? areaOverride : sorted[0];
  const g = groups.get(area);
  const md = await loadModelData(area);
  const totalParts = md ? (md.partsJson.parts || []).length : 0;
  const prominent = new Set([...g.candidate, ...g.formal, ...g.conflict]);
  const restCount = totalParts ? Math.max(0, totalParts - prominent.size) : 0;
  const chipNote = groups.size > 1 ? `共 ${groups.size} 个工段，可在上方切换；` : '';
  await open3DScene({
    area,
    mode: 'review',
    title: `3D 选件 · ${area}`,
    note: `${rec.date} 审核`,
    legend: '',
    candidateIds: g.candidate, formalIds: g.formal, conflictIds: g.conflict,
    conflictLabels: g.conflictLabels,
    chips: sorted, restCount,
    foot: `${rec.date} · ${rec.teamName || rec.teamCode} · ${statusLabel(rec.status)}；黄=本次提交、绿=当前正式版、红=冲突/重复；${chipNote}拖动旋转，滚轮/双指缩放，点击构件看详情。`,
    context: { kind: 'review', rec }
  });
}

async function openCumulative3D(projectCode, areaOverride = '') {
  if (!state.cum.loadedAt) await loadCumulative(true);
  const p = state.cum.projects[projectCode];
  if (!p) { toast('累计进度尚未加载，请稍后重试'); return; }
  const areas = (p.areas || []).filter(a => a.hasModel);
  if (!areas.length) { toast('该项目暂无可用的 3D 模型'); return; }
  const a = areas.find(x => x.id === areaOverride) || areas[0];
  const installed = state.cum.installedByArea[a.id] || new Set();
  const md = await loadModelData(a.id);
  const restCount = Math.max(0, a.totalParts - installed.size);
  await open3DScene({
    area: a.id,
    mode: 'cum',
    title: `3D 累计已装 · ${projectCode} · ${a.id}`,
    note: `${a.pct.toFixed(1)}%`,
    legend: '',
    candidateIds: new Set(), formalIds: installed, conflictIds: new Set(),
    chips: areas.map(x => x.id), restCount,
    foot: `已装 ${a.installedCount}/${a.totalParts} 件 · ${a.doneTon.toFixed(2)} / ${a.planTon.toFixed(2)} t（${a.pct.toFixed(1)}%）；拖动旋转，滚轮/双指缩放，点击构件看详情。`,
    context: { kind: 'cum', project: projectCode }
  });
}

/* ---------- 管理端版本检查与更新提示 ---------- */
let orgUpdateRemote = '';
function verNum(v) { const m = String(v || '').replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0); return (m[0] || 0) * 1000000 + (m[1] || 0) * 1000 + (m[2] || 0); }
function showOrgUpdateBar(remote) {
  const bar = $('#orgUpdateBar'); if (!bar) return;
  orgUpdateRemote = remote || '';
  $('#orgUpdateText').textContent = `发现新版本 ${remote}（当前 ${ADMIN_VERSION}）`;
  bar.hidden = false;
}
function hideOrgUpdateBar() { const bar = $('#orgUpdateBar'); if (bar) bar.hidden = true; }
async function checkOrgUpdate(manual = false) {
  const st = $('#orgUpdateStatus');
  if (manual && st) st.textContent = '正在检查更新…';
  try {
    const res = await fetch(`./version.json?_=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('无法读取版本信息');
    const j = await res.json();
    const remote = String(j.version || '').trim();
    if (!remote) throw new Error('版本号为空');
    if (verNum(remote) > verNum(ADMIN_VERSION)) {
      if (manual && st) st.textContent = `发现新版本 ${remote}`;
      showOrgUpdateBar(remote);
      return { hasUpdate: true, version: remote };
    }
    hideOrgUpdateBar();
    if (manual && st) st.textContent = `已是最新版本 ${ADMIN_VERSION}`;
    if (manual) toast('已是最新版本');
    return { hasUpdate: false, version: remote };
  } catch (e) {
    if (manual && st) st.textContent = '检查更新失败：' + (e.message || e);
    if (manual) toast('检查更新失败，请检查网络后重试');
    return { hasUpdate: false, error: String(e) };
  }
}
async function applyOrgUpdate() {
  toast('正在更新到新版本…');
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        try { if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
        try { await reg.update(); } catch (e) {}
      }
    }
  } catch (e) {}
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
  } catch (e) { location.reload(); }
}
function initOrgUpdate() {
  const vEl = $('#orgSetVersion'); if (vEl) vEl.textContent = ADMIN_VERSION;
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => { try { reg.update(); } catch (e) {} }).catch(() => {});
    }
  } catch (e) {}
  const run = () => { checkOrgUpdate(false).catch(() => {}); };
  setTimeout(run, 600);
  window.addEventListener('focus', run);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  window.addEventListener('online', run);
  let last = 0;
  setInterval(() => { const now = Date.now(); if (!document.hidden && now - last > 600000) { last = now; run(); } }, 60000);
}

/* ---------- 设置 ---------- */
async function changeOrgPassword() {
  const oldPass = $('#orgPassOld').value, p1 = $('#orgPassNew').value, p2 = $('#orgPassNew2').value;
  if (!oldPass) return toast('请输入当前密码');
  if (!p1 || p1.length < 6) return toast('新密码至少 6 位');
  if (p1 !== p2) return toast('两次新密码输入不一致');
  try {
    // 验证旧密码：先用登录接口验证一次（不改变 session）
    await api('/api/org/login', { method: 'POST', body: { username: state.username, password: oldPass } });
    await api('/api/org/password', { method: 'POST', body: { oldPassword: oldPass, newPassword: p1 } });
    $('#orgPassOld').value = ''; $('#orgPassNew').value = ''; $('#orgPassNew2').value = '';
    toast('密码已修改，下次登录请用新密码');
  } catch (e) { toast(e.message || '修改失败'); }
}

/* ---------- 事件绑定 ---------- */
function bindEvents() {
  $('#orgLoginForm').addEventListener('submit', doLogin);
  $('#orgLogoutBtn').onclick = doLogout;
  $('#orgNav') && ($('#orgNav').onclick = () => {});
  $$('.org-tab').forEach(b => b.onclick = () => showTab(b.dataset.orgTab || 'overview'));
  $('#orgOverviewRefresh').onclick = async () => { try { state.cum.loadedAt = 0; await refreshOverview(true); await loadCumulative(true); renderOverview(); } catch (e) { toast(e.message); } };
  $('#orgCumRefresh').onclick = () => { loadCumulative(true).catch(e => toast(e.message)); };
  // 通用委托：卡片/行内按钮
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-org-act]');
    if (!btn) return;
    const act = btn.dataset.orgAct; const code = btn.dataset.code || '';
    if (act === 'edit-project') { showTab('projects'); openProjectEditor(code); }
    else if (act === 'review-project') { state.reviewProject = code; state.reviewTeam = ''; state.reviewStatus = 'pending'; showTab('review'); }
    else if (act === 'records-project') { state.recProject = code; state.recTeam = ''; state.recSearch = ''; showTab('records'); }
    else if (act === 'go-teams') showTab('teams');
    else if (act === 'edit-team') { showTab('teams'); openTeamEditor(code); }
    else if (act === 'new-team-project') { showTab('teams'); openTeamEditor('', code); }
    else if (act === 'review-team') { state.reviewProject = ''; state.reviewTeam = code; state.reviewStatus = 'pending'; showTab('review'); }
    else if (act === 'approve') approveRecord(btn.dataset.team, btn.dataset.id, btn.dataset.ver);
    else if (act === 'reject') rejectRecord(btn.dataset.team, btn.dataset.id, btn.dataset.ver);
    else if (act === 'rec-3d') {
      const source = btn.dataset.source === 'records' ? (state.recRecords || []) : (state.reviewRecords || []);
      const rec = source.find(r => r.teamCode === btn.dataset.team && String(r.recordId) === String(btn.dataset.id));
      if (rec) openReview3D(rec);
    }
    else if (act === 'cum-3d') openCumulative3D(btn.dataset.project, btn.dataset.area);
  });
  // 项目
  $('#orgNewProjectBtn').onclick = () => openProjectEditor(null);
  $('#orgProjSaveBtn').onclick = saveProject;
  $('#orgProjCancelBtn').onclick = closeProjectEditor;
  $('#orgProjCloseBtn').onclick = closeProjectEditor;
  $('#orgProjDeleteBtn').onclick = deleteProject;
  // 队
  $('#orgNewTeamBtn').onclick = () => openTeamEditor(null);
  $('#orgTeamSaveBtn').onclick = saveTeam;
  $('#orgTeamCancelBtn').onclick = closeTeamEditor;
  $('#orgTeamCloseBtn').onclick = closeTeamEditor;
  $('#orgTeamDeleteBtn').onclick = deleteTeam;
  // 审核筛选
  $('#orgReviewProject').onchange = e => { state.reviewProject = e.target.value; loadReview(); };
  $('#orgReviewTeam').onchange = e => { state.reviewTeam = e.target.value; loadReview(); };
  $('#orgReviewStatus').onchange = e => { state.reviewStatus = e.target.value; loadReview(); };
  $('#orgReviewRefreshBtn').onclick = () => loadReview();
  // 台账筛选
  $('#orgRecProject').onchange = e => { state.recProject = e.target.value; loadRecords(); };
  $('#orgRecTeam').onchange = e => { state.recTeam = e.target.value; loadRecords(); };
  $('#orgRecSearch').oninput = e => { state.recSearch = e.target.value; renderRecords(); };
  $('#orgRecRefreshBtn').onclick = () => loadRecords();
  // 设置
  $('#orgPassSaveBtn').onclick = changeOrgPassword;
  $('#orgCheckUpdateBtn').onclick = () => { checkOrgUpdate(true); };
  $('#orgUpdateNow').onclick = applyOrgUpdate;
  $('#orgUpdateLater').onclick = hideOrgUpdateBar;
  // 3D 选件式查看
  $('#org3dCloseBtn').onclick = close3D;
  $('#org3dReset').onclick = reset3DView;
  $('#org3dZoomIn').onclick = () => { if (viewer) { viewer.radius = Math.max(viewer.minR, viewer.radius * 0.82); draw3D(); } };
  $('#org3dZoomOut').onclick = () => { if (viewer) { viewer.radius = Math.min(viewer.maxR || 2000000, viewer.radius * 1.22); draw3D(); } };
  $('#org3dFilters').addEventListener('click', e => {
    const b = e.target.closest('[data-3d-filter]'); if (!b) return; apply3DFilter(b.getAttribute('data-3d-filter') || 'all');
  });
  $('#org3dConflicts').addEventListener('click', e => {
    const b = e.target.closest('[data-3d-conflict]'); if (!b) return; focus3DPart(b.getAttribute('data-3d-conflict'), true);
  });
  $('#org3dDetail').addEventListener('click', e => {
    if (e.target.closest('[data-3d-close-detail]')) { hide3DDetail(); return; }
    const b = e.target.closest('[data-3d-locate]'); if (!b) return; focus3DPart(b.getAttribute('data-3d-locate'), true);
  });
  $('#org3dAreas').addEventListener('click', e => {
    const b = e.target.closest('[data-3d-area]'); if (!b || !state.cur3D) return;
    const area = b.getAttribute('data-3d-area') || b.dataset.area;
    if (state.cur3D.kind === 'review') openReview3D(state.cur3D.rec, area);
    else if (state.cur3D.kind === 'cum') openCumulative3D(state.cur3D.project, area);
  });
  setupPointerRotate($('#org3dCanvas'));
  window.addEventListener('resize', () => { if (viewer) draw3D(); });
  bindDialog();
}

async function init() {
  OrgAreaAudit.init({
    projects: () => state.overview && state.overview.projects || [],
    unassigned: () => state.overview && state.overview.unassignedTeams || [],
    formal: fetchFormalRecords, api, ask: askDialog, toast,
    changed: async () => { state.cum.loadedAt = 0; try { await refreshOverview(false); } catch (e) {} },
    goReview: () => { state.reviewProject = ''; state.reviewTeam = ''; state.reviewStatus = 'pending'; showTab('review'); }
  });
  state.server = '';
  try { state.server = localStorage.getItem(ORG_URL_KEY) || DEFAULT_SERVER; } catch (e) { state.server = DEFAULT_SERVER; }
  $('#orgServerUrl').value = state.server;
  bindEvents();
  try {
    const raw = localStorage.getItem(ORG_SESSION_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && s.token && s.username) {
        state.server = s.server || state.server; state.token = s.token; state.username = s.username;
        $('#orgServerUrl').value = state.server;
        try { await enterApp(); return; } catch (e) { orgLogoutLocal(); }
      }
    }
  } catch (e) {}
  orgLogoutLocal();
}
init();
initOrgUpdate();
