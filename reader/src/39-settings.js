/* =====================================================================
   חלון ההגדרות: סרגל צד של קטגוריות (כללי, תצוגת הספרים, ספרייה, חיפוש, העתקה וסימון, כלים,
   קיצורי מקשים, ובסוף עזרה ואודות), ובראש כל קטגוריה לשוניות של חלקיה. כל הגדרה נשמרת מיד.
   שם של שורה קצר, וההסבר שלה (אם צריך) מאחורי אייקון (i) שלידו. שורה מסוג 'page' נכנסת לדף משנה
   (שורת נתיב למעלה וכפתור חזרה), והחיפוש בהגדרות מוצא גם את שורותיהם.
   שורה יכולה לקרוא ולכתוב ערך מקונן בעצמה (get / set) במקום S[k].  המראה: reader/settings.css.
   ===================================================================== */
Object.assign(ICONS, {
  palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 0 0 0 20 2 2 0 0 0 2-2v-.5a2 2 0 0 1 2-2h1.5A4.5 4.5 0 0 0 22 13 10 10 0 0 0 12 2z"/>',
  type: '<path d="M4 7V5h16v2"/><path d="M12 5v14"/><path d="M9 19h6"/>',
  text: '<path d="M4 6h16M4 10h16M4 14h10M4 18h7"/>',
  reading: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 16h8"/>',
  backup: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
});

