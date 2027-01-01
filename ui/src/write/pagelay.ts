// The layouts of the pages: which kinds there are, which places each has, and which text of the document stands where.
//
// A layout never touches the text: it only says, for every text beside the main one, the place it stands at and how it
// looks there. What the user chose is kept with the document for each layout apart (`PageConf.lays`), so going from one
// to another and back loses nothing; a text he never placed gets its place by its kind (`usual`), and a text with no
// place is always told of, never dropped silently.
//
// This file and what it imports are loaded by the reader too, through setter.ts: nothing of the editor is imported here.

export type LayId = 'one' | 'notes' | 'sides' | 'knee' | 'gemara' | 'mikraot' | 'face';
/** where a text stands: under the main text (`foot`), at its side by the binding or by the outer edge, beside it at the
 *  top (`tr`), in a window under it (`win`; `winl` on the page facing), on the page facing (`left`), in the margins,
 *  paragraph against paragraph (`beside`), after the text (`end`), or nowhere */
export type At = 'foot' | 'in' | 'out' | 'tr' | 'win' | 'winl' | 'left' | 'mrgi' | 'mrgo' | 'beside' | 'end' | 'none';
export type TextKind = 'dh' | 'notes' | 'par' | 'free';
export type NameAt = 'page' | 'chap' | 'none';
export type RuleKind = 'none' | 'short' | 'thin' | 'double';

/** what the user chose for one text in one layout; what is not there is as usual */
export interface PlaceConf {
  sid: string;
  at: At;
  font?: string;
  /** points */
  size?: number;
  /** the width of its column, percent of the page's text */
  w?: number;
  cols?: number;
  name?: NameAt;
  line?: RuleKind;
  /** its passages go on one after another in the same line */
  run?: boolean;
  /** the first word of every passage is two lines high */
  big?: boolean;
  /** a parallel text: every line of the main one against its own words, not only paragraph against paragraph */
  by?: 'line';
}
export interface LayConf {
  places?: PlaceConf[];
  /** how many lines the two commentaries open with above the main text */
  rows?: number;
  /** how small the main text may get for the commentaries' sake, percent of what a page could hold of it */
  keep?: number;
  /** on two pages that face each other (two texts face to face: unless it says not) */
  spread?: boolean;
  /** the last line of a commentary's passage stands in the middle */
  mid?: boolean;
  /** the main text's name over it */
  main?: NameAt;
}
/** a text of the document, as the layouts know it */
export interface TextInfo {
  sid: string;
  name: string;
  kind: TextKind;
  /** the text itself says that it goes after the chapter or the book */
  end?: boolean;
  /** its name stands over it also when it is the only one */
  named?: boolean;
  font?: string;
  /** percent of the usual size */
  pct?: number;
  /** how many letters it has: two pages that face each other are shared between the texts by it */
  len?: number;
}
/** a text at its place, with everything said */
export interface Placed {
  sid: string;
  name: string;
  kind: TextKind;
  at: At;
  font: string;
  size: number;
  w: number;
  cols: number;
  nameAt: NameAt;
  line: RuleKind;
  run: boolean;
  big: boolean;
  by: 'line' | 'par';
}
export interface PlaceDef {
  at: At;
  name: string;
  /** several texts may stand there */
  many?: boolean;
  /** its width is the user's */
  w?: number;
}
export interface LayDef {
  id: LayId;
  name: string;
  about: string;
  places: PlaceDef[];
  keep: number;
}

