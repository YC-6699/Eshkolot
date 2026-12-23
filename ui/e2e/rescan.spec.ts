// A scan made while the program is open gives the books other numbers (reader/src/09-renumber.ts): the open book stays itself
// and where it was read, a parsed book is never shown as another, the search's results stay with their books, and the
// dictionary's entries are found again.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

/** a folder of one test's own: a long book of two chapters, a short one after it, and a dictionary */
function folder(name: string): string {
  const dir = join(lib.base, 'סריקה חוזרת', name);
  mkdirSync(join(dir, 'מילון'), { recursive: true });
  const chapter = (c: string) => [...Array(120)].map((_, i) => `שורה ${i + 1} של פרק ${c} ` + 'מילה '.repeat(30)).join('\n');
  writeFileSync(join(dir, 'ב ספר ארוך.txt'), `<h1>ספר ארוך</h1>\n<h2>פרק א</h2>\n${chapter('ראשון')}\n<h2>פרק ב</h2>\n${chapter('שני')}\n`);
  writeFileSync(join(dir, 'ג ספר שכן.txt'), '<h1>ספר שכן</h1>\n<h2>פתיחה</h2>\nכאן כתוב הטקסט של הספר השכן, ובו המילה אפרסמון.\n');
  writeFileSync(join(dir, 'מילון', 'ערכים.txt'), '<h1>ערכים</h1>\n<h2>אות א</h2>\n<b>אפרסמון</b> פרי כתום ומתוק.\n<b>אגוז</b> פרי קשה בקליפה.\n');
  return dir;
}
async function openLibrary(page: Page, dir: string) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 3);
}
const pathOf = (page: Page, title: string) => page.evaluate(t => LIB.files.find(f => f.title === t)?.path ?? '', title);
/** the folder is watched, and a book comes into it: `file` is its name there, `titles` the library's books after the scan */
async function aBookComes(page: Page, dir: string, file: string, title: string, titles: string[]) {
  await page.evaluate(async () => { S.watch = LIB.roots.map(r => r.name); save(); await watchTick(); });
  writeFileSync(join(dir, file), `<h1>${title}</h1>\n<h2>פרק א</h2>\nשורה של ${title}\n`);
  await expect.poll(() => page.evaluate(async () => { await watchTick(); return LIB.files.map(f => f.title); }), { timeout: 20_000 }).toEqual(titles);
}
/** a book whose name comes before all the others: every book gets another number */
const aBookComesFirst = (page: Page, dir: string) => aBookComes(page, dir, 'א ספר חדש.txt', 'ספר חדש', ['ספר חדש', 'ספר ארוך', 'ספר שכן', 'ערכים']);
/** the line at the top of the page */
const topLine = (page: Page) => page.evaluate(() => {
  const el = document.querySelector('#main'), top = el?.getBoundingClientRect().top ?? 0;
  return [...(el?.querySelectorAll<HTMLElement>('[data-i]') ?? [])].find(l => l.getBoundingClientRect().bottom > top + 2)?.dataset.i ?? '';
});

test('a book that comes into a watched folder: the open book stays itself, where it was read, and its next chapter is its own', async ({ page }) => {
  const dir = folder('מעקב');
  await openLibrary(page, dir);
  const path = await pathOf(page, 'ספר ארוך');
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=plain');
  await expect(page.locator('#content .plain')).toContainText('שורה 120 של פרק ראשון');
  await page.locator('#main').hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => document.querySelector('#main')?.scrollTop ?? 0)).toBeGreaterThan(2000);
  await page.waitForTimeout(300);
  const line = await topLine(page);
  expect(+line).toBeGreaterThan(10);

  await aBookComesFirst(page, dir);
  // the same book, under its new number, at the line it was read
  expect(await page.evaluate(() => ({ open: LIB.files[ST.bookId ?? -1]?.title, place: place().p, address: parseHash().p })))
    .toEqual({ open: 'ספר ארוך', place: path, address: path });
  await expect(page.locator('#content .plain')).toContainText('שורה 120 של פרק ראשון');
  await expect.poll(() => topLine(page)).toBe(line);
  // and the step to the next chapter stays inside it
  await page.evaluate(() => stepUnit(1));
  await expect(page.locator('#content .plain')).toContainText('שורה 1 של פרק שני');
  expect(await page.evaluate(() => parseHash().p)).toBe(path);
});

