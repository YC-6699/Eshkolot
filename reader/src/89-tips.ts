/* ---------- the small window that says what a button is (the "tooltip") ----------
   The owner's wish, Dec 2026: Windows' own yellow-box tips look old. ONE window of the program's own
   (`#otip`: rounded, the program's font and the theme's colours) shows the `title` of whatever the
   mouse rests on, everywhere — also in the pages shown inside the program (the files search, ירוץ קורא).
   Nothing in the program changes for it: an element keeps its `title` (so `title="…"` is still how a tip
   is written, and readers of the screen still get it; on an element of an SVG drawing too, never a `<title>`
   inside it). The rule that keeps Windows' own tip away: **while the mouse is over an element, neither it nor
   anything around it has a `title`** — the title waits in `data-otip` from the moment the mouse comes until it
   LEAVES, also after a click, a key or the wheel took our tip down (once the title went back then, with the mouse
   still there, and Windows showed its own), and a title the program writes meanwhile goes to wait too (the
   observer). Code that reads the title of an element the mouse may be over asks `tipOf(e)`. No cost while
   nothing is pointed at: listeners, an observer of `title` alone, and one timer only while the mouse rests on
   something that has a tip. */
type OtipEl = HTMLElement | SVGElement;
/** the tip's window, the element it speaks of now, the titles waiting around it, the timer, the mouse's place and what is right under it */
const OTIP: { el: HTMLElement | null; on: OtipEl | null; up: OtipEl[]; t: number; x: number; y: number; doc: Document; at: Element | null } = { el: null, on: null, up: [], t: 0, x: 0, y: 0, doc: document, at: null };
/** the pages inside the program that are already watched */
const OTIP_DOCS = new WeakSet<Document>();
/** an element's tip, also while the mouse is over it and its title waits */
function tipOf(e: HTMLElement): string { return e.getAttribute('title') ?? e.dataset['otip'] ?? e.dataset['otipUp'] ?? ''; }
/** the element's title goes to wait in `data-otip`, so that Windows' own tip does not come up */
function otipTake(e: OtipEl){
  const title = e.getAttribute('title');
  if (title !== null) { e.dataset['otip'] = title; e.removeAttribute('title'); }
}
/** the titles around `e` wait too, or Windows shows one beside ours */
function otipTakeUp(e: OtipEl){
  for (let a = e.parentElement; a; a = a.parentElement) {
    const t = a.getAttribute('title'); if (t === null) continue;
    a.dataset['otipUp'] = t; a.removeAttribute('title'); if (!OTIP.up.includes(a)) OTIP.up.push(a);
  }
}

