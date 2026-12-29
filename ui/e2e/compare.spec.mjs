import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// השוואת נוסחים (03-compare.js): the book against any other text of the library; the engine's text_compare
const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'השוואה');

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(join(dir, 'מוסר', 'מהדורה נוספת'), { recursive: true });
  writeFileSync(join(dir, 'מוסר', 'ספר המידות.txt'),
    '<h1>ספר המידות</h1>\n<h2>פרק א</h2>\nיסוד החסידות ושורש העבודה התמימה\nהוא שיתברר ויתאמת אצל האדם\nמה חובתו בעולמו\n<h2>פרק ב</h2>\nענין הזהירות הוא\nשיהיה האדם נזהר במעשיו\n');
  writeFileSync(join(dir, 'מוסר', 'מהדורה נוספת', 'ספר המידות.txt'),
    '<h1>ספר המידות</h1>\n<h2>פרק א</h2>\nיסוד הַחֲסִידוּת ושרש העבודה התמימה הוא שיתברר\nויתאמת אצל כל האדם\nמה חובתו בעולמו\n<h2>פרק ב</h2>\nענין הזהירות הוא\nשיהיה האדם נזהר במעשיו ובעניניו\n');
  writeFileSync(join(dir, 'ספר אחר.txt'), '<h1>ספר אחר לגמרי</h1>\n<h2>שער ראשון</h2>\nשורה שאין לה קשר\n');
});

async function openLibrary(page) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.title === 'ספר המידות').length === 2);
}

test('compare a book with another edition: chosen from the library, two columns or one text, only the differences, next difference', async ({ page }) => {
  await openLibrary(page);
  const p = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר המידות' && !/מהדורה נוספת/.test(f.path)).path);
  await page.evaluate(p => go({ p, u: 0, m: 'cmp' }), p);
  // nothing chosen yet: the chooser is in the page, the book of the same name suggested
  const box = page.locator('.cmpin');
  await expect(box.locator('.mgpgh')).toHaveText(['נוסחים ומהדורות של הספר']);
  await expect(box.locator('.cmpr')).toHaveCount(1);
  // the library by name
  await box.locator('.cmpq').fill('אחר לגמרי');
  await expect(box.locator('.cmphits .cmpr .n')).toHaveText(['ספר אחר לגמרי']);
  await box.locator('.cmpq').fill('');
  await box.locator('.cmpfix .cmpr').click();

  // two columns: the rows are this book's lines; the other edition's words stand against them
  const rows = page.locator('#cmpBody tr[data-r]');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('#cmpPick')).toContainText('ספר המידות');
  // niqqud ignored by default: הַחֲסִידוּת is the same word; ושורש / ושרש is not
  await expect(rows.nth(0).locator('td.a del')).toHaveText(['ושורש']);
  await expect(rows.nth(0).locator('td.b ins')).toHaveText(['ושרש']);
  // the other edition's words go to the row of the words they stand against, its own lines kept apart
  await expect(rows.nth(1).locator('td.b')).toContainText('שיתברר');
  await expect(rows.nth(1).locator('td.b br')).toHaveCount(1);
  await expect(rows.nth(1).locator('td.b ins')).toHaveText(['כל']);
  await expect(rows.nth(2)).toHaveClass(/same/);
  await expect(page.locator('#cmpN')).toHaveText('2 הבדלים ב־2 שורות מתוך 3');
  expect(await page.evaluate(() => S.cmpWith[LIB.files[ST.bookId].path])).toMatch(/מהדורה נוספת/);

  // full spelling ignored too: ושורש = ושרש
  await page.locator('#cmpOpt').click();
  await page.locator('[data-o="cmpPlene"]').click();
  await expect(page.locator('#cmpN')).toHaveText('הבדל אחד בשורה אחת מתוך 3');
  await page.locator('#cmpOpt').click();
  await page.locator('[data-o="cmpPlene"]').click();
  await expect(page.locator('#cmpN')).toHaveText('2 הבדלים ב־2 שורות מתוך 3');

  // next difference
  await page.locator('#cmpNext').click();
  await expect(rows.nth(0)).toHaveClass(/cur/);
  await page.locator('#cmpNext').click();
  await expect(rows.nth(1)).toHaveClass(/cur/);
  await expect(page.locator('#cmpN')).toHaveText('השורה השונה 2 מתוך 2');

  // only the rows that differ
  await page.locator('#cmpOpt').click();
  await page.locator('[data-o="cmpOnly"]').click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#cmpBody tr.cmpgap')).toHaveText('שורה אחת זהה');

  // one text with the differences inside it
  await page.locator('[data-cv="one"]').click();
  await expect(page.locator('#cmpBody .cmp5u p[data-r]')).toHaveCount(2);
  await expect(page.locator('#cmpBody .cmp5u p').first().locator('del')).toHaveText(['ושורש']);
  await expect(page.locator('#cmpBody .cmp5u p').first().locator('ins')).toHaveText(['ושרש']);

  // the next chapter: the other edition's chapter of the same name
  await page.evaluate(() => { S.cmpOnly = false; S.cmpView = 'two'; save(); });
  await page.evaluate(p => go({ p, u: 1, m: 'cmp' }), p);
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#cmpU')).toHaveValue('1');
  await expect(rows.nth(1).locator('td.b ins')).toHaveText(['ובעניניו']);
  // another chapter of the other text, chosen by hand
  await page.locator('#cmpU').selectOption('0');
  await expect(page.locator('#cmpU')).toHaveValue('0');
  await expect(rows.nth(0).locator('td.b')).toContainText('יסוד');

  // the chooser in the header: the recent comparison is offered again
  await page.locator('#cmpPick').click();
  await expect(page.locator('.cmppop .cmpr')).toHaveCount(1);
  await page.locator('.cmppop .cmpq').fill('אחר לגמרי');
  await page.locator('.cmppop .cmphits .cmpr').click();
  await expect(page.locator('#cmpPick')).toContainText('ספר אחר לגמרי');
  await expect(page.locator('#cmpBody td.b ins').first()).toBeVisible();
});

