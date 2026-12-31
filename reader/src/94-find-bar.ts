/* Ctrl+F in every tab (the search plan, stage 3; the owner's design, Dec 2026): a small bar that drops down over the
   page, as in Chrome or PDF-XChange — a box, "3 מתוך 17", arrows to the next and the previous, and nothing else on the
   screen. Every place found on the page is marked, the current one more strongly. In a book the search goes on past
   the chapter shown (the engine's `text_grep` over this book gives the lines, and the arrows open the chapter of the
   next one); where the book has chapters a choice keeps it to this chapter. A button takes the words to the search in
   the books (the side panel). The button "מילה שלמה" (`S.findWhole`, kept) finds the word only as it was written, not
   inside another word; the PDF's find box has the same button. A PDF has its own find box (`36-pdf-viewer.js`), which says at once when the book is a
   scan with no text. Its keys are actions of `KEYS` (80-shortcuts.js): find, the next (F3) and the previous. */
type FbParsed = { E: { raw: number }[]; units: { start: number; end: number }[] };
const FIND = {
  q: '',
  marks: [] as HTMLElement[],
  cur: -1,
  /** 'book': past the chapter shown too; 'unit': this chapter only */
  scope: 'book',
  /** the lines of the book that have the words (the engine), for `hitsOf` */
  hits: [] as number[],
  hitsOf: '',
  /** after a chapter was opened by the arrows: which of its marks becomes the current one */
  dir: 0,
  gen: 0,
  timer: 0,
  /** the tab whose bar is open now */
  owner: null as Reader.Tab | null,
};
/* Each tab has its own Ctrl+F (the owner's rule, Dec 25 2026): whether it is open, its words and where its arrows
   go are the tab's (`Tab.find`), so one book is searched for one thing and another for another. Going to another
   tab takes the bar away, or brings that tab's own; coming back brings this one's. Not kept between runs. */
for (const t of S.tabs || []) if (t) delete t.find;
function fbTabNow(): Reader.Tab | null { return (S.tabs || [])[S.tabIdx || 0] || null; }
/** the tab shown notes its find: open with these words, or closed */
function fbKeep(open: boolean, q: string): void {
  const t = fbTabNow(); if (!t) return;
  if (open) t.find = { q, scope: FIND.scope }; else delete t.find;
  if (fbBar()) FIND.owner = t; else if (!open) FIND.owner = null;
}
/** the words Ctrl+F has in the tab shown, when it is open there (the PDF's find box asks) */
function fbTabFind(): string | null { const t = fbTabNow(); return t && t.find ? t.find.q : null; }
/** a tab's object is made anew when its place changes (`syncTab`): the bar stays that tab's */
function fbTabMoved(old: Reader.Tab | undefined, t: Reader.Tab): void { if (old && FIND.owner === old) FIND.owner = t; fbTabShown(); }
function fbBar(): HTMLElement | null { return $('#fbBar'); }
/** the book shown in the tab, when it is shown as text */
function fbBook(): Reader.Book | null {
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  return f && f.supported && ST.mode !== 'pdf' ? f : null;
}
function fbParsed(): FbParsed | null {
  const f = fbBook(); if (!f) return null;
  const b: FbParsed | undefined = CACHE.get(f.id);
  return b || null;
}
/** the part of the page searched: the book's text (with the texts beside it), or the tab's own page */
function fbRoot(): HTMLElement | null {
  if (ST.bookId != null) return $('#content');
  return $('#view');
}
function fbHasUnits(): boolean { const b = fbParsed(); return !!b && b.units.length > 1; }

