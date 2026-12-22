/* =====================================================================
   מהדורות של ספר (בקשת הבעלים, דצמבר 2026): אותו ספר בכמה מהדורות מופיע
   ברשימה כספר אחד, ובשורת הניווט שלו בוחרים מהדורה.
   מהדורות הן ספרים באותו שם ובאותה תיקייה שהסדר של הספרייה סימן כך
   (okorder: כלל ספר "edition" → `f.pack.edition` = {name, first}).
   המהדורה שמוצגת: מה שהמשתמש בחר (S.edPick, לפי התיקייה והשם), אחרת
   זו שסומנה first (של אוצריא, לפי בחירת הבעלים), אחרת הראשונה.
   ספר שאינו מוצג נשאר בספרייה: קישורים, חיפוש לפי שם ומפרשים מגיעים אליו.
   ספר של מאגר אחר שלא סומן (ספר של המאגרים הפתוחים, כשמאגר פרטי סימן את
   הספר שלו כמהדורה של אותו ספר באותה תיקייה) מצטרף לקבוצה, בשם המאגר שלו,
   והוא המוצג כברירת מחדל: מאגר פרטי מסמן רק את ספריו שלו.
   ===================================================================== */
const EDS = { n: '', groups: new Map(), in: /** @type {Set<Reader.Book>} */ (new Set()) };
/** @param {Reader.Book} f */
function edKey(f){ return (f.dirs || []).join('/') + '|' + norm(f.title || f.name); }
function edIndex(){
  const n = LIB.files.length + ':' + (LIB.scanN || 0);
  if (EDS.n === n) return EDS.groups;
  EDS.n = n; EDS.groups = new Map();
  // the keys some marked edition has; then every pack book of such a key joins its group, marked or not
  const keys = new Set();
  for (const f of LIB.files) if (f.pack && f.pack.edition) keys.add(edKey(f));
  if (keys.size) for (const f of LIB.files) {
    if (!f.pack) continue;
    const k = edKey(f); if (!keys.has(k)) continue;
    let g = EDS.groups.get(k); if (!g) EDS.groups.set(k, g = []); g.push(f);
  }
  for (const [k, g] of EDS.groups) if (g.length < 2) EDS.groups.delete(k);
  // the books that have another edition: the lists ask about every book of the library, and nearly none has one
  EDS.in = new Set([...EDS.groups.values()].flat());
  return EDS.groups;
}
/** the editions of a book that can be shown now (their pools are shown), the book itself among them; [] = none
    @param {Reader.Book} f */
function edsOf(f){
  if (!f || !f.pack) return [];
  const g = edIndex().get(edKey(f)); if (!g) return [];
  return g.filter(x => x.supported && libShown(x));
}
/** the edition that stands for its group in the lists */
function edShown(g){
  const pick = (S.edPick || {})[edKey(g[0])];
  return g.find(x => x.pack.work === pick) || g.find(x => x.pack.edition && x.pack.edition.first) || g.find(x => !x.pack.edition) || g[0];
}
/** a book that the lists leave out, as another edition of it stands for them
    @param {Reader.Book} f */
function edHidden(f){
  if (!f || !f.pack) return false;
  edIndex(); if (!EDS.in.has(f)) return false;
  const g = edsOf(f); return g.length > 1 && edShown(g) !== f;
}
/** @param {Reader.Book} f */
function edName(f){ return (f.pack && f.pack.edition && f.pack.edition.name) || (f.pack && f.pack.name) || ''; }

// the book's step of the path: after its name, the edition shown, which opens the list of its editions
/** @param {Reader.Book} f */
function edCrumb(f){
  const g = edsOf(f); if (g.length < 2) return;
  const bk = $('#crumbs2 [data-cb]'); if (!bk) return;
  bk.insertAdjacentHTML('afterend', `<span class="crstep cred"><button class="cr" id="crEd" title="מהדורות של הספר (${g.length})">${esc(edName(f))}</button></span>`);
  $('#crEd').onclick = e => edPop(e.currentTarget, f);
}
function edPop(anchor, f){
  const g = edsOf(f);
  const p = crOpen(anchor, `<div class="crhead">מהדורות</div>` + g.map((x, i) => `<button class="crit ${x === f ? 'on' : ''}" data-e="${i}">${ICON('book')}<span>${esc(edName(x))}</span>${x.pack.name && x.pack.name !== edName(x) ? `<small>${esc(x.pack.name)}</small>` : ''}</button>`).join(''));
  $$('[data-e]', p).forEach(b => b.onclick = () => {
    crClose();
    const x = g[+b.dataset.e]; if (x === f) return;
    // the choice is kept: the list shows this edition from now on
    S.edPick = Object.assign({}, S.edPick, { [edKey(x)]: x.pack.work }); save();
    ST.hl = null;
    go(place({ p: x.path, k: null, l: null }));
    drawTree();
  });
}
