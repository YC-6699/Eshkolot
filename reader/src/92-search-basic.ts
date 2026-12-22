/* =====================================================================
   החלונית הבסיסית של החיפוש בספרים (תוכנית החיפוש, שלב 2): תיבה אחת,
   מתג "מדויק / עם תוספות", המילים כתגיות מתחת לתיבה (לחיצה על מילה
   הופכת אותה), שורת דוגמה של הצורות שיימצאו, היסטוריה בחץ למטה ושמירה
   בכוכב, כפתורי היקף מוכנים (הספר הזה ומפרשיו, התיקייה שלו, התנ"ך),
   תיקון מקלדת אנגלית ושאלה חופשית לפני החיפוש (המנוע: squery.rs),
   והצעות עם מספר תוצאות כשלא נמצא דבר.
   ===================================================================== */
const SB = { formsT: 0, formsKey: '', hist: false, rerunT: 0, typeT: 0 };

/** the additions a word that is not exact gets (the options under the box) */
function sbAdd(q: Reader.Search): { pre: boolean; plene: boolean; suf: boolean } {
  const el = (id: string) => $<HTMLInputElement>(id);
  const pre = el('#sPre'), ple = el('#sPle'), suf = el('#sSuf');
  const was = q.add || { pre: true, plene: true, suf: true };
  return { pre: pre ? pre.checked : was.pre, plene: ple ? ple.checked : was.plene, suf: suf ? suf.checked : was.suf };
}
function sbWords(text: string): string[] { return text.trim().split(/\s+/).filter(Boolean); }
/** is this word searched exactly as typed? */
function sbPlain(q: Reader.Search, w: string): boolean { return !!q.exact !== (q.flip || []).includes(w); }
/** the basic box's words, each with its additions (readSearchForm, 13-search-engine.js) */
function sbReadBasic(q: Reader.Search): void {
  const box = $<HTMLInputElement>('#sBasic');
  const words = sbWords(box ? box.value : '');
  q.add = sbAdd(q);
  const sw = $<HTMLInputElement>('#sExact'); if (sw) q.exact = !sw.checked;   // the switch is on with the additions
  q.flip = (q.flip || []).filter(w => words.includes(w));
  const add = q.add;
  q.terms = words.length ? words.map(w => sbPlain(q, w) ? { text: w, pre: false, plene: false, suf: false } : { text: w, pre: add.pre, plene: add.plene, suf: add.suf }) : [{ text: '', pre: add.pre, plene: add.plene, suf: add.suf }];
}

/** the basic form's words (spFormHtml, 57-search-pane.js): the box, the words as tags beside the switch, the
    additions, and the line of the forms that will be found — four rows, each always there at its own height */
function sbFormHtml(q: Reader.Search): string {
  const text = (q.terms || []).map(t => t.text).join(' ');
  const saved = sbSavedOf(q) >= 0;
  return `<div class="spq sbq"><button class="sbstar ${saved ? 'on' : ''}" id="sStar" title="${saved ? 'הסרה מהחיפושים השמורים' : 'שמירת החיפוש'}">${ICON('star')}</button>
      <input id="sBasic" value="${esc(text)}" placeholder="הקלידו מילים לחיפוש" autocomplete="off" spellcheck="false" aria-label="מילים לחיפוש">
      <button class="sbhist" id="sHist" title="חיפושים קודמים ושמורים (חץ למטה)">${ICON('chev')}</button>
      <button class="spgo" id="sGo" title="חיפוש (Enter)">${SRCH.running ? ICON('stop') : ICON('search')}</button></div>
    <div class="sbrow"><div class="sbtags" id="sTags"></div>
      <label class="sbsw" title="מדויק: כל מילה בדיוק כפי שהוקלדה. עם תוספות: גם עם אותיות שימוש, בכתיב מלא וחסר ועם סיומות">
        <span>מדויק</span><input type="checkbox" role="switch" id="sExact" ${q.exact ? '' : 'checked'}><span>עם תוספות</span></label></div>
    ${sbAddHtml(q)}
    <div class="sbex" id="sEx"></div>`;
}
/** which additions "עם תוספות" means, right under its switch (the owner's wish: together with it). The row is always
    there; while every word is exact the additions do nothing, so they rest, dimmed (`sbTags`). */
