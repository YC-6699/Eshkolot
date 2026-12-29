/* =====================================================================
   שורת הניווט של הלשונית: אחורה / קדימה, ואחריהם הנתיב של הספר בספרייה,
   כמו בסייר הקבצים: כל שלב לחיץ ופותח את מה שיש באותה רמה (ואפשר לרדת בו פנימה).
   השלב האחרון (הפרק / הדף / הסימן) נושא את החצים של הקודם והבא; בספר שיש בו גם
   רמה שנייה (סעיף, הלכה) יש חצים גם לה, והשלב שלפניו שומר את שלו.
   ===================================================================== */
/** @type {{ f: Reader.Book | null, b: any, subs: number[], sub: number, at: number, book: string, lock?: number, ticking?: boolean, wantLast?: boolean }} */
const NAV = { f: null, b: null, subs: [], sub: -1, at: 0, book: '' };   // at: the line at hand (51-path-place.ts)
const crSep = () => `<span class="crsep">${ICON('sep')}</span>`;

function navPlain(){
  NAV.f = null; NAV.b = null; NAV.subs = []; NAV.sub = -1;
  const p = parseHash(), v = tabViewOf(p);
  const t = v ? (v.crumb || v.title)() : p.fpv ? p.fpv.split(/[\\/]/).pop() : p.libx ? 'הספרייה' : p.search ? 'חיפוש' : p.guide ? 'מדריך' : p.sec ? String(p.sec) : 'דף הבית';
  $('#crumbs2').innerHTML = `<span class="crhere">${esc(t)}</span>`;
  $('#nvTools').innerHTML = '';
  navArrows();
}

