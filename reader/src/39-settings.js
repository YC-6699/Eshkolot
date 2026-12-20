/* =====================================================================
   חלון ההגדרות: חלון גדול עם סרגל צד (הגדרות מערכת, תצוגת הספרים, העתקה, תפריט ההקשר,
   ספרייה, חיפוש בקבצים, קיצורי מקשים), חיפוש בהגדרות,
   ומתגים / בוררים במקום תיבות סימון.  כל הגדרה נשמרת מיד.
   דפי משנה כמו בהגדרות של Windows ו־Android: שורה מסוג 'page' נכנסת לדף
   משלה (שורת נתיב למעלה וכפתור חזרה), והחיפוש בהגדרות מוצא גם את שורותיהם.
   שורה יכולה לקרוא ולכתוב ערך מקונן בעצמה (get / set) במקום S[k].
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
const SET_REDRAW = new Set(['nikud', 'teamim', 'punct', 'vn', 'flow', 'hashem', 'hashemV', 'elokim', 'fnMode', 'fn', 'mgSideAt', 'mgLowAt']);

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

/* The settings' sections. This file writes the sections themselves; a part of the program that has settings of its own
   (the frame, ספרי יסוד, the copy forms, the tools …) writes them in its own file, as a function that gets the sections
   and puts its rows into them: SET_MORE.push(secs => { … }). They run in the files' order, each on what those before it
   left (61-settings-moved.js joins three sections into הגדרות מערכת, and later parts look for that one). */
