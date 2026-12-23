// ראשי תיבות in the smart search (the engine's abbr.rs; reader/src/92-search-basic.ts, 97-search-mine.ts): an
// abbreviation typed finds the lines that write its reading out, words typed that are a reading find their
// abbreviation, and a reading the dictionary is not sure of is only offered in the forms window, searched once it
// is ticked there and no more once it is unticked.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'ראשי תיבות בחיפוש');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר הקיצורים.txt'), [
    '<h1>ספר הקיצורים</h1>', '<h2>סימן א</h2>',
    'ישראל אע"פ שחטא ישראל הוא.',
    'ישראל אף על פי שחטא ישראל הוא.',
    'ור"ח טבת מדליקין נרות.',
    'בראש חדש טבת מדליקין נרות.',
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
/** a search begun by `act` is waited for to its end */
const run = async (page: Page, act: () => Promise<void>) => {
  const was = await page.evaluate(() => SRCH.run || 0);
  await act();
  await page.waitForFunction(r => (SRCH.run || 0) > r && !SRCH.running && !!SRCH.stat, was, { timeout: 30_000 });
};
const search = (page: Page, words: string) => run(page, async () => {
  await page.locator('#sBasic').fill(words);
  await page.locator('#sGo').click();
});
/** the found words of each result shown (its marks), in the book's order */
const marks = async (page: Page) => (await page.locator('#sMain .sr').evaluateAll(els => els.map(e => Array.from(e.querySelectorAll('mark')).map(m => m.textContent || '').join(' | ')))).sort();

test('an abbreviation finds its reading, and a reading its abbreviation', async ({ page }) => {
  await openLibrary(page, folder());
  await page.evaluate(() => { S.srchSort = 'lib'; save(); });
  await page.locator('#sHow [data-how=smart]').click();
  await search(page, 'אע"פ שחטא');
  expect(await marks(page)).toEqual(['אע"פ שחטא', 'אף על פי שחטא']);
  await expect(page.locator('#sEx')).toContainText('נמצא גם');
  await expect(page.locator('#sEx')).toContainText('אף על פי');
  // the other way: the joining word inside the reading stays (על), and the abbreviation is found for the words
  await search(page, 'אף על פי שחטא');
  await expect(page.locator('#sBasic')).toHaveValue('אף על פי שחטא');
  expect(await marks(page)).toEqual(['אע"פ שחטא', 'אף על פי שחטא']);
  await expect(page.locator('#sEx')).toContainText('אע"פ');
  // with the additions only, an abbreviation is the word typed and no more
  await run(page, () => page.locator('#sHow [data-how=add]').click());
  await search(page, 'אע"פ שחטא');
  expect(await marks(page)).toEqual(['אע"פ שחטא']);
});

test('a reading the dictionary is not sure of is offered, and searched once it is chosen', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sHow [data-how=smart]').click();
  await search(page, 'ר"ח טבת');
  // (ר"ח has no root: רוח, כרחו are not its forms; and of the letters before it only those the dictionary counted
  // as safe: ו, never ב — ברח is a word)
  expect(await marks(page)).toEqual(['ור"ח טבת']);
  await expect(page.locator('#sEx')).toContainText('יש פענוחים נוספים');
  // the forms window lists the readings, unticked; one is ticked and searched
  await page.locator('#sEx').click();
  const row = page.locator('.minewin label.mineform', { hasText: 'ראש חדש' });
  await expect(row).toContainText('פענוח מסופק');
  await expect(row.locator('input')).not.toBeChecked();
  await row.locator('input').check();
  await run(page, () => page.locator('#mineGo').click());
  expect(await marks(page)).toEqual(['בראש חדש טבת', 'ור"ח טבת']);
  await expect(page.locator('#sEx')).toContainText('ראש חדש');
  // and taken out again
  await page.locator('#sEx').click();
  const on = page.locator('.minewin label.mineform', { hasText: 'ראש חדש' });
  await expect(on.locator('input')).toBeChecked();
  await on.locator('input').uncheck();
  await run(page, () => page.locator('#mineGo').click());
  expect(await marks(page)).toEqual(['ור"ח טבת']);
});
