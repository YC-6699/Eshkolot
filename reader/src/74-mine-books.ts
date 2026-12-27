/* =====================================================================
   האשכול שלי ← ספרים שהוספתי (the owner's design, Dec 2026). A book of the user's own comes into the program in one
   of two ways, and the page says in a line what each means:
     ייבוא   the program keeps a copy of its own (the engine's folder of added books, added.rs): the user's file is
             only read, and may be moved or deleted afterwards; files, or a whole folder with the folders in it;
     שיקוף   the program shows the file from where it lies, copying nothing: a folder (the library's own folders,
             FX.dirs) or single files (`mineFiles` of the desktop's store: a place of the library for the files of
             each folder, Root.only). A change of the file is seen at once; a file that was moved or deleted is
             shown here as "הקובץ לא נמצא" until it is found again.
   The list under them is everything that was added: folders and books, each with what can be done with it (its
   details: name, author, "a commentary on…"; a newer file in its place; into a folder; from mirroring to a copy;
   out of the program). The program never changes, moves or deletes a file of the user's.
   In the library's list all of them are in one top folder, the last: "ספרים שהוספתי" (61-own-sections.js).
   ===================================================================== */
const MINE_EXTS = ['txt', 'docx', 'doc', 'odt', 'pdf', 'json'];
const MB: { info: Engine.AddedInfo | null; open: Set<string>; busy: string; gone: Set<string>; show: 'all' | 'in' | 'mir' } = {
  info: null, open: new Set(), busy: '', gone: new Set(), show: 'all',
};

/** the library's own folders as 29-library-roots.js keeps them (plain JS: what is read of them here is said here) */
interface MinePlaces { dirs: Reader.Handle[]; gone?: string[] }
const minePlaces = (): MinePlaces => FX;

/* ---------- single files the program mirrors ---------- */
/** their full paths, kept with the library's places */
function mineFilesGet(): string[] {
  const v: unknown = DESK.store.get('mineFiles');
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [];
}
function mineFilesSet(list: string[]): void { DESK.store.set('mineFiles', [...new Set(list)]); }
/** a full path as its folder and its name */
function mineSplit(p: string): [string, string] {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i < 0 ? ['', p] : [p.slice(0, i) || p.slice(0, i + 1), p.slice(i + 1)];
}
/** the places of the library these files make: one for the files of each folder (fxRoots, 29-library-roots.js, names them apart) */
function mineFileRoots(): Reader.Root[] {
  const by = new Map<string, string[]>();
  for (const p of mineFilesGet()) {
    const [dir, name] = mineSplit(p); if (!dir || !name) continue;
    const l = by.get(dir); if (l) l.push(name); else by.set(dir, [name]);
  }
  return [...by].map(([dir, only]) => ({ name: (DESK.baseName(dir) || '').replace(/[:/\\]/g, '') || 'קבצים', handle: new DESK.DDirHandle(dir), mine: true, only }));
}
/** the place of the library that a mirrored file's folder is */
const mineRootOfDir = (dir: string) => LIB.roots.find(r => !!r.only && !!r.handle && r.handle.path === dir);
/** a mirrored file's path in the library, when its place is there */
function mineLibPathOf(disk: string): string | null {
  const [dir, name] = mineSplit(disk), r = mineRootOfDir(dir);
  return r ? r.name + '/' + name : null;
}

/* ---------- what the user wrote of a book: its name and its author ---------- */
/** a book as the scan made it takes the name the user gave it (scanLibrary, 01-core.js) */
function mineMetaOn(rec: Reader.Book): void {
  const m = S.mineMeta && S.mineMeta[rec.path]; if (!m) return;
  if (m.title) rec.title = m.title;
  if (m.author) rec._author = m.author;
}
/** the names the user gave books of a place, as the scan takes them: the engine then knows the book by that name
    (the list's search, the links by name) and by its own as an old one */
function mineNamed(root: string): { named?: string[] } {
  const named: string[] = [];
  for (const [path, m] of Object.entries(S.mineMeta || {})) if (m && typeof m.title === 'string' && m.title && path.startsWith(root + '/')) named.push(path.slice(root.length + 1), m.title);
  return named.length ? { named } : {};
}
/** a book or a folder got another path: what is kept by the path goes with it (the notes too, in the engine) */
async function minePathMoved(from: string, to: string, title?: string): Promise<void> {
  if (from === to) return;
  const under = (p: string) => p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : null;
  const maps: (Record<string, unknown> | undefined)[] = [S.mineMeta, S.overrides, S.bookFs, S.bookCfs, S.catMap, S.notes];
  for (const m of maps) if (m) for (const k of Object.keys(m)) { const n = under(k); if (n) { m[n] = m[k]; delete m[k]; } }
  for (const o of Object.values(S.overrides || {})) if (o && typeof o === 'object') { const n = under(o.path); if (n) o.path = n; }
  if (S.favs) S.favs = S.favs.map(p => under(p) ?? p);
  const places: (Reader.Place | null | undefined)[] = [...(S.bookmarks || []), ...(S.history || [])].map(k => k.params);
  for (const t of S.tabs || []) places.push(t.params);
  for (const p of places) if (p && typeof p['p'] === 'string') { const n = under(p['p']); if (n) p['p'] = n; }
  save();
  await DESK.call('mine_marks_move', title ? { from, to, title } : { from, to });
}

