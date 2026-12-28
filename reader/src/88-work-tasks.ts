// ניהול זמן ← משימות, וסדר יום (the owner's decision, Dec 24 2026, after Microsoft To Do as he uses it: plain lists,
// one line a task, no date pushed at the eye). משימות: the lists at the side — היום שלי (a list of one day, filled
// from the suggestions), חשוב, מתוכנן, הכול, משימות, "חייבים לי" (made by itself from the clients' accounts, never
// typed), and the user's own lists — and the list chosen: a line to add a task (Enter), a circle that marks it done,
// a star, the done ones folded under the list; a click opens the task beside the list (steps, a day, a repetition,
// a job of the jobs' tree — the clock then starts on it —, a note). סדר יום: the fixed parts of the day, each with
// its hours and weekdays; one was kept on a day the user marked it, or when the clock ran on its job that day.
// Everything kept is the engine's (work/tasks.rs); this file only draws. Styles: reader/work.css.
ICONS['wktask'] = '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/>';
ICONS['wksun'] = '<circle cx="12" cy="12" r="3.6"/><path d="M12 3.5v2.2"/><path d="M12 18.3v2.2"/><path d="M3.5 12h2.2"/><path d="M18.3 12h2.2"/><path d="M6 6l1.6 1.6"/><path d="M16.4 16.4L18 18"/><path d="M6 18l1.6-1.6"/><path d="M16.4 7.6L18 6"/>';
ICONS['wkrep'] = '<path d="M5.5 10.5a6.8 6.8 0 0 1 12-3.2L19 9"/><path d="M19 5v4h-4"/><path d="M18.5 13.5a6.8 6.8 0 0 1-12 3.2L5 15"/><path d="M5 19v-4h4"/>';
ICONS['wkseder'] = '<path d="M8 6.5h11"/><path d="M8 12h11"/><path d="M8 17.5h11"/><circle cx="4.6" cy="6.5" r="1"/><circle cx="4.6" cy="12" r="1"/><circle cx="4.6" cy="17.5" r="1"/>';
ICONS['wkbulb'] = '<path d="M9 17.5h6"/><path d="M10 20.5h4"/><path d="M8.5 14.5a6 6 0 1 1 7 0c-.6.5-1 1.2-1 2v1h-5v-1c0-.8-.4-1.500-1-2z"/>';

type WkTask = Engine.WorkTask;
const WKT: {
  lists: Engine.WorkList[];
  tasks: WkTask[];
  /** the clients that owe, for the list made from the accounts */
  owed: Engine.WorkBalance[];
  /** the line that adds a task takes the focus again after the list is drawn */
  focus: boolean;
  drag: number;
} = { lists: [], tasks: [], owed: [], focus: false, drag: 0 };
const WKT_SMART: [string, string, string][] = [['myday', 'היום שלי', 'wksun'], ['star', 'חשוב', 'star'], ['plan', 'מתוכנן', 'calendar'], ['all', 'הכול', 'list'], ['0', 'משימות', 'wktask']];
const WKT_REPS: [string, string][] = [['', 'לא חוזרת'], ['day', 'כל יום'], ['week', 'כל שבוע'], ['month', 'כל חודש'], ['year', 'כל שנה'], ['hmonth', 'כל חודש עברי'], ['hyear', 'כל שנה עברית']];

const wkToday = (): string => wkIso(new Date());
/** the list shown: one of the ready ones, "owed", or a list of the user's by its number */
function wkListKey(): string {
  const k = typeof S.workList === 'string' ? S.workList : 'myday';
  if (WKT_SMART.some(s => s[0] === k) || (k === 'owed' && WKT.owed.length > 0) || WKT.lists.some(l => String(l.id) === k)) return k;
  return 'myday';
}
function wkListName(key: string): string {
  if (key === 'owed') return 'חייבים לי';
  return WKT_SMART.find(s => s[0] === key)?.[1] ?? WKT.lists.find(l => String(l.id) === key)?.name ?? 'משימות';
}
function wkTasksOf(key: string): WkTask[] {
  const today = wkToday();
  switch (key) {
    case 'myday': return WKT.tasks.filter(t => t.myday === today);
    case 'star': return WKT.tasks.filter(t => t.star);
    case 'plan': return WKT.tasks.filter(t => t.due !== '').sort((a, b) => a.due.localeCompare(b.due));
    case 'all': return WKT.tasks;
    default: return WKT.tasks.filter(t => t.list === +key);
  }
}
/** a task as the engine takes it: every field, and the user's clock for one that repeats */
const wkTaskNew = (title: string): WkTask => ({ id: 0, list: 0, title, note: '', star: false, done: null, myday: '', due: '', rep: '', job: 0, steps: [], ord: 0, t: 0, est: 0, ms: 0 });
/** the time worked on a task against the time it was expected to take: "0:40 מתוך 1:30", or the one there is */
const wkTaskTime = (t: WkTask): string => t.ms >= 60000 && t.est ? `${wkDur(t.ms)} מתוך ${wkDur(t.est * 60000)}` : t.ms >= 60000 ? wkDur(t.ms) : t.est ? `משוער ${wkDur(t.est * 60000)}` : '';
/** a length as it is typed — 1:30, 1.5 (hours), 45 דק — in minutes; 0 for an empty box, -1 when it is no length */
function wkLen(v: string): number {
  const x = v.trim(); if (!x) return 0;
  const hm = /^(\d{1,3}):(\d{2})$/.exec(x); if (hm) return +(hm[1] ?? 0) * 60 + +(hm[2] ?? 0);
  const mins = /^(\d{1,4})\s*(?:דק|דקות)\.?$/.exec(x); if (mins) return +(mins[1] ?? 0);
  const h = /^\d{1,3}(?:[.,]\d+)?$/.test(x) ? parseFloat(x.replace(',', '.')) : NaN;
  return Number.isFinite(h) ? Math.round(h * 60) : -1;
}
async function wkTaskPut(t: WkTask): Promise<Engine.WorkTaskPut | null> {
  try { return await DESK.call('work_task_put', { ...t, off: wkOff(Date.now()) }); } catch (e) { toast(wkErr(e), 5000); return null; }
}
async function wkTasksLoad(): Promise<void> {
  const [all, money] = await Promise.all([DESK.call('work_tasks', {}), wkShowPay() ? DESK.call('work_money', {}) : Promise.resolve<Engine.WorkBalance[]>([])]);
  WKT.lists = all.lists; WKT.tasks = all.tasks; WKT.owed = money.filter(b => b.owed > 0.004);
}

