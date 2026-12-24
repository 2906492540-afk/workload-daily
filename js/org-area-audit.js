/* Project console area audit. Corrections enter the normal review queue. */
(function (root) {
  'use strict';
  const R = root.WorkloadReports, V = root.ReportView, e = V.esc;
  let deps, records = [], findings = [], weight = null, sequence = 0;
  const requestIds = new Map();
  const $ = s => document.querySelector(s);
  const opt = (v, label) => '<option value="' + e(v) + '">' + e(label) + '</option>';
  function projectList() { return deps.projects() || []; }
  function allTeams() {
    return projectList().flatMap(p => (p.teams || []).map(t => ({ ...t, projectCode: p.code }))).concat(deps.unassigned() || []);
  }
  function areasFor(rec) {
    const p = projectList().find(x => x.code === rec.projectCode);
    return p && p.config && Array.isArray(p.config.areas) ? p.config.areas : [];
  }
  function fillFilters() {
    const p = $('#auditProject'), t = $('#auditTeam'), a = $('#auditArea');
    const pv = p.value, tv = t.value, av = a.value;
    p.innerHTML = opt('', '全部项目') + projectList().map(x => opt(x.code, x.code + ' ' + x.name)).join('');
    p.value = [...p.options].some(x => x.value === pv) ? pv : '';
    t.innerHTML = opt('', '全部施工队') + allTeams().filter(x => !p.value || x.projectCode === p.value)
      .map(x => opt(x.teamCode, x.teamCode + ' ' + (x.teamName || ''))).join('');
    t.value = [...t.options].some(x => x.value === tv) ? tv : '';
    const areas = projectList().filter(x => !p.value || x.code === p.value).flatMap(x => x.config && x.config.areas || []);
    const ids = new Map(areas.filter(x => x && x.id).map(x => [x.id, x.name || x.id]));
    a.innerHTML = opt('', '全部工段') + [...ids].map(([id, name]) => opt(id, name)).join('');
    a.value = [...a.options].some(x => x.value === av) ? av : '';
  }
  async function load() {
    fillFilters();
    const current = ++sequence, q = new URLSearchParams();
    for (const [id, key] of [['#auditProject', 'projectCode'], ['#auditTeam', 'teamCode'], ['#auditFrom', 'from'], ['#auditTo', 'to']]) {
      if ($(id).value) q.set(key, $(id).value);
    }
    const from = q.get('from'), to = q.get('to'), team = q.get('teamCode');
    if (from && to && from > to) {
      $('#auditList').textContent = '开始日期不能晚于结束日期'; return;
    }
    $('#auditList').textContent = '正在读取正式台账…';
    try {
      q.delete('from'); q.delete('to'); q.delete('teamCode');
      const data = await deps.formal(q);
      if (current !== sequence) return;
      records = data.records || [];
      findings = R.auditLedger(records, areasFor).filter(f =>
        (!team || f.record.teamCode === team) && (!from || f.record.date >= from) && (!to || f.record.date <= to));
      weight = null; render();
      const areas = findings.flatMap(f => f.issues.flatMap(i => [i.fromAreaId, i.toAreaId]));
      const w = await V.weights(areas);
      if (current === sequence) { weight = w; render(); }
    } catch (err) {
      if (current === sequence) $('#auditList').textContent = '读取失败 · ' + err.message;
    }
  }
  function render() {
    const area = $('#auditArea').value;
    const visible = findings.map(f => ({ ...f, issues: f.issues.filter(i => !area || i.fromAreaId === area || i.toAreaId === area || (i.candidates || []).includes(area)) }))
      .filter(f => f.issues.length);
    const from = $('#auditFrom').value, to = $('#auditTo').value, team = $('#auditTeam').value;
    const count = records.filter(r => (!team || r.teamCode === team) && (!from || r.date >= from) && (!to || r.date <= to)).length;
    $('#auditCount').textContent = '筛选范围内正式日报 ' + count + ' 份 · 需查看 ' + visible.length + ' 份';
    const list = $('#auditList');
    const bulkCount = visible.reduce((sum, f) => sum + f.issues.filter(i => i.toAreaId && i.reason === '项目内模型编号唯一').length, 0);
    list.innerHTML = visible.length ? ('<div class="audit-bulk">' +
        (bulkCount ? '<button type="button" class="btn mini" id="auditBulkSelect">全选可确认项（编号唯一 ' + bulkCount + ' 项）</button>' +
          '<button type="button" class="btn mini" id="auditBulkClear">清除勾选</button>' : '') +
        '<button type="button" class="btn mini" id="auditExpandAll">展开全部</button>' +
        '<button type="button" class="btn mini" id="auditCollapseAll">折叠全部</button>' +
        '<span class="hint">带「项目内模型编号唯一」的项可以直接全选；标「多个工段均可能匹配」的项需人工核实。</span></div>') +
      visible.map((f, n) => {
      const r = f.record, actionable = f.issues.filter(i => i.toAreaId);
      const busy = r.submissionStatus === 'pending' || r.submissionStatus === 'rejected';
      const quick = actionable.filter(i => i.reason === '项目内模型编号唯一').length;
      return '<details class="org-rec audit-rec"><summary class="audit-rec-summary">' +
        '<b>' + e(r.date + ' · ' + r.teamName + ' · ' + r.projectCode) + '</b>' +
        '<span class="audit-rec-count">需修正 ' + f.issues.length + ' 项</span>' +
        '<span class="hint">正式版 v' + e(r.version) + (busy ? ' · 已有待处理修改' : '') + '</span></summary>' +
        '<div class="audit-rec-body">' +
        f.issues.map(i => '<div class="audit-issue">' + (i.toAreaId ?
          '<label><input type="checkbox" data-audit-index="' + i.index + '" data-audit-unique="' + (i.reason === '项目内模型编号唯一' ? '1' : '0') + '" ' + (busy ? 'disabled' : '') + '> ' : '<span>') +
          e(V.issueText(i, weight)) + (i.toAreaId ? '</label>' : '</span>') + '</div>').join('') +
        '<div class="audit-actions">' +
        (quick ? '<button type="button" class="btn mini" data-audit-selectall="' + n + '" ' + (busy ? 'disabled' : '') + '>全选可确认项（' + quick + '）</button>' : '') +
        (actionable.length ? '<button type="button" class="btn mini primary" data-audit-submit="' + n + '" ' + (busy ? 'disabled' : '') + '>提交勾选的修正</button>' : '') +
        '</div></div></details>';
    }).join('') : '<div class="org-empty">没有符合条件的异常或重复编号。</div>';
    list.querySelectorAll('[data-audit-submit]').forEach(btn => btn.onclick = () => submit(visible[Number(btn.dataset.auditSubmit)], btn));
    list.querySelectorAll('[data-audit-selectall]').forEach(btn => btn.onclick = () => {
      const art = btn.closest('.audit-rec');
      art.querySelectorAll('[data-audit-index][data-audit-unique="1"]').forEach(c => { c.checked = true; });
    });
    const bulkSelect = $('#auditBulkSelect'), bulkClear = $('#auditBulkClear');
    if (bulkSelect) bulkSelect.onclick = () => list.querySelectorAll('[data-audit-index][data-audit-unique="1"]').forEach(c => { c.checked = true; });
    if (bulkClear) bulkClear.onclick = () => list.querySelectorAll('[data-audit-index]').forEach(c => { c.checked = false; });
    const expandAll = $('#auditExpandAll'), collapseAll = $('#auditCollapseAll');
    if (expandAll) expandAll.onclick = () => list.querySelectorAll('details.audit-rec').forEach(d => { d.open = true; });
    if (collapseAll) collapseAll.onclick = () => list.querySelectorAll('details.audit-rec').forEach(d => { d.open = false; });
  }
  async function submit(f, btn) {
    const checks = [...btn.closest('.audit-rec').querySelectorAll('[data-audit-index]:checked')];
    const ids = new Set(checks.map(c => Number(c.dataset.auditIndex)));
    const changes = f.issues.filter(i => i.toAreaId && ids.has(i.index))
      .map(({ index, partId, fromAreaId, toAreaId }) => ({ index, partId, fromAreaId, toAreaId }));
    if (!changes.length) return deps.toast('请先勾选已核实的修正');
    const key = JSON.stringify([f.record.teamCode, f.record.recordId, f.record.version, changes]);
    if (!requestIds.has(key)) requestIds.set(key, root.crypto && crypto.randomUUID ? crypto.randomUUID() : 'area-' + Date.now() + '-' + Math.random().toString(36).slice(2));
    const body = { requestId: requestIds.get(key), teamCode: f.record.teamCode, recordId: f.record.recordId, baseVersion: f.record.version, changes };
    const shown = changes.slice(0, 12).map(c => c.partId + ' · ' + (c.fromAreaId || '未归属') + ' → ' + c.toAreaId);
    const more = changes.length > shown.length ? '\n… 另有 ' + (changes.length - shown.length) + ' 项' : '';
    const message = '共 ' + changes.length + ' 项工段修正：\n' + shown.join('\n') + more + '\n\n正式版在审核通过前保持不变，提交后请到「审核」里通过。';
    const res = await deps.ask({ title: '确认提交修正稿', okText: '提交审核（' + changes.length + ' 项）',
      body: message,
      onOk: () => deps.api('/api/org/area-corrections', { method: 'POST', body }) });
    if (res && res.ok) {
      requestIds.delete(key);
      deps.toast('修正稿已进入待审核，正在打开审核页…');
      try { if (deps.changed) await deps.changed(); } catch (err) {}
      if (deps.goReview) deps.goReview();
      else { await load(); if ($('#auditHistory').open) await history(); }
    }
  }
  async function history() {
    const el = $('#auditHistoryList');
    el.textContent = '正在读取修正记录…';
    try {
      const code = $('#auditTeam').value;
      const data = await deps.api('/api/org/area-corrections' + (code ? '?teamCode=' + encodeURIComponent(code) : ''));
      const all = data.corrections || [];
      el.innerHTML = all.length ? all.map(c => '<details class="audit-issue"><summary>' + e(c.teamCode + ' · ' + c.recordId + ' · ' +
        ({ pending: '待审核', approved: '已通过', rejected: '已退回' }[c.status] || c.status) + ' · ' + c.createdAt) +
        '</summary><p>' + e((c.changes || []).map(x => x.partId + ' · ' + (x.fromAreaId || '未归属') + ' → ' + x.toAreaId).join('\n')) +
        '</p><details><summary>修正前原记录</summary><pre>' + e(JSON.stringify(c.original, null, 2)) + '</pre></details></details>').join('') :
        '<p class="hint">暂无修正记录。</p>';
    } catch (err) { el.textContent = '读取失败 · ' + err.message; }
  }
  function init(options) {
    deps = options;
    for (const id of ['#auditProject', '#auditTeam', '#auditFrom', '#auditTo']) $(id).onchange = load;
    $('#auditArea').onchange = render;
    $('#auditRefresh').onclick = load;
    $('#auditHistory').addEventListener('toggle', () => { if ($('#auditHistory').open) history(); });
  }
  root.OrgAreaAudit = { init, open: load };
})(globalThis);