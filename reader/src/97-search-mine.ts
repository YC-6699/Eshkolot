/* The user's own in the search (the search plan, stage 6; Bar-Ilan's way, which the owner chose):
   - families of words: forms saved under a name (`S.srchFams`), written `<name>` in the syntax — any one of them,
     with the word's marks like any word —, made from the forms window or by hand;
   - saved searches (`S.srchSaved`, the star) written `{name}`: the saved line goes into the line in its place;
   - the forms window (צורות): every form each word of the search was found in, with how many times, from the
     results found; the forms ticked are searched again, or saved as a family;
   - the books found saved as a personal מאגר (`S.libSets`), to search in them again;
   - in the advanced window a page of all of them (שמורים, משפחות, אחרונים): run, put into the line, rename, delete.
   The syntax itself is the engine's (`ssyntax.rs`: `Known`); this part only keeps the lists and draws them. */

/** the families as kept: a name and its forms, only lists of words (kept data may be of another kind) */
function mineFams(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const f: unknown = S.srchFams;
  if (f && typeof f === 'object') {
    for (const [k, v] of Object.entries(f)) {
      if (Array.isArray(v)) { const forms = v.filter((x): x is string => typeof x === 'string' && !!x.trim()); if (forms.length) out[k] = forms; }
    }
  }
  return out;
}
/** a search as a line of the syntax: the line typed, or the basic box's words with their additions written as marks */
function mineLine(q: Reader.Search): string {
  if (q.mode === 'adv') return q.adv || '';
  if (q.mode === 'par') return '';
  const ws = (q.terms || []).filter(t => t.text.trim()).map(t => (t.pre ? '#' : '') + (t.plene ? '!' : '') + t.text.trim() + (t.suf ? '#' : ''));
  return ws.join(' ') + (ws.length > 1 ? ` {${q.dist || 5}}` : '');
}
/** what `<name>` and `{name}` stand for, for the engine */
function mineKnown(): { fams: Record<string, string[]>; saved: Record<string, string> } {
  const saved: Record<string, string> = {};
  for (const s of S.srchSaved || []) { const l = s && s.q ? mineLine(s.q) : ''; if (s && s.name && l) saved[s.name] = l; }
  return { fams: mineFams(), saved };
}
/** a name for `<…>` / `{…}`: no brackets inside it, not a number (`{5}` is a distance) */
function mineName(n: string): string { return n.replace(/[<>{}[\]()]/g, '').replace(/\s+/g, ' ').trim(); }

/* ---- the books found, as a personal מאגר ---- */
async function mineSaveBooks(): Promise<void> {
  const paths: string[] = [];
  for (const g of srGroups()) for (const b of g.books) paths.push(b.f.path);
  if (!paths.length) { toast('אין ספרים בתוצאות'); return; }
  const q = SRCH.q; const label = q ? sbLabel(q) : '';
  const name = mineName((await okPrompt(`${paths.length.toLocaleString()} הספרים שנמצאו יישמרו כמאגר אישי, ואפשר יהיה לחפש רק בהם ("איפה לחפש") או להציג אותם בספרייה.`, 'תוצאות: ' + label, { title: 'שמירת הספרים כמאגר', ok: 'שמירה' })) || '');
  if (!name) return;
  const s: Reader.LibSet = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, items: paths };
  S.libSets = (S.libSets || []).concat([s]);
  luCommit(false);
  toast(`נשמר המאגר "${name}" (${paths.length.toLocaleString()} ספרים)`);
}

/* ---- the forms window ---- */
/** a form a word was found in: `g` = 1 when it is only another form of the word's root (the smart search), `on` = wanted */
/** `ab`: another wording of the word from the abbreviations dictionary (1 an abbreviation's reading, 2 the
    abbreviation of the words), `sure`: how sure the dictionary is of it (3 sure … 1 doubtful) */
