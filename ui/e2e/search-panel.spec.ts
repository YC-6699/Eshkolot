// The search panel of the books (the search plan, stage 2: reader/src/92-search-basic.ts, 93-search-results.ts): the
// words as tags and the switch exact / with additions, the forms they find, Hebrew typed with the English keyboard and a
// question written freely, history and the star, the ready scopes, suggestions when nothing is found, and the results:
// their books with counts, the order, a preview of a result, and their own tab and back.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'חלונית החיפוש');
  mkdirSync(join(dir, 'הלכה'), { recursive: true });
  writeFileSync(join(dir, 'הלכה', 'הלכות חנוכה.txt'), '<h1>הלכות חנוכה</h1>\n<h2>סימן א</h2>\nמצות נר חנוכה איש וביתו.\nשורה שנייה בלי כלום.\nוהמהדרין נר לכל אחד ואחד.\n<h2>סימן ב</h2>\nהנר הזה שאנו מדליקים לכבוד ימי חנוכת הבית.\nשאלה אם יש חיוב לתרום כליה לאחר.\n');
  writeFileSync(join(dir, 'ספר שני.txt'), '<h1>ספר שני</h1>\n<h2>פרק א</h2>\nבזמן הזה מדליקים נר חנוכה על פתח הבית.\nבראשית ברא אלהים.\nאומרים "שלום עליכם" למלאכי השרת.\n');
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
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 2);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
}
const search = async (page: Page, words: string) => {
  await page.locator('#sBasic').fill(words);
  await page.locator('#sGo').click();
  await page.waitForFunction(() => !SRCH.running && !!SRCH.stat, null, { timeout: 30_000 });
};

test('the box: words as tags, the switch, the forms found, and a tag turned to exact', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sBasic').fill('נר חנוכה');
  await expect(page.locator('#sTags .sbtag')).toHaveText(['נר', 'חנוכה']);
  await expect(page.locator('#sEx')).toContainText('ימצא גם');
  await expect(page.locator('#sEx')).toContainText('חנוכת');
  // the word clicked is searched exactly
  await page.locator('#sTags .sbtag', { hasText: 'חנוכה' }).click();
  await expect(page.locator('#sTags .sbtag.exact')).toHaveText('חנוכה');
  await expect(page.locator('#sEx')).not.toContainText('חנוכת');
  expect(await page.evaluate(() => (SRCH.q?.terms ?? []).map(t => [t.text, !!t.pre]))).toEqual([['נר', true], ['חנוכה', false]]);
  // the switch: every word exact
  await page.locator('#sHow [data-how=exact]').click();
  await expect(page.locator('#sTags .sbtag.exact')).toHaveCount(2);
  // the additions belong to the switch: they rest (dimmed, in their place) while every word is exact, and count
  // again when a word is searched with them
  await expect(page.locator('#sAdd')).toHaveClass(/off/);
  await expect(page.locator('#sPre')).toBeDisabled();
  await page.locator('#sTags .sbtag', { hasText: 'נר' }).click();
  await expect(page.locator('#sAdd')).not.toHaveClass(/off/);
  await page.locator('#sHow [data-how=add]').click();
  await expect(page.locator('#sTags .sbtag.exact')).toHaveCount(0);
  await page.locator('#sAdd input#sPre').uncheck();
  expect(await page.evaluate(() => (SRCH.q?.terms ?? []).map(t => [t.text, !!t.pre, !!t.plene]))).toEqual([['נר', false, true], ['חנוכה', false, true]]);
});

test('Hebrew typed with the English keyboard and a free question are searched as words, and as typed on request', async ({ page }) => {
  await openLibrary(page, folder());
  await search(page, 'br jbufv');
  await expect(page.locator('#sBasic')).toHaveValue('נר חנוכה');
  await expect(page.locator('#sPrep .sbnote')).toContainText('הוקלד במקלדת אנגלית');
  await expect(page.locator('#sMain .sbook .sbt')).toHaveCount(2);
  await search(page, 'האם יש חיוב לתרום כליה?');
  await expect(page.locator('#sBasic')).toHaveValue('חיוב לתרום כליה');
  await expect(page.locator('#sPrep .sbnote')).toContainText('בלי מילות השאלה והקישור');
  await expect(page.locator('#sMain .sbook .sbt')).toContainText('הלכות חנוכה');
});