/* ---------- the library after a change ---------- */
/** the list of books is read again: with `places` when a place was added or taken out */
async function mineRescan(places: boolean): Promise<void> {
  if (!LIB.ready) { if (places && (await fxRoots()).length) { await fxOpenLibrary(); fxOpened(); } return; }
  if (places) LIB.roots = await fxRoots();
  await addedPlace();
  await scanLibrary(); afterScanQuiet();
}
function mineBusy(text: string): void {
  MB.busy = text;
  const el = $('#mbBusy'); if (el) { el.textContent = text; el.hidden = !text; }
}
const mineErr = (e: unknown): string => e instanceof Error ? e.message : String(e);

/* ---------- import: the program's own copy ---------- */
/** copies files of the computer into a folder of the added books → the places they got */
async function mineTake(srcs: { src: string; name: string }[], what: string): Promise<string[]> {
  const got: string[] = [], bad: string[] = [];
  for (const [i, x] of srcs.entries()) {
    mineBusy(srcs.length > 1 ? `${what} ${i + 1} מתוך ${srcs.length}…` : what + '…');
    try { got.push(await DESK.call('added_take', x)); } catch (e) { bad.push(DESK.baseName(x.src) + ': ' + mineErr(e)); }
  }
  mineBusy('');
  if (bad.length) void okConfirm((bad.length === 1 ? 'קובץ אחד לא יובא:' : bad.length + ' קבצים לא יובאו:') + '\n' + bad.slice(0, 8).join('\n') + (bad.length > 8 ? '\n…' : ''), { title: 'ייבוא', cancel: '' });
  return got;
}
const mineIsBook = (name: string) => SUPPORTED.test(name) && !JUNK.test(name);
/** the files chosen in the system's window go into the folder `into` of the added books */
async function mineImportFiles(into = ''): Promise<void> {
  const picked = await DESK.pickMany('ייבוא ספרים לתוכנה', MINE_EXTS);
  const srcs = picked.filter(p => mineIsBook(DESK.baseName(p) || '')).map(p => ({ src: p, name: (into ? into + '/' : '') + DESK.baseName(p) }));
  if (!srcs.length) { if (picked.length) toast('הקבצים שנבחרו אינם ספרים שהתוכנה מציגה'); return; }
  const got = await mineTake(srcs, 'מייבא ספר');
  if (!got.length) return;
  await mineRescan(false);
  toast(got.length === 1 ? 'הספר יובא לתוכנה' : `${got.length} ספרים יובאו לתוכנה`);
  mineBooksRedraw();
}
/** the books of a folder of the computer, with the folders in it, as they are arranged there */
async function mineFolderSrcs(dir: string, into: string): Promise<{ src: string; name: string }[]> {
  const sep = dir.includes('\\') ? '\\' : '/', base = dir.replace(/[\\/]+$/, ''), top = DESK.baseName(dir) || 'תיקייה';
  const list = await DESK.call('fs_walk', { path: dir });
  return list.filter(x => mineIsBook(x.p.split('/').pop() || '') && !x.p.split('/').some(s => s.startsWith('.')))
    .map(x => ({ src: base + sep + x.p.split('/').join(sep), name: (into ? into + '/' : '') + top + '/' + x.p }));
}
async function mineImportFolder(into = ''): Promise<void> {
  const dir = await DESK.pick(true, 'ייבוא תיקייה לתוכנה'); if (!dir) return;
  mineBusy('קורא את התיקייה…');
  let srcs: { src: string; name: string }[] = [];
  try { srcs = await mineFolderSrcs(dir, into); } catch (e) { mineBusy(''); toast('התיקייה לא נקראה: ' + mineErr(e), 6000); return; }
  mineBusy('');
  if (!srcs.length) { toast('לא נמצאו בתיקייה ספרים שהתוכנה מציגה'); return; }
  if (srcs.length > 200 && !(await okConfirm(`בתיקייה ${srcs.length.toLocaleString()} ספרים. התוכנה תעתיק את כולם אליה.`, { title: 'ייבוא תיקייה', ok: 'ייבוא' }))) return;
  const got = await mineTake(srcs, 'מייבא ספר');
  if (!got.length) return;
  await mineRescan(false);
  toast(`${got.length.toLocaleString()} ספרים יובאו לתוכנה`);
  mineBooksRedraw();
}
/** files dropped on the window: the window has only their bytes, so they are always imported */
async function mineDropped(files: File[]): Promise<void> {
  const books = files.filter(f => mineIsBook(f.name));
  if (!books.length) { toast('הקבצים שנגררו אינם ספרים שהתוכנה מציגה'); return; }
  mineOpen('books');
  const have = new Set((await DESK.call('added_info', {})).files.map(f => f.name));
  let n = 0;
  for (const [i, f] of books.entries()) {
    mineBusy(books.length > 1 ? `מייבא ספר ${i + 1} מתוך ${books.length}…` : 'מייבא ספר…');
    let name = f.name;
    for (let k = 2; have.has(name); k++) name = f.name.replace(/(\.[^.]+)?$/, ` (${k})$1`);
    try { await addedSend(f, name); have.add(name); n++; } catch (e) { toast(`"${f.name}" לא יובא: ${mineErr(e)}`, 8000); }
  }
  mineBusy('');
  if (!n) return;
  await mineRescan(false);
  toast(n === 1 ? 'הספר יובא לתוכנה' : `${n} ספרים יובאו לתוכנה`);
  mineBooksRedraw();
}

