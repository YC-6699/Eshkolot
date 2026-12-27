// A book shown as text alone is one run too (the owner's rule, Dec 27 2026: the whole book is scrolled in every book,
// as the Bavli of אשכולות is): the unit opened is drawn by `renderPlain` (01-core.js), and the units after and before
// it are put in as the scroll comes near an end. Each piece of the text carries its unit (`data-u`). What is at the
// top of the page is the place at hand: the path, the tab and the address follow it (51-path-place.ts).

const PLAIN: { b: PathBook | null; from: number; to: number; moved: boolean; tick: boolean } = { b: null, from: -1, to: -1, moved: false, tick: false };

function plainBox(): HTMLElement | null { return $('#content > .plain'); }

/** The pieces of a unit, ready to be put into the text. */
function plainPieces(f: Reader.Book, b: PathBook, n: number): Element[] {
  const box = document.createElement('div');
  box.innerHTML = `<div class="plain">${plainUnitHtml(f, b, n)}</div>`;
  if (S.fnMode === 'bottom') footnotesToBottom(box);
  const out = Array.from(box.firstElementChild ? box.firstElementChild.children : []);
  for (const x of out) if (x instanceof HTMLElement) x.dataset.u = String(n);
  return out;
}

/** Puts in the unit after the last one drawn (d > 0) or before the first (d < 0), the text staying where it is on the
    screen; false at the book's end. */
function plainMore(d: number): boolean {
  const t = plainBox(), m = $('#main'), b = PLAIN.b;
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  if (!t || !m || !b || !f || ST.mode !== 'plain') return false;
  const n = d > 0 ? PLAIN.to + 1 : PLAIN.from - 1;
  if (!b.units[n]) return false;
  const els = plainPieces(f, b, n);
  if (d > 0) { t.append(...els); PLAIN.to = n; }
  else {
    // laid out at once: their true heights are needed to keep the text in its place
    for (const x of els) x.classList.add('laid');
    const keep = t.querySelector(`:scope > p[data-u="${PLAIN.from}"]`) || t.firstElementChild;
    const y = keep ? keep.getBoundingClientRect().top : 0;
    t.prepend(...els);
    PLAIN.from = n;
    if (keep) m.scrollTop += keep.getBoundingClientRect().top - y;
  }
  if (S.fnMode === 'pane') { $$('#content > .fnpane').forEach(x => { x.remove(); }); delete t.dataset.fn5; fnPanes($('#content')); }
  fbAdded(els, d < 0);
  return true;
}

/** More of the book before the scroll reaches an end. */
function plainFill(): void {
  const m = $('#main');
  if (!m || !plainBox()) return;
  let n = 0;
  while (n++ < 40 && m.scrollHeight - m.scrollTop - m.clientHeight < 900 && plainMore(1)) { /* until the screen below is full */ }
  const t = plainBox();
  if (n > 1) layoutRest(t);
  n = 0;
  while (n++ < 40 && m.scrollTop < 300 && plainMore(-1)) { /* and the one above */ }
}

/** The view of a book's text was drawn (from `showBook`, after its notes): the run begins at the unit opened. */
function plainRunStart(b: PathBook): void {
  const t = plainBox();
  if (!t) return;
  Object.assign(PLAIN, { b, from: ST.unit, to: ST.unit, moved: false });
  for (const x of Array.from(t.children)) if (x instanceof HTMLElement) x.dataset.u = String(ST.unit);
  const at = ST.line != null ? rawToEntry(b, ST.line) : -1;
  if (ST.sel) {
    const u = b.units[ST.unit];
    for (let i = u ? u.start : 0; u && i < u.end; i++) {
      const e = b.E[i];
      if (e && !e.h && lineKey(b, e) === ST.sel) { plainLineTop(i); break; }
    }
  } else if (at >= 0) navPlaceAt(at);
  plainFill();
}

/** Brings a line of the text to the top of the page and makes it the place at hand; false when it is not drawn. */
function plainLineTop(i: number): boolean {
  const p = plainBox()?.querySelector(`:scope > p[data-i="${i}"]`), m = $('#main');
  if (!p || !m) return false;
  m.scrollTop += p.getBoundingClientRect().top - m.getBoundingClientRect().top - 8;
  plainAt(i);
  NAV.lock = performance.now();
  return true;
}

/** The place at hand is this line. */
function plainAt(i: number): void {
  const b = PLAIN.b, e = b ? b.E[i] : null;
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  if (!b || !e || !f) return;
  const n = unitIndexOfEntry(b, i), other = n !== ST.unit;
  if (!other && i === NAV.at) return;
  ST.unit = n;
  NAV.at = i;
  navHashAt(lineKey(b, e));
  if (other) navUnitSoft(f, b);
  navPlaceAt(i);
}

/** The first line of the text seen at the top of the page: the lines are in order, so halving finds it. */
function plainTopLine(): number {
  const t = plainBox(), m = $('#main');
  if (!t || !m) return -1;
  const top = m.getBoundingClientRect().top + 10;
  const ps = t.querySelectorAll<HTMLElement>(':scope > p[data-i]');
  let lo = 0, hi = ps.length;
  while (lo < hi) {
    const k = (lo + hi) >> 1, p = ps[k];
    if (p && p.getBoundingClientRect().bottom > top) hi = k; else lo = k + 1;
  }
  const p = ps[Math.min(lo, ps.length - 1)];
  return p ? Number(p.dataset.i) : -1;
}

{
  const m = need($('#main'), '#main');
  // the place opened stays the place at hand until the user himself moves the page: a short last chapter never
  // reaches the top, and a page being put back in its place is not a reading
  const moved = (): void => { PLAIN.moved = true; };
  for (const ev of ['wheel', 'pointerdown', 'touchstart']) m.addEventListener(ev, moved, { passive: true, capture: true });
  window.addEventListener('keydown', moved, true);
  m.addEventListener('scroll', () => {
    if (ST.mode !== 'plain' || PLAIN.tick || !plainBox()) return;
    PLAIN.tick = true;
    requestAnimationFrame(() => {
      PLAIN.tick = false;
      if (ST.mode !== 'plain' || !plainBox()) return;
      plainFill();
      if (!PLAIN.moved || (NAV.lock && performance.now() - NAV.lock < 400)) return;
      const i = plainTopLine();
      if (i >= 0) plainAt(i);
    });
  }, { passive: true });
}
