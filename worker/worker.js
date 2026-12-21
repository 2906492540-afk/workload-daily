// Cloudflare Worker + D1：606队施工日报 云端同步后端（v1.20.0）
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

const MAX_BODY = 512 * 1024;
const MAX_PAYLOAD = 200 * 1024;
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
  const base = { 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Team-Code, X-Admin-Password, X-Team-Init-Key', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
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
    return await env.DB.prepare('SELECT team_code, team_name, admin_hash, config_json, config_updated_at, created_at, updated_at FROM teams WHERE team_code = ?').bind(teamCode).first();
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
    hasConfig: !!team.config_json,
    configUpdatedAt: team.config_updated_at || ''
  };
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

// 正式数据冲突检测：只把「3D 构件编号(part id)」在不同已通过版本中重复视为 duplicate。
// 工作量编号（works.codes）允许多个同编号构件分多天安装（BOM qty>1），不判冲突。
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
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push({ id, mark: String(part.mark || ''), spec: String(part.spec || '') });
  }
  if (ids.length) {
    const byId = new Map();
    for (const f of (formalRows || [])) {
      if (!f || String(f.record_id) === String(recordId)) continue;
      const fp = safeJson(f.payload_json, null);
      if (!fp || !Array.isArray(fp.parts)) continue;
      for (const part of fp.parts) {
        if (!part || typeof part !== 'object') continue;
        const id = String(part.id || '').trim();
        if (!id) continue;
        if (!byId.has(id)) byId.set(id, []);
        byId.get(id).push({
          date: String(f.date || fp.date || ''),
          recordId: String(f.record_id || '')
        });
      }
    }
    for (const it of ids) {
      const hits = byId.get(it.id);
      if (!hits) continue;
      for (const h of hits.slice(0, 6)) {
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

async function handle(request, env, path) {
  const method = request.method.toUpperCase();

  if (path === '/api/health' && method === 'GET') {
    return respond(env, request, 200, { ok: true, service: 'workload-cloud', version: 2, time: new Date().toISOString() });
  }

  if (path === '/api/team/check' && method === 'POST') {
    const body = await readJson(request);
    const code = validTeamCode(body.teamCode);
    if (!code) throw httpError(400, 'BAD_TEAM_CODE', '团队码长度需为 2–40 位且不能含空格');
    const team = await getTeam(env, code);
    if (!team) throw httpError(404, 'TEAM_NOT_FOUND', '团队码不存在，请核对后重试');
    return respond(env, request, 200, Object.assign({ ok: true }, teamPublic(team)));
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
        env.DB.prepare('UPDATE formal_records SET team_code = ? WHERE team_code = ?').bind(newCode, team.team_code)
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
    const stmts = [];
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
        if (existing && cu < Number(existing.client_updated_at || 0)) {
          skipped++;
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
        const conflicts = detectConflicts(rec, date, id, formalRows, baseVersion, formalVersion);
        const conflictsJson = JSON.stringify(conflicts);
        if (!existing) {
          stmts.push(env.DB.prepare(
            'INSERT INTO submissions (team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note, version, base_version, conflicts_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          ).bind(team.team_code, id, date, payloadJson, cu, now, deviceId, 'pending', '', '', version, baseVersion, conflictsJson));
        } else {
          stmts.push(env.DB.prepare(
            'UPDATE submissions SET date = ?, payload_json = ?, client_updated_at = ?, uploaded_at = ?, device_id = ?, status = ?, reviewed_at = ?, review_note = ?, version = ?, base_version = ?, conflicts_json = ? WHERE team_code = ? AND record_id = ?'
          ).bind(date, payloadJson, cu, now, deviceId, 'pending', '', '', version, baseVersion, conflictsJson, team.team_code, id));
        }
        subMap.set(id, { team_code: team.team_code, record_id: id, date, payload_json: payloadJson, client_updated_at: cu, uploaded_at: now, device_id: deviceId, status: 'pending', reviewed_at: '', review_note: '', version, base_version: baseVersion, conflicts_json: conflictsJson });
        results.push({ recordId: id, date, status: 'pending', version, baseVersion, formalVersion, conflicts });
      }
      if (stmts.length) await env.DB.batch(stmts);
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
    const rid = validRecordId(body.recordId);
    const decision = String(body.decision || '').trim().toLowerCase();
    if (!rid) throw httpError(400, 'BAD_RECORD_ID', '缺少要审核的日报编号');
    if (decision !== 'approve' && decision !== 'reject') throw httpError(400, 'BAD_DECISION', '审核操作只能是 approve 或 reject');
    const formalRows = await loadFormalRows(env, team.team_code);
    const formalMap = new Map();
    for (const f of formalRows) formalMap.set(String(f.record_id), f);
    const subRows = await loadSubmissionRows(env, team.team_code);
    const row = subRows.find(r => String(r.record_id) === rid) || null;
    if (!row) throw httpError(404, 'RECORD_NOT_FOUND', '该日报不在云端，可能尚未上传');
    const formal = formalMap.get(rid) || null;
    const formalVersion = rowVersion(formal);
    const version = rowVersion(row);
    if (body.version !== undefined && body.version !== null && Number(body.version) !== version) {
      throw httpError(409, 'STALE_REVIEW', '这条日报已有新变化，请刷新列表后再审核', { conflicts: [], version: rowVersion(row), formalVersion });
    }
    const note = String(body.note || '').trim().slice(0, 300);
    const now = new Date().toISOString();
    if (decision === 'reject') {
      try {
        await env.DB.prepare('UPDATE submissions SET status = ?, reviewed_at = ?, review_note = ?, conflicts_json = ? WHERE team_code = ? AND record_id = ?')
          .bind('rejected', now, note, row.conflicts_json || '[]', team.team_code, rid).run();
      } catch (e) {
        throw httpError(500, 'DB_ERROR', '保存审核结果失败，请稍后再试');
      }
      return respond(env, request, 200, { ok: true, recordId: rid, status: 'rejected', reviewedAt: now, reviewNote: note, version, formalVersion });
    }
    // approve
    if (row.status === 'approved' && formal && formalVersion === version) {
      return respond(env, request, 200, { ok: true, recordId: rid, status: 'approved', reviewedAt: row.reviewed_at || now, reviewNote: row.review_note || '', version, formalVersion, conflicts: rowConflicts(row), unchanged: true });
    }
    const payload = safeJson(row.payload_json, null);
    if (!payload) throw httpError(400, 'BAD_RECORD', '日报内容无法解析');
    const payloadDate = validDate(payload.date) || row.date;
    const conflicts = detectConflicts(payload, payloadDate, rid, formalRows, rowBaseVersion(row), formalVersion);
    const stale = conflicts.filter(c => c.type === 'stale');
    if (stale.length) {
      throw httpError(409, 'STALE_DATA', '工人基于旧版本提交，请驳回并让工人刷新后重新提交', { conflicts, version, formalVersion });
    }
    if (conflicts.length && body.allowConflicts !== true) {
      throw httpError(409, 'REVIEW_CONFLICTS', '与已通过的日报存在重复构件，请核对后驳回或选择「仍然通过」', { conflicts, version, formalVersion });
    }
    if (version <= formalVersion) {
      throw httpError(409, 'STALE_REVIEW', '这条日报已有更新版本，请刷新列表后再审核', { conflicts, version, formalVersion });
    }
    try {
      if (!formal) {
        await env.DB.prepare('INSERT INTO formal_records (team_code, record_id, date, payload_json, version, approved_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(team.team_code, rid, payloadDate, row.payload_json, version, now).run();
      } else {
        await env.DB.prepare('UPDATE formal_records SET date = ?, payload_json = ?, version = ?, approved_at = ? WHERE team_code = ? AND record_id = ?')
          .bind(payloadDate, row.payload_json, version, now, team.team_code, rid).run();
      }
      await env.DB.prepare('UPDATE submissions SET status = ?, reviewed_at = ?, review_note = ?, conflicts_json = ? WHERE team_code = ? AND record_id = ?')
        .bind('approved', now, note, JSON.stringify(conflicts), team.team_code, rid).run();
    } catch (e) {
      if (e && e.expose) throw e;
      throw httpError(500, 'DB_ERROR', '保存审核结果失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, recordId: rid, status: 'approved', reviewedAt: now, reviewNote: note, version, formalVersion: version, conflicts });
  }

  if (path === '/api/status' && method === 'POST') {
    const team = await requireTeam(request, env);
    const body = await readJson(request);
    const deviceId = String(body.deviceId || '').trim().slice(0, 80);
    if (!deviceId) throw httpError(400, 'DEVICE_REQUIRED', '缺少设备编号');
    const formalRows = await loadFormalRows(env, team.team_code);
    const formalMap = new Map();
    for (const f of formalRows) formalMap.set(String(f.record_id), f);
    const subRows = await loadSubmissionRows(env, team.team_code);
    const items = [];
    for (const row of subRows) {
      if (String(row.device_id || '') !== deviceId) continue;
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
