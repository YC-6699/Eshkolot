import { test, expect } from '@playwright/test';
import { writeManifest } from './fixtures.mjs';
import { createServer } from 'node:http';
import { readFileSync, copyFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, basename } from 'node:path';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';
test.describe.configure({ mode: 'serial' });

// the "internet" of these tests: files by their path
let server; const asked = [], auths = [];
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.searchParams.get('path') || join(lib.base, decodeURIComponent(u.pathname.slice(1)));
    asked.push(p); auths.push(req.headers.authorization || '');
    if (basename(p).startsWith('private-') && req.headers.authorization !== 'Bearer good-key') { res.writeHead(401); res.end(); return; }
    try { const b = readFileSync(p); res.writeHead(200, { 'Content-Length': b.length }); res.end(b); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(8792, '127.0.0.1', r));
});
test.afterAll(() => server && server.close());

async function fresh(page, index) {
  page.on('dialog', d => d.accept());
  await page.goto('/search.html');
  await page.evaluate(i => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); if (i) localStorage.setItem('ok-desk-packsIndex', JSON.stringify(i)); }, index);
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
}

test('the welcome screen is built around the libraries, with no Otzaria pickers', async ({ page }) => {
  await fresh(page, null);
  await expect(page.locator('[data-pkget]')).toHaveCount(0);
  await expect(page.locator('#pkAddFile')).toBeVisible();
  await expect(page.locator('#fxAdd')).toBeVisible();
  await expect(page.locator('#welcome')).not.toContainText('אוצריא');
  await expect(page.locator('#fxGo')).toBeDisabled();
});

test('the libraries are listed in one fixed order: אשכולות, אוצריא, השלמה לאוצריא, then the others as added', async ({ page }) => {
  await fresh(page, null);
  const ids = ['private-b', 'extra', 'private-a', 'otzaria', 'eshkolot'];
  expect(await page.evaluate(ids => packOrder(ids, x => x).map(i => ids[i]), ids)).toEqual(['eshkolot', 'otzaria', 'extra', 'private-b', 'private-a']);
  // before its id is known, a pack is placed by its file's name
  expect(await page.evaluate(() => packRank('otzaria.okpack'))).toBe(1);
});

test("beside Otzaria's library, while it is offered, a line says it is needed also when Otzaria is installed", async ({ page }) => {
  await fresh(page, null);
  await page.evaluate(() => { PKS.index = [{ id: 'eshkolot', name: 'אשכולות', manifest: 'x', size: 1 }, { id: 'otzaria', name: 'אוצריא', manifest: 'x', size: 1 }]; return fxSetup(); });
  await expect(page.locator('#pkOffer .pkown')).toHaveCount(1);
  await expect(page.locator('#pkOffer .lbitem', { has: page.locator('[data-pkget="otzaria"]') })).toContainText('גם אם תוכנת אוצריא כבר מותקנת');
  if (process.env.OK_SHOT) await page.locator('#welcome').screenshot({ path: process.env.OK_SHOT });
});

test('a book of אשכולות is exported like any book, and printed only when its pack names it in export_block', async ({ page }) => {
  await fresh(page, null);
  const ids = await page.evaluate(() => {
    PACKS.cat = { packs: [{ path: '/p/eshkolot.okpack', meta: { id: 'eshkolot', export_block: '["eshkolot:x/סגור"]' } }, { path: '/p/otzaria.okpack', meta: { id: 'otzaria' } }, { path: '/p/shut.okpack', meta: { id: 'shut', export: 'no' } }], cats: [], errors: [] };
    // a made-up book: only what bookExportItems reads of one
    const of = (p, work) => bookExportItems(/** @type {Reader.Book} */ (/** @type {unknown} */ ({ title: 'בראשית', pack: { path: p, work } })), 'text').map(x => x.id);
    return { esh: of('/p/eshkolot.okpack', 'eshkolot:תנך/בראשית'), shut: of('/p/eshkolot.okpack', 'eshkolot:x/סגור'), otz: of('/p/otzaria.okpack', 'otzaria:a'), whole: packNoExport('/p/eshkolot.okpack'), closed: packNoExport('/p/shut.okpack') };
  });
  // the library אשכולות is exported whole too; a pack marked so is not
  expect(ids.whole).toBe(false);
  expect(ids.closed).toBe(true);
  expect(ids.esh).toEqual(['print', 'text']);
  expect(ids.shut).toEqual(['print']);
  expect(ids.otz).toEqual(['print', 'text']);
});

