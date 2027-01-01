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
  // books on the Bavli: one by simanim, and one that changes its division on the way (feedback 88, 89)
  const bavli = join(dir, 'תלמוד בבלי');
  mkdirSync(join(bavli, 'אחרונים'), { recursive: true });
  const book = (at: string, name: string, heads: string[]) => writeFileSync(join(bavli, at, name + '.txt'), `<h1>${name}</h1>\n` + heads.map(h => `<h2>${h}</h2>\nדברים על ${h}`).join('\n') + '\n');
  book('', 'יבמות', ['ב.', 'ב:', 'ג.', 'ג:', 'ד.', 'ד:']);
  book('אחרונים', 'חידושי בדיקה על יבמות', ['סימן א', 'סימן ב', 'סימן ג', 'סימן ד']);
  book('אחרונים', 'ליקוטי בדיקה על יבמות', ['סימן קפג', 'סימן קפד', 'סימן קפה', 'פרק כל היד', 'דף מ"א', 'דף פ"ג', 'דף פ"ה', 'דף פ"ו א\'', 'דף פ"ו ב\'', 'סימן א', 'סימן ב', 'סימן ג']);
  // the author's line over the first heading, and headings that say a word before the daf (the owner's report, Jan 1 2027)
  const daf = ['ב.', 'ב:', 'ג.', 'ג:', 'ד.', 'ד:'];
  const front = (name: string, lines: string[], heads: string[]) => writeFileSync(join(bavli, 'אחרונים', name + '.txt'), `<h1>${name}</h1>\n` + lines.join('\n') + '\n' + heads.map(h => `<h2>${h}</h2>\nדברים על ${h}`).join('\n') + '\n');
  front('דפי בדיקה על יבמות', ['רבנו פלוני'], ['דף ב.', 'דף ב:', 'דף ג ע"א', 'דף ג ע"ב', 'דף ד. דיבור ארוך']);
  front('בית בדיקה על יבמות', ['רבנו פלוני לבית אלמוני'], ['הקדמה', ...daf.map(d => 'תלמוד ' + d)]);
  front('פתיחת בדיקה', ['דברים של פתיחה ארוכים '.repeat(20)], ['ענין אחד', 'ענין שני', 'ערך אב', 'ערך אד', 'ערך אה', 'כלל א', 'כלל ב', 'כלל ג', 'שו"ת בדיקה - סימן ד', 'שו"ת בדיקה - סימן ה', 'שו"ת בדיקה - סימן ו']);
  // the parts of a book numbered anew, each under its name
  writeFileSync(join(dir, 'ספר חלקים.txt'), '<h1>ספר חלקים</h1>\n' + ['הלכות אחת', 'הלכות שתים'].map(h => `<h2>${h}</h2>\n` + LET.slice(0, 4).map(l => `<h3>פרק ${l}</h3>\nתוכן ${l} של ${h}`).join('\n')).join('\n') + '\n');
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

test('a heading is the number it says, in the order of the book, also in a book on the Bavli', async ({ page }) => {
  await openLibrary(page);
  const open = (t: string, u: number) => page.evaluate(`go({ p: LIB.files.find(f => f.title === ${JSON.stringify(t)}).path, u: ${u} })`);
  const unit = page.locator('#crumbs2 [data-cu]');
  await open('חידושי בדיקה על יבמות', 2);
  expect(await page.evaluate('baseOfFile(LIB.files.find(f => f.title === "חידושי בדיקה על יבמות"))')).toBe('בבלי');
  await expect(unit).toContainText('סימן');
  await unit.click();
  expect(await labels(page)).toEqual(LET.slice(0, 4));
  await page.locator('#crPop .tc', { hasText: /^ד$/ }).click();
  await expect(unit).toHaveText('סימן ד');

  await open('ליקוטי בדיקה על יבמות', 0);
  await expect(unit).not.toHaveText('סימן ד');
  await unit.click();
  expect(await labels(page)).toEqual(['קפג', 'קפד', 'קפה', 'מא.', 'פג.', 'פה.', 'פו.', 'פו:', 'א', 'ב', 'ג']);
  await expect(page.locator('#crPop .crit', { hasText: 'פרק כל היד' })).toHaveCount(1);
  await page.locator('#crPop .tc', { hasText: 'פה.' }).click();
  await expect(unit).toHaveText('דף פ"ה');
  await unit.click();
  await expect(page.locator('#crPop .on')).toHaveText('פה.');
  await page.keyboard.press('Escape');

  // the tractate itself: its dapim, two sides each
  await open('יבמות', 1);
  await expect(unit).toHaveText('ב:');
  await unit.click();
  expect(await labels(page)).toEqual(['ב.', 'ב:', 'ג.', 'ג:', 'ד.', 'ד:']);
  await page.keyboard.press('Escape');

  await open('ספר חלקים', 0);
  await expect(unit).toContainText('הלכות אחת');
  await unit.click();
  expect(await page.locator('#crPop').innerText()).toMatch(/הלכות אחת[^]*הלכות שתים/);
});

