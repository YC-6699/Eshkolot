// Ctrl+F in every tab (the search plan, stage 3: reader/src/94-find-bar.ts): a small bar over the page, every place
// marked, "N מתוך M", Enter / F3 to the next, Shift+Enter to the previous; in a book the arrows go on into the next
// chapter that has the words (the engine finds the lines), or stay in this chapter by choice; Esc closes and the marks
// go; the words are taken to the search in the books.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'סרגל החיפוש');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר הפרקים.txt'), '<h1>ספר הפרקים</h1>\n<h2>פרק א</h2>\nהאור הראשון, ובו המילה תפוזית.\nשורה בלי כלום.\nשוב תפוזית, ועוד תפוזית אחת.\n<h2>פרק ב</h2>\nפרק בלי המילה.\n<h2>פרק ג</h2>\nכאן היא שוב: תפוזית.\n');
  return dir;
}
async function openBook(page: Page) {
  const dir = folder();
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 1);
  await page.evaluate(() => { const f = LIB.files[0]; if (f) go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null && !!document.querySelector('#content [data-i]'));
}
const marks = (page: Page) => page.locator('#content mark.fbm');

test('Ctrl+F: the bar, the marks, the count, the next and the previous, Esc', async ({ page }) => {
  await openBook(page);
  await page.locator('#content').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+f');
  await expect(page.locator('#fbQ')).toBeFocused();
  await page.keyboard.type('תפוזית');
  await expect(marks(page)).toHaveCount(4);
  await expect(page.locator('#fbN')).toContainText('1 מתוך 4');
  // the engine counts the whole book: two more chapters' lines
  await expect(page.locator('#fbN')).toContainText('3 בספר');
  await page.keyboard.press('Enter');
  await expect(page.locator('#fbN')).toContainText('2 מתוך 4');
  await expect(page.locator('#content mark.fbm.cur')).toHaveCount(1);
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('#fbN')).toContainText('1 מתוך 4');
  // Esc closes, and the page is as it was
  await page.keyboard.press('Escape');
  await expect(page.locator('#fbBar')).toHaveCount(0);
  await expect(marks(page)).toHaveCount(0);
  await expect(page.locator('#content')).toContainText('שוב תפוזית, ועוד תפוזית אחת.');
});

test('"מילה שלמה": a word inside another word is not found, the choice is kept, and the bar does not move', async ({ page }) => {
  await openBook(page);
  await page.evaluate(() => findOpen('ראשון'));
  // "הראשון" holds the letters
  await expect(marks(page)).toHaveCount(1);
  const wh = page.locator('#fbWh');
  await expect(wh).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#fbN')).toContainText('בספר');
  await page.waitForTimeout(300); // the bar's short way in
  const before = await page.locator('#fbBar').boundingBox();
  await wh.click();
  await expect(wh).toHaveAttribute('aria-pressed', 'true');
  await expect(marks(page)).toHaveCount(0);
  await expect(page.locator('#fbN')).toHaveText('לא נמצא');
  expect(await page.locator('#fbBar').boundingBox()).toEqual(before);
  // a whole word is still found, with what the engine counts in the whole book
  await page.locator('#fbQ').fill('תפוזית');
  await expect(marks(page)).toHaveCount(4);
  await expect(page.locator('#fbN')).toContainText('3 בספר');
  // kept: the bar opened again has it on
  await page.keyboard.press('Escape');
  await page.evaluate(() => findOpen('ראשון'));
  await expect(page.locator('#fbWh')).toHaveAttribute('aria-pressed', 'true');
  await expect(marks(page)).toHaveCount(0);
  expect(await page.evaluate(() => S.findWhole)).toBe(true);
});