function sbAddHtml(q: Reader.Search): string {
  const a = q.add || { pre: true, plene: true, suf: true };
  const chk = (id: string, on: boolean, t: string, tip: string) => `<label class="spchk" title="${esc(tip)}"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}>${esc(t)}</label>`;
  return `<div class="sbadd${q.exact ? ' off' : ''}" id="sAdd">${chk('sPre', a.pre !== false, 'אותיות שימוש', 'גם עם ו, ה, ב, כ, ל, מ, ש בתחילת המילה')}${chk('sPle', a.plene !== false, 'מלא וחסר', 'כתיב מלא וחסר')}${chk('sSuf', a.suf !== false, 'סיומות', 'גם עם סיומות')}</div>`;
}
/** the scope row: where to search (67-search-pick.js) and the ready buttons — always the same three, the two that are
    about the open book resting while no book is open */
function sbScopeHtml(q: Reader.Search): string {
  const f = sbBook();
  const dir = f ? f.dirs[f.dirs.length - 1] : '';
  const btn = (k: string, name: string, tip: string, off: boolean) => `<button class="sbscope ${q.scope === k ? 'on' : ''}" data-scope="${k}" title="${esc(tip)}" ${off ? 'disabled' : ''}>${esc(name)}</button>`;
  const label = q.scope ? 'איפה לחפש: ' + (q.scopeName || '') : searchPickLabel(q);
  return `<div class="spline sppick"><button class="spsmall" id="sCats" title="${esc(label)}. לחיצה: בחירת הספרים והמאגרים לחיפוש">${ICON('library')}<span>${esc(label.replace(/^איפה לחפש: /, ''))}</span>${ICON('chev')}</button>
    ${btn('book', 'הספר', f ? `רק ב"${f.title}" ובמפרשים שלו` : 'רק בספר הפתוח ובמפרשים שלו (כשספר פתוח)', !f)}${btn('folder', 'התיקייה', f && dir ? `רק בתיקייה "${dir}"` : 'רק בתיקייה של הספר הפתוח (כשספר פתוח)', !f || !dir)}${btn('tanakh', 'תנ"ך', 'רק בתנ"ך, והתוצאות כרשימת פסוקים (קונקורדנציה)', false)}</div>`;
}
/** the book the scope buttons are about: the one open in the tab shown */
function sbBook(): Reader.Book | null {
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  return f && f.supported ? f : null;
}
function sbScope(q: Reader.Search, k: string): void {
  if (q.scope === k) { q.scope = null; delete q.pick; q.scopeName = ''; return; }
  const f = sbBook();
  let list: Reader.Book[] = [];
  if (k === 'book' && f) { list = [f]; for (const x of childMetas(f)) if (x) list.push(x); q.scopeName = `${f.title} ומפרשיו`; }
  else if (k === 'folder' && f) { const d = f.dirs.join('/') + '/'; list = LIB.files.filter(x => x.supported && (x.dirs.join('/') + '/').startsWith(d)); q.scopeName = `התיקייה ${f.dirs[f.dirs.length - 1] || ''}`; }
  else if (k === 'tanakh') {
    for (const n of TANAKH) { const id = LIB.keyMap.get(norm(n)); const b = id != null ? LIB.files[id] : null; if (b) list.push(b); }
    q.scopeName = 'תנ"ך';
  }
  if (!list.length) { toast('לא נמצאו ספרים לחיפוש הזה'); return; }
  q.scope = k; q.sets = []; q.cats = null;
  q.pick = { inc: [...new Set(list.map(b => b.path))] };
}

/** a change of how the words are searched (the switch, a tag, the additions, an option) searches again at once, so
    the results never belong to the form as it was before (the search before gives way, 13-search-engine.js) */
function sbRerun(): void {
  const q = SRCH.q; if (!q || q.mode === 'par') return;
  if (S.srchLive === false && !SRCH.running && !SRCH.stat) return;   // (without the search while typing: only when results are shown)
  if (srWhere() === 'tab' && !parseHash().sres) return;   // (the results' tab is opened only by a search the user asked for)
  clearTimeout(SB.rerunT); clearTimeout(SB.typeT);
  SB.rerunT = window.setTimeout(() => { void runCorpusSearch({ typing: true }); }, 0);
}
/** a search the user asked for (Enter, the button) is the one that runs: the search of the typing, still waiting
    its moment, is dropped (13-search-engine.js) */
