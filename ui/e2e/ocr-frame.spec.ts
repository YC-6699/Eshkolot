// The OCR of scanned files runs in a page nobody sees (61-files-ocr.ts). That page asks the engine for its state
// every two seconds for as long as it lives, and says what happened in a toast of its own: so the reader tells the
// run's last word itself, and puts the page away when the run is over (it once stayed, asking, until the program closed).
import { test, expect } from '@playwright/test';

test('a run with nothing to recognise says so in the reader, and its hidden page is put away', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/scanned', route => route.fulfill({ json: [] }));
  page.on('request', r => { if (r.url().endsWith('/api/status')) asked++; });
  await page.goto('/index.html?desk=1');
  await page.waitForFunction('typeof ocrStart === "function" && typeof toast === "function"');
  await page.evaluate('ocrStart()');
  await expect(page.locator('#ocrFrame')).toHaveCount(1);
  await expect(page.locator('#toast')).toHaveText('אין קבצים סרוקים לזיהוי', { timeout: 15_000 });
  await expect(page.locator('#ocrFrame')).toHaveCount(0);
  expect(await page.evaluate<number>('OCRF.timer')).toBe(0);
  // and nothing asks the engine any more
  const before = asked;
  await page.waitForTimeout(2600);
  expect(asked).toBe(before);
});
