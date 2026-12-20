// Service Worker：讓書庫可安裝成 App，並快取頁面與讀過的書
// 修改網站檔案後，把版本號加一，讓使用者取得新版
const VERSION = 'v10';
const SHELL = `ebl-shell-${VERSION}`;
const BOOKS = 'ebl-books'; // 讀過的書檔、封面、函式庫與字型，跨版本保留
const NETWORK_TIMEOUT = 4000; // 網路太慢時改用快取（毫秒）

const SHELL_FILES = [
  './', 'index.html', 'hsingyun.html', 'cbeta.html', 'reader.html', 'manifest.webmanifest', 'books.json',
  'css/style.css', 'css/fonts.css', 'js/common.js', 'js/app.js', 'js/reader.js', 'js/hy-api.js', 'js/hsingyun.js',
  'js/cbeta.js', 'cbeta/index.json',
  'icons/icon-192.png', 'icons/favicon-32.png',
];

self.addEventListener('install', e => {
  // cache: 'reload' 略過瀏覽器的 HTTP 快取，確保存進來的是同一版的新檔案
  e.waitUntil(caches.open(SHELL)
    .then(c => c.addAll(SHELL_FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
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
  if (/^(books|covers|vendor|fonts)\//.test(path)) {
    e.respondWith(cacheFirst(req, BOOKS));   // 大檔案：讀過一次就存著
  } else if (/^cbeta\/(?!index\.json)/.test(path)) {
    e.respondWith(networkFirst(req, BOOKS)); // 讀過的經文：有網路拿最新版，離線也能讀
  } else {
    e.respondWith(networkFirst(req, SHELL)); // 頁面、樣式、程式、書目：永遠先拿最新版
  }
});

// 先向網路要最新版（向伺服器確認，不用瀏覽器暫存）；離線或太慢時才用快取
async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const key = stripSearch(req.url); // reader.html?id=… 這類網址共用同一份快取
  const network = fetch(req, { cache: 'no-cache' }).then(res => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  const timeout = new Promise(resolve => setTimeout(resolve, NETWORK_TIMEOUT));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch { /* 離線 */ }
  const hit = await cache.match(key);
  if (hit) { network.catch(() => {}); return hit; }
  return network; // 沒有快取就繼續等網路
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200) cache.put(req, res.clone()).catch(() => {});
  return res;
}

function stripSearch(href) {
  const u = new URL(href);
  u.search = '';
  return u.toString();
}
