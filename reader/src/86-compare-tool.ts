/* =====================================================================
   השוואת נוסחים, the tool (the owner's decision, Dec 29 2026: a tool of its own, never a view of one book, with ways
   in from everywhere). A comparison is two TEXTS, each a part of a book of the library or words (pasted, or chosen in
   a book), shown in a tab of its own, `#cmpt=<id>`; the comparisons are kept in `S.cmpJobs`, so a tab finds its own
   again. The ways in: the tools' list (an empty comparison), the book's menu (`cmptFromBook`: this chapter against
   another edition of the book), and the menu of chosen words (`cmptFromSel`: the words are the first text, and words
   chosen afterwards anywhere the second, `cmptSelSecond`).
   Of a book with no unit named, the part taken is the one that stands against the other text: the lines linked to
   the other book's chapter row against row, else the unit of the same name, number or place.
   A comparison may have more texts (`more`, up to eight in all): all are compared with the FIRST, the main text.
   The comparing itself is the engine's (`texts_compare`, synopsis.rs: for every place the words of each text and
   their kind against the first's). Three views (`S.cmpView`): the texts in columns, one text with what differs (two
   texts: inside it; more: under each row, the words and the signs of the texts that read so) and word against word.
   Only the rows that differ (`S.cmpOnly`); niqqud, spelling, words written short ignored (`S.cmpIgnore`,
   `S.cmpPlene`, `S.cmpAbbr`); the view copied for Word (`cmptCopy`) and saved as an Excel file (`cmptExcel`).
   ===================================================================== */
const CMPT_NAME = 'השוואת נוסחים';
ICONS['compare'] = '<rect x="3" y="4" width="7.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="7.5" height="16" rx="1.5"/><path d="M5.5 9h2.5M5.5 13h2.5M16 9h2.5M16 15h2.5"/>';
ICONS['swap'] = '<path d="M7 7h13"/><path d="m16 3 4 4-4 4"/><path d="M17 17H4"/><path d="m8 13-4 4 4 4"/>';
ICONS['lines'] = '<path d="M5 6h14M5 10h14M5 14h14M5 18h8"/>';
const CMPT_KEEP = 12, CMPT_TEXT = 300000, CMPT_MAX = 8, CMPT_GAP = 6;
/** a text longer than this is kept by the engine, and the settings hold only its key (`CmpSide.tk`) */
const CMPT_INLINE = 2000;
const CMPT: { /** the books of the texts on the screen */ books: Reader.Book[]; /** all the books compared go to their next part (1) or the one before (-1); null = there is none there */ step: ((d: number) => void) | null; /** the drawing under way: a late answer of an older one is dropped */ n: number; /** the row at hand of prev / next */ at: number; /** the name of what is shown, for the print */ title: string; noPdf: boolean; /** what the comparison shown was made of, for the Excel file */ last: { args: Engine.Commands['texts_compare']['args']; names: string[] } | null } = { books: [], step: null, n: 0, at: -1, title: '', noPdf: false, last: null };

/** One text of a comparison as it is compared: its paragraphs, each with its line in the book (-1 = none). */
interface CmptText { pars: [number, string][]; name: string; f: Reader.Book | null; bk: any; ui: number; mapped: boolean }

function cmptJobs(): Reader.CmpJob[] { if (!Array.isArray(S.cmpJobs)) S.cmpJobs = []; return S.cmpJobs; }
function cmptJob(id: string | undefined): Reader.CmpJob | null { return cmptJobs().find(j => j && j.id === id) ?? null; }
/** the comparison is the newest; the oldest ones no tab shows are forgotten */
function cmptKeep(job: Reader.CmpJob): void {
  const open = new Set((S.tabs || []).map(t => t.params && t.params['cmpt']).filter(Boolean));
  const rest = cmptJobs().filter(j => j && j.id !== job.id);
  // (a comparison kept with a name stays for good, 86-compare-kept.ts)
  let n = 0;
  S.cmpJobs = [job].concat(rest.filter(j => !!j.name || open.has(j.id) || ++n < CMPT_KEEP));
  cmptTextsOut();
  save();
}
function cmptTabOf(id: string): number { return (S.tabs || []).findIndex(t => !!t.params && t.params['cmpt'] === id); }
function cmptGo(id: string): void {
  const want = { cmpt: id };
  const i = cmptTabOf(id);
  if (i >= 0) { S.tabIdx = i; save(); ST.hl = null; go(want); return; }
  if (Object.keys(parseHash()).length) openInNewTab(want); else go(want);
}
/** a new comparison, in a tab of its own */
function cmptStart(a: Reader.CmpSide | null, b: Reader.CmpSide | null): void {
  const job: Reader.CmpJob = { id: Date.now().toString(36), a, b };
  cmptKeep(job); cmptGo(job.id);
}
/** the tool's row: the comparison shown last, or an empty one */
function cmptOpen(): void {
  const last = cmptJobs().find(j => j && cmptTabOf(j.id) >= 0);
  if (last) cmptGo(last.id); else cmptStart(null, null);
}
/** the book's menu: this chapter against another edition of the book (the one compared last, else the book's own) */
function cmptFromBook(f: Reader.Book): void {
  const kept = (S.cmpWith || {})[f.path]; let g = kept ? LIB.byPath.get(kept) : undefined;
  if (!g || g.id === f.id) { const sg = cmpSuggest(f); g = sg.sure ? sg[0] : undefined; }
  cmptStart({ kind: 'book', path: f.path, u: ST.unit }, g ? { kind: 'book', path: g.path } : null);
}
/* A long text is never a part of the settings (the window's storage holds a few million letters in all, and the
   settings are written whole at every change): the engine keeps it by a key (`user_text_put`, store.rs), the side
   holds the key, and the words are asked for when the comparison is drawn. `got` = the texts this window has read or
   sent, `keys` = the keys the kept comparisons of THIS window named last: one that none of them names any more is
   told to the engine, which lets a text go only when the kept settings have not named it for sixty days (an undo, a
   backup put back or another window may name it again). */
