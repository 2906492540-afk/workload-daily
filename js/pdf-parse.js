// 读取图纸 PDF 的材料清单（Assembly list）。
// 支持页面旋转、跨页扫描；返回区域名、图号、清单条目。

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function inferAreaFromCode(full) {
  const parts = String(full).split('-');
  if (parts.length >= 5 && /^WP$/i.test(parts[0])) {
    const raw = parts.slice(2, -2).join('-');
    return raw.replace(/^PR(\d+)/i, 'PR-$1');
  }
  return parts.slice(0, -2).join('-');
}

export async function parseDrawingPdf(arrayBuffer, filename = '') {
  let pdfjs;
  try {
    pdfjs = await import('../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  } catch (e) {
    throw new Error('PDF 解析组件加载失败，请检查网络后重试');
  }

  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(arrayBuffer),
      isEvalSupported: false,
      useSystemFonts: true
    }).promise;
  } catch (e) {
    throw new Error('无法打开这个 PDF：' + (e && e.message ? e.message : e));
  }

  const tokens = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      for (const it of textContent.items) {
        if (!it.str || !it.str.trim()) continue;
        const m = pdfjs.Util.transform(viewport.transform, it.transform);
        tokens.push({ str: it.str.trim(), x: m[4], y: m[5], page: p });
      }
    }
  } finally {
    try { await doc.destroy(); } catch (e) { /* ignore */ }
  }

  if (!tokens.length) {
    throw new Error('这个 PDF 没有文字层，无法自动提取材料清单。请使用 CAD 导出的文字版 PDF。');
  }

  // 按页、从上到下、从左到右排序，然后把同一行的文字拼成一行
  tokens.sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const rows = [];
  let cur = [];
  let lastY = null;
  let lastPage = null;
  for (const t of tokens) {
    if (lastPage !== null && (t.page !== lastPage || Math.abs(t.y - lastY) > 3.5)) {
      if (cur.length) rows.push(cur);
      cur = [];
    }
    cur.push(t);
    lastY = t.y;
    lastPage = t.page;
  }
  if (cur.length) rows.push(cur);

  const rowRe = /(\d{1,4})\s*\|\s*(WP-[A-Za-z0-9._-]+)\s*\|\s*([^|]+?)\s*\|\s*(\d+(?:\.\d+)?)\s*\|\s*(\d+(?:\.\d+)?)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/;
  const map = new Map();
  for (const row of rows) {
    const line = row.slice().sort((a, b) => a.x - b.x).map(t => t.str).join(' | ');
    const m = line.match(rowRe);
    if (!m) continue;
    const full = m[2];
    if (map.has(full)) continue;
    const qty = Number(m[5]);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const parts = full.split('-');
    const code = parts.length >= 3 ? parts.slice(-2).join('-') : full;
    map.set(full, {
      sn: Number(m[1]),
      full,
      code,
      spec: m[3].trim(),
      length: Number(m[4]) || 0,
      qty,
      single: round2(m[6]),
      total: round2(m[7])
    });
  }

  if (!map.size) {
    throw new Error('没有在 PDF 里找到材料清单（Assembly list）。请确认图纸包含编号为 WP-... 的清单表格。');
  }

  // 如果同一编号在不同行重复出现，只保留第一条；按类型+序号排序
  const items = Array.from(map.values());
  items.sort((a, b) => {
    const ta = a.code.split('-').slice(0, -1).join('-');
    const tb = b.code.split('-').slice(0, -1).join('-');
    if (ta !== tb) return ta.localeCompare(tb);
    return (parseInt(a.code.split('-').pop(), 10) || 0) - (parseInt(b.code.split('-').pop(), 10) || 0);
  });

  const totals = {
    codes: items.length,
    qty: items.reduce((s, it) => s + it.qty, 0),
    weight: round2(items.reduce((s, it) => s + it.total, 0))
  };

  const allText = tokens.map(t => t.str).join(' ');
  let drawingNo = '';
  const docMatch = allText.match(/Company\s*Doc\.?\s*No\.?\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9._-]+)/i);
  if (docMatch) drawingNo = docMatch[1].replace(/[.,;]+$/, '');
  if (!drawingNo) {
    const fnMatch = String(filename).match(/([A-Z]{2,}-[A-Z0-9]+(?:-[A-Z0-9]+)+)/);
    if (fnMatch) drawingNo = fnMatch[1];
  }

  const areaName = inferAreaFromCode(items.find(it => /^WP-/i.test(it.full))?.full || items[0].full) || '新区域';

  return { areaName, drawingNo, items, totals };
}
