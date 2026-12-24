// The line of forms under the search box (reader/src/92-search-basic.ts): before a search it says what the engine
// expects to find ("ימצא גם", `search_forms`), after a smart search what was found ("נמצא גם"). The engine's answer
// about what it expects may come after the search itself has ended — a busy computer —, and then it must not be
// written over what was found.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'שורת הצורות המאוחרת');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'הלכות נרות.txt'), [
    '<h1>הלכות נרות</h1>', '<h2>סימן א</h2>',
    'מצוה להדליק נרות חנוכה ברחוב העיר.',
    'ואי אפשר להדליק נר חנוכה ברחוב מפני הרוח.',
    'שורה שאין בה דבר מכל זה.',
  ].join('\n') + '\n');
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
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 1);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
}

test('what the engine expects to find, answered late, is never written over what the search found', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sHow [data-how=smart]').click();
  // the search takes longer than the moment the line waits before it asks what to expect, and the answer to that
  // is held back until the search has long ended
  await page.route('**/api/corpus_hits', async route => {
    await new Promise(done => setTimeout(done, 500));
    await route.continue();
  });
  let late = 0;
  await page.route('**/api/search_forms', async route => {
    await new Promise(done => setTimeout(done, 1500));
    late++;
    await route.continue();
  });
  const was = await page.evaluate(() => SRCH.run || 0);
  await page.locator('#sBasic').fill('נרות חנוכה');
  await page.locator('#sGo').click();
  await page.waitForFunction(r => (SRCH.run || 0) > r && !SRCH.running && !!SRCH.stat, was, { timeout: 30_000 });
  const line = page.locator('#sEx');
  await expect(line).toContainText('נמצא גם');
  await expect(line).toContainText('נר');
  // the held answer comes now, and the line stays as it is
  await expect.poll(() => late, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(400);
  await expect(line).toContainText('נמצא גם');
  await expect(line).not.toContainText('ימצא גם');
  await expect(line).toHaveClass(/found/);
});
