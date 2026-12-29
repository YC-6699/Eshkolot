/* =====================================================================
   השוואת נוסחים: what the tool (86-compare-tool.ts) shares with the rest of the reader. A line's plain words
   (`plainOfHtml`, `cmpPlain`, `cmpLines`), the texts likely to be another edition of a book (`cmpSuggest`), and the
   list a book is chosen in: suggested, recent, and the whole library by name (`cmpChooserHtml` / `cmpChooserWire`).
   ===================================================================== */
const CMP_ENT = { nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", zwj: '', zwnj: '', lrm: '', rlm: '' };
function plainOfHtml(html){ return stripTags(String(html).replace(/^\s*\[[א-ת]{1,3}\]\s*/, '').replace(/<i class="footnote">[\s\S]*?<\/i>/g, '').replace(/<sup[\s\S]*?<\/sup>/g, '').replace(/<openabb>[\s\S]*?<\/openabb>/g, '').replace(/<censored>[\s\S]*?<\/censored>/g, '').replace(/<br\s*\/?>/gi, ' ')).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : CMP_ENT[e.toLowerCase()] ?? m).replace(/\s+/g, ' ').trim(); }
const cmpName = g => g.label || g.title || g.name;
const cmpTrail = g => { const t = libTrail(g).map(x => x.label).filter(Boolean); return (t.length ? t : g.dirs || []).slice(-2).join(' › '); };
// texts that are likely another edition of this book: its versions, its editions, books of the same name elsewhere
/** @param {Reader.Book} f @returns {Reader.Book[] & { sure?: number }} */
function cmpSuggest(f){
  /** @type {Reader.Book[] & { sure?: number }} */
  const out = [], seen = new Set([f.id]);
  const add = g => { if (g && !seen.has(g.id) && libShown(g)) { seen.add(g.id); out.push(g); } };
  childMetas(f).filter(k => k.role === 'version').forEach(add);
  edsOf(f).forEach(add);
  out.sure = out.length; // these are surely editions of this book; a book of the same name may be another book
  const t = norm(f.title);
  for (const g of LIB.files) { if (out.length >= 24) break; if (g.target == null && norm(g.title || '') === t) add(g); }
  return out;
}
/** @param {Reader.Book} f */
function cmpWith(f){
  const p = (S.cmpWith || {})[f.path]; const g = p && LIB.byPath.get(p);
  if (g && g.id !== f.id) return g;
  return null;
}
// the chooser: suggested, recent, and the whole library by name
/** @param {Reader.Book | null} f the book of the other side, when there is one: its editions are offered first */
function cmpChooserHtml(f){
  const sug = f ? cmpSuggest(f) : [], rec = (S.cmpRecent || []).map(p => LIB.byPath.get(p)).filter(g => g && (!f || g.id !== f.id) && !sug.includes(g));
  const row = g => `<button class="cmpr" data-g="${esc(g.path)}" title="${esc(placeTip(g))}"><span class="n">${esc(cmpName(g))}</span><span class="t">${esc(cmpTrail(g))}</span></button>`;
  const grp = (h, l) => l.length ? `<div class="mgpg"><div class="mgpgh">${h}</div>${l.map(row).join('')}</div>` : '';
  return `<input type="search" class="mgps cmpq" placeholder="חיפוש ספר בספרייה לפי שם" aria-label="חיפוש ספר בספרייה">
    <div class="mgpl cmpl"><div class="cmpfix">${grp('נוסחים ומהדורות של הספר', sug)}${grp('השוואות אחרונות', rec)}${sug.length || rec.length ? '' : '<div class="cmpno">כתבו את שם הספר שאליו תרצו להשוות.</div>'}</div><div class="cmphits"></div></div>`;
}
/** @param {Element} el @param {Reader.Book | null} f @param {(g: Reader.Book) => void} chosen */
function cmpChooserWire(el, f, chosen){
  el.addEventListener('click', e => { const x = e.target.closest('[data-g]'); const g = x && LIB.byPath.get(x.dataset.g); if (g) chosen(g); });
  const q = $('.cmpq', el), hits = $('.cmphits', el), fix = $('.cmpfix', el);
  let tm = 0;
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => {
    const ts = norm(q.value.trim()).split(/\s+/).filter(Boolean);
    fix.hidden = !!ts.length;
    if (!ts.length) { hits.innerHTML = ''; return; }
    const shown = libShown;
    const l = [];
    for (const g of LIB.files) { if (f && g.id === f.id || !shown(g)) continue; const h = norm((g.title || g.name) + ' ' + (g.label || '')); if (ts.every(t => h.includes(t))) { l.push([h.startsWith(ts[0]) ? 0 : 1, (g.title || '').length, g]); if (l.length > 600) break; } }
    l.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    hits.innerHTML = l.length ? `<div class="mgpg"><div class="mgpgh">בספרייה</div>${l.slice(0, 80).map(([, , g]) => `<button class="cmpr" data-g="${esc(g.path)}" title="${esc(placeTip(g))}"><span class="n">${esc(cmpName(g))}</span><span class="t">${esc(cmpTrail(g))}</span></button>`).join('')}</div>` : '<div class="cmpno">לא נמצא ספר בשם הזה.</div>';
  }, 120); };
}
// a line's words: without the verse number written before it, "(א)", and the edition marks {פ} {ס}
const cmpPlain = h => plainOfHtml(h).replace(/^\(\s*[א-ת]{1,4}[׳״'"]?\s*\)\s*/, '').replace(/\s*\{[פס]\}\s*/g, ' ').trim();
// the lines of a unit that carry text (no headings), with their names
/** @returns {[number, string][]} */
function cmpLines(bk, s, e){
  const out = [];
  for (let i = s; i < e; i++) { const x = bk.E[i]; if (x.h) continue; const t = cmpPlain(x.html); if (t) out.push([i, t]); }
  return out;
}
