import '../js/part-areas.js';
import '../js/report-tools.js';

const rules = globalThis.WorkloadReports;
const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const text = s => String(s == null ? '' : s).trim();
function fail(status, code, message) {
  const e = new Error(message);
  Object.assign(e, { status, code, expose: true });
  throw e;
}
function rows(result) { return Array.isArray(result && result.results) ? result.results : []; }

export async function projectAreas(env, team) {
  let config = null;
  if (team.project_code) {
    const project = await env.DB.prepare('SELECT config_json FROM projects WHERE code = ?').bind(team.project_code).first();
    if (project) config = parse(project.config_json, {});
  } else {
    config = parse(team.config_json, {});
  }
  return Array.isArray(config && config.areas) ? config.areas : [];
}

export async function formalPage(env, url) {
  const q = url.searchParams, project = text(q.get('projectCode')), team = text(q.get('teamCode'));
  const from = text(q.get('from')), to = text(q.get('to'));
  let cursor = ['', ''];
  if (q.get('cursor')) {
    cursor = parse(q.get('cursor'), null);
    if (!Array.isArray(cursor) || cursor.length !== 2 || cursor.some(x => typeof x !== 'string'))
      fail(400, 'BAD_CURSOR', '分页位置无效，请刷新');
  }
  const sql = 'SELECT f.*, t.team_name, t.project_code, s.status AS submission_status, s.version AS submission_version ' +
    'FROM formal_records f JOIN teams t ON t.team_code = f.team_code ' +
    'LEFT JOIN submissions s ON s.team_code = f.team_code AND s.record_id = f.record_id ' +
    "WHERE (? = '' OR t.project_code = ?) AND (? = '' OR f.team_code = ?) " +
    "AND (? = '' OR f.date >= ?) AND (? = '' OR f.date <= ?) " +
    'AND (f.team_code > ? OR (f.team_code = ? AND f.record_id > ?)) ORDER BY f.team_code, f.record_id LIMIT 101';
  const all = rows(await env.DB.prepare(sql).bind(project, project, team, team, from, from, to, to, cursor[0], cursor[0], cursor[1]).all());
  const page = all.slice(0, 100);
  const records = page.map(f => {
    const payload = parse(f.payload_json, null);
    return { teamCode: f.team_code, teamName: f.team_name || '', projectCode: f.project_code || '',
      recordId: f.record_id, date: f.date, payload, formalPayload: payload, status: 'approved',
      version: Number(f.version) || 0, formalVersion: Number(f.version) || 0, approvedAt: f.approved_at,
      submissionStatus: f.submission_status || '', submissionVersion: Number(f.submission_version) || 0 };
  });
  const last = page[page.length - 1];
  return { records, nextCursor: all.length > 100 && last ? JSON.stringify([last.team_code, last.record_id]) : '' };
}

export async function pendingCorrection(env, teamCode, recordId) {
  return await env.DB.prepare("SELECT request_id, submission_version FROM area_corrections WHERE team_code = ? AND record_id = ? AND status = 'pending'")
    .bind(teamCode, recordId).first();
}

