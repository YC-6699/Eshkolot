// The caret in a book's text (reader/src/86-caret.ts) and the display button (83-look-menu.ts): a click paints no
// line, the caret stands there and the keyboard moves it and selects as in Word, and nothing can be typed;
// one button of the row under the tabs opens, when the mouse rests on it, the list of what is shown in the text.
import { test, expect, type Page } from '@playwright/test';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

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
const openBook = async (page: Page) => {
  await page.evaluate('go({ p: LIB.files.find(f => f.title === "בראשית").path, u: 0, m: "plain" })');
  await page.waitForFunction('document.querySelectorAll("#content [data-caret] [data-i]").length > 1');
};

test('a click puts a caret in the text: the keyboard moves it and selects, and nothing can be typed', async ({ page }) => {
  await reader(page);
  await openBook(page);
  const text = await page.evaluate<string>('document.querySelector("#content [data-caret]").textContent');
  await page.locator('#content [data-caret] [data-i]').first().click({ position: { x: 12, y: 8 } });
  expect(await page.evaluate<boolean>('!!document.activeElement && document.activeElement.hasAttribute("data-caret")')).toBe(true);
  expect(await page.evaluate<boolean>('getSelection().isCollapsed')).toBe(true);
  // the keys of moving are the text's own, with Shift they select
  const place = await page.evaluate<string>('location.hash');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowDown');
  expect((await page.evaluate<string>('String(getSelection())')).trim().length).toBeGreaterThan(3);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  expect(await page.evaluate<string>('location.hash')).toBe(place);
  // typing, deleting, a new line and a paste change nothing
  await page.keyboard.type('אבג');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+KeyB');
  expect(await page.evaluate<string>('document.querySelector("#content [data-caret]").textContent')).toBe(text);
});

test('the display button opens its list when the mouse rests on it, a switch for each thing shown', async ({ page }) => {
  await reader(page);
  await openBook(page);
  await page.locator('#bLook5').hover();
  const rows = page.locator('.lookpop .lkrow');
  await expect(rows.filter({ hasText: 'סימני פיסוק' })).toBeVisible();
  await expect(rows.filter({ hasText: 'ציוני המפרשים' })).toBeVisible();
  await expect(rows.filter({ hasText: 'טקסט רציף' })).toBeVisible();
  await rows.filter({ hasText: 'סימני פיסוק' }).click();
  await page.waitForFunction('S.punct === false');
  await page.locator('#bLook5').hover();
  await page.locator('.lookpop .lkrow').filter({ hasText: 'ציוני המפרשים' }).click();
  await page.waitForFunction('S.refMarks === false');
  await page.evaluate('S.punct = true, S.refMarks = true, save()');
});

test('a gloss\'s letter stands at its word only while the commentaries\' marks are shown; the gloss itself keeps its letter', async ({ page }) => {
  await reader(page);
  const shown = (on: boolean) => page.evaluate(on => {
    const w = window as unknown as { eval(code: string): unknown };
    w.eval(`S.refMarks = ${on}`);
    const put = (h: string) => { const d = document.createElement('div'); d.innerHTML = String(w.eval(`render(${JSON.stringify(h)})`)); document.body.append(d); return d; };
    const text = put('אחת <span class="refmk" data-b="א" data-n="ב"></span>שתים (ג) שלש'), gloss = put('(ב) גמרא אחת שתים');
    const mark = text.querySelector('.refmk');
    const out = { text: text.textContent, drawn: mark ? getComputedStyle(mark, '::before').content : '', gloss: gloss.textContent };
    text.remove(); gloss.remove();
    return out;
  }, on);
  // the letter is drawn by the style: no word of the line, for the search, a copy and the words' places
  const on = await shown(true);
  expect(on.text).toBe('אחת שתים (ג) שלש');
  expect(on.drawn).toContain('ב');
  expect(await shown(false)).toEqual({ text: 'אחת שתים שלש', drawn: '', gloss: on.gloss });
  expect(on.gloss).toContain('ב');
  // a gloss of the הגר"א has its letter in square brackets, as on the daf
  const gra = await page.evaluate(() => {
    const p = document.createElement('p');
    p.innerHTML = '<span class="refmk" data-b="הגר&quot;א" data-n="ב"></span>שתים';
    document.body.append(p);
    const m = p.querySelector('.refmk'), c = m ? getComputedStyle(m, '::before').content : '';
    p.remove();
    return c.replace(/["\s]/g, '');
  });
  expect(gra).toBe('[ב]');
  await page.evaluate('S.refMarks = true, save()');
});
