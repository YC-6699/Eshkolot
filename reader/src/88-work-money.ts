// ניהול זמן עבודה ← כספים (stage 2 of the tool; 87-work.ts is the tool itself): what each client owes — the hours
// worked for him at their pay and the prices agreed for whole jobs — against what he paid; the payments; and the
// report for a client: the records of a stretch of days as a page to print, to save as PDF or as an Excel file.
// The sums are the engine's (work/money.rs: work_money, work_pays, work_pay_put, work_pay_del); the report's
// records are work_days'. The section is there only while the tool shows money (S.workMoney).

/** "2026-12-24" → "24.12.2026" */
const wkDayText = (iso: string): string => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${+need(m[3], 'day')}.${+need(m[2], 'month')}.${m[1]}` : iso; };
/** the clients: the top of the jobs' tree, the deleted ones left out unless asked */
const wkClients = (gone = false): WkJob[] => WK.jobs.filter(j => !j.parent && (gone || !j.gone));

function wkBalanceText(b: Engine.WorkBalance): string {
  if (b.owed > 0.004) return `<b class="owe">${wkMoney(b.owed, b.cur)}</b><small>נותר לתשלום</small>`;
  if (b.owed < -0.004) return `<b class="ahead">${wkMoney(-b.owed, b.cur)}</b><small>שולם מראש</small>`;
  return `<b class="even">שולם הכול</b>`;
}

async function wkDrawMoney(body: HTMLElement): Promise<void> {
  const n = WK.n;
  const rows = await DESK.call('work_money', {});
  const clients = wkClients();
  const year = new Date().getFullYear();
  const [cash, costs] = await Promise.all([DESK.call('work_cash', { from: `${year}-01-01`, to: `${year}-12-31` }), DESK.call('work_pays', { out: true })]);
  if (n !== WK.n || !body.isConnected) return; // a newer drawing was asked for meanwhile: this one would put old rows over it
  wkHead(`<button class="pbtn" id="wkNewCost">${ICON('plus')}הוצאה</button><button class="pbtn pri" id="wkNewPay" ${clients.length ? '' : 'disabled'}>${ICON('plus')}תשלום שהתקבל</button>`);
  // each kind of money by itself: what the clients owe, and what came in and went out
  const owedIn = (cur: string): number => rows.filter(b => b.cur === cur).reduce((n, b) => n + Math.max(0, b.owed), 0);
  const curs = [...new Set(rows.map(b => b.cur).filter(Boolean))];
  const owed = wkSum(owedIn(''), curs.map((c): [string, number] => [c, owedIn(c)]));
  const cashOf = (of: (o: [string, number, number]) => number, main: number): string => wkSum(main, cash.other.map((o): [string, number] => [o[0], of(o)]));
  const fact = (name: string, value: string): string => `<div class="wkbf"><small>${name}</small><b>${value}</b></div>`;
  body.innerHTML = (rows.length || costs.length ? `<div class="wkbfacts">
      ${fact('נותר לתשלום מהלקוחות', owed)}${fact(`התקבל בשנת ${year}`, cashOf(o => o[1], cash.paid))}${fact(`הוצאות בשנת ${year}`, cashOf(o => o[2], cash.costs))}${fact('נשאר אחרי ההוצאות', cashOf(o => o[1] - o[2], cash.left))}
    </div>` : '') + (rows.length ? `
    <div class="wkjobs wkmoney">${rows.map(b => `<div class="wkjob d0" data-client="${b.job}">
        ${wkDot(b.job)}<span class="wkjn"><b>${esc(wkName(b.job))}</b></span>
        <span class="wkmc"><small>זמן עבודה</small>${wkDur(b.ms)}</span>
        <span class="wkmc"><small>${b.vat ? 'לתשלום, כולל מע"מ' : 'לתשלום'}</small>${wkMoney(b.hourly + b.fixed + b.vat, b.cur)}</span>
        <span class="wkmc"><small>שולם</small>${wkMoney(b.paid, b.cur)}</span>
        <span class="wkmb">${wkBalanceText(b)}</span>
        <span class="wkja">
          <button class="wkib" data-a="pay" title="תשלום שהתקבל מהלקוח">${ICON('plus')}</button>
          <button class="wkib" data-a="report" title="דוח ללקוח">${ICON('file')}</button>
        </span></div>`).join('')}</div>`
    : `<div class="mnempty">${ICON('wallet')}<b>עוד אין חשבון להציג</b><span>כאן יופיע כל לקוח: כמה עבדת בשבילו, כמה מגיע לך לפי התעריף או המחיר שנקבע, כמה שולם וכמה נותר.</span></div>`)
    + (costs.length ? `<h3 class="wkh">הוצאות</h3><div class="wkjobs wkcosts">${costs.map(c => `<button class="wkjob d0 wkcost" data-cost="${c.id}">
        <span class="wkpd">${wkDayText(c.day)}</span><span class="wkjn"><b>${esc(c.note || 'הוצאה')}</b>${c.job || wkPayMore(c) ? `<small>${esc([c.job ? wkName(c.job) : '', wkPayMore(c)].filter(Boolean).join(' · '))}</small>` : ''}</span><span class="wkmb"><b>${wkMoney(c.amount, wkCur(c.job))}</b></span></button>`).join('')}</div>` : '');
  need($('#wkNewPay'), '#wkNewPay').onclick = () => wkEditPay(null, 0);
  need($('#wkNewCost'), '#wkNewCost').onclick = () => wkEditPay(null, 0, true);
  $$('.wkcost', body).forEach(b => b.onclick = () => { const c = costs.find(x => x.id === +need(b.dataset['cost'], 'an expense')); if (c) wkEditPay(c, c.job, true); });
  $$('.wkjob[data-client]', body).forEach(row => {
    const b = rows.find(x => x.job === +need(row.dataset['client'], 'a client')); if (!b) return;
    $$('[data-a]', row).forEach(btn => btn.onclick = e => { e.stopPropagation(); if (btn.dataset['a'] === 'pay') wkEditPay(null, b.job); else wkReportAsk(b.job); });
    row.onclick = () => { wkAccount(b).catch((e: unknown) => toast(wkErr(e))); };
  });
}

/** a client's account in the side panel: how the sum is made, and his payments */
async function wkAccount(b: Engine.WorkBalance): Promise<void> {
  const [pays, reports] = await Promise.all([DESK.call('work_pays', { job: b.job }), DESK.call('work_reports', { job: b.job })]);
  const side = wkSide(wkName(b.job), `
      <div class="wkacct">
        <div><span>זמן עבודה (${wkDur(b.ms)})</span><b>${wkMoney(b.hourly, b.cur)}</b></div>
        ${b.fixed ? `<div><span>מחירים קבועים לעבודות</span><b>${wkMoney(b.fixed, b.cur)}</b></div>` : ''}
        ${b.vat ? `<div class="vat"><span>מע"מ ${b.vatp}%</span><b>${wkExact(b.vat)}</b></div>` : ''}
        <div><span>שולם</span><b>${wkMoney(b.paid, b.cur)}</b></div>
        <div class="sum"><span>${b.owed < -0.004 ? 'שולם מראש' : 'נותר לתשלום'}</span><b>${b.vat ? wkExact(Math.abs(b.owed)) : wkMoney(Math.abs(b.owed), b.cur)}</b></div>
      </div>
      <h4 class="wkh4">תשלומים</h4>
      <div class="wkpays">${pays.map(p => `<button class="wkpay" data-pay="${p.id}"><span>${wkDayText(p.day)}</span><em>${esc([p.note, wkPayMore(p)].filter(Boolean).join(' · '))}</em><b>${wkMoney(p.amount, b.cur)}</b></button>`).join('') || '<p class="wkmuted">עוד לא נרשם תשלום מהלקוח הזה.</p>'}</div>
      ${reports.length ? `<h4 class="wkh4">דוחות שהופקו</h4><div class="wkpays wkreps">${reports.map(r => `<div class="wkpay" data-rep="${r.id}"><span>${wkDayText(r.from)} עד ${wkDayText(r.to)}</span><em>הופק ב־${wkDayText(wkIso(new Date(r.t)))}</em><button class="wkib" title="מחיקת הרישום (הדוח עצמו אינו נמחק)">${ICON('trash')}</button></div>`).join('')}</div>` : ''}
      <div class="wkfoot"><button class="pbtn" id="wkaRep">${ICON('file')}דוח ללקוח</button><span class="mngrow"></span><button class="pbtn pri" id="wkaPay">${ICON('plus')}תשלום</button></div>`);
  $$<HTMLElement>('[data-rep]', side).forEach(row => need($('button', row), 'delete').onclick = async () => {
    const id = +need(row.dataset['rep'], 'a report');
    try { await DESK.call('work_report_del', { id }); } catch (e) { toast(wkErr(e)); return; }
    await wkAccount(b);
    wkUndo('רישום הדוח נמחק', () => DESK.call('work_report_del', { id, back: true }));
  });
  need($('#wkaRep', side), '#wkaRep').onclick = () => wkReportAsk(b.job);
  need($('#wkaPay', side), '#wkaPay').onclick = () => wkEditPay(null, b.job);
  $$('.wkpay', side).forEach(btn => btn.onclick = () => { const p = pays.find(x => x.id === +need(btn.dataset['pay'], 'a payment')); if (p) wkEditPay(p, p.job); });
}

/** the ways of paying offered (and the one a payment already has, whatever it is) */
const WK_PAY_WAYS = ['', 'העברה בנקאית', 'מזומן', "צ'ק", 'ביט או פייבוקס', 'כרטיס אשראי', 'אחר'];
const wkPayWays = (has: string): string[] => WK_PAY_WAYS.includes(has) ? WK_PAY_WAYS : [...WK_PAY_WAYS, has];
/** a payment's way and receipt, as one short line ('' = neither was written) */
const wkPayMore = (p: Engine.WorkPay): string => [p.how, p.receipt ? `${p.out ? 'חשבונית' : 'קבלה'} ${p.receipt}` : ''].filter(Boolean).join(' · ');

/** a payment received from a client, or (`out`) an expense of the user's own, for a client or for the work at large */
function wkEditPay(pay: Engine.WorkPay | null, client: number, out = false): void {
  const clients = wkClients();
  const now = new Date();
  const sel = pay ? pay.job : (client || (out ? 0 : clients[0]?.id) || 0);
  const side = wkSide(out ? (pay ? 'עריכת הוצאה' : 'הוצאה') : pay ? 'עריכת תשלום' : 'תשלום שהתקבל', `
      <label>${out ? 'בשביל' : 'לקוח'}<select id="wpJob">${out ? `<option value="0">כללי, לא ללקוח מסוים</option>` : ''}${clients.map(j => `<option value="${j.id}" ${j.id === sel ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select></label>
      <div class="wkrow2">
        <label>סכום (<span id="wpCur">${wkCur(sel) || '₪'}</span>)<input id="wpSum" type="number" step="any" value="${pay ? pay.amount : ''}"></label>
        <label>יום<input id="wpDay" type="text" inputmode="numeric" maxlength="10" placeholder="24.12.2026" dir="ltr" value="${pay ? wkDayText(pay.day) : `${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()}`}"></label>
      </div>
      <label>פרטים<input id="wpNote" type="text" value="${esc(pay ? pay.note : '')}" placeholder="${out ? 'למשל: נייר, תוכנה, מגיה נוסף' : 'למשל: על חודש כסלו (לא חובה)'}"></label>
      <div class="wkrow2">
        <label>אמצעי תשלום<select id="wpHow">${wkPayWays(pay ? pay.how : '').map(w => `<option value="${esc(w)}" ${w === (pay ? pay.how : '') ? 'selected' : ''}>${esc(w || 'לא צוין')}</option>`).join('')}</select></label>
        <label>${out ? 'מספר חשבונית' : 'מספר קבלה'}<input id="wpRec" type="text" dir="auto" value="${esc(pay ? pay.receipt : '')}" placeholder="לא חובה"></label>
      </div>
      <div class="wkfoot">${pay ? `<button class="pbtn danger" id="wpDel">${ICON('trash')}מחיקה</button>` : ''}<span class="mngrow"></span><button class="pbtn" id="wpNo">ביטול</button><button class="pbtn pri" id="wpOk">שמירה</button></div>`);
  const el = (id: string): HTMLInputElement => need($<HTMLInputElement>('#' + id, side), id);
  el('wpNo').onclick = wkSideClose;
  el('wpOk').onclick = async () => {
    const day = wkDate(el('wpDay').value), amount = parseFloat(el('wpSum').value);
    if (!day) { toast('היום אינו תאריך. כותבים כך: 24.12.2026'); el('wpDay').focus(); return; }
    if (!Number.isFinite(amount) || !amount) { toast('חסר סכום'); el('wpSum').focus(); return; }
    try { await DESK.call('work_pay_put', { id: pay ? pay.id : 0, job: +need($<HTMLSelectElement>('#wpJob', side), '#wpJob').value, day, amount, note: el('wpNote').value, out, how: need($<HTMLSelectElement>('#wpHow', side), '#wpHow').value, receipt: el('wpRec').value }); wkSideClose(); wkRedraw(); } catch (e) { toast(wkErr(e), 5000); }
  };
  const del = $('#wpDel', side);
  if (del && pay) del.onclick = async () => {
    try { await DESK.call('work_pay_del', { id: pay.id }); } catch (e) { toast(wkErr(e)); return; }
    wkSideClose(); wkRedraw();
    wkUndo(out ? 'ההוצאה נמחקה' : 'התשלום נמחק', () => DESK.call('work_pay_del', { id: pay.id, back: true }));
  };
  const pj = need($<HTMLSelectElement>('#wpJob', side), '#wpJob');
  pj.onchange = () => { need($('#wpCur', side), '#wpCur').textContent = wkCur(+pj.value) || '₪'; };
  el('wpSum').focus();
}

