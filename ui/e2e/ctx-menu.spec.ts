// The right click (reader/src/91-ctx-plain.ts): the browser's own menu never shows outside a box one types in.
// On a line of a book the line is selected and the menu of selected text opens; elsewhere a short menu of the tab.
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
/** the right click itself: was the browser's menu cancelled? */
const rightClick = (page: Page, sel: string) => page.evaluate(s => {
  const el = document.querySelector(s); if (!el) throw new Error('no ' + s);
  const b = el.getBoundingClientRect();
  return !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
}, sel);

test('a right click on a line selects it and opens the menu of selected text', async ({ page }) => {
  await reader(page);
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0 })');
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  expect(await rightClick(page, '#content [data-i]:nth-of-type(2)')).toBe(true);
  await expect(page.locator('#ctx.ctx2 [data-a="copysrc"]')).toBeVisible();
  await expect(page.locator('#ctx.ctx2 .ctxhl')).toBeVisible();
  const sel = await page.evaluate<string>('String(getSelection()).trim()');
  const line = await page.evaluate<string>('document.querySelector("#content [data-i]:nth-of-type(2)").textContent.trim()');
  expect(sel.length).toBeGreaterThan(3);
  expect(line).toContain(sel.slice(0, 5));
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-line.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#ctx')).toBeHidden();
});

test('elsewhere: back, forward and a new tab, never the browser menu; a box one types in keeps its own', async ({ page }) => {
  await reader(page);
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0 })');
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 1 })');
  await page.waitForFunction('ST.unit === 1');
  expect(await rightClick(page, '#navrow')).toBe(true);
  const rows = page.locator('#ctx.ctx2 button');
  await expect(rows.filter({ hasText: 'חזרה' })).toBeEnabled();
  await expect(rows.filter({ hasText: 'קדימה' })).toBeDisabled();
  await expect(rows.filter({ hasText: 'הוספת סימניה' })).toBeVisible();
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-place.png' });
  await rows.filter({ hasText: 'חזרה' }).click();
  await page.waitForFunction('ST.unit === 0');
  // a tab: its own rows
  expect(await rightClick(page, '#tabs [data-t]')).toBe(true);
  await expect(page.locator('#ctx.ctx2 button').filter({ hasText: 'שכפול הלשונית' })).toBeVisible();
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-tab.png' });
  const tabs = await page.evaluate<number>('S.tabs.length');
  await page.locator('#ctx.ctx2 button').filter({ hasText: 'שכפול הלשונית' }).click();
  await page.waitForFunction(n => (S.tabs || []).length === n + 1, tabs);
  // a box one types in: the browser's own menu (cut, copy, paste)
  await page.evaluate('openSearch("book")');
  expect(await rightClick(page, '#sq')).toBe(false);
});
