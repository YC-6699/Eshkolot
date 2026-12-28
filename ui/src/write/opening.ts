// A large opening word: the first word of a paragraph set in large letters, as high as a few lines, the text beside
// it. It is the paragraph's own (`open`: how many lines, 1 = large on its own line, 0 = none whatever its style says)
// or its style's: then the first paragraph after every heading has it by itself (`openAt` = 'all': every paragraph).
//
// It is drawn the same while the book is written and on its pages: the word is a float as high as its lines, its
// letters as large as makes their top meet the top of the first line's letters and their foot the foot of the last
// line's. That needs two numbers of the font (`glyph`), which the style sheet carries as variables.
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { StyleDef } from './app.ts';

export const OPEN_MAX = 6;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** How many lines high a paragraph's opening word is (0 = it has none); `prev` = the block before it in its text. */
export function openOf(node: PMNode, prev: PMNode | null, styles: Record<string, StyleDef>): number {
  if (node.type.name !== 'paragraph') return 0;
  const own: unknown = node.attrs['open'];
  if (typeof own === 'number') return Math.max(0, Math.min(OPEN_MAX, Math.round(own)));
  const s = styles[str(node.attrs['style']) || 'normal'];
  if (!s?.open) return 0;
  const head = !prev || prev.type.name === 'heading' || prev.type.name === 'divider' || (prev.type.name === 'paragraph' && prev.attrs['style'] === 'title');
  return s.openAt === 'all' || head ? Math.max(0, Math.min(OPEN_MAX, Math.round(s.open))) : 0;
}

// ---------------------------------------------------------------- the letters of a font

