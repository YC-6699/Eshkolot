/* =====================================================================
   חיפוש בחלונית הצד (במקום חלונית הספרייה; אף פעם לא שתיהן יחד).
   חיפוש אחד בכל הספרייה (13-search-engine.js), בצורה צרה. תוצאה נפתחת בספר.
   החיפוש בקבצים אוחד אליו (29-files-merge.ts): התיקיות שלו הן תיקיות של הספרייה, ואין מתג
   "בספרים / בקבצים". אין עוד חלון חיפוש נפרד. (לשונית של קובץ, #fpv=, נשארה לכתובות שנשמרו.)
   ===================================================================== */
const SP = { built: false, drawn: false };
S.srchMode = 'books';   // (one search: an older 'files' is forgotten)

function srchPaneShow(){
  if (!$('#srchPane')) return;
  spSync();
  if (!SP.drawn) renderSearchPage();
  else { sbScopeRefresh(); const i = $('#aiQ') || $('#sBasic') || $('#sAdvQ') || $('#sPar'); if (i) i.focus(); }
}
// the panel's part is made once
function spSync(){
  const pane = $('#srchPane'); if (!pane) return;
  if (!SP.built) {
    SP.built = true;
    pane.innerHTML = `<div id="spBooks"></div>`;
    // a result opens like a book from the list (a new tab, by the setting), with the words marked
    $('#spBooks').addEventListener('click', ev => {
      const d = ev.target.closest('.sr'); if (!d || ev.target.closest('.srctx, .srpv') || d.closest('.srwide')) return;
      ev.stopPropagation(); ev.preventDefault();
      openBook({ p: d.dataset.p, l: d.dataset.l }, ev, srHl(d));
    }, true);
  }
}
// the words of the reader, searched in the library (the selection menu)
function srchRun(){
  S.side = 'search'; save(); frameApply(); srchPaneShow();
  renderSearchPage(true); SRCH.pendingRun = false;
}

/* The form, narrow. Every part of it has a place and a height of its own that nothing changes (the owner's rule:
   nothing on the screen moves because of a click): the kinds of search, the words (the same height in the three
   kinds), where to search, and the options in one row; what does not count now rests, dimmed, in its place. The form
   stays at the top, and only the results under it scroll. */
