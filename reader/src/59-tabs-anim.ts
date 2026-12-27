/* =====================================================================
   A tab opens and closes softly (the owner's request, Dec 27 2026, as in Chrome): a new tab grows out of its place
   while the others and the + slide aside, and a closed one shrinks while they slide back over it.
   Light by design: the row takes its final layout at once, in one frame, and is then played from the old picture
   (transform, clip-path and opacity by Element.animate, for a fifth of a second) — no layout during the movement, and
   nothing runs between one opening or closing and the next. Any other drawing of the row (a title, another tab shown,
   a drag, a desk's own tabs) moves nothing; nor does anything where the user asked Windows for less motion.
   drawTabs (10-navigation.js) calls `tabsAnimBefore` before it writes the row and `tabsAnimAfter` after it.
   ===================================================================== */
interface TabSpot { x: number; w: number; node: HTMLElement }
interface TabRun { t0: number; moves: Map<number, number>; grow: Map<number, number>; ghosts: HTMLElement[] }
const TABA = {
  ms: 200, ease: 'cubic-bezier(.2,.7,.3,1)',
  /** each tab's own number: S.tabs gets a new object for the same tab at every place it goes to (syncTab) */
  ids: new WeakMap<Reader.Tab, number>(), n: 0,
  /** the tabs as last drawn */
  row: [] as number[],
  /** where they stood before the change, until the next frame plays it */
  from: null as Map<number, TabSpot> | null,
  run: null as TabRun | null,
};
const TABA_ADD = 0;   // the button + moves with the tabs

function tabAnimId(t: Reader.Tab): number {
  let id = TABA.ids.get(t);
  if (!id) { id = ++TABA.n; TABA.ids.set(t, id); }
  return id;
}
/** `now` is the tab that `old` was (syncTab). */
function tabAnimMoved(old: Reader.Tab | undefined, now: Reader.Tab): void { if (old) TABA.ids.set(now, tabAnimId(old)); }

/** The row's boxes by their tabs' numbers, each measured from the row's start (its right end). */
function tabsAnimBoxes(el: HTMLElement, row: number[]): Map<number, TabSpot> {
  const end = el.getBoundingClientRect().right, out = new Map<number, TabSpot>();
  const put = (id: number, node: HTMLElement): void => {
    const r = node.getBoundingClientRect(); out.set(id, { x: r.right - end, w: node.offsetWidth, node });
  };
  $$('.tab[data-t]', el).forEach((b, i) => { const id = row[i]; if (id) put(id, b); });
  const add = $('#tabAdd', el); if (add) put(TABA_ADD, add);
  return out;
}

function tabsAnimBefore(el: HTMLElement): void {
  const was = TABA.row, now = (S.tabs || []).map(tabAnimId);
  TABA.row = now;
  const old = new Set(was);
  if (now.length === was.length && now.every(id => old.has(id))) return;   // the same tabs: nothing opened or closed
  const same = now.some(id => old.has(id));
  if (!same || !el.clientWidth || matchMedia('(prefers-reduced-motion: reduce)').matches) { TABA.from = null; TABA.run = null; return; }
  if (TABA.from) return;   // a second change in the same frame: played from where the first began
  TABA.from = tabsAnimBoxes(el, was);   // also in the middle of a movement: from where the tabs are seen now
  TABA.run = null;
  requestAnimationFrame(() => tabsAnimStart(el));
}
function tabsAnimAfter(el: HTMLElement): void {
  const r = TABA.run; if (!r) return;
  const at = performance.now() - r.t0;   // the row was drawn again meanwhile (a title came): the movement goes on
  if (at < TABA.ms) tabsAnimPlay(el, r, at);
}

function tabsAnimStart(el: HTMLElement): void {
  const from = TABA.from; TABA.from = null;
  if (!from || !el.clientWidth) return;
  const to = tabsAnimBoxes(el, TABA.row), run: TabRun = { t0: performance.now(), moves: new Map(), grow: new Map(), ghosts: [] };
  for (const [id, b] of to) {
    const a = from.get(id);
    if (!a) run.grow.set(id, b.w);
    else if (Math.abs(a.x - b.x) > .5) run.moves.set(id, a.x - b.x);
  }
  // the closed tabs: their own last picture, over the row and out of the mouse's way (a few; of many closed at once, none)
  const gone = [...from].filter(([id]) => !to.has(id)), stage = el.offsetParent;
  if (stage && gone.length <= 3) {
    const s = stage.getBoundingClientRect(), row = el.getBoundingClientRect();
    for (const [, a] of gone) {
      const g = a.node;
      g.classList.remove('cur'); g.classList.add('tabgone');
      for (const x of [g, ...$$('[data-close],[title]', g)]) { x.removeAttribute('data-t'); x.removeAttribute('data-close'); x.removeAttribute('title'); }
      Object.assign(g.style, { right: `${s.right - row.right - a.x}px`, bottom: `${s.bottom - row.bottom}px`, width: `${a.w}px` });
      run.ghosts.push(g);
    }
  }
  if (!run.moves.size && !run.grow.size && !run.ghosts.length) return;
  TABA.run = run;
  tabsAnimPlay(el, run, 0);
  setTimeout(() => { run.ghosts.forEach(g => g.remove()); if (TABA.run === run) TABA.run = null; }, TABA.ms + 20);
}

function tabsAnimPlay(el: HTMLElement, run: TabRun, at: number): void {
  const play = (node: Element, frames: Keyframe[]): void => { node.animate(frames, { duration: TABA.ms, easing: TABA.ease, fill: 'backwards' }).currentTime = at; };
  for (const [id, b] of [...$$('.tab[data-t]', el).map((b, i) => [TABA.row[i], b] as const), [TABA_ADD, $('#tabAdd', el)] as const]) {
    if (id == null || !b) continue;
    const dx = run.moves.get(id);
    if (dx) play(b, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }]);
    if (run.grow.has(id)) {
      // from its start (the right) to its end; the 12px are the shown tab's outward curves
      play(b, [{ clipPath: 'inset(0 -12px 0 100% round 10px 0 0 0)' }, { clipPath: 'inset(0 -12px 0 -12px round 0 0 0 0)' }]);
      const x = $('[data-close]', b); if (x) play(x, [{ opacity: 0 }, { opacity: 0, offset: .5 }, {}]);
    }
  }
  for (const g of run.ghosts) {
    el.append(g);
    play(g, [{ clipPath: 'inset(0 0 0 0 round 10px 10px 0 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 100% round 10px 10px 0 0)', opacity: 0 }]);
  }
}
