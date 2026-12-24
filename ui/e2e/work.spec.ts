// The tool ניהול זמן עבודה (reader/src/87-work.ts, crates/okcore/src/work.rs): one tab with the clock, the journal of the
// days, the jobs, the goals and the charts. The arithmetic is the engine's and tested there; here: what the tab shows and does.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const H = 3600000;

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  const r = await request.post('/api/' + cmd, { data: args ?? {} });
  return r.json();
}
// a picture is taken once the side panel has come in (it fades in for 150 ms)
const shot = async (page: Page, name: string) => { if (!process.env.OK_SHOTS) return; await page.waitForTimeout(260); await page.screenshot({ path: process.env.OK_SHOTS + '/' + name + '.png' }); };

/** nothing of the tool is left in the engine (its data are one for all the tests of the run) */
async function wipe(request: APIRequestContext) {
  await api(request, 'work_stop', {});
  const days = await api(request, 'work_days', { from: '2000-01-01', to: '2999-12-31' });
  for (const d of days.days) for (const r of d.recs) await api(request, 'work_rec_del', { id: r.id });
  for (const j of await api(request, 'work_jobs')) if (!j.gone && !j.parent) await api(request, 'work_job_del', { id: j.id });
  for (const out of [false, true]) for (const p of await api(request, 'work_pays', { out })) await api(request, 'work_pay_del', { id: p.id });
  for (const k of await api(request, 'work_kinds')) await api(request, 'work_kind_del', { id: k.id });
  for (const g of await api(request, 'work_goals', { day: '2000-01-01', week: '2000-01-01', month: '2000-01-01' })) await api(request, 'work_goal_del', { id: g.id });
}
test.beforeEach(async ({ request }) => wipe(request));
test.afterEach(async ({ request }) => wipe(request));

