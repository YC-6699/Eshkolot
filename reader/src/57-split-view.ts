/* =====================================================================
   Split view, as in Chrome (the owner's request, Dec 23 2026): a tab shows two places side by side. The
   other place (`t.split`, a tab of its own: its place, its way back and forward) is shown in a pane at
   the side of the tab's own, and is another copy of the reader inside the window (`index.html?split=1`,
   one frame for every tab that has such a pane; it is removed when no tab has one). The pane's copy runs
   nothing in the background (it is not the main window, `isMainWin`), keeps no tabs of its own in the
   settings, and shares the user's data with the window both ways at every save: what one changed — a
   highlight, a note, a bookmark, a setting, the history — is written into the other's settings at once
   (same origin: one thread, so nothing is lost between them).
   From the tab's right click: a new pane beside the tab, another tab put beside the one shown, the two
   made two tabs again, the sides swapped, the pane closed; from the library's list: a book opened in the
   pane. In the pane, its own button (on the row under the tabs) has the same.
   ===================================================================== */
Object.assign(ICONS, {
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  swap: '<path d="M7 7h12l-3-3"/><path d="M17 17H5l3 3"/>',
});

/** The settings that are each copy's own, never shared between the window and the pane. */
const SPLIT_OWN = new Set(['tabs', 'tabIdx', 'desks', 'deskCur']);
/** The settings that change while one only reads (the history): no need to draw the other copy again. */
const SPLIT_QUIET = new Set(['hist', 'lastPlace', 'lastBook', 'recent', 'srchHist']);

/** What the window and the pane call of each other: each copy puts its own on its window (`okSplit`), as the
 *  settings and the functions of one script are no properties of its window. */
type SplitApi = {
  s: () => Reader.Settings; snap: Map<string, string>; sid: () => string;
  show: (t: Reader.Tab) => void; go: (p: Reader.Place) => void; look: () => void; save: () => void;
  tabNow: () => Reader.Tab | null; paneSaved: (t: Reader.Tab) => void; act: (what: string) => void; newTab: (p: Reader.Place) => void;
};
function splitApiOf(w: Window | null): SplitApi | null {
  try { return (w && (w as unknown as { okSplit?: SplitApi }).okSplit) || null; } catch(e) { return null; }   // another origin
}
/** In the pane: which tab's pane it shows, and the settings as it last had them (JSON text by key). */
const SPLITC = { sid: '', snap: new Map<string, string>() };
const SPLIT = { busy: false };
(window as unknown as { okSplit: SplitApi }).okSplit = {
  s: () => S, snap: SPLITC.snap, sid: () => SPLITC.sid,
  show: t => splitShow(splitCopy(t)), go: p => splitGo(p), look: () => applySettings(), save: () => save(),
  tabNow: () => splitTabNow(), paneSaved: t => splitPaneSaved(splitCopy(t)), act: w => splitAct(w),
  newTab: p => openInNewTab(splitCopy(p)),
};

/** The settings as a record of keys (a copy shares them key by key). */
function splitRec(s: Reader.Settings): Record<string, unknown> { return s as unknown as Record<string, unknown>; }

/** In the window: the pane's frame and its window (null while there is none, or it is still loading). */
function splitFrame(): HTMLIFrameElement | null {
  const f = document.getElementById('splitFrame');
  return f instanceof HTMLIFrameElement ? f : null;
}
function splitChild(): SplitApi | null {
  const f = splitFrame();
  return f ? splitApiOf(f.contentWindow) : null;
}
/** In the pane: the window it is shown in. */
function splitHost(): SplitApi | null {
  return WIN.split && window.parent !== window ? splitApiOf(window.parent) : null;
}

/** A place as the address of a page: `#p=…&u=…`. */
function splitHash(p: Reader.Place): string {
  return '#' + Object.entries(p).filter(([, v]) => v != null && v !== '').map(([k, v]) => k + '=' + encodeURIComponent(String(v))).join('&');
}
/** A copy that belongs to this realm (a place or a tab from the other copy). */
function splitCopy<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

/* ---------- the window ---------- */

