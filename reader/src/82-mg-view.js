/* =====================================================================
   תצוגת טקסטים מרובים: הספר, ומסביב לו (לצדו ומתחתיו) מה שנכתב על המקום שבו הקורא עומד –
   המפרשים שנבחרו, וההערות של הספר עצמו. כמו מקראות גדולות, בלי תיבות ובלי כפתורים:
   - S.mgPos: מסביב לטקסט (ברירת המחדל: לצדו לכל הגובה ומתחתיו), רק מתחת, או רק לצדו; הקווים בין
     החלקים נגררים (S.mgSplit גובה הטקסט, S.mgSideW רוחבו). כל מפרש: אוטומטי / לצד / מתחת (S.mgWhere).
   - "המקום הנוכחי" הוא הפסוק / הקטע שנלחץ, וכשגוללים את הספר – הקטע שבראש המסך (S.sync).
   - החלון הראשי (#mg2) אחד: חלון הטקסט, וכל מפרש וכל תרגום בחלונית משלו, בלי מסגרת סביב החלוניות.
     לכל חלונית מינימום שורות (S.mgMinLines); כשהחלוניות רבות, החלון הראשי נגלל וחלון הטקסט נשאר
     במקומו (mgColH). תרגומים (S.mgTr): לצד הטקסט כברירת מחדל, ונגררים לכל מקום ככל חלונית; תרגום עם
     מקור – המקור מוצג או מוסתר בכפתור שבחלונית (S.mgSrc).
   - המפרשים: מה שכל מפרש כתב על המקום הזה בלבד, כל מפרש שלם בטור הפנוי ביותר (S.mgcols בכל חלק),
     והערות המפרש עצמו מתחתיו. ההערות של הספר: הסימן בטקסט, וההערה עצמה כאן.
   - שני כפתורים: טקסט (plain), מפרשים (mg). כשנבחר מפרש אחד בלבד (או שלספר יש רק הערות), שלושה
     סמלים קטנים ליד כפתור הבחירה (S.oneHow): בין הפסוקים (בפנים: ST.mode one), בצד או למטה (dbl).
     צד החלוניות – בהגדרות: S.mgSideAt left|right, S.mgLowAt below|above. "רק זה" ברשימה משאיר מפרש
     אחד, ו"חזרה לבחירה שלי" מחזיר את הבחירה שקדמה לו (S.mgBack[corpus]).
   - בחירת המפרשים: כפתור אחד – רשימה לפי תקופות, עם חיפוש, וליד כל מפרש כמה פעמים הוא מפרש
     את הפרק (מקישורי השורות, בלי לפתוח את הספרים). גם ספרים שקישורי השורות קושרים לספר הזה,
     אף שבספרייה הם במקום אחר (תרגום ותפסיר רס״ג על כל התורה).
   ===================================================================== */
Object.assign(ICONS, {
  open: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  vText: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8.5 7.5h7M8.5 11h7M8.5 14.5h7"/>',
  vMg: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M6 7h12M6 10h12"/><path d="M3 13.5h18"/><path d="M12 13.5V21"/>',
  vDbl: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M12 3v18"/><path d="M14.5 7.5h4M14.5 11h4M5.5 7.5h4M5.5 11h4"/>',
  vLow: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M3 12h18"/><path d="M6.5 7.5h11M6.5 16h11"/>',
  vOne: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 7h8"/><path d="M9.5 10.5h5M9.5 13h5" opacity=".6"/><path d="M8 16.5h8"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9s1.2-6.4 3.8-9z"/>',
  move: '<path d="M12 3v18M3 12h18"/><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
});
if (S.mgSplit == null) S.mgSplit = 44;

const MG = { f: null, b: null, u: null, kids: [], maps: new Map(), cur: -1, token: 0, follow: true, oneT: 0, onePop: null };
const MG_ERAS = ['נוסחים', 'תרגומים', 'ראשונים', 'אחרונים', 'מחברי זמננו'];
function mgEra(k){ if (k.role === 'version') return 'נוסחים'; if (k.role === 'trans' || k.group === 'תרגומים') return 'תרגומים'; return MG_ERAS.includes(k.group) ? k.group : 'עוד'; }

/* the book's own notes: <sup class="footnote-marker">א</sup><i class="footnote">…</i> */
function bookHasNotes(b){
  if (!b) return false;
  if (b.hasFn == null) { b.hasFn = false; for (const e of b.E) if (!e.h && e.html && e.html.includes('class="footnote"')) { b.hasFn = true; break; } }
  return b.hasFn;
}
function notesOf(html){
  const out = []; const re = /<sup class="footnote-marker">([\s\S]*?)<\/sup>\s*<i class="footnote">([\s\S]*?)<\/i>/g; let m;
  while ((m = re.exec(html || ''))) out.push({ mk: stripTags(m[1]).trim(), html: m[2] });
  return out;
}

/* ---------- which texts: the book's commentaries, and the books its line links tie to this book ---------- */
const mgLab = k => k.label || k.title;
// a column's short name: "תרגום תורה (אונקלוס)" → אונקלוס
const mgShort = k => { const m = /\(([^()]{2,})\)\s*$/.exec(mgLab(k)); return m ? m[1] : mgLab(k); };
// books that the line links join to this book's lines as commentaries or translations, though the library puts them elsewhere
// (one book on the whole Torah: תרגום ותפסיר רס״ג)
/** @param {Reader.Book} f */
function mgLinked(f, b){
  if (!b) return [];
  const key = b.otzLines && b.otzLines.key;
  if (b.mgLinked && b.mgLinked.key === key) return b.mgLinked.list;
  const have = new Set(childMetas(f).map(k => k.id)); have.add(f.id);
  const names = new Set(childMetas(f).map(k => norm(mgLab(k))));
  const out = new Map();
  for (const e of b.E) { if (e.h) continue; for (const x of otzLinksFor(f, b, e)) if ((x.type === 'commentary' || x.type === 'targum') && !have.has(x.id) && !out.has(x.id)) { const k = LIB.files[x.id]; if (k && !names.has(norm(mgLab(k)))) { names.add(norm(mgLab(k))); out.set(x.id, k); } } }
  const list = [...out.values()];
  if (key) b.mgLinked = { key, list };
  return list;
}
/** @param {Reader.Book} f */
function mgAll(f, b){ return commList(f).concat(mgLinked(f, b)); }
/** @param {Reader.Book} f */
function mgOne(f, b){
  // the one commentary is the only one chosen (the owner's design, Dec 23 2026: no view of its own)
  const sel = mgSelKids(f, b);
  return sel.length === 1 ? sel[0] : null;
}
/** @param {Reader.Book} f */
function mgSelKids(f, b){
  const out = selectedKids(f).slice();
  const want = new Set(S.sel[corpusOf(f)] || []);
  for (const k of mgLinked(f, b)) if (want.has(norm(mgLab(k)))) out.push(k);
  if (S.sortChrono !== false) out.sort((a, c) => chronoKey(a) - chronoKey(c));
  return out;
}
// a translation stands beside the text, verse against verse (S.mgTr); the commentaries go around it
const mgIsTr = k => mgEra(k) === 'תרגומים';
// (until Dec 23 2026 a translation stood in a column of the text, verse against verse; now it is a window as every
// text is, beside the text by default — `mgWhereOf` — so nothing is drawn in columns)
const mgTrSide = () => false;

