/* Browser helpers shared by the worker and project consoles. */
(function (root) {
  'use strict';
  const cache = new Map();
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function loadArea(area, file = 'parts') {
    if (!area) return null;
    const key = file + ':' + area;
    if (!cache.has(key)) {
      const promise = (async () => {
        const url = new URL('./models/' + encodeURIComponent(area) + '/' + file + '.json', location.href).href;
        let res;
        try { if ('caches' in root) res = await caches.match(url, { ignoreSearch: true }); } catch {}
        if (!res) {
          try { res = await fetch(url); } catch { return null; }
        }
        if (!res.ok) return null;
        try {
          const data = await res.json();
          if (file === 'bom') return new Map((data.rows || []).map(p => [String(p.mark),
            p.single != null && Number.isFinite(Number(p.single)) ? Number(p.single) : null]));
          return new Map((data.parts || []).map(p => [String(p.id),
            p.weight != null && Number.isFinite(Number(p.weight)) ? Number(p.weight) : null]));
        } catch { return null; }
      })();
      cache.set(key, promise);
      promise.then(v => { if (!v) cache.delete(key); });
    }
    return cache.get(key);
  }
  async function weights(areas, file = 'parts') {
    const maps = new Map(await Promise.all([...new Set(areas.filter(Boolean))].map(async a => [a, await loadArea(a, file)])));
    return (area, id) => {
      const map = maps.get(area);
      return map && map.has(String(id)) ? map.get(String(id)) : null;
    };
  }
  function bindDiff(details, before, after) {
    if (!details) return;
    const body = details.querySelector('.report-diff-body');
    if (!body) return;
    let started = false;
    const show = async () => {
      if (!details.open || started) return;
      started = true;
      body.innerHTML = root.WorkloadReports.diffHtml(before, after);
      const parts = [...(before && before.parts || []), ...(after && after.parts || [])].map(p => p && p.areaId);
      const works = [...(before && before.works || []), ...(after && after.works || [])].map(w => w && w.areaId);
      const [weight, workWeight] = await Promise.all([weights(parts), weights(works, 'bom')]);
      body.innerHTML = root.WorkloadReports.diffHtml(before, after, weight, workWeight);
    };
    details.addEventListener('toggle', show);
    if (details.open) show();
  }
  function issueText(issue, weight) {
    const labels = { missing: '缺少工段', wrong: '归属异常', unresolved: '待人工核实', collision: '跨工段同编号', duplicate: '同工段重复' };
    const change = issue.toAreaId && root.WorkloadReports.estimateChange(issue, weight);
    const ton = !issue.toAreaId ? '' : change == null ? ' · 重量变化暂无法估算' : ' · 重量变化约 ' + (change > 0 ? '+' : '') + change.toFixed(3) + ' t';
    return (labels[issue.kind] || issue.kind) + ' · ' + (issue.mark || issue.partId) +
      ' · ' + (issue.fromAreaId || '未归属') + (issue.toAreaId ? ' → ' + issue.toAreaId : '') + ' · ' + issue.reason + ton;
  }
  root.ReportView = { esc, weights, bindDiff, issueText };
})(globalThis);