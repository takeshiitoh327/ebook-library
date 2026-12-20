// 閱讀器：支援 EPUB / PDF / Markdown / TXT
(async function () {
  const $ = id => document.getElementById(id);
  const viewer = $('viewer');
  const params = new URLSearchParams(location.search);
  const id = params.get('id');

  const FONT_STACKS = {
    sans: '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif',
    serif: '"Noto Serif TC", "Songti TC", "PMingLiU", serif',
    oldsong: '"KingHwa_OldSong", "Noto Serif TC", "Songti TC", "PMingLiU", serif',
  };
  const settings = {
    fontSize: 18, theme: 'light', lineHeight: 1.8, fontFamily: 'oldsong',
    ...Store.get('readerSettings', {}),
  };
  // 預設字體改為京華老宋體：原本停在舊預設「黑體」的人改用老宋體一次，自己選過明體的不動
  if (!settings.oldSongDefault) {
    if (settings.fontFamily === 'sans') settings.fontFamily = 'oldsong';
    settings.oldSongDefault = true;
  }

  let book;
  try {
    if (params.get('src') === 'hy') {
      const hyNo = params.get('book');
      if (!/^\d+$/.test(hyNo || '')) throw new Error('書號不正確');
      book = { id: 'hy-' + hyNo, hyNo, title: '星雲大師全集', format: 'hy', file: '' };
      $('backLink').href = 'hsingyun.html';
      $('backLink').title = '回星雲大師全集';
    } else if (params.get('src') === 'cbeta') {
      const work = params.get('work');
      if (!/^[A-Z]{1,2}\d{3,4}[A-Za-z]?(-\d+)?$/.test(work || '')) throw new Error('經號不正確');
      book = { id: 'cb-' + work, cbWork: work, title: '佛經原典', format: 'cbeta', file: '' };
      $('backLink').href = 'cbeta.html';
      $('backLink').title = '回佛經原典';
    }
    if (!book) {
    const books = await Library.load();
    book = books.find(b => b.id === id);
    if (!book) throw new Error('找不到這本書');
    }
  } catch (err) {
    $('bookTitle').textContent = '錯誤';
    viewer.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
    return;
  }

  document.title = `${book.title} — 線上電子書書庫`;
  $('bookTitle').textContent = book.title;
  const saved = Library.progress(book.id) || {};

  // ---------- 共用 UI ----------
  function togglePanel(panel, other) {
    other.hidden = true;
    panel.hidden = !panel.hidden;
  }
  $('tocBtn').onclick = () => {
    togglePanel($('tocPanel'), $('settingsPanel'));
    if (!$('tocPanel').hidden) $('toc').querySelector('.current')?.scrollIntoView({ block: 'center' });
  };
  $('settingsBtn').onclick = () => togglePanel($('settingsPanel'), $('tocPanel'));
  viewer.addEventListener('click', () => { $('tocPanel').hidden = true; $('settingsPanel').hidden = true; });

  function dropParam(name) {
    const u = new URL(location.href);
    u.searchParams.delete(name);
    history.replaceState(null, '', u);
  }

  function setPercent(p) {
    $('percent').textContent = `${Math.round(p)}%`;
  }

  function buildToc(items, onPick) {
    const toc = $('toc');
    toc.innerHTML = '';
    const add = (list, level) => {
      for (const item of list) {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = '#';
        a.textContent = item.label.trim();
        a.style.paddingLeft = `${level * 1}em`;
        if (item.current) a.classList.add('current');
        if (item.done) a.classList.add('done');
        a.onclick = e => { e.preventDefault(); onPick(item); $('tocPanel').hidden = true; };
        li.appendChild(a);
        toc.appendChild(li);
        if (item.subitems?.length) add(item.subitems, level + 1);
      }
    };
    add(items, 0);
    if (!items.length) toc.innerHTML = '<li class="muted">（此書沒有目錄）</li>';
  }

  // 設定面板
  const engine = { applySettings() {}, prev() {}, next() {} };
  function applySettings() {
    Store.set('readerSettings', settings);
    document.body.dataset.readerTheme = settings.theme;
    document.body.style.setProperty('--reader-font-size', settings.fontSize + 'px');
    document.body.style.setProperty('--reader-line-height', settings.lineHeight);
    document.body.dataset.readerFont = settings.fontFamily;
    document.documentElement.classList.toggle('eink', !!settings.eink);
    $('einkMode').checked = !!settings.eink;
    updatePageNo();
    $('fontSizeLabel').textContent = settings.fontSize;
    $('lineHeight').value = settings.lineHeight;
    $('fontFamily').value = settings.fontFamily;
    document.querySelectorAll('[data-theme]').forEach(b =>
      b.classList.toggle('active', b.dataset.theme === settings.theme));
    engine.applySettings();
    if (settings.fontFamily === 'oldsong') loadOldSong();
    else $('fontNote').textContent = '';
  }

  // 京華老宋體檔案較大（約 35 MB），第一次選用時顯示下載狀態
  let oldSongReady = false;
  function loadOldSong() {
    const note = $('fontNote');
    if (oldSongReady) { note.textContent = '京華老宋體 © 特里王'; return; }
    note.textContent = '京華老宋體下載中（約 25 MB，只需下載一次），完成前先以明體顯示…';
    document.fonts.load('1em "KingHwa_OldSong"', '永').then(faces => {
      oldSongReady = faces.length > 0;
      if (settings.fontFamily !== 'oldsong') return;
      note.textContent = oldSongReady ? '京華老宋體 © 特里王' : '字型下載失敗，請檢查網路後再選一次';
      if (oldSongReady) engine.applySettings(); // 讓 EPUB 重新套用
    }).catch(() => { note.textContent = '字型下載失敗，請檢查網路後再選一次'; });
  }
  $('settingsPanel').addEventListener('click', e => {
    const t = e.target;
    if (t.dataset.font) {
      settings.fontSize = Math.min(32, Math.max(12, settings.fontSize + Number(t.dataset.font) * 2));
    } else if (t.dataset.theme) {
      settings.theme = t.dataset.theme;
    } else return;
    applySettings();
  });
  $('lineHeight').oninput = e => { settings.lineHeight = Number(e.target.value); applySettings(); };
  $('fontFamily').onchange = e => { settings.fontFamily = e.target.value; applySettings(); };
  $('einkMode').onchange = e => { settings.eink = e.target.checked; applySettings(); };

  // ---------- 電子紙模式：一次翻一個畫面，不用捲動 ----------
  const scrollBook = !['epub', 'pdf'].includes(book.format);
  function pageStep() {
    const top = document.querySelector('.reader-bar').offsetHeight;
    const bottom = $('pager').hidden ? 0 : $('pager').offsetHeight;
    const line = settings.fontSize * settings.lineHeight;
    return Math.max(100, innerHeight - top - bottom - line); // 留一行重疊，接得上前一頁
  }
  const maxScroll = () => document.documentElement.scrollHeight - innerHeight;
  function pageNext() {
    if (scrollY >= maxScroll() - 4) engine.next();
    else scrollTo({ top: Math.min(maxScroll(), scrollY + pageStep()), behavior: 'instant' });
  }
  function pagePrev() {
    if (scrollY > 4) scrollTo({ top: Math.max(0, scrollY - pageStep()), behavior: 'instant' });
  }
  function updatePageNo() {
    const el = $('pageNo');
    if (!settings.eink || !scrollBook) { el.textContent = ''; return; }
    const step = pageStep();
    const total = Math.max(1, Math.ceil(maxScroll() / step - 0.01) + 1);
    const at = scrollY >= maxScroll() - 4 ? total : Math.min(total, Math.floor(scrollY / step + 0.01) + 1);
    el.textContent = `${at} / ${total}`;
  }
  addEventListener('scroll', updatePageNo, { passive: true });
  addEventListener('resize', updatePageNo);
  new ResizeObserver(updatePageNo).observe(viewer);
  viewer.addEventListener('click', e => {
    if (!settings.eink) return;
    if (!$('tocPanel').hidden || !$('settingsPanel').hidden) return;
    if (e.target.closest('a, button, input, select, textarea, summary, label')) return;
    if (String(getSelection())) return;
    const x = e.clientX / innerWidth;
    if (x < 1 / 3) scrollBook ? pagePrev() : engine.prev();
    else if (x > 2 / 3) scrollBook ? pageNext() : engine.next();
  });

  $('prevBtn').onclick = () => engine.prev();
  $('nextBtn').onclick = () => engine.next();
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea')) return;
    if (settings.eink && scrollBook) {
      // 閱讀器的翻頁鍵通常送出 PageDown／PageUp
      const k = { PageDown: 1, ArrowDown: 1, ArrowRight: 1, ' ': 1, PageUp: -1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); k > 0 ? pageNext() : pagePrev(); }
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') engine.prev();
    if (e.key === 'ArrowRight' || e.key === 'PageDown') engine.next();
  });

  // ---------- 各格式 ----------
  applySettings();
  try {
    if (book.format === 'hy') await openHsingyun();
    else if (book.format === 'cbeta') await openCbeta();
    else if (book.format === 'epub') await openEpub();
    else if (book.format === 'pdf') await openPdf();
    else await openText();
  } catch (err) {
    console.error(err);
    viewer.innerHTML = `<p class="error">無法開啟此書：${escapeHtml(err.message)}</p>` +
      (book.file ? `<p class="error"><a href="${escapeHtml(book.file)}" download>直接下載檔案</a></p>` : '');
  }
  applySettings();

  // ===== 星雲大師全集（即時從官網讀取）=====
  async function openHsingyun() {
    viewer.classList.add('text-viewer');
    $('pager').hidden = false;
    $('prevBtn').disabled = $('nextBtn').disabled = true;

    let chapters = null;           // 依閱讀順序的章節
    let tree = null;
    let currentNo = null;
    let rendered = false;          // 目前章節內文是否已顯示
    let chapterName = saved.chapterName || '';
    let bookName = saved.bookName || '';
    const done = new Set(saved.read || []);

    if (bookName) setTitle(bookName);
    HY.bookName(book.hyNo).then(n => { if (n) { bookName = n; setTitle(n); } }).catch(() => {});

    function setTitle(n) {
      book.title = n;
      $('bookTitle').textContent = n;
      document.title = `${n} — 星雲大師全集`;
    }
    const indexOf = no => (chapters ? chapters.findIndex(c => c.no === no) : -1);

    function updateNav() {
      const i = indexOf(currentNo);
      $('prevBtn').disabled = i <= 0;
      $('nextBtn').disabled = i < 0 || i >= chapters.length - 1;
      const pos = viewer.querySelector('.chapter-pos');
      if (pos && i >= 0) pos.textContent = `${i + 1} / ${chapters.length}`;
      const crumb = viewer.querySelector('.crumb');
      if (crumb && i >= 0 && !crumb.textContent) crumb.textContent = chapters[i].path.map(HY.cleanName).join(' › ');
      renderToc();
    }

    function renderToc() {
      if (!tree) return;
      const firstLeaf = n => (n.leaf ? n : n.children.map(firstLeaf).find(Boolean));
      const map = nodes => nodes.map(n => ({
        label: (n.leaf && done.has(n.no) ? '✓ ' : '') + HY.cleanName(n.name),
        no: n.leaf ? n.no : firstLeaf(n)?.no,
        current: n.leaf && n.no === currentNo,
        done: n.leaf && done.has(n.no),
        subitems: n.leaf ? [] : map(n.children),
      }));
      buildToc(map(tree), item => item.no && show(item.no));
    }

    function save() {
      if (!currentNo || !rendered) return;
      const max = document.documentElement.scrollHeight - innerHeight;
      const ratio = max <= 4 ? 1 : Math.min(1, scrollY / max);
      if (ratio >= 0.95 && !done.has(currentNo)) { done.add(currentNo); renderToc(); }
      const i = indexOf(currentNo);
      const percent = i >= 0 ? ((i + ratio) / chapters.length) * 100 : (saved.percent || 0);
      setPercent(percent);
      Library.saveProgress(book.id, {
        chapter: currentNo, chapterName, scroll: ratio, percent,
        bookName: bookName || undefined, read: [...done],
      });
    }
    let st;
    addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(save, 300); });

    async function show(no, scrollRatio = 0) {
      currentNo = no;
      rendered = false;
      viewer.innerHTML = '<p class="muted loading">載入章節中…</p>';
      scrollTo(0, 0);
      let c;
      try {
        c = await HY.content(no);
      } catch (err) {
        if (currentNo !== no) return;
        viewer.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>
          <p class="error"><button class="btn" id="retryBtn">重新載入</button></p>`;
        $('retryBtn').onclick = () => show(no, scrollRatio);
        return;
      }
      if (currentNo !== no) return; // 使用者已切換到別章
      chapterName = c.cpchapter_name;
      const i = indexOf(no);
      const src = `${HY.SITE}app_page.html?chapter_no=${encodeURIComponent(no)}&bclass_no=0&nav=app_nav03`;
      viewer.innerHTML = `<article class="prose hy-prose">
          <p class="crumb">${i >= 0 ? escapeHtml(chapters[i].path.map(HY.cleanName).join(' › ')) : ''}</p>
          <h2>${escapeHtml(HY.cleanName(c.cpchapter_name))}</h2>
          <div>${HY.sanitize(c.cpchapter_contents)}</div>
        </article>
        <div class="xref" id="xref" hidden></div>
        <p class="chapter-pos"></p>
        <p class="source-note">內容來源：<a href="${escapeHtml(src)}" target="_blank" rel="noopener">星雲大師全集</a>・著作權為佛光山所有</p>`;
      rendered = true;
      showSutraLink(no);
      updateNav();
      requestAnimationFrame(() => {
        scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * scrollRatio);
        save();
      });
    }

    // 這本講話有對應的 CBETA 原典時，附上「對照原典」連結
    let cbIndex;
    async function showSutraLink(no) {
      try {
        cbIndex ??= fetch('cbeta/index.json').then(r => (r.ok ? r.json() : { hy: {} }));
        const entries = (await cbIndex).hy?.[book.hyNo] || [];
        const box = $('xref');
        if (!box || currentNo !== no || !entries.length) return;
        box.innerHTML = '<span>對照 CBETA 原典：</span>' + entries.map(e => {
          const sec = e.chapters?.[no] ?? e.section;
          const url = `reader.html?src=cbeta&work=${encodeURIComponent(e.work)}` + (sec != null ? `&sec=${sec}` : '');
          return `<a class="btn small" href="${url}">📜 ${escapeHtml(e.title)}</a>`;
        }).join(' ');
        box.hidden = false;
      } catch { /* 沒有對照資料就不顯示 */ }
    }

    engine.prev = () => { const i = indexOf(currentNo); if (i > 0) show(chapters[i - 1].no); };
    engine.next = () => { const i = indexOf(currentNo); if (i >= 0 && i < chapters.length - 1) show(chapters[i + 1].no); };

    // 從原典連過來（&chapter=）就開該章；否則有上次紀錄就先顯示該章，目錄在背景載入
    const want = Number(params.get('chapter')) || null;
    if (want) dropParam('chapter'); // 重新整理時回到自己讀到的地方
    if (want) show(want, want === saved.chapter ? saved.scroll || 0 : 0);
    else if (saved.chapter) show(saved.chapter, saved.scroll || 0);
    else viewer.innerHTML = '<p class="muted loading">第一次開啟這本書，正在載入目錄…</p>';

    try {
      tree = await HY.tree(book.hyNo, n => {
        if (!currentNo) viewer.innerHTML = `<p class="muted loading">第一次開啟這本書，正在載入目錄…（已載入 ${n} 個章節）</p>`;
      });
    } catch (err) {
      if (!currentNo) throw err;
      $('toc').innerHTML = `<li class="muted">目錄載入失敗：${escapeHtml(err.message)}，請重新整理頁面。</li>`;
      return;
    }
    chapters = HY.flatten(tree);
    if (!chapters.length) throw new Error('這本書沒有可閱讀的章節');
    if (currentNo) { updateNav(); save(); } else show(chapters[0].no);
  }

  // ===== 佛經原典（CBETA，已事先轉好存在 cbeta/）=====
  async function openCbeta() {
    const res = await fetch(`cbeta/${encodeURIComponent(book.cbWork)}.json`);
    if (!res.ok) throw new Error(res.status === 404 ? '找不到這部經典' : `HTTP ${res.status}`);
    const data = await res.json();
    const sections = data.sections;
    book.title = data.title;
    $('bookTitle').textContent = data.title;
    document.title = `${data.title} — 佛經原典`;

    viewer.classList.add('text-viewer');
    $('pager').hidden = false;
    let current = 0;
    let rendered = false;
    const hyUrl = l => `reader.html?src=hy&book=${encodeURIComponent(l.book)}` +
      (l.chapter ? `&chapter=${encodeURIComponent(l.chapter)}` : '');

    function hyBox(sec) {
      const own = sec.hy || [];
      const ownBooks = new Set(own.map(l => l.book));
      const rest = data.hy.filter(l => !ownBooks.has(l.book));
      const rows = own.map(l => `<div class="hy-row">
          <span class="hy-label">${escapeHtml(l.label)}</span>
          ${(l.parts?.length ? l.parts : [{ ...l, label: '看講話' }]).map(p =>
            `<a class="btn small primary" href="${hyUrl(p)}">${escapeHtml(p.label)}</a>`).join('')}
        </div>`);
      if (rest.length) rows.push(`<div class="hy-row"><span class="hy-label">整本講話</span>${rest.map(l =>
        `<a class="btn small" href="${hyUrl(l)}">${escapeHtml(l.label)}</a>`).join('')}</div>`);
      return rows.length ? `<aside class="hy-box"><h3>🪷 星雲大師講解</h3>${rows.join('')}</aside>` : '';
    }

    // 經文中的「目錄」改成條列式，每一項連到對應的段落（文字不變，只改排版）
    function findSection(name) {
      const names = sections.map(x => [x.title, x.heading || '']);
      let i = names.findIndex(n => n.some(t => t.startsWith(name)));
      if (i < 0) i = names.findIndex(n => n.some(t => t.includes(name)));
      return i;
    }
    function listToc(sec) {
      const doc = new DOMParser().parseFromString(`<div>${sec.html}</div>`, 'text/html');
      const link = (name, i, extra = '') =>
        `<li>${i >= 0 ? `<a href="#" data-sec="${i}">${escapeHtml(name)}</a>` : escapeHtml(name)}${extra}</li>`;
      let groups = 0;
      const parts = [...doc.body.firstChild.children].map(el => {
        const note = el.querySelector('.note')?.outerHTML || '';
        el.querySelector('.note')?.remove();
        const tokens = el.textContent.split(/[\s　]+/).filter(Boolean);
        if (tokens.length < 2 || !/[\u3400-\u9fff]/.test(tokens[0])) return `<p class="muted small">${el.innerHTML}${note}</p>`;
        groups++;
        const [label, ...items] = tokens;
        const lis = items.map((name, n) => {
          const extra = n === items.length - 1 ? note : '';
          const i = findSection(name);
          // 「序贊」這類合寫的項目，拆成「序」「贊」各自連結
          if (i < 0 && name.length > 1) {
            const each = [...name].map(ch => sections.findIndex(x => x.title.endsWith(ch)));
            if (each.every(x => x >= 0)) return [...name].map((ch, k) => link(ch, each[k], k === name.length - 1 ? extra : '')).join('');
          }
          return link(name, i, extra);
        }).join('');
        return `<section class="cb-toc-group"><h3>${escapeHtml(label)}</h3><ul>${lis}</ul></section>`;
      });
      return groups ? `<div class="cb-toc">${parts.join('')}</div>` : sec.html;
    }
    viewer.addEventListener('click', e => {
      const a = e.target.closest('a[data-sec]');
      if (!a) return;
      e.preventDefault();
      show(Number(a.dataset.sec));
    });

    // ---- 原文、註釋、譯文逐段對照（講話內容閱讀時才從星雲大師全集讀取）----
    const DZ_PARTS = { notes: '註釋', yi: '譯文', jiang: '講解' };
    settings.dzHide ??= {};
    const decode = (() => { const t = document.createElement('textarea'); return h => { t.innerHTML = h; return t.value; }; })();
    const plain = h => decode(h.replace(/<[^>]+>/g, '')).trim();
    // 分段方式必須和 tools/fetch_cbeta.py 的 hy_paras() 一致
    const hyParas = h => (h || '').split(/(?:<br\s*\/?>\s*){2,}/).filter(p => plain(p));

    function dzBar(dz) {
      const parts = Object.entries(DZ_PARTS).filter(([k]) => dz.kind !== 'jiang' || k === 'jiang');
      return `<div class="dz-bar" role="group" aria-label="對照內容">
        <span>星雲大師講解：</span>${parts.map(([k, label]) =>
          `<button class="btn small dz-toggle${settings.dzHide[k] ? '' : ' on'}" data-dz="${k}" aria-pressed="${!settings.dzHide[k]}">${label}</button>`).join('')}
      </div>`;
    }
    function dzClasses() {
      return Object.keys(DZ_PARTS).filter(k => settings.dzHide[k]).map(k => ` hide-${k}`).join('');
    }
    viewer.addEventListener('click', e => {
      const b = e.target.closest('[data-dz]');
      if (!b) return;
      settings.dzHide[b.dataset.dz] = !settings.dzHide[b.dataset.dz];
      Store.set('readerSettings', settings);
      b.classList.toggle('on', !settings.dzHide[b.dataset.dz]);
      b.setAttribute('aria-pressed', String(!settings.dzHide[b.dataset.dz]));
      viewer.querySelector('.cbeta-prose')?.classList.toggle('hide-' + b.dataset.dz, !!settings.dzHide[b.dataset.dz]);
    });

    function dzBody(dz) {
      return dz.units.map((u, k) => `<div class="dz-unit">
          <div class="dz-text">${u.html}</div>
          <div class="dz-ex" data-unit="${k}"></div>
        </div>`).join('') + '<div class="dz-jiang"></div>';
    }

    // 講話不附譯文的經：每段原文後面接星雲大師針對這段的講解
    async function fillJiang(dz, idx) {
      const status = viewer.querySelector('.dz-status');
      let paras;
      try {
        const cs = await Promise.all(dz.chapters.map(c => HY.content(c.no)));
        paras = cs.map(c => hyParas(c.cpchapter_contents));
      } catch (err) {
        if (current === idx && status) status.textContent = `講解載入失敗：${err.message}`;
        return;
      }
      if (current !== idx) return;
      if (paras.some((ps, i) => ps.length !== dz.chapters[i].n)) {
        if (status) status.textContent = '全集網站的內容有更新，暫時無法逐段對照，請用下方按鈕閱讀講話。';
        return;
      }
      const shown = new Set();
      viewer.querySelectorAll('.dz-ex').forEach(box => {
        const u = dz.units[Number(box.dataset.unit)];
        const body = u.h.map(([ci, a, b]) => {
          const head = shown.has(ci) ? '' : `<h5>${escapeHtml(dz.chapters[ci].label)}</h5>`;
          shown.add(ci);
          return head + paras[ci].slice(a, b).map(p => `<p>${HY.sanitize(p)}</p>`).join('');
        }).join('');
        box.innerHTML = body ? `<div class="dz-jx"><h4>講解</h4>${body}</div>` : '';
      });
      if (status) status.remove();
    }

    async function fillDuizhao(dz, idx) {
      if (dz.kind === 'jiang') return fillJiang(dz, idx);
      const status = viewer.querySelector('.dz-status');
      let jing, yi;
      try {
        [jing, yi] = await Promise.all([HY.content(dz.jing), HY.content(dz.yi)]);
      } catch (err) {
        if (status) status.textContent = `講解載入失敗：${err.message}`;
        return;
      }
      if (current !== idx) return;
      const jps = hyParas(jing.cpchapter_contents), yps = hyParas(yi.cpchapter_contents);
      if (jps.length !== dz.jn || yps.length !== dz.tn) {
        if (status) status.textContent = '全集網站的內容有更新，暫時無法逐段對照，請用下方按鈕閱讀講話。';
        return;
      }
      // 註釋：「註釋」之後以 *數字 開頭的段落
      const notes = {};
      const noteStart = jps.findIndex(p => plain(p) === '註釋');
      if (noteStart >= 0) {
        for (const p of jps.slice(noteStart + 1)) {
          const m = plain(p).match(/^\*(\d+)/);
          if (m) notes[m[1]] = HY.sanitize(p).replace(/^\s*\*\d+/, '');
        }
      }
      viewer.querySelectorAll('.dz-ex').forEach(box => {
        const u = dz.units[Number(box.dataset.unit)];
        const marks = [...new Set(jps.slice(u.j[0], u.j[1]).join('').match(/\*(\d+)/g) || [])].map(m => m.slice(1));
        const noteHtml = marks.filter(n => notes[n]).map(n => `<li>${notes[n]}</li>`).join('');
        const yiHtml = yps.slice(u.t[0], u.t[1]).filter(p => plain(p) !== '譯文').map(p => `<p>${HY.sanitize(p)}</p>`).join('');
        box.innerHTML = (noteHtml ? `<div class="dz-notes"><h4>註釋</h4><ul>${noteHtml}</ul></div>` : '') +
          (yiHtml ? `<div class="dz-yi"><h4>譯文</h4>${yiHtml}</div>` : '');
      });
      if (status) status.remove();
      // 問題講解／講話：整章放在這一品的最後
      const jiangBox = viewer.querySelector('.dz-jiang');
      for (const part of dz.jiang) {
        try {
          const c = await HY.content(part.chapter);
          if (current !== idx) return;
          jiangBox.insertAdjacentHTML('beforeend', `<section class="dz-jiang-part">
            <h3>${escapeHtml(part.label)}</h3><div>${HY.sanitize(c.cpchapter_contents)}</div></section>`);
        } catch (err) {
          jiangBox.insertAdjacentHTML('beforeend', `<p class="error">${escapeHtml(part.label)}載入失敗：${escapeHtml(err.message)}</p>`);
        }
      }
    }

    function show(i, scrollRatio = 0) {
      current = Math.max(0, Math.min(sections.length - 1, i));
      const sec = sections[current];
      const dz = sec.duizhao;
      viewer.innerHTML = `<article class="prose cbeta-prose${dz ? dzClasses() : ''}">
          ${current === 0 ? `<p class="crumb">${escapeHtml(data.title)}・${escapeHtml(data.byline)}</p>` : ''}
          <h2>${escapeHtml(sec.heading || sec.title)}</h2>
          ${current === 0 && data.note ? `<p class="muted small">${escapeHtml(data.note)}</p>` : ''}
          ${dz ? dzBar(dz) + `<p class="dz-status muted small">正在載入星雲大師的${dz.kind === 'jiang' ? '講解' : '註釋與譯文'}…</p>` : ''}
          ${/目錄|目次/.test(sec.title) ? listToc(sec) : dz ? dzBody(dz) : sec.html}
        </article>
        ${!dz ? '' : dz.kind === 'jiang'
          ? '<p class="source-note">講解：星雲大師《' + escapeHtml(dz.label) + '》・著作權為佛光山所有。講解依講話中引用經文的位置自動對應到原文段落。</p>'
          : '<p class="source-note">註釋、譯文、講解：星雲大師《' + escapeHtml(sec.hy?.[0]?.label?.split('・')[0] || '講話') + '》・著作權為佛光山所有。譯文為自動逐段對應，偶有前後差一段。</p>'}
        ${hyBox(sec)}
        <p class="chapter-pos">${current + 1} / ${sections.length}</p>
        <div class="source-note cbeta-notice">
          ${data.notice.map(l => `<div>${escapeHtml(l)}</div>`).join('')}
          <div>經文來源：<a href="${escapeHtml(data.source)}" target="_blank" rel="noopener">CBETA Online</a>・
            <a href="https://www.cbeta.org/copyright" target="_blank" rel="noopener">CBETA 版權宣告</a>（本頁略去校勘註）</div>
        </div>`;
      rendered = false;
      $('prevBtn').disabled = current === 0;
      $('nextBtn').disabled = current === sections.length - 1;
      document.querySelectorAll('#toc a').forEach(a => a.classList.toggle('current', Number(a.dataset.index) === current));
      const idx = current;
      const restore = () => requestAnimationFrame(() => {
        if (current !== idx) return;
        rendered = true;
        scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * scrollRatio);
        save();
      });
      if (!dz) { restore(); return; }
      scrollTo(0, 0);
      // 講解載入後版面會變長，等載入完（最多 8 秒）再回到上次的位置
      Promise.race([fillDuizhao(dz, idx), new Promise(r => setTimeout(r, 8000))]).finally(restore);
    }

    function save() {
      if (!rendered) return;
      const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
      const ratio = Math.min(1, scrollY / max);
      const percent = ((current + ratio) / sections.length) * 100;
      setPercent(percent);
      Library.saveProgress(book.id, { chapter: current, chapterName: sections[current].title, scroll: ratio, percent });
    }
    let st;
    addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(save, 300); });

    // 目錄：level 2 的標題（如附錄底下各篇）縮排在上一個 level 1 底下
    const items = [];
    sections.forEach((s, i) => {
      const item = { label: (s.hy ? '🪷 ' : '') + s.title, index: i, subitems: [] };
      if (s.level > 1 && items.length) items[items.length - 1].subitems.push(item);
      else items.push(item);
    });
    buildToc(items, item => show(item.index));
    $('toc').querySelectorAll('a').forEach((a, n) => { a.dataset.index = n; });

    engine.prev = () => current > 0 && show(current - 1);
    engine.next = () => current < sections.length - 1 && show(current + 1);
    const want = params.get('sec');
    if (want != null) dropParam('sec');
    if (want != null && /^\d+$/.test(want)) show(Number(want), Number(want) === saved.chapter ? saved.scroll || 0 : 0);
    else show(saved.chapter || 0, saved.scroll || 0);
  }

  // ===== 文字（TXT / Markdown）=====
  async function openText() {
    const res = await fetch(book.file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = (await res.text()).replace(/\r\n?/g, '\n');
    const chapters = book.format === 'md' ? splitMarkdown(text) : splitTxt(text);

    viewer.classList.add('text-viewer');
    $('pager').hidden = false;
    let current = 0;

    function show(i, scrollRatio = 0) {
      current = Math.max(0, Math.min(chapters.length - 1, i));
      const ch = chapters[current];
      viewer.innerHTML = `<article class="prose">${ch.html}</article>
        <p class="chapter-pos">${current + 1} / ${chapters.length}</p>`;
      $('prevBtn').disabled = current === 0;
      $('nextBtn').disabled = current === chapters.length - 1;
      requestAnimationFrame(() => {
        const max = document.documentElement.scrollHeight - innerHeight;
        scrollTo(0, max * scrollRatio);
        save();
      });
      document.querySelectorAll('#toc a').forEach((a, idx) => a.classList.toggle('current', idx === current));
    }

    function save() {
      const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
      const ratio = Math.min(1, scrollY / max);
      const percent = ((current + ratio) / chapters.length) * 100;
      setPercent(percent);
      Library.saveProgress(book.id, { chapter: current, scroll: ratio, percent });
    }

    let st;
    addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(save, 200); });

    buildToc(chapters.map((c, i) => ({ label: c.title, index: i })), item => show(item.index));
    engine.prev = () => current > 0 && show(current - 1);
    engine.next = () => current < chapters.length - 1 && show(current + 1);
    show(saved.chapter || 0, saved.scroll || 0);
  }

  function splitTxt(text) {
    const lines = text.split('\n');
    const heading = /^\s*(第[\d一二三四五六七八九十百千零〇两兩]+[章回節节卷篇部]|序[章言]?|楔子|前言|後記|后记|尾聲|Chapter\s+\d+|CHAPTER\s+\w+|Prologue|Epilogue)(\s|：|:|$)/;
    const chapters = [];
    let cur = { title: '開始', lines: [] };
    for (const line of lines) {
      if (heading.test(line) && line.trim().length <= 40) {
        if (cur.lines.some(l => l.trim())) chapters.push(cur);
        cur = { title: line.trim(), lines: [] };
      } else {
        cur.lines.push(line);
      }
    }
    if (cur.lines.some(l => l.trim()) || !chapters.length) chapters.push(cur);

    // 沒有偵測到章節時，按長度分段
    let result = chapters;
    if (chapters.length === 1 && text.length > 12000) {
      result = [];
      let buf = [], size = 0;
      for (const l of chapters[0].lines) {
        buf.push(l); size += l.length;
        if (size > 8000 && !l.trim()) {
          result.push({ title: `第 ${result.length + 1} 部分`, lines: buf });
          buf = []; size = 0;
        }
      }
      if (buf.length) result.push({ title: `第 ${result.length + 1} 部分`, lines: buf });
    }

    return result.map(c => ({
      title: c.title,
      html: `<h2>${escapeHtml(c.title)}</h2>` + c.lines.join('\n').split(/\n\s*\n|\n(?=[　\s]{2})/)
        .map(p => p.trim()).filter(Boolean)
        .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join(''),
    }));
  }

  function splitMarkdown(text) {
    // 以 # 或 ## 為章節分界
    const parts = [];
    let cur = null;
    let inCode = false;
    for (const line of text.split('\n')) {
      if (/^```/.test(line)) inCode = !inCode;
      const m = !inCode && line.match(/^(#{1,2})\s+(.+)$/);
      if (m) {
        if (cur && (cur.lines.some(l => l.trim()) || cur.title)) parts.push(cur);
        cur = { title: m[2].trim(), lines: [line] };
      } else {
        if (!cur) cur = { title: '', lines: [] };
        cur.lines.push(line);
      }
    }
    if (cur) parts.push(cur);
    // 合併空的上層標題（例如書名 # 後緊接 ##）
    const merged = [];
    for (const p of parts) {
      const prev = merged[merged.length - 1];
      if (prev && prev.lines.filter(l => l.trim()).length <= 1 && prev.lines.length < 3) {
        prev.lines.push(...p.lines);
        prev.title = prev.title || p.title;
      } else merged.push(p);
    }
    return merged.map((p, i) => ({ title: p.title || `第 ${i + 1} 部分`, html: renderMarkdown(p.lines.join('\n')) }));
  }

  // 精簡的 Markdown 轉換（先跳脫 HTML，避免注入）
  function renderMarkdown(md) {
    const inline = s => escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => safeUrl(src) ? `<img alt="${alt}" src="${src}">` : alt)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => safeUrl(href) ? `<a href="${href}" target="_blank" rel="noopener">${t}</a>` : t)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    const safeUrl = u => !/^\s*(javascript|data|vbscript):/i.test(u.replace(/&#?\w+;/g, ''));

    const out = [];
    const lines = md.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        const code = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
        continue;
      }
      let m;
      if ((m = line.match(/^(#{1,6})\s+(.+)$/))) {
        const lv = Math.min(6, m[1].length + 1);
        out.push(`<h${lv}>${inline(m[2])}</h${lv}>`);
      } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
        out.push('<hr>');
      } else if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
        out.push(`<blockquote>${q.map(inline).join('<br>')}</blockquote>`);
        continue;
      } else if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
          items.push(`<li>${inline(lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/, ''))}</li>`);
        }
        out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
        continue;
      } else if (line.trim()) {
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+\.)\s)/.test(lines[i])) {
          para.push(lines[i++]);
        }
        out.push(`<p>${para.map(inline).join('<br>')}</p>`);
        continue;
      }
      i++;
    }
    return out.join('\n');
  }

  // ===== EPUB =====
  async function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('無法載入 ' + src));
      document.head.appendChild(s);
    });
  }

  async function openEpub() {
    await loadScript('vendor/jszip.min.js');
    await loadScript('vendor/epub.min.js');
    viewer.classList.add('epub-viewer');
    $('pager').hidden = false;

    const epub = ePub(book.file);
    const rendition = epub.renderTo(viewer, {
      width: '100%', height: '100%', flow: 'paginated', spread: 'auto', allowScriptedContent: false,
    });
    const themes = {
      light: { body: { color: '#222', background: '#fff' } },
      sepia: { body: { color: '#5b4636', background: '#f4ecd8' } },
      dark: { body: { color: '#ddd', background: '#1b1b1d' }, a: { color: '#8ab4f8' } },
      eink: { body: { color: '#000', background: '#fff' }, a: { color: '#000' } },
    };
    for (const [name, css] of Object.entries(themes)) rendition.themes.register(name, css);

    engine.applySettings = () => {
      rendition.themes.select(settings.eink ? 'eink' : settings.theme);
      rendition.themes.fontSize(settings.fontSize + 'px');
      rendition.themes.override('line-height', String(settings.lineHeight));
      rendition.themes.override('font-family', FONT_STACKS[settings.fontFamily] || FONT_STACKS.sans);
      rendition.themes.override('font-feature-settings', settings.fontFamily === 'oldsong' ? '"ss05"' : 'normal');
    };
    // EPUB 內容在 iframe 中，需要另外載入字型定義
    const fontsCss = new URL('css/fonts.css', location.href).href;
    rendition.hooks.content.register(contents => contents.addStylesheet(fontsCss));
    engine.prev = () => rendition.prev();
    engine.next = () => rendition.next();
    // 電子紙模式：EPUB 內容在 iframe 裡，點左右兩側也能翻頁
    rendition.on('click', e => {
      if (!settings.eink || e.target.closest?.('a') || String(e.view.getSelection())) return;
      const frame = e.view.frameElement?.getBoundingClientRect();
      const box = viewer.getBoundingClientRect();
      const x = ((frame ? frame.left : 0) + e.clientX - box.left) / box.width;
      if (x < 1 / 3) rendition.prev();
      else if (x > 2 / 3) rendition.next();
    });
    rendition.on('keyup', e => {
      if (e.key === 'ArrowLeft') rendition.prev();
      if (e.key === 'ArrowRight') rendition.next();
    });
    // 觸控滑動翻頁
    let touchX = null;
    rendition.on('touchstart', e => { touchX = e.changedTouches[0].screenX; });
    rendition.on('touchend', e => {
      if (touchX === null) return;
      const dx = e.changedTouches[0].screenX - touchX;
      if (Math.abs(dx) > 50) dx < 0 ? rendition.next() : rendition.prev();
      touchX = null;
    });

    engine.applySettings();
    await rendition.display(saved.cfi || undefined);

    epub.loaded.navigation.then(nav => buildToc(nav.toc, item => rendition.display(item.href)));

    let locationsReady = false;
    rendition.on('relocated', loc => {
      const cfi = loc.start.cfi;
      const percent = locationsReady ? epub.locations.percentageFromCfi(cfi) * 100 : (saved.percent || 0);
      setPercent(percent);
      Library.saveProgress(book.id, { cfi, percent });
    });
    epub.ready.then(() => epub.locations.generate(1200)).then(() => {
      locationsReady = true;
      const cur = rendition.currentLocation();
      if (cur?.start) setPercent(epub.locations.percentageFromCfi(cur.start.cfi) * 100);
    });
    addEventListener('resize', () => rendition.resize());
  }

  // ===== PDF =====
  async function openPdf() {
    const pdfjs = await import('../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument(book.file).promise;
    viewer.classList.add('pdf-viewer');
    $('pager').hidden = false;
    $('fontSizeLabel').title = 'PDF 以字級控制縮放';

    let page = Math.min(saved.page || 1, doc.numPages);
    let renderTask = null;
    const canvas = document.createElement('canvas');
    viewer.appendChild(canvas);

    async function render() {
      const p = await doc.getPage(page);
      const base = p.getViewport({ scale: 1 });
      const fitWidth = Math.min(viewer.clientWidth - 16, 1000) / base.width;
      const scale = fitWidth * (settings.fontSize / 18);
      const dpr = window.devicePixelRatio || 1;
      const vp = p.getViewport({ scale: scale * dpr });
      canvas.width = vp.width;
      canvas.height = vp.height;
      canvas.style.width = `${vp.width / dpr}px`;
      canvas.style.height = `${vp.height / dpr}px`;
      if (renderTask) renderTask.cancel();
      renderTask = p.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
      try { await renderTask.promise; } catch { /* 被新的渲染取消 */ }
      const percent = (page / doc.numPages) * 100;
      setPercent(percent);
      $('percent').textContent += `（${page}/${doc.numPages}）`;
      $('prevBtn').disabled = page <= 1;
      $('nextBtn').disabled = page >= doc.numPages;
      Library.saveProgress(book.id, { page, percent });
      scrollTo(0, 0);
    }

    engine.applySettings = () => render();
    engine.prev = () => { if (page > 1) { page--; render(); } };
    engine.next = () => { if (page < doc.numPages) { page++; render(); } };
    addEventListener('resize', () => render());

    // PDF 書籤當目錄
    const outline = await doc.getOutline().catch(() => null);
    const toItems = list => (list || []).map(o => ({ label: o.title, dest: o.dest, subitems: toItems(o.items) }));
    buildToc(toItems(outline), async item => {
      try {
        const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
        if (dest) { page = (await doc.getPageIndex(dest[0])) + 1; render(); }
      } catch { /* 無效書籤 */ }
    });
  }
})();
