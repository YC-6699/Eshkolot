/* =====================================================================
   האשכול שלי ← ההערות שלי: the user's notes and highlights on the books (the owner's design, Dec 2026).
   A mark is some words of one passage of a book (down to one letter), with a colour (a highlight), a note, or both.
   It is kept by the engine (mine/marks.rs), never in the book; here it is drawn on the text and written.

   Where a mark stands: the passage's number in the book (`i`), the words themselves (`quote`) and a few tens of
   letters before and after them (`pre`, `post`). Only letters and digits count ("significant" letters, umSig): a
   book shown with or without niqqud, cantillation and punctuation shows the same marks. When the book's text changed
   (a newer file, a pack's update) the words are looked for again — in their passage, around it, then in the whole
   book — and a mark whose words are nowhere is NEVER deleted: it is `lost`, and listed as "המקום השתנה".
   That is decided on the book's own text only (umVerify), never on what a view happens to show.

   Drawing: whatever view draws a book's lines (`.v[data-i]`, `p[data-i]`; a commentary's lines in the view of many
   texts, `.mgl[data-ci]`), one observer sees the new lines and wraps the marked words (umScan): a highlight is
   `mark.um.umh`, the words of a note `span.um.umn` with a thin dotted line under them, always shown.

   A note is written in a small floating window (umWinOpen): it stays open while the book is scrolled, follows its
   words, and waits at the edge of the text when they are scrolled away; several may be open, each dragged and
   resized. Nothing is "saved": what is written is kept as it is typed; a window closed empty deletes its note.
   ===================================================================== */
type UMark = Engine.MineMark;
interface UmWin {
  m: UMark;
  el: HTMLElement;
  ta: HTMLTextAreaElement;
  /** where the user dragged it to, from its usual place beside its words */
  dx: number; dy: number;
  timer: number;
}
const UM: {
  /** the books that have marks (the engine's list); null = not asked yet */
  books: Set<string> | null;
  /** the marks of the books shown, by the book's path */
  by: Map<string, UMark[]>;
  asking: Map<string, Promise<UMark[]>>;
  /** bumped whenever a book's marks change: its lines are drawn again */
  ver: Map<string, number>;
  done: WeakMap<Element, string>;
  wins: Map<number, UmWin>;
  raf: number;
  tmp: number;
  /** a lost note waiting for the words the user will attach it to */
  attach: UMark | null;
  obs: MutationObserver | null;
  /** the words that were chosen when the menu opened */
  kept: UmSel | null;
  /** books whose text may have changed since their marks were looked for (a scan): looked for again when shown */
  stale: Set<string>;
} = { books: null, by: new Map(), asking: new Map(), ver: new Map(), done: new WeakMap(), wins: new Map(), raf: 0, tmp: 0, attach: null, obs: null, kept: null, stale: new Set() };
/** parts of a line that are not its text */
const UM_SKIP = 'sup.footnote-marker, i.footnote, .vn, .fnlist, .mgcnotes, .umx';
const UM_LINES = '#content .v[data-i], #content p[data-i]';
ICONS['topic'] = '<path d="M4 5h9l7 7-7 7H4z"/><circle cx="8.5" cy="12" r="1.2"/>';

/* ---------- the letters that count ---------- */
const umIsSig = (ch: string): boolean => /[\p{L}\p{N}]/u.test(ch);
function umSig(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) { const ch = s.charAt(i); if (umIsSig(ch)) out += ch; }
  return out;
}
/** the significant letters of a passage as the book has it, read exactly as a line on the screen is (umMap) */
function umSigOfHtml(html: string): string {
  if (html.indexOf('<') < 0 && html.indexOf('&') < 0) return umSig(html);
  const t = document.createElement('template'); t.innerHTML = html;
  return umMap(t.content).sig;
}
/** where a mark's words stand in a line of significant letters: [from, to) and how many letters around them are the
    ones the mark remembers; null when the words are not there */
function umFindScore(line: string, m: UMark): [number, number, number] | null {
  const q = umSig(m.quote);
  if (!q) return line ? [0, Math.min(line.length, 1), 0] : null;
  let best = -1, bestScore = -1;
  for (let at = line.indexOf(q); at >= 0; at = line.indexOf(q, at + 1)) {
    let s = 0;
    for (let k = 1; k <= m.pre.length && at - k >= 0 && line[at - k] === m.pre[m.pre.length - k]; k++) s++;
    for (let k = 0; k < m.post.length && line[at + q.length + k] === m.post[k]; k++) s++;
    if (s > bestScore) { best = at; bestScore = s; }
  }
  return best < 0 ? null : [best, best + q.length, bestScore];
}
function umFind(line: string, m: UMark): [number, number] | null {
  const r = umFindScore(line, m);
  return r ? [r[0], r[1]] : null;
}
/** in ANOTHER passage than the mark's own, its words count as found only when enough letters say it is the same
    place: a few words by themselves, or a short word (a letter) with the letters that stood around it */
