/* =====================================================================
   תוצאות החיפוש בספרים (תוכנית החיפוש, שלב 2): בחלונית הצד (ברירת
   המחדל, הגדרות ← חיפוש) או בלשונית משלהן, וכפתור
   שמעביר ביניהן. רשימת הספרים לפי קטגוריה עם ספירות מכל התוצאות,
   מיון (רלוונטיות, סדר הספרייה, סדר הדורות, מספר תוצאות), ותצוגה
   מקדימה של התוצאה עם מה שלפניה ואחריה (המנוע: book_around).
   בחלונית הצד לחיצה על תוצאה פותחת את הספר מיד; בלשונית היא מציגה
   את התוצאה בחלונית התצוגה המקדימה, ולחיצה כפולה פותחת.
   ===================================================================== */
const SR: { where: string; books: boolean; sel: string; pvT: number; drawn: number; parts: SrBook[][]; memo: { key: string; val: SrGroup[] } | null } = { where: '', books: false, sel: '', pvT: 0, drawn: -1, parts: [], memo: null };
/** The heights of the results' parts, px (frame.css reads them as --bt, --srh, --mh, --pad). Each part has ONE height,
    whatever its words, so the page lays every book out before its lines come and nothing moves when they do. */
const SR_H = { side: { bt: 30, row: 74, more: 22, pad: 8 }, tab: { bt: 34, row: 80, more: 22, pad: 4 } };
/** the books are drawn in parts of so many: a part far from the screen is only its height */
const SR_PART = 20;
/** the books whose lines come before the first drawing (a screen and more) */
const SR_FIRST = 12;
/** the name of the results that were read line by line beside the index's own (books the index does not hold yet) */
const SR_EXTRA = 'ספרים שעוד לא נכנסו לאינדקס';
const SR_SORTS: [string, string][] = [['rel', 'רלוונטיות'], ['lib', 'סדר הספרייה'], ['date', 'סדר הדורות'], ['count', 'מספר תוצאות']];

/** where the results are now: the side panel or their tab (the setting is where they start) */
function srWhere(): string { if (!SR.where) SR.where = S.srchWhere === 'tab' ? 'tab' : 'side'; return SR.where; }
/** the results' frame: the line of their state and tools, and the results */
function srBoxHtml(): string {
  return `<div class="sphead2"><div id="sStat" class="sstat"></div><div class="srbar" id="srBar"><i></i></div></div><div id="sPrep"></div><div class="sres"><div class="sside" id="sSide"></div><div class="smain" id="sMain"></div><div class="spv" id="sPv"></div></div>`;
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
  bar.classList.toggle('on', frac != null);
  const i = bar.firstElementChild; if (i instanceof HTMLElement && frac != null) i.style.width = `${Math.max(3, Math.round(frac * 100))}%`;
}
/** the line over the results: how many, the order, the place, and the export. It is always there, at its full
    height, so the results under it never move when a search begins or ends; with nothing found its tools rest. */
