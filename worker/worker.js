// Cloudflare Worker + D1：606队施工日报 云端同步后端
// 路由：
//   GET  /api/health
//   POST /api/team/check             { teamCode }
//   POST /api/admin/init             { teamCode, adminPassword, teamName }
//   POST /api/admin/login            headers: X-Team-Code, X-Admin-Password
//   POST /api/admin/password         headers + { newPassword }
//   POST /api/admin/team-code        headers + { newTeamCode }
//   POST /api/submit                 header: X-Team-Code + { deviceId, records:[...] }
//   GET  /api/records?status=...      headers: X-Team-Code, X-Admin-Password（管理员查看，含审核状态）
//   POST /api/review                 headers + { recordId, decision:'approve'|'reject', note? }
//   POST /api/status                 header: X-Team-Code + { deviceId }（工人端查看自己的审核结果）
//   GET  /api/config                 header: X-Team-Code
//   PUT  /api/config                 headers + { config }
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
  const base = { 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Team-Code, X-Admin-Password', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
  if (allow) base['Access-Control-Allow-Origin'] = allow;
  return base;
}

function respond(env, request, status, data) {
  return json(data, status, corsHeaders(env, request));
}

function httpError(status, code, message) {
  const e = new Error(message || code);
  e.status = status;
  e.code = code;
  e.expose = true;
  return e;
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

async function handle(request, env, path) {
  const method = request.method.toUpperCase();

  if (path === '/api/health' && method === 'GET') {
    return respond(env, request, 200, { ok: true, service: 'workload-cloud', version: 1, time: new Date().toISOString() });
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
        env.DB.prepare('UPDATE submissions SET team_code = ? WHERE team_code = ?').bind(newCode, team.team_code)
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
    const stmts = [];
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
      // 审核流程：新提交=待审核；工人修改后重新上传（updatedAt 更大）=重新回到待审核；未修改重复上传不改变审核结果。
      stmts.push(env.DB.prepare(
        'INSERT INTO submissions (team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(team_code, record_id) DO UPDATE SET date = excluded.date, payload_json = excluded.payload_json, uploaded_at = excluded.uploaded_at, device_id = excluded.device_id, ' +
        'status = CASE WHEN excluded.client_updated_at > submissions.client_updated_at THEN excluded.status ELSE submissions.status END, ' +
        'reviewed_at = CASE WHEN excluded.client_updated_at > submissions.client_updated_at THEN excluded.reviewed_at ELSE submissions.reviewed_at END, ' +
        'review_note = CASE WHEN excluded.client_updated_at > submissions.client_updated_at THEN excluded.review_note ELSE submissions.review_note END, ' +
        'client_updated_at = excluded.client_updated_at ' +
        'WHERE excluded.client_updated_at >= submissions.client_updated_at'
      ).bind(team.team_code, id, date, payloadJson, cu, now, deviceId, 'pending', '', ''));
    }
    try {
      await env.DB.batch(stmts);
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '上传失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, accepted: stmts.length, uploadedAt: now });
  }

  if (path === '/api/records' && method === 'GET') {
    const team = await requireAdmin(request, env);
    const url = new URL(request.url);
    const since = String(url.searchParams.get('since') || '').trim();
    const wantStatus = String(url.searchParams.get('status') || '').trim().toLowerCase();
    let rows;
    try {
      rows = await env.DB.prepare('SELECT record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note FROM submissions WHERE team_code = ? ORDER BY uploaded_at ASC, record_id ASC LIMIT 2000').bind(team.team_code).all();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '读取云端日报失败，请稍后再试');
    }
    const list = (rows && Array.isArray(rows.results)) ? rows.results : [];
    const counts = { pending: 0, approved: 0, rejected: 0 };
    const all = [];
    for (const row of list) {
      if (since && !(String(row.uploaded_at || '') > since)) continue;
      let payload = null;
      try { payload = JSON.parse(row.payload_json); } catch (e) { payload = null; }
      if (!payload) continue;
      const st = (row.status === 'approved' || row.status === 'rejected') ? row.status : 'pending';
      if (st === 'pending') counts.pending++; else if (st === 'approved') counts.approved++; else counts.rejected++;
      all.push({
        recordId: row.record_id,
        date: row.date,
        payload,
        updatedAt: Number(row.client_updated_at) || 0,
        uploadedAt: row.uploaded_at || '',
        deviceId: row.device_id || '',
        status: st,
        reviewedAt: row.reviewed_at || '',
        reviewNote: row.review_note || ''
      });
    }
    const records = (wantStatus && wantStatus !== 'all' && ['pending', 'approved', 'rejected'].includes(wantStatus))
      ? all.filter(r => r.status === wantStatus) : all;
    return respond(env, request, 200, { ok: true, teamName: team.team_name || '', records, count: records.length, counts });
  }

  if (path === '/api/review' && method === 'POST') {
    const team = await requireAdmin(request, env);
    const body = await readJson(request);
    const rid = validRecordId(body.recordId);
    const decision = String(body.decision || '').trim().toLowerCase();
    if (!rid) throw httpError(400, 'BAD_RECORD_ID', '缺少要审核的日报编号');
    if (decision !== 'approve' && decision !== 'reject') throw httpError(400, 'BAD_DECISION', '审核操作只能是 approve 或 reject');
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const note = String(body.note || '').trim().slice(0, 300);
    const now = new Date().toISOString();
    let existing = null;
    try {
      existing = await env.DB.prepare('SELECT record_id, status FROM submissions WHERE team_code = ? AND record_id = ?').bind(team.team_code, rid).first();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '审核失败，请稍后再试');
    }
    if (!existing) throw httpError(404, 'RECORD_NOT_FOUND', '该日报不在云端，可能尚未上传');
    try {
      await env.DB.prepare('UPDATE submissions SET status = ?, reviewed_at = ?, review_note = ? WHERE team_code = ? AND record_id = ?').bind(status, now, note, team.team_code, rid).run();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '保存审核结果失败，请稍后再试');
    }
    return respond(env, request, 200, { ok: true, recordId: rid, status, reviewedAt: now, reviewNote: note });
  }

  if (path === '/api/status' && method === 'POST') {
    const team = await requireTeam(request, env);
    const body = await readJson(request);
    const deviceId = String(body.deviceId || '').trim().slice(0, 80);
    if (!deviceId) throw httpError(400, 'DEVICE_REQUIRED', '缺少设备编号');
    let rows;
    try {
      rows = await env.DB.prepare('SELECT record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note FROM submissions WHERE team_code = ? ORDER BY uploaded_at ASC, record_id ASC LIMIT 2000').bind(team.team_code).all();
    } catch (e) {
      throw httpError(500, 'DB_ERROR', '读取审核状态失败，请稍后再试');
    }
    const list = (rows && Array.isArray(rows.results)) ? rows.results : [];
    const items = [];
    for (const row of list) {
      if (String(row.device_id || '') !== deviceId) continue;
      const st = (row.status === 'approved' || row.status === 'rejected') ? row.status : 'pending';
      items.push({
        recordId: row.record_id,
        date: row.date,
        status: st,
        reviewedAt: row.reviewed_at || '',
        reviewNote: row.review_note || '',
        updatedAt: Number(row.client_updated_at) || 0,
        uploadedAt: row.uploaded_at || ''
      });
    }
    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const it of items) counts[it.status]++;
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
      if (!err || !err.expose) {
        try { console.error('worker error', err && err.stack || err); } catch (e) {}
      }
      return json({ ok: false, code, error: message }, status, cors);
    }
  }
};
