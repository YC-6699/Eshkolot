/* =====================================================================
   קישורי אוצריא: קריאת תיקיית links של אוצריא, אינדקס, קישור פירושים
   ===================================================================== */
const OTZ = { ready: false, pairs: [], bySrc: new Map(), byTgt: new Map(), stat: null, valid: new Map() };
const OTZ_TYPES = ['commentary', 'targum', 'source', 'footnotes', 'reference', 'other', 'ein_mishpat', 'mesorat'];
function otzIndexPairs(){
  OTZ.bySrc = new Map(); OTZ.byTgt = new Map();
  for (const p of OTZ.pairs) {
    p.ns = norm(p.src); p.nt = norm(p.tgt);
    if (!OTZ.bySrc.has(p.ns)) OTZ.bySrc.set(p.ns, new Map()); OTZ.bySrc.get(p.ns).set(p.nt, p);
    if (!OTZ.byTgt.has(p.nt)) OTZ.byTgt.set(p.nt, []); OTZ.byTgt.get(p.nt).push(p);
  }
  OTZ.ready = OTZ.pairs.length > 0; OTZ.valid.clear();
}
/* the links are the engine's (otzlinks.rs, packlinks.rs): it reads them and gives the window a short summary — which book
   links to which (otzLoadSaved, otzBuildFromFiles, otzPick, otzRefresh: 33-desktop.js) */

/* --- matching Otzaria book names to library files --- */
// by an index made once for a list of the library's books (not 51,000 files for every pair), and anew for another list:
// it holds the books themselves, and their numbers are of their own list (a scan may keep the count and move the numbers)
const OTZNAMED = { idx: null, of: null };
function otzFilesNamed(nm){
  if (!OTZNAMED.idx || OTZNAMED.of !== LIB.files) {
    OTZNAMED.idx = new Map(); OTZNAMED.of = LIB.files;
    for (const f of LIB.files) if (f.supported) for (const k of new Set([norm(f.name), norm(f.title)])) { if (!OTZNAMED.idx.has(k)) OTZNAMED.idx.set(k, []); OTZNAMED.idx.get(k).push(f); }
  }
  const out = (OTZNAMED.idx.get(nm) || []).slice();
  // the main edition of a book before its other editions (84-editions.js), books that came from Otzaria itself first
  const other = (/** @type {Reader.Book} */ f) => f.pack && f.pack.edition && !f.pack.edition.first ? 1 : 0;
  return out.sort((a, b) => other(a) - other(b) || (/אוצריא|otzaria/i.test(b.path) ? 1 : 0) - (/אוצריא|otzaria/i.test(a.path) ? 1 : 0) || (a.name.length - b.name.length));
}
function otzPickTarget(p){
  const c = otzFilesNamed(p.nt); if (c.length <= 1) return c[0] || null;
  // a pair of the engine's summary says itself whether it goes by daf
  if (p.daf) { const t = c.find(f => /בבלי|תלמוד/.test(f.path)); if (t) return t; }
  return c[0];
}
/* --- 1. link Otzaria commentaries to their base books --- */
/** Otzaria's links came (or changed): the engine matches them to the books again (lib_links), and the library is linked anew */
async function otzApply(){
  if (!OTZ.ready || !LIB.ready) return;
  await prepareLinks();
  if (!OTZ.ready || !LIB.ready) return;
  for (const b of CACHE.values()) b.mapCache.clear();
  buildLinks(); buildTree(); updateLibStat(); if (ST.bookId != null) rerender();
}
/* Otzaria's commentaries on their books: the engine matched them (otzAugment, 45-library-engine.js; applied by buildLinks) */

/* --- 2. a commentary on its base text by the Otzaria line links: in the engine (bookmap.rs; 48-map-engine.js) --- */

/* --- 3. "cited in" / related links of one line --- */
/* Otzaria's links of one line: the engine gives them for the whole book (otzLinksFor, 48-map-engine.js; joined to "מצוטט ב…" by refsFor, 04-index.js) */

/* --- panel --- */

/* ---------------- start ---------------- */
function afterScan(){
  otzLoadSaved().then(() => { if (OTZ.ready) otzApply(); }); refsRefresh(); buildSynIndex(); loadIndex().then(() => { if ((INDEX.ready || S.autoIndex) && INDEX.stale) buildIndex(); }); startWatch(); if (location.hash.length > 1) route(); else startPlace();
  setTimeout(corpBooksPrep, 2500); // the lists of the "choose a text" window (34-clean-look.js)
  setTimeout(fastSync, 4000);      // the engine's index keeps in step with the library (40-fast-search.js)
  setTimeout(aicOffer, 8000);      // Claude on this computer, not connected: offered once (97-ai-connect.ts)
}
// where the program opens (the owner's report, Dec 2026: a home tab reopened as the last book read): the open tab's own place,
// or with S.startAt === 'home' one home tab, the other tabs closed — only at the start of the main window (a desk window keeps its tabs)
function startPlace(){
  if (!startPlace.done && S.startAt === 'home' && !/[?&](ws|split)=/.test(location.search)) { S.tabs = [{ params: {} }]; S.tabIdx = 0; save(); }
  startPlace.done = true;
  const t = S.tabs && S.tabs[S.tabIdx];
  if (t && t.params) { if (Object.keys(t.params).length) go(t.params, false); else renderHome(); return; }
  if (S.lastPlace) go(S.lastPlace, false); else renderHome();
}
async function start(){
  applySettings();
  if (LOGO_SRC) $('#logoImg').innerHTML = LOGO_IMG('36px');
  drawTabs(); drawPathBar(); await loadMeta();
  await fxStart(); // the library's places (set up once, then it opens by itself)
}

