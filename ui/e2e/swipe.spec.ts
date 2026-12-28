// A sideways swipe on the touchpad goes back and forward inside the tab (reader/src/89-swipe.ts).
import { test, expect, type Page } from '@playwright/test';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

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

/** A swipe as a touchpad sends it: small steps that grow, then its tail. `at` = the element under the mouse. */
const swipe = (page: Page, sign: 1 | -1, o: { size?: number; dy?: number; at?: string; tail?: boolean } = {}) => page.evaluate(async ({ sign, size, dy, at, tail }) => {
  const el = document.querySelector(at) ?? document.body;
  const steps = [3, 10, 25, 40, 50, 50, 45, 35].concat(tail ? [18, 12, 8, 5, 3, 2, 1, 1] : []);
  for (const s of steps) {
    el.dispatchEvent(new WheelEvent('wheel', { deltaX: sign * s * size, deltaY: dy, bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 10));
  }
}, { sign, size: o.size ?? 1, dy: o.dy ?? 0, at: o.at ?? '#main', tail: o.tail ?? true });
/** the unit shown (-1 = the home page), once its tab has it too: a place left before that is no step of the tab's way back */
const unit = (page: Page) => page.evaluate<number | null>(`(() => {
  const u = ST.bookId == null ? -1 : ST.unit, p = S.tabs[S.tabIdx].params;
  return u === (p.p ? +p.u || 0 : -1) ? u : null;
})()`);
const rest = (page: Page) => page.waitForTimeout(250);   // longer than the pause that ends a swipe

test.beforeEach(async ({ page }) => {
  await reader(page);
  const go = (u: number) => page.evaluate(`go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: ${u} })`);
  await page.evaluate('S.tabs = [{ params: {} }]; S.tabIdx = 0; delete S.swipe; save(); go({})');
  for (const u of [0, 1]) { await go(u); await expect.poll(() => unit(page)).toBe(u); }
});

test('the fingers to the right go back, one place a swipe, and to the left forward', async ({ page }) => {
  await swipe(page, -1);
  await expect.poll(() => unit(page)).toBe(0);
  await rest(page);
  expect(await unit(page)).toBe(0);   // the tail of the swipe is not another one
  await swipe(page, -1);
  await expect.poll(() => unit(page)).toBe(-1);
  await rest(page);
  await swipe(page, 1);
  await expect.poll(() => unit(page)).toBe(0);
});

test('the arrow comes in from the side, fills when it is enough, and goes away', async ({ page }) => {
  await swipe(page, -1, { size: 0.5, tail: false });
  await expect(page.locator('#swipeNav')).toHaveClass('l on');
  await expect(page.locator('#swipeNav')).toHaveClass('l');
  await rest(page);
  expect(await unit(page)).toBe(1);   // too short: nothing happened
  await swipe(page, -1, { tail: false });
  await expect.poll(() => unit(page)).toBe(0);
  await expect(page.locator('#swipeNav')).toHaveClass('l');
});

test('what is not such a swipe does nothing', async ({ page }) => {
  await swipe(page, -1, { dy: 40 });   // scrolling down, a little aside
  await rest(page);
  await swipe(page, 1);   // nowhere to go forward to
  await expect(page.locator('#swipeNav.on')).toHaveCount(0);
  await rest(page);
  await page.evaluate(() => {   // a thing that scrolls sideways keeps its own scrolling
    const box = document.createElement('div'); box.id = 'wide'; box.style.cssText = 'width:200px;overflow-x:auto';
    box.innerHTML = '<div style="width:900px">א</div>'; document.querySelector('#main')?.append(box);
  });
  await swipe(page, -1, { at: '#wide > div' });
  await rest(page);
  await page.evaluate(() => document.querySelector('#main')?.dispatchEvent(new WheelEvent('wheel', { deltaX: -300, bubbles: true })));   // a mouse's notch
  await rest(page);
  await page.evaluate('openSettings()');
  await swipe(page, -1);
  await rest(page);
  expect(await unit(page)).toBe(1);
});

test('the side is chosen in the settings, or the swipe is turned off', async ({ page }) => {
  await page.evaluate("S.swipe = 'off'");
  await swipe(page, -1);
  await rest(page);
  expect(await unit(page)).toBe(1);
  await page.evaluate("openSettings(['gen', 'look'])");
  await page.locator('.setrow', { hasText: 'חזרה בהחלקה' }).getByText('שמאלה', { exact: true }).click();
  expect(await page.evaluate('S.swipe')).toBe('left');
  await page.keyboard.press('Escape');
  await expect(page.locator('body.set-open')).toHaveCount(0);
  await swipe(page, 1);
  await expect.poll(() => unit(page)).toBe(0);
});
