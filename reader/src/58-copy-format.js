/* =====================================================================
   צורת ההעתקה: המקור (citeText), בדומה ל"מבנה כותרות" של בר אילן: לכל
   מאגר (תנ״ך, משנה, תוספתא, ירושלמי, בבלי, רמב״ם, טור, שולחן ערוך) מבנה
   משלו – שם המאגר, המילה "מסכת"/"הלכות", שם מלא או מקוצר, המילים פרק/דף/
   סימן, צורת המספרים (טו, ט״ו, פט״ו, 15), המפריד וצורת המספר השני, או
   תבנית חופשית עם קודים (%א, %ב…) כמו בבר אילן; ובכלל ההעתקות: מקום המקור,
   שורות בינו לבין הטקסט, סימן הפתיחה והסגירה וצורת הגרשיים.
   ניקוי הטקסט המועתק (ניקוד, טעמים, אותיות ציון, פיסוק בתלמוד, פסוקים),
   ומדור ההגדרות "העתקה" עם דפי המשנה שלו.  תפריט ההקשר (56-context.js) קורא לכאן.
   ===================================================================== */
const COPY_DEF = { nik: true, tea: true, letters: true, tpunct: false, join: true, vnum: false };
S.copyOpt = Object.assign({}, COPY_DEF, S.copyOpt || {});

