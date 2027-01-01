/* The search in the list of books (the search plan, stage 5; the owner's decisions, Dec 2026): ONE search of books by
   name, for the library panel's filter and the home page's box. The engine finds and ranks them (`qk_index` /
   `qk_find`, library.rs): the base texts (ספרי יסוד) whose names fit first, as a group of their own — "בראשית" or
   "תמיד" is first the book of the Bible / the tractate, not the hundred books with that word in their names —, a
   book's old names (a book the library's order renamed is found by its source title), the names people call a book
   by (רמב"ם, שו"ע או"ח, חומש, גמרא ברכות, ב"ק, מ"ב: the engine's booknames.rs), and Hebrew typed with the English keyboard (crtah, → בראשית; said under the box). A place written as a
   book and its numbers ("ברכות ב.", "בראשית א, ג", "רמב"ם תשובה ג") is offered first as a step straight to that
   place (the engine's `place`, else `refFind`; `gotoPlace`, 01-core.js). */
const BF = {
  /** the list of books the engine's index was made from, and its request */
  scan: null as Reader.Book[] | null,
  made: null as Promise<number> | null,
  /** the library panel's last request: an older answer is never drawn over a newer one */
  seq: 0,
  /** the place the library panel offers now */
  ref: null as BookFound['ref'],
};
type BookFound = {
  list: Reader.Book[];
  /** how many of `list` are base texts (a group of their own, first) */
  base: number;
  /** what was typed, made Hebrew (it was typed with the English keyboard) */
  typed: string | null;
  /** a place in a book written in the box: the book and what follows its name */
  ref: { f: Reader.Book; rest: string[] } | null;
};
/** the books of the base texts, by their numbers in the list of now: the place of each among them, from 1 */
function bfBaseIds(): Map<number, number> {
  const s = new Map<number, number>();
  const names = new Map<string, number>();
  let n = 0;
  for (const [c] of BASE_ALL) for (const x of baseBooks(c) as { f: Reader.Book }[]) {
    n++;
    if (x.f.id == null || s.has(x.f.id)) continue;
    s.set(x.f.id, n);
    const t = norm(x.f.title || '');
    if (!names.has(t)) names.set(t, n);
  }
  // the ספרי יסוד panel keeps one book of a name, but a library of several packs may hold the same text in each
  // (another edition, a private pool's copy): every one of them is a base text, whichever the list shows
  for (const f of LIB.files) {
    if (f.id == null || !f.supported || f.role != null || f.target != null || s.has(f.id)) continue;
    const at = names.get(norm(f.title || ''));
    if (at) s.set(f.id, at);
  }
  return s;
}
/* the engine's list of names is made once for a list of books — asked for when a box gets the focus, so it is there
   by the first letter (a library of 40,000 books is a second of work), and never twice at once: letters typed fast
   all wait for the one request —, and anew after a scan */
