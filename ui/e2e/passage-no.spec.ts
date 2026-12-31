// A commentary whose passages are numbered only by the headings before them (the Shach on Yoreh De'ah: "סעיף קטן ד"):
// its window beside the text, which shows no headings, shows the number at the head of each passage, as it shows the
// number a commentary writes in the passage itself; and the number is no word of the passage.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'מספרי קטעים');

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  writeFileSync(join(dir, 'תורה', 'במדבר.txt'), `<h1>במדבר</h1>\n<h2>פרק א</h2>\n${Array.from({ length: 4 }, (_, i) => `פסוק מספר ${i + 1} של הספר`).join('\n')}\n`);
  writeFileSync(join(dir, 'תורה', 'ספורנו על במדבר.txt'), '<h1>ספורנו על במדבר</h1>\n<h2>פרק א</h2>\n<h3>פסוק א</h3>\n<h4>סעיף קטן א</h4>\n<b>הקטע הראשון.</b> דברים\nהמשך הדברים\n<h4>סעיף קטן ב</h4>\n(ב) הקטע השני\n');
});

test('the number of each passage is shown at its head, once', async ({ page }) => {
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'במדבר' && f.children.length === 1)`);
  await page.evaluate(`go({ p: LIB.files.find(f => f.title === 'במדבר').path, u: 0, m: 'mg' })`);
  await page.locator('#baseText .v', { hasText: 'פסוק מספר 1' }).click();
  const lines = page.locator('#mg2 .mgc.tile .mgl');
  await expect(lines).toHaveCount(3);
  const drawn = await lines.evaluateAll(ls => ls.map(l => { const n = l.querySelector('.psgno'); return [n ? getComputedStyle(n, '::before').content : '', l.textContent]; }));
  expect(drawn).toEqual([['"(א) "', 'הקטע הראשון. דברים'], ['', 'המשך הדברים'], ['', '(ב) הקטע השני']]);
});
