// What the parts of the editor share: the open document and what is kept with it beside its text.
import type { EditorView } from 'prosemirror-view';
import type { Layout, ViewConf } from './layout.ts';
import { glyph } from './opening.ts';
import type { PageConf } from './setter.ts';
import { alignCss } from './schema.ts';

/** how a kind of paragraph looks (a style, as a word processor calls it); what is not said is the usual */
export interface StyleDef {
  name: string;
  font?: string;
  /** points */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: string;
  /** space before and after, in lines of the text */
  before?: number;
  after?: number;
  /** the first line's indent, em */
  first?: number;
  /** the height of a line (1.2 … 2.5) */
  line?: number;
  /** a large opening word: how many lines high (opening.ts); and which paragraphs have it: the first after a heading, or all */
  open?: number;
  openAt?: string;
  /** the group it is listed in, in the styles pane (not set: by its kind) */
  group?: string;
}
/** the styles every document has; a document may change them and add its own (`c-…`) */
export const BUILTIN: Record<string, StyleDef> = {
  normal: { name: 'רגיל' },
  h1: { name: 'כותרת 1' },
  h2: { name: 'כותרת 2' },
  h3: { name: 'כותרת 3' },
  h4: { name: 'כותרת 4' },
  quote: { name: 'ציטוט' },
  small: { name: 'טקסט קטן' },
  title: { name: 'שם החיבור' },
  center: { name: 'שורה ממורכזת' },
};
export const styleName = (styles: Record<string, StyleDef>, id: string): string => styles[id]?.name ?? BUILTIN[id]?.name ?? id;
export const styleIds = (styles: Record<string, StyleDef>): string[] => [...Object.keys(BUILTIN), ...Object.keys(styles).filter((k) => !(k in BUILTIN))];

const safe = (v: string): string => v.replace(/["\\;{}<>]/g, '');
/** the style sheet of a document's styles; `root` = the selector the text lives under */
export function stylesCss(styles: Record<string, StyleDef>, root: string): string {
  let css = '';
  for (const [id, s] of Object.entries(styles)) {
    const sel = id === 'normal' ? `${root} p` : /^h[1-4]$/.test(id) ? `${root} ${id}` : `${root} p.st-${safe(id)}`;
    const d: string[] = [];
    if (s.font) d.push(`font-family:"${safe(s.font)}",var(--wfont)`, glyph(s.font));
    if (s.size) d.push(`font-size:${Math.max(6, Math.min(96, s.size))}pt`);
    if (s.bold !== undefined) d.push(`font-weight:${s.bold ? 700 : 400}`);
    if (s.italic !== undefined) d.push(`font-style:${s.italic ? 'italic' : 'normal'}`);
    if (s.color && /^#[0-9a-f]{3,8}$/i.test(s.color)) d.push(`color:${s.color}`);
    if (s.align) d.push(alignCss(s.align));
    if (s.before !== undefined) d.push(`margin-top:${Math.max(0, Math.min(6, s.before))}em`);
    if (s.after !== undefined) d.push(`margin-bottom:${Math.max(0, Math.min(6, s.after))}em`);
    if (s.first !== undefined) d.push(`text-indent:${Math.max(0, Math.min(6, s.first))}em`);
    if (s.line) d.push(`line-height:${Math.max(1, Math.min(3, s.line))}`);
    if (d.length) css += `${sel}{${d.join(';')}}`;
    // an item of a list and a cell are no paragraphs whose last line is set in the middle
    if (id === 'normal' && (s.align === 'last' || s.align === 'full')) css += `${root} li p,${root} td p,${root} th p{text-align-last:auto}`;
  }
  return css;
}

export interface App {
  view: EditorView;
  layout: Layout;
  info: Engine.MineDocInfo;
  styles: Record<string, StyleDef>;
  conf: ViewConf;
  /** how the document is set on pages */
  page: PageConf;
  look: WriteLook;
  fonts: string[];
  /** the computer's fonts are in the list (reading them all may take a while) */
  fontsIn: boolean;
  /** tying words of the main text to words of the text beside it: the mode is on */
  linking: boolean;
  /** something that is kept with the document changed: it is saved soon */
  touch(): void;
  flush(): Promise<void>;
  /** draws the styles anew after one changed */
  restyle(): void;
  /** the bar follows the cursor */
  redraw(): void;
  /** opens a pane of the right-hand bar (`style` = the font and paragraph panes act on that style) */
  pane(id: string, style?: string): void;
}
