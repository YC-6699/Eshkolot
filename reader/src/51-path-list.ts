// The lists of the path's steps (51-navrow.js, 51-path-place.ts): the headings of a book, or of one unit of it, in the
// book's own order. Headings that are numbers of one kind and go up — "סימן א", "סימן ב" … or dapim — stand by tens, as
// in ספרי יסוד; where the numbers begin again, or go on in another kind (after the simanim, chapters and then dapim),
// a new part of the list begins, under the heading that opens it, and every other heading keeps its words. What a number
// is, each heading says for itself, never the section of the library the book is in: "סימן יח" in a book on the Bavli
// is siman 18, and not a daf (feedback 88 and 89). Headings that say the same words before the number, whatever the
// words — "תלמוד ב.", "רמז א", "שו"ת עמודי אור - סימן ג" — are numbers too, where at least three of them follow one
// another and go up (`pathLeads`): a word that only looks like a number stands alone, and stays a word.

/** A row of such a list as its step gives it: its heading (`title`), and whether it is the place shown (`on`). */
interface PathRow { title: string; on: boolean }
/** What a heading is in the list: its number and the kind of the number ("סימן", "daf", "" = the bare letters). */
interface PathNumber { n: number; kind: string; label: string; head?: string }
/** One heading in its part: its place in the list, its number (0 = words) and what is written on its button. */
interface PathCell { j: number; n: number; label: string }
/** One part of the list: headings that are words (`grid` false) or numbers that go up, under the name (`head`) they stand in. */
interface PathPart { grid: boolean; kind: string; head: string; rows: PathCell[] }

/** The last part of a unit's name: "הלכות שבת · פרק ב" is "פרק ב", under "הלכות שבת". */
function pathTail(t: string): [string, string] {
  const i = t.lastIndexOf(' · ');
  return i < 0 ? ['', t] : [t.slice(0, i), t.slice(i + 3)];
}

/** A heading as the list reads it: no marks and no tags. */
function pathBare(t: string): string { return stripAllMarks(stripTags(t)).replace(/\s+/g, ' ').trim(); }

