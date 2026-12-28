/* =====================================================================
   הספרייה כולה בתוכנה במחשב: המנוע (Rust) מוצא אילו ספרים הם נוסחים
   של אותו ספר, ואילו הם פירושים ותרגומים של איזה ספר (crates/okcore/src/library.rs).
   החלון מוסיף רק את הקישורים הידניים של המשתמש.
   ===================================================================== */
/** asks the engine for the library's links (lib_links), kept in LIB.linkCore for buildLinks */
async function prepareLinks(){
  LIB.linkCore = null;
  const F = LIB.files.filter(f => f.supported);
  try {
    const otz = OTZ.ready ? await DESK.otzDir() : null;
    // books the engine listed (lib_scan) go by their number; the others in full
    const byNum = LIB.scanN != null && F.every(f => f.g != null);
    const r = await DESK.call('lib_links', byNum ? { scan: LIB.scanN, gs: F.map(f => f.g), ids: F.map(f => f.id), otz } : { files: F.map(f => ({ id: f.id, path: f.path, name: f.name, title: f.title || '' })), otz });
    r.of = LIB.files; r.otzOn = !!otz; LIB.linkCore = r;
  } catch(e) { console.warn('lib_links', e); }
}
/** the engine's answer put on the books (buildLinks, 01-core.js); false = no answer for this list of books */
function linkCoreEngine(F){
  const r = LIB.linkCore;
  if (!r || r.of !== LIB.files || r.n !== F.length) return false;
  F.forEach((f, i) => {
    const [title, coll, commRoot, commish, k2, target, role, label, group] = r.files[i];
    f.title = title; f.coll = coll; f.commRoot = commRoot; f.commish = commish; if (k2 != null) f.k2 = k2;
    f.target = target; f.role = role; f.label = label; f.group = group; f.children = []; f.versions = [];
  });
  LIB.keyMap = new Map(r.keyMap); LIB.shortMap = new Map(r.shortMap); LIB.titleMap = new Map(r.titleMap);
  return true;
}
/* Otzaria's commentaries on their base books: the engine matched the books by name and made the
   labels (lib_links → otz); here only the user's own links are respected */
function otzAugment(){
  if (!OTZ.ready || S.otzOff) return;
  const r = LIB.linkCore; if (!r || r.of !== LIB.files || !r.otzOn) return;
  let added = 0;
  for (const [si, ti, role, lab] of r.otz) {
    const src = LIB.files[si], tgt = LIB.files[ti];
    if (!src || !tgt || src.role === 'version' || (S.overrides || {})[src.path] !== undefined) continue;
    if (tgt.target === src.id || src.target === tgt.id) continue;
    if (src.target != null) { const old = LIB.files[src.target]; old.children = old.children.filter(x => x !== src.id); }
    src.target = tgt.id; src.role = role; src.otz = true; src.label = lab;
    src.group = src.group && src.group !== 'פירושים' ? src.group : 'קישורי אוצריא';
    tgt.children.push(src.id); added++;
  }
  OTZ.added = added;
}
