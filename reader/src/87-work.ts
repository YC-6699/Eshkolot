/* =====================================================================
   ניהול זמן עבודה – the tool of the user's working hours (the owner's request, Dec 2026, after the programs
   WorkingHours, רושם and TimeTracker): a clock that runs on a job, the journal of every day with its coloured
   strip of the day's hours, the jobs (a client, its jobs, a job's items: one tree, each with its colour and pay),
   goals with their pace, and charts. A tool of the list כלים that comes down over the page as the settings do (72-tool-sheet.ts), not a tab.

   Everything kept and counted is the engine's (crates/okcore/src/work.rs, commands work_*, <data>/work.sqlite):
   a running clock is only the moment it began, so it goes on rightly while the program is closed, and this file
   only draws. Its timers run only while a clock runs (the second's tick only while its page shows it).
   Its settings are the page tool-work of the settings, and only there. Styles: reader/work.css.
   ===================================================================== */
const WORK_NAME = 'ניהול זמן';
type WkJob = Engine.WorkJobRow;
interface WkSection { id: string; name: string; icon: string; about: string; draw: (body: HTMLElement) => Promise<void> }
const WK: {
  jobs: WkJob[];
  by: Map<number, WkJob>;
  /** the kinds of work (הגהה, עריכה …), in their order */
  kinds: Engine.WorkKind[];
  /** the clock as the engine gave it, and the moment (this window's clock) it was given */
  now: Engine.WorkNow | null;
  got: number;
  /** the timers: the second's tick of the page, and the minute's note that the program is open */
  tick: number;
  beat: number;
  /** the month the journal and the charts show, "2026-12"; for a user who counts by Hebrew months (S.workHeb):
      a day inside the Hebrew month shown, and that month with its year as the engine gave them */
  month: string;
  hday: string;
  heb: Engine.WorkHebMonth | null;
  logJob: number;
  logKind: number;
  logQ: string;
  /** the journal's days the user opened (or closed, when they are shown open) */
  flip: Set<string>;
  statsPay: boolean;
  statsYear: boolean;
  /** the gap the user was already asked about (its end), so one gap is asked once; and the window's own watch
      for the user being away, when no icon beside the system's clock watches */
  asked: number;
  away: number;
  beatAt: number;
  synced: number;
  /** the key combination another program holds ('' = ours is free), and when Windows was last asked for it again */
  keyBad: string;
  keyAt: number;
  /** how many times the page was drawn: an answer that comes for an older drawing is dropped */
  n: number;
} = { jobs: [], by: new Map(), kinds: [], now: null, got: 0, tick: 0, beat: 0, month: '', hday: '', heb: null, logJob: 0, logKind: 0, logQ: '', flip: new Set(), statsPay: false, statsYear: false, asked: 0, away: 0, beatAt: 0, synced: 0, keyBad: '', keyAt: 0, n: 0 };
const WK_COLORS = ['#1d7a99', '#b2834b', '#5b8c5a', '#a8577e', '#6a6fb5', '#c26d3c', '#3f9c94', '#8a7a3d', '#b0524f', '#5f7f9e'];
const WK_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
ICONS['work'] = '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.6 1.6"/><path d="M9.5 3h5"/><path d="M12 3v3"/>';
ICONS['play'] = '<path d="M8 5.5v13l10.5-6.5z"/>';
ICONS['pause'] = '<path d="M9 5.5v13"/><path d="M15 5.5v13"/>';
ICONS['chart'] = '<path d="M4 20h16"/><path d="M7 20v-7"/><path d="M12 20V6"/><path d="M17 20v-10"/>';
ICONS['target'] = '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6"/>';
ICONS['trash'] = '<path d="M5 7h14"/><path d="M10 7V4.5h4V7"/><path d="M7 7l.8 12h8.4L17 7"/>';

/* ---------- small things ---------- */
const wkErr = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error:\s*/, '');
const wkPad = (n: number): string => String(n).padStart(2, '0');
const wkIso = (d: Date): string => `${d.getFullYear()}-${wkPad(d.getMonth() + 1)}-${wkPad(d.getDate())}`;
const wkOff = (t: number): number => -new Date(t).getTimezoneOffset();
/** 3:07, or with the seconds 3:07:12 */
function wkDur(ms: number, sec = false): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return `${h}:${wkPad(m)}` + (sec ? ':' + wkPad(s % 60) : '');
}
/** a sum of money with its sign: the shekel's, or the one of the money a client pays in */
const wkMoney = (n: number, cur = ''): string => n.toLocaleString('he-IL', { maximumFractionDigits: n >= 100 ? 0 : 2 }) + ' ' + (cur || '₪');
/** a total that may hold several kinds of money, each by itself: "1,200 ₪ + 300 $" (never added together) */
function wkSum(pay: number, other: [string, number][]): string {
  const parts = other.filter(o => Math.abs(o[1]) >= .005).map(o => wkMoney(o[1], o[0]));
  if (Math.abs(pay) >= .005 || !parts.length) parts.unshift(wkMoney(pay));
  return parts.join(' + ');
}
const wkAnyPay = (x: { pay: number; other: [string, number][] }): boolean => Math.abs(x.pay) >= .005 || x.other.some(o => Math.abs(o[1]) >= .005);
/** the kinds of money a client may pay in */
const WK_CURS: [string, string][] = [['', 'שקל (₪)'], ['$', 'דולר ($)'], ['€', 'אירו (€)'], ['£', 'לירה שטרלינג (£)']];
const wkShowPay = (): boolean => S.workMoney !== false;
/** the job and those it is inside, from the client down */
function wkChain(id: number): WkJob[] {
  const out: WkJob[] = [];
  for (let j = WK.by.get(id); j && out.length < 4; j = j.parent ? WK.by.get(j.parent) : undefined) out.unshift(j);
  return out;
}
/** the money the job's client pays in ('' = the shekel) */
const wkCur = (id: number): string => wkChain(id)[0]?.cur ?? '';
/** the pay for an hour a job has now: its last change, else its first pay */
const wkRateNow = (j: WkJob): number | null => j.since[j.since.length - 1]?.[1] ?? j.rate ?? null;
/** the standing notes of a job and of those it is inside, from the client down */
const wkMemos = (id: number): string[] => wkChain(id).map(j => j.memo.trim()).filter(Boolean);
const wkMemoHtml = (id: number): string => { const m = wkMemos(id); return m.length ? `<div class="wkmemo">${ICON('info')}<span>${m.map(esc).join('<br>')}</span></div>` : ''; };
const wkName = (id: number): string => wkChain(id).map(j => j.name).join(' · ') || 'עבודה שנמחקה';
/** the colour of a job: its own, the nearest above it, or one of the palette by its client */
function wkColor(id: number): string {
  const c = wkChain(id);
  for (let i = c.length - 1; i >= 0; i--) { const col = c[i]?.color; if (col) return col; }
  const top = c[0]?.id ?? id;
  return WK_COLORS[top % WK_COLORS.length] ?? '#1d7a99';
}
const wkUnit = (id: number): string => { const c = wkChain(id); for (let i = c.length - 1; i >= 0; i--) { const u = c[i]?.unit; if (u) return u; } return ''; };
/** the jobs in the order of their tree, each with its depth; without the deleted (and, when asked, the hidden) */
function wkTree(hidden = true): { j: WkJob; depth: number }[] {
  const out: { j: WkJob; depth: number }[] = [];
  const walk = (parent: number, depth: number): void => {
    for (const j of WK.jobs) if (j.parent === parent && !j.gone && (hidden || !j.hidden)) { out.push({ j, depth }); if (depth < 2) walk(j.id, depth + 1); }
  };
  walk(0, 0);
  return out;
}
const wkJobOptions = (sel: number, first = ''): string =>
  (first ? `<option value="0">${esc(first)}</option>` : '') +
  wkTree().map(({ j, depth }) => `<option value="${j.id}" ${j.id === sel ? 'selected' : ''}>${'\u00a0\u00a0\u00a0'.repeat(depth)}${esc(j.name)}</option>`).join('');
/** the kind of work the clock takes on a job: its usual one, or of the job above it */
const wkKindOf = (job: number): number => { const c = wkChain(job); for (let i = c.length - 1; i >= 0; i--) { const k = c[i]?.kind; if (k) return k; } return 0; };
const wkKindName = (id: number): string => WK.kinds.find(k => k.id === id)?.name ?? '';
const wkKindOptions = (sel: number, first: string): string =>
  `<option value="0">${esc(first)}</option>` + WK.kinds.map(k => `<option value="${k.id}" ${k.id === sel ? 'selected' : ''}>${esc(k.name)}</option>`).join('');
const wkDot = (id: number): string => `<i class="wkdot" style="background:${esc(wkColor(id))}"></i>`;

async function wkLoad(): Promise<void> {
  const [jobs, now, kinds] = await Promise.all([DESK.call('work_jobs', {}), DESK.call('work_now', {}), DESK.call('work_kinds', {})]);
  WK.jobs = jobs; WK.by = new Map(jobs.map(j => [j.id, j])); WK.kinds = kinds;
  wkSetNow(now);
}
function wkSetNow(now: Engine.WorkNow): void {
  WK.now = now; WK.got = Date.now();
  wkFocusWatch();
  wkTimers(); wkChip();
}
/** the time worked in the running record, at this moment */
function wkElapsed(): number {
  const n = WK.now; if (!n || !n.rec) return 0;
  return n.ms + (n.rec.paused == null ? Date.now() - WK.got : 0);
}
const wkRunning = (): Engine.WorkRec | null => WK.now?.rec ?? null;

/* ---------- the timers: only while a clock runs ---------- */
function wkTimers(): void {
  const on = !!wkRunning();
  if (on && !WK.beat) { WK.beatAt = Date.now(); WK.beat = window.setInterval(() => { wkBeat().catch((e: unknown) => console.warn('work', e)); }, 60000); }
  if (!on && WK.beat) { clearInterval(WK.beat); WK.beat = 0; WK.away = 0; }
  const page = on && toolSheetOn('work') && !!$('#wkClock');
  if (page && !WK.tick) WK.tick = window.setInterval(wkTick, 1000);
  if (!page && WK.tick) { clearInterval(WK.tick); WK.tick = 0; }
}
/** Once a minute while a clock runs: the program is open (noted, so a start after the computer was off knows
    until when), the clock as it is now (the icon beside the system's clock may have moved it), and — when no
    icon watches — whether the user was away from the computer. */
