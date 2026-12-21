// The right click (reader/src/91-ctx-plain.ts): the browser's own menu never shows, anywhere.
// On a line of a book the line is selected and the menu of selected text opens; in a box one types in the boxes'
// menu (undo, cut, copy, paste, select all); on the library list its rows; elsewhere a short menu of the tab.
import { test, expect, type Page } from '@playwright/test';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

/** the reader with the test library open (set up here when this file runs alone) */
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
/** the right click itself: was the browser's menu cancelled? */
const rightClick = (page: Page, sel: string) => page.evaluate(s => {
  const el = document.querySelector(s); if (!el) throw new Error('no ' + s);
  const b = el.getBoundingClientRect();
  return !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
}, sel);

test('a right click on a line selects it and opens the menu of selected text', async ({ page }) => {
  await reader(page);
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0 })');
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  expect(await rightClick(page, '#content [data-i]:nth-of-type(2)')).toBe(true);
  await expect(page.locator('#ctx.ctx2 [data-a="copysrc"]')).toBeVisible();
  await expect(page.locator('#ctx.ctx2 .ctxhl')).toBeVisible();
  const sel = await page.evaluate<string>('String(getSelection()).trim()');
  const line = await page.evaluate<string>('document.querySelector("#content [data-i]:nth-of-type(2)").textContent.trim()');
  expect(sel.length).toBeGreaterThan(3);
  expect(line).toContain(sel.slice(0, 5));
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-line.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#ctx')).toBeHidden();
});

test('elsewhere: back, forward and a new tab, never the browser menu', async ({ page }) => {
  await reader(page);
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0 })');
  await page.waitForFunction('document.querySelectorAll("#content [data-i]").length > 1');
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 1 })');
  await page.waitForFunction('ST.unit === 1');
  expect(await rightClick(page, '#navrow')).toBe(true);
  const rows = page.locator('#ctx.ctx2 button');
  await expect(rows.filter({ hasText: 'חזרה' })).toBeEnabled();
  await expect(rows.filter({ hasText: 'קדימה' })).toBeDisabled();
  await expect(rows.filter({ hasText: 'הוספת סימניה' })).toBeVisible();
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-place.png' });
  await rows.filter({ hasText: 'חזרה' }).click();
  await page.waitForFunction('ST.unit === 0');
  // a tab: its own rows
  expect(await rightClick(page, '#tabs [data-t]')).toBe(true);
  await expect(page.locator('#ctx.ctx2 button').filter({ hasText: 'שכפול הלשונית' })).toBeVisible();
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-tab.png' });
  const tabs = await page.evaluate<number>('S.tabs.length');
  await page.locator('#ctx.ctx2 button').filter({ hasText: 'שכפול הלשונית' }).click();
  await page.waitForFunction(n => (S.tabs || []).length === n + 1, tabs);
});

test('a box one types in: our own undo, cut, copy, paste and select all', async ({ page }) => {
  await reader(page);
  await page.evaluate('openSearch("book")');
  const q = page.locator('#sq');
  await q.fill('אבג דהו');
  await q.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 3));
  expect(await rightClick(page, '#sq')).toBe(true);
  const rows = page.locator('#ctx.ctx2 button');
  for (const t of ['ביטול', 'גזירה', 'העתקה', 'הדבקה', 'בחירת הכל']) await expect(rows.filter({ hasText: t })).toBeVisible();
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-box.png' });
  await rows.filter({ hasText: 'גזירה' }).click();
  await expect(q).toHaveValue(' דהו');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('אבג');
  // paste at the end
  await q.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
  expect(await rightClick(page, '#sq')).toBe(true);
  await rows.filter({ hasText: 'הדבקה' }).click();
  await expect(q).toHaveValue(' דהואבג');
  // nothing selected: cut and copy are grey; select all selects the whole box
  await q.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 2));
  expect(await rightClick(page, '#sq')).toBe(true);
  await expect(rows.filter({ hasText: 'העתקה' })).toBeDisabled();
  await rows.filter({ hasText: 'בחירת הכל' }).click();
  expect(await q.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 7]);
});

