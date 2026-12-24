// הספרייה כמקור ל־AI (the engine's ai/, reader/src/97-ai-connect.ts): the settings' part חיפוש ← חיבור ל־AI.
// The switch turns the feature on and off in the engine, and with it on the rows of the connection are shown.
// Nothing here connects a real program: the test never asks `ai_claude`, which writes another program's settings.
import { test, expect, type APIRequestContext } from '@playwright/test';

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
