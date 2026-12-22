/* =====================================================================
   ירוץ קורא – a tool of כלים for giving a daily Gemara lesson on a big screen: the Bavli of the installed
   library in very large letters, explanations on words with pictures and videos, a two-column translation,
   corrections of the text, hiding niqqud and punctuation, a marker for the screen, a search in the Shas and
   3D models (its bar also opens the measures tool, 72-measures.ts).
   The tool is a page of its own (ui/public/yk), shown in ONE tab of the program (#yk=1) inside a frame that
   stays alive while its tab exists, so moving between tabs never loses the place or what is being edited.
   Everything that is data is the engine's (crates/okcore/src/yk.rs): the masechtot are made
   from the library's books, and the user's own files are kept in <data>/yk/user. This file is the tab, the
   bridge the frame talks through (window.YKHOST) and the tool's settings (הגדרות ← כלים ← ירוץ קורא):
   S.yk = the tool's settings, S.ykFont / S.ykHFont / S.ykNFont = its fonts.
   The keys of the tool work inside its page only (as the PDF viewer's do), so they are not in KEYS.
   ===================================================================== */
const YK = { frame: null, place: '', imp: 0, full: false };
const YK_NAME = 'ירוץ קורא';
const YK_DEF = { openMode: 'last', awakeOnFull: true, niqqud: false, punct: false, paras: false, hideMnum: false, ribi: false,
  size: 40, width: 1100, dark: false, nav: false, notew: '', notescale: 1, wake: false, markerHint: false, modelBtn: true };
function ykSet(){ if (!S.yk || typeof S.yk !== 'object' || Array.isArray(S.yk)) S.yk = {}; return S.yk; }
const ykGet = () => Object.assign({}, YK_DEF, ykSet());
const ykWin = () => { try { return YK.frame && YK.frame.contentWindow; } catch(e) { return null; } };
// a setting changed here: the open tool follows at once
function ykPush(){ const w = ykWin(); if (w && w.ykSettings) w.ykSettings(ykGet()); }
function ykRefresh(){ const w = ykWin(); if (w && w.ykRefresh) w.ykRefresh(); }
const ykDarkTheme = () => getComputedStyle(document.body).colorScheme === 'dark';

SET_FONT_DEF.ykFont = 'Frank Ruehl CLM'; SET_FONT_DEF.ykNFont = 'Noto Sans Hebrew'; SET_FONT_DEF.ykHFont = 'Noto Sans Hebrew';

