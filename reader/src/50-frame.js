/* =====================================================================
   המסגרת (דצמבר 2026): חלון אחד, שלוש שורות.
   1. השורה העליונה: ספרייה, חיפוש, ספרי יסוד, שולחנות עבודה … כלים, הגדרות, כפתורי החלון.
   2. מתחתיה, מימין: חלונית צד (ספרייה או חיפוש, אחת בכל פעם) מהשורה העליונה ועד למטה;
      לצדה הלשוניות של הספרים, כך שהספר בתוך התוכנה ולא התוכנה בתוך הספר.
   3. בכל לשונית: אחורה / קדימה, והנתיב של הספר בספרייה (כמו בסייר הקבצים), כשבשלב האחרון
      (ובספרי יסוד גם בזה שלפניו) החצים של הקודם והבא.
   הסגנון ב־reader/frame.css (נטען אחרון).
   ===================================================================== */
Object.assign(ICONS, {
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  pin: '<path d="M9 4h6l-1 6 4 3v2H6v-2l4-3z" fill="currentColor"/><path d="M12 15v6"/>',
  pinOff: '<path d="M9 4h6l-1 6 4 3v2H6v-2l4-3z"/><path d="M12 15v6"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  desks: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M7 20h10M12 16v4"/>',
  base: '<path d="M4 19V6a2 2 0 0 1 2-2h12v15"/><path d="M4 19a2 2 0 0 0 2 2h12v-4H6a2 2 0 0 0-2 2z"/><path d="M9 8h5M9 11h5"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  fwd: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  sep: '<path d="m14 6-6 6 6 6"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
});
// the frame's own settings (kept with all the others)
for (const [k, v] of Object.entries({ side: 'lib', sidePin: true, sideW: 320, sideView: 'tree', bookNewTab: true, pageW: 'full', pageCm: 21, favs: [] })) if (S[k] === undefined) S[k] = v;

const FRAME = { T: DESK.T || null, picked: 0 };

/* ---------- the top row ---------- */
(function(){
  const top = $('#top');
  // the old buttons stay in the page (other parts call them), out of sight
  const hold = document.createElement('div'); hold.id = 'oldTop'; hold.hidden = true; document.body.appendChild(hold);
  [...top.children].forEach(el => { if (el.id !== 'logo' && el.id !== 'winctl') hold.appendChild(el); });
  const b = (id, ic, t, tip) => `<button class="tb2" id="${id}" title="${tip || t}">${ICON(ic)}<span>${t}</span></button>`;
  const html = b('tbLib', 'library', 'ספרייה', 'רשימת הספרים (לחיצה כפולה: הספרייה המורחבת בלשונית חדשה)') + b('tbSearch', 'search', 'חיפוש', 'חיפוש בספרים (לחיצה כפולה: החלון המתקדם)') + b('tbBase', 'base', 'ספרי יסוד')
    + `<button class="tb2" id="tbDesk" title="שולחנות עבודה">${ICON('desks')}<span id="tbDeskName">שולחנות עבודה</span>${ICON('chev', 'chv')}</button>`
    + '<div id="topgrow"></div>' + b('tbTools', 'tools', 'כלים') + b('tbSet', 'settings', 'הגדרות');
  const logo = $('#logo');
  logo.insertAdjacentHTML('afterend', html);
  logo.title = '';
  // the window moves by the empty part of the row
  if (FRAME.T) {
    const w = cmd => FRAME.T.invoke('plugin:window|' + cmd, { label: 'main' });
    const g = $('#topgrow');
    g.addEventListener('mousedown', e => { if (e.button === 0 && e.detail === 1) w('start_dragging').catch(() => {}); });
    g.addEventListener('dblclick', () => w('toggle_maximize').catch(() => {}));
  }
})();