function umFindMoved(line: string, m: UMark): boolean {
  const r = umFindScore(line, m); if (!r) return false;
  const q = r[1] - r[0], around = m.pre.length + m.post.length;
  return q + r[2] >= 12 || (around > 0 && r[2] >= Math.min(around, 8)) || (around === 0 && q >= 6);
}

/* ---------- a line on the screen ---------- */
interface UmMap { sig: string; nodes: Text[]; node: number[]; off: number[] }
/** the significant letters of a line element, each with the text node and the place it is at */
function umMap(el: Element | DocumentFragment): UmMap {
  const nodes: Text[] = [], node: number[] = [], off: number[] = [];
  let sig = '';
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!(n instanceof Text)) continue;
    const skip = n.parentElement ? n.parentElement.closest(UM_SKIP) : null;
    if (skip && skip !== el && el.contains(skip)) continue;
    const t = n.data;
    let any = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t.charAt(i); if (!umIsSig(ch)) continue;
      if (!any) { nodes.push(n); any = true; }
      sig += ch; node.push(nodes.length - 1); off.push(i);
    }
  }
  return { sig, nodes, node, off };
}
/** wraps the letters [a, b) of a line in the mark's element (one for each text node they run through) */
function umWrap(map: UmMap, a: number, b: number, m: UMark): void {
  for (let n = map.nodes.length - 1; n >= 0; n--) {
    let first = -1, last = -1;
    for (let k = a; k < b; k++) if (map.node[k] === n) { if (first < 0) first = k; last = k; }
    if (first < 0) continue;
    const t = need(map.nodes[n], 'a text node'), from = need(map.off[first], 'a place');
    let to = need(map.off[last], 'a place') + 1;
    while (to < t.data.length && /\p{M}/u.test(t.data.charAt(to))) to++;   // the niqqud and cantillation of the last letter
    const r = document.createRange();
    r.setStart(t, from); r.setEnd(t, to);
    const w = document.createElement(m.color ? 'mark' : 'span');
    w.className = 'um' + (m.color ? ' umh' : '') + (m.note != null ? ' umn' : '');
    w.dataset['mid'] = String(m.id);
    if (m.color) w.style.setProperty('--c', m.color);
    if (m.note) w.title = m.note.length > 140 ? m.note.slice(0, 140) + '…' : m.note;
    try { r.surroundContents(w); } catch (e) { console.warn('mark', e); }
  }
}
function umUnwrap(el: Element): void {
  for (const w of $$('.um', el)) { w.replaceWith(...w.childNodes); }
  el.normalize();
}
/* ---------- the marks of a book ---------- */
async function umBooks(): Promise<Set<string>> {
  if (!UM.books) { try { UM.books = new Set(await DESK.call('mine_marks_books', {})); } catch (e) { console.warn('marks', e); UM.books = new Set(); } }
  return UM.books;
}
function umOf(book: string): Promise<UMark[]> {
  const have = UM.by.get(book); if (have) return Promise.resolve(have);
  let p = UM.asking.get(book);
  if (!p) {
    p = DESK.call('mine_marks', { book }).then(list => { UM.by.set(book, list); UM.asking.delete(book); return list; }, (e: unknown) => { UM.asking.delete(book); console.warn('marks', e); return [] as UMark[]; });
    UM.asking.set(book, p);
  }
  return p;
}
function umBump(book: string): void { UM.ver.set(book, (UM.ver.get(book) || 0) + 1); umLater(); }
/** the book as it was read, whole; null while it is not */
const umParsed = (f: Reader.Book) => { const b = f.id == null ? null : CACHE.get(f.id); return b && !b.light ? b : null; };
/** A book's marks against the book's own text: each is looked for in its passage, then around it, then in the whole
    book; what was found elsewhere gets its new place, what is nowhere is `lost` (and never deleted). */
