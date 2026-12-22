/* =====================================================================
   חיפוש מהיר בספרייה (בתוכנה במחשב): המנוע (Rust) מחפש באינדקס שלו
   ובודק כל שורה בעצמו, ומחזיר תוצאות מוכנות. ספר שעוד לא נכנס לאינדקס
   (או שהשתנה מאז) המנוע קורא ובודק שורה שורה (corpus_scan).
   ===================================================================== */
const FAST = { sent: new Set(), skip: new Set(), st: null, timer: 0, gen: 0 };
/** the books the engine indexes: every book on the disk (Word, PDF and the rest are converted by the engine), and the books of packs and of an Otzaria database */
function fastBooks(){
  const out = [];
  for (const f of LIB.files) {
    if (!f.supported) continue;
    if (f.pack) { out.push({ k: f.path, pack: f.pack.path, id: f.pack.id, h: f.pack.hash || null }); continue; }
    if (f.db) { if (f.dbPath && f.dbId != null) out.push({ k: f.path, db: f.dbPath, id: f.dbId, n: f.dbLines == null ? null : f.dbLines }); continue; }
    const p = deskPathOf(f); if (p) out.push({ k: f.path, p });
  }
  return out;
}
async function fastSync(){
  if (!LIB.files || !LIB.ready) return; // a list of books not read yet would drop every book from the index
  const books = fastBooks(); const gen = ++FAST.gen;
  // only the main window tells the engine the library's books; another window only asks how far the index is
  try { FAST.st = await DESK.call(isMainWin() ? 'corpus_sync' : 'corpus_status', isMainWin() ? { books } : {}); } catch(e) { console.warn('corpus_sync', e); return; }
  if (gen !== FAST.gen) return;
  FAST.sent = new Set(books.map(b => b.k)); FAST.skip = new Set(FAST.st.skip || []);
  fastPoll(gen);
}
function fastPoll(gen){
  clearTimeout(FAST.timer);
  if (!FAST.st || FAST.st.ready || !FAST.st.pending) return;
  FAST.timer = setTimeout(async () => {
    if (gen !== FAST.gen) return;
    try { FAST.st = await DESK.call('corpus_status', {}); FAST.skip = new Set(FAST.st.skip || []); } catch(e) { return; }
    fastPoll(gen);
  }, 3000);
}
/** a short line for the search page: how far the fast index is */
function fastNote(){
  const s = FAST.st; if (!s || !s.books) return '';
  return s.pending ? `האינדקס המהיר נבנה ברקע: ${s.ok.toLocaleString()} מתוך ${(s.books - s.skip.length).toLocaleString()} ספרים` : '';
}
/** The whole search runs in the engine (crates/okcore/src/rsearch.rs): it answers the matching lines with their
 *  snippets. Returns null when the engine cannot answer, else { total, rest }: `rest` = books nobody could read. */
