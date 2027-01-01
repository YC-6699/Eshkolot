/* =====================================================================
   Printing from everywhere (the owner's decision, Dec 28 2026: "in all the places, also those that have none today";
   and where it is less useful it must not be in the way, but hidden). So nothing here adds a button: Ctrl+P prints what
   is in front — a window over the page, a tool's sheet, the page itself —, and a right click there has the row "הדפסה"
   (91-ctx-plain.ts). `printTarget` says what that is, and `printHere` opens the one print window for it
   (38-print-window.ts). A place whose text is made of cards and tables is printed as it is seen (`printSeen`): its part
   of the screen copied, without the buttons and the boxes one types in, in the paper's own colours.
   ===================================================================== */

interface PrintTarget { name: string; run: () => void | Promise<void> }

/** the paper is white and its ink black, whatever theme the screen has */
const PRINT_SEEN_CSS = `
.wpg{--ink:#000;--muted:#555;--paper:#fff;--bg:#fff;--box:#fff;--line:#bbb;--brand:#005873;--brand2:#b2834b;--accent:#005873;--brandSoft:#eef4f6;--hov:#fff;--fs:1em;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wpg h3,.wpg h5{font:700 1.02em var(--ui);color:#005873;margin:1em 0 .35em}
.wpg section,.wpg .cxcard,.wpg .measbox{border:0;box-shadow:none;padding:0;margin:0;background:none}
.wpg .muted,.wpg small{color:#555}
`;
/** a part of the screen as it is seen, ready for the paper: `drop` = what is left out, `split` = boxes whose inside is
    laid out piece by piece, so a page may end between any two pieces */
function printSeen(root: Element, drop: string, split: string): string {
  const copy = root.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return '';
  const was = [...root.querySelectorAll('*')], now = [...copy.querySelectorAll('*')];
  const out = new Set<Element>();
  was.forEach((e, i) => {
    const c = now[i]; if (!c) return;
    if (e instanceof HTMLSelectElement) { const s = document.createElement('span'); s.textContent = e.selectedOptions[0]?.textContent ?? ''; c.replaceWith(s, ' '); return; }
    if (e instanceof HTMLInputElement) {
      if (e.type === 'checkbox' || e.type === 'radio') { if (!e.checked) out.add(c.closest('label') ?? c); else c.remove(); return; }
      const s = document.createElement('span'); s.textContent = e.value; c.replaceWith(s, ' '); return;
    }
    if (e instanceof SVGElement || getComputedStyle(e).display === 'none' || drop && e.matches(drop)) { out.add(c); return; }
    if (e instanceof HTMLDetailsElement && c instanceof HTMLDetailsElement && !e.open) for (const k of [...c.children]) if (k.tagName !== 'SUMMARY') out.add(k);
  });
  for (const e of out) e.remove();
  for (const b of [...copy.querySelectorAll('button, a')]) {
    if (!b.textContent?.trim() && !b.querySelector('i')) { b.remove(); continue; }
    const s = document.createElement(b.tagName === 'A' ? 'span' : 'div');
    s.className = b.className; s.style.cssText = b instanceof HTMLElement ? b.style.cssText : '';
    s.append(...b.childNodes);
    b.replaceWith(s);
  }
  for (const e of copy.querySelectorAll('[id], [title]')) { e.removeAttribute('id'); e.removeAttribute('title'); }
  for (const e of copy.querySelectorAll('.wkday')) e.classList.add('whole');   // a day of the journal is never cut between pages
  const box = document.createElement('div');
  const walk = (e: Element): void => {
    for (const k of [...e.childNodes]) {
      if (k instanceof Element && split && k.matches(split)) walk(k);
      else if (k instanceof Element ? k.textContent?.trim() || k.querySelector('i, table') : k.textContent?.trim()) box.append(k);
    }
  };
  walk(copy);
  // a heading that everything under it was left out
  for (const h of [...box.children].reverse()) if (/^H[1-6]$/.test(h.tagName) && (!h.nextElementSibling || h.nextElementSibling.tagName <= h.tagName && /^H[1-6]$/.test(h.nextElementSibling.tagName))) h.remove();
  return box.innerHTML;
}
/** prints what is seen of a place, or says that there is nothing there */
async function printPlace(o: { title: string; root: Element | null; drop?: string; split?: string; css?: string; key: string; def?: Partial<PrintConf>; head?: string; noPdf?: boolean; limited?: Reader.Book[] }): Promise<void> {
  const html = o.root ? printSeen(o.root, o.drop ?? '', o.split ?? '') : '';
  if (!html) { toast('אין כאן מה להדפיס'); return; }
  await printText({ title: o.title, key: o.key, html: `<h1>${esc(o.head ?? o.title)}</h1>${html}`, css: PRINT_SEEN_CSS + (o.css ?? ''), ...(o.def ? { def: o.def } : {}), noPdf: o.noPdf === true, ...(o.limited ? { limited: () => o.limited ?? [] } : {}) });
}

