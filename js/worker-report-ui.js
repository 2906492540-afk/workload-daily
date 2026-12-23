/* Local audit and per-report synchronization details. */
(function (root) {
  'use strict';
  const e = root.ReportView.esc, R = root.WorkloadReports;
  function renderSync(el, model, actions) {
    if (!el) return;
    el.hidden = false;
    const records = model.records.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const dates = new Set(records.map(r => r.date));
    const draftOnly = Object.entries(model.drafts || {}).filter(([date]) => !dates.has(date));
    const html = records.map(r => {
      const st = model.stateFor(r), draft = model.drafts[r.date];
      const status = R.syncState(st);
      const stamp = status.confirmedAt ? new Date(status.confirmedAt).toLocaleString() : '尚未确认';
      const changed = st.cloudChanged || st.needsReconcile;
      return '<article class="sync-record"><b>' + e(r.date) + '</b> · <span class="sync-state-label">' + e(status.label) + '</span>' +
        (status.offline ? ' · 离线' : '') + (draft && Number(draft.updatedAt) > Number(r.updatedAt || 0) ? ' · 有本地草稿' : '') +
        (model.configured ? '<p class="hint">上次确认 ' + e(stamp) + '</p>' : '<p class="hint">仅保存在本机，尚未启用云同步。</p>') +
        (st.error ? '<p class="sync-state-error">' + e(st.error) + '</p>' : '') +
        (changed ? '<p class="hint">云端版本有变化，本机内容与草稿已保留。</p><details data-sync-diff="' + e(r.id) + '"><summary>查看本机与云端差异</summary><div class="report-diff-body"></div></details>' : '') +
        (status.canRetry && !st.needsReconcile ? '<button type="button" class="btn mini" data-sync-retry="' + e(r.id) + '">重试同步</button>' : '') +
        (st.pending && st.needsReconcile && st.online && st.review !== 'pending' ? '<button type="button" class="btn mini" data-sync-reconcile="' + e(r.id) + '">核对后重新提交本机内容</button>' : '') + '</article>';
    }).join('') + draftOnly.map(([date]) => '<article class="sync-record"><b>' + e(date) + '</b> · 本地草稿</article>').join('');
    el.innerHTML = '<h3>逐份同步状态</h3>' + (html || '<p class="hint">暂无日报或草稿。</p>');
    el.querySelectorAll('[data-sync-retry]').forEach(b => b.onclick = () => actions.retry(b.dataset.syncRetry));
    el.querySelectorAll('[data-sync-reconcile]').forEach(b => b.onclick = () => actions.reconcile(b.dataset.syncReconcile));
    el.querySelectorAll('[data-sync-diff]').forEach(d => {
      const r = records.find(x => String(x.id) === d.dataset.syncDiff);
      const formal = model.formal.find(x => String(x.recordId) === d.dataset.syncDiff);
      root.ReportView.bindDiff(d, formal && formal.payload, r);
    });
  }
  function localAudit(el, records, areas, configured, openRecord) {
    if (!el) return;
    const from = el.querySelector('[data-local-from]').value, to = el.querySelector('[data-local-to]').value;
    const area = el.querySelector('[data-local-area]').value;
    const out = el.querySelector('[data-local-results]');
    if (from && to && from > to) { out.textContent = '开始日期不能晚于结束日期'; return; }
    const filtered = records.filter(r => (!from || r.date >= from) && (!to || r.date <= to))
      .map(r => ({ recordId: r.id, date: r.date, teamCode: '', projectCode: 'local', payload: r }));
    const findings = R.auditLedger(filtered, () => areas).map(f => ({ ...f, issues: f.issues.filter(i => !area ||
      i.fromAreaId === area || i.toAreaId === area || (i.candidates || []).includes(area)) })).filter(f => f.issues.length);
    out.innerHTML = findings.length ? findings.map((f, n) => '<article class="audit-issue"><b>' + e(f.record.date) + '</b>' +
      f.issues.map(i => '<p>' + e(root.ReportView.issueText(i, null)) + '</p>').join('') +
      (!configured ? '<button type="button" class="btn mini" data-local-edit="' + n + '">打开现有编辑</button>' : '') + '</article>').join('') :
      '<p class="hint">没有发现符合条件的异常。</p>';
    if (configured) out.insertAdjacentHTML('afterbegin', '<p class="hint">云端正式日报请在项目部管理端核对。</p>');
    out.querySelectorAll('[data-local-edit]').forEach(b => b.onclick = () => openRecord(findings[Number(b.dataset.localEdit)].record));
  }
  root.WorkerReportUI = { renderSync, localAudit };
})(globalThis);