test('a book that comes last into a watched folder: no number changes, and the open book still has its book behind it', async ({ page }) => {
  const dir = folder('ספר בסוף');
  await openLibrary(page, dir);
  const path = await pathOf(page, 'ספר ארוך');
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=plain');
  await expect(page.locator('#content .plain')).toContainText('שורה 120 של פרק ראשון');
  await page.locator('#main').hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => document.querySelector('#main')?.scrollTop ?? 0)).toBeGreaterThan(2000);
  await page.waitForTimeout(300);
  const line = await topLine(page);
  const id = await page.evaluate(() => ST.bookId);

  await aBookComes(page, dir, 'ת ספר אחרון.txt', 'ספר אחרון', ['ספר ארוך', 'ספר שכן', 'ערכים', 'ספר אחרון']);
  expect(await page.evaluate(() => [ST.bookId, place().p])).toEqual([id, path]);
  await expect(page.locator('#content .plain')).toContainText('שורה 120 של פרק ראשון');
  await expect.poll(() => topLine(page)).toBe(line);
  // the scan emptied the parsed books: the open one is read again, so the step to the next chapter finds it
  await expect(async () => {
    await page.evaluate(() => stepUnit(1));
    await expect(page.locator('#content .plain')).toContainText('שורה 1 של פרק שני', { timeout: 700 });
  }).toPass({ timeout: 10_000 });
  expect(await page.evaluate(() => parseHash().p)).toBe(path);
});

test('a book added in the program is shown as itself, not as the book whose number it took', async ({ page, request }) => {
  const dir = folder('תיקייה לספר נוסף');   // after "ספרים שהוספתי" in the order of the alphabet: the added book comes first
  await openLibrary(page, dir);
  const path = await pathOf(page, 'ספר ארוך');
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=plain');
  await expect(page.locator('#content .plain')).toContainText('שורה 120 של פרק ראשון');
  await page.evaluate(() => mineDropped([new File(['<h1>ספר שנוסף</h1>\n<h2>פרק א</h2>\nזה הטקסט של הספר שנוסף\n'], 'ספר שנוסף.txt', { type: 'text/plain' })]));
  await page.waitForFunction(() => LIB.files.some(f => f.path === 'ספרים שהוספתי/ספר שנוסף.txt'));
  // the added book has the number the open book had
  await page.evaluate(() => go({ p: 'ספרים שהוספתי/ספר שנוסף.txt' }));
  await expect(page.locator('#content')).toContainText('זה הטקסט של הספר שנוסף');
  await expect(page.locator('#content')).not.toContainText('של פרק ראשון');
  expect(await page.evaluate(p => [LIB.files[ST.bookId ?? -1]?.title, ST.bookId, LIB.byPath.get(p)?.id], path)).toEqual(['ספר שנוסף', 0, 1]);
  // and the book that was open is still itself
  await page.evaluate(p => go({ p, m: 'plain' }), path);
  await expect(page.locator('#content .plain')).toContainText('שורה 120 של פרק ראשון');
  // (the engine's folder of added books is one for all the tests of the run: left empty)
  await request.post('/api/added_remove', { data: { name: 'ספר שנוסף.txt' } });
});

test("the search's results stay with their books, and a word of the dictionary is found again", async ({ page }) => {
  const dir = folder('חיפוש ומילון');
  await openLibrary(page, dir);
  await page.goto(READER + '#search=1');
  await page.getByPlaceholder('הקלידו מילים לחיפוש').fill('אפרסמון');
  await page.locator('#sGo').click();
  const books = page.locator('#sMain .sbook .sbt');
  await expect(books).toHaveCount(2, { timeout: 30_000 });
  const titles = await books.allTextContents();
  expect(titles.join(' ')).toContain('ספר שכן');
  // the dictionary, before the scan
  await page.evaluate(() => openDict('אפרסמון'));
  await expect(page.locator('#dictb .vc')).toContainText('פרי כתום ומתוק');

  await aBookComesFirst(page, dir);
  // the results as they were, each under its own book
  await expect(books).toHaveText(titles);
  expect(await page.evaluate(() => [...document.querySelectorAll('#sMain .sbook')].every(b => (b.querySelector('.sbt')?.textContent ?? '').startsWith(LIB.files[+b.id.slice(2)]?.title ?? '?'))))
    .toBe(true);
  // an entry of the dictionary: of the dictionary's book, not of the book that has its number now
  await page.evaluate(() => openDict('אגוז'));
  await expect(page.locator('#dictb .vc')).toContainText('פרי קשה בקליפה');
  await expect(page.locator('#dictb .who')).toContainText('ערכים');
});