/* ---------- the comparison shown (86-compare-tool.ts) ---------- */
function printCompare(): void {
  const body = $('#cmpBody'), root = body && $('.cmp5t, .cmp5u', body) ? body : null;
  void printPlace({
    title: CMPT.title, root, key: 'compare', split: '.cmp5u', def: { size: 12, side: 14 },
    noPdf: CMPT.noPdf, limited: CMPT.books,
    css: `.wpg .cmp5t{width:100%;border-collapse:collapse;table-layout:fixed;font:inherit}.wpg .cmp5t td,.wpg .cmp5t th{font-size:1em;padding:.25em .6em;border-width:0 0 .4pt;border-style:solid;border-color:#bbb;color:#000}
.wpg .cmp5t th *{font:inherit;display:inline}.wpg .cmp5t td.b{border-inline-start:.4pt solid #bbb}.wpg .cmp5t td.n,.wpg .cmp5t th:first-child{width:2.2em;padding-inline:0}.wpg .cur,.wpg .cur td{background:none}
.wpg p.same,.wpg p.diff{margin:0 0 .3em;color:#000}.wpg .n{font-size:.8em;color:#555;margin-inline-end:.5em}.wpg ins{text-decoration:none;font-weight:700;background:#dff0e5}.wpg del{background:#f9e2e1}.wpg .cmpgap,.wpg .cmpgap td{background:none;color:#555;text-align:center;font-size:.8em}
.wpg :is(del,ins).m{background:#fff4c2;font-weight:400;text-decoration:none}.wpg .cmpo{background:#f9e2e1}.wpg .cmpm{text-decoration:underline dotted #777}.wpg .cmpv{text-decoration:underline #b55}.wpg .cmpx{color:#777}.wpg .cmpsg{font-weight:700;color:#000;font-size:.8em}.wpg .cmpap{display:block;font-size:.8em;color:#222;margin:.1em 0 .3em}.wpg .cmpae{display:inline-block;margin-inline-end:1em}.wpg .cmpw{margin:0 0 .4em}.wpg .cmpwt{border-collapse:collapse;white-space:nowrap;font-size:.85em;margin:0 0 .4em}.wpg .cmpwt td{padding:0 .25em;text-align:center}.wpg .cmpwt th{font-size:.8em;font-weight:400;color:#555;padding-inline-end:.5em}.wpg .cmpwt td.k1{background:#fff4c2}.wpg .cmpwt td.k2{background:#f8c9c4}.wpg .cmpwt td.k4{background:#cdebd3}`,
  });
}

/* ---------- the results of the search ---------- */
const PRINT_RES = 2000;
async function printResults(): Promise<void> {
  const list = await srAllHits(PRINT_RES);
  const n = list.reduce((a, x) => a + x.hits.length, 0);
  if (!n) { toast('אין תוצאות להדפיס'); return; }
  let cat = '', html = '';
  for (const x of list) {
    if (x.cat && x.cat !== cat) { cat = x.cat; html += `<h2>${esc(cat)}</h2>`; }
    html += `<h3>${esc(x.f.title)}</h3>` + x.hits.map(r => { const ref = r.ref.startsWith(x.f.title) ? r.ref.slice(x.f.title.length).replace(/^[\s,\-–]+/, '') : r.ref; return `<p class="r">${ref ? `<b>${esc(ref)}</b> ` : ''}${r.snip}</p>`; }).join('');
  }
  const more = (SRCH.total || 0) > n ? `, כאן ${printNum(n)} הראשונות` : '';
  await printText({ title: 'תוצאות חיפוש', key: 'results', html: `<h1>תוצאות חיפוש</h1><p class="s">${esc((SRCH.stat || '').replace(/ · [^·]*שני[^·]*$/, '') + more)}</p>${html}`, css: '.wpg .s{color:#555}.wpg .r{margin:0 0 .45em}.wpg mark{background:none;color:inherit;font-weight:700}' });
}

/* ---------- the conversation with the AI (97-ai-chat.ts) ---------- */
function printChat(): void {
  const c = AICH.chat, turns = c ? c.turns.filter(t => t.a) : [];
  if (!c || !turns.length) { toast('אין כאן מה להדפיס'); return; }
  const html = turns.map(t => `<p class="q"><b>${esc(t.q)}</b></p>${aiHtml(t.a)}`).join('');
  void printText({ title: c.title, key: 'chat', html: `<h1>${esc(c.title)}</h1>${html}<p class="s">נכתב בידי AI, שעלול לטעות. יש לבדוק במקור.</p>`, css: '.wpg .q{margin:1.2em 0 .4em;color:#005873;break-after:avoid}.wpg .s{margin-top:1.4em;color:#555;font-size:.85em}.wpg blockquote{margin:.3em 1.2em}.wpg a{color:inherit;text-decoration:none}' });
}

