// The list that chooses the commentaries (mgPicker, 82-mg-view.js): the hasidic books, which the library keeps under
// חסידות, are a group of their own in it, whatever their era; a commentary on a book that is itself there stays by its era.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'קבוצת חסידות');
const book = (title: string) => `<h1>${title}</h1>\n<h2>פרק א</h2>\n${Array.from({ length: 6 }, (_, i) => `שורה ${i + 1} של ${title} ובה כמה מילים`).join('\n')}\n`;

test.beforeAll(() => {
  const files: [string, string][] = [['תורה', 'בראשית'], ['תורה/אחרונים', 'מלבים על בראשית'], ['חסידות', 'דברי הרב על בראשית'], ['חסידות', 'ליקוטי הרב'], ['חסידות/אחרונים', 'ביאור על ליקוטי הרב'], ['תורה/ראשונים', 'חזקוני']];
  for (const [d, t] of files) { mkdirSync(join(dir, d), { recursive: true }); writeFileSync(join(dir, d, `${t}.txt`), book(t)); }
});

test('the hasidic commentaries are a group of their own in the list of commentaries', async ({ page }) => {
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'בראשית' && f.children.length === 2)`);
  await page.evaluate(`go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0 })`);
  await page.locator('#mg2pick').click();
  const group = (name: string) => page.locator('.mgpop .mgpg', { hasText: new RegExp(`^\\s*${name}`) });
  await expect(group('חסידות')).toContainText('דברי הרב');
  await expect(group('חסידות')).not.toContainText('מלבים');
  await expect(group('אחרונים')).toContainText('מלבים');
  expect(await page.evaluate(`mgEra(LIB.files.find(f => f.title === 'ביאור על ליקוטי הרב'))`)).toBe('אחרונים');
  // a commentary on several books has no one base text: its era is its folder's
  expect(await page.evaluate(`(() => { const f = LIB.files.find(f => f.title === 'חזקוני'); return [f.target ?? null, mgEra(f)]; })()`)).toEqual([null, 'ראשונים']);
});