/* ---------- a task's row ---------- */
function wkTaskHtml(t: WkTask, key: string): string {
  const today = wkToday(), meta: string[] = [];
  if (t.list !== +key && key !== '0' && Number.isNaN(+key)) meta.push(esc(wkListName(String(t.list))));
  if (t.job && WK.by.get(t.job)) meta.push(`${wkDot(t.job)}${esc(wkName(t.job))}`);
  if (t.myday === today && key !== 'myday') meta.push(`<span class="in">${ICON('wksun')}היום שלי</span>`);
  if (t.due) meta.push(`<span class="${!t.done && t.due < today ? 'late' : ''}">${ICON('calendar')}${t.due === today ? 'היום' : wkDayText(t.due)}</span>`);
  if (t.rep) meta.push(`<span title="${esc(WKT_REPS.find(r => r[0] === t.rep)?.[1] ?? '')}">${ICON('wkrep')}</span>`);
  if (t.steps.length) meta.push(`${t.steps.filter(s => s.done).length} מתוך ${t.steps.length}`);
  if (wkTaskTime(t)) meta.push(`<span class="${t.est && t.ms > t.est * 60000 ? 'late' : ''}" title="זמן העבודה על המשימה">${ICON('work')}<bdi>${wkTaskTime(t)}</bdi></span>`);
  if (t.note.trim()) meta.push(`<span title="יש הערה">${ICON('note')}</span>`);
  return `<div class="wktrow ${t.done ? 'done' : ''}" data-id="${t.id}" ${t.done ? '' : 'draggable="true"'}>
      <button class="wktchk" role="checkbox" aria-checked="${t.done ? 'true' : 'false'}" title="${t.done ? 'החזרה ללא בוצע' : 'סימון כבוצע'}">${t.done ? ICON('wktask') : ''}</button>
      <button class="wktbody"><b>${esc(t.title)}</b>${meta.length ? `<small>${meta.join('<i>·</i>')}</small>` : ''}</button>
      <button class="wktstar ${t.star ? 'on' : ''}" aria-pressed="${t.star ? 'true' : 'false'}" title="${t.star ? 'הסרת הסימון כחשוב' : 'סימון כחשוב'}">${ICON('star')}</button>
    </div>`;
}
/** the circle, the star and the row itself, for every task's row under `root` */
function wkTaskWire(root: HTMLElement, again: () => void): void {
  $$('.wktrow[data-id]', root).forEach(row => {
    const t = WKT.tasks.find(x => x.id === +need(row.dataset['id'], 'a task')); if (!t) return;
    need($('.wktchk', row), 'the circle').onclick = async () => {
      const r = await wkTaskPut({ ...t, done: t.done ? null : Date.now() });
      if (r?.next) toast('המשימה חוזרת: נוספה למועד הבא שלה');
      again();
    };
    need($('.wktstar', row), 'the star').onclick = async () => { await wkTaskPut({ ...t, star: !t.star }); again(); };
    need($('.wktbody', row), 'the task').onclick = () => wkEditTask(t);
  });
}