async function wkBeat(): Promise<void> {
  const t = Date.now(), last = WK.beatAt;
  WK.beatAt = t;
  wkLongCheck();
  wkBudgetCheck().catch((e: unknown) => console.warn('work', e));
  const r = wkRunning();
  if (r && r.paused == null && !wkTrayOn()) {
    if (last && t - last > 3 * 60000) await DESK.call('work_gap', { from: last, to: t });   // the computer slept
    else if (wkIdleMin() > 0 && DESK.T) {
      const v: unknown = await DESK.T.invoke('work_idle');
      const idle = typeof v === 'number' ? v : 0;
      if (!WK.away && idle >= wkIdleMin() * 60000) WK.away = t - idle;
      else if (WK.away && idle < 90000) { const from = WK.away; WK.away = 0; await DESK.call('work_gap', { from, to: t - idle }); }
    }
  }
  if (!WK.away) await DESK.call('work_beat', {});
  await wkSync();
}
/** the clock as the engine has it now; a gap that waits is asked about */
async function wkSync(): Promise<void> {
  WK.synced = Date.now();
  wkSetNow(await DESK.call('work_now', {}));
  if (toolSheetOn('work') && !$('#wkSide:not([hidden])')) wkRedraw(false);
  await wkGapAsk();
}
const wkIdleMin = (): number => typeof S.workIdle === 'number' && S.workIdle >= 0 ? S.workIdle : 10;
const wkHotkey = (): string => typeof S.workHotkey === 'string' ? S.workHotkey : 'Ctrl+Alt+Space';
/** the icon beside the system's clock: on once the tool is used, until the user turns it off */
const wkTrayOn = (): boolean => !!DESK.T && TOOLS.on('work') && S.workTray !== false && (S.workTray === true || WK.jobs.some(j => !j.gone));
/** the helper that keeps the icon hears of the setting; its answer: the icon's menu hid it, the program was opened
    from the icon, Windows refused the key combination */
async function wkTraySync(again = false): Promise<void> {
  if (!DESK.T) return;
  const key = wkHotkey();
  const v: unknown = await DESK.T.invoke('work_tray', { args: { on: wkTrayOn(), idle: wkIdleMin(), hotkey: key, again } });
  const a = v && typeof v === 'object' ? v as { off?: unknown; open?: unknown; hotkey_failed?: unknown } : {};
  if (a.off === true && S.workTray !== false) { S.workTray = false; save(); }
  WK.keyBad = a.hotkey_failed === true && wkTrayOn() ? key : '';
  const at = $('#okSet select[aria-label="' + WK_KEY_ROW + '"]')?.closest('.setrow')?.querySelector('.setval');
  if (at) at.textContent = wkKeyNote();
  if (a.open === true) workFromTray();
}
const WK_KEY_ROW = 'קיצור מכל תוכנה';
/** beside the combination in the settings, for as long as another program holds it */
const wkKeyNote = (): string => WK.keyBad && WK.keyBad === wkHotkey() ? 'תפוס על ידי תוכנה אחרת' : '';
/** Asks Windows for the combination anew (the program that held it may be gone, or another one chosen), and a few
    seconds later, when the helper has its answer, reads it. The user is told of a combination that is taken ONCE
    (the owner's rule, Dec 30 2026: it was told at every start); the settings say so for as long as it is. */
async function wkKeyLook(): Promise<void> {
  WK.keyAt = Date.now();
  await wkTraySync(true);
  if (!DESK.T || !wkTrayOn() || !wkHotkey()) return;
  await new Promise(r => setTimeout(r, 6000));
  await wkTraySync();
  if (!WK.keyBad || S.workKeyTold === WK.keyBad) return;
  S.workKeyTold = WK.keyBad; save();
  if (!document.body.classList.contains('set-open')) toast('הקיצור של שעון העבודה תפוס על ידי תוכנה אחרת. אפשר לבחור קיצור אחר בהגדרות הכלי.', 8000);
}
/** two clicks on the icon beside the system's clock (or one, when a gap waits): the tool, and the question */
function workFromTray(): void {
  workOpen('today');
  WK.asked = 0;
  wkSync().catch((e: unknown) => console.warn('work', e));
}
/** A stretch the user was away from the computer in while the clock ran: did the work go on? Asked once for a
    gap; until it is answered the page of today says so. The clock is never stopped without the user's word. */
async function wkGapAsk(force = false): Promise<void> {
  const n = WK.now, g = n?.gap, r = n?.rec;
  if (!g || !r || $('.wkgapdlg') || (!force && WK.asked === g.to)) return;
  WK.asked = g.to;
  const hm = (t: number): string => { const d = new Date(t); return `${wkPad(d.getHours())}:${wkPad(d.getMinutes())}`; };
  const bg = document.createElement('div'); bg.className = 'okdlg-bg wkgapdlg';
  bg.innerHTML = `<div class="okdlg wkgap" role="dialog" aria-modal="true">
      <h3>האם העבודה נמשכה?</h3>
      <p>השעון פועל על "<bdi>${esc(wkName(r.job))}</bdi>", אבל בין <bdi>${hm(g.from)}</bdi> ל־<bdi>${hm(g.to)}</bdi> (<bdi>${wkDur(g.to - g.from)}</bdi>) לא נגעת במחשב, או שהוא היה כבוי.</p>
      <button class="wkgopt" data-how="keep"><b>עבדתי כל הזמן</b><span>הזמן נשאר כמו שהוא</span></button>
      <button class="wkgopt" data-how="break"><b>לא עבדתי, ועכשיו ממשיכים</b><span>הזמן הזה יורד כהפסקה, והשעון ממשיך לפעול</span></button>
      <button class="wkgopt" data-how="stop"><b>לא עבדתי, והעבודה הסתיימה</b><span>הרשומה נשמרת עד לרגע שבו הפסקתי</span></button>
      <label class="wkgfrom">הפסקתי בשעה <input type="text" inputmode="numeric" maxlength="5" dir="ltr" value="${hm(g.from)}"><small>לשתי האפשרויות האחרונות</small></label>
    </div>`;
  const again = (): void => { if (toolSheetOn('work')) wkRedraw(false); };
  const shut = (): void => { window.removeEventListener('keydown', key, true); document.body.removeChild(bg); };
  const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); again(); } };
  window.addEventListener('keydown', key, true);
  bg.onmousedown = e => { if (e.target === bg) { shut(); again(); } };
  $$('.wkgopt', bg).forEach(b => b.onclick = async () => {
    const how = b.dataset['how'] ?? 'keep';
    // the hour typed is of the day the gap began on, or of the next one when the gap went past midnight
    const typed = wkHm($<HTMLInputElement>('.wkgfrom input', bg)?.value ?? '');
    let from = g.from;
    if (typed && typed !== hm(g.from)) {
      const d = new Date(g.from); d.setHours(+typed.slice(0, 2), +typed.slice(3), 0, 0);
      if (d.getTime() < g.from - 60000) d.setDate(d.getDate() + 1);
      if (d.getTime() > g.to) { toast('השעה צריכה להיות בתוך הזמן שבו לא נגעת במחשב'); return; }
      from = Math.max(g.from, d.getTime());
    }
    shut();
    try { wkSetNow(await DESK.call('work_gap_done', { how, ...(how === 'keep' ? {} : { from }) })); } catch (e) { toast(wkErr(e)); }
    if (toolSheetOn('work')) wkRedraw();
  });
  document.body.appendChild(bg);
  need($<HTMLElement>('.wkgopt', bg), 'a choice').focus();
}
function wkTick(): void {
  const el = $('#wkClock');
  if (!el || !wkRunning()) { wkTimers(); return; }
  el.textContent = wkDur(wkElapsed(), true);
  wkFocusTick();
}
/** the tool's button of the top row: while a clock runs it says so, and when the tool is pinned there
    (`toolsPinned`) it is always there, with the tool's name while the clock rests; a click opens the tool */
function wkChip(): void {
  const r = wkRunning(), pin = toolsPinShown('work');
  let chip = $('#tbWork');
  if (!TOOLS.on('work') || !(pin || (r && S.workChip !== false))) { chip?.remove(); return; }
  if (!chip) {
    const after = $('#tbMine') ?? $('#tbDesk'); if (!after) return;
    after.insertAdjacentHTML('afterend', `<button class="tb2" id="tbWork" data-tool="work">${ICON('work')}<span></span></button>`);
    chip = need($('#tbWork'), '#tbWork');
    chip.onclick = () => { if (document.body.classList.contains('set-open')) setClose(); workOpen('today'); };
    toolsPinMark();
  }
  chip.classList.toggle('run', !!r);
  chip.classList.toggle('paused', r?.paused != null);
  chip.classList.toggle('ask', !!r && !!WK.now?.gap);
  chip.title = r ? `${r.paused != null ? 'בהפסקה' : 'השעון פועל'}: ${wkName(r.job)}` : WORK_NAME;
  need($('span', chip), 'the chip').textContent = r ? wkDur(wkElapsed()) : 'ניהול זמן';
}

/* ---------- the clock's actions ---------- */
async function wkStart(job: number, note = '', kind: number | null = null, task = 0): Promise<void> {
  try {
    const t = Date.now();
    wkSetNow(await DESK.call('work_start', { job, off: wkOff(t), ...(note ? { note } : {}), ...(kind != null ? { kind } : {}), ...(task ? { task } : {}) }));
    if (S.workJob !== job) { S.workJob = job; save(); }
    await wkWordsMark();
  } catch (e) { toast(wkErr(e)); }
  wkRedraw();
}
async function wkStop(): Promise<void> {
  const r = wkRunning(); if (!r) return;
  const unit = wkUnit(r.job);
  let out: number | null = null;
  if (unit) {
    const wrote = await wkWordsDone(r.id, unit);
    const v = await okPrompt(wrote != null ? `כמה ${unit} נעשו? נספרו ${wrote} מילים שנכתבו בתוכנה מאז שהשעון הופעל.` : `כמה ${unit} נעשו? (אפשר להשאיר ריק)`, wrote != null ? wrote : '', { title: 'סיום העבודה', ok: 'סיום' });
    if (v == null) return;
    const n = parseFloat(v.replace(',', '.'));
    if (Number.isFinite(n) && n >= 0) out = n;
  }
  const note = $<HTMLInputElement>('#wkNote')?.value.trim();
  try {
    await DESK.call('work_stop', { ...(out != null ? { out } : {}), ...(note != null ? { note } : {}) });
    wkSetNow(await DESK.call('work_now', {}));
  } catch (e) { toast(wkErr(e)); }
  wkRedraw();
}
async function wkPause(): Promise<void> {
  const r = wkRunning(); if (!r) return;
  try { wkSetNow(await DESK.call('work_pause', { on: r.paused == null })); } catch (e) { toast(wkErr(e)); }
  wkRedraw();
}
/** The key of the clock: stops a running one, or starts on the job used last. */
async function wkToggle(): Promise<void> {
  if (!WK.now) await wkLoad();
  if (wkRunning()) { await wkStop(); return; }
  const job = S.workJob && WK.by.get(S.workJob) && !WK.by.get(S.workJob)?.gone ? S.workJob : (WK.now?.last_job ?? 0);
  if (job && WK.by.get(job) && !WK.by.get(job)?.gone) { await wkStart(job); toast('השעון פועל: ' + wkName(job)); } else workOpen('today');
}
/** At the program's start: the icon beside the system's clock hears of its setting, and a clock left running
    while the program and the computer were closed is asked about — the stretch since the last moment the
    program (or the icon) said it was alive is a gap like any other. Nothing is ever stopped by itself. */
async function wkWake(): Promise<void> {
  if (!TOOLS.on('work')) { await wkTraySync(); return; }
  await wkLoad();
  wkKeyLook().catch((e: unknown) => console.warn('work', e));
  wkSederWatch();
  const n = WK.now; if (!n) return;
  const r = n.rec;
  if (r && r.paused == null && n.beat && n.now - n.beat >= 5 * 60000) wkSetNow(await DESK.call('work_gap', { from: Math.max(n.beat, r.start), to: n.now }));
  await wkGapAsk();
}
/* back at the program's window: the icon beside the system's clock may have moved the clock meanwhile */
window.addEventListener('focus', () => {
  if (!TOOLS.on('work') || Date.now() - WK.synced < 3000 || (!wkRunning() && !wkTrayOn())) return;
  wkSync().catch((e: unknown) => console.warn('work', e));
});

