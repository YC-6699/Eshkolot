/* =====================================================================
   The right click everywhere (the owner's request, Dec 2026: "two menus" — the program's own on selected
   text, and Windows' browser menu with Back, Refresh, Save as, Print, Inspect everywhere else; and his rule:
   "בתוכנה הזאת הכל שלנו, בלי שאריות מאחרים"). The browser's menu never shows (WebView2's own menu is
   also turned off in every window, main.rs `no_browser_menu`); the program's menu answers instead:
   - on a line of a book: the line is selected and the program's menu of selected text opens for it
     (copy, copy with the source, bookmark, personal note, notebook, highlight… — 56-context.js);
   - in a box one types in: undo, cut, copy, paste, select all (paste reads the clipboard through the
     engine, `clip_read`: the window's own reading would ask permission in a window of WebView2's);
   - on a book or a folder of the library list: open, open in a new tab, favourites, the section;
   - on a tab: a new tab, a copy of this tab, closing it, the tab closed last;
   - on text selected elsewhere: copying it;
   - anywhere else: back and forward in the tab, a new tab, the tab closed last, and in a book its
     bookmark and search; and where there is something to print, הדפסה (98-print-places.ts);
   - on a result of the search: open (here, in a new tab, with the commentaries), copy it with its
     source, and show only its book's results;
   - in the pages shown inside the program (the files search, ירוץ קורא): the boxes' menu, and copying
     what is selected.
   A place with a menu of its own cancels the event first, and this one only answers an event no one
   answered. S.ctxmenu === false (settings ← העתקה וסימון ← תפריט לחיצה ימנית) only stops the menu of a book's text.
   ===================================================================== */
type CtxRow = { t: string; ic: string; key?: string; off?: boolean; run: () => void | Promise<void> } | CtxSwatches | '-';
/** A row of colours to choose from (a tab's colour): `cur` the one chosen, '' none; the first swatch takes it away. */
type CtxSwatches = { sw: { k: string; c: string; name: string }[]; t: string; cur: string; pick: (k: string) => void };

Object.assign(ICONS, {
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20"/><path d="M8.1 15.9 20 4"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  selall: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2.5"/><path d="M8 12h8"/>',
});

type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
const CP_TEXT_INPUT = /^(text|search|url|tel|email|password|number)?$/;

/** The box one types in that the event is on (an input of text, a textarea, an editable element), or null. */
function cpEditable(t: EventTarget | null): Editable | null {
  const el = t && (t as Node).nodeType === 1 ? t as Element : t && (t as Node).parentElement;
  const box = el && el.closest('input, textarea, [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only]');
  // a book's text takes a caret and nothing can be typed in it (86-caret.ts): it is no box
  if (!box || box.hasAttribute('data-caret')) return null;
  if (box.tagName === 'INPUT' && !CP_TEXT_INPUT.test((box.getAttribute('type') || '').toLowerCase())) return null;
  return box as Editable;
}

/** The clipboard's text: from the engine (Windows), else — the test server — the window's own reading. */
async function cpClipText(): Promise<string | null> {
  try { const a = await DESK.call('clip_read', {}); if (a.here) return a.text; } catch(e) { /* no engine: the window's own */ }
  try { return await navigator.clipboard.readText(); } catch(e) { return null; }
}

/** The menu of a box one types in: undo, cut, copy, paste, select all — what the browser's menu gave there. */
function cpEditRows(box: Editable): CtxRow[] {
  const d = box.ownerDocument, win = d.defaultView;
  const field = box.tagName === 'INPUT' || box.tagName === 'TEXTAREA' ? box as HTMLInputElement | HTMLTextAreaElement : null;
  const ro = field ? field.readOnly || field.disabled : false;
  const secret = !!field && field.getAttribute('type') === 'password';
  // what is selected now, kept: the click on the menu must find it again in the box
  let from: number | null = null, to: number | null = null, range: Range | null = null, text = '';
  if (field) {
    try { from = field.selectionStart; to = field.selectionEnd; } catch(e) { /* a number box has no selection to read */ }
    if (from != null && to != null) text = field.value.slice(from, to);
  } else {
    const sel = win && win.getSelection();
    if (sel && sel.rangeCount && box.contains(sel.anchorNode)) { range = sel.getRangeAt(0).cloneRange(); text = sel.toString(); }
  }
  const back = () => {
    box.focus();
    if (field && from != null && to != null) { try { field.setSelectionRange(from, to); } catch(e) { /* not a box with a selection */ } }
    const sel = win && win.getSelection();
    if (range && sel) { sel.removeAllRanges(); sel.addRange(range); }
  };
  const write = async (t: string) => { try { await navigator.clipboard.writeText(t); return true; } catch(e) { toast('ההעתקה לא הצליחה'); return false; } };
  return [
    { t: 'ביטול', ic: 'undo', key: 'Ctrl+Z', off: ro, run: () => { back(); d.execCommand('undo'); } },
    '-',
    { t: 'גזירה', ic: 'cut', key: 'Ctrl+X', off: ro || secret || !text, run: async () => { if (await write(text)) { back(); d.execCommand('delete'); } } },
    { t: 'העתקה', ic: 'copy', key: 'Ctrl+C', off: secret || !text, run: () => { void write(text); back(); } },
    { t: 'הדבקה', ic: 'paste', key: 'Ctrl+V', off: ro, run: async () => {
      let t = await cpClipText();
      if (!t) { toast('אין טקסט להדבקה'); back(); return; }
      t = t.replace(/\r\n?/g, '\n');
      if (box.tagName === 'INPUT') t = t.replace(/\n+/g, ' ');
      back(); d.execCommand('insertText', false, t);
    } },
    '-',
    { t: 'בחירת הכל', ic: 'selall', key: 'Ctrl+A', run: () => { box.focus(); if (field) field.select(); else d.execCommand('selectAll'); } },
  ];
}