test('the library list: open a folder, a book in a new tab', async ({ page }) => {
  await reader(page);
  await page.evaluate('S.side = "lib"; S.sideView = "tree"; save(); sideDraw && sideDraw()');
  await page.waitForFunction('!!document.querySelector("#tree [data-dir]")');
  expect(await rightClick(page, '#tree [data-dir]')).toBe(true);
  const rows = page.locator('#ctx.ctx2 button');
  await expect(rows.filter({ hasText: /התיקייה/ })).toBeVisible();
  // open folders until a book shows
  for (let n = 0; n < 6 && !(await page.locator('#tree [data-file]').count()); n++)
    await page.evaluate('[...document.querySelectorAll("#tree [data-dir]:not(.open)")][0]?.click()');
  expect(await rightClick(page, '#tree [data-file]')).toBe(true);
  await expect(rows.filter({ hasText: 'הוספה למועדפים' })).toBeVisible();
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-tree.png' });
  const tabs = await page.evaluate<number>('(S.tabs || []).length');
  await rows.filter({ hasText: 'פתיחה בלשונית חדשה' }).click();
  await page.waitForFunction(n => (S.tabs || []).length === n + 1, tabs);
});

test('a box inside a page of the program in a frame (the files search page): the same menu', async ({ page }) => {
  await reader(page);
  await page.evaluate('const f = document.createElement("iframe"); f.id = "tfr"; f.src = "search.html?mode=pane"; f.style.cssText = "position:fixed;top:80px;left:80px;width:600px;height:400px;z-index:9999;background:#fff"; document.body.appendChild(f)');
  const fq = page.frameLocator('#tfr').locator('#q');
  await fq.fill('שלום עולם');
  await fq.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 4));
  const cancelled = await fq.evaluate((el: HTMLInputElement) => {
    const b = el.getBoundingClientRect();
    return !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + 5, clientY: b.top + 5 }));
  });
  expect(cancelled).toBe(true);
  const rows = page.locator('#ctx.ctx2 button');
  await rows.filter({ hasText: 'העתקה' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('שלום');
  await fq.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
  await fq.evaluate((el: HTMLInputElement) => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 10 })); });
  await rows.filter({ hasText: 'הדבקה' }).click();
  await expect(fq).toHaveValue('שלום עולםשלום');
});

test('a book found by the library filter: shown in its place in the list', async ({ page }) => {
  await reader(page);
  await page.evaluate('S.side = "lib"; S.sideView = "tree"; save(); openDirs.clear(); sideDraw && sideDraw()');
  await page.locator('#libfilter').fill('בראשית');
  await page.waitForFunction('document.querySelectorAll("#tree .tn.file").length > 0 && !document.querySelector("#tree .tn.dir")');
  expect(await rightClick(page, '#tree .tn.file')).toBe(true);
  const rows = page.locator('#ctx.ctx2 button');
  if (process.env['OK_SHOTS']) await page.screenshot({ path: process.env['OK_SHOTS'] + '/ctx-reveal.png' });
  await rows.filter({ hasText: 'הצג ספר זה בעץ הספרים' }).click();
  await expect(page.locator('#libfilter')).toHaveValue('');
  const id = await page.evaluate<number>('LIB.files.find(f => f.title === "בראשית").id');
  await expect(page.locator(`#tree .tn[data-file="${id}"]`)).toBeVisible();
  expect(await page.locator('#tree .tn.dir.open').count()).toBeGreaterThan(0);
  // without a filter the row is not offered: the book is already in its place
  expect(await rightClick(page, `#tree .tn[data-file="${id}"]`)).toBe(true);
  await expect(rows.filter({ hasText: 'הצג ספר זה בעץ הספרים' })).toHaveCount(0);
});
