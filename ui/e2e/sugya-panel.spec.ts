// The panel "מבנה הסוגיה" (reader/src/88-sugya.ts) slides in and out at the text's edge: never over the library's
// panel beside it, and opened again while it leaves it stays.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'מבנה הסוגיה');

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  const text = ['<h1>ספר הסוגיות</h1>', '<h2>פרק א</h2>'];
  for (let i = 1; i <= 40; i++) text.push(`שורה ${i} ובה מילים אחדות מן הגמרא ועוד מילים`);
  writeFileSync(join(dir, 'ספר הסוגיות.txt'), text.join('\n') + '\n');
});

/** The slide stopped in its middle: whether the panel is still over the text's edge, and what is seen beside it. */
const middle = (page: Page) => page.evaluate<{ past: boolean; over: boolean }>(`(() => {
  const run = SG_SLIDE.run;
  run.pause();
  run.currentTime = 60;
  const p = document.getElementById('sgPanel').getBoundingClientRect(), s = document.getElementById('side').getBoundingClientRect();
  const e = document.elementFromPoint(s.left + 8, p.top + p.height / 2);
  run.play();
  return { past: p.right > s.left + 8, over: !!(e && e.closest('#sgPanel')) };
})()`);

test('the panel of the sugya never passes over the library beside it', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'ספר הסוגיות')`);
  await page.evaluate(`S.side === 'lib' || document.getElementById('tbLib').click()`);
  await page.evaluate(`go({ p: LIB.files.find(f => f.title === 'ספר הסוגיות').path, u: 0, m: 'plain' })`);
  await expect(page.locator('#main .plain')).toBeVisible();
  await page.waitForTimeout(500);
  // (the panel is only for the Bavli of אשכולות, which the tests' library has not: the book here stands for it)
  const panel = page.locator('#sgPanel');
  const show = `document.body.classList.add('eshshas'); sgDraw(NAV.f, NAV.b);`;

  await page.evaluate(show);
  expect(await middle(page)).toEqual({ past: true, over: false });
  await expect(page.locator('body')).not.toHaveClass(/sgslide/);
  await expect(panel).toBeVisible();

  await page.evaluate('sgClose(false)');
  expect(await middle(page)).toEqual({ past: true, over: false });
  await expect(panel).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveClass(/sgslide/);

  // opened again while it leaves: it stays
  await page.evaluate(show);
  await page.evaluate(`sgClose(false); ${show}`);
  await page.waitForTimeout(500);
  await expect(panel).toBeVisible();
});