type MineForm = { form: string; n: number; on: boolean; g: number; ab?: 1 | 2; sure?: number };
const MINE: { el: HTMLElement | null; words: { term: string; forms: MineForm[] }[] } = { el: null, words: [] };
/** the letters of a form, without niqqud, cantillation or quotes, for counting */
function mineBare(w: string): string { return w.replace(/[\u0591-\u05C7"'׳״]/g, '').trim(); }
/** every form each word of the search was found in: the index's own count over ALL the results, and for the results
    that were read line by line, by their words (a hit holds its words in the order of the search's words) */
function mineCount(): { term: string; forms: MineForm[] }[] {
  const q = SRCH.q; if (!q) return [];
  const terms = q.eq ? q.eq.terms.map(t => t.text.replace(/\|/g, '/')) : sbSought(q).filter(t => t.text.trim()).map(t => t.text);
  const maps = terms.map(() => new Map<string, { n: number; g: number }>());
  const add = (i: number, form: string, n: number, g: number) => {
    const m = maps[i]; if (!m || !form) return;
    const was = m.get(form);
    if (was) { was.n += n; was.g = Math.max(was.g, g); } else m.set(form, { n, g });
  };
  const L = SRCH.live;
  if (L) L.forms.forEach((fs, i) => { for (const f of fs) add(i, sbAsRead(mineBare(f.w)), f.n, f.g); });
  for (const g of SRCH.groups ? SRCH.groups.values() : []) for (const [id, arr] of g) {
    const f = LIB.files[id]; if (L && f && L.books.has(f.path)) continue;
    for (const r of arr) (r.words || []).forEach((w, i) => add(i, mineBare(w), 1, 2));
  }
  // the forms the user took out of a smart search are found no more: they are listed, unticked, to be taken back
  const less = sbSmart(q) ? q.less || {} : {};
  return terms.map((term, i) => {
    const forms: MineForm[] = [...(maps[i] || new Map<string, { n: number; g: number }>()).entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], 'he')).slice(0, 300).map(([form, x]) => ({ form, n: x.n, on: true, g: x.g }));
    // ראשי תיבות: the other wordings the dictionary knows for the word, those searched first; one that is not
    // searched is listed unticked, to be chosen
    const ab: MineForm[] = (L && sbSmart(q) ? L.abbr : []).filter(a => a.at === i).map(a => ({ form: a.form, n: a.lines, on: a.on, g: 2, ab: a.short ? 2 : 1, sure: a.grade }));
    ab.sort((a, b) => +b.on - +a.on || b.n - a.n);
    for (const form of less[term] || []) if (!forms.some(f => f.form === form) && !ab.some(f => f.form === form)) forms.push({ form, n: 0, on: false, g: 0 });
    return { term, forms: [...ab, ...forms] };
  });
}
function mineFormsOpen(): void {
  mineFormsClose();
  const q = SRCH.q; if (!q || q.mode === 'par') return;
  MINE.words = mineCount();
  const bg = document.createElement('div'); bg.className = 'updwin-bg advbg';
  bg.innerHTML = `<div class="updwin advwin minewin" role="dialog" aria-modal="true" aria-label="הצורות שנמצאו"><button class="updx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button>
    <div class="advhead"><h2>הצורות שנמצאו</h2><p>כל צורה שבה נמצאה כל מילה, ומספר הפעמים, מתוך ${(SRCH.total || 0).toLocaleString()} התוצאות שנמצאו. מסמנים את הצורות הרצויות ומחפשים שוב רק בהן, או שומרים אותן כמשפחה ‎<שם>‎ לחיפושים הבאים.</p></div>
    <div class="minecols" id="mineCols"></div>
    <div class="advfoot"><span class="grow"></span><button class="advgo" id="mineGo">${ICON('search')}חיפוש רק בצורות שסומנו</button></div></div>`;
  bg.addEventListener('mousedown', e => { if (e.target === bg) mineFormsClose(); });
  document.body.appendChild(bg); MINE.el = bg;
  need(bg.querySelector<HTMLButtonElement>('.updx'), 'the close button').onclick = () => mineFormsClose();
  need($<HTMLButtonElement>('#mineGo', bg), '#mineGo').onclick = () => { mineFormsRun(); };
  mineFormsDraw();
}
function mineFormsClose(): void { if (MINE.el) MINE.el.remove(); MINE.el = null; }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && MINE.el) { e.stopPropagation(); e.preventDefault(); mineFormsClose(); } }, true);
function mineFormsDraw(): void {
  const host = MINE.el ? $('#mineCols', MINE.el) : null; if (!host) return;
  host.innerHTML = MINE.words.map((w, i) => {
    const on = w.forms.filter(f => f.on).length;
    return `<section class="minecol"><h3>${esc(w.term)}</h3>
      <div class="minebar"><button class="spsmall" data-all="${i}">${on === w.forms.length ? 'ביטול הכל' : 'סימון הכל'}</button>${w.forms.some(f => f.g === 1) ? `<button class="spsmall" data-noroot="${i}" title="ביטול הסימון של הצורות שנמצאו רק לפי השורש של המילה">בלי צורות השורש</button>` : ''}<button class="spsmall" data-fam="${i}" ${on ? '' : 'disabled'}>${ICON('star')}שמירה כמשפחה</button></div>
      <div class="minelist">${w.forms.length ? w.forms.map((f, k) => `<label class="mineform"><input type="checkbox" data-w="${i}" data-k="${k}" ${f.on ? 'checked' : ''}><span>${esc(f.form)}</span>${f.g === 1 ? '<small class="mineroot" title="נמצאה לפי השורש של המילה, לא כנטייה שלה">שורש</small>' : ''}${f.ab ? `<small class="mineroot" title="${f.ab === 1 ? 'פענוח של ראשי התיבות, מתוך מילון ראשי התיבות' : 'ראשי התיבות של המילים, מתוך מילון ראשי התיבות'}${f.sure === 3 ? '' : '. הפענוח אינו ודאי: הוא מחופש רק אם מסמנים אותו'}">${f.ab === 1 ? 'פענוח' : 'ר״ת'}${f.sure === 3 ? '' : ' מסופק'}</small>` : ''}<small>${f.n ? f.n.toLocaleString() : f.ab ? (f.on ? '0' : '') : 'הוסרה'}</small></label>`).join('') : '<div class="setmuted">לא נמצאו צורות</div>'}</div></section>`;
  }).join('');
  $$<HTMLInputElement>('input[data-w]', host).forEach(c => c.onchange = () => {
    const f = MINE.words[+(c.dataset.w || 0)]?.forms[+(c.dataset.k || 0)]; if (f) f.on = c.checked; mineFormsDraw();
  });
  $$<HTMLButtonElement>('[data-all]', host).forEach(b => b.onclick = () => {
    const w = MINE.words[+(b.dataset.all || 0)]; if (!w) return;
    const to = !w.forms.every(f => f.on); w.forms.forEach(f => { f.on = to; }); mineFormsDraw();
  });
  $$<HTMLButtonElement>('[data-noroot]', host).forEach(b => b.onclick = () => {
    const w = MINE.words[+(b.dataset.noroot || 0)]; if (!w) return;
    w.forms.forEach(f => { if (f.g === 1) f.on = false; }); mineFormsDraw();
  });
  $$<HTMLButtonElement>('[data-fam]', host).forEach(b => b.onclick = () => { mineFamFrom(+(b.dataset.fam || 0)); });
}
async function mineFamFrom(i: number): Promise<void> {
  const w = MINE.words[i]; if (!w) return;
  const forms = w.forms.filter(f => f.on).map(f => f.form); if (!forms.length) return;
  const name = mineName((await okPrompt(`${forms.length} הצורות שסומנו יישמרו כמשפחה. בחיפוש כותבים את שמה בסוגריים משולשים, למשל ‎<${w.term}>‎, ונמצאת כל אחת מהן.`, mineBare(w.term.split('/')[0] || ''), { title: 'משפחת מילים', ok: 'שמירה' })) || '');
  if (!name) return;
  if (/^\d+$/.test(name)) { toast('שם של משפחה אינו יכול להיות מספר'); return; }
  S.srchFams = Object.assign(mineFams(), { [name]: forms }); save();
  toast(`נשמרה המשפחה <${name}>`);
}
/** the search again, each word only in the forms ticked (a word whose forms are all ticked stays as it was) */
async function mineFormsRun(): Promise<void> {
  const q = SRCH.q; if (!q) return;
  // the smart search stays what it is: the forms unticked are taken out of each word's forms (`less`), the rest —
  // and what it would find beyond the forms listed — stay
  if (sbSmart(q)) {
    const less: Record<string, string[]> = {};
    const open: Record<string, string[]> = {};
    for (const w of MINE.words) {
      const off = w.forms.filter(f => !f.on).map(f => f.form); if (off.length) less[w.term] = off;
      const on = w.forms.filter(f => f.ab && f.on).map(f => f.form); if (on.length) open[w.term] = on;
    }
    q.less = less; q.open = open;
    mineFormsClose();
    S.lastSearch = q; save();
    renderSearchPage(true);
    return;
  }
  const known = mineKnown();
  let p: Engine.SearchParsed;
  try { p = await DESK.call('search_parse', Object.assign({ text: mineLine(q) }, known)); } catch(e) { return; }
  const pos = p.words.filter(w => !w.neg);
  MINE.words.forEach((w, i) => {
    const word = pos[i]; if (!word || w.forms.every(f => f.on)) return;
    const on = w.forms.filter(f => f.on).map(f => f.form); if (!on.length) return;
    Object.assign(word, { w: on.join('/'), pre: false, suf: false, plene: false, approx: false });
  });
  let wr: Engine.SearchWritten;
  try { wr = await DESK.call('search_write', { words: p.words, range: p.range, within: p.within, fams: known.fams }); } catch(e) { return; }
  mineFormsClose();
  const nq: Reader.Search = Object.assign({}, q, { mode: 'adv', adv: wr.text, eq: wr.q, terms: wr.q.terms.map(t => ({ text: t.text })) });
  SRCH.q = nq; S.lastSearch = nq; save();
  renderSearchPage(true);
}