/* ---------- a source and its translation ---------- */
// one book holding both: each passage a line of the source and a line "תרגום:" (תרגום ותפסיר רס״ג)
const MG_TR_RE = /^\s*(?:<[^>]+>\s*)?<small>\s*תרגום[^<]{0,12}<\/small>\s*/;
function mgBiling(c){
  if (!c) return false;
  if (c.biling == null) { let n = 0, t = 0; for (const e of c.E) { if (e.h) continue; if (++n > 400) break; if (MG_TR_RE.test(e.html)) t++; } c.biling = n > 0 && t >= n * 0.2; }
  return c.biling;
}
const mgSrcOn = k => (S.mgSrc || {})[norm(mgLab(k))] !== false;
function mgSrcToggle(k){ S.mgSrc = S.mgSrc || {}; const n = norm(mgLab(k)); if (S.mgSrc[n] === false) delete S.mgSrc[n]; else S.mgSrc[n] = false; save(); }
// a passage's lines: [source html, translation html] (a book of both, or a book and its translation apart)
function mgTwo(r, bls, tbls){
  const take = (c, list) => list.map(bl => bl.idx.filter(i => !c.E[i].h).map(i => c.E[i].html)).flat();
  if (r.tc) return [take(r.c, bls).map(h => render(h)).join('<br>'), take(r.tc, tbls || []).map(h => render(h)).join('<br>')];
  const s = [], t = [];
  for (const h of take(r.c, bls)) (MG_TR_RE.test(h) ? t : s).push(render(h.replace(MG_TR_RE, '')));
  return [s.join('<br>'), t.join('<br>')];
}
const mgIsTwo = r => !!r && !!r.c && (!!r.tc || mgBiling(r.c));
// a commentary beside the text: the engine maps it onto the text (book_map) and gives only its lines on the chapter
// shown (book_lines), never the whole book with its citations and links — a chapter of the Torah may have 80 of them.
// A book already opened whole is used as it is; MGL keeps the lines already received.
const MGL = new Map();
async function mgKid(id, b, u){
  if (CACHE.has(id) || !BOOKENG.src(LIB.files[id])) { const c = await loadBook(id, { quiet: true }); return { c, m: (await mapOntoReady(c, b)).get(u.val) || [] }; }
  let c = MGL.get(id);
  // after a new scan of the library its books are other objects: asked again
  if (!c || c.meta !== LIB.files[id]) { c = { id, meta: LIB.files[id], E: [], light: true, biling: null }; MGL.set(id, c); if (MGL.size > 400) MGL.delete(MGL.keys().next().value); }
  const m = (await mapOntoReady(c, b)).get(u.val) || [];
  // one request at a time for a book: the view drawn again meanwhile waits for it, then asks only what is still missing
  while (c.wait) await c.wait.catch(() => {});
  // the lines of the chapters read before are not kept for ever: past 1500 of a book only this chapter's stay
  // (they may have come ahead, mgAhead)
  if (c.got > 1500) { const E = []; let g = 0; for (const i of new Set(m.flatMap(bl => bl.idx))) if (c.E[i]) { E[i] = c.E[i]; g++; } c.E = E; c.got = g; }
  const need = [...new Set(m.flatMap(bl => bl.idx))].filter(i => !c.E[i]);
  if (need.length || c.biling == null) {
    c.wait = DESK.call('book_lines', { c: Object.assign({ title: c.meta.title || '' }, BOOKENG.src(c.meta)), idx: need }).then(r => {
      refsAdd(r.refs); c.biling = r.biling; c.n = r.n;
      for (const [i, e] of r.lines) { if (!c.E[i]) c.got = (c.got || 0) + 1; c.E[i] = e; }
    });
    try { await c.wait; } finally { c.wait = null; }
  }
  return { c, m };
}
async function mgLoadKid(k, b, u){
  const r = await mgKid(k.id, b, u); const c = r.c;
  if (!mgBiling(c)) {
    // a book and its translation apart (…, תרגום): the one whose name says תרגום is the translation
    const p = transOf(k);
    if (p && p !== k && isTransName(p) && !isTransName(k)) { try { const t = await mgKid(p.id, b, u); r.tc = t.c; r.tm = t.m; } catch(e) {} }
  }
  return r;
}

/* ---------- drawing ---------- */
// where the commentaries go: around the text (beside it and below it), below it, or beside it
// one commentary: under every verse (inline), or in a window beside the text or above / below it (S.oneHow)
function mgLayout(){
  if (ST.mode === 'one') return 'inline';
  const p = ST.mode === 'dbl' ? (S.oneHow === 'low' ? 'below' : 'side') : S.mgPos || 'around';
  const w = $('#main') ? $('#main').clientWidth : 1200;
  return p === 'around' && w < 900 ? 'below' : p === 'side' && w < 640 ? 'below' : p;
}
// which side the windows are on, in every view: right / left of the text, above / below it (the settings)
const mgSideCls = () => (S.mgSideAt === 'right' ? ' onR' : '') + (S.mgLowAt === 'above' ? ' onT' : '');
function mgFit(){
  const el = $('#mg2'); if (!el) return;
  const top = el.getBoundingClientRect().top - $('#main').getBoundingClientRect().top + $('#main').scrollTop;
  const h = Math.max(340, $('#main').clientHeight - top - 10);
  el.style.height = h + 'px'; el.style.setProperty('--mgh', h + 'px');
  el.style.setProperty('--minl', String(mgMinLines()));
}
// the least lines of a commentary's window (the setting): with many commentaries each keeps that, and the main
// window is scrolled — the text stays in its place
const mgMinLines = () => Math.min(30, Math.max(2, +S.mgMinLines || 5));
// The height of the columns of windows: what the main window shows of their part, or — when the windows are too
// many to have their least lines in it — as much as they need, and then the main window scrolls.
// what the main window shows of a part of the windows: beside the text its whole height, below the text what the text leaves
function mgRoom(box){
  const mg = $('#mg2'); const H = parseFloat(mg.style.height) || mg.clientHeight;
  const stacked = box.id === 'mg2cb2' || mg.classList.contains('below'); const t = $('.mg2t', mg);
  return Math.max(120, stacked ? H - (t ? t.offsetHeight : 0) - 12 : H);
}
function mgColH(){
  const mg = $('#mg2'); if (!mg || MG.inline) return;
  const lh = parseFloat(getComputedStyle(mg).getPropertyValue('--cfs')) * 1.62 || 26; const least = mgMinLines() * lh + 46;
  const jobs = [];
  // a short text may need less than the least lines: it is measured laid out (a piece off the screen has only a
  // guessed height), once for a width — only the short ones, so a chapter's long commentaries are not laid out for it
  const short = $$('#mg2 .mgc.tile').filter(x => (+x.dataset.sz || 9999) < 300 + mgMinLines() * 130 && x.dataset.natw !== String(x.clientWidth));
  for (const x of short) x.classList.add('meas');
  for (const box of [$('#mg2cb'), $('#mg2cb2')]) {
    const wrap = box && $(':scope > .mgcols', box); if (!wrap) continue;
    let need = 0; const mins = [];
    for (const col of $$(':scope > .mgcol', wrap)) {
      let sum = 0; const ts = $$(':scope > .mgc.tile', col);
      for (const x of ts) {
        // a window's least height is its least lines, or all it has when that is less
        const h4 = $(':scope > h4', x), tb = $('.mgtb', x);
        // (what it has: to the end of its last piece — a box's own scrollHeight is never less than the box)
        const last = tb && tb.lastElementChild;
        if (x.classList.contains('meas')) { x.dataset.nat = String(last ? last.getBoundingClientRect().bottom - tb.getBoundingClientRect().top + tb.scrollTop + 12 : 0); x.dataset.natw = String(x.clientWidth); }
        const all = x.dataset.nat != null ? +x.dataset.nat : 1e6;
        const m = Math.max(40, Math.min(least, (h4 ? h4.offsetHeight : 0) + all + 2));
        mins.push([x, m]); sum += m;
      }
      need = Math.max(need, sum + 8 * Math.max(0, ts.length - 1));
    }
    // (what else the part holds — the line that names the commentaries silent here — has its own height)
    jobs.push([wrap, Math.max(mgRoom(box) - (box.offsetHeight - wrap.offsetHeight) - 2, need), mins]);
  }
  for (const x of short) x.classList.remove('meas');
  for (const [wrap, h, mins] of jobs) { wrap.style.height = h + 'px'; for (const [x, m] of mins) x.style.minHeight = m + 'px'; }
}
window.addEventListener('resize', () => {
  const el = $('#mg2'); if (!el) return; mgFit();
  const L = mgLayout(), moved = !el.classList.contains(L); if (moved) { el.classList.remove('below', 'side', 'around'); el.classList.add(L); }
  // the same parts, another size: the windows drawn are only placed again (mgRetile); other parts: drawn anew
  clearTimeout(MG.rsz); MG.rsz = setTimeout(moved || MG.rszMoved ? () => { MG.rszMoved = false; mgComms(); } : mgRetile, 150); if (moved) MG.rszMoved = true;
});
const mgClamp = (v, d) => Math.min(80, Math.max(15, +v || d));