/** @type {((secs: Reader.Section[]) => void)[]} */
const SET_MORE = [];
function setSections(){
  const app = DESK.T;
  const close = () => setClose();
  const redraw = { after: () => setRedraw() };
  // footnotes: one switch for both the marks in the text and the commentaries' popup (S.fn and S.fnHide were two)
  const fnOn = () => S.fn !== false && !S.fnHide;
  /** @type {Reader.Section[]} */
  const secs = [
    // everything about how the books look and read is one section (the owner's wish: font, text, reading and מקראות גדולות were four)
    { id: 'text', name: 'תצוגת הספרים', icon: 'text', groups: [
      { name: 'כתב', rows: [
        fontRow('font', 'fs', 'fbold', 'גופן הספרים', 'הטקסט של הספרים עצמם', 14, 40),
        fontRow('cfont', 'cfs', 'cbold', 'גופן המפרשים', 'המפרשים שליד הטקסט ובמקראות גדולות', 12, 30),
        ...bookFsRows(),   // a size for each book apart (81-book-view.js)
        rng('lh', 'מרווח שורות', '', 1.2, 2.6, 0.05),
        Object.assign(sw('justify', 'יישור לשני הצדדים', 'שורות ישרות משני צידי העמוד'), { on: () => S.justify !== false }),
      ] },
      { name: 'ניקוד וטעמים', rows: [
        sw('nikud', 'ניקוד', ''),
        Object.assign(sw('teamim', 'טעמי המקרא', ''), { sub: () => [
          { kind: 'swfont', k: 'tfontOn', fk: 'tfont', t: 'גופן מיוחד לטקסט עם טעמים', d: 'רק לטקסט שיש בו טעמי המקרא. כשכבוי, הוא מוצג בגופן הספרים', on: () => S.tfontOn !== false, kw: 'גופן טעמים כתר Keter' },
        ] }),
        eshSdsRow(),   // one switch, and the Bible of אשכולות in its font (85-eshkolot-tanakh.ts)
        // shown unless turned off (81-book-view.js takes them out of the text shown)
        Object.assign(sw('punct', 'סימני פיסוק', 'פסיק, נקודה, נקודתיים, סימן שאלה וסימן קריאה שבתוך הטקסט'), { on: () => S.punct !== false, kw: 'פיסוק נקודות פסיקים' }),
      ] },
      { name: 'נוסח', rows: [
        page('hashem', 'שמות ה׳', 'איך שם הוי״ה ושם אלהים מוצגים בספרים', [
          { name: 'שם הוי״ה', rows: [
            seg('hashemV', 'הצגת שם הוי״ה', 'בכל הספרים: בתנ״ך, במפרשים ובשאר הספרים. הטקסט עצמו בספר לא משתנה', [['', 'כמו שכתוב'], ['h', 'ה׳'], ['ykvk', 'יקוק'], ['ydvd', 'ידוד'], ['yy', 'יי']]),
          ] },
          { name: 'שם אלהים', rows: [
            Object.assign(sw('elokim', 'אלקים במקום אלהים', 'גם בנטיות: אלקיך, אלקינו, לאלקים'), { redraw: true }),
          ] },
        ], { val: () => ({ '': 'כמו שכתוב', h: 'ה׳', ykvk: 'יקוק', ydvd: 'ידוד', yy: 'יי' })[S.hashemV || ''] + (S.elokim ? ', אלקים' : ''), kw: 'הויה יקוק ידוד אלקים כינוי', reset: () => { S.hashemV = ''; S.elokim = false; } }),
        sw('abb', 'פתיחת ראשי תיבות', ''),
        sw('censor', 'נוסח הצנזורה', 'במקום הנוסח המקורי'),
      ] },
      { name: 'מספרים וסימונים', rows: [
        sw('vn', 'מספרי פסוקים', ''), sw('aliyah', 'פרשות ועליות', ''), eshPoetryRow(),
        sw('par', 'פרשיות פתוחות וסתומות', 'הסימנים {פ} ו־{ס}'),
        sw('pg', 'עמודי הדפוס', 'בספרים מפרויקט פרידברג'),
        sw('emnm', 'עין משפט', 'סימני עין משפט נר מצוה'),
      ] },
      { name: 'הערות שוליים', rows: [
        Object.assign(sw('fn', 'הערות שוליים', 'מספר קטן בטקסט, ולחיצה עליו מציגה את ההערה'), { on: fnOn, set: v => { S.fn = v; S.fnHide = !v; }, redraw: true, sub: () => [
          Object.assign(seg('fnMode', 'מקום ההערות', '', [['popup', 'בחלון קופץ'], ['pane', 'בתחתית הפסקה'], ['bottom', 'בסוף הפרק'], ['inline', 'בתוך הטקסט']]), {
            get: () => S.fninline ? 'inline' : (S.fnMode || 'popup'),
            set: v => { if (v === 'inline') { S.fninline = true; S.fnMode = 'popup'; } else { S.fninline = false; S.fnMode = v; } }, redraw: true }),
        ] }),
      ] },
      { name: 'קריאה', rows: [
        sw('flow', 'פסוקים ברצף', 'הפסוקים זה אחר זה, כמו בספר, ולא כל פסוק בשורה'),
        sw('infinite', 'גלילה רציפה', 'בסוף הפרק נטען הפרק הבא, בלי ללחוץ'),
        page('mg', 'טקסטים מרובים', 'הטקסט עם מפרש אחד או עם כמה מפרשים, תרגומים והערות', [
          { name: 'הפריסה', rows: [
            Object.assign(seg('mgPos', 'מקום המפרשים', 'בתצוגת "מפרשים". מסביב: גם לצד הטקסט וגם מתחתיו (וכל מפרש אפשר להעביר בכפתור שליד שמו). גודל החלקים: בגרירת הקווים שביניהם', [['around', 'מסביב לטקסט'], ['side', 'לצד הטקסט'], ['below', 'מתחת לטקסט']]), { get: () => S.mgPos || 'around', redraw: true }),
            Object.assign(sw('mgTr', 'תרגומים לצד הטקסט', 'כל תרגום בטור משלו, פסוק מול פסוק; תרגום עם מקור – המקור והתרגום בשני טורים'), { on: () => S.mgTr !== false, redraw: true }),
            rng('mgcols', 'טורים לכל היותר', 'בכל חלק; כשיש מקום. בחלון צר פחות', 1, 4),
            Object.assign(sw('sync', 'עוקבים אחרי הקריאה', 'בגלילת הטקסט מוצגים המפרשים של מה שבראש המסך'), { on: () => S.sync !== false }),
          ] },
          { name: 'צד החלוניות', rows: [
            Object.assign(seg('mgSideAt', 'חלונית לצד הטקסט', 'בכל התצוגות: מפרש אחד בחלונית בצד, ומפרשים לצד הטקסט', [['left', 'משמאל לטקסט'], ['right', 'מימין לטקסט']]), { get: () => S.mgSideAt || 'left', redraw: true }),
            Object.assign(seg('mgLowAt', 'חלונית מעל הטקסט או מתחתיו', 'בכל התצוגות: מפרש אחד בחלונית למטה, ומפרשים מתחת לטקסט', [['below', 'מתחת לטקסט'], ['above', 'מעל הטקסט']]), { get: () => S.mgLowAt || 'below', redraw: true }),
          ] },
          { name: 'סדר המפרשים', rows: [
            Object.assign(sw('sortChrono', 'לפי סדר הדורות', 'כבוי: בסדר שבו נבחרו'), { on: () => S.sortChrono !== false, redraw: true }),
          ] },
        ], { val: () => ({ side: 'לצד הטקסט', below: 'מתחת לטקסט' }[S.mgPos] || 'מסביב לטקסט') + ' · עד ' + Math.min(4, S.mgcols) + ' טורים', kw: 'מקראות גדולות מפרשים מפרש אחד חלונית הערות טורים פריסה צד ימין שמאל מעל מתחת מסביב תרגום מקור', reset: () => { Object.assign(S, { mgPos: 'around', mgTr: true, mgcols: DEF.mgcols, sync: true, sortChrono: true, mgSplit: 44, mgSideW: 58, mgWhere: {}, mgOrder: {}, mgSrc: {}, mgSideAt: 'left', mgLowAt: 'below' }); } }),
      ] },
    ] },
    { id: 'ctx', name: 'תפריט ההקשר', icon: 'list', groups: [
      { name: 'מתי נפתח', rows: [
        Object.assign(sw('ctxmenu', 'בלחיצה ימנית', 'על טקסט בספר'), { on: () => S.ctxmenu !== false }),
        Object.assign(sw('selMenu', 'כשמסמנים טקסט', 'בלי לחיצה ימנית'), { on: () => S.selMenu !== false }),
        sw('dictClick', 'מילון בלחיצה כפולה על מילה', 'לחיצה כפולה על מילה בספר פותחת אותה במילון'),
      ] },
      { name: 'הזרחה', rows: [
        { kind: 'html', t: 'צבעי ההזרחה', d: 'לחיצה מסתירה או מחזירה צבע', html: () => `<div class="hlpick">${HL_COLORS.map(([c, n], i) => `<button data-hl="${i}" class="${(S.hlHide || []).includes(i) ? 'off' : ''}" title="${n}"><i style="background:${c}"></i></button>`).join('')}</div>`, wire: box => $$('[data-hl]', box).forEach(b => b.onclick = () => { const i = +b.dataset.hl; S.hlHide = (S.hlHide || []).includes(i) ? S.hlHide.filter(x => x !== i) : (S.hlHide || []).concat([i]); save(); setRedraw(); }) },
      ] },
    ] },
    { id: 'lib', name: 'ספרייה', icon: 'library', groups: [
      { name: 'הספרים', rows: [
        act('מקומות הספרייה', 'הספריות להורדה, ספרייה שקיבלתם והתיקיות שלך', 'ניהול', () => { close(); fxSetup(); }, { pri: true }),
        act('הוספת ספרים', 'Word, PDF או טקסט, גם בגרירה לחלון', 'הוספה', () => openAddBooks()),
        act('סריקה מחדש', 'קריאה מחדש של כל התיקיות', 'סריקה', async () => { await scanLibrary(); afterScan(); toast('הספרייה עודכנה'); }),
        ...(app ? [Object.assign(sw('packAuto', 'עדכון הספריות מעצמן', 'בכל הפעלה התוכנה בודקת אם יש ספרים חדשים או מתוקנים, ומורידה רק את השינויים'), { on: () => S.packAuto !== false })] : []),
        // a pack book that is a more exact text of another pack's book (the extra books' כתאב אלתאג' commentaries) is
        // served under that book's name and place (libscan.rs); such books are never listed themselves
        ...(app ? [Object.assign(sw('exactTexts', 'שימוש בטקסטים מדוייקים יותר היכן שקיים', 'ספר שיש לו נוסח מדוייק יותר במאגר "ספרים שאינם באוצריא" נפתח בנוסח הזה, באותו שם ובאותו מקום ברשימה'),
          { on: () => S.exactTexts !== false, kw: 'כתאב אלתאג נוסח מדויק מפרשים', after: async () => { if (!LIB.ready) return; await scanLibrary(); afterScan(); } })] : []),
      ] },
      { name: 'קליטה אוטומטית', rows: [
        htm('תיקיות קליטה', 'קובץ שמועתק לתיקייה מסומנת נקלט לבד', () => {
          const rs = LIB.roots.filter(r => r.handle && r.handle.kind !== 'file' && !r.added);
          return rs.length ? `<div class="setchips">${rs.map(r => `<button class="setchip ${(S.watch || []).includes(r.name) ? 'on' : ''}" data-watch="${esc(r.name)}">${esc(r.name)}</button>`).join('')}</div>` : '<span class="setmuted">אין תיקיות</span>';
        }, box => $$('[data-watch]', box).forEach(b => b.onclick = () => {
          b.classList.toggle('on'); S.watch = $$('[data-watch].on', box).map(x => x.dataset.watch); save(); startWatch();
        })),
      ] },
      { name: 'אינדקס החיפוש', rows: [
        htm('מצב האינדקס', 'התוכנה בונה אותו לבד ומעדכנת כל ספר חדש או שהשתנה. ממנו החיפוש בספרייה ו"מצוטט ב…" ליד כל פסוק', () => {
          const s = FAST.st; if (!s || !s.books) return '<span class="setmuted">ממתין לספרייה</span>';
          return `<span class="setmuted">${s.pending ? `בבנייה · ${s.ok.toLocaleString()} מתוך ${(s.books - s.skip.length).toLocaleString()} ספרים` : `מוכן · ${s.ok.toLocaleString()} ספרים`}</span>`;
        }),
      ] },
    ] },
    // the program's own look (not the books'): the theme, and how the window works (52-frame-settings.js adds its rows)
    { id: 'app', name: 'כללי', icon: 'palette', groups: [
      { name: 'ערכת נושא', rows: [{ kind: 'themes', t: 'ערכת נושא', d: 'צבעי החלון, הדף והטקסט' }] },
    ] },
    { id: 'keys', name: 'קיצורי מקשים', icon: 'keyboard', groups: [], make: () => keysGroups() },   // 80-shortcuts.js: every action and its keys, chosen by the user
    bkSection(),
    { id: 'about', name: 'עזרה ואודות', icon: 'info', groups: [
      { name: '', rows: [{ kind: 'about', t: 'אודות @@APP_NAME@@', d: '' }] },
      { name: 'עזרה', rows: [
        act('מדריך לתוכנה', 'הסבר על כל חלקי התוכנה, עם תמונות', 'פתיחה', () => { close(); openInNewTab({ guide: 1 }); }),
      ] },
      { name: 'עדכוני התוכנה', rows: app ? [
        act('בדיקת עדכונים', 'גרסה מותקנת: @@APP_VERSION@@', 'בדיקה', () => openUpdatePanel(), { pri: true }),
        Object.assign(sw('updAuto', 'בדיקה בכל הפעלה', 'בדיקה אם יצאה גרסה חדשה'), { on: () => S.updAuto !== false, after: () => updCloseChanged(), sub: () => [
          Object.assign(sw('updClose', 'התקנה בסגירת התוכנה', 'גרסה חדשה יורדת ברקע ומותקנת כשסוגרים את התוכנה, בלי לחיצה. כשזה כבוי מופיעה הודעה, ומעדכנים בלחיצה'),
            { on: () => S.updClose !== false, after: () => updCloseChanged() }),
        ] }),
      ] : [htm('גרסה', '', () => '<span class="setmuted">@@APP_VERSION@@</span>')] },
    ] },
  ];
  for (const more of SET_MORE) more(secs);
  return secs;
}

