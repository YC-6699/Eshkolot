// The top row in a narrow window (reader/src/88-top-fit.ts): the names of the buttons go one by one from the left,
// the icons stay, and the window's own buttons are always inside the window.
import { test, expect, type Page } from '@playwright/test';

const look = (page: Page) => page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll<HTMLElement>('#top .tb2'));
  const win = document.querySelector('#winctl')?.getBoundingClientRect();
  return {
    // from the right end of the row to its left end
    named: btns.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)
      .map(b => (b.querySelector<HTMLElement>(':scope > span')?.offsetWidth ?? 0) > 0),
    icons: btns.every(b => (b.querySelector('.ic')?.getBoundingClientRect().width ?? 0) > 0),
    tips: btns.every(b => !!(b.title || b.dataset['otip'])),
    left: win ? win.left : -1, width: win ? win.width : 0,
  };
});

test('in a narrow window the names go one by one from the left, and the window buttons stay', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 800 });
  await page.goto('/index.html?desk=1');
  await page.waitForFunction('!!document.querySelector("#tbMine") && !!document.querySelector("#tbFeed")');
  // the test server has no window of its own: buttons of the same size in their place
  await page.evaluate(() => {
    if (document.querySelector('#winctl')) return;
    const w = document.createElement('div'); w.id = 'winctl';
    for (let i = 0; i < 3; i++) w.append(document.createElement('button'));
    document.querySelector('#top')?.append(w);
  });
  await expect.poll(async () => (await look(page)).named.every(Boolean)).toBe(true);

  const counts = new Set<number>();
  let last = Infinity;
  for (let w = 1500; w >= 640; w -= 20) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const l = await look(page), n = l.named.filter(Boolean).length;
    expect(l.left, `the window buttons at ${w}`).toBeGreaterThanOrEqual(0);
    expect(l.width).toBeGreaterThanOrEqual(138);
    // the names that are left are those at the right end
    expect(l.named.slice(0, n).every(Boolean), `the order at ${w}`).toBe(true);
    expect(n).toBeLessThanOrEqual(last);
    expect(l.icons && l.tips).toBe(true);
    counts.add(n); last = n;
  }
  expect(counts.size).toBeGreaterThan(5);   // one by one, not all at once

  await page.setViewportSize({ width: 1900, height: 800 });
  await expect.poll(async () => (await look(page)).named.every(Boolean)).toBe(true);
});
