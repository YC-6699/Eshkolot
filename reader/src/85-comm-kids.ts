/* The books that may stand beside a text as its commentaries, translations and editions (the owner's decision,
   Dec 29 2026): a PDF book is not one of them. Its text is what the OCR read of a scan, good for a search and never
   for reading beside the verse, and the book itself is its pages. So it is not offered in the list of commentaries,
   not counted, not part of "ברירת המחדל" or of all, and a choice kept from before that names one skips it. The
   library's own marking is not touched: the book is still listed under the text it is on, opens from the library,
   the search and every link, and its button still leads to that text.
   And a book that is locked (85-locks.ts) has no words to show. */

/** May this book be shown beside another text? @param k a book of the library */
function commOk(k: Reader.Book | undefined): k is Reader.Book { return !!k && k.ext !== 'pdf' && !lockOn(k); }

/** The commentaries, translations and editions of a book that may be shown beside it. */
function commKids(f: Reader.Book): Reader.Book[] {
  const kids: (Reader.Book | undefined)[] = childMetas(f);
  return kids.filter(commOk);
}
