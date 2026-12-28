/* =====================================================================
   האשכול שלי – מחברת: a collection, NOT a text that is written (the owner's decision, Dec 27 2026). A notebook holds
   the things gathered for one subject, each a card: a short note (words chosen in a book become a new note with
   the way back to their place), a link to a book or to a place in one, a document that is being written, a note or
   a highlight made on a book, a saved search, a task, a picture, a file of the computer (only its path: the file
   is never read, copied or touched), a web address, and dividers ("חוצצים"). The cards stand in the user's own
   order (dragged), are filtered by kind and searched. Everything kept is the engine's (crates/okcore/src/mine/nb.rs,
   `mine_nb*`); the notebook is shown inside the Eshkol's sheet, the section מחברות with the notebook's number.
   ===================================================================== */
type NbItem = Engine.MineNbItem;
Object.assign(ICONS, {
  nbtask: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
  nbimg: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17 4.5-4.5 3 3L15 13l4 4"/>',
  nbweb: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17"/>',
  nbdiv: '<path d="M4 12h16"/><path d="M8 7h8M8 17h8"/>',
  nbmark: '<path d="m14 5 5 5-8.5 8.5H5.5v-5z"/><path d="M4 21h16"/>',
});
/** the kinds of a notebook's items, in the order they are offered: its icon, its name, and the name of many */
const NB_KINDS: { k: string; ic: string; one: string; many: string }[] = [
  { k: 'note', ic: 'note', one: 'פתק', many: 'פתקים' },
  { k: 'link', ic: 'book', one: 'קישור לספר', many: 'קישורים' },
  { k: 'doc', ic: 'pen', one: 'מסמך', many: 'מסמכים' },
  { k: 'mark', ic: 'nbmark', one: 'הערה אישית', many: 'הערות' },
  { k: 'search', ic: 'search', one: 'חיפוש שמור', many: 'חיפושים' },
  { k: 'task', ic: 'nbtask', one: 'משימה', many: 'משימות' },
  { k: 'image', ic: 'nbimg', one: 'תמונה', many: 'תמונות' },
  { k: 'file', ic: 'file', one: 'קובץ מהמחשב', many: 'קבצים' },
  { k: 'url', ic: 'nbweb', one: 'כתובת אינטרנט', many: 'כתובות' },
];
const NB: { id: number; data: Engine.MineNb | null; kind: string; q: string; n: number; edit: number; pics: Map<string, string>; drag: number } =
  { id: 0, data: null, kind: '', q: '', n: 0, edit: 0, pics: new Map(), drag: 0 };

