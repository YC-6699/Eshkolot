// The tool ניהול זמן (reader/src/87-work.ts, crates/okcore/src/work.rs): one tab with the clock, the journal of the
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
  const tasks = await api(request, 'work_tasks');
  for (const t of tasks.tasks) await api(request, 'work_task_del', { id: t.id });
  for (const l of tasks.lists) await api(request, 'work_list_del', { id: l.id });
  for (const r of await api(request, 'work_seders', { day: '2000-01-02' })) await api(request, 'work_seder_del', { id: r.seder.id });
  for (const r of await api(request, 'work_reports', {})) await api(request, 'work_report_del', { id: r.id });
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
  const client = await api(request, 'work_job_put', { id: 0, parent: 0, name: 'מכון התורה', details: '', color: '', rate: 80, unit: '', hidden: false, ord: 0, t: 0, kind: 0, rates: [], since: [], cur: '', round: 0, memo: '', vat: 0 });
  const book = await api(request, 'work_job_put', { id: 0, parent: client, name: 'שולחן ערוך', details: '', color: '#b2834b', unit: 'עמודים', hidden: false, ord: 0, t: 0, kind: 0, rates: [], since: [], cur: '', round: 0, memo: '', vat: 0 });
  const other = await api(request, 'work_job_put', { id: 0, parent: 0, name: 'כולל', details: '', color: '', unit: '', hidden: false, ord: 0, t: 0, kind: 0, rates: [], since: [], cur: '', round: 0, memo: '', vat: 0 });
  const now = new Date();
  const day = (d: number, h: number, m = 0) => new Date(now.getFullYear(), now.getMonth(), d, h, m).getTime();
  const today = now.getDate(), second = today > 1 ? today - 1 : today + 1;
  const off = -now.getTimezoneOffset();
  const rec = (job: number, start: number, end: number, note = '', out: number | null = null) =>
    api(request, 'work_rec_put', { id: 0, job, start, end, off, brk: 0, note, details: '', out, kind: 0, task: 0 });
  await rec(book, day(today, 6), day(today, 6) + 2 * H, 'הגהת סימן קנ"ח', 12);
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

