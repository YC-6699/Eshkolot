// The open libraries' list and a library's ready search index as the user sees them (two users' reports): a list that
// does not come says why it may be, and is asked for again; the line of the index follows its download to the end.
import { test, expect } from '@playwright/test';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const lib: { dl1: string; okindex: string; indexInfo: { corpus_version: number } } = JSON.parse(process.env.OK_E2E ?? '');
const pack = readFileSync(lib.dl1), index = readFileSync(lib.okindex);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
let server: Server, url = '', refused = false, waits: ServerResponse | null = null;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (refused) { res.end('<html>blocked</html>'); return; }
    if (req.url === '/index.json') { res.end(JSON.stringify({ packs: [{ id: 'dl', name: 'ספרייה להורדה', kind: 'open', manifest: `${url}/dl.json`, size: pack.length }] })); return; }
    if (req.url === '/dl.json') { res.end(JSON.stringify({ id: 'dl', version: '1', file: { url: `${url}/p`, name: 'dl.okpack', size: pack.length, sha256: sha(pack) }, deltas: [], index: { ...lib.indexInfo, url: `${url}/x`, size: index.length, sha256: sha(index) } })); return; }
    if (req.url === '/p') { res.end(pack); return; }
    res.writeHead(200, { 'Content-Length': index.length });
    res.write(index.subarray(0, Math.ceil(index.length / 2)));
    waits = res;
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); });

test('a list of libraries that does not come is asked for again, and the index is followed to its end', async ({ page }) => {
  refused = true;
  await page.goto('/search.html');
  await page.evaluate(i => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packsIndex', JSON.stringify(i)); }, `${url}/index.json`);
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#pkSoon')).toContainText('לא נטענה');
  await expect(page.locator('#pkSoon')).not.toContainText('אין');
  refused = false;
  await page.locator('#pkAgain').click();
  await page.locator('[data-pkget="dl"]').click();
  const line = page.locator('#pkHave .pkix');
  await expect(line).toContainText(/מוריד אינדקס חיפוש: 50%/, { timeout: 30_000 });
  await expect.poll(() => waits !== null).toBe(true);
  (waits as ServerResponse | null)?.end(index.subarray(Math.ceil(index.length / 2)));
  await expect(line).toContainText('אינדקס החיפוש מעודכן', { timeout: 30_000 });
  await page.evaluate(`(async () => { await DESK.call('pack_remove', { path: PACKS.list[0].path }); localStorage.clear(); })()`);
});
