/* =====================================================================
   המקור עצמו ראשון בתוצאות (בקשת המשתמש, 30.12.2026): החיפוש "מה רבו מעשיך" מביא קודם את הפסוק
   בתהילים, ואחריו את מי שמביא אותו. לפי רלוונטיות ספר היסוד קודם לספרים שעליו, וגם המדור שיש בו
   המקור עצמו קודם; "סדר הספרייה" הוא הסדר של עץ הספרייה ממש (ולא של שמות הקבצים); ולפי סדר הדורות
   התנ"ך קודם לכול (chronoKey, 18-authors-dates.js).  הסדר עצמו נעשה ב־srGroups (93-search-results.ts).
   ===================================================================== */

/** what is worked out once for a list of the library's books */
const SRCF: { of: Reader.Book[] | null; base: Set<number>; rankKey: string; rank: Map<number, number>; said: Map<string, boolean> } =
  { of: null, base: new Set(), rankKey: '', rank: new Map(), said: new Map() };
function srcFresh(): void {
  if (SRCF.of === LIB.files) return;
  SRCF.of = LIB.files; SRCF.base = new Set(bfBaseIds().keys()); SRCF.rankKey = ''; SRCF.said.clear();
}
/** the books that are a source themselves: the base texts of ספרי יסוד (53-base-books.js), in every copy */
function srBase(): Set<number> { srcFresh(); return SRCF.base; }
/** Is a base text's answer as good as the best there is — its words as they were typed and near one another? Then the
    source itself comes first. One that has them only apart, by another form or without one of them, takes its place by its
    relevance as every book does (`Placer::rel_of`, rsearch.rs: up to 22, the smart search up to 195). */
function srSourceGood(best: number, top: number): boolean { return best * 3 >= top * 2; }

/** Each book's place in the library as the user sees it: the tree walked from its top, folders and books in the one order
    the packs give them (and the user's own), for "סדר הספרייה". A book the tree does not list by itself (another edition,
    a pool switched off) stands with the last book of its folder. */
function libRank(): Map<number, number> {
  srcFresh(); pickFresh();
  const key = `${PICK.v}|${JSON.stringify(S.topSec || null)}`;
  if (SRCF.rankKey === key) return SRCF.rank;
  const rank = new Map<number, number>(), last = new Map<string, number>();
  const seen = new Set<string>();
  const book = (f: Reader.Book) => {
    if (f.id == null || rank.has(f.id)) return;
    const n = rank.size; rank.set(f.id, n); last.set((f.dirs || []).join('/'), n);
  };
  const walk = (step: string): void => {
    if (seen.has(step)) return;
    seen.add(step);
    const k = pickKids(step); let i = 0;
    for (const d of k.dirs) {
      const at = ordOf(PACKS.dirOrd, d.key);
      for (let f = k.files[i]; f && (f.ord ?? Infinity) < at; f = k.files[++i]) book(f);
      walk(d.key);
    }
    for (let f = k.files[i]; f; f = k.files[++i]) book(f);
  };
  walk('');
  const listed = rank.size;
  for (const f of LIB.files) {
    if (f.id == null || rank.has(f.id)) continue;
    const at = last.get((f.dirs || []).join('/'));
    rank.set(f.id, at != null ? at + 0.5 : listed);
  }
  SRCF.rankKey = key; SRCF.rank = rank;
  return rank;
}

/** Do the words stand, all of them, side by side and as they are typed, in a source itself ("מה רבו מעשיך")? Then none of
    them is a word that only asks, and the search leaves none out (`sbPrep`, 92-search-basic.ts). */
async function srIsQuote(words: string[]): Promise<boolean> {
  const text = words.join(' ');
  srcFresh();
  const known = SRCF.said.get(text); if (known != null) return known;
  const only: string[] = [];
  for (const id of srBase()) { const f = LIB.files[id]; if (f) only.push(f.path); }
  if (!only.length || words.length < 2) return false;
  const q: Engine.SearchQuery = { mode: 'basic', terms: words.map(w => ({ text: w })), dist: 1, order: true };
  let h: Engine.CorpusHits;
  try { h = await DESK.call('corpus_hits', { q, only }); } catch(e) { return false; }
  // (22: every word as typed, side by side and in this order)
  const yes = !h.error && h.books.some(b => b.best >= 22);
  if (!h.legacy) { if (SRCF.said.size > 300) SRCF.said.clear(); SRCF.said.set(text, yes); }
  return yes;
}
