/* =====================================================================
   השוואת נוסחים, the tool (the owner's decision, Dec 29 2026: a tool of its own, never a view of one book, with ways
   in from everywhere). A comparison is two TEXTS, each a part of a book of the library or words (pasted, or chosen in
   a book), shown in a tab of its own, `#cmpt=<id>`; the comparisons are kept in `S.cmpJobs`, so a tab finds its own
   again. The ways in: the tools' list (an empty comparison), the book's menu (`cmptFromBook`: this chapter against
   another edition of the book), and the menu of chosen words (`cmptFromSel`: the words are the first text, and words
   chosen afterwards anywhere the second, `cmptSelSecond`).
   Of a book with no unit named, the part taken is the one that stands against the other text: the lines linked to
   the other book's chapter row against row, else the unit of the same name, number or place.
   The comparing itself is the engine's (`text_compare`, synopsis.rs). Two columns or one text (`S.cmpView`), only the
   rows that differ (`S.cmpOnly`), niqqud / spelling ignored (`S.cmpIgnore`, `S.cmpPlene`).
   ===================================================================== */
const CMPT_NAME = 'השוואת נוסחים';
ICONS['compare'] = '<rect x="3" y="4" width="7.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="7.5" height="16" rx="1.5"/><path d="M5.5 9h2.5M5.5 13h2.5M16 9h2.5M16 15h2.5"/>';
ICONS['swap'] = '<path d="M7 7h13"/><path d="m16 3 4 4-4 4"/><path d="M17 17H4"/><path d="m8 13-4 4 4 4"/>';
ICONS['lines'] = '<path d="M5 6h14M5 10h14M5 14h14M5 18h8"/>';
const CMPT_KEEP = 12, CMPT_TEXT = 300000;
const CMPT: { /** the drawing under way: a late answer of an older one is dropped */ n: number; /** the row at hand of prev / next */ at: number; /** the name of what is shown, for the print */ title: string; noPdf: boolean } = { n: 0, at: -1, title: '', noPdf: false };

/** One text of a comparison as it is compared: its paragraphs, each with its line in the book (-1 = none). */
interface CmptText { pars: [number, string][]; name: string; f: Reader.Book | null; bk: any; ui: number; mapped: boolean }

