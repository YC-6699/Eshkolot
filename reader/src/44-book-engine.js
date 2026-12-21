/* =====================================================================
   פתיחת ספר בתוכנה במחשב: המנוע (Rust) קורא את הקובץ, ממיר אותו
   (Word, PDF, ODT, RTF, JSON, טקסט בלי כותרות), שומר את ההמרה בדיסק,
   ומוצא את מבנה הספר (כותרות, כתובות, פרקים ודפים). החלון רק מצייר.
   crates/okcore/src/booktext.rs, bookparse.rs
   ===================================================================== */
const BOOKENG = { mem: new Map() };
/** where the engine finds the book: a file on the disk, a book of a pack, or of an Otzaria database
    @param {Reader.Book | null | undefined} f
    @returns {Engine.BookSrc | null} */
function bookSrc(f){
  if (!f) return null;
  if (f.pack) return { pack: f.pack.path, id: f.pack.id };
  if (f.db) return f.dbPath && f.dbId != null ? { db: f.dbPath, id: f.dbId, lines: f.dbLines == null ? null : f.dbLines } : null;
  const p = deskPathOf(f); return p ? { path: p, name: f.name } : null;
}
BOOKENG.src = bookSrc;
const failed = e => /^הקובץ לא נמצא/.test(String(e && e.message || e));
/** a book's text in the reader's format: the engine converts every kind of file (booktext.rs)
 * @returns {Promise<string>} */
async function getBookText(meta){
  const src = BOOKENG.src(meta); if (!src) throw new Error('הקובץ לא נמצא: ' + (meta.path || meta.name));
  const ck = meta.path + '|' + (meta.size ?? '') + '|' + (meta.mtime ?? '');
  if (BOOKENG.mem.has(ck)) return BOOKENG.mem.get(ck);
  let r;
  try { r = await DESK.call('book_text', src); }
  catch(e) {
    if (failed(e)) throw e;
    if (meta.ext === 'pdf') { try { return await pdfToText(await meta.getFile(), meta); } catch(e2) {} } // a PDF the engine cannot read: PDF.js tries
    return `<h1>${esc(meta.name)}</h1>\nלא ניתן היה לקרוא את הקובץ: ${esc(e.message || e)}`;
  }
  if (r.bib) BIBMETA[meta.path] = r.bib;
  BOOKENG.mem.set(ck, r.text); if (BOOKENG.mem.size > 30) BOOKENG.mem.delete(BOOKENG.mem.keys().next().value);
  return r.text;
}
/** a book opened: its entries, units and addresses come from the engine (bookparse.rs) */
async function bookData(meta){
  const src = BOOKENG.src(meta); if (!src) throw new Error('הקובץ לא נמצא: ' + (meta.path || meta.name));
  let r;
  try { r = await DESK.call('book_open', Object.assign({ title: meta.title || '' }, src)); }
  catch(e) { // the engine could not open it (a PDF it cannot read…): the text as the window got it, its structure from the engine
    if (failed(e)) throw e;
    r = await DESK.call('book_parse', { text: await getBookText(meta), title: meta.title || '' });
  }
  if (r.bib) BIBMETA[meta.path] = r.bib;
  return bookFromEngine(r, meta);
}
/** the engine's answer as the reader's book */
function bookFromEngine(r, meta){
  refsAdd(r.refs);
  const b = { id: meta.id, meta, E: r.E, units: r.units, depth: r.depth, ud: r.ud, addrLevels: r.addrLevels, dom: r.dom, kind0: r.kind0, size: r.size, rawToIdx: null, mapCache: new Map(), parsha: null };
  b.unitOfVal = new Map(); b.units.forEach((u, i) => { if (u.val != null && !b.unitOfVal.has(String(u.val))) b.unitOfVal.set(String(u.val), i); });
  return b;
}
