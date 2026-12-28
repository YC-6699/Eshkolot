// ניהול זמן עבודה ← לוח חודשי: the civil month as a board of squares, a square a day — its Hebrew day, what the
// calendar says of it, the time worked on it and a bar in the jobs' colours — and over it the month's forecast:
// the working days that passed and are left, the pace, where the month ends at that pace, and what the month's
// goal needs of every day left. All of it is counted by the engine (work/month.rs, work_month); a day of work is
// one of the weekdays the user works on (S.workDays), never Shabbat or a festival.

/** the weekdays the user works on, as the engine takes them */
const wkWorkDays = (): number[] => [...(typeof S.workDays === 'string' && /^[0-5]+$/.test(S.workDays) ? S.workDays : '01234')].map(Number);

async function wkDrawBoard(body: HTMLElement): Promise<void> {
  const n = WK.n;
  const range = await wkRange();
  const today = wkIso(new Date());
  const heb = !!range.heb;
  const m = await DESK.call('work_month', { month: WK.month, today, days: wkWorkDays(), israel: S.cal?.israel !== false, ...(heb ? { heb: range.from } : {}) });
  if (n !== WK.n || !body.isConnected) return; // a newer drawing was asked for meanwhile: this one would put old rows over it
  wkHead('');
  const week0 = S.workWeek === 1 ? 1 : 0;
  const first = need(m.cells[0], 'a day');
  const lead = (first.dow - week0 + 7) % 7;
  const most = Math.max(1, ...m.cells.map(c => c.ms));
  const cell = (c: Engine.WorkMonthDay): string => {
    const bar = c.by.map(([job, ms]) => `<i style="flex:${ms};background:${esc(wkColor(job))}"></i>`).join('');
    const tip = [`יום ${WK_DAYS[c.dow] ?? ''}, ${c.hd} ${m.cells.findLast(x => x.hm && x.day <= c.day)?.hm ?? ''}, ${wkDayText(c.day)}`, c.note, c.ms ? wkDur(c.ms) : '',
      c.sd[0] ? `סדר היום: ${c.sd[1]} מתוך ${c.sd[0]}` : ''].filter(Boolean).join(' · ');
    // the sedarim of the day's order: a dot each, full when it was kept (only for a day that has come)
    const dots = c.sd[0] && c.day <= today ? `<span class="wkbs" aria-hidden="true">${'<i class="k"></i>'.repeat(c.sd[1])}${'<i></i>'.repeat(c.sd[0] - c.sd[1])}</span>` : '';
    return `<button class="wkbc ${c.kind} ${c.day === today ? 'today' : ''} ${c.ms ? 'has' : ''}" data-day="${c.day}" title="${esc(tip)}" ${c.ms ? '' : 'tabindex="-1"'}>
        <span class="wkbd"><b>${esc(c.hd)}</b>${heb ? '' : c.hm ? `<em>${esc(c.hm)}</em>` : ''}<small>${c.d}${heb && c.gm ? ' ' + esc(c.gm) : ''}</small></span>${dots}
        ${c.note ? `<span class="wkbn">${esc(c.note)}</span>` : ''}
        ${c.ms ? `<span class="wkbt">${wkDur(c.ms)}</span><span class="wkbb" style="width:${Math.max(12, c.ms / most * 100).toFixed(0)}%">${bar}</span>` : ''}
      </button>`;
  };
  const fact = (name: string, value: string, more = ''): string => `<div class="wkbf"><small>${name}</small><b>${value}</b>${more ? `<span>${more}</span>` : ''}</div>`;
  const ended = m.to < today;
  body.innerHTML = `
    <div class="wkbarrow">
      ${wkMonthNav(range.title)}
      <span class="wkbheb">${esc(m.heb)}</span>
      <div class="mngrow"></div>
      <div class="wksum"><span>${m.worked} ימים עם עבודה</span><b>${wkDur(m.ms)}</b>${wkShowPay() && wkAnyPay(m) ? `<b class="pay">${wkSum(m.pay, m.other)}</b>` : ''}</div>
    </div>
    <div class="wkbfacts">
      ${fact('ימי עבודה בחודש', String(m.all), ended ? '' : `עברו ${m.passed}, נשארו ${m.left}`)}
      ${fact('ממוצע ליום עבודה', m.passed ? wkDur(m.pace) : '–')}
      ${ended || !m.passed ? '' : fact('צפי לסוף החודש', wkDur(m.forecast), 'אם הקצב יישאר כמו עד עכשיו')}
      ${m.sd[0] ? fact('סדר היום', `${m.sd[1]} מתוך ${m.sd[0]}`, `${Math.round(m.sd[1] / m.sd[0] * 100)}% מהסדרים התקיימו`) : ''}
      ${m.goal == null ? '' : fact('היעד החודשי', wkDur(m.goal), m.ms >= m.goal ? 'הושג' : m.need != null ? `נדרש ${wkDur(m.need)} בכל יום עבודה שנשאר` : ended ? `חסרו ${wkDur(m.goal - m.ms)}` : '')}
    </div>
    <div class="wkboard" role="grid" aria-label="${esc(range.title)}">
      ${Array.from({ length: 7 }, (_, i) => `<div class="wkbh">${WK_DAYS[(i + week0) % 7] ?? ''}</div>`).join('')}
      ${'<div class="wkbc void"></div>'.repeat(lead)}${m.cells.map(cell).join('')}
    </div>`;
  wkWireMonth();
  // a day with work opens in the journal, its records shown
  $$('.wkbc.has', body).forEach(b => b.onclick = () => {
    const day = need(b.dataset['day'], 'a day');
    WK.logJob = 0; WK.logKind = 0; WK.logQ = '';
    if (!S.workOpen) WK.flip.add(day); else WK.flip.delete(day);
    wkGo('log');
    setTimeout(() => $(`.wkday[data-day="${day}"]`)?.scrollIntoView({ block: 'center' }), 250);
  });
}
