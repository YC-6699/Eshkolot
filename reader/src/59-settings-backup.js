/* =====================================================================
   גיבוי, העברה ואיפוס של ההגדרות (הגדרות ← כללי ← גיבוי ואיפוס):
   - ייצוא לקובץ: בוחרים מה לכלול (ההגדרות, סימניות והערות, שולחנות עבודה,
     סידור הספרייה, מקומות הספרייה, מפתח הספרייה), ושומרים קובץ JSON.
   - ייבוא מקובץ: התוכנה מראה מה יש בקובץ, ובוחרים מה לטעון.
   - גיבוי אוטומטי: פעם ביום, ולפני כל ייבוא או איפוס, נשמר גיבוי בתיקיית
     הנתונים של התוכנה (במנוע: backup.rs, 30 האחרונים); אפשר לשחזר כל אחד.
   - איפוס: של כל ההגדרות (בלי לגעת בסימניות, בהערות ובשולחנות), או של דף אחד
     ("שחזור ברירת המחדל" בראש כל דף משנה).
   אחרי טעינה או איפוס הדף נטען מחדש, כדי שכל חלק של התוכנה יקרא את ההגדרות מחדש.
   ===================================================================== */
// the parts of a backup. S keys that are in no part are "settings".
const BK_PARTS = [
  { id: 'settings', name: 'ההגדרות', d: 'המראה, תצוגת הספרים, ההעתקה וכל השאר', def: true },
  { id: 'notes', name: 'סימניות, הערות, הזרחות, מחברת ומילון אישי', d: 'מה שכתבתם וסימנתם בספרים', def: true,
    keys: ['bookmarks', 'notes', 'nb', 'favs', 'gl', 'paths', 'plans'] },
  { id: 'desks', name: 'שולחנות עבודה, לשוניות והיסטוריה', d: 'הספרים הפתוחים והמקום בכל אחד', def: true,
    keys: ['desks', 'deskCur', 'tabs', 'tabIdx', 'history', 'lastPlace', 'lastSearch', 'baseLast', 'sel', 'mode', 'curPath', 'findQ'] },
  { id: 'lib', name: 'סידור הספרייה והקישורים', d: 'קטגוריות, שמות, קישורים בין ספרים, ספרים כפולים שהוסתרו', def: true,
    keys: ['cats', 'catMap', 'catsV', 'topSec', 'libUser', 'libSets', 'libShow', 'overrides', 'pairs', 'dupHidden', 'otzOff', 'synHide', 'watch'] },
  { id: 'places', name: 'מקומות הספרייה', d: 'התיקיות שבמחשב ומקום אוצריא. במחשב אחר ייתכן שהן לא קיימות', def: true, desk: ['extra', 'fixed', 'mineFiles'] },
];
// parts that are not settings but files the engine keeps (a tool's own data). A tool adds its own:
// { id, name, d, def, make(local) → the part's value or null (local: for a backup kept by the program,
// else for a file the user carries away), count(value), apply(value) }. Kept in the backup as extra[id].
/** @type {Reader.BackupPart[]} */
const BK_EXTRA = [];
const bkAllParts = () => [...BK_PARTS, ...BK_EXTRA];
const BK_SKIP = new Set(['v5', 'v6', 'v2']);   // marks of done upgrades: they belong to this computer
const bkPartOf = k => (BK_PARTS.find(p => p.keys && p.keys.includes(k)) || BK_PARTS[0]).id;
function bkStore(k){ try { return JSON.parse(localStorage.getItem('ok-desk-' + k)); } catch(e) { return null; } }

