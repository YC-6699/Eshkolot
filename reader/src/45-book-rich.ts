// Tables and pictures inside a book (the owner's request, Dec 28 2026; the engine's side is bookrich.rs).
// A table's rows are lines of the book, each a `<table class="wt">` of its own with the widths of all its columns.
// A line is drawn inside a paragraph, where a real table may not stand (the browser takes it out of the paragraph,
// and the line with its number stays empty), so `render` (01-core.js) turns it into a grid of plain spans, and the
// rows of one table stand one under the other as one (shell.html, `.wtb`).
// A picture is `span.docpic`: its place is kept by its size, and it is asked for when it comes near the screen, from
// the user's own file or from the document it was written in. Its words, "[תמונה]", stay in the text and are shown
// when it cannot be had; nothing is kept of a picture that left the page.

/** The tables of a line that is about to be drawn become grids; called by `render`. */
function tablesDraw(root: DocumentFragment): void {
  for (const t of Array.from(root.querySelectorAll<HTMLTableElement>('table.wt'))) {
    const box = document.createElement('span');
    box.className = t.classList.contains('more') ? 'wtb more' : 'wtb';
    // the places taken, as a cell may stand over some rows and columns
    const taken = new Set<string>();
    let cols = 0;
    Array.from(t.rows).forEach((row, r) => {
      let c = 0;
      for (const cell of Array.from(row.cells)) {
        while (taken.has(`${r},${c}`)) c++;
        const w = Math.max(1, cell.colSpan), h = Math.max(1, cell.rowSpan);
        for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) taken.add(`${y},${x}`);
        const s = document.createElement('span');
        s.className = cell.tagName === 'TH' ? 'wtd wth' : 'wtd';
        s.style.gridColumn = `${c + 1} / span ${w}`;
        s.style.gridRow = `${r + 1} / span ${h}`;
        s.append(...Array.from(cell.childNodes));
        box.append(s);
        c += w;
        cols = Math.max(cols, c);
      }
    });
    const widths = (t.dataset['cols'] ?? '').split(' ').map(Number).filter(n => n > 0);
    // widths that are not known are equal, the same in every row, or the rows would not stand one under the other
    box.style.gridTemplateColumns = widths.length >= cols ? widths.map(n => `minmax(0,${n}fr)`).join(' ') : `repeat(${Math.max(1, cols)},minmax(0,1fr))`;
    t.replaceWith(box);
  }
}

const BOOKPICS: { seen: IntersectionObserver | null } = { seen: null };

/** the book a drawn line is of: a commentary's window, or the book shown */
function bookPicOf(el: Element): Reader.Book | null {
  const box = el.closest<HTMLElement>('.mgc[data-cid]');
  if (box) return LIB.files[Number(box.dataset['cid'])] ?? null;
  return ST.bookId != null && !['par', 'syn', 'cmp', 'pdf'].includes(String(ST.mode)) ? LIB.files[ST.bookId] ?? null : null;
}

async function bookPicLoad(el: HTMLElement): Promise<void> {
  const src = bookSrc(bookPicOf(el));
  let url: string | null = null;
  if (src) { try { url = await DESK.call('book_pic', { ...src, pic: el.dataset['pic'] ?? '' }); } catch (e) { console.warn('picture', e); } }
  if (!el.isConnected) return;
  if (!url) { el.classList.remove('wait'); el.removeAttribute('style'); return; }
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  img.onload = () => { el.classList.remove('wait'); el.classList.add('have'); };
  img.onerror = () => { img.remove(); el.classList.remove('wait'); el.removeAttribute('style'); };
  img.src = url;
  el.append(img);
}

/** The pictures of the lines just drawn: each gets its size at once, so the text never moves when it comes. */
function bookPicsFind(view: HTMLElement): void {
  for (const el of Array.from(view.querySelectorAll<HTMLElement>('.docpic:not([data-got])'))) {
    if (!bookPicOf(el)) continue;
    el.dataset['got'] = '1';
    el.classList.add('wait');
    const w = Number(el.dataset['w']), h = Number(el.dataset['h']);
    if (w > 0) el.style.width = `${w}px`;
    if (w > 0 && h > 0) el.style.aspectRatio = `${w} / ${h}`;
    BOOKPICS.seen?.observe(el);
  }
}

{
  const view = need($('#view'), '#view');
  BOOKPICS.seen = new IntersectionObserver(list => {
    for (const x of list) {
      if (!x.isIntersecting || !(x.target instanceof HTMLElement)) continue;
      BOOKPICS.seen?.unobserve(x.target);
      void bookPicLoad(x.target);
    }
  }, { rootMargin: '800px 0px' });
  new MutationObserver(muts => { if (muts.some(m => m.addedNodes.length)) bookPicsFind(view); }).observe(view, { childList: true, subtree: true });
  // a picture is opened large by a click
  view.addEventListener('click', ev => {
    const el = ev.target instanceof Element ? ev.target.closest('.docpic.have') : null;
    const img = el?.querySelector('img');
    if (img) nbBigPicture(img.src, '');
  });
}
