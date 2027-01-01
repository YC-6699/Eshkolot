/* =====================================================================
   מקום השמירה של הספריות: בתיקיית התוכנה (כונן C), או בתיקייה שהמשתמש
   בחר בכונן אחר. ההעתקה נעשית ברקע, והמעבר עצמו בהפעלה הבאה של התוכנה.
   שורה אחת במסך "מקומות הספרייה" (43-pack-setup.js).
   crates/okcore/src/place.rs
   ===================================================================== */
const PLACE: { timer: number; told: boolean } = { timer: 0, told: false };

/** the row of the screen: where the libraries are, how much they take, and what can be done */
function placeRowHtml(s: Engine.PlaceStatus): string {
  const pct = s.total ? Math.min(100, Math.floor(100 * s.done / s.total)) : 0;
  const b = (id: string, name: string): string => `<button class="lbtxt" id="${id}">${name}</button>`;
  const say = s.missing ? `<div class="lberr">הכונן שהספריות שמורות בו אינו מחובר. לאחר חיבורו יש להפעיל את התוכנה מחדש. ${b('plRestart', 'הפעלה מחדש')}</div>`
    : s.running ? `<div class="lbnote">מעתיק אל <bdi dir="ltr">${esc(s.to ?? '')}</bdi>: ${pct}%. אפשר להמשיך לעבוד כרגיל. ${b('plStop', 'ביטול')}</div>`
    : s.ready ? `<div class="lbnote">ההעתקה הסתיימה. המעבר יושלם בהפעלה הבאה של התוכנה. ${b('plRestart', 'הפעלה מחדש')} · ${b('plStop', 'ביטול')}</div>`
    : s.to ? `<div class="lberr">ההעתקה לא הסתיימה${s.error ? ': ' + esc(s.error) : ''}. היא תמשיך בהפעלה הבאה של התוכנה. ${b('plStop', 'ביטול')}</div>`
    : `<div class="lbnote">${b('plMove', 'העברה לכונן אחר')}${s.moved ? ' · ' + b('plBack', 'החזרה למקום הרגיל') : ''}</div>`;
  return `<span class="lbic">${ICON('database')}</span><div class="lbname"><b>מקום השמירה במחשב</b><small><bdi dir="ltr">${esc(s.dir)}</bdi>${s.size ? ' · ' + fmtSize(s.size) : ''}</small>${say}</div>`;
}

/** draws the row into its place on the screen, and again while files are copied */
async function placeDraw(): Promise<void> {
  clearTimeout(PLACE.timer);
  const s = await DESK.call('place_status', {}).catch(() => null), box = document.getElementById('plRow');
  if (!s || !box) return;
  box.innerHTML = placeRowHtml(s);
  box.hidden = false;
  const on = (id: string, f: () => Promise<unknown>): void => {
    const e = document.getElementById(id);
    if (!(e instanceof HTMLButtonElement)) return;
    e.onclick = () => { e.disabled = true; void f().catch((x: unknown) => toast(x instanceof Error ? x.message : String(x), 8000)).then(placeDraw); };
  };
  on('plMove', async () => {
    const dir = await DESK.pick(true, 'בחירת תיקייה לספריות');
    if (!dir) return;
    const size = s.size ? ` (${fmtSize(s.size)})` : '';
    if (!await okConfirm(`הספריות והאינדקסים שלהן${size} יישמרו בתיקייה חדשה בתוך:\n${dir}\n\nההעתקה נעשית ברקע, והמעבר יושלם בהפעלה הבאה של התוכנה. רק אז יימחק העותק מהמקום הקודם.\n\nכדאי לבחור כונן שמחובר למחשב תמיד: בלעדיו הספרים לא יוצגו.`, { title: 'העברת הספריות', ok: 'העברה' })) return;
    await DESK.call('place_move', { dir });
  });
  on('plBack', () => DESK.call('place_move', { dir: null }));
  on('plStop', () => DESK.call('place_stop', {}));
  on('plRestart', async () => {
    if (DESK.T) await DESK.T.invoke('app_restart');
    else toast('יש לסגור את התוכנה ולהפעיל אותה מחדש');
  });
  if (s.running) PLACE.timer = window.setTimeout(() => void placeDraw(), 1000);
}

/** At the start: libraries kept on a drive that is not connected are told of, once. */
async function placeCheck(): Promise<void> {
  if (PLACE.told || !PACKS.gone.length) return;
  const s = await DESK.call('place_status', {}).catch(() => null);
  if (!s?.missing) return;
  PLACE.told = true;
  toast('הכונן שהספריות שמורות בו אינו מחובר. לאחר חיבורו יש להפעיל את התוכנה מחדש.', 12000);
}
