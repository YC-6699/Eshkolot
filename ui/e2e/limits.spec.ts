// A limited book (41-limits.ts, okcore limits.rs): it is read as every book, and what is taken out of it in a day is counted:
// 5% of its words, and never less than a thousand. A document written on it keeps only what the user wrote (mine/hollow.rs).
import { test, expect, type Page, type APIRequestContext, type FrameLocator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const lib: { base: string; data: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'מוגבלים'), pack = join(dir, 'מוגבלת.okpack'), BOOK = 'ספר מוגבל', FREE = 'ספר חופשי';
const api = async (request: APIRequestContext, cmd: string, args: unknown) => (await request.post(`/api/${cmd}`, { data: args })).text();
/** 40 passages of 50 words, none like another */
const L = 'אבגדהוזחטיכלמנסעפצקרשת';
const word = (i: number): string => (L[i % 22] ?? '') + (L[Math.floor(i / 22) % 22] ?? '') + (L[Math.floor(i / 484) % 22] ?? '') + 'ם';
const line = (n: number): string => Array.from({ length: 50 }, (_, i) => word(n * 50 + i)).join(' ');

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  const db = join(dir, 'src.db'), d = new DatabaseSync(db);
  d.exec(`CREATE TABLE category (id INTEGER PRIMARY KEY, parentId INTEGER, title TEXT, orderIndex INTEGER);
    CREATE TABLE book (id INTEGER PRIMARY KEY, title TEXT, categoryId INTEGER, totalLines INTEGER, orderIndex INTEGER, fileType TEXT);
    CREATE TABLE line (id INTEGER PRIMARY KEY, bookId INTEGER, lineIndex INTEGER, content TEXT, heRef TEXT);
    CREATE TABLE connection_type (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE link (id INTEGER PRIMARY KEY, sourceBookId INTEGER, targetBookId INTEGER, sourceLineId INTEGER, targetLineId INTEGER, targetLineIndex INTEGER, connectionTypeId INTEGER, baseProvenance INTEGER);
    INSERT INTO category VALUES (1, NULL, 'הלכה', 1);
    INSERT INTO book VALUES (1, '${BOOK}', 1, 43, 1, 'txt'), (2, '${FREE}', 1, 43, 2, 'txt');`);
  const put = d.prepare('INSERT INTO line (id, bookId, lineIndex, content) VALUES (?, ?, ?, ?)');
  for (const [id, name] of [[1, BOOK], [2, FREE]] as const) {
    const ls = [`<h1>${name}</h1>`, '<h2>סימן א</h2>', ...Array.from({ length: 40 }, (_, n) => line(n))];
    ls.forEach((l, i) => put.run(id * 1000 + i, id, i, l));
  }
  d.close();
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'build-otzaria-db', db, pack, '--id', 'limits', '--name', 'חבילה מוגבלת', '--priority', '10'], { cwd: repo, stdio: 'inherit' });
  const p = new DatabaseSync(pack);
  const work = p.prepare('SELECT work FROM book WHERE title = ?').get(BOOK)?.['work'];
  p.prepare('INSERT INTO pack(key, value) VALUES (?, ?)').run('limited', JSON.stringify([work]));
  p.close();
});