/** the marks whose words were looked for through the whole of a parsed book and are not in it: this text is not walked for them again */
const UM_NOWHERE = new WeakMap<object, Set<number>>();
async function umVerify(f: Reader.Book, marks: UMark[]): Promise<void> {
  if (!marks.length) return;
  const b = umParsed(f); if (!b) return;
  let nowhere = UM_NOWHERE.get(b); if (!nowhere) { nowhere = new Set(); UM_NOWHERE.set(b, nowhere); }
  const E: { html?: string; h?: number }[] = b.E;
  const lines = new Map<number, string>();
  const line = (i: number): string => { let s = lines.get(i); if (s == null) { const e = E[i]; s = e && !e.h ? umSigOfHtml(String(e.html || '')) : ''; lines.set(i, s); } return s; };
  const shown = (i: number): string => { const e = E[i]; return e && !e.h ? umSigOfHtml(render(String(e.html || ''))) : ''; };
  const rows: [number, number, boolean][] = [];
  for (const m of marks) {
    if (m.id <= 0) continue;
    let at = m.i;
    // a mark of an older version knows its passage by the passage's key only
    if (at < 0 && m.k) at = E.findIndex(e => lineKey(b, e) === m.k);
    // in its own passage: as the book has it, or as the book is shown now (a setting may write a word otherwise)
    let found = at >= 0 && at < E.length && (umFind(line(at), m) || umFind(shown(at), m)) ? at : -1;
    if (found < 0 && umSig(m.quote) && !nowhere.has(m.id)) {
      const from = Math.max(0, Math.min(at, E.length - 1));
      for (let d = 1; d < E.length && found < 0; d++) {
        if (d % 250 === 0) await maybeYield();
        const lo = from - d, hi = from + d;
        if (lo < 0 && hi >= E.length) break;
        if (hi < E.length && umFindMoved(line(hi), m)) found = hi; else if (lo >= 0 && umFindMoved(line(lo), m)) found = lo;
      }
      if (found < 0) nowhere.add(m.id);
    }
    const lost = found < 0;
    if (lost !== m.lost || (!lost && found !== m.i)) {
      m.lost = lost;
      if (!lost) { m.i = found; const e = b.E[found]; m.k = (e && lineKey(b, e)) || ''; m.place = umPlaceName(f, b, found); }
      rows.push([m.id, m.i, lost]);
    }
  }
  if (rows.length) { try { await DESK.call('mine_marks_placed', { rows }); } catch (e) { console.warn('marks placed', e); } }
}
function umPlaceName(f: Reader.Book, b: unknown, i: number): string {
  try { return String(locusOf(f, b, i) || ''); } catch (e) { return ''; }
}

/* ---------- drawing ---------- */
function umLater(): void { if (!UM.raf) UM.raf = requestAnimationFrame(() => { UM.raf = 0; umScan(); umWinsPlace(); }); }
/** the line elements of a book on the screen: the book shown, and each commentary beside it */
function umScan(): void {
  if (ST.bookId == null || !UM.books) return;
  const f = LIB.files[ST.bookId]; if (!f) return;
  const plainView = !['par', 'syn', 'cmp', 'pdf'].includes(String(ST.mode));
  if (plainView && (UM.books.has(f.path) || umTmpOf(f.path))) umDrawBook(f, $$(UM_LINES).filter(el => !el.closest('.mgc')), 'i');
  for (const box of $$('#content .mgc[data-cid]')) {
    const c = LIB.files[+need(box.dataset['cid'], 'a book')];
    if (c && (UM.books.has(c.path) || umTmpOf(c.path))) umDrawBook(c, $$('.mgl[data-ci]', box), 'ci');
  }
}
const umTmpOf = (book: string): boolean => (UM.by.get(book) || []).some(m => m.id < 0);
function umDrawBook(f: Reader.Book, els: HTMLElement[], key: 'i' | 'ci'): void {
  const marks = UM.by.get(f.path);
  if (!marks) { void umOf(f.path).then(() => { UM.stale.add(f.path); umLater(); }); return; }
  // against the text of now, and only once that text is here: after a scan the book is read again (09-renumber.ts), and
  // until then its marks still wait to be looked for (drawn meanwhile where they were)
  if (UM.stale.has(f.path) && umParsed(f)) { UM.stale.delete(f.path); void umVerify(f, marks).then(() => umBump(f.path)); return; }
  const stamp = f.path + '\n' + (UM.ver.get(f.path) || 0);
  let byLine: Map<number, UMark[]> | null = null;
  for (const el of els) {
    if (UM.done.get(el) === stamp) continue;
    if (!byLine) { byLine = new Map(); for (const m of marks) if (!m.lost && m.i >= 0) { const l = byLine.get(m.i); if (l) l.push(m); else byLine.set(m.i, [m]); } }
    if (UM.done.has(el)) umUnwrap(el);
    UM.done.set(el, stamp);
    const list = byLine.get(+need(el.dataset[key], 'a line'));
    if (!list) continue;
    for (const m of list) {
      const map = umMap(el), at = umFind(map.sig, m);
      if (at) umWrap(map, at[0], at[1], m);
    }
  }
}

