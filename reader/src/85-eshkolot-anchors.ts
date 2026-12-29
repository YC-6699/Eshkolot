/* The words a commentary's passage speaks of, in the Bavli of the library "אשכולות" (the owner's wish, Dec 2026:
   every word of the Gemara has an address, and the opening words of Rashi and Tosafot point at their very words).
   The data are in the text itself, made with it (`eshkolot-library/fixes`): at a line's end
   `<span class="es-an" data-b="r" data-a="ci:s-e:chk …">` — `data-b` the commentary (`ESH_AN_BOOKS`), and for each of
   its passages on this line: its line in that book (Otzaria's, counted from 0, as `book_map` counts them), the first
   and last word it speaks of, and the first four letters of that line, so a commentary whose lines have moved is
   never pointed at the wrong passage.
   A word is counted as the program shows it: a written-out abbreviation (`span.es-ab`) is one word, a word the
   censors changed (`span.es-cz`) is counted on its own, and the other marks (quotes, dashes, a verse) are not words
   and do not divide one; a word is a run of letters and marks between spaces that has a Hebrew letter.
   In the view of many texts: a click on a word of the Gemara marks the passages of the commentaries shown that speak
   of it, and their words; a click on a passage of such a commentary marks its words in the Gemara. The commentary's
   lines come wrapped as `span.mgl[data-ci]` (`mgChunks`, 82-mg-view.js). */

/** The commentaries whose passages are anchored, by the key the text names them with: the start of their title. A gloss
    of the הב"ח (`b`), of the הגר"א (`a`) or of גליון הש"ס (`g`) on Rashi or Tosafot speaks here of the words that passage of theirs is on. */
const ESH_AN_BOOKS: Readonly<Record<string, string>> = { r: 'רש"י על ', t: 'תוספות על ', b: 'הגהות הב"ח על מסכת ', a: 'הגהות הגר"א על מסכת ', g: 'גליון הש"ס על ' };

interface EshAnRow {
  key: string;
  ci: number;
  s: number;
  e: number;
  chk: string;
}

/** What is marked now: the line of the Gemara (its `data-i`) and the passages, made again after the windows are drawn. */
const ESH_AN: { line: number; rows: EshAnRow[] } = { line: -1, rows: [] };

/** A word of the line: the letters of one text run (or of several, divided only by other marks), or an element. */
type EshAnUnit = { el: Element } | { sn: Text; so: number; en: Text; eo: number };

/** The anchored passages a line of the Gemara holds. */
function eshAnRows(line: Element): EshAnRow[] {
  const out: EshAnRow[] = [];
  for (const sp of Array.from(line.querySelectorAll('.es-an'))) {
    const key = sp.getAttribute('data-b') || '';
    for (const it of (sp.getAttribute('data-a') || '').split(' ')) {
      const m = /^(\d+):(\d+)-(\d+):(.*)$/.exec(it);
      if (m) out.push({ key, ci: Number(m[1]), s: Number(m[2]), e: Number(m[3]), chk: m[4] || '' });
    }
  }
  return out;
}

/** The words of a line, counted as the data count them (see above). */
function eshAnUnits(root: Element): EshAnUnit[] {
  const out: EshAnUnit[] = [];
  let cur: { sn: Text; so: number; en: Text; eo: number; t: string } | null = null;
  const flush = (): void => {
    if (cur && /[א-ת]/.test(cur.t)) out.push({ sn: cur.sn, so: cur.so, en: cur.en, eo: cur.eo });
    cur = null;
  };
  const walk = (n: Node): void => {
    for (const c of Array.from(n.childNodes)) {
      if (c instanceof Text) {
        for (const m of c.data.matchAll(/\s+|\S+/g)) {
          const at = m.index;
          if (/^\s/.test(m[0])) { flush(); continue; }
          if (cur) { cur.en = c; cur.eo = at + m[0].length; cur.t += m[0]; }
          else cur = { sn: c, so: at, en: c, eo: at + m[0].length, t: m[0] };
        }
      } else if (c instanceof Element) {
        const cl = c.classList;
        if (cl.contains('es-ab')) { flush(); out.push({ el: c }); }
        else if (cl.contains('es-cz')) { flush(); walk(c); flush(); }
        else { if (cl.contains('es-kt')) flush(); walk(c); }
      }
    }
  };
  walk(root);
  flush();
  return out;
}

/** The number of the word at a point of the line, or -1. */
function eshAnWordAt(line: Element, target: Element, x: number, y: number): number {
  const us = eshAnUnits(line);
  const ab = target.closest('.es-ab');
  if (ab) return us.findIndex(u => 'el' in u && u.el === ab);
  const p = document.caretRangeFromPoint(x, y);
  if (!p) return -1;
  return us.findIndex(u => {
    if ('el' in u) return false;
    const r = document.createRange();
    r.setStart(u.sn, u.so);
    r.setEnd(u.en, u.eo);
    return r.isPointInRange(p.startContainer, p.startOffset);
  });
}

/** Takes every mark away. */
function eshAnClear(): void {
  CSS.highlights.delete('es-an');
  for (const x of Array.from(document.querySelectorAll('.es-anw, .es-anc'))) x.classList.remove('es-anw', 'es-anc');
}

/** Marks words first..last of a line of the Gemara. */
function eshAnMarkWords(line: Element, rows: EshAnRow[]): Element | null {
  const us = eshAnUnits(line);
  const ranges: Range[] = [];
  let first: Element | null = null;
  for (const r of rows) {
    for (let k = r.s; k <= r.e; k++) {
      const u = us[k];
      if (!u) continue;
      if ('el' in u) { u.el.classList.add('es-anw'); first = first || u.el; continue; }
      const g = document.createRange();
      g.setStart(u.sn, u.so);
      g.setEnd(u.en, u.eo);
      ranges.push(g);
      first = first || u.sn.parentElement;
    }
  }
  const old = CSS.highlights.get('es-an');
  CSS.highlights.set('es-an', new Highlight(...(old ? Array.from(old) as Range[] : []), ...ranges));
  return first;
}

