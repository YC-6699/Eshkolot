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
const ESH_FLOW: { from: number; to: number; pin: number; seen: WeakSet<Element>; wait: number } = { from: -1, to: -1, pin: -1, seen: new WeakSet(), wait: -1 };

/** One commentary between the passages (82-mg-view.js, `mgInline`): a unit is put in with its commentary, so it is
    read from the engine before, further ahead of the scroll. */
const eshFlowOne = (): boolean => MG.inline && MG.kids.length > 0;

/** Between the passages a unit off the screen is not laid out (`content-visibility`, frame.css): with the commentary's
    windows in the text a whole tractate would otherwise be laid out and painted at every step. It keeps the height it
    has now, so nothing moves. */
function eshFlowRest(box: HTMLElement): void {
  if (!MG.inline) return;
  box.style.containIntrinsicBlockSize = `auto ${Math.ceil(box.getBoundingClientRect().height)}px`;
  box.classList.add('cv');
}

/** Whether the text shown is drawn as a run. */
function eshFlowOn(): boolean {
  return ESH_FLOW.from >= 0 && !!document.querySelector('#baseText > .mgu');
}

/** One amud of the run: its lines, with the amud's mark inside its first line (after the sign that the line goes
    on with the paragraph before), so a paragraph's break comes before the mark. The mark holds no text of its own
    (`data-d`, drawn by the style): the words of a line are counted for the commentaries' anchors. */
function eshFlowUnit(f: Reader.Book, b: FlowBook, n: number, maps: typeof MG.maps): HTMLElement {
  const u = b.units[n];
  const box = document.createElement('div');
  box.className = 'mgu';
  box.dataset.u = String(n);
  if (!u) return box;
  box.innerHTML = MG.inline ? mgInline(u, maps) : renderBaseUnit(b, u);
  for (const x of Array.from(box.querySelectorAll<HTMLElement>('.mgin [data-src]'))) x.onclick = () => { void mgInlineSrc(Number(x.dataset.src)); };
  if (!eshShasBook(f)) {
    const h = document.createElement('div');
    h.className = 'unit-h';
    h.textContent = `${f.title} ${MG.b ? unitHead(MG.b, n) : u.title || ''}`;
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
  if (!MG.inline) eshPgCut(box);
  return box;
}

/** Draws the text as a run that begins with unit `n` (from `mgDrawText`); false when this text is not drawn so. */
function eshFlowDraw(t: HTMLElement, f: Reader.Book, b: FlowBook, n: number): boolean {
  if (!b.units[n]) { ESH_FLOW.from = ESH_FLOW.to = -1; return false; }
  t.classList.remove('grid');
  const box = eshFlowUnit(f, b, n, MG.maps);
  t.replaceChildren(box);
  eshFlowRest(box);
  ESH_FLOW.from = ESH_FLOW.to = n;
  return true;
}

/** Puts in the amud after the last one drawn (d > 0) or before the first (d < 0), the text staying where it is on
    the screen; false at the book's end, and when its commentary must be read first (it is put in when it comes). */
function eshFlowMore(b: FlowBook, d: number): boolean {
  if (!eshFlowOn()) return false;
  const n = d > 0 ? ESH_FLOW.to + 1 : ESH_FLOW.from - 1;
  if (!b.units[n]) return false;
  if (eshFlowOne()) { void eshFlowRead(b, n, d); return false; }
  return eshFlowPut(b, n, d, MG.maps);
}

/** Reads what the one commentary says on a unit and puts the unit in; one at a time. */
async function eshFlowRead(b: FlowBook, n: number, d: number): Promise<void> {
  const token = MG.token, u = b.units[n];
  if (!u || ESH_FLOW.wait === token || !MG.maps.size) return;   // (the unit opened is still being read)
  ESH_FLOW.wait = token;
  let maps: typeof MG.maps;
  try { maps = await mgMapsOf(b, u); } finally { if (ESH_FLOW.wait === token) ESH_FLOW.wait = -1; }
  // another place was opened, or the text was drawn anew, while it was read
  if (token !== MG.token || !eshFlowOne() || !eshFlowOn() || n !== (d > 0 ? ESH_FLOW.to + 1 : ESH_FLOW.from - 1)) return;
  if (!eshFlowPut(b, n, d, maps)) return;
  eshFlowRepin();
  eshFlowScroll(b);
}

/** Puts a unit into the page, after the last one or before the first. */
function eshFlowPut(b: FlowBook, n: number, d: number, maps: typeof MG.maps): boolean {
  const t = document.getElementById('baseText');
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  if (!t || !f) return false;
  const box = eshFlowUnit(f, b, n, maps);
  if (d > 0) { t.append(box); eshFlowRest(box); ESH_FLOW.to = n; }
  else {
    const h = t.scrollHeight, top = t.scrollTop;
    t.prepend(box);
    eshFlowRest(box);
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

/** While the text is scrolled (`mgOnScroll`): more amudim before the scroll reaches an end. */
function eshFlowScroll(b: FlowBook): void {
  const t = document.getElementById('baseText');
  if (!t || !eshFlowOn()) return;
  let n = 0;
  while (n++ < 12 && t.scrollHeight - t.scrollTop - t.clientHeight < (eshFlowOne() ? 3000 : 900) && eshFlowMore(b, 1)) { /* until the screen below is full */ }
  if (t.scrollTop < (eshFlowOne() ? 1200 : 300)) eshFlowMore(b, -1);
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