/** Opens a notebook in the Eshkol; `q` = words to look for in it. */
function nbOpen(id: number, q = ''): void {
  if (NB.id !== id) { NB.kind = ''; NB.edit = 0; }
  NB.q = q;
  S.mineNb = id; save();
  if (toolSheetOn('mine')) mineGo('notebooks', String(id)); else mineOpen('notebooks', String(id));
}
const nbKind = (k: string) => NB_KINDS.find(x => x.k === k);
/** the words an item is found by */
function nbWords(it: NbItem): string {
  const d = NB.data;
  const doc = it.kind === 'doc' && d ? d.docs.find(x => x.t === it.of) : undefined;
  const m = it.kind === 'mark' && d ? d.marks.find(x => x.t === it.of) : undefined;
  return [it.text, it.label, it.kind === 'file' || it.kind === 'url' ? it.path : '', doc ? doc.title + ' ' + doc.head : '', m ? `${m.quote} ${m.note ?? ''} ${m.place}` : '', it.kind === 'link' ? LIB.byPath.get(it.path)?.title ?? '' : ''].join(' ');
}
/** letters only, as a search compares them */
const nbPlain = (s: string): string => s.normalize('NFD').replace(/[\u0591-\u05C7]/g, '').replace(/["'׳״]/g, '').toLowerCase();
function nbShown(): NbItem[] {
  const d = NB.data; if (!d) return [];
  const words = nbPlain(NB.q).split(/\s+/).filter(Boolean);
  return d.items.filter(it => {
    if (NB.kind && it.kind !== NB.kind && !(it.kind === 'div' && !words.length)) return false;
    if (!words.length) return true;
    if (it.kind === 'div') return false;
    const t = nbPlain(nbWords(it));
    return words.every(w => t.includes(w));
  });
}
async function nbLoad(): Promise<boolean> {
  try { NB.data = await DESK.call('mine_nb', { id: NB.id }); return true; } catch (e) { NB.data = null; toast(mineErr(e), 5000); return false; }
}
/** the notebook is read again and drawn, when it is the one on the screen */
async function nbAgain(): Promise<void> {
  const body = $('#mnBody');
  if (!body || !$('#nbGrid', body)) return;
  if (await nbLoad()) nbPaint(body);
}
async function nbPut(a: Engine.Commands['mine_nb_put']['args']): Promise<NbItem | null> {
  try { return await DESK.call('mine_nb_put', a); } catch (e) { toast(mineErr(e), 5000); return null; }
}

/* ---------- a card ---------- */
function nbSource(it: NbItem): string {
  if (!it.path) return '';
  const f = LIB.byPath.get(it.path);
  const name = it.label || f?.title || 'הספר';
  return `<button class="nbsrc" data-act="src" title="${f ? 'פתיחת המקום בספר' : 'הספר אינו בספרייה עכשיו'}">${ICON('book')}<span>${esc(name)}</span></button>`;
}
const nbBase = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
function nbCardHtml(it: NbItem): string {
  const d = need(NB.data, 'the notebook');
  if (it.kind === 'div') return `<div class="nbdiv" data-id="${it.id}" draggable="true"><span>${esc(it.text || 'חוצץ')}</span><i></i><button class="nbmore" data-act="more" title="עוד" aria-label="עוד">${ICON('more')}</button></div>`;
  const k = nbKind(it.kind);
  const head = `<div class="nbch">${ICON(k ? k.ic : 'note')}<small>${esc(k ? k.one : '')}</small><span class="mngrow"></span><button class="nbmore" data-act="more" title="עוד" aria-label="עוד">${ICON('more')}</button></div>`;
  let body = '';
  const editing = NB.edit === it.id;
  const text = editing
    ? `<textarea class="nbedit" data-act="edit" rows="3" placeholder="${it.kind === 'task' ? 'המשימה' : it.kind === 'image' ? 'כיתוב לתמונה' : 'כתבו כאן'}">${esc(it.text)}</textarea>`
    : '';
  switch (it.kind) {
    case 'note':
      body = (editing ? text : `<div class="nbtext" data-act="text" title="לחיצה לעריכה">${it.text ? esc(it.text) : '<em>פתק ריק</em>'}</div>`) + nbSource(it);
      break;
    case 'task':
      body = `<div class="nbtask ${it.done ? 'done' : ''}"><button class="nbcheck" data-act="done" role="checkbox" aria-checked="${it.done}" title="${it.done ? 'סימון כלא בוצעה' : 'סימון כבוצעה'}">${ICON('nbtask')}</button>${editing ? text : `<div class="nbtext" data-act="text" title="לחיצה לעריכה">${it.text ? esc(it.text) : '<em>משימה</em>'}</div>`}</div>`;
      break;
    case 'link': {
      const f = LIB.byPath.get(it.path);
      body = `<button class="nbopen" data-act="open"><b>${esc(it.label || f?.title || 'ספר')}</b>${f ? '' : '<small>הספר אינו בספרייה עכשיו</small>'}</button>${it.text ? `<div class="nbsub">${esc(it.text)}</div>` : ''}`;
      break;
    }
    case 'doc': {
      const doc = d.docs.find(x => x.t === it.of);
      body = doc
        ? `<button class="nbopen" data-act="open"><b>${esc(doc.title || 'ללא שם')}</b><small>${doc.words ? `${doc.words.toLocaleString('he-IL')} מילים · ` : ''}שונה ${mineDate(doc.mt)}</small></button>${doc.head ? `<div class="nbsub">${esc(doc.head)}</div>` : ''}`
        : '<div class="nbgone">המסמך נמחק מ"כתיבת ספר"</div>';
      break;
    }
    case 'mark': {
      const m = d.marks.find(x => x.t === it.of);
      body = m
        ? `<button class="nbopen nbquote" data-act="open" style="${m.color ? `--mk:${esc(m.color)}` : ''}"><span>${esc(m.quote)}</span></button>${m.note ? `<div class="nbtext ro">${esc(m.note)}</div>` : ''}<div class="nbsrc ro">${ICON('book')}<span>${esc(m.place || m.title)}</span></div>`
        : '<div class="nbgone">ההערה נמחקה מ"ההערות שלי"</div>';
      break;
    }
    case 'search':
      body = `<button class="nbopen" data-act="open"><b>${esc(it.text || it.label || 'חיפוש')}</b><small>לחיצה מריצה את החיפוש שוב</small></button>`;
      break;
    case 'image':
      body = `<button class="nbpic" data-act="open" data-pic="${esc(it.path)}" title="הגדלה"></button>${editing ? text : `<div class="nbtext cap" data-act="text" title="לחיצה לעריכה">${it.text ? esc(it.text) : '<em>כיתוב</em>'}</div>`}`;
      break;
    case 'file':
      body = `<button class="nbopen" data-act="open"><b>${esc(it.text || nbBase(it.path))}</b><small dir="ltr">${esc(it.path)}</small></button>`;
      break;
    case 'url':
      body = `<button class="nbopen" data-act="open"><b>${esc(it.text || it.path)}</b><small dir="ltr">${esc(it.path)}</small></button>`;
      break;
  }
  return `<article class="nbcard k-${esc(it.kind)}" data-id="${it.id}" draggable="${editing ? 'false' : 'true'}">${head}${body}</article>`;
}

/* ---------- what a card does ---------- */
function nbRunSearch(it: NbItem): void {
  let q: Reader.Search | null = null;
  try { const v: unknown = JSON.parse(it.q); if (v && typeof v === 'object') q = v as Reader.Search; } catch { /* not a search any more */ }
  if (!q) { toast('החיפוש השמור אינו קריא'); return; }
  mineLeave();
  SRCH.q = q; renderSearchPage(true);
}
function nbOpenItem(it: NbItem, newTab = false): void {
  const d = need(NB.data, 'the notebook');
  switch (it.kind) {
    case 'note': case 'link': {
      const f = LIB.byPath.get(it.path);
      if (!f) { toast('הספר אינו בספרייה עכשיו'); return; }
      let want: Reader.Place = it.i >= 0 ? { p: f.path, l: it.i } : { p: f.path };
      if (it.kind === 'link' && it.q) { try { const v: unknown = JSON.parse(it.q); if (v && typeof v === 'object') want = { ...(v as Reader.Place), p: f.path }; } catch { /* the book itself */ } }
      mineLeave();
      if (newTab || Object.keys(parseHash()).length) openInNewTab(want); else go(want);
      break;
    }
    case 'doc': { const doc = d.docs.find(x => x.t === it.of); if (doc) writeOpen(doc.id, doc.title); break; }
    case 'mark': { const m = d.marks.find(x => x.t === it.of); if (m) void umGo(m); break; }
    case 'search': nbRunSearch(it); break;
    case 'image': { const src = NB.pics.get(NB.id + '/' + it.path); if (src) nbBigPicture(src, it.text); break; }
    case 'file': DESK.call('open', { path: it.path }).catch(e => toast('הקובץ לא נפתח: ' + mineErr(e), 5000)); break;
    case 'url': DESK.call('open_url', { url: it.path }).catch(e => toast(mineErr(e), 5000)); break;
  }
}
function nbBigPicture(src: string, caption: string): void {
  openPanel(caption || 'תמונה', `<div class="nbbig"><img src="${esc(src)}" alt="${esc(caption)}"></div>`, 'mnpanel');
}
async function nbDelete(it: NbItem): Promise<void> {
  try { await DESK.call('mine_nb_del', { nb: NB.id, id: it.id }); } catch (e) { toast(mineErr(e), 5000); return; }
  await nbAgain();
  $('#umUndo')?.remove();
  const bar = document.createElement('div');
  bar.id = 'umUndo';
  const k = nbKind(it.kind);
  bar.innerHTML = `<span>${it.kind === 'div' ? 'החוצץ הוסר' : `${k ? k.one : 'הפריט'}: הוסר מהמחברת`}</span><button>ביטול</button>`;
  document.body.appendChild(bar);
  const nb = NB.id;
  const t = window.setTimeout(() => bar.remove(), 12000);
  need($('button', bar), 'undo').onclick = async () => {
    clearTimeout(t); bar.remove();
    try { await DESK.call('mine_nb_del', { nb, id: it.id, back: true }); } catch (e) { toast(mineErr(e)); return; }
    await nbAgain();
  };
}
function nbItemMenu(it: NbItem): CtxRow[] {
  const rows: CtxRow[] = [];
  const edits = it.kind === 'note' || it.kind === 'task' || it.kind === 'image';
  if (it.kind !== 'div' && it.kind !== 'task' && !(it.kind === 'note' && !it.path)) rows.push({ t: it.kind === 'search' ? 'הרצת החיפוש' : it.kind === 'note' ? 'פתיחת המקום בספר' : 'פתיחה', ic: 'next', run: () => nbOpenItem(it) });
  if ((it.kind === 'note' && it.path) || it.kind === 'link') rows.push({ t: 'פתיחה בלשונית חדשה', ic: 'tab', run: () => nbOpenItem(it, true) });
  if (it.kind === 'file') rows.push({ t: 'הצגה בתיקייה', ic: 'folder', run: () => { DESK.call('reveal', { path: it.path }).catch(e => toast(mineErr(e), 5000)); } });
  if (edits) rows.push({ t: it.kind === 'image' ? 'כיתוב' : 'עריכה', ic: 'pen', run: () => nbEdit(it.id) });
  else if (it.kind !== 'doc' && it.kind !== 'mark') rows.push({ t: it.kind === 'div' ? 'שינוי שם' : it.kind === 'link' ? 'הערה על הקישור' : 'שינוי שם', ic: 'pen', run: () => { void nbRename(it); } });
  if (it.kind === 'note' || it.kind === 'task') rows.push({ t: it.kind === 'note' ? 'הפיכה למשימה' : 'הפיכה לפתק', ic: it.kind === 'note' ? 'nbtask' : 'note', run: async () => { if (await nbPut({ nb: NB.id, id: it.id, kind: it.kind === 'note' ? 'task' : 'note' })) await nbAgain(); } });
  if (it.kind === 'task' && TOOLS.on('work')) rows.push({ t: 'הוספה למשימות שבניהול הזמן', ic: 'clock', run: async () => { if (it.text && await wkTaskPut(wkTaskNew(it.text))) toast('המשימה נוספה לרשימת המשימות שבניהול הזמן'); } });
  if (it.text && it.kind !== 'div') rows.push({ t: 'העתקה', ic: 'clip', run: () => { void navigator.clipboard.writeText(it.label && it.kind === 'note' ? `${it.text}\n(${it.label})` : it.text); toast('הועתק'); } });
  rows.push('-', { t: it.kind === 'div' ? 'הסרת החוצץ' : 'הסרה מהמחברת', ic: 'close', run: () => { void nbDelete(it); } });
  return rows;
}
async function nbRename(it: NbItem): Promise<void> {
  const what = it.kind === 'div' ? 'שם החוצץ' : it.kind === 'link' ? 'הערה קצרה על הקישור' : 'השם שיוצג';
  const t = await okPrompt(what, it.text, { title: it.kind === 'link' ? 'הערה על הקישור' : 'שינוי שם', ok: 'שמירה' });
  if (t == null) return;
  if (await nbPut({ nb: NB.id, id: it.id, text: t })) await nbAgain();
}
/** a card's words are edited in the card itself: leaving the box keeps them, Esc leaves them as they were */
function nbEdit(id: number): void {
  NB.edit = id;
  const body = $('#mnBody'); if (!body) return;
  nbPaint(body);
  const box = $<HTMLTextAreaElement>(`#nbGrid [data-id="${id}"] textarea.nbedit`, body);
  if (box) { box.scrollIntoView({ block: 'nearest' }); box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
}

/* ---------- adding ---------- */
/** a small window that lists things to choose one of, with a box that searches them → the one chosen */
function nbChoose<T>(title: string, hint: string, find: (q: string) => Promise<{ v: T; name: string; sub?: string; ic: string }[]>, extra?: { name: string; v: T }): Promise<T | null> {
  return new Promise(res => {
    const body = need(openPanel(title, `<div class="mnform nbpick"><input id="nbPickQ" type="search" placeholder="${esc(hint)}" aria-label="${esc(hint)}">
        <div class="mbdirs" id="nbPickList"></div>
        <div class="row">${extra ? `<button class="pbtn" id="nbPickX">${ICON('plus')}<span>${esc(extra.name)}</span></button>` : ''}<span class="mngrow"></span><button class="pbtn" id="nbPickNo">ביטול</button></div></div>`, 'mnpanel'), 'the window');
    let done = false, n = 0, timer = 0;
    const end = (v: T | null): void => { if (done) return; done = true; closePanel(); res(v); };
    const list = need($('#nbPickList', body), '#nbPickList');
    const inp = need($<HTMLInputElement>('#nbPickQ', body), '#nbPickQ');
    const draw = async (): Promise<void> => {
      const mine = ++n;
      let rows: { v: T; name: string; sub?: string; ic: string }[];
      try { rows = await find(inp.value.trim()); } catch (e) { list.innerHTML = `<div class="mnhint">${esc(mineErr(e))}</div>`; return; }
      if (mine !== n || done) return;
      list.innerHTML = rows.length ? rows.map((r, i) => `<button class="mbdir" data-i="${i}">${ICON(r.ic)}<span>${esc(r.name)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span></button>`).join('') : `<div class="mnhint">${inp.value.trim() ? 'לא נמצא' : 'אין כאן עדיין דבר'}</div>`;
      $$('[data-i]', list).forEach(b => b.onclick = () => { const r = rows[+need(b.dataset['i'], 'row')]; if (r) end(r.v); });
    };
    inp.oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => { void draw(); }, 200); };
    need($('#nbPickNo', body), '#nbPickNo').onclick = () => end(null);
    const x = $('#nbPickX', body); if (x && extra) x.onclick = () => end(extra.v);
    need($('#pclose'), '#pclose').addEventListener('click', () => end(null), { once: true });
    void draw();
    inp.focus();
  });
}
async function nbAddBook(): Promise<void> {
  const f = await nbChoose<Reader.Book>('קישור לספר', 'שם הספר', async q => {
    const r = q ? await bookFind(q, 14) : null;
    return (r ? r.list : []).map(b => ({ v: b, name: b.title || b.name, ic: 'book' }));
  });
  if (f && await nbPut({ nb: NB.id, kind: 'link', path: f.path, label: f.title || f.name })) await nbAgain();
}
async function nbAddPlace(): Promise<void> {
  const p: Reader.Place = parseHash();
  const path = typeof p.p === 'string' ? p.p : '';
  if (!path || !LIB.byPath.get(path)) { toast('אין ספר פתוח מאחורי האשכול'); return; }
  if (await nbPut({ nb: NB.id, kind: 'link', path, label: tabTitle(p), q: JSON.stringify(p) })) await nbAgain();
}
async function nbAddDoc(): Promise<void> {
  const NEW = -1;
  const t = await nbChoose<number>('מסמך שאני כותב', 'שם החיבור', async q => {
    const words = nbPlain(q).split(/\s+/).filter(Boolean);
    return (await DESK.call('mine_docs', { kind: 'book' })).filter(d => words.every(w => nbPlain(d.title).includes(w))).map(d => ({ v: d.t, name: d.title || 'ללא שם', sub: d.head.slice(0, 60), ic: 'pen' }));
  }, { name: 'חיבור חדש…', v: NEW });
  if (t == null) return;
  let of = t;
  if (t === NEW) {
    const title = await okPrompt('שם החיבור', NB.data ? NB.data.info.title : '', { title: 'חיבור חדש', ok: 'יצירה' });
    if (title == null) return;
    try { const r = await DESK.call('mine_doc_put', { kind: 'book', title: title.trim() || 'חיבור חדש' }); of = r.mt; void writeTitles(); } catch (e) { toast(mineErr(e), 5000); return; }
  }
  if (await nbPut({ nb: NB.id, kind: 'doc', of })) await nbAgain();
}
async function nbAddMark(): Promise<void> {
  const m = await nbChoose<UMark>('הערה אישית או הדגשה', 'מילים מההערה או מהמקום', async q => {
    const r = await DESK.call('mine_marks_find', { q });
    return r.rows.slice(0, 40).map(x => ({ v: x, name: (x.note || x.quote).slice(0, 70), sub: x.place || x.title, ic: 'nbmark' }));
  });
  if (m && await nbPut({ nb: NB.id, kind: 'mark', of: m.t })) await nbAgain();
}
async function nbAddSearch(): Promise<void> {
  const q = await nbChoose<Reader.Search>('חיפוש שמור', 'מילים מהחיפוש', async typed => {
    const rows: { v: Reader.Search; name: string; sub?: string; ic: string }[] = [];
    const now = SRCH.q;
    if (now && sbLabel(now)) rows.push({ v: now, name: sbLabel(now), sub: 'החיפוש שבחלונית החיפוש עכשיו', ic: 'search' });
    for (const s of S.srchSaved || []) if (s && s.q) rows.push({ v: s.q, name: s.name || sbLabel(s.q), sub: 'שמור', ic: 'star' });
    for (const h of (S.srchHist || []).slice(0, 15)) if (sbLabel(h)) rows.push({ v: h, name: sbLabel(h), sub: 'מהחיפושים האחרונים', ic: 'clock' });
    const words = nbPlain(typed).split(/\s+/).filter(Boolean);
    return rows.filter((r, i) => words.every(w => nbPlain(r.name).includes(w)) && rows.findIndex(x => x.name === r.name) === i);
  });
  if (q && await nbPut({ nb: NB.id, kind: 'search', text: sbLabel(q), q: JSON.stringify(q) })) await nbAgain();
}
/** a file's bytes as base64, as the engine takes them */
function nbB64(file: Blob): Promise<string> {
  return new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^[^,]*,/, '')); r.onerror = () => rej(r.error ?? new Error('read')); r.readAsDataURL(file); });
}
/** A picture becomes a card: the program keeps a copy of it with the notebook. */
async function nbKeepImage(name: string, mime: string, b64: string): Promise<void> {
  try {
    const kept = await DESK.call('mine_doc_file_put', { doc: NB.id, name, mime, b64 });
    if (await nbPut({ nb: NB.id, kind: 'image', path: kept })) { await nbAgain(); $('#nbGrid > [data-id]:last-child')?.scrollIntoView({ block: 'nearest' }); }
  } catch (e) { toast(mineErr(e), 5000); }
}
/** a picture the user chose */
function nbAddImage(): void {
  const inp = need($<HTMLInputElement>('#nbFile'), '#nbFile');
  inp.value = '';
  inp.onchange = async () => {
    const file = inp.files && inp.files[0]; if (!file) return;
    await nbKeepImage(file.name, file.type, await nbB64(file));
  };
  inp.click();
}
/** the name a pasted picture is kept under: it has none of its own */
function nbPastedName(mime: string): string {
  const ext = /^image\/(png|jpeg|gif|webp|bmp)$/.exec(mime)?.[1] ?? 'png';
  return `תמונה מודבקת.${ext === 'jpeg' ? 'jpg' : ext}`;
}
/** "הדבקת תמונה" of the list of things to add: the picture on the clipboard, read by the engine (the window's own
    reading would ask permission in a window of WebView2's); the window reads it only where the engine cannot. */
