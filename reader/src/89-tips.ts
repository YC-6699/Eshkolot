/* ---------- the small window that says what a button is (the "tooltip") ----------
   The owner's wish, Dec 2026: Windows' own yellow-box tips look old. ONE window of the program's own
   (`#otip`: rounded, the program's font and the theme's colours) shows the `title` of whatever the
   mouse rests on, everywhere — also in the pages shown inside the program (the files search, ירוץ קורא).
   Nothing in the program changes for it: an element keeps its `title` (so `title="…"` is still how a tip
   is written, and readers of the screen still get it); only while the mouse is over it the attribute
   waits in `data-otip`, so that Windows' own tip does not come up beside ours, and it is put back when
   the mouse leaves. No cost while nothing is pointed at: one `mouseover` listener, and one timer only
   while the mouse rests on something that has a tip. */
/** the tip's window, the element it speaks of now, the elements around it whose titles wait meanwhile, the timer
    that waits to show it, and the mouse's place (in `doc`) */
const OTIP: { el: HTMLElement | null; on: HTMLElement | null; up: HTMLElement[]; t: number; x: number; y: number; doc: Document } = { el: null, on: null, up: [], t: 0, x: 0, y: 0, doc: document };
/** the pages inside the program that are already watched */
const OTIP_DOCS = new WeakSet<Document>();
/** the element's title goes to wait in `data-otip`, so that Windows' own tip does not come up */
function otipTake(e: HTMLElement){
  const title = e.getAttribute('title');
  if (title !== null) { e.dataset.otip = title; e.removeAttribute('title'); }
}
/** the titles of the elements around `e` wait too (in `data-otip-up`): else Windows shows the nearest of them
    beside our tip — a witness's siglum inside a reading that has a title of its own showed two (a user's report) */
function otipTakeUp(e: HTMLElement){
  for (let a = e.parentElement; a; a = a.parentElement) {
    const title = a.getAttribute('title');
    if (title !== null) { a.dataset.otipUp = title; a.removeAttribute('title'); OTIP.up.push(a); }
  }
}
function otipBox(){
  if (OTIP.el) return OTIP.el;
  const b = document.createElement('div'); b.id = 'otip'; b.setAttribute('role', 'tooltip'); b.dir = 'auto';
  document.body.appendChild(b);
  return OTIP.el = b;
}
function otipHide(){
  clearTimeout(OTIP.t); OTIP.t = 0;
  if (OTIP.el) OTIP.el.classList.remove('on');
  const e = OTIP.on; OTIP.on = null;
  // the title goes back, unless the program wrote a new one meanwhile
  if (e && e.dataset.otip != null) { if (!e.hasAttribute('title')) e.setAttribute('title', e.dataset.otip); delete e.dataset.otip; }
  for (const a of OTIP.up) { if (a.dataset.otipUp != null && !a.hasAttribute('title')) a.setAttribute('title', a.dataset.otipUp); delete a.dataset.otipUp; }
  OTIP.up = [];
}
function otipShow(){
  OTIP.t = 0;
  const e = OTIP.on; if (!e || !e.isConnected) return otipHide();
  // a title the program wrote while the mouse was already there
  otipTake(e);
  const text = (e.dataset.otip || '').trim(); if (!text) return;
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
function otipWatch(doc: Document){
  // an element of a page inside the program is an Element of that page's own window, not of this one
  const view = doc.defaultView; if (!view) return;
  doc.addEventListener('mouseover', ev => {
    const t = ev.target, e = t instanceof view.Element ? t.closest('[title], [data-otip], [data-otip-up]') : null;
    if (e === OTIP.on) return;
    otipHide();
    if (!(e instanceof view.HTMLElement)) return;
    otipTake(e);
    if (!e.dataset.otip) { delete e.dataset.otip; return; }
    otipTakeUp(e);
    OTIP.on = e; OTIP.doc = doc; OTIP.x = ev.clientX; OTIP.y = ev.clientY;
    OTIP.t = setTimeout(otipShow, 500);
  }, true);
  doc.addEventListener('mousemove', ev => { if (OTIP.t) { OTIP.x = ev.clientX; OTIP.y = ev.clientY; } }, { capture: true, passive: true });
  for (const k of ['mousedown', 'keydown', 'wheel', 'blur']) view.addEventListener(k, () => { if (OTIP.on) otipHide(); }, { capture: true, passive: true });
  doc.addEventListener('mouseleave', () => { if (OTIP.on) otipHide(); });
}
otipWatch(document);
// the pages shown inside the program (same origin only)
document.addEventListener('load', ev => {
  const f = ev.target; if (!(f instanceof HTMLIFrameElement) || f.id === 'splitFrame') return;   // the split view's pane has its own (57-split-view.ts)
  try { const d = f.contentDocument; if (!d || !d.body || OTIP_DOCS.has(d)) return; OTIP_DOCS.add(d); otipWatch(d); } catch {} // another origin
}, true);
