// A window of the view of many texts (82-mg-view.js) and what is done in it: its buttons together at the end of its title,
// the commentary in a new tab, all its words with no scrolling inside, the book's notes closed and brought back, a click on
// a note back to its mark, the text made as small as one line, the lines that move the parts in reach while the main
// window is scrolled, and Ctrl + the wheel (the touchpad's pinch) changing the size of what is under the mouse.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'חלוניות');
const NAMES = ['אבן עזרא', 'רשבם', 'ספורנו', 'רדק', 'חזקוני', 'מלבים', 'אברבנאל', 'אלשיך'];
const long = (w: string, n: number) => Array.from({ length: n }, (_, i) => `${w} ${i + 1} דברי הפירוש נמשכים והולכים`).join(' ');

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  const verses = Array.from({ length: 12 }, (_, i) => i === 1
    ? 'והארץ היתה<sup class="footnote-marker">א</sup><i class="footnote">הערת נוסח ראשונה</i> תהו<sup class="footnote-marker">ב</sup><i class="footnote">הערת נוסח שנייה</i> ובהו'
    : `פסוק של הספר במספר ${i + 1} ובו כמה מילים`);
  writeFileSync(join(dir, 'תורה', 'בראשית.txt'), `<h1>בראשית</h1>\n<h2>פרק א</h2>\n${verses.join('\n')}\n`);
  NAMES.forEach((n, i) => writeFileSync(join(dir, 'תורה', `${n} על בראשית.txt`),
    `<h1>${n} על בראשית</h1>\n<h2>פרק א</h2>\n<h3>פסוק ב</h3>\n<b>והארץ.</b> ${n} תחילה<sup class="footnote-marker">1</sup><i class="footnote">הערת המהדיר על ${n}</i> ${long(n, i === 0 ? 400 : 60)}\n`));
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'בראשית' && f.children.length === ${NAMES.length})`);
  await page.evaluate(`{ const f = LIB.files.find(f => f.title === 'בראשית'); S.sel[corpusOf(f)] = childMetas(f).map(k => norm(mgLab(k))); go({ p: f.path, u: 0, m: 'mg' }); }`);
  await page.locator('#baseText .v', { hasText: 'והארץ היתה' }).click();
  await expect(page.locator('#mg2 .mgc[data-cid]')).toHaveCount(NAMES.length);
}
const num = (page: Page, js: string) => page.evaluate(js) as Promise<number>;

test('the title of a window: its name, and at the other end a new tab, all its words, its place, closing', async ({ page }) => {
  await open(page);
  const w = page.locator('#mg2 .mgc', { hasText: 'אבן עזרא תחילה' });
  await w.hover();
  const [h, name, tab, wide, move, close] = await Promise.all(['h4', '.mgcn', '[data-tab]', '[data-wide]', '[data-where]', '[data-rm]'].map(async s => {
    const b = await w.locator(s).first().boundingBox();
    if (!b) throw new Error(s);
    return b;
  })) as [DOMRect, DOMRect, DOMRect, DOMRect, DOMRect, DOMRect];
  expect(name.x + name.width).toBeGreaterThan(h.x + h.width - 24);
  expect(close.x).toBeLessThan(h.x + 24);
  expect([tab.x, wide.x, move.x]).toEqual([tab.x, wide.x, move.x].sort((a, b) => b - a));
  expect(move.x).toBeGreaterThan(close.x);
  // all its words: the window is as high as they are, and the others of its column stay
  const inner = (js: string) => w.evaluate((el, code) => Number(new Function('t', 'b', 'return ' + code)(el, el.querySelector('.mgtb'))), js);
  expect(await inner('b.scrollHeight - b.clientHeight')).toBeGreaterThan(500);
  const before = await inner('t.offsetHeight');
  await w.locator('[data-wide]').click();
  await expect(w).toHaveClass(/wide/);
  expect(Math.abs(await inner('b.scrollHeight - b.clientHeight'))).toBeLessThan(2);
  expect(await inner('b.lastElementChild.getBoundingClientRect().bottom - t.getBoundingClientRect().bottom')).toBeLessThan(1);
  expect(await inner('t.querySelectorAll(".mgz").length')).toBe(0);
  // it stays so on another passage and back
  await page.evaluate('mgSelect(MG.cur + 1, { user: true }); mgSelect(MG.cur - 1, { user: true })');
  await expect(w).toHaveClass(/wide/);
  // scrolled into its words: its title is still there, and closes it
  await page.evaluate('$("#mg2").scrollTop += 700');
  await w.locator('[data-wide]').click();
  await expect(w).not.toHaveClass(/wide/);
  expect(Math.abs(await inner('t.offsetHeight') - before)).toBeLessThan(3);
  // in a new tab
  const tabs = await num(page, 'S.tabs.length');
  await w.hover();
  await w.locator('[data-tab]').click();
  await expect.poll(() => num(page, 'S.tabs.length')).toBe(tabs + 1);
  await expect(page.locator('#content')).toContainText('אבן עזרא תחילה');
});

test('a click on a note goes back to its mark, of a commentary and of the book', async ({ page }) => {
  await open(page);
  const w = page.locator('#mg2 .mgc', { hasText: 'אבן עזרא תחילה' });
  await w.locator('sup.footnote-marker').click();
  // its note is shown in the lower part of the same window, and the words stay where they are
  await expect(w.locator('.mgnb .mgn')).toHaveClass(/flash/);
  await expect(w.locator('.mgnb .mgn')).toBeInViewport();
  expect(await w.locator('.mgtb').evaluate(b => b.scrollTop)).toBe(0);
  const [words, line, foot] = await Promise.all(['.mgtb', '.mgnl', '.mgnb'].map(x => w.locator(x).boundingBox()));
  if (!words || !line || !foot) throw new Error('the window is not in two parts');
  expect(line.y).toBeGreaterThanOrEqual(words.y + words.height - 1);
  expect(foot.y).toBeGreaterThanOrEqual(line.y + line.height - 1);
  // read on, and back to the mark by its note
  await w.locator('.mgtb').evaluate(b => { b.scrollTop = 600; });
  await w.locator('.mgn').click();
  await expect(w.locator('sup.footnote-marker')).toHaveClass(/flash/);
  await expect(w.locator('sup.footnote-marker')).toBeInViewport();
  await page.locator('#mg2 .mgnotes .mgn').nth(1).click();
  await expect(page.locator('#baseText sup.footnote-marker').nth(1)).toHaveClass(/flash/);
  await expect(page.locator('#baseText sup.footnote-marker').nth(0)).not.toHaveClass(/flash/);
});

test("the window of the book's notes is closed, and comes back from the list; one commentary alone leaves it out", async ({ page }) => {
  await open(page);
  const notes = page.locator('#mg2 .mgnotes');
  await notes.hover();
  await notes.locator('[data-nonotes]').click();
  await expect(page.locator('#mg2 .mgc[data-cid]')).toHaveCount(NAMES.length);
  await expect(notes).toHaveCount(0);
  await page.locator('#mg2pick').click();
  await page.locator('.mgpop .mgpr.notes input').check();
  await expect(notes).toHaveCount(1);
  // only one commentary: nothing but it, until the choice there was comes back
  if (!await page.locator('.mgpop').count()) await page.locator('#mg2pick').click();
  const row = page.locator('.mgpop .mgpr', { hasText: 'ספורנו' });
  await row.hover();
  await row.locator('.solo').click();
  await expect(page.locator('#mg2 .mgc')).toHaveCount(1);
  await page.locator('#mg2pick').click();
  await page.locator('.mgpop [data-q="back"]').click();
  await expect(notes).toHaveCount(1);
  await expect(page.locator('#mg2 .mgc[data-cid]')).toHaveCount(NAMES.length);
});

test('the text as small as one line, and the lines that move the parts in reach while the window is scrolled', async ({ page }) => {
  await open(page);
  await page.evaluate('S.mgMinLines = 12; mgFit(); mgRetile(); $("#mg2").scrollTop = 400');
  await expect.poll(() => num(page, '$("#mg2").scrollTop')).toBeGreaterThan(200);
  const main = await page.locator('#mg2').boundingBox();
  const v = await page.locator('#mg2vgut i').boundingBox();
  if (!main || !v) throw new Error('no view');
  expect(v.y).toBeGreaterThan(main.y);
  expect(v.y).toBeLessThan(main.y + main.height);
  const w0 = await num(page, 'S.mgSideW || 58');
  await page.mouse.move(v.x + 2, v.y + 20);
  await page.mouse.down();
  await page.mouse.move(v.x - 90, v.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => num(page, 'S.mgSideW')).toBeGreaterThan(w0 + 3);
  const g = await page.locator('#mg2gut').boundingBox();
  if (!g) throw new Error('no line');
  await page.mouse.move(g.x + 100, g.y + 6);
  await page.mouse.down();
  await page.mouse.move(g.x + 100, main.y - 40, { steps: 8 });
  await page.mouse.up();
  const lh = await num(page, 'mgLineH()');
  await expect.poll(() => num(page, '$(".mg2t").offsetHeight')).toBeLessThan(lh * 1.6);
  expect(await num(page, '$(".mg2t").offsetHeight')).toBeGreaterThan(lh);
  // the next passage stands whole in that line
  await page.evaluate('mgStep(1)');
  await expect(page.locator('#baseText .v.cur')).toBeInViewport({ ratio: 0.9 });
});

test('Ctrl + the wheel changes the letters under the mouse, the text or the commentaries, in this tab alone', async ({ page }) => {
  await open(page);
  const sizes = () => page.evaluate(`{ const c = getComputedStyle(document.documentElement); [parseFloat(c.getPropertyValue('--fs')), parseFloat(c.getPropertyValue('--cfs'))] }`) as Promise<[number, number]>;
  const general = () => page.evaluate('[S.fs, S.cfs]') as Promise<[number, number]>;
  const [fs, cfs] = await sizes();
  expect(await general()).toEqual([fs, cfs]);
  await page.locator('#baseText .v').first().hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await sizes())[0]).toBeGreaterThan(fs);
  expect((await sizes())[1]).toBe(cfs);
  const big = (await sizes())[0];
  await page.locator('#mg2 .mgc[data-cid] .mgtb').first().hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await sizes())[1]).toBeLessThan(cfs);
  expect((await sizes())[0]).toBe(big);
  const small = (await sizes())[1];
  await page.keyboard.up('Control');
  // the settings' sizes are as they were, and another tab has them (the owner's rule: a zoom in one tab never changes another)
  expect(await general()).toEqual([fs, cfs]);
  await page.evaluate(`openInNewTab({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0, m: 'mg' })`);
  await expect.poll(sizes).toEqual([fs, cfs]);
  // back in the first tab its own sizes, and + in the second changes the second alone
  await page.evaluate('$("#bZoomIn").click()');
  await expect.poll(async () => (await sizes())[0]).toBe(fs + 2);
  await page.locator('.tab[data-t="0"]').click();
  await expect.poll(sizes).toEqual([big, small]);
  // a copy of a tab begins at its tab's sizes
  await page.evaluate('tabDouble(S.tabs[0])');
  await expect.poll(sizes).toEqual([big, small]);
  // the general size changed in the settings: every tab goes back to it
  await page.evaluate('S.fs += 1; applySettings()');
  await expect.poll(async () => (await sizes())[0]).toBe(fs + 1);
  expect(await page.evaluate('S.tabs.some(t => t.fs || t.cfs)')).toBe(false);
  await page.evaluate('S.fs -= 1; applySettings()');
  // with a size for each book apart, only this book's
  await page.evaluate('S.bookZoom = true; S.bookFs = {}; applySettings()');
  await page.locator('#baseText .v').first().hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 120);
  await expect.poll(() => page.evaluate('Object.values(S.bookFs || {})')).toHaveLength(1);
  expect((await general())[0]).toBe(fs);
  await page.keyboard.up('Control');
});
