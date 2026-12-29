// כתבו לנו: a report that was kept without a connection is sent by itself when the connection is back,
// with the program open all the while. The engine's answers are pretended here: its own tests hold the sending.
import { test, expect } from '@playwright/test';

test('a report kept without a connection is sent when the connection comes back', async ({ page, context }) => {
  let up = false, waiting = 0, flushes = 0;
  await page.route('**/api/feedback_send', r => {
    waiting++;
    return r.fulfill({ json: { ok: false, queued: true, answered: false, error: 'אין חיבור' } });
  });
  await page.route('**/api/feedback_pending', r => r.fulfill({ json: { pending: waiting } }));
  await page.route('**/api/feedback_flush', r => {
    flushes++;
    const sent = up ? waiting : 0;
    waiting -= sent;
    return r.fulfill({ json: { sent, left: waiting, answered: false } });
  });
  await page.clock.install();
  await page.goto('/index.html?desk=1');
  await page.locator('#tbFeed').waitFor({ state: 'attached' });
  // nothing waits: after the start's one look, nothing is asked again
  await page.clock.runFor(21_000);
  await page.clock.runFor(3600_000);
  expect(flushes).toBe(0);
  const send = async () => {
    await page.evaluate('feedbackPanel()');
    await page.locator('#fbText').fill('הודעה בלי חיבור');
    await page.locator('#fbSend').click();
    await expect(page.locator('#fbp')).toHaveCount(0);
    await expect(page.locator('#toast')).toContainText('כשיהיה חיבור');
  };
  // a try is over only when the window has the answers and has set the next one: until then the clock must not go on
  const over = () => expect.poll(() => page.evaluate('FBW.busy')).toBe(false);
  await send();
  // still no connection: tried, and it goes on waiting
  await page.clock.runFor(31_000);
  await expect.poll(() => flushes).toBe(1);
  await over();
  expect(waiting).toBe(1);
  // hours without a connection: still tried every two minutes, so it goes out minutes after the connection
  for (let i = 0; i < 20; i++) { const n = flushes; await page.clock.runFor(121_000); await expect.poll(() => flushes).toBeGreaterThan(n); await over(); }
  expect(waiting).toBe(1);
  // the connection is back: sent a few seconds later, not at the next start
  up = true;
  await context.setOffline(true);
  await context.setOffline(false);
  await page.clock.runFor(4000);
  await expect.poll(() => waiting).toBe(0);
  await expect(page.locator('#toast')).toContainText('נשלחה');
  await over();
  // and where Windows says nothing of the connection, the next try sends it
  up = false;
  await send();
  up = true;
  await page.clock.runFor(31_000);
  await expect.poll(() => waiting).toBe(0);
  await over();
  const n = flushes;
  await page.clock.runFor(3600_000);
  expect(flushes).toBe(n);
});

test('a report that something on the way refuses is tried less and less often', async ({ page }) => {
  let flushes = 0;
  await page.route('**/api/feedback_pending', r => r.fulfill({ json: { pending: 1 } }));
  await page.route('**/api/feedback_flush', r => { flushes++; return r.fulfill({ json: { sent: 0, left: 1, answered: true } }); });
  await page.clock.install();
  await page.goto('/index.html?desk=1');
  await page.locator('#tbFeed').waitFor({ state: 'attached' });
  // a day of half hours: at first within minutes, then hours apart (the clock jumps: every timer of a day run one by one takes a slow computer a minute)
  for (let i = 0; i < 48; i++) {
    await page.clock.fastForward(1800_000);
    await expect.poll(() => page.evaluate('FBW.busy')).toBe(false);
  }
  expect(flushes).toBeGreaterThan(4);
  expect(flushes).toBeLessThan(13);
});
