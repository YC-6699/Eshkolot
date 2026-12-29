/* The commentaries on a commentary: מזרחי, גור אריה, שפתי חכמים and the others on Rashi (the owner's rule, Dec 28 2026:
   they are Rashi's commentators and not the Torah's, so their passages are linked to Rashi's own words and only to
   them), and so מחוקקי יהודה on Ibn Ezra and נתינה לגר on Onkelos. Which book is one the line links tell (`over` of the
   engine's summary, otzlinks.rs), never its name. A click on a passage marks the words of Rashi it speaks of — in Rashi's
   window beside the verse, or in the text itself when Rashi is the book open —, a click on a word of Rashi marks the
   passages on it. The engine finds the words at the click (`gloss_links`, glosslinks.rs); the drawing is that of the
   words of a verse (85-word-links.ts). */

/** The commentaries on commentaries: by the title, the titles of those it is on (as `norm` writes them). */
const GLOSS: { on: Map<string, string[]>; list: unknown; by: Map<string, Reader.Book[]> } = { on: new Map(), list: null, by: new Map() };
/** What the engine's summary of the line links says (33-desktop.js). */
function glossSet(over: [string, string][]): void {
  GLOSS.on = new Map();
  for (const [a, b] of over) { const k = norm(a); GLOSS.on.set(k, [...GLOSS.on.get(k) || [], norm(b)]); }
  GLOSS.list = null;
}

/** The commentaries on this book, itself a commentary on a book of the Bible. */
function glossOn(f: Reader.Book): Reader.Book[] {
  const base = f.target == null ? undefined : LIB.files[f.target];
  if (!GLOSS.on.size || !base || corpusOf(base) !== 'תנך') return [];
  if (GLOSS.list !== LIB.files) {
    GLOSS.list = LIB.files;
    GLOSS.by = new Map();
    // (a title that several books bear is the first of them, as the line links take it)
    for (const [a, on] of GLOSS.on) { const k = otzFilesNamed(a)[0]; if (k) for (const b of on) GLOSS.by.set(b, [...GLOSS.by.get(b) || [], k]); }
  }
  return (GLOSS.by.get(norm(f.title)) || []).filter(k => k !== f);
}
const glossOver = (id: number): string[] => { const f = LIB.files[id]; return f && GLOSS.on.get(norm(f.title)) || []; };
/** Is this book, shown beside the text, a commentary on a commentary: on the book open itself, or on one of its own? */
function glossIs(id: number): boolean {
  const f = MG.f;
  if (!f) return false;
  const on = glossOver(id);
  return on.includes(norm(f.title)) || on.length > 0 && childMetas(f).some(k => !!k && on.includes(norm(k.title)));
}

/** A commentary on a commentary placed on it. The edition shown may put several verses together (פסוקים א–ג), and a
    book whose own headings do not lead to it is placed through the verse both of them are on. */
const GLOSSMAPS = new WeakSet<object>();
type GlossBlock = { key: string; label: string; idx: number[]; v1?: number | null };
async function glossMap(c: { meta: Reader.Book }, b: { meta: Reader.Book; depth: number; units: { val: string }[]; E: { h?: unknown; addr?: number[] | null }[] }): Promise<void> {
  if (b.depth < 2 || !glossOn(b.meta).includes(c.meta)) return;
  const m: Map<string, GlossBlock[]> = mapOnto(c, b);
  if (GLOSSMAPS.has(m)) return;
  GLOSSMAPS.add(m);
  if (!b.units.some(u => (m.get(u.val) || []).length) && b.meta.target != null) {
    const text = await loadBook(b.meta.target, { quiet: true });
    const through: Map<string, GlossBlock[]> = await mapOntoReady(c, text);
    for (const [u, bls] of through) m.set(u, bls.filter(x => x.key.includes('#')).map(x => ({ ...x, key: x.key.replace('#', '.'), v1: null })));
  }
  const have = new Map<string, number[]>();
  for (const e of b.E) if (!e.h && e.addr && e.addr.length >= 2) {
    const [ch, v] = e.addr;
    if (ch == null || v == null) continue;
    const vs = have.get(String(ch)) || [];
    if (vs[vs.length - 1] !== v) vs.push(v);
    have.set(String(ch), vs);
  }
  for (const bls of m.values()) for (const x of bls) {
    const at = /^(\d+)\.(\d+)$/.exec(x.key), vs = at && have.get(at[1] || '');
    if (!at || !vs || vs.includes(Number(at[2]))) continue;
    const before = vs.filter(v => v < Number(at[2])).pop();
    if (before != null) x.key = `${at[1]}.${before}`;
  }
}

/** A commentary shown whose words are spoken of: its lines of this chapter, those on the place at hand, and where
    each is drawn. */
