/* =====================================================================
   תוצאות החיפוש בספרים (תוכנית החיפוש, שלב 2): בחלונית הצד (ברירת
   המחדל, הגדרות ← ספרייה ← חיפוש בספרים) או בלשונית משלהן, וכפתור
   שמעביר ביניהן. רשימת הספרים לפי קטגוריה עם ספירות מכל התוצאות,
   מיון (רלוונטיות, סדר הספרייה, סדר הדורות, מספר תוצאות), ותצוגה
   מקדימה של התוצאה עם מה שלפניה ואחריה (המנוע: book_around).
   בחלונית הצד לחיצה על תוצאה פותחת את הספר מיד; בלשונית היא מציגה
   את התוצאה בחלונית התצוגה המקדימה, ולחיצה כפולה פותחת.
   ===================================================================== */
const SR: { where: string; books: boolean; sel: string; pvT: number } = { where: '', books: false, sel: '', pvT: 0 };
const SR_SORTS: [string, string][] = [['rel', 'רלוונטיות'], ['lib', 'סדר הספרייה'], ['date', 'סדר הדורות'], ['count', 'מספר תוצאות']];

/** where the results are now: the side panel or their tab (the setting is where they start) */
function srWhere(): string { if (!SR.where) SR.where = S.srchWhere === 'tab' ? 'tab' : 'side'; return SR.where; }
/** the results' frame: the line of their state and tools, and the results */
function srBoxHtml(): string {
  return `<div class="sphead2"><div id="sStat" class="sstat"></div></div><div class="srbar" id="srBar" hidden><i></i></div><div id="sPrep"></div><div class="sres"><div class="sside" id="sSide"></div><div class="smain" id="sMain"></div><div class="spv" id="sPv"></div></div>`;
}
/** the side panel's part under the form: the results, or a line saying they are in their tab */
function srPaneHtml(): string {
  if (srWhere() === 'side') return `<div id="sResBox" class="srside">${srBoxHtml()}</div>`;
  return `<div class="srwhere">${ICON('tab')}<span>התוצאות מוצגות בלשונית משלהן.</span> <a id="srGoTab">מעבר אליהן</a> · <a id="srToSide">להציג כאן</a></div>`;
}
function srPaneWire(): void {
  const a = $('#srGoTab'), b = $('#srToSide');
  if (a) a.onclick = () => srOpenTab();
  if (b) b.onclick = () => srMove('side');
}
/** a search begins: its results' place is ready (the side panel is, the tab is opened) */
function srShow(): void { if (srWhere() === 'tab') srOpenTab(); }
function srTabIdx(): number { return (S.tabs || []).findIndex(t => !!(t && t.params && t.params.sres)); }
function srOpenTab(): void {
  if (parseHash().sres) return;
  const i = srTabIdx();
  if (i >= 0) { S.tabIdx = i; save(); go({ sres: '1' }); }
  else openInNewTab({ sres: '1' });
}
/** the button that moves the results to the other place */
function srMove(to: string): void {
  SR.where = to;
  if (to === 'tab') { renderSearchPage(); srOpenTab(); return; }
  // back to the side panel: their tab is closed
  const i = srTabIdx();
  if (i >= 0 && S.tabs) {
    S.tabs.splice(i, 1); if (!S.tabs.length) S.tabs = [{ params: {} }];
    if ((S.tabIdx || 0) >= i) S.tabIdx = Math.max(0, (S.tabIdx || 0) - 1);
    save(); const t = S.tabs[S.tabIdx || 0]; go(t && t.params ? t.params : {});
  }
  if (S.side !== 'search') { S.side = 'search'; save(); frameApply(); }
  renderSearchPage();
}
/** their tab (TABVIEWS, 10-navigation.js) */
function srTabShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  document.body.classList.add('srtabon');   // the three columns fill the tab, each scrolled by itself
  SR.where = 'tab';
  const v = need($('#view'), '#view');
  v.innerHTML = `<div class="srtab"><div id="sResBox" class="srwide">${srBoxHtml()}</div></div>`;
  const m = $('#main'); if (m) m.scrollTop = 0;
  setTimeout(syncTab, 0);   // the tab's name and the row under the tabs (10-navigation.js)
  if (S.side === 'search') renderSearchPage();
  srStat(); srDraw(false);
}
TABVIEWS.push({ key: 'sres', show: srTabShow, leave: () => document.body.classList.remove('srtabon'), title: () => 'תוצאות חיפוש' });

