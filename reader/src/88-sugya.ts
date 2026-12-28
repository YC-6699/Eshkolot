/* The structure of the sugya, beside the Bavli of the library "אשכולות" (the owner's wish, Dec 2026: "very important";
   a side panel as the PDF viewer has, the place of the text view's old one). The structure is in the text itself,
   made with it (`eshkolot-library/fixes`): an empty `span.es-sg` at the start of every paragraph, with
   - `data-k` the step's kind, by the term it opens with (תא שמע → ראיה, מיתיבי / והתניא → קושיא, לא קשיא / אלא → תירוץ,
     מאי טעמא / מנא הני מילי → שאלה, תיובתא / תיקו / והלכתא → הכרעה, תנו רבנן / תניא → ברייתא, אמר רב… → מימרא …;
     a paragraph whose opening is none of them has no kind), `m` / `g` מתניתין / גמרא, `l` the Mishna's words a
     discussion opens with, `x` the הדרן;
   - `data-h` the sugya's title, where a sugya begins.
   The chapters are the text's own `span.es-pk`. The panel lists the chapters, in each the mishna, the gemara and its
   sugyot, and under the sugya being read its steps; a click goes to the paragraph and marks it for a moment, and while
   the text is scrolled the panel follows it. `S.sgPanel` keeps it open. */

/** A step: a paragraph that begins with an es-sg. */
interface SgStep { i: number; j: number; k: string; h: string; words: string; ch: number }
/** A sugya: its title (or the Mishna's words it opens with) and its steps. */
interface SgSugya { title: string; lemma: boolean; kind: '' | 'm' | 'g' | 'x'; steps: SgStep[]; ch: number; daf: string }
/** A chapter: its number and name, and its sugyot. */
interface SgChapter { n: number; name: string; sug: SgSugya[] }
/** The parsed book, as far as this part reads it. */
interface SgBook { E: { html?: string; h?: unknown; raw?: number }[]; units: { start: number; title?: string }[]; sgData?: SgChapter[] | null }

/** The names of the kinds, on their small labels. */
const SG_KIND: Record<string, string> = {
  q: 'קושיא', t: 'תירוץ', r: 'ראיה', s: 'שאלה', h: 'הכרעה', b: 'ברייתא', a: 'מימרא', e: 'מעשה', f: 'גופא', l: 'דיבור המתחיל',
};
const SG_ORD = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שביעי', 'שמיני', 'תשיעי', 'עשירי'];

/** The panel's state: the book it shows, the step read now, the step to mark once the text is drawn. */
const SG: { f: Reader.Book | null; b: SgBook | null; cur: number; flat: SgStep[]; open: Set<number>; raf: number; mark: { i: number; j: number; t: number; old: Element | null } | null; quiet: number } = {
  f: null, b: null, cur: -1, flat: [], open: new Set(), raf: 0, mark: null, quiet: 0,
};

/** The first words of what follows a mark in a line's HTML, as plain text. */
function sgWords(html: string, n: number): string {
  const t = html.replace(/<span class="es-(?:sg|pk|an|gr|kt|kj)"[^>]*><\/span>/g, ' ').replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/[\u0591-\u05C7]/g, '').replace(/\s+/g, ' ').trim();
  const w = t.split(' ').filter(Boolean);
  return w.slice(0, n).join(' ') + (w.length > n ? '…' : '');
}

