/* =====================================================================
   ספרי יסוד: חלונית צפה קבועה (תמיד באותו גובה, כך שאינה קופצת כשבוחרים),
   ובראשה לשוניות: מקרא, משנה, בבלי, ירושלמי, תוספתא, משנה תורה, טור, שלחן ערוך.
   הפרקים / הדפים / הסימנים בשיטת העשיריות: בכל שורה עשרה (בדפים עשרים, עמוד א וב),
   כך שכל מספר במקום קבוע.  בטור ובשלחן ערוך גם הסעיף (כברירת מחדל), ובשאר לפי בקשה.
   הסדר וההסתרה בהגדרות (ספרייה ← ספרי יסוד); הבחירה גם לפי פסוק / הלכה / סעיף: כפתור בחלונית, לכל ספר יסוד בנפרד.
   ===================================================================== */
const BASE_ALL = [['tanakh', 'מקרא'], ['משנה', 'משנה'], ['בבלי', 'בבלי'], ['ירושלמי', 'ירושלמי'], ['תוספתא', 'תוספתא'], ['rambam', 'משנה תורה'], ['tur', 'טור'], ['sa', 'שלחן ערוך']];
const BASE_DEEP = new Set(['tur', 'sa']); // down to the seif unless turned off
const BASE_NOSUB = new Set(['בבלי', 'ירושלמי']); // the Talmud: by daf / chapter only
// the choice down to a verse (a mishna, a halacha): a button in the panel, for each base text on its own,
// turned on and off whenever wanted (the owner's wish); it starts as the two old settings were
if (!S.chzSub || typeof S.chzSub !== 'object') S.chzSub = { tanakh: !!S.chzVerse, 'משנה': !!S.chzVerse, 'תוספתא': !!S.chzVerse, rambam: !!S.chzRambam };
const baseSubOn = c => !BASE_NOSUB.has(c) && (c in S.chzSub ? !!S.chzSub[c] : BASE_DEEP.has(c));
const BASE_PARTS = ['אורח חיים', 'יורה דעה', 'אבן העזר', 'חושן משפט'];
// a folder's name, however a library spells it (ספר הקרבנות / קרבנות, קניין / קנין), to one of RAMBAM_BOOKS
const rbKey = s => bareTitle(s || '').replace(/^ספר\s+/, '').replace(/^ה(?=מדע|פלאה|קרבנות)/, '').replace(/יי/g, 'י').trim();
// the halachot of the two books some libraries leave without a folder of their own
const RAMBAM_HAL_BOOK = { 'ספר קרבנות': ['קרבן פסח', 'חגיגה', 'בכורות', 'שגגות', 'מחוסרי כפרה', 'תמורה'], 'ספר קנין': ['מכירה', 'זכיה ומתנה', 'שכנים', 'שלוחין ושותפין', 'עבדים'] };
const RAMBAM_BOOKS = ['ספר המדע', 'ספר אהבה', 'ספר זמנים', 'ספר נשים', 'ספר קדושה', 'ספר הפלאה', 'ספר זרעים', 'ספר עבודה', 'ספר קרבנות', 'ספר טהרה', 'ספר נזיקין', 'ספר קנין', 'ספר משפטים', 'ספר שופטים'];
if (!Array.isArray(S.baseOrder)) S.baseOrder = BASE_ALL.map(x => x[0]);
if (!Array.isArray(S.baseHide)) S.baseHide = [];
function baseList(){
  const ids = S.baseOrder.filter(id => BASE_ALL.some(x => x[0] === id)).concat(BASE_ALL.map(x => x[0]).filter(id => !S.baseOrder.includes(id)));
  return ids.map(id => BASE_ALL.find(x => x[0] === id));
}
const bareTitle = t => String(t || '').replace(/[״"׳']/g, '').replace(/\s+/g, ' ').trim();
// the books of one of the base texts: [{f, nm, grp}], found once for a list of the library's books
const BASE_FOUND = { files: null, m: new Map() };
function baseBooks(c){ const C = BASE_FOUND; if (C.files !== LIB.files) { C.files = LIB.files; C.m.clear(); } if (!C.m.has(c)) C.m.set(c, baseBooksFind(c)); return C.m.get(c); }
function baseBooksFind(c){
  if (!['rambam', 'tur', 'sa'].includes(c)) return corpBooks(c);
  const cands = LIB.files.filter(f => f.supported && f.role == null && f.target == null);
  const seen = new Map();
  const add = (f, nm, grp, ord) => { const k = norm(nm); const o = seen.get(k); if (!o || (f.mine && !o.f.mine)) seen.set(k, { f, nm, grp, ord }); };
  if (c === 'tur' || c === 'sa') {
    const re = c === 'tur' ? /^(?:ספר\s+)?(?:ה)?(?:טור|ארבעה טורים)[\s,:-]+(אורח חיים|יורה דעה|אבן העזר|חושן משפט)$/ : /^(?:שולחן ערוך|שלחן ערוך|שוע)[\s,:-]+(אורח חיים|יורה דעה|אבן העזר|חושן משפט)$/;
    for (const f of cands) { const m = bareTitle(f.title).match(re) || bareTitle(f.name).match(re); if (m) add(f, m[1], '', BASE_PARTS.indexOf(m[1])); }
    // a library that keeps the Tur as ONE book (ארבעה טורים) with its four parts inside: each part is an entry of that book
    if (c === 'tur' && !seen.size) {
      const one = cands.find(f => /^(?:ה)?(?:טור|ארבעה טורים)$/.test(bareTitle(f.title)));
      if (one) BASE_PARTS.forEach((pt, i) => seen.set(pt, { f: one, nm: pt, grp: '', ord: i, part: pt }));
    }
    return [...seen.values()].sort((a, b) => a.ord - b.ord);
  }
  for (const f of cands) {
    const inMT = f.dirs.some(d => /משנה תורה|רמב.?ם/.test(d)) || /^(רמבם|משנה תורה)/.test(bareTitle(f.title));
    if (!inMT) continue;
    const t = bareTitle(f.title).replace(/^(רמבם|משנה תורה)[\s,:-]*/, '');
    if (!/^הלכות\s/.test(t)) continue;
    let grp = '';
    for (const d of f.dirs.slice().reverse()) { const k = rbKey(d), b = RAMBAM_BOOKS.find(x => rbKey(x) === k); if (b) { grp = b; break; } }
    if (!grp) { const h = t.replace(/^הלכות\s+/, '').replace(/יי/g, 'י').trim(); grp = Object.keys(RAMBAM_HAL_BOOK).find(b => RAMBAM_HAL_BOOK[b].includes(h)) || ''; }
    add(f, t, grp, f.ord ?? 0);
  }
  return [...seen.values()].sort((a, b) => (RAMBAM_BOOKS.indexOf(a.grp) + 1 || 99) - (RAMBAM_BOOKS.indexOf(b.grp) + 1 || 99) || a.ord - b.ord || a.nm.localeCompare(b.nm, 'he'));
}
/** @param {Reader.Book} f */
function baseOfFile(f){
  if (!f) return null;
  const t = f.target != null ? LIB.files[f.target] : f;
  const c = corpOfFile(t); if (c) return c;
  for (const id of ['tur', 'sa', 'rambam']) if (baseBooks(id).some(x => x.f.id === t.id)) return id;
  return null;
}

const BSP = { corp: null, grp: null, book: null, unit: null, par: false };
function basePanelClose(){ const p = $('#bsp'); if (p) p.remove(); $('#tbBase').classList.remove('on'); }
function basePanel(){
  if ($('#bsp')) { basePanelClose(); return; }
  const avail = baseList().filter(([c]) => !S.baseHide.includes(c) && baseBooks(c).length);
  if (!avail.length) { toast('לא נמצאו בספרייה ספרי יסוד'); return; }
  const curF = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const curC = baseOfFile(curF);
  const last = S.baseLast || {};
  BSP.corp = avail.some(a => a[0] === curC) ? curC : avail.some(a => a[0] === last.corp) ? last.corp : avail[0][0];
  BSP.book = null; BSP.unit = null; BSP.par = false;
  const p = document.createElement('div'); p.id = 'bsp'; p.className = 'bsp'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'ספרי יסוד');
  p.innerHTML = `<div class="bsptabs"><div class="bspfind">${ICON('search')}<input id="bspQ" placeholder="איתור בספרי יסוד" autocomplete="off" title="למשל: שבת לא, ברכות ב א, הלכות תשובה ג, אורח חיים שכח"></div><div class="bsptl" role="tablist">${avail.map(([c, n]) => `<button role="tab" data-corp="${c}" data-t="${n}">${n}</button>`).join('')}</div><div class="bspend"><button class="bspx" title="סגירה (Esc)">${ICON('close')}</button></div></div><div class="bspbody" id="bspBody"></div>`;
  document.body.appendChild(p);
  $('#tbBase').classList.add('on');
  $('.bspx', p).onclick = basePanelClose;
  $('#bspQ').oninput = () => baseFind();
  $('#bspQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const r = $('#bspBody .bspres button'); if (r) r.click(); } };
  $$('[data-corp]', p).forEach(x => x.onclick = () => { $('#bspQ').value = ''; BSP.corp = x.dataset.corp; BSP.book = null; BSP.grp = null; BSP.unit = null; BSP.par = false; baseDraw(); });
  baseDraw();
  $('#bspQ').focus(); // ready for typing at once
}
document.addEventListener('mousedown', e => { if ($('#bsp') && !e.target.closest('#bsp') && !e.target.closest('#tbBase')) basePanelClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#bsp')) { e.stopPropagation(); basePanelClose(); } }, true);

// a grid by tens: cell n sits in row ⌊n/10⌋, column n%10 (so row one starts with an empty cell, then 1–9);
// for dapim twenty cells a row, amud a and b of each daf side by side
function tensGrid(items, daf, zero){ // zero: a unit without a number (פתיחה) drawn in the empty first cell
  const per = daf ? 20 : 10;
  const max = items.reduce((m, x) => Math.max(m, x.n), 0);
  const at = new Map(items.map(x => [x.n, x]));
  let h = '';
  for (let r = 0; r * per <= max; r++) {
    let row = '';
    for (let c = 0; c < per; c++) {
      const n = r * per + c, x = at.get(n);
      if (!n && zero) { row += `<button class="tc tz ${zero.on ? 'on' : ''}" data-u="${zero.i}" title="${esc(zero.title || zero.label)}">${esc(zero.title || zero.label)}</button>`; continue; }
      row += x ? `<button class="tc ${x.on ? 'on' : ''}" data-n="${n}" title="${esc(x.title || x.label)}">${esc(String(x.label).replace(/[׳״'"]/g, ''))}</button>` : `<span class="tc nil"></span>`;
    }
    h += `<div class="trow ${daf ? 'daf' : ''}">${row}</div>`;
  }
  return `<div class="tens">${h}</div>`;
}
// an entry's identity (a part of a one-book Tur shares its book), whether a unit is in that entry, and a unit's number
const bkId = x => x.f.id + (x.part ? ':' + x.part : '');
const unitTail = u => String(u.title || '').split(' · ').pop();
// the lines of a part: from its heading (אורח חיים …) to the next part's heading
function partSpan(b, part){
  b.partSpan = b.partSpan || {};
  if (!b.partSpan[part]) {
    const at = BASE_PARTS.map(pt => b.E.findIndex(e => e.h && bareTitle(stripTags(e.html || e.text || '')) === pt));
    const i = BASE_PARTS.indexOf(part), s0 = at[i];
    const s1 = at.filter(x => x > s0).sort((a, c) => a - c)[0];
    b.partSpan[part] = s0 < 0 ? [0, 0] : [s0, s1 ?? b.E.length];
  }
  return b.partSpan[part];
}
const inPart = (x, u, b) => { if (!x.part) return true; const t = String(u.title || ''); if (t.includes(' · ')) return t.startsWith(x.part); const [a, z] = partSpan(b, x.part); return u.start >= a && u.start < z; };
const unitNum = u => { const n = numOf(u); if (n != null) return n; const m = unitTail(u).match(/^(?:סימן|פרק)\s+(\S+)/); return m ? baseNumParse(m[1]) : null; };
const numOf = u => { const v = +u.val; return u.ph ? u.ph.val : (Number.isFinite(v) ? v : null); };
async function baseDraw(){
  const body = $('#bspBody'); if (!body) return;
  $$('#bsp [data-corp]').forEach(x => { x.classList.toggle('on', x.dataset.corp === BSP.corp); x.setAttribute('aria-selected', x.dataset.corp === BSP.corp); });
  const books = baseBooks(BSP.corp);
  const groups = [...new Set(books.map(x => x.grp))].filter(g => g != null);
  const curF = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const curT = curF && (curF.target != null ? LIB.files[curF.target] : curF);
  const last = S.baseLast || {};
  BSP.book = BSP.book && books.find(x => bkId(x) === bkId(BSP.book));
  if (!BSP.book) BSP.book = books.find(x => curT && x.f.id === curT.id) || (last.corp === BSP.corp && books.find(x => x.f.path === last.book && (x.part || '') === (last.part || ''))) || books.find(x => x.grp === (BSP.grp || groups[0])) || books[0];
  BSP.grp = BSP.book.grp;
  S.baseLast = { corp: BSP.corp, book: BSP.book.f.path, part: BSP.book.part || '' }; save();
  const subOn = baseSubOn(BSP.corp), isDaf = BSP.corp === 'בבלי';
  const isTorah = BSP.corp === 'tanakh' && PARSHIOT[BSP.book.nm];
  const byName = isDaf && shasNames(BSP.book.f).length > 0;   // a tractate: its chapters by name (85-shas-chapters.ts)
  if (!isTorah && !byName) BSP.par = false;
  const subWord = BSP.corp === 'tanakh' ? 'פסוק' : isDaf ? 'קטע' : BSP.corp === 'משנה' ? 'משנה' : BSP.corp === 'sa' || BSP.corp === 'tur' ? 'סעיף' : 'הלכה';
  body.innerHTML = `
    ${groups.length > 1 ? `<div class="bsprow bspgrp">${groups.map(g => `<button data-grp="${esc(g)}" class="${g === BSP.grp ? 'on' : ''}">${esc(g ? g.replace(/^ספר\s+/, '') : 'שונות')}</button>`).join('')}</div>` : ''}
    <div class="bsprow bspbooks">${books.filter(x => x.grp === BSP.grp).map(x => `<button data-bk="${bkId(x)}" class="${x === BSP.book ? 'on' : ''}" title="${esc(x.nm)}">${esc(x.nm.replace(/^הלכות\s+/, ''))}</button>`).join('')}</div>
    <div class="bsphead"><b>${esc(BSP.book.nm)}</b><span class="grow"></span>
      ${isTorah || byName ? `<span class="bspseg"><button data-par="0" class="${BSP.par ? '' : 'on'}">${byName ? 'דפים' : 'פרקים'}</button><button data-par="1" class="${BSP.par ? 'on' : ''}">${byName ? 'פרקים' : 'פרשיות'}</button></span>` : ''}
      ${BASE_NOSUB.has(BSP.corp) ? '' : `<button class="bspsubt ${subOn ? 'on' : ''}" id="bspSubT" aria-pressed="${subOn}" title="אחרי בחירת הפרק מוצג גם מספר ה${subWord}. לחיצה נוספת מבטלת">${ICON('check')}גם לפי ${subWord}</button>`}
      <button class="bspopen" id="bspOpen">פתיחת הספר</button></div>
    <div id="bspU" class="bspgrid"><div class="bspload">טוען…</div></div>
    <div id="bspSub"></div>`;
  bspGrpFit();
  $$('#bspBody [data-grp]').forEach(x => x.onclick = () => { BSP.grp = x.dataset.grp; BSP.book = books.find(y => y.grp === BSP.grp); BSP.unit = null; baseDraw(); });
  $$('#bspBody [data-bk]').forEach(x => x.onclick = () => { BSP.book = books.find(y => bkId(y) === x.dataset.bk); BSP.unit = null; if (!byName) BSP.par = false; baseDraw(); });
  $$('#bspBody [data-par]').forEach(x => x.onclick = () => { BSP.par = x.dataset.par === '1'; baseDraw(); });
  // the choice down to a verse: this base text's own button (each one apart)
  if ($('#bspSubT')) $('#bspSubT').onclick = () => { S.chzSub[BSP.corp] = !baseSubOn(BSP.corp); save(); baseDraw(); };
  const f = BSP.book.f;
  $('#bspOpen').onclick = () => baseOpen({ p: f.path });
  if (BSP.par && byName) { shasBasePanel($('#bspU'), f); return; }
  if (BSP.par) {
    $('#bspU').innerHTML = `<div class="bsppar">${PARSHIOT[BSP.book.nm].map(([n, c, v]) => `<button data-pc="${c},${v}">${esc(n.replace(/^פרשת\s+/, ''))}</button>`).join('')}</div>`;
    $$('#bspU [data-pc]').forEach(x => x.onclick = async () => { const [c, v] = x.dataset.pc.split(',').map(Number); const b = await loadBook(f.id); let ui = b.units.findIndex(u => +u.val === c); if (ui < 0) ui = Math.min(c, b.units.length - 1); const ls = unitLineIdx(b, b.units[ui]); const e = ls.map(i => b.E[i]).find(e => e.ord === v); baseOpen({ p: f.path, u: ui, k: e ? lineKey(b, e) : null }); });
    return;
  }
  let b; try { b = await loadBook(f.id); } catch(e) { $('#bspU').innerHTML = '<div class="bspload">לא ניתן לקרוא את הספר</div>'; return; }
  if (!$('#bspU') || BSP.book.f !== f) return;
  BSP.b = b;
  const curU = curT && curT.id === f.id ? ST.unit : -1;
  const ent = BSP.book;
  if (ent.part) { const u0 = b.units.findIndex(u => inPart(ent, u, b)); if (u0 >= 0) $('#bspOpen').onclick = () => baseOpen({ p: f.path, u: u0 }); }
  const lbl = u => unitTail(u).replace(/^(פרק|דף|הלכה|סימן|הלכות)\s+/, '').replace(/^.*?פרק[\s-]+/, '');
  const items = [], named = [];
  b.units.forEach((u, i) => {
    if (!inPart(ent, u, b)) return;
    const n = unitNum(u);
    const it = { i, label: isDaf && n != null ? heb(Math.floor(n / 2)) + (n % 2 ? ':' : '.') : (lbl(u) || heb(i + 1)), title: ent.part ? (unitTail(u) === ent.part ? 'פתיחה' : unitTail(u)) : u.title, on: i === curU };
    if (n != null && n > 0 && n < 5000 && !items.some(x => x.n === n)) { it.n = n; items.push(it); } else named.push(it);
  });
  // one unnamed unit (a פתיחה) goes into the grid's empty first cell, saving a row
  const zero = !isDaf && named.length === 1 && items.length && !items.some(x => x.n === 0) ? named[0] : null;
  const word = isDaf ? 'דף' : (BSP.corp === 'sa' || BSP.corp === 'tur' || b.units.some(u => /^סימן/.test(u.title || ''))) ? 'סימן' : 'פרק';
  $('#bspU').innerHTML = `<div class="bsplbl">${word}</div>${named.length && !zero ? `<div class="bsprow bspnamed">${named.map(x => `<button data-u="${x.i}" class="${x.on ? 'on' : ''}">${esc(x.title || x.label)}</button>`).join('')}</div>` : ''}${items.length ? tensGrid(items, isDaf, zero) : ''}`;
  $$('#bspU [data-n]').forEach(x => { const it = items.find(y => y.n === +x.dataset.n); x.dataset.u = it.i; });
  $$('#bspU [data-u]').forEach(x => {
    x.onclick = () => baseUnit(+x.dataset.u);
    x.ondblclick = () => baseOpen({ p: f.path, u: +x.dataset.u });
  });
  if (BASE_DEEP.has(BSP.corp) && baseSubOn(BSP.corp) && curU >= 0) baseUnit(curU, true);
}
// the row of the groups (the books of the Rambam …) in ONE line, the panel a little wider when it needs it
// (the owner's wish); where the screen is too narrow even so, in as few lines as hold it, each with the
// same number of buttons (never ten above and two below)
function bspGrpFit(){
  const p = $('#bsp'), r = $('#bspBody .bspgrp'), body = $('#bspBody'); if (!p) return;
  p.style.width = '';
  if (!r) return;
  $$('.bspbr', r).forEach(x => x.remove());
  const bs = [...r.children], gap = parseFloat(getComputedStyle(r).columnGap) || 0;
  const w = bs.map(b => b.getBoundingClientRect().width), need = w.reduce((a, c) => a + c, 0) + gap * (bs.length - 1);
  const pad = body.clientWidth - r.clientWidth;
  if (need > r.clientWidth) p.style.width = Math.min(Math.ceil(need) + 2 + pad + (p.offsetWidth - body.clientWidth), innerWidth * .96) + 'px';
  const avail = r.clientWidth;
  if (need <= avail + .5) return;
  for (let rows = 2; rows <= bs.length; rows++) {
    const per = Math.ceil(bs.length / rows);
    let ok = true;
    for (let i = 0; i < bs.length && ok; i += per) ok = w.slice(i, i + per).reduce((a, c) => a + c, 0) + gap * (Math.min(per, bs.length - i) - 1) <= avail + .5;
    if (!ok) continue;
    for (let i = per; i < bs.length; i += per) { const br = document.createElement('i'); br.className = 'bspbr'; r.insertBefore(br, bs[i]); }
    return;
  }
}
addEventListener('resize', () => { if ($('#bspBody .bspgrp')) bspGrpFit(); });
function baseUnitsMark(){ $$('#bspU [data-u]').forEach(x => x.classList.toggle('on', +x.dataset.u === BSP.unit)); }
// a unit was chosen: open it, or (in the codes, or when asked) show its halachot / seifim / verses
function baseUnit(ui, quiet){
  const f = BSP.book.f, b = BSP.b; if (!b) return;
  if (!baseSubOn(BSP.corp)) { baseOpen({ p: f.path, u: ui }); return; }
  const u = b.units[ui];
  // the second level: headings inside the unit (סעיף א …), or else its lines (each line is a halacha / seif / verse)
  const subs = [];
  for (let i = u.start + 1; i < u.end; i++) { const e = b.E[i]; if (e.h && e.h > 1) { let j = i + 1; while (j < u.end && b.E[j].h) j++; const ph = parseHeading(e.html || e.text || ''); subs.push({ n: ph.kind === 'num' ? ph.val : null, title: stripTags(e.html || e.text || ''), k: j < u.end ? lineKey(b, b.E[j]) : null }); } }
  let list;
  if (subs.length) list = subs.map((x, j) => ({ n: x.n || j + 1, label: heb(x.n || j + 1), title: x.title, k: x.k }));
  else list = unitLineIdx(b, u).map(i => ({ n: b.E[i].ord, label: heb(b.E[i].ord).replace(/["'׳״]/g, ''), title: '', k: lineKey(b, b.E[i]) }));
  BSP.unit = ui; baseUnitsMark();
  if (list.length < 2) { if (!quiet) baseOpen({ p: f.path, u: ui }); return; }
  const word = BSP.corp === 'sa' || BSP.corp === 'tur' ? 'סעיף' : BSP.corp === 'rambam' ? 'הלכה' : BSP.corp === 'tanakh' ? 'פסוק' : BSP.corp === 'משנה' ? 'משנה' : 'קטע';
  const seen = new Set(); const items = list.filter(x => x.n > 0 && !seen.has(x.n) && seen.add(x.n));
  $('#bspSub').innerHTML = `<div class="bspsubh"><span class="bsplbl">${word}</span><b>${esc(u.title || '')}</b><span class="grow"></span><button class="bspopen" id="bspUnitOpen">פתיחת ${esc(u.title || 'הפרק')} כולו</button></div>${tensGrid(items, false)}`;
  $('#bspUnitOpen').onclick = () => baseOpen({ p: f.path, u: ui });
  $$('#bspSub [data-n]').forEach(x => x.onclick = () => { const it = items.find(y => y.n === +x.dataset.n); baseOpen({ p: f.path, u: ui, k: it.k }); });
}
function baseOpen(params){ basePanelClose(); openBook(params); }

/* ---------- איתור בספרי יסוד: a name, and optionally a chapter / daf (and amud) / siman ---------- */
function baseNumParse(w){
  w = String(w || '').replace(/[׳״'"]/g, '');
  if (/^\d+$/.test(w)) return +w;
  if (/^[א-ת]{1,4}$/.test(w)) { const v = gem(w); return v > 0 ? v : null; }
  return null;
}
function baseFind(){
  const q = ($('#bspQ').value || '').trim(), body = $('#bspBody'); if (!body) return;
  if (!q) { baseDraw(); return; }
  // "שבת לא:" = daf 31 amud b; "שבת לא." = amud a
  const words = q.replace(/:/g, ' ב ').replace(/\./g, ' א ').replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  const nums = [];
  while (words.length > 1 && nums.length < 2) { const n = baseNumParse(words[words.length - 1]); if (n == null) break; nums.unshift(n); words.pop(); }
  const name = norm(words.join(' ').replace(/^(מסכת|מסכתא|ספר)\s+/, ''));
  const avail = baseList().filter(([c]) => !S.baseHide.includes(c));
  const res = [];
  for (const [c, cn] of avail) for (const bk of baseBooks(c)) {
    const nm = norm(bk.nm), nm2 = norm(String(bk.nm).replace(/^הלכות\s+/, ''));
    const hit = nm === name || nm2 === name ? 2 : nm.startsWith(name) || nm2.startsWith(name) ? 1 : nm.includes(name) ? 0 : -1;
    if (hit >= 0) res.push({ c, cn, bk, hit });
  }
  res.sort((a, b) => b.hit - a.hit);
  const top = res.slice(0, 40);
  const unitWord = c => c === 'בבלי' ? 'דף' : c === 'tur' || c === 'sa' ? 'סימן' : 'פרק';
  const place = c => !nums.length ? '' : c === 'בבלי' ? ` ${unitWord(c)} ${heb(nums[0])}${nums[1] === 2 ? ' ע"ב' : nums[1] === 1 ? ' ע"א' : ''}` : ` ${unitWord(c)} ${heb(nums[0])}${nums[1] ? ', ' + heb(nums[1]) : ''}`;
  body.innerHTML = top.length ? `<div class="bspres">${top.map((r, i) => `<button data-r="${i}"><small>${esc(r.cn)}</small><b>${esc(r.bk.nm)}</b><span>${esc(place(r.c))}</span></button>`).join('')}</div>` : '<div class="bspload">לא נמצא ספר יסוד בשם הזה</div>';
  $$('#bspBody [data-r]').forEach(x => x.onclick = async () => {
    const r = top[+x.dataset.r];
    if (!nums.length) { $('#bspQ').value = ''; BSP.corp = r.c; BSP.book = r.bk; BSP.grp = r.bk.grp; BSP.unit = null; BSP.par = false; baseDraw(); return; }
    const b = await loadBook(r.bk.f.id);
    const want = r.c === 'בבלי' ? nums[0] * 2 + (nums[1] === 2 ? 1 : 0) : nums[0];
    let ui = b.units.findIndex(u => inPart(r.bk, u, b) && unitNum(u) === want);
    if (ui < 0) { toast('לא נמצא ' + unitWord(r.c) + ' ' + heb(nums[0]) + ' ב' + r.bk.nm); return; }
    let k = null;
    if (nums[1] && r.c !== 'בבלי') { const u = b.units[ui]; const e = unitLineIdx(b, u).map(i => b.E[i]).find(e => (b.depth >= 2 && e.addr && e.addr[1] === nums[1]) || e.ord === nums[1]); if (e) k = lineKey(b, e); }
    baseOpen({ p: r.bk.f.path, u: ui, k });
  });
}


/* ---------- the settings: which base texts, and in what order ---------- */
SET_MORE.push(secs => {
  const part = secs.find(s => s.id === 'lib')?.subs.find(p => p.id === 'base');
  if (!part) return;
  part.reset = () => { S.baseOrder = BASE_ALL.map(x => x[0]); S.baseHide = []; };
  setAt(secs, 'lib/base/הלשוניות של חלונית "ספרי יסוד"').push(
    Object.assign(htm('', '', () => `<div class="baseord">${baseList().map(([c, n], i) => `<div class="borow"><button class="setsw ${S.baseHide.includes(c) ? '' : 'on'}" data-bh="${c}" role="switch" aria-checked="${!S.baseHide.includes(c)}"><i></i></button><span>${n}</span><button class="bomv" data-bu="${i}" title="למעלה" ${i ? '' : 'disabled'}>${ICON('chev', 'up')}</button><button class="bomv" data-bd="${i}" title="למטה" ${i < BASE_ALL.length - 1 ? '' : 'disabled'}>${ICON('chev')}</button></div>`).join('')}</div>`,
      box => {
        const redraw = () => setRedraw();
        $$('[data-bh]', box).forEach(x => x.onclick = () => { const c = x.dataset.bh; S.baseHide = S.baseHide.includes(c) ? S.baseHide.filter(y => y !== c) : S.baseHide.concat([c]); save(); redraw(); });
        const mv = (i, d) => { const o = baseList().map(x => x[0]); const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; S.baseOrder = o; save(); redraw(); };
        $$('[data-bu]', box).forEach(x => x.onclick = () => mv(+x.dataset.bu, -1));
        $$('[data-bd]', box).forEach(x => x.onclick = () => mv(+x.dataset.bd, 1));
      }), { wideRow: true, kw: 'ספרי יסוד לשוניות סדר הצגה' }));
});
