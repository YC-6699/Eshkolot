// The source itself first (reader/src/93-source-first.ts; the owner's rule, Dec 30 2026, after "מה רבו מעשיך" showed the
// verse in Psalms after many who quote it): by relevance, in the library's order, by the generations and in the lines
// view; and the words of a source are all searched, "מה" too.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const VERSE = 'מה רבו מעשיך';

function folder(): string {
  const dir = join(lib.base, 'המקור ראשון');
  // (no quote mark in a name: Windows takes none in a file's name)
  const put = (section: string, name: string, lines: string[]): void => {
    mkdirSync(join(dir, section), { recursive: true });
    writeFileSync(join(dir, section, name + '.txt'), [`<h1>${name}</h1>`, '<h2>פרק א</h2>', ...lines].join('\n') + '\n');
  };
  put('תנך', 'תהילים', ['ברכי נפשי את יהוה.', 'מָֽה־רַבּ֬וּ מַעֲשֶׂ֨יךָ &thinsp;<b>׀</b> יְֽהוָ֗ה כֻּלָּ֣ם בְּחָכְמָ֣ה עָשִׂ֑יתָ׃']);
  // books that quote it, more than once, whose names and dates come before
  put('תנך', 'אבן עזרא על תהילים', ['מה רבו מעשיך, תמיהה.', 'ועוד אמר מה רבו מעשיך בלב.']);
  put('אגדה', 'אוצר הדרשות', ['פתח ואמר מה רבו מעשיך ה\' כולם בחכמה.', 'וכן מה רבו מעשיך.', 'שוב, מה רבו מעשיך.', 'מה רבו מעשיך.']);
  put('אגדה', 'רשי על המדרש', ['וזהו רבו מעשיך.', 'מה דין נר של חנוכה בפתח.', 'דין נר של חנוכה.']);
  return dir;
}
async function openLibrary(page: Page): Promise<void> {
  const dir = folder();
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 4);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
}
/** a search, and what it left out of the line typed */
const search = async (page: Page, words: string, how: string): Promise<string[]> => {
  await page.locator(`#sHow [data-how=${how}]`).click();
  await page.locator('#sBasic').fill(words);
  const run = await page.evaluate(() => SRCH.run || 0);
  await page.locator('#sBasic').press('Enter');
  await page.waitForFunction(r => (SRCH.run || 0) > r && !SRCH.running && !!SRCH.stat, run, { timeout: 30_000 });
  return page.evaluate(() => (SRCH.q?.terms ?? []).map(t => t.text));
};
const first = (page: Page) => page.locator('#sMain .sr').first();

test('the verse itself before those who quote it, in every order', async ({ page }) => {
  await openLibrary(page);
  for (const how of ['exact', 'add', 'smart']) {
    // "מה" is a word of the verse, not a question
    expect(await search(page, VERSE, how)).toEqual(['מה', 'רבו', 'מעשיך']);
    for (const by of ['rel', 'lib', 'date']) {
      await page.locator('#srSort').selectOption(by);
      expect(await page.evaluate(() => srGroups()[0]?.books[0]?.f.title), `${how}, ${by}`).toBe('תהילים');
      await expect(first(page)).toHaveAttribute('data-p', /תהילים\.txt$/);
    }
  }
  // by number the books are by their numbers, as asked
  await search(page, VERSE, 'exact');
  await page.locator('#srSort').selectOption('count');
  expect(await page.evaluate(() => srGroups()[0]?.books[0]?.f.title)).toBe('אוצר הדרשות');
  // the lines view follows the order chosen, whatever was kept there
  await page.evaluate(() => { S.kwic = true; S.kwicSort = 'date'; });
  for (const by of ['rel', 'lib', 'date']) {
    await page.locator('#srSort').selectOption(by);
    await expect(page.locator('.kwic tr').first()).toHaveAttribute('data-p', /תהילים\.txt$/);
    await expect(page.locator('[data-ks=""]')).toHaveClass(/pri/);
  }
  // its own order: by the word after the ones found; another order chosen above takes it away
  await page.locator('[data-ks=left]').click();
  await expect(page.locator('[data-ks=left]')).toHaveClass(/pri/);
  await page.locator('#srSort').selectOption('rel');
  await expect(page.locator('[data-ks=""]')).toHaveClass(/pri/);
});

test('the words on the two sides of a paseq are side by side, and a question is still a question', async ({ page }) => {
  await openLibrary(page);
  await search(page, 'רבו מעשיך יהוה כלם', 'exact');
  await expect(first(page)).toHaveAttribute('data-p', /תהילים\.txt$/);
  // (the paseq itself is no word found: a mark on each of its sides)
  await expect(first(page).locator('mark')).toHaveCount(2);
  await expect(first(page)).not.toContainText('thinsp');
  // no source says so: the word that asks is left out, but never of an exact search
  expect(await search(page, 'מה דין נר חנוכה', 'add')).toEqual(['נר', 'חנוכה']);
  expect(await search(page, 'מה דין נר חנוכה', 'exact')).toEqual(['מה', 'דין', 'נר', 'חנוכה']);
});
