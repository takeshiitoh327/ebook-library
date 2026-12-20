// 佛經原典（CBETA）：經典清單、星雲大師講話對照、繼續閱讀
(function () {
  const $ = id => document.getElementById(id);
  const readerUrl = (work, sec) => `reader.html?src=cbeta&work=${encodeURIComponent(work)}` +
    (sec != null ? `&sec=${sec}` : '');
  const hyUrl = l => `reader.html?src=hy&book=${encodeURIComponent(l.book)}` +
    (l.chapter ? `&chapter=${encodeURIComponent(l.chapter)}` : '');

  fetch('cbeta/index.json').then(r => {
    if (!r.ok) throw new Error(`無法載入經典清單（HTTP ${r.status}）`);
    return r.json();
  }).then(index => {
    const titles = Object.fromEntries(index.works.map(w => [w.id, w.title]));

    // 繼續閱讀
    const all = Store.get('progress', {});
    const reading = Object.entries(all)
      .filter(([id]) => id.startsWith('cb-') && titles[id.slice(3)])
      .sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
    if (reading.length) {
      $('continueSection').hidden = false;
      $('continueList').innerHTML = reading.map(([id, p]) => {
        const pct = Math.round(p.percent || 0);
        return `<a class="continue-card" href="${readerUrl(id.slice(3))}">
          <strong>${escapeHtml(titles[id.slice(3)])}</strong>
          <span class="muted">讀到：${escapeHtml(p.chapterName || '')}</span>
          <span class="bar"><i style="width:${pct}%"></i></span>
          <span class="muted small">${pct}%</span>
        </a>`;
      }).join('');
    }

    $('works').innerHTML = index.works.map(w => {
      const p = Library.progress('cb-' + w.id);
      const pct = p ? Math.round(p.percent || 0) : 0;
      return `<article class="work-card">
        <a class="work-main" href="${readerUrl(w.id)}">
          <strong>${escapeHtml(w.title)}</strong>
          <span class="muted">${escapeHtml(w.byline)}・${w.sections} 段</span>
          ${p ? `<span class="pct">${pct >= 100 ? '已讀完' : `已讀 ${pct}%`}</span>` : ''}
        </a>
        <div class="work-hy">星雲大師講解：${w.hy.map(l =>
          `<a href="${hyUrl(l)}">${escapeHtml(l.label)}</a>`).join('、')}</div>
      </article>`;
    }).join('');
  }).catch(err => {
    $('works').innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
  });
})();