/** The backup of the chosen parts (a Set of part ids), as an object. */
function bkMake(parts){
  try { save(); } catch(e) {}
  let st = {}; try { st = JSON.parse(localStorage.getItem('ohalei-kedem') || '{}'); } catch(e) {}
  const out = { app: '@@APP_NAME_EN@@', kind: 'settings', version: '@@APP_VERSION@@', date: new Date().toISOString(), parts: [...parts], reader: {}, desk: {} };
  for (const [k, v] of Object.entries(st)) if (!BK_SKIP.has(k) && parts.has(bkPartOf(k))) out.reader[k] = v;
  for (const p of BK_PARTS) if (p.desk && parts.has(p.id)) for (const k of p.desk) { const v = bkStore(k); if (v != null) out.desk[k] = v; }
  return out;
}
/** The same with the parts of BK_EXTRA (they ask the engine). */
async function bkMakeAll(parts, local){
  const o = bkMake(parts);
  for (const x of BK_EXTRA) if (parts.has(x.id)) {
    const v = await x.make(local);
    if (v != null) (o.extra = o.extra || {})[x.id] = v;
  }
  return o;
}
/** What parts a backup holds: [{ part, n }] (n = how many entries). */
function bkHas(o){
  const n = {};
  for (const k of Object.keys(o.reader || {})) { const p = bkPartOf(k); n[p] = (n[p] || 0) + 1; }
  for (const p of BK_PARTS) if (p.desk) for (const k of p.desk) if (o.desk && o.desk[k] != null) n[p.id] = (n[p.id] || 0) + 1;
  return [...BK_PARTS.filter(p => n[p.id]).map(p => ({ part: p, n: n[p.id] })),
    ...BK_EXTRA.filter(x => o.extra && o.extra[x.id] != null).map(x => ({ part: x, n: x.count(o.extra[x.id]) }))];
}
function bkCheck(o){
  if (!o || typeof o !== 'object') throw new Error('הקובץ אינו קובץ הגדרות');
  if (o.kind === 'settings' && o.reader) return o;
  // a file of an older version: the reader's settings themselves
  if (o.fs != null || o.theme != null || o.tabs != null || o.bookmarks != null) return { app: '', kind: 'settings', version: '', date: '', reader: o, desk: {} };
  throw new Error('הקובץ אינו קובץ הגדרות של התוכנה');
}

/** Keeps a backup in the program's own folder (desktop only). `auto`: pruned by the engine. */
async function bkKeep(note, auto){
  const o = await bkMakeAll(new Set(bkAllParts().map(p => p.id)), true);
  return DESK.call('settings_backup', { text: JSON.stringify(o), auto: !!auto, note: note || '' });
}
// once a day, by the main window
async function bkDaily(){
  if (!isMainWin()) return;
  try {
    const last = +(localStorage.getItem('ok-desk-bkLast') || 0);
    if (Date.now() - last < 864e5) return;
    await bkKeep('גיבוי יומי', true);
    localStorage.setItem('ok-desk-bkLast', String(Date.now()));
  } catch(e) { console.warn('backup', e); }
}
setTimeout(bkDaily, 60e3);

/** Puts the chosen parts of a backup in place, and loads the page again. */
async function bkApply(o, parts){
  try { await bkKeep('לפני טעינת הגדרות', true); } catch(e) {}
  // the engine's parts first: if one cannot be put back, the settings stay as they are
  for (const x of BK_EXTRA) if (parts.has(x.id) && o.extra && o.extra[x.id] != null) await x.apply(o.extra[x.id]);
  let st = {}; try { st = JSON.parse(localStorage.getItem('ohalei-kedem') || '{}'); } catch(e) {}
  // a part that is loaded replaces that part here: its keys that are not in the file are removed
  for (const k of Object.keys(st)) if (parts.has(bkPartOf(k)) && !BK_SKIP.has(k) && !(k in o.reader)) delete st[k];
  for (const [k, v] of Object.entries(o.reader || {})) if (!BK_SKIP.has(k) && parts.has(bkPartOf(k))) st[k] = v;
  for (const p of BK_PARTS) if (p.desk && parts.has(p.id)) for (const k of p.desk) if (o.desk && k in o.desk) localStorage.setItem('ok-desk-' + k, JSON.stringify(o.desk[k]));
  bkReload(st, 'ההגדרות נטענו');
}
function bkReload(st, msg){
  SAVE.off = true;   // nothing may write the old settings back before the page is loaded again
  localStorage.setItem('ohalei-kedem', JSON.stringify(st));
  localStorage.setItem('ohalei-kedem-t', String(Date.now()));
  sessionStorage.setItem('ok-bkMsg', msg);
  // the engine keeps the user's data too (98-user-store.js): it has the new settings before the page loads again
  // (at most 3 s: the window's copy wins at the next start anyway)
  const kept = USTORE.flush();
  Promise.race([kept, new Promise(r => setTimeout(r, 3000))]).finally(() => location.reload());
}
// the message after loading again
setTimeout(() => { const m = sessionStorage.getItem('ok-bkMsg'); if (m) { sessionStorage.removeItem('ok-bkMsg'); toast(m); } }, 800);