/* ---------- the side panel and the stage ---------- */
(function(){
  const wrap = $('#wrap'), lib = $('#lib'), main = $('#main');
  const side = document.createElement('aside'); side.id = 'side';
  side.innerHTML = `<div class="sidehead" id="libTop">
      <div class="sideseg" role="tablist">
        <button data-sv="tree" role="tab">${ICON('library')}<span>ספרים</span></button>
        <button data-sv="hist" role="tab">${ICON('history')}<span>היסטוריה</span></button>
        <button data-sv="fav" role="tab">${ICON('star')}<span>מועדפים</span></button>
      </div>
      <button class="sidebtn" id="sidePin"></button>
    </div>
    <div id="sideList" hidden></div>
    <div id="srchPane" hidden></div>
    <div id="sideGrip" title="גרירה לשינוי הרוחב"></div>`;
  wrap.insertBefore(side, lib);
  side.insertBefore(lib, $('#sideList'));
  const stage = document.createElement('div'); stage.id = 'stage';
  const nav = document.createElement('div'); nav.id = 'navrow';
  nav.innerHTML = `<button class="nvb" id="nvBack" title="אחורה (Alt+→)">${ICON('back')}</button><button class="nvb" id="nvFwd" title="קדימה (Alt+←)">${ICON('fwd')}</button><div id="crumbs2"></div><span class="grow"></span><div id="nvTools"></div>`;
  wrap.insertBefore(stage, main);
  stage.append($('#tabs'), nav, main);
  $('#nvBack').onclick = () => history.back();
  $('#nvFwd').onclick = () => history.forward();
  // the width, by dragging the inner edge (never to nothing)
  const grip = $('#sideGrip');
  grip.addEventListener('pointerdown', e => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId); document.body.classList.add('resizing');
    const x0 = e.clientX, w0 = side.getBoundingClientRect().width;
    const mv = ev => { S.sideW = Math.round(Math.max(220, Math.min(window.innerWidth * 0.6, w0 + (x0 - ev.clientX)))); frameApply(); };
    const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); document.body.classList.remove('resizing'); save(); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up);
  });
  grip.ondblclick = () => { S.sideW = 320; frameApply(); save(); };
  $$('#libTop [data-sv]').forEach(x => x.onclick = () => { S.sideView = x.dataset.sv; save(); sideDraw(); });
  $('#sidePin').onclick = () => { S.sidePin = !S.sidePin; save(); frameApply(); };
  // a floating (not pinned) panel closes when the page is clicked
  document.addEventListener('mousedown', e => {
    if (S.sidePin || !S.side || e.target.closest('#side,#top,#ctx,#tip,.k5pop,#panel,#okSet')) return;
    S.side = null; save(); frameApply();
  });
})();

function frameApply(){
  const side = $('#side'); if (!side) return;
  const open = S.side === 'lib' || S.side === 'search';
  // a gentle slide in and out, like the settings (the contents stay while it slides out)
  const was = document.body.classList.contains('side-open');
  if (was !== open && S.sidePin) sideFreeze(open ? 240 : 200);
  if (was && !open) { const fl = document.body.classList.contains('side-float'); document.body.classList.add(fl ? 'side-closing-float' : 'side-closing'); clearTimeout(frameApply.t); frameApply.t = setTimeout(() => document.body.classList.remove('side-closing', 'side-closing-float'), 200); }
  if (open) { clearTimeout(frameApply.t); document.body.classList.remove('side-closing', 'side-closing-float'); if (!was) { document.body.classList.add('side-opening'); setTimeout(() => document.body.classList.remove('side-opening'), 240); } }
  document.body.classList.toggle('side-open', open);
  document.body.classList.toggle('side-float', open && !S.sidePin);
  document.documentElement.style.setProperty('--sideW', (S.sideW || 320) + 'px');
  // switching between the library and the search: the new panel slides in over the old one, so it is clear a new panel opened
  const swap = was && open && frameApply.last && S.side !== frameApply.last && !document.body.classList.contains('side-opening');
  const SWEL = ['#libTop', '#lib', '#sideList', '#srchPane'];
  const olds = swap ? SWEL.map(q => $(q)).filter(e => e && e.offsetParent !== null).map(e => [e, e.offsetTop, e.offsetHeight]) : [];
  const v = S.side || frameApply.last; if (S.side) frameApply.last = S.side;
  $('#lib').classList.toggle('hidden', v !== 'lib' || S.sideView !== 'tree');
  $('#libTop').hidden = v !== 'lib';
  $('#sideList').hidden = v !== 'lib' || S.sideView === 'tree';
  $('#srchPane').hidden = v !== 'search';
  if (swap) sideSwapAnim(olds, SWEL.map(q => $(q)).filter(e => e && e.offsetParent !== null && !olds.some(o => o[0] === e)));
  $('#tbLib').classList.toggle('on', S.side === 'lib');
  $('#tbSearch').classList.toggle('on', S.side === 'search');
  $$('#libTop [data-sv]').forEach(x => { x.classList.toggle('on', x.dataset.sv === S.sideView); x.setAttribute('aria-selected', x.dataset.sv === S.sideView); });
  const pin = $('#sidePin'); pin.innerHTML = ICON(S.sidePin ? 'pin' : 'pinOff'); pin.classList.toggle('on', !!S.sidePin);
  pin.title = S.sidePin ? 'החלונית נעוצה: היא נשארת פתוחה כשבוחרים ספר. לחיצה משחררת' : 'החלונית לא נעוצה: היא נסגרת כשבוחרים ספר. לחיצה נועצת';
  const k5 = $('#navrow'); if (k5) document.documentElement.style.setProperty('--k5off', Math.round(k5.getBoundingClientRect().bottom + 6) + 'px');
}
/** The cover animation of a panel switch: the old contents stay under, the new ones slide in over them from the outer edge. */
/* While the pinned panel slides, the page keeps its width and only moves with the panel: a view whose layout is
   heavy (the view of many texts with dozens of commentaries: some 250 ms to lay out at a new width) is laid out once
   at its new width when the slide ends, not again in every frame of it. A PDF lays its pages out by itself. */