const FOOT: PlaceDef = { at: 'foot', name: 'מתחת לטקסט', many: true };
const MARGINS: PlaceDef[] = [
  { at: 'mrgi', name: 'בשוליים שבצד הכריכה', many: true, w: 13 },
  { at: 'mrgo', name: 'בשוליים החיצוניים', many: true, w: 13 },
];
export const LAYS: LayDef[] = [
  { id: 'one', name: 'טקסט אחד', about: 'רק הטקסט הראשי, בטור אחד או בשניים.', places: [], keep: 100 },
  { id: 'notes', name: 'טקסטים זה מתחת לזה', about: 'הטקסט הראשי, ומתחתיו ההערות והפירושים שעל אותו עמוד, כל טקסט לבדו.', places: [FOOT, { at: 'beside', name: 'לצד הטקסט, פסקה מול פסקה', many: true }], keep: 100 },
  {
    id: 'sides',
    name: 'פירושים בצדדים',
    about: 'הטקסט הראשי באמצע, ופירוש בטור משלו בכל צד. ההערות למטה.',
    places: [{ at: 'in', name: 'בצד הכריכה', many: true, w: 25 }, { at: 'out', name: 'בצד החיצוני', many: true, w: 25 }, FOOT, ...MARGINS],
    keep: 80,
  },
  {
    id: 'knee',
    name: 'טקסט ומתחתיו שניים צמודים',
    about: 'הטקסט הראשי למעלה, ומתחתיו שני טקסטים זה לצד זה. כשאחד נגמר, השני מתרחב מתחתיו.',
    places: [{ at: 'in', name: 'למטה, בצד הכריכה', many: true }, { at: 'out', name: 'למטה, בצד החיצוני', many: true }, FOOT, ...MARGINS],
    keep: 60,
  },
  {
    id: 'gemara',
    name: 'צורת הדף',
    about: 'הטקסט הראשי באמצע, ושני פירושים מקיפים אותו כמו בדף גמרא. מי שנגמר מפנה את מקומו לאחרים.',
    places: [{ at: 'in', name: 'סביב הטקסט, בצד הכריכה', many: true, w: 27 }, { at: 'out', name: 'סביב הטקסט, בצד החיצוני', many: true, w: 27 }, FOOT, ...MARGINS],
    keep: 60,
  },
  {
    id: 'mikraot',
    name: 'מקראות גדולות',
    about: 'הטקסט ותרגומו למעלה, ומתחתם המפרשים בחלונות, שניים בכל שורה.',
    places: [{ at: 'tr', name: 'לצד הטקסט, למעלה', many: true, w: 38 }, { at: 'win', name: 'בחלון מתחת לטקסט', many: true }, { at: 'winl', name: 'בחלון, בעמוד שממול', many: true }, FOOT, ...MARGINS],
    keep: 60,
  },
  { id: 'face', name: 'זה מול זה', about: 'מקור ותרגום: הטקסט הראשי, וטקסט אחר מולו, בשני טורים באותו עמוד או בשני עמודים שזה מול זה.', places: [{ at: 'left', name: 'בעמוד שממול', many: true }, FOOT], keep: 90 },
];
export const layDef = (id: LayId): LayDef => LAYS.find((l) => l.id === id) ?? (LAYS[1] as LayDef);
export const isLay = (v: unknown): v is LayId => LAYS.some((l) => l.id === v);
/** the layout stands on two pages that face each other */
export const isSpread = (id: LayId, c: LayConf | undefined): boolean => (id === 'face' ? c?.spread !== false : id === 'mikraot' && c?.spread === true);
/** the places a layout has as it is set now */
export const placesIn = (id: LayId, c: LayConf | undefined): PlaceDef[] =>
  layDef(id)
    .places.filter((p) => (isSpread(id, c) ? !p.at.startsWith('mrg') : p.at !== 'winl'))
    .map((p) => (p.at === 'left' && !isSpread(id, c) ? { ...p, name: 'לצד הטקסט', w: 48 } : p));
/** a text that stands against the main one at such a place may stand line against line */
export const byLines = (kind: TextKind, at: At): boolean => kind === 'par' && (at === 'beside' || at === 'left' || at === 'tr');

/** Is there a line that parts this text from what is beside it or over it: `over` it, at its `side`, or none that can be?
 * (The commentaries around the main text in צורת הדף, a text on a page of its own and the first one in a margin have none.) */
export function lineAt(id: LayId, c: LayConf | undefined, all: Placed[], p: Placed): 'over' | 'side' | null {
  if (p.at === 'foot' || p.at === 'win' || p.at === 'winl') return 'over';
  if (p.at === 'mrgi' || p.at === 'mrgo') return all.find((x) => x.at === p.at) === p ? null : 'over';
  if (p.at === 'in' || p.at === 'out') return id === 'knee' ? 'over' : id === 'sides' ? 'side' : null;
  return (p.at === 'tr' || p.at === 'left') && !isSpread(id, c) ? 'side' : null;
}
/** the line a text has where it stands, when the user said nothing of it */
export const usualLine = (id: LayId, at: At, kind: string): RuleKind =>
  at === 'foot' ? (kind === 'notes' ? 'short' : 'thin') : at === 'win' || at === 'winl' || (id === 'knee' && (at === 'in' || at === 'out')) ? 'thin' : 'none';

