// While a pack's ready index is still of the format before (every library until its next update brings the new
// index), a search of words reads the pack's candidate lines one by one: tens of seconds on every core for a large
// library. So the words are not searched while they are typed there, only when the user asks (Enter, or a change of
// the form). The engine's answer is made to say `legacy` here, and the requests of the slow search are counted.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'חיפוש באינדקס ישן');
  mkdirSync(dir, { recursive: true });
  for (let b = 1; b <= 3; b++) writeFileSync(join(dir, `ספר ${b}.txt`), `<h1>ספר ${b}</h1>\n<h2>פרק א</h2>\nמצות נר חנוכה איש וביתו\nוהמהדרין נר לכל אחד ואחד\n`);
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
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 3);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 120_000 });
  await page.goto(READER + '#search=1');
  await expect(page.locator('#sBasic')).toBeVisible();
}

test('with an index of the format before, typing waits for Enter; Enter and a change of the form search', async ({ page }) => {
  await openLibrary(page, folder());
  let slow = 0;
  let old = true;
  let lag = 0;
  await page.route('**/api/corpus_hits', async route => {
    if (lag) await new Promise(r => setTimeout(r, lag));
    const res = await route.fetch();
    const body: { legacy?: boolean } = await res.json();
    if (old) body.legacy = true;
    await route.fulfill({ response: res, json: body });
  });
  await page.route('**/api/corpus_find', async route => { slow++; await route.continue(); });

  // typing: the index is asked (so it is known at once when the new index has come), the slow search is not run
  await page.locator('#sBasic').pressSequentially('נר חנוכה', { delay: 20 });
  await expect(page.locator('#sStat .srn1')).toHaveText(/Enter לחיפוש/);
  await page.waitForFunction(() => !SRCH.running);
  expect(slow).toBe(0);
  await expect(page.locator('#sSide .sr, #srchPane .sr')).toHaveCount(0);

  // Enter: the whole search, the slow part too
  await page.locator('#sBasic').press('Enter');
  await page.waitForFunction(() => !SRCH.running && /תוצאות/.test(SRCH.stat || ''), null, { timeout: 30_000 });
  expect(slow).toBeGreaterThan(0);
  await expect(page.locator('#srchPane .sr').first()).toBeVisible();

  // a change of the form is asked for by the user too: it searches again
  const before = slow;
  await page.locator('#sHow [data-how=exact]').click();
  await expect.poll(() => slow).toBeGreaterThan(before);
  await page.waitForFunction(() => !SRCH.running && /תוצאות/.test(SRCH.stat || ''), null, { timeout: 30_000 });

  // more typing: the results on the screen stay with their tools, and nothing slow runs
  const now = slow;
  await page.locator('#sBasic').pressSequentially(' איש', { delay: 20 });
  await expect(page.locator('#sStat .srn1')).toHaveText(/Enter לחיפוש/);
  expect(slow).toBe(now);
  await expect(page.locator('#srchPane .sr').first()).toBeVisible();
  await expect(page.locator('#srExp')).toBeEnabled();
  // typed at a person's pace, each key's search taking the place of one still waiting for the index: the same
  lag = 350;
  await page.locator('#sBasic').pressSequentially(' וביתו', { delay: 170 });
  await expect(page.locator('#sStat .srn1')).toHaveText(/Enter לחיפוש/);
  await page.waitForFunction(() => !SRCH.running);
  lag = 0;
  expect(slow).toBe(now);
  await expect(page.locator('#srchPane .sr').first()).toBeVisible();
  await expect(page.locator('#srExp')).toBeEnabled();

  // the new index has come: the words are searched while they are typed
  old = false;
  await page.locator('#sBasic').fill('');
  await page.locator('#sBasic').pressSequentially('מהדרין', { delay: 20 });
  await page.waitForFunction(() => !SRCH.running && /תוצאות/.test(SRCH.stat || '') && !!SRCH.live && SRCH.live.total === 3, null, { timeout: 30_000 });
  expect(slow).toBe(now);
});
