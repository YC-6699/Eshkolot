/* The sages named in the Bavli of the library "אשכולות" (the owner's wish, Dec 2026: the names of the Tannaim and
   Amoraim marked, and a click on one tells who he is). The places are in the text itself, made with it
   (`eshkolot-library/fixes`), at a line's end: `<span class="es-nm" data-n="s-e:name|s-e:name">` — the first and
   last word of the line (counted as the word anchors count them, `eshAnUnits`) and the name as the books of
   reference write it ("רבי יוחנן", "רב חסדא", "אביי"). A name is found by its words alone, so one name may be borne
   by several sages: the popover says so, and offers the entries of that name in the two books of reference the
   library has — תולדות תנאים ואמוראים (Hyman) and the part סדר תנאים ואמוראים of סדר הדורות —, listed in
   `ui/public/eshkolot/sages.json` by their lines in Otzaria's books (`{books: {h, s: work}, names: {name: [[book,
   line, title], …]}}`); each line is checked before it is shown (the entry's title must stand there), so a newer
   version of those books leaves an entry out rather than show another one. Then the places of the name in this
   tractate, by daf.
   `S.shasNames`: 'mark' (the default: the names in another colour, and a click), 'click' (no colour, a click still
   tells) or 'off'. */

interface SgNameRow { s: number; e: number; n: string }
interface SagesData { books: Record<string, string>; names: Record<string, [string, number, string][]> }

/** The marks drawn now, the word clicked (found before the text can move under the mouse), the table once read. */
const ESH_NM: { ranges: Range[]; els: Element[]; at: { ev: MouseEvent | null; line: Element | null; k: number }; raf: number; data: SagesData | null; loading: Promise<SagesData | null> | null } = {
  ranges: [], els: [], at: { ev: null, line: null, k: -1 }, raf: 0, data: null, loading: null,
};

/** The setting, as a value this part knows. */
function eshNmMode(): 'mark' | 'click' | 'off' {
  const v = S.shasNames;
  return v === 'click' || v === 'off' ? v : 'mark';
}

/** The names a line of the Gemara holds. */
function eshNmRows(line: Element): SgNameRow[] {
  const out: SgNameRow[] = [];
  for (const sp of Array.from(line.querySelectorAll('.es-nm'))) {
    for (const it of (sp.getAttribute('data-n') || '').split('|')) {
      const m = /^(\d+)-(\d+):(.+)$/.exec(it);
      if (m) out.push({ s: Number(m[1]), e: Number(m[2]), n: m[3] || '' });
    }
  }
  return out;
}

/** Draws the colour of the names of every line shown (again: after the text is drawn, and when the setting changes). */
function eshNmDraw(): void {
  CSS.highlights.delete('es-nm');
  for (const el of ESH_NM.els) el.classList.remove('es-nmw');
  ESH_NM.ranges = [];
  ESH_NM.els = [];
  if (eshNmMode() !== 'mark' || !document.body.classList.contains('eshshas')) return;
  const lines = Array.from(document.querySelectorAll('#main .plain>p[data-i], #baseText .v[data-i]')).filter(l => l.querySelector('.es-nm'));
  for (const line of lines) {
    const us = eshAnUnits(line);
    for (const r of eshNmRows(line)) {
      for (let k = r.s; k <= r.e; k++) {
        const u = us[k];
        if (!u) continue;
        if ('el' in u) { u.el.classList.add('es-nmw'); ESH_NM.els.push(u.el); continue; }
        // the punctuation after a name keeps the text's colour
        let eo = u.eo;
        const from = u.en === u.sn ? u.so + 1 : 1;
        while (eo > from && !/[\u05D0-\u05EA\u0591-\u05C7]/.test(u.en.data.charAt(eo - 1))) eo--;
        const g = document.createRange();
        g.setStart(u.sn, u.so);
        g.setEnd(u.en, eo);
        ESH_NM.ranges.push(g);
      }
    }
  }
  if (ESH_NM.ranges.length) CSS.highlights.set('es-nm', new Highlight(...ESH_NM.ranges));
}

/** Draws them once the page has changed. */
function eshNmSoon(): void {
  if (ESH_NM.raf || !document.body.classList.contains('eshshas')) return;
  ESH_NM.raf = requestAnimationFrame(() => { ESH_NM.raf = 0; eshNmDraw(); });
}
new MutationObserver(muts => {
  if (!document.body.classList.contains('eshshas')) return;
  if (muts.some(m => m.target instanceof Element && !!m.target.closest('.plain, #baseText') && !m.target.closest('.mgc'))) eshNmSoon();
}).observe(document.documentElement, { childList: true, subtree: true });

