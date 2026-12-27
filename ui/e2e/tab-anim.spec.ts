// A tab opens and closes softly (reader/src/59-tabs-anim.ts): only then, for a moment, and never through the layout.
import { test, expect, type Page } from '@playwright/test';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

async function reader(page: Page) {
  const answers = [lib.lib, lib.second];
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.waitForFunction('!!document.querySelector("#welcome") || (LIB.ready && LIB.files.length > 0)');
  if (await page.locator('#welcome #fxAdd').count()) {
    for (let n = 0; n < 2; n++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');
}

/** What moves in the tabs' row now: the properties, and the closed tabs' last pictures. */
const moving = (page: Page) => page.evaluate(() => {
  const row = document.querySelector('#tabs');
  const props = new Set<string>();
  let n = 0;
  for (const a of row ? row.getAnimations({ subtree: true }) : []) {
    if (!(a.effect instanceof KeyframeEffect) || a instanceof CSSTransition) continue;
    n++;
    for (const f of a.effect.getKeyframes()) for (const k of Object.keys(f)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(k)) props.add(k);
  }
  return { n, props: [...props].sort(), gone: document.querySelectorAll('#tabs .tabgone').length };
});
const still = (page: Page) => expect.poll(async () => { const m = await moving(page); return m.n + m.gone; }).toBe(0);

test.beforeEach(async ({ page }) => {
  await reader(page);
  await page.evaluate('S.tabs = [{ params: {} }, { params: {} }, { params: {} }]; S.tabIdx = 0; save(); go({}); drawTabs()');
  await still(page);
  await page.evaluate('TABA.ms = 1500');   // slow enough to be looked at
});

test('a new tab grows, a closed one shrinks, and the others slide', async ({ page }) => {
  await page.locator('#tabAdd').click();
  await expect.poll(async () => (await moving(page)).props).toEqual(['clipPath', 'opacity', 'transform']);
  // another drawing of the row in the middle does not stop the movement
  await page.evaluate('drawTabs()');
  expect((await moving(page)).n).toBeGreaterThan(0);
  await still(page);
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(4);

  await page.locator('#tabs .tab[data-t="1"]').hover();
  await page.locator('#tabs [data-close="1"]').click();
  await expect.poll(async () => (await moving(page)).gone).toBe(1);
  const m = await moving(page);
  expect(m.props).toEqual(['clipPath', 'opacity', 'transform']);
  expect(m.n).toBe(4);   // the closed one, the two after it, and the +
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(3);
  await still(page);
});

test('nothing moves when no tab was opened or closed, nor with reduced motion', async ({ page }) => {
  await page.locator('#tabs .tab[data-t="2"]').click();
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0 })');
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  expect(await moving(page)).toEqual({ n: 0, props: [], gone: 0 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#tabAdd').click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(4);
  expect(await moving(page)).toEqual({ n: 0, props: [], gone: 0 });
});
