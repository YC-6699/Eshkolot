/* =====================================================================
   רשימת הספרים של הספרייה: המנוע (Rust) סורק את התיקיות וקורא את
   כותרות הספרים (וזוכר אותן בין הפעלות), ופותח את קטלוג החבילות.
   crates/okcore/src/libscan.rs
   ===================================================================== */
/* each book the engine listed carries its number in the scan (g): the links and the dates (45, 18)
   then name the books by number, instead of sending the whole library to the engine again */
/** every file of the library's places, unsorted: the folders and the packs from the engine in one call (lib_scan), the other
    places — and all of them when the engine does not answer — by scanByWalk (01-core.js)
    @param {{keepRaw?: boolean}} [opts]
    @param {Reader.Root[]} [roots]
    @returns {Promise<Reader.RawFile[]>} */
async function scanRaw(opts = {}, roots = LIB.roots){
  const eng = roots.filter(r => r.pack || (r.handle instanceof DESK.DDirHandle));
  if (!eng.length) { LIB.scanN = null; return scanByWalk(opts, roots); }
  $('#libstat').textContent = 'סורק את התיקיות…';
  /** @type {Engine.LibRoot[]} */
  const req = eng.map(r => r.pack ? { name: r.name, kind: 'packs', packs: PACKS.list.map(h => ({ path: h.path })) } : { name: r.name, kind: 'dir', path: r.handle.path, ...(r.only ? { only: r.only } : {}), ...mineNamed(r.name) });
  let res;
  try { res = await DESK.call('lib_scan', { roots: req, exact: S.exactTexts !== false }); }   // exact: the setting "more exact texts" (libscan.rs)
  catch(e) { console.warn('lib_scan', e); LIB.scanN = null; return scanByWalk(opts, roots); }
  LIB.scanN = res.scan;
  /** @type {Reader.RawFile[]} */
  const raw = [];
  for (const r of roots) {
    const i = eng.indexOf(r);
    if (i < 0) { raw.push(...await scanByWalk(opts, [r])); continue; }
    const out = res.roots[i] || { g0: 0, rows: [] };
    if (out.error) { console.warn('scan failed', r.name, out.error); toast('לא ניתן לקרוא את התיקייה ' + r.name); }
    const part = r.pack ? packEntries(r, out) : dirEntries(r, out);
    for (const x of part) x.mine = r.mine !== false;
    r.raw = part; raw.push(...part);
  }
  return raw;
}
/** a folder's files: rows [path under the folder, size, mtime, cloud, title of a .txt]
    @param {Reader.Root} r
    @returns {Reader.RawFile[]} */
const dirEntries = (r, out) => {
  const dir = r.handle.path, sep = dir.includes('\\') ? '\\' : '/', base = dir.replace(/[\\/]+$/, '');
  return out.rows.map(([rel, size, mtime, cloud, title], i) => {
    const name = rel.split('/').pop(), disk = base + sep + rel.split('/').join(sep);
    return { g: out.g0 + i, path: r.name + '/' + rel, name, size, mtime, cloud: !!cloud, title,
      getFile: async () => { const b = await new DESK.DFileHandle(disk, name, size, mtime).getFile(); b.cloud = !!cloud; return b; } };
  });
};
/** the books of the installed packs (rows [path, title, lines, author, pack, id, work, hash, ord, first category, alts, source, license, own file, edition]),
    and the catalog's order of the categories
    @param {Reader.Root} r
    @returns {Reader.RawFile[]} */
const packEntries = (r, out) => {
  PACKS.cat = { packs: out.packs || [], cats: out.cats || [], errors: out.errors || [] };
  for (const e of PACKS.cat.errors) toast(`לא ניתן לפתוח את החבילה ${DESK.baseName(e.path)}: ${e.error}`, 8000);
  PACKS.dirOrd = new Map(PACKS.cat.cats.map(c => [[r.name, ...c.path.map(safeSeg)].join('/'), c.ord]));
  PACKS.bold = new Set(PACKS.cat.cats.filter(c => c.bold).map(c => [r.name, ...c.path.map(safeSeg)].join('/')));
  const mtimes = new Map(PACKS.list.map(h => [h.path, h.mtime || 0]));
  const pk = PACKS.cat.packs.map(p => ({ path: p.path, name: (p.meta && p.meta.name) || DESK.baseName(p.path), mtime: mtimes.get(p.path) || 0 }));
  return out.rows.map(([path, title, lines, author, pi, id, work, hash, ord, cat0, alts, source, license, own, edition], i) => {
    const p = pk[pi];
    // a book whose own file (a PDF) is in the pack: shown as that file, page by page (packFileEntry, 41-packs.js)
    const name = packFileName(path.split('/').pop(), own);
    return { g: out.g0 + i, path, name, db: true, title, size: lines || 0, mtime: p.mtime, author,
      pack: { path: p.path, id, work, name: p.name, source: source || '', license: license || '', alts: alts || [], hash: hash || '', edition: edition || null },
      packCat: cat0 || PACKS.root, ord,
      getFile: own ? packFileGet(p.path, id, name, own, p.mtime) : async () => {
        if (DESK.BAD.has('pack#' + p.path + '#' + id)) throw DESK.badErr();
        return new File([await DESK.call('pack_book', { path: p.path, id })], name, { type: 'text/plain', lastModified: p.mtime });
      } };
  });
};
