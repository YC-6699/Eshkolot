/* =====================================================================
   הספרים שבתיקיות של המשתמש – בתוך המאגרים של הספרייה עצמה.
   כשיש חבילות ספרים, המאגרים הראשיים הם של הספרייה (מקרא, משנה, … ספרות עזר,
   בשמות ובסדר שקבע בעל הספרייה בסידור המאגר). ספר מתיקייה של המשתמש, שהחלוקה
   הישנה והקבועה (CAT_RULES) הייתה שמה אותו במאגר בשם ישן ("קבלה וחסידות",
   "מדרשי אגדה" …), נכנס לאותו מאגר ראשי של הספרייה, ומוצג בתוכו בתיקייה
   "מהתיקיות שלך". שיוך שהמשתמש עצמו קבע (S.catMap) נשאר כמו שהוא.
   הקבצים במחשב לא זזים.
   ===================================================================== */
const OWN_LABEL = 'מהתיקיות שלך';
// the rows of a folder of the side panel's tree, and of its open folders inside it
const libTreeHtml = key => {
  const k = libKids(key);
  let x = '';
  for (const d of k.dirs) { const o = openDirs.has(d.key); x += `<div class="tn dir ${o ? 'open' : ''}" data-dir="${esc(d.key)}">${esc(d.label)} <span class="badge">${lxCount(d.key)}</span></div>`; if (o) x += `<div class="kids">${libTreeHtml(d.key)}</div>`; }
  return x + k.files.map(f => fileNode(f)).join('');
};
// the old fixed sections → the library's sections (a name that the library does not have stays as it was)
const OWN_MAP = {
  'מקרא': 'מקרא', 'מפרשי המקרא': 'מקרא', 'תרגומים': 'מקרא',
  'משנה': 'משנה', 'תוספתא': 'תוספתא',
  'מדרשי הלכה': 'מדרשים', 'מדרשי אגדה': 'מדרשים',
  'תלמוד בבלי': 'תלמוד בבלי', 'תלמוד ירושלמי': 'תלמוד ירושלמי',
  'מפרשי התלמוד': f => /ירושלמי/.test(f.path) ? 'תלמוד ירושלמי' : 'תלמוד בבלי',
  'ספרות הגאונים': 'הלכה', 'הלכה': 'הלכה', 'שו״ת': 'שו״ת',
  'מחשבה ומוסר': f => /מוסר/.test(f.path) ? 'מוסר' : 'מחשבת ישראל',
  'קבלה וחסידות': f => /חסידות|חסידי/.test(f.path) ? 'חסידות' : 'קבלה',
  'תפילה ופיוט': f => OWN.tops().has('סדר התפילה ופיוטים') ? 'סדר התפילה ופיוטים' : 'סדר התפילה',
  'בית שני': 'ספרות עזר', 'ערבית־יהודית': 'ספרות עזר', 'מילונים ודקדוק': 'ספרות עזר',
  'תעודות, איגרות והיסטוריה': 'ספרות עזר', 'ספרות יפה ושירה': 'ספרות עזר', 'ספרות מחקר': 'ספרות עזר',
};
const OWN = {
  of: null, set: null,
  // the library's top sections (the packs' top categories), by name → their key in the tree
  tops(){
    if (!PACKS.dirOrd) return new Map();
    if (OWN.of !== PACKS.dirOrd) { OWN.of = PACKS.dirOrd; OWN.set = new Map([...PACKS.dirOrd.keys()].filter(k => k.split('/').length === 2).map(k => [k.split('/')[1], k])); }
    return OWN.set;
  },
  // a section that holds both pack books and books of the user's folders
  merged(c){ return OWN.tops().has(c) && ownBooks().some(f => f.supported && categoryOf(f) === c); },
};
// the tree: the user's books of a section that the library has are drawn inside it, as one folder (drawCatTree, 32-al-hatorah-order.js)
function catTreeOwn(){
  const tops = OWN.tops();
  if (!tops.size) return catTreePacks();
  // the sections that are merged into the library's are not drawn again below it
  const all = LIB.files;
  LIB.files = all.map(f => (!f.pack && f.supported && tops.has(categoryOf(f))) ? Object.assign(Object.create(Object.getPrototypeOf(f)), f, { supported: false }) : f);
  try { catTreePacks(); } finally { LIB.files = all; }
  for (const [c, key] of tops) {
    if (!OWN.merged(c)) continue;
    const row = [...$$('#tree .tn.dir.cat')].find(r => r.dataset.dir === key); if (!row) continue;
    const own = 'cat:' + c, o = openDirs.has(own);
    const badge = row.querySelector('.badge'); if (badge) badge.textContent = (+badge.textContent || 0) + lxCount(own);
    if (!openDirs.has(key)) continue;
    const kids = row.nextElementSibling;
    if (kids && kids.classList.contains('kids')) kids.insertAdjacentHTML('beforeend', `<div class="tn dir ${o ? 'open' : ''}" data-dir="${esc(own)}">${OWN_LABEL} <span class="badge">${lxCount(own)}</span></div>${o ? `<div class="kids">${libTreeHtml(own)}</div>` : ''}`);
  }
}

// the list's steps (side panel, expanded library, breadcrumb): the same (libKids, 50-frame.js)
function libKidsOwn(key){
  const tops = OWN.tops();
  const r = libKidsRaw(key);
  if (!tops.size || (S.treeMode || 'cat') !== 'cat') return r;
  if (!key) return { dirs: r.dirs.filter(d => !(d.key.startsWith('cat:') && tops.has(d.key.slice(4)))), files: r.files };
  const c = [...tops].find(([, k]) => k === key);
  if (c && OWN.merged(c[0])) return { dirs: r.dirs.concat([{ label: OWN_LABEL, key: 'cat:' + c[0] }]), files: r.files };
  return r;
}
// the steps of a book's place in the list: [{label, key}] (the keys of openDirs: 'cat:…' or a folder path)
/** @param {Reader.Book} f */
function libTrail(f){
  const r = libTrailRaw(f);
  if (!f || f.pack || (S.treeMode || 'cat') !== 'cat') return r;
  const c = categoryOf(f), key = OWN.tops().get(c);
  if (!key || !r.length || r[0].key !== 'cat:' + c) return r;
  return [{ label: c, key }, { label: OWN_LABEL, key: 'cat:' + c }].concat(r.slice(1));
}