/** The side of a daf a heading names, two for each daf: "ב." "דף ב ע"א" "דף פ"ו א'"; null when it names none. */
function pathDaf(t: string): number | null {
  const p = parseHeading(t);
  if (p.kind === 'daf') return Number(p.val);
  const m = /^דף\s+([א-ת][א-ת"'׳״]{0,5})\s+([אב])['׳]?$/.exec(t);
  const g = m ? gem(m[1] ?? '') : NaN;
  return m && g > 0 ? g * 2 + (m[2] === 'ב' ? 1 : 0) : null;
}

/** A heading that is only a daf, as it is shown: "ב." and "ב:", never "דף ב." or "ב ע"א" (the owner's rule, Jan 1 2027,
    in every book, as the tractates themselves are). One that does not say its side, or says more, keeps its words. */
function dafShort(title: string): string {
  const [above, tail] = pathTail(title), t = pathBare(tail), side = pathDaf(t);
  const m = side == null ? null : /^(?:דף\s+)?([א-ת][א-ת"'׳״]*)/.exec(t);
  return m?.[1] && side != null ? `${above ? above + ' · ' : ''}${m[1].replace(/['׳]$/, '')}${side % 2 ? ':' : '.'}` : title;
}

/** The same for a heading drawn in the text, with its marks and tags. */
function dafHead(html: string): string {
  const t = pathBare(html), s = dafShort(t);
  return s === t ? html : esc(s);
}

/** Whether a list of headings has dapim: a second side is in it ("ב:"), or a side is written after the word ("דף ב."), or the book is on the Bavli and they are written as dapim. */
function pathIsDaf(f: Reader.Book | null, titles: string[]): boolean {
  let dapim = 0;
  for (const t of titles) {
    const p = pathDaf(pathTail(pathBare(t))[1]);
    if (p != null && (p % 2 || /^דף\s/.test(pathTail(pathBare(t))[1]))) return true;
    if (p != null) dapim++;
  }
  return dapim > 0 && !!f && baseOfFile(f) === 'בבלי';
}

const PATH_DAF = new WeakMap<object, boolean>();
/** The same for the units of a book, asked at every step of the path: found once for the book as it was read. */
function pathUnitsDaf(f: Reader.Book | null, b: { units: { title?: string }[] }): boolean {
  let is = PATH_DAF.get(b.units);
  if (is === undefined) { is = pathIsDaf(f, b.units.map(u => u.title ?? '')); PATH_DAF.set(b.units, is); }
  return is;
}

/** The number a heading is, in a list with dapim or without them; null when it is words. */
function pathNumber(title: string, daf: boolean): PathNumber | null {
  const t = pathBare(title), side = pathDaf(t);
  if (daf && side != null) return { n: side, kind: 'daf', label: pathNum(Math.floor(side / 2)) + (side % 2 ? ':' : '.') };
  // "א.", "(א)", "א)": a numbered paragraph; "ב." where no second side is
  const s = t.replace(/^[[(]\s*/, '').replace(/\s*[.:)\]]+$/, '').trim(), p = parseHeading(s);
  if (p.kind !== 'num') return null;
  const n = Number(p.val), word = PREFIX_WORDS.exec(s)?.[1] ?? '';
  if (!(n > 0 && n < 5000)) return null;
  // in a list of dapim a daf with no side is its first one
  if (daf && word === 'דף') return { n: n * 2, kind: 'daf', label: pathNum(n) + '.' };
  return { n, kind: word, label: pathNum(n) };
}

/** A heading that is words and then a number: the words, and the number as a heading of its own. */
const PATH_LEAD = /^(.*\S)\s+((?:דף\s+)?[[(]?[א-ת]["'׳״א-ת]{0,6}[\])]?\s*[.:]?|(?:דף\s+)?[א-ת]["'׳״א-ת]{0,5}\s+(?:עמוד|ע["״'׳]?)\s*[אב]['׳]?)$/;
function pathLead(t: string): [string, string] | null {
  const daf = /^(.*\S)\s+(דף\s+\S.*|[א-ת]["'׳״א-ת]{0,5}\s+(?:עמוד|ע["״'׳]?)\s*[אב]['׳]?)$/.exec(t);
  const m = daf && pathDaf(daf[2] ?? '') != null ? daf : PATH_LEAD.exec(t);
  return m && m[1] && m[2] ? [m[1], m[2]] : null;
}

/** The number at the end of a heading of words. `sided`: the words that come with both sides of a daf, "תלמוד ב." and "תלמוד ב:". */
function pathLeadNumber(t: string, sided: Set<string>): PathNumber | null {
  const x = pathLead(t);
  if (!x) return null;
  const [lead, tail] = x, side = pathDaf(tail), name = lead.replace(/\s*[-–—:,]$/, '').replace(/[[(](?=\S+$)/, '');
  if (side != null && (sided.has(lead) || !/^[א-ת]["'׳״א-ת]*\s*[.:]$/.test(tail))) {
    return { n: side, kind: 'daf', label: pathNum(Math.floor(side / 2)) + (side % 2 ? ':' : '.'), head: /\s/.test(name) ? name : '' };
  }
  // only a number written as numbers are: "סי"ד" is se'if 14 and not 74, and "ערך אב" is a word
  const word = tail.replace(/^דף\s+/, ''), n = gem(word.replace(/[[\]().:\s]/g, ''));
  const letters = (x: string): string => [...x.replace(/[^א-ת]/g, '')].sort().join('');
  if (!(n > 0 && n < 5000) || letters(word) !== letters(heb(n)) || (/\s/.test(name) && /^ס["״][א-ט]$/.test(word))) return null;
  // one word is the kind of the number ("רמז א", as "סימן א"); of several, the last is, when it is a word of numbers or stands after a dash
  const k = /^(.*\S)\s+(\S+)$/.exec(name), kind = k?.[2] ?? name;
  if (!k) return { n, kind, label: pathNum(n), head: '' };
  const own = PREFIX_WORDS.test(kind + ' ') || /[-–—]$/.test(k[1] ?? '');
  return { n, kind: own ? kind : name, label: pathNum(n), head: own ? (k[1] ?? '').replace(/\s*[-–—:,]$/, '') : name };
}

/** The numbers of the headings that are words and a number: only where three that follow one another say the same words and go up. */
function pathLeads(list: PathRow[], daf: boolean): (PathNumber | null)[] {
  const tails = list.map(x => pathTail(pathBare(x.title)));
  const ends = new Map<string, number>();
  for (const [, t] of tails) { const m = /^(.*\S)\s+[א-ת]["'׳״א-ת]*\s*([.:])$/.exec(t); if (m?.[1]) ends.set(m[1], (ends.get(m[1]) ?? 0) | (m[2] === ':' ? 2 : 1)); }
  const sided = new Set([...ends].filter(([, v]) => v === 3).map(([k]) => k));
  const nums = tails.map(([, t]) => pathNumber(t, daf) ? null : pathLeadNumber(t, sided));
  const same = (i: number, j: number): boolean => {
    const a = nums[i], b = nums[j];
    return !!a && !!b && a.kind === b.kind && a.head === b.head && tails[i]?.[0] === tails[j]?.[0] && (b.n > a.n || (a.kind === 'daf' && b.n === a.n));
  };
  for (let i = 0; i < nums.length;) {
    let j = i;
    while (same(j, j + 1)) j++;
    if (j - i < 2) nums.fill(null, i, j + 1);
    i = j + 1;
  }
  return nums;
}

/** Whether a number goes on with the row before it: higher, and of the same kind; bare letters among "סעיף א", "סעיף ב" only when they are the very next. */
function pathGoesOn(kind: string, n: number, kind2: string, n2: number): boolean {
  // the same daf again (a daf of several headings) is one button, which opens the first
  if (kind === kind2) return n2 > n || (kind === 'daf' && n2 === n);
  return (!kind || !kind2) && kind !== 'daf' && kind2 !== 'daf' && n2 === n + 1;
}

/** The parts of a list, in the book's order (see the head of this file). */
function pathParts(list: PathRow[], daf: boolean): PathPart[] {
  const parts: PathPart[] = [];
  const leads = pathLeads(list, daf);
  let last: PathPart | undefined;
  list.forEach((x, j) => {
    const [above, tail] = pathTail(pathBare(x.title)), num = pathNumber(tail, daf) ?? leads[j];
    const head = [above, num?.head].filter(Boolean).join(' · ');
    const n = num?.n ?? 0, kind = num?.kind ?? '', row = { j, n, label: num?.label ?? tail };
    const before = last?.rows[last.rows.length - 1];
    if (last && before && last.grid === !!num && last.head === head && (!num || pathGoesOn(last.kind, before.n, kind, n))) { last.rows.push(row); last.kind ||= kind; }
    else { last = { grid: !!num, kind, head, rows: [row] }; parts.push(last); }
  });
  // one or two numbers alone are no row of tens: they stand among the headings beside them, with their own words
  const out: PathPart[] = [];
  for (const p of parts) {
    if (p.grid && p.rows.length < 3) {
      p.grid = false;
      p.head = pathTail(pathBare(list[p.rows[0]?.j ?? 0]?.title ?? ''))[0];
      for (const r of p.rows) r.label = pathTail(pathBare(list[r.j]?.title ?? ''))[1];
    }
    const at = out[out.length - 1];
    if (!p.grid && at && !at.grid && at.head === p.head) at.rows.push(...p.rows);
    else out.push(p);
  }
  return out;
}

/** The rows with each number once: the first heading of it, or the one of the place shown. */
function pathOnce(rows: PathCell[], list: PathRow[]): PathCell[] {
  const at = new Map<number, PathCell>();
  for (const r of rows) if (!at.has(r.n) || list[r.j]?.on) at.set(r.n, r);
  return [...at.values()];
}

/** The button of a number. */
function pathCell(r: PathCell, list: PathRow[]): string {
  const x = list[r.j];
  return `<button class="tc ${x?.on ? 'on' : ''}" data-j="${r.j}" data-n="${r.n}" title="${esc(x?.title ?? r.label)}">${esc(r.label)}</button>`;
}

/** Whether a part is of dapim with their two sides. */
function pathSides(p: PathPart): boolean { return p.grid && p.kind === 'daf' && p.rows.some(r => r.n % 2 === 1); }

/** A part that is numbers: each in its fixed place, ten a row (dapim: ten dapim, two sides each); where most places would be empty, one after the other. */
function pathGrid(p: PathPart, list: PathRow[]): string {
  const all = pathOnce(p.rows, list), sides = pathSides(p), per = sides ? 20 : 10;
  const at = (n: number): number => p.kind === 'daf' && !sides ? n / 2 : n;
  const first = at(all[0]?.n ?? 0), end = at(all[all.length - 1]?.n ?? 0);
  if (all.length * 2 < end - first + 1) return `<div class="tens few">${all.map(r => pathCell(r, list)).join('')}</div>`;
  let h = '';
  for (let l = Math.floor(first / per); l * per <= end; l++) {
    const rows = new Map(all.filter(r => Math.floor(at(r.n) / per) === l).map(r => [at(r.n) - l * per, r]));
    if (!rows.size) continue;
    let row = '';
    for (let c = 0; c < per; c++) { const r = rows.get(c); row += r ? pathCell(r, list) : '<span class="tc nil"></span>'; }
    h += `<div class="trow ${sides ? 'daf' : ''}">${row}</div>`;
  }
  return `<div class="tens">${h}</div>`;
}

/** Opens the list of a step under its button; `pick` gets the row chosen. */
function pathList<T extends PathRow>(anchor: HTMLElement, list: T[], daf: boolean, pick: (row: T) => void): void {
  const parts = pathParts(list, daf);
  // the names the parts stand under, when there is more than one
  const heads = new Set(parts.map(p => p.head)).size > 1, tens = heads || parts.some(p => p.grid);
  let h = '', head = '';
  for (const p of parts) {
    if (heads && p.head !== head) { head = p.head; if (head) h += `<div class="crpart">${esc(head)}</div>`; }
    if (p.grid) { h += pathGrid(p, list); continue; }
    const rows = p.rows.map(r => `<button class="crit ${list[r.j]?.on ? 'on' : ''}" data-j="${r.j}"><span>${esc(r.label)}</span></button>`).join('');
    h += tens ? `<div class="crnamed">${rows}</div>` : rows;
  }
  const box: HTMLElement = crOpen(anchor, h);
  box.classList.add(tens ? 'crtens' : 'cols');
  if (parts.some(pathSides)) box.classList.add('daf');
  $$('[data-j]', box).forEach(b => { b.onclick = () => { const x = list[Number(b.dataset.j)]; crClose(); if (x) pick(x); }; });
}

/* ---------- the lines before a book's first heading ---------- */
/** What the name of a unit is read from. */
interface PathUnits { E: { h?: unknown; html: string }[]; units: { start: number; end: number; title?: string; val?: unknown }[]; meta?: { title?: string } | null }
const PATH_FRONT = new WeakMap<object, boolean>();
/** Whether a book's first unit is only what stands over its first heading — the author's name, a line of the title
    page. Such a unit is no place of its own: the path, the tab and the lists name it as the unit that follows, which
    is on the same page (the owner's report, Jan 1 2027). A true opening of a book, with words of its own, is "פתיחה". */
function unitFront(b: PathUnits): boolean {
  let is = PATH_FRONT.get(b.units);
  if (is === undefined) {
    const u = b.units[0], lines = u ? b.E.slice(u.start, u.end) : [];
    is = b.units.length > 1 && lines.length > 0 && lines.length <= 3 && !lines.some(e => e.h) && !!b.units[1]?.title
      && lines.reduce((n, e) => n + pathBare(e.html).length, 0) < 200;
    PATH_FRONT.set(b.units, is);
  }
  return is;
}

/** The name of a unit as it is shown: in the path, the tab, the history and the bookmarks. */
function unitName(b: PathUnits, n: number): string { return dafShort(unitFull(b, n)); }

/** The same in the words of the book ("דף ב."), for the source of a copy. */
function unitFull(b: PathUnits, n: number): string {
  const t = b.units[n]?.title ?? '';
  if (n !== 0 || b.units.length < 2) return t;
  if (unitFront(b)) return b.units[1]?.title ?? '';
  return t && t === b.meta?.title && !b.E[b.units[0]?.start ?? 0]?.h ? 'פתיחה' : t;
}

/** The name of a unit over its text, after the book's: none over the author's line, as the next unit's name is right under it. */
function unitHead(b: PathUnits, n: number): string { return n === 0 && unitFront(b) ? '' : unitName(b, n); }
