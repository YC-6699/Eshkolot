/* =====================================================================
   מקומות הספרייה: התיקיות שהמשתמש בחר + אוצריא (תיקייה ומאגר db), לא חובה.
   בוחרים פעם אחת (מסך "בחירת מקומות הספרייה"); אחר כך הכל נפתח לבד.
   שום נתיב אינו קבוע בתוכנה – כל מחשב והתיקיות שלו.
   ===================================================================== */
// Otzaria's places are optional. `guess` holds the installer's usual location; it is used only if it exists.
const FIXED = [
  { key: 'otz', label: 'אוצריא – תיקיית הספרייה', hint: 'התיקייה otzaria_latest (או התיקייה שמעליה)', name: 'otzaria_latest', alt: ['Otzaria', 'אוצריא'], guess: ['C:\\Otzaria\\otzaria_latest'], kind: 'dir', mine: false, otz: true },
  { key: 'otzdb', label: 'אוצריא – מאגר ספרים (‎.db‎)', hint: 'קובץ מאגר בפורמט של אוצריא', kind: 'file', mine: false, otz: true },
];
// a folder with this name inside one of the user's folders is an inbox: files copied into it are picked up by themselves
const INBOX_DIR = 'קבצים חדשים';
const FX = { handles: {}, dirs: [], inbox: null, inboxSig: null, timer: null };
const JUNK = /^(~\$|~WRL|\.)|\.tmp$|^install-log\.txt$|^desktop\.ini$/i;
// ---- where the choices are kept: plain paths in the program's settings (fxLoad, fxSave, fxPickDir: 33-desktop.js)
const fxWhere = h => (h && h.path) || (h && h.name) || '';
// ---- the user's folders
async function fxAddDir(){
  const h = await fxPickDir(); if (!h) return false;
  if (FX.dirs.some(d => fxWhere(d) === fxWhere(h))) { toast('התיקייה כבר בספרייה'); return false; }
  FX.dirs.push(h); await fxSave();
  deskSearchRoot(h.path, true); // the files search looks in the library's folders too
  return true;
}
async function fxRemoveDir(i){ const p = FX.dirs[i] && FX.dirs[i].path; FX.dirs.splice(i, 1); await fxSave(); if (p) deskSearchRoot(p, false); }
// the Otzaria handle may be the folder above otzaria_latest, otzaria_latest itself or its "אוצריא" folder: find the books folder and the links folder
async function fxOtzDirs(h){
  let base = h;
  try { base = await h.getDirectoryHandle('otzaria_latest'); } catch(e) {}
  let books = null; try { books = await base.getDirectoryHandle('אוצריא'); } catch(e) {}
  if (!books && h.name === 'אוצריא') books = h;
  return { books: books || base, links: base };
}
async function fxRoots(){
  const roots = [];
  // two folders with the same name (in different places) get different names in the library
  const uniq = n => { let x = n, i = 2; while (roots.some(r => r.name === x)) x = `${n} (${i++})`; return x; };
  for (const h of FX.dirs) roots.push({ name: uniq(h.name), handle: h, mine: true, extra: true, inbox: INBOX_DIR });
  // single files the program mirrors: a place for the files of each folder (74-mine-books.ts)
  for (const r of mineFileRoots()) roots.push({ ...r, name: uniq(r.name) });
  for (const s of FIXED) {
    const h = FX.handles[s.key]; if (!h) continue;
    if (s.kind === 'file') roots.push({ name: uniq(dbRootName(h.name)), handle: h, mine: s.mine, key: s.key });
    else if (s.otz) { const d = await fxOtzDirs(h); roots.push({ name: uniq(d.books.name === 'אוצריא' ? 'אוצריא' : d.books.name), handle: d.books, mine: false, key: s.key, otzBase: d.links }); }
  }
  // all the packs are one place in the library: their books are joined into one tree (41-packs.js)
  if (PACKS.list.length) roots.unshift({ name: PACKS.root, pack: true, mine: false, handle: { kind: 'file', name: PACKS.root, path: null, queryPermission: async () => 'granted', requestPermission: async () => 'granted' } });
  return roots;
}
function fxPlaces(){ return FX.dirs.concat(FIXED.map(s => FX.handles[s.key]).filter(Boolean)).concat(PACKS.list).concat(mineFilesGet()); }
async function fxStart(){
  await fxLoad();
  // (a library of nothing but books imported in the program is a library too: 74-mine-books.ts)
  if (!fxPlaces().length && !(await addedRoot().catch(() => null))) { fxSetup(); return; }
  await fxOpenLibrary(); fxOpened();
}
/* the first screen of a new installation, and later "מקומות הספרייה" in the settings: fxSetup, 43-pack-setup.js */
async function fxOpenLibrary(){
  LIB.roots = await fxRoots();
  await addedPlace(); // the books added in the program itself (09-added-store.ts)
  if (!LIB.roots.length) { fxSetup(); return; }
  // (Otzaria's links come from the engine: otzLoadSaved, 33-desktop.js)
  await scanLibrary(); afterScan(); fxStartInbox();
  addedMoveOld(); // books an older version kept in the window's storage go to the engine, in the background (09-added-store.ts)
}
// --- inbox: new files are picked up by themselves ---
async function fxInboxHandle(){
  for (const r of LIB.roots) {
    if (!r.inbox || !r.handle) continue;
    try { return { root: r, h: await r.handle.getDirectoryHandle(r.inbox) }; } catch(e) {}
  }
  return null;
}
async function fxInboxTick(force){
  if (FX.busy || !LIB.ready) return;
  const ib = FX.inbox || (FX.inbox = await fxInboxHandle()); if (!ib) return;
  FX.busy = true;
  try {
    const sig = await folderSig(ib.h);
    if (FX.inboxSig != null && sig !== FX.inboxSig) {
      const before = new Set(LIB.files.map(f => f.path));
      ib.root.raw = null; // re-read only this folder
      await scanLibrary({ keepRaw: true }); afterScanQuiet();
      const added = LIB.files.filter(f => f.supported && !before.has(f.path));
      toast(added.length ? `נקלטו ${added.length} קבצים חדשים: ${added.slice(0, 3).map(f => f.title).join(', ')}${added.length > 3 ? '…' : ''}` : 'תיקיית הקליטה עודכנה', 6000);
      if (!INDEX.building) buildIndex();
      if (ST.bookId == null && location.hash.length < 2) renderHome();
    }
    FX.inboxSig = sig;
  } catch(e) { console.warn('inbox', e); FX.inbox = null; }
  FX.busy = false;
}
function fxStartInbox(){
  clearInterval(FX.timer); FX.inbox = null; FX.inboxSig = null;
  if (!isMainWin()) return; // the main window takes in the inbox's files
  fxInboxTick(); FX.timer = setInterval(fxInboxTick, 15000);
  if (!fxStartInbox.focus) { fxStartInbox.focus = true; window.addEventListener('focus', () => fxInboxTick()); }
}