/* ---------- the tab ---------- */
/** The tool comes down over the page as the settings do (72-tool-sheet.ts; the owner's decision: not a tab);
    with no section said it opens and closes, with one it is shown at that section. */
function workOpen(sec?: string): void {
  if (sec && WK_SECS.some(s => s.id === sec)) { S.workSec = sec; save(); }
  if (sec && toolSheetOn('work')) { wkShow(); return; }
  toolSheetOpen('work', wkShow, () => { wkSideClose(); wkTimers(); });
}
function wkGo(sec: string): void {
  if (S.workSec !== sec) { S.workSec = sec; save(); }
  wkShow();
}
/** the sections shown: the money's only while the tool shows money */
const wkSecs = (): WkSection[] => WK_SECS.filter(s => s.id !== 'money' || wkShowPay());
function wkSec(): WkSection {
  return wkSecs().find(s => s.id === S.workSec) ?? need(WK_SECS[0], 'a section');
}
function wkShow(): void {
  const view = toolSheetHost('work'); if (!view) return;
  const sec = wkSec();
  if (!WK.month) WK.month = wkIso(new Date()).slice(0, 7);
  view.innerHTML = `<div class="mn wk">
      <section class="mnmain wkmain">
        <header class="mnhead">
          <div class="mnttl"><h2>${esc(sec.name)}</h2><small>${esc(sec.about)}</small></div>
          <div class="wkheadbtn" id="wkHead"></div>
        </header>
        <div class="mnbody" id="wkBody"><div class="mnwait">טוען…</div></div>
        <aside class="wkside" id="wkSide" hidden></aside>
      </section></div>`;
  // the side bar is the one all the tools' sheets share (72-side-bar.ts); only whether it is folded is this tool's own
  sheetBar(need($('.mn', view), '.mn'), { name: WORK_NAME, icon: 'work', secs: wkSecs(), cur: sec.id, go: wkGo, set: { name: 'הגדרות הכלי', open: () => openSettings(['tools', 'tool-work']) }, fold: 'workFold' });
  wkRedraw(true);
}
/** The section is drawn again from what the engine keeps now (after every change). */
function wkRedraw(load = true): void {
  const body = $('#wkBody'); if (!body) { wkTimers(); return; }
  const n = ++WK.n, sec = wkSec();
  (load ? wkLoad() : Promise.resolve()).then(() => { if (n === WK.n && body.isConnected) return sec.draw(body); return undefined; })
    .then(() => wkTimers())
    .catch((e: unknown) => { console.warn('work', e); if (n === WK.n && body.isConnected) body.innerHTML = `<div class="mnempty">${ICON('work')}<b>הנתונים לא נקראו</b><span>${esc(wkErr(e))}</span></div>`; });
}
const wkHead = (html: string): HTMLElement => { const h = need($('#wkHead'), '#wkHead'); h.innerHTML = html; return h; };

/* ---------- a day and its records (the journal, and today) ---------- */
/** the strip of the day's 24 hours: each record at its hours, in its job's colour */
function wkStrip(d: Engine.WorkDay): string {
  const parts = d.recs.map(r => {
    const end = r.end ?? (r.start + r.ms + r.brk);
    const from = r.at / 1440 * 100, w = Math.max(.35, Math.min(100 - from, (end - r.start) / 86400000 * 100));
    return `<i style="inset-inline-start:${from.toFixed(2)}%;width:${w.toFixed(2)}%;background:${esc(wkColor(r.job))}"></i>`;
  }).join('');
  return `<div class="wkstrip" aria-hidden="true">${parts}</div>`;
}
const wkClockOf = (t: number): string => { const d = new Date(t); return `${d.getHours()}:${wkPad(d.getMinutes())}`; };
function wkRecHtml(r: Engine.WorkRecRow): string {
  const run = r.end == null;
  return `<button class="wkrec ${run ? 'run' : ''}" data-rec="${r.id}" style="--c:${esc(wkColor(r.job))}">
      <span class="wkrn"><b>${esc(r.note || wkChain(r.job).at(-1)?.name || '')}</b><small>${esc(wkName(r.job))}${wkKindName(r.kind) ? ' · ' + esc(wkKindName(r.kind)) : ''}</small></span>
      ${r.out != null ? `<span class="wkrout">${r.out.toLocaleString('he-IL')} ${esc(wkUnit(r.job))}</span>` : ''}
      <span class="wkrt">${wkClockOf(r.start)} – ${run ? 'עכשיו' : wkClockOf(r.end ?? 0)}</span>
      <span class="wkrd">${wkDur(r.ms)}</span>
      ${wkShowPay() && r.pay >= .5 ? `<span class="wkrp">${wkMoney(r.pay, r.cur)}</span>` : ''}
    </button>`;
}
function wkDayHtml(d: Engine.WorkDay, open: boolean): string {
  const date = need(d.day.split('-').map(Number), 'a date');
  return `<div class="wkday ${open ? 'open' : ''}" data-day="${d.day}">
      <button class="wkdh" aria-expanded="${open}">
        <span class="wkdn"><b>יום ${WK_DAYS[d.dow] ?? ''}, ${esc(d.heb)}</b><small>${date[2]}.${date[1]}.${date[0]}</small></span>
        ${wkShowPay() && wkAnyPay(d) ? `<span class="wkdp">${wkSum(d.pay, d.other)}</span>` : ''}
        <span class="wkdt">${wkDur(d.ms)}</span>
        ${ICON('chev', 'wkchev')}
      </button>
      ${wkStrip(d)}
      <div class="wkrecs">${d.recs.map(wkRecHtml).join('')}</div>
    </div>`;
}
function wkWireDays(root: HTMLElement, days: Engine.WorkDay[]): void {
  $$('.wkdh', root).forEach(b => b.onclick = () => {
    const box = need(b.closest<HTMLElement>('.wkday'), 'a day'), day = need(box.dataset['day'], 'a day');
    if (WK.flip.has(day)) WK.flip.delete(day); else WK.flip.add(day);
    b.setAttribute('aria-expanded', String(box.classList.toggle('open')));
  });
  const recs = new Map(days.flatMap(d => d.recs.map(r => [r.id, r] as const)));
  $$('.wkrec', root).forEach(b => b.onclick = () => { const r = recs.get(+need(b.dataset['rec'], 'a record')); if (r) wkEditRec(r); });
}

/* ---------- היום ---------- */
async function wkDrawToday(body: HTMLElement): Promise<void> {
  const n = WK.n;
  const today = wkIso(new Date());
  const [days, goals] = await Promise.all([DESK.call('work_days', { from: today, to: today }), DESK.call('work_goals', await wkPeriods())]);
  if (n !== WK.n || !body.isConnected) return; // a newer drawing was asked for meanwhile: this one would put old rows over it
  const r = wkRunning();
  const job = r ? r.job : (S.workJob && WK.by.get(S.workJob) && !WK.by.get(S.workJob)?.gone ? S.workJob : (WK.now?.last_job ?? 0));
  const any = wkTree(false).length > 0;
  wkHead(`<button class="pbtn" id="wkAdd">${ICON('plus')}רשומה ידנית</button>`);
  const d = days.days[0];
  body.innerHTML = !any ? `<div class="mnempty">${ICON('work')}<b>עוד אין עבודות</b><span>מתחילים מהוספת לקוח או עבודה, ואז מפעילים עליה את השעון.</span><button class="pbtn pri" id="wkFirst">${ICON('plus')}עבודה ראשונה</button></div>` : `
    <div class="wktop">
      <div class="wkclockcard ${r ? (r.paused != null ? 'paused' : 'on') : ''}">
        <div class="wkpicks"><label class="wkpick"><span>עבודה</span><select id="wkJob" aria-label="עבודה">${wkJobOptionsShown(job)}</select></label>
          ${WK.kinds.length ? `<label class="wkpick kind"><span>סוג עבודה</span><select id="wkKind" aria-label="סוג עבודה">${wkKindOptions(r ? r.kind : wkKindOf(job), 'בלי סוג')}</select></label>` : ''}</div>
        <input id="wkNote" class="wkin" type="text" placeholder="מה עושים עכשיו? (לא חובה)" value="${esc(r ? r.note : '')}" aria-label="תיאור">
        <div class="wkclock" id="wkClock" role="timer">${wkDur(wkElapsed(), true)}</div>
        <div class="wkstate">${r ? (r.paused != null ? 'בהפסקה' : `פועל מאז ${wkClockOf(r.start)}`) : 'השעון עומד'}</div>
        ${wkFocusLine()}
        <div id="wkMemoAt">${wkMemoHtml(job)}</div>
        ${WK.now?.gap ? `<button class="wkgapnote" id="wkGapB">${ICON('info')}בין <bdi>${wkClockOf(WK.now.gap.from)}</bdi> ל־<bdi>${wkClockOf(WK.now.gap.to)}</bdi> לא נגעת במחשב. האם העבודה נמשכה?</button>` : ''}
        <div class="wkbtns">${r
          ? `<button class="pbtn" id="wkPauseB">${ICON(r.paused != null ? 'play' : 'pause')}${r.paused != null ? 'המשך' : 'הפסקה'}</button><button class="pbtn pri" id="wkStopB">${ICON('stop')}סיום ושמירה</button>${r.paused == null ? wkFocusButton() : ''}`
          : `<button class="pbtn pri big" id="wkStartB">${ICON('play')}התחלת עבודה</button>${wkFocusButton()}`}</div>
      </div>
      <div class="wkgoalcard">
        <h3>היעדים שלי</h3>
        ${[...goals.filter(g => g.per !== 'total'), ...wkBudgetsOf(goals, job)].map(wkGoalBar).join('') || `<p class="wkmuted">עוד לא נקבעו יעדים ליום, לשבוע או לחודש.</p>`}
        <button class="wklink" id="wkToGoals">ליעדים${ICON('next')}</button>
      </div>
    </div>
    <div id="wkMine" class="wkmine"></div>
    <h3 class="wkh">היום <small>${wkDur(d ? d.ms : 0)}${wkShowPay() && d && wkAnyPay(d) ? ' · ' + wkSum(d.pay, d.other) : ''}</small></h3>
    ${d ? `<div class="wkday open today" data-day="${d.day}">${wkStrip(d)}<div class="wkrecs">${d.recs.slice().reverse().map(wkRecHtml).join('')}</div></div>` : `<p class="wkmuted">עוד לא נרשמה עבודה היום.</p>`}`;
  need($('#wkAdd'), '#wkAdd').onclick = () => wkEditRec(null);
  const first = $('#wkFirst'); if (first) first.onclick = () => wkEditJob(null);
  if (!any) return;
  wkWireDays(body, days.days);
  wkTodayMine().catch((e: unknown) => console.warn('work', e));
  const sel = need($<HTMLSelectElement>('#wkJob'), '#wkJob');
  sel.onchange = async () => {
    const id = +sel.value; if (!id) return;
    const memo = $('#wkMemoAt'); if (memo) memo.innerHTML = wkMemoHtml(id);
    if (!wkRunning()) { S.workJob = id; save(); if (ksel) ksel.value = String(wkKindOf(id)); return; }
    // another job while the clock runs: the clock goes over to it at this moment
    if (await okConfirm(`לעבור עכשיו אל "${wkName(id)}"? העבודה הנוכחית תסתיים ותישמר.`, { title: 'החלפת עבודה', ok: 'מעבר' })) await wkStart(id); else wkRedraw(false);
  };
  // another kind of work while the clock runs: from this moment, so each kind keeps its own time and pay
  const ksel = $<HTMLSelectElement>('#wkKind');
  if (ksel) ksel.onchange = async () => {
    const cur = wkRunning(); if (!cur) return;
    if (Date.now() - cur.start < 60000) { try { await DESK.call('work_rec_put', { ...cur, kind: +ksel.value }); cur.kind = +ksel.value; } catch (e) { toast(wkErr(e)); } wkRedraw(); return; }
    await wkStart(cur.job, cur.note, +ksel.value, cur.task);
  };
  const note = need($<HTMLInputElement>('#wkNote'), '#wkNote');
  note.onchange = () => { const cur = wkRunning(); if (cur) DESK.call('work_rec_put', { ...cur, note: note.value }).then(() => { cur.note = note.value.trim(); }).catch((e: unknown) => toast(wkErr(e))); };
  const start = $('#wkStartB'); if (start) start.onclick = () => { const id = +sel.value; if (id) wkStart(id, note.value.trim(), ksel ? +ksel.value : null); else toast('יש לבחור עבודה'); };
  const stop = $('#wkStopB'); if (stop) stop.onclick = () => wkStop();
  const gap = $('#wkGapB'); if (gap) gap.onclick = () => { wkGapAsk(true).catch((e: unknown) => console.warn('work', e)); };
  const pause = $('#wkPauseB'); if (pause) pause.onclick = () => wkPause();
  // a focus session: on a running clock it only begins the count; on a resting one the clock starts with it
  const focus = $('#wkFocusB');
  if (focus) focus.onclick = async () => {
    if (wkFocusOn()) { wkFocusOff(); wkRedraw(false); return; }
    if (!wkRunning()) {
      const id = +sel.value; if (!id) { toast('יש לבחור עבודה'); return; }
      await wkStart(id, note.value.trim(), ksel ? +ksel.value : null);
      if (!wkRunning()) return;
    }
    wkFocusStart();
  };
  need($('#wkToGoals'), '#wkToGoals').onclick = () => wkGo('goals');
}
/** the jobs offered to the clock: without the hidden ones (but with the one chosen, whatever it is) */
function wkJobOptionsShown(sel: number): string {
  return `<option value="0">בחירת עבודה…</option>` + wkTree().filter(({ j }) => !j.hidden || j.id === sel)
    .map(({ j, depth }) => `<option value="${j.id}" ${j.id === sel ? 'selected' : ''}>${'\u00a0\u00a0\u00a0'.repeat(depth)}${esc(j.name)}</option>`).join('');
}
/** today, and the first day of this week and month, as the goals are counted */
async function wkPeriods(): Promise<Engine.WorkGoalsArgs> {
  const d = new Date(), w = new Date(d);
  w.setDate(d.getDate() - (d.getDay() - (S.workWeek === 1 ? 1 : 0) + 7) % 7);
  const month = wkHebOn() ? (await DESK.call('work_hmonth', { day: wkIso(d) })).month.from : wkIso(d).slice(0, 8) + '01';
  return { day: wkIso(d), week: wkIso(w), month };
}
const WK_PER: Record<string, string> = { day: 'היום', week: 'השבוע', month: 'החודש', total: 'העבודה כולה' };
function wkGoalBar(g: Engine.WorkGoalRow): string {
  const want = g.mins * 60000, pct = want ? Math.min(100, g.ms / want * 100) : 0;
  // the hours of a whole job are its budget: past it, the line says by how much
  const over = g.per === 'total' && g.ms > want;
  return `<div class="wkgoal ${over ? 'over' : g.ms >= want ? 'done' : ''}">
      <div class="wkgl"><b>${WK_PER[g.per] ?? ''}</b>${g.job ? `<small>${wkDot(g.job)}${esc(wkName(g.job))}</small>` : ''}<span><bdi>${wkDur(g.ms)}</bdi> מתוך <bdi>${wkDur(want)}</bdi>${over ? ` · חריגה של <bdi>${wkDur(g.ms - want)}</bdi>` : ''}</span></div>
      <div class="wkbar"><i style="width:${pct.toFixed(1)}%"></i></div>
    </div>`;
}

