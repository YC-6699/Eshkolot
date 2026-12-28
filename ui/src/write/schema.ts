// The form of a document the user writes (a notebook, a book): ONE ProseMirror document that holds all its texts.
//
//   doc      = stream+
//   stream   = a text of the document, shown in a pane of its own: the main text (`main`, always the first), notes
//              with a mark (`notes`), notes by their opening words, דיבור המתחיל (`dh`), a text side by side with
//              the main one, paragraph against paragraph (`par`), and a text that is linked to nothing (`free`)
//   note     = one note of a `notes` / `dh` stream; `aid` names its place in the main text: an `fnref` there (a
//              note with a mark) or the words that bear the mark `dh` (a note by its opening words)
//   wl       = a link between words of the main text and words of a text side by side: the same `g` on both
//
// The engine reads the same JSON (crates/okcore/src/mine: the search, the Word file, the book in the library),
// so a name here that changes must change there.
import { Schema } from 'prosemirror-model';
import type { Attrs, DOMOutputSpec, MarkSpec, Node as PMNode, NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

export type StreamKind = 'main' | 'notes' | 'dh' | 'par' | 'free';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const align = (el: HTMLElement): string => {
  const a = el.style.textAlign || el.getAttribute('align') || '';
  if (a === 'justify' && el.style.textAlignLast === 'center') return 'last';
  if (a === 'justify' && el.style.textAlignLast === 'justify') return 'full';
  return a === 'center' || a === 'left' || a === 'justify' || a === 'right' ? a : '';
};
/** the side a paragraph's lines keep to, as declarations of a style sheet; both sides has three kinds by its last line:
 *  `justify` at the right, `last` in the middle, `full` to both sides as well */
export const alignCss = (a: string): string =>
  a === 'last' ? 'text-align:justify;text-align-last:center' : a === 'full' ? 'text-align:justify;text-align-last:justify' : `text-align:${a.replace(/[^a-z]/g, '')};text-align-last:auto`;
/** What a paragraph has of its own over its style (a Word file's paragraph that is not as the others of its style):
 *  the space before and after it (em), the height of its lines, the indent of its first line (em). */
export interface BlockFmt {
  b?: number;
  a?: number;
  l?: number;
  f?: number;
}
export function fmtOf(v: unknown): BlockFmt | null {
  if (typeof v !== 'object' || v === null) return null;
  const o: Record<string, unknown> = { ...v };
  const out: BlockFmt = {};
  const take = (k: 'b' | 'a' | 'l' | 'f', min: number, max: number): void => {
    const n = o[k];
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = Math.max(min, Math.min(max, n));
  };
  take('b', 0, 6);
  take('a', 0, 6);
  take('l', 1, 3);
  take('f', 0, 6);
  return Object.keys(out).length ? out : null;
}
/** the same as declarations of a style sheet */
export function fmtCss(v: unknown): string[] {
  const f = fmtOf(v);
  const css: string[] = [];
  if (f?.b !== undefined) css.push(`margin-top:${f.b}em`);
  if (f?.a !== undefined) css.push(`margin-bottom:${f.a}em`);
  if (f?.l !== undefined) css.push(`line-height:${f.l}`);
  if (f?.f !== undefined) css.push(`text-indent:${f.f}em`);
  return css;
}
const fmtFromDom = (el: HTMLElement): BlockFmt | null => {
  const raw = el.dataset['fmt'];
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return fmtOf(v);
  } catch {
    return null;
  }
};
/** what a paragraph or heading says of itself in the page */
function blockAttrs(a: Attrs, more: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = { ...more };
  const cls: string[] = [];
  if (more['class']) cls.push(more['class']);
  if (a['style']) cls.push('st-' + str(a['style']));
  if (cls.length) out['class'] = cls.join(' ');
  const css: string[] = [];
  if (a['align']) css.push(alignCss(str(a['align'])));
  if (a['indent']) css.push('margin-inline-start:' + Number(a['indent']) * 2 + 'em');
  const fmt = fmtOf(a['fmt']);
  if (fmt) {
    css.push(...fmtCss(fmt));
    out['data-fmt'] = JSON.stringify(fmt);
  }
  if (css.length) out['style'] = css.join(';');
  if (typeof a['open'] === 'number') out['data-open'] = String(a['open']);
  if (a['id']) out['data-pid'] = str(a['id']);
  if (a['of']) out['data-of'] = str(a['of']);
  if (a['ln'] !== null && a['ln'] !== undefined) out['data-ln'] = String(a['ln']);
  return out;
}
const blockDefaults = { align: { default: '' }, style: { default: '' }, indent: { default: 0 }, fmt: { default: null }, id: { default: '' }, of: { default: '' }, ln: { default: null } };
const blockFromDom = (el: HTMLElement): Attrs => ({
  align: align(el),
  style: (/\bst-([\w-]+)/.exec(el.className) || [])[1] || '',
  indent: Math.max(0, Math.min(8, Math.round((parseFloat(el.style.marginInlineStart || el.style.marginRight || '0') || 0) / 2))),
  fmt: fmtFromDom(el),
  id: '',
  of: '',
  ln: null,
});

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'stream+' },
  stream: {
    content: 'block+',
    isolating: true,
    defining: true,
    attrs: {
      id: { default: 'main' },
      kind: { default: 'main' },
      name: { default: '' },
      /** the notes' mark: `num` 1 2 3, `let` א ב ג, `none` */
      mark: { default: 'num' },
      /** the marks begin again: `book` never, `chapter` at every heading of the first level */
      restart: { default: 'book' },
      /** on paper: `foot` at the page's bottom, `end` at the end of the chapter, `endbook` at the book's end */
      place: { default: 'foot' },
      /** on the screen: `side` beside the main text, `below` under it */
      at: { default: 'side' },
      /** a text the user does not change: a book of the library that is written on */
      lock: { default: false },
      /** how the text is shown: font, size (percent of the main text's) */
      font: { default: '' },
      size: { default: 0 },
      /** the look of the notes' marks (marks.ts): `rm` where a mark stands in the main text, `nm` at the head of its note */
      rm: { default: null },
      nm: { default: null },
    },
    parseDOM: [{ tag: 'section.ws', getAttrs: (el) => ({ id: el.dataset['id'] || 'main', kind: el.dataset['kind'] || 'main', name: el.dataset['name'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['section', { class: 'ws ws-' + str(n.attrs['kind']) + (n.attrs['lock'] ? ' locked' : ''), 'data-id': str(n.attrs['id']), 'data-kind': str(n.attrs['kind']), 'data-name': str(n.attrs['name']), 'data-at': n.attrs['kind'] === 'main' || n.attrs['kind'] === 'par' ? 'col' : n.attrs['at'] === 'below' ? 'below' : 'side' }, 0],
  },
  paragraph: {
    group: 'block',
    content: 'inline*',
    /** `open` = its opening word, large: how many lines high (opening.ts); null = as its style says */
    attrs: { ...blockDefaults, open: { default: null } },
    parseDOM: [{ tag: 'p', getAttrs: (el) => ({ ...blockFromDom(el), open: el.dataset['open'] ? Number(el.dataset['open']) || 0 : null }) }],
    toDOM: (n): DOMOutputSpec => ['p', blockAttrs(n.attrs), 0],
  },
  heading: {
    group: 'block',
    content: 'inline*',
    defining: true,
    attrs: { ...blockDefaults, level: { default: 1 } },
    parseDOM: [1, 2, 3, 4, 5, 6].map((l) => ({ tag: 'h' + l, getAttrs: (el: HTMLElement) => ({ ...blockFromDom(el), level: Math.min(l, 4) }) })),
    toDOM: (n): DOMOutputSpec => ['h' + Number(n.attrs['level']), blockAttrs(n.attrs), 0],
  },
  /** a note of a `notes` / `dh` stream */
  note: {
    group: 'block',
    content: '(paragraph | bullet_list | ordered_list | table | image)+',
    defining: true,
    isolating: true,
    attrs: { aid: { default: '' } },
    parseDOM: [{ tag: 'div.wnote', getAttrs: (el) => ({ aid: el.dataset['aid'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['div', { class: 'wnote', 'data-aid': str(n.attrs['aid']) }, 0],
  },
  /** words brought from a book of the library, with their place: a click on the source opens it */
  quote: {
    group: 'block',
    content: 'paragraph+',
    defining: true,
    attrs: { path: { default: '' }, label: { default: '' }, i: { default: -1 }, k: { default: '' } },
    parseDOM: [{ tag: 'blockquote', getAttrs: (el) => ({ path: el.dataset['path'] || '', label: el.dataset['label'] || '', i: Number(el.dataset['i'] ?? -1), k: el.dataset['k'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['blockquote', { class: 'wquote', 'data-path': str(n.attrs['path']), 'data-label': str(n.attrs['label']), 'data-i': String(n.attrs['i']), 'data-k': str(n.attrs['k']) }, 0],
  },
  bullet_list: { group: 'block', content: 'list_item+', parseDOM: [{ tag: 'ul' }], toDOM: (): DOMOutputSpec => ['ul', 0] },
  ordered_list: {
    group: 'block',
    content: 'list_item+',
    attrs: { kind: { default: 'num' } },
    parseDOM: [{ tag: 'ol', getAttrs: (el) => ({ kind: el.classList.contains('heb') ? 'heb' : 'num' }) }],
    toDOM: (n): DOMOutputSpec => ['ol', n.attrs['kind'] === 'heb' ? { class: 'heb' } : {}, 0],
  },
  list_item: { content: 'paragraph (paragraph | bullet_list | ordered_list)*', defining: true, parseDOM: [{ tag: 'li' }], toDOM: (): DOMOutputSpec => ['li', 0] },
  ...tableNodes({
    tableGroup: 'block',
    cellContent: '(paragraph | bullet_list | ordered_list)+',
    cellAttributes: {
      bg: {
        default: '',
        getFromDOM: (el) => el.style.backgroundColor || '',
        setDOMAttr: (v, attrs) => {
          if (v) attrs['style'] = (typeof attrs['style'] === 'string' ? attrs['style'] : '') + 'background-color:' + str(v) + ';';
        },
      },
    },
  }),
  /** a picture: its file is kept with the document (the engine's `mine_doc_file`), `src` is its name there */
  image: {
    group: 'block',
    atom: true,
    draggable: true,
    attrs: { src: { default: '' }, w: { default: 0 }, align: { default: '' }, alt: { default: '' } },
    parseDOM: [{ tag: 'figure.wimg', getAttrs: (el) => ({ src: el.dataset['src'] || '', w: Number(el.dataset['w'] || 0), align: el.dataset['align'] || '', alt: el.dataset['alt'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['figure', { class: 'wimg', 'data-src': str(n.attrs['src']), 'data-w': String(n.attrs['w']), 'data-align': str(n.attrs['align']), 'data-alt': str(n.attrs['alt']) }],
  },
  horizontal_rule: { group: 'block', parseDOM: [{ tag: 'hr' }], toDOM: (): DOMOutputSpec => ['hr'] },
  /** a divider of a notebook, with a name: what follows it is one subject */
  divider: {
    group: 'block',
    atom: true,
    draggable: true,
    attrs: { label: { default: '' } },
    parseDOM: [{ tag: 'div.wdiv', getAttrs: (el) => ({ label: el.dataset['label'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['div', { class: 'wdiv', 'data-label': str(n.attrs['label']) }, ['span', str(n.attrs['label'])]],
  },
  page_break: { group: 'block', atom: true, parseDOM: [{ tag: 'div.wbreak' }], toDOM: (): DOMOutputSpec => ['div', { class: 'wbreak' }, ['span', 'מעבר עמוד']] },
  /** made by the program from the document itself: the contents, and the index of the sources brought */
  toc: { group: 'block', atom: true, parseDOM: [{ tag: 'nav.wtoc' }], toDOM: (): DOMOutputSpec => ['nav', { class: 'wtoc' }] },
  srcindex: { group: 'block', atom: true, parseDOM: [{ tag: 'nav.wsrc' }], toDOM: (): DOMOutputSpec => ['nav', { class: 'wsrc' }] },
  text: { group: 'inline' },
  hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: (): DOMOutputSpec => ['br'] },
  /** the mark of a note in the main text; what it shows (1, א) is drawn by the program */
  fnref: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { aid: { default: '' }, sid: { default: '' } },
    parseDOM: [{ tag: 'sup.wfn', getAttrs: (el) => ({ aid: el.dataset['aid'] || '', sid: el.dataset['sid'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['sup', { class: 'wfn', 'data-aid': str(n.attrs['aid']), 'data-sid': str(n.attrs['sid']) }],
  },
  /** a bookmark: a place of the text with a name, to come back to (the navigation pane lists them); it is not printed */
  bmark: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { name: { default: '' } },
    parseDOM: [{ tag: 'span.wbm', getAttrs: (el) => ({ name: el.dataset['name'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['span', { class: 'wbm', 'data-name': str(n.attrs['name']), title: 'סימניה: ' + str(n.attrs['name']) }],
  },
  /** a side heading: a few words in the margin, at the height of the line it stands in; it goes with the words it stands before */
  sideh: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { text: { default: '' } },
    parseDOM: [{ tag: 'span.wsh', getAttrs: (el) => ({ text: el.dataset['t'] || '' }) }],
    toDOM: (n): DOMOutputSpec => ['span', { class: 'wsh', 'data-t': str(n.attrs['text']) }, str(n.attrs['text'])],
  },
};

const colorOf = (v: string): string => (/^#[0-9a-f]{3,8}$|^rgb/i.test(v) ? v : '');
const marks: Record<string, MarkSpec> = {
  strong: {
    parseDOM: [{ tag: 'strong' }, { tag: 'b', getAttrs: (el) => el.style.fontWeight !== 'normal' && null }, { style: 'font-weight', getAttrs: (v) => /^(bold(er)?|[5-9]\d{2,})$/.test(v) && null }],
    toDOM: (): DOMOutputSpec => ['strong', 0],
  },
  em: { parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }], toDOM: (): DOMOutputSpec => ['em', 0] },
  underline: { parseDOM: [{ tag: 'u' }, { style: 'text-decoration', getAttrs: (v) => v.includes('underline') && null }], toDOM: (): DOMOutputSpec => ['u', 0] },
  strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }], toDOM: (): DOMOutputSpec => ['s', 0] },
  sup: { excludes: 'sub', parseDOM: [{ tag: 'sup:not(.wfn)' }], toDOM: (): DOMOutputSpec => ['sup', 0] },
  sub: { excludes: 'sup', parseDOM: [{ tag: 'sub' }], toDOM: (): DOMOutputSpec => ['sub', 0] },
  small: { parseDOM: [{ tag: 'small' }], toDOM: (): DOMOutputSpec => ['small', 0] },
  font: {
    attrs: { f: { default: '' } },
    parseDOM: [{ style: 'font-family', getAttrs: (v) => (v ? { f: v.split(',')[0]?.replace(/["']/g, '').trim() ?? '' } : false) }],
    toDOM: (m): DOMOutputSpec => ['span', { style: `font-family:"${str(m.attrs['f']).replace(/["\\;]/g, '')}"` }, 0],
  },
  /** the size of the letters, in points */
  size: {
    attrs: { s: { default: 0 } },
    parseDOM: [
      {
        style: 'font-size',
        getAttrs: (v) => {
          const m = /^([\d.]+)(pt|px)$/.exec(v);
          if (!m) return false;
          const n = Number(m[1]) * (m[2] === 'px' ? 0.75 : 1);
          return n >= 6 && n <= 96 ? { s: Math.round(n * 2) / 2 } : false;
        },
      },
    ],
    toDOM: (m): DOMOutputSpec => ['span', { style: `font-size:${Number(m.attrs['s'])}pt` }, 0],
  },
  color: {
    attrs: { c: { default: '' } },
    parseDOM: [{ style: 'color', getAttrs: (v) => (colorOf(v) ? { c: v } : false) }],
    toDOM: (m): DOMOutputSpec => ['span', { style: 'color:' + colorOf(str(m.attrs['c'])) }, 0],
  },
  bg: {
    attrs: { c: { default: '' } },
    parseDOM: [{ tag: 'mark', getAttrs: (el) => ({ c: el.style.backgroundColor || '#ffe066' }) }],
    toDOM: (m): DOMOutputSpec => ['mark', { style: 'background-color:' + colorOf(str(m.attrs['c'])) }, 0],
  },
  link: {
    inclusive: false,
    attrs: { href: { default: '' } },
    parseDOM: [{ tag: 'a[href]:not(.wcite)', getAttrs: (el) => (/^https?:/i.test(el.getAttribute('href') || '') ? { href: el.getAttribute('href') || '' } : false) }],
    toDOM: (m): DOMOutputSpec => ['a', { href: str(m.attrs['href']), class: 'wlink', rel: 'noopener' }, 0],
  },
  /** words that lead to a place in a book of the library */
  cite: {
    inclusive: false,
    attrs: { path: { default: '' }, i: { default: -1 }, k: { default: '' }, label: { default: '' } },
    parseDOM: [{ tag: 'a.wcite', getAttrs: (el) => ({ path: el.dataset['path'] || '', i: Number(el.dataset['i'] ?? -1), k: el.dataset['k'] || '', label: el.dataset['label'] || '' }) }],
    toDOM: (m): DOMOutputSpec => ['a', { class: 'wcite', 'data-path': str(m.attrs['path']), 'data-i': String(m.attrs['i']), 'data-k': str(m.attrs['k']), 'data-label': str(m.attrs['label']) }, 0],
  },
  /** the words a note by its opening words stands on (several notes may stand on the same words) */
  dh: {
    excludes: '',
    inclusive: false,
    attrs: { aid: { default: '' }, sid: { default: '' } },
    parseDOM: [{ tag: 'span.wdh', getAttrs: (el) => ({ aid: el.dataset['aid'] || '', sid: el.dataset['sid'] || '' }) }],
    toDOM: (m): DOMOutputSpec => ['span', { class: 'wdh', 'data-aid': str(m.attrs['aid']), 'data-sid': str(m.attrs['sid']) }, 0],
  },
  /** words linked to words of the text beside: all that bear the same `g` */
  wl: {
    excludes: '',
    inclusive: false,
    attrs: { g: { default: '' } },
    parseDOM: [{ tag: 'span.wwl', getAttrs: (el) => ({ g: el.dataset['g'] || '' }) }],
    toDOM: (m): DOMOutputSpec => ['span', { class: 'wwl', 'data-g': str(m.attrs['g']) }, 0],
  },
};

export const schema = new Schema({ nodes, marks });

/** the document's stream nodes, each with the place it begins at */
export function streams(doc: PMNode): { node: PMNode; pos: number; id: string; kind: StreamKind }[] {
  const out: { node: PMNode; pos: number; id: string; kind: StreamKind }[] = [];
  doc.forEach((node, pos) => {
    const k = str(node.attrs['kind']);
    out.push({ node, pos, id: str(node.attrs['id']), kind: k === 'notes' || k === 'dh' || k === 'par' || k === 'free' ? k : 'main' });
  });
  return out;
}

/** a short name that nothing else in the document bears */
export function newId(prefix: string): string {
  return prefix + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6);
}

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

/** An empty document of the editor: the main text alone. */
export function emptyDoc(): PMNode {
  return schema.node('doc', null, [schema.node('stream', { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, [schema.node('paragraph')])]);
}
