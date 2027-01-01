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

const MG = { f: /** @type {Reader.Book | null} */ (null), b: null, u: null, kids: [], inline: false, maps: new Map(), cur: -1, token: 0, follow: true, oneT: 0, onePop: null, wide: new Set(), wideOf: '', lock: 0, held: false, heldTop: 0, softU: null, restT: 0 };
const MG_ERAS = ['נוסחים', 'תרגומים', 'ראשונים', 'אחרונים', 'חסידות', 'מחברי זמננו'];
// the hasidic books on the Torah are a group of their own (the owner's wish, Dec 28 2026), wherever the library keeps
// them under חסידות — but not the commentaries on a book that is itself there (ליקוטי מוהר"ן), which stay by their era
/** @param {Reader.Book} k */
function mgHasid(k){ const base = k.target != null ? LIB.files[k.target] : null; return k.dirs.includes('חסידות') && !(base && base.dirs.includes('חסידות')); }
function mgEra(k){ if (k.role === 'version') return 'נוסחים'; if (k.role === 'trans' || k.group === 'תרגומים') return 'תרגומים'; if (mgHasid(k)) return 'חסידות'; if (MG_ERAS.includes(k.group)) return k.group;
  // a commentary on several books at once (חזקוני, מזרחי) has no group of one base text: its era is its folder in the library
  return k.dirs.find(d => d !== 'חסידות' && MG_ERAS.includes(d)) || 'עוד'; }