/* ---------- the tools' sheets ---------- */
function printKept(): void {
  const { favs, bms } = keptRows();
  const row = (r: KeptRow): string => {
    if (r.kind === 'fav') { const where = libTrail(r.f).slice(0, -1).map(t => t.label).join(' › '); return `<p><b>${esc(r.f.title || r.f.name)}</b>${where ? ` <small>${esc(where)}</small>` : ''}</p>`; }
    return r.kind === 'bm' ? `<p><b>${esc(r.x.title || '')}</b> ${esc(r.x.label || '')}${r.x.quote ? ` <small>${esc(r.x.quote)}</small>` : ''}</p>` : '';
  };
  if (!favs.length && !bms.length) { toast('אין כאן מה להדפיס'); return; }
  void printText({ title: 'סימניות ומועדפים', key: 'kept', html: `<h1>סימניות ומועדפים</h1>${favs.length ? '<h2>ספרים מועדפים</h2>' + favs.map(row).join('') : ''}${bms.length ? '<h2>סימניות</h2>' + bms.map(row).join('') : ''}`, css: '.wpg small{color:#555}' });
}
function printCalDay(): void {
  const side = $('#calSide');
  void printPlace({
    title: $('.cdhead b', side ?? document)?.textContent ?? 'לוח שנה', root: side, key: 'calday', drop: '.cdhead, .cdlink, .cdadd, .cdmore', split: 'section', def: { size: 12, cols: 1 },
    head: [$('.cdhead b', side ?? document)?.textContent, $('.cdhead small', side ?? document)?.textContent?.replace(/^[^,]*, /, '')].filter(Boolean).join(' · '),
    css: '.wpg .cdz,.wpg .cdsh,.wpg .cdlearn{display:flex;flex-direction:row;border-radius:0;justify-content:space-between;gap:1em;width:auto;padding:.15em 0;margin:0;border:0;border-bottom:.4pt solid #ddd;background:none;font:inherit;color:#000}.wpg .cdit{padding:.1em 0;margin:0;background:none;border:0;color:#000;font:inherit}',
  });
}
/** the sections of ניהול זמן that are printed as they are seen; the money has a report of its own */
const PRINT_WORK: Record<string, { drop: string; split: string; css: string; land?: boolean }> = {
  log: { drop: '.wkbarrow select, .wkbarrow input, .wkchev', split: '.wkdays', css: '.wpg .wkday{margin:0 0 .6em}' },
  board: { drop: '', split: '', css: '.wpg .wkbc{min-height:62px;break-inside:avoid}.wpg .wkboard{gap:4px}.wpg .wkbf{padding:5px 9px}.wpg .wkbfacts{margin:.6em 0}', land: true },
  tasks: { drop: '.wktnav, .wktstar, .wktadd', split: '.wkt, .wktmain, .wktrows', css: '.wpg .wktrow{border:0;border-bottom:.4pt solid #ddd;border-radius:0;background:none;padding:.35em 0}' },
  seder: { drop: '[aria-pressed]', split: '.wksds', css: '' },
};
function printWork(): void {
  const sec = wkSec(), how = PRINT_WORK[sec.id];
  if (!how) { toast('אין כאן מה להדפיס'); return; }
  const list = sec.id === 'tasks' ? ', ' + wkListName(wkListKey()) : '';
  void printPlace({ title: `${WORK_NAME}: ${sec.name}${list}`, head: sec.name + list, root: $('#wkBody'), key: 'work-' + sec.id, drop: how.drop, split: how.split, css: how.css, def: { land: how.land === true, size: 11, side: 14 } });
}
function printCalc(): void {
  const sec = $('.cxsec.sel span')?.textContent ?? '';
  void printPlace({
    title: `חשבון ושיעורים: ${sec}`, head: sec, root: $('#cxBody .measbox .mres') ?? $('#cxBody'), key: 'calc', drop: '.cxgo, .cxnow, .cxmore:not([open]), .cxmore summary, .cxcard:has(.cxfound:empty), .cxtab td:last-child:not(.x)', split: '.cxgrid, .cxcard, .cxres, .cxday, .cxfound, .cxpick .cxpick', def: { size: 12 },
    css: '.wpg .mhead{font-weight:700;margin-bottom:.4em}.wpg .mop{display:flex;gap:1em;padding:.25em 0;border-bottom:.4pt solid #ddd}.wpg .mop>:first-child{min-width:9em}.wpg .cxpick{display:flex;gap:.4em;margin:.1em 0}.wpg .cxbig{color:#000}.wpg .cxrow{border-color:#ddd;background:none}',
  });
}
/** the window beside the book: about the book, and who cites the passage */
function printPanel(): void {
  const title = $('#ptitle')?.textContent ?? '', about = $('#panelbody .bka');
  if (about) {
    const f = LIB.files[ST.bookId ?? -1];
    void printPlace({ title: f ? `אודות הספר: ${f.title}` : title, head: 'אודות הספר', root: about, key: 'about', drop: '.bkafoot, .bkacopy, .bkawiki', split: '', css: '.wpg .bkag{display:grid;grid-template-columns:8em 1fr;gap:.45em 1em;font:inherit}.wpg .bkag *{color:#000}.wpg code{font:inherit;background:none;border:0;padding:0}' });
    return;
  }
  if ($('#srcl.loading, #srcl .loading')) { toast('הרשימה עוד נטענת'); return; }
  void printPlace({ title, root: $('#panelbody .vcpanel'), key: 'cited', drop: '.row', split: '#srcl, #wcList, .wcbk', css: '.wpg .res{border:0;background:none;padding:0;margin:0 0 .6em;color:#000;font:inherit;cursor:auto}.wpg .rt{font-weight:700;color:#005873}.wpg mark{background:none;color:inherit;font-weight:700}' });
}