test('nothing found: other searches are offered with how many they find', async ({ page }) => {
  await openLibrary(page, folder());
  await page.locator('#sHow [data-how=exact]').click();
  await search(page, 'נר חנוכת');
  await expect(page.locator('#sSug .sbsugit').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#sSug')).toContainText('כל המילים עם תוספות');
  await page.locator('#sSug .sbsugit', { hasText: 'כל המילים עם תוספות' }).click();
  await page.waitForFunction(() => !SRCH.running && (SRCH.total ?? 0) > 0, null, { timeout: 30_000 });
});

test('history and the star', async ({ page }) => {
  await openLibrary(page, folder());
  // (a search goes into the history when the button's own run begins: the typing's results may be there before it)
  const noted = (n: number) => page.waitForFunction(k => (S.srchHist ?? []).length === k, n);
  await search(page, 'נר'); await noted(1);
  await search(page, 'בראשית'); await noted(2);
  await page.locator('#sStar').click();
  await expect(page.locator('#sStar')).toHaveClass(/on/);
  await page.locator('#sBasic').fill('');
  await page.locator('#sBasic').press('ArrowDown');
  await expect(page.locator('#sbHistPop')).toContainText('שמורים');
  await expect(page.locator('#sbHistPop .sbhit')).toHaveText(['בראשית', 'נר']);
  await page.locator('#sbHistPop .sbhit', { hasText: 'נר' }).click();
  await expect(page.locator('#sBasic')).toHaveValue('נר');
  await page.waitForFunction(() => !SRCH.running && (SRCH.total ?? 0) > 0, null, { timeout: 30_000 });
});

test('the results: their books with counts, the order, a preview, a book alone, their tab and back', async ({ page }) => {
  await openLibrary(page, folder());
  await search(page, 'נר');
  // the books, by category, with counts of all the results
  await page.locator('#srBooksB').click();
  await expect(page.locator('.srbk')).toHaveCount(2);
  await expect(page.locator('.srbk', { hasText: 'הלכות חנוכה' }).locator('small')).toHaveText('3');
  // by relevance the line with the word as typed comes before its other forms
  const first = await page.locator('#sb' + await page.evaluate(() => LIB.files.find(f => f.title === 'הלכות חנוכה')?.id) + ' .sr .srs').first().textContent();
  expect(first).toContain('מצות נר חנוכה');
  // one book alone
  await page.locator('.srbk', { hasText: 'ספר שני' }).click();
  await expect(page.locator('#sMain .sbook')).toHaveCount(1);
  await page.locator('#srAll').click();
  await expect(page.locator('#sMain .sbook')).toHaveCount(2);
  // the lines around a result, in a card over the results
  await page.locator('#sMain .sr').first().hover();
  await page.locator('#sMain .sr .srpv').first().click();
  await expect(page.locator('#srPeek .pvtext p.hit')).toBeVisible();
  await expect(page.locator('#srPeek .pvhead')).toContainText('סימן א');
  await page.keyboard.press('Escape');
  // their own tab: books, results and the preview side by side
  await page.locator('#srMove').click();
  await page.waitForFunction(() => !!parseHash().sres);
  await expect(page.locator('#view .srwide .sr')).toHaveCount(4);
  await expect(page.locator('.srwhere')).toContainText('בלשונית משלהן');
  await expect(page.locator('#tabs .tab.cur')).toContainText('תוצאות חיפוש');
  await page.locator('#view .srwide .sr').first().click();
  await expect(page.locator('#sPv .pvtext p.hit')).toContainText('נר');
  // a double click opens the book in a new tab, and the results stay in theirs
  await page.locator('#view .srwide .sr').first().dblclick();
  await page.waitForFunction(() => !!parseHash().p);
  expect(await page.evaluate(() => (S.tabs ?? []).some(t => !!t.params?.sres))).toBe(true);
  // and back to the side panel
  await page.evaluate(() => srMove('side'));
  await expect(page.locator('#srchPane #sMain .sr')).toHaveCount(4);
  expect(await page.evaluate(() => (S.tabs ?? []).some(t => !!t.params?.sres))).toBe(false);
});

test('a ready scope: the open book and its commentaries, and back to the whole library', async ({ page }) => {
  await openLibrary(page, folder());
  await page.evaluate(() => { const f = LIB.files.find(x => x.title === 'ספר שני'); if (f) go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null);
  await page.evaluate(() => renderSearchPage());
  await page.locator('[data-scope="book"]').click();
  await expect(page.locator('#sCats')).toContainText('ספר שני ומפרשיו');
  await search(page, 'נר');
  await expect(page.locator('#sMain .sbook .sbt')).toHaveText([/ספר שני/]);
  // again: the whole library
  await page.locator('[data-scope="book"]').click();
  await expect(page.locator('#sCats')).toContainText('כל הספרייה');
});

// The owner's report (Dec 23 2026): a result opened from the lines view painted its whole paragraph.
test('a result opened marks only the words it found: from the list and from the lines view, in the panel and in the tab', async ({ page }) => {
  await openLibrary(page, folder());
  await search(page, 'נר חנוכה');
  /** the opened line: its words marked, the line itself never painted */
  const onlyWords = async () => {
    await page.waitForFunction(() => !!parseHash().p && !!document.querySelector('#content .hitw'));
    await expect(page.locator('#content .hit')).toHaveCount(0);
    // (the two words stand side by side: one mark, with the space between them)
    await expect(page.locator('#content .hitw mark.fbm')).toHaveText(['נר חנוכה']);
    expect(await page.evaluate(() => { const p = document.querySelector('#content .hitw'); return p ? getComputedStyle(p).backgroundColor : ''; })).toBe('rgba(0, 0, 0, 0)');
  };
  // the list of the panel
  await page.locator('#sMain .sr').first().click();
  await onlyWords();
  // the lines view of the panel
  await page.locator('#sKwicT').click();
  await expect(page.locator('#sMain .kwic tr')).toHaveCount(3);
  await page.locator('#sMain .kwic tr').first().click();
  await onlyWords();
  // the lines view in the results' own tab: the book opens in a tab of its own, and the results keep theirs
  await page.evaluate(() => srMove('tab'));
  await page.waitForFunction(() => !!parseHash().sres);
  await expect(page.locator('#view .srwide .kwic tr')).toHaveCount(3);
  await page.locator('#view .srwide .kwic tr').first().click();
  await onlyWords();
  expect(await page.evaluate(() => (S.tabs ?? []).some(t => !!t.params?.sres))).toBe(true);
});

// The owner's wish (Dec 23 2026): two found words side by side are marked together, with the space between them,
// and the quotation marks around them are not marked.
test('found words side by side are one mark, and the quotation marks around them stay outside it', async ({ page }) => {
  await openLibrary(page, folder());
  await search(page, 'שלום עליכם');
  // in the result
  await expect(page.locator('#sMain .sr .srs mark')).toHaveText(['שלום עליכם']);
  await expect(page.locator('#sMain .sr .srs')).toContainText('"שלום עליכם"');
  // in the lines around it
  await page.locator('#sMain .sr').first().hover();
  await page.locator('#sMain .sr .srpv').first().click();
  await expect(page.locator('#srPeek .pvtext p.hit mark')).toHaveText(['שלום עליכם']);
  await page.keyboard.press('Escape');
  // in the book
  await page.locator('#sMain .sr').first().click();
  await page.waitForFunction(() => !!document.querySelector('#content .hitw'));
  await expect(page.locator('#content .hitw mark.fbm')).toHaveText(['שלום עליכם']);
  await expect(page.locator('#content .hitw')).toContainText('"שלום עליכם"');
  // and in the lines view the words found are its middle column
  await page.locator('#sKwicT').click();
  await expect(page.locator('#sMain .kwic tr .kk')).toHaveText(['שלום עליכם']);
});
