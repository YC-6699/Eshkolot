/* =====================================================================
   מנוע חיפוש מתקדם – עם קידומות, מלא/חסר, סיומות,
   מרחק בין מילים, סדר, חלופות, מילים לשלילה, בחירת מאגרים
   ===================================================================== */
/* the search itself runs in the engine (rsearch.rs, corpus.rs; 40-fast-search.js): here only the form and the results */
const NORM_FINAL_RE = /[ךםןףץ]/g;
function normW(w){ return stripAllMarks(w).replace(/["'׳״`]/g, '').replace(NORM_FINAL_RE, c => FINAL[c]); }
/** @type {Reader.SearchRun} */
const SRCH = { running: false, stop: false, results: [], q: null };
function readSearchForm(){
  const q = SRCH.q || {}; const mode = q.mode || 'basic';
  if (mode === 'basic') sbReadBasic(q);   // the box, its tags and its switch (92-search-basic.ts)
  else if (mode === 'adv') advReadForm(q);   // the line in the syntax (95-search-adv.ts)
  else q.par = $('#sPar').value;
  if (mode === 'basic' && $('#sDist')) { q.dist = Math.max(0, +$('#sDist').value || 0); q.order = $('#sOrd').checked; }
  q.notes = $('#sNotes').checked; q.heads = !!($('#sHeads') && $('#sHeads').checked); q.mode = mode;
  SRCH.q = q; S.lastSearch = q; save();
  return q;
}
function readSearchFormSafe(){ try { readSearchForm(); } catch(e) { SRCH.q = SRCH.q || { mode: 'basic', terms: [], dist: 5 }; } }
// the library's real sections, in the library's own order: the book packs' top categories first (as the
// packs order them), then the sections of the user's own folders; only sections that hold books
function searchCats(){
  const counts = {}; for (const f of LIB.files) if (f.supported) { const c = categoryOf(f); counts[c] = (counts[c] || 0) + 1; }
  const out = [];
  if (PACKS.dirOrd) {
    const top = [...PACKS.dirOrd].filter(([k]) => k.split('/').length === 2).sort((a, b) => a[1] - b[1]).map(([k]) => k.split('/')[1]);
    for (const c of top) if (counts[c] && !out.includes(c)) out.push(c);
  }
  for (const c of catOrder()) if (!c.hidden && counts[c.name] && !out.includes(c.name)) out.push(c.name);
  for (const c of Object.keys(counts)) if (!out.includes(c)) out.push(c);
  return { cats: out, counts };
}
/** said over the results while typing does not search: a pack's ready index is still of the format before */
const SRCH_WAIT = 'Enter לחיפוש · האינדקס עוד לא עודכן';
/** the line of the results on the screen, kept while a search that took their search's place waits for its answer */
let SRCH_SHOWN = '';
/** The search of what the form says now. `how.typing`: the words are still being typed — nothing is asked of the
    user, the words are not made into others, and the search is not put in the history. `how.keys`: it was a key
    in the box that began it (not a click on the form): a search the index cannot answer at once waits for Enter.
    @param {{typing?: boolean, keys?: boolean}} [how] */
async function runCorpusSearch(how){
  const typing = !!(how && how.typing);
  if (!typing) sbTypedStop();
  const q = SRCH.q; if (!q) { srchGoIcon(); return; }   // (srchGoIcon, 57-search-pane.js: the run's button of the narrow form is an icon)
  // a search begun after this one takes its place: this one's answers are then dropped
  const run = (SRCH.run || 0) + 1; SRCH.run = run;
  const mine = () => SRCH.run === run;
  // the line of the results on the screen: a search that takes the place of one still waiting finds the line already
  // emptied by that one, and the results it stands for are still shown
  const was = SRCH.stat || (SRCH.live || (SRCH.results || []).length ? SRCH_SHOWN : '');
  SRCH_SHOWN = was;
  SRCH.stat = '';   // the last search's line is not this one's (a test waiting for the line waits for this search)
  // Hebrew typed with the English keyboard, a question written freely; the smart search while typing leaves out
  // the words that ask and join (92-search-basic.ts)
  if (!typing) await sbPrep(q); else await sbPrepTyping(q);
  if (!mine()) return;
  if (!(await advPrepare(q))) { if (mine()) { SRCH.running = false; srStat(); srchGoIcon(); } return; }   // a search in the syntax: the engine reads it (95-search-adv.ts)
  if (!mine()) return;
  const none = q.mode === 'par' ? ((q.par || '').split(/[^֐-׿a-zA-Z0-9"'׳״]+/).filter(Boolean).length < 4 ? 'יש להדביק לפחות 4 מילים' : '')
    : (q.terms || []).some(t => t.text.trim()) ? '' : 'לא הוקלדו מילים';
  if (none) { SRCH.running = false; srProgress(null); if (!typing) srStatNote(none); srchGoIcon(); return; }
  // the chosen books (67-search-pick.js; an older choice of sections, q.cats, is read as the books of those sections)
  const pick = searchPickSet(q);
  const list = LIB.files.filter(f => f.supported && (!pick || pick.has(f.path)));
  SRCH.running = true; SRCH.stop = false;
  setTimeout(() => { if (mine() && SRCH.running) srchGoIcon(); }, 300);   // (a search answered at once never shows the stop)
  if (!typing) sbHistAdd(q);
  srShow();   // the results' place: the side panel or their tab (93-search-results.ts)
  srProgress(0);
  // the results of the search before stay on the screen until this one's first results are whole: nothing blinks
  const fresh = () => { SRCH.results = []; SRCH.groups = new Map(); SRCH.live = null; SRCH.only = null; SRCH.total = 0; };
  const t0 = performance.now(); const MAX = 20000;
  // the engine searches its index, and reads by itself the books the index does not hold yet
  const fast = await fastSearch(q, list, pick, MAX, n => { SRCH.total = n; srStat(); drawSearchResults(true); }, fresh, mine, !!(how && how.keys));
  if (!mine() || (fast && fast.gone)) return;
  // (what is on the screen is still the search before, with its own line)
  if (fast && fast.wait) { SRCH.running = false; SRCH.stat = was; srProgress(null); srchGoIcon(); srStatNote(SRCH_WAIT); return; }
  SRCH.running = false; srProgress(null); srchGoIcon();
  if (fast && fast.error) return;
  // the engine could not answer (a fault of its own, told in the console): that is said, never "nothing found"
  if (!fast) { fresh(); drawSearchResults(); srStatNote('החיפוש נכשל. אפשר לנסות שוב'); return; }
  const total = fast.total;
  SRCH.total = total; SRCH.max = fast.read >= MAX;
  const missed = fast.rest.length;
  const groups = srGroups();
  const ms = performance.now() - t0;
  SRCH.stat = `${total.toLocaleString()}${SRCH.max ? '+' : ''} תוצאות ב־${groups.reduce((a, g) => a + g.books.length, 0).toLocaleString()} חיבורים ב־${groups.length} מאגרים · ${ms < 950 ? Math.max(1, Math.round(ms)) + ' אלפיות שנייה' : (ms / 1000).toFixed(1) + ' שנ\''}${fastNote() ? ' · ' + fastNote() : ''}${missed && !SRCH.stop && !SRCH.max ? ` · ${missed.toLocaleString()} ספרים לא נקראו` : ''}${SRCH.stop ? ' · נעצר' : ''}`;
  srStat();
  drawSearchResults();
  sbFoundLine();   // the forms the smart search found, in the form's line of forms
  if (!total && !SRCH.stop && !typing) { const sc = fastScope(pick); sbSuggest(q, sc.skip, sc.only); }
}
/** the results, drawn by 93-search-results.ts (the side panel or their tab) */
function drawSearchResults(partial){ srDraw(!!partial); }
/** the results are kept by the books' numbers: after a scan that gave the books other numbers they go with their books,
    and those of a book no longer in the library are left out (09-renumber.ts)
    @param {(id: number) => number | null} to */
function srchRenumber(to){
  for (const [c, g] of SRCH.groups || []) {
    const n = new Map(); for (const [id, arr] of g) { const j = to(id); if (j != null) n.set(j, arr); }
    if (n.size) SRCH.groups.set(c, n); else SRCH.groups.delete(c);
  }
}
/** and the results on the screen, which are drawn with the numbers in them, are drawn again */
function srchShowAgain(){ if ($('#sMain') && !SRCH.running && ((SRCH.groups && SRCH.groups.size) || SRCH.live)) void srRedraw(); }
/** the results as a file: all of them, up to 20,000 (the lines the index found come from the engine for it)
    @param {string} kind */
async function exportResults(kind){
  const plain = t => t.replace(/<\/?mark>/g, m => m === '<mark>' ? '«' : '»').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const MAX = 20000;
  const all = await srAllHits(MAX);
  // a limited book gives only so much a day (41-limits.ts)
  await limitLoad().catch(() => null);
  const gone = await limitList(all.map(x => x.f), out => all.filter(x => !out.has(x.f)).map(x => x.hits.map(r => plain(r.snip)).join('\n')).join('\n'));
  if (!gone) return;
  const rows = []; for (const x of all) if (!gone.has(x.f)) for (const r of x.hits) rows.push({ cat: x.cat, book: x.f.title, ref: r.ref, text: plain(r.snip) });
  const note = (SRCH.total || 0) > rows.length ? ` (בקובץ ${rows.length.toLocaleString()} הראשונות)` : '';
  if (kind === 'csv') { const csv = '\ufeff' + 'מאגר,ספר,מקום,טקסט\n' + rows.map(r => [r.cat, r.book, r.ref, r.text].map(x => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n'); downloadBlob(csv, 'תוצאות חיפוש.csv'); }
  else { const html = `<html><head><meta charset="utf-8"></head><body dir="rtl" style="font-family:David;font-size:13pt"><h2>תוצאות חיפוש</h2><p>${esc((SRCH.stat || '') + note)}</p>${rows.map(r => `<p><b>${esc(r.book)}</b> ${esc(r.ref)}<br>${esc(r.text)}</p>`).join('')}</body></html>`; downloadBlob(html, 'תוצאות חיפוש.doc'); }
}

