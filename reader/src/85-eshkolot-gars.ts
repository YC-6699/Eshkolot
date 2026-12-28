/* The readings of the manuscripts on the words of the Bavli of the library "אשכולות" (the owner's wish, Dec 2026:
   "a gentle mark on a word that the manuscripts read otherwise, and a click on it opens the apparatus in place").
   The places are in the text itself, made with it (`eshkolot-library/fixes`), at a line's end:
   `<span class="es-gr" data-g="s-e:daf.seg.from-to:k …">` — the first and last word of the line (counted as the
   word anchors count them, `eshAnUnits`) that a run of the apparatus of the tool הכי גרסינן speaks of, the run's
   place in that tool's data with Vilna as the base (the daf, its passage, its word places), and how many of the
   main witnesses read one other reading there, counted out of six (spelling, abbreviations, ה׳ / יי and a prefix ו / ד
   are not counted as readings). The main witnesses are the tractate's printings and whole manuscripts, not the
   fragments; a tractate has from three to eleven of them, so 3 always means half of those that have the passage, and
   never one witness alone.
   No text of those witnesses is in the book: the readings themselves come from the tool's data when a mark is
   clicked, and while those are not on the computer the click offers to download them.
   `S.shasGr`: which places are marked — 'main' (the default: half of the main witnesses or more read otherwise),
   'more' (a third or more), 'all' (every reading, fragments too) or 'off'. Only while the tool is turned on. */

interface EshGrRow {
  s: number;
  e: number;
  daf: string;
  si: number;
  from: number;
  to: number;
  k: number;
}

/** The marks drawn now, and the place clicked (found before the text can move under the mouse). The marks are static
    ranges: the browser goes over every live one at each change of the page, and a tractate being scrolled has thousands. */
const ESH_GR: { ranges: StaticRange[]; els: Element[]; at: { ev: MouseEvent | null; line: Element | null; k: number }; units: Map<string, unknown>; raf: number } = {
  ranges: [], els: [], at: { ev: null, line: null, k: -1 }, units: new Map(), raf: 0,
};

/** The least number of main witnesses a place needs to be marked, by the setting; -1 = no marks. */
function eshGrMin(): number {
  if (!TOOLS.on('garsinan')) return -1;
  const v = S.shasGr || 'main';
  return v === 'off' ? -1 : v === 'all' ? 0 : v === 'more' ? 2 : 3;
}

/** The places of the apparatus a line of the Gemara holds. */
function eshGrRows(line: Element): EshGrRow[] {
  const out: EshGrRow[] = [];
  for (const sp of Array.from(line.querySelectorAll('.es-gr'))) {
    for (const it of (sp.getAttribute('data-g') || '').split(' ')) {
      const m = /^(\d+)-(\d+):([^.]+)\.(\d+)\.(\d+)-(\d+):(\d+)$/.exec(it);
      if (m) out.push({ s: Number(m[1]), e: Number(m[2]), daf: m[3] || '', si: Number(m[4]), from: Number(m[5]), to: Number(m[6]), k: Number(m[7]) });
    }
  }
  return out;
}

/** The lines of the Gemara shown now that hold such places: the text alone, or in the view of many texts. */
function eshGrLines(): Element[] {
  return Array.from(document.querySelectorAll('#main .plain>p[data-i], #baseText .v[data-i]')).filter(l => l.querySelector('.es-gr'));
}

/** Draws the marks of every line shown (again: after the text is drawn, and when the setting changes). */
function eshGrDraw(): void {
  CSS.highlights.delete('es-gr');
  for (const el of ESH_GR.els) el.classList.remove('es-grw');
  ESH_GR.ranges = [];
  ESH_GR.els = [];
  const min = eshGrMin();
  if (min < 0 || !document.body.classList.contains('eshshas')) return;
  for (const line of eshGrLines()) {
    const rows = eshGrRows(line).filter(r => r.k >= min);
    if (!rows.length) continue;
    const us = eshAnUnits(line);
    const done = new Set<number>();
    for (const r of rows) {
      for (let k = r.s; k <= r.e; k++) {
        const u = us[k];
        if (!u || done.has(k)) continue;
        done.add(k);
        if ('el' in u) { u.el.classList.add('es-grw'); ESH_GR.els.push(u.el); continue; }
        ESH_GR.ranges.push(new StaticRange({ startContainer: u.sn, startOffset: u.so, endContainer: u.en, endOffset: u.eo }));
      }
    }
  }
  if (ESH_GR.ranges.length) CSS.highlights.set('es-gr', new Highlight(...ESH_GR.ranges));
}

