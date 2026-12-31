/* =====================================================================
   ספרים מוגבלים: ספרים שבעלי הזכויות התירו לקרוא בחופשיות, ולהעתיק ולהדפיס רק מעט מהם (החלטת ידידיה, 31.12.2026).
   כלל אחד לכולם: 5% ממילות הספר ביום בהעתקה, בייצוא, בציטוט ובקובץ PDF, ו־10% ביום בהדפסה על נייר.
   המניין כולו במנוע (crates/okcore/src/limits.rs). כאן נשאלת השאלה אחת בכל דרך שבה טקסט יוצא: limitTake.
   A new way for a book's words to leave the window asks it first, with the books that may be in the text.
   ===================================================================== */

/** the limited books of the library as it is now: their paths, and their books */
const LIMITS: { of: unknown; at: Promise<Reader.Book[]> | null; paths: Set<string> | null } = { of: null, at: null, paths: null };

/** The limited books of the library (asked of the engine once for a list of books). */
function limitLoad(): Promise<Reader.Book[]> {
  if (LIMITS.at && LIMITS.of === LIB.files) return LIMITS.at;
  const files = LIB.files;
  LIMITS.of = files; LIMITS.paths = null;
  const at = (async () => {
    const by = await DESK.call('limit_books', { packs: PACKS.list.map(h => h.path) });
    const sets = new Map(Object.entries(by).map(([p, ids]) => [p, new Set(ids)]));
    const books = files.filter(f => !!f.pack && !!sets.get(f.pack.path)?.has(Number(f.pack.id)));
    if (LIMITS.of === files) LIMITS.paths = new Set(books.map(f => f.path));
    return books;
  })();
  LIMITS.at = at;
  // a question that failed is asked again the next time
  at.catch(() => { if (LIMITS.at === at) LIMITS.at = null; });
  return at;
}
/** Is this book limited? Until the engine has told, every book of a pack may be. */
function limitOn(f: Reader.Book | null | undefined): boolean {
  if (!f || !f.pack) return false;
  if (LIMITS.of !== LIB.files || !LIMITS.paths) { void limitLoad().catch(() => undefined); return true; }
  return LIMITS.paths.has(f.path);
}

/** The words of what is drawn, as they are sent to be counted: a paragraph ends a word. */
function limitHtml(html: string): string {
  return html.replace(/<(\/?(?:p|div|h\d|li|t[dhr]|br|section|article|header|footer)\b)/gi, ' <$1').replace(/&nbsp;/g, ' ');
}

/** May this text go out? What it takes of the limited books among these is counted; when it is more than is left
    today the user is told, and nothing goes out. */
async function limitTake(books: (Reader.Book | null | undefined)[], text: string, how: 'copy' | 'print' = 'copy'): Promise<boolean> {
  const mine = books.filter((f): f is Reader.Book => limitOn(f));
  if (!mine.length || !text.trim()) return true;
  try {
    const r = await DESK.call('limit_take', { books: mine.flatMap(f => f.pack ? [{ pack: f.pack.path, id: Number(f.pack.id) }] : []), text, how });
    if (r.ok) return true;
    void okDialog({ msg: r.say, title: 'ספר מוגבל', ok: 'הבנתי', cancel: '' });
  } catch (e) { toast('לא ניתן היה לבדוק כמה מותר להעתיק מהספר: ' + (e instanceof Error ? e.message : String(e)), 5000); }
  return false;
}
/** `limitTake` for a list of many books (the search's results): when some of them have no more to give today, the rest may go
    out without them → the books left out, or null = nothing goes out. */
async function limitList(books: Reader.Book[], text: (without: Set<Reader.Book>) => string): Promise<Set<Reader.Book> | null> {
  const out = new Set<Reader.Book>();
  for (;;) {
    const mine = books.filter(f => limitOn(f) && !out.has(f));
    if (!mine.length) return out;
    const r = await DESK.call('limit_take', { books: mine.flatMap(f => f.pack ? [{ pack: f.pack.path, id: Number(f.pack.id) }] : []), text: text(out), how: 'copy' });
    if (r.ok) return out;
    if (!await okConfirm(r.say, { title: 'ספר מוגבל', ok: 'ייצוא בלי התוצאות מהם' })) return null;
    const over = new Set(r.over.map(o => o.title)), n = out.size;
    for (const f of mine) if (over.has(f.title)) out.add(f);
    if (out.size === n) return null;
  }
}
/** the limited books that a text names: a list, a conversation, an answer */
async function limitNamed(text: string): Promise<Reader.Book[]> {
  const all = await limitLoad().catch((): Reader.Book[] => []);
  return all.filter(f => !!f.title && text.includes(f.title));
}