/** the texts that a layout has no use for can only stand after the main text, or nowhere */
export function mayStand(id: LayId, c: LayConf | undefined, t: TextInfo, at: At): boolean {
  if (at === 'none') return true;
  if (at === 'end') return t.kind === 'free' || t.kind === 'notes';
  if (t.kind === 'free') return false;
  if (at === 'beside') return id === 'notes' && t.kind === 'par';
  if (id === 'notes' && t.kind === 'par') return false;
  return placesIn(id, c).some((p) => p.at === at);
}
/** how many of the first texts stand on the first of two pages, so that both are filled about alike: the text and its
    translation above them are nearly of one length, so it is the commentaries that are weighed */
function shared(len: number[]): number {
  const all = len.reduce((x, n) => x + n, 0);
  let best = Math.ceil(len.length / 2);
  let least = Infinity;
  let sum = 0;
  len.forEach((n, i) => {
    sum += n;
    const gap = Math.abs(all - 2 * sum);
    if (gap < least) {
      least = gap;
      best = i + 1;
    }
  });
  return best;
}
/** where the texts stand when the user said nothing: by their kinds and their order */
function usual(id: LayId, c: LayConf | undefined, texts: TextInfo[]): Map<string, At> {
  const out = new Map<string, At>();
  const said = texts.filter((t) => t.kind === 'dh' || t.kind === 'par');
  for (const t of texts) {
    if (t.kind === 'free') out.set(t.sid, 'end');
    else if (id === 'one') out.set(t.sid, 'none');
    else if (t.kind === 'notes') out.set(t.sid, t.end ? 'end' : 'foot');
  }
  if (id === 'one') return out;
  if (id === 'notes') for (const t of said) out.set(t.sid, t.kind === 'par' ? 'beside' : 'foot');
  else if (id === 'face') {
    const first = said.find((t) => t.kind === 'par') ?? said[0];
    for (const t of said) out.set(t.sid, t === first || t.kind === 'par' ? 'left' : 'foot');
  } else if (id === 'mikraot') {
    const tr = said.find((t) => t.kind === 'par');
    const wins = said.filter((t) => t !== tr);
    if (tr) out.set(tr.sid, 'tr');
    // on two pages: the first commentaries under the text itself, the others under its translation
    const here = isSpread(id, c) ? shared(wins.map((t) => t.len ?? 0)) : wins.length;
    wins.forEach((t, n) => out.set(t.sid, n < here ? 'win' : 'winl'));
  } else said.forEach((t, n) => out.set(t.sid, n === 0 ? 'in' : n === 1 ? 'out' : 'foot'));
  // with no commentary at all it is the notes that stand around the text
  if (!said.length && id !== 'notes' && id !== 'face') {
    const spots: At[] = id === 'mikraot' ? ['win', 'win', 'win', 'win'] : ['in', 'out'];
    texts.filter((t) => t.kind === 'notes' && !t.end).forEach((t, n) => out.set(t.sid, spots[n] ?? 'foot'));
  }
  return out;
}

/** Every text of the document at its place in a layout. */
export function placesOf(id: LayId, conf: { nsize: number; size: number; cols: number }, c: LayConf | undefined, texts: TextInfo[]): Placed[] {
  const by = usual(id, c, texts);
  const saved = (c?.places ?? []).filter((p) => texts.some((t) => t.sid === p.sid));
  // the user's own order first
  const order = [...saved.map((p) => p.sid), ...texts.map((t) => t.sid)].filter((s, n, a) => a.indexOf(s) === n);
  const feet = texts.filter((t) => {
    const s = saved.find((p) => p.sid === t.sid);
    return (s && mayStand(id, c, t, s.at) ? s.at : by.get(t.sid)) === 'foot';
  }).length;
  const out: Placed[] = [];
  // the texts that stand in one row with the main one go line against line together
  const rows = saved.some((p) => p.by === 'line' && p.at === 'beside');
  // a text the user never moved keeps its place among the others; one he did is where he put it
  const list = saved.length ? order : texts.map((t) => t.sid);
  for (const sid of list) {
    const t = texts.find((x) => x.sid === sid);
    if (!t) continue;
    const s = saved.find((p) => p.sid === sid);
    const at = s && mayStand(id, c, t, s.at) ? s.at : (by.get(sid) ?? 'none');
    const def = placesIn(id, c).find((p) => p.at === at);
    const margin = at === 'mrgi' || at === 'mrgo';
    const base = margin ? conf.nsize * 0.78 : at === 'end' ? conf.size : at === 'tr' || at === 'left' || at === 'beside' ? (t.kind === 'par' ? conf.size * (at === 'tr' ? 0.92 : 1) : conf.nsize) : conf.nsize;
    const around = id === 'gemara' && (at === 'in' || at === 'out');
    const big = s?.big ?? false;
    out.push({
      sid,
      name: t.name,
      kind: t.kind,
      at,
      font: s?.font || t.font || '',
      size: s?.size ?? Math.round(base * (t.pct && t.pct > 0 ? t.pct / 100 : 1) * 100) / 100,
      w: s?.w ?? def?.w ?? 0,
      // (beside the main text on its own page a text is one column, line beside line)
      cols: at === 'left' && !isSpread(id, c) ? 1 : (s?.cols ?? (at === 'foot' ? conf.cols : 1)),
      nameAt: s?.name ?? (at === 'foot' ? (feet > 1 || t.named ? 'page' : 'none') : around || at === 'left' || at === 'tr' ? 'none' : 'page'),
      line: s?.line ?? usualLine(id, at, t.kind),
      // a large word opens a paragraph
      run: !big && (s?.run ?? (around || (id === 'knee' && (at === 'in' || at === 'out')) || at === 'win' || at === 'winl')),
      big,
      by: byLines(t.kind, at) && (at === 'beside' ? rows : s?.by === 'line') ? 'line' : 'par',
    });
  }
  return out;
}

