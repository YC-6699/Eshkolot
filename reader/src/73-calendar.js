/* =====================================================================
   לוח שנה – a tool of כלים (the owner's request, Dec 2026): a full Hebrew calendar in ONE sheet that slides down over the page like the settings (72-tool-sheet.ts; the owner's wish, Dec 2026: no tab).
   Everything that is a calculation is the engine's (crates/okcore/src/hcal: `hcal_*` commands): the dates of both
   calendars, festivals and fasts (Israel or the diaspora), Rosh Chodesh and the molad, the special Shabbatot, the
   portion, the Omer, the tekufot, the daily learning, the times of the day by the opinions, the user's own days
   (yahrzeits, birthdays: S.calEvents). This file only draws. (Google and the .ics export were taken out at the
   owner's wish, Dec 2026, until the calendar itself is checked; git history keeps them.)
   Views: a Hebrew month, a civil month, a year, the list of the year's days; beside them the chosen day in full.
   Its settings (הגדרות ← כלים ← לוח שנה) are S.cal = {israel, minhag, view, place, luach, luachOff, round, zm, shabEnd, learn, hide, walled, tray, trayStyle, trayPos, trayClock, trayOver, trayParts, traySize, traySecs, trayH12, trayTurn, dayPlain, flyCal, alerts (73-cal-alerts.ts)}.
   The taskbar's date (src-tauri/src/tray.rs: a small helper of its own, also while the program is closed) is turned
   on and told the place by calTraySync(); ON by default, as an icon (the owner's choice, Dec 16 2026). The date's own
   menu (a right click) hides it, and then the setting is off (false) until the user turns it on again.
   ===================================================================== */
const CAL = { view: null, hy: 0, hm: 0, gy: 0, gm: 0, sel: null, meta: null, days: new Map(), zm: new Map(), draw: 0, clock: false };
const CAL_ZM_DEF = ['alot72', 'misheyakir115', 'netz', 'shma_mga', 'shma_gra', 'tfila_gra', 'chatzot', 'mincha_g', 'plag', 'shkia', 'tzeit85', 'rt72'];
const CAL_LEARN_DEF = ['daf', 'mishna', 'rambam3', 'tehillim'];

function calSet(){
  if (!S.cal || typeof S.cal !== 'object' || Array.isArray(S.cal)) {
    let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch(e) {}
    S.cal = { israel: tz ? tz === 'Asia/Jerusalem' || tz === 'Asia/Tel_Aviv' : true };
  }
  return S.cal;
}
const calIsrael = () => calSet().israel !== false;
const CAL_SHAB_DEF = ['tzeit85', 'rt72'];
const calShabEnd = () => Array.isArray(calSet().shabEnd) ? calSet().shabEnd : CAL_SHAB_DEF;
const calZm = () => Array.isArray(calSet().zm) ? calSet().zm : CAL_ZM_DEF;
// the times of the day as the user wants them shown (the engine's luach.rs makes the list, here and in the small calendar)
const calWant = () => { const c = calSet(); return { luach: c.luach || '', luach_off: Array.isArray(c.luachOff) ? c.luachOff : [], zm: calZm(), shab_end: calShabEnd(), candles: c.candles ? +c.candles : null, round: c.round !== false }; };
const calLearn = () => Array.isArray(calSet().learn) ? calSet().learn : CAL_LEARN_DEF;
const calEvents = () => Array.isArray(S.calEvents) ? S.calEvents : [];
// the days the user does not want told (the engine's groups, `hcal_places`' kinds), and Purim as in the walled cities:
// so by itself where the place chosen is Jerusalem
const calWalled = () => { const c = calSet(); return typeof c.walled === 'boolean' ? c.walled : !!c.place && c.place.name === 'ירושלים'; };
// What another tool shows of the day chosen in the calendar (the tasks of the tool ניהול זמן): a tool adds, from its own
// file, a function that gets the day (YYYY-MM-DD) and an empty box at the end of the day's details, and draws into it;
// it is called again whenever the day's details are drawn (another day chosen, a setting changed). A tool whose own
// data changed while the calendar shows calls calDayRedraw().
/** @type {((iso: string, box: HTMLElement) => void)[]} */
const CAL_DAY_PARTS = [];
const calTold = () => ({ hide: Array.isArray(calSet().hide) ? calSet().hide : [], walled: calWalled(), day_plain: calSet().dayPlain === true });
// the day of the month in letters as the user wants it written (יח or י"ח)
const calDayHeb = n => calSet().dayPlain === true ? heb(n).replace(/["']/g, '') : heb(n);
// when the taskbar's Hebrew date turns (`traySunset`: kept by a version before the choice of three)
const calTurn = () => calSet().trayTurn || (calSet().traySunset ? 'sunset' : 'midnight');
const CAL_PARTS_DEF = ['weekday', 'event'];
const calParts = () => Array.isArray(calSet().trayParts) ? calSet().trayParts : CAL_PARTS_DEF;
function calOpts(extra){ return Object.assign({ israel: calIsrael(), minhag: calSet().minhag || 'sef', learn: calLearn(), events: calEvents(), ...calTold() }, extra || {}); }
// the place for the times of the day: chosen in the settings; in Israel Jerusalem until one is chosen
function calPlace(){
  const p = calSet().place;
  if (p && isFinite(p.lat) && isFinite(p.lon)) return p;
  if (calIsrael() && CAL.meta) return CAL.meta.places[0];
  return null;
}

/* ---------- dates in the window ---------- */
const calISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const calToday = () => calISO(new Date());
function calAdd(iso, n){ const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d) + n * 864e5); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`; }
const calGregText = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ב${CAL_GM[m - 1]} ${y}`; };
const CAL_GM = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const CAL_DOW = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
function calTime(ms, tz){
  if (ms == null) return '—';
  try { return new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz || undefined }).format(new Date(ms)); }
  catch(e) { return new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms)); }
}

/* ---------- the engine ---------- */
async function calMeta(){ if (!CAL.meta) { try { CAL.meta = await DESK.call('hcal_places', {}); } catch(e) { CAL.meta = { places: [], learn: [], zmanim: [], luach: [] }; } } return CAL.meta; }
const calKey = () => JSON.stringify([calIsrael(), calSet().minhag || 'sef', calLearn(), calEvents(), calTold()]);
// the days from `from`, n of them, kept while nothing that changes them changed
async function calDays(from, n){
  const key = calKey();
  if (CAL.daysKey !== key) { CAL.days.clear(); CAL.daysKey = key; }
  let miss = false;
  for (let i = 0; i < n; i++) if (!CAL.days.has(calAdd(from, i))) { miss = true; break; }
  if (miss) {
    const list = await DESK.call('hcal_days', calOpts({ from, days: n }));
    for (const d of list) CAL.days.set(d.date, d);
  }
  const out = []; for (let i = 0; i < n; i++) out.push(CAL.days.get(calAdd(from, i)));
  return out;
}
/* ---------- the sheet: it slides down over the page like the settings, never a tab (the owner's wish, Dec 2026) ---------- */
// (a function of the page is window.calOpen too: the taskbar date opens the calendar through it)
// `toggle`: the tools menu's row closes it when it is shown; the taskbar date and a date to jump to never do
function calOpen(date, toggle){
  // the gear of the small calendar that comes up from the taskbar's date: the calendar's settings
  if (date === 'settings') { openSettings(['tools', 'tool-cal']); return; }
  // a day asked for: its month is shown (calShow reads it again)
  if (date) { CAL.sel = date; CAL.hy = 0; }
  if (toolSheetOn('cal') && !toggle) { if (date) calJump(date); return; }
  toolSheetOpen('cal', host => { calShow(host); });
}
// a tab of an older version that showed the calendar is dropped: the calendar is no longer a place of a tab
if (Array.isArray(S.tabs) && S.tabs.some(t => t && t.params && t.params.cal)) {
  const keep = S.tabs.filter(t => !(t && t.params && t.params.cal));
  S.tabs = keep.length ? keep : [{ params: {} }];
  S.tabIdx = Math.min(S.tabIdx || 0, S.tabs.length - 1);
  save();
}