function sideFreeze(ms){
  const c = $('#content'); if (!c || $('#pdfv')) return;
  clearTimeout(sideFreeze.t);
  if (!sideFreeze.on) { c.style.width = c.getBoundingClientRect().width + 'px'; c.style.flex = 'none'; document.body.classList.add('side-anim'); sideFreeze.on = c; }
  sideFreeze.t = setTimeout(() => { const f = sideFreeze.on; sideFreeze.on = null; document.body.classList.remove('side-anim'); if (f) { f.style.width = ''; f.style.flex = ''; } }, ms + 20);
}
function sideSwapAnim(olds, news){
  clearTimeout(sideSwapAnim.t); sideSwapEnd();
  olds.forEach(([e, top, h]) => { e.classList.add('sw-old'); e.classList.remove('hidden'); e.hidden = false; e.style.top = top + 'px'; e.style.height = h + 'px'; });
  news.forEach(e => e.classList.add('sw-new'));
  document.body.classList.add('side-swap');
  sideSwapAnim.olds = olds.map(o => o[0]);
  sideSwapAnim.t = setTimeout(() => { sideSwapEnd(); frameApply(); }, 240);
}
function sideSwapEnd(){
  document.body.classList.remove('side-swap');
  (sideSwapAnim.olds || []).forEach(e => { e.classList.remove('sw-old'); e.style.top = e.style.height = ''; });
  $$('#side .sw-new').forEach(e => e.classList.remove('sw-new'));
  sideSwapAnim.olds = [];
}
function sideToggle(which){
  // with the settings open, ספרייה / חיפוש close them and show the panel (never close it)
  const fromSet = document.body.classList.contains('set-open');
  if (fromSet) setClose();
  S.side = S.side === which && !fromSet ? null : which; save(); frameApply();
  if (S.side === 'lib' && S.sideView === 'tree') setTimeout(() => { const c = $('#tree .tn.cur'); if (c) c.scrollIntoView({ block: 'nearest' }); }, 0);
  if (S.side === 'search') srchPaneShow();
}
// ספרייה: one click opens or closes the list; a quick double click opens the large library in a new tab (the list stays as it was)
{
  let before = null, t0 = 0;
  $('#tbLib').onclick = () => { const now = performance.now(); if (now - t0 > 450) before = S.side; t0 = now; sideToggle('lib'); };
  $('#tbLib').ondblclick = () => { S.side = before; save(); frameApply(); openInNewTab({ libx: 1 }); };
}
// חיפוש: one click opens or closes the panel; a double click opens the advanced window (95-search-adv.ts), the panel open for its results
$('#tbSearch').onclick = () => sideToggle('search');
$('#tbSearch').ondblclick = () => { if (S.side !== 'search') sideToggle('search'); advOpen(); };
$('#tbBase').onclick = () => LIB.ready ? basePanel() : toast('יש לפתוח ספרייה קודם');
$('#tbTools').onclick = () => calcOpen();
$('#tbSet').onclick = () => document.body.classList.contains('set-open') ? setClose() : openSettings();
// S.libOpen (the old list switch) follows the panel
Object.defineProperty(S, 'libOpen', { get(){ return S.side === 'lib'; }, set(v){ if (v) S.side = 'lib'; else if (S.side === 'lib') S.side = null; }, enumerable: false, configurable: true });