/* ---------- mirroring: the file stays where it is ---------- */
/** a file that lies inside a mirrored folder is in the library already */
const mineInMirrored = (p: string) => minePlaces().dirs.some(h => !!h.path && (p.startsWith(h.path.replace(/[\\/]+$/, '') + '\\') || p.startsWith(h.path.replace(/[\\/]+$/, '') + '/')));
async function mineMirrorFiles(): Promise<void> {
  const picked = (await DESK.pickMany('שיקוף ספרים מהמחשב', MINE_EXTS)).filter(p => mineIsBook(DESK.baseName(p) || ''));
  if (!picked.length) return;
  const have = mineFilesGet(), fresh = picked.filter(p => !have.includes(p) && !mineInMirrored(p));
  if (!fresh.length) { toast(picked.length === 1 ? 'הספר כבר בתוכנה' : 'הספרים כבר בתוכנה'); return; }
  mineFilesSet(have.concat(fresh));
  await mineRescan(true);
  toast(fresh.length === 1 ? 'הספר מוצג מהמקום שלו במחשב' : `${fresh.length} ספרים מוצגים מהמקום שלהם במחשב`);
  mineBooksRedraw();
}
async function mineMirrorFolder(): Promise<void> {
  if (!(await fxAddDir())) return;
  await mineRescan(true);
  toast('התיקייה מוצגת מהמקום שלה במחשב');
  mineBooksRedraw();
}