async function calJump(iso){
  CAL.sel = iso;
  const c = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: iso });
  CAL.hy = c.h[0]; CAL.hm = c.h[1];
  const [y, m] = iso.split('-').map(Number); CAL.gy = y; CAL.gm = m;
  if (CAL.view === 'year' || CAL.view === 'list') CAL.view = calSet().view === 'gm' ? 'gm' : 'hm';
  calDraw();
}

/** @param {HTMLElement} host the sheet's content box */
async function calShow(host){
  await calMeta();
  if (!CAL.view) CAL.view = calSet().view === 'gm' ? 'gm' : 'hm';
  if (!CAL.sel) CAL.sel = calToday();
  if (!CAL.hy) {
    const c = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: CAL.sel });
    CAL.hy = c.h[0]; CAL.hm = c.h[1];
    const [y, m] = CAL.sel.split('-').map(Number); CAL.gy = y; CAL.gm = m;
  }
  if (toolSheetHost('cal') !== host) return;
  if (!$('#calRoot', host)) {
    host.innerHTML = `<div id="calRoot">
      <div class="calbar">
        <div class="calnav"><button class="calbtn" id="calPrev" title="הקודם">${ICON('prev')}</button><h2 id="calTitle"></h2><button class="calbtn" id="calNext" title="הבא">${ICON('next')}</button>
          <button class="calpill" id="calToday">היום</button></div>
        <div class="calseg" id="calViews">${[['hm', 'חודש עברי'], ['gm', 'חודש לועזי'], ['year', 'שנה'], ['list', 'מועדי השנה']].map(([v, n]) => `<button data-v="${v}">${n}</button>`).join('')}</div>
        <div class="caltools">
          <button class="calpill" id="calConv">המרת תאריך</button>
          <button class="calpill" id="calMine">הימים שלי</button>
          <button class="calbtn" id="calPrint" title="הדפסת הלוח">${ICON('printer')}</button>
          <button class="calbtn" id="calGear" title="הגדרות לוח השנה">${ICON('settings')}</button>
        </div>
      </div>
      <div class="calbody"><div class="calmain" id="calMain"></div><aside class="calside" id="calSide"></aside></div>
    </div>`;
    // as everywhere in the program: the previous one at the right, pointing right, the next at the left, pointing left
    $('#calPrev').onclick = () => calStep(-1);
    $('#calNext').onclick = () => calStep(1);
    $('#calToday').onclick = () => calJump(calToday());
    $$('#calViews button').forEach(b => b.onclick = () => { CAL.view = b.dataset.v; calDraw(); });
    $('#calConv').onclick = calConverter;
    $('#calMine').onclick = () => calMineList();
    $('#calPrint').onclick = () => calPrintOpen();
    $('#calGear').onclick = () => openSettings(['tools', 'tool-cal']);
  }
  calDraw();
}
function calStep(d){
  if (CAL.view === 'hm') {
    if (!CAL.hmInfo) return;
    const [y, m] = d > 0 ? CAL.hmInfo.next : CAL.hmInfo.prev; CAL.hy = y; CAL.hm = m;
  } else if (CAL.view === 'gm') {
    CAL.gm += d; if (CAL.gm > 12) { CAL.gm = 1; CAL.gy++; } if (CAL.gm < 1) { CAL.gm = 12; CAL.gy--; }
  } else { CAL.hy += d; }
  calDraw();
}

async function calDraw(){
  const root = $('#calRoot'); if (!root || !toolSheetOn('cal')) return;
  const tok = ++CAL.draw;
  $$('#calViews button').forEach(b => b.classList.toggle('on', b.dataset.v === CAL.view));
  root.dataset.view = CAL.view;
  try {
    if (CAL.view === 'hm' || CAL.view === 'gm') await calDrawMonth(tok);
    else if (CAL.view === 'year') await calDrawYear(tok);
    else await calDrawList(tok);
  } catch(e) { if (tok === CAL.draw) $('#calMain').innerHTML = `<div class="notice">${esc(String(e.message || e))}</div>`; return; }
  if (tok === CAL.draw) calDrawDay();
}

function calChips(d){
  const out = [];
  for (const it of d.items || []) if (it.k !== 'info') out.push(`<span class="calchip k-${it.k}" ${it.color ? `style="--c:${esc(it.color)}"` : ''}>${esc(it.t.split(' – המולד')[0])}</span>`);
  if (d.parasha) out.push(`<span class="calchip k-par">${esc('פרשת ' + d.parasha)}</span>`);
  return out;
}

async function calDrawMonth(tok){
  let first, len, title, sub;
  if (CAL.view === 'hm') {
    const h = await DESK.call('hcal_hmonth', { y: CAL.hy, m: CAL.hm });
    CAL.hmInfo = h; first = h.start; len = h.len;
    const last = calAdd(first, len - 1);
    const [y1, m1] = first.split('-').map(Number), [y2, m2] = last.split('-').map(Number);
    title = `${h.name} ${h.year}`;
    sub = `${CAL_GM[m1 - 1]}${y1 !== y2 ? ' ' + y1 : ''}${m1 !== m2 ? '–' + CAL_GM[m2 - 1] : ''} ${y2}`;
  } else {
    first = `${CAL.gy}-${String(CAL.gm).padStart(2, '0')}-01`;
    len = new Date(CAL.gy, CAL.gm, 0).getDate();
    const a = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: first }), b = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: calAdd(first, len - 1) });
    title = `${CAL_GM[CAL.gm - 1]} ${CAL.gy}`;
    const an = a.text.split(' '), bn = b.text.split(' ');
    sub = an.slice(1).join(' ') === bn.slice(1).join(' ') ? an.slice(1).join(' ') : `${an.slice(1, -1).join(' ')}${an[an.length - 1] !== bn[bn.length - 1] ? ' ' + an[an.length - 1] : ''}–${bn.slice(1).join(' ')}`;
  }
  const lead = new Date(first + 'T12:00:00Z').getUTCDay();
  const start = calAdd(first, -lead);
  const cells = Math.ceil((lead + len) / 7) * 7;
  const days = await calDays(start, cells);
  const foots = await calShFoots(days);
  if (tok !== CAL.draw) return;
  $('#calTitle').innerHTML = `${esc(title)}<small>${esc(sub)}</small>`;
  const today = calToday(), endIso = calAdd(first, len - 1);
  const head = CAL_DOW.map(n => `<div class="calhd">${n}</div>`).join('');
  const body = days.map(d => {
    const out = d.date < first || d.date > endIso;
    const cls = ['calday', out ? 'out' : '', d.date === today ? 'today' : '', d.date === CAL.sel ? 'sel' : '', d.dow === 6 ? 'shab' : '',
      (d.items || []).some(x => x.k === 'yt') ? 'yt' : '', (d.items || []).some(x => x.k === 'fast') ? 'fast' : ''].filter(Boolean).join(' ');
    const chips = calChips(d);
    const more = chips.length > 3 ? `<span class="calmore">ועוד ${chips.length - 3}</span>` : '';
    const big = CAL.view === 'hm' ? d.hd : String(d.g[2]);
    const small = CAL.view === 'hm' ? (d.g[2] === 1 ? `${d.g[2]} ${CAL_GM[d.g[1] - 1]}` : String(d.g[2])) : (d.h[2] === 1 ? `${d.hd} ${d.hm}` : d.hd);
    return `<button class="${cls}" data-d="${d.date}"><span class="calnum"><b>${esc(big)}</b><small>${esc(small)}</small></span>${chips.slice(0, 3).join('')}${more}${foots.get(d.date) || ''}</button>`;
  }).join('');
  $('#calMain').innerHTML = `<div class="calgrid">${head}${body}</div>`;
  $$('#calMain [data-d]').forEach(b => {
    b.onclick = () => { CAL.sel = b.dataset.d; $$('#calMain .calday.sel').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); calDrawDay(); };
    b.ondblclick = () => calEventEdit(null, b.dataset.d);
  });
}