test("a text book has no contents button beside it (only the PDF viewer has a side panel), and the menu has no row of the contents", async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'ספר המידות'));
  const p = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר המידות' && !/מהדורה נוספת/.test(f.path)).path);
  await page.evaluate(p => go({ p, u: 0, m: 'plain' }), p);
  await expect(page.locator('#content')).toContainText('פרק א');
  await expect(page.locator('#tocBtn, #tocSide')).toHaveCount(0);
  await page.locator('#bMore5').click();
  await expect(page.locator('#barMore .bt:visible', { hasText: 'תוכן עניינים' })).toHaveCount(0);
});

test('the comparison is a view of this tab alone: another book of the same section opens as usual', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'ספר המידות'));
  const [p, other] = await page.evaluate(() => [
    LIB.files.find(f => f.title === 'ספר המידות' && !/מהדורה נוספת/.test(f.path)).path,
    LIB.files.find(f => f.title === 'ספר המידות' && /מהדורה נוספת/.test(f.path)).path]);
  await page.evaluate(p => go({ p, u: 0, m: 'plain' }), p);
  await expect(page.locator('#content')).toContainText('פרק א');
  await page.locator('#bMore5').click();
  await page.locator('#barMore [data-mode="cmp"]').click();
  await expect(page.locator('#cmpPick')).toBeVisible();
  expect(await page.evaluate(() => Object.values(S.mode))).not.toContain('cmp');
  await page.evaluate(p => go({ p, u: 0 }), other);
  await expect(page.locator('#content')).toContainText('פרק א');
  await expect(page.locator('#cmpPick')).toHaveCount(0);
  expect(await page.evaluate(() => ST.mode)).not.toBe('cmp');
});
