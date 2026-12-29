// "מה חדש" (reader/src/90-whatsnew.ts): the window of every version from the copy inside the program, the file of
// now read from the address a test names, and the new version's part in the update window.
import { test, expect, type Page } from '@playwright/test';

const NEWER = [{
  version: '99.1.0', date: '2031-02-03', title: 'גרסת בדיקה',
  sections: [{ title: 'פונקציות חדשות', items: ['**חלון חדש:** עם `קוד` ו<b>בלי</b> תגיות.', { text: 'פריט עם תמונה שאין', img: 'whatsnew/img/none.webp' }] }],
}];

async function reader(page: Page, remote: boolean) {
  await page.route('http://wn.test/**', r => r.request().url().endsWith('whatsnew.json')
    ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(NEWER) })
    : r.fulfill({ status: 404, body: '' }));
  await page.addInitScript(on => { localStorage.removeItem('ok-whatsnew'); if (on) localStorage.setItem('ok-desk-whatsnew', 'http://wn.test/'); }, remote);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction('typeof openWhatsNew === "function" && typeof openUpdatePanel === "function"');
}

test('the window shows the versions from 0.6.0 on, newest first, and one summary of what was before them', async ({ page }) => {
  await reader(page, false);
  await page.evaluate('openWhatsNew()');
  const vs = page.locator('.wnwin .wnv[data-v]');
  await expect(vs.first()).toBeVisible();
  expect(await vs.count()).toBeGreaterThan(3);
  const order: string[] = await vs.evaluateAll(els => els.map(e => e.getAttribute('data-v') ?? ''));
  // 0.X.Y (the beta numbering after 5.12.0) stands where X.Y.0 would
  const num = (v: string) => {
    const n = v.split('.').map(Number);
    return (n[0] === 0 ? [...n.slice(1), 0] : n).reduce((a, p) => a * 1000 + p, 0);
  };
  expect(order.map(num)).toEqual([...order].map(num).sort((a, b) => b - a));
  await expect(page.locator('.wnwin .wnv li b').first()).toBeVisible();
  // nothing older than 0.6.0 (0.5.x, 5.x) has a part of its own; the summary stands last
  expect(order[order.length - 1]).toBe('0.6.0');
  const last = page.locator('.wnwin .wnlist > :last-child');
  await expect(last).toHaveClass(/wnbefore/);
  await expect(last.locator('h4')).toHaveCount(5);
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator('li b').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.wnwin')).toHaveCount(0);
});

test('the file of now replaces the copy inside; its text is never HTML, and a picture that cannot be had is taken away', async ({ page }) => {
  await reader(page, true);
  await page.evaluate('openWhatsNew()');
  const v = page.locator('.wnwin .wnv[data-v="99.1.0"]');
  await expect(v).toBeVisible();
  await expect(v.locator('time')).toHaveText('3.2.2031');
  await expect(v.locator('li').first()).toContainText('ו<b>בלי</b> תגיות');
  await expect(v.locator('li code')).toHaveText('קוד');
  await expect(v.locator('li b')).toHaveText('חלון חדש:');
  await expect(v.locator('img')).toHaveCount(0);
});

test('the update window shows the new version\'s own part, and leads to the whole history', async ({ page }) => {
  await reader(page, true);
  await page.evaluate(`DESK.T = { invoke: async cmd => cmd === 'update_check' ? { current: '5.0.0', version: '99.1.0', notes: 'plain notes' } : null }; openUpdatePanel();`);
  await expect(page.locator('.updnotes.wn h4')).toHaveText('פונקציות חדשות');
  await expect(page.locator('.updnotes.wn')).not.toContainText('plain notes');
  await page.locator('#updAll').click();
  await expect(page.locator('.wnwin .wnv').first()).toBeVisible();
});
