// A save of the settings that the window's storage refuses is never silent (02-save-failed.ts): the user is told
// once, the report he may send says how large the settings are, and a save that is written again takes the card away.
import { test, expect, type Page } from '@playwright/test';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');

async function reader(page: Page): Promise<void> {
  const answers = [lib.lib, lib.second];
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await page.waitForFunction('!!document.querySelector("#welcome") || (LIB.ready && LIB.files.length > 0)');
  if (await page.locator('#welcome #fxAdd').count()) {
    for (let n = 0; n < 2; n++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');
}

// (the window's storage refuses the settings, and only them, as a full one does)
function refuse(page: Page): Promise<void> {
  return page.evaluate(() => {
    const w = window as unknown as { __set?: Storage['setItem'] };
    w.__set = Storage.prototype.setItem;
    const real = w.__set;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'ohalei-kedem') throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    };
  });
}

test('a save the storage refuses is told once, with the sizes for a report, and the card goes when a save is written', async ({ page }) => {
  await reader(page);
  await expect(page.locator('#saveFail')).toHaveCount(0);
  await refuse(page);
  await page.evaluate('S.fs = 23; save(); save(); save()');
  await expect(page.locator('#saveFail')).toHaveCount(1);
  await expect(page.locator('#saveFail')).toContainText('ההגדרות לא נשמרו');
  await expect(page.locator('#saveFail')).toContainText('אין עוד מקום');
  expect(await page.evaluate('SAVE.failed')).toBe(3);
  // (nothing was written: the kept copy still has the size from before)
  expect(await page.evaluate('JSON.parse(localStorage.getItem("ohalei-kedem") || "{}").fs')).not.toBe(23);

  // closed by the user, it does not come back while the same failure goes on
  await page.locator('#saveFail .updcard-x').click();
  await page.evaluate('save()');
  await expect(page.locator('#saveFail')).toHaveCount(0);

  // a save that is written again: the count is cleared, and a later failure is told anew
  await page.evaluate(() => {
    const w = window as unknown as { __set?: Storage['setItem'] };
    if (w.__set) Storage.prototype.setItem = w.__set;
  });
  await page.evaluate('save()');
  expect(await page.evaluate('SAVE.failed')).toBe(0);
  expect(await page.evaluate('JSON.parse(localStorage.getItem("ohalei-kedem") || "{}").fs')).toBe(23);
  await refuse(page);
  await page.evaluate('save()');
  await expect(page.locator('#saveFail')).toHaveCount(1);

  // the report: names and sizes of the largest settings, never what they hold
  await page.locator('#saveFail .updcard-go').click();
  await expect(page.locator('#saveFail')).toHaveCount(0);
  await expect(page.locator('#fbp')).toBeVisible();
  const text = await page.locator('#fbp textarea').first().inputValue();
  expect(text).toContain('ההגדרות לא נשמרו');
  expect(text).toMatch(/גודל ההגדרות: [\d,]+ אותיות: \w+ [\d,]+/);
});

test('a card that is showing goes away by itself when the next save is written', async ({ page }) => {
  await reader(page);
  await refuse(page);
  await page.evaluate('save()');
  await expect(page.locator('#saveFail')).toHaveCount(1);
  await page.evaluate(() => {
    const w = window as unknown as { __set?: Storage['setItem'] };
    if (w.__set) Storage.prototype.setItem = w.__set;
  });
  await page.evaluate('save()');
  await expect(page.locator('#saveFail')).toHaveCount(0);
});
