/* =====================================================================
   מחברים, תאריכים ומקומות (סדר הדורות) ונתוני הספרים של אוצריא: מהמנוע
   ===================================================================== */
/* the data (dates of the commentators, Otzaria's records of its books) and the lookups are the engine's
   (crates/okcore/src/bookmeta.rs): after each scan it gives every book its date and record at once */
const META = { ready: false, count: 0 };
async function loadMeta(){
  try { META.count = (await DESK.call('meta_find', {})).count; META.ready = true; } catch(e) { console.warn('meta', e); }
}
/** the dates and Otzaria's records of the books that have none yet (lib_dates) */
async function datesFetch(){
  const F = LIB.files.filter(f => f.supported && f._date === undefined);
  if (!F.length) return;
  const tgt = f => f.target != null && LIB.files[f.target] ? LIB.files[f.target].title || '' : null;
  let r;
  const byNum = LIB.scanN != null && F.every(f => f.g != null); // books the engine listed go by their number (lib_scan)
  try { r = await DESK.call('lib_dates', byNum ? { scan: LIB.scanN, rows: F.map(f => /** @type {[number, string, string, number, string | null]} */ ([f.g, f.label || '', f.title || '', f.commRoot ?? -1, tgt(f)])) } : { files: F.map(f => ({ label: f.label || '', name: f.name, title: f.title || '', dirs: f.dirs || [], commRoot: f.commRoot ?? -1, target: tgt(f) })) }); }
  catch(e) { console.warn('lib_dates', e); return; }
  F.forEach((f, i) => { f._date = r[i][0] || null; f._meta = r[i][1] || null; });
}
/** @param {Reader.Book} f */
function metaFor(f){ return (f && f._meta) || null; }
/** @param {Reader.Book} f */
function dateInfo(f){ return (f && f._date) || null; }
function eraOf(d, f){
  if (f && (f.role === 'trans' || /תרגום/.test(f.label || ''))) return 'תרגומים';
  if (d && d.group) return d.group;
  if (f && /מדרש|רבה|תנחומא|ילקוט/.test(f.label || '')) return 'מדרשים';
  if (!d || d.y1 == null) return 'שונות';
  const y = d.y1;
  if (y < 600) return 'תקופת חז"ל'; if (y < 1040) return 'גאונים'; if (y < 1500) return 'ראשונים'; if (y < 1900) return 'אחרונים'; return 'מחברי זמננו';
}
const ERA_ORDER = ['נוסחים','תרגומים','תקופת חז"ל','מדרשים','גאונים','ראשונים','אחרונים','מחברי זמננו','שונות'];
/** the order of the generations. The Bible has no year among the dates, and comes before everything (it stood last, among
    the undated).
    @param {Reader.Book} f */
function chronoKey(f){ if (f.role === 'version') return -9999; if (!f._date && f.role == null && f.target == null && TANAKH_N.has(norm(f.name))) return -5000; const d = dateInfo(f); const e = ERA_ORDER.indexOf(eraOf(d, f)); return (e < 0 ? 8 : e) * 100000 + (d && d.y1 != null ? d.y1 + 5000 : 99999); }
/** @param {Reader.Book} f */
function dateBadge(f){ const d = dateInfo(f); return d ? `<small class="dbadge">(${esc(d.text)})</small>` : ''; }

