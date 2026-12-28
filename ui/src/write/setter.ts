// The setter of the pages: what makes pages of a text and of the notes written on it. ONE setter for the whole program:
// the editor's documents (pages.ts) and everything else that is printed (the reader's print window,
// reader/src/38-print-window.ts, which loads this very file, built apart as `assets/setter.js`) are laid out by it.
//
// The browser has no notes at the foot of a page, so the pages are made here: page after page takes as many of the
// text's lines as fit together with the notes written on them. A paragraph that does not fit whole is cut at a word,
// where its lines end — the place is found by trying (a binary search over its words, measuring the page as the
// browser laid it out), so what is measured is exactly what is printed.
//
// This file stands alone: it imports nothing, as the reader loads it without the editor.

/** A number as a note's mark in letters: א ב … י יא … טו טז … ק קא … */
export function hebMark(n: number): string {
  if (n <= 0) return '';
  let out = '';
  let rest = n;
  const hundreds = ['', 'ק', 'ר', 'ש', 'ת', 'תק', 'תר', 'תש', 'תת', 'תתק'];
  while (rest >= 1000) {
    out += 'תתר';
    rest -= 1000;
  }
  out += hundreds[Math.floor(rest / 100)] ?? '';
  rest %= 100;
  if (rest === 15) return out + 'טו';
  if (rest === 16) return out + 'טז';
  out += ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'][Math.floor(rest / 10)] ?? '';
  out += ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'][rest % 10] ?? '';
  return out;
}

/** how the pages are set; kept with the document */
export interface PageConf {
  paper: string;
  /** the margins, mm */
  top: number;
  bottom: number;
  side: number;
  /** more margin at the side the pages are bound at, mm; printed on one side of the paper it is always the right one */
  bind: number;
  one: boolean;
  /** the letters of the main text and of what is under it, points */
  size: number;
  nsize: number;
  /** columns of the texts under the main one */
  cols: number;
  /** columns of the main text itself, on the pages alone (while writing it is always one); 1 where a text stands side by side with it */
  mcols: number;
  /** the pages' numbers: Hebrew letters, digits, or none */
  nums: string;
  /** a line at the head of the page: the document's name and the chapter */
  head: boolean;
  /** the sheet on its side (never of a document that is written) */
  land?: boolean;
}
/** a page's size as it is set, mm */
export function pageSize(conf: PageConf): { w: number; h: number } {
  const p = PAPERS[conf.paper] ?? { w: 210, h: 297 };
  return conf.land ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
}
export const pageDefaults = (): PageConf => ({ paper: 'a4', top: 22, bottom: 20, side: 24, bind: 0, one: false, size: 13, nsize: 10.5, cols: 1, mcols: 1, nums: 'heb', head: true });
export const PAPERS: Record<string, { w: number; h: number; name: string }> = {
  a4: { w: 210, h: 297, name: 'A4' },
  b5: { w: 176, h: 250, name: 'B5' },
  s17: { w: 170, h: 240, name: '17 × 24 ס"מ' },
  a5: { w: 148, h: 210, name: 'A5' },
  letter: { w: 216, h: 279, name: 'Letter' },
};
const num = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def);
/** what was kept with a document, read as it is */
export function pageConf(v: unknown): PageConf {
  const d = pageDefaults();
  if (!v || typeof v !== 'object') return d;
  const o = v as Record<string, unknown>;
  const paper = typeof o['paper'] === 'string' && o['paper'] in PAPERS ? o['paper'] : d.paper;
  const nums = o['nums'] === 'num' || o['nums'] === 'none' ? o['nums'] : 'heb';
  return { paper, top: num(o['top'], d.top, 5, 60), bottom: num(o['bottom'], d.bottom, 5, 60), side: num(o['side'], d.side, 5, 60), bind: num(o['bind'], d.bind, 0, 40), one: o['one'] === true, size: num(o['size'], d.size, 7, 30), nsize: num(o['nsize'], d.nsize, 6, 24), cols: o['cols'] === 2 ? 2 : 1, mcols: o['mcols'] === 2 ? 2 : 1, nums, head: o['head'] !== false };
}

