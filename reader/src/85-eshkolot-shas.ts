/* The Bavli of the library "אשכולות" (the owner's decisions, Dec 2026): Vilna's text (Wikisource) with niqqud,
   punctuation and paragraphs, its abbreviations written out and the words the censors changed given back, each
   kept beside it in the text's own markup (made for the pack, `eshkolot-library/fixes`, on Otzaria's lines,
   so every link stays):
   - `span.es-kt` a new paragraph inside a line, `span.es-kj` at a line's start: the line goes on with the
     paragraph before it. With `S.shasKt` (default on) the lines are drawn as those paragraphs; off, as
     Otzaria's lines.
   - `span.es-ab[data-o]` an abbreviation written out: Vilna's own letters with `S.shasAbOrig`.
   - `span.es-cz[data-c]` a word the censors changed (`data-c` = Vilna's, empty where they took it out): Vilna's
     with the switch "נוסח הצנזורה" (`S.censor`, `body.censor`), as every book's.
   - `span.es-q` / `span.es-d` the quote marks and the dashes, hidden with the punctuation (`S.punct`).
   - `span.es-vs[data-r]` a quoted verse: a click opens it (the engine resolves its place with the book's
     references, refs.rs, as "(משלי יג, יב)"); no mark in the text (the owner's wish).
   - `span.es-mg` מתניתין / גמרא, `span.es-ml` the Mishna's words a discussion opens with: each its colour.
   - `span.es-vd` / `span.es-va` Vilna's brackets ( ) [ ], shown as they are and marked (the owner's choice). */

/** Whether a book is the Bavli of the library "אשכולות". */
function eshShasBook(f: Reader.Book | undefined | null): boolean {
  return eshBook(f) && !!f && f.path.includes('תלמוד בבלי');
}

/** The body's classes of these settings and of the book shown; from `eshTanakhApply`. */
function eshShasApply(): void {
  const b = document.body.classList;
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  b.toggle('eshshas', eshShasBook(f));
  b.toggle('shaskt', S.shasKt !== false);
  b.toggle('esabo', S.shasAbOrig === true);
  b.toggle('nopunct', S.punct === false);
}

/** A click on a quoted verse opens it (with Ctrl, in a new tab); not while text is being chosen. */
function eshShasVerseClick(e: MouseEvent): void {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const q = t.closest('.es-vs');
  if (!(q instanceof HTMLElement) || t.closest('a,sup')) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const r: unknown = REFS.get('(' + (q.dataset.r || '') + ')');
  if (!Array.isArray(r)) return;
  const [path, u, v] = r;
  const f = typeof path === 'string' ? LIB.byPath.get(path) : undefined;
  if (!f) return;
  e.stopPropagation();
  void openRefAt(f.id, String(u), v ? String(v) : undefined, e.ctrlKey || e.metaKey);
}
document.addEventListener('click', eshShasVerseClick);

SET_MORE.push(secs => {
  const text = secs.find(s => s.id === 'text');
  if (!text || !Array.isArray(text.groups)) return;
  const at = text.groups.findIndex(g => g.name === 'נוסח');
  text.groups.splice(at < 0 ? text.groups.length : at + 1, 0, { name: 'הבבלי של אשכולות', rows: [
    Object.assign(sw('shasKt', 'חלוקה לפסקאות', 'כל שלב בדיון בפסקה משלו. כשכבוי, הטקסט מוצג בשורות של אוצריא'), { on: () => S.shasKt !== false, kw: 'קיטוע פסקאות גמרא בבלי' }),
    Object.assign(sw('shasAbOrig', 'ראשי תיבות כבמקור', 'כמו שכתוב בדפוס וילנא, במקום ראשי התיבות הפתוחים'), { on: () => S.shasAbOrig === true, kw: 'ראשי תיבות קיצורים גמרא בבלי' }),
  ] });
});
