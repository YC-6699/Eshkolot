// The parallels (מקבילות): a passage pasted, and where it is written. A way of "מתקדם", in the panel and in the full
// window (reader/src/95-search-par.ts; the engine's Par, crates/okcore/src/rsearch.rs).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');

async function openLibrary(page: Page) {
  const dir = join(lib.base, 'מקבילות');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר הקטעים.txt'), '<h1>ספר הקטעים</h1>\n<h2>פרק א</h2>\nהם אמרו שלשה דברים הוו מתונים בדין והעמידו תלמידים הרבה ועשו סיג לתורה.\nועל זה נאמר הוו מתונין בדין ועשו סייג לתורה.\nסיג יפה לתורה, ולכן הדיינים הוו זהירים ועשו כן, בדין יהיו מתונים.\nתלמידים באו לשמוע דבר אחר.\n');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 1);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
}
const done = (page: Page) => page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });

test('parallels are inside מתקדם: a passage with words missing, in another spelling, and its words not in a row', async ({ page }) => {
  await openLibrary(page);
  await page.locator('#tbSearch').click();
  await expect(page.locator('.spmodes [data-smode]')).toHaveText(['בסיסי', 'מתקדם']);
  await page.locator('[data-smode=adv]').click();
  await page.locator('.spform [data-advk=par]').click();
  await expect(page.locator('[data-smode=adv]')).toHaveClass(/on/);
  await page.locator('#sPar').fill('הוו מתונים בדין ועשו סיג לתורה');
  await page.locator('#sPar').press('Enter');
  await done(page);
  // quoted (without the words between), quoted in another spelling, and last the line that only has all the words
  const hits = page.locator('#sMain .sr');
  await expect(hits).toHaveCount(3);
  await expect(hits.nth(2)).toContainText('הדיינים');
  await expect(hits.first().locator('mark').first()).toHaveText('הוו מתונים בדין');
  // back to the words and again: each keeps what was written in it
  await page.locator('.spform [data-advk=adv]').click();
  await expect(page.locator('#sAdvQ')).toHaveValue('הוו מתונים בדין ועשו סיג לתורה');
  await page.locator('.spform [data-advk=par]').click();
  await expect(page.locator('#sPar')).toHaveValue('הוו מתונים בדין ועשו סיג לתורה');
});

test('the full window has the parallels in the words\' place, and does not change its size', async ({ page }) => {
  await openLibrary(page);
  await page.locator('#tbSearch').dblclick();
  await expect(page.locator('#advQ')).toBeVisible();
  const size = () => page.locator('.advwin').evaluate(w => { const r = w.getBoundingClientRect(); return [r.top, r.left, r.width, r.height].map(Math.round); });
  await page.waitForTimeout(500);   // (the window's opening)
  const was = await size();
  await page.locator('.advwin [data-advk=par]').click();
  await expect(page.locator('#advPar')).toBeVisible();
  await expect(page.locator('#advQ')).toBeHidden();
  expect(await size()).toEqual(was);
  // too few words: said, and the window stays
  await page.locator('#advPar').fill('הוו מתונים');
  await page.locator('#advGo').click();
  await expect(page.locator('.advwin')).toBeVisible();
  await page.locator('#advPar').fill('הם אמרו שלשה דברים הוו מתונים בדין');
  await page.locator('#advGo').click();
  await expect(page.locator('.advwin')).toHaveCount(0);
  await done(page);
  await expect(page.locator('#sPar')).toHaveValue('הם אמרו שלשה דברים הוו מתונים בדין');
  await expect(page.locator('#sMain .sr').first()).toContainText('שלשה דברים');
  // opened again from there, it shows the passage
  await page.locator('#sAdvOpen').click();
  await expect(page.locator('#advPar')).toHaveValue('הם אמרו שלשה דברים הוו מתונים בדין');
  await page.locator('.advwin [data-advk=adv]').click();
  await expect(page.locator('#advQ')).toBeVisible();
});
