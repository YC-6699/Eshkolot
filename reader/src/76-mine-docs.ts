/* =====================================================================
   האשכול שלי – מחברות, כתיבת ספר: the lists of the notebooks and of what the user writes in the program. A book
   is written from its start, or on a book of the library, in the editor, a tab of its own (78-mine-write.ts,
   ui/src/write). A notebook is NOT written: it is a collection of things gathered for a subject, shown as cards
   inside the Eshkol (76-mine-nb.ts). The engine keeps both as rows of one list (crates/okcore/src/mine/docs.rs,
   `mine_doc_*`; a notebook's items: nb.rs).
   Here: the two sections of the Eshkol, and "הוספה למחברת" of the menu of chosen words (56-context.js):
   one click puts the words into the notebook used last as a new note with the way back to their place, the row
   under it chooses another notebook, or a book that is being written (there they go in as a quote).
   ===================================================================== */
type MineDocInfo = Engine.MineDocInfo;
const DOCS: { q: Record<string, string>; n: number } = { q: {}, n: 0 };
const docNoun = (kind: string) => (kind === 'notebook' ? 'המחברת' : 'החיבור');

async function docsOf(kind: string): Promise<MineDocInfo[]> {
  return (await DESK.call('mine_docs', { kind })).sort((a, b) => b.mt - a.mt);
}
/** a new document of this kind, opened in its tab */
async function docNew(kind: 'notebook' | 'book'): Promise<void> {
  // a book begins in a window of its own, which shows the ways it may begin (76-mine-new.ts)
  if (kind === 'book') { docNewBook(); return; }
  const title = await okPrompt(kind === 'notebook' ? 'שם המחברת (הנושא שלה)' : 'שם החיבור', '', { title: kind === 'notebook' ? 'מחברת חדשה' : 'חיבור חדש', ok: 'יצירה' });
  if (title == null) return;
  try {
    const r = await DESK.call('mine_doc_put', { kind, title: title.trim() || (kind === 'notebook' ? 'מחברת' : 'חיבור חדש') });
    if (kind === 'notebook') { WR.titles.set(r.id, title.trim() || 'מחברת'); WR.nbs.add(r.id); nbOpen(r.id); return; }
    writeOpen(r.id, title.trim());
  } catch (e) { toast(mineErr(e), 5000); }
}
async function docRename(d: MineDocInfo): Promise<void> {
  const t = await okPrompt('השם', d.title, { title: 'שינוי שם', ok: 'שמירה' });
  if (t == null || !t.trim() || t.trim() === d.title) return;
  await writeFlush(d.id);
  try { await DESK.call('mine_doc_put', { id: d.id, title: t.trim() }); } catch (e) { toast(mineErr(e), 5000); return; }
  writeRenamed(d.id, t.trim());
  docsRedraw();
}
async function docCopy(d: MineDocInfo): Promise<void> {
  await writeFlush(d.id);
  try {
    await DESK.call('mine_doc_copy', { id: d.id, title: d.title + ' (עותק)' });
    docsRedraw();
  } catch (e) { toast(mineErr(e), 5000); }
}
/** a notebook opens inside the Eshkol, a book that is written in its tab */
function docOpen(d: { id: number; kind: string; title: string }, q = ''): void {
  if (d.kind === 'notebook') nbOpen(d.id, q); else writeOpen(d.id, d.title, q);
}
async function docDelete(d: MineDocInfo): Promise<void> {
  if (!(await okConfirm(`למחוק את ${docNoun(d.kind)} "${d.title}"?\nאפשר לבטל את המחיקה מיד אחריה.`, { ok: 'מחיקה', danger: true }))) return;
  writeClose(d.id);
  try { await DESK.call('mine_doc_del', { id: d.id }); } catch (e) { toast(mineErr(e), 5000); return; }
  docsRedraw();
  $('#umUndo')?.remove();
  const bar = document.createElement('div');
  bar.id = 'umUndo';
  bar.innerHTML = `<span>${docNoun(d.kind)} נמחק${d.kind === 'notebook' ? 'ה' : ''}</span><button>ביטול</button>`;
  document.body.appendChild(bar);
  const t = window.setTimeout(() => bar.remove(), 12000);
  need($('button', bar), 'undo').onclick = async () => {
    clearTimeout(t); bar.remove();
    try { await DESK.call('mine_doc_del', { id: d.id, back: true }); } catch (e) { toast(mineErr(e)); return; }
    docsRedraw();
  };
}
function docsRedraw(): void {
  const id = MINEAT.sec, arg = MINEAT.arg;
  const body = $('#mnBody');
  if (body && (id === 'notebooks' || id === 'write') && !ESHKOL.q) void docsDraw(body, id === 'notebooks' ? 'notebook' : 'book', arg);
}
function docMenu(d: MineDocInfo): CtxRow[] {
  const rows: CtxRow[] = [
    { t: 'פתיחה', ic: d.kind === 'notebook' ? 'notebook' : 'pen', run: () => docOpen(d) },
    { t: 'שינוי שם', ic: 'note', run: () => docRename(d) },
    { t: 'שכפול', ic: 'copyin', run: () => docCopy(d) },
  ];
  if (d.kind === 'book') rows.push(...writeDocRows(d));
  else rows.push({ t: 'הדפסה…', ic: 'printer', run: () => nbPrint(d.id) });
  rows.push('-', { t: 'מחיקה', ic: 'close', run: () => docDelete(d) });
  return rows;
}
function docRowHtml(d: MineDocInfo): string {
  const words = d.words ? `${d.words.toLocaleString('he-IL')} מילים` : 'ריק';
  return `<div class="mdrow" data-id="${d.id}" tabindex="0" role="button">
    <span class="mdic">${ICON(d.kind === 'notebook' ? 'notebook' : 'pen')}</span>
    <div class="mbname"><b>${esc(d.title || 'ללא שם')}${WRPUB.has(d.id) ? '<span class="mdlib" title="החיבור מוצג בספרייה כספר">בספרייה</span>' : ''}</b><small>${d.author ? `<bdi>${esc(d.author)}</bdi><i>·</i>` : ''}${d.base ? `<bdi>על ${esc(LIB.byPath.get(d.base)?.title || 'ספר מהספרייה')}</bdi><i>·</i>` : ''}<bdi>${esc(d.head || '')}</bdi></small></div>
    <span class="mbmeta">${words}</span><span class="mbmeta mbdate">${mineDate(d.mt)}</span>
    <button class="mbmore" title="עוד" aria-label="עוד">${ICON('more')}</button></div>`;
}
/** A section's page: its buttons, a box that searches inside its documents, and the list (the one changed last first). */
async function docsDraw(body: HTMLElement, kind: 'notebook' | 'book', arg: string): Promise<void> {
  // one notebook: its own page, the cards
  if (kind === 'notebook' && +arg > 0) { await nbDraw(body, +arg); return; }
  const n = ++DOCS.n;
  let list: MineDocInfo[];
  try { list = await docsOf(kind); if (kind === 'book') await writePubLoad(); } catch (e) { body.innerHTML = mineEmpty('note', 'הרשימה לא נקראה', mineErr(e)); return; }
  if (n !== DOCS.n || !body.isConnected) return;
  const nb = kind === 'notebook';
  const q = DOCS.q[kind] || '';
  body.innerHTML = `<div class="mdbar">
      <button class="pbtn pri" id="dcNew">${ICON('plus')}<span>${nb ? 'מחברת חדשה' : 'ספר חדש'}</span></button>
      ${nb ? '' : `<button class="pbtn" id="dcFile" title="פתיחת ספר שנשמר כקובץ @@APP_NAME@@, גם ממחשב אחר">${ICON('wfile')}<span>פתיחת קובץ…</span></button>`}
      <div class="mngrow"></div>
      <div class="mnfind mdfind"><input id="dcQ" type="search" placeholder="${nb ? 'חיפוש בתוך המחברות' : 'חיפוש בתוך החיבורים'}" value="${esc(q)}" aria-label="חיפוש">${ICON('search')}</div>
    </div>
    <div id="dcList"></div>
    <div class="mbfoot">${ICON('help')}<span>${nb
      ? 'מחברת היא אוסף לנושא אחד: פתקים, קישורים לספרים, מסמכים, הערות, חיפושים, משימות, תמונות וקבצים. מתוך כל ספר: מסמנים מילים, לחיצה ימנית, "הוספה למחברת", והמילים נכנסות כפתק חדש עם קישור למקומן. בין המקורות כותבים בחופשיות.'
      : 'חיבור נשמר מעצמו בזמן הכתיבה, וגרסאות קודמות שלו נשמרות. אפשר להוסיף לו טקסטים מקושרים: הערות, פירוש על דיבור המתחיל וטקסט מקביל.'}</span></div>`;
  need($('#dcNew', body), '#dcNew').onclick = () => docNew(kind);
  const openF = $('#dcFile', body);
  if (openF) openF.onclick = () => { void bookFilePick(); };
  const box = need($('#dcList', body), '#dcList');
  const drawList = (): void => {
    if (!list.length) { box.innerHTML = nb ? mineEmpty('notebook', 'עוד אין מחברות', 'מחברת היא מקום אחד לנושא: כל מה שאספתם בשבילו, פתקים, קישורים, מסמכים ועוד.') : mineEmpty('pen', 'עוד לא התחלתם חיבור', 'כאן כותבים ספר: טקסט ראשי, ואיתו הערות, פירוש וטקסט מקביל, כולם מקושרים זה לזה.'); return; }
    box.innerHTML = `<div class="mblist mdlist">${list.map(docRowHtml).join('')}</div>`;
    $$('.mdrow', box).forEach(row => {
      const d = need(list.find(x => x.id === +need(row.dataset['id'], 'id')), 'the document');
      row.onclick = ev => {
        const more = ev.target instanceof Element ? ev.target.closest('.mbmore') : null;
        if (more) { const r = more.getBoundingClientRect(); cpShow(r.left, r.bottom + 2, docMenu(d)); return; }
        docOpen(d);
      };
      row.onkeydown = ev => { if (ev.key === 'Enter') docOpen(d); };
      row.oncontextmenu = ev => { ev.preventDefault(); ev.stopPropagation(); cpShow(ev.clientX, ev.clientY, docMenu(d)); };
    });
  };
  const drawFound = async (): Promise<void> => {
    const want = DOCS.q[kind] || '';
    let hits: Engine.MineDocHit[];
    try { hits = await DESK.call('mine_docs_find', { q: want, kind }); } catch (e) { box.innerHTML = mineEmpty('search', 'החיפוש נכשל', mineErr(e)); return; }
    if ((DOCS.q[kind] || '') !== want || !box.isConnected) return;
    if (!hits.length) { box.innerHTML = `<div class="mnempty">לא נמצא "${esc(want)}"</div>`; return; }
    box.innerHTML = hits.map((h, i) => `<button class="mnhit" data-h="${i}"><b>${esc(h.title || 'ללא שם')}</b><span>${esc(h.text || 'בשם')}</span></button>`).join('');
    $$('[data-h]', box).forEach(b => b.onclick = () => { const h = need(hits[+need(b.dataset['h'], 'hit')], 'a hit'); docOpen({ id: h.doc, kind, title: h.title }, h.text ? want : ''); });
  };
  const inp = need($<HTMLInputElement>('#dcQ', body), '#dcQ');
  let timer = 0;
  inp.oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => { DOCS.q[kind] = inp.value.trim(); if (DOCS.q[kind]) void drawFound(); else drawList(); }, 220); };
  inp.onkeydown = e => { if (e.key === 'Escape' && inp.value) { e.stopPropagation(); inp.value = ''; DOCS.q[kind] = ''; drawList(); } };
  if (q) void drawFound(); else drawList();
}
async function docsFind(q: string, kind: string): Promise<MineHit[]> {
  return (await DESK.call('mine_docs_find', { q, kind })).slice(0, 30).map(h => ({ title: h.title || 'ללא שם', text: h.text || 'בשם', open: () => docOpen({ id: h.doc, kind, title: h.title }, h.text ? q : '') }));
}
ESHKOL.add({ id: 'notebooks', ord: 3, name: 'מחברות', icon: 'notebook', about: 'מחברת לכל נושא: אוסף של פתקים, קישורים לספרים, מסמכים, משימות ועוד.', draw: (body, arg) => docsDraw(body, 'notebook', arg), find: q => docsFind(q, 'notebook') });
ESHKOL.add({ id: 'write', ord: 4, name: 'כתיבת ספר', icon: 'pen', about: 'החיבורים שאתם כותבים בתוכנה: טקסט ראשי וטקסטים מקושרים אליו.', draw: (body, arg) => docsDraw(body, 'book', arg), find: q => docsFind(q, 'book') });

