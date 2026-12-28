// The tip of a button is always the program's own window, never Windows' (reader/src/89-tips.ts): Windows shows the
// `title` of what is under the mouse, so while the mouse is over an element neither it nor anything around it has one.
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

/** What Windows would show at a place of the window: the nearest title there. */
const windowsTip = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const e = document.elementFromPoint(x, y)?.closest('[title]');
  return e ? e.getAttribute('title') : null;
}, [x, y] as const);

/** The middle of an element on the screen. */
async function middle(page: Page, sel: string): Promise<[number, number]> {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error('not on the screen: ' + sel);
  return [b.x + b.width / 2, b.y + b.height / 2];
}

test('after a click, a key or the wheel the title does not come back under the mouse', async ({ page }) => {
  await reader(page);
  await page.locator('#tbMine').click();
  const fold = page.locator('#mnFold');
  await expect(fold).toBeVisible();
  await page.waitForTimeout(500); // the sheet came down
  const before = await fold.getAttribute('title');
  await page.mouse.move(700, 600);
  const [x, y] = await middle(page, '#mnFold');
  await page.mouse.move(x, y);
  await expect(page.locator('#otip.on')).toHaveText(before ?? '');
  // the click turns the button over: another title is written while the mouse is on it
  await page.mouse.down(); await page.mouse.up();
  await expect(page.locator('#otip.on')).toHaveCount(0);
  await expect.poll(() => windowsTip(page, x, y)).toBeNull();
  await page.keyboard.press('Shift');
  expect(await windowsTip(page, x, y)).toBeNull();
  await page.mouse.wheel(0, 40);
  expect(await windowsTip(page, x, y)).toBeNull();
  // the mouse leaves: the button has its title of now
  await page.mouse.move(700, 600);
  await expect.poll(() => fold.getAttribute('title')).not.toBeNull();
  expect(await fold.getAttribute('title')).not.toBe(before);
});

test('a title written while the mouse rests on a thing, and a disabled button', async ({ page }) => {
  await reader(page);
  await page.evaluate(() => {
    const d = document.createElement('div'); d.id = 'tipT';
    d.style.cssText = 'position:fixed;left:200px;top:300px;z-index:99999;background:#fff;padding:20px';
    d.innerHTML = '<button id="tipA" style="width:120px;height:40px">א</button><button id="tipB" disabled title="כבוי" style="width:120px;height:40px">ב</button>'
      + '<svg width="120" height="40"><g title="עמודה"><rect id="tipC" width="120" height="40"/></g></svg>';
    document.body.append(d);
  });
  const [ax, ay] = await middle(page, '#tipA');
  await page.mouse.move(ax, ay);
  // it had none, and gets one while the mouse is still
  await page.evaluate(() => document.querySelector('#tipA')?.setAttribute('title', 'חדש'));
  await expect(page.locator('#otip.on')).toHaveText('חדש');
  expect(await windowsTip(page, ax, ay)).toBeNull();
  // a change while our tip is shown changes our tip; one around it is no tip of Windows either
  await page.evaluate(() => { document.querySelector('#tipA')?.setAttribute('title', 'אחר'); document.querySelector('#tipT')?.setAttribute('title', 'סביב'); });
  await expect(page.locator('#otip.on')).toHaveText('אחר');
  expect(await windowsTip(page, ax, ay)).toBeNull();
  const [bx, by] = await middle(page, '#tipB');
  await page.mouse.move(bx, by);
  await expect(page.locator('#otip.on')).toHaveText('כבוי');
  expect(await windowsTip(page, bx, by)).toBeNull();
  const [cx, cy] = await middle(page, '#tipC');
  await page.mouse.move(cx, cy);
  await expect(page.locator('#otip.on')).toHaveText('עמודה');
  await page.mouse.move(900, 650);
  expect(await page.locator('#tipA').getAttribute('title')).toBe('אחר');
  expect(await page.locator('#tipB').getAttribute('title')).toBe('כבוי');
  expect(await page.locator('#tipT').getAttribute('title')).toBe('סביב');
});