/* ---------- from the words chosen to a mark ---------- */
interface UmSel { f: Reader.Book; i: number; k: string; quote: string; pre: string; post: string; a: number; b: number; el: HTMLElement; place: string }
/** the words chosen now, as the place of a mark: the part of them inside the line they begin in */
function umSel(): UmSel | null {
  const sel = window.getSelection(); if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  const startEl = r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement;
  let el = startEl ? startEl.closest<HTMLElement>('.v[data-i], p[data-i], .mgl[data-ci]') : null;
  // words chosen from before a line's first letter begin in the first line they touch
  if (!el) el = $$<HTMLElement>(UM_LINES + ', #content .mgl[data-ci]').find(x => r.intersectsNode(x)) || null;
  if (!el || !el.closest('#content')) return null;
  const box = el.closest<HTMLElement>('.mgc[data-cid]');
  const f = box ? LIB.files[+need(box.dataset['cid'], 'a book')] : ST.bookId != null ? LIB.files[ST.bookId] : undefined;
  if (!f) return null;
  const i = +(el.dataset['ci'] ?? el.dataset['i'] ?? -1); if (!(i >= 0)) return null;
  const map = umMap(el);
  let a = -1, b = -1;
  for (let k = 0; k < map.sig.length; k++) {
    const n = need(map.nodes[need(map.node[k], 'a node')], 'a text node'), o = need(map.off[k], 'a place');
    if (r.comparePoint(n, o) >= 0 && r.comparePoint(n, o + 1) <= 0) { if (a < 0) a = k; b = k + 1; }
  }
  if (a < 0) return null;
  const n0 = need(map.nodes[need(map.node[a], 'a node')], 'a text node'), n1 = need(map.nodes[need(map.node[b - 1], 'a node')], 'a text node');
  const q = document.createRange();
  q.setStart(n0, need(map.off[a], 'a place'));
  let end = need(map.off[b - 1], 'a place') + 1;
  while (end < n1.data.length && /\p{M}/u.test(n1.data.charAt(end))) end++;
  q.setEnd(n1, end);
  const bk = f.id != null ? CACHE.get(f.id) : null;
  const e = bk && !bk.light ? bk.E[i] : null;
  return { f, i, k: (bk && e && lineKey(bk, e)) || el.dataset['k'] || '', quote: q.toString().slice(0, 4000), pre: map.sig.slice(Math.max(0, a - 32), a), post: map.sig.slice(b, b + 32), a, b, el, place: bk && !bk.light ? umPlaceName(f, bk, i) : '' };
}
function umSelKeep(): void { UM.kept = umSel(); }
/** the words chosen now, or those that were chosen when the menu opened (a click in the menu may have let them go) */
const umSelNow = (): UmSel | null => { const s = umSel() || (UM.kept && UM.kept.el.isConnected ? UM.kept : null); UM.kept = null; return s; };
/** the marks of the line that touch the chosen words */
function umTouching(s: UmSel): UMark[] {
  const map = umMap(s.el);
  return (UM.by.get(s.f.path) || []).filter(m => { if (m.i !== s.i || m.lost) return false; const at = umFind(map.sig, m); return !!at && at[0] < s.b && at[1] > s.a; });
}
function umNew(s: UmSel, more: { color?: string; note?: string }): UMark {
  const now = Date.now();
  const m: UMark = { id: --UM.tmp, book: s.f.path, title: s.f.title || s.f.name, k: s.k, i: s.i, place: s.place, quote: s.quote, pre: s.pre, post: s.post, lost: false, t: now, mt: now, ...more };
  const list = UM.by.get(m.book); if (list) list.push(m); else UM.by.set(m.book, [m]);
  return m;
}
/** keeps a mark in the engine (a new one gets its number) and draws its book again */
async function umPut(m: UMark): Promise<void> {
  const was = m.id;
  m.mt = Date.now();
  try {
    const id = await DESK.call('mine_mark_put', { ...m, id: Math.max(0, m.id) });
    if (id > 0 && id !== was) {
      m.id = id;
      const w = UM.wins.get(was); if (w) { UM.wins.delete(was); UM.wins.set(id, w); w.el.dataset['mid'] = String(id); }
      for (const x of $$(`.um[data-mid="${was}"]`)) x.dataset['mid'] = String(id);
    }
    (UM.books || (UM.books = new Set())).add(m.book);
  } catch (e) { toast('ההערה לא נשמרה: ' + mineErr(e), 6000); }
}
/** takes a mark out (it can be brought back for thirty days: umUndo) */
async function umDel(m: UMark, undo = true): Promise<void> {
  const list = UM.by.get(m.book);
  if (list) UM.by.set(m.book, list.filter(x => x !== m));
  const w = UM.wins.get(m.id); if (w) { clearTimeout(w.timer); w.el.remove(); UM.wins.delete(m.id); }
  if (m.id > 0) { try { await DESK.call('mine_mark_del', { id: m.id }); } catch (e) { console.warn('mark del', e); } }
  umBump(m.book);
  if (undo && m.id > 0) umUndoBar(m);
  window.dispatchEvent(new Event('minemarks'));
}
/** "deleted · undo", for a few seconds */
function umUndoBar(m: UMark): void {
  $('#umUndo')?.remove();
  const bar = document.createElement('div');
  bar.id = 'umUndo';
  bar.innerHTML = `<span>${m.note ? 'ההערה נמחקה' : 'ההדגשה נמחקה'}</span><button>ביטול</button>`;
  document.body.appendChild(bar);
  const t = window.setTimeout(() => bar.remove(), 9000);
  need($('button', bar), 'undo').onclick = async () => {
    clearTimeout(t); bar.remove();
    try { await DESK.call('mine_mark_del', { id: m.id, back: true }); } catch (e) { toast(mineErr(e)); return; }
    UM.by.delete(m.book); umBump(m.book);
    window.dispatchEvent(new Event('minemarks'));
  };
}

