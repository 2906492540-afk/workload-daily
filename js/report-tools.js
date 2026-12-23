/* Shared business rules for report review and area corrections. */
(function (root) {
  'use strict';
  const text = v => String(v == null ? '' : v).trim();
  const comparable = v => text(v).toUpperCase().replace(/\s+/g, '').replace(/[×＊*]/g, 'X');
  const list = v => Array.isArray(v) ? v : [];
  const esc = v => text(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const areaSet = areas => new Set(list(areas).map(a => text(typeof a === 'string' ? a : a && a.id)).filter(Boolean));

  function candidates(part, areas) {
    const id = text(part && part.id), allowed = areaSet(areas);
    if (!id || !allowed.size) return [];
    const variants = (root.PART_AREA_COLLISIONS || {})[id];
    if (!Array.isArray(variants)) {
      const areaId = text((root.PART_AREA_MAP || {})[id]);
      return allowed.has(areaId) ? [areaId] : [];
    }
    let matches = variants.filter(v => allowed.has(text(v.areaId)));
    if (text(part.mark)) matches = matches.filter(v => comparable(v.mark) === comparable(part.mark));
    if (text(part.spec)) matches = matches.filter(v => comparable(v.spec) === comparable(part.spec));
    return [...new Set(matches.map(v => text(v.areaId)).filter(Boolean))];
  }

  function auditRecord(payload, areas) {
    const parts = list(payload && payload.parts);
    const issues = [];
    parts.forEach((p, index) => {
      if (!p || !text(p.id)) return;
      const from = text(p.areaId), possible = candidates(p, areas);
      const collision = !!((root.PART_AREA_COLLISIONS || {})[text(p.id)]);
      const common = { index, partId: text(p.id), mark: text(p.mark), partKind: text(p.kind), qty: Number(p.qty) || 1, fromAreaId: from, candidates: possible };
      if (possible.length !== 1) {
        issues.push({ ...common, kind: 'unresolved', reason: possible.length ? '多个工段均可能匹配' : '当前项目模型证据不足' });
      } else if (from !== possible[0]) {
        issues.push({ ...common, kind: from ? 'wrong' : 'missing', toAreaId: possible[0],
          reason: collision ? '模型编号与规格匹配' : '项目内模型编号唯一' });
      } else if (collision) {
        issues.push({ ...common, kind: 'collision', reason: '该编号在模型中跨工段重复，已按规格核对' });
      }
    });
    return issues;
  }

  function applyAreaChanges(payload, areas, changes) {
    if (!payload || !Array.isArray(payload.parts) || !Array.isArray(changes) || !changes.length) throw new Error('缺少构件变更');
    const result = JSON.parse(JSON.stringify(payload)), seen = new Set();
    for (const c of changes) {
      const i = Number(c && c.index), p = result.parts[i];
      if (!Number.isInteger(i) || i < 0 || seen.has(i) || !p || text(p.id) !== text(c.partId) ||
          text(p.areaId) !== text(c.fromAreaId)) throw new Error('构件已变化，请重新核对');
      const possible = candidates(p, areas), to = text(c.toAreaId);
      if (possible.length !== 1 || possible[0] !== to || to === text(p.areaId)) throw new Error('目标工段缺少唯一模型依据');
      seen.add(i);
      p.areaId = to;
    }
    return result;
  }

  function auditLedger(records, areasFor) {
    const seen = new Map(), result = [];
    for (const rec of list(records)) {
      const areas = areasFor(rec), payload = rec.payload || {};
      const issues = auditRecord(payload, areas);
      list(payload.parts).forEach((p, index) => {
        if (!p || !text(p.id)) return;
        const possible = candidates(p, areas);
        const area = text(p.areaId) || (possible.length === 1 ? possible[0] : '');
        if (!area) return;
        const key = JSON.stringify([text(rec.projectCode), area, text(p.id)]);
        const previous = seen.get(key);
        if (previous) issues.push({ index, partId: text(p.id), mark: text(p.mark), fromAreaId: area,
          kind: 'duplicate', reason: '同工段构件也出现在 ' + previous, candidates: [] });
        else seen.set(key, text(rec.date) + ' ' + text(rec.teamCode));
      });
      if (issues.length) result.push({ record: rec, issues });
    }
    return result;
  }

  function estimateChange(change, partWeight) {
    if (change.partKind === 'bolt') return 0;
    if (typeof partWeight !== 'function') return null;
    const from = text(change.fromAreaId), to = text(change.toAreaId), id = text(change.partId);
    const a = from ? partWeight(from, id) : 0, b = partWeight(to, id);
    return a == null || b == null ? null : (b - a) * (Number(change.qty) || 1) / 1000;
  }

  function rowsFor(payload) {
    const p = payload || {}, groups = { '人工': new Map(), '机具': new Map(), '工程量': new Map(), '构件': new Map(), '其他': new Map() };
    function add(group, key, label, value, extra = {}) {
      const map = groups[group], old = map.get(key);
      if (old && typeof value === 'number' && typeof old.value === 'number') old.value += value;
      else map.set(key, { label, value, ...extra });
    }
    const labor = p.labor || {};
    if (labor.main || labor.rig) {
      for (const [section, data] of Object.entries(labor)) {
        if (!data || typeof data !== 'object') continue;
        for (const [key, value] of Object.entries(data)) if (Number.isFinite(Number(value)) && Number(value) !== 0)
          add('人工', section + ':' + key, (section === 'main' ? '主体' : section === 'rig' ? '起重' : section) + ' ' +
            ({ cn: '中方', wp: '巴工', kg: '阿工', pk: '巴工', ag: '阿工', otPeople: '加班人数', otHours: '加班小时' }[key] || key), Number(value));
      }
    } else if (p.manpower) {
      add('人工', 'legacy', '旧版人工', JSON.stringify(p.manpower));
    }
    list(p.machinery).forEach(m => {
      const key = JSON.stringify([text(m.name), text(m.unit), Number(m.hours) || 0]);
      add('机具', key, [text(m.name), text(m.unit), (Number(m.hours) || 0) + '小时'].join(' · '), Number(m.count) || 0);
    });
    list(p.tasks).forEach(t => {
      const label = [t.area, t.axis, t.typeName, t.desc, t.status, t.unit, t.issue].map(text).filter(Boolean).join(' · ');
      add('工程量', 'task:' + label, label, Number(t.qty) || 0);
    });
    list(p.works).forEach(w => {
      const area = text(w.areaId), desc = text(w.desc);
      list(w.codes).forEach(code => add('工程量', JSON.stringify(['work', area, desc, code]), [area, code, desc].filter(Boolean).join(' · '), 1));
      if (!list(w.codes).length && desc) add('工程量', JSON.stringify(['desc', area, desc]), area + ' ' + desc, '有');
    });
    list(p.parts).forEach(part => {
      const id = text(part.id), areaId = text(part.areaId), mark = text(part.mark);
      add('构件', JSON.stringify([areaId, id, mark, text(part.spec)]),
        [areaId || '未归属', mark || id, text(part.spec)].filter(Boolean).join(' · '), Number(part.qty) || 1,
        { id, areaId, mark, spec: text(part.spec) });
    });
    for (const key of ['plan', 'manualIssues', 'areaStatus', 'ignored']) {
      const value = p[key];
      if (value && (typeof value !== 'object' || Object.keys(value).length)) add('其他', key, key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    return groups;
  }

  function diffReports(before, after, partWeight, workWeight) {
    const a = rowsFor(before), b = rowsFor(after), groups = [];
    for (const group of Object.keys(a)) {
      const old = new Map(a[group]), next = new Map(b[group]), rows = [];
      if (group === '构件') {
        const byIdentity = map => {
          const out = new Map();
          for (const [key, row] of map) {
            const id = JSON.stringify([row.id, row.mark, row.spec]);
            if (!out.has(id)) out.set(id, []);
            out.get(id).push(key);
          }
          return out;
        };
        const x = byIdentity(old), y = byIdentity(next);
        for (const [id, keys] of x) {
          const other = y.get(id);
          if (!other || keys.length !== 1 || other.length !== 1 || keys[0] === other[0]) continue;
          const l = old.get(keys[0]), r = next.get(other[0]);
          rows.push({ kind: '工段变化', label: r.label, before: l.label + ' × ' + l.value, after: r.label + ' × ' + r.value });
          old.delete(keys[0]); next.delete(other[0]);
        }
      }
      for (const key of new Set([...old.keys(), ...next.keys()])) {
        const l = old.get(key), r = next.get(key);
        if (l && r && l.value === r.value) continue;
        rows.push({ kind: !l ? '新增' : !r ? '删除' : '调整', label: (r || l).label,
          before: l ? String(l.value) : '—', after: r ? String(r.value) : '—' });
      }
      if (rows.length) groups.push({ name: group, rows });
    }
    let tonDelta = null;
    if (typeof partWeight === 'function') {
      const weight = p => {
        let total = 0;
        const covered = new Map();
        for (const part of list(p && p.parts)) {
          if (part.kind === 'bolt') continue;
          const area = text(part.areaId), id = text(part.id), qty = Number(part.qty) || 1;
          const w = partWeight(area, id);
          if (w == null) return null;
          total += w * qty;
          if (part.mark) {
            const key = JSON.stringify([area, text(part.mark)]);
            covered.set(key, (covered.get(key) || 0) + qty);
          }
        }
        for (const work of list(p && p.works)) {
          for (const code of list(work.codes)) {
            const key = JSON.stringify([text(work.areaId), text(code)]);
            if ((covered.get(key) || 0) > 0) { covered.set(key, covered.get(key) - 1); continue; }
            const w = typeof workWeight === 'function' ? workWeight(text(work.areaId), text(code)) : null;
            if (w == null) return null;
            total += w;
          }
        }
        return total / 1000;
      };
      const x = weight(before), y = weight(after);
      if (x != null && y != null) tonDelta = y - x;
    }
    return { groups, tonDelta };
  }

  function diffHtml(before, after, weight, workWeight) {
    const d = diffReports(before || {}, after || {}, weight, workWeight);
    const intro = !before ? '<p class="report-diff-note">首次提交</p>' : '';
    const hasQuantities = [before, after].some(p => p && (list(p.parts).length || list(p.works).some(w => list(w.codes).length)));
    const ton = d.tonDelta == null ? (hasQuantities && weight ? '<p>吨位变化暂无法估算</p>' : '') :
      '<p>工程重量变化约 ' + (d.tonDelta > 0 ? '+' : '') + d.tonDelta.toFixed(3) + ' t</p>';
    return '<div class="report-diff">' + intro + ton + (d.groups.length ? d.groups.map(g =>
      '<details open><summary>' + esc(g.name) + ' · ' + g.rows.length + ' 处</summary><div class="report-diff-grid">' +
      '<b>变化</b><b>当前正式版</b><b>本次提交版</b>' + g.rows.map(r =>
        '<span>' + esc(r.kind) + '<br><small>' + esc(r.label) + '</small></span><span>' + esc(r.before) +
        '</span><span>' + esc(r.after) + '</span>').join('') + '</div></details>').join('') : '<p>未发现可比较的变更</p>') + '</div>';
  }

  function syncState({ hasDraft, pending, uploading, error, review, localStamp, uploadedStamp, online, confirmedAt, cloudChanged }) {
    let label = '本地已保存';
    if (hasDraft) label = '本地草稿';
    if (pending) label = error ? '上传失败' : uploading ? '上传中' : '待上传';
    else if (cloudChanged) label = '云端有新版本';
    else if (review === 'pending') label = '待审核';
    else if (review === 'approved') label = '已通过';
    else if (review === 'rejected') label = '已退回';
    return { label, hasDraft: !!hasDraft, offline: !online, confirmedAt: confirmedAt || '', canRetry: !!pending && !!online && !uploading };
  }

  root.WorkloadReports = { candidates, auditRecord, auditLedger, applyAreaChanges, estimateChange, diffReports, diffHtml, syncState };
})(globalThis);