/* ---- the buttons over the results (srStat, 93-search-results.ts) ---- */
/** the forms button of the results' head: always there, resting while there are no results (or for parallels) */
function mineResultsBtns(off: boolean): string {
  const q = SRCH.q; const par = !!q && q.mode === 'par';
  return `<button class="spsmall" id="srForms" ${off || par ? 'disabled' : ''} title="כל צורה שבה נמצאה כל מילה, עם מספר הפעמים: חיפוש רק בחלק מהן, או שמירתן כמשפחה">צורות</button>`;
}
/** in the head of the list of the books found */
function mineBooksBtn(): string {
  return `<button class="spsmall" id="srBooksSet" title="הספרים שנמצאו נשמרים כמאגר אישי, כדי לחפש שוב רק בהם">${ICON('star')}שמירה כמאגר</button>`;
}
function mineResultsWire(): void {
  const f = $<HTMLButtonElement>('#srForms'); if (f) f.onclick = () => mineFormsOpen();
  const b = $<HTMLButtonElement>('#srBooksSet'); if (b) b.onclick = () => { mineSaveBooks(); };
}

/* ---- the advanced window's page "שלי": saved searches, families, recent searches ---- */
/** put `<name>` / `{name}` into the line where the cursor is, and read the line again */
function mineInsert(t: string): void {
  const line = $<HTMLInputElement>('#advQ'); if (!line) return;
  const a = line.selectionStart ?? line.value.length, b = line.selectionEnd ?? a;
  const pre = a > 0 && !/\s$/.test(line.value.slice(0, a)) ? ' ' : '';
  line.setRangeText(pre + t + ' ', a, b, 'end');
  line.dispatchEvent(new Event('input'));
  line.focus();
}
function mineAdvHtml(): string {
  const saved = S.srchSaved || [], fams = mineFams(), hist = (S.srchHist || []).filter(h => !saved.some(s => sbSame(s.q, h))).slice(0, 12);
  const btn = (k: string, i: string | number, t: string, tip: string) => `<button class="spsmall" data-m${k}="${esc(String(i))}" title="${esc(tip)}">${t}</button>`;
  return `<div class="minepage">
    <section><h3>חיפושים שמורים</h3>
      ${saved.length ? saved.map((s, i) => `<div class="minerow"><b>${esc(s.name)}</b><code dir="rtl">${esc(mineLine(s.q))}</code><span class="minebtns">${btn('ins', i, '{ }', 'הכנסה לשורה: {' + s.name + '}')}${btn('run', i, 'חיפוש', 'חיפוש עכשיו')}${btn('ren', i, 'שם', 'שינוי השם')}${btn('del', i, ICON('close'), 'מחיקה')}</span></div>`).join('') : '<div class="setmuted">עוד אין. שומרים בכפתור למטה, או בכוכב שליד התיבה.</div>'}
      <button class="spsmall" id="mineSaveQ">${ICON('star')}שמירת החיפוש שבשורה</button></section>
    <section><h3>משפחות מילים</h3>
      ${Object.keys(fams).length ? Object.entries(fams).map(([n, f]) => `<div class="minerow"><b>&lt;${esc(n)}&gt;</b><span class="mineforms">${esc(f.join(' / '))}</span><span class="minebtns">${btn('fins', n, '&lt; &gt;', 'הכנסה לשורה: <' + n + '>')}${btn('fed', n, 'עריכה', 'עריכת הצורות')}${btn('fdel', n, ICON('close'), 'מחיקה')}</span></div>`).join('') : '<div class="setmuted">עוד אין. בוחרים צורות בחלון "צורות" שמעל התוצאות, או יוצרים כאן.</div>'}
      <button class="spsmall" id="mineNewFam">${ICON('plus')}משפחה חדשה</button></section>
    <section><h3>חיפושים אחרונים</h3>
      ${hist.length ? hist.map((h, i) => `<div class="minerow"><code dir="rtl">${esc(mineLine(h) || sbLabel(h))}</code><span class="minebtns">${btn('hput', i, 'לשורה', 'העתקה לשורה')}</span></div>`).join('') : '<div class="setmuted">עוד אין.</div>'}</section></div>`;
}
function mineAdvDraw(): void {
  const host = $('#advMine'); if (!host) return;
  host.innerHTML = mineAdvHtml();
  const saved = S.srchSaved || [];
  const hist = (S.srchHist || []).filter(h => !saved.some(s => sbSame(s.q, h))).slice(0, 12);
  const on = (sel: string, f: (v: string) => void) => $$<HTMLButtonElement>(sel, host).forEach(b => b.onclick = () => f(b.getAttribute(sel.slice(1, -1)) || ''));
  on('[data-mins]', v => { const s = saved[+v]; if (s) mineInsert('{' + s.name + '}'); });
  on('[data-mrun]', v => { const s = saved[+v]; if (!s) return; advClose(); SRCH.q = JSON.parse(JSON.stringify(s.q)); renderSearchPage(true); });
  on('[data-mren]', async v => {
    const s = saved[+v]; if (!s) return;
    const n = mineName((await okPrompt('השם החדש (בחיפוש: {שם})', s.name, { title: 'שינוי שם', ok: 'שמירה' })) || '');
    if (!n || /^\d+$/.test(n)) return;
    s.name = n; S.srchSaved = saved.slice(); save(); mineAdvDraw();
  });
  on('[data-mdel]', async v => {
    const s = saved[+v]; if (!s || !(await okConfirm(`למחוק את החיפוש השמור "${s.name}"?`))) return;
    S.srchSaved = saved.filter(x => x !== s); save(); mineAdvDraw();
  });
  on('[data-mfins]', v => mineInsert('<' + v + '>'));
  on('[data-mfed]', async v => {
    const f = mineFams()[v]; if (!f) return;
    const t = await okPrompt(`הצורות של <${v}>, ברווח ביניהן`, f.join(' '), { title: 'עריכת משפחה', ok: 'שמירה' }); if (t == null) return;
    const forms = t.split(/[\s/,]+/).filter(Boolean);
    const all = mineFams(); if (forms.length) all[v] = forms; else delete all[v];
    S.srchFams = all; save(); mineAdvDraw(); mineReparse();
  });
  on('[data-mfdel]', async v => {
    if (!(await okConfirm(`למחוק את המשפחה <${v}>?`))) return;
    const all = mineFams(); delete all[v]; S.srchFams = all; save(); mineAdvDraw(); mineReparse();
  });
  on('[data-mhput]', v => { const h = hist[+v]; const line = $<HTMLInputElement>('#advQ'); if (!h || !line) return; line.value = mineLine(h) || sbLabel(h); line.dispatchEvent(new Event('input')); line.focus(); });
  const sq = $<HTMLButtonElement>('#mineSaveQ', host);
  if (sq) sq.onclick = async () => {
    const line = $<HTMLInputElement>('#advQ'); const text = line ? line.value.trim() : '';
    if (!text) { toast('השורה ריקה'); return; }
    const n = mineName((await okPrompt('שם לחיפוש (בחיפוש אחר כותבים {שם} והוא נכנס במקומו)', text.replace(/[<>{}[\]()#!=+:-]/g, ' ').replace(/\s+/g, ' ').trim(), { title: 'שמירת חיפוש', ok: 'שמירה' })) || '');
    if (!n || /^\d+$/.test(n)) return;
    const one: Reader.SavedSearch = { name: n, q: { mode: 'adv', adv: text } };
    S.srchSaved = [one].concat((S.srchSaved || []).filter(x => x.name !== n)); save(); mineAdvDraw();
  };
  const nf = $<HTMLButtonElement>('#mineNewFam', host);
  if (nf) nf.onclick = async () => {
    const n = mineName((await okPrompt('שם המשפחה (בחיפוש: <שם>)', '', { title: 'משפחה חדשה', ok: 'הלאה' })) || '');
    if (!n || /^\d+$/.test(n)) return;
    const t = await okPrompt(`הצורות של <${n}>, ברווח ביניהן`, '', { title: 'משפחה חדשה', ok: 'שמירה' }); if (!t) return;
    const forms = t.split(/[\s/,]+/).filter(Boolean); if (!forms.length) return;
    S.srchFams = Object.assign(mineFams(), { [n]: forms }); save(); mineAdvDraw(); mineReparse();
  };
}
/** a family changed: the line is read again, so its words and notes say what it now means */
function mineReparse(): void { const line = $<HTMLInputElement>('#advQ'); if (line) line.dispatchEvent(new Event('input')); }
