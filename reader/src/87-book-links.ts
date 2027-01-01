/* 87-book-links.ts – links to a book and to a place in it (the owner's request, Dec 24 2026): a link sent to a friend
   opens the book in the program, at the place it names, with the words it was made from marked.
   - "העתקת קישור לספר" in the book's ⋯ (83-book-menu.js; the PDF viewer's own ⋯, 36-pdf-viewer.js), and
     "העתקת קישור למקום הזה" in the menu of chosen words (56-context.js).
   - A book is named by what is the same on every computer: its pack's id and the book's lasting id in it (`work`),
     never its path or number. So only a book of a pack has a link: a book of the user's own folders is on his
     computer alone, and the program says so instead of giving a link that opens nothing.
   - A place is the line (`l`, the book's own line number, as a search result names it) and the words chosen (`q`):
     opened, the words are looked for in the book (`text_grep`), and the line nearest to `l` that has them is shown,
     so a link still finds its words after the library was updated and a line moved.
   - The link is `<scheme>://open?p=<pack>&w=<work>&l=…&q=…&t=<title>` (app.json → linkScheme), or the same query
     after the site's address (app.json → linkWeb), whose page opens the program; Windows starts the program with it
     (main.rs → `register_links`, the installer writes the same), or the running copy gets it (tray.rs →
     `second_start`, which calls `window.linkArg`). */

const LINK = { scheme: '@@APP_LINK_SCHEME@@', web: '@@APP_LINK_WEB@@' };

/** What a link names */
interface LinkTo {
  /** the pack's id (its meta `id`) */
  pk: string;
  /** the book's lasting id in the pack */
  w: string;
  /** the book's title, for a word to the user when the book is not there */
  t: string;
  /** the line */
  l?: number;
  /** the words chosen */
  q?: string;
  /** a page of a PDF book */
  pg?: number;
}

/** the id of a book's pack, or '' for a book that is not of a pack */
function linkPackId(f: Reader.Book): string {
  const m: unknown = f.pack ? packMetaOf(f.pack.path) : null;
  const id = m && typeof m === 'object' && 'id' in m ? m.id : null;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
}

/** the link's address */
function linkUrl(to: LinkTo): string {
  const u = new URLSearchParams();
  u.set('p', to.pk); u.set('w', to.w);
  if (to.l != null) u.set('l', String(to.l));
  if (to.q) u.set('q', to.q);
  if (to.pg) u.set('pg', String(to.pg));
  u.set('t', to.t);
  return (LINK.web ? LINK.web + '?' : LINK.scheme + '://open?') + u.toString().replace(/\+/g, '%20');
}

/** what a link to this book names, or null (and a word to the user) when it can have none */
function linkOfBook(f: Reader.Book | null | undefined): LinkTo | null {
  if (!f) return null;
  const pk = f.pack ? linkPackId(f) : '';
  if (!f.pack || !f.pack.work || !pk) { toast('לספר מהתיקיות שלך אין קישור: הוא נמצא רק במחשב הזה', 6000); return null; }
  return { pk, w: f.pack.work, t: f.title };
}

/** "העתקת קישור לספר" */
function linkCopyBook(f: Reader.Book | null | undefined): void {
  const to = linkOfBook(f); if (!to) return;
  void clipWrite(linkUrl(to), 'הקישור לספר הועתק', []);
}

/** the words chosen, as a link keeps them: without niqqud and marks, at most twelve words */
function linkWords(text: string): string {
  return stripAllMarks(String(text || '')).replace(/[\u200b-\u200f]/g, '').split(/\s+/).filter(Boolean).slice(0, 12).join(' ');
}

/** "העתקת קישור למקום הזה": the line of the words chosen and the words; in a commentary's window, its own book and
    the words (its line is found by them) */
function linkCopySel(si: { text: string; cid?: number | null; i?: number | null }): void {
  const q = linkWords(si.text || window.getSelection()?.toString() || '');
  const box = si.cid != null ? LIB.files[si.cid] : null;
  if (box) { const to = linkOfBook(box); if (to) { if (q) to.q = q; void clipWrite(linkUrl(to), 'הקישור למקום הועתק', []); } return; }
  // the line the choice begins in, when the menu was not told it (words chosen inside one line)
  const at = window.getSelection()?.anchorNode;
  const el = at ? (at instanceof Element ? at : at.parentElement)?.closest('[data-i]') : null;
  const i = el instanceof HTMLElement && el.dataset.i != null ? Number(el.dataset.i) : NaN;
  const p = selPlace(Number.isInteger(i) && si.i == null ? Object.assign({}, si, { i }) : si); if (!p) return;
  const to = linkOfBook(p.f); if (!to) return;
  const e = p.b.E[p.i1];
  if (e && typeof e.raw === 'number') to.l = e.raw;
  if (q) to.q = q;
  void clipWrite(linkUrl(to), 'הקישור למקום הועתק', []);
}

/** whether the menu of chosen words offers a link: a book of a pack is shown */
function linkCanSel(si: { cid?: number | null }): boolean {
  const f = si.cid != null ? LIB.files[si.cid] : ST.bookId != null ? LIB.files[ST.bookId] : null;
  return !!(f && f.pack && f.pack.work);
}