/* ---------- the bridge: what the tool's page may ask of the program ---------- */
window.YKHOST = {
  call: (cmd, args) => DESK.call(cmd, args),
  settings: ykGet,
  saveSettings(s){ const o = ykSet(); for (const k of Object.keys(YK_DEF)) if (k in s) o[k] = s[k]; save(); },
  // the keyboard leaves the frame with it, so Esc closes the settings
  openSettings: () => { if (YK.frame) YK.frame.blur(); window.focus(); openSettings(['tools', 'tool-yk']); },
  openLibrary: () => openSettings(['lib', 'places']),
  // the model button with no model installed: the place to turn on the tool מודל בית המקדש
  openMikdash: () => { if (YK.frame) YK.frame.blur(); window.focus(); openSettings(['tools', 'tool-mikdash']); },
  openMeasures: () => measOpen(),   // the measures: the tab of חשבון ושיעורים (73-calc.js)
  confirm: (msg, ok) => okConfirm(msg, { ok: ok || 'אישור', danger: true }),
  started(){ ykLookSoon(); },
  darkTheme: ykDarkTheme,
  // the fonts chosen in the settings; the tool's own colours (as in the old separate tool), or by the setting the colours of the
  // program's theme (the tool's night colours are always its own)
  look(root, dark){
    const cs = getComputedStyle(document.body), q = f => '"' + String(f).replace(/["\\]/g, '') + '"';
    root.style.setProperty('--tfont', q(S.ykFont || SET_FONT_DEF.ykFont) + ', "Frank Ruehl CLM"');
    root.style.setProperty('--nfont', q(S.ykNFont || SET_FONT_DEF.ykNFont) + ', "Noto Sans Hebrew"');
    root.style.setProperty('--hfont', q(S.ykHFont || SET_FONT_DEF.ykHFont) + ', "Noto Sans Hebrew"');
    for (const [mine, theirs] of [['--bg', '--bg'], ['--fg', '--ink'], ['--accent', '--brand'], ['--panel', '--paper'], ['--line', '--line']]) {
      const v = cs.getPropertyValue(theirs).trim();
      if (dark || !v || !ykGet().themeColors) root.style.removeProperty(mine); else root.style.setProperty(mine, v);
    }
  },
  fileUrl: p => DESK.T ? DESK.T.convertFileSrc(p) : '/file?path=' + encodeURIComponent(p),
  // the models of the tool מודל בית המקדש (73-mikdash.js): the model button shows the version installed there
  async mikdash(){
    try {
      const st = await DESK.call('mikdash_status', {}), off = Array.isArray(S.mikdashOff) ? S.mikdashOff : [];
      return (st.models || []).filter(m => m.installed && m.installed.path && !off.includes(m.id))
        .map(m => ({ id: m.id, name: m.name || m.id, url: window.YKHOST.fileUrl(m.installed.path) }));
    } catch(e) { return []; }
  },
  async pickMedia(){
    const exts = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi', 'ogv'];
    if (!DESK.T) { const p = await DESK.pick(false, 'תמונות וסרטונים', exts); return p ? [p] : null; }
    const r = await DESK.T.invoke('plugin:dialog|open', { options: { directory: false, multiple: true, title: 'תמונות וסרטונים', filters: [{ name: 'תמונות וסרטונים', extensions: exts }] } });
    return !r ? null : Array.isArray(r) ? r : [r];
  },
  // full screen is the whole window's, with only the tool shown (not even the program's top row): the
  // program's dialogs and settings stay reachable. In the program the window itself goes full screen
  // (Windows' own, over the task bar); in a browser, the page's full screen.
  fullscreen: on => ykFullscreen(on),
  title(t){
    YK.place = t || '';
    const i = ykTabIdx(); if (i < 0) return;
    const want = ykTitle(); if (S.tabs[i].title !== want) { S.tabs[i].title = want; save(); drawTabs(); }
  },
};
async function ykFullscreen(on){
  on = !!on;
  if (DESK.T) {
    try { await DESK.T.invoke('plugin:window|set_fullscreen', { label: WIN.label, value: on }); YK.full = on; }
    catch(e) { console.warn('fullscreen', e); }
  } else {
    try { if (on) await document.documentElement.requestFullscreen(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch(e) {}
    YK.full = !!document.fullscreenElement;
  }
  document.body.classList.toggle('ykfull', !!YK.full && !!parseHash().yk);
  return !!YK.full;
}
document.addEventListener('fullscreenchange', () => {
  const full = !!document.fullscreenElement; YK.full = full;
  document.body.classList.toggle('ykfull', full && !!parseHash().yk);
  const w = ykWin(); if (w && w.ykFull) w.ykFull(full);
});

/* ---------- the tab ---------- */
const ykStyle = document.createElement('style');
ykStyle.textContent = `body.yk #main{position:relative;overflow:hidden}body.yk #view{display:none}
#ykFrame{position:absolute;inset:0;width:100%;height:100%;border:0;background:var(--bg)}
#ykFrame.ykoff{position:fixed;inset:auto;left:0;top:0;visibility:hidden;pointer-events:none;z-index:-1}
body.ykfull #ykFrame{position:fixed;z-index:800}body.ykfull #top{display:none}body.ykfull #okSet{inset:0}
.ykkeys{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;width:100%}.ykkeys h4{grid-column:1/-1;margin:10px 0 2px;color:var(--brand);font-size:inherit}.ykkeys kbd{font:inherit;border:1px solid var(--line);border-radius:5px;padding:0 6px}
`;
document.head.appendChild(ykStyle);

function ykTabIdx(){ return (S.tabs || []).findIndex(t => t && t.params && t.params.yk); }
function ykTitle(){ return YK_NAME + (YK.place ? ' – ' + YK.place : ''); }
// one tab only: opening the tool again goes to its tab
function ykOpen(){
  const i = ykTabIdx();
  if (i >= 0) { S.tabIdx = i; save(); ST.hl = null; go(S.tabs[i].params); return; }
  const cur = parseHash();
  if (Object.keys(cur).length) openInNewTab({ yk: 1 }); else go({ yk: 1 });
}
let ykLookT = 0;
function ykLookSoon(){ clearTimeout(ykLookT); ykLookT = setTimeout(ykPush, 120); }
function ykShow(){
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  $('#view').innerHTML = '';
  if (!YK.frame) {
    const f = document.createElement('iframe');
    f.id = 'ykFrame'; f.title = YK_NAME; f.src = 'yk/index.html';
    $('#main').appendChild(f); YK.frame = f; YK.place = '';
  }
  ykSync();
  setTimeout(syncTab, 0);
}
// the frame is shown only in its own tab; when that tab is closed, what was changed is kept and the frame goes
// in another tab the frame is only hidden, keeping its size: never display:none, which leaves its page without a size
// and without a layout, so that its place could be lost (the owner's bug report: the tab came back at its start)
function ykHide(on){
  const fr = YK.frame; if (!fr) return;
  if (on) { if (fr.classList.contains('ykoff')) { fr.classList.remove('ykoff'); fr.style.width = fr.style.height = ''; } fr.style.display = ''; return; }
  if (fr.classList.contains('ykoff')) return;
  const r = fr.getBoundingClientRect();
  if (r.width && r.height) { fr.style.width = r.width + 'px'; fr.style.height = r.height + 'px'; }
  fr.classList.add('ykoff');
}
function ykSync(){
  const on = !!parseHash().yk;
  ykHide(on);
  document.body.classList.toggle('yk', on);
  if (!on) { document.body.classList.remove('ykfull'); if (YK.full) { ykFullscreen(false); const w = ykWin(); if (w && w.ykFull) w.ykFull(false); } }
  if (!YK.frame) return;
  if (on) { try { YK.frame.contentWindow.focus(); } catch(e) {} return; }
  const w = ykWin();
  if (ykTabIdx() < 0) {
    const f = YK.frame; YK.frame = null; YK.place = '';
    Promise.resolve(w && w.ykFlush ? w.ykFlush() : 0).catch(() => {}).then(() => f.remove());
  } else if (w && w.ykFlush) w.ykFlush().catch(() => {});
}
// the tool's page in its tab (10-navigation.js)
TABVIEWS.push({ key: 'yk', show: ykShow, leave: ykSync, title: ykTitle, crumb: () => YK_NAME,
  tabsDrawn: () => { if (YK.frame && ykTabIdx() < 0) ykSync(); } });   // its tab was closed while another tab was shown
window.addEventListener('hashchange', ykSync);

/* ---------- the settings of the tool (הגדרות ← כלים ← ירוץ קורא) ---------- */
const yv = (kind, k, t, d, more) => Object.assign({ kind, k: 'yk.' + k, t, d, get: () => ykGet()[k], set: v => { ykSet()[k] = v; }, after: ykPush }, more || {});
const ysw = (k, t, d) => yv('toggle', k, t, d);
const YK_KEYS = [
  ['סימון במסגרת (בזמן השיעור: על הגמרא, על תמונה שבביאור ועל תמונה במסך מלא)'],
  ['לחיצה ימנית', 'העכבר הופך לנקודה אדומה'], ['גרירה בלחצן הימני', 'מסגרת אדומה'], ['Ctrl+Z', 'מחיקת המסגרת האחרונה'], ['לחיצה שמאלית / Esc', 'חזרה לעכבר רגיל ומחיקת המסגרות'],
  ['תמונה על מסך מלא'],
  ['חץ שמאלה', 'התמונה הבאה'], ['חץ ימינה', 'התמונה הקודמת'], ['גלגלת', 'הגדלה והקטנה'], ['גרירה', 'הזזה'], ['לחיצה כפולה', 'חזרה לגודל המסך'],
  ['מקלדת בדף הלימוד'],
  ['F', 'מסך מלא'], ['+ / −', 'הגדלת הטקסט והקטנתו (וגם Ctrl+גלגלת)'], ['0', 'גודל ורוחב רגילים'], ['N', 'סרגל הניווט'], ['E', 'מצב עריכה'], ['H', 'הסתרת סרגל הכלים'], ['W', 'מסך דולק'], ['Home', 'רשימת המסכתות'],
  ['Ctrl+F', 'חיפוש בש"ס'], ['Ctrl+S', 'שמירה'], ['Esc', 'סגירת מה שפתוח, ואחר כך יציאה ממסך מלא'],
];
// a folder made by "העתקת כל הנתונים לתיקייה" is loaded back (its files replace those here), in the background
async function ykLoad(){
  if (YK.imp) return;
  const dir = await DESK.pick(true, 'תיקיית העותק של נתוני ' + YK_NAME); if (!dir) return;
  if (!(await okConfirm('לטעון את הנתונים מהתיקייה הזאת?\nקובץ שיש גם כאן (ביאורים, תרגום או תיקוני טקסט של מסכת) יוחלף בזה שבתיקייה. לפני כן נשמר גיבוי.', { ok: 'טעינה' }))) return;
  await ykFlushNow();
  try { await bkKeep('לפני טעינת נתוני ' + YK_NAME, true); } catch(e) {}
  try { await DESK.call('yk_import', { dir, replace: true }); } catch(e) { toast(e.message || String(e), 6000); return; }
  const step = async () => {
    let s; try { s = await DESK.call('yk_import_status', {}); } catch(e) { s = { error: String(e) }; }
    if (s.running) { toast(`טוען… ${s.files || 0} מתוך ${s.total || 0} קבצים`, 2500); YK.imp = setTimeout(step, 800); return; }
    YK.imp = 0;
    if (s.error) { toast('הטעינה נכשלה: ' + s.error, 8000); return; }
    ykPush(); ykRefresh();
    if (document.body.classList.contains('set-open')) setRedraw();
    toast(`הטעינה הסתיימה: ${s.files || 0} קבצים`, 5000);
  };
  YK.imp = setTimeout(step, 400);
}
// what the open tool has not saved yet is saved before its files are copied or replaced
async function ykFlushNow(){ const w = ykWin(); try { if (w && w.ykFlush) await w.ykFlush(); } catch(e) {} }
// a whole copy of the tool's files (also pictures, videos and models) in a NEW folder inside the one chosen
async function ykExport(){
  if (YK.exp) return;
  const dir = await DESK.pick(true, 'היכן לשמור את העותק'); if (!dir) return;
  await ykFlushNow();
  const d = new Date(), ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  try { await DESK.call('yk_export', { dir, name: `${YK_NAME} ${ymd}` }); } catch(e) { toast(e.message || String(e), 6000); return; }
  const step = async () => {
    let s; try { s = await DESK.call('yk_export_status', {}); } catch(e) { s = { error: String(e) }; }
    if (s.running) { toast(`מעתיק… ${s.files || 0} מתוך ${s.total || 0} קבצים`, 2500); YK.exp = setTimeout(step, 800); return; }
    YK.exp = 0;
    if (s.error) { toast('ההעתקה נכשלה: ' + s.error, 8000); return; }
    toast(`הנתונים הועתקו (${s.files || 0} קבצים) אל ${s.out}`, 8000);
  };
  YK.exp = setTimeout(step, 400);
}
// the tool's files in the program's backups (59-settings-backup.js): a backup the program keeps lists
// them (the engine keeps the files once, ykbackup.rs); a settings file holds the text files themselves
BK_EXTRA.push({
  id: 'yk', name: 'הנתונים של ' + YK_NAME, def: true,
  d: 'ביאורים, תרגומים, תיקוני טקסט והמקום האחרון. בגיבוי שהתוכנה שומרת גם התמונות, הסרטונים והמודלים; בקובץ הם לא נכללים (להעברתם: הגדרות ← כלים ← ' + YK_NAME + ' ← העתקת כל הנתונים לתיקייה)',
  make: async local => { await ykFlushNow(); return DESK.call('yk_backup', { inline: !local }); },
  count: v => Object.keys((v && (v.files || v.inline)) || {}).length,
  apply: async v => {
    await ykFlushNow();
    const r = await DESK.call('yk_restore', v);
    if (r && r.missing && r.missing.length) sessionStorage.setItem('ok-ykMissing', String(r.missing.length));
  },
});
setTimeout(() => { const n = sessionStorage.getItem('ok-ykMissing'); if (n) { sessionStorage.removeItem('ok-ykMissing'); toast(`${n} קבצים של ${YK_NAME} לא נמצאו בגיבוי ולא שוחזרו`, 8000); } }, 2500);
async function ykResetPlaces(){
  if (!(await okConfirm('לאפס את המקום האחרון בכל המסכתות?', { ok: 'איפוס' }))) return;
  const w = ykWin();
  if (w && w.ykResetPlaces) w.ykResetPlaces(true);
  else await DESK.call('yk_write', { rel: 'user/state.json', text: JSON.stringify({ last: null, pos: {} }) }).catch(() => {});
  toast('המקום האחרון אופס בכל המסכתות');
}
/** @returns {Reader.Group[]} */
function ykSettingsGroups(){
  const groups = [
    { name: 'פתיחה', rows: [
      yv('seg', 'openMode', 'הכלי נפתח', 'בכל מקרה, כל מסכת נפתחת במקום האחרון שלה', { opts: [['last', 'במקום האחרון'], ['home', 'ברשימת המסכתות']] }),
      act('המקום האחרון', 'שכחת המקום האחרון בכל המסכתות', 'איפוס', ykResetPlaces),
    ] },
    { name: 'תצוגת הטקסט', rows: [
      { kind: 'font', k: 'ykFont', t: 'כתב הגמרא', d: 'מהגופנים של התוכנה או מהגופנים המותקנים במחשב', after: ykPush },
      { kind: 'font', k: 'ykHFont', t: 'כתב התוויות', d: '"מתניתין" ו"גמרא", והמילה שבראש הביאור. שמות הפרקים ומילות הפתיחה הם בכתב הגמרא, מודגשים', after: ykPush },
      { kind: 'font', k: 'ykNFont', t: 'כתב הביאורים והתרגום', d: '', after: ykPush },
      yv('range', 'size', 'גודל האותיות', 'גם בכפתורים שבסרגל הכלי, ובמקשים + ו־−', { min: 14, max: 200, step: 2 }),
      ysw('niqqud', 'הסתרת הניקוד', ''),
      ysw('punct', 'הסתרת הפיסוק', ''),
      ysw('paras', 'טקסט רציף', 'בלי חלוקה לפסקאות'),
      ysw('hideMnum', 'הסתרת מספרי המשניות', 'האותיות שבעיגול בתחילת כל משנה'),
      ysw('ribi', 'רִבִּי במקום רַבִּי', 'ניקוד השם בכל הש"ס. במסכת שתיקנתם בה את הטקסט נשאר הטקסט שלכם'),
      ysw('themeColors', 'צבעי ערכת הצבעים של התוכנה', 'כשהאפשרות כבויה הכלי בצבעים שלו, כמו בירוץ קורא הישן'),
      ysw('dark', 'מצב כהה', 'צבעי לילה בכלי, גם כשהתוכנה בערכת צבעים בהירה'),
    ] },
    { name: 'מסך', rows: [
      ysw('awakeOnFull', 'במסך מלא המסך לא נכבה', 'כשהאפשרות כבויה מופיע בסרגל הכלי הכפתור "מסך דולק", ואפשר להשאיר את המסך דולק גם שלא במסך מלא'),
    ] },
    { name: 'מודל תלת־ממדי', rows: [ysw('modelBtn', 'כפתור המודל בסרגל', 'לחיצה עליו פותחת בחלונית שבצד את המודל המעודכן של הכלי "מודל בית המקדש"')] },
  ];
  groups.push({ name: 'גיבוי והעברה', rows: [
    act('גיבוי', 'הנתונים של הכלי נכללים בגיבוי של התוכנה: פעם ביום, ולפני כל טעינה או איפוס', 'אל הגיבויים', () => openSettings(['backup']), { kw: 'שחזור' }),
    act('העתקת כל הנתונים לתיקייה', 'כל הנתונים של הכלי מועתקים לתיקייה חדשה, למחשב אחר או לגיבוי.', 'בחירת תיקייה', ykExport, { kw: 'ייצוא' }),
    act('טעינת נתונים מתיקייה', 'מתוך תיקייה שנוצרה ב"העתקת כל הנתונים לתיקייה"', 'בחירת התיקייה', ykLoad, { kw: 'ייבוא שחזור' }),
  ] });
  groups.push({ name: 'עכבר ומקלדת', rows: [{ kind: 'html', t: '', d: '', wideRow: true, kw: 'קיצורי מקשים סימון מסגרת',
    html: () => `<div class="ykkeys">${YK_KEYS.map(r => r.length === 1 ? `<h4>${esc(r[0])}</h4>` : `<span><kbd>${esc(r[0])}</kbd></span><span>${esc(r[1])}</span>`).join('')}</div>` }] });
  groups.push({ name: 'אודות הכלי', rows: [{ kind: 'html', t: '', d: '', wideRow: true,
    html: () => '<span class="setmuted">הטקסט הוא התלמוד הבבלי המנוקד שבספרייה המותקנת. האיקונים של הכלי בסגנון Lucide.</span>' }] });
  return groups;
}

TOOLS.add({ id: 'yk', icon: 'scroll', name: YK_NAME, about: 'שיעור יומי בגמרא: טקסט גדול להקרנה, ביאורים, תמונות ותרגום', open: ykOpen, settings: ykSettingsGroups });