/** the engine is slow with every search of the journal that has no words in it */
const slowDays = (page: Page) => page.route('**/api/work_days', async r => { if (!r.request().postDataJSON()?.q) await new Promise(done => setTimeout(done, 700)); await r.continue(); });
test('the journal: a slow answer to an older filter never replaces the newer one', async ({ page, request }) => {
  await seed(request);
  await start(page);
  await open(page, 'log');
  await expect(page.locator('.wksum span')).toHaveText('3 רשומות');
  await slowDays(page);
  await page.locator('#wkFJob').selectOption('0');
  await page.locator('#wkFJob').dispatchEvent('change');
  await page.locator('#wkFQ').fill('סימן קנח');
  await page.locator('#wkFQ').press('Enter');
  await page.waitForTimeout(1200);
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
});
test('the journal: words being typed while the list is drawn anew stay in the box, with the caret', async ({ page, request }) => {
  const { other } = await seed(request);
  await start(page);
  await open(page, 'log');
  await expect(page.locator('.wksum span')).toHaveText('3 רשומות');
  await slowDays(page);
  await page.locator('#wkFJob').selectOption(String(other));
  await page.locator('#wkFQ').fill('סימן');
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
  await expect(page.locator('#wkFQ')).toHaveValue('סימן');
  await expect(page.locator('#wkFQ')).toBeFocused();
  await page.locator('#wkFQ').press('Enter');
  await expect(page.locator('.wksum span')).toHaveText('0 רשומות');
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
  // by its output, not by its place: before six in the morning the seeded record of today is the later one
  await expect(page.locator('.wkrec .wkrout', { hasText: /^3 עמודים$/ })).toHaveCount(1);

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
  await expect(page.locator('.wkrec .wkrn small', { hasText: 'עריכה' })).toHaveCount(1);
  // the journal is filtered by kind, and the analysis sums the kinds apart
  await open(page, 'log');
  await page.locator('#wkFKind').selectOption({ label: 'עריכה' });
  await expect(page.locator('.wksum span')).toHaveText('1 רשומות');
  const at = new Date(); at.setHours(3, 0, 0, 0);
  await api(request, 'work_rec_put', { id: 0, job: client, start: at.getTime(), end: at.getTime() + H, off: -at.getTimezoneOffset(), brk: 0, note: '', details: '', out: null, kind: edit, task: 0 });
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
  await api(request, 'work_pay_put', { id: 0, job: client, day: '2026-01-05', amount: 100, note: 'מקדמה', out: false, how: '', receipt: '' });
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
  expect(await api(request, 'work_cash', { from: '2000-01-01', to: '2999-12-31' })).toEqual({ paid: 440, costs: 60, left: 380, other: [] });
  await shot(page, 'work-money2');
  // the report: asked for in the side panel, laid out for printing
  await row.locator('[data-a="report"]').click();
  await page.locator('#wrpBal').check();
  // the days asked for are the whole month: on its first day the records are of that day and of the next (`seed`),
  // and the days offered, the month up to today, hold only one of them
  const at = new Date(), monthEnd = new Date(at.getFullYear(), at.getMonth() + 1, 0);
  await page.locator('#wrpTo').fill(await page.evaluate(([y, m, d]) => wkDayText(wkIso(new Date(y, m, d))), [monthEnd.getFullYear(), monthEnd.getMonth(), monthEnd.getDate()] as const));
  await shot(page, 'work-report-ask');
  // the page is taken away when the printing ends: a copy of it is kept at that moment
  await page.evaluate(() => { window.print = () => { const c = document.createElement('div'); c.id = 'repCopy'; c.hidden = true; c.innerHTML = document.querySelector('#wrPrintBox')?.innerHTML ?? ''; document.body.appendChild(c); }; });
  await page.locator('#wrpPrint').click();
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.locator('#prGo').click();
  await expect(async () => { expect(await page.evaluate(() => PRINTW.last?.how ?? '')).toBe('print'); }).toPass();
  const rep = page.locator('#repCopy .wkrep');
  await expect(rep.locator('tr.ttl')).toContainText('מכון התורה');
  await expect(page.locator('#repCopy table.recs > tbody > tr.first')).toHaveCount(2);
  await expect(page.locator('#repCopy table.recs > tbody > tr.sum')).toContainText('5:30');
  await expect(page.locator('#repCopy table.recs > tbody > tr.sum')).toContainText('440');
  await expect(rep.locator('table.acct tr.sum')).toContainText('נותר לתשלום');
  await expect(rep.locator('table.pays tr')).toHaveCount(1);
  // VAT and signature lines: offered only once a rate is set, added under the sum, the choice kept for the client
  await expect(page.locator('#wrpVatL')).toBeHidden();
  await page.evaluate(() => { S.workVat = 18; save(); });
  await page.locator('#wrpJob').dispatchEvent('change');
  await expect(page.locator('#wrpVatL')).toBeVisible();
  await expect(page.locator('#wrpVat')).toBeChecked();
  await page.locator('#wrpSign').check();
  await page.evaluate(() => { document.querySelector('#repCopy')?.remove(); PRINTW.last = null; });
  await page.locator('#wrpPrint').click();
  await page.locator('.okdlg-ok').click();
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.locator('#prGo').click();
  await expect(async () => { expect(await page.evaluate(() => PRINTW.last?.how ?? '')).toBe('print'); }).toPass();
  await expect(rep.locator('tr.vat')).toContainText('79.20');
  await expect(rep.locator('tr.sum.tot')).toContainText('519.20');
  await expect(rep.locator('div.sign span')).toHaveCount(2);
  await page.locator('#wrpVat').uncheck();
  expect(await page.evaluate(() => Object.values(S.workVatOff ?? {}))).toEqual([true]);
  await shot(page, 'work-report-vat');
  // the client's account with VAT: chosen in the client's own panel, and then what is due and what is left count it
  await page.evaluate(() => { const j = WK.jobs.find(x => x.name === 'מכון התורה'); if (j) wkEditJob(j); });
  await expect(page.locator('#wjVat')).not.toBeChecked();
  await page.locator('#wjVat').check();
  await page.locator('#wjOk').click();
  await expect(async () => { expect((await api(request, 'work_money')).find(b => b.job === client)?.vatp).toBe(18); }).toPass();
  const acct = (await api(request, 'work_money')).find(b => b.job === client);
  expect(acct && Math.round((acct.owed - (acct.hourly + acct.fixed + acct.vat - acct.paid)) * 100)).toBe(0);
  expect(acct && Math.round(acct.vat * 100)).toBe(Math.round(((acct?.hourly ?? 0) + (acct?.fixed ?? 0)) * 18));
  await page.evaluate(() => workOpen('money'));
  await expect(page.locator(`.wkjob[data-client="${client}"]`)).toContainText('כולל מע"מ');
  await page.locator(`.wkjob[data-client="${client}"]`).click();
  await expect(page.locator('#wkSide .wkacct .vat')).toContainText('מע"מ 18%');
  await shot(page, 'work-account-vat');
  // for the preview: the report itself as a PDF file, long enough to run over several sheets
  if (process.env.OK_SHOTS) {
    const { book } = { book: (await api(request, 'work_jobs')).find(j => j.name === 'שולחן ערוך')?.id ?? 0 };
    const now = new Date(), off = -now.getTimezoneOffset();
    for (let d = 1; d <= 28; d++) for (const h of [8, 14]) {
      const t = new Date(now.getFullYear(), now.getMonth() - 1, d, h).getTime();
      await api(request, 'work_rec_put', { id: 0, job: book, start: t, end: t + 2 * H + d * 60000, off, brk: 0, note: h === 8 ? 'הגהת סימנים' : 'עריכת הערות ומראי מקומות', details: '', out: null, kind: 0, task: 0 });
    }
    await page.evaluate(async client => {
      const n = new Date(), iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = await wkReportHtml({ job: client, from: iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), to: iso(n), pay: true, balance: true, vat: 18, sign: true });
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
  const fixed = await api(request, 'work_job_put', { id: 0, parent: client, name: 'מפתח', details: '', color: '', fixed: 300, unit: '', hidden: false, ord: 0, t: 0, kind: 0, rates: [], since: [], cur: '', round: 0, memo: '', vat: 0 });
  const t0 = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 9).getTime();
  await api(request, 'work_rec_put', { id: 0, job: fixed, start: t0, end: t0 + 2 * H, off: -new Date().getTimezoneOffset(), brk: 0, note: '', details: '', out: null, kind: 0, task: 0 });
  await open(page, 'jobs');
  await page.locator(`.wkjob[data-job="${fixed}"] [data-a="edit"]`).click();
  await expect(page.locator('.wkquote')).toContainText('150');
  await expect(page.locator('.wkquote .sum')).toContainText('140');
  await shot(page, 'work-quote');
  // with the money hidden the section is not there
  await page.evaluate(() => { S.workMoney = false; save(); wkGo('today'); });
  await expect(page.locator('#toolSheet .mnsec[data-sec]')).toHaveCount(8);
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
  const job = await api(request, 'work_job_put', { id: 0, parent: 0, name: 'כתיבת מאמר', details: '', color: '', unit: 'מילים', hidden: false, ord: 0, t: 0, kind: 0, rates: [], since: [], cur: '', round: 0, memo: '', vat: 0 });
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

test('tasks: a line adds one, the circle and the star, a list of my own, היום שלי with its suggestions, and a task beside the list', async ({ page, request }) => {
  const { client, book } = await seed(request);
  await api(request, 'work_pay_put', { id: 0, job: client, day: '2026-01-05', amount: 100, note: '', out: false, how: '', receipt: '' });
  await start(page);
  await open(page, 'tasks');
  // the ready lists, and the one made by itself from the clients' accounts
  await expect(page.locator('.wktl')).toContainText(['היום שלי', 'חשוב', 'מתוכנן', 'הכול', 'משימות', 'חייבים לי']);
  await expect(page.locator('.wktl.sel')).toContainText('היום שלי');
  // the general list: two tasks by the line, the newest first
  await page.locator('.wktl[data-key="0"]').click();
  await expect(page.locator('.wktl[data-key="0"]')).toHaveClass(/sel/);
  for (const title of ['לשלוח הגהה', 'לבדוק את העימוד']) { await page.fill('#wktNew', title); await page.keyboard.press('Enter'); await expect(page.locator('#wktRows .wktrow b').first()).toHaveText(title); }
  await expect(page.locator('#wktNew')).toBeFocused();
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(2);
  // a list of the user's own, and a task in it
  await page.click('#wktNewList');
  await page.fill('.okdlg input', 'תורה דילי');
  await page.click('.okdlg .okdlg-ok');
  await expect(page.locator('.wktttl h3')).toHaveText('תורה דילי');
  await page.fill('#wktNew', 'לסכם את הסוגיה'); await page.keyboard.press('Enter');
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(1);
  // the task beside the list: a step, a day, a job, into היום שלי
  await page.locator('#wktRows .wktbody').click();
  await page.fill('#wktStepNew', 'לעבור על הראשונים'); await page.keyboard.press('Enter');
  await expect(page.locator('#wktSteps .wktstep')).toHaveCount(1);
  await page.fill('#wktDue', '1.1.2020');
  await page.selectOption('#wktJob', String(book));
  await page.click('#wktMine');
  await shot(page, 'tasks-edit');
  await page.click('#wktOk');
  const row = page.locator('#wktRows .wktrow');
  await expect(row.locator('small')).toContainText('שולחן ערוך');
  await expect(row.locator('small')).toContainText('0 מתוך 1');
  await expect(row.locator('.late')).toContainText('1.1.2020');
  // a day that is no day is refused, and nothing is saved
  await row.locator('.wktbody').click();
  await page.fill('#wktDue', 'מחר');
  await page.click('#wktOk');
  await expect(page.locator('#wkSide')).toBeVisible();
  await page.click('#wktNo');
  // the star, and the ready lists that follow
  await row.locator('.wktstar').click();
  await expect(page.locator('.wktl[data-key="star"] small')).toHaveText('1');
  await expect(page.locator('.wktl[data-key="plan"] small')).toHaveText('1');
  await expect(page.locator('.wktl[data-key="all"] small')).toHaveText('3');
  // היום שלי: the task put there, and the suggestions offer the others
  await page.locator('.wktl[data-key="myday"]').click();
  await expect(page.locator('.wktl[data-key="myday"]')).toHaveClass(/sel/);
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(1);
  await page.click('#wktSugg');
  await expect(page.locator('#wkSide .wktsr')).toHaveCount(2);
  await shot(page, 'tasks-suggest');
  await page.locator('#wkSide .wktsr', { hasText: 'לשלוח הגהה' }).locator('button').click();
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(2);
  await expect(page.locator('#wkSide .wktsr')).toHaveCount(1);
  await page.click('#wkSideX');
  // done: folded under the list, and back
  await page.locator('#wktRows .wktrow', { hasText: 'לשלוח הגהה' }).locator('.wktchk').click();
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(1);
  await expect(page.locator('#wktDoneB')).toContainText('1');
  await page.click('#wktDoneB');
  await expect(page.locator('.wktrow.done b')).toHaveText('לשלוח הגהה');
  await shot(page, 'tasks-myday');
  await page.locator('.wktrow.done .wktchk').click();
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(2);
  // who owes: the client, from the accounts
  await page.locator('.wktl[data-key="owed"]').click();
  await expect(page.locator('.wktl[data-key="owed"]')).toHaveClass(/sel/);
  await expect(page.locator('.wktrow.owed')).toContainText('מכון התורה');
  await shot(page, 'tasks-owed');
  await page.locator('.wktrow.owed').click();
  await expect(page.locator('.mnsec.sel')).toContainText('כספים');
  // a task is deleted and comes back; a list goes with its tasks and comes back
  await open(page, 'tasks');
  await page.locator('.wktl', { hasText: 'תורה דילי' }).click();
  await shot(page, 'tasks-list');
  await page.locator('#wktRows .wktbody').click();
  await page.click('#wktDel');
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(0);
  await page.click('#wkUndo button');
  await expect(page.locator('#wktRows .wktrow')).toHaveCount(1);
  await page.click('#wktDelL');
  await expect(page.locator('.wktl', { hasText: 'תורה דילי' })).toHaveCount(0);
  expect((await api(request, 'work_tasks')).tasks.length).toBe(2);
  await page.click('#wkUndo button');
  await expect(page.locator('.wktl', { hasText: 'תורה דילי' })).toHaveCount(1);
  // a task that repeats leaves its next one when done
  const id = (await api(request, 'work_task_put', { id: 0, list: 0, title: 'דוח שבועי', note: '', star: false, done: null, myday: '', due: '2020-01-05', rep: 'week', job: 0, steps: [], ord: 0, t: 0, est: 0, ms: 0 })).id;
  await page.locator('.wktl[data-key="0"]').click();
  await expect(page.locator('.wktl[data-key="0"]')).toHaveClass(/sel/);
  await page.locator('#wktRows .wktrow', { hasText: 'דוח שבועי' }).locator('.wktchk').click();
  // the row left in the list is the next one, not the one that was done
  await expect(page.locator('#wktRows .wktrow', { hasText: 'דוח שבועי' })).toHaveCount(1);
  await expect(page.locator('#wktRows .wktrow', { hasText: 'דוח שבועי' })).not.toHaveAttribute('data-id', String(id));
  const all = (await api(request, 'work_tasks')).tasks.filter(t => t.title === 'דוח שבועי');
  expect(all.map(t => [t.id === id, t.done != null, t.rep]).sort()).toEqual([[false, false, 'week'], [true, true, '']]);
  // the tool's name, and its tasks in the backups
  await expect(page.locator('#toolSheet .mnlogo b')).toHaveText('ניהול זמן');
  expect((await api(request, 'work_all')).tasks.length).toBeGreaterThan(3);
});

test('the day order: a seder with its hours and days, kept by a mark or by the clock, and היום shows the day', async ({ page, request }) => {
  const { book } = await seed(request);
  await start(page);
  await open(page, 'seder');
  await expect(page.locator('.mnempty')).toContainText('עוד לא נקבע סדר יום');
  await page.click('#wkFirstSeder');
  await page.fill('#wksName', 'סדר א');
  await page.fill('#wksFrom', '0');
  await page.fill('#wksTo', '2400');
  await page.click('#wksOk');
  await expect(page.locator('#wkSide')).toBeVisible();        // 24:00 is typed as no hour: refused
  await page.fill('#wksTo', '23:59');
  // every day of the week, so the test holds on any day
  for (const d of [5, 6]) await page.click(`.wksdb[data-d="${d}"]`);
  await page.click('#wksOk');
  const row = page.locator('.wksd', { hasText: 'סדר א' });
  await expect(row.locator('small')).toContainText('כל יום');
  await expect(row.locator('.wksdw i')).toHaveCount(7);
  await expect(row.locator('.wksds')).toHaveText('עכשיו');
  // marked kept, and the mark taken off
  await row.locator('[data-mark]').click();
  await expect(row.locator('.wksds')).toHaveText('התקיים');
  await expect(row.locator('.wksdw i').last()).toHaveClass(/k2/);
  await row.locator('[data-mark]').click();
  await expect(row.locator('.wksds')).toHaveText('עכשיו');
  // a seder of work: kept by the clock that ran on its job today (the seed's two hours)
  await api(request, 'work_seder_put', { id: 0, name: 'שעות עבודה', from: 14 * 60, to: 18 * 60, days: 127, job: book, ord: 0, t: 0, skip: 0, remind: false });
  await open(page, 'seder');
  const work = page.locator('.wksd', { hasText: 'שעות עבודה' });
  await expect(work.locator('.wksds')).toContainText('נרשמו 2:00');
  await expect(work.locator('small')).toContainText('שולחן ערוך');
  await shot(page, 'seder');
  // edited beside the list
  await work.locator('.wkjn').click();
  await expect(page.locator('#wksName')).toHaveValue('שעות עבודה');
  await shot(page, 'seder-edit');
  await page.click('#wksNo');
  // היום: the day's tasks and sedarim under the clock; a task is added and done there
  await open(page, 'today');
  await expect(page.locator('#wkMine .wkminecard')).toHaveCount(2);
  await page.fill('#wkMineNew', 'להתקשר למדפיס'); await page.keyboard.press('Enter');
  await expect(page.locator('#wkMine .wktrow b')).toHaveText('להתקשר למדפיס');
  await expect(page.locator('#wkMine .wksd')).toHaveCount(2);
  await shot(page, 'today-mine');
  // the clock starts on a seder's job from its row
  await page.locator('#wkMine .wksd', { hasText: 'שעות עבודה' }).locator('[data-run]').click();
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  expect((await api(request, 'work_now')).rec?.job).toBe(book);
  await api(request, 'work_stop', {});
  await page.locator('#wkMine .wktrow .wktchk').click();
  await expect(page.locator('#wkMine .wktrow')).toHaveCount(0);
  // deleted, and back
  await open(page, 'seder');
  await page.locator('.wksd', { hasText: 'סדר א' }).locator('.wkjn').click();
  await page.click('#wksDel');
  await expect(page.locator('.wksd')).toHaveCount(1);
  await page.click('#wkUndo button');
  await expect(page.locator('.wksd')).toHaveCount(2);
});

test('Esc in the tool\'s settings closes only the settings, and the month arrows point away from the month', async ({ page }) => {
  await start(page);
  await open(page, 'log');
  // the previous month is at the right (the page is right to left) with an arrow to the right, the next at the left
  const dir = async (id: string) => page.evaluate(i => {
    const b = document.querySelector('#' + i), t = document.querySelector('.wkmonth b');
    if (!b || !t) return '';
    const path = b.querySelector('svg')?.innerHTML ?? '';
    const tip = /m15 6-6 6 6 6/.test(path) ? 'left' : /m9 6 6 6-6 6/.test(path) ? 'right' : '?';
    return (b.getBoundingClientRect().left > t.getBoundingClientRect().left ? 'right' : 'left') + ':' + tip;
  }, id);
  expect(await dir('wkPrev')).toBe('right:right');
  expect(await dir('wkNext')).toBe('left:left');
  // the tool's settings come down over the tool; Esc takes them up and the tool is still there
  await page.locator('#mnSet').click();
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  await expect(page.locator('body')).toHaveClass(/tool-open/);
  await expect(page.locator('#toolSheet .wk')).toBeVisible();
  // and the next Esc closes the tool
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
});

test('a report issued is remembered: the same days again are warned of, and the report says whose it is and how a payment came', async ({ page, request }) => {
  const { client } = await seed(request);
  await start(page);
  await page.evaluate(() => { S.workBiz = 'מכון הדוגמה'; S.workBizLine = 'עריכה והגהה'; save(); });
  await open(page, 'money');
  const row = page.locator(`.wkmoney .wkjob[data-client="${client}"]`);
  // a payment with the way it came and its receipt
  await row.locator('[data-a="pay"]').click();
  await page.locator('#wpSum').fill('200');
  await page.selectOption('#wpHow', { label: 'העברה בנקאית' });
  await page.locator('#wpRec').fill('1042');
  await page.locator('#wpOk').click();
  await expect(page.locator('#wkSide')).toBeHidden();
  const pay = (await api(request, 'work_pays', { job: client }))[0];
  expect([pay?.how, pay?.receipt]).toEqual(['העברה בנקאית', '1042']);
  await row.click();
  await expect(page.locator('#wkSide .wkpay')).toContainText('1042');
  // the first report: no warning, and the head carries the business's name
  await page.locator('#wkaRep').click();
  await expect(page.locator('#wrpWarn')).toBeHidden();
  await page.evaluate(() => { window.print = () => { const c = document.createElement('div'); c.id = 'repCopy'; c.hidden = true; c.innerHTML = document.querySelector('#wrPrintBox')?.innerHTML ?? ''; document.body.appendChild(c); }; });
  await page.locator('#wrpPrint').click();
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.locator('#prGo').click();
  await expect(page.locator('#repCopy .wkrep .biz')).toContainText('מכון הדוגמה');
  await expect(page.locator('#repCopy .wkrep .biz')).toContainText('עריכה והגהה');
  // it was issued: the line under the days says so, and so does a question before the same days go out again
  await expect(page.locator('#wrpWarn')).toBeVisible();
  await expect(page.locator('#wrpWarn')).toContainText('כבר הופק');
  expect((await api(request, 'work_reports', { job: client })).length).toBe(1);
  await shot(page, 'report-warn');
  await page.locator('#wrpPrint').click();
  await expect(page.locator('.okdlg')).toContainText('להפיק בכל זאת');
  await shot(page, 'report-sure');
  await page.locator('.okdlg .okdlg-no').click();
  await expect(page.locator('.okdlg')).toHaveCount(0);
  expect((await api(request, 'work_reports', { job: client })).length).toBe(1);
  // the account lists the reports issued; the note of one is deleted and brought back
  await open(page, 'money');
  await row.click();
  await expect(page.locator('#wkSide .wkreps .wkpay')).toHaveCount(1);
  await shot(page, 'account-reports');
  await page.locator('#wkSide .wkreps .wkpay button').click();
  await expect(page.locator('#wkSide .wkreps')).toHaveCount(0);
  await page.locator('#wkUndo button').click();
  await expect.poll(async () => (await api(request, 'work_reports', { job: client })).length).toBe(1);
});

test('Hebrew months: the journal and the board go by the Hebrew month when the setting says so', async ({ page, request }) => {
  await seed(request);
  await start(page);
  await open(page, 'log');
  await expect(page.locator('.wkmonth b')).toHaveText(/\d{4}/);
  await page.evaluate(() => { S.workHeb = true; save(); workOpen('log'); });
  const now = new Date(), iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const h = await api(request, 'work_hmonth', { day: iso(now) });
  await expect(page.locator('.wkmonth b')).toHaveText(h.month.name);
  await expect(page.locator('.wkmonth b')).not.toHaveText(/\d/);
  await shot(page, 'log-heb');
  // the month before, and back
  await page.locator('#wkPrev').click();
  const before = await api(request, 'work_hmonth', { day: h.prev });
  await expect(page.locator('.wkmonth b')).toHaveText(before.month.name);
  await page.locator('#wkNext').click();
  await expect(page.locator('.wkmonth b')).toHaveText(h.month.name);
  // the board: a square for every day of the Hebrew month
  await open(page, 'board');
  const days = Math.round((Date.parse(h.month.to) - Date.parse(h.month.from)) / 86400000) + 1;
  await expect(page.locator('.wkboard .wkbc:not(.void)')).toHaveCount(days);
  await expect(page.locator('.wkboard .wkbc.today')).toHaveCount(1);
  await shot(page, 'board-heb');
  // the year of the charts is the Hebrew year, a bar a month
  expect(h.months.length === 12 || h.months.length === 13).toBe(true);
});

test('a task with its time: the expected time, the clock that ran on it, and the day order planned against what was done', async ({ page, request }) => {
  const { book } = await seed(request);
  const task = (await api(request, 'work_task_put', { id: 0, list: 0, title: 'הגהת הקונטרס', note: '', star: false, done: null, myday: '', due: '', rep: '', job: book, steps: [], ord: 0, t: 0, est: 60, ms: 0 })).id;
  const now = new Date(), t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 3).getTime();
  await api(request, 'work_rec_put', { id: 0, job: book, start: t0, end: t0 + 90 * 60000, off: -now.getTimezoneOffset(), brk: 0, note: '', details: '', out: null, kind: 0, task });
  await start(page);
  await open(page, 'tasks');
  await page.locator('.wktl[data-key="0"]').click();
  const row = page.locator('#wktRows .wktrow', { hasText: 'הגהת הקונטרס' });
  await expect(row.locator('small .late')).toContainText('1:30 מתוך 1:00');
  await row.locator('.wktbody').click();
  await expect(page.locator('#wktEst')).toHaveValue('1:00');
  await expect(page.locator('.wkttime')).toContainText('מעבר למשוער');
  await expect(page.locator('.wkttime')).toContainText('0:30');
  await shot(page, 'task-time');
  // a length that is no length is refused; a longer one is kept
  await page.fill('#wktEst', 'הרבה');
  await page.click('#wktOk');
  await expect(page.locator('#wkSide')).toBeVisible();
  await page.fill('#wktEst', '2:00');
  await page.click('#wktOk');
  await expect(row.locator('small')).toContainText('1:30 מתוך 2:00');
  await expect(row.locator('small .late')).toHaveCount(0);
  // the clock started from the task is tied to it
  await row.locator('.wktbody').click();
  await page.click('#wktRun');
  await expect.poll(async () => (await api(request, 'work_now')).rec?.task).toBe(task);
  await api(request, 'work_stop', {});
  // the day order: what was planned and what was done, one under the other; a seder's options are kept
  await api(request, 'work_seder_put', { id: 0, name: 'שעות עבודה', from: 2 * 60, to: 6 * 60, days: 127, job: book, ord: 0, t: 0, skip: 0, remind: false });
  await open(page, 'seder');
  await expect(page.locator('.wkstrip.plan i')).toHaveCount(1);
  await expect(page.locator('.wkstrip.act i').first()).toBeVisible();
  await expect(page.locator('#wkPlanSum')).toContainText(':');
  await shot(page, 'seder-plan');
  await page.locator('.wksd', { hasText: 'שעות עבודה' }).locator('.wkjn').click();
  await page.check('#wksEve'); await page.check('#wksMoed'); await page.check('#wksRemind');
  await shot(page, 'seder-options');
  await page.click('#wksOk');
  await expect.poll(async () => { const s = (await api(request, 'work_seders', { day: '2000-01-02' }))[0]?.seder; return [s?.skip, s?.remind]; }).toEqual([3, true]);
});

test('a focus session, a budget of hours that was passed, and a seder that begins: each a quiet card, once', async ({ page, request }) => {
  const { client, book } = await seed(request);
  await start(page);
  await page.evaluate(job => { S.workJob = job; S.workFocus = 45; save(); }, book);
  await open(page, 'today');
  // a session from a resting clock starts the clock with it, and its length is the setting's
  await expect(page.locator('#wkFocusB')).toHaveAttribute('title', /45 דקות/);
  await page.locator('#wkFocusB').click();
  await expect(page.locator('.wkclockcard.on')).toBeVisible();
  await expect(page.locator('#wkFocusLine')).toContainText('פרק מיקוד');
  await expect(page.locator('#wkFocusLeft')).toHaveText(/^4[45]:\d\d$/);
  await shot(page, 'focus');
  // its end: a card that offers the break
  await page.evaluate(() => wkFocusEnd());
  await expect(page.locator('#wkNudge')).toContainText('פרק המיקוד הסתיים: 45 דקות');
  await expect(page.locator('#wkFocusLine')).toHaveCount(0);
  await shot(page, 'focus-end');
  await page.locator('#wkNudge .pbtn.pri').click();
  await expect.poll(async () => (await api(request, 'work_now')).rec?.paused != null).toBe(true);
  // a session called off says nothing, and one does not outlive a pause
  await expect(page.locator('.wkstate')).toHaveText('בהפסקה');
  await expect(page.locator('#wkFocusB')).toHaveCount(0);
  await page.locator('#wkPauseB').click();
  await expect(page.locator('.wkstate')).toContainText('פועל מאז');
  await page.locator('#wkFocusB').click();
  await expect(page.locator('#wkFocusLine')).toBeVisible();
  await page.locator('#wkFocusB').click();
  await expect(page.locator('#wkFocusLine')).toHaveCount(0);
  await expect(page.locator('#wkNudge')).toHaveCount(0);
  // a budget of hours for the whole client, already passed by the seed's 5.5 hours: told once, and shown in היום
  const goal = await api(request, 'work_goal_put', { id: 0, per: 'total', job: client, mins: 5 * 60 });
  await page.evaluate(() => wkBudgetCheck());
  await expect(page.locator('#wkNudge')).toContainText('תקציב השעות של "מכון התורה" מוצה');
  await shot(page, 'budget');
  await page.locator('#wkNudge .wkib').click();
  await page.evaluate(() => wkBudgetCheck());
  await expect(page.locator('#wkNudge')).toHaveCount(0);
  expect(await page.evaluate(() => S.workOver)).toEqual([goal]);
  await open(page, 'today');
  await expect(page.locator('.wkgoalcard .wkgoal.over')).toContainText('חריגה של');
  await shot(page, 'budget-today');
  // raised above the time worked, it may be told again later
  await api(request, 'work_goal_put', { id: goal, per: 'total', job: client, mins: 100 * 60 });
  await page.evaluate(() => wkBudgetCheck());
  await expect.poll(() => page.evaluate(() => S.workOver)).toEqual([]);
  await api(request, 'work_stop', {});
  // a seder that begins now: its card offers the clock on its job; Shabbat and a late hour say nothing
  const sid = await api(request, 'work_seder_put', { id: 0, name: 'סדר ערב', from: 600, to: 660, days: 127, job: book, ord: 0, t: 0, skip: 0, remind: true });
  const tell = (more: Partial<Engine.WorkSederRow>, late = 0) => page.evaluate(async ([id, m, l]) => {
    await wkLoad();
    const r = (await DESK.call('work_seders', wkSederDay())).find(x => x.seder.id === id);
    if (!r) return;
    const d = new Date(), now = d.getHours() * 60 + d.getMinutes();
    wkSederTell({ ...r, quiet: false, eve: false, ...m, seder: { ...r.seder, from: now - l, to: now - l + 60 } });
  }, [sid, more, late] as const);
  await tell({ quiet: true });
  await tell({}, 30);
  await expect(page.locator('#wkNudge')).toHaveCount(0);
  await tell({});
  await expect(page.locator('#wkNudge')).toContainText('סדר ערב מתחיל עכשיו');
  await shot(page, 'seder-begins');
  await page.locator('#wkNudge .pbtn.pri').click();
  await expect.poll(async () => (await api(request, 'work_now')).rec?.job).toBe(book);
});

test('a pay that changes from a day, a client who pays in dollars with his time rounded, and a standing note beside the clock', async ({ page, request }) => {
  const { client, book, other } = await seed(request);
  await start(page);
  await open(page, 'jobs');
  // the pay typed is not the one of now: the panel asks from when it holds, and "from today" keeps the old hours
  await page.locator(`.wkjob[data-job="${client}"]`).click();
  await expect(page.locator('#wjRate')).toHaveValue('80');
  await expect(page.locator('#wjFromBox')).toBeHidden();
  await page.locator('#wjRate').fill('90');
  await expect(page.locator('#wjFromBox')).toBeVisible();
  await page.locator('#wjMemo').fill('לשלוח דוח בכל ראש חודש');
  await shot(page, 'more2-rate-from');
  await page.locator('#wjOk').click();
  await expect(page.locator(`.wkjob[data-job="${client}"]`)).toContainText('90 ₪ לשעה');
  const now = new Date(), iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const kept = (await api(request, 'work_jobs')).find(j => j.id === client);
  expect([kept?.rate, kept?.since, kept?.memo]).toEqual([80, [[iso, 90]], 'לשלוח דוח בכל ראש חודש']);
  // today's two hours earn 90 each; the other day's three and a half earn what its day had
  const earlier = now.getDate() > 1;
  const month = await api(request, 'work_days', { from: iso.slice(0, 8) + '01', to: iso.slice(0, 8) + '31' });
  expect(month.pay).toBe(2 * 90 + 3.5 * (earlier ? 80 : 90));
  // the panel again: the pay over time, each change with the way to take it back
  await page.locator(`.wkjob[data-job="${client}"]`).click();
  await expect(page.locator('#wjRate')).toHaveValue('90');
  await expect(page.locator('.wksince div')).toHaveCount(2);
  await shot(page, 'more2-rate-list');
  await page.locator('#wjNo').click();
  // the other client pays in dollars, a quarter of an hour at a time
  await page.locator(`.wkjob[data-job="${other}"]`).click();
  await page.locator('#wjCur').selectOption('$');
  await page.locator('#wjRound').selectOption('15');
  await page.locator('#wjRate').fill('40');
  await expect(page.locator('#wjFromBox')).toBeHidden();
  await shot(page, 'more2-client-cur');
  await page.locator('#wjOk').click();
  await expect(page.locator(`.wkjob[data-job="${other}"]`)).toContainText('40 $ לשעה');
  // his half hour is 20 dollars, and no sum adds them to the shekels
  await open(page, 'money');
  await expect(page.locator(`.wkmoney .wkjob[data-client="${other}"]`)).toContainText('20 $');
  await expect(page.locator(`.wkmoney .wkjob[data-client="${client}"]`)).toContainText('₪');
  await expect(page.locator('.wkbfacts .wkbf').first()).toContainText('+');
  await shot(page, 'more2-money-cur');
  const report = await page.evaluate(job => wkReportHtml({ job, from: '2000-01-01', to: '2999-12-31', pay: true, balance: true }), other);
  expect(report.html).toContain('מעוגל ל־15 הדקות הקרובות');
  expect(report.html).toContain('20 $');
  await open(page, 'log');
  await expect(page.locator('.wksum .pay')).toContainText('+ 20 $');
  // the standing note shows beside the clock for the client's job, and goes when another job is chosen
  await open(page, 'today');
  await page.locator('#wkJob').selectOption(String(book));
  await expect(page.locator('#wkMemoAt .wkmemo')).toContainText('לשלוח דוח בכל ראש חודש');
  await shot(page, 'more2-memo');
  await page.locator('#wkJob').selectOption(String(other));
  await expect(page.locator('#wkMemoAt .wkmemo')).toHaveCount(0);
});

test('the calendar shows the tasks of its day: those due that day, a circle that marks one done, a line that adds one', async ({ page, request }) => {
  await wipe(request);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = iso(new Date());
  const task = { id: 0, list: 0, title: '', note: '', star: false, done: null, myday: '', due: '', rep: '', job: 0, steps: [], ord: 0, t: 0, est: 0, ms: 0 };
  await api(request, 'work_task_put', { ...task, title: 'להחזיר הגהות לדפוס', due: today });
  await api(request, 'work_task_put', { ...task, title: 'משימה של היום שלי', myday: today });
  await api(request, 'work_task_put', { ...task, title: 'משימה של יום אחר', due: '2031-03-04' });
  await start(page);
  await page.evaluate(() => { S.cal = { israel: true }; save(); calOpen(); });
  const box = page.locator('#calRoot .cdmore').filter({ hasText: 'משימות' });
  await expect(box.locator('.wkcd')).toHaveCount(2);
  await expect(box).toContainText('להחזיר הגהות לדפוס');
  await expect(box).toContainText('משימה של היום שלי');
  await expect(box).not.toContainText('משימה של יום אחר');
  await box.scrollIntoViewIfNeeded();
  await shot(page, 'cal-tasks');
  // a task typed there is due that day
  await box.locator('.wkcdadd input').fill('לשלוח חשבון');
  await box.locator('.wkcdadd input').press('Enter');
  await expect(box.locator('.wkcd')).toHaveCount(3);
  await expect.poll(async () => (await api(request, 'work_tasks')).tasks.find(t => t.title === 'לשלוח חשבון')?.due).toBe(today);
  // the circle marks it done, and it goes under the ones that are not
  await box.locator('.wkcd', { hasText: 'להחזיר הגהות לדפוס' }).locator('.wktchk').click();
  await expect(box.locator('.wkcd.done')).toHaveCount(1);
  await expect(box.locator('.wkcd').last()).toContainText('להחזיר הגהות לדפוס');
  // the setting takes the part away, and brings it back
  await page.evaluate(() => { S.workCal = false; save(); calDayRedraw(); });
  await expect(page.locator('#calRoot .wkcd')).toHaveCount(0);
  await page.evaluate(() => { delete S.workCal; save(); calDayRedraw(); });
  await expect(box.locator('.wkcd')).toHaveCount(3);
  // a click on a task opens the tasks of ניהול זמן
  await box.locator('.wkcdt', { hasText: 'לשלוח חשבון' }).click();
  await expect(page.locator('#toolSheet .wktrow', { hasText: 'לשלוח חשבון' })).toBeVisible();
});

test('a key combination that another program holds is told of once, and always beside it in the settings', async ({ page }) => {
  await start(page);
  let taken = true; const asked: boolean[] = [];
  await page.exposeFunction('trayAsked', (again: boolean) => { asked.push(again); return taken; });
  await page.evaluate(`S.workTray = true; delete S.workKeyTold; DESK.T = { invoke: async (c, a) => c === 'work_tray' ? { hotkey_failed: await trayAsked(a.args.again) } : null };`);
  await page.evaluate('wkKeyLook()');
  await expect(page.locator('#toast')).toContainText('תפוס על ידי תוכנה אחרת');
  expect([asked[0], asked.at(-1)]).toEqual([true, false]);   // tried anew, and then the answer
  await page.evaluate("$('#toast').textContent = ''");
  await page.evaluate('wkKeyLook()');   // the next start: not told again
  await expect(page.locator('#toast')).not.toContainText('תפוס');
  await page.evaluate("openSettings(['tools', 'tool-work'])");
  const row = page.locator('.setrow', { hasText: 'קיצור מכל תוכנה' });
  await expect(row).toContainText('תפוס על ידי תוכנה אחרת');
  taken = false;   // the other program was closed, or another combination was chosen
  await row.locator('select').selectOption('Alt+F9');
  await expect(row).not.toContainText('תפוס');
});