// the sub-sections (סעיף, הלכה …) of the current unit, when the book has a second level
function navSubs(b){
  const u = b && b.units[ST.unit]; const out = [];
  if (!u || !(b.depth >= 2)) return out;
  for (let i = u.start + 1; i < u.end; i++) { const e = b.E[i]; if (e.h && e.h > 1) out.push(i); }
  return out;
}
function navSubEl(i){
  const a = document.getElementById('e' + i); if (a) return a;
  for (let j = i + 1; j < i + 8; j++) { const x = $(`#content [data-i="${j}"]`); if (x) return x; }
  return null;
}
function navSubTitle(b, i){ return stripTags(b.E[i].html || b.E[i].text || '').trim(); }
/** a heading that is only a number in letters with a dot or a colon after it ("א.") is shown as the letters alone */
function crPlain(t){ return /^[א-ת][א-ת׳״'"]{0,5}\s*[.:]$/.test(t) && gem(t.replace(/[.:\s]/g, '')) > 0 ? t.replace(/\s*[.:]$/, '') : t; }

/** @param {Reader.Book} f */
function navCrumbs(f, b){
  NAV.f = f; NAV.b = b || null; NAV.subs = b ? navSubs(b) : []; NAV.sub = NAV.subs.length ? 0 : -1;
  const steps = libTrail(f);
  let h = steps.map((s, i) => `<button class="cr" data-ci="${i}" title="${esc(s.label)}">${esc(s.label)}</button>`).join(crSep());
  h += (steps.length ? crSep() : '') + `<button class="cr crbook" data-cb="1" title="${esc(f.title)}">${esc(f.title)}</button>`;
  const u = b && b.units[ST.unit];
  if (b && (b.units.length > 1 || (u && u.title))) {
    const lbl = u && u.title ? (crIsDaf(f, b.units.map(x => x.ph)) ? u.title : crPlain(u.title)) : ('חלק ' + pathNum(ST.unit + 1));
    h += crSep() + `<span class="crstep"><button class="crar" data-cs="-1" title="הקודם (→)" ${ST.unit <= 0 ? 'disabled' : ''}>${ICON('prev')}</button><button class="cr crhere" data-cu="1">${esc(lbl)}</button><button class="crar" data-cs="1" title="הבא (←)" ${ST.unit >= b.units.length - 1 ? 'disabled' : ''}>${ICON('next')}</button></span>`;
  }
  if (NAV.subs.length) h += crSep() + `<span class="crstep" id="crSubStep"><button class="crar" data-ss="-1" title="הקודם">${ICON('prev')}</button><button class="cr crhere" data-csub="1" id="crSub"></button><button class="crar" data-ss="1" title="הבא">${ICON('next')}</button></span>`;
  // the line at hand: the one of now when it is in this unit (the reading came here), else the unit's first
  if (b && u && !(NAV.at >= u.start && NAV.at < u.end && NAV.book === f.path)) NAV.at = navFirstLine(b, ST.unit);
  NAV.book = f.path;
  h += navVerseHtml(b);
  const el = $('#crumbs2'); el.innerHTML = h;
  navSubShow(); navVerseWire(b);
  $$('[data-ci]', el).forEach(x => x.onclick = () => { const i = +x.dataset.ci; crPop(x, i ? steps[i - 1].key : '', steps[i].key, f); });
  $('[data-cb]', el).onclick = e => crPop(e.currentTarget, steps.length ? steps[steps.length - 1].key : '', null, f);
  $$('[data-cs]', el).forEach(x => x.onclick = () => stepUnit(+x.dataset.cs));
  const cu = $('[data-cu]', el); if (cu) cu.onclick = () => crUnits(cu, b);
  $$('[data-ss]', el).forEach(x => x.onclick = () => navSubStep(+x.dataset.ss));
  const cs = $('[data-csub]', el); if (cs) cs.onclick = () => crSubs(cs, b);
  edCrumb(f);   // a book with editions: the one shown, after its name (84-editions.js)
  mamCrumb(f, b);   // the Bible of אשכולות: its portions and readings (85-eshkolot-tanakh.ts)
  shasCrumb(f, b);   // the Bavli and the books on it: the chapters by their names (85-shas-chapters.ts)
  navPlaceAt(NAV.at);
}
function navSubShow(){
  const x = $('#crSub'); if (!x || !NAV.b || NAV.sub < 0) return;
  x.textContent = crPlain(navSubTitle(NAV.b, NAV.subs[NAV.sub]));
  const st = $('#crSubStep'); if (!st) return;
  $('[data-ss="-1"]', st).disabled = NAV.sub <= 0 && ST.unit <= 0;
  $('[data-ss="1"]', st).disabled = NAV.sub >= NAV.subs.length - 1 && ST.unit >= NAV.b.units.length - 1;
}
function navSubGo(k){
  if ($('#mg2') && NAV.b) { const i = NAV.b.E.findIndex((e, j) => j > NAV.subs[k] && !e.h); if (i >= 0) navLineGo(NAV.b, i); return; }
  const el = navSubEl(NAV.subs[k]); if (!el) return;
  NAV.sub = k; navSubShow(); NAV.lock = performance.now();
  const m = $('#main'), r = el.getBoundingClientRect(), r0 = m.getBoundingClientRect();
  m.scrollTop += r.top - r0.top - 8;
}
function navSubStep(d){
  const k = NAV.sub + d;
  if (k >= 0 && k < NAV.subs.length) { navSubGo(k); return; }
  // past the edge of the unit: the next one (or the last section of the previous one)
  if (d > 0) stepUnit(1); else { NAV.wantLast = true; stepUnit(-1); }
}
// which section is at the top of the page now
$('#main').addEventListener('scroll', () => {
  if (!NAV.subs.length || NAV.ticking || ST.mode === 'plain' || $('#mg2')) return;   // (the text's own views: 86-plain-run.ts, mgSelect)
  NAV.ticking = true;
  requestAnimationFrame(() => {
    NAV.ticking = false;
    if (NAV.lock && performance.now() - NAV.lock < 400) return;
    const top = $('#main').getBoundingClientRect().top + 60; let k = 0;
    for (let j = 0; j < NAV.subs.length; j++) { const el = navSubEl(NAV.subs[j]); if (el && el.getBoundingClientRect().top <= top) k = j; else if (el) break; }
    if (k !== NAV.sub) { NAV.sub = k; navSubShow(); }
  });
}, { passive: true });

/* ---------- the drop-down lists of the path ---------- */
function crClose(){ const p = $('#crPop'); if (p) p.remove(); }
function crOpen(anchor, html){
  crClose();
  const p = document.createElement('div'); p.id = 'crPop'; p.className = 'crpop'; p.innerHTML = html; document.body.appendChild(p);
  const r = anchor.getBoundingClientRect();
  p.style.top = Math.round(r.bottom + 4) + 'px';
  p.style.right = Math.round(Math.max(8, window.innerWidth - r.right)) + 'px';
  const cur = $('.on', p); if (cur) cur.scrollIntoView({ block: 'center' });
  return p;
}
document.addEventListener('mousedown', e => { if ($('#crPop') && !e.target.closest('#crPop') && !e.target.closest('#crumbs2')) crClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#crPop')) { e.stopPropagation(); crClose(); } }, true);
// what lies in one step of the library: folders open inside the list, books open
function crPop(anchor, parentKey, curKey, f, trail){
  trail = trail || [];
  const k = libKids(parentKey), short = shortKids(parentKey, k.files);
  const back = trail.length ? `<button class="crit crback" data-back="1">${ICON('prev')}<span>${esc(trail[trail.length - 1].label)}</span></button>` : '';
  const html = back + k.dirs.map((d, i) => `<button class="crit dir ${d.key === curKey ? 'on' : ''}" data-d="${i}">${ICON('folder')}<span>${esc(d.label)}</span>${ICON('next', 'go')}</button>`).join('')
    + k.files.map((x, i) => `<button class="crit ${f && x.id === f.id ? 'on' : ''}" data-f="${i}"${short.has(x) ? ` title="${esc(x.title)}"` : ''}>${ICON('book')}<span>${esc(short.get(x) || x.title)}</span></button>`).join('')
    || '<div class="crnone">ריק</div>';
  const p = crOpen(anchor, html);
  $$('[data-d]', p).forEach(x => x.onclick = () => { const d = k.dirs[+x.dataset.d]; crPop(anchor, d.key, null, f, trail.concat([{ label: x.textContent, key: parentKey }])); });
  $$('[data-f]', p).forEach(x => x.onclick = ev => { crClose(); const b = k.files[+x.dataset.f]; ST.hl = null; (ev.ctrlKey || ev.metaKey) ? openInNewTab({ p: b.path }) : go({ p: b.path }); });
  const bk = $('[data-back]', p); if (bk) bk.onclick = () => { const t = trail.slice(0, -1); const prev = trail[trail.length - 1]; crPop(anchor, prev.key, null, f, t); };
}
// the chapters / dapim / simanim, and the sections, by tens (as in ספרי יסוד): each number in a fixed place
function crTens(anchor, list, daf, pick){
  const items = [], named = [];
  for (const x of list) { if (x.n != null && x.n > 0 && x.n < 5000 && !items.some(y => y.n === x.n)) items.push(x); else named.push(x); }
  if (items.length < 3) {
    const p = crOpen(anchor, list.map((x, j) => `<button class="crit ${x.on ? 'on' : ''}" data-j="${j}"><span>${esc(x.title)}</span></button>`).join(''));
    p.classList.add('cols');
    $$('[data-j]', p).forEach(b => b.onclick = () => { crClose(); pick(list[+b.dataset.j]); });
    return;
  }
  const p = crOpen(anchor, (named.length ? `<div class="crnamed">${named.map((x, j) => `<button class="crit ${x.on ? 'on' : ''}" data-j="${j}"><span>${esc(x.title)}</span></button>`).join('')}</div>` : '') + tensGrid(items, daf));
  p.classList.add('crtens'); if (daf) p.classList.add('daf');
  $$('[data-j]', p).forEach(b => b.onclick = () => { crClose(); pick(named[+b.dataset.j]); });
  $$('[data-n]', p).forEach(b => b.onclick = () => { crClose(); pick(items.find(y => y.n === +b.dataset.n)); });
  const cur = $('.tc.on', p); if (cur) cur.scrollIntoView({ block: 'center' });
}
// the number a heading names: "א.", "(א)", "א)", "סעיף א." are א — a heading of one letter and a dot is a numbered
// paragraph, not a daf, wherever no heading of the list ends with ":" (the second side of a daf)
function crNum(t){
  const s = stripAllMarks(stripTags(t || '')).replace(/\s+/g, ' ').trim().replace(/^[\[(]\s*/, '').replace(/\s*[.:)\]]+$/, '').trim();
  const ph = parseHeading(s); return ph.kind === 'num' ? ph.val : null;
}
/** a list of headings is of dapim when it is the Bavli's, or one of them is a second side ("ב:") */
function crIsDaf(f, phs){
  return (!!f && baseOfFile(f) === 'בבלי') || phs.some(p => !!p && p.kind === 'daf' && (+p.val % 2) === 1);
}
function crUnits(anchor, b){
  const daf = crIsDaf(NAV.f, b.units.map(u => u.ph));
  const list = b.units.map((u, i) => { const n = daf ? numOf(u) : (u.ph && u.ph.kind === 'num' ? numOf(u) : crNum(u.title)); return { i, n, on: i === ST.unit, title: u.title || ('חלק ' + pathNum(i + 1)), label: n == null ? '' : daf ? heb(Math.floor(n / 2)) + (n % 2 ? ':' : '.') : heb(n) }; });
  crTens(anchor, list, daf, x => { go(place({ u: x.i, k: null, l: null })); $('#main').scrollTop = 0; });
}
function crSubs(anchor, b){
  const list = NAV.subs.map((i, k) => { const t = navSubTitle(b, i); const n = crNum(b.E[i].html || b.E[i].text || ''); return { k, n, on: k === NAV.sub, title: t, label: n != null ? heb(n) : '' }; });
  crTens(anchor, list, false, x => navSubGo(x.k));
}

/* ---------- a book: the path, and the book's own buttons beside it ---------- */
function navStar(){
  const s = $('#nvStar'); if (!s) return; const f = NAV.f; const on = isFav(f);
  s.classList.toggle('on', on); s.title = on ? 'במועדפים (לחיצה מסירה)' : 'הוספה למועדפים';
}
// the book's buttons leave the bar for this row (renderBar, 01-core.js, emptied #nvTools before the bar was made)
/** @param {Reader.Book} f */
function barToRow(f, b){
  const bar = $('#bar'), tools = $('#nvTools');
  tools.innerHTML = '';
  const star = document.createElement('button'); star.className = 'nvb'; star.id = 'nvStar'; star.innerHTML = ICON('star'); star.onclick = () => favToggle(NAV.f || f);
  const par = $('#bParent'); if (par) { par.classList.add('nvpar'); tools.appendChild(par); }
  const pv = $('#bPdfView'); if (pv) tools.appendChild(pv); // the OCR text of a PDF: the way back to its pages
  const grp = $('#bMore5') && $('#bMore5').parentNode; if (grp && grp !== bar) tools.appendChild(grp);
  tools.prepend(star);
  const more = $('#barMore'); if (more) tools.appendChild(more);
  navCrumbs(f, b);
  const ps = $('#selParsha'); if (ps) { $('#crumbs2').appendChild(ps); }
  navStar();
  bar.hidden = true;
  if (NAV.wantLast) { NAV.wantLast = false; if (NAV.subs.length) requestAnimationFrame(() => navSubGo(NAV.subs.length - 1)); }
  frameApply();
}

// the frame's styles come last, after every style the other parts added
document.head.appendChild($('#framecss'));
frameApply();