function sbTypedStop(): void { clearTimeout(SB.typeT); clearTimeout(SB.rerunT); }
/** the words are searched while they are typed (the setting, on by default): a moment after the last key, from two
    letters on. The results on the screen stay until the new ones are whole. */
function sbTyped(): void {
  if (S.srchLive === false) return;
  // results in a tab of their own: typing never takes the user from the book before them to that tab — while the
  // tab is the one shown its results follow the typing, else the search waits for Enter
  if (srWhere() === 'tab' && !parseHash().sres) return;
  clearTimeout(SB.typeT);
  SB.typeT = window.setTimeout(() => {
    readSearchFormSafe();
    const q = SRCH.q; if (!q) return;
    const text = q.mode === 'adv' ? (q.adv || '') : (q.terms || []).map(t => t.text).join('');
    if (text.replace(/[^\u05D0-\u05EAa-zA-Z0-9]/g, '').length < 2) return;
    void runCorpusSearch({ typing: true, keys: true });
  }, 110);
}
function sbWire(box: HTMLElement): void {
  const inp = $<HTMLInputElement>('#sBasic', box); if (!inp) return;
  // the form is drawn for a search not made yet: it is this one
  const q: Reader.Search = SRCH.q || (SRCH.q = { mode: 'basic', terms: [], dist: 5 });
  sbReadBasic(q);
  inp.addEventListener('input', () => { sbReadBasic(q); sbTags(); sbHistClose(); sbTyped(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && !$('#sbHistPop')) { e.preventDefault(); sbHistOpen(); }
    else if (e.key === 'Escape' && $('#sbHistPop')) { e.stopPropagation(); sbHistClose(); }
  });
  const ex = $<HTMLInputElement>('#sExact', box);
  if (ex) ex.onchange = () => { q.exact = !ex.checked; q.flip = []; sbReadBasic(q); sbTags(); sbRerun(); };
  $$<HTMLInputElement>('#sAdd input', box).forEach(c => c.addEventListener('change', () => { q.add = sbAdd(q); sbReadBasic(q); sbTags(); sbRerun(); }));
  const st = $<HTMLButtonElement>('#sStar', box); if (st) st.onclick = () => sbStar();
  const hi = $<HTMLButtonElement>('#sHist', box); if (hi) hi.onclick = () => { $('#sbHistPop') ? sbHistClose() : sbHistOpen(); };
  sbScopeWire(box);
  SB.formsKey = '';   // (the form was drawn anew: its line of forms is empty)
  sbTags();
}
/** the scope row's buttons */
function sbScopeWire(box: HTMLElement): void {
  $$<HTMLButtonElement>('[data-scope]', box).forEach(b => b.onclick = () => { readSearchForm(); const k = b.dataset.scope; if (k && SRCH.q) sbScope(SRCH.q, k); sbScopeRefresh(); sbRerun(); });
}
/** the scope row drawn again for the book shown now (the panel stays drawn while the user moves between books) */
function sbScopeRefresh(): void {
  const row = $('#srchPane .sppick'); const q = SRCH.q; if (!row || !q) return;
  const t = document.createElement('div'); t.innerHTML = sbScopeHtml(q);
  const n = t.firstElementChild; if (!(n instanceof HTMLElement)) return;
  row.replaceWith(n);
  const c = $<HTMLButtonElement>('#sCats', n); if (c) c.onclick = () => openCatPicker();
  sbScopeWire(n);
}
window.addEventListener('hashchange', () => sbScopeRefresh());

