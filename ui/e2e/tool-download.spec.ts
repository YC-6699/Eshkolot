// A tool that is a program of its own (Reader.Tool.download; משבצת, reader/src/71-mishbetset.ts): only in the
// settings' list of tools, with a button that opens where it is downloaded; never in the menu of כלים.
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

test('a program of its own is offered for download in the settings only', async ({ page }) => {
  await reader(page);
  // not in the menu of כלים, and no shortcut
  await page.locator('#tbTools').click();
  await expect(page.locator('#toolsPop')).toBeVisible();
  await expect(page.locator('#toolsPop [data-t="mishbetset"]')).toHaveCount(0);
  await expect(page.locator('#toolsPop')).not.toContainText('משבצת');
  await page.locator('#tbTools').click();
  expect(await page.evaluate(() => KEYS.all().some(a => a.id === 'tool:mishbetset'))).toBe(false);

  // in the settings: its row has the download button and no switch
  await page.evaluate(() => {
    const opened: string[] = [];
    Object.assign(window, { opened, okOpenUrl: (u: string) => { opened.push(u); } });
    openSettings('tools');
  });
  const row = page.locator('#okSet .setrow', { hasText: 'משבצת' });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.setsw')).toHaveCount(0);
  await row.locator('.setbtn', { hasText: 'הורדה' }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual(['https://mishbetset.vercel.app/']);
});
