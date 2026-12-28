// The search panel never moves (the owner's rule, Dec 22 2026: "a word must not move because of a click"), and the
// results come from the index at once (reader/src/93-search-rows.ts): the test clicks through the form and the
// results, and after every click each thing that was on the screen before must stand exactly where it stood.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const BOOKS = 60;

/** a library large enough for the results to scroll and for books far from the screen */
function folder(): string {
  const dir = join(lib.base, 'חיפוש שאינו זז');
  mkdirSync(dir, { recursive: true });
  for (let b = 0; b < BOOKS; b++) {
    const lines = [`<h1>ספר ${b + 1}</h1>`];
    for (let c = 1; c <= 3; c++) {
      lines.push(`<h2>פרק ${c}</h2>`);
      for (let l = 0; l < 4; l++) lines.push(`בספר ${b + 1} בפרק ${c} שורה ${l}: מצות נר חנוכה איש וביתו, והמהדרין נר לכל אחד ואחד, ${'מילים נוספות לאורך השורה '.repeat(3 + (l % 3))}ונרות החנוכה דולקים.`);
    }
    writeFileSync(join(dir, `ספר ${String(b + 1).padStart(2, '0')}.txt`), lines.join('\n') + '\n');
  }
  return dir;
}
async function openLibrary(page: Page, dir: string) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(n => LIB.ready && LIB.files.length === n, BOOKS);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 120_000 });
  await page.goto(READER + '#search=1');
  await expect(page.locator('#sBasic')).toBeVisible();
}
type Boxes = Record<string, [number, number, number, number]>;
/** where everything of the search panel stands now */
const boxes = (page: Page): Promise<Boxes> => page.evaluate(() => {
  const out: Record<string, [number, number, number, number]> = {};
  const all = document.querySelectorAll<HTMLElement>('#srchPane .spform input, #srchPane .spform button, #srchPane .spform label, #srchPane .spform textarea, #srchPane .sphead2 button, #srchPane .sphead2 select, #srchPane .srn1, #sMain .sgh, #sMain .sr, #sMain .sbt, #sMain .smore');
  for (const el of all) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const key = (el.id ? '#' + el.id : el.tagName + '.' + el.className.split(' ')[0]) + '|' + (el.dataset.p ? `${el.dataset.p}#${el.dataset.l}` : (el.dataset.scope || el.dataset.smode || el.dataset.w || (el.textContent || '').trim().slice(0, 24)));
    if (!(key in out)) out[key] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }
  return out;
});
/** what moved between two moments, of the things that were there in both (`but`: those that may) */
function moved(a: Boxes, b: Boxes, but?: RegExp): string[] {
  const out: string[] = [];
  for (const [k, was] of Object.entries(a)) { const now = b[k]; if (now && was.join() !== now.join() && !(but && but.test(k))) out.push(`${k}: ${was.join()} -> ${now.join()}`); }
  return out;
}
const idle = (page: Page) => page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
/** the results themselves may be other results after a search; nothing else may change */
const RESULTS = /^DIV\.sr\||^DIV\.sbt\||^H4\.|^A\.smore\||^SPAN\.srn1\|/;

