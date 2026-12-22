/* =====================================================================
   זיהוי טקסט בקבצים סרוקים (OCR), מההגדרות ← ספרייה ← קבצים סרוקים. מאז שהחיפוש בקבצים אוחד לחיפוש האחד
   (29-files-merge.ts) הוא רץ בעמוד של החיפוש בקבצים בתוך מסגרת שאינה נראית: העמוד מצייר את דפי
   ה־PDF, Windows מזהה את הטקסט, והמנוע שומר אותו גם לספר (booktext.rs ocr_put), כך שקובץ סרוק
   שזוהה נפתח כטקסט ונמצא בחיפוש כמו כל ספר. ההתקדמות מוצגת כאן, בשורה של ההגדרות.
   המסגרת קיימת רק בזמן שהזיהוי רץ: העמוד שבה שואל את המנוע למצבו כל שתי שניות, ולכן בסוף
   הריצה (או כשאין מה לזהות) היא מוסרת, והמילה האחרונה של הריצה נאמרת כאן, כי העמוד עצמו אינו נראה.
   ===================================================================== */
const OCRF = { timer: 0 };

/** the files search's page in a frame nobody sees, made when the OCR starts */
function ocrFrame(): Window | null {
  let fr = document.getElementById('ocrFrame');
  if (!(fr instanceof HTMLIFrameElement)) {
    const f = document.createElement('iframe');
    f.id = 'ocrFrame'; f.title = 'זיהוי טקסט'; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    f.style.cssText = 'position:fixed;width:1px;height:1px;left:-9999px;top:0;border:0;visibility:hidden';
    f.src = 'search.html?mode=pane';
    document.body.appendChild(f);
    fr = f;
  }
  return fr instanceof HTMLIFrameElement ? fr.contentWindow : null;
}
/** the frame's page, when there is one */
function ocrPage(): Window | null {
  const fr = document.getElementById('ocrFrame');
  return fr instanceof HTMLIFrameElement ? fr.contentWindow : null;
}
/** how far the OCR is, as a line (empty when it does not run) */
function ocrLine(): string {
  const w = ocrPage();
  const st = w && w.__okOcrState ? w.__okOcrState() : null;
  if (!st || !st.running) return '';
  return `מזהה טקסט: קובץ ${st.n.toLocaleString()} מתוך ${st.total.toLocaleString()}${st.file ? ` (${st.file}${st.page ? `, עמוד ${st.page}` : ''})` : ''}`;
}
/** starts the OCR of every scanned PDF of the library's folders; its line is told until it ends */
function ocrStart(): void {
  const go = (n: number): void => {
    const w = ocrFrame();
    if (w && w.__okRunOcr) { w.__okRunOcr(); ocrWatch(); toast('זיהוי הטקסט התחיל ברקע'); }
    else if (n < 60) window.setTimeout(() => go(n + 1), 250);
    else { toast('זיהוי הטקסט לא התחיל'); ocrDone(); }
  };
  go(0);
}
function ocrStop(): void {
  const w = ocrPage();
  if (w && w.__okOcrStop) w.__okOcrStop();
}
/** the run is over: no timer is left, and the page that ran it is put away (it asks the engine for its state
    every two seconds for as long as it lives) */
function ocrDone(): void {
  clearInterval(OCRF.timer); OCRF.timer = 0;
  const fr = document.getElementById('ocrFrame'); if (fr) fr.remove();
  const el = document.getElementById('ocrLine'); if (el) el.textContent = '';
}
/** while it runs: the settings' line is drawn again. At its end — or when there was nothing to recognise — the run's
    last word is told here, and the library reads the recognised books */
function ocrWatch(): void {
  clearInterval(OCRF.timer);
  let ran = false, quiet = 0;
  OCRF.timer = window.setInterval(() => {
    const w = ocrPage();
    const st = w && w.__okOcrState ? w.__okOcrState() : null;
    const line = ocrLine();
    const el = document.getElementById('ocrLine'); if (el) el.textContent = line;
    if (st && st.running) { ran = true; quiet = 0; return; }
    // not running: it ended and said so, or (after a while with no word) it never began
    const note = st ? st.note : '';
    if (!note && ++quiet < 20) return;
    ocrDone();
    toast(note || 'זיהוי הטקסט לא התחיל');
    if (ran) void fastSync();   // the recognised books are indexed again (their text changed)
  }, 1000);
}
