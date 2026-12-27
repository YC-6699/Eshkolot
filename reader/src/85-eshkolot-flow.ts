// A book as one run (the owner's request for the Bavli of אשכולות, Dec 23 2026, and for every book, Dec 27 2026): in the
// view of many texts the whole tractate or book is scrolled, unit after unit, with no button to press. (The text
// alone: 86-plain-run.ts.) In every other book a unit begins with its heading, as it does when opened. The text holds the amud opened and the amudim
// around it, more of them put in as the scroll comes near an end (`eshFlowScroll`); where an amud begins a small
// mark stands in the text (`span.es-daf`, as in the tool ירוץ קורא), and when the place at hand goes into another
// amud the view is of that amud — the path, the tab, the commentaries — while the text stays as it is
// (`mgUnitSoft`, 82-mg-view.js).

/** what the run needs of a parsed book */
interface FlowBook { units: { start: number; end: number; title?: string }[] }

/** The amudim drawn: units `from`..`to` of the book (-1: the text is not drawn as a run). */
const ESH_FLOW: { from: number; to: number; pin: number; seen: WeakSet<Element> } = { from: -1, to: -1, pin: -1, seen: new WeakSet() };

/** Whether the text shown is drawn as a run. */
function eshFlowOn(): boolean {
  return ESH_FLOW.from >= 0 && !!document.querySelector('#baseText > .mgu');
}

/** One amud of the run: its lines, with the amud's mark inside its first line (after the sign that the line goes
    on with the paragraph before), so a paragraph's break comes before the mark. The mark holds no text of its own
    (`data-d`, drawn by the style): the words of a line are counted for the commentaries' anchors. */
function eshFlowUnit(f: Reader.Book, b: FlowBook, n: number): HTMLElement {
  const u = b.units[n];
  const box = document.createElement('div');
  box.className = 'mgu';
  box.dataset.u = String(n);
  if (!u) return box;
  box.innerHTML = renderBaseUnit(b, u);
  if (!eshShasBook(f)) {
    const h = document.createElement('div');
    h.className = 'unit-h';
    h.textContent = `${f.title} ${u.title || ''}`;
    box.prepend(h);
    return box;
  }
  const mark = document.createElement('span');
  mark.className = 'es-daf';
  mark.contentEditable = 'false';
  mark.dataset.d = (u.title || '').replace(/^דף\s+/, '').trim();
  const v = box.querySelector('.v[data-i]');
  if (v) {
    // the mark and the space after it are one piece that never breaks from the word after it; the space is as the
    // one before it (the space between the lines), so the mark stands evenly between two words of a justified line.
    // A space is no word, so the words of the line are counted as before.
    const wrap = document.createElement('span');
    wrap.className = 'es-dafw';
    wrap.append(mark, ' ');
    const first = v.firstElementChild;
    if (first && first.classList.contains('es-kj') && first === v.firstChild) first.after(wrap); else v.prepend(wrap);
  }
  return box;
}

/** Draws the text as a run that begins with unit `n` (from `mgDrawText`); false when this text is not drawn so. */
function eshFlowDraw(t: HTMLElement, f: Reader.Book, b: FlowBook, n: number): boolean {
  if (!b.units[n]) { ESH_FLOW.from = ESH_FLOW.to = -1; return false; }
  t.classList.remove('grid');
  t.replaceChildren(eshFlowUnit(f, b, n));
  ESH_FLOW.from = ESH_FLOW.to = n;
  return true;
}

/** Puts in the amud after the last one drawn (d > 0) or before the first (d < 0), the text staying where it is on
    the screen; false at the book's end. */
function eshFlowMore(b: FlowBook, d: number): boolean {
  const t = document.getElementById('baseText');
  if (!t || !eshFlowOn()) return false;
  const n = d > 0 ? ESH_FLOW.to + 1 : ESH_FLOW.from - 1;
  if (!b.units[n]) return false;
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  if (!f) return false;
  const box = eshFlowUnit(f, b, n);
  if (d > 0) { t.append(box); ESH_FLOW.to = n; }
  else {
    const h = t.scrollHeight, top = t.scrollTop;
    t.prepend(box);
    ESH_FLOW.from = n;
    eshPgWrap();
    t.scrollTop = top + (t.scrollHeight - h);
    MG.heldTop += t.scrollTop - top;
    fbAdded([box], true);
    return true;
  }
  eshPgWrap();
  fbAdded([box], false);
  return true;
}

/** While the text is scrolled (`mgOnScroll`): more amudim before the scroll reaches an end. True when one was put
    in before the first (the text was moved to stay in place). */
function eshFlowScroll(b: FlowBook): boolean {
  const t = document.getElementById('baseText');
  if (!t || !eshFlowOn()) return false;
  let n = 0;
  while (n++ < 12 && t.scrollHeight - t.scrollTop - t.clientHeight < 900 && eshFlowMore(b, 1)) { /* until the screen below is full */ }
  if (t.scrollTop < 300 && eshFlowMore(b, -1)) return true;
  return false;
}

/** The unit a line is in when it is another than `cur` of a text drawn as a run; else -1. */
function eshFlowUnitOf(b: FlowBook, i: number, cur: number): number {
  if (!eshFlowOn()) return -1;
  const u = b.units[cur];
  if (u && i >= u.start && i < u.end) return -1;
  const n = b.units.findIndex(x => i >= x.start && i < x.end);
  return n === cur ? -1 : n;
}

/** Brings the beginning of an amud of the run to the top of the text (the amud opened) and keeps it there while the
    view is still being laid out — the commentaries' windows come and the text's width changes — until the user
    moves the text himself; false when it is not drawn. */
function eshFlowTop(n: number): boolean {
  const t = document.getElementById('baseText');
  const m = t && eshFlowOn() ? t.querySelector(`.mgu[data-u="${n}"] :is(.es-daf, .unit-h)`) : null;
  if (!t || !m) return false;
  // the row the mark stands in, whole (a heading is a row of its own)
  const r = m.getBoundingClientRect();
  const row = m.classList.contains('unit-h') ? r.height : parseFloat(getComputedStyle(t).lineHeight) || 30;
  t.scrollTop += r.top - (row - r.height) / 2 - t.getBoundingClientRect().top - 6;
  ESH_FLOW.pin = n;
  if (!ESH_FLOW.seen.has(t)) {
    ESH_FLOW.seen.add(t);
    const free = (): void => { ESH_FLOW.pin = -1; };
    for (const ev of ['wheel', 'pointerdown', 'keydown', 'touchstart']) t.addEventListener(ev, free, { passive: true });
    new ResizeObserver(() => { eshFlowRepin(); }).observe(t);
  }
  return true;
}

/** The same, and again while the page settles (the book's own font and size, the marks of the readings come a moment later). */
function eshFlowOpen(n: number): boolean {
  if (!eshFlowTop(n)) return false;
  for (const ms of [60, 250, 700, 1500]) window.setTimeout(eshFlowRepin, ms);
  return true;
}

/** The amud opened is brought to the top again after the view was laid out anew; true when it was. */
function eshFlowRepin(): boolean {
  return ESH_FLOW.pin >= 0 && eshFlowTop(ESH_FLOW.pin);
}
