// Two texts that stand against one another, the source and its translation: which words of the one stand against which
// words of the other, by the links between their words (`span.pwl[data-g]`).
//
// Wherever the source is cut — at the end of a page, or at the end of every line when the user asked for a line against a
// line — the translation is cut at the very words that stand there (`Pair.at`). Where a word has no link the place is
// reckoned between the nearest links, and a paragraph with no links at all is cut by its sentences, when both have as
// many, or by its length.
import { apart, cutter, el, textsIn, withRange } from './cut.ts';

/** a word of a text: the groups it is linked in, and whether it ends a sentence */
export interface Word {
  g: string[];
  stop: boolean;
}
interface Span extends Word {
  from: [Text, number];
  to: [Text, number];
}
/** The words of an element, as it may be cut (cut.ts): the n-th cut is at the beginning of the word n + 1. */
function spans(root: HTMLElement): Span[] {
  const out: Span[] = [];
  let cur: Span | null = null;
  let last = '';
  let space = true;
  let was: Text | null = null;
  for (const t of textsIn(root)) {
    const mark = t.parentElement?.closest('.pfn,.pnl,.pdl,.ptn');
    const s = t.data;
    if (mark) {
      // a note's mark goes with the word it stands after
      if (cur && mark.matches('.pfn')) cur.to = [t, s.length];
      continue;
    }
    if (/\S/.test(s)) {
      if (apart(was, t)) {
        if (cur) cur.stop ||= /[.:?!]["'”’)\]]*$/.test(last);
        space = true;
      }
      was = t;
    }
    const g: string[] = [];
    for (let e = t.parentElement?.closest<HTMLElement>('.pwl'); e && root.contains(e); e = e.parentElement?.closest<HTMLElement>('.pwl')) if (e.dataset['g']) g.push(e.dataset['g']);
    for (let i = 0; i < s.length; i++) {
      const c = s.charAt(i);
      if (/\s/.test(c)) {
        if (cur) cur.stop = /[.:?!]["'”’)\]]*$/.test(last);
        space = true;
        continue;
      }
      if (space || !cur) {
        cur = { g: [], stop: false, from: [t, i], to: [t, i + 1] };
        out.push(cur);
        last = '';
      }
      space = false;
      last += c;
      cur.to = [t, i + 1];
      for (const x of g) if (!cur.g.includes(x)) cur.g.push(x);
    }
  }
  if (cur) cur.stop = true;
  return out;
}
export const wordsIn = (root: HTMLElement): Word[] => spans(root);

/** a place in the other text: before its word `j`. `sure` = a link stands at it, or close by; `cross` = words that are
    linked across it are on its wrong side */
export interface Spot {
  j: number;
  sure: boolean;
  cross: boolean;
}
export class Pair {
  /** how many of the first text's words are linked to the second */
  links = 0;
  private a: Word[];
  private b: Word[];
  /** the group → its first and last word in each text */
  private by = new Map<string, { a0: number; a1: number; b0: number; b1: number }>();
  constructor(a: Word[], b: Word[]) {
    this.a = a;
    this.b = b;
    a.forEach((w, i) => {
      for (const g of w.g) {
        const x = this.by.get(g);
        if (x) x.a1 = i;
        else this.by.set(g, { a0: i, a1: i, b0: -1, b1: -1 });
      }
    });
    b.forEach((w, j) => {
      for (const g of w.g) {
        const x = this.by.get(g);
        if (!x) continue;
        if (x.b0 < 0) x.b0 = j;
        x.b1 = j;
      }
    });
    for (const [g, x] of this.by) if (x.b0 < 0) this.by.delete(g);
    this.links = a.filter((w) => w.g.some((g) => this.by.has(g))).length;
    if (this.links) return;
    // no links: sentence against sentence, when both have as many
    const ends = (l: Word[]): number[] => l.flatMap((w, i) => (w.stop && i < l.length - 1 ? [i] : []));
    const ea = ends(a);
    const eb = ends(b);
    if (ea.length === eb.length) ea.forEach((i, n) => this.by.set('.' + n, { a0: i, a1: i, b0: eb[n] ?? 0, b1: eb[n] ?? 0 }));
  }
  /** the place in the second text that stands against the first one's word `k` (before it) */
  at(k: number): Spot {
    const M = this.a.length;
    const N = this.b.length;
    if (k <= 0) return { j: 0, sure: true, cross: false };
    if (k >= M) return { j: N, sure: true, cross: false };
    // the nearest links before the place and after it
    let lo = { a: 0, b: 0 };
    let hi = { a: M, b: N };
    const heads: number[] = new Array<number>(N + 1).fill(0);
    const tails: number[] = new Array<number>(N + 1).fill(0);
    for (const x of this.by.values()) {
      const n = x.b1 - x.b0 + 1;
      if (x.a1 < k) {
        if (x.a1 + 1 > lo.a || (x.a1 + 1 === lo.a && x.b1 + 1 > lo.b)) lo = { a: x.a1 + 1, b: x.b1 + 1 };
        heads[x.b1] = (heads[x.b1] ?? 0) + n;
      } else if (x.a0 >= k) {
        if (x.a0 < hi.a || (x.a0 === hi.a && x.b0 < hi.b)) hi = { a: x.a0, b: x.b0 };
        tails[x.b0] = (tails[x.b0] ?? 0) + n;
      }
    }
    const room = hi.a - lo.a;
    const want = hi.b < lo.b ? (lo.b + hi.b) / 2 : lo.b + (room > 0 ? (k - lo.a) / room : 0) * (hi.b - lo.b);
    // of the places with the fewest links on the wrong side, the one nearest to it
    let wrong = heads.reduce((x, n) => x + n, 0);
    let best = { j: 0, cost: Infinity, far: Infinity };
    for (let j = 0; j <= N; j++) {
      if (j > 0) wrong += (tails[j - 1] ?? 0) - (heads[j - 1] ?? 0);
      const far = Math.abs(j - want);
      if (wrong < best.cost || (wrong === best.cost && far < best.far)) best = { j, cost: wrong, far };
    }
    const inside = best.cost === 0 && hi.b >= lo.b;
    // a sentence that ends here ends there too
    if (inside && this.a[k - 1]?.stop) {
      let near = -1;
      for (let j = lo.b; j <= hi.b; j++) if (j > 0 && this.b[j - 1]?.stop && (near < 0 || Math.abs(j - want) < Math.abs(near - want))) near = j;
      if (near >= 0) return { j: near, sure: true, cross: false };
    }
    return { j: best.j, sure: inside && room <= 3, cross: best.cost > 0 };
  }
}

// ---------------------------------------------------------------- a line against a line

/** the words of an element as they stand with no breaking of lines: what the lines are reckoned by */
interface Measured {
  words: Word[];
  /** the edges of every word, and the line it stands in (an element may hold breaks and paragraphs of its own) */
  x0: number[];
  x1: number[];
  row: number[];
  /** the width there is, and the edge the lines begin at */
  room: number;
  start: number;
}
/** Measures an element inside `box`, which is as wide as the column it will stand in. */
function measure(e: HTMLElement, box: HTMLElement): Measured {
  const c = e.cloneNode(true) as HTMLElement;
  const inner = [c, ...c.querySelectorAll<HTMLElement>('p')];
  for (const x of inner) {
    x.style.setProperty('white-space', 'nowrap', 'important');
    x.style.setProperty('text-align', 'start', 'important');
    x.style.setProperty('text-align-last', 'start', 'important');
  }
  box.replaceChildren(c);
  const all = spans(c);
  const first = c.matches('p') ? c : (c.querySelector<HTMLElement>('p') ?? c);
  const r = first.getBoundingClientRect();
  const out: Measured = { words: all, x0: [], x1: [], row: [], room: r.width, start: r.right };
  const lh = parseFloat(getComputedStyle(first).lineHeight) || 20;
  let row = 0;
  let at = 0;
  withRange((range) => {
    all.forEach((w, n) => {
      range.setStart(...w.from);
      range.setEnd(...w.to);
      const b = range.getBoundingClientRect();
      const y = (b.top + b.bottom) / 2;
      if (n === 0) at = y;
      else if (y > at + lh * 0.55) {
        row++;
        at = y;
      }
      out.x0.push(b.left);
      out.x1.push(b.right);
      out.row.push(row);
    });
  });
  box.replaceChildren();
  return out;
}
/** how wide the words from `i` up to `j` are in one line (the line's own indent with them); null = they are in several */
function wide(m: Measured, i: number, j: number): number | null {
  if (j <= i) return 0;
  if (m.row[i] !== m.row[j - 1]) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (let n = i; n < j; n++) {
    lo = Math.min(lo, m.x0[n] ?? lo);
    hi = Math.max(hi, m.x1[n] ?? hi);
  }
  // (a line that begins a paragraph has its indent)
  return (i === 0 || m.row[i] !== m.row[i - 1] ? Math.max(hi, m.start) : hi) - lo;
}
/** how many lines the words from `i` up to `j` take */
function rowsOf(m: Measured, i: number, j: number): number {
  let n = 0;
  for (let at = i; at < j; n++) {
    let to = at + 1;
    for (let w = wide(m, at, to + 1); to < j && w !== null && w <= m.room; w = wide(m, at, to + 1)) to++;
    at = to;
  }
  return n;
}

/** why a line looks strange: the source's line is short; its translation takes more than a line; links go across it */
export type Odd = 'short' | 'long' | 'cross';
export interface Line {
  /** the source's words, and those of every text beside it */
  a: [number, number];
  b: [number, number][];
  /** how much of its column each fills, when it is one line: 0 to 1 */
  fill: number[];
  odd?: Odd;
}
/** The lines of a paragraph and of the texts beside it, one against one: as many of the source's words as have room
    together with the words that stand against them. `join` = at this word the line goes together with the next one. */
function breaks(a: Measured, b: Measured[], pairs: Pair[], join: (word: number) => boolean): Line[] {
  const M = a.words.length;
  const out: Line[] = [];
  let i = 0;
  let js = b.map(() => 0);
  while (i < M) {
    let most = i + 1;
    for (let w = wide(a, i, most + 1); most < M && w !== null && w <= a.room; w = wide(a, i, most + 1)) most++;
    const spot = (k: number): Spot[] => pairs.map((p, n) => {
      const s = p.at(k);
      return s.j < (js[n] ?? 0) ? { ...s, j: js[n] ?? 0 } : s;
    });
    const rows = (k: number): number => Math.max(1, ...spot(k).map((s, n) => rowsOf(b[n] as Measured, js[n] ?? 0, s.j)));
    // the most words whose translation needs no more lines than that of the first word alone
    const least = rows(i + 1);
    let k = most;
    while (k > i + 1 && rows(k) > least) k--;
    // a little shorter, when there the links say surely where the translation ends
    const good = (x: number): boolean => spot(x).every((s) => s.sure && !s.cross);
    const fills = (x: number): number => wide(a, i, x) ?? 0;
    if (!good(k)) {
      const near = fills(k) * 0.72;
      for (let x = k - 1; x > i && fills(x) >= near; x--)
        if (good(x)) {
          k = x;
          break;
        }
    }
    const to = spot(k);
    const line: Line = {
      a: [i, k],
      b: to.map((s, n) => [js[n] ?? 0, s.j]),
      fill: [fills(k) / (a.room || 1), ...to.map((s, n) => (rowsOf(b[n] as Measured, js[n] ?? 0, s.j) === 1 ? (wide(b[n] as Measured, js[n] ?? 0, s.j) ?? 0) / ((b[n] as Measured).room || 1) : 0))],
    };
    if (to.some((s) => s.cross)) line.odd = 'cross';
    else if (least > 1) line.odd = 'long';
    out.push(line);
    i = k;
    js = to.map((s) => s.j);
  }
  // a line is short against the others of its paragraph, and the last one is always as it is
  const all = out.slice(0, -1).map((l) => l.fill[0] ?? 0).sort((x, y) => x - y);
  const mid = all[all.length >> 1] ?? 1;
  out.forEach((l, n) => {
    const f = l.fill[0] ?? 0;
    if (!l.odd && n < out.length - 1 && f < 0.5 && f < mid * 0.7 && a.row[l.a[1] - 1] === a.row[l.a[1]]) l.odd = 'short';
  });
  // what the user joined
  for (let n = 0; n < out.length - 1; n++) {
    const x = out[n];
    const y = out[n + 1];
    if (!x || !y || !join(x.a[0])) continue;
    out.splice(n, 2, { a: [x.a[0], y.a[1]], b: x.b.map((r, m) => [r[0], y.b[m]?.[1] ?? r[1]]), fill: x.fill.map(() => 0) });
  }
  return out;
}

/** An element cut at the words that `ends` tells, one piece for each; null = nothing of it stands there. */
function slices(e: HTMLElement, ends: number[]): (HTMLElement | null)[] {
  const n = spans(e).length;
  let rest: HTMLElement | null = e.cloneNode(true) as HTMLElement;
  let at = 0;
  return ends.map((to) => {
    if (!rest || to <= at) return null;
    if (to >= n) {
      const all = rest;
      rest = null;
      at = n;
      return all;
    }
    const two: [HTMLElement, HTMLElement] | undefined = cutter(rest)?.cut(to - at - 1);
    if (!two) return null;
    at = to;
    rest = two[1];
    return two[0];
  });
}
export interface Sliced {
  main: HTMLElement;
  sides: (HTMLElement | null)[];
  odd?: Odd;
  /** the source's word the line begins at */
  word: number;
}
/** Cuts a paragraph of the source and what stands against it into lines, each against its own. `boxes`: for the source and
    for each of the others, a box as wide as its column, with its letters. Null = it stands as a paragraph: nothing in it
    is linked. */
export function linesOf(main: HTMLElement, sides: HTMLElement[], boxes: HTMLElement[], join: (word: number) => boolean): Sliced[] | null {
  const [box, ...more] = boxes;
  if (!box) return null;
  const a = measure(main, box);
  const b = sides.map((s, n) => measure(s, more[n] ?? box));
  const pairs = b.map((m) => new Pair(a.words, m.words));
  if (!a.words.length || !pairs.some((p) => p.links)) return null;
  const lines = breaks(a, b, pairs, join);
  const mains = slices(main, lines.map((l) => l.a[1]));
  const others = sides.map((s, n) => slices(s, lines.map((l) => l.b[n]?.[1] ?? 0)));
  const last = lines.length - 1;
  /** a piece as it stands in the line: spread over the whole of it only when it nearly fills it */
  const dress = (e: HTMLElement | null, n: number, fill: number, join: boolean): HTMLElement | null => {
    if (!e) return null;
    e.classList.add('pln');
    if (n > 0) e.classList.add('mid0');
    if (n < last) e.classList.add('mid1');
    if (!join && fill < 0.8) [e, ...e.querySelectorAll('.psplit')].forEach((x) => x.classList.remove('psplit'));
    return e;
  };
  return lines.flatMap((l, n) => {
    const m = dress(mains[n] ?? null, n, l.fill[0] ?? 0, !l.fill[0]);
    if (!m) return [];
    const s: Sliced = { main: m, sides: others.map((o, k) => dress(o[n] ?? null, n, l.fill[k + 1] ?? 0, false)), word: l.a[0] };
    if (l.odd) s.odd = l.odd;
    return [s];
  });
}
/** an empty box for the measuring */
export const lineBox = (cls: string, css: string, width: number): HTMLElement => {
  const e = el('div', cls);
  e.style.cssText = css;
  e.style.width = width + 'px';
  return e;
};
