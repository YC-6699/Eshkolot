// The smart search of the basic box (reader/src/92-search-basic.ts; the engine: stem.rs, rsearch.rs): the switch of
// three — exact / with additions / smart —, a plural typed found in the singular and other forms of a root, a line
// that lacks one of the words said so ("3 מתוך 4 מילים") in the list and in the lines view, the words that ask and
// join left out, the distance and the order resting in their places, and a form taken out of the forms found.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'החיפוש החכם');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'הלכות חנוכה.txt'), [
    '<h1>הלכות חנוכה</h1>', '<h2>סימן א</h2>',
    'מצוה להדליק נרות חנוכה ברחוב העיר.',
    'ואי אפשר להדליק נר חנוכה ברחוב מפני הרוח.',
    'מדליקין נרות של חנוכה ברחוב.',
    'היוצא להדליק נרות חנוכה בחוץ.',
    'להדליק נרות של שבת.',
    'המנורה של חנוכה עומדת ברחוב ומדליקים בה.',
  ].join('\n') + '\n');
  writeFileSync(join(dir, 'ספר שני.txt'), '<h1>ספר שני</h1>\n<h2>פרק א</h2>\nבראשית ברא אלהים.\nשורה בלי כלום.\n');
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
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 2);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
}
const search = async (page: Page, words: string) => {
  await page.locator('#sBasic').fill(words);
  await page.locator('#sGo').click();
  await page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
};
const done = (page: Page) => page.waitForFunction(() => !SRCH.running && /תוצאות/.test(SRCH.stat || ''), null, { timeout: 30_000 });
/** a change of the form searches again: the search it begins is waited for */
const again = async (page: Page, act: () => Promise<void>) => {
  const run = await page.evaluate(() => SRCH.run || 0);
  await act();
  await page.waitForFunction(r => (SRCH.run || 0) > r && !SRCH.running && /תוצאות/.test(SRCH.stat || ''), run, { timeout: 30_000 });
};
/** the results shown: each one's found words (its marks) and what it says it lacks */
const rows = (page: Page) => page.locator('#sMain .sr').evaluateAll(els => els.map(e => ({
  marks: Array.from(e.querySelectorAll('mark')).map(m => m.textContent || '').join(' | '),
  lack: e.querySelector('.srlack')?.textContent || '',
})));

test('the switch of three, and what the smart search finds beyond the additions', async ({ page }) => {
  await openLibrary(page, folder());
  await expect(page.locator('[data-smode=basic]')).toHaveText('בסיסי');
  await expect(page.locator('#sHow button')).toHaveText(['מדויק', 'עם תוספות', 'חכם']);
  await expect(page.locator('#sBasic')).toHaveAttribute('placeholder', 'מילים או שאלה');
  // with additions: every word, near one another — the plural typed is not found in the singular
  await search(page, 'להדליק נרות חנוכה ברחוב');
  expect((await rows(page)).map(r => r.marks)).toEqual(['להדליק נרות חנוכה ברחוב']);
  // smart: the same line first, then the singular, another form of the root, and a line that lacks a word
  await again(page, () => page.locator('#sHow [data-how=smart]').click());
  await expect(page.locator('#sHow [data-how=smart]')).toHaveClass(/on/);
  const got = await rows(page);
  expect(got[0]).toEqual({ marks: 'להדליק נרות חנוכה ברחוב', lack: '' });
  expect(got[1]).toEqual({ marks: 'להדליק נר חנוכה ברחוב', lack: '' });
  expect(got.map(r => r.marks)).toContain('מדליקין נרות | חנוכה ברחוב');
  expect(got.find(r => r.marks === 'להדליק נרות חנוכה')?.lack).toBe('3 מתוך 4 מילים');
  // two of four words are no result
  expect(got.some(r => /שבת/.test(r.marks))).toBe(false);
  expect(await page.evaluate(() => (SRCH.q?.terms ?? []).map(t => [t.text, !!t.stem]))).toEqual([['להדליק', true], ['נרות', true], ['חנוכה', true], ['ברחוב', true]]);
  // the distance and the order rest in their places, and so do the additions (the smart search has them all)
  await expect(page.locator('#sDist')).toBeDisabled();
  await expect(page.locator('#sOrd')).toBeDisabled();
  await expect(page.locator('#sAdd')).toHaveClass(/off/);
  // the line of forms says what was found beside the words typed
  await expect(page.locator('#sEx')).toContainText('נמצא גם');
  await expect(page.locator('#sEx')).toContainText('נר');
  // a word made exact by its tag has no other forms
  await again(page, () => page.locator('#sTags .sbtag', { hasText: 'נרות' }).click());
  expect((await rows(page)).some(r => r.marks === 'להדליק נר חנוכה ברחוב')).toBe(false);
  await again(page, () => page.locator('#sTags .sbtag', { hasText: 'נרות' }).click());
  // the lines view says the same of a line that lacks a word
  await page.evaluate(() => { S.kwic = true; });
  await again(page, () => page.locator('#sGo').click());
  await expect(page.locator('#sMain table.kwic tr .srlack')).toHaveText(['3/4']);
  await expect(page.locator('#sMain table.kwic tr .srlack')).toHaveAttribute('title', 'לא נמצאה בשורה: ברחוב');
  await page.evaluate(() => { S.kwic = false; });
  // back to the additions: the fields count again
  await again(page, () => page.locator('#sHow [data-how=add]').click());
  await expect(page.locator('#sDist')).toBeEnabled();
  expect((await rows(page)).map(r => r.marks)).toEqual(['להדליק נרות חנוכה ברחוב']);
});

