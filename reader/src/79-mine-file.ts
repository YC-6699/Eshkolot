/* =====================================================================
   האשכול שלי – a book that is written, as a file of its own (".eshkolot", the owner's request, Dec 31 2026): the
   user keeps it where he likes, carries it to another computer, and opens it from anywhere — the list of the books
   he writes, or a double click in Windows (86-pack-files.js; the library files have the same extension, and the
   engine says which a file is). The engine writes and reads the files (crates/okcore/src/mine/docfile.rs).
   A book saved so is tied to its file: it is kept in the program as every book, and its file is written again
   while he writes, a little after each save. A file that was changed elsewhere is never written over: when the
   book here was not changed meanwhile its new text is taken, and else the user is asked which of the two stays —
   the other is kept among the book's earlier versions.
   Here too: the instructions for an AI program (his request of the same day), by which it makes of a Word file a file
   that opens here as a book (the engine's easy.rs and ai_book.md).
   ===================================================================== */
/** the files of the books, by the documents' numbers (null = the book has none); `timers` = a file waits to be written; `run` = being written now, `next` = to be written again after it; `said` = told once */
const MFILE: { at: Map<number, Engine.MineFile | null>; timers: Map<number, number>; run: Map<number, Promise<unknown>>; next: Map<number, Promise<Engine.MineFile | null>>; said: Set<string> }
  = { at: new Map(), timers: new Map(), run: new Map(), next: new Map(), said: new Set() };
const mfileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const mfileWhen = (t: number): string => new Date(t).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The file gets the text the engine keeps now → what became of it. */
async function writeFileSync(id: number, quiet = false): Promise<Engine.MineFile | null> {
  clearTimeout(MFILE.timers.get(id));
  MFILE.timers.delete(id);
  // a disk that does not answer holds one request of a book, and one more that waits for it, however long it takes
  const run = MFILE.run.get(id);
  if (run) {
    const next = MFILE.next.get(id) ?? run.then(() => { MFILE.next.delete(id); return writeFileSync(id, quiet); });
    MFILE.next.set(id, next);
    return next;
  }
  const mine = writeFileNow(id, quiet);
  MFILE.run.set(id, mine.finally(() => { MFILE.run.delete(id); }));
  return mine;
}
async function writeFileNow(id: number, quiet: boolean): Promise<Engine.MineFile | null> {
  let st: Engine.MineFile | null;
  try { st = await DESK.call('mine_file_sync', { id }); } catch (e) { console.warn('book file', e); return MFILE.at.get(id) ?? null; }
  MFILE.at.set(id, st);
  if (st && !quiet) writeFileSay(id, st);
  wrPage(id)?.file();
  return st;
}
/** a file that cannot be written is told of once, until it is well again */
function writeFileSay(id: number, st: Engine.MineFile): void {
  const nm = mfileName(st.path);
  const say = st.state === 'missing' ? `הקובץ "${nm}" אינו במקומו, ולכן אינו מתעדכן. הספר עצמו שמור בתוכנה.`
    : st.state === 'changed' ? `הקובץ "${nm}" השתנה מחוץ לתוכנה. בחלונית "מידע" אפשר לבחור איזה נוסח יישאר.`
      : st.state === 'error' ? `הקובץ "${nm}" לא נכתב. ${st.why}` : '';
  const key = id + '|' + st.state;
  if (!say) { for (const k of [...MFILE.said]) if (k.startsWith(id + '|')) MFILE.said.delete(k); return; }
  if (MFILE.said.has(key)) return;
  MFILE.said.add(key);
  toast(say, 8000);
}
/** the document was saved: its file, when it has one, is written a little later (not at every save: a few seconds apart) */
function writeFileTouch(id: number): void {
  if (!MFILE.at.get(id) || MFILE.timers.has(id)) return;
  MFILE.timers.set(id, window.setTimeout(() => { void writeFileSync(id); }, 12000));
}
/** A document is opened in its tab: its file may have been changed meanwhile, at another computer. */
async function writeFileCheck(id: number): Promise<void> {
  const st = await writeFileSync(id, true);
  if (st?.state === 'changed') await bookFileOpen(st.path);
  else if (st) writeFileSay(id, st);
}

