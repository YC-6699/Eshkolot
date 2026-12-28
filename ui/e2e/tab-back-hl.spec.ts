// A tab of a search result shown again (after Ctrl+W, the ✕ or a click on it): its found words are marked again, the
// result's paragraph is not painted, and the tab stays where the user left it — it used to jump between that spot and
// the result for seconds (86-tab-place.js, the result's words kept with the tab by syncTab, 10-navigation.js).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'תוצאות בלשוניות');
const BOOKS = ['ספר ראשון', 'ספר שני', 'ספר שלישי'];

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  const words = 'מילה '.repeat(40);
  for (const b of BOOKS) {
    const lines = [...Array(120)].map((_, i) => `${b} שורה ${i + 1} ${words}` + (i === 59 ? ' מטמון' : ''));
    writeFileSync(join(dir, b + '.txt'), `<h1>${b}</h1>\n<h2>הקדמה</h2>\n` + lines.join('\n') + '\n');
  }
});

async function openLibrary(page: Page) {
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction('LIB.ready && LIB.files.some(f => f.title === "ספר שלישי")');
}
/** the shown text: how far it is scrolled, how many paragraphs are painted, how many found words are marked */
const state = (page: Page) => page.evaluate<[number, number, number]>(`[Math.round($('#main').scrollTop), $$('#content p.hit').length, $$('#content .hitw mark.fbm').length]`);

test('a search result\'s tab shown again marks its words, paints no paragraph and keeps its place', async ({ page }) => {
  await openLibrary(page);
  for (const b of BOOKS) {
    await page.evaluate(`(() => { const f = LIB.files.find(f => f.title === ${JSON.stringify(b)}); openInNewTab({ p: f.path, l: 61 }, { path: f.path, text: 'מטמון', words: ['מטמון'] }); })()`);
    await expect(page.locator('#content .hitw mark.fbm')).toHaveCount(1);
  }
  // the second book scrolled by the user, then the third shown and closed with Ctrl+W
  await page.locator('#tabs .tab[data-t="2"]').click();
  await expect(page.locator('#content .hitw mark.fbm')).toHaveCount(1);
  await page.waitForTimeout(1700);   // the result is brought to the middle for a moment after it is drawn
  await page.locator('#main').hover();
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 600);
  await page.waitForTimeout(400);
  const [left] = await state(page);
  await page.locator('#tabs .tab[data-t="3"]').click();
  await expect(page.locator('#content .hitw mark.fbm')).toHaveCount(1);
  await page.locator('#main').click({ position: { x: 300, y: 200 } });
  await page.keyboard.press('Control+KeyW');
  await expect.poll(() => page.evaluate('S.tabIdx')).toBe(2);
  // for two seconds: the same spot all the time, the words marked, no paragraph painted
  const seen = new Set<number>();
  for (let n = 0; n < 10; n++) {
    await page.waitForTimeout(200);
    const [top, painted, marked] = await state(page);
    expect(painted).toBe(0);
    if (n > 2) { expect(marked).toBe(1); seen.add(top); }
  }
  expect([...seen]).toHaveLength(1);
  expect(Math.abs(([...seen][0] ?? -99) - left)).toBeLessThan(3);
  // and the same by a click on the tab
  await page.locator('#tabs .tab[data-t="1"]').click();
  await expect(page.locator('#content .hitw mark.fbm')).toHaveCount(1);
  expect((await state(page))[1]).toBe(0);
});

test('a tab closed while the reading in it still writes its place: the tab come to keeps its own book', async ({ page }) => {
  await openLibrary(page);
  for (const b of BOOKS) {
    await page.evaluate(`openInNewTab({ p: LIB.files.find(f => f.title === ${JSON.stringify(b)}).path, l: 61 })`);
    await expect(page.locator('#content')).toContainText(b + ' שורה 60');
  }
  // the line at hand is told to the address right after the tab was closed, before the other tab is drawn
  await page.evaluate('(() => { tabClose(3); navHashAt(null); })()');
  await expect(page.locator('#content')).toContainText('ספר שני שורה 60');
  expect(await page.evaluate('S.tabs.map(t => t.params.p ? t.params.p.split("/").pop() : "")')).toEqual(['', 'ספר ראשון.txt', 'ספר שני.txt']);
});
