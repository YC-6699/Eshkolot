/* =====================================================================
   תצוגת הספרים, השלמות (settings ← תצוגת הספרים, 39-settings.js):
   - a size of the letters for each book apart (S.bookZoom; S.bookFs = { book path: the difference from the general size })
   - punctuation marks, shown or hidden in the text (S.punct; hidden only when false)
   ===================================================================== */

/* ---------- a size for each book: + and − inside a book change that book only ---------- */
const bookFsOf = () => { const f = S.bookZoom && ST.bookId != null && LIB.files[ST.bookId]; return (f && S.bookFs && S.bookFs[f.path]) || 0; };
const bookCfsOf = () => { const f = S.bookZoom && ST.bookId != null && LIB.files[ST.bookId]; return f && S.bookCfs ? S.bookCfs[f.path] : undefined; };
/** The tab shown. Each tab has its own size of letters (the owner's rule, Dec 28 2026: a zoom in one tab never changes
    another): what is changed inside a tab — the pinch, Ctrl + the wheel, + and − — is the tab's (`Tab.fs`, `Tab.cfs`),
    and the settings' size is where a tab begins.
    @returns {Reader.Tab | undefined} */
function tabFsOf(){ return S.tabs ? S.tabs[S.tabIdx] : undefined; }
/** The general size was changed (the settings): every tab goes back to it. (`ST.genFs` and no constant here: `applySettings` runs while the page still loads.) */
function tabFsGeneral(){
  const now = S.fs + '/' + S.cfs, was = ST.genFs;
  ST.genFs = now;
  if (was && was !== now) (S.tabs || []).forEach(t => { delete t.fs; delete t.cfs; });
}
function bookFsApply(){
  const d = bookFsOf(), r = document.documentElement.style, t = S.bookZoom ? undefined : tabFsOf();   // (with a size for each book, the book's own)
  r.setProperty('--fs', Math.max(12, Math.min(44, t && t.fs ? t.fs : S.fs + d)) + 'px');
  // (the commentaries follow the text's size, unless their own size was changed in this book: 87-text-zoom.ts)
  r.setProperty('--cfs', Math.max(11, Math.min(34, t && t.cfs ? t.cfs : S.cfs + (bookCfsOf() ?? d * 0.75))) + 'px');
}
{
  const step = (d, all) => function(){
    const f = ST.bookId != null && LIB.files[ST.bookId], t = tabFsOf();
    if (ST.mode === 'pdf' && $('.pdfv')) return all.call(this);
    if (!f) return;   // (no book in this tab: nothing would be seen, and a change of the general size sends every tab back to it)
    if (!S.bookZoom) {
      // this tab alone
      if (!t) return all.call(this);
      const cs = getComputedStyle(document.documentElement);
      t.fs = Math.max(12, Math.min(44, (parseFloat(cs.getPropertyValue('--fs')) || S.fs) + d));
      t.cfs = Math.max(11, Math.min(34, (parseFloat(cs.getPropertyValue('--cfs')) || S.cfs) + d * 0.75));
      save(); bookFsApply(); mgSizeSoon();
      return;
    }
    if (t) { delete t.fs; delete t.cfs; }
    S.bookFs = S.bookFs || {};
    const n = Math.max(12 - S.fs, Math.min(44 - S.fs, (S.bookFs[f.path] || 0) + d));
    const c = bookCfsOf(); if (c != null && S.bookCfs) S.bookCfs[f.path] = Math.max(11 - S.cfs, Math.min(34 - S.cfs, c + d * 0.75));
    if (n) S.bookFs[f.path] = n; else delete S.bookFs[f.path];
    save(); bookFsApply(); mgSizeSoon();
  };
  $('#bZoomIn').onclick = step(2, $('#bZoomIn').onclick); $('#bZoomOut').onclick = step(-2, $('#bZoomOut').onclick);
}
/** The rows of the setting, inside "גופן הספרים"'s group.
    @returns {Reader.Row[]} */
function bookFsRows(){
  const n = () => new Set([...Object.keys(S.bookFs || {}), ...Object.keys(S.bookCfs || {})]).size;
  return [Object.assign(sw('bookZoom', 'גודל כתב נפרד לכל ספר', 'הגדלה והקטנה בתוך ספר (+ ו־−) נשמרות לאותו ספר בלבד.'), { kw: 'גודל גופן לפי ספר התאמות', sub: () => [
    act('איפוס הגדלים שנשמרו', '', 'איפוס', async () => {
      if (!n()) return;
      if (!await okConfirm('להחזיר את כל הספרים לגודל הכתב הכללי?', { ok: 'איפוס' })) return;
      S.bookFs = {}; S.bookCfs = {}; save(); applySettings(); setRedraw();
    }, { val: () => n() ? `נשמר ל־${n()} ספרים` : 'לא נשמר לאף ספר' }),
  ] })];
}

/* ---------- punctuation: taken out of the text shown, never out of the book ---------- */
const PUNCT_TPL = document.createElement('template');
// the text render (01-core.js) made, without its punctuation marks
function punctStrip(h){
  if (!/[.,:;?!]/.test(h)) return h;
  const T = PUNCT_TPL; T.innerHTML = h;
  const tw = document.createTreeWalker(T.content, NodeFilter.SHOW_TEXT); const nodes = []; while (tw.nextNode()) nodes.push(tw.currentNode);
  for (const n of nodes) {
    // links (a reference keeps its own comma), headings and the marks of notes stay as they are
    const p = n.parentElement; if (p && p.closest('a,h1,h2,h3,h4,h5,h6,sup,.vn,.mnote')) continue;
    const v = n.nodeValue.replace(/[.,:;?!]/g, ''); if (v !== n.nodeValue) n.nodeValue = v;
  }
  return T.innerHTML;
}