/** Saves the document as a file, at the place the user chooses; from now on the file follows it. */
async function writeFileSave(id: number, title: string): Promise<void> {
  await writeFlush(id);
  const p: unknown = await DESK.saveAs(wrFileName(title) + '.' + PACK_EXT);
  if (typeof p !== 'string' || !p) return;
  const path = PACK_FILE_RE.test(p) ? p : p + '.' + PACK_EXT;
  try { MFILE.at.set(id, await DESK.call('mine_file_save', { id, path })); } catch (e) { toast('השמירה נכשלה: ' + mineErr(e), 7000); return; }
  wrPage(id)?.file();
  toast(`הספר נשמר בקובץ "${mfileName(path)}". מעכשיו הקובץ מתעדכן מעצמו בזמן הכתיבה.`, 6000);
}
async function writeFileOff(id: number): Promise<void> {
  try { await DESK.call('mine_file_off', { id }); } catch (e) { toast(mineErr(e), 5000); return; }
  MFILE.at.set(id, null);
  wrPage(id)?.file();
}
/** what the editor's page asks and does with its document's file */
const writeFileHost = {
  async state(id: number): Promise<Engine.MineFile | null> { return MFILE.at.has(id) ? MFILE.at.get(id) ?? null : writeFileSync(id); },
  save: writeFileSave,
  async sync(id: number): Promise<void> { if (MFILE.at.get(id)) await writeFileSync(id); },
  off: writeFileOff,
  show(path: string): void { DESK.call('reveal', { path }).catch((e: unknown) => toast(mineErr(e), 5000)); },
  async choose(path: string): Promise<void> { await bookFileOpen(path); },
};

/** The book here and the one in the file each have a text of their own: which stays → null = neither, for now. */
function bookFileAsk(l: Engine.MineFileLook): Promise<'file' | 'ours' | null> {
  return new Promise(res => {
    const row = (k: string, ic: string, t: string, d: string): string => `<button class="nwtile mftile" data-k="${k}"><span class="mfic">${ICON(ic)}</span><b>${t}</b><small>${d}</small></button>`;
    const body = need(openPanel(`"${l.title || 'ללא שם'}": יש שני נוסחים`, `<div class="mnform">
        <p class="mnhint">הנוסח שבקובץ אינו הנוסח שבתוכנה. בחרו באיזה מהם להמשיך. הנוסח השני לא יימחק: הוא יישמר ב"גרסאות קודמות" של הספר.</p>
        <div class="nwtiles">${row('file', 'file', 'הנוסח שבקובץ', `השתנה לאחרונה: ${mfileWhen(l.mt)}`)}${row('ours', 'pen', 'הנוסח שבתוכנה', `השתנה לאחרונה: ${mfileWhen(l.mine)}`)}</div>
        <div class="row"><button class="pbtn" id="mfNo">לא עכשיו</button></div></div>`, 'mnpanel'), 'the window');
    let done = false;
    const end = (v: 'file' | 'ours' | null): void => { if (done) return; done = true; closePanel(); res(v); };
    $$('[data-k]', body).forEach(b => b.onclick = () => end(b.dataset['k'] === 'file' ? 'file' : 'ours'));
    need($('#mfNo', body), '#mfNo').onclick = () => end(null);
    need($('#pclose'), '#pclose').addEventListener('click', () => end(null), { once: true });
  });
}
/** Opens a book file in the editor → false = the file is no book that is written (a library file, perhaps). */
async function bookFileOpen(path: string): Promise<boolean> {
  let l: Engine.MineFileLook | null;
  try {
    l = await DESK.call('mine_file_look', { path });
    if (!l) return false;
    // what is written in it now and not saved yet counts too
    if (l.id && WR.frames.has(l.id)) { await writeFlush(l.id); l = await DESK.call('mine_file_look', { path }); }
  } catch (e) { toast(mineErr(e), 7000); return true; }
  if (!l) return false;
  const keep = l.state === 'both' ? await bookFileAsk(l) : null;
  if (l.state === 'both' && !keep) { writeOpen(l.id); return true; }
  let o: Engine.MineFileOpened;
  try { o = await DESK.call('mine_file_open', { path, keep }); } catch (e) { toast(mineErr(e), 7000); return true; }
  if (l.state === 'easy') { await bookFileMade(o); return true; }
  await writeTitles();
  writeRenamed(o.id, o.title);
  docsRedraw();
  // the editor that is open on it reads the text that came in
  if (o.taken) WR.frames.get(o.id)?.contentWindow?.location.reload();
  await writeFileSync(o.id);
  if (!LIB.ready) {
    // a computer with no library yet: the book is kept, and opens from the Eshkol when there is one
    toast(`הספר "${o.title}" נשמר בתוכנה. אחרי בחירת הספרייה הוא יחכה לכם ב${MINE_NAME}, בכתיבת ספר.`, 9000);
    return true;
  }
  writeOpen(o.id, o.title);
  if (l.state === 'file') toast('הקובץ חדש יותר מהנוסח שהיה בתוכנה, והוא נפתח. הנוסח הקודם שמור ב"גרסאות קודמות".', 7000);
  return true;
}
/** A book an AI program wrote by the instructions became a new book: it opens, and what was not written as they say is
    told, in words that can be sent back to the AI as they are. */