async function calDrawYear(tok){
  const h0 = await DESK.call('hcal_hmonth', { y: CAL.hy, m: 7 });
  const months = h0.months;
  const infos = [];
  for (const [m] of months) infos.push(await DESK.call('hcal_hmonth', { y: CAL.hy, m }));
  const from = infos[0].start, total = infos.reduce((a, x) => a + x.len, 0);
  const days = await calDays(from, total);
  if (tok !== CAL.draw) return;
  $('#calTitle').innerHTML = `שנת ${esc(h0.yearFull)}<small>${h0.leap ? 'שנה מעוברת' : 'שנה פשוטה'} · ${total} ימים</small>`;
  const today = calToday();
  let k = 0;
  $('#calMain').innerHTML = `<div class="calyear">${infos.map(info => {
    const list = days.slice(k, k + info.len); k += info.len;
    const pad = '<span></span>'.repeat(info.dow);
    return `<section class="calmini"><h4 data-m="${info.m}">${esc(info.name)}</h4><div class="calminigrid">${CAL_DOW.map(n => `<i>${n[0] === 'ש' && n !== 'שני' && n !== 'שלישי' && n !== 'שישי' ? 'ש' : n[0]}</i>`).join('')}${pad}${list.map(d => {
      const ks = (d.items || []).map(x => x.k);
      const c = [ks.includes('yt') ? 'yt' : ks.includes('fast') ? 'fast' : ks.includes('chol') || ks.includes('minor') ? 'minor' : ks.includes('rc') ? 'rc' : ks.includes('ev') ? 'ev' : '', d.date === today ? 'today' : '', d.date === CAL.sel ? 'sel' : '', d.dow === 6 ? 'shab' : ''].filter(Boolean).join(' ');
      const tip = (d.items || []).filter(x => x.k !== 'info').map(x => x.t.split(' – המולד')[0]).join(' · ');
      return `<button class="${c}" data-d="${d.date}" title="${esc(d.hd + ' ' + d.hm + ' · ' + calGregText(d.date) + (tip ? ' · ' + tip : ''))}">${esc(d.hd.replace(/["'׳״]/g, ''))}</button>`;
    }).join('')}</div></section>`;
  }).join('')}</div>`;
  $$('#calMain [data-d]').forEach(b => b.onclick = () => { CAL.sel = b.dataset.d; $$('#calMain .sel').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); calDrawDay(); });
  $$('#calMain [data-d]').forEach(b => b.ondblclick = () => { CAL.view = 'hm'; calJump(b.dataset.d); });
  $$('#calMain [data-m]').forEach(h => h.onclick = () => { CAL.hm = +h.dataset.m; CAL.view = 'hm'; calDraw(); });
}

async function calDrawList(tok){
  const r = await DESK.call('hcal_year', calOpts({ y: CAL.hy }));
  if (tok !== CAL.draw) return;
  $('#calTitle').innerHTML = `מועדי שנת ${esc(r.label)}<small>${calIsrael() ? 'ארץ ישראל' : 'חוץ לארץ'}</small>`;
  let lastM = '';
  const rows = r.items.filter(x => x.k !== 'info' || /תקופת|טל ומטר|סליחות|ברכת החמה/.test(x.t)).map(x => {
    const mh = x.hm !== lastM ? `<h4>${esc(x.hm)}</h4>` : ''; lastM = x.hm;
    return `${mh}<button class="callist k-${x.k}" data-d="${x.date}"><span class="cld">${esc(x.hd)} ${esc(x.hm)}</span><span class="clw">יום ${esc(CAL_DOW[x.dow])}</span><span class="clg">${esc(calGregText(x.date))}</span><b>${esc(x.t)}</b></button>`;
  }).join('');
  $('#calMain').innerHTML = `<div class="callistw">${rows}</div>`;
  $$('#calMain [data-d]').forEach(b => b.onclick = () => { CAL.sel = b.dataset.d; calDrawDay(); });
  $$('#calMain [data-d]').forEach(b => b.ondblclick = () => { CAL.view = 'hm'; calJump(b.dataset.d); });
}

/* ---------- the chosen day, in full ---------- */
/** The chosen day's details again, when the calendar is down (for a tool of CAL_DAY_PARTS whose data changed). */
function calDayRedraw(){ if (toolSheetOn('cal') && $('#calRoot')) calDrawDay(); }
async function calDrawDay(){
  const side = $('#calSide'); if (!side) return;
  const iso = CAL.sel || calToday();
  const [d] = await calDays(iso, 1);
  const place = calPlace();
  let zm = null;
  if (place) zm = await calZmOf(iso, place);
  const sh = await calShSection(iso);
  if (iso !== (CAL.sel || calToday())) return;
  const items = d.items || [];
  const main = items.filter(x => x.k !== 'info' && x.k !== 'ev');
  const info = items.filter(x => x.k === 'info');
  const mine = items.filter(x => x.k === 'ev');
  let h = `<div class="cdhead"><div class="cdbig">${esc(d.hd)}</div><div><b>${esc(d.full)}</b><small>${esc('יום ' + CAL_DOW[d.dow] + ', ' + calGregText(d.date))}</small></div></div>`;
  if (main.length || d.parasha || d.week) {
    h += `<section><h5>היום</h5>${main.map(x => `<div class="cdit k-${x.k}">${esc(x.t)}</div>`).join('')}`
      + (d.parasha ? `<div class="cdit k-par">פרשת ${esc(d.parasha)}</div>` : d.week ? `<div class="cdit muted">פרשת השבוע: ${esc(d.week)}</div>` : '') + '</section>';
  }
  h += sh;
  if (d.omerTonight || d.omer) h += `<section><h5>ספירת העומר</h5>${d.omerTonight ? `<div class="cdit">הערב סופרים: ${esc(d.omerTonight)}</div>` : ''}${d.omer && !d.omerTonight ? `<div class="cdit muted">היום הוא היום ה־${d.omer} לעומר</div>` : ''}</section>`;
  if (info.length) h += `<section><h5>לידיעה</h5>${info.map(x => `<div class="cdit muted">${esc(x.t)}</div>`).join('')}</section>`;
  if (d.learn && d.learn.length) h += `<section><h5>לימוד יומי</h5>${d.learn.map((l, i) => `<button class="cdlearn" data-l="${i}"><span>${esc(l.name)}</span><b>${esc(l.t)}</b></button>`).join('')}</section>`;
  // the times of the day
  if (zm) {
    const rows = zm.shown.map(x => `<div class="cdz${x.hi ? ' hi' : ''}"><span>${esc(x.name)}</span><b>${calTime(x.t, place.tz)}</b></div>`);
    h += `<section><h5>זמני היום – ${esc(place.name || 'מיקום אישי')}<button class="cdlink" id="cdPlace">שינוי</button></h5>${rows.join('')}<div class="cdnote">הזמנים מחושבים לפי מיקום המקום וגובהו; לשימוש להלכה יש להשוות ללוח המקומי.</div></section>`;
  } else {
    h += `<section><h5>זמני היום</h5><div class="cdit muted">כדי לראות את זמני היום בחרו מקום בהגדרות.</div><button class="cdlink" id="cdPlace">בחירת מקום</button></section>`;
  }
  h += `<section><h5>הימים שלי</h5>${mine.map(x => `<div class="cdmine"><b>${esc(x.t)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ''}<button class="cdlink" data-ed="${esc(String(x.id))}">עריכה</button></div>`).join('')}<button class="cdadd" id="cdAdd">${ICON('plus')}<span>יום אישי בתאריך הזה</span></button></section>`;
  side.innerHTML = h;
  // what other tools show of this day (CAL_DAY_PARTS): each in a box of its own, which takes no room while it is empty
  for (const part of CAL_DAY_PARTS) { const box = document.createElement('section'); box.className = 'cdmore'; side.appendChild(box); try { part(iso, box); } catch(e) { console.error(e); } }
  $$('[data-l]', side).forEach(b => b.onclick = ev => calOpenLearn(d.learn[+b.dataset.l].open, ev));
  $$('[data-ed]', side).forEach(b => b.onclick = () => calEventEdit(calEvents().find(e => String(e.id) === b.dataset.ed)));
  $('#cdAdd', side).onclick = () => calEventEdit(null, iso);
  const pl = $('#cdPlace', side); if (pl) pl.onclick = () => openSettings(['tools', 'tool-cal']);
}

