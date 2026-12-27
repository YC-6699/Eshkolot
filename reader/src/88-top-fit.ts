/* The top row in a narrow window (the owner's report, Dec 27 2026: the window's own buttons were pushed out of it).
   When the row has no room, the names of its buttons go one by one, from the row's left end (the settings) to its
   right (the library), and only their icons stay; they come back in the opposite order as the window grows. A button
   without its name still has its tip (`title`). When even the icons alone have no room (many tools pinned), they stand closer. */
function topFit(): void {
  const top = $('#top'); if (!top || !top.clientWidth) return;
  const over = () => top.scrollWidth > top.clientWidth;
  const btns = $$('.tb2', top);
  top.classList.remove('tight');
  btns.forEach(b => b.classList.remove('mini'));
  for (let i = btns.length - 1; i >= 0 && over(); i--) btns[i]?.classList.add('mini');
  if (over()) top.classList.add('tight');
}
(function () {
  const top = $('#top'); if (!top) return;
  new ResizeObserver(topFit).observe(top);
  // a tool pinned, the work clock's time, a desk's name (never the classes: topFit itself changes them)
  new MutationObserver(topFit).observe(top, { childList: true, characterData: true, subtree: true });
  void document.fonts.ready.then(topFit);
})();
