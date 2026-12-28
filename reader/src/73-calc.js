/* =====================================================================
   חשבון ושיעורים – a tool of כלים, shown in ONE tab of the program (#calc=<section>), never in a window over the page
   (the owner's wish, Dec 2026). Four parts:
     תאריכים     – a day from the Hebrew calendar, the Gregorian, the Julian or the Hijri to all of them, with the
                   day of the week and the year in every count; the time between two days; a day ± days/months/years
     שנים ומניינים – a year in one count (לבריאה, למניינם, לשטרות, לחורבן …, also in letters) in all the others
     גימטריה     – a text by eight methods, a sum with numbers in letters, and the words, phrases and verses of
                   the Torah, the Tanakh or the library with the same value
     מידות ושיעורים – the measures converter (72-measures.ts, drawn into this tab)
   Every calculation is the engine's (crates/okcore/src/calc.rs: cal_* and gem*); this file only draws.
   The section shown: S.calcSec. The tool's settings (the opinions of the measures) are its page in the settings.
   ===================================================================== */
const CALC_NAME = 'חשבון ושיעורים';
const CALC = { tab: null, today: null, find: null };
const CALC_SECS = [['dates', 'תאריכים', 'calendar'], ['years', 'שנים ומניינים', 'history'], ['gem', 'גימטריה', 'gem'], ['meas', 'מידות ושיעורים', 'ruler']];
const CALC_CALS = [['h', 'עברי'], ['g', 'לועזי'], ['j', 'יוליאני'], ['i', 'הג\'רי'], ['p', 'פרסי']];
const CALC_ERAS = [['briah', 'לבריאת העולם'], ['ce', 'למניינם'], ['shtarot', 'לשטרות'], ['churban2', 'לחורבן הבית השני'], ['churban1', 'לחורבן הבית הראשון'], ['yetzia', 'ליציאת מצרים'], ['hijri', 'להג\'רה']];
/** @type {Engine.Call} */
const calcCall = (cmd, a) => DESK.call(cmd, a);
const calcErr = e => `<div class="cxerr">${esc(String((e && e.message) || e || '').replace(/^Error:\s*/, ''))}</div>`;

ICONS.gem = '<path d="M10 4 8 20M16 4l-2 16M5 9h15M4 15h15"/>';

/* ---------- the tab ---------- */
const calcTabIdx = () => (S.tabs || []).findIndex(t => t && t.params && t.params.calc);
function calcOpen(sec){
  if (sec) S.calcSec = sec;
  const want = { calc: S.calcSec || 'dates' };
  const i = calcTabIdx();
  if (i >= 0) { S.tabIdx = i; S.tabs[i].params = want; save(); ST.hl = null; go(want); return; }
  const cur = parseHash();
  if (Object.keys(cur).length) openInNewTab(want); else go(want);
}
function measOpen(){ calcOpen('meas'); }   // the lesson tool's bar opens the tab at the measures
TABVIEWS.push({ key: 'calc', show: calcShow, title: () => CALC_NAME });   // its page in its tab (10-navigation.js)

function calcShow(){
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  const sec = CALC_SECS.some(s => s[0] === parseHash().calc) ? parseHash().calc : (S.calcSec || 'dates');
  if (S.calcSec !== sec) { S.calcSec = sec; save(); }
  $('#view').innerHTML = `<div class="cx">
      <div class="cxtop">${CALC_SECS.map(([id, name, ic]) => `<button class="cxsec ${id === sec ? 'sel' : ''}" data-sec="${id}">${ICON(ic)}<span>${esc(name)}</span></button>`).join('')}
        <button class="cxgear" title="הגדרות הכלי" aria-label="הגדרות">${ICON('settings')}</button></div>
      <div class="cxbody" id="cxBody"></div></div>`;
  $$('.cxsec', $('#view')).forEach(b => b.onclick = () => { S.calcSec = b.dataset.sec; save(); const i = calcTabIdx(); if (i >= 0) S.tabs[i].params = { calc: b.dataset.sec }; go({ calc: b.dataset.sec }, false); });
  $('.cxgear', $('#view')).onclick = () => openSettings(['tools', 'tool-calc']);
  setTimeout(syncTab, 0);
  const body = $('#cxBody');
  ({ dates: calcDates, years: calcYears, gem: calcGem, meas: calcMeas })[sec](body);
}

