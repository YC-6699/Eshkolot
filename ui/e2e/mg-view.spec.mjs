import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// תצוגת טקסטים מרובים (82-mg-view.js): a book with two commentaries and a translation (a source and its
// translation in one book), and a book with its own notes
const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'מקראות');

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  writeFileSync(join(dir, 'תורה', 'בראשית.txt'),
    '<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא אלהים את השמים ואת הארץ\nוהארץ היתה תהו ובהו\nויאמר אלהים יהי אור\n');
  writeFileSync(join(dir, 'תורה', 'רשי על בראשית.txt'),
    '<h1>רש"י על בראשית</h1>\n<h2>פרק א</h2>\n<h3>פסוק א</h3>\n<b>בראשית.</b> פירוש ראשון של המפרש הראשון\n<h3>פסוק ג</h3>\n<b>יהי אור.</b> פירוש שלישי של המפרש הראשון\n');
  writeFileSync(join(dir, 'תורה', 'רמבן על בראשית.txt'),
    '<h1>רמב"ן על בראשית</h1>\n<h2>פרק א</h2>\n<h3>פסוק ב</h3>\n<b>והארץ.</b> פירוש שני<sup class="footnote-marker">1</sup><i class="footnote">הערת המהדיר על המפרש השני</i> של המפרש השני\n<h3>פסוק ג</h3>\n<b>יהי אור.</b> פירוש רביעי של המפרש השני\n');
  // a translation that keeps its source too: a line of the source, and a line "תרגום:"
  mkdirSync(join(dir, 'תורה', 'תרגומים'), { recursive: true });
  writeFileSync(join(dir, 'תורה', 'תרגומים', 'תרגום ערבי על בראשית.txt'),
    '<h1>תרגום ערבי על בראשית</h1>\n<h2>פרק א</h2>\n<h3>פסוק א</h3>\n<b>(א) מקור ערבי לפסוק הראשון</b>\n<small>תרגום:</small> תרגום עברי לפסוק הראשון\n<h3>פסוק ב</h3>\n<b>(ב) מקור ערבי לפסוק השני</b>\n<small>תרגום:</small> תרגום עברי לפסוק השני\n<h3>פסוק ג</h3>\n<b>(ג) מקור ערבי לפסוק השלישי</b>\n<small>תרגום:</small> תרגום עברי לפסוק השלישי\n');
  // a book that cites a verse ("מצוטט ב…", from the right click's menu)
  writeFileSync(join(dir, 'דרשה על הפסוק.txt'), '<h1>דרשה על הפסוק</h1>\n<h2>א</h2>\nכמו שנאמר (בראשית א, ג) בתחילת הבריאה\n');
  writeFileSync(join(dir, 'ספר עם הערות.txt'),
    '<h1>ספר עם הערות</h1>\n<h2>סימן א</h2>\nשורה ראשונה<sup class="footnote-marker">א</sup><i class="footnote">הערה ראשונה לשורה</i> של הספר\nשורה שנייה בלי הערה\nשורה שלישית<sup class="footnote-marker">ב</sup><i class="footnote">הערה שנייה לשורה</i>\n');
});

async function openLibrary(page) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'בראשית' && f.children.length === 3));
}