/* ---------- the menu of chosen words (56-context.js calls these) ---------- */
/** "הערה אישית": the note of the words chosen — the one that is there, or a new one — opens in its window */
function umNoteFromSel(): void {
  const s = umSelNow(); if (!s) { toast('סמנו מילים בתוך טקסט של ספר'); return; }
  if (UM.attach) { umAttach(s); return; }
  const have = umTouching(s).find(m => m.note != null);
  const m = have || umNew(s, { note: '' });
  window.getSelection()?.removeAllRanges();
  if (!have) umBump(m.book);
  requestAnimationFrame(() => requestAnimationFrame(() => umWinOpen(m, true)));
}
/** a highlight in a colour on the words chosen */
function umColorFromSel(color: string): void {
  const s = umSelNow(); if (!s) { toast('אפשר להדגיש רק בתוך טקסט של ספר'); return; }
  const same = umTouching(s).find(m => !!m.color && umSig(m.quote) === umSig(s.quote));
  const m = same || umNew(s, { color });
  m.color = color;
  window.getSelection()?.removeAllRanges();
  void umPut(m).then(() => { umBump(m.book); window.dispatchEvent(new Event('minemarks')); });
}
/** the eraser: the highlights the chosen words touch lose their colour (a note on them stays) */
function umEraseFromSel(): void {
  const s = umSelNow(); if (!s) return;
  const hit = umTouching(s).filter(m => !!m.color);
  if (!hit.length) { toast('אין כאן הדגשה'); return; }
  window.getSelection()?.removeAllRanges();
  for (const m of hit) {
    if (m.note) { m.color = null; void umPut(m).then(() => umBump(m.book)); }
    else void umDel(m);
  }
}
/** a note that lost its place is attached to the words chosen now */
function umAttach(s: UmSel): void {
  const m = UM.attach; if (!m) return;
  UM.attach = null; $('#umAttach')?.remove();
  Object.assign(m, { book: s.f.path, title: s.f.title || s.f.name, i: s.i, k: s.k, quote: s.quote, pre: s.pre, post: s.post, place: s.place, lost: false });
  window.getSelection()?.removeAllRanges();
  void umPut(m).then(() => { UM.by.delete(m.book); umBump(m.book); toast('ההערה הוצמדה למילים שסומנו'); window.dispatchEvent(new Event('minemarks')); });
}
function umAttachStart(m: UMark): void {
  UM.attach = m;
  $('#umAttach')?.remove();
  const bar = document.createElement('div');
  bar.id = 'umAttach';
  bar.innerHTML = `<span>סמנו בספר את המילים שההערה שייכת להן, ובחרו בתפריט "הערה אישית"</span><button>ביטול</button>`;
  document.body.appendChild(bar);
  need($('button', bar), 'cancel').onclick = () => { UM.attach = null; bar.remove(); };
}