/* ---------- the forms of every base text ---------- */
// one corpus: id, name, its fields ([key, label, options [[value, label]]]), the default, the codes of the free form, two examples
const CF_NUM = [['plain', 'ט, כא'], ['gersh', 'ט\', כ"א'], ['abbr', '%L"ט, %Lכ"א'], ['num', '9, 21']];
const CF_SEP = w => [['word', w], ['comma', 'פסיק'], ['colon', 'נקודתיים'], ['space', 'בלי מפריד']];
const CF_MAS = [['full', 'מסכת סוכה'], ['short', 'מס\' סוכה'], ['none', 'סוכה']];
const CF_NAME = (a, b) => [['full', a], ['short', b]];
const CF_WORD = w => [['word', w + ' ז'], ['none', 'ז']];
const CF = {
  tanakh: { name: 'תנ"ך', ex: [['שמואל א', 17, [9]], ['תהלים', 119, [105, 106]]],
    fields: [['name', 'שם הספר', CF_NAME('שמואל ב', 'ש"ב')], ['word', 'המילה "פרק"', CF_WORD('פרק')], ['n1', 'מספר הפרק', CF_NUM, 'פ'], ['sep', 'בין פרק לפסוק', CF_SEP('פסוק')], ['n2', 'מספר הפסוק', CF_NUM, 'פ']],
    def: { name: 'full', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    codes: [['א', 'שם הספר (רגיל)'], ['ב', 'שם הספר (מקוצר)'], ['ג', 'מספר הפרק (טו)'], ['ד', 'מספר הפרק (ט"ו)'], ['ה', 'מספר הפרק (פט"ו)'], ['ו', 'מספר הפרק (15)'], ['ז', 'מספר הפסוק (טו)'], ['ח', 'מספר הפסוק (ט"ו)'], ['ט', 'מספר הפסוק (פט"ו)'], ['י', 'מספר הפסוק (15)']],
    presets: [{}, { name: 'short' }, { n1: 'gersh', n2: 'gersh' }, { name: 'short', n1: 'gersh', n2: 'gersh' }, { word: 'word', sep: 'word' }, { sep: 'colon' }, { name: 'short', sep: 'colon' }, { n1: 'num', n2: 'num', sep: 'colon' }] },
  'משנה': { name: 'משנה', ex: [['מעשר שני', 3, [3]], ['כלים', 17, [9]]],
    fields: [['corp', 'שם המאגר', [['full', 'משנה'], ['none', 'בלי שם המאגר']]], ['mas', 'המילה "מסכת"', CF_MAS], ['name', 'שם המסכת', CF_NAME('בבא קמא', 'ב"ק')], ['word', 'המילה "פרק"', CF_WORD('פרק')], ['n1', 'מספר הפרק', CF_NUM, 'פ'], ['sep', 'בין פרק למשנה', CF_SEP('משנה')], ['n2', 'מספר המשנה', CF_NUM, 'מ']],
    def: { corp: 'full', mas: 'none', name: 'full', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    presets: [{}, { corp: 'full', mas: 'full', word: 'word', sep: 'word' }, { corp: 'none', name: 'short' }, { corp: 'none', n1: 'gersh', n2: 'gersh' }, { corp: 'none', name: 'short', sep: 'colon' }, { corp: 'none', n1: 'abbr', n2: 'abbr', sep: 'space' }] },
  'תוספתא': { name: 'תוספתא', ex: [['ביצה', 3, [3]], ['כלים בבא מציעא', 11, [9]]],
    fields: [['corp', 'שם המאגר', [['full', 'תוספתא'], ['none', 'בלי שם המאגר']]], ['mas', 'המילה "מסכת"', CF_MAS], ['name', 'שם המסכת', CF_NAME('בבא קמא', 'ב"ק')], ['word', 'המילה "פרק"', CF_WORD('פרק')], ['n1', 'מספר הפרק', CF_NUM, 'פ'], ['sep', 'בין פרק להלכה', CF_SEP('הלכה')], ['n2', 'מספר ההלכה', CF_NUM, 'ה']],
    def: { corp: 'full', mas: 'none', name: 'full', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    presets: [{}, { mas: 'full', word: 'word', sep: 'word' }, { name: 'short' }, { n1: 'gersh', n2: 'gersh' }, { sep: 'colon' }, { n1: 'abbr', n2: 'abbr', sep: 'space' }] },
  'ירושלמי': { name: 'תלמוד ירושלמי', ex: [['ברכות', 1, [1]], ['בבא קמא', 3, [4]]],
    fields: [['corp', 'שם המאגר', [['full', 'תלמוד ירושלמי'], ['short', 'ירושלמי'], ['none', 'בלי שם המאגר']]], ['mas', 'המילה "מסכת"', CF_MAS], ['name', 'שם המסכת', CF_NAME('בבא קמא', 'ב"ק')], ['word', 'המילה "פרק"', CF_WORD('פרק')], ['n1', 'מספר הפרק', CF_NUM, 'פ'], ['sep', 'בין פרק להלכה', CF_SEP('הלכה')], ['n2', 'מספר ההלכה', CF_NUM, 'ה']],
    def: { corp: 'short', mas: 'none', name: 'full', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    presets: [{}, { corp: 'full', mas: 'full', word: 'word', sep: 'word' }, { name: 'short' }, { n1: 'gersh', n2: 'gersh' }, { sep: 'colon' }, { n1: 'abbr', n2: 'abbr', sep: 'space' }] },
  'בבלי': { name: 'תלמוד בבלי', ex: [['ראש השנה', 46, null], ['ברכות', 19, null]],
    fields: [['corp', 'שם המאגר', [['full', 'תלמוד בבלי'], ['short', 'בבלי'], ['none', 'בלי שם המאגר']]], ['mas', 'המילה "מסכת"', CF_MAS], ['name', 'שם המסכת', CF_NAME('בבא קמא', 'ב"ק')], ['word', 'המילה "דף"', CF_WORD('דף')], ['n1', 'מספר הדף', CF_NUM, 'ד'], ['sep', 'בין דף לעמוד', CF_SEP('עמוד')], ['amud', 'העמוד', [['a', 'א'], ['ag', 'א\''], ['ea', 'ע"א'], ['dot', 'נקודה ונקודתיים'], ['num', '1, 2']]]],
    def: { corp: 'short', mas: 'none', name: 'full', word: 'none', n1: 'plain', sep: 'space', amud: 'dot' },
    codes: [['א', 'שם המסכת (רגיל)'], ['ב', 'שם המסכת (מקוצר)'], ['ג', 'מספר הדף (טו)'], ['ד', 'מספר הדף (ט"ו)'], ['ה', 'מספר הדף (דט"ו)'], ['ו', 'מספר הדף (15)'], ['ז', 'העמוד באותיות (א, ב)'], ['ח', 'העמוד בנקודה ונקודתיים'], ['ט', 'העמוד במספר (1, 2)']],
    presets: [{}, { corp: 'full', mas: 'full', word: 'word', sep: 'word', amud: 'a' }, { corp: 'none' }, { corp: 'none', name: 'short' }, { corp: 'none', amud: 'ea' }, { corp: 'none', n1: 'gersh', amud: 'ea' }, { corp: 'none', sep: 'comma', amud: 'a' }, { corp: 'none', sep: 'colon', amud: 'a' }, { corp: 'none', n1: 'abbr', amud: 'ea' }] },
  rambam: { name: 'משנה תורה לרמב"ם', ex: [['הלכות שמיטה ויובל', 12, [9]], ['הלכות חמץ ומצה', 2, [13]]],
    fields: [['corp', 'שם הספר', [['full', 'רמב"ם'], ['mt', 'משנה תורה'], ['none', 'בלי']]], ['hil', 'המילה "הלכות"', [['full', 'הלכות תשובה'], ['short', 'הל\' תשובה'], ['none', 'תשובה']]], ['name', 'שם ההלכות', CF_NAME('מאכלות אסורות', 'מא"א')], ['word', 'המילה "פרק"', CF_WORD('פרק')], ['n1', 'מספר הפרק', CF_NUM, 'פ'], ['sep', 'בין פרק להלכה', CF_SEP('הלכה')], ['n2', 'מספר ההלכה', CF_NUM, 'ה']],
    def: { corp: 'full', hil: 'full', name: 'full', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    presets: [{}, { word: 'word', sep: 'word' }, { hil: 'short' }, { hil: 'none' }, { n1: 'gersh', n2: 'gersh' }, { sep: 'colon' }, { hil: 'none', sep: 'colon' }, { n1: 'abbr', n2: 'abbr', sep: 'space' }] },
  tur: { name: 'טור', ex: [['אורח חיים', 3, [12]], ['חושן משפט', 17, [8]]],
    fields: [['corp', 'שם הספר', [['full', 'טור'], ['long', 'ארבעה טורים'], ['none', 'בלי']]], ['part', 'שם החלק', CF_NAME('אורח חיים', 'או"ח')], ['grp', 'שם קבוצת הסימנים', [['with', 'הלכות תפילה'], ['none', 'בלי שם ההלכות']]], ['word', 'המילה "סימן"', [['word', 'סימן ז'], ['short', 'סי\' ז'], ['none', 'ז']]], ['n1', 'מספר הסימן', CF_NUM, 'ס'], ['sep', 'בין סימן לסעיף', CF_SEP('סעיף')], ['n2', 'מספר הסעיף', CF_NUM, 'ס']],
    def: { corp: 'full', part: 'full', grp: 'none', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    codes: [['א', 'שם החלק (רגיל)'], ['ב', 'שם החלק (מקוצר)'], ['ג', 'שם קבוצת הסימנים'], ['ד', 'מספר הסימן (טו)'], ['ה', 'מספר הסימן (ט"ו)'], ['ו', 'מספר הסימן (סט"ו)'], ['ז', 'מספר הסימן (15)'], ['ח', 'מספר הסעיף (טו)'], ['ט', 'מספר הסעיף (ט"ו)'], ['י', 'מספר הסעיף (סט"ו)'], ['כ', 'מספר הסעיף (15)']],
    presets: [{}, { word: 'word', sep: 'word' }, { part: 'short' }, { grp: 'with', word: 'word', sep: 'word' }, { n1: 'gersh', n2: 'gersh' }, { part: 'short', sep: 'colon' }] },
  sa: { name: 'שולחן ערוך', ex: [['אורח חיים', 3, [12]], ['חושן משפט', 17, [8]]],
    fields: [['corp', 'שם המאגר', [['full', 'שולחן ערוך'], ['short', 'שו"ע'], ['none', 'בלי שם המאגר']]], ['part', 'שם החלק', CF_NAME('אורח חיים', 'או"ח')], ['grp', 'שם קבוצת הסימנים', [['with', 'הלכות תפילה'], ['none', 'בלי שם ההלכות']]], ['word', 'המילה "סימן"', [['word', 'סימן ז'], ['short', 'סי\' ז'], ['none', 'ז']]], ['n1', 'מספר הסימן', CF_NUM, 'ס'], ['sep', 'בין סימן לסעיף', CF_SEP('סעיף')], ['n2', 'מספר הסעיף', CF_NUM, 'ס']],
    def: { corp: 'full', part: 'full', grp: 'none', word: 'none', n1: 'plain', sep: 'comma', n2: 'plain' },
    presets: [{}, { word: 'word', sep: 'word' }, { grp: 'with', word: 'word', sep: 'word' }, { corp: 'short', part: 'short' }, { corp: 'short', part: 'short', n1: 'gersh', n2: 'gersh' }, { corp: 'none', part: 'short' }, { corp: 'short', part: 'short', sep: 'colon' }, { corp: 'none', part: 'short', word: 'short', n1: 'gersh', sep: 'comma', n2: 'abbr' }] },
};
// the codes of the corpora that number two levels with names (the same as the Mishna's in Bar-Ilan)
for (const [c, w] of [['משנה', 'המשנה'], ['תוספתא', 'ההלכה'], ['ירושלמי', 'ההלכה'], ['rambam', 'ההלכה']]) CF[c].codes = [['א', c === 'rambam' ? 'שם ההלכות (רגיל)' : 'שם המסכת (רגיל)'], ['ב', c === 'rambam' ? 'שם ההלכות (מקוצר)' : 'שם המסכת (מקוצר)'], ['ג', 'מספר הפרק (טו)'], ['ד', 'מספר הפרק (ט"ו)'], ['ה', 'מספר הפרק (פט"ו)'], ['ו', 'מספר הפרק (15)'], ['ז', `מספר ${w} (טו)`], ['ח', `מספר ${w} (ט"ו)`], ['ט', `מספר ${w} (${c === 'משנה' ? 'מ' : 'ה'}ט"ו)`], ['י', `מספר ${w} (15)`]];
CF.sa.codes = CF.tur.codes;
const CF_ORDER = ['tanakh', 'משנה', 'תוספתא', 'ירושלמי', 'בבלי', 'rambam', 'tur', 'sa'];

/* ---------- the settings, and those of older versions ---------- */
const CITE_DEF = { pos: 'after', lines: 0, open: '(', close: ')', q: 'ascii' };
{
  const old = S.cite || {}, had = S.cite && !S.cite.v2;
  S.cite = Object.assign({}, CITE_DEF, old);
  if (had) {   // the one form for all of an older version: carried into each corpus
    if ('br' in old) { S.cite.open = old.br === '[]' ? '[' : old.br === '()' ? '(' : ''; S.cite.close = old.br === '[]' ? ']' : old.br === '()' ? ')' : ''; }
    if (old.pos === 'below') { S.cite.pos = 'after'; S.cite.lines = 1; }
    const nf = old.gersh ? 'gersh' : 'plain', sp = old.word ? 'word' : old.sep === ':' ? 'colon' : old.sep === ' ' ? 'space' : 'comma';
    S.citeF = {};
    for (const c of CF_ORDER) {
      const o = Object.assign({}, CF[c].def);
      if (old.name === 'short') { if ('name' in o) o.name = 'short'; if ('part' in o) o.part = 'short'; if (c === 'sa') o.corp = 'short'; if (c === 'rambam') o.hil = 'short'; if (c === 'בבלי') o.corp = 'none'; }
      if (old.word) o.word = 'word';
      o.n1 = nf; if ('n2' in o) o.n2 = nf;
      o.sep = sp;
      if (c === 'בבלי') { if (old.word) { o.sep = 'word'; o.amud = 'a'; } else if (old.daf === 'amud') { o.sep = 'space'; o.amud = 'ea'; } else { o.sep = 'space'; o.amud = 'dot'; o.n1 = 'plain'; } }
      S.citeF[c] = o;
    }
    for (const k of ['br', 'name', 'word', 'gersh', 'sep', 'daf']) delete S.cite[k];
  }
  S.cite.v2 = true;
  // Dec 2026 (the owner's rule): the marks are the plain " and ' everywhere; the marks ״ ׳ in a copy only when chosen anew
  if (!S.cite.v3) { S.cite.q = 'ascii'; S.cite.v3 = true; }
  if (!S.citeF || typeof S.citeF !== 'object') S.citeF = {};
  for (const c of CF_ORDER) S.citeF[c] = Object.assign({}, CF[c].def, { custom: false, tpl: '' }, S.citeF[c] || {});
}

/* ---------- names, short names and numbers ---------- */
const SHORT_NAMES = { 'בראשית': 'בר\'', 'שמות': 'שמ\'', 'ויקרא': 'ויק\'', 'במדבר': 'במ\'', 'דברים': 'דב\'', 'יהושע': 'יהו\'', 'שופטים': 'שופ\'', 'שמואל א': 'ש"א', 'שמואל ב': 'ש"ב', 'מלכים א': 'מ"א', 'מלכים ב': 'מ"ב', 'ישעיהו': 'יש\'', 'ירמיהו': 'יר\'', 'יחזקאל': 'יח\'', 'תהלים': 'תה\'', 'משלי': 'מש\'', 'איוב': 'איוב', 'שיר השירים': 'שה"ש', 'קהלת': 'קה\'', 'דברי הימים א': 'דה"א', 'דברי הימים ב': 'דה"ב', 'אורח חיים': 'או"ח', 'יורה דעה': 'יו"ד', 'אבן העזר': 'אה"ע', 'חושן משפט': 'חו"מ',
  'ראש השנה': 'ר"ה', 'יום טוב': 'יו"ט', 'מועד קטן': 'מו"ק', 'עבודה זרה': 'ע"ז', 'בבא קמא': 'ב"ק', 'בבא מציעא': 'ב"מ', 'בבא בתרא': 'ב"ב', 'מעשר שני': 'מע"ש', 'טבול יום': 'טב"י', 'מאכלות אסורות': 'מא"א', 'תלמוד תורה': 'ת"ת', 'קריאת שמע': 'ק"ש', 'שמיטה ויובל': 'שמו"י', 'חמץ ומצה': 'חו"מ', 'שופר וסוכה ולולב': 'שוסו"ל', 'כלים בבא קמא': 'כלים ב"ק', 'כלים בבא מציעא': 'כלים ב"מ', 'כלים בבא בתרא': 'כלים ב"ב' };
// a short name: from the list, or the first letters of a name of several words (ב״ק)
function citeShort(nm){
  nm = String(nm || '').trim(); if (SHORT_NAMES[nm]) return SHORT_NAMES[nm];
  const w = nm.split(/\s+/).filter(Boolean); if (w.length < 2) return nm;
  const l = w.map(x => x[0]).join(''); return l.slice(0, -1) + '"' + l.slice(-1);
}
// the source is written with the plain " and '; the marks ״ ׳ only by the user's choice for copies
const citeQ = s => S.cite.q === 'heb' ? String(s).replace(/([א-ת][֑-ׇ]*)"(?=[א-ת])/g, '$1״').replace(/([א-ת][֑-ׇ]*)'/g, '$1׳') : String(s).replace(/״/g, '"').replace(/׳/g, "'");
/** A number in one of the forms: plain טו, gersh ט״ו, abbr פט״ו (the letter of the word first), num 15 */
function citeN(n, form, L){
  if (n == null) return '';
  if (form === 'num') return String(n);
  const p = heb(n).replace(/["'׳״]/g, '');
  if (form === 'gersh') return p.length === 1 ? p + '\'' : p.slice(0, -1) + '"' + p.slice(-1);
  if (form === 'abbr') { const x = (L || '') + p; return x.slice(0, -1) + '"' + x.slice(-1); }
  return p;
}
const citeR = (a, z, form, L) => citeN(a, form, L) + (z != null && z !== a ? '–' + citeN(z, form === 'abbr' ? 'gersh' : form, L) : '');
const CF_SEPS = { comma: ', ', colon: ':', space: ' ' };
// the name of the group of simanim a siman is in (הלכות תפילה): the heading above the unit that begins with הלכות
const CF_GRP = new WeakMap();
function citeGroup(b, ui){
  let m = CF_GRP.get(b); if (!m) { m = new Map(); CF_GRP.set(b, m); }
  if (m.has(ui)) return m.get(ui);
  const u = b.units[ui]; let g = '';
  if (u) for (let j = u.start, k = 0; j >= 0 && k < 4000; j--, k++) { const e = b.E[j]; if (e && e.h && e.text && /^הלכות\s/.test(stripTags(e.text).trim())) { g = stripTags(e.text).trim().replace(/\s*[-–—:].*$/, ''); break; } }
  m.set(ui, g); return g;
}

/** The source of a place, as the form of its corpus says. `p`: { c, name (book / masechet / hilchot / part), n (chapter, daf*2+amud, siman), s1, s2, grp, title } */
function citeForm(p){
  const c = p.c, o = S.citeF[c] || CF[c].def, F = CF[c];
  const L1 = (F.fields.find(f => f[0] === 'n1') || [])[3], L2 = (F.fields.find(f => f[0] === 'n2') || [])[3];
  const nm = p.name || '';
  if (o.custom && o.tpl) {
    const two = c === 'tur' || c === 'sa';
    const v = { 'א': nm, 'ב': citeShort(nm) };
    if (c === 'בבלי') {
      const daf = p.n == null ? null : Math.floor(p.n / 2), b2 = p.n % 2;
      Object.assign(v, { 'ג': citeN(daf, 'plain'), 'ד': citeN(daf, 'gersh'), 'ה': citeN(daf, 'abbr', 'ד'), 'ו': citeN(daf, 'num'), 'ז': b2 ? 'ב' : 'א', 'ח': b2 ? ':' : '.', 'ט': b2 ? '2' : '1' });
    } else if (two) {
      Object.assign(v, { 'ג': p.grp || '', 'ד': citeN(p.n, 'plain'), 'ה': citeN(p.n, 'gersh'), 'ו': citeN(p.n, 'abbr', 'ס'), 'ז': citeN(p.n, 'num'), 'ח': citeR(p.s1, p.s2, 'plain'), 'ט': citeR(p.s1, p.s2, 'gersh'), 'י': citeR(p.s1, p.s2, 'abbr', 'ס'), 'כ': citeR(p.s1, p.s2, 'num') });
    } else {
      Object.assign(v, { 'ג': citeN(p.n, 'plain'), 'ד': citeN(p.n, 'gersh'), 'ה': citeN(p.n, 'abbr', L1), 'ו': citeN(p.n, 'num'), 'ז': citeR(p.s1, p.s2, 'plain'), 'ח': citeR(p.s1, p.s2, 'gersh'), 'ט': citeR(p.s1, p.s2, 'abbr', L2), 'י': citeR(p.s1, p.s2, 'num') });
    }
    return citeQ(o.tpl.replace(/%([א-ת])/g, (m0, k) => k in v ? v[k] : m0).replace(/\s+/g, ' ').replace(/\s+([,.:])/g, '$1').trim());
  }
  const parts = [];
  const sepOf = w => o.sep === 'word' ? ' ' + w + ' ' : CF_SEPS[o.sep] != null ? CF_SEPS[o.sep] : ', ';
  const first = (w, L) => p.n == null ? (p.title || '') : (o.word === 'word' ? w + ' ' : o.word === 'short' ? w.slice(0, 2) + '\' ' : '') + citeN(p.n, o.n1, L);
  const second = (w, L) => p.s1 == null ? '' : sepOf(w) + citeR(p.s1, p.s2, o.n2, L);
  const mas = () => (o.mas === 'full' ? 'מסכת ' : o.mas === 'short' ? 'מס\' ' : '') + (o.name === 'short' ? citeShort(nm) : nm);
  if (c === 'tanakh') parts.push((o.name === 'short' ? citeShort(nm) : nm) + ' ' + first('פרק', L1) + second('פסוק', L2));
  else if (c === 'משנה' || c === 'תוספתא' || c === 'ירושלמי') {
    const corp = { 'משנה': { full: 'משנה' }, 'תוספתא': { full: 'תוספתא' }, 'ירושלמי': { full: 'תלמוד ירושלמי', short: 'ירושלמי' } }[c][o.corp];
    if (corp) parts.push(corp);
    parts.push(mas() + ' ' + first('פרק', L1) + second(c === 'משנה' ? 'משנה' : 'הלכה', L2));
  } else if (c === 'בבלי') {
    const corp = { full: 'תלמוד בבלי', short: 'בבלי' }[o.corp]; if (corp) parts.push(corp);
    if (p.n == null) parts.push(mas() + ' ' + (p.title || ''));
    else {
      const daf = Math.floor(p.n / 2), b2 = p.n % 2;
      const d = (o.word === 'word' ? 'דף ' : '') + citeN(daf, o.n1, 'ד');
      const a = o.amud === 'dot' ? (b2 ? ':' : '.') : o.amud === 'num' ? (b2 ? '2' : '1') : o.amud === 'ag' ? (b2 ? 'ב\'' : 'א\'') : o.amud === 'ea' ? (b2 ? 'ע"ב' : 'ע"א') : (b2 ? 'ב' : 'א');
      const sp = o.amud === 'dot' && o.sep === 'space' ? '' : sepOf('עמוד');
      parts.push(mas() + ' ' + d + sp + a);
    }
  } else if (c === 'rambam') {
    const corp = { full: 'רמב"ם', mt: 'משנה תורה' }[o.corp]; if (corp) parts.push(corp);
    const base = nm.replace(/^הלכות\s+/, '');
    parts.push((o.hil === 'full' ? 'הלכות ' : o.hil === 'short' ? 'הל\' ' : '') + (o.name === 'short' ? citeShort(base) : base) + ' ' + first('פרק', L1) + second('הלכה', L2));
  } else if (c === 'tur' || c === 'sa') {
    const corp = c === 'tur' ? { full: 'טור', long: 'ארבעה טורים' }[o.corp] : { full: 'שולחן ערוך', short: 'שו"ע' }[o.corp]; if (corp) parts.push(corp);
    parts.push(o.part === 'short' ? citeShort(nm) : nm);
    if (o.grp === 'with' && p.grp) parts.push(p.grp);
    parts.push(first('סימן', L1) + second('סעיף', L2));
  }
  return citeQ(parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim());
}

// the second level of a line: the seif / halacha of a heading inside the unit, or else the line's own number
function citeSub(b, i){ const e = b.E[i]; if (!e) return null; if (b.depth >= 2 && e.addr && e.addr.length >= 2) return e.addr[1]; return e.ord || null; }
/** @param {Reader.Book} f */
function citeText(f, b, i1, i2){
  const c = baseOfFile(f), t = f.target != null ? null : f;
  if (!t || !c || !CF[c]) return citeOf(f, b, i1);
  const ui = unitIndexOfEntry(b, i1), u = b.units[ui]; const n = u ? numOf(u) : null;
  const s1 = c === 'בבלי' ? null : citeSub(b, i1), s2 = c !== 'בבלי' && i2 != null && i2 !== i1 ? citeSub(b, i2) : null;
  let name;
  if (c === 'tanakh') name = t.name;
  else if (c === 'משנה' || c === 'תוספתא' || c === 'ירושלמי' || c === 'בבלי') name = masName(t);
  else { const bk = baseBooks(c).find(x => x.f.id === t.id); name = bk ? bk.nm : t.title; }
  return citeForm({ c, name, n, s1, s2: s2 !== s1 ? s2 : null, grp: c === 'sa' || c === 'tur' ? citeGroup(b, ui) : '', title: u && u.title });
}
function citeWrap(s){ return (S.cite.open || '') + s + (S.cite.close || ''); }
function citeJoin(text, cite){
  if (S.cite.pos === 'none' || !cite) return text;
  const gap = S.cite.lines > 0 ? '\n'.repeat(S.cite.lines) : ' ';
  if (S.cite.pos === 'before') return citeWrap(cite) + gap + text;
  return text + gap + citeWrap(cite);
}
// the example places of a corpus, in its form now
function citeExamples(c){
  return CF[c].ex.map(([nm, n, s]) => citeForm({ c, name: nm, n: c === 'בבלי' ? n : n, s1: s ? s[0] : null, s2: s && s[1] != null ? s[1] : null, grp: c === 'sa' || c === 'tur' ? 'הלכות ' + (n === 3 ? 'הנהגת אדם בבוקר' : 'דיינים') : '', title: '' }));
}

/* ---------- the selected text, as it is copied ---------- */
function copyClean(t, inTalmud){
  if (!S.copyOpt.tea) t = t.replace(/[֑-ֽ֯]/g, '');
  if (!S.copyOpt.nik) t = t.replace(/[ְ-ׇּֿׁׂׅׄ]/g, '');
  if (!S.copyOpt.letters) t = t.replace(/\s?[([][א-ת]{1,2}[)\]](?=\s|$)/g, ' ').replace(/^\s?[([][א-ת]{1,2}[)\]]\s/, '');
  if (S.copyOpt.tpunct && inTalmud) t = t.replace(/[.,:;?!״"]/g, '');
  return t.replace(/[ \t]+/g, ' ').trim();
}
// the selection's lines: [{i, text}] (one entry when it is inside one line)
function selLines(){
  const sel = window.getSelection(); if (!sel || !sel.rangeCount) return [];
  const div = document.createElement('div'); div.appendChild(sel.getRangeAt(0).cloneContents());
  div.querySelectorAll('i.footnote,sup,.noteic,.fnpane,.cited,.mgct').forEach(x => x.remove());
  if (!S.copyOpt.letters) div.querySelectorAll('.vn').forEach(x => x.remove());
  const lines = [...div.querySelectorAll('[data-i]')].filter(x => !x.parentElement.closest('[data-i]'));
  if (!lines.length) return [{ i: null, text: div.textContent }];
  return lines.map(x => ({ i: +x.dataset.i, text: x.textContent }));
}
function selCopyText(si){
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null, b = f && CACHE.get(f.id);
  const c = f && baseOfFile(f), talmud = c === 'בבלי' || c === 'ירושלמי';
  let lines = selLines(); if (!lines.length) lines = [{ i: si.i, text: si.text }];
  const parts = lines.map(l => {
    let t = copyClean(l.text, talmud);
    if (c === 'tanakh') {
      t = t.replace(/^\([א-ת]{1,3}\)\s*/, '');   // a verse number written in the text itself
      if (S.copyOpt.vnum && b && l.i != null && b.E[l.i] && b.E[l.i].ord && lines.length > 1) t = `(${heb(b.E[l.i].ord).replace(/["'׳״]/g, '')}) ` + t;
    }
    return t;
  }).filter(Boolean);
  return parts.join(S.copyOpt.join ? ' ' : '\n');
}
function selPlace(si){
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null, b = f && CACHE.get(f.id); if (!f || !b) return null;
  const lines = selLines().filter(l => l.i != null);
  let i1 = lines.length ? lines[0].i : si.i != null ? si.i : (si.k ? b.E.findIndex(x => !x.h && lineKey(b, x) === si.k) : b.units[ST.unit].start);
  if (i1 == null || i1 < 0) i1 = b.units[ST.unit].start;
  const i2 = lines.length > 1 ? lines[lines.length - 1].i : null;
  return { f, b, i1, i2 };
}
function selCite(si){
  const p = selPlace(si); if (!p) return '';
  const box = si.cid != null ? LIB.files[si.cid] : null;
  return (box ? box.label + ' על ' : '') + citeText(p.f, p.b, p.i1, p.i2);
}

/* ---------- the copy settings ---------- */
function setKeep(){ setRedraw(); }
const CF_NAMES = { tanakh: 'תנ"ך', 'משנה': 'משנה', 'תוספתא': 'תוספתא', 'ירושלמי': 'תלמוד ירושלמי', 'בבלי': 'תלמוד בבלי', rambam: 'משנה תורה לרמב"ם', tur: 'טור', sa: 'שולחן ערוך' };
// the page of one corpus: its fields, the ready forms, and the free form with its codes
function citeCorpPage(c){
  const F = CF[c], o = () => S.citeF[c];
  const prev = () => `<div class="citeprev">${citeExamples(c).map(x => `<div>${esc(x)}</div>`).join('')}</div>`;
  const fld = ([k, t, opts, L]) => Object.assign(sel(k, t, '', opts.map(([v, n]) => [v, n.replace(/%L/g, L || '')])), { get: () => o()[k], set: v => { o()[k] = v; o().custom = false; }, after: () => setKeep() });
  const pre = () => `<div class="citepre">${F.presets.map((x, i) => { const cur = Object.assign({}, F.def, x); const on = !o().custom && Object.keys(F.def).every(k => o()[k] === cur[k]); const was = S.citeF[c]; S.citeF[c] = Object.assign({}, cur, { custom: false }); const ex = citeExamples(c)[0]; S.citeF[c] = was; return `<button data-pre="${i}" class="${on ? 'on' : ''}">${esc(ex)}</button>`; }).join('')}</div>`;
  return page(c, CF_NAMES[c], '', () => [
    { name: 'כך זה ייראה', rows: [{ kind: 'html', t: '', d: '', html: prev, wideRow: true }] },
    { name: 'צורות מוכנות', note: 'לחיצה על צורה בוחרת אותה. אחר כך אפשר לשנות כל חלק שלה, למטה.', rows: [
      { kind: 'html', t: '', d: '', html: pre, wideRow: true, wire: box => $$('[data-pre]', box).forEach(b => b.onclick = () => { S.citeF[c] = Object.assign({}, F.def, F.presets[+b.dataset.pre], { custom: false, tpl: o().tpl || '' }); save(); setKeep(); }) },
    ] },
    { name: 'מבנה המקור', rows: F.fields.map(fld) },
    { name: 'תבנית חופשית', note: 'כותבים את המקור כרצונכם, וכל קוד מתחלף בחלק שלו (כמו "אחר" בבר אילן).', lead: `<div class="citecodes">${F.codes.map(([k, d]) => `<span><b>%${k}</b> ${d}</span>`).join('')}</div>`, rows: [
      Object.assign(sw('custom', 'שימוש בתבנית החופשית', 'במקום המבנה שלמעלה.'), { get: () => !!o().custom, set: v => { o().custom = v; if (v && !o().tpl) o().tpl = citeTplOf(c); }, after: () => setKeep() }),
      Object.assign(txt('tpl', 'התבנית', '', { wide: true, ph: citeTplOf(c) }), { get: () => o().tpl || '', set: v => { o().tpl = v; if (v) o().custom = true; }, after: () => setKeep(), live: el => { const p = el.closest('.setbody').querySelector('.citeprev'); if (p) p.innerHTML = citeExamples(c).map(x => `<div>${esc(x)}</div>`).join(''); } }),
    ] },
  ], { val: () => citeExamples(c)[0], kw: 'מבנה כותרות כותרת מקור בר אילן מבנה המקור לכל ספר יסוד', reset: () => { S.citeF[c] = Object.assign({}, F.def, { custom: false, tpl: '' }); } });
}
// the free form that gives what the fields give now (the starting point when switching to it)
function citeTplOf(c){
  const o = S.citeF[c], F = CF[c];
  const code = (k, f) => { const i = ['plain', 'gersh', 'abbr', 'num'].indexOf(f); return '%' + k[i < 0 ? 0 : i]; };
  const sep = w => o.sep === 'word' ? ' ' + w + ' ' : CF_SEPS[o.sep] || ', ';
  const pre = o.word === 'word' ? 'פרק ' : '';
  if (c === 'tanakh') return (o.name === 'short' ? '%ב' : '%א') + ' ' + pre + code('גדהו', o.n1) + sep('פסוק') + code('זחטי', o.n2);
  if (c === 'בבלי') return ({ full: 'תלמוד בבלי ', short: 'בבלי ' }[o.corp] || '') + (o.mas === 'full' ? 'מסכת ' : o.mas === 'short' ? 'מס\' ' : '') + (o.name === 'short' ? '%ב' : '%א') + ' ' + (o.word === 'word' ? 'דף ' : '') + code('גדהו', o.n1) + (o.amud === 'dot' ? '%ח' : sep('עמוד') + (o.amud === 'num' ? '%ט' : '%ז'));
  if (c === 'tur' || c === 'sa') return ({ full: c === 'sa' ? 'שולחן ערוך ' : 'טור ', short: 'שו"ע ', long: 'ארבעה טורים ' }[o.corp] || '') + (o.part === 'short' ? '%ב' : '%א') + (o.grp === 'with' ? ' %ג' : '') + ' ' + (o.word === 'word' ? 'סימן ' : o.word === 'short' ? 'סי\' ' : '') + code('דהוז', o.n1) + sep('סעיף') + code('חטיכ', o.n2);
  const corp = { 'משנה': { full: 'משנה ' }, 'תוספתא': { full: 'תוספתא ' }, 'ירושלמי': { full: 'תלמוד ירושלמי ', short: 'ירושלמי ' }, rambam: { full: 'רמב"ם ', mt: 'משנה תורה ' } }[c][o.corp] || '';
  const lead = c === 'rambam' ? (o.hil === 'full' ? 'הלכות ' : o.hil === 'short' ? 'הל\' ' : '') : (o.mas === 'full' ? 'מסכת ' : o.mas === 'short' ? 'מס\' ' : '');
  return corp + lead + (o.name === 'short' ? '%ב' : '%א') + ' ' + pre + code('גדהו', o.n1) + sep(c === 'משנה' ? 'משנה' : 'הלכה') + code('זחטי', o.n2);
}
SET_MORE.push(secs => {
  const co = (k, t, d) => Object.assign(sw(k, t, d), { get: () => !!S.copyOpt[k], set: v => { S.copyOpt[k] = v; } });
  const ci = (row, k) => Object.assign(row, { get: () => S.cite[k], set: v => { S.cite[k] = v; }, after: () => setKeep() });
  const sample = () => {
    const all = CF_ORDER.map(c => citeExamples(c)[0]);
    return `<div class="citeprev">${all.map(x => `<div>${esc(citeJoin('…', x).replace(/\n/g, ' ⏎ '))}</div>`).join('')}</div>`;
  };
  setAt(secs, 'copy/what').push(
    co('nik', 'עם ניקוד', ''), co('tea', 'עם טעמים', ''),
    co('letters', 'עם אותיות הציון למפרשים', 'כמו (א) בתוך הטקסט.'),
    co('tpunct', 'בלי סימני פיסוק בתלמוד', ''),
    co('join', 'פסוקי תנ"ך ברצף', 'כמה פסוקים בפסקה אחת, ולא כל אחד בשורה.'),
    co('vnum', 'עם מספרי הפסוקים', 'כשמעתיקים כמה פסוקים.'),
  );
  setAt(secs, 'copy/cite/כך זה ייראה').push({ kind: 'html', t: '', d: '', html: sample, wideRow: true });
  setAt(secs, 'copy/cite/המקור').push(
    Object.assign(ci(seg('pos', 'מקום המקור', '', [['after', 'אחרי הטקסט'], ['before', 'לפני הטקסט'], ['none', 'בלי מקור']]), 'pos'), {
      subOn: () => S.cite.pos !== 'none', sub: () => [
        ci(num('lines', 'שורות בין המקור לטקסט', '0 = באותה שורה.', 0, 5), 'lines'),
        // right to left, as the source itself is written: the mark before it then looks as it does in the copied
        // text (the bracket at the right, open toward the source); in a left-to-right box it looked reversed
        ci(txt('open', 'סימן לפני המקור', 'למשל ( או [, או ריק.'), 'open'),
        ci(txt('close', 'סימן אחרי המקור', 'למשל ) או ], או ריק.'), 'close'),
      ] }),
    ci(seg('q', 'גרשיים', '', [['ascii', 'ש"א ט\''], ['heb', 'ש״א ט׳']]), 'q'),
  );
  // every base text has a form of its own (like "מבנה כותרות" in Bar-Ilan's program)
  setAt(secs, 'copy/cite/צורת המקור לכל ספר יסוד').push(...CF_ORDER.map(citeCorpPage));
});
{
  const st = document.createElement('style');
  st.textContent = `.citepre{display:flex;flex-direction:column;gap:2px;width:100%}
.citepre button{border:0;background:transparent;color:var(--ink);font:inherit;font-size:14px;text-align:start;padding:7px 10px;border-radius:7px;cursor:pointer}
.citepre button:hover{background:var(--hov)}
.citepre button.on{background:var(--on);font-weight:600}
.citecodes{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:2px 16px;margin-top:6px}
.citecodes b{display:inline-block;min-width:28px;direction:ltr;text-align:right;color:var(--ink)}`;
  document.head.appendChild(st);
}
