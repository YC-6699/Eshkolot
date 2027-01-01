// The setter of the pages: what makes pages of a text and of the notes written on it. ONE setter for the whole program:
// the editor's documents (pages.ts) and everything else that is printed (the reader's print window,
// reader/src/38-print-window.ts, which loads this very file, built apart as `assets/setter.js`) are laid out by it.
//
// The browser has no notes at the foot of a page, so the pages are made here: page after page takes as many of the
// text's lines as fit together with the notes written on them. A paragraph that does not fit whole is cut at a word,
// where its lines end — the place is found by trying (a binary search over its words, measuring the page as the
// browser laid it out), so what is measured is exactly what is printed.
//
// A page of one text and what is under it is filled here, line after line; pages of several texts (commentaries at the
// sides or around, windows, two texts face to face) are filled by shaped.ts. Which text stands where is pagelay.ts, and
// the head and the foot of the pages pagehead.ts. All of them are loaded by the reader without the editor, so nothing of
// the editor is imported here.
import { bigWord, cutter, el, lineCut, type Cutter } from './cut.ts';
import { type HeadConf, type PageFacts, headConf, headDefaults, headWrite, headingName } from './pagehead.ts';
import { type LayConf, type LayId, type Placed, type SpotSay, type TextInfo, isLay, isSpread, laysConf, partsConf, placesOf, spotsConf } from './pagelay.ts';
import { lineBox, linesOf } from './pairs.ts';
import { SHAPED_CSS, Sheet, textCss } from './shaped.ts';

export { el } from './cut.ts';
export * from './pagelay.ts';
export * from './pagehead.ts';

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
  /** a line at the head of the page */
  head: boolean;
  /** what stands in the head and in the foot, and how they look */
  hf: HeadConf;
  /** how the texts stand on the page; what was set for each layout apart; and the chapters that have one of their own */
  lay: LayId;
  lays: Partial<Record<LayId, LayConf>>;
  parts: Record<string, LayId>;
  /** what the user decided at single places of a source and its translation */
  spots: Record<string, SpotSay>;
  /** the sheet on its side (never of a document that is written) */
  land?: boolean;
}
/** a page's size as it is set, mm */
export function pageSize(conf: PageConf): { w: number; h: number } {
  const p = PAPERS[conf.paper] ?? { w: 210, h: 297 };
  return conf.land ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
}
export const pageDefaults = (): PageConf => ({ paper: 'a4', top: 22, bottom: 20, side: 24, bind: 0, one: false, size: 13, nsize: 10.5, cols: 1, mcols: 1, nums: 'heb', head: true, hf: headDefaults(), lay: 'notes', lays: {}, parts: {}, spots: {} });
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
  return { paper, top: num(o['top'], d.top, 5, 60), bottom: num(o['bottom'], d.bottom, 5, 60), side: num(o['side'], d.side, 5, 60), bind: num(o['bind'], d.bind, 0, 40), one: o['one'] === true, size: num(o['size'], d.size, 7, 30), nsize: num(o['nsize'], d.nsize, 6, 24), cols: Math.round(num(o['cols'], 1, 1, 3)), mcols: Math.round(num(o['mcols'], 1, 1, 3)), nums, head: o['head'] !== false, hf: headConf(o['hf']), lay: isLay(o['lay']) ? o['lay'] : d.lay, lays: laysConf(o['lays']), parts: partsConf(o['parts']), spots: spotsConf(o['spots']) };
}
/** the number written on the i-th page, from 0 ('' = none); `always` = for the contents, which name every page */
export function pageLabel(conf: PageConf, i: number, always = false): string {
  if (!always && (conf.nums === 'none' || i + 1 < conf.hf.from)) return '';
  const n = i + conf.hf.start;
  return conf.nums === 'heb' ? hebMark(n) : String(n);
}

