/* The words of a verse that each passage beside it speaks of, in the books of the Bible (the owner's request, Dec 28
   2026: Rashi first, then every commentary, and Onkelos word for word). The view is the one the Bavli of אשכולות has
   (85-eshkolot-anchors.ts), and its marks are the same: a click on a word of the verse marks the passages of the
   commentaries shown that speak of it, and in a targum that goes word for word its own word; a click on a passage
   marks its words in the verse, and on a word of such a targum the word it translates.
   Nothing is kept in the books: the engine finds the words at the click (`word_links`, wordlinks.rs / wordtargum.rs)
   from the verse and what is written on it. It names a word by its number in the line and gives the line's words, by
   which it is found in what is drawn (`wlPlaces`: vowels or cantillation hidden, a note's mark or a verse's number
   between the words change nothing). A passage whose words are not surely found stays on its verse, as before.
   A commentary on a commentary (מזרחי on Rashi) is linked to the words of that one alone: 85-gloss-links.ts.
   With a commentary open as a book and the verses beside it, the other way round: 85-base-words.ts. */

/** A word drawn on the page: its letters, and where it is. */
interface WlUnit { t: string; sn: Text; so: number; en: Text; eo: number }
/** A passage that speaks of the word chosen: its book, its line there, and the word of it (a targum's). */
interface WlMark { id: number; ci: number; own?: number; words?: string[]; part?: WlPart }
/** A passage that is only a part of its line: the bold words (`<b>`) it begins at, and those the next begins at. */
type WlPart = [number, number | null];

/** What is used here of a book as the view keeps it (`MG.b`, `MG.maps`, 82-mg-view.js: plain JS with no types yet). */
interface WlEntry { html: string; h?: unknown }
interface WlBook { units: { start: number; end: number }[]; E: (WlEntry | undefined)[] }
type WlMaps = Map<number, { c: WlBook | null; m: { key: string; idx: number[]; v1?: number | null }[] }>;
const wlBook = (): WlBook | null => MG.b;

/** What the word chosen marks: the verse (its `data-i`) and the passages, marked again after the windows are drawn;
    `n` tells an answer that came after another click. */
const WLINKS: { line: number; marks: WlMark[]; n: number } = { line: -1, marks: [], n: 0 };
/** The word under the click, found before anything else hears it (as `ESH_AN_AT`). */
const WLINKS_AT: { ev: MouseEvent | null; box: HTMLElement | null; us: WlUnit[]; k: number } = { ev: null, box: null, us: [], k: -1 };

const wlOn = (): boolean => !!MG.f && !!MG.b && !document.body.classList.contains('eshshas') && (corpusOf(MG.f) === 'תנך' || glossOn(MG.f).length > 0 || !!baseWordsOf());

/** The words drawn in a line: runs between spaces and maqafs that have Hebrew letters, without the notes and numbers. */
function wlUnits(root: Element): WlUnit[] {
  const out: WlUnit[] = [];
  let cur: WlUnit | null = null;
  const flush = (): void => {
    if (cur) { cur.t = cur.t.normalize('NFKD').replace(/[^א-ת]/g, ''); if (cur.t) out.push(cur); }
    cur = null;
  };
  const walk = (n: Node): void => {
    for (const c of Array.from(n.childNodes)) {
      if (c instanceof Text) {
        for (const m of c.data.matchAll(/[\s־]+|[^\s־]+/g)) {
          const at = m.index;
          if (/^[\s־]/.test(m[0])) { flush(); continue; }
          if (cur) { cur.en = c; cur.eo = at + m[0].length; cur.t += m[0]; }
          else cur = { t: m[0], sn: c, so: at, en: c, eo: at + m[0].length };
        }
      } else if (c instanceof Element) {
        if (c.matches('sup,.footnote,.vn,.vnb')) continue;
        if (c.tagName === 'BR') flush();
        walk(c);
      }
    }
  };
  walk(root);
  flush();
  return out;
}

/** For each of the engine's words of a line, its place among the words drawn, or -1: the two lists in their order. */
function wlPlaces(words: string[], us: WlUnit[]): number[] {
  const n = words.length, m = us.length;
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const at = (i: number, j: number): number => best[i]?.[j] ?? 0;
  for (let i = n - 1; i >= 0; i--) {
    const row = need(best[i], 'a row');
    for (let j = m - 1; j >= 0; j--) row[j] = words[i] === us[j]?.t ? 1 + at(i + 1, j + 1) : Math.max(at(i + 1, j), at(i, j + 1));
  }
  const out = new Array<number>(n).fill(-1);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (words[i] === us[j]?.t) { out[i] = j; i++; j++; } else if (at(i + 1, j) >= at(i, j + 1)) i++; else j++;
  }
  return out;
}