/* ---------- the list ---------- */
interface MbRow {
  kind: 'dir' | 'book';
  /** how it came: the program's copy, a mirrored folder (or what is in one), a mirrored file */
  how: 'in' | 'mdir' | 'mfile';
  name: string;
  /** its path in the library (a missing mirrored thing has none) */
  lib: string | null;
  /** an imported thing: its place among the added books; a mirrored one: its path on the computer */
  at: string;
  depth: number;
  /** the top row of a mirrored folder: its number in FX.dirs, or in FX.gone when `missing` */
  top?: number;
  missing?: boolean;
  size?: number;
  mtime?: number;
  count?: number;
  f?: Reader.Book;
}
/** the rows under a folder of the library (`root/…`), folders first, each folder's rows after it while it is open */
function mineRowsUnder(prefix: string, depth: number, how: 'in' | 'mdir', disk: (rel: string) => string, emptyDirs: string[], out: MbRow[]): number {
  const dirs = new Map<string, number>(), files: Reader.Book[] = [];
  let total = 0;
  for (const f of LIB.files) {
    if (!f.supported || !f.path.startsWith(prefix + '/')) continue;
    total++;
    const rest = f.path.slice(prefix.length + 1), i = rest.indexOf('/');
    if (i < 0) files.push(f); else dirs.set(rest.slice(0, i), (dirs.get(rest.slice(0, i)) || 0) + 1);
  }
  for (const d of emptyDirs) { if (!d.startsWith(prefix + '/')) continue; const rest = d.slice(prefix.length + 1); const n = rest.split('/')[0]; if (n && !dirs.has(n)) dirs.set(n, 0); }
  const rel = (p: string) => p.split('/').slice(1).join('/');
  for (const [name, count] of [...dirs].sort((a, b) => a[0].localeCompare(b[0], 'he', { numeric: true }))) {
    const lib = prefix + '/' + name;
    out.push({ kind: 'dir', how, name, lib, at: disk(rel(lib)), depth, count });
    if (MB.open.has(lib)) mineRowsUnder(lib, depth + 1, how, disk, emptyDirs, out);
  }
  for (const f of files.sort((a, b) => (a.title || a.name).localeCompare(b.title || b.name, 'he', { numeric: true })))
    out.push({ kind: 'book', how, name: f.title || f.name, lib: f.path, at: disk(rel(f.path)), depth, f, ...(f.size != null ? { size: f.size } : {}), ...(f.mtime != null ? { mtime: f.mtime } : {}) });
  return total;
}
function mineRows(): MbRow[] {
  const out: MbRow[] = [];
  // the program's own copies, right at the top
  if (MB.show !== 'mir') mineRowsUnder(ADDED_ROOT, 0, 'in', rel => rel, (MB.info ? MB.info.dirs : []).map(d => ADDED_ROOT + '/' + d), out);
  if (MB.show === 'in') return out;
  // each mirrored folder by its name
  minePlaces().dirs.forEach((h, i) => {
    if (!h.path) return;
    const r = LIB.roots.find(x => x.extra && x.handle === h), name = r ? r.name : h.name;
    const at = h.path, sep = at.includes('\\') ? '\\' : '/', base = at.replace(/[\\/]+$/, '');
    const row: MbRow = { kind: 'dir', how: 'mdir', name, lib: name, at, depth: 0, top: i, count: 0 };
    out.push(row);
    const sub: MbRow[] = [];
    row.count = mineRowsUnder(name, 1, 'mdir', rel => base + sep + rel.split('/').join(sep), [], sub);
    if (MB.open.has(name)) out.push(...sub);
  });
  (minePlaces().gone || []).forEach((p, i) => out.push({ kind: 'dir', how: 'mdir', name: DESK.baseName(p) || p, lib: null, at: p, depth: 0, top: i, missing: true }));
  // the mirrored files
  for (const p of mineFilesGet()) {
    const lib = mineLibPathOf(p), f = lib ? LIB.byPath.get(lib) : undefined;
    if (f && f.supported) out.push({ kind: 'book', how: 'mfile', name: f.title || f.name, lib: f.path, at: p, depth: 0, f, ...(f.size != null ? { size: f.size } : {}), ...(f.mtime != null ? { mtime: f.mtime } : {}) });
    else out.push({ kind: 'book', how: 'mfile', name: mineSplit(p)[1], lib, at: p, depth: 0, missing: true });
  }
  return out;
}
const MINE_HOW: Record<MbRow['how'], [string, string]> = {
  in: ['עותק בתוכנה', 'התוכנה שומרת עותק משלה. הקובץ המקורי אינו נחוץ לה עוד.'],
  mdir: ['שיקוף', 'מוצג מהמקום שלו במחשב. התוכנה אינה מעתיקה ואינה משנה אותו.'],
  mfile: ['שיקוף', 'מוצג מהמקום שלו במחשב. התוכנה אינה מעתיקה ואינה משנה אותו.'],
};
function mineRowHtml(r: MbRow, n: number): string {
  const how = MINE_HOW[r.how], top = r.depth === 0;
  const base = r.f && r.f.target != null ? LIB.files[r.f.target] : undefined;
  const author = r.f ? (S.mineMeta && S.mineMeta[r.f.path]?.author) || '' : '';
  const sub = r.missing ? `<span class="mbmiss">${r.kind === 'dir' ? 'התיקייה לא נמצאה' : 'הקובץ לא נמצא'}</span><bdi dir="ltr">${esc(r.at)}</bdi>`
    : [author ? esc(author) : '', r.f && r.name !== r.f.name ? `<bdi>${esc(r.f.name)}</bdi>` : '', base ? 'פירוש על ' + esc(base.title) : '', r.kind === 'dir' && r.count != null ? (r.count === 1 ? 'ספר אחד' : r.count.toLocaleString() + ' ספרים') : '',
      r.how !== 'in' && top ? `<bdi dir="ltr">${esc(r.at)}</bdi>` : ''].filter(Boolean).join('<i>·</i>');
  const open = r.kind === 'dir' && !!r.lib && MB.open.has(r.lib);
  return `<div class="mbrow ${r.kind} ${r.missing ? 'missing' : ''} ${open ? 'open' : ''}" data-n="${n}" style="--d:${r.depth}" tabindex="0">
      <span class="mbic">${r.kind === 'dir' ? ICON('chev', 'mbchev') + ICON('folder') : ICON(r.f && r.f.ext === 'pdf' ? 'file' : 'book')}</span>
      <div class="mbname"><b>${esc(r.name)}</b>${sub ? `<small>${sub}</small>` : ''}</div>
      <span class="mbhowc">${top || r.missing ? `<span class="mbhow ${r.how === 'in' ? 'in' : 'mir'}" title="${esc(how[1])}">${ICON(r.how === 'in' ? 'copyin' : 'mirror')}${how[0]}</span>` : ''}</span>
      ${r.missing ? `<span class="mbmeta mbfindc"><button class="pbtn mbfind" data-act="locate">${r.kind === 'dir' ? 'איתור התיקייה' : 'איתור הקובץ'}</button></span>`
        : `<span class="mbmeta">${r.kind === 'book' ? `${r.f ? r.f.ext.toUpperCase() : ''}${r.size ? ' · ' + fmtSize(r.size) : ''}` : ''}</span>
      <span class="mbmeta mbdate">${r.mtime ? mineDate(r.mtime) : ''}</span>`}
      <button class="mbmore" data-act="more" title="פעולות" aria-label="פעולות">${ICON('more')}</button>
    </div>`;
}
let mineBooksBody: HTMLElement | null = null;
function mineBooksRedraw(): void {
  const body = mineBooksBody; if (!body || !body.isConnected) return;
  void mineBooksDraw(body);
}
async function mineBooksDraw(body: HTMLElement, arg = ''): Promise<void> {
  mineBooksBody = body;
  if (arg === 'add') { /* the library's button "לספרים שהוספתי" leads here: the two ways are at the top */ }
  if (!body.firstElementChild || !$('.mbk', body)) {
    body.innerHTML = `<div class="mbk">
      <div class="mbways">
        <div class="mbway">
          <div class="mbwh">${ICON('copyin')}<b>ייבוא לתוכנה</b></div>
          <p>התוכנה שומרת אצלה <b>עותק</b> של הספר. הקובץ שלכם נשאר כמו שהוא, ואפשר להעביר או למחוק אותו: הספר יישאר בתוכנה.</p>
          <div class="mbacts"><button class="pbtn pri" id="mbImpF">${ICON('file')}קבצים</button><button class="pbtn" id="mbImpD">${ICON('folder')}תיקייה שלמה</button></div>
        </div>
        <div class="mbway">
          <div class="mbwh">${ICON('mirror')}<b>שיקוף מהמחשב</b></div>
          <p>התוכנה מציגה את הספר <b>מהמקום שלו</b> במחשב, בלי להעתיק. שינוי בקובץ נראה מיד בתוכנה; אם הקובץ יועבר או יימחק, הספר לא יוצג עד שיימצא.</p>
          <div class="mbacts"><button class="pbtn pri" id="mbMirF">${ICON('file')}קבצים</button><button class="pbtn" id="mbMirD">${ICON('folder')}תיקייה שלמה</button></div>
        </div>
      </div>
      <div class="mbbar">
        <div class="mbchips" role="tablist">
          <button data-show="all">הכול</button><button data-show="in">עותקים בתוכנה</button><button data-show="mir">בשיקוף</button>
        </div>
        <span class="mbbusy" id="mbBusy" hidden></span>
        <span class="mngrow"></span>
        <button class="pbtn" id="mbNewDir" title="תיקייה חדשה בין הספרים שיובאו לתוכנה">${ICON('plus')}תיקייה חדשה</button>
      </div>
      <div class="mblist" id="mbList"></div>
      <p class="mbfoot">${ICON('info')}אפשר גם לגרור קבצים אל חלון התוכנה. ברשימת הספרים כל אלה נמצאים בתיקייה "${esc(MINE_CAT)}", האחרונה ברשימה. התוכנה לעולם אינה משנה, מעבירה או מוחקת קובץ שלכם.</p>
    </div>`;
    need($('#mbImpF', body), '#mbImpF').onclick = () => void mineImportFiles();
    need($('#mbImpD', body), '#mbImpD').onclick = () => void mineImportFolder();
    need($('#mbMirF', body), '#mbMirF').onclick = () => void mineMirrorFiles();
    need($('#mbMirD', body), '#mbMirD').onclick = () => void mineMirrorFolder();
    need($('#mbNewDir', body), '#mbNewDir').onclick = () => void mineNewDir('');
    $$('[data-show]', body).forEach(b => b.onclick = () => { const v = b.dataset['show']; MB.show = v === 'in' || v === 'mir' ? v : 'all'; mineBooksRedraw(); });
  }
  mineBusy(MB.busy);
  $$('[data-show]', body).forEach(b => b.classList.toggle('sel', b.dataset['show'] === MB.show));
  const list = need($('#mbList', body), '#mbList');
  if (!LIB.ready) { list.innerHTML = mineEmpty('library', 'הספרייה עוד לא נפתחה', 'אפשר כבר להוסיף ספרים: הם יוצגו כאן כשהספרייה תיפתח.'); return; }
  try { MB.info = await DESK.call('added_info', {}); } catch (e) { console.warn('added_info', e); }
  if (!list.isConnected) return;
  const rows = mineRows();
  list.innerHTML = rows.length ? `<div class="mbhead"><span></span><span>שם</span><span></span><span>סוג וגודל</span><span>עודכן</span><span></span></div>` + rows.map(mineRowHtml).join('')
    : mineEmpty('book', MB.show === 'all' ? 'עוד לא הוספתם ספרים' : MB.show === 'in' ? 'אין ספרים שיובאו לתוכנה' : 'אין ספרים בשיקוף', 'בחרו למעלה: ייבוא לתוכנה, או שיקוף מהמקום שבמחשב.');
  $$<HTMLElement>('.mbrow', list).forEach(el => {
    const r = need(rows[+need(el.dataset['n'], 'row')], 'a row');
    const menu = (x: number, y: number) => cpShow(x, y, mineRowMenu(r));
    el.onclick = ev => {
      const act = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-act]') : null;
      if (act && act.dataset['act'] === 'more') { const b = act.getBoundingClientRect(); ev.stopPropagation(); menu(b.left, b.bottom + 4); return; }
      if (act && act.dataset['act'] === 'locate') { void mineLocate(r); return; }
      if (r.missing) return;
      if (r.kind === 'dir' && r.lib) { if (MB.open.has(r.lib)) MB.open.delete(r.lib); else MB.open.add(r.lib); mineBooksRedraw(); }
      else if (r.lib) { mineLeave(); openBook({ p: r.lib }, ev); }
    };
    el.onkeydown = ev => { if (ev.key === 'Enter' && ev.target === el) el.click(); };
    el.oncontextmenu = ev => { ev.preventDefault(); ev.stopPropagation(); menu(ev.clientX, ev.clientY); };
  });
}