/* ---------- משימות ---------- */
async function wkDrawTasks(body: HTMLElement): Promise<void> {
  const n = WK.n;
  await wkTasksLoad();
  if (n !== WK.n || !body.isConnected) return; // a newer drawing was asked for meanwhile: this one would put old rows over it
  const key = wkListKey(), today = wkToday();
  const count = (k: string): number => wkTasksOf(k).filter(t => !t.done).length;
  const navRow = (k: string, name: string, icon: string, n: number): string =>
    `<button class="wktl ${k === key ? 'sel' : ''}" data-key="${esc(k)}">${ICON(icon)}<span>${esc(name)}</span>${n ? `<small>${n}</small>` : ''}</button>`;
  const own = WKT.lists.find(l => String(l.id) === key);
  const rows = key === 'owed' ? [] : wkTasksOf(key);
  const open = rows.filter(t => !t.done), done = rows.filter(t => t.done);
  wkHead(key === 'myday' ? `<button class="pbtn" id="wktSugg">${ICON('wkbulb')}הצעות</button>`
    : own ? `<button class="pbtn" id="wktRen">${ICON('pen')}שינוי שם</button><button class="pbtn danger" id="wktDelL">${ICON('trash')}מחיקת הרשימה</button>` : '');
  const empty: Record<string, string> = {
    myday: 'רשימה ליום אחד: מה שרוצים להספיק היום. מוסיפים משימה חדשה כאן למטה, או בוחרים מתוך ההצעות.',
    star: 'משימות שסומנו בכוכב מופיעות כאן.', plan: 'משימות שנקבע להן מועד מופיעות כאן, לפי הסדר.', all: 'עוד אין משימות.',
  };
  body.innerHTML = `<div class="wkt">
      <nav class="wktnav" aria-label="רשימות">
        ${WKT_SMART.map(s => navRow(s[0], s[1], s[2], count(s[0]))).join('')}
        ${WKT.owed.length ? navRow('owed', 'חייבים לי', 'wallet', WKT.owed.length) : ''}
        <hr>
        ${WKT.lists.map(l => navRow(String(l.id), l.name, 'wkseder', count(String(l.id)))).join('')}
        <button class="wktl add" id="wktNewList">${ICON('plus')}<span>רשימה חדשה</span></button>
      </nav>
      <div class="wktmain">
        <div class="wktttl"><h3>${esc(wkListName(key))}</h3>${key === 'myday' ? `<small>יום ${WK_DAYS[new Date().getDay()] ?? ''}, ${wkDayText(today)}</small>` : ''}</div>
        ${key === 'owed' ? `<p class="wkmuted">הרשימה נוצרת מעצמה מחשבונות הלקוחות שבמדור כספים. לחיצה על לקוח פותחת את החשבון שלו.</p>
          <div class="wktrows">${WKT.owed.map(b => `<button class="wktrow owed" data-client="${b.job}">${wkDot(b.job)}<span class="wktbody"><b>${esc(wkName(b.job))}</b></span><b class="wktsum">${wkMoney(b.owed, b.cur)}</b></button>`).join('')}</div>` : `
        <div class="wktrows" id="wktRows">${open.map(t => wkTaskHtml(t, key)).join('')}</div>
        ${!open.length && !done.length ? `<p class="wkmuted wktempty">${empty[key] ?? 'הרשימה ריקה. כותבים משימה בשורה שלמטה ולוחצים Enter.'}</p>` : ''}
        ${done.length ? `<button class="wktdone ${S.workDone ? 'open' : ''}" id="wktDoneB" aria-expanded="${S.workDone ? 'true' : 'false'}">${ICON('chev')}הושלם <small>${done.length}</small></button>
        ${S.workDone ? `<div class="wktrows">${done.map(t => wkTaskHtml(t, key)).join('')}</div>` : ''}` : ''}
        <form class="wktadd" id="wktAdd">${ICON('plus')}<input id="wktNew" type="text" placeholder="הוספת משימה" aria-label="הוספת משימה" autocomplete="off"></form>`}
      </div></div>`;
  const again = (): void => wkRedraw(false);
  $$('.wktl[data-key]', body).forEach(b => b.onclick = () => { S.workList = need(b.dataset['key'], 'a list'); save(); wkSideClose(); again(); });
  need($('#wktNewList'), '#wktNewList').onclick = async () => {
    const name = await okPrompt('שם הרשימה', '', { title: 'רשימה חדשה', ok: 'יצירה' }); if (!name?.trim()) return;
    try { const id = await DESK.call('work_list_put', { id: 0, name, ord: 0, t: 0 }); S.workList = String(id); save(); again(); } catch (e) { toast(wkErr(e), 5000); }
  };
  if (own) {
    need($('#wktRen'), '#wktRen').onclick = async () => {
      const name = await okPrompt('שם הרשימה', own.name, { title: 'שינוי שם' }); if (!name?.trim() || name.trim() === own.name) return;
      try { await DESK.call('work_list_put', { ...own, name }); again(); } catch (e) { toast(wkErr(e), 5000); }
    };
    need($('#wktDelL'), '#wktDelL').onclick = async () => {
      try { await DESK.call('work_list_del', { id: own.id }); } catch (e) { toast(wkErr(e)); return; }
      S.workList = '0'; save(); again();
      wkUndo(`הרשימה "${own.name}" נמחקה עם המשימות שבה`, async () => { await DESK.call('work_list_del', { id: own.id, back: true }); S.workList = String(own.id); save(); });
    };
  }
  const sugg = $('#wktSugg'); if (sugg) sugg.onclick = () => wkSuggest();
  $$<HTMLElement>('.wktrow.owed', body).forEach(b => b.onclick = () => wkGo('money'));
  const doneB = $('#wktDoneB'); if (doneB) doneB.onclick = () => { S.workDone = !S.workDone; save(); again(); };
  wkTaskWire(body, again);
  const form = $<HTMLFormElement>('#wktAdd'), box = $<HTMLInputElement>('#wktNew');
  if (form && box) {
    form.onsubmit = async e => {
      e.preventDefault();
      const title = box.value.trim(); if (!title) return;
      const t = wkTaskNew(title);
      if (key === 'myday') t.myday = today; else if (key === 'star') t.star = true; else if (key === 'plan') t.due = today; else if (own) t.list = own.id;
      if (await wkTaskPut(t)) { WKT.focus = true; again(); }
    };
    if (WKT.focus) { WKT.focus = false; box.focus(); }
  }
  // the user's own order: a task dragged onto another takes its place (in a list that has an order of its own)
  const list = $('#wktRows');
  if (list && key !== 'plan') {
    list.ondragstart = e => { const row = e.target instanceof Element ? e.target.closest<HTMLElement>('.wktrow') : null; if (!row) return; WKT.drag = +need(row.dataset['id'], 'a task'); e.dataTransfer?.setData('text/plain', row.dataset['id'] ?? ''); row.classList.add('drag'); };
    list.ondragend = () => { WKT.drag = 0; $$('.wktrow.drag, .wktrow.over', list).forEach(r => r.classList.remove('drag', 'over')); };
    list.ondragover = e => { if (!WKT.drag) return; e.preventDefault(); const row = e.target instanceof Element ? e.target.closest('.wktrow') : null; $$('.wktrow.over', list).forEach(r => { if (r !== row) r.classList.remove('over'); }); row?.classList.add('over'); };
    list.ondrop = async e => {
      e.preventDefault();
      const row = e.target instanceof Element ? e.target.closest<HTMLElement>('.wktrow') : null, from = WKT.drag; WKT.drag = 0;
      const to = row ? +need(row.dataset['id'], 'a task') : 0; if (!from || !to || from === to) return;
      const ids = open.map(t => t.id).filter(id => id !== from), at = ids.indexOf(to), was = open.findIndex(t => t.id === from), tow = open.findIndex(t => t.id === to);
      ids.splice(was < tow ? at + 1 : at, 0, from);
      try { await DESK.call('work_tasks_order', { ids }); } catch (err) { toast(wkErr(err)); }
      again();
    };
  }
}

