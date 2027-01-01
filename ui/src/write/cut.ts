// Cutting an element of the pages in two at a word: what is before the cut stays on the page, what is after it goes on to
// the next one. Used by the setter of the pages (setter.ts) and by the pages of several texts (shaped.ts).
import { Pair, wordsIn } from './pairs.ts';

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};

export function textsIn(root: Node): Text[] {
  const out: Text[] = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n instanceof Text) out.push(n);
  return out;
}
let ours: Range | null = null;
/** Does `f` with a range, ONE for all the work: the browser goes over every range there is at each change of the page,
    and those of a book of hundreds of pages, a few for each cut that was tried, made every page slower than the one before. */
export function withRange<T>(f: (r: Range) => T): T {
  const r = (ours ??= document.createRange());
  try {
    return f(r);
  } finally {
    // it holds on to nothing that was cut
    r.setStart(document, 0);
    r.collapse(true);
  }
}
const blockOf = (t: Text): Element | null | undefined => t.parentElement?.closest('p,li,td,th,h1,h2,h3,h4,blockquote');
/** A text begins a word of its own though there is no space before it: a paragraph begins with it, or a line broken by hand. */
export const apart = (before: Text | null, t: Text): 'block' | 'line' | null => (!before ? null : blockOf(before) !== blockOf(t) ? 'block' : t.previousSibling instanceof HTMLBRElement ? 'line' : null);
/** a place to cut: the text inside the element, by its number, and the letter there; `block` = a paragraph begins with it */
type Place = [number, number, boolean?];
/** the places an element may be cut at: the beginnings of its words */
function cuts(root: HTMLElement): Place[] {
  const out: Place[] = [];
  let space = true;
  let any = false;
  let was: Text | null = null;
  textsIn(root).forEach((t, ti) => {
    if (t.parentElement?.closest('.pfn,.pnl,.pdl,.ptn')) return;
    const s = t.data;
    const new0 = apart(was, t);
    if (new0) space = true;
    let block = new0 === 'block';
    for (let i = 0; i < s.length; i++) {
      const sp = /\s/.test(s.charAt(i));
      if (!sp && space && any) out.push([ti, i, block]);
      if (!sp) {
        any = true;
        block = false;
        was = t;
      }
      space = sp;
    }
  });
  return out;
}
/** The element up to a cut, and from it on. */
function cutAt(src: HTMLElement, at: Place): [HTMLElement, HTMLElement] {
  const head = src.cloneNode(true) as HTMLElement;
  const tail = src.cloneNode(true) as HTMLElement;
  const th = textsIn(head)[at[0]];
  const tt = textsIn(tail)[at[0]];
  if (th && tt && head.lastChild && tail.firstChild) {
    const last = head.lastChild;
    const first = tail.firstChild;
    withRange((r) => {
      r.setStart(th, at[1]);
      r.setEndAfter(last);
      r.deleteContents();
      r.setStartBefore(first);
      r.setEnd(tt, at[1]);
      r.deleteContents();
    });
  }
  tidy(head, tail, at[2] === true);
  return [head, tail];
}
/** After a cut: what was left empty goes, and what goes on is marked so (no indent, no number of its own); `between` = it
    was cut between two paragraphs, and none of them goes on. */
function tidy(head: HTMLElement, tail: HTMLElement, between: boolean): void {
  const empty = (e: Element): boolean => !e.textContent?.trim() && !e.querySelector('img,br,hr');
  // the tail: the pieces before the cut, emptied, are gone; the first piece left goes on a paragraph
  const strip = (root: HTMLElement, fromEnd: boolean): void => {
    for (;;) {
      const all = root.querySelectorAll('p,li,h1,h2,h3,h4,blockquote,div.pq,div.pn,tr,table,ul,ol');
      const e = fromEnd ? all[all.length - 1] : all[0];
      if (!e || !empty(e)) return;
      e.remove();
    }
  };
  const lists = [...tail.querySelectorAll('ol')];
  if (tail.tagName === 'OL') lists.push(tail as HTMLOListElement);
  const before = lists.map((l) => l.children.length);
  strip(head, true);
  strip(tail, false);
  // a list that goes on counts on from the item it was cut in
  lists.forEach((l, i) => {
    const gone = (before[i] ?? 0) - l.children.length;
    const start = (Number(l.getAttribute('start')) || 1) + gone;
    if (start > 1) l.setAttribute('start', String(start));
  });
  if (between) return;
  const firstText = tail.querySelector('p,li') ?? tail;
  const lastHead = head.matches('p') ? head : [...head.querySelectorAll('p')].pop();
  // was the cut inside a paragraph (its first part is in the head)?
  const inside = !!lastHead && !/[.:!?]$/.test(lastHead.textContent?.trim() ?? '') ? true : !!lastHead;
  if (inside && lastHead) {
    lastHead.classList.add('psplit');
    firstText.classList.add('pcont');
    // what goes on a paragraph has no opening word: it stayed where the paragraph began
    firstText.classList.remove('wop');
    const li = firstText.closest('li');
    if (li) li.classList.add('pcont');
  }
  head.classList.remove('pcont');
  tail.classList.add('pcont');
}
/** a table up to a row, and from it on */
function cutRows(src: HTMLElement, k: number): [HTMLElement, HTMLElement] {
  const head = src.cloneNode(true) as HTMLElement;
  const tail = src.cloneNode(true) as HTMLElement;
  [...head.querySelectorAll(':scope > tbody > tr')].slice(k).forEach((r) => r.remove());
  [...tail.querySelectorAll(':scope > tbody > tr')].slice(0, k).forEach((r) => r.remove());
  return [head, tail];
}

