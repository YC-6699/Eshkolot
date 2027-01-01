// A page of several texts at once: commentaries at the sides of the text or around it as on a page of the Gemara, two
// texts that close under one another, windows as in מקראות גדולות, and texts that face each other on two pages.
//
// The setter (setter.ts) asks for the next page; here it is found how much of the main text stands on it. A trial puts
// some of the text on the page with all that is written on its words, lays every text at its place, and answers whether
// it all fits (`all`), or at least the text itself fits and every passage begins beside the words it speaks of (`begun`).
// The page then holds what fits whole; when too little of the text would be left on it, or the page would stay partly
// white, the text goes on and the commentary's end passes to the next page. What is measured is the page itself, as the
// browser laid it out.
//
// Texts that close under one another are drawn with floats: every text has the whole width, and what belongs to the
// others is kept free beside it. The letters of the commentaries stand on lines of whole pixels, so that the lines of
// two that stand side by side are at the same height.
import { bigWord, cutter, el, pairCutter, lastLine, looseLine, type Cutter, withRange } from './cut.ts';
import { type LayConf, type LayId, type NameAt, type Placed, isSpread, layDef } from './pagelay.ts';
import type { Atom, PageConf, Source } from './setter.ts';

const MM = 96 / 25.4;
const FAR = 1e6;
const height = (e: Element | null): number => (e ? e.getBoundingClientRect().height : 0);
const top = (e: Element): number => e.getBoundingClientRect().top;
/** the height of a line of letters of so many points, whole pixels */
export const lineOf = (pt: number, k: number): number => Math.max(8, Math.round((pt * 4 * k) / 3));

interface Item {
  el: HTMLElement;
  p: Placed;
  key: string;
  /** it begins on this page */
  fresh: boolean;
}
/** what runs down one place: the passages of a text, or of several one after another */
interface Flow {
  items: Item[];
  sc: HTMLElement;
  lh: number;
  cols: number;
  /** what of it stands on the page, after it was cut */
  cap: number;
}
interface Part {
  el: HTMLElement;
  /** the main text's own height in it, from its top */
  main: number;
  flows: Flow[];
  /** the box whose height is written by us (texts that close under one another) */
  shape: HTMLElement | null;
  over: number;
  nat: number;
  min: number;
}
interface Stack {
  h: number;
  parts: Part[];
}
interface Trial {
  all: boolean;
  begun: boolean;
  /** the height of the main text */
  main: number;
  /** what stays white at the bottom */
  white: number;
  /** where the last line of the main text stands */
  line: number;
  /** the words of that line are far apart: it is not full */
  loose: boolean;
}
interface Spot {
  /** the atom, and the place in it where the page ends; -1 = at its end */
  i: number;
  k: number;
}

export interface SheetOf {
  src: Source;
  conf: PageConf;
  lay: LayId;
  how: LayConf | undefined;
  texts: Placed[];
  /** the body of the page, and of the page that faces it */
  bodies: HTMLElement[];
  /** the page is bound at its right */
  inRight: boolean;
  /** what the pages before left, by the text and the page it goes on at */
  carry: Map<string, HTMLElement[]>;
  /** the notes that are on a page already, or wait for the next one */
  placed: Set<string>;
  /** the texts whose name was written in this chapter */
  named: Set<string>;
  /** about how many places of a cut the page before took */
  guess: number;
}
export interface SheetMade {
  /** how many atoms are used up, and what is left of the next one */
  used: number;
  rest: HTMLElement | null;
  /** the elements of the main text on the page */
  main: HTMLElement[];
  took: number;
}

export class Sheet {
  private spots: Spot[] = [];
  private upTo = 0;
  private cutters = new Map<number, Cutter | null>();
  private clones = new Map<string, HTMLElement>();
  private pushed: HTMLElement[] = [];
  private stacks: Stack[] = [];
  private seen: string[] = [];
  /** the page ends inside a paragraph: what stands against the rest of it goes on with it, by the text and its page */
  private due = new Map<string, HTMLElement[]>();
  private split: Spot | null = null;
  private pairs = new Map<string, ReturnType<typeof pairCutter>>();
  private shown: string[] = [];
  private spread: boolean;
  private last = 0;
  private tried = new Map<number, Trial>();
  private at = -1;
  private mains: HTMLElement[] = [];
  /** the page ends in the middle of a line, as nothing else can be done */
  private short = false;
  private o: SheetOf;
  private atoms: Atom[];
  /** more of the text will come: its end is not the book's */
  private open: boolean;
  constructor(o: SheetOf, atoms: Atom[], open: boolean) {
    this.o = o;
    this.atoms = atoms;
    this.open = open;
    this.spread = isSpread(o.lay, o.how);
    // the page ends where the text asks for a new one
    this.last = atoms.findIndex((a, n) => n > 0 && (a.fresh || a.lay !== undefined));
    if (this.last < 0) this.last = atoms.length;
    this.spots.push({ i: 0, k: -1 });
  }

  // -------------------------------------------------------------- where the page may end

  private cutOf(i: number): Cutter | null {
    let c = this.cutters.get(i);
    if (c === undefined) {
      const a = this.atoms[i];
      c = a && !a.whole ? cutter(a.el) : null;
      this.cutters.set(i, c);
    }
    return c;
  }
  /** the places up to the n-th are known → how many there are, up to it */
  private upto(n: number): number {
    while (this.spots.length <= n && this.upTo < this.last) {
      const i = this.upTo++;
      const c = this.cutOf(i);
      for (let k = 0; c && k < c.n; k++) this.spots.push({ i, k });
      // a heading does not end a page: it goes with what follows it
      if (!this.atoms[i]?.heading || this.upTo >= this.last) this.spots.push({ i, k: -1 });
    }
    return Math.min(n, this.spots.length - 1);
  }

  // -------------------------------------------------------------- a trial

