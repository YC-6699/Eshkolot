/* =====================================================================
   A tab keeps its place (the owner's bug report, Dec 2026: going to another tab and back
   showed the book from its start). A tab is drawn again from its place when it is shown,
   so when the user leaves a tab its exact spot is kept with it — the hash at that moment
   (the verse chosen, `k`, which the view writes without telling the tab) and where each
   part of the view was scrolled: the page, the text, each commentary's window, a line of
   the text as the anchor where there is one, as a long chapter is laid out bit by bit —,
   and when the user comes back it is put back as soon as the view is drawn, until the
   user scrolls or clicks first.
   A PDF keeps its page by itself (36-pdf-viewer.js), and a tool in a frame of its own
   (ירוץ קורא) is never drawn again: it is only hidden (71-yk.js).
   ===================================================================== */
const TABV = { t: null, seq: 0, moved: new Set(), back: false };
/** a tab come back to is being put at its spot: nothing else scrolls it meanwhile (scrollToHit, 01-core.js) */
function tabRestoring(){ return TABV.back; }
// what was scrolled since the tab was shown
document.addEventListener('scroll', e => { const el = e.target; if (el && el.nodeType === 1) TABV.moved.add(el); }, { capture: true, passive: true });
// the name of a scrolled part, found again after the view is drawn anew
function tabElKey(el){
  if (el.id) return '#' + el.id;
  const path = [];
  let x = el;
  while (x && x !== document.body) {
    if (x.id) return '#' + x.id + path.map(i => '/' + i).join('');
    const tile = x.dataset && x.dataset.key != null ? x : null;
    if (tile) return 'k:' + tile.dataset.key + '|' + (tile.parentNode && tile.parentNode.id || '') + path.map(i => '/' + i).join('');
    const p = x.parentNode; if (!p) return null;
    path.unshift([...p.children].indexOf(x)); x = p;
  }
  return null;
}
function tabElFind(k){
  let base, rest;
  if (k.startsWith('k:')) {
    const m = /^k:(.*)\|([^|/]*)((?:\/\d+)*)$/.exec(k); if (!m) return null;
    base = $$('[data-key]').find(x => x.dataset.key === m[1] && (!m[2] || (x.parentNode && x.parentNode.id === m[2]))) || $$('[data-key]').find(x => x.dataset.key === m[1]);
    rest = m[3];
  } else {
    const m = /^#([^/]+)((?:\/\d+)*)$/.exec(k); if (!m) return null;
    base = document.getElementById(m[1]); rest = m[2];
  }
  for (const i of (rest || '').split('/').filter(Boolean)) { if (!base) return null; base = base.children[+i]; }
  return base || null;
}
// the line at the top of a scrolled part (its data-i; in a commentary's window its piece .mgck, by number), and how far above the top it starts
function tabAnchor(el){
  const ls = el.querySelectorAll(el.matches('.mgtb') ? ':scope .mgck' : ':scope [data-i]'); if (!ls.length) return null;
  const top = el.getBoundingClientRect().top;
  let lo = 0, hi = ls.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; const t = ls[m].getBoundingClientRect(); if (t.top <= top + 1) { r = m; lo = m + 1; } else hi = m - 1; }
  if (r < 0) return null;
  const l = ls[r]; if (!l.getClientRects().length) return null;
  return { i: l.dataset.i != null ? l.dataset.i : 'k' + [...ls].indexOf(l), d:Math.round(top - l.getBoundingClientRect().top), tag: l.tagName };
}
function tabSnap(){
  const p = parseHash();
  const v = { key: tabPlaceKey(p), at: Date.now(), sc: {} };
  if (ST.mode === 'pdf' && p.p) return v; // the PDF viewer keeps its own place
  const main = $('#main');
  const els = new Set([main, ...TABV.moved]);
  for (const el of els) {
    if (!el || !el.isConnected || !(el === main || (main && main.contains(el)))) continue;
    if (!el.scrollTop && !el.scrollLeft) continue;
    const k = el === main ? 'main' : tabElKey(el); if (!k || v.sc[k]) continue;
    const o = { y: Math.round(el.scrollTop), x: Math.round(el.scrollLeft) };
    const a = tabAnchor(el); if (a) o.a = a;
    v.sc[k] = o;
    if (Object.keys(v.sc).length >= 40) break;
  }
  return v;
}
function tabPut(el, o){
  if (o.a) {
    const l = /^k\d+$/.test(o.a.i) ? el.querySelectorAll('.mgck')[+o.a.i.slice(1)] : $$(`[data-i="${CSS.escape(o.a.i)}"]`, el).find(x => x.tagName === o.a.tag && x.getClientRects().length);
    if (l) {
      const d = l.getBoundingClientRect().top - el.getBoundingClientRect().top + o.a.d;
      if (Math.abs(d) >= 1) el.scrollTop += d;
      el.scrollLeft = o.x;
      return true;
    }
  }
  if (el.scrollHeight - el.clientHeight < o.y - 1) return false; // not drawn that far yet
  el.scrollTop = o.y; el.scrollLeft = o.x;
  return true;
}
function tabRestore(v){
  const my = ++TABV.seq;
  const keys = Object.keys(v.sc); if (!keys.length) return;
  const t0 = performance.now();
  let stop = false, seen = 0;
  const off = e => { if (e.type !== 'keydown' || !/^(Shift|Control|Alt|Meta)$/.test(e.key)) stop = true; };
  const evs = ['wheel', 'pointerdown', 'keydown', 'touchstart'];
  evs.forEach(n => window.addEventListener(n, off, { capture: true, passive: true }));
  TABV.back = true;
  const end = () => { if (my === TABV.seq) TABV.back = false; evs.forEach(n => window.removeEventListener(n, off, { capture: true })); };
  const step = () => {
    if (stop || my !== TABV.seq || tabPlaceKey(parseHash()) !== v.key) return end();
    const main = $('#main');
    let ok = 0;
    for (const k of keys) {
      const el = k === 'main' ? main : tabElFind(k);
      if (el && el.isConnected && el.getClientRects().length && tabPut(el, v.sc[k])) ok++;
    }
    if (ok) seen = seen || performance.now();
    // a moment after everything was put back (the view lays out the rest of a long chapter, the commentaries arrive), and at most four seconds
    const t = performance.now();
    if (t - t0 > 4000 || (seen && ok === keys.length && t - seen > 1200)) return end();
    setTimeout(() => requestAnimationFrame(step), 60);
  };
  requestAnimationFrame(step);
}
// the two halves of a move to a place (go, 01-core.js): before the place changes, and after
function tabGoFrom(){
  const t = S.tabs && S.tabs[S.tabIdx];
  const was = TABV.t;
  if (was && t !== was) {
    // leaving a tab: its spot goes with it (and the hash of now, if it is still that tab's place)
    try {
      const v = tabSnap();
      if (was.params && v.key === tabPlaceKey(was.params)) was.params = parseHash();
      was.view = v;
    } catch(e) { console.warn('tab place', e); }
  }
  // a tab come back to marks again the words of the search result it showed, whatever the way back (a click, Ctrl+W, Ctrl+Tab);
  // without them the result's whole paragraph was painted
  if (t && was && t !== was && t.view) ST.hl = t.hl || null;
  TABV.t = t || null; TABV.moved.clear(); TABV.back = false;
  return { t, was };
}
function tabGoTo({ t, was }, params){
  // coming back to a tab: its spot, once the view is drawn
  if (t && t !== was && was && t.view && tabPlaceKey(params || {}) === t.view.key) tabRestore(t.view);
  else if (t && was === t) TABV.seq++;
}