function cmptJobs(): Reader.CmpJob[] { if (!Array.isArray(S.cmpJobs)) S.cmpJobs = []; return S.cmpJobs; }
function cmptJob(id: string | undefined): Reader.CmpJob | null { return cmptJobs().find(j => j && j.id === id) ?? null; }
/** the comparison is the newest; the oldest ones no tab shows are forgotten */
function cmptKeep(job: Reader.CmpJob): void {
  const open = new Set((S.tabs || []).map(t => t.params && t.params['cmpt']).filter(Boolean));
  const rest = cmptJobs().filter(j => j && j.id !== job.id);
  S.cmpJobs = [job].concat(rest.filter((j, i) => i < CMPT_KEEP - 1 || open.has(j.id)));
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
    const pars = String(s.text || '').split(/\n+/).map(x => cmpPlain(esc(x))).filter(Boolean).map((x): [number, string] => [-1, x]);
    return { pars, name: cmptSideName(s), f: null, bk: null, ui: -1, mapped: false };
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
      if (rest) pars.push([-1, rest]);
      return whole(unitIndexOfEntry(c, first), true, pars);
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
function cmptSet(job: Reader.CmpJob, k: 'a' | 'b', s: Reader.CmpSide | null): void {
  job[k] = s;
  if (s && s.kind === 'book' && s.path) {
    S.cmpRecent = [s.path].concat((S.cmpRecent || []).filter(p => p !== s.path)).slice(0, 8);
    const o = cmptBook(job[k === 'a' ? 'b' : 'a']);
    if (o && k === 'b') { S.cmpWith = S.cmpWith || {}; S.cmpWith[o.path] = s.path; }
  }
  cmptKeep(job); closePops(); cmptRedraw();
}
/** where a text is chosen: a book of the library, or words written or pasted */
function cmptChooseHtml(job: Reader.CmpJob, k: 'a' | 'b'): string {
  const cur = job[k];
  return `<div class="cmptch" data-k="${k}"><div class="mgp cmptlib">${cmpChooserHtml(cmptBook(job[k === 'a' ? 'b' : 'a']))}</div>
    <div class="cmptor">או טקסט משלכם</div>
    <textarea class="cmptta" dir="rtl" placeholder="הדביקו או כתבו כאן טקסט" aria-label="טקסט להשוואה">${cur && cur.kind === 'text' ? esc(cur.text || '') : ''}</textarea>
    <button class="pbtn cmptok">השוואה לטקסט הזה</button></div>`;
}
function cmptChooseWire(el: Element, job: Reader.CmpJob): void {
  const box = el.matches('.cmptch') ? el : need($('.cmptch', el), 'the chooser');
  const k = box.getAttribute('data-k') === 'b' ? 'b' : 'a';
  cmpChooserWire(need($('.cmptlib', box), 'the list'), cmptBook(job[k === 'a' ? 'b' : 'a']), g => cmptSet(job, k, { kind: 'book', path: g.path }));
  const ta = need($('.cmptta', box), 'the text box') as HTMLTextAreaElement;
  need($('.cmptok', box), 'the button').addEventListener('click', () => {
    const t = ta.value.trim(); if (!t) { ta.focus(); return; }
    cmptSet(job, k, { kind: 'text', text: t.slice(0, CMPT_TEXT), label: 'טקסט שהודבק' });
  });
}

/** the tool's page, in its tab */
function cmptShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  const view = need($('#view'), 'the view');
  let job = cmptHere();
  if (!job) { job = { id: String(parseHash()['cmpt'] || Date.now().toString(36)), a: null, b: null }; cmptKeep(job); }
  const J = job, n = ++CMPT.n;
  const two = S.cmpView !== 'one';
  const side = (k: 'a' | 'b'): string => {
    const s = J[k], f = cmptBook(s);
    return `<span class="cmpts" data-k="${k}"><button class="mg2pick cmptpick" data-k="${k}" data-popkeep title="${k === 'a' ? 'הטקסט הראשון' : 'הטקסט השני'}: בחירה או החלפה">${ICON(f ? 'book' : 'lines')}<span>${esc(cmptSideName(s))}</span><span class="car">▾</span></button><span class="cmptu" data-k="${k}"></span></span>`;
  };
  view.innerHTML = `<section class="cmp5 cmpt"><div class="mg2ch cmp5h">
      ${side('a')}<button class="cmpb" id="cmptSwap" title="החלפת הצדדים" ${J.a && J.b ? '' : 'disabled'}>${ICON('swap')}</button>${side('b')}
      <span class="grow"></span><span id="cmpN" class="cmpn"></span>
      <button class="cmpb" id="cmpPrev" title="ההבדל הקודם" disabled>${ICON('prev')}</button><button class="cmpb" id="cmpNext" title="ההבדל הבא" disabled>${ICON('next')}</button>
      <span class="cmpseg"><button data-cv="two" class="${two ? 'on' : ''}" title="הטקסטים זה מול זה">שני טורים</button><button data-cv="one" class="${two ? '' : 'on'}" title="טקסט אחד, וההבדלים בתוכו">טקסט אחד</button></span>
      <button class="mg2pick" id="cmpOpt" data-popkeep title="מה להשוות">אפשרויות<span class="car">▾</span></button>
      <button class="cmpb" id="cmptNew" title="השוואה חדשה">${ICON('plus')}</button>
    </div><div class="cmp5b" id="cmpBody"></div><div class="cmp5f" id="cmptFoot"></div></section>`;
  // the tab is named by its two texts, which change while it is open
  setTimeout(() => { syncTab(); const t = (S.tabs || [])[S.tabIdx], name = cmptTitle(); if (t && t.params && t.params['cmpt'] === J.id && t.title !== name) { t.title = name; drawTabs(); } }, 0);
  $$('.cmptpick', view).forEach(x => x.addEventListener('click', e => {
    e.stopPropagation();
    const p = popAt(x, cmptChooseHtml(J, x.getAttribute('data-k') === 'b' ? 'b' : 'a'), 'mgpop cmppop cmptpop');
    cmptChooseWire(p, J);
  }));
  need($('#cmptSwap'), 'swap').addEventListener('click', () => { [J.a, J.b] = [J.b, J.a]; cmptKeep(J); cmptRedraw(); });
  need($('#cmptNew'), 'new').addEventListener('click', () => cmptStart(null, null));
  $$('[data-cv]', view).forEach(x => x.addEventListener('click', () => { S.cmpView = x.getAttribute('data-cv') === 'one' ? 'one' : 'two'; save(); cmptRedraw(); }));
  need($('#cmpOpt'), 'options').addEventListener('click', e => {
    e.stopPropagation();
    const o: ['cmpIgnore' | 'cmpPlene' | 'cmpOnly', string, boolean][] = [['cmpIgnore', 'התעלמות מניקוד ופיסוק', S.cmpIgnore !== false], ['cmpPlene', 'התעלמות מכתיב מלא וחסר', !!S.cmpPlene], ['cmpOnly', 'רק השורות השונות', !!S.cmpOnly]];
    const p = popAt(need($('#cmpOpt'), 'options'), o.map(([k, t, on]) => `<label class="mglk"><input type="checkbox" data-o="${k}" ${on ? 'checked' : ''}>${t}</label>`).join(''), 'mglookpop');
    $$('input[data-o]', p).forEach((c, i) => c.addEventListener('change', () => { const k = o[i]; if (k) { S[k[0]] = (c as HTMLInputElement).checked; save(); cmptRedraw(); } }));
  });
  const body = need($('#cmpBody'), 'the body');
  CMPT.title = CMPT_NAME; CMPT.noPdf = false; CMPT.at = -1;
  if (!J.a || !J.b) {
    // a text is still to be chosen: the chooser stands in the page itself
    const k = J.a ? 'b' : 'a';
    const wait = J.a && J.a.kind === 'text' && J.a.path ? '<div class="cmptnote">אפשר גם לסמן קטע בכל ספר, וללחוץ עליו בלחצן הימני: "השוואה לקטע שסימנתי".</div>' : '';
    body.innerHTML = `<div class="cmpempty"><div>${J.a ? 'מול איזה טקסט להשוות את ' + esc(cmptSideName(J.a)) + '?' : 'בחרו את הטקסט הראשון: ספר מהספרייה, או טקסט שתדביקו.'}</div>${wait}<div class="cmpin cmptin">${cmptChooseHtml(J, k)}</div></div>`;
    cmptChooseWire(body, J);
    return;
  }
  body.innerHTML = '<div class="loading">משווה…</div>';
  void cmptFill(J, n).catch(err => { if (n === CMPT.n) body.innerHTML = `<div class="cmpno">ההשוואה נכשלה: ${esc(String(err && err.message || err))}</div>`; });
}

