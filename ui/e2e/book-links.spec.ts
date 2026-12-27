// Links to a book and to a place in it (87-book-links.ts): the book's ⋯ copies a link to the book, the menu of
// chosen words a link to the place; opened, the link shows the book at its words, marked — found by the words even
// when the line it names is not theirs any more — and a book the library does not have is told, not opened.
import { test, expect, type Page } from '@playwright/test';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

async function openLibrary(page: Page) {
  const answers = [lib.openPack];
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'בראשית'));
  // what is copied is kept where the test reads it
  await page.evaluate(() => {
    const w = window as unknown as { copied: string[] };
    w.copied = [];
    navigator.clipboard.writeText = async (t: string) => { w.copied.push(t); };
  });
}
const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied: string[] }).copied.slice(-1)[0] ?? '');

test('a link to a book and to words in it opens them, and a book that is not here is told', async ({ page }) => {
  await openLibrary(page);
  await page.evaluate(() => { const f = LIB.files.find(b => b.title === 'בראשית'); if (f) go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId]?.title === 'בראשית');

  // the book's ⋯: a link to the book
  await expect(page.locator('#nvTools #bMore5')).toBeVisible({ timeout: 20_000 });
  await page.locator('#bMore5').click();
  await page.locator('#barMore #bLink5').click();
  const bookLink = await copied(page);
  expect(bookLink).toMatch(/^eshkolot:\/\/open\?p=[^&]+&w=test%3A/);
  expect(bookLink).toContain('t=' + encodeURIComponent('בראשית'));

  // a line of text chosen: a link to the place, with its words
  const chosen = await page.evaluate(() => {
    const line = Array.from(document.querySelectorAll('#content [data-i]')).find(x => (x.textContent || '').trim().split(/\s+/).length > 2);
    if (!line) return '';
    const r = document.createRange(); r.selectNodeContents(line);
    const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
    linkCopySel({ text: r.toString() });
    return r.toString();
  });
  expect(chosen.trim().split(/\s+/).length).toBeGreaterThan(1);
  const placeLink = await copied(page);
  expect(placeLink).toMatch(/&l=\d+&q=/);
  const want = await page.evaluate(u => linkParse(u), placeLink);
  expect(want && want.q).toBe(await page.evaluate(t => linkWords(t), chosen));

  // a link comes from anywhere: whatever its words are, they are held to what a link of ours has
  const long = await page.evaluate(() => linkParse('eshkolot://open?p=x&w=y&q=' + encodeURIComponent(Array(400).fill('מִלָּה').join(' '))));
  expect(long && long.q).toBe(Array(12).fill('מלה').join(' '));

  // opened: a tab of its own, the book at that line, the words marked
  const tabs = await page.evaluate(() => (S.tabs ?? []).length);
  await page.evaluate(() => go({}));
  expect(await page.evaluate(u => linkOpen(u), placeLink)).toBe(true);
  await page.waitForFunction(n => (S.tabs ?? []).length === n + 1 && ST.bookId != null && LIB.files[ST.bookId]?.title === 'בראשית', tabs);
  await expect(page.locator(`#content .hitw`)).toHaveCount(1);
  await expect(page.locator('#content .hitw mark.fbm').first()).toBeVisible();
  expect(await page.evaluate(() => ST.line)).toBe(want?.l);

  // the line moved (an update of the library): the words find their line
  const moved = placeLink.replace(/&l=\d+/, '&l=0');
  expect(await page.evaluate(u => linkOpen(u), moved)).toBe(true);
  await page.waitForFunction(l => ST.line === l, want?.l);

  // a book this library does not have: told, nothing opened
  const n2 = await page.evaluate(() => (S.tabs ?? []).length);
  expect(await page.evaluate(() => linkOpen('eshkolot://open?p=other&w=other%3A%D7%A1%D7%A4%D7%A8&t=%D7%A1%D7%A4%D7%A8%20%D7%90%D7%97%D7%A8'))).toBe(false);
  await expect(page.locator('#toast')).toContainText('ספר אחר');
  expect(await page.evaluate(() => (S.tabs ?? []).length)).toBe(n2);

  // the link to the book opens its beginning
  expect(await page.evaluate(u => linkOpen(u), bookLink)).toBe(true);
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId]?.title === 'בראשית' && ST.line == null);

  // a link put in by hand: pasted into the library's filter (inside other text), it opens and is not pasted
  const n3 = await page.evaluate(() => (S.tabs ?? []).length);
  await page.evaluate(u => {
    const box = document.querySelector('#libfilter');
    if (!(box instanceof HTMLInputElement)) throw new Error('no filter');
    const dt = new DataTransfer(); dt.setData('text/plain', `ראה כאן: <${u}> תודה`);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, placeLink);
  await page.waitForFunction(({ n, l }) => (S.tabs ?? []).length === n + 1 && ST.line === l, { n: n3, l: want?.l ?? -1 });
  expect(await page.locator('#libfilter').inputValue()).toBe('');

  // written in the home page's box, Enter opens it
  await page.evaluate(() => go({}));
  const n4 = await page.evaluate(() => (S.tabs ?? []).length);
  await page.locator('#hmQi').fill(bookLink);
  await page.locator('#hmQi').press('Enter');
  await page.waitForFunction(n => (S.tabs ?? []).length === n + 1 && ST.bookId != null && LIB.files[ST.bookId]?.title === 'בראשית', n4);
});
