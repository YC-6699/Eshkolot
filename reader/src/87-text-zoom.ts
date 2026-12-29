/* =====================================================================
   The size of the letters by the touchpad's pinch and by Ctrl + the wheel (a user's request, the owner's decision,
   Dec 27 2026): over the book's text it changes the text's size, over a commentary or a note the commentaries' —
   in this tab alone (`Tab.fs`, `Tab.cfs`; with a size for each book apart, that book's: 81-book-view.js).
   The pinch reaches the page as Ctrl + the wheel in many small steps (36-pdf-viewer.js, where the PDF viewer has a
   zoom of its own); a notch of the wheel is a step of about a tenth, as there. The line under the mouse stays there.
   ===================================================================== */
const TEXTZ = { f: 1, raf: 0, size: 0, kind: '', t: 0, x: 0, y: 0, save: 0 };

/** the size shown now of the text ('t') or of the commentaries ('c'), in pixels */
function textZoomNow(kind: string): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(kind === 'c' ? '--cfs' : '--fs')) || (kind === 'c' ? S.cfs : S.fs);
}

function textZoomSet(kind: string, px: number): void {
  const f = ST.bookId != null ? LIB.files[ST.bookId] : undefined, t = tabFsOf();
  if (S.bookZoom && f) {
    if (t) { delete t.fs; delete t.cfs; }
    const own = (S.bookCfs = S.bookCfs || {});
    if (kind === 'c') own[f.path] = px - S.cfs;
    else {
      // the text alone changes: the commentaries beside it stay as they are
      if (own[f.path] == null && document.getElementById('mg2')) own[f.path] = textZoomNow('c') - S.cfs;
      (S.bookFs = S.bookFs || {})[f.path] = px - S.fs;
    }
  } else if (t) {
    // this tab alone (the owner's rule, Dec 28 2026); the text alone changes, the commentaries beside it stay as they are
    if (kind === 'c') t.cfs = px;
    else t.fs = px;
  }
  bookFsApply();
}

/** the line at a point and what scrolls it, to put it back there after the letters changed */
function textZoomHold(x: number, y: number): () => void {
  const line = document.elementFromPoint(x, y)?.closest('[data-i], .mgck, .mgn');
  let box = line?.parentElement ?? null;
  while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!line || !box) return () => {};
  const r = line.getBoundingClientRect(), part = r.height ? (y - r.top) / r.height : 0, sc = box;
  return () => {
    const n = line.getBoundingClientRect();
    const d = n.top + n.height * part - y;
    if (Math.abs(d) >= 1) sc.scrollTop += d;
  };
}

function textZoomDraw(): void {
  TEXTZ.raf = 0;
  const kind = TEXTZ.kind, now = performance.now();
  // the steps of one pinch go on from the exact size, not from the whole pixels shown
  if (now - TEXTZ.t > 400) TEXTZ.size = textZoomNow(kind);
  TEXTZ.t = now;
  TEXTZ.size = Math.max(kind === 'c' ? 11 : 12, Math.min(kind === 'c' ? 34 : 44, TEXTZ.size * TEXTZ.f));
  TEXTZ.f = 1;
  const px = Math.round(TEXTZ.size);
  if (px === textZoomNow(kind)) return;
  const back = textZoomHold(TEXTZ.x, TEXTZ.y);
  if (document.getElementById('mg2')) MG.lock = now + 400;
  textZoomSet(kind, px);
  back();
  mgSizeSoon();
  clearTimeout(TEXTZ.save);
  TEXTZ.save = window.setTimeout(save, 400);
}

// (on the document: the window's own listener, zoomGuard, cancels what no one used and comes after it)
document.addEventListener('wheel', e => {
  if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented || ST.bookId == null || document.querySelector('#pdfv')) return;
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('#content')) return;
  e.preventDefault();
  const kind = t.closest('.mgc') ? 'c' : 't';
  if (kind !== TEXTZ.kind) Object.assign(TEXTZ, { kind, f: 1, t: 0 });
  const d = Math.max(-12, Math.min(12, e.deltaY * (e.deltaMode ? 33 : 1)));
  TEXTZ.f *= Math.exp(-d / 100);
  TEXTZ.x = e.clientX;
  TEXTZ.y = e.clientY;
  if (!TEXTZ.raf) TEXTZ.raf = requestAnimationFrame(textZoomDraw);
}, { passive: false });
