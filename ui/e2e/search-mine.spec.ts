// The user's own in the search (the search plan, stage 6: reader/src/97-search-mine.ts, ssyntax.rs `Known`): the forms
// window over the results (every form found, with its count; a search again in the forms ticked, or a family saved
// of them), families written <name> and saved searches written {name} in the syntax, the page "שלי" of the advanced
// window, and the books found saved as a personal מאגר.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

async function openLibrary(page: Page) {
  const dir = join(lib.base, 'חיפוש שלי');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר הנרות.txt'), '<h1>ספר הנרות</h1>\n<h2>פרק א</h2>\nמצות נר חנוכה איש וביתו.\nנרות שבת ונר חנוכה.\nונר של שבת קודם.\n<h2>פרק ב</h2>\nשבט לוי לא נטל חלק.\nויהי למטה לוי.\n');
  writeFileSync(join(dir, 'ספר אחר.txt'), '<h1>ספר אחר</h1>\n<h2>פרק א</h2>\nהנרות האלו קודש.\n');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 2);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
}
const done = (page: Page) => page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
const found = (page: Page) => page.evaluate(() => SRCH.total || 0);
async function answer(page: Page, text: string) {
  await page.locator('.okdlg-in').fill(text);
  await page.locator('.okdlg-ok').click();
}

test('the forms window: every form with its count, a search in some of them, a family saved of them', async ({ page }) => {
  await openLibrary(page);
  await page.goto(READER + '#search=1');
  await page.locator('[data-smode=adv]').click();
  await page.locator('#sAdvQ').fill('#נר#');
  await page.locator('#sAdvQ').press('Enter');
  await done(page);
  await expect.poll(() => found(page)).toBe(4);
  await page.locator('#srForms').click();
  const form = (t: string) => page.locator('.mineform', { has: page.locator('span', { hasText: new RegExp('^' + t + '$') }) });
  await expect(form('נרות')).toContainText('1');
  await expect(form('ונר')).toContainText('2');   // (the lines that hold the form, also the one where נרות stands too)
  await expect(form('הנרות')).toBeVisible();
  // only נרות and הנרות
  await page.locator('[data-all="0"]').click();
  await form('נרות').locator('input').check();
  await form('הנרות').locator('input').check();
  await page.locator('#mineGo').click();
  await done(page);
  await expect.poll(() => found(page)).toBe(2);
  await expect(page.locator('#sAdvQ')).toHaveValue('(הנרות/נרות)');
  // a family of them, used in a line
  await page.locator('#srForms').click();
  await page.locator('[data-fam="0"]').click();
  await answer(page, 'אורות');
  expect(await page.evaluate(() => S.srchFams)).toEqual({ 'אורות': ['הנרות', 'נרות'] });
  await page.keyboard.press('Escape');
  await page.locator('#sAdvQ').fill('<אורות> שבת');
  await page.locator('#sAdvQ').press('Enter');
  await done(page);
  await expect.poll(() => found(page)).toBe(1);
});

test('the page "שלי": a saved search {name} and a family <name> put into the line; books found saved as a מאגר', async ({ page }) => {
  await openLibrary(page);
  await page.evaluate(() => { S.srchFams = { 'שבט': ['שבט', 'מטה', 'למטה'] }; save(); });
  await page.locator('#tbSearch').dblclick();
  await page.locator('#advQ').fill('נר [1:3] חנוכה');
  await page.locator('#advMineB').click();
  await page.locator('#mineSaveQ').click();
  await answer(page, 'חנוכה');
  await expect(page.locator('.minepage')).toContainText('נר [1:3] חנוכה');
  // a family from the page, into an empty line
  await page.locator('#advQ').fill('');
  await page.locator('[data-mfins="שבט"]').click();
  await page.locator('#advQ').press('End');
  await page.keyboard.type('לוי');
  await expect(page.locator('.advw')).toHaveCount(2);
  await expect(page.locator('#advNotes')).toHaveText('');
  await page.locator('#advGo').click();
  await done(page);
  await expect.poll(() => found(page)).toBe(2);
  // the saved search by its name, with a word of its own
  await page.locator('#sAdvQ').fill('{חנוכה}');
  await page.locator('#sAdvQ').press('Enter');
  await done(page);
  await expect.poll(() => found(page)).toBe(1);   // "נר חנוכה"; "ונר חנוכה" has a prefix the saved line does not allow
  await page.locator('#sAdvQ').fill('{אין כזה}');
  await expect(page.locator('#sAdvNote')).toContainText('אין חיפוש שמור');
  // the books found, as a personal מאגר
  await page.locator('#sAdvQ').fill('#נר#');
  await page.locator('#sAdvQ').press('Enter');
  await done(page);
  await page.locator('#srBooksB').click();
  await page.locator('#srBooksSet').click();
  await answer(page, 'ספרי נרות');
  const sets = await page.evaluate(() => (S.libSets || []).map(s => [s.name, s.items.length]));
  expect(sets).toContainEqual(['ספרי נרות', 2]);
});