/** Draws them once the page has changed (the text is drawn, or more of it comes as it is scrolled). */
function eshGrSoon(): void {
  if (ESH_GR.raf || !document.body.classList.contains('eshshas')) return;
  ESH_GR.raf = requestAnimationFrame(() => { ESH_GR.raf = 0; eshGrDraw(); });
}
new MutationObserver(muts => {
  if (!document.body.classList.contains('eshshas')) return;
  // only a change of the text itself: not the marks of a commentary's window, nor the popover
  if (muts.some(m => m.target instanceof Element && !!m.target.closest('.plain, #baseText') && !(m.target instanceof Element && m.target.closest('.mgc')))) eshGrSoon();
}).observe(document.documentElement, { childList: true, subtree: true });

/** The word clicked, found before anything else hears the click (the view of many texts draws its windows anew). */
function eshGrClickFirst(ev: MouseEvent): void {
  ESH_GR.at = { ev, line: null, k: -1 };
  const t = ev.target;
  if (!(t instanceof Element) || eshGrMin() < 0 || !document.body.classList.contains('eshshas')) return;
  const line = t.closest('#main .plain>p[data-i], #baseText .v[data-i]');
  if (!line || !line.querySelector('.es-gr')) return;
  ESH_GR.at = { ev, line, k: eshAnWordAt(line, t, ev.clientX, ev.clientY) };
}
document.addEventListener('click', eshGrClickFirst, true);

/** The book's name in the tool's data. */
function eshGrBook(): string {
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  return f ? f.title.replace(/^(תלמוד בבלי|בבלי)\s+/, '').replace(/^מסכת\s+/, '') : '';
}

/** The unit of a daf with Vilna as its base (the places of the marks are counted so, whatever base the tool has). */
async function eshGrUnit(daf: string): Promise<unknown> {
  const key = eshGrBook() + '|' + daf;
  const had = ESH_GR.units.get(key);
  if (had) return had;
  const r: unknown = await grCall('garsinan_find', { corpus: 'bavli', book: eshGrBook(), label: daf });
  const id = r && typeof r === 'object' && 'id' in r ? Number(r.id) : 0;
  if (!id) return null;
  const u: unknown = await grCall('garsinan_unit', { id, bases: ['וילנא'] });
  if (ESH_GR.units.size > 20) { const first = ESH_GR.units.keys().next().value; if (first !== undefined) ESH_GR.units.delete(first); }
  ESH_GR.units.set(key, u);
  return u;
}