test('the text and what each commentary says on the verse at hand, chosen in one list', async ({ page }) => {
  await openLibrary(page);
  const path = await page.evaluate(() => { const f = LIB.files.find(f => f.title === 'בראשית'); S.sel[corpusOf(f)] = ['רש"י', 'רמב"ן'].map(norm); S.mgPos = 'below'; save(); return f.path; });
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=mg');
  await expect(page.locator('#mg2 #baseText')).toContainText('יהי אור');
  await expect(page.locator('#baseText .v .vn')).toHaveText(['א\'', 'ב\'', 'ג\'']);
  // the first verse: only the first commentary speaks on it, and the silent one is not named
  await expect(page.locator('#mg2cb .mgc')).toHaveCount(1);
  await expect(page.locator('#mg2cb')).toContainText('פירוש ראשון של המפרש הראשון');
  await expect(page.locator('#mg2cb .mg2more')).toHaveCount(0);
  // a click on the second verse: the second commentary
  await page.locator('#baseText .v', { hasText: 'והארץ היתה' }).click();
  await expect(page.locator('#mg2cb')).toContainText('פירוש שני');
  await expect(page.locator('#mg2cb')).not.toContainText('פירוש ראשון');
  await expect(page.locator('#baseText .v.cur')).toContainText('והארץ היתה');
  expect(decodeURIComponent(await page.evaluate(() => location.hash))).toContain('k=');
  // the commentaries came as their lines on this chapter only (book_lines), never as whole books opened
  expect(await page.evaluate(() => MG.kids.map(k => [MGL.has(k.id), CACHE.has(k.id)]))).toEqual([[true, false], [true, false]]);
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/mg-view.png' });
  // the chooser: every commentary of the book, ticked as shown; taking one away takes it out of the view
  await page.locator('#mg2pick').click();
  await expect(page.locator('.mgpop .mgpr')).toHaveCount(3);
  await expect(page.locator('.mgpop .mgpr.on')).toHaveCount(2);
  await page.locator('.mgpop .mgpr', { hasText: 'רמב' }).locator('input').uncheck();
  await expect(page.locator('#mg2cb')).not.toContainText('פירוש שני');
  await expect(page.locator('#mg2pick b')).toHaveText('1');
  expect(await page.evaluate(() => S.sel[corpusOf(LIB.files[ST.bookId])])).toEqual([await page.evaluate(() => norm('רש"י'))]);
  // and back
  await page.locator('.mgpop .mgpr', { hasText: 'רמב' }).locator('input').check();
  await expect(page.locator('#mg2cb')).toContainText('פירוש שני');
  await page.keyboard.press('Escape');
  // the splitter keeps its place
  await expect(page.locator('.mgpop')).toHaveCount(0);
  // the windows are not drawn anew when the line is let go: the same window, scrolled as it was
  await page.evaluate(() => { window.__tile = $('#mg2cb .mgc.tile'); });
  const g = await page.locator('#mg2gut').boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down();
  await expect(page.locator('#mg2.drag')).toHaveCount(1);
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + 80, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => S.mgSplit)).toBeGreaterThan(44);
  expect(await page.evaluate(() => window.__tile.isConnected && $$('#mg2 .mgcols.tiles').every(c => !c.style.gridTemplateColumns))).toBe(true);
  // beside the text instead of under it (the settings)
  await page.evaluate(() => { S.mgPos = 'side'; save(); rerender(); });
  await expect(page.locator('#mg2.side')).toBeVisible();
  const [t, c] = [await page.locator('#mg2 .mg2t').boundingBox(), await page.locator('#mg2 .mg2c').boundingBox()];
  expect(t.x).toBeGreaterThan(c.x); // right to left: the text on the right
  await page.evaluate(() => { S.mgPos = 'below'; save(); });
});