/** How an element is cut: at one of `n` places. */
export interface Cutter {
  n: number;
  cut(k: number): [HTMLElement, HTMLElement];
}
export function cutter(src: HTMLElement): Cutter | null {
  if (src.tagName === 'TABLE') {
    const rows = src.querySelectorAll(':scope > tbody > tr').length;
    return rows > 1 ? { n: rows - 1, cut: (k) => cutRows(src, k + 1) } : null;
  }
  if (src.classList.contains('prow')) {
    // a row of texts side by side: where the first one is cut the others are cut too, each at the words that stand there
    const sides = [...src.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    const [lead, ...rest] = sides;
    const c = lead ? cutter(lead) : null;
    if (!lead || !c) return null;
    const others = rest.map((s) => pairCutter(lead, s));
    return {
      n: c.n,
      cut: (k) => {
        const head = src.cloneNode(false) as HTMLElement;
        const tail = src.cloneNode(false) as HTMLElement;
        const [h, t] = c.cut(k);
        t.classList.remove('pcont');
        head.appendChild(h);
        tail.appendChild(t);
        rest.forEach((s, i) => {
          const two = others[i]?.(k);
          const [a, b] = two ?? [null, null];
          b?.classList.remove('pcont');
          head.appendChild(a ?? s.cloneNode(false));
          tail.appendChild(b ?? s.cloneNode(false));
        });
        return [head, tail];
      },
    };
  }
  const c = cuts(src);
  return c.length ? { n: c.length, cut: (k) => cutAt(src, c[k] ?? [0, 0]) } : null;
}

/** Cuts a text that stands against another one (`lead`) where that one is cut: `k` = the lead's own cut → what goes with
    each of its parts; null = nothing of it goes there. */
export function pairCutter(lead: HTMLElement, side: HTMLElement): (k: number) => [HTMLElement | null, HTMLElement | null] {
  const pair = new Pair(wordsIn(lead), wordsIn(side));
  const c = cutter(side);
  return (k) => {
    const j = pair.at(k + 1).j;
    if (j <= 0) return [null, side.cloneNode(true) as HTMLElement];
    if (!c || j > c.n) return [side.cloneNode(true) as HTMLElement, null];
    const two = c.cut(j - 1);
    // its last line ends where its words end: it is not spread over the line
    [two[0], ...two[0].querySelectorAll('.psplit')].forEach((x) => x.classList.remove('psplit'));
    if (!pair.links) (two[0].matches('p') ? two[0] : (two[0].querySelector<HTMLElement>('p') ?? two[0])).dataset['odd'] = 'free';
    return two;
  };
}

/** The first word of a passage as its large opening word (`span.pbig`): the words it is on, or its own first word. */
export function bigWord(note: HTMLElement): void {
  for (const t of textsIn(note)) {
    if (t.parentElement?.closest('.pnl,.pfn')) continue;
    const m = /\S+/.exec(t.data);
    if (!m) continue;
    const word = t.splitText(m.index);
    word.splitText(m[0].length);
    const s = el('span', 'pbig');
    word.replaceWith(s);
    s.appendChild(word);
    return;
  }
}

/** Where the last line of an element stands: the top of its last letter. */
export function lastLine(e: HTMLElement | undefined): number {
  const all = e ? textsIn(e) : [];
  for (let k = all.length - 1; k >= 0; k--) {
    const t = all[k];
    const n = t && !t.parentElement?.closest('.pfn') ? t.data.trimEnd().length : 0;
    if (!t || !n) continue;
    return withRange((r) => {
      r.setStart(t, n - 1);
      r.setEnd(t, n);
      return r.getBoundingClientRect().top;
    });
  }
  return 0;
}
/** The words of the last line of an element are drawn far apart: it holds too few of them to fill it. */
export function looseLine(e: HTMLElement | undefined): boolean {
  const all = e ? textsIn(e) : [];
  for (let k = all.length - 1; k >= 0; k--) {
    const t = all[k];
    const n = t ? t.data.trimEnd().search(/\s\S*$/) : -1;
    if (!t || n < 0 || t.parentElement?.closest('.pfn')) continue;
    const wide = withRange((r) => {
      r.setStart(t, n);
      r.setEnd(t, n + 1);
      return r.getBoundingClientRect().width;
    });
    return wide > parseFloat(getComputedStyle(t.parentElement ?? document.body).fontSize) * 0.85;
  }
  return false;
}
/** Of the places an element may be cut at, the one nearest to `k` that ends a line, `k` itself or before it (`full`), so
    that a line is not left half full; when there is none, `k` as it is. `show` puts a head on the page for a moment. */
export function lineCut(c: Cutter, k: number, show: (head: HTMLElement) => () => void, lead: (head: HTMLElement) => Element | null = (h) => h): { k: number; full: boolean } {
  const at = (n: number): number | null => {
    if (n < 0 || n >= c.n) return null;
    const head = c.cut(n)[0];
    const take = show(head);
    const l = lead(head);
    const y = lastLine(l instanceof HTMLElement ? l : head);
    take();
    return y;
  };
  const here = at(k);
  const next = at(k + 1);
  if (here === null || next === null || Math.abs(next - here) > 2) return { k, full: true };
  for (let n = k - 1; n > k - 40; n--) {
    const y = at(n);
    if (y === null) break;
    if (Math.abs(y - here) > 2) return { k: n, full: true };
  }
  return { k, full: false };
}