/** what a link's address names, or null when it is no link of the program */
function linkParse(url: string): LinkTo | null {
  const s = String(url || '').trim();
  const at = s.indexOf('?'); if (at < 0) return null;
  const head = s.slice(0, at).toLowerCase();
  if (!head.startsWith(LINK.scheme + ':') && !(LINK.web && head === LINK.web.toLowerCase())) return null;
  const u = new URLSearchParams(s.slice(at + 1));
  const pk = u.get('p') || '', w = u.get('w') || '';
  if (!w) return null;
  const to: LinkTo = { pk, w, t: u.get('t') || w.split('/').pop() || w };
  const l = Number(u.get('l')); if (u.get('l') != null && Number.isInteger(l) && l >= 0) to.l = l;
  // (a link comes from anywhere: its words are held to what a link we make has)
  const q = linkWords(u.get('q') || '').slice(0, 300); if (q) to.q = q;
  const pg = Number(u.get('pg')); if (Number.isInteger(pg) && pg > 0) to.pg = pg;
  return to;
}

/** the book a link names in this library: of its own pack, else the same book of another pack (the Bible of
    אשכולות and Otzaria's have one work id) */
function linkBook(to: LinkTo): Reader.Book | null {
  const all = LIB.files.filter(f => !!f.pack && f.pack.work === to.w);
  return all.find(f => linkPackId(f) === to.pk) || all[0] || null;
}

/** the line of the book that has the words, the nearest to the line the link names */
async function linkLine(f: Reader.Book, to: LinkTo): Promise<number | null> {
  if (!to.q) return to.l ?? null;
  const src = bookSrc(f);
  if (src) {
    try {
      const r = await DESK.call('text_grep', { books: [src], q: to.q, ignoreMarks: true, max: 2000, ms: 3000 });
      const hits: unknown[] = Array.isArray(r && r.hits) ? r.hits : [];
      const lines = hits.map(h => Array.isArray(h) ? Number(h[1]) : NaN).filter(n => Number.isFinite(n));
      if (lines.length) {
        const near = to.l ?? 0;
        return lines.reduce((a, b) => Math.abs(b - near) < Math.abs(a - near) ? b : a);
      }
    } catch(e) { /* the line the link names */ }
  }
  return to.l ?? null;
}

/** open what a link names, in a tab of its own; the words chosen marked */
async function linkOpen(url: string): Promise<boolean> {
  const ask = outsideParse(url);   // the search or the library, asked for by another program (87-outside.ts)
  if (ask) return outsideOpen(ask);
  const to = linkParse(url);
  if (!to) { toast('הקישור הזה אינו קישור לספר', 5000); return false; }
  for (let i = 0; i < 600 && !LIB.ready; i++) await new Promise(r => setTimeout(r, 200));
  if (!LIB.ready) return false;
  const f = linkBook(to);
  if (!f) { toast(`הספר "${to.t}" אינו בספרייה שלך. אפשר להוסיף את הספרייה שלו בהגדרות ← ספרייה`, 9000); return false; }
  if (to.pg && f.ext === 'pdf') { openInNewTab({ p: f.path, pg: String(to.pg) }); return true; }
  const l = await linkLine(f, to);
  const params: Reader.Place = { p: f.path };
  if (l != null) params.l = String(l);
  openInNewTab(params, to.q && l != null ? { path: f.path, text: to.q, words: to.q.split(/\s+/), opts: { ignoreMarks: true } } : null);
  return true;
}

/** a link the program was started with, or that a running copy got (main.rs → OpenLink) */
async function linkArg(): Promise<void> {
  const T = DESK.T; if (!T) return;
  let url: unknown = null;
  try { url = await T.invoke('open_link_arg'); } catch(e) { return; }
  if (typeof url === 'string' && url) await linkOpen(url);
}
Object.assign(window, { linkArg, linkOpen });
// a desk in another window, and the split view's pane, leave the link to the main window
if (DESK.T && !/[?&](ws|split)=/.test(location.search)) setTimeout(() => { void linkArg(); }, 300);

/* A link put into the program by hand (his wish, for a link the mail does not let click): pasted, or written
   and Enter, in the home page's box or the library list's filter, it opens its place. Inside other text too. */
function linkIn(text: string): string | null {
  for (const w of String(text || '').split(/\s+/)) {
    const s = w.replace(/^[<("'\[]+|[>)"'\].,]+$/g, '');
    if (linkParse(s)) return s;
  }
  return null;
}
const LINK_BOXES = '#hmQi, #libfilter';
function linkBox(t: EventTarget | null): HTMLInputElement | null {
  return t instanceof HTMLInputElement && t.matches(LINK_BOXES) ? t : null;
}
document.addEventListener('paste', ev => {
  const box = linkBox(ev.target); if (!box) return;
  const url = linkIn(ev.clipboardData?.getData('text') || ''); if (!url) return;
  ev.preventDefault(); ev.stopPropagation();
  void linkOpen(url);
}, true);
document.addEventListener('keydown', ev => {
  if (ev.key !== 'Enter') return;
  const box = linkBox(ev.target); if (!box) return;
  const url = linkIn(box.value); if (!url) return;
  ev.preventDefault(); ev.stopPropagation();
  box.value = ''; box.dispatchEvent(new Event('input'));
  void linkOpen(url);
}, true);
