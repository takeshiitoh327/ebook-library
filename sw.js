// Service Worker：讓書庫可安裝成 App，並快取頁面與讀過的書
// 修改網站檔案後，把版本號加一，讓使用者取得新版
const VERSION = 'v3';
const SHELL = `ebl-shell-${VERSION}`;
const BOOKS = 'ebl-books'; // 讀過的書檔、封面、函式庫與字型，跨版本保留

const SHELL_FILES = [
  './', 'index.html', 'hsingyun.html', 'reader.html', 'manifest.webmanifest',
  'css/style.css', 'css/fonts.css', 'js/common.js', 'js/app.js', 'js/reader.js', 'js/hy-api.js', 'js/hsingyun.js',
  'icons/icon-192.png', 'icons/favicon-32.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('ebl-shell-') && key !== SHELL) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  // 只處理本站的 GET；全集 API 等外部請求與分段下載（PDF）直接交給網路
  if (req.method !== 'GET' || url.origin !== location.origin || req.headers.has('range')) return;

  const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);

  if (path === 'books.json') {
    e.respondWith(networkFirst(req, SHELL));
  } else if (/^(books|covers|vendor|fonts)\//.test(path)) {
    e.respondWith(cacheFirst(req, BOOKS));
  } else {
    e.respondWith(staleWhileRevalidate(req, SHELL));
  }
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    return (await cache.match(req)) || Promise.reject(err);
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200) cache.put(req, res.clone()).catch(() => {});
  return res;
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  // reader.html?id=… 這類網址共用同一份頁面快取
  const hit = await cache.match(req, { ignoreSearch: true });
  const update = fetch(req).then(res => {
    if (res.ok) cache.put(stripSearch(req), res.clone());
    return res;
  });
  if (hit) {
    update.catch(() => {});
    return hit;
  }
  return update;
}

function stripSearch(req) {
  const u = new URL(req.url);
  u.search = '';
  return u.toString();
}
