/* =====================================================================
   החיפוש המתקדם (תוכנית החיפוש, שלב 4; החלטת ידידיה: תחביר בר אילן
   עם ארבע תוספות, בלי בחירה בהגדרות). חיפוש אחד בשלוש צורות שתמיד
   שוות זו לזו: שורת התחביר, רשימת המילים עם האפשרויות של כל אחת,
   וטבלה. החלון לא קורא ולא כותב את התחביר בעצמו: המנוע נותן את המילים
   של שורה (search_parse) ואת השורה של מילים (search_write), ושניהם
   נותנים את החיפוש שירוץ (ssyntax.rs). אותו תחביר עובד גם בתיבה
   הבסיסית ובשורה הצרה של "מתקדם" בחלונית.
   נפתח בלחיצה כפולה על "חיפוש" בשורה העליונה, או בכפתור "החלון המלא".
   ===================================================================== */
/** a search in the syntax's terms (the engine's `Syntax`, ssyntax.rs) */
type AdvSx = { words: Engine.SearchWord[]; range: string; within: number };
const ADV: {
  el: HTMLElement | null;
  sx: AdvSx;
  text: string;
  q: Engine.SearchQuery | null;
  notes: string[];
  gen: number;
  t: number;
  /** where to search, as chosen in the window: the search takes it when it runs, a window closed leaves all as it was */
  where: Reader.Search;
  /** the window shows the passage (מקבילות, 95-search-par.ts), not the words */
  par: boolean;
} = { el: null, sx: { words: [], range: '', within: 0 }, text: '', q: null, notes: [], gen: 0, t: 0, where: {}, par: false };