const CMPTX: { got: Map<string, string>; keys: Set<string> } = { got: new Map(), keys: new Set() };
function cmptTextKeys(): Set<string> {
  const ks = new Set<string>();
  for (const j of cmptJobs()) for (const s of j ? cmptSides(j) : []) if (s && s.tk) ks.add(s.tk);
  return ks;
}
CMPTX.keys = cmptTextKeys();
/** before the comparisons are saved: every long text goes to the engine, and the engine hears which texts no comparison names any more */
function cmptTextsOut(): void {
  for (const j of cmptJobs()) for (const s of j ? cmptSides(j) : []) {
    if (!s || s.kind !== 'text' || typeof s.text !== 'string' || s.text.length <= CMPT_INLINE) continue;
    const text = s.text, k = 'cmp:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    CMPTX.got.set(k, text); s.tk = k; delete s.text;
    // the engine did not take it: the words go back into the side, so they are not lost with the window
    DESK.call('user_text_put', { k, v: text }).catch(e => { console.warn('compare text', e); if (s.tk === k) { delete s.tk; s.text = text; save(); } });
  }
  const now = cmptTextKeys(), gone = [...CMPTX.keys].filter(k => !now.has(k));
  CMPTX.keys = now;
  if (gone.length) { for (const k of gone) CMPTX.got.delete(k); DESK.call('user_text_del', { ks: gone }).catch(e => console.warn('compare text', e)); }
}
/** the words of a side that is a text; null = the engine no longer has them */
async function cmptWords(s: Reader.CmpSide): Promise<string | null> {
  if (typeof s.text === 'string') return s.text;
  if (!s.tk) return '';
  const k = s.tk, have = CMPTX.got.get(k);
  if (have != null) return have;
  const r = await DESK.call('user_texts', { ks: [k] }).catch(() => null);
  const t = r ? r[k] : undefined;
  if (t == null) return null;
  CMPTX.got.set(k, t);
  return t;
}
/** the words chosen now, as a text of a comparison */
function cmptSelSide(si: { text: string; cid?: number | null; i?: number | null }): Reader.CmpSide | null {
  const raw = String(window.getSelection() || '').trim() || String(si.text || '').trim();
  if (!raw) return null;
  const side: Reader.CmpSide = { kind: 'text', text: raw.slice(0, CMPT_TEXT) };
  const p = selPlace(si);
  if (p) { side.path = (si.cid != null ? LIB.files[si.cid] ?? p.f : p.f).path; side.at = p.i1; side.label = selCite(si) || p.f.title; }
  return side;
}
/** the comparison that waits for its second text */
function cmptWaiting(): Reader.CmpJob | null { const j = cmptJobs()[0]; return j && j.a && !j.b ? j : null; }
function cmptFromSel(si: { text: string }): void { const s = cmptSelSide(si); if (s) cmptStart(s, null); }
function cmptSelSecond(si: { text: string }): void {
  const s = cmptSelSide(si), j = cmptWaiting(); if (!s || !j) return;
  j.b = s; cmptKeep(j); cmptGo(j.id);
}

const cmptBook = (s: Reader.CmpSide | null): Reader.Book | null => s && s.kind === 'book' && s.path ? LIB.byPath.get(s.path) ?? null : null;
function cmptSideName(s: Reader.CmpSide | null): string {
  if (!s) return 'בחירת טקסט';
  const f = cmptBook(s);
  if (f) return cmpName(f);
  return s.label || (s.kind === 'text' ? 'טקסט שהודבק' : 'הספר לא נמצא');
}

/** the paragraphs of a side; `other` = the text it stands against, when that is a book whose part is known */
async function cmptText(s: Reader.CmpSide, other: CmptText | null): Promise<CmptText> {
  const f = cmptBook(s);
  if (!f) {
    const words = await cmptWords(s);
    const pars = String(words || '').split(/\n+/).map(x => cmpPlain(esc(x))).filter(Boolean).map((x): [number, string] => [-1, x]);
    return { pars, name: cmptSideName(s) + (words == null ? ' (הטקסט לא נמצא)' : ''), f: null, bk: null, ui: -1, mapped: false };
  }
  const c = await loadBook(f.id);
  const n = c.units.length;
  const whole = (ui: number, mapped = false, pars?: [number, string][]): CmptText => {
    const u = c.units[ui];
    return { pars: pars ?? (u ? cmpLines(c, u.start, u.end) : []), name: cmpName(f) + (u && u.title && n > 1 ? ' ' + u.title : ''), f, bk: c, ui, mapped };
  };
  if (s.u != null) return whole(Math.max(0, Math.min(n - 1, s.u)));
  const ou = other && other.bk && other.ui >= 0 ? other.bk.units[other.ui] : null;
  if (other && other.f && ou && childMetas(other.f).includes(f)) {
    // a book linked to the other one: each line of the other text gets the lines linked to its verse or passage
    const b = other.bk;
    const bl: { key: string; idx: number[] }[] = (await mapOntoReady(c, b)).get(ou.val) || [];
    const idx = [...new Set(bl.flatMap(x => x.idx))].sort((x, y) => x - y);
    const first = idx[0];
    if (first != null) {
      const by = new Map<string, number[]>(); for (const x of bl) by.set(x.key, (by.get(x.key) || []).concat(x.idx));
      const text = (l: number[]): string => l.filter(j => !c.E[j].h).map(j => cmpPlain(c.E[j].html)).filter(Boolean).join(' ');
      const pars: [number, string][] = [], used = new Set<string>();
      for (const [i] of other.pars) { const k: string | null = i >= 0 ? lineKey(b, b.E[i]) : null; const l = k && !used.has(k) ? by.get(k) || [] : []; if (k) used.add(k); pars.push([l[0] ?? -1, text(l)]); }
      const rest = text([...by].filter(([k]) => !used.has(k)).flatMap(([, l]) => l));
      // row against row only when most rows found their lines: a book tied to the other by its headings alone
      // (another edition of it) finds its part as any other book does
      const found = pars.filter(x => x[1]).length;
      if (rest) pars.push([-1, rest]);
      if (found * 2 >= other.pars.length) return whole(unitIndexOfEntry(c, first), true, pars);
    }
  }
  if (!n) return whole(-1);
  let ui = ou ? c.units.findIndex((x: any) => x.title && ou.title && norm(x.title) === norm(ou.title)) : -1;
  if (ui < 0 && ou && ou.val != null) ui = c.units.findIndex((x: any) => x.val === ou.val);
  if (ui < 0 && other && other.pars.length) {
    // no unit of that name: the place where the other text's words stand, found by the engine (synopsis.rs `locate`)
    const src = bookSrc(f);
    const at = src ? await DESK.call('text_locate', { c: Object.assign({ title: f.title }, src), text: other.pars.map(x => x[1]).join(' ').slice(0, 60000) }).catch(() => null) : null;
    if (at && at.from != null && at.to != null) return whole(unitIndexOfEntry(c, at.from), false, cmpLines(c, at.from, at.to + 1));
  }
  if (ui < 0) ui = other && other.ui >= 0 ? Math.min(other.ui, n - 1) : 0;
  return whole(ui);
}

