/* The passage of the Bavli of the library "אשכולות" in the view of many texts is OUR paragraph, never Otzaria's line
   (the owner's rule, Dec 2026: "the division of ours is the only one; Otzaria's is void"). The text is still made of
   Otzaria's lines (`span.v[data-i]`: every link counts them), and a paragraph begins where a line does not go on with
   the one before it (`span.es-kj`) and at every `span.es-kt` inside a line, so a paragraph is pieces of one or more
   lines and a line may hold pieces of several paragraphs. After the text is drawn `eshPgWrap` puts each piece in a
   `span.vp[data-pg]` (the marks `es-kj` / `es-kt` stay between the pieces, as the styles of `shell.html` read them),
   and then:
   - the passage chosen (`mgSelect`) is a paragraph: all its pieces are painted (`.vp.cur`), not the line;
   - what is written on it (`mgComms`) is what is written on every line it has a piece of (`eshPgKeys`), and of
     Rashi and Tosafot, whose passages point at their very words (85-eshkolot-anchors.ts), a passage whose words are
     in another paragraph of a shared line is left out (`eshPgTrim`);
   - ↑ ↓ step a paragraph (`eshPgStep`), and a right click chooses the paragraph (`eshPgRange`).
   This holds whether the paragraphs are shown as paragraphs or not (`S.shasKt`: off, the whole text is one block). */

/** The paragraph chosen now (-1 = none, or the text has no paragraphs of ours). */
const ESH_PG: { cur: number } = { cur: -1 };

/** Whether the text shown has our paragraphs. */
function eshPgOn(): boolean {
  const t = document.getElementById('baseText');
  return !!t && t.classList.contains('haspg');
}

/** Puts the pieces of the paragraphs of every line in their `span.vp`. An amud that joins the run is cut before it is
    put into the page (85-eshkolot-flow.ts), so the words of a text already shown are not moved about. */
function eshPgCut(root: Element): void {
  for (const v of Array.from(root.querySelectorAll('.v[data-i]'))) {
    if (!v.querySelector(':scope > .vp')) {
      let piece: HTMLElement | null = null;
      for (const c of Array.from(v.childNodes)) {
        const cl = c instanceof Element ? c.classList : null;
        if (cl && cl.contains('es-kj') && c === v.firstChild) continue;
        if (cl && cl.contains('es-kt')) { piece = null; continue; }
        if (!piece) { piece = document.createElement('span'); piece.className = 'vp'; v.insertBefore(piece, c); }
        piece.appendChild(c);
      }
    }
  }
}

/** Numbers the paragraphs, their pieces cut; from `mgDrawText`, after the text is in the page. */
function eshPgWrap(): void {
  const t = document.getElementById('baseText');
  if (!t) return;
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const on = eshShasBook(f) && !t.classList.contains('grid') && !document.querySelector('#mg2.inline');
  t.classList.toggle('haspg', on);
  if (!on) { ESH_PG.cur = -1; return; }
  eshPgCut(t);
  // a paragraph's number is its place: the line it begins in and the piece of that line, so it stays the same when
  // more of the text is put in before it (85-eshkolot-flow.ts); a first piece whose paragraph began before the text
  // drawn takes its own line's
  const was = t.querySelector('.vp.cur');
  let pg = -1;
  let broke = false;   // the line before ended with a break
  for (const v of Array.from(t.querySelectorAll('.v[data-i]'))) {
    const i = Number(v.getAttribute('data-i'));
    const cont = !!v.firstElementChild && v.firstElementChild === v.firstChild && v.firstElementChild.classList.contains('es-kj');
    let k = 0;
    for (const piece of Array.from(v.querySelectorAll(':scope > .vp'))) {
      if (!(k === 0 && cont && pg >= 0 && !broke)) pg = i * 64 + Math.min(k, 63);
      if (piece.getAttribute('data-pg') !== String(pg)) piece.setAttribute('data-pg', String(pg));
      k++;
    }
    const last = v.lastElementChild;
    broke = !!last && last.classList.contains('es-kt');
  }
  if (was) ESH_PG.cur = Number(was.getAttribute('data-pg'));
  eshPgPaint();
}

/** The pieces of a paragraph. */
function eshPgPieces(pg: number): HTMLElement[] {
  return pg < 0 ? [] : Array.from(document.querySelectorAll<HTMLElement>(`#baseText .vp[data-pg="${pg}"]`));
}

/** The paragraph of a piece that holds an element, or -1. */
function eshPgOf(el: Element | null): number {
  const p = el ? el.closest('.vp') : null;
  return p ? Number(p.getAttribute('data-pg')) : -1;
}

/** The paragraph a click is in (`mgSelect`'s `pg`), or -1. */
function eshPgAt(target: EventTarget | null): number {
  return eshPgOn() && target instanceof Element ? eshPgOf(target) : -1;
}