  private unpush(): void {
    for (const e of this.pushed) e.style.paddingTop = '';
    this.pushed = [];
  }
  private put(n: number): void {
    this.unpush();
    const s = this.spots[n];
    const main: HTMLElement[] = [];
    if (s && n > 0) {
      const whole = s.k < 0 ? s.i : s.i - 1;
      for (let i = 0; i <= whole; i++) {
        const e = this.atoms[i]?.el;
        if (e) main.push(e);
      }
      if (s.k >= 0) {
        const head = this.cutOf(s.i)?.cut(s.k)[0];
        if (head) main.push(head);
      }
    }
    this.mains = main;
    this.split = s && n > 0 && s.k >= 0 ? s : null;
    this.build(main);
    this.at = n;
  }
  private trial(n: number): Trial {
    let t = this.tried.get(n);
    if (!t) {
      this.put(n);
      t = this.judge();
      this.tried.set(n, t);
    }
    return t;
  }
  private judge(): Trial {
    let all = true;
    let begun = true;
    for (const s of this.stacks) {
      const nat = s.parts.reduce((x, p) => x + p.nat, 0);
      if (nat <= s.h + 0.5) continue;
      all = false;
      for (const p of s.parts) this.least(p);
      if (s.parts.reduce((x, p) => x + p.min, 0) > s.h + 0.5) begun = false;
    }
    const first = this.stacks[0];
    const main = first?.parts.find((p) => p.main > 0)?.main ?? 0;
    const white = first ? first.h - first.parts.reduce((x, p) => x + p.nat, 0) : 0;
    return { all, begun, main, white, line: lastLine(this.mains[this.mains.length - 1]), loose: looseLine(this.mains[this.mains.length - 1]) };
  }
  /** the least a part can do with: the whole of the main text, and the first two lines of every passage that begins here */
  private least(p: Part): void {
    let m = p.main;
    for (const f of p.flows) m = Math.max(m, this.begins(f));
    p.min = p.over + m;
  }
  private begins(f: Flow): number {
    const h = height(f.sc);
    if (!f.items.length) return h;
    let m = Math.min(h, 2 * f.lh);
    // what stands against the words of the page is on it to its last word
    const par = f.items.filter((i) => i.p.kind === 'par');
    if (par.length && f.cols > 1) return h;
    for (const i of par) m = Math.max(m, i.el.getBoundingClientRect().bottom - top(f.sc));
    const fresh = f.items.filter((i) => i.fresh);
    if (!fresh.length) return m;
    if (f.cols > 1) {
      const lastOne = fresh[fresh.length - 1];
      if (!lastOne) return m;
      lastOne.el.style.display = 'none';
      const without = height(f.sc);
      lastOne.el.style.display = '';
      return Math.max(m, Math.min(h, without + f.lh));
    }
    const t = top(f.sc);
    for (const i of fresh) {
      const r = i.el.getClientRects()[0] ?? i.el.getBoundingClientRect();
      m = Math.max(m, Math.min(i.el.getBoundingClientRect().bottom, r.top + 2 * f.lh) - t);
    }
    return m;
  }

  // -------------------------------------------------------------- the page as it is laid