test('around the text: every text in a window of its own, a translation beside the text, a window moved, a commentary and its notes', async ({ page }) => {
  await openLibrary(page);
  await page.setViewportSize({ width: 1500, height: 900 });
  const path = await page.evaluate(() => { const f = LIB.files.find(f => f.title === 'בראשית'); const t = childMetas(f).find(k => k.role === 'trans'); S.sel[corpusOf(f)] = ['רש"י', 'רמב"ן', t.label].map(norm); delete S.mgPos; S.mgWhere = {}; save(); return f.path; });
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=mg');
  await expect(page.locator('#mg2.around')).toBeVisible();
  // nothing stands in columns of the text: the translation is a window as every text is, beside the text
  await expect(page.locator('#baseText.grid')).toHaveCount(0);
  await page.locator('#baseText .v', { hasText: 'והארץ היתה' }).click();
  const tr = page.locator('#mg2cb .mgc.tile', { hasText: 'תרגום עברי לפסוק השני' });
  await expect(tr).toBeVisible();
  // a source and its translation side by side in its window
  await expect(tr.locator('.mgbi')).toContainText('מקור ערבי לפסוק השני');
  // no box around the windows, and no row of buttons above them: the button that chooses them is in the row under the tabs
  await expect(page.locator('#mg2 .mg2ch')).toHaveCount(0);
  await expect(page.locator('#nvTools #mg2pick b')).toHaveText('3');
  expect(await page.evaluate(() => getComputedStyle($('#mg2 .mg2c')).borderTopWidth)).toBe('0px');
  // the commentary's own note: under it, not inside its text
  const art = page.locator('#mg2 .mgc', { hasText: 'פירוש שני' });
  await expect(art.locator('.mgcnotes')).toContainText('הערת המהדיר על המפרש השני');
  await expect(art.locator('.mgcb i.footnote')).toBeHidden();
  // moved below the text, then beside it
  await art.hover(); await art.locator('[data-where]').click();
  await page.locator('.mglookpop input[value="below"]').click();
  await expect(page.locator('#mg2cb2 .mgc', { hasText: 'פירוש שני' })).toBeVisible();
  const art2 = page.locator('#mg2cb2 .mgc', { hasText: 'פירוש שני' });
  await art2.hover(); await art2.locator('[data-where]').click();
  await page.locator('.mglookpop input[value="side"]').click();
  await expect(page.locator('#mg2cb .mgc', { hasText: 'פירוש שני' })).toBeVisible();
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/mg-around.png' });
  // each text a window of its own; dragged by its title before another, the order is kept
  await page.evaluate(() => { S.mgWhere = {}; S.mgPos = 'side'; save(); rerender(); });
  await page.locator('#baseText .v', { hasText: 'יהי אור' }).click();
  await expect(page.locator('#mg2cb .mgc.tile')).toHaveCount(3);
  const keys = () => page.evaluate(() => [...document.querySelectorAll('#mg2cb .mgc.tile')].map(t => t.dataset.key).slice(0, 2));
  await expect(page.locator('#mg2 .mg2more.loading')).toHaveCount(0);
  const k0 = await keys();
  await page.locator('#mg2cb .mgc.tile').nth(1).locator('h4').dragTo(page.locator('#mg2cb .mgc.tile').nth(0), { targetPosition: { x: 40, y: 6 } });
  await expect.poll(keys).toEqual([k0[1], k0[0]]);
  expect(await page.evaluate(() => S.mgOrder[corpusOf(LIB.files[ST.bookId])].slice(0, 2))).toEqual([k0[1], k0[0]]);
  // a translation the user did not place himself stands first, by the text, whatever order was kept
  await page.evaluate(() => { S.mgTrMoved = {}; save(); rerender(); });
  await page.locator('#baseText .v', { hasText: 'יהי אור' }).click();
  await expect(page.locator('#mg2cb .mgc.tile').first()).toHaveAttribute('data-tr', '1');
  expect((await keys())[0]).toBe(k0[0]);
  // the windows right of the text, in several columns: placed again they stay as they are
  await page.evaluate(() => { S.mgSideAt = 'right'; S.mgSideW = 30; S.mgOrder = {}; save(); rerender(); });
  await page.locator('#baseText .v', { hasText: 'יהי אור' }).click();
  await expect(page.locator('#mg2cb .mgc.tile')).toHaveCount(3);
  await expect(page.locator('#mg2 .mg2more.loading')).toHaveCount(0);
  const lay = () => page.evaluate(() => { mgRetile(); return [...document.querySelectorAll('#mg2cb > .mgcols > .mgcol')].map(c => [...c.querySelectorAll('.mgc.tile')].map(t => t.dataset.key).join('|')).join('/'); });
  const l0 = await lay();
  expect(l0.split('/').length).toBeGreaterThan(1);
  expect(await lay()).toBe(l0); expect(await lay()).toBe(l0);
  await page.evaluate(() => { S.mgSideAt = 'left'; delete S.mgSideW; save(); });
  await page.evaluate(() => { delete S.mgPos; save(); rerender(); });
  // the width beside the text keeps its place
  const g = await page.locator('#mg2vgut').boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + 100); await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 - 80, g.y + 100, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => S.mgSideW)).toBeGreaterThan(58);
  // the translations' setting off: a translation is placed as a commentary is, where there is room
  await page.evaluate(() => { S.mgTr = false; save(); rerender(); });
  await page.locator('#baseText .v', { hasText: 'ויאמר אלהים' }).click();
  await expect(page.locator('#mg2 .mgc .mgbi')).toContainText('מקור ערבי לפסוק השלישי');
  await page.evaluate(() => { S.mgTr = true; S.mgWhere = {}; S.mgPos = 'below'; save(); });
});

