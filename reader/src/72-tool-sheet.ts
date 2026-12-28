// A tool's sheet (the owner's decision, Dec 24 2026: a tool like ניהול זמן עבודה or לוח שנה is not a tab — it
// comes down over the page as the settings do, and goes back up). ONE sheet for all such tools: `#toolSheet`, under
// the top row, sliding down (`body.tool-open`); the tool draws its whole page into the sheet's box.
//
//   toolSheetOpen(id, draw, leave?)  – the sheet comes down with that tool (the same tool again: it closes, so the
//                                      tool's row of the menu opens and closes it; another tool takes its place)
//   toolSheetClose()                 – it goes up; the tool's `leave` runs (its timers stop)
//   toolSheetOn(id?)                 – is it shown (with that tool)
//   toolSheetHost(id)                – the box the tool drew into, while it is the one shown
//
// Esc closes it — after a dialog, the central window and the settings, which come down over it —, and so does
// going to another place of the program (a click in it that opens a book). While it is shown the shortcuts of the
// page behind it do not run (`toolSheetKey`, asked by 80-shortcuts.js). Its look is at the end of frame.css.

const TSHEET: { id: string; leave: (() => void) | null } = { id: '', leave: null };

function toolSheetOn(id?: string): boolean {
  return document.body.classList.contains('tool-open') && (id == null || TSHEET.id === id);
}
function toolSheetHost(id: string): HTMLElement | null {
  return TSHEET.id === id ? $('#toolSheet .tshost') : null;
}
function toolSheetOpen(id: string, draw: (host: HTMLElement) => void, leave?: () => void): HTMLElement {
  let w = $('#toolSheet');
  if (!w) {
    w = document.createElement('div');
    w.id = 'toolSheet';
    w.innerHTML = `<button class="setx tsx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button><div class="tshost"></div>`;
    document.body.appendChild(w);
    need($('.tsx', w), 'the close button').onclick = toolSheetClose;
  }
  const host = need($('.tshost', w), 'the sheet');
  if (toolSheetOn(id)) { toolSheetClose(); return host; }
  if (TSHEET.leave) TSHEET.leave();
  TSHEET.id = id; TSHEET.leave = leave ?? null;
  w.dataset['tool'] = id;
  host.innerHTML = '';
  if (document.body.classList.contains('set-open')) setClose();
  document.body.classList.add('tool-open');
  toolsPinMark();
  draw(host);
  return host;
}
function toolSheetClose(): void {
  if (!document.body.classList.contains('tool-open')) return;
  document.body.classList.remove('tool-open');
  const leave = TSHEET.leave;
  TSHEET.id = ''; TSHEET.leave = null;
  toolsPinMark();
  if (leave) leave();
  // what it held is taken out once it is up, so nothing of it works behind the page
  window.setTimeout(() => { if (!document.body.classList.contains('tool-open')) { const h = $('#toolSheet .tshost'); if (h) h.innerHTML = ''; } }, 300);
}
/** May this shortcut run while the sheet is shown? The settings, a tool's own row, and the shown tool's actions
    (their ids begin with the tool's id); the page behind the sheet gets no key. */
function toolSheetKey(action: string): boolean {
  return !toolSheetOn() || action === 'settings' || action === 'print' || action.startsWith('tool:') || action.startsWith(TSHEET.id + '-');
}
// Esc, heard last (as the settings hear it): a dialog or a window above the sheet takes the key first. The
// settings come down OVER the sheet (a tool's "הגדרות הכלי") and hear the same key a moment before, on the same
// node: the key that closed them must not close the sheet under them too, so whether they were open is noted
// when the key begins its way down.
let tsheetSetWas = false;
window.addEventListener('keydown', e => { if (e.key === 'Escape') tsheetSetWas = document.body.classList.contains('set-open'); }, true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !toolSheetOn() || tsheetSetWas || document.body.classList.contains('set-open')) return;
  if ($('#panel')?.classList.contains('open') || $('.okdlg-bg')) return;
  e.stopPropagation();
  toolSheetClose();
});
// another place of the program was opened (from the sheet, or by a link): the sheet gives way to it
window.addEventListener('hashchange', () => { if (toolSheetOn()) toolSheetClose(); });
