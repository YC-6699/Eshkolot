// The calendar's printing and the reminders before the user's own days (reader/src/73-cal-print.ts, 73-cal-alerts.ts;
// the engine's hcal/alerts.rs holds what is told and when): the sheet as it is laid out, and what the settings keep.
import { test, expect, type Page } from '@playwright/test';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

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
/** the sheet is taken away when the printing ends: a copy of it is kept at that moment */
const keepPrint = (page: Page) => page.evaluate(() => {
  window.print = () => { document.querySelector('#prCopy')?.remove(); const c = document.createElement('div'); c.id = 'prCopy'; c.hidden = true; c.innerHTML = document.querySelector('#wrPrintBox')?.innerHTML ?? ''; document.body.appendChild(c); };
});
/** for the preview: the sheet made last as a PDF file */
async function pdf(page: Page, name: string) {
  if (!process.env.OK_SHOTS) return;
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.id = 'wrPrintBox'; box.className = 'wpg';
    box.innerHTML = document.querySelector('#prCopy')?.innerHTML ?? '';
    document.body.appendChild(box);
    document.body.classList.add('wrprinting');
  });
  await page.pdf({ path: `${process.env.OK_SHOTS}/${name}.pdf`, preferCSSPageSize: true, printBackground: true });
  await page.evaluate(() => { document.querySelector('#wrPrintBox')?.remove(); document.body.classList.remove('wrprinting'); });
}

test('the month shown is printed as one sheet of squares, with the days of the user and the times of Shabbat', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    S.cal = { israel: true, place: { name: 'ירושלים', lat: 31.778, lon: 35.235, elev: 754, tz: 'Asia/Jerusalem' } };
    // Tevet 5787: the yahrzeit on the 10th, a day with a fast too
    S.calEvents = [{ id: 'e1', kind: 'yahrzeit', name: 'סבא יעקב בן אברהם זכרונו לברכה', cal: 'h', y: 5750, m: 10, d: 10 }];
    save();
    calOpen('2026-12-28');
  });
  await expect(page.locator('#calRoot .calgrid')).toBeVisible();
  await keepPrint(page);
  await page.locator('#calPrint').click();
  const dlg = page.locator('#printWin');
  await expect(dlg.locator('#prR-what option:checked')).toHaveText('החודש העברי שמוצג');
  await expect(dlg.locator('#prR-land option:checked')).toHaveText('לרוחב');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.locator('#prGo').click();
  await expect(async () => { expect(await page.evaluate(() => PRINTW.last)).toMatchObject({ how: 'print', pages: 1, w: 297, h: 210 }); }).toPass();
  await expect(dlg).toHaveCount(0);
  const sheet = page.locator('#prCopy .calpr');
  await expect(sheet.locator('h1')).toHaveText('טבת תשפ"ז');
  await expect(sheet.locator('header span')).toContainText('דצמבר 2026–ינואר 2027');
  // whole weeks, the days of the months around greyed and empty
  const squares = await sheet.locator('.pd').count();
  expect(squares % 7).toBe(0);
  await expect(sheet.locator('.pd:not(.out)')).toHaveCount(29);
  expect(await sheet.locator('.pd.out div:not(.n)').count()).toBe(0);
  await expect(sheet.locator('.pd .ev')).toContainText('סבא יעקב');
  await expect(sheet.locator('.pd .fast')).toContainText('עשרה בטבת');
  // every Shabbat has its candles the day before and its end
  expect(await sheet.locator('.pd .zt').count()).toBeGreaterThanOrEqual(8);
  await expect(sheet.locator('.pd.shab .zt').first()).toContainText(/\d{1,2}:\d{2}/);
  await pdf(page, 'cal-month-wide');
  // nothing of a square runs out of it, however long the day's own name
  await page.evaluate(() => { const b = document.createElement('div'); b.id = 'wrPrintBox'; b.className = 'wpg'; b.innerHTML = document.querySelector('#prCopy')?.innerHTML ?? ''; document.body.appendChild(b); document.body.classList.add('wrprinting'); });
  expect(await page.evaluate(() => {
    const pg = document.querySelector('#wrPrintBox .wpg-page');
    if (!(pg instanceof HTMLElement)) return 'no page';
    const grid = pg.querySelector('.pm');
    if (!grid) return 'no grid';
    const g = grid.getBoundingClientRect(), p = pg.getBoundingClientRect();
    if (g.bottom > p.bottom + 1 || g.left < p.left - 1 || g.right > p.right + 1) return 'the grid runs out of the page';
    const hs = [...grid.querySelectorAll('.pd')].map(x => Math.round(x.getBoundingClientRect().height));
    return Math.max(...hs) - Math.min(...hs) > 2 ? 'rows of different heights' : 'ok';
  })).toBe('ok');
  await page.evaluate(() => { document.querySelector('#wrPrintBox')?.remove(); document.body.classList.remove('wrprinting'); });

  // upright, without the user's days and the times; the civil month
  await page.locator('#calViews [data-v="gm"]').click();
  await page.locator('#calPrint').click();
  await expect(dlg.locator('#prR-what option:checked')).toHaveText('החודש הלועזי שמוצג');
  await dlg.locator('#prR-land').selectOption('');
  await dlg.locator('#prR-mine').uncheck();
  await dlg.locator('#prR-times').uncheck();
  await expect.poll(() => page.evaluate(() => PRINTW.busy)).toBe(false);
  await page.locator('#prGo').click();
  await expect(async () => { expect(await page.evaluate(() => PRINTW.last)).toMatchObject({ pages: 1, w: 210, h: 297 }); }).toPass();
  await expect(sheet.locator('h1')).toHaveText('דצמבר 2026');
  await expect(sheet.locator('.pd:not(.out)')).toHaveCount(31);
  await expect(sheet.locator('.pd .ev')).toHaveCount(0);
  await expect(sheet.locator('.pd .zt')).toHaveCount(0);
  await pdf(page, 'cal-month-tall');
});

