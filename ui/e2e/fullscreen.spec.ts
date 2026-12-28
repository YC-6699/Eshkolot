// F11 is the full screen in every tab, and again (or Esc) the way back (togglePresent, reader/src/23-daily-study.js).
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

const state = (page: Page) => page.evaluate(() => ({ full: document.fullscreenElement ? document.fullscreenElement.id || 'page' : '', bars: ['#top', '#tabs', '#side'].some(x => (document.querySelector<HTMLElement>(x)?.offsetHeight ?? 0) > 0) }));

test('F11 opens and closes the full screen, also while typing, and F7 does nothing', async ({ page }) => {
  await reader(page);
  await page.locator('#hmQi').click();
  await page.keyboard.press('F11');
  await expect.poll(() => state(page)).toEqual({ full: 'page', bars: false });
  await page.keyboard.press('F11');
  await expect.poll(() => state(page)).toEqual({ full: '', bars: true });
  await page.keyboard.press('F7');
  await page.waitForTimeout(300);
  expect(await state(page)).toEqual({ full: '', bars: true });
});

test('in a book, and in a tool whose page is a frame of its own', async ({ page }) => {
  await reader(page);
  await page.evaluate('go({ p: LIB.files.find(f => f.supported && !f.path.endsWith(".pdf")).path })');
  await expect(page.locator('#baseText, .plain').first()).toBeVisible();
  const size = () => page.locator('#baseText, .plain').first().evaluate(e => getComputedStyle(e).fontSize);
  const before = await size();
  await page.locator('#baseText, .plain').first().click();
  await page.keyboard.press('F11');
  await expect.poll(() => state(page)).toEqual({ full: 'page', bars: false });
  expect(await size()).toBe(before);
  await page.keyboard.press('F11');
  await expect.poll(() => state(page)).toEqual({ full: '', bars: true });
  await page.evaluate(() => { location.hash = 'yk=1'; });
  await page.frameLocator('#ykFrame').locator('#full').waitFor({ state: 'attached' });
  const yk = () => page.evaluate(() => document.body.classList.contains('ykfull') + ' ' + document.querySelector<HTMLIFrameElement>('#ykFrame')?.contentDocument?.body.classList.contains('full'));
  await page.frameLocator('#ykFrame').locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('F11');
  await expect.poll(yk).toBe('true true');
  await page.keyboard.press('F11');
  await expect.poll(yk).toBe('false false');
});