/** @param {Reader.Book} f */
async function mgRender(f, b, token){
  const content = $('#content'); const u = b.units[ST.unit];
  const single = MG.single = ST.mode === 'one' || ST.mode === 'dbl';
  const one = single ? mgOne(f, b) : null;
  const kids = single ? (one ? [one] : []) : mgSelKids(f, b);
  const notes = bookHasNotes(b);
  const L = mgLayout(); const inline = L === 'inline';
  Object.assign(MG, { f, b, u, kids, maps: new Map(), cur: -1, token, notes, cnt: null, inline, loading: false, drawn: false });
  const total = mgAll(f, b).length;
  mgPickDraw(f, b);   // the button that chooses the commentaries is in the row under the tabs
  content.innerHTML = `<div class="mg2 ${L}${mgSideCls()}${single ? ' single' : ''}" id="mg2" style="--split:${mgClamp(S.mgSplit, 44)};--sidew:${mgClamp(S.mgSideW, 58)}">
    <section class="mg2t"><div class="mg2tb base ${S.flow && !inline ? 'flow' : ''}" id="baseText"></div></section>
    <div class="mg2gut" id="mg2gut" title="גרירה משנה את הגודל"><i></i></div>
    <section class="mg2c"><div class="mg2cb" id="mg2cb"></div></section>
    <div class="mg2gut v" id="mg2vgut" title="גרירה משנה את הרוחב"><i></i></div>
    <section class="mg2low"><div class="mg2cb" id="mg2cb2"></div></section></div>`;
  $('#main').scrollTop = 0;
  mgFit();
  mgDrawText();
  const base = $('#baseText');
  caretHosts();
  base.addEventListener('click', ev => {
    if (ev.target.closest('a.ref,.noteic,.mgth,.mgin,button')) return;
    const v = ev.target.closest('.mgr, .v'); if (!v) return;
    if (getSelection().toString()) return;
    mgSelect(+v.dataset.i, { user: true, pg: eshPgAt(ev.target) });
  }, true);
  base.addEventListener('scroll', mgOnScroll, { passive: true });
  base.addEventListener('scroll', () => { if (eshFlowScroll(MG.b)) MG.lock = performance.now(); }, { passive: true });
  mgGutter($('#mg2gut'), false); mgGutter($('#mg2vgut'), true);
  // where to start: the place asked for, a search hit, or the top of the chapter
  let start = -1;
  if (ST.sel) { const v = $(`#baseText .v[data-k="${CSS.escape(ST.sel)}"]`); if (v) start = +v.dataset.i; }
  if (start < 0 && ST.line != null) { const v = $('#baseText .v.hit'); if (v) start = +v.dataset.i; }
  if (start < 0) { const v = $(`#baseText .mgu[data-u="${ST.unit}"] .v`) || $('#baseText .v'); if (v) start = +v.dataset.i; }
  mgSelect(start, { scroll: start >= 0 && (ST.sel || ST.line != null) });
  // a run of amudim: the amud opened begins at the top, the one before it is above
  if (!(ST.sel || ST.line != null) && eshFlowOpen(ST.unit)) MG.lock = performance.now();
  if (ST.hl) scrollToHit();
  // the texts of this chapter, each drawn as soon as it is ready; the translations beside the text first
  let done = 0;
  const order = kids.filter(k => mgTrSide() && mgIsTr(k)).concat(kids.filter(k => !(mgTrSide() && mgIsTr(k))));
  // while they come the windows are placed again at most a few times a second, so they do not jump with every one
  MG.loading = true;
  await pool(order, 6, async k => {
    try {
      const r = await mgLoadKid(k, b, u);
      if (token !== ST.loadingToken) return;
      MG.maps.set(k.id, r);
    } catch(e) { MG.maps.set(k.id, { c: null, m: [] }); }
    if (token !== ST.loadingToken) return;
    if (inline || (mgTrSide() && mgIsTr(k))) mgTextSoon(); else mgCommsSoon();
    setProg(5 + 95 * (++done) / kids.length);
  });
  if (token === ST.loadingToken) { MG.loading = false; if (!inline) { clearTimeout(MG.soonT); MG.soonT = 0; mgComms(); } if (eshFlowRepin()) MG.lock = performance.now(); setTimeout(() => token === ST.loadingToken && mgAhead(b, u), 400); }
  setProg(0);
}
// the next chapter is made ready while the user reads this one: the lines of every commentary on it, asked in ONE
// request in the background (the engine reads the books side by side, below normal priority), so that turning to it
// draws everything at once instead of reading dozens of books then
function mgAhead(b, u){
  const nu = b.units[b.units.indexOf(u) + 1]; if (!nu) return;
  const want = [];
  for (const k of MG.kids) {
    const c = MGL.get(k.id); if (!c || c.wait || c.meta !== LIB.files[k.id] || !c.engMap) continue;
    const need = [...new Set((mapOnto(c, b).get(nu.val) || []).flatMap(bl => bl.idx))].filter(i => !c.E[i]);
    if (need.length) want.push([c, need]);
  }
  if (!want.length) return;
  const p = DESK.call('book_lines_many', { items: want.map(([c, idx]) => ({ c: Object.assign({ title: c.meta.title || '' }, BOOKENG.src(c.meta)), idx })) })
    .then(rs => rs.forEach((r, j) => { if (!r || r.error) return; const c = want[j][0]; refsAdd(r.refs); c.biling = r.biling; c.n = r.n; for (const [i, e] of r.lines) if (!c.E[i]) { c.E[i] = e; c.got = (c.got || 0) + 1; } }))
    .catch(e => console.warn('book_lines_many', e));
  // a book asked for meanwhile waits for this answer rather than asking again
  for (const [c] of want) { const w = p.finally(() => { if (c.wait === w) c.wait = null; }); c.wait = w; }
}

/* the text, and the translations beside it in columns, verse against verse */
function mgTextSoon(){ clearTimeout(MG.textT); MG.textT = setTimeout(() => { mgDrawText(); mgComms(); }, 60); }
function mgTrCols(){
  if (!mgTrSide()) return [];
  const cols = [];
  for (const k of MG.kids) {
    if (!mgIsTr(k)) continue;
    const r = MG.maps.get(k.id); if (!r || !r.c) continue;
    if (mgIsTwo(r)) { if (mgSrcOn(k)) cols.push({ k, r, part: 0, two: true }); cols.push({ k, r, part: 1, two: true }); }
    else cols.push({ k, r, part: -1 });
  }
  return cols;
}
function mgDrawText(){
  const { f, b, u } = MG; const t = $('#baseText'); if (!t || !b) return;
  // keep the place: the verse at the top stays at the top
  let anchor = null, off = 0;
  if (t.firstChild) { const r = t.getBoundingClientRect(); for (const v of $$('.v', t)) { const c = v.getBoundingClientRect(); if (c.bottom > r.top + 4) { anchor = v.dataset.i; off = c.top - r.top; break; } } }
  const cols = mgTrCols();
  const head = `<div class="unit-h">${esc(f.title)} ${esc(u.title || '')}</div>`;
  if (MG.inline) { t.classList.remove('grid'); t.innerHTML = head + mgInline(); mgLazy(); $$('[data-open]', t).forEach(x => x.onclick = () => openChildAt(+x.dataset.open, b)); $$('[data-src]', t).forEach(x => x.onclick = () => { mgSrcToggle(LIB.files[+x.dataset.src]); mgDrawText(); }); }
  else if (!cols.length && eshFlowDraw(t, f, b, b.units.indexOf(u))) { /* the Bavli of אשכולות: one run, amud after amud (85-eshkolot-flow.ts) */ }
  else if (!cols.length) { t.classList.remove('grid'); t.innerHTML = head + renderBaseUnit(b, u); }
  else {
    // each block of a translation in the row of its verse (a whole chapter's block: the first row)
    const rowOf = new Map(); let first = -1;
    for (let i = u.start; i < u.end; i++) { const e = b.E[i]; if (e.h) continue; if (first < 0) first = i; const key = lineKey(b, e); if (key && !rowOf.has(key)) rowOf.set(key, i); }
    const cells = cols.map(col => {
      const at = new Map(); const add = (i, bl, which) => { if (!at.has(i)) at.set(i, [[], []]); at.get(i)[which].push(bl); };
      for (const bl of col.r.m) add(rowOf.has(bl.key) ? rowOf.get(bl.key) : first, bl, 0);
      if (col.r.tc) for (const bl of col.r.tm || []) add(rowOf.has(bl.key) ? rowOf.get(bl.key) : first, bl, 1);
      const out = new Map();
      for (const [i, [bls, tbls]] of at) out.set(i, col.part < 0 ? bls.map(bl => mgBlockHtml(col.r.c, bl)).join('<br>') : mgTwo(col.r, bls, tbls)[col.part]);
      return out;
    });
    const hd = col => {
      const k = col.k; const nm = col.part === 0 ? 'מקור' : col.part === 1 && col.two ? (mgSrcOn(k) ? 'תרגום' : '') : '';
      const tools = col.part !== 0 ? `<span class="mgct">${col.two ? `<button data-src="${k.id}" class="${mgSrcOn(k) ? 'on' : ''}" title="${mgSrcOn(k) ? 'הסתרת המקור' : 'הצגת המקור לצד התרגום'}">${ICON('globe')}</button>` : ''}<button data-rm="${k.id}" title="הסרת ${esc(mgLab(k))}">${ICON('close')}</button></span>` : '';
      return `<div class="mgh">${col.part === 1 && col.two && mgSrcOn(k) ? `<span class="mghs">${nm}</span>` : `<button class="mgcn" data-open="${k.id}" title="${esc(mgLab(k))} – פתיחת ${esc(k.title || mgLab(k))}">${esc(mgShort(k))}</button>${nm ? `<span class="mghs">${nm}</span>` : ''}`}${tools}</div>`;
    };
    const rows = [];
    for (let i = u.start; i < u.end; i++) {
      const e = b.E[i];
      if (e.h) { if (i !== u.start) rows.push(`<div class="unit-h mgspan">${render(e.html)}</div>`); continue; }
      rows.push(`<div class="mgr" data-i="${i}"><div class="mgx0">${renderBaseUnit(b, { start: i, end: i + 1 })}</div>${cells.map((c, ci) => `<div class="mgx${cols[ci].part === 0 ? ' src' : ''}">${c.get(i) || ''}</div>`).join('')}</div>`);
    }
    t.classList.add('grid'); t.style.setProperty('--tc', cols.length);
    t.innerHTML = `<div class="mgth"><div class="mgh mgh0">${esc(f.title)} ${esc(u.title || '')}</div>${cols.map(hd).join('')}</div>${rows.join('')}`;
    $$('[data-open]', t).forEach(x => x.onclick = () => openChildAt(+x.dataset.open, b));
    $$('[data-rm]', t).forEach(x => x.onclick = () => mgToggle(LIB.files[+x.dataset.rm], false));
    $$('[data-src]', t).forEach(x => x.onclick = () => { mgSrcToggle(LIB.files[+x.dataset.src]); mgDrawText(); mgComms(); });
  }
  eshPgWrap();
  eshFlowScroll(b);   // a run: the amudim after this one, until the screen is full
  if (MG.cur >= 0) $$(`#baseText [data-i="${MG.cur}"]`).forEach(x => x.classList.add('cur'));
  if (anchor != null) { const v = $(`#baseText .v[data-i="${anchor}"]`); if (v) { MG.lock = performance.now(); t.scrollTop += v.getBoundingClientRect().top - t.getBoundingClientRect().top - off; } }
}

