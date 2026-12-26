import { formalPage, submitCorrection, correctionHistory, correctionReviewStatement, correctionVersions } from './area-corrections.js';
// Cloudflare Worker + D1：606队施工日报 云端同步后端（v1.22.0：GPP 多项目/多队/项目部账号）
// 路由：
//   GET  /api/health
//   POST /api/team/check             { teamCode }
//   POST /api/admin/init             { teamCode, adminPassword, teamName }
//   POST /api/admin/login            headers: X-Team-Code, X-Admin-Password
//   POST /api/admin/password         headers + { newPassword }
//   POST /api/admin/team-code        headers + { newTeamCode }
//   POST /api/submit                 header: X-Team-Code + { deviceId, records:[{id,date,updatedAt,baseVersion,payload}] }
//   GET  /api/records?status=...      headers: X-Team-Code, X-Admin-Password（管理员：待审/已通过/已驳回/全部，含正式旧版与冲突）
//   POST /api/review                 headers + { recordId, version?, decision:'approve'|'reject', note?, allowConflicts? }
//   GET  /api/formal                 header: X-Team-Code（团队正式版缓存：只返回已通过版本）
//   POST /api/status                 header: X-Team-Code + { deviceId }（工人端查看自己的审核结果）
//   GET  /api/config                 header: X-Team-Code
//   PUT  /api/config                 headers + { config }
// 规则：已通过版本存 formal_records（唯一正式数据）；修改已通过日报会形成新的待审核版本，通过前正式版不变；
//       冲突：同一构件（3D part id）出现在其它已通过日报 = duplicate；基于旧正式版本提交 = stale。
// 说明：X-Team-Code / X-Admin-Password 的值由前端 encodeURIComponent 编码（可含中文）。

const MAX_BODY = 4 * 1024 * 1024;
const MAX_PAYLOAD = 512 * 1024;
const MAX_RECORDS_PER_SUBMIT = 50;
const PBKDF2_ITER = 60000;

function json(data, status, extra) {
  return new Response(JSON.stringify(data === undefined ? null : data), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {})
  });
}

function corsHeaders(env, request) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean);
  let allow = '';
  if (allowed.includes('*')) allow = '*';
  else if (origin && allowed.includes(origin)) allow = origin;
  const base = { 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Team-Code, X-Admin-Password, X-Team-Init-Key', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
  if (allow) base['Access-Control-Allow-Origin'] = allow;
  return base;
}

function respond(env, request, status, data) {
  return json(data, status, corsHeaders(env, request));
}

function httpError(status, code, message, extra) {
  const e = new Error(message || code);
  e.status = status;
  e.code = code;
  e.expose = true;
  if (extra) Object.assign(e, extra);
  return e;
}

// v1.21.0: creating a team requires the deployment-level init key (TEAM_INIT_KEY secret).
// If the env var is not configured, behave as before (local tests / legacy deployments).
function requireInitKey(env, request) {
  const expected = String(env.TEAM_INIT_KEY || '').trim();
  if (!expected) return;
  const got = decodeHeader(request, 'X-Team-Init-Key').trim();
  if (!got || got !== expected) {
    throw httpError(403, 'TEAM_INIT_LOCKED', '创建云端队伍需要建队密钥，请向技术部门索取');
  }
}

function decodeHeader(request, name) {
  const raw = request.headers.get(name) || '';
  try { return decodeURIComponent(raw); } catch (e) { return raw; }
}

function teamCodeFrom(request) { return String(decodeHeader(request, 'x-team-code') || '').trim(); }
function adminPasswordFrom(request) { return decodeHeader(request, 'x-admin-password') || ''; }

function validTeamCode(code) {
  const s = String(code || '').trim();
  if (!s || s.length < 2 || s.length > 40 || /\s/.test(s)) return null;
  return s;
}

function validPassword(pw) {
  const s = String(pw || '');
  if (s.length < 6 || s.length > 200) return null;
  return s;
}

function validRecordId(id) {
  const s = String(id || '').trim();
  if (!s || s.length > 120) return null;
  return s;
}

function validDate(d) {
  const s = String(d || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s;
}

function toHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iter = parseInt(parts[1], 10);
  if (!Number.isFinite(iter) || iter < 1000 || iter > 1000000) return false;
  let salt;
  try { salt = fromHex(parts[2]); } catch (e) { return false; }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password || '')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, key, 256);
  const got = toHex(new Uint8Array(bits));
  if (got.length !== parts[3].length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ parts[3].charCodeAt(i);
  return diff === 0;
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw httpError(413, 'BODY_TOO_LARGE', '请求内容过大');
  if (!text || !text.trim()) return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('bad');
    return v;
  } catch (e) {
    throw httpError(400, 'BAD_JSON', '请求格式不正确');
  }
}

async function getTeam(env, teamCode) {
  if (!teamCode) return null;
  try {
    return await env.DB.prepare('SELECT team_code, team_name, admin_hash, config_json, config_updated_at, project_code, team_config_json, team_config_updated_at, created_at, updated_at FROM teams WHERE team_code = ?').bind(teamCode).first();
  } catch (e) {
    throw httpError(500, 'DB_ERROR', '云端数据库不可用，请稍后再试');
  }
}

async function requireTeam(request, env) {
  const code = teamCodeFrom(request);
  if (!code) throw httpError(401, 'TEAM_REQUIRED', '缺少团队码');
  const team = await getTeam(env, code);
  if (!team) throw httpError(404, 'TEAM_NOT_FOUND', '团队码不存在，请核对团队码');
  return team;
}

async function requireAdmin(request, env) {
  const team = await requireTeam(request, env);
  const pass = adminPasswordFrom(request);
  if (!pass) throw httpError(401, 'ADMIN_PASSWORD_REQUIRED', '缺少云端管理口令');
  const ok = await verifyPassword(pass, team.admin_hash);
  if (!ok) throw httpError(401, 'BAD_ADMIN_PASSWORD', '云端管理口令不正确');
  return team;
}

function teamPublic(team) {
  return {
    teamCode: team.team_code,
    teamName: team.team_name || '',
    projectCode: projectCodesOf(team)[0] || '',
    projectCodes: projectCodesOf(team),
    hasConfig: !!team.config_json,
    configUpdatedAt: team.config_updated_at || ''
  };
}

function orgTokenFrom(request) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : '';
}

async function requireOrg(request, env) {
  const token = orgTokenFrom(request);
  if (!token) throw httpError(401, 'ORG_LOGIN_REQUIRED', '请先登录项目部账号');
  let row = null;
  try {
    row = await env.DB.prepare('SELECT token, username, expires_at FROM org_sessions WHERE token = ?').bind(token).first();
  } catch (e) {
    throw httpError(500, 'DB_ERROR', '云端数据库不可用，请稍后再试');
  }
  if (!row) throw httpError(401, 'ORG_LOGIN_REQUIRED', '登录已失效，请重新登录');
  if (Date.parse(row.expires_at || '') < Date.now()) {
    try { await env.DB.prepare('DELETE FROM org_sessions WHERE token = ?').bind(token).run(); } catch (e) {}
    throw httpError(401, 'ORG_LOGIN_REQUIRED', '登录已过期，请重新登录');
  }
  return row;
}

