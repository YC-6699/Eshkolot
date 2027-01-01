// The pane of the pages: which layout the book has, which text stands where in it and how it looks there, the page, its
// head and its foot, the numbers, and the chapters that have a layout of their own. It only changes what is kept with
// the document (`PageConf`); the pages beside it (pages.ts) are made anew at every change.
//
// A layout is chosen by its small drawing. Under it the chosen one is drawn large, with the names of the texts at their
// places: a name is dragged to another place, or clicked, and what it can be told is under the drawing.
import type { Node as PMNode } from 'prosemirror-model';
import { esc, icon } from './host.ts';
import { textsOf } from './pages.ts';
import { type At, type HeadConf, type HeadRow, type HeadWhat, HEAD_READY, HEAD_WHAT, LAYS, byLines, type LayConf, type LayId, PAPERS, type PageConf, type PlaceConf, type Placed, type TextInfo, isLay, isSpread, layDef, lineAt, mayStand, placesIn, placesOf, usualLine } from './setter.ts';
import { menu } from './ui.ts';
import { headings } from './views.ts';

export interface PagePaneOf {
  box: HTMLElement;
  conf: PageConf;
  /** "הספר" */
  what: string;
  /** HTML put after everything */
  /** what stands under the count of the pages, and what stands last */
  own: string;
  more: string;
  doc(): PMNode;
  fonts(): string[];
  /** what is kept with a heading itself: its short name, and the mark a layout of its own is kept by */
  setHead(pos: number, attrs: { short?: string }): void;
  headId(pos: number): string;
  change(edit: (c: PageConf) => void): void;
}

type Spot = At | 'main';
/** a rectangle of a drawing, percent of its page; `p` = the page facing */
interface Zone {
  at: Spot;
  x: number;
  y: number;
  w: number;
  h: number;
  p?: 1;
  /** only of the drawing: no names stand in it */
  deco?: boolean;
}
const SAY: Partial<Record<Spot, string>> = { main: 'הטקסט הראשי', in: 'בצד הכריכה', out: 'בצד החיצוני', foot: 'מתחת לטקסט', tr: 'לצד הטקסט', win: 'בחלונות', winl: 'בחלונות שממול', left: 'בעמוד שממול', beside: 'פסקה מול פסקה' };

/** Where everything stands on a page that is bound at its right. */
function zones(lay: LayId, c: LayConf | undefined, has: (at: At) => boolean): Zone[] {
  const z = (at: Spot, x: number, y: number, w: number, h: number, more: Partial<Zone> = {}): Zone => ({ at, x, y, w, h, ...more });
  switch (lay) {
    case 'one':
      return [z('main', 9, 10, 82, 80)];
    case 'notes':
      return has('beside') ? [z('main', 51, 10, 40, 48), z('beside', 9, 10, 40, 48), z('foot', 9, 63, 82, 27)] : [z('main', 9, 10, 82, 48), z('foot', 9, 63, 82, 27)];
    case 'sides': {
      const h = has('foot') ? 56 : 62;
      return [z('in', 72, 10, 19, h), z('main', 31, 10, 38, h), z('out', 9, 10, 19, h), z('foot', 9, 14 + h, 82, 76 - h)];
    }
    case 'knee': {
      const h = has('foot') ? 19 : 28;
      return [z('main', 9, 10, 82, 32), z('in', 51, 45, 40, h), z('out', 9, 45, 40, h), z('foot', 9, 48 + h, 82, 42 - h)];
    }
    case 'gemara': {
      const f = has('foot') ? 13 : 3;
      return [z('in', 51, 9, 40, 7, { deco: true }), z('out', 9, 9, 40, 7, { deco: true }), z('in', 70, 16, 21, 60 - f), z('main', 32, 20, 36, 56 - f), z('out', 9, 16, 21, 60 - f), z('foot', 9, 79 - f, 82, 11 + f)];
    }
    case 'mikraot':
      if (isSpread('mikraot', c)) return [z('main', 9, 10, 82, 26), z('win', 9, 40, 82, 34), z('foot', 9, 78, 82, 12), z('tr', 9, 10, 82, 26, { p: 1 }), z('winl', 9, 40, 82, 50, { p: 1 })];
      return [z('main', 45, 10, 46, 28), z('tr', 9, 10, 33, 28), z('win', 9, 41, 82, has('foot') ? 26 : 34), z('foot', 9, has('foot') ? 70 : 78, 82, has('foot') ? 20 : 12)];
    case 'face':
      if (!isSpread('face', c)) return [z('main', 51, 10, 40, 58), z('left', 9, 10, 40, 58), z('foot', 9, 72, 82, 18)];
      return [z('main', 9, 10, 82, 58), z('foot', 9, 72, 82, 18), z('left', 9, 10, 82, 80, { p: 1 })];
  }
}
/** A text of a small drawing: its lines from `y` down, one every `step`. Its last line is short, as a passage ends,
 * unless the text goes on (`on`); the drawing is in whole pixels of the screen, so the lines are sharp. */
