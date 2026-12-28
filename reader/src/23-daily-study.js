/* =====================================================================
   לימוד יומי: דף יומי; מסלולי לימוד; מצב מצגת
   ===================================================================== */
function drawPathBar(){
  const el = $('#pathbar'); if (!el) return; const cp = S.curPath; const P = cp && (S.paths || {})[cp.n];
  if (!P || !P.length) { el.style.display = 'none'; return; }
  el.style.display = 'flex';
  el.innerHTML = `<b>מסלול: ${esc(cp.n)}</b> <button class="pbtn" id="pbPrev">‹ הקודם</button><span>${cp.i + 1} / ${P.length}: ${esc(P[cp.i].title || '')}</span><button class="pbtn" id="pbNext">הבא ›</button><button class="pbtn" id="pbX">✕ סגור</button>`;
  $('#pbPrev').onclick = () => { if (cp.i > 0) { cp.i--; save(); go(P[cp.i].params); drawPathBar(); } };
  $('#pbNext').onclick = () => { if (cp.i < P.length - 1) { cp.i++; save(); go(P[cp.i].params); drawPathBar(); } };
  $('#pbX').onclick = () => { S.curPath = null; save(); drawPathBar(); };
}
/** Full screen (F11, 80-shortcuts.js), in every tab: a PDF's pages and the lesson tool have their own; elsewhere the page
    alone, without the top row, the tabs and the side panel. The same key again, or Esc, goes back. */
function togglePresent(){
  if (parseHash().yk && ykWin()) { ykFullscreen(!YK.full).then(on => { const w = ykWin(); if (w && w.ykFull) w.ykFull(on); }); return; }
  if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
  if (ST.mode === 'pdf' && $('#pdfv')) { pdfFullScreen(); return; }
  const on = !document.body.classList.contains('present'); document.body.classList.toggle('present', on);
  if (!on) return;
  document.documentElement.requestFullscreen?.().catch(() => {});
  toast(`מסך מלא. ליציאה: ${[keysHint('present'), 'Esc'].filter(Boolean).join(' או ')}`);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('present'); });

