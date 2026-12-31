// The one print window (reader/src/38-print-window.ts), a book of text in it (38-print-book.ts), and printing from the
// places that have no button for it: Ctrl+P and the right click (98-print-places.ts).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'הדפסה');
const verses = (n: number, say: (i: number) => string): string => Array.from({ length: n }, (_, i) => `(${'אבגדהוזחט'[i]}) ${say(i)}`).join('\n');

test.beforeAll(() => {
  mkdirSync(join(dir, 'תנך', 'מפרשים'), { recursive: true });
  const ch = (name: string, say: (i: number) => string) => `<h2>פרק ${name}</h2>\n${verses(4, say)}\n`;
  writeFileSync(join(dir, 'תנך', 'בראשית.txt'), '<h1>בראשית</h1>\n' + ['א', 'ב', 'ג'].map(c => ch(c, i => `בְּרֵאשִׁית בָּרָא פסוק ${i + 1} של פרק ${c}`)).join(''));
  writeFileSync(join(dir, 'תנך', 'מפרשים', 'רשי על בראשית.txt'), '<h1>רשי על בראשית</h1>\n' + ['א', 'ב', 'ג'].map(c => ch(c, i => `<b>בראשית ברא.</b> פירוש ${i + 1} בפרק ${c}`)).join(''));
});

async function start(page: Page, packs: string[] = []) {
  page.on('dialog', d => d.accept());
  await page.goto('/search.html');
  await page.evaluate(([d, p]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-extra', JSON.stringify([d]));
    localStorage.setItem('ok-desk-packs', JSON.stringify(p));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [dir, packs] as const);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction(() => LIB.ready && LIB.files.some(f => f.title === 'בראשית'));
}
// the engine keeps the folder for the search in files: the tests after these begin with none
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
});
async function openBook(page: Page, m: string, own = true) {
  await page.evaluate(([m, own]) => { const f = LIB.files.find(x => x.title === 'בראשית' && !x.pack === own); if (f) go({ p: f.path, u: 0, m }); }, [m, own] as const);
  await expect(page.locator('#view')).toContainText('ברא');
}
/** the pages are ready → the words on all of them */
async function pages(page: Page): Promise<string> {
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.evaluate(() => {
    window.print = () => { document.querySelector('#prCopy')?.remove(); const c = document.createElement('div'); c.id = 'prCopy'; c.hidden = true; c.innerHTML = document.querySelector('#wrPrintBox')?.innerHTML ?? ''; document.body.appendChild(c); };
  });
  await page.locator('#prGo').click();
  await expect(page.locator('#printWin')).toHaveCount(0);
  return page.locator('#prCopy').innerText().then(async t => t || (await page.locator('#prCopy').textContent()) || '');
}

test('a book is printed: this chapter, a range, the whole book; its commentaries under the text, after each passage or apart', async ({ page }) => {
  await start(page);
  await openBook(page, 'plain');
  await page.keyboard.press('Control+p');
  const dlg = page.locator('#printWin');
  await expect(dlg.locator('#prR-what option:checked')).toHaveText('פרק א');
  let t = await pages(page);
  expect(t).toContain('פסוק 4 של פרק א');
  expect(t).not.toContain('של פרק ב');
  expect(t).not.toContain('פירוש');

  await page.keyboard.press('Control+p');
  await dlg.locator('#prR-what').selectOption('range');
  await dlg.locator('#prR-from').selectOption('1');
  await dlg.locator('#prR-to').selectOption('2');
  t = await pages(page);
  expect(t).not.toContain('של פרק א');
  expect(t).toContain('פסוק 1 של פרק ב');
  expect(t).toContain('פסוק 4 של פרק ג');

  // with the commentary that is shown beside the text, in each of its places
  await openBook(page, 'mg');
  for (const at of ['foot', 'after', 'end']) {
    await page.keyboard.press('Control+p');
    await dlg.locator('#prR-coms summary, #prR-coms button').first().click();
    const tick = dlg.locator('#prR-coms input[type=checkbox]').first();
    if (!await tick.isChecked()) await tick.check();
    await dlg.locator('#prR-at').selectOption(at);
    t = await pages(page);
    expect(t).toContain('פירוש 4 בפרק א');
    // apart, the commentary comes after all the text; after each passage, between them
    expect(t.indexOf('פירוש 1 בפרק א') < t.indexOf('פסוק 4 של פרק א')).toBe(at === 'after');
  }
  expect(await page.evaluate(() => PRINTW.last)).toMatchObject({ how: 'print', title: expect.stringContaining('בראשית') });
});