/* ---------- drawing ---------- */
const SETW = { cur: 'sys', q: '', path: [], anim: '', fold: new Set(), opening: '' };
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
// sections that were merged into others: an old way in still finds its place
const SET_MOVED = { look: ['text'], read: ['text'], mg: ['text', 'mg'], app: ['sys'], backup: ['sys'], about: ['sys'] };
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
function setRowHtml(r, i){
  const head = `<div class="sett"><b>${r.t}</b>${r.d ? `<small>${r.d}</small>` : ''}</div>`;
  const on = r.on ? r.on() : !!setVal(r);
  let ctl = '';
  if (r.kind === 'toggle') ctl = `<button class="setsw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(r.t)}" data-i="${i}"><i></i></button>`;
  else if (r.kind === 'page') { const v = r.val ? r.val() : ''; return `<button class="setrow setpage" data-i="${i}">${head}${v ? `<span class="setval">${esc(v)}</span>` : ''}<span class="setgo">${ICON('next')}</span></button>`; }
  else if (r.kind === 'select') { const v = String(setVal(r) ?? r.opts[0][0]); ctl = `<select class="setsel" data-i="${i}" aria-label="${esc(r.t)}">${r.opts.map(([x, n]) => `<option value="${esc(String(x))}" ${v === String(x) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`; }
  else if (r.kind === 'num') ctl = `<input type="number" class="setnum" min="${r.min}" max="${r.max}" value="${esc(String(setVal(r) ?? r.min))}" data-i="${i}" aria-label="${esc(r.t)}">`;
  else if (r.kind === 'text') ctl = `<input type="text" class="settxt${r.wide ? ' wide' : ''}" value="${esc(String(setVal(r) ?? ''))}" data-i="${i}" dir="${r.dir || 'rtl'}" aria-label="${esc(r.t)}"${r.ph ? ` placeholder="${esc(r.ph)}"` : ''}>`;
  else if (r.kind === 'seg') { const v = String(setVal(r) ?? r.opts[0][0]); ctl = `<div class="setseg" data-i="${i}">${r.opts.map(([x, n]) => `<button data-v="${esc(String(x))}" class="${v === String(x) ? 'on' : ''}">${n}</button>`).join('')}</div>`; }
  else if (r.kind === 'range') ctl = `<div class="setrng"><input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${setVal(r)}" data-i="${i}" aria-label="${esc(r.t)}"><output>${setVal(r)}</output></div>`;
  else if (r.kind === 'action') ctl = `<button class="setbtn ${r.pri ? 'pri' : ''} ${r.danger ? 'danger' : ''}" data-i="${i}">${r.btn}</button>`;
  else if (r.kind === 'html' && r.wideRow) return `<div class="setrow wide">${r.t ? head : ''}<div class="setctl wide" data-i="${i}">${r.html()}</div></div>`;
  else if (r.kind === 'html') ctl = `<div class="setctl" data-i="${i}">${r.html()}</div>`;
  else if (r.kind === 'fontsz') { ctl = `<div class="setfont"><select class="setsel" data-font="${r.k}" aria-label="${esc(r.t)}">${setFontOpts(r.k)}</select><button class="setbold ${S[r.bk] ? 'on' : ''}" data-bold aria-pressed="${!!S[r.bk]}" title="מודגש" aria-label="${esc(r.t)} מודגש">B</button><div class="setrng"><input type="range" min="${r.min}" max="${r.max}" step="1" value="${S[r.sk]}" aria-label="${esc(r.t.replace('גופן', 'גודל'))}"><output>${S[r.sk]}</output></div></div>`; setFontsLoad(); return `<div class="setrow setrow-font" data-i="${i}">${head}${ctl}</div>`; }
  else if (r.kind === 'swfont') { ctl = `<div class="setfont"><select class="setsel" data-font="${r.fk}" aria-label="${esc(r.t)}" ${on ? '' : 'disabled'}>${setFontOpts(r.fk)}</select><button class="setsw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(r.t)}"><i></i></button></div>`; setFontsLoad(); return `<div class="setrow" data-i="${i}">${head}${ctl}</div>`; }
  else if (r.kind === 'font') { ctl = `<select class="setsel" data-i="${i}" data-font="${r.k}" aria-label="${esc(r.t)}">${setFontOpts(r.k)}</select>`; setFontsLoad(); }
  else if (r.kind === 'themes') return `<div class="setrow wide" data-i="${i}">${head}<div class="setthemes">${SET_THEMES.map(([id, n, fr, pg, ink, ac]) =>
    `<button data-theme="${id}" class="${(S.theme || 'clear') === id ? 'on' : ''}"><span class="prev" style="background:${fr}"><span style="background:${pg};color:${ink}"><b style="background:${ac}"></b><i style="background:${ink}"></i><i style="background:${ink}"></i></span></span>${n}</button>`).join('')}</div></div>`;
  else if (r.kind === 'about') return `<div class="setrow wide setabout">${aboutCard()}</div>`;
  return `<div class="setrow">${head}${ctl}</div>`;
}
/** the groups of a section or of a sub-page
    @param {Reader.Section | Reader.Row} pg
    @returns {Reader.Group[]} */
const setGroups = pg => ('make' in pg && pg.make ? pg.make() : typeof pg.groups === 'function' ? pg.groups() : pg.groups) || [];
// the section and the sub-pages of SETW.path: [{ name, node, path }] (a path that no longer exists is cut where it stops)
function setTrail(secs){
  const s = secs.find(x => x.id === SETW.cur) || secs[0]; SETW.cur = s.id;
  const trail = [{ name: s.name, node: s, path: [] }];
  for (let k = 0; k < SETW.path.length; k++) {
    const id = SETW.path[k], cur = trail[trail.length - 1].node;
    let pg = null;
    // a sub-page may also be a derived setting of a row (its sub)
    const find = rows => { for (const r of rows) { if (r.kind === 'page' && r.id === id) return r; if (r.sub) { const x = find(r.sub() || []); if (x) return x; } } return null; };
    for (const g of setGroups(cur)) { pg = find(g.rows); if (pg) break; }
    if (!pg) { SETW.path = SETW.path.slice(0, k); break; }
    trail.push({ name: pg.t, node: pg, path: SETW.path.slice(0, k + 1) });
  }
  return trail;
}
// every row of a section and of its sub-pages, for the search: [{ where, row, path }]
function setAllRows(sec){
  const out = [];
  const walk = (node, where, path) => { for (const g of setGroups(node)) for (const r of g.rows) {
    out.push({ where: where + (g.name ? ' · ' + g.name : ''), row: r, path });
    if (r.sub) for (const c of r.sub()) out.push({ where: where + (g.name ? ' · ' + g.name : '') + ' › ' + r.t, row: c, path });
    if (r.kind === 'page') walk(r, where + ' › ' + r.t, path.concat([r.id]));
  } };
  walk(sec, sec.name, []);
  return out;
}
/** Shows a section (`id`), or keeps the one shown; `path` = the sub-pages inside it (left as it is when not given). */
function setShow(id, path){
  if (!$('#okSet')) return;
  if (id && SET_MOVED[id]) { path = SET_MOVED[id].slice(1).concat(path || []); id = SET_MOVED[id][0]; }
  if (id && id !== SETW.cur) SETW.path = [];
  SETW.cur = id || SETW.cur;
  if (path) SETW.path = path.slice();
  const secs = setSections(), rows = [];
  const q = SETW.q.trim();
  let html = '';
  // a row with settings that follow from it (sub): they are drawn inside it, as in Windows, and fold away when it is off
  const rowHtml = r => {
    rows.push(r); const h = setRowHtml(r, rows.length - 1);
    if (!r.sub || q) return h;
    const key = setSubKey(r), on = setSubOn(r), kids = on ? r.sub() : [];
    if (!kids.length) return `<div class="setgrp" data-g="${esc(key)}">${h}</div>`;
    const open = !SETW.fold.has(key) && SETW.opening !== key;
    const exp = `<button class="setexp" data-exp="${esc(key)}" aria-expanded="${open}" title="${open ? 'הסתרת ההגדרות שבתוכה' : 'הצגת ההגדרות שבתוכה'}">${setSubSum(kids) ? `<span class="setsum">${esc(setSubSum(kids))}</span>` : ''}${ICON('chev')}</button>`;
    return `<div class="setgrp has ${open ? 'open' : ''}" data-g="${esc(key)}">${h.replace(/<\/(div|button)>$/, exp + '</$1>')}<div class="setsubw"><div class="setsub">${kids.map(rowHtml).join('')}</div></div></div>`;
  };
  const groupHtml = (g) => `${g.name ? `<h4>${g.name}</h4>` : ''}${g.note ? `<div class="setnote">${g.note}</div>` : ''}<div class="setcard">${g.rows.map(rowHtml).join('')}</div>`;
  const goes = [];   // where a search result's row is: [section, path]
  let trail = null;
  if (q) {
    const m = r => r.kind !== 'about' && (r.t + ' ' + (r.d || '') + ' ' + (r.kw || '')).includes(q);
    for (const s of secs) {
      const found = setAllRows(s).filter(x => m(x.row));
      const by = new Map(); for (const x of found) { const k = x.where; if (!by.has(k)) by.set(k, { x, rs: [] }); by.get(k).rs.push(x.row); }
      for (const [where, { x, rs }] of by) {
        goes.push([s.id, x.path]);
        html += `<h4><button class="setwhere" data-go="${goes.length - 1}">${esc(where)}</button></h4><div class="setcard">${rs.map(r => { rows.push(Object.assign({}, r, { _go: goes.length - 1 })); return setRowHtml(rows[rows.length - 1], rows.length - 1); }).join('')}</div>`;
      }
    }
    html = `<h2>חיפוש: ${esc(q)}</h2>` + (html || '<div class="setmuted" style="padding:20px 0">לא נמצאה הגדרה מתאימה</div>');
  } else {
    trail = setTrail(secs);
    const node = trail[trail.length - 1].node;
    const head = trail.length > 1
      ? `<div class="setcrumb"><button class="setback" title="חזרה" aria-label="חזרה">${ICON('prev')}</button>${trail.map((t, k) => k < trail.length - 1 ? `<button data-crumb="${k}">${esc(t.name)}</button>${k < trail.length - 2 ? `<span class="sep">${ICON('next')}</span>` : ''}` : '').join('')}</div><h2>${esc(node.t)}${node.reset ? `<button class="setbtn setreset">שחזור ברירת המחדל</button>` : ''}</h2>${node.d && node.dd !== false ? `<div class="setlead">${node.d}</div>` : ''}`
      : `<h2>${node.name}</h2>`;
    html = head + setGroups(node).map(groupHtml).join('');
  }
  $$('#okSet .setnav button').forEach(b => b.classList.toggle('on', !q && b.dataset.sec === SETW.cur));
  const body = $('#okSet .setbody'); body.innerHTML = html; body.scrollTop = 0;
  if (!q && SETW.anim) { body.classList.remove('slide-in', 'slide-back'); void body.offsetWidth; body.classList.add(SETW.anim); }
  SETW.anim = '';
  if (trail && trail.length > 1) {
    $('.setback', body).onclick = () => { SETW.anim = 'slide-back'; setShow(null, SETW.path.slice(0, -1)); };
    $$('[data-crumb]', body).forEach(b => b.onclick = () => { SETW.anim = 'slide-back'; setShow(null, trail[+b.dataset.crumb].path); });
    const node = trail[trail.length - 1].node;
    if (node.reset) $('.setreset', body).onclick = () => { node.reset(); save(); applySettings(); rerender(); setShow(); toast('ברירת המחדל הוחזרה'); };
  }
  $$('[data-go]', body).forEach(b => b.onclick = () => { const [sid, path] = goes[+b.dataset.go]; SETW.q = ''; $('#okSet .setq input').value = ''; SETW.cur = sid; SETW.anim = 'slide-in'; setShow(null, path); });
  const after = r => { applySettings(); save(); if (SET_REDRAW.has(r.k) || r.redraw) rerender(); if (r.after) r.after(); if (r.sub && !q) setSubChanged(r, body); };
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
    else if (r.kind === 'page') el.onclick = () => {
      if (r._go != null) { const [sid, path] = goes[r._go]; SETW.q = ''; $('#okSet .setq input').value = ''; SETW.cur = sid; SETW.anim = 'slide-in'; setShow(null, path.concat([r.id])); return; }
      SETW.anim = 'slide-in'; setShow(null, SETW.path.concat([r.id]));
    };
    else if (r.kind === 'action') el.onclick = () => r.run();
    else if (r.kind === 'html' && r.wire) r.wire(el);
    else if (r.kind === 'font') el.onchange = () => { S[r.k] = el.value; after(r); };
    else if (r.kind === 'swfont') {
      const swb = $('.setsw', el), sl = $('select', el);
      swb.onclick = () => { const v = !r.on(); S[r.k] = v; swb.classList.toggle('on', v); swb.setAttribute('aria-checked', v); sl.disabled = !v; after(r); };
      sl.onchange = () => { S[r.fk] = sl.value; after(r); };
    }
    else if (r.kind === 'fontsz') {
      $('select', el).onchange = e => { S[r.k] = e.target.value; after(r); };
      $('[data-bold]', el).onclick = e => { S[r.bk] = !S[r.bk]; e.currentTarget.classList.toggle('on', S[r.bk]); e.currentTarget.setAttribute('aria-pressed', S[r.bk]); after(r); };
      const rg = $('input[type=range]', el); rg.oninput = () => { S[r.sk] = +rg.value; rg.nextElementSibling.textContent = rg.value; applySettings(); save(); }; rg.onchange = () => after(r);
    }
    else if (r.kind === 'themes') $$('[data-theme]', el).forEach(b => b.onclick = () => { S.theme = b.dataset.theme; $$('[data-theme]', el).forEach(x => x.classList.toggle('on', x === b)); applySettings(); save(); });
  });
}
/** Draws the page shown again, keeping where it is scrolled (after a change that alters other rows). */
function setRedraw(){ const b = $('#okSet .setbody'), y = b ? b.scrollTop : 0; setShow(); if (b) b.scrollTop = y; }
function openSettings(sec){
  closePanel();
  let w = $('#okSet');
  if (!w) {
    w = document.createElement('div'); w.id = 'okSet';
    w.innerHTML = `<div class="setwin" role="dialog" aria-label="הגדרות">
      <nav class="setnav"><h1>הגדרות</h1>${setSections().map(s => `<button data-sec="${s.id}">${ICON(s.icon)}<span>${s.name}</span></button>`).join('')}</nav>
      <div class="setmain"><div class="settop"><label class="setq">${ICON('search')}<input type="search" placeholder="חיפוש בהגדרות" aria-label="חיפוש בהגדרות"></label><button class="setx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button></div><div class="setbody"></div></div>
    </div>`;
    document.body.appendChild(w);
    w.onclick = e => { if (e.target === w) setClose(); };
    $('.setx', w).onclick = setClose;
    $$('.setnav button', w).forEach(b => b.onclick = () => { SETW.q = ''; $('.setq input', w).value = ''; SETW.path = []; setShow(b.dataset.sec); });
    $('.setq input', w).oninput = e => { SETW.q = e.target.value; setShow(); };
  }
  SETW.q = ''; $('.setq input', w).value = '';
  document.body.classList.add('set-open');
  if (Array.isArray(sec)) setShow(sec[0], sec.slice(1)); else { if (sec) SETW.path = []; setShow(sec || SETW.cur); }
}
function setClose(){ document.body.classList.remove('set-open'); }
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