  private bodyOf(p: Placed, from: number): number {
    if (this.o.bodies.length < 2) return 0;
    if (p.at === 'left' || p.at === 'winl' || (p.at === 'tr' && this.spread)) return 1;
    return p.at === 'foot' ? from : 0;
  }
  /** what is written on the words of the main text that stand here, and on the words of those notes */
  private gather(main: HTMLElement[]): Map<string, Item[]> {
    const by = new Map<string, Item[]>();
    const add = (p: Placed, body: number, e: HTMLElement, fresh: boolean): void => {
      const key = `${p.sid}/${body}`;
      const l = by.get(key) ?? [];
      l.push({ el: e, p, key, fresh });
      by.set(key, l);
    };
    this.due.clear();
    const cutEl = this.split ? this.atoms[this.split.i]?.el : undefined;
    const cutPar = (cutEl?.dataset['par'] ?? '').split(' ');
    /** a parallel text whose paragraph goes on in the next page is cut at the words that stand against the cut */
    const addPar = (p: Placed, b: number, e: HTMLElement, aid: string, fresh: boolean): void => {
      if (p.kind !== 'par' || !this.split || !cutEl || !aid || !cutPar.includes(aid)) return add(p, b, e, fresh);
      let f = this.pairs.get(aid);
      if (!f) this.pairs.set(aid, (f = pairCutter(cutEl, e)));
      const [head, tail] = f(this.split.k);
      if (head) add(p, b, head, fresh);
      const key = `${p.sid}/${b}`;
      if (tail) this.due.set(key, [...(this.due.get(key) ?? []), tail]);
    };
    for (const p of this.o.texts) for (let b = 0; b < this.o.bodies.length; b++) for (const e of this.o.carry.get(`${p.sid}/${b}`) ?? []) addPar(p, b, e, e.dataset['of'] ?? '', false);
    this.seen = [];
    const queue: { e: HTMLElement; b: number }[] = main.map((e) => ({ e, b: 0 }));
    for (let k = 0; k < queue.length; k++) {
      const q = queue[k];
      if (!q) continue;
      const aids: string[] = [];
      if (q.e.dataset['par']) aids.push(...q.e.dataset['par'].split(' '));
      q.e.querySelectorAll<HTMLElement>('[data-aid],[data-par]').forEach((x) => aids.push(...(x.dataset['par'] ?? '').split(' '), x.dataset['aid'] ?? ''));
      for (const aid of aids) {
        const n = aid ? this.o.src.notes.get(aid) : undefined;
        if (!n || this.o.placed.has(aid) || this.seen.includes(aid)) continue;
        const p = this.o.texts.find((x) => x.sid === n.sid);
        if (!p) continue;
        this.seen.push(aid);
        // a place of the parallel text with nothing written in it (against a heading, mostly) takes no room
        if (p.kind === 'par' && !n.el.textContent?.trim() && !n.el.querySelector('img,table')) continue;
        let c = this.clones.get(aid);
        if (!c) {
          c = n.el.cloneNode(true) as HTMLElement;
          if (p.big) bigWord(c);
          this.clones.set(aid, c);
        }
        c.style.paddingTop = '';
        const b = this.bodyOf(p, q.b);
        addPar(p, b, c, aid, true);
        queue.push({ e: c, b });
      }
    }
    return by;
  }
  private build(main: HTMLElement[]): void {
    const by = this.gather(main);
    const { bodies, texts, lay, inRight } = this.o;
    this.stacks = [];
    this.shown = [];
    const opens = main.some((e) => e.matches('h1') || !!e.querySelector('h1'));
    const flow = (ps: Placed[], b: number): Flow | null => {
      const l = ps.filter((p) => by.get(`${p.sid}/${b}`)?.length);
      const p0 = l[0];
      if (!p0) return null;
      const sc = el('div', 'wpg-sc');
      const f: Flow = { items: [], sc, lh: lineOf(p0.size, 1.32), cols: p0.cols, cap: FAR };
      for (const p of l) {
        if (this.nameOn(p.nameAt, p.sid, opens) && p.name) {
          const n = el('div', 'wpg-an');
          n.textContent = p.name;
          n.style.cssText = textCss(p, this.o.conf.size);
          sc.appendChild(n);
          this.shown.push(p.sid);
        }
        const tx = el('div', `wpg-tx${p.run ? ' run' : ''}${p.big ? ' big' : ''}${p.font ? ' ownf' : ''}${p.cols > 1 ? ' cn' : ''}`);
        tx.dataset['sid'] = p.sid;
        tx.style.cssText = textCss(p, this.o.conf.size) + (p.cols > 1 ? `;column-count:${p.cols}` : '');
        const items = by.get(`${p.sid}/${b}`) ?? [];
        for (const it of items) tx.append(it.el);
        f.items.push(...items);
        sc.appendChild(tx);
      }
      return f;
    };
    const at = (...a: string[]): Placed[] => texts.filter((p) => a.includes(p.at));
    bodies.forEach((body, b) => {
      body.classList.add('sh');
      const h = body.clientHeight;
      const ct = el('div', 'wpg-ct');
      const side = (l: Placed[], cls: string): HTMLElement | null => {
        if (b > 0 || !l.length) return null;
        const m = el('div', 'wpg-mg ' + cls);
        m.style.width = `${Math.round((body.clientWidth * Math.max(8, l[0]?.w ?? 13)) / 100)}px`;
        const st: Stack = { h, parts: [] };
        for (const p of l) {
          const f = flow([p], b);
          if (f) st.parts.push(this.part(m, [f], p.line));
        }
        this.stacks.push(st);
        return m;
      };
      const st: Stack = { h, parts: [] };
      this.stacks.unshift(st);
      const mi = side(at('mrgi'), 'mi');
      const mo = side(at('mrgo'), 'mo');
      body.replaceChildren(...(inRight ? [mi, ct, mo] : [mo, ct, mi]).filter((x): x is HTMLElement => !!x));
      const W = ct.clientWidth;
      const mainHere = b === 0 && main.length > 0;
      // the head of the page's text
      if (lay === 'sides' || lay === 'mikraot' || lay === 'face') {
        const a = b === 0 && lay === 'sides' ? flow(at('in'), 0) : null;
        const z = b === 0 && lay === 'sides' ? flow(at('out'), 0) : null;
        const t = lay === 'mikraot' && b === (this.spread ? 1 : 0) ? flow(at('tr'), b) : lay === 'face' && b === (this.spread ? 1 : 0) ? flow(at('left'), b) : null;
        const alone = b === 1 || !mainHere;
        const line: (Flow | 'main')[] = lay === 'sides' ? (inRight ? [...(a ? [a] : []), 'main', ...(z ? [z] : [])] : [...(z ? [z] : []), 'main', ...(a ? [a] : [])]) : ['main', ...(t ? [t] : [])];
        const cols = line.filter((x) => x !== 'main' || mainHere);
        if (cols.length) st.parts.push(this.columns(ct, cols, alone, W, mainHere ? main : []));
      } else if (lay === 'knee') {
        if (mainHere) st.parts.push(this.columns(ct, ['main'], false, W, main));
        const a = flow(at('in'), 0);
        const z = flow(at('out'), 0);
        if (a || z) st.parts.push(this.around(ct, null, a, z, W, h));
      } else {
        const a = flow(at('in'), 0);
        const z = flow(at('out'), 0);
        if (mainHere || a || z) st.parts.push(this.around(ct, mainHere ? main : null, a, z, W, h));
      }
      // the windows, two in a row; one that is left alone has the whole width
      if (lay === 'mikraot') {
        const wins = at(b === 1 ? 'winl' : 'win')
          .map((p) => ({ p, f: flow([p], b) }))
          .filter((x): x is { p: Placed; f: Flow } => !!x.f);
        for (let k = 0; k < wins.length; k += 2) {
          const [x, y] = [wins[k], wins[k + 1]];
          // the first of a row stands at the right
          if (x) st.parts.push(this.around(ct, null, inRight ? x.f : (y?.f ?? null), inRight ? (y?.f ?? null) : x.f, W, h));
        }
      }
      let foot = true;
      for (const p of at('foot')) {
        const f = flow([p], b);
        if (!f) continue;
        const pt = this.part(ct, [f], p.line, 'wpg-area ' + (p.kind === 'notes' ? 'notes' : 'dh'));
        pt.el.dataset['sid'] = p.sid;
        if (foot) pt.el.classList.add('ft');
        foot = false;
        st.parts.push(pt);
      }
    });
    if (lay === 'sides' || lay === 'face' || texts.some((p) => p.at === 'tr' && p.by === 'line')) this.level(main);
    for (const s of this.stacks) for (const p of s.parts) this.measure(p);
  }
  private nameOn(n: NameAt, sid: string, opens: boolean): boolean {
    return n === 'page' || (n === 'chap' && (opens || !this.o.named.has(sid)));
  }
  private part(into: HTMLElement, flows: Flow[], line: string, cls = ''): Part {
    const e = el('div', `wpg-part ln-${line} ${cls}`.trim());
    into.appendChild(e);
    for (const f of flows) e.appendChild(f.sc);
    return { el: e, main: 0, flows, shape: null, over: 0, nat: 0, min: 0 };
  }
  private mainBox(main: HTMLElement[], cols: boolean): HTMLElement {
    const m = el('div', 'wpg-main');
    const i = el('div', 'wpg-in' + (cols && this.o.conf.mcols > 1 ? ' m2' : ''));
    const how = this.o.how?.main ?? 'none';
    if (this.o.src.name && this.nameOn(how, '', main.some((e) => e.matches('h1')))) {
      const n = el('div', 'wpg-an mn');
      n.textContent = this.o.src.name;
      i.append(n);
      this.shown.push('');
    }
    i.append(...main);
    m.appendChild(i);
    return m;
  }
  /** texts in columns of their own, side by side */
  private columns(ct: HTMLElement, cols: (Flow | 'main')[], alone: boolean, W: number, main: HTMLElement[]): Part {
    const p = this.part(ct, [], 'none');
    const r = el('div', 'wpg-cols');
    p.el.appendChild(r);
    for (const c of cols) {
      if (c === 'main') {
        const m = this.mainBox(main, cols.length === 1);
        m.classList.add('wpg-col', 'm');
        r.appendChild(m);
        continue;
      }
      const pl = c.items[0]?.p;
      const e = el('div', `wpg-col ln-${pl?.line ?? 'none'}`);
      if (alone) e.style.flex = '1 1 0';
      else e.style.width = `${Math.round((W * (pl?.w || 30)) / 100)}px`;
      e.appendChild(c.sc);
      r.appendChild(e);
      p.flows.push(c);
    }
    return p;
  }
  /** Texts that close under one another: the main one between two, or two side by side, each under a line of its own. */
  private around(ct: HTMLElement, main: HTMLElement[] | null, a: Flow | null, z: Flow | null, W: number, H: number): Part {
    const of = (f: Flow | null): string => (main ? 'none' : (f?.items[0]?.p.line ?? 'none'));
    const la = of(a);
    const lz = of(z);
    // the two have the same line: one over both; else each has its own, or none, over its half
    const same = !a || !z || la === lz;
    const p = this.part(ct, [a, z].filter((x): x is Flow => !!x), same ? (a ? la : lz) : 'none');
    p.el.replaceChildren();
    if (!same) {
      const two = el('div', 'wpg-l2');
      for (const l of this.o.inRight ? [la, lz] : [lz, la]) two.appendChild(el('i', 'ln-' + l));
      p.el.appendChild(two);
    }
    const line = la === 'none' || lz === 'none' ? 'none' : la;
    const box = el('div', 'wpg-shape' + (this.o.how?.mid === false ? '' : ' mid'));
    p.el.appendChild(box);
    p.shape = box;
    const gap = Math.round((main ? 4.2 : 5) * MM);
    const half = Math.floor((W - gap) / 2);
    const wide = (f: Flow | null): number => Math.round((W * Math.max(12, Math.min(38, f?.items[0]?.p.w || 27))) / 100);
    const wa = main ? wide(a) : half;
    const wz = main ? wide(z) : W - gap - half;
    const lc = a?.lh ?? z?.lh ?? 16;
    const lm = lineOf(this.o.conf.size, 1.42);
    const rows = this.o.how?.rows ?? 4;
    const breath = Math.round(lc * 0.5);
    const mb = main ? this.mainBox(main, false) : null;
    const mi = mb?.firstElementChild instanceof HTMLElement ? mb.firstElementChild : null;
    const boxOf = (f: Flow | null): HTMLElement | null => {
      if (!f) return null;
      const e = el('div', 'wpg-sh');
      e.appendChild(f.sc);
      box.appendChild(e);
      return e;
    };
    const ea = boxOf(a);
    const ez = boxOf(z);
    if (mb && mi) {
      mb.classList.add('wpg-sh');
      mi.style.lineHeight = lm + 'px';
      box.appendChild(mb);
    }
    // which side is whose: the first commentary at the binding
    const sa = this.o.inRight ? 'right' : 'left';
    const sz = this.o.inRight ? 'left' : 'right';
    const know: { m: number; a: number; z: number } = { m: mb ? FAR : 0, a: a ? FAR : 0, z: z ? FAR : 0 };
    const q = (y: number, lh: number): number => (y >= FAR ? FAR : Math.ceil((y - 0.5) / lh) * lh);
    let mTop = 0;
    const lay = (): void => {
      const both = Math.max(q(know.a, a?.lh ?? lc), q(know.z, z?.lh ?? lc));
      const T = mb ? Math.min(rows * lc, both) : 0;
      mTop = T > 0 ? T + breath : 0;
      const mEnd = mb ? (know.m >= FAR ? FAR : mTop + know.m + breath) : 0;
      const free = (e: HTMLElement | null, f: Flow | null, other: number, own: number, side: string): void => {
        if (!e || !f) return;
        e.querySelectorAll(':scope>.wpg-fl').forEach((x) => x.remove());
        const lh = f.lh;
        const oEnd = q(other, lh);
        const width = (y: number): number => (mb && y >= T && y < mEnd ? own : y < oEnd ? (mb ? half : own) : W);
        const cuts = [0, T, q(mEnd, lh), oEnd, H * 2].filter((y, n, l) => y <= H * 2 && l.indexOf(y) === n).sort((x, y) => x - y);
        const segs: [number, number][] = [];
        for (let k = 0; k + 1 < cuts.length; k++) {
          const y0 = cuts[k] ?? 0;
          const y1 = cuts[k + 1] ?? 0;
          const w = W - width(y0 + 0.1);
          const was = segs[segs.length - 1];
          if (was && was[1] === w) was[0] += y1 - y0;
          else segs.push([y1 - y0, w]);
        }
        const fl = segs.map(([h, w], n) => {
          const x = el('div', 'wpg-fl');
          const o = side === 'right' ? 'left' : 'right';
          x.style.cssText = `float:${o};clear:${o};width:${w}px;height:${h}px`;
          // a line between two that stand side by side, as long as both do
          if (!mb && line !== 'none' && n === 0 && w > 0 && z && a && e === ea) {
            x.classList.add('vr', 'ln-' + line, side);
          }
          return x;
        });
        e.prepend(...fl);
      };
      free(ea, a, know.z, wa, sa);
      free(ez, z, know.a, wz, sz);
      if (a) bigs(a);
      if (z) bigs(z);
      if (mb) {
        mb.querySelectorAll(':scope>.wpg-fl').forEach((x) => x.remove());
        mb.style.marginTop = mTop + 'px';
        const fl = (end: number, w: number, side: string): HTMLElement | null => {
          const h = Math.min(H * 2, end + (end >= FAR ? 0 : breath * 0.5)) - mTop;
          if (h <= 0) return null;
          const x = el('div', 'wpg-fl');
          x.style.cssText = `float:${side};width:${w + gap}px;height:${h}px`;
          return x;
        };
        mb.prepend(...[a ? fl(q(know.a, a.lh), wa, sa) : null, z ? fl(q(know.z, z.lh), wz, sz) : null].filter((x): x is HTMLElement => !!x));
      }
    };
    const ends = (): Record<'m' | 'a' | 'z', number> => ({ m: mTop + height(mi), a: height(a?.sc ?? null), z: height(z?.sc ?? null) });
    const open = new Set<'m' | 'a' | 'z'>([...(mb ? (['m'] as const) : []), ...(a ? (['a'] as const) : []), ...(z ? (['z'] as const) : [])]);
    // the first to end ends where it does whatever the others do; then the next, now that its room is known
    for (;;) {
      lay();
      if (open.size < 2) break;
      const e = ends();
      const first = [...open].sort((x, y) => e[x] - e[y])[0];
      if (!first || e[first] >= H) break;
      const other = first === 'a' ? 'z' : 'a';
      know[first] = first === 'm' ? e.m - mTop : e[first];
      open.delete(first);
      if (mb) continue;
      // one line that is left of the other text does not open to the whole width
      lay();
      if (ends()[other] - q(e[first], lc) > lc * 1.5) break;
      know[first] = FAR;
      lay();
      break;
    }
    this.ruled(p);
    p.main = mb ? mTop + height(mi) : 0;
    return p;
  }
  /** the line between two texts that stand side by side goes down as long as both do */
  private ruled(p: Part): void {
    const h = Math.min(...p.flows.map((f) => height(f.sc)));
    p.shape?.querySelectorAll<HTMLElement>('.vr').forEach((x) => x.style.setProperty('--vh', h + 'px'));
  }
  /** A text side by side with the main one: each of its paragraphs begins at the height of the one it stands against. */
  private level(main: HTMLElement[]): void {
    const rows: { m: HTMLElement; its: { it: Item; f: Flow }[] }[] = [];
    /** the last passage that was put in its place in each text */
    const last = new Map<Flow, HTMLElement>();
    const flows = this.stacks.flatMap((s) => s.parts.flatMap((p) => p.flows));
    const from = new Map<string, HTMLElement>();
    for (const m of main) for (const aid of (m.dataset['par'] ?? '').split(' ')) if (aid) from.set(aid, m);
    // in two columns of one page a chapter's name that nothing stands against is over both
    const heads = this.o.lay === 'face' && !this.spread ? main.filter((m) => !m.dataset['par'] && m.matches('h1,.st-title,.ptoc,.psix')) : [];
    for (const m of heads) {
      const col = m.closest('.wpg-col')?.getBoundingClientRect();
      const all = m.closest('.wpg-cols')?.getBoundingClientRect();
      m.style.marginInlineEnd = col && all ? `${all.width - col.width ? all.left - col.left : 0}px` : '';
      rows.push({ m, its: [] });
    }
    if (!from.size && !heads.length) return;
    for (const f of flows)
      for (const it of f.items) {
        const aid = it.el.dataset['of'];
        const m = aid && it.p.kind === 'par' && !['foot', 'win', 'winl', 'end'].includes(it.p.at) ? from.get(aid) : undefined;
        if (!m) {
          // (what goes on from the page before, and its words in the main text ended there)
          if (!last.has(f) || !rows.length) last.set(f, it.el);
          continue;
        }
        const r = rows.find((x) => x.m === m);
        if (r) r.its.push({ it, f });
        else rows.push({ m, its: [{ it, f }] });
      }
    rows.sort((x, y) => main.indexOf(x.m) - main.indexOf(y.m));
    const pad = (e: HTMLElement, d: number): void => {
      if (d < 0.5) return;
      e.style.paddingTop = d + 'px';
      this.pushed.push(e);
    };
    for (const r of rows) {
      const base = r.m.parentElement;
      if (!base) continue;
      const ym = top(r.m) - top(base);
      if (!r.its.length) {
        for (const [f, e] of last) pad(r.m, e.getBoundingClientRect().bottom - top(f.sc) - (top(r.m) - top(base)));
        continue;
      }
      for (const { it, f } of r.its) last.set(f, it.el);
      const ys = r.its.map(({ it, f }) => top(it.el) - top(f.sc));
      const y = Math.max(ym, ...ys);
      pad(r.m, y - ym);
      r.its.forEach(({ it }, n) => pad(it.el, y - (ys[n] ?? y)));
    }
  }
  private measure(p: Part): void {
    if (!p.shape) p.main = height(p.el.querySelector('.wpg-in'));
    const inner = Math.max(p.main, ...p.flows.map((f) => height(f.sc)));
    if (p.shape) p.shape.style.height = inner + 'px';
    p.nat = height(p.el);
    p.over = Math.max(0, p.nat - inner);
  }