export async function submitCorrection(env, team, body, actor, detectConflicts, formalRows) {
  const requestId = text(body.requestId), recordId = text(body.recordId), base = Number(body.baseVersion);
  const changes = Array.isArray(body.changes) ? body.changes : [];
  if (!requestId || requestId.length > 120 || !recordId || recordId.length > 120 ||
      !Number.isSafeInteger(base) || base < 1 || !changes.length)
    fail(400, 'BAD_CORRECTION', '修正信息不完整');
  if (changes.length > 5000)
    fail(400, 'TOO_MANY_CHANGES', '一次最多提交 5000 项修正，请分批提交');
  const changesJson = JSON.stringify(changes);
  const prior = await env.DB.prepare('SELECT * FROM area_corrections WHERE request_id = ?').bind(requestId).first();
  if (prior) {
    if (prior.team_code !== team.team_code || prior.record_id !== recordId || Number(prior.base_version) !== base || prior.changes_json !== changesJson)
      fail(409, 'CORRECTION_CHANGED', '修正编号已使用，请重新核对');
    return { ok: true, version: Number(prior.submission_version), status: prior.status, unchanged: true };
  }
  const formal = await env.DB.prepare('SELECT * FROM formal_records WHERE team_code = ? AND record_id = ?').bind(team.team_code, recordId).first();
  const sub = await env.DB.prepare('SELECT * FROM submissions WHERE team_code = ? AND record_id = ?').bind(team.team_code, recordId).first();
  if (!formal || Number(formal.version) !== base) fail(409, 'STALE_DATA', '正式版已变化，请刷新后重新核对');
  // 只拦“尚未审结”的提交。老数据的已通过 submission 可能 version=0 而 formal_records.version=1（v1.19 前遗留），
  // 正式版本是否一致已在上方用 formal.version 校验，不能再拿旧 submission.version 当阻塞条件。
  if (sub && sub.status !== 'approved')
    fail(409, 'PENDING_CHANGE', '已有待处理修改，请先处理原有修改');
  const original = parse(formal.payload_json, null), areas = await projectAreas(env, team);
  let revised;
  try { revised = rules.applyAreaChanges(original, areas, changes); }
  catch (e) { fail(400, 'BAD_CORRECTION', e.message); }
  const revisedJson = JSON.stringify(revised);
  if (revisedJson.length > 512 * 1024) fail(413, 'RECORD_TOO_LARGE', '单条日报过大');
  const now = new Date().toISOString(), version = base + 1;
  const conflicts = JSON.stringify(detectConflicts(revised, formal.date, recordId, formalRows, base, base));
  const insertLog = env.DB.prepare(
    'INSERT INTO area_corrections (request_id, team_code, record_id, base_version, submission_version, original_json, changes_json, revised_json, status, created_at, created_by, reviewed_at) ' +
    "SELECT ?, f.team_code, f.record_id, f.version, ?, f.payload_json, ?, ?, 'pending', ?, ?, '' FROM formal_records f " +
    'LEFT JOIN submissions s ON s.team_code = f.team_code AND s.record_id = f.record_id ' +
    "WHERE f.team_code = ? AND f.record_id = ? AND f.version = ? AND (s.record_id IS NULL OR s.status = 'approved')"
  ).bind(requestId, version, changesJson, revisedJson, now, text(actor), team.team_code, recordId, base);
  const saveSubmission = env.DB.prepare(
    'INSERT INTO submissions (team_code, record_id, date, payload_json, client_updated_at, uploaded_at, device_id, status, reviewed_at, review_note, version, base_version, conflicts_json) ' +
    "SELECT c.team_code, c.record_id, f.date, c.revised_json, COALESCE(s.client_updated_at, 0), ?, COALESCE(s.device_id, ''), 'pending', '', '', c.submission_version, c.base_version, ? " +
    'FROM area_corrections c JOIN formal_records f ON f.team_code = c.team_code AND f.record_id = c.record_id ' +
    'LEFT JOIN submissions s ON s.team_code = c.team_code AND s.record_id = c.record_id WHERE c.request_id = ? ' +
    'ON CONFLICT(team_code, record_id) DO UPDATE SET date = excluded.date, payload_json = excluded.payload_json, ' +
    'client_updated_at = excluded.client_updated_at, uploaded_at = excluded.uploaded_at, device_id = excluded.device_id, ' +
    'status = excluded.status, reviewed_at = excluded.reviewed_at, review_note = excluded.review_note, ' +
    'version = excluded.version, base_version = excluded.base_version, conflicts_json = excluded.conflicts_json ' +
    "WHERE submissions.status = 'approved'"
  ).bind(now, conflicts, requestId);
  let result;
  try { result = await env.DB.batch([insertLog, saveSubmission]); }
  catch (e) {
    const existing = await env.DB.prepare('SELECT * FROM area_corrections WHERE request_id = ?').bind(requestId).first();
    if (existing && existing.team_code === team.team_code && existing.record_id === recordId &&
        Number(existing.base_version) === base && existing.changes_json === changesJson)
      return { ok: true, version: Number(existing.submission_version), status: existing.status, unchanged: true };
    throw e;
  }
  if (!result[0].meta.changes || !result[1].meta.changes) {
    const existing = await env.DB.prepare('SELECT * FROM area_corrections WHERE request_id = ?').bind(requestId).first();
    if (existing && existing.team_code === team.team_code && existing.record_id === recordId &&
        Number(existing.base_version) === base && existing.changes_json === changesJson)
      return { ok: true, version: Number(existing.submission_version), status: existing.status, unchanged: true };
    fail(409, 'STALE_DATA', '日报已变化，请刷新后重新核对');
  }
  return { ok: true, version, status: 'pending' };
}

export async function correctionHistory(env, teamCode) {
  const sql = "SELECT request_id, team_code, record_id, base_version, submission_version, original_json, changes_json, status, created_at, created_by, reviewed_at FROM area_corrections WHERE (? = '' OR team_code = ?) ORDER BY created_at DESC LIMIT 100";
  return rows(await env.DB.prepare(sql).bind(teamCode, teamCode).all()).map(r => ({
    requestId: r.request_id, teamCode: r.team_code, recordId: r.record_id, baseVersion: r.base_version,
    version: r.submission_version, original: parse(r.original_json, null), changes: parse(r.changes_json, []),
    status: r.status, createdAt: r.created_at, createdBy: r.created_by, reviewedAt: r.reviewed_at
  }));
}

export function correctionReviewStatement(env, teamCode, recordId, version, status, now) {
  return env.DB.prepare('UPDATE area_corrections SET status = ?, reviewed_at = ? WHERE team_code = ? AND record_id = ? AND submission_version = ? AND status = ? ' +
    'AND EXISTS (SELECT 1 FROM submissions WHERE team_code = ? AND record_id = ? AND version = ? AND status = ? AND reviewed_at = ?)')
    .bind(status, now, teamCode, recordId, version, 'pending', teamCode, recordId, version, status, now);
}

export async function correctionVersions(env, teamCode) {
  const all = rows(await env.DB.prepare('SELECT record_id, submission_version FROM area_corrections WHERE team_code = ?').bind(teamCode).all());
  return new Set(all.map(r => JSON.stringify([r.record_id, Number(r.submission_version)])));
}