/** a text that uses the syntax: marks before or after a word, patterns, distances, a range before the words */
function advIsSyntax(text: string): boolean {
  return /(^|\s)[-#!=+](?=[^\s\d])|[^\s#]#(\s|$)|[*~[\]{}()<]|\?[א-ת]|^\s*(משפט|פסקה|שורה|מסמך|\d+):/.test(text);
}
/** a new word of the list or the table, with the options the settings give a new word */
function advWord(w: string): Engine.SearchWord {
  return { w, pre: S.srchAdvPre === true, suf: S.srchAdvSuf === true, plene: S.srchAdvPlene === true, approx: false, neg: false, lo: 1, hi: 1 };
}

/* ---- the engine reads and writes the line ---- */
async function advParse(text: string): Promise<boolean> {
  const gen = ++ADV.gen;
  let p: Engine.SearchParsed;
  try { p = await DESK.call('search_parse', Object.assign({ text }, mineKnown())); } catch(e) { return false; }
  if (gen !== ADV.gen) return false;
  ADV.sx = { words: p.words, range: p.range, within: p.within };
  ADV.text = p.text; ADV.q = p.q; ADV.notes = p.notes;
  return true;
}
async function advWrite(): Promise<void> {
  const gen = ++ADV.gen;
  let p: Engine.SearchWritten;
  try { p = await DESK.call('search_write', Object.assign({ fams: mineFams() }, ADV.sx)); } catch(e) { return; }
  if (gen !== ADV.gen) return;
  ADV.text = p.text; ADV.q = p.q; ADV.notes = [];
  const box = $<HTMLInputElement>('#advQ'); if (box) box.value = p.text;
  advNotes();
}
/** after a change in the list or the table: the line is written again a moment later */
function advChanged(): void { clearTimeout(ADV.t); ADV.t = window.setTimeout(() => { advWrite(); }, 120); }

/** what runCorpusSearch searches when the search is in the syntax: the engine's search of the line, and the words
    for the history and the marks. false = nothing to search (the reason is on the status line). */
async function advPrepare(q: Reader.Search): Promise<boolean> {
  // a search of the older form "מתקדם" (its words and their options, no line) runs as it was made
  if (q.mode === 'adv' && q.adv == null) { delete q.eq; return true; }
  const text = q.mode === 'adv' ? (q.adv || '') : (q.terms || []).map(t => t.text).join(' ');
  if (q.mode !== 'adv' && !advIsSyntax(text)) { delete q.eq; return true; }
  let p: Engine.SearchParsed;
  try { p = await DESK.call('search_parse', Object.assign({ text }, mineKnown())); } catch(e) { delete q.eq; return true; }
  const stat = $('#sStat');
  if (!p.q.terms.length) { if (stat) stat.textContent = p.notes[0] || 'לא הוקלדו מילים'; return false; }
  q.eq = p.q;
  if (q.mode === 'adv') { q.adv = p.text; q.terms = p.words.filter(w => !w.neg).map(w => ({ text: w.w })); }
  if (p.notes.length) toast(p.notes.join(' · '), 5000);
  return true;
}

/* ---- the narrow line in the side panel (the mode "מתקדם", searchViewHtml of 57-search-pane.js) ---- */
const ADV_SIGNS = '<span class="sbexh">הסימנים: " " ביטוי · * ? תבנית · (א/ב) · -בלי</span>';
function advPaneHtml(q: Reader.Search): string {
  return `<div class="spq sbq advq"><input id="sAdvQ" value="${esc(q.adv || '')}" placeholder="למשל: #נר [1:3] חנוכה#" autocomplete="off" spellcheck="false" aria-label="חיפוש בתחביר">
      <button class="spgo" id="sGo" title="חיפוש (Enter)">${SRCH.running ? ICON('stop') : ICON('search')}</button></div>
    <div class="advpn" id="sAdvNote">${ADV_SIGNS}</div>
    ${parRowHtml(false)}`;
}
function advPaneWire(box: HTMLElement): void {
  const inp = $<HTMLInputElement>('#sAdvQ', box); if (!inp) return;
  const note = async () => {
    const v = inp.value.trim(); const n = $('#sAdvNote', box); if (!n) return;
    if (!v) { n.innerHTML = ADV_SIGNS; return; }
    if (await advParse(v)) { if (ADV.notes[0]) n.textContent = ADV.notes[0]; else n.innerHTML = ADV_SIGNS; }
  };
  inp.addEventListener('input', () => { clearTimeout(ADV.t); ADV.t = window.setTimeout(note, 250); sbTyped(); });
  const o = $<HTMLButtonElement>('#sAdvOpen', box); if (o) o.onclick = () => advOpen(inp.value);
}
/** readSearchForm (13-search-engine.js), the mode "מתקדם": the line */
function advReadForm(q: Reader.Search): void {
  const inp = $<HTMLInputElement>('#sAdvQ'); if (inp) q.adv = inp.value.trim();
}

/* ---- the window ---- */
function advOpen(text?: string): void {
  if (ADV.el) { advClose(); }
  const q = SRCH.q;
  ADV.where = Object.assign({}, q || {});
  const start = text != null ? text : q ? (q.mode === 'adv' || q.mode === 'par' ? q.adv || '' : (q.terms || []).map(t => t.text).join(' ')) : '';
  const bg = document.createElement('div'); bg.className = 'updwin-bg advbg';
  bg.innerHTML = `<div class="updwin advwin" role="dialog" aria-modal="true" aria-label="חיפוש מתקדם"><button class="updx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button>
    <div class="advhead"><h2>חיפוש מתקדם</h2>${parKindHtml(false)}<p class="advsay">כותבים בשורה בתחביר של בר אילן, או בוחרים לכל מילה את האפשרויות שלה ברשימה או בטבלה. שלושתן אותו חיפוש.</p></div>
    <div class="advbody"><div class="advwordsw">
    <div class="advline"><input id="advQ" value="${esc(start)}" placeholder="למשל: #נר [1:3] חנוכה#" autocomplete="off" spellcheck="false" aria-label="החיפוש בתחביר">
      <button class="advhelpb advmineb" id="advMineB" title="חיפושים שמורים, משפחות מילים וחיפושים אחרונים" aria-expanded="false">${ICON('star')}</button>
      <button class="advhelpb" id="advHelpB" title="סימני התחביר" aria-expanded="false">?</button></div>
    <div class="advnotes" id="advNotes" role="status"></div>
    <div class="advhelp" id="advHelp" hidden>${advHelpHtml()}</div>
    <div class="advmine" id="advMine" hidden></div>
    <div class="advbar"><div class="advseg" role="tablist">${[['list', 'רשימה'], ['table', 'טבלה']].map(([k, n]) => `<button data-advv="${k}" role="tab">${n}</button>`).join('')}</div>
      <div class="advrange" role="radiogroup" aria-label="איפה המילים">
        <label><input type="radio" name="advR" value="">במרחקים שבין המילים</label>
        <label><input type="radio" name="advR" value="sent">באותו משפט</label>
        <label><input type="radio" name="advR" value="line">באותה פסקה</label>
        <label><input type="radio" name="advR" value="within">כולן בתוך <input type="number" id="advWithin" min="1" max="99" value="5"> מילים, בכל סדר</label></div></div>
    <div class="advwords" id="advWords"></div></div>${parWinHtml(q)}</div>
    <div class="advfoot"><label class="spchk"><input type="checkbox" id="advNotesToo" ${q && q.notes ? 'checked' : ''}>גם בהערות השוליים</label>
      <div class="advscope"><span>איפה לחפש:</span><div id="advWhere"></div></div><button class="advgo" id="advGo">${ICON('search')}חיפוש</button></div></div>`;
  bg.addEventListener('mousedown', e => { if (e.target === bg) advClose(); });
  document.body.appendChild(bg); ADV.el = bg;
  need(bg.querySelector<HTMLButtonElement>('.updx'), 'the close button').onclick = () => advClose();
  const line = need($<HTMLInputElement>('#advQ', bg), '#advQ');
  line.addEventListener('input', () => { clearTimeout(ADV.t); ADV.t = window.setTimeout(async () => { if (await advParse(line.value)) { advWords(); advRangeShow(); advNotes(); } }, 200); });
  line.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); advRun(); } });
  const hb = need($<HTMLButtonElement>('#advHelpB', bg), '#advHelpB');
  hb.onclick = () => { const h = need($('#advHelp', bg), '#advHelp'); h.hidden = !h.hidden; hb.setAttribute('aria-expanded', String(!h.hidden)); };
  const mb = need($<HTMLButtonElement>('#advMineB', bg), '#advMineB');
  mb.onclick = () => { const h = need($('#advMine', bg), '#advMine'); h.hidden = !h.hidden; mb.setAttribute('aria-expanded', String(!h.hidden)); if (!h.hidden) mineAdvDraw(); };
  $$<HTMLButtonElement>('[data-advv]', bg).forEach(b => b.onclick = () => { S.srchAdvView = b.dataset.advv === 'table' ? 'table' : 'list'; save(); advWords(); });
  $$<HTMLInputElement>('input[name=advR]', bg).forEach(r => r.onchange = () => advRangeSet());
  const wi = need($<HTMLInputElement>('#advWithin', bg), '#advWithin');
  wi.addEventListener('input', () => { const r = $<HTMLInputElement>('input[name=advR][value=within]', bg); if (r) r.checked = true; advRangeSet(); });
  need($<HTMLButtonElement>('#advGo', bg), '#advGo').onclick = () => advRun();
  $$<HTMLButtonElement>('[data-advk]', bg).forEach(b => b.onclick = () => { if (!b.classList.contains('on')) parWinShow(b.dataset.advk === 'par'); });
  const pt = need($<HTMLTextAreaElement>('#advPar', bg), '#advPar');
  pt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void advRun(); } });
  advWhere();
  advParse(start).then(() => { advWords(); advRangeShow(); advNotes(); });
  advWords(); advRangeShow();
  line.focus(); line.setSelectionRange(line.value.length, line.value.length);
  ADV.par = false;
  if (text == null && q && q.mode === 'par') parWinShow(true);
}
/** where to search: the panel's own row (92-search-basic.ts), here about the window's choice */
function advWhere(): void {
  const host = $('#advWhere'); if (!host) return;
  host.innerHTML = sbScopeHtml(ADV.where, 'advCats');
  need($<HTMLButtonElement>('#advCats', host), '#advCats').onclick = () => openCatPicker({ q: ADV.where, done: () => { advWhere(); const line = $<HTMLElement>(ADV.par ? '#advPar' : '#advQ'); if (line) line.focus(); } });
  $$<HTMLButtonElement>('[data-scope]', host).forEach(b => b.onclick = () => { if (b.dataset.scope) sbScope(ADV.where, b.dataset.scope); advWhere(); });
}
function advClose(): void {
  if (ADV.el && $('#panelbody.pkbody')) closePanel();   // the choice of books opened from here
  clearTimeout(ADV.t);
  if (ADV.el) ADV.el.remove();
  ADV.el = null;
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !ADV.el) return;
  e.stopPropagation(); e.preventDefault();
  // the choice of books stands over the window: its list closes first, then it, and only then the window
  const drop = $('#panel.open #pkDrop');
  if (drop && !drop.hidden) drop.hidden = true;
  else if ($('#panel.open')) closePanel();
  else advClose();
}, true);

function advNotes(): void {
  const n = $('#advNotes'); if (!n) return;
  n.innerHTML = ADV.notes.map(x => `<div>${esc(x)}</div>`).join('');
}
/** the range row shows the search's range */
function advRangeShow(): void {
  const sx = ADV.sx; const k = sx.within > 0 ? 'within' : sx.range;
  $$<HTMLInputElement>('input[name=advR]').forEach(r => { r.checked = r.value === k; });
  const wi = $<HTMLInputElement>('#advWithin'); if (wi && sx.within > 0) wi.value = String(sx.within);
}
function advRangeSet(): void {
  const r = $<HTMLInputElement>('input[name=advR]:checked'); const k = r ? r.value : '';
  const wi = $<HTMLInputElement>('#advWithin');
  ADV.sx.within = k === 'within' ? Math.max(1, Math.min(99, Math.round(+(wi ? wi.value : 5) || 5))) : 0;
  ADV.sx.range = k === 'sent' || k === 'line' ? k : '';
  advWords(); advChanged();
}

/** the options of a word: [field, name, tip, its key with Alt] */
const ADV_OPTS: [keyof Engine.SearchWord & ('pre' | 'suf' | 'plene' | 'approx' | 'neg'), string, string, string][] = [
  ['pre', 'אותיות שימוש', 'גם עם ו, ה, ב, כ, ל, מ, ש בתחילת המילה (#נר)', 'KeyP'],
  ['suf', 'סיומות', 'גם עם סיומות: ים, ות, יו… (נר#)', 'KeyS'],
  ['plene', 'מלא וחסר', 'בכתיב מלא ובכתיב חסר (!אהרון)', 'KeyM'],
  ['approx', 'מקורב', 'גם באות או שתיים אחרות: טעות דפוס או סריקה (=מילה)', 'KeyA'],
  ['neg', 'לא בשורה', 'שורה שיש בה את המילה הזאת לא תימצא (-מילה)', 'KeyN'],
];

