// The gold line along the side panel's edge (reader/frame.css) is whole from the top row to the bottom of the window:
// the rows beside it (the tabs, the path) once covered its upper part when its edge fell between two pixels of the screen (a Windows scale of 125%).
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

for (const scale of [1, 1.25, 1.5]) {
  test(`the gold line of the side panel is whole at a screen scale of ${scale}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ deviceScaleFactor: scale, locale: 'he-IL', ...(baseURL ? { baseURL } : {}) });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1300, height: 700 });
    await reader(page);
    if (!await page.evaluate(() => document.body.classList.contains('side-open'))) await page.locator('#tbLib').click();
    await expect(page.locator('#side')).toBeVisible();
    await page.waitForTimeout(400);   // the panel has slid in
    const broken: string[] = [];
    for (const width of [320, 331, 342, 353, 380.4, 380.6, 381.5]) {
      await page.evaluate(w => {
        const side = document.querySelector<HTMLElement>('#side'); if (side) side.style.width = `${w}px`;
      }, width);
      const box = await page.evaluate(() => {
        const r = document.querySelector('#side')?.getBoundingClientRect();
        return r ? { left: r.left, top: r.top, bottom: r.bottom, width: r.width } : null;
      });
      expect(box).not.toBeNull();
      if (!box) continue;
      expect(Math.abs(box.width - width)).toBeLessThan(0.1);
      const clip = { x: Math.floor(box.left) - 3, y: Math.ceil(box.top) + 2, width: 7, height: Math.floor(box.bottom - box.top) - 4 };
      const png = (await page.screenshot({ clip })).toString('base64');
      // the rows of the picture with no golden point (red well above blue)
      const bare = await page.evaluate(async b64 => {
        const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d'); if (!g) return [-1];
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data, out: number[] = [];
        for (let y = 0; y < c.height; y++) {
          let gold = false;
          for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if ((d[i] ?? 0) - (d[i + 2] ?? 0) > 40) gold = true; }
          if (!gold) out.push(y);
        }
        return out;
      }, png);
      if (bare.length) broken.push(`${width}: ${bare.length} rows, from ${bare[0]}`);
    }
    expect(broken).toEqual([]);
    await ctx.close();
  });
}
