// The list of the libraries to download did not come (users' reports): it is told also to one who has a library
// already, with a button to ask again; the next opening of the screen asks again by itself; no address is shown.
import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const lib: { dl1: string } = JSON.parse(process.env.OK_E2E ?? '');
let server: Server, url = '', net: 'up' | 'down' | 'slow' = 'down', asked = 0;
test.beforeAll(async () => {
  server = createServer((req, res) => {
    asked++;
    if (net === 'down') { req.socket.destroy(); return; }
    const send = (): void => { res.end(JSON.stringify({ packs: [{ id: 'other', name: 'ספרייה נוספת', kind: 'open', manifest: `${url}/o.json`, size: 1000 }] })); };
    if (net === 'slow') setTimeout(send, 4000); else send();
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); });

test('a list that did not come is told and asked for again, also beside a library that is installed', async ({ page }) => {
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(lib.dl1) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(i => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packsIndex', JSON.stringify(i)); }, `${url}/index.json`);
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#pkSoon')).toContainText('לא נטענה');
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await expect(page.locator('#pkSoon')).toContainText('לא נטענה');
  expect(await page.locator('#welcome').innerHTML()).not.toContain(url);
  await page.locator('#fxGo').click();
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');

  // the button asks again, and a list that is slow to come does not hold the screen
  await page.evaluate('fxSetup()');
  net = 'slow';
  await page.locator('#pkAgain').click();
  await expect(page.locator('#pkSoon')).toContainText('נטענת');
  await expect(page.locator('#pkHave')).toBeVisible();
  await expect(page.locator('[data-pkget="other"]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#pkSoon')).toHaveCount(0);

  // it failed some time ago: opening the screen is enough; once it came it is not asked for at each drawing
  await page.evaluate("PKS.index = []; PKS.indexErr = 'x'; PKS.indexT = Date.now() - 60e3; setClose();");
  net = 'up';
  await page.evaluate('fxSetup()');
  await expect(page.locator('[data-pkget="other"]')).toBeVisible();
  const n = asked;
  await page.evaluate('fxSetup()');
  expect(asked).toBe(n);

  // the connection came back
  await page.evaluate("PKS.index = []; PKS.indexErr = 'x'; PKS.indexT = Date.now(); void fxSetup();");
  await expect(page.locator('#pkAgain')).toBeVisible();
  await page.evaluate("dispatchEvent(new Event('online'))");
  await expect(page.locator('[data-pkget="other"]')).toBeVisible();
  await page.evaluate("(async () => { await DESK.call('pack_remove', { path: PACKS.list[0].path }); localStorage.clear(); })()");
});