// one commentary under every verse: its words on the verse right under it, in the same window as everywhere
function mgInline(){
  const { b, u } = MG; const k = MG.kids[0]; const r = k ? MG.maps.get(k.id) : null;
  const rows = []; const used = new Set();
  if (k && !r) rows.push(`<div class="mg2more loading">טוען את ${esc(mgLab(k))}…</div>`);
  else if (!k && !MG.notes) rows.push(`<div class="mg2more">אין מפרשים לספר זה</div>`);
  const ok = r && r.c;
  if (ok) { const sec = r.m.filter(bl => !bl.key.includes('#')); if (sec.length) { sec.forEach(x => used.add(x)); rows.push(mgCard(k, r, sec, { inline: true })); } }
  for (let i = u.start; i < u.end; i++) {
    const e = b.E[i];
    if (e.h) { if (i !== u.start) rows.push(`<div class="unit-h">${render(e.html)}</div>`); continue; }
    rows.push(renderBaseUnit(b, { start: i, end: i + 1 }));
    const key = lineKey(b, e);
    if (ok && key) { const cov = covers5(key); const mine = r.m.filter(bl => !used.has(bl) && bl.key.includes('#') && cov(bl)); mine.forEach(x => used.add(x)); if (mine.length) rows.push(mgCard(k, r, mine, { inline: true })); }
    const fn = MG.notes ? notesOf(e.html) : [];
    if (fn.length) rows.push(`<article class="mgc tile mgin mgnotes" data-i="${i}"><div class="mgtb"><div class="mgcb">${mgNotesHtml(fn)}</div></div></article>`);
  }
  return rows.join('');
}
const mgNotesHtml = ns => ns.map(n => `<div class="mgn" data-mk="${esc(n.mk)}"><b>${esc(fnMk(n.mk))}</b> ${render(n.html)}</div>`).join('');
// a commentary's window: its name (opens the book there) and its few tools, its words on the place, its own notes under them
function mgCard(k, r, mine, o = {}){
  const two = mgIsTwo(r), src = two && mgSrcOn(k);
  let body;
  if (two) { const tm = r.tc ? (r.tm || []).filter(bl => mine.some(x => x.key === bl.key)) : null; const [s, t] = mgTwo(r, mine, tm); body = src ? `<div class="mgbi"><div class="src">${s}</div><div>${t}</div></div>` : t; }
  else { const multi = mine.length > 1 && !o.inline; const room = { left: 3000 }; body = mine.map(bl => `<div class="cb" data-k="${esc(bl.key)}">${multi && bl.label ? `<span class="mgbl">${esc(bl.label)}</span>` : ''}${mgChunks(r.c, bl, room)}</div>`).join(''); }
  const ns = mine.flatMap(bl => bl.idx.flatMap(i => notesOf(r.c.E[i].html)));
  const w = o.around ? mgWhere(k) : '';
  const glob = two ? `<button data-src="${k.id}" class="${src ? 'on' : ''}" title="${src ? 'הסתרת המקור' : 'הצגת המקור לצד התרגום'}">${ICON('globe')}</button>` : '';
  const tools = o.inline ? glob : `${glob}${o.around ? `<button data-where="${k.id}" class="${w ? 'on' : ''}" title="מקום הפירוש: ${w === 'side' ? 'לצד הטקסט' : w === 'below' ? 'מתחת לטקסט' : 'אוטומטי'}" data-popkeep>${ICON('move')}</button>` : ''}${MG.single ? '' : `<button data-rm="${k.id}" title="הסרת ${esc(mgLab(k))} מהמפרשים המוצגים">${ICON('close')}</button>`}`;
  const h4 = o.inline ? (two ? `<div class="mgint"><span class="mgct">${tools}</span></div>` : '')
    : `<h4 title="גרירה מזיזה את החלונית"><button class="mgcn" data-open="${k.id}" data-k="${esc(mine[0].key)}" title="פתיחת ${esc(k.title || mgLab(k))} במקום הזה">${esc(mgLab(k))}</button><span class="mgct">${tools}</span></h4>`;
  return `<article class="mgc tile${o.inline ? ' mgin' : ''}${src ? ' two' : ''}" data-cid="${k.id}" data-key="${esc(norm(mgLab(k)))}">${h4}<div class="mgtb"><div class="mgcb">${body}</div>${ns.length ? `<div class="mgcnotes">${mgNotesHtml(ns)}</div>` : ''}</div></article>`;
}

// a note's mark shows the note: the book's beside it, a commentary's under the commentary (before the page's own small window of the note)
window.addEventListener('click', ev => {
  const fm = ev.target.closest && ev.target.closest('#mg2 sup.footnote-marker'); if (!fm) return;
  const art = fm.closest('.mgc');
  if (art) { const n = $(`.mgn[data-mk="${CSS.escape(fm.textContent.trim())}"]`, art); if (!n) return; ev.stopPropagation(); ev.preventDefault(); mgFlash(n); return; }
  const v = fm.closest('.mg2t .v'); if (!v || !MG.notes) return;
  ev.stopPropagation(); ev.preventDefault();
  mgSelect(+v.dataset.i, { user: true }); mgFlashNote(fm.textContent.trim());
}, true);

