/* =====================================================================
   שמות קצרים ברשימת הספרייה (בקשת הבעלים, דצמבר 2026: "שברשימה של הספרים לא
   יופיעו כל השמות באופן כפול, רק בלשונית"): מה שהתיקייה כבר אומרת אינו נכתב
   שוב בכל שורה. "משנה תורה, הלכות שבת" בתיקייה משנה תורה → הלכות שבת,
   "פשיטתא - בראשית" → בראשית, "תרגום אונקלוס על בראשית" → בראשית, רי"ף חולין → חולין.
   שם יורד רק כשהוא באמת כתוב למעלה (שם של תיקייה שהספר בתוכה), או כשהוא משותף
   לספרי התיקייה (ב"X על Y": לשני שלישים מהם); ספר בודד של מחבר בתיקייה
   מעורבת ("ברכת שמואל על יבמות" בין האחרונים) נשאר בשמו המלא. לעולם אין שתי שורות באותו שם.
   רק בתצוגה של רשימות: הלשוניות, שורת הניווט, החיפוש וסינון הרשימה כותבים את
   השם המלא, והוא גם בתיאור הצף של השורה.
   ===================================================================== */
const SHORT_ON = ' על ';
const SHORT_LEADS = ['תלמוד ירושלמי ', 'תלמוד בבלי ', 'ירושלמי ', 'משנה ', 'שולחן ערוך ', 'שלחן ערוך '];
const SHORT_SEP = /, | [-–] /g;
// what follows a name and belongs to it: "הגדה של פסח" in a folder "הגדה" is not "של פסח"
const SHORT_TIED = /^(של|אל|את|עם|לפי|כפי) /;
/** a name for comparing: with no quotation marks, one spelling of שולחן
    @param {string} s */
const shortKey = s => s.replace(/["'״׳]/g, '').replace(/שלחן/g, 'שולחן').trim();
/** the names of the folders these books are in, from the top section down (with a pack's root, or the user's place, left out);
    none when they are not all of one folder
    @param {Reader.Book[]} files @returns {string[]} */
const shortAbove = files => {
  const dirs = files.map(f => (f.path || '').split('/').slice(1, -1));
  return dirs.every(d => d.join('/') === dirs[0].join('/')) ? dirs[0].map(shortKey) : [];
};
/** the labels of a step of the library's list (its key in libKids); a מאגר of the user's own gathers books of many
    places under a name of its own, so there every book keeps its full name
    @param {string} key @param {Reader.Book[]} files @returns {Map<Reader.Book, string>} */
const shortKids = (key, files) => String(key).startsWith('set:') ? new Map() : shortNames(files);
/** a name that all the rows share is told by the folders above when one of its words is there ("פסקי הרא"ש" in "רא"ש");
    a name told nowhere ("ראשון לציון" in the folder אור החיים) goes only where three rows and more repeat it
    @param {string} p @param {string[]} above @param {number} rows */
const shortTold = (p, above, rows) => rows > 2 || p.split(' ').some(w => w.length > 1 && above.some(a => a.split(' ').some(x => x.replace(/^ה/, '') === w.replace(/^ה/, ''))));
/** the label of each book of ONE folder (Map: book → label); a book that keeps its name is not in it
    @param {Reader.Book[]} files @returns {Map<Reader.Book, string>} */
function shortNames(files){
  /** @type {Map<Reader.Book, string>} */
  const out = new Map();
  if (!files || !files.length) return out;
  const nameOf = f => f.name || f.title || '';
  const now = f => out.get(f) ?? nameOf(f);
  const above = shortAbove(files), n = files.length;
  // "X על Y" → Y: X is written above (also the beginning of a folder's name: "חידושי רבי שמעון" in "חידושי רבי שמעון שקאפ"),
  // or most of the folder is "X על …"
  /** @type {Map<string, [Reader.Book, string][]>} */
  const by = new Map();
  for (const f of files) {
    const t = nameOf(f), i = t.indexOf(SHORT_ON), rest = i > 0 ? t.slice(i + SHORT_ON.length).trim() : '';
    if (!rest) continue;
    const p = shortKey(t.slice(0, i)), g = by.get(p); if (g) g.push([f, rest]); else by.set(p, [[f, rest]]);
  }
  for (const [p, g] of by) {
    if (above.some(a => a === p || (p.includes(' ') && a.startsWith(p + ' '))) || (g.length > 1 && g.length * 3 >= n * 2 && shortTold(p, above, g.length))) for (const [f, r] of g) out.set(f, r);
  }
  // "X, …" and "X - …" → what follows: X is written above, or begins every book of the folder; again and again
  // ("כסף משנה על משנה תורה, הלכות שבת" → "משנה תורה, הלכות שבת" → "הלכות שבת")
  const cuts = t => [...t.matchAll(SHORT_SEP)].filter(m => m.index > 0 && t.slice(m.index + m[0].length).trim()).map(m => ({ p: shortKey(t.slice(0, m.index)), rest: t.slice(m.index + m[0].length).trim() }));
  for (let round = 0; round < 3; round++) {
    const all = files.map(f => cuts(now(f))), first = all[0];
    const shared = new Set(n > 1 ? first.map(c => c.p).filter(p => all.every(cs => cs.some(c => c.p === p)) && shortTold(p, above, n)) : []);
    let changed = false;
    files.forEach((f, i) => { const c = all[i].find(x => above.includes(x.p) || shared.has(x.p)); if (c) { out.set(f, c.rest); changed = true; } });
    if (!changed) break;
  }
  // "X …" and "X (…)" with only a space: X is the folder's own name and so begin at least half its books,
  // or X is a folder from the third step down, which is always the name of a book or its author (רי"ף, never "אגדה")
  for (let k = above.length - 1; k >= 1; k--) {
    const a = above[k], own = k === above.length - 1;
    const g = files.filter(f => !out.has(f) && shortKey(nameOf(f)).startsWith(a + ' '));
    if (!g.length) continue;
    const same = files.filter(f => shortKey(nameOf(f)).startsWith(a)).length;
    if (own ? same < 2 || same * 2 < n : k < 2) continue;
    const words = a.split(' ').length;
    const rest = g.map(f => nameOf(f).trim().split(/\s+/).slice(words).join(' '));
    if (rest.some(r => SHORT_TIED.test(r))) continue;
    // "X (…)": what is in brackets is the label when all are so, goes too when all have the same, and else tells which X it is
    const br = rest.map(r => (r.match(/^\(([^()]+)\)(.*)$/) || []).slice(1));
    const only = br.every(b => b.length && !b[1]), one = g.length > 1 && br.every(b => b.length && b[0] === br[0][0] && b[1].trim());
    g.forEach((f, i) => { if (only) out.set(f, br[i][0]); else if (one) out.set(f, br[i][1].trim()); else if (!br[i].length) out.set(f, rest[i]); });
  }
  // the name of the base book that is left at the head of them all goes too (משנה עירובין → עירובין), and מסכת always
  const lead = out.size > 1 && SHORT_LEADS.find(l => [...out.values()].every(r => r.startsWith(l) && r.length > l.length));
  for (const [f, r] of out) out.set(f, (lead ? r.slice(lead.length) : r).replace(/^מסכת (?=.)/, ''));
  // two books never get the same label, and a label never stands for another book of the folder
  for (let again = true; again;) {
    again = false;
    const count = new Map(); for (const f of files) { const l = shortKey(now(f)); count.set(l, (count.get(l) || 0) + 1); }
    for (const [f, l] of [...out]) if (count.get(shortKey(l)) > 1) { out.delete(f); again = true; }
  }
  return out;
}