test('the author\'s line is no place of its own, and words before a daf leave it a daf', async ({ page }) => {
  await openLibrary(page);
  const at = (t: string) => page.evaluate(`go({ p: LIB.files.find(f => f.title === ${JSON.stringify(t)}).path })`);
  const unit = page.locator('#crumbs2 [data-cu]'), name = page.locator('#tabs');
  await at('בית בדיקה על יבמות');
  await expect(unit).toHaveText('הקדמה');
  await expect(name).toContainText('הקדמה');
  await expect(page.locator('#content')).toContainText('רבנו פלוני לבית אלמוני');
  await unit.click();
  expect(await labels(page)).toEqual(['ב.', 'ב:', 'ג.', 'ג:', 'ד.', 'ד:']);
  await expect(page.locator('#crPop .crit')).toHaveText(['הקדמה']);
  await expect(page.locator('#crPop .on')).toHaveText('הקדמה');
  await page.keyboard.press('Escape');
  await expect(page.locator('#crumbs2 [data-cs="-1"]')).toBeDisabled();
  await page.locator('#crumbs2 [data-cs="1"]').click();
  await expect(unit).toHaveText('תלמוד ב.');
  // a true opening is a place, by its name; words that only look like numbers stay words
  await at('פתיחת בדיקה');
  await expect(unit).toHaveText('פתיחה');
  await unit.click();
  await expect(page.locator('#crPop .crit').first()).toHaveText('פתיחה');
  await expect(page.locator('#crPop .crit', { hasText: 'ערך' })).toHaveText(['ערך אב', 'ערך אד', 'ערך אה']);
  expect(await labels(page)).toEqual(['א', 'ב', 'ג', 'ד', 'ה', 'ו']);
  await expect(page.locator('#crPop .crpart')).toHaveText(['שו"ת בדיקה']);
});

test('a daf is written by its letter and its side alone, in the path, the tab and the text', async ({ page }) => {
  await openLibrary(page);
  const at = (u: number) => page.evaluate(`go({ p: LIB.files.find(f => f.title === 'דפי בדיקה על יבמות').path, u: ${u} })`);
  const unit = page.locator('#crumbs2 [data-cu]');
  for (const [u, name] of [[1, 'ב.'], [2, 'ב:'], [3, 'ג.'], [4, 'ג:'], [5, 'דף ד. דיבור ארוך']] as const) {
    await at(u);
    await expect(unit).toHaveText(name);
  }
  await at(3);
  await expect(page.locator('#tabs')).toContainText('דפי בדיקה על יבמות ג.');
  await expect(page.locator('#content')).toContainText('דברים על דף ג ע"א');   // the book's own words are as they were
  await expect(page.locator('#content .ph2', { hasText: /^ג\.$/ })).toHaveCount(1);
  await unit.click();
  expect(await labels(page)).toEqual(['ב.', 'ב:', 'ג.', 'ג:']);
  expect(await page.evaluate("(() => { const f = LIB.files.find(f => f.title === 'דפי בדיקה על יבמות'), b = CACHE.get(f.id); return citeOf(f, b, b.units[3].start + 1); })()")).toContain('ע"א');
});
