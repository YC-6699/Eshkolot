// The head and the foot of the pages: three places above the text and three under it, each with what the user chose —
// the book's name, its author, the chapter, the section, from where to where the page goes, its number, words of his own —
// and the same on every page but for the sides: what stands at the outer edge of a right page stands at the outer edge
// of a left one.
//
// This file is loaded by the reader too, through setter.ts: nothing of the editor is imported here.

export type HeadWhat = '' | 'title' | 'author' | 'chap' | 'sec' | 'range' | 'num' | 'text';
export interface HeadField {
  k: HeadWhat;
  /** the user's own words (`text`) */
  t?: string;
}
/** [at the binding, in the middle, at the outer edge] */
export type HeadRow = [HeadField, HeadField, HeadField];
export interface HeadConf {
  head: HeadRow;
  foot: HeadRow;
  font: string;
  /** percent of the main text's letters */
  size: number;
  bold: boolean;
  /** a line under the head, and over the foot */
  line: 'none' | 'thin' | 'double';
  fline: 'none' | 'thin' | 'double';
  /** from the head to the text, mm */
  gap: number;
  /** the head stands also on the page of the book's name, and on a page that a chapter opens */
  onTitle: boolean;
  onOpen: boolean;
  /** a page in whose middle a chapter begins: the chapter it opens with, or both */
  chap: 'first' | 'both';
  /** the number of the first page, and the page from which numbers are written */
  start: number;
  from: number;
}
export const HEAD_WHAT: [HeadWhat, string][] = [
  ['', 'ריק'],
  ['title', 'שם הספר'],
  ['author', 'שם המחבר'],
  ['chap', 'שם הפרק'],
  ['sec', 'כותרת המשנה'],
  ['range', 'מ... עד... של העמוד'],
  ['num', 'מספר העמוד'],
  ['text', 'מילים שלי'],
];
const f = (k: HeadWhat): HeadField => ({ k });
export const headDefaults = (): HeadConf => ({ head: [f('title'), f(''), f('chap')], foot: [f(''), f('num'), f('')], font: '', size: 74, bold: false, line: 'thin', fline: 'none', gap: 4, onTitle: false, onOpen: true, chap: 'first', start: 1, from: 1 });
/** arrangements that are ready, each a click */
export const HEAD_READY: { id: string; name: string; c: Partial<HeadConf> }[] = [
  { id: 'plain', name: 'רגילה', c: { head: [f('title'), f(''), f('chap')], foot: [f(''), f('num'), f('')], line: 'thin' } },
  { id: 'classic', name: 'ספר קודש', c: { head: [f('chap'), f('title'), f('num')], foot: [f(''), f(''), f('')], line: 'none', bold: true, size: 90 } },
  { id: 'ruled', name: 'עם קו כפול', c: { head: [f('sec'), f('chap'), f('num')], foot: [f(''), f(''), f('')], line: 'double', bold: true, size: 85 } },
  { id: 'range', name: 'מ... עד...', c: { head: [f('num'), f('chap'), f('range')], foot: [f(''), f(''), f('')], line: 'thin' } },
  { id: 'num', name: 'רק מספר למטה', c: { head: [f(''), f(''), f('')], foot: [f(''), f('num'), f('')], line: 'none' } },
  { id: 'outer', name: 'מספר בפינה', c: { head: [f(''), f('title'), f('')], foot: [f(''), f(''), f('num')], line: 'none' } },
];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const field = (v: unknown, d: HeadField): HeadField => {
  if (!isObj(v)) return d;
  const k = HEAD_WHAT.find(([x]) => x === v['k'])?.[0];
  if (k === undefined) return d;
  return k === 'text' ? { k, t: typeof v['t'] === 'string' ? v['t'].slice(0, 200) : '' } : { k };
};
const row = (v: unknown, d: HeadRow): HeadRow => (Array.isArray(v) ? [field(v[0], d[0]), field(v[1], d[1]), field(v[2], d[2])] : d);
const num = (v: unknown, d: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d);
const ruled = (v: unknown, d: 'none' | 'thin' | 'double'): 'none' | 'thin' | 'double' => (v === 'none' || v === 'thin' || v === 'double' ? v : d);
export function headConf(v: unknown): HeadConf {
  const d = headDefaults();
  if (!isObj(v)) return d;
  return {
    head: row(v['head'], d.head),
    foot: row(v['foot'], d.foot),
    font: typeof v['font'] === 'string' ? v['font'].replace(/["\\;{}<>]/g, '') : d.font,
    size: num(v['size'], d.size, 40, 160),
    bold: v['bold'] === true,
    line: ruled(v['line'], d.line),
    fline: ruled(v['fline'], d.fline),
    gap: num(v['gap'], d.gap, 0, 20),
    onTitle: v['onTitle'] === true,
    onOpen: v['onOpen'] !== false,
    chap: v['chap'] === 'both' ? 'both' : 'first',
    start: Math.round(num(v['start'], d.start, 1, 9999)),
    from: Math.round(num(v['from'], d.from, 1, 999)),
  };
}

/** what a page knows of itself */
export interface PageFacts {
  title: string;
  author: string;
  /** the chapters and the sections of the page: the one it opens in, and those that begin on it */
  chaps: string[];
  secs: string[];
  /** the page is opened by a chapter's heading / holds the book's name */
  opens: boolean;
  titled: boolean;
  num: string;
}
/** The name of a heading: its short name when it has one, and never the marks of the notes on it. */
export function headingName(h: HTMLElement): string {
  return h.dataset['short'] || headingText(h);
}
export function headingText(h: HTMLElement): string {
  const c = h.cloneNode(true) as HTMLElement;
  c.querySelectorAll('.pfn,.psh,.pbm').forEach((x) => x.remove());
  c.querySelectorAll('br').forEach((x) => x.replaceWith(' '));
  return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
}
function said(fd: HeadField, p: PageFacts, c: HeadConf): string {
  const span = (l: string[]): string => {
    const a = l[0] ?? '';
    const z = l[l.length - 1] ?? '';
    return a && z && a !== z ? `${a} - ${z}` : a || z;
  };
  switch (fd.k) {
    case 'title':
      return p.title;
    case 'author':
      return p.author;
    // a page that a chapter opens has its name in front of it already
    case 'chap':
      return p.opens && c.chap !== 'both' ? '' : c.chap === 'both' ? span(p.chaps) : (p.chaps[0] ?? '');
    case 'sec':
      return p.secs[0] ?? '';
    case 'range':
      return span(p.secs.length ? p.secs : p.chaps);
    case 'num':
      return p.num;
    case 'text':
      return fd.t ?? '';
    default:
      return '';
  }
}
/** Writes the head and the foot of a page; `inRight` = the page is bound at its right side. */
export function headWrite(head: HTMLElement, foot: HTMLElement, c: HeadConf, p: PageFacts, inRight: boolean, on: boolean): void {
  const put = (box: HTMLElement, r: HeadRow): boolean => {
    const [a, m, z] = inRight ? r : [r[2], r[1], r[0]];
    let any = false;
    const line = box.firstElementChild ?? box;
    line.classList.toggle('two', !said(m, p, c));
    line.replaceChildren(
      ...[a, m, z].map((x) => {
        const s = document.createElement('span');
        s.textContent = said(x, p, c);
        s.dataset['k'] = x.k;
        any ||= !!s.textContent;
        return s;
      }),
    );
    return any;
  };
  const show = on && !(p.titled && !c.onTitle) && !(p.opens && !c.onOpen);
  if (!show || !put(head, c.head)) {
    head.firstElementChild?.replaceChildren();
    head.classList.add('off');
  }
  if (!put(foot, c.foot)) foot.classList.add('off');
}
