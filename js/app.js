// 書庫首頁：列表、搜尋、篩選、收藏
(async function () {
  const $ = id => document.getElementById(id);
  const grid = $('grid');
  const state = { q: '', category: '', format: '', sort: 'added', tab: 'all' };
  let books = [];

  try {
    books = await Library.load();
  } catch (err) {
    grid.innerHTML = `<p class="error">${escapeHtml(err.message)}。若是直接以檔案開啟，請改用本機伺服器（見 README）。</p>`;
    return;
  }

  // 分類選單
  const cats = [...new Set(books.map(b => b.category).filter(Boolean))].sort();
  $('category').insertAdjacentHTML('beforeend',
    cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join(''));

  // 從網址還原狀態（可分享篩選結果）
  const params = new URLSearchParams(location.search);
  for (const k of ['q', 'category', 'format', 'sort', 'tab']) {
    if (params.get(k)) state[k] = params.get(k);
  }
  $('search').value = state.q;
  $('category').value = state.category;
  $('format').value = state.format;
  $('sort').value = state.sort;

  function syncUrl() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(state)) {
      if (v && !(k === 'sort' && v === 'added') && !(k === 'tab' && v === 'all')) p.set(k, v);
    }
    const qs = p.toString();
    history.replaceState(null, '', qs ? '?' + qs : location.pathname);
  }

  function matches(b) {
    const q = state.q.trim().toLowerCase();
    if (q) {
      const hay = [b.title, b.author, b.description, b.category, ...b.tags].join(' ').toLowerCase();
      if (!q.split(/\s+/).every(word => hay.includes(word))) return false;
    }
    if (state.category && b.category !== state.category) return false;
    if (state.format && b.format !== state.format) return false;
    if (state.tab === 'favorites' && !Library.favorites().has(b.id)) return false;
    if (state.tab === 'reading') {
      const p = Library.progress(b.id);
      if (!p || p.percent >= 100) return false;
    }
    return true;
  }

  function sorter(a, b) {
    switch (state.sort) {
      case 'title': return a.title.localeCompare(b.title, 'zh-Hant');
      case 'author': return (a.author || '').localeCompare(b.author || '', 'zh-Hant');
      case 'recent':
        return (Library.progress(b.id)?.updated || 0) - (Library.progress(a.id)?.updated || 0);
      default: return String(b.added || '').localeCompare(String(a.added || ''));
    }
  }

  function render() {
    syncUrl();
    document.querySelectorAll('#tabs button').forEach(btn =>
      btn.classList.toggle('active', btn.dataset.tab === state.tab));
    const favs = Library.favorites();
    const list = books.filter(matches).sort(sorter);
    $('resultCount').textContent = `共 ${list.length} 本`;
    $('empty').hidden = list.length > 0;
    grid.innerHTML = list.map(b => {
      const p = Library.progress(b.id);
      const pct = p ? Math.round(p.percent || 0) : 0;
      return `<article class="card" data-id="${escapeHtml(b.id)}" tabindex="0">
        <div class="cover">${coverHtml(b)}
          <span class="badge">${escapeHtml(b.format.toUpperCase())}</span>
          ${favs.has(b.id) ? '<span class="fav">★</span>' : ''}
        </div>
        ${pct ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
        <h3>${escapeHtml(b.title)}</h3>
        <p>${escapeHtml(b.author || '佚名')}</p>
      </article>`;
    }).join('');
  }

  function openDetail(id) {
    const b = books.find(x => x.id === id);
    if (!b) return;
    $('detailCover').innerHTML = coverHtml(b);
    $('detailTitle').textContent = b.title;
    $('detailAuthor').textContent = b.author || '佚名';
    $('detailMeta').textContent = [b.category, b.format.toUpperCase(), b.year, b.language]
      .filter(Boolean).join(' · ');
    $('detailTags').innerHTML = b.tags.map(t => `<button class="tag">${escapeHtml(t)}</button>`).join('');
    $('detailDesc').textContent = b.description || '';
    const p = Library.progress(b.id);
    $('detailProgress').textContent = p ? `已讀 ${Math.round(p.percent || 0)}%` : '';
    $('detailRead').textContent = p ? '繼續閱讀' : '開始閱讀';
    $('detailRead').href = `reader.html?id=${encodeURIComponent(b.id)}`;
    $('detailDownload').href = b.file;
    const favBtn = $('detailFav');
    const setFav = on => { favBtn.textContent = on ? '★ 已收藏' : '☆ 加入收藏'; };
    setFav(Library.favorites().has(b.id));
    favBtn.onclick = () => { setFav(Library.toggleFavorite(b.id)); render(); };
    $('detail').showModal();
  }

  // 事件
  let t;
  $('search').addEventListener('input', e => {
    clearTimeout(t);
    t = setTimeout(() => { state.q = e.target.value; render(); }, 150);
  });
  for (const k of ['category', 'format', 'sort']) {
    $(k).addEventListener('change', e => { state[k] = e.target.value; render(); });
  }
  $('tabs').addEventListener('click', e => {
    if (e.target.dataset.tab) { state.tab = e.target.dataset.tab; render(); }
  });
  grid.addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (card) openDetail(card.dataset.id);
  });
  grid.addEventListener('keydown', e => {
    const card = e.target.closest('.card');
    if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDetail(card.dataset.id); }
  });
  $('detailTags').addEventListener('click', e => {
    if (!e.target.classList.contains('tag')) return;
    state.q = e.target.textContent;
    $('search').value = state.q;
    $('detail').close();
    render();
  });
  $('detail').addEventListener('click', e => { if (e.target === $('detail')) $('detail').close(); });

  render();
})();
