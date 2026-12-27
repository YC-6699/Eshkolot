/* =====================================================================
   A note and its mark (a user's request, the owner's decision, Dec 27 2026): a click on the mark shows the note, and a
   click on the note goes back to its mark in the text and shows it — in the view of many texts (82-mg-view.js: a
   commentary's own notes under its words, and the window of the book's notes) and in the notes of a book shown as text
   (at the foot of the passage, 34-clean-look.js, or at the end of the chapter, 11-context-menu-notes.js).
   Two marks may be alike (each passage counts its notes anew), so a mark and its note are matched by their order too.
   ===================================================================== */
const noteMk = (e: Element): string => (e.textContent || '').trim();

/** the note of a mark inside a window: the same mark, the same one of those alike */
function noteOfMark(mark: Element, art: Element): HTMLElement | null {
  const mk = noteMk(mark);
  const like = [...art.querySelectorAll('.mgcb sup.footnote-marker')].filter(x => noteMk(x) === mk);
  const notes = [...art.querySelectorAll<HTMLElement>('.mgn')].filter(n => n.dataset.mk === mk);
  return notes[like.indexOf(mark)] ?? notes[0] ?? null;
}

/** the mark a note belongs to, in what is shown now */
function markOfNote(note: HTMLElement): Element | null {
  if (note.matches('.fni')) return document.querySelector(`sup.footnote-marker[data-fn5="${CSS.escape(note.id)}"]`);
  if (note.matches('.fnlist > div')) {
    const list = note.parentElement;
    const own = list && list.parentElement ? [...list.parentElement.querySelectorAll('i.footnote')].filter(x => !list.contains(x)) : [];
    const mark = own[list ? [...list.children].indexOf(note) : -1]?.previousElementSibling;
    return mark && mark.matches('sup.footnote-marker') ? mark : null;
  }
  const art = note.closest<HTMLElement>('.mgc');
  if (!art) return null;
  const nth = [...art.querySelectorAll<HTMLElement>('.mgn')].filter(n => n.dataset.mk === note.dataset.mk).indexOf(note);
  let marks: Element[];
  if (art.dataset.cid != null) {
    // (pieces of a long commentary that were not seen yet are not in the page)
    art.querySelectorAll('.mgz').forEach(mgFill);
    marks = [...art.querySelectorAll('.mgcb sup.footnote-marker')];
  } else {
    const at = art.dataset.i ?? String(MG.cur);
    marks = [...document.querySelectorAll(`#baseText .v[data-i="${CSS.escape(at)}"] sup.footnote-marker`)];
  }
  const like = marks.filter(x => noteMk(x) === note.dataset.mk);
  return like[nth] ?? like[0] ?? null;
}

window.addEventListener('click', ev => {
  const t = ev.target;
  if (!(t instanceof Element) || t.closest('a, button, input')) return;
  const note = t.closest<HTMLElement>('.mgn, .fni, .fnlist > div');
  if (!note || String(getSelection() ?? '')) return;
  const mark = markOfNote(note);
  if (!mark) return;
  // the text does not go to another passage because it was scrolled to the mark
  if (mark.closest('#mg2 #baseText')) MG.lock = performance.now() + 700;
  // the words are scrolled inside their own window; the page around them only when the mark is not on the screen
  const box = mark.closest<HTMLElement>('#mg2 .mgc:not(.wide) .mgtb, #baseText');
  if (box) {
    const m = mark.getBoundingClientRect(), r = box.getBoundingClientRect();
    if (m.top < r.top + 4 || m.bottom > r.bottom - 4) box.scrollTop += m.top - r.top - r.height / 3;
  }
  mark.scrollIntoView({ block: box ? 'nearest' : 'center', behavior: 'instant' });
  mark.classList.remove('flash');
  void mark.getBoundingClientRect();
  mark.classList.add('flash');
  setTimeout(() => mark.classList.remove('flash'), 2300);
});
