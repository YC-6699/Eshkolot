// A search never says "nothing found" for what is there: a line whose words stand between wide spaces (a
// non-breaking space, a thin one) is found and shown — the snippet once began inside such a space, the engine's
// command failed, and the panel said "לא נמצאו תוצאות" — and when the engine cannot answer at all, the panel says
// that the search failed (reader/src/13-search-engine.js, crates/okcore/src/rsearch.rs, api.rs).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'חיפוש שאינו נכשל');
  mkdirSync(dir, { recursive: true });
  const words = Array.from({ length: 20 }, (_, i) => `מילה${i + 1}`);
  const lines = ['\u00a0', '\u2004', '\u2009'].map(sp => [...words, 'אבגדה'].join(sp));
  writeFileSync(join(dir, 'רווחים רחבים.txt'), `<h1>רווחים רחבים</h1>\n<h2>פרק א</h2>\n${lines.join('\n')}\nשורה רגילה עם אבגדה בסופה.\n`);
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
  await expect(page.locator('#sBasic')).toBeVisible();
}

test('a line whose words stand between wide spaces is found, and a search the engine cannot answer says so', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sBasic').fill('אבגדה');
  await page.locator('#sGo').click();
  await page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
  await expect(page.locator('#srchPane .sr')).toHaveCount(4);
  // each snippet begins in the middle of its line (the panel shows the words nearest the one found)
  const snips = await page.locator('#srchPane .sr').allInnerTexts();
  expect(snips.filter(t => /…[^\n]*מילה20\s+אבגדה$/.test(t))).toHaveLength(3);

  // the engine fails: the panel says the search failed
  await page.route('**/api/corpus_hits', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'תקלה פנימית בפקודה corpus_hits' }) }));
  await page.locator('#sBasic').fill('מילה3');
  await page.locator('#sGo').click();
  await expect(page.locator('#sStat .srn1')).toHaveText('החיפוש נכשל. אפשר לנסות שוב');
  await expect(page.locator('#srchPane .sr')).toHaveCount(0);
  expect(await page.evaluate(() => SRCH.running)).toBe(false);
  // and the next search, which the engine answers, is shown as always
  await page.unroute('**/api/corpus_hits');
  await page.locator('#sBasic').fill('אבגדה');
  await page.locator('#sGo').click();
  await page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
  await expect(page.locator('#srchPane .sr')).toHaveCount(4);
});