/** The pane's tab of the tab shown (the pane asks it when it starts). */
function splitTabNow(): Reader.Tab | null {
  const t = (S.tabs || [])[S.tabIdx];
  return t && t.split ? splitCopy(t.split) : null;
}
/** The pane saved: its place (and its way back and forward) is the pane's tab of the tab shown. */
function splitPaneSaved(pt: Reader.Tab): void {
  const t = (S.tabs || [])[S.tabIdx];
  if (!t || !t.split || t.split.sid !== pt.sid) return;
  const title = t.split.title;
  t.split = splitCopy(pt);
  if (title !== t.split.title) drawTabs();
}
/** The tab shown has a pane or not: the pane shown, made, told which place to show, or put away. */
function splitSync(): void {
  const tabs = S.tabs || [], t = tabs[S.tabIdx];
  if (!tabs.some(x => x.split)) { splitRemove(); return; }
  if (!t || !t.split) { document.body.classList.remove('splitv'); return; }
  if (!t.split.sid) t.split.sid = Math.random().toString(36).slice(2, 10);
  splitWidth();
  document.body.classList.add('splitv');
  let f = splitFrame();
  if (!f) {
    const box = document.createElement('div'); box.id = 'splitPane';
    box.innerHTML = '<div id="splitGrip" title="גרירה לשינוי הרוחב"></div>';
    f = document.createElement('iframe'); f.id = 'splitFrame'; f.title = 'התצוגה המפוצלת';
    f.src = location.pathname + '?desk=1&split=1' + splitHash(t.split.params || {});
    box.append(f);
    need($('#stage'), 'the stage').append(box);
    splitGripInit();
    return;   // it starts with the place of the tab shown (splitTabNow)
  }
  const w = splitChild();
  if (w && w.sid() !== t.split.sid) w.show(splitCopy(t.split));
}
function splitRemove(): void {
  const box = document.getElementById('splitPane');
  if (box) box.remove();
  document.body.classList.remove('splitv');
}
/** The pane's width (S.splitW, percent of the stage). */
function splitWidth(): void {
  const w = Math.max(20, Math.min(80, Number(S.splitW) || 50));
  document.body.style.setProperty('--splitW', w + '%');
}
function splitGripInit(): void {
  const grip = document.getElementById('splitGrip'), stage = $('#stage');
  if (!grip || !stage) return;
  grip.addEventListener('pointerdown', e => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId); document.body.classList.add('splitdrag');
    const r = stage.getBoundingClientRect();
    const mv = (ev: PointerEvent): void => { S.splitW = Math.round(Math.max(20, Math.min(80, (ev.clientX - r.left) / r.width * 100))); splitWidth(); };
    const up = (): void => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); document.body.classList.remove('splitdrag'); save(); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up);
  });
}
/** What the window changed goes to the pane (after every save of the window: SAVE.after). */
function splitShareDown(): void {
  const w = splitChild(); if (!w || SPLIT.busy) return;
  SPLIT.busy = true;
  try {
    const mine = splitRec(S), its = splitRec(w.s());
    let look = false;
    for (const k of Object.keys(mine)) {
      if (SPLIT_OWN.has(k)) continue;
      const j = JSON.stringify(mine[k]);
      if (j === undefined || w.snap.get(k) === j) continue;
      w.snap.set(k, j); its[k] = JSON.parse(j);
      if (!SPLIT_QUIET.has(k)) look = true;
    }
    if (look) w.look();
  } finally { SPLIT.busy = false; }
}

/** A new pane beside tab i, at the home page (or at a place). */
function splitNew(i: number, p?: Reader.Place): void {
  const t = (S.tabs || [])[i]; if (!t) return;
  t.split = { params: p ? splitCopy(p) : {}, title: '' };
  splitShowTab(i);
}
/** Tab i is put beside the tab shown, as its pane. */
function splitJoin(i: number): void {
  const tabs = S.tabs || [], cur = tabs[S.tabIdx], t = tabs[i];
  if (!cur || !t || t === cur || cur.split || t.split) return;
  const pane: Reader.Tab = { params: t.params || {} };
  if (t.title) pane.title = t.title;
  if (t.back) pane.back = t.back;
  if (t.fwd) pane.fwd = t.fwd;
  if (t.pz) pane.pz = t.pz;
  cur.split = pane;
  tabs.splice(i, 1);
  splitShowTab(tabs.indexOf(cur));
}
/** The pane of tab i becomes a tab of its own, right after it. */
function splitSeparate(i: number): void {
  const tabs = S.tabs || [], t = tabs[i]; if (!t || !t.split) return;
  const n = splitCopy(t.split); delete n.sid;
  delete t.split;
  tabs.splice(i + 1, 0, n);
  save(); drawTabs(); splitSync();
}
/** The pane of tab i is closed (kept to be opened again as a tab, Ctrl+Shift+T). */
function splitClose(i: number): void {
  const t = (S.tabs || [])[i]; if (!t || !t.split) return;
  const n = splitCopy(t.split); delete n.sid;
  keysKeepTab(n);
  delete t.split;
  save(); drawTabs(); splitSync();
}
/** The two places of the tab shown change sides. */
function splitSwap(): void {
  const t = (S.tabs || [])[S.tabIdx], o = t && t.split; if (!t || !o) return;
  const main: Reader.Tab = { params: t.params || {}, sid: o.sid || '' };
  if (t.title) main.title = t.title;
  if (t.back) main.back = t.back;
  if (t.fwd) main.fwd = t.fwd;
  if (t.pz) main.pz = t.pz;
  t.params = o.params || {}; t.back = o.back || []; t.fwd = o.fwd || [];
  if (o.pz) t.pz = o.pz; else delete t.pz;
  if (o.title) t.title = o.title;
  t.split = main;
  save(); ST.hl = null; go(t.params);
  const w = splitChild(); if (w) w.show(splitCopy(main));
}
/** A place opened in the pane of the tab shown (a new pane when it has none). */
function splitOpen(p: Reader.Place): void {
  const t = (S.tabs || [])[S.tabIdx]; if (!t) return;
  const w = splitChild();
  if (t.split && w && w.sid() === t.split.sid) { w.go(p); return; }
  splitNew(S.tabIdx, p);
}
/** Tab i is shown, with its pane. */
function splitShowTab(i: number): void {
  const tabs = S.tabs || [];
  if (i < 0 || !tabs[i]) return;
  if (i !== S.tabIdx) { S.tabIdx = i; save(); ST.hl = null; go((tabs[i] || { params: {} }).params || {}); return; }
  save(); drawTabs(); splitSync();
}
/** The pane's own button asks the window (in the window: the tab shown). */
function splitAct(what: string): void {
  const i = S.tabIdx || 0;
  if (what === 'swap') splitSwap();
  else if (what === 'separate') splitSeparate(i);
  else if (what === 'close') splitClose(i);
}
/** The rows of the tab's menu about the split view (cpTabMenu, 91-ctx-plain.ts). */
function splitRows(i: number): CtxRow[] {
  const tabs = S.tabs || [], t = tabs[i], cur = tabs[S.tabIdx];
  if (!t) return [];
  if (t.split) return [
    ...(i === S.tabIdx ? [{ t: 'החלפת הצדדים', ic: 'swap', run: () => splitSwap() }] : []),
    { t: 'הפרדה לשתי לשוניות', ic: 'tab', run: () => splitSeparate(i) },
    { t: 'סגירת החלק שבצד', ic: 'close', run: () => splitClose(i) },
  ];
  const rows: CtxRow[] = [{ t: 'תצוגה מפוצלת עם לשונית חדשה', ic: 'split', run: () => splitNew(i) }];
  if (i !== S.tabIdx && cur && !cur.split) rows.push({ t: 'הצגה לצד הלשונית הנוכחית', ic: 'split', run: () => splitJoin(i) });
  return rows;
}