/** The word clicked, found before anything else hears the click. */
function eshNmClickFirst(ev: MouseEvent): void {
  ESH_NM.at = { ev, line: null, k: -1 };
  const t = ev.target;
  if (!(t instanceof Element) || eshNmMode() === 'off' || !document.body.classList.contains('eshshas')) return;
  const line = t.closest('#main .plain>p[data-i], #baseText .v[data-i]');
  if (!line || !line.querySelector('.es-nm')) return;
  ESH_NM.at = { ev, line, k: eshAnWordAt(line, t, ev.clientX, ev.clientY) };
}
document.addEventListener('click', eshNmClickFirst, true);

/** A click on a name: who he may be, beside it (a word the manuscripts read otherwise shows its readings instead). */
function eshNmClick(ev: MouseEvent): void {
  const at = ESH_NM.at;
  if (at.ev !== ev || !at.line || at.k < 0) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const k = at.k;
  const min = eshGrMin();
  if (min >= 0 && eshGrRows(at.line).some(r => r.k >= min && r.s <= k && k <= r.e)) return;
  const row = eshNmRows(at.line).find(r => r.s <= k && k <= r.e);
  if (!row) return;
  const us = eshAnUnits(at.line);
  const a = us[row.s], z = us[row.e];
  if (!a || !z) return;
  const g = document.createRange();
  if ('el' in a) g.setStartBefore(a.el); else g.setStart(a.sn, a.so);
  if ('el' in z) g.setEndAfter(z.el); else g.setEnd(z.en, z.eo);
  void eshNmPop(g, row.n);
}
document.addEventListener('click', eshNmClick);

/** The table of the entries, read once from the program's files. */
function eshNmData(): Promise<SagesData | null> {
  if (ESH_NM.data) return Promise.resolve(ESH_NM.data);
  if (!ESH_NM.loading) {
    ESH_NM.loading = fetch('eshkolot/sages.json').then(r => r.ok ? r.json() : null).then((j: unknown) => {
      if (!j || typeof j !== 'object' || !('books' in j) || !('names' in j) || !j.books || typeof j.books !== 'object' || !j.names || typeof j.names !== 'object') return null;
      const books: Record<string, string> = {};
      for (const [k, v] of Object.entries(j.books)) if (typeof v === 'string') books[k] = v;
      const names: Record<string, [string, number, string][]> = {};
      for (const [k, v] of Object.entries(j.names)) {
        if (!Array.isArray(v)) continue;
        names[k] = v.filter((x: unknown): x is [string, number, string] => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'number' && typeof x[2] === 'string');
      }
      ESH_NM.data = { books, names };
      return ESH_NM.data;
    }).catch(() => null);
  }
  return ESH_NM.loading;
}

/** Letters only, for comparing a title with the line it should stand on. */
function eshNmLetters(s: string): string {
  return plainOfHtml(s).replace(/\([^)]*\)/g, '').replace(/[^א-ת]/g, '');
}

/** One entry of a book of reference, when its line is still that entry: [title, the book's short name, opening words, path, line]. */
async function eshNmEntry(f: Reader.Book, book: string, line: number, title: string): Promise<[string, string, string, string, number] | null> {
  const src = bookSrc(f);
  if (!src) return null;
  // Hyman's entry is a heading: its first line is the one after it
  const at = book === 'h' ? line + 1 : line;
  let a: Engine.BookAround | null = null;
  try { a = await DESK.call('book_around', { c: Object.assign({ title: f.title }, src), line: at, n: 0 }); } catch (err) { a = null; }
  if (!a) return null;
  const hit = a.lines.find(x => x.hit);
  if (!hit) return null;
  const want = eshNmLetters(title).slice(0, 12);
  const there = book === 'h' ? eshNmLetters(a.heads[a.heads.length - 1] || '') : eshNmLetters(hit.html);
  if (!want || !there.startsWith(want)) return null;
  let t = plainOfHtml(book === 's' ? hit.html.replace(/^<b>.*?<\/b>/, '') : hit.html).replace(/^[\s,.:]+/, '');
  const w = t.split(/\s+/).filter(Boolean);
  t = w.slice(0, 16).join(' ') + (w.length > 16 ? '…' : '');
  return [title, book === 'h' ? 'תולדות תנאים ואמוראים' : 'סדר הדורות', t, f.path, book === 'h' ? line + 1 : line];
}

