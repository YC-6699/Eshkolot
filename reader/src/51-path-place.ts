// The path under the tabs says where the reading is (the owner's request, Dec 27 2026): while a book is scrolled —
// the text alone or with other texts — the chapter, the section, the verse and the portion in the path (51-navrow.js,
// 85-eshkolot-tanakh.ts) follow the line at the top, and never stay at the place that was opened. In the books of the
// Bible the verse is a step of its own, with its arrows and the list of the chapter's verses.

/** what this part reads of a parsed book */
interface PathBook {
  E: { h?: unknown; ord?: number | null; raw: number }[];
  units: { start: number; end: number; title?: string }[];
  parsha?: { name: string; u: number; k: string | null; i: number }[];
}

/** A number in the path, as the books write their chapters: the letters alone, "פסוק א", "פסוק יב" (the owner's wish, Dec 28 2026). */
function pathNum(n: number): string { return heb(n).replace(/["']/g, ''); }

/** The first line of text of a unit (its headings passed over), or its start. */
function navFirstLine(b: PathBook, n: number): number {
  const u = b.units[n];
  if (!u) return 0;
  for (let i = u.start; i < u.end; i++) if (b.E[i] && !b.E[i]?.h) return i;
  return u.start;
}

/** Whether a line is a verse with a number of its own (`lineAlone`, 01-core.js: only in the books of the Bible). */
function navIsVerse(b: PathBook, i: number): boolean {
  const e = b.E[i];
  return !!e && !e.h && !!e.ord && !!lineKey(b, e) && !lineAlone(b, i);
}

/** The step of the verse, after the chapter's (from `navCrumbs`); empty where the book has no verses. */
function navVerseHtml(b: PathBook | null): string {
  if (!b || !navIsVerse(b, NAV.at)) return '';
  return crSep() + `<span class="crstep" id="crVsStep"><button class="crar" data-vs="-1" title="הפסוק הקודם">${ICON('prev')}</button><button class="cr crhere" id="crVs" title="פסוקי הפרק"></button><button class="crar" data-vs="1" title="הפסוק הבא">${ICON('next')}</button></span>`;
}

/** The verse step's buttons. */
function navVerseWire(b: PathBook | null): void {
  const st = $('#crVsStep'), bt = $('#crVs');
  if (!st || !bt || !b) return;
  $$('[data-vs]', st).forEach(x => { x.onclick = () => navVerseStep(b, Number(x.dataset.vs)); });
  bt.onclick = () => {
    const u = b.units[ST.unit];
    if (!u) return;
    const list: { i: number; n: number; on: boolean; title: string; label: string }[] = [];
    for (let i = u.start; i < u.end; i++) {
      const n = b.E[i]?.ord;
      if (n && navIsVerse(b, i)) list.push({ i, n, on: i === NAV.at, title: 'פסוק ' + pathNum(n), label: pathNum(n) });
    }
    crTens(bt, list, false, (x: { i: number }) => navLineGo(b, x.i));
  };
}

/** The verse before or after the one at hand, over the chapter's end too. */
function navVerseStep(b: PathBook, d: number): void {
  let i = NAV.at + d;
  while (b.E[i]?.h) i += d;
  if (b.E[i]) navLineGo(b, i);
}

/** Goes to a line of the book shown: scrolled to where it is drawn, else its unit is opened. */
function navLineGo(b: PathBook, i: number): void {
  if ($(`#baseText .v[data-i="${i}"]`)) { mgSelect(i, { user: true, scroll: true }); return; }
  if (ST.mode === 'plain' && plainLineTop(i)) return;
  const e = b.E[i];
  if (e) go(place({ u: unitIndexOfEntry(b, i), k: lineKey(b, e), l: null }));
}

/** The place at hand is this line: the steps of the path say it. The unit's own step is drawn anew by `navUnitSoft`. */
function navPlaceAt(i: number): void {
  const b: PathBook | null = NAV.b;
  if (!b || !b.E[i]) return;
  NAV.at = i;
  const vs = $('#crVs'), n = b.E[i]?.ord;
  if (vs && n) vs.textContent = 'פסוק ' + pathNum(n);
  const st = $('#crVsStep');
  if (st) $$<HTMLButtonElement>('[data-vs]', st).forEach(x => { x.disabled = x.dataset.vs === '1' ? i >= b.E.length - 1 : i <= navFirstLine(b, 0); });
  if (NAV.subs.length) {
    let k = 0;
    NAV.subs.forEach((s: number, j: number) => { if (s <= i) k = j; });
    if (k !== NAV.sub) { NAV.sub = k; navSubShow(); }
  }
  mamCrumbShow();
  shasCrumbShow();
  // the portions of a book that marks them its own way (barBuild, 01-core.js)
  const sel = $<HTMLSelectElement>('#selParsha');
  if (sel && b.parsha) {
    let k = -1;
    b.parsha.forEach((p, j) => { if (p.i <= i) k = j; });
    sel.value = k < 0 ? '' : String(k);
  }
}

/** The reading went into another unit of a book drawn as one run: the tab and the path say that unit. */
function navUnitSoft(f: Reader.Book, b: PathBook): void {
  const t = S.tabs && S.tabs[S.tabIdx];
  if (t) { t.params = parseHash(); t.title = tabTitle(t.params); save(); drawTabs(); }
  // the list of the portions stands in the path, which is drawn anew: it is the book's own, so it goes back to its place
  const portions = $('#selParsha');
  navCrumbs(f, b);
  const path = $('#crumbs2');
  if (portions && path && !portions.isConnected) { path.appendChild(portions); navPlaceAt(NAV.at); }
}

/** The address says the line at hand, with nothing opened (the view stays as it is). */
function navHashAt(key: string | null): void {
  if (placeWaits()) return;
  ST.sel = key;
  // the line of a search result stays in the address while its chapter is read: a tab come back to marks its words again
  const b: PathBook | null = NAV.b, u = b ? b.units[ST.unit] : null, at = b && ST.hl && ST.line != null ? rawToEntry(b, ST.line) : -1;
  const l = u && at >= u.start && at < u.end ? ST.line : null;
  placeKeep('#' + Object.entries(place({ k: key, l })).filter(([, x]) => x != null && x !== '').map(([a, x]) => a + '=' + encodeURIComponent(String(x))).join('&'));
}

/* only the unit being read is printed, not the ones around it that the run has drawn */
window.addEventListener('beforeprint', () => {
  document.querySelectorAll<HTMLElement>('#baseText > .mgu, #content > .plain > [data-u]').forEach(x => { x.classList.toggle('noprint', x.dataset.u !== String(ST.unit)); });
});
window.addEventListener('afterprint', () => { document.querySelectorAll('.noprint').forEach(x => { x.classList.remove('noprint'); }); });
