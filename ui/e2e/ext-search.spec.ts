// חיפוש בתוכנה אחרת (the engine's extsearch, reader/src/97-ext-search.ts): the search of our form written in the
// syntax of the Responsa Project / as Otzar HaChochma's words, and the ways in — the button at the head of the
// search form and the rows inside "חיפוש" of the menu of chosen words. Nothing here sends a search: the test
// server is not Windows, where `ext_search_send` only says so, and the test never asks it.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');

const READER = '/index.html?desk=1';

async function openLibrary(page: Page) {
  const dir = join(lib.base, 'חיפוש בתוכנה אחרת');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ספר.txt'), '<h1>ספר</h1>\n<h2>פרק א</h2>\nמצות נר חנוכה איש וביתו.\n');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction('LIB.ready && LIB.files.length >= 1');
  await page.goto(READER + '#search=1');
}

type Line = { text: string; notes: string[]; adjacent: boolean; prefixes: boolean };
async function line(request: APIRequestContext, prog: 'responsa' | 'otzar', q: object): Promise<Line> {
  return (await request.post('/api/ext_search_line', { data: { prog, q } })).json();
}

test('the search is written in the other program\'s own syntax', async ({ request }) => {
  const exact = { mode: 'basic', terms: [{ text: 'נר' }, { text: 'חנוכה' }], dist: 0, order: true };
  expect((await line(request, 'responsa', exact)).text).toBe('נר חנוכה');
  const o = await line(request, 'otzar', exact);
  expect(o.text).toBe('נר חנוכה');
  expect(o.adjacent).toBe(true);

  // with prefixes and full / defective spelling, up to three words between them, in any order
  const wide = { mode: 'basic', terms: [{ text: 'נר', pre: true, plene: true }, { text: 'חנוכה', pre: true, suf: true }], dist: 3, order: false };
  const r = await line(request, 'responsa', wide);
  expect(r.text).toContain('#!נר');
  expect(r.text).toContain('[-4:4]');
  expect(r.text).toContain('#חנוכה#');
  expect((await line(request, 'otzar', wide)).prefixes).toBe(true);

  // what the other program cannot be asked is said, never dropped silently
  const approx = { mode: 'basic', terms: [{ text: 'חנוכה', approx: true }], dist: 0, order: true };
  expect((await line(request, 'responsa', approx)).notes.length).toBeGreaterThan(0);

  // the test server's computer has none of the programs
  const st = await (await request.post('/api/ext_search_status', { data: {} })).json();
  expect(st.programs.map((p: { prog: string }) => p.prog)).toEqual(['responsa', 'otzar']);
});

test('the button of the search form and the rows of the menu are there only with such a program, and nothing moves', async ({ page }) => {
  await openLibrary(page);
  const clear = page.locator('.sptop #sClear');
  await expect(clear).toBeVisible();
  await expect(page.locator('#sExt')).toHaveCount(0);
  await expect(page.locator('#sBasic')).toBeVisible();
  await page.waitForTimeout(900);   // the panel has slid in
  const before = await clear.boundingBox();
  const modes = await page.locator('.sptop .spmodes').boundingBox();

  // a computer with both programs
  await page.evaluate(`EXTS.st = { can: true, programs: [
    { prog: 'responsa', name: 'פרויקט השו"ת', exe: 'C:/r/responsa.exe' }, { prog: 'otzar', name: 'אוצר החכמה', exe: 'C:/o/otzar.exe' }] }; extPlace()`);
  const btn = page.locator('#sExt');
  await expect(btn).toBeVisible();
  expect(await clear.boundingBox()).toEqual(before);
  expect(await page.locator('.sptop .spmodes').boundingBox()).toEqual(modes);
  expect(await page.evaluate('CTX_ITEMS.extresp.when() && CTX_ITEMS.extotzar.when()')).toBe(true);
  // inside "חיפוש" of the menu, also for a user whose kept layout does not name them
  expect(await page.evaluate(`(() => { const g = ctxLayout().find(x => x && x.g === 'search'); return !!g && g.items.includes('extresp') && g.items.includes('extotzar'); })()`)).toBe(true);
  expect(await page.evaluate(`(() => { S.ctxLayout = [{ g: 'search', t: 'חיפוש', ic: 'search', items: ['search'] }, 'copy']; const L = ctxLayout(); S.ctxLayout = null;
    const g = L.find(x => x && x.g === 'search'); return !!g && g.items.includes('extresp') && !L.some(x => x && x.g === 'more' && x.items.includes('extresp')); })()`)).toBe(true);

  // two programs: the button opens a short list
  await btn.click();
  await expect(page.locator('#ctx button')).toHaveCount(2);
  await expect(page.locator('#ctx')).toContainText('אוצר החכמה');
  await page.keyboard.press('Escape');

  // the user's switch takes all of it away
  await page.evaluate('S.extSearch = false; extPlace()');
  await expect(page.locator('#sExt')).toHaveCount(0);
  expect(await page.evaluate('CTX_ITEMS.extresp.when()')).toBe(false);
  await page.evaluate('S.extSearch = true; extPlace()');
  await expect(page.locator('#sExt')).toBeVisible();
});