async function verifyOrgLogin(env, username, password) {
  const name = String(username || '').trim();
  if (!name || !password) return false;
  let acc = null;
  try {
    acc = await env.DB.prepare('SELECT username, pass_hash FROM org_accounts WHERE username = ?').bind(name).first();
  } catch (e) {
    // 旧库尚未建 org_accounts 表时回退到环境变量账号
    acc = null;
  }
  if (acc) return await verifyPassword(password, acc.pass_hash);
  const du = String(env.ORG_ADMIN_USER || '').trim();
  const dp = String(env.ORG_ADMIN_PASS || '');
  return !!(du && dp && name === du && password === dp);
}

async function orgBuildConfig(env, team) {
  let legacy = safeJson(team.config_json, {});
  if (!legacy || typeof legacy !== 'object') legacy = {};
  const codes = projectCodesOf(team);
  const projectList = [];
  const cfgList = [];
  for (const code of codes) {
    try {
      const p = await env.DB.prepare('SELECT * FROM projects WHERE code = ?').bind(code).first();
      if (p) { projectList.push(p); cfgList.push(p); }
    } catch (e) { /* ignore */ }
  }
  let project = projectList[0] || null;
  const projectCfg = {};
  if (projectList.length) {
    for (const p of projectList) {
      const pc = safeJson(p.config_json, {});
      if (!pc || typeof pc !== 'object') continue;
      const prevAreas = Array.isArray(projectCfg.areas) ? projectCfg.areas : [];
      const addAreas = Array.isArray(pc.areas) ? pc.areas.filter(a => a && !prevAreas.some(x => x && x.id === a.id)) : [];
      projectCfg.areas = prevAreas.concat(addAreas);
      projectCfg.gridLayouts = Object.assign({}, projectCfg.gridLayouts || {}, pc.gridLayouts || {});
      projectCfg.gridAxes = Object.assign({}, projectCfg.gridAxes || {}, pc.gridAxes || {});
      projectCfg.areaPresets = [...new Set([...(projectCfg.areaPresets || []), ...(Array.isArray(pc.areaPresets) ? pc.areaPresets : [])])];
      for (const k of Object.keys(pc)) {
        if (['areas', 'gridLayouts', 'gridAxes', 'areaPresets', 'defaultArea', 'projectKey', 'projectKeys'].includes(k)) continue;
        if (projectCfg[k] === undefined) projectCfg[k] = pc[k];
      }
    }
    projectCfg.projectKey = codes[0] || (project && project.code) || '';
    projectCfg.projectKeys = codes.slice();
    if (!projectCfg.defaultArea) {
      const firstArea = Array.isArray(projectCfg.areas) && projectCfg.areas[0] ? projectCfg.areas[0].id : '';
      projectCfg.defaultArea = (projectList[0] && safeJson(projectList[0].config_json, {}).defaultArea) || firstArea;
    }
  }
  let teamCfg = safeJson(team.team_config_json, {});
  if (!teamCfg || typeof teamCfg !== 'object') teamCfg = {};
  const merged = Object.assign({}, projectCfg, legacy, teamCfg);
  if (codes.length) { merged.projectKey = codes[0]; merged.projectKeys = codes.slice(); }
  const updatedAt = [team.config_updated_at, team.team_config_updated_at]
    .concat(projectList.map(p => p.config_updated_at || '')).filter(Boolean).sort().pop() || '';
  return { merged, project, projectCfg, teamCfg, legacy, updatedAt };
}

function validProjectCode(code) {
  const c = String(code || '').trim();
  return /^[A-Za-z0-9][A-Za-z0-9_\-]{0,39}$/.test(c) ? c : '';
}

// v1.28.0: 一个施工队可挂多个项目/管线；project_code 列存逗号分隔的项目编码，首项为默认项目
function projectCodesOf(team) {
  return [...new Set(String((team && team.project_code) || '').split(',').map(x => validProjectCode(x)).filter(Boolean))];
}
function serializeProjectCodes(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(x => validProjectCode(x)).filter(Boolean))].join(',');
}

function sanitizeTeamConfig(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'BAD_TEAM_CONFIG', '队级配置格式不正确');
  const out = {};
  if (Array.isArray(body.workerNames)) {
    out.workerNames = [...new Set(body.workerNames.map(x => String(x || '').trim()).filter(Boolean))].slice(0, 200).map(x => x.slice(0, 40));
  }
  if (Array.isArray(body.machineCatalog)) {
    out.machineCatalog = body.machineCatalog.filter(x => x && typeof x === 'object' && String(x.name || '').trim()).slice(0, 80).map(x => ({
      name: String(x.name || '').trim().slice(0, 40),
      unit: String(x.unit || '台').trim().slice(0, 10) || '台',
      defaultHours: Math.max(0, Math.min(24, Number(x.defaultHours) || 8))
    }));
  }
  return out;
}

async function orgTeamRecords(env, team, wantStatus, since) {
  const formalRows = await loadFormalRows(env, team.team_code);
  const subRows = await loadSubmissionRows(env, team.team_code);
  const formalMap = new Map();
  for (const f of formalRows) formalMap.set(String(f.record_id), f);
  const counts = { pending: 0, approved: 0, rejected: 0 };
  const all = [];
  for (const row of subRows) {
    if (since && !(String(row.uploaded_at || '') > since)) continue;
    const rid = String(row.record_id || '');
    const formal = formalMap.get(rid) || null;
    const formalVersion = rowVersion(formal);
    let payload = safeJson(row.payload_json, null);
    if (!payload) continue;
    const st = (row.status === 'approved' || row.status === 'rejected') ? row.status : 'pending';
    if (st === 'approved' && formal) payload = safeJson(formal.payload_json, payload) || payload;
    const payloadDate = validDate(payload.date) || row.date;
    const conflicts = st === 'pending'
      ? detectConflicts(payload, payloadDate, rid, formalRows, rowBaseVersion(row), formalVersion)
      : rowConflicts(row);
    counts[st]++;
    all.push({
      recordId: rid, date: payloadDate, payload,
      updatedAt: Number(row.client_updated_at) || 0, uploadedAt: row.uploaded_at || '', deviceId: row.device_id || '',
      status: st, reviewedAt: row.reviewed_at || '', reviewNote: row.review_note || '',
      version: st === 'approved' && formal ? rowVersion(formal) : rowVersion(row),
      baseVersion: rowBaseVersion(row), formalVersion, conflicts,
      formalPayload: formal ? safeJson(formal.payload_json, null) : null,
      teamCode: team.team_code, teamName: team.team_name || '', projectCode: team.project_code || ''
    });
  }
  const records = (wantStatus && wantStatus !== 'all' && ['pending', 'approved', 'rejected'].includes(wantStatus))
    ? all.filter(r => r.status === wantStatus) : all;
  return { records, counts };
}

function safeJson(text, fallback) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

async function loadFormalRows(env, teamCode) {
  let res;
  try {
    res = await env.DB.prepare('SELECT * FROM formal_records WHERE team_code = ? ORDER BY date ASC, record_id ASC LIMIT 2000').bind(teamCode).all();
  } catch (e) {
    throw httpError(500, 'DB_ERROR', '读取云端正式版失败，请稍后再试');
  }
  return (res && Array.isArray(res.results)) ? res.results : [];
}