/* ---------- today, by the computer's clock ---------- */
async function calcToday(){
  const n = new Date();
  try { CALC.today = await calcCall('cal_info', { cal: 'g', y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() }); } catch(e) { CALC.today = null; }
  return CALC.today;
}

/* ---------- a day: calendar, day, month, year ---------- */
// st = {cal, y, m, d}; onchange(st) after every change that makes a whole day
async function calcPicker(host, st, onchange){
  const months = async () => { try { return (await calcCall('cal_months', { cal: st.cal, y: st.y })).months; } catch(e) { return null; } };
  let drawn = 0, edits = 0; // edits: a choice made while the calendar's change was still on its way wins over it
  async function draw(){
    const n = ++drawn;
    const ms = (await months()) || [];
    if (n !== drawn) return; // a newer draw is on its way
    const cur = ms.find(x => x[0] === st.m) || ms[0];
    if (cur && st.m !== cur[0]) st.m = cur[0];
    const days = cur ? cur[2] : 31;
    if (st.d > days) st.d = days;
    const dayTxt = n => st.cal === 'h' ? heb(n).replace(/["'׳״]/g, '') : n;
    host.innerHTML = `<div class="cxpick">
        <select class="cxcal" aria-label="לוח">${CALC_CALS.map(([k, n]) => `<option value="${k}" ${k === st.cal ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <select class="cxd" aria-label="יום">${Array.from({ length: days }, (_, i) => `<option value="${i + 1}" ${i + 1 === st.d ? 'selected' : ''}>${dayTxt(i + 1)}</option>`).join('')}</select>
        <select class="cxm" aria-label="חודש">${ms.map(([m, n]) => `<option value="${m}" ${m === st.m ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <input class="cxy" aria-label="שנה" value="${esc(st.cal === 'h' && st.yt ? st.yt : st.y)}" title="${st.cal === 'h' ? 'שנה במספר (5787) או באותיות (תשפ&quot;ז)' : st.cal === 'i' ? 'שנה להג\'רה' : st.cal === 'p' ? 'שנה בלוח הפרסי (1–3177)' : 'שנה; לפני הספירה: מספר שלילי (0 = שנה אחת לפנה&quot;ס)'}">
        <button class="cxnow" title="היום">היום</button></div>`;
    $('.cxcal', host).onchange = async e => {
      // the same day in the other calendar
      const was = { cal: st.cal, y: st.y, m: st.m, d: st.d }, mine = ++edits;
      st.cal = e.target.value;
      try { const r = await calcCall('cal_info', was); const x = r[st.cal] || r.g; if (mine === edits) Object.assign(st, { y: x.y, m: x.m, d: x.d, yt: '' }); } catch(_) {}
      await draw(); onchange(st);
    };
    $('.cxd', host).onchange = e => { edits++; st.d = +e.target.value; onchange(st); };
    $('.cxm', host).onchange = async e => { edits++; st.m = +e.target.value; await draw(); onchange(st); };
    const yi = $('.cxy', host);
    let t = 0;
    // a year in digits is taken at once (so a month chosen right after it belongs to it); the page is drawn again a moment later
    yi.oninput = () => {
      const v = yi.value.trim();
      if (/^-?\d+$/.test(v) && !(st.cal === 'h' && !(+v >= 1 && +v <= 9999))) { edits++; st.y = +v; st.yt = ''; yi.classList.remove('bad'); }
      clearTimeout(t); t = setTimeout(async () => {
        let y = /^-?\d+$/.test(v) ? +v : null;
        if (y == null && v && st.cal === 'h') { try { y = (await calcCall('cal_year', { era: 'briah', n: v })).am; } catch(_) { y = null; } }
        if (y == null || (st.cal === 'h' && !(y >= 1 && y <= 9999))) { yi.classList.add('bad'); return; }
        yi.classList.remove('bad');
        st.y = y; st.yt = /\d/.test(v) ? '' : v;
        const had = document.activeElement === yi;
        await draw();
        if (had) { const ni = $('.cxy', host); ni.focus(); ni.setSelectionRange(ni.value.length, ni.value.length); }
        onchange(st);
      }, 350);
    };
    yi.onfocus = () => yi.select();
    $('.cxnow', host).onclick = async () => {
      const t = CALC.today || await calcToday(); if (!t) return;
      const x = t[st.cal] || t.g; edits++; Object.assign(st, { y: x.y, m: x.m, d: x.d, yt: '' }); await draw(); onchange(st);
    };
  }
  await draw();
}
// a new picker starts on today, in the Hebrew calendar
async function calcStart(cal){
  const t = CALC.today || await calcToday();
  const x = t ? (t[cal] || t.g) : { y: 5787, m: 7, d: 1 };
  return { cal: t ? cal : 'h', y: x.y, m: x.m, d: x.d };
}

function calcDayHtml(r, big){
  const rows = [['עברי', r.h.full], ['לועזי', r.g.text]];
  if (r.j) rows.push(['יוליאני', r.j.text + ' <small>(הלוח שנהג עד 1582)</small>']);
  if (r.i) rows.push(['הג\'רי', r.i.text + ' <small>(לפי החשבון הקבוע)</small>']);
  return `<div class="cxday ${big ? 'big' : ''}"><div class="cxdow">${esc(r.dowName)}</div>
      ${rows.map(([k, v]) => `<div class="cxrow"><span>${k}</span><b>${k === 'עברי' ? esc(v) : v}</b></div>`).join('')}
      <div class="cxsub">${r.h.leap ? 'שנה מעוברת' : 'שנה פשוטה'}, ${r.h.yearDays} ימים</div>
      ${big && r.more && r.more.length ? `<details class="cxmore" ${S.calcMore ? 'open' : ''}><summary>לוחות וספירות נוספים</summary>${r.more.map(([k, v, n]) => `<div class="cxrow"><span>${esc(k)}</span><b dir="auto">${esc(v)}</b>${n ? ` <small>${esc(n)}</small>` : ''}</div>`).join('')}</details>` : ''}</div>`;
}

/* ---------- תאריכים ---------- */
async function calcDates(body){
  body.innerHTML = `<div class="cxgrid">
      <section class="cxcard wide"><h3>המרת תאריך</h3><div id="cxP1"></div>
        <label class="cxchk" id="cxEveL"><input type="checkbox" id="cxEve"> אחרי השקיעה (היום העברי כבר התחלף)</label><div id="cxR1" class="cxres"></div></section>
      <section class="cxcard"><h3>כמה זמן בין שני תאריכים</h3><div class="cxlbl">מתאריך</div><div id="cxPa"></div><div class="cxlbl">עד תאריך</div><div id="cxPb"></div><div id="cxR2" class="cxres"></div></section>
      <section class="cxcard"><h3>הוספה והפחתה</h3><div id="cxPc"></div>
        <div class="cxpick"><select id="cxSign"><option value="1">ועוד</option><option value="-1">פחות</option></select><input id="cxN" type="number" value="1" min="0" style="width:90px">
          <select id="cxUnit"><option value="d">ימים</option><option value="w">שבועות</option><option value="m">חודשים</option><option value="y" selected>שנים</option></select>
          <select id="cxBy" title="חודשים ושנים לפי איזה לוח"><option value="h">בלוח העברי</option><option value="g">בלוח הלועזי</option></select></div>
        <div id="cxR3" class="cxres"></div></section></div>`;
  const p1 = await calcStart('h'), pa = await calcStart('h'), pb = await calcStart('h'), pc = await calcStart('h');
  pa.y -= 1;
  const one = async () => {
    $('#cxEveL').style.display = p1.cal === 'h' ? 'none' : '';
    try { $('#cxR1').innerHTML = calcDayHtml(await calcCall('cal_info', Object.assign({ eve: $('#cxEve').checked }, p1)), true); } catch(e) { $('#cxR1').innerHTML = calcErr(e); }
    const mo = $('#cxR1 .cxmore'); if (mo) mo.ontoggle = () => { S.calcMore = mo.open; save(); };
  };
  const two = async () => {
    try {
      const r = await calcCall('cal_diff', { a: pa, b: pb });
      const ymd = ([y, m, d]) => [y && (y === 1 ? 'שנה אחת' : `${y} שנים`), m && (m === 1 ? 'חודש אחד' : `${m} חודשים`), (d || !(y || m)) && (d === 1 ? 'יום אחד' : `${d} ימים`)].filter(Boolean).join(', ');
      $('#cxR2').innerHTML = `<div class="cxday"><div class="cxbig"><b>${r.days.toLocaleString('he-IL')}</b> ימים</div>
          <div class="cxrow"><span>בשבועות</span><b>${r.weeks[0].toLocaleString('he-IL')} שבועות${r.weeks[1] ? (r.weeks[1] === 1 ? ' ויום אחד' : ` ו־${r.weeks[1]} ימים`) : ''}</b></div>
          <div class="cxrow"><span>בלוח העברי</span><b>${ymd(r.h)}</b></div><div class="cxrow"><span>בלוח הלועזי</span><b>${ymd(r.g)}</b></div>
          <div class="cxsub">${esc(r.a.h.text)} (${esc(r.a.dowName)}) – ${esc(r.b.h.text)} (${esc(r.b.dowName)})</div></div>`;
    } catch(e) { $('#cxR2').innerHTML = calcErr(e); }
  };
  const three = async () => {
    const n = (+$('#cxN').value || 0) * +$('#cxSign').value;
    try { $('#cxR3').innerHTML = calcDayHtml(await calcCall('cal_add', { date: pc, n, unit: $('#cxUnit').value, by: $('#cxBy').value })); } catch(e) { $('#cxR3').innerHTML = calcErr(e); }
  };
  $('#cxEve').onchange = one;
  ['#cxSign', '#cxN', '#cxUnit', '#cxBy'].forEach(s => $(s).addEventListener(s === '#cxN' ? 'input' : 'change', three));
  await calcPicker($('#cxP1'), p1, one); await calcPicker($('#cxPa'), pa, two); await calcPicker($('#cxPb'), pb, two); await calcPicker($('#cxPc'), pc, three);
  one(); two(); three();
}

/* ---------- שנים ומניינים ---------- */
async function calcYears(body){
  const t = CALC.today || await calcToday();
  const now = t ? t.h.y : 5787;
  body.innerHTML = `<div class="cxgrid"><section class="cxcard wide"><h3>שנה בכל המניינים</h3>
      <div class="cxpick"><input id="cxYn" value="${now}" style="width:140px" title="מספר, או באותיות (תשפ&quot;ז)"><select id="cxYe">${CALC_ERAS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
      <div id="cxYr" class="cxres"></div></section></div>`;
  let tm = 0, asked = 0;
  const run = async () => {
    const n = ++asked, v = $('#cxYn').value.trim(); if (!v) { $('#cxYr').innerHTML = ''; return; }
    let r; try { r = await calcCall('cal_year', { era: $('#cxYe').value, n: v }); } catch(e) { if (n === asked) $('#cxYr').innerHTML = calcErr(e); return; }
    if (n !== asked) return;
    const ago = now - r.am;
    $('#cxYr').innerHTML = `<div class="cxday big"><div class="cxbig"><b>${esc(r.text)}</b> <small>(${r.am})</small></div>
        <div class="cxsub">${ago > 0 ? `לפני ${ago.toLocaleString('he-IL')} שנים` : ago < 0 ? `בעוד ${(-ago).toLocaleString('he-IL')} שנים` : 'השנה'} · ${r.leap ? 'שנה מעוברת' : 'שנה פשוטה'}, ${r.days} ימים · ראש השנה ${esc(r.first.dowName)}, ${esc(r.first.g.text)}</div>
        ${r.rows.map(x => `<div class="cxrow"><span>${esc(x.name)}</span><b>${esc(String(x.text))}</b>${x.note ? `<small>${esc(x.note)}</small>` : ''}</div>`).join('')}</div>`;
  };
  $('#cxYn').oninput = () => { clearTimeout(tm); tm = setTimeout(run, 250); };
  $('#cxYe').onchange = run;
  run();
}

/* ---------- גימטריה ---------- */
function calcGem(body){
  const g = S.calcGem || (S.calcGem = { text: '', expr: '', method: 'std', kind: 'word', scope: 'torah' });
  body.innerHTML = `<div class="cxgrid">
      <section class="cxcard wide"><h3>גימטריה של מילה, פסוק או מספר</h3><input id="cxGt" class="cxwide" placeholder="מילה, פסוק, או מספר (ויוצג באותיות)" value="${esc(g.text)}"><div id="cxGr" class="cxres"></div></section>
      <section class="cxcard"><h3>חשבון באותיות</h3><input id="cxGe" class="cxwide" placeholder="למשל: תשפ&quot;ז − תר&quot;ח   או   (ק + כ) × 2" value="${esc(g.expr)}"><div id="cxGc" class="cxres"></div></section>
      <section class="cxcard"><h3>חיפוש באותה גימטריה</h3>
        <div class="cxpick"><input id="cxFn" type="number" min="1" placeholder="מספר" style="width:110px">
          <select id="cxFm" title="שיטה"></select>
          <select id="cxFk"><option value="word">מילים</option><option value="phrase">צירופי מילים</option><option value="verse">פסוקים ושורות</option></select>
          <select id="cxFs"><option value="torah">בתורה</option><option value="tanakh">בתנ"ך</option>${ST.lastBook != null ? '<option value="book">בספר האחרון שנפתח</option>' : ''}<option value="all">בכל הספרייה</option></select>
          <button class="cxgo" id="cxFgo">חיפוש</button></div>
        <div id="cxFst" class="cxsub"></div><div id="cxFr" class="cxfound"></div></section></div>`;
  const methods = [['std', 'רגיל'], ['big', 'גדול'], ['small', 'קטן'], ['ord', 'סידורי'], ['kolel', 'עם הכולל'], ['milui', 'מילוי'], ['atbash', 'אתב"ש'], ['albam', 'אלב"ם']];
  $('#cxFm').innerHTML = methods.map(([k, n]) => `<option value="${k}" ${k === g.method ? 'selected' : ''}>${n}</option>`).join('');
  $('#cxFk').value = g.kind; if ($(`#cxFs option[value="${g.scope}"]`)) $('#cxFs').value = g.scope;
  let tm = 0, asked = 0;
  const gem = async () => {
    const n = ++asked, v = $('#cxGt').value.trim(); g.text = v; save();
    if (!v) { $('#cxGr').innerHTML = ''; return; }
    let r; try { r = await calcCall('gem', { text: v }); } catch(e) { if (n === asked) $('#cxGr').innerHTML = calcErr(e); return; }
    if (n !== asked) return;
    if (r.letters && r.number != null) { $('#cxGr').innerHTML = `<div class="cxday"><div class="cxbig"><b>${esc(r.letters)}</b></div></div>`; return; }
    if (!r.words) { $('#cxGr').innerHTML = '<div class="cxsub">אין כאן אותיות</div>'; return; }
    const std = r.rows[0].value;
    if (!$('#cxFn').value) $('#cxFn').value = std;
    $('#cxGr').innerHTML = `<table class="cxtab">${r.rows.map(x => `<tr title="${esc(x.about)}"><th>${esc(x.name)}</th><td class="v"><b>${x.value.toLocaleString('he-IL')}</b></td><td class="l">${esc(x.letters)}</td><td class="x">${x.text ? esc(x.text) : `<small>${esc(x.about)}</small>`}</td>
        <td><button class="cxfind" data-v="${x.value}" data-m="${x.id}" title="חיפוש מילים באותה גימטריה">${ICON('search')}</button></td></tr>`).join('')}</table>
        ${r.per.length ? `<div class="cxper">${r.per.map(([w, v]) => `<span><b>${esc(w)}</b> ${v}</span>`).join('')}</div>` : ''}`;
    $$('.cxfind', $('#cxGr')).forEach(b => b.onclick = () => { $('#cxFn').value = b.dataset.v; $('#cxFm').value = b.dataset.m; findRun(); });
  };
  const ex = async () => {
    const v = $('#cxGe').value.trim(); g.expr = v; save();
    if (!v) { $('#cxGc').innerHTML = ''; return; }
    try { const r = await calcCall('gem_calc', { expr: v }); $('#cxGc').innerHTML = `<div class="cxday"><div class="cxbig">= <b>${esc(String(r.value))}</b>${r.letters ? ` · <b>${esc(r.letters)}</b>` : ''}</div></div>`; }
    catch(e) { $('#cxGc').innerHTML = calcErr(e); }
  };
  $('#cxGt').oninput = () => { clearTimeout(tm); tm = setTimeout(gem, 200); };
  $('#cxGe').oninput = () => { clearTimeout(tm); tm = setTimeout(ex, 200); };
  ['#cxFm', '#cxFk', '#cxFs'].forEach(s => $(s).onchange = () => { g.method = $('#cxFm').value; g.kind = $('#cxFk').value; g.scope = $('#cxFs').value; save(); });
  $('#cxFgo').onclick = () => CALC.find && !CALC.find.stop && CALC.find.running ? (CALC.find.stop = true) : findRun();
  $('#cxFn').onkeydown = e => { if (e.key === 'Enter') findRun(); };
  gem(); ex();
}
function calcBooks(scope){
  const byName = names => names.map(n => LIB.keyMap.get(norm(n))).filter(id => id != null).map(id => LIB.files[id]);
  if (scope === 'torah') return byName(TANAKH.slice(0, 5));
  if (scope === 'tanakh') return byName(TANAKH);
  if (scope === 'book') { const f = LIB.files[ST.lastBook]; return f ? [f] : []; }
  return LIB.files.filter(x => x.supported);
}
async function findRun(){
  const value = +$('#cxFn').value, method = $('#cxFm').value, kind = $('#cxFk').value, scope = $('#cxFs').value;
  if (!(value > 0)) { $('#cxFst').textContent = 'כתבו מספר'; return; }
  if (CALC.find && CALC.find.running) { CALC.find.stop = true; await new Promise(r => setTimeout(r, 300)); }
  const run = CALC.find = { running: true, stop: false };
  const books = calcBooks(scope).map(bk => ({ bk, src: BOOKENG.src(bk) })).filter(x => x.src);
  if (!books.length) { run.running = false; $('#cxFst').textContent = scope === 'all' ? 'אין ספרים בספרייה' : 'הספרים לא נמצאו בספרייה'; return; }
  const res = $('#cxFr'); res.innerHTML = ''; $('#cxFgo').textContent = 'עצירה';
  const MAX = kind === 'verse' ? 1000 : 3000, merged = new Map(), verses = [];
  let done = 0, err = '';
  const draw = () => {
    if (!document.contains(res)) return;
    if (kind === 'verse') res.innerHTML = verses.map(([bk, l, h, h3, t], i) => `<button class="cxhit" data-i="${i}"><small>${esc(bk.title)} ${esc(h)} ${esc(h3)}</small><span>${esc(t)}</span></button>`).join('');
    else {
      const list = [...merged.values()].sort((a, b) => b.n - a.n || a.t.localeCompare(b.t, 'he'));
      res.innerHTML = list.map((x, i) => `<button class="cxw" data-w="${esc(x.t)}" title="${esc(x.bk.title)}">${esc(x.t)}${x.n > 1 ? ` <small>×${x.n}</small>` : ''}</button>`).join('');
    }
    $$('.cxhit', res).forEach(b => b.onclick = () => { const v = verses[+b.dataset.i]; openInNewTab({ p: v[0].path, l: v[1] }); });
    $$('.cxw', res).forEach(b => b.onclick = () => { const x = merged.get(b.dataset.w); if (x) openInNewTab({ p: x.bk.path, l: x.l }); });
  };
  while (done < books.length && !run.stop) {
    const part = books.slice(done, done + 100);
    let r;
    try { r = await calcCall('gem_find', { books: part.map(x => x.src), value, method, kind, max: MAX, ms: 250 }); } catch(e) { err = String(e && e.message || e); break; }
    for (const h of r.hits) {
      if (kind === 'verse') { if (verses.length < MAX) verses.push([part[h[0]].bk, h[1], h[2], h[3], h[4]]); }
      else { const [t, n, k, l] = h, x = merged.get(t); if (x) x.n += n; else if (merged.size < MAX) merged.set(t, { t, n, bk: part[k].bk, l }); }
    }
    done += Math.max(1, r.done);
    draw();
    if (document.contains(res)) $('#cxFst').textContent = `נקראו ${done} מתוך ${books.length} ספרים · ${kind === 'verse' ? verses.length : merged.size} נמצאו`;
    if (!document.contains(res)) run.stop = true;
  }
  run.running = false;
  if (!document.contains(res)) return;
  $('#cxFgo').textContent = 'חיפוש';
  const cnt = kind === 'verse' ? verses.length : merged.size;
  $('#cxFst').textContent = err ? err : `${cnt ? cnt.toLocaleString('he-IL') : 'לא נמצאו'} ${kind === 'verse' ? 'פסוקים ושורות' : kind === 'phrase' ? 'צירופים' : 'מילים'}${cnt ? ' שערכן ' + value : ''}${run.stop ? ' (נעצר)' : ''} · לחיצה פותחת את המקום בלשונית חדשה`;
}

/* ---------- מידות ושיעורים ---------- */
async function calcMeas(body){
  body.innerHTML = `<div class="measbox"><div class="mbody"><span class="mhint">טוען…</span></div></div>`;
  await measKinds();
  const box = $('.measbox', body); if (!box) return;
  if (MEAS.kinds && MEAS.kinds.length) measDraw(); else $('.mbody', box).innerHTML = '<span class="mhint">המידות אינן זמינות כרגע</span>';
}

// the last book opened, for "בספר האחרון שנפתח"

const calcStyle = document.createElement('style');
calcStyle.textContent = `.cx{max-width:1100px;margin:0 auto;padding:22px 26px 60px;font-family:var(--ui);color:var(--ink)}
.cxtop{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:20px}
.cxsec{display:inline-flex;align-items:center;gap:8px;font:600 16px var(--ui);padding:9px 18px;border-radius:22px;border:1px solid var(--line);background:var(--paper);color:var(--ink);cursor:pointer}
.cxsec .ic{width:18px;height:18px}
.cxsec:hover{border-color:var(--muted)}
.cxsec.sel{background:var(--pri,var(--brand));border-color:var(--pri,var(--brand));color:var(--priInk,#fff)}
.cxgear{margin-inline-start:auto;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:0;border-radius:9px;background:none;color:var(--muted);cursor:pointer}
.cxgear:hover{background:var(--hov);color:var(--ink)}
.cxgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:18px}
.cxcard{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:16px 18px;box-shadow:inset 0 3px 0 var(--brand)}
.cxcard.wide{grid-column:1/-1}
.cxcard h3{margin:0 0 12px;font-size:17px;font-weight:700;color:var(--brand)}
.cxpick{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}
.cx select,.cx input{font:16px var(--ui);padding:7px 10px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:var(--ink)}
.cx input.bad{border-color:#c0392b}
.cx .cxy{width:110px}.cx .cxwide{width:100%;box-sizing:border-box;font-size:19px}
.cxnow,.cxgo{font:600 15px var(--ui);padding:7px 14px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.cxgo{background:var(--pri,var(--brand));border-color:var(--pri,var(--brand));color:var(--priInk,#fff)}
.cxnow:hover{border-color:var(--muted)}
.cxlbl{font-size:13px;color:var(--muted);margin-top:8px}
.cxchk{display:inline-flex;gap:6px;align-items:center;font-size:14px;color:var(--muted);cursor:pointer;margin-top:4px}
.cxres{margin-top:12px}
.cxday{border:2px solid var(--brand);border-radius:12px;padding:10px 16px;background:var(--bg)}
.cxdow{font-size:15px;color:var(--muted);margin-bottom:4px}
.cxrow{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--line);font-size:17px}
.cxrow:last-of-type{border-bottom:0}
.cxrow span{min-width:7.5em;color:var(--muted);font-size:15px}
.cxrow b{font-weight:600}.cxrow small{flex-basis:100%;color:var(--muted);font-size:12.5px}
.cxday.big .cxrow:first-of-type b,.cxbig b{font-size:26px;color:var(--brand)}
.cxbig{font-size:20px;margin:2px 0 6px}
.cxsub{font-size:13.5px;color:var(--muted);margin-top:6px}
.cxmore{margin-top:10px;border-top:1px solid var(--line);padding-top:6px}.cxmore summary{cursor:pointer;color:var(--brand);font-size:14px;padding:3px 0}
.cxday.big .cxmore .cxrow b{font-size:inherit;color:inherit}.cxmore .cxrow{font-size:15px}.cxmore .cxrow small{flex-basis:auto}
.cxerr{color:#b03a2e;font-size:15px}
.cxtab{width:100%;border-collapse:collapse;font-size:16px}
.cxtab th{text-align:start;font-weight:600;color:var(--muted);padding:6px 4px;white-space:nowrap;width:6.5em}
.cxtab td{padding:6px 6px;border-top:1px solid var(--line)}.cxtab tr:first-child td{border-top:0}
.cxtab td.v b{font-size:21px;color:var(--brand)}.cxtab td.l{white-space:nowrap}.cxtab td.x{color:var(--ink);font-size:14.5px}.cxtab td.x small{color:var(--muted)}
.cxfind{display:inline-flex;border:0;background:none;color:var(--muted);cursor:pointer;padding:4px;border-radius:7px}.cxfind:hover{background:var(--hov);color:var(--brand)}
.cxfind .ic{width:16px;height:16px}
.cxper{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:10px;font-size:14px;color:var(--muted)}.cxper b{color:var(--ink);font-weight:600}
.cxfound{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;max-height:420px;overflow:auto}
.cxw{font:16px var(--ui);padding:5px 12px;border-radius:16px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.cxw:hover{border-color:var(--brand);color:var(--brand)}.cxw small{color:var(--muted)}
.cxhit{display:flex;flex-direction:column;gap:2px;width:100%;text-align:start;font:16px var(--ui);padding:7px 10px;border:0;border-bottom:1px solid var(--line);background:none;color:var(--ink);cursor:pointer}
.cxhit:hover{background:var(--hov)}.cxhit small{color:var(--muted);font-size:12.5px}
body.ykfull .cx{display:block}`;
document.head.appendChild(calcStyle);

TOOLS.add({ id: 'calc', icon: 'calc', name: CALC_NAME, about: 'המרת תאריכים ושנים, גימטריה, מידות ושיעורים', open: () => calcOpen(), settings: measSettings });
