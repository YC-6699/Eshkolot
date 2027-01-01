/* =====================================================================
   Printing a book of text (the owner's request, Dec 28 2026: what was printed was the window as it stood, one page of
   it, cut). The choices are the book's own: what of it (this chapter or daf, from one to another, a portion or a
   chapter of the Talmud, the whole book), the commentaries beside it and where they stand — under the text on the very
   page, after each passage, or after the chapter —, the book's notes, niqqud, cantillation, a text with no paragraphs.
   The text comes to the window (38-print-window.ts) unit after unit, as the setter asks for it, so the first pages are
   seen at once also of a long book. What is printed is what `render` draws, by the settings of the text shown.
   ===================================================================== */

type PrintParsed = Awaited<ReturnType<typeof loadBook>>;
interface PrintBookHow { what: string; from: number; to: number; part: number; coms: Set<number>; at: string; one: number; two: number; names: boolean; notes: boolean; nikud: boolean; teamim: boolean; flow: boolean }
/** The places of the commentaries. The first and the last three are of this file; the others are the layouts of the pages
    (ui/src/write/pagelay.ts), the very ones of a book that is written in the program. */
const PRINT_AT: [string, string][] = [['foot', 'מתחת לטקסט'], ['sides', 'בשני צדי הטקסט'], ['knee', 'מתחת לטקסט, שניים צמודים'], ['gemara', 'צורת הדף, סביב הטקסט'], ['mikraot', 'מקראות גדולות, בחלונות'], ['spread', 'מקראות גדולות, על שני עמודים'], ['after', 'אחרי כל קטע'], ['end', 'בסוף, כל מפרש לבדו']];
const printLaid = (at: string): boolean => at === 'sides' || at === 'knee' || at === 'gemara' || at === 'mikraot' || at === 'spread';
/** Who stands at the two places that a layout has beside the text: the one chosen, else the first of the commentaries
    (at the side of a מקראות גדולות page a translation, when there is one). */
function printBeside(kids: Reader.Book[], h: { at: string; one: number; two: number }): { one: Reader.Book | null; two: Reader.Book | null } {
  const by = (id: number): Reader.Book | null => kids.find(k => printId(k) === id) ?? null;
  if (h.at === 'mikraot' || h.at === 'spread') return { one: h.one === -1 ? null : by(h.one) ?? kids.find(k => mgIsTr(k)) ?? null, two: null };
  const one = by(h.one) ?? kids.find(k => printId(k) !== h.two) ?? null;
  return { one, two: by(h.two) ?? kids.find(k => k !== one) ?? null };
}
function printLay(kids: Reader.Book[], h: PrintBookHow): PrintFlow['lay'] {
  if (!kids.length || !printLaid(h.at)) return undefined;
  const big = h.at === 'mikraot' || h.at === 'spread', b = printBeside(kids, h);
  const wins = kids.filter(k => k !== b.one), here = h.at === 'spread' ? Math.ceil(wins.length / 2) : wins.length;
  type Place = import('../../ui/src/write/setter.ts').PlaceConf;
  const at = (k: Reader.Book): Place['at'] => k === b.one ? big ? 'tr' : 'in' : k === b.two ? 'out' : !big ? 'foot' : wins.indexOf(k) < here ? 'win' : 'winl';
  // the two at the text first, and then the others as they are in the list
  const order = [b.one, b.two, ...kids.filter(k => k !== b.one && k !== b.two)].filter((k): k is Reader.Book => !!k);
  const places = order.map((k): Place => ({ sid: 'k' + printId(k), at: at(k), name: h.names ? 'page' : 'none' }));
  return { id: big ? 'mikraot' : h.at === 'sides' ? 'sides' : h.at === 'knee' ? 'knee' : 'gemara', conf: { places, ...(h.at === 'spread' ? { spread: true } : {}) } };
}
/** what a commentary says on a unit (82-mg-view.js, mgLoadKid) */
interface PrintBlock { key: string; idx: number[] }
interface PrintKid { c: Parameters<typeof mgBlockHtml>[0]; m: PrintBlock[]; tc?: unknown; tm?: PrintBlock[] }
const printId = (f: Reader.Book): number => f.id ?? -1;