async function nbPasteImage(): Promise<void> {
  let b64: string | null = null, mime = 'image/png', here = false;
  try { const a = await DESK.call('clip_image', {}); here = a.here; b64 = a.b64; } catch (e) { /* the window's own */ }
  if (!here) {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(t => t.startsWith('image/'));
        if (type) { b64 = await nbB64(await item.getType(type)); mime = type; break; }
      }
    } catch (e) { b64 = null; }
  }
  if (!b64) { toast('אין תמונה בלוח. מעתיקים תמונה, או מצלמים את המסך, ואז מדביקים כאן.', 5000); return; }
  await nbKeepImage(nbPastedName(mime), mime, b64);
}
/** Ctrl+V on a notebook's page: a picture on the clipboard becomes a card. Text is left to the box it is pasted into. */
function nbOnPaste(ev: ClipboardEvent): void {
  const host = toolSheetHost('mine');
  if (!host || MINEAT.sec !== 'notebooks' || !NB.id || !$('#nbGrid', host)) return;
  const at = ev.target instanceof Node ? ev.target : null;
  if (at && at !== document.body && !host.contains(at)) return;   // a window opened above the notebook
  const file = Array.from(ev.clipboardData?.files ?? []).find(f => f.type.startsWith('image/'));
  if (!file) return;
  ev.preventDefault();
  void nbB64(file).then(b64 => nbKeepImage(file.name && file.name !== 'image.png' ? file.name : nbPastedName(file.type), file.type, b64));
}
document.addEventListener('paste', nbOnPaste);
async function nbAddFile(): Promise<void> {
  const path: unknown = await DESK.pick(false, 'קובץ מהמחשב', ['*']);
  if (typeof path !== 'string' || !path.trim()) return;
  if (await nbPut({ nb: NB.id, kind: 'file', path: path.trim() })) await nbAgain();
}
async function nbAddUrl(): Promise<void> {
  const v = await new Promise<{ url: string; name: string } | null>(res => {
    const body = need(openPanel('כתובת אינטרנט', `<div class="mnform"><label>הכתובת<input id="nbUrl" type="url" dir="ltr" placeholder="https://"></label><label>שם שיוצג (לא חובה)<input id="nbUrlName" type="text"></label>
      <div class="row"><button class="pbtn pri" id="nbUrlOk">הוספה</button><button class="pbtn" id="nbUrlNo">ביטול</button></div></div>`, 'mnpanel'), 'the window');
    let done = false;
    const end = (ok: boolean): void => {
      if (done) return;
      const url = need($<HTMLInputElement>('#nbUrl', body), '#nbUrl').value.trim();
      if (ok && !url) return;
      done = true; closePanel();
      res(ok ? { url: /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : 'https://' + url, name: need($<HTMLInputElement>('#nbUrlName', body), '#nbUrlName').value.trim() } : null);
    };
    need($('#nbUrlOk', body), '#nbUrlOk').onclick = () => end(true);
    need($('#nbUrlNo', body), '#nbUrlNo').onclick = () => end(false);
    body.onkeydown = e => { if (e.key === 'Enter') end(true); };
    need($('#pclose'), '#pclose').addEventListener('click', () => end(false), { once: true });
    need($<HTMLInputElement>('#nbUrl', body), '#nbUrl').focus();
  });
  if (v && await nbPut({ nb: NB.id, kind: 'url', path: v.url, text: v.name })) await nbAgain();
}
async function nbAddNew(kind: 'note' | 'task'): Promise<void> {
  const it = await nbPut({ nb: NB.id, kind, text: '' });
  if (!it) return;
  NB.kind = ''; NB.q = '';
  if (await nbLoad()) nbEdit(it.id);
}
async function nbAddDiv(): Promise<void> {
  const t = await okPrompt('שם החוצץ (מה שאחריו שייך לנושא הזה)', '', { title: 'חוצץ חדש', ok: 'הוספה' });
  if (t == null || !t.trim()) return;
  if (await nbPut({ nb: NB.id, kind: 'div', text: t })) await nbAgain();
}
function nbAddMenu(): CtxRow[] {
  const here = typeof (parseHash() as Reader.Place).p === 'string';
  return [
    { t: 'פתק', ic: 'note', run: () => nbAddNew('note') },
    { t: 'משימה', ic: 'nbtask', run: () => nbAddNew('task') },
    '-',
    { t: 'קישור לספר…', ic: 'book', run: () => nbAddBook() },
    { t: 'המקום הפתוח עכשיו בספר', ic: 'bookmark', off: !here, run: () => nbAddPlace() },
    { t: 'מסמך שאני כותב…', ic: 'pen', run: () => nbAddDoc() },
    { t: 'הערה אישית או הדגשה…', ic: 'nbmark', run: () => nbAddMark() },
    { t: 'חיפוש שמור…', ic: 'search', run: () => nbAddSearch() },
    '-',
    { t: 'תמונה…', ic: 'nbimg', run: () => nbAddImage() },
    { t: 'הדבקת תמונה', ic: 'paste', run: () => nbPasteImage() },
    { t: 'קובץ מהמחשב…', ic: 'file', run: () => nbAddFile() },
    { t: 'כתובת אינטרנט…', ic: 'nbweb', run: () => nbAddUrl() },
    '-',
    { t: 'חוצץ', ic: 'nbdiv', run: () => nbAddDiv() },
  ];
}

