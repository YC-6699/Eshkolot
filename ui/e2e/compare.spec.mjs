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

const mainBook = page => page.evaluate(() => LIB.files.find(f => f.title === 'ספר המידות' && !/מהדורה נוספת/.test(f.path)).path);

test('the tool from the book: this chapter against another edition, two columns or one text, only the differences, next difference', async ({ page }) => {
  await openLibrary(page);
  const p = await mainBook(page);
  await page.evaluate(p => go({ p, u: 0, m: 'plain' }), p);
  await expect(page.locator('#content')).toContainText('פרק א');
  await page.locator('#bMore5').click();
  await page.locator('#barMore #bCmp5').click();
  // a tab of the tool; the book's chapter is the first text, and the second is chosen in the page: the book of the same name suggested
  await expect(page).toHaveURL(/#cmpt=/);
  await expect(page.locator('.cmptpick[data-k="a"]')).toContainText('ספר המידות');
  const box = page.locator('.cmptin');
  await expect(box.locator('.mgpgh')).toHaveText(['נוסחים ומהדורות של הספר']);
  await expect(box.locator('.cmpr')).toHaveCount(1);
  // the library by name
  await box.locator('.cmpq').fill('אחר לגמרי');
  await expect(box.locator('.cmphits .cmpr .n')).toHaveText(['ספר אחר לגמרי']);
  await box.locator('.cmpq').fill('');
  await box.locator('.cmpfix .cmpr').click();

  // two columns: the rows are the first text's lines; the other edition's words stand against them
  const rows = page.locator('#cmpBody tr[data-r]');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.cmptpick[data-k="b"]')).toContainText('ספר המידות');
  // niqqud ignored by default: הַחֲסִידוּת is the same word; ושורש / ושרש is not
  await expect(rows.nth(0).locator('td.a del')).toHaveText(['ושורש']);
  await expect(rows.nth(0).locator('td.b ins')).toHaveText(['ושרש']);
  await expect(rows.nth(1).locator('td.b')).toContainText('שיתברר');
  await expect(rows.nth(1).locator('td.b br')).toHaveCount(1);
  await expect(rows.nth(1).locator('td.b ins')).toHaveText(['כל']);
  await expect(rows.nth(2)).toHaveClass(/same/);
  await expect(page.locator('#cmpN')).toHaveText('2 הבדלים ב־2 שורות מתוך 3');
  expect(await page.evaluate(p => S.cmpWith[p], p)).toMatch(/מהדורה נוספת/);
  await expect(page.locator('.tab.cur')).toContainText('מול');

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

  // another chapter of the first text: the other edition's chapter of the same name follows it
  await page.evaluate(() => { S.cmpOnly = false; S.cmpView = 'two'; save(); });
  await page.locator('.cmptu[data-k="a"] select').selectOption('1');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.cmptu[data-k="b"] select')).toHaveValue('1');
  await expect(rows.nth(1).locator('td.b ins')).toHaveText(['ובעניניו']);
  // another chapter of the other text, chosen by hand
  await page.locator('.cmptu[data-k="b"] select').selectOption('0');
  await expect(page.locator('.cmptu[data-k="b"] select')).toHaveValue('0');
  await expect(rows.nth(0).locator('td.b')).toContainText('יסוד');

  // the sides change places
  await page.locator('#cmptSwap').click();
  await expect(page.locator('.cmptu[data-k="a"] select')).toHaveValue('0');
  await expect(rows.nth(0).locator('td.a')).toContainText('יסוד');

  // the chooser in the header: the recent comparison is offered, and any book of the library by its name
  await page.locator('.cmptpick[data-k="b"]').click();
  await page.locator('.cmptpop .cmpq').fill('אחר לגמרי');
  await page.locator('.cmptpop .cmphits .cmpr').click();
  await expect(page.locator('.cmptpick[data-k="b"]')).toContainText('ספר אחר לגמרי');
  await expect(page.locator('#cmpBody td.b ins').first()).toBeVisible();

  // the comparison is its tab's: after a reload it is there again
  await page.reload();
  await expect(page.locator('.cmptpick[data-k="b"]')).toContainText('ספר אחר לגמרי');
  await expect(page.locator('#cmpBody td.b ins').first()).toBeVisible();
});

test('words chosen in a book against words chosen elsewhere, and against a text that is pasted', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'ספר המידות'));
  const p = await mainBook(page);
  const other = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר המידות' && /מהדורה נוספת/.test(f.path)).path);
  const pick = async words => {
    const line = page.locator('#content p', { hasText: words }).first();
    await expect(line).toBeVisible();
    await line.evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await line.click({ button: 'right' });
  };
  await page.evaluate(p => go({ p, u: 0, m: 'plain' }), p);
  await pick('הוא שיתברר');
  await expect(page.locator('#ctx [data-a="cmpsel2"]')).toHaveCount(0);
  await page.locator('#ctx [data-a="cmpsel"]').click();
  // the words are the first text, named by their place; the second is still to be chosen
  await expect(page).toHaveURL(/#cmpt=/);
  await expect(page.locator('.cmptpick[data-k="a"]')).toContainText('ספר המידות');
  await expect(page.locator('.cmptnote')).toContainText('השוואה לקטע שסימנתי');
  // a text pasted
  await page.locator('.cmptin .cmptta').fill('הוא שיתברר ויתאמת אצל כל אדם');
  await page.locator('.cmptin .cmptok').click();
  const rows = page.locator('#cmpBody tr[data-r]');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).locator('td.b ins')).toHaveText(['כל', 'אדם']);
  await expect(rows.nth(0).locator('td.a del')).toHaveText(['האדם']);

  // a new comparison from chosen words; words chosen in the other edition are its second text
  await page.evaluate(p => openInNewTab({ p, u: 0, m: 'plain' }), p);
  await pick('הוא שיתברר');
  await page.locator('#ctx [data-a="cmpsel"]').click();
  await expect(page).toHaveURL(/#cmpt=/);
  await page.evaluate(p => openInNewTab({ p, u: 0, m: 'plain' }), other);
  await pick('ויתאמת אצל כל');
  await page.locator('#ctx [data-a="cmpsel2"]').click();
  await expect(page).toHaveURL(/#cmpt=/);
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).locator('td.b ins')).toHaveText(['כל']);
  await expect(rows.nth(0).locator('td.a del')).toHaveText(['הוא', 'שיתברר']);

  // words against a book: the engine finds where they stand in it (the second chapter), and only that part is compared
  await page.evaluate(p => cmptStart({ kind: 'text', text: 'שיהיה אדם נזהר במעשיו', label: 'טקסט שהודבק' }, { kind: 'book', path: p }), p);
  await expect(rows).toHaveCount(1);
  await expect(page.locator('.cmptu[data-k="b"] select')).toHaveValue('1');
  await expect(rows.nth(0).locator('td.b')).toHaveText('שיהיה האדם נזהר במעשיו');
  await expect(rows.nth(0).locator('td.b ins')).toHaveText(['האדם']);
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

test('a place of an older version that named the comparison as a view opens the book as usual', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'ספר המידות'));
  const p = await mainBook(page);
  await page.evaluate(p => go({ p, u: 0, m: 'cmp' }), p);
  await expect(page.locator('#content')).toContainText('יסוד החסידות');
  expect(await page.evaluate(() => ST.mode)).not.toBe('cmp');
  expect(await page.evaluate(() => Object.values(S.mode))).not.toContain('cmp');
  // the tool is in the tools' list
  expect(await page.evaluate(() => TOOLS.list.some(t => t.id === 'compare'))).toBe(true);
});