/* ---------- the pane ---------- */

/** The pane shows another tab's pane (the window moved to another tab with a pane). */
function splitShow(t: Reader.Tab): void {
  S.tabs = [t]; S.tabIdx = 0; SPLITC.sid = t.sid || '';
  ST.hl = null; go(t.params || {});
}
/** A place opened in the pane from the window (the library's list). */
function splitGo(p: Reader.Place): void { ST.hl = null; go(splitCopy(p)); }
/** A save in the pane (SAVE.write, 55-desks.js): what it changed goes to the window, and the window saves. */
function splitSave(): boolean {
  if (!WIN.splitReady) return true;   // a save while the page still loads: nothing of the pane's own yet
  const host = splitHost(); if (!host || SPLIT.busy) return true;
  SPLIT.busy = true;
  try {
    const mine = splitRec(S), its = splitRec(host.s());
    for (const k of Object.keys(mine)) {
      if (SPLIT_OWN.has(k)) continue;
      const j = JSON.stringify(mine[k]);
      if (j === undefined || SPLITC.snap.get(k) === j) continue;
      SPLITC.snap.set(k, j); its[k] = JSON.parse(j);
    }
    const t = (S.tabs || [])[0];
    if (t) { t.sid = SPLITC.sid; host.paneSaved(splitCopy(t)); }
  } finally { SPLIT.busy = false; }
  host.save();
  return true;
}
/** The pane's button: swap the sides, make it a tab of its own, close it. */
function splitPaneMenu(b: HTMLElement): void {
  const host = splitHost(); if (!host) return;
  const r = b.getBoundingClientRect();
  cpShow(r.left, r.bottom + 4, [
    { t: 'החלפת הצדדים', ic: 'swap', run: () => host.act('swap') },
    { t: 'פתיחה כלשונית נפרדת', ic: 'tab', run: () => host.act('separate') },
    '-',
    { t: 'סגירת החלק הזה', ic: 'close', run: () => host.act('close') },
  ]);
}
if (WIN.split) {
  document.body.classList.add('splitpane');
  const host = splitHost(), t = host && host.tabNow();
  S.tabs = [t ? splitCopy(t) : { params: {} }]; S.tabIdx = 0; SPLITC.sid = (t && t.sid) || '';
  const rec = splitRec(S);
  for (const k of Object.keys(rec)) { const j = JSON.stringify(rec[k]); if (j !== undefined && !SPLIT_OWN.has(k)) SPLITC.snap.set(k, j); }
  const b = document.createElement('button');
  b.className = 'nvb'; b.id = 'nvSplit'; b.title = 'התצוגה המפוצלת'; b.innerHTML = ICON('split');
  b.onclick = () => splitPaneMenu(b);
  const nav = $('#navrow'); if (nav) nav.append(b);
  WIN.splitReady = true;
}
