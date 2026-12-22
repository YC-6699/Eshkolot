/* =====================================================================
   ההגדרות של המסגרת: רוחב הספר (בתצוגת הספרים ← כתב), פתיחת ספרים בלשונית חדשה ונעיצת החלונית (בכללי);
   (המדריך נמצא בקטגוריה "עזרה", ב־39-settings.js.)
   ===================================================================== */
SET_MORE.push(secs => {
  // the width of the book goes with the page; the tabs and the library panel are the program's, in כללי
  setAt(secs, 'text/font/עמוד').push(
    Object.assign(seg('pageW', 'רוחב הספר', '', [['full', 'כל הרוחב'], ['a4', 'דף A4'], ['cm', 'אחר']]), {
      subOn: () => S.pageW === 'cm', sub: () => [rng('pageCm', 'רוחב בס״מ', '', 10, 60)] }));
  setAt(secs, 'text/pdf').push(
    Object.assign(seg('pdfBar', 'סרגל הכלים', 'המעבר בין העמודים, גודל התצוגה והכלים של מסמך PDF.', [['bottom', 'מתחת לספר'], ['top', 'מעל הספר']]), { after: () => { pdfBarPlace(); }, kw: 'סרגל הניווט והתצוגה מסמכי PDF' }));
  setAt(secs, 'gen/look/חלון ולשוניות').push(
    Object.assign(seg('startAt', 'בפתיחת התוכנה', 'המקום האחרון: ממשיכים מהמקום שבו עצרתם, עם כל הלשוניות.', [['last', 'המקום האחרון'], ['home', 'דף הבית']]), { get: () => S.startAt === 'home' ? 'home' : 'last' }),
    Object.assign(sw('bookNewTab', 'כל ספר בלשונית חדשה', 'כשכבוי, ספר שנבחר מחליף את הספר שבלשונית.'), { on: () => S.bookNewTab !== false }),
    Object.assign(sw('sidePin', 'חלונית הספרייה נעוצה', 'כשאינה נעוצה, היא נסגרת כשבוחרים ספר.'), { on: () => !!S.sidePin }),
    Object.assign(sel('histMax', 'מקומות בהיסטוריה', 'כמה מקומות אחרונים נשמרים בהיסטוריה של חלונית הספרייה.', [[30, '30'], [60, '60'], [100, '100'], [150, '150'], [200, '200']]), {
      get: () => histMax(), kw: 'ספרים אחרונים',
      after: () => { S.history = (S.history || []).slice(0, histMax()); save(); sideDraw(); } }),
  );
});