// a place of daily learning in the library: the book, its chapter or daf, and the mishna (in a new tab; here = in this one: the home page)
async function calOpenLearn(o, ev, here){
  if (!o || !LIB.ready) return;
  const corp = { bavli: 'בבלי', yerushalmi: 'ירושלמי', mishna: 'משנה', tanakh: 'tanakh', rambam: 'rambam' }[o.kind];
  let f = null;
  if (corp) {
    let list = []; try { list = baseBooks(corp) || []; } catch(e) {}
    const want = norm(o.book), bare = norm(String(o.book).replace(/^הלכות /, ''));
    const x = list.find(x => norm(x.nm) === want) || list.find(x => norm(x.nm) === bare) || list.find(x => norm(x.nm).replace(/^הלכות /, '') === bare);
    f = x && x.f;
  }
  if (!f) {
    const want = norm(o.kind === 'bavli' ? 'בבלי ' + o.book : o.kind === 'yerushalmi' ? 'ירושלמי ' + o.book : o.book);
    const id = LIB.keyMap.get(want); if (id != null) f = LIB.files[id];
    if (!f) f = LIB.files.find(x => x.supported && x.role == null && norm(bareTitle(x.title)) === want);
  }
  if (!f) { toast('הספר לא נמצא בספרייה'); return; }
  const b = await loadBook(f.id);
  let u = 0;
  if (o.daf) { u = b.unitOfVal && b.unitOfVal.get(String(o.daf * 2)) != null ? b.unitOfVal.get(String(o.daf * 2)) : b.units.findIndex(x => +x.val === o.daf * 2); }
  else if (o.ch) u = b.units.findIndex(x => +x.val === o.ch);
  let k = null;
  if (o.v && u >= 0) { const e = unitLineIdx(b, b.units[u]).map(i => b.E[i]).find(e => e.ord === o.v); if (e) k = lineKey(b, e); }
  const prm = { p: f.path, u: Math.max(0, u) }; if (k) prm.k = k;
  here ? go(prm) : openInNewTab(prm);
}

/* ---------- a small window of the tool ---------- */
function calDlg(title, html, wide){
  calDlgClose();
  const w = document.createElement('div'); w.id = 'calDlg';
  w.innerHTML = `<div class="cdlg ${wide ? 'wide' : ''}" role="dialog" aria-label="${esc(title)}"><header><h3>${esc(title)}</h3><button class="calbtn" id="cdX" title="סגירה">${ICON('close')}</button></header><div class="cdbody">${html}</div></div>`;
  document.body.appendChild(w);
  $('#cdX', w).onclick = calDlgClose;
  w.onmousedown = e => { if (e.target === w) calDlgClose(); };
  w.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); calDlgClose(); } };
  setTimeout(() => { const f = $('input, select, button.pri', w); if (f) f.focus(); }, 0);
  return w;
}
function calDlgClose(){ const w = $('#calDlg'); if (w) w.remove(); }

