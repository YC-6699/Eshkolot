// A library's download that was cut off (a user's report): the places screen says the connection broke, the download
// goes on by itself from where it stopped when it is back, also after the program was closed in the middle of it, and
// the user may give it up. The engine's own tests hold the pieces (packget.rs).
import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const lib: { base: string; dl1: string } = JSON.parse(process.env.OK_E2E ?? '');
test.describe.configure({ mode: 'serial' });

const pack = readFileSync(lib.dl1);
const half = Math.floor(pack.length / 2);
let server: Server, url = '';
/** how the server is now: well, sending half of what is asked and then nothing, answering that it is out of order, or down */
let net: 'up' | 'half' | 'busy' | 'down' = 'up';
let ranges: string[] = [];
const held: ServerResponse[] = [];

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/index.json') { res.end(JSON.stringify({ packs: [{ id: 'dl', name: 'ספרייה להורדה', kind: 'open', manifest: `${url}/dl.json`, size: pack.length }] })); return; }
    if (req.url === '/dl.json') { res.end(JSON.stringify({ id: 'dl', version: '1', file: { url: `${url}/dl.okpack`, name: 'dl.okpack', size: pack.length, sha256: createHash('sha256').update(pack).digest('hex') }, deltas: [] })); return; }
    if (net === 'down') { req.socket.destroy(); return; }
    if (net === 'busy') { res.writeHead(503); res.end(); return; }
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    ranges.push(req.headers.range ?? '');
    res.writeHead(from ? 206 : 200, { 'Content-Length': pack.length - from });
    if (net === 'half') { res.write(pack.subarray(from, half)); held.push(res); return; }
    res.end(pack.subarray(from));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); });

async function first(page: Page, how: typeof net = 'half') {
  net = how; ranges = [];
  page.on('dialog', d => { void d.accept(); });
  await page.goto('/search.html');
  await page.evaluate(i => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packsIndex', JSON.stringify(i)); }, `${url}/index.json`);
  await page.goto('/index.html?desk=1');
  await page.locator('[data-pkget="dl"]').click();
}
/** the connection breaks after half of the file came */
async function cut() {
  await expect.poll(() => held.length).toBeGreaterThan(0);
  net = 'down';
  await new Promise(r => setTimeout(r, 300));
  for (const r of held.splice(0)) r.destroy();
}

test('it is told that the connection broke, and the download goes on from there by itself', async ({ page }) => {
  await first(page);
  await expect(page.locator('#pkwait-dl')).toBeHidden();
  await cut();
  await expect(page.locator('#pkwait-dl')).toBeVisible();
  net = 'up';
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  expect(ranges).toEqual(['', `bytes=${half}-`]);
  expect(await page.evaluate(() => localStorage.getItem('ok-desk-packsWanted'))).toBe('[]');
  await page.evaluate(`(async () => { await DESK.call('pack_remove', { path: PACKS.list[0].path }); })()`);
});

test('the user may give it up, and then it is not gone on with', async ({ page }) => {
  await first(page);
  await cut();
  await page.locator('#pkstop-dl').click();
  await expect(page.locator('[data-pkget="dl"]')).toBeEnabled();
  await expect(page.locator('#pkstop-dl')).toBeHidden();
  net = 'up'; ranges = [];
  await page.reload();
  await expect(page.locator('[data-pkget="dl"]')).toBeEnabled();
  expect(ranges).toEqual([]);
});

test('a download the program was closed in the middle of goes on at the next start', async ({ page }) => {
  await first(page);
  await cut();
  await expect(page.locator('#pkwait-dl')).toBeVisible();
  // (the same engine serves the page again here: the window finds the download by itself, with no click)
  await page.reload();
  await expect(page.locator('#pkbar-dl')).toBeVisible();
  net = 'up';
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  expect(ranges).toEqual(['', `bytes=${half}-`]);
  await page.evaluate(`(async () => { await DESK.call('pack_remove', { path: PACKS.list[0].path }); localStorage.clear(); })()`);
});

test('a server that is out of order for a while: the download goes on at the next start', async ({ page }) => {
  await first(page, 'busy');
  await expect(page.getByText('השרת אינו זמין כרגע')).toBeVisible({ timeout: 30_000 });
  net = 'up';
  await page.reload();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await page.evaluate(`(async () => { await DESK.call('pack_remove', { path: PACKS.list[0].path }); localStorage.clear(); })()`);
});