/** The book's own parts that have a name: the portions of the Torah, the chapters of a tractate. */
function printParts(f: Reader.Book, b: PrintParsed): { what: string; list: { name: string; i: number }[] } | null {
  const ch = shasChapters(f, b);
  if (ch.length) return { what: 'פרק', list: ch.map(c => ({ name: `${heb(c.n)}. ${c.name}`, i: c.i })) };
  const ps = eshBook(f) ? mamParts(b) : [];
  return ps.length ? { what: 'פרשה', list: ps.map(p => ({ name: p.name, i: p.i })) } : null;
}
/** the text drawn with niqqud and cantillation as chosen here, the settings of the program left as they are */
function printWith<T>(h: { nikud: boolean; teamim: boolean }, make: () => T): T {
  const n = S.nikud, t = S.teamim;
  S.nikud = h.nikud; S.teamim = h.teamim;
  try { return make(); } finally { S.nikud = n; S.teamim = t; }
}
const printMark = (n: number): string => heb(n).replace(/["']/g, '');

/** Takes the footnotes out of a piece of text that is ready → what each says; its mark stays, tied to it by `aid`,
    or goes when the notes are not printed. */
function printNotesOut(root: DocumentFragment, aid: ((k: number) => { id: string; mk: string }) | null): { id: string; mk: string; html: string }[] {
  const out: { id: string; mk: string; html: string }[] = [];
  for (const sup of Array.from(root.querySelectorAll('sup.footnote-marker'))) {
    let n = sup.nextSibling;
    while (n && n instanceof Text && !n.data.trim()) n = n.nextSibling;
    const note = n instanceof HTMLElement && n.matches('i.footnote') ? n : null;
    if (aid && note) {
      const a = aid(out.length);
      out.push({ ...a, html: note.innerHTML });
      const m = document.createElement('sup');
      m.className = 'pfn'; m.textContent = a.mk;
      if (a.id) m.dataset['aid'] = a.id;
      sup.replaceWith(m);
    } else sup.remove();
    note?.remove();
  }
  return out;
}
function printFrag(html: string): DocumentFragment {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content;
}
const printHtml = (f: DocumentFragment): string => { const d = document.createElement('div'); d.append(f); return d.innerHTML; };

/** What a commentary says on some of its blocks: the source and its translation where it has both, then its own notes. */
function printKidHtml(k: Reader.Book, r: PrintKid, bls: PrintBlock[], notes: boolean): string {
  let html: string;
  if (mgIsTwo(r)) {
    const tm = r.tc ? (r.tm ?? []).filter(bl => bls.some(x => x.key === bl.key)) : null;
    const [s = '', t = ''] = mgTwo(r, bls, tm);
    html = (mgSrcOn(k) && s ? `<span class="prsrc">${s}</span><br>` : '') + t;
  } else html = bls.map(bl => mgBlockHtml(r.c, bl)).join('<br>');
  const root = printFrag(html);
  const own = printNotesOut(root, notes ? n => ({ id: '', mk: printMark(n + 1) }) : null);
  return printHtml(root) + own.map(n => `<br><small class="prnote"><b>${esc(n.mk)}</b> ${n.html}</small>`).join('');
}

/** The lines of a passage as paragraphs of its own: a line that ends in the middle of a page is then drawn as it is,
    and only the one the page cuts is spread to its whole width. */
function printLines(el: HTMLElement): HTMLElement {
  if (el.querySelector(':scope > p,:scope > div')) return el;
  const out = [document.createElement('p')];
  for (const n of Array.from(el.childNodes)) {
    if (n instanceof HTMLBRElement) out.push(document.createElement('p'));
    else out[out.length - 1]?.append(n);
  }
  el.replaceChildren(...out.filter(p => p.childNodes.length > 0));
  return el;
}

const PRINT_BOOK_CSS = `
.wpg .pn>p{margin:0}
.wpg h1{font-size:1.32em;margin:.7em 0 .5em}
.wpg h2,.wpg h3{font-size:1.1em}
.wpg p.st-title{font-size:1.75em;margin:.2em 0 .5em}
.wpg .vn,.wpg .vnt.vnb{color:#333;margin-left:.35em}
.wpg .prdaf{font:700 .62em var(--ui);border:.4pt solid #777;border-radius:2mm;padding:0 1.6mm;margin-left:.5em;vertical-align:.2em;white-space:nowrap}
.wpg .prcom{margin:0 5mm .5em 0;font-family:var(--prc);font-size:var(--prcs);line-height:1.42}
.wpg .wpg-area.dh{font-family:var(--prc)}
.wpg .wpg-area.c2 .pn{break-inside:auto;orphans:2;widows:2}
.wpg h4.prname{font-family:var(--prc);font-size:var(--prcs);margin:.7em 0 .2em}
.wpg .prcom>.prwho{font-weight:700}
.wpg .prsrc{font-weight:700}
.wpg .prnote{font-size:.88em}
.wpg .prk{font-weight:700;padding-left:.35em}
.wpg .es-mg,.wpg .es-hdr{color:#000}
.wpg .wtb{width:100%}`;

/** The print window over a book of text (the button and Ctrl+P). */
async function printBook(): Promise<void> {
  const f = ST.bookId != null ? LIB.files[ST.bookId] : undefined;
  if (!f) return;
  const b = await loadBook(printId(f), { quiet: true });
  if (!b || !b.units.length) { toast('אין בספר הזה מה להדפיס'); return; }
  const kidsOf = (l: (Reader.Book | undefined)[]): Reader.Book[] => l.filter((k): k is Reader.Book => !!k);
  const all = kidsOf(mgAll(f, b)), beside = ST.mode === 'mg' || ST.mode === 'one' || ST.mode === 'dbl';
  // the commentaries of the view as it is now; in the view of the text alone, those the user chose for this book
  const mine = kidsOf(mgSelKids(f, b)).filter(k => all.includes(k)), shown = beside ? mine : [];
  const now = { name: beside ? 'התצוגה הנוכחית' : 'המפרשים שבחרתי', ids: mine.map(k => printId(k)) };
  const parts = printParts(f, b), shas = eshShasBook(f);
  const at = Math.min(ST.unit, b.units.length - 1), here = b.units[at]?.start ?? 0;
  let part = 0;
  parts?.list.forEach((p, k) => { if (p.i <= (b.units[at]?.end ?? here) - 1) part = k; });
  const kept = S.print?.book ?? {};
  const has = (re: RegExp): boolean => b.E.slice(here, here + 60).some((e: { html?: string }) => re.test(e.html ?? ''));
  const hasNik = has(/[\u05B0-\u05BC]/), hasTea = has(/[\u0591-\u05AE]/), hasNotes = bookHasNotes(b);
  // words chosen in the book: one more thing that may be printed, with its source
  const si = selInfo(), chosen = si && window.getSelection()?.anchorNode?.parentElement?.closest('#view') ? { text: String(selCopyText(si)), cite: String(selCite(si)) } : null;
  const h: PrintBookHow = { what: 'unit', from: at, to: at, part, coms: new Set(shown.map(k => printId(k))), at: PRINT_AT.some(([x]) => x === kept.at) ? kept.at ?? 'foot' : 'foot', one: 0, two: 0, names: kept.names !== false, notes: kept.notes !== false, nikud: !!S.nikud, teamim: !!S.teamim, flow: shas ? S.shasKt === false : !!S.flow };
  const keep = (): void => { S.print = { ...S.print, book: { at: h.at, notes: h.notes, names: h.names } }; save(); };
  const units: { title?: string; start: number; end: number }[] = b.units;
  const unitName = (n: number): string => dafShort(units[n]?.title ?? '') || String(n + 1);
  const job: PrintJob = {
    title: f.title, two: true, limited: () => [f, ...all.filter(k => h.coms.has(printId(k)))], noPdf: () => !!bookNoExport(f) || h.what !== 'sel' && all.some(k => h.coms.has(printId(k)) && !!bookNoExport(k)), page: { key: 'book', def: { size: 14, nsize: 10, cols: 2 } },
    rows: () => {
      const many = units.length > 1;
      const opts = units.map((_, n): [string, string] => [String(n), unitName(n)]);
      const rows: PrintRow[] = [{
        id: 'what', name: 'מה להדפיס', kind: 'select', val: h.what, set: v => { h.what = v; },
        opts: [...(chosen ? [['sel', 'הקטע המסומן'] as [string, string]] : []), ...(many ? [['unit', unitName(at)], ...(parts ? [['part', `${parts.what} שלם`.replace('פרשה שלם', 'פרשה שלמה')] as [string, string]] : []), ['range', 'מ־ עד'], ['all', 'הספר כולו']] as [string, string][] : [['unit', 'הספר כולו']] as [string, string][])],
      }];
      if (h.what === 'part' && parts) rows.push({ id: 'part', name: parts.what, kind: 'select', val: String(h.part), opts: parts.list.map((p, k): [string, string] => [String(k), p.name]), set: v => { h.part = Number(v); } });
      if (h.what === 'range') rows.push(
        { id: 'from', name: 'מ־', kind: 'select', val: String(h.from), opts, set: v => { h.from = Number(v); if (h.to < h.from) h.to = h.from; } },
        { id: 'to', name: 'עד', kind: 'select', val: String(h.to), opts, set: v => { h.to = Number(v); if (h.from > h.to) h.from = h.to; } });
      if (h.what === 'sel') return rows;
      if (all.length) {
        rows.push({ id: 'coms', name: '', kind: 'part', draw: (box, again) => printComs(box, all, h.coms, now, again) });
        if (h.coms.size) rows.push({ id: 'at', name: 'מקום המפרשים', kind: 'select', val: h.at, opts: PRINT_AT, set: v => { h.at = v; h.one = h.two = 0; keep(); } });
        if (h.coms.size && printLaid(h.at)) {
          const kids = all.filter(k => h.coms.has(printId(k))), b = printBeside(kids, h), big = h.at === 'mikraot' || h.at === 'spread';
          const opts = kids.map((k): [string, string] => [String(printId(k)), String(mgLab(k))]);
          // the two change places when one is put where the other stands
          if (big) rows.push({ id: 'one', name: 'לצד הטקסט', kind: 'select', val: String(b.one ? printId(b.one) : -1), opts: [['-1', 'בלי'], ...opts], set: v => { h.one = Number(v); } });
          else if (kids.length > 1) rows.push(
            { id: 'one', name: 'בצד הכריכה', kind: 'select', val: String(b.one ? printId(b.one) : 0), opts, set: v => { h.two = b.two && printId(b.two) === Number(v) && b.one ? printId(b.one) : b.two ? printId(b.two) : 0; h.one = Number(v); } },
            { id: 'two', name: 'בצד החיצוני', kind: 'select', val: String(b.two ? printId(b.two) : 0), opts, set: v => { h.one = b.one && printId(b.one) === Number(v) && b.two ? printId(b.two) : b.one ? printId(b.one) : 0; h.two = Number(v); } });
          rows.push({ id: 'names', name: 'שמות המפרשים', kind: 'check', val: h.names, set: v => { h.names = v === '1'; keep(); } });
        }
      }
      if (hasNotes) rows.push({ id: 'notes', name: 'הערות', kind: 'check', val: h.notes, set: v => { h.notes = v === '1'; keep(); } });
      if (hasNik) rows.push({ id: 'nikud', name: 'ניקוד', kind: 'check', val: h.nikud, set: v => { h.nikud = v === '1'; } });
      if (hasTea) rows.push({ id: 'teamim', name: 'טעמי המקרא', kind: 'check', val: h.teamim, set: v => { h.teamim = v === '1'; } });
      rows.push({ id: 'flow', name: 'טקסט רציף', kind: 'check', val: h.flow, set: v => { h.flow = v === '1'; } });
      return rows;
    },
    flow: async () => h.what === 'sel' && chosen ? printChosen(f.title, chosen) : printBookFlow(f, b, { ...h, coms: new Set(h.coms) }, at, parts?.list ?? [], all),
  };
  await printOpen(job);
}
/** the passage chosen in the book, and where it is from */
function printChosen(title: string, c: { text: string; cite: string }): PrintFlow {
  let parts: PrintAtom[] | null = printAtoms(c.text.split(/\r?\n/).filter(l => l.trim()).map(l => `<p>${esc(l)}</p>`).join('') + (c.cite ? `<p style="font-size:.85em;color:#555">${esc(c.cite)}</p>` : ''));
  return { title, css: PRINT_BOOK_CSS, next: async () => { const p = parts; parts = null; return p; } };
}
/** the commentaries, folded: how many are chosen; open, a search and a tick each, and one button for those of the
    view as it is now (the owner's request, Dec 28 2026) */
function printComs(box: HTMLElement, all: Reader.Book[], on: Set<number>, now: { name: string; ids: number[] }, again: () => void): void {
  const names = all.filter(k => on.has(printId(k))).map((k): string => mgLab(k));
  const isNow = (): boolean => now.ids.length > 0 && on.size === now.ids.length && now.ids.every(k => on.has(k));
  const say = !names.length ? 'בלי מפרשים' : isNow() ? `${now.name} (${names.length})` : names.length < 3 ? names.join(', ') : `${names.length} מפרשים`;
  box.innerHTML = `<div class="prrow"><span>מפרשים</span><button class="prcoms" aria-expanded="false" title="${esc(names.join(', '))}"><span>${esc(say)}</span>${ICON('chev')}</button></div>
    <div class="prcomp" hidden>${all.length > 8 ? '<input type="search" placeholder="חיפוש מפרש" aria-label="חיפוש מפרש">' : ''}<div class="prcoml"></div>
    <div class="prcomf">${now.ids.length ? `<button data-q="now" title="${esc(all.filter(k => now.ids.includes(printId(k))).map((k): string => mgLab(k)).join(', '))}">${esc(now.name)}</button>` : ''}<button data-q="none">ניקוי</button><button class="pri" data-q="ok">אישור</button></div></div>`;
  const pane = need($('.prcomp', box), 'the commentaries'), list = need($('.prcoml', box), 'the list'), bt = need($('.prcoms', box), 'the button');
  const was = [...on].join();
  const draw = (): void => {
    const q = norm($<HTMLInputElement>('input[type=search]', box)?.value ?? '');
    const l = all.filter(k => !q || norm(mgLab(k) + ' ' + k.title).includes(q));
    // those chosen stand first
    l.sort((a, c) => Number(on.has(printId(c))) - Number(on.has(printId(a))));
    list.innerHTML = l.map(k => `<label><input type="checkbox" value="${printId(k)}"${on.has(printId(k)) ? ' checked' : ''}><span>${esc(mgLab(k))}</span></label>`).join('');
    const nb = $('[data-q=now]', box);
    const mark = (): void => { nb?.setAttribute('aria-pressed', String(isNow())); };
    mark();
    $$<HTMLInputElement>('input', list).forEach(c => { c.onchange = () => { if (c.checked) on.add(Number(c.value)); else on.delete(Number(c.value)); mark(); }; });
  };
  const shut = (): void => { pane.hidden = true; bt.setAttribute('aria-expanded', 'false'); if ([...on].join() !== was) again(); };
  bt.onclick = () => { if (!pane.hidden) { shut(); return; } pane.hidden = false; bt.setAttribute('aria-expanded', 'true'); draw(); $<HTMLInputElement>('input[type=search]', box)?.focus(); };
  const s = $<HTMLInputElement>('input[type=search]', box);
  if (s) s.oninput = draw;
  $$('[data-q]', box).forEach(x => { x.onclick = () => { if (x.dataset['q'] === 'none') { on.clear(); draw(); } else if (x.dataset['q'] === 'now') { on.clear(); now.ids.forEach(k => on.add(k)); draw(); } else shut(); }; });
}

/** The text and what is chosen beside it, a unit at a time. */
function printBookFlow(f: Reader.Book, b: PrintParsed, h: PrintBookHow, at: number, parts: { name: string; i: number }[], all: Reader.Book[]): PrintFlow {
  // from a line to a line: a portion may begin in the middle of a chapter
  let from = b.units[at].start, to = b.units[at].end;
  if (h.what === 'all') { from = 0; to = b.E.length; }
  else if (h.what === 'range') { from = b.units[h.from].start; to = b.units[h.to].end; }
  else if (h.what === 'part') { from = parts[h.part]?.i ?? from; to = parts[h.part + 1]?.i ?? b.E.length; }
  const units: { title?: string; val: unknown; start: number; end: number }[] = b.units;
  let n = units.findIndex(u => u.end > from);
  const kids = all.filter(k => h.coms.has(printId(k)));
  const shas = eshShasBook(f), vs: boolean = verseBook(b);
  const notes: NonNullable<PrintFlow['notes']> = new Map();
  const single = h.what === 'unit' && units.length > 1;
  const title = h.what === 'part' ? `${f.title}, ${(parts[h.part]?.name ?? '').replace(/^[^.]{1,4}\. /, '')}` : single && units[at]?.title && norm(units[at]?.title) !== norm(f.title) ? `${f.title}, ${units[at]?.title}` : f.title;
  let seq = 0, first = true;
  /** the paragraph a run of lines is being written into: the lines of the Bavli of אשכולות flow into one another */
  let run: HTMLElement | null = null;
  /** the commentaries that wait for the end of the paragraph they are on */
  let wait: { k: Reader.Book; html: string }[] = [];
  const areas: PrintArea[] = [];
  const foot = h.at === 'foot' || printLaid(h.at), lay = printLay(kids, h);
  if (kids.length && foot) for (const k of kids) areas.push({ sid: 'k' + printId(k), name: String(mgLab(k)), kind: 'dh', named: true, font: S.cfont || 'Frank Ruehl CLM' });
  if (h.notes) areas.push({ sid: 'fn', name: 'הערות', kind: 'notes', ...(areas.length ? { named: true } : {}) });

  const unitAtoms = (u: { title?: string; start: number; end: number }, maps: Map<number, PrintKid>, last: boolean): PrintAtom[] => {
    const out: PrintAtom[] = [];
    const put = (tag: string, cls: string, html: string, o: Partial<PrintAtom> = {}): HTMLElement => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      e.innerHTML = html;
      out.push({ el: e, ...o });
      return e;
    };
    const a = Math.max(u.start, from), z = Math.min(u.end, to);
    const head = b.E[u.start];
    const name = u.title || (head?.h ? stripTags(render(head.html)) : '');
    if (first) { put('p', 'st-title prtitle', esc(title), { whole: true, heading: true }); first = false; }
    if (!single && name && !shas && units.length > 1) put('h1', '', esc(name), { whole: true, heading: true });
    let fn = 0;
    const after = (): void => { for (const c of wait) put('p', 'prcom', `<span class="prwho">${esc(mgLab(c.k))}: </span>${c.html}`); wait = []; };
    const used = new Set<PrintBlock>();
    /** the passages of each commentary on the line of this key; the first line also gets what is on the whole unit */
    const said = (key: string | null, lead: boolean): { k: Reader.Book; html: string }[] => {
      const res: { k: Reader.Book; html: string }[] = [];
      const cov = key ? covers5(key) : null;
      for (const k of kids) {
        const r = maps.get(printId(k));
        if (!r?.c) continue;
        const mine = r.m.filter(bl => !used.has(bl) && ((lead && !bl.key.includes('#')) || (cov !== null && bl.key.includes('#') && cov(bl))));
        if (!mine.length) continue;
        mine.forEach(x => used.add(x));
        const html = printKidHtml(k, r, mine, h.notes);
        if (stripTags(html).trim()) res.push({ k, html });
      }
      return res;
    };
    const later = new Map<number, string[]>();
    let lead = true, daf = shas ? name.replace(/^דף\s+/, '') : '';
    for (let i = a; i < z; i++) {
      const e = b.E[i];
      if (e.h) {
        if (i === u.start || e.h === 1 || verseHeadNum(b, i)) continue;
        run = null; after();
        put(e.h > 3 ? 'h3' : 'h2', '', printHtml((x => { printNotesOut(x, null); return x; })(printFrag(render(dafHead(e.html))))), { whole: true, heading: true });
        continue;
      }
      const key: string | null = lineKey(b, e);
      const num: string = verseHeadHtml(b, i).replace(/ hit| id="[^"]*"/g, '') || (S.vn && key && !VN_IN_TEXT.test(e.html) && !lineAlone(b, i) ? `<span class="vn">${heb(e.ord)}</span>` : '');
      const drawn: string = render(e.html, { links: false });
      const root = printFrag(num + (vs ? verseNo(drawn) : drawn));
      for (const x of printNotesOut(root, h.notes ? () => ({ id: 'n' + ++seq, mk: printMark(++fn) }) : null)) {
        const el = document.createElement('div');
        el.className = 'pn'; el.innerHTML = `<span class="pnl">${esc(x.mk)}</span>${x.html}`;
        notes.set(x.id, { sid: 'fn', el });
      }
      const label = verseBook(b) && !b.paraLines && key ? heb(e.ord).replace(/["']/g, '') : '';
      const coms = said(key, lead);
      lead = false;
      if (foot) for (const c of [...coms].reverse()) {
        const id = 'c' + ++seq, el = document.createElement('div');
        el.className = 'pn'; el.innerHTML = (label ? `<span class="prk">${esc(label)}</span>` : '') + c.html;
        notes.set(id, { sid: 'k' + printId(c.k), el: printLines(el) });
        const m = document.createElement('span');
        m.dataset['aid'] = id;
        root.prepend(m);
      }
      else if (h.at === 'end') for (const c of coms) later.set(printId(c.k), [...(later.get(printId(c.k)) ?? []), (label ? `<span class="prk">${esc(label)}</span>` : '') + c.html]);
      if (daf) { const m = document.createElement('span'); m.className = 'prdaf'; m.textContent = daf; const kj = root.firstElementChild; if (kj?.classList.contains('es-kj')) kj.after(m); else root.prepend(m); }
      // into paragraphs
      const para = (): HTMLElement => { after(); const p = put('p', '', ''); if (daf) { p.dataset['ch'] = 'דף ' + daf; } return p; };
      if (shas) {
        const goesOn = h.flow || !!root.querySelector(':scope > .es-kj:first-child');
        if (!goesOn || !run) run = para();
        for (const c of Array.from(root.childNodes)) {
          if (!h.flow && c instanceof Element && c.classList.contains('es-kt')) { run = para(); continue; }
          need(run, 'a paragraph').append(c);
        }
        if (run.childNodes.length) run.append(' ');
      } else if (h.flow && !root.querySelector('.wtb')) {
        if (!run) run = para();
        run.append(root, ' ');
      } else { run = null; para().append(root); }
      daf = '';
      if (h.at === 'after') { wait.push(...coms); if (!shas && coms.length) { run = null; after(); } }
    }
    for (const k of kids) {
      const l = later.get(printId(k));
      if (!l) continue;
      run = null;
      put('h4', 'prname', esc(mgLab(k)), { whole: true, heading: true });
      for (const x of l) put('p', 'prcom', x);
    }
    if (!shas || last) { run = null; after(); }
    return out.filter(x => x.el.childNodes.length > 0);
  };
  const quote = (x: string): string => `"${x.replace(/["\\;{}<>]/g, '')}"`;
  const tanakh = !!S.sds && document.body.classList.contains('eshtnk') && eshBook(f);
  const nsize = S.print?.page?.['book']?.nsize ?? 10;
  /** what was made of the unit before, but for its last paragraph, which this unit may go on with */
  let held: PrintAtom[] = [];
  return {
    title, areas, notes, ...(lay ? { lay } : {}), font: tanakh ? 'Tanakh Eshkolot' : S.font ?? '',
    css: PRINT_BOOK_CSS + `\n.wpg{--prc:${quote(S.cfont || 'Frank Ruehl CLM')},"Noto Serif Hebrew",serif;--prcs:${nsize}pt}`,
    next: async () => {
      for (;;) {
        const u = units[n];
        if (n < 0 || !u || u.start >= to) { const rest = held; held = []; return rest.length ? rest : null; }
        const maps = new Map<number, PrintKid>();
        await pool(kids, 4, async (k: Reader.Book) => { try { maps.set(printId(k), await mgLoadKid(k, b, u) as PrintKid); } catch (e) { console.warn('print', k.title, e); } });
        n++;
        const got = [...held, ...printWith(h, () => unitAtoms(u, maps, !units[n] || (units[n]?.start ?? to) >= to))];
        if (run && got[got.length - 1]?.el !== run) run = null;
        held = run ? got.splice(got.length - 1, 1) : [];
        for (const x of got) await printPics(x.el, f);
        if (got.length) return got;
      }
    },
  };
}
/** the pictures of a book (45-book-rich.ts) are read only when they are seen: for the page they are read now */
async function printPics(root: HTMLElement, f: Reader.Book): Promise<void> {
  const src = bookSrc(f);
  for (const el of $$('.docpic', root)) {
    let url: string | null = null;
    if (src) { try { url = await DESK.call('book_pic', { ...src, pic: el.dataset['pic'] ?? '' }); } catch (e) { console.warn('picture', e); } }
    if (!url) continue;
    const img = document.createElement('img');
    img.src = url; img.style.maxWidth = '100%';
    if (el.style.width) img.style.width = el.style.width;
    el.replaceWith(img);
  }
}
