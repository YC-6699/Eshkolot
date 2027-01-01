// The pages: the document laid out on pages, as it is printed or saved as a PDF.
//
// While it is written a document is not on pages: its texts stand in panes. Here it is set as a book — on every
// page the main text, and under it what is written on the words of that very page: the commentary by its opening
// words, and the notes with a mark at the page's foot; a parallel text stands beside the main one, paragraph
// against paragraph; notes that go to the end, and a text tied to nothing, follow the main text.
//
// Here the document is drawn as plain HTML; the pages themselves are made by the program's one setter, setter.ts.
import type { Mark, Node as PMNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { type OddAt, oddBox, oddOf } from './pageodd.ts';
import { type StyleDef, stylesCss } from './app.ts';
import { $, DOC_ID, HOST, call, errText } from './host.ts';
import { type Analysis, analysisOf } from './links.ts';
import { type MarkLook, headCss, markLook, markText, refCss } from './marks.ts';
import { glyphsReady, openAttrs, openCss, openDeep, openOf, openWord } from './opening.ts';
import { pagePane, view2 } from './pagepane.ts';
import { alignCss, fmtCss } from './schema.ts';
import { type Atom, type LayId, PAPERS, type PageConf, type Placed, Setter, type Source, type TextInfo, el, headingText, isSpread, pageConf, pageLabel, pagesCss, placesOf } from './setter.ts';

/** what is laid out on pages: a document of the editor, or what was gathered of a notebook to be printed */
export interface PagesOf {
  /** the document as it is now */
  readonly state: EditorState;
  title: string;
  author?: string;
  styles: Record<string, StyleDef>;
  /** the font of the text where the styles name none */
  font: string;
  /** "החיבור" */
  what: string;
  closed(): void;
  /** the pages stand inside this element, in the place of the texts */
  host: HTMLElement;
  /** what sets the pages and sends them out is drawn here, a pane beside them; `more` = HTML put after it */
  side: HTMLElement;
  more?: string;
  /** the fonts that can be chosen */
  fonts(): string[];
  /** a heading's short name for the head of the pages; and the mark a chapter is known by, given to one that has none */
  setHead(pos: number, attrs: { short?: string }): void;
  headId(pos: number): string;
  /** back to the writing, to link the words of this paragraph */
  link(id: string): void;
  /** gets the way to close the pages from outside */
  handle?: { close?: () => void; update?: () => void };
  /** the document is on a limited book: the same without the book's own text, which is counted when it goes out */
  bare?: () => Promise<EditorState>;
}

// ---------------------------------------------------------------- the document as plain HTML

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
    case 'wl': {
      const s = el('span', 'pwl');
      s.dataset['g'] = str(m.attrs['g']);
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

class Drawer {
  heads = 0;
  constructor(
    private an: Analysis,
    private pics: Map<string, string>,
    /** the texts of notes that stand on the page itself (the others go to the end), and those that have no place at all */
    public under: Set<string>,
    public hidden: Set<string>,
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
      if (!a || this.hidden.has(a.sid)) return;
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
          if (str(n.attrs['short'])) p.dataset['short'] = str(n.attrs['short']);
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
function opened(e: HTMLElement | null, n: PMNode, prev: PMNode | null, styles: Record<string, StyleDef>, flat = false): void {
  const lines = e ? Math.min(openOf(n, prev, styles), flat ? 1 : 9) : 0;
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

/** The texts of a document beside the main one, as the layouts know them. */
export function textsOf(doc: PMNode): TextInfo[] {
  const out: TextInfo[] = [];
  doc.forEach((s, _off, i) => {
    if (!i) return;
    const k = str(s.attrs['kind']);
    const place = str(s.attrs['place']);
    const t: TextInfo = { sid: str(s.attrs['id']), name: str(s.attrs['name']), kind: k === 'dh' || k === 'par' || k === 'free' ? k : 'notes', len: s.content.size };
    if (t.kind === 'notes' && (place === 'end' || place === 'endbook')) t.end = true;
    if (str(s.attrs['font'])) t.font = str(s.attrs['font']);
    const pct = Number(s.attrs['size']);
    if (pct > 0) t.pct = pct;
    out.push(t);
  });
  return out;
}

/** The whole document as the atoms of its main flow and what is written on it, by the layouts of its chapters. */
function draw(of: PagesOf, pics: Map<string, string>, conf: PageConf): Source {
  const doc = of.state.doc;
  const an = analysisOf(of.state);
  const streams: PMNode[] = [];
  doc.forEach((s) => streams.push(s));
  const main = streams[0];
  const rest = streams.slice(1);
  const areas = textsOf(doc);
  const byId = new Map(rest.map((s) => [str(s.attrs['id']), s]));
  const placed = new Map<LayId, Placed[]>();
  const at = (l: LayId): Placed[] => {
    let p = placed.get(l);
    if (!p) placed.set(l, (p = placesOf(l, conf, conf.lays[l], areas)));
    return p;
  };
  const looks = new Map(rest.filter((s) => str(s.attrs['kind']) === 'notes').map((s) => [str(s.attrs['id']), { rm: markLook(s.attrs['rm']), nm: markLook(s.attrs['nm']) }]));
  const d = new Drawer(an, pics, new Set(), new Set(), new Map(), looks);
  /** from here on: where each text stands */
  let lay: LayId = conf.lay;
  const layNow = (l: LayId): void => {
    lay = l;
    const p = at(l);
    d.under = new Set(p.filter((x) => !['end', 'none', 'beside'].includes(x.at)).map((x) => x.sid));
    d.hidden = new Set(p.filter((x) => x.at === 'none').map((x) => x.sid));
  };
  const notes = new Map<string, { sid: string; el: HTMLElement }>();
  // a note may be written on a note: all of them are drawn with the marks of the layout of the book
  layNow(conf.lay);
  for (const s of rest) {
    const sid = str(s.attrs['id']);
    s.forEach((n) => {
      if (n.type.name === 'note' && an.anchors.has(str(n.attrs['aid']))) notes.set(str(n.attrs['aid']), { sid, el: d.note(str(n.attrs['aid']), n) });
    });
  }
  const own = (e: HTMLElement, p: Placed | undefined, size: number): HTMLElement => {
    if (p?.font) {
      e.classList.add('ownf');
      e.style.fontFamily = `"${p.font}","Frank Ruehl CLM","Noto Serif Hebrew",serif`;
    }
    if (p && Math.abs(p.size - size) > 0.01) {
      e.classList.add('owns');
      e.style.fontSize = p.size + 'pt';
    }
    return e;
  };
  // a parallel text: every paragraph of it belongs to the one of the main text it stands against; one that is tied to
  // nothing goes with the one before it
  const mainIds = new Set<string>();
  let firstId = '';
  main?.forEach((b) => {
    const id = str(b.attrs['id']);
    if (id) mainIds.add(id);
    if (id && !firstId) firstId = id;
  });
  const parOf = new Map<string, Map<string, [PMNode, PMNode | null][]>>();
  for (const s of rest) {
    if (str(s.attrs['kind']) !== 'par') continue;
    const by = new Map<string, [PMNode, PMNode | null][]>();
    let to = firstId;
    s.forEach((pb, _off, i) => {
      const o = str(pb.attrs['of']);
      if (o && mainIds.has(o)) to = o;
      else if (!pb.textContent.trim() && !pb.childCount) return;
      by.set(to, [...(by.get(to) ?? []), [pb, i > 0 ? s.child(i - 1) : null]]);
    });
    parOf.set(str(s.attrs['id']), by);
  }
  const parBlocks = (sid: string, id: string): HTMLElement[] =>
    (parOf.get(sid)?.get(id) ?? []).flatMap(([pb, prev]) => {
      const x = d.block(pb);
      opened(x, pb, prev, of.styles);
      return x ? [x] : [];
    });
  const atoms: Atom[] = [];
  let fresh = false;
  let turn: LayId | null = null;
  const push = (e: HTMLElement | null, heading = false): void => {
    if (!e) return;
    const a: Atom = { el: e };
    if (fresh) a.fresh = true;
    if (heading || /^H[1-4]$/.test(e.tagName)) a.heading = a.whole = true;
    if (e.classList.contains('pimg') || e.tagName === 'HR' || e.classList.contains('pdiv')) a.whole = true;
    if (turn) a.lay = turn;
    fresh = false;
    turn = null;
    atoms.push(a);
  };
  // the notes that go to the end of a chapter are kept until the chapter ends
  const pending = new Map<string, string[]>();
  const flushEnd = (place: 'end' | 'endbook'): void => {
    for (const [sid, aids] of pending) {
      const s = byId.get(sid);
      // a text of notes that is put at the end by the layout alone goes after the book
      if (!s || !aids.length || (str(s.attrs['place']) === 'end') !== (place === 'end')) continue;
      const h = el('h3');
      h.textContent = str(s.attrs['name']) || 'הערות';
      push(h);
      for (const aid of aids) {
        const n = an.notes.get(aid);
        if (n) push(own(d.note(aid, n.node), at(lay).find((x) => x.sid === sid), conf.size));
      }
      pending.set(sid, []);
    }
  };
  const collect = (n: PMNode): void => {
    n.descendants((k) => {
      if (k.type.name !== 'fnref') return true;
      const aid = str(k.attrs['aid']);
      const sid = str(k.attrs['sid']);
      if (at(lay).some((x) => x.sid === sid && x.at === 'end') && an.anchors.has(aid)) pending.set(sid, [...(pending.get(sid) ?? []), aid]);
      // the notes written on this note, in their place among the others
      if (an.anchors.get(aid)?.sid === sid) {
        const on = an.notes.get(aid);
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
    const chapter = b.type.name === 'heading' && Number(b.attrs['level']) === 1;
    if (chapter && seen) flushEnd('end');
    if (chapter) {
      const l = conf.parts[str(b.attrs['id'])] ?? conf.lay;
      if (l !== lay) {
        layNow(l);
        turn = l;
      }
    }
    seen = true;
    collect(b);
    const e = d.block(b);
    if (!e) return;
    const id = str(b.attrs['id']);
    const pars = at(lay).filter((p) => p.kind === 'par' && p.at !== 'none' && p.at !== 'end');
    const beside = pars.filter((p) => p.at === 'beside');
    // (a line against a line: the large opening word stands in its line)
    opened(e, b, prev, of.styles, pars.some((p) => p.by === 'line') && conf.spots[id] !== 'par');
    if (pars.length && id) e.dataset['pid'] = id;
    // elsewhere on the page: found by the paragraph it stands against
    const keys: string[] = [];
    for (const p of pars) {
      if (p.at === 'beside' || !id) continue;
      const key = `par:${p.sid}:${id}`;
      const l = parBlocks(p.sid, id);
      if (!l.length) continue;
      const box = el('div', 'pn par');
      box.dataset['of'] = key;
      box.append(...l);
      notes.set(key, { sid: p.sid, el: box });
      keys.push(key);
    }
    if (keys.length) e.dataset['par'] = keys.join(' ');
    // what is no part of the text itself, or a chapter's name that nothing stands against, has the whole width
    const wide = e.matches('h1,.st-title,.ptoc,.psix') && !(id && beside.some((p) => parBlocks(p.sid, id).length));
    if (!beside.length || wide) {
      push(e, /^H[1-4]$/.test(e.tagName));
      return;
    }
    // the block and, beside it, the paragraphs that stand against it
    const row = el('div', 'prow');
    const mainCell = el('div', 'pc');
    mainCell.appendChild(e);
    row.appendChild(mainCell);
    for (const p of beside) {
      const cell = own(el('div', 'pc'), p, conf.size);
      if (id) cell.append(...parBlocks(p.sid, id));
      row.appendChild(cell);
    }
    push(row, /^H[1-4]$/.test(e.tagName));
  });
  flushEnd('end');
  // what comes after the text is one text: pages that face each other are over
  const after = (): void => {
    if (!isSpread(lay, conf.lays[lay]) || turn) return;
    layNow('notes');
    turn = 'notes';
  };
  if ([...pending.values()].some((l) => l.length)) after();
  flushEnd('endbook');
  for (const p of at(conf.lay)) {
    const s = byId.get(p.sid);
    if (!s || p.kind !== 'free' || p.at === 'none') continue;
    after();
    const h = el('h1');
    h.textContent = str(s.attrs['name']) || 'נספח';
    h.dataset['hx'] = String(d.heads++);
    h.dataset['lv'] = '1';
    fresh = true;
    push(h);
    s.forEach((b, _off, i) => {
      const x = d.block(b);
      opened(x, b, i > 0 ? s.child(i - 1) : null, of.styles);
      push(x && own(x, p, conf.size));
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
        name.textContent = headingText(h);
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
  // the first name of a main text is only what the program calls it: then the book's own name stands over it
  const called = str(main?.attrs['name']);
  const name = called && called !== 'הטקסט הראשי' ? called : of.title;
  return { title: of.title, author: of.author ?? '', name, atoms, areas, notes, pars: areas.some((t) => t.kind === 'par') };
}

// ---------------------------------------------------------------- the pages

interface Made {
  pages: HTMLElement[];
  /** the page (from 0) each heading stands on, and the pages each source is brought on */
  heads: Map<string, number>;
  srcs: Map<string, Set<number>>;
  /** what should be looked at in a source and its translation */
  odd: OddAt[];
}

/** Lays the document out on pages. */
async function makePages(of: PagesOf, conf: PageConf, host: HTMLElement, say: (n: number, made: HTMLElement[]) => void, stopped: () => boolean): Promise<Made> {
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
  const src = draw(of, pics, conf);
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
  // (the page that is being set is not one of those that are made)
  await s.run((k) => say(k, s.pages.filter((x) => x.parentElement !== host)), stopped);
  // the numbers of the pages, where the contents and the index of the sources name them
  const heads = new Map<string, number>();
  const srcs = new Map<string, Set<number>>();
  s.pages.forEach((page, i) => {
    page.querySelectorAll<HTMLElement>('[data-hx]').forEach((h) => {
      if (!heads.has(h.dataset['hx'] ?? '')) heads.set(h.dataset['hx'] ?? '', i);
    });
    page.querySelectorAll<HTMLElement>('.wpg-in [data-src]').forEach((q) => {
      const l = q.dataset['src'] ?? '';
      if (l) srcs.set(l, (srcs.get(l) ?? new Set()).add(i));
    });
  });
  const shown = (i: number): string => pageLabel(conf, i, true);
  for (const page of s.pages) {
    page.querySelectorAll<HTMLElement>('.ptn[data-to]').forEach((n) => {
      const at = heads.get(n.dataset['to'] ?? '');
      n.textContent = at === undefined ? '' : shown(at);
    });
    page.querySelectorAll<HTMLElement>('.ptn[data-src-of]').forEach((n) => {
      n.textContent = [...(srcs.get(n.dataset['srcOf'] ?? '') ?? [])].map(shown).join(', ');
    });
  }
  return { pages: s.pages, heads, srcs, odd: oddOf(s.pages, conf) };
}

// ---------------------------------------------------------------- the window of the pages

/** Opens the pages over the editor: the document as it is printed, with what sets the pages, printing and PDF. */
export function openPages(of: PagesOf, conf: PageConf, changed: (c: PageConf) => void): void {
  document.querySelector('#wpages')?.remove();
  const box = el('div');
  box.id = 'wpages';
  const side = of.side;
  const viewHtml = `<div class="wpgview" id="wpgView" tabindex="0"><style id="wpgCss"></style><div class="wpg wpgpages" id="wpgPages"></div></div>
    <div class="wpg wpgmeasure" id="wpgHost" aria-hidden="true"></div>`;
  let timer = 0;
  const change = (edit: (c: PageConf) => void): void => {
    const next = structuredClone(conf);
    edit(next);
    Object.assign(conf, pageConf(next));
    changed(conf);
    window.clearTimeout(timer);
    // (from now on the pages that are seen are not those of what is chosen: nothing is printed of them, and what is
    // being made of the choice before stops)
    run++;
    box.classList.add('wait');
    timer = window.setTimeout(() => void layout(), 60);
  };
  const pane = pagePane({
    box: side,
    conf,
    what: of.what,
    own: of.bare ? `<label class="wchk" title="בלי טקסט הספר\nהטקסט של הספר נספר במכסה היומית שלו. בלעדיו יודפסו רק הכותרות, מה שכתבתם, והמילים שעליהן כתבתם."><input type="checkbox" id="wpgBare"><span>בלי טקסט הספר</span></label>` : '',
    more: of.more ?? '',
    doc: () => of.state.doc,
    fonts: () => of.fonts(),
    setHead: (pos, attrs) => of.setHead(pos, attrs),
    headId: (pos) => of.headId(pos),
    change,
  });
  box.innerHTML = viewHtml;
  box.classList.add('inwork');
  of.host.appendChild(box);
  const form = side;
  const view = $('#wpgView', box);
  const pagesEl = $('#wpgPages', box);
  const host = $('#wpgHost', box);
  const count = $('#wpgCount', form);
  const css = $('#wpgCss', box);
  let made: Made | null = null;
  const odd = oddBox({
    conf,
    change,
    show: (e) => {
      e.scrollIntoView({ block: 'center' });
      pagesEl.querySelectorAll('.wsee').forEach((x) => x.classList.remove('wsee'));
      e.classList.add('wsee');
    },
    link: (id) => of.link(id),
  });
  $('.wpgsecs', form).before(odd.el);
  let run = 0;
  const font = (): string => of.styles['normal']?.font || of.font;
  const theCss = (): string => pagesCss(conf, font(), stylesCss(of.styles, '.wpg'), openCss('.wpg', font().replace(/["\\;{}<>]/g, '')));
  const fit = (): void => {
    const p = PAPERS[conf.paper] ?? { w: 210, h: 297, name: 'A4' };
    // as an open book: the first page at the left, and after it two and two
    const two = view2.on ?? (isSpread(conf.lay, conf.lays[conf.lay]) || Object.values(conf.parts).some((l) => isSpread(l, conf.lays[l])));
    pagesEl.classList.toggle('two', two);
    form.querySelector('[data-two]')?.classList.toggle('on', two);
    const px = (p.w / 25.4) * 96 * (two ? 2 : 1) + (two ? 4 : 0);
    const z = Math.min(1.25, Math.max(0.3, (view.clientWidth - 56) / px));
    pagesEl.style.setProperty('zoom', String(z));
  };
  /** the page at the top of the window, by its place among the pages */
  const inView = (): number => {
    const top = view.getBoundingClientRect().top;
    const at = [...pagesEl.children].findIndex((x) => x.getBoundingClientRect().bottom > top);
    return Math.max(0, at);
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
      // (the pane goes on with the document itself, whose headings it names; only what is laid out is without the book)
      const bare = form.querySelector<HTMLInputElement>('#wpgBare')?.checked === true && of.bare;
      const state = bare ? await bare() : of.state;
      if (n !== run) return;
      // the pages are seen as they are made, not only when the whole book is: at once those of the place that is looked at,
      // and the ones after them a few times a second
      const place = inView();
      let seen = 0;
      let next = 0;
      const m = await makePages({ ...of, state }, conf, host, (k, ready) => {
        if (n !== run) return;
        count.textContent = `מעמד… עמוד ${k}`;
        if (ready.length < place + 4 || performance.now() < next) return;
        if (seen) pagesEl.append(...ready.slice(seen));
        else {
          pagesEl.replaceChildren(...ready);
          fit();
        }
        seen = ready.length;
        next = performance.now() + 250;
      }, () => n !== run);
      if (n !== run) return;
      made = m;
      odd.set(m.odd);
      if (seen) pagesEl.append(...m.pages.slice(seen));
      else pagesEl.replaceChildren(...m.pages);
      count.textContent = m.pages.length === 1 ? 'עמוד אחד' : `${m.pages.length} עמודים`;
      fit();
    } catch (e) {
      count.textContent = '';
      HOST.toast('העימוד נכשל: ' + errText(e));
      console.error(e);
    } finally {
      if (n === run) {
        box.classList.remove('busy', 'wait');
        form.classList.remove('busy');
      }
    }
  };
  const close = (): void => {
    run++;
    window.clearTimeout(timer);
    window.removeEventListener('resize', fit);
    document.removeEventListener('keydown', escFree);
    ro.disconnect();
    box.remove();
    of.closed();
  };
  // the pane beside the pages closes them when it goes
  if (of.handle) {
    of.handle.close = close;
    of.handle.update = pane.update;
  }
  form.addEventListener('change', (ev) => {
    if (ev.target instanceof HTMLInputElement && ev.target.id === 'wpgBare') {
      box.classList.add('wait');
      void layout();
    }
  });
  form.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (t?.closest('[data-two]')) {
      view2.on = !pagesEl.classList.contains('two');
      return fit();
    }
    const out = t?.closest<HTMLElement>('[data-out]')?.dataset['out'];
    if (!out || !made || box.classList.contains('busy') || box.classList.contains('wait')) return;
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
  // and with nothing in focus (a field that was drawn again, the print window that closed) Esc still leaves the pages
  const escFree = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || ev.defaultPrevented || document.activeElement !== document.body) return;
    ev.preventDefault();
    close();
  };
  document.addEventListener('keydown', escFree);
  window.addEventListener('resize', fit);
  const ro = new ResizeObserver(fit);
  ro.observe(view);
  view.focus();
  box.classList.add('wait');
  void layout();
}