/* ---------- the notebook's page ---------- */
function nbPaint(body: HTMLElement): void {
  const d = NB.data; if (!d) return;
  const grid = need($('#nbGrid', body), '#nbGrid');
  const shown = nbShown();
  const free = !NB.kind && !NB.q.trim();
  grid.classList.toggle('still', !free);
  grid.innerHTML = shown.length
    ? shown.map(nbCardHtml).join('')
    : d.items.length ? `<div class="mnempty nbnone">${ICON('search')}<b>אין כאן פריטים כאלה</b><span>נסו סוג אחר או מילים אחרות.</span></div>`
      : mineEmpty('notebook', 'המחברת ריקה', 'אוספים לכאן כל מה ששייך לנושא: פתקים, קישורים לספרים ולקטעים, מסמכים שאתם כותבים, הערות, חיפושים, משימות, תמונות, קבצים וכתובות. מתוך ספר: מסמנים מילים, לחיצה ימנית, "הוספה למחברת".');
  $$('.nbkinds [data-k]', body).forEach(b => {
    const k = b.dataset['k'] ?? '';
    const n = k ? d.items.filter(i => i.kind === k).length : d.items.filter(i => i.kind !== 'div').length;
    b.classList.toggle('sel', k === NB.kind);
    b.classList.toggle('none', !!k && !n);
    const c = $('i', b); if (c) c.textContent = n ? String(n) : '';
  });
  // the pictures come from the engine, each once
  $$<HTMLElement>('.nbpic[data-pic]', grid).forEach(async el => {
    const name = el.dataset['pic'] ?? ''; const key = NB.id + '/' + name;
    let src = NB.pics.get(key);
    if (!src) {
      try { const f = await DESK.call('mine_doc_file', { doc: NB.id, name }); src = `data:${f.mime};base64,${f.b64}`; NB.pics.set(key, src); } catch { el.classList.add('lost'); el.textContent = 'התמונה לא נמצאה'; return; }
    }
    if (el.isConnected) el.innerHTML = `<img src="${src}" alt="" draggable="false">`;
  });
}
function nbWire(body: HTMLElement): void {
  const grid = need($('#nbGrid', body), '#nbGrid');
  const itemOf = (t: EventTarget | null): NbItem | null => {
    const card = t instanceof Element ? t.closest<HTMLElement>('[data-id]') : null;
    return card && NB.data ? NB.data.items.find(i => i.id === +need(card.dataset['id'], 'id')) ?? null : null;
  };
  grid.onclick = ev => {
    const it = itemOf(ev.target); if (!it) return;
    const act = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-act]')?.dataset['act'] : undefined;
    if (act === 'more') { const r = need(ev.target instanceof Element ? ev.target.closest('.nbmore') : null, 'the button').getBoundingClientRect(); cpShow(r.left, r.bottom + 2, nbItemMenu(it)); }
    else if (act === 'text') nbEdit(it.id);
    else if (act === 'src' || act === 'open') nbOpenItem(it);
    else if (act === 'done') void nbPut({ nb: NB.id, id: it.id, done: !it.done }).then(ok => { if (ok) void nbAgain(); });
  };
  grid.oncontextmenu = ev => {
    const it = itemOf(ev.target); if (!it || (ev.target instanceof Element && ev.target.closest('textarea'))) return;
    ev.preventDefault(); ev.stopPropagation(); cpShow(ev.clientX, ev.clientY, nbItemMenu(it));
  };
  // a card's words: leaving the box keeps them; a note or a task left with no words and no source is taken away
  const keep = async (box: HTMLTextAreaElement, cancel: boolean): Promise<void> => {
    const it = itemOf(box); if (!it || NB.edit !== it.id) return;
    NB.edit = 0;
    const text = box.value.trim();
    if (cancel || text === it.text) {
      if (!it.text && !it.path && (it.kind === 'note' || it.kind === 'task')) { try { await DESK.call('mine_nb_del', { nb: NB.id, id: it.id }); } catch (e) { console.warn('nb', e); } await nbAgain(); return; }
      nbPaint(body); return;
    }
    if (!text && !it.path && (it.kind === 'note' || it.kind === 'task')) { await nbDelete(it); return; }
    await nbPut({ nb: NB.id, id: it.id, text });
    await nbAgain();
  };
  grid.addEventListener('focusout', ev => { if (ev.target instanceof HTMLTextAreaElement && ev.target.classList.contains('nbedit')) void keep(ev.target, false); });
  grid.addEventListener('keydown', ev => {
    if (!(ev.target instanceof HTMLTextAreaElement) || !ev.target.classList.contains('nbedit')) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); void keep(ev.target, true); }
    else if (ev.key === 'Enter' && (ev.ctrlKey || itemOf(ev.target)?.kind === 'task')) { ev.preventDefault(); ev.target.blur(); }
  });
  // the user's own order: a card dragged onto another takes its place
  grid.addEventListener('dragstart', ev => {
    const it = itemOf(ev.target);
    if (!it || grid.classList.contains('still') || !ev.dataTransfer) { ev.preventDefault(); return; }
    NB.drag = it.id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(it.id));
    (ev.target as HTMLElement).classList.add('drag');
  });
  const over = (ev: DragEvent): HTMLElement | null => {
    if (!NB.drag) return null;
    const card = ev.target instanceof Element ? ev.target.closest<HTMLElement>('#nbGrid > [data-id]') : null;
    return card && +need(card.dataset['id'], 'id') !== NB.drag ? card : null;
  };
  grid.addEventListener('dragover', ev => {
    if (!NB.drag) return;
    ev.preventDefault();
    $$('.over', grid).forEach(c => c.classList.remove('over'));
    over(ev)?.classList.add('over');
  });
  grid.addEventListener('dragend', () => { NB.drag = 0; $$('.over,.drag', grid).forEach(c => c.classList.remove('over', 'drag')); });
  grid.addEventListener('drop', async ev => {
    const to = over(ev); const d = NB.data; const moved = NB.drag;
    NB.drag = 0;
    if (!to || !d || !moved) return;
    ev.preventDefault();
    const ids = d.items.map(i => i.id);
    const from = ids.indexOf(moved), at = ids.indexOf(+need(to.dataset['id'], 'id'));
    if (from < 0 || at < 0) return;
    ids.splice(from, 1); ids.splice(at, 0, moved);
    d.items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    nbPaint(body);
    try { await DESK.call('mine_nb_order', { nb: NB.id, ids }); } catch (e) { toast(mineErr(e), 5000); await nbAgain(); }
  });
}
/** The page of one notebook: its name, the search in it, what is added, the kinds, and the cards. */
async function nbDraw(body: HTMLElement, id: number): Promise<void> {
  const n = ++NB.n;
  if (NB.id !== id) { NB.id = id; NB.kind = ''; NB.edit = 0; NB.data = null; }
  if (!(await nbLoad())) { if (n === NB.n && body.isConnected) { MINEAT.arg = ''; void docsDraw(body, 'notebook', ''); } return; }
  if (n !== NB.n || !body.isConnected) return;
  const d = need(NB.data, 'the notebook');
  body.innerHTML = `<div class="nbtop">
      <button class="nbback" id="nbBack" title="לכל המחברות">${ICON('next')}<span>המחברות</span></button>
      <button class="nbname" id="nbName" title="שינוי שם">${ICON('notebook')}<b>${esc(d.info.title || 'ללא שם')}</b></button>
      ${d.before ? `<button class="nbback" id="nbOld" title="הטקסט של המחברת כפי שנכתב לפני שהפכה לכרטיסים, עם הכותרות וההדגשות שבו. הוא נפתח כחיבור.">${ICON('clock')}<span>הטקסט כפי שנכתב</span></button>` : ''}
      <div class="mngrow"></div>
      <div class="mnfind mdfind"><input id="nbQ" type="search" placeholder="חיפוש במחברת" value="${esc(NB.q)}" aria-label="חיפוש במחברת">${ICON('search')}</div>
      <button class="pbtn nbprt" id="nbPrt" title="הדפסת המחברת: הכול, או מה שבוחרים" aria-label="הדפסת המחברת">${ICON('printer')}</button>
      <button class="pbtn pri" id="nbAdd">${ICON('plus')}<span>הוספה</span></button>
    </div>
    <div class="nbkinds" role="tablist"><button data-k="">הכול<i></i></button>${NB_KINDS.map(k => `<button data-k="${k.k}">${ICON(k.ic)}${k.many}<i></i></button>`).join('')}</div>
    <div class="nbquick">${ICON('plus')}<input id="nbNew" type="text" placeholder="פתק חדש: כותבים ולוחצים Enter" aria-label="פתק חדש"></div>
    <input id="nbFile" type="file" accept="image/*" hidden>
    <div class="nbgrid" id="nbGrid"></div>`;
  need($('#nbBack', body), '#nbBack').onclick = () => mineGo('notebooks');
  const oldB = $('#nbOld', body);
  if (oldB) oldB.onclick = () => { void nbOldText(d.info, d.before ?? 0); };
  need($('#nbName', body), '#nbName').onclick = async () => {
    const t = await okPrompt('שם המחברת (הנושא שלה)', d.info.title, { title: 'שינוי שם', ok: 'שמירה' });
    if (t == null || !t.trim() || t.trim() === d.info.title) return;
    try { await DESK.call('mine_doc_put', { id, title: t.trim() }); } catch (e) { toast(mineErr(e), 5000); return; }
    writeRenamed(id, t.trim());
    void nbDraw(body, id);
  };
  need($('#nbPrt', body), '#nbPrt').onclick = () => { void nbPrint(id); };
  const add = need($('#nbAdd', body), '#nbAdd');
  add.onclick = () => { const r = add.getBoundingClientRect(); cpShow(r.left, r.bottom + 4, nbAddMenu()); };
  $$('.nbkinds [data-k]', body).forEach(b => b.onclick = () => { NB.kind = b.dataset['k'] ?? ''; NB.edit = 0; nbPaint(body); });
  const q = need($<HTMLInputElement>('#nbQ', body), '#nbQ');
  q.oninput = () => { NB.q = q.value; NB.edit = 0; nbPaint(body); };
  q.onkeydown = e => { if (e.key === 'Escape' && q.value) { e.stopPropagation(); q.value = ''; NB.q = ''; nbPaint(body); } };
  const quick = need($<HTMLInputElement>('#nbNew', body), '#nbNew');
  quick.onkeydown = async e => {
    if (e.key !== 'Enter' || !quick.value.trim()) return;
    const text = quick.value; quick.value = '';
    // a new thing stands last, as everything added does: under the divider added before it
    if (await nbPut({ nb: id, kind: 'note', text })) { await nbAgain(); $('#nbGrid > [data-id]:last-child', body)?.scrollIntoView({ block: 'nearest' }); }
    quick.focus();
  };
  nbWire(body);
  nbPaint(body);
}