/* ---------- opening a book: in a new tab, unless the setting says otherwise ---------- */
/** @param {Reader.Place} params @param {MouseEvent} [ev] @param {Reader.View['hl']} [hl] the words to mark (a search result) */
function openBook(params, ev, hl){
  ST.hl = hl || null;
  const cur = parseHash();
  if ((ev && (ev.ctrlKey || ev.metaKey)) || (S.bookNewTab !== false && cur.p && cur.p !== params.p)) openInNewTab(params, hl);
  else go(params);
  if (!S.sidePin && S.side) { S.side = null; save(); frameApply(); }
}
{
  const tree = $('#tree'), click0 = tree.onclick;
  tree.onclick = e => {
    const fl = e.target.closest('[data-file]');
    if (fl && !e.target.closest('[data-dir]')) { const f = LIB.files[+fl.dataset.file]; if (f && f.supported) { openBook({ p: f.path }, e); return; } }
    click0.call(tree, e);
  };
  // the long line beside an open folder's books closes it (the owner's wish: no scrolling back up to its name); the
  // line is wider to the touch than it looks (frame.css, .kids::before), and the folder's name comes back into view
  tree.addEventListener('click', e => {
    const k = e.target;
    if (!(k instanceof HTMLElement) || !k.classList.contains('kids')) return;
    const r = k.getBoundingClientRect(), edge = getComputedStyle(k).direction === 'rtl' ? r.right : r.left;
    if (Math.abs(e.clientX - edge) > 8) return;
    const row = k.previousElementSibling;
    if (!row || !row.matches('.tn.dir')) return;
    e.stopImmediatePropagation(); e.preventDefault();
    row.click();
    const again = row.isConnected ? row : tree.querySelector(`.tn.dir[data-dir="${CSS.escape(row.dataset.dir || '')}"]`);
    if (again) again.scrollIntoView({ block: 'nearest' });
  }, true);
}

/* ---------- history and favourites in the library panel ---------- */
/** @param {Reader.Book} f */
function isFav(f){ return !!f && (S.favs || []).includes(f.path); }
/** @param {Reader.Book} f */
function favToggle(f){ if (!f) return; S.favs = S.favs || []; const i = S.favs.indexOf(f.path); if (i >= 0) S.favs.splice(i, 1); else S.favs.unshift(f.path); save(); sideDraw(); navStar(); toast(i >= 0 ? 'הוסר מהמועדפים' : 'נוסף למועדפים'); }
function whenText(t){
  if (!t) return '';
  const d = new Date(t), now = new Date(), day = 864e5;
  const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const hm = d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  if (t >= d0) return 'היום ' + hm;
  if (t >= d0 - day) return 'אתמול ' + hm;
  return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
}
function sideDraw(){
  frameApply();
  const box = $('#sideList'); if (!box || S.side !== 'lib' || S.sideView === 'tree') return;
  const row = (i, t, sub, when, act) => `<div class="slrow" data-i="${i}"><div class="slt"><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>${when ? `<span class="slw">${esc(when)}</span>` : ''}${act || ''}</div>`;
  if (S.sideView === 'hist') {
    const hi = S.history || [];
    box.innerHTML = (hi.length ? hi.map((h, i) => row(i, h.title, h.label, whenText(h.t))).join('') + `<button class="sllink" id="slClr">${ICON('trash')}ניקוי ההיסטוריה</button>` : `<div class="slempty">${ICON('history')}<span>הספרים שתפתחו יופיעו כאן</span></div>`);
    $$('.slrow', box).forEach(r => r.onclick = ev => openBook(hi[+r.dataset.i].params, ev));
    if ($('#slClr')) $('#slClr').onclick = () => { S.history = []; save(); sideDraw(); };
    return;
  }
  // favourites: whole books (star), then bookmarks of places (bookmark)
  const favs = (S.favs || []).map(p => LIB.byPath.get(p)).filter(Boolean), bm = S.bookmarks || [];
  const del = (k, i, t) => `<button class="sldel" data-${k}="${i}" title="${t}">${ICON('close')}</button>`;
  box.innerHTML = `<div class="slh">${ICON('star')}ספרים</div>${favs.length ? favs.map((f, i) => row('f' + i, f.title, (f.dirs || []).filter(d => d !== PACKS.root).slice(-2).join(' › '), '', del('df', i, 'הסרה מהמועדפים'))).join('') : '<div class="slnone">לחיצה על הכוכב שבשורת הספר מוסיפה אותו לכאן</div>'}
    <div class="slh">${ICON('bookmark')}סימניות</div>${bm.length ? bm.map((x, i) => row('b' + i, x.title, x.label, whenText(x.t), del('db', i, 'מחיקת הסימניה'))).join('') : '<div class="slnone">סימניה למקום בספר: לחיצה ימנית על הטקסט ← הוספת סימניה</div>'}`;
  $$('.slrow', box).forEach(r => r.onclick = ev => {
    if (ev.target.closest('.sldel')) return;
    const k = r.dataset.i;
    if (k[0] === 'f') openBook({ p: favs[+k.slice(1)].path }, ev); else openBook(bm[+k.slice(1)].params, ev);
  });
  $$('[data-df]', box).forEach(x => x.onclick = () => favToggle(favs[+x.dataset.df]));
  $$('[data-db]', box).forEach(x => x.onclick = () => { S.bookmarks.splice(+x.dataset.db, 1); save(); sideDraw(); });
}