/** What would be printed from here, or null: `at` = where the right click was, nothing = Ctrl+P, whatever is in front. */
function printTarget(at: Element | null): PrintTarget | null {
  const T = (name: string, run: () => void | Promise<void>): PrintTarget => ({ name, run });
  if ((at ? at.closest('#panel') : $('#panel.open')) && $('#panelbody .bka, #panelbody .vcpanel')) return T('הדפסה', printPanel);
  if (at && at.closest('#panel')) return null;
  if (toolSheetOn('cal')) return at && at.closest('#calSide') ? T('הדפסת היום הזה', printCalDay) : T('הדפסת הלוח', () => calPrintOpen());
  if (toolSheetOn('work')) return PRINT_WORK[wkSec().id] ? T('הדפסה', printWork) : null;
  if (toolSheetOn('mine')) {
    if (MINEAT.sec === 'kept') return T('הדפסה', printKept);
    if (MINEAT.sec === 'marks') return T('הדפסת ההערות', mlPrint);
    if (MINEAT.sec === 'notebooks' && MINEAT.arg && NB.id) return T('הדפסת המחברת', () => nbPrint(NB.id));
    return null;
  }
  if (toolSheetOn()) return null;
  const inPane = at ? !!at.closest('#side') : false;
  if (at ? at.closest('#aiPane') : aiOn() && S.side === 'search' && document.activeElement?.closest('#aiPane')) return T('הדפסת השיחה', printChat);
  if (at && at.closest('#sResBox')) return SRCH.total ? T('הדפסת התוצאות', printResults) : null;
  if (inPane || at && !at.closest('#view, #navrow, #main')) return null;
  const h = parseHash();
  if (h.calc != null) return T('הדפסה', printCalc);
  if (h['cmpt'] != null) return T('הדפסת ההשוואה', printCompare);
  if (h.gars != null) return GR.unit ? T('הדפסת הנוסחאות', () => grPrint(GR.unit, GR.host)) : null;
  if (h.sres != null) return SRCH.total ? T('הדפסת התוצאות', printResults) : null;
  if (h['aichat'] != null) return AICH.chat ? T('הדפסת השיחה', printChat) : null;
  if (h['write'] != null) { const w = wrPage(wrIdOf(h)); return w ? T('הדפסת החיבור', () => w.pages()) : null; }
  // another tool's tab has nothing to print: the results at its side are not what is in front of the user
  if (TABVIEWS.some(v => h[v.key] != null)) return null;
  const f = ST.bookId != null ? LIB.files[ST.bookId] : undefined;
  if (f) return ST.mode === 'pdf' && $('#pdfv') ? T('הדפסת הספר', () => pdfPrint()) : T('הדפסת הספר', () => printBook());
  if (!at && S.side === 'search') return aiOn() ? T('הדפסת השיחה', printChat) : SRCH.total ? T('הדפסת התוצאות', printResults) : null;
  return null;
}
/** Ctrl+P, and the row הדפסה of the book's menu */
function printHere(): void {
  const t = printTarget(null);
  if (t) void t.run(); else toast('אין כאן מה להדפיס');
}