/** Draws the rows into the program's menu (#ctx, the look of the menu of selected text) at x, y. */
function cpShow(x: number, y: number, rows: CtxRow[]): void {
  const m = need($('#ctx'), 'the menu');
  m.className = 'ctx2';
  const clean: CtxRow[] = [];
  for (const r of rows) { if (r === '-' && (!clean.length || clean[clean.length - 1] === '-')) continue; clean.push(r); }
  while (clean.length && clean[clean.length - 1] === '-') clean.pop();
  if (!clean.length) { m.style.display = 'none'; return; }
  m.innerHTML = clean.map((r, n) => r === '-' ? '<hr>'
    : 'sw' in r ? `<div class="cpsw">${ICON('palette')}<span>${esc(r.t)}</span><span class="cpsws">`
        + `<button data-sw="${n}" data-k="" class="none${r.cur ? '' : ' on'}" title="בלי צבע"></button>`
        + r.sw.map(c => `<button data-sw="${n}" data-k="${c.k}" style="--c:${c.c}" title="${esc(c.name)}"${c.k === r.cur ? ' class="on"' : ''}></button>`).join('')
        + '</span></div>'
    : `<button data-cp="${n}"${r.off ? ' disabled' : ''}>${ICON(r.ic)}<span>${esc(r.t)}</span>${r.key ? `<kbd>${esc(r.key)}</kbd>` : ''}</button>`).join('');
  m.style.display = 'flex';
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
  m.style.top = Math.max(6, Math.min(y, innerHeight - h - 8)) + 'px';
  m.onclick = ev => {
    const el = ev.target instanceof Element ? ev.target : null;
    const sw = el && el.closest<HTMLElement>('[data-sw]');
    if (sw) {
      const r = clean[Number(sw.dataset['sw'])];
      m.style.display = 'none';
      if (r && r !== '-' && 'sw' in r) r.pick(sw.dataset['k'] || '');
      return;
    }
    const b = el && el.closest<HTMLElement>('[data-cp]'); if (!b) return;
    const r = clean[Number(b.dataset['cp'])];
    m.style.display = 'none';
    if (r && r !== '-' && !('sw' in r) && !r.off) void r.run();
  };
}

/** The tab's own rows: back and forward, a new tab, the tab closed last. */
function cpTabRows(): CtxRow[] {
  const t = tabCur();
  return [
    { t: 'חזרה', ic: 'prev', key: keysHint('back'), off: !(t && t.back && t.back.length), run: () => tabGo(-1) },
    { t: 'קדימה', ic: 'next', key: keysHint('fwd'), off: !(t && t.fwd && t.fwd.length), run: () => tabGo(1) },
    '-',
    { t: 'לשונית חדשה', ic: 'plus', key: keysHint('newtab'), run: () => openInNewTab({}) },
    ...(KEYS.closed.length ? [{ t: 'פתיחה מחדש של הלשונית שנסגרה', ic: 'restore', key: keysHint('reopen'), run: () => keysReopen() }] : []),
  ];
}

