// The advanced search (the search plan, stage 4: reader/src/95-search-adv.ts, crates/okcore/src/ssyntax.rs): one
// search in three forms kept alike — the line in Bar-Ilan's syntax, the list of the words with their options, the
// table —, opened by a double click on חיפוש; the narrow line of the panel's "מתקדם"; and the syntax in the basic box.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'חיפוש מתקדם');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר הנרות.txt'), '<h1>ספר הנרות</h1>\n<h2>פרק א</h2>\nמצות נר חנוכה איש וביתו.\nנר של חנוכה מדליקים בפתח.\nנרות שבת ונר חנוכה.\nונר של שבת קודם.\n<h2>פרק ב</h2>\nאהרן הכהן הדליק את המנורה.\nבראשיה ברא אלהים.\n');
  return dir;
}
async function openLibrary(page: Page) {
  const dir = folder();
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 1);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
}
const done = (page: Page) => page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
const found = (page: Page) => page.evaluate(() => SRCH.total || 0);

test('a double click on חיפוש opens the window; the line, the list and the table are one search', async ({ page }) => {
  await openLibrary(page);
  await page.locator('#tbSearch').dblclick();
  await expect(page.locator('.advwin')).toBeVisible();
  await expect(page.locator('#srchPane')).toBeVisible();
  // the line → the list
  await page.locator('#advQ').fill('#נר [1:3] חנוכה#');
  await expect(page.locator('.advrow')).toHaveCount(2);
  await expect(page.locator('.advw').first()).toHaveValue('נר');
  await expect(page.locator('.advrow').first().locator('input[data-o=pre]')).toBeChecked();
  await expect(page.locator('.advrow').nth(1).locator('input[data-o=suf]')).toBeChecked();
  await expect(page.locator('.advgap')).toHaveValue('3');
  await expect(page.locator('.advgn')).toHaveText('1 עד 3 מילים אחריה');
  // the list → the line
  await page.locator('.advrow').nth(1).locator('input[data-o=suf]').uncheck();
  await expect(page.locator('#advQ')).toHaveValue('#נר [1:3] חנוכה');
  // a word typed, Space to the next one, and Alt+N makes it "not in the line"
  await page.locator('.advw').nth(1).focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Space');
  await expect(page.locator('.advw')).toHaveCount(3);
  await page.keyboard.type('שבת');
  await page.keyboard.press('Alt+KeyN');
  await expect(page.locator('#advQ')).toHaveValue('#נר [1:3] חנוכה -שבת');
  // the table shows the same
  await page.locator('[data-advv=table]').click();
  await expect(page.locator('.advtable .advw')).toHaveCount(3);
  await expect(page.locator('.advtable td.isneg')).toHaveCount(7);
  // the ✕ is inside the word's box, and one box of the distance stands on the line between the two words
  const inside = await page.locator('.advtable .advwb').first().evaluate(b => {
    const x = need(b.querySelector('.advx'), 'the x').getBoundingClientRect(), w = need(b.querySelector('.advw'), 'the word').getBoundingClientRect();
    return x.left >= w.left && x.right < w.left + w.width / 2 && x.top >= w.top && x.bottom <= w.bottom;
  });
  expect(inside).toBe(true);
  await expect(page.locator('.advtable .advgap')).toHaveCount(1);
  const off = await page.locator('.advtable .advgap').evaluate(g => {
    const b = g.getBoundingClientRect(), c = need(g.closest('td'), 'its cell').getBoundingClientRect();
    return Math.abs((b.left + b.right) / 2 - c.left);
  });
  expect(off).toBeLessThan(3);
  const gap = page.locator('.advtable .advgap');
  await gap.fill('4'); await gap.press('Tab');
  await expect(page.locator('#advQ')).toHaveValue('#נר [1:4] חנוכה -שבת');
  await gap.fill('-2'); await gap.press('Tab');
  await expect(page.locator('#advQ')).toHaveValue('#נר [-2:-1] חנוכה -שבת');
  await gap.fill('1'); await gap.press('Tab');
  await expect(page.locator('#advQ')).toHaveValue('#נר חנוכה -שבת');
  // in one sentence
  await page.locator('input[name=advR][value=sent]').check();
  await expect(page.locator('#advQ')).toHaveValue('משפט: #נר חנוכה -שבת');
  // the search: the window closes, the results are in the panel
  await page.locator('#advQ').fill('נר [1:3] חנוכה -שבת');
  await page.locator('#advGo').click();
  await expect(page.locator('.advwin')).toHaveCount(0);
  await done(page);
  expect(await found(page)).toBe(2);   // "נר חנוכה", "נר של חנוכה"; not the line with שבת
  await expect(page.locator('#sAdvQ')).toHaveValue('נר [1:3] חנוכה -שבת');
});

