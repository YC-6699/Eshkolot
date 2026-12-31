/* =====================================================================
   ספרים שהוספתי – שמירה בתוך התוכנה (בלי צורך לגעת בתיקיות).
   The window of adding books is the Eshkol's (האשכול שלי ← ספרים שהוספתי, 74-mine-books.ts); here: the place's
   name, what an older version kept, and files dropped on the window.
   ===================================================================== */
const ADDED_ROOT = 'ספרים שהוספתי';
/** the files an older version kept in the window's own storage (09-added-store.ts sends them to the engine, once) */
async function addedFiles(){ try { const db = await IDB.open(); return await new Promise(res => { const out = []; const rq = db.transaction('files').objectStore('files').openCursor(); rq.onsuccess = () => { const c = rq.result; if (!c) return res(out); out.push({ key: c.key, ...c.value }); c.continue(); }; rq.onerror = () => res(out); }); } catch(e) { return []; } }
/** after a scan that only added or removed books while the program is open (afterScan: after a whole one) */
function afterScanQuiet(){
  refsRefresh(); buildSynIndex(); loadIndex();
  libShowAgain();                  // the open book is read again and drawn where it was (09-renumber.ts)
  umRefresh();                     // the user's notes are looked for again in the books' text of now (75-mine-marks.ts)
  setTimeout(corpBooksPrep, 2500); // the lists of the "choose a text" window (34-clean-look.js)
  setTimeout(fastSync, 2000);      // the engine's index keeps in step with the library (40-fast-search.js)
  if (!LOCKS.busy) setTimeout(lockAuto, 1500);   // Otzaria's library may have been updated while the program is open (85-locks.ts)
}
document.addEventListener('dragover', ev => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) ev.preventDefault(); });
// a library file (app.json → packExt, ".eshkolot": a whole library or an update to one, told apart by what is inside;
// the older .okpack / .okdelta are still taken) is never a book: dropped anywhere, it goes to the library's import
// (the window gets no path for a dropped file, so the user picks it once more in the import's own file window)
const PACK_EXT = '@@PACK_EXT@@';
const PACK_EXTS = [PACK_EXT, 'okpack', 'okdelta'];
const PACK_FILE_RE = new RegExp('\\.(' + PACK_EXTS.join('|') + ')$', 'i');
function packFilesSplit(list){ const all = [...(list || [])]; return { packs: all.filter(f => PACK_FILE_RE.test(f.name)), books: all.filter(f => !PACK_FILE_RE.test(f.name)) }; }
async function packFilesDropped(packs){
  // a book that is written (79-mine-file.ts) is a zip, or an AI's text, which begins with a tag; anything else is a library
  if (/^\uFEFF?(PK|\s*[<`])/.test(await packs[0].slice(0, 200).text().catch(() => ''))) {
    if (await okConfirm(`"${packs[0].name.replace(PACK_FILE_RE, '')}" הוא ספר לכתיבה.\nבחלון שייפתח בחרו אותו שוב, והוא ייפתח.`, { title: 'פתיחת ספר', ok: 'בחירת הקובץ' })) void bookFilePick();
    return;
  }
  const f = packs[0], upd = /\.okdelta$/i.test(f.name) || /^עדכון/.test(f.name), nm = f.name.replace(PACK_FILE_RE, '');
  const size = f.size >= 1073741824 ? (f.size / 1073741824).toFixed(1) + ' ג\'יגה' : Math.max(1, Math.round(f.size / 1048576)) + ' מגה';
  const ok = await okConfirm(upd
    ? `"${nm}" הוא קובץ עדכון לספרייה שכבר מותקנת, ולא ספר.\nבחלון שייפתח בחרו אותו שוב, והתוכנה תעדכן את הספרייה.`
    : `"${nm}" הוא קובץ ספרייה (${size}), ולא ספר.\nבחלון שייפתח בחרו אותו שוב, והתוכנה תעתיק אותו אליה ותוסיף את הספרים שבו לרשימה.`,
    { title: upd ? 'עדכון ספרייה' : 'ייבוא ספרייה', ok: 'בחירת הקובץ' });
  if (!ok) return;
  setOpenAt(['lib', 'places']);
  for (let i = 0; i < 50; i++) { const b = document.getElementById('pkAddFile'); if (b && !b.disabled) { b.click(); return; } await new Promise(r => setTimeout(r, 100)); }
}
document.addEventListener('drop', ev => {
  if (!(ev.dataTransfer && ev.dataTransfer.files.length)) return;
  ev.preventDefault();
  const r = packFilesSplit(ev.dataTransfer.files);
  if (r.books.length) mineDropped(r.books); // imported into the program (74-mine-books.ts)
  if (r.packs.length) packFilesDropped(r.packs);
});