/** Ctrl+F: the bar, with the words of the selection, or of the search that opened this book */
function findOpen(text?: string, again?: boolean): void {
  if (ST.mode === 'pdf' && pdfFindFocus()) return;
  let bar = fbBar();
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'fbBar'; bar.className = 'fbbar'; bar.setAttribute('role', 'search'); bar.dir = 'rtl';
    document.body.appendChild(bar);
  }
  bar.innerHTML = `<input id="fbQ" placeholder="חיפוש בדף" autocomplete="off" spellcheck="false" aria-label="חיפוש בדף">
    <span class="fbn" id="fbN"></span>
    <button class="fbb fbup" id="fbUp" title="הקודם (Shift+Enter)" aria-label="הקודם">${ICON('chev')}</button>
    <button class="fbb" id="fbDn" title="הבא (Enter)" aria-label="הבא">${ICON('chev')}</button>
    <button id="fbWh" class="fbsc fbwh" aria-pressed="${fbWhole()}" title="רק המילה כפי שנכתבה, ולא כחלק ממילה אחרת (ארץ בלי והארץ)">מילה שלמה</button>
    ${fbHasUnits() ? `<button id="fbSc" class="fbsc" title="לחיצה מחליפה: בכל הספר / בפרק הזה">${fbScName()}</button>` : ''}
    <button class="fbb" id="fbAll" title="חיפוש המילים בכל הספרים (בחלונית החיפוש)" aria-label="חיפוש בכל הספרים">${ICON('library')}</button>
    <button class="fbb" id="fbX" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button>`;
  fbPlace();
  const inp = need($<HTMLInputElement>('#fbQ', bar), '#fbQ');
  const sel = (window.getSelection() || '').toString().trim();
  const f = fbBook();
  const want = again ? text || '' : text || (sel && sel.length < 80 && !/\n/.test(sel) ? sel : '') || FIND.q || (f && ST.hl && ST.hl.path === f.path ? ST.hl.text : '');
  inp.value = want;
  inp.addEventListener('input', () => { clearTimeout(FIND.timer); FIND.timer = window.setTimeout(() => fbRun(0), 160); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === 'F3') { e.preventDefault(); e.stopPropagation(); if (inp.value.trim() !== FIND.q) fbRun(0); else fbStep(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); findClose(); }
  });
  need($<HTMLButtonElement>('#fbUp', bar), '#fbUp').onclick = () => fbStep(-1);
  need($<HTMLButtonElement>('#fbDn', bar), '#fbDn').onclick = () => fbStep(1);
  need($<HTMLButtonElement>('#fbX', bar), '#fbX').onclick = () => findClose();
  need($<HTMLButtonElement>('#fbAll', bar), '#fbAll').onclick = () => fbToSearch();
  const wh = need($<HTMLButtonElement>('#fbWh', bar), '#fbWh');
  wh.onclick = () => { S.findWhole = !fbWhole(); save(); wh.setAttribute('aria-pressed', String(fbWhole())); FIND.hitsOf = ''; fbRun(0); inp.focus({ preventScroll: true }); };
  const sc = $<HTMLButtonElement>('#fbSc', bar);
  if (sc) sc.onclick = () => { FIND.scope = FIND.scope === 'unit' ? 'book' : 'unit'; sc.textContent = fbScName(); fbRun(0); inp.focus({ preventScroll: true }); };
  fbKeep(true, want);
  if (!again) { inp.focus(); inp.select(); }
  if (want) fbRun(0); else fbCount();
}
/** the name of where the arrows go: the whole book, or only this chapter (one button that turns over) */
/** only the word as it was written, never a part of another word (the bar's button; kept, and the PDF's find box follows it) */
function fbWhole(): boolean { return S.findWhole === true; }
function fbScName(): string { return FIND.scope === 'unit' ? 'בפרק הזה' : 'בכל הספר'; }
function findClose(): void {
  fbClear(); FIND.q = ''; FIND.hits = []; FIND.hitsOf = '';
  const bar = fbBar(); if (bar) bar.remove();
  fbKeep(false, '');
}
/** the bar stands at the top of the page, in its middle (over the gap between the text and the texts beside it,
    never over a title or a commentary's own buttons at the sides) */
function fbPlace(): void {
  const bar = fbBar(), main = $('#main'); if (!bar || !main) return;
  const r = main.getBoundingClientRect();
  bar.style.top = Math.round(r.top + 6) + 'px';
  bar.style.left = Math.round(Math.max(r.left + 8, r.left + (r.width - bar.offsetWidth) / 2)) + 'px';
}
window.addEventListener('resize', () => fbPlace());