/* ---------- the floating window of a note ---------- */
function umWinOpen(m: UMark, focus = false): void {
  const have = UM.wins.get(m.id);
  if (have) { have.el.classList.remove('hid'); if (focus) have.ta.focus(); umWinsPlace(); return; }
  const size = S.mineNote || {};
  const el = document.createElement('div');
  el.className = 'unw';
  el.dataset['mid'] = String(m.id);
  el.style.width = Math.max(200, Math.min(700, Number(size.w) || 270)) + 'px';
  el.style.height = Math.max(120, Math.min(700, Number(size.h) || 170)) + 'px';
  el.innerHTML = `<div class="unwh"><span class="unwq"></span>
      <button data-a="topic" title="נושא ההערה">${ICON('topic')}</button>
      <button data-a="del" title="מחיקת ההערה">${ICON('trash')}</button>
      <button data-a="close" title="סגירה (ההערה נשמרת מעצמה)">${ICON('close')}</button></div>
    <button class="unwaway" hidden></button>
    <textarea class="unwt" placeholder="כתבו כאן את ההערה. היא נשמרת מעצמה." dir="auto"></textarea>
    <div class="unwf"><span class="unwplace"></span><span class="unwtopic"></span><i class="unwrs" title="שינוי גודל"></i></div>`;
  document.body.appendChild(el);
  const ta = need($<HTMLTextAreaElement>('.unwt', el), 'the note');
  ta.value = m.note || '';
  const w: UmWin = { m, el, ta, dx: 0, dy: 0, timer: 0 };
  UM.wins.set(m.id, w);
  umWinHead(w);
  ta.oninput = () => { m.note = ta.value; clearTimeout(w.timer); w.timer = window.setTimeout(() => void umWinSave(w), 500); };
  ta.onkeydown = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); void umWinClose(w); } };
  el.addEventListener('mousedown', () => { for (const x of UM.wins.values()) x.el.classList.toggle('top', x === w); });
  el.onclick = ev => {
    const a = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-a]') : null; if (!a) return;
    if (a.dataset['a'] === 'close') void umWinClose(w);
    else if (a.dataset['a'] === 'del') { clearTimeout(w.timer); void umDel(m, !!(m.note || '').trim()); }
    else if (a.dataset['a'] === 'topic') void umTopicAsk(m).then(() => umWinHead(w));
  };
  need($('.unwaway', el), 'away').onclick = () => void umGo(m);
  umWinDrag(w); umWinResize(w);
  umWinsPlace();
  if (focus) ta.focus();
}
function umWinHead(w: UmWin): void {
  const q = w.m.quote.replace(/\s+/g, ' ').trim();
  need($('.unwq', w.el), 'quote').textContent = q.length > 46 ? q.slice(0, 46) + '…' : q;
  need($('.unwplace', w.el), 'place').textContent = w.m.place || w.m.title;
  const t = need($('.unwtopic', w.el), 'topic'); t.textContent = w.m.topic || ''; t.hidden = !w.m.topic;
}
/** what was typed is kept: a note that has words. (An empty one is kept only by its window, until it is closed.) */
async function umWinSave(w: UmWin): Promise<void> {
  clearTimeout(w.timer); w.timer = 0;
  const m = w.m, text = w.ta.value;
  m.note = text;
  if (!text.trim() && m.id < 0) return;
  const fresh = m.id < 0;
  await umPut(m);
  for (const x of $$(`.um[data-mid="${m.id}"]`)) x.title = text.length > 140 ? text.slice(0, 140) + '…' : text;
  if (fresh) window.dispatchEvent(new Event('minemarks'));
}
/** closing: a note with words is kept; an empty one is deleted (a highlight under it stays a highlight) */
async function umWinClose(w: UmWin): Promise<void> {
  const m = w.m;
  clearTimeout(w.timer);
  if (w.ta.value.trim()) { await umWinSave(w); w.el.remove(); UM.wins.delete(m.id); window.dispatchEvent(new Event('minemarks')); return; }
  w.el.remove(); UM.wins.delete(m.id);
  if (m.color) { m.note = null; if (m.id > 0) await umPut(m); umBump(m.book); }
  else await umDel(m, false);
  window.dispatchEvent(new Event('minemarks'));
}
function umWinDrag(w: UmWin): void {
  const head = need($('.unwh', w.el), 'head');
  head.onmousedown = ev => {
    if (ev.button !== 0 || (ev.target instanceof Element && ev.target.closest('button'))) return;
    ev.preventDefault();
    // a window that waits at the edge: a click goes to its words
    if (w.el.classList.contains('wait')) { void umGo(w.m, false); return; }
    const x0 = ev.clientX, y0 = ev.clientY, dx0 = w.dx, dy0 = w.dy;
    const move = (e: MouseEvent) => { w.dx = dx0 + e.clientX - x0; w.dy = dy0 + e.clientY - y0; umWinsPlace(); };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); w.el.classList.remove('drag'); };
    w.el.classList.add('drag');
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  };
}
function umWinResize(w: UmWin): void {
  const grip = need($('.unwrs', w.el), 'grip');
  grip.onmousedown = ev => {
    ev.preventDefault(); ev.stopPropagation();
    const x0 = ev.clientX, y0 = ev.clientY, w0 = w.el.offsetWidth, h0 = w.el.offsetHeight, dx0 = w.dx;
    // the grip is at the window's left corner: the right edge stays where it is
    const move = (e: MouseEvent) => {
      const nw = Math.max(200, Math.min(700, w0 - (e.clientX - x0))), nh = Math.max(120, Math.min(700, h0 + e.clientY - y0));
      w.el.style.width = nw + 'px'; w.el.style.height = nh + 'px'; w.dx = dx0; umWinsPlace();
    };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); S.mineNote = { w: w.el.offsetWidth, h: w.el.offsetHeight }; save(); };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  };
}
/** the part of the page an element is scrolled in */
function umScroller(el: Element): Element {
  const main = need($('#main'), '#main');
  for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 2) { const o = getComputedStyle(p).overflowY; if (o === 'auto' || o === 'scroll') return p; }
  }
  return main;
}
/** Every open note's window goes beside its words: under them, its right edge with theirs, moved by what the user
    dragged; kept inside the text's part of the window, so when the words are scrolled away it waits at the edge they
    left through. A note of another place of the book waits at the edge too; a note of a book that is not shown is hidden. */
