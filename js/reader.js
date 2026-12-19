// 閱讀器：支援 EPUB / PDF / Markdown / TXT
(async function () {
  const $ = id => document.getElementById(id);
  const viewer = $('viewer');
  const id = new URLSearchParams(location.search).get('id');

  const settings = {
    fontSize: 18, theme: 'light', lineHeight: 1.8, fontFamily: 'sans',
    ...Store.get('readerSettings', {}),
  };

  let book;
  try {
    const books = await Library.load();
    book = books.find(b => b.id === id);
    if (!book) throw new Error('找不到這本書');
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
  $('tocBtn').onclick = () => togglePanel($('tocPanel'), $('settingsPanel'));
  $('settingsBtn').onclick = () => togglePanel($('settingsPanel'), $('tocPanel'));
  viewer.addEventListener('click', () => { $('tocPanel').hidden = true; $('settingsPanel').hidden = true; });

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
    $('fontSizeLabel').textContent = settings.fontSize;
    $('lineHeight').value = settings.lineHeight;
    $('fontFamily').value = settings.fontFamily;
    document.querySelectorAll('[data-theme]').forEach(b =>
      b.classList.toggle('active', b.dataset.theme === settings.theme));
    engine.applySettings();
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

  $('prevBtn').onclick = () => engine.prev();
  $('nextBtn').onclick = () => engine.next();
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') engine.prev();
    if (e.key === 'ArrowRight' || e.key === 'PageDown') engine.next();
  });

  // ---------- 各格式 ----------
  try {
    if (book.format === 'epub') await openEpub();
    else if (book.format === 'pdf') await openPdf();
    else await openText();
  } catch (err) {
    console.error(err);
    viewer.innerHTML = `<p class="error">無法開啟此書：${escapeHtml(err.message)}</p>
      <p class="error"><a href="${escapeHtml(book.file)}" download>直接下載檔案</a></p>`;
  }
  applySettings();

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
    };
    for (const [name, css] of Object.entries(themes)) rendition.themes.register(name, css);

    engine.applySettings = () => {
      rendition.themes.select(settings.theme);
      rendition.themes.fontSize(settings.fontSize + 'px');
      rendition.themes.override('line-height', String(settings.lineHeight));
      rendition.themes.override('font-family', settings.fontFamily === 'serif'
        ? '"Noto Serif TC", "Songti TC", "PMingLiU", serif'
        : '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif');
    };
    engine.prev = () => rendition.prev();
    engine.next = () => rendition.next();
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
