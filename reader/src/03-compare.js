/* =====================================================================
   השוואת נוסחים: הטקסט הנוכחי מול כל טקסט אחר מהספרייה.
   הטקסט השני: נוסח או מהדורה של הספר (מוצעים מראש), השוואה אחרונה, או כל ספר
   שנמצא בחיפוש. ממנו נלקח החלק שמקביל לפרק הנוכחי: מה שמקושר לפרק (ספר שקשור
   לספר הזה), אחרת הפרק שלו באותו שם / מספר / מקום, ואפשר לבחור פרק אחר.
   ההשוואה עצמה במנוע (synopsis.rs text_compare: כל הפרק בבת אחת, השורות לפי
   הטקסט הנוכחי). שני טורים או טקסט אחד, רק השורות השונות, מעבר מהבדל להבדל.
   S.cmpWith[נתיב הספר] = נתיב הטקסט השני; S.cmpRecent; S.cmpView 'two' | 'one';
   S.cmpIgnore / S.cmpPlene / S.cmpOnly.
   ===================================================================== */
const CMP_ENT = { nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", zwj: '', zwnj: '', lrm: '', rlm: '' };
function plainOfHtml(html){ return stripTags(String(html).replace(/^\s*\[[א-ת]{1,3}\]\s*/, '').replace(/<i class="footnote">[\s\S]*?<\/i>/g, '').replace(/<sup[\s\S]*?<\/sup>/g, '').replace(/<openabb>[\s\S]*?<\/openabb>/g, '').replace(/<censored>[\s\S]*?<\/censored>/g, '').replace(/<br\s*\/?>/gi, ' ')).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : CMP_ENT[e.toLowerCase()] ?? m).replace(/\s+/g, ' ').trim(); }
const CMP = { /** @type {Reader.Book | null} the text compared with now */ other: null, off: new Map(), at: -1 };
const cmpName = g => g.label || g.title || g.name;
const cmpTrail = g => { const t = libTrail(g).map(x => x.label).filter(Boolean); return (t.length ? t : g.dirs || []).slice(-2).join(' › '); };
// texts that are likely another edition of this book: its versions, its editions, books of the same name elsewhere
/** @param {Reader.Book} f */
function cmpSuggest(f){
  const out = [], seen = new Set([f.id]);
  const add = g => { if (g && !seen.has(g.id) && libShown(g)) { seen.add(g.id); out.push(g); } };
  childMetas(f).filter(k => k.role === 'version').forEach(add);
  edsOf(f).forEach(add);
  out.sure = out.length; // these are surely editions of this book; a book of the same name may be another book
  const t = norm(f.title);
  for (const g of LIB.files) { if (out.length >= 24) break; if (g.target == null && norm(g.title || '') === t) add(g); }
  return out;
}
/** @param {Reader.Book} f */
function cmpWith(f){
  const p = (S.cmpWith || {})[f.path]; const g = p && LIB.byPath.get(p);
  if (g && g.id !== f.id) return g;
  return null;
}
/** @param {Reader.Book} f */
function cmpChoose(f, g){
  S.cmpWith = S.cmpWith || {}; S.cmpWith[f.path] = g.path;
  S.cmpRecent = [g.path].concat((S.cmpRecent || []).filter(p => p !== g.path)).slice(0, 8);
  save(); closePops(); rerender();
}
// the chooser: suggested, recent, and the whole library by name
/** @param {Reader.Book} f */
function cmpChooserHtml(f){
  const sug = cmpSuggest(f), rec = (S.cmpRecent || []).map(p => LIB.byPath.get(p)).filter(g => g && g.id !== f.id && !sug.includes(g));
  const row = g => `<button class="cmpr" data-g="${g.id}" title="${esc(placeTip(g))}"><span class="n">${esc(cmpName(g))}</span><span class="t">${esc(cmpTrail(g))}</span></button>`;
  const grp = (h, l) => l.length ? `<div class="mgpg"><div class="mgpgh">${h}</div>${l.map(row).join('')}</div>` : '';
  return `<input type="search" class="mgps cmpq" placeholder="חיפוש ספר בספרייה לפי שם" aria-label="חיפוש ספר בספרייה">
    <div class="mgpl cmpl"><div class="cmpfix">${grp('נוסחים ומהדורות של הספר', sug)}${grp('השוואות אחרונות', rec)}${sug.length || rec.length ? '' : '<div class="cmpno">כתבו את שם הספר שאליו תרצו להשוות.</div>'}</div><div class="cmphits"></div></div>`;
}
function cmpChooserWire(el, f){
  const pick = e => { const x = e.target.closest('[data-g]'); if (x) cmpChoose(f, LIB.files[+x.dataset.g]); };
  el.addEventListener('click', pick);
  const q = $('.cmpq', el), hits = $('.cmphits', el), fix = $('.cmpfix', el);
  let tm = 0;
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => {
    const ts = norm(q.value.trim()).split(/\s+/).filter(Boolean);
    fix.hidden = !!ts.length;
    if (!ts.length) { hits.innerHTML = ''; return; }
    const shown = libShown;
    const l = [];
    for (const g of LIB.files) { if (g.id === f.id || g.target != null || !shown(g)) continue; const h = norm((g.title || g.name) + ' ' + (g.label || '')); if (ts.every(t => h.includes(t))) { l.push([h.startsWith(ts[0]) ? 0 : 1, (g.title || '').length, g]); if (l.length > 600) break; } }
    l.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    hits.innerHTML = l.length ? `<div class="mgpg"><div class="mgpgh">בספרייה</div>${l.slice(0, 80).map(([, , g]) => `<button class="cmpr" data-g="${g.id}" title="${esc(placeTip(g))}"><span class="n">${esc(cmpName(g))}</span><span class="t">${esc(cmpTrail(g))}</span></button>`).join('')}</div>` : '<div class="cmpno">לא נמצא ספר בשם הזה.</div>';
  }, 120); };
  setTimeout(() => q.focus(), 0);
}
function cmpPicker(anchor, f){
  const p = popAt(anchor, `<div class="mgp">${cmpChooserHtml(f)}</div>`, 'mgpop cmppop');
  cmpChooserWire(p, f); p._place();
}
// a line's words: without the verse number written before it, "(א)", and the edition marks {פ} {ס}
const cmpPlain = h => plainOfHtml(h).replace(/^\(\s*[א-ת]{1,4}[׳״'"]?\s*\)\s*/, '').replace(/\s*\{[פס]\}\s*/g, ' ').trim();
// the lines of a unit that carry text (no headings), with their names
function cmpLines(bk, s, e){
  const out = [];
  for (let i = s; i < e; i++) { const x = bk.E[i]; if (x.h) continue; const t = cmpPlain(x.html); if (t) out.push([i, t]); }
  return out;
}
// the part of the other text that stands against this unit
/** @param {Reader.Book} f */
async function cmpOther(f, b, u, g){
  const c = await loadBook(g.id);
  if (childMetas(f).includes(g)) {
    const bl = (await mapOntoReady(c, b)).get(u.val) || [];
    const idx = [...new Set(bl.flatMap(x => x.idx))].sort((x, y) => x - y);
    if (idx.length) {
      // row against row: each line of this book gets the lines linked to its verse or passage
      const by = new Map(); for (const x of bl) by.set(x.key, (by.get(x.key) || []).concat(x.idx));
      const pars = [], used = new Set();
      for (const [i] of cmpLines(b, u.start, u.end)) { const k = lineKey(b, b.E[i]); const l = k && !used.has(k) ? by.get(k) || [] : []; if (k) used.add(k); pars.push(l.filter(j => !c.E[j].h).map(j => cmpPlain(c.E[j].html)).filter(Boolean).join(' ')); }
      const rest = [...by].filter(([k]) => !used.has(k)).flatMap(([, l]) => l).map(j => cmpPlain(c.E[j].html)).filter(Boolean);
      if (rest.length) pars.push(rest.join(' '));
      return { c, pars, ui: unitIndexOfEntry(c, idx[0]), mapped: true };
    }
  }
  const n = c.units.length; if (!n) return { c, pars: [], ui: -1 };
  let ui = c.units.findIndex(x => x.title && u.title && norm(x.title) === norm(u.title));
  if (ui < 0 && u.val != null) ui = c.units.findIndex(x => x.val === u.val);
  if (ui < 0) ui = Math.min(ST.unit, n - 1);
  const key = f.path + '\n' + g.path;
  if (CMP.off.has(key)) ui = Math.max(0, Math.min(n - 1, ui + CMP.off.get(key)));
  const cu = c.units[ui];
  return { c, pars: cmpLines(c, cu.start, cu.end).map(x => x[1]), ui, auto: ui - (CMP.off.get(key) || 0) };
}
/** @param {Reader.Book} f */
async function renderCmp(f, b, token){
  const content = $('#content');
  const u = b.units[ST.unit];
  const sg = cmpSuggest(f); const g = cmpWith(f) || (sg.sure ? sg[0] : null);
  CMP.other = g || null;
  const view = S.cmpView === 'one' ? 'one' : 'two';
  const head = `<div class="mg2ch cmp5h">
      <span class="cmpA">${esc(f.title)} ${esc(u.title || '')}</span><span class="cmpvs">מול</span>
      <button class="mg2pick" id="cmpPick" data-popkeep title="בחירת הטקסט שאליו משווים">${ICON('versions')}<span>${g ? esc(cmpName(g)) : 'בחירת טקסט'}</span><span class="car">▾</span></button>
      <span id="cmpUnit"></span><span class="grow"></span>
      <span id="cmpN" class="cmpn"></span>
      <button class="cmpb" id="cmpPrev" title="ההבדל הקודם">${ICON('prev')}</button><button class="cmpb" id="cmpNext" title="ההבדל הבא">${ICON('next')}</button>
      <span class="cmpseg"><button data-cv="two" class="${view === 'two' ? 'on' : ''}" title="הטקסטים זה מול זה">שני טורים</button><button data-cv="one" class="${view === 'one' ? 'on' : ''}" title="טקסט אחד, וההבדלים בתוכו">טקסט אחד</button></span>
      <button class="mg2pick" id="cmpOpt" data-popkeep title="מה להשוות">אפשרויות<span class="car">▾</span></button>
    </div>`;
  content.innerHTML = `<section class="cmp5">${head}<div class="cmp5b" id="cmpBody">${g ? '<div class="loading">משווה…</div>' : `<div class="cmpempty"><div>בחרו את הטקסט שאליו תרצו להשוות את ${esc(f.title)}</div><div class="mgp cmpin">${cmpChooserHtml(f)}</div></div>`}</div>
    <div class="cmp5f"><span><del>מחוק</del> רק ב${esc(f.title)}</span><span><ins>מודגש</ins> רק ב${g ? esc(cmpName(g)) : 'טקסט השני'}</span>${S.cmpIgnore !== false ? '<span>בלי ניקוד ופיסוק</span>' : ''}${S.cmpPlene ? '<span>בלי הבדלי כתיב מלא וחסר</span>' : ''}</div></section>`;
  $('#cmpPick').onclick = e => { e.stopPropagation(); cmpPicker(e.currentTarget, f); };
  $$('[data-cv]').forEach(x => x.onclick = () => { S.cmpView = x.dataset.cv; save(); rerender(); });
  $('#cmpOpt').onclick = e => {
    e.stopPropagation();
    const o = [['cmpIgnore', 'התעלמות מניקוד ופיסוק', S.cmpIgnore !== false], ['cmpPlene', 'התעלמות מכתיב מלא וחסר', !!S.cmpPlene], ['cmpOnly', 'רק השורות השונות', !!S.cmpOnly]];
    const p = popAt(e.currentTarget, o.map(([k, t, on]) => `<label class="mglk"><input type="checkbox" data-o="${k}" ${on ? 'checked' : ''}>${t}</label>`).join(''), 'mglookpop');
    $$('[data-o]', p).forEach(c => c.onchange = () => { S[c.dataset.o] = c.checked; save(); rerender(); });
    p._place();
  };
  if (!g) { $('#cmpN').hidden = $('#cmpPrev').hidden = $('#cmpNext').hidden = true; cmpChooserWire($('.cmpin'), f); return; }
  const A = cmpLines(b, u.start, u.end);
  let B;
  try { B = await cmpOther(f, b, u, g); } catch (err) { if (token === ST.loadingToken) $('#cmpBody').innerHTML = `<div class="cmpno">לא ניתן לפתוח את ${esc(cmpName(g))}: ${esc(err.message || err)}</div>`; return; }
  if (token !== ST.loadingToken) return;
  if (!B.mapped && B.c.units.length > 1) {
    $('#cmpUnit').innerHTML = `<select id="cmpU" title="החלק של ${esc(cmpName(g))} שמשווים אליו">${B.c.units.map((x, i) => `<option value="${i}" ${i === B.ui ? 'selected' : ''}>${esc(x.title || String(i + 1))}</option>`).join('')}</select>`;
    $('#cmpU').onchange = e => { const key = f.path + '\n' + g.path; CMP.off.set(key, +e.target.value - B.auto); rerender(); };
  }
  const r = await DESK.call('text_compare', { a: A.map(x => x[1]), b: B.pars, ignore: S.cmpIgnore !== false, plene: !!S.cmpPlene, aligned: !!B.mapped });
  if (token !== ST.loadingToken) return;
  const lab = i => { if (i < 0) return ''; const k = lineKey(b, b.E[i]); return k && k.includes('#') && !lineAlone(b, i) ? heb(+k.split('#')[1]) : ''; };
  const rows = r.rows.map((x, j) => ({ ...x, i: A[j] ? A[j][0] : -1 }));
  const nd = rows.filter(x => !x.same).length;
  const only = !!S.cmpOnly;
  let out = '', gap = 0;
  const flush = () => { if (gap) { out += view === 'two' ? `<tr class="cmpgap"><td colspan="3">${gap === 1 ? 'שורה אחת זהה' : gap + ' שורות זהות'}</td></tr>` : `<div class="cmpgap">${gap === 1 ? 'שורה אחת זהה' : gap + ' שורות זהות'}</div>`; gap = 0; } };
  rows.forEach((x, j) => {
    if (only && x.same) { gap++; return; }
    flush();
    const cls = x.same ? 'same' : 'diff';
    out += view === 'two'
      ? `<tr class="${cls}" data-r="${j}"><td class="n">${lab(x.i)}</td><td class="a">${x.a || '<span class="cmpe">—</span>'}</td><td class="b">${x.b || '<span class="cmpe">—</span>'}</td></tr>`
      : `<p class="${cls}" data-r="${j}">${lab(x.i) ? `<span class="n">${lab(x.i)}</span>` : ''}${x.u || '<span class="cmpe">—</span>'}</p>`;
  });
  flush();
  if (!A.length && !B.pars.length) out = '';
  const body = $('#cmpBody');
  body.innerHTML = !out ? '<div class="cmpno">אין טקסט להשוואה בחלק הזה.</div>'
    : view === 'two' ? `<table class="cmp5t"><thead><tr><th></th><th>${esc(f.title)}</th><th><button class="mg2lnk" id="cmpOpenB" title="פתיחת ${esc(cmpName(g))}">${esc(cmpName(g))}${B.ui >= 0 && !B.mapped && B.c.units[B.ui].title ? ' ' + esc(B.c.units[B.ui].title) : ''}</button></th></tr></thead><tbody>${out}</tbody></table>`
    : `<div class="cmp5u">${out}</div>`;
  $('#cmpN').textContent = !rows.length ? '' : nd ? `${r.changes === 1 ? 'הבדל אחד' : r.changes + ' הבדלים'} ${nd === 1 ? 'בשורה אחת' : 'ב־' + nd + ' שורות'} מתוך ${rows.length}` : 'אין הבדלים';
  $('#cmpPrev').disabled = $('#cmpNext').disabled = !nd;
  if ($('#cmpOpenB')) $('#cmpOpenB').onclick = () => go({ p: g.path, u: Math.max(0, B.ui) });
  CMP.at = -1;
  const step = d => {
    const ds = $$('#cmpBody .diff'); if (!ds.length) return;
    CMP.at = CMP.at < 0 ? (d > 0 ? 0 : ds.length - 1) : (CMP.at + d + ds.length) % ds.length;
    ds.forEach((x, k) => x.classList.toggle('cur', k === CMP.at));
    ds[CMP.at].scrollIntoView({ block: 'center', behavior: 'smooth' });
    $('#cmpN').textContent = `השורה השונה ${CMP.at + 1} מתוך ${ds.length}`;
  };
  $('#cmpPrev').onclick = () => step(-1); $('#cmpNext').onclick = () => step(1);
}
