// The program opened from another one (87-outside.ts): the links of the search and of the library, and the choice of
// the keys that work from any program.
import { test, expect, type Page } from '@playwright/test';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');

async function openLibrary(page: Page) {
  const answers = [lib.openPack];
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'בראשית'));
}
const open = (page: Page, url: string) => page.evaluate(u => linkOpen(u), url);

test('a link of another program opens the search with its words, and the library with a name', async ({ page }) => {
  await openLibrary(page);

  // the words as a macro may write them: as they are, with no %-signs
  expect(await open(page, 'eshkolot://search?q=בנוסח\r\n החבילה')).toBe(true);
  await expect(page.locator('#sBasic')).toHaveValue('בנוסח החבילה');
  await page.waitForFunction(() => (SRCH.total ?? 0) > 0);
  // what the browser and Windows may make of the address
  expect(await open(page, 'ESHKOLOT://search/?q=' + encodeURIComponent('השמים'))).toBe(true);
  await expect(page.locator('#sBasic')).toHaveValue('השמים');

  // the library, over the settings and all; a name filters it
  await page.evaluate(() => openSettings('keys'));
  expect(await open(page, 'eshkolot://library?q=' + encodeURIComponent('בראשית'))).toBe(true);
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  await expect(page.locator('#libfilter')).toBeFocused();
  await expect(page.locator('#libfilter')).toHaveValue('בראשית');
  await expect(page.locator('#tree')).toContainText('בראשית');

  // with no words the search comes up as it was, its box ready for typing
  expect(await open(page, 'eshkolot://search')).toBe(true);
  await expect(page.locator('#sBasic')).toBeFocused();
  await expect(page.locator('#sBasic')).toHaveValue('השמים');
  expect(await open(page, 'eshkolot://library/')).toBe(true);
  await expect(page.locator('#libfilter')).toBeFocused();

  // words marked in another program, with what a text has around them: only the words are searched
  expect(await open(page, 'eshkolot://search?sel=1&q=' + encodeURIComponent('"בְּרֵאשִׁית, בָּרָא" [א] (בראשית א, א):'))).toBe(true);
  await expect(page.locator('#sBasic')).toHaveValue('בראשית ברא');
  expect(await page.evaluate(() => [outsideWords('(ברכות ב.)', 'search'), outsideWords('אמר ר\' יוחנן: רמב"ם', 'search'), outsideWords('(ברכות ב.)', 'library')])).toEqual(['ברכות ב', 'אמר ר\' יוחנן רמב"ם', 'ברכות ב.']);
  expect(await open(page, 'eshkolot://library?sel=1&q=' + encodeURIComponent('(בראשית א, א)'))).toBe(true);
  await expect(page.locator('#libfilter')).toHaveValue('בראשית א, א');
  await expect(page.locator('#tree .bfref')).toBeVisible();

  // nothing else is taken for one, and a long text is held
  expect(await page.evaluate(() => [outsideParse('eshkolot://open?w=x'), outsideParse('https://search?q=x'), outsideParse('eshkolot://searching?q=x')])).toEqual([null, null, null]);
  expect(await page.evaluate(() => outsideParse('eshkolot://search?q=' + 'א'.repeat(5000))?.q.length)).toBe(400);
});

test('the keys from any program are chosen in the settings, never a key of other programs', async ({ page }) => {
  await openLibrary(page);
  await page.evaluate(() => openSettings('keys'));
  const btn = page.locator('.keybtn[data-key="any-lib"]');
  await expect(btn).toContainText('בלי קיצור');

  await btn.click();
  await page.keyboard.press('KeyL');
  await expect(page.locator('#toast')).toContainText('Ctrl');
  await page.keyboard.press('Control+KeyL');
  expect(await page.evaluate(() => S.keys?.['any-lib'])).toBeUndefined();
  await page.keyboard.press('Control+Alt+ArrowUp');
  expect(await page.evaluate(() => S.keys?.['any-lib'])).toBeUndefined();
  await page.keyboard.press('Control+Alt+KeyL');
  await expect(btn).toContainText('Ctrl + Alt + L');
  expect(await page.evaluate(() => S.keys?.['any-lib'])).toEqual(['Ctrl+Alt+KeyL']);

  // one that another program holds is said beside it
  await page.evaluate(() => { ANYK.taken = ['library']; setRedraw(); });
  await expect(page.locator('.keyctl', { has: btn }).locator('.keytaken')).toHaveText('תפוס על ידי תוכנה אחרת');

  // inside the program it works too
  await page.evaluate(() => setClose());
  await page.keyboard.press('Control+Alt+KeyL');
  await expect(page.locator('#libfilter')).toBeFocused();
});
