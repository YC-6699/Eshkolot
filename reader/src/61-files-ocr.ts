/* =====================================================================
   זיהוי טקסט בקבצים סרוקים (OCR), מההגדרות ← ספרייה ← קבצים סרוקים. מאז שהחיפוש בקבצים אוחד לחיפוש האחד
   (29-files-merge.ts) הוא רץ בעמוד של החיפוש בקבצים בתוך מסגרת שאינה נראית: העמוד מצייר את דפי
   ה־PDF, Windows מזהה את הטקסט, והמנוע שומר אותו גם לספר (booktext.rs ocr_put), כך שקובץ סרוק
   שזוהה נפתח כטקסט ונמצא בחיפוש כמו כל ספר. ההתקדמות מוצגת כאן, בשורה של ההגדרות.
   ===================================================================== */
const OCRF = { timer: 0, last: '' };

/** the files search's page in a frame nobody sees, made once */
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
/** how far the OCR is, as a line (empty when it does not run) */
function ocrLine(): string {
  const fr = document.getElementById('ocrFrame');
  const w = fr instanceof HTMLIFrameElement ? fr.contentWindow : null;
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
    else toast('זיהוי הטקסט לא התחיל');
  };
  go(0);
}
function ocrStop(): void {
  const fr = document.getElementById('ocrFrame');
  const w = fr instanceof HTMLIFrameElement ? fr.contentWindow : null;
  if (w && w.__okOcrStop) w.__okOcrStop();
}
/** while it runs: the settings' line is drawn again; at its end the library reads the recognised books */
function ocrWatch(): void {
  clearInterval(OCRF.timer);
  OCRF.timer = window.setInterval(() => {
    const line = ocrLine();
    const el = document.getElementById('ocrLine'); if (el) el.textContent = line;
    if (!line && OCRF.last) {
      clearInterval(OCRF.timer); OCRF.timer = 0;
      toast('זיהוי הטקסט הסתיים');
      void fastSync();   // the recognised books are indexed again (their text changed)
    }
    OCRF.last = line;
  }, 1000);
}