/* ---------- "הוספה למחברת": words of a book go into a document, with their source ---------- */
/** the document to add to, chosen in a small window: the notebooks, the books being written, a new notebook */
function clipChoose(docs: MineDocInfo[]): Promise<MineDocInfo | 'new' | null> {
  const nbs = docs.filter(d => d.kind === 'notebook'), books = docs.filter(d => d.kind === 'book');
  const row = (d: MineDocInfo): string => `<button class="mbdir" data-id="${d.id}">${ICON(d.kind === 'notebook' ? 'notebook' : 'pen')}<span>${esc(d.title || 'ללא שם')}</span></button>`;
  return new Promise(res => {
    const body = need(openPanel('הוספה למחברת או לחיבור', `<div class="mnform"><div class="mbdirs">
        ${nbs.length ? '<div class="mnhint">מחברות</div>' + nbs.map(row).join('') : ''}
        ${books.length ? '<div class="mnhint">חיבורים</div>' + books.map(row).join('') : ''}
        <button class="mbdir" data-id="new">${ICON('plus')}<span>מחברת חדשה…</span></button></div>
      <div class="row"><button class="pbtn" id="dcNo">ביטול</button></div></div>`, 'mnpanel'), 'the window');
    let done = false;
    const end = (v: MineDocInfo | 'new' | null): void => { if (done) return; done = true; closePanel(); res(v); };
    $$('[data-id]', body).forEach(b => b.onclick = () => { const id = need(b.dataset['id'], 'id'); end(id === 'new' ? 'new' : docs.find(d => d.id === +id) ?? null); });
    need($('#dcNo', body), '#dcNo').onclick = () => end(null);
    need($('#pclose'), '#pclose').addEventListener('click', () => end(null), { once: true });
  });
}
type ClipSel = { text: string; k: string | null; cid: number | null; i: number | null };
/** The words chosen in a book go into the notebook used last; `into` = into that document (or a new notebook), 'ask' = one chosen now in a window. */
async function mineClip(si: ClipSel, into?: MineDocInfo | 'new' | 'ask'): Promise<void> {
  const p = selPlace(si);
  const text: string = selCopyText(si) || si.text;
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return;
  // the words of a commentary shown beside the text belong to the commentary's own book
  const box = si.cid != null ? LIB.files[si.cid] : null;
  const e = p ? p.b.E[p.i1] : null;
  const quote: WriteQuote = { lines, path: box ? box.path : p ? p.f.path : '', i: !box && e && typeof e.raw === 'number' ? e.raw : -1, k: !box && si.k ? si.k : '', label: selCite(si) };
  let docs: MineDocInfo[];
  try { docs = await DESK.call('mine_docs', {}); } catch (err) { toast(mineErr(err), 5000); return; }
  const nbs = docs.filter(d => d.kind === 'notebook');
  let to: MineDocInfo | 'new' | null | undefined = into === 'ask' ? undefined : into ?? docs.find(d => d.id === S.mineNb) ?? (nbs.length === 1 ? nbs[0] : nbs.length ? undefined : 'new');
  if (to === undefined) to = await clipChoose(docs);
  if (!to) return;
  // the words of a limited book that go into what the user writes are counted (41-limits.ts)
  if (!await limitTake([box ?? p?.f], text)) return;
  try {
    if (to === 'new') {
      const title = await okPrompt('שם המחברת (הנושא שלה)', '', { title: 'מחברת חדשה', ok: 'יצירה' });
      if (title == null) return;
      const r = await DESK.call('mine_doc_put', { kind: 'notebook', title: title.trim() || 'מחברת' });
      to = { id: r.id, kind: 'notebook', title: title.trim() || 'מחברת', author: '', base: '', t: r.mt, mt: r.mt, words: 0, head: '', rev: r.rev };
    }
    S.mineNb = to.id; save();
    if (writeTitleOf(to.id) !== to.title) writeRenamed(to.id, to.title);   // one made in another window: the row names it from now
    // into a notebook: a new note of it, kept by the engine; into a book that is written: a quote, at the cursor when it is open
    if (to.kind === 'notebook' || !writeQuote(to.id, quote, false)) await DESK.call('mine_doc_append', { id: to.id, lines: quote.lines, path: quote.path, i: quote.i, k: quote.k, label: quote.label });
    toast(to.kind === 'notebook' ? `נוסף כפתק למחברת "${to.title || 'ללא שם'}"` : `נוסף לחיבור "${to.title || 'ללא שם'}"`, 3000);
    docsRedraw();
  } catch (err) { toast(mineErr(err), 5000); }
}
/** What the arrow at the end of the row "הוספה למחברת" lists (56-context.js): every notebook, the books being written, a new notebook. */
async function mineClipRows(si: ClipSel): Promise<{ h?: string; t?: string; ic?: string; run?: () => void }[]> {
  const docs = await DESK.call('mine_docs', {});
  const name = (d: MineDocInfo): string => { const t = d.title || 'ללא שם'; return t.length > 34 ? t.slice(0, 33) + '…' : t; };
  const of = (kind: string, ic: string) => docs.filter(d => d.kind === kind).map(d => ({ t: name(d), ic, run: () => { void mineClip(si, d); } }));
  const nbs = of('notebook', 'notebook'), books = of('book', 'pen');
  return [...(nbs.length ? [{ h: 'מחברות' }, ...nbs] : []), ...(books.length ? [{ h: 'חיבורים' }, ...books] : []), { t: 'מחברת חדשה…', ic: 'plus', run: () => { void mineClip(si, 'new'); } }];
}
/** the name of the row "הוספה למחברת": with the notebook the words will go to, when there is one */
function mineClipName(): string {
  const t = S.mineNb ? writeTitleOf(S.mineNb) : '';
  return t ? `הוספה למחברת "${t.length > 22 ? t.slice(0, 21) + '…' : t}"` : 'הוספה למחברת';
}