  // -------------------------------------------------------------- the page itself

  /** the farthest place of `lo`…`hi` that `ok` is true of, from a guess on */
  private far(ok: (n: number) => boolean, lo: number, hi: number, guess: number): number {
    let good = lo;
    let bad = -1;
    let step = Math.max(6, Math.round(guess / 6));
    let x = Math.min(hi, lo + Math.max(1, guess));
    while (x > good) {
      if (!ok(x)) {
        bad = x;
        break;
      }
      good = x;
      if (x === hi) return good;
      x = Math.min(hi, x + step);
      step *= 2;
    }
    if (bad < 0) return good;
    while (bad - good > 1) {
      const mid = (good + bad) >> 1;
      if (ok(mid)) good = mid;
      else bad = mid;
    }
    return good;
  }
  /** what is at hand of the text does not fill the page, and more of it will come */
  hungry = false;

  /** lays the whole of what was given on the page, whether it has room there or not */
  show(): void {
    this.build(this.atoms.map((a) => a.el));
  }
  make(): SheetMade {
    const o = this.o;
    const begun = (n: number): boolean => this.trial(n).begun;
    let most = 0;
    // farther and farther, as the places become known
    for (let hi = this.upto(Math.max(60, o.guess * 2)); ; hi = this.upto(hi * 2)) {
      most = this.far(begun, most, hi, most ? hi - most : o.guess);
      if (most < hi || hi === this.upto(hi + 1)) break;
    }
    if (this.open && this.last === this.atoms.length && most === this.spots.length - 1) {
      this.hungry = true;
      return { used: 0, rest: null, main: [], took: 0 };
    }
    let n = most;
    if (most > 0) {
      const whole = this.trial(most).all ? most : this.far((x) => this.trial(x).all, 0, most, Math.max(1, Math.floor(most * 0.7)));
      if (whole < most) {
        const t = this.trial(whole);
        const least = Math.ceil((most * (o.how?.keep ?? layDef(o.lay).keep)) / 100);
        const line = lineOf(o.conf.size, 1.42);
        // the commentary's end passes on when the text would be cut too short for its sake, or the page stay white
        const to = whole >= least && t.white < Math.max(2.2 * line, 0.05 * (this.stacks[0]?.h ?? 0)) ? whole : Math.max(whole + 1, least);
        n = Math.min(to, most);
      }
      n = this.lone(this.lineEnd(n, most));
    } else if (this.upto(1) > 0 && ![...o.carry.values()].some((l) => l.length)) {
      // what is written on the first words alone is more than a page: they stand, and it goes on
      n = this.far((x) => this.trial(x).main <= lineOf(o.conf.size, 1.42) * 2.2, 1, this.upto(80), 12);
    }
    if (this.at !== n || !this.stacks.length) this.put(n);
    if (this.short) this.mains[this.mains.length - 1]?.parentElement?.querySelectorAll('p.psplit').forEach((x) => x.classList.remove('psplit'));
    this.settle();
    for (const aid of this.seen) o.placed.add(aid);
    if (this.mains.some((e) => e.matches('h1') || !!e.querySelector('h1'))) o.named.clear();
    for (const sid of this.shown) o.named.add(sid);
    const s = this.spots[n];
    if (!s || n === 0) return { used: 0, rest: null, main: [], took: 0 };
    if (s.k < 0) return { used: s.i + 1, rest: null, main: this.mains, took: n };
    const rest = this.cutOf(s.i)?.cut(s.k)[1] ?? null;
    if (rest) rest.style.paddingTop = '';
    return { used: s.i, rest, main: this.mains, took: n };
  }
  /** A page does not end in the middle of a line: on to its end, or, when what is written on the line's next words has no
      room here, back to the end of the line before. */
  private lineEnd(n: number, most: number): number {
    const s = this.spots[n];
    if (!s || s.k < 0) return n;
    const here = (x: number): boolean => this.spots[x]?.i === s.i;
    const at = this.trial(n).line;
    for (let x = n; x < n + 40; x++) {
      if (!here(x + 1) || Math.abs(this.trial(x + 1).line - at) > 2) {
        if (this.trial(x).loose) break;
        return x;
      }
      if (x + 1 > most || !this.trial(x + 1).begun) break;
    }
    for (let x = n - 1; x > 0 && x > n - 60; x--) {
      const t = this.trial(x);
      if (t.begun && (!here(x) || (!t.loose && Math.abs(this.trial(x + 1).line - t.line) > 2))) return x;
    }
    this.short = true;
    return n;
  }
  /** one line alone at the foot of a page, when the page holds more than it, waits for the next page */
  private lone(n: number): number {
    const s = this.spots[n];
    if (!s || s.k < 0 || s.i === 0) return n;
    if (this.at !== n) this.put(n);
    const e = this.mains[this.mains.length - 1];
    if (!e || e.classList.contains('prow') || height(e) > parseFloat(getComputedStyle(e).lineHeight || '0') * 1.6) return n;
    const back = this.spots.findIndex((x) => x.i === s.i - 1 && x.k < 0);
    // but not when much of the page would stay white for it
    return back > 0 && this.trial(back).begun && this.trial(back).white < 0.1 * (this.stacks[0]?.h ?? 0) ? back : n;
  }

