// Ctrl+W on the last tab (reader/src/80-shortcuts.js, the action closetab): it closes it as its ✕ does,
// a home tab taking its place; a lone home tab is left as it is.
import { test, expect, type Page } from '@playwright/test';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

/** the reader with the test library open (set up here when this file runs alone) */
async function reader(page: Page) {
  const answers = [lib.lib, lib.second];
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.waitForFunction('!!document.querySelector("#welcome") || (LIB.ready && LIB.files.length > 0)');
  if (await page.locator('#welcome #fxAdd').count()) {
    for (let n = 0; n < 2; n++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');
}
const tabs = (page: Page) => page.evaluate<[number, number, boolean]>('[S.tabs.length, S.tabIdx, !!S.tabs[S.tabIdx].params.p]');

test('Ctrl+W closes the last tab too, and a home tab takes its place', async ({ page }) => {
  await reader(page);
  await page.evaluate('S.tabs = [{ params: {} }]; S.tabIdx = 0; save(); go({})');
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0 })');
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  await expect.poll(() => tabs(page)).toEqual([1, 0, true]);
  await page.keyboard.press('Control+KeyW');
  await expect.poll(() => tabs(page)).toEqual([1, 0, false]);
  await expect(page.locator('#content [data-i]')).toHaveCount(0);
  // the closed book can be opened again
  await page.keyboard.press('Control+Shift+KeyT');
  await expect.poll(() => page.evaluate<boolean>('S.tabs.some(t => !!t.params.p)')).toBe(true);
});
