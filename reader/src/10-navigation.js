/* =====================================================================
   ניווט: לשוניות, פירורי לחם, ספר קודם/הבא, ניווט בטבלה, קיצורים
   ===================================================================== */
/* A tab that is neither a book nor a page of the library but a tool with a page of its own (ירוץ קורא, the calendar, the
   Temple model …). Each such tool adds itself here from its own file, and the tabs, the row under them and the home
   page's function serve it by this list — no tool replaces a function of theirs:
     key      its word in the place (#yk=1)
     show()   draws it (called by renderHome when the place is its own)
     leave()  the place shown is another's (called by route and by renderHome): hide or remove what it keeps outside #view
     title()  the name of its tab
     crumb()  what the row under the tabs says, when that is not the tab's name
     tabsDrawn()  after the tabs were drawn (a tool that keeps a frame alive learns here that its tab was closed) */
/** @type {Reader.TabView[]} */
const TABVIEWS = [];
// the tool whose place this is (the one added last, if a place ever names two)
function tabViewOf(p){ for (let i = TABVIEWS.length - 1; i >= 0; i--) if (p && p[TABVIEWS[i].key]) return TABVIEWS[i]; return null; }
// the name of a tab at a place
function tabTitle(p){
  const v = tabViewOf(p); if (v) return v.title();
  if (p.search) return 'חיפוש'; if (p.guide) return 'מדריך';
  if (p.p) { const f = LIB.byPath.get(p.p); if (!f) return 'בית'; const b = CACHE.get(f.id); const u = b && b.units[+p.u || 0]; return f.title + (u && u.title ? ' ' + u.title : ''); }
  return p.fpv ? p.fpv.split(/[\\/]/).pop() : p.libx || p.sec ? 'הספרייה' : 'דף הבית';
}
const tabUnnamed = t => !t.title || t.title === 'בית' || t.title === 'דף הבית';
/* The tab shown takes the place shown: its place and name are written anew (a new object), its way back and forward
   (59-tabs.js) stay with it and the place it left is one step back, and the row under the tabs says where it is. */
function syncTab(){
  const i = S.tabIdx, old = S.tabs && S.tabs[i];
  S.tabs = S.tabs && S.tabs.length ? S.tabs : [{ params: {} }];
  if (S.tabIdx == null || S.tabIdx >= S.tabs.length) S.tabIdx = 0;
  const p = parseHash();
  /** @type {{ params: object, title: string, back?: object[], fwd?: object[], view?: { key: string }, pin?: boolean, color?: string, pz?: string | number, pzb?: string, pl?: Reader.PdfLay, fs?: number, cfs?: number, split?: Reader.Tab, hl?: Reader.View['hl'], find?: Reader.Tab['find'] }} */
  const t = S.tabs[S.tabIdx] = { params: p, title: tabTitle(p) };
  if (ST.hl && ST.hl.path === p.p) t.hl = ST.hl;   // the words of a search result shown, marked again when the tab is shown again (86-tab-place.js)
  if (S.tabIdx === i) {
    tabAnimMoved(old, t);   // (59-tabs-anim.ts)
    t.back = old && Array.isArray(old.back) ? old.back : []; t.fwd = old && Array.isArray(old.fwd) ? old.fwd : [];
    if (old && old.pin) t.pin = true; if (old && old.color) t.color = old.color;   // its pin and colour (59-tabs-more.ts)
    if (old && old.pz) { t.pz = old.pz; if (old.pzb) t.pzb = old.pzb; }   // its own size of a PDF's pages (36-pdf-viewer.js)
    if (old && old.pl) t.pl = old.pl;   // and how its pages are laid out
    if (old && old.fs) t.fs = old.fs; if (old && old.cfs) t.cfs = old.cfs;   // its own size of letters (81-book-view.js)
    if (old && old.split) t.split = old.split;   // and the place beside it (57-split-view.ts)
    if (old && old.find) t.find = old.find; fbTabMoved(old, t);   // and its own Ctrl+F (94-find-bar.ts)
    const prev = old && old.params;
    if (prev && tabPlaceKey(prev) !== tabPlaceKey(p)) { t.back.push(prev); if (t.back.length > TABH.max) t.back.splice(0, t.back.length - TABH.max); t.fwd.length = 0; }
  }
  save(); drawTabs();
  // the row under the tabs (51-navrow.js): a book keeps its breadcrumb, every other place has one plain step
  if (ST.bookId == null) navPlain();
  else if (!NAV.f || NAV.f.id !== ST.bookId) { const f = LIB.files[ST.bookId]; if (f) { navCrumbs(f, null); $('#nvTools').innerHTML = ''; } }
  navArrows();
  eshTanakhApply();                // the Bible of אשכולות has its own font while it is shown (85-eshkolot-tanakh.ts)
  bookFsApply();   // every book shown (and every other page) gets its own size of letters (81-book-view.js)
  // the tab shown, and its spot (86-tab-place.js), are that tab still; a place opened inside the tab is a new spot,
  // and the old one is not kept for it
  if (old) { if (TABV.t === old) TABV.t = t; if (old.view) t.view = old.view; }
  if (!TABV.t) TABV.t = t;
  if (t.view && t.view.key !== tabPlaceKey(p)) delete t.view;
  if (ST.mode === 'pdf' && $('#pdfv') && ST.bookId != null) pdfNavTools(LIB.files[ST.bookId]);   // (36-pdf-viewer.js)
  if (!WIN.split) splitSync();     // the place beside it, when the tab has one (57-split-view.ts)
}
function drawTabs(){
  // a tab not shown yet (several opened at once) has its own name, not the home's: a tool's, a book's, a file's
  for (const t of S.tabs || []) {
    if (!t || !t.params) continue;
    const v = tabViewOf(t.params), pr = t.params;
    if (v) { if (tabUnnamed(t)) t.title = v.title(); }
    else if (!t.title) { if (pr.p) t.title = tabTitle(pr); else if (pr.fpv) t.title = String(pr.fpv).split(/[\\/]/).pop(); }
  }
  tabsPinFirst();   // the pinned tabs stand first (59-tabs-more.ts)
  const el = $('#tabs');
  tabsAnimBefore(el);   // a tab that opens or closes moves softly (59-tabs-anim.ts)
  el.innerHTML = (S.tabs || []).map((t, i) => tabHtml(t, i)).join('')   // (59-tabs-more.ts)
    + `<span class="tab add" id="tabAdd" title="לשונית חדשה">${ICON('plus')}</span>`;
  $$('.tab[data-t]', el).forEach(t => t.onclick = ev => { if (ev.target.dataset.close || tabDragged()) return; S.tabIdx = +t.dataset.t; save(); const pr = S.tabs[S.tabIdx].params || {}; ST.hl = null; go(pr); });
  $$('[data-close]', el).forEach(x => x.onclick = ev => { ev.stopPropagation(); tabClose(+x.dataset.close); });
  $('#tabAdd').onclick = () => openInNewTab({});
  // closing keeps the widths while the mouse is on the tabs row (59-tabs.js)
  if (TABH.w) $$('.tab[data-t]', el).forEach(tb => { tb.style.flex = `0 0 ${TABH.w}px`; });
  el.style.paddingInlineStart = TABH.pad ? (12 + TABH.pad) + 'px' : '';
  tabsAnimAfter(el);
  navArrows();
  for (const v of TABVIEWS) if (v.tabsDrawn) v.tabsDrawn();
}
/** Closes tab i (its close button, Ctrl+W, the tab's menu), kept while the program runs so it can be opened
 *  again (80-shortcuts.js); the last one closed leaves a new home tab in its place. @param {number} i */