  /** Every part gets its share of the page, and what is over it goes on to the next one. */
  private settle(): void {
    const left = new Map([...this.due].map(([k, l]): [string, HTMLElement[]] => [k, l.slice()]));
    let kept = this.mains.length > 0;
    for (const s of this.stacks) {
      const nat = s.parts.reduce((x, p) => x + p.nat, 0);
      if (nat <= s.h + 0.5) {
        kept ||= s.parts.some((p) => p.flows.some((f) => f.items.length));
        continue;
      }
      for (const p of s.parts) this.least(p);
      const caps = share(s.h, s.parts);
      s.parts.forEach((p, k) => {
        const cap = (caps[k] ?? p.nat) - p.over;
        for (const f of p.flows) {
          f.cap = cap;
          this.trim(f, left, kept);
          if (p.shape) bigs(f);
          kept ||= f.items.length > 0;
        }
        if (p.shape) p.shape.style.height = Math.max(p.main, ...p.flows.map((f) => height(f.sc))) + 'px';
        this.ruled(p);
      });
    }
    this.o.carry.clear();
    for (const [k, l] of left) this.o.carry.set(k, l);
    // a text of which nothing stayed here leaves no name behind
    for (const b of this.o.bodies) b.querySelectorAll('.wpg-tx').forEach((t) => !t.childElementCount && (t.previousElementSibling?.classList.contains('wpg-an') && t.previousElementSibling.remove(), t.remove()));
    for (const b of this.o.bodies) b.querySelectorAll<HTMLElement>('.wpg-part').forEach((p) => !p.querySelector('.wpg-tx,.wpg-in') && p.remove());
    for (const b of this.o.bodies) for (const p of b.querySelectorAll<HTMLElement>('p.psplit')) if (getComputedStyle(p).textAlign !== 'justify') p.classList.remove('psplit');
  }
  private trim(f: Flow, left: Map<string, HTMLElement[]>, kept: boolean): void {
    // the room beside a large word is left again when the text is cut: a line is kept for it
    if (unbig(f.sc)) f.cap -= f.lh * 0.5;
    const fits = (): boolean => height(f.sc) <= f.cap + 0.5;
    const wait = (i: Item, e: HTMLElement): void => {
      e.style.paddingTop = '';
      left.set(i.key, [e, ...(left.get(i.key) ?? [])]);
    };
    while (f.items.length && !fits()) {
      const it = f.items.pop();
      const box = it?.el.parentElement;
      if (!it || !box) break;
      const mark = document.createComment('');
      it.el.replaceWith(mark);
      if (!fits() && f.items.length) {
        mark.remove();
        wait(it, it.el);
        continue;
      }
      const c = cutter(it.el);
      let best = -1;
      for (let lo = 0, hi = (c?.n ?? 0) - 1; c && lo <= hi; ) {
        const mid = (lo + hi) >> 1;
        const head = c.cut(mid)[0];
        mark.before(head);
        if (fits()) {
          best = mid;
          lo = mid + 1;
        } else hi = mid - 1;
        head.remove();
      }
      if (c && best >= 0) {
        const [head, tail] = c.cut(best);
        mark.before(head);
        head.style.paddingTop = it.el.style.paddingTop;
        f.items.push({ ...it, el: head });
        box.classList.add('cutoff');
        wait(it, tail);
      } else if (!f.items.length && !kept) {
        // what cannot be cut, on a page that has nothing else, stands as it is
        mark.before(it.el);
        f.items.push(it);
        mark.remove();
        return;
      } else wait(it, it.el);
      mark.remove();
      break;
    }
  }
}