test('the commentaries printed round the text, at its sides, under it and in windows: every passage is there once', async ({ page }) => {
  await start(page);
  await openBook(page, 'mg');
  const dlg = page.locator('#printWin');
  for (const at of ['sides', 'knee', 'gemara', 'mikraot', 'spread']) {
    await page.keyboard.press('Control+p');
    if (at === 'sides') {
      await dlg.locator('#prR-coms summary, #prR-coms button').first().click();
      const tick = dlg.locator('#prR-coms input[type=checkbox]').first();
      if (!await tick.isChecked()) await tick.check();
    }
    await dlg.locator('#prR-at').selectOption(at);
    // (a page of windows says who stands beside the text; one commentary alone has nobody to change places with)
    await expect(dlg.locator('#prR-one')).toHaveCount(at === 'mikraot' || at === 'spread' ? 1 : 0);
    const t = await pages(page);
    for (let i = 1; i <= 4; i++) {
      expect(t.split(`פירוש ${i} בפרק א`), at).toHaveLength(2);
      expect(t.split(`פסוק ${i} של פרק א`), at).toHaveLength(2);
    }
    expect(await page.evaluate(() => S.print?.book?.at)).toBe(at);
  }
  // two pages that face each other begin with an empty page, which the preview does not open on
  await page.keyboard.press('Control+p');
  await expect(dlg.locator('#prSheetN')).toHaveText(/^2 מתוך/);
  await expect(dlg.locator('.prpaper .wpg-page.empty')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('one choice of the page after another: the first one stays', async ({ page }) => {
  await start(page);
  await openBook(page, 'plain');
  await page.keyboard.press('Control+p');
  const dlg = page.locator('#printWin');
  const kept = () => page.evaluate(() => S.print?.page?.book);
  await dlg.locator('#prPage summary').click();
  await dlg.locator('#prR-land').selectOption('1');
  await dlg.locator('#prR-size').fill('20');
  await dlg.locator('#prR-size').blur();
  await expect.poll(kept).toMatchObject({ size: 20 });
  await dlg.locator('#prR-nums').selectOption('none');
  await dlg.locator('#prR-side').fill('30');
  await dlg.locator('#prR-side').blur();
  await expect.poll(kept).toMatchObject({ land: true, size: 20, nums: 'none', side: 30 });
  await expect.poll(() => page.evaluate(() => PRINTW.busy)).toBe(false);
  // nothing of the runs that were stopped on the way is left behind
  await expect(page.locator('#prHost > *')).toHaveCount(0);
  await expect(dlg.locator('#prR-size')).toHaveValue('20');
});

test('Enter in a box never prints; a commentary that may not be exported takes the PDF button away; many sheets are asked about', async ({ page }) => {
  await start(page);
  await openBook(page, 'plain');
  await page.evaluate(() => { Object.assign(window, { bookNoExport: (f?: Reader.Book) => !!f?.title.startsWith('רשי') }); });
  await page.keyboard.press('Control+p');
  const dlg = page.locator('#printWin');
  await dlg.locator('#prPage summary').click();
  await dlg.locator('#prR-size').fill('18');
  await dlg.locator('#prR-size').press('Enter');
  await expect.poll(() => page.evaluate(() => S.print?.page?.['book']?.size)).toBe(18);
  await expect.poll(() => page.evaluate(() => PRINTW.busy)).toBe(false);
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('#prPdf')).toBeVisible();
  await dlg.locator('#prR-coms button').first().click();
  await dlg.locator('#prR-coms input[type=checkbox]').first().check();
  await dlg.locator('#prR-coms [data-q=ok]').click();
  await expect(dlg.locator('#prPdf')).toBeHidden();
  await expect.poll(() => page.evaluate(() => PRINTW.busy)).toBe(false);
  await page.keyboard.press('Escape');

  await page.evaluate(() => { void printText({ title: 'ארוך', html: Array.from({ length: 210 }, (_, i) => `<p style="height:200mm">${i}</p>`).join('') }); });
  await expect.poll(() => page.evaluate(() => PRINTW.busy)).toBe(false);
  await dlg.locator('#prGo').click();
  await expect(page.locator('.okdlg-bg').last()).toContainText('דפים. להדפיס?');
  await page.keyboard.press('Escape');
  await expect(dlg).toBeVisible();
});

test('the commentaries of the view as it is now are chosen by one button', async ({ page }) => {
  await start(page);
  await openBook(page, 'mg');
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('#mg2 .mgc').length)).toBeGreaterThan(0);
  await page.keyboard.press('Control+p');
  const dlg = page.locator('#printWin'), coms = dlg.locator('#prR-coms'), now = coms.locator('[data-q=now]');
  await expect(coms.locator('.prcoms')).toHaveText('התצוגה הנוכחית (1)');
  await coms.locator('.prcoms').click();
  await expect(now).toHaveAttribute('aria-pressed', 'true');
  await coms.locator('[data-q=none]').click();
  await expect(now).toHaveAttribute('aria-pressed', 'false');
  await expect(coms.locator('input:checked')).toHaveCount(0);
  await now.click();
  await expect(coms.locator('input:checked')).toHaveCount(1);
  await coms.locator('[data-q=ok]').click();
  await expect(coms.locator('.prcoms')).toHaveText('התצוגה הנוכחית (1)');
  await page.keyboard.press('Escape');
  // the text alone is shown: nothing is chosen, and those the user chose are one click away
  await openBook(page, 'plain');
  await page.keyboard.press('Control+p');
  await expect(coms.locator('.prcoms')).toHaveText('בלי מפרשים');
  await coms.locator('.prcoms').click();
  await expect(now).toHaveText('המפרשים שבחרתי');
});