/** The book's structure, from its lines (made once, kept on the parsed book). */
function sgData(b: SgBook): SgChapter[] {
  if (b.sgData !== undefined && b.sgData !== null) return b.sgData;
  const chs: SgChapter[] = [];
  let ch: SgChapter | null = null, sug: SgSugya | null = null, daf = '';
  const unitTitles = b.units.map(u => ({ start: u.start, title: u.title || '' }));
  let ui = 0;
  const mark = /<span class="es-(sg|pk)"((?: data-[a-z]="[^"]*")*)><\/span>/g;
  b.E.forEach((e, i) => {
    while (ui < unitTitles.length && (unitTitles[ui]?.start ?? Infinity) <= i) { daf = (unitTitles[ui]?.title || '').replace(/^דף\s+/, ''); ui++; }
    const html = e.html;
    if (e.h || !html || (!html.includes('es-sg') && !html.includes('es-pk'))) return;
    const ms = Array.from(html.matchAll(mark));
    // a chapter's mark right after a paragraph's: the paragraph is the chapter's first
    for (let q = 0; q + 1 < ms.length; q++) {
      const a = ms[q], c = ms[q + 1];
      if (a && c && a[1] === 'sg' && c[1] === 'pk' && (a.index ?? 0) + a[0].length === c.index) { ms[q] = c; ms[q + 1] = a; }
    }
    let j = 0;
    for (const m of ms) {
      const at: Record<string, string> = {};
      for (const x of (m[2] || '').matchAll(/ data-([a-z])="([^"]*)"/g)) at[x[1] || ''] = unesc(x[2] || '');
      if (m[1] === 'pk') {
        ch = { n: chs.length + 1, name: at.p || '', sug: [] };
        chs.push(ch);
        sug = null;
        continue;
      }
      if (!ch) { ch = { n: 1, name: '', sug: [] }; chs.push(ch); }
      const k = at.k || '', h = at.h || '';
      const st: SgStep = { i, j: j++, k, h, words: sgWords(html.slice((m.index ?? 0) + m[0].length), 8), ch: ch.n };
      const kind = k === 'm' || k === 'g' || k === 'x' ? k : '';
      if (kind || h || k === 'l' || !sug) {
        sug = { title: h || (k === 'l' ? sgWords(html.slice((m.index ?? 0) + m[0].length), 6) : ''), lemma: k === 'l' && !h, kind, steps: [], ch: ch.n, daf };
        ch.sug.push(sug);
      }
      sug.steps.push(st);
      // the gemara's label is a sugya of its own only when no title begins with it
      if (kind === 'g' && h) { sug.kind = ''; ch.sug.splice(ch.sug.length - 1, 0, { title: '', lemma: false, kind: 'g', steps: [], ch: ch.n, daf }); }
    }
  });
  b.sgData = chs;
  return chs;
}

/** Whether a book has the structure in its text. */
function sgHas(f: Reader.Book | null | undefined, b: SgBook | null | undefined): boolean {
  return !!f && !!b && eshShasBook(f) && b.E.some(e => !!e.html && e.html.includes('class="es-sg"'));
}

/** The button "מבנה הסוגיה" on the book's bar, and the panel drawn for the book shown (from `renderBar`). */
function sgBarButton(f: Reader.Book, b: SgBook): void {
  const ok = sgHas(f, b) && ['plain', 'mg', 'one', 'dbl'].includes(ST.mode || '');
  if (!ok) { sgClose(true); return; }
  const more = $('#bMore5');
  const grp = more ? more.parentNode : null;
  if (grp) {
    const bt = document.createElement('button');
    bt.className = 'bt tg' + (S.sgPanel ? '' : ' off');
    bt.id = 'bSg5';
    bt.textContent = 'מבנה הסוגיה';
    bt.title = 'מבנה הסוגיות: הפרקים, המשניות והסוגיות, ושלבי הסוגיה הנלמדת';
    bt.onclick = () => { S.sgPanel = !S.sgPanel; save(); sgBarButton(f, b); };
    const old = $('#bSg5');
    if (old) old.replaceWith(bt); else grp.insertBefore(bt, grp.querySelector('.modes5') || $('#bMore5'));
  }
  if (!S.sgPanel) { sgClose(false); return; }
  sgDraw(f, b);
}

/** The panel's slide under way, and whether it leaves. */
const SG_SLIDE: { run: Animation | null; out: boolean } = { run: null, out: false };

/** Slides the panel in or out at the text's edge. While it moves, what is beyond the stage is cut (`sgslide`), so it
    comes from behind the library's panel and never passes over it. */
function sgSlide(p: HTMLElement, out: boolean): void {
  sgSlideStop();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { if (out) p.remove(); return; }
  document.body.classList.add('sgslide');
  const off = { transform: 'translateX(100%)' }, on = { transform: 'none' };
  const run = p.animate(out ? [on, off] : [off, on], out
    ? { duration: 180, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' }
    : { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  SG_SLIDE.run = run;
  SG_SLIDE.out = out;
  run.onfinish = () => { if (SG_SLIDE.run !== run) return; if (out) p.remove(); sgSlideStop(); };
}

/** Ends a slide under way at once: a panel opened again while it leaves stays. */
function sgSlideStop(): void {
  const run = SG_SLIDE.run;
  SG_SLIDE.run = null;
  SG_SLIDE.out = false;
  document.body.classList.remove('sgslide');
  if (run) run.cancel();
}

/** Takes the panel away (`quiet`: no slide, the book shown has none). */
function sgClose(quiet: boolean): void {
  const p = document.getElementById('sgPanel');
  document.body.classList.remove('sgopen');
  if (!p) return;
  if (quiet) { sgSlideStop(); p.remove(); return; }
  if (!SG_SLIDE.out) sgSlide(p, true);
}

/** Draws the panel for the book shown. */
function sgDraw(f: Reader.Book, b: SgBook): void {
  const stage = document.getElementById('stage'), main = document.getElementById('main');
  if (!stage || !main) return;
  let p = document.getElementById('sgPanel');
  const isNew = !p || SG_SLIDE.out;
  if (!p) {
    p = document.createElement('aside');
    p.id = 'sgPanel';
    stage.appendChild(p);
  }
  const chs = sgData(b);
  if (SG.b !== b) { SG.open.clear(); SG.cur = -1; }
  SG.f = f; SG.b = b;
  SG.flat = [];
  for (const c of chs) for (const s of c.sug) SG.flat.push(...s.steps);
  p.style.top = main.offsetTop + 'px';
  let n = 0;
  const html = chs.map(c => {
    const sugs = c.sug.map(s => {
      const first = n;
      n += s.steps.length;
      if (s.kind === 'g') return `<div class="sgg">גמרא</div>`;
      if (s.kind === 'x') return `<button class="sgx" data-n="${first}">הדרן</button>`;
      if (s.kind === 'm') return `<button class="sgm" data-n="${first}"><b>מתניתין</b> <span>${esc(s.title || s.steps[0]?.words || '')}</span></button>`;
      const steps = s.steps.map((st, q) => {
        const lab = SG_KIND[st.k];
        return `<button class="sgst" data-n="${first + q}">${lab ? `<span class="sgk k-${st.k}">${lab}</span>` : ''}<span>${esc(st.words)}</span></button>`;
      }).join('');
      const t = s.title || s.steps[0]?.words || '';
      return `<div class="sgs" data-s="${first}" data-e="${n}"><button class="sgt${s.lemma ? ' lem' : ''}" data-n="${first}"><span>${esc(t)}</span><small>${esc(s.daf)}</small></button><div class="sgsteps">${steps}</div></div>`;
    }).join('');
    const name = (c.n <= SG_ORD.length ? 'פרק ' + SG_ORD[c.n - 1] : 'פרק ' + heb(c.n)) + (c.name ? ' · ' + c.name : '');
    return `<section class="sgc"><h4>${esc(name)}</h4>${sugs}</section>`;
  }).join('');
  const was = p.querySelector('.sgbody');
  const top = was instanceof HTMLElement ? was.scrollTop : 0;
  p.innerHTML = `<div class="sghead"><b>מבנה הסוגיה</b><button class="sidebtn" id="sgX" title="סגירה">${ICON('close')}</button></div><div class="sgbody">${html}</div>`;
  const x = p.querySelector('#sgX');
  if (x instanceof HTMLElement) x.onclick = () => { S.sgPanel = false; save(); const bt = $('#bSg5'); if (bt) bt.classList.add('off'); sgClose(false); };
  for (const bt of Array.from(p.querySelectorAll<HTMLElement>('[data-n]'))) {
    bt.onclick = ev => {
      const st = SG.flat[Number(bt.dataset.n)];
      if (!st) return;
      const s = bt.closest('.sgs');
      if (s instanceof HTMLElement && bt.classList.contains('sgt')) SG.open.add(Number(s.dataset.s));
      sgGo(st, ev.ctrlKey || ev.metaKey);
    };
  }
  const nb = p.querySelector('.sgbody');
  if (nb instanceof HTMLElement && top) nb.scrollTop = top;
  document.body.classList.add('sgopen');
  if (isNew) sgSlide(p, false);
  const keep = SG.cur;
  SG.cur = -1;
  const m = SG.mark;
  if (m) sgSetCur(SG.flat.findIndex(st => st.i === m.i && st.j === m.j));
  else if (keep >= 0 && SG.b === b && performance.now() - SG.quiet < 400) sgSetCur(keep);
  else sgFollow();
}

/** Goes to a step: its line, then the paragraph marked a moment. */
function sgGo(st: SgStep, newTab: boolean): void {
  const b = SG.b, f = SG.f;
  if (!b || !f) return;
  const e = b.E[st.i];
  if (!e) return;
  // (the line's key, not its number: a line marked as found would hide the paragraph marked here)
  const prm = place({ u: unitIndexOfEntry(b, st.i), k: lineKey(b, e) });
  if (newTab) { openInNewTab(prm); return; }
  SG.mark = { i: st.i, j: st.j, t: performance.now(), old: sgLineEl(st.i) };
  sgSetCur(SG.flat.indexOf(st));
  go(prm);
  sgMarkSoon();
}

/** The element of a line shown now, in the text alone or in the view of many texts. */
function sgLineEl(i: number): Element | null {
  return document.querySelector(`#main .plain>p[data-i="${i}"], #baseText .v[data-i="${i}"]`);
}

/** The paragraph of a step in its line, as a range: from its mark to the next paragraph's. */
function sgRange(line: Element, j: number): Range | null {
  const ms = Array.from(line.querySelectorAll('.es-sg'));
  const a = ms[j];
  if (!a) return null;
  const r = document.createRange();
  r.setStartAfter(a);
  const nexts = Array.from(line.querySelectorAll('.es-sg, .es-kt'));
  const after = nexts.find(x => x !== a && (a.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING));
  if (after) r.setEndBefore(after); else r.setEnd(line, line.childNodes.length);
  return r;
}

/** Marks the paragraph gone to once its line is drawn (for two seconds at most). */
function sgMarkSoon(): void {
  const m = SG.mark;
  if (!m) return;
  const line = sgLineEl(m.i);
  if (!line || (line === m.old && performance.now() - m.t < 2000)) {
    if (performance.now() - m.t < 2000) requestAnimationFrame(sgMarkSoon); else SG.mark = null;
    return;
  }
  SG.mark = null;
  const r = sgRange(line, m.j);
  if (!r) return;
  // its start where the panel reads the step being read (`sgNow`), so the panel stays on it
  const a = line.querySelectorAll('.es-sg')[m.j];
  const box = line.closest('#baseText') || document.getElementById('main');
  if (a && box) {
    const br = box.getBoundingClientRect();
    box.scrollTop += a.getBoundingClientRect().top - (br.top + sgReadY(br)) + 12;
  }
  SG.quiet = performance.now();
  CSS.highlights.set('es-sgcur', new Highlight(r));
  setTimeout(() => { CSS.highlights.delete('es-sgcur'); }, 1800);
}

/** The step read now: the last paragraph that begins above the text's top (a third of the way down). */
function sgNow(): number {
  const lines = Array.from(document.querySelectorAll('#main .plain>p[data-i], #baseText .v[data-i]'));
  if (!lines.length) return -1;
  const box = (document.querySelector('#baseText') || document.getElementById('main'))?.getBoundingClientRect();
  if (!box) return -1;
  const y = box.top + sgReadY(box);
  let bi = -1, bj = -1, lastI = -1;
  for (const l of lines) {
    if (!(l instanceof HTMLElement) || l.getBoundingClientRect().top > y) break;
    const i = Number(l.dataset.i);
    lastI = i;
    const ms = l.querySelectorAll('.es-sg');
    for (let j = 0; j < ms.length; j++) {
      const m = ms[j];
      if (m && m.getBoundingClientRect().top <= y) { bi = i; bj = j; }
    }
  }
  if (bi >= 0) return SG.flat.findIndex(st => st.i === bi && st.j === bj);
  // no paragraph begins above: the line at the top goes on with the last paragraph before it
  const first = lines[0];
  const at = lastI >= 0 ? lastI : first instanceof HTMLElement ? Number(first.dataset.i) : -1;
  let k = -1;
  SG.flat.forEach((st, q) => { if (st.i <= at) k = q; });
  return k;
}

/** The panel follows the reading: the step read now is marked, its sugya open. */
function sgFollow(): void {
  const p = document.getElementById('sgPanel');
  if (!p || !SG.b) return;
  if (performance.now() - SG.quiet < 400) return;
  sgSetCur(sgNow());
}

/** How far below the text's top the passage being read is. */
function sgReadY(box: DOMRect): number {
  return Math.min(160, box.height / 3);
}

/** Marks a step as the one read now: its sugya open, both in view. */
function sgSetCur(k: number): void {
  const p = document.getElementById('sgPanel');
  if (!p || k === SG.cur || k < 0) return;
  SG.cur = k;
  for (const x of Array.from(p.querySelectorAll('.cur'))) x.classList.remove('cur');
  const st = p.querySelector(`.sgst[data-n="${k}"], .sgm[data-n="${k}"], .sgx[data-n="${k}"]`);
  let s: Element | null = null;
  for (const el of Array.from(p.querySelectorAll<HTMLElement>('.sgs'))) {
    if (Number(el.dataset.s) <= k && k < Number(el.dataset.e)) { s = el; break; }
  }
  for (const el of Array.from(p.querySelectorAll<HTMLElement>('.sgs.open'))) if (el !== s && !SG.open.has(Number(el.dataset.s))) el.classList.remove('open');
  if (s) { s.classList.add('open', 'cur'); }
  if (st) st.classList.add('cur');
  const show = st && s && s.classList.contains('open') ? st : (s || st);
  if (show instanceof HTMLElement && !p.matches(':hover')) {
    const body = p.querySelector('.sgbody');
    if (body instanceof HTMLElement) {
      const r = show.getBoundingClientRect(), br = body.getBoundingClientRect();
      if (r.top < br.top + 30 || r.bottom > br.bottom - 30) body.scrollTop += r.top - br.top - br.height / 3;
    }
  }
}

/** Follows the scrolling of the text, once a frame. */
function sgScroll(ev: Event): void {
  if (!document.body.classList.contains('sgopen') || SG.raf) return;
  const t = ev.target;
  if (t instanceof Element && t.closest('#sgPanel, .mgc')) return;
  SG.raf = requestAnimationFrame(() => { SG.raf = 0; sgFollow(); });
}
document.addEventListener('scroll', sgScroll, true);
