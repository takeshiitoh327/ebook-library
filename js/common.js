// 共用工具：書目載入、本機儲存、封面產生
const Store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('ebl:' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem('ebl:' + key, JSON.stringify(value)); } catch { /* 空間不足或無痕模式 */ }
  },
};

// 電子紙模式：所有頁面都套用黑白高對比、無動畫的樣式
if (Store.get('readerSettings', {}).eink) document.documentElement.classList.add('eink');

const Library = {
  async load() {
    const res = await fetch('books.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('無法載入 books.json');
    const data = await res.json();
    return (data.books || data).map(b => ({
      ...b,
      format: (b.format || b.file.split('.').pop()).toLowerCase(),
      tags: b.tags || [],
    }));
  },
  progress(id) { return Store.get('progress', {})[id] || null; },
  saveProgress(id, data) {
    const all = Store.get('progress', {});
    all[id] = { ...all[id], ...data, updated: Date.now() };
    Store.set('progress', all);
  },
  favorites() { return new Set(Store.get('favorites', [])); },
  toggleFavorite(id) {
    const favs = this.favorites();
    favs.has(id) ? favs.delete(id) : favs.add(id);
    Store.set('favorites', [...favs]);
    return favs.has(id);
  },
};

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// 沒有封面圖時，以書名產生固定配色的封面
function coverHtml(book) {
  if (book.cover) {
    return `<img src="${escapeHtml(book.cover)}" alt="${escapeHtml(book.title)} 封面" loading="lazy">`;
  }
  let h = 0;
  for (const ch of book.title) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `<div class="gen-cover" style="--h:${h}">
    <span class="gen-title">${escapeHtml(book.title)}</span>
    <span class="gen-author">${escapeHtml(book.author || '')}</span>
  </div>`;
}

// 全站深色模式（書庫頁）
(function initSiteTheme() {
  const saved = Store.get('siteTheme', null);
  if (saved) document.documentElement.dataset.theme = saved;
  document.addEventListener('click', e => {
    if (e.target.id !== 'themeToggle') return;
    const isDark = document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const next = isDark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    Store.set('siteTheme', next);
  });
})();

// PWA：註冊 Service Worker，並在瀏覽器允許時顯示「安裝 App」按鈕
if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
(function initInstall() {
  let deferred = null;
  const btn = () => document.getElementById('installBtn');
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    if (btn()) btn().hidden = false;
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    if (btn()) btn().hidden = true;
  });
  document.addEventListener('click', async e => {
    if (e.target.id !== 'installBtn' || !deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    e.target.hidden = true;
  });
})();