function lines(cls: string, x: number, y: number, w: number, n: number, on = false): string {
  const step = cls === 'm' ? 4 : 3;
  let d = '';
  for (let k = 0; k < n; k++) {
    const len = k === n - 1 && !on ? Math.round(w * 0.6) : w;
    d += `M${x + w - len} ${y + k * step + (cls === 'm' ? 1 : 0.5)}h${len}`;
  }
  return `<path class="${cls}" d="${d}"/>`;
}
/** A layout as a small drawing. It is drawn by itself, not by the places of `zones`: in this size two texts are told
 * apart only when the space between them is much larger than that between the lines. */
export function sketch(lay: LayId, c?: LayConf): string {
  const two = isSpread(lay, c);
  const W = two ? 34 : 56;
  const H = two ? 48 : 76;
  const page = (x: number): string => `<rect class="pg" x="${x + 0.5}" y=".5" width="${W - 1}" height="${H - 1}" rx="2"/>`;
  const svg = (s: string): string => `<svg class="${two ? 'two' : ''}" viewBox="0 0 ${two ? W * 2 + 2 : W} ${H}" aria-hidden="true">${s}</svg>`;
  if (two) {
    // the page that is read first is at the right
    const R = W + 2;
    const pages = page(R) + page(0);
    if (lay === 'face') return svg(pages + lines('m', R + 5, 6, 24, 6) + lines('f', R + 5, 35, 24, 3) + lines('b', 5, 6, 24, 12));
    const wins = (x: number, y: number, n: number, right: string, left: string): string => lines(right, x + 14, y, 10, n) + lines(left, x, y, 10, n);
    return svg(pages + lines('m', R + 5, 6, 24, 4) + lines('b', 5, 6, 24, 5) + wins(R + 5, 26, 6, 'a', 'f') + wins(5, 26, 6, 'f', 'a'));
  }
  const draw: Record<LayId, () => string> = {
    one: () => lines('m', 6, 7, 44, 16),
    notes: () => lines('m', 6, 7, 44, 7) + lines('a', 6, 40, 44, 4) + lines('b', 6, 58, 44, 4),
    sides: () => lines('a', 40, 7, 10, 15) + lines('m', 21, 7, 14, 11) + lines('b', 6, 7, 10, 15) + lines('f', 6, 60, 44, 3),
    // the left one is the longer: it goes on under the other, a clear space below it
    knee: () => lines('m', 6, 7, 44, 6) + lines('a', 31, 36, 19, 6) + lines('b', 6, 36, 19, 8, true) + lines('b', 6, 60, 44, 4),
    // both open over the main text, go down at its sides and close under it
    gemara: () => lines('a', 31, 7, 19, 3, true) + lines('b', 6, 7, 19, 3, true) + lines('a', 41, 16, 9, 11, true) + lines('b', 6, 16, 9, 11, true) + lines('m', 20, 18, 16, 7) + lines('a', 31, 49, 19, 4) + lines('b', 6, 49, 19, 4) + lines('f', 6, 65, 44, 2),
    mikraot: () => lines('m', 27, 7, 23, 5) + lines('b', 6, 7, 15, 6) + lines('a', 31, 32, 19, 4) + lines('f', 6, 32, 19, 4) + lines('b', 31, 49, 19, 4) + lines('a', 6, 49, 19, 4) + lines('f', 6, 66, 44, 2),
    face: () => lines('m', 31, 7, 19, 5) + lines('b', 6, 7, 19, 6) + lines('m', 31, 34, 19, 5) + lines('b', 6, 34, 19, 6) + lines('f', 6, 61, 44, 3),
  };
  return svg(page(0) + draw[lay]());
}

/** which parts of the pane are open: kept while the window lives */
const open = new Set(['lay', 'where']);
/** pages shown two and two, as an open book: null = as the layout asks */
export const view2: { on: boolean | null } = { on: null };

