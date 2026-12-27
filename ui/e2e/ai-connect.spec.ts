// הספרייה כמקור ל־AI (the engine's ai/, reader/src/97-ai-connect.ts): the settings' part חיפוש ← חיבור ל־AI.
// The switch turns the feature on and off in the engine, and with it on the rows of the connection are shown.
// Nothing here connects a real program: the test never asks `ai_claude`, which writes another program's settings.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');

const READER = '/index.html?desk=1';

async function status(request: APIRequestContext): Promise<{ on: boolean; snippet: string; connected: boolean }> {
  return (await request.post('/api/ai_status', { data: {} })).json();
}

test('the switch of the settings turns the library into a source for an AI program, and off again', async ({ page, request }) => {
  await request.post('/api/ai_set', { data: { on: false } });
  expect((await status(request)).on).toBe(false);
  await page.goto(READER);
  await page.waitForFunction('typeof openSettings === "function"');
  await page.evaluate('openSettings(["search", "ai"])');
  const body = page.locator('#okSet .setbody');
  await expect(body).toContainText('הספרייה כמקור ל־AI');
  // off: the rows of the connection are folded away
  await expect(body.locator('[data-aic]')).toHaveCount(0);
  await expect(body).not.toContainText('תוכנת AI אחרת');

  await request.post('/api/ai_set', { data: { on: true } });
  const st = await status(request);
  expect(st.on).toBe(true);
  // the lines for another program name this program started as a bridge
  expect(st.snippet).toContain('"mcpServers"');
  expect(st.snippet).toContain('--mcp');
  // (the state was changed from outside the page, which asks the engine again at most every second and a half)
  await page.waitForTimeout(1700);
  await page.evaluate('setClose(); openSettings(["search", "ai"])');
  await expect(body).toContainText('Claude למחשב');
  await expect(body).toContainText('תוכנת AI אחרת');
  await expect(body).toContainText('הספרים הזמינים');

  await request.post('/api/ai_set', { data: { on: false } });
  expect((await status(request)).on).toBe(false);
});

/** Claude's program as the page is told of it: found on the computer, and connected or not; what the page asks of
 *  its connection is counted and never reaches the engine. */
async function pretendClaude(page: Page, connected: boolean): Promise<{ asked: boolean[] }> {
  const seen: { asked: boolean[] } = { asked: [] };
  const st = { on: connected, claude: true, connected, moved: false, files: ['x'], snippet: '{}', books: 1 };
  await page.route('**/api/ai_status', r => r.fulfill({ json: st }));
  await page.route('**/api/ai_claude', r => {
    seen.asked.push(!!(r.request().postDataJSON() as { on?: boolean }).on);
    Object.assign(st, { on: true, connected: true });
    return r.fulfill({ json: st });
  });
  return seen;
}
async function openLibrary(page: Page): Promise<void> {
  const dir = join(lib.base, 'חיבור לבינה');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר.txt'), '<h1>ספר</h1>\n<h2>פרק א</h2>\nמצות נר חנוכה.\n');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction('LIB.ready && LIB.files.length >= 1');
}

test('Claude on the computer and not connected: offered once, and connected only by the click', async ({ page }) => {
  const seen = await pretendClaude(page, false);
  await openLibrary(page);
  const card = page.locator('#aiOffer');
  await expect(card).toContainText('לחבר את Claude', { timeout: 20_000 });
  expect(seen.asked).toEqual([]);
  await card.getByText('לא תודה').click();
  await expect(card).toHaveCount(0);
  // answered: not offered again, also when the program opens anew
  await page.reload();
  await page.waitForFunction('LIB.ready && LIB.files.length >= 1');
  await page.evaluate('aicOffer()');
  await expect(card).toHaveCount(0);
  // (as if it was never offered) the click connects
  await page.evaluate('S.aiOffered = false; aicOffer()');
  await card.getByText('חיבור', { exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => seen.asked).toEqual([true]);
});

test('a card of a new version that comes while the offer is shown stands above it', async ({ page }) => {
  await pretendClaude(page, false);
  await openLibrary(page);
  const offer = page.locator('#aiOffer');
  await expect(offer).toBeVisible({ timeout: 20_000 });
  await page.evaluate("updReadyCard('9.9.9')");
  const ready = page.locator('#updReady');
  await expect(ready).toBeVisible();
  await expect.poll(async () => {
    const a = await ready.boundingBox(), b = await offer.boundingBox();
    return !!a && !!b && a.y + a.height <= b.y;
  }).toBe(true);
});

test('nothing is offered when Claude is connected already', async ({ page }) => {
  await pretendClaude(page, true);
  await openLibrary(page);
  await page.evaluate('aicOffer()');
  await expect(page.locator('#aiOffer')).toHaveCount(0);
});