/** The places of a name in the book shown, by daf: [daf, its first line, how many]. */
function eshNmPlaces(name: string): [string, number, number][] {
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const b: { E: { html?: string; h?: unknown; raw?: number }[]; units: { start: number; title?: string }[] } | undefined = f ? CACHE.get(f.id) : undefined;
  if (!b) return [];
  const out: [string, number, number][] = [];
  const key = ':' + name;
  b.E.forEach((e, i) => {
    const html = e.html;
    if (e.h || !html || !html.includes('es-nm')) return;
    const m = /<span class="es-nm" data-n="([^"]*)"><\/span>/.exec(html);
    if (!m) return;
    const n = (m[1] || '').split('|').filter(x => x.slice(x.indexOf(':')) === key).length;
    if (!n) return;
    const u = b.units[unitIndexOfEntry(b, i)];
    const daf = (u && u.title ? u.title : '').replace(/^דף\s+/, '');
    const last = out[out.length - 1];
    if (last && last[0] === daf) last[2] += n;
    else out.push([daf, Number(e.raw ?? i), n]);
  });
  return out;
}

/** The popover of a name: the entries of the books of reference, and its places in this tractate. */
async function eshNmPop(anchor: { getBoundingClientRect(): DOMRect }, name: string): Promise<void> {
  const places = eshNmPlaces(name);
  const total = places.reduce((s, x) => s + x[2], 0);
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const tr = f ? f.title.replace(/^(תלמוד בבלי|בבלי)\s+/, '').replace(/^מסכת\s+/, '') : '';
  const p = grPopAt(anchor, `<h4>${esc(name)}</h4>
    <div class="nmsec">בספרי העזר</div><div class="nml"><div class="loading">טוען…</div></div>
    <div class="nmsec">במסכת ${esc(tr)} · ${total === 1 ? 'פעם אחת' : total + ' פעמים'}</div>
    <div class="nmd">${places.map(x => `<button class="nmdaf" data-l="${x[1]}" title="${x[2] === 1 ? 'פעם אחת' : x[2] + ' פעמים'}">${esc(x[0])}</button>`).join('')}</div>
    <p class="nmnote">הזיהוי לפי השם בלבד: ייתכן שכמה חכמים נקראים בשם זה.</p>`);
  for (const d of Array.from(p.querySelectorAll<HTMLElement>('.nmdaf'))) {
    d.onclick = ev => {
      if (!f) return;
      grPopClose();
      const prm: Reader.Place = { p: f.path, l: d.dataset.l || '' };
      if (ev.ctrlKey || ev.metaKey) openInNewTab(prm); else go(prm);
    };
  }
  const data = await eshNmData();
  const rows = data ? data.names[name] || [] : [];
  const books: Record<string, Reader.Book | undefined> = {};
  if (data) for (const [k, work] of Object.entries(data.books)) books[k] = LIB.files.find(x => !!x.pack && x.pack.work === work);
  const got = await Promise.all(rows.slice(0, 12).map(([bk, line, title]) => {
    const book = books[bk];
    return book ? eshNmEntry(book, bk, line, title) : Promise.resolve(null);
  }));
  if (!p.isConnected) return;
  const box = p.querySelector('.nml');
  if (!box) return;
  const ok = got.filter((x): x is [string, string, string, string, number] => !!x);
  const none = !books.h && !books.s
    ? 'הספרים "תולדות תנאים ואמוראים" ו"סדר הדורות" אינם בספרייה.'
    : 'לא נמצא ערך בשם זה.';
  box.innerHTML = ok.length
    ? ok.map(x => `<div class="mesr" data-p="${esc(x[3])}" data-l="${x[4]}"><b>${esc(x[0])}</b> <span class="mesp">${esc(x[1])}</span>${x[2] ? `<div class="mesw">${esc(x[2])}</div>` : ''}</div>`).join('')
    : `<div class="mesw">${none}</div>`;
  for (const d of Array.from(box.querySelectorAll<HTMLElement>('.mesr'))) {
    d.onclick = ev => {
      grPopClose();
      const prm: Reader.Place = { p: d.dataset.p || '', l: d.dataset.l || '' };
      if (ev.ctrlKey || ev.metaKey) openInNewTab(prm); else go(prm);
    };
  }
}

SET_MORE.push(secs => {
  const text = secs.find(s => s.id === 'text');
  if (!text || !Array.isArray(text.groups)) return;
  const g = text.groups.find(x => x.name === 'נוסח');
  if (!g) return;
  g.rows.push(sel('shasNames', 'שמות החכמים בתלמוד בבלי', 'שמות התנאים והאמוראים בצבע אחר. לחיצה על שם מראה את ערכו בספרי העזר ואת מקומותיו במסכת',
    [['mark', 'מסומנים'], ['click', 'בלחיצה בלבד'], ['off', 'ללא']], { get: () => eshNmMode(), kw: 'חכמים תנאים אמוראים שמות גמרא' }));
});