/* ---------- יומן ---------- */
interface WkRange { from: string; to: string; title: string; heb: Engine.WorkHebMonth | null }
const wkHebOn = (): boolean => S.workHeb === true;
/** The month shown, the civil one or — for a user who counts so (S.workHeb) — the Hebrew one, which the engine
    gives with its year (work_hmonth). */
async function wkRange(): Promise<WkRange> {
  if (!WK.month) WK.month = wkIso(new Date()).slice(0, 7);
  if (wkHebOn()) {
    if (!WK.hday) WK.hday = WK.month === wkIso(new Date()).slice(0, 7) ? wkIso(new Date()) : WK.month + '-15';
    const h = WK.heb && WK.hday >= WK.heb.month.from && WK.hday <= WK.heb.month.to ? WK.heb : await DESK.call('work_hmonth', { day: WK.hday });
    WK.heb = h;
    return { from: h.month.from, to: h.month.to, title: h.month.name, heb: h };
  }
  const [y, m] = WK.month.split('-').map(Number);
  const first = new Date(need(y, 'year'), need(m, 'month') - 1, 1), last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  return { from: wkIso(first), to: wkIso(last), title: first.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }), heb: null };
}
/** the month (or, in the year's chart, the year) before or after the one shown */
function wkMonthStep(by: number, year = false): void {
  const h = WK.heb;
  if (wkHebOn() && h) {
    WK.hday = year ? (by < 0 ? h.prev_year : h.next_year) : (by < 0 ? h.prev : h.next);
    WK.month = WK.hday.slice(0, 7);
    return;
  }
  const [y, m] = WK.month.split('-').map(Number);
  WK.month = wkIso(new Date(need(y, 'year'), need(m, 'month') - 1 + by * (year ? 12 : 1), 1)).slice(0, 7);
  WK.hday = '';
}
/** the days between two days, "2026-12-01" → "2026-12-24" = 23 */
const wkDaysBetween = (from: string, to: string): number => Math.round((new Date(to + 'T12:00').getTime() - new Date(from + 'T12:00').getTime()) / 86400000);
const wkMonthNav = (title: string): string =>
  `<div class="wkmonth"><button class="wkib" id="wkPrev" title="החודש הקודם">${ICON('prev')}</button><b>${esc(title)}</b><button class="wkib" id="wkNext" title="החודש הבא">${ICON('next')}</button></div>`;
function wkWireMonth(): void {
  need($('#wkPrev'), '#wkPrev').onclick = () => { wkMonthStep(-1); wkRedraw(false); };
  need($('#wkNext'), '#wkNext').onclick = () => { wkMonthStep(1); wkRedraw(false); };
}
async function wkDrawLog(body: HTMLElement): Promise<void> {
  const n = WK.n, range = await wkRange();
  const args = { from: range.from, to: range.to, ...(WK.logJob ? { job: WK.logJob } : {}), ...(WK.logKind ? { kind: WK.logKind } : {}), ...(WK.logQ ? { q: WK.logQ } : {}) };
  const days = await DESK.call('work_days', args);
  // the filter changed again while the engine read: the newer drawing shows it, whichever answer comes last
  if (n !== WK.n) return;
  // words being typed in the search box while the list is drawn anew stay in it, with the caret
  const was = $<HTMLInputElement>('#wkFQ', body), typed = was ? was.value : WK.logQ, at = was && document.activeElement === was ? was.selectionStart : null;
  if (was) was.onblur = was.onchange = null; // taken off the page, a box says it changed
  wkHead(`<button class="pbtn" id="wkXls" ${days.n ? '' : 'disabled'}>${ICON('download')}ייצוא ל־Excel</button><button class="pbtn pri" id="wkAdd">${ICON('plus')}הוספת רשומה</button>`);
  const openAll = !!S.workOpen;
  body.innerHTML = `
    <div class="wkbarrow">
      ${wkMonthNav(range.title)}
      <select id="wkFJob" class="wksel" aria-label="סינון לפי עבודה">${wkJobOptions(WK.logJob, 'כל העבודות')}</select>
      ${WK.kinds.length ? `<select id="wkFKind" class="wksel" aria-label="סינון לפי סוג עבודה">${wkKindOptions(WK.logKind, 'כל הסוגים')}</select>` : ''}
      <div class="wkfind"><input id="wkFQ" type="search" placeholder="חיפוש ברשומות" value="${esc(typed)}" aria-label="חיפוש ברשומות">${ICON('search')}</div>
      <div class="mngrow"></div>
      <div class="wksum"><span>${days.n} רשומות</span><b>${wkDur(days.ms)}</b>${wkShowPay() && wkAnyPay(days) ? `<b class="pay">${wkSum(days.pay, days.other)}</b>` : ''}</div>
    </div>
    <div class="wkdays">${days.days.map(d => wkDayHtml(d, openAll !== WK.flip.has(d.day))).join('') || `<div class="mnempty">${ICON('calendar')}<b>אין רשומות בחודש הזה</b><span>${WK.logJob || WK.logKind || WK.logQ ? 'אפשר לנקות את הסינון, או לעבור לחודש אחר.' : 'מפעילים את השעון ב"היום", או מוסיפים רשומה ידנית.'}</span></div>`}</div>`;
  wkWireMonth();
  wkWireDays(body, days.days);
  const fj = need($<HTMLSelectElement>('#wkFJob'), '#wkFJob');
  fj.onchange = () => { WK.logJob = +fj.value; wkRedraw(false); };
  const fk = $<HTMLSelectElement>('#wkFKind'); if (fk) fk.onchange = () => { WK.logKind = +fk.value; wkRedraw(false); };
  const fq = need($<HTMLInputElement>('#wkFQ'), '#wkFQ');
  const find = (): void => { const q = fq.value.trim(); if (q !== WK.logQ) { WK.logQ = q; wkRedraw(false); } };
  fq.onchange = fq.onblur = find;
  if (at !== null) { fq.focus(); fq.setSelectionRange(at, at); }
  fq.onkeydown = e => { if (e.key === 'Enter') find(); else if (e.key === 'Escape' && fq.value) { e.stopPropagation(); fq.value = ''; WK.logQ = ''; wkRedraw(false); } };
  need($('#wkAdd'), '#wkAdd').onclick = () => wkEditRec(null);
  need($('#wkXls'), '#wkXls').onclick = async () => {
    const p: unknown = await DESK.saveAs(`שעות עבודה ${range.title}.xlsx`);
    if (typeof p !== 'string' || !p) return;
    try { const n = await DESK.call('work_export', { ...args, path: p }); toast(`נשמרו ${n} רשומות`); } catch (e) { toast(wkErr(e), 6000); }
  };
}

