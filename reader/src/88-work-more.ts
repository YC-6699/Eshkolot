// ניהול זמן: three small things of the clock and the day's order (the owner's decisions, Dec 28 2026), each quiet —
// ONE small card at the window's corner (wkNudge, 88-work-nudge.ts), said once:
//   - a focus session: a stretch of work of a length the user sets (S.workFocus, 25 minutes when not set); the
//     clock runs as always, the page of today counts the session down, and at its end the card offers a break or
//     another session. A session ends by itself when the clock is paused or stopped;
//   - a job's budget of hours (a goal of "the whole job"): when the time worked on the job passes it, the card says
//     so once (S.workOver keeps which budgets were told; a budget raised above the time worked is told again);
//   - a seder of the day's order that begins, for a seder the user asked to be told of (its `remind`; off unless
//     asked). Only while the program is open, and never on Shabbat or a festival, nor on their eve's afternoon.
// Their timers are set only while something waits: a session that is on, a seder that asks for its reminder.

const WKF: { end: number; timer: number; mins: number } = { end: 0, timer: 0, mins: 0 };
const WKS: { timer: number; n: number } = { timer: 0, n: 0 };
ICONS['wkfocus'] = '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 1.8v3"/><path d="M12 19.2v3"/><path d="M1.8 12h3"/><path d="M19.2 12h3"/>';

/* ---------- a focus session ---------- */
const wkFocusMins = (): number => typeof S.workFocus === 'number' && S.workFocus >= 5 && S.workFocus <= 240 ? Math.round(S.workFocus) : 25;
const wkFocusOn = (): boolean => WKF.end > Date.now();
/** the session's line and button of the clock's card (87-work.ts, wkDrawToday) */
function wkFocusLine(): string {
  return wkFocusOn() ? `<div class="wkfocus on" id="wkFocusLine">${ICON('wkfocus')}פרק מיקוד: נותרו <bdi id="wkFocusLeft">${wkDur(WKF.end - Date.now(), true).replace(/^0:/, '')}</bdi></div>` : '';
}
function wkFocusButton(): string {
  return wkFocusOn() ? `<button class="pbtn" id="wkFocusB" title="פרק המיקוד מבוטל; השעון ממשיך לפעול">${ICON('close')}ביטול המיקוד</button>`
    : `<button class="pbtn" id="wkFocusB" title="${wkFocusMins()} דקות של עבודה רצופה; בסופן תוצע הפסקה. את האורך קובעים בהגדרות הכלי">${ICON('wkfocus')}פרק מיקוד</button>`;
}
/** every second while the page shows the clock (wkTick) */
function wkFocusTick(): void {
  const el = $('#wkFocusLeft'); if (!el) return;
  el.textContent = wkDur(Math.max(0, WKF.end - Date.now()), true).replace(/^0:/, '');
}
function wkFocusStart(): void {
  wkFocusOff();
  WKF.mins = wkFocusMins();
  WKF.end = Date.now() + WKF.mins * 60000;
  WKF.timer = window.setTimeout(wkFocusEnd, WKF.mins * 60000);
  if (toolSheetOn('work')) wkRedraw(false);
}
/** the session is called off (the user's word, or the clock paused or stopped): nothing is said */
function wkFocusOff(): void {
  if (WKF.timer) clearTimeout(WKF.timer);
  WKF.timer = 0; WKF.end = 0;
}
function wkFocusEnd(): void {
  const mins = WKF.mins;
  wkFocusOff();
  if (toolSheetOn('work')) wkRedraw(false);
  const r = wkRunning(); if (!r || r.paused != null) return;
  wkNudge(`פרק המיקוד הסתיים: ${mins} דקות של עבודה`, [
    { name: 'הפסקה', pri: true, run: () => { wkPause().catch((e: unknown) => toast(wkErr(e))); } },
    { name: 'פרק נוסף', run: wkFocusStart },
  ]);
}
/** the clock as it is now (wkSetNow): a session does not outlive the work it was of */
function wkFocusWatch(): void {
  const r = wkRunning();
  if (WKF.end && (!r || r.paused != null)) wkFocusOff();
}

/* ---------- a job's budget of hours ---------- */
/** the budgets (goals of a whole job) that the job is under: its own and those of the jobs it is inside */
const wkBudgetsOf = (goals: Engine.WorkGoalRow[], job: number): Engine.WorkGoalRow[] => goals.filter(g => g.per === 'total' && g.job !== 0 && wkChain(job).some(c => c.id === g.job));
/** Once a minute while a clock runs (wkBeat): a budget the running job has just passed is told, once. */
async function wkBudgetCheck(): Promise<void> {
  const r = wkRunning(); if (!r) return;
  const goals = await DESK.call('work_goals', await wkPeriods());
  const told = Array.isArray(S.workOver) ? S.workOver.filter(id => typeof id === 'number') : [];
  // a budget that is no longer passed (it was raised, records were deleted) or no longer there may be told again
  const still = told.filter(id => goals.some(g => g.id === id && g.ms >= g.mins * 60000));
  const over = wkBudgetsOf(goals, r.job).find(g => g.ms >= g.mins * 60000 && !still.includes(g.id));
  if (over) still.push(over.id);
  if (still.length !== told.length || over) { S.workOver = still; save(); }
  if (!over || $('#wkNudge')) return;
  wkNudge(`תקציב השעות של "${wkName(over.job)}" מוצה: ${wkDur(over.ms)} מתוך ${wkDur(over.mins * 60000)}`, [
    { name: 'ליעדים', run: () => workOpen('goals') },
  ]);
}

/* ---------- a seder that begins ---------- */
/** The timer of the next seder that asked for its reminder; none while no seder asks. Set anew at the program's
    start, after a seder is changed, and after each reminder (and once past midnight, for the next day). */
function wkSederWatch(): void {
  if (WKS.timer) { clearTimeout(WKS.timer); WKS.timer = 0; }
  const n = ++WKS.n;
  if (!TOOLS.on('work')) return;
  DESK.call('work_seders', wkSederDay()).then(rows => {
    if (n !== WKS.n || !rows.some(r => r.seder.remind)) return;
    const d = new Date(), now = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
    const next = rows.filter(r => r.on && r.seder.remind && r.seder.from > now).sort((a, b) => a.seder.from - b.seder.from)[0];
    const wait = next ? (next.seder.from - now) * 60000 : (1440 - now) * 60000 + 5000;
    WKS.timer = window.setTimeout(() => {
      WKS.timer = 0;
      if (next) wkSederTell(next);
      wkSederWatch();
    }, wait + 400);
  }).catch((e: unknown) => console.warn('work', e));
}
function wkSederTell(r: Engine.WorkSederRow): void {
  const s = r.seder, d = new Date(), now = d.getHours() * 60 + d.getMinutes();
  // a computer that slept through the hour says nothing late; Shabbat and a festival, and their eve from the afternoon, are quiet
  if (now - s.from > 10 || r.quiet || (r.eve && s.from >= 15 * 60) || $('#wkNudge')) return;
  const job = s.job ? WK.by.get(s.job) : undefined;
  wkNudge(`${s.name} מתחיל עכשיו (${wkMin(s.from)}–${wkMin(s.to)})`, job && !job.gone && !wkRunning()
    ? [{ name: 'הפעלת השעון', pri: true, run: () => { wkStart(s.job, s.name).then(() => toast('השעון פועל: ' + wkName(s.job))).catch((e: unknown) => toast(wkErr(e))); } }]
    : []);
}