/** Resets the settings themselves to the program's defaults (notes, desks, the library's order and places stay). */
async function bkResetAll(){
  if (!(await okConfirm('להחזיר את כל ההגדרות לברירת המחדל?\nהסימניות, ההערות, שולחנות העבודה והספרייה נשארים. לפני כן נשמר גיבוי.', { ok: 'איפוס', danger: true }))) return;
  try { await bkKeep('לפני איפוס ההגדרות', true); } catch(e) {}
  let st = {}; try { st = JSON.parse(localStorage.getItem('ohalei-kedem') || '{}'); } catch(e) {}
  for (const k of Object.keys(st)) if (bkPartOf(k) === 'settings' && !BK_SKIP.has(k)) delete st[k];
  bkReload(st, 'ההגדרות הוחזרו לברירת המחדל');
}

/* ---------- the windows ---------- */
function bkChoose(title, lead, parts, btn, run){
  const body = openPanel(title, `<div class="notice">${lead}</div><div class="bkparts">${parts.map(({ part: p, n, on }) => `<label class="bkpart"><input type="checkbox" data-p="${p.id}" ${on ? 'checked' : ''}><span><b>${esc(p.name)}</b>${n != null ? ` <small>(${n})</small>` : ''}<small>${esc(p.d)}</small></span></label>`).join('')}</div><div class="row"><button class="pbtn pri" id="bkGo">${btn}</button><button class="pbtn" id="bkNo">ביטול</button></div><div class="sstat" id="bkStat"></div>`);
  $('#bkNo', body).onclick = () => closePanel();
  $('#bkGo', body).onclick = async () => {
    const sel = new Set($$('[data-p]', body).filter(x => x.checked).map(x => x.dataset.p));
    if (!sel.size) { $('#bkStat', body).textContent = 'לא נבחר שום חלק'; return; }
    try { await run(sel); } catch(e) { $('#bkStat', body).textContent = (e && e.message) || String(e); }
  };
  return body;
}
function bkExport(){
  bkChoose('שמירת ההגדרות לקובץ', 'בחרו מה לשמור. את הקובץ אפשר לטעון אחר כך בתוכנה הזאת או במחשב אחר.',
    bkAllParts().map(p => ({ part: p, on: p.def })), 'שמירה', async sel => {
      const o = await bkMakeAll(sel, false);
      const d = new Date(), ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      closePanel();
      await downloadBlob(JSON.stringify(o, null, 1), `הגדרות @@APP_NAME@@ ${ymd}.json`);
    });
}
function bkOffer(o, from){
  const has = bkHas(o);
  if (!has.length) { toast('אין בקובץ הגדרות'); return; }
  const when = o.date ? new Date(o.date).toLocaleString('he-IL') : '';
  bkChoose('טעינת הגדרות', `${esc(from)}${when ? ` · נשמר ב־${esc(when)}` : ''}${o.version ? ` · גרסה ${esc(o.version)}` : ''}<br>בחרו מה לטעון. כל חלק שנבחר מחליף את אותו חלק כאן. לפני הטעינה נשמר גיבוי של המצב הנוכחי.`,
    has.map(h => Object.assign({ on: h.part.id !== 'key' }, h)), 'טעינה', sel => bkApply(o, sel));
}
async function bkImport(){
  try {
    const p = await DESK.pick(false, 'קובץ הגדרות', ['json']); if (!p) return;
    const text = (await DESK.call('read_text_file', { path: Array.isArray(p) ? p[0] : p })).text;
    bkOffer(bkCheck(JSON.parse(text)), 'מתוך קובץ');
  } catch(e) { toast('לא ניתן לטעון: ' + ((e && e.message) || e), 6000); }
}
async function bkList(){
  const body = openPanel('גיבויים שמורים', '<div class="sstat">טוען…</div>');
  let list = [];
  try { list = await DESK.call('settings_backups', {}); } catch(e) { body.innerHTML = `<div class="notice">${esc(e.message || e)}</div>`; return; }
  const draw = () => {
    body.innerHTML = `<div class="notice">התוכנה שומרת גיבוי פעם ביום ולפני כל טעינה או איפוס של הגדרות (30 האחרונים), וגם כל גיבוי ששמרתם כאן בעצמכם.</div>
      <div class="row"><button class="pbtn pri" id="bkNow">גיבוי עכשיו</button></div>
      <table class="links bklist">${list.map((b, i) => `<tr><td>${esc(new Date(b.time).toLocaleString('he-IL'))}</td><td>${esc(b.note || (b.auto ? 'גיבוי אוטומטי' : 'גיבוי'))}</td><td>${Math.max(1, Math.round(b.size / 1024))} KB</td><td><button class="pbtn" data-r="${i}">שחזור…</button> <button class="pbtn" data-x="${i}" title="מחיקת הגיבוי">מחיקה</button></td></tr>`).join('') || '<tr><td class="empty">אין עדיין גיבויים</td></tr>'}</table>`;
    $('#bkNow', body).onclick = async () => { try { await bkKeep('גיבוי ידני', false); list = await DESK.call('settings_backups', {}); draw(); toast('נשמר גיבוי'); } catch(e) { toast('הגיבוי נכשל: ' + (e.message || e)); } };
    $$('[data-r]', body).forEach(b => b.onclick = async () => { const x = list[+b.dataset.r]; try { const t = await DESK.call('settings_backup_read', { name: x.name }); bkOffer(bkCheck(JSON.parse(t.text)), 'גיבוי מ־' + new Date(x.time).toLocaleString('he-IL')); } catch(e) { toast('לא ניתן לקרוא את הגיבוי: ' + (e.message || e)); } });
    $$('[data-x]', body).forEach(b => b.onclick = async () => { const x = list[+b.dataset.x]; if (!(await okConfirm('למחוק את הגיבוי הזה?', { ok: 'מחיקה', danger: true }))) return; try { await DESK.call('settings_backup_remove', { name: x.name }); list.splice(+b.dataset.x, 1); draw(); } catch(e) { toast(e.message || e); } });
  };
  draw();
}