/** an element brought into view inside its own column only (scrollIntoView would move the tab's page too) */
function srScrollIn(el: HTMLElement, center: boolean): void {
  const box = el.closest('.sside, .smain, .spv'); if (!(box instanceof HTMLElement)) return;
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (center) box.scrollTop += r.top - b.top - (box.clientHeight - r.height) / 2;
  else if (r.top < b.top) box.scrollTop += r.top - b.top;
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
}
/** the count of the results, short: the full line (pools, time, the index) is its tip */
function srStatShort(): string {
  const st = SRCH.stat || '';
  const parts = st.split(' · ');
  return [(parts[0] || st).replace(/ ב־[\d,]+ מאגרים/, '').replace('חיבורים', 'ספרים')].concat(parts.filter(p => /נעצר|לא נקראו/.test(p))).join(' · ');
}
/** the bar of a search under way (the owner's wish: to see that it still searches): how much of it is done, 0…1;
    null = the search ended */
function srProgress(frac: number | null): void {
  const bar = $('#srBar'); if (!bar) return;
  bar.hidden = frac == null;
  const i = bar.firstElementChild; if (i instanceof HTMLElement && frac != null) i.style.width = `${Math.max(3, Math.round(frac * 100))}%`;
}
/** the line over the results: how many, the order, the place, and the export */
function srStat(): void {
  const st = $('#sStat'); if (!st) return;
  const prep = $('#sPrep'); if (prep) { prep.innerHTML = sbPrepNote(); sbPrepWire(); }
  if (SRCH.running || !SRCH.stat) { if (SRCH.stat === '' && !SRCH.running) st.textContent = ''; return; }
  const sort = S.srchSort || 'rel';
  const tab = srWhere() === 'tab';
  if (!SRCH.total) { st.innerHTML = `<span class="srn1" title="${esc(SRCH.stat)}">לא נמצאו תוצאות</span>`; return; }
  st.innerHTML = `<span class="srn1" title="${esc(SRCH.stat)}">${esc(srStatShort())}</span>
    <span class="srtools"><label class="srsort" title="סדר התוצאות">${ICON('list')}<select id="srSort" aria-label="סדר התוצאות">${SR_SORTS.map(([k, n]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <button class="spsmall" id="sKwicT" title="תצוגת שורות (קונקורדנציה)">${S.kwic ? 'קטעים' : 'שורות'}</button>
    <button class="spsmall" id="srMove" title="${tab ? 'הצגת התוצאות בחלונית הצד' : 'הצגת התוצאות בלשונית משלהן'}">${ICON(tab ? 'sidebar' : 'tab')}${tab ? 'לחלונית' : 'ללשונית'}</button>
    ${mineResultsBtns()}
    <button class="spsmall" id="sExpW" title="ייצוא התוצאות לקובץ Word">Word</button><button class="spsmall" id="sExpC" title="ייצוא התוצאות לקובץ Excel (CSV)">Excel</button></span>`;
  const so = $<HTMLSelectElement>('#srSort'); if (so) so.onchange = () => { S.srchSort = so.value; save(); srDraw(false); };
  const kw = $<HTMLButtonElement>('#sKwicT'); if (kw) kw.onclick = () => { S.kwic = !S.kwic; save(); srStat(); srDraw(false); };
  const mv = $<HTMLButtonElement>('#srMove'); if (mv) mv.onclick = () => srMove(tab ? 'side' : 'tab');
  const w = $<HTMLButtonElement>('#sExpW'); if (w) w.onclick = () => exportResults('doc');
  const c = $<HTMLButtonElement>('#sExpC'); if (c) c.onclick = () => exportResults('csv');
  mineResultsWire();
}

