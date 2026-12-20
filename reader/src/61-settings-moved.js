/* =====================================================================
   כל ההגדרות של התוכנה נמצאות ב"הגדרות" (החלטה יסודית של בעל התוכנה).
   כפתור הגדרות במקום אחר בתוכנה רק פותח את המקום של אותה הגדרה כאן:
   - מאגרים (גלגל השיניים שבחלונית הספרייה)         → ספרייה ← מאגרים
   - קישורים בין ספרים, קישורים ידניים (כלים)          → ספרייה ← קישורים בין ספרים
   - מקומות הספרייה (כשהספרייה פתוחה)                 → ספרייה ← מקומות הספרייה
   - הגדרות חיפוש הקבצים (גלגל השיניים שבחלונית)       → חיפוש בקבצים
   - "בחירה גם לפי פסוק" של ספרי יסוד                   → ספרייה ← ספרי יסוד
   - קיצורי המקלדת (המקש ?)                            → קיצורי מקשים
   ===================================================================== */

SET_REDRAW.add('parAlign'); SET_REDRAW.add('jaArabic');

/** Shows a place in the settings: drawn again if it is the one shown now. */
function setOpenAt(path){
  const p = Array.isArray(path) ? path : [path];
  const same = document.body.classList.contains('set-open') && SETW.cur === p[0] && !SETW.q && SETW.path.join('/') === p.slice(1).join('/');
  if (same) setRedraw(); else openSettings(p);
}

/* ---------- the windows that held settings now open their place here ---------- */
function openCatManager(){ setOpenAt(['lib', 'cats']); }
function openOtzPanel(){ setOpenAt(['lib', 'links']); }
function openLinks(){ setOpenAt(['lib', 'links', 'manual']); }   // the list itself: linksManager (01-core.js)
function openHelp(){ setOpenAt('keys'); }                         // the keys themselves: 80-shortcuts.js

/* ---------- מאגרים: the user's own arrangement of the library, at every level, and the user's own מאגרים ----------
   The library's own tree (the packs' categories, in the order the library's owner set in the order editor,
   and the sections of the user's folders) is always read live, so a change of the library's order shows here
   by itself. Over it the user keeps only exceptions, by the categories' paths:
   - S.topSec = { order: [names], hide: [names] }: the sections at the top of the list (an empty order = the
     library's own order);
   - S.libUser = { hide: [keys], order: { parentKey: [childKeys] } }: categories inside them (a key is a
     category's path in the list, as libKids gives it);
   - S.libSets = [{ id, name, items: [keys or book paths] }]: personal מאגרים, gathered from all the pools, each
     one more section at the top of the list (its books stay in their own places too); LIBSETS.list() for the search;
   - S.libShow = { off: [pool ids] }: the pools not shown in the list (LIBPOOLS, libShown, below).
   A category the library renames or moves loses the user's exception for it, and shows as the library sets it. */
if (!S.topSec || typeof S.topSec !== 'object') {
  // the older manager hid sections of the user's folders in S.cats: those stay hidden, now here
  S.topSec = { order: [], hide: (S.cats || []).filter(c => c.hidden).map(c => c.name) };
  if (S.cats) S.cats.forEach(c => { delete c.hidden; });
}
if (!S.libUser || typeof S.libUser !== 'object') S.libUser = { hide: [], order: {} };
if (!Array.isArray(S.libSets)) S.libSets = [];
const LU = { ver: 0, cver: -1, cache: null, cacheOf: null, open: new Set(), q: '', focus: false, byPath: null, byPathOf: null };
/** Whether the user hid this category (a key from libKids) from the library list. */
function libUserHidden(key){ return !!(S.libUser && S.libUser.hide && S.libUser.hide.length && S.libUser.hide.includes(key)); }
/** The order a pack category takes among its sisters by the user's order (null = the library's own). Its sisters
    share their own order numbers among them, so the books between them stay where the library put them. */