/** A second tab of the same place, with the first one's size of a PDF's pages (the new tab's own from then on). */
function tabDouble(tab: Reader.Tab): void {
  openInNewTab(JSON.parse(JSON.stringify(tab.params || {})));
  const made = (S.tabs || [])[S.tabIdx];
  if (made && made !== tab && (tab.pz || tab.pl)) pdfZCarry(tab, made);
  if (made && made !== tab && (tab.fs || tab.cfs)) { if (tab.fs) made.fs = tab.fs; if (tab.cfs) made.cfs = tab.cfs; bookFsApply(); save(); }
}
/** The rows of a tab in the tabs row (59-tabs-more.ts: pin, colour, closing the others). */
function cpTabMenu(i: number): CtxRow[] {
  const tabs = S.tabs || [], tab = tabs[i];
  if (!tab) return [];
  const others = tabs.some((t, j) => j !== i && !t.pin), after = tabs.some((t, j) => j > i && !t.pin);
  return [
    { t: 'לשונית חדשה', ic: 'plus', key: keysHint('newtab'), run: () => openInNewTab({}) },
    { t: 'שכפול הלשונית', ic: 'copy', run: () => tabDouble(tab) },
    '-',
    tab.pin ? { t: 'ביטול ההצמדה', ic: 'unpin', run: () => tabPin(i, false) } : { t: 'הצמדת הלשונית', ic: 'pin', run: () => tabPin(i, true) },
    { sw: TAB_COLORS, t: 'צבע', cur: tabColorOf(tab)?.k || '', pick: k => tabPaint(i, k) },
    '-',
    ...splitRows(i),
    '-',
    { t: 'סגירת הלשונית', ic: 'close', key: i === S.tabIdx ? keysHint('closetab') : '', off: tabs.length < 2 && !Object.keys(tab.params || {}).length,
      run: () => tabClose(i) },
    { t: 'סגירת הלשוניות האחרות', ic: 'closeOthers', off: !others, run: () => tabsCloseWhere((t, j) => j !== i && !t.pin, i) },
    { t: 'סגירת הלשוניות שאחריה', ic: 'closeOthers', off: !after, run: () => tabsCloseWhere((t, j) => j > i && !t.pin, i) },
    { t: 'סגירת כל הלשוניות', ic: 'closeOthers', key: keysHint('closeall'), run: () => keysCloseAll() },
    ...(KEYS.closed.length ? ['-' as const, { t: 'פתיחה מחדש של הלשונית שנסגרה', ic: 'restore', key: keysHint('reopen'), run: () => keysReopen() }] : []),
  ];
}

/** A right click on a line of the book: the line is selected, and the menu of selected text opens for it. */
function cpLine(ev: MouseEvent): boolean {
  const t = ev.target instanceof Element ? ev.target : null;
  if (!t || !t.closest('#view') || t.closest('button, a, img, canvas, .noteic, #bar, #navrow')) return false;
  const line = t.closest('[data-i]') || t.closest('[data-k]');
  if (!line || !(line.textContent || '').trim()) return false;
  const sel = window.getSelection(); if (!sel) return false;
  const r = eshPgRange(t) || document.createRange(); if (r.collapsed) r.selectNodeContents(line);
  sel.removeAllRanges(); sel.addRange(r);
  const si = selInfo(); if (!si) return false;
  showCtx(ev.clientX, ev.clientY, si);
  return true;
}

/** The rows of a book or a folder in the library list (#tree): open it, in a new tab, favourites, its section. */
function cpTreeRows(row: HTMLElement): CtxRow[] {
  // (with book packs the user's own books are all in "ספרים שהוספתי", and are arranged in the Eshkol: 61-own-sections.js)
  const own = (path: string) => !mineTop() && !path.startsWith('cat:') && !path.startsWith('set:') && path !== PACKS.root && !path.startsWith(PACKS.root + '/');
  const dir = row.dataset['dir'];
  if (dir != null) return [
    { t: row.classList.contains('open') ? 'סגירת התיקייה' : 'פתיחת התיקייה', ic: 'folder', run: () => row.click() },
    ...(own(dir) ? ['-' as const, { t: 'שיוך למאגר…', ic: 'library', run: () => assignCategory(dir) }] : []),
  ];
  const f = LIB.files[Number(row.dataset['file'])];
  if (!f || !f.supported) return [];
  const fav = isFav(f);
  const filtered = !!(($('#libfilter') as HTMLInputElement | null)?.value || '').trim();
  return [
    ...(filtered ? [{ t: 'הצג ספר זה בעץ הספרים', ic: 'library', run: () => cpRevealInTree(f) }, '-' as const] : []),
    { t: 'פתיחה', ic: 'book', run: () => row.click() },
    { t: 'פתיחה בלשונית חדשה', ic: 'plus', run: () => openInNewTab({ p: f.path }) },
    ...(WIN.split ? [] : [{ t: 'פתיחה בתצוגה מפוצלת', ic: 'split', run: () => splitOpen({ p: f.path }) }]),
    '-',
    { t: fav ? 'הסרה מהמועדפים' : 'הוספה למועדפים', ic: 'star', run: () => favToggle(f) },
    ...(own(f.path) ? [{ t: 'שיוך למאגר…', ic: 'library', run: () => assignCategory(f.path) }] : []),
  ];
}