/** Takes away the room that was left beside the large opening words → whether there was any. */
function unbig(e: HTMLElement): boolean {
  const l = e.querySelectorAll('.pbs');
  l.forEach((x) => {
    const p = x.parentNode;
    x.remove();
    p?.normalize();
  });
  return l.length > 0;
}
/** The large opening words of a text that goes round others. Such a word is no float (one may not stand above the floats that
    keep the others' room free): it is two lines high in its line, and the line after it begins with its width left empty. */
function bigs(f: Flow): void {
  if (!f.items.some((i) => i.p.big)) return;
  unbig(f.sc);
  const put: [Text, number, number][] = [];
  for (const b of f.sc.querySelectorAll<HTMLElement>('.pbig')) {
    const p = b.closest('p');
    if (!p) continue;
    const r = b.getBoundingClientRect();
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    // does this letter stand under the first line?
    const under = (t: Text, k: number): boolean => {
      const c = withRange((range) => {
        range.setStart(t, k);
        range.setEnd(t, k + 1);
        return range.getBoundingClientRect();
      });
      return (c.top + c.bottom) / 2 > r.top + f.lh;
    };
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (!(t instanceof Text) || !t.data.trim() || b.contains(t) || !(b.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (!under(t, t.data.trimEnd().length - 1)) continue;
      let lo = 0;
      let hi = t.data.trimEnd().length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (/\s/.test(t.data.charAt(mid)) ? under(t, Math.min(mid + 1, hi)) : under(t, mid)) hi = mid;
        else lo = mid + 1;
      }
      while (lo < t.data.length && /\s/.test(t.data.charAt(lo))) lo++;
      put.push([t, lo, r.width]);
      break;
    }
  }
  for (const [t, at, w] of put) {
    const s = el('span', 'pbs');
    s.style.width = w + 'px';
    const next = at > 0 ? t.splitText(at) : t;
    next.before(s);
  }
}