/** the suggestions for היום שלי, beside the list: what is due, what was left from the days before, what was added last */
function wkSuggest(): void {
  const today = wkToday(), open = WKT.tasks.filter(t => !t.done && t.myday !== today), seen = new Set<number>();
  const take = (rows: WkTask[]): WkTask[] => rows.filter(t => !seen.has(t.id) && (seen.add(t.id), true));
  const groups: [string, WkTask[]][] = [
    ['המועד הגיע', take(open.filter(t => t.due !== '' && t.due <= today))],
    ['נשאר מימים קודמים', take(open.filter(t => t.myday !== '' && t.myday < today))],
    ['חשוב', take(open.filter(t => t.star))],
    ['נוסף לאחרונה', take(open.slice().sort((a, b) => b.t - a.t)).slice(0, 8)],
  ];
  const shown = groups.filter(g => g[1].length);
  const side = wkSide('הצעות להיום', shown.length ? shown.map(([name, rows]) => `<h4 class="wkh4">${name}</h4><div class="wktsg">${rows.map(t =>
    `<div class="wktsr" data-id="${t.id}"><span><b>${esc(t.title)}</b><small>${esc(wkListName(String(t.list)))}</small></span><button class="wkib" title="הוספה להיום שלי">${ICON('plus')}</button></div>`).join('')}</div>`).join('')
    : `<p class="wkmuted">אין כרגע מה להציע: כל המשימות הפתוחות כבר ברשימת היום, או שעוד אין משימות.</p>`);
  $$<HTMLElement>('.wktsr', side).forEach(row => {
    need($('button', row), 'add').onclick = async () => {
      const t = WKT.tasks.find(x => x.id === +need(row.dataset['id'], 'a task')); if (!t) return;
      if (!await wkTaskPut({ ...t, myday: today })) return;
      await wkTasksLoad(); wkRedraw(false); wkSuggest();
    };
  });
}