function libUserOrd(path){
  const ord = S.libUser && S.libUser.order; if (!ord || !PACKS.dirOrd) return null;
  if (LU.cacheOf !== PACKS.dirOrd || LU.cver !== LU.ver) {
    LU.cache = new Map(); LU.cacheOf = PACKS.dirOrd; LU.cver = LU.ver;
    for (const list of Object.values(ord)) {
      const ks = (list || []).filter(k => PACKS.dirOrd.has(k));
      const os = ks.map(k => PACKS.dirOrd.get(k) ?? 2147483647).sort((a, b) => a - b);
      // equal numbers (a pack that set no order inside a category) still keep the user's order
      for (let i = 1; i < os.length; i++) if (os[i] <= os[i - 1]) os[i] = os[i - 1] + 0.001;
      ks.forEach((k, i) => LU.cache.set(k, os[i]));
    }
  }
  return LU.cache.has(path) ? LU.cache.get(path) : null;
}
/** items in the user's order of their parent (items: [{ key }]; keys not in the order keep their place after). */
function libUserOrder(parentKey, items){
  const o = S.libUser && S.libUser.order && S.libUser.order[parentKey]; if (!o || !o.length) return items;
  const pos = k => { const i = o.indexOf(k); return i < 0 ? o.length + 1 : i; };
  return items.map((x, i) => ({ x, i })).sort((a, b) => pos(a.x.key) - pos(b.x.key) || a.i - b.i).map(({ x }) => x);
}
const luFileByPath = p => { if (LU.byPathOf !== LIB.files) { LU.byPath = new Map(LIB.files.map(f => [f.path, f])); LU.byPathOf = LIB.files; } return LU.byPath.get(p); };
// the books under one item of a מאגר: a category of the list ('cat:…', a pack's or a folder's path) or one book
function luItemFiles(item){
  if (item.startsWith('cat:')) { const [c, sb] = item.slice(4).split('/'); return LIB.files.filter(f => f.supported && !f.pack && categoryOf(f) === c && (sb === undefined || catSubOf(f, c) === sb)); }
  const f = luFileByPath(item); if (f) return f.supported ? [f] : [];
  const pre = item + '/'; return LIB.files.filter(f => f.supported && f.path.startsWith(pre));
}
const luSetFiles = s => { const seen = new Set(), out = []; for (const it of s.items || []) for (const f of luItemFiles(it)) if (!seen.has(f)) { seen.add(f); out.push(f); } return out; };
const luItemLabel = it => { if (it.startsWith('cat:')) { const [c, sb] = it.slice(4).split('/'); return sb === undefined ? c : (sb || 'שונות'); } const f = luFileByPath(it); return f ? f.title : it.split('/').pop(); };
const luItemWhere = it => { if (it.startsWith('cat:')) { const [c, sb] = it.slice(4).split('/'); return sb === undefined ? '' : c; } const segs = it.split('/'); if (segs[0] === PACKS.root) segs.shift(); segs.pop(); return segs.join(' › '); };
/** The user's own מאגרים, for the place where the books to search are chosen. */
const LIBSETS = { list: () => (S.libSets || []).map(s => ({ id: s.id, name: s.name, items: (s.items || []).slice(), files: () => luSetFiles(s) })) };
/* the pools shown in the library (the user's choice, also from the button in the library panel): each installed pack,
   the books of the user's own computer ('own'), and each personal מאגר ('set:<id>'). S.libShow.off = [ids not shown].
   A book of a pool not shown is not in the list, the tree, the filter or the expanded library, and is not searched
   (67-search-pick.js; the same for a hidden section or category); a personal מאגר ticked in the search is. */
if (!S.libShow || typeof S.libShow !== 'object') S.libShow = { off: [] };
// "לחיפוש בלבד" was replaced by this choice: such a מאגר is simply not shown
for (const x of S.libSets) if (x.searchOnly) { delete x.searchOnly; const k = 'set:' + x.id; if (!S.libShow.off.includes(k)) S.libShow.off.push(k); }
const poolOfPack = () => { const m = new Map(); const ps = (PACKS.cat && PACKS.cat.packs) || []; ps.forEach((pk, i) => m.set(i, { id: 'pack:' + (pk.meta && pk.meta.id || DESK.baseName(pk.path)), name: (pk.meta && pk.meta.name) || DESK.baseName(pk.path), path: pk.path })); return m; };
/** Whether a book is shown: its pool (or, for a book that several packs hold, any of them) is not turned off.
    @param {Reader.Book} f */
