// "מי מביא" (reader/src/97-who-cites.ts, whocites.rs): under the places whose reference in brackets points to a
// verse, the places that cite it in words, without brackets — by the book's name or a short form of it and the
// numbers, "פרק" and "פסוק" between them —, found by the engine's index; another verse's citation is not among them.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');

test('a verse: the places in brackets, and those that cite it in words', async ({ page }) => {
  const dir = join(lib.base, 'מי מביא');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'בראשית.txt'), '<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא אלהים\nוהארץ היתה תהו\nויאמר אלהים יהי אור\nוירא אלהים את האור\n');
  writeFileSync(join(dir, 'חידושי תורה.txt'), '<h1>חידושי תורה</h1>\n<h2>פרק א</h2>\nכמו שכתוב בבראשית פרק א פסוק ג יהי אור\nועיין בר\' א, ג שם\nואילו בראשית א, ד מדבר על דבר אחר\nוכן (בראשית א, ג) בסוגריים\n');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 2);
  await page.waitForFunction('!!FAST.st && FAST.st.ready && !FAST.st.pending', null, { timeout: 60_000 });
  const path = await page.evaluate<string>(`(async () => { const f = LIB.files.find(x => x.title === 'בראשית'); await BOOKENG.citedLoad(f); return f.path; })()`);
  await page.evaluate(p => go({ p, u: 0 }), path);
  await page.waitForFunction('ST.bookId != null && CACHE.has(ST.bookId)');
  await page.evaluate('(() => { const b = CACHE.get(ST.bookId); openSources(LIB.files[ST.bookId], b, b.E.find(e => e.ord === 3)); })()');
  await expect(page.locator('#panel.open #srcl .res')).toHaveCount(1);
  await expect(page.locator('#srcl .res')).toContainText('בסוגריים');
  const more = page.locator('#wcList .res');
  await expect(more).toHaveCount(2);
  await expect(more.first()).toContainText('פסוק');
  await expect(more.first().locator('mark').first()).toBeVisible();
  await expect(more.nth(1)).toContainText('עיין');
  await expect(page.locator('#wcBox .wchead')).toContainText('2 מקומות');
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/who-cites.png' });
  await more.first().click();
  await expect(page).toHaveURL(/l=2/);
});