function srStat(): void {
  const st = $('#sStat'); if (!st) return;
  const prep = $('#sPrep'); if (prep) { prep.innerHTML = sbPrepNote(); sbPrepWire(); }
  const sort = S.srchSort || 'rel';
  const tab = srWhere() === 'tab';
  const have = !!SRCH.total && !!SRCH.stat;
  const text = SRCH.running && !have ? 'מחפש…' : !SRCH.stat ? '' : SRCH.total ? srStatShort() : 'לא נמצאו תוצאות';
  const nb = have ? srGroups().reduce((a, g) => a + g.books.length, 0) : 0;
  const off = have ? '' : 'disabled';
  // two rows, each at its own height: the count with the view's buttons, then the books, the order and the forms
  st.innerHTML = `<div class="srl1"><span class="srn1" title="${esc(SRCH.stat || '')}">${esc(text)}</span>
      <button class="srico ${S.kwic ? 'on' : ''}" id="sKwicT" ${off} title="${S.kwic ? 'התוצאות כקטעים, לפי ספר' : 'התוצאות כשורות, המילה שנמצאה באמצע (קונקורדנציה)'}">${ICON('list')}</button>
      <button class="srico" id="srExp" ${off} title="ייצוא התוצאות לקובץ Word או Excel">${ICON('download')}</button>
      <button class="srico" id="srMove" title="${tab ? 'הצגת התוצאות בחלונית הצד' : 'הצגת התוצאות בלשונית משלהן, עם רשימת הספרים ותצוגה מקדימה'}">${ICON(tab ? 'sidebar' : 'tab')}</button></div>
    <div class="srtools">${tab ? '' : `<button class="spsmall ${SR.books ? 'on' : ''}" id="srBooksB" ${off} title="הספרים שנמצאו בהם תוצאות, לפי מדור: לחיצה על ספר מציגה רק את התוצאות שלו">${ICON('book')}ספרים${nb ? ` (${nb.toLocaleString()})` : ''}</button>`}<label class="srsort" title="סדר התוצאות">סדר:<select id="srSort" aria-label="סדר התוצאות" ${off}>${SR_SORTS.map(([k, n]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${n}</option>`).join('')}</select></label>${mineResultsBtns(!have)}</div>`;
  const so = $<HTMLSelectElement>('#srSort'); if (so) so.onchange = () => { S.srchSort = so.value; S.kwicSort = ''; save(); void srRedraw(); };
  const kw = $<HTMLButtonElement>('#sKwicT'); if (kw) kw.onclick = () => { S.kwic = !S.kwic; save(); srStat(); void srRedraw(); };
  const mv = $<HTMLButtonElement>('#srMove'); if (mv) mv.onclick = () => srMove(tab ? 'side' : 'tab');
  const ex = $<HTMLButtonElement>('#srExp'); if (ex) ex.onclick = () => srExportPop();
  const bb = $<HTMLButtonElement>('#srBooksB'); if (bb) bb.onclick = () => srBooksPop(!SR.books);
  mineResultsWire();
}
/** the export's two kinds, in a small list under its button */
function srExportPop(): void {
  const old = $('#srExpPop'); if (old) { old.remove(); return; }
  const head = $('#sResBox .sphead2'); if (!head) return;
  const p = document.createElement('div'); p.id = 'srExpPop'; p.className = 'sbpop srexp';
  p.innerHTML = `<button class="sbhit" id="sExpW">${ICON('file')}<span>קובץ Word</span></button><button class="sbhit" id="sExpC">${ICON('file')}<span>קובץ Excel (CSV)</span></button><button class="sbhit" id="sExpP">${ICON('printer')}<span>הדפסה</span></button>`;
  head.appendChild(p);
  const w = $<HTMLButtonElement>('#sExpW', p), c = $<HTMLButtonElement>('#sExpC', p);
  if (w) w.onclick = () => { p.remove(); void exportResults('doc'); };
  if (c) c.onclick = () => { p.remove(); void exportResults('csv'); };
  const pr = $('#sExpP', p); if (pr) pr.onclick = () => { p.remove(); void printResults(); };
  const close = (ev: MouseEvent) => { const t = ev.target instanceof Node ? ev.target : null; if (t && p.contains(t)) return; p.remove(); document.removeEventListener('mousedown', close, true); };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
}
/** a word to the user in the results' line, in place of the count (no words were typed, the engine's refusal) */
function srStatNote(text: string): void { srStat(); const n = $('.srn1'); if (n) { n.textContent = text; n.title = text; } }
/** the panel: the list of the books found opens over the results (it never pushes them down) */
function srBooksPop(open: boolean): void {
  SR.books = open;
  const side = $('#sSide'); if (!side || srWhere() === 'tab') return;
  const b = $('#srBooksB'); if (b) b.classList.toggle('on', open);
  if (!open) { side.classList.remove('open'); return; }
  const old = $<HTMLInputElement>('#srBkQ', side); if (old) old.value = '';
  srBooksDraw();
  const f = $<HTMLInputElement>('#srBkQ', side); if (f) f.focus({ preventScroll: true });
  const close = (ev: MouseEvent) => {
    const t = ev.target instanceof Node ? ev.target : null;
    if (t && (side.contains(t) || (t instanceof Element && t.closest('#srBooksB')))) return;
    document.removeEventListener('mousedown', close, true);
    if (SR.books) srBooksPop(false);
  };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
}

type SrBook = { id: number; f: Reader.Book; n: number; best: number; hits: Reader.SearchHit[]; live: boolean };
type SrGroup = { cat: string; n: number; books: SrBook[] };
/** the results by category, each category's books in the order chosen: the books the index found lines in (their
    lines come as they are shown, 93-search-rows.ts) and the books that were read line by line (their lines are
    here). When both are there, the read ones are one last group of their own: they come later, and what is already
    on the screen does not move for them. */
function srGroups(): SrGroup[] {
  const sort = S.srchSort || 'rel';
  // (asked several times for one drawing, and a search may find thousands of books: made once for what it is made of)
  const key = [SRCH.run || 0, SRCH.gen || 0, sort, SRCH.live ? SRCH.live.id : '', LIB.scanN || 0, LU.ver].join('|');
  if (SR.memo && SR.memo.key === key) return SR.memo.val;
  const order = searchCats().cats;
  const par = !!(SRCH.q && SRCH.q.mode === 'par');
  const base = srBase();
  const L = SRCH.live && SRCH.live.books.size ? SRCH.live : null;
  const cats = new Map<string, SrBook[]>();
  const put = (cat: string, b: SrBook) => { const g = cats.get(cat); if (g) g.push(b); else cats.set(cat, [b]); };
  if (L) for (const [k, b] of L.books) { const f = LIB.byPath.get(k); if (f && f.supported && f.id != null) put(categoryOf(f), { id: f.id, f, n: b.n, best: b.best, hits: [], live: true }); }
  const extra: SrBook[] = [];
  for (const [cat, g] of SRCH.groups || new Map<string, Map<number, Reader.SearchHit[]>>()) {
    for (const [id, hits] of g) {
      const f = LIB.files[id]; if (!f || (L && L.books.has(f.path))) continue;
      const b: SrBook = { id, f, n: hits.length, best: hits.reduce((a, h) => Math.max(a, h.rel || h.score || 0), 0), hits, live: false };
      if (L) extra.push(b); else put(cat, b);
    }
  }
  let top = 0;
  for (const g of [...cats.values(), extra]) for (const b of g) top = Math.max(top, b.best);
  // parallels: what only shares a common phrase with the passage goes after all that quotes it
  const weak = (best: number) => Number(best * 2 < top);
  // the source itself, where it answers as well as the books that cite it (93-source-first.ts)
  const src = (b: SrBook) => Number(base.has(b.id) && srSourceGood(b.best, top));
  // the library's own order, as its tree is shown
  const rank = libRank();
  const place = (a: SrBook, b: SrBook) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) || a.id - b.id;
  const sortBooks = (books: SrBook[]) => {
    // parallels: the source itself first — a base text (ספרי יסוד) before the books that cite it
    if (par) books.sort((a, b) => weak(a.best) - weak(b.best) || Number(base.has(b.id)) - Number(base.has(a.id)) || b.best - a.best || b.n - a.n || place(a, b));
    // by relevance too, the owner's rule: the verse itself, and then who quotes it
    else if (sort === 'rel') books.sort((a, b) => src(b) - src(a) || b.best - a.best || (src(a) ? 0 : b.n - a.n) || place(a, b));
    else if (sort === 'count') books.sort((a, b) => b.n - a.n || place(a, b));
    else if (sort === 'date') { const at = new Map(books.map(b => [b.id, chronoKey(b.f)])); books.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0) || place(a, b)); }
    else books.sort(place);
  };
  const out: SrGroup[] = [];
  for (const [cat, books] of cats) { sortBooks(books); out.push({ cat, n: books.reduce((a, b) => a + b.n, 0), books }); }
  // (a section where a base text itself has it, before one where only the books on it do: the mishna before a sermon on
  // the Torah that cites it)
  const own = (g: SrGroup) => Number(g.books.some(b => base.has(b.id) && !weak(b.best)));
  if (par) out.sort((a, b) => weak(srBest(a)) - weak(srBest(b)) || own(b) - own(a) || srLayer(a.cat) - srLayer(b.cat) || order.indexOf(a.cat) - order.indexOf(b.cat));
  else if (sort === 'count') out.sort((a, b) => b.n - a.n || order.indexOf(a.cat) - order.indexOf(b.cat));
  // by relevance: the sections where the source itself has it first; and in the smart search then the section that holds
  // the best result, so the lines that have every word as it was typed are met before the other forms and the lines
  // that lack a word
  else if (sort === 'rel') {
    const smart = !!SRCH.q && sbSmart(SRCH.q), has = (g: SrGroup) => Number(g.books.some(b => src(b)));
    out.sort((a, b) => has(b) - has(a) || (smart ? srBest(b) - srBest(a) : 0) || order.indexOf(a.cat) - order.indexOf(b.cat));
  }
  else out.sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat));
  if (extra.length) { sortBooks(extra); out.push({ cat: SR_EXTRA, n: extra.reduce((a, b) => a + b.n, 0), books: extra }); }
  SR.memo = { key, val: out };
  return out;
}
/** the best answer in a section */
function srBest(g: SrGroup): number { return g.books.reduce((a, b) => Math.max(a, b.best), 0); }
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
/** a book's lines in the order chosen: by relevance the best first, else as they stand in the book (a book the
    index answered for: the lines that came, which were asked for in that order) */
function srHitsOf(b: SrBook): Reader.SearchHit[] {
  if (b.live) {
    const lb = SRCH.live ? SRCH.live.books.get(b.f.path) : null; const out: Reader.SearchHit[] = [];
    for (const r of lb ? lb.rows : []) { if (!r) break; out.push(r); }
    return out;
  }
  const par = !!(SRCH.q && SRCH.q.mode === 'par');
  if (par) return b.hits.slice().sort((x, y) => (y.rel || 0) - (x.rel || 0) || x.i - y.i);
  if ((S.srchSort || 'rel') === 'rel') return b.hits.slice().sort((x, y) => (y.rel || 0) - (x.rel || 0) || x.i - y.i);
  return b.hits.slice().sort((x, y) => x.i - y.i);
}
/** the groups shown: all, or of the category / the book chosen in the list of books */
function srShown(groups: SrGroup[]): SrGroup[] {
  const only = SRCH.only;
  return groups.filter(g => !only || only.cat == null || g.cat === only.cat || only.book != null)
    .map(g => ({ cat: g.cat, n: g.n, books: g.books.filter(b => !only || only.book == null || b.id === only.book) })).filter(g => g.books.length);
}
/** a result of the smart search that lacks some of the words says how many it has ("3 מתוך 4 מילים"; short, "3/4",
    in the lines view), and its tip names the words it lacks: a word the line lacks is an empty one among its words
    (rsearch.rs), which stand in the order of the search's own */
function srLacksText(r: Reader.SearchHit, short?: boolean): string {
  const ws = r.words || []; const got = ws.filter(Boolean).length;
  if (ws.length < 2 || got === ws.length) return '';
  return short ? `${got}/${ws.length}` : `${got} מתוך ${ws.length} מילים`;
}
function srLacks(r: Reader.SearchHit, short?: boolean): string {
  const t = srLacksText(r, short); if (!t) return '';
  const ws = r.words || []; const ts = SRCH.q ? sbTermsOf(SRCH.q) : [];
  const no = ts.length === ws.length ? ts.filter((_, i) => !ws[i]).map(x => x.text) : [];
  const tip = no.length ? `לא ${no.length > 1 ? 'נמצאו' : 'נמצאה'} בשורה: ${no.join(', ')}` : 'בשורה הזאת לא נמצאו כל מילות החיפוש';
  return ` <small class="srlack" title="${esc(tip)}">${t}</small>`;
}
/** one result */
function srHitRow(f: Reader.Book, r: Reader.SearchHit): string {
  const tab = srWhere() === 'tab' && !!$('.srwide');
  const snip = tab ? r.snip : srSnipNear(r.snip, 28);
  return `<div class="sr" data-p="${esc(f.path)}" data-l="${r.i}" tabindex="0"><div class="srh"><a class="srref">${esc(r.ref || f.title)}</a>${r.score ? ` <small>(${r.score} מילים משותפות)</small>` : ''}${srLacks(r)}${tab ? '' : `<button class="srpv" title="תצוגה מקדימה: מה שלפני התוצאה ואחריה">${ICON('chev')}</button>`}</div><div class="srs">${snip}</div></div>`;
}
/** a result's words as the narrow panel shows them: two lines, so what stands before the first word found is cut to
    its last words — the word found is then always in sight */
function srSnipNear(snip: string, max: number): string {
  const at = snip.indexOf('<mark'); if (at <= max) return snip;
  const head = snip.slice(0, at);
  if (head.replace(/&[a-z#0-9]+;/g, '"').length <= max) return snip;
  let cut = head.length - max;
  const sp = head.indexOf(' ', cut); if (sp < 0 || sp >= head.length - 1) return snip;
  cut = sp + 1;
  return '… ' + head.slice(cut) + snip.slice(at);
}
/** the rows of a book's block: its first results, and the link to the rest */
function srBookRows(b: SrBook, per: number): string {
  const hs = srHitsOf(b); const show = Math.min(hs.length, per);
  return `<div class="sbt">${esc(b.f.title)} <small>(${b.n.toLocaleString()})</small></div>${hs.slice(0, show).map(r => srHitRow(b.f, r)).join('')}${b.n > show ? `<a class="smore" data-at="${show}">עוד ${(b.n - show).toLocaleString()} תוצאות בספר זה…</a>` : ''}`;
}
/** a book's block: with its first results when they are here, else at its height, waiting for them */
function srBookHtml(b: SrBook, per: number): string {
  const have = !b.live || srHitsOf(b).length >= Math.min(b.n, per);
  if (have) return `<div class="sbook" id="sb${b.id}" data-k="${esc(b.f.path)}">${srBookRows(b, per)}</div>`;
  const rows = Math.min(b.n, per);
  return `<div class="sbook wait" id="sb${b.id}" data-k="${esc(b.f.path)}" style="--n:${rows};--m:${b.n > rows ? 1 : 0}"><div class="sbt">${esc(b.f.title)} <small>(${b.n.toLocaleString()})</small></div></div>`;
}
function srH(): { bt: number; row: number; more: number; pad: number } { return srWhere() === 'tab' && !!$('.srwide') ? SR_H.tab : SR_H.side; }
/** the height of a book's block */
function srBookH(b: SrBook, per: number): number { const h = srH(); const rows = Math.min(b.n, per); return h.bt + rows * h.row + (b.n > rows ? h.more : 0) + h.pad; }
/** a category's books, in parts: the first ones drawn (their lines are here), the others only their height until
    they come near the screen (`liveWatch`, 93-search-rows.ts) */
function srGroupHtml(g: SrGroup, per: number, seen: { n: number }): string {
  let html = '';
  for (let at = 0; at < g.books.length; at += SR_PART) {
    const part = g.books.slice(at, at + SR_PART); const i = SR.parts.push(part) - 1;
    html += seen.n < SR_FIRST ? `<div class="srpart" data-i="${i}" data-on="1">${part.map(b => srBookHtml(b, per)).join('')}</div>` : `<div class="srpart" data-i="${i}" style="height:${part.reduce((a, b) => a + srBookH(b, per), 0)}px"></div>`;
    seen.n += part.length;
  }
  return `<section class="sgrp" data-g="${esc(g.cat)}"><h4 class="sgh">${esc(g.cat)} <small>(${g.n.toLocaleString()} תוצאות)</small></h4>${html}</section>`;
}
/** a part comes near the screen: its books are drawn, each waiting for its lines; the books that wait are returned */
function srPartShow(el: HTMLElement): string[] {
  const part = SR.parts[+(el.dataset.i || -1)]; if (!part || el.dataset.on) return [];
  el.dataset.on = '1';
  const per = livePer();
  el.innerHTML = part.map(b => srBookHtml(b, per)).join('');
  el.style.height = '';
  return part.filter(b => b.live).map(b => b.f.path);
}
/** the lines of a waiting block came (93-search-rows.ts) */
function srBookFill(el: HTMLElement): void {
  const f = LIB.byPath.get(el.dataset.k || ''); const lb = SRCH.live ? SRCH.live.books.get(el.dataset.k || '') : null; if (!f || !lb || f.id == null) return;
  el.innerHTML = srBookRows({ id: f.id, f, n: lb.n, best: lb.best, hits: [], live: true }, livePer());
  el.classList.remove('wait');
}
/** the first books' lines come before they are drawn, so the results appear whole, at once (the same books
    `srGroupHtml` draws: the leading parts, until there are enough) */
async function srPrefetch(): Promise<void> {
  const L = SRCH.live; if (!L || !L.books.size) return;
  liveResort();
  const per = livePer();
  const first: SrBook[] = [];
  for (const g of srShown(srGroups())) for (let at = 0; at < g.books.length && first.length < SR_FIRST; at += SR_PART) first.push(...g.books.slice(at, at + SR_PART));
  await liveRows(L, first.filter(b => b.live).map(b => ({ k: b.f.path, from: 0, n: per })));
}
/** the results drawn anew after a choice of the user's (the order, the books shown, the view) */
async function srRedraw(): Promise<void> {
  await srPrefetch();
  SR.drawn = -1;
  srDraw(false);
}

/** the list of the books found, by category, with their counts (the tab's side column; in the panel, the list that
    opens over the results): of each category the first books by the order chosen, or the ones whose name holds what
    was typed in the list's box */
function srBooksList(filter: string): string {
  const only = SRCH.only; const w = normW(filter.trim());
  const CAP = w ? 60 : 120;
  return srGroups().map(g => {
    const books = w ? g.books.filter(b => normW(b.f.title).includes(w)) : g.books;
    if (!books.length) return '';
    return `<div class="srcat"><a class="srcn ${only && only.cat === g.cat && only.book == null ? 'on' : ''}" data-cat="${esc(g.cat)}"><span>${esc(g.cat)}</span><small>${g.n.toLocaleString()}</small></a>${books.slice(0, CAP).map(b => `<a class="srbk ${only && only.book === b.id ? 'on' : ''}" data-book="${b.id}" title="${esc(b.f.title)}"><span>${esc(b.f.title)}</span><small>${b.n.toLocaleString()}</small></a>`).join('')}${books.length > CAP ? `<div class="setmuted srbkmore">ועוד ${(books.length - CAP).toLocaleString()} ספרים: אפשר לצמצם בתיבה שלמעלה</div>` : ''}</div>`;
  }).join('') || '<div class="setmuted">אין ספר בשם הזה בתוצאות</div>';
}
/** the books' list drawn (again: for another search, or for what was typed in its box) */
function srBooksDraw(): void {
  const side = $('#sSide'); if (!side) return;
  const tab = srWhere() === 'tab' && !!$('.srwide');
  const groups = srGroups();
  side.classList.toggle('pop', !tab);
  if (!groups.length) { side.innerHTML = ''; side.classList.remove('open'); SR.books = false; return; }
  if (!tab && !SR.books) { side.classList.remove('open'); return; }   // (the panel's list is made when it is opened)
  side.classList.toggle('open', !tab);
  const nb = groups.reduce((a, g) => a + g.books.length, 0);
  let q = $<HTMLInputElement>('#srBkQ', side);
  if (!q) {
    side.innerHTML = `<div class="srsh"><input id="srBkQ" placeholder="${tab ? `סינון ${nb.toLocaleString()} ספרים…` : 'שם ספר…'}" autocomplete="off" spellcheck="false" aria-label="סינון רשימת הספרים">${mineBooksBtn()}</div><div id="srBkList"></div>`;
    q = $<HTMLInputElement>('#srBkQ', side);
    const box = q; if (box) box.oninput = () => srBooksDraw();
    mineResultsWire();
  } else if (tab) q.placeholder = `סינון ${nb.toLocaleString()} ספרים…`;
  const list = $('#srBkList', side); if (!list) return;
  list.innerHTML = srBooksList(q ? q.value : '');
  const only = SRCH.only;
  const pick = (o: { cat?: string; book?: number } | null) => { SRCH.only = o; if (!tab) srBooksPop(false); void srRedraw(); };
  $$<HTMLElement>('[data-book]', list).forEach(a => a.onclick = () => { const id = +(a.dataset.book || 0); pick(only && only.book === id ? null : { book: id }); });
  $$<HTMLElement>('[data-cat]', list).forEach(a => a.onclick = () => { const c = a.dataset.cat || ''; pick(only && only.cat === c && only.book == null ? null : { cat: c }); });
}

/** the results (drawSearchResults, 13-search-engine.js); partial = while the search still runs */
function srDraw(partial: boolean): void {
  const side = $('#sSide'), main = $('#sMain'); if (!side || !main) return;
  const groups = srGroups();
  const tab = srWhere() === 'tab' && !!$('.srwide');
  const only = SRCH.only;
  srBooksDraw();
  if (S.kwic && !partial || (SRCH.q && SRCH.q.scope === 'tanakh' && !partial)) { void drawKwic(); return; }
  KWIC.n++;   // lines still being read are not drawn over the list
  const run = SRCH.run || 0;
  if (partial && SR.drawn === run && main.childElementCount > 0 && !(SRCH.live && SRCH.live.books.size)) return;
  const shown = srShown(groups);
  const per = livePer();
  const h = srH();
  main.style.cssText = `--bt:${h.bt}px;--srh:${h.row}px;--mh:${h.more}px;--pad:${h.pad}px`;
  // the index's results are on the screen already: only what was read since is added after them, nothing else moves
  if (SR.drawn === run && SRCH.live && SRCH.live.books.size && main.childElementCount > 0) {
    const ex = shown.find(g => g.cat === SR_EXTRA);
    const old = $<HTMLElement>(`.sgrp[data-g="${SR_EXTRA}"]`, main);
    if (ex) { const t = document.createElement('div'); t.innerHTML = srGroupHtml(ex, per, { n: SR_FIRST }); const n = t.firstElementChild; if (n) { if (old) old.replaceWith(n); else main.appendChild(n); liveWatch(main); } }
    return;
  }
  SR.drawn = run;
  const chip = only ? `<div class="sronly">מוצג רק: <b>${esc(only.book != null ? (LIB.files[only.book] || { title: '' }).title : only.cat || '')}</b> <button class="spsmall" id="srAll">${ICON('close')}כל התוצאות</button></div>` : '';
  srPeekClose();
  SR.parts = [];
  const seen = { n: 0 };
  main.innerHTML = chip + (shown.map(g => srGroupHtml(g, per, seen)).join('') || (SRCH.running || !SRCH.stat ? '' : '<div class="empty">לא נמצאו תוצאות</div>'));
  main.scrollTop = 0;
  const all = $('#srAll', main); if (all) all.onclick = () => { SRCH.only = null; void srRedraw(); };
  liveWatch(main);
  if (tab) void srPvShow(null);
}
/** "עוד … תוצאות בספר זה": the next results of the book come under the ones shown */
document.addEventListener('click', ev => {
  const a = ev.target instanceof Element ? ev.target.closest<HTMLElement>('#sMain .smore') : null; if (!a) return;
  ev.preventDefault(); ev.stopPropagation();
  const el = a.closest<HTMLElement>('.sbook'); const f = el ? LIB.byPath.get(el.dataset.k || '') : null; if (!el || !f) return;
  const at = +(a.dataset.at || 0);
  const add = (hs: Reader.SearchHit[], n: number) => {
    const box = document.createElement('div'); box.innerHTML = hs.map(r => srHitRow(f, r)).join('');
    a.before(...Array.from(box.children));
    const now = at + hs.length;
    if (now >= n || !hs.length) a.remove(); else { a.dataset.at = String(now); a.textContent = `עוד ${(n - now).toLocaleString()} תוצאות בספר זה…`; }
  };
  const L = SRCH.live; const lb = L ? L.books.get(f.path) : null;
  if (L && lb) {
    void liveRows(L, [{ k: f.path, from: at, n: LIVE_MORE }]).then(ok => { if (!ok || !a.isConnected) return; const hs: Reader.SearchHit[] = []; for (let i = at; i < at + LIVE_MORE; i++) { const r = lb.rows[i]; if (!r) break; hs.push(r); } add(hs, lb.n); });
    return;
  }
  const g = srGroups().flatMap(x => x.books).find(x => x.id === f.id); if (!g) return;
  add(srHitsOf(g).slice(at, at + LIVE_MORE), g.n);
}, true);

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
/** a row of the lines view opened: as a result of the list is — the panel opens it like a book of the list, the results'
    tab in a tab of its own —, with the words it found marked */
function srOpenLine(d: HTMLElement, ev: MouseEvent): void {
  if (d.closest('.srwide')) srOpen(d, ev.ctrlKey || ev.metaKey);
  else openBook({ p: d.dataset.p || '', l: d.dataset.l || '' }, ev, srHl(d));
}
/** the right click on a result (91-ctx-plain.ts): opening it each way, copying it with its source, and its book alone */
function srCtxRows(d: HTMLElement): CtxRow[] {
  const f = LIB.byPath.get(d.dataset.p || '');
  const ref = (d.querySelector('.srref')?.textContent || '').trim();
  const text = (d.querySelector('.srs')?.textContent || '').replace(/\s+/g, ' ').trim();
  const src = f ? (ref && !ref.includes(f.title) ? `${f.title}, ${ref}` : ref || f.title) : ref;
  const rows: CtxRow[] = [
    { t: 'פתיחה', ic: 'book', run: () => srOpen(d, false) },
    { t: 'פתיחה בלשונית חדשה', ic: 'tab', run: () => srOpen(d, true) },
    { t: 'פתיחה עם המפרשים', ic: 'library', run: () => srOpen(d, false, 'mg') },
    '-',
    { t: 'העתקה עם המקור', ic: 'copy', run: () => clipWrite(`${text} (${src})`, 'הועתק', f ? [f] : []) },
  ];
  if (f && f.id != null && !(SRCH.only && SRCH.only.book === f.id)) { const id = f.id; rows.push({ t: 'רק התוצאות של הספר הזה', ic: 'find', run: () => { SRCH.only = { book: id }; void srRedraw(); } }); }
  return rows;
}
/** the words a result found, to be marked in its book (each of them, not the whole passage: the owner's wish) */
function srHl(d: HTMLElement): Reader.View['hl'] {
  // a row of the lines view (24-concordance.js) has no marks of its own: its found words are its `data-w`
  const found = d.dataset.w != null ? d.dataset.w.split('|') : Array.from(d.querySelectorAll('mark')).map(m => m.textContent || '');
  // (words found side by side come as one mark, with the space between them: each is marked in the book by itself,
  // and marksJoin joins them there again)
  const words = [...new Set(found.flatMap(w => w.split(/[\s\u05BE]+/)).filter(Boolean))];
  return words.length ? { text: words[0] || '', words, opts: { ignoreMarks: true }, path: d.dataset.p || '' } : null;
}
/** the lines around a result, from the engine */
async function srAround(d: HTMLElement, n: number): Promise<Engine.BookAround | null> {
  const f = LIB.byPath.get(d.dataset.p || ''); if (!f) return null;
  const src = bookSrc(f); if (!src) return null;
  try { return await DESK.call('book_around', { c: Object.assign({ title: f.title }, src), line: +(d.dataset.l || 0), n }); } catch(e) { return null; }
}
/** Found words that stand side by side are ONE mark, with the space between them (the owner's wish, Dec 2026): marks
    of one kind with nothing but spaces or a maqaf between them are joined. The engine's snippet comes so already
    (rsearch.rs); this is for the marks the window makes word by word — the opened book, the lines around a result. */
function marksJoin(root: ParentNode): void {
  root.normalize();   // (making the marks leaves empty pieces of text between them)
  for (const m of Array.from(root.querySelectorAll('mark'))) {
    for (;;) {
      const gap = m.nextSibling; const next = gap ? gap.nextSibling : null;
      if (!gap || gap.nodeType !== 3 || !(next instanceof Element) || next.tagName !== 'MARK' || next.className !== m.className) break;
      if (!/^[\s\u05BE]+$/.test(gap.nodeValue || '')) break;
      m.append(gap, ...Array.from(next.childNodes)); next.remove();
    }
  }
}
/** a written word in its three parts: what stands before it (a bracket, a quotation mark), the word, and what stands
    after it — a geresh that ends it is its own (ר', וכו') unless a geresh opens it too */
function srWordParts(p: string): [string, string, string] {
  const m = /^([^א-ת\u0591-\u05C7A-Za-z0-9]*)([\s\S]*?)([^א-ת\u0591-\u05C7A-Za-z0-9]*)$/.exec(p);
  const a = m ? m[1] || '' : ''; let w = m ? m[2] || '' : p, b = m ? m[3] || '' : '';
  const g = b.charAt(0);
  if (w && (g === "'" || g === '׳') && !/['׳]/.test(a)) { w += g; b = b.slice(1); }
  return [a, w, b];
}
/** the found words marked in a line of the preview: the word itself, never the marks around it */
function srMarkIn(html: string, words: string[]): string {
  const el = document.createElement('div'); el.innerHTML = html;
  const ws = new Set(words.map(w => normW(w)).filter(Boolean)); if (!ws.size) return el.innerHTML;
  const is = (p: string): boolean => ws.has(normW(p.replace(/[^\u0590-\u05FF"']/g, '')));
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const txt = n.textContent || ''; const parts = txt.split(/(\s+)/);
      if (!parts.some(is)) return;
      const frag = document.createDocumentFragment();
      for (const p of parts) {
        if (is(p)) {
          const [a, w, b] = srWordParts(p);
          const m = document.createElement('mark'); m.textContent = w;
          frag.append(a, m, b);
        }
        else frag.appendChild(document.createTextNode(p));
      }
      n.parentNode && n.parentNode.replaceChild(frag, n);
    } else Array.from(n.childNodes).forEach(walk);
  };
  walk(el);
  marksJoin(el);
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
  const hl = srHl(d); const words = hl && hl.words ? hl.words : [];
  const clean = (h: string) => h.replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+="[^"]*"/gi, '');
  const at = a.lines.findIndex(l => l.hit);
  return `${a.heads.length ? `<div class="pvhead">${a.heads.map(h => esc(h.replace(/<[^>]+>/g, ''))).join(' › ')}</div>` : ''}<div class="pvtext">${a.lines.map((l, i) => `<p class="${l.hit ? 'hit' : ''}">${l.hit ? srMarkIn(clean(l.html), words) : srCut(l.html, i < at, max)}</p>`).join('')}</div>`;
}
/** the panel: the lines around the result, in a card that opens over the results under it (it pushes nothing) */
async function srInline(d: HTMLElement): Promise<void> {
  const key = (d.dataset.p || '') + '#' + (d.dataset.l || '');
  const was = $('#srPeek'); const same = !!was && was.dataset.key === key;
  srPeekClose(); if (same) return;
  const host = d.closest<HTMLElement>('#sResBox'); if (!host) return;
  d.classList.add('open');
  const box = document.createElement('div'); box.id = 'srPeek'; box.className = 'srctx'; box.dataset.key = key;
  box.innerHTML = '<span class="setmuted">טוען…</span>'; host.appendChild(box);
  const place = () => {
    const hr = host.getBoundingClientRect(), r = d.getBoundingClientRect();
    const below = hr.bottom - r.bottom, h = box.offsetHeight;
    box.style.top = `${Math.max(0, below >= h + 6 || r.top - hr.top < h + 6 ? r.bottom - hr.top + 2 : r.top - hr.top - h - 2)}px`;
  };
  place();
  const a = await srAround(d, 2);
  if (!box.isConnected) return;
  box.innerHTML = a && a.lines.length ? srAroundHtml(a, d, 160) + srPvBtns() : '<span class="setmuted">אין תצוגה מקדימה לספר הזה</span>';
  srPvBtnsWire(box, d);
  place();
}
function srPeekClose(): void {
  const p = $('#srPeek'); if (p) p.remove();
  $$('#sResBox .sr.open').forEach(x => x.classList.remove('open'));
}
document.addEventListener('mousedown', ev => {
  const p = $('#srPeek'); if (!p) return;
  const t = ev.target instanceof Element ? ev.target : null;
  if (t && (p.contains(t) || t.closest('.srpv'))) return;
  srPeekClose();
}, true);
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && $('#srPeek')) { ev.stopPropagation(); srPeekClose(); } }, true);
document.addEventListener('scroll', ev => { if (ev.target instanceof Element && ev.target.id === 'sMain') srPeekClose(); }, true);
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
  setAt(secs, 'search/res').unshift(
    Object.assign(sel('srchWhere', 'מקום התוצאות', 'בחלונית הצד, הספרים נשארים בלשוניות והתוצאות לידם. אפשר להעביר גם בכפתור שמעל התוצאות.', [['side', 'בחלונית הצד'], ['tab', 'בלשונית משלהן']]), { get: () => S.srchWhere === 'tab' ? 'tab' : 'side', after: () => { SR.where = ''; } }),
    Object.assign(sel('srchSort', 'סדר התוצאות', 'אפשר לשנות גם ברשימה שמעל התוצאות.', SR_SORTS), { get: () => S.srchSort || 'rel', after: () => { void srRedraw(); } }),
    Object.assign(sw('srchLive', 'חיפוש תוך כדי הקלדה', 'התוצאות מתעדכנות רגע אחרי כל אות שמוקלדת, בלי Enter. כשהאפשרות כבויה מחפשים ב־Enter או בכפתור החיפוש.'), { get: () => S.srchLive !== false }),
    Object.assign(sel('srchPer', 'תוצאות לכל ספר', 'כמה תוצאות מוצגות מכל ספר לפני "עוד". כשנמצאו רק מעט תוצאות, כולן מוצגות.', [['3', '3'], ['5', '5'], ['10', '10'], ['50', 'כולן (עד 50)']]), { get: () => String(S.srchPer == null ? 3 : S.srchPer || 50), set: (v: string) => { S.srchPer = +v >= 50 ? 0 : +v; }, after: () => { void srRedraw(); } }),
  );
});