/* ---------- the report for a client ---------- */
interface WkReportAsk { job: number; from: string; to: string; pay: boolean; balance: boolean; vat?: number; sign?: boolean }

/** the VAT the user charges, in percent, as set in the tool's settings (0 = none: nothing of it is shown anywhere) */
/** the rate was changed in the settings: the clients whose account counts VAT take the new one (none = they keep theirs) */
async function wkVatSync(): Promise<void> {
  const rate = wkVatRate(); if (!rate) return;
  for (const j of WK.jobs) if (!j.gone && j.parent === 0 && j.vat > 0 && j.vat !== rate) {
    const { gone: _g, ms: _m, n: _n, out: _o, last: _l, ...job } = j;
    await DESK.call('work_job_put', { ...job, vat: rate });
  }
  await wkLoad();
}
function wkVatRate(): number { const v = typeof S.workVat === 'number' ? S.workVat : 0; return v > 0 && v <= 100 ? v : 0; }
/** a sum to the agora, as a sum with VAT is written */
const wkExact = (n: number): string => n.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₪';

/** the report's page: the client's records of the days asked for, a row a record, with the sums — and, when
    asked, what each earned and the account's end. One long table; its head and foot repeat on every sheet and
    keep the sheet's margins (the pages are printed with none of the printer's own). */
