const VERSION = 'v1.28.4';
const CACHE = 'workload-' + VERSION;

const ASSETS = [
  './',
  './index.html',
  './admin.html',
  './manifest.webmanifest',
  './admin-manifest.webmanifest',
  './css/style.css',
  './css/admin.css',
  './js/app.js',
  './js/admin-console.js',
  './js/part-areas.js',
  './js/report-tools.js',
  './js/report-view.js',
  './js/org-area-audit.js',
  './js/worker-report-ui.js',
  './js/model-search.js',
  './css/report.css',
  './js/pdf-parse.js',
  './models/projects.json',
  './vendor/three.min.js',
  './vendor/pdf.min.mjs',
  './vendor/pdf.worker.min.mjs',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      // 绕过 HTTP 缓存，确保安装的新版 SW 缓存的是当前线上文件
      .then(cache => Promise.all(ASSETS.map(u => fetch(new Request(u, { cache: 'reload' })).then(resp => {
        if (resp && resp.ok) return cache.put(u, resp);
      }).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith('workload-') && !k.startsWith('workload-models-') && k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  // 版本检查文件永远走网络，不缓存
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/updates.json')) return;
  // 模型包（index/manifest/零件/缓存文件）不走 Service Worker 缓存，始终由页面按需网络/独立模型缓存处理
  if (url.pathname.indexOf('/models/') !== -1) return;
  // v1.19.0: API 请求（审核状态/日报列表等）永远走网络，绝不能被 SW 缓存成旧状态
  if (url.pathname.indexOf('/api/') !== -1) return;

  // v1.28.4: 静态资源改回 stale-while-revalidate —— 有缓存立即返回（打开秒开），
  // 后台静默拉最新写回缓存；无缓存才等网络。版本检查/模型/api 已在上面排除，永远走网络。
  const cacheKey = url.origin + url.pathname;
  const cacheP = caches.open(CACHE);
  const cachedP = cacheP.then(cache => cache.match(req, { ignoreSearch: true })).catch(() => null);
  const netP = fetch(req, { cache: 'reload' }).then(resp => {
    if (resp && resp.ok && resp.type === 'basic') {
      const copy = resp.clone();
      cacheP.then(cache => cache.put(cacheKey, copy)).catch(() => {});
    }
    return resp;
  });
  event.waitUntil(netP.catch(() => {}));
  event.respondWith((async () => {
    const cached = await cachedP;
    if (cached) return cached;
    try {
      const resp = await netP;
      if (resp && resp.ok) return resp;
    } catch (e) {}
    if (req.mode === 'navigate') {
      const fallback = await cacheP.then(cache => cache.match(/admin\.html$/.test(url.pathname) ? './admin.html' : './index.html')).catch(() => null);
      if (fallback) return fallback;
    }
    return new Response('离线状态下无法加载此资源', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  })());
});