const SET_THEMES = [ // id, name, frame, page, text, accent
  ['clear', 'בהיר', '#eceef1', '#ffffff', '#1d2025', '#005873'],
  ['light', 'קלף', '#ebe3d3', '#fffdf8', '#2a2119', '#0b5a6e'],
  ['sepia', 'ספיה', '#e2d4b3', '#f8eed6', '#2a2119', '#0b5a6e'],
  ['slate', 'אפור', '#dce2e9', '#f8fafc', '#1e293b', '#005873'],
  ['dark', 'כהה', '#151619', '#232428', '#e4e4e6', '#62b6cb'],
  ['brown', 'חום כהה', '#100d0a', '#221d17', '#e9dfcd', '#d2a565'],
  ['navy', 'לילה כחול', '#0b1220', '#162033', '#dfe6f0', '#d8ac6e'],
];
// the fonts that come with the program (reader/shell.html, ui/public/fonts), and the default of each choice
const SET_FONTS_OWN = ['SBL BibLit', 'Noto Serif Hebrew', 'Frank Ruehl CLM', 'Noto Rashi Hebrew', 'Tanakh Eshkolot', 'Tanakh Eshkolot Bold'];
const SET_FONT_DEF = { font: 'SBL BibLit', cfont: 'Frank Ruehl CLM', tfont: 'Tanakh Eshkolot' };
// shown names of the program's own fonts
const SET_FONT_NAME = { 'Tanakh Eshkolot': 'Tanakh Eshkolot', 'Tanakh Eshkolot Bold': 'Tanakh Eshkolot מודגש' };
// the Hebrew fonts installed on the computer, from the engine: [{family, niqqud, teamim}] (null = not read yet)
const SETF = { sys: null, loading: false };
function setFontOpts(k){
  const cur = S[k] || '', books = k !== 'cfont';
  const opt = (v, n) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(n || v)}</option>`;
  const own = SET_FONTS_OWN.filter(f => f !== SET_FONT_DEF[k]);
  let sys;
  if (!SETF.sys) sys = `<option disabled>טוען את הגופנים של המחשב…</option>`;
  else sys = SETF.sys.filter(f => !SET_FONTS_OWN.includes(f.family)).map(f => opt(f.family, f.family + (books && !f.teamim ? (f.niqqud ? ' (בלי טעמים)' : ' (בלי ניקוד)') : ''))).join('') || `<option disabled>לא נמצאו במחשב גופנים עבריים נוספים</option>`;
  const known = !cur || SET_FONTS_OWN.includes(cur) || !SETF.sys || SETF.sys.some(f => f.family === cur);
  return opt('', `ברירת מחדל (${SET_FONT_NAME[SET_FONT_DEF[k]] || SET_FONT_DEF[k]})`) + (known ? '' : opt(cur, cur + ' (לא נמצא במחשב)'))
    + `<optgroup label="מובנים בתוכנה">${own.map(f => opt(f, SET_FONT_NAME[f])).join('')}</optgroup><optgroup label="מותקנים במחשב">${sys}</optgroup>`;
}
async function setFontsLoad(){
  if (SETF.sys || SETF.loading) return;
  SETF.loading = true;
  try { SETF.sys = await DESK.call('fonts_list', {}); } catch(e) { SETF.sys = []; console.warn('fonts', e); }
  SETF.loading = false;
  $$('select[data-font]').forEach(el => { el.innerHTML = setFontOpts(el.dataset.font); });
}
// settings that need the open book drawn again
const SET_REDRAW = new Set(['nikud', 'teamim', 'punct', 'refMarks', 'vn', 'flow', 'hashem', 'hashemV', 'elokim', 'fnMode', 'fn', 'mgSideAt', 'mgLowAt', 'mgMinLines']);

/* ---------- row kinds ---------- */
/** @returns {Reader.Row} */
const sw = (/** @type {Reader.RowKey} */ k, t, d) => ({ kind: 'toggle', k, t, d });
/** @returns {Reader.Row} */
const seg = (/** @type {Reader.RowKey} */ k, t, d, opts) => ({ kind: 'seg', k, t, d, opts });
/** @returns {Reader.Row} */
const rng = (/** @type {Reader.RowKey} */ k, t, d, min, max, step = 1) => ({ kind: 'range', k, t, d, min, max, step });
/** @returns {Reader.Row} */
const act = (t, d, btn, run, /** @type {Partial<Reader.Row>} */ opt = {}) => Object.assign(/** @type {Reader.Row} */ ({ kind: 'action', t, d, btn, run }), opt);
/** @returns {Reader.Row} */
const htm = (t, d, html, wire) => ({ kind: 'html', t, d, html, wire });
// a sub-page: { id, t, d, groups: [...] or () => [...], val: () => a short summary shown beside the arrow, reset: () => {...} }
/** @returns {Reader.Row} */
const page = (id, t, d, groups, /** @type {Partial<Reader.Row>} */ opt = {}) => Object.assign(/** @type {Reader.Row} */ ({ kind: 'page', id, t, d, groups }), opt);
/** @returns {Reader.Row} */
const sel = (/** @type {Reader.RowKey} */ k, t, d, opts, /** @type {Partial<Reader.Row>} */ opt = {}) => Object.assign(/** @type {Reader.Row} */ ({ kind: 'select', k, t, d, opts }), opt);   // a drop-down list
/** @returns {Reader.Row} */
const num = (/** @type {Reader.RowKey} */ k, t, d, min, max, /** @type {Partial<Reader.Row>} */ opt = {}) => Object.assign(/** @type {Reader.Row} */ ({ kind: 'num', k, t, d, min, max }), opt); // a small number box
/** @returns {Reader.Row} */
const txt = (/** @type {Reader.RowKey} */ k, t, d, /** @type {Partial<Reader.Row>} */ opt = {}) => Object.assign(/** @type {Reader.Row} */ ({ kind: 'text', k, t, d }), opt);                    // a short text box
// a font, bold and its size in one row: the font first, then the size (like Otzaria's, in the owner's order)
/** @returns {Reader.Row} */
const fontRow = (/** @type {Reader.RowKey} */ k, /** @type {Reader.RowKey} */ sk, /** @type {Reader.RowKey} */ bk, t, d, min, max) => ({ kind: 'fontsz', k, sk, bk, t, d, min, max, kw: 'גודל גופן מודגש' });
const setVal = r => r.get ? r.get() : S[r.k];
const setPut = (r, v) => { if (r.set) r.set(v); else S[r.k] = v; };

/* The settings' map: categories (the side bar) → parts (the tabs at the top of a category) → small groups of rows.
   This file writes the whole map, so one look shows where everything is; a part of the program that has settings of its
   own (the frame, ספרי יסוד, the copy forms, the tools …) writes its rows in its own file and puts them into their
   place: SET_MORE.push(secs => { setAt(secs, 'text/bavli').push(row, …); }). A group that stays empty is not shown.
   The wording (the owner's rule, Dec 2026): a row's name is short and says it all; `d` is only what a user may still
   need to know, in a line or two — it is shown by the small (i) beside the name, never under it. */
/** @type {((secs: Reader.Section[]) => void)[]} */
const SET_MORE = [];
/** The rows of a place in the settings: 'category/part' = the part's first group, or 'category/part/group' for one of
    its groups by name (a group that is not there yet is made, last).
    @param {Reader.Section[]} secs @param {string} where @returns {Reader.Row[]} */
function setAt(secs, where){
  const [c, p, ...rest] = where.split('/'), gname = rest.join('/');
  const sec = secs.find(x => x.id === c), part = sec && sec.subs.find(x => x.id === p);
  if (!part) { console.warn('settings: no such place: ' + where); return []; }
  let g = gname ? part.groups.find(x => x.name === gname) : part.groups[0];
  if (!g) { g = { name: gname, rows: [] }; part.groups.push(g); }
  return g.rows;
}
function setSections(){
  const app = DESK.T;
  /** a part of a category @returns {Reader.Part} */
  const P = (id, name, groups, opt = {}) => Object.assign({ id, name, groups }, opt);
  /** a small group of rows @returns {Reader.Group} */
  const G = (name, rows, opt = {}) => Object.assign({ name, rows }, opt);
  // footnotes: one switch for both the marks in the text and the commentaries' popup (S.fn and S.fnHide were two)
  const fnOn = () => S.fn !== false && !S.fnHide;
  /** @type {Reader.Section[]} */
  const secs = [
    { id: 'gen', name: 'כללי', icon: 'settings', subs: [
      P('look', 'מראה ולשוניות', [
        G('ערכת נושא', [{ kind: 'themes', t: '', kw: 'ערכת נושא צבעים מראה כהה בהיר' }]),
        G('חלון ולשוניות', []),                                   // 52-frame-settings.js
      ]),
      P('upd', 'עדכונים', [
        G('התוכנה', app ? [
          act('בדיקת עדכונים', '', 'בדיקה', () => openUpdatePanel(), { pri: true, val: () => 'גרסה @@APP_VERSION@@' }),
          Object.assign(sw('updAuto', 'בדיקה אוטומטית', 'בכל הפעלה, וכל שש שעות כשהתוכנה פתוחה.'), { on: () => S.updAuto !== false, after: () => updCloseChanged(), sub: () => [
            Object.assign(sw('updClose', 'התקנה בסגירת התוכנה', 'הגרסה החדשה יורדת ברקע ומותקנת כשסוגרים את התוכנה. כשכבוי: מופיעה הודעה, ומעדכנים בלחיצה.'),
              { on: () => S.updClose !== false, after: () => updCloseChanged() }),
          ] }),
        ] : [htm('גרסה', '', () => '<span class="setmuted">@@APP_VERSION@@</span>')]),
        G('הספריות', app ? [
          Object.assign(sw('packAuto', 'עדכון אוטומטי של הספריות', 'בכל הפעלה. יורדים רק הספרים שנוספו או תוקנו.'), { on: () => S.packAuto !== false }),
        ] : []),
      ]),
      P('backup', 'גיבוי ואיפוס', bkGroups()),                    // 59-settings-backup.js
    ] },
    // everything about how the books look and read
    { id: 'text', name: 'תצוגת הספרים', icon: 'text', subs: [
      P('font', 'כתב ועמוד', [
        G('', [setPrevRow('font')]),
        G('כתב', [
          fontRow('font', 'fs', 'fbold', 'גופן הספרים', '', 14, 40),
          // right under the books' font: whoever changes that one with the Bible open sees at once why it stayed as it was
          { kind: 'swfont', k: 'tfontOn', fk: 'tfont', t: 'גופן התנ"ך', d: 'לכל טקסט שיש בו טעמים. כשכבוי, גם הוא מוצג בגופן הספרים.', on: () => S.tfontOn !== false, after: eshFontNote, kw: 'גופן נפרד לטקסט עם טעמים כתר Keter מקרא' },
          fontRow('cfont', 'cfs', 'cbold', 'גופן המפרשים', '', 12, 30),
          ...bookFsRows(),   // a size for each book apart (81-book-view.js)
        ]),
        G('עמוד', [
          rng('lh', 'מרווח שורות', '', 1.2, 2.6, 0.05),
          Object.assign(sw('justify', 'יישור לשני הצדדים', ''), { on: () => S.justify !== false }),
          // 52-frame-settings.js: the width of the book
        ]),
      ]),
      P('marks', 'ניקוד ופיסוק', [
        G('', [setPrevRow('marks')]),
        G('', [
          sw('nikud', 'ניקוד', ''),
          sw('teamim', 'טעמי המקרא', 'כשהם מוסתרים, גם המקף שבין המילים מוסתר, ובמקומו רווח.'),
          eshSdsRow(),   // one switch, and the Bible of אשכולות in its font (85-eshkolot-tanakh.ts)
          // shown unless turned off (81-book-view.js takes them out of the text shown)
          Object.assign(sw('punct', 'סימני פיסוק', 'פסיק, נקודה, נקודתיים, סימן שאלה וסימן קריאה. הספר עצמו לא משתנה.'), { on: () => S.punct !== false, kw: 'פיסוק נקודות פסיקים' }),
          Object.assign(sw('refMarks', 'ציוני המפרשים', 'אותיות הציון שבתוך הטקסט, כמו (א). הספר עצמו לא משתנה.'), { on: () => S.refMarks !== false, kw: 'ציונים אותיות מפרשים סוגריים' }),
        ]),
      ]),
      P('signs', 'סימונים', [
        G('במקרא', [
          sw('vn', 'מספרי פסוקים', ''),
          Object.assign(sw('flow', 'טקסט רציף', 'השורות או הפסוקים זה אחר זה, ולא כל אחד בשורה משלו.'), { kw: 'פסוקים ברצף' }),
          sw('aliyah', 'פרשות ועליות', ''),
          sw('par', 'פרשיות פתוחות וסתומות', 'הסימנים {פ} ו־{ס}.'),
          eshPoetryRow(),
        ]),
        G('הערות וציונים', [
          Object.assign(sw('fn', 'הפניות להערות', 'מספר קטן בטקסט. לחיצה עליו מציגה את ההערה.'), { on: fnOn, set: v => { S.fn = v; S.fnHide = !v; }, redraw: true, sub: () => [
            Object.assign(sel('fnMode', 'מקום ההערות', '', [['popup', 'בחלון קופץ'], ['pane', 'בתחתית הפסקה'], ['bottom', 'בסוף הפרק'], ['inline', 'בתוך הטקסט']]), {
              get: () => S.fninline ? 'inline' : (S.fnMode || 'popup'),
              set: v => { if (v === 'inline') { S.fninline = true; S.fnMode = 'popup'; } else { S.fninline = false; S.fnMode = v; } }, redraw: true }),
          ] }),
          sw('pg', 'עמודי הדפוס', 'בספרים מפרויקט פרידברג.'),
          sw('emnm', 'עין משפט נר מצוה', ''),
        ]),
      ]),
      P('nusach', 'נוסח', [
        G('שמות ה\'', [
          Object.assign(seg('hashemV', 'שם הוי"ה', 'בכל הספרים. הספר עצמו לא משתנה.', [['', 'כמו שכתוב'], ['h', 'ה\''], ['ykvk', 'יקוק'], ['ydvd', 'ידוד'], ['yy', 'יי']]), { kw: 'הויה יקוק ידוד כינוי שמות' }),
          Object.assign(sw('elokim', 'אלקים במקום אלהים', 'גם בנטיות: אלקיך, אלקינו, לאלקים.'), { redraw: true }),
        ]),
        G('הטקסט', [
          sw('abb', 'פתיחת ראשי תיבות', ''),
          sw('censor', 'נוסח הצנזורה', 'במקום הנוסח המקורי.'),
        ]),
      ]),
      P('bavli', 'תלמוד בבלי', [G('', [])]),                      // 85-eshkolot-shas.ts, 85-eshkolot-gars.ts, 88-sages.ts
      P('mg', 'מפרשים ותרגומים', [
        G('מקום המפרשים', [
          Object.assign(seg('mgPos', 'בתצוגת "מפרשים"', 'מסביב: לצד הטקסט וגם מתחתיו. כל מפרש אפשר לגרור למקום אחר.', [['around', 'מסביב'], ['side', 'בצד'], ['below', 'מתחת']]), { get: () => S.mgPos || 'around', redraw: true, kw: 'מקום המפרשים מסביב לצד מתחת פריסה' }),
          Object.assign(seg('mgSideAt', 'החלוניות שבצד', 'המפרשים והתרגומים שלצד הטקסט.', [['left', 'משמאל'], ['right', 'מימין']]), { get: () => S.mgSideAt || 'left', redraw: true, kw: 'צד ימין שמאל חלונית' }),
          Object.assign(seg('mgLowAt', 'החלוניות שמתחת', 'המפרשים שמתחת לטקסט, או מעליו.', [['below', 'מתחת לטקסט'], ['above', 'מעל הטקסט']]), { get: () => S.mgLowAt || 'below', redraw: true, kw: 'מעל מתחת חלונית' }),
          rng('mgcols', 'טורים לכל היותר', 'בחלון צר מוצגים פחות.', 1, 4),
          Object.assign(rng('mgMinLines', 'לפחות כמה שורות בכל מפרש', 'זה הגובה הקטן ביותר, לא גובה קבוע: כשיש מקום פנוי, החלוניות גדלות וממלאות אותו.', 2, 15), { get: () => S.mgMinLines || 5, redraw: true, kw: 'גובה חלונית מפרש שורות מינימום' }),
        ]),
        G('המפרשים', [
          Object.assign(sw('sync', 'מעקב אחרי הקריאה', 'בגלילה מוצגים המפרשים של מה שבראש המסך.'), { on: () => S.sync !== false }),
          Object.assign(sw('sortChrono', 'לפי סדר הדורות', 'כשכבוי: בסדר שבו נבחרו.'), { on: () => S.sortChrono !== false, redraw: true }),
        ]),
        G('תרגומים', [
          Object.assign(sw('mgTr', 'תרגומים לצד הטקסט', 'כל תרגום בחלונית משלו, לצד הטקסט ולא מתחתיו. אפשר לגרור אותו לכל מקום.'), { on: () => S.mgTr !== false, redraw: true }),
          Object.assign(sw('parAlign', 'מקור ותרגום: פסקה מול פסקה', 'בתצוגה המקבילה של מקור ותרגום.'), { on: () => S.parAlign !== false, get: () => S.parAlign !== false }),
          sw('jaArabic', 'ערבית־יהודית באותיות ערביות', ''),
        ]),
      ], { kw: 'מקראות גדולות טקסטים מרובים', reset: () => { Object.assign(S, { mgPos: 'around', mgTr: true, mgMinLines: 5, mgcols: DEF.mgcols, sync: true, sortChrono: true, mgSplit: 44, mgSideW: 58, mgWhere: {}, mgOrder: {}, mgTrMoved: {}, mgSrc: {}, mgNoNotes: {}, mgNoteH: 38, mgSideAt: 'left', mgLowAt: 'below' }); } }),
      P('pdf', 'PDF', [G('', [])]),                               // 52-frame-settings.js
    ] },
    { id: 'lib', name: 'ספרייה', icon: 'library', subs: [
      P('places', 'ספריות ותיקיות', [
        G('', []),                                                // 61-settings-moved.js: the places screen itself
        G('עוד', [
          act('ספרים משלכם', 'ספרים, קבצים ותיקיות משלכם מוסיפים באשכול שלי.', 'לאשכול שלי', () => { setClose(); mineOpen('books'); }),
          act('סריקה מחדש', 'קריאה מחדש של כל התיקיות.', 'סריקה', async () => { await scanLibrary(); afterScan(); toast('הספרייה עודכנה'); }),
          htm('תיקיות קליטה', 'קובץ שמועתק לתיקייה מסומנת נקלט מעצמו.', () => {
            const rs = LIB.roots.filter(r => r.handle && r.handle.kind !== 'file' && !r.added);
            return rs.length ? `<div class="setchips">${rs.map(r => `<button class="setchip ${(S.watch || []).includes(r.name) ? 'on' : ''}" data-watch="${esc(r.name)}">${esc(r.name)}</button>`).join('')}</div>` : '<span class="setmuted">אין תיקיות</span>';
          }, box => $$('[data-watch]', box).forEach(b => b.onclick = () => {
            b.classList.toggle('on'); S.watch = $$('[data-watch].on', box).map(x => x.dataset.watch); save(); startWatch();
          })),
          // a pack book that is a more exact text of another pack's book (the extra books' כתאב אלתאג' commentaries) is
          // served under that book's name and place (libscan.rs); such books are never listed themselves
          ...(app ? [Object.assign(sw('exactTexts', 'נוסח מדויק יותר, כשיש', 'ספר שיש לו נוסח מדויק יותר במאגר "השלמה לאוצריא" נפתח בנוסח הזה, באותו שם ובאותו מקום.'),
            { on: () => S.exactTexts !== false, kw: 'כתאב אלתאג נוסח מדויק מפרשים טקסטים מדוייקים', after: async () => { if (!LIB.ready) return; await scanLibrary(); afterScan(); } })] : []),
        ]),
      ], { kw: 'מקומות הספרייה' }),
      P('cats', 'מאגרים', []),                                    // 61-settings-moved.js
      P('base', 'ספרי יסוד', [G('', [])]),                        // 53-base-books.js
      P('links', 'קישורים', []),                                  // 61-settings-moved.js
      P('ocr', 'קבצים סרוקים', []),                               // 61-settings-moved.js
    ] },
    { id: 'search', name: 'חיפוש', icon: 'search', flat: true, subs: [
      P('res', 'התוצאות', [G('', [])]),                           // 93-search-results.ts
      P('adv', 'חיפוש מתקדם', [G('מילה חדשה מתחילה עם', [], { note: 'בחלון החיפוש המתקדם, מילה שמוסיפים מתחילה עם מה שמופעל כאן.' })]),   // 95-search-adv.ts
      P('index', 'אינדקס החיפוש', [G('', [
        htm('מצב האינדקס', 'התוכנה בונה ומעדכנת אותו מעצמה. ממנו החיפוש בספרייה, ו"מצוטט ב…" שליד כל פסוק.', () => {
          const s = FAST.st; if (!s || !s.books) return '<span class="setmuted">ממתין לספרייה</span>';
          return `<span class="setmuted">${s.pending ? `בבנייה · ${s.ok.toLocaleString()} מתוך ${(s.books - s.skip.length).toLocaleString()} ספרים` : `מוכן · ${s.ok.toLocaleString()} ספרים`}</span>`;
        }),
      ])]),
      P('ai', 'חיבור ל־AI', [G('', [])]),                         // 97-ai-connect.ts
      P('ext', 'תוכנות אחרות', [G('', [])]),                      // 97-ext-search.ts
    ] },
    { id: 'copy', name: 'העתקה וסימון', icon: 'copy', subs: [
      P('what', 'הטקסט המועתק', [G('ברירת המחדל של העתקה', [], { note: 'כך מועתק טקסט. בלחיצה ימנית יש תמיד גם האפשרות ההפוכה, למשל "העתקה בלי ניקוד".' })]),   // 58-copy-format.js
      P('cite', 'ציון המקור', []),                                // 58-copy-format.js
      P('ctx', 'תפריט לחיצה ימנית', [
        G('', [
          Object.assign(sw('ctxmenu', 'נפתח בלחיצה ימנית', ''), { on: () => S.ctxmenu !== false }),
          Object.assign(sw('selMenu', 'נפתח כשמסמנים טקסט', ''), { on: () => S.selMenu !== false }),
          // 60-ctx-settings.js: the menu's layout
        ]),
        G('עוד', [
          sw('dictClick', 'מילון בלחיצה כפולה על מילה', ''),
          { kind: 'html', t: 'צבעי ההזרחה', d: 'לחיצה על צבע מסתירה אותו מהתפריט, או מחזירה אותו.', html: () => `<div class="hlpick">${HL_COLORS.map(([c, n], i) => `<button data-hl="${i}" class="${(S.hlHide || []).includes(i) ? 'off' : ''}" title="${n}"><i style="background:${c}"></i></button>`).join('')}</div>`, wire: box => $$('[data-hl]', box).forEach(b => b.onclick = () => { const i = +b.dataset.hl; S.hlHide = (S.hlHide || []).includes(i) ? S.hlHide.filter(x => x !== i) : (S.hlHide || []).concat([i]); save(); setRedraw(); }) },
        ]),
      ], { kw: 'תפריט ההקשר' }),
    ] },
    // האשכול שלי: settings only, never a row that just opens a section of it (the owner's decision; 78-mine-write.ts)
    { id: 'mine', name: 'האשכול שלי', icon: 'mine', flat: true, subs: [P('docs', 'כתיבת ספר', [G('כתיבת ספר', [])])] },
    { id: 'tools', name: 'כלים', icon: 'tools', flat: true, note: 'כלי כבוי לא מופיע ברשימה של הכפתור "כלים". ההגדרות של כל כלי נפתחות מהשורה שלו.', subs: [P('list', 'כלים', [G('', [])])] },   // 70-tools.js
    { id: 'keys', name: 'קיצורי מקשים', icon: 'keyboard', subs: [] },   // 80-shortcuts.js: every action and its keys, chosen by the user
    { id: 'help', name: 'עזרה', icon: 'help', end: true, flat: true, subs: [P('help', 'עזרה', [G('', [
      act('מדריך לתוכנה', 'הסבר על כל חלקי התוכנה, עם תמונות.', 'פתיחה', () => { setClose(); openInNewTab({ guide: 1 }); }),
      // 87-tour.js, 90-whatsnew.ts
    ])])] },
    { id: 'about', name: 'אודות', icon: 'info', end: true, flat: true, subs: [P('about', 'אודות', [G('', [{ kind: 'about', t: 'אודות @@APP_NAME@@', d: '' }])])] },
  ];
  // a part that fails leaves only its own rows out (and says so), never the whole of the settings
  for (const more of SET_MORE) { try { more(secs); } catch(e) { console.warn('settings: a part could not add its rows', e); } }
  // rows that asked for the end of their group (written here, before the parts added theirs)
  for (const s of secs) for (const p of s.subs) for (const g of p.groups) { const last = g.rows.filter(r => r.at === 'last'); if (last.length) g.rows = g.rows.filter(r => r.at !== 'last').concat(last); }
  for (const s of secs) { for (const p of s.subs) p.groups = p.groups.filter(g => g.rows.length); s.subs = s.subs.filter(p => p.groups.length); }
  return secs.filter(s => s.subs.length);
}
// the sample of a book's text at the top of כתב and of ניקוד: the letters as they will be in the books
/** @returns {Reader.Row} */
function setPrevRow(part){ return { kind: 'html', t: '', d: '', wideRow: true, html: () => `<div class="setprev" data-part="${part}">${setPrevHtml(part)}</div>` }; }
// The verse is as the Bible of אשכולות has it, its sheva na and dagesh chazak in spans of their own (shell.html draws the marks).
// By the fonts stands also a line with no teamim, as in every other book: the books' font is seen there, the verse is in the Bible's.
function setPrevHtml(part){
  const sn = t => `<span class="sn">${t}</span>`, dh = t => `<span class="dh">${t}</span>`;
  const verse = `<b>${sn('בְּ')}רֵאשִׁ֖ית</b> בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַ${dh('שָּׁ')}מַ֖יִם ${sn('וְ')}אֵ֥ת הָאָֽרֶץ׃ ${sn('וְ')}הָאָ֗רֶץ הָ${sn('יְ')}תָ֥ה תֹ֙הוּ֙ וָבֹ֔הוּ, ${sn('וְ')}חֹ֖שֶׁךְ עַל־${sn('פְּ')}נֵ֣י ${sn('תְ')}ה֑וֹם.`;
  return (part === 'font' ? `<div class="pvb">${render('<b>מֵאֵימָתַי</b> קוֹרִין אֶת שְׁמַע בָּעֲרָבִין. מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן.')}</div>` : '')
    + `<div class="pvb pvt ${S.teamim === false ? '' : 'tm'}">${render(verse)}</div>`
    + `<div class="pvc">${render('<b>בראשית.</b> אמר רבי יצחק: לא היה צריך להתחיל את התורה אלא מ"החודש הזה לכם", שהיא מצוה ראשונה שנצטוו בה ישראל.')}</div>`;
}

/* ---------- drawing ---------- */
// cur = the category shown, sub = the part last shown of each category, path = the sub-pages inside the part
const SETW = { cur: 'gen', sub: {}, path: [], q: '', anim: '', fold: new Set(), opening: '', tips: [] };
// rows with sub-settings: their key, whether the sub-settings apply (a switch: when it is on), and a short summary of them for a folded row
const setSubKey = r => r.k || r.t;
const setSubOn = r => r.subOn ? r.subOn() : (r.on ? r.on() : !!setVal(r));
function setSubSum(kids){
  const c = kids[0]; if (!c) return '';
  if (c.kind === 'seg' || c.kind === 'select') { const v = String(setVal(c) ?? c.opts[0][0]); const o = c.opts.find(([x]) => String(x) === v); return o ? String(o[1]).replace(/<[^>]*>/g, '') : ''; }
  if (c.kind === 'toggle' || c.kind === 'swfont') return (c.on ? c.on() : !!setVal(c)) ? 'פעיל' : 'כבוי';
  if (c.kind === 'range' || c.kind === 'num') return String(setVal(c));
  return '';
}
// a change of the row itself: its sub-settings unfold (drawn again, then opened) or fold away (closed, then drawn again)
function setSubChanged(r, body){
  const g = $(`.setgrp[data-g="${CSS.escape(setSubKey(r))}"]`, body);
  const on = setSubOn(r), shown = g && g.classList.contains('has');
  if (on && !shown) { SETW.opening = setSubKey(r); SETW.fold.delete(SETW.opening); setRedraw(); }
  else if (!on && shown) { g.classList.remove('open'); setTimeout(() => setRedraw(), 240); }
  else if (on && shown) setRedraw();
}
// places that were once elsewhere (a section that was merged, a page that became a part): an old way in still finds them
const SET_MOVED = { sys: ['gen'], app: ['gen', 'look'], backup: ['gen', 'backup'], look: ['text'], read: ['text'], files: ['lib', 'ocr'], ctx: ['copy', 'ctx'] };
const SET_WAS = { hashem: 'nusach' };
// "כתב רש״י למפרשים" was one switch too many: Noto Rashi Hebrew is a font of the commentaries' list
if (S.rashi) { if (!S.cfont) S.cfont = 'Noto Rashi Hebrew'; S.rashi = false; save(); }
// Keter YG became Tanakh Eshkolot (the same letters, with marks of our own; Dec 2026): a choice kept by an older version follows it
{
  /** @param {string | undefined} f */
  const ren = f => f === 'Keter YG' ? 'Tanakh Eshkolot' : f === 'Keter YG Bold' ? 'Tanakh Eshkolot Bold' : f;
  const was = [S.font, S.cfont, S.tfont, S.ykFont, S.ykHFont, S.ykNFont].join('\n');
  S.font = ren(S.font); S.cfont = ren(S.cfont); S.tfont = ren(S.tfont); S.ykFont = ren(S.ykFont); S.ykHFont = ren(S.ykHFont); S.ykNFont = ren(S.ykNFont);
  if ([S.font, S.cfont, S.tfont, S.ykFont, S.ykHFont, S.ykNFont].join('\n') !== was) save();
}
// the commentaries' names became one for every part of a work (comKey; Dec 2026): what was chosen by the older ones follows them
{
  /** @param {Record<string, string[]> | undefined} by */
  const lists = by => { for (const c in by || {}) by[c] = [...new Set((by[c] || []).map(comKey))]; };
  /** @template T @param {Record<string, T> | undefined} by */
  const keys = by => { for (const k in by || {}) { const n = comKey(k); if (n !== k) { if (!(n in by)) by[n] = by[k]; delete by[k]; } } };
  const now = () => JSON.stringify([S.sel, S.mgBack, S.mgOrder, S.mgSrc, S.mgWhere]), was = now();
  lists(S.sel); lists(S.mgBack); lists(S.mgOrder); keys(S.mgSrc); keys(S.mgWhere);
  if (now() !== was) save();
}
// the small (i) beside a name: what it explains is shown when the mouse is on it, or by a click
function setTip(text){
  if (!text) return '';
  SETW.tips.push(text);
  return `<button type="button" class="seti" data-tip="${SETW.tips.length - 1}" aria-label="הסבר">${ICON('info')}</button>`;
}
function setRowHtml(r, i){
  const head = r.t ? `<div class="sett"><b>${r.t}</b>${setTip(r.d)}</div>` : '';
  const val = r.val && r.kind !== 'page' ? `<span class="setval">${esc(r.val() || '')}</span>` : '';
  const on = r.on ? r.on() : !!setVal(r);
  let ctl = '';
  if (r.kind === 'toggle') ctl = `<button class="setsw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(r.t)}" data-i="${i}"><i></i></button>`;
  else if (r.kind === 'page') { const v = r.val ? r.val() : ''; return `<div class="setrow setpage" role="button" tabindex="0" data-i="${i}">${head}${v ? `<span class="setval">${esc(v)}</span>` : ''}<span class="setgo">${ICON('next')}</span></div>`; }
  else if (r.kind === 'select') { const v = String(setVal(r) ?? r.opts[0][0]); ctl = `<select class="setsel" data-i="${i}" aria-label="${esc(r.t)}">${r.opts.map(([x, n]) => `<option value="${esc(String(x))}" ${v === String(x) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`; }
  else if (r.kind === 'num') ctl = `<input type="number" class="setnum" min="${r.min}" max="${r.max}" value="${esc(String(setVal(r) ?? r.min))}" data-i="${i}" aria-label="${esc(r.t)}">`;
  else if (r.kind === 'text') ctl = `<input type="text" class="settxt${r.wide ? ' wide' : ''}" value="${esc(String(setVal(r) ?? ''))}" data-i="${i}" dir="${r.dir || 'rtl'}" aria-label="${esc(r.t)}"${r.ph ? ` placeholder="${esc(r.ph)}"` : ''}>`;
  else if (r.kind === 'seg') { const v = String(setVal(r) ?? r.opts[0][0]); ctl = `<div class="setseg" data-i="${i}">${r.opts.map(([x, n]) => `<button data-v="${esc(String(x))}" class="${v === String(x) ? 'on' : ''}">${n}</button>`).join('')}</div>`; }
  else if (r.kind === 'range') ctl = `<div class="setrng"><input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${setVal(r)}" data-i="${i}" aria-label="${esc(r.t)}"><output>${setVal(r)}</output></div>`;
  else if (r.kind === 'action') ctl = `<button class="setbtn ${r.pri ? 'pri' : ''} ${r.danger ? 'danger' : ''}" data-i="${i}">${r.btn}</button>`;
  else if (r.kind === 'html' && r.wideRow) return `<div class="setrow wide">${head}<div class="setctl wide" data-i="${i}">${r.html()}</div></div>`;
  else if (r.kind === 'html') ctl = `<div class="setctl" data-i="${i}">${r.html()}</div>`;
  else if (r.kind === 'fontsz') { ctl = `<div class="setfont"><select class="setsel" data-font="${r.k}" aria-label="${esc(r.t)}">${setFontOpts(r.k)}</select><button class="setbold ${S[r.bk] ? 'on' : ''}" data-bold aria-pressed="${!!S[r.bk]}" title="מודגש" aria-label="${esc(r.t)} מודגש">B</button><div class="setrng"><input type="range" min="${r.min}" max="${r.max}" step="1" value="${S[r.sk]}" aria-label="${esc(r.t.replace('גופן', 'גודל'))}"><output>${S[r.sk]}</output></div></div>`; setFontsLoad(); return `<div class="setrow setrow-font" data-i="${i}">${head}${ctl}</div>`; }
  else if (r.kind === 'swfont') { ctl = `<div class="setfont"><select class="setsel" data-font="${r.fk}" aria-label="${esc(r.t)}" ${on ? '' : 'disabled'}>${setFontOpts(r.fk)}</select><button class="setsw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(r.t)}"><i></i></button></div>`; setFontsLoad(); return `<div class="setrow" data-i="${i}">${head}${ctl}</div>`; }
  else if (r.kind === 'font') { ctl = `<select class="setsel" data-i="${i}" data-font="${r.k}" aria-label="${esc(r.t)}">${setFontOpts(r.k)}</select>`; setFontsLoad(); }
  else if (r.kind === 'themes') return `<div class="setrow wide" data-i="${i}">${head}<div class="setthemes">${SET_THEMES.map(([id, n, fr, pg, ink, ac]) =>
    `<button data-theme="${id}" class="${(S.theme || 'clear') === id ? 'on' : ''}"><span class="prev" style="background:${fr}"><span style="background:${pg};color:${ink}"><b style="background:${ac}"></b><i style="background:${ink}"></i><i style="background:${ink}"></i></span></span>${n}</button>`).join('')}</div></div>`;
  else if (r.kind === 'about') return `<div class="setrow wide setabout">${aboutCard()}</div>`;
  return `<div class="setrow">${head}${val}${ctl}</div>`;
}
/** the groups of a part or of a sub-page
    @param {Reader.Part | Reader.Row} pg
    @returns {Reader.Group[]} */