function cmptHere(): Reader.CmpJob | null { return cmptJob(parseHash()['cmpt']); }
function cmptRedraw(): void { if (parseHash()['cmpt'] != null) cmptShow(); }
/** the texts of a comparison in their order: the first is the one all the others are compared with */
function cmptSides(j: Reader.CmpJob): (Reader.CmpSide | null)[] { return [j.a, j.b].concat(Array.isArray(j.more) ? j.more.filter(Boolean) : []); }
function cmptPut(j: Reader.CmpJob, sides: (Reader.CmpSide | null)[]): void {
  j.a = sides[0] ?? null; j.b = sides[1] ?? null;
  const more = sides.slice(2).filter((s): s is Reader.CmpSide => !!s);
  if (more.length) j.more = more.slice(0, CMPT_MAX - 2); else delete j.more;
}
const cmptKey = (i: number): string => 'abcdefgh'.charAt(i) || 'a';
const cmptIdx = (k: string | null): number => Math.max(0, 'abcdefgh'.indexOf(k || 'a'));
/** a text's short sign where there are more than two: א, ב, ג */
const cmptSig = (i: number): string => 'אבגדהוזח'.charAt(i);
function cmptSet(job: Reader.CmpJob, i: number, s: Reader.CmpSide | null): void {
  const sides = cmptSides(job); sides[Math.min(i, sides.length)] = s;
  cmptPut(job, sides);
  if (s && s.kind === 'book' && s.path) {
    S.cmpRecent = [s.path].concat((S.cmpRecent || []).filter(p => p !== s.path)).slice(0, 8);
    const o = cmptBook(job.a);
    if (o && i === 1) { S.cmpWith = S.cmpWith || {}; S.cmpWith[o.path] = s.path; }
  }
  cmptKeep(job); closePops(); cmptRedraw();
}
/** the book the library's chooser suggests editions of: the first other text that is a book */
function cmptOther(job: Reader.CmpJob, i: number): Reader.Book | null {
  for (const [k, s] of cmptSides(job).entries()) { const f = k !== i ? cmptBook(s) : null; if (f) return f; }
  return null;
}
/** where a text is chosen: a book of the library, or words written or pasted */
function cmptChooseHtml(job: Reader.CmpJob, i: number, acts = false): string {
  const sides = cmptSides(job), cur = sides[i] ?? null;
  const more = acts && cur ? `<div class="cmptacts">${i > 0 ? '<button class="pbtn" data-act="base" title="כל שאר הנוסחים יושוו אליו">קביעה כנוסח הראשי</button>' : ''}${sides.length > 2 ? '<button class="pbtn" data-act="out">הסרה מההשוואה</button>' : ''}</div>` : '';
  return `<div class="cmptch" data-k="${cmptKey(i)}">${more}<div class="mgp cmptlib">${cmpChooserHtml(cmptOther(job, i))}</div>
    <div class="cmptor">או טקסט משלכם</div>
    <textarea class="cmptta" dir="rtl" placeholder="הדביקו או כתבו כאן טקסט" aria-label="טקסט להשוואה">${cur && cur.kind === 'text' ? esc(cur.text || '') : ''}</textarea>
    <button class="pbtn cmptok">השוואה לטקסט הזה</button></div>`;
}
function cmptChooseWire(el: Element, job: Reader.CmpJob): void {
  const box = el.matches('.cmptch') ? el : need($('.cmptch', el), 'the chooser');
  const i = cmptIdx(box.getAttribute('data-k'));
  cmpChooserWire(need($('.cmptlib', box), 'the list'), cmptOther(job, i), g => cmptSet(job, i, { kind: 'book', path: g.path }));
  const ta = need($('.cmptta', box), 'the text box') as HTMLTextAreaElement;
  const cur = cmptSides(job)[i] ?? null;
  // a long text is the engine's: it comes into the box a moment later
  if (cur && cur.kind === 'text' && cur.tk) void cmptWords(cur).then(t => { if (t && !ta.value) ta.value = t; });
  need($('.cmptok', box), 'the button').addEventListener('click', () => {
    const t = ta.value.trim(); if (!t) { ta.focus(); return; }
    cmptSet(job, i, { kind: 'text', text: t.slice(0, CMPT_TEXT), label: 'טקסט שהודבק' });
  });
  $$('[data-act]', box).forEach(b => b.addEventListener('click', () => {
    const sides = cmptSides(job), s = sides.splice(i, 1)[0] ?? null;
    if (b.getAttribute('data-act') === 'base') sides.unshift(s);
    cmptPut(job, sides); cmptKeep(job); closePops(); cmptRedraw();
  }));
}
/** the view chosen: the texts in columns, one text with the differences in it, or word against word */
function cmptView(): 'two' | 'one' | 'words' { return S.cmpView === 'one' || S.cmpView === 'words' ? S.cmpView : 'two'; }

