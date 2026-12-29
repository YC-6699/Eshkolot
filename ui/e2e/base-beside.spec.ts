// The text a commentary was written on, beside the commentary open as a book (85-base-beside.ts): a window of its own,
// first by the text, with the verses the passage at hand is on (all of them, where a heading holds several); offered at
// the head of the list of texts by the book's name, and closed for good once the user closes it.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'טקסט ליד פירוש');

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  const verses = Array.from({ length: 8 }, (_, i) => `פסוק מספר ${i + 1} של הספר עצמו`);
  writeFileSync(join(dir, 'תורה', 'במדבר.txt'), `<h1>במדבר</h1>\n<h2>פרק א</h2>\n${verses.join('\n')}\n<h2>פרק ב</h2>\n${verses.map(v => v + ' בפרק שני').join('\n')}\n`);
  writeFileSync(join(dir, 'תורה', 'ספורנו על במדבר.txt'),
    '<h1>ספורנו על במדבר</h1>\n<h2>פרק א</h2>\n<h3>פסוקים א-ג</h3>\n<b>פתיחה.</b> דברי הפירוש על שלושת הפסוקים הראשונים\n<h3>פסוק ה</h3>\n<b>חמישי.</b> דברי הפירוש על הפסוק החמישי\n<h2>פרק ב</h2>\n<h3>פסוק ב</h3>\n<b>שני.</b> דברי הפירוש בפרק השני\n');
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'במדבר' && f.children.length === 1)`);
}
const comm = `LIB.files.find(f => f.title === 'ספורנו על במדבר')`;

test('a commentary opens as text; with the other texts its own text stands in a window, on the passage at hand', async ({ page }) => {
  await open(page);
  await page.evaluate(`go({ p: ${comm}.path, u: 0 })`);
  await expect(page.locator('.plain')).toContainText('דברי הפירוש על שלושת');
  await expect(page.locator('#mg2')).toHaveCount(0);
  await page.locator('[data-m5="mg"]').click();
  const win = page.locator('#mg2 .mgc.tile', { has: page.locator('.mgcn', { hasText: 'במדבר' }) });
  // a heading of several verses: all of them
  await page.locator('#baseText .v', { hasText: 'שלושת הפסוקים' }).click();
  await expect(win).toContainText('פסוק מספר 1 של');
  await expect(win).toContainText('פסוק מספר 3 של');
  await expect(win).not.toContainText('פסוק מספר 4 של');
  await page.locator('#baseText .v', { hasText: 'הפסוק החמישי' }).click();
  await expect(win).toContainText('פסוק מספר 5 של');
  await expect(win).not.toContainText('פסוק מספר 1 של');
  // another chapter: its own verse
  await page.evaluate(`go({ p: ${comm}.path, u: 1, m: 'mg' })`);
  await page.locator('#baseText .v', { hasText: 'בפרק השני' }).click();
  await expect(win).toContainText('פסוק מספר 2 של הספר עצמו בפרק שני');
});

test('at the head of the list under its name; closed it stays closed, and the list brings it back', async ({ page }) => {
  await open(page);
  await page.evaluate(`go({ p: ${comm}.path, u: 0, m: 'mg' })`);
  await page.locator('#baseText .v', { hasText: 'שלושת הפסוקים' }).click();
  const win = page.locator('#mg2 .mgc.tile', { has: page.locator('.mgcn', { hasText: 'במדבר' }) });
  await expect(win).toContainText('פסוק מספר 1 של');
  await page.locator('#mg2pick').click();
  const row = page.locator('.mgp .mgpl > .mgpr.base');
  await expect(row).toContainText('במדבר');
  await expect(row.locator('input')).toBeChecked();
  expect(await page.evaluate(`document.querySelector('.mgp .mgpl').firstElementChild.classList.contains('base')`)).toBe(true);
  await row.locator('input').uncheck();
  await page.keyboard.press('Escape');
  await expect(win).toHaveCount(0);
  expect(await page.evaluate('S.mgBaseOff')).toBe(true);
  // the other chapter, and the book opened again: still closed
  await page.evaluate(`go({ p: ${comm}.path, u: 1, m: 'mg' })`);
  await expect(page.locator('#baseText .v', { hasText: 'בפרק השני' })).toBeVisible();
  await expect(win).toHaveCount(0);
  await page.locator('#mg2pick').click();
  await expect(row.locator('input')).not.toBeChecked();
  await row.locator('input').check();
  await page.keyboard.press('Escape');
  await page.locator('#baseText .v', { hasText: 'בפרק השני' }).click();
  await expect(win).toContainText('פסוק מספר 2 של');
});

test('the line links know only the first line on a verse: the others, and a verse with no link, have their verse too', async ({ page }) => {
  await open(page);
  // (a map as the line links give it, put in the engine's place)
  const got = await page.evaluate(`(async () => {
    const text = LIB.files.find(f => f.title === 'במדבר'), f = ${comm};
    const E = [[1, 2], [1, 2], [1, 3]].map((addr, i) => ({ addr, ord: i === 1 ? 2 : 1, html: 'קטע' }));
    const b = { meta: f, depth: 2, units: [{ val: '1', start: 0, end: 3 }], E };
    const t = await loadBook(text.id, { quiet: true }), v = n => t.E.findIndex(e => lineKey(t, e) === '1#' + n);
    const m = new Map([['1', [{ key: '1.2#1', label: '', idx: [v(2)] }]]]);
    await baseMapSame(text.id, b, m);
    return m.get('1').map(x => [x.key, x.idx.map(i => lineKey(t, t.E[i]))]);
  })()`);
  expect(got).toEqual([['1.2#1', ['1#2']], ['1.2#2', ['1#2']], ['1.3#1', ['1#3']]]);
});