test('many windows: each keeps its least lines, the main window scrolls and the text stays in its place', async ({ page }) => {
  await openLibrary(page);
  await page.setViewportSize({ width: 1300, height: 620 });
  const path = await page.evaluate(() => { const f = LIB.files.find(f => f.title === 'בראשית'); const t = childMetas(f).find(k => k.role === 'trans'); S.sel[corpusOf(f)] = ['רש"י', 'רמב"ן', t.label].map(norm); S.mgPos = 'below'; S.mgWhere = {}; S.mgcols = 1; S.mgMinLines = 15; save(); return f.path; });
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=mg');
  await expect(page.locator('#mg2.below')).toBeVisible();
  await expect(page.locator('#mg2 .mg2more.loading')).toHaveCount(0);
  await page.locator('#baseText .v', { hasText: 'בראשית ברא' }).click();
  await expect(page.locator('#mg2cb .mgc.tile')).toHaveCount(2);
  const m = () => page.evaluate(() => { const mg = $('#mg2'); return { over: mg.scrollHeight - mg.clientHeight, page: $('#main').scrollHeight - $('#main').clientHeight, top: Math.round($('#mg2 .mg2t').getBoundingClientRect().top), first: Math.round($('#mg2cb .mgc.tile').getBoundingClientRect().top) }; });
  // a short text's window is only as tall as its text; the least lines are a setting
  const a = await m();
  expect(a.page).toBeLessThanOrEqual(1);   // the page itself does not scroll: the main window of the view does
  expect(await page.evaluate(() => parseFloat($('#mg2cb .mgc.tile').style.minHeight))).toBeLessThan(200);
  // long texts (put in here, and measured again): each window keeps its fifteen lines, more than the window shows
  await page.evaluate(() => { for (const t of $$('#mg2cb .mgc.tile')) { t.querySelector('.mgcb').insertAdjacentHTML('beforeend', '<p>שורה</p>'.repeat(60)); delete t.dataset.natw; } mgRetile(); });
  await expect.poll(async () => (await m()).over).toBeGreaterThan(150);
  expect(await page.evaluate(() => parseFloat($('#mg2cb .mgc.tile').style.minHeight))).toBeGreaterThan(300);
  // scrolled: the windows go up under the text, the text does not move
  await page.evaluate(() => { $('#mg2').scrollTop = 120; });
  const c = await m();
  expect(c.top).toBe(a.top);
  expect(c.first).toBeLessThan(a.first - 100);
  await page.evaluate(() => { S.mgPos = 'below'; S.mgcols = DEF.mgcols; delete S.mgMinLines; save(); });
});