// המרת תאריך: civil → Hebrew, Hebrew (in letters or chosen) → civil, and the days between two dates
async function calConverter(){
  const sel = CAL.sel || calToday();
  const c = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: sel });
  const w = calDlg('המרת תאריך', `
    <div class="cvrow"><label>תאריך לועזי</label><input type="date" id="cvG" value="${sel}"><span class="cvout" id="cvGout"></span></div>
    <div class="cvrow"><label>תאריך עברי</label><select id="cvHd">${Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}" ${i + 1 === c.h[2] ? 'selected' : ''}>${esc(calDayHeb(i + 1))}</option>`).join('')}</select>
      <select id="cvHm"></select><input type="number" id="cvHy" value="${c.h[0]}" min="3762" max="7000" style="width:90px"><span class="cvout" id="cvHo"></span></div>
    <div class="cvrow"><label>או בכתב</label><input type="text" id="cvT" placeholder='כ"ד כסלו תשפ"ז' style="width:220px"><span class="cvout" id="cvTo"></span></div>
    <hr>
    <div class="cvrow"><label>מספר הימים</label><input type="date" id="cvA" value="${calToday()}"><span>עד</span><input type="date" id="cvB" value="${sel}"><span class="cvout" id="cvAB"></span></div>
    <div class="cvrow end"><button class="calpill pri" id="cvJump">מעבר לתאריך בלוח</button></div>`);
  let target = sel;
  const months = async y => { const r = await DESK.call('hcal_hmonth', { y, m: 7 }); return r.months; };
  const fillMonths = async (y, keep) => { const ms = await months(y); $('#cvHm', w).innerHTML = ms.map(([m, n]) => `<option value="${m}" ${m === keep ? 'selected' : ''}>${esc(n)}</option>`).join(''); };
  const showG = async () => { try { const r = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: $('#cvG', w).value }); $('#cvGout', w).textContent = r.full; target = r.date; } catch(e) { $('#cvGout', w).textContent = ''; } };
  const showH = async () => { try { const r = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, y: +$('#cvHy', w).value, m: +$('#cvHm', w).value, d: +$('#cvHd', w).value }); $('#cvHo', w).textContent = `יום ${CAL_DOW[r.dow]}, ${calGregText(r.date)}`; target = r.date; } catch(e) { $('#cvHo', w).textContent = String(e.message || e); } };
  const showT = async () => { const t = $('#cvT', w).value.trim(); if (!t) { $('#cvTo', w).textContent = ''; return; } try { const r = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, text: t, near: c.h[0] }); $('#cvTo', w).textContent = `${r.full} = ${calGregText(r.date)}`; target = r.date; } catch(e) { $('#cvTo', w).textContent = String(e.message || e); } };
  const showAB = async () => { try { const r = await DESK.call('hcal_diff', { from: $('#cvA', w).value, to: $('#cvB', w).value }); const n = r.days; $('#cvAB', w).textContent = n === 0 ? 'אותו יום' : `${Math.abs(n).toLocaleString('he-IL')} ימים${Math.abs(n) >= 7 ? ` (${Math.floor(Math.abs(n) / 7)} שבועות${Math.abs(n) % 7 ? ' ו־' + Math.abs(n) % 7 + ' ימים' : ''})` : ''}${n < 0 ? ' לפני' : ''}`; } catch(e) { $('#cvAB', w).textContent = ''; } };
  $('#cvG', w).oninput = showG;
  $('#cvHd', w).onchange = showH; $('#cvHm', w).onchange = showH;
  $('#cvHy', w).onchange = async () => { await fillMonths(+$('#cvHy', w).value, +$('#cvHm', w).value); showH(); };
  $('#cvT', w).oninput = showT;
  $('#cvA', w).oninput = showAB; $('#cvB', w).oninput = showAB;
  $('#cvJump', w).onclick = () => { calDlgClose(); if (!toolSheetOn('cal')) calOpen(target); else calJump(target); };
  // the boxes answer from the moment the window is shown: the months are filled after
  showG(); showAB();
  await fillMonths(c.h[0], c.h[1]);
  showH();
}

/* ---------- the user's own days (S.calEvents) ---------- */
const CAL_EVK = [['yahrzeit', 'יום פטירה (יארצייט)'], ['birthday', 'יום הולדת'], ['other', 'אחר']];
async function calEventEdit(ev, iso){
  const isNew = !ev;
  ev = ev ? Object.assign({}, ev) : { id: Date.now().toString(36), kind: 'yahrzeit', cal: 'h', name: '' };
  // the civil date the form shows: of a Hebrew date its day in its own year (or this year)
  let gdate = iso || calToday();
  if (!isNew) {
    try {
      if (ev.cal === 'g') gdate = `${ev.y || new Date().getFullYear()}-${String(ev.m).padStart(2, '0')}-${String(ev.d).padStart(2, '0')}`;
      else { const r = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, y: ev.y || (await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: calToday() })).h[0], m: ev.m, d: ev.d }); gdate = r.date; }
    } catch(e) {}
  }
  const w = calDlg(isNew ? 'יום אישי חדש' : 'עריכת יום אישי', `
    <div class="cvrow"><label>סוג</label><div class="calseg" id="evK">${CAL_EVK.map(([k, n]) => `<button data-v="${k}" class="${ev.kind === k ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="cvrow"><label>שם</label><input type="text" id="evN" value="${esc(ev.name || '')}" placeholder="למשל: סבי ר' יעקב ב&quot;ר אברהם" style="flex:1"></div>
    <div class="cvrow"><label>התאריך</label><input type="date" id="evD" value="${gdate}"><label class="cvchk"><input type="checkbox" id="evS"> אחרי השקיעה</label><span class="cvout" id="evH"></span></div>
    <div class="cvrow"><label>חוזר בכל שנה</label><div class="calseg" id="evC">${[['h', 'לפי התאריך העברי'], ['g', 'לפי התאריך הלועזי'], ['once', 'פעם אחת בלבד']].map(([k, n]) => `<button data-v="${k}" class="${(ev.once ? 'once' : ev.cal) === k ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="cvrow"><label>תזכורת</label><select id="evR">${calRemindOpts(ev.remind, true)}</select></div>
    <div class="cvrow"><label>הערה</label><input type="text" id="evT" value="${esc(ev.note || '')}" style="flex:1"></div>
    <div class="cvrow end">${isNew ? '' : '<button class="calpill danger" id="evDel">מחיקה</button>'}<button class="calpill pri" id="evOk">שמירה</button></div>`);
  const seg = id => { $$(`#${id} button`, w).forEach(b => b.onclick = () => { $$(`#${id} button`, w).forEach(x => x.classList.toggle('on', x === b)); showH(); }); };
  const val = id => ($(`#${id} button.on`, w) || {}).dataset?.v;
  let hd = null;
  const showH = async () => {
    try {
      const g = $('#evD', w).value; const r = await DESK.call('hcal_convert', { day_plain: calSet().dayPlain === true, date: $('#evS', w).checked ? calAdd(g, 1) : g });
      hd = r; $('#evH', w).textContent = r.text;
    } catch(e) { hd = null; $('#evH', w).textContent = ''; }
  };
  seg('evK'); seg('evC');
  $('#evD', w).oninput = showH; $('#evS', w).onchange = showH;
  await showH();
  $('#evOk', w).onclick = () => {
    const name = $('#evN', w).value.trim(); if (!name) { $('#evN', w).focus(); return; }
    const c = val('evC'), g = $('#evD', w).value.split('-').map(Number);
    if (c !== 'g' && !hd) return;
    const [y, m, d] = c === 'g' ? g : hd.h;
    /** @type {Reader.CalEvent} */
    const out = { id: ev.id, kind: val('evK') || 'other', name, note: $('#evT', w).value.trim() || undefined, cal: c === 'g' ? 'g' : 'h', y, m, d };
    if (c === 'once') out.once = true;
    const r = $('#evR', w).value; if (r !== '') out.remind = Number(r);
    const list = calEvents().filter(e => e.id !== ev.id); list.push(out); S.calEvents = list; save();
    calDlgClose(); calDraw(); calTraySync();
  };
  const del = $('#evDel', w);
  if (del) del.onclick = async () => { if (!(await okConfirm(`למחוק את "${ev.name}"?`, { danger: true, ok: 'מחיקה' }))) return; S.calEvents = calEvents().filter(e => e.id !== ev.id); save(); calDlgClose(); calDraw(); calTraySync(); };
}
async function calMineList(){
  const list = calEvents().slice().sort((a, b) => (a.cal === b.cal ? 0 : a.cal === 'g' ? 1 : -1) || a.m - b.m || a.d - b.d);
  const months = new Map();
  for (const e of list) if (e.cal !== 'g' && !months.has(e.y + '|' + e.m)) { try { const r = await DESK.call('hcal_hmonth', { y: e.y || 5787, m: e.m }); months.set(e.y + '|' + e.m, r.name); } catch(x) {} }
  const when = e => e.cal === 'g' ? `${e.d} ב${CAL_GM[e.m - 1]}${e.once ? ' ' + e.y : ''}` : `${calDayHeb(e.d)} ${months.get(e.y + '|' + e.m) || ''}${e.once ? ' (פעם אחת)' : ''}`;
  const w = calDlg('הימים שלי', `${list.length ? `<div class="mylist">${list.map(e => `<button class="myrow" data-id="${esc(String(e.id))}"><b>${esc(e.name)}</b><span>${esc((CAL_EVK.find(k => k[0] === e.kind) || [, ''])[1])}</span><span>${esc(when(e))}</span></button>`).join('')}</div>`
    : '<div class="cdit muted">עוד לא נוספו ימים אישיים. ימי פטירה וימי הולדת מופיעים בלוח בכל שנה, לפי התאריך העברי או הלועזי.</div>'}
    <div class="cvrow end"><button class="calpill pri" id="myAdd">יום אישי חדש</button></div>`, true);
  $$('[data-id]', w).forEach(b => b.onclick = () => calEventEdit(calEvents().find(e => String(e.id) === b.dataset.id)));
  $('#myAdd', w).onclick = () => calEventEdit(null, CAL.sel);
}

/* ---------- the date in the taskbar ---------- */
// the side of the taskbar for the text: left or right (the owner's choice, Dec 2026); until the user chooses, the
// clock's side. The helper knows where the clock really is ('clock'), so only a side the user chose is sent;
// calTrayPos is the settings' guess for showing it (the left in a right-to-left Windows language, else the right)
function calTrayPosSent(){ const p = calSet().trayPos; return p === 'left' || p === 'right' ? p : 'clock'; }
function calTrayPos(){
  const p = calSet().trayPos;
  if (p === 'left' || p === 'right') return p;
  return /^(he|iw|ar|fa|ur|yi)\b/i.test((navigator.languages && navigator.languages[0]) || navigator.language || '') ? 'left' : 'right';
}
async function calTraySync(){
  if (!DESK.T) return;
  // the engine's places first: until the user chose one, Jerusalem is the first of them
  await calMeta();
  const c = calSet(), p = calPlace();
  const on = c.tray !== false && TOOLS.on('cal');
  DESK.T.invoke('cal_tray', { args: { on, israel: calIsrael(), turn: p ? calTurn() : 'midnight', lat: p ? p.lat : null, lon: p ? p.lon : null, elev: p ? p.elev || 0 : null,
    style: c.trayStyle || 'icon', pos: calTrayPosSent(), parts: calParts(), clock: c.trayClock === true && c.trayOver !== true, over: c.trayOver === true, size: c.traySize || 'normal', secs: c.traySecs === true, h12: c.trayH12 === true, ...calTold(),
    // the small calendar that comes up from the date shows what the calendar's own settings say
    minhag: c.minhag || 'sef', place_name: p ? p.name || '' : '', ...calWant(),
    fly: c.flyCal || 'both', events: TOOLS.on('cal') ? calEvents() : [], alerts: TOOLS.on('cal') ? calAlerts() : [], day_alert: calDayAlert() } }).then(r => {
    if (!r) return;
    // the date's own menu hid it while the program was closed: the setting follows
    if (r.off && c.tray !== false) { c.tray = false; save(); }
    // Windows' clock was turned on again in its own settings: ours follows; and whether this Windows can do without it
    if (r.clock_off && c.trayClock) { c.trayClock = false; save(); }
    CAL.clock = !!r.clock;
    // the program was opened by a click on the date: the calendar, once the library is up
    // (at the day chosen in the small calendar that comes up from the date, when it asked for one)
    if (r.open) { const day = r.day || undefined; let n = 0; const go = () => { if (LIB.ready || n++ > 60) calOpen(day); else setTimeout(go, 300); }; go(); }
  }).catch(() => {});
}

/* ---------- the settings (הגדרות ← כלים ← לוח שנה) ---------- */
function calAfter(){ save(); CAL.days.clear(); CAL.zm.clear(); calTraySync(); if (toolSheetOn('cal') && $('#calRoot')) calDraw(); }
/** @returns {Reader.Group[]} */
function calSettings(){
  const cv = (kind, k, t, d, more) => Object.assign({ kind, k: 'cal.' + k, t, d, get: () => calSet()[k], set: v => { calSet()[k] = v; }, after: calAfter }, more || {});
  const meta = CAL.meta;
  if (!meta) calMeta().then(() => { if (document.body.classList.contains('set-open')) setRedraw(); });
  const checks = (list, cur, key) => `<div class="calchecks">${list.map(x => `<label><input type="checkbox" data-k="${key}" data-id="${esc(x.id)}" ${cur.includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>`;
  // the times by their groups (עלות השחר, משיכיר, …), each group a small heading over its opinions
  const zmChecks = (key, cur, only) => (meta.zgroups || []).filter(g => !only || only.includes(g.id)).map(g => {
    const list = meta.zmanim.filter(x => x.g === g.id); if (!list.length) return '';
    return `<div class="calzg"><h6>${esc(g.name)}</h6>${checks(list, cur, key)}</div>`;
  }).join('');
  const wireChecks = (el, key, def) => $$('input', el).forEach(i => i.onchange = () => {
    const cur = new Set(Array.isArray(calSet()[key]) ? calSet()[key] : def);
    i.checked ? cur.add(i.dataset.id) : cur.delete(i.dataset.id);
    const order = (key === 'learn' ? meta.learn : meta.zmanim).map(x => x.id);
    calSet()[key] = order.filter(id => cur.has(id)); calAfter();
  });
  const placeOpts = () => [['', calIsrael() ? 'ירושלים (עד שתבחרו)' : 'לא נבחר']].concat((meta ? meta.places : []).map(p => [p.name, p.name])).concat([['@', 'מיקום אחר (לפי קווי רוחב ואורך)']]);
  const cur = calSet().place;
  const custom = cur && cur.custom;
  return [
    { name: 'הלוח', rows: [
      cv('seg', 'israel', 'הלוח של', 'קובע את ימי החג השני, את פרשת השבוע ואת ותן טל ומטר', { opts: [[true, 'ארץ ישראל'], [false, 'חוץ לארץ']], get: () => calIsrael() }),
      cv('seg', 'minhag', 'מנהג', 'קובע את תחילת אמירת הסליחות ואת נוסח ספירת העומר', { opts: [['ash', 'אשכנז'], ['sef', 'ספרד ועדות המזרח']], get: () => calSet().minhag || 'sef' }),
      cv('toggle', 'walled', 'פורים בט"ו באדר', 'כמו בירושלים ובערים המוקפות חומה', { get: () => calWalled() }),
      { kind: 'html', t: 'הימים שיוצגו', d: 'החגים, חול המועד, חנוכה ופורים מוצגים תמיד', wideRow: true, kw: 'מועדים ראש חודש צומות שבת מברכים מולד תקופה ערב חג',
        html: () => meta ? checks(meta.kinds || [], (meta.kinds || []).map(x => x.id).filter(id => !calTold().hide.includes(id)), 'hide') : '<span class="setmuted">טוען…</span>',
        wire: el => meta && $$('input', el).forEach(i => i.onchange = () => { calSet().hide = $$('input', el).filter(x => !x.checked).map(x => x.dataset.id); calAfter(); }) },
      cv('toggle', 'dayPlain', 'יום החודש בלי גרשיים', 'י"ח נכתב יח, בלוח, בלוח הקטן ובשורת המשימות. בשנה הגרשיים נשארים', { get: () => calSet().dayPlain === true, after: () => { calAfter(); setRedraw(); } }),
      cv('seg', 'view', 'התצוגה בפתיחה', '', { opts: [['hm', 'חודש עברי'], ['gm', 'חודש לועזי']], get: () => calSet().view || 'hm' }),
    ] },
    { name: 'המקום וזמני היום', rows: [
      cv('select', 'placeName', 'המקום', 'לזמני היום, להדלקת הנרות ולמעבר התאריך בשקיעה', { opts: placeOpts(), get: () => cur ? (cur.custom ? '@' : cur.name) : '',
        set: v => { if (!v) delete calSet().place; else if (v === '@') calSet().place = Object.assign({ custom: true, name: 'המקום שלי', lat: 31.778, lon: 35.235, elev: 0, tz: 'Asia/Jerusalem' }, cur && cur.custom ? cur : {}); else { const p = meta.places.find(x => x.name === v); if (p) calSet().place = Object.assign({}, p); } },
        after: () => { calAfter(); setRedraw(); } }),
      ...(custom ? [{ kind: 'html', t: 'המיקום', d: 'קו רוחב (צפון חיובי), קו אורך (מזרח חיובי), גובה במטרים, ואזור הזמן (למשל Asia/Jerusalem)', kw: 'קו רוחב אורך גובה',
        html: () => `<div class="calplace">${[['lat', 'רוחב'], ['lon', 'אורך'], ['elev', 'גובה'], ['tz', 'אזור זמן']].map(([k, n]) => `<label>${n}<input data-p="${k}" value="${esc(String(cur[k] ?? ''))}" ${k === 'tz' ? 'dir="ltr" style="width:150px"' : 'type="number" step="any" style="width:90px"'}></label>`).join('')}</div>`,
        wire: el => $$('input', el).forEach(i => i.onchange = () => { const p = calSet().place; p[i.dataset.p] = i.dataset.p === 'tz' ? i.value.trim() : +i.value; calAfter(); }) }] : []),
      cv('select', 'luach', 'הזמנים לפי', 'לפי לוח מודפס, או לפי השיטות שתבחרו אחת אחת', { opts: [['', 'השיטות שאבחר'], ['itim', 'לוח עתים לבינה'], ['ohc', 'לוח אור החיים']], get: () => calSet().luach || '', after: () => { calAfter(); setRedraw(); } }),
      cv('toggle', 'round', 'עיגול הזמנים לחומרא', 'סוף זמן מעוגל לדקה שלפניו, ותחילת זמן לדקה שאחריו. כשזה כבוי: לדקה הקרובה', { get: () => calSet().round !== false }),
      cv('toggle', 'candlesOwn', 'הדלקת נרות כמנהג המקום', 'כשזה כבוי בוחרים כאן כמה דקות לפני השקיעה', { get: () => !calSet().candles, set: v => { calSet().candles = v ? undefined : (calPlace() || {}).candles || 18; }, after: () => { calAfter(); setRedraw(); } }),
      ...(calSet().candles ? [cv('num', 'candles', 'דקות לפני השקיעה', '', { min: 1, max: 60 })] : []),
      ...(calSet().luach ? [
        { kind: 'html', t: 'הזמנים שיוצגו', d: 'רבנו תם מוצג רק במוצאי שבת וחג, וזמני החמץ בערב פסח', wideRow: true, kw: 'זמנים עלות השחר הנץ קריאת שמע שקיעה צאת הכוכבים רבנו תם',
          html: () => meta ? checks(meta.luach, meta.luach.map(x => x.id).filter(id => !(calSet().luachOff || []).includes(id)), 'luachOff') : '<span class="setmuted">טוען…</span>',
          wire: el => meta && $$('input', el).forEach(i => i.onchange = () => { calSet().luachOff = $$('input', el).filter(x => !x.checked).map(x => x.dataset.id); calAfter(); }) },
      ] : [
        { kind: 'html', t: 'הזמנים שיוצגו', d: '', wideRow: true, kw: 'זמנים עלות השחר הנץ קריאת שמע שקיעה צאת הכוכבים רבנו תם',
          html: () => meta ? zmChecks('zm', calZm()) : '<span class="setmuted">טוען…</span>', wire: el => meta && wireChecks(el, 'zm', CAL_ZM_DEF) },
        { kind: 'html', t: 'צאת השבת והחג לפי', d: 'הזמנים שיוצגו במוצאי שבת ויום טוב', wideRow: true, kw: 'מוצאי שבת צאת השבת רבנו תם',
          html: () => meta ? zmChecks('shabEnd', calShabEnd(), ['tzeit', 'rt']) : '<span class="setmuted">טוען…</span>', wire: el => meta && wireChecks(el, 'shabEnd', CAL_SHAB_DEF) },
      ]),
    ] },
    { name: 'לימוד יומי', rows: [
      { kind: 'html', t: 'המסלולים שיוצגו בכל יום', d: 'לחיצה על מסלול בלוח פותחת את המקום בספרייה', wideRow: true, kw: 'דף יומי משנה יומית רמב"ם תהלים',
        html: () => meta ? checks(meta.learn, calLearn(), 'learn') : '<span class="setmuted">טוען…</span>', wire: el => meta && wireChecks(el, 'learn', CAL_LEARN_DEF) },
    ] },
    { name: 'שורת המשימות', rows: [
      cv('toggle', 'tray', 'התאריך העברי בשורת המשימות', 'גם כשהתוכנה סגורה (עולה עם הפעלת המחשב); לחיצה פותחת לוח קטן', { get: () => calSet().tray !== false, after: () => { calAfter(); setRedraw(); } }),
      ...(calSet().tray !== false ? [
        cv('seg', 'trayStyle', 'הצורה', 'סמל: היום בחודש ליד השעון. טקסט: התאריך, ומתחתיו היום והחג או הפרשה', { opts: [['icon', 'סמל'], ['text', 'טקסט'], ['both', 'שניהם']], get: () => calSet().trayStyle || 'icon', after: () => { calAfter(); setRedraw(); } }),
        ...(calSet().trayStyle === 'text' || calSet().trayStyle === 'both' ? [
          cv('seg', 'trayPos', 'צד הטקסט', 'בצד של השעון הטקסט עומד לידו, ובצד השני בפינת המסך. רק במקום פנוי: אם אין מקום בצד שנבחר הוא עובר לצד השני', { opts: [['left', 'שמאל'], ['right', 'ימין']], get: () => calTrayPos() }),
          ...(CAL.clock ? [cv('select', 'trayClockHow', 'השעון של Windows', 'מוסתר: הטקסט בצד שנבחר. במקומו: מכסה את השעון ולפעמים קופץ; מוסיף ל-Windows שניות בשעון ורווח בסוף השעה, גם בתוכנות אחרות', { opts: [['', 'נשאר'], ['hide', 'מוסתר'], ['over', 'הטקסט במקומו (לא יציב)']],
            get: () => calSet().trayOver === true ? 'over' : calSet().trayClock === true ? 'hide' : '',
            set: v => { const c = calSet(); c.trayClock = v === 'hide'; c.trayOver = v === 'over'; if (v) c.trayParts = [...new Set([...calParts(), 'hour', 'civil'])]; },
            after: () => { calAfter(); setRedraw(); } })] : []),
          { kind: 'html', t: 'מה כתוב בו', d: 'התאריך העברי כתוב תמיד. השעה והתאריך הלועזי עומדים בטור משלהם, לצידו', wideRow: true, kw: 'שעה שעון תאריך לועזי יום בשבוע פרשה',
            html: () => checks([{ id: 'weekday', name: 'היום בשבוע' }, { id: 'event', name: 'המועד או הפרשה' }, { id: 'hour', name: 'השעה' }, { id: 'civil', name: 'התאריך הלועזי' }], calParts(), 'trayParts'),
            wire: el => $$('input', el).forEach(i => i.onchange = () => { calSet().trayParts = $$('input', el).filter(x => x.checked).map(x => x.dataset.id); calAfter(); }) },
          cv('seg', 'traySize', 'גודל הטקסט', 'בשורת משימות נמוכה הטקסט קטן לפי המקום', { opts: [['small', 'קטן'], ['normal', 'רגיל'], ['large', 'גדול']], get: () => calSet().traySize || 'normal' }),
          cv('toggle', 'traySecs', 'שעון עם שניות', 'כשהשעה כתובה בטקסט', { get: () => calSet().traySecs === true }),
          cv('toggle', 'trayH12', 'שעון של 12 שעות', 'השעה עם AM או PM אחריה, כשהיא כתובה בטקסט', { get: () => calSet().trayH12 === true }),
        ] : []),
        cv('seg', 'flyCal', 'הלוח הקטן', 'הלוח שנפתח בלחיצה על התאריך: חודשים עבריים עם התאריך הלועזי, עבריים בלבד, או חודשים לועזיים', { opts: [['both', 'עברי ולועזי'], ['hebrew', 'עברי'], ['civil', 'לועזי']], get: () => calSet().flyCal || 'both' }),
      ] : []),
      ...(calSet().tray !== false ? [cv('seg', 'trayTurn', 'התאריך מתחלף', 'לפי המקום שנבחר למעלה. צאת הכוכבים: 8.5° מתחת לאופק', { opts: [['midnight', 'בחצות'], ['sunset', 'בשקיעה'], ['night', 'בצאת הכוכבים']], get: () => calTurn() })] : []),
    ] },
    calAlertsGroup(meta),
  ];
}

const calStyle = document.createElement('style');
calStyle.textContent = `#calRoot{display:flex;flex-direction:column;height:100%;font-family:var(--ui);color:var(--ink)}
#calRoot .calbar{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:10px 18px;padding-inline-end:62px;border-bottom:1px solid var(--line)}
#calRoot .calnav{display:flex;align-items:center;gap:6px}
#calRoot .calnav h2{margin:0;min-width:200px;text-align:center;font:700 22px var(--ui);color:var(--brand)}
#calRoot .calnav h2 small{display:block;font:400 13px var(--ui);color:var(--muted)}
.calbtn{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border:0;border-radius:8px;background:none;color:inherit;cursor:pointer}
.calbtn:hover{background:var(--hov)}.calbtn svg{width:18px;height:18px}
.calpill{font:500 14px var(--ui);padding:6px 14px;border-radius:18px;border:1px solid var(--line);background:var(--paper,var(--bg));color:var(--ink);cursor:pointer}
.calpill:hover{border-color:var(--muted)}.calpill.pri{background:var(--pri,var(--brand));border-color:var(--pri,var(--brand));color:var(--priInk,#fff)}
.calpill.danger{color:#b3261e;border-color:#e3b4b0}
.calseg{display:inline-flex;border:1px solid var(--line);border-radius:18px;overflow:hidden}
.calseg button{font:500 14px var(--ui);padding:6px 14px;border:0;background:none;color:var(--ink);cursor:pointer}
.calseg button+button{border-inline-start:1px solid var(--line)}
.calseg button.on{background:var(--brandSoft);color:var(--brand);font-weight:700}
#calRoot .caltools{display:flex;align-items:center;gap:6px;margin-inline-start:auto}
#calRoot .calbody{flex:1;display:flex;min-height:0}
#calRoot .calmain{flex:1;overflow:auto;padding:12px 16px}
#calRoot .calside{width:340px;flex:none;overflow:auto;border-inline-start:1px solid var(--line);padding:14px 16px;background:var(--paper,var(--bg))}
.calgrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.calhd{text-align:center;font:600 13px var(--ui);color:var(--muted);padding:2px 0 4px}
.calday{display:flex;flex-direction:column;align-items:stretch;gap:3px;min-height:104px;padding:6px 7px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);cursor:pointer;text-align:start;font:inherit;overflow:hidden}
.calday:hover{border-color:var(--muted)}
.calday.out{opacity:.45}.calday.shab{background:var(--brandSoft)}
.calday.today{border:2px solid var(--brand2,var(--brand))}
.calday.sel{outline:2px solid var(--brand);outline-offset:1px}
.calnum{display:flex;justify-content:space-between;align-items:baseline}
.calnum b{font:700 20px var(--font,serif);color:var(--brand)}
.calday.yt .calnum b,.calday.fast .calnum b{color:#b3261e}
.calnum small{font-size:11.5px;color:var(--muted)}
.calchip{display:block;font-size:12px;line-height:1.35;padding:1px 6px;border-radius:6px;background:var(--box,rgba(0,0,0,.05));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.calchip.k-yt{background:rgba(179,38,30,.12);color:#8c1d16;font-weight:600}
.calchip.k-fast{background:rgba(120,120,120,.16)}
.calchip.k-chol,.calchip.k-minor{background:rgba(178,131,75,.16)}
.calchip.k-rc{background:rgba(0,88,115,.10);color:var(--brand)}
.calchip.k-shabbat,.calchip.k-par{color:var(--brand);background:none;padding-inline:2px;font-weight:600}
.calchip.k-erev{color:var(--muted);background:none;padding-inline:2px}
.calchip.k-ev{background:rgba(142,68,173,.14)}
.calmore{font-size:11.5px;color:var(--muted)}
.calsht{display:flex;justify-content:space-between;gap:6px;margin-top:auto;padding:0 2px;font-size:12px;line-height:1.35;color:var(--brand)}
.calsht i{font-style:normal;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.calsht em{display:none;font-style:normal}.calsht b{flex:none;font-variant-numeric:tabular-nums}
.calyear{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}
.calmini h4{margin:0 0 6px;font:700 16px var(--ui);color:var(--brand);cursor:pointer}
.calminigrid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}
.calminigrid i{font-style:normal;font-size:11px;color:var(--muted);text-align:center}
.calminigrid button{font:14px var(--font,serif);padding:3px 0;border:0;border-radius:5px;background:none;color:var(--ink);cursor:pointer}
.calminigrid button:hover{background:var(--hov)}
.calminigrid button.shab{color:var(--brand);font-weight:700}
.calminigrid button.yt{background:rgba(179,38,30,.15)}.calminigrid button.fast{background:rgba(120,120,120,.2)}
.calminigrid button.minor{background:rgba(178,131,75,.2)}.calminigrid button.rc{background:rgba(0,88,115,.12)}.calminigrid button.ev{box-shadow:inset 0 -2px 0 #8e44ad}
.calminigrid button.today{outline:2px solid var(--brand2,var(--brand))}.calminigrid button.sel{outline:2px solid var(--brand)}
.callistw h4{margin:14px 0 4px;font:700 16px var(--ui);color:var(--brand)}
.callist{display:grid;grid-template-columns:110px 70px 140px 1fr;gap:10px;align-items:baseline;width:100%;padding:5px 8px;border:0;border-bottom:1px solid var(--line);background:none;color:var(--ink);font:inherit;text-align:start;cursor:pointer}
.callist:hover{background:var(--hov)}.callist span{color:var(--muted);font-size:13px}.callist.k-yt b{color:#8c1d16}
.calside section{margin-bottom:16px}
.calside h5{display:flex;align-items:center;gap:8px;margin:0 0 6px;font:700 13.5px var(--ui);color:var(--brand)}
.cdmore:empty{display:none}
.cdhead{display:flex;gap:12px;align-items:center;margin-bottom:14px}
.cdhead .cdbig{font:700 40px var(--font,serif);color:var(--brand);min-width:56px;text-align:center}
.cdhead b{display:block;font-size:16px}.cdhead small{color:var(--muted)}
.cdit{font-size:14px;padding:2px 0}.cdit.muted{color:var(--muted);font-size:13px}.cdit.k-yt{color:#8c1d16;font-weight:700}.cdit.k-par{color:var(--brand);font-weight:700}
.cdlearn{display:flex;flex-direction:column;width:100%;text-align:start;padding:5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:inherit;cursor:pointer;margin-bottom:4px}
.cdlearn:hover{border-color:var(--brand)}.cdlearn span{font-size:12px;color:var(--muted)}
.cdz{display:flex;justify-content:space-between;gap:8px;font-size:13.5px;padding:3px 0;border-bottom:1px dotted var(--line)}
.cdz b{font-variant-numeric:tabular-nums}.cdz.hi b{color:var(--brand)}
.cdsh{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:14px;padding:3px 0}
.cdsh small{display:block;font-size:12px;color:var(--muted)}.cdsh b{font-size:16px;color:var(--brand);font-variant-numeric:tabular-nums}
.cdnote{font-size:11.5px;color:var(--muted);margin-top:6px}
.cdlink{border:0;background:none;color:var(--brand);font:inherit;font-size:12.5px;text-decoration:underline;cursor:pointer;padding:0}
.cdmine{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline;font-size:14px;padding:2px 0}.cdmine small{color:var(--muted);width:100%}
.cdadd{display:inline-flex;align-items:center;gap:6px;border:1px dashed var(--line);border-radius:8px;background:none;color:var(--muted);font:inherit;font-size:13px;padding:5px 10px;cursor:pointer;margin-top:4px}
.cdadd:hover{color:var(--brand);border-color:var(--brand)}.cdadd svg{width:14px;height:14px}
#calDlg{position:fixed;inset:0;z-index:900;background:rgba(0,0,0,.28);display:flex;align-items:flex-start;justify-content:center;font-family:var(--ui)}
#calDlg .cdlg{background:var(--bg);color:var(--ink);width:min(640px,96vw);max-height:90vh;display:flex;flex-direction:column;border-radius:0 0 14px 14px;box-shadow:0 12px 40px rgba(0,0,0,.28)}
#calDlg .cdlg.wide{width:min(760px,96vw)}
#calDlg header{display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--line)}
#calDlg header h3{flex:1;margin:0;font:700 19px var(--ui);color:var(--brand)}
#calDlg .cdbody{padding:14px 18px 18px;overflow:auto}
#calDlg hr{border:0;border-top:1px solid var(--line);margin:12px 0}
.cvrow{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:9px 0}
.cvrow>label:first-child{min-width:100px;font-weight:600;color:var(--muted);font-size:14px}
.cvrow input,.cvrow select{font:14px var(--ui);padding:5px 8px;border:1px solid var(--line);border-radius:7px;background:var(--bg);color:var(--ink)}
.cvrow.end{justify-content:flex-end;margin-top:16px}
.cvout{color:var(--brand);font-weight:600}
.cvchk{display:inline-flex;align-items:center;gap:5px;font-size:14px;cursor:pointer}.cvchks{display:flex;flex-direction:column;gap:4px}
.mylist{display:flex;flex-direction:column}
.myrow{display:grid;grid-template-columns:1fr 150px 150px;gap:10px;padding:7px 6px;border:0;border-bottom:1px solid var(--line);background:none;color:var(--ink);font:inherit;text-align:start;cursor:pointer}
.myrow:hover{background:var(--hov)}.myrow span{color:var(--muted);font-size:13px}
.calzg{width:100%;margin-bottom:8px}.calzg h6{margin:6px 0 4px;font:600 13px var(--ui);color:var(--brand)}
/* down the first column to its end, then the next one */
.calchecks{columns:270px;column-gap:16px;width:100%}
.calchecks label{display:flex;gap:6px;margin-bottom:4px;break-inside:avoid;align-items:center;cursor:pointer;font-size:14px}
.calals{display:flex;flex-direction:column;align-items:flex-start;gap:6px;width:100%}.calal{display:flex;align-items:center;gap:14px;font-size:14px}.calal select{width:290px;font:14px var(--ui);padding:5px 8px;border:1px solid var(--line);border-radius:7px;background:var(--bg);color:var(--ink)}.calal .calalw{width:135px}
.calplace{display:flex;flex-wrap:wrap;gap:10px}.calplace label{display:flex;gap:6px;align-items:center;font-size:13px}
.calplace input{font:14px var(--ui);padding:4px 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
@media (max-width:1100px){#calRoot .calside{width:280px}.calday{min-height:86px}.calsht i span{display:none}.calsht em{display:inline}.calsht:has(em){gap:0 3px;flex-wrap:wrap}}`;
document.head.appendChild(calStyle);

TOOLS.add({ id: 'cal', icon: 'calendar', name: 'לוח שנה', about: 'לוח עברי ולועזי: חגים, פרשות, זמני היום, לימוד יומי, וימים אישיים', open: () => calOpen(undefined, true), settings: calSettings, toggled: () => calTraySync() });
// the date in the taskbar: once the page is up, and (`toggled`) whenever the tool is turned on or off
setTimeout(calTraySync, 1500);
