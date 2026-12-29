/* The text a commentary was written on, beside the commentary (the owner's request, Dec 29 2026, for every book that
   has one): with Rashi open as a book, the verses stand in a window of their own, first by the text as a translation
   is, with Rashi's own commentators around; and so the Gemara beside Tosafot. It is one more text of the view of many
   texts (82-mg-view.js): offered at the head of the list by the book's name, shown until the user closes it
   (`S.mgBaseOff`), dragged and closed as every window.
   Where the line links place it the engine's map serves. Where they do not — the more exact text of Rashi, which has
   none — it is placed by the addresses, the other way round: the commentary's map onto its text says which of its
   lines stand on which verse, so each of its places gets the verses its lines are on (a heading that holds several
   verses, "פסוקים א-ג", all of them). */

/** The book this one is a commentary or a translation of. */
function baseOf(f: Reader.Book | null | undefined): Reader.Book | null {
  if (!f || f.target == null || f.role === 'version') return null;
  const t = LIB.files[f.target];
  return t && t !== f ? t : null;
}
/** Is this window's book the text the book open was written on? */
function baseIs(k: Reader.Book | null | undefined, f: Reader.Book | null | undefined = MG.f): boolean { return !!k && baseOf(f) === k; }
/** Shown, until the user closes it. */
const baseShown = (): boolean => S.mgBaseOff !== true;
function baseSet(on: boolean): void { if (on) delete S.mgBaseOff; else S.mgBaseOff = true; }

type BaseBlock = { key: string; label: string; idx: number[]; v1?: number | null };
type BaseLine = { h?: unknown; addr?: number[] | null; ord?: number };
type BaseBook = { meta: Reader.Book; depth: number; units: { val: string; start: number; end: number }[]; E: BaseLine[] };
/** The maps already made, or on their way: a second asker waits for the first. */
const BASEMAPS = new WeakMap<object, Promise<void>>();
/** The map of a text onto the commentary on it, where the engine gave none: made of the commentary's map onto the text. */
function baseMap(c: { meta: Reader.Book }, b: BaseBook): Promise<void> {
  if (b.depth < 1 || !baseIs(c.meta, b.meta) || c.meta.id == null) return Promise.resolve();
  const m: Map<string, BaseBlock[]> = mapOnto(c, b);
  const was = BASEMAPS.get(m);
  if (was) return was;
  // (the engine's own map by the addresses knows only the unit, a whole chapter of verses for each of its lines:
  // it serves only where it is finer than that, as by the line links)
  if (b.units.some(u => (m.get(u.val) || []).some(x => x.key !== u.val))) {
    const same = baseMapSame(c.meta.id, b, m);
    BASEMAPS.set(m, same);
    return same;
  }
  const p = baseMapFill(c.meta.id, b, m);
  BASEMAPS.set(m, p);
  return p;
}
/** The line links tie a verse to one line of the commentary, often only the first on it (ספורנו, אבן עזרא): in a book of
    chapters and verses the other lines of that verse are on it too, and those of a verse with no link at all are on the
    verse of their address. */
async function baseMapSame(id: number, b: BaseBook, m: Map<string, BaseBlock[]>): Promise<void> {
  if (b.depth !== 2) return;
  const text: BaseBook = await loadBook(id, { quiet: true }), at = new Map<string, number>();
  if (text.depth === 1) text.E.forEach((e, i) => { const key = lineKey(text, e); if (key) at.set(key.replace('#', '.'), i); });
  for (const u of b.units) {
    const bls = m.get(u.val), verse = (key: string): string => key.split('#')[0] || key;
    if (!bls) continue;
    const on = new Map<string, Set<number>>();
    for (const x of bls) on.set(verse(x.key), new Set([...on.get(verse(x.key)) || [], ...x.idx]));
    const more: BaseBlock[] = [];
    for (let i = u.start; i < u.end; i++) {
      const l = b.E[i], key = l ? lineKey(b, l) : null, own = key ? at.get(verse(key)) : undefined;
      const its = key ? on.get(verse(key)) || (own == null ? undefined : [own]) : undefined;
      if (key && its && !bls.some(covers5(key))) more.push({ key, label: '', idx: [...its].sort((x, y) => x - y) });
    }
    if (more.length) m.set(u.val, [...bls, ...more]);
  }
}
async function baseMapFill(id: number, b: BaseBook, m: Map<string, BaseBlock[]>): Promise<void> {
  const text: BaseBook = await loadBook(id, { quiet: true });
  const back: Map<string, BaseBlock[]> = await mapOntoReady(b, text);
  /** unit of the commentary → its place there → the text's lines */
  const at = new Map<string, Map<string, Set<number>>>();
  for (const u of text.units) {
    const bls = back.get(u.val) || [];
    if (!bls.length) continue;
    for (let i = u.start; i < u.end; i++) {
      const e = text.E[i], key = e ? lineKey(text, e) : null;
      if (!key) continue;
      const cov = covers5(key);
      for (const x of bls) if (cov(x)) for (const j of x.idx) {
        const l = b.E[j], mine = l ? lineKey(b, l) : null, unit = b.units[unitIndexOfEntry(b, j)];
        if (!mine || !unit) continue;
        // (a book of chapters and verses: all the lines of a verse share its place; of chapters alone: each line its own)
        const place = b.depth >= 2 ? need(mine.split('#')[0], 'a place') : mine;
        const rows = at.get(unit.val) || new Map<string, Set<number>>();
        at.set(unit.val, rows);
        rows.set(place, (rows.get(place) || new Set<number>()).add(i));
      }
    }
  }
  for (const [u, rows] of at) m.set(u, [...rows].map(([key, set]) => ({ key, label: '', idx: [...set].sort((x, y) => x - y) })));
}