/** The text of a notebook as an older version wrote it, kept among its versions: opened as a book that is being
    written (made once, found again by its name), where its headings and its bold letters are seen. */
async function nbOldText(info: Engine.MineDocInfo, ver: number): Promise<void> {
  if (!ver) return;
  const title = (info.title || 'מחברת') + ' (כפי שנכתבה)';
  try {
    const have = (await DESK.call('mine_docs', { kind: 'book' })).find(x => x.title === title);
    if (have) { writeOpen(have.id, title); return; }
    const body = await DESK.call('mine_doc_ver', { id: ver });
    const r = await DESK.call('mine_doc_put', { kind: 'book', title, body });
    writeOpen(r.id, title);
  } catch (e) { toast(mineErr(e), 5000); }
}

/* a tab of an older version that showed a notebook in the editor: a notebook is no document any more, the tab goes */
void (async () => {
  let nbs: Engine.MineDocInfo[];
  try { nbs = await DESK.call('mine_docs', { kind: 'notebook' }); } catch { return; }
  const ids = new Set(nbs.map(d => String(d.id)));
  const tabs = S.tabs || [];
  const keep = tabs.filter(t => !(t && t.params && ids.has(String((t.params as Reader.Place)['write'] ?? ''))));
  const here = ids.has(String((parseHash() as Reader.Place)['write'] ?? ''));
  if (keep.length === tabs.length && !here) return;
  S.tabs = keep; S.tabIdx = Math.max(0, Math.min(S.tabIdx || 0, keep.length - 1)); save();
  if (here) go({}, false);
  drawTabs();
})();