type SrBook = { id: number; f: Reader.Book; hits: Reader.SearchHit[]; best: number };
/** the results by category, each category's books in the order chosen */
function srGroups(): { cat: string; n: number; books: SrBook[] }[] {
  const order = searchCats().cats; const sort = S.srchSort || 'rel';
  const par = !!(SRCH.q && SRCH.q.mode === 'par');
  const base = par ? bfBaseIds() : new Set<number>();
  const out: { cat: string; n: number; books: SrBook[] }[] = [];
  for (const [cat, g] of SRCH.groups || new Map<string, Map<number, Reader.SearchHit[]>>()) {
    const books: SrBook[] = [];
    let n = 0;
    for (const [id, hits] of g) {
      const f = LIB.files[id]; if (!f) continue;
      n += hits.length;
      books.push({ id, f, hits, best: hits.reduce((a, h) => Math.max(a, h.rel || 0, h.score || 0), 0) });
    }
    // parallels: the source itself first — a base text (ספרי יסוד) before the books that cite it
    if (par) books.sort((a, b) => Number(base.has(b.id)) - Number(base.has(a.id)) || b.best - a.best || b.hits.length - a.hits.length || a.id - b.id);
    else if (sort === 'rel') books.sort((a, b) => b.best - a.best || b.hits.length - a.hits.length || a.id - b.id);
    else if (sort === 'count') books.sort((a, b) => b.hits.length - a.hits.length || a.id - b.id);
    else if (sort === 'date') books.sort((a, b) => chronoKey(a.f) - chronoKey(b.f) || a.id - b.id);
    else books.sort((a, b) => a.id - b.id);
    out.push({ cat, n, books });
  }
  if (par) out.sort((a, b) => srLayer(a.cat) - srLayer(b.cat) || order.indexOf(a.cat) - order.indexOf(b.cat));
  else if (sort === 'count') out.sort((a, b) => b.n - a.n);
  else out.sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat));
  return out;
}
/** the layer of a section of the library, for the parallels (the owner's order, Dec 2026): the verse, the Mishna,
    the Talmud, the Midrash, the Rambam and the Shulchan Aruch, and then the books that cite them */