/** every place on the page marked anew; `dir` chooses the current one (0: the first on the screen) */
function fbRun(dir: number): void {
  fbClear();
  const inp = $<HTMLInputElement>('#fbQ'); if (!inp) return;
  const q = inp.value.trim(); FIND.q = q; fbKeep(true, q);
  if (!q) { fbCount(); return; }
  const re = makeSearchRe(q, { ignoreMarks: true, whole: fbWhole() });
  if (!re) { fbSay('ביטוי לא תקין'); return; }
  const root = fbRoot(); if (root) FIND.marks = fbMark(root, re);
  FIND.cur = FIND.marks.length ? fbFirst(dir) : -1;
  fbShow();
  const f = fbBook();
  if (f && FIND.hitsOf !== f.path + '\n' + q) fbBookHits(f, q);
}
/** which mark is the current one: the first on the screen, or (after the arrows opened this chapter) the first or
    the last of the line the engine found */
function fbFirst(dir: number): number {
  if (dir) {
    const hit = $('#content .hit');
    const inHit = FIND.marks.map((m, i) => hit && hit.contains(m) ? i : -1).filter(i => i >= 0);
    if (inHit.length) return dir > 0 ? need(inHit[0], 'mark') : need(inHit[inHit.length - 1], 'mark');
    return dir > 0 ? 0 : FIND.marks.length - 1;
  }
  const main = $('#main'); const top = main ? main.getBoundingClientRect().top : 0;
  const i = FIND.marks.findIndex(m => m.getBoundingClientRect().bottom > top + 4);
  return i >= 0 ? i : 0;
}
/** more of the book was put into the page (a book is one run): its places are marked too, the current one stays */
function fbAdded(els: Element[], before: boolean): void {
  if (!fbBar() || !FIND.q || !FIND.marks.length && !FIND.hits.length) return;
  const re = makeSearchRe(FIND.q, { ignoreMarks: true, whole: fbWhole() }); if (!re) return;
  const add = els.flatMap(x => x instanceof HTMLElement ? fbMark(x, re) : []); if (!add.length) return;
  if (before) { FIND.marks = add.concat(FIND.marks); if (FIND.cur >= 0) FIND.cur += add.length; }
  else FIND.marks = FIND.marks.concat(add);
  fbCount();
}
/** the lines of the book that are on the page: the unit read, and in a run the units drawn around it */
function fbSpan(b: FbParsed): [number, number] | null {
  const ls = $$('#baseText .v[data-i], #content > .plain > p[data-i]');
  const a = ls[0], z = ls[ls.length - 1], u = b.units[ST.unit];
  const i = a ? Number(a.dataset.i) : u ? u.start : -1, j = z ? Number(z.dataset.i) : u ? u.end - 1 : -1;
  const x = b.E[i], y = b.E[j];
  return x && y ? [x.raw, y.raw] : null;
}
function fbMark(root: HTMLElement, re: RegExp): HTMLElement[] {
  // "in this chapter": the chapters the run has drawn around it are left out
  const b = FIND.scope === 'unit' ? fbParsed() : null, u = b ? b.units[ST.unit] : null;
  const nodes: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => {
      const p = n.parentElement;
      if (!p || p.closest('script, style, textarea, input, #fbBar, .fbm')) return NodeFilter.FILTER_REJECT;
      const l = u ? p.closest('#baseText .v[data-i], .plain > p[data-i]') : null;
      if (u && l instanceof HTMLElement && !(Number(l.dataset.i) >= u.start && Number(l.dataset.i) < u.end)) return NodeFilter.FILTER_REJECT;
      return (n.nodeValue || '').trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n instanceof Text) nodes.push(n);
  const out: HTMLElement[] = [];
  for (const n of nodes) {
    if (out.length >= 5000) break;
    const s = n.nodeValue || ''; re.lastIndex = 0;
    const found: [number, number][] = [];
    for (let m = re.exec(s); m; m = re.exec(s)) { if (!m[0]) { re.lastIndex++; continue; } found.push([m.index, m.index + m[0].length]); }
    if (!found.length) continue;
    const frag = document.createDocumentFragment(); let at = 0;
    for (const [a, b] of found) {
      if (a > at) frag.appendChild(document.createTextNode(s.slice(at, a)));
      const mk = document.createElement('mark'); mk.className = 'fbm'; mk.textContent = s.slice(a, b);
      frag.appendChild(mk); out.push(mk); at = b;
    }
    if (at < s.length) frag.appendChild(document.createTextNode(s.slice(at)));
    n.replaceWith(frag);
  }
  return out;
}
function fbClear(): void {
  const parents = new Set<Node>();
  for (const m of FIND.marks) { const p = m.parentNode; if (!p) continue; parents.add(p); m.replaceWith(document.createTextNode(m.textContent || '')); }
  parents.forEach(p => p.normalize());
  FIND.marks = []; FIND.cur = -1;
}
function fbShow(): void {
  FIND.marks.forEach((m, i) => m.classList.toggle('cur', i === FIND.cur));
  const m = FIND.marks[FIND.cur];
  // the user moved to it: the path follows it, as it follows the scroll (86-plain-run.ts)
  if (m) { PLAIN.moved = true; m.scrollIntoView({ block: 'center' }); }
  fbCount();
}
function fbSay(t: string): void { const n = $('#fbN'); if (n) n.textContent = t; }
/** "3 מתוך 17", and in a book how many lines of the whole book have the words */
function fbCount(): void {
  const n = $('#fbN'); if (!n) return;
  const bar = fbBar(); if (bar) bar.classList.toggle('none', !!FIND.q && !FIND.marks.length && !FIND.hits.length);
  if (!FIND.q) { n.textContent = ''; return; }
  const f = fbBook();
  const book = f && FIND.scope === 'book' && FIND.hitsOf === f.path + '\n' + FIND.q && fbHasUnits() ? FIND.hits.length : -1;
  if (!FIND.marks.length && book <= 0) { n.textContent = 'לא נמצא'; return; }
  const here = FIND.marks.length ? `${(FIND.cur + 1).toLocaleString()} מתוך ${FIND.marks.length.toLocaleString()}` : 'אין בפרק';
  n.innerHTML = esc(here) + (book >= 0 ? ` <small title="השורות בספר כולו שיש בהן את המילים">· ${book.toLocaleString()} בספר</small>` : '');
}
/** the lines of the whole book that have the words (the engine reads the book, the window only gets the numbers) */
async function fbBookHits(f: Reader.Book, q: string): Promise<void> {
  const src = bookSrc(f); if (!src) return;
  const gen = ++FIND.gen;
  try {
    const r = await DESK.call('text_grep', { books: [src], q, ignoreMarks: true, whole: fbWhole(), max: 20000, ms: 3000 });
    if (gen !== FIND.gen) return;
    const hits: unknown[] = Array.isArray(r && r.hits) ? r.hits : [];
    FIND.hits = hits.map(h => Array.isArray(h) ? Number(h[1]) : NaN).filter(n => Number.isFinite(n)).sort((a, b) => a - b);
    FIND.hitsOf = f.path + '\n' + q;
  } catch(e) { FIND.hits = []; FIND.hitsOf = ''; }
  fbCount();
}
/** the next (1) or the previous (-1) place: in the chapter, then (in the whole book) the chapter of the next line found */
function fbStep(d: number): void {
  if (!FIND.q) return;
  const n = FIND.marks.length;
  const next = FIND.cur + d;
  if (n && next >= 0 && next < n) { FIND.cur = next; fbShow(); return; }
  const f = fbBook(), b = fbParsed(), span = b ? fbSpan(b) : null;
  if (f && b && span && FIND.scope === 'book' && FIND.hitsOf === f.path + '\n' + FIND.q && FIND.hits.length) {
    const [from, to] = span;
    let l = d > 0 ? FIND.hits.find(x => x > to) : [...FIND.hits].reverse().find(x => x < from);
    // past the end of the book: round to its beginning (or end), as long as that is another chapter
    if (l == null) { const w = d > 0 ? FIND.hits[0] : FIND.hits[FIND.hits.length - 1]; if (w != null && (w < from || w > to)) l = w; }
    if (l != null) { FIND.dir = d; go({ p: f.path, l: String(l) }); return; }
  }
  if (n) { FIND.cur = (next + n) % n; fbShow(); }
}
/** another chapter, book or page came: its places are marked as soon as it is drawn */
function fbAgain(): void {
  if (fbTabShown()) return;
  const bar = fbBar(); if (!bar) return;
  fbPlace();
  fbRemark();
}
/** another tab is shown (asked by `syncTab` too: a tab at the very place of the one left changes no address): this bar
    goes with its tab, and that tab's own comes, when it has one. True when that was so. */
