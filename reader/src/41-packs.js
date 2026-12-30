/* =====================================================================
   חבילות ספרים (‎.eshkolot‎, PACK_EXT): הפורמט של התוכנה עצמה.
   החבילה קובעת את העץ, את הסדר, את השמות ואת פרטי כל ספר – לא הקוד.
   כמה חבילות מוצגות יחד כספרייה אחת: ספר שנמצא בשתי חבילות מוצג
   מהחבילה שהעדיפות שלה גבוהה יותר (למשל ספר יסוד מדויק במקום אוצריא).
   בגרסה השולחנית בלבד (החבילה נקראת על ידי התוכנה, לא בדף).
   ===================================================================== */
/** @type {Reader.Packs} */
const PACKS = { list: [], gone: [], cat: null, dirOrd: new Map(), root: 'חבילות הספרים' };
/** The packs' fixed order wherever they are listed (the owner's rule, Dec 2026): אשכולות, אוצריא, ספרים שאינם
    באוצריא, and after them the others (private libraries) in the order they were added. By the pack's id,
    or its file's name while its id is not known yet. */
const PACK_RANK = ['eshkolot', 'otzaria', 'extra'];
function packRank(id){ const i = PACK_RANK.indexOf(String(id || '').replace(/\.okpack$/i, '')); return i < 0 ? PACK_RANK.length : i; }
/** indexes of a list in the packs' order, `idOf(x, i)` giving each one's pack id (a stable sort: equals keep their place) */
function packOrder(list, idOf){ return list.map((x, i) => [packRank(idOf(x, i)), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[1]); }

/** the meta of an installed pack, by its file (`PACKS.cat`, from the last scan) */
function packMetaOf(path){
  const p = PACKS.cat && (PACKS.cat.packs || []).find(x => x.path === path);
  return p && p.meta ? p.meta : null;
}
/** A pack that is never exported whole (meta `export` = "no"; no published library is marked so since Dec 30 2026, the owner's decision: אשכולות is exported too). */
function packNoExport(path){
  const m = packMetaOf(path);
  return !!(m && m.export === 'no');
}
/** A book that may not be exported, only printed. The owner's rule (Dec 20 2026): every book may be exported
    through the book's menu, a book of אשכולות too, unless its pack's meta `export_block` (a JSON list of work
    ids) names it; a pack marked `packNoExport` stays closed as a whole.
    @param {Reader.Book} [f] */
function bookNoExport(f){
  if (!f || !f.pack) return false;
  if (lockOn(f)) return true;
  const m = packMetaOf(f.pack.path);
  if (!m || !m.export_block) return false;
  try { const list = JSON.parse(String(m.export_block)); return Array.isArray(list) && list.includes(f.pack.work); } catch(e) { return false; }
}

/** A book whose own file (a PDF) is kept in the pack (`own` = {mime, size}, from the catalog): its name ends
    with the file's kind, so the reader shows it as that file, page by page; its path stays the book's (.txt),
    so notes and links keep their place. The text (search, copy, the text view) is still the book's lines. */
const PACK_FILE_EXT = { 'application/pdf': 'pdf' };
function packFileName(name, own){
  const x = own && PACK_FILE_EXT[own.mime];
  return x ? name.replace(/\.txt$/i, '') + '.' + x : name;
}
/** getFile of such a book: the file is read from the pack in parts (read_bytes of okpack-file:<id>:<pack>), never whole */
function packFileGet(pack, id, name, own, mtime){
  return () => new DESK.DFileHandle('okpack-file:' + id + ':' + pack, name, own.size, mtime).getFile();
}

const deskFile = async p => { try { const st = await DESK.call('fs_stat', { path: p }); return st.exists && st.kind === 'file' ? new DESK.DFileHandle(p, null, st.size, st.mtime) : null; } catch(e) { return null; } };
// ---- where the packs are kept: plain paths in the program's settings, like the folders (PACKS.list, PACKS.gone: read and
// kept by fxLoad / fxSave, 33-desktop.js); all the packs are one place in the library (fxRoots, 29-library-roots.js)
/** the packs' books when the engine's scan could not list them (scanByWalk, 01-core.js; else lib_scan lists them, 49-library-scan.js) */
async function packRootEntries(r, raw){
  $('#libstat').textContent = 'פותח את חבילות הספרים…';
  const paths = PACKS.list.map(h => h.path);
  const cat = await DESK.call('pack_catalog', { paths });
  PACKS.cat = cat;
  for (const e of cat.errors || []) toast(`לא ניתן לפתוח את החבילה ${DESK.baseName(e.path)}: ${e.error}`, 8000);
  PACKS.dirOrd = new Map(cat.cats.map(c => [[r.name, ...c.path.map(safeSeg)].join('/'), c.ord]));
  // categories the library's order marks bold (the main parts of a section: תורה, נביאים, כתובים, the orders of the Mishna …)
  PACKS.bold = new Set(cat.cats.filter(c => c.bold).map(c => [r.name, ...c.path.map(safeSeg)].join('/')));
  const mtimes = new Map(PACKS.list.map(h => [h.path, h.mtime || 0]));
  const used = new Set();
  for (const b of cat.books) {
    const pk = cat.packs[b.pack];
    let p = [r.name, ...b.path.map(safeSeg), safeSeg(b.title)].join('/');
    if (used.has(p)) p += ' (' + b.id + ')';
    used.add(p);
    const nm = packFileName(p.split('/').pop() + '.txt', b.file);
    const where = { path: pk.path, id: b.id, work: b.work, name: pk.meta.name || DESK.baseName(pk.path), source: b.source || '', license: b.license || '', alts: b.alts || [], hash: b.hash || '', edition: b.edition || null };
    raw.push({ path: p + '.txt', name: nm, db: true, title: b.title, size: b.lines || 0, mtime: mtimes.get(pk.path) || 0, author: (b.authors || []).join(', '),
      pack: where, packCat: b.path[0] || PACKS.root, ord: b.ord,
      getFile: b.file ? packFileGet(pk.path, b.id, nm, b.file, mtimes.get(pk.path) || 0) : async () => {
        if (DESK.BAD.has('pack#' + pk.path + '#' + b.id)) throw DESK.badErr();
        return new File([await DESK.call('pack_book', { path: pk.path, id: b.id })], nm, { type: 'text/plain', lastModified: mtimes.get(pk.path) || 0 });
      } });
  }
}
// ---- the order comes from the packs
// the user's own order of a category among its sisters (הגדרות ← ספרייה ← מאגרים, 61-settings-moved.js) comes first
const ordOf = (m, k) => { if (m === PACKS.dirOrd) { const u = libUserOrd(k); if (u != null) return u; } const o = m.get(k); return o == null ? 2147483647 : o; };
function treeDirCmp(a, b){ return ordOf(PACKS.dirOrd, a.path) - ordOf(PACKS.dirOrd, b.path) || a.name.localeCompare(b.name, 'he'); }
function treeFileCmp(a, b){ return (a.ord ?? 2147483647) - (b.ord ?? 2147483647) || a.name.localeCompare(b.name, 'he', { numeric: true }); }
// in the category view the packs' own tree comes first, exactly as the packs define it; the user's folders follow
const packTree = () => {
  const root = LIB.tree && LIB.tree.dirs.get(PACKS.root); if (!root) return '';
  // only the books of the pools the user shows (libShown, 61-settings-moved.js)
  // and one row for the editions of a book (84-editions.js)
  const vis = f => f.supported && libShown(f) && !edHidden(f);
  const cnt = n => n.files.filter(vis).length + [...n.dirs.values()].reduce((a, d) => a + cnt(d), 0);
  // folders and books in ONE order, as the packs set it (a pack may put a folder after books)
  const BIG = 2147483647 * 4;
  const rec = (n, top) => {
    let x = '';
    const fs = n.files.filter(vis), short = shortNames(fs);   // "תרגום אונקלוס על בראשית" → "בראשית" (88-short-names.js)
    const items = [...n.dirs.values()].map(d => ({ d, o: ordOf(PACKS.dirOrd, d.path), name: d.name }))
      .concat(fs.map(f => ({ f, o: f.ord ?? BIG, name: f.name })))
      .sort((a, b) => a.o - b.o || (a.d ? 0 : 1) - (b.d ? 0 : 1) || a.name.localeCompare(b.name, 'he', { numeric: true }));
    for (const it of items) {
      if (it.f) { x += fileNode(it.f, false, short.get(it.f)); continue; }
      const d = it.d, k = cnt(d); if (!k || libUserHidden(d.path)) continue;
      const o = openDirs.has(d.path);
      x += `<div class="tn dir ${top ? 'cat' : ''} ${o ? 'open' : ''} ${PACKS.bold && PACKS.bold.has(d.path) ? 'bold' : ''}" data-dir="${esc(d.path)}">${esc(d.name)} <span class="badge">${k}</span></div>`;
      if (o) x += `<div class="kids">${rec(d, false)}</div>`;
    }
    return x;
  };
  return rec(root, true);
};
// the packs' tree first, and under it the books of the user's folders by the fixed sections (drawCatTree, 32-al-hatorah-order.js)
function catTreePacks(){
  const all = LIB.files;
  if (!all.some(f => f.pack)) return catTreeFolders();
  const rest = all.filter(f => !f.pack);
  if (rest.some(f => f.supported && libShown(f))) { LIB.files = rest; try { catTreeFolders(); } finally { LIB.files = all; } }
  else $('#tree').innerHTML = '';
  $('#tree').insertAdjacentHTML('afterbegin', packTree());
}