/** The number of the drawn word at a point of the page, or -1. */
function wlUnitAt(us: WlUnit[], x: number, y: number): number {
  const p = document.caretRangeFromPoint(x, y);
  if (!p) return -1;
  return us.findIndex(u => {
    const r = document.createRange();
    r.setStart(u.sn, u.so);
    r.setEnd(u.en, u.eo);
    return r.isPointInRange(p.startContainer, p.startOffset);
  });
}

/** Marks words first..last of a drawn line, beside what is marked already; the first one's element. */
function wlPaint(box: Element, words: string[], spans: [number, number][]): Element | null {
  const us = wlUnits(box), places = wlPlaces(words, us);
  const old = CSS.highlights.get('es-an');
  const h = new Highlight(...(old ? Array.from(old) : []));
  let first: Element | null = null;
  for (const [s, e] of spans) for (let k = s; k <= e; k++) {
    const u = us[places[k] ?? -1];
    if (!u) continue;
    h.add(new StaticRange({ startContainer: u.sn, startOffset: u.so, endContainer: u.en, endOffset: u.eo }));
    first = first || u.sn.parentElement;
  }
  CSS.highlights.set('es-an', h);
  return first;
}

/** The engine's last answer for a whole verse, kept while the verse and what stands on it are the same: with a hundred
    commentaries open asking takes a while, and the next word of that verse needs nothing new. */
const WLINKS_KEPT: { b: WlBook | null; key: string; r: Promise<Engine.WordLinks> | null } = { b: null, key: '', r: null };

/** What the engine finds for a verse: the books asked (`only`: one of them), each with its passages on it. */
async function wlAsk(i: number, only?: number): Promise<{ ids: number[]; r: Engine.WordLinks } | null> {
  const b = wlBook();
  const u = b && b.units[unitIndexOfEntry(b, i)], e = b && b.E[i];
  const key = b && e ? lineKey(b, e) : null;
  if (!b || !u || !key) return null;
  const cov = covers5(key), sec = key.split('#')[0];
  // the line of a verse of this chapter, by its number
  const at = (v: number): number | undefined => {
    for (let n = u.start; n < u.end; n++) { const l = b.E[n]; if (l && lineKey(b, l) === sec + '#' + v) return n; }
    return undefined;
  };
  const ids: number[] = [], books: Engine.WordLinksBook[] = [];
  const maps: WlMaps = await mgMapsOf(b, u);
  for (const [id, m] of maps) {
    if (!m.c || only != null && id !== only || glossIs(id)) continue;
    const rows: Engine.WordRow[] = [];
    // (what stands on the whole chapter speaks of no word of this verse)
    for (const x of m.m) if (x.key.includes('#') && cov(x)) for (const ci of x.idx) {
      const l = m.c.E[ci];
      if (!l || l.h || rows.some(r => r.i === ci)) continue;
      const v = Number(x.key.split('#')[1]), on = x.v1 && x.v1 > v ? [at(v), at(x.v1)] : [];
      rows.push({ i: ci, html: l.html, on: on[0] != null && on[1] != null ? [on[0], on[1]] : null });
    }
    if (rows.length) { ids.push(id); books.push({ title: LIB.files[id]?.title || '', rows }); }
  }
  if (!books.length) return null;
  const kept = i + '|' + books.map((x, n) => ids[n] + ':' + x.rows.map(r => r.i).join()).join(';');
  if (only == null && WLINKS_KEPT.r && WLINKS_KEPT.b === b && WLINKS_KEPT.key === kept) return { ids, r: await WLINKS_KEPT.r };
  const lines: Engine.WordLine[] = [];
  for (let n = u.start; n < u.end; n++) { const l = b.E[n]; if (l && !l.h) lines.push({ i: n, html: l.html }); }
  const r = DESK.call('word_links', { lines, at: i, books });
  if (only == null) {
    Object.assign(WLINKS_KEPT, { b, key: kept, r });
    r.catch(() => { if (WLINKS_KEPT.r === r) WLINKS_KEPT.r = null; });
  }
  return { ids, r: await r };
}

