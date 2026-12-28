// The look of a note's mark, for each text of notes apart: where it stands in the main text (`rm`) and at the
// head of its note (`nm`). One place says what the look is, for the editor, the pages and the styles pane alike.

export interface MarkLook {
  /** raised above the line; not said = as the place has it (raised in the text, on the line at the note's head) */
  up?: boolean;
  /** bold; not said = as the place has it */
  b?: boolean;
  /** its colour; not said = the text's own on the pages, the program's accent while writing */
  color?: string;
  /** its size, in percent of the letters around it; not said = as the place has it */
  size?: number;
  /** what stands around it: '' nothing, '()' , '[]', '.' a dot after it, ')' a bracket after it */
  wrap?: string;
}

export const WRAPS: [string, string][] = [
  ['', 'בלי'],
  ['()', '(א)'],
  ['[]', '[א]'],
  ['.', 'א.'],
  [')', 'א)'],
];
export const MARK_SIZES = [50, 60, 70, 80, 90, 100, 110, 120];

/** What a document keeps of a mark's look: a kept value of another kind is as if nothing was kept. */
export function markLook(v: unknown): MarkLook {
  const out: MarkLook = {};
  if (!v || typeof v !== 'object') return out;
  const o = v as Record<string, unknown>;
  if (typeof o['up'] === 'boolean') out.up = o['up'];
  if (typeof o['b'] === 'boolean') out.b = o['b'];
  if (typeof o['color'] === 'string' && /^#[0-9a-f]{3,8}$/i.test(o['color'])) out.color = o['color'];
  if (typeof o['size'] === 'number' && o['size'] >= 30 && o['size'] <= 200) out.size = Math.round(o['size']);
  if (typeof o['wrap'] === 'string' && WRAPS.some(([w]) => w === o['wrap'])) out.wrap = o['wrap'];
  return out;
}

/** The mark as it is written: its number or letter with what stands around it. */
export function markText(label: string, look: MarkLook): string {
  if (!label) return label;
  const w = look.wrap ?? '';
  if (w === '()') return '(' + label + ')';
  if (w === '[]') return '[' + label + ']';
  if (w === '.') return label + '.';
  if (w === ')') return label + ')';
  return label;
}

/** The mark in the text, as a style of its element; '' = nothing was chosen. */
export function refCss(look: MarkLook): string {
  const out: string[] = [];
  if (look.up === false) out.push('vertical-align:baseline', 'line-height:inherit', `font-size:${(look.size ?? 100) / 100}em`);
  else if (look.size) out.push(`font-size:${look.size / 100}em`);
  if (look.b !== undefined) out.push(`font-weight:${look.b ? 700 : 400}`);
  if (look.color) out.push(`color:${look.color}`);
  return out.join(';');
}

/** The mark at the head of its note, on the pages: a style of its element. */
export function headCss(look: MarkLook): string {
  const out: string[] = [];
  if (look.up) out.push('vertical-align:super', 'line-height:0', `font-size:${(look.size ?? 70) / 100}em`);
  else if (look.size) out.push(`font-size:${look.size / 100}em`);
  if (look.b !== undefined) out.push(`font-weight:${look.b ? 700 : 400}`);
  if (look.color) out.push(`color:${look.color}`);
  return out.join(';');
}

/** The same while writing, where the mark is drawn by the note's style: as variables of the note. */
export function headVars(look: MarkLook): string {
  const out: string[] = [];
  if (look.up) out.push('--nmt:-.35em', `--nms:${((look.size ?? 70) / 100) * 0.82}em`);
  else if (look.size) out.push(`--nms:${(look.size / 100) * 0.82}em`);
  if (look.b !== undefined) out.push(`--nmw:${look.b ? 700 : 400}`);
  if (look.color) out.push(`--nmc:${look.color}`);
  return out.join(';');
}

/** A few words that say the look, for a list. */
export function markSays(look: MarkLook, head: boolean): string {
  const out: string[] = [];
  const up = look.up ?? !head;
  out.push(up ? 'מוגבהת' : 'על השורה');
  if (look.b ?? head) out.push('מודגשת');
  if (look.size) out.push(look.size + '%');
  if (look.color) out.push('בצבע');
  const w = WRAPS.find(([x]) => x === (look.wrap ?? ''));
  if (w && w[0]) out.push(w[1]);
  return out.join(', ');
}