/* the book's own notes: <sup class="footnote-marker">א</sup><i class="footnote">…</i> */
function bookHasNotes(b){
  if (!b) return false;
  if (b.hasFn == null) { b.hasFn = false; for (const e of b.E) if (!e.h && e.html && e.html.includes('class="footnote"')) { b.hasFn = true; break; } }
  return b.hasFn;
}
// Are the book's own notes shown in this view: not when notes are off altogether, nor when their window was closed for
// the books of this kind (S.mgNoNotes: its close button, "רק זה" of the list; the list brings it back). A book that has
// nothing but its notes beside it always shows them here.
/** @param {Reader.Book} f */
function mgNotesOn(f, b){
  if (!bookHasNotes(b)) return false;
  if (!mgAll(f, b).length) return true;
  return S.fn !== false && !S.fnHide && !(S.mgNoNotes || {})[corpusOf(f)];
}
function mgNotesSet(f, on){
  const no = S.mgNoNotes = S.mgNoNotes || {};
  if (on) { delete no[corpusOf(f)]; S.fnHide = false; S.fn = true; applySettings(); } else no[corpusOf(f)] = 'closed';
  save(); rerender();
}
/** @param {Reader.Book} f */
const mgNotesName = f => eshBook(f) ? 'הערות הנוסח (אשכולות)' : 'הערות';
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
  const own = new Map();
  for (const e of b.E) { if (e.h) continue; for (const x of otzLinksFor(f, b, e)) if (x.type === 'commentary' || x.type === 'targum') { own.set(x.id, (own.get(x.id) || 0) + 1); if (have.has(x.id) || out.has(x.id)) continue; const k = LIB.files[x.id]; if (commOk(k) && !names.has(norm(mgLab(k)))) { names.add(norm(mgLab(k))); out.set(x.id, k); } } }
  // the commentaries on this commentary (מזרחי, when רש"י is the book open), also where its text is another edition with no links
  for (const k of glossOn(f)) if (commOk(k) && !have.has(k.id) && !out.has(k.id) && !names.has(norm(mgLab(k)))) { names.add(norm(mgLab(k))); out.set(k.id, k); }
  // the text it was written on, first (85-base-beside.ts): always offered, whether a line link leads to it or not
  const base = baseOf(f);
  if (base) out.delete(base.id);
  const list = (base ? [base] : []).concat([...out.values()]);
  b.mgOwn = own;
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
  const want = new Set(selNames(f));
  const base = baseOf(f);
  for (const k of mgLinked(f, b)) if (k !== base && want.has(comKey(mgLab(k)))) out.push(k);
  if (S.sortChrono !== false) out.sort((a, c) => chronoKey(a) - chronoKey(c));
  // the text the book was written on: first, and there until it is closed
  if (base && b && baseShown()) out.unshift(base);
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
const mgSrcOn = k => (S.mgSrc || {})[comKey(mgLab(k))] !== false;
function mgSrcToggle(k){ S.mgSrc = S.mgSrc || {}; const n = comKey(mgLab(k)); if (S.mgSrc[n] === false) delete S.mgSrc[n]; else S.mgSrc[n] = false; save(); }
// a passage's lines: [source html, translation html] (a book of both, or a book and its translation apart)
function mgTwo(r, bls, tbls){
  const take = (c, list) => list.map(bl => bl.idx.filter(i => !c.E[i].h).map(i => [i, c.E[i].html])).flat();
  const line = h => verseNo(render(h));
  // (each line of the window's own book knows its number, as in every window: the word links stand on it)
  const own = (i, h) => `<span class="mgl" data-ci="${i}">${line(h)}</span>`;
  if (r.tc) return [take(r.c, bls).map(x => own(x[0], x[1])).join('<br>'), take(r.tc, tbls || []).map(x => line(x[1])).join('<br>')];
  const s = [], t = [];
  for (const [i, h] of take(r.c, bls)) (MG_TR_RE.test(h) ? t : s).push(own(i, h.replace(MG_TR_RE, '')));
  return [s.join('<br>'), t.join('<br>')];
}
const mgIsTwo = r => !!r && !!r.c && (!!r.tc || mgBiling(r.c));
// a commentary beside the text: the engine maps it onto the text (book_map) and gives only its lines on the chapter
// shown (book_lines), never the whole book with its citations and links — a chapter of the Torah may have 80 of them.
// A book already opened whole is used as it is; MGL keeps the lines already received.
const MGL = new Map();
/** a commentary known by its place on the text and the lines received, never opened whole (one already open is itself) */
function mgLight(id){
  if (CACHE.has(id)) return CACHE.get(id);
  let c = MGL.get(id);
  // after a new scan of the library its books are other objects: asked again
  if (!c || c.meta !== LIB.files[id]) { c = { id, meta: LIB.files[id], E: [], light: true, biling: null }; MGL.set(id, c); if (MGL.size > 400) MGL.delete(MGL.keys().next().value); }
  return c;
}
async function mgKid(id, b, u){
  if (CACHE.has(id) || !BOOKENG.src(LIB.files[id])) { const c = await loadBook(id, { quiet: true }); return { c, m: (await mapOntoReady(c, b)).get(u.val) || [] }; }
  const c = mgLight(id);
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
  // (its lines as they are now: another chapter read meanwhile may let this one's lines go, and they are still to be drawn)
  return { c: c.light ? Object.assign({}, c) : c, m };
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

/** what the texts chosen say on one unit: read whole, then drawn */
async function mgMapsOf(b, u){
  const maps = new Map();
  await pool(MG.kids, 6, async k => { try { maps.set(k.id, await mgLoadKid(k, b, u)); } catch(e) { maps.set(k.id, { c: null, m: [] }); } });
  return maps;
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
  mgSplitPut(el);
}
// The text's part of the view, percent (S.mgSplit): with the windows below it (or above) the text may be made as
// small as ONE line (the owner's wish, Dec 27 2026), and a text of a few lines gives up its margins (`tiny`).
const mgLineH = () => { const t = $('#baseText'); return (t && parseFloat(getComputedStyle(t).lineHeight)) || (+S.fs || 22) * 1.75; };
function mgSplitMin(el){
  if (el.classList.contains('side')) return 15;
  return Math.min(80, 100 * (mgLineH() + 12) / (parseFloat(el.style.height) || el.clientHeight || 600));
}
function mgSplitPut(el){
  const v = Math.min(80, Math.max(mgSplitMin(el), +S.mgSplit || 44));
  el.style.setProperty('--split', String(v));
  el.classList.toggle('tiny', !el.classList.contains('side') && (parseFloat(el.style.height) || 0) * v / 100 < mgLineH() * 3 + 32);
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
  const cfs = getComputedStyle(mg).getPropertyValue('--cfs').trim();
  const lh = parseFloat(cfs) * 1.62 || 26; const least = mgMinLines() * lh + 46;
  const jobs = [];
  // a short text may need less than the least lines: it is measured laid out (a piece off the screen has only a
  // guessed height), once for a width — only the short ones, so a chapter's long commentaries are not laid out for it
  // (and a window opened to all its words, however long)
  const at = x => x.clientWidth + '/' + cfs;
  const short = $$('#mg2 .mgc.tile').filter(x => (x.classList.contains('wide') || (+x.dataset.sz || 9999) < 300 + mgMinLines() * 130) && x.dataset.natw !== at(x));
  for (const x of short) x.classList.add('meas');
  for (const box of [$('#mg2cb'), $('#mg2cb2')]) {
    const wrap = box && $(':scope > .mgcols', box); if (!wrap) continue;
    let need = 0; const mins = [], cols = [];
    for (const col of $$(':scope > .mgcol', wrap)) {
      let sum = 0, more = 0, full = 0, open = false; const ts = $$(':scope > .mgc.tile', col);
      for (const x of ts) {
        // a window's least height is its least lines, or all it has when that is less
        const h4 = $(':scope > h4', x), tb = $('.mgtb', x);
        // (what it has: to the end of its last piece — a box's own scrollHeight is never less than the box)
        const last = tb && tb.lastElementChild;
        if (x.classList.contains('meas')) { x.dataset.nat = String(last ? last.getBoundingClientRect().bottom - tb.getBoundingClientRect().top + tb.scrollTop + 12 : 0); x.dataset.natw = at(x); }
        const wide = x.classList.contains('wide'), nb = $(':scope > .mgnb', x);
        // (its own notes, in the lower part: a window opened to all its words keeps them in reach, no higher than this)
        const notes = nb ? Math.min(nb.scrollHeight, wide ? mg.clientHeight * 0.35 : 1e6) + 9 : 0;
        if (nb && wide) x.style.setProperty('--nh', Math.round(notes - 9) + 'px');
        const words = x.dataset.nat != null ? +x.dataset.nat : 1e6; const all = words + notes;
        // a short commentary leaves the rest of its window to its notes
        if (nb) x.style.setProperty('--wn', Math.round((h4 ? h4.offsetHeight : 0) + words + 11) + 'px');
        const m = Math.max(40, Math.min(least + Math.min(notes, lh * 4 + 9), (h4 ? h4.offsetHeight : 0) + all + 2));
        const whole = (h4 ? h4.offsetHeight : 0) + all + 2;
        mins.push([x, wide ? whole : m]); sum += m; full += whole;
        if (wide) { open = true; more += whole - m; }
      }
      const gaps = 8 * Math.max(0, ts.length - 1);
      cols.push({ col, open, more, full: full + gaps });
      need = Math.max(need, sum + gaps);
    }
    // (what else the part holds — the line that names the commentaries silent here — has its own height)
    jobs.push([wrap, Math.max(mgRoom(box) - (box.offsetHeight - wrap.offsetHeight) - 2, need), mins, cols]);
  }
  for (const x of short) x.classList.remove('meas');
  for (const [wrap, h, mins, cols] of jobs) {
    // a window opened to all its words makes only its own column longer; the windows of the other columns stay as they are
    const own = c => c.open ? Math.max(h, Math.min(h + c.more, c.full)) : h; const open = cols.some(c => c.open);
    wrap.style.height = Math.max(h, ...cols.map(own)) + 'px';
    for (const c of cols) c.col.style.height = open ? own(c) + 'px' : '';
    for (const [x, m] of mins) x.style.minHeight = m + 'px';
  }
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
  const notes = mgNotesOn(f, b);
  const L = mgLayout(); const inline = L === 'inline';
  if (MG.wideOf !== corpusOf(f)) { MG.wideOf = corpusOf(f); MG.wide = new Set(); }
  Object.assign(MG, { f, b, u, kids, maps: new Map(), cur: -1, token, notes, cnt: null, inline, loading: false, drawn: false, softU: null });
  clearTimeout(MG.restT);
  const total = mgAll(f, b).length;
  mgPickDraw(f, b);   // the button that chooses the commentaries is in the row under the tabs
  content.innerHTML = `<div class="mg2 ${L}${mgSideCls()}${single ? ' single' : ''}" id="mg2" style="--noteh:${mgNoteH()};--sidew:${mgClamp(S.mgSideW, 58)}">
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
  // (a unit put in before the first leaves the text where it was on the screen, so the path goes on following: no lock)
  base.addEventListener('scroll', () => { eshFlowScroll(MG.b); }, { passive: true });
  mgGutter($('#mg2gut'), false); mgGutter($('#mg2vgut'), true);
  // where to start: the place asked for, a search hit, or the top of the chapter
  let start = -1;
  if (ST.sel) { const v = $(`#baseText .v[data-k="${CSS.escape(ST.sel)}"]`); if (v) start = +v.dataset.i; }
  if (start < 0 && ST.line != null) { const v = $('#baseText .v.hit'); if (v) start = +v.dataset.i; }
  if (start < 0) { const v = $(`#baseText .mgu[data-u="${ST.unit}"] .v`) || $('#baseText .v'); if (v) start = +v.dataset.i; }
  if (!ST.sel && ST.line == null) start = mgPastName(start);
  mgSelect(start, { scroll: start >= 0 && (ST.sel || ST.line != null), top: !(ST.sel || ST.line != null) });
  // a run of amudim: the amud opened begins at the top, the one before it is above
  // (the amud kept at the top, eshFlowTop, is of the place opened before: a passage opened lets it go)
  ESH_FLOW.pin = -1;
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
  if (token === ST.loadingToken) { MG.loading = false; if (!inline) { clearTimeout(MG.soonT); MG.soonT = 0; mgComms(); } if (eshFlowRepin()) MG.lock = performance.now(); if (!inline) setTimeout(() => token === ST.loadingToken && mgAhead(b, u), 400); }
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
  const head = `<div class="unit-h">${esc(f.title)} ${esc(unitHead(b, b.units.indexOf(u)))}</div>`;
  if (!cols.length && eshFlowDraw(t, f, b, b.units.indexOf(u))) { /* one run, unit after unit (85-eshkolot-flow.ts) */ }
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
      if (e.h) { if (i !== u.start) rows.push(`<div class="unit-h mgspan">${render(dafHead(e.html))}</div>`); continue; }
      rows.push(`<div class="mgr" data-i="${i}"><div class="mgx0">${renderBaseUnit(b, { start: i, end: i + 1 })}</div>${cells.map((c, ci) => `<div class="mgx${cols[ci].part === 0 ? ' src' : ''}">${c.get(i) || ''}</div>`).join('')}</div>`);
    }
    t.classList.add('grid'); t.style.setProperty('--tc', cols.length);
    t.innerHTML = `<div class="mgth"><div class="mgh mgh0">${esc(f.title)} ${esc(unitHead(b, b.units.indexOf(u)))}</div>${cols.map(hd).join('')}</div>${rows.join('')}`;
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
function mgInline(u, maps){
  const { b } = MG; const k = MG.kids[0]; const r = k ? maps.get(k.id) : null;
  const rows = []; const used = new Set();
  if (k && !r) rows.push(`<div class="mg2more loading">טוען את ${esc(mgLab(k))}…</div>`);
  else if (!k && !MG.notes) rows.push(`<div class="mg2more">אין מפרשים לספר זה</div>`);
  const ok = r && r.c;
  if (ok) { const sec = r.m.filter(bl => !bl.key.includes('#')); if (sec.length) { sec.forEach(x => used.add(x)); rows.push(mgCard(k, r, sec, { inline: true })); } }
  for (let i = u.start; i < u.end; i++) {
    const e = b.E[i];
    if (e.h) { if (i !== u.start && !verseHeadNum(b, i)) rows.push(`<div class="unit-h">${render(dafHead(e.html))}</div>`); continue; }
    rows.push(renderBaseUnit(b, { start: i, end: i + 1 }));
    const key = lineKey(b, e);
    if (ok && key) { const cov = covers5(key); const mine = r.m.filter(bl => !used.has(bl) && bl.key.includes('#') && cov(bl)); mine.forEach(x => used.add(x)); if (mine.length) rows.push(mgCard(k, r, mine, { inline: true })); }
    const fn = MG.notes ? notesOf(e.html) : [];
    if (fn.length) rows.push(`<article class="mgc tile mgin mgnotes" data-i="${i}"><div class="mgtb"><div class="mgcb">${mgNotesHtml(fn)}</div></div></article>`);
  }
  return rows.join('');
}
// the source of a translation shown or hidden: the unit at hand is drawn anew, and the run goes on from it
async function mgInlineSrc(id){
  const { b, u, token } = MG; mgSrcToggle(LIB.files[id]);
  const maps = await mgMapsOf(b, u);
  if (token !== MG.token || MG.u !== u || !MG.inline) return;
  MG.maps = maps; mgDrawText();
}
// Between the passages: the passage whose commentary is still at the top of the screen is the one being read, though
// its own words have gone up and the next passage is the first one seen.
function mgInlineAt(v, top){
  let p = v.previousElementSibling;
  while (p && p.classList.contains('unit-h')) p = p.previousElementSibling;
  if (!p) { const box = v.closest('.mgu'); const w = box && box.previousElementSibling; p = w && w.lastElementChild; }
  if (!p || !p.classList.contains('mgin') || p.getBoundingClientRect().bottom < top + 40) return v;
  while (p && !p.classList.contains('v')) p = p.previousElementSibling;
  return p || v;
}
const mgNotesHtml = ns => ns.map(n => `<div class="mgn" data-mk="${esc(n.mk)}"><b>${esc(fnMk(n.mk))}</b> ${render(n.html)}</div>`).join('');
// a window's button that opens it to all its words, with no scrolling inside it, and back
if (!ICONS.unfold) Object.assign(ICONS, { unfold: '<path d="M12 9V2.5"/><path d="m8.5 6 3.5-3.5L15.5 6"/><path d="M12 15v6.5"/><path d="m8.5 18 3.5 3.5 3.5-3.5"/><path d="M4 12h16"/>', fold: '<path d="M12 2.5V9"/><path d="M8.5 5.5 12 9l3.5-3.5"/><path d="M12 21.5V15"/><path d="M8.5 18.5 12 15l3.5 3.5"/><path d="M4 12h16"/>' });
const MG_WIDE_T = on => on ? 'חזרה לגודל הרגיל' : 'פתיחת כל הדברים, בלי גלילה בתוך החלונית';
const mgWideBtn = on => `<button data-wide class="${on ? 'on' : ''}" title="${MG_WIDE_T(on)}">${ICON(on ? 'fold' : 'unfold')}</button>`;
// The window is opened or closed in its place: the words that were at its top stay where they were on the screen,
// and nothing is drawn anew. Its title stays in view while its words pass (frame.css), so it can always be closed.
function mgWideToggle(t){
  const mg = $('#mg2'), tb = $('.mgtb', t), h4 = $(':scope > h4', t); if (!mg || !tb || !h4) return;
  const on = !t.classList.contains('wide'); const top = () => tb.getBoundingClientRect().top, y0 = h4.getBoundingClientRect().bottom;
  const y = on ? tb.scrollTop : Math.max(0, y0 - top());   // how much of its words is above what is seen
  if (on) MG.wide.add(t.dataset.key); else MG.wide.delete(t.dataset.key);
  if (on) $$('.mgz', t).forEach(mgFill);
  t.classList.toggle('wide', on);
  const bt = $('[data-wide]', t); if (bt) { bt.classList.toggle('on', on); bt.title = MG_WIDE_T(on); bt.innerHTML = ICON(on ? 'fold' : 'unfold'); }
  mgColH();
  if (!on) tb.scrollTop = y;
  mg.scrollTop += on ? top() + y - y0 : h4.getBoundingClientRect().bottom - y0;
}
// A commentary with notes of its own: its window is in two parts, its words and under a clear line its notes, each
// scrolled by itself (the owner's design, Dec 27 2026), so a mark shows its note and the words stay where they were.
// The line is dragged: the notes' part of the window, percent (S.mgNoteH), one for all the windows.
const mgNoteH = () => Math.min(75, Math.max(15, +S.mgNoteH || 38));
window.addEventListener('pointerdown', e => {
  const g = e.target.closest && e.target.closest('#mg2 .mgnl'); if (!g || e.button) return;
  const t = g.closest('.mgc'), mg = $('#mg2'); e.preventDefault(); g.setPointerCapture(e.pointerId);
  g.onpointermove = ev => { const r = t.getBoundingClientRect(); S.mgNoteH = Math.min(75, Math.max(15, Math.round((r.bottom - ev.clientY) / r.height * 100))); mg.style.setProperty('--noteh', String(S.mgNoteH)); };
  g.onpointerup = g.onpointercancel = () => { g.onpointermove = g.onpointerup = g.onpointercancel = null; save(); };
});
// a commentary's window: its name (opens the book there) and, at the other end of the title, its few tools, its words on the place, its own notes under them
function mgCard(k, r, mine, o = {}){
  const two = mgIsTwo(r), src = two && mgSrcOn(k);
  const key = comKey(mgLab(k)), wide = !o.inline && MG.wide.has(key);
  let body;
  if (two) { const tm = r.tc ? (r.tm || []).filter(bl => mine.some(x => x.key === bl.key)) : null; const [s, t] = mgTwo(r, mine, tm); body = src ? `<div class="mgbi"><div class="src">${s}</div><div>${t}</div></div>` : t; }
  else { const multi = mine.length > 1 && !o.inline; const room = wide ? null : { left: 3000 }; body = mine.map(bl => `<div class="cb" data-k="${esc(bl.key)}">${multi && bl.label ? `<span class="mgbl">${esc(bl.label)}</span>` : ''}${mgChunks(r.c, bl, room)}</div>`).join(''); }
  const ns = mine.flatMap(bl => bl.idx.flatMap(i => notesOf(r.c.E[i].html)));
  const w = o.around ? mgWhere(k) : '';
  const glob = two ? `<button data-src="${k.id}" class="${src ? 'on' : ''}" title="${src ? 'הסתרת המקור' : 'הצגת המקור לצד התרגום'}">${ICON('globe')}</button>` : '';
  const tools = o.inline ? glob : `${glob}<button data-tab="${k.id}" title="פתיחת ${esc(k.title || mgLab(k))} בלשונית חדשה">${ICON('openext')}</button>${mgWideBtn(wide)}${o.around ? `<button data-where="${k.id}" class="${w ? 'on' : ''}" title="מקום הפירוש: ${w === 'side' ? 'לצד הטקסט' : w === 'below' ? 'מתחת לטקסט' : 'אוטומטי'}" data-popkeep>${ICON('move')}</button>` : ''}${MG.single ? '' : `<button data-rm="${k.id}" title="הסרת ${esc(mgLab(k))} מהמפרשים המוצגים">${ICON('close')}</button>`}`;
  const h4 = o.inline ? (two ? `<div class="mgint"><span class="mgct">${tools}</span></div>` : '')
    : `<h4 title="גרירה מזיזה את החלונית"><button class="mgcn" data-open="${k.id}" data-k="${esc(mine[0].key)}" title="פתיחת ${esc(k.title || mgLab(k))} במקום הזה">${esc(mgLab(k))}</button><span class="mgct">${tools}</span></h4>`;
  return `<article class="mgc tile${o.inline ? ' mgin' : ''}${src ? ' two' : ''}${wide ? ' wide' : ''}" data-cid="${k.id}" data-key="${esc(key)}">${h4}<div class="mgtb"><div class="mgcb">${body}</div>${ns.length && o.inline ? `<div class="mgcnotes">${mgNotesHtml(ns)}</div>` : ''}</div>${ns.length && !o.inline ? `<div class="mgnl" title="גרירה משנה את גובה ההערות"><i></i></div><div class="mgcnotes mgnb">${mgNotesHtml(ns)}</div>` : ''}</article>`;
}

// a note's mark shows the note: the book's beside it, a commentary's under the commentary (before the page's own small window of the note)
window.addEventListener('click', ev => {
  const fm = ev.target.closest && ev.target.closest('#mg2 sup.footnote-marker'); if (!fm) return;
  const art = fm.closest('.mgc');
  if (art) { const n = noteOfMark(fm, art); if (!n) return; ev.stopPropagation(); ev.preventDefault(); mgFlash(n); return; }
  const v = fm.closest('.mg2t .v'); if (!v || !MG.notes) return;
  ev.stopPropagation(); ev.preventDefault();
  mgSelect(+v.dataset.i, { user: true }); mgFlashNote(fm.textContent.trim());
}, true);

/* the place the reader is at */
// how far under the top of the text the place gone to stands: a quarter of what is seen, and in a text of a line or two at the very top
const mgLead = t => t.clientHeight < mgLineH() * 3 ? 4 : t.clientHeight * 0.25;
function mgSelect(i, o = {}){
  const b = MG.b; if (!b || !$('#mg2')) return;
  MG.cur = i;
  $$('#baseText .cur').forEach(x => x.classList.remove('cur'));
  const v = i >= 0 ? $(`#baseText .v[data-i="${i}"]`) : null;
  if (v) { v.classList.add('cur'); const r = v.closest('.mgr'); if (r) r.classList.add('cur'); }
  eshPgSelect(i, o.pg);   // in the Bavli of אשכולות the passage is our paragraph, not the line (85-eshkolot-para.ts)
  const e = b.E[i]; const key = e ? lineKey(b, e) : null;
  // a text drawn as a run: the place went into another amud, and the view is of that amud from now on
  const nu = i >= 0 ? eshFlowUnitOf(b, i, b.units.indexOf(MG.u)) : -1;
  if (nu >= 0) MG.u = b.units[nu];
  // (with "מעקב אחרי הקריאה" off the path may have gone on without the commentaries, mgPathOnly)
  const pathOff = nu < 0 && b.units[ST.unit] !== MG.u;
  if (nu >= 0 || pathOff) ST.unit = b.units.indexOf(MG.u);
  if (o.user || o.follow || nu >= 0) {
    ST.sel = key;
    if (key && !placeWaits()) placeKeep('#' + Object.entries(place({ k: key })).filter(([a, x]) => x != null && x !== '').map(([a, x]) => a + '=' + encodeURIComponent(x)).join('&'));
  }
  if (o.user) MG.follow = false, setTimeout(() => MG.follow = true, 500);
  if (v && o.scroll) ESH_FLOW.pin = -1;
  if (v && o.scroll && eshPgScroll()) MG.lock = performance.now();
  else if (v && o.scroll) { const t = $('#baseText'); MG.lock = performance.now(); t.scrollTop += v.getBoundingClientRect().top - t.getBoundingClientRect().top - mgLead(t); }
  // a passage chosen by the user stays the one at hand while the text is moved a little; the one the scroll brought
  // is always the one at the top (mgOnScroll)
  MG.held = !o.top; MG.heldTop = $('#baseText').scrollTop;
  if (pathOff) navUnitSoft(MG.f, b);
  if (nu < 0) navPlaceAt(i); else NAV.at = i;
  if (nu >= 0) { mgUnitSoft(nu); return; }
  mgCommsAt(o.follow && o.top);
}
// The place at hand went into another unit of a text drawn as one run (85-eshkolot-flow.ts): the tab and the path
// say that unit, and its commentaries are read and drawn; the text itself stays as it is.
async function mgUnitSoft(n){
  const { f, b } = MG; const u = b.units[n]; const tok = MG.softTok = (MG.softTok || 0) + 1;
  MG.cnt = null; MG.softU = u;
  navUnitSoft(f, b);
  const maps = await mgMapsOf(b, u);
  if (tok !== MG.softTok || MG.b !== b || MG.u !== u || !$('#mg2')) return;
  MG.maps = maps; MG.softU = null; mgCommsAt(true);
  if (!MG.inline) mgAhead(b, u);   // (between the passages the units ahead are read by the run itself, 85-eshkolot-flow.ts)
}
// the book was scrolled and the commentaries do not follow (S.sync off): the path does
function mgPathOnly(i){
  const { f, b } = MG; const n = unitIndexOfEntry(b, i);
  NAV.at = i;
  if (n !== ST.unit) { ST.unit = n; navHashAt(lineKey(b, b.E[i])); navUnitSoft(f, b); } else navPlaceAt(i);
}
// A line that is only the name of a subject ("הלכות ציצית", in bold, before the siman's first passage) and has no
// commentary of its own: the place at hand is the passage it names, or a siman opened would show no commentary at all
function mgPastName(i){
  const b = MG.b, bare = n => { const e = b.E[n]; return !!e && !e.h && /^\s*<b>[^<]{1,60}<\/b>\s*$/.test(e.html || '') && !otzLinksFor(MG.f, b, e).some(x => x.type === 'commentary' || x.type === 'targum'); };
  let n = i;
  while (n >= 0 && bare(n) && b.E[n + 1] && !b.E[n + 1].h) n++;
  return n;
}
// when the book is scrolled, the other texts and the path follow the passage at the top
function mgOnScroll(){
  if (MG.ticking) return;
  MG.ticking = true;
  requestAnimationFrame(() => {
    MG.ticking = false;
    if (!MG.follow || ESH_FLOW.pin >= 0 || (MG.lock && performance.now() - MG.lock < 300)) return;
    const t = $('#baseText'); if (!t) return;
    const r = t.getBoundingClientRect(); const top = r.top + ($('.mgth', t) ? $('.mgth .mgh', t).offsetHeight : 0);
    const cur = $(`#baseText .v[data-i="${MG.cur}"]`);
    // (where the passages run on in one block, a passage's last words share their row with the next one's first: a row more)
    const row = eshPgOn() || t.classList.contains('flow') ? (parseFloat(getComputedStyle(t).lineHeight) || 30) : 0;
    if (cur && MG.held && S.sync !== false && Math.abs(t.scrollTop - MG.heldTop) < r.height * 0.4) { const c = (cur.closest('.mgx0') || cur).getBoundingClientRect(); if (c.bottom > top + 8 + row && c.top < r.bottom - 30) return; }
    // the first passage whose bottom is below the top: the passages are in order, so halving finds it (a long chapter has thousands)
    // (between the passages, first the unit at the top: units off the screen are not laid out, and need not be for this)
    const box = MG.inline ? $$('#baseText > .mgu').find(x => x.getBoundingClientRect().bottom > top + 12) : null;
    const vs = $$('.v', box || t);
    const below = v => (v.closest('.mgx0') || v).getBoundingClientRect().bottom > top + 12 + row;
    let lo = 0, hi = vs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (below(vs[m])) hi = m; else lo = m + 1; }
    // (past the last passage: its commentary is what is read)
    const v = MG.inline ? (vs[lo] ? mgInlineAt(vs[lo], top) : vs[vs.length - 1]) : vs[lo]; if (!v) return;
    const at = mgPastName(+v.dataset.i);
    if (S.sync === false) { if (at !== NAV.at) mgPathOnly(at); }
    else if (at !== MG.cur) mgSelect(at, { follow: true, top: true });
    else MG.held = false;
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
    const r = box.getBoundingClientRect(); const side = vert || box.classList.contains('side'); const key = vert ? 'mgSideW' : 'mgSplit'; const prop = '--sidew';
    const onR = box.classList.contains('onR'), onT = box.classList.contains('onT');
    const put = () => vert ? box.style.setProperty(prop, S[key]) : mgSplitPut(box); const least = vert ? 15 : mgSplitMin(box);
    let raf = 0, rest = 0, frozen = false;
    const apply = () => { raf = 0; if (!frozen) { mgFreeze(true); frozen = true; } put(); clearTimeout(rest); rest = setTimeout(() => { if (frozen) { mgFreeze(false); frozen = false; } }, 180); };
    g.onpointermove = ev => {
      const p = side ? (onR ? ev.clientX - r.left : r.right - ev.clientX) / r.width : (onT ? r.bottom - ev.clientY : ev.clientY - r.top) / r.height;
      const v = Math.round(Math.min(80, Math.max(least, p * 100)) * 10) / 10; if (v === S[key]) return;
      S[key] = v; if (!raf) raf = requestAnimationFrame(apply);
    };
    g.onpointerup = g.onpointercancel = () => {
      g.onpointermove = g.onpointerup = g.onpointercancel = null; cancelAnimationFrame(raf); clearTimeout(rest);
      put(); if (frozen) mgFreeze(false);
      box.classList.remove('drag'); save(); mgRetile();
    };
  };
  g.ondblclick = () => { const key = vert ? 'mgSideW' : 'mgSplit', d = vert ? 58 : 44; S[key] = d; if (vert) box.style.setProperty('--sidew', d); else mgSplitPut(box); save(); mgRetile(); };
}

// the letters changed their size: the text's least height, and the windows' heights by their lines
function mgSizeSoon(){ if (!$('#mg2')) return; clearTimeout(MG.sizeT); MG.sizeT = setTimeout(() => { mgFit(); mgRetile(); }, 120); }

/* what is written on the current place */
function mgCommsSoon(){
  if (MG.loading) { if (!MG.soonT) MG.soonT = setTimeout(() => { MG.soonT = 0; mgComms(); }, MG.drawn ? 300 : 120); MG.drawn = true; return; }
  if (MG.soon) return;
  MG.soon = requestAnimationFrame(() => { MG.soon = 0; mgComms(); });
}
// The windows of another passage. While the book is scrolled (`scrolled`) and they are very many, drawing all of them at
// every passage made the scroll stutter: they are drawn once the text rests a moment, and the path follows at once.
const MG_MANY = 30;
function mgCommsAt(scrolled){
  clearTimeout(MG.restT); MG.restT = 0;
  if (scrolled && MG.kids.length > MG_MANY) { MG.restT = setTimeout(() => mgCommsAt(false), 140); return; }
  if (MG.softU && MG.softU === MG.u) return;   // (its commentaries are still being read: mgUnitSoft draws them)
  mgComms(); ['#mg2cb', '#mg2cb2'].forEach(s => $(s) && ($(s).scrollTop = 0));
}
const mgWhere = k => (S.mgWhere || {})[comKey(mgLab(k))] || '';
// where a window goes: where the user put it; a translation, until he moves it, beside the text (the setting)
const mgWhereOf = k => mgTrFirst(k) ? 'side' : mgWhere(k) || (mgIsTr(k) && S.mgTr !== false ? 'side' : '');
// a translation stands right by the text's window, before every commentary (the owner's wish, Dec 28 2026), until the
// user himself drags it elsewhere (`S.mgTrMoved`): the order and the parts kept for the other windows never move it
// (and so the text the book open was written on)
const mgTrFirst = k => (mgIsTr(k) && S.mgTr !== false || baseIs(k)) && !(S.mgTrMoved || {})[comKey(mgLab(k))];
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
  if (fn.length) parts.push({ key: '@notes', where: around ? (S.mgWhere || {})['@notes'] || '' : '', html: `<article class="mgc tile mgnotes${MG.wide.has('@notes') ? ' wide' : ''}" data-key="@notes"><h4 title="גרירה מזיזה את החלונית"><span class="mgcn">${mgNotesName(f)}</span><span class="mgct">${mgWideBtn(MG.wide.has('@notes'))}${mgAll(f, b).length ? `<button data-nonotes title="הסתרת ההערות. הן חוזרות מרשימת המפרשים">${ICON('close')}</button>` : ''}</span></h4><div class="mgtb"><div class="mgcb">${mgNotesHtml(fn)}</div></div></article>` });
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
      parts.push({ key: comKey(mgLab(k)), where: around ? mgWhereOf(k) : '', tr: mgTrFirst(k), html: mgCard(k, r, mine, { around }) });
    }
  } else wait.length = 0;
  let foot = '';
  if (wait.length) foot += `<div class="mg2more loading">טוען ${wait.length === 1 ? 'מפרש' : wait.length + ' מפרשים'}…</div>`;
  // the commentaries that say nothing on this passage are not named (a user's report, the owner's decision: the line only took room)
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
    $$('[data-open]', el).forEach(x => x.onclick = ev => openChildAt(+x.dataset.open, b, ev.ctrlKey || ev.metaKey));
    $$('[data-tab]', el).forEach(x => x.onclick = () => openChildAt(+x.dataset.tab, b, true));
    $$('[data-nonotes]', el).forEach(x => x.onclick = () => mgNotesSet(f, false));
    $$('[data-wide]', el).forEach(x => x.onclick = () => mgWideToggle(x.closest('.mgc')));
    $$('[data-rm]', el).forEach(x => x.onclick = () => mgToggle(LIB.files[+x.dataset.rm], false));
    $$('[data-src]', el).forEach(x => x.onclick = () => { mgSrcToggle(LIB.files[+x.dataset.src]); mgComms(); });
    $$('[data-where]', el).forEach(x => x.onclick = ev => { ev.stopPropagation(); mgWherePick(x, LIB.files[+x.dataset.where]); });
  }
  mgDnD();
  // (what the paragraph leaves out of a window opened to all its words is no part of its height)
  if (eshPgTrim()) { $$('#mg2 .mgc.wide').forEach(x => delete x.dataset.natw); mgColH(); }
  eshAnAfter(); wlAfter();
  if ($('#mg2pick2')) $('#mg2pick2').onclick = ev => { ev.stopPropagation(); mgPicker($('#mg2pick') || ev.currentTarget); };
}
function mgWherePick(anchor, k){
  const w = mgWhere(k);
  const p = popAt(anchor, `<div class="mglook">${[['', 'אוטומטי', 'היכן שיש מקום'], ['side', 'לצד הטקסט', ''], ['below', 'מתחת לטקסט', '']].map(([v, t, d]) => `<label class="mglk"><input type="radio" name="mgw" value="${v}" ${w === v ? 'checked' : ''}> ${t}${d ? ` <small>${d}</small>` : ''}</label>`).join('')}</div>`, 'mglookpop');
  $$('input', p).forEach(c => c.onchange = () => { S.mgWhere = S.mgWhere || {}; const n = comKey(mgLab(k)); if (c.value) S.mgWhere[n] = c.value; else delete S.mgWhere[n]; save(); closePops(); mgComms(); });
}
// a commentary's own heading of the place ("פסוק ד") is the place already named above
function mgBlockHtml(c, bl){ const idx = bl.idx.filter(i => !c.E[i].h); return idx.length ? idx.map(i => mgNo(c.E[i].no) + render(c.E[i].html)).join('<br>') : blockHtml(c, bl); }
/** a passage's own number, when the book has it only in the heading before it (the engine's `no`): drawn by the style, as
    the books that write it in the passage show it, and no word of the line. @param {string} [n] */