function otipBox(){
  const b = OTIP.el ?? document.createElement('div');
  if (!OTIP.el) { b.id = 'otip'; b.setAttribute('role', 'tooltip'); b.dir = 'auto'; OTIP.el = b; }
  // on the full screen (the PDF's pages) only what is inside the element shown is seen
  const full = document.fullscreenElement, home = full && !(full instanceof HTMLIFrameElement) && full !== document.documentElement ? full : document.body;
  if (b.parentElement !== home) home.appendChild(b);
  return b;
}
/** our tip goes down; the titles still wait, as the mouse is still there */
function otipDown(){
  clearTimeout(OTIP.t); OTIP.t = 0;
  if (OTIP.el) OTIP.el.classList.remove('on');
}
/** the mouse left: the titles go back, unless the program wrote new ones meanwhile */
function otipHide(){
  otipDown();
  const e = OTIP.on, up = OTIP.up; OTIP.on = null; OTIP.up = [];
  if (e && e.dataset['otip'] != null) { if (!e.hasAttribute('title')) e.setAttribute('title', e.dataset['otip']); delete e.dataset['otip']; }
  for (const a of up) { if (!a.hasAttribute('title')) a.setAttribute('title', a.dataset['otipUp'] || ''); delete a.dataset['otipUp']; }
}
function otipShow(){
  OTIP.t = 0;
  const e = OTIP.on; if (!e || !e.isConnected) return otipHide();
  const text = (e.dataset['otip'] || '').trim(); if (!text) return;
  const b = otipBox(); b.textContent = text;
  // the mouse's place in the main window, also when it is over a page inside it
  let x = OTIP.x, y = OTIP.y;
  const fr = OTIP.doc !== document && OTIP.doc.defaultView && OTIP.doc.defaultView.frameElement;
  if (fr) { const r = fr.getBoundingClientRect(); x += r.left; y += r.top; }
  b.style.left = '0px'; b.style.top = '0px'; b.classList.add('on');
  const w = b.offsetWidth, h = b.offsetHeight, W = innerWidth, H = innerHeight;
  b.style.left = Math.max(6, Math.min(W - w - 6, x - w / 2)) + 'px';
  b.style.top = (y + 22 + h > H - 6 ? Math.max(6, y - h - 12) : y + 22) + 'px';
}
/** the mouse is over `t`: the nearest title is the tip, and none stays around it */
function otipOver(t: Element, doc: Document){
  const view = doc.defaultView; if (!view) return;
  OTIP.at = t; OTIP.doc = doc;
  const e = t.closest('[title], [data-otip], [data-otip-up]');
  if (e === OTIP.on) return;
  otipHide();
  if (!(e instanceof view.HTMLElement || e instanceof view.SVGElement)) return;
  otipTake(e); otipTakeUp(e);
  OTIP.on = e;
  // a page shown inside the program: its title is its name, not a tip
  if (e.dataset['otip'] && !(e instanceof view.HTMLIFrameElement)) OTIP.t = setTimeout(otipShow, 500);
}
/** a title was written while the mouse is over its element (a button that turned over at the click): it goes to wait like the one before it */
function otipWrote(list: MutationRecord[]){
  const at = OTIP.at; if (!at) return;
  for (const { target: e } of list) {
    if (!e.contains(at)) continue;
    if (e === OTIP.on) {
      if (!OTIP.on.hasAttribute('title')) continue;
      otipTake(OTIP.on);
      if (OTIP.el && OTIP.el.classList.contains('on')) otipShow();
    } else if (OTIP.on && e.contains(OTIP.on)) otipTakeUp(OTIP.on);
    else if (at.closest('[title]')) otipOver(at, OTIP.doc);
  }
}
function otipWatch(doc: Document){
  // an element of a page inside the program is an Element of that page's own window, not of this one
  const view = doc.defaultView; if (!view) return;
  // pointer events, not mouse events: a button that is disabled gets only these, and Windows shows its title all the same
  doc.addEventListener('pointerover', ev => {
    if (ev.pointerType === 'touch') return;
    OTIP.x = ev.clientX; OTIP.y = ev.clientY;
    if (ev.target instanceof view.Element) otipOver(ev.target, doc);
  }, true);
  doc.addEventListener('pointermove', ev => { if (OTIP.t) { OTIP.x = ev.clientX; OTIP.y = ev.clientY; } }, { capture: true, passive: true });
  for (const k of ['mousedown', 'keydown', 'wheel', 'blur']) view.addEventListener(k, () => { if (OTIP.on) otipDown(); }, { capture: true, passive: true });
  doc.addEventListener('mouseleave', () => { if (OTIP.doc === doc) { OTIP.at = null; otipHide(); } });
  new view.MutationObserver(otipWrote).observe(doc, { subtree: true, attributes: true, attributeFilter: ['title'] });
}
otipWatch(document);
// the pages shown inside the program (same origin only)
document.addEventListener('load', ev => {
  const f = ev.target; if (!(f instanceof HTMLIFrameElement) || f.id === 'splitFrame') return;   // the split view's pane has its own (57-split-view.ts)
  try { const d = f.contentDocument; if (!d || !d.body || OTIP_DOCS.has(d)) return; OTIP_DOCS.add(d); otipWatch(d); } catch {} // another origin
}, true);