test('the narrow line of "מתקדם" and the basic box take the syntax too; what is not understood is told', async ({ page }) => {
  await openLibrary(page);
  await page.goto(READER + '#search=1');
  // the basic box: a word typed exactly, right after the other (the syntax's way), not the box's additions
  await page.locator('#sBasic').fill('נר חנוכה {2}');
  await expect(page.locator('#sEx')).toContainText('בתחביר');
  await expect(page.locator('#sTags .sbtag')).toHaveCount(0);
  await page.locator('#sGo').click();
  await done(page);
  expect(await found(page)).toBe(2);
  await page.locator('#sBasic').fill('!אהרון');
  await page.locator('#sGo').click();
  await done(page);
  expect(await found(page)).toBe(1);
  // the mode מתקדם: its line, approximately
  await page.locator('[data-smode=adv]').click();
  await page.locator('#sAdvQ').fill('=בראשית');
  await page.locator('#sAdvQ').press('Enter');
  await done(page);
  expect(await found(page)).toBe(1);
  await page.locator('#sAdvQ').fill('נר$');
  await expect(page.locator('#sAdvNote')).toContainText('אינו מוכר');
  // the full window from there, with the line
  await page.locator('#sAdvQ').fill('פסקה: שבת נר');
  await page.locator('#sAdvOpen').click();
  await expect(page.locator('#advQ')).toHaveValue('פסקה: שבת נר');
  await expect(page.locator('input[name=advR][value=line]')).toBeChecked();
  await page.locator('#advHelpB').click();
  await expect(page.locator('#advHelp')).toContainText('מקורב');
  await page.keyboard.press('Escape');
  await expect(page.locator('.advwin')).toHaveCount(0);
});

test('where to search is chosen in the window itself, and only its search takes the choice', async ({ page }) => {
  await openLibrary(page);
  await page.locator('#tbSearch').dblclick();
  await page.locator('#advQ').fill('נר חנוכה');
  await expect(page.locator('#advCats')).toContainText('כל הספרייה');
  // the choice of books stands over the window; Esc closes it alone
  await page.locator('#advCats').click();
  await expect(page.locator('#pkTree')).toBeVisible();
  await page.locator('#pkQ').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel.open')).toHaveCount(0);
  await expect(page.locator('.advwin')).toBeVisible();
  await page.locator('#advCats').click();
  await page.locator('#pkQ').fill('הנרות');
  await page.locator('[data-hp]').first().uncheck();
  await page.locator('#pkQ').press('Escape');
  await expect(page.locator('#pkDrop')).toBeHidden();
  await page.locator('#pkOk').click();
  // nothing chosen: said, and the choice stays open
  await expect(page.locator('#pkTree')).toBeVisible();
  await page.locator('#pkAll').check();
  await page.locator('#pkOk').click();
  await expect(page.locator('#pkTree')).toBeHidden();
  await expect(page.locator('#advQ')).toHaveValue('נר חנוכה');
  // a ready scope: the window's own until its search runs
  await page.evaluate(() => { const f = LIB.files[0]; if (f) go({ p: f.path }); });
  await expect(page.locator('.advwin')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#tbSearch').dblclick();
  await page.locator('#advQ').fill('נר חנוכה');
  await page.locator('#advWhere [data-scope=book]').click();
  await expect(page.locator('#advCats')).toContainText('ספר הנרות ומפרשיו');
  await expect(page.locator('#sCats')).toContainText('כל הספרייה');
  await page.locator('#advGo').click();
  await done(page);
  await expect(page.locator('#sCats')).toContainText('ספר הנרות ומפרשיו');
  expect(await found(page)).toBe(1);   // right after it, as typed
});