/* the place the reader is at */
function mgSelect(i, o = {}){
  const b = MG.b; if (!b || !$('#mg2')) return;
  MG.cur = i;
  $$('#baseText .cur').forEach(x => x.classList.remove('cur'));
  const v = i >= 0 ? $(`#baseText .v[data-i="${i}"]`) : null;
  if (v) { v.classList.add('cur'); const r = v.closest('.mgr'); if (r) r.classList.add('cur'); }
  eshPgSelect(i, o.pg);   // in the Bavli of אשכולות the passage is our paragraph, not the line (85-eshkolot-para.ts)
  const e = b.E[i]; const key = e ? lineKey(b, e) : null;
  // a text drawn as a run: the place went into another amud, and the view is of that amud from now on
  const nu = i >= 0 ? eshFlowUnitOf(b, i, ST.unit) : -1;
  if (nu >= 0) { MG.u = b.units[nu]; ST.unit = nu; }
  if (o.user || o.follow || nu >= 0) {
    ST.sel = key;
    if (key) history.replaceState(null, '', '#' + Object.entries(place({ k: key })).filter(([a, x]) => x != null && x !== '').map(([a, x]) => a + '=' + encodeURIComponent(x)).join('&'));
  }
  if (o.user) MG.follow = false, setTimeout(() => MG.follow = true, 500);
  if (v && o.scroll && eshPgScroll()) MG.lock = performance.now();
  else if (v && o.scroll) { const t = $('#baseText'); MG.lock = performance.now(); t.scrollTop += v.getBoundingClientRect().top - t.getBoundingClientRect().top - t.clientHeight * 0.25; }
  if (nu >= 0) { mgUnitSoft(nu); return; }
  mgComms(); ['#mg2cb', '#mg2cb2'].forEach(s => $(s) && ($(s).scrollTop = 0));
}
// The place at hand went into another unit of a text drawn as one run (85-eshkolot-flow.ts): the tab and the path
// say that unit, and its commentaries are read and drawn; the text itself stays as it is.
async function mgUnitSoft(n){
  const { f, b } = MG; const u = b.units[n]; const tok = MG.softTok = (MG.softTok || 0) + 1;
  MG.cnt = null;
  const t = S.tabs && S.tabs[S.tabIdx];
  if (t) { t.params = parseHash(); t.title = tabTitle(t.params); save(); drawTabs(); }
  navCrumbs(f, b);
  const maps = new Map();
  await pool(MG.kids, 6, async k => { try { maps.set(k.id, await mgLoadKid(k, b, u)); } catch(e) { maps.set(k.id, { c: null, m: [] }); } });
  if (tok !== MG.softTok || MG.b !== b || MG.u !== u || !$('#mg2')) return;
  MG.maps = maps; mgComms(); ['#mg2cb', '#mg2cb2'].forEach(s => $(s) && ($(s).scrollTop = 0));
  mgAhead(b, u);
}
// when the book is scrolled, the other texts follow the passage at the top
function mgOnScroll(){
  if (S.sync === false || MG.ticking) return;
  MG.ticking = true;
  requestAnimationFrame(() => {
    MG.ticking = false;
    if (!MG.follow || (MG.lock && performance.now() - MG.lock < 300)) return;
    const t = $('#baseText'); if (!t) return;
    const r = t.getBoundingClientRect(); const top = r.top + ($('.mgth', t) ? $('.mgth .mgh', t).offsetHeight : 0);
    const cur = $(`#baseText .v[data-i="${MG.cur}"]`);
    const row0 = eshFlowOn() ? (parseFloat(getComputedStyle(t).lineHeight) || 30) : 0;
    if (cur) { const c = (cur.closest('.mgx0') || cur).getBoundingClientRect(); if (c.bottom > top + 8 + row0 && c.top < r.bottom - 30) return; }
    // the first passage whose bottom is below the top: the passages are in order, so halving finds it (a long chapter has thousands)
    const vs = $$('#baseText .v'); // (in a run of amudim a passage's last words share their row with the next one's first: a row more)
    const row = eshFlowOn() ? (parseFloat(getComputedStyle(t).lineHeight) || 30) : 0;
    const below = v => (v.closest('.mgx0') || v).getBoundingClientRect().bottom > top + 12 + row;
    let lo = 0, hi = vs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (below(vs[m])) hi = m; else lo = m + 1; }
    const v = vs[lo]; if (v && +v.dataset.i !== MG.cur) mgSelect(+v.dataset.i, { follow: true });
  });
}
// the lines between the parts: the text's height (S.mgSplit), and beside the text the width (S.mgSideW, around the text).
// While a line is dragged the windows keep the width of their columns (mgFreeze): their words are not laid out
// again at every move — with eighty commentaries that was a stall at each step (the owner's report, Dec 2026) —,
// only when the mouse rests a moment and when it is let go; the parts themselves follow the mouse at once.
function mgFreeze(on){
  for (const c of $$('#mg2 .mgcols.tiles')) {
    if (on) c.style.gridTemplateColumns = $$(':scope > .mgcol', c).map(x => x.getBoundingClientRect().width + 'px').join(' ');
    else c.style.gridTemplateColumns = '';
  }
}
function mgGutter(g, vert){
  const box = $('#mg2'); if (!g) return;
  g.onpointerdown = e => {
    e.preventDefault(); g.setPointerCapture(e.pointerId); box.classList.add('drag');
    const r = box.getBoundingClientRect(); const side = vert || box.classList.contains('side'); const key = vert ? 'mgSideW' : 'mgSplit'; const prop = vert ? '--sidew' : '--split';
    const onR = box.classList.contains('onR'), onT = box.classList.contains('onT');
    let raf = 0, rest = 0, frozen = false;
    const apply = () => { raf = 0; if (!frozen) { mgFreeze(true); frozen = true; } box.style.setProperty(prop, S[key]); clearTimeout(rest); rest = setTimeout(() => { if (frozen) { mgFreeze(false); frozen = false; } }, 180); };
    g.onpointermove = ev => {
      const p = side ? (onR ? ev.clientX - r.left : r.right - ev.clientX) / r.width : (onT ? r.bottom - ev.clientY : ev.clientY - r.top) / r.height;
      const v = Math.round(Math.min(80, Math.max(15, p * 100))); if (v === S[key]) return;
      S[key] = v; if (!raf) raf = requestAnimationFrame(apply);
    };
    g.onpointerup = g.onpointercancel = () => {
      g.onpointermove = g.onpointerup = g.onpointercancel = null; cancelAnimationFrame(raf); clearTimeout(rest);
      box.style.setProperty(prop, S[key]); if (frozen) mgFreeze(false);
      box.classList.remove('drag'); save(); mgRetile();
    };
  };
  g.ondblclick = () => { const key = vert ? 'mgSideW' : 'mgSplit', d = vert ? 58 : 44; S[key] = d; box.style.setProperty(vert ? '--sidew' : '--split', d); save(); mgRetile(); };
}