function spFormHtml(){
  const q = SRCH.q || { mode: 'basic', terms: [{ text: '', pre: true, plene: true, suf: true }], not: '', dist: 5, order: false, notes: false, cats: null };
  if (!q.terms || !q.terms.length) q.terms = [{ text: '', pre: true, plene: true, suf: true }];
  const mode = q.mode || 'basic';
  // the distance and the order count for words searched as they are; the smart search has its own (sbOptsRest)
  const words5 = mode === 'basic' && !q.smart;
  const chk = (id, on, t, tip, off) => `<label class="spchk${off ? ' off' : ''}" title="${tip}"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}>${t}</label>`;
  const words = mode === 'basic'
    ? sbFormHtml(q)   // the box, its tags and the example line (92-search-basic.ts)
    : mode === 'adv'
    ? advPaneHtml(q)   // the line in the syntax, and the full window (95-search-adv.ts)
    : `<textarea id="sPar" placeholder="הדביקו קטע של 4 מילים לפחות: נמצא ציטוטים ומקבילות שלו בכל הספרייה, גם בשינויי נוסח">${esc(q.par || '')}</textarea><div class="spline spparl"><span class="sbexh grow">ציטוטים ומקבילות של הקטע</span><button class="spgo wide" id="sGo">${SRCH.running ? 'עצירה' : 'חיפוש'}</button></div>`;
  return `<div class="sptop"><div class="spmodes" role="tablist">${[['basic', 'בסיסי'], ['adv', 'מתקדם'], ['par', 'מקבילות']].map(([m, n]) => `<button data-smode="${m}" class="${mode === m && !aiOn() ? 'on' : ''}">${n}</button>`).join('')}${aiTabHtml()}</div><span class="grow"></span><button class="spsmall" id="sClear" title="ניקוי הטופס והתוצאות">ניקוי</button></div>
    <div class="spbody ${mode}">${words}</div>
    ${sbScopeHtml(q)}
    <div class="spopts"><label class="spdist${words5 ? '' : ' off'}" title="כמה מילים לכל היותר בין מילה למילה שאחריה">מרחק<input type="number" id="sDist" min="0" max="50" value="${q.dist == null ? 5 : q.dist}" ${words5 ? '' : 'disabled'}></label>${chk('sOrd', q.order, 'לפי הסדר', 'המילים באותו סדר שבו הוקלדו', !words5)}${chk('sNotes', q.notes, 'בהערות', 'לחפש גם בהערות השוליים של הספרים', false)}${chk('sHeads', q.heads, 'בכותרות', 'לחפש גם בכותרות שבספרים: שמות פרקים, סימנים וכדומה', mode === 'par')}</div>`;
}
function renderSearchPage(run){
  if (run) aiOff();
  if (!SRCH.q) SRCH.q = S.lastSearch || null;
  // a tab of the old search page: the search is in the panel now, and the tab shows the home page
  if (parseHash().search) { if (S.side !== 'search') { S.side = 'search'; save(); frameApply(); } go({}, false); }
  if (S.side !== 'search') { S.side = 'search'; save(); frameApply(); }
  spSync();
  const box = $('#spBooks'); if (!box) return;
  SP.drawn = true;
  // the results' part is made once for the place they are shown in; a change of the form never draws them again
  const where = srWhere();
  let fresh = false;
  if (!$('.spform', box) || box.dataset.where !== where) { box.dataset.where = where; box.innerHTML = `<div class="spform"></div>${srPaneHtml()}`; srPaneWire(); fresh = true; }
  const form = $('.spform', box);
  form.innerHTML = spFormHtml();
  $$('[data-smode]', form).forEach(b => b.onclick = () => { if (b.classList.contains('on')) return; aiOff(); readSearchFormSafe(); SRCH.q.mode = b.dataset.smode; if (SRCH.q.mode !== 'basic' && !SRCH.q.terms.length) SRCH.q.terms = [{ text: '', pre: true, plene: true, suf: true }]; if (SRCH.q.mode === 'adv' && !SRCH.q.adv) SRCH.q.adv = SRCH.q.terms.map(t => t.text).join(' ').trim(); renderSearchPage(); });
  $('#sCats').onclick = () => openCatPicker();
  extPlace();   // the same search in another program of this computer (97-ext-search.ts)
  $('#sClear').onclick = () => { SRCH.run = (SRCH.run || 0) + 1; SRCH.running = false; SRCH.q = null; S.lastSearch = null; save(); SRCH.results = []; SRCH.groups = new Map(); SRCH.live = null; SRCH.only = null; SRCH.total = 0; SRCH.stat = ''; SRCH.prep = null; srProgress(null); renderSearchPage(); srStat(); void srRedraw(); };
  $('#sGo').onclick = () => { if (SRCH.running) { SRCH.stop = true; return; } readSearchForm(); runCorpusSearch(); };
  $$('input', form).forEach(i => i.onkeydown = e => { if (e.key === 'Enter') { readSearchForm(); runCorpusSearch(); } });
  // an option changed: the words are searched again as they are now
  $$('.spopts input', form).forEach(i => i.addEventListener('change', () => { readSearchFormSafe(); sbRerun(); }));
  if ((SRCH.q || {}).mode === 'basic' || !(SRCH.q || {}).mode) sbWire(form); else sbScopeWire(form);
  if ((SRCH.q || {}).mode === 'adv') advPaneWire(form);
  aiPlace();   // the tab AI, for a user who entered a key (97-ai-chat.ts)
  if (!aiOn()) ($('#sBasic') || $('#sAdvQ') || $('#sPar'))?.focus({ preventScroll: true });
  if (fresh) { srStat(); if ((SRCH.groups && SRCH.groups.size) || SRCH.live) void srRedraw(); }
  if (run) { readSearchForm(); runCorpusSearch(); }
}
// the run's button: an icon in the narrow form, a word in the wide one; while a search runs it stops it
function srchGoIcon(){ const g = $('#sGo'); if (!g) return; if (g.classList.contains('wide')) g.textContent = SRCH.running ? 'עצירה' : 'חיפוש'; else g.innerHTML = ICON(SRCH.running ? 'stop' : 'search'); }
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
// a panel left open on the search shows it after a restart
if (S.side === 'search') setTimeout(() => { try { srchPaneShow(); } catch(e) {} }, 0);