interface GlossText { lines: Engine.WordLine[]; at: number[]; box: (i: number) => Element | null }
/** Does a block of a book beside the text stand on this line of it? */
function glossCovers(b: WlBook, i: number): ((x: { key: string; v1?: number | null }) => boolean) | null {
  const e = b.E[i], key = e ? lineKey(b, e) : null;
  return key ? covers5(key) : null;
}
function glossText(id: number, i: number, maps: WlMaps): GlossText | null {
  const b = wlBook();
  if (!b || !MG.f) return null;
  const cov = glossCovers(b, i);
  if (!cov) return null;
  const lines: Engine.WordLine[] = [], at: number[] = [];
  if (id === MG.f.id) {
    const u = b.units[unitIndexOfEntry(b, i)], e = b.E[i], sec = e && String(lineKey(b, e)).split('#')[0];
    if (!u) return null;
    for (let n = u.start; n < u.end; n++) {
      const l = b.E[n];
      if (!l || l.h) continue;
      lines.push({ i: n, html: l.html });
      if (String(lineKey(b, l)).split('#')[0] === sec) at.push(n);
    }
    return { lines, at, box: n => document.querySelector(`#baseText .v[data-i="${n}"]`) };
  }
  const m = maps.get(id);
  if (!m || !m.c) return null;
  for (const x of m.m) for (const ci of x.idx) {
    const l = m.c.E[ci];
    if (!l || l.h) continue;
    if (!lines.some(z => z.i === ci)) lines.push({ i: ci, html: l.html });
    if (cov(x) && !at.includes(ci)) at.push(ci);
  }
  return { lines, at, box: n => document.querySelector(`#mg2 .mgc[data-cid="${id}"] .mgl[data-ci="${n}"]`) };
}
/** What the engine finds: the words of the commentary `id` that the passages of the books `kids` on this place speak of. */
async function glossAsk(id: number, i: number, kids: number[]): Promise<{ ids: number[]; t: GlossText; r: Engine.WordLinks } | null> {
  const b = wlBook(), u = b && b.units[unitIndexOfEntry(b, i)];
  if (!b || !u) return null;
  const maps: WlMaps = await mgMapsOf(b, u), t = glossText(id, i, maps), cov = glossCovers(b, i);
  if (!t || !cov || !t.at.length) return null;
  const ids: number[] = [], books: Engine.WordLinksBook[] = [];
  for (const k of kids) {
    const m = maps.get(k), rows: Engine.WordRow[] = [];
    if (!m || !m.c) continue;
    // (a line of a whole chapter speaks of no word here, but of a verse it does: '1.5' where the text is divided so)
    for (const x of m.m) if (/[#.]/.test(x.key) && cov(x)) for (const ci of x.idx) {
      const l = m.c.E[ci];
      if (l && !l.h && !rows.some(r => r.i === ci)) rows.push({ i: ci, html: l.html });
    }
    if (rows.length) { ids.push(k); books.push({ title: LIB.files[k]?.title || '', rows: rows.sort((x, y) => x.i - y.i) }); }
  }
  if (!books.length) return null;
  return { ids, t, r: await DESK.call('gloss_links', { title: LIB.files[id]?.title || '', lines: t.lines, at: t.at, books }) };
}

/** The books shown, by their numbers. */
const glossShown = (): number[] => MG.kids.flatMap((k: Reader.Book) => k.id ?? []);

/** The passages of the commentaries shown on a commentary that speak of a word of it (its line `ci`; the text's own line
    `i` when it is the book open). */
async function glossMarks(id: number, i: number, us: WlUnit[], k: number, ci = i): Promise<WlMark[]> {
  const name = norm(LIB.files[id]?.title || '');
  const kids = glossShown().filter(x => glossOver(x).includes(name));
  const a = kids.length ? await glossAsk(id, i, kids) : null;
  const line = a?.r.lines.find(l => l.i === ci), w = line ? wlPlaces(line.words, us).indexOf(k) : -1;
  if (!a || w < 0) return [];
  return a.r.books.flatMap((b, x) => b.links.filter(l => l.i === ci && l.s <= w && w <= l.e).map(l => ({ id: a.ids[x] ?? -1, ci: l.c })));
}
/** A click on a word of a commentary in its window: the passages on it. */
async function glossWord(id: number, i: number, us: WlUnit[], k: number, ci: number): Promise<void> {
  const n = WLINKS.n, marks = await glossMarks(id, i, us, k, ci);
  if (n !== WLINKS.n || !marks.length) return;
  WLINKS.line = i;
  WLINKS.marks = marks;
  wlShow();
}

/** A click on a passage of a commentary on a commentary: the words there that it speaks of. */
async function glossPassage(id: number, pass: HTMLElement): Promise<void> {
  const f = MG.f, n = WLINKS.n, ci = Number(pass.dataset['ci']), art = pass.closest('.mgc');
  if (!f || !art) return;
  const on = glossOver(id), i = wlVerseOf(art);
  const over = on.includes(norm(f.title)) ? [f.id ?? -1] : glossShown().filter(x => on.includes(norm(LIB.files[x]?.title || '')));
  for (const x of over) {
    const a = await glossAsk(x, i, [id]);
    if (n !== WLINKS.n) return;
    const mine = a ? a.r.books[0]?.links.filter(l => l.c === ci) || [] : [];
    if (!a || !mine.length) continue;
    pass.classList.add('es-anc');
    let first: Element | null = null;
    for (const l of a.r.lines) {
      const spans = mine.filter(z => z.i === l.i).map((z): [number, number] => [z.s, z.e]);
      if (!spans.length) continue;
      const home = document.querySelector(`#mg2 .mgc[data-cid="${x}"]`);
      if (x !== f.id && home && !a.t.box(l.i)) home.querySelectorAll('.mgz').forEach(mgFill);
      const box = a.t.box(l.i), w = box && wlPaint(box, l.words, spans);
      first = first || w;
    }
    if (!first) continue;
    if (x === f.id) eshAnBring(first); else glossBring(first);
  }
}
/** Brings a word marked in a commentary's window into the words seen there; the page itself does not move. */
function glossBring(w: Element): void {
  const tb = w.closest('.mgtb');
  if (!tb || w.closest('.mgin,.wide')) return;
  const h = CSS.highlights.get('es-an'), x = h && Array.from(h)[0];
  let r = w.getBoundingClientRect();
  if (x) { const g = document.createRange(); g.setStart(x.startContainer, x.startOffset); g.setEnd(x.endContainer, x.endOffset); r = g.getBoundingClientRect(); }
  const t = tb.getBoundingClientRect();
  if (r.top < t.top || r.bottom > t.bottom) tb.scrollTop += r.top - t.top - tb.clientHeight * 0.25;
}
