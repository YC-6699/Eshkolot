/* =====================================================================
   תפריט ההקשר: קטן ומסודר, נפתח בלחיצה ימנית וגם מעצמו כשמסמנים כמה מילים.
   שלוש העתקות: טקסט בלבד, עם מקור (בתבנית שבהגדרות ← העתקה), ועם מידע ביבליוגרפי מלא;
   סימניה למקום; הזרחה בצבעים (נשמרת במחשב, לא בספר) ומחק; תפריטי משנה (חיפוש, מילון, עוד).
   צורת ההעתקה עצמה בקובץ 58-copy-format.js.
   ===================================================================== */
Object.assign(ICONS, {
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  copySrc: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/><path d="M11 12h6M11 16h4"/>',
  quote: '<path d="M4 6h16M4 10h10M4 14h16M4 18h8"/>',
  marker: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  eraser: '<path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l10-10a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 19"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  dict: '<path d="M4 19.5V5a2 2 0 0 1 2-2h13v16H6.5a2.5 2.5 0 0 0 0 5H19"/><path d="M9 7h6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
});
const HL_COLORS = [['#fde047', 'צהוב'], ['#86efac', 'ירוק'], ['#93c5fd', 'כחול'], ['#f9a8d4', 'ורוד'], ['#fdba74', 'כתום']];
if (!Array.isArray(S.hlHide)) S.hlHide = [];

/** @param {string} text @param {string} toastMsg @param {Reader.Book[]} [books] the books it is of; without them: those of the words chosen, else those it names */
async function clipWrite(text, toastMsg, books){
  if (!await limitTake(books || await limitOfSel(text), text)) return;
  try { await navigator.clipboard.writeText(text); toast(toastMsg); } catch(e) { toast('ההעתקה לא הצליחה'); }
}
const ctxCopy = si => clipWrite(selCopyText(si), 'הועתק');
const ctxCopySrc = si => clipWrite(citeJoin(selCopyText(si), selCite(si)), 'הועתק עם מקור');
function ctxCopyBib(si){
  const p = selPlace(si); if (!p) return ctxCopy(si);
  const box = si.cid != null ? LIB.files[si.cid] : null;
  let bib;
  if (box) { const c = CACHE.get(box.id); bib = bibString(box, c ? locusOf(box, c, 0) : ''); }
  else bib = bibString(p.f, locusOf(p.f, p.b, p.i1));
  return clipWrite(citeJoin(selCopyText(si), bib), 'הועתק עם מידע ביבליוגרפי');
}

/* ---------- highlighting and notes: kept by the engine, drawn by 75-mine-marks.ts ---------- */
function hlKey(si){ return si.k || (si.i != null ? 'i' + si.i : si.cid != null ? 'c' + si.cid : null); }
function ctxMark(si, color){ umColorFromSel(color); }
function ctxErase(si){ umEraseFromSel(); }

/* ---------- bookmarks of a place ---------- */
function ctxBookmark(si){
  const p = selPlace(si); if (!p) return;
  const e = p.b.E[p.i1]; const u = p.b.units[unitIndexOfEntry(p.b, p.i1)];
  const params = place({ u: unitIndexOfEntry(p.b, p.i1), k: e && lineKey(p.b, e) || null, l: e && e.raw != null && !lineKey(p.b, e) ? e.raw : null });
  const label = (u && u.title ? dafShort(u.title) : '') + (e && e.ord && lineKey(p.b, e) ? ':' + heb(e.ord) : '');
  S.bookmarks = S.bookmarks || []; S.bookmarks.unshift({ title: p.f.title, label, quote: si.text.slice(0, 80), params, t: Date.now() }); save();
  toast('נוספה סימניה'); sideDraw();
}

/* ---------- the menu ----------
   Every item is in CTX_ITEMS; what the menu shows, in what order, and which items sit in a sub-menu,
   is a layout: S.ctxLayout (null = CTX_LAYOUT_DEF), an array of item ids, '-' (a line), 'hl' (the highlight
   colours) or a group { g, t, ic, items: [ids] } shown as one row with a small arrow that opens its sub-menu.
   Items in S.ctxHidden are not shown. An item that the layout does not name (a new one) goes into 'more'.
   (The settings of the menu are in the settings, by the settings thread.) */