/** the tool's page, in its tab */
function cmptShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  const view = need($('#view'), 'the view');
  // a long text an older version kept inside the settings moves to the engine
  if (cmptJobs().some(j => !!j && cmptSides(j).some(s => !!s && typeof s.text === 'string' && s.text.length > CMPT_INLINE))) { cmptTextsOut(); save(); }
  let job = cmptHere();
  if (!job) { job = { id: String(parseHash()['cmpt'] || Date.now().toString(36)), a: null, b: null }; cmptKeep(job); }
  const J = job, n = ++CMPT.n;
  const sides = cmptSides(J), many = sides.length > 2, ready = !!(J.a && J.b);
  const v = cmptView();
  const side = (s: Reader.CmpSide | null, i: number): string => {
    const f = cmptBook(s), k = cmptKey(i);
    const what = many ? `נוסח ${cmptSig(i)}${i ? '' : ' (הנוסח הראשי)'}` : i ? 'הטקסט השני' : 'הטקסט הראשון';
    return `<span class="cmpts" data-k="${k}"><button class="mg2pick cmptpick" data-k="${k}" data-popkeep title="${what}: בחירה או החלפה">${many ? `<b class="cmpsg">${cmptSig(i)}</b>` : ICON(f ? 'book' : 'lines')}<span>${esc(cmptSideName(s))}</span><span class="car">▾</span></button><span class="cmptu" data-k="${k}"></span></span>`;
  };
  const seg = (k: string, t: string, tip: string): string => `<button data-cv="${k}" class="${v === k ? 'on' : ''}" title="${tip}">${t}</button>`;
  view.innerHTML = `<section class="cmp5 cmpt"><div class="mg2ch cmp5h">
      ${ready && sides.every(s => !!cmptBook(s)) ? `<span class="cmptgo"><button class="mg2pick" id="cmptPrevU" title="הפרק הקודם בכל הנוסחים יחד" disabled>${ICON('prev')}<span>הקודם</span></button><button class="mg2pick" id="cmptNextU" title="הפרק הבא בכל הנוסחים יחד" disabled><span>הבא</span>${ICON('next')}</button></span>` : ''}
      ${sides.map((s, i) => side(s, i) + (i === 0 && !many ? `<button class="cmpb" id="cmptSwap" title="החלפת הצדדים" ${ready ? '' : 'disabled'}>${ICON('swap')}</button>` : '')).join('')}
      ${ready && sides.length < CMPT_MAX ? `<button class="mg2pick" id="cmptAdd" data-popkeep title="נוסח נוסף להשוואה (עד ${CMPT_MAX})">${ICON('plus')}<span>נוסח נוסף</span></button>` : ''}
      <span class="grow"></span><span id="cmpN" class="cmpn"></span>
      <button class="cmpb" id="cmpPrev" title="ההבדל הקודם" disabled>${ICON('prev')}</button><button class="cmpb" id="cmpNext" title="ההבדל הבא" disabled>${ICON('next')}</button>
      <span class="cmpseg">${seg('two', 'טורים', 'הנוסחים זה לצד זה, שורה מול שורה')}${seg('one', many ? 'נוסח ושינויים' : 'טקסט אחד', many ? 'הנוסח הראשי, ותחת כל שורה מה שונה בשאר הנוסחים' : 'טקסט אחד, וההבדלים בתוכו')}${seg('words', 'מילה מול מילה', 'כל מילה תחת המילה שכנגדה, בכל הנוסחים')}</span>
      <button class="mg2pick" id="cmpOpt" data-popkeep title="מה להשוות">אפשרויות<span class="car">▾</span></button>
      <button class="mg2pick" id="cmptMore" data-popkeep title="העתקה, שמירה והדפסה" ${ready ? '' : 'disabled'}>עוד<span class="car">▾</span></button>
      <button class="mg2pick" id="cmptKept" data-popkeep title="ההשוואות ששמרתם, ושמירת ההשוואה הזאת בשם">${ICON('star')}<span>שמורות</span><span class="car">▾</span></button>
      <button class="cmpb" id="cmptNew" title="השוואה חדשה">${ICON('plus')}</button>
    </div><div class="cmp5b" id="cmpBody"></div><div class="cmp5f" id="cmptFoot"></div></section>`;
  // the tab is named by its texts, which change while it is open
  setTimeout(() => { syncTab(); const t = (S.tabs || [])[S.tabIdx], name = cmptTitle(); if (t && t.params && t.params['cmpt'] === J.id && t.title !== name) { t.title = name; drawTabs(); } }, 0);
  $$('.cmptpick', view).forEach(x => x.addEventListener('click', e => {
    e.stopPropagation();
    const p = popAt(x, cmptChooseHtml(J, cmptIdx(x.getAttribute('data-k')), true), 'mgpop cmppop cmptpop');
    cmptChooseWire(p, J);
  }));
  const add = $('#cmptAdd');
  if (add) add.addEventListener('click', e => { e.stopPropagation(); cmptChooseWire(popAt(add, cmptChooseHtml(J, cmptSides(J).length), 'mgpop cmppop cmptpop'), J); });
  const swap = $('#cmptSwap');
  if (swap) swap.addEventListener('click', () => { [J.a, J.b] = [J.b, J.a]; cmptKeep(J); cmptRedraw(); });
  need($('#cmptNew'), 'new').addEventListener('click', () => cmptStart(null, null));
  const kept = need($('#cmptKept'), 'kept');
  kept.addEventListener('click', e => { e.stopPropagation(); cmptKeptWire(popAt(kept, cmptKeptHtml(J), 'mgpop cmppop cmpkpop'), J); });
  $$('[data-cv]', view).forEach(x => x.addEventListener('click', () => { const k = x.getAttribute('data-cv'); S.cmpView = k === 'one' || k === 'words' ? k : 'two'; save(); cmptRedraw(); }));
  need($('#cmpOpt'), 'options').addEventListener('click', e => {
    e.stopPropagation();
    const o: ['cmpIgnore' | 'cmpPlene' | 'cmpAbbr' | 'cmpOnly', string, boolean][] = [['cmpIgnore', 'התעלמות מניקוד ופיסוק', S.cmpIgnore !== false], ['cmpPlene', 'התעלמות מכתיב מלא וחסר', !!S.cmpPlene], ['cmpAbbr', 'התעלמות מקיצורים וראשי תיבות', !!S.cmpAbbr], ['cmpOnly', 'רק השורות השונות', !!S.cmpOnly]];
    const p = popAt(need($('#cmpOpt'), 'options'), o.map(([k, t, on]) => `<label class="mglk"><input type="checkbox" data-o="${k}" ${on ? 'checked' : ''}>${t}</label>`).join(''), 'mglookpop');
    $$('input[data-o]', p).forEach((c, i) => c.addEventListener('change', () => { const k = o[i]; if (k) { S[k[0]] = (c as HTMLInputElement).checked; save(); cmptRedraw(); } }));
  });
  const more = need($('#cmptMore'), 'more');
  more.addEventListener('click', e => {
    e.stopPropagation();
    const p = popAt(more, `<div class="grmenu"><button data-a="copy">${ICON('clip')} העתקת התצוגה (לוורד)</button><button data-a="xlsx">${ICON('download')} שמירה כקובץ Excel</button><button data-a="print">${ICON('printer')} הדפסה</button></div>`, 'mglookpop');
    $$('[data-a]', p).forEach(b => b.addEventListener('click', () => { closePops(); const a = b.getAttribute('data-a'); if (a === 'copy') void cmptCopy(); else if (a === 'xlsx') void cmptExcel(); else printCompare(); }));
  });
  const body = need($('#cmpBody'), 'the body');
  CMPT.title = CMPT_NAME; CMPT.noPdf = false; CMPT.books = []; CMPT.at = -1; CMPT.last = null; CMPT.step = null;
  if (!J.a || !J.b) {
    // a text is still to be chosen: the chooser stands in the page itself
    const i = J.a ? 1 : 0;
    const wait = J.a && J.a.kind === 'text' && J.a.path ? '<div class="cmptnote">אפשר גם לסמן קטע בכל ספר, וללחוץ עליו בלחצן הימני: "השוואה לקטע שסימנתי".</div>' : '';
    body.innerHTML = `<div class="cmpempty"><div>${J.a ? 'מול איזה טקסט להשוות את ' + esc(cmptSideName(J.a)) + '?' : 'בחרו את הטקסט הראשון: ספר מהספרייה, או טקסט שתדביקו.'}</div>${wait}<div class="cmpin cmptin">${cmptChooseHtml(J, i)}</div>${!J.a && cmptKept().length ? `<div class="cmptkept"><div class="cmptor">או אחת מההשוואות השמורות</div>${cmptKeptHtml(null)}</div>` : ''}</div>`;
    cmptChooseWire(need($('.cmptin', body), 'the chooser'), J);
    const kl = $('.cmptkept', body); if (kl) cmptKeptWire(kl, null);
    return;
  }
  body.innerHTML = '<div class="loading">משווה…</div>';
  void cmptFill(J, n).catch(err => { if (n === CMPT.n) body.innerHTML = `<div class="cmpno">ההשוואה נכשלה: ${esc(String(err && err.message || err))}</div>`; });
}