/* what is written on the current place */
function mgCommsSoon(){
  if (MG.loading) { if (!MG.soonT) MG.soonT = setTimeout(() => { MG.soonT = 0; mgComms(); }, MG.drawn ? 300 : 120); MG.drawn = true; return; }
  if (MG.soon) return;
  MG.soon = requestAnimationFrame(() => { MG.soon = 0; mgComms(); });
}
const mgWhere = k => (S.mgWhere || {})[norm(mgLab(k))] || '';
// where a window goes: where the user put it; a translation, until he moves it, beside the text (the setting)
const mgWhereOf = k => mgWhere(k) || (mgIsTr(k) && S.mgTr !== false ? 'side' : '');
function mgComms(){
  const box = $('#mg2cb'); if (!box || !MG.b) return;
  if (MG.inline) return;
  const { f, b } = MG; const e = b.E[MG.cur];
  const key = e ? lineKey(b, e) : null;
  const isDaf = b.kind0 === 'daf';
  // around the text, with one commentary or none there is nothing to put below it: the text takes the whole height
  let around = $('#mg2').classList.contains('around');
  const parts = [], none = [], wait = [];
  const fn = MG.notes && e ? notesOf(e.html) : [];
  if (fn.length) parts.push({ key: '@notes', where: around ? (S.mgWhere || {})['@notes'] || '' : '', html: `<article class="mgc tile mgnotes" data-key="@notes"><h4 title="גרירה מזיזה את החלונית"><span class="mgcn">${eshBook(f) ? 'הערות הנוסח (אשכולות)' : 'הערות'}</span></h4><div class="mgtb"><div class="mgcb">${mgNotesHtml(fn)}</div></div></article>` });
  const kids = MG.kids.filter(k => !(mgTrSide() && mgIsTr(k)));
  if (key) {
    // what is written on the passage: on the line, or on every line our paragraph has a piece of
    const keys = eshPgLines().map(i => lineKey(b, b.E[i])).filter(Boolean); const covs = (keys.length ? keys : [key]).map(covers5);
    const cov = bl => covs.some(c => c(bl));
    for (const k of kids) {
      const r = MG.maps.get(k.id);
      if (!r) { wait.push(k); continue; }
      const mine = r.m.filter(cov);
      if (!mine.length) { none.push(k); continue; }
      parts.push({ key: norm(mgLab(k)), where: around ? mgWhereOf(k) : '', html: mgCard(k, r, mine, { around }) });
    }
  } else wait.length = 0;
  let foot = '';
  if (wait.length) foot += `<div class="mg2more loading">טוען ${wait.length === 1 ? 'מפרש' : wait.length + ' מפרשים'}…</div>`;
  if (none.length && parts.length) foot += `<div class="mg2more">אין כאן פירוש של: ${none.map(k => esc(mgLab(k))).join(' · ')}</div>`;
  let empty = '';
  if (!parts.length && !wait.length) {
    const trOnly = MG.kids.length && !kids.length;
    empty = !MG.kids.length && !fn.length
      ? (mgAll(f, b).length ? `<div class="mg2empty">${MG.single ? 'לא נבחר מפרש' : 'לא נבחרו מפרשים'}<button class="mg2lnk" id="mg2pick2" data-popkeep>בחירת מפרשים</button></div>` : `<div class="mg2empty">${MG.notes ? 'אין הערות לקטע הזה' : 'אין כאן טקסטים נוספים'}</div>`)
      : trOnly ? `<div class="mg2empty">התרגומים מוצגים לצד הטקסט<button class="mg2lnk" id="mg2pick2" data-popkeep>בחירת מפרשים</button></div>`
      : `<div class="mg2empty">${key || fn.length ? 'אין פירוש ל' + (isDaf ? 'קטע' : b.depth >= 2 || b.kind0 ? 'מקום' : 'קטע') + ' הזה' : (MG.notes ? 'אין הערות לקטע הזה' : 'בחרו פסוק או קטע בטקסט')}</div>`;
    if (none.length && kids.length) empty += `<div class="mg2more">מוצגים: ${kids.map(k => esc(mgLab(k))).join(' · ')}</div>`;
  }
  const low = $('#mg2cb2');
  // (the lower part is there only while a window is in it: with one window or none on this passage, or all of them
  // put beside the text, the text takes the whole height, and half a screen is not left empty)
  if (around) $('#mg2').classList.remove('nolow');
  let [side, below] = mgTiles(around && (parts.length > 1 || parts.some(p => p.where === 'below')) ? [box, low] : [box], parts);
  if (around && !below) { $('#mg2').classList.add('nolow'); around = false; if (!side && parts.length) [side] = mgTiles([box], parts); }
  box.innerHTML = (side || empty) + foot;
  if (low) low.innerHTML = around ? below || '' : '';
  mgColH();
  mgLazy();
  for (const el of low ? [box, low] : [box]) {
    $$('[data-open]', el).forEach(x => x.onclick = () => openChildAt(+x.dataset.open, b));
    $$('[data-rm]', el).forEach(x => x.onclick = () => mgToggle(LIB.files[+x.dataset.rm], false));
    $$('[data-src]', el).forEach(x => x.onclick = () => { mgSrcToggle(LIB.files[+x.dataset.src]); mgComms(); });
    $$('[data-where]', el).forEach(x => x.onclick = ev => { ev.stopPropagation(); mgWherePick(x, LIB.files[+x.dataset.where]); });
  }
  mgDnD();
  eshPgTrim();
  eshAnAfter();
  if ($('#mg2pick2')) $('#mg2pick2').onclick = ev => { ev.stopPropagation(); mgPicker($('#mg2pick') || ev.currentTarget); };
}
function mgWherePick(anchor, k){
  const w = mgWhere(k);
  const p = popAt(anchor, `<div class="mglook">${[['', 'אוטומטי', 'היכן שיש מקום'], ['side', 'לצד הטקסט', ''], ['below', 'מתחת לטקסט', '']].map(([v, t, d]) => `<label class="mglk"><input type="radio" name="mgw" value="${v}" ${w === v ? 'checked' : ''}> ${t}${d ? ` <small>${d}</small>` : ''}</label>`).join('')}</div>`, 'mglookpop');
  $$('input', p).forEach(c => c.onchange = () => { S.mgWhere = S.mgWhere || {}; const n = norm(mgLab(k)); if (c.value) S.mgWhere[n] = c.value; else delete S.mgWhere[n]; save(); closePops(); mgComms(); });
}
// a commentary's own heading of the place ("פסוק ד") is the place already named above
function mgBlockHtml(c, bl){ const idx = bl.idx.filter(i => !c.E[i].h); return blockHtml(c, idx.length ? Object.assign({}, bl, { idx }) : bl); }
// the same in pieces of a few thousand letters (.mgck): a piece off the screen is not laid out (content-visibility), so
// eighty windows holding a whole chapter's commentary cost only what is seen, also while the page's width changes
// Only the first few thousand letters of a window (`room`) go into the page at once; the next pieces wait as empty
// boxes of about their height (.mgz, their lines kept in MGZ) and are put in when seen (mgLazy): Genesis 1:1 with all
// its commentaries is some two million letters, of which the windows show a few thousand.
const MGZ = { lines: new Map(), n: 0, io: null };
function mgChunks(c, bl, room){
  const idx = bl.idx.filter(i => !c.E[i].h); const out = []; let cur = [], n = 0;
  // each line is wrapped with its number in the book (span.mgl[data-ci]): the words of the text it speaks of, 85-eshkolot-anchors.ts
  for (const i of idx.length ? idx : bl.idx) { const h = c.E[i].html; cur.push([i, h]); n += h.length; if (n >= 4000) { out.push([cur, n]); cur = []; n = 0; } }
  if (cur.length) out.push([cur, n]);
  return out.map(([x, len]) => {
    if (!room || room.left > 0) { if (room) room.left -= len; return `<div class="mgck">${mgLines(x)}</div>`; }
    const id = ++MGZ.n; MGZ.lines.set(id, x);
    return `<div class="mgck mgz" data-z="${id}" style="height:${Math.max(1, Math.round(len / 50))}lh"></div>`;
  }).join('');
}
/** a piece of a commentary's lines, [number in the book, its html] each */
function mgLines(x){ return x.map(([i, h]) => `<span class="mgl" data-ci="${i}">${render(h)}</span>`).join('<br>'); }
/** the waiting pieces of the windows just drawn are watched; a piece seen is put in, and the one after it too */
function mgLazy(){
  if (MGZ.io) MGZ.io.disconnect();
  const zs = document.querySelectorAll('.mgz');
  const live = new Set([...zs].map(z => +z.dataset.z)); for (const id of [...MGZ.lines.keys()]) if (!live.has(id)) MGZ.lines.delete(id);
  if (!zs.length) return;
  MGZ.io = MGZ.io || new IntersectionObserver(ents => { for (const en of ents) if (en.isIntersecting) { mgFill(en.target); mgFill(en.target.nextElementSibling); } }, { rootMargin: '200px' });
  zs.forEach(z => MGZ.io.observe(z));
}
function mgFill(z){
  if (!z || !z.classList.contains('mgz')) return;
  const id = +z.dataset.z, x = MGZ.lines.get(id);
  if (MGZ.io) MGZ.io.unobserve(z);
  z.classList.remove('mgz'); z.removeAttribute('data-z'); z.style.height = '';
  if (x) { z.innerHTML = mgLines(x); MGZ.lines.delete(id); }
}
// each commentary in a small window of its own, scrolled by itself: in the user's order (S.mgOrder, by dragging),
// beside the text or below it (fixed by dragging or by the button, S.mgWhere; else where there is room), the order
// running column by column, the columns about the same length
const mgSz = p => p.sz != null ? p.sz : (p.sz = Math.min(stripTags(p.html).length, 2500) + 300);
// where each window goes: the part (beside / below the text) and the column in it
function mgPlan(boxes, parts){
  const o = (S.mgOrder || {})[corpusOf(MG.f)] || []; const ix = new Map(o.map((k, i) => [k, i]));
  const ord = parts.map((p, i) => [p, ix.has(p.key) ? ix.get(p.key) : 1e6 + i]).sort((a, c) => a[1] - c[1]).map(x => x[0]);
  const regs = boxes.map(box => ({ w: Math.max(200, box.clientWidth - 16), h: mgRoom(box), list: [], load: 0 }));
  for (const p of ord) {
    const want = p.where === 'side' ? 0 : p.where === 'below' && regs.length > 1 ? 1 : -1;
    const r = want >= 0 ? regs[want] : regs.reduce((a, x) => (x.load + mgSz(p)) / (x.w * x.h) < (a.load + mgSz(p)) / (a.w * a.h) ? x : a);
    r.list.push(p); r.load += mgSz(p);
  }
  return regs.map(r => {
    if (!r.list.length) return [];
    const n = Math.max(1, Math.min(+S.mgcols || 3, 4, r.list.length, Math.floor(r.w / 250) || 1));
    const cols = [[]]; let acc = 0;
    r.list.forEach((p, i) => {
      const cur = cols[cols.length - 1];
      if (cols.length < n && cur.length && (acc >= r.load * cols.length / n || r.list.length - i <= n - cols.length)) cols.push([]);
      cols[cols.length - 1].push(p); acc += mgSz(p);
    });
    return cols;
  });
}
function mgTiles(boxes, parts){
  if (!parts.length) return boxes.map(() => '');
  return mgPlan(boxes, parts).map(cols => cols.length ? `<div class="mgcols tiles" style="--n:${cols.length}">${cols.map(c => `<div class="mgcol">${c.map(p => p.html.replace('<article ', `<article data-sz="${mgSz(p)}" data-w="${p.where || ''}" `)).join('')}</div>`).join('')}</div>` : '');
}
// the parts changed size (a line between them dragged, the window resized): the windows already drawn are placed
// again as they are — never drawn anew, which with eighty commentaries took seconds and lost where each was scrolled
function mgRetile(){
  const mg = $('#mg2'), box = $('#mg2cb'), low = $('#mg2cb2'); if (!mg || !box || MG.inline) return;
  const boxes = mg.classList.contains('around') && !mg.classList.contains('nolow') && low ? [box, low] : [box];
  const tiles = [box, low].filter(Boolean).flatMap(b => $$(':scope > .mgcols > .mgcol > .mgc.tile', b));
  if (!tiles.length) return;
  const around = boxes.length > 1;
  const parts = tiles.map(el => ({ key: el.dataset.key, el, sz: +el.dataset.sz || 300, where: around ? (S.mgWhere || {})[el.dataset.key] || el.dataset.w || '' : '' }));
  const plan = mgPlan(boxes, parts);
  const now = b => $$(':scope > .mgcols > .mgcol', b).map(c => $$(':scope > .mgc.tile', c).map(t => t.dataset.key).join('|')).join('/');
  const want = [box, low].filter(Boolean).map((b, i) => (plan[i] || []).map(c => c.map(p => p.key).join('|')).join('/'));
  if ([box, low].filter(Boolean).every((b, i) => now(b) === want[i])) { mgColH(); return; }
  const keep = new Map(parts.map(p => { const sc = $('.mgtb', p.el); return [p.el, sc ? sc.scrollTop : 0]; }));
  [box, low].filter(Boolean).forEach((b, i) => {
    const cols = plan[i] || [];
    const old = $(':scope > .mgcols', b);
    if (!cols.length) { if (old) old.replaceWith(); return; }
    const wrap = document.createElement('div'); wrap.className = 'mgcols tiles'; wrap.style.setProperty('--n', cols.length);
    for (const c of cols) { const col = document.createElement('div'); col.className = 'mgcol'; for (const p of c) col.appendChild(p.el); wrap.appendChild(col); }
    if (old) old.replaceWith(wrap); else b.prepend(wrap);
  });
  for (const [el, y] of keep) { const sc = $('.mgtb', el); if (sc && y) sc.scrollTop = y; }
  mgColH();
}
// a window is dragged by its title and dropped before or after another, or into the empty part beside / below the text
function mgDnD(){
  const clear = () => $$('#mg2 .dropb, #mg2 .dropa, #mg2 .dropin').forEach(x => x.classList.remove('dropb', 'dropa', 'dropin'));
  $$('#mg2 .mgc.tile:not(.mgin) > h4').forEach(h => {
    h.draggable = true;
    h.ondragstart = ev => {
      if (ev.target.closest && ev.target.closest('.mgct')) { ev.preventDefault(); return; }
      const t = h.parentElement; MG.drag = t.dataset.key;
      ev.dataTransfer.setData('text/plain', MG.drag); ev.dataTransfer.effectAllowed = 'move';
      setTimeout(() => t.classList.add('drag'), 0);
    };
    h.ondragend = () => { MG.drag = null; clear(); $$('#mg2 .mgc.drag').forEach(x => x.classList.remove('drag')); };
  });
  [$('#mg2cb'), $('#mg2cb2')].filter(Boolean).forEach(box => {
    const at = ev => { const t = ev.target.closest && ev.target.closest('.mgc.tile'); if (!t || t.dataset.key === MG.drag) return null; const r = t.getBoundingClientRect(); return { t, before: ev.clientY < r.top + r.height / 2 }; };
    box.ondragover = ev => { if (!MG.drag) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; clear(); const a = at(ev); if (a) a.t.classList.add(a.before ? 'dropb' : 'dropa'); else box.classList.add('dropin'); };
    box.ondragleave = ev => { if (!box.contains(ev.relatedTarget)) clear(); };
    box.ondrop = ev => {
      if (!MG.drag) return; ev.preventDefault();
      const a = at(ev); const key = MG.drag; MG.drag = null; clear();
      mgMove(key, box.id === 'mg2cb2' ? 'below' : 'side', a && a.before ? a.t.dataset.key : null, a && !a.before ? a.t.dataset.key : null);
    };
  });
}
function mgMove(key, region, before, after){
  const corp = corpusOf(MG.f); S.mgOrder = S.mgOrder || {};
  // the order as shown now, and after it the commentaries not shown on this place, as they were
  const shown = [...$$('#mg2cb .mgc.tile'), ...$$('#mg2cb2 .mgc.tile')].map(t => t.dataset.key);
  const list = shown.concat((S.mgOrder[corp] || []).filter(k => !shown.includes(k))).filter(k => k !== key);
  let i = before ? list.indexOf(before) : after ? list.indexOf(after) + 1 : -1;
  if (i < 0) { const reg = $$(`#${region === 'below' ? 'mg2cb2' : 'mg2cb'} .mgc.tile`).map(t => t.dataset.key).filter(k => k !== key); i = reg.length ? list.indexOf(reg[reg.length - 1]) + 1 : list.length; }
  list.splice(i, 0, key);
  S.mgOrder[corp] = list;
  // after a move the windows stay where they are now (none jumps to make room), and the moved one where it was put
  const el = $('#mg2'); if (el.classList.contains('around') && !el.classList.contains('nolow')) {
    S.mgWhere = S.mgWhere || {};
    for (const [id, w] of [['#mg2cb', 'side'], ['#mg2cb2', 'below']]) for (const t of $$(id + ' .mgc.tile')) S.mgWhere[t.dataset.key] = w;
    S.mgWhere[key] = region;
  }
  save(); mgComms();
}
function mgFlashNote(mk){ const q = `.mgn[data-mk="${CSS.escape(mk)}"]`; const n = $(`#mg2 .mgnotes[data-i="${MG.cur}"] ${q}`) || $(`#mg2 .mgnotes ${q}`); if (n) mgFlash(n); }
function mgFlash(n){
  n.scrollIntoView({ block: 'nearest' });
  n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash');
}

