/* Search the currently loaded model. Shared by the page and local tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ModelSearch = api;
})(globalThis, function () {
  'use strict';

  function normalize(value) {
    return String(value == null ? '' : value).normalize('NFKC').toLowerCase()
      .replace(/[×✕*]/g, 'x')
      .replace(/[\s\-‐‑‒–—―_，,；;|/\\:：()（）【】\[\]]+/g, '');
  }

  function createIndex(parts, labelForKind) {
    const label = labelForKind || (kind => kind || '');
    return (Array.isArray(parts) ? parts : []).filter(p => p && p.selectable && p.id != null).map((part, order) => {
      const mark = normalize(part.mark), id = normalize(part.id), spec = normalize(part.spec);
      const fields = [
        part.mark, part.id, part.fullMark, part.assembly, part.spec, part.kind, label(part.kind), part.axis,
        part.axis && '轴' + part.axis, part.elevation, part.elevation && '标高' + part.elevation,
        part.length, part.length && '长' + part.length, part.orientText
      ].map(normalize).filter(Boolean);
      return { part, order, mark, id, spec, full: normalize(part.fullMark), fields };
    });
  }

  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
  function search(index, query) {
    const raw = String(query || '').trim();
    const whole = normalize(raw);
    if (!whole) return [];
    const tokens = raw.split(/[\s，,；;|]+/).map(normalize).filter(Boolean);
    const matches = [];
    for (const entry of index || []) {
      if (!tokens.every(token => entry.fields.some(field => field.includes(token)))) continue;
      const { mark, id, spec, full } = entry;
      let rank = 8;
      if (mark === whole) rank = 0;
      else if (id === whole) rank = 1;
      else if (full === whole) rank = 1;
      else if (spec === whole) rank = 2;
      else if (mark && mark.startsWith(whole)) rank = 3;
      else if (id && id.startsWith(whole)) rank = 4;
      else if (spec && spec.startsWith(whole)) rank = 5;
      else if (mark && mark.includes(whole)) rank = 6;
      else if (spec && spec.includes(whole)) rank = 7;
      matches.push({ entry, rank });
    }
    matches.sort((a, b) => a.rank - b.rank ||
      collator.compare(String(a.entry.part.mark || ''), String(b.entry.part.mark || '')) ||
      collator.compare(String(a.entry.part.axis || ''), String(b.entry.part.axis || '')) ||
      a.entry.order - b.entry.order);
    return matches.map(match => match.entry.part);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function bind(options) {
    const doc = options.document || document;
    const wrap = doc.getElementById('modelSearchBar');
    const input = doc.getElementById('modelSearchInput');
    const panel = doc.getElementById('modelSearchResults');
    const list = doc.getElementById('modelSearchList');
    const count = doc.getElementById('modelSearchCount');
    const clear = doc.getElementById('modelSearchClear');
    const more = doc.getElementById('modelSearchMore');
    const filters = doc.getElementById('modelSearchFilters');
    if (!wrap || !input || !panel || !list || !count || !clear || !more || !filters) return null;
    const pageSize = 30;
    const states = { rest: '未装', today: '今日已选', green: '已装' };
    let opened = false, composing = false, mode = 'all', limit = pageSize, shown = [], active = -1;

    function fitResults() {
      const win = doc.defaultView;
      if (!opened || !win || !panel.getBoundingClientRect || !list.style) return;
      const viewport = win.visualViewport;
      const bottom = viewport ? viewport.offsetTop + viewport.height : win.innerHeight;
      if (!Number.isFinite(bottom)) return;
      const top = panel.getBoundingClientRect().top;
      const controls = filters.offsetHeight + count.offsetHeight + (more.hidden ? 0 : more.offsetHeight) + 24;
      list.style.maxHeight = Math.max(48, Math.min(340, bottom - top - controls - 8)) + 'px';
    }
    function close() {
      opened = false;
      panel.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function markActive(scroll) {
      const rows = list.querySelectorAll('[data-search-part]');
      rows.forEach((row, i) => row.setAttribute('aria-selected', i === active ? 'true' : 'false'));
      if (active >= 0 && rows[active]) {
        input.setAttribute('aria-activedescendant', rows[active].id);
        if (scroll && rows[active].scrollIntoView) rows[active].scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    function render(resetLimit) {
      if (resetLimit) limit = pageSize;
      const query = input.value.trim();
      const candidates = query ? search(options.getIndex(), query) : (options.getRecent() || []);
      const all = candidates.filter(p => mode === 'all' || options.getState(p.id) === mode);
      shown = all.slice(0, limit);
      const labelCounts = new Map();
      for (const p of shown) {
        const key = String(p.mark || p.spec || '');
        labelCounts.set(key, (labelCounts.get(key) || 0) + 1);
      }
      active = shown.length ? 0 : -1;
      clear.hidden = !input.value;
      count.textContent = query ? '找到 ' + all.length + ' 件' : '最近定位';
      if (query && shown.length < all.length) count.textContent += ' · 已显示 ' + shown.length + ' 件';
      more.hidden = shown.length >= all.length;
      filters.querySelectorAll('[data-search-filter]').forEach(btn => {
        btn.setAttribute('aria-pressed', btn.dataset.searchFilter === mode ? 'true' : 'false');
      });
      list.innerHTML = shown.length ? shown.map((p, i) => {
        const state = options.getState(p.id);
        const label = p.mark || p.spec || options.labelForKind(p.kind);
        const details = [options.labelForKind(p.kind), p.spec, p.axis && (String(p.axis).includes('轴') ? p.axis : '轴 ' + p.axis),
          p.elevation && '标高 ' + p.elevation, p.length && '长 ' + p.length,
          labelCounts.get(String(p.mark || p.spec || '')) > 1 && 'ID ' + p.id].filter(Boolean).join(' · ');
        return '<button type="button" class="model-search-item" role="option" tabindex="-1" id="modelSearchOption' + i +
          '" data-search-part="' + escapeHtml(p.id) + '"><span class="model-search-item-head"><b>' + escapeHtml(label) +
          '</b><span class="model-search-state">' + escapeHtml(states[state] || '') + '</span></span><small>' +
          escapeHtml(details) + '</small></button>';
      }).join('') : '<div class="model-search-empty">' +
        (query ? '没有匹配的主件，请检查编号、规格或调整状态筛选。' : '输入编号、规格或轴线，也可从最近定位中选择。') + '</div>';
      markActive(false);
      fitResults();
    }
    function open(resetLimit) {
      if (options.canOpen && !options.canOpen()) return;
      opened = true;
      panel.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      render(resetLimit);
    }
    function locate(index) {
      const part = shown[index];
      if (!part) return;
      close();
      input.blur();
      options.onLocate(part);
    }
    input.addEventListener('focus', () => open(true));
    input.addEventListener('click', () => { if (!opened) open(true); });
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; open(true); });
    input.addEventListener('input', () => { if (!composing) open(true); });
    input.addEventListener('keydown', e => {
      if (composing || e.isComposing) return;
      if (e.key === 'Escape') { if (opened) { e.preventDefault(); close(); } return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!opened) { open(true); return; }
        if (!shown.length) return;
        active = Math.max(0, Math.min(shown.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
        markActive(true);
      } else if (e.key === 'Enter' && opened) {
        e.preventDefault();
        if (active >= 0) locate(active);
      }
    });
    clear.addEventListener('click', () => { input.value = ''; input.focus(); open(true); });
    list.addEventListener('click', e => {
      const row = e.target.closest('[data-search-part]');
      if (row && list.contains(row)) locate(shown.findIndex(p => String(p.id) === row.dataset.searchPart));
    });
    filters.addEventListener('click', e => {
      const btn = e.target.closest('[data-search-filter]');
      if (!btn) return;
      mode = ['all', 'rest', 'today', 'green'].includes(btn.dataset.searchFilter) ? btn.dataset.searchFilter : 'all';
      open(true);
    });
    more.addEventListener('click', () => {
      const previous = shown.length;
      limit += pageSize;
      render(false);
      if (previous < shown.length) { active = previous; markActive(true); }
    });
    doc.addEventListener('pointerdown', e => { if (opened && !wrap.contains(e.target)) close(); });
    doc.addEventListener('focusin', e => { if (opened && !wrap.contains(e.target)) close(); });
    if (doc.defaultView) {
      doc.defaultView.addEventListener('resize', fitResults);
      if (doc.defaultView.visualViewport) {
        doc.defaultView.visualViewport.addEventListener('resize', fitResults);
        doc.defaultView.visualViewport.addEventListener('scroll', fitResults);
      }
    }
    return {
      close,
      reset() {
        close();
        input.value = '';
        clear.hidden = true;
        mode = 'all'; limit = pageSize; shown = []; active = -1;
      }
    };
  }

  return { normalize, createIndex, search, bind };
});