/* ---------- the section in the settings ---------- */
/** the groups of כללי ← גיבוי ואיפוס
    @returns {Reader.Group[]} */
function bkGroups(){
  return [
    { name: 'העברה בין מחשבים', rows: [
      act('שמירה לקובץ', 'ההגדרות, הסימניות וההערות, שולחנות העבודה, סידור הספרייה ועוד. בוחרים מה לשמור.', 'שמירה…', () => bkExport(), { pri: true, kw: 'ייצוא גיבוי שמירת ההגדרות' }),
      act('טעינה מקובץ', 'מוצג מה יש בקובץ, ובוחרים מה לטעון.', 'טעינה…', () => bkImport(), { kw: 'ייבוא שחזור טעינת הגדרות' }),
    ] },
    { name: 'גיבוי אוטומטי', rows: [
      act('גיבויים שמורים', 'התוכנה שומרת גיבוי פעם ביום, ולפני כל טעינה או איפוס. מכאן משחזרים.', 'פתיחה', () => bkList(), { kw: 'שחזור' }),
    ] },
    { name: 'איפוס', rows: [
      act('איפוס כל ההגדרות', 'הסימניות, ההערות, שולחנות העבודה והספרייה נשארים. לפני האיפוס נשמר גיבוי.', 'איפוס…', () => bkResetAll(), { danger: true, kw: 'ברירת המחדל החזרת' }),
      act('מחיקת הספרייה מהתוכנה', 'נמחקים רשימת הספרים והאינדקס. הקבצים שבמחשב נשארים.', 'מחיקה', () => wipeLibrary(), { danger: true }),
    ] },
  ];
}
{
  const st = document.createElement('style');
  st.textContent = `.bkparts{display:flex;flex-direction:column;gap:6px;margin:10px 0}
.bkpart{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;cursor:pointer}
.bkpart:hover{background:var(--hov)}
.bkpart input{margin-top:4px}
.bkpart span{display:flex;flex-direction:column;gap:2px}
.bkpart small{color:var(--muted);font-size:12.5px}
.bklist td{padding:6px 8px;vertical-align:middle}`;
  document.head.appendChild(st);
}