function fbTabShown(): boolean {
  const bar = fbBar(), cur = fbTabNow();
  if (!(bar ? FIND.owner !== cur : !!(cur && cur.find))) return false;
  if (bar) { fbClear(); bar.remove(); }
  FIND.q = ''; FIND.hits = []; FIND.hitsOf = ''; FIND.owner = null; FIND.dir = 0;
  if (!(cur && cur.find)) return true;
  const gen1 = ++FIND.gen; let n = 0;
  const wait = () => {
    const now = fbTabNow(), f = now && now.find;
    if (gen1 !== FIND.gen || !f || fbBar()) return;
    const root = fbRoot();
    if (!(root && !$('.loading', root)) && ++n < 40) { window.setTimeout(wait, 100); return; }
    if (ST.mode === 'pdf' && $('#pdfv')) return;   // a PDF's own find box brings its words back (36-pdf-viewer.js)
    FIND.scope = f.scope === 'unit' ? 'unit' : 'book';
    findOpen(f.q, true);
    // the tab's page may be drawn only now: its places are marked on what is shown in the end
    window.setTimeout(() => { const m = FIND.marks[0]; if (gen1 === FIND.gen && fbBar() && FIND.q && (!m || !m.isConnected)) { FIND.marks = []; fbRun(0); } }, 400);
  };
  window.setTimeout(wait, 60);
  return true;
}
function fbRemark(): void {
  const old = FIND.marks[0] || null; const dir = FIND.dir; FIND.dir = 0;
  const gen = ++FIND.gen; let tries = 0;
  const tick = () => {
    if (gen !== FIND.gen || !fbBar()) return;
    const root = fbRoot();
    const ready = root && !$('.loading', root) && (!old || !old.isConnected);
    if (ready || ++tries > 40) { FIND.marks = []; fbRun(dir); return; }
    window.setTimeout(tick, 100);
  };
  window.setTimeout(tick, 60);
}
window.addEventListener('hashchange', () => fbAgain());
/** the words go to the search in the books, in the side panel */
function fbToSearch(): void {
  if (FIND.q) srchWords(FIND.q);
}
/** words put into the basic search and searched, as if they were typed there and Enter pressed */
function srchWords(q: string): void {
  if (SRCH.q && SRCH.q.mode !== 'basic') SRCH.q.mode = 'basic';
  S.side = 'search'; save(); frameApply(); srchPaneShow(); renderSearchPage();
  window.setTimeout(() => {
    const i = $<HTMLInputElement>('#sBasic'); if (!i) return;
    i.value = q; i.dispatchEvent(new Event('input'));
    const go1 = $<HTMLButtonElement>('#sGo'); if (go1) go1.click();
  }, 60);
}
KEYS.add({ id: 'findnext', g: 'book', name: 'המקום הבא שנמצא', d: 'בסרגל החיפוש בדף (Ctrl+F)', keys: ['F3'], run: () => fbStep(1), when: () => !!fbBar(), rep: true });
KEYS.add({ id: 'findprev', g: 'book', name: 'המקום הקודם שנמצא', d: 'בסרגל החיפוש בדף (Ctrl+F)', keys: ['Shift+F3'], run: () => fbStep(-1), when: () => !!fbBar(), rep: true });
