// The tool חשבון ושיעורים: one tab (never a window over the page) with dates, years, gematria and the measures.
// Every number comes from the engine (crates/okcore/src/calc.rs); here: what the tab shows of it.
import { test, expect } from '@playwright/test';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';

async function ready(page) {
  const answers = [lib.lib, lib.second];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  // the welcome screen, so the library is this one and never what a test before left in the engine
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.waitForFunction(() => (document.querySelector('#welcome h1') && document.querySelector('#welcome').offsetParent) || (typeof LIB !== 'undefined' && LIB.ready && LIB.files.length > 0), null, { timeout: 30000 });
  if (await page.locator('#welcome h1').isVisible()) {
    for (let i = 0; i < 2; i++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}
const FIRST = { h: 'תשרי', g: 'ינואר', p: 'פרוורדין' };
async function pickCal(x, cal){ await x.locator('.cxcal').selectOption(cal); await expect(x.locator('.cxm option').first()).toHaveText(FIRST[cal]); }
const shot = async (page, name) => { if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/' + name + '.png' }); };

test.describe.configure({ mode: 'serial' });

test('one tab, opened again goes to it; dates: a day in all the calendars, between two days, a day plus years', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => TOOLS.list.find(t => t.id === 'calc').open());
  await expect(page.locator('.cx .cxsec.sel')).toHaveText('תאריכים');
  const tabs = await page.evaluate(() => S.tabs.filter(t => t.params && t.params.calc).length);
  expect(tabs).toBe(1);
  await expect(page.locator('#tabs')).toContainText('חשבון ושיעורים');
  // 1 Tishrei 5787 = 12 September 2026, a Saturday
  const p = page.locator('#cxP1');
  await pickCal(p, 'h');
  await p.locator('.cxy').fill('ה\'תשפ"ז');
  await expect(p.locator('.cxm option').first()).toHaveText('תשרי');
  await p.locator('.cxm').selectOption('7');
  await p.locator('.cxd').selectOption('1');
  await expect(page.locator('#cxR1')).toContainText('12 בספטמבר 2026');
  await expect(page.locator('#cxR1 .cxdow')).toHaveText('שבת');
  await expect(page.locator('#cxR1')).toContainText('שנה מעוברת, 385 ימים');
  // the Gregorian calendar, after sunset: the Hebrew day is the next
  await pickCal(p, 'g');
  await p.locator('.cxy').fill('2026'); await p.locator('.cxm').selectOption('12'); await p.locator('.cxd').selectOption('15');
  await expect(page.locator('#cxR1')).toContainText('ה\' טבת ה\'תשפ"ז');
  await page.locator('#cxEve').check();
  await expect(page.locator('#cxR1')).toContainText('ו\' טבת ה\'תשפ"ז');
  await expect(page.locator('#cxR1')).toContainText('15 בדצמבר 2026');
  await expect(page.locator('#cxR1 .cxdow')).toHaveText('יום שלישי בערב, ליל יום רביעי');
  await page.locator('#cxEve').uncheck();
  // more calendars, as fourmilab's converter shows them (a user's request): folded, and opened stays open
  await page.locator('#cxR1 .cxmore summary').click();
  await expect(page.locator('#cxR1 .cxmore')).toContainText('24 באאד\'ר 1405');
  await expect(page.locator('#cxR1 .cxmore')).toContainText('2026-W51-2');
  await expect(page.locator('#cxR1 .cxmore')).toContainText('2461390');
  await expect.poll(() => page.evaluate(() => S.calcMore)).toBe(true); // the toggle event comes a moment after the click
  // a Persian day in, the same day out: 1 Farvardin 1403 = 20 March 2024
  await pickCal(p, 'p');
  await p.locator('.cxy').fill('1403'); await p.locator('.cxm').selectOption('1'); await p.locator('.cxd').selectOption('1');
  await expect(page.locator('#cxR1')).toContainText('20 במרץ 2024');
  await expect(page.locator('#cxR1 .cxmore')).toHaveAttribute('open', '');
  await pickCal(p, 'g');
  await p.locator('.cxy').fill('2026'); await p.locator('.cxm').selectOption('12'); await p.locator('.cxd').selectOption('15');
  await page.locator('#cxEve').check();
  await shot(page, 'calc-dates');
  // between two days, and adding
  const a = page.locator('#cxPa'), b = page.locator('#cxPb');
  for (const [x, y, m, d] of [[a, '2000', '1', '1'], [b, '2026', '12', '15']]) { await pickCal(x, 'g'); await x.locator('.cxy').fill(y); await x.locator('.cxm').selectOption(m); await x.locator('.cxd').selectOption(d); }
  await expect(page.locator('#cxR2')).toContainText('26 שנים, 11 חודשים, 14 ימים');
  // opened again from the menu: the same tab
  await page.evaluate(() => openInNewTab({}));
  await page.evaluate(() => calcOpen());
  expect(await page.evaluate(() => S.tabs.filter(t => t.params && t.params.calc).length)).toBe(1);
  await expect(page.locator('.cx')).toBeVisible();
});

test('years in every count; gematria by the methods, a sum in letters, and the same value in the Torah', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => calcOpen('years'));
  await page.locator('#cxYe').selectOption('churban2');
  await page.locator('#cxYn').fill('1957');
  await expect(page.locator('#cxYr .cxbig')).toContainText('ה\'תשפ"ה');
  await expect(page.locator('#cxYr')).toContainText('2024/2025');
  await shot(page, 'calc-years');
  await page.locator('.cxsec[data-sec="gem"]').click();
  await page.locator('#cxGt').fill('בְּרֵאשִׁית');
  await expect(page.locator('#cxGr tr').first()).toContainText('913');
  await expect(page.locator('#cxGr tr', { hasText: 'אתב"ש' })).toContainText('שגתבמא');
  await page.locator('#cxGe').fill('תשפ"ז − תר"ח');
  await expect(page.locator('#cxGc')).toContainText('179');
  await expect(page.locator('#cxGc')).toContainText('קע"ט');
  // the same value as בראשית (913) in the Torah: the word itself
  await page.locator('#cxFs').selectOption('torah');
  await page.locator('#cxGr tr').first().locator('.cxfind').click();
  await expect(page.locator('#cxFr .cxw').first()).toContainText('בראשית');
  await expect(page.locator('#cxFst')).toContainText('שערכן 913');
  await shot(page, 'calc-gem');
  // the old window of the measures is now this tab's part
  await page.evaluate(() => measOpen());
  await expect(page.locator('.cx .cxsec.sel')).toHaveText('מידות ושיעורים');
  await expect(page.locator('.measbox .mop')).toHaveCount(6);
  expect(await page.evaluate(() => [!!document.querySelector('#measWin'), TOOLS.list.some(t => t.id === 'measures'), !!TOOLS.list.find(t => t.id === 'calc').settings])).toEqual([false, false, true]);
  await shot(page, 'calc-meas');
});