/** A book found by the library's filter shown in its place in the list (the owner's request, Dec 2026): the filter
    is cleared, the folders on its way are opened, and its row is brought to the middle and lit for a moment. */
function cpRevealInTree(f: Reader.Book): void {
  for (const s of libTrail(f)) openDirs.add(s.key);
  localStorage.setItem('ok-open', JSON.stringify([...openDirs]));
  const inp = $('#libfilter') as HTMLInputElement | null;
  if (inp) inp.value = '';
  drawTree();
  const row = document.querySelector<HTMLElement>(`#tree .tn[data-file="${f.id}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'center' });
  row.animate([{ background: 'var(--brandSoft)', boxShadow: 'inset -3px 0 0 var(--brand2)' }, { background: 'transparent' }], { duration: 1800, easing: 'ease-in' });
}

/** Copying text selected outside a book's text (a panel, a list, a dialog). */
function cpCopyRow(text: string): CtxRow {
  return { t: 'העתקה', ic: 'copy', key: 'Ctrl+C', run: () => clipWrite(text, 'הועתק') };
}

window.addEventListener('contextmenu', ev => {
  if (ev.defaultPrevented) return;
  ev.preventDefault();
  const x = ev.clientX, y = ev.clientY;
  const box = cpEditable(ev.target);
  if (box) { cpShow(x, y, cpEditRows(box)); return; }
  const t = ev.target instanceof Element ? ev.target : null;
  const sel = window.getSelection(), text = sel ? sel.toString().trim() : '';
  if (text) { cpShow(x, y, [cpCopyRow(text), '-', ...cpTabRows()]); return; }   // a book's selected text was the menu of 56-context.js
  if (S.ctxmenu !== false && cpLine(ev)) return;
  const sr = t && t.closest<HTMLElement>('#sResBox .sr');
  if (sr) { cpShow(x, y, srCtxRows(sr)); return; }   // a result of the search (93-search-results.ts)
  const tn = t && t.closest<HTMLElement>('#tree [data-dir], #tree [data-file]');
  if (tn) { cpShow(x, y, cpTreeRows(tn)); return; }
  const tab = t && t.closest<HTMLElement>('#tabs [data-t]');
  if (tab) { cpShow(x, y, cpTabMenu(Number(tab.dataset['t']))); return; }
  const rows = cpTabRows();
  if (ST.bookId != null && t && t.closest('#view, #navrow')) rows.push('-',
    { t: 'הוספת סימניה', ic: 'bookmark', key: keysHint('bookmark'), run: () => addBookmark() },
    { t: 'חיפוש בספר', ic: 'find', key: keysHint('find'), run: () => findOpen() });
  const pt = t && printTarget(t);   // what stands here can be printed (98-print-places.ts)
  if (pt) rows.push('-', { t: pt.name, ic: 'printer', key: printTarget(null)?.name === pt.name ? keysHint('print') : '', run: pt.run });
  cpShow(x, y, rows);
});

/* the pages shown inside the program (the files search, ירוץ קורא): no browser menu there either (its Back would
   move the frame's own page); a box one types in gets the boxes' menu, selected text copying it */
function cpFrame(d: Document): void {
  if (d.documentElement.dataset['okCtx']) return;
  d.documentElement.dataset['okCtx'] = '1';
  d.addEventListener('contextmenu', ev => {
    if (ev.defaultPrevented) return;
    ev.preventDefault();
    const win = d.defaultView, frame = win && win.frameElement;
    if (!frame) return;
    const at = frame.getBoundingClientRect(), x = at.left + ev.clientX, y = at.top + ev.clientY;
    const box = cpEditable(ev.target);
    if (box) { cpShow(x, y, cpEditRows(box)); return; }
    const text = win ? String(win.getSelection() || '').trim() : '';
    if (text) cpShow(x, y, [cpCopyRow(text)]);
  });
  d.addEventListener('mousedown', () => { const m = $('#ctx'); if (m) m.style.display = 'none'; });
}
document.addEventListener('load', ev => {
  const f = ev.target;
  if (!(f instanceof HTMLIFrameElement) || f.id === 'splitFrame') return;   // the split view's pane has its own (57-split-view.ts)
  try { if (f.contentDocument && f.contentWindow && f.contentWindow.location.origin === location.origin) cpFrame(f.contentDocument); }
  catch(e) { /* another origin: its own business */ }
}, true);
// Esc closes the menu, and only it: what it was opened over (a tool's sheet, the settings) stays
document.addEventListener('keydown', e => { const m = $('#ctx'); if (e.key === 'Escape' && m && getComputedStyle(m).display !== 'none') { m.style.display = 'none'; e.stopPropagation(); } }, true);