/* ---------- the notebooks of the tool that was here before ---------- */
/** The old notebooks (S.nb: clips of the books with their sources and a note each) become documents, once. What was
    kept stays where it was. */
async function nbMoveOld(): Promise<void> {
  const old = S.nb;
  if (S.nbMoved || !old || typeof old !== 'object' || !old.books || typeof old.books !== 'object') return;
  const par = (text: string): unknown => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' });
  try {
    for (const [name, clips] of Object.entries(old.books)) {
      if (!Array.isArray(clips) || !clips.length) continue;
      const content: unknown[] = [];
      for (const c of clips) {
        if (!c || typeof c.text !== 'string') continue;
        const src: unknown = c.src;
        const from = src && typeof src === 'object' ? (src as { cite?: unknown; p?: unknown; k?: unknown }) : {};
        const lines = c.text.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length) content.push({ type: 'quote', attrs: { path: typeof from.p === 'string' ? from.p : '', label: typeof from.cite === 'string' ? from.cite : '', i: -1, k: typeof from.k === 'string' ? from.k : '' }, content: lines.map(par) });
        for (const l of typeof c.note === 'string' ? c.note.split('\n').map(x => x.trim()).filter(Boolean) : []) content.push(par(l));
      }
      if (!content.length) continue;
      content.push(par(''));
      const body = { v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content }] } };
      await DESK.call('mine_doc_put', { kind: 'notebook', title: name, body: JSON.stringify(body) });
    }
    S.nbMoved = true; save();
    void writeTitles();
  } catch (e) { console.warn('the old notebooks', e); }
}
void nbMoveOld();