test('typing searches at once, and nothing of the panel moves for any click', async ({ page }) => {
  await openLibrary(page, folder());
  const step = async (what: string, act: () => Promise<void>, but?: RegExp) => {
    const a = await boxes(page);
    await act();
    await page.waitForTimeout(350);
    await idle(page);
    expect(moved(a, await boxes(page), but), what).toEqual([]);
  };
  // the words are searched while they are typed, with no Enter
  await page.locator('#sBasic').pressSequentially('נר חנוכה', { delay: 30 });
  await expect(page.locator('#sMain .sr').first()).toBeVisible();
  await idle(page);
  expect(await page.evaluate(() => SRCH.total)).toBe(BOOKS * 12);
  await expect(page.locator('.srn1')).toContainText(`${BOOKS * 12} תוצאות ב־${BOOKS} ספרים`);
  // every book has its count, but only the books near the screen are drawn
  expect(await page.evaluate(() => SRCH.live ? SRCH.live.books.size : 0)).toBe(BOOKS);
  expect(await page.locator('#sMain .srpart:not([data-on])').count()).toBeGreaterThan(0);
  // the form
  await step('a tag made exact', () => page.locator('#sTags .sbtag', { hasText: 'חנוכה' }).click(), RESULTS);
  await step('the tag back', () => page.locator('#sTags .sbtag', { hasText: 'חנוכה' }).click(), RESULTS);
  await step('the switch to exact', () => page.locator('#sHow [data-how=exact]').click(), RESULTS);
  await expect(page.locator('#sAdd')).toBeVisible();   // (the additions rest in their place: never hidden)
  await expect(page.locator('#sAdd')).toHaveClass(/off/);
  await step('the switch back', () => page.locator('#sHow [data-how=add]').click(), RESULTS);
  // the smart search: the switch, and the fields that rest in it, stay where they are
  await step('the switch to smart', () => page.locator('#sHow [data-how=smart]').click(), RESULTS);
  await expect(page.locator('#sDist')).toBeDisabled();
  await step('the switch back from smart', () => page.locator('#sHow [data-how=add]').click(), RESULTS);
  await step('an addition off', () => page.locator('#sSuf').uncheck(), RESULTS);
  await step('the addition on', () => page.locator('#sSuf').check(), RESULTS);
  for (const id of ['#sOrd', '#sNotes', '#sHeads']) {
    await step(`the option ${id}`, () => page.locator(id).check(), RESULTS);
    await step(`the option ${id} off`, () => page.locator(id).uncheck(), RESULTS);
  }
  // what opens over the results pushes nothing
  await step('the list of books', () => page.locator('#srBooksB').click());
  await expect(page.locator('#sSide .srbk').first()).toBeVisible();
  await step('the list closed', () => page.locator('#srBooksB').click());
  await step('the lines around a result', () => page.locator('#sMain .sr .srpv').nth(1).click());
  await expect(page.locator('#srPeek .pvtext')).toBeVisible();
  await step('closed with Esc', () => page.keyboard.press('Escape'));
  await expect(page.locator('#srPeek')).toHaveCount(0);
  await step('the export', () => page.locator('#srExp').click());
  await expect(page.locator('#sExpW')).toBeVisible();
  await step('the export closed', () => page.locator('#srExp').click());
  await step('the order', async () => { await page.locator('#srSort').selectOption('lib'); }, RESULTS);
  // the three kinds of search have one height: the rows under them stay
  await step('the advanced line', () => page.locator('[data-smode=adv]').click(), /^#sGo\|/);
  await step('parallels', () => page.locator('.spform [data-advk=par]').click(), /^#sGo\|/);
  await step('back to words', () => page.locator('[data-smode=basic]').click(), /^#sGo\|/);
  // the results stayed on the screen through the changes of the form
  await expect(page.locator('#sMain .sr').first()).toBeVisible();

  // far down: a part of the books is laid out before its lines come, at exactly the height it will have
  const h0 = await page.evaluate(() => (document.querySelector('#sMain') as HTMLElement).scrollHeight);
  await page.evaluate(() => { const m = document.querySelector('#sMain') as HTMLElement; m.scrollTop = m.scrollHeight; });
  await page.waitForFunction(() => { const parts = document.querySelectorAll<HTMLElement>('#sMain .srpart'); const last = parts[parts.length - 1]; return !!last && !!last.dataset.on && last.querySelectorAll('.sr').length > 0 && !last.querySelector('.sbook.wait'); }, null, { timeout: 15_000 });
  expect(await page.locator('#sMain .srpart:not([data-on])').count()).toBeGreaterThan(0);   // (the part in the middle was never drawn)
  expect(await page.evaluate(() => (document.querySelector('#sMain') as HTMLElement).scrollHeight)).toBe(h0);
  // "עוד": the rest of a book's results come under the ones shown
  const more = page.locator('#sMain .smore').last();
  await more.scrollIntoViewIfNeeded();
  const before = await page.locator('#sMain .sr').count();
  await more.click();
  await expect.poll(() => page.locator('#sMain .sr').count()).toBe(before + 9);
});

test('the search while typing can be turned off, and the right click on a result', async ({ page }) => {
  await openLibrary(page, folder());
  await page.evaluate(() => { S.srchLive = false; save(); });
  await page.locator('#sBasic').pressSequentially('נר חנוכה', { delay: 20 });
  await page.waitForTimeout(600);
  await expect(page.locator('#sMain .sr')).toHaveCount(0);
  await page.locator('#sBasic').press('Enter');
  await idle(page);
  await expect(page.locator('#sMain .sr').first()).toBeVisible();
  // the right click: our menu, with the copy that names the source
  await page.locator('#sMain .sr .srs').first().click({ button: 'right' });
  await expect(page.locator('#ctx')).toContainText('פתיחה בלשונית חדשה');
  await expect(page.locator('#ctx')).toContainText('העתקה עם המקור');
  await page.locator('#ctx').getByText('רק התוצאות של הספר הזה').click();
  await expect(page.locator('#sMain .sbook')).toHaveCount(1);
  await expect(page.locator('#sMain .sr')).toHaveCount(12);   // (a book alone shows all its results)
  await page.locator('#srAll').click();
  await expect(page.locator('#sMain .sbook').nth(3)).toBeVisible();
});
