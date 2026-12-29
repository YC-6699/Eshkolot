/* =====================================================================
   כתבו לנו: הודעה שנשמרה כי לא היה חיבור (או שהשרת לא ענה) נשלחת מעצמה.
   התוכנה מנסה אחרי הפתיחה, כשהחיבור חוזר (online), וגם מדי פעם, במרווחים
   הולכים וגדלים, כי Windows לא תמיד מודיע שהחיבור חזר. שעון רץ רק כל עוד
   יש הודעה שממתינה. החלון הראשי בלבד; חלון של שולחן אחר מודיע לו.
   ===================================================================== */
const FBW: { timer: number; tries: number; busy: boolean; readonly main: boolean; readonly pauses: readonly number[] } = {
  timer: 0, tries: 0, busy: false,
  main: !/[?&](ws|split)=/.test(location.search),
  pauses: [30e3, 60e3, 2 * 60e3, 5 * 60e3, 10 * 60e3, 30 * 60e3],
};
const FBW_KEY = 'ok-feedback-waits';

/** a report waits: the next try is set (from a desk's window: the main window is told) */
function feedbackWaits(): void {
  if (!FBW.main) { try { localStorage.setItem(FBW_KEY, String(Date.now())); } catch { /* it is sent at the next start */ } return; }
  FBW.tries = 0;
  feedbackNext();
}
function feedbackNext(): void {
  clearTimeout(FBW.timer);
  const ms = FBW.pauses[Math.min(FBW.tries, FBW.pauses.length - 1)] ?? 30 * 60e3;
  FBW.tries++;
  FBW.timer = window.setTimeout(() => void feedbackTry(), ms);
}
/** sends what waits, if anything does; what is left is tried again later */
async function feedbackTry(): Promise<void> {
  if (FBW.busy) return;
  FBW.busy = true;
  clearTimeout(FBW.timer);
  let left = true;
  try {
    left = (await DESK.call('feedback_pending', {})).pending > 0;
    if (left) {
      const f = await DESK.call('feedback_flush', {});
      if (f.sent) toast(f.sent === 1 ? 'ההודעה ששמרנו לכם נשלחה. תודה!' : `${f.sent} ההודעות ששמרנו לכם נשלחו. תודה!`, 3500);
      // counted again: a report may have been kept while these were sent
      left = (await DESK.call('feedback_pending', {})).pending > 0;
    }
  } catch (e) { console.warn('feedback', e); }
  FBW.busy = false;
  if (left) feedbackNext();
}

if (FBW.main) {
  FBW.timer = window.setTimeout(() => void feedbackTry(), 20e3);
  // a moment after the connection is back: the network's names are often not ready at once
  addEventListener('online', () => { FBW.tries = 0; clearTimeout(FBW.timer); FBW.timer = window.setTimeout(() => void feedbackTry(), 3000); });
  addEventListener('storage', e => { if (e.key === FBW_KEY && e.newValue) feedbackWaits(); });
}