/** The books whose words are chosen on the page. */
function limitSel(): Reader.Book[] {
  const s = window.getSelection();
  if (!s || !s.rangeCount || s.isCollapsed) return [];
  const r = s.getRangeAt(0), out = new Set<Reader.Book>();
  const add = (f: Reader.Book | undefined): void => { if (f) out.add(f); };
  const at = r.commonAncestorContainer, el = at instanceof Element ? at : at.parentElement;
  const root = el?.closest('[data-cid], [data-p], #baseText, .plain') ?? el;
  const each = (q: string, f: (e: HTMLElement) => void): void => {
    if (root instanceof HTMLElement && root.matches(q)) f(root);
    if (root) for (const e of $$<HTMLElement>(q, root)) if (r.intersectsNode(e)) f(e);
  };
  each('[data-cid]', e => add(LIB.files[Number(e.dataset['cid'])]));
  each('[data-p]', e => add(LIB.byPath.get(e.dataset['p'] ?? '')));
  if (ST.bookId != null && el && need(document.getElementById('view'), '#view').contains(el) && !el.closest('[data-cid]')) add(LIB.files[ST.bookId]);
  if (el?.closest('#cmpBody')) for (const f of CMPT.books) add(f);
  return [...out].filter(limitOn);
}
/** The books of the words chosen, when they are in no book's own place: those the words name. */
async function limitOfSel(text: string): Promise<Reader.Book[]> {
  const l = limitSel();
  return l.length ? l : limitNamed(text);
}

// Ctrl+C on words of a limited book: they are counted first, and put on the clipboard after
document.addEventListener('copy', ev => {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  const books = limitSel(), s = window.getSelection();
  if (!books.length || !s || !s.rangeCount) return;
  ev.preventDefault(); ev.stopImmediatePropagation();
  const text = s.toString(), box = document.createElement('div');
  box.appendChild(s.getRangeAt(0).cloneContents());
  const html = `<div dir="rtl">${box.innerHTML}</div>`;
  void limitTake(books, limitHtml(html)).then(async ok => {
    if (!ok) return;
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]); }
    catch { toast('ההעתקה לא הצליחה'); }
  });
}, true);
// words of such a book are not dragged into another program
document.addEventListener('dragstart', ev => {
  if (!(ev.target instanceof HTMLElement && ev.target.draggable) && limitSel().length) ev.preventDefault();
}, true);

const limitNum = (n: number): string => n.toLocaleString('en-US');
/** What the window אודות הספר says of a limited book: the rule, and what is left today; '' = it is not limited. */
async function limitAbout(f: Reader.Book): Promise<string> {
  if (!f.pack) return '';
  const s = await DESK.call('limit_state', { pack: f.pack.path, id: Number(f.pack.id) });
  if (!s) return '';
  // (a book that waits for Otzaria's library has no words to count yet)
  const n = (x: number): string => lockOn(f) ? '' : ` (${limitNum(x)} מילים)`;
  return `ספר זה מוצג ברשות בעלי הזכויות. הקריאה, החיפוש והכתיבה עליו חופשיים. אפשר להעתיק ולייצא ממנו עד 5% ביום${n(s.copy)}, ולהדפיס על נייר עד 10% ביום${n(s.print)}.`
    + (lockOn(f) ? '' : `<br><span class="bkam">נשארו היום: ${limitNum(s.copy_left)} מילים להעתקה, ${limitNum(s.print_left)} להדפסה.</span>`);
}
/** the text of some pages of a PDF book, as the engine reads it (a heading for every page) */
async function limitPdfText(books: (Reader.Book | undefined)[], list: number[]): Promise<string> {
  const f = books.find(x => limitOn(x));
  if (!f) return '';
  const pages = String(await getBookText(f)).split(/^(?=<h2)/m).filter(p => p.startsWith('<h2'));
  return list.map(n => pages[n - 1] ?? '').join('\n');
}