test('the smart search leaves the joining words out, while typing and on Enter', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sHow [data-how=smart]').click();
  // typed: the box stays as it is, the words that ask and join are not searched
  await page.locator('#sBasic').pressSequentially('האם מותר להדליק נרות של חנוכה ברחוב', { delay: 5 });
  await done(page);
  await expect(page.locator('#sBasic')).toHaveValue('האם מותר להדליק נרות של חנוכה ברחוב');
  await expect.poll(() => page.evaluate(() => SRCH.live ? SRCH.live.args.q.terms.map(t => t.text) : [])).toEqual(['להדליק', 'נרות', 'חנוכה', 'ברחוב']);
  await done(page);
  await expect.poll(async () => (await rows(page))[0]).toEqual({ marks: 'להדליק נרות חנוכה ברחוב', lack: '' });
  // Enter: the box is written without them, and the line over the results says so
  await again(page, () => page.locator('#sBasic').press('Enter'));
  await expect(page.locator('#sBasic')).toHaveValue('להדליק נרות חנוכה ברחוב');
  await expect(page.locator('#sPrep .sbnote')).toContainText('בלי מילות השאלה והקישור: האם, מותר, של');
});

test('a form taken out of the forms the smart search found is found no more, and can be taken back', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sHow [data-how=smart]').click();
  await search(page, 'נרות חנוכה');
  expect((await rows(page)).some(r => /המנורה/.test(r.marks))).toBe(true);
  await page.locator('#srForms').click();
  const form = page.locator('.minewin .mineform', { hasText: 'המנורה' });
  await expect(form.locator('.mineroot')).toHaveText('שורש');
  await form.locator('input').uncheck();
  await again(page, () => page.locator('#mineGo').click());
  // still the smart search of the same words, without that form
  await expect(page.locator('#sHow [data-how=smart]')).toHaveClass(/on/);
  await expect(page.locator('#sBasic')).toHaveValue('נרות חנוכה');
  expect((await rows(page)).some(r => /המנורה/.test(r.marks))).toBe(false);
  expect((await rows(page)).some(r => r.marks === 'נר חנוכה')).toBe(true);
  // the form is listed, unticked, and comes back
  await page.locator('#srForms').click();
  const back = page.locator('.minewin .mineform', { hasText: 'המנורה' });
  await expect(back.locator('input')).not.toBeChecked();
  await back.locator('input').check();
  await again(page, () => page.locator('#mineGo').click());
  expect((await rows(page)).some(r => /המנורה/.test(r.marks))).toBe(true);
});