export function pagePane(o: PagePaneOf): { update(): void } {
  const { box, conf } = o;
  /** the text whose settings are shown ('main' = the main one) */
  let sel = '';
  let dragged = '';
  const texts = (): TextInfo[] => textsOf(o.doc());
  const how = (): LayConf => conf.lays[conf.lay] ?? {};
  const placed = (): Placed[] => placesOf(conf.lay, conf, conf.lays[conf.lay], texts());

  /** changes what is kept of the layout of now */
  const setLay = (edit: (l: LayConf) => void): void =>
    o.change((c) => {
      const l: LayConf = { ...(c.lays[c.lay] ?? {}) };
      edit(l);
      c.lays = { ...c.lays, [c.lay]: l };
    });
  /** every text with its place said, as it is now, so that one that moves leaves the others where they are */
  const allPlaces = (l: LayConf): PlaceConf[] => placed().map((p) => ({ ...(l.places?.find((x) => x.sid === p.sid) ?? {}), sid: p.sid, at: p.at }));
  const setText = (sid: string, edit: (p: PlaceConf) => void): void =>
    setLay((l) => {
      const all = allPlaces(l);
      const p = all.find((x) => x.sid === sid);
      if (p) edit(p);
      l.places = all;
    });
  /** a text goes to a place, before another one or after all of those that stand there */
  const move = (sid: string, at: At, before = ''): void => {
    const t = texts().find((x) => x.sid === sid);
    if (!t || sid === before) return;
    setLay((l) => {
      const all = allPlaces(l);
      const k = all.findIndex((x) => x.sid === sid);
      const p = all[k];
      if (!p) return;
      all.splice(k, 1);
      p.at = at;
      const b = before ? all.findIndex((x) => x.sid === before) : -1;
      if (b >= 0) all.splice(b, 0, p);
      else all.push(p);
      l.places = all;
    });
  };

  // ---------------------------------------------------------------- the parts, as HTML
  const opt = (v: string, t: string, cur: string): string => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const lab = (t: string, tip: string, inner: string, cls = ''): string => `<label class="wfld${cls}"${tip ? ` title="${esc(t + '\n' + tip)}"` : ''}><span>${t}</span>${inner}</label>`;
  const num = (p: string, t: string, tip: string, v: number | undefined, min: number, max: number, step: number, hint = ''): string => lab(t, tip, `<input type="number" data-p="${p}" min="${min}" max="${max}" step="${step}" value="${v ?? ''}"${hint ? ` placeholder="${hint}"` : ''}>`);
  const pick = (p: string, t: string, tip: string, cur: string, list: [string, string][], cls = ''): string => lab(t, tip, `<select data-p="${p}">${list.map(([v, n]) => opt(v, n, cur)).join('')}</select>`, cls);
  const chk = (p: string, t: string, tip: string, on: boolean): string => `<label class="wchk" title="${esc(t + '\n' + tip)}"><input type="checkbox" data-p="${p}"${on ? ' checked' : ''}><span>${t}</span></label>`;
  const fontPick = (p: string, t: string, tip: string, cur: string, usual: string): string => {
    const list = cur && !o.fonts().includes(cur) ? [cur, ...o.fonts()] : o.fonts();
    return pick(p, t, tip, cur, [['', usual], ...list.map((f): [string, string] => [f, f])], ' wide');
  };
  const sec = (id: string, name: string, tip: string, inner: string): string => `<details class="wpgsec" data-sec="${id}"${open.has(id) ? ' open' : ''}><summary title="${esc(name + '\n' + tip)}">${name}</summary>${inner}</details>`;
  const COLS: [string, string][] = [
    ['1', 'טור אחד'],
    ['2', 'שני טורים'],
    ['3', 'שלושה טורים'],
  ];
  const NAMES: [string, string][] = [
    ['page', 'בכל עמוד'],
    ['chap', 'פעם אחת בכל פרק'],
    ['none', 'בלי שם'],
  ];

  const layHtml = (): string => `<div class="wlays">${LAYS.map((l) => `<button type="button" data-lay="${l.id}" class="${l.id === conf.lay ? 'on' : ''}" title="${esc(l.name + '\n' + l.about)}">${sketch(l.id, conf.lays[l.id])}<span>${esc(l.name)}</span></button>`).join('')}</div>`;

  const chip = (p: { sid: string; name: string }): string => `<button type="button" class="wchip${p.sid === sel ? ' on' : ''}" draggable="true" data-chip="${esc(p.sid)}" title="${esc(p.name)}\nגוררים את השם למקום אחר בציור, או לוחצים כדי לקבוע איך הטקסט ייראה כאן.">${esc(p.name)}</button>`;
  const drawing = (ps: Placed[]): string => {
    const two = isSpread(conf.lay, how());
    const zs = zones(conf.lay, how(), (at) => ps.some((p) => p.at === at));
    const names = ['mrgi', 'mrgo'].filter((m) => ps.some((p) => p.at === m));
    const one = (n: 0 | 1): string =>
      `<div class="wbigpg">${zs
        .filter((z) => (z.p ?? 0) === n)
        .map((z) => {
          const css = `right:${100 - z.x - z.w}%;top:${z.y}%;width:${z.w}%;height:${z.h}%`;
          if (z.deco) return `<i class="wzone deco" data-at="${z.at}" style="${css}"></i>`;
          if (z.at === 'main') return `<button type="button" class="wzone main${sel === 'main' ? ' on' : ''}" data-chip="main" style="${css}" title="הטקסט הראשי\nלחיצה מראה כאן את ההגדרות שלו בתבנית הזאת.">הטקסט הראשי</button>`;
          const here = ps.filter((p) => p.at === z.at);
          const say = z.at === 'left' && !two ? SAY.tr : SAY[z.at];
          return `<div class="wzone${here.length ? '' : ' empty'}${z.w < 25 ? ' up' : ''}" data-at="${z.at}" style="${css}">${here.map(chip).join('') || `<span>${say ?? ''}</span>`}</div>`;
        })
        .join('')}${n === 0 && names.includes('mrgi') ? '<i class="wmrg r"></i>' : ''}${n === 0 && names.includes('mrgo') ? '<i class="wmrg l"></i>' : ''}</div>`;
    return `<div class="wbig${two ? ' two' : ''}">${one(0)}${two ? one(1) : ''}</div>`;
  };
  const trays = (ps: Placed[]): string => {
    const ts = texts();
    const row = (at: At, name: string, always: boolean): string => {
      const here = ps.filter((p) => p.at === at);
      if (!here.length && !always) return '';
      return `<div class="wtray${at === 'none' ? ' off' : ''}" data-at="${at}"><span>${name}</span>${here.map(chip).join('') || '<em>אין</em>'}</div>`;
    };
    const m = placesIn(conf.lay, how()).filter((p) => p.at.startsWith('mrg'));
    return m.map((p) => row(p.at, p.name, true)).join('') + row('end', 'אחרי הטקסט', ts.some((t) => mayStand(conf.lay, how(), t, 'end'))) + row('none', 'לא נכנס לעמוד', true);
  };
  /** what the text that was clicked can be told */
  const textHtml = (ps: Placed[]): string => {
    if (sel === 'main') {
      const cols = !isSpread(conf.lay, how()) && ['one', 'notes', 'knee', 'mikraot'].includes(conf.lay);
      return `<div class="wptext"><h5>הטקסט הראשי</h5><div class="wpgfields">${num('c:size', 'גודל האותיות', 'בנקודות. בסגנון שיש לו גודל משלו, הגודל של הסגנון קובע.', conf.size, 7, 30, 0.5)}${cols ? pick('c:mcols', 'טורים', 'הטקסט הראשי בטור אחד או ביותר. רק בעמודים: בזמן הכתיבה הוא תמיד טור אחד.', String(conf.mcols), COLS) : ''}${pick('l:main', 'שם הטקסט מעליו', 'השם של הטקסט הראשי, מעל הטקסט.', how().main ?? 'none', NAMES)}</div></div>`;
    }
    const p = ps.find((x) => x.sid === sel);
    const t = texts().find((x) => x.sid === sel);
    if (!p || !t) return '<p class="whint">לחצו על שם של טקסט בציור כדי לקבוע את הגופן, הרוחב, הטורים והשם שלו, או גררו אותו למקום אחר.</p>';
    const mine = how().places?.find((x) => x.sid === sel);
    const defs = placesIn(conf.lay, how());
    const def = defs.find((d) => d.at === p.at);
    const where: [string, string][] = [...defs.map((d): [string, string] => [d.at, d.name]), ['end', 'אחרי הטקסט'] as [string, string], ['none', 'לא נכנס לעמוד'] as [string, string]].filter(([a]) => mayStand(conf.lay, how(), t, a as At));
    const shown = p.at !== 'none';
    const note = t.kind === 'dh' || t.kind === 'notes';
    const parts = lineAt(conf.lay, how(), ps, p);
    const under = p.at === 'foot' || p.at === 'win' || p.at === 'winl';
    return `<div class="wptext"><h5>${esc(p.name)}</h5>${pick('t:at', 'מקום', 'היכן הטקסט הזה עומד בעמוד.', p.at, where, ' wide')}${
      shown
        ? fontPick('t:font', 'גופן', 'הגופן של הטקסט הזה בעמודים.', mine?.font ?? '', 'הגופן הרגיל שלו') +
          `<div class="wpgfields">${num('t:size', 'גודל האותיות', 'בנקודות. ריק = הגודל הרגיל.', mine?.size, 4, 60, 0.5, String(p.size))}${def?.w ? num('t:w', 'רוחב הטור, %', 'כמה מרוחב העמוד הטור תופס. ריק = התוכנה קובעת לפי אורך הטקסטים.', mine?.w, 8, 60, 1, conf.lay === 'sides' || p.by === 'line' || (p.at === 'left' && !isSpread(conf.lay, how())) ? 'מעצמו' : String(p.w)) : ''}${under || (p.at === 'left' && isSpread(conf.lay, how())) ? pick('t:cols', 'טורים', 'הטקסט הזה בטור אחד או ביותר.', String(p.cols), COLS) : ''}${p.at !== 'end' && p.at !== 'beside' ? pick('t:name', 'שם הטקסט מעליו', 'השם של הטקסט, מעל הטקסט.', p.nameAt, NAMES) : ''}${
            parts
              ? pick('t:line', parts === 'over' ? 'קו מעליו' : 'קו לצדו', parts === 'over' ? 'קו שמפריד בין הטקסט הזה למה שמעליו.' : 'קו שמפריד בין הטקסט הזה לטקסט הראשי.', p.line, [
                  ['none', 'בלי קו'],
                  ...(parts === 'over' ? [['short', 'קו קצר'] as [string, string]] : []),
                  ['thin', 'קו דק'],
                  ['double', 'קו כפול'],
                ])
              : ''
          }</div>` +
          (note && p.at !== 'end' ? chk('t:run', 'הקטעים ברצף, זה אחר זה באותה שורה', 'בלי הסימון הזה כל הערה או דיבור מתחיל בשורה חדשה.', p.run) + chk('t:big', 'מילת פתיחה גדולה לכל קטע', 'המילה הראשונה של כל קטע גבוהה כשתי שורות.', p.big) : '')
        : '<p class="whint">הטקסט הזה לא יודפס בתבנית הזאת. הוא נשאר בספר.</p>'
    }</div>`;
  };
  /** the lines that part the texts: one tick for each text, with nothing to click first */
  const linesHtml = (ps: Placed[]): string => {
    const all = ps.flatMap((p) => {
      const at = lineAt(conf.lay, how(), ps, p);
      return at ? [chk('ln:' + p.sid, esc(p.name), at === 'over' ? 'קו שמפריד בין הטקסט הזה למה שמעליו. קו קצר או כפול בוחרים בלחיצה על שם הטקסט בציור.' : 'קו שמפריד בין הטקסט הזה לטקסט הראשי.', p.line !== 'none')] : [];
    });
    const beside = ps.some((p) => lineAt(conf.lay, how(), ps, p) === 'side');
    return all.length ? `<div class="wplines"><h5>${beside ? 'קו שמפריד את הטקסט' : 'קו מעל הטקסט'}</h5>${all.join('')}</div>` : '';
  };
  /** a source and its translation: every line of it against its own words, a tick for each text that may stand so */
  const pairHtml = (ps: Placed[]): string => {
    const all = ps.filter((p) => byLines(p.kind, p.at));
    if (!all.length) return '';
    // those that stand in one row with the main text go together
    const row = all.filter((p) => p.at === 'beside');
    const list = [...row.slice(0, 1), ...all.filter((p) => p.at !== 'beside')];
    const tip = 'כל שורה של הטקסט הראשי עומדת מול המילים שלה בתרגום, לפי המילים שקישרתם. בלי הסימון הזה פסקה עומדת מול פסקה, ופסקה שעוברת עמוד נחתכת בשני הטקסטים באותה מילה.';
    return `<div class="wplines"><h5>מקור ותרגום</h5>${list.map((p) => chk('by:' + p.sid, list.length > 1 ? `שורה מול שורה: ${esc(p.name)}` : 'שורה מול שורה', tip, p.by === 'line')).join('')}</div>`;
  };
  const moreLay = (): string => {
    const l = how();
    const d = layDef(conf.lay);
    const rows: string[] = [];
    if (conf.lay === 'face') rows.push(chk('l:spread', 'על שני עמודים זה מול זה', 'המקור בעמוד הימני והתרגום בעמוד שממול. בלי הסימון הזה שניהם באותו עמוד, בשני טורים.', l.spread !== false));
    if (conf.lay === 'mikraot') rows.push(chk('l:spread', 'על שני עמודים זה מול זה', 'הטקסט בעמוד הימני ותרגומו מולו, ומתחת לשניהם המפרשים.', l.spread === true));
    if (['sides', 'gemara', 'knee'].includes(conf.lay)) rows.push(chk('l:mid', 'שורה אחרונה של קטע באמצע', 'השורה האחרונה של כל קטע בפירושים עומדת באמצע הטור.', l.mid !== false));
    const f: string[] = [];
    if (conf.lay === 'gemara') f.push(num('l:rows', 'שורות פתיחה', 'כמה שורות של הפירושים עומדות מעל הטקסט הראשי.', l.rows, 0, 12, 1, '4'));
    if (d.keep < 100) f.push(num('l:keep', 'הטקסט לא יקטן מ־%', 'כשפירוש ארוך, הטקסט הראשי בעמוד מתקצר כדי שהפירוש ייכנס איתו, אבל לא פחות מהחלק הזה ממה שהיה נכנס בלעדיו. מה שלא נכנס ממשיך בעמוד הבא.', l.keep, 20, 100, 5, String(d.keep)));
    const same = !conf.lays[conf.lay] || !Object.keys(l).length;
    return `${f.length ? `<div class="wpgfields">${f.join('')}</div>` : ''}${rows.join('')}${same ? '' : `<button type="button" class="wlink" data-layreset title="חזרה לרגיל\nהמקומות וההגדרות של התבנית הזאת חוזרים לקדמותם. הטקסט עצמו לא משתנה.">חזרה לרגיל בתבנית הזאת</button>`}`;
  };
  const whereHtml = (): string => {
    const ps = placed();
    if (sel !== 'main' && !ps.some((p) => p.sid === sel)) sel = '';
    // a book of one text: what is set here is of it, with nothing to click first
    const alone = !ps.length;
    if (alone) sel = 'main';
    return `${drawing(ps)}${alone ? '' : trays(ps) + pairHtml(ps) + linesHtml(ps)}${textHtml(ps)}${alone ? '<p class="whint">בספר הזה יש רק טקסט ראשי. הערות, פירושים וטקסטים מקבילים מוסיפים ב"הוספה", ואז קובעים כאן היכן יעמדו.</p>' : ''}${moreLay()}`;
  };
  const pageHtml = (): string =>
    `<div class="wpgfields">${pick('c:paper', 'גודל הדף', '', conf.paper, Object.entries(PAPERS).map(([k, p]): [string, string] => [k, p.name]))}${num('c:nsize', 'אותיות ההערות', 'גודל האותיות של ההערות והפירושים, בנקודות. לטקסט אחד לבדו קובעים בלחיצה על שמו בציור.', conf.nsize, 6, 24, 0.5)}${num('c:top', 'שוליים למעלה', 'במילימטרים.', conf.top, 5, 60, 1)}${num('c:bottom', 'שוליים למטה', 'במילימטרים.', conf.bottom, 5, 60, 1)}${num('c:side', 'שוליים בצדדים', 'במילימטרים.', conf.side, 5, 60, 1)}${num('c:bind', 'תוספת לכריכה', 'תוספת לשוליים בצד שבו כורכים את הדפים, במילימטרים. היא קיימת רק בעמודים המודפסים, לא בזמן הכתיבה.', conf.bind, 0, 40, 1)}${pick('c:one', 'צדי ההדפסה', 'בהדפסה דו־צדדית הצד של הכריכה מתחלף מעמוד לעמוד: בעמוד הראשון מימין, בשני משמאל. בהדפסה על צד אחד הוא תמיד מימין.', conf.one ? '1' : '', [
      ['', 'דו־צדדי'],
      ['1', 'צד אחד'],
    ])}</div>`;

  const SPOTS = ['בצד הכריכה', 'באמצע', 'בצד החיצוני'] as const;
  const what = (k: HeadWhat): string => HEAD_WHAT.find(([x]) => x === k)?.[1] ?? '';
  const sameRow = (a: HeadRow, b: HeadRow | undefined): boolean => !!b && a.every((f, n) => f.k === b[n]?.k);
  const headHtml = (): string => {
    const h = conf.hf;
    const cells = (r: 'head' | 'foot'): string =>
      `<div class="whrow">${h[r].map((f, n) => `<button type="button" data-hw="${r}:${n}" class="${f.k ? '' : 'empty'}" title="${r === 'head' ? 'למעלה' : 'למטה'}, ${SPOTS[n] ?? ''}\nלחיצה בוחרת מה יהיה כתוב כאן.">${esc(f.k === 'text' ? f.t || 'מילים שלי' : f.k ? what(f.k) : '+')}</button>`).join('')}</div>`;
    const own = (['head', 'foot'] as const).flatMap((r) => h[r].map((f, n) => (f.k === 'text' ? lab(`המילים ${r === 'head' ? 'למעלה' : 'למטה'}, ${SPOTS[n] ?? ''}`, '', `<input data-p="ht:${r}:${n}" value="${esc(f.t ?? '')}">`, ' wide') : ''))).join('');
    const RULES: [string, string][] = [
      ['none', 'בלי קו'],
      ['thin', 'קו דק'],
      ['double', 'קו כפול'],
    ];
    return `<div class="wready">${HEAD_READY.map((r) => `<button type="button" data-ready="${r.id}" class="${sameRow(h.head, r.c.head) && sameRow(h.foot, r.c.foot) && h.line === r.c.line ? 'on' : ''}" title="${esc(r.name)}\nסידור מוכן. אפשר לשנות אותו אחר כך.">${esc(r.name)}</button>`).join('')}</div>
      <div class="whpage" title="">${cells('head')}<div class="whtext"></div>${cells('foot')}</div>${own}
      ${chk('c:head', 'הכותרת העליונה מוצגת', 'בלי הסימון הזה אין שום דבר בראש העמודים.', conf.head)}
      <details class="wmore"><summary title="מפורטות\nמראה הכותרת, ובאילו עמודים היא עומדת.">מפורטות</summary>
      ${fontPick('h:font', 'גופן', 'הגופן של הכותרת העליונה והתחתונה.', h.font, 'הגופן של הטקסט')}
      <div class="wpgfields">${num('h:size', 'גודל, %', 'באחוזים מגודל האותיות של הטקסט הראשי.', h.size, 40, 160, 2)}${num('h:gap', 'מרחק מהטקסט', 'במילימטרים.', h.gap, 0, 20, 0.5)}${pick('h:line', 'קו מתחת לעליונה', '', h.line, RULES)}${pick('h:fline', 'קו מעל התחתונה', '', h.fline, RULES)}</div>
      ${pick('h:chap', 'כשפרק מתחיל באמצע העמוד', 'איזה שם פרק נכתב בכותרת.', h.chap, [
        ['first', 'הפרק שהעמוד נפתח בו'],
        ['both', 'שני הפרקים: "פרק א - פרק ב"'],
      ])}
      ${chk('h:bold', 'אותיות מודגשות', '', h.bold)}${chk('h:onOpen', 'גם בעמוד שפותח פרק', 'בלי הסימון הזה, בעמוד ששם הפרק עומד בראשו אין כותרת עליונה.', h.onOpen)}${chk('h:onTitle', 'גם בעמוד של שם הספר', 'בדרך כלל אין כותרת בעמוד ששם הספר כתוב בו.', h.onTitle)}</details>`;
  };
  const numHtml = (): string =>
    `<div class="wpgfields">${pick('c:nums', 'מספרי העמודים', '', conf.nums, [
      ['heb', 'באותיות'],
      ['num', 'בספרות'],
      ['none', 'בלי'],
    ])}${num('h:start', 'העמוד הראשון הוא', 'המספר של העמוד הראשון, לספר שממשיך ספר אחר.', conf.hf.start, 1, 5000, 1)}${num('h:from', 'להתחיל לכתוב מעמוד', 'בעמודים שלפניו אין מספר, למשל בשער ובתוכן העניינים. הם נספרים.', conf.hf.from, 1, 500, 1)}</div><p class="whint">היכן המספר עומד קובעים בציור שב"כותרת עליונה ותחתונה".</p>`;
  const chapsHtml = (): string => {
    const doc = o.doc();
    const hs = headings(doc).filter((h) => h.level === 1 && doc.resolve(h.pos).depth === 1);
    if (!hs.length) return '<p class="whint">כאן יופיעו הפרקים של הספר (פסקאות בסגנון "כותרת 1"), ולכל פרק אפשר לבחור תבנית משלו.</p>';
    const list: [string, string][] = [['', 'כמו כל הספר'], ...LAYS.map((l): [string, string] => [l.id, l.name])];
    return hs
      .map((h) => {
        const n = doc.nodeAt(h.pos);
        const id = typeof n?.attrs['id'] === 'string' ? n.attrs['id'] : '';
        const short = typeof n?.attrs['short'] === 'string' ? n.attrs['short'] : '';
        const own = id ? conf.parts[id] : undefined;
        return `<div class="wchap${own ? ' on' : ''}"><b title="${esc(h.text)}">${esc(h.text || '(כותרת ריקה)')}</b>${pick('part:' + h.pos, 'התבנית של הפרק', 'תבנית אחרת מתחילה בעמוד חדש.', own ?? '', list, ' wide')}<label class="wfld wide" title="שם קצר לראש העמוד\nכששם הפרק ארוך, הנוסח הקצר נכתב בכותרת העליונה במקומו. בטקסט עצמו השם לא משתנה."><span>שם קצר לראש העמוד</span><input data-p="short:${h.pos}" value="${esc(short)}" placeholder="השם המלא"></label></div>`;
      })
      .join('');
  };

  // ---------------------------------------------------------------- drawing
  box.innerHTML = `<div class="wpgside"><div class="wpgouts"><button type="button" class="wb" data-out="pdf" title="שמירה כ־PDF\nהעמודים נשמרים כקובץ PDF.">${icon('file')}<span>שמירה כ־PDF</span></button><button type="button" class="wb pri" data-out="print" title="הדפסה\nהעמודים נשלחים למדפסת, או לקובץ.">${icon('printer')}<span>הדפסה</span></button></div>
    <div class="wpgbar"><span class="wpgcount" id="wpgCount"></span><button type="button" class="wlink" data-two title="כפולות עמודים\nמראה את העמודים זוגות זוגות, כמו ספר פתוח.">כמו ספר פתוח</button></div>${o.own}<div class="wpgsecs"></div>${o.more}</div>`;
  const secs = box.querySelector<HTMLElement>('.wpgsecs');
  const update = (): void => {
    if (!secs) return;
    const act = document.activeElement;
    const at = act instanceof HTMLElement && secs.contains(act) ? (act.dataset['p'] ?? '') : '';
    // the parts that are open stay so, also one opened a moment ago, of which no event has told yet
    secs.querySelectorAll<HTMLDetailsElement>('details[data-sec]').forEach((d) => (d.open ? open.add(d.dataset['sec'] ?? '') : open.delete(d.dataset['sec'] ?? '')));
    // which of the folded parts inside a part is open stays so
    const deep = !!secs.querySelector('.wmore[open]');
    secs.innerHTML =
      sec('lay', 'תבנית', 'איך הטקסטים עומדים בעמוד. מעבר מתבנית לתבנית לא משנה דבר בטקסט, וההגדרות של כל תבנית נזכרות.', layHtml()) +
      sec('where', 'מה עומד היכן', 'המקום של כל טקסט בתבנית שבחרתם, ואיך הוא נראה שם.', whereHtml()) +
      sec('head', 'כותרת עליונה ותחתונה', 'מה כתוב בראש העמוד ובתחתיתו.', headHtml()) +
      sec('page', 'הדף', 'גודל הדף, האותיות והשוליים.', pageHtml()) +
      sec('nums', 'מספרי עמודים', 'באותיות או בספרות, ומאיזה עמוד.', numHtml()) +
      sec('chaps', 'תבנית אחרת לחלק מהספר', 'לכל פרק אפשר לתת תבנית משלו, ושם קצר לראש העמוד.', chapsHtml());
    if (deep) secs.querySelector('.wmore')?.setAttribute('open', '');
    if (at) secs.querySelector<HTMLElement>(`[data-p="${CSS.escape(at)}"]`)?.focus();
  };

  // ---------------------------------------------------------------- what is done in it
  box.addEventListener(
    'toggle',
    (ev) => {
      const d = ev.target instanceof HTMLDetailsElement ? ev.target : null;
      const id = d?.dataset['sec'];
      if (!d || !id) return;
      if (d.open) open.add(id);
      else open.delete(id);
    },
    true,
  );
  box.addEventListener('change', (ev) => {
    const el = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement ? ev.target : null;
    const path = el?.dataset['p'];
    if (!el || !path) return;
    const [k = '', f = '', n = ''] = path.split(':');
    const on = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : null;
    const v: string | number | boolean | undefined = on !== null ? on : (el instanceof HTMLInputElement && el.type === 'number') || f === 'cols' || f === 'mcols' ? (el.value === '' ? undefined : Number(el.value)) : el.value;
    if (k === 'c') {
      if (v === undefined) return update();
      o.change((c) => Object.assign(c, { [f]: f === 'one' ? v === '1' : v }));
    } else if (k === 'h') {
      if (v === undefined) return update();
      o.change((c) => (c.hf = { ...c.hf, [f]: v }));
    } else if (k === 'ht' && (f === 'head' || f === 'foot')) setHeadField(f, Number(n), 'text', el.value);
    else if (k === 'l')
      setLay((l) => {
        if (v === undefined) delete (l as Record<string, unknown>)[f];
        else Object.assign(l, { [f]: v });
      });
    else if (k === 'by') {
      const at = placed().find((x) => x.sid === f)?.at;
      const same = placed().filter((x) => (at === 'beside' ? x.at === at && x.kind === 'par' : x.sid === f));
      setLay((x) => {
        const all = allPlaces(x);
        for (const p of all)
          if (same.some((y) => y.sid === p.sid)) {
            if (on) p.by = 'line';
            else delete p.by;
          }
        x.places = all;
      });
    } else if (k === 'ln') {
      const p = placed().find((x) => x.sid === f);
      const usual = p ? usualLine(conf.lay, p.at, p.kind) : 'none';
      setText(f, (x) => (x.line = on ? (usual === 'none' ? 'thin' : usual) : 'none'));
    } else if (k === 't' && f === 'at') move(sel, el.value as At);
    else if (k === 't')
      setText(sel, (p) => {
        if (v === undefined || v === '') delete (p as unknown as Record<string, unknown>)[f];
        else Object.assign(p, { [f]: v });
      });
    else if (k === 'part') {
      const id = o.headId(Number(f));
      const to = el.value;
      if (id)
        o.change((c) => {
          const parts = { ...c.parts };
          if (isLay(to)) parts[id] = to;
          else delete parts[id];
          c.parts = parts;
        });
    } else if (k === 'short') {
      o.setHead(Number(f), { short: el.value.trim() });
      o.change(() => undefined);
    }
    update();
  });
  const setHeadField = (r: 'head' | 'foot', n: number, k: HeadWhat, t?: string): void =>
    o.change((c) => {
      const row = c.hf[r].map((x, i) => (i === n ? (k === 'text' ? { k, t: t ?? x.t ?? '' } : { k }) : x)) as HeadRow;
      c.hf = { ...c.hf, [r]: row };
    });
  box.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const l = t?.closest<HTMLElement>('[data-lay]')?.dataset['lay'];
    const c = t?.closest<HTMLElement>('[data-chip]')?.dataset['chip'];
    const hw = t?.closest<HTMLElement>('[data-hw]');
    const ready = t?.closest<HTMLElement>('[data-ready]')?.dataset['ready'];
    if (l !== undefined && isLay(l)) o.change((x) => (x.lay = l));
    else if (c !== undefined) sel = sel === c ? '' : c;
    else if (hw) {
      const [r = '', n = '0'] = (hw.dataset['hw'] ?? '').split(':');
      if (r !== 'head' && r !== 'foot') return;
      const cur = conf.hf[r][Number(n) as 0 | 1 | 2].k;
      return menu(
        hw,
        HEAD_WHAT.map(([k, name]) => ({
          t: name,
          on: k === cur,
          run: () => {
            setHeadField(r, Number(n), k);
            // what is put at the head is meant to be seen
            if (r === 'head' && k && !conf.head) o.change((x) => (x.head = true));
            update();
            if (k === 'text') box.querySelector<HTMLInputElement>(`[data-p="ht:${r}:${n}"]`)?.focus();
          },
        })),
      );
    } else if (ready !== undefined) {
      const r = HEAD_READY.find((x) => x.id === ready);
      if (r)
        o.change((x) => {
          const now: HeadConf = { ...x.hf, bold: false, ...structuredClone(r.c) };
          x.hf = now;
          x.head = true;
          if (x.nums === 'none') x.nums = 'heb';
        });
    } else if (t?.closest('[data-layreset]'))
      o.change((x) => {
        const lays = { ...x.lays };
        delete lays[x.lay];
        x.lays = lays;
      });
    else return;
    update();
  });
  box.addEventListener('dragstart', (ev) => {
    const c = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.wchip') : null;
    if (!c) return;
    dragged = c.dataset['chip'] ?? '';
    ev.dataTransfer?.setData('text/plain', c.textContent);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
    // the places that may take it are marked
    const text = texts().find((x) => x.sid === dragged);
    box.querySelectorAll<HTMLElement>('[data-at]').forEach((z) => z.classList.toggle('may', !!text && mayStand(conf.lay, how(), text, z.dataset['at'] as At)));
  });
  const spot = (ev: DragEvent): HTMLElement | null => {
    box.querySelectorAll('.drop').forEach((e) => e.classList.remove('drop'));
    const z = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-at].may') : null;
    if (!dragged || !z) return null;
    ev.preventDefault();
    z.classList.add('drop');
    return z;
  };
  const dropped = (): void => {
    dragged = '';
    box.querySelectorAll('.drop,.may').forEach((e) => e.classList.remove('drop', 'may'));
  };
  box.addEventListener('dragover', spot);
  box.addEventListener('drop', (ev) => {
    const z = spot(ev);
    const sid = dragged;
    dropped();
    if (!z) return;
    const before = ev.target instanceof Element ? (ev.target.closest<HTMLElement>('.wchip')?.dataset['chip'] ?? '') : '';
    sel = sid;
    move(sid, z.dataset['at'] as At, before);
    update();
  });
  box.addEventListener('dragend', dropped);
  update();
  return { update };
}
