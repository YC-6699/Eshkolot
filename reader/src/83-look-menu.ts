// The book's display button (the owner's request, Dec 23 2026): ONE small button of the row under the tabs that
// opens, when the mouse rests on it, a compact list of what is shown in the text — niqqud, cantillation,
// punctuation, the commentaries' marks, the notes — a switch each. It replaced the button "נקוד".
// The same settings are in the settings ← תצוגת הספרים; this is only a short way to them.

/** the marks that commentaries leave in a text, like (א) or [ב]: a number in letters between brackets */
const REFMARK_RE = /\s?[(\[{](?:[א-ט]|[י-צ][א-ט]?|ט[וז]|[ק-ת][י-צ]?[א-ט]?)[)\]}]/g;
const REFMARK_TPL = document.createElement('template');

/** the text as it is shown, without the commentaries' marks (never out of links, headings or notes, and never a verse's own number) */
function refMarksStrip(h: string): string {
  if (!/[(\[{]/.test(h)) return h;
  const T = REFMARK_TPL; T.innerHTML = h;
  const tw = document.createTreeWalker(T.content, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (tw.nextNode()) { const n = tw.currentNode; if (n instanceof Text) nodes.push(n); }
  for (const n of nodes) {
    const p = n.parentElement;
    if (p && p.closest('a,h1,h2,h3,h4,h5,h6,sup,.vn,.vnt,.mnote,.footnote')) continue;
    const v = n.data.replace(REFMARK_RE, '');
    if (v !== n.data) n.data = v;
  }
  return T.innerHTML;
}

type LookHave = { nik: boolean; tea: boolean; fn: boolean; shas: boolean };
const LOOK: { pop: HTMLElement | null; timer: number } = { pop: null, timer: 0 };

/** the rows of the list for the book shown: [key, name, on] */
function lookRows(have: LookHave): [string, string, boolean][] {
  const rows: [string, string, boolean][] = [];
  if (have.nik) rows.push(['nikud', 'ניקוד', !!S.nikud]);
  if (have.tea) rows.push(['teamim', 'טעמי המקרא', !!S.teamim]);
  rows.push(['punct', 'סימני פיסוק', S.punct !== false]);
  rows.push(['refMarks', 'ציוני המפרשים', S.refMarks !== false]);
  if (have.fn) rows.push(['fn', 'הפניות להערות', !S.fnHide]);
  // one block of text with no paragraphs: the Bavli of אשכולות by its own paragraphs, every other book by its lines
  rows.push(['run', 'טקסט רציף', have.shas ? S.shasKt === false : !!S.flow]);
  return rows;
}

function lookSet(k: string, on: boolean, have: LookHave): void {
  if (k === 'run') { if (have.shas) S.shasKt = !on; else S.flow = on; save(); applySettings(); rerender(); return; }
  if (k === 'fn') { S.fnHide = !on; save(); applySettings(); if (document.getElementById('mg2')) rerender(); return; }
  if (k === 'nikud') S.nikud = on;
  else if (k === 'teamim') S.teamim = on;
  else if (k === 'punct') S.punct = on;
  else if (k === 'refMarks') S.refMarks = on;
  save(); rerender();
}

function lookClose(): void {
  clearTimeout(LOOK.timer);
  if (LOOK.pop && LOOK.pop.isConnected) closePops();
  LOOK.pop = null;
}

function lookOpen(bt: HTMLElement, have: LookHave): void {
  clearTimeout(LOOK.timer);
  if (LOOK.pop && LOOK.pop.isConnected) return;
  const html = lookRows(have).map(([k, t, on]) =>
    `<label class="lkrow"><span>${esc(t)}</span><input type="checkbox" data-lk="${k}" ${on ? 'checked' : ''}><i class="lksw"></i></label>`).join('');
  const p = popAt(bt, `<div class="lklist">${html}</div>`, 'lookpop');
  LOOK.pop = p;
  p.querySelectorAll('input[data-lk]').forEach(c => {
    if (c instanceof HTMLInputElement) c.onchange = () => lookSet(c.dataset.lk || '', c.checked, have);
  });
  const leave = () => { clearTimeout(LOOK.timer); LOOK.timer = window.setTimeout(lookClose, 320); };
  p.onmouseenter = () => clearTimeout(LOOK.timer);
  p.onmouseleave = leave;
  bt.onmouseleave = leave;
}

/** the button itself, put in place of the three old buttons (or first among the book's tools) */
function lookButton(tools: HTMLElement, old: HTMLElement[], f: Reader.Book): void {
  const have: LookHave = { shas: eshShasBook(f), nik: old.some(x => x.id === 'bNik5'), tea: old.some(x => x.id === 'bTea5'), fn: old.some(x => x.id === 'bFn5') };
  const bt = document.createElement('button');
  bt.className = 'bt'; bt.id = 'bLook5'; bt.dataset.popkeep = '';
  bt.setAttribute('aria-label', 'תצוגת הטקסט');
  bt.innerHTML = ICON('look');
  const first = old[0];
  if (first) first.before(bt); else tools.prepend(bt);
  old.forEach(x => x.remove());
  bt.onmouseenter = () => { clearTimeout(LOOK.timer); LOOK.timer = window.setTimeout(() => lookOpen(bt, have), 120); };
  bt.onclick = e => { e.stopPropagation(); lookOpen(bt, have); };
}