async function bookFileMade(o: Engine.MineFileOpened): Promise<void> {
  await writeTitles();
  docsRedraw();
  if (LIB.ready) writeOpen(o.id, o.title);
  if (!o.taken) { toast('מהקובץ הזה כבר נעשה ספר, והוא נפתח.', 6000); return; }
  if (!o.notes.length) { toast(`הספר "${o.title}" נוסף לכתיבת ספר, ומעכשיו הוא נשמר בתוכנה.`, 7000); return; }
  const body = need(openPanel('הספר נפתח, ויש מה לבדוק', `<div class="mnform mfnotes">
      <p class="mnhint">המקומות האלה בקובץ לא נכתבו לפי ההוראות. המילים עצמן נמצאות בספר. אפשר לתקן בעריכה, או להעתיק את הרשימה ל־AI ולבקש ממנו קובץ מתוקן.</p>
      <ul>${o.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>
      <div class="row"><button class="pbtn pri" id="mfCopy">העתקת הרשימה</button><button class="pbtn" id="mfOk">סגירה</button></div></div>`, 'mnpanel'), 'the window');
  need($('#mfCopy', body), '#mfCopy').onclick = () => {
    void navigator.clipboard.writeText('בקובץ שהכנת יש דברים שלא נכתבו לפי ההוראות. תקן אותם, ומסור קובץ חדש ושלם:\n' + o.notes.join('\n'));
    toast('הרשימה הועתקה');
  };
  need($('#mfOk', body), '#mfOk').onclick = closePanel;
}
/** The instructions for an AI program: the user gives them to it together with a Word file, and gets back a book. */
function aiGuideWindow(): void {
  const body = need(openPanel('הכנת ספר מ־Word בעזרת AI', `<div class="mnform mfai">
      <ol>
        <li>שומרים את קובץ ההוראות. כתוב בו ל־AI כל מה שאפשר לעשות בספר, ואיך כותבים את זה.</li>
        <li>נותנים ל־AI את קובץ ה־Word ואת קובץ ההוראות, ומבקשים: "הכן מקובץ ה־Word ספר לפי קובץ ההוראות".</li>
        <li>את הקובץ שהוא מחזיר פותחים בלחיצה כפולה, או כאן ב"פתיחת קובץ".</li>
      </ol>
      <p class="mnhint">מתאים לכל תוכנת AI שאפשר לצרף לה קבצים. קובץ ה־Word נמסר לה על ידכם, והתוכנה עצמה לא שולחת דבר. כדאי לעבור על הספר אחרי ההמרה: AI עלול לטעות.</p>
      <div class="row"><button class="pbtn pri" id="aiSave">שמירת קובץ ההוראות…</button><button class="pbtn" id="aiCopy">העתקת ההוראות</button><button class="pbtn" id="aiOpen">פתיחת קובץ…</button></div></div>`, 'mnpanel'), 'the window');
  need($('#aiSave', body), '#aiSave').onclick = () => { void (async () => {
    const p: unknown = await DESK.saveAs('הוראות ל-AI - ספר של @@APP_NAME@@.txt');
    if (typeof p !== 'string' || !p) return;
    const path = /\.(txt|md)$/i.test(p) ? p : p + '.txt';
    try { await DESK.call('mine_ai_guide', { path }); } catch (e) { toast(mineErr(e), 7000); return; }
    toast(`ההוראות נשמרו בקובץ "${mfileName(path)}"`, 5000);
  })(); };
  need($('#aiCopy', body), '#aiCopy').onclick = () => { void (async () => {
    try { await navigator.clipboard.writeText(await DESK.call('mine_ai_guide', {})); toast('ההוראות הועתקו'); } catch (e) { toast(mineErr(e), 5000); }
  })(); };
  need($('#aiOpen', body), '#aiOpen').onclick = () => { closePanel(); void bookFilePick(); };
}
/** "פתיחת קובץ…" of the list of the books he writes */
async function bookFilePick(): Promise<void> {
  const p: unknown = await DESK.pick(false, 'פתיחת קובץ @@APP_NAME@@', [...PACK_EXTS, 'txt', 'xml', 'zip']);
  if (typeof p !== 'string' || !p || await bookFileOpen(p)) return;
  if (PACK_FILE_RE.test(p)) await window.pksAddFile?.(p);
  else toast('הקובץ אינו ספר של התוכנה', 5000);
}