async function wkReportHtml(a: WkReportAsk): Promise<{ html: string; css: string; n: number }> {
  const d = await DESK.call('work_days', { from: a.from, to: a.to, job: a.job });
  const kinds = WK.kinds.length > 0 && d.kinds.some(k => k.job !== 0);
  const cols = 4 + (kinds ? 1 : 0) + (a.pay ? 1 : 0);
  // the client's money, and whether his time is charged rounded (the report then shows the time charged)
  const cur = wkCur(a.job), round = wkChain(a.job)[0]?.round ?? 0;
  const rows = [...d.days].reverse().map(day => day.recs.map((r, i) => {
    // the job's name inside the client: the client is the report's title
    const inside = wkChain(r.job).slice(1).map(j => j.name).join(' · ');
    const end = r.end != null ? wkClockOf(r.end) : '';
    return `<tr${i === 0 ? ' class="first"' : ''}><td class="d">${i === 0 ? `<b>${wkDayText(day.day)}</b><small>${esc(day.heb)}</small>` : ''}</td>
      <td>${esc([inside, r.note].filter(Boolean).join(': '))}</td>${kinds ? `<td>${esc(wkKindName(r.kind))}</td>` : ''}
      <td class="n"><span dir="ltr">${wkClockOf(r.start)}${end ? '–' + end : ''}</span></td><td class="n">${wkDur(r.bill)}</td>${a.pay ? `<td class="n">${r.pay ? wkMoney(r.pay, cur) : ''}</td>` : ''}</tr>`;
  }).join('')).join('');
  // VAT: only on a sum that is all shekels, counted once on the period's sum (after the rounding of the time)
  const vat = a.pay && a.vat && !cur && !d.other.length && d.pay > 0 ? a.vat : 0;
  const vatSum = Math.round(d.pay * vat) / 100, span = cols - 1;
  const vatRows = vat ? `<tr class="vat"><td colspan="${span}">מע"מ ${vat}%</td><td class="n">${wkExact(vatSum)}</td></tr>
        <tr class="sum tot"><td colspan="${span}">סך הכול כולל מע"מ</td><td class="n">${wkExact(d.pay + vatSum)}</td></tr>` : '';
  let account = '';
  if (a.balance) {
    const b = (await DESK.call('work_money', {})).find(x => x.job === a.job);
    const note = vat && !b?.vat ? '<p class="small">הסכומים בחלק הזה הם כפי שנרשמו בחשבון הלקוח, בלי תוספת המע"מ שבדוח.</p>' : '';
    const pays = (await DESK.call('work_pays', { job: a.job })).filter(p => p.day >= a.from && p.day <= a.to);
    if (pays.length) account += `<h2>תשלומים שהתקבלו בתקופה</h2><table class="pays"><tbody>${[...pays].reverse().map(p => `<tr><td class="d"><b>${wkDayText(p.day)}</b></td><td>${esc([p.note, wkPayMore(p)].filter(Boolean).join(' · '))}</td><td class="n">${wkMoney(p.amount, cur)}</td></tr>`).join('')}</tbody></table>`;
    if (b) account += `<h2>מצב החשבון היום</h2><table class="acct"><tbody>
        <tr><td>זמן עבודה, מתחילת העבודה (${wkDur(b.ms)})</td><td class="n">${wkMoney(b.hourly, b.cur)}</td></tr>
        ${b.fixed ? `<tr><td>מחירים קבועים לעבודות</td><td class="n">${wkMoney(b.fixed, b.cur)}</td></tr>` : ''}
        ${b.vat ? `<tr><td>מע"מ ${b.vatp}%</td><td class="n">${wkExact(b.vat)}</td></tr>` : ''}
        <tr><td>שולם עד היום</td><td class="n">${wkMoney(b.paid, b.cur)}</td></tr>
        <tr class="sum"><td>${b.owed < -0.004 ? 'שולם מראש' : 'נותר לתשלום'}</td><td class="n">${b.vat ? wkExact(Math.abs(b.owed)) : wkMoney(Math.abs(b.owed), b.cur)}</td></tr></tbody></table>${note}`;
  }
  const biz = typeof S.workBiz === 'string' ? S.workBiz.trim() : '', bizLine = typeof S.workBizLine === 'string' ? S.workBizLine.trim() : '';
  // the lines for the signatures stand with what is before them (one row that is never cut), so they are never alone on a sheet
  const sign = a.sign ? `<div class="sign"><span><i></i>${esc(biz || 'נותן השירות')}</span><span><i></i>${esc(wkName(a.job))}</span></div>` : '';
  const html = `<div class="wpg-page wkrep" dir="rtl"><table class="recs">
      <thead><tr class="gap"><td colspan="${cols}"></td></tr>
        <tr class="ttl"><td colspan="${cols}">${biz ? `<div class="biz"><b>${esc(biz)}</b>${bizLine ? `<span>${esc(bizLine)}</span>` : ''}</div>` : ''}<h1>דוח שעות עבודה</h1><p><b>${esc(wkName(a.job))}</b><span>${wkDayText(a.from)} עד ${wkDayText(a.to)}</span></p></td></tr>
        <tr class="h"><th>יום</th><th>מה נעשה</th>${kinds ? '<th>סוג עבודה</th>' : ''}<th>שעות</th><th>משך</th>${a.pay ? '<th>סכום</th>' : ''}</tr></thead>
      <tfoot><tr class="gap"><td colspan="${cols}"></td></tr></tfoot>
      <tbody>${rows || `<tr><td colspan="${cols}" class="none">אין רשומות בימים האלה</td></tr>`}
        <tr class="sum"><td colspan="${cols - 1 - (a.pay ? 1 : 0)}">סך הכול בתקופה (${d.n} רשומות)</td><td class="n">${wkDur(d.bill)}</td>${a.pay ? `<td class="n">${vat ? wkExact(d.pay) : wkSum(d.pay, d.other)}</td>` : ''}</tr>
        ${vatRows}
        ${round ? `<tr class="note"><td colspan="${cols}">משך כל רשומה מעוגל ${round === 60 ? 'לשעה השלמה הקרובה' : `ל־${round} הדקות הקרובות`}.</td></tr>` : ''}
        ${account || sign ? `<tr class="more"><td colspan="${cols}">${account}${sign}</td></tr>` : ''}
      </tbody></table></div>`;
  const css = `#wrPrintBox .wkrep{break-inside:auto}
    .wkrep{box-sizing:border-box;width:210mm;padding:0 16mm;background:#fff;color:#16242b;font:10.5pt 'Noto Sans Hebrew',sans-serif}
    .wkrep table{width:100%;border-collapse:collapse}.wkrep thead{display:table-header-group}.wkrep tfoot{display:table-footer-group}
    .wkrep tr.gap td{height:14mm;border:0;padding:0}
    .wkrep .biz{display:flex;justify-content:space-between;align-items:baseline;gap:8mm;margin-bottom:5mm;padding-bottom:2.5mm;border-bottom:.2mm solid #b9c4c9;font-size:10pt;color:#44545b}.wkrep .biz b{font-size:12.5pt;color:#16242b}
    .wkrep h1{margin:0;font:600 17pt 'Noto Sans Hebrew',sans-serif;color:#005873}.wkrep .ttl p{display:flex;justify-content:space-between;margin:2mm 0 5mm;font-size:11pt}.wkrep .ttl td{padding:0;border:0}
    .wkrep th{padding:1.6mm 2mm;border-bottom:.5mm solid #005873;text-align:start;font-weight:600;font-size:9pt;color:#005873}
    .wkrep td{padding:1.5mm 2mm;border-bottom:.2mm solid #dfe5e8;vertical-align:top;text-align:start}
    .wkrep tbody tr{break-inside:avoid}.wkrep tr.first td{border-top:.2mm solid #b9c4c9}
    .wkrep td.d{white-space:nowrap}.wkrep td.d small{display:block;color:#6b7a81;font-size:8pt}
    .wkrep td.n,.wkrep th:nth-last-child(-n+${a.pay ? 3 : 2}){white-space:nowrap;text-align:end;font-variant-numeric:tabular-nums}
    .wkrep tr.sum td{border-top:.4mm solid #005873;border-bottom:0;font-weight:600;padding-top:2.4mm}
    .wkrep td.none{padding:8mm 0;text-align:center;color:#6b7a81}
    .wkrep tr.more>td{border:0;padding:6mm 0 0}.wkrep h2{margin:4mm 0 1.5mm;font:600 11pt 'Noto Sans Hebrew',sans-serif;color:#005873}
    .wkrep table.acct,.wkrep table.pays{width:auto;min-width:95mm}
    .wkrep tr.vat td{border-bottom:0;padding-bottom:0}.wkrep tr.sum.tot td{border-top:.2mm solid #b9c4c9;padding-top:1.6mm}
    .wkrep p.small{margin:2mm 0 0;font-size:8.5pt;color:#6b7a81}
    .wkrep div.sign{display:flex;justify-content:space-between;gap:20mm;padding-top:18mm}
    .wkrep div.sign span{flex:1;max-width:70mm;text-align:center;font-size:9.5pt;color:#44545b}.wkrep div.sign i{display:block;margin-bottom:1.5mm;border-top:.25mm solid #16242b}`;
  return { html, css, n: d.n };
}

/** the report is asked for in the side panel: the client, the days, what it shows, and the three ways out */
function wkReportAsk(client: number): void {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const side = wkSide('דוח ללקוח', `
      <label>לקוח<select id="wrpJob">${wkClients(true).map(j => `<option value="${j.id}" ${j.id === client ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select></label>
      <div class="wkrow2">
        <label>מיום<input id="wrpFrom" type="text" inputmode="numeric" maxlength="10" dir="ltr" value="${wkDayText(wkIso(first))}"></label>
        <label>עד יום<input id="wrpTo" type="text" inputmode="numeric" maxlength="10" dir="ltr" value="${wkDayText(wkIso(now))}"></label>
      </div>
      <div class="wkquick"><button class="wklink" data-m="0">החודש</button><button class="wklink" data-m="1">החודש שעבר</button><button class="wklink" data-m="y">השנה</button></div>
      <p class="wkwarn" id="wrpWarn" hidden></p>
      <label class="wkchk"><input id="wrpPay" type="checkbox" checked>הסכום של כל רשומה</label>
      <label class="wkchk"><input id="wrpBal" type="checkbox">התשלומים שהתקבלו ומצב החשבון</label>
      <label class="wkchk" id="wrpVatL" hidden><input id="wrpVat" type="checkbox">תוספת מע"מ <span id="wrpVatP"></span></label>
      <label class="wkchk"><input id="wrpSign" type="checkbox" ${S.workSign ? 'checked' : ''}>שורות חתימה בסוף הדוח</label>
      <p class="wkmuted">הדוח כולל את הרשומות של הלקוח בימים האלה, לפי הסדר, עם הסיכום שלהן.</p>
      <div class="wkfoot"><button class="pbtn" id="wrpXls">Excel</button><span class="mngrow"></span><button class="pbtn" id="wrpPrint">${ICON('printer')}הדפסה</button><button class="pbtn pri" id="wrpPdf">${ICON('download')}PDF</button></div>`);
  const el = (id: string): HTMLInputElement => need($<HTMLInputElement>('#' + id, side), id);
  /** the reports already issued to the client that have a day of these days */
  const prior = async (job: number, from: string, to: string): Promise<Engine.WorkReport[]> => DESK.call('work_reports', { job, from, to });
  const priorText = (rows: Engine.WorkReport[]): string => rows.slice(0, 3).map(r => `${wkDayText(r.from)} עד ${wkDayText(r.to)} (הופק ב־${wkDayText(wkIso(new Date(r.t)))})`).join(', ') + (rows.length > 3 ? ` ועוד ${rows.length - 3}` : '');
  /** the line under the days: said before anything is issued, so it is no surprise */
  const warn = async (): Promise<void> => {
    const from = wkDate(el('wrpFrom').value), to = wkDate(el('wrpTo').value), box = need($('#wrpWarn', side), '#wrpWarn');
    const rows = from && to && from <= to ? await prior(+need($<HTMLSelectElement>('#wrpJob', side), '#wrpJob').value, from, to) : [];
    if (!box.isConnected) return;
    box.hidden = !rows.length;
    box.textContent = rows.length ? `כבר הופק ללקוח הזה דוח שכולל ימים מהתקופה הזאת: ${priorText(rows)}.` : '';
  };
  const days = (from: string, to: string): void => { el('wrpFrom').value = wkDayText(from); el('wrpTo').value = wkDayText(to); warn().catch((e: unknown) => console.warn('work', e)); };
  $$('.wkquick [data-m]', side).forEach(b => b.onclick = async () => {
    const m = b.dataset['m'];
    if (wkHebOn()) {
      // by the Hebrew calendar: this month up to today, the whole of the month before, the year from Tishrei
      const h = await DESK.call('work_hmonth', { day: wkIso(now) });
      if (m === '1') { const p = await DESK.call('work_hmonth', { day: h.prev }); days(p.month.from, p.month.to); } else days(m === 'y' ? h.year.from : h.month.from, wkIso(now));
      return;
    }
    const from = m === 'y' ? new Date(now.getFullYear(), 0, 1) : new Date(now.getFullYear(), now.getMonth() - (m === '1' ? 1 : 0), 1);
    const to = m === '1' ? new Date(now.getFullYear(), now.getMonth(), 0) : now;
    days(wkIso(from), wkIso(to));
  });
  if (wkHebOn()) DESK.call('work_hmonth', { day: wkIso(now) }).then(h => { if (side.isConnected && el('wrpFrom').value === wkDayText(wkIso(first))) days(h.month.from, wkIso(now)); }).catch((e: unknown) => console.warn('work', e));
  /** VAT is offered only to one who set its rate, for a client who pays in shekels, in a report with sums; the
      choice is kept for each client */
  const vatDraw = (): void => {
    const job = +need($<HTMLSelectElement>('#wrpJob', side), '#wrpJob').value, rate = wkVatRate();
    need($('#wrpVatL', side), '#wrpVatL').hidden = !rate || !!wkCur(job) || !el('wrpPay').checked;
    need($('#wrpVatP', side), '#wrpVatP').textContent = `(${rate}%)`;
    el('wrpVat').checked = (S.workVatOff ?? {})[String(job)] !== true;
  };
  vatDraw();
  el('wrpPay').addEventListener('change', vatDraw);
  need($<HTMLSelectElement>('#wrpJob', side), '#wrpJob').addEventListener('change', vatDraw);
  el('wrpVat').addEventListener('change', () => {
    const off = { ...(S.workVatOff ?? {}) }, job = need($<HTMLSelectElement>('#wrpJob', side), '#wrpJob').value;
    if (el('wrpVat').checked) delete off[job]; else off[job] = true;
    S.workVatOff = off; save();
  });
  el('wrpSign').addEventListener('change', () => { S.workSign = el('wrpSign').checked; save(); });
  for (const id of ['wrpFrom', 'wrpTo']) el(id).addEventListener('change', () => { warn().catch((e: unknown) => console.warn('work', e)); });
  need($<HTMLSelectElement>('#wrpJob', side), '#wrpJob').addEventListener('change', () => { warn().catch((e: unknown) => console.warn('work', e)); });
  warn().catch((e: unknown) => console.warn('work', e));
  /** May the report go out? Days that are in a report already issued are told first (the owner's decision: it may
      still be issued, with a warning). */
  const sure = async (a: WkReportAsk): Promise<boolean> => {
    const rows = await prior(a.job, a.from, a.to);
    return !rows.length || okConfirm(`כבר הופק ל"${wkName(a.job)}" דוח שכולל ימים מהתקופה הזאת: ${priorText(rows)}. כדאי לוודא שאותן שעות לא נדרשות פעמיים. להפיק בכל זאת?`, { title: 'שעות שכבר נכללו בדוח', ok: 'להפיק בכל זאת' });
  };
  const issued = async (a: WkReportAsk): Promise<void> => {
    try { await DESK.call('work_report_put', { id: 0, job: a.job, from: a.from, to: a.to, t: 0 }); } catch (e) { console.warn('work', e); }
    await warn();
  };
  const asked = (): WkReportAsk | null => {
    const from = wkDate(el('wrpFrom').value), to = wkDate(el('wrpTo').value);
    if (!from || !to || from > to) { toast('הימים אינם תקינים. כותבים כך: 24.12.2026'); return null; }
    const vat = !need($('#wrpVatL', side), '#wrpVatL').hidden && el('wrpVat').checked ? wkVatRate() : 0;
    return { job: +need($<HTMLSelectElement>('#wrpJob', side), '#wrpJob').value, from, to, pay: el('wrpPay').checked, balance: el('wrpBal').checked, vat, sign: el('wrpSign').checked };
  };
  const out = async (how: 'print' | 'pdf'): Promise<void> => {
    const a = asked(); if (!a || !await sure(a)) return;
    try {
      const r = await wkReportHtml(a);
      if (await writePagesOut(how, { title: `דוח שעות ${wkName(a.job)} ${wkDayText(a.from)}-${wkDayText(a.to)}`, w: 210, h: 297, css: r.css, html: r.html })) await issued(a);
    } catch (e) { toast(wkErr(e), 6000); }
  };
  el('wrpPdf').onclick = () => { out('pdf'); };
  el('wrpPrint').onclick = () => { out('print'); };
  el('wrpXls').onclick = async () => {
    const a = asked(); if (!a || !await sure(a)) return;
    const p: unknown = await DESK.saveAs(`שעות עבודה ${wkName(a.job)}.xlsx`);
    if (typeof p !== 'string' || !p) return;
    try { const n = await DESK.call('work_export', { from: a.from, to: a.to, job: a.job, path: p, vat: a.vat || null }); toast(`נשמרו ${n} רשומות`); await issued(a); } catch (e) { toast(wkErr(e), 6000); }
  };
}

/** in the panel of a job with an agreed price: the price against the hours, line by line (the owner's wish: only
    where it is looked for, and the calculation said in full) */
async function wkQuoteBox(job: number, side: HTMLElement): Promise<void> {
  if (!wkShowPay()) return;
  const q = await DESK.call('work_quote', { id: job });
  const at = $('#wjFixed', side)?.closest('.wkrow2');
  if (!q || !q.ms || !at || !side.isConnected) return;
  const diff = q.fixed - q.by_hour;
  at.insertAdjacentHTML('afterend', `<div class="wkacct wkquote">
      <div><span>המחיר שנקבע</span><b>${wkMoney(q.fixed, q.cur)}</b></div>
      <div><span>זמן העבודה עד עכשיו</span><b>${wkDur(q.ms)}</b></div>
      <div><span>יוצא לשעה (${wkMoney(q.fixed, q.cur)} חלקי ${wkDur(q.ms)})</span><b>${wkMoney(q.hour, q.cur)}</b></div>
      ${q.rate ? `<div><span>אותן שעות לפי ${wkMoney(q.rate, q.cur)} לשעה</span><b>${wkMoney(q.by_hour, q.cur)}</b></div>
      <div class="sum"><span>${diff >= 0 ? 'המחיר הקבוע גבוה ב־' : 'המחיר הקבוע נמוך ב־'}</span><b>${wkMoney(Math.abs(diff), q.cur)}</b></div>` : ''}
    </div>`);
}
