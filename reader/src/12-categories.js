/* =====================================================================
   מאגרים (קטגוריות) – חלוקה פנימית בלי להזיז קבצים
   ===================================================================== */
const CAT_DEFAULT = ['מכון תורת הגאונים','מקרא','מפרשי המקרא','תרגומים','משנה','תוספתא','מדרשי הלכה','תלמוד בבלי','תלמוד ירושלמי','מפרשי התלמוד','מדרשי אגדה','ספרות הגאונים','הלכה','שו״ת','מחשבה ומוסר','קבלה וחסידות','תפילה ופיוט','בית שני','ערבית־יהודית','מילונים ודקדוק','תעודות, איגרות והיסטוריה','ספרות יפה ושירה','ספרות מחקר','כללי'];
const CAT_RULES = [
  [/ערבית[ ־-]?יהודית|Peirush HaMishnah|פיהמ"?ש|מקור הערבי/, 'ערבית־יהודית'],
  [/מחקר|מחקרים|מבואות|מאמרים|אסופת מאמרים|עיון וחקר|הוראות שימוש|כתבי עת/, 'ספרות מחקר'],
  [/גאונים|(^|\s)גאון(?!\S)|ספרות הגאונים|אוצר הגאונים|תורת הגאונים/, 'ספרות הגאונים'],
  [/מילון|מילונים|דקדוק|^ערוך|הערוך|ערוך השלם|שרשים|השרשים|מחברת|אנציקלופדי|לקסיקון|מסורה|ספרות עזר/, 'מילונים ודקדוק'],
  [/^תרגום|תרגומים|דתרגום|פשיטתא|אונקלוס|השבעים|השומרוני|תפסיר/, 'תרגומים'],
  [/מפרשי הש״ס|מפרשי הש"ס|מפרשי התלמוד|תלמוד\/(בבלי|ירושלמי)\/(ראשונים|אחרונים|מחברי)|^ריף$|ראשונים על התלמוד|אחרונים על התלמוד/, 'מפרשי התלמוד'],
  [/תלמוד ירושלמי|^ירושלמי$|^ירושלמי /, 'תלמוד ירושלמי'],
  [/תלמוד בבלי|^בבלי$|^בבלי |מסכתות קטנות|^תלמוד$|תלמודים/, 'תלמוד בבלי'],
  [/מפרשי המקרא|פרשני על|מפרשי התנ|תנך\/(ראשונים|אחרונים|מחברי זמננו)|תנ״ך\/(ראשונים|אחרונים)/, 'מפרשי המקרא'],
  [/^תנ״ך$|^תנך$|^תנ"ך$|^תורה$|^נביאים$|^כתובים$|^מקרא$|^חמשה חומשי תורה$/, 'מקרא'],
  [/תוספתא/, 'תוספתא'],
  [/^משנה$|משנה ותוספתא|^משניות|^משנה (?!תורה)/, 'משנה'],
  [/מדרשי הלכה|מכילתא|(^| )ספרא( |$)|^ספרי( |$)/, 'מדרשי הלכה'],
  [/מדרש|מדרשים|אגדה|ילקוט/, 'מדרשי אגדה'],
  [/שאלות ותשובות|^שות$|שו"ת|שו״ת|תשובות/, 'שו״ת'],
  [/הלכה|רמב״ם, טור|רמב"ם|משנה תורה|שולחן ערוך|ספרי מצוות|^טור|פוסקים/, 'הלכה'],
  [/קבלה|זהר|זוהר|חסידות|בעל הסולם/, 'קבלה וחסידות'],
  [/מחשבה|מחשבת ישראל|מוסר|פילוסופיה/, 'מחשבה ומוסר'],
  [/תפילה|סידור|סדר התפילה|פיוט|הגדה|שירת ספרד/, 'תפילה ופיוט'],
  [/בית שני|קומראן|פילון|יוספוס|יוסף בן מתתיהו|ספרים חיצונים|מגילות מדבר|מגילות קומראן|מגילות ים המלח/, 'בית שני'],
  [/איגרות|אגרות|תעודות|שטרות|אפיגרפיה|היסטוריה|זכרונות|מכתבים/, 'תעודות, איגרות והיסטוריה'],
  [/ספרות יפה|שירה|פרוזה|מחזות|משלים|בן־יהודה|פרויקט בן/, 'ספרות יפה ושירה'],
];
/** @returns {Reader.Cat[]} the old fixed sections, in the user's order */
function catOrder(){ const list = (S.cats && S.cats.length) ? S.cats.slice() : CAT_DEFAULT.map(n => ({ name: n })); for (const n of CAT_DEFAULT) if (!list.some(c => c.name === n)) list.push({ name: n }); for (const n of Object.values(S.catMap || {})) if (!list.some(c => c.name === n)) list.push({ name: n }); return list; }
/** the top section of a book: a pack's book where its pack puts it; with packs installed, a book the user added in
    "ספרים שהוספתי" (61-own-sections.js); else by the user's own choice (S.catMap) or the old fixed sections (catByRules),
    and from there into the library's own section when the installed packs have it
    @param {Reader.Book} f */
function categoryOf(f){
  const c = f.packCat ? (f._cat = f.packCat) : f._cat || (f._cat = catByRules(f));
  if (f.pack || f.dirs[0] === MACHON) return c;
  const tops = OWN.tops();
  // with book packs, every book the user added is in one top folder of its own (61-own-sections.js)
  if (tops.size && mineBook(f)) return MINE_CAT;
  if (!tops.size || tops.has(c)) return c;
  // the user's own choice stays
  for (const p in S.catMap || {}) if (f.path === p || f.path.startsWith(p + '/')) return c;
  let to = OWN_MAP[c]; if (typeof to === 'function') to = to(f);
  return (f._cat = to && tops.has(to) ? to : c);
}
/** @param {Reader.Book} f */
function catByRules(f){
  if (f.dirs[0] === MACHON) return MACHON; // the institute folder keeps its own order
  const rules = S.catMap || {};
  // user assignments: the longest matching path prefix wins
  let best = null, bl = -1;
  for (const p in rules) if ((f.path === p || f.path.startsWith(p + '/')) && p.length > bl) { best = rules[p]; bl = p.length; }
  if (best) return best;
  if (f.coll && TANAKH_N.has(norm(f.name)) && f.role == null) return 'מקרא';
  if (f.role === 'trans') return 'תרגומים';
  const segs = f.dirs.slice(1).concat([f.title]);
  for (let i = segs.length - 1; i >= 0; i--) for (const [re, c] of CAT_RULES) if (re.test(segs[i])) return c;
  if (TANAKH_N.has(norm(f.name)) && f.role == null) return 'מקרא';
  return 'כללי';
}
function resetCats(){ for (const f of LIB.files) delete f._cat; }
function assignCategory(path){
  if (path === PACKS.root || path.startsWith(PACKS.root + '/')) { toast('מקומם של ספרי החבילות נקבע בסידור המאגר'); return; }
  const cats = catOrder().map(c => c.name);
  const cur = (S.catMap || {})[path];
  const body = openPanel('שיוך למאגר', `<div class="notice">${esc(path)}</div><div class="row"><select id="catSel" style="flex:1">${cats.map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div><div class="row"><input id="catNew" placeholder="או מאגר חדש…" style="flex:1"></div><div class="row"><button class="pbtn pri" id="catOk">שמירה</button>${cur ? '<button class="pbtn" id="catAuto">חזרה לשיוך האוטומטי</button>' : ''}</div>`);
  $('#catOk').onclick = () => { const nw = $('#catNew').value.trim(); const c = nw || $('#catSel').value; S.catMap = S.catMap || {}; S.catMap[path] = c; if (nw) { S.cats = catOrder(); if (!S.cats.some(x => x.name === nw)) S.cats.push({ name: nw }); } save(); resetCats(); drawTree(); closePanel(); toast('שויך ל"' + c + '"'); };
  if ($('#catAuto')) $('#catAuto').onclick = () => { delete S.catMap[path]; save(); resetCats(); drawTree(); closePanel(); };
}
