/* =====================================================================
   The right click everywhere (the owner's request, Dec 2026: "two menus" — the program's own on selected
   text, and Windows' browser menu with Back, Refresh, Save as, Print, Inspect everywhere else). Now the
   browser's menu never shows, except in a box one types in (its own cut / copy / paste):
   - on a line of a book: the line is selected and the program's menu of selected text opens for it
     (copy, copy with the source, bookmark, personal note, notebook, highlight… — 56-context.js);
   - on a tab: a new tab, a copy of this tab, closing it, the tab closed last;
   - anywhere else: back and forward in the tab, a new tab, the tab closed last, and in a book its
     bookmark and search;
   - in the pages shown inside the program (the files search): copying what is selected, nothing else.
   Places with a menu of their own (the library list, the personal מאגרים) keep it: they cancel the
   event first, and this one only answers an event no one answered. S.ctxmenu === false (settings ←
   תפריט ההקשר) leaves the browser's menu, as before.
   ===================================================================== */
type CtxRow = { t: string; ic: string; key?: string; off?: boolean; run: () => void } | '-';

/** Is this an element one types in? There the browser's own menu (cut, copy, paste) stays. */
function cpEditable(t: EventTarget | null): boolean {
  const el = t && (t as Node).nodeType === 1 ? t as Element : t && (t as Node).parentElement;
  return !!(el && el.closest('input, textarea, select, [contenteditable=""], [contenteditable=true]'));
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
    : `<button data-cp="${n}"${r.off ? ' disabled' : ''}>${ICON(r.ic)}<span>${esc(r.t)}</span>${r.key ? `<kbd>${esc(r.key)}</kbd>` : ''}</button>`).join('');
  m.style.display = 'flex';
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
  m.style.top = Math.max(6, Math.min(y, innerHeight - h - 8)) + 'px';
  m.onclick = ev => {
    const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-cp]') : null; if (!b) return;
    const r = clean[Number(b.dataset['cp'])];
    m.style.display = 'none';
    if (r && r !== '-' && !r.off) r.run();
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

/** The rows of a tab in the tabs row. */
function cpTabMenu(i: number): CtxRow[] {
  const tabs = S.tabs || [], tab = tabs[i];
  if (!tab) return [];
  return [
    { t: 'לשונית חדשה', ic: 'plus', key: keysHint('newtab'), run: () => openInNewTab({}) },
    { t: 'שכפול הלשונית', ic: 'copy', run: () => openInNewTab(JSON.parse(JSON.stringify(tab.params || {}))) },
    '-',
    { t: 'סגירת הלשונית', ic: 'close', key: i === S.tabIdx ? keysHint('closetab') : '', off: tabs.length < 2,
      run: () => { const x = document.querySelector<HTMLElement>(`#tabs [data-close="${i}"]`); if (x) x.click(); } },
    ...(KEYS.closed.length ? [{ t: 'פתיחה מחדש של הלשונית שנסגרה', ic: 'restore', key: keysHint('reopen'), run: () => keysReopen() }] : []),
  ];
}

/** A right click on a line of the book: the line is selected, and the menu of selected text opens for it. */
function cpLine(ev: MouseEvent): boolean {
  const t = ev.target instanceof Element ? ev.target : null;
  if (!t || !t.closest('#view') || t.closest('button, a, img, canvas, .noteic, #bar, #navrow')) return false;
  const line = t.closest('[data-i]') || t.closest('[data-k]');
  if (!line || !(line.textContent || '').trim()) return false;
  const sel = window.getSelection(); if (!sel) return false;
  const r = document.createRange(); r.selectNodeContents(line);
  sel.removeAllRanges(); sel.addRange(r);
  const si = selInfo(); if (!si) return false;
  showCtx(ev.clientX, ev.clientY, si);
  return true;
}

window.addEventListener('contextmenu', ev => {
  if (ev.defaultPrevented || S.ctxmenu === false || cpEditable(ev.target)) return;
  ev.preventDefault();
  const sel = window.getSelection();
  if (sel && sel.toString().trim()) return;   // selected text outside a book (a panel, a list): no menu of its own
  if (cpLine(ev)) return;
  const t = ev.target instanceof Element ? ev.target : null;
  const tab = t && t.closest<HTMLElement>('#tabs [data-t]');
  if (tab) { cpShow(ev.clientX, ev.clientY, cpTabMenu(Number(tab.dataset['t']))); return; }
  const rows = cpTabRows();
  if (ST.bookId != null && t && t.closest('#view, #navrow')) rows.push('-',
    { t: 'הוספת סימניה', ic: 'bookmark', key: keysHint('bookmark'), run: () => addBookmark() },
    { t: 'חיפוש בספר', ic: 'find', key: keysHint('find'), run: () => { if (!(ST.mode === 'pdf' && pdfFindFocus())) openSearch('book'); } });
  cpShow(ev.clientX, ev.clientY, rows);
});

/* the pages shown inside the program (the files search): no browser menu there either (its Back would move
   the frame's own page); selected text gets the one thing that helps there, copying it */
function cpFrame(d: Document): void {
  if (d.documentElement.dataset['okCtx']) return;
  d.documentElement.dataset['okCtx'] = '1';
  d.addEventListener('contextmenu', ev => {
    if (ev.defaultPrevented || S.ctxmenu === false || cpEditable(ev.target)) return;
    ev.preventDefault();
    const win = d.defaultView, frame = win && win.frameElement;
    const text = win ? String(win.getSelection() || '').trim() : '';
    if (!text || !frame) return;
    const at = frame.getBoundingClientRect();
    cpShow(at.left + ev.clientX, at.top + ev.clientY, [{ t: 'העתקה', ic: 'copy', key: 'Ctrl+C', run: () => clipWrite(text, 'הועתק') }]);
  });
  d.addEventListener('mousedown', () => { const m = $('#ctx'); if (m) m.style.display = 'none'; });
}
document.addEventListener('load', ev => {
  const f = ev.target;
  if (!(f instanceof HTMLIFrameElement)) return;
  try { if (f.contentDocument && f.contentWindow && f.contentWindow.location.origin === location.origin) cpFrame(f.contentDocument); }
  catch(e) { /* another origin: its own business */ }
}, true);
document.addEventListener('keydown', e => { const m = $('#ctx'); if (e.key === 'Escape' && m && m.style.display !== 'none') { m.style.display = 'none'; } }, true);