test("a book's own notes are shown beside it, and its mark shows the note", async ({ page }) => {
  await openLibrary(page);
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר עם הערות').path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  // a book with notes and no commentaries opens with the notes beside it
  await expect(page.locator('#mg2')).toBeVisible();
  await expect(page.locator('#mg2 .mgnotes')).toContainText('הערה ראשונה לשורה');
  // no number of the program's on its lines: a line here is a paragraph, not a verse (the Bible's verses have them)
  await expect(page.locator('#baseText .v')).toHaveCount(3);
  await expect(page.locator('#baseText .vn')).toHaveCount(0);
  // the notes are not repeated inside the text
  await expect(page.locator('#baseText i.footnote').first()).toBeHidden();
  await page.locator('#baseText sup.footnote-marker', { hasText: 'ב' }).click();
  await expect(page.locator('#mg2 .mgnotes')).toContainText('הערה שנייה לשורה');
  await expect(page.locator('#tip')).toBeHidden();
  await page.locator('#baseText .v', { hasText: 'שורה שנייה' }).click();
  await expect(page.locator('#mg2 .mgnotes')).toHaveCount(0);
  // the views: text alone, and back
  await page.locator('#nvTools [data-m5="plain"]').click();
  await expect(page.locator('#mg2')).toHaveCount(0);
  // the notes are all the book has beside it: beside it, or under every passage
  await expect(page.locator('#nvTools .modes5.lab [data-m5]')).toHaveText(['טקסט', 'הערות']);
  await page.locator('#nvTools [data-m5="mg"]').click();
  await expect(page.locator('#mg2.single')).toBeVisible();
  await page.locator('#nvTools [data-m5="mg"]').hover();
  await page.locator('.mgonepop [data-one="one"]').click();
  await expect(page.locator('#mg2.inline')).toBeVisible();
  await expect(page.locator('#baseText .mgin.mgnotes').first()).toContainText('הערה ראשונה לשורה');
  await page.evaluate(() => { delete S.oneHow; save(); });
});