/** Puts into a window the piece that has a line of its commentary, where it still waits to be seen (`mgLazy`). */
function wlFill(art: Element, ci: number): void {
  for (const z of Array.from(art.querySelectorAll<HTMLElement>('.mgz'))) {
    const x: [number, string][] | undefined = MGZ.lines.get(Number(z.dataset['z']));
    if (x?.some(l => l[0] === ci)) mgFill(z);
  }
}
/** Marks the passages of the word chosen in their windows, each brought to the top of its own window's words. */
function wlShow(): void {
  // every window is marked, then all are measured, then scrolled: a hundred windows are laid out once and not a hundred times
  const seen: { first: Element; tb: Element }[] = [];
  for (const art of Array.from(document.querySelectorAll<HTMLElement>('#mg2 .mgc[data-cid]'))) {
    const mine = WLINKS.marks.filter(m => String(m.id) === art.dataset['cid']);
    let first: Element | null = null;
    for (const m of mine) {
      const sel = `.mgl[data-ci="${m.ci}"]`;
      if (!art.querySelector(sel) && !art.classList.contains('mgin')) wlFill(art, m.ci);
      const p = art.querySelector(sel);
      if (!p) continue;
      if (m.own == null || !m.words) { const w = wlMarkPassage(p, m.part); first = first || w; }
      else { const w = wlPaint(p, m.words, [[m.own, m.own]]); first = first || w; }
    }
    // only the window's own words are scrolled: with many windows the page itself must stay where it is
    const tb = art.querySelector('.mgtb');
    if (first && tb && !art.matches('.mgin,.wide')) seen.push({ first, tb });
  }
  const by = seen.map(({ first, tb }) => {
    const r = first.getBoundingClientRect(), t = tb.getBoundingClientRect();
    return r.top < t.top || r.bottom > t.bottom ? r.top - t.top - 6 : 0;
  });
  seen.forEach(({ tb }, n) => { if (by[n]) tb.scrollTop += by[n] ?? 0; });
}

/** Where a passage that is a part of its line begins and ends in what is drawn. */
function wlPartRange(p: Element, [from, to]: WlPart): StaticRange | null {
  const bs = Array.from(p.querySelectorAll('b')).filter(x => !x.closest('sup,.footnote'));
  const r = document.createRange(), b0 = bs[from], b1 = to == null ? null : bs[to];
  r.selectNodeContents(p);
  if (from && !b0 || to != null && !b1) return null;
  if (from && b0) r.setStartBefore(b0);
  if (b1) r.setEndBefore(b1);
  return new StaticRange(r);
}
/** Marks a passage: its line, or its part of the line; what is brought into view. */
function wlMarkPassage(p: Element, part: WlPart | undefined): Element {
  const r = part && wlPartRange(p, part);
  if (!part || !r) { p.classList.add('es-anc'); return p; }
  const h = CSS.highlights.get('wl-part') || new Highlight();
  h.add(r);
  CSS.highlights.set('wl-part', h);
  return p.querySelectorAll('b')[part[0]] || p;
}

function wlClear(): void {
  CSS.highlights.delete('wl-part');
  eshAnClear();
  WLINKS.line = -1;
  WLINKS.marks = [];
}

/** A click on a word of the verse: what is written on it. */
async function wlWord(i: number, us: WlUnit[], k: number): Promise<void> {
  const n = WLINKS.n;
  const t = baseWordsOf(), box = WLINKS_AT.box;
  if (MG.f && (t || glossOn(MG.f).length)) {
    // a commentary is the book open: what is written on its word, and the words of the verse beside it that it speaks of
    const [on, its] = await Promise.all([glossMarks(MG.f.id ?? -1, i, us, k), t && box ? baseMarks(t, i, box, us, k) : []]);
    if (n !== WLINKS.n || !on.length && !its.length) return;
    WLINKS.line = i;
    WLINKS.marks = [...on, ...its];
    wlShow();
    return;
  }
  const a = await wlAsk(i);
  if (!a || n !== WLINKS.n) return;
  const line = a.r.lines.find(l => l.i === i);
  const w = line ? wlPlaces(line.words, us).indexOf(k) : -1;
  if (w < 0) return;
  WLINKS.line = i;
  WLINKS.marks = a.r.books.flatMap((b, x) => b.links.filter(l => l.i === i && l.s <= w && w <= l.e).map(l => {
    const m: WlMark = { id: a.ids[x] ?? -1, ci: l.c };
    const ws = b.words.find(z => z.i === l.c);
    if (l.own != null && ws) { m.own = l.own; m.words = ws.words; }
    if (l.part) m.part = l.part;
    return m;
  }));
  // nothing is painted in the text for a click on its word (the owner's wish, Dec 23 2026): only its passages
  wlShow();
}

