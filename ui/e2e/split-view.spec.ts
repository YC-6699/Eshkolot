// Split view (reader/src/57-split-view.ts): a tab shows two places side by side, the other one in a pane
// that is another copy of the reader in a frame; everything from the tab's right click.
import { test, expect, type Page, type Frame } from '@playwright/test';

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
const rightClick = (page: Page, sel: string) => page.evaluate(s => {
  const el = document.querySelector(s); if (!el) throw new Error('no ' + s);
  const b = el.getBoundingClientRect();
  return !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
}, sel);
const row = (page: Page, text: string) => page.locator('#ctx.ctx2 button').filter({ hasText: text });

/** the pane's frame, once its copy of the reader has its library */
async function pane(page: Page): Promise<Frame> {
  await expect(page.locator('#splitFrame')).toBeVisible();
  await expect.poll(() => page.frames().some(f => /[?&]split=1/.test(f.url()))).toBe(true);
  const f = page.frames().find(x => /[?&]split=1/.test(x.url()));
  if (!f) throw new Error('no pane');
  await f.waitForFunction('typeof LIB !== "undefined" && LIB.ready && LIB.files.length > 0 && !!window.okSplit', null, { timeout: 30_000 });
  return f;
}
const book = (title: string) => `LIB.files.find(f => f.title === ${JSON.stringify(title)}).path`;

test('a tab gets a pane beside it, which shares the user\'s data and changes sides', async ({ page }) => {
  await reader(page);
  await page.evaluate(`S.tabs = [{ params: {} }]; S.tabIdx = 0; save(); go({ p: ${book('בראשית')}, u: 0 })`);
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  expect(await rightClick(page, '#tabs .tab[data-t="0"]')).toBe(true);
  await row(page, 'תצוגה מפוצלת עם לשונית חדשה').click();
  const f = await pane(page);
  await expect(page.locator('body')).toHaveClass(/splitv/);
  // the pane has only the row under the tabs and the page
  await expect(f.locator('#top')).toBeHidden();
  await expect(f.locator('#nvSplit')).toBeVisible();
  // a book opened in the pane is the tab's pane
  await f.evaluate(`go({ p: LIB.files.find(f => f.title === "קונטרס הבדיקה").path, u: 0 })`);
  await f.waitForFunction('document.querySelectorAll("#content [data-i]").length > 0');
  await expect.poll(() => page.evaluate<string>('(S.tabs[0].split && S.tabs[0].split.params.p) || ""')).toContain('קונטרס הבדיקה');
  await expect(page.locator('#tabs .tab[data-t="0"]')).toHaveAttribute('title', /\|/);
  // what the pane changes is the window's, and what the window changes is the pane's
  await f.evaluate('S.srchHist = ["מהחלונית"]; save()');
  expect(await page.evaluate<string[]>('S.srchHist')).toEqual(['מהחלונית']);
  await page.evaluate('S.pageW = "a4"; save()');
  expect(await f.evaluate<string>('S.pageW')).toBe('a4');
  // the pane keeps no tabs of the window's
  expect(await page.evaluate<number>('S.tabs.length')).toBe(1);
  // the sides change
  expect(await rightClick(page, '#tabs .tab[data-t="0"]')).toBe(true);
  await row(page, 'החלפת הצדדים').click();
  await expect.poll(() => page.evaluate<string>('S.tabs[0].params.p || ""')).toContain('קונטרס הבדיקה');
  await expect.poll(() => f.evaluate<string>('S.tabs[0].params.p || ""')).toContain('בראשית');
  // a book from the library's list into the pane
  await page.evaluate(`splitOpen({ p: ${book('ספר נוסף')} })`);
  await expect.poll(() => f.evaluate<string>('S.tabs[0].params.p || ""')).toContain('ספר נוסף');
  await expect.poll(() => page.evaluate<string>('S.tabs[0].split.params.p || ""')).toContain('ספר נוסף');
  // two tabs again: the frame goes away
  expect(await rightClick(page, '#tabs .tab[data-t="0"]')).toBe(true);
  await row(page, 'הפרדה לשתי לשוניות').click();
  await expect.poll(() => page.evaluate<string[]>('S.tabs.map(t => t.params.p || "")')).toEqual([expect.stringContaining('קונטרס הבדיקה'), expect.stringContaining('ספר נוסף')]);
  await expect(page.locator('#splitFrame')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveClass(/splitv/);
});

test('another tab is put beside the one shown, the pane follows the tab shown, and closes', async ({ page }) => {
  await reader(page);
  await page.evaluate(`(() => { const a = { p: ${book('בראשית')}, u: 0 }, b = { p: ${book('קונטרס הבדיקה')}, u: 0 }, c = { p: ${book('ספר נוסף')}, u: 0 };
    S.tabs = [{ params: a }, { params: b }, { params: c }]; S.tabIdx = 0; save(); go(a); })()`);
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  expect(await rightClick(page, '#tabs .tab[data-t="1"]')).toBe(true);
  await row(page, 'הצגה לצד הלשונית הנוכחית').click();
  const f = await pane(page);
  await expect.poll(() => page.evaluate<number>('S.tabs.length')).toBe(2);
  await expect.poll(() => f.evaluate<string>('S.tabs[0].params.p || ""')).toContain('קונטרס הבדיקה');
  // another tab without a pane: the pane is put away, and comes back with its tab
  await page.locator('#tabs .tab[data-t="1"]').click();
  await expect(page.locator('body')).not.toHaveClass(/splitv/);
  await expect(page.locator('#splitPane')).toBeHidden();
  await page.locator('#tabs .tab[data-t="0"]').click();
  await expect(page.locator('body')).toHaveClass(/splitv/);
  // the keys of the tabs pressed in the pane are the window's
  await f.locator('#content').click({ position: { x: 5, y: 5 } }).catch(() => { /* the focus only */ });
  await page.keyboard.press('Control+KeyT');
  await expect.poll(() => page.evaluate<number>('S.tabs.length')).toBe(3);
  await page.locator('#tabs .tab[data-t="0"]').click();
  await expect(page.locator('body')).toHaveClass(/splitv/);
  // the pane's own button closes it
  await f.locator('#nvSplit').click();
  await f.locator('#ctx.ctx2 button').filter({ hasText: 'סגירת החלק הזה' }).click();
  await expect.poll(() => page.evaluate<boolean>('!!S.tabs[0].split')).toBe(false);
  await expect(page.locator('#splitFrame')).toHaveCount(0);
});