/* ---------- a task, beside the list ---------- */
function wkEditTask(t: WkTask): void {
  const today = wkToday();
  let steps = t.steps.map(s => ({ ...s })), mine = t.myday === today;
  const stepHtml = (): string => steps.map((s, i) => `<div class="wktstep ${s.done ? 'done' : ''}" data-i="${i}"><button class="wktchk sm" role="checkbox" aria-checked="${s.done ? 'true' : 'false'}" title="סימון השלב">${s.done ? ICON('wktask') : ''}</button><input type="text" value="${esc(s.text)}" aria-label="שלב"><button class="wkib" title="הסרת השלב">${ICON('close')}</button></div>`).join('');
  const side = wkSide('משימה', `
      <label>המשימה<input id="wktTitle" type="text" value="${esc(t.title)}"></label>
      <div class="wktsteps"><div id="wktSteps">${stepHtml()}</div><input id="wktStepNew" type="text" placeholder="שלב נוסף (Enter)" aria-label="שלב נוסף"></div>
      <button class="pbtn wktmine" id="wktMine" aria-pressed="${mine ? 'true' : 'false'}"></button>
      <div class="wkrow2"><label>מועד<input id="wktDue" type="text" inputmode="numeric" placeholder="למשל 24.12" value="${t.due ? wkDayText(t.due) : ''}"></label>
        <label>חזרה<select id="wktRep">${WKT_REPS.map(r => `<option value="${r[0]}" ${r[0] === t.rep ? 'selected' : ''}>${r[1]}</option>`).join('')}</select></label></div>
      <label>זמן משוער<input id="wktEst" type="text" inputmode="numeric" dir="ltr" placeholder="למשל 1:30 (לא חובה)" value="${t.est ? wkDur(t.est * 60000) : ''}"></label>
      ${t.ms >= 60000 ? `<div class="wkacct wkttime"><div><span>נעשה עד עכשיו</span><b>${wkDur(t.ms)}</b></div>${t.est ? `<div class="sum"><span>${t.ms > t.est * 60000 ? 'מעבר למשוער ב־' : 'נשאר מהמשוער'}</span><b>${wkDur(Math.abs(t.est * 60000 - t.ms))}</b></div>` : ''}</div>` : ''}
      <label>רשימה<select id="wktList"><option value="0">משימות</option>${WKT.lists.map(l => `<option value="${l.id}" ${l.id === t.list ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
      ${wkTree(false).length || t.job ? `<label>שייכת לעבודה<select id="wktJob">${wkJobOptions(t.job, 'בלי עבודה')}</select></label>` : ''}
      <label>הערה<textarea id="wktNote" rows="3">${esc(t.note)}</textarea></label>
      ${t.job && WK.by.get(t.job) && !t.done ? `<button class="pbtn" id="wktRun">${ICON('play')}הפעלת השעון על המשימה</button>` : ''}
      <div class="wkfoot"><button class="pbtn danger" id="wktDel">${ICON('trash')}מחיקה</button><span class="mngrow"></span><button class="pbtn" id="wktNo">ביטול</button><button class="pbtn pri" id="wktOk">שמירה</button></div>`);
  const el = <T extends HTMLElement = HTMLInputElement>(id: string): T => need($<T>('#' + id, side), id);
  const mineB = el<HTMLButtonElement>('wktMine');
  const mineDraw = (): void => { mineB.innerHTML = `${ICON('wksun')}${mine ? 'נמצאת בהיום שלי (לחיצה מסירה)' : 'הוספה להיום שלי'}`; mineB.classList.toggle('on', mine); mineB.setAttribute('aria-pressed', mine ? 'true' : 'false'); };
  mineDraw();
  mineB.onclick = () => { mine = !mine; mineDraw(); };
  const stepsBox = el<HTMLElement>('wktSteps');
  const stepsRead = (): void => { $$<HTMLElement>('.wktstep', stepsBox).forEach(r => { const s = steps[+need(r.dataset['i'], 'a step')], inp = $<HTMLInputElement>('input', r); if (s && inp) s.text = inp.value; }); };
  const stepsDraw = (): void => {
    stepsBox.innerHTML = stepHtml();
    $$<HTMLElement>('.wktstep', stepsBox).forEach(r => {
      const i = +need(r.dataset['i'], 'a step');
      need($('.wktchk', r), 'the circle').onclick = () => { stepsRead(); const s = steps[i]; if (s) s.done = !s.done; stepsDraw(); };
      need($('.wkib', r), 'remove').onclick = () => { stepsRead(); steps = steps.filter((_, n) => n !== i); stepsDraw(); };
    });
  };
  stepsDraw();
  const stepNew = el('wktStepNew');
  stepNew.onkeydown = e => { if (e.key !== 'Enter') return; e.preventDefault(); e.stopPropagation(); const text = stepNew.value.trim(); if (!text) return; stepsRead(); steps.push({ text, done: false }); stepNew.value = ''; stepsDraw(); };
  /** the task as the panel has it now; null (and a word to the user) when its day is no day */
  const read = (): WkTask | null => {
    stepsRead();
    const dueText = el('wktDue').value.trim(), due = dueText ? wkDate(dueText) : '';
    if (dueText && !due) { toast('המועד אינו תאריך. כותבים למשל 24.12 או 24.12.2026'); el('wktDue').focus(); return null; }
    const est = wkLen(el('wktEst').value);
    if (est < 0) { toast('הזמן המשוער נכתב כך: 1:30 (שעה וחצי), או 45 דק'); el('wktEst').focus(); return null; }
    const jobSel = $<HTMLSelectElement>('#wktJob', side);
    return { ...t, est, title: el('wktTitle').value, steps, myday: mine ? today : (t.myday === today ? '' : t.myday), due, rep: el<HTMLSelectElement>('wktRep').value,
      list: +el<HTMLSelectElement>('wktList').value, job: jobSel ? +jobSel.value : t.job, note: el<HTMLTextAreaElement>('wktNote').value };
  };
  const saveIt = async (): Promise<boolean> => { const k = read(); if (!k || !await wkTaskPut(k)) return false; wkSideClose(); wkRedraw(false); return true; };
  el('wktNo').onclick = wkSideClose;
  el('wktOk').onclick = () => { saveIt(); };
  el('wktTitle').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveIt(); } };
  el('wktDel').onclick = async () => {
    try { await DESK.call('work_task_del', { id: t.id }); } catch (e) { toast(wkErr(e)); return; }
    wkSideClose(); wkRedraw(false);
    wkUndo('המשימה נמחקה', () => DESK.call('work_task_del', { id: t.id, back: true }));
  };
  const run = $('#wktRun', side);
  if (run) run.onclick = async () => { const k = read(); if (!k || !k.job || !await wkTaskPut(k)) return; wkSideClose(); await wkStart(k.job, k.title, null, t.id); wkGo('today'); };
}

/* ---------- סדר יום ---------- */
const wkMin = (m: number): string => `${Math.floor(m / 60)}:${wkPad(m % 60)}`;
const WK_DAY1 = ['א\'', 'ב\'', 'ג\'', 'ד\'', 'ה\'', 'ו\'', 'ש\''];
function wkDaysText(mask: number): string {
  if (mask === 127) return 'כל יום';
  if (mask === 63) return 'ראשון עד שישי';
  if (mask === 31) return 'ראשון עד חמישי';
  return WK_DAY1.filter((_, i) => mask & (1 << i)).join(' ');
}
/** today, as the sedarim are asked for: with the land the festivals' days are counted by (the calendar's setting) */
const wkSederDay = (): Engine.WorkOfDay => ({ day: wkToday(), israel: S.cal?.israel !== false });
const wkSederColor = (s: Engine.WorkSeder): string => (s.job && WK.by.get(s.job) ? wkColor(s.job) : 'var(--brand2)');
/** how a seder stands today, in a word: [text, class] */
function wkSederState(r: Engine.WorkSederRow): [string, string] {
  const d = new Date(), now = d.getHours() * 60 + d.getMinutes(), s = r.seder;
  if (!r.on) return ['לא היום', 'off'];
  if (r.marked) return ['התקיים', 'kept'];
  if (r.ms > 0) return [`נרשמו ${wkDur(r.ms)}`, 'kept'];
  if (now >= s.from && now < s.to) return ['עכשיו', 'now'];
  return now >= s.to ? ['לא סומן', 'miss'] : [`בשעה ${wkMin(s.from)}`, ''];
}
function wkSederHtml(r: Engine.WorkSederRow, lean = false): string {
  const s = r.seder, [text, cls] = wkSederState(r), today = new Date().getDay();
  const week = r.week.map((k, i) => `<i class="k${k}" title="יום ${WK_DAYS[(today + 1 + i) % 7] ?? ''}${k === 2 ? ': התקיים' : k === 1 ? ': לא התקיים' : ''}"></i>`).join('');
  return `<div class="wkjob wksd ${r.on ? '' : 'off'}" data-seder="${s.id}" style="--c:${esc(wkSederColor(s))}">
      <span class="wksdh"><bdi>${wkMin(s.from)}–${wkMin(s.to)}</bdi></span>
      <span class="wkjn"><b>${esc(s.name)}</b>${lean ? '' : `<small>${wkDaysText(s.days)}${s.skip & 1 ? ' · לא בערבי שבת וחג' : ''}${s.skip & 2 ? ' · לא בחול המועד' : ''}${s.job && WK.by.get(s.job) ? ' · ' + esc(wkName(s.job)) : ''}</small>`}</span>
      ${lean ? '' : `<span class="wksdw" aria-label="השבוע האחרון">${week}</span>`}
      <span class="wksds ${cls}">${text}</span>
      ${r.on ? `<button class="pbtn sm ${r.marked ? 'on' : ''}" data-mark aria-pressed="${r.marked ? 'true' : 'false'}" title="${r.marked ? 'ביטול הסימון' : 'סימון שהסדר התקיים היום'}">${r.marked ? ICON('wktask') : ''}התקיים</button>` : ''}
      ${r.on && s.job && WK.by.get(s.job) && !wkRunning() ? `<button class="wkib" data-run title="הפעלת השעון על הסדר">${ICON('play')}</button>` : ''}
    </div>`;
}
function wkSederWire(root: HTMLElement, rows: Engine.WorkSederRow[], again: () => void, edit: boolean): void {
  $$<HTMLElement>('.wksd[data-seder]', root).forEach(el => {
    const r = rows.find(x => x.seder.id === +need(el.dataset['seder'], 'a seder')); if (!r) return;
    const mark = $('[data-mark]', el);
    if (mark) mark.onclick = async e => { e.stopPropagation(); try { await DESK.call('work_seder_mark', { id: r.seder.id, day: wkToday(), on: !r.marked }); } catch (err) { toast(wkErr(err)); } again(); };
    const run = $('[data-run]', el);
    if (run) run.onclick = async e => { e.stopPropagation(); await wkStart(r.seder.job, r.seder.name); wkGo('today'); };
    if (edit) el.onclick = () => wkEditSeder(r.seder);
  });
}
async function wkDrawSeder(body: HTMLElement): Promise<void> {
  const n = WK.n;
  const [rows, days] = await Promise.all([DESK.call('work_seders', wkSederDay()), DESK.call('work_days', { from: wkToday(), to: wkToday() })]);
  if (n !== WK.n || !body.isConnected) return;
  wkHead(`<button class="pbtn pri" id="wkNewSeder">${ICON('plus')}סדר חדש</button>`);
  const d = new Date(), now = (d.getHours() * 60 + d.getMinutes()) / 1440 * 100;
  const todays = rows.filter(r => r.on);
  // what was planned against what was: the sedarim at their hours, and under them the day's records at theirs (a
  // seder that was marked kept with no clock is shown at its own hours, lighter)
  const at = (from: number, len: number): string => `inset-inline-start:${(from / 14.4).toFixed(2)}%;width:${Math.max(.35, Math.min(100 - from / 14.4, len / 14.4)).toFixed(2)}%`;
  const plan = todays.map(r => `<i title="${esc(r.seder.name)}" style="${at(r.seder.from, r.seder.to - r.seder.from)};background:${esc(wkSederColor(r.seder))}"></i>`).join('');
  const recs = days.days[0]?.recs ?? [];
  const actual = todays.filter(r => r.marked && !r.ms).map(r => `<i class="mark" title="${esc(r.seder.name)}: סומן שהתקיים" style="${at(r.seder.from, r.seder.to - r.seder.from)};background:${esc(wkSederColor(r.seder))}"></i>`).join('')
    + recs.map(r => `<i title="${esc(wkName(r.job))}" style="${at(r.at, ((r.end ?? (r.start + r.ms + r.brk)) - r.start) / 60000)};background:${esc(wkColor(r.job))}"></i>`).join('');
  const actualMs = days.days[0]?.ms ?? 0;
  const nowLine = `<u style="inset-inline-start:${now.toFixed(2)}%"></u>`;
  body.innerHTML = rows.length ? `
    <div class="wksdday" aria-hidden="true">
      <small class="wkpl">מתוכנן</small>
      <div class="wkstrip tall plan">${plan}${nowLine}</div>
      <small class="wkpl">בפועל <span id="wkPlanSum">${wkDur(actualMs)}</span></small>
      <div class="wkstrip tall act">${actual}${nowLine}</div>
      <div class="wksdhours">${[0, 3, 6, 9, 12, 15, 18, 21, 24].map(h => `<span>${h}</span>`).join('')}</div></div>
    <div class="wkjobs wksds">${rows.map(r => wkSederHtml(r)).join('')}</div>
    <p class="wkmuted">סדר נחשב שהתקיים ביום שסימנת אותו, או ביום שהשעון פעל על העבודה שלו. הנקודות מראות את שבעת הימים האחרונים.</p>`
    : `<div class="mnempty">${ICON('wkseder')}<b>עוד לא נקבע סדר יום</b><span>סדר הוא חלק קבוע של היום, כמו סדר לימוד או שעות עבודה: שם, שעות וימים בשבוע.</span><button class="pbtn pri" id="wkFirstSeder">${ICON('plus')}סדר ראשון</button></div>`;
  need($('#wkNewSeder'), '#wkNewSeder').onclick = () => wkEditSeder(null);
  const first = $('#wkFirstSeder'); if (first) first.onclick = () => wkEditSeder(null);
  wkSederWire(body, rows, () => wkRedraw(false), true);
}
function wkEditSeder(s: Engine.WorkSeder | null): void {
  let days = s ? s.days : 31;
  const side = wkSide(s ? 'עריכת סדר' : 'סדר חדש', `
      <label>שם<input id="wksName" type="text" value="${esc(s ? s.name : '')}" placeholder="למשל: סדר א"></label>
      <div class="wkrow2"><label>משעה<input id="wksFrom" type="text" inputmode="numeric" value="${s ? wkMin(s.from) : ''}" placeholder="9:00"></label>
        <label>עד שעה<input id="wksTo" type="text" inputmode="numeric" value="${s ? wkMin(s.to) : ''}" placeholder="13:00"></label></div>
      <div class="wksdpick"><span>ימים</span><div id="wksDays">${WK_DAY1.map((n, i) => `<button class="wksdb" data-d="${i}" aria-pressed="false" title="יום ${WK_DAYS[i] ?? ''}">${n}</button>`).join('')}</div></div>
      <label class="wkchk"><input id="wksEve" type="checkbox" ${s && s.skip & 1 ? 'checked' : ''}> לא בערב שבת ובערב חג</label>
      <label class="wkchk"><input id="wksMoed" type="checkbox" ${s && s.skip & 2 ? 'checked' : ''}> לא בחול המועד</label>
      <label class="wkchk"><input id="wksRemind" type="checkbox" ${s?.remind ? 'checked' : ''}> תזכורת קטנה כשהסדר מתחיל</label>
      <p class="wkmuted">בשבת וביום טוב הסדר חל רק אם שבת היא אחד מהימים שלו. התזכורת מוצגת רק כשהתוכנה פתוחה, ולא בשבת ויום טוב.</p>
      ${wkTree(false).length || s?.job ? `<label>העבודה שהשעון רץ עליה בסדר הזה<select id="wksJob">${wkJobOptions(s ? s.job : 0, 'בלי עבודה (סדר שאינו עבודה)')}</select></label>` : ''}
      <div class="wkfoot">${s ? `<button class="pbtn danger" id="wksDel">${ICON('trash')}מחיקה</button>` : ''}<span class="mngrow"></span><button class="pbtn" id="wksNo">ביטול</button><button class="pbtn pri" id="wksOk">שמירה</button></div>`);
  const el = (id: string): HTMLInputElement => need($<HTMLInputElement>('#' + id, side), id);
  const paint = (): void => { $$<HTMLElement>('.wksdb', side).forEach(b => { const on = (days & (1 << +need(b.dataset['d'], 'a day'))) !== 0; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }); };
  $$<HTMLElement>('.wksdb', side).forEach(b => b.onclick = () => { days ^= 1 << +need(b.dataset['d'], 'a day'); paint(); });
  paint();
  const mins = (v: string): number => { const hm = wkHm(v); return hm ? +hm.slice(0, 2) * 60 + +hm.slice(3) : -1; };
  el('wksNo').onclick = wkSideClose;
  el('wksOk').onclick = async () => {
    const from = mins(el('wksFrom').value), to = mins(el('wksTo').value);
    if (from < 0 || to < 0) { toast('שעה כותבים כך: 9:00'); return; }
    const jobSel = $<HTMLSelectElement>('#wksJob', side);
    try { await DESK.call('work_seder_put', { id: s ? s.id : 0, name: el('wksName').value, from, to, days, job: jobSel ? +jobSel.value : (s ? s.job : 0), ord: s ? s.ord : 0, t: s ? s.t : 0,
      skip: (el('wksEve').checked ? 1 : 0) | (el('wksMoed').checked ? 2 : 0), remind: el('wksRemind').checked }); wkSideClose(); wkRedraw(false); wkSederWatch(); } catch (e) { toast(wkErr(e), 5000); }
  };
  const del = $('#wksDel', side);
  if (del && s) del.onclick = async () => {
    try { await DESK.call('work_seder_del', { id: s.id }); } catch (e) { toast(wkErr(e)); return; }
    wkSideClose(); wkRedraw(false);
    wkSederWatch();
    wkUndo('הסדר נמחק', () => DESK.call('work_seder_del', { id: s.id, back: true }));
  };
  el('wksName').focus();
}

/* ---------- היום: the day's tasks and sedarim under the clock ---------- */
/** Fills `#wkMine` of the section היום: the tasks of היום שלי with a line to add one, and today's sedarim. */
async function wkTodayMine(): Promise<void> {
  const host = $('#wkMine'); if (!host) return;
  const [, seders] = await Promise.all([wkTasksLoad(), DESK.call('work_seders', wkSederDay())]);
  if (!host.isConnected) return;
  const today = wkToday(), mine = WKT.tasks.filter(t => t.myday === today && !t.done), todays = seders.filter(r => r.on);
  host.innerHTML = `<div class="wkminecard">
      <h3>${ICON('wksun')}היום שלי</h3>
      <div class="wktrows">${mine.map(t => wkTaskHtml(t, 'myday')).join('')}</div>
      <form class="wktadd" id="wkMineAdd">${ICON('plus')}<input id="wkMineNew" type="text" placeholder="משימה להיום" aria-label="משימה להיום" autocomplete="off"></form>
      <button class="wklink" id="wkToTasks">לכל המשימות${ICON('next')}</button>
    </div>${todays.length ? `<div class="wkminecard">
      <h3>${ICON('wkseder')}סדר היום</h3>
      <div class="wkjobs wksds lean">${todays.map(r => wkSederHtml(r, true)).join('')}</div>
      <button class="wklink" id="wkToSeder">לסדר היום${ICON('next')}</button>
    </div>` : ''}`;
  const again = (): void => { wkTodayMine().catch((e: unknown) => console.warn('work', e)); };
  wkTaskWire(host, again);
  wkSederWire(host, seders, again, false);
  need($('#wkToTasks'), '#wkToTasks').onclick = () => { S.workList = 'myday'; save(); wkGo('tasks'); };
  const toSeder = $('#wkToSeder'); if (toSeder) toSeder.onclick = () => wkGo('seder');
  const form = need($<HTMLFormElement>('#wkMineAdd'), '#wkMineAdd'), box = need($<HTMLInputElement>('#wkMineNew'), '#wkMineNew');
  form.onsubmit = async e => {
    e.preventDefault();
    const title = box.value.trim(); if (!title) return;
    if (await wkTaskPut({ ...wkTaskNew(title), myday: today })) { await wkTodayMine(); $<HTMLInputElement>('#wkMineNew')?.focus(); }
  };
}