function srLayer(cat: string): number {
  const c = cat.replace(/["״׳']/g, '');
  if (/^(מקרא|תנך|תורה נביאים)/.test(c)) return 0;
  if (/^(משנה|תוספתא)(?! ברורה| תורה)/.test(c)) return 1;
  if (/^(תלמוד|בבלי|ירושלמי|שס)/.test(c)) return 2;
  if (/^מדרש/.test(c)) return 3;
  if (/^(הלכה|רמבם|משנה תורה|שולחן ערוך|שלחן ערוך|טור)/.test(c)) return 4;
  return 9;
}
/** a book's lines in the order chosen: by relevance the best first, else as they stand in the book */
function srHitsOf(b: SrBook): Reader.SearchHit[] {
  const par = !!(SRCH.q && SRCH.q.mode === 'par');
  if (par) return b.hits.slice().sort((x, y) => y.score - x.score || x.i - y.i);
  if ((S.srchSort || 'rel') === 'rel') return b.hits.slice().sort((x, y) => (y.rel || 0) - (x.rel || 0) || x.i - y.i);
  return b.hits.slice().sort((x, y) => x.i - y.i);
}

/** the results (drawSearchResults, 13-search-engine.js); partial = while the search still runs */
function srDraw(partial: boolean): void {
  const side = $('#sSide'), main = $('#sMain'); if (!side || !main) return;
  const groups = srGroups();
  const tab = srWhere() === 'tab' && !!$('.srwide');
  // the books with their counts, by category: in the tab beside the results, in the panel folded above them
  const nb = groups.reduce((a, g) => a + g.books.length, 0);
  const only = SRCH.only;
  const bookRow = (b: SrBook) => `<a class="srbk ${only && only.book === b.id ? 'on' : ''}" data-book="${b.id}" title="${esc(b.f.title)}"><span>${esc(b.f.title)}</span><small>${b.hits.length.toLocaleString()}</small></a>`;
  const list = groups.map(g => `<div class="srcat"><a class="srcn ${only && only.cat === g.cat && only.book == null ? 'on' : ''}" data-cat="${esc(g.cat)}"><span>${esc(g.cat)}</span><small>${g.n.toLocaleString()}</small></a>${g.books.slice(0, 400).map(bookRow).join('')}${g.books.length > 400 ? `<div class="setmuted">ועוד ${(g.books.length - 400).toLocaleString()} ספרים</div>` : ''}</div>`).join('');
  side.innerHTML = groups.length ? (tab ? `<div class="srsh">ספרים (${nb.toLocaleString()})</div>${list}` : `<details class="srbooks" ${SR.books ? 'open' : ''}><summary>הספרים שנמצאו (${nb.toLocaleString()})</summary>${list}</details>`) : '';
  const det = $<HTMLDetailsElement>('.srbooks', side); if (det) det.ontoggle = () => { SR.books = det.open; };
  $$<HTMLElement>('[data-book]', side).forEach(a => a.onclick = () => { const id = +(a.dataset.book || 0); SRCH.only = only && only.book === id ? null : { book: id }; srDraw(false); });
  $$<HTMLElement>('[data-cat]', side).forEach(a => a.onclick = () => { const c = a.dataset.cat || ''; SRCH.only = only && only.cat === c && only.book == null ? null : { cat: c }; srDraw(false); });
  if (S.kwic && !partial || (SRCH.q && SRCH.q.scope === 'tanakh' && !partial)) { drawKwic(); return; }
  if (partial && main.childElementCount > 0) return;
  // the results shown: all, or of the category / the book chosen in the list
  const shown = groups.filter(g => !only || only.cat == null || g.cat === only.cat || only.book != null)
    .map(g => ({ cat: g.cat, n: g.n, books: g.books.filter(b => !only || only.book == null || b.id === only.book) })).filter(g => g.books.length);
  const chip = only ? `<div class="sronly">מוצג רק: <b>${esc(only.book != null ? (LIB.files[only.book] || { title: '' }).title : only.cat || '')}</b> <button class="spsmall" id="srAll">${ICON('close')}כל התוצאות</button></div>` : '';
  const hitRow = (b: SrBook, r: Reader.SearchHit) => `<div class="sr" data-p="${esc(b.f.path)}" data-l="${r.i}" tabindex="0"><div class="srh"><a class="srref">${esc(r.ref || b.f.title)}</a>${r.score ? ` <small>(${r.score} מילים משותפות)</small>` : ''}${tab ? '' : `<button class="srpv" title="תצוגה מקדימה: מה שלפני התוצאה ואחריה">${ICON('chev')}</button>`}</div><div class="srs">${r.snip}</div></div>`;
  main.innerHTML = chip + (shown.map(g => `<details class="sgrp" open><summary>${esc(g.cat)} <small>(${g.n.toLocaleString()} תוצאות)</small></summary>${g.books.map(b => { const hs = srHitsOf(b); return `<div class="sbook" id="sb${b.id}"><div class="sbt">${esc(b.f.title)} <small>(${b.hits.length.toLocaleString()})</small></div>${hs.slice(0, 50).map(r => hitRow(b, r)).join('')}${hs.length > 50 ? `<a class="smore" data-more="${b.id}">עוד ${(hs.length - 50).toLocaleString()} תוצאות בספר זה…</a>` : ''}</div>`; }).join('')}</details>`).join('') || (SRCH.running ? '' : '<div class="empty">לא נמצאו תוצאות</div>'));
  const all = $('#srAll', main); if (all) all.onclick = () => { SRCH.only = null; srDraw(false); };
  $$<HTMLElement>('[data-more]', main).forEach(a => a.onclick = () => {
    const id = +(a.dataset.more || 0); const g = groups.flatMap(x => x.books).find(x => x.id === id); if (!g) return;
    const box = document.createElement('div'); box.innerHTML = srHitsOf(g).slice(50).map(r => hitRow(g, r)).join(''); a.replaceWith(...Array.from(box.children));
  });
  if (tab) srPvShow(null);
}

/* ---- the click on a result ---- */
/** the panel opens the book at once (57-search-pane.js does it); the tab shows the result in the preview, a double click opens */
document.addEventListener('click', ev => {
  const t = ev.target instanceof Element ? ev.target : null; if (!t) return;
  const pv = t.closest('.srpv');
  if (pv) { ev.stopPropagation(); ev.preventDefault(); const d = pv.closest<HTMLElement>('.sr'); if (d) srInline(d); return; }
  const d = t.closest<HTMLElement>('.srwide .sr'); if (!d) return;
  ev.stopPropagation(); ev.preventDefault();
  if (ev.ctrlKey || ev.metaKey) { srOpen(d, true); return; }
  srPvShow(d);
}, true);
document.addEventListener('dblclick', ev => {
  const t = ev.target instanceof Element ? ev.target : null; const d = t ? t.closest<HTMLElement>('.srwide .sr') : null;
  if (d) { ev.preventDefault(); srOpen(d, false); }
}, true);
document.addEventListener('keydown', ev => {
  const t = ev.target instanceof Element ? ev.target : null; const d = t ? t.closest<HTMLElement>('.srwide .sr') : null; if (!d) return;
  if (ev.key === 'Enter') { ev.preventDefault(); srOpen(d, ev.ctrlKey); }
  else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const all = $$<HTMLElement>('.srwide .sr'); const i = all.indexOf(d) + (ev.key === 'ArrowDown' ? 1 : -1);
    const n = all[i]; if (n) { n.focus({ preventScroll: true }); srPvShow(n); srScrollIn(n, false); }
  }
});
/** a result opened in its book: the words marked, in this tab or a new one */
function srOpen(d: HTMLElement, newTab: boolean, mode?: string): void {
  const prm: Reader.Place = { p: d.dataset.p || '', l: d.dataset.l || '' };
  if (mode) prm.m = mode;
  const hl = srHl(d);
  if (newTab || srWhere() === 'tab') openInNewTab(prm, hl); else { ST.hl = hl; go(prm); }
}
/** the words a result found, to be marked in its book (each of them, not the whole passage: the owner's wish) */
function srHl(d: HTMLElement): Reader.View['hl'] {
  const words = [...new Set(Array.from(d.querySelectorAll('mark')).map(m => (m.textContent || '').trim()).filter(Boolean))];
  return words.length ? { text: words[0] || '', words, opts: { ignoreMarks: true }, path: d.dataset.p || '' } : null;
}
/** the lines around a result, from the engine */
async function srAround(d: HTMLElement, n: number): Promise<Engine.BookAround | null> {
  const f = LIB.byPath.get(d.dataset.p || ''); if (!f) return null;
  const src = bookSrc(f); if (!src) return null;
  try { return await DESK.call('book_around', { c: Object.assign({ title: f.title }, src), line: +(d.dataset.l || 0), n }); } catch(e) { return null; }
}
/** the found words marked in a line of the preview */
function srMarkIn(html: string, words: string[]): string {
  const el = document.createElement('div'); el.innerHTML = html;
  const ws = new Set(words.map(w => normW(w)).filter(Boolean)); if (!ws.size) return el.innerHTML;
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const txt = n.textContent || ''; const parts = txt.split(/(\s+)/);
      if (!parts.some(p => ws.has(normW(p.replace(/[^\u0590-\u05FF"']/g, ''))))) return;
      const frag = document.createDocumentFragment();
      for (const p of parts) {
        if (ws.has(normW(p.replace(/[^\u0590-\u05FF"']/g, '')))) { const m = document.createElement('mark'); m.textContent = p; frag.appendChild(m); }
        else frag.appendChild(document.createTextNode(p));
      }
      n.parentNode && n.parentNode.replaceChild(frag, n);
    } else Array.from(n.childNodes).forEach(walk);
  };
  walk(el);
  return el.innerHTML;
}
/** a line around the result, as plain text cut to its part nearest the result (before it: its end; after it: its start) */
function srCut(html: string, before: boolean, max: number): string {
  const el = document.createElement('div'); el.innerHTML = html;
  const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return esc(t);
  if (before) { const c = t.slice(t.length - max); return '… ' + esc(c.slice(c.indexOf(' ') + 1)); }
  const c = t.slice(0, max); return esc(c.slice(0, c.lastIndexOf(' '))) + ' …';
}
function srAroundHtml(a: Engine.BookAround, d: HTMLElement, max: number): string {
  const words = Array.from(d.querySelectorAll('.srs mark')).map(m => m.textContent || '');
  const clean = (h: string) => h.replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+="[^"]*"/gi, '');
  const at = a.lines.findIndex(l => l.hit);
  return `${a.heads.length ? `<div class="pvhead">${a.heads.map(h => esc(h.replace(/<[^>]+>/g, ''))).join(' › ')}</div>` : ''}<div class="pvtext">${a.lines.map((l, i) => `<p class="${l.hit ? 'hit' : ''}">${l.hit ? srMarkIn(clean(l.html), words) : srCut(l.html, i < at, max)}</p>`).join('')}</div>`;
}
/** the panel: the lines around the result, folded under it */
async function srInline(d: HTMLElement): Promise<void> {
  const old = d.querySelector('.srctx'); if (old) { old.remove(); d.classList.remove('open'); return; }
  d.classList.add('open');
  const box = document.createElement('div'); box.className = 'srctx'; box.innerHTML = '<span class="setmuted">טוען…</span>'; d.appendChild(box);
  const a = await srAround(d, 2);
  box.innerHTML = a && a.lines.length ? srAroundHtml(a, d, 160) + srPvBtns() : '<span class="setmuted">אין תצוגה מקדימה לספר הזה</span>';
  srPvBtnsWire(box, d);
}
function srPvBtns(): string {
  return `<div class="pvbtns"><button class="pbtn pri" data-pv="open">פתיחה</button><button class="pbtn" data-pv="tab">בלשונית חדשה</button><button class="pbtn" data-pv="mg">עם המפרשים</button></div>`;
}
function srPvBtnsWire(box: HTMLElement, d: HTMLElement): void {
  $$<HTMLButtonElement>('[data-pv]', box).forEach(b => b.onclick = ev => { ev.stopPropagation(); const k = b.dataset.pv; srOpen(d, k === 'tab', k === 'mg' ? 'mg' : undefined); });
}
/** the tab: the result chosen, in the preview beside the results */
async function srPvShow(d: HTMLElement | null): Promise<void> {
  const pv = $('#sPv'); if (!pv) return;
  $$('.srwide .sr.sel').forEach(x => x.classList.remove('sel'));
  if (!d) { pv.innerHTML = `<div class="pvempty">${ICON('book')}<span>לחיצה על תוצאה מציגה אותה כאן עם מה שלפניה ואחריה. לחיצה כפולה או Enter פותחים את הספר.</span></div>`; return; }
  d.classList.add('sel');
  const key = (d.dataset.p || '') + '#' + (d.dataset.l || '');
  SR.sel = key;
  const f = LIB.byPath.get(d.dataset.p || '');
  const ref = d.querySelector('.srref'); const refT = ref ? ref.textContent || '' : '';
  pv.innerHTML = `<div class="pvtitle"><b>${esc(f ? f.title : '')}</b> <span>${esc(refT)}</span></div><div class="pvbody"><span class="setmuted">טוען…</span></div>`;
  const a = await srAround(d, 3);
  if (SR.sel !== key) return;
  const body = $('.pvbody', pv); if (!body) return;
  body.innerHTML = a && a.lines.length ? srAroundHtml(a, d, 400) : '<span class="setmuted">אין תצוגה מקדימה לספר הזה</span>';
  pv.insertAdjacentHTML('beforeend', srPvBtns());
  srPvBtnsWire(pv, d);
  const hit = $('.pvtext p.hit', pv); if (hit) srScrollIn(hit, true);
}

/* the setting: where the results start (the button above them moves the results of now) */
SET_MORE.push(secs => {
  const lib = secs.find(s => s.id === 'lib'); if (!lib) return;
  const g = lib.groups.find(x => x.name === 'חיפוש בספרים'); if (!g) return;
  g.rows.unshift(
    Object.assign(sel('srchWhere', 'מקום התוצאות', 'בחלונית הצד הספרים נשארים בלשוניות והתוצאות לידם. אפשר להעביר גם בכפתור שמעל התוצאות', [['side', 'בחלונית הצד'], ['tab', 'בלשונית משלהן']]), { get: () => S.srchWhere === 'tab' ? 'tab' : 'side', after: () => { SR.where = ''; } }),
    Object.assign(sel('srchSort', 'סדר התוצאות', 'אפשר לשנות גם ברשימה שמעל התוצאות', SR_SORTS), { get: () => S.srchSort || 'rel', after: () => { try { srDraw(false); } catch(e) {} } }),
  );
});
