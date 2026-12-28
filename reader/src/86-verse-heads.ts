// A heading that says only which verse comes, "פסוק א", is not shown as a row of its own: its number stands at the head
// of the verse's first paragraph, as a verse's number does in the books of the Bible (the owner's decision, Dec 28 2026,
// in every book: the translations and the commentaries alike). Only what is drawn changes: the heading stays a line of
// the book, so the lines' numbers, the links, the bookmarks and the path's step of the verse are as they were.

/** what this part reads of a parsed book */
interface VerseHeadBook { E: { h?: unknown; html?: string; raw: number }[] }

const VERSE_HEAD = /^פסוק(?:ים)?\s+([א-ת][א-ת׳״'"]{0,5})(?:\s*[-–־]\s*([א-ת][א-ת׳״'"]{0,5}))?\s*[.:]?$/;

/** The letters of a heading that is only a verse's number ("פסוק א" → א, "פסוקים א-ג" → א-ג) and has the verse's text
    right after it; '' for any other line. */
function verseHeadNum(b: VerseHeadBook, i: number): string {
  const e = b.E[i], next = b.E[i + 1];
  if (!e || !e.h || !next || next.h || !e.html || !e.html.includes('פסוק')) return '';
  const m = VERSE_HEAD.exec(stripAllMarks(stripTags(e.html)).replace(/\s+/g, ' ').trim());
  if (!m || !m[1] || !(gem(m[1]) > 0) || (m[2] && !(gem(m[2]) > 0))) return '';
  return [m[1], m[2]].filter(Boolean).join('-').replace(/[׳״'"]/g, '');
}

/** The number to draw at the head of line `i`, when the line before it is such a heading; a line that begins with that
    number itself, "(א)", gets no second one. The number is drawn by the
    style (`data-n`), so it is no word of the line for a copy, the find bar and the marks. The mark keeps the heading's own place (`e<n>`), so what leads to it finds it. */
function verseHeadHtml(b: VerseHeadBook, i: number): string {
  const n = verseHeadNum(b, i - 1), head = b.E[i - 1], e = b.E[i];
  if (!n || !head || !e) return '';
  const hit = ST.line != null && head.raw === ST.line ? ' hit' : '';
  const own = stripTags(e.html || '').trim().replace(/[׳״'"]/g, '').startsWith(`(${n})`);
  return `<span class="vn vnh${hit}" id="e${i - 1}"${own ? '' : ` data-n="${esc(n)}"`} contenteditable="false"></span>`;
}