/** The styles of the pages, the same on the screen and in print. Everything is under `.wpg`. */
export function pagesCss(conf: PageConf, font: string, docStyles: string, openings = ''): string {
  const f = font.replace(/["\\;{}<>]/g, '');
  return `.wpg{direction:rtl}
.wpg-page{box-sizing:border-box;position:relative;overflow:hidden;display:flex;flex-direction:column;background:#fff;color:#000;font-family:"${f}","Frank Ruehl CLM","Noto Serif Hebrew",serif;font-size:${conf.size}pt;line-height:1.5;text-align:justify;font-variant-numeric:lining-nums}
.wpg-head{flex:none;display:flex;justify-content:space-between;gap:8mm;height:6mm;margin-bottom:4mm;border-bottom:.35pt solid #777;font-size:.74em;line-height:1.3;color:#333;white-space:nowrap;overflow:hidden}
.wpg-head.off{border-color:transparent}
.wpg-body{flex:1 1 0;min-height:0;display:flex;flex-direction:column}
.wpg-main{flex:1 1 auto;min-height:0}
.wpg-in,.wpg-ain{display:flow-root}
.wpg-in>:first-child,.wpg-ain>:first-child,.wpg-in>.prow:first-child>.pc>:first-child{margin-top:0}
.wpg .wpg-area{flex:none;margin:3mm 0 0;padding:0;color:#000;font-size:${conf.nsize}pt;line-height:1.42}
.wpg-area::before{content:"";display:block;width:32%;border-top:.5pt solid #000;margin-bottom:1.6mm}
.wpg-area.dh::before{width:100%}
.wpg-an{text-align:center;font-weight:700;font-size:.9em;margin-bottom:.8mm}
.wpg-area.c2 .wpg-ain{column-count:2;column-gap:6mm;column-fill:balance}
.wpg-in.m2{column-count:2;column-gap:7mm;column-fill:balance}
.wpg-in.m2>h1,.wpg-in.m2>.ptoc,.wpg-in.m2>.psix,.wpg-in.m2>table,.wpg-in.m2>.pimg,.wpg-in.m2>.pdiv{column-span:all}
.wpg-in.m2>h2,.wpg-in.m2>h3,.wpg-in.m2>h4{break-after:avoid-column}
.wpg-in.m2 .psh{position:static;display:inline;width:auto;margin:0;font:inherit;font-weight:700;color:inherit}
.wpg-in.m2 .psh::after{content:attr(data-t) ". "}
.wpg-foot{flex:none;height:9mm;display:flex;align-items:flex-end;justify-content:center;font-size:.86em;color:#222}
.wpg p{margin:0 0 .42em;text-align:justify;orphans:1;widows:1}
.wpg h1,.wpg h2,.wpg h3,.wpg h4{margin:.9em 0 .4em;line-height:1.25;text-align:start;font-weight:700}
.wpg h1{font-size:1.7em;text-align:center;margin:.3em 0 .7em}
.wpg h2{font-size:1.35em}
.wpg h3{font-size:1.15em}
.wpg h4{font-size:1em}
.wpg p.st-title{font-size:2.1em;font-weight:700;text-align:center;margin:.6em 0 .7em;line-height:1.2}
.wpg p.st-center{text-align:center}
.wpg p.st-small{font-size:.85em}
.wpg p.st-quote,.wpg blockquote{margin:.3em 1.6em .5em;font-size:.95em}
.wpg blockquote p{margin-bottom:.2em}
.wpg .psrc{margin:0 1.6em .7em;font-size:.82em;font-weight:700;color:#333;text-align:start}
.wpg .pdiv{margin:1.2em 0 .7em;padding-bottom:.2em;border-bottom:.6pt solid #000;text-align:center;font-weight:700}
.wpg hr{border:0;border-top:.5pt solid #666;margin:.8em 0}
.wpg ul,.wpg ol{margin:0 0 .42em;padding-inline-start:1.7em}
.wpg ol.heb{list-style-type:hebrew}
.wpg li.pcont{list-style:none}
.wpg li>p{margin-bottom:.15em}
.wpg table{border-collapse:collapse;width:100%;margin:.4em 0 .7em;font-size:.94em}
.wpg td,.wpg th{border:.5pt solid #555;padding:.15em .45em;vertical-align:top;text-align:start}
.wpg th{background:#ededed;font-weight:700}
.wpg td p,.wpg th p{margin:0;text-align:start}
.wpg .pimg{margin:.5em 0;text-align:center}
.wpg .pimg.right{text-align:right}
.wpg .pimg.left{text-align:left}
.wpg .pimg img{max-width:100%}
.wpg .pbm{display:none}
.wpg .psh{position:absolute;left:1.5mm;width:${Math.max(8, conf.side - 3.5)}mm;margin-top:.25em;font:700 ${Math.max(6, conf.size * 0.62)}pt/1.2 var(--ui,sans-serif);text-align:start;text-indent:0;white-space:normal;color:#222}
.wpg .psh::after{content:attr(data-t)}
${conf.one ? '' : '.wpg-page:nth-child(even) .psh{left:auto;right:1.5mm}'}
.wpg .pfn{font-size:.68em;line-height:0;vertical-align:super;font-weight:400;font-style:normal;text-decoration:none;padding-inline-start:.08em}
.wpg .pn{margin:0 0 .28em;break-inside:avoid-column}
.wpg .pn p{margin:0 0 .12em}
.wpg .pn.pcont{break-inside:auto}
.wpg .pnl{font-weight:700;padding-inline-end:.35em}
.wpg .pdl{font-weight:700}
.wpg .pcont{text-indent:0!important}
.wpg p.psplit{text-align-last:justify!important}
.wpg p.st-center,.wpg .psrc,.wpg .pdiv,.wpg .ptoc p,.wpg .psix p{text-align-last:auto}
.wpg p.st-line{height:2.1em;margin:0;border-bottom:.4pt solid #888}
.wpg .prow{display:flex;gap:7mm;align-items:flex-start}
.wpg .prow>.pc{flex:1 1 0;min-width:0}
.wpg .ptoc p,.wpg .psix p{display:flex;gap:.6em;align-items:baseline;margin:0 0 .18em;text-align:start}
.wpg .ptoc p::after,.wpg .psix p::after{content:"";flex:1;order:1;border-bottom:.5pt dotted #777;transform:translateY(-.25em)}
.wpg .ptoc .ptn,.wpg .psix .ptn{order:2;white-space:nowrap}
.wpg .ptoc .l2{padding-inline-start:1.4em}
.wpg .ptoc .l3{padding-inline-start:2.8em}
.wpg .ptoc .l4{padding-inline-start:4.2em}
.wpg a{color:inherit;text-decoration:none}
${openings}
${docStyles}
.wpg .wpg-area p,.wpg .wpg-area li{font-size:1em}
`;
}

/** the element a page surely holds */
function $(sel: string, root: ParentNode): HTMLElement {
  const e = root.querySelector<HTMLElement>(sel);
  if (!e) throw new Error('missing ' + sel);
  return e;
}
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};

/** an atom of the main flow: a block (or a row of blocks that stand side by side), never torn from the page's logic */
export interface Atom {
  el: HTMLElement;
  /** a new page begins before it */
  fresh?: boolean;
  /** it is never cut in two (a heading, a picture) */
  whole?: boolean;
  /** a heading: it does not end a page */
  heading?: boolean;
}
export interface Area {
  sid: string;
  name: string;
  kind: 'dh' | 'notes';
  /** its name stands over it also when it is the only one */
  named?: boolean;
}
export interface Source {
  title: string;
  atoms: Atom[];
  /** the texts under the main one, in their order, and each note's own text and element */
  areas: Area[];
  notes: Map<string, { sid: string; el: HTMLElement }>;
  /** a text stands side by side with the main one */
  pars: boolean;
  /** a long text comes part by part: the next atoms (their notes were put into `notes`), or null when it is over */
  more?: () => Promise<Atom[] | null>;
}

// ---------------------------------------------------------------- cutting an element in two

function texts(root: Node): Text[] {
  const out: Text[] = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n instanceof Text) out.push(n);
  return out;
}
/** the places an element may be cut at: the beginnings of its words (the n-th text inside it, and the letter there) */
function cuts(root: HTMLElement): [number, number][] {
  const out: [number, number][] = [];
  let space = true;
  let any = false;
  texts(root).forEach((t, ti) => {
    if (t.parentElement?.closest('.pfn,.pnl,.pdl,.ptn')) return;
    const s = t.data;
    for (let i = 0; i < s.length; i++) {
      const sp = /\s/.test(s.charAt(i));
      if (!sp && space && any) out.push([ti, i]);
      if (!sp) any = true;
      space = sp;
    }
  });
  return out;
}
/** The element up to a cut, and from it on. */
function cutAt(src: HTMLElement, at: [number, number]): [HTMLElement, HTMLElement] {
  const head = src.cloneNode(true) as HTMLElement;
  const tail = src.cloneNode(true) as HTMLElement;
  const th = texts(head)[at[0]];
  const tt = texts(tail)[at[0]];
  if (th && tt && head.lastChild && tail.firstChild) {
    const r = document.createRange();
    r.setStart(th, at[1]);
    r.setEndAfter(head.lastChild);
    r.deleteContents();
    const r2 = document.createRange();
    r2.setStartBefore(tail.firstChild);
    r2.setEnd(tt, at[1]);
    r2.deleteContents();
  }
  tidy(head, tail);
  return [head, tail];
}
/** After a cut: what was left empty goes, and what goes on is marked so (no indent, no number of its own). */
function tidy(head: HTMLElement, tail: HTMLElement): void {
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
interface Cutter {
  n: number;
  cut(k: number): [HTMLElement, HTMLElement];
}
function cutter(src: HTMLElement): Cutter | null {
  if (src.tagName === 'TABLE') {
    const rows = src.querySelectorAll(':scope > tbody > tr').length;
    return rows > 1 ? { n: rows - 1, cut: (k) => cutRows(src, k + 1) } : null;
  }
  if (src.classList.contains('prow')) {
    // a row of texts side by side: each side is cut at the same share of its own words
    const sides = [...src.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    const all = sides.map((s) => cuts(s));
    const lead = all[0] ?? [];
    if (lead.length < 1) return null;
    return {
      n: lead.length,
      cut: (k) => {
        const head = src.cloneNode(false) as HTMLElement;
        const tail = src.cloneNode(false) as HTMLElement;
        sides.forEach((s, i) => {
          const c = all[i] ?? [];
          const j = i === 0 ? k : Math.round(((k + 1) / (lead.length + 1)) * (c.length + 1)) - 1;
          const at = c[Math.max(0, Math.min(c.length - 1, j))];
          if (at && j >= 0 && j < c.length) {
            const [h, t] = cutAt(s, at);
            t.classList.remove('pcont');
            head.appendChild(h);
            tail.appendChild(t);
          } else if (j < 0) {
            head.appendChild(s.cloneNode(false));
            tail.appendChild(s.cloneNode(true));
          } else {
            head.appendChild(s.cloneNode(true));
            tail.appendChild(s.cloneNode(false));
          }
        });
        return [head, tail];
      },
    };
  }
  const c = cuts(src);
  return c.length ? { n: c.length, cut: (k) => cutAt(src, c[k] ?? [0, 0]) } : null;
}

// ---------------------------------------------------------------- the pages

export class Setter {
  private page!: HTMLElement;
  private inMain!: HTMLElement;
  private body!: HTMLElement;
  private areaEls = new Map<string, HTMLElement>();
  private placed = new Set<string>();
  private carry = new Map<string, HTMLElement[]>();
  private chapter = '';
  private pageChapter = '';
  pages: HTMLElement[] = [];
  constructor(
    private host: HTMLElement,
    private src: Source,
    private conf: PageConf,
  ) {}

  private newPage(): void {
    const p = pageSize(this.conf);
    const page = el('div', 'wpg-page');
    // a Hebrew book opens at its right side: its first page, and every odd one, is bound at the right, the even ones at the left
    const right = this.conf.one || this.pages.length % 2 === 0;
    const { top, bottom, side, bind } = this.conf;
    page.style.cssText = `width:${p.w}mm;height:${p.h}mm;padding:${top}mm ${side + (right ? bind : 0)}mm ${bottom}mm ${side + (right ? 0 : bind)}mm`;
    page.innerHTML = `<div class="wpg-head${this.conf.head ? '' : ' off'}"><span class="wpg-ht"></span><span class="wpg-hc"></span></div><div class="wpg-body"><div class="wpg-main"><div class="wpg-in"></div></div></div><div class="wpg-foot"></div>`;
    this.host.replaceChildren(page);
    this.page = page;
    this.body = $('.wpg-body', page);
    this.inMain = $('.wpg-in', page);
    // the main text in two columns: only where no text stands side by side with it, which has columns of its own
    if (this.conf.mcols === 2 && !this.src.pars) this.inMain.classList.add('m2');
    this.areaEls.clear();
    this.pageChapter = this.chapter;
  }
  private area(sid: string): HTMLElement {
    let a = this.areaEls.get(sid);
    if (!a) {
      const info = this.src.areas.find((x) => x.sid === sid);
      const box = el('div', `wpg-area ${info?.kind ?? 'notes'}${this.conf.cols === 2 ? ' c2' : ''}`);
      box.dataset['sid'] = sid;
      if ((this.src.areas.length > 1 || info?.named) && info?.name) {
        const n = el('div', 'wpg-an');
        n.textContent = info.name;
        box.appendChild(n);
      }
      a = el('div', 'wpg-ain');
      box.appendChild(a);
      // the areas stand in the order of the document's texts
      const order = this.src.areas.map((x) => x.sid);
      const after = [...this.body.querySelectorAll<HTMLElement>('.wpg-area')].find((x) => order.indexOf(x.dataset['sid'] ?? '') > order.indexOf(sid));
      this.body.insertBefore(box, after ?? null);
      this.areaEls.set(sid, a);
    }
    return a;
  }
  private dropEmptyAreas(): void {
    for (const [sid, a] of this.areaEls)
      if (!a.childElementCount) {
        a.parentElement?.remove();
        this.areaEls.delete(sid);
      }
  }
  private used(): number {
    let used = this.inMain.getBoundingClientRect().height;
    for (const a of this.body.querySelectorAll<HTMLElement>('.wpg-area')) {
      const cs = getComputedStyle(a);
      used += a.getBoundingClientRect().height + parseFloat(cs.marginTop);
    }
    return used;
  }
  private fits(): boolean {
    return this.used() <= this.body.clientHeight + 0.5;
  }
  /** the page has nothing yet but headings (and `but`) */
  private bare(but?: HTMLElement): boolean {
    return [...this.inMain.children].every((x) => x === but || x.matches('h1,h2,h3,h4,.st-title'));
  }
  /** how much of the page's height is still empty: 0 to 1 */
  private free(): number {
    const all = this.body.clientHeight || 1;
    return (all - this.used()) / all;
  }
  /** The chapter the text is in from here on: a heading's words, or a name an element carries with it (`data-ch`: a daf,
      whose number stands inside the text). */
  private chapterOf(e: HTMLElement): void {
    const h1 = e.matches('h1') ? e : e.querySelector<HTMLElement>('h1');
    const name = h1 ? (h1.textContent ?? '') : e.dataset['ch'];
    if (name === undefined) return;
    this.chapter = name;
    if (this.inMain.childElementCount === 1) this.pageChapter = name;
  }
  /** the notes written on what an element of the main text holds, which are not on a page yet */
  private notesOf(e: HTMLElement): string[] {
    const out: string[] = [];
    e.querySelectorAll<HTMLElement>('[data-aid]').forEach((x) => {
      const aid = x.dataset['aid'] ?? '';
      if (aid && this.src.notes.has(aid) && !this.placed.has(aid) && !out.includes(aid)) out.push(aid);
    });
    return out;
  }
  /** Puts an element of the main text on the page with its notes → what was put (to take back when it does not fit). */
  private put(e: HTMLElement): { els: HTMLElement[]; aids: string[] } {
    this.inMain.appendChild(e);
    const aids = this.notesOf(e);
    const els: HTMLElement[] = [e];
    // a note brings the notes written on it: the list grows while it is gone over
    for (let k = 0; k < aids.length; k++) {
      const n = this.src.notes.get(aids[k] ?? '');
      if (!n) continue;
      const c = n.el.cloneNode(true) as HTMLElement;
      this.area(n.sid).appendChild(c);
      els.push(c);
      for (const more of this.notesOf(c)) if (!aids.includes(more)) aids.push(more);
    }
    return { els, aids };
  }
  private take(p: { els: HTMLElement[] }): void {
    for (const e of p.els) e.remove();
    this.dropEmptyAreas();
  }
  /** the most of an element that fits: the place of the cut, by trying */
  private most(c: Cutter, fitsWith: (head: HTMLElement) => boolean): number {
    let lo = 0;
    let hi = c.n - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [head] = c.cut(mid);
      if (fitsWith(head)) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best;
  }
  /** A note that goes on from the page before, or that must begin on this page though it does not fit whole. */
  private putNote(sid: string, e: HTMLElement): HTMLElement | null {
    const a = this.area(sid);
    a.appendChild(e);
    if (this.fits()) return null;
    e.remove();
    const c = cutter(e);
    const k = c
      ? this.most(c, (head) => {
          a.appendChild(head);
          const ok = this.fits();
          head.remove();
          return ok;
        })
      : -1;
    if (!c || k < 0) {
      // not even its first words: it waits whole for the next page (or, on a page that has nothing else, stands as it is)
      if (this.inMain.childElementCount || this.body.querySelectorAll('.pn').length) {
        this.dropEmptyAreas();
        return e;
      }
      a.appendChild(e);
      return null;
    }
    const [head, tail] = c.cut(k);
    a.appendChild(head);
    return tail;
  }

  private finish(): void {
    this.dropEmptyAreas();
    // a paragraph cut in two fills its last line here only when it fills its lines at all
    for (const p of this.page.querySelectorAll<HTMLElement>('p.psplit')) if (getComputedStyle(p).textAlign !== 'justify') p.classList.remove('psplit');
    const n = this.pages.length + 1;
    const foot = $('.wpg-foot', this.page);
    foot.textContent = this.conf.nums === 'none' ? '' : this.conf.nums === 'num' ? String(n) : hebMark(n);
    // a page that opens with the name of what is printed says it once
    if (this.inMain.firstElementChild?.matches('.prtitle')) $('.wpg-head', this.page).classList.add('off');
    else if (this.conf.head) {
      $('.wpg-ht', this.page).textContent = this.src.title;
      // a page that opens a chapter has the chapter's name in front of it already
      const opens = this.inMain.firstElementChild?.matches('h1') || !!this.inMain.firstElementChild?.querySelector(':scope > .pc > h1');
      $('.wpg-hc', this.page).textContent = opens ? '' : this.pageChapter;
    }
    this.pages.push(this.page);
  }

  /** Makes the pages; `say` hears of each few that are ready, and `stopped` ends the work in the middle. */
  async run(say: (n: number) => void, stopped: () => boolean = () => false): Promise<void> {
    const queue = this.src.atoms.slice();
    let more = this.src.more ?? null;
    let rested = performance.now();
    /** the next parts of a long text are asked for before what is at hand is used up */
    const feed = async (): Promise<void> => {
      while (more && queue.length < 24) {
        const next = await more();
        if (stopped()) return;
        if (next) queue.push(...next);
        else more = null;
      }
    };
    await feed();
    const waiting = (): boolean => [...this.carry.values()].some((l) => l.length > 0);
    let guard = 0;
    while (queue.length || waiting()) {
      if (++guard > 20000 || stopped()) break;
      this.newPage();
      // what the page before left of its notes comes first
      let full = false;
      for (const area of this.src.areas) {
        const list = this.carry.get(area.sid) ?? [];
        const rest: HTMLElement[] = [];
        for (const e of list) {
          if (full) {
            rest.push(e);
            continue;
          }
          const left = this.putNote(area.sid, e);
          if (left) {
            rest.push(left);
            full = true;
          }
        }
        this.carry.set(area.sid, rest);
      }
      while (!full && queue.length) {
        const a = queue[0];
        if (!a) break;
        if (a.fresh && this.inMain.childElementCount) break;
        const put = this.put(a.el);
        if (this.fits()) {
          if (more && queue.length < 12) await feed();
          put.aids.forEach((x) => this.placed.add(x));
          this.chapterOf(a.el);
          queue.shift();
          continue;
        }
        this.take(put);
        full = true;
        const c = a.whole ? null : cutter(a.el);
        const k = c
          ? this.most(c, (head) => {
              const p = this.put(head);
              const ok = this.fits();
              this.take(p);
              return ok;
            })
          : -1;
        if (c && k >= 0) {
          const [head, tail] = c.cut(k);
          const p = this.put(head);
          // one line alone at the foot of a page, when the page holds more than headings, waits for the next page
          const lone = !this.bare(head) && head.getBoundingClientRect().height < parseFloat(getComputedStyle(head).lineHeight || '0') * 1.6 && !head.classList.contains('prow');
          if (lone) this.take(p);
          else {
            p.aids.forEach((x) => this.placed.add(x));
            this.chapterOf(head);
            queue[0] = { el: tail };
          }
        } else if (!this.inMain.childElementCount || (!a.whole && (this.bare() || this.free() > 0.2))) {
          // its notes are too long for what is left of the page: the text stands, and they go on to the next pages
          const alone = (e: HTMLElement): boolean => {
            this.inMain.appendChild(e);
            const ok = this.fits();
            e.remove();
            return ok;
          };
          let here = a.el;
          let rest: HTMLElement | null = null;
          if (!alone(a.el)) {
            const j = c ? this.most(c, alone) : -1;
            if (j < 0 && this.inMain.childElementCount) continue;
            if (c) [here, rest] = c.cut(Math.max(0, j));
          }
          this.inMain.appendChild(here);
          this.chapterOf(here);
          for (const aid of this.notesOf(here)) {
            const n = this.src.notes.get(aid);
            if (!n) continue;
            this.placed.add(aid);
            const clone = n.el.cloneNode(true) as HTMLElement;
            const waits = this.carry.get(n.sid) ?? [];
            const left = waits.length ? clone : this.putNote(n.sid, clone);
            if (left) this.carry.set(n.sid, [...waits, left]);
          }
          if (rest) queue[0] = { el: rest };
          else queue.shift();
        }
      }
      // a heading does not end a page: it goes with what follows it
      while (queue.length && this.inMain.childElementCount > 1) {
        const last = this.inMain.lastElementChild;
        if (!(last instanceof HTMLElement) || !(last.matches('h1,h2,h3,h4') || last.querySelector(':scope > .pc > h1, :scope > .pc > h2, :scope > .pc > h3, :scope > .pc > h4'))) break;
        last.remove();
        queue.unshift({ el: last, heading: true, whole: true });
      }
      this.finish();
      if (performance.now() - rested > 30) {
        say(this.pages.length);
        await new Promise((r) => setTimeout(r, 0));
        rested = performance.now();
      }
      await feed();
    }
    this.host.replaceChildren();
  }
}