async function loadSubmissionRows(env, teamCode) {
  let res;
  try {
    res = await env.DB.prepare('SELECT * FROM submissions WHERE team_code = ? ORDER BY uploaded_at ASC, record_id ASC LIMIT 2000').bind(teamCode).all();
  } catch (e) {
    throw httpError(500, 'DB_ERROR', '读取云端日报失败，请稍后再试');
  }
  return (res && Array.isArray(res.results)) ? res.results : [];
}

function rowVersion(row) { const n = Number(row && row.version); return Number.isFinite(n) ? n : 0; }
function rowBaseVersion(row) { const n = Number(row && row.base_version); return Number.isFinite(n) ? n : 0; }
function rowConflicts(row) { const v = safeJson(row && row.conflicts_json, []); return Array.isArray(v) ? v : []; }

// 正式数据冲突检测：构件编号(part id)在不同模型/工段之间会重复（例如 M1 的 908488 与 M2 的 908488），
// 不能只凭 id 判重；必须同时对照 areaId（旧记录没有 areaId 时用该记录唯一的 works areaId 推定），
// 再以 mark/spec 兜底校验，避免跨工段误报 duplicate。工作量编号（works.codes）不判冲突。
function detectConflicts(payload, date, recordId, formalRows, baseVersion, formalVersion) {
  const conflicts = [];
  const p = payload && typeof payload === 'object' ? payload : {};
  if (formalVersion > 0 && Number(baseVersion) < formalVersion) {
    conflicts.push({ type: 'stale', formalVersion, baseVersion: Number(baseVersion) || 0 });
  }
  const parts = Array.isArray(p.parts) ? p.parts : [];
  const ids = [];
  const seen = new Set();
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    const id = String(part.id || '').trim();
    const mark = String(part.mark || '').trim(), spec = String(part.spec || '').trim(), areaId = String(part.areaId || '').trim();
    const key = JSON.stringify([id, areaId, mark, spec]);
    if (!id || seen.has(key)) continue;
    seen.add(key);
    ids.push({ id, mark, spec, areaId });
  }
  if (ids.length) {
    const byId = new Map();
    for (const f of (formalRows || [])) {
      if (!f || String(f.record_id) === String(recordId)) continue;
      const fp = safeJson(f.payload_json, null);
      if (!fp || !Array.isArray(fp.parts)) continue;
      const fpAreas = new Set();
      for (const part of fp.parts) {
        if (!part || typeof part !== 'object') continue;
        const a = String(part.areaId || '').trim();
        if (a) fpAreas.add(a);
      }
      for (const w of (Array.isArray(fp.works) ? fp.works : [])) {
        const a = String((w && w.areaId) || '').trim();
        if (a) fpAreas.add(a);
      }
      const legacyArea = fpAreas.size === 1 ? [...fpAreas][0] : '';
      for (const part of fp.parts) {
        if (!part || typeof part !== 'object') continue;
        const id = String(part.id || '').trim();
        if (!id) continue;
        if (!byId.has(id)) byId.set(id, []);
        byId.get(id).push({
          date: String(f.date || fp.date || ''),
          recordId: String(f.record_id || ''),
          areaId: String(part.areaId || legacyArea || '').trim(),
          mark: String(part.mark || '').trim(),
          spec: String(part.spec || '').trim()
        });
      }
    }
    for (const it of ids) {
      const hits = byId.get(it.id);
      if (!hits) continue;
      for (const h of hits.slice(0, 6)) {
        if (it.areaId && h.areaId && it.areaId !== h.areaId) continue;
        // 至少一方缺 areaId 时按 mark/spec 再核对，避免同号不同件误判
        if (!it.areaId || !h.areaId) {
          if ((it.mark || h.mark) && it.mark !== h.mark) continue;
          if ((it.spec || h.spec) && it.spec !== h.spec) continue;
        }
        conflicts.push({ type: 'duplicate', kind: 'part', key: it.id, mark: it.mark, spec: it.spec, date: h.date, recordId: h.recordId });
      }
    }
  }
  return conflicts;
}

function syncStale(conflicts, formalVersion, baseVersion) {
  const out = (conflicts || []).filter(c => c && c.type !== 'stale');
  if (formalVersion > 0 && Number(baseVersion) < formalVersion) {
    out.unshift({ type: 'stale', formalVersion, baseVersion: Number(baseVersion) || 0 });
  }
  return out;
}

async function reviewSubmission(env, team, body) {
  const rid = validRecordId(body.recordId), decision = String(body.decision || '').trim().toLowerCase();
  if (!rid) throw httpError(400, 'BAD_RECORD_ID', '缺少日报编号');
  if (decision !== 'approve' && decision !== 'reject') throw httpError(400, 'BAD_DECISION', '审核操作无效');
  const formal = await env.DB.prepare('SELECT * FROM formal_records WHERE team_code = ? AND record_id = ?').bind(team.team_code, rid).first();
  const row = await env.DB.prepare('SELECT * FROM submissions WHERE team_code = ? AND record_id = ?').bind(team.team_code, rid).first();
  if (!row) throw httpError(404, 'RECORD_NOT_FOUND', '该日报不在云端');
  const formalVersion = rowVersion(formal), version = rowVersion(row);
  if ((body.version != null && Number(body.version) !== version) || (row.status !== 'pending' && !(decision === 'approve' && row.status === 'approved' && formalVersion === version)))
    throw httpError(409, 'STALE_REVIEW', '这条日报已有变化，请刷新后再审核', { version, formalVersion });
  const note = String(body.note || '').trim().slice(0, 300), now = new Date().toISOString();
  if (decision === 'approve' && row.status === 'approved' && formalVersion === version)
    return { ok: true, recordId: rid, status: 'approved', version, formalVersion, unchanged: true };
  if (decision === 'reject') {
    const update = env.DB.prepare("UPDATE submissions SET status = 'rejected', reviewed_at = ?, review_note = ? WHERE team_code = ? AND record_id = ? AND version = ? AND status = 'pending'")
      .bind(now, note, team.team_code, rid, version);
    const result = await env.DB.batch([update, correctionReviewStatement(env, team.team_code, rid, version, 'rejected', now)]);
    if (!result[0].meta.changes) throw httpError(409, 'STALE_REVIEW', '日报已变化，请刷新后再审核');
    return { ok: true, recordId: rid, status: 'rejected', reviewedAt: now, reviewNote: note, version, formalVersion };
  }
  const payload = safeJson(row.payload_json, null);
  if (!payload) throw httpError(400, 'BAD_RECORD', '日报内容无法解析');
  const date = validDate(payload.date) || row.date;
  const formalRows = await loadFormalRows(env, team.team_code);
  const conflicts = detectConflicts(payload, date, rid, formalRows, rowBaseVersion(row), formalVersion);
  if (conflicts.some(c => c.type === 'stale') || version <= formalVersion)
    throw httpError(409, 'STALE_DATA', '正式版已变化，请刷新后重新核对', { conflicts, version, formalVersion });
  if (conflicts.length && body.allowConflicts !== true)
    throw httpError(409, 'REVIEW_CONFLICTS', '存在重复构件，请核对后确认', { conflicts, version, formalVersion });
  const saveFormal = env.DB.prepare(
    'INSERT INTO formal_records (team_code, record_id, date, payload_json, version, approved_at) ' +
    "SELECT team_code, record_id, ?, payload_json, version, ? FROM submissions WHERE team_code = ? AND record_id = ? AND version = ? AND status = 'pending' " +
    'AND COALESCE((SELECT version FROM formal_records WHERE team_code = ? AND record_id = ?), 0) = ? ' +
    'ON CONFLICT(team_code, record_id) DO UPDATE SET date = excluded.date, payload_json = excluded.payload_json, version = excluded.version, approved_at = excluded.approved_at'
  ).bind(date, now, team.team_code, rid, version, team.team_code, rid, formalVersion);
  const saveReview = env.DB.prepare(
    "UPDATE submissions SET status = 'approved', reviewed_at = ?, review_note = ?, conflicts_json = ? WHERE team_code = ? AND record_id = ? AND version = ? AND status = 'pending' " +
    'AND EXISTS (SELECT 1 FROM formal_records WHERE team_code = ? AND record_id = ? AND version = ? AND approved_at = ?)'
  ).bind(now, note, JSON.stringify(conflicts), team.team_code, rid, version, team.team_code, rid, version, now);
  const result = await env.DB.batch([saveFormal, saveReview, correctionReviewStatement(env, team.team_code, rid, version, 'approved', now)]);
  if (!result[0].meta.changes || !result[1].meta.changes) throw httpError(409, 'STALE_REVIEW', '日报已变化，请刷新后再审核');
  return { ok: true, recordId: rid, status: 'approved', reviewedAt: now, reviewNote: note, version, formalVersion: version, conflicts };
}

