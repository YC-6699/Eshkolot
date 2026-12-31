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
import { type StyleDef, stylesCss } from './app.ts';
import { $, DOC_ID, HOST, call, errText, esc, icon } from './host.ts';
import { type Analysis, analysisOf } from './links.ts';
import { type MarkLook, headCss, markLook, markText, refCss } from './marks.ts';
import { glyphsReady, openAttrs, openCss, openDeep, openOf, openWord } from './opening.ts';
import { alignCss, fmtCss } from './schema.ts';
import { type Area, type Atom, PAPERS, type PageConf, Setter, type Source, el, hebMark, pageConf, pagesCss } from './setter.ts';

/** what is laid out on pages: a document of the editor, or what was gathered of a notebook to be printed */
export interface PagesOf {
  state: EditorState;
  title: string;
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
  /** gets the way to close the pages from outside */
  handle?: { close?: () => void };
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

// ---------------------------------------------------------------- the pages

interface Made {
  pages: HTMLElement[];
  /** the page (from 0) each heading stands on, and the pages each source is brought on */
  heads: Map<string, number>;
  srcs: Map<string, Set<number>>;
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
  const side = of.side;
  const lab = (t: string, tip: string, inner: string): string => `<label class="wfld"${tip ? ` title="${esc(tip)}"` : ''}><span>${t}</span>${inner}</label>`;
  const fields =
    lab('דף', '', `<select data-k="paper">${Object.entries(PAPERS).map(([k, p]) => opt(k, p.name, conf.paper)).join('')}</select>`) +
    lab('אותיות', 'גודל האותיות של הטקסט הראשי, בנקודות', `<input type="number" data-k="size" min="7" max="30" step="0.5" value="${conf.size}">`) +
    lab('הערות', 'גודל האותיות של ההערות והפירוש שמתחת לטקסט, בנקודות', `<input type="number" data-k="nsize" min="6" max="24" step="0.5" value="${conf.nsize}">`) +
    lab('טורי הטקסט', 'הטקסט הראשי בטור אחד או בשני טורים. רק בעמודים: בזמן הכתיבה הוא תמיד טור אחד.', `<select data-k="mcols">${opt('1', 'אחד', String(conf.mcols))}${opt('2', 'שניים', String(conf.mcols))}</select>`) +
    lab('טורי ההערות', 'ההערות והפירוש שמתחת לטקסט, בטור אחד או בשניים', `<select data-k="cols">${opt('1', 'אחד', String(conf.cols))}${opt('2', 'שניים', String(conf.cols))}</select>`) +
    lab('שוליים', 'השוליים שבצדי הדף, במילימטרים', `<input type="number" data-k="side" min="5" max="60" value="${conf.side}">`) +
    lab('כריכה', 'תוספת לשוליים בצד שבו כורכים את הדפים, במילימטרים. היא קיימת רק בעמודים המודפסים, לא בזמן הכתיבה.', `<input type="number" data-k="bind" min="0" max="40" value="${conf.bind}">`) +
    lab('צדי ההדפסה', 'בהדפסה דו־צדדית הצד של הכריכה מתחלף מעמוד לעמוד: בעמוד הראשון מימין, בשני משמאל. בהדפסה על צד אחד הוא תמיד מימין.', `<select data-k="one" aria-label="צדי ההדפסה">${opt('', 'דו־צדדי', conf.one ? '1' : '')}${opt('1', 'צד אחד', conf.one ? '1' : '')}</select>`) +
    lab('מספרי עמודים', '', `<select data-k="nums">${opt('heb', 'באותיות', conf.nums)}${opt('num', 'בספרות', conf.nums)}${opt('none', 'בלי', conf.nums)}</select>`) +
    `<label class="wchk" title="שורה בראש כל עמוד: שם ${of.what} ושם הפרק"><input type="checkbox" data-k="head"${conf.head ? ' checked' : ''}>כותרת עמוד</label>`;
  const outs = `<button type="button" class="wb" data-out="pdf" title="שמירת העמודים כקובץ PDF">${icon('file')}<span>שמירה כ־PDF</span></button>
      <button type="button" class="wb pri" data-out="print" title="הדפסה">${icon('printer')}<span>הדפסה</span></button>`;
  const own = of.bare ? `<label class="wchk" title="הטקסט של הספר נספר במכסה היומית שלו. בלעדיו יודפסו רק הכותרות, מה שכתבתם, והמילים שעליהן כתבתם."><input type="checkbox" id="wpgBare">בלי טקסט הספר</label>` : '';
  const viewHtml = `<div class="wpgview" id="wpgView" tabindex="0"><style id="wpgCss"></style><div class="wpg wpgpages" id="wpgPages"></div></div>
    <div class="wpg wpgmeasure" id="wpgHost" aria-hidden="true"></div>`;
  side.innerHTML = `<div class="wpgside"><div class="wpgouts">${outs}</div><span class="wpgcount" id="wpgCount"></span>${own}<h4>הדף</h4><div class="wpgfields">${fields}</div>${of.more ?? ''}</div>`;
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
  let run = 0;
  const font = (): string => of.styles['normal']?.font || of.font;
  const theCss = (): string => pagesCss(conf, font(), stylesCss(of.styles, '.wpg'), openCss('.wpg', font().replace(/["\\;{}<>]/g, '')));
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
    ro.disconnect();
    box.remove();
    of.closed();
  };
  // the pane beside the pages closes them when it goes
  if (of.handle) of.handle.close = close;
  let timer = 0;
  const whole = of.state;
  form.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t instanceof HTMLInputElement && t.id === 'wpgBare' && of.bare) {
      void (t.checked ? of.bare() : Promise.resolve(whole)).then(
        (s) => {
          of.state = s;
          void layout();
        },
        (e: unknown) => HOST.toast(errText(e)),
      );
      return;
    }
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
  const ro = new ResizeObserver(fit);
  ro.observe(view);
  view.focus();
  void layout();
}