/* ---------- the library's tree, as a path (for the navigation row) ---------- */
// the steps of a book's place in the library's own list (libTrail, 61-own-sections.js, puts the user's books in their section)
/** @param {Reader.Book} f */
function libTrailRaw(f){
  if (!f) return [];
  const packRoot = PACKS.root;
  if (f.pack || (S.treeMode || 'cat') !== 'cat') {
    const out = []; f.dirs.forEach((d, i) => { if (i === 0 && d === packRoot) return; out.push({ label: d, key: f.dirs.slice(0, i + 1).join('/') }); });
    return out;
  }
  const c = categoryOf(f); if (c === MACHON) return f.dirs.map((d, i) => ({ label: d, key: f.dirs.slice(0, i + 1).join('/') }));
  const out = [{ label: c, key: 'cat:' + c }];
  const kids = libKids('cat:' + c);
  const sb = catSubOf(f, c);
  if (kids.dirs.some(d => d.key === 'cat:' + c + '/' + sb)) out.push({ label: sb || 'שונות', key: 'cat:' + c + '/' + sb });
  return out;
}
/* What lies under a step of the list, as the user sees it: {dirs: [{label, key}], files: [f]}; '' = the top of the list.
   Its layers, each in its own file: libKidsRaw (below: the packs' tree and the fixed sections of the user's folders),
   libKidsOwn (61-own-sections.js: the user's books inside the library's sections), libKidsU (61-settings-moved.js: the
   user's own order and מאגרים); here what the user hid is left out, and the top sections stand in his order. */
function libKids(key){
  const r = libKidsU(key);
  if (!key) return topSecOn() && (S.treeMode || 'cat') === 'cat' ? { dirs: topSecSort(r.dirs), files: r.files } : r;
  if (!(S.libUser.hide || []).length) return r;
  return { dirs: r.dirs.filter(d => !libUserHidden(d.key)), files: r.files };
}
/* the books of the user's own places in the list of now. Beside the packs' tens of thousands they are few, and the
   lists ask about them again and again (a section's own folder, the sections that have one): kept for the list
   they were taken from, so no question about them walks the whole library */