async function start(page: Page) {
  page.on('dialog', d => d.accept());
  await page.goto('/search.html');
  await page.evaluate(([pack]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-packs', JSON.stringify([pack]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [lib.openPack]);
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
}
/** a client with a job in it, a second client, and records on two days of this month */
async function seed(request: APIRequestContext) {
  const client = await api(request, 'work_job_put', { id: 0, parent: 0, name: 'מכון התורה', details: '', color: '', rate: 80, unit: '', hidden: false, ord: 0, t: 0, kind: 0, rates: [] });
  const book = await api(request, 'work_job_put', { id: 0, parent: client, name: 'שולחן ערוך', details: '', color: '#b2834b', unit: 'עמודים', hidden: false, ord: 0, t: 0, kind: 0, rates: [] });
  const other = await api(request, 'work_job_put', { id: 0, parent: 0, name: 'כולל', details: '', color: '', unit: '', hidden: false, ord: 0, t: 0, kind: 0, rates: [] });
  const now = new Date();
  const day = (d: number, h: number, m = 0) => new Date(now.getFullYear(), now.getMonth(), d, h, m).getTime();
  const today = now.getDate(), second = today > 1 ? today - 1 : today + 1;
  const off = -now.getTimezoneOffset();
  const rec = (job: number, start: number, end: number, note = '', out: number | null = null) =>
    api(request, 'work_rec_put', { id: 0, job, start, end, off, brk: 0, note, details: '', out, kind: 0 });
  await rec(book, day(today, 6), day(today, 6) + 2 * H, 'הגהת סימן קנ״ח', 12);
  await rec(other, day(today, 0, 5), day(today, 0, 35), 'סדר בוקר');
  await rec(book, day(second, 9), day(second, 9) + 3 * H + H / 2, 'עריכת הערות');
  return { client, book, other };
}
// the sheet has come down before anything is done on it (a picture taken while it slides shows half of it)
const open = async (page: Page, sec: string) => { await page.evaluate(s => workOpen(s), sec); await page.waitForTimeout(320); };

test('a sheet over the page, no tab; a first job, the clock starts, pauses and stops, and the record is there', async ({ page }) => {
  await start(page);
  await page.evaluate(() => TOOLS.list.find(t => t.id === 'work')?.open());
  // it comes down over the page as the settings do: no tab of its own, and its row of the menu closes it again
  await expect(page.locator('body')).toHaveClass(/tool-open/);
  await expect(page.locator('#toolSheet .wk')).toBeVisible();
  expect(await page.evaluate(() => (S.tabs ?? []).filter(t => t.params && t.params['work']).length)).toBe(0);
  await page.evaluate(() => TOOLS.list.find(t => t.id === 'work')?.open());
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
  await page.evaluate(() => workOpen('today'));
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
  await page.evaluate(() => workOpen('today'));
  // nothing yet: the page offers the first job
  await page.locator('#wkFirst').click();
  await page.locator('#wjName').fill('לקוח ראשון');
  await page.locator('#wjRate').fill('100');
  await page.locator('#wjOk').click();
  await expect(page.locator('#wkJob')).toHaveValue(/[1-9]/);
  await expect(page.locator('#wkClock')).toHaveText('0:00:00');
  await page.locator('#wkNote').fill('בדיקה ראשונה');
  await page.locator('#wkStartB').click();
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  await expect(page.locator('#wkClock')).not.toHaveText('0:00:00', { timeout: 5000 });
  // the top row says the clock runs, in every tab
  await expect(page.locator('#tbWork')).toBeVisible();
  await page.locator('#wkPauseB').click();
  await expect(page.locator('.wkclockcard.paused .wkstate')).toHaveText('בהפסקה');
  const frozen = await page.locator('#wkClock').textContent();
  await page.waitForTimeout(1300);
  await expect(page.locator('#wkClock')).toHaveText(frozen ?? '');
  await page.locator('#wkPauseB').click();
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  await page.locator('#wkStopB').click();
  await expect(page.locator('#wkStartB')).toBeVisible();
  await expect(page.locator('#tbWork')).toHaveText('ניהול זמן');
  await expect(page.locator('.wkrec')).toHaveCount(1);
  await expect(page.locator('.wkrec b').first()).toHaveText('בדיקה ראשונה');
  // no timer is left once no clock runs
  expect(await page.evaluate(() => [WK.tick, WK.beat])).toEqual([0, 0]);
});

test('the journal: days with their strips and sums, a filter, a search; a record is edited, deleted and brought back', async ({ page, request }) => {
  const { other } = await seed(request);
  await start(page);
  await open(page, 'log');
  await expect(page.locator('.wkday')).toHaveCount(2);
  await expect(page.locator('.wksum span')).toHaveText('3 רשומות');
  await expect(page.locator('.wksum b').first()).toHaveText('6:00');
  await expect(page.locator('.wksum b.pay')).toContainText('440');
  // every record has its place on the day's strip, in its job's colour
  const today = page.locator('.wkday', { hasText: 'סדר בוקר' });
  await expect(today.locator('.wkstrip i')).toHaveCount(2);
  expect(await today.locator('.wkstrip i').nth(1).evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(178, 131, 75)');
  await shot(page, 'work-log');
  await today.locator('.wkdh').click();
  await expect(today.locator('.wkrec')).toHaveCount(2);
  await expect(today.locator('.wkrec', { hasText: 'הגהת סימן' }).locator('.wkrout')).toHaveText('12 עמודים');
  // only one job's; and by words, without the marks
  await page.locator('#wkFJob').selectOption(String(other));
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
  await page.locator('#wkFJob').selectOption('0');
  await page.locator('#wkFQ').fill('סימן קנח');
  await page.locator('#wkFQ').press('Enter');
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
  // the record opens beside the list (its day stays open, as the user left it); its time follows what is typed
  await page.locator('.wkrec').click();
  await expect(page.locator('#wkSide')).toBeVisible();
  await expect(page.locator('#weSum')).toHaveText('2:00');
  await page.locator('#weTo').fill('9.30');
  await expect(page.locator('#weSum')).toHaveText('3:30');
  await page.locator('#weBrk').fill('30');
  await expect(page.locator('#weSum')).toHaveText('3:00');
  await page.waitForTimeout(250);
  await shot(page, 'work-edit');
  await page.locator('#weOk').click();
  await expect(page.locator('#wkSide')).toBeHidden();
  await expect(page.locator('.wksum b').first()).toHaveText('3:00');
  // Esc closes the panel; a deletion can be undone
  await page.locator('.wkrec').click();
  await page.locator('#weNote').press('Escape');
  await expect(page.locator('#wkSide')).toBeHidden();
  await page.locator('.wkrec').click();
  await page.locator('#weDel').click();
  await expect(page.locator('.mnempty')).toBeVisible();
  await page.locator('#wkUndo button').click();
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
});

test('the jobs tree, a goal with its bar, the chart, and the settings', async ({ page, request }) => {
  const { book } = await seed(request);
  await start(page);
  await open(page, 'jobs');
  await expect(page.locator('.wkjob')).toHaveCount(3);
  await expect(page.locator('.wkjob.d1 .wkjn b')).toHaveText('שולחן ערוך');
  // the client's time is its jobs' too; the output gives the pace
  await expect(page.locator('.wkjob.d0').first().locator('.wkjt')).toHaveText('5:30');
  await expect(page.locator('.wkjob.d1 .wkjo')).toContainText('12 עמודים');
  await shot(page, 'work-jobs');
  // an item inside the job; no fourth level is offered
  await page.locator('.wkjob.d1 [data-a="add"]').click();
  await expect(page.locator('#wjParent')).toHaveValue(String(book));
  await page.locator('#wjName').fill('חלק א');
  await page.locator('#wjOk').click();
  await expect(page.locator('.wkjob.d2')).toHaveCount(1);
  await expect(page.locator('.wkjob.d2 [data-a="add"]')).toHaveCount(0);
  // the clock from the list goes to the page of today, running on that job
  await page.locator('.wkjob.d2 [data-a="start"]').click();
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  expect(await page.locator('#wkJob option:checked').textContent()).toContain('חלק א');
  await shot(page, 'work-today');
  await page.locator('#wkStopB').click();
  await page.locator('.okdlg-in').fill('3');
  await page.locator('.okdlg-ok').click();
  await expect(page.locator('#wkStartB')).toBeVisible();
  await expect(page.locator('.wkrec .wkrout').first()).toHaveText('3 עמודים');

  await open(page, 'goals');
  await page.locator('#wgH').fill('4');
  await page.locator('#wgAdd').click();
  await expect(page.locator('.wkgrow .wkgl span')).toContainText('מתוך 4:00');
  expect(await page.locator('.wkgrow .wkbar i').evaluate(el => parseFloat((el as HTMLElement).style.width))).toBeGreaterThan(50);
  await page.locator('#wgPer').selectOption('total');
  await page.locator('#wgJob').selectOption(String(book));
  await page.locator('#wgH').fill('100');
  await page.locator('#wgAdd').click();
  await expect(page.locator('.wkgrow')).toHaveCount(2);
  await expect(page.locator('.wkgrow p')).toContainText('בקצב שהיה עד עכשיו');
  await shot(page, 'work-goals');

  await open(page, 'stats');
  await expect(page.locator('.wkchart')).toBeVisible();
  expect(await page.locator('.wkchart rect[fill]').count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator('.wklg')).toHaveCount(2);
  await shot(page, 'work-stats');
  await page.locator('.wkseg [data-p="1"]').click();
  await expect(page.locator('.wkchart .payb').first()).toBeAttached();
  await page.locator('.wkseg [data-y="1"]').click();
  await expect(page.locator('.wkchart text.ax').last()).toHaveText('12');

  // its settings are a page of the settings; without the pay, no sum of money is shown
  await page.evaluate(() => openSettings(['tools', 'tool-work']));
  await expect(page.locator('#settings, .setsheet, body.set-open').first()).toBeAttached();
  await page.evaluate(() => { S.workMoney = false; save(); setClose(); workOpen('log'); });
  await expect(page.locator('.wkday').first()).toBeVisible();
  await expect(page.locator('.wksum b.pay')).toHaveCount(0);
  // and the hours are a part of the backups
  const all = await api(request, 'work_all');
  expect(all.recs.length).toBe(4);
  expect(await page.evaluate(() => BK_EXTRA.some(p => p.id === 'work'))).toBe(true);
});

test('kinds of work: made in the jobs page, chosen beside the clock, with a pay of their own at a client, and summed apart', async ({ page, request }) => {
  const { client } = await seed(request);
  await start(page);
  await open(page, 'today');
  // with no kinds nothing of them is on the page
  await expect(page.locator('#wkKind')).toHaveCount(0);
  await open(page, 'jobs');
  for (const name of ['הגהה', 'עריכה']) {
    await page.locator('#wkNewKind').click();
    await page.locator('#wkdName').fill(name);
    await page.locator('#wkdOk').click();
    await expect(page.locator('.wkkind[data-kind]', { hasText: name })).toBeVisible();
  }
  const kinds = await api(request, 'work_kinds');
  const edit = kinds.find(k => k.name === 'עריכה')?.id ?? 0;
  // the client: proofreading is its usual kind, and editing earns 95 there
  await page.locator('.wkjob.d0').first().click();
  await page.locator('#wjKind').selectOption({ label: 'הגהה' });
  await page.locator(`[data-kr="${edit}"]`).fill('95');
  await page.waitForTimeout(400);
  await shot(page, 'work-kinds');
  await page.locator('#wjOk').click();
  await expect.poll(async () => (await api(request, 'work_jobs')).find(j => j.id === client)?.rates).toEqual([[edit, 95]]);
  // the clock offers the usual kind of the job chosen; another one is chosen and kept on the record
  await open(page, 'today');
  await page.locator('#wkJob').selectOption({ index: 2 });
  await expect(page.locator('#wkKind option:checked')).toHaveText('הגהה');
  await page.locator('#wkKind').selectOption({ label: 'עריכה' });
  await page.locator('#wkStartB').click();
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  expect((await api(request, 'work_now')).rec?.kind).toBe(edit);
  await page.locator('#wkStopB').click();
  await page.locator('.okdlg-ok').click();
  await expect(page.locator('#wkStartB')).toBeVisible();
  await expect(page.locator('.wkrec .wkrn small').first()).toContainText('עריכה');
  // the journal is filtered by kind, and the analysis sums the kinds apart
  await open(page, 'log');
  await page.locator('#wkFKind').selectOption({ label: 'עריכה' });
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
  const at = new Date(); at.setHours(3, 0, 0, 0);
  await api(request, 'work_rec_put', { id: 0, job: client, start: at.getTime(), end: at.getTime() + H, off: -at.getTimezoneOffset(), brk: 0, note: '', details: '', out: null, kind: edit });
  await open(page, 'stats');
  await shot(page, 'work-stats-kinds');
  await expect(page.locator('.wklegend').nth(1).locator('.wklg b')).toContainText(['בלי סוג', 'עריכה']);
});

test('a gap: away from the computer while the clock ran, the user is asked, and the stretch becomes a break', async ({ page, request }) => {
  const { book } = await seed(request);
  const now = Date.now();
  await api(request, 'work_start', { job: book, at: now - 3 * H, off: -new Date().getTimezoneOffset() });
  await start(page);
  await open(page, 'today');
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  await expect(page.locator('.wkgapdlg')).toHaveCount(0);
  // noted (by the icon beside the system's clock, or by the window's own watch): asked at the next look
  await api(request, 'work_gap', { from: now - 2 * H, to: now - H });
  await page.evaluate(() => wkSync());
  await expect(page.locator('.wkgap h3')).toHaveText('האם העבודה נמשכה?');
  await expect(page.locator('.wkgap p')).toContainText('1:00');
  await shot(page, 'work-gap');
  // closed with no answer: nothing changed, and the page of today still asks
  await page.keyboard.press('Escape');
  await expect(page.locator('.wkgapdlg')).toHaveCount(0);
  await expect(page.locator('#wkGapB')).toBeVisible();
  expect((await api(request, 'work_now')).gap).toBeTruthy();
  await expect(page.locator('#tbWork.ask')).toBeVisible();
  // "I did not work, and now we go on": an hour of break, the clock still runs
  await page.locator('#wkGapB').click();
  await page.locator('.wkgopt[data-how="break"]').click();
  await expect(page.locator('#wkGapB')).toHaveCount(0);
  const n = await api(request, 'work_now');
  expect([n.gap ?? null, n.rec?.brk, n.rec?.end ?? null]).toEqual([null, H, null]);
  await expect(page.locator('#wkClock')).toContainText('2:00');
});

test('money: what each client owes and paid, a payment made and taken back, and the report for a client', async ({ page, request }) => {
  const { client } = await seed(request);
  await api(request, 'work_pay_put', { id: 0, job: client, day: '2026-01-05', amount: 100, note: 'מקדמה', out: false });
  await start(page);
  await open(page, 'money');
  // 5.5 hours at 80 = 440, less the 100 paid
  const row = page.locator(`.wkmoney .wkjob[data-client="${client}"]`);
  await expect(row.locator('.wkmb b.owe')).toContainText('340');
  await expect(row).toContainText('440');
  await shot(page, 'work-money');
  // a payment from the row's button
  await row.locator('[data-a="pay"]').click();
  await page.locator('#wpSum').fill('340');
  await page.locator('#wpNote').fill('העברה בנקאית');
  await page.locator('#wpOk').click();
  await expect(row.locator('.wkmb b.even')).toBeVisible();
  // the account: how the sum is made, and the payments; one is deleted and brought back
  await row.click();
  await expect(page.locator('#wkSide .wkacct')).toContainText('440');
  await expect(page.locator('#wkSide .wkpay')).toHaveCount(2);
  await shot(page, 'work-account');
  await page.locator('#wkSide .wkpay', { hasText: 'מקדמה' }).click();
  await page.locator('#wpDel').click();
  await expect(row.locator('.wkmb b.owe')).toContainText('100');
  expect((await api(request, 'work_pays', { job: client })).length).toBe(1);
  await page.locator('.wkundo button, #wkUndo button').first().click();
  await expect(row.locator('.wkmb b.even')).toBeVisible();
  // an expense of the user's own: listed apart, in the year's sum, and in no client's account
  await page.locator('#wkNewCost').click();
  await page.locator('#wpSum').fill('60');
  await page.locator('#wpNote').fill('נייר להדפסות');
  await page.locator('#wpOk').click();
  await expect(page.locator('.wkcosts .wkcost')).toHaveCount(1);
  await expect(page.locator('.wkcosts .wkcost')).toContainText('נייר להדפסות');
  await expect(row.locator('.wkmb b.even')).toBeVisible();
  expect(await api(request, 'work_cash', { from: '2000-01-01', to: '2999-12-31' })).toEqual({ paid: 440, costs: 60, left: 380 });
  await shot(page, 'work-money2');
  // the report: asked for in the side panel, laid out for printing
  await row.locator('[data-a="report"]').click();
  await page.locator('#wrpBal').check();
  await shot(page, 'work-report-ask');
  // the page is taken away when the printing ends: a copy of it is kept at that moment
  await page.evaluate(() => { window.print = () => { const c = document.createElement('div'); c.id = 'repCopy'; c.hidden = true; c.innerHTML = document.querySelector('#wrPrintBox')?.innerHTML ?? ''; document.body.appendChild(c); }; });
  await page.locator('#wrpPrint').click();
  await expect(async () => { expect(await page.evaluate(() => WRPRINT.last?.how ?? '')).toBe('print'); }).toPass();
  const rep = page.locator('#repCopy .wkrep');
  await expect(rep.locator('tr.ttl')).toContainText('מכון התורה');
  await expect(rep.locator('tbody tr.first')).toHaveCount(2);
  await expect(rep.locator('table.recs > tbody > tr.sum')).toContainText('5:30');
  await expect(rep.locator('table.recs > tbody > tr.sum')).toContainText('440');
  await expect(rep.locator('table.acct tr.sum')).toContainText('נותר לתשלום');
  await expect(rep.locator('table.pays tr')).toHaveCount(1);
  // for the preview: the report itself as a PDF file, long enough to run over several sheets
  if (process.env.OK_SHOTS) {
    const { book } = { book: (await api(request, 'work_jobs')).find(j => j.name === 'שולחן ערוך')?.id ?? 0 };
    const now = new Date(), off = -now.getTimezoneOffset();
    for (let d = 1; d <= 28; d++) for (const h of [8, 14]) {
      const t = new Date(now.getFullYear(), now.getMonth() - 1, d, h).getTime();
      await api(request, 'work_rec_put', { id: 0, job: book, start: t, end: t + 2 * H + d * 60000, off, brk: 0, note: h === 8 ? 'הגהת סימנים' : 'עריכת הערות ומראי מקומות', details: '', out: null, kind: 0 });
    }
    await page.evaluate(async client => {
      const n = new Date(), iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = await wkReportHtml({ job: client, from: iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), to: iso(n), pay: true, balance: true });
      const box = document.createElement('div');
      box.id = 'wrPrintBox'; box.className = 'wpg';
      box.innerHTML = `<style>${r.css}\n@page{size:210mm 297mm;margin:0}</style>${r.html}`;
      document.body.appendChild(box);
      document.body.classList.add('wrprinting');
    }, client);
    await page.pdf({ path: process.env.OK_SHOTS + '/work-report.pdf', preferCSSPageSize: true, printBackground: true });
    await page.evaluate(() => { document.querySelector('#wrPrintBox')?.remove(); document.body.classList.remove('wrprinting'); });
  }
  // a job with an agreed price shows, in its panel, the price against its hours
  const fixed = await api(request, 'work_job_put', { id: 0, parent: client, name: 'מפתח', details: '', color: '', fixed: 300, unit: '', hidden: false, ord: 0, t: 0, kind: 0, rates: [] });
  const t0 = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 9).getTime();
  await api(request, 'work_rec_put', { id: 0, job: fixed, start: t0, end: t0 + 2 * H, off: -new Date().getTimezoneOffset(), brk: 0, note: '', details: '', out: null, kind: 0 });
  await open(page, 'jobs');
  await page.locator(`.wkjob[data-job="${fixed}"] [data-a="edit"]`).click();
  await expect(page.locator('.wkquote')).toContainText('150');
  await expect(page.locator('.wkquote .sum')).toContainText('140');
  await shot(page, 'work-quote');
  // with the money hidden the section is not there
  await page.evaluate(() => { S.workMoney = false; save(); wkGo('today'); });
  await expect(page.locator('#toolSheet .mnsec[data-sec]')).toHaveCount(6);
});

test('the month board: a square a day with its Hebrew day and work, the forecast, and a day opens in the journal', async ({ page, request }) => {
  await seed(request);
  await api(request, 'work_goal_put', { id: 0, per: 'month', job: 0, mins: 80 * 60 });
  await start(page);
  await open(page, 'board');
  const now = new Date(), last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  await expect(page.locator('.wkboard .wkbc:not(.void)')).toHaveCount(last);
  await expect(page.locator('.wkboard .wkbc.today')).toHaveCount(1);
  await expect(page.locator('.wkboard .wkbc.has')).toHaveCount(2);
  await expect(page.locator('.wkboard .wkbc.today .wkbt')).toHaveText('2:30');
  // every Shabbat of the month is a day of rest of its own kind
  const sat = Array.from({ length: last }, (_, i) => new Date(now.getFullYear(), now.getMonth(), i + 1).getDay()).filter(d => d === 6).length;
  expect(await page.locator('.wkboard .wkbc.yt').count()).toBeGreaterThanOrEqual(sat);
  await expect(page.locator('.wkbfacts')).toContainText('היעד החודשי');
  await expect(page.locator('.wkbfacts')).toContainText('80:00');
  await shot(page, 'work-board');
  await page.locator('.wkboard .wkbc.today').click();
  await expect(page.locator('#toolSheet .mnsec.sel')).toHaveText('יומן');
  await expect(page.locator('.wkday.open')).toHaveCount(1);
});

test('the quiet offers: the clock is offered while writing, and a long stretch is told once', async ({ page, request }) => {
  const { book } = await seed(request);
  await start(page);
  await page.evaluate(job => { S.workJob = job; save(); }, book);
  // writing with the clock at rest: one card, which starts the clock on the job used last
  await page.evaluate(() => wkWriting());
  await expect(page.locator('#wkNudge')).toContainText('שעון העבודה לא פועל');
  await page.evaluate(() => wkWriting());
  await expect(page.locator('#wkNudge')).toHaveCount(1);
  await page.locator('#wkNudge .pbtn.pri').click();
  await expect(page.locator('#wkNudge')).toHaveCount(0);
  await expect.poll(async () => (await api(request, 'work_now')).rec?.job).toBe(book);
  // with the clock running nothing is offered, and "not again" is kept
  await page.evaluate(() => { WKN.offered = 0; wkWriting(); });
  await page.waitForTimeout(300);
  await expect(page.locator('#wkNudge')).toHaveCount(0);
  // a long stretch: told once, and a break is one click
  await page.evaluate(() => { S.workLong = 45; save(); WKN.since = Date.now() - 50 * 60000; wkLongCheck(); wkLongCheck(); });
  await expect(page.locator('#wkNudge')).toContainText('בלי הפסקה');
  await shot(page, 'work-nudge');
  await page.locator('#wkNudge .pbtn.pri').click();
  await expect.poll(async () => (await api(request, 'work_now')).rec?.paused ?? null).not.toBeNull();
});

test('a job counted in words: the words written in the program since the clock began are offered as its output', async ({ page, request }) => {
  await seed(request);
  const job = await api(request, 'work_job_put', { id: 0, parent: 0, name: 'כתיבת מאמר', details: '', color: '', unit: 'מילים', hidden: false, ord: 0, t: 0, kind: 0, rates: [] });
  await start(page);
  await page.evaluate(async id => { await wkLoad(); await wkStart(id); }, job);
  const para = (text: string) => ({ type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main' }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }] });
  await api(request, 'mine_doc_put', { kind: 'notebook', title: 'מאמר', body: JSON.stringify(para('אחת שתים שלוש ארבע חמש שש שבע')) });
  await page.evaluate(() => { void wkStop(); });
  await expect(page.locator('.okdlg')).toContainText('נספרו');
  const offered = Number(await page.locator('.okdlg-in').inputValue());
  expect(offered).toBeGreaterThan(0);
  await page.locator('.okdlg-ok').click();
  await expect.poll(async () => (await api(request, 'work_now')).rec ?? null).toBeNull();
});

test('the sheet belongs to its own button: ספרייה rests unpressed while a sheet or the settings are down, and is pressed again after', async ({ page, request }) => {
  await seed(request);
  await start(page);
  const lib = page.locator('#tbLib');
  if (!(await lib.evaluate(el => el.classList.contains('on')))) await lib.click();
  const look = () => page.evaluate(() => {
    const strip = (id: string) => { const c = getComputedStyle(need(document.querySelector(id), id), '::before'); return c.content !== 'none' && c.display !== 'none'; };
    return { lib: strip('#tbLib'), tools: strip('#tbTools'), work: strip('#tbWork'), set: strip('#tbSet'), bg: getComputedStyle(need(document.querySelector('#tbLib'), 'lib')).backgroundColor };
  });
  const before = await look();
  expect(before.lib).toBe(true);
  await page.evaluate(() => workOpen('today'));
  await expect(page.locator('body')).toHaveClass(/tool-open/);
  const during = await look();
  expect(during.lib).toBe(false);
  expect(during.work).toBe(true);
  expect(during.tools).toBe(false);
  expect(during.bg).toBe('rgba(0, 0, 0, 0)');
  await shot(page, 'work-top');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
  expect(await look()).toEqual(before);
  await page.evaluate(() => openSettings());
  await expect(page.locator('body')).toHaveClass(/set-open/);
  const set = await look();
  expect(set.lib).toBe(false);
  expect(set.set).toBe(true);
  await shot(page, 'work-top-set');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  expect(await look()).toEqual(before);
});

test('a tool pinned to the top row has its button there always, and its sheet comes out of it', async ({ page, request }) => {
  await seed(request);
  await start(page);
  await page.evaluate(() => { toolsPinSet('calc', true); });
  const chip = page.locator('#tbWork');
  await expect(chip).toHaveText('ניהול זמן');
  await expect(page.locator('#top .tbpin[data-tool="calc"]')).toHaveCount(1);
  expect(await page.evaluate(() => S.toolsPin)).toEqual(['work', 'calc']);
  await chip.click();
  await expect(page.locator('body')).toHaveClass(/tool-open/);
  await expect(chip).toHaveClass(/sheet/);
  const strip = (id: string) => page.evaluate(i => { const c = getComputedStyle(need(document.querySelector(i), i), '::before'); return c.content !== 'none' && c.display !== 'none'; }, id);
  expect(await strip('#tbWork')).toBe(true);
  expect(await strip('#tbTools')).toBe(false);
  await shot(page, 'work-pin');
  await page.keyboard.press('Escape');
  await expect(chip).not.toHaveClass(/sheet/);
  // the settings have a switch for each tool
  await page.evaluate(() => openSettings('tools'));
  const pin = page.locator('#okSet .setpin[data-pin="calc"]');
  await expect(pin).toHaveClass(/on/);
  await pin.click();
  await expect(page.locator('#okSet .setpin[data-pin="calc"]')).not.toHaveClass(/on/);
  await expect(page.locator('#top .tbpin[data-tool="calc"]')).toHaveCount(0);
  await page.locator('#okSet .setpin[data-pin="calc"]').click();
  await expect(page.locator('#top .tbpin[data-tool="calc"]')).toHaveCount(1);
  await shot(page, 'work-pin-set');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { toolsPinSet('work', false); toolsPinSet('calc', false); });
  await expect(chip).toHaveCount(0);
  await expect(page.locator('#top .tbpin')).toHaveCount(0);
});