/** the additions rest (dimmed, not to be clicked) while no word is searched with them */
function sbAddRest(rest: boolean): void {
  const ad = $('#sAdd'); if (!ad) return;
  ad.classList.toggle('off', rest);
  $$<HTMLInputElement>('input', ad).forEach(i => { i.disabled = rest; });
}
/** the words as tags under the box (a click turns that word the other way), and the forms they find */
function sbTags(): void {
  const host = $('#sTags'), exl = $('#sEx'); const q = SRCH.q;
  if (!host || !exl || !q || (q.mode || 'basic') !== 'basic') return;
  const terms = (q.terms || []).filter(t => t.text.trim());
  // the syntax (95-search-adv.ts): the words are searched as the marks say, so the tags and the additions say nothing
  const sx = terms.map(t => t.text).join(' ');
  if (advIsSyntax(sx)) {
    host.innerHTML = ''; SB.formsKey = ''; clearTimeout(SB.formsT);
    sbAddRest(true);
    exl.title = 'נכתב בתחביר החיפוש: כל מילה נמצאת כפי שהסימנים שלה אומרים';
    exl.innerHTML = `<span class="sbexh">בתחביר, לפי הסימנים.</span> <a id="sAdvFull">החלון המתקדם</a>`;
    const a = $('#sAdvFull', exl); if (a) a.onclick = () => advOpen(sx);
    return;
  }
  // the additions count while some word is searched with them (the switch on, or a word flipped to them)
  sbAddRest(!terms.some(t => !sbPlain(q, t.text)) && !!q.exact);
  host.innerHTML = terms.map(t => { const plain = sbPlain(q, t.text); return `<button class="sbtag ${plain ? 'exact' : ''}" data-w="${esc(t.text)}" title="${plain ? 'בדיוק כפי שהוקלדה. לחיצה: גם עם תוספות' : 'עם תוספות. לחיצה: בדיוק כפי שהוקלדה'}">${esc(t.text)}</button>`; }).join('');
  // (a click on a tag leaves the cursor in the box, and never scrolls the row of tags)
  $$<HTMLButtonElement>('.sbtag', host).forEach(b => { b.onmousedown = e => e.preventDefault(); });
  $$<HTMLButtonElement>('.sbtag', host).forEach(b => b.onclick = () => {
    const w = b.dataset.w || ''; const fl = new Set(q.flip || []);
    fl.has(w) ? fl.delete(w) : fl.add(w); q.flip = [...fl];
    sbReadBasic(q); sbTags(); sbRerun();
  });
  // the forms: asked of the engine when the words rest a moment
  const key = JSON.stringify(terms);
  if (key === SB.formsKey) return;
  SB.formsKey = key;
  clearTimeout(SB.formsT);
  if (!terms.length) { exl.innerHTML = ''; exl.title = ''; return; }
  SB.formsT = window.setTimeout(async () => {
    let forms: string[][] = [];
    try { forms = await DESK.call('search_forms', { terms }); } catch(e) { forms = []; }
    if (SB.formsKey !== key) return;
    const parts = terms.map((t, i) => ({ w: t.text, f: forms[i] || [] })).filter(x => x.f.length);
    exl.innerHTML = parts.length ? `<span class="sbexh">ימצא גם:</span> ${parts.map(x => `<span class="sbexw">${x.f.map(esc).join(', ')}</span>`).join('<span class="sbexsep">·</span>')}` : (terms.length ? '<span class="sbexh">רק המילים כפי שהוקלדו</span>' : '');
    exl.title = parts.length ? 'ימצא גם: ' + parts.map(x => x.f.join(', ')).join(' · ') : '';
  }, 180);
}

/* ---- before the search: the English keyboard, and a question made into words ---- */
/** runCorpusSearch (13-search-engine.js) asks this first; true = the box was changed and the words are searched so */
async function sbPrep(q: Reader.Search): Promise<void> {
  SRCH.prep = null;
  if ((q.mode || 'basic') !== 'basic' || q.asTyped) { q.asTyped = false; return; }
  const text = (q.terms || []).map(t => t.text).join(' ').trim();
  if (!text || advIsSyntax(text)) return;   // the syntax is searched as it is written (95-search-adv.ts)
  let p: Engine.SearchPrep;
  try { p = await DESK.call('search_prep', { text }); } catch(e) { return; }
  if (p.text === text) return;
  SRCH.prep = { text: p.text, keyboard: p.keyboard, question: p.question, dropped: p.dropped };
  const box = $<HTMLInputElement>('#sBasic'); if (box) box.value = p.text;
  if (box) sbReadBasic(q);
  else { const add = q.add || { pre: true, plene: true, suf: true }; q.terms = sbWords(p.text).map(w => sbPlain(q, w) ? { text: w } : Object.assign({ text: w }, add)); }
  sbTags();
}
/** the line over the results that says what was searched instead of what was typed */
function sbPrepNote(): string {
  const p = SRCH.prep; if (!p) return '';
  const was = p.keyboard ? `הוקלד במקלדת אנגלית: <bdi>${esc(p.keyboard)}</bdi>` : `השאלה הפכה לחיפוש, בלי: ${p.dropped.map(esc).join(', ')}`;
  return `<div class="sbnote">חיפשתי <b>${esc(p.text)}</b> (${was}). <a id="sAsTyped">לחפש כפי שהוקלד</a></div>`;
}
function sbPrepWire(): void {
  const a = $('#sAsTyped'); const p = SRCH.prep; if (!a || !p) return;
  a.onclick = () => {
    const box = $<HTMLInputElement>('#sBasic'); const q = SRCH.q; if (!box || !q) return;
    box.value = p.keyboard || [...p.dropped, p.text].join(' ');
    if (!p.keyboard) { // the question's words back in their places: what was typed is kept as it was
      const h = (S.srchHist || [])[0]; const t = h && h.terms ? h.terms.map(x => x.text).join(' ') : '';
      if (t && sbWords(t).length >= sbWords(box.value).length) box.value = t;
    }
    readSearchForm(); q.asTyped = true; runCorpusSearch();
  };
}

