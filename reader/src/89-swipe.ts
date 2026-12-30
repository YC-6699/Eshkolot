/* =====================================================================
   Back and forward by a sideways swipe of two fingers on the touchpad, as in Chrome (the owner's request, Dec 28 2026):
   a round arrow comes in from the edge the page goes to, fills when the swipe is long enough, and the tab goes to its
   previous or next place — `tabGo`, as the arrows of the row under the tabs do. The browser's own gesture is not used:
   WebView2 has it for a touch screen only, and it knows nothing of the tabs' own histories.
   The page hears no "fingers down" or "fingers up", only wheel events, and after the fingers left the touchpad goes on
   sending them, smaller and smaller. So a swipe is a run of events with no pause (`QUIET`) between them; it is decided
   when the run slows down or stops, and what still comes after that is its tail, not another swipe.
   Back is to the left, as in a Chrome whose own language is Hebrew: it turns the sides over by the language of its menus,
   and this program is always in Hebrew (the owner tried it, Dec 30 2026).
   A swipe is never taken where something scrolls sideways (a PDF page wider than the window), nor from the up-and-down
   scrolling, a mouse's sideways notch, or Shift + the wheel. No timer runs but the one that waits for a swipe's end.
   ===================================================================== */
const SWIPE = {
  /** how far the fingers go for it (pixels), the pause that ends a run, and from what part of its greatest speed it is slowing down */
  need: 200, quiet: 140, slow: 0.4,
  /** the run now: nothing, not known yet which way, a swipe, or one that is not ours (or is done) until it ends */
  state: '' as '' | 'start' | 'swipe' | 'skip',
  /** gone so far, the greatest step, the last one, the time a swipe was carried out, the timer */
  x: 0, y: 0, top: 0, last: 0, done: 0, timer: 0,
  el: null as HTMLElement | null,
};

/** -1 back, 1 forward: where a swipe to this side leads (`x` below zero = the fingers go to the right) */
function swipeStep(x: number): -1 | 1 { return (x < 0) === (S.swipe === 'right') ? -1 : 1; }
/** is there such a place in this tab */
function swipeCan(d: -1 | 1): boolean { const t = tabCur(); return !!((d < 0 ? t?.back : t?.fwd)?.length); }

/** may the page under the mouse be swiped: nothing stands over it, and nothing there scrolls sideways */
function swipeFree(at: EventTarget | null, view: Window & typeof globalThis): boolean {
  const has = document.body.classList;
  if (S.swipe === 'off' || has.contains('set-open') || has.contains('tool-open') || has.contains('ykfull') || document.querySelector('.okdlg-bg')) return false;
  if (!(at instanceof view.Element) || at.closest('#panel, #ctx')) return false;
  for (let e: Element | null = at; e; e = e.parentElement) {
    if (e.scrollWidth > e.clientWidth + 4 && (e.classList.contains('pdfxh') || /auto|scroll/.test(view.getComputedStyle(e).overflowX))) return false;
  }
  return true;
}

/** the arrow: how much of the way was gone (0 to 1; 0 = it goes away) */
function swipeDraw(part: number): void {
  const had = SWIPE.el;
  if (!part) { if (had) had.className = had.className.replace(' on', '').replace(' full', ''); return; }
  const el = had ?? document.createElement('div');
  if (!had) { el.id = 'swipeNav'; el.setAttribute('aria-hidden', 'true'); SWIPE.el = el; }
  const full = document.fullscreenElement, home = full && !(full instanceof HTMLIFrameElement) && full !== document.documentElement ? full : document.body;
  if (el.parentElement !== home) home.appendChild(el);
  const left = SWIPE.x < 0, cls = (left ? 'l' : 'r') + ' on' + (part >= 1 ? ' full' : '');
  if (el.dataset['side'] !== cls.charAt(0)) { el.dataset['side'] = cls.charAt(0); el.innerHTML = ICON(left ? 'fwd' : 'back'); }
  el.className = cls;
  el.style.setProperty('--go', part.toFixed(3));
}

/** the run slowed down or stopped: far enough = there it goes */
function swipeEnd(): void {
  if (SWIPE.state !== 'swipe') return;
  const far = Math.abs(SWIPE.x) >= SWIPE.need, d = swipeStep(SWIPE.x);
  SWIPE.state = 'skip'; SWIPE.done = performance.now();
  swipeDraw(0);
  if (far && swipeCan(d)) tabGo(d);
}

function swipeWheel(e: WheelEvent, view: Window & typeof globalThis): void {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.deltaMode) return;
  const step = Math.abs(e.deltaX);
  if (SWIPE.state === '' && !step) return;   // the usual scrolling, up and down: nothing at all is done for it
  clearTimeout(SWIPE.timer);
  SWIPE.timer = window.setTimeout(() => { swipeEnd(); SWIPE.state = ''; SWIPE.last = 0; }, SWIPE.quiet);
  // a second swipe over the tail of the first: the steps, which only grew smaller, are suddenly large again
  const again = SWIPE.state === 'skip' && SWIPE.done && performance.now() - SWIPE.done > 150 && step > 12 && step > SWIPE.last * 2.5;
  if (SWIPE.state === '' || again) {
    Object.assign(SWIPE, { state: 'start', x: 0, y: 0, top: 0, done: 0 });
    // a mouse's sideways notch comes at once, whole; a touchpad begins with small steps
    if (e.defaultPrevented || !again && step >= 90 || !swipeFree(e.target, view)) SWIPE.state = 'skip';
  }
  SWIPE.last = step;
  if (SWIPE.state === 'skip') return;
  SWIPE.x += e.deltaX; SWIPE.y += Math.abs(e.deltaY); SWIPE.top = Math.max(SWIPE.top, step);
  const way = Math.abs(SWIPE.x);
  if (SWIPE.state === 'start') {
    if (way + SWIPE.y < 12) return;
    SWIPE.state = way > SWIPE.y * 2 && swipeCan(swipeStep(SWIPE.x)) ? 'swipe' : 'skip';
    if (SWIPE.state === 'skip') return;
  }
  // it turned into scrolling, or the fingers went back past where they began
  if (SWIPE.y > way || !swipeCan(swipeStep(SWIPE.x))) { SWIPE.state = 'skip'; swipeDraw(0); return; }
  swipeDraw(Math.min(1, way / SWIPE.need));
  if (way >= SWIPE.need && step <= SWIPE.top * SWIPE.slow) swipeEnd();
}

window.addEventListener('wheel', e => swipeWheel(e, window), { passive: true });
// over a page shown inside the window too (same origin only); the split view's pane is a reader with a swipe of its own
document.addEventListener('load', ev => {
  const f = ev.target; if (!(f instanceof HTMLIFrameElement) || f.id === 'splitFrame') return;
  try {
    const w = f.contentDocument?.defaultView;
    if (w) w.addEventListener('wheel', e => swipeWheel(e, w), { passive: true });
  } catch { /* another origin: its own business */ }
}, true);

SET_MORE.push(secs => {
  setAt(secs, 'gen/look/חלון ולשוניות').push(
    Object.assign(seg('swipe', 'חזרה בהחלקה בלוח המגע', 'שתי אצבעות לצד מחזירות למקום הקודם בלשונית, ולצד השני מתקדמות. כאן בוחרים לאיזה צד חוזרים.', [['left', 'שמאלה'], ['right', 'ימינה'], ['off', 'כבוי']]), {
      get: () => S.swipe || 'left', kw: 'משטח מגע אצבעות אחורה קדימה דף קודם החלקה טאצפד' }),
  );
});
