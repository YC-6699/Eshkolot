/* =====================================================================
   המסך לא נכבה בזמן הלימוד (בקשת ידידיה, 31.12.2026): הגדרה בכללי ← מראה ולשוניות.
   רק מי שבחר בה: כשהתוכנה היא שלפניו, או כל עוד היא פתוחה. Windows מקבל את הבקשה פעם אחת
   (src-tauri/src/awake.rs), ושום דבר לא רץ בשביל זה.
   ===================================================================== */
let awakeTold = '';
const awakeMode = (): string => S.awake === 'front' || S.awake === 'open' ? S.awake : 'off';
function awakeTell(): void {
  const T = DESK.T, m = awakeMode();
  if (!T || WIN.split || m === awakeTold) return;
  awakeTold = m;
  T.invoke('awake', { mode: m }).catch((e: unknown) => console.warn('awake', e));
}
SAVE.after.push(awakeTell);   // the choice may change in the settings, by a backup put back, or by "back to the usual"
if (isMainWin()) awakeTell(); else awakeTold = awakeMode();

SET_MORE.push(secs => {
  setAt(secs, 'gen/look/חלון ולשוניות').push({
    kind: 'seg', k: 'awake', t: 'המסך לא נכבה', d: 'Windows מכבה את המסך כשלא נוגעים במחשב. כאן אפשר להשאיר אותו דולק. בינתיים גם המחשב לא נרדם, גם על סוללה.',
    opts: [['off', 'כבוי'], ['front', 'כשהתוכנה לפניכם'], ['open', 'כל עוד היא פתוחה']],
    get: awakeMode, kw: 'כיבוי מסך שינה דולק חיסכון בחשמל',
  });
});
