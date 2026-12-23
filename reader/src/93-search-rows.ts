/* =====================================================================
   התוצאות שהאינדקס עונה בעצמו (corpus_hits / corpus_rows, המנוע:
   ixfind.rs): חיפוש של מילים מקבל מיד את כל הספרים שנמצאו בהם שורות
   ואת המניין בכל ספר, ורק השורות שמוצגות מובאות מהמנוע, ספר ספר, כשהן
   מתקרבות למסך. כך אלפי תוצאות מוצגות כהרף עין, ושום דבר שכבר על המסך
   אינו זז כשהשאר מגיע.
   ===================================================================== */
const LIVE: { io: IntersectionObserver | null; wait: Set<HTMLElement>; t: number } = { io: null, wait: new Set(), t: 0 };
/** the results another click on "עוד" brings */
const LIVE_MORE = 50;

/** how many results of a book are shown at first (the setting; a few results in all are all shown) */
function livePer(): number {
  const L = SRCH.live; const only = SRCH.only;
  if (only && only.book != null) return LIVE_MORE;
  if (L && L.total <= 60) return LIVE_MORE;
  const n = S.srchPer == null ? 3 : S.srchPer;
  return n > 0 ? Math.min(n, LIVE_MORE) : LIVE_MORE;
}
/** the order the lines of a book are asked in */
function liveBy(): string { return (S.srchSort || 'rel') === 'rel' ? 'rel' : ''; }

/** The index's answer to a search of words: every line found, by book. null = the engine could not be asked.
    (fastSearch, 40-fast-search.js) */
async function liveFind(q: Engine.SearchQuery, skip: string[], only: string[] | null): Promise<Reader.SearchLive | { error: string } | null> {
  const args: Engine.CorpusHitsArgs = Object.assign({ q, skip }, only ? { only } : {});
  let h: Engine.CorpusHits;
  try { h = await DESK.call('corpus_hits', args); } catch(e) { console.warn('corpus_hits', e); return null; }
  if (h.error) return { error: h.error };
  const books = new Map<string, Reader.SearchLiveBook>();
  for (const b of h.books) books.set(b.k, { n: b.n, best: b.best, rows: [] });
  // (the smart search took only whole lines, as plenty were found: the books read line by line are read so too)
  if (h.whole) q.whole = true;
  return { id: h.id, total: h.total, books, forms: h.forms, abbr: h.abbr, by: liveBy(), legacy: h.legacy, args, ms: h.ms };
}

/** The lines `from`… of some books come from the engine into the answer (those that are not there yet).
    false = the answer is no longer the search's (another search began). */
async function liveRows(L: Reader.SearchLive, want: { k: string; from: number; n: number }[]): Promise<boolean> {
  const ask: Engine.CorpusRowsWant[] = [];
  for (const w of want) {
    const b = L.books.get(w.k); if (!b) continue;
    const to = Math.min(b.n, w.from + w.n);
    let a = w.from; while (a < to && b.rows[a]) a++;
    if (a < to) ask.push({ k: w.k, from: a, n: to - a, by: L.by });
  }
  if (!ask.length) return SRCH.live === L;
  for (let turn = 0; turn < 2; turn++) {
    let r: Engine.CorpusRows;
    try { r = await DESK.call('corpus_rows', { id: L.id, want: ask }); } catch(e) { console.warn('corpus_rows', e); return false; }
    if (SRCH.live !== L) return false;
    if (r.gone) {
      // the engine keeps the last answers only: the search is asked again, and its lines of it
      let h: Engine.CorpusHits;
      try { h = await DESK.call('corpus_hits', L.args); } catch(e) { return false; }
      if (SRCH.live !== L || h.error) return false;
      L.id = h.id;
      continue;
    }
    for (const x of r.rows) {
      const b = L.books.get(x.k); if (!b) continue;
      b.rows[x.i] = { i: x.l, ref: x.r, snip: x.snip, score: 0, words: x.words, rel: x.rel };
    }
    if (r.stale.length) setTimeout(fastSync, 500);   // books that changed since they were indexed: indexed again
    return true;
  }
  return false;
}
/** the order of the lines changed (by relevance, or as they stand in the book): they are asked for anew */
function liveResort(): void {
  const L = SRCH.live; if (!L || L.by === liveBy()) return;
  L.by = liveBy();
  for (const b of L.books.values()) b.rows = [];
}

/** the parts of the results that are only their height yet (`srGroupHtml`): each is drawn, and its books' lines
    asked for, when it comes near the part of the results on the screen (srDraw calls this for what it drew) */
function liveWatch(root: HTMLElement): void {
  if (LIVE.io) LIVE.io.disconnect();
  LIVE.wait.clear();
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting && e.target instanceof HTMLElement) { LIVE.wait.add(e.target); io.unobserve(e.target); }
    if (LIVE.wait.size && !LIVE.t) LIVE.t = window.setTimeout(liveFill, 0);
  }, { root, rootMargin: '1500px 0px' });
  LIVE.io = io;
  $$<HTMLElement>('.srpart:not([data-on])', root).forEach(el => io.observe(el));
}
/** the parts that came near the screen: their books are drawn at once, and their lines come in one request */
async function liveFill(): Promise<void> {
  LIVE.t = 0;
  const els = [...LIVE.wait].filter(el => el.isConnected); LIVE.wait.clear();
  if (!els.length) return;
  const keys: string[] = [];
  for (const el of els) keys.push(...srPartShow(el));
  const L = SRCH.live; if (!L || !keys.length) return;
  const per = livePer();
  const ok = await liveRows(L, keys.map(k => ({ k, from: 0, n: per })));
  if (!ok) return;
  for (const el of els) if (el.isConnected) $$<HTMLElement>('.sbook.wait', el).forEach(srBookFill);
}

/** Every result, for what needs them all (the export, the lines view): the index's by book in the order shown, up
    to `max` lines, then the ones that were read line by line. */
async function srAllHits(max: number): Promise<{ f: Reader.Book; cat: string; hits: Reader.SearchHit[] }[]> {
  const out: { f: Reader.Book; cat: string; hits: Reader.SearchHit[] }[] = [];
  const L = SRCH.live;
  let left = max;
  const books = srGroups().flatMap(g => g.books.map(b => ({ b, cat: g.cat })));
  if (L) {
    const live = books.filter(x => x.b.live);
    for (let at = 0; at < live.length && left > 0;) {
      const part: typeof live = []; let n = 0;
      while (at < live.length && part.length < 60 && n < 3000 && n < left) { const x = live[at++]; if (!x) break; part.push(x); n += Math.min(x.b.n, 2000); }
      if (!(await liveRows(L, part.map(x => ({ k: x.b.f.path, from: 0, n: Math.min(x.b.n, 2000, left) }))))) break;
      for (const x of part) {
        const lb = L.books.get(x.b.f.path); if (!lb) continue;
        const hits: Reader.SearchHit[] = []; for (const r of lb.rows) { if (r && hits.length < left) hits.push(r); }
        left -= hits.length;
        if (hits.length) out.push({ f: x.b.f, cat: x.cat, hits });
      }
    }
  }
  for (const x of books) if (!x.b.live && left > 0) { const hits = x.b.hits.slice(0, left); left -= hits.length; out.push({ f: x.b.f, cat: x.cat, hits }); }
  return out;
}