async function open(page: Page) {
  await page.goto('/search.html');
  await page.evaluate(p => { localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packs', JSON.stringify([p])); }, pack);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 1);
  await page.evaluate(() => limitLoad());
}
const pathOf = (page: Page, title: string) => page.evaluate(t => LIB.files.find(f => f.title === t)?.path ?? '', title);
/** chooses passages of the book shown, from one to another */
const choose = (page: Page, from: number, to: number) => page.evaluate(([a, b]) => {
  const ps = [...document.querySelectorAll<HTMLElement>('#view .plain p')].filter(p => (p.textContent ?? '').length > 100);
  const r = document.createRange(), x = ps[a ?? 0], y = ps[b ?? 0];
  if (!x || !y) throw new Error('no passage ' + ps.length);
  r.setStartBefore(x); r.setEndAfter(y);
  const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
}, [from, to]);
const clip = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test('copying is counted, too much is refused whole, and a free book has no limit', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.evaluate(p => go({ p }), await pathOf(page, BOOK));
  await expect(page.locator('#view .plain')).toContainText(word(0));
  await choose(page, 0, 9);
  await page.keyboard.press('Control+c');
  await expect.poll(() => clip(page)).toContain(word(499));
  // the same passage again takes nothing more, and the next one that is too much is refused, with nothing on the clipboard
  await page.keyboard.press('Control+c');
  await choose(page, 12, 30);
  await page.keyboard.press('Control+c');
  const box = page.locator('.okdlg', { hasText: 'מותר להעתיק או לייצא עד 1,000 מילים ביום' });
  await expect(box).toBeVisible();
  await expect(box).toContainText(/נשארו היום 50\d מילים/);
  expect(await clip(page)).toContain(word(0));
  await box.getByRole('button', { name: 'הבנתי' }).click();
  // the window about the book says the rule and what is left
  await page.evaluate(t => { const f = LIB.files.find(x => x.title === t); return f ? bookAboutOpen(f) : undefined; }, BOOK);
  await expect(page.locator('#panel')).toContainText('עד 5% ביום (1,000 מילים)');
  await expect(page.locator('#panel')).toContainText(/נשארו היום: 50\d מילים להעתקה, 2,000 להדפסה/);
  // on paper it is counted apart; a file is a copy
  expect(await page.evaluate(async t => {
    const f = LIB.files.find(x => x.title === t), text = f ? await getBookText(f) : '';
    return [await limitTake([f], text, 'print'), document.querySelectorAll('.okdlg').length];
  }, BOOK)).toEqual([true, 0]);
  await page.evaluate(() => closePanel());
  // another book, with the very same words, has no limit
  await page.evaluate(p => go({ p }), await pathOf(page, FREE));
  await expect(page.locator('#view .plain')).toContainText(word(0));
  await choose(page, 0, 39);
  await page.keyboard.press('Control+c');
  await expect.poll(() => clip(page)).toContain(word(1999));
});

test('a document on a limited book keeps only what was written, and stands beside the book itself', async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  const path = await pathOf(page, BOOK);
  await page.evaluate(t => { const f = LIB.files.find(x => x.title === t); if (f) writeOnBook(f, false); }, BOOK);
  await page.locator('#wbOk').click();
  const fr: FrameLocator = page.frameLocator('#main .wrFrame:not([hidden])');
  await expect(fr.locator('section.ws-main')).toContainText(word(1999));
  // a note on three words of the book
  await fr.locator('section.ws-main > p').first().click();
  await page.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.keyboard.press('Control+Alt+d');
  await page.keyboard.type('דברי הביאור שכתבתי');
  await page.keyboard.press('Control+s');
  const id = Number(/write=(\d+)/.exec(page.url())?.[1]);
  await expect.poll(() => api(request, 'mine_doc_get', { id })).toContain('דברי הביאור שכתבתי');
  // what is kept on the disk
  const db = new DatabaseSync(join(lib.data, 'mine.sqlite'), { readOnly: true });
  const kept = String(db.prepare('SELECT body FROM doc WHERE id = ?').get(id)?.['body']);
  db.close();
  expect(kept).toContain('דברי הביאור שכתבתי');
  expect(kept).not.toContain(word(60));
  // its words are counted when they are copied out of the editor too
  await fr.locator('section.ws-main > p').nth(1).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  const box = page.locator('.okdlg', { hasText: 'ספר מוגבל' });
  await expect(box).toBeVisible();
  await box.getByRole('button', { name: 'הבנתי' }).click();
  // on its pages: with the book's text, or without it
  await page.keyboard.press('Control+p');
  await expect(fr.locator('#wpgPages')).toContainText(word(1999));
  await fr.locator('#wpgBare').check();
  await expect(fr.locator('#wpgPages')).not.toContainText(word(60));
  await expect(fr.locator('#wpgPages')).toContainText('דברי הביאור שכתבתי');
  // in the library: a commentary of the book, and no second copy of it
  await page.evaluate(n => writePublish(n), id);
  const comm = await page.evaluate(p => LIB.files.filter(f => f.target != null && LIB.files[f.target]?.path === p).map(f => f.path), path);
  expect(comm).toHaveLength(1);
  const root = join(lib.data, 'added', 'החיבורים שלי');
  const texts = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.txt') && f.includes(BOOK)).map(f => readFileSync(join(root, f), 'utf8'));
  expect(texts).toHaveLength(1);
  // (Home goes to the head of the line on the screen, wherever the paragraph was clicked)
  expect(texts[0]).toMatch(/\n<b>[א-ת]+ [א-ת]+ [א-ת]+\.<\/b> דברי הביאור שכתבתי/);
  expect(texts[0]).not.toContain(word(60));
  await page.evaluate(n => DESK.call('mine_doc_unpublish', { id: n }), id);
  await api(request, 'mine_doc_del', { id });
});
