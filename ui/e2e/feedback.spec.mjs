// כתבו לנו: the feedback window beside כלים. Without the release's key the report waits to be sent.
import { test, expect } from '@playwright/test';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';

async function ready(page) {
  const answers = [lib.lib, lib.second];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto(READER);
  await page.waitForFunction(() => (document.querySelector('#welcome h1') && document.querySelector('#welcome').offsetParent) || (typeof LIB !== 'undefined' && LIB.ready && LIB.files.length > 0), null, { timeout: 30000 });
  if (await page.locator('#welcome h1').isVisible()) {
    for (let i = 0; i < 2; i++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}

test('the feedback window: kind, text, a picture, an optional e-mail; kept to send later without a connection', async ({ page }) => {
  await ready(page);
  // the button sits right before כלים
  expect(await page.evaluate(() => document.querySelector('#tbFeed').nextElementSibling.id)).toBe('tbTools');
  await page.locator('#tbFeed').click();
  await expect(page.locator('#fbp .fbwin')).toBeVisible();
  // the program's own address (app.json) is offered too
  await expect(page.locator('#fbAddr')).toHaveText(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  // nothing written: not sent
  await page.locator('#fbSend').click();
  await expect(page.locator('#fbMsg')).toHaveClass(/err/);
  await page.locator('#fbp [data-k="idea"]').click();
  await expect(page.locator('#fbp [data-k="idea"]')).toHaveClass(/on/);
  // the empty box asks by the kind chosen
  await expect(page.locator('#fbText')).toHaveAttribute('placeholder', /מה הייתם רוצים/);
  await page.locator('#fbText').fill('הצעה לבדיקה');
  // a picture (as if chosen or pasted)
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 40; c.height = 30; c.getContext('2d').fillRect(0, 0, 20, 20);
    const b = await new Promise(r => c.toBlob(r, 'image/png'));
    feedbackAddFile(new File([b], 'a.png', { type: 'image/png' }));
  });
  await expect(page.locator('#fbShots .fbthumb')).toHaveCount(1);
  await page.locator('#fbShots [data-del="0"]').click();
  await expect(page.locator('#fbShots .fbthumb')).toHaveCount(0);
  // closing keeps what was written
  await page.keyboard.press('Escape');
  await expect(page.locator('#fbp')).toHaveCount(0);
  await page.locator('#tbFeed').click();
  await expect(page.locator('#fbText')).toHaveValue('הצעה לבדיקה');
  // a wrong e-mail is caught; an empty one is fine
  await page.locator('#fbMail').fill('לא מייל');
  await page.locator('#fbSend').click();
  await expect(page.locator('#fbMsg')).toContainText('המייל');
  await page.locator('#fbMail').fill('');
  await page.locator('#fbSend').click();
  await expect(page.locator('#fbp')).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('תישלח');
  expect((await page.evaluate(() => DESK.call('feedback_pending', {}))).pending).toBe(1);
  // "מה כבר שלחתי": the report is there, waiting; going back, what is written in the form is still in it
  await page.locator('#tbFeed').click();
  await page.locator('#fbText').fill('טיוטה');
  await page.locator('#fbMineB').click();
  const mine = page.locator('#fbp .fbmi').filter({ hasText: 'הצעה לבדיקה' });
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText('רעיון או בקשה');
  await expect(mine.locator('.s')).toHaveText('ממתינה לשליחה');
  await expect(page.locator('#fbText')).toBeHidden();
  await page.locator('#fbBack').click();
  await expect(page.locator('#fbText')).toHaveValue('טיוטה');
  await expect(page.locator('#fbp .fbmi')).toHaveCount(0);
});