test('the shortcuts send the words chosen in the book, else the search as it is written, and their keys are the user\'s to choose', async ({ page }) => {
  // what would be sent is caught here, and never reaches the engine
  const sent: { prog: string; q: { terms: { text: string }[] } }[] = [];
  await page.route('**/api/ext_search_send', async r => {
    sent.push(r.request().postDataJSON());
    await r.fulfill({ json: { ok: true, text: 'נשלח', notes: [], why: null } });
  });
  const words = (i: number) => sent[i]?.q.terms.map(t => t.text);
  await openLibrary(page);
  await expect(page.locator('#sBasic')).toBeVisible();
  // no such program: the key does nothing
  await page.locator('#sBasic').fill('נר חנוכה');
  await page.keyboard.press('Alt+KeyB');
  await page.waitForTimeout(200);
  expect(sent.length).toBe(0);

  await page.evaluate(`EXTS.st = { can: true, programs: [
    { prog: 'responsa', name: 'פרויקט השו"ת', exe: 'C:/r/responsa.exe' }, { prog: 'otzar', name: 'אוצר החכמה', exe: 'C:/o/otzar.exe' }] }; extPlace()`);
  // while typing: the words in the box, with no need to run the search first
  await page.locator('#sBasic').fill('מצות נר');
  await page.keyboard.press('Alt+KeyB');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]?.prog).toBe('responsa');
  expect(words(0)).toEqual(['מצות', 'נר']);
  // the syntax too is read as it is written now, not as it was when it last ran
  await page.locator('#sBasic').fill('#נר [1:3] חנוכה');
  await page.keyboard.press('Alt+KeyO');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]?.prog).toBe('otzar');
  expect(words(1)).toEqual(['נר', 'חנוכה']);
  await page.locator('#sBasic').fill('#איש וביתו');
  await page.keyboard.press('Alt+KeyO');
  await expect.poll(() => sent.length).toBe(3);
  expect(words(2)).toEqual(['איש', 'וביתו']);

  // words chosen in a book come before the search in the form
  await page.evaluate("go({ p: LIB.files[0].path, u: '0' })");
  await expect(page.locator('#view')).toContainText('חנוכה איש');
  await page.evaluate(`(() => {
    document.activeElement?.blur();
    const w = document.createTreeWalker(document.querySelector('#view'), NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const i = n.data.indexOf('חנוכה איש'); if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 9); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return; } })()`);
  await page.keyboard.press('Alt+KeyB');
  await expect.poll(() => sent.length).toBe(4);
  expect(words(3)).toEqual(['חנוכה', 'איש']);

  // nothing chosen and no search on the screen: the user is told what to do
  await page.evaluate("getSelection().removeAllRanges(); S.side = null; save(); frameApply()");
  await expect(page.locator('#sExt')).toBeHidden();
  await page.keyboard.press('Alt+KeyB');
  await expect(page.locator('#toast')).toContainText('סמנו מילים בספר');
  expect(sent.length).toBe(4);

  // both are in the settings' list of shortcuts, and the menu's rows show their keys
  expect(await page.evaluate("CTX_ITEMS.extresp.key + '|' + CTX_ITEMS.extotzar.key")).toBe('Alt + B|Alt + O');
  await page.evaluate("openSettings('keys')");
  await expect(page.locator('[data-key="ext-responsa"]')).toContainText('Alt + B');
  await expect(page.locator('[data-key="ext-otzar"]')).toContainText('Alt + O');
});