/** a word as it is drawn, by its kind against the first text's word */
function cmptWord(w: string, k: number): string {
  const x = esc(w);
  return k === 1 ? `<span class="cmpm">${x}</span>` : k === 2 ? `<span class="cmpo">${x}</span>` : k === 4 ? `<ins>${x}</ins>` : x;
}
/** the places of a row that a text lacks in a long stretch (a text that has only a part of the row): `t:i` */
function cmptGaps(cols: Engine.CmpCol[], nt: number): Set<string> {
  const out = new Set<string>();
  for (let t = 1; t < nt; t++) for (let i = 0; i < cols.length; i++) {
    if ((cols[i]?.k[t] ?? 0) !== 3) continue;
    let e = i; while ((cols[e + 1]?.k[t] ?? 0) === 3 || (cols[e + 1] && !cols[e + 1]?.w[0] && !cols[e + 1]?.w[t])) e++;
    if (e - i >= CMPT_GAP) for (let x = i; x <= e; x++) out.add(t + ':' + x);
    i = e;
  }
  return out;
}
/** a row's words of one text, as running text */
function cmptRun(cols: Engine.CmpCol[], t: number, nt: number, gaps: Set<string>): string {
  const out: string[] = [];
  let lack: string[] = [];
  const lacking = (): void => { if (lack.length) { out.push((out.length ? ' ' : '') + `<span class="cmpx" title="חסר כאן: ${esc(lack.slice(0, 12).join(' '))}${lack.length > 12 ? ' …' : ''}">${lack.length > CMPT_GAP ? '‸ …' : '‸'}</span>`); lack = []; } };
  cols.forEach((c, i) => {
    const w = c.w[t] ?? '', k = c.k[t] ?? 0;
    let h: string;
    if (t > 0) {
      if (!w) { if (k === 3 && nt > 2) lack.push(c.w[0] ?? ''); return; }
      lacking();
      h = nt === 2 && k ? `<ins${k === 1 ? ' class="m"' : ''}>${esc(w)}</ins>` : cmptWord(w, k);
    } else if (!w) return;
    else {
      // the first text's word: marked where another text reads otherwise
      const worst = Math.max(0, ...c.k.slice(1).map((x, j) => gaps.has((j + 1) + ':' + i) ? 0 : x));
      h = nt === 2 ? (worst >= 2 ? `<del>${esc(w)}</del>` : worst === 1 ? `<del class="m">${esc(w)}</del>` : esc(w)) : worst >= 2 ? `<span class="cmpv">${esc(w)}</span>` : worst === 1 ? `<span class="cmpm">${esc(w)}</span>` : esc(w);
    }
    out.push((t > 0 && c.p && c.p.includes(t) && out.length ? '<br>' : out.length ? ' ' : '') + h);
  });
  lacking();
  return out.join('');
}
/** two texts as one: the first text's words, and the other's words where they differ */
function cmptUnified(cols: Engine.CmpCol[]): string {
  const out: string[] = [];
  for (const c of cols) {
    const a = c.w[0] ?? '', b = c.w[1] ?? '', k = c.k[1] ?? 0;
    // the same word written otherwise (k 1): both forms, in a softer colour; an acronym's further words have none
    if (a) out.push(k >= 2 || (k === 1 && b) ? `<del${k === 1 ? ' class="m"' : ''}>${esc(a)}</del>` : esc(a));
    if (b && k) out.push(`<ins${k === 1 ? ' class="m"' : ''}>${esc(b)}</ins>`);
  }
  return out.join(' ');
}
/** under a row of the first text, what the other texts read otherwise: the words, and the texts that have them */
function cmptApparatus(cols: Engine.CmpCol[], nt: number, gaps: Set<string>): string {
  const out: string[] = [];
  for (let i = 0; i < cols.length; i++) {
    const at = (x: number): boolean => { const c = cols[x]; return !!c && c.k.some((k, t) => k !== 0 && !gaps.has(t + ':' + x)); };
    if (!at(i)) continue;
    let e = i; while (at(e + 1)) e++;
    const run = cols.slice(i, e + 1);
    const lemma = run.map(c => c.w[0] ?? '').filter(Boolean).join(' ');
    const by = new Map<string, number[]>();
    for (let t = 1; t < nt; t++) {
      if (run.every((c, x) => (c.k[t] ?? 0) === 0 || gaps.has(t + ':' + (i + x)))) continue;
      const r = run.map(c => c.w[t] ?? '').filter(Boolean).join(' ');
      by.set(r, (by.get(r) || []).concat(t));
    }
    const prev = cols[i - 1];
    const head = lemma ? esc(lemma) : `${esc(prev ? prev.w[0] ?? '' : '')} +`;
    out.push(`<span class="cmpae"><b>${head}]</b> ${[...by].map(([r, ts]) => `${r ? esc(r) : '<i>חסר</i>'} <span class="cmpsg">${ts.map(cmptSig).join(' ')}</span>`).join(' · ')}</span>`);
    i = e;
  }
  return out.join('');
}
/** a row word against word: tables of as many places as the width takes, a line a text */
function cmptWordsHtml(cols: Engine.CmpCol[], nt: number, room: number, heads: string[]): string {
  const len = (w: string): number => w.replace(/[\u0591-\u05c7]/g, '').length;
  const parts: Engine.CmpCol[][] = []; let cur: Engine.CmpCol[] = [], used = 0;
  for (const c of cols) {
    const need1 = Math.max(1, ...c.w.map(len)) + 1.6;
    if (cur.length && used + need1 > room) { parts.push(cur); cur = []; used = 0; }
    cur.push(c); used += need1;
  }
  if (cur.length) parts.push(cur);
  return parts.map(p => `<table class="cmpwt"><tbody>${Array.from({ length: nt }, (_, t) => `<tr class="${t ? '' : 'b'}"><th>${heads[t] ?? ''}</th>${p.map(c => { const w = c.w[t] ?? '', k = c.k[t] ?? 0; return `<td class="k${t ? k : 0}">${w ? esc(w) : k === 3 ? '<span class="cmpx">·</span>' : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`).join('');
}

/** the arrows of the parts: the book whose part leads goes to its next part, and all the others with it */
function cmptStepSet(J: Reader.CmpJob, sides: Reader.CmpSide[], T: CmptText[], anchor: number): void {
  const prev = $('#cmptPrevU') as HTMLButtonElement | null, next = $('#cmptNextU') as HTMLButtonElement | null;
  const lead = T[anchor];
  if (!prev || !next || !lead || !lead.bk || lead.ui < 0) return;
  const units: { title?: string }[] = lead.bk.units;
  const can = (d: number): boolean => lead.ui + d >= 0 && lead.ui + d < units.length;
  const step = (d: number): void => {
    if (!can(d)) return;
    cmptPut(J, sides.map((s, i) => {
      const X = T[i];
      if (i === anchor) return { ...s, u: lead.ui + d };
      if (s.u == null || !X || !X.bk) return s;
      // a part chosen by hand: the very part the leading book shows is found again by itself, another one keeps its distance
      const mine = X.bk.units[X.ui], its = units[lead.ui];
      if (mine && its && mine.title && its.title && norm(mine.title) === norm(its.title)) { const { u: _, ...rest } = s; return rest; }
      return { ...s, u: Math.max(0, Math.min(X.bk.units.length - 1, X.ui + d)) };
    }));
    cmptKeep(J); cmptRedraw(); need($('#main'), 'the page').scrollTop = 0;
  };
  CMPT.step = step;
  prev.disabled = !can(-1); next.disabled = !can(1);
  prev.onclick = () => step(-1); next.onclick = () => step(1);
}

async function cmptFill(J: Reader.CmpJob, n: number): Promise<void> {
  const sides = cmptSides(J).filter((s): s is Reader.CmpSide => !!s);
  const nt = sides.length; if (nt < 2) return;
  // the text whose part is named is read first, and every other one finds its part against it
  let anchor = sides.findIndex(s => s.kind !== 'book' || s.u != null);
  const T: CmptText[] = [];
  if (anchor < 0) { anchor = 0; T[0] = await cmptText({ ...(sides[0] as Reader.CmpSide), u: 0 }, null); }
  else T[anchor] = await cmptText(sides[anchor] as Reader.CmpSide, null);
  const first = T[anchor] as CmptText;
  for (const [i, s] of sides.entries()) if (i !== anchor) T[i] = await cmptText(s, first);
  if (n !== CMPT.n) return;
  const A = T[0] as CmptText;
  const v = cmptView(), many = nt > 2;
  // the unit of a book, to choose another by hand
  for (const [i, s] of sides.entries()) {
    const X = T[i], host = $(`.cmptu[data-k="${cmptKey(i)}"]`);
    if (!host || !X || !X.bk || X.bk.units.length < 2) continue;
    host.innerHTML = `<select title="החלק של ${esc(X.f ? cmpName(X.f) : '')} שמשווים">${X.bk.units.map((x: any, k: number) => `<option value="${k}" ${k === X.ui ? 'selected' : ''}>${esc(x.title || String(k + 1))}</option>`).join('')}</select>`;
    need($('select', host), 'the units').addEventListener('change', e => { const all = cmptSides(J); all[i] = { ...s, u: +(e.target as HTMLSelectElement).value }; cmptPut(J, all); cmptKeep(J); cmptRedraw(); });
  }
  cmptStepSet(J, sides, T, anchor);
  const args = { texts: T.map(x => x.pars.map(p => p[1])), aligned: anchor === 0 ? T.map((x, i) => i > 0 && x.mapped ? i : -1).filter(i => i > 0) : [], ignore: S.cmpIgnore !== false, plene: !!S.cmpPlene, abbr: !!S.cmpAbbr };
  const r = await DESK.call('texts_compare', args);
  if (n !== CMPT.n) return;
  CMPT.last = { args, names: T.map(x => x.name) };
  const lab = (i: number): string => { if (i < 0 || !A.bk) return ''; const k: string | null = lineKey(A.bk, A.bk.E[i]); return k && k.includes('#') && !lineAlone(A.bk, i) ? heb(+(k.split('#')[1] ?? 0)) : ''; };
  const rows = r.rows;
  // with several texts a place counts once however many of them differ there, and a long stretch a text lacks not at all
  let changes = many ? 0 : r.changes;
  const only = !!S.cmpOnly;
  const body = need($('#cmpBody'), 'the body');
  const heads = T.map((x, i) => many ? `<b class="cmpsg" title="${esc(x.name)}">${cmptSig(i)}</b>` : `<span title="${esc(x.name)}">${cmptSig(i)}</span>`);
  // word against word: as many places in a line as the page's width takes
  const fs = parseFloat(getComputedStyle(body).fontSize) || 16;
  const room = Math.max(12, ((body.clientWidth || 900) - 70) / (fs * 1.05 * 0.56));
  const table = v === 'two';
  let out = '', gap = 0;
  const flush = (): void => { if (gap) { const t = gap === 1 ? 'שורה אחת זהה' : gap + ' שורות זהות'; out += table ? `<tr class="cmpgap"><td colspan="${nt + 1}">${t}</td></tr>` : `<div class="cmpgap">${t}</div>`; gap = 0; } };
  let nd = 0;
  rows.forEach((x, j) => {
    const gaps = many ? cmptGaps(x.cols, nt) : new Set<string>();
    let same = x.same;
    if (many) { same = true; let on = false; x.cols.forEach((c, i) => { const d = c.k.some((k, t) => k !== 0 && !gaps.has(t + ':' + i)); if (d) same = false; if (d && !on) changes++; on = d; }); }
    if (!same) nd++;
    if (only && same) { gap++; return; }
    flush();
    const cls = same ? 'same' : 'diff', l = lab(A.pars[j]?.[0] ?? -1), num = l ? `<span class="n">${l}</span>` : '';
    const none = '<span class="cmpe">—</span>';
    if (v === 'two') out += `<tr class="${cls}" data-r="${j}"><td class="n">${l}</td>${T.map((_, t) => `<td class="${t ? 'b' : 'a'}">${cmptRun(x.cols, t, nt, gaps) || none}</td>`).join('')}</tr>`;
    else if (v === 'words') out += `<div class="cmpw ${cls}" data-r="${j}">${num}${cmptWordsHtml(x.cols, nt, room, heads) || none}</div>`;
    else if (!many) out += `<p class="${cls}" data-r="${j}">${num}${cmptUnified(x.cols) || none}</p>`;
    else { const ap = same ? '' : cmptApparatus(x.cols, nt, gaps); out += `<p class="${cls}" data-r="${j}">${num}${cmptRun(x.cols, 0, nt, gaps) || none}${ap ? `<span class="cmpap">${ap}</span>` : ''}</p>`; }
  });
  flush();
  if (T.every(x => !x.pars.length)) out = '';
  const th = (i: number): string => { const X = T[i] as CmptText, s = sides[i] as Reader.CmpSide, sg = many ? `<b class="cmpsg">${cmptSig(i)}</b> ` : ''; return sg + (X.f || s.path ? `<button class="mg2lnk" data-open="${i}" title="פתיחת המקום בספר">${esc(X.name)}</button>` : esc(X.name)); };
  body.innerHTML = !out ? '<div class="cmpno">אין טקסט להשוואה.</div>'
    : table ? `<table class="cmp5t${many ? ' many' : ''}" style="--n:${nt}"><thead><tr><th></th>${T.map((_, i) => `<th>${th(i)}</th>`).join('')}</tr></thead><tbody>${out}</tbody></table>`
      : `<div class="cmp5u${v === 'words' ? ' cmp5w' : ''}">${out}</div>`;
  $$('[data-open]', body).forEach(x => x.addEventListener('click', () => {
    const i = +(x.getAttribute('data-open') ?? 0), X = T[i], s = sides[i];
    if (X && X.f) openInNewTab({ p: X.f.path, u: Math.max(0, X.ui) });
    else if (s && s.path && LIB.byPath.get(s.path)) openInNewTab(s.at != null ? { p: s.path, l: s.at } : { p: s.path });
  }));
  const cnt = need($('#cmpN'), 'the count');
  cnt.textContent = !rows.length ? '' : nd ? `${changes === 1 ? 'הבדל אחד' : changes + ' הבדלים'} ${nd === 1 ? 'בשורה אחת' : 'ב־' + nd + ' שורות'} מתוך ${rows.length}` : 'אין הבדלים';
  const pct = (t: number): string => `${Math.round((r.alike[t] ?? 0) / 10)}%`;
  const B = T[1] as CmptText;
  const key = many
    ? T.map((x, i) => `<span><b class="cmpsg">${cmptSig(i)}</b> ${esc(x.name)}${i ? `, ${pct(i)} מהמילים כבנוסח הראשי` : ' (הנוסח הראשי)'}</span>`).join('') + '<span><span class="cmpo">נוסח אחר</span> <ins>תוספת</ins> <span class="cmpx">‸</span> חסר</span>'
    : `<span><del>מחוק</del> רק ב${esc(A.name)}</span><span><ins>מודגש</ins> רק ב${esc(B.name)}</span><span>${pct(1)} מהמילים זהות</span>`;
  need($('#cmptFoot'), 'the foot').innerHTML = `${key}${rows.some(x => x.cols.some(c => c.k.includes(1))) ? (many ? '<span><span class="cmpm">קו דק</span> אותה מילה בכתיב אחר</span>' : '<span><ins class="m">צבע רך</ins> אותה מילה בכתיב אחר</span>') : ''}${S.cmpIgnore !== false ? '<span>בלי ניקוד ופיסוק</span>' : ''}${S.cmpPlene ? '<span>בלי הבדלי כתיב מלא וחסר</span>' : ''}${S.cmpAbbr ? '<span>בלי קיצורים וראשי תיבות</span>' : ''}`;
  CMPT.title = many ? `${A.name} מול ${nt - 1} נוסחים` : `${A.name} מול ${B.name}`;
  CMPT.noPdf = T.some(x => !!(x.f && bookNoExport(x.f)));
  CMPT.books = T.flatMap(x => x.f ?? []);
  const prev = need($('#cmpPrev'), 'prev') as HTMLButtonElement, next = need($('#cmpNext'), 'next') as HTMLButtonElement;
  prev.disabled = next.disabled = !nd;
  const step = (d: number): void => {
    const ds = $$('#cmpBody .diff'); if (!ds.length) return;
    CMPT.at = CMPT.at < 0 ? (d > 0 ? 0 : ds.length - 1) : (CMPT.at + d + ds.length) % ds.length;
    ds.forEach((x, k) => x.classList.toggle('cur', k === CMPT.at));
    ds[CMPT.at]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    cnt.textContent = `השורה השונה ${CMPT.at + 1} מתוך ${ds.length}`;
  };
  prev.onclick = () => step(-1); next.onclick = () => step(1);
}

/** the view as it is shown, on the clipboard: as it looks (for Word) and as plain text */
const CMPT_COPY_CSS = 'body{direction:rtl;font-family:"David","Times New Roman",serif;font-size:13pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:3px 7px;vertical-align:top;text-align:right}del{background:#f9dedc;text-decoration:line-through}ins{background:#d9f0e0;text-decoration:none}.cmpo{background:#f9dedc}.cmpm{border-bottom:1px dotted #777}.cmpx{color:#999}.cmpsg{color:#005873;font-weight:bold}.cmpap{display:block;font-size:.82em;color:#333}.cmpae{margin-inline-end:1em}.n{color:#777;font-size:.8em}.k1{background:#fff4c2}.k2{background:#f8c9c4}.k3{background:#e2e2e2}.k4{background:#cdebd3}';
async function cmptCopy(): Promise<void> {
  const body = $('#cmpBody'), foot = $('#cmptFoot'); if (!body || !$('[data-r]', body)) return;
  if (CMPT.noPdf) { toast('אחד הספרים שבהשוואה אינו ניתן להעתקה שלמה'); return; }
  const inner = `<h3>${esc(CMPT.title)}</h3>${body.innerHTML}<p>${foot ? foot.innerHTML : ''}</p>`;
  const tmp = document.createElement('div'); tmp.innerHTML = inner; $$('button', tmp).forEach(b => b.replaceWith(document.createTextNode(b.textContent || '')));
  const html = `<html dir="rtl"><head><meta charset="utf-8"><style>${CMPT_COPY_CSS}</style></head><body>${tmp.innerHTML}</body></html>`;
  document.body.appendChild(tmp); tmp.style.cssText = 'position:fixed;left:-9999px;top:0;width:900px'; const plain = tmp.innerText; tmp.remove();
  if (!await limitTake(CMPT.books, limitHtml(tmp.innerHTML))) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]);
    toast('התצוגה הועתקה. אפשר להדביק אותה בוורד');
  } catch (e) { toast('ההעתקה נכשלה: ' + String(e instanceof Error ? e.message : e), 5000); }
}
/** the comparison as an Excel file: the texts row against row, and word against word */
async function cmptExcel(): Promise<void> {
  const last = CMPT.last; if (!last) return;
  if (CMPT.noPdf) { toast('אחד הספרים שבהשוואה אינו ניתן לייצוא'); return; }
  const path = await DESK.saveAs((CMPT_NAME + ' - ' + CMPT.title).replace(/[<>:"/\\|?*]/g, '').slice(0, 120) + '.xlsx'); if (!path) return;
  if (!await limitTake(CMPT.books, last.args.texts.map(t => t.join('\n')).join('\n'))) return;
  try { await DESK.call('texts_compare_xlsx', { ...last.args, names: last.names, path }); toast('נשמר: ' + path, 4000); }
  catch (e) { toast('השמירה נכשלה: ' + String(e instanceof Error ? e.message : e), 6000); }
}

function cmptTitle(): string {
  const j = cmptHere(); if (!j || !j.a || !j.b) return CMPT_NAME;
  if (j.name) return j.name;
  const n = cmptSides(j).length;
  return n > 2 ? `${cmptSideName(j.a)} מול ${n - 1} נוסחים` : `${cmptSideName(j.a)} מול ${cmptSideName(j.b)}`;
}
TABVIEWS.push({ key: 'cmpt', show: cmptShow, title: cmptTitle, crumb: () => CMPT_NAME });
TOOLS.add({ id: 'compare', icon: 'compare', name: CMPT_NAME, about: 'שני נוסחים או יותר זה מול זה, וההבדלים ביניהם מסומנים', open: () => cmptOpen() });