const setGroups = pg => (typeof pg.groups === 'function' ? pg.groups() : pg.groups) || [];
// the sub-page `id` among rows (a sub-page may also be a derived setting of a row: its sub)
function setPageIn(rows, id){
  for (const r of rows) { if (r.kind === 'page' && r.id === id) return r; if (r.sub) { const x = setPageIn(r.sub() || [], id); if (x) return x; } }
  return null;
}
const setPageOf = (node, id) => { for (const g of setGroups(node)) { const pg = setPageIn(g.rows, id); if (pg) return pg; } return null; };
/** Where a way into the settings leads: a category (or the old name of one, or of a part or a page), then ids of
    its part and of the sub-pages inside it → `{ sec, part (null = the one shown last), path }`. */
function setPlace(secs, id, path){
  path = (path || []).slice();
  if (SET_MOVED[id]) { path = SET_MOVED[id].slice(1).concat(path); id = SET_MOVED[id][0]; }
  let sec = secs.find(s => s.id === id);
  // not a category: a part or a sub-page of one
  if (!sec && id) { id = SET_WAS[id] || id; sec = secs.find(s => s.subs.some(p => p.id === id || setPageOf(p, id))); if (sec) path.unshift(id); }
  if (!sec) return { sec: secs.find(s => s.id === SETW.cur) || secs[0], part: null, path: [] };
  let part = null;
  if (path.length) {
    const first = SET_WAS[path[0]] || path[0];
    part = sec.subs.find(p => p.id === first) || null;
    if (part) path.shift(); else part = sec.subs.find(p => setPageOf(p, first)) || null;
  }
  return { sec, part, path };
}
// the category, its part and the sub-pages of SETW.path: [{ name, node, path }] (a path that no longer exists is cut where it stops)
function setTrail(secs){
  const s = secs.find(x => x.id === SETW.cur) || secs[0]; SETW.cur = s.id;
  let part = s.subs.find(p => p.id === SETW.sub[s.id]);
  // a sub-page of a category shown as one page may be in any of its parts
  if (SETW.path.length && !(part && setPageOf(part, SETW.path[0]))) part = s.subs.find(p => setPageOf(p, SETW.path[0])) || part;
  part = part || s.subs[0]; SETW.sub[s.id] = part.id;
  const trail = [{ name: s.name, node: s, path: [] }, { name: part.name, node: part, path: [] }];
  for (let k = 0; k < SETW.path.length; k++) {
    const pg = setPageOf(trail[trail.length - 1].node, SETW.path[k]);
    if (!pg) { SETW.path = SETW.path.slice(0, k); break; }
    trail.push({ name: pg.t, node: pg, path: SETW.path.slice(0, k + 1) });
  }
  return trail;
}
// every row of a category and of its sub-pages, for the search: [{ where, row, part, path }]
function setAllRows(sec){
  const out = [];
  const walk = (node, where, part, path) => { for (const g of setGroups(node)) for (const r of g.rows) {
    out.push({ where: where + (g.name ? ' · ' + g.name : ''), row: r, part, path });
    if (r.sub) for (const c of r.sub()) { out.push({ where: where + (g.name ? ' · ' + g.name : '') + ' › ' + r.t, row: c, part, path }); if (c.kind === 'page') walk(c, where + ' › ' + c.t, part, path.concat([c.id])); }
    if (r.kind === 'page') walk(r, where + ' › ' + r.t, part, path.concat([r.id]));
  } };
  for (const p of sec.subs) walk(p, sec.name + (sec.subs.length > 1 ? ' › ' + p.name : ''), p.id, []);
  return out;
}
/** Shows a category (`id`; also the old name of a place), or keeps the one shown; `path` = the part and the sub-pages
    inside it (left as they are when not given, and the category is the one shown). */