test('a tab that is no book prints nothing of the search beside it', async ({ page }) => {
  await start(page);
  await openBook(page, 'plain');
  const at = (h: string) => page.evaluate(h => { SRCH.total = 5; S.side = 'search'; location.hash = h; return printTarget(null)?.name ?? null; }, h);
  expect(await at('#mikdash=1')).toBeNull();
  expect(await at('#yk=1')).toBeNull();
});

test('words chosen in the book are one more thing to print, and a book that may not be exported has no PDF button', async ({ page }) => {
  await start(page, [lib.openPack]);
  await openBook(page, 'plain');
  await page.evaluate(() => {
    const l = document.querySelector('.plain [data-i="3"]') ?? document.querySelector('.plain [data-k]'), s = getSelection();
    if (l && s) { const r = document.createRange(); r.selectNodeContents(l); s.removeAllRanges(); s.addRange(r); }
  });
  await page.keyboard.press('Control+p');
  const dlg = page.locator('#printWin');
  await expect(dlg.locator('#prR-what option:checked')).toHaveText('פרק א');
  await expect(dlg.locator('#prPdf')).toBeVisible();
  await dlg.locator('#prR-what').selectOption('sel');
  const t = await pages(page);
  expect(t.match(/פסוק \d של/g)).toHaveLength(1);
  expect(t).toContain('בראשית א');   // its source

  await openBook(page, 'plain', false);
  await page.evaluate(() => { const f = LIB.files[ST.bookId ?? -1], m = f?.pack && PACKS.cat?.packs.find((p: { path: string }) => p.path === f.pack?.path); if (m && f?.pack) m.meta.export_block = JSON.stringify([f.pack.work]); });
  await page.keyboard.press('Control+p');
  await expect(dlg.locator('#prGo')).toBeVisible();
  await expect(dlg.locator('#prPdf')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
});

test('places with no button for it: Ctrl+P and the right click print what is in front', async ({ page }) => {
  await start(page);
  const row = page.locator('#ctx.ctx2 button', { hasText: 'הדפסה' });

  // the converter of dates
  await page.evaluate(() => go({ calc: 'years' }));
  await expect(page.locator('#cxYr .cxrow').first()).toBeVisible();
  await page.locator('#cxBody h3').first().click({ button: 'right' });
  await row.click();
  expect(await pages(page)).toContain('שנה בכל המניינים');

  // the window about a book stands over the page: it is what is printed
  await openBook(page, 'plain');
  await page.evaluate(() => { void bookAboutOpen(LIB.files[ST.bookId ?? -1]); });
  await expect(page.locator('.bka .bkag')).toBeVisible();
  await page.keyboard.press('Control+p');
  expect(await pages(page)).toContain('אודות הספר');
  await page.evaluate(() => closePanel());

  // a tool's sheet: the bookmarks; and in the calendar the day at its side, only from the right click on it
  await page.evaluate(() => { S.bookmarks = [{ title: 'ספר לבדיקה', label: 'פרק ז', quote: 'מילים שנשמרו', params: {}, t: Date.now() }]; mineOpen('kept'); });
  await expect(page.locator('#toolSheet .mkrow').first()).toBeVisible();
  await page.keyboard.press('Control+p');
  expect(await pages(page)).toContain('מילים שנשמרו');
  await page.evaluate(() => calOpen('2026-12-28'));
  await page.locator('#calSide .cdhead').click({ button: 'right' });
  await page.locator('#ctx.ctx2 button', { hasText: 'הדפסת היום הזה' }).click();
  expect(await pages(page)).toContain('28 בדצמבר 2026');
  await page.evaluate(() => toolSheetClose());

  // nothing to print: said, and the browser's own print window never comes
  await page.evaluate(() => { S.side = 'lib'; go({}); });
  await expect(page.locator('#hmq, .hm2, #view').first()).toBeVisible();
  const own = await page.evaluate(() => { const e = new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', ctrlKey: true, bubbles: true, cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(own).toBe(true);
  await expect(page.locator('#printWin')).toHaveCount(0);
});

test('the search results are printed from the export list, and a comparison as it is seen', async ({ page }) => {
  await start(page, [lib.openPack]);
  await page.evaluate(() => { SRCH.q = { mode: 'basic', terms: [{ text: 'ברא', pre: true, plene: true, suf: false }], dist: 3, order: false, notes: false, cats: null }; SRCH.pendingRun = true; srchRun(); });
  await page.waitForFunction(() => !SRCH.running && (SRCH.total ?? 0) > 0);
  await page.evaluate(() => srExportPop());
  await page.locator('#sExpP').click();
  const t = await pages(page);
  expect(t).toContain('תוצאות חיפוש');
  expect(t).toContain('בראשית');

  await page.evaluate(() => { const f = LIB.files.find(x => x.title === 'בראשית' && !x.pack), g = LIB.files.find(x => x.title === 'בראשית' && x.pack); if (f && g) cmptStart({ kind: 'book', path: f.path, u: 0 }, { kind: 'book', path: g.path }); });
  await expect(page.locator('#cmpBody [data-r]').first()).toBeVisible();
  await page.keyboard.press('Control+p');
  expect(await pages(page)).toContain('מול');
  expect(await page.locator('#prCopy ins').count()).toBeGreaterThan(0);
});

test('a choice changed while the pages are being made: the pages of before are never offered for printing', async ({ page }) => {
  await start(page);
  const r = await page.evaluate(async () => {
    const free: (() => void)[] = [];
    let word = 'ישן';
    void printOpen({
      title: 'בדיקה',
      rows: () => [{ id: 'w', name: 'מילה', kind: 'check', val: word === 'חדש', set: v => { word = v ? 'חדש' : 'ישן'; } }],
      sheets: async () => { const w = word; await new Promise<void>(ok => free.push(ok)); return { css: '', html: `<div class="wpg-page">${w}</div>`, w: 210, h: 297 }; },
    });
    const until = async (n: number) => { while (free.length < n) await new Promise(ok => setTimeout(ok, 10)); };
    await until(1);
    document.querySelector<HTMLInputElement>('#prR-w')?.click();
    // the first pages come right after the change, before the new ones are begun
    free[0]?.();
    await new Promise(ok => setTimeout(ok, 30));
    const go = document.querySelector<HTMLButtonElement>('#prGo');
    const between = { busy: PRINTW.busy, off: go?.disabled };
    await until(2);
    free[1]?.();
    return between;
  });
  expect(r).toEqual({ busy: true, off: true });
  await expect.poll(() => page.evaluate(() => PRINTW.busy)).toBe(false);
  expect(await pages(page)).toContain('חדש');
});