test('the year is printed on one sheet, a small month each', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    S.cal = { israel: true };
    S.calEvents = [{ id: 'e1', kind: 'birthday', name: 'דוד', cal: 'h', y: 5760, m: 9, d: 3 }];
    save();
    calOpen('2026-12-28');
  });
  await page.locator('#calViews [data-v="year"]').click();
  await keepPrint(page);
  await page.locator('#calPrint').click();
  const dlg = page.locator('#printWin');
  await expect(dlg.locator('#prR-what option:checked')).toHaveText('השנה כולה בדף אחד');
  // the times belong to a month's sheet
  await expect(dlg.locator('#prR-times')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.locator('#prGo').click();
  const sheet = page.locator('#prCopy .calpr');
  await expect(sheet.locator('h1')).toContainText('תשפ"ז');
  await expect(sheet.locator('.py section')).toHaveCount(13);
  await expect(sheet.locator('.py section').first().locator('h4')).toContainText('תשרי');
  await expect(sheet.locator('.py .g span.ev')).toHaveCount(1);
  expect(await sheet.locator('.py .g span.yt').count()).toBeGreaterThanOrEqual(7);
  await pdf(page, 'cal-year');
});

test('a reminder some days before a day of the user: for all of them in the settings, and for one day in its own window', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { S.cal = { israel: true }; S.calEvents = []; save(); openSettings(['tools', 'tool-cal']); });
  const all = page.locator('#calDayAl');
  await expect(all).toHaveValue('');
  await all.selectOption('3');
  expect(await page.evaluate(() => S.cal?.dayAlert)).toBe(3);
  expect(await page.evaluate(() => calDayAlert())).toBe(3);
  await all.selectOption('');
  expect(await page.evaluate(() => S.cal?.dayAlert)).toBeUndefined();
  await page.keyboard.press('Escape');
  // a day of its own
  await page.evaluate(() => calOpen('2026-12-28'));
  await page.locator('#calMine').click();
  await page.locator('#myAdd').click();
  await page.locator('#evN').fill('אבא');
  await page.locator('#evR').selectOption('7');
  await page.locator('#evOk').click();
  await expect(async () => { expect(await page.evaluate(() => (S.calEvents ?? []).map(e => [e.name, e.remind]))).toEqual([['אבא', 7]]); }).toPass();
});