function setShow(id, path){
  if (!$('#okSet')) return;
  const secs = setSections();
  if (path || (id && id !== SETW.cur)) {
    const at = setPlace(secs, id || SETW.cur, path);
    SETW.cur = at.sec.id; SETW.path = at.path; if (at.part) SETW.sub[at.sec.id] = at.part.id;
  }
  const rows = []; SETW.tips = []; setTipHide();
  const q = SETW.q.trim();
  let html = '';
  // a row with settings that follow from it (sub): they are drawn inside it, as in Windows, and fold away when it is off
  const rowHtml = r => {
    rows.push(r); const h0 = setRowHtml(r, rows.length - 1);
    // a small control of the row's own (a tool's pin), before its switch
    const h = r.extra ? h0.replace('<button class="setsw', r.extra() + '<button class="setsw') : h0;
    if (!r.sub || q) return h;
    const key = setSubKey(r), on = setSubOn(r), kids = on ? r.sub() : [];
    if (!kids.length) return `<div class="setgrp" data-g="${esc(key)}">${h}</div>`;
    // all that follows from it is ONE page (a tool's own settings): a small button to it in the row itself, nothing to fold
    if (kids.length === 1 && kids[0].kind === 'page') {
      rows.push(kids[0]);
      const more = `<button class="setmore" data-i="${rows.length - 1}" aria-label="${esc(kids[0].t)}">הגדרות${ICON('next')}</button>`;
      return `<div class="setgrp has inl" data-g="${esc(key)}">${h.replace(r.extra && h !== h0 ? '<button class="setpin' : '<button class="setsw', m => more + m)}</div>`;
    }
    const open = !SETW.fold.has(key) && SETW.opening !== key;
    const exp = `<button class="setexp" data-exp="${esc(key)}" aria-expanded="${open}" title="${open ? 'הסתרת ההגדרות שבתוכה' : 'הצגת ההגדרות שבתוכה'}">${setSubSum(kids) ? `<span class="setsum">${esc(setSubSum(kids))}</span>` : ''}${ICON('chev')}</button>`;
    return `<div class="setgrp has ${open ? 'open' : ''}" data-g="${esc(key)}">${h.replace(/<\/(div|button)>$/, exp + '</$1>')}<div class="setsubw"><div class="setsub">${kids.map(rowHtml).join('')}</div></div></div>`;
  };
  // a group: its small heading (with what it explains behind an (i)), a line that must always be seen (lead), its rows
  const groupHtml = g => `${g.name ? `<h4>${g.name}${setTip(g.note)}</h4>` : g.note ? `<div class="setnote">${g.note}</div>` : ''}${g.lead ? `<div class="setnote">${g.lead}</div>` : ''}<div class="setcard">${g.rows.map(rowHtml).join('')}</div>`;
  const goes = [];   // where a search result's row is: [category, part, path]
  let trail = null;
  if (q) {
    const m = r => r.kind !== 'about' && ((r.t || '') + ' ' + (r.d || '') + ' ' + (r.kw || '')).includes(q);
    for (const s of secs) {
      const all = setAllRows(s);
      // a part found by its own name (or its other words) shows its rows
      const parts = new Set(s.subs.filter(p => (p.name + ' ' + (p.kw || '')).includes(q)).map(p => p.id));
      const found = all.filter(x => m(x.row) || (parts.has(x.part) && !x.path.length && x.row.t));
      const by = new Map(); for (const x of found) { const k = x.where; if (!by.has(k)) by.set(k, { x, rs: [] }); by.get(k).rs.push(x.row); }
      for (const [where, { x, rs }] of by) {
        goes.push([s.id, x.part, x.path]);
        html += `<h4><button class="setwhere" data-go="${goes.length - 1}">${esc(where)}</button></h4><div class="setcard">${rs.map(r => { rows.push(Object.assign({}, r, { _go: goes.length - 1 })); return setRowHtml(rows[rows.length - 1], rows.length - 1); }).join('')}</div>`;
      }
    }
    html = `<div class="sethd"><h2>חיפוש: ${esc(q)}</h2></div>` + (html || '<div class="setmuted" style="padding:20px 0">לא נמצאה הגדרה מתאימה</div>');
  } else {
    trail = setTrail(secs);
    const sec = trail[0].node, part = trail[1].node, node = trail[trail.length - 1].node;
    const reset = n => n.reset ? `<button class="setbtn setreset">${n.resetName || 'שחזור ברירת המחדל'}</button>` : '';
    if (trail.length > 2) {
      // inside a sub-page: the way back, and the page's own name
      const steps = trail.slice(0, -1).filter((t, k) => k !== 1 || (sec.subs.length > 1 && !sec.flat));
      html = `<div class="sethd"><div class="setcrumb"><button class="setback" title="חזרה" aria-label="חזרה">${ICON('prev')}</button>${steps.map((t, k) => `<button data-crumb="${trail.indexOf(t)}">${esc(t.name)}</button>${k < steps.length - 1 ? `<span class="sep">${ICON('next')}</span>` : ''}`).join('')}</div><h2>${esc(node.t)}${setTip(node.d)}${reset(node)}</h2></div>`
        + setGroups(node).map(groupHtml).join('');
    } else {
      const tabs = sec.subs.length > 1 && !sec.flat;
      html = `<div class="sethd"><h2>${sec.name}${setTip(sec.note)}${reset(sec)}</h2>${tabs ? `<div class="settabs" role="tablist">${sec.subs.map(p => `<button role="tab" data-part="${p.id}" class="${p === part ? 'on' : ''}" aria-selected="${p === part}">${p.name}</button>`).join('')}${reset(part)}</div>` : ''}</div>`
        + (tabs ? setGroups(part).map(groupHtml).join('')
          : sec.subs.map(p => (sec.subs.length > 1 ? `<h3 class="setpart">${p.name}${setTip(p.note)}</h3>` : '') + setGroups(p).map(groupHtml).join('')).join(''));
    }
  }
  $$('#okSet .setnav button[data-sec]').forEach(b => b.classList.toggle('on', !q && b.dataset.sec === SETW.cur));
  const body = $('#okSet .setbody'); body.innerHTML = html; body.scrollTop = 0;
  if (!q && SETW.anim) { body.classList.remove('slide-in', 'slide-back', 'fade-in'); void body.offsetWidth; body.classList.add(SETW.anim); }
  SETW.anim = '';
  if (trail) {
    const node = trail[trail.length - 1].node, sec = trail[0].node, part = trail[1].node;
    if (trail.length > 2) {
      $('.setback', body).onclick = () => { SETW.anim = 'slide-back'; SETW.path = SETW.path.slice(0, -1); setShow(); };
      $$('[data-crumb]', body).forEach(b => b.onclick = () => { SETW.anim = 'slide-back'; SETW.path = trail[+b.dataset.crumb].path; setShow(); });
    }
    $$('[data-part]', body).forEach(b => b.onclick = () => { SETW.sub[SETW.cur] = b.dataset.part; SETW.path = []; SETW.anim = 'fade-in'; setShow(); });
    // "back to the usual" of the page shown: the sub-page's, or the part's, or the whole category's (a reset that answers false did nothing)
    const rs = trail.length > 2 ? [node] : (sec.subs.length > 1 && !sec.flat ? [sec, part] : [sec]).filter(n => n.reset);
    $$('.setreset', body).forEach((b, k) => { const n = rs[k]; if (n && n.reset) b.onclick = async () => { if (await n.reset() === false) return; save(); applySettings(); rerender(); setShow(); toast('ברירת המחדל הוחזרה'); }; });
  }
  $$('[data-go]', body).forEach(b => b.onclick = () => setGoTo(goes[+b.dataset.go], []));
  const after = r => { applySettings(); save(); if (SET_REDRAW.has(r.k) || r.redraw) rerender(); if (r.after) r.after(); setPrevDraw(); if (r.sub && !q) setSubChanged(r, body); };
  // the arrow of a row with sub-settings folds them away or shows them
  $$('[data-exp]', body).forEach(b => b.onclick = e => {
    e.stopPropagation();
    const k = b.dataset.exp, g = b.closest('.setgrp'), open = !g.classList.contains('open');
    g.classList.toggle('open', open); b.setAttribute('aria-expanded', open);
    if (open) SETW.fold.delete(k); else SETW.fold.add(k);
  });
  if (SETW.opening) { const g = $(`.setgrp[data-g="${CSS.escape(SETW.opening)}"]`, body); SETW.opening = ''; if (g) requestAnimationFrame(() => requestAnimationFrame(() => g.classList.add('open'))); }
  $$('[data-i]', body).forEach(el => {
    const r = rows[+el.dataset.i]; if (!r) return;
    if (r.kind === 'toggle') el.onclick = () => { const v = !(r.on ? r.on() : !!setVal(r)); setPut(r, v); el.classList.toggle('on', v); el.setAttribute('aria-checked', v); after(r); };
    else if (r.kind === 'seg') $$('button', el).forEach(b => b.onclick = () => { const o = r.opts.find(([x]) => String(x) === b.dataset.v); setPut(r, o ? o[0] : b.dataset.v); $$('button', el).forEach(x => x.classList.toggle('on', x === b)); after(r); });
    else if (r.kind === 'select') el.onchange = () => { const o = r.opts.find(([x]) => String(x) === el.value); setPut(r, o ? o[0] : el.value); after(r); };
    else if (r.kind === 'num') el.onchange = () => { const v = Math.max(r.min, Math.min(r.max, Math.round(+el.value || 0))); el.value = v; setPut(r, v); after(r); };
    else if (r.kind === 'text') { el.oninput = () => { setPut(r, el.value); save(); if (r.live) r.live(el); }; el.onchange = () => after(r); }
    else if (r.kind === 'range') { el.oninput = () => { setPut(r, +el.value); el.nextElementSibling.textContent = el.value; applySettings(); save(); }; el.onchange = () => after(r); }
    else if (r.kind === 'page') {
      const go = () => { if (r._go != null) setGoTo(goes[r._go], [r.id]); else { SETW.anim = 'slide-in'; SETW.path = SETW.path.concat([r.id]); setShow(); } };
      el.onclick = e => { if (!e.target.closest('.seti,.setexp')) go(); };
      el.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); go(); } };
    }
    else if (r.kind === 'action') el.onclick = () => r.run();
    else if (r.kind === 'html' && r.wire) r.wire(el);
    else if (r.kind === 'font') el.onchange = () => { S[r.k] = el.value; after(r); };
    else if (r.kind === 'swfont') {
      const swb = $('.setsw', el), sl = $('select', el);
      swb.onclick = () => { const v = !r.on(); S[r.k] = v; swb.classList.toggle('on', v); swb.setAttribute('aria-checked', v); sl.disabled = !v; after(r); if (r.after) r.after(); };
      sl.onchange = () => { S[r.fk] = sl.value; after(r); if (r.after) r.after(); };
    }
    else if (r.kind === 'fontsz') {
      $('select', el).onchange = e => { S[r.k] = e.target.value; after(r); };
      $('[data-bold]', el).onclick = e => { S[r.bk] = !S[r.bk]; e.currentTarget.classList.toggle('on', S[r.bk]); e.currentTarget.setAttribute('aria-pressed', S[r.bk]); after(r); };
      const rg = $('input[type=range]', el); rg.oninput = () => { S[r.sk] = +rg.value; rg.nextElementSibling.textContent = rg.value; applySettings(); save(); }; rg.onchange = () => after(r);
    }
    else if (r.kind === 'themes') $$('[data-theme]', el).forEach(b => b.onclick = () => { S.theme = b.dataset.theme; $$('[data-theme]', el).forEach(x => x.classList.toggle('on', x === b)); applySettings(); save(); });
  });
}
// from a search result to its place: [category, part, path] and the sub-pages inside it
function setGoTo(at, more){
  SETW.q = ''; $('#okSet .setq input').value = '';
  SETW.cur = at[0]; SETW.sub[at[0]] = at[1]; SETW.path = at[2].concat(more); SETW.anim = 'slide-in'; setShow();
}
// the sample text follows every change (niqqud, teamim, the punctuation; the fonts and sizes are the page's own variables)
function setPrevDraw(){ $$('#okSet .setprev').forEach(el => { el.innerHTML = setPrevHtml(el.dataset.part); }); }
/** Draws the page shown again, keeping where it is scrolled (after a change that alters other rows). */
function setRedraw(){ const b = $('#okSet .setbody'), y = b ? b.scrollTop : 0; setShow(); if (b) b.scrollTop = y; }
/* the explanation behind an (i): one small card, shown under the icon the mouse is on (or that was clicked: then it
   stays until a click elsewhere) */