// ---------------------------------------------------------------- what was kept with a document, read leniently

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numIn = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : undefined);
const ATS: At[] = ['foot', 'in', 'out', 'tr', 'win', 'winl', 'left', 'mrgi', 'mrgo', 'beside', 'end', 'none'];
const nameAt = (v: unknown): NameAt | undefined => (v === 'page' || v === 'chap' || v === 'none' ? v : undefined);

function placeConf(v: unknown): PlaceConf | null {
  if (!isObj(v) || typeof v['sid'] !== 'string') return null;
  const at = ATS.find((a) => a === v['at']);
  if (!at) return null;
  const p: PlaceConf = { sid: v['sid'], at };
  if (typeof v['font'] === 'string' && v['font']) p.font = v['font'].replace(/["\\;{}<>]/g, '');
  const size = numIn(v['size'], 4, 60);
  if (size !== undefined) p.size = size;
  const w = numIn(v['w'], 8, 60);
  if (w !== undefined) p.w = w;
  const cols = numIn(v['cols'], 1, 4);
  if (cols !== undefined) p.cols = Math.round(cols);
  const n = nameAt(v['name']);
  if (n) p.name = n;
  const line = (['none', 'short', 'thin', 'double'] as const).find((l) => l === v['line']);
  if (line) p.line = line;
  if (typeof v['run'] === 'boolean') p.run = v['run'];
  if (typeof v['big'] === 'boolean') p.big = v['big'];
  if (v['by'] === 'line') p.by = 'line';
  return p;
}
export function layConf(v: unknown): LayConf {
  const out: LayConf = {};
  if (!isObj(v)) return out;
  if (Array.isArray(v['places'])) out.places = v['places'].map(placeConf).filter((p): p is PlaceConf => !!p);
  const rows = numIn(v['rows'], 0, 12);
  if (rows !== undefined) out.rows = Math.round(rows);
  const keep = numIn(v['keep'], 20, 100);
  if (keep !== undefined) out.keep = Math.round(keep);
  if (typeof v['spread'] === 'boolean') out.spread = v['spread'];
  if (typeof v['mid'] === 'boolean') out.mid = v['mid'];
  const m = nameAt(v['main']);
  if (m) out.main = m;
  return out;
}
export function laysConf(v: unknown): Partial<Record<LayId, LayConf>> {
  const out: Partial<Record<LayId, LayConf>> = {};
  if (isObj(v)) for (const l of LAYS) if (isObj(v[l.id])) out[l.id] = layConf(v[l.id]);
  return out;
}
/** What the user decided at one place of a source and its translation, by the id of the paragraph (the whole of it stands
    paragraph against paragraph, or is left as it is) or by the id and the word a line begins at, "id:12" (the line goes
    together with the next one, or is left as it is). */
export type SpotSay = 'ok' | 'par' | 'join';
export function spotsConf(v: unknown): Record<string, SpotSay> {
  const out: Record<string, SpotSay> = {};
  if (isObj(v)) for (const [k, s] of Object.entries(v)) if (s === 'ok' || s === 'par' || s === 'join') out[k] = s;
  return out;
}
/** the chapters that have a layout of their own, by the ids of their headings */
export function partsConf(v: unknown): Record<string, LayId> {
  const out: Record<string, LayId> = {};
  if (isObj(v)) for (const [k, l] of Object.entries(v)) if (isLay(l)) out[k] = l;
  return out;
}