test('the open library is downloaded from the welcome screen, opened, and updated to a new version', async ({ page }) => {
  writeManifest(lib.manifest, '1', lib.dl1);
  await fresh(page, lib.indexUrl);
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/welcome-packs.png' });
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('ספרייה להורדה', { timeout: 30_000 });
  await expect(page.locator('#pkHave')).toContainText('גרסה 1');
  // once installed it is not offered again
  await expect(page.locator('[data-pkget="dl"]')).toHaveCount(0);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  // and after a restart it is still the library
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  // a new version is published: the library updates itself to it
  expect(await page.evaluate(() => LIB.files.some(f => f.title === 'דמאי'))).toBe(false);
  copyFileSync(lib.manifest2, lib.manifest);
  asked.length = 0;
  await page.evaluate(() => fxSetup());
  await page.locator('[data-pkupd="0"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 2', { timeout: 30_000 });
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'דמאי'), null, { timeout: 30_000 });
  // only the changes were downloaded, not the whole library
  expect(asked.map(p => basename(p))).toContain('dl-1-2.okdelta');
  expect(asked.map(p => basename(p))).not.toContain('dl-2.okpack');
  // checked again with nothing new: the button itself says so for a moment, then is a button again
  await page.evaluate(() => fxSetup());
  await page.locator('[data-pkupd="0"]').click();
  await expect(page.locator('[data-pkupd="0"]')).toHaveText('מעודכן', { timeout: 30_000 });
  await expect(page.locator('[data-pkupd="0"]')).toHaveClass(/said/);
  await expect(page.locator('[data-pkupd="0"]')).toHaveText('', { timeout: 6_000 });
  await expect(page.locator('[data-pkupd="0"]')).toHaveAttribute('aria-label', 'בדיקת עדכון');
});

test('a new version with the same books, that may now be exported, comes by its small update alone', async ({ page }) => {
  const tool = (...a) => execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', ...a], { cwd: fileURLToPath(new URL('../..', import.meta.url)), stdio: 'inherit' });
  const shut = join(lib.base, 'dl-shut.okpack'), open = join(lib.base, 'dl-open.okpack'), delta = join(lib.base, 'dl-shut-open.okdelta');
  copyFileSync(lib.dl1, shut); tool('set', shut, 'export', 'no');
  copyFileSync(lib.dl1, open); tool('set', open, 'version', '1.1');
  tool('diff', shut, open, delta);
  writeManifest(lib.manifest, '1', shut);
  await fresh(page, lib.indexUrl);
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await expect(page.locator('#pkHave [data-pkexp]')).toHaveCount(0);
  asked.length = 0;
  // published without a small update: the same books, so nothing is downloaded
  tool('manifest', open, 'http://127.0.0.1:8792', lib.manifest);
  expect(await page.evaluate(() => pksUpdate(PACKS.list[0], {}).then(r => r.state))).toBe('current');
  tool('manifest', open, 'http://127.0.0.1:8792', lib.manifest, '--delta', delta);
  // the books an update is made from, as library.yml writes them into the manifest
  const m = JSON.parse(readFileSync(lib.manifest, 'utf8'));
  const good = JSON.stringify({ ...m, deltas: m.deltas.map(d => ({ ...d, from_hash: m.books_hash })) });
  // a small update that fails is told, beside the library too, and the whole library is not downloaded in its place
  writeFileSync(lib.manifest, JSON.stringify({ ...m, deltas: m.deltas.map(d => ({ ...d, from_hash: m.books_hash, sha256: '0'.repeat(64) })) }));
  await page.locator('[data-pkupd="0"]').click();
  await expect(page.locator('#pkHave .pknote:not(.pkix)')).toContainText('העדכון האחרון לא הצליח', { timeout: 30_000 });
  await expect(page.locator('#pkHave')).toContainText('גרסה 1');
  writeFileSync(lib.manifest, good);
  await page.locator('[data-pkupd="0"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1.1', { timeout: 30_000 });
  await expect(page.locator('#pkHave [data-pkexp]')).toHaveCount(1);
  await expect(page.locator('#pkHave .pknote:not(.pkix)')).toHaveCount(0);
  const files = asked.map(p => basename(p));
  expect(files).toContain('dl-shut-open.okdelta');
  expect(files).not.toContain('dl-open.okpack');
  writeManifest(lib.manifest, '1', lib.dl1);
  await page.evaluate(() => localStorage.clear());
});

