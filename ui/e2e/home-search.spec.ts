// The home page's search of a book by its name (reader/src/54-home.js): the library's names go to the engine once, when
// the box gets the focus, and Enter opens the book of what is written, also when the answer has not come yet.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');

async function openHome(page: Page, name: string) {
  const dir = join(lib.base, 'חיפוש בדף הבית', name);
  mkdirSync(dir, { recursive: true });
  for (const t of ['ספר ארוך', 'ספר שכן', 'חיבור אחר']) writeFileSync(join(dir, t + '.txt'), `<h1>${t}</h1>\n<h2>פרק א</h2>\nשורה של ${t}\n`);
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 3);
  await page.evaluate(() => { S.side = null; S.homeQ = 'b'; save(); frameApply(); go({}); });
  await expect(page.locator('#hmQi')).toBeVisible();
  // the engine's calls of the search are counted, and `window.__slow` holds an answer back
  await page.evaluate(`(() => {
    const call = DESK.call; window.__qk = { qk_index: 0, qk_find: 0 }; window.__slow = 0;
    DESK.call = async function (cmd) {
      if (cmd in window.__qk) { window.__qk[cmd]++; if (cmd === 'qk_find' && window.__slow) await new Promise(r => setTimeout(r, window.__slow)); }
      return call.apply(this, arguments);
    };
  })()`);
}
const calls = (page: Page) => page.evaluate<{ qk_index: number; qk_find: number }>('window.__qk');

test('the names of the library go to the engine once: at the focus, not again for every letter typed fast', async ({ page }) => {
  await openHome(page, 'פעם אחת');
  await page.locator('#hmQi').focus();
  await expect.poll(async () => (await calls(page)).qk_index).toBe(1);
  await page.locator('#hmQi').pressSequentially('ספר', { delay: 0 });
  await expect(page.locator('#hmQl li[data-i]')).toHaveCount(3);
  await page.locator('#hmQi').pressSequentially(' ארוך', { delay: 0 });
  await expect(page.locator('#hmQl li.on')).toContainText('ספר ארוך');
  expect((await calls(page)).qk_index).toBe(1);
});

test('Enter right after the last letter opens the book that is written, not the first of the list before it', async ({ page }) => {
  await openHome(page, 'אנטר');
  await page.locator('#hmQi').fill('ספר');
  await expect(page.locator('#hmQl li.on')).toContainText('ספר שכן');
  await page.evaluate('window.__slow = 500');
  await page.locator('#hmQi').fill('ספר ארוך');
  await page.locator('#hmQi').press('Enter');
  await page.waitForFunction(() => !!parseHash().p);
  expect(await page.evaluate(() => LIB.byPath.get(parseHash().p ?? '')?.title)).toBe('ספר ארוך');
});