function libShown(f){
  const off = S.libShow && S.libShow.off; if (!off || !off.length) return true;
  if (!f.pack) return !off.includes('own');
  if (LU.poolsOf !== PACKS.cat) { LU.poolsOf = PACKS.cat; LU.pools = poolOfPack(); LU.poolByPath = new Map([...LU.pools.values()].map(p => [p.path, p.id])); }
  if (!off.includes(LU.poolByPath.get(f.pack.path))) return true;
  return (f.pack.alts || []).some(a => { const p = LU.pools.get(a.pack); return p && !off.includes(p.id); });
}
const LIBPOOLS = {
  list(){
    const out = [], off = new Set((S.libShow && S.libShow.off) || []);
    const ps = [...poolOfPack().values()];
    for (const i of packOrder(ps, p => p.id.slice(5))) { const p = ps[i]; if (!out.some(x => x.id === p.id)) out.push({ id: p.id, name: p.name, on: !off.has(p.id) }); }
    if (LIB.files.some(f => f.supported && !f.pack)) out.push({ id: 'own', name: 'הספרים שבמחשב שלך', on: !off.has('own') });
    for (const x of S.libSets || []) out.push({ id: 'set:' + x.id, name: x.name, on: !off.has('set:' + x.id), personal: true });
    return out;
  },
  set(id, on){
    const off = new Set(S.libShow.off || []); on ? off.delete(id) : off.add(id); S.libShow = { off: [...off] };
    luCommit(document.body.classList.contains('set-open'));
    window.dispatchEvent(new Event('libpools'));
  },
};
function luCommit(redraw = true){
  LU.ver++; save();
  if (LIB.ready) { try { drawTree(); } catch(e) {} try { sideDraw(); } catch(e) {} }
  if (redraw) setRedraw();
}
// what a מאגר of the user's own holds
function libSetKids(id){
  const s = (S.libSets || []).find(x => x.id === id); if (!s) return { dirs: [], files: [] };
  const dirs = [], files = [];
  for (const it of s.items || []) { const f = luFileByPath(it); if (f) { if (f.supported && libShown(f)) files.push(f); } else if (luItemFiles(it).some(libShown)) dirs.push({ label: luItemLabel(it), key: it }); }
  return { dirs, files };
}
// the list's steps with the user's order and his own מאגרים, hidden categories too (the editor reads these; libKids, 50-frame.js, hides them)
function libKidsU(key){
  if (key && key.startsWith('set:')) return libSetKids(key.slice(4));
  const r = libKidsOwn(key);
  if (!key) return { dirs: r.dirs.concat((S.libSets || []).filter(s => !(S.libShow.off || []).includes('set:' + s.id) && luSetFiles(s).some(libShown)).map(s => ({ label: s.name, key: 'set:' + s.id, set: true }))), files: r.files };
  return { dirs: libUserOrder(key, r.dirs), files: r.files };
}
// the side panel's tree: the user's (not search-only) מאגרים are sections of it too (drawCatTree, 32-al-hatorah-order.js)
function catTreeSets(){
  const tree = $('#tree'); if (!tree) return;
  for (const s of S.libSets || []) {
    if ((S.libShow.off || []).includes('set:' + s.id)) continue;
    const key = 'set:' + s.id, n = lxCount(key); if (!n) continue;
    const o = openDirs.has(key);
    tree.insertAdjacentHTML('beforeend', `<div class="tn dir cat ${o ? 'open' : ''}" data-dir="${esc(key)}">${esc(s.name)} <span class="badge">${n}</span></div>${o ? `<div class="kids">${libTreeHtml(key)}</div>` : ''}`);
  }
}
{
  // a מאגר of the user's is not a folder: no "assign to a section" on it
  const tr = document.getElementById('tree');
  if (tr) tr.addEventListener('contextmenu', e => { const d = e.target.closest('[data-dir]'); if (d && d.dataset.dir.startsWith('set:')) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}
const topSecOn = () => S.topSec && ((S.topSec.order || []).length || (S.topSec.hide || []).length);
const topSecSort = list => {   // list: [{ label, … }] in the library's own order
  const ord = S.topSec.order || [], hide = new Set(S.topSec.hide || []);
  const pos = l => { const i = ord.indexOf(l); return i < 0 ? ord.length + 1 : i; };
  return list.map((x, i) => ({ x, i })).filter(({ x }) => !hide.has(x.label)).sort((a, b) => pos(a.x.label) - pos(b.x.label) || a.i - b.i).map(({ x }) => x);
};
// the sections before hiding and ordering (for the editor)
function libKidsAll(){ return libKidsU(null).dirs; }
// the tree's top sections in the user's order (drawCatTree, 32-al-hatorah-order.js)
function catTreeTopOrder(){
  if (!topSecOn()) return;
  // the tree's top rows: each section row with the open part after it
  const tree = $('#tree'); if (!tree) return;
  const groups = []; let cur = null;
  for (const el of [...tree.children]) {
    if (el.classList.contains('tn') && el.classList.contains('cat')) { cur = { label: (el.firstChild && el.firstChild.textContent || '').trim(), els: [el] }; groups.push(cur); }
    else if (cur) cur.els.push(el);
    else groups.push({ label: null, els: [el] });
  }
  const named = groups.filter(g => g.label != null), lead = groups.filter(g => g.label == null);
  const sorted = topSecSort(named);
  tree.replaceChildren(...lead.flatMap(g => g.els), ...sorted.flatMap(g => g.els));
}
// the count of books under a step, hidden categories too
const luCount = key => { const k = libKidsU(key); return k.files.length + k.dirs.reduce((a, d) => a + luCount(d.key), 0); };
/* the editor: the whole tree of categories, each level in its order, with a switch and arrows on every row */
function catEditorHtml(){
  if (!LIB.ready) return '<span class="setmuted">ממתין לספרייה</span>';
  const all = libKidsAll(), ord = S.topSec.order || [], hide = new Set(S.topSec.hide || []);
  const pos = l => { const i = ord.indexOf(l); return i < 0 ? ord.length + 1 : i; };
  const top = all.map((x, i) => ({ x, i })).sort((a, b) => pos(a.x.label) - pos(b.x.label) || a.i - b.i).map(({ x }) => x);
  const row = (d, i, n, par, lvl, off) => {
    const kids = d.set ? [] : libKidsU(d.key).dirs, open = kids.length && LU.open.has(d.key);
    let cnt = 0; try { cnt = luCount(d.key); } catch(e) {}
    const exp = kids.length ? `<button class="luexp ${open ? 'open' : ''}" data-lx="${esc(d.key)}" aria-expanded="${!!open}" title="${open ? 'סגירה' : 'הקטגוריות שבתוכו'}">${ICON('chev')}</button>` : '<span class="luexp"></span>';
    return `<div class="ctxe lurow ${off ? 'off' : ''}" style="--lvl:${lvl}" data-k="${esc(d.key)}" data-par="${esc(par)}" data-ix="${i}" data-lab="${esc(d.label)}">${exp}`
      + `<button class="setsw ${off ? '' : 'on'}" data-cv role="switch" aria-checked="${!off}" aria-label="הצגת ${esc(d.label)}"><i></i></button>`
      + `<span class="nm">${esc(d.label)} <small>${cnt.toLocaleString()} ספרים${d.set ? ' · מאגר אישי' : ''}</small></span>`
      + `<button class="bomv" data-cu ${i ? '' : 'disabled'} title="למעלה">${ICON('chev', 'up')}</button><button class="bomv" data-cd ${i < n - 1 ? '' : 'disabled'} title="למטה">${ICON('chev')}</button></div>`
      + (open ? kids.map((k, j) => row(k, j, kids.length, d.key, lvl + 1, libUserHidden(k.key))).join('') : '');
  };
  return `<div class="ctxed luted" data-n="${top.length}">${top.map((d, i) => row(d, i, top.length, '', 0, hide.has(d.label))).join('') || '<div class="setmuted">אין מאגרים בספרייה</div>'}</div>`;
}
function catEditorWire(box){
  const rows = $$('.lurow', box);
  $$('[data-lx]', box).forEach(b => b.onclick = () => { const k = b.dataset.lx; LU.open.has(k) ? LU.open.delete(k) : LU.open.add(k); setRedraw(); });
  const sibs = par => rows.filter(r => r.dataset.par === par);
  rows.forEach(r => {
    const par = r.dataset.par, i = +r.dataset.ix;
    $('[data-cv]', r).onclick = () => {
      if (!par) { const l = r.dataset.lab, h = new Set(S.topSec.hide || []); h.has(l) ? h.delete(l) : h.add(l); S.topSec.hide = [...h]; }
      else { const k = r.dataset.k, h = new Set(S.libUser.hide || []); h.has(k) ? h.delete(k) : h.add(k); S.libUser.hide = [...h]; }
      luCommit();
    };
    const mv = d => {
      const sb = sibs(par), j = i + d; if (j < 0 || j >= sb.length) return;
      const o = sb.map(x => par ? x.dataset.k : x.dataset.lab); [o[i], o[j]] = [o[j], o[i]];
      if (!par) S.topSec.order = o; else { S.libUser.order = Object.assign({}, S.libUser.order, { [par]: o }); }
      luCommit();
    };
    $('[data-cu]', r).onclick = () => mv(-1);
    $('[data-cd]', r).onclick = () => mv(1);
  });
}
/* the user's own מאגרים: a page for each, to name it, choose its categories and books, and make it search-only */
const luNewId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
async function luCreate(){
  const name = ((await okPrompt('שם המאגר האישי', '', { title: 'מאגר אישי חדש', ok: 'יצירה' })) || '').trim(); if (!name) return;
  const s = { id: luNewId(), name, items: [] };
  S.libSets = (S.libSets || []).concat([s]); luCommit(false);
  setOpenAt(['lib', 'cats', 'set-' + s.id]);
}
// what can go into a מאגר: every category of the list, and every book, found by its name
function luFind(q){
  const n = s => norm(String(s || '')).replace(/["'׳״]/g, '');
  const w = n(q).trim(); if (!w) return [];
  const out = [];
  // the packs' categories straight from the library's tree (the whole tree, quickly), then the sections of the user's folders
  const root = LIB.tree && LIB.tree.dirs.get(PACKS.root);
  const walk = node => { for (const d of node.dirs.values()) { if (out.length >= 15) return; if (n(d.name).includes(w)) out.push({ key: d.path, label: d.name, dir: true }); walk(d); } };
  if (root) walk(root);
  for (const d of libKidsU(null).dirs) {
    if (!d.key.startsWith('cat:') || out.length >= 15) continue;
    if (n(d.label).includes(w)) out.push({ key: d.key, label: d.label, dir: true });
    for (const sd of libKidsU(d.key).dirs) if (sd.key.startsWith('cat:') && n(sd.label).includes(w)) out.push({ key: sd.key, label: sd.label, dir: true });
  }
  const dirs = out.slice(0, 15);
  const books = []; for (const f of LIB.files) { if (!f.supported) continue; if (n(f.title).includes(w)) { books.push({ key: f.path, label: f.title }); if (books.length >= 30) break; } }
  return dirs.concat(books);
}
function luSetPage(s){
  const has = new Set(s.items || []);
  const itemsHtml = () => `<div class="ctxed">${(s.items || []).map((it, i) => { const f = luFileByPath(it), n = luItemFiles(it).length;
      return `<div class="ctxe"><span class="luic">${ICON(f ? 'book' : 'folder')}</span><span class="nm">${esc(luItemLabel(it))} <small>${esc(luItemWhere(it))}${f ? '' : ` · ${n.toLocaleString()} ספרים`}</small></span><button class="setbtn" data-rm="${i}">הסרה</button></div>`; }).join('') || '<div class="setmuted">עדיין לא נבחרו ספרים. מקלידים למעלה שם של ספר או של קטגוריה.</div>'}</div>`;
  const results = q => { const r = luFind(q); return r.length ? r.map((x, i) => `<button class="luhit" data-add="${i}"><span class="luic">${ICON(x.dir ? 'folder' : 'book')}</span><b>${esc(x.label)}</b><small>${esc(luItemWhere(x.key))}</small>${has.has(x.key) ? '<em>כבר במאגר</em>' : ''}</button>`).join('') : (q.trim() ? '<div class="setmuted">לא נמצא</div>' : ''); };
  return page('set-' + s.id, s.name, '', () => [
    { name: '', rows: [
      txt('', 'שם המאגר', '', { get: () => s.name, set: v => { if (v.trim()) s.name = v.trim(); }, after: () => luCommit() }),
      { kind: 'toggle', t: 'מוצג בספרייה', d: 'כבוי: המאגר לא מוצג ברשימת הספרייה, ועדיין אפשר לבחור בו בחיפוש. אותה בחירה גם בכפתור המאגרים שבחלונית הספרייה', on: () => !(S.libShow.off || []).includes('set:' + s.id), set: v => LIBPOOLS.set('set:' + s.id, v) },
    ] },
    { name: 'הספרים שבמאגר', note: 'קטגוריה שנבחרה כוללת גם ספרים שיתווספו אליה בעתיד. הספרים נשארים גם במקומם הרגיל בספרייה.', rows: [
      { kind: 'html', t: '', d: '', wideRow: true, html: () => `<div class="lufind"><input type="search" id="luQ" placeholder="שם של ספר או של קטגוריה" value="${esc(LU.q)}" aria-label="חיפוש ספר או קטגוריה"><div class="luhits" id="luHits">${results(LU.q)}</div></div>${itemsHtml()}`,
        wire: box => {
          const inp = $('#luQ', box), hits = $('#luHits', box);
          let found = luFind(LU.q);
          const wireHits = () => $$('[data-add]', hits).forEach(b => b.onclick = () => { const x = found[+b.dataset.add]; if (!x || has.has(x.key)) return; s.items = (s.items || []).concat([x.key]); LU.focus = true; luCommit(); });
          inp.oninput = () => { LU.q = inp.value; found = luFind(LU.q); hits.innerHTML = results(LU.q); wireHits(); };
          inp.onkeydown = e => { if (e.key === 'Enter') { const b = $('[data-add]', hits); if (b) b.click(); } };
          wireHits();
          $$('[data-rm]', box).forEach(b => b.onclick = () => { s.items = s.items.filter((_, i) => i !== +b.dataset.rm); luCommit(); });
          if (LU.focus) { LU.focus = false; inp.focus(); inp.select(); }
        } },
    ] },
    { name: '', rows: [
      act('מחיקת המאגר', 'הספרים עצמם לא נמחקים ולא זזים', 'מחיקה', async () => {
        if (!(await okConfirm(`למחוק את המאגר "${s.name}"?`, { ok: 'מחיקה', danger: true }))) return;
        S.libSets = S.libSets.filter(x => x !== s); luCommit(false); setOpenAt(['lib', 'cats']);
      }, { danger: true }),
    ] },
  ], { val: () => { const n = luSetFiles(s).length; return n.toLocaleString() + ' ספרים' + ((S.libShow.off || []).includes('set:' + s.id) ? ' · לא מוצג' : ''); }, kw: 'מאגר אישי חדש וירטואלי' });
}

/* ---------- חיפוש בקבצים: the engine's settings of the files search ---------- */
const FSET = { st: null, stats: null, ocr: null };
async function fsetLoad(){
  try {
    const [st, stats, ocr] = await Promise.all([DESK.call('settings', {}), DESK.call('stats', {}).catch(() => null), DESK.call('ocr_available', {}).catch(() => ({}))]);
    FSET.st = st; FSET.stats = stats || { by_root: [] }; FSET.ocr = ocr || {};
  } catch(e) { FSET.st = null; }
}
async function fsetSave(redraw = true){
  FSET.st = await DESK.call('save_settings', { settings: FSET.st });
  try { localStorage.setItem('ok-files-rev', String(Date.now())); } catch(e) {}   // the files search page reads its settings again
  if (redraw) setRedraw();
}
function filesFrame(){ const fr = document.querySelector('#spFiles iframe'); return fr && fr.contentWindow; }
/** @returns {Reader.Section} */
function filesSection(){
  const need = () => { if (!FSET.st) { fsetLoad().then(() => { if (FSET.st && SETW.cur === 'files') setRedraw(); }); return true; } return false; };
  const fs = () => FSET.st || {};
  const per = root => ((FSET.stats && FSET.stats.by_root) || []).filter(x => x.root === root).reduce((a, x) => a + x.n, 0);
  const scanned = () => ((FSET.stats && FSET.stats.by_root) || []).filter(x => x.status === 'scanned').reduce((a, x) => a + x.n, 0);
  const eng = (k, t, d, opt = {}) => Object.assign(sw(`fs_${k}`, t, d), { get: () => !!fs()[k], set: v => { if (FSET.st) { FSET.st[k] = v; fsetSave(false); } } }, opt);
  return { id: 'files', name: 'חיפוש בקבצים', icon: 'folderSearch', groups: [
    { name: 'תיקיות לחיפוש', note: 'התיקיות שקובצי ה־Word, ה־PDF והטקסט שבהן נכנסים לחיפוש בקבצים. התוכנה רק קוראת את הקבצים: היא לא משנה, לא מוחקת ולא מזיזה אותם.', rows: [
      Object.assign(htm('', '', () => {
        if (need()) return '<span class="setmuted">טוען…</span>';
        const roots = fs().roots || [];
        return `<div class="ctxed">${roots.map((r, i) => `<div class="ctxe"><span class="nm">${ICON('folder')}<span><b>${esc(r.name || DESK.baseName(r.path))}</b><br><small><bdi dir="ltr">${esc(r.path)}</bdi> · ${per(r.path).toLocaleString()} קבצים</small></span></span><button class="setbtn" data-frm="${i}">הסרה</button></div>`).join('') || '<div class="setmuted">עוד לא נבחרו תיקיות</div>'}</div>
          <div class="ctxadd"><button class="setbtn pri" id="fsAdd">הוספת תיקייה</button></div>`;
      }, box => {
        if (!$('#fsAdd', box)) return;
        $('#fsAdd', box).onclick = async () => {
          const p = await DESK.pick(true, 'בחירת תיקייה לחיפוש'); if (!p) return;
          if ((FSET.st.roots || []).some(r => r.path === p)) { toast('התיקייה כבר ברשימה'); return; }
          FSET.st.roots = (FSET.st.roots || []).concat([{ path: p, name: '' }]); await fsetSave(); toast('התיקייה נוספה – האינדוקס מתחיל ברקע');
        };
        $$('[data-frm]', box).forEach(b => b.onclick = async () => {
          const r = FSET.st.roots[+b.dataset.frm];
          if (!(await okConfirm(`להסיר את "${r.name || DESK.baseName(r.path)}" מהחיפוש?\nהקבצים במחשב לא יימחקו.`, { ok: 'הסרה', danger: true }))) return;
          FSET.st.roots = FSET.st.roots.filter(x => x !== r); await fsetSave();
        });
      }), { wideRow: true }),
    ] },
    { name: 'האינדקס', rows: [
      eng('watch', 'מעקב אחרי שינויים בתיקיות', 'קובץ חדש או שהשתנה נכנס לחיפוש מעצמו'),
      act('סריקה עכשיו', 'בדיקת כל התיקיות, וקליטה של מה שנוסף או השתנה', 'סריקה', () => { DESK.call('scan', {}); toast('הסריקה התחילה'); }),
      act('בנייה מחדש מאפס', 'כשהחיפוש מחזיר תוצאות לא נכונות. עלול לקחת זמן', 'בנייה', async () => { if (!(await okConfirm('לבנות את האינדקס מחדש מאפס?\nזה עלול לקחת זמן.', { ok: 'בנייה' }))) return; await DESK.call('rebuild', {}); toast('הבנייה מחדש התחילה'); }),
    ] },
    { name: 'חיפוש ותצוגה', rows: [
      eng('prefixes', 'חיפוש כולל תחיליות', 'ברירת המחדל: מוצא את המילה גם עם ו, ה, ב, כ, ל, מ, ש בתחילתה'),
      Object.assign(rng('fs_font', 'גודל הטקסט בתוצאות ובתצוגה המקדימה', '', 12, 22), {
        get: () => (fs().ui && fs().ui.fontSize) || 15,
        set: v => { if (!FSET.st) return; FSET.st.ui = Object.assign({}, FSET.st.ui || {}, { fontSize: +v }); fsetSave(false); },
      }),
    ] },
    { name: 'זיהוי טקסט בקבצים סרוקים (OCR)', note: 'קובץ PDF סרוק (תמונה בלי טקסט) אפשר לקרוא אבל לא לחפש בו. זיהוי הטקסט נעשה ברכיב של Windows, לאט (כמה שניות לעמוד), ברקע.', rows: [
      eng('ocr', 'זיהוי טקסט בקבצים סרוקים', 'כבוי כברירת מחדל', { after: () => setRedraw() }),
      htm('מצב', '', () => {
        if (!FSET.st) return '';
        const o = FSET.ocr || {};
        return `<span class="setmuted">${o.engine ? (o.hebrew ? 'רכיב זיהוי הטקסט בעברית של Windows מותקן.' : 'צריך להוסיף ל־Windows את השפה עברית: הגדרות ← זמן ושפה ← שפה ← הוספת שפה ← עברית.') : 'זמין בגרסת Windows של התוכנה.'} ${scanned().toLocaleString()} קבצים סרוקים באינדקס.</span>`;
      }),
      act('זיהוי טקסט בקבצים הסרוקים', 'מתחיל עכשיו, בחלונית החיפוש בקבצים', 'התחלה', () => {
        const o = FSET.ocr || {};
        if (!fs().ocr) { toast('יש להפעיל קודם את זיהוי הטקסט'); return; }
        if (!o.hebrew) { toast('רכיב זיהוי הטקסט בעברית אינו מותקן'); return; }
        setClose(); S.side = 'search'; S.srchMode = 'files'; save(); frameApply(); srchPaneShow();
        const go = (n = 0) => { const w = filesFrame(); if (w && w.__okRunOcr) w.__okRunOcr(); else if (n < 40) setTimeout(() => go(n + 1), 250); };
        go();
      }),
    ] },
  ] };
}

/* ---------- the settings, with the places above ---------- */
SET_MORE.push(secs => {
  const lib = secs.find(s => s.id === 'lib');
  if (lib) {
    const books = lib.groups[0];
    // מקומות הספרייה: the screen itself, inside the settings (on the first start it is the welcome screen)
    const pi = books.rows.findIndex(r => r.t === 'מקומות הספרייה');
    const places = page('places', 'מקומות הספרייה', 'הספריות להורדה, ספרייה שקיבלתם והתיקיות שלך', () => [
      { name: '', rows: [{ kind: 'html', t: '', d: '', wideRow: true, html: () => '<div id="fxHost" class="fxhost"><span class="setmuted">טוען…</span></div>', wire: () => { fxSetup(); } }] },
    ], { val: () => { const n = PACKS.list.length + FX.dirs.length; return n ? n + ' מקומות' : ''; }, kw: 'ספרייה הורדה חבילה תיקייה מפתח אוצריא' });
    if (pi >= 0) books.rows[pi] = places; else books.rows.unshift(places);
    // the base texts' page moves to the order of the library
    const bi = books.rows.findIndex(r => r.kind === 'page' && r.id === 'base');
    const base = bi >= 0 ? books.rows.splice(bi, 1)[0] : null;
    // (the choice down to a verse is a button of its own in the panel itself, for each base text: the owner's wish)
    const order = { name: 'סידור הספרייה', rows: [
      page('cats', 'מאגרים', 'אילו מאגרים מוצגים, סדר המאגרים והקטגוריות שבתוכם, ומאגרים אישיים', () => [
        { name: 'מאגרים מוצגים', note: 'מאגר כבוי לא מוצג ברשימת הספרייה ולא נכלל בחיפוש (וכך גם קטגוריה מוסתרת). מאגר אישי כבוי אפשר עדיין לסמן בחיפוש, ב״איפה לחפש״. אותה בחירה גם בכפתור המאגרים שבחלונית הספרייה.', rows: [
          { kind: 'html', t: '', d: '', wideRow: true, html: () => `<div class="ctxed lupools">${LIBPOOLS.list().map((p, i) => `<div class="ctxe ${p.on ? '' : 'off'}"><button class="setsw ${p.on ? 'on' : ''}" data-pool="${i}" role="switch" aria-checked="${p.on}" aria-label="הצגת ${esc(p.name)}"><i></i></button><span class="nm">${esc(p.name)}${p.personal ? ' <small>מאגר אישי</small>' : ''}</span></div>`).join('') || '<div class="setmuted">ממתין לספרייה</div>'}</div>`,
            wire: box => { const ps = LIBPOOLS.list(); $$('[data-pool]', box).forEach(b => b.onclick = () => { const x = ps[+b.dataset.pool]; LIBPOOLS.set(x.id, !x.on); }); } },
        ] },
        { name: 'סדר והצגה', note: 'הסדר הרגיל הוא של הספרייה עצמה, והוא מתעדכן לבד כשהספרייה מתעדכנת. כאן משנים רק מה שרוצים אחרת: החץ שליד שם פותח את הקטגוריות שבתוכו. ספרים מהתיקיות שלך נכנסים לבד למאגר המתאים; שיוך של ספר או תיקייה למאגר אחר: בלחיצה ימנית עליהם ברשימת הספרייה. הקבצים במחשב לא זזים.', rows: [
          { kind: 'html', t: '', d: '', wideRow: true, html: catEditorHtml, wire: catEditorWire },
        ] },
        { name: 'מאגרים אישיים', note: 'מאגר אישי אוסף ספרים וקטגוריות מכל המאגרים שברשותך, ומוצג כמאגר נפרד בראש רשימת הספרייה. הספרים נשארים גם במקומם הרגיל.', rows: [
          ...(S.libSets || []).map(luSetPage),
          act('מאגר אישי חדש', 'שם, ואחר כך בוחרים את הספרים והקטגוריות שבו', 'יצירה', () => luCreate(), { pri: true }),
        ] },
      ], { val: () => { if (!LIB.ready) return ''; const n = libKidsAll().length, h = (S.topSec.hide || []).length; return (n - Math.min(h, n)) + ' מתוך ' + n + ' מוצגים'; }, kw: 'מאגר קטגוריה סדר הסתרה אישי וירטואלי מוצגים סינון', reset: () => { S.topSec = { order: [], hide: [] }; S.libUser = { hide: [], order: {} }; S.libShow = { off: [] }; luCommit(false); window.dispatchEvent(new Event('libpools')); } }),
      ...(base ? [base] : []),
      page('links', 'קישורים בין ספרים', 'מפרשים, תרגומים ומהדורות: הקישורים של אוצריא, וקישורים שקבעתם בעצמכם', () => [
        { name: 'הקישורים של אוצריא', note: 'הקישורים מחברים פירוש לשורה המדויקת שהוא מפרש, ומראים אילו ספרים מצטטים שורה ("מצוטט ב…"). בספרים של חבילות הספרים הם כבר מוכנים, ואין צורך לעשות דבר.', rows: [
          htm('ספריית אוצריא שמותקנת במחשב', 'בוחרים את התיקייה links של אוצריא, או את התיקייה שמעליה, והתוכנה תמצא אותה בעצמה', () => {
            const st = OTZ.stat;
            return `<span class="setmuted">${st ? `${st.files.toLocaleString()} קבצים · ${st.links.toLocaleString()} קישורים · ${OTZ.pairs.length.toLocaleString()} זוגות ספרים` : 'לא נבחרה תיקייה'}</span>`;
          }),
          act('בחירת תיקיית הקישורים', '', 'בחירה', () => otzPick()),
          ...(OTZ.stat ? [act('עדכון מהתיקייה', 'קריאה מחדש של הקישורים מהתיקייה שנבחרה', 'עדכון', () => otzRefresh())] : []),
          Object.assign(sw('otzOff', 'השבתת הקישורים של אוצריא', 'הקישורים לא יוצגו ולא ישמשו לחיבור מפרשים'), { after: () => { otzApply(); } }),
        ] },
        { name: 'קישורים שקבעתם', rows: [
          page('manual', 'קישורים ידניים', 'לקשר ספר לספר אחר, לבטל קישור, או לשנות את השם שמופיע בטור', () => [
            { name: '', rows: [{ kind: 'html', t: '', d: '', wideRow: true, html: () => '<div id="lnkHost" class="sethost"></div>', wire: box => { if (LIB.ready) linksManager($('#lnkHost', box)); else $('#lnkHost', box).innerHTML = '<span class="setmuted">ממתין לספרייה</span>'; } }] },
          ], { val: () => { const n = Object.keys(S.overrides || {}).length; return n ? n + ' קישורים' : ''; }, kw: 'קישור פירוש תרגום נוסח טור' }),
        ] },
      ], { kw: 'אוצריא קישורים השבתה תיקייה links' }),
    ] };
    lib.groups.splice(1, 0, order);
    // the search in the books: its results' look (the button above the results changes the same setting)
    const idx = lib.groups.find(g => g.name === 'אינדקס החיפוש');
    if (idx) { idx.name = 'חיפוש בספרים'; idx.rows.unshift(Object.assign(sw('kwic', 'התוצאות בשורות (קונקורדנציה)', 'כל תוצאה בשורה אחת, המילה באמצע. אפשר להחליף גם בכפתור שמעל התוצאות'), { after: () => { try { drawSearchResults(); } catch(e) {} } })); }
    const ai = secs.indexOf(lib);
    secs.splice(ai + 1, 0, filesSection());
  }
  // the parallel view of a source and its translation (its row of buttons changes the same settings)
  const read = secs.find(s => s.id === 'text');
  if (read) read.groups.push({ name: 'מקור ותרגום', rows: [
    Object.assign(sw('parAlign', 'יישור פסקה מול פסקה', 'בתצוגה המקבילה של מקור ותרגום'), { on: () => S.parAlign !== false, get: () => S.parAlign !== false }),
    sw('jaArabic', 'ערבית־יהודית באותיות ערביות', 'בתצוגה המקבילה, ובכל מקום שמוצג בו טקסט בערבית־יהודית'),
  ] });
});

/* ---------- the first section: the program's own settings, its backups, help and About (the owner's order) ---------- */
SET_MORE.push(secs => {
  const take = id => { const i = secs.findIndex(s => s.id === id); return i >= 0 ? secs.splice(i, 1)[0].groups : []; };
  const app = take('app'), bk = take('backup'), about = take('about');
  const card = about.filter(g => !g.name), upd = about.filter(g => g.name === 'עדכוני התוכנה'), help = about.filter(g => g.name && g.name !== 'עדכוני התוכנה');
  secs.unshift({ id: 'sys', name: 'הגדרות מערכת', icon: 'settings', groups: [...card, ...app, ...upd, ...bk, ...help] });   // About first, at the top of the page
});

/* ---------- מקומות הספרייה inside the settings ---------- */
// fxSetup (43-pack-setup.js) draws into the settings while they show the page, and into the main view on the first start
function fxHostEl(){
  const h = document.getElementById('fxHost');
  if (h && document.body.classList.contains('set-open')) return h;
  return LIB.ready ? null : $('#view');
}
/** Draws the places again after something changed there, only where they are shown (never opens the settings by itself). */
function fxRedraw(){ if (fxHostEl() && (document.getElementById('fxHost') || $('#welcome'))) return fxSetup(); }

{
  const st = document.createElement('style');
  st.textContent = `.fxhost{width:100%}
.luted .lurow{padding-inline-start:calc(4px + var(--lvl,0) * 26px)}
.luexp{width:24px;height:24px;flex:none;display:inline-flex;align-items:center;justify-content:center;border:0;background:none;color:var(--muted);border-radius:6px;cursor:pointer;padding:0}
button.luexp:hover{background:var(--hover,rgba(0,0,0,.06));color:var(--ink)}
.luexp .ic{width:16px;height:16px;transform:rotate(90deg);transition:transform .15s}
.luexp.open .ic{transform:none}
.lurow .nm{flex:1}
.lufind{position:relative;width:100%;margin-bottom:10px}
.lufind input{width:100%;box-sizing:border-box;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:inherit}
.luhits{display:flex;flex-direction:column;max-height:300px;overflow:auto}
.luhits:not(:empty){border:1px solid var(--line);border-top:0;border-radius:0 0 8px 8px}
.luhit{display:flex;align-items:center;gap:8px;padding:6px 10px;border:0;background:none;text-align:start;font:inherit;color:var(--ink);cursor:pointer}
.luhit:hover{background:var(--hover,rgba(0,0,0,.06))}
.luhit small{color:var(--muted)} .luhit em{margin-inline-start:auto;color:var(--muted);font-style:normal;font-size:12px}
.luic{display:inline-flex;color:var(--muted)} .luic .ic{width:16px;height:16px}
#fxHost #welcome.lb{max-width:none;margin:0;padding:0;min-height:0;background:none;border:0;box-shadow:none}
#fxHost #welcome .lbhead{display:none!important}
/* מקומות הספרייה inside the settings: no card around the screen's own cards, and its labels like the settings' group names */
.setcard:has(#fxHost){background:none;border:0;overflow:visible}
.setrow.wide:has(#fxHost){padding:0}
#fxHost #welcome.lb .lblabel{font-size:14px;font-weight:600;color:var(--ink);margin:22px 4px 8px}
#fxHost #welcome.lb .lblabel:first-child{margin-top:4px}
#fxHost #welcome.lb .lbtile{height:auto;min-height:72px;flex-direction:row;justify-content:flex-start;gap:14px;padding:14px 18px;text-align:start}
#fxHost #welcome.lb .lbtile span{align-items:flex-start}
#fxHost #welcome.lb .lbtile .ic{flex:none;box-sizing:border-box;width:40px;height:40px;padding:9px;border-radius:9px;background:var(--box);border:1px solid var(--line)}
.sethost{width:100%}
.sethost h4{margin:4px 0 8px}
.sethost .row{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.bspset{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:1px solid var(--line);background:var(--paper);color:var(--muted);border-radius:8px;cursor:pointer;padding:0}
.bspset:hover{color:var(--ink);border-color:var(--muted)}
.bspset .ic{width:16px;height:16px}`;
  document.head.appendChild(st);
}