test('each tab has its own Ctrl+F: open or closed, its words, and it comes back with its tab', async ({ page }) => {
  await openBook(page);
  await page.evaluate(() => findOpen('תפוזית'));
  await expect(marks(page)).toHaveCount(4);
  // a new tab of the same book: no bar there, and Ctrl+F opens an empty one
  await page.evaluate(() => { const f = LIB.files[0]; if (f) openInNewTab({ p: f.path }); });
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(2);
  await expect(page.locator('#fbBar')).toHaveCount(0);
  await page.waitForFunction(() => !!document.querySelector('#content [data-i]'));
  await expect(marks(page)).toHaveCount(0);
  await page.keyboard.press('Control+f');
  await expect(page.locator('#fbQ')).toHaveValue('');
  await page.keyboard.type('ראשון');
  await expect(marks(page)).toHaveCount(1);
  // back in the first tab: its own words, marked again
  await page.locator('#tabs .tab[data-t="0"]').click();
  await expect(page.locator('#fbQ')).toHaveValue('תפוזית');
  await expect(marks(page)).toHaveCount(4);
  // closed there, it stays open in the other tab with that tab's words
  await page.locator('#fbX').click();
  await expect(page.locator('#fbBar')).toHaveCount(0);
  await page.locator('#tabs .tab[data-t="1"]').click();
  await expect(page.locator('#fbQ')).toHaveValue('ראשון');
  await expect(marks(page)).toHaveCount(1);
  await page.locator('#tabs .tab[data-t="0"]').click();
  await expect(page.locator('#fbBar')).toHaveCount(0);
  await expect(marks(page)).toHaveCount(0);
});

test('in the whole book the arrows go on to the next chapter that has the words; in this chapter they go round', async ({ page }) => {
  await openBook(page);
  await page.evaluate(() => findOpen('תפוזית'));
  await expect(page.locator('#fbN')).toContainText('3 בספר');
  // the book is one scroll: the chapters after this one are on the page too, and their places are marked and counted
  await page.locator('#fbDn').click(); await page.locator('#fbDn').click();
  await expect(page.locator('#fbN')).toContainText('3 מתוך 4');
  await page.locator('#fbDn').click();
  await expect(page.locator('#fbN')).toContainText('4 מתוך 4');
  await expect(page.locator('#content > .plain > p[data-u="2"] mark.fbm.cur')).toHaveText('תפוזית');
  await page.locator('#fbUp').click();
  await expect(page.locator('#fbN')).toContainText('3 מתוך 4');
  // this chapter only: the arrows go round inside it
  await page.locator('#fbSc').click();
  await expect(page.locator('#fbSc')).toHaveText('בפרק הזה');
  await expect(page.locator('#fbN')).toContainText('מתוך 3');
  const at = await page.locator('#fbN').textContent();
  for (let i = 0; i < 3; i++) await page.locator('#fbDn').click();
  await expect(page.locator('#fbN')).toHaveText(at ?? '');
  expect(await page.evaluate(() => ST.unit)).toBe(0);
});

test('the words go to the search in the books; nothing found says so; the bar works in a tab that is no book', async ({ page }) => {
  await openBook(page);
  await page.evaluate(() => findOpen('מילהשאיננה'));
  await expect(page.locator('#fbN')).toContainText('לא נמצא');
  await expect(page.locator('#fbBar')).toHaveClass(/none/);
  await page.locator('#fbQ').fill('תפוזית');
  await page.locator('#fbQ').press('Enter');
  await expect(marks(page)).toHaveCount(4);
  await page.locator('#fbAll').click();
  await expect(page.locator('#sBasic')).toHaveValue('תפוזית');
  await page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
  await expect(page.locator('#srchPane #sMain .sr')).toHaveCount(3);
  // the home page of a new tab
  await page.evaluate(() => { findClose(); openInNewTab({}); });
  await page.waitForFunction(() => ST.bookId == null && !!document.querySelector('#view .hm2'));
  await page.evaluate(() => findOpen('ספר הפרקים'));
  await expect(page.locator('#fbN')).toContainText('מתוך');
});
