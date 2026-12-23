// A book imported in the program itself (האשכול שלי ← ספרים שהוספתי, reader/src/74-mine-books.ts, 09-added-store.ts) is kept by the
// engine (crates/okcore/src/added.rs), so it opens and is searched like every book; a file an older version kept in the
// window's own storage moves there at the start; taking a book out removes the program's copy.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'תיקייה לצד ספרים שנוספו');

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
const added = async (request: APIRequestContext) => (await api(request, 'added_info')).files.map(f => f.name);

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר של התיקייה.txt'), '<h1>ספר של התיקייה</h1>\n<h2>פרק א</h2>\nשורה של הספר שבתיקייה\n');
});
// the engine's folder of added books is one for all the tests of the run: each test leaves it empty
test.afterEach(async ({ request }) => { for (const name of await added(request)) await api(request, 'added_remove', { name }); });

async function openLibrary(page: Page) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'ספר של התיקייה'));
}
const places = async (page: Page) => { await page.goto('/search.html'); await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true')); };

test('a book added in the program opens with its own text, is found by the search, and is taken out again', async ({ page, request }) => {
  await places(page);
  await openLibrary(page);
  // a file dropped on the window is imported, and listed in the Eshkol (האשכול שלי ← ספרים שהוספתי)
  await page.evaluate(() => mineDropped([new File(['<h1>ספר שנוסף</h1>\n<h2>פרק א</h2>\nזה הטקסט של הספר שנוסף, ובו המילה קלמנטינה\n'], 'ספר שנוסף.txt', { type: 'text/plain' })]));
  const row = page.locator('#mbList .mbrow.book', { hasText: 'ספר שנוסף' });
  await expect(row.locator('.mbhow')).toContainText('עותק בתוכנה');
  // a click opens it, and it is a book like any other
  await row.locator('.mbname').click();
  await expect(page.locator('#content')).toContainText('זה הטקסט של הספר שנוסף');
  expect(await page.evaluate(() => LIB.files[ST.bookId ?? -1]?.path)).toBe('ספרים שהוספתי/ספר שנוסף.txt');
  expect(await added(request)).toEqual(['ספר שנוסף.txt']);
  // found by the library's search
  await page.goto(READER + '#search=1');
  await page.getByPlaceholder('הקלידו מילים לחיפוש').fill('קלמנטינה');
  await page.locator('#sGo').click();
  await expect(page.locator('#sMain .sbook .sbt')).toContainText('ספר שנוסף', { timeout: 30_000 });
  // it is there after the program starts again
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.path === 'ספרים שהוספתי/ספר שנוסף.txt'));
  // taken out in the same window: the program's copy is gone, and so is its place in the library
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbList .mbrow.book', { hasText: 'ספר שנוסף' }).locator('[data-act=more]').click();
  await page.locator('#ctx button', { hasText: 'הסרה מהתוכנה' }).click();
  await page.locator('.okdlg button', { hasText: 'הסרה' }).click();
  await page.waitForFunction(() => LIB.ready && !LIB.files.some(f => f.path.startsWith('ספרים שהוספתי/')) && !LIB.roots.some(r => r.added));
  expect(await added(request)).toEqual([]);
});

test('a large file goes to the engine in parts and arrives whole', async ({ page, request }) => {
  await places(page);
  await openLibrary(page);
  // 7 MB: three parts
  const size = await page.evaluate(async () => {
    const line = 'שורה של ספר גדול מאוד שנשלח למנוע בחלקים '.repeat(20) + '\n';
    const f = new File(['<h1>ספר גדול</h1>\n<h2>פרק א</h2>\n', line.repeat(Math.ceil(7e6 / new Blob([line]).size)), 'סוף הספר הגדול\n'], 'ספר גדול.txt');
    const parts: number[] = [];
    await addedSend(f, f.name, n => parts.push(n));
    return { size: f.size, parts: parts.length };
  });
  expect(size.parts).toBe(3);
  expect((await api(request, 'added_info')).files).toMatchObject([{ name: 'ספר גדול.txt', size: size.size }]);
});

test("a book an older version kept in the window's own storage moves to the engine at the start, and opens", async ({ page, request }) => {
  await places(page);
  // as the older version kept it: the file itself, under its path in the library
  await page.evaluate(() => new Promise<void>((res, rej) => {
    const rq = indexedDB.open('ohalei-kedem', 3);
    rq.onupgradeneeded = () => { for (const st of ['kv', 'idx', 'files']) if (!rq.result.objectStoreNames.contains(st)) rq.result.createObjectStore(st); };
    rq.onerror = () => rej(rq.error);
    rq.onsuccess = () => {
      const tx = rq.result.transaction('files', 'readwrite');
      tx.objectStore('files').put({ name: 'ספר ישן.txt', blob: new Blob(['<h1>ספר ישן</h1>\n<h2>פרק א</h2>\nטקסט של ספר שנוסף בגרסה קודמת\n']), t: Date.now() }, 'ספרים שהוספתי/ספר ישן.txt');
      tx.oncomplete = () => { rq.result.close(); res(); };
      tx.onerror = () => rej(tx.error);
    };
  }));
  await openLibrary(page);
  await page.waitForFunction(() => LIB.files.some(f => f.path === 'ספרים שהוספתי/ספר ישן.txt'));
  expect(await added(request)).toEqual(['ספר ישן.txt']);
  expect(await page.evaluate(async () => (await addedFiles()).length)).toBe(0);
  await page.evaluate(() => go({ p: 'ספרים שהוספתי/ספר ישן.txt' }));
  await expect(page.locator('#content')).toContainText('טקסט של ספר שנוסף בגרסה קודמת');
});