// pick: the chosen books (a Set of paths), or null for the whole library
// keys: the words are being typed now — a search the index cannot answer by itself is left for Enter (`wait`)
async function fastSearch(q, list, pick, MAX, progress, fresh, mine, keys){
  const s = FAST.st; const useIndex = !!(s && s.ready && s.ok);
  const byPath = new Map(); for (const f of LIB.files) byPath.set(f.path, f);
  // a search in the syntax runs as the engine read it (q.eq, 95-search-adv.ts)
  const qq = q.eq ? Object.assign({}, q.eq, { notes: !!q.notes, heads: !!q.heads }) : { mode: q.mode, terms: (q.terms || []).map(t => ({ text: t.text, pre: !!t.pre, plene: !!t.plene, suf: !!t.suf })), not: q.not || '', dist: q.dist || 0, order: !!q.order, notes: !!q.notes, heads: !!q.heads, par: q.par || '' };
  const stale = new Set();
  let total = 0, read = 0, from = 0, last = performance.now(), begun = false;
  const begin = () => { if (!begun) { begun = true; fresh(); } };
  if (useIndex) {
    const { skip, only } = fastScope(pick);
    let old = qq.mode === 'par';
    if (!old) {
      // words: the index answers by itself — every book and its count at once, the lines as they are shown
      // (93-search-rows.ts). What was on the screen stays there until this answer is whole.
      const L = await liveFind(qq, skip, only);
      if (!L) return null;
      if (!mine()) return { total: 0, rest: [], gone: true };
      if ('error' in L) { begin(); if ($('#sStat')) srStatNote(L.error); return { total: 0, rest: [], error: L.error }; }
      // packs whose ready index is still of the format before are read line by line, tens of seconds on every core:
      // never for words still being typed. What is on the screen stays, and the search waits for Enter.
      if (keys && L.legacy) return { total: 0, rest: [], wait: true };
      for (const k of [...L.books.keys()]) { const f = byPath.get(k); if (!f || !f.supported) { L.total -= L.books.get(k).n; L.books.delete(k); } }
      begin();
      SRCH.live = L; total = L.total; old = L.legacy;
      await srPrefetch();
      if (!mine()) return { total: 0, rest: [], gone: true };
      progress(total);
    } else begin();
    // parallels, and the packs whose ready index is still of the format before: the engine's candidates, line by line
    if (old) for (;;) {
      let page;
      try { page = await DESK.call('corpus_find', Object.assign({ q: qq, from, limit: Math.min(2000, MAX - read), skip }, only ? { only } : {})); } catch(e) { console.warn('corpus_find', e); return null; }
      if (!mine()) return { total: 0, rest: [], gone: true };
      if (page.error) { srStatNote(page.error); return { total: 0, rest: [], error: page.error }; }
      for (const k of page.stale || []) stale.add(k);
      for (const r of page.results) {
        const f = byPath.get(r.k); if (!f || !f.supported) continue;
        fastAddHit(f, r); total++; read++;
        if (read >= MAX) break;
      }
      from = page.next;
      if (page.candidates) srProgress(Math.min(1, page.next / page.candidates));
      if (SRCH.stop || read >= MAX || page.done) break;
      if (performance.now() - last > 400) { last = performance.now(); progress(total); }
      await maybeYield();
    }
    if (stale.size) setTimeout(fastSync, 500); // changed books: index them again
  } else begin();
  const inIndex = f => useIndex && FAST.sent.has(f.path) && !FAST.skip.has(f.path) && !stale.has(f.path);
  let rest = list.filter(f => !inIndex(f));
  // the books the index does not hold (yet) are read by the engine too, line by line (corpus_scan)
  if (rest.length && read < MAX && !SRCH.stop) {
    const src = new Map(fastBooks().map(b => [b.k, b]));
    const books = rest.map(f => src.get(f.path)).filter(Boolean);
    const done = new Set();
    for (let at = 0; at < books.length && read < MAX && !SRCH.stop;) {
      const part = books.slice(at, at + 300); let i = 0;
      while (i < part.length && read < MAX && !SRCH.stop) {
        let page;
        try { page = await DESK.call('corpus_scan', { q: qq, books: part, from: i, limit: MAX - read }); } catch(e) { console.warn('corpus_scan', e); break; }
        if (!mine()) return { total: 0, rest: [], gone: true };
        if (page.error) { srStatNote(page.error); return { total: 0, rest: [], error: page.error }; }
        for (const r of page.results) { const f = byPath.get(r.k); if (!f || !f.supported) continue; fastAddHit(f, r); total++; read++; }
        for (let j = i; j < page.next; j++) done.add(part[j].k);
        if (page.next <= i) break;
        i = page.next;
        srProgress((at + i) / books.length);
        if (performance.now() - last > 400) { last = performance.now(); progress(total); }
        await maybeYield();
      }
      if (i < part.length) break;
      at += 300;
    }
    rest = rest.filter(f => !done.has(f.path));
  }
  return { total, rest, read };
}
/** the index is told which books to leave out, or which only to search: whichever list is shorter
    @param {Set<string> | null} pick
    @returns {{skip: string[], only: string[] | null}} */
function fastScope(pick){
  let skip = [], only = null;
  if (pick) { const inIx = LIB.files.filter(f => f.supported && FAST.sent.has(f.path)); const out = inIx.filter(f => !pick.has(f.path)); if (out.length * 2 > inIx.length) only = inIx.filter(f => pick.has(f.path)).map(f => f.path); else skip = out.map(f => f.path); }
  return { skip, only };
}
/** one result from the engine, into the page's groups (category → book → lines), as the page's own search adds them
    @param {Reader.Book} f */
function fastAddHit(f, r){
  f = LIB.byPath.get(f.path) || f; // (a search that runs across a scan holds the books of the list before)
  const cat = categoryOf(f);
  if (!SRCH.groups.has(cat)) SRCH.groups.set(cat, new Map());
  const g = SRCH.groups.get(cat); if (!g.has(f.id)) g.set(f.id, []);
  g.get(f.id).push({ i: r.l, ref: r.r, snip: r.snip, score: r.score, words: r.words, rel: r.rel || 0 });
  SRCH.gen = (SRCH.gen || 0) + 1;
}