/* ---------- what can be done with a row ---------- */
function mineRowMenu(r: MbRow): CtxRow[] {
  const rows: CtxRow[] = [];
  const topMirror = r.how === 'mdir' && r.depth === 0;
  if (r.missing) {
    rows.push({ t: r.kind === 'dir' ? 'איתור התיקייה…' : 'איתור הקובץ…', ic: 'search', run: () => mineLocate(r) });
    rows.push({ t: 'הסרה מהתוכנה', ic: 'trash', run: () => mineRemove(r) });
    return rows;
  }
  if (r.kind === 'book' && r.f) {
    const f = r.f;
    rows.push({ t: 'פתיחה', ic: 'book', run: () => { mineLeave(); go({ p: f.path }); } });
    rows.push({ t: 'פתיחה בלשונית חדשה', ic: 'plus', run: () => openInNewTab({ p: f.path }) });
    rows.push('-');
    rows.push({ t: 'פרטי הספר…', ic: 'pen', run: () => mineDetails(f) });
    if (r.how === 'in') {
      rows.push({ t: 'עדכון מקובץ חדש…', ic: 'backup', run: () => mineUpdate(r) });
      rows.push({ t: 'העברה לתיקייה…', ic: 'move', run: () => mineMoveTo(r) });
    }
    if (r.how === 'mfile') rows.push({ t: 'העברה לייבוא (עותק בתוכנה)', ic: 'copyin', run: () => mineToImport(r) });
    if (r.how !== 'in') rows.push({ t: 'הצגה בתיקייה שבמחשב', ic: 'openext', run: () => { void DESK.call('reveal', { path: r.at }); } });
    rows.push({ t: isFav(f) ? 'הסרה מהמועדפים' : 'הוספה למועדפים', ic: 'star', run: () => { favToggle(f); } });
    if (r.how !== 'mdir') { rows.push('-'); rows.push({ t: 'הסרה מהתוכנה', ic: 'trash', run: () => mineRemove(r) }); }
    return rows;
  }
  if (r.how === 'in') {
    rows.push({ t: 'ייבוא קבצים לתיקייה זו…', ic: 'file', run: () => mineImportFiles(r.at) });
    rows.push({ t: 'ייבוא תיקייה לתוך תיקייה זו…', ic: 'folder', run: () => mineImportFolder(r.at) });
    rows.push({ t: 'תיקייה חדשה בתוכה…', ic: 'plus', run: () => mineNewDir(r.at) });
    rows.push('-');
    rows.push({ t: 'שינוי שם…', ic: 'pen', run: () => mineRename(r) });
    rows.push({ t: 'העברה לתיקייה…', ic: 'move', run: () => mineMoveTo(r) });
    rows.push('-');
    rows.push({ t: 'הסרה מהתוכנה', ic: 'trash', run: () => mineRemove(r) });
  } else {
    rows.push({ t: 'הצגה בתיקייה שבמחשב', ic: 'openext', run: () => { void DESK.call('reveal', { path: r.at }); } });
    if (topMirror) {
      rows.push({ t: 'העברה לייבוא (עותק בתוכנה)', ic: 'copyin', run: () => mineToImport(r) });
      rows.push('-');
      rows.push({ t: 'הסרת השיקוף', ic: 'trash', run: () => mineRemove(r) });
    }
  }
  return rows;
}
async function mineNewDir(into: string): Promise<void> {
  const name = (await okPrompt('שם התיקייה החדשה', '', { title: 'תיקייה חדשה', ok: 'יצירה' }))?.trim(); if (!name) return;
  try { await DESK.call('added_mkdir', { name: (into ? into + '/' : '') + name }); } catch (e) { toast(mineErr(e), 5000); return; }
  if (into) MB.open.add(ADDED_ROOT + '/' + into);
  mineBooksRedraw();
}
async function mineRename(r: MbRow): Promise<void> {
  const name = (await okPrompt('השם החדש', r.name, { title: 'שינוי שם', ok: 'שמירה' }))?.trim(); if (!name || name === r.name || !r.lib) return;
  const up = r.at.split('/').slice(0, -1).join('/');
  try {
    const to = await DESK.call('added_move', { from: r.at, dir: up, name });
    await minePathMoved(r.lib, ADDED_ROOT + '/' + to);
  } catch (e) { toast(mineErr(e), 5000); return; }
  await mineRescan(false); mineBooksRedraw();
}
/** the folders of the added books, for "into a folder" */
function mineDirChoice(title: string, not: string): Promise<string | null> {
  const dirs = ['', ...(MB.info ? MB.info.dirs : [])].filter(d => d !== not && !d.startsWith(not + '/'));
  return new Promise(res => {
    const body = need(openPanel(title, `<div class="mnform"><div class="mbdirs">${dirs.map((d, i) => `<button class="mbdir" data-d="${i}" style="--d:${d ? d.split('/').length : 0}">${ICON('folder')}<span>${d ? esc(d.split('/').pop() || '') : 'ספרים שהוספתי (למעלה)'}</span></button>`).join('')}</div>
      <div class="row"><button class="pbtn" id="mbDirNo">ביטול</button></div></div>`, 'mnpanel'), 'the window');
    let done = false;
    const end = (v: string | null) => { if (done) return; done = true; closePanel(); res(v); };
    $$('[data-d]', body).forEach(b => b.onclick = () => end(need(dirs[+need(b.dataset['d'], 'dir')], 'a folder')));
    need($('#mbDirNo', body), '#mbDirNo').onclick = () => end(null);
    need($('#pclose'), '#pclose').addEventListener('click', () => end(null), { once: true });
  });
}
async function mineMoveTo(r: MbRow): Promise<void> {
  if (!r.lib) return;
  const up = r.at.split('/').slice(0, -1).join('/');
  const into = await mineDirChoice(`העברת "${r.name}" לתיקייה`, r.kind === 'dir' ? r.at : '\u0000'); if (into == null || into === up) return;
  try {
    const to = await DESK.call('added_move', { from: r.at, dir: into, name: need(r.at.split('/').pop(), 'a name') });
    await minePathMoved(r.lib, ADDED_ROOT + '/' + to);
  } catch (e) { toast(mineErr(e), 5000); return; }
  if (into) MB.open.add(ADDED_ROOT + '/' + into);
  await mineRescan(false); mineBooksRedraw();
}
/** a newer file takes the place of an imported book: the book keeps its place, its details and its notes */
async function mineUpdate(r: MbRow): Promise<void> {
  if (!r.lib) return;
  const src = await DESK.pick(false, `קובץ חדש של "${r.name}"`, MINE_EXTS); if (!src) return;
  const ext = (s: string) => (s.match(/\.([^.\\/]+)$/) || ['', ''])[1]?.toLowerCase() || '';
  if (!mineIsBook(DESK.baseName(src) || '')) { toast('הקובץ שנבחר אינו ספר שהתוכנה מציגה'); return; }
  mineBusy('מעדכן את הספר…');
  try {
    if (ext(src) === ext(r.at)) await DESK.call('added_take', { src, name: r.at, replace: true });
    else {
      // a file of another kind: the book gets its new file under its own name, and all that was written on it goes with it
      const to = await DESK.call('added_take', { src, name: r.at.replace(/\.[^.\/]+$/, '') + '.' + ext(src) });
      await DESK.call('added_remove', { name: r.at });
      await minePathMoved(r.lib, ADDED_ROOT + '/' + to);
    }
  } catch (e) { mineBusy(''); toast('הספר לא עודכן: ' + mineErr(e), 6000); return; }
  mineBusy('');
  CACHE.clear();
  await mineRescan(false);
  toast('הספר עודכן. ההערות שלכם נשארו במקומן');
  mineBooksRedraw();
}
/** from mirroring to a copy of the program's own: the file is copied in, and what was written on the book goes with it */
async function mineToImport(r: MbRow): Promise<void> {
  if (!r.lib) return;
  if (r.kind === 'book') {
    const got = await mineTake([{ src: r.at, name: mineSplit(r.at)[1] }], 'מעתיק את הספר'); const to = got[0]; if (!to) return;
    await minePathMoved(r.lib, ADDED_ROOT + '/' + to);
    mineFilesSet(mineFilesGet().filter(p => p !== r.at));
  } else {
    if (r.top == null) return;
    let srcs: { src: string; name: string }[] = [];
    try { srcs = await mineFolderSrcs(r.at, ''); } catch (e) { toast('התיקייה לא נקראה: ' + mineErr(e), 6000); return; }
    if (!(await okConfirm(`התוכנה תעתיק אליה את ${srcs.length.toLocaleString()} הספרים שבתיקייה "${r.name}", ומעכשיו תציג את העותקים שלה. התיקייה שבמחשב נשארת כמו שהיא.`, { title: 'העברה לייבוא', ok: 'העתקה' }))) return;
    const got = await mineTake(srcs, 'מעתיק ספר'); if (got.length < srcs.length) { await mineRescan(false); mineBooksRedraw(); return; }
    await minePathMoved(r.lib, ADDED_ROOT + '/' + (DESK.baseName(r.at) || 'תיקייה'));
    await fxRemoveDir(r.top);
  }
  await mineRescan(true);
  toast('מעכשיו התוכנה מציגה עותק משלה');
  mineBooksRedraw();
}
/** a mirrored file or folder that is not where it was: the user shows where it is now */
async function mineLocate(r: MbRow): Promise<void> {
  if (r.kind === 'dir') {
    if (r.top == null) return;
    const dir = await DESK.pick(true, `איפה התיקייה "${r.name}" עכשיו?`); if (!dir) return;
    const P = minePlaces(), h = await deskHandle(dir);
    if (!h || h.kind !== 'directory') { toast('התיקייה לא נמצאה'); return; }
    P.gone = (P.gone || []).filter((_, i) => i !== r.top);
    if (!P.dirs.some(d => d.path === h.path)) P.dirs.push(h);
    await fxSave();
    await mineRescan(true);
    // the books keep what was written on them, also when the folder has another name now
    const now = LIB.roots.find(x => x.extra && x.handle === h);
    if (now && now.name !== r.name) await minePathMoved(r.name, now.name);
  } else {
    const src = await DESK.pick(false, `איפה הקובץ "${r.name}" עכשיו?`, MINE_EXTS); if (!src) return;
    const was = r.lib;
    mineFilesSet(mineFilesGet().map(p => p === r.at ? src : p));
    await mineRescan(true);
    const now = mineLibPathOf(src);
    if (was && now && was !== now) await minePathMoved(was, now);
  }
  mineBooksRedraw();
}
async function mineRemove(r: MbRow): Promise<void> {
  if (r.how === 'in') {
    const what = r.kind === 'dir' ? `התיקייה "${r.name}" וכל הספרים שבה` : `הספר "${r.name}"`;
    if (!(await okConfirm(`${what}: העותק שבתוכנה יימחק.\nהקבצים המקוריים שלכם במחשב לא נמחקים. הערות שכתבתם על הספר נשמרות ב"ההערות שלי".`, { title: 'הסרה מהתוכנה', ok: 'הסרה', danger: true }))) return;
    try { await DESK.call('added_remove', { name: r.at }); } catch (e) { toast(mineErr(e), 5000); return; }
    await mineRescan(false);
  } else if (r.how === 'mfile') {
    if (!r.missing && !(await okConfirm(`"${r.name}" לא יוצג עוד בתוכנה.\nהקובץ עצמו נשאר במחשב, כמו שהוא.`, { title: 'הסרת השיקוף', ok: 'הסרה' }))) return;
    mineFilesSet(mineFilesGet().filter(p => p !== r.at));
    await mineRescan(true);
  } else {
    if (r.top == null) return;
    if (r.missing) { const P = minePlaces(); P.gone = (P.gone || []).filter((_, i) => i !== r.top); await fxSave(); }
    else {
      if (!(await okConfirm(`התיקייה "${r.name}" לא תוצג עוד בתוכנה.\nהתיקייה והקבצים שבה נשארים במחשב, כמו שהם.`, { title: 'הסרת השיקוף', ok: 'הסרה' }))) return;
      await fxRemoveDir(r.top);
    }
    await mineRescan(true);
  }
  mineBooksRedraw();
}