function mgNo(n){ return n ? `<span class="psgno" data-n="${esc(n)}"></span>` : ''; }
// the same in pieces of a few thousand letters (.mgck): a piece off the screen is not laid out (content-visibility), so
// eighty windows holding a whole chapter's commentary cost only what is seen, also while the page's width changes
// Only the first few thousand letters of a window (`room`) go into the page at once; the next pieces wait as empty
// boxes of about their height (.mgz, their lines kept in MGZ) and are put in when seen (mgLazy): Genesis 1:1 with all
// its commentaries is some two million letters, of which the windows show a few thousand.
const MGZ = { lines: new Map(), n: 0, io: null };
function mgChunks(c, bl, room){
  const idx = bl.idx.filter(i => !c.E[i].h); const out = []; let cur = [], n = 0;
  // each line is wrapped with its number in the book (span.mgl[data-ci]): the words of the text it speaks of, 85-eshkolot-anchors.ts
  for (const i of idx.length ? idx : bl.idx) { const h = c.E[i].html; cur.push([i, h, c.E[i].no]); n += h.length; if (n >= 4000) { out.push([cur, n]); cur = []; n = 0; } }
  if (cur.length) out.push([cur, n]);
  if (c.meta && (mgIsTr(c.meta) || baseIs(c.meta))) for (const [x] of out) x.vs = true;
  return out.map(([x, len]) => {
    if (!room || room.left > 0) { if (room) room.left -= len; return `<div class="mgck">${mgLines(x)}</div>`; }
    const id = ++MGZ.n; MGZ.lines.set(id, x);
    return `<div class="mgck mgz" data-z="${id}" style="height:${Math.max(1, Math.round(len / 50))}lh"></div>`;
  }).join('');
}
/** a piece of a commentary's lines, [number in the book, its html, the passage's own number] each (`vs`: a translation, whose lines are verses) */
function mgLines(x){ return x.map(([i, h, no]) => `<span class="mgl" data-ci="${i}">${mgNo(no)}${x.vs ? verseNo(render(h)) : render(h)}</span>`).join('<br>'); }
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
  const ord = parts.map((p, i) => [p, p.tr ? i - 1e6 : ix.has(p.key) ? ix.get(p.key) : 1e6 + i]).sort((a, c) => a[1] - c[1]).map(x => x[0]);
  const regs = boxes.map(box => ({ w: Math.max(200, box.clientWidth - 16), h: mgRoom(box), list: [], load: 0 }));
  for (const p of ord) {
    const want = p.where === 'side' ? 0 : p.where === 'below' && regs.length > 1 ? 1 : -1;
    const r = want >= 0 ? regs[want] : regs.reduce((a, x) => (x.load + mgSz(p)) / (x.w * x.h) < (a.load + mgSz(p)) / (a.w * a.h) ? x : a);
    r.list.push(p); r.load += mgSz(p);
  }
  // the windows right of the text: the first column is the one by the text there too
  const mg = $('#mg2'), flip = !!mg && mg.classList.contains('onR') && !mg.classList.contains('below');
  return regs.map((r, ri) => {
    if (!r.list.length) return [];
    const n = Math.max(1, Math.min(+S.mgcols || 3, 4, r.list.length, Math.floor(r.w / 250) || 1));
    const cols = [[]]; let acc = 0;
    r.list.forEach((p, i) => {
      const cur = cols[cols.length - 1];
      if (cols.length < n && cur.length && (acc >= r.load * cols.length / n || r.list.length - i <= n - cols.length)) cols.push([]);
      cols[cols.length - 1].push(p); acc += mgSz(p);
    });
    return flip && !ri ? cols.reverse() : cols;
  });
}
function mgTiles(boxes, parts){
  if (!parts.length) return boxes.map(() => '');
  return mgPlan(boxes, parts).map(cols => cols.length ? `<div class="mgcols tiles" style="--n:${cols.length}">${cols.map(c => `<div class="mgcol">${c.map(p => p.html.replace('<article ', `<article data-sz="${mgSz(p)}" data-w="${p.where || ''}"${p.tr ? ' data-tr="1"' : ''} `)).join('')}</div>`).join('')}</div>` : '');
}
// the parts changed size (a line between them dragged, the window resized): the windows already drawn are placed
// again as they are — never drawn anew, which with eighty commentaries took seconds and lost where each was scrolled
// the windows of a part in the order of the plan: its columns as they are in the page, or turned round where the plan
// turned them (the windows right of the text, `mgPlan`'s `flip`) — read as they lie there, every placing gave another order
function mgTilesIn(b){
  const mg = $('#mg2'), flip = !!mg && !!b && b.id === 'mg2cb' && mg.classList.contains('onR') && !mg.classList.contains('below');
  const cols = b ? $$(':scope > .mgcols > .mgcol', b) : [];
  return (flip ? cols.reverse() : cols).flatMap(c => $$(':scope > .mgc.tile', c));
}
function mgRetile(){
  const mg = $('#mg2'), box = $('#mg2cb'), low = $('#mg2cb2'); if (!mg || !box || MG.inline) return;
  const boxes = mg.classList.contains('around') && !mg.classList.contains('nolow') && low ? [box, low] : [box];
  const tiles = [box, low].filter(Boolean).flatMap(mgTilesIn);
  if (!tiles.length) return;
  const around = boxes.length > 1;
  const parts = tiles.map(el => ({ key: el.dataset.key, el, sz: +el.dataset.sz || 300, tr: el.dataset.tr === '1', where: around ? (el.dataset.tr === '1' ? 'side' : (S.mgWhere || {})[el.dataset.key] || el.dataset.w || '') : '' }));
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
  const shown = [...mgTilesIn($('#mg2cb')), ...mgTilesIn($('#mg2cb2'))].map(t => t.dataset.key);
  const list = shown.concat((S.mgOrder[corp] || []).filter(k => !shown.includes(k))).filter(k => k !== key);
  let i = before ? list.indexOf(before) : after ? list.indexOf(after) + 1 : -1;
  if (i < 0) { const reg = mgTilesIn($(region === 'below' ? '#mg2cb2' : '#mg2cb')).map(t => t.dataset.key).filter(k => k !== key); i = reg.length ? list.indexOf(reg[reg.length - 1]) + 1 : list.length; }
  list.splice(i, 0, key);
  S.mgOrder[corp] = list;
  // a translation the user placed stays where he put it, and so does one he put another window before
  S.mgTrMoved = S.mgTrMoved || {}; S.mgTrMoved[key] = true;
  for (const t of $$('#mg2 .mgc.tile[data-tr]')) if (list.indexOf(t.dataset.key) > i) S.mgTrMoved[t.dataset.key] = true;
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
function mgToggle(k, on, f = MG.f, b = MG.b){
  if (baseIs(k, f)) { baseSet(on); save(); mgAfterPick(); return; }
  const nl = comKey(mgLab(k));
  const cur = S.sel[selCorp(f)] || mgSelKids(f, b).map(x => comKey(mgLab(x)));
  S.sel[selCorp(f)] = on ? (cur.includes(nl) ? cur : cur.concat([nl])) : cur.filter(x => x !== nl);
  save(); mgAfterPick();
}
function mgAfterPick(){
  clearTimeout(MG.pickT);
  // one commentary chosen is shown in its own ways (between the passages, beside, below): the view is drawn anew
  MG.pickT = setTimeout(() => {
    const f = LIB.files[ST.bookId]; if (!f) return;
    // chosen from the text alone: the view goes to the commentaries chosen (none left: it stays)
    if (!['mg', 'one', 'dbl'].includes(ST.mode)) { if (mgSelKids(f, CACHE.get(f.id)).length) { S.mode[corpusOf(f)] = 'mg'; save(); go(place({ m: 'mg' })); } return; }
    if ($('#mg2') && ST.mode === 'mg' && f && mgSelKids(f, MG.b).length !== 1) mgRefreshKids(); else rerender();
  }, 200);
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
// how often each commentary comments on this chapter: from the line links of the book, without opening the commentaries;
// one that has links of its own on this book (ten and more, as the engine's by_otzaria) is counted by them alone, not by
// the references of the two books to one another
/** @param {Reader.Book} f */
function mgCounts(f, b, u){
  if (MG.cnt && MG.cnt.u === u) return MG.cnt.n;
  const n = new Map(); mgLinked(f, b);
  const own = x => x.type === 'commentary' || x.type === 'targum' || !(b.mgOwn.get(x.id) >= 10);
  for (let i = u.start; i < u.end; i++) { const e = b.E[i]; if (e.h) continue; const seen = new Set(); for (const x of otzLinksFor(f, b, e)) if (!seen.has(x.id) && own(x)) { seen.add(x.id); n.set(x.id, (n.get(x.id) || 0) + 1); } }
  if (MG.b === b && MG.u === u) for (const [id, r] of MG.maps) if (!n.has(id) && r.c) n.set(id, mgKeys(r.m));
  MG.cnt = { u, n };
  return MG.cnt.n;
}
// how many passages the blocks of a commentary are on
const mgKeys = m => new Set(m.map(bl => bl.key)).size;
// The commentaries that no line link ties to this book are placed by their own headings (book_map), and are counted by
// them: the engine is asked for each, a few at a time, once for a book. One that has links anywhere in the book is
// counted by its links alone — a line it is linked to counts once, however many of its words are —, so it is never
// counted twice. `got(id, count)` as each answer comes; true when all came.
/** @param {Reader.Book} f */
async function mgCountsMore(f, b, u, list, got){
  const n = mgCounts(f, b, u); const mine = MG.cnt;
  const key = b.otzLines && b.otzLines.key;
  if (!b.mgTied || b.mgTied.key !== key) { const ids = new Set(); for (const e of b.E) if (!e.h) for (const x of otzLinksFor(f, b, e)) ids.add(x.id); b.mgTied = { key, ids }; }
  await pool(list.filter(k => !n.has(k.id)), 3, async k => {
    if (MG.cnt !== mine) return;
    let c = 0;
    if (!b.mgTied.ids.has(k.id)) { try { const x = mgLight(k.id); c = mgKeys((await mapOntoReady(x, b)).get(u.val) || []); } catch(e) { console.warn('count', e); } }
    n.set(k.id, c); got(k.id, c);
  });
  return MG.cnt === mine;
}
function mgPicker(anchor){
  // (the list opens from the text alone too: the book is the one shown, not the last one seen with its commentaries)
  const f = LIB.files[ST.bookId]; const b = CACHE.get(ST.bookId); if (!f || !b) return;
  const u = b.units[ST.unit]; const corp = corpusOf(f);
  // (the text the book was written on has a row of its own at the head, under its name: it is no commentary of an era)
  const base = baseOf(f);
  const list = mgAll(f, b).filter(k => k !== base);
  const sel = () => new Set(mgSelKids(f, b).map(k => k.id));
  const cnt = mgCounts(f, b, u);
  const groups = MG_ERAS.concat(['עוד']).map(g => /** @type {[string, Reader.Book[]]} */ ([g, list.filter(k => mgEra(k) === g)])).filter(([g, l]) => l.length);
  const back = (S.mgBack || {})[selCorp(f)];
  const cntT = c => c ? 'מפרש ' + c + ' פסוקים או קטעים בפרק הזה' : 'אין לו פירוש על הפרק הזה';
  const row = k => { const c = cnt.has(k.id) ? cnt.get(k.id) : null; return `<label class="mgpr ${c === 0 ? 'zero' : ''}" data-n="${esc(norm(mgLab(k) + ' ' + (k.title || '')))}"><input type="checkbox" name="mgpk" value="${k.id}"><span class="n">${esc(mgLab(k))}</span><span class="c" title="${c == null ? '' : cntT(c)}">${c || ''}</span><button type="button" class="solo" data-solo="${k.id}" title="רק ${esc(mgLab(k))}: שאר המפרשים וההערות יוסתרו, ואפשר לחזור אליהם בלחיצה">רק זה</button></label>`; };
  const p = popAt(anchor, `<div class="mgp">
    ${list.length > 8 ? `<input type="search" class="mgps" placeholder="חיפוש מפרש" aria-label="חיפוש מפרש">` : ''}
    <div class="mgpq"><button data-q="def">ברירת המחדל</button><button data-q="here">כל המפרשים על הפרק</button><button data-q="none">ניקוי</button><button data-q="back" ${back && back.length ? '' : 'hidden'} title="המפרשים שהיו מסומנים לפני \"רק זה\"">חזרה לבחירה שלי</button></div>
    <div class="mgpl">${base ? `<label class="mgpr base" data-n="${esc(norm(mgLab(base)))}" title="הטקסט שעליו נכתב הספר"><input type="checkbox" name="mgpk" value="${base.id}"><span class="n">${esc(mgLab(base))}</span></label>` : ''}${bookHasNotes(b) ? `<label class="mgpr notes" data-n="${esc(norm(mgNotesName(f)))}"><input type="checkbox" name="mgpn" ${mgNotesOn(f, b) ? 'checked' : ''}><span class="n">${mgNotesName(f)}</span></label>` : ''}${groups.map(([g, l]) => `<div class="mgpg">${groups.length > 1 ? `<div class="mgpgh">${esc(g)}</div>` : ''}${l.map(row).join('')}</div>`).join('')}</div>
    <div class="mgpf">המספר: כמה פסוקים או קטעים בפרק הזה הוא מפרש</div>
  </div>`, 'mgpop');
  const sync = () => { const s = sel(); $$('.mgpr:not(.notes) input', p).forEach(c => { c.checked = s.has(+c.value); c.closest('.mgpr').classList.toggle('on', c.checked); }); };
  sync();
  // the ones no link counts come a moment later, each number into its row
  const all = mgCountsMore(f, b, u, list, (id, c) => { const r = $(`.mgpr input[value="${id}"]`, p); if (!r) return; const l = r.closest('.mgpr'), x = $('.c', l); l.classList.toggle('zero', !c); x.textContent = c || ''; x.title = cntT(c); });
  $$('.mgpr.notes input', p).forEach(c => c.onchange = () => mgNotesSet(f, c.checked));
  $$('.mgpr:not(.notes) input', p).forEach(c => c.onchange = () => { mgToggle(LIB.files[+c.value], c.checked, f, b); c.closest('.mgpr').classList.toggle('on', c.checked); });
  $$('[data-q]', p).forEach(bt => bt.onclick = async () => {
    const q = bt.dataset.q;
    if (q === 'here') { bt.disabled = true; const ok = await all; bt.disabled = false; if (!ok || !p.isConnected) return; }
    if (q === 'back') { S.sel[selCorp(f)] = (S.mgBack || {})[selCorp(f)] || []; delete S.mgBack[selCorp(f)]; bt.hidden = true; if ((S.mgNoNotes || {})[corp] === 'solo') { delete S.mgNoNotes[corp]; const n = $('.mgpr.notes input', p); if (n) n.checked = mgNotesOn(f, b); rerender(); } }
    else if (q === 'def') { S.sel[selCorp(f)] = defaultSel(f); baseSet(true); }
    else if (q === 'none') { S.sel[selCorp(f)] = []; baseSet(false); }
    else if (q === 'here') S.sel[selCorp(f)] = list.filter(k => cnt.get(k.id)).map(k => comKey(mgLab(k)));
    save(); sync(); mgAfterPick();
  });
  // only this one: the choice of now is kept, to come back to
  $$('[data-solo]', p).forEach(bt => bt.onclick = ev => {
    ev.preventDefault(); ev.stopPropagation();
    const cur = S.sel[selCorp(f)] || mgSelKids(f, b).map(x => comKey(mgLab(x)));
    S.mgBack = S.mgBack || {}; if (cur.length > 1) S.mgBack[selCorp(f)] = cur;
    S.sel[selCorp(f)] = [comKey(mgLab(LIB.files[+bt.dataset.solo]))];
    // (the book's own notes too: they come back with "חזרה לבחירה שלי")
    S.mgNoNotes = S.mgNoNotes || {}; if (!S.mgNoNotes[corp] && cur.length > 1) S.mgNoNotes[corp] = 'solo';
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
  const m5 = $('.modes5', tools); if (!m5 || !b) return;
  const all = mgAll(f, b); const sel = mgSelKids(f, b); const one = sel.length === 1 ? sel[0] : null;
  const notesOnly = !all.length && bookHasNotes(b);
  // the arrow beside "מפרשים" chooses them, from the text alone too (the owner's wish, Dec 27 2026): what is chosen there
  // is shown at once (mgAfterPick). In the commentaries' own view a click on "מפרשים" opens the list as well
  const bt = $('[data-m5="mg"]', m5), pk = $('#mg2pick', m5);
  const open = e => { e.stopPropagation(); if ($('.mgpop')) closePops(); else mgPicker(pk); };
  if (pk) { $('b', pk).textContent = sel.length || ''; pk.onclick = open; }
  if (!['mg', 'one', 'dbl'].includes(ST.mode)) return;
  if (all.length && bt && pk) { bt.dataset.popkeep = ''; bt.title = 'בחירת המפרשים'; bt.onclick = open; }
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
  if ((MG.onePop && MG.onePop.isConnected) || $('.mgpop')) return;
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
  if (!n && i >= 0 && eshFlowMore(MG.b, d)) return mgStep(d);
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
  const kids = commKids(f).length || (b && mgLinked(f, b).length);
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
      m5.innerHTML = views.map(m => `<button data-m5="${m}" class="${cur === m ? 'on' : ''}" title="${nm(m)[2]}">${ICON(nm(m)[0])}<span>${nm(m)[1]}</span></button>`).join('')
        + (kids ? `<button id="mg2pick" class="mgpk ${cur === 'mg' ? 'on' : ''}" data-popkeep title="בחירת המפרשים" aria-label="בחירת המפרשים"><b></b><span class="car">▾</span></button>` : '');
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