function tabClose(i){
  const t = (S.tabs || [])[i]; if (!t) return;
  keysKeepTab(t);
  S.tabs.splice(i, 1); if (!S.tabs.length) S.tabs = [{ params: {} }]; if (S.tabIdx >= i) S.tabIdx = Math.max(0, S.tabIdx - 1); save(); go(S.tabs[S.tabIdx].params || {});
}
/** @param {Reader.Place} params @param {Reader.View['hl']} [hl] the words to mark in it (a search result) */
function openInNewTab(params, hl){
  const host = splitHost(); if (host) { host.newTab(params); return; }   // in the split view's pane: a tab of the window (57-split-view.ts)
  S.tabs = S.tabs || []; S.tabs.push({ params, title: '' }); S.tabIdx = S.tabs.length - 1; save(); ST.hl = hl || null; go(params); }
/** @param {Reader.Book} f */
function siblingsOf(f){
  if (TANAKH_N.has(norm(f.name)) && f.role == null) return TANAKH.map(n => LIB.keyMap.get(norm(n))).filter(id => id != null).map(id => LIB.files[id]);
  const i = MAS_N.indexOf(norm(f.name));
  if (i >= 0 && f.coll) return LIB.files.filter(x => x.supported && x.coll === f.coll && x.role == null && x.dirs.slice(0, 2).join('/') === f.dirs.slice(0, 2).join('/') && MAS_N.includes(norm(x.name))).sort((a, b) => MAS_N.indexOf(norm(a.name)) - MAS_N.indexOf(norm(b.name)));
  return LIB.files.filter(x => x.supported && x.dirs.join('/') === f.dirs.join('/')).sort((a, b) => a.name.localeCompare(b.name, 'he', { numeric: true }));
}
function stepBook(d){ const f = LIB.files[ST.bookId]; if (!f) return; const sib = siblingsOf(f); const i = sib.findIndex(x => x.id === f.id); const n = sib[i + d]; if (n) { ST.hl = null; go({ p: n.path, m: ST.mode }); } else toast(d > 0 ? 'זה הספר האחרון בסדרה' : 'זה הספר הראשון בסדרה'); }
/** @param {Reader.Book} f */
function breadcrumbsHtml(f, b){
  const parts = f.dirs.map((d, i) => `<a data-dir="${esc(f.dirs.slice(0, i + 1).join('/'))}">${esc(d)}</a>`);
  const u = b.units[ST.unit];
  return `<div class="crumbs">${parts.join(' › ')} › <a data-book="1">${esc(f.title)}</a>${u && u.title ? ` › <b>${esc(u.title)}</b>` : ''}</div>`;
}
/** @param {Reader.Book} f */
function wireCrumbs(f){
  $$('.crumbs [data-dir]').forEach(a => a.onclick = () => { S.libOpen = true; save(); applySettings(); const p = a.dataset.dir; const segs = p.split('/'); for (let i = 1; i <= segs.length; i++) openDirs.add(segs.slice(0, i).join('/')); localStorage.setItem('ok-open', JSON.stringify([...openDirs])); $('#libfilter').value = ''; drawTree(); const el = $(`.tn[data-dir="${CSS.escape(p)}"]`); if (el) el.scrollIntoView({ block: 'center' }); });
  $$('.crumbs [data-book]').forEach(a => a.onclick = () => go({ p: f.path }));
}

