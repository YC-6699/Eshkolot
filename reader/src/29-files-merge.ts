/* =====================================================================
   החיפוש בקבצים אוחד לחיפוש האחד (the owner's decision, Dec 21 2026: a book of a pack and a file the user
   attached are one and the same for the search). The folders the files search had are the library's own
   folders ("מהתיקיות שלך"): shown in the library, opened in the reader, searched by the search in the books.
   The engine's files index still looks at the library's folders (`deskSearchRoot`, 33-desktop.js) for one thing:
   the OCR of scanned PDFs, whose text the engine then gives to the book (booktext.rs `ocr_put`).
   ===================================================================== */

/** Once: the folders that only the files search had become folders of the library.
    @param dirs the library's folders as kept (paths); returned with the files search's folders added
    @param always also on the test server, whose one engine holds the folders of every test before (its tests ask so) */
async function filesRootsMerge(dirs: string[], always = false): Promise<string[]> {
  if (DESK.store.get('filesMerged') || (!DESK.T && !always)) return dirs;
  let roots: { path: string }[];
  try { roots = (await DESK.call('settings', {})).roots; } catch(e) { return dirs; }   // the engine answers at the next start
  const out = dirs.slice();
  for (const r of roots) if (r.path && !out.includes(r.path)) out.push(r.path);
  DESK.store.set('extra', out);
  DESK.store.set('filesMerged', true);
  return out;
}