const OWNB = { of: /** @type {Reader.Book[] | null} */ (null), list: /** @type {Reader.Book[]} */ ([]) };
/** @returns {Reader.Book[]} */
function ownBooks(){
  if (OWNB.of !== LIB.files) { OWNB.of = LIB.files; OWNB.list = LIB.files.filter(f => !f.pack); }
  return OWNB.list;
}
function libKidsRaw(key){
  // libShown: the pools the user chose to show (הגדרות ← ספרייה ← מאגרים, 61-settings-moved.js)
  // edHidden: one row for the editions of a book (84-editions.js)
  const sup = f => f.supported && libShown(f) && !edHidden(f);
  const packRoot = PACKS.root;
  const node = p => { let n = LIB.tree; if (!n) return null; for (const d of p.split('/')) { n = n.dirs.get(d); if (!n) return null; } return n; };
  // a folder is listed when a book is shown somewhere in it: the first one found answers (counting every book of
  // every folder below, at each level again, was a second of work for one walk over a library of 40,000 books)
  const any = n => { for (const f of n.files) if (sup(f)) return true; for (const d of n.dirs.values()) if (any(d)) return true; return false; };
  const dirKids = n => ({ dirs: [...n.dirs.values()].filter(any).sort(treeDirCmp).map(d => ({ label: d.name, key: d.path })), files: n.files.filter(sup).sort(treeFileCmp) });
  const cat = (S.treeMode || 'cat') === 'cat';
  if (!key) {
    if (!cat) return LIB.tree ? dirKids(LIB.tree) : { dirs: [], files: [] };
    const out = { dirs: [], files: [] };
    const pr = packRoot && node(packRoot); if (pr) out.dirs.push(...dirKids(pr).dirs);
    const have = new Set(ownBooks().filter(sup).map(categoryOf));
    for (const c of catOrder()) if (!c.hidden && have.has(c.name)) out.dirs.push({ label: c.name, key: c.name === MACHON ? MACHON : 'cat:' + c.name });
    return out;
  }
  if (key.startsWith('cat:')) {
    const [c, sb] = key.slice(4).split('/');
    const fs = ownBooks().filter(f => sup(f) && categoryOf(f) === c);
    const by = new Map(); for (const f of fs) { const s = catSubOf(f, c); if (!by.has(s)) by.set(s, []); by.get(s).push(f); }
    const ord = (a, b) => chronoKey(a) - chronoKey(b) || a.name.localeCompare(b.name, 'he', { numeric: true });
    if (sb !== undefined) return { dirs: [], files: (by.get(sb) || []).sort(ord) };
    const subs = [...by.keys()].sort((a, b) => { const ia = SUB_ORDER.indexOf(a), ib = SUB_ORDER.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'he'); });
    const out = { dirs: [], files: [] };
    for (const s of subs) { const arr = by.get(s); if (subs.length > 1 && arr.length > 1) out.dirs.push({ label: s || 'שונות', key: 'cat:' + c + '/' + s }); else out.files.push(...arr.sort(ord)); }
    return out;
  }
  const n = node(key); return n ? dirKids(n) : { dirs: [], files: [] };
}

/* the keys (L = the library with its filter, and the rest) are in 80-shortcuts.js; there is no quick-open box and no go-to box any more */
// the settings button shows whether the settings are open
new MutationObserver(() => $('#tbSet').classList.toggle('on', document.body.classList.contains('set-open'))).observe(document.body, { attributes: true, attributeFilter: ['class'] });

/* כלים: a short menu under the button (the notebook is here now) */
Object.assign(ICONS, {
  dups: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M8 15h2M12 15h2M16 11v4"/>',
  abc: '<path d="M4 19 8 5l4 14M5.5 14h5M14 12h3.5a2.5 2.5 0 0 1 0 5H14V7h3a2.5 2.5 0 0 1 0 5"/>',
});
document.addEventListener('mousedown', e => { const p = $('#toolsPop'); if (p && !e.target.closest('#toolsPop,#tbTools')) p.remove(); });
document.addEventListener('keydown', e => { const p = $('#toolsPop'); if (e.key === 'Escape' && p) p.remove(); }, true);

// the library filter: an X that clears it; beside the library's settings, a button that returns the list to its first view
{
  const inp = $('#libfilter');
  if (inp && !$('#libClr')) {
    const w = document.createElement('div'); w.className = 'libfw'; inp.before(w); w.appendChild(inp);
    // the X shows only while the box has text: by the style alone (`:placeholder-shown`, frame.css), so whoever
    // empties or fills the box needs to say nothing (a timer once checked it every 0.7 s for as long as the program ran)
    w.insertAdjacentHTML('beforeend', `<button id="libClr" class="libclr" title="ניקוי">${ICON('close')}</button>`);
    $('#libClr').onclick = () => { inp.value = ''; drawTree(); inp.focus(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Escape' && inp.value) { e.stopPropagation(); $('#libClr').click(); } });
  }
  const lc = $('#libCats');
  if (lc && !$('#libReset')) {
    lc.insertAdjacentHTML('afterend', `<button class="pbtn" id="libReset" title="צמצום: סגירת כל התיקיות">${ICON('collapse')}</button>`);
    $('#libReset').onclick = () => {
      openDirs.clear(); localStorage.setItem('ok-open', '[]');
      if (inp) inp.value = '';
      drawTree(); const t = $('#tree'); if (t) t.scrollTop = 0;
    };
  }
}

// the library is shown only by its sections (the owner removed the folder view, Dec 2026): no choice of view
S.treeMode = 'cat';

// (a fix) "מקור ותרגום" was once saved as the default view of a whole corpus, so every book of it opened empty
if (S.mode) for (const k of Object.keys(S.mode)) if (S.mode[k] === 'par' || S.mode[k] === 'syn') delete S.mode[k]; else if (S.mode[k] === 'mgv') S.mode[k] = 'mg'; else if (S.mode[k] === 'verse') S.mode[k] = 'one';