function umWinsPlace(): void {
  if (!UM.wins.size) return;
  const main = need($('#main'), '#main').getBoundingClientRect();
  const cur = ST.bookId != null ? LIB.files[ST.bookId] : undefined;
  const shown = (book: string) => (!!cur && cur.path === book) || $$('#content .mgc[data-cid]').some(b => LIB.files[+need(b.dataset['cid'], 'a book')]?.path === book);
  const sheet = document.body.classList.contains('set-open');
  // the windows whose words are not on the screen wait at the edge, small, one beside the other
  const slots = { up: 0, down: 0 };
  for (const w of UM.wins.values()) {
    const el = w.el, anchor = $(`#content .um[data-mid="${w.m.id}"]`);
    const away = need($('.unwaway', el), 'away');
    if (sheet || (!anchor && !shown(w.m.book))) { el.classList.add('hid'); continue; }
    el.classList.remove('hid');
    let edge: '' | 'up' | 'down' = '';
    let a: DOMRect | null = null, top = main.top, bottom = main.bottom, right = main.right - 18;
    if (anchor) {
      a = anchor.getBoundingClientRect();
      const sc = umScroller(anchor).getBoundingClientRect();
      top = Math.max(main.top, sc.top); bottom = Math.min(main.bottom, sc.bottom); right = Math.min(main.right - 6, sc.right - 6);
      if (a.bottom < top + 2) edge = 'up'; else if (a.top > bottom - 2) edge = 'down';
      away.hidden = true;
    } else {
      // the same book, another chapter: before or after the one shown
      const b = cur && cur.id != null ? CACHE.get(cur.id) : null, u = b && !b.light ? b.units[ST.unit] : null;
      edge = u && w.m.i >= u.end ? 'down' : 'up';
      away.hidden = false; away.textContent = (edge === 'down' ? 'ההערה שייכת להמשך הספר' : 'ההערה שייכת למקום קודם בספר') + ' · מעבר אליה';
    }
    const wait = !!edge && !el.matches(':focus-within') && !el.classList.contains('drag');
    el.classList.toggle('edge', !!edge); el.classList.toggle('wait', wait); el.dataset['edge'] = edge;
    const ww = el.offsetWidth, wh = el.offsetHeight;
    let x: number, y: number;
    if (wait && edge) {
      const n = slots[edge]++;
      x = right - ww - n * (ww + 6); y = edge === 'up' ? top + 6 : bottom - wh - 6;
    } else if (a && !edge) {
      x = a.right - ww + w.dx; y = a.bottom + 7 + w.dy;
      y = Math.max(main.top + 6, Math.min(y, main.bottom - wh - 6));
    } else {
      x = (a ? a.right - ww : right - ww) + w.dx; y = edge === 'down' ? bottom - wh - 6 : top + 6;
    }
    x = Math.max(main.left + 6, Math.min(x, main.right - ww - 6));
    el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px';
  }
}

/* ---------- a subject on a note ---------- */
async function umTopics(): Promise<string[]> {
  try { return (await DESK.call('mine_marks_find', { kind: 'none' })).topics.map(t => t[0]); } catch (e) { return []; }
}
async function umTopicAsk(m: UMark): Promise<void> {
  const known = await umTopics();
  const t = await okPrompt('נושא ההערה' + (known.length ? '\nנושאים קיימים: ' + known.slice(0, 12).join(', ') : ''), m.topic || '', { title: 'נושא', ok: 'שמירה' });
  if (t == null) return;
  m.topic = t.trim() || null;
  if (m.id > 0 || (m.note || '').trim() || m.color) await umPut(m);
  window.dispatchEvent(new Event('minemarks'));
}

