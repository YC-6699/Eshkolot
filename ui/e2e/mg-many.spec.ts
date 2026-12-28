// Very many commentaries open while the book is scrolled (82-mg-view.js, `mgCommsAt`): the path follows at once, and
// the windows are drawn when the text rests, on the passage at hand. And a link followed in the very moment the book
// is scrolled is not lost: what the scroll writes to the address waits for it (01-core.js, `placeWaits`).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'מפרשים רבים');
const LET = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב', 'יג', 'יד', 'טו', 'טז', 'יז', 'יח', 'יט', 'כ'];
const KIDS = 34;

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  const book = (h1: string, line: (c: number, v: number) => string) => [`<h1>${h1}</h1>`, ...[0, 1, 2].flatMap(c => [`<h2>פרק ${LET[c]}</h2>`, ...LET.map((v, i) => `(${v}) ${line(c + 1, i + 1)}`)])].join('\n') + '\n';
  writeFileSync(join(dir, 'תורה', 'ויקרא.txt'), book('ויקרא', (c, v) => `פסוק ${v} של פרק ${c} ובו מילים אחדות ועוד מילים `.repeat(4)));
  for (let k = 1; k <= KIDS; k++) writeFileSync(join(dir, 'תורה', `פרשן${k} על ויקרא.txt`), book(`פרשן${k} על ויקרא`, (c, v) => `דברי פרשן ${k} בפרק ${c} על פסוק ${v}`));
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'ויקרא' && f.children.length === ${KIDS})`);
  await page.evaluate(`{ const f = LIB.files.find(f => f.title === 'ויקרא'); S.sel[corpusOf(f)] = childMetas(f).map(k => norm(mgLab(k))); go({ p: f.path, u: 0, m: 'mg' }); }`);
  await expect(page.locator('#mg2 .mgc.tile')).toHaveCount(KIDS);
  await page.waitForFunction('!MG.loading && MG.follow && ESH_FLOW.pin >= 0');
}

test('with very many commentaries the path follows the scroll at once, and the windows come when it rests', async ({ page }) => {
  await open(page);
  const r = await page.locator('#baseText').boundingBox();
  if (!r) throw new Error('no text');
  await page.mouse.move(r.x + r.width / 2, r.y + 150);
  await page.evaluate(`{ window.__drawn = 0; new MutationObserver(() => { window.__drawn++; }).observe($('#mg2cb'), { childList: true }); }`);
  await page.waitForTimeout(400);
  await page.evaluate(`window.__drawn = 0`);
  // moved a little at every frame or two, with no rest: the verse of the path goes on, the windows stay
  await page.mouse.wheel(0, 40);
  const moved = await page.evaluate<{ verses: number; drawn: number }>(`(async () => {
    const t = $('#baseText'), seen = new Set(); let drawn = 0;
    for (let i = 0; i < 40; i++) { t.scrollTop += 25; await new Promise(q => requestAnimationFrame(q)); seen.add($('#crVs').textContent); drawn = window.__drawn; }
    return { verses: seen.size, drawn };
  })()`);
  expect(moved.verses).toBeGreaterThan(3);
  expect(moved.drawn).toBeLessThan(moved.verses - 1);
  // (every window says the words on the verse at hand)
  await expect.poll(() => page.evaluate<string>(`(() => { const n = MG.b.E[MG.cur].ord, w = $$('#mg2 .mgc.tile .mgcb'); return w.length + ' ' + w.filter(x => x.textContent.includes('על פסוק ' + n)).length; })()`)).toBe(`${KIDS} ${KIDS}`);
  // and into the next chapter: its own words
  await expect.poll(async () => { await page.mouse.wheel(0, 400); await page.waitForTimeout(60); return page.evaluate<number>('ST.unit'); }, { intervals: [60] }).toBe(1);
  await expect(page.locator('#mg2 .mgc.tile .mgcb').first()).toContainText('בפרק 2');
});

test('a link followed in the moment the book is scrolled opens its place', async ({ page }) => {
  await open(page);
  const got = await page.evaluate<boolean>(`(async () => {
    const f = LIB.files.find(f => f.title === 'פרשן1 על ויקרא');
    const a = document.createElement('a'); a.href = '#p=' + encodeURIComponent(f.path) + '&u=1'; document.body.append(a);
    a.click(); a.remove();
    // the scroll's own step runs before the page is told of the new address
    navHashAt(lineKey(MG.b, MG.b.E[MG.cur])); mgSelect(MG.cur + 1, { follow: true, top: true });
    for (let i = 0; i < 100 && ST.bookId !== f.id; i++) await new Promise(q => setTimeout(q, 50));
    return ST.bookId === f.id && ST.unit === 1;
  })()`);
  expect(got).toBe(true);
});