const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');

test('a pack file the user received is imported: the program keeps its own copy and never touches the original', async ({ page }) => {
  const before = sha(lib.dl1);
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(lib.dl1) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); });
  await page.goto(READER);
  await expect(page.locator('#pkAddFile')).toContainText('קובץ ספרייה');
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave')).toContainText('ספרייה להורדה', { timeout: 30_000 });
  const { path, dir } = await page.evaluate(async () => ({ path: PACKS.list[0].path, dir: await DESK.call('pack_dir', {}) }));
  expect(PACKS_ONE(path, dir)).toBe(true);
  expect(sha(path)).toBe(before);
  // the copy is the library, also after a restart
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  await page.reload();
  await page.waitForFunction(p => LIB.ready && PACKS.list.length === 1 && PACKS.list[0].path === p, path);
  // removing it deletes the program's copy only
  await page.evaluate(() => fxSetup());
  await page.locator('[data-pkrm2="0"]').click();
  await page.locator('.okdlg .okdlg-ok').click();
  await expect(page.locator('#pkHave')).toHaveCount(0);
  expect(existsSync(path)).toBe(false);
  expect(sha(lib.dl1)).toBe(before);
});
const PACKS_ONE = (p, dir) => p.startsWith(dir) && basename(p) === 'dl.okpack';

test('a pack that an earlier version used where the user kept it is imported by itself', async ({ page }) => {
  const before = sha(lib.dl1);
  page.on('dialog', d => d.accept());
  await page.goto('/search.html');
  await page.evaluate(p => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packs', JSON.stringify([p])); localStorage.setItem('ok-desk-packsIndex', JSON.stringify('')); }, lib.dl1);
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'), null, { timeout: 30_000 });
  await page.evaluate(() => PKS.autoUpdate());
  const { path, dir } = await page.evaluate(async () => ({ path: PACKS.list[0].path, dir: await DESK.call('pack_dir', {}) }));
  expect(PACKS_ONE(path, dir)).toBe(true);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ok-desk-packs')))).toEqual([path]);
  expect(await page.evaluate(() => LIB.files.some(f => f.title === 'פאה'))).toBe(true);
  expect(sha(lib.dl1)).toBe(before);
});

test('a library published in parts is downloaded part by part and joined', async ({ page }) => {
  const b = readFileSync(lib.dl1), cut = Math.floor(b.length / 3);
  const p1 = lib.dl1 + '.p1', p2 = lib.dl1 + '.p2';
  writeFileSync(p1, b.subarray(0, cut)); writeFileSync(p2, b.subarray(cut));
  const url = f => `http://127.0.0.1:8792/file?path=${encodeURIComponent(f)}`;
  writeFileSync(lib.manifest, JSON.stringify({ format: 1, id: 'dl', name: 'ספרייה להורדה', kind: 'open', version: '1', file: { name: 'dl.okpack', parts: [{ url: url(p1), size: cut }, { url: url(p2), size: b.length - cut }], size: b.length, sha256: createHash('sha256').update(b).digest('hex') }, deltas: [] }));
  await fresh(page, lib.indexUrl);
  asked.length = 0;
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  expect(asked.filter(p => /\.p[12]$/.test(p))).toEqual([p1, p2]);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
});

test('a library added while the library is open joins it at once (no restart), and "בחירת טקסט" finds its books', async ({ page }) => {
  // (a library of one pack; no folder, which the file search would keep for the next tests)
  const answers = [lib.privatePack, lib.openPack];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); });
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1, { timeout: 30_000 });
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  expect(await page.evaluate(() => LIB.files.some(f => f.title === 'ברכות'))).toBe(false);
  // the places screen, while the library is open: a pack is added
  await page.evaluate(() => fxSetup());
  await page.locator('#pkAddFile').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'ברכות'), null, { timeout: 30_000 });
  // (the sections are drawn right after the scan, a moment after the book is in the list)
  await expect.poll(() => page.evaluate(() => corpBooks('משנה').map(x => x.nm)), { timeout: 10_000 }).toEqual(['ברכות']);
  // and removing it takes it out at once
  await page.evaluate(() => fxSetup());
  await page.locator('#pkHave [data-pkrm2="1"]').click();
  await page.locator('.okdlg .okdlg-ok').click();
  await page.waitForFunction(() => !LIB.files.some(f => f.title === 'ברכות'), null, { timeout: 30_000 });
  // the next tests start from a new installation
  await page.evaluate(() => localStorage.clear());
});

