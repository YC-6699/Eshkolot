// The search in the list of books (reader/src/96-book-find.ts, library.rs qk_find): the base texts whose names fit come
// first as a group of their own, acronyms of a name are read, Hebrew typed with the English keyboard is searched as
// Hebrew and said so, and a place written in the box is offered first as a step straight to it — in the library
// panel's filter and in the home page's box alike.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');

async function openLib(page: Page, name: string) {
  const dir = join(lib.base, 'חיפוש ספרים', name);
  mkdirSync(dir, { recursive: true });
  const books = ['ביאורים על שולחן ערוך אורח חיים', 'שולחן ערוך אורח חיים', 'משנה ברורה', 'ספר אחר'];
  for (const t of books) writeFileSync(join(dir, t + '.txt'), `<h1>${t}</h1>\n<h2>סימן א</h2>\nשורה של ${t}\n<h2>סימן ב</h2>\nשורה שנייה של ${t}\n`);
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(n => LIB.ready && LIB.files.length === n, books.length);
}

test('the library filter: the base text first under its own heading, acronyms, the English keyboard', async ({ page }) => {
  await openLib(page, 'חלונית');
  await page.evaluate(() => { S.side = 'lib'; S.sideView = 'tree'; save(); frameApply(); });
  const filter = page.locator('#libfilter');
  await filter.fill('שולחן ערוך');
  await expect(page.locator('#tree .bfgrp').first()).toHaveText('ספרי יסוד');
  await expect(page.locator('#tree .tn.file').first()).toContainText('שולחן ערוך אורח חיים');
  await expect(page.locator('#tree .bfgrp').nth(1)).toHaveText('ספרים');
  await filter.fill('מ"ב');
  await expect(page.locator('#tree .tn.file').first()).toContainText('משנה ברורה');
  await filter.fill('nabv crurv');
  await expect(page.locator('#tree .bfnote')).toContainText('משנה ברורה');
  await expect(page.locator('#tree .tn.file').first()).toContainText('משנה ברורה');
  // the filter's X: shown only while the box has text, however the box was filled or emptied (no timer watches it)
  const clr = page.locator('#libClr');
  await expect(clr).toBeVisible();
  await clr.click();
  await expect(filter).toHaveValue('');
  await expect(clr).toBeHidden();
  await page.evaluate(() => { const i = document.querySelector<HTMLInputElement>('#libfilter'); if (i) i.value = 'משנה'; });
  await expect(clr).toBeVisible();
  await page.locator('#libReset').click();
  await expect(filter).toHaveValue('');
  await expect(clr).toBeHidden();
});

test('a place written in the box is offered first, and opens there', async ({ page }) => {
  await openLib(page, 'מקום');
  await page.evaluate(() => { S.side = null; S.homeQ = 'b'; save(); frameApply(); go({}); });
  await page.locator('#hmQi').fill('משנה ברורה ב');
  await expect(page.locator('#hmQl li.ref')).toContainText('מעבר אל משנה ברורה ב');
  await expect(page.locator('#hmQl li.on')).toHaveClass(/ref/);
  await page.locator('#hmQi').press('Enter');
  await page.waitForFunction(() => !!parseHash().p);
  expect(await page.evaluate(() => LIB.byPath.get(parseHash().p ?? '')?.title)).toBe('משנה ברורה');
  await expect(page.locator('#content')).toContainText('שורה שנייה של משנה ברורה');
});

test('a book is found by the name people call it, and its place too', async ({ page }) => {
  const dir = join(lib.base, 'חיפוש ספרים', 'שמות');
  const books: [string, string][] = [
    ['הלכה/משנה תורה/ספר המדע', 'משנה תורה, הלכות יסודי התורה'], ['הלכה/משנה תורה/ספר המדע', 'משנה תורה, הלכות תשובה'],
    ['הלכה/מפרשים', 'לחם משנה על הלכות תשובה'],
  ];
  for (const [d, t] of books) {
    mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, d, t + '.txt'), `<h1>${t}</h1>\n<h2>פרק א</h2>\nשורה של ${t}\n<h2>פרק ב</h2>\nשורה שנייה של ${t}\n`);
  }
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(n => LIB.ready && LIB.files.length === n, books.length);
  await page.evaluate(() => { S.side = 'lib'; S.sideView = 'tree'; save(); frameApply(); });
  const filter = page.locator('#libfilter');
  await filter.fill('רמב"ם');
  await expect(page.locator('#tree .tn.file').first()).toContainText('משנה תורה');
  await expect(page.locator('#tree .tn.file').nth(1)).toContainText('משנה תורה');
  // the place, from the library's list …
  await filter.fill('רמב"ם הל\' תשובה פ"ב');
  await expect(page.locator('#tree .bfref')).toContainText('משנה תורה, הלכות תשובה ב');
  await page.locator('#tree .bfref').click();
  await expect(page.locator('#content')).toContainText('שורה שנייה של משנה תורה, הלכות תשובה');
  // … and from the home page's box
  await page.evaluate(() => { S.side = null; S.homeQ = 'b'; save(); frameApply(); go({}); });
  await page.locator('#hmQi').fill('רמב"ם תשובה ב');
  await expect(page.locator('#hmQl li.ref')).toContainText('משנה תורה, הלכות תשובה ב');
  await page.locator('#hmQi').press('Enter');
  await page.waitForFunction(() => !!parseHash().p);
  await expect(page.locator('#content')).toContainText('שורה שנייה של משנה תורה, הלכות תשובה');
});