/** The popover of the readings of the places of a word: each run as in the tool's apparatus. */
async function eshGrPop(anchor: { getBoundingClientRect(): DOMRect }, rows: EshGrRow[]): Promise<void> {
  if (!GR.st) await grStatus();
  if (!grReady()) {
    const st: unknown = GR.st;
    const busy = !!st && typeof st === 'object' && 'busy' in st && !!st.busy;
    const p = grPopAt(anchor, `<h4>חילופי נוסח</h4><p class="esgrp">${busy ? 'מוריד את נתוני הנוסחאות…' : 'הנוסחאות שבכתבי היד ובדפוסים באות מהכלי "הכי גרסינן". כדי לראות אותן יש להוריד את נתוניו (כ־40 מ"ב), פעם אחת.'}</p>${busy ? '' : '<button class="setbtn pri" id="esGrGet">הורדה</button>'}`);
    const b = p.querySelector('#esGrGet');
    if (b instanceof HTMLElement) b.onclick = () => { grPopClose(); void grCheck(true); };
    return;
  }
  let u: unknown = null;
  try { u = await eshGrUnit(rows[0] ? rows[0].daf : ''); } catch (e) { u = null; }
  const unit = eshGrUnitOf(u);
  if (!unit) { grPopAt(anchor, '<h4>חילופי נוסח</h4><p class="esgrp">לא נמצאו נוסחאות לדף זה.</p>'); return; }
  const ents: string[] = [];
  for (const r of rows) {
    const s = unit.segs[r.si];
    const run = s ? s.a.find(a => a[0] === r.from && a[1] === r.to) : undefined;
    if (!run) continue;
    const [, , lemma, vars] = run;
    const vs = vars.filter(v => !(v[2] && grHide()));
    if (!vs.length) continue;
    const one = (v: [string, number, number, number[]]): string => {
      const [t, kind, minor, wits] = v;
      const txt = kind === 1 ? '<i>חסר</i>' : kind === 2 ? `<i>נוסף אחריו:</i> <span class="grvt">${grWord(t, 0)}</span>` : `<span class="grvt">${grWord(t, 0)}</span>`;
      return `<span class="grav${minor ? ' m' : ''}">${txt} <span class="gras">${grWitList(unit, wits)}</span></span>`;
    };
    ents.push(`<div class="grae"><span class="gral">${esc(lemma || 'בראש הקטע')}</span> ] ${vs.map(one).join('<span class="grasep">|</span>')}</div>`);
  }
  const p = grPopAt(anchor, `<h4>חילופי נוסח · דף ${esc(rows[0] ? rows[0].daf : '')}</h4><div class="grapp esgrapp">${ents.join('') || '<div class="grempty">אין חילופים</div>'}</div><button class="grbtn" id="esGrAll">כל נוסחאות הדף</button>`);
  const all = p.querySelector('#esGrAll');
  if (all instanceof HTMLElement) all.onclick = () => { grPopClose(); ST.mode = 'syn'; go(place({ m: 'syn' })); };
}

interface EshGrUnitData {
  wits: { n: string; s?: string }[];
  base: number;
  segs: { a: [number, number, string, [string, number, number, number[]][]][] }[];
}
/** The unit as the engine gives it, when it is one. */
function eshGrUnitOf(u: unknown): EshGrUnitData | null {
  if (!u || typeof u !== 'object' || !('segs' in u) || !Array.isArray(u.segs) || !('wits' in u) || !Array.isArray(u.wits)) return null;
  const segs = u.segs.map((s: unknown) => ({ a: s && typeof s === 'object' && 'a' in s && Array.isArray(s.a) ? s.a : [] }));
  return { wits: u.wits, base: 'base' in u ? Number(u.base) : 0, segs };
}

/** A click on a marked word: its readings, beside it. */
function eshGrClick(ev: MouseEvent): void {
  const at = ESH_GR.at;
  if (at.ev !== ev || !at.line || at.k < 0) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const min = eshGrMin();
  const rows = eshGrRows(at.line).filter(r => r.k >= min && r.s <= at.k && at.k <= r.e);
  if (!rows.length) return;
  const u = eshAnUnits(at.line)[at.k];
  if (!u) return;
  let anchor: { getBoundingClientRect(): DOMRect };
  if ('el' in u) anchor = u.el;
  else { const g = document.createRange(); g.setStart(u.sn, u.so); g.setEnd(u.en, u.eo); anchor = g; }
  void eshGrPop(anchor, rows);
}
document.addEventListener('click', eshGrClick);

SET_MORE.push(secs => {
  setAt(secs, 'text/bavli').push(sel('shasGr', 'סימון חילופי נוסח', 'מילים שכתבי היד גורסים אחרת. לחיצה על מילה מסומנת מראה את הנוסחאות.',
    [['main', 'עיקריים'], ['more', 'רבים'], ['all', 'כולם'], ['off', 'ללא']], { get: () => S.shasGr || 'main', kw: 'נוסחאות כתבי יד הכי גרסינן גמרא' }));
});