test('two views; with one commentary chosen: under every verse, or in its window beside the text or below it', async ({ page }) => {
  await openLibrary(page);
  const path = await page.evaluate(() => { const f = LIB.files.find(f => f.title === 'בראשית'); S.sel[corpusOf(f)] = ['רש"י', 'רמב"ן'].map(norm); S.mgBack = {}; S.oneHow = 'one'; S.mgSideAt = 'left'; S.mgLowAt = 'below'; save(); return f.path; });
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=mg');
  // two views, each with its name; with two commentaries chosen the ways of one are not offered
  await expect(page.locator('#nvTools .modes5.lab [data-m5]')).toHaveText(['טקסט', /^מפרשים/]);
  await expect(page.locator('#nvTools #mg2pick b')).toHaveText('2');
  await expect(page.locator('#nvTools [data-one]')).toHaveCount(0);
  await expect(page.locator('#mg2:not(.single)')).toBeVisible();
  // "only this one" in the list: the others go, and the three ways of one commentary come, small, beside the button
  await page.locator('#mg2pick').click();
  await expect(page.locator('.mgpop .mgpr input[type="checkbox"]')).toHaveCount(3);
  await page.locator('.mgpop .mgpr', { hasText: 'רש' }).hover();
  await page.locator('.mgpop .mgpr', { hasText: 'רש' }).locator('.solo').click();
  // under every verse: the commentary right under the verse it speaks on, and no window beside
  await expect(page.locator('#mg2.inline')).toBeVisible();
  await expect(page.locator('#nvTools #mg2pick b')).toHaveText('1');
  await page.locator('#nvTools [data-m5="mg"]').hover();
  await expect(page.locator('.mgonepop [data-one]')).toHaveText([/בין/, 'בצד', /למטה|למעלה/]);
  await expect(page.locator('.mgonepop [data-one="one"]')).toHaveClass(/on/);
  await expect(page.locator('#nvTools [data-one]')).toHaveCount(0);
  await expect(page.locator('#baseText .mgin')).toHaveCount(2);
  const first = page.locator('#baseText .v', { hasText: 'בראשית ברא' });
  await expect(first.locator('xpath=following-sibling::*[1]')).toContainText('פירוש ראשון של המפרש הראשון');
  // in a window beside the text: on the left, or on the right by the settings
  await page.locator('#nvTools [data-m5="mg"]').hover();
  await page.locator('.mgonepop [data-one="side"]').click();
  await expect(page.locator('#mg2.side.single')).toBeVisible();
  await page.locator('#baseText .v', { hasText: 'בראשית ברא' }).click();
  await expect(page.locator('#mg2cb .mgc.tile')).toHaveCount(1);
  // its window is as every window: its name, which opens the book there, on it
  await expect(page.locator('#mg2cb .mgc.tile > h4 [data-open]')).toHaveCount(1);
  let [t, c] = [await page.locator('#mg2 .mg2t').boundingBox(), await page.locator('#mg2 .mg2c').boundingBox()];
  expect(t.x).toBeGreaterThan(c.x);
  await page.evaluate(() => { S.mgSideAt = 'right'; save(); rerender(); });
  await expect(page.locator('#mg2.onR')).toBeVisible();
  [t, c] = [await page.locator('#mg2 .mg2t').boundingBox(), await page.locator('#mg2 .mg2c').boundingBox()];
  expect(c.x).toBeGreaterThan(t.x);
  // below the text, or above it
  await page.locator('#nvTools [data-m5="mg"]').hover();
  await page.locator('.mgonepop [data-one="low"]').click();
  await expect(page.locator('#mg2.below.single')).toBeVisible();
  [t, c] = [await page.locator('#mg2 .mg2t').boundingBox(), await page.locator('#mg2 .mg2c').boundingBox()];
  expect(c.y).toBeGreaterThan(t.y);
  // the page itself never scrolls
  expect(await page.evaluate(() => $('#main').scrollHeight - $('#main').clientHeight)).toBeLessThanOrEqual(1);
  await page.evaluate(() => { S.mgLowAt = 'above'; save(); rerender(); });
  await expect(page.locator('#mg2.onT')).toBeVisible();
  [t, c] = [await page.locator('#mg2 .mg2t').boundingBox(), await page.locator('#mg2 .mg2c').boundingBox()];
  expect(t.y).toBeGreaterThan(c.y);
  // the text alone and back: the one commentary where it was
  await page.locator('#nvTools [data-m5="plain"]').click();
  await expect(page.locator('#mg2')).toHaveCount(0);
  await page.locator('#nvTools [data-m5="mg"]').click();
  await expect(page.locator('#mg2.below.single')).toBeVisible();
  // back to the choice there was before "only this one"
  await page.locator('#mg2pick').click();
  await page.locator('.mgpop [data-q="back"]').click();
  await expect(page.locator('#nvTools #mg2pick b')).toHaveText('2');
  await expect(page.locator('#nvTools [data-one]')).toHaveCount(0);
  await expect(page.locator('#mg2:not(.single)')).toBeVisible();
  // an old link to the verse view of earlier versions opens this view
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=mgv');
  await expect(page.locator('#mg2')).toBeVisible();
  await page.evaluate(() => { S.mgSideAt = 'left'; S.mgLowAt = 'below'; save(); });
});

test('"cited in" is never written in the text: the right click on a verse opens it', async ({ page }) => {
  await openLibrary(page);
  const path = await page.evaluate(() => { const f = LIB.files.find(f => f.title === 'בראשית'); S.sel[corpusOf(f)] = ['רש"י', 'רמב"ן'].map(norm); S.mgPos = 'around'; save(); return f.path; });
  await page.waitForFunction(() => FAST.st && FAST.st.ready, null, { timeout: 60_000 });
  await page.evaluate(async p => { await BOOKENG.citedLoad(LIB.byPath.get(p)); }, path);
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=mg');
  // nothing is written in the text for it (the owner's rule, Dec 23 2026): only the right click's menu opens it
  await page.locator('#baseText .v', { hasText: 'יהי אור' }).click();
  await expect(page.locator('#baseText .mgcite, #mg2src')).toHaveCount(0);
  await page.locator('#baseText .v', { hasText: 'יהי אור' }).click({ button: 'right' });
  await page.locator('#ctx button', { hasText: 'מראי מקום' }).hover();
  await page.locator('[data-a="cited"]').click();
  await expect(page.locator('#panel.open #ptitle')).toContainText('מצוטט במקום אחד');
});