/* ---------- choosing the commentaries ---------- */
function mgToggle(k, on){
  const f = MG.f || LIB.files[ST.bookId]; const corp = corpusOf(f); const nl = norm(mgLab(k));
  const cur = S.sel[corp] || mgSelKids(f, MG.b).map(x => norm(mgLab(x)));
  S.sel[corp] = on ? (cur.includes(nl) ? cur : cur.concat([nl])) : cur.filter(x => x !== nl);
  save(); mgAfterPick();
}
function mgAfterPick(){
  clearTimeout(MG.pickT);
  // one commentary chosen is shown in its own ways (between the passages, beside, below): the view is drawn anew
  MG.pickT = setTimeout(() => { const f = MG.f || LIB.files[ST.bookId]; if ($('#mg2') && ST.mode === 'mg' && f && mgSelKids(f, MG.b).length !== 1) mgRefreshKids(); else rerender(); }, 200);
}
// a new choice: only the commentaries added are read, the rest stay as they are
async function mgRefreshKids(){
  const { f, b, u } = MG; if (!f) return;
  const token = ST.loadingToken;
  MG.kids = mgSelKids(f, b);
  mgPickDraw(f, b);
  mgDrawText(); mgComms();
  await pool(MG.kids.filter(k => !MG.maps.has(k.id)), 4, async k => {
    try { const r = await mgLoadKid(k, b, u); if (token !== ST.loadingToken) return; MG.maps.set(k.id, r); }
    catch(e) { MG.maps.set(k.id, { c: null, m: [] }); }
    if (token !== ST.loadingToken) return;
    if (mgTrSide() && mgIsTr(k)) mgTextSoon(); else mgCommsSoon();
  });
}
// how often each commentary comments on this chapter: from the line links of the book, without opening the commentaries
/** @param {Reader.Book} f */
function mgCounts(f, b, u){
  if (MG.cnt && MG.cnt.u === u) return MG.cnt.n;
  const n = new Map();
  for (let i = u.start; i < u.end; i++) { const e = b.E[i]; if (e.h) continue; const seen = new Set(); for (const x of otzLinksFor(f, b, e)) if (!seen.has(x.id)) { seen.add(x.id); n.set(x.id, (n.get(x.id) || 0) + 1); } }
  for (const [id, r] of MG.maps) if (!n.has(id) && r.m.length) n.set(id, r.m.length);
  MG.cnt = { u, n: n.size ? n : null };
  return MG.cnt.n;
}
function mgPicker(anchor){
  const f = MG.f || LIB.files[ST.bookId]; const b = MG.b || CACHE.get(ST.bookId); if (!f || !b) return;
  const u = b.units[ST.unit]; const corp = corpusOf(f);
  const list = mgAll(f, b);
  const sel = () => new Set(mgSelKids(f, b).map(k => k.id));
  const cnt = mgCounts(f, b, u);
  const groups = MG_ERAS.concat(['עוד']).map(g => /** @type {[string, Reader.Book[]]} */ ([g, list.filter(k => mgEra(k) === g)])).filter(([g, l]) => l.length);
  const back = (S.mgBack || {})[corp];
  const row = k => { const c = cnt ? (cnt.get(k.id) || 0) : null; return `<label class="mgpr ${c === 0 ? 'zero' : ''}" data-n="${esc(norm(mgLab(k) + ' ' + (k.title || '')))}"><input type="checkbox" name="mgpk" value="${k.id}"><span class="n">${esc(mgLab(k))}</span>${c != null ? `<span class="c" title="${c ? 'מפרש ' + c + ' פסוקים או קטעים בפרק הזה' : 'אין לו פירוש על הפרק הזה'}">${c || ''}</span>` : ''}<button type="button" class="solo" data-solo="${k.id}" title="רק ${esc(mgLab(k))}: שאר המפרשים יוסתרו, ואפשר לחזור אליהם בלחיצה">רק זה</button></label>`; };
  const p = popAt(anchor, `<div class="mgp">
    ${list.length > 8 ? `<input type="search" class="mgps" placeholder="חיפוש מפרש" aria-label="חיפוש מפרש">` : ''}
    <div class="mgpq"><button data-q="def">ברירת המחדל</button><button data-q="here" ${cnt ? '' : 'hidden'}>כל המפרשים על הפרק</button><button data-q="none">ניקוי</button><button data-q="back" ${back && back.length ? '' : 'hidden'} title="המפרשים שהיו מסומנים לפני \"רק זה\"">חזרה לבחירה שלי</button></div>
    <div class="mgpl">${groups.map(([g, l]) => `<div class="mgpg">${groups.length > 1 ? `<div class="mgpgh">${esc(g)}</div>` : ''}${l.map(row).join('')}</div>`).join('')}</div>
    ${cnt ? '<div class="mgpf">המספר: כמה פסוקים או קטעים בפרק הזה הוא מפרש</div>' : ''}
  </div>`, 'mgpop');
  const sync = () => { const s = sel(); $$('.mgpr input', p).forEach(c => { c.checked = s.has(+c.value); c.closest('.mgpr').classList.toggle('on', c.checked); }); };
  sync();
  $$('.mgpr input', p).forEach(c => c.onchange = () => { mgToggle(LIB.files[+c.value], c.checked); c.closest('.mgpr').classList.toggle('on', c.checked); });
  $$('[data-q]', p).forEach(bt => bt.onclick = () => {
    const q = bt.dataset.q;
    if (q === 'back') { S.sel[corp] = (S.mgBack || {})[corp] || []; delete S.mgBack[corp]; bt.hidden = true; }
    else if (q === 'def') S.sel[corp] = defaultSel(f);
    else if (q === 'none') S.sel[corp] = [];
    else if (q === 'here') S.sel[corp] = list.filter(k => cnt && cnt.get(k.id)).map(k => norm(mgLab(k)));
    save(); sync(); mgAfterPick();
  });
  // only this one: the choice of now is kept, to come back to
  $$('[data-solo]', p).forEach(bt => bt.onclick = ev => {
    ev.preventDefault(); ev.stopPropagation();
    const cur = S.sel[corp] || mgSelKids(f, b).map(x => norm(mgLab(x)));
    S.mgBack = S.mgBack || {}; if (cur.length > 1) S.mgBack[corp] = cur;
    S.sel[corp] = [norm(mgLab(LIB.files[+bt.dataset.solo]))];
    save(); closePops(); mgAfterPick();
  });
  const s = $('.mgps', p);
  if (s) { s.oninput = () => { const q = norm(s.value.trim()); $$('.mgpr', p).forEach(r => r.hidden = !!q && !r.dataset.n.includes(q)); $$('.mgpg', p).forEach(g => g.hidden = !$$('.mgpr', g).some(r => !r.hidden)); }; setTimeout(() => s.focus(), 0); }
  p._place();
}

