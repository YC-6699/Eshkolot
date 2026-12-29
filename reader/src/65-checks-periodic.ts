/* =====================================================================
   בדיקה חוזרת כל עוד התוכנה פתוחה: אם יצאה גרסה חדשה של התוכנה – כל שעה
   (החלטת ידידיה), ואם הספריות התעדכנו – כל 6 שעות (הן מתעדכנות פעם בלילה). בפתיחה הבדיקות נעשות כמו קודם (37-updates.js,
   43-pack-setup.js); כאן רק החזרה עליהן למי שהתוכנה פתוחה אצלו ימים.
   כל בדיקה היא קובץ קטן (כמה קילובייט); מה שיורד הוא רק מה שחדש באמת.
   החלון הראשי בלבד, ולפי אותן הגדרות (S.updAuto, S.packAuto).
   ===================================================================== */
const CHECK_EVERY = 3600e3;
const PACKS_EVERY = 6;   // every so many of these checks
let checksDone = 0;
async function checksPeriodic(){
  if (!DESK.T || !isMainWin()) return;
  checksDone++;
  if (S.updAuto !== false && !UPD.busy) {
    try { const u = await updCheck(); if (u && u.version) updBanner(u); } catch(e) { console.warn('update check', e); }
  }
  // the libraries: the same check as at start (it does nothing while one runs, or when turned off)
  if (S.packAuto !== false && checksDone % PACKS_EVERY === 0) {
    try { await pksAutoUpdate(); } catch(e) { console.warn('pack check', e); }
  }
}
// one timer, every hour (a computer that slept: the timer goes on when it wakes)
if (DESK.T) setInterval(checksPeriodic, CHECK_EVERY);