const hasNikud = t => /[ְ-ׇֻּׁׂ]/.test(t || '');
function ctxRun(fn){ return si => { const f = ST.bookId != null ? LIB.files[ST.bookId] : null; return fn(si, f); }; }
const CTX_ITEMS = {
  copy: { t: 'העתקה', ic: 'copy', key: 'Ctrl+C', run: si => ctxCopy(si) },
  copysrc: { t: 'העתקה עם מקור', ic: 'copySrc', get key(){ return keysHint('copysrc'); }, run: si => ctxCopySrc(si) },   // its keys are the user's choice (80-shortcuts.js)
  copybib: { t: 'העתקה עם מידע ביבליוגרפי', ic: 'quote', run: si => ctxCopyBib(si) },
  // a link that opens this book at these words, to send to a friend (87-book-links.ts)
  link: { t: 'העתקת קישור למקום הזה', ic: 'link', when: si => linkCanSel(si), run: si => linkCopySel(si) },
  // the other way from the copy settings: shown only when the text has niqqud
  copyalt: { t: () => S.copyOpt.nik ? 'העתקה בלי ניקוד' : 'העתקה עם ניקוד', ic: 'copy', when: si => hasNikud(si.text) || hasNikud(window.getSelection().toString()),
    run: si => { const was = S.copyOpt.nik; S.copyOpt.nik = !was; try { return ctxCopy(si); } finally { S.copyOpt.nik = was; } } },
  bm: { t: 'הוספת סימניה', ic: 'bookmark', run: si => ctxBookmark(si) },
  note: { t: () => UM.attach ? 'הצמדת ההערה למילים אלה' : 'הערה אישית', ic: 'note', when: si => !!hlKey(si), run: () => umNoteFromSel() },
  // into the notebook used last; the arrow at the row's end lists the other notebooks and the books being written (76-mine-docs.ts).
  // `more` = the rows of that list; `moreName` + `moreRun` = the same choice as one row, where the item was put inside a group
  clip: { t: () => mineClipName(), ic: 'notebook', run: si => mineClip(si), more: si => mineClipRows(si), moreName: 'מחברת אחרת או חיבור…', moreRun: si => mineClip(si, 'ask') },
  // the words chosen as a text of the tool השוואת נוסחים (86-compare-tool.ts): the first text, then the second
  cmpsel: { t: 'השוואת נוסחים', ic: 'compare', run: si => cmptFromSel(si) },
  cmpsel3: { t: () => cmptAddName(), ic: 'compare', when: () => !!cmptOpenJob(), run: si => cmptSelAdd(si) },
  cmpsel2: { t: 'השוואה לקטע שסימנתי', ic: 'compare', when: () => !!cmptWaiting(), run: si => cmptSelSecond(si) },
  searchbook: { t: 'בספר', ic: 'find', run: si => { openSearch('family'); $('#sq').value = si.text; runSearch(); } },
  search: { t: 'בספרייה', ic: 'library', run: si => { SRCH.q = { mode: 'basic', terms: si.text.split(/\s+/).slice(0, 8).map(w => ({ text: w, pre: true, plene: true, suf: false })), dist: 3, order: true, notes: false, cats: null }; SRCH.pendingRun = true; srchRun(); } },
  parsrch: { t: 'מקבילות', ic: 'link', run: si => { SRCH.q = { mode: 'par', par: si.text, terms: [], dist: 5, notes: false, cats: null }; SRCH.pendingRun = true; srchRun(); } },
  // the same words searched in another program of this computer (97-ext-search.ts); `home` = the group a layout
  // that does not name the item yet puts it in
  extresp: { t: 'בפרויקט השו"ת', ic: 'extsearch', home: 'search', get key(){ return extKey('responsa'); }, when: () => extHas('responsa'), run: si => extSend('responsa', extQueryOfText(si.text)) },
  extotzar: { t: 'באוצר החכמה', ic: 'extsearch', home: 'search', get key(){ return extKey('otzar'); }, when: () => extHas('otzar'), run: si => extSend('otzar', extQueryOfText(si.text)) },
  conc: { t: 'קונקורדנציה', ic: 'list', when: () => { const f = ST.bookId != null ? LIB.files[ST.bookId] : null; return !!f && corpOfFile(f) === 'tanakh'; }, run: si => { openSearch('tanakh'); $('#sq').value = si.text; runSearch(); } },
  dict: { t: 'חיפוש במילון', ic: 'dict', run: si => openDict(si.text) },
  ja: { t: 'באותיות ערביות', ic: 'text', run: si => { showTip(document.body, `<div class="tt">באותיות ערביות</div><div dir="rtl" style="font-size:20px;font-family:'Traditional Arabic','Arabic Typesetting','Segoe UI',serif">${esc(ja2ar(si.text))}</div>`); $('#tip').style.left = '30%'; $('#tip').style.top = '120px'; } },
  gloss: { t: 'הוספה למילון האישי', ic: 'plus', run: si => addGloss(si.text.trim().split(/\s+/)[0]) },
  cited: { t: 'מצוטט ב… / מי מביא', ic: 'quote', when: si => { const p = selPlace(si); const e = p && p.b.E[p.i1]; return !!(e && e.addr && e.addr.length); },
    run: si => { const p = selPlace(si); if (p) openSources(p.f, p.b, p.b.E[p.i1]); } },
  // from a commentary to the words it is on (a click on its paragraph once did it, unasked)
  base: { t: () => { const f = LIB.files[ST.bookId]; return 'פתיחת המקום ב' + (f && f.target != null ? LIB.files[f.target].title : ''); }, ic: 'book', home: 'more',
    when: si => { const f = LIB.files[ST.bookId]; return ST.mode === 'plain' && !!f && f.target != null && !!CACHE.get(f.id); },
    run: si => { const f = LIB.files[ST.bookId], b = CACHE.get(f.id), p = selPlace(si); openParentAtEntry(f, b, p ? p.i1 : NAV.at); } },
  // the Talmud's own references of the passage (88-mesoret.ts): never written in the text (the owner's rule), only here
  mesorat: { t: 'מסורת התלמוד', ic: 'link', when: si => mesoretCtxHas(si, 'mesorat'), run: si => mesoretCtxOpen(si, 'mesorat') },
  einm: { t: 'עין משפט', ic: 'list', when: si => mesoretCtxHas(si, 'ein_mishpat'), run: si => mesoretCtxOpen(si, 'ein_mishpat') },
};
const CTX_LAYOUT_DEF = ['copy', 'copysrc', 'copybib', 'copyalt', 'link', '-', 'bm', 'note', 'clip', 'cmpsel2', 'cmpsel3', 'cmpsel', '-',
  { g: 'search', t: 'חיפוש', ic: 'search', items: ['searchbook', 'search', 'parsrch', 'conc', 'extresp', 'extotzar'] },
  { g: 'dict', t: 'מילון', ic: 'dict', items: ['dict', 'ja', 'gloss'] },
  { g: 'more', t: 'מראי מקום', ic: 'quote', items: ['base', 'cited', 'mesorat', 'einm'] },
  '-', 'hl'];