const known = new Map<string, string>();
/** the height of a font's letters and how far their line's middle is over their foot, both in em, as variables */
function measured(font: string): string {
  const cx = document.createElement('canvas').getContext('2d');
  if (!cx) return '';
  cx.font = `200px "${font}","Frank Ruehl CLM","Noto Serif Hebrew",serif`;
  const m = cx.measureText('ה');
  const h = m.actualBoundingBoxAscent / 200;
  const a = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 400;
  return h > 0.2 && h < 1.5 ? `--oh:${h.toFixed(3)};--oa:${a.toFixed(3)}` : '';
}
const clean = (font: string): string => font.replace(/["\\;{}<>]/g, '');
export function glyph(font: string): string {
  const f = clean(font);
  const have = known.get(f);
  if (have !== undefined) return have;
  const now = measured(f);
  if (document.fonts.check(`20px "${f}"`, 'אבה')) known.set(f, now);
  return now;
}
/** Waits for the fonts, so what is measured from now on is theirs → whether any of them had not been measured. */
export async function glyphsReady(fonts: string[]): Promise<boolean> {
  let any = false;
  for (const font of new Set(fonts.map(clean).filter(Boolean))) {
    if (known.has(font)) continue;
    await document.fonts.load(`20px "${font}"`, 'אבה').catch(() => []);
    known.set(font, measured(font));
    any = true;
  }
  return any;
}

/** The styles of an opening word, on the screen and on the pages; `font` = the font of the text. */
export function openCss(root: string, font: string): string {
  return `@property --ol{syntax:"<length>";inherits:true;initial-value:0px}
@property --oe{syntax:"<length>";inherits:true;initial-value:0px}
${root}{${glyph(font)}}
${root} p.wop{display:flow-root;text-indent:0!important;--ol:1lh;--oe:1em}
${root} .wopen.wlast{margin-left:.12em}
${root} .wopen{float:right;position:relative;top:calc((var(--on) - 1)*var(--ol)*(.5 - var(--oa,.3)/var(--oh,.6)));font-size:calc(var(--oe) + (var(--on) - 1)*var(--ol)/var(--oh,.6));line-height:calc(var(--on)*var(--ol) - 1px);text-indent:0;white-space:nowrap}
${root} .wopen.wdeep{padding-bottom:var(--ol)}
${root} .wopsp{font-size:0}
${root} .wopen.wraise{float:none;top:0;margin:0;font-size:calc(var(--oe)*1.7);line-height:1}
`;
}
/** what goes under the line: the letters that do, the niqqud and the cantillation marks under a letter */
const DEEP = /[קךןףץ\u0591\u0596\u059B\u05A2-\u05A7\u05AA\u05AD\u05B0-\u05B8\u05BB\u05BD\u05C5\u05C7gjpqy]/;
/** Whether a word of so many lines hangs into the line under it, which then stays beside it too. */
export const openDeep = (lines: number, word: string): boolean => lines > 2 && DEEP.test(word);
/** what the word itself is given */
export const openAttrs = (lines: number, font: string, last: boolean, deep: boolean): { class: string; style: string } => ({ class: 'wopen' + (lines === 1 ? ' wraise' : '') + (last ? ' wlast' : '') + (deep ? ' wdeep' : ''), style: `--on:${lines}${font ? ';' + glyph(font) : ''}` });
const fontOf = (marks: readonly Mark[]): string => str(marks.find((m) => m.type.name === 'font')?.attrs['f']);

/** The first word of a paragraph, piece by piece as its letters are marked: [from, to) inside the paragraph, and the piece's font. */
export function openWord(node: PMNode): { from: number; to: number; font: string }[] {
  const out: { from: number; to: number; font: string }[] = [];
  let done = false;
  node.forEach((k, off) => {
    if (done) return;
    if (!k.isText) {
      done = out.length > 0;
      return;
    }
    const text = k.text ?? '';
    const lead = out.length ? 0 : text.length - text.trimStart().length;
    if (lead === text.length) return;
    const end = text.slice(lead).search(/\s/);
    if (end !== 0) out.push({ from: off + lead, to: off + (end < 0 ? text.length : lead + end), font: fontOf(k.marks) });
    done = end >= 0;
  });
  return out;
}

// ---------------------------------------------------------------- while it is written

let styles: Record<string, StyleDef> = {};
export const openKey = new PluginKey<DecorationSet>('open');
/** the document's styles as they are now (a change of them is told with the meta `openKey`) */
export const openStyles = (s: Record<string, StyleDef>): void => {
  styles = s;
};

function drawn(doc: PMNode): Decoration[] {
  const out: Decoration[] = [];
  doc.forEach((stream, at) => {
    if (stream.attrs['kind'] === 'notes' || stream.attrs['kind'] === 'dh') return;
    let prev: PMNode | null = null;
    stream.forEach((b, off) => {
      const n = openOf(b, prev, styles);
      prev = b;
      if (!n) return;
      const pos = at + 1 + off;
      const word = openWord(b);
      if (!word.length) return;
      out.push(Decoration.node(pos, pos + b.nodeSize, { class: 'wop' }));
      const first = word[0]?.from ?? 0;
      const end = word[word.length - 1]?.to ?? 0;
      const deep = openDeep(n, b.textBetween(first, end));
      word.forEach((w, i) => out.push(Decoration.inline(pos + 1 + w.from, pos + 1 + w.to, openAttrs(n, w.font, i === word.length - 1, deep), { inclusiveEnd: true, n: deep ? -n : n, f: w.font })));
      // the space after a word that stands beside the lines would open the first of them; while nothing is written
      // after it yet it stays as it is, as the caret stands there
      if (n > 1 && b.content.size > end + 1 && /^\s$/.test(b.textBetween(end, end + 1))) out.push(Decoration.inline(pos + 1 + end, pos + 2 + end, { class: 'wopsp' }));
    });
  });
  return out;
}
const sign = (d: Decoration): string => `${d.from},${d.to},${String(d.spec['n'] ?? '')},${String(d.spec['f'] ?? '')}`;
/** Making a set anew is slow in a long book (see links.ts), so one that a change only moved is moved. */
function next(tr: Transaction, old: DecorationSet): DecorationSet {
  if (!tr.docChanged && tr.getMeta(openKey) === undefined) return old;
  const list = drawn(tr.doc);
  if (!list.length) return DecorationSet.empty;
  if (tr.getMeta(openKey) === undefined) {
    const moved = old.map(tr.mapping, tr.doc);
    const have = moved.find();
    if (have.length === list.length) {
      const want = new Set(list.map(sign));
      if (have.every((d) => want.has(sign(d)))) return moved;
    }
  }
  return DecorationSet.create(tr.doc, list);
}
export const openPlugin = new Plugin<DecorationSet>({
  key: openKey,
  state: { init: (_c, state) => DecorationSet.create(state.doc, drawn(state.doc)), apply: next },
  props: {
    decorations(state) {
      return openKey.getState(state);
    },
  },
});