/* the notebooks and the books the user writes, in the program's backups and in a settings file (59-settings-backup.js):
   a backup the program keeps holds their text (the pictures stay in the program's data), a file the user carries
   away holds the pictures too. Putting a backup back never loses what was written since: the text a document had
   stays among its versions. */
BK_EXTRA.push({
  id: 'docs', name: 'המחברות והחיבורים שלי', def: true,
  d: 'כל מה שכתבתם באשכול שלי: המחברות והספרים, עם הטקסטים המקושרים שלהם',
  // A backup the program keeps lists the documents by keys: the engine keeps each document itself, once and compressed
  // (`mine_docs_keep`), so the texts never pass through the window. A file the user carries away holds them whole.
  make: async (local: boolean) => {
    if (local) { const { keys } = await DESK.call('mine_docs_keep', {}); return keys.length ? { keys } : null; }
    const rows = await DESK.call('mine_docs_all', { files: true });
    return rows.length ? { rows } : null;
  },
  count: (v: MineDocsKept | null) => (v ? (Array.isArray(v.rows) ? v.rows.length : 0) + (Array.isArray(v.keys) ? v.keys.length : 0) : 0),
  apply: async (v: MineDocsKept | null) => {
    if (!v || !(Array.isArray(v.rows) || Array.isArray(v.keys))) return;
    const did = await DESK.call('mine_docs_import', { rows: Array.isArray(v.rows) ? v.rows : [], keys: Array.isArray(v.keys) ? v.keys : null });
    await writeTitles();
    if (did.missing) toast(`${did.missing} מהמחברות והחיבורים שבגיבוי לא נמצאו בתיקיית הגיבויים ולא שוחזרו`, 8000);
  },
});
/** The documents inside a backup: whole (a file the user saved) or by the keys of the engine's kept copies. */
type MineDocsKept = { rows?: Engine.MineDocKept[]; keys?: string[] };