/* ---------- the side panel: a record, a job ---------- */
function wkSide(title: string, html: string): HTMLElement {
  const side = need($('#wkSide'), '#wkSide');
  side.innerHTML = `<header><b>${esc(title)}</b><button class="wkib" id="wkSideX" title="סגירה">${ICON('close')}</button></header><div class="wkform">${html}</div>`;
  side.hidden = false;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) side.animate([{ transform: 'translateX(-24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 150, easing: 'ease-out' });
  need($('#wkSideX'), '#wkSideX').onclick = wkSideClose;
  side.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); wkSideClose(); } };
  return side;
}
function wkSideClose(): void { const s = $('#wkSide'); if (s) { s.hidden = true; s.innerHTML = ''; } }
/** what was deleted can come back: a line at the page's foot, for a few seconds */
function wkUndo(text: string, back: () => Promise<unknown>): void {
  $('#wkUndo')?.remove();
  const main = $('.wkmain'); if (!main) return;
  main.insertAdjacentHTML('beforeend', `<div id="wkUndo" class="wkundo"><span>${esc(text)}</span><button class="wklink">ביטול המחיקה</button></div>`);
  const bar = need($('#wkUndo'), '#wkUndo');
  need($('button', bar), 'undo').onclick = () => { bar.remove(); back().then(() => wkRedraw()).catch((e: unknown) => toast(wkErr(e))); };
  setTimeout(() => bar.remove(), 9000);
}
/** an hour as it is typed — 8:30, 08.30, 0830, 17 — as "08:30"; '' when it is no hour */
function wkHm(v: string): string {
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(v.trim()); if (!m) return '';
  const h = +need(m[1], 'hour'), min = +(m[2] ?? 0);
  return h < 24 && min < 60 ? `${wkPad(h)}:${wkPad(min)}` : '';
}
/** a day as it is typed, "24.12.2026" ("24/12", "24.12.26": this year, this century) → "2026-12-24", or '' */
function wkDate(v: string): string {
  const m = /^\s*(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?\s*$/.exec(v); if (!m) return '';
  const d = +(m[1] ?? 0), mo = +(m[2] ?? 0), y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : new Date().getFullYear();
  const t = new Date(y, mo - 1, d);
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? wkIso(t) : '';
}
function wkEditRec(rec: Engine.WorkRec | null): void {
  const now = new Date();
  const start = new Date(rec ? rec.start : now.getTime() - 3600000), end = rec ? (rec.end != null ? new Date(rec.end) : null) : now;
  const job = rec ? rec.job : (S.workJob ?? 0);
  const hm = (d: Date): string => `${wkPad(d.getHours())}:${wkPad(d.getMinutes())}`;
  const side = wkSide(rec ? 'עריכת רשומה' : 'רשומה חדשה', `
      <label>עבודה<select id="weJob">${wkJobOptions(job, 'בחירת עבודה…')}</select></label>
      ${WK.kinds.length ? `<label>סוג עבודה<select id="weKind">${wkKindOptions(rec ? rec.kind : wkKindOf(job), 'בלי סוג')}</select></label>` : ''}
      <label>תיאור<input id="weNote" type="text" value="${esc(rec ? rec.note : '')}"></label>
      <label>פרטים<textarea id="weDet" rows="3">${esc(rec ? rec.details : '')}</textarea></label>
      <label>יום<input id="weDay" type="text" inputmode="numeric" maxlength="10" placeholder="24.12.2026" dir="ltr" value="${start.getDate()}.${start.getMonth() + 1}.${start.getFullYear()}"></label>
      <div class="wkrow2"><label>התחלה<input id="weFrom" type="text" inputmode="numeric" maxlength="5" placeholder="08:30" dir="ltr" value="${hm(start)}"></label>
        <label>סיום${end ? `<input id="weTo" type="text" inputmode="numeric" maxlength="5" placeholder="10:00" dir="ltr" value="${hm(end)}">` : `<span class="wkmuted wkrun">השעון פועל</span>`}</label></div>
      <div class="wkrow2"><label>הפסקות (דקות)<input id="weBrk" type="number" min="0" step="1" value="${rec ? Math.round(rec.brk / 60000) : 0}"></label>
        <label>תפוקה<input id="weOut" type="number" min="0" step="any" value="${rec && rec.out != null ? rec.out : ''}" placeholder="${esc(wkUnit(job) || 'לא נספרת')}"></label></div>
      <div class="wktotal">זמן עבודה <b id="weSum"></b></div>
      <div class="wkfoot">${rec ? `<button class="pbtn danger" id="weDel">${ICON('trash')}מחיקה</button>` : ''}<span class="mngrow"></span><button class="pbtn" id="weNo">ביטול</button><button class="pbtn pri" id="weOk">שמירה</button></div>`);
  const el = <T extends HTMLElement = HTMLInputElement>(id: string): T => need($<T>('#' + id, side), id);
  const read = (): Engine.WorkRec | string => {
    const day = wkDate(el('weDay').value), from = wkHm(el('weFrom').value);
    const s = from ? new Date(`${day}T${from}`).getTime() : NaN;
    if (!day || !Number.isFinite(s)) return 'חסרים היום או שעת ההתחלה (יום נכתב כך: 24.12.2026, ושעה כך: 08:30)';
    let e: number | null = null;
    const to = $<HTMLInputElement>('#weTo', side);
    if (to) {
      const hour = wkHm(to.value);
      const d = new Date(`${day}T${hour}`);
      if (!hour || !Number.isFinite(d.getTime())) return 'חסרה שעת הסיום (שעה נכתבת כך: 17:45)';
      if (d.getTime() <= s) d.setDate(d.getDate() + 1);   // past midnight
      e = d.getTime();
    }
    const out = parseFloat(el('weOut').value);
    return { id: rec ? rec.id : 0, job: +el<HTMLSelectElement>('weJob').value, start: s, end: e, off: wkOff(s), brk: Math.max(0, Math.round(+el('weBrk').value || 0)) * 60000,
      paused: rec && e == null ? (rec.paused ?? null) : null, note: el('weNote').value, details: el<HTMLTextAreaElement>('weDet').value, out: Number.isFinite(out) ? out : null, kind: +($<HTMLSelectElement>('#weKind', side)?.value ?? (rec ? rec.kind : 0)), task: rec ? rec.task : 0 };
  };
  const sum = (): void => { const r = read(); el<HTMLElement>('weSum').textContent = typeof r === 'string' ? '' : wkDur(Math.max(0, (r.end ?? Date.now()) - r.start - r.brk)); };
  $$<HTMLInputElement>('input', side).forEach(i => i.addEventListener('input', sum));
  sum();
  // a new record takes the usual kind of the job chosen
  if (!rec) el<HTMLSelectElement>('weJob').addEventListener('change', () => { const k = $<HTMLSelectElement>('#weKind', side); if (k) k.value = String(wkKindOf(+el<HTMLSelectElement>('weJob').value)); });
  el<HTMLElement>('weNo').onclick = wkSideClose;
  el<HTMLElement>('weOk').onclick = async () => {
    const r = read();
    if (typeof r === 'string') { toast(r); return; }
    if (!r.job) { toast('יש לבחור עבודה'); return; }
    try { await DESK.call('work_rec_put', r); wkSideClose(); wkRedraw(); } catch (e) { toast(wkErr(e), 5000); }
  };
  const del = $('#weDel', side);
  if (del && rec) del.onclick = async () => {
    try { await DESK.call('work_rec_del', { id: rec.id }); } catch (e) { toast(wkErr(e)); return; }
    wkSideClose(); wkRedraw();
    wkUndo('הרשומה נמחקה', () => DESK.call('work_rec_del', { id: rec.id, back: true }));
  };
  el('weNote').focus();
}
function wkEditJob(job: WkJob | null, parent = 0): void {
  const p = job ? job.parent : parent;
  const color = job?.color ?? '';
  const rateNow = job ? wkRateNow(job) : null, sign = (job ? wkCur(job.id) : wkCur(p)) || '₪';
  // a job can go under a client or a job (three levels), and never under itself
  const places = wkTree().filter(({ j, depth }) => depth < 2 && (!job || !wkChain(j.id).some(x => x.id === job.id)));
  const side = wkSide(job ? 'עריכת עבודה' : (p ? 'עבודה חדשה' : 'לקוח או עבודה חדשה'), `
      <label>שם<input id="wjName" type="text" value="${esc(job ? job.name : '')}"></label>
      <label>בתוך<select id="wjParent"><option value="0">ברמה הראשונה (לקוח)</option>${places.map(({ j, depth }) => `<option value="${j.id}" ${j.id === p ? 'selected' : ''}>${'\u00a0\u00a0\u00a0'.repeat(depth)}${esc(j.name)}</option>`).join('')}</select></label>
      <div class="wkcolors" id="wjColors" role="radiogroup" aria-label="צבע"><span>צבע</span>
        <button class="wkc auto ${color ? '' : 'sel'}" data-c="" title="כמו העבודה שמעליה">א</button>
        ${WK_COLORS.map(c => `<button class="wkc ${c === color ? 'sel' : ''}" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>
      ${p === 0 && wkShowPay() ? `<div class="wkrow2"><label>מטבע<select id="wjCur">${WK_CURS.map(c => `<option value="${c[0]}" ${c[0] === (job?.cur ?? '') ? 'selected' : ''}>${c[1]}</option>`).join('')}${job && job.cur && !WK_CURS.some(c => c[0] === job.cur) ? `<option value="${esc(job.cur)}" selected>${esc(job.cur)}</option>` : ''}</select></label>
        <label>עיגול הזמן לחיוב<select id="wjRound">${[0, 5, 10, 15, 30, 60].map(m => `<option value="${m}" ${m === (job?.round ?? 0) ? 'selected' : ''}>${m ? (m === 60 ? 'לשעה שלמה' : `ל־${m} דקות`) : 'בלי עיגול'}</option>`).join('')}</select></label></div>` : ''}
      ${p === 0 && wkShowPay() && (wkVatRate() || (job?.vat ?? 0) > 0) ? `<label class="wkchk" id="wjVatL"><input id="wjVat" type="checkbox" ${(job?.vat ?? 0) > 0 ? 'checked' : ''}> החשבון כולל מע"מ (${wkVatRate() || job?.vat}%)</label>` : ''}
      <div class="wkrow2"><label>תעריף לשעה (${sign})<input id="wjRate" type="number" min="0" step="any" value="${rateNow ?? ''}" placeholder="כמו שמעליה"></label>
        <label>מחיר קבוע לעבודה (${sign})<input id="wjFixed" type="number" min="0" step="any" value="${job && job.fixed != null ? job.fixed : ''}" placeholder="אין"></label></div>
      <div id="wjFromBox" class="wkfrom" hidden><span>התעריף החדש חל</span>
        <select id="wjFrom" aria-label="ממתי התעריף החדש חל"><option value="today">מהיום והלאה</option><option value="day">מתאריך</option><option value="all">על כל השעות, גם אלה שכבר נרשמו</option></select>
        <input id="wjFromDay" type="text" inputmode="numeric" dir="ltr" value="${wkDayText(wkIso(new Date()))}" aria-label="התאריך" hidden>
        <small>השעות שנרשמו לפני כן נשארות בתעריף הקודם.</small></div>
      <div id="wjSince"></div>
      ${WK.kinds.length ? `<label>סוג העבודה הרגיל<select id="wjKind">${wkKindOptions(job ? job.kind : 0, 'כמו שמעליה')}</select></label>
      ${wkShowPay() ? `<div class="wkkrates"><span>תעריף לשעה לפי סוג עבודה (₪)</span>${WK.kinds.map(k => `<label>${esc(k.name)}<input data-kr="${k.id}" type="number" min="0" step="any" value="${job?.rates.find(x => x[0] === k.id)?.[1] ?? ''}" placeholder="${k.rate != null ? 'רגיל' : 'כמו העבודה'}"></label>`).join('')}</div>` : ''}` : ''}
      <label>יחידת תפוקה<input id="wjUnit" type="text" value="${esc(job ? job.unit : '')}" placeholder="למשל: עמודים, סימנים (לא חובה)"></label>
      <label>הערה קבועה ליד השעון<textarea id="wjMemo" rows="2" placeholder="מוצגת ליד השעון בכל פעם שעובדים על העבודה הזאת (לא חובה)">${esc(job ? job.memo : '')}</textarea></label>
      <label>פרטים<textarea id="wjDet" rows="3">${esc(job ? job.details : '')}</textarea></label>
      <label class="wkchk"><input id="wjHid" type="checkbox" ${job && job.hidden ? 'checked' : ''}> הסתרה מרשימת הבחירה של השעון</label>
      <div class="wkfoot">${job ? `<button class="pbtn danger" id="wjDel">${ICON('trash')}מחיקה</button>` : ''}<span class="mngrow"></span><button class="pbtn" id="wjNo">ביטול</button><button class="pbtn pri" id="wjOk">שמירה</button></div>`);
  if (job && job.fixed != null) wkQuoteBox(job.id, side).catch((e: unknown) => console.warn('work', e));
  const el = <T extends HTMLElement = HTMLInputElement>(id: string): T => need($<T>('#' + id, side), id);
  let col = color;
  $$('.wkc', side).forEach(b => b.onclick = () => { col = b.dataset['c'] ?? ''; $$('.wkc', side).forEach(x => x.classList.toggle('sel', x === b)); });
  const numOr = (id: string): number | null => { const v = parseFloat(el(id).value); return Number.isFinite(v) ? v : null; };
  // the pay as it changed: the changes kept, each with the way to take it back; a pay typed that is not the
  // one of now asks from when it holds
  let since: [string, number][] = job ? job.since.map((x): [string, number] => [x[0], x[1]]) : [];
  const first = job ? job.rate ?? null : null;
  const drawSince = (): void => {
    const box = el<HTMLElement>('wjSince');
    box.innerHTML = since.length ? `<div class="wksince"><span>התעריף לאורך הזמן</span>
        ${first != null ? `<div><b>${wkMoney(first, sign === '₪' ? '' : sign)}</b><small>עד ${wkDayText(since[0]?.[0] ?? '')}</small></div>` : ''}
        ${since.map((x, i) => `<div><b>${wkMoney(x[1], sign === '₪' ? '' : sign)}</b><small>החל מ־${wkDayText(x[0])}</small><button class="wkx" data-si="${i}" title="ביטול השינוי הזה">${ICON('x')}</button></div>`).join('')}</div>` : '';
    $$('[data-si]', box).forEach(b => b.onclick = () => { since.splice(+(b.dataset['si'] ?? -1), 1); const now = since[since.length - 1]?.[1] ?? first; el('wjRate').value = now != null ? String(now) : ''; drawSince(); askFrom(); });
  };
  const askFrom = (): void => {
    const now = since[since.length - 1]?.[1] ?? first, v = numOr('wjRate');
    el<HTMLElement>('wjFromBox').hidden = !(job && now != null && v != null && v !== now);
    el('wjFromDay').hidden = el<HTMLSelectElement>('wjFrom').value !== 'day';
  };
  el('wjRate').oninput = askFrom; el<HTMLSelectElement>('wjFrom').onchange = askFrom;
  drawSince();
  /** the first pay and its changes as they are to be kept, or null when the day typed is no day */
  const rateToKeep = (): { rate: number | null; since: [string, number][] } | null => {
    const now = since[since.length - 1]?.[1] ?? first, v = numOr('wjRate');
    if (v === now) return { rate: first, since };
    const how = el<HTMLSelectElement>('wjFrom').value;
    if (!job || now == null || v == null || how === 'all') return { rate: v, since: [] };
    const day = how === 'day' ? wkDate(el('wjFromDay').value) : wkIso(new Date());
    if (!day) return null;
    return { rate: first, since: [...since.filter(x => x[0] < day), [day, v]] };
  };
  el<HTMLElement>('wjNo').onclick = wkSideClose;
  el<HTMLElement>('wjOk').onclick = async () => {
    const keep = rateToKeep();
    if (!keep) { toast('התאריך שממנו התעריף חל אינו תקין'); el('wjFromDay').focus(); return; }
    const top = +el<HTMLSelectElement>('wjParent').value === 0;
    const j: Engine.WorkJob = { id: job ? job.id : 0, parent: +el<HTMLSelectElement>('wjParent').value, name: el('wjName').value, details: el<HTMLTextAreaElement>('wjDet').value, color: col,
      rate: keep.rate, since: keep.since, cur: top ? ($<HTMLSelectElement>('#wjCur', side)?.value ?? job?.cur ?? '') : '', round: top ? +($<HTMLSelectElement>('#wjRound', side)?.value ?? job?.round ?? 0) : 0, memo: el<HTMLTextAreaElement>('wjMemo').value,
      vat: top && !($<HTMLSelectElement>('#wjCur', side)?.value ?? job?.cur ?? '') && $<HTMLInputElement>('#wjVat', side)?.checked ? (wkVatRate() || job?.vat || 0) : 0,
      fixed: numOr('wjFixed'), unit: el('wjUnit').value, hidden: el('wjHid').checked, ord: job ? job.ord : 0, t: job ? job.t : 0,
      kind: +($<HTMLSelectElement>('#wjKind', side)?.value ?? (job ? job.kind : 0)),
      rates: wkShowPay() && WK.kinds.length ? $$<HTMLInputElement>('[data-kr]', side).flatMap((i): [number, number][] => { const v = parseFloat(i.value); return Number.isFinite(v) ? [[+need(i.dataset['kr'], 'a kind'), v]] : []; }) : (job ? job.rates : []) };
    try { const id = await DESK.call('work_job_put', j); if (!job && !S.workJob) { S.workJob = id; save(); } wkSideClose(); wkRedraw(); if (!job) wkLoad().then(() => wkTraySync()).catch((e: unknown) => console.warn('work', e)); } catch (e) { toast(wkErr(e), 5000); }
  };
  const del = $('#wjDel', side);
  if (del && job) del.onclick = async () => {
    const inside = WK.jobs.filter(x => !x.gone && x.id !== job.id && wkChain(x.id).some(c => c.id === job.id)).length;
    if (!await okConfirm(`למחוק את "${job.name}"${inside ? ` ואת ${inside} העבודות שבתוכה` : ''}? הרשומות שנרשמו עליה נשארות ביומן.`, { title: 'מחיקת עבודה', ok: 'מחיקה', danger: true })) return;
    try { await DESK.call('work_job_del', { id: job.id }); } catch (e) { toast(wkErr(e)); return; }
    wkSideClose(); wkRedraw();
    wkUndo('העבודה נמחקה', () => DESK.call('work_job_del', { id: job.id, back: true }));
  };
  el('wjName').focus();
}

function wkEditKind(kind: Engine.WorkKind | null): void {
  const side = wkSide(kind ? 'עריכת סוג עבודה' : 'סוג עבודה חדש', `
      <label>שם<input id="wkdName" type="text" value="${esc(kind ? kind.name : '')}" placeholder="למשל: הגהה"></label>
      ${wkShowPay() ? `<label>תעריף לשעה (₪)<input id="wkdRate" type="number" min="0" step="any" value="${kind && kind.rate != null ? kind.rate : ''}" placeholder="כמו העבודה"></label>
      <p class="wkmuted">התעריף כאן חל רק על עבודה שאין לה תעריף משלה. תעריף לסוג הזה אצל לקוח מסוים נקבע בעריכת הלקוח.</p>` : ''}
      <div class="wkfoot">${kind ? `<button class="pbtn danger" id="wkdDel">${ICON('trash')}מחיקה</button>` : ''}<span class="mngrow"></span><button class="pbtn" id="wkdNo">ביטול</button><button class="pbtn pri" id="wkdOk">שמירה</button></div>`);
  const el = (id: string): HTMLInputElement => need($<HTMLInputElement>('#' + id, side), id);
  el('wkdNo').onclick = wkSideClose;
  el('wkdOk').onclick = async () => {
    const rate = parseFloat($<HTMLInputElement>('#wkdRate', side)?.value ?? '');
    try { await DESK.call('work_kind_put', { id: kind ? kind.id : 0, name: el('wkdName').value, rate: Number.isFinite(rate) ? rate : (wkShowPay() ? null : (kind?.rate ?? null)), ord: kind ? kind.ord : 0, t: kind ? kind.t : 0 }); wkSideClose(); wkRedraw(); } catch (e) { toast(wkErr(e), 5000); }
  };
  const del = $('#wkdDel', side);
  if (del && kind) del.onclick = async () => {
    try { await DESK.call('work_kind_del', { id: kind.id }); } catch (e) { toast(wkErr(e)); return; }
    wkSideClose(); wkRedraw();
    wkUndo('סוג העבודה נמחק', () => DESK.call('work_kind_del', { id: kind.id, back: true }));
  };
  el('wkdName').focus();
}

/* ---------- עבודות ---------- */
async function wkDrawJobs(body: HTMLElement): Promise<void> {
  wkHead(`<button class="pbtn pri" id="wkNewJob">${ICON('plus')}לקוח או עבודה</button>`);
  const tree = wkTree();
  body.innerHTML = tree.length ? `<div class="wkjobs">${tree.map(({ j, depth }) => {
    const now = wkRateNow(j), pay = j.fixed != null ? `מחיר קבוע ${wkMoney(j.fixed, wkCur(j.id))}` : (now != null ? `${wkMoney(now, wkCur(j.id))} לשעה` : '');
    return `<div class="wkjob d${depth} ${j.hidden ? 'hid' : ''}" data-job="${j.id}">
        ${wkDot(j.id)}<span class="wkjn"><b>${esc(j.name)}</b>${j.hidden ? '<small>מוסתרת</small>' : ''}</span>
        ${wkShowPay() && pay ? `<span class="wkjr">${pay}</span>` : ''}
        ${j.out && wkUnit(j.id) ? `<span class="wkjo">${j.out.toLocaleString('he-IL')} ${esc(wkUnit(j.id))}${j.ms ? ` · ${wkDur(j.ms / j.out)} ל${esc(wkUnitOne(wkUnit(j.id)))}` : ''}</span>` : ''}
        <span class="wkjt">${j.n ? wkDur(j.ms) : ''}</span>
        <span class="wkja">
          <button class="wkib" data-a="start" title="הפעלת השעון על העבודה הזאת">${ICON('play')}</button>
          ${depth < 2 ? `<button class="wkib" data-a="add" title="עבודה חדשה בתוכה">${ICON('plus')}</button>` : ''}
          <button class="wkib" data-a="edit" title="עריכה">${ICON('pen')}</button>
        </span></div>`;
  }).join('')}</div>` : `<div class="mnempty">${ICON('folder')}<b>עוד אין עבודות</b><span>לקוח, ובתוכו העבודות שלו, ובכל עבודה אפשר גם פריטים. לכל אחד צבע ותעריף משלו, או של מה שמעליו.</span></div>`;
  body.insertAdjacentHTML('beforeend', `<h3 class="wkh">סוגי עבודה <small>מה עושים: הגהה, עריכה, עימוד. לא חובה</small></h3>
    <div class="wkkinds">${WK.kinds.map(k => `<button class="wkkind" data-kind="${k.id}"><b>${esc(k.name)}</b>${wkShowPay() && k.rate != null ? `<small>${wkMoney(k.rate)} לשעה</small>` : ''}</button>`).join('')}<button class="wkkind add" id="wkNewKind">${ICON('plus')}סוג עבודה</button></div>`);
  need($('#wkNewKind'), '#wkNewKind').onclick = () => wkEditKind(null);
  $$('.wkkind[data-kind]', body).forEach(b => b.onclick = () => { const k = WK.kinds.find(x => x.id === +need(b.dataset['kind'], 'a kind')); if (k) wkEditKind(k); });
  need($('#wkNewJob'), '#wkNewJob').onclick = () => wkEditJob(null);
  $$('.wkjob', body).forEach(row => {
    const j = WK.by.get(+need(row.dataset['job'], 'a job')); if (!j) return;
    $$('[data-a]', row).forEach(b => b.onclick = e => {
      e.stopPropagation();
      const a = b.dataset['a'];
      if (a === 'start') wkStart(j.id).then(() => wkGo('today')); else if (a === 'add') wkEditJob(null, j.id); else wkEditJob(j);
    });
    row.onclick = () => wkEditJob(j);
  });
}
/** "עמודים" → "עמוד": the unit as one of it, for "12 minutes a page" */
const wkUnitOne = (u: string): string => u.replace(/ים$/, '').replace(/ות$/, 'ה') || u;

/* ---------- יעדים ---------- */
async function wkDrawGoals(body: HTMLElement): Promise<void> {
  const n = WK.n;
  const goals = await DESK.call('work_goals', await wkPeriods());
  if (n !== WK.n || !body.isConnected) return; // a newer drawing was asked for meanwhile: this one would put old rows over it
  wkHead('');
  const today = new Date();
  const pace = (g: Engine.WorkGoalRow): string => {
    if (g.per !== 'total' || !g.since || !g.ms) return '';
    const left = g.mins * 60000 - g.ms; if (left <= 0) return 'היעד הושלם';
    const n = (v: string): string => `<bdi>${v}</bdi>`;
    const days = Math.max(1, Math.round((today.getTime() - new Date(g.since + 'T00:00').getTime()) / 86400000) + 1);
    const more = Math.ceil(left / (g.ms / days));
    const end = new Date(today); end.setDate(end.getDate() + more);
    return `נשארו ${n(wkDur(left))} שעות. בקצב שהיה עד עכשיו, ${n(wkDur(g.ms / days))} ליום בממוצע: עוד כ־${n(String(more))} ימים, עד ${esc(end.toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' }))}`;
  };
  body.innerHTML = `
    <div class="wkgoals">${goals.map(g => `<div class="wkgrow" data-goal="${g.id}">${wkGoalBar(g)}${pace(g) ? `<p class="wkmuted">${pace(g)}</p>` : ''}<button class="wkib" title="מחיקת היעד">${ICON('trash')}</button></div>`).join('')
      || `<div class="mnempty">${ICON('target')}<b>עוד לא נקבעו יעדים</b><span>כמה שעות ליום, לשבוע או לחודש, או כמה שעות לעבודה שלמה, ואז רואים את הקצב ואת מועד הסיום הצפוי.</span></div>`}</div>
    <div class="wknewgoal"><h3>יעד חדש</h3>
      <select id="wgPer" class="wksel" aria-label="תקופה"><option value="day">ליום</option><option value="week">לשבוע</option><option value="month">לחודש</option><option value="total">לעבודה כולה</option></select>
      <select id="wgJob" class="wksel" aria-label="עבודה">${wkJobOptions(0, 'כל העבודה')}</select>
      <label>שעות<input id="wgH" class="wkin num" type="number" min="0" step="any" value="5"></label>
      <button class="pbtn pri" id="wgAdd">${ICON('plus')}הוספה</button></div>`;
  $$('.wkgrow', body).forEach(row => need($('button', row), 'delete').onclick = async () => {
    try { await DESK.call('work_goal_del', { id: +need(row.dataset['goal'], 'a goal') }); } catch (e) { toast(wkErr(e)); }
    wkRedraw(false);
  });
  need($('#wgAdd'), '#wgAdd').onclick = async () => {
    const h = parseFloat(need($<HTMLInputElement>('#wgH'), '#wgH').value);
    const per = need($<HTMLSelectElement>('#wgPer'), '#wgPer').value, job = +need($<HTMLSelectElement>('#wgJob'), '#wgJob').value;
    if (!(h > 0)) { toast('כמה שעות?'); return; }
    if (per === 'total' && !job) { toast('ליעד של עבודה שלמה בוחרים עבודה'); return; }
    try { await DESK.call('work_goal_put', { id: 0, per, job, mins: Math.round(h * 60) }); } catch (e) { toast(wkErr(e)); }
    wkRedraw(false);
  };
}

/* ---------- ניתוח ---------- */
async function wkDrawStats(body: HTMLElement): Promise<void> {
  const asked = WK.n;
  const range = await wkRange();
  // the year: the civil one, or the Hebrew one with its twelve or thirteen months
  const hy = range.heb;
  const year = hy ? hy.year.name : WK.month.slice(0, 4);
  const d = await DESK.call('work_days', WK.statsYear ? (hy ? { from: hy.year.from, to: hy.year.to, lean: true } : { from: `${year}-01-01`, to: `${year}-12-31`, lean: true }) : { from: range.from, to: range.to, lean: true });
  if (asked !== WK.n || !body.isConnected) return; // a newer drawing was asked for meanwhile: this one would put old rows over it
  wkHead('');
  const pay = WK.statsPay && wkShowPay();
  // the bars: a day of the month, or a month of the year; each stacked by job, in the colours of the list below
  const n = WK.statsYear ? (hy ? hy.months.length : 12) : wkDaysBetween(range.from, range.to) + 1;
  const place = (day: string): number => WK.statsYear ? (hy ? hy.months.findIndex(m => day >= m.from && day <= m.to) : +day.slice(5, 7) - 1) : wkDaysBetween(range.from, day);
  const bars: { total: number; parts: Map<number, number>; shabbat: boolean }[] = Array.from({ length: n }, () => ({ total: 0, parts: new Map<number, number>(), shabbat: false }));
  for (const day of d.days) {
    const b = bars[place(day.day)]; if (!b) continue;
    if (!WK.statsYear) b.shabbat = day.dow === 6;
    if (pay) { b.total += day.pay; continue; }
    b.total += day.ms;
    for (const [job, ms] of day.by) b.parts.set(job, (b.parts.get(job) ?? 0) + ms);
  }
  const max = Math.max(1, ...bars.map(b => b.total));
  const unit = pay ? 1 : 3600000, steps = wkNice(max / unit), top = steps[steps.length - 1] ?? 1;
  const W = 900, H = 250, L = 34, B = 22, T = 12, bw = (W - L) / n;
  const y = (v: number): number => T + (H - B - T) * (1 - v / unit / top);
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="wkchart" role="img" aria-label="${pay ? 'הכנסות' : 'זמן עבודה'}">
      ${steps.map(s => `<line x1="${L}" x2="${W}" y1="${y(s * unit).toFixed(1)}" y2="${y(s * unit).toFixed(1)}" class="grid"/><text x="${L - 6}" y="${(y(s * unit) + 4).toFixed(1)}" class="ax" text-anchor="end">${s}</text>`).join('')}
      ${bars.map((b, i) => {
        const x = L + i * bw + bw * .18, w = bw * .64;
        let at = H - B, rects = '';
        if (pay) { const h = H - B - y(b.total); rects = `<rect x="${x.toFixed(1)}" y="${(at - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="payb"/>`; }
        else for (const [job, ms] of b.parts) { const h = H - B - y(ms); at -= h; rects += `<rect x="${x.toFixed(1)}" y="${at.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${esc(wkColor(job))}"/>`; }
        const tip = b.total ? ` title="${esc(pay ? wkMoney(b.total) : wkDur(b.total))}"` : '';
        return `<g${tip}><rect x="${(L + i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - B}" class="hit"/>${rects}<text x="${(x + w / 2).toFixed(1)}" y="${H - 6}" class="ax ${b.shabbat ? 'dim' : ''}" text-anchor="middle">${WK.statsYear && hy ? esc((hy.months[i]?.name ?? '').replace(/^אדר (.)['׳]$/, 'אדר $1')) : i + 1}</text></g>`;
      }).join('')}</svg>`;
  // the list under the chart: every job that has time, with its share
  const sumOf = (s: Engine.WorkJobSum): number => pay ? s.pay : s.ms;
  const all = d.jobs.reduce((a, s) => a + sumOf(s), 0) || 1;
  const rows = d.jobs.filter(s => sumOf(s) >= (pay ? .5 : 60000)).sort((a, b) => sumOf(b) - sumOf(a));
  const kindRows = d.kinds.filter(s => sumOf(s) >= (pay ? .5 : 60000)).sort((a, b) => sumOf(b) - sumOf(a));
  body.innerHTML = `
    <div class="wkbarrow">
      ${wkMonthNav(WK.statsYear ? year : range.title)}
      <div class="wkseg" role="group"><button data-y="0" class="${WK.statsYear ? '' : 'sel'}">חודש</button><button data-y="1" class="${WK.statsYear ? 'sel' : ''}">שנה</button></div>
      ${wkShowPay() ? `<div class="wkseg" role="group"><button data-p="0" class="${pay ? '' : 'sel'}">זמן עבודה</button><button data-p="1" class="${pay ? 'sel' : ''}">הכנסות</button></div>` : ''}
      <div class="mngrow"></div>
      <div class="wksum"><b>${wkDur(d.ms)}</b>${wkShowPay() && wkAnyPay(d) ? `<b class="pay">${wkSum(d.pay, d.other)}</b>` : ''}</div>
    </div>
    ${pay && d.other.length ? '<p class="wkmuted">התרשים והאחוזים בשקלים בלבד. הכנסות במטבע אחר מופיעות ברשימה שמתחתיו.</p>' : ''}
    <div class="wkchartbox">${d.n ? svg : `<div class="mnempty">${ICON('chart')}<b>אין נתונים לתקופה הזאת</b></div>`}</div>
    <div class="wklegend">${rows.map(s => `<div class="wklg">${wkDot(s.job)}<span class="wkjn"><b>${esc(wkName(s.job))}</b></span>
        <span class="wkshare"><i style="width:${(sumOf(s) / all * 100).toFixed(1)}%;background:${esc(wkColor(s.job))}"></i></span>
        <span class="wkjt">${pay ? wkSum(s.pay, s.other) : wkDur(s.ms)}</span><small>${Math.round(sumOf(s) / all * 100)}%</small></div>`).join('')}</div>
    ${kindRows.length > 1 || kindRows.some(s => s.job) ? `<h3 class="wkh">לפי סוג עבודה</h3><div class="wklegend">${kindRows.map(s => `<div class="wklg"><i class="wkdot kind"></i><span class="wkjn"><b>${esc(s.job ? wkKindName(s.job) || 'סוג שנמחק' : 'בלי סוג')}</b></span>
        <span class="wkshare"><i style="width:${(sumOf(s) / all * 100).toFixed(1)}%"></i></span>
        <span class="wkjt">${pay ? wkSum(s.pay, s.other) : wkDur(s.ms)}</span><small>${Math.round(sumOf(s) / all * 100)}%</small></div>`).join('')}</div>` : ''}`;
  need($('#wkPrev'), '#wkPrev').onclick = () => { wkMonthStep(-1, WK.statsYear); wkRedraw(false); };
  need($('#wkNext'), '#wkNext').onclick = () => { wkMonthStep(1, WK.statsYear); wkRedraw(false); };
  $$('[data-y]', body).forEach(b => b.onclick = () => { WK.statsYear = b.dataset['y'] === '1'; wkRedraw(false); });
  $$('[data-p]', body).forEach(b => b.onclick = () => { WK.statsPay = b.dataset['p'] === '1'; wkRedraw(false); });
}
/** the lines of a chart's side: four or five round numbers up to a little over the highest value */
function wkNice(max: number): number[] {
  const raw = max / 4, pow = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = step; out.length < 6 && (out.length === 0 || (out[out.length - 1] ?? 0) < max); v += step) out.push(+v.toFixed(6));
  return out;
}

const WK_SECS: WkSection[] = [
  { id: 'today', name: 'היום', icon: 'work', about: 'השעון, המשימות וסדר היום, ומה שנעשה היום', draw: wkDrawToday },
  { id: 'tasks', name: 'משימות', icon: 'wktask', about: 'רשימות של משימות; לחיצה על משימה פותחת את הפרטים שלה', draw: wkDrawTasks },
  { id: 'seder', name: 'סדר יום', icon: 'wkseder', about: 'החלקים הקבועים של היום, ומה מהם התקיים', draw: wkDrawSeder },
  { id: 'log', name: 'יומן', icon: 'calendar', about: 'כל יום והרשומות שלו; לחיצה על רשומה פותחת אותה לעריכה', draw: wkDrawLog },
  { id: 'board', name: 'לוח חודשי', icon: 'grid', about: 'החודש במבט אחד: ימי העבודה, מה נעשה בכל יום, והצפי לסוף החודש', draw: wkDrawBoard },
  { id: 'jobs', name: 'עבודות', icon: 'folder', about: 'לקוחות, העבודות של כל לקוח והפריטים שבכל עבודה', draw: wkDrawJobs },
  { id: 'money', name: 'כספים', icon: 'wallet', about: 'מה מגיע מכל לקוח, מה שולם ומה נותר; דוח ללקוח', draw: wkDrawMoney },
  { id: 'goals', name: 'יעדים', icon: 'target', about: 'שעות ליום, לשבוע, לחודש או לעבודה שלמה, והקצב אליהן', draw: wkDrawGoals },
  { id: 'stats', name: 'ניתוח', icon: 'chart', about: 'לאן הלך הזמן: לפי ימים, חודשים ועבודות', draw: wkDrawStats },
];
TOOLS.add({ id: 'work', icon: 'work', name: WORK_NAME, about: 'שעון עבודה ויומן שעות, משימות, סדר יום, לקוחות ועבודות, כספים ויעדים', open: () => workOpen(), settings: wkSettings, toggled: () => { wkChip(); calDayRedraw(); wkTraySync().catch((e: unknown) => console.warn('work', e)); } });
KEYS.add({ id: 'work-clock', g: 'tools', name: 'שעון העבודה: התחלה או סיום', d: 'מפעיל את השעון על העבודה האחרונה, או מסיים ושומר את מה שפועל.', keys: [], run: () => { wkToggle(); }, when: () => TOOLS.on('work') });

/** the key combinations offered for the clock from any program (named as the program's shortcuts are) */
const WK_HOTKEYS: [string, string][] = [['', 'בלי קיצור'], ['Ctrl+Alt+Space', 'Ctrl + Alt + רווח'], ['Ctrl+Alt+KeyW', 'Ctrl + Alt + W'], ['Ctrl+Shift+F12', 'Ctrl + Shift + F12'], ['Alt+F9', 'Alt + F9'], ['Ctrl+Alt+Digit0', 'Ctrl + Alt + 0']];
function wkSettings(): Reader.Group[] {
  const again = (): void => { if (toolSheetOn('work')) wkRedraw(false); wkChip(); };
  const tray = (): void => { wkTraySync().catch((e: unknown) => console.warn('work', e)); };
  const look = (): void => { wkKeyLook().catch((e: unknown) => console.warn('work', e)); };
  return [{ name: 'תצוגה', rows: [
    Object.assign(sw('workMoney', 'הצגת השכר', 'הסכום שכל רשומה, יום ועבודה הרוויחו מוצג ליד השעות, לפי התעריף של העבודה.'), { on: () => S.workMoney !== false, after: again }),
    Object.assign(sw('workOpen', 'ימים פתוחים ביומן', 'כל יום ביומן מוצג עם הרשומות שלו. כשכבוי: רק שורת היום והפס שלה, ולחיצה פותחת.'), { after: again }),
    Object.assign(sw('workChip', 'השעון בשורה העליונה', 'כשהשעון פועל, הזמן מוצג בשורה העליונה של התוכנה בכל לשונית. לחיצה עליו פותחת את הכלי.'), { on: () => S.workChip !== false, after: again }),
    Object.assign(sw('workCal', 'משימות בלוח השנה', 'ביום הנבחר בלוח השנה מוצגות המשימות שנקבעו לאותו יום, ואפשר להוסיף שם משימה ליום.'), { on: () => S.workCal !== false, after: () => calDayRedraw() }),
    Object.assign(sel('workDays', 'ימי העבודה', 'הימים שנספרים כימי עבודה בלוח החודשי ובצפי. שבתות וימים טובים לעולם אינם נספרים.', [['01234', 'ראשון עד חמישי'], ['012345', 'ראשון עד שישי'], ['12345', 'שני עד שישי']]), { get: () => (typeof S.workDays === 'string' ? S.workDays : '01234'), after: again }),
    Object.assign(sel('workWeek', 'תחילת השבוע', 'היום שממנו נספר היעד השבועי.', [[0, 'יום ראשון'], [1, 'יום שני']]), { after: again }),
    Object.assign(sw('workHeb', 'סיכום לפי חודשים עבריים', 'היומן, הלוח החודשי, הניתוח והיעד החודשי נספרים מראש חודש עברי עד סופו, ובניתוח השנתי לפי שנה עברית.'), { after: () => { WK.hday = ''; WK.heb = null; again(); } }),
  ] }, { name: 'דוח ללקוח', rows: [
    txt('workBiz', 'שם העסק', 'נכתב בראש כל דוח שעות ללקוח. ריק: הדוח יוצא בלי שם.'),
    txt('workBizLine', 'פרטים מתחת לשם', 'שורה אחת בראש הדוח, ליד שם העסק: טלפון, כתובת או מספר עוסק.'),
    Object.assign(txt('workVat', 'מע"מ באחוזים', 'למי שגובה מע"מ: השיעור, למשל 18. בדוח ללקוח אפשר להוסיף אותו לסכום, ובפרטי לקוח לכלול אותו בחשבון. ריק: בלי מע"מ.'), {
      get: () => (typeof S.workVat === 'number' && S.workVat > 0 ? String(S.workVat) : ''),
      set: (v: unknown) => { const n = parseFloat(String(v ?? '').replace('%', '').replace(',', '.')); if (n > 0 && n <= 100) S.workVat = Math.round(n * 100) / 100; else delete S.workVat; wkVatSync().catch((e: unknown) => console.warn('work', e)); },
    }),
  ] }, { name: 'תזכורות', rows: [
    Object.assign(sw('workOffer', 'הצעה להפעיל בזמן כתיבה', 'כשכותבים במסמך של האשכול שלי והשעון לא פועל, מוצעת פעם אחת הפעלה על העבודה האחרונה. השעון לא נעצר כשעוזבים את המסמך.'), { on: () => S.workOffer !== false }),
    sel('workFocus', 'אורך פרק מיקוד', 'פרק מיקוד מפעילים מדף היום, ליד השעון. בסופו מוצגת הודעה קטנה שמציעה הפסקה או פרק נוסף.', [[15, '15 דקות'], [20, '20 דקות'], [25, '25 דקות'], [30, '30 דקות'], [45, '45 דקות'], [50, '50 דקות'], [60, 'שעה'], [90, 'שעה וחצי']]),
    sel('workLong', 'תזכורת להפסקה', 'אחרי זמן עבודה רצוף בלי הפסקה מוצגת הודעה קטנה אחת, עם אפשרות להפסקה. השעון ממשיך עד שתחליט.', [[0, 'בלי תזכורת'], [45, 'אחרי 45 דקות'], [60, 'אחרי שעה'], [90, 'אחרי שעה וחצי'], [120, 'אחרי שעתיים']]),
  ] }, { name: 'ליד השעון של Windows', rows: DESK.T ? [
    Object.assign(sw('workTray', 'סמל ליד השעון', 'מראה אם השעון פועל, גם כשהתוכנה סגורה. לחיצה מפסיקה או ממשיכה, לחיצה כפולה פותחת את הכלי.'), { on: wkTrayOn, after: tray }),
    Object.assign(sel('workHotkey', WK_KEY_ROW, 'צירוף מקשים שמפסיק וממשיך את השעון מכל תוכנה, כמו לחיצה על הסמל. פועל רק כשהסמל מוצג.', WK_HOTKEYS), { get: wkHotkey, after: look, val: () => { if (Date.now() - WK.keyAt > 15000) look(); return wkKeyNote(); } }),
    Object.assign(sel('workIdle', 'שאלה אחרי היעדרות', 'כשהשעון פועל ולא נגעת במחשב כמה דקות, תישאל כשתחזור אם העבודה נמשכה. השעון לעולם לא נעצר לבד.', [[0, 'לא לשאול'], [5, 'אחרי 5 דקות'], [10, 'אחרי 10 דקות'], [15, 'אחרי 15 דקות'], [30, 'אחרי 30 דקות'], [60, 'אחרי שעה']]), { get: wkIdleMin, after: tray }),
  ] : [] }];
}
/* the hours in the program's backups and in a settings file (59-settings-backup.js) */
BK_EXTRA.push({
  id: 'work', name: 'ניהול זמן', def: true,
  d: 'העבודות, רשומות הזמן, התשלומים והיעדים, המשימות וסדר היום',
  make: async () => { const all = await DESK.call('work_all', {}); return all.jobs.length || all.tasks.length || all.lists.length || all.seders.length ? all : null; },
  count: (v: Partial<Engine.WorkAll> | null) => (v ? (Array.isArray(v.recs) ? v.recs.length : 0) + (Array.isArray(v.tasks) ? v.tasks.length : 0) : 0),
  apply: async (v: Engine.WorkAll | null) => { if (v && Array.isArray(v.jobs)) await DESK.call('work_import', v); },
});
/* a clock left running when the program was closed is asked about once the window is up */
setTimeout(() => { wkWake().catch((e: unknown) => console.warn('work', e)); }, 4000);
