/* =====================================================================
   מנוע חיפוש מתקדם (כמו ספריית על התורה) – עם קידומות, מלא/חסר, סיומות,
   מרחק בין מילים, סדר, חלופות, מילים לשלילה, בחירת מאגרים
   ===================================================================== */
/* the search itself runs in the engine (rsearch.rs, corpus.rs; 40-fast-search.js): here only the form and the results */
const NORM_FINAL_RE = /[ךםןףץ]/g;
function normW(w){ return stripAllMarks(w).replace(/["'׳״`]/g, '').replace(NORM_FINAL_RE, c => FINAL[c]); }
const SRCH = { running: false, stop: false, results: [], q: null };
function readSearchForm(){
  const q = SRCH.q || {}; const mode = q.mode || 'basic';
  if (mode === 'basic') { const words = ($('#sBasic').value || '').trim().split(/\s+/).filter(Boolean); const fl = { pre: $('#sPre').checked, plene: $('#sPle').checked, suf: $('#sSuf').checked }; q.terms = words.length ? words.map(w => Object.assign({ text: w }, fl)) : [Object.assign({ text: '' }, fl)]; }
  else if (mode === 'adv') { q.terms = $$('.stin').map(inp => { const i = inp.dataset.i; return { text: inp.value.trim(), pre: $(`[data-f=pre][data-i="${i}"]`).checked, plene: $(`[data-f=plene][data-i="${i}"]`).checked, suf: $(`[data-f=suf][data-i="${i}"]`).checked }; }); q.not = $('#sNot').value.trim(); }
  else q.par = $('#sPar').value;
  if ($('#sDist')) { q.dist = Math.max(0, +$('#sDist').value || 0); q.order = $('#sOrd').checked; }
  q.notes = $('#sNotes').checked; q.mode = mode;
  SRCH.q = q; S.lastSearch = q; save();
  return q;
}
function readSearchFormSafe(){ try { readSearchForm(); } catch(e) { SRCH.q = SRCH.q || { mode: 'basic', terms: [], dist: 5 }; } }
// the library's real sections, in the library's own order: the book packs' top categories first (as the
// packs order them), then the sections of the user's own folders; only sections that hold books
function searchCats(){
  const counts = {}; for (const f of LIB.files) if (f.supported) { const c = categoryOf(f); counts[c] = (counts[c] || 0) + 1; }
  const out = [];
  if (PACKS.dirOrd) {
    const top = [...PACKS.dirOrd].filter(([k]) => k.split('/').length === 2).sort((a, b) => a[1] - b[1]).map(([k]) => k.split('/')[1]);
    for (const c of top) if (counts[c] && !out.includes(c)) out.push(c);
  }
  for (const c of catOrder()) if (!c.hidden && counts[c.name] && !out.includes(c.name)) out.push(c.name);
  for (const c of Object.keys(counts)) if (!out.includes(c)) out.push(c);
  return { cats: out, counts };
}
async function runCorpusSearch(){
  const q = SRCH.q; if (!q) { srchGoIcon(); return; }   // (srchGoIcon, 57-search-pane.js: the run's button of the narrow form is an icon)
  if (q.mode === 'par') { if ((q.par || '').split(/[^֐-׿a-zA-Z0-9"'׳״]+/).filter(Boolean).length < 4) { $('#sStat').textContent = 'יש להדביק לפחות 4 מילים'; srchGoIcon(); return; } }
  else if (!(q.terms || []).some(t => t.text.trim())) { $('#sStat').textContent = 'לא הוקלדו מילים'; srchGoIcon(); return; }
  // the chosen books (67-search-pick.js; an older choice of sections, q.cats, is read as the books of those sections)
  const pick = searchPickSet(q);
  const list = LIB.files.filter(f => f.supported && (!pick || pick.has(f.path)));
  SRCH.running = true; SRCH.stop = false; $('#sGo').textContent = 'עצור';
  SRCH.results = []; SRCH.groups = new Map(); $('#sMain').innerHTML = ''; $('#sSide').innerHTML = '';
  const t0 = performance.now(); const MAX = 20000;
  // the engine searches its index, and reads by itself the books the index does not hold yet
  const fast = await fastSearch(q, list, pick, MAX, n => { if ($('#sStat')) $('#sStat').textContent = `נמצאו ${n.toLocaleString()} תוצאות…`; drawSearchResults(true); });
  SRCH.running = false; if ($('#sGo')) $('#sGo').textContent = 'חפש!';
  if (fast && fast.error) { srchGoIcon(); return; }
  const total = fast ? fast.total : 0;
  const missed = fast ? fast.rest.length : list.length;
  SRCH.stat = `${total.toLocaleString()}${total >= MAX ? '+' : ''} תוצאות ב־${[...SRCH.groups.values()].reduce((a, g) => a + g.size, 0).toLocaleString()} חיבורים ב־${SRCH.groups.size} מאגרים · ${((performance.now() - t0) / 1000).toFixed(1)} שנ׳${fast ? ' · אינדקס מהיר' : ''}${fastNote() ? ' · ' + fastNote() : ''}${missed && !SRCH.stop && total < MAX ? ` · ${missed.toLocaleString()} ספרים לא נקראו` : ''}${SRCH.stop ? ' · נעצר' : ''}`;
  if ($('#sStat')) { $('#sStat').innerHTML = SRCH.stat + ` <button class="pbtn" id="sExpW">ייצוא לוורד</button> <button class="pbtn" id="sExpC">ייצוא לאקסל (CSV)</button>`; $('#sExpW').onclick = () => exportResults('doc'); $('#sExpC').onclick = () => exportResults('csv'); }
  drawSearchResults();
  srchGoIcon();
}
function drawSearchResults(partial){
  const side = $('#sSide'), main = $('#sMain'); if (!side || !main) return;
  if ($('#sKwicT') && !$('#sKwicT').onclick) $('#sKwicT').onclick = () => { S.kwic = !S.kwic; save(); drawSearchResults(); };
  if (S.kwic && !partial) { drawKwic(); return; }
  const order = searchCats().cats;
  const groups = [...(SRCH.groups || new Map())].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  side.innerHTML = `<div class="sjump">קפוץ לחיבור מסוים</div>` + groups.map(([c, g]) => { const n = [...g.values()].reduce((a, x) => a + x.length, 0); return `<details><summary>${esc(c)} <small>(${n.toLocaleString()})</small></summary>${[...g].sort((a, b) => b[1].length - a[1].length).slice(0, 300).map(([id, arr]) => `<a data-jump="${id}">${esc(LIB.files[id].title)} <small>(${arr.length})</small></a>`).join('')}</details>`; }).join('');
  if (partial && main.childElementCount > 0) return;
  let n = 0;
  main.innerHTML = groups.map(([c, g]) => { const tot = [...g.values()].reduce((a, x) => a + x.length, 0); return `<details class="sgrp" open><summary>${esc(c)} (${tot.toLocaleString()} תוצאות)</summary>${[...g].map(([id, arr]) => { const f = LIB.files[id]; const list = SRCH.q && SRCH.q.mode === 'par' ? arr.slice().sort((a, b) => b.score - a.score) : arr; return `<div class="sbook" id="sb${id}"><div class="sbt">${esc(f.title)} <small>(${arr.length})</small></div>${list.slice(0, 50).map(r => `<div class="sr" data-p="${esc(f.path)}" data-l="${r.i}"><span class="srn">${++n}.</span> <a class="srref">${esc(r.ref || f.title)}</a>${r.score ? ` <small>(${r.score} מילים משותפות)</small>` : ''}<div class="srs">${r.snip}</div></div>`).join('')}${arr.length > 50 ? `<a class="smore" data-more="${id}">עוד ${arr.length - 50} תוצאות בספר זה…</a>` : ''}</div>`; }).join('')}</details>`; }).join('') || (SRCH.running ? '' : '<div class="empty">לא נמצאו תוצאות</div>');
  $$('[data-jump]', side).forEach(a => a.onclick = () => { const el = $('#sb' + a.dataset.jump); if (el) { el.closest('details').open = true; el.scrollIntoView({ block: 'start' }); } });
  $$('.sr', main).forEach(d => d.onclick = ev => { const words = [...d.querySelectorAll('mark')].map(m => m.textContent); ST.hl = words.length ? { text: words[0], opts: { ignoreMarks: true }, path: d.dataset.p } : null; const prm = { p: d.dataset.p, l: d.dataset.l }; (ev.ctrlKey || ev.metaKey) ? openInNewTab(prm) : go(prm); });
  $$('[data-more]', main).forEach(a => a.onclick = () => { const id = +a.dataset.more; const f = LIB.files[id]; let arr; for (const g of SRCH.groups.values()) if (g.has(id)) arr = g.get(id); a.outerHTML = arr.slice(50).map(r => `<div class="sr" data-p="${esc(f.path)}" data-l="${r.i}"><a class="srref">${esc(r.ref || f.title)}</a><div class="srs">${r.snip}</div></div>`).join(''); $$('.sr', main).forEach(d => d.onclick = () => go({ p: d.dataset.p, l: d.dataset.l })); });
}
/** the results are kept by the books' numbers: after a scan that gave the books other numbers they go with their books,
    and those of a book no longer in the library are left out (09-renumber.ts)
    @param {(id: number) => number | null} to */
function srchRenumber(to){
  for (const [c, g] of SRCH.groups || []) {
    const n = new Map(); for (const [id, arr] of g) { const j = to(id); if (j != null) n.set(j, arr); }
    if (n.size) SRCH.groups.set(c, n); else SRCH.groups.delete(c);
  }
}
/** and the results on the screen, which are drawn with the numbers in them, are drawn again */
function srchShowAgain(){ if ($('#sMain') && SRCH.groups && SRCH.groups.size && !SRCH.running) drawSearchResults(); }
function exportResults(kind){
  const rows = []; for (const [c, g] of SRCH.groups || []) for (const [id, arr] of g) for (const r of arr) rows.push({ cat: c, book: LIB.files[id].title, ref: r.ref, text: r.snip.replace(/<\/?mark>/g, m => m === '<mark>' ? '«' : '»').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
  if (kind === 'csv') { const csv = '﻿' + 'מאגר,ספר,מקום,טקסט\n' + rows.map(r => [r.cat, r.book, r.ref, r.text].map(x => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n'); downloadBlob(csv, 'תוצאות חיפוש.csv'); }
  else { const html = `<html><head><meta charset="utf-8"></head><body dir="rtl" style="font-family:David;font-size:13pt"><h2>תוצאות חיפוש</h2><p>${esc(SRCH.stat || '')}</p>${rows.map(r => `<p><b>${esc(r.book)}</b> ${esc(r.ref)}<br>${esc(r.text)}</p>`).join('')}</body></html>`; downloadBlob(html, 'תוצאות חיפוש.doc'); }
}