async function cmptFill(J: Reader.CmpJob, n: number): Promise<void> {
  const sa = J.a, sb = J.b; if (!sa || !sb) return;
  // the side whose part is named is read first, and the other one finds its part against it
  const aFirst = !(sa.kind === 'book' && sa.u == null && (sb.kind !== 'book' || sb.u != null));
  let A: CmptText, B: CmptText;
  if (aFirst) { A = await cmptText(sa.kind === 'book' && sa.u == null ? { ...sa, u: 0 } : sa, null); B = await cmptText(sb, A); }
  else { B = await cmptText(sb, null); A = await cmptText(sa, B); }
  if (n !== CMPT.n) return;
  const two = S.cmpView !== 'one';
  // the unit of a book, to choose another by hand
  for (const [k, T, s] of [['a', A, sa], ['b', B, sb]] as const) {
    const host = $(`.cmptu[data-k="${k}"]`);
    if (!host || !T.bk || T.bk.units.length < 2) continue;
    host.innerHTML = `<select title="החלק של ${esc(T.f ? cmpName(T.f) : '')} שמשווים">${T.bk.units.map((x: any, i: number) => `<option value="${i}" ${i === T.ui ? 'selected' : ''}>${esc(x.title || String(i + 1))}</option>`).join('')}</select>`;
    need($('select', host), 'the units').addEventListener('change', e => { J[k] = { ...s, u: +(e.target as HTMLSelectElement).value }; cmptKeep(J); cmptRedraw(); });
  }
  const r = await DESK.call('text_compare', { a: A.pars.map(x => x[1]), b: B.pars.map(x => x[1]), ignore: S.cmpIgnore !== false, plene: !!S.cmpPlene, aligned: B.mapped });
  if (n !== CMPT.n) return;
  const lab = (i: number): string => { if (i < 0 || !A.bk) return ''; const k: string | null = lineKey(A.bk, A.bk.E[i]); return k && k.includes('#') && !lineAlone(A.bk, i) ? heb(+(k.split('#')[1] ?? 0)) : ''; };
  const rows: { a: string; b: string; u: string; same: boolean }[] = r.rows;
  const nd = rows.filter(x => !x.same).length;
  const only = !!S.cmpOnly;
  let out = '', gap = 0;
  const flush = (): void => { if (gap) { const t = gap === 1 ? 'שורה אחת זהה' : gap + ' שורות זהות'; out += two ? `<tr class="cmpgap"><td colspan="3">${t}</td></tr>` : `<div class="cmpgap">${t}</div>`; gap = 0; } };
  rows.forEach((x, j) => {
    if (only && x.same) { gap++; return; }
    flush();
    const cls = x.same ? 'same' : 'diff', l = lab(A.pars[j]?.[0] ?? -1);
    out += two
      ? `<tr class="${cls}" data-r="${j}"><td class="n">${l}</td><td class="a">${x.a || '<span class="cmpe">—</span>'}</td><td class="b">${x.b || '<span class="cmpe">—</span>'}</td></tr>`
      : `<p class="${cls}" data-r="${j}">${l ? `<span class="n">${l}</span>` : ''}${x.u || '<span class="cmpe">—</span>'}</p>`;
  });
  flush();
  if (!A.pars.length && !B.pars.length) out = '';
  const body = need($('#cmpBody'), 'the body');
  const th = (k: string, T: CmptText, s: Reader.CmpSide): string => T.f || s.path ? `<button class="mg2lnk" data-open="${k}" title="פתיחת המקום בספר">${esc(T.name)}</button>` : esc(T.name);
  body.innerHTML = !out ? '<div class="cmpno">אין טקסט להשוואה.</div>'
    : two ? `<table class="cmp5t"><thead><tr><th></th><th>${th('a', A, sa)}</th><th>${th('b', B, sb)}</th></tr></thead><tbody>${out}</tbody></table>`
      : `<div class="cmp5u">${out}</div>`;
  $$('[data-open]', body).forEach(x => x.addEventListener('click', () => {
    const [T, s] = x.getAttribute('data-open') === 'a' ? [A, sa] : [B, sb];
    if (T.f) openInNewTab({ p: T.f.path, u: Math.max(0, T.ui) });
    else if (s.path && LIB.byPath.get(s.path)) openInNewTab(s.at != null ? { p: s.path, l: s.at } : { p: s.path });
  }));
  const cnt = need($('#cmpN'), 'the count');
  cnt.textContent = !rows.length ? '' : nd ? `${r.changes === 1 ? 'הבדל אחד' : r.changes + ' הבדלים'} ${nd === 1 ? 'בשורה אחת' : 'ב־' + nd + ' שורות'} מתוך ${rows.length}` : 'אין הבדלים';
  need($('#cmptFoot'), 'the foot').innerHTML = `<span><del>מחוק</del> רק ב${esc(A.name)}</span><span><ins>מודגש</ins> רק ב${esc(B.name)}</span>${S.cmpIgnore !== false ? '<span>בלי ניקוד ופיסוק</span>' : ''}${S.cmpPlene ? '<span>בלי הבדלי כתיב מלא וחסר</span>' : ''}`;
  CMPT.title = `${A.name} מול ${B.name}`;
  CMPT.noPdf = !!(A.f && bookNoExport(A.f)) || !!(B.f && bookNoExport(B.f));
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

function cmptTitle(): string { const j = cmptHere(); return j && j.a && j.b ? `${cmptSideName(j.a)} מול ${cmptSideName(j.b)}` : CMPT_NAME; }
TABVIEWS.push({ key: 'cmpt', show: cmptShow, title: cmptTitle, crumb: () => CMPT_NAME });
TOOLS.add({ id: 'compare', icon: 'compare', name: CMPT_NAME, about: 'שני טקסטים זה מול זה, וההבדלים ביניהם מסומנים', open: () => cmptOpen() });
