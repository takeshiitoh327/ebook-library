// 星雲大師全集：分類瀏覽、搜尋、繼續閱讀
(function () {
  const $ = id => document.getElementById(id);
  const readerUrl = bookNo => `reader.html?src=hy&book=${encodeURIComponent(bookNo)}`;

  function bookItem(b) {
    const p = Library.progress('hy-' + b.cpbook_no);
    const pct = p ? Math.round(p.percent || 0) : 0;
    return `<li><a href="${readerUrl(b.cpbook_no)}">
      <span>${escapeHtml(b.cpbook_name)}</span>
      ${p ? `<span class="pct">${pct >= 100 ? '已讀完' : `已讀 ${pct}%`}</span>` : ''}
    </a></li>`;
  }

  // 繼續閱讀
  const all = Store.get('progress', {});
  const reading = Object.entries(all)
    .filter(([id, p]) => id.startsWith('hy-') && p.bookName)
    .sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0))
    .slice(0, 12);
  if (reading.length) {
    $('continueSection').hidden = false;
    $('continueList').innerHTML = reading.map(([id, p]) => {
      const pct = Math.round(p.percent || 0);
      const when = new Date(p.updated).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `<a class="continue-card" href="${readerUrl(id.slice(3))}">
        <strong>${escapeHtml(p.bookName)}</strong>
        <span class="muted">讀到：${escapeHtml(HY.cleanName(p.chapterName || ''))}</span>
        <span class="bar"><i style="width:${pct}%"></i></span>
        <span class="muted small">${pct}% ・ ${escapeHtml(when)}</span>
      </a>`;
    }).join('');
  }

  // 分類（展開時才載入書單）
  HY.categories().then(cats => {
    $('categories').innerHTML = cats.map(c => `
      <details data-no="${escapeHtml(c.cpbclass_no)}">
        <summary>${escapeHtml(c.cpbclass_name)}</summary>
        <ul class="book-list"><li class="muted">載入中…</li></ul>
      </details>`).join('');
  }).catch(err => {
    $('categories').innerHTML = `<p class="error">無法連線到全集網站：${escapeHtml(err.message)}</p>`;
  });

  $('categories').addEventListener('toggle', async e => {
    const d = e.target;
    if (!d.open || d.dataset.loaded) return;
    d.dataset.loaded = '1';
    const ul = d.querySelector('ul');
    try {
      const books = await HY.books(d.dataset.no);
      ul.innerHTML = books.filter(b => b.cpbook_isdisplay !== false).map(bookItem).join('') ||
        '<li class="muted">（沒有書籍）</li>';
    } catch (err) {
      delete d.dataset.loaded;
      ul.innerHTML = `<li class="error">${escapeHtml(err.message)}</li>`;
    }
  }, true);

  // 搜尋
  $('searchForm').addEventListener('submit', async e => {
    e.preventDefault();
    const q = $('search').value.trim();
    const box = $('searchResults');
    if (!q) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="muted">搜尋中…</p>';
    try {
      const books = (await HY.search(q)).filter(b => b.cpbook_isdisplay !== false);
      box.innerHTML = books.length
        ? `<p class="muted">找到 ${books.length} 本</p><ul class="book-list">${books.map(bookItem).join('')}</ul>`
        : '<p class="muted">找不到符合的書名。</p>';
    } catch (err) {
      box.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
    }
  });
})();
