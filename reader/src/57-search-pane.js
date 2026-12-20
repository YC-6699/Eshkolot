/* =====================================================================
   חיפוש בחלונית הצד (במקום חלונית הספרייה; אף פעם לא שתיהן יחד).
   בספרים: החיפוש בכל הספרייה (13-search-engine.js), בצורה צרה. תוצאה נפתחת בספר.
   בקבצים: החיפוש בקובצי Word ו־PDF שבתיקיות (search.html?mode=pane, באותו חלון),
   וקובץ שנבחר נפתח בלשונית (#fpv=<נתיב>), עם המילים מסומנות.
   אין עוד חלון חיפוש נפרד.
   ===================================================================== */
const SP = { built: false, drawn: false };
if (S.srchMode !== 'files') S.srchMode = 'books';

function srchPaneShow(){
  if (!$('#srchPane')) return;
  spSync();
  if (S.srchMode === 'files') {
    let fr = $('#spFiles iframe');
    if (!fr) { $('#spFiles').innerHTML = `<iframe title="חיפוש בקבצים" src="search.html?mode=pane"></iframe>`; fr = $('#spFiles iframe'); }
    setTimeout(() => { try { const q = fr.contentDocument && fr.contentDocument.getElementById('q'); if (q) q.focus(); } catch(e) {} }, 60);
    return;
  }
  if (!SP.drawn) renderSearchPage();
  else { const i = $('#sBasic') || $('.stin') || $('#sPar'); if (i) i.focus(); }
}
// the panel's parts are made once; which of the two is shown follows S.srchMode
function spSync(){
  const pane = $('#srchPane'); if (!pane) return;
  if (!SP.built) {
    SP.built = true;
    pane.innerHTML = `<div class="sidehead" id="spHead"><div class="sideseg" role="tablist">
        <button data-sm="books" role="tab">${ICON('library')}<span>בספרים</span></button>
        <button data-sm="files" role="tab">${ICON('file')}<span>בקבצים</span></button></div></div>
      <div id="spBooks"></div><div id="spFiles" hidden></div>`;
    $$('[data-sm]', pane).forEach(b => b.onclick = () => { S.srchMode = b.dataset.sm; save(); srchPaneShow(); });
    // a result opens like a book from the list (a new tab, by the setting), with the words marked
    $('#spBooks').addEventListener('click', ev => {
      const d = ev.target.closest('.sr'); if (!d) return;
      ev.stopPropagation(); ev.preventDefault();
      const words = [...d.querySelectorAll('mark')].map(m => m.textContent);
      openBook({ p: d.dataset.p, l: d.dataset.l }, ev);
      ST.hl = words.length ? { text: words[0], opts: { ignoreMarks: true }, path: d.dataset.p } : null;
    }, true);
  }
  $$('[data-sm]', pane).forEach(b => { const on = b.dataset.sm === S.srchMode; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  $('#spBooks').hidden = S.srchMode !== 'books';
  $('#spFiles').hidden = S.srchMode !== 'files';
}
// the words of the reader, searched in the library (the selection menu)
function srchRun(){
  S.srchMode = 'books'; S.side = 'search'; save(); frameApply(); srchPaneShow();
  renderSearchPage(true); SRCH.pendingRun = false;
}

/* the form, narrow: the words, the kind of search, and the rest folded under "אפשרויות" */
function searchViewHtml(){
  const q = SRCH.q || { mode: 'basic', terms: [{ text: '', pre: true, plene: true, suf: true }], not: '', dist: 5, order: false, notes: false, cats: null };
  if (!q.terms || !q.terms.length) q.terms = [{ text: '', pre: true, plene: true, suf: true }];
  const cats = searchCats().cats;
  const t0 = q.terms[0];
  const chk = (id, on, t, tip) => `<label class="spchk" title="${tip}"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}>${t}</label>`;
  const termBox = (t, i) => `<div class="spterm"><input class="stin" data-i="${i}" value="${esc(t.text)}" placeholder="מילה ${i + 1} (חלופות: א | ב)">${i ? `<button class="spx" data-rmt="${i}" title="הסרת המילה">✕</button>` : ''}<div class="spflags"><label title="קידומות"><input type="checkbox" data-f="pre" data-i="${i}" ${t.pre ? 'checked' : ''}>קידומות</label><label title="מלא וחסר"><input type="checkbox" data-f="plene" data-i="${i}" ${t.plene ? 'checked' : ''}>מלא וחסר</label><label title="סיומות"><input type="checkbox" data-f="suf" data-i="${i}" ${t.suf ? 'checked' : ''}>סיומות</label></div></div>`;
  const words = q.mode === 'basic'
    ? `<div class="spq"><input id="sBasic" value="${esc(q.terms.map(t => t.text).join(' '))}" placeholder="הקלידו מילים לחיפוש" autocomplete="off"><button class="spgo" id="sGo" title="חיפוש (Enter)">${SRCH.running ? ICON('close') : ICON('search')}</button></div>
       <div class="spline">${chk('sPre', t0.pre, 'קידומות', 'גם עם ו, ה, ב, כ, ל, מ, ש בתחילת המילה')}${chk('sPle', t0.plene, 'מלא וחסר', 'כתיב מלא וחסר')}${chk('sSuf', t0.suf, 'סיומות', 'גם עם סיומות')}</div>`
    : q.mode === 'adv'
    ? `${q.terms.map(termBox).join('')}<div class="spline"><button class="spsmall" id="sAddT">${ICON('plus')}מילה נוספת</button><span class="grow"></span><button class="spgo wide" id="sGo">${SRCH.running ? 'עצירה' : 'חיפוש'}</button></div><div class="spline"><label>בלי המילים</label><input id="sNot" value="${esc(q.not || '')}" class="spnot"></div>`
    : `<textarea id="sPar" placeholder="הדביקו קטע של 4 מילים לפחות: נמצא ציטוטים ומקבילות שלו בכל הספרייה, גם בשינויי נוסח">${esc(q.par || '')}</textarea><div class="spline"><span class="grow"></span><button class="spgo wide" id="sGo">${SRCH.running ? 'עצירה' : 'חיפוש'}</button></div>`;
  return `<div class="spform">
    <div class="spmodes" role="tablist">${[['basic', 'מילים'], ['adv', 'מתקדם'], ['par', 'מקבילות']].map(([m, n]) => `<button data-smode="${m}" class="${q.mode === m ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${words}
    <details class="spmore" ${S.srchMore ? 'open' : ''}><summary>אפשרויות</summary>
      ${q.mode !== 'par' ? `<div class="spline"><label>מרחק בין המילים, עד</label><input type="number" id="sDist" min="0" max="50" value="${q.dist}"><label>מילים</label></div><div class="spline">${chk('sOrd', q.order, 'לפי הסדר', 'המילים באותו סדר')}</div>` : ''}
      <div class="spline">${chk('sNotes', q.notes, 'גם בהערות השוליים', '')}</div>
      <div class="spline"><span class="grow"></span><button class="spsmall" id="sClear">ניקוי</button></div>
    </details>
    <div class="spline sppick"><button class="spsmall" id="sCats" title="בחירת הספרים והמאגרים לחיפוש">${ICON('library')}${esc(searchPickLabel(q))}</button></div>
  </div>
  <div class="sphead2"><div id="sStat" class="sstat"></div><button class="spsmall" id="sKwicT" title="תצוגת שורות (קונקורדנציה)">${ICON('list')}</button></div>
  <div class="sres"><div class="sside" id="sSide" hidden></div><div class="smain" id="sMain"></div></div>`;
}
function renderSearchPage(run){
  if (!SRCH.q) SRCH.q = S.lastSearch || null;
  // a tab of the old search page: the search is in the panel now, and the tab shows the home page
  if (parseHash().search) { if (S.side !== 'search') { S.side = 'search'; save(); frameApply(); } go({}, false); }
  if (S.side !== 'search' || S.srchMode !== 'books') { S.side = 'search'; S.srchMode = 'books'; save(); frameApply(); }
  spSync();
  const box = $('#spBooks'); if (!box) return;
  SP.drawn = true;
  box.innerHTML = searchViewHtml();
  $$('[data-smode]', box).forEach(b => b.onclick = () => { readSearchFormSafe(); SRCH.q.mode = b.dataset.smode; if (SRCH.q.mode !== 'basic' && !SRCH.q.terms.length) SRCH.q.terms = [{ text: '', pre: true, plene: true, suf: true }]; renderSearchPage(); });
  if ($('#sAddT')) $('#sAddT').onclick = () => { readSearchForm(); SRCH.q.terms.push({ text: '', pre: true, plene: true, suf: true }); renderSearchPage(); };
  $$('[data-rmt]', box).forEach(a => a.onclick = () => { readSearchForm(); SRCH.q.terms.splice(+a.dataset.rmt, 1); renderSearchPage(); });
  $('.spmore', box).ontoggle = e => { S.srchMore = e.target.open; save(); };
  $('#sCats').onclick = () => openCatPicker();
  $('#sClear').onclick = () => { SRCH.q = null; S.lastSearch = null; save(); SRCH.results = []; SRCH.groups = new Map(); renderSearchPage(); };
  $('#sGo').onclick = () => { if (SRCH.running) { SRCH.stop = true; return; } readSearchForm(); runCorpusSearch(); };
  $$('input', box).forEach(i => i.onkeydown = e => { if (e.key === 'Enter') { readSearchForm(); runCorpusSearch(); } });
  ($('#sBasic') || $('.stin') || $('#sPar'))?.focus();
  if (SRCH.groups && SRCH.groups.size) { drawSearchResults(); if (SRCH.stat) $('#sStat').textContent = SRCH.stat; }
  if (run) { readSearchForm(); runCorpusSearch(); }
}
// the run's button is an icon in the narrow form
function srchGoIcon(){ const g = $('#sGo'); if (g && g.classList.contains('spgo') && !g.classList.contains('wide')) g.innerHTML = ICON('search'); }
{
  const mo = new MutationObserver(() => { const g = $('#sGo'); if (g && !g.classList.contains('wide') && /^(עצור|חפש!)$/.test(g.textContent)) g.innerHTML = ICON(SRCH.running ? 'close' : 'search'); });
  setTimeout(() => { const b = $('#srchPane'); if (b) mo.observe(b, { childList: true, subtree: true, characterData: true }); }, 0);
}
// every way that opened the search page opens the panel (go, 01-core.js); true = this was such a place
function srchGo(params){
  if (!(params && params.search && !params.p)) return false;
  SRCH.pendingRun ? srchRun() : (S.side !== 'search' && sideToggle('search'));
  return true;
}

/* a file from the files search, in a tab */
window.okFileTab = function(o, ev){
  const params = { fpv: o.path, fq: o.q || null, fx: o.pfx ? null : 0, fn: o.near || null };
  const cur = parseHash();
  if ((ev && (ev.ctrlKey || ev.metaKey)) || (S.bookNewTab !== false && !cur.fpv && (cur.p || cur.libx))) openInNewTab(params);
  else go(params);
  if (!S.sidePin && S.side) { S.side = null; save(); frameApply(); }
};
function renderFileTab(p){
  ST.bookId = null; markTree();
  const u = new URLSearchParams({ mode: 'view', path: p.fpv, q: p.fq || '', pfx: p.fx === '0' ? '0' : '1', near: p.fn || '' });
  $('#view').innerHTML = `<iframe class="fpvframe" title="${esc(p.fpv.split(/[\\/]/).pop())}" src="search.html?${u}"></iframe>`;
  document.body.classList.add('fpv');
  setTimeout(syncTab, 0);
}
window.addEventListener('hashchange', () => { if (!parseHash().fpv) document.body.classList.remove('fpv'); });
// the concordance view of the results opens like a result
$('#srchPane') && $('#srchPane').addEventListener('click', ev => {
  const tr = ev.target.closest('.kwic tr[data-p]'); if (!tr) return;
  ev.stopPropagation(); openBook({ p: tr.dataset.p, l: tr.dataset.l }, ev);
}, true);
// a panel left open on the search shows it after a restart
if (S.side === 'search') setTimeout(() => { try { srchPaneShow(); } catch(e) {} }, 0);
