// The calendar's bar in its sheet, and the clock of its taskbar text in the settings (reader/src/73-calendar.js).
import { test, expect, type Page } from '@playwright/test';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');

async function start(page: Page) {
  await page.goto('/search.html');
  await page.evaluate(([pack]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-packs', JSON.stringify([pack]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [lib.openPack]);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction(() => LIB.ready);
}

test('the close button of the calendar never stands on a button of its bar, in any width', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { calOpen('2026-12-28'); });
  await expect(page.locator('#calGear')).toBeVisible();
  // the previous month at the right of the title and the next at its left
  const mid = (id: string) => page.locator(id).evaluate(e => { const r = e.getBoundingClientRect(); return (r.left + r.right) / 2; });
  const title = await mid('#calTitle');
  expect(await mid('#calPrev')).toBeGreaterThan(title);
  expect(await mid('#calNext')).toBeLessThan(title);
  for (const width of [1600, 1280, 1000, 800, 640]) {
    await page.setViewportSize({ width, height: 800 });
    const on = await page.evaluate(() => {
      const x = document.querySelector('#toolSheet .tsx')?.getBoundingClientRect();
      if (!x) return ['no close button'];
      return [...document.querySelectorAll('#calRoot .calbar button')].filter(b => {
        const r = b.getBoundingClientRect();
        return r.left < x.right && r.right > x.left && r.top < x.bottom && r.bottom > x.top;
      }).map(b => b.id || b.textContent);
    });
    expect(on, `at ${width}`).toEqual([]);
  }
});

test('the taskbar clock: the hour of twelve and the seconds are chosen apart', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { S.cal = { tray: true, trayStyle: 'text' }; save(); openSettings(['tools', 'tool-cal']); });
  const row = (name: string) => page.locator('#okSet .setbody').getByRole('switch', { name });
  await row('שעון עם שניות').click();
  await row('שעון של 12 שעות').click();
  await expect(row('שעון של 12 שעות')).toBeChecked();
  await expect(row('שעון עם שניות')).toBeChecked();
  expect(await page.evaluate(() => [S.cal?.trayH12, S.cal?.traySecs])).toEqual([true, true]);
});