/* ---------- a book's details: its name, its author, the book it comments on ---------- */
function mineDetails(f: Reader.Book): void {
  const meta = (S.mineMeta && S.mineMeta[f.path]) || {};
  const ov = S.overrides && S.overrides[f.path];
  let base: Reader.Book | null = (ov && typeof ov === 'object' ? LIB.byPath.get(ov.path) : f.target != null && f.role === 'comm' ? LIB.files[f.target] : null) || null;
  const body = need(openPanel('פרטי הספר', `<div class="mnform">
      <label>שם הספר<input id="mdT" value="${esc(meta.title || f.title || f.name)}"></label>
      <label>מחבר<input id="mdA" value="${esc(meta.author || '')}" placeholder="לא חובה"></label>
      <label>הספר הזה הוא פירוש על
        <span class="mdbase"><input id="mdB" placeholder="שם הספר שהוא מפרש (לא חובה)" autocomplete="off"><button class="mbmore" id="mdBx" title="ניקוי" hidden>${ICON('close')}</button></span>
        <div class="mdlist" id="mdL" hidden></div>
      </label>
      <small class="mnhint">ספר שהוא פירוש מוצג ליד הספר שהוא מפרש, בתצוגת המפרשים, כמו כל פירוש שבספרייה.</small>
      <div class="row"><button class="pbtn pri" id="mdOk">שמירה</button><button class="pbtn" id="mdNo">ביטול</button></div>
    </div>`, 'mnpanel'), 'the window');
  const inp = need($<HTMLInputElement>('#mdB', body), '#mdB'), list = need($('#mdL', body), '#mdL'), clear = need($('#mdBx', body), '#mdBx');
  const showBase = () => { inp.value = base ? base.title || base.name : ''; inp.classList.toggle('set', !!base); clear.hidden = !base; list.hidden = true; };
  showBase();
  let seq = 0;
  inp.oninput = () => {
    base = null; inp.classList.remove('set'); clear.hidden = true;
    const n = ++seq, q = inp.value.trim();
    if (q.length < 2) { list.hidden = true; return; }
    void bookFind(q, 12).then(r => {
      if (n !== seq || !list.isConnected) return;
      const found = (r ? r.list : []).filter(x => x !== f);
      list.hidden = !found.length;
      list.innerHTML = found.map((x, i) => `<button data-b="${i}"><b>${esc(x.title || x.name)}</b><small>${esc(libTrail(x).map(s => s.label).join(' › '))}</small></button>`).join('');
      $$('[data-b]', list).forEach(b => b.onclick = ev => { ev.preventDefault(); base = found[+need(b.dataset['b'], 'book')] || null; showBase(); });
    });
  };
  clear.onclick = ev => { ev.preventDefault(); base = null; showBase(); inp.focus(); };
  need($('#mdNo', body), '#mdNo').onclick = closePanel;
  need($('#mdOk', body), '#mdOk').onclick = () => {
    const title = need($<HTMLInputElement>('#mdT', body), '#mdT').value.trim(), author = need($<HTMLInputElement>('#mdA', body), '#mdA').value.trim();
    if (inp.value.trim() && !base) { toast('בחרו את הספר מהרשימה, או נקו את השדה'); inp.focus(); return; }
    S.mineMeta = S.mineMeta || {};
    const m: { title?: string; author?: string } = {};
    if (title && title !== f.name) m.title = title;
    if (author) m.author = author;
    if (m.title || m.author) S.mineMeta[f.path] = m; else delete S.mineMeta[f.path];
    f.title = title || f.name; f._author = author || null;
    if (base) S.overrides[f.path] = { path: base.path, label: f.title, role: 'comm' };
    else if (ov) delete S.overrides[f.path];
    save();
    void DESK.call('mine_marks_move', { from: f.path, to: f.path, title: f.title });
    closePanel(); toast('הפרטים נשמרו');
    mineBooksRedraw();
    // the library is read again: the engine knows the book by its name of now, and the links follow
    void mineRescan(false).then(mineBooksRedraw);
  };
  setTimeout(() => need($<HTMLInputElement>('#mdT', body), '#mdT').select(), 0);
}

ESHKOL.add({
  id: 'books', ord: 1, name: 'ספרים שהוספתי', icon: 'book',
  about: 'ספרים וקבצים משלכם, לקריאה בתוכנה: בייבוא או בשיקוף.',
  draw: (body, arg) => mineBooksDraw(body, arg),
  find: async q => {
    const words = q.split(/\s+/).filter(Boolean).map(w => norm(w));
    const out: MineHit[] = [];
    for (const f of LIB.files) {
      if (!f.supported || !mineBook(f)) continue;
      const hay = norm((f.title || f.name) + ' ' + ((S.mineMeta && S.mineMeta[f.path]?.author) || ''));
      if (words.every(w => hay.includes(w))) out.push({ title: f.title || f.name, text: f.dirs.slice(1).join(' › ') || MINE_CAT, open: () => { mineLeave(); go({ p: f.path }); } });
      if (out.length >= 30) break;
    }
    return out;
  },
});

SET_MORE.push(secs => {
  setAt(secs, 'mine/books').push(
    act('הספרים שהוספתי', 'ייבוא ושיקוף של ספרים, קבצים ותיקיות משלכם, והרשימה שלהם.', 'פתיחה', () => { setClose(); mineOpen('books'); }),
  );
});
