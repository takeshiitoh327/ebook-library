// 星雲大師全集（books.masterhsingyun.org）資料介面
// 內容著作權屬佛光山所有，此處僅即時讀取官方網站公開的資料，不另存內文。
const HY = {
  API: 'https://cpintro.fgs.org.tw/api/',
  SITE: 'https://books.masterhsingyun.org/mobileapp/',
  TREE_TTL: 30 * 24 * 3600 * 1000, // 目錄快取 30 天

  async get(path) {
    let res;
    try {
      res = await fetch(this.API + path);
    } catch {
      throw new Error(navigator.onLine === false ? '目前沒有網路連線，全集需要連網才能閱讀' : '連不上全集網站，請稍後再試');
    }
    if (!res.ok) throw new Error(`全集網站回應錯誤（HTTP ${res.status}）`);
    return res.json();
  },

  categories() { return this.get('cpbclass/getcpbclassalldata'); },
  books(categoryNo) { return this.get(`cpbook/getcpbookbybclassa/${categoryNo}`); },
  search(q) { return this.get(`cpbook/getcpbook/0/${encodeURIComponent(q)}`); },
  async bookName(bookNo) {
    const r = await this.get(`cpbook/getcpbookname/${bookNo}`);
    return Array.isArray(r) ? r[0] : r;
  },
  async content(chapterNo) {
    const r = await this.get(`cpchapter/getcpcontentsbyno/${chapterNo}`);
    const c = Array.isArray(r) ? r[0] : r;
    if (!c) throw new Error('找不到這個章節');
    return c;
  },

  // 章節名稱前的頁碼（如「p046　」）只留在資料裡，不顯示
  cleanName(name) { return String(name || '').replace(/^p\d+[\s　]*/, '').trim(); },
  pageNo(name) { const m = String(name || '').match(/^p(\d+)/); return m ? Number(m[1]) : null; },

  // 取得整本書的目錄樹；onProgress(已載入節點數)
  async tree(bookNo, onProgress) {
    const key = `hyTree:${bookNo}`;
    const cached = Store.get(key, null);
    if (cached && Date.now() - cached.time < this.TREE_TTL) return cached.tree;

    const toNode = c => ({ no: c.cpchapter_no, name: c.cpchapter_name, leaf: !!c.cpchapter_iscontents, children: [] });
    const roots = (await this.get(`cpchapter/getcpchapterbybook/${bookNo}`)).map(toNode);
    let loaded = roots.length;
    let queue = roots.filter(n => !n.leaf);
    while (queue.length) {
      const next = [];
      // 一次最多 6 個請求，避免對官網造成負擔
      for (let i = 0; i < queue.length; i += 6) {
        const batch = queue.slice(i, i + 6);
        const results = await Promise.all(batch.map(n => this.get(`cpchapter/getcpchapterbychapter/${n.no}`)));
        batch.forEach((n, j) => {
          n.children = results[j].map(toNode);
          loaded += n.children.length;
          next.push(...n.children.filter(c => !c.leaf));
        });
        onProgress?.(loaded);
      }
      queue = next;
    }
    Store.set(key, { time: Date.now(), tree: roots });
    return roots;
  },

  // 依閱讀順序攤平成可閱讀的章節，並附上所屬上層標題
  flatten(tree) {
    const out = [];
    const walk = (nodes, path) => {
      for (const n of nodes) {
        if (n.leaf) out.push({ no: n.no, name: n.name, path });
        else walk(n.children, [...path, n.name]);
      }
    };
    walk(tree, []);
    return out;
  },

  // 只保留安全的標籤與屬性
  sanitize(html) {
    const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
    const allowed = new Set(['BR', 'B', 'STRONG', 'I', 'EM', 'U', 'P', 'DIV', 'SPAN', 'IMG', 'SUP', 'SUB',
      'SMALL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH',
      'BLOCKQUOTE', 'HR', 'CENTER']);
    const drop = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA',
      'SELECT', 'LINK', 'META', 'SVG', 'MATH', 'NOSCRIPT', 'TEMPLATE', 'FRAME', 'FRAMESET', 'BASE']);
    const clean = el => {
      for (const child of [...el.children]) {
        if (drop.has(child.tagName)) { child.remove(); continue; }
        clean(child);
        if (!allowed.has(child.tagName)) { child.replaceWith(...child.childNodes); continue; }
        for (const attr of [...child.attributes]) {
          const keep = child.tagName === 'IMG' && (attr.name === 'alt' ||
            (attr.name === 'src' && /^https:\/\//i.test(attr.value)));
          if (!keep) child.removeAttribute(attr.name);
        }
        if (child.tagName === 'IMG') child.setAttribute('loading', 'lazy');
      }
    };
    const root = doc.body.firstElementChild;
    clean(root);
    return root.innerHTML;
  },
};