test('an automatic update that fails says why: a quiet notice, and the reason beside the library', async ({ page }) => {
  writeManifest(lib.manifest, '1', lib.dl1);
  await fresh(page, lib.indexUrl);
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  // a new version whose file is broken (its signature does not match)
  const m = JSON.parse(readFileSync(lib.manifest, 'utf8'));
  writeFileSync(lib.manifest, JSON.stringify({ ...m, version: '3', file: { ...m.file, sha256: '0'.repeat(64) } }));
  // as at a start, before the pack's details were read: the notice names the library, never the program's file of it
  await page.evaluate(() => { PKS.info.clear(); return PKS.autoUpdate(); });
  await expect(page.locator('#toast')).toContainText('עדכון הספרייה לא הצליח');
  await expect(page.locator('#toast')).toContainText('פגום');
  await expect(page.locator('#toast')).not.toContainText('.okpack');
  await page.evaluate(() => fxSetup());
  await expect(page.locator('#pkHave .pknote:not(.pkix)')).toContainText('העדכון האחרון לא הצליח');
  await expect(page.locator('#pkHave')).toContainText('גרסה 1');
  // once an update succeeds, the notice is gone
  writeManifest(lib.manifest, '1', lib.dl1);
  await page.evaluate(() => PKS.autoUpdate());
  await page.evaluate(() => fxSetup());
  await expect(page.locator('#pkHave .pknote:not(.pkix)')).toHaveCount(0);
  await page.evaluate(() => localStorage.clear());
});

test('an update waiting for the next start (Windows held the old file) is not downloaded again by a later check', async ({ page }) => {
  writeManifest(lib.manifest, '1', lib.dl1);
  await fresh(page, lib.indexUrl);
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  const m = JSON.parse(readFileSync(lib.manifest, 'utf8'));
  writeFileSync(lib.manifest, JSON.stringify({ ...m, version: '4' }));
  // as after a deferred swap: the finished file beside the pack, and the note that version 4 waits
  const path = await page.evaluate(() => PACKS.list[0].path);
  const next = path.replace(/\.okpack$/, '') + '.okpack.next';
  copyFileSync(path, next);
  await page.evaluate(p => localStorage.setItem('ok-desk-packNote', JSON.stringify({ [p]: { t: Date.now(), pending: '4' } })), path);
  asked.length = 0;
  await page.evaluate(() => PKS.autoUpdate());
  expect(asked.filter(p => p === lib.dl1)).toEqual([]);           // the pack itself was not asked for
  expect(asked.some(p => p === lib.manifest)).toBe(true);          // only its small manifest
  expect(await page.evaluate(p => JSON.parse(localStorage.getItem('ok-desk-packNote'))[p].pending, path)).toBe('4');
  await expect(page.locator('#toast')).not.toContainText('יושלם בהפעלה הבאה');
  // without the waiting file (it was put in place, or lost), the update comes as usual
  unlinkSync(next);
  await page.evaluate(() => PKS.autoUpdate());
  expect(asked.filter(p => p === lib.dl1).length).toBe(1);
  writeManifest(lib.manifest, '1', lib.dl1);
  await page.evaluate(() => localStorage.clear());
});