/** The commentary a window of the view shows, by the key of its title; null when it is none of ESH_AN_BOOKS. */
function eshAnKeyOf(art: Element): string | null {
  const id = Number(art.getAttribute('data-cid'));
  const f = Number.isInteger(id) ? LIB.files[id] : undefined;
  if (!f) return null;
  for (const [k, t] of Object.entries(ESH_AN_BOOKS)) if (f.title.startsWith(t)) return k;
  return null;
}

/** The passage of a commentary's window that a row speaks of, when its line is still the one it was made with. */
function eshAnPassages(rows: EshAnRow[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const art of Array.from(document.querySelectorAll('#mg2 .mgc[data-cid]'))) {
    const key = eshAnKeyOf(art);
    if (!key) continue;
    for (const r of rows) {
      if (r.key !== key) continue;
      const p = art.querySelector(`.mgl[data-ci="${r.ci}"]`);
      if (p instanceof HTMLElement && (p.textContent || '').replace(/[^א-ת]/g, '').startsWith(r.chk)) out.push(p);
    }
  }
  return out;
}

/** Marks the passages of the rows in the commentaries' windows, each brought into its window's view. */
function eshAnMarkPassages(rows: EshAnRow[], scroll: boolean): void {
  for (const p of eshAnPassages(rows)) {
    p.classList.add('es-anc');
    if (scroll) p.scrollIntoView({ block: 'nearest' });
  }
}

/** The line of the Gemara shown now that holds a row of this commentary's passage. */
function eshAnLineOf(key: string, ci: number): { line: Element; rows: EshAnRow[] } | null {
  const cur = document.querySelector(`#baseText .v[data-i="${MG.cur}"]`);
  const lines = [cur, ...Array.from(document.querySelectorAll('#baseText .v'))];
  for (const line of lines) {
    if (!line) continue;
    const rows = eshAnRows(line).filter(r => r.key === key && r.ci === ci);
    if (rows.length) return { line, rows };
  }
  return null;
}

/** Brings the words marked in the text into its window, when they are not in it. */
function eshAnBring(w: Element): void {
  const box = document.getElementById('baseText');
  if (!box) return;
  const r = w.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (r.top >= b.top && r.bottom <= b.bottom) return;
  // the text follows the passage at its top: not while it is brought to these words
  MG.follow = false;
  setTimeout(() => { MG.follow = true; }, 500);
  box.scrollTop += r.top - b.top - box.clientHeight * 0.3;
}

/** A click on a word of the Gemara, or on a commentary's passage. */
function eshAnClick(ev: MouseEvent): void {
  const t = ev.target;
  if (!(t instanceof Element) || !document.body.classList.contains('eshshas')) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const pass = t.closest('.mgl[data-ci]');
  const art = pass ? pass.closest('.mgc[data-cid]') : null;
  if (pass && art) {
    const key = eshAnKeyOf(art);
    eshAnClear();
    ESH_AN.line = -1;
    ESH_AN.rows = [];
    if (!key) return;
    const at = eshAnLineOf(key, Number(pass.getAttribute('data-ci')));
    if (!at) return;
    pass.classList.add('es-anc');
    const w = eshAnMarkWords(at.line, at.rows);
    if (w) eshAnBring(w);
    return;
  }
  const line = t.closest('#baseText .v[data-i]');
  const k = ESH_AN_AT.ev === ev ? ESH_AN_AT.k : -1;
  if (!line || t.closest('a,sup,button')) return;
  eshAnClear();
  ESH_AN.line = -1;
  ESH_AN.rows = [];
  const rows = eshAnRows(line);
  if (!rows.length || k < 0) return;
  const mine = rows.filter(r => r.s <= k && k <= r.e);
  if (!mine.length) return;
  ESH_AN.line = Number(line.getAttribute('data-i'));
  ESH_AN.rows = mine;
  // nothing is painted in the text for a click on a word (the owner's wish, Dec 23 2026): only its passages beside it
  eshAnMarkPassages(mine, true);
}
/** The word under the click, found before anything else hears it: choosing the passage (`mgSelect`, the text's own
    listener) draws the commentaries' windows, and the text may move under the mouse before the click comes back up. */
const ESH_AN_AT: { ev: MouseEvent | null; k: number } = { ev: null, k: -1 };
function eshAnClickFirst(ev: MouseEvent): void {
  ESH_AN_AT.ev = ev;
  ESH_AN_AT.k = -1;
  const t = ev.target;
  if (!(t instanceof Element) || !document.body.classList.contains('eshshas')) return;
  const line = t.closest('#baseText .v[data-i]');
  if (line && line.querySelector('.es-an')) ESH_AN_AT.k = eshAnWordAt(line, t, ev.clientX, ev.clientY);
}
document.addEventListener('click', eshAnClickFirst, true);
document.addEventListener('click', eshAnClick);

/** After the commentaries' windows are drawn again (`mgComms`): the marks of the word chosen, when its line is still the place. */
function eshAnAfter(): void {
  if (ESH_AN.line < 0) return;
  if (ESH_AN.line !== MG.cur) { eshAnClear(); ESH_AN.line = -1; ESH_AN.rows = []; return; }
  const line = document.querySelector(`#baseText .v[data-i="${ESH_AN.line}"]`);
  if (!line) return;
  eshAnClear();
  eshAnMarkPassages(ESH_AN.rows, true);
}