/** Paints the paragraph chosen. */
function eshPgPaint(): void {
  for (const x of Array.from(document.querySelectorAll('#baseText .vp.cur'))) x.classList.remove('cur');
  for (const x of eshPgPieces(ESH_PG.cur)) x.classList.add('cur');
}

/** A line was chosen (`mgSelect`): its paragraph is the one clicked (`pg`), the one already chosen when it has a
    piece of this line, or the line's first. */
function eshPgSelect(i: number, pg?: number): void {
  if (!eshPgOn()) { ESH_PG.cur = -1; return; }
  const mine = Array.from(document.querySelectorAll(`#baseText .v[data-i="${i}"] > .vp`)).map(x => Number(x.getAttribute('data-pg')));
  if (pg != null && pg >= 0 && mine.includes(pg)) ESH_PG.cur = pg;
  else if (!mine.includes(ESH_PG.cur)) ESH_PG.cur = mine[0] ?? -1;
  eshPgPaint();
}

/** The lines (their `data-i`) the paragraph chosen has a piece of, in order; empty when there is none. */
function eshPgLines(): number[] {
  const out: number[] = [];
  for (const p of eshPgPieces(ESH_PG.cur)) {
    const v = p.closest('.v[data-i]');
    const i = v ? Number(v.getAttribute('data-i')) : NaN;
    if (Number.isInteger(i) && !out.includes(i)) out.push(i);
  }
  return out;
}

/** The whole paragraph an element is in, as a range (a right click chooses it, `cpLine`); null where there is none. */
function eshPgRange(el: Element): Range | null {
  const ps = eshPgOn() ? eshPgPieces(eshPgOf(el)) : [];
  const first = ps[0], last = ps[ps.length - 1];
  if (!first || !last) return null;
  const r = document.createRange();
  r.setStartBefore(first);
  r.setEndAfter(last);
  return r;
}

/** ↑ ↓ (`mgStep`): the paragraph before or after; null when the text has no paragraphs of ours, false at the end. */
function eshPgStep(d: number): { i: number; pg: number } | false | null {
  if (!eshPgOn()) return null;
  const all: number[] = [];
  for (const x of Array.from(document.querySelectorAll('#baseText .vp'))) {
    const n = Number(x.getAttribute('data-pg'));
    if (all[all.length - 1] !== n) all.push(n);
  }
  const at = all.indexOf(ESH_PG.cur);
  const pg = at < 0 ? all[0] : all[at + d];
  if (pg == null) return false;
  const p = eshPgPieces(pg)[0];
  const v = p ? p.closest('.v[data-i]') : null;
  return v ? { i: Number(v.getAttribute('data-i')), pg } : false;
}

/** Brings the paragraph chosen to the text's upper part (`mgSelect` with `scroll`); false when there is none. */
function eshPgScroll(): boolean {
  const p = eshPgPieces(ESH_PG.cur)[0];
  const t = document.getElementById('baseText');
  if (!p || !t) return false;
  t.scrollTop += p.getBoundingClientRect().top - t.getBoundingClientRect().top - mgLead(t);
  return true;
}

/** After the commentaries' windows are drawn (`mgComms`): of Rashi and Tosafot on a line this paragraph shares with
    another, the passages whose words are all in the other paragraph are left out. A passage with no anchor stays. */
function eshPgTrim(): boolean {
  if (!eshPgOn() || ESH_PG.cur < 0) return false;
  const keep = new Set<Element>();
  const drop = new Set<Element>();
  for (const i of eshPgLines()) {
    const line = document.querySelector(`#baseText .v[data-i="${i}"]`);
    if (!line || line.querySelectorAll(':scope > .vp').length < 2) continue;
    const us = eshAnUnits(line);
    for (const r of eshAnRows(line)) {
      let here = false;
      for (let k = r.s; k <= r.e; k++) {
        const u = us[k];
        const el = !u ? null : 'el' in u ? u.el : u.sn.parentElement;
        if (el && eshPgOf(el) === ESH_PG.cur) { here = true; break; }
      }
      for (const p of eshAnPassages([r])) (here ? keep : drop).add(p);
    }
  }
  for (const p of drop) if (!keep.has(p)) p.classList.add('es-pgx');
  // a window left with nothing to show says so, as one that has nothing on the passage
  for (const art of Array.from(document.querySelectorAll('#mg2 .mgc[data-cid]'))) {
    const ls = Array.from(art.querySelectorAll('.mgl[data-ci]'));
    art.classList.toggle('es-pgnone', ls.length > 0 && ls.every(x => x.classList.contains('es-pgx')) && !art.querySelector('.mgz'));
  }
  return drop.size > 0;
}