/** the letters of a text beside the main one or under it; `main` = the size of the main text, whose lines are those of a text
    that stands against it */
export const textCss = (p: Placed, main: number): string => {
  const lh = p.kind === 'par' && (p.at === 'left' || p.by === 'line') ? lineOf(Math.max(main, p.size), 1.5) : lineOf(p.size, 1.32);
  return `font-size:${p.size}pt;--lh:${lh}px;line-height:${lh}px${p.font ? `;font-family:"${p.font.replace(/["\\;{}<>]/g, '')}","Frank Ruehl CLM","Noto Serif Hebrew",serif` : ''}`;
};

/** The page's height among its parts: each has at least its least, and the rest is levelled between those that need more. */
export function share(h: number, parts: { nat: number; min: number }[]): number[] {
  let lo = 0;
  let hi = Math.max(0, ...parts.map((p) => p.nat));
  const at = (x: number): number[] => parts.map((p) => Math.min(p.nat, Math.max(p.min, x)));
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (at(mid).reduce((a, b) => a + b, 0) > h) hi = mid;
    else lo = mid;
  }
  return at(lo);
}

/** the styles of these pages, after those of every page */
export const SHAPED_CSS = `
.wpg-body.sh{flex-direction:row}
.wpg-ct{flex:1 1 0;min-width:0;display:flex;flex-direction:column}
.wpg-mg{flex:none;display:flex;flex-direction:column;box-sizing:border-box}
.wpg-mg:first-child{padding-inline-end:3.4mm}
.wpg-mg:last-child{padding-inline-start:3.4mm}
.wpg-mg .wpg-part+.wpg-part{padding-top:3mm}
.wpg-part{flex:none}
.wpg-part.ln-short::before,.wpg-part.ln-thin::before,.wpg-part.ln-double::before{content:"";display:block;height:0;border-top:.5pt solid #000;margin:0 0 1.6mm;width:100%}
.wpg-part.ln-short::before{width:32%}
.wpg-part.ln-double::before{border-top:2pt double #000}
.wpg-l2{display:flex;gap:5mm;height:0;margin:0 0 1.6mm}
.wpg-l2 i{flex:1 1 0}
.wpg-l2 i:not(.ln-none)::before{content:"";display:block;border-top:.5pt solid #000}
.wpg-l2 .ln-short::before{width:32%}
.wpg-l2 .ln-double::before{border-top:2pt double #000!important}
.wpg-ct>.wpg-part:first-child:not(.ft)>.wpg-l2{display:none}
.wpg-ct>.wpg-part+.wpg-part{padding-top:3mm}
.wpg-mg>.wpg-part:first-child::before,.wpg-ct>.wpg-part:first-child:not(.ft)::before{display:none!important}
.sh .wpg-area,.wpg .sh .wpg-area{margin:0;font-size:inherit}
.wpg .sh .wpg-area.ft{margin-top:auto}
.wpg-cols{display:flex;align-items:flex-start;gap:5mm}
.wpg-col{flex:none;min-width:0;box-sizing:border-box}
.wpg-col.m{flex:1 1 0}
.wpg-col.ln-thin,.wpg-col.ln-short{border-inline:0 solid #000}
.wpg-col:first-child:not(:last-child).ln-thin{border-inline-end:.5pt solid #000;padding-inline-end:2.5mm}
.wpg-col:last-child:not(:first-child).ln-thin{border-inline-start:.5pt solid #000;padding-inline-start:2.5mm}
.wpg-col:first-child:not(:last-child).ln-double{border-inline-end:2pt double #000;padding-inline-end:2.5mm}
.wpg-col:last-child:not(:first-child).ln-double{border-inline-start:2pt double #000;padding-inline-start:2.5mm}
.wpg-shape{display:grid;grid-template-columns:100%;align-items:start}
.wpg-sh{grid-area:1/1;display:flow-root;min-width:0}
.wpg .wpg-shape .wpg-in{display:block}
.wpg-sc{display:block}
.wpg-cols .wpg-sc,.wpg-area .wpg-sc{display:flow-root}
.wpg-fl.vr{background:linear-gradient(#000,#000) no-repeat;background-size:.5pt var(--vh);background-position:calc(100% - 2.5mm) 0}
.wpg-fl.vr.left{background-position:2.5mm 0}
.wpg-fl.vr.ln-double{background-image:linear-gradient(90deg,#000 25%,transparent 25% 75%,#000 75%);background-size:2pt var(--vh)}
.wpg-tx{text-align:justify}
.wpg-tx.cn{column-gap:6mm;column-fill:balance}
.wpg .wpg-tx p,.wpg .wpg-tx li{font-size:1em}
.wpg .ownf p:not([class*="st-"]){font-family:inherit}
.wpg .owns p{font-size:1em}
.wpg .wpg-tx .pn{break-inside:auto;margin:0 0 .3em}
.wpg .wpg-tx .pn.par>*:last-child{margin-bottom:0}
.wpg .wpg-tx.run .pn,.wpg .wpg-tx.run .pn>p{display:inline;margin:0;text-indent:0}
.wpg .wpg-tx.run .pn>p::after{content:" "}
.wpg .wpg-tx.run.cutoff{text-align-last:justify}
.wpg .wpg-an{margin:0;padding-bottom:.6mm}
.wpg .wpg-shape .wpg-an{padding-bottom:0}
.wpg .wpg-shape .wpg-tx p,.wpg .wpg-mg .wpg-tx p{line-height:inherit!important;margin:0}
.wpg .wpg-shape .wpg-tx .pn{margin:0}
.wpg .wpg-shape .wpg-tx :is(span,b,i,u,s,small,sup,sub,big){line-height:0}
.wpg .wpg-shape.mid .wpg-tx:not(.run) p:last-child,.wpg .wpg-shape.mid .wpg-tx.run:not(.cutoff){text-align-last:center}
.wpg .wpg-shape.mid .wpg-tx p.psplit{text-align-last:justify}
.wpg .wpg-shape .wpg-in p{line-height:inherit}
.wpg .wpg-shape .wpg-in table,.wpg .wpg-shape .wpg-tx table{width:auto;max-width:100%}
.wpg .wpg-tx.big .pbig{float:right;font-size:2.15em;line-height:calc(var(--lh)*2)!important;font-weight:700;margin-inline-end:.12em}
.wpg .wpg-shape .wpg-tx.big .pbig{float:none;display:inline-block;height:var(--lh);vertical-align:top;margin:0;padding-inline-end:.12em}
.wpg .wpg-shape .wpg-tx.big .pbs{display:inline-block;height:0}
.wpg .wpg-shape .wpg-tx.big .pn:has(.pbig){min-height:calc(var(--lh)*2)}
.wpg .sh:has(>.wpg-mg) .psh{position:static;display:inline;width:auto;margin:0;font:inherit;font-weight:700;color:inherit}
.wpg .sh:has(>.wpg-mg) .psh::after{content:attr(data-t) ". "}
`;