/* ---- history and saved searches ---- */
function sbLabel(q: Reader.Search): string {
  if (q.mode === 'par') return 'מקבילות: ' + (q.par || '').trim().split(/\s+/).slice(0, 8).join(' ') + '…';
  if (q.mode === 'adv') return q.adv || '';
  return (q.terms || []).map(t => t.text).filter(Boolean).join(' ');
}
function sbSame(a: Reader.Search, b: Reader.Search): boolean { return sbLabel(a) === sbLabel(b) && (a.mode || 'basic') === (b.mode || 'basic'); }
/** a search that was run goes to the top of the list (30 kept) */
function sbHistAdd(q: Reader.Search): void {
  if (!sbLabel(q)) return;
  const copy: Reader.Search = JSON.parse(JSON.stringify(q));
  copy.asTyped = false;
  S.srchHist = [copy].concat((S.srchHist || []).filter(x => !sbSame(x, q))).slice(0, 30);
  save();
}
function sbSavedOf(q: Reader.Search): number { return (S.srchSaved || []).findIndex(x => sbSame(x.q, q)); }
function sbStar(): void {
  readSearchForm(); const q = SRCH.q; if (!q || !sbLabel(q)) { toast('אין מה לשמור: הקלידו מילים'); return; }
  const list = (S.srchSaved || []).slice(); const i = sbSavedOf(q);
  if (i >= 0) list.splice(i, 1); else list.unshift({ name: sbLabel(q), q: JSON.parse(JSON.stringify(q)) });
  S.srchSaved = list; save();
  const st = $('#sStar'); if (st) { st.classList.toggle('on', i < 0); st.title = i < 0 ? 'הסרה מהחיפושים השמורים' : 'שמירת החיפוש'; }
  toast(i < 0 ? 'החיפוש נשמר' : 'החיפוש הוסר מהשמורים');
}
function sbHistOpen(): void {
  sbHistClose();
  const wrap = $('.sbq'); if (!wrap) return;
  const saved = S.srchSaved || [], hist = (S.srchHist || []).filter(h => !saved.some(s => sbSame(s.q, h)));
  const row = (q: Reader.Search, i: string, star: boolean) => `<button class="sbhit" data-h="${i}">${star ? ICON('star') : ICON('clock')}<span>${esc(sbLabel(q))}</span></button>`;
  const pop = document.createElement('div'); pop.id = 'sbHistPop'; pop.className = 'sbpop'; pop.setAttribute('role', 'listbox');
  pop.innerHTML = (saved.length ? `<div class="sbph">שמורים</div>${saved.map((s, i) => row(s.q, 's' + i, true)).join('')}` : '')
    + (hist.length ? `<div class="sbph">אחרונים</div>${hist.slice(0, 15).map((h, i) => row(h, 'h' + i, false)).join('')}` : '')
    + (!saved.length && !hist.length ? '<div class="sbph">עוד אין חיפושים קודמים</div>' : '');
  wrap.appendChild(pop);
  $$<HTMLButtonElement>('.sbhit', pop).forEach(b => b.onclick = () => {
    const k = b.dataset.h || ''; const n = +k.slice(1);
    const s = k[0] === 's' ? saved[n] : undefined; const q = s ? s.q : hist[n];
    if (!q) return;
    sbHistClose();
    SRCH.q = JSON.parse(JSON.stringify(q)); renderSearchPage(true);
  });
  const close = (ev: MouseEvent) => { const t = ev.target instanceof Node ? ev.target : null; if (!pop.contains(t) && !(t instanceof Element && t.closest('#sHist'))) sbHistClose(); };
  SB.hist = true;
  setTimeout(() => document.addEventListener('mousedown', close, { capture: true, once: true }), 0);
}
function sbHistClose(): void { const p = $('#sbHistPop'); if (p) p.remove(); SB.hist = false; }