// every way into the settings opens this window

/* ---------- the look of the sub-pages and of the new kinds of rows ---------- */
{
  const st = document.createElement('style');
  st.textContent = `
.setpage{width:100%;border:0;background:transparent;color:inherit;font:inherit;text-align:start;cursor:pointer}
.setfont{flex:none;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end}
.setfont .setsel:disabled{opacity:.5}
/* a row and the settings that follow from it: one block, the sub-settings inside it under a thin line of the brand's colour */
.setcard > * + .setgrp,.setgrp + .setrow,.setgrp + .setgrp{border-top:1px solid var(--line)}
.setgrp > .setrow{position:relative}
.setexp{flex:none;display:flex;align-items:center;gap:8px;border:0;background:transparent;color:var(--muted);font:inherit;font-size:13px;padding:6px;border-radius:7px;cursor:pointer;order:9}
.setexp:hover{background:var(--hov);color:var(--ink)}
.setexp .ic{width:16px;height:16px;transition:transform .22s}
.setgrp.open .setexp .ic{transform:rotate(180deg)}
.setgrp.open .setsum{display:none}
.setsum{max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.setsubw{display:grid;grid-template-rows:0fr;transition:grid-template-rows .22s ease}
.setgrp.open .setsubw{grid-template-rows:1fr}
.setsub{min-height:0;overflow:hidden;margin-inline-start:30px;border-inline-start:2px solid var(--brand,var(--accent));background:var(--box)}
.setgrp.open .setsub{margin-bottom:12px;margin-inline-end:18px;border-radius:0 8px 8px 0}
.setsub > .setrow,.setsub > .setgrp > .setrow{min-height:48px;padding:9px 16px}
.setsub .sett b{font-weight:500}
.setsub > * + *{border-top:1px solid var(--line)}
.setfont .setsel{min-width:190px;max-width:240px}
.setfont .setrng input{width:150px}
.setbold{flex:none;width:32px;height:32px;border:1px solid var(--line);border-radius:8px;background:var(--box);color:var(--ink);font:bold 15px/1 Georgia,serif;cursor:pointer}
.setbold:hover{background:var(--hov)}
.setbold.on{background:var(--accent2);border-color:var(--accent2);color:#fff}
.setpage:hover{background:var(--hov)}
.setval{flex:none;max-width:45%;color:var(--muted);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.setgo{flex:none;color:var(--muted);display:flex}
.setgo .ic{width:16px;height:16px}
.setcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:2px;margin:6px 0 2px;font-size:13px;color:var(--muted)}
.setcrumb button{border:0;background:transparent;color:var(--muted);font:inherit;padding:3px 6px;border-radius:6px;cursor:pointer}
.setcrumb button:hover{background:var(--hov);color:var(--ink)}
.setcrumb .setback{display:flex;align-items:center;justify-content:center;width:30px;height:30px;margin-inline-end:6px;border:1px solid var(--line);border-radius:50%}
.setcrumb .setback .ic,.setcrumb .sep .ic{width:14px;height:14px}
.setcrumb .sep{display:flex;opacity:.6}
.setbody h2{display:flex;align-items:center;gap:12px}
.setbody h2 .setreset{margin-inline-start:auto;font-weight:400}
.setlead{color:var(--muted);font-size:13.5px;margin:-10px 2px 14px;line-height:1.6}
.setnote{color:var(--muted);font-size:12.5px;margin:-2px 4px 8px;line-height:1.6}
.setwhere{border:0;background:transparent;color:inherit;font:inherit;padding:0;cursor:pointer;text-align:start}
.setwhere:hover{text-decoration:underline}
.setctl.wide{max-width:none}
.setnum{flex:none;width:70px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--box);color:var(--ink);font-size:13px;text-align:center}
.settxt{flex:none;width:120px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--box);color:var(--ink);font-size:13px}
.settxt.wide{width:min(360px,50vw)}
.setbody.slide-in{animation:setIn .18s ease-out}
.setbody.slide-back{animation:setBack .18s ease-out}
@keyframes setIn{from{opacity:.3;transform:translateX(-24px)}to{opacity:1;transform:none}}
@keyframes setBack{from{opacity:.3;transform:translateX(24px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.setbody.slide-in,.setbody.slide-back{animation:none}}
`;
  document.head.appendChild(st);
}
