// The day's tasks in the calendar's day (the owner's decision, Dec 24 2026: two tools and one shared day). The tool
// ניהול זמן adds ONE quiet part to the details of the day chosen in the tool לוח שנה (`CAL_DAY_PARTS`, 73-calendar.js):
// the tasks due that day — today also those of היום שלי —, a circle that marks one done, and a line that adds a task
// for that day. Nothing of it while the tool is off, or with the setting `S.workCal` off.

/** the tasks the calendar's day shows: due that day, and today those of היום שלי; the ones not done first */
function wkCalTasks(tasks: Engine.WorkTask[], iso: string): Engine.WorkTask[] {
  const today = wkToday();
  return tasks.filter(t => t.due === iso || (iso === today && t.myday === today)).sort((a, b) => +!!a.done - +!!b.done);
}
/** the part itself: drawn again by the calendar at every drawing of the day, and by itself after a change made in it */
async function wkCalDay(iso: string, box: HTMLElement): Promise<void> {
  if (!TOOLS.on('work') || S.workCal === false) return;
  const all = await DESK.call('work_tasks', {});
  if (!box.isConnected) return;
  WKT.lists = all.lists; WKT.tasks = all.tasks;
  const rows = wkCalTasks(all.tasks, iso), today = wkToday();
  box.innerHTML = `<h5>משימות</h5>${rows.map(t => `<div class="wkcd ${t.done ? 'done' : ''}" data-id="${t.id}">
      <button class="wktchk sm" role="checkbox" aria-checked="${t.done ? 'true' : 'false'}" title="${t.done ? 'החזרה ללא בוצע' : 'סימון כבוצע'}">${t.done ? ICON('wktask') : ''}</button>
      <button class="wkcdt" title="פתיחת המשימה בניהול זמן">${esc(t.title)}</button>
    </div>`).join('')}<form class="wkcdadd">${ICON('plus')}<input type="text" placeholder="${iso === today ? 'משימה להיום' : 'משימה ליום זה'}" aria-label="משימה ליום זה" autocomplete="off"></form>`;
  const again = (focus: boolean): void => {
    wkCalDay(iso, box).then(() => { if (focus) $<HTMLInputElement>('.wkcdadd input', box)?.focus(); }).catch((e: unknown) => console.warn('work', e));
  };
  $$('.wkcd[data-id]', box).forEach(row => {
    const t = rows.find(x => x.id === +need(row.dataset['id'], 'a task')); if (!t) return;
    need($('.wktchk', row), 'the circle').onclick = async () => {
      const r = await wkTaskPut({ ...t, done: t.done ? null : Date.now() });
      if (r?.next) toast('המשימה חוזרת: נוספה למועד הבא שלה');
      again(false);
    };
    need($('.wkcdt', row), 'the task').onclick = () => {
      S.workList = t.due ? 'plan' : 'myday'; save();
      workOpen('tasks');
    };
  });
  const form = need($<HTMLFormElement>('.wkcdadd', box), 'the line that adds'), line = need($<HTMLInputElement>('input', form), 'its box');
  form.onsubmit = async e => {
    e.preventDefault();
    const title = line.value.trim(); if (!title) return;
    if (await wkTaskPut({ ...wkTaskNew(title), due: iso })) again(true);
  };
}
CAL_DAY_PARTS.push((iso: string, box: HTMLElement) => { wkCalDay(iso, box).catch((e: unknown) => console.warn('work', e)); });