/* ---- nothing found: other searches, each with how many it finds ---- */
async function sbSuggest(q: Reader.Search, skip: string[], only: string[] | null): Promise<void> {
  const main = $('#sMain'); if (!main || !q || q.mode === 'par' || q.mode === 'adv' || q.eq) return;
  const terms = (q.terms || []).filter(t => t.text.trim());
  if (!terms.length) return;
  const base: Engine.SearchQuery = { mode: q.mode || 'basic', terms: terms.map(t => ({ text: t.text, pre: !!t.pre, plene: !!t.plene, suf: !!t.suf })), not: q.not || '', dist: q.dist || 0, order: !!q.order, notes: !!q.notes, par: '' };
  const tries: { name: string; q: Engine.SearchQuery; apply: () => void }[] = [];
  if (terms.some(t => !t.pre || !t.plene || !t.suf)) tries.push({ name: 'כל המילים עם תוספות', q: Object.assign({}, base, { terms: base.terms.map(t => Object.assign({}, t, { pre: true, plene: true, suf: true })) }), apply: () => { q.exact = false; q.flip = []; } });
  if (terms.length > 1) {
    if ((q.dist || 0) < 20) tries.push({ name: 'המילים רחוקות יותר זו מזו (עד 20 מילים)', q: Object.assign({}, base, { dist: 20, order: false }), apply: () => { q.dist = 20; q.order = false; } });
    terms.forEach((t, i) => tries.push({ name: `בלי המילה "${t.text}"`, q: Object.assign({}, base, { terms: base.terms.filter((_, j) => j !== i) }), apply: () => { q.terms = (q.terms || []).filter(x => x.text !== t.text); } }));
  }
  if (terms.length >= 6) tries.push({ name: 'כחיפוש מקבילות (ציטוטים של הקטע)', q: Object.assign({}, base, { mode: 'par', terms: [], par: terms.map(t => t.text).join(' ') }), apply: () => { q.mode = 'par'; q.par = terms.map(t => t.text).join(' '); } });
  if (!tries.length) return;
  main.innerHTML = `<div class="sbsug"><div class="sbsugh">אפשר לנסות:</div><div id="sSug"><span class="setmuted">בודק…</span></div></div>`;
  const out: string[] = [];
  const found: { t: typeof tries[number]; n: number; more: boolean }[] = [];
  for (const t of tries.slice(0, 6)) {
    let n = 0, more = false;
    try {
      // the index counts a search of words by itself, at once; parallels (and packs whose index is of the format
      // before) are tried for a moment
      let old = t.q.mode === 'par';
      if (!old) { const h = await DESK.call('corpus_hits', Object.assign({ q: t.q, skip }, only ? { only } : {})); n = h.error ? 0 : h.total; old = h.legacy; }
      if (old) {
        const page = await DESK.call('corpus_find', Object.assign({ q: t.q, from: 0, limit: 1000, ms: 900, skip }, only ? { only } : {}));
        const k = page.results ? page.results.length : 0; n += k; more = !page.done || k >= 1000;
      }
    } catch(e) { n = 0; }
    if (SRCH.q !== q || SRCH.running) return;
    if (n) found.push({ t, n, more });
  }
  found.sort((a, b) => b.n - a.n);
  for (const [i, x] of found.entries()) out.push(`<button class="sbsugit" data-sug="${i}">${esc(x.t.name)} <small>(${x.more ? 'לפחות ' : ''}${x.n.toLocaleString()} תוצאות)</small></button>`);
  const box = $('#sSug'); if (!box) return;
  box.innerHTML = out.join('') || '<span class="setmuted">גם בשינויים האלה לא נמצא דבר. אולי כדאי לבחור ספרים אחרים ב"איפה לחפש".</span>';
  $$<HTMLButtonElement>('[data-sug]', box).forEach(b => b.onclick = () => {
    const x = found[+(b.dataset.sug || 0)]; if (!x) return;
    x.t.apply(); SRCH.q = q; renderSearchPage(true);
  });
}
