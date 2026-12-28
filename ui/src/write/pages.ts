// The pages: the document laid out on pages, as it is printed or saved as a PDF.
//
// While it is written a document is not on pages: its texts stand in panes. Here it is set as a book — on every
// page the main text, and under it what is written on the words of that very page: the commentary by its opening
// words, and the notes with a mark at the page's foot; a parallel text stands beside the main one, paragraph
// against paragraph; notes that go to the end, and a text tied to nothing, follow the main text.
//
// The browser cannot do this by itself (it has no notes at the foot of a page), so the pages are made here: the
// document is drawn as plain HTML, and page after page takes as many of the main text's lines as fit together
// with the notes written on them. A paragraph that does not fit whole is cut at a word, where its lines end — the
// place is found by trying (a binary search over its words, measuring the page as the browser laid it out), so
// what is measured is exactly what is printed.
import type { Mark, Node as PMNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { type StyleDef, stylesCss } from './app.ts';
import { $, DOC_ID, HOST, call, errText, esc, icon } from './host.ts';
import { type Analysis, analysisOf } from './links.ts';
import { type MarkLook, headCss, markLook, markText, refCss } from './marks.ts';
import { glyphsReady, openAttrs, openCss, openDeep, openOf, openWord } from './opening.ts';
import { alignCss, fmtCss, hebMark } from './schema.ts';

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
}
export const pageDefaults = (): PageConf => ({ paper: 'a4', top: 22, bottom: 20, side: 24, bind: 0, one: false, size: 13, nsize: 10.5, cols: 1, mcols: 1, nums: 'heb', head: true });
const PAPERS: Record<string, { w: number; h: number; name: string }> = {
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

/** what is laid out on pages: a document of the editor, or what was gathered of a notebook to be printed */
export interface PagesOf {
  state: EditorState;
  title: string;
  styles: Record<string, StyleDef>;
  /** the font of the text where the styles name none */
  font: string;
  /** "החיבור" / "המחברת", and the words of the way back */
  what: string;
  back: string;
  closed(): void;
  /** the pages stand inside this element, in the place of the texts, and not over the whole page */
  host?: HTMLElement;
  /** what sets the pages and sends them out is drawn here, a pane beside them, and not in a bar over them; `more` = HTML put after it */
  side?: HTMLElement;
  more?: string;
  /** gets the way to close the pages from outside */
  handle?: { close?: () => void };
}

/** The styles of the pages, the same on the screen and in print. Everything is under `.wpg`. */
export function pagesCss(conf: PageConf, font: string, docStyles: string): string {
  const f = font.replace(/["\\;{}<>]/g, '');
  return `.wpg{direction:rtl}
.wpg-page{box-sizing:border-box;position:relative;overflow:hidden;display:flex;flex-direction:column;background:#fff;color:#000;font-family:"${f}","Frank Ruehl CLM","Noto Serif Hebrew",serif;font-size:${conf.size}pt;line-height:1.5;text-align:justify;font-variant-numeric:lining-nums}
.wpg-head{flex:none;display:flex;justify-content:space-between;gap:8mm;height:6mm;margin-bottom:4mm;border-bottom:.35pt solid #777;font-size:.74em;line-height:1.3;color:#333;white-space:nowrap;overflow:hidden}
.wpg-head.off{border-color:transparent}
.wpg-body{flex:1 1 0;min-height:0;display:flex;flex-direction:column}
.wpg-main{flex:1 1 auto;min-height:0}
.wpg-in,.wpg-ain{display:flow-root}
.wpg-in>:first-child,.wpg-ain>:first-child,.wpg-in>.prow:first-child>.pc>:first-child{margin-top:0}
.wpg-area{flex:none;margin-top:3mm;font-size:${conf.nsize}pt;line-height:1.42}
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
${openCss('.wpg', f)}
${docStyles}
.wpg .wpg-area p,.wpg .wpg-area li{font-size:1em}
`;
}

// ---------------------------------------------------------------- the document as plain HTML

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function wrapOf(m: Mark): HTMLElement | null {
  switch (m.type.name) {
    case 'strong':
      return el('b');
    case 'em':
      return el('i');
    case 'underline':
      return el('u');
    case 'strike':
      return el('s');
    case 'sup':
      return el('sup');
    case 'sub':
      return el('sub');
    case 'small':
      return el('small');
    case 'font': {
      const s = el('span');
      s.style.fontFamily = `"${str(m.attrs['f']).replace(/["\\]/g, '')}"`;
      return s;
    }
    case 'size': {
      const s = el('span');
      const pt = Number(m.attrs['s']);
      if (pt >= 4) s.style.fontSize = pt + 'pt';
      return s;
    }
    case 'color': {
      const s = el('span');
      s.style.color = str(m.attrs['c']);
      return s;
    }
    case 'bg': {
      const s = el('span');
      s.style.backgroundColor = str(m.attrs['c']);
      return s;
    }
    case 'dh': {
      const s = el('span', 'pdh');
      s.dataset['aid'] = str(m.attrs['aid']);
      return s;
    }
    case 'cite': {
      const s = el('span', 'pcite');
      s.dataset['src'] = str(m.attrs['label']);
      return s;
    }
    default:
      return null;
  }
}

/** an atom of the main flow: a block (or a row of blocks that stand side by side), never torn from the page's logic */
interface Atom {
  el: HTMLElement;
  /** a new page begins before it */
  fresh?: boolean;
  /** it is never cut in two (a heading, a picture) */
  whole?: boolean;
  /** a heading: it does not end a page */
  heading?: boolean;
}
interface Area {
  sid: string;
  name: string;
  kind: 'dh' | 'notes';
}
interface Source {
  title: string;
  atoms: Atom[];
  /** the texts under the main one, in their order, and each note's own text and element */
  areas: Area[];
  notes: Map<string, { sid: string; el: HTMLElement }>;
  /** a text stands side by side with the main one */
  pars: boolean;
}

class Drawer {
  heads = 0;
  constructor(
    private an: Analysis,
    private pics: Map<string, string>,
    /** the notes that are shown at the foot of the page (the others go to the end) */
    private under: Set<string>,
    private endLabel: Map<string, string>,
    /** the look the user gave the marks of each text of notes */
    private looks: Map<string, { rm: MarkLook; nm: MarkLook }>,
  ) {}

  inline(n: PMNode, into: Node): void {
    if (n.isText) {
      let cur: Node = document.createTextNode(n.text ?? '');
      for (const m of n.marks) {
        const w = wrapOf(m);
        if (w) {
          w.append(cur);
          cur = w;
        }
      }
      into.appendChild(cur);
      return;
    }
    if (n.type.name === 'hard_break') into.appendChild(el('br'));
    else if (n.type.name === 'sideh') {
      // its words are drawn by the style, so that a line's letters are counted as the document counts them
      const s = el('span', 'psh');
      s.dataset['t'] = str(n.attrs['text']);
      into.appendChild(s);
    } else if (n.type.name === 'bmark') into.appendChild(el('span', 'pbm'));
    else if (n.type.name === 'fnref') {
      const aid = str(n.attrs['aid']);
      const a = this.an.anchors.get(aid);
      if (!a) return;
      const s = el('sup', 'pfn');
      // a note at the foot of a page is found by its place; one that goes to the end only shows its mark
      if (this.under.has(a.sid)) s.dataset['aid'] = aid;
      const look = this.looks.get(a.sid)?.rm ?? {};
      s.textContent = markText(this.endLabel.get(aid) ?? a.label, look);
      const css = refCss(look);
      if (css) s.style.cssText = css;
      into.appendChild(s);
    }
  }

  block(n: PMNode): HTMLElement | null {
    switch (n.type.name) {
      case 'paragraph':
      case 'heading': {
        const head = n.type.name === 'heading';
        const level = Math.max(1, Math.min(4, Number(n.attrs['level']) || 1));
        const p = head ? el(level === 1 ? 'h1' : level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4') : el('p');
        const style = str(n.attrs['style']);
        if (style && !head) p.classList.add('st-' + style.replace(/[^\w-]/g, ''));
        const align = str(n.attrs['align']);
        if (align) p.style.cssText += ';' + alignCss(align);
        const indent = Number(n.attrs['indent']) || 0;
        if (indent > 0) p.style.marginInlineStart = indent * 1.6 + 'em';
        const own = fmtCss(n.attrs['fmt']);
        if (own.length) p.style.cssText += ';' + own.join(';');
        n.forEach((k) => this.inline(k, p));
        if (head) {
          p.dataset['hx'] = String(this.heads++);
          p.dataset['lv'] = String(level);
        }
        if (!head && !p.textContent && !p.querySelector('br')) p.appendChild(el('br'));
        return p;
      }
      case 'bullet_list':
      case 'ordered_list': {
        const list = n.type.name === 'bullet_list' ? el('ul') : el('ol', str(n.attrs['kind']) === 'heb' ? 'heb' : '');
        n.forEach((item) => {
          const li = el('li');
          item.forEach((b) => {
            const x = this.block(b);
            if (x) li.appendChild(x);
          });
          list.appendChild(li);
        });
        return list;
      }
      case 'table': {
        const t = el('table');
        const body = el('tbody');
        n.forEach((row) => {
          const tr = el('tr');
          row.forEach((cell) => {
            const td = el(cell.type.name === 'table_header' ? 'th' : 'td');
            const cs = Number(cell.attrs['colspan']) || 1;
            const rs = Number(cell.attrs['rowspan']) || 1;
            if (cs > 1) td.colSpan = cs;
            if (rs > 1) td.rowSpan = rs;
            if (str(cell.attrs['bg'])) td.style.backgroundColor = str(cell.attrs['bg']);
            cell.forEach((b) => {
              const x = this.block(b);
              if (x) td.appendChild(x);
            });
            tr.appendChild(td);
          });
          body.appendChild(tr);
        });
        t.appendChild(body);
        return t;
      }
      case 'image': {
        const url = this.pics.get(str(n.attrs['src']));
        if (!url) return null;
        const box = el('div', 'pimg ' + str(n.attrs['align']).replace(/[^\w-]/g, ''));
        const img = el('img');
        img.src = url;
        const w = Number(n.attrs['w']);
        if (w > 0) img.style.width = Math.round(w * 0.75) + 'pt';
        box.appendChild(img);
        return box;
      }
      case 'quote': {
        const box = el('div', 'pq');
        const q = el('blockquote');
        q.dataset['src'] = str(n.attrs['label']);
        n.forEach((b) => {
          const x = this.block(b);
          if (x) q.appendChild(x);
        });
        box.appendChild(q);
        if (str(n.attrs['label'])) {
          const s = el('p', 'psrc');
          s.textContent = `(${str(n.attrs['label'])})`;
          box.appendChild(s);
        }
        return box;
      }
      case 'horizontal_rule':
        return el('hr');
      case 'divider': {
        const d = el('p', 'pdiv');
        d.textContent = str(n.attrs['label']);
        return d;
      }
      case 'toc':
        return el('div', 'ptoc');
      case 'srcindex':
        return el('div', 'psix');
      default:
        return null;
    }
  }

  /** a note as it stands under the main text or at the end: its mark or its opening words, then its words */
  note(aid: string, node: PMNode): HTMLElement {
    const a = this.an.anchors.get(aid);
    const box = el('div', 'pn');
    box.dataset['note'] = aid;
    node.forEach((b) => {
      const x = this.block(b);
      if (x) box.appendChild(x);
    });
    const lead = a?.how === 'dh' ? el('span', 'pdl') : el('span', 'pnl');
    const look = (a && this.looks.get(a.sid)?.nm) || {};
    lead.textContent = a?.how === 'dh' ? a.lemma.replace(/\s+/g, ' ').trim().replace(/[\s,.;:!?\-–]+$/, '') + '. ' : markText(this.endLabel.get(aid) ?? a?.label ?? '', look);
    if (a?.how !== 'dh') {
      const css = headCss(look);
      if (css) lead.style.cssText = css;
    }
    const first = box.firstElementChild;
    if (first && first.tagName === 'P') first.insertBefore(lead, first.firstChild);
    else {
      const p = el('p');
      p.appendChild(lead);
      box.insertBefore(p, box.firstChild);
    }
    return box;
  }
}

/** The large opening word of a paragraph that was drawn (opening.ts). */
function opened(e: HTMLElement | null, n: PMNode, prev: PMNode | null, styles: Record<string, StyleDef>): void {
  const lines = e ? openOf(n, prev, styles) : 0;
  if (!e || !lines) return;
  let left = openWord(n);
  if (!left.length) return;
  const deep = openDeep(lines, n.textBetween(left[0]?.from ?? 0, left[left.length - 1]?.to ?? 0));
  let at = 0;
  // the paragraph's own letters; a note's mark and a break of the line are one place each, as the document counts
  const parts: Node[] = [];
  const all = document.createTreeWalker(e, NodeFilter.SHOW_ALL);
  for (let x = all.nextNode(); x; x = all.nextNode()) parts.push(x);
  for (const t of parts) {
    if (!(t instanceof Text)) {
      if (t instanceof Element && (t.tagName === 'BR' || t.classList.contains('pfn') || t.classList.contains('psh') || t.classList.contains('pbm'))) at += 1;
      continue;
    }
    if (t.parentElement?.closest('.pfn')) continue;
    const from = at;
    at += t.length;
    const w = left[0];
    if (!w || w.from >= at) continue;
    const word = t.splitText(w.from - from);
    word.splitText(w.to - w.from);
    const a = openAttrs(lines, w.font, left.length === 1, deep);
    const s = el('span', a.class);
    s.style.cssText = a.style;
    word.replaceWith(s);
    s.appendChild(word);
    left = left.slice(1);
    if (!left.length) break;
  }
  e.classList.add('wop');
}

/** The whole document as the atoms of its main flow and the notes that go under them. */
function draw(of: PagesOf, pics: Map<string, string>): Source {
  const doc = of.state.doc;
  const an = analysisOf(of.state);
  const streams: PMNode[] = [];
  doc.forEach((s) => streams.push(s));
  const main = streams[0];
  const rest = streams.slice(1);
  const kindOf = (s: PMNode): string => str(s.attrs['kind']);
  const under = rest.filter((s) => kindOf(s) === 'dh' || (kindOf(s) === 'notes' && str(s.attrs['place']) !== 'end' && str(s.attrs['place']) !== 'endbook'));
  const atEnd = rest.filter((s) => kindOf(s) === 'notes' && !under.includes(s));
  const pars = rest.filter((s) => kindOf(s) === 'par');
  const free = rest.filter((s) => kindOf(s) === 'free');
  const looks = new Map(rest.filter((s) => kindOf(s) === 'notes').map((s) => [str(s.attrs['id']), { rm: markLook(s.attrs['rm']), nm: markLook(s.attrs['nm']) }]));
  const d = new Drawer(an, pics, new Set(under.map((s) => str(s.attrs['id']))), new Map(), looks);
  const notes = new Map<string, { sid: string; el: HTMLElement }>();
  for (const s of under) {
    const sid = str(s.attrs['id']);
    s.forEach((n) => {
      if (n.type.name === 'note' && an.anchors.has(str(n.attrs['aid']))) notes.set(str(n.attrs['aid']), { sid, el: d.note(str(n.attrs['aid']), n) });
    });
  }
  const atoms: Atom[] = [];
  let fresh = false;
  const push = (e: HTMLElement | null, n: PMNode | null): void => {
    if (!e) return;
    const heading = /^H[1-4]$/.test(e.tagName);
    const a: Atom = { el: e };
    if (fresh) a.fresh = true;
    if (heading) a.heading = a.whole = true;
    if (e.classList.contains('pimg') || e.tagName === 'HR' || e.classList.contains('pdiv')) a.whole = true;
    fresh = false;
    void n;
    atoms.push(a);
  };
  // the notes that go to the end of a chapter are kept until the chapter ends
  const endOf = (place: string): PMNode[] => atEnd.filter((s) => (str(s.attrs['place']) === 'end') === (place === 'end'));
  const pending = new Map<string, string[]>();
  const flushEnd = (list: PMNode[]): void => {
    for (const s of list) {
      const sid = str(s.attrs['id']);
      const aids = pending.get(sid) ?? [];
      if (!aids.length) continue;
      const h = el('h3');
      h.textContent = str(s.attrs['name']) || 'הערות';
      atoms.push({ el: h, heading: true, whole: true });
      for (const aid of aids) {
        const n = an.notes.get(aid);
        if (n) atoms.push({ el: d.note(aid, n.node) });
      }
      pending.set(sid, []);
    }
  };
  const endSids = new Set(atEnd.map((s) => str(s.attrs['id'])));
  const collect = (n: PMNode): void => {
    n.descendants((k) => {
      if (k.type.name === 'fnref' && endSids.has(str(k.attrs['sid'])) && an.anchors.has(str(k.attrs['aid']))) {
        const sid = str(k.attrs['sid']);
        pending.set(sid, [...(pending.get(sid) ?? []), str(k.attrs['aid'])]);
      }
      // the notes written on this note, in their place among the others
      if (k.type.name === 'fnref' && an.anchors.get(str(k.attrs['aid']))?.sid === str(k.attrs['sid'])) {
        const on = an.notes.get(str(k.attrs['aid']));
        if (on) collect(on.node);
      }
      return true;
    });
  };
  let seen = false;
  let before: PMNode | null = null;
  main?.forEach((b) => {
    const prev = before;
    before = b;
    if (b.type.name === 'page_break') {
      fresh = true;
      return;
    }
    if (b.type.name === 'heading' && Number(b.attrs['level']) === 1 && seen) flushEnd(endOf('end'));
    seen = true;
    collect(b);
    const e = d.block(b);
    if (!e) return;
    opened(e, b, prev, of.styles);
    if (!pars.length) {
      push(e, b);
      return;
    }
    // a parallel text: the block and, beside it, the paragraphs that stand against it
    const row = el('div', 'prow');
    const mainCell = el('div', 'pc');
    mainCell.appendChild(e);
    row.appendChild(mainCell);
    const id = str(b.attrs['id']);
    for (const p of pars) {
      const cell = el('div', 'pc');
      p.forEach((pb, _off, i) => {
        if (id && str(pb.attrs['of']) === id) {
          const x = d.block(pb);
          opened(x, pb, i > 0 ? p.child(i - 1) : null, of.styles);
          if (x) cell.appendChild(x);
        }
      });
      row.appendChild(cell);
    }
    const a: Atom = { el: row };
    if (fresh) a.fresh = true;
    if (/^H[1-4]$/.test(e.tagName)) a.heading = a.whole = true;
    fresh = false;
    atoms.push(a);
  });
  flushEnd(endOf('end'));
  flushEnd(endOf('endbook'));
  for (const s of free) {
    const h = el('h1');
    h.textContent = str(s.attrs['name']) || 'נספח';
    h.dataset['hx'] = String(d.heads++);
    h.dataset['lv'] = '1';
    atoms.push({ el: h, fresh: true, heading: true, whole: true });
    s.forEach((b, _off, i) => {
      const x = d.block(b);
      opened(x, b, i > 0 ? s.child(i - 1) : null, of.styles);
      push(x, b);
    });
  }
  // the contents and the index of the sources hold a line for each of their items; the numbers come when the pages are made
  const heads = atoms.map((a) => a.el.querySelector<HTMLElement>('[data-hx]') ?? (a.el.dataset['hx'] ? a.el : null)).filter((x): x is HTMLElement => !!x);
  for (const a of atoms) {
    const toc = a.el.classList.contains('ptoc') ? a.el : a.el.querySelector<HTMLElement>('.ptoc');
    if (toc) {
      const t = el('p', 'pdiv');
      t.textContent = 'תוכן העניינים';
      toc.appendChild(t);
      for (const h of heads) {
        const line = el('p', 'l' + (h.dataset['lv'] ?? '1'));
        const name = el('span');
        name.textContent = h.textContent ?? '';
        const n = el('span', 'ptn');
        n.dataset['to'] = h.dataset['hx'] ?? '';
        n.textContent = '000';
        line.append(name, n);
        toc.appendChild(line);
      }
    }
    const six = a.el.classList.contains('psix') ? a.el : a.el.querySelector<HTMLElement>('.psix');
    if (six) {
      const labels = new Set<string>();
      for (const x of atoms) x.el.querySelectorAll<HTMLElement>('[data-src]').forEach((q) => q.dataset['src'] && labels.add(q.dataset['src']));
      const t = el('p', 'pdiv');
      t.textContent = 'מפתח המקורות';
      six.appendChild(t);
      for (const l of [...labels].sort((x, y) => x.localeCompare(y, 'he'))) {
        const line = el('p');
        const name = el('span');
        name.textContent = l;
        const n = el('span', 'ptn');
        n.dataset['srcOf'] = l;
        n.textContent = '000';
        line.append(name, n);
        six.appendChild(line);
      }
    }
  }
  const areas: Area[] = under.map((s) => ({ sid: str(s.attrs['id']), name: str(s.attrs['name']), kind: kindOf(s) === 'dh' ? 'dh' : 'notes' }));
  return { title: of.title, atoms, areas, notes, pars: pars.length > 0 };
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

interface Made {
  pages: HTMLElement[];
  /** the page (from 0) each heading stands on, and the pages each source is brought on */
  heads: Map<string, number>;
  srcs: Map<string, Set<number>>;
}

class Setter {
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
    const p = PAPERS[this.conf.paper] ?? { w: 210, h: 297, name: 'A4' };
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
      if (this.src.areas.length > 1 && info?.name) {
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
  private fits(): boolean {
    let used = this.inMain.getBoundingClientRect().height;
    for (const a of this.body.querySelectorAll<HTMLElement>('.wpg-area')) {
      const cs = getComputedStyle(a);
      used += a.getBoundingClientRect().height + parseFloat(cs.marginTop);
    }
    return used <= this.body.clientHeight + 0.5;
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
    if (this.conf.head) {
      $('.wpg-ht', this.page).textContent = this.src.title;
      // a page that opens a chapter has the chapter's name in front of it already
      const opens = this.inMain.firstElementChild?.matches('h1') || !!this.inMain.firstElementChild?.querySelector(':scope > .pc > h1');
      $('.wpg-hc', this.page).textContent = opens ? '' : this.pageChapter;
    }
    this.pages.push(this.page);
  }

  async run(say: (n: number) => void): Promise<void> {
    const queue = this.src.atoms.slice();
    const waiting = (): boolean => [...this.carry.values()].some((l) => l.length > 0);
    let guard = 0;
    while (queue.length || waiting()) {
      if (++guard > 20000) break;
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
        const h1 = a.el.matches('h1') ? a.el : a.el.querySelector<HTMLElement>('h1');
        const put = this.put(a.el);
        if (this.fits()) {
          put.aids.forEach((x) => this.placed.add(x));
          if (h1) {
            this.chapter = h1.textContent ?? '';
            if (this.inMain.childElementCount === 1) this.pageChapter = this.chapter;
          }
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
          // one line alone at the foot of a page, when the page holds more, waits for the next page
          const lone = this.inMain.childElementCount > 1 && head.getBoundingClientRect().height < parseFloat(getComputedStyle(head).lineHeight || '0') * 1.6 && !head.classList.contains('prow');
          if (lone) this.take(p);
          else {
            p.aids.forEach((x) => this.placed.add(x));
            queue[0] = { el: tail };
          }
        } else if (!this.inMain.childElementCount) {
          // nothing of it fits a page of its own with its notes: the text stands, and its notes go on to the next pages
          const first = c ? c.cut(Math.max(0, this.most(c, (head) => {
            this.inMain.appendChild(head);
            const ok = this.fits();
            head.remove();
            return ok;
          }))) : null;
          const here = first ? first[0] : a.el;
          this.inMain.appendChild(here);
          for (const aid of this.notesOf(here)) {
            const n = this.src.notes.get(aid);
            if (!n) continue;
            this.placed.add(aid);
            const clone = n.el.cloneNode(true) as HTMLElement;
            const waits = this.carry.get(n.sid) ?? [];
            const left = waits.length ? clone : this.putNote(n.sid, clone);
            if (left) this.carry.set(n.sid, [...waits, left]);
          }
          if (first) queue[0] = { el: first[1] };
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
      if (this.pages.length % 4 === 0) {
        say(this.pages.length);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    this.host.replaceChildren();
  }
}

/** Lays the document out on pages. */
async function makePages(of: PagesOf, conf: PageConf, host: HTMLElement, say: (n: number) => void): Promise<Made> {
  // the pictures, as addresses that hold the picture itself (the pages are printed from another window too)
  const pics = new Map<string, string>();
  const names = new Set<string>();
  of.state.doc.descendants((n) => {
    if (n.type.name === 'image') names.add(str(n.attrs['src']));
    return true;
  });
  for (const name of names) {
    try {
      const f = await call('mine_doc_file', { doc: DOC_ID, name });
      pics.set(name, `data:${f.mime};base64,${f.b64}`);
    } catch (e) {
      console.warn('picture', name, e);
    }
  }
  const src = draw(of, pics);
  await document.fonts.ready;
  // a picture's height is known only when it has loaded
  const holder = el('div', 'wpg-page');
  host.replaceChildren(holder);
  const imgs = src.atoms.flatMap((a) => [...a.el.querySelectorAll('img')]);
  await Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
  const p = PAPERS[conf.paper] ?? { w: 210, h: 297, name: 'A4' };
  for (const i of imgs) {
    // never taller than the page's text
    i.style.maxHeight = p.h - conf.top - conf.bottom - 40 + 'mm';
  }
  const s = new Setter(host, src, conf);
  await s.run(say);
  // the numbers of the pages, where the contents and the index of the sources name them
  const heads = new Map<string, number>();
  const srcs = new Map<string, Set<number>>();
  s.pages.forEach((page, i) => {
    page.querySelectorAll<HTMLElement>('[data-hx]').forEach((h) => {
      if (!heads.has(h.dataset['hx'] ?? '')) heads.set(h.dataset['hx'] ?? '', i);
    });
    page.querySelectorAll<HTMLElement>('.wpg-main [data-src]').forEach((q) => {
      const l = q.dataset['src'] ?? '';
      if (l) srcs.set(l, (srcs.get(l) ?? new Set()).add(i));
    });
  });
  const shown = (i: number): string => (conf.nums === 'num' || conf.nums === 'none' ? String(i + 1) : hebMark(i + 1));
  for (const page of s.pages) {
    page.querySelectorAll<HTMLElement>('.ptn[data-to]').forEach((n) => {
      const at = heads.get(n.dataset['to'] ?? '');
      n.textContent = at === undefined ? '' : shown(at);
    });
    page.querySelectorAll<HTMLElement>('.ptn[data-src-of]').forEach((n) => {
      n.textContent = [...(srcs.get(n.dataset['srcOf'] ?? '') ?? [])].map(shown).join(', ');
    });
  }
  return { pages: s.pages, heads, srcs };
}

// ---------------------------------------------------------------- the window of the pages

/** Opens the pages over the editor: the document as it is printed, with what sets the pages, printing and PDF. */
export function openPages(of: PagesOf, conf: PageConf, changed: (c: PageConf) => void): void {
  document.querySelector('#wpages')?.remove();
  const box = el('div');
  box.id = 'wpages';
  const opt = (v: string, t: string, cur: string): string => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const side = of.side ?? null;
  const lab = (t: string, tip: string, inner: string): string => `<label${side ? ' class="wfld"' : ''}${tip ? ` title="${esc(tip)}"` : ''}>${side ? `<span>${t}</span>` : t}${inner}</label>`;
  const fields =
    lab('דף', '', `<select data-k="paper">${Object.entries(PAPERS).map(([k, p]) => opt(k, p.name, conf.paper)).join('')}</select>`) +
    lab('אותיות', 'גודל האותיות של הטקסט הראשי, בנקודות', `<input type="number" data-k="size" min="7" max="30" step="0.5" value="${conf.size}">`) +
    lab('הערות', 'גודל האותיות של ההערות והפירוש שמתחת לטקסט, בנקודות', `<input type="number" data-k="nsize" min="6" max="24" step="0.5" value="${conf.nsize}">`) +
    lab(side ? 'טורי הטקסט' : 'טורי טקסט', 'הטקסט הראשי בטור אחד או בשני טורים. רק בעמודים: בזמן הכתיבה הוא תמיד טור אחד.', `<select data-k="mcols">${opt('1', 'אחד', String(conf.mcols))}${opt('2', 'שניים', String(conf.mcols))}</select>`) +
    lab(side ? 'טורי ההערות' : 'טורים', 'ההערות והפירוש שמתחת לטקסט, בטור אחד או בשניים', `<select data-k="cols">${opt('1', 'אחד', String(conf.cols))}${opt('2', 'שניים', String(conf.cols))}</select>`) +
    lab('שוליים', 'השוליים שבצדי הדף, במילימטרים', `<input type="number" data-k="side" min="5" max="60" value="${conf.side}">`) +
    lab('כריכה', 'תוספת לשוליים בצד שבו כורכים את הדפים, במילימטרים. היא קיימת רק בעמודים המודפסים, לא בזמן הכתיבה.', `<input type="number" data-k="bind" min="0" max="40" value="${conf.bind}">`) +
    lab(side ? 'צדי ההדפסה' : '', 'בהדפסה דו־צדדית הצד של הכריכה מתחלף מעמוד לעמוד: בעמוד הראשון מימין, בשני משמאל. בהדפסה על צד אחד הוא תמיד מימין.', `<select data-k="one" aria-label="צדי ההדפסה">${opt('', 'דו־צדדי', conf.one ? '1' : '')}${opt('1', 'צד אחד', conf.one ? '1' : '')}</select>`) +
    lab('מספרי עמודים', '', `<select data-k="nums">${opt('heb', 'באותיות', conf.nums)}${opt('num', 'בספרות', conf.nums)}${opt('none', 'בלי', conf.nums)}</select>`) +
    `<label class="wchk" title="שורה בראש כל עמוד: שם ${of.what} ושם הפרק"><input type="checkbox" data-k="head"${conf.head ? ' checked' : ''}>כותרת עמוד</label>`;
  const outs = `<button type="button" class="wb" data-out="pdf" title="שמירת העמודים כקובץ PDF">${icon('file')}<span>שמירה כ־PDF</span></button>
      <button type="button" class="wb pri" data-out="print" title="הדפסה">${icon('printer')}<span>הדפסה</span></button>`;
  const viewHtml = `<div class="wpgview" id="wpgView" tabindex="0"><style id="wpgCss"></style><div class="wpg wpgpages" id="wpgPages"></div></div>
    <div class="wpg wpgmeasure" id="wpgHost" aria-hidden="true"></div>`;
  if (side) {
    side.innerHTML = `<div class="wpgside"><div class="wpgouts">${outs}</div><span class="wpgcount" id="wpgCount"></span><h4>הדף</h4><div class="wpgfields">${fields}</div>${of.more ?? ''}</div>`;
    box.innerHTML = viewHtml;
    box.classList.add('inwork');
  } else
    box.innerHTML = `<div class="wpgbar">
      <button type="button" class="wb" data-x title="${of.back} (Esc)">${icon('next')}<span>${of.back}</span></button>
      <span class="wsep"></span>
      ${fields}
      <span class="wpgcount" id="wpgCount"></span>
      ${outs}
    </div>
    ${viewHtml}`;
  (of.host ?? document.body).appendChild(box);
  const form: HTMLElement = side ?? box;
  const view = $('#wpgView', box);
  const pagesEl = $('#wpgPages', box);
  const host = $('#wpgHost', box);
  const count = $('#wpgCount', form);
  const css = $('#wpgCss', box);
  let made: Made | null = null;
  let run = 0;
  const font = (): string => of.styles['normal']?.font || of.font;
  const theCss = (): string => pagesCss(conf, font(), stylesCss(of.styles, '.wpg'));
  const fit = (): void => {
    const p = PAPERS[conf.paper] ?? { w: 210, h: 297, name: 'A4' };
    const px = (p.w / 25.4) * 96;
    const z = Math.min(1.25, Math.max(0.3, (view.clientWidth - 56) / px));
    pagesEl.style.setProperty('zoom', String(z));
  };
  const layout = async (): Promise<void> => {
    const n = ++run;
    await glyphsReady([font(), ...Object.values(of.styles).map((s) => s.font ?? '')]);
    if (n !== run) return;
    css.textContent = theCss();
    count.textContent = 'מעמד…';
    box.classList.add('busy');
    form.classList.add('busy');
    try {
      const m = await makePages(of, conf, host, (k) => {
        if (n === run) count.textContent = `מעמד… עמוד ${k}`;
      });
      if (n !== run) return;
      made = m;
      pagesEl.replaceChildren(...m.pages);
      count.textContent = m.pages.length === 1 ? 'עמוד אחד' : `${m.pages.length} עמודים`;
      fit();
    } catch (e) {
      count.textContent = '';
      HOST.toast('העימוד נכשל: ' + errText(e));
      console.error(e);
    } finally {
      if (n === run) {
        box.classList.remove('busy');
        form.classList.remove('busy');
      }
    }
  };
  const close = (): void => {
    run++;
    window.removeEventListener('resize', fit);
    ro?.disconnect();
    box.remove();
    of.closed();
  };
  // the pane beside the pages closes them when it goes
  if (of.handle) of.handle.close = close;
  let timer = 0;
  form.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;
    const k = t.dataset['k'];
    if (!k) return;
    const next: Record<string, unknown> = { ...conf };
    next[k] = t instanceof HTMLInputElement && t.type === 'checkbox' ? t.checked : k === 'one' ? t.value === '1' : k === 'paper' || k === 'nums' ? t.value : Number(t.value);
    Object.assign(conf, pageConf(next));
    changed(conf);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void layout(), 60);
  });
  form.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (t?.closest('[data-x]')) return close();
    const out = t?.closest<HTMLElement>('[data-out]')?.dataset['out'];
    if (!out || !made || box.classList.contains('busy')) return;
    ev.stopPropagation();
    const p = PAPERS[conf.paper] ?? { w: 210, h: 297, name: 'A4' };
    void HOST.pages(out === 'pdf' ? 'pdf' : 'print', { title: of.title, w: p.w, h: p.h, css: theCss(), html: made.pages.map((x) => x.outerHTML).join('') });
  });
  box.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  });
  window.addEventListener('resize', fit);
  const ro = side ? new ResizeObserver(fit) : null;
  ro?.observe(view);
  view.focus();
  void layout();
}