/** A click on a passage: its words in the verse; on a word of a targum that goes word for word, the word it translates. */
async function wlPassage(i: number, id: number, pass: HTMLElement, us: WlUnit[], k: number, x: number, y: number): Promise<void> {
  const n = WLINKS.n, p = document.caretRangeFromPoint(x, y), ci = Number(pass.dataset['ci']);
  const a = await wlAsk(i, id);
  const b = a?.r.books[0];
  if (!a || !b || n !== WLINKS.n) return;
  const ws = b.words.find(z => z.i === ci);
  const own = ws ? wlPlaces(ws.words, us).indexOf(k) : -1;
  // of several passages in one line, the one clicked
  const inPart = (part: WlPart): boolean => {
    const s = p && wlPartRange(pass, part);
    if (!s) return false;
    const r = document.createRange();
    r.setStart(s.startContainer, s.startOffset);
    r.setEnd(s.endContainer, s.endOffset);
    return r.isPointInRange(p.startContainer, p.startOffset);
  };
  const mine = b.links.filter(l => l.c === ci && (!ws || l.own === own) && (!l.part || inPart(l.part)));
  if (!mine.length) return;
  if (ws) wlPaint(pass, ws.words, [[own, own]]); else wlMarkPassage(pass, mine[0]?.part);
  let first: Element | null = null;
  for (const l of a.r.lines) {
    const box = document.querySelector(`#baseText .v[data-i="${l.i}"]`);
    const spans = mine.filter(x => x.i === l.i).map((x): [number, number] => [x.s, x.e]);
    if (box && spans.length) first = wlPaint(box, l.words, spans) || first;
  }
  if (first) eshAnBring(first);
}

/** The verse a passage stands on: the one at hand, or between the passages the one over it. */
function wlVerseOf(art: Element): number {
  if (!art.classList.contains('mgin')) return MG.cur;
  let p = art.previousElementSibling;
  while (p && !p.classList.contains('v')) p = p.previousElementSibling;
  return p ? Number(p.getAttribute('data-i')) : -1;
}

function wlClickFirst(ev: MouseEvent): void {
  WLINKS_AT.ev = null;
  const t = ev.target;
  if (!(t instanceof Element) || !wlOn() || t.closest('a,sup,button')) return;
  const box = t.closest<HTMLElement>('#mg2 .mgc[data-cid] .mgl[data-ci], #baseText .v[data-i]');
  if (!box) return;
  const us = wlUnits(box);
  Object.assign(WLINKS_AT, { ev, box, us, k: wlUnitAt(us, ev.clientX, ev.clientY) });
}
function wlClick(ev: MouseEvent): void {
  const { box, us, k } = WLINKS_AT;
  if (WLINKS_AT.ev !== ev || !box) return;
  WLINKS_AT.ev = null;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  WLINKS.n++;
  wlClear();
  const art = box.closest<HTMLElement>('.mgc[data-cid]');
  if (art) {
    const i = wlVerseOf(art), id = Number(art.dataset['cid']);
    if (glossIs(id)) { void glossPassage(id, box); return; }
    if (baseIs(LIB.files[id])) { const t = baseWordsOf(); if (t && k >= 0) void baseWord(t, i, Number(box.dataset['ci']), us, k); return; }
    void wlPassage(i, id, box, us, k, ev.clientX, ev.clientY);
    if (k >= 0) void glossWord(id, i, us, k, Number(box.dataset['ci']));
  }
  else if (k >= 0) void wlWord(Number(box.dataset['i']), us, k);
}
/** The mouse goes down on the verse: the engine is asked already, and has mostly answered when the click comes. */
function wlAhead(ev: PointerEvent): void {
  const t = ev.target;
  if (ev.button || !(t instanceof Element) || !wlOn() || MG.f && (baseWordsOf() || glossOn(MG.f).length) || t.closest('a,sup,button')) return;
  const box = document.querySelector('#mg2') && t.closest<HTMLElement>('#baseText .v[data-i]');
  if (box) wlAsk(Number(box.dataset['i'])).catch(() => { /* (the click asks again) */ });
}
document.addEventListener('pointerdown', wlAhead, true);
document.addEventListener('click', wlClickFirst, true);
document.addEventListener('click', wlClick);

/** After the windows are drawn again (`mgComms`): the marks of the word chosen, while its verse is the place at hand. */
function wlAfter(): void {
  if (WLINKS.line < 0) return;
  if (WLINKS.line !== MG.cur || !wlOn()) { wlClear(); return; }
  CSS.highlights.delete('wl-part');
  eshAnClear();
  wlShow();
}