/* ---------- going to a mark ---------- */
async function umGo(m: UMark, open = true): Promise<void> {
  const f = LIB.byPath.get(m.book);
  if (!f || f.id == null) { toast('הספר אינו בספרייה עכשיו'); return; }
  // its words are in the page shown: only brought into view
  // from the Eshkol: it goes up, and the book behind it stays in its tab unless it is the mark's own
  const fromMine = toolSheetOn('mine');
  if (fromMine) toolSheetClose();
  const here = $(`#content .um[data-mid="${m.id}"]`);
  if (here) { here.scrollIntoView({ block: 'center' }); here.classList.add('flash'); setTimeout(() => here.classList.remove('flash'), 1600); if (open && m.note != null) umWinOpen(m); return; }
  let b; try { b = await loadBook(f.id); } catch (e) { toast('הספר לא נפתח: ' + mineErr(e)); return; }
  const e = b.E[Math.max(0, Math.min(m.i, b.E.length - 1))];
  const want = { p: f.path, l: e ? e.raw : 0 };
  if (fromMine && Object.keys(parseHash()).length) openInNewTab(want); else go(want);
  for (let n = 0; n < 40; n++) {
    await sleep(100);
    const el = $(`#content .um[data-mid="${m.id}"]`);
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); if (open && m.note != null) umWinOpen(m); return; }
  }
}

/* ---------- the page listens ---------- */
function umStart(): void {
  if (UM.obs) return;
  const view = $('#view'); if (!view) return;
  UM.obs = new MutationObserver(umLater);
  UM.obs.observe(view, { childList: true, subtree: true });
  document.addEventListener('scroll', () => { if (UM.wins.size) umWinsPlace(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (UM.wins.size) umWinsPlace(); });
  // a window waits small at the edge only while nobody writes in it
  document.addEventListener('focusin', () => { if (UM.wins.size) umWinsPlace(); });
  document.addEventListener('focusout', () => { if (UM.wins.size) setTimeout(umWinsPlace, 0); });
  window.addEventListener('hashchange', () => setTimeout(umWinsPlace, 0));
  // a click on the words of a note opens it; a right click on a highlight is the menu of the words (56-context.js)
  view.addEventListener('click', ev => {
    const t = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.um.umn') : null; if (!t) return;
    const sel = window.getSelection(); if (sel && !sel.isCollapsed) return;
    const id = +need(t.dataset['mid'], 'a mark');
    for (const list of UM.by.values()) { const m = list.find(x => x.id === id); if (m) { ev.stopPropagation(); if (UM.wins.has(id)) void umWinClose(need(UM.wins.get(id), 'a window')); else umWinOpen(m, true); return; } }
  });
  new MutationObserver(umWinsPlace).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  void umBooks().then(umOldImport).then(umLater);
}
/** after a scan, or when a book's text was read anew, its marks are looked for again */
function umRefresh(): void { for (const k of UM.by.keys()) UM.stale.add(k); UM.books = null; void umBooks().then(umLater); }
/** the notes and highlights an older version kept in the settings go to the engine, once */
async function umOldImport(): Promise<void> {
  const old = S.notes; if (!old || !Object.keys(old).length) return;
  const rows: UMark[] = [];
  // what the engine would not take — a note kept with no words of its own — stays where it is: nothing the user wrote is dropped
  const left: NonNullable<typeof S.notes> = {};
  for (const [book, byKey] of Object.entries(old)) for (const [key, list] of Object.entries(byKey || {})) for (const x of list || []) {
    const line = /^i(\d+)$/.exec(key);
    const quote = String(x.text || x.quote || '');
    if (!x.color && !x.note) continue;
    if (!book || !quote) { ((left[book] ??= {})[key] ??= []).push(x); continue; }
    rows.push({ id: 0, book, title: LIB.byPath.get(book)?.title || '', k: line ? '' : key, i: line ? +need(line[1], 'a line') : -1, place: '', quote, pre: '', post: '', lost: false, t: x.t || Date.now(), mt: x.t || Date.now(),
      ...(x.color ? { color: x.color } : {}), ...(x.note ? { note: String(x.note) } : {}) });
  }
  if (!rows.length) return;
  try { await DESK.call('mine_marks_import', { rows }); } catch (e) { console.warn('old notes', e); return; }
  S.notes = left; save();
  UM.books = null; await umBooks();
}
umStart();
