// The lists of the path's steps (51-navrow.js): headings that are numbers written with a dot or in brackets — "א.",
// "(ב)", "ג)", "סעיף ד." — are numbers, laid out by tens as in ספרי יסוד and shown as the letters alone; "א." is not
// a daf in a book that is not one of dapim.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'רשימות בשורת המיקום');
const LET = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב', 'יג', 'יד', 'טו'];
const FORMS = (l: string, i: number) => [`${l}.`, `(${l})`, `${l})`, `סעיף ${l}.`][i % 4];

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  // chapters, each with numbered paragraphs in several forms
  const ch = (c: string) => `<h2>פרק ${c}</h2>\n` + LET.map((l, i) => `<h3>${FORMS(l, i)}</h3>\nפסקה ${l} של פרק ${c}`).join('\n');
  writeFileSync(join(dir, 'ספר סעיפים.txt'), '<h1>ספר סעיפים</h1>\n' + ch('א') + '\n' + ch('ב') + '\n');
  // a book whose chapters themselves are "א." "ב." …
  writeFileSync(join(dir, 'ספר פרקים.txt'), '<h1>ספר פרקים</h1>\n' + LET.map(l => `<h2>${l}.</h2>\nתוכן ${l}`).join('\n') + '\n');
});

async function openLibrary(page: Page) {
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction('LIB.ready && LIB.files.some(f => f.title === "ספר פרקים")');
}
const labels = (page: Page) => page.locator('#crPop .tc[data-n]').allTextContents();

test('numbered paragraphs and chapters are laid out by tens, as letters alone', async ({ page }) => {
  await openLibrary(page);
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "ספר סעיפים").path })');
  await expect(page.locator('#crSub')).toHaveText('א');
  await page.locator('#crSub').click();
  await expect(page.locator('#crPop.crtens')).toBeVisible();
  expect(await labels(page)).toEqual(LET);
  // a row of ten: יא starts the second row
  await expect(page.locator('#crPop .trow').nth(1).locator('.tc[data-n="11"]')).toHaveCount(1);
  await page.locator('#crPop .tc[data-n="10"]').click();
  await expect(page.locator('#crSub')).toHaveText("(י)");

  await page.evaluate('go({ p: LIB.files.find(f => f.title === "ספר פרקים").path })');
  await expect(page.locator('#crumbs2 [data-cu]')).toHaveText('א');
  await page.locator('#crumbs2 [data-cu]').click();
  await expect(page.locator('#crPop.crtens')).toBeVisible();
  expect(await labels(page)).toEqual(LET);
  await page.locator('#crPop .tc[data-n="15"]').click();
  await expect(page.locator('#crumbs2 [data-cu]')).toHaveText('טו');
});