// the layout in force: the saved one, cleaned, and every item it does not name (and that is not hidden) in 'more'
function ctxLayout(){
  const src = Array.isArray(S.ctxLayout) && S.ctxLayout.length ? S.ctxLayout : CTX_LAYOUT_DEF;
  const hidden = new Set(Array.isArray(S.ctxHidden) ? S.ctxHidden : []);
  const seen = new Set(), L = [];
  for (const x of src) {
    if (x === '-' || x === 'hl') { if (x === 'hl') { if (seen.has('hl')) continue; seen.add('hl'); } L.push(x); continue; }
    if (typeof x === 'string') { if (CTX_ITEMS[x] && !seen.has(x)) { seen.add(x); L.push(x); } continue; }
    if (x && x.g) { const items = (x.items || []).filter(id => CTX_ITEMS[id] && !seen.has(id) && seen.add(id)); L.push({ g: x.g, t: x.t || x.g, ic: x.ic || 'more', items }); }
  }
  // a new item that belongs in a group the layout has goes there (the owner's rule for the searches in other programs)
  for (const id of Object.keys(CTX_ITEMS)) { const it = CTX_ITEMS[id]; if (seen.has(id) || !it.home) continue; const g = L.find(x => x && x.g === it.home); if (g) { g.items.push(id); seen.add(id); } }
  const missing = Object.keys(CTX_ITEMS).filter(id => !seen.has(id) && !hidden.has(id));
  if (missing.length) {
    let more = L.find(x => x && x.g === 'more');
    if (!more) { more = { g: 'more', t: 'עוד', ic: 'more', items: [] }; const at = L.lastIndexOf('-'); L.splice(at > 0 ? at : L.length, 0, more); }
    more.items.push(...missing);
  }
  return L.map(x => typeof x === 'object' ? Object.assign({}, x, { items: x.items.filter(id => !hidden.has(id)) }) : x).filter(x => !(typeof x === 'string' && x !== '-' && x !== 'hl' && hidden.has(x)) && !(x === 'hl' && hidden.has('hl')));
}
function ctxClose(){ const m = $('#ctx'); if (m) m.style.display = 'none'; ctxSubClose(); }
function ctxSubClose(){ const s = $('#ctxSub'); if (s) s.remove(); $$('#ctx .open').forEach(x => x.classList.remove('open')); }
function showCtx(x, y, si){
  const m = $('#ctx'); m.className = 'ctx2'; K5.lastSi = si; ctxSubClose();
  umSelKeep();   // the words chosen now, for a note or a highlight made from the menu (75-mine-marks.ts)
  const ok = id => { const it = CTX_ITEMS[id]; try { return it && (!it.when || it.when(si)); } catch(e) { return false; } };
  const lbl = it => typeof it.t === 'function' ? it.t() : it.t;
  // a row of the menu itself may end with an arrow of its own (`more`): the row does the thing, the arrow opens its list.
  // Inside a group there is no room for a list beside a list: the choice is a row after it.
  const row = (id, top) => { const it = CTX_ITEMS[id];
    return `<button data-a="${id}">${ICON(it.ic)}<span>${esc(lbl(it))}</span>${it.key ? `<kbd>${it.key}</kbd>` : ''}${it.more && top ? `<i class="ctxar ctxmore" data-more="${id}" title="${esc(it.moreName.replace(/…$/, ''))}">${ICON('sep')}</i>` : ''}</button>`
      + (it.more && !top ? `<button data-a2="${id}">${ICON(it.ic)}<span>${esc(it.moreName)}</span></button>` : ''); };
  const cols = HL_COLORS.filter((c, i) => !S.hlHide.includes(i));
  const parts = [];
  for (const e of ctxLayout()) {
    if (e === '-') { parts.push('-'); continue; }
    if (e === 'hl') { if (cols.length) parts.push(`<div class="ctxhl"><span>${ICON('marker')}הזרחה</span>${cols.map(([c, n]) => `<i data-col="${c}" style="background:${c}" title="${n}"></i>`).join('')}<b data-a="erase" title="מחיקת ההזרחה">${ICON('eraser')}</b></div>`); continue; }
    if (typeof e === 'object') { const items = e.items.filter(ok); if (items.length) parts.push(`<button data-g="${esc(e.g)}" aria-haspopup="true">${ICON(e.ic)}<span>${esc(e.t)}</span><i class="ctxar">${ICON('sep')}</i></button>`); continue; }
    if (ok(e)) parts.push(row(e, true));
  }
  // lines only between items: never two together, never first or last
  const clean = []; for (const p of parts) { if (p === '-' && (!clean.length || clean[clean.length - 1] === '-')) continue; clean.push(p); }
  while (clean.length && clean[clean.length - 1] === '-') clean.pop();
  m.innerHTML = clean.map(p => p === '-' ? '<hr>' : p).join('');
  m.style.display = 'flex';
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
  m.style.top = Math.max(6, Math.min(y, innerHeight - h - 8)) + 'px';
  const groups = new Map(ctxLayout().filter(e => typeof e === 'object').map(e => [e.g, e]));
  // a sub-menu opens beside its row, on the hover (or a click), to the left where there is room
  const openSub = btn => {
    if (btn.classList.contains('open') && $('#ctxSub')) return;
    ctxSubClose();
    const g = groups.get(btn.dataset.g); if (!g) return;
    const s = document.createElement('div'); s.id = 'ctxSub'; s.className = 'ctx2 ctxsub';
    s.innerHTML = g.items.filter(ok).map(id => row(id, false)).join('');
    m.appendChild(s); btn.classList.add('open');
    const r = btn.getBoundingClientRect(), mr = m.getBoundingClientRect(), sw = s.offsetWidth, sh = s.offsetHeight;
    let left = mr.left - sw + 2; if (left < 6) left = Math.min(mr.right - 2, innerWidth - sw - 6);
    s.style.left = left + 'px';
    s.style.top = Math.max(6, Math.min(r.top - 4, innerHeight - sh - 8)) + 'px';
  };
  // the list a row's own arrow opens: its rows come from the item (they may need the engine), and stand where a group's would
  let moreRows = [];
  const openMore = async ar => {
    const btn = ar.closest('button'), it = CTX_ITEMS[ar.dataset.more];
    if (!btn || !it || (btn.classList.contains('open') && $('#ctxSub'))) return;
    ctxSubClose(); btn.classList.add('open');
    let rows; try { rows = await it.more(si); } catch(e) { rows = []; }
    if (!btn.isConnected || !btn.classList.contains('open') || m.style.display === 'none') return;
    moreRows = rows;
    const s = document.createElement('div'); s.id = 'ctxSub'; s.className = 'ctx2 ctxsub';
    s.innerHTML = rows.map((r, i) => r.h ? `<div class="ctxh">${esc(r.h)}</div>` : `<button data-m="${i}">${ICON(r.ic)}<span>${esc(r.t)}</span></button>`).join('');
    m.appendChild(s);
    const r = btn.getBoundingClientRect(), mr = m.getBoundingClientRect(), sw = s.offsetWidth, sh = s.offsetHeight;
    let left = mr.left - sw + 2; if (left < 6) left = Math.min(mr.right - 2, innerWidth - sw - 6);
    s.style.left = left + 'px';
    s.style.top = Math.max(6, Math.min(r.top - 4, innerHeight - sh - 8)) + 'px';
  };
  $$('[data-g]', m).forEach(b => {
    b.addEventListener('mouseenter', () => { clearTimeout(showCtx.t); showCtx.t = setTimeout(() => openSub(b), 120); });
    b.addEventListener('mouseleave', () => clearTimeout(showCtx.t));
  });
  $$('[data-more]', m).forEach(ar => {
    ar.addEventListener('mouseenter', () => { clearTimeout(showCtx.t); showCtx.t = setTimeout(() => openMore(ar), 120); });
    ar.addEventListener('mouseleave', () => clearTimeout(showCtx.t));
  });
  // another row under the mouse closes the list that is open; the row whose own list it is leaves it
  $$(':scope > button[data-a], :scope > .ctxhl', m).forEach(b => b.addEventListener('mouseenter', () => { if (b.classList.contains('open')) return; clearTimeout(showCtx.t); showCtx.t = setTimeout(ctxSubClose, 180); }));
  m.onclick = ev => {
    const col = ev.target.closest('[data-col]'), btn = ev.target.closest('[data-a]'), grp = ev.target.closest('[data-g]');
    const more = ev.target.closest('[data-more]'), mrow = ev.target.closest('[data-m]'), a2 = ev.target.closest('[data-a2]');
    if (grp) { openSub(grp); return; }
    if (more) { clearTimeout(showCtx.t); openMore(more); return; }
    if (mrow) { const r = moreRows[+mrow.dataset.m]; ctxClose(); if (r && r.run) r.run(); return; }
    if (a2) { const it = CTX_ITEMS[a2.dataset.a2]; ctxClose(); if (it && it.moreRun) it.moreRun(si); return; }
    if (!col && !btn) return;
    ctxClose();
    if (col) return ctxMark(si, col.dataset.col);
    const a = btn.dataset.a;
    if (a === 'erase') return ctxErase(si);
    const it = CTX_ITEMS[a]; if (it) it.run(si);
  };
}
// selecting a few words opens the menu by itself
document.addEventListener('mouseup', ev => {
  if (ev.button !== 0 || S.selMenu === false) return;
  if (ev.target.closest('#ctx,.okpop,#panel,input,textarea,select,button,#bar,#navrow,#side')) return;
  if (!ev.target.closest('#view')) return;
  clearTimeout(K5.selTimer);
  K5.selTimer = setTimeout(() => {
    const si = selInfo(); if (!si || si.text.length < 2) return;
    const sel = window.getSelection(); if (!sel.rangeCount) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    showCtx(r.left + r.width / 2 - 110, r.bottom + 8, si);
    const m = $('#ctx'); if (r.bottom + m.offsetHeight + 12 > innerHeight) m.style.top = Math.max(6, r.top - m.offsetHeight - 8) + 'px';
  }, 30);
});
// Ctrl+C copies as the copy settings say (copying with the source is an action with keys of its own: 80-shortcuts.js, copysrc)
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !(e.code === 'KeyC')) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const si = selInfo(); if (!si || !window.getSelection().anchorNode || !window.getSelection().anchorNode.parentElement.closest('#view')) return;
  e.preventDefault(); $('#ctx').style.display = 'none';
  ctxCopy(si);
}, true);


