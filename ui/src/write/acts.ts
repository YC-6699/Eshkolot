// Everything the editor can be asked to do, by name: ONE list, from which the quick access strip, the panes' rows
// and every button's tip are made (the owner's design, Dec 28 2026: a right-hand bar of a few panes, and a thin
// strip to which ANY action may be pinned). An action's `id` is what `cmd` of main.ts gets.
import { HOST, esc, icon } from './host.ts';

export interface Act {
  id: string;
  name: string;
  /** one line that says what it does (the tip, under the name) */
  tip: string;
  key?: string;
  ic: string;
  /** a button with a value written on it and a list under it (the style, the font, the size) */
  drop?: string;
  /** which things it belongs with: a thin line stands between two groups in the strip */
  g: string;
}

const A = (id: string, name: string, tip: string, ic: string, g: string, key?: string, drop?: string): Act => {
  const a: Act = { id, name, tip, ic, g };
  if (key) a.key = key;
  if (drop) a.drop = drop;
  return a;
};

export const ACTS: Act[] = [
  A('undo', 'ביטול', 'מבטל את הפעולה האחרונה.', 'wundo', 'edit', 'Ctrl+Z'),
  A('redo', 'ביצוע שוב', 'מחזיר את הפעולה שבוטלה.', 'wredo', 'edit', 'Ctrl+Y'),
  A('paint', 'העתקת עיצוב', 'מעתיק את העיצוב של המקום שהסמן בו. אחר כך מסמנים מילים אחרות, והן מקבלות אותו.', 'wpaint', 'edit', 'Ctrl+Shift+C'),
  A('style', 'סגנון', 'הסגנון של הפסקה שהסמן בה.', 'wstyle', 'style', '', 'wstyle'),
  A('font', 'גופן', 'הגופן של המילים המסומנות.', 'wfont', 'style', '', 'wfontb'),
  A('size', 'גודל', 'גודל האותיות של המילים המסומנות.', 'wfont', 'style', '', 'wsize'),
  A('strong', 'מודגש', 'מדגיש את המילים המסומנות.', 'wbold', 'letters', 'Ctrl+B'),
  A('em', 'נטוי', 'מטה את המילים המסומנות.', 'witalic', 'letters', 'Ctrl+I'),
  A('underline', 'קו תחתון', 'קו מתחת למילים המסומנות.', 'wunder', 'letters', 'Ctrl+U'),
  A('strike', 'קו חוצה', 'קו שעובר על המילים המסומנות.', 'wstrike', 'letters'),
  A('sup', 'כתב עילי', 'אותיות קטנות, מעל השורה.', 'wsup', 'letters'),
  A('sub', 'כתב תחתי', 'אותיות קטנות, מתחת לשורה.', 'wsub', 'letters'),
  A('color', 'צבע האותיות', 'צובע את המילים המסומנות.', 'wcolor', 'letters'),
  A('bg', 'צבע רקע', 'רקע צבעוני מאחורי המילים המסומנות.', 'whilite', 'letters'),
  A('clear', 'ניקוי העיצוב', 'מסיר מהמילים המסומנות כל עיצוב שנעשה ביד. הסגנון נשאר.', 'wclear', 'letters'),
  A('al-right', 'יישור לימין', 'השורות מתחילות בימין.', 'walignr', 'par', 'Ctrl+R'),
  A('al-center', 'מרכוז', 'השורות באמצע.', 'walignc', 'par', 'Ctrl+E'),
  A('al-left', 'יישור לשמאל', 'השורות מתחילות בשמאל.', 'walignl', 'par', 'Ctrl+L'),
  A('al-justify', 'לשני הצדדים, שורה אחרונה לימין', 'כל שורה מגיעה משוליים לשוליים, והשורה האחרונה של הפסקה מתחילה בימין.', 'walignj', 'par', 'Ctrl+J'),
  A('al-last', 'לשני הצדדים, שורה אחרונה באמצע', 'כל שורה מגיעה משוליים לשוליים, והשורה האחרונה של הפסקה עומדת באמצע.', 'walignjc', 'par'),
  A('al-full', 'לשני הצדדים, גם השורה האחרונה', 'כל שורה מגיעה משוליים לשוליים, וגם השורה האחרונה של הפסקה נמתחת.', 'walignjf', 'par'),
  A('open', 'מילת פתיחה גדולה', 'המילה הראשונה של הפסקה גדולה, בגובה שורה אחת או כמה שורות.', 'wopen', 'par'),
  A('ul', 'רשימת תבליטים', 'כל פסקה נפתחת בנקודה.', 'wul', 'list'),
  A('ol', 'רשימה ממוספרת', 'כל פסקה נפתחת במספר.', 'wol', 'list'),
  A('olheb', 'רשימה באותיות', 'כל פסקה נפתחת באות: א, ב, ג.', 'wolheb', 'list'),
  A('outdent', 'הקטנת הכניסה', 'מקרב את הפסקה לשוליים.', 'woutdent', 'list', 'Shift+Tab'),
  A('indent', 'הגדלת הכניסה', 'מרחיק את הפסקה מהשוליים.', 'windent', 'list', 'Tab'),
  A('note', 'הערה', 'הערה עם סימן, במקום שהסמן בו.', 'wnote', 'notes', 'Ctrl+Alt+F'),
  A('dh', 'פירוש על המילים', 'פירוש בלי סימן: המילים המסומנות פותחות אותו.', 'wdh', 'notes', 'Ctrl+Alt+D'),
  A('texts', 'הטקסטים של הספר', 'הערות, פירוש, טקסט לצד הטקסט וטקסט חופשי: הוספה, מקום ומספור.', 'wtexts', 'notes'),
  A('wlink', 'קישור מילים', 'קושר מילים של הטקסט הראשי למילים שמולן בטקסט שלצידו.', 'wwlink', 'notes'),
  A('sideh', 'כותרת צד', 'כותרת קטנה בשוליים, בגובה השורה שהסמן בה. היא קשורה למילים, וזזה איתן.', 'wsideh', 'notes'),
  A('bmark', 'סימניה', 'שומר את המקום שהסמן בו, כדי לחזור אליו מחלונית הניווט. היא לא נדפסת.', 'wbmark', 'notes'),
  A('ins-table', 'טבלה', 'מוסיף טבלה במקום הסמן.', 'wtable', 'add'),
  A('table', 'שורות ועמודות', 'הוספה ומחיקה של שורות, עמודות ותאים בטבלה שהסמן בה.', 'wtable', 'add'),
  A('image', 'תמונה', 'מוסיף תמונה מקובץ שבמחשב.', 'wimage', 'add'),
  A('link', 'קישור לאתר', 'הופך את המילים המסומנות לקישור.', 'link', 'add', 'Ctrl+K'),
  A('quotehelp', 'מקור מהספרייה', 'איך מביאים מילים מספר שבספרייה, עם ציון המקור.', 'book', 'add'),
  A('pbreak', 'מעבר עמוד', 'מה שאחריו יתחיל בעמוד חדש.', 'wpbreak', 'add', 'Ctrl+Enter'),
  A('hr', 'קו מפריד', 'קו לרוחב העמוד.', 'whr', 'add'),
  A('toc', 'תוכן עניינים', 'נבנה מעצמו מהכותרות, ומתעדכן.', 'list', 'auto'),
  A('srcindex', 'מפתח מקורות', 'נבנה מעצמו מהמקורות שהובאו מהספרייה.', 'wsrcidx', 'auto'),
  A('pane-font', 'גופן', 'כל מה ששייך לאותיות: גופן, גודל, הדגשה וצבע. למילים המסומנות, או לסגנון שלם.', 'wfont', 'go'),
  A('pane-par', 'פסקה', 'כל מה ששייך לפסקה: יישור, רווחים, רשימות ומילת פתיחה. לפסקה שהסמן בה, או לסגנון שלם.', 'wpar', 'go'),
  A('pane-styles', 'סגנונות', 'כל הסגנונות של הספר, ומה חל במקום שהסמן בו.', 'wstyles', 'go'),
  A('pane-nav', 'ניווט', 'מעבר בספר לפי הכותרות ולפי סימניות. גרירת כותרת מעבירה את כל הפרק שלה.', 'wnav', 'go'),
  A('find', 'חיפוש', 'חיפוש בספר, והחלפה.', 'find', 'go', 'Ctrl+F'),
  A('pane-add', 'הוספה', 'טבלה, תמונה, הערה, פירוש, כותרת צד, תוכן עניינים ועוד.', 'plus', 'go'),
  A('pages', 'תצוגת עימוד', 'הספר מעומד על דפים, כפי שיודפס. מכאן גם מדפיסים ושומרים.', 'wpages', 'go', 'Ctrl+P'),
  A('pane-info', 'מידע', 'שם הספר והמחבר, מתי נשמר, כמה זמן עבדתם עליו וכמה מילים יש בו.', 'winfo', 'go'),
  A('file', 'קובץ ' + HOST.appName, 'שומר את הספר כקובץ, במקום שתבחרו. פותחים אותו בלחיצה כפולה, גם במחשב אחר, וממשיכים לכתוב.', 'wfile', 'out'),
  A('word', 'קובץ Word', 'שומר את הספר כקובץ Word. ספר של כמה טקסטים אפשר גם לשמור בקובץ לכל טקסט.', 'wword', 'out', 'F12'),
  A('publish', 'ספר בספרייה', 'מציג את הספר בספרייה כספר, או מעדכן אותו שם.', 'book', 'out'),
  A('pack', 'קובץ ספרייה', 'שומר את הספר כקובץ לקריאה: מי שמקבל אותו מוסיף אותו לספרייה שלו.', 'wpack', 'out'),
  A('versions', 'גרסאות קודמות', 'הספר כפי שהיה בזמנים קודמים, ושחזור.', 'clock', 'out'),
];
const BY = new Map(ACTS.map((a) => [a.id, a]));
export const act = (id: string): Act | undefined => BY.get(id);
/** the tip of an action: its name and key, and under them what it does */
export const tipOf = (a: Act): string => `${a.name}${a.key ? ` (${a.key})` : ''}\n${a.tip}`;
/** what stands in the quick access strip until the user chooses otherwise */
export const QUICK = ['style', 'font', 'size', 'strong', 'em', 'underline', 'al-right', 'al-center', 'al-justify', 'note', 'paint'];

/** an action as a button of icons; `more` = attributes of its own */
export function actBtn(id: string, more = ''): string {
  const a = BY.get(id);
  if (!a) return '';
  if (a.drop) return `<button type="button" class="wdrop ${a.drop}" data-c="${a.id}" title="${esc(tipOf(a))}"${more}><span></span>${icon('chev')}</button>`;
  return `<button type="button" data-c="${a.id}" title="${esc(tipOf(a))}"${more}>${icon(a.ic)}</button>`;
}
/** an action as a row of a pane: its icon and its name */
export function actRow(id: string, pinned: boolean): string {
  const a = BY.get(id);
  if (!a) return '';
  return `<button type="button" class="wrow" data-c="${a.id}" title="${esc(tipOf(a))}">${icon(a.ic)}<span>${esc(a.name)}</span>${a.key ? `<kbd>${esc(a.key)}</kbd>` : ''}${pinned ? `<i class="wpin" title="מוצמד לגישה המהירה">${icon('wpin')}</i>` : ''}</button>`;
}