/* ---------- into the program ---------- */
/** @param {Reader.Book} f */
async function renderMG(f, b, token){
  // two views, the text and the text with others (the owner's design, Dec 23 2026); with ONE other text chosen — or a
  // book whose notes are all it has — that one is shown in one of three ways (S.oneHow), kept inside as the modes
  // 'one' (between the passages) and 'dbl' (its window beside the text or below it)
  ST.mode = 'mg';
  if (mgSelKids(f, b).length === 1) ST.mode = S.oneHow === 'one' ? 'one' : 'dbl';
  mgNotesOnly(f, b);
  return mgRender(f, b, token);
}
// the button that chooses the commentaries, in the row under the tabs beside the views, with how many are chosen;
// and beside it, only with one, the three ways of showing it — small, with no words (the window itself has its name)
/** @param {Reader.Book} f */
function mgPickDraw(f, b){
  const tools = $('#nvTools'); if (!tools) return;
  const m5 = $('.modes5', tools); if (!m5 || !b || !['mg', 'one', 'dbl'].includes(ST.mode)) return;
  const all = mgAll(f, b); const sel = mgSelKids(f, b); const one = sel.length === 1 ? sel[0] : null;
  const notesOnly = !all.length && bookHasNotes(b);
  // the button "מפרשים" is also the one that chooses them: in this view a click on it opens the list
  const bt = $('[data-m5="mg"]', m5);
  if (all.length && bt) {
    bt.id = 'mg2pick'; bt.dataset.popkeep = ''; bt.title = 'בחירת המפרשים';
    let n = $('b', bt); if (!n) { n = document.createElement('b'); ($('.car', bt) || bt.lastChild).before(n); }
    n.textContent = sel.length;
    bt.onclick = e => { e.stopPropagation(); mgPicker(bt); };
  }
  // with ONE text beside the book: where it is. Nothing is added to the row (the owner's rule: a button must not
  // make others appear and move the row) — the three ways open as a small list when the mouse rests on the button
  const hb = bt || $('[data-m5="mg"]', m5);
  if (hb) { hb.onmouseenter = null; hb.onmouseleave = null; }
  if (hb && (one || notesOnly)) {
    hb.dataset.popkeep = ''; hb.removeAttribute('title');   // its list says it all: no tip over the list
    hb.onmouseenter = () => { clearTimeout(MG.oneT); MG.oneT = setTimeout(() => mgOnePop(hb, f), 140); };
    hb.onmouseleave = () => { clearTimeout(MG.oneT); MG.oneT = setTimeout(mgOneClose, 320); };
  }
}
function mgOneClose(){
  clearTimeout(MG.oneT);
  if (MG.onePop && MG.onePop.isConnected) closePops();
  MG.onePop = null;
}
/** @param {HTMLElement} bt @param {Reader.Book} f */
function mgOnePop(bt, f){
  clearTimeout(MG.oneT);
  if ((MG.onePop && MG.onePop.isConnected) || $('.mgpick')) return;
  const O = MG_ONE(corpOfFile(f) === 'tanakh'); const h = mgOneHow();
  const p = popAt(bt, `<div class="mgonehd">מקום הפירוש</div>` + Object.keys(O).map(k =>
    `<button data-one="${k}" class="${h === k ? 'on' : ''}" title="${O[k][2]}">${ICON(O[k][0])}<span>${O[k][1]}</span></button>`).join(''), 'mgonepop');
  MG.onePop = p;
  $$('[data-one]', p).forEach(x => x.onclick = () => { S.oneHow = x.dataset.one; save(); mgOneClose(); rerender(); });
  p.onmouseenter = () => clearTimeout(MG.oneT);
  p.onmouseleave = () => { clearTimeout(MG.oneT); MG.oneT = setTimeout(mgOneClose, 320); };
}
// ↑ ↓: the next / previous verse or passage of the chapter shown, here and not by opening the place again
// (stepVerse, 02-mikraot-view.js, asks first; false = there is none in this chapter)
function mgStep(d){
  let pg = eshPgStep(d);
  if (pg === false && eshFlowMore(MG.b, d)) pg = eshPgStep(d);
  if (pg !== null) { if (pg) mgSelect(pg.i, { user: true, scroll: true, pg: pg.pg }); return !!pg; }
  const vs = $$('#baseText .v[data-i]'); const i = vs.findIndex(v => +v.dataset.i === MG.cur);
  const n = vs[i < 0 ? 0 : i + d];
  if (n) mgSelect(+n.dataset.i, { user: true, scroll: true });
  return !!n;
}

/* ---------- the book's buttons: the views, one menu of how the text looks, and ⋯ ---------- */
const MG_VIEWS = { plain: ['vText', 'טקסט', 'הטקסט בלבד'], mg: ['vMg', 'מפרשים', 'הטקסט עם כמה מפרשים, כל מפרש בחלונית משלו'] };
// where the one commentary is: under every verse, or in a window (beside the text / above or below it: the settings say which side)
const MG_ONE = verses => ({
  one: ['vOne', verses ? 'בין הפסוקים' : 'בין הקטעים', 'הפירוש צמוד מתחת לכל ' + (verses ? 'פסוק' : 'קטע')],
  side: ['vDbl', 'בצד', 'הפירוש בחלונית ' + (S.mgSideAt === 'right' ? 'מימין' : 'משמאל') + ' לטקסט (הצד – בהגדרות)'],
  low: ['vLow', S.mgLowAt === 'above' ? 'למעלה' : 'למטה', 'הפירוש בחלונית ' + (S.mgLowAt === 'above' ? 'מעל' : 'מתחת ל') + 'טקסט (בהגדרות – מעל או מתחת)'],
});
const mgOneHow = () => ST.mode === 'one' ? 'one' : S.oneHow === 'low' ? 'low' : 'side';
// a book with notes and no commentaries: its notes are its "one commentary" (the same three places)
/** @param {Reader.Book} f */
function mgNotesOnly(f, b){ if (ST.mode === 'mg' && b && bookHasNotes(b) && !mgAll(f, b).length) ST.mode = (S.oneHow || 'side') === 'one' ? 'one' : 'dbl'; }
/** @param {Reader.Book} f */
function mgBarViews(f, b, hasMG){
  const tools = $('#nvTools'); if (!tools) return;
  const kids = childMetas(f).length || (b && mgLinked(f, b).length);
  if (hasMG && !kids) mgNotesOnly(f, b);
  // two views: the text alone, and the text with others (with one of them: where it is, `mgPickDraw`)
  const m5 = $('.modes5', tools);
  if (m5) {
    const views = hasMG ? ['plain', 'mg'] : [];
    if (views.length < 2) m5.remove();
    else {
      const cur = ST.mode === 'plain' ? 'plain' : 'mg';
      const nm = m => m === 'mg' && !kids ? ['vDbl', 'הערות', 'הטקסט עם ההערות שלו'] : MG_VIEWS[m];
      m5.classList.add('lab');
      m5.innerHTML = views.map(m => `<button data-m5="${m}" class="${cur === m ? 'on' : ''}" title="${nm(m)[2]}">${ICON(nm(m)[0])}<span>${nm(m)[1]}</span>${m === 'mg' && kids ? '<span class="car">▾</span>' : ''}</button>`).join('');
      const goMode = m => {
        const same = (ST.mode === 'plain') === (m === 'plain'); ST.mode = m; S.mode[corpusOf(f)] = m; save();
        if (same) rerender(); else go(place({ m }));
      };
      $$('[data-m5]', m5).forEach(x => x.onclick = () => goMode(x.dataset.m5));
      mgPickDraw(f, b);
    }
  }
  // what is shown in the text (niqqud, cantillation, punctuation, marks, notes): one small button, 83-look-menu.ts
  lookButton(tools, ['bNik5', 'bTea5', 'bFn5'].map(id => $('#' + id, tools)).filter(Boolean), f);

}