async function handle(request, env, path) {
  const method = request.method.toUpperCase();

  if (path === '/api/health' && method === 'GET') {
    return respond(env, request, 200, { ok: true, service: 'workload-cloud', version: 3, time: new Date().toISOString() });
  }

  if (path === '/api/team/check' && method === 'POST') {
    const body = await readJson(request);
    const code = validTeamCode(body.teamCode);
    if (!code) throw httpError(400, 'BAD_TEAM_CODE', '团队码长度需为 2–40 位且不能含空格');
    const team = await getTeam(env, code);
    if (!team) throw httpError(404, 'TEAM_NOT_FOUND', '团队码不存在，请核对后重试');
    const built = await orgBuildConfig(env, team);
    return respond(env, request, 200, Object.assign({ ok: true }, teamPublic(team), {
      hasConfig: Object.keys(built.merged).length > 0,
      config: Object.keys(built.merged).length > 0 ? built.merged : null,
      configUpdatedAt: built.updatedAt,
      projectName: built.project ? built.project.name : '',
      teamConfig: built.teamCfg,
      teamConfigUpdatedAt: team.team_config_updated_at || '',
      projectConfig: built.projectCfg,
      projectConfigUpdatedAt: built.project ? (built.project.config_updated_at || '') : ''
    }));
  }

  if (path === '/api/team/config' && method === 'GET') {
    const team = await requireTeam(request, env);
    const cfg = safeJson(team.team_config_json, null);
    return respond(env, request, 200, { ok: true, teamCode: team.team_code, teamName: team.team_name || '', projectCode: projectCodesOf(team)[0] || '', projectCodes: projectCodesOf(team), config: cfg, updatedAt: team.team_config_updated_at || '' });
  }

  if (path === '/api/team/config' && method === 'PUT') {
    const team = await requireTeam(request, env);
    const body = await readJson(request);
    const cfg = sanitizeTeamConfig(body.config || body);
    const jsonText = JSON.stringify(cfg);
    if (jsonText.length > MAX_PAYLOAD) throw httpError(413, 'CONFIG_TOO_LARGE', '队级配置过大');
    const now = new Date().toISOString();
    try {
      await env.DB.prepare('UPDATE teams SET team_config_json = ?, team_config_updated_at = ?, updated_at = ? WHERE team_code = ?').bind(jsonText, now, now, team.team_code).run();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '保存队级配置失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, updatedAt: now });
  }

  if (path === '/api/admin/init' && method === 'POST') {
    requireInitKey(env, request);
    const body = await readJson(request);
    const code = validTeamCode(body.teamCode);
    const pw = validPassword(body.adminPassword);
    const name = String(body.teamName || '').trim().slice(0, 80) || `${code}队`;
    if (!code) throw httpError(400, 'BAD_TEAM_CODE', '团队码长度需为 2–40 位且不能含空格');
    if (!pw) throw httpError(400, 'BAD_PASSWORD', '管理口令至少 6 位');
    const existing = await getTeam(env, code);
    if (existing) throw httpError(409, 'TEAM_EXISTS', '该团队码已存在，请直接登录；如需更换团队码请登录后修改');
    const hash = await hashPassword(pw);
    const now = new Date().toISOString();
    try {
      await env.DB.prepare('INSERT INTO teams (team_code, team_name, admin_hash, config_json, config_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(code, name, hash, '', '', now, now).run();
    } catch (e) {
      throw httpError(409, 'TEAM_EXISTS', '该团队码已存在，请直接登录');
    }
    return respond(env, request, 200, { ok: true, teamCode: code, teamName: name, created: true });
  }

  if (path === '/api/admin/login' && method === 'POST') {
    const team = await requireAdmin(request, env);
    return respond(env, request, 200, Object.assign({ ok: true }, teamPublic(team)));
  }

  if (path === '/api/admin/password' && method === 'POST') {
    const team = await requireAdmin(request, env);
    const body = await readJson(request);
    const pw = validPassword(body.newPassword);
    if (!pw) throw httpError(400, 'BAD_PASSWORD', '新管理口令至少 6 位');
    const hash = await hashPassword(pw);
    try {
      await env.DB.prepare('UPDATE teams SET admin_hash = ?, updated_at = ? WHERE team_code = ?').bind(hash, new Date().toISOString(), team.team_code).run();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '修改口令失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true });
  }

  if (path === '/api/admin/team-code' && method === 'POST') {
    const team = await requireAdmin(request, env);
    const body = await readJson(request);
    const newCode = validTeamCode(body.newTeamCode);
    if (!newCode) throw httpError(400, 'BAD_TEAM_CODE', '新团队码长度需为 2–40 位且不能含空格');
    if (newCode === team.team_code) throw httpError(400, 'SAME_TEAM_CODE', '新团队码与当前团队码相同');
    const exists = await getTeam(env, newCode);
    if (exists) throw httpError(409, 'TEAM_EXISTS', '新团队码已被占用，请换一个');
    const now = new Date().toISOString();
    try {
      await env.DB.batch([
        env.DB.prepare('UPDATE teams SET team_code = ?, updated_at = ? WHERE team_code = ?').bind(newCode, now, team.team_code),
        env.DB.prepare('UPDATE submissions SET team_code = ? WHERE team_code = ?').bind(newCode, team.team_code),
        env.DB.prepare('UPDATE formal_records SET team_code = ? WHERE team_code = ?').bind(newCode, team.team_code),
        env.DB.prepare('UPDATE area_corrections SET team_code = ? WHERE team_code = ?').bind(newCode, team.team_code)
      ]);
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '更换团队码失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, teamCode: newCode });
  }

  if (path === '/api/submit' && method === 'POST') {
    const team = await requireTeam(request, env);
    const body = await readJson(request);
    const list = Array.isArray(body.records) ? body.records : (body.record ? [body.record] : []);
    if (!list.length) throw httpError(400, 'NO_RECORDS', '没有要上传的日报');
    if (list.length > MAX_RECORDS_PER_SUBMIT) throw httpError(400, 'TOO_MANY_RECORDS', `一次最多上传 ${MAX_RECORDS_PER_SUBMIT} 条日报`);
    const deviceId = String(body.deviceId || '').slice(0, 80);
    const now = new Date().toISOString();
    const formalRows = await loadFormalRows(env, team.team_code);
    const formalMap = new Map();
    for (const f of formalRows) formalMap.set(String(f.record_id), f);
    const subRows = await loadSubmissionRows(env, team.team_code);
    const subMap = new Map();
    for (const s of subRows) subMap.set(String(s.record_id), s);
    const results = [];
    const stmts = [], writeResults = [];
    const pendingRows = (await env.DB.prepare("SELECT record_id, submission_version FROM area_corrections WHERE team_code = ? AND status = 'pending'").bind(team.team_code).all()).results || [];
    const pendingCorrections = new Map(pendingRows.map(r => [String(r.record_id), Number(r.submission_version)]));
    let skipped = 0;
    try {
      for (const item of list) {
        const rec = item && (item.payload || item.record || item);
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw httpError(400, 'BAD_RECORD', '日报数据格式不正确');
        const id = validRecordId((item && item.id) || rec.id);
        const date = validDate((item && item.date) || rec.date);
        if (!id || !date) throw httpError(400, 'BAD_RECORD', '日报缺少有效的编号或日期');
        const payloadJson = JSON.stringify(rec);
        if (payloadJson.length > MAX_PAYLOAD) throw httpError(413, 'RECORD_TOO_LARGE', '单条日报过大');
        const updatedAt = Number((item && item.updatedAt) != null ? item.updatedAt : (rec.updatedAt || 0));
        const cu = Number.isFinite(updatedAt) ? Math.trunc(updatedAt) : 0;
        const existing = subMap.get(id) || null;
        const formal = formalMap.get(id) || null;
        const formalVersion = rowVersion(formal);
        if (pendingCorrections.get(id) === rowVersion(existing)) {
          skipped++;
          results.push({ recordId: id, blocked: true, reason: '云端修正稿待审核，请先处理修正稿', version: rowVersion(existing), formalVersion });
          continue;
        }
        if (existing && existing.status === 'pending' && String(existing.device_id || '') !== deviceId) {
          skipped++;
          results.push({ recordId: id, blocked: true, reason: '其他设备已有待审修改，请先处理', version: rowVersion(existing), formalVersion });
          continue;
        }
        if (existing && cu < Number(existing.client_updated_at || 0)) {
          skipped++;
          results.push({ recordId: id, blocked: true, reason: '云端已有更新，请核对后重新提交', version: rowVersion(existing), formalVersion });
          continue;
        }
        if (existing && cu === Number(existing.client_updated_at || 0)) {
          skipped++;
          results.push({
            recordId: id, date, status: existing.status || 'pending', version: rowVersion(existing),
            baseVersion: rowBaseVersion(existing), formalVersion, conflicts: rowConflicts(existing), skipped: true
          });
          continue;
        }
        const baseVersion = (item && item.baseVersion !== undefined && item.baseVersion !== null)
          ? Math.max(0, Number(item.baseVersion) || 0) : formalVersion;
        const version = Math.max(Number(existing ? existing.version || 0 : 0), formalVersion) + 1;
        if (baseVersion < formalVersion) {
          skipped++;
          results.push({ recordId: id, blocked: true, reason: '正式版已更新，请先核对后重新提交', version: rowVersion(existing), formalVersion });
          continue;
        }
        const conflicts = detectConflicts(rec, date, id, formalRows, baseVersion, formalVersion);
        const conflictsJson = JSON.stringify(conflicts);
        if (!existing) {
          stmts.push(env.DB.prepare(
            'INSERT INTO submissions (team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note, version, base_version, conflicts_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          ).bind(team.team_code, id, date, payloadJson, cu, now, deviceId, 'pending', '', '', version, baseVersion, conflictsJson));
        } else {
          stmts.push(env.DB.prepare(
            'UPDATE submissions SET date = ?, payload_json = ?, client_updated_at = ?, uploaded_at = ?, device_id = ?, status = ?, reviewed_at = ?, review_note = ?, version = ?, base_version = ?, conflicts_json = ? WHERE team_code = ? AND record_id = ? AND version = ? ' +
            "AND NOT EXISTS (SELECT 1 FROM area_corrections WHERE team_code = ? AND record_id = ? AND status = 'pending')"
          ).bind(date, payloadJson, cu, now, deviceId, 'pending', '', '', version, baseVersion, conflictsJson, team.team_code, id, rowVersion(existing), team.team_code, id));
        }
        writeResults.push(results.length);
        subMap.set(id, { team_code: team.team_code, record_id: id, date, payload_json: payloadJson, client_updated_at: cu, uploaded_at: now, device_id: deviceId, status: 'pending', reviewed_at: '', review_note: '', version, base_version: baseVersion, conflicts_json: conflictsJson });
        results.push({ recordId: id, date, status: 'pending', version, baseVersion, formalVersion, conflicts });
      }
      if (stmts.length) {
        const written = await env.DB.batch(stmts);
        written.forEach((r, i) => {
          if (!r.meta.changes) {
            const item = results[writeResults[i]];
            results[writeResults[i]] = { recordId: item.recordId, blocked: true, reason: '云端版本已变化，请刷新后核对' };
            skipped++;
          }
        });
      }
    } catch (e) {
      if (e && e.expose) throw e;
      throw httpError(500, 'DB_ERROR', '上传失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, accepted: results.length, uploadedAt: now, results });
  }

  if (path === '/api/records' && method === 'GET') {
    const team = await requireAdmin(request, env);
    const url = new URL(request.url);
    const since = String(url.searchParams.get('since') || '').trim();
    const wantStatus = String(url.searchParams.get('status') || '').trim().toLowerCase();
    const formalRows = await loadFormalRows(env, team.team_code);
    const subRows = await loadSubmissionRows(env, team.team_code);
    const formalMap = new Map();
    for (const f of formalRows) formalMap.set(String(f.record_id), f);
    const counts = { pending: 0, approved: 0, rejected: 0 };
    const all = [];
    for (const row of subRows) {
      if (since && !(String(row.uploaded_at || '') > since)) continue;
      const rid = String(row.record_id || '');
      const formal = formalMap.get(rid) || null;
      const formalVersion = rowVersion(formal);
      let payload = safeJson(row.payload_json, null);
      if (!payload) continue;
      const st = (row.status === 'approved' || row.status === 'rejected') ? row.status : 'pending';
      let status = st;
      if (st === 'approved' && formal) {
        payload = safeJson(formal.payload_json, payload) || payload;
      }
      if (st === 'pending') {
        // 审核时正式版可能已变化：实时重算冲突，避免审核到过期信息
        payload = safeJson(row.payload_json, payload) || payload;
      }
      const payloadDate = validDate(payload.date) || row.date;
      const conflicts = st === 'pending'
        ? detectConflicts(payload, payloadDate, rid, formalRows, rowBaseVersion(row), formalVersion)
        : rowConflicts(row);
      if (status === 'pending') counts.pending++; else if (status === 'approved') counts.approved++; else counts.rejected++;
      all.push({
        recordId: rid,
        date: payloadDate,
        payload,
        updatedAt: Number(row.client_updated_at) || 0,
        uploadedAt: row.uploaded_at || '',
        deviceId: row.device_id || '',
        status,
        reviewedAt: row.reviewed_at || '',
        reviewNote: row.review_note || '',
        version: status === 'approved' && formal ? rowVersion(formal) : rowVersion(row),
        baseVersion: rowBaseVersion(row),
        formalVersion,
        conflicts,
        formalPayload: formal ? safeJson(formal.payload_json, null) : null
      });
    }
    const records = (wantStatus && wantStatus !== 'all' && ['pending', 'approved', 'rejected'].includes(wantStatus))
      ? all.filter(r => r.status === wantStatus) : all;
    return respond(env, request, 200, { ok: true, teamName: team.team_name || '', records, count: records.length, counts });
  }

  if (path === '/api/formal' && method === 'GET') {
    const team = await requireTeam(request, env);
    const formalRows = await loadFormalRows(env, team.team_code);
    const records = [];
    for (const f of formalRows) {
      const payload = safeJson(f.payload_json, null);
      if (!payload) continue;
      records.push({
        recordId: String(f.record_id || ''),
        date: validDate(payload.date) || String(f.date || ''),
        payload,
        version: rowVersion(f),
        approvedAt: f.approved_at || ''
      });
    }
    return respond(env, request, 200, { ok: true, teamName: team.team_name || '', records, count: records.length });
  }

  if (path === '/api/review' && method === 'POST') {
    const team = await requireAdmin(request, env);
    const body = await readJson(request);
    const r = await reviewSubmission(env, team, body);
    return respond(env, request, 200, r);
  }

  if (path === '/api/status' && method === 'POST') {
    const team = await requireTeam(request, env);
    const body = await readJson(request);
    const deviceId = String(body.deviceId || '').trim().slice(0, 80);
    if (!deviceId) throw httpError(400, 'DEVICE_REQUIRED', '缺少设备编号');
    const formalRows = await loadFormalRows(env, team.team_code);
    const formalMap = new Map();
    for (const f of formalRows) formalMap.set(String(f.record_id), f);
    const requested = Array.isArray(body.recordIds) ? [...new Set(body.recordIds.map(validRecordId).filter(Boolean))].slice(0, 200) : null;
    let subRows;
    if (requested) {
      subRows = requested.length ? (await env.DB.prepare(
        'SELECT * FROM submissions WHERE team_code = ? AND record_id IN (' + requested.map(() => '?').join(',') + ')'
      ).bind(team.team_code, ...requested).all()).results || [] : [];
    } else subRows = await loadSubmissionRows(env, team.team_code);
    const items = [];
    const correctionSet = await correctionVersions(env, team.team_code);
    for (const row of subRows) {
      if (!requested && String(row.device_id || '') !== deviceId) continue;
      const rid = String(row.record_id || '');
      const formal = formalMap.get(rid) || null;
      const formalVersion = rowVersion(formal);
      const st = (row.status === 'approved' || row.status === 'rejected') ? row.status : 'pending';
      let conflicts = rowConflicts(row);
      let payload = null;
      if (st === 'pending') {
        payload = safeJson(row.payload_json, null);
        if (payload) conflicts = detectConflicts(payload, validDate(payload.date) || row.date, rid, formalRows, rowBaseVersion(row), formalVersion);
      } else {
        const wantPayload = st === 'approved' && formal ? safeJson(formal.payload_json, null) : null;
        if (wantPayload) conflicts = detectConflicts(wantPayload, validDate(wantPayload.date) || row.date, rid, formalRows, rowBaseVersion(row), formalVersion - 1);
        else conflicts = [];
      }
      items.push({
        recordId: rid,
        date: row.date,
        status: st,
        reviewedAt: row.reviewed_at || '',
        reviewNote: row.review_note || '',
        updatedAt: Number(row.client_updated_at) || 0,
        uploadedAt: row.uploaded_at || '',
        isAreaCorrection: correctionSet.has(JSON.stringify([rid, rowVersion(row)])),
        isOtherDevice: String(row.device_id || '') !== deviceId,
        version: rowVersion(row),
        baseVersion: rowBaseVersion(row),
        formalVersion,
        conflicts
      });
    }
    const counts = { pending: 0, approved: 0, rejected: 0, conflicts: 0 };
    for (const it of items) {
      counts[it.status]++;
      if (it.status === 'pending' && it.conflicts && it.conflicts.length) counts.conflicts++;
    }
    return respond(env, request, 200, { ok: true, teamName: team.team_name || '', items, count: items.length, counts });
  }

  if (path === '/api/config' && method === 'GET') {
    const team = await requireTeam(request, env);
    let config = null;
    if (team.config_json) { try { config = JSON.parse(team.config_json); } catch (e) { config = null; } }
    return respond(env, request, 200, { ok: true, teamName: team.team_name || '', config, updatedAt: team.config_updated_at || '' });
  }

  if (path === '/api/config' && method === 'PUT') {
    const team = await requireAdmin(request, env);
    const body = await readJson(request);
    if (!body.config || typeof body.config !== 'object' || Array.isArray(body.config)) throw httpError(400, 'BAD_CONFIG', '配置内容格式不正确');
    const cfgJson = JSON.stringify(body.config);
    if (cfgJson.length > MAX_PAYLOAD) throw httpError(413, 'CONFIG_TOO_LARGE', '配置内容过大');
    const now = new Date().toISOString();
    try {
      await env.DB.prepare('UPDATE teams SET config_json = ?, config_updated_at = ?, updated_at = ? WHERE team_code = ?').bind(cfgJson, now, now, team.team_code).run();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '下发配置失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, updatedAt: now });
  }

  /* ===== v1.22.0 项目部（GPP）多项目 / 多队 / 账号 ===== */
  if (path === '/api/org/login' && method === 'POST') {
    const body = await readJson(request);
    const username = String(body.username || '').trim().slice(0, 60);
    const password = String(body.password || '');
    if (!username || !password) throw httpError(400, 'ORG_CREDENTIAL_REQUIRED', '请输入项目部账号和密码');
    const ok = await verifyOrgLogin(env, username, password);
    if (!ok) throw httpError(401, 'ORG_BAD_LOGIN', '账号或密码不正确');
    const token = toHex(crypto.getRandomValues(new Uint8Array(24)));
    const now = Date.now();
    const expires = new Date(now + 30 * 24 * 3600 * 1000).toISOString();
    try {
      await env.DB.prepare('INSERT INTO org_sessions (token, username, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(token, username, expires, new Date(now).toISOString()).run();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '登录失败，请检查数据库是否已升级到 v1.22');
    }
    return respond(env, request, 200, { ok: true, username, token, expiresAt: expires });
  }

  if (path === '/api/org/logout' && method === 'POST') {
    const token = orgTokenFrom(request);
    if (token) { try { await env.DB.prepare('DELETE FROM org_sessions WHERE token = ?').bind(token).run(); } catch (e) {} }
    return respond(env, request, 200, { ok: true });
  }

  if (path === '/api/org/password' && method === 'POST') {
    const org = await requireOrg(request, env);
    const body = await readJson(request);
    const pw = validPassword(body.newPassword);
    if (!pw) throw httpError(400, 'BAD_PASSWORD', '新密码至少 6 位');
    const hash = await hashPassword(pw);
    const now = new Date().toISOString();
    try {
      const existing = await env.DB.prepare('SELECT username FROM org_accounts WHERE username = ?').bind(org.username).first();
      if (existing) await env.DB.prepare('UPDATE org_accounts SET pass_hash = ?, updated_at = ? WHERE username = ?').bind(hash, now, org.username).run();
      else await env.DB.prepare('INSERT INTO org_accounts (username, pass_hash, created_at, updated_at) VALUES (?, ?, ?, ?)').bind(org.username, hash, now, now).run();
    } catch (e) { throw httpError(500, 'DB_ERROR', '修改密码失败'); }
    return respond(env, request, 200, { ok: true, passwordChanged: true });
  }

  if (path === '/api/org/overview' && method === 'GET') {
    await requireOrg(request, env);
    let projectRows = [], teamRows = [], pendingRows = [], formalRows = [];
    try {
      projectRows = (await env.DB.prepare('SELECT * FROM projects ORDER BY sort ASC, code ASC').all()).results || [];
      teamRows = (await env.DB.prepare('SELECT team_code, team_name, project_code, config_json, config_updated_at, team_config_json, team_config_updated_at, created_at, updated_at FROM teams ORDER BY project_code ASC, team_code ASC').all()).results || [];
      pendingRows = (await env.DB.prepare("SELECT team_code, COUNT(*) AS n FROM submissions WHERE status = 'pending' GROUP BY team_code").all()).results || [];
      formalRows = (await env.DB.prepare('SELECT team_code, COUNT(*) AS n FROM formal_records GROUP BY team_code').all()).results || [];
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '读取总览失败，请确认数据库已升级到 v1.22');
    }
    const pendMap = new Map(); for (const r of pendingRows) pendMap.set(String(r.team_code), Number(r.n) || 0);
    const formalMap = new Map(); for (const r of formalRows) formalMap.set(String(r.team_code), Number(r.n) || 0);
    const projects = projectRows.map(p => ({
      code: p.code, name: p.name, sort: p.sort || 0, config: safeJson(p.config_json, {}),
      configUpdatedAt: p.config_updated_at || '',
      teams: teamRows.filter(t => projectCodesOf(t).includes(p.code)).map(t => ({
        teamCode: t.team_code, teamName: t.team_name || '', projectCode: projectCodesOf(t)[0] || '', projectCodes: projectCodesOf(t),
        hasLegacyConfig: !!t.config_json, configUpdatedAt: t.config_updated_at || '',
        teamConfigUpdatedAt: t.team_config_updated_at || '',
        pending: pendMap.get(t.team_code) || 0, formal: formalMap.get(t.team_code) || 0
      }))
    }));
    const unassignedTeams = teamRows.filter(t => !projectCodesOf(t).some(c => projects.some(p => p.code === c))).map(t => ({
      teamCode: t.team_code, teamName: t.team_name || '', projectCode: projectCodesOf(t)[0] || '', projectCodes: projectCodesOf(t),
      pending: pendMap.get(t.team_code) || 0, formal: formalMap.get(t.team_code) || 0
    }));
    return respond(env, request, 200, { ok: true, username: 'project', projects, unassignedTeams, totals: { projects: projects.length, teams: teamRows.length, pending: [...pendMap.values()].reduce((a, b) => a + b, 0), formal: [...formalMap.values()].reduce((a, b) => a + b, 0) } });
  }

  if (path === '/api/org/projects' && method === 'POST') {
    const org = await requireOrg(request, env);
    const body = await readJson(request);
    const action = String(body.action || 'save').toLowerCase();
    const code = validProjectCode(body.code);
    if (!code) throw httpError(400, 'BAD_PROJECT_CODE', '项目编码需为 1–40 位字母、数字、_ 或 -');
    const now = new Date().toISOString();
    let existing = null;
    try { existing = await env.DB.prepare('SELECT * FROM projects WHERE code = ?').bind(code).first(); } catch (e) { existing = null; }
    if (action === 'delete') {
      if (!existing) throw httpError(404, 'PROJECT_NOT_FOUND', '项目不存在');
      const allTeams = await env.DB.prepare('SELECT team_code, project_code FROM teams').all();
      if ((allTeams.results || []).filter(t => projectCodesOf(t).includes(code)).length) throw httpError(409, 'PROJECT_HAS_TEAMS', '该项目下还有施工队，请先移走或删除施工队');
      try { await env.DB.prepare('DELETE FROM projects WHERE code = ?').bind(code).run(); } catch (e) { throw httpError(500, 'DB_ERROR', '删除项目失败'); }
      return respond(env, request, 200, { ok: true, deleted: true, code });
    }
    const name = String(body.name || (existing && existing.name) || '').trim().slice(0, 80);
    if (!name) throw httpError(400, 'BAD_PROJECT_NAME', '请输入项目/管线名称');
    let cfg = existing ? safeJson(existing.config_json, {}) : {};
    if (body.config !== undefined) {
      if (!body.config || typeof body.config !== 'object' || Array.isArray(body.config)) throw httpError(400, 'BAD_CONFIG', '项目模板格式不正确');
      cfg = body.config;
    }
    const cfgJson = JSON.stringify(cfg);
    if (cfgJson.length > MAX_PAYLOAD) throw httpError(413, 'CONFIG_TOO_LARGE', '项目模板过大');
    const sort = Number.isFinite(Number(body.sort)) ? Math.trunc(Number(body.sort)) : (existing ? (existing.sort || 0) : 0);
    try {
      if (existing) {
        await env.DB.prepare('UPDATE projects SET name = ?, sort = ?, config_json = ?, config_updated_at = ?, updated_at = ? WHERE code = ?').bind(name, sort, cfgJson, now, now, code).run();
      } else {
        await env.DB.prepare('INSERT INTO projects (code, name, sort, config_json, config_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(code, name, sort, cfgJson, now, now, now).run();
      }
    } catch (e) { throw httpError(500, 'DB_ERROR', '保存项目失败，请确认数据库已升级到 v1.22'); }
    return respond(env, request, 200, { ok: true, project: { code, name, sort, config: cfg, configUpdatedAt: now } });
  }

  if (path === '/api/org/teams' && method === 'POST') {
    await requireOrg(request, env);
    const body = await readJson(request);
    const action = String(body.action || 'save').toLowerCase();
    const code = validTeamCode(body.teamCode);
    if (!code) throw httpError(400, 'BAD_TEAM_CODE', '团队码长度需为 2–40 位且不能含空格');
    const now = new Date().toISOString();
    let existing = null;
    try { existing = await getTeam(env, code); } catch (e) { existing = null; }
    if (action === 'delete') {
      if (!existing) throw httpError(404, 'TEAM_NOT_FOUND', '施工队不存在');
      const subs = await env.DB.prepare('SELECT record_id FROM submissions WHERE team_code = ? LIMIT 1').bind(code).all();
      const forms = await env.DB.prepare('SELECT record_id FROM formal_records WHERE team_code = ? LIMIT 1').bind(code).all();
      if ((subs.results || []).length || (forms.results || []).length) throw httpError(409, 'TEAM_HAS_RECORDS', '该队有日报记录，不能删除；可停用或改挂项目');
      try { await env.DB.prepare('DELETE FROM teams WHERE team_code = ?').bind(code).run(); } catch (e) { throw httpError(500, 'DB_ERROR', '删除施工队失败'); }
      return respond(env, request, 200, { ok: true, deleted: true, teamCode: code });
    }
    let projectCodes;
    if (Array.isArray(body.projectCodes)) projectCodes = [...new Set(body.projectCodes.map(x => validProjectCode(x)).filter(Boolean))];
    else if (body.projectCode !== undefined) projectCodes = [...new Set([validProjectCode(body.projectCode)].filter(Boolean))];
    else projectCodes = existing ? projectCodesOf(existing) : [];
    for (const pc of projectCodes) {
      const proj = await env.DB.prepare('SELECT code FROM projects WHERE code = ?').bind(pc).first();
      if (!proj) throw httpError(404, 'PROJECT_NOT_FOUND', '所选项目不存在：' + pc);
    }
    const projectCode = serializeProjectCodes(projectCodes);
    const name = String(body.teamName || (existing && existing.team_name) || `${code}队`).trim().slice(0, 80) || `${code}队`;
    const pw = body.adminPassword ? validPassword(body.adminPassword) : '';
    try {
      if (existing) {
        if (pw) {
          const hash = await hashPassword(pw);
          await env.DB.prepare('UPDATE teams SET team_name = ?, project_code = ?, admin_hash = ?, updated_at = ? WHERE team_code = ?').bind(name, projectCode, hash, now, code).run();
        } else {
          await env.DB.prepare('UPDATE teams SET team_name = ?, project_code = ?, updated_at = ? WHERE team_code = ?').bind(name, projectCode, now, code).run();
        }
      } else {
        if (body.adminPassword && !pw) throw httpError(400, 'BAD_PASSWORD', '管理口令至少 6 位');
        const hash = pw ? await hashPassword(pw) : '!org!';
        await env.DB.prepare('INSERT INTO teams (team_code, team_name, admin_hash, config_json, config_updated_at, project_code, team_config_json, team_config_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(code, name, hash, '', '', projectCode, '', '', now, now).run();
      }
    } catch (e) {
      if (e && e.expose) throw e;
      throw httpError(500, 'DB_ERROR', '保存施工队失败，请确认数据库已升级到 v1.22');
    }
    return respond(env, request, 200, { ok: true, team: { teamCode: code, teamName: name, projectCode: projectCodesOf({ project_code: projectCode })[0] || '', projectCodes: projectCodesOf({ project_code: projectCode }), created: !existing } });
  }

  if (path === '/api/org/area-corrections' && method === 'POST') {
    const actor = await requireOrg(request, env);
    const body = await readJson(request), code = validTeamCode(body.teamCode);
    if (!code) throw httpError(400, 'BAD_TEAM_CODE', '缺少施工队编号');
    const team = await getTeam(env, code);
    if (!team) throw httpError(404, 'TEAM_NOT_FOUND', '施工队不存在');
    const formalRows = await loadFormalRows(env, code);
    const result = await submitCorrection(env, team, body, actor.username, detectConflicts, formalRows);
    return respond(env, request, 200, result);
  }
  if (path === '/api/org/area-corrections' && method === 'GET') {
    await requireOrg(request, env);
    const code = String(new URL(request.url).searchParams.get('teamCode') || '').trim();
    return respond(env, request, 200, { ok: true, corrections: await correctionHistory(env, code) });
  }
  if (path === '/api/org/records' && method === 'GET') {
    await requireOrg(request, env);
    const formalUrl = new URL(request.url);
    if (formalUrl.searchParams.get('status') === 'formal')
      return respond(env, request, 200, { ok: true, format: 'formal-v1', ...await formalPage(env, formalUrl) });
    const url = new URL(request.url);
    const wantStatus = String(url.searchParams.get('status') || 'all').trim().toLowerCase();
    const projectCode = String(url.searchParams.get('projectCode') || '').trim();
    const teamCode = String(url.searchParams.get('teamCode') || '').trim();
    let teams = [];
    try {
      teams = (await env.DB.prepare('SELECT team_code, team_name, project_code, config_json, config_updated_at, team_config_json, team_config_updated_at, created_at, updated_at FROM teams ORDER BY team_code ASC').all()).results || [];
    } catch (e) { throw httpError(500, 'DB_ERROR', '读取施工队失败'); }
    if (teamCode) teams = teams.filter(t => t.team_code === teamCode);
    if (projectCode) teams = teams.filter(t => projectCodesOf(t).includes(projectCode));
    const records = [];
    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const team of teams) {
      const r = await orgTeamRecords(env, team, wantStatus, '');
      records.push(...r.records);
      counts.pending += r.counts.pending; counts.approved += r.counts.approved; counts.rejected += r.counts.rejected;
    }
    records.sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)) || String(b.date).localeCompare(String(a.date)));
    return respond(env, request, 200, { ok: true, records, count: records.length, counts });
  }

  if (path === '/api/org/review' && method === 'POST') {
    await requireOrg(request, env);
    const body = await readJson(request);
    const code = validTeamCode(body.teamCode);
    if (!code) throw httpError(400, 'BAD_TEAM_CODE', '缺少施工队编号');
    const team = await getTeam(env, code);
    if (!team) throw httpError(404, 'TEAM_NOT_FOUND', '施工队不存在');
    const decision = String(body.decision || '').trim().toLowerCase();
    const payload = Object.assign({}, body, { decision });
    const r = await reviewSubmission(env, team, payload);
    return respond(env, request, 200, r);
  }

  if (path === '/api/org/records/formal' && method === 'GET') {
    // 占位：正式版记录由 /api/org/records?status=approved 提供
    throw httpError(404, 'NOT_FOUND', '接口不存在');
  }

  throw httpError(404, 'NOT_FOUND', '接口不存在');
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(env, request);
    if (request.method.toUpperCase() === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    try {
      if (!env || !env.DB) throw httpError(500, 'DB_NOT_BOUND', '云端数据库未绑定，请检查 Worker 配置');
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const res = await handle(request, env, path);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (err) {
      const status = (err && err.status) || 500;
      const code = (err && err.code) || 'SERVER_ERROR';
      const message = (err && err.expose) ? err.message : '云端服务暂时不可用，请稍后再试';
      const extra = {};
      if (err && err.conflicts) extra.conflicts = err.conflicts;
      if (err && err.version !== undefined) extra.version = err.version;
      if (err && err.formalVersion !== undefined) extra.formalVersion = err.formalVersion;
      if (!err || !err.expose) {
        try { console.error('worker error', err && err.stack || err); } catch (e) {}
      }
      return json(Object.assign({ ok: false, code, error: message }, extra), status, cors);
    }
  }
};