const SETTIP = { pin: null, t: 0 };
function setTipShow(b){
  let el = $('#setTip'); if (!el) { el = document.createElement('div'); el.id = 'setTip'; el.setAttribute('role', 'tooltip'); $('#okSet').appendChild(el); }
  el.innerHTML = SETW.tips[+b.dataset.tip] || ''; el.classList.add('on'); el.style.left = '0px'; el.style.top = '0px';
  const r = b.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, host = $('#okSet').getBoundingClientRect();
  const x = Math.max(host.left + 8, Math.min(r.left + r.width / 2 - w / 2, host.right - w - 8));
  const y = r.bottom + 8 + h > host.bottom - 8 ? r.top - h - 8 : r.bottom + 8;
  el.style.left = (x - host.left) + 'px'; el.style.top = (y - host.top) + 'px';
  $$('#okSet .seti.on').forEach(x => x.classList.remove('on')); b.classList.add('on');
}
function setTipHide(){ clearTimeout(SETTIP.t); SETTIP.pin = null; const el = $('#setTip'); if (el) el.classList.remove('on'); $$('#okSet .seti.on').forEach(x => x.classList.remove('on')); }
function setTipWire(w){
  w.addEventListener('mouseover', e => { const b = e.target.closest('.seti'); if (!b || SETTIP.pin) return; clearTimeout(SETTIP.t); SETTIP.t = setTimeout(() => setTipShow(b), 140); });
  w.addEventListener('mouseout', e => { const b = e.target.closest('.seti'); if (!b || SETTIP.pin || b.contains(e.relatedTarget)) return; setTipHide(); });
  w.addEventListener('focusin', e => { const b = e.target.closest('.seti'); if (b && !SETTIP.pin && b.matches(':focus-visible')) setTipShow(b); });
  w.addEventListener('focusout', e => { if (e.target.closest('.seti') && !SETTIP.pin) setTipHide(); });
  w.addEventListener('click', e => {
    const b = e.target.closest('.seti');
    if (!b) { if (SETTIP.pin && !e.target.closest('#setTip')) setTipHide(); return; }
    e.preventDefault(); e.stopPropagation();
    if (SETTIP.pin === b) setTipHide(); else { setTipHide(); setTipShow(b); SETTIP.pin = b; }
  }, true);
  $('.setbody', w).addEventListener('scroll', () => { if ($('#setTip.on')) setTipHide(); }, { passive: true });
}
function openSettings(sec){
  closePanel();
  let w = $('#okSet');
  if (!w) {
    w = document.createElement('div'); w.id = 'okSet';
    const secs = setSections(), nav = s => `<button data-sec="${s.id}">${ICON(s.icon)}<span>${s.name}</span></button>`;
    w.innerHTML = `<div class="setwin" role="dialog" aria-label="הגדרות">
      <nav class="setnav"><h1>הגדרות</h1><label class="setq">${ICON('search')}<input type="search" placeholder="חיפוש הגדרה" aria-label="חיפוש בהגדרות"></label>
        ${secs.filter(s => !s.end).map(nav).join('')}<div class="setnavsep"></div>${secs.filter(s => s.end).map(nav).join('')}</nav>
      <div class="setmain"><button class="setx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button><div class="setbody"></div></div>
    </div>`;
    document.body.appendChild(w);
    w.onclick = e => { if (e.target === w) setClose(); };
    $('.setx', w).onclick = setClose;
    $$('.setnav button', w).forEach(b => b.onclick = () => { SETW.q = ''; $('.setq input', w).value = ''; SETW.path = []; SETW.cur = b.dataset.sec; SETW.anim = 'fade-in'; setShow(); });
    $('.setq input', w).oninput = e => { SETW.q = e.target.value; setShow(); };
    setTipWire(w);
  }
  SETW.q = ''; $('.setq input', w).value = '';
  document.body.classList.add('set-open');
  if (Array.isArray(sec)) setShow(sec[0], sec.slice(1)); else if (sec) setShow(sec, []); else setShow();
}
function setClose(){ setTipHide(); document.body.classList.remove('set-open'); }
// Esc closes the settings from anywhere in them, however deep (the owner's wish: never a step back); a window
// opened above them closes first, and the settings stay. So the settings hear Esc LAST (the document, on the
// key's way back up): a dialog, the update window, "מה חדש", "כתבו לנו" take the key on its way down and stop
// it. On the way down this listener ran beside theirs, and one Esc closed the window and the settings under it.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !document.body.classList.contains('set-open')) return;
  if ($('#panel').classList.contains('open') || K5.pops.length) return;
  e.stopPropagation();
  setClose();
});
// every way into the settings opens this window; its look is reader/settings.css