/** the words, as a list or as a table */
function advWords(): void {
  const host = $('#advWords'); if (!host) return;
  const view = S.srchAdvView === 'table' ? 'table' : 'list';
  $$<HTMLButtonElement>('[data-advv]').forEach(b => { const on = b.dataset.advv === view; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  const words = ADV.sx.words.length ? ADV.sx.words : (ADV.sx.words = [advWord('')]);
  const byGaps = !ADV.sx.range && !ADV.sx.within;
  // the positive word after this one: a distance stands between them
  const next = (i: number) => { const w = words[i]; if (!w || w.neg) return false; return words.slice(i + 1).some(x => !x.neg); };
  const gapName = (w: Engine.SearchWord) => w.lo === 1 && w.hi === 1 ? 'מיד אחריה' : w.lo >= 1 ? `${w.lo} עד ${w.hi} מילים אחריה` : w.hi <= -1 ? `${-w.hi} עד ${-w.lo} מילים לפניה` : `עד ${Math.max(-w.lo, w.hi)} מילים לפניה או אחריה`;
  const gapHtml = (w: Engine.SearchWord, i: number) => `<input type="number" class="advgap" data-i="${i}" value="${advGap(w)}" min="-99" max="99" aria-label="המרחק עד המילה הבאה" title="${esc('המילה הבאה: ' + gapName(w))}. 1 = מיד אחריה, 3 = עד 3 מילים אחריה, מספר שלילי = לפניה">`;
  const wordIn = (w: Engine.SearchWord, i: number) => `<span class="advwb"><input class="advw" data-i="${i}" value="${esc(w.w)}" placeholder="מילה ${i + 1}" autocomplete="off" spellcheck="false" aria-label="מילה ${i + 1}"><button class="advx" data-rm="${i}" tabindex="-1" title="הסרת המילה" aria-label="הסרת המילה">${ICON('close')}</button></span>`;
  const chk = (w: Engine.SearchWord, i: number, o: typeof ADV_OPTS[number], label: boolean) => `<label class="advo ${o[0] === 'neg' ? 'neg' : ''}" title="${esc(o[2])} · Alt+${o[3].slice(3)}"><input type="checkbox" data-i="${i}" data-o="${o[0]}" ${w[o[0]] ? 'checked' : ''}>${label ? o[1] : ''}</label>`;
  if (view === 'list') {
    host.innerHTML = `<div class="advlist">${words.map((w, i) => `<div class="advrow ${w.neg ? 'isneg' : ''}" data-i="${i}">
        <span class="advn">${i + 1}</span>${wordIn(w, i)}<span class="advopts">${ADV_OPTS.map(o => chk(w, i, o, true)).join('')}</span></div>
      ${byGaps && next(i) ? `<div class="advbetween">מרחק עד המילה הבאה: ${gapHtml(w, i)}<span class="advgn">${esc(gapName(w))}</span></div>` : ''}`).join('')}</div>
      <button class="spsmall advadd" id="advAdd">${ICON('plus')}מילה נוספת</button>`;
  } else {
    const col = (f: (w: Engine.SearchWord, i: number) => string) => words.map((w, i) => `<td class="${w.neg ? 'isneg' : ''}">${f(w, i)}</td>`).join('');
    host.innerHTML = `<div class="advtablew"><table class="advtable"><tbody>
      <tr><th>מילה</th>${col(wordIn)}<td class="advaddc" rowspan="${ADV_OPTS.length + 2}"><button class="spsmall advadd" id="advAdd" title="מילה נוספת">${ICON('plus')}</button></td></tr>
      ${ADV_OPTS.map(o => `<tr><th title="${esc(o[2])}">${o[1]}</th>${col((w, i) => chk(w, i, o, false))}</tr>`).join('')}
      <tr class="advgaps"><th title="עד כמה מילים מכל מילה עד המילה שאחריה">מרחק בין המילים</th>${col((w, i) => byGaps && next(i) ? gapHtml(w, i) : '')}</tr>
    </tbody></table></div>`;
  }
  advWordsWire(host);
}
function advWordsWire(host: HTMLElement): void {
  const words = ADV.sx.words;
  const at = (el: HTMLElement) => +(el.dataset.i || 0);
  $$<HTMLInputElement>('.advw', host).forEach(inp => {
    inp.addEventListener('input', () => { const w = words[at(inp)]; if (w) { w.w = inp.value.trim(); advChanged(); } });
    inp.addEventListener('keydown', e => advWordKey(e, inp));
    inp.addEventListener('paste', e => {
      const t = e.clipboardData ? e.clipboardData.getData('text') : '';
      const parts = t.trim().split(/\s+/).filter(Boolean);
      if (parts.length < 2) return;
      e.preventDefault();
      const i = at(inp); const w = words[i]; if (!w) return;
      w.w = (inp.value.slice(0, inp.selectionStart || 0) + (parts[0] || '')).trim();
      words.splice(i + 1, 0, ...parts.slice(1).map(p => advWord(p)));
      advWords(); advChanged(); advFocus(i + parts.length - 1);
    });
  });
  $$<HTMLInputElement>('input[data-o]', host).forEach(c => c.onchange = () => {
    const w = words[at(c)]; const o = c.dataset.o; if (!w || !o) return;
    advOpt(w, o, c.checked); advWords(); advChanged();
  });
  $$<HTMLInputElement>('.advgap', host).forEach(n => n.addEventListener('change', () => {
    const w = words[at(n)]; if (!w) return;
    advGapSet(w, Math.max(-99, Math.min(99, Math.round(+n.value || 1))));
    advWords(); advChanged();
  }));
  $$<HTMLButtonElement>('[data-rm]', host).forEach(b => b.onclick = () => { words.splice(+(b.dataset.rm || 0), 1); advWords(); advChanged(); });
  const add = $<HTMLButtonElement>('#advAdd', host); if (add) add.onclick = () => { words.push(advWord('')); advWords(); advFocus(words.length - 1); };
}
/** the distance to the next word in one number: up to how many words after this one; below zero = before it. (A
    distance of two ends, [2:4], is written in the line; the box shows its far end.) */
function advGap(w: Engine.SearchWord): number { return w.hi >= 1 ? Math.max(w.hi, -w.lo) : w.lo; }
function advGapSet(w: Engine.SearchWord, n: number): void {
  if (n < 0) { w.lo = n; w.hi = -1; }
  else { w.lo = w.lo < 0 && w.hi > 0 ? -n : 1; w.hi = n; }   // on either side of the word, as it was: [-3:3]
}
function advOpt(w: Engine.SearchWord, o: string, on: boolean): void {
  if (o === 'pre') w.pre = on; else if (o === 'suf') w.suf = on; else if (o === 'plene') w.plene = on; else if (o === 'approx') w.approx = on; else if (o === 'neg') w.neg = on;
}
function advFocus(i: number): void { const el = $<HTMLInputElement>(`.advw[data-i="${i}"]`); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
/** typing in a word: Space goes on to the next word (a new one after the last), Backspace in an empty word goes back
    to the one before it, Enter searches */
function advWordKey(e: KeyboardEvent, inp: HTMLInputElement): void {
  const words = ADV.sx.words; const i = +(inp.dataset.i || 0);
  if (e.key === ' ' && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    if (!inp.value.trim()) return;
    if (i === words.length - 1) { words.push(advWord('')); advWords(); }
    advFocus(i + 1);
  } else if (e.key === 'Backspace' && !inp.value && words.length > 1) {
    e.preventDefault(); words.splice(i, 1); advWords(); advChanged(); advFocus(Math.max(0, i - 1));
  } else if (e.key === 'Enter') { e.preventDefault(); advRun(); }
}
/** Alt and a letter in a word of the list or the table turns that option of the word on or off */
function advKeyOpt(field: string): void {
  const el = document.activeElement;
  if (!(el instanceof HTMLInputElement) || !el.classList.contains('advw')) return;
  const i = +(el.dataset.i || 0); const w = ADV.sx.words[i]; if (!w) return;
  const was = field === 'pre' ? w.pre : field === 'suf' ? w.suf : field === 'plene' ? w.plene : field === 'approx' ? w.approx : w.neg;
  advOpt(w, field, !was); advWords(); advChanged(); advFocus(i);
}
for (const o of ADV_OPTS) {
  KEYS.add({ id: 'adv-' + o[0], g: 'app', name: 'חיפוש מתקדם: ' + o[1], d: 'למילה שבה הסמן, ברשימה או בטבלה של החלון המתקדם', keys: ['Alt+' + o[3]], run: () => advKeyOpt(o[0]), when: () => !!ADV.el && document.activeElement instanceof HTMLInputElement && document.activeElement.classList.contains('advw'), typing: true });
}

/** the search: the line as it is now, run in the side panel or the results' tab */
async function advRun(): Promise<void> {
  if (ADV.par) { parWinRun(); return; }
  const line = $<HTMLInputElement>('#advQ');
  if (line && line.value.trim() !== ADV.text) await advParse(line.value);
  else if (!ADV.q) await advParse(ADV.text);
  const eq = ADV.q;
  if (!eq || !eq.terms.length) { ADV.notes = ADV.notes.length ? ADV.notes : ['הקלידו לפחות מילה אחת לחפש']; advNotes(); return; }
  const was = SRCH.q;
  const q: Reader.Search = Object.assign({}, was || {}, { mode: 'adv', adv: ADV.text, eq, terms: eq.terms.map(t => ({ text: t.text })) });
  advRunWith(q);
}
/** the window's search: with its notes and its places, in the panel, and the window closes */
function advRunWith(q: Reader.Search): void {
  const nt = $<HTMLInputElement>('#advNotesToo'); q.notes = !!(nt && nt.checked);
  const { pick, sets, cats, scope, scopeName } = ADV.where;
  Object.assign(q, { pick, sets, cats, scope, scopeName });
  SRCH.q = q; S.lastSearch = q; save();
  advClose();
  renderSearchPage(true);
}

function advHelpHtml(): string {
  const rows: [string, string, string][] = [
    ['נר חנוכה', 'המילים זו אחר זו, בסדר הזה', ''],
    ['#נר', 'גם עם אותיות שימוש בתחילת המילה', 'ונר, בנר, שהנר'],
    ['נר#', 'גם עם סיומות', 'נרות, נרו'],
    ['!אהרון', 'כתיב מלא וחסר', 'אהרן'],
    ['=בראשית', 'מקורב: אות או שתיים אחרות (טעויות דפוס וסריקה)', 'בראשיה'],
    ['-שבת', 'שורה שיש בה את המילה הזאת לא תימצא', ''],
    ['(עץ/אילן)', 'אחת מהמילים', ''],
    ['אירו(ס/ש)ין', 'אחת מהאותיות; @ = בלי אות: טר(י/@)פה', 'אירוסין, אירושין'],
    ['פ*ר', '* אותיות כלשהן, ? אות אחת, ~ אות אחת או כלום', ''],
    ['נר [1:4] שבת', 'המילה הבאה 1 עד 4 מילים אחרי (גם [4:1]; מספר שלילי = לפני)', ''],
    ['10: נר שבת', 'בתחילת השורה: כל מילה עד 10 מילים אחרי הקודמת', ''],
    ['נר שבת {5}', 'כולן בתוך 5 מילים, בכל סדר', ''],
    ['משפט: נר שבת', 'באותו משפט (עד נקודה או נקודתיים), בכל סדר', ''],
    ['פסקה: נר שבת', 'באותה פסקה, בכל מקום ובכל סדר', ''],
    ['#<שבט>', 'משפחת מילים ששמרתם: כל אחת מהצורות שלה (הכוכב שליד השורה)', ''],
    ['{שם} לוי', 'חיפוש שמור: השורה שלו נכנסת במקומו', ''],
  ];
  return `<table><tbody>${rows.map(r => `<tr><td><code dir="rtl">${esc(r[0])}</code></td><td>${esc(r[1])}${r[2] ? ` <span class="setmuted">(${esc(r[2])})</span>` : ''}</td></tr>`).join('')}</tbody></table>
    <p class="setmuted">אפשר לחבר סימנים: <code>#!נר#</code>. ברשימה ובטבלה: רווח עובר למילה הבאה, הדבקה של כמה מילים ממלאת כמה שדות, ו־Alt עם אות מסמן אפשרות למילה שבה הסמן: P אותיות שימוש, S סיומות, M מלא וחסר, A מקורב, N לא בשורה.</p>`;
}

SET_MORE.push(secs => {
  // a word added in the advanced window begins with what is on here
  setAt(secs, 'search/adv/מילה חדשה מתחילה עם').push(
    Object.assign(sw('srchAdvPre', 'אותיות שימוש', 'וכתב, שכתב, לכתוב…'), { kw: 'חיפוש מתקדם מילה חדשה' }),
    Object.assign(sw('srchAdvSuf', 'סיומות', 'כתבו, כתבתי, כתבנו…'), { kw: 'חיפוש מתקדם מילה חדשה' }),
    Object.assign(sw('srchAdvPlene', 'כתיב מלא וחסר', 'דוד = דויד'), { kw: 'חיפוש מתקדם מילה חדשה' }),
  );
});
