// More of the tabs (reader/src/59-tabs-more.ts): dragging a tab to another place, a tab's colour, pinning,
// and the closing rows of the tab's menu — every option on the tab's right click.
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

/** three tabs, each a book of the library, the first one shown */
async function threeTabs(page: Page) {
  await page.evaluate(`(() => {
    const ps = LIB.files.filter(f => f.supported).slice(0, 3).map(f => ({ p: f.path, u: 0 }));
    S.tabs = ps.map(p => ({ params: p, title: '' })); S.tabIdx = 0; save(); go(ps[0]);
  })()`);
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(3);
}
const paths = (page: Page) => page.evaluate<string[]>('S.tabs.map(t => t.params.p || "")');

const rightClick = (page: Page, sel: string) => page.evaluate(s => {
  const el = document.querySelector(s); if (!el) throw new Error('no ' + s);
  const b = el.getBoundingClientRect();
  return !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
}, sel);
const row = (page: Page, text: string) => page.locator('#ctx.ctx2 button').filter({ hasText: text });

test('a tab is dragged to another place in the row', async ({ page }) => {
  await reader(page);
  await threeTabs(page);
  const before = await paths(page);
  const first = page.locator('#tabs .tab[data-t="0"]'), last = page.locator('#tabs .tab[data-t="2"]');
  const a = await first.boundingBox(), b = await last.boundingBox();
  if (!a || !b) throw new Error('no tabs');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + (b.x - a.x) / 2, a.y + a.height / 2, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2 + (b.x - a.x) / 6, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => paths(page)).toEqual([before[1], before[2], before[0]]);
  // the tab shown is still the one that was shown (it moved with it), and the click that ended the drag opened nothing else
  expect(await page.evaluate<string>('S.tabs[S.tabIdx].params.p')).toBe(before[0]);
});

test('a tab gets a colour from its menu, and loses it', async ({ page }) => {
  await reader(page);
  await threeTabs(page);
  expect(await rightClick(page, '#tabs .tab[data-t="1"]')).toBe(true);
  await page.locator('#ctx.ctx2 .cpsw [data-k="blue"]').click();
  await expect.poll(() => page.evaluate<string>('S.tabs[1].color || ""')).toBe('blue');
  await expect(page.locator('#tabs .tab[data-t="1"]')).toHaveClass(/tcol/);
  expect(await rightClick(page, '#tabs .tab[data-t="1"]')).toBe(true);
  await expect(page.locator('#ctx.ctx2 .cpsw [data-k="blue"]')).toHaveClass(/on/);
  await page.locator('#ctx.ctx2 .cpsw .none').click();
  await expect.poll(() => page.evaluate<string>('S.tabs[1].color || ""')).toBe('');
});

test('a pinned tab stands first, stays when all are closed, and Ctrl+W closes it at a second press', async ({ page }) => {
  await reader(page);
  await threeTabs(page);
  const before = await paths(page);
  expect(await rightClick(page, '#tabs .tab[data-t="2"]')).toBe(true);
  await row(page, 'הצמדת הלשונית').click();
  await expect.poll(() => paths(page)).toEqual([before[2], before[0], before[1]]);
  const pinned = page.locator('#tabs .tab[data-t="0"]');
  await expect(pinned).toHaveClass(/pin/);
  await expect(pinned.locator('[data-close]')).toHaveCount(0);
  // close the others: the pinned one and the one clicked stay
  expect(await rightClick(page, '#tabs .tab[data-t="2"]')).toBe(true);
  await row(page, 'סגירת הלשוניות האחרות').click();
  await expect.poll(() => paths(page)).toEqual([before[2], before[1]]);
  // close all: the pinned one stays, and a home tab after it is shown
  expect(await rightClick(page, '#tabs .tab[data-t="1"]')).toBe(true);
  await row(page, 'סגירת כל הלשוניות').click();
  await expect.poll(() => paths(page)).toEqual([before[2], '']);
  expect(await page.evaluate<number>('S.tabIdx')).toBe(1);
  // Ctrl+W on the pinned tab: a notice first, then it closes
  await page.locator('#tabs .tab[data-t="0"]').click();
  await expect.poll(() => page.evaluate<number>('S.tabIdx')).toBe(0);
  await page.locator('#content').click({ position: { x: 5, y: 5 } }).catch(() => { /* the focus only */ });
  await page.keyboard.press('Control+KeyW');
  await expect(page.locator('#toast')).toContainText('מוצמדת');
  expect(await page.evaluate<number>('S.tabs.length')).toBe(2);
  await page.keyboard.press('Control+KeyW');
  await expect.poll(() => paths(page)).toEqual(['']);
  // unpin from the menu after opening it again
  await page.keyboard.press('Control+Shift+KeyT');
  await expect.poll(() => page.evaluate<boolean>('!!S.tabs[0].pin')).toBe(true);
  expect(await rightClick(page, '#tabs .tab[data-t="0"]')).toBe(true);
  await row(page, 'ביטול ההצמדה').click();
  await expect.poll(() => page.evaluate<boolean>('S.tabs.some(t => t.pin)')).toBe(false);
});
