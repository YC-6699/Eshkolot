// The caret in a book's text (the owner's request, Dec 23 2026, as in Bar-Ilan's program): a click paints no line
// and no passage — the caret stands where the click was, and the keyboard moves it as in Word: the arrows,
// Home and End, with Ctrl a word / the whole text, with Shift the text between is selected. Nothing can be typed:
// the text is the browser's own editable text with every change of it refused, so every rule of moving and
// selecting is the browser's own and Hebrew goes the right way. The other texts of the view follow the caret.

const CARET: { timer: number } = { timer: 0 };

/** Makes the texts shown take a caret: the text of the view of many texts, and a book shown alone. */
function caretHosts(): void {
  for (const el of Array.from(document.querySelectorAll('#baseText, #content > .plain'))) {
    if (!(el instanceof HTMLElement) || el.dataset.caret != null) continue;
    el.dataset.caret = '';
    el.contentEditable = 'true';
    el.spellcheck = false;
    el.setAttribute('inputmode', 'none');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('role', 'document');
  }
}

/** the text with a caret that holds this node */
function caretHostOf(n: EventTarget | Node | null): HTMLElement | null {
  const el = n instanceof Element ? n : n instanceof Node ? n.parentElement : null;
  const h = el ? el.closest('[data-caret]') : null;
  return h instanceof HTMLElement ? h : null;
}

/** A key that moves the caret, pressed while the caret is in a text: the shortcuts leave it to the text (80-shortcuts.js). */
function caretKey(e: KeyboardEvent): boolean {
  if (e.altKey || e.metaKey) return false;
  if (!/^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key)) return false;
  return !!caretHostOf(document.activeElement);
}

// nothing changes the text: typing, deleting, a paste, a drop, formatting keys
document.addEventListener('beforeinput', e => { if (caretHostOf(e.target)) e.preventDefault(); }, true);
for (const kind of ['paste', 'drop', 'dragstart']) {
  document.addEventListener(kind, e => { if (caretHostOf(e.target)) e.preventDefault(); }, true);
}
// a cut is a copy
document.addEventListener('cut', e => { if (caretHostOf(e.target)) { e.preventDefault(); document.execCommand('copy'); } }, true);

/** The other texts follow the caret: the passage it stands in is the place at hand. */
function caretFollow(): void {
  const sel = window.getSelection();
  if (!sel || !sel.focusNode) return;
  const n = sel.focusNode;
  const el = n instanceof Element ? n : n.parentElement;
  const p = el ? el.closest('#content > .plain > p[data-i]') : null;
  if (p instanceof HTMLElement && ST.mode === 'plain') { plainAt(Number(p.dataset.i)); return; }
  const v = el ? el.closest('#baseText .v[data-i]') : null;
  if (!el || !(v instanceof HTMLElement) || !document.getElementById('mg2')) return;
  const i = Number(v.dataset.i), pg = eshPgAt(el);
  if (i === MG.cur && (pg < 0 || pg === ESH_PG.cur)) return;
  mgSelect(i, { follow: true, pg });
}
document.addEventListener('selectionchange', () => {
  clearTimeout(CARET.timer);
  CARET.timer = window.setTimeout(caretFollow, 90);
});