/** The styles of the pages, the same on the screen and in print. Everything is under `.wpg`. */
export function pagesCss(conf: PageConf, font: string, docStyles: string, openings = ''): string {
  const f = font.replace(/["\\;{}<>]/g, '');
  const h = conf.hf;
  // the head's letters and its height: one line, whatever is written in it
  const hpt = (conf.size * h.size) / 100;
  const tall = Math.max(6, hpt * 0.3528 * 1.55);
  const rule = (k: string): string => (k === 'double' ? '1.6pt double #333' : k === 'thin' ? '.35pt solid #777' : '0 solid transparent');
  const hf = `${h.font ? `font-family:"${h.font.replace(/["\\;{}<>]/g, '')}","${f}",serif;` : ''}${h.bold ? 'font-weight:700;' : ''}`;
  return `.wpg{direction:rtl}
.wpg-page{box-sizing:border-box;position:relative;overflow:hidden;display:flex;flex-direction:column;background:#fff;color:#000;font-family:"${f}","Frank Ruehl CLM","Noto Serif Hebrew",serif;font-size:${conf.size}pt;line-height:1.5;text-align:justify;font-variant-numeric:lining-nums}
.wpg-head{flex:none;box-sizing:border-box;height:${tall.toFixed(2)}mm;margin-bottom:${h.gap}mm;border-bottom:${rule(h.line)};${hf}font-size:${hpt.toFixed(2)}pt;color:#222}
.wpg-foot{flex:none;box-sizing:border-box;height:${Math.max(9, tall + 3).toFixed(2)}mm;padding-top:${Math.max(3, 9 - tall).toFixed(2)}mm;${hf}font-size:${(hpt * 1.16).toFixed(2)}pt;color:#222}
.wpg-hr{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto) minmax(0,1fr);column-gap:5mm;line-height:1.3;white-space:nowrap}
.wpg-hr.two{display:flex;justify-content:space-between}
.wpg-hr>span{overflow:hidden;text-overflow:ellipsis;min-width:0;text-align:start}
.wpg-hr>span:nth-child(2){text-align:center}
.wpg-hr>span:last-child{text-align:end}
.wpg-foot .wpg-hr{border-top:${rule(h.fline)};padding-top:.8mm}
.wpg-head.off{border-color:transparent}
.wpg-head.non,.wpg-foot.non{display:none}
.wpg-body{flex:1 1 0;min-height:0;display:flex;flex-direction:column}
.wpg-main{flex:1 1 auto;min-height:0}
.wpg-in,.wpg-ain{display:flow-root}
.wpg-in>:first-child,.wpg-ain>:first-child,.wpg-in>.prow:first-child>.pc>:first-child{margin-top:0}
.wpg .wpg-area{flex:none;margin:3mm 0 0;padding:0;color:#000;font-size:${conf.nsize}pt;line-height:1.42}
.wpg-area.ln-short::before,.wpg-area.ln-thin::before,.wpg-area.ln-double::before{content:"";display:block;width:100%;border-top:.5pt solid #000;margin-bottom:1.6mm}
.wpg-area.ln-short::before{width:32%}
.wpg-area.ln-double::before{border-top:2pt double #000}
.wpg-an{text-align:center;font-weight:700;margin-bottom:.8mm}
.wpg-an.mn{flex:none;font-size:1.05em;margin-bottom:1.4mm}
.wpg-in.m2{column-count:${Math.max(2, conf.mcols)};column-gap:${conf.mcols > 2 ? 5 : 7}mm;column-fill:balance}
.wpg-in.m2>.wpg-an{column-span:all}
.wpg-in.m2>h1,.wpg-in.m2>.ptoc,.wpg-in.m2>.psix,.wpg-in.m2>table,.wpg-in.m2>.pimg,.wpg-in.m2>.pdiv{column-span:all}
.wpg-in.m2>h2,.wpg-in.m2>h3,.wpg-in.m2>h4{break-after:avoid-column}
.wpg-in.m2 .psh{position:static;display:inline;width:auto;margin:0;font:inherit;font-weight:700;color:inherit}
.wpg-in.m2 .psh::after{content:attr(data-t) ". "}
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
${conf.one ? '' : '.wpg-page.bl .psh{left:auto;right:1.5mm}'}
.wpg .pfn{font-size:.68em;line-height:0;vertical-align:super;font-weight:400;font-style:normal;text-decoration:none;padding-inline-start:.08em}
.wpg .pn{margin:0 0 .28em;break-inside:avoid-column}
.wpg .pn p{margin:0 0 .12em}
.wpg .pn.pcont{break-inside:auto}
.wpg .pnl{font-weight:700;padding-inline-end:.35em}
.wpg .pdl{font-weight:700}
.wpg .pcont{text-indent:0!important}
.wpg p.psplit{text-align-last:justify!important}
.wpg-page.empty>*{visibility:hidden}
.wpg p.st-center,.wpg .psrc,.wpg .pdiv,.wpg .ptoc p,.wpg .psix p{text-align-last:auto}
.wpg p.st-line{height:2.1em;margin:0;border-bottom:.4pt solid #888}
.wpg .prow{display:flex;gap:7mm;align-items:flex-start}
.wpg .prow>.pc{flex:1 1 0;min-width:0}
.wpg .prow.ln{align-items:baseline}
.wpg .pln.mid1,.wpg .pln.mid1>:last-child,.wpg .wpg-tx .pn.pln.mid1{margin-bottom:0!important}
.wpg .pln.mid0,.wpg .pln.mid0>:first-child{margin-top:0!important}
.wpg .ptoc p,.wpg .psix p{display:flex;gap:.6em;align-items:baseline;margin:0 0 .18em;text-align:start}
.wpg .ptoc p::after,.wpg .psix p::after{content:"";flex:1;order:1;border-bottom:.5pt dotted #777;transform:translateY(-.25em)}
.wpg .ptoc .ptn,.wpg .psix .ptn{order:2;white-space:nowrap}
.wpg .ptoc .pdiv,.wpg .psix .pdiv{display:block;margin:1.2em 0 .7em;text-align:center}
.wpg .ptoc .pdiv::after,.wpg .psix .pdiv::after{content:none}
.wpg .ptoc .l2{padding-inline-start:1.4em}
.wpg .ptoc .l3{padding-inline-start:2.8em}
.wpg .ptoc .l4{padding-inline-start:4.2em}
.wpg a{color:inherit;text-decoration:none}
${SHAPED_CSS}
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
/** an atom of the main flow: a block (or a row of blocks that stand side by side), never torn from the page's logic */
export interface Atom {
  el: HTMLElement;
  /** a new page begins before it */
  fresh?: boolean;
  /** it is never cut in two (a heading, a picture) */
  whole?: boolean;
  /** a heading: it does not end a page */
  heading?: boolean;
  /** it is as it will stand: what goes line against line was made into lines */
  done?: boolean;
  /** from here on the pages have another layout (a new page begins) */
  lay?: LayId;
}
export type Area = TextInfo;
export interface Source {
  title: string;
  author?: string;
  /** the main text's own name, for one who wants it over the text */
  name?: string;
  atoms: Atom[];
  /** the other texts, in their order, and what each has written on the main one: a note by its mark (`data-aid`), or a
      paragraph that stands against one of its paragraphs (`data-par`) */
  areas: Area[];
  notes: Map<string, { sid: string; el: HTMLElement }>;
  /** a text stands side by side with the main one */
  pars: boolean;
  /** a long text comes part by part: the next atoms (their notes were put into `notes`), or null when it is over */
  more?: () => Promise<Atom[] | null>;
}

// ---------------------------------------------------------------- the pages

/** the layouts that are filled line after line, the rest are shaped.ts's */
const plain = (l: LayId): boolean => l === 'one' || l === 'notes';

export class Setter {
  private page!: HTMLElement;
  private inMain!: HTMLElement;
  private body!: HTMLElement;
  private areaEls = new Map<string, HTMLElement>();
  private placed = new Set<string>();
  private carry = new Map<string, HTMLElement[]>();
  /** where the text stands at the head of the next page */
  private chapter = '';
  private section = '';
  private lay: LayId;
  /** the texts at their places in the layout of now, and those of them that stand under the text */
  private texts: Placed[] = [];
  private feet: Placed[] = [];
  /** the texts whose name was written in this chapter */
  private named = new Set<string>();
  private guess = 200;
  /** how wide the main text and those beside it are on the pages of this layout */
  private room: Map<string, number> | null = null;
  pages: HTMLElement[] = [];
  private host: HTMLElement;
  private src: Source;
  private conf: PageConf;
  constructor(host: HTMLElement, src: Source, conf: PageConf) {
    this.host = host;
    this.src = src;
    this.conf = conf;
    this.lay = conf.lay;
    this.layoutNow(conf.lay);
  }
  private layoutNow(l: LayId): void {
    this.lay = l;
    this.texts = placesOf(l, this.conf, this.conf.lays[l], this.src.areas);
    this.feet = this.texts.filter((p) => p.at === 'foot');
    if (l === 'sides') this.widths();
    this.halves();
    this.room = null;
    this.named.clear();
    this.guess = 200;
  }

  /** Commentaries at the sides, where the user gave no width: as wide as what they say against what the text says, so that
      one does not run on alone for pages. One width for the whole of the book. */
  private widths(): void {
    const set = new Set((this.conf.lays.sides?.places ?? []).filter((p) => p.w !== undefined).map((p) => p.sid));
    const area = (chars: number, size: number): number => chars * size * size;
    let main = 0;
    for (const a of this.src.atoms) main += area(a.el.textContent?.length ?? 0, this.conf.size * 1.05);
    if (!main) return;
    const by = new Map<string, number>();
    for (const n of this.src.notes.values()) by.set(n.sid, (by.get(n.sid) ?? 0) + (n.el.textContent?.length ?? 0));
    const sides = (['in', 'out'] as const).map((at) => this.texts.filter((p) => p.at === at));
    const need = sides.map((l) => l.reduce((x, p) => x + area(by.get(p.sid) ?? 0, p.size), 0));
    const all = main + (need[0] ?? 0) + (need[1] ?? 0);
    sides.forEach((l, k) => {
      const w = Math.round(Math.max(18, Math.min(l.length && sides[1 - k]?.length ? 33 : 45, ((need[k] ?? 0) / all) * 100)));
      for (const p of l) if (!set.has(p.sid)) p.w = w;
    });
  }

  /** A source and its translation in two columns of one page, where the user gave no width: each as wide as its words ask,
      so that the lines of both are full. */
  private halves(): void {
    const said = this.conf.lays[this.lay]?.places ?? [];
    const two = this.texts.filter((p) => p.kind === 'par' && (((p.at === 'left' || (p.at === 'tr' && p.by === 'line')) && !isSpread(this.lay, this.conf.lays[this.lay])) || (p.at === 'beside' && p.by === 'line')));
    if (!two.length) return;
    let main = 0;
    const by = new Map<string, number>();
    for (const a of this.src.atoms) {
      const row = a.el.classList.contains('prow');
      if (!row && !a.el.dataset['par']) continue;
      const cells = row ? [...a.el.children] : [];
      main += ((row ? cells[0] : a.el)?.textContent?.length ?? 0) * this.conf.size * 1.03;
      if (row) two.forEach((p, n) => by.set(p.sid, (by.get(p.sid) ?? 0) + (cells[n + 1]?.textContent?.length ?? 0) * p.size));
    }
    if (two[0]?.at !== 'beside') for (const n of this.src.notes.values()) by.set(n.sid, (by.get(n.sid) ?? 0) + (n.el.textContent?.length ?? 0) * (two.find((p) => p.sid === n.sid)?.size ?? 0));
    const all = two.reduce((x, p) => x + (by.get(p.sid) ?? 0), main);
    if (!main || !all) return;
    const least = two.length > 1 ? 20 : 30;
    const most = two.length > 1 ? 45 : 62;
    for (const p of two) if (said.find((x) => x.sid === p.sid)?.w === undefined) p.w = Math.round(Math.max(least, Math.min(most, ((by.get(p.sid) ?? 0) / all) * 100)));
  }

  /** What is to stand line against line is made into lines, as the columns are wide, before it is put on a page: the first
      atoms of the queue, `least` of them → how many are ready. A new layout ends them. */
  private lined(queue: Atom[], least: number): number {
    if (!this.texts.some((p) => p.by === 'line')) return queue.length;
    let n = 0;
    while (n < queue.length && n < least) {
      const a = queue[n];
      if (!a || (n > 0 && a.lay !== undefined)) break;
      const l = a.done ? null : this.linesAt(a);
      a.done = true;
      if (l) queue.splice(n, 1, ...l);
      n += l ? l.length : 1;
    }
    return n;
  }
  private linesAt(a: Atom): Atom[] | null {
    const row = a.el.classList.contains('prow');
    const beside = this.texts.filter((p) => p.at === 'beside');
    if (row) {
      const w = beside.reduce((x, p) => x + p.w, 0);
      // (the columns of a row that has no lines are those of the others)
      if (w) [...a.el.children].forEach((c, n) => c instanceof HTMLElement && (c.style.flex = `${n ? (beside[n - 1]?.w ?? 1) : 100 - w} 1 0`));
    }
    const main = row ? a.el.firstElementChild?.firstElementChild : a.el;
    if (!(main instanceof HTMLElement) || main.tagName !== 'P' || (row && a.el.firstElementChild?.childElementCount !== 1)) return null;
    const id = main.dataset['pid'] ?? '';
    if (this.conf.spots[id] === 'par') return null;
    const keys = (a.el.dataset['par'] ?? '').split(' ').filter(Boolean);
    const mine = row
      ? [...a.el.children].slice(1).flatMap((c, n) => (c instanceof HTMLElement && beside[n] ? [{ p: beside[n], key: '', el: c }] : []))
      : keys.flatMap((key) => {
          const n = this.src.notes.get(key);
          const p = this.texts.find((x) => x.sid === n?.sid);
          return n && p?.by === 'line' ? [{ p, key, el: n.el }] : [];
        });
    if (!mine.length) return null;
    const hold = el('div', 'wpg-page');
    this.host.appendChild(hold);
    try {
      const body = el('div', 'wpg-body' + (row ? '' : ' sh'));
      hold.appendChild(body);
      const room = this.rooms(a, row, body);
      const boxes = [lineBox('wpg-in', '', room.get('') ?? 0), ...mine.map((m) => lineBox(row ? 'wpg-in' : `wpg-tx${m.p.font ? ' ownf' : ''}`, row ? '' : textCss(m.p, this.conf.size), room.get(m.p.sid) ?? 0))];
      if (boxes.some((b) => b.style.width === '0px')) return null;
      body.replaceChildren(...boxes);
      const lines = linesOf(main, mine.map((m) => m.el), boxes, (word) => this.conf.spots[`${id}:${word}`] === 'join');
      if (!lines) {
        // nothing in it is linked: a paragraph against a paragraph
        main.dataset['odd'] = 'none';
        return null;
      }
      return lines.map((l, n) => {
        const m = l.main;
        m.dataset['w'] = String(l.word);
        if (l.odd) m.dataset['odd'] = l.odd;
        let e = m;
        if (row) {
          e = a.el.cloneNode(false) as HTMLElement;
          e.classList.add('ln');
          const cells = [...a.el.children];
          const first = cells[0]?.cloneNode(false) as HTMLElement;
          first.appendChild(m);
          e.append(first, ...cells.slice(1).map((c, k) => l.sides[k] ?? c.cloneNode(false)));
        } else {
          const to = n ? [] : keys.filter((k) => !mine.some((x) => x.key === k));
          l.sides.forEach((s, k) => {
            const x = mine[k];
            if (!s || !x) return;
            const key = `${x.key}#${n}`;
            s.dataset['of'] = key;
            this.src.notes.set(key, { sid: x.p.sid, el: s });
            to.push(key);
          });
          m.dataset['par'] = to.join(' ');
        }
        const out: Atom = { el: e, whole: true, done: true };
        // the first two lines of a paragraph stand together, and so its last two
        if (n < lines.length - 1 && (n === 0 || n === lines.length - 2)) {
          out.heading = true;
          e.classList.add('keepn');
        }
        if (n === 0 && a.fresh) out.fresh = true;
        if (n === 0 && a.lay !== undefined) out.lay = a.lay;
        return out;
      });
    } finally {
      hold.remove();
    }
  }
  /** the widths of the columns, as the browser lays them: of the main text ('') and of every text beside it */
  private rooms(a: Atom, row: boolean, body: HTMLElement): Map<string, number> {
    if (this.room) return this.room;
    const out = new Map<string, number>();
    const w = (e: Element): number => e.getBoundingClientRect().width;
    if (row) {
      const box = lineBox('wpg-in', '', w(this.inMain));
      box.appendChild(a.el.cloneNode(true));
      body.appendChild(box);
      const beside = this.texts.filter((p) => p.at === 'beside');
      [...(box.firstElementChild?.children ?? [])].forEach((c, n) => out.set(n ? (beside[n - 1]?.sid ?? '-') : '', w(c)));
      box.remove();
      return (this.room = out);
    }
    const pages = isSpread(this.lay, this.conf.lays[this.lay]) ? [this.blank(0), this.blank(1)] : [this.blank(0)];
    this.host.append(...pages);
    const copy = a.el.cloneNode(true) as HTMLElement;
    new Sheet({ src: this.src, conf: this.conf, lay: this.lay, how: this.conf.lays[this.lay], texts: this.texts, bodies: pages.map((p) => $('.wpg-body', p)), inRight: true, carry: new Map(), placed: new Set(), named: new Set(), guess: 1 }, [{ el: copy }], false).show();
    for (const p of pages) {
      const m = p.querySelector('.wpg-in');
      if (m) out.set('', w(m));
      p.querySelectorAll<HTMLElement>('.wpg-tx').forEach((t) => out.set(t.dataset['sid'] ?? '-', w(t)));
      p.remove();
    }
    if (this.texts.every((p) => p.by !== 'line' || out.has(p.sid))) this.room = out;
    return out;
  }

  /** an empty page; `n` = its number, from 0 */
  private blank(n: number): HTMLElement {
    const p = pageSize(this.conf);
    // a Hebrew book opens at its right side: its first page, and every odd one, is bound at the right, the even ones at the left
    const right = this.bound(n);
    const page = el('div', 'wpg-page' + (right ? '' : ' bl'));
    const { top, bottom, side, bind } = this.conf;
    page.style.cssText = `width:${p.w}mm;height:${p.h}mm;padding:${top}mm ${side + (right ? bind : 0)}mm ${bottom}mm ${side + (right ? 0 : bind)}mm`;
    const has = (r: { k: string }[], num: boolean): boolean => r.some((f) => f.k && (num || f.k !== 'num' || this.conf.nums !== 'none'));
    const head = this.conf.head && has(this.conf.hf.head, false);
    const foot = has(this.conf.hf.foot, false);
    page.innerHTML = `<div class="wpg-head${head ? '' : ' non'}"><div class="wpg-hr"></div></div><div class="wpg-body"></div><div class="wpg-foot${foot ? '' : ' non'}"><div class="wpg-hr"></div></div>`;
    return page;
  }
  private bound(n: number): boolean {
    return this.conf.one || n % 2 === 0;
  }
  private newPage(): void {
    const page = this.blank(this.pages.length);
    this.host.replaceChildren(page);
    this.page = page;
    this.body = $('.wpg-body', page);
    const m = el('div', 'wpg-main');
    this.inMain = el('div', 'wpg-in');
    m.appendChild(this.inMain);
    // the main text in columns: only where no text stands side by side with it, which has columns of its own
    if (this.conf.mcols > 1 && !this.src.pars) this.inMain.classList.add('m2');
    const how = this.conf.lays[this.lay]?.main ?? 'none';
    if (this.src.name && (how === 'page' || (how === 'chap' && !this.named.has('')))) {
      const n = el('div', 'wpg-an mn');
      n.textContent = this.src.name;
      this.body.appendChild(n);
      this.named.add('');
    }
    this.body.appendChild(m);
    this.areaEls.clear();
  }
  private area(sid: string): HTMLElement {
    let a = this.areaEls.get(sid);
    if (!a) {
      const p = this.feet.find((x) => x.sid === sid);
      const box = el('div', `wpg-area ${p?.kind === 'notes' ? 'notes' : 'dh'} ln-${p?.line ?? 'short'}`);
      box.dataset['sid'] = sid;
      if (p) {
        box.style.fontSize = p.size + 'pt';
        box.style.setProperty('--lh', `${(p.size * 4 * 1.42) / 3}px`);
        if (p.font) box.style.fontFamily = `"${p.font}","Frank Ruehl CLM","Noto Serif Hebrew",serif`;
      }
      if (p?.name && (p.nameAt === 'page' || (p.nameAt === 'chap' && !this.named.has(sid)))) {
        const n = el('div', 'wpg-an');
        n.textContent = p.name;
        box.appendChild(n);
      }
      a = el('div', `wpg-ain wpg-tx${p?.run ? ' run' : ''}${p?.big ? ' big' : ''}${p?.font ? ' ownf' : ''}`);
      if (p && p.cols > 1) {
        a.classList.add('cn');
        a.style.columnCount = String(p.cols);
      }
      box.appendChild(a);
      // the areas stand in the order of the texts
      const order = this.feet.map((x) => x.sid);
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
    for (const a of this.body.querySelectorAll<HTMLElement>('.wpg-area,.wpg-an.mn')) {
      const cs = getComputedStyle(a);
      used += a.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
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
  /** the notes written on what an element of the main text holds, which are not on a page yet */
  private notesOf(e: HTMLElement): string[] {
    const out: string[] = [];
    e.querySelectorAll<HTMLElement>('[data-aid]').forEach((x) => {
      const aid = x.dataset['aid'] ?? '';
      const n = aid ? this.src.notes.get(aid) : undefined;
      if (n && this.feet.some((p) => p.sid === n.sid) && !this.placed.has(aid) && !out.includes(aid)) out.push(aid);
    });
    return out;
  }
  /** a note as it is put on a page */
  private noteEl(sid: string, e: HTMLElement): HTMLElement {
    const c = e.cloneNode(true) as HTMLElement;
    if (this.texts.find((p) => p.sid === sid)?.big) bigWord(c);
    return c;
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
      const c = this.noteEl(n.sid, n.el);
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

  /** A line or two more of the main text, whose notes begin on this page and go on to the next: so that a page is not
      left half empty only because the notes on its next words are long. `k` = the cut that fits with all its notes
      (-1: none) → what is left of the element (null: nothing), or false when it cannot be done. */
  private spill(e: HTMLElement, c: Cutter, k: number): HTMLElement | null | false {
    const lh = parseFloat(getComputedStyle(this.inMain).lineHeight) || 24;
    const tall = (h: HTMLElement): number => {
      this.inMain.appendChild(h);
      const y = h.getBoundingClientRect().height;
      h.remove();
      return y;
    };
    const base = k >= 0 ? tall(c.cut(k)[0]) : 0;
    const room = this.body.clientHeight - this.used() - base;
    // a paragraph begins with two lines at least
    for (let more = k >= 0 ? 1 : 2; more <= 4 && (more + 1) * lh < room; more++) {
      const most = base + more * lh + lh / 3;
      const whole = tall(e) <= most;
      const cut = whole ? c.n : lineCut(c, this.most(c, (h) => tall(h) <= most), (h) => (this.inMain.appendChild(h), () => h.remove())).k;
      if (cut <= k) continue;
      const [head, tail] = whole ? [e, null] : c.cut(cut);
      const put = this.put(head);
      const last = new Map<string, HTMLElement>();
      for (const n of put.els.slice(1)) last.set(n.parentElement?.closest<HTMLElement>('.wpg-area')?.dataset['sid'] ?? '', n);
      const left = new Map<string, HTMLElement>();
      // the longest of the last notes of each text is cut, then the next one, until all of them stand on the page
      const long = [...last].sort((x, y) => (y[1].textContent?.length ?? 0) - (x[1].textContent?.length ?? 0));
      for (const [sid, n] of long) {
        if (this.fits()) break;
        const nc = cutter(n);
        if (!sid || !nc || nc.n < 24) continue;
        const area = this.area(sid);
        n.remove();
        let j = this.most(nc, (h) => {
          area.appendChild(h);
          const ok = this.fits();
          h.remove();
          return ok;
        });
        // (at least a line and a half of a note stand with its words, and as much goes on)
        j = Math.max(14, Math.min(nc.n - 8, j));
        const [h, t] = nc.cut(j);
        area.appendChild(h);
        put.els.push(h);
        left.set(sid, t);
      }
      if (left.size && this.fits()) {
        put.aids.forEach((x) => this.placed.add(x));
        for (const [sid, t] of left) this.carry.set(sid, [...(this.carry.get(sid) ?? []), t]);
        return tail;
      }
      this.take(put);
    }
    return false;
  }

  /** The chapter and the section a page is in, and those that begin on it: by the headings, or by a name an element
      carries with it (`data-ch`: a daf, whose number stands inside the text). */
  private facts(mains: Element[], opens: boolean): PageFacts {
    const chaps: string[] = [];
    const secs: string[] = [];
    let begun = false;
    const open = (): void => {
      // what stands at the head of the page is still of the chapter before
      if (begun) return;
      begun = true;
      if (this.chapter) chaps.push(this.chapter);
      if (this.section) secs.push(this.section);
    };
    for (const e of mains) {
      const marks = [...(e.matches('h1,h2,[data-ch]') ? [e] : []), ...e.querySelectorAll('h1,h2,[data-ch]')].filter((x): x is HTMLElement => x instanceof HTMLElement);
      if (!marks.length) {
        open();
        continue;
      }
      for (const m of marks) {
        const name = m.dataset['ch'] ?? headingName(m);
        if (m.tagName === 'H2' && m.dataset['ch'] === undefined) {
          if (!begun && this.chapter && !chaps.length) chaps.push(this.chapter);
          this.section = name;
          if (name) secs.push(name);
        } else {
          if (name !== this.chapter || !chaps.length) chaps.push(name);
          if (name !== this.chapter) this.section = '';
          this.chapter = name;
        }
      }
      begun = true;
    }
    open();
    return { title: this.src.title, author: this.src.author ?? '', chaps, secs, opens, titled: mains.some((e) => e.matches('.prtitle,.st-title')), num: '' };
  }
  private headAndFoot(page: HTMLElement, f: PageFacts): void {
    const n = this.pages.length;
    headWrite($('.wpg-head', page), $('.wpg-foot', page), this.conf.hf, { ...f, num: pageLabel(this.conf, n) }, this.bound(n), this.conf.head);
    this.pages.push(page);
  }
  private finish(): void {
    this.dropEmptyAreas();
    // a paragraph cut in two fills its last line here only when it fills its lines at all
    for (const p of this.page.querySelectorAll<HTMLElement>('p.psplit')) if (getComputedStyle(p).textAlign !== 'justify') p.classList.remove('psplit');
    const mains = [...this.inMain.children];
    const first = mains[0];
    // a page that opens a chapter has the chapter's name in front of it already
    const opens = !!first && (first.matches('h1') || !!first.querySelector(':scope > .pc > h1'));
    if (mains.some((e) => e.matches('h1') || !!e.querySelector('h1'))) this.named.clear();
    for (const sid of this.areaEls.keys()) this.named.add(sid);
    this.headAndFoot(this.page, this.facts(mains, opens));
  }

  /** A page, or two that face each other, of several texts (shaped.ts) → false when more of the text is needed first. */
  private sheet(queue: Atom[], open: boolean, ready: number): boolean {
    const how = this.conf.lays[this.lay];
    const two = isSpread(this.lay, how);
    // two pages that face each other: the first of them is an even one, at the right of the open book
    if (two && !this.conf.one && this.pages.length % 2 === 0) {
      const b = this.blank(this.pages.length);
      b.classList.add('empty');
      this.pages.push(b);
    }
    const n = this.pages.length;
    const pages = two ? [this.blank(n), this.blank(n + 1)] : [this.blank(n)];
    this.host.replaceChildren(...pages);
    const s = new Sheet(
      {
        src: this.src,
        conf: this.conf,
        lay: this.lay,
        how,
        texts: this.texts,
        bodies: pages.map((p) => $('.wpg-body', p)),
        inRight: this.bound(n),
        carry: this.carry,
        placed: this.placed,
        named: this.named,
        guess: this.guess,
      },
      ready < queue.length ? queue.slice(0, ready) : queue,
      // (a new layout ends what may stand here)
      ready < queue.length ? queue[ready]?.lay === undefined : open,
    );
    const made = s.make();
    if (s.hungry) return false;
    if (made.took > 10) this.guess = made.took;
    queue.splice(0, made.used);
    if (made.rest) queue[0] = { el: made.rest, done: true };
    const first = made.main[0];
    const f = this.facts(made.main, !!first?.matches('h1'));
    for (const p of pages) this.headAndFoot(p, f);
    return true;
  }

  /** Makes the pages; `say` hears of each few that are ready, and `stopped` ends the work in the middle. */
  async run(say: (n: number) => void, stopped: () => boolean = () => false): Promise<void> {
    const queue = this.src.atoms.slice();
    let more = this.src.more ?? null;
    let rested = performance.now();
    /** the next parts of a long text are asked for before what is at hand is used up */
    const feed = async (least = 24): Promise<void> => {
      while (more && queue.length < least) {
        const next = await more();
        if (stopped()) return;
        if (next) queue.push(...next);
        else more = null;
      }
    };
    const rest = async (): Promise<void> => {
      if (performance.now() - rested <= 30) return;
      say(this.pages.length);
      await new Promise((r) => setTimeout(r, 0));
      rested = performance.now();
    };
    await feed();
    const waiting = (): boolean => [...this.carry.values()].some((l) => l.length > 0);
    let guard = 0;
    while (queue.length || waiting()) {
      if (++guard > 20000 || stopped()) break;
      const head = queue[0];
      // another layout begins when nothing of the one before waits any more
      if (head?.lay !== undefined && !waiting()) {
        if (head.lay !== this.lay) this.layoutNow(head.lay);
        delete head.lay;
      }
      if (head?.el.matches('h1') && !waiting()) this.named.clear();
      if (!plain(this.lay)) {
        const all = head?.lay !== undefined ? [] : queue;
        // (the lines of a source and its translation are made as they are needed)
        for (let least = 60; ; least *= 2) {
          const ready = this.lined(all, least);
          if (this.sheet(all, !!more, ready)) break;
          if (ready >= all.length || all[ready]?.lay !== undefined) {
            await feed(queue.length + 24);
            break;
          }
        }
        await rest();
        await feed();
        continue;
      }
      this.newPage();
      // what the page before left of its notes comes first
      let over = false;
      for (const area of this.feet) {
        const list = this.carry.get(area.sid) ?? [];
        const left: HTMLElement[] = [];
        for (const e of list) {
          if (over) {
            left.push(e);
            continue;
          }
          const tail = this.putNote(area.sid, e);
          if (tail) {
            left.push(tail);
            over = true;
          }
        }
        this.carry.set(area.sid, left);
      }
      while (!over && queue.length) {
        if (!queue[0]?.done) this.lined(queue, 1);
        const a = queue[0];
        if (!a || a.lay !== undefined) break;
        if (a.fresh && this.inMain.childElementCount) break;
        const put = this.put(a.el);
        if (this.fits()) {
          if (more && queue.length < 12) await feed();
          put.aids.forEach((x) => this.placed.add(x));
          queue.shift();
          continue;
        }
        this.take(put);
        over = true;
        const c = a.whole ? null : cutter(a.el);
        let k = c
          ? this.most(c, (h) => {
              const p = this.put(h);
              const ok = this.fits();
              this.take(p);
              return ok;
            })
          : -1;
        let full = true;
        if (c && k >= 0)
          ({ k, full } = lineCut(
            c,
            k,
            (h) => {
              this.inMain.appendChild(h);
              return () => h.remove();
            },
            // (of texts side by side it is the first one that ends with its line)
            (h) => (h.classList.contains('prow') ? h.firstElementChild : h),
          ));
        if (c && !a.el.classList.contains('prow') && a.el.tagName !== 'TABLE') {
          const rest = this.spill(a.el, c, k);
          if (rest !== false) {
            if (rest) queue[0] = { el: rest, done: true };
            else queue.shift();
            continue;
          }
        }
        if (c && k >= 0) {
          const [h, tail] = c.cut(k);
          if (!full) [h, ...h.querySelectorAll('.psplit')].forEach((x) => x.classList.remove('psplit'));
          const p = this.put(h);
          // one line alone at the foot of a page, when the page holds more than headings, waits for the next page
          // (of texts side by side: of the first one)
          const first = h.classList.contains('prow') ? h.firstElementChild?.lastElementChild : h;
          const lone = !this.bare(h) && !!first && first.getBoundingClientRect().height < parseFloat(getComputedStyle(first).lineHeight || '0') * 1.6;
          if (lone) this.take(p);
          else {
            p.aids.forEach((x) => this.placed.add(x));
            queue[0] = { el: tail, done: true };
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
          let tail: HTMLElement | null = null;
          if (!alone(a.el)) {
            const j = c ? this.most(c, alone) : -1;
            if (j < 0 && this.inMain.childElementCount) continue;
            if (c) [here, tail] = c.cut(Math.max(0, j));
          }
          this.inMain.appendChild(here);
          for (const aid of this.notesOf(here)) {
            const n = this.src.notes.get(aid);
            if (!n) continue;
            this.placed.add(aid);
            const clone = this.noteEl(n.sid, n.el);
            const waits = this.carry.get(n.sid) ?? [];
            const left = waits.length ? clone : this.putNote(n.sid, clone);
            if (left) this.carry.set(n.sid, [...waits, left]);
          }
          if (tail) queue[0] = { el: tail, done: true };
          else queue.shift();
        }
      }
      // a heading does not end a page: it goes with what follows it
      while (queue.length && this.inMain.childElementCount > 1) {
        const last = this.inMain.lastElementChild;
        if (!(last instanceof HTMLElement) || !(last.matches('h1,h2,h3,h4,.keepn') || last.querySelector(':scope > .pc > h1, :scope > .pc > h2, :scope > .pc > h3, :scope > .pc > h4'))) break;
        last.remove();
        queue.unshift({ el: last, heading: true, whole: true, done: true });
      }
      this.finish();
      await rest();
      await feed();
    }
    this.host.replaceChildren();
  }
}