function bookFindIndex(): Promise<number> {
  const files = LIB.files;
  if (BF.scan === files && BF.made) return BF.made;
  const base = bfBaseIds();
  const rows: Engine.QkIndexArgs['books'] = [];
  files.forEach((f, i) => {
    if (f.supported) rows.push([i, f.title || '', f.name || '', (f.dirs || []).join('/'), authorOf(f) || '', !f.pack, base.get(i) ?? 0, f.g ?? -1]);
  });
  BF.scan = files;
  const made = DESK.call('qk_index', { books: rows, scan: LIB.scanN ?? null });
  BF.made = made.catch((e: unknown) => { if (BF.scan === files) BF.scan = null; throw e; });
  return BF.made;
}
/** a place to step to, as it is written: "ברכות ב.", "בראשית א, ג" */
function bfRefName(ref: { f: Reader.Book; rest: string[] }): string {
  const side = ref.rest.includes(':') ? ':' : ref.rest.includes('.') ? '.' : '';
  const nums = ref.rest.filter(t => t !== '.' && t !== ':').map(t => t.replace(/["']/g, ''));
  return (ref.f.title || ref.f.name) + ' ' + nums.join(', ') + side;
}
/** the place written in the box, as the engine read it; a name only the window knows (`refFind`) is taken when what
    follows it are numbers, never a part of a code ("טור או"ח") */
function bfPlace(q: string, p: Engine.QkPlace | null): BookFound['ref'] {
  const f = p?.ids.map(i => LIB.files[i]).find(x => x && libShown(x) && !edHidden(x));
  if (p && f) return { f, rest: p.rest };
  const r = refFind(q);
  const b = r && r.rest.length && r.rest.every(t => t === '.' || /^\d+$/.test(t) || (gem(t) > 0 && heb(gem(t)).replace(/["']/g, '') === t.replace(/["'״׳]/g, ''))) && !r.rest.some(t => /^(או"ח|יו"ד|חו"מ|אה"ע)$/.test(t)) ? LIB.files[r.id] : undefined;
  return r && b ? { f: b, rest: r.rest } : null;
}
/** the books for what was typed, the best first; null when the engine could not answer */
async function bookFind(q: string, max: number): Promise<BookFound | null> {
  q = q.trim();
  if (!q) return { list: [], base: 0, typed: null, ref: null };
  try {
    // the engine answers with the books' numbers in the list it was given: after a scan in the meantime, once more
    for (let turn = 0; turn < 2; turn++) {
      await bookFindIndex();
      const recent: { [id: string]: number } = {};
      let n = 0;
      for (const h of S.history || []) {
        const p = h.params && h.params.p;
        const f = typeof p === 'string' ? LIB.byPath.get(p) : undefined;
        if (f && f.id != null && !(f.id in recent)) recent[f.id] = n++;
        if (n >= 12) break;
      }
      const files = LIB.files;
      const a = await DESK.call('qk_find', { q, max, recent });
      if (BF.scan !== files || files !== LIB.files) continue;
      const list: Reader.Book[] = [];
      let base = 0;
      a.ids.forEach((i, k) => {
        const f = files[i];
        if (!f || !libShown(f) || edHidden(f)) return;
        list.push(f);
        if (k < a.base) base++;
      });
      return { list, base, typed: a.typed ?? null, ref: bfPlace(q, a.place) };
    }
  } catch (e) { console.warn('qk_find', e); }
  return null;
}
/** the library panel's filter: what the engine found, drawn over the plain list `drawTree` drew at once */
async function libFindDraw(q: string): Promise<void> {
  const seq = ++BF.seq;
  const tree = $('#tree');
  if (!tree || !LIB.ready) return;
  const r = await bookFind(q, 200);
  const inp = $('#libfilter') as HTMLInputElement | null;
  if (seq !== BF.seq || !r || !inp || inp.value.trim() !== q.trim()) return;
  let h = '';
  if (r.typed) h += `<div class="bfnote">חיפשתי «${esc(r.typed)}» (הוקלד במקלדת האנגלית)</div>`;
  if (r.ref) h += `<div class="tn bfref" title="פתיחת המקום">${ICON('next')}<span>מעבר אל <b>${esc(bfRefName(r.ref))}</b></span></div>`;
  r.list.forEach((f, i) => {
    if (r.base && i === 0) h += '<div class="bfgrp">ספרי יסוד</div>';
    if (r.base && i === r.base && i < r.list.length) h += '<div class="bfgrp">ספרים</div>';
    h += fileNode(f, true);
  });
  if (!r.list.length && !r.ref) h += '<div class="empty" style="padding:10px">לא נמצא</div>';
  tree.innerHTML = h;
  BF.ref = r.ref;
  markTree(ST.bookId != null ? LIB.files[ST.bookId] : undefined);
}
document.addEventListener('click', ev => {
  const t = ev.target;
  const el = t instanceof Element ? t.closest('#tree .bfref') : null;
  if (el && BF.ref) gotoPlace(BF.ref.f, BF.ref.rest);
});
