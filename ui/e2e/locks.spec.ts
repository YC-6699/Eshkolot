// A book its source allowed to Otzaria alone (85-locks.ts, okcore locks.rs) is locked in the pack: it is in the list, and
// nothing of its words comes from anywhere in the program; the action that takes the lock off reads Otzaria's library on
// the computer, and then the book is like every book.
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'נעולים'), otzaria = join(dir, 'otzaria'), db = join(otzaria, 'seforim.db'), pack = join(dir, 'נעולה.okpack');
const WORD = 'צפרירונית';
const api = async (request: APIRequestContext, cmd: string, args: unknown) => (await request.post(`/api/${cmd}`, { data: args })).text();

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(otzaria, { recursive: true });
  const d = new DatabaseSync(db);
  d.exec(`CREATE TABLE category (id INTEGER PRIMARY KEY, parentId INTEGER, title TEXT, orderIndex INTEGER);
    CREATE TABLE source (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE book (id INTEGER PRIMARY KEY, title TEXT, categoryId INTEGER, totalLines INTEGER, orderIndex INTEGER, fileType TEXT, sourceId INTEGER);
    CREATE TABLE line (id INTEGER PRIMARY KEY, bookId INTEGER, lineIndex INTEGER, content TEXT, heRef TEXT);
    CREATE TABLE connection_type (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE link (id INTEGER PRIMARY KEY, sourceBookId INTEGER, targetBookId INTEGER, sourceLineId INTEGER, targetLineId INTEGER, targetLineIndex INTEGER, connectionTypeId INTEGER, baseProvenance INTEGER);
    INSERT INTO connection_type VALUES (1, 'COMMENTARY');
    INSERT INTO category VALUES (1, NULL, 'משנה', 1);
    INSERT INTO source VALUES (1, 'Free'), (2, 'OnlyOtzaria');
    INSERT INTO book VALUES (1, 'ברכות', 1, 4, 1, 'txt', 1), (2, 'ביאור סגור על ברכות', 1, 4, 2, 'txt', 2);`);
  const put = d.prepare('INSERT INTO line (id, bookId, lineIndex, content) VALUES (?, ?, ?, ?)');
  const books: [number, string, string][] = [[1, 'ברכות', 'משנה מספר'], [2, 'ביאור סגור על ברכות', `${WORD} היא מילה של הספר הסגור, ובה מתבארת משנה מספר`]];
  for (const [id, name, text] of books) {
    [`<h1>${name}</h1>`, '<h2>פרק א</h2>', `${text} אחת`, `${text} שתיים`].forEach((l, i) => put.run(id * 100 + i, id, i, l));
  }
  d.exec("INSERT INTO link VALUES (1, 1, 2, 102, 202, 2, 1, 2), (2, 1, 2, 103, 203, 3, 1, 2)");
  d.close();
  const list = join(dir, 'locked.json');
  writeFileSync(list, JSON.stringify({ sources: ['OnlyOtzaria'] }));
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const tool = (...a: string[]) => execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', ...a], { cwd: repo, stdio: 'inherit' });
  tool('build-otzaria-db', db, pack, '--id', 'locks', '--name', 'חבילה עם נעולים', '--priority', '10', '--locked', list);
  tool('lock', pack, list, '--db', db);
});

async function open(page: Page) {
  await page.goto('/search.html');
  await page.evaluate(p => { localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packs', JSON.stringify([p])); }, pack);
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 1);
}
const pathOf = (page: Page, title: string) => page.evaluate(t => LIB.files.find(f => f.title === t)?.path ?? '', title);

test('a locked book is listed, says why it is closed, and its words are nowhere', async ({ page, request }) => {
  await open(page);
  const path = await pathOf(page, 'ביאור סגור על ברכות');
  expect(path).not.toBe('');
  await page.evaluate(p => go({ p }), path);
  await expect(page.locator('.lockpg h1')).toHaveText('ביאור סגור על ברכות');
  await expect(page.locator('.lockpg')).toContainText('התוכנה צריכה לקרוא את מאגר אוצריא');
  // (the user is told that the program reads Otzaria's library, never of a lock: Otzaria's request)
  await expect(page.locator('.lockpg')).not.toContainText(/נעי?ל|נעול/);
  await expect(page.locator('#lkGet')).toBeVisible();
  // what every other way to the book's words gives
  const src = await page.evaluate(p => { const f = LIB.byPath.get(p); return f?.pack ? { pack: f.pack.path, id: f.pack.id, path: f.pack.path } : null; }, path);
  expect(src).not.toBeNull();
  for (const cmd of ['book_text', 'pack_book', 'book_open']) expect(await api(request, cmd, { ...src, title: 'x' })).not.toContain(WORD);
  // it is no commentary to choose, and is not exported
  expect(await page.evaluate(p => { const b = LIB.files.find(f => f.title === 'ברכות'), k = LIB.byPath.get(p); return b && k ? [commOk(k), !!bookNoExport(k)] : []; }, path)).toEqual([false, true]);
  // the search does not find it, when the open book is there already
  const hits = (w: string) => page.evaluate(async q => (await DESK.call('corpus_hits', { q: { mode: 'basic', terms: [{ text: q }] } })).total, w);
  await expect.poll(() => hits('משנה'), { timeout: 30000 }).toBeGreaterThan(0);
  expect(await hits(WORD)).toBe(0);
  // with no library of Otzaria the action says so
  await page.locator('#lkGo').click();
  await expect(page.locator('#lkSay')).toContainText('לא נמצא במחשב');
});

test('the action reads Otzaria\'s library and the book opens, also in the search', async ({ page }) => {
  await open(page);
  const path = await pathOf(page, 'ביאור סגור על ברכות');
  await page.evaluate(p => go({ p }), path);
  await expect(page.locator('.lockpg')).toBeVisible();
  page.on('dialog', d => void d.accept(db));   // the file chooser is a prompt in the browser
  await page.locator('#lkPick').click();
  await expect(page.locator('#view')).toContainText(WORD, { timeout: 20000 });
  await expect(page.locator('.lockpg')).toHaveCount(0);
  expect(await page.evaluate(p => lockOn(LIB.byPath.get(p)), path)).toBe(false);
  await expect.poll(() => page.evaluate(async q => (await DESK.call('corpus_hits', { q: { mode: 'basic', terms: [{ text: q }] } })).total, WORD), { timeout: 30000 }).toBeGreaterThan(0);
  // and so it stays after a new start
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 1);
  expect(await page.evaluate(p => lockOn(LIB.byPath.get(p)), path)).toBe(false);
});

test('Otzaria\'s library is updated while the program is open: the next scan opens the book again by itself', async ({ page }) => {
  await open(page);
  const path = await pathOf(page, 'ביאור סגור על ברכות');
  expect(await page.evaluate(p => lockOn(LIB.byPath.get(p)), path)).toBe(false);
  const d = new DatabaseSync(db);
  d.exec("UPDATE line SET content = '<h1>ביאור סגור</h1>' WHERE bookId = 2 AND lineIndex = 0; CREATE TABLE more (x); INSERT INTO more VALUES (zeroblob(100000));");
  d.close();
  await page.evaluate(() => scanLibrary());
  expect(await page.evaluate(p => lockOn(LIB.byPath.get(p)), path)).toBe(true);
  await page.evaluate(() => afterScanQuiet());
  await expect.poll(() => page.evaluate(p => lockOn(LIB.byPath.get(p)), path), { timeout: 20000 }).toBe(false);
});