test('a library comes with its ready search index: this computer does not index its books', async ({ page }) => {
  writeManifest(lib.manifest, '1', lib.dl1);
  const m = JSON.parse(readFileSync(lib.manifest, 'utf8'));
  writeFileSync(lib.manifest, JSON.stringify({ ...m, index: lib.indexInfo }));
  await fresh(page, lib.indexUrl);
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  // the index came (in the background), and it holds the pack's books
  await page.evaluate(() => fastSync());
  await expect.poll(async () => page.evaluate(async () => { const st = await DESK.call('corpus_status', {}); const p = (st.packs || []).find(x => x.id === 'dl'); return p && p.total > 0 && p.covered === p.total; }), { timeout: 30_000 }).toBe(true);
  expect(asked.map(p => basename(p))).toContain('dl-1.okindex');
  // and the library search finds its words there
  const r = await page.evaluate(() => DESK.call('corpus_hits', { q: { mode: 'basic', terms: [{ text: 'אגסית' }], dist: 5 } }));
  expect(r.books.map(x => x.k).join()).toContain('פאה');
  // the next start does not download it again
  asked.length = 0;
  await page.evaluate(() => PKS.autoUpdate());
  await page.waitForTimeout(1000);
  expect(asked.map(p => basename(p))).not.toContain('dl-1.okindex');
  await page.evaluate(() => localStorage.clear());
});
test('an index from before some books were kept for the users of Otzaria is replaced by the new one before an export', async ({ page }) => {
  writeManifest(lib.manifest, '1', lib.dl1);
  const m = JSON.parse(readFileSync(lib.manifest, 'utf8'));
  writeFileSync(lib.manifest, JSON.stringify({ ...m, index: lib.indexInfo }));
  await fresh(page, lib.indexUrl);
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  const covered = () => page.evaluate(async () => { await PKS.ixRefresh(); const x = [...PKS.ix.values()][0]; return !!x && x.books > 0 && x.covered === x.books; });
  await expect.poll(covered, { timeout: 30_000 }).toBe(true);
  // the index here is good: an export brings nothing
  asked.length = 0;
  await page.evaluate(() => PKS.ixBeforeExport(PACKS.list[0]));
  expect(asked.map(p => basename(p))).not.toContain('dl-1.okindex');
  // the engine says that it holds words of such books (what makes it say so is tested in locks.rs)
  await page.evaluate(() => { const call = DESK.call; DESK.call = async (c, a) => { const r = await call(c, a); return c === 'pack_index_status' ? r.map(x => ({ ...x, guarded: true })) : r; }; });
  await page.evaluate(() => PKS.ixBeforeExport(PACKS.list[0]));
  expect(asked.map(p => basename(p))).toContain('dl-1.okindex');
  expect(await covered()).toBe(true);
  await page.evaluate(() => localStorage.clear());
});
test('a library that came without a search index gets one built here; its export carries it, ready to search at once', async ({ page }) => {
  let file = lib.privatePack;
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(file) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); });
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1, { timeout: 30_000 });
  // built in the background; the line beside the library says how far it is, and then that it is up to date
  await expect(page.locator('#pkHave .pkix')).toContainText('אינדקס החיפוש מעודכן', { timeout: 30_000 });
  const p = await page.evaluate(() => PACKS.list[0].path);
  const st = await page.evaluate(p => DESK.call('pack_index_status', { packs: [p] }), p);
  expect(st[0].books).toBeGreaterThan(0);
  expect(st[0].covered).toBe(st[0].books);
  expect(st[0].manifest).toBe(false);
  // the export carries the index
  const dest = join(lib.base, 'exported-private.okpack');
  const r = await page.evaluate(async d => {
    const p = PACKS.list[0].path; const { job, index } = await DESK.call('pack_export', { path: p, dest: d });
    for (;;) { await new Promise(r => setTimeout(r, 200)); const s = await DESK.call('pack_download_status', { job }); if (s.state !== 'running') return { state: s.state, index }; }
  }, dest);
  expect(r).toEqual({ state: 'ok', index: true });
  // the library is removed (its index goes with it), and the exported file is imported, as on another computer
  await page.locator('[data-pkrm2="0"]').click();
  await page.locator('.okdlg .okdlg-ok').click();
  await expect(page.locator('#pkHave')).toHaveCount(0);
  await page.evaluate(() => { window.__ixCalls = []; const c0 = DESK.call; DESK.call = async function(cmd, a){ const r = await c0.call(this, cmd, a); if (/^pack_index/.test(cmd)) __ixCalls.push([cmd, r]); return r; }; });
  file = dest;
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('#pkHave .pkix')).toContainText('אינדקס החיפוש מעודכן', { timeout: 10_000 });
  // nothing was built here: the index came inside the file
  const calls = await page.evaluate(() => __ixCalls);
  const ens = calls.filter(c => c[0] === 'pack_index_ensure');
  expect(ens.length).toBeGreaterThan(0);
  expect(ens.every(c => c[1].started.length === 0)).toBe(true);
  expect(calls.some(c => c[0] === 'pack_index_build')).toBe(false);
  // and the library search finds its words in it
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'בראשית'));
  await page.evaluate(() => fastSync());
  const found = await page.evaluate(() => DESK.call('corpus_hits', { q: { mode: 'basic', terms: [{ text: 'המדויק' }], dist: 5 } }));
  expect(found.total).toBeGreaterThan(0);
  const cs = await page.evaluate(() => DESK.call('corpus_status', {}));
  const pk = (cs.packs || []).find(x => x.id === 'private');
  expect(pk && pk.covered).toBe(pk && pk.total);
  // the next tests start from a new installation
  await page.evaluate(async () => { for (const h of PACKS.list) await DESK.call('pack_remove', { path: h.path }); localStorage.clear(); });
});
test('a work desk in another window does not repeat the background work (updates, the index, the update check)', async ({ page }) => {
  writeManifest(lib.manifest, '1', lib.dl1);
  await fresh(page, lib.indexUrl);
  await page.locator('[data-pkget="dl"]').click();
  await expect(page.locator('#pkHave')).toContainText('גרסה 1', { timeout: 30_000 });
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  // the same program, as the copy that a desk opened in another window runs
  await page.goto(READER + '&ws=d1');
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  const calls = await page.evaluate(async () => {
    const calls = []; const c0 = DESK.call;
    DESK.call = function(cmd, a){ calls.push(cmd); return c0.call(this, cmd, a); };
    await PKS.autoUpdate(); await fastSync();
    DESK.call = c0; return calls;
  });
  expect(calls).not.toContain('net_json');
  expect(calls).not.toContain('corpus_sync');
  expect(calls).toContain('corpus_status');
  // the main window does them
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'פאה'));
  const main = await page.evaluate(async () => {
    const calls = []; const c0 = DESK.call;
    DESK.call = function(cmd, a){ calls.push(cmd); return c0.call(this, cmd, a); };
    await PKS.autoUpdate(); await fastSync();
    DESK.call = c0; return calls;
  });
  expect(main).toContain('net_json');
  expect(main).toContain('corpus_sync');
  await page.evaluate(() => localStorage.clear());
});
