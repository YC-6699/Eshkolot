/* The user guide's page (`#guide=1` the whole guide, `#guide=short` the short one): drawn by 88-guide-view.ts from
   reader/guide/guide.html and reader/guide/short.html, which the build puts beside the page (ui/public/guide). */
/** @param {any} [which] the place's `guide`: 'short', or the whole one */
function renderGuide(which){ guideShow(which); }
document.addEventListener('keydown', e => { const z = document.querySelector('.gzoom'); if (z && e.key === 'Escape') { z.remove(); e.stopPropagation(); } }, true);
