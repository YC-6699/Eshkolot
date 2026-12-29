/* The words of the verse in the window beside a commentary open as a book (85-base-beside.ts), in the books of the Bible
   (the owner's wish, Dec 29 2026): with Rashi open as a book, a click on a passage of his marks in the verse the words it
   speaks of, and a click on a word of the verse marks his passages on it; in Onkelos the word against its word. It is
   the other side of 85-word-links.ts: there the verse is the text and the passage in a window, here the passage is the
   text; the engine is asked the same question. A commentary on a commentary (מזרחי) has nothing here: it speaks of
   Rashi's words and not of the verse's (85-gloss-links.ts). */

/** The verses beside the commentary open, when they are shown and it speaks of their words. */
function baseWordsOf(): Reader.Book | null {
  const f = MG.f, t = baseOf(f);
  if (!f || !t || t.id == null || corpusOf(t) !== 'תנך' || glossOver(f.id ?? -1).length) return null;
  return glossShown().includes(t.id) ? t : null;
}

/** What the engine finds between a verse and the passages of the open book on it: by a line of the book (`i`: the verse
    it is on, or its first), or by the verse itself (`v`). */
async function baseAsk(t: Reader.Book, i: number, v?: number): Promise<{ on: number; r: Engine.WordLinks } | null> {
  const b = wlBook(), u = b && b.units[unitIndexOfEntry(b, i)];
  if (!b || !u || t.id == null) return null;
  const maps: WlMaps = await mgMapsOf(b, u), m = maps.get(t.id)?.m;
  if (!m) return null;
  const rows: { i: number; html: string; vs: number[] }[] = [];
  for (let n = u.start; n < u.end; n++) {
    const l = b.E[n], key = l && !l.h ? lineKey(b, l) : null;
    // (what stands on the whole chapter speaks of no word of a verse)
    if (!l || !key) continue;
    const vs = [...new Set(m.filter(covers5(key)).flatMap(x => x.idx))].sort((x, y) => x - y);
    if (vs.length) rows.push({ i: n, html: l.html, vs });
  }
  const on = v ?? rows.find(r => r.i === i)?.vs[0];
  if (on == null) return null;
  const text: WlBook = await loadBook(t.id, { quiet: true }), tu = text.units[unitIndexOfEntry(text, on)];
  if (!tu) return null;
  const lines: Engine.WordLine[] = [];
  for (let n = tu.start; n < tu.end; n++) { const l = text.E[n]; if (l && !l.h) lines.push({ i: n, html: l.html }); }
  const mine = rows.filter(r => r.vs.includes(on)).map((r): Engine.WordRow => {
    const last = r.vs[r.vs.length - 1] ?? on;
    return { i: r.i, html: r.html, on: r.vs.length > 1 ? [r.vs[0] ?? on, last] : null };
  });
  if (!mine.length || !lines.some(l => l.i === on)) return null;
  return { on, r: await DESK.call('word_links', { lines, at: on, books: [{ title: MG.f?.title || '', rows: mine }] }) };
}

/** Is this drawn word in the part of its line that a passage is? */
function baseInPart(line: Element, part: WlPart, u: WlUnit | undefined): boolean {
  const s = wlPartRange(line, part);
  if (!s || !u) return false;
  const r = document.createRange();
  r.setStart(s.startContainer, s.startOffset);
  r.setEnd(s.endContainer, s.endOffset);
  return r.isPointInRange(u.sn, u.so);
}

/** A click on a passage of the open commentary (its line `i`, the word `k` drawn in it): its words in the verse. */
async function baseMarks(t: Reader.Book, i: number, line: Element, us: WlUnit[], k: number): Promise<WlMark[]> {
  const a = await baseAsk(t, i), b = a?.r.books[0];
  if (!a || !b) return [];
  const ws = b.words.find(z => z.i === i), own = ws ? wlPlaces(ws.words, us).indexOf(k) : -1;
  return b.links.filter(l => l.c === i && (!ws || l.own === own) && (!l.part || baseInPart(line, l.part, us[k]))).flatMap(l => {
    const words = a.r.lines.find(z => z.i === l.i)?.words;
    return words ? Array.from({ length: l.e - l.s + 1 }, (_, n): WlMark => ({ id: t.id ?? -1, ci: l.i, own: l.s + n, words })) : [];
  });
}

/** A click on a word of the verse in its window: the passages of the open commentary on it, and in a targum its word. */
async function baseWord(t: Reader.Book, i: number, v: number, us: WlUnit[], k: number): Promise<void> {
  const n = WLINKS.n, a = await baseAsk(t, i, v), b = a?.r.books[0];
  if (!a || !b || n !== WLINKS.n) return;
  const line = a.r.lines.find(l => l.i === v), w = line ? wlPlaces(line.words, us).indexOf(k) : -1;
  if (w < 0) return;
  let first: Element | null = null;
  for (const l of b.links) {
    if (l.i !== v || w < l.s || w > l.e) continue;
    const p = document.querySelector(`#baseText .v[data-i="${l.c}"]`), ws = b.words.find(z => z.i === l.c);
    if (!p) continue;
    const x = l.own != null && ws ? wlPaint(p, ws.words, [[l.own, l.own]]) : wlMarkPassage(p, l.part);
    first = first || x;
  }
  if (first) eshAnBring(first);
}
