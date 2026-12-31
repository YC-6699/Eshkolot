// The PDF viewer: everything a good PDF program shows — layouts, sizes, turning, the side panel (pages and the
// document's own table of contents), its links, find (the engine finds the pages), the hand and the area picture,
// page colours, the document's details and the keys. Every test runs twice: with the engine drawing the pages
// (PDFium, as the program does) and with pdf.js (what the program falls back to when the engine cannot).
import { test, expect } from '@playwright/test';
import { mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { textPdf, scanPdf } from './fixtures.mjs';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';
test.describe.configure({ mode: 'serial' });

const WORDS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
function makeDoc() {
  const dir = mkdtempSync(join(tmpdir(), 'ok-pdfv-'));
  // a long document, for the order in which pages are drawn
  writeFileSync(join(dir, 'מסמך ארוך.pdf'), textPdf(Array.from({ length: 300 }, (_, i) => `Long page ${i + 1}`)));
  // page 1 has a link to page 5; the table of contents points at pages 1, 3 and 6
  writeFileSync(join(dir, 'מסמך לבדיקה.pdf'), textPdf(WORDS.map((w, i) => `${w} page ${i + 1}`), { outline: [['Opening', 0], ['Middle', 2], ['Closing', 5]], links: [[0, 4]] }));
  // a scan: a page packed as JBIG2 and a page packed as JPEG 2000
  writeFileSync(join(dir, 'סריקה.pdf'), scanPdf());
  return dir;
}

async function openDoc(page, mode, name = 'מסמך לבדיקה', pages = 6) {
  const dir = makeDoc();
  const answers = [lib.lib, dir];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(mode => { localStorage.setItem('ok-desk-places2', 'true'); if (mode === 'pdfjs') localStorage.setItem('ok-desk-pdfjs', '1'); }, mode);
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click(); await page.locator('#fxAdd').click();
  // a folder is in the list a moment after its click (the engine is asked about it first): the library is opened only
  // with both there. Opened a moment sooner, it was opened without the second one, and nothing added it later — so
  // the wait below ran out on the build's machine, twice in Dec 2026 (the error said: two folders, one of them a root)
  await page.waitForFunction(() => FX.dirs.length === 2);
  await page.locator('#fxGo').click();
  // (if this wait runs out, the error says how far the library came)
  await page.waitForFunction(name => LIB.ready && LIB.files.some(x => x.path.includes(name)), name, { timeout: 40_000 }).catch(async e => {
    const at = await page.evaluate(() => JSON.stringify({ ready: LIB.ready, files: LIB.files.length, roots: LIB.roots.map(r => r.name), dirs: FX.dirs.map(d => d.path),
      stat: document.querySelector('#libstat')?.textContent, welcome: !!document.querySelector('#welcome') })).catch(() => 'the page does not answer');
    throw new Error(`${e.message}\nthe library when the wait ran out: ${at}`);
  });
  await page.evaluate(name => { const f = LIB.files.find(x => x.path.includes(name)); go({ p: f.path }); }, name);
  await page.waitForFunction(n => (PDFV.nat || PDFV.doc) && PDFV.n === n && document.querySelector('.pdfp canvas'), pages, { timeout: 30_000 });
  // drawn by the one the test is about
  expect(await page.evaluate(() => PDFV.nat ? 'engine' : 'pdfjs')).toBe(mode);
}
// the folders added here also go into the files search's settings, which the engine keeps for every test after
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); }).catch(() => {});
});
const cur = page => page.evaluate(() => PDFV.cur);
const zoomTo = async (page, z) => { if (['fit', 'page', 'actual'].includes(z)) await page.locator('#pZ-' + z).click(); else { await page.locator('#pZoom').click(); await page.keyboard.type(String(z)); await page.keyboard.press('Enter'); } };
const box = (page, n) => page.evaluate(n => { const r = PDFV.pages[n - 1].getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y), shown: r.width > 0 }; }, n);

for (const mode of ['engine', 'pdfjs']) {
test(mode + ': ' + 'moving in the document, and its sizes: percent of the real size, fit width, whole page, Ctrl+wheel', async ({ page }) => {
  await openDoc(page, mode);
  await expect(page.locator('#bar.pdfbar')).toBeVisible();
  // pages
  await page.locator('#pNext').click(); expect(await cur(page)).toBe(2);
  await page.locator('#pLast').click(); await expect.poll(() => cur(page)).toBe(6);
  await page.locator('#pFirst').click(); await expect.poll(() => cur(page)).toBe(1);
  await page.locator('#pdfPg').fill('4'); await page.locator('#pdfPg').press('Enter');
  await expect.poll(() => cur(page)).toBe(4);
  await page.keyboard.press('Home'); await expect.poll(() => cur(page)).toBe(1);
  await page.keyboard.press('End'); await expect.poll(() => cur(page)).toBe(6);
  // 100% = the printed size: a page of 400 pt is 533 px
  await zoomTo(page, '100');
  expect((await box(page, 6)).w).toBe(533);
  await page.locator('#pZi').click(); expect((await box(page, 6)).w).toBe(Math.round(400 * 96 / 72 * 1.25));
  await page.locator('#pZo').click(); await page.locator('#pZo').click(); expect((await box(page, 6)).w).toBe(Math.round(400 * 96 / 72 * 0.85));
  // the box shows the size; the three size buttons, the chosen one pressed
  await expect(page.locator('#pZoom')).toHaveValue('85');
  await zoomTo(page, 'actual'); await expect(page.locator('#pZ-actual')).toHaveClass(/\bon\b/); expect((await box(page, 6)).w).toBe(533);
  await zoomTo(page, 'page'); await expect(page.locator('#pZ-page')).toHaveClass(/\bon\b/); await expect(page.locator('#pZ-actual')).not.toHaveClass(/\bon\b/);
  await zoomTo(page, 'fit'); await expect(page.locator('#pZ-fit')).toHaveClass(/\bon\b/);
  expect(await page.evaluate(() => S.pdfZoom)).toBe('fit');
  expect(+(await page.locator('#pZoom').inputValue())).toBe(await page.evaluate(() => pdfPct()));
  // a typed size: a click takes the whole number, Esc goes back
  await zoomTo(page, '150'); expect((await box(page, 6)).w).toBe(Math.round(400 * 96 / 72 * 1.5));
  await page.locator('#pZoom').click(); await page.keyboard.type('300'); await page.keyboard.press('Escape');
  await expect(page.locator('#pZoom')).toHaveValue('150');
  // one notch of the wheel with Ctrl (100 at once, or 3 lines): a gentle step, about a tenth
  await page.keyboard.press('Control+1');
  { const at = await box(page, 6); await page.mouse.move(at.x + 100, Math.max(200, at.y + 100)); }
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect.poll(() => page.evaluate(() => pdfPct())).toBeGreaterThan(100);
  expect(await page.evaluate(() => pdfPct())).toBeLessThanOrEqual(115);
  // a touchpad's pinch: many small steps, followed smoothly
  await page.keyboard.down('Control'); for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 4); await page.keyboard.up('Control');
  await expect.poll(() => page.evaluate(() => pdfPct())).toBeLessThan(108);
  // zoomed in around a point left of the middle and out again: the point stays under the mouse, and the bar never
  // moves sideways, not even for the frame before the scroll event (the owner's report: it jumped while zooming out)
  {
    await page.evaluate(() => pdfSetZoom(100));
    const r = await page.locator('#main').boundingBox(), p = { x: r.x + r.width * 0.3, y: r.y + r.height * 0.5 };
    const res = await page.evaluate(p => {
      const m = $('#main'), off = () => Math.round($('#bar').getBoundingClientRect().left - m.getBoundingClientRect().left), shifts = [];
      const pt = () => { const el = PDFV.pages[PDFV.cur - 1].getBoundingClientRect(); return (p.x - el.left) / el.width; };
      const f0 = pt();
      for (const z of [200, 400, 300, 200, 150, 110, 100]) { pdfSetZoom(z, p); shifts.push(off()); }
      return { shifts, f0, f1: pt() };
    }, p);
    expect(res.shifts).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(Math.abs(res.f1 - res.f0)).toBeLessThan(0.02);
  }
  // whole page: the page's height fits the window; fit width: wider than that
  await page.keyboard.press('Control+0');
  const main = await page.evaluate(() => ({ h: $('#main').clientHeight, w: $('#main').clientWidth }));
  const pg = await box(page, 6); expect(pg.h).toBeLessThanOrEqual(main.h);
  await page.keyboard.press('Control+2');
  expect((await box(page, 6)).w).toBeGreaterThan(pg.w);
  expect(await page.evaluate(() => S.pdfZoom)).toBe('fit');
  // Ctrl + the wheel: smooth, around the mouse; then drawn again sharp at the new size
  await page.keyboard.press('Control+1');
  const before = (await box(page, 6)).w;
  const at = await box(page, 6);
  await page.mouse.move(at.x + 100, Math.max(200, at.y + 100));
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.mouse.wheel(0, -100); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect.poll(async () => (await box(page, 6)).w).toBeGreaterThan(before);
  await page.waitForFunction(() => { const r = PDFV.rendered.get(PDFV.cur); return r && r.scale === PDFV.scale && !r.busy; });
  // the picture is as sharp as the screen: its pixels follow the page's size
  const sharp = await page.evaluate(() => { const c = PDFV.pages[PDFV.cur - 1].querySelector('canvas'); return c.width / PDFV.pages[PDFV.cur - 1].clientWidth; });
  expect(sharp).toBeGreaterThan(0.95);
});

test(mode + ': ' + 'F11 is the full screen of the pages, and the way back', async ({ page }) => {
  await openDoc(page, mode);
  const full = () => page.evaluate(() => document.fullscreenElement ? document.fullscreenElement.id : '');
  await page.keyboard.press('F11');
  await expect.poll(full).toBe('main');
  await page.keyboard.press('F11');
  await expect.poll(full).toBe('');
});

test(mode + ': ' + 'page display: one page or two (right to left, the cover alone, gaps — shown only with two pages); the page box', async ({ page }) => {
  await openDoc(page, mode);
  const lay = id => page.locator('#pLay-' + id);
  const shown = async () => { const out = []; for (let n = 1; n <= 6; n++) if ((await box(page, n)).shown) out.push(n); return out; };
  // one button: one page or two; the three that belong to two pages are hidden until then
  await expect(lay('two')).not.toHaveClass(/\bon\b/);
  for (const id of ['cover', 'ltr', 'gaps']) await expect(lay(id)).toBeHidden();
  await expect(page.locator('#pLay-page, #pLay-cont')).toHaveCount(0);
  // the page box: the number to type on the left, the count on the right; a click takes the whole number
  { const i = await page.locator('#pdfPg').boundingBox(), n = await page.locator('.pdfpgn').boundingBox(); expect(i.x).toBeLessThan(n.x); }
  await page.locator('#pdfPg').click(); await page.keyboard.type('3'); await page.keyboard.press('Enter');
  await expect.poll(() => cur(page)).toBe(3);
  // two pages: side by side, the first on the right (a Hebrew book), and the three buttons slide in
  await lay('two').click();
  await expect(lay('two')).toHaveClass(/\bon\b/);
  for (const id of ['cover', 'ltr', 'gaps']) await expect(lay(id)).toBeVisible();
  await expect(lay('ltr')).not.toHaveClass(/\bon\b/);
  const [a, b] = [await box(page, 3), await box(page, 4)];
  expect(a.y).toBe(b.y); expect(a.x).toBeGreaterThan(b.x);
  await page.locator('#pNext').click(); await expect.poll(() => cur(page)).toBe(5);
  await page.locator('#pPrev').click(); await expect.poll(() => cur(page)).toBe(3);
  // the cover alone: 1 | 2 3 | 4 5 | 6
  await lay('cover').click();
  expect(await page.evaluate(() => [...document.querySelectorAll('.pdfrow')].map(r => r.children.length))).toEqual([1, 2, 2, 1]);
  // the cover alone has the size of one page of a pair, not the whole width
  expect(await page.evaluate(() => PDFV.pages[0].style.width === PDFV.pages[1].style.width)).toBe(true);
  await page.locator('#pFirst').click(); await zoomTo(page, 'fit');
  { const [c1, c2, c3] = [await box(page, 1), await box(page, 2), await box(page, 3)]; expect(c1.w).toBe(c2.w); expect(c2.y).toBe(c3.y); }
  await lay('cover').click();
  expect(await page.locator('.pdfrow').count()).toBe(3);
  // left to right: the button reverses the Hebrew order
  await lay('ltr').click(); await expect(lay('ltr')).toHaveClass(/\bon\b/);
  const [a2, b2] = [await box(page, 1), await box(page, 2)];
  expect(a2.y).toBe(b2.y); expect(a2.x).toBeLessThan(b2.x);
  await lay('ltr').click();
  // no gaps: the two pages touch
  await lay('gaps').click();
  const [a3, b3] = [await box(page, 1), await box(page, 2)];
  expect(Math.abs(b3.x + b3.w - a3.x)).toBeLessThanOrEqual(1);
  await lay('gaps').click();
  // the menu ⋯ has nothing the bar shows (the owner's rule)
  await page.locator('#pViewMenu').click();
  await expect(page.locator('#pdfMenu [data-pm="r:90"]')).toBeVisible();
  await expect(page.locator('#pdfMenu [data-pm^="l:"], #pdfMenu [data-pm^="z:"], #pdfMenu [data-pm^="s:"]')).toHaveCount(0);
  // full screen: only in the menu (the owner's choice), and the page display beside the side panel's button
  await expect(page.locator('#pdfMenu [data-pm="full"]')).toBeVisible();
  await expect(page.locator('#pFull')).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector('#pSide').parentNode.nextElementSibling.classList.contains('pdflay'))).toBe(true);
  await page.locator('#pViewMenu').click();
  // a narrow window: the bar stays one row, and the buttons it folds away come into the menu, the three only with two pages
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(lay('two')).toBeHidden();
  expect(await page.evaluate(() => { const b = document.querySelector('#bar'); return b.scrollWidth <= b.clientWidth + 1; })).toBe(true);
  await page.locator('#pViewMenu').click();
  await expect(page.locator('#pdfMenu [data-pm="l:cover"]')).toBeVisible();
  await page.locator('#pdfMenu [data-pm="l:two"]').click();
  expect(await page.locator('.pdfrow').count()).toBe(0);
  await page.locator('#pViewMenu').click();
  await expect(page.locator('#pdfMenu [data-pm="l:two"]')).toBeVisible();
  await expect(page.locator('#pdfMenu [data-pm="l:cover"]')).toHaveCount(0);
  await page.locator('#pViewMenu').click();
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect(lay('two')).toBeVisible();
  for (const id of ['cover', 'ltr', 'gaps']) await expect(lay(id)).toBeHidden();
  // kept for next time; an older choice (layout, or the whole-page mode that was removed) becomes the new ones
  expect(await page.evaluate(() => { const o = S.pdfv; return [o.two, o.cover, o.rtl, o.gaps]; })).toEqual([false, false, true, true]);
  expect(await page.evaluate(() => { S.pdfv = { layout: 'twoCover' }; const o = pdfOpt(); return [o.two, o.cover, 'layout' in o]; })).toEqual([true, true, false]);
  expect(await page.evaluate(() => { S.pdfv = { layout: 'single', paged: true }; const o = pdfOpt(); return [o.two, 'paged' in o]; })).toEqual([false, false]);
});

test(mode + ': ' + 'zoomed wider than the window: our sideways scroll bar sits above the bar, which never moves', async ({ page }) => {
  await openDoc(page, mode);
  const bar = () => page.evaluate(() => { const r = document.querySelector('#bar').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; });
  await expect(page.locator('#pdfHs')).toBeHidden();
  const before = await bar();
  await zoomTo(page, '400');
  await expect(page.locator('#pdfHs')).toBeVisible();
  const hs = await page.locator('#pdfHs').boundingBox(), b = await page.locator('#bar').boundingBox();
  expect(hs.y + hs.height).toBeLessThanOrEqual(b.y + 1);
  expect(await bar()).toEqual(before);
  // scrolled sideways (by our bar, or Shift and the wheel): the pages move, the bar does not
  await page.evaluate(() => { const hs = document.querySelector('#pdfHs'); hs.scrollLeft = -200; hs.dispatchEvent(new Event('scroll')); });
  await expect.poll(() => page.evaluate(() => document.querySelector('#main').scrollLeft)).toBe(-200);
  expect(await bar()).toEqual(before);
  await page.mouse.move(600, 400); await page.keyboard.down('Shift'); await page.mouse.wheel(0, 100); await page.keyboard.up('Shift');
  await expect.poll(() => page.evaluate(() => document.querySelector('#main').scrollLeft)).toBe(-100);
  await expect.poll(bar).toEqual(before);
  await expect.poll(() => page.evaluate(() => document.querySelector('#pdfHs').scrollLeft)).toBe(-100);
  // the bar above the pages: the scroll bar stays at the bottom of the window all the same, and keeps working
  await page.evaluate(() => { S.pdfBar = 'top'; save(); pdfBarPlace(); });
  await expect(page.locator('#pdfHs')).toBeVisible();
  { const hs2 = await page.locator('#pdfHs').boundingBox(), m = await page.locator('#main').boundingBox(), b2 = await page.locator('#bar').boundingBox();
    expect(Math.abs(hs2.y + hs2.height - (m.y + m.height))).toBeLessThanOrEqual(2); expect(b2.y).toBeLessThan(m.y + 5); }
  await page.evaluate(() => { const hs = document.querySelector('#pdfHs'); hs.scrollLeft = -150; hs.dispatchEvent(new Event('scroll')); });
  await expect.poll(() => page.evaluate(() => document.querySelector('#main').scrollLeft)).toBe(-150);
  { const hs3 = await page.locator('#pdfHs').boundingBox(), m = await page.locator('#main').boundingBox(); expect(Math.abs(hs3.x - m.x)).toBeLessThanOrEqual(2); }
  await page.evaluate(() => { delete S.pdfBar; save(); pdfBarPlace(); });
  await zoomTo(page, 'fit');
  await expect(page.locator('#pdfHs')).toBeHidden();
});

test(mode + ': ' + 'ייצוא PDF: the very pages, all or some, copied into a new file with their table of contents', async ({ page }) => {
  await openDoc(page, mode);
  const dir = mkdtempSync(join(tmpdir(), 'ok-pdfx-')), out = join(dir, 'part.pdf'), all = join(dir, 'all.pdf');
  const answers = [out, all];
  page.removeAllListeners('dialog');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.locator('#nvTools #pMore').click();
  await page.locator('#pExp').click();
  await page.locator('#bmSub [data-bx="pdf"]').click();
  await page.locator('#pxFrom').fill('2'); await page.locator('#pxTo').fill('4');
  await page.locator('#pxGo').click();
  await expect.poll(() => page.evaluate(() => PDFV.lastExport && PDFV.lastExport.pages)).toBe(3);
  await expect(page.locator('#pxGo')).toBeHidden();
  expect(readFileSync(out).subarray(0, 5).toString()).toBe('%PDF-');
  // of the table of contents (pages 1, 3, 6) only what points inside 2-4 stays, now at the file's second page
  expect(await page.evaluate(p => DESK.call('pdf_outline', { path: p }), out)).toEqual([expect.objectContaining({ t: 'Middle', p: 1 })]);
  expect(await page.evaluate(p => DESK.call('pdf_open', { path: p }).then(r => r.pages), out)).toBe(3);
  // all of it: the file itself
  await page.locator('#nvTools #pMore').click();
  await page.locator('#pExp').click();
  await page.locator('#bmSub [data-bx="pdf"]').click();
  await page.locator('#pxGo').click();
  await expect.poll(() => { try { return statSync(all).size; } catch { return 0; } }).toBeGreaterThan(0);
  const src = await page.evaluate(() => PDFV.nat ? PDFV.nat.path : null);
  if (src) expect(statSync(all).size).toBe(statSync(src).size);
});

test(mode + ': ' + 'a bookmark from the right click on a page: it keeps the page, and leads back to it', async ({ page }) => {
  await openDoc(page, mode);
  await page.evaluate(() => { CACHE.delete(ST.bookId); S.bookmarks = []; });   // the pages alone: the book's text was not read
  await page.evaluate(() => pdfGoPage(3));
  await expect(page.locator('#pdfPg')).toHaveValue('3');
  const at = await page.locator('#main').boundingBox();   // (a click on the document itself would scroll it to its top)
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2, { button: 'right' });
  await page.locator('#ctx.ctx2 button').filter({ hasText: 'הוספת סימניה' }).click();
  await expect(page.locator('#toast')).toContainText('נוספה סימניה');
  expect(await page.evaluate(() => S.bookmarks.map(x => [x.label, x.params.pg]))).toEqual([['עמוד 3', 3]]);
  await page.evaluate(() => pdfGoPage(1));
  await expect(page.locator('#pdfPg')).toHaveValue('1');
  await page.evaluate(() => openBook(S.bookmarks[0].params));
  await expect(page.locator('#pdfPg')).toHaveValue('3');
});

test(mode + ': ' + 'printing straight from the program: the book\'s menu ⋯, the pages chosen, drawn sharp for the printer', async ({ page }) => {
  await openDoc(page, mode);
  await expect(page.locator('#pExt')).toHaveCount(0);
  await page.locator('#pdfPg').fill('2'); await page.locator('#pdfPg').press('Enter');
  await page.locator('#nvTools #pMore').click();
  // the menu: the search, and ONE item ייצוא whose arrow opens the ways out (no other program, no folder)
  await expect(page.locator('#pdfMenu [data-pm="find"]')).toBeVisible();
  await expect(page.locator('#pdfMenu [data-pm="tab"], #pdfMenu [data-pm="ext"], #pdfMenu [data-pm="reveal"], #pdfMenu [data-pm="print"]')).toHaveCount(0);
  await page.locator('#pExp').hover();
  await expect(page.locator('#bmSub [data-bx]')).toHaveCount(3);
  await page.locator('#bmSub [data-bx="print"]').click();
  await expect(page.locator('#pdfMenu, #bmSub')).toHaveCount(0);
  await page.locator('#prWhich').selectOption('cur');
  await page.locator('#prGo').click();
  await expect.poll(() => page.evaluate(() => PDFV.lastPrint && PDFV.lastPrint.pages)).toBe(1);
  expect(await page.evaluate(() => PDFV.lastPrint.from)).toBe(2);
  // the sheets are as sharp as a printer needs (200 dpi): a page of 400 pt is about 1111 pixels wide
  const w = await page.evaluate(() => PDFV.lastPrint.w);
  expect(Math.abs(w - 400 / 72 * 200)).toBeLessThan(3);
  // Ctrl+P: pages written as a list; the preview counts them and the sheets, and shows the sheet's pages
  await page.keyboard.press('Control+KeyP');
  await page.locator('#prWhich').selectOption('rng');
  await page.locator('#prRange').fill('3-5, 1');
  await expect(page.locator('#prSum')).toContainText('4 עמודים · 4 דפים');
  await expect(page.locator('#prSheet img')).toHaveCount(1);
  // under עוד: two pages a sheet, and only the odd ones
  await page.locator('#prMore summary').click();
  await page.locator('#prR-per').selectOption('2');
  await expect(page.locator('#prSum')).toContainText('4 עמודים · 2 דפים');
  await expect(page.locator('#prSheet img')).toHaveCount(2);
  await page.locator('#prR-parity').selectOption('odd');
  await expect(page.locator('#prSum')).toContainText('3 עמודים · 2 דפים');
  // a page that is not in the book: nothing to print, said at once
  await page.locator('#prRange').fill('3-5, 99');
  await expect(page.locator('#prGo')).toBeDisabled();
  await page.locator('#prRange').fill('3-5');
  await page.locator('#prGo').click();
  await expect.poll(() => page.evaluate(() => PDFV.lastPrint && PDFV.lastPrint.from)).toBe(3);
  expect(await page.evaluate(() => [PDFV.lastPrint.to, PDFV.lastPrint.pages, PDFV.lastPrint.sheets])).toEqual([5, 2, 1]);
  // the choices are kept for next time
  expect(await page.evaluate(() => [S.pdfPrint.per, S.pdfPrint.parity])).toEqual([2, 'odd']);
  expect(await page.evaluate(() => pdfParsePages('2-4, 6, 4, 9-8', 10).list)).toEqual([2, 3, 4, 6, 9, 8]);
});

test(mode + ': ' + 'a tab keeps its page and its place in the page: to another tab and back at once; the side panel slides at once', async ({ page }) => {
  await openDoc(page, mode, 'מסמך ארוך', 300);
  await page.evaluate(() => { pdfGoPage(120); document.querySelector('#main').scrollTop += 150; });
  await page.waitForTimeout(100);
  const at = await page.evaluate(() => ({ cur: PDFV.cur, top: document.querySelector('#main').scrollTop }));
  // straight away (before the 800 ms after which the history is written): the tab already has its page
  await page.evaluate(() => openInNewTab({}));
  await page.waitForTimeout(400);
  expect(+await page.evaluate(() => S.tabs[0].params.pg)).toBe(at.cur); // a number, or the same as text when the tab's place was read back from the address
  await page.locator('#tabs .tab[data-t="0"]').click();
  await page.waitForFunction(n => document.querySelector('.pdfp canvas') && PDFV.cur === n, at.cur);
  expect(Math.abs(await page.evaluate(() => document.querySelector('#main').scrollTop) - at.top)).toBeLessThan(3);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => S.tabs[1].params.p)).toBeFalsy(); // the other tab was not given this one's place
  // the side panel: the click moves it in the same moment, sliding, and the pages take their size at once
  // (moves the compositor draws: the slide runs whole even while the page lays out a long book)
  await page.locator('#pSide').click();
  expect(await page.evaluate(() => { const s = document.querySelector('.pdfside'); return !s.hidden && s.getAnimations().length === 1 && document.querySelector('#pdfv').getAnimations().length === 1; })).toBe(true);
  await page.waitForFunction(() => !PDFV.sideRun);
  // a page wider than the window passes beside the panel, its start (the right edge) in reach, never under the panel
  await page.evaluate(() => pdfSetZoom(400)); await page.waitForTimeout(300);
  expect(await page.evaluate(() => { const s = document.querySelector('.pdfside').getBoundingClientRect(), p = PDFV.pages[PDFV.cur - 1].getBoundingClientRect(); return p.right <= s.left + 1; })).toBe(true);
  expect(await page.evaluate(() => { const m = document.querySelector('#main'); m.scrollLeft = -(m.scrollWidth - m.clientWidth); const s = document.querySelector('.pdfside').getBoundingClientRect(), r = m.getBoundingClientRect(); return s.right <= r.right && s.left > r.left; })).toBe(true);
  await page.evaluate(() => { document.querySelector('#main').scrollLeft = 0; pdfSetZoom('fit'); });
  await page.locator('#pSide').click();
  expect(await page.evaluate(() => document.querySelector('.pdfside').classList.contains('out') && document.querySelector('.pdfside').getAnimations().length === 1)).toBe(true);
  await page.waitForFunction(() => document.querySelector('.pdfside').hidden && !document.querySelector('.pdfside').classList.contains('out'));
  // a Ctrl + wheel that the viewer does not use (a touchpad's pinch elsewhere) never zooms the program
  expect(await page.evaluate(() => { const e = new WheelEvent('wheel', { deltaY: -3, ctrlKey: true, bubbles: true, cancelable: true }); document.querySelector('#tabs').dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
  // nor do Ctrl + = / − / 0 (the window lets them zoom unless the page cancels them, as its pinch must be on)
  expect(await page.evaluate(() => ['Equal', 'Minus', 'Digit0'].map(code => { const e = new KeyboardEvent('keydown', { code, key: code, ctrlKey: true, bubbles: true, cancelable: true }); document.querySelector('#tabs').dispatchEvent(e); return e.defaultPrevented; }))).toEqual([true, true, true]);
});
test(mode + ': ' + 'each tab has its own size of the pages: a zoom in one tab never changes another', async ({ page }) => {
  await openDoc(page, mode, 'מסמך ארוך', 300);
  const pct = () => page.evaluate(() => Math.round(pdfPct()));
  // a tab is drawn anew when it is shown: the pages of the tab before stay on the screen for a moment, so they are
  // marked first, and "shown" is a page drawn in a view made after the mark
  const leave = () => page.evaluate(() => { const v = document.querySelector('#pdfv'); if (v) v.dataset.old = '1'; });
  const shown = n => page.waitForFunction(n => S.tabIdx === n && !!document.querySelector('#pdfv:not([data-old]) .pdfp canvas'), n);
  const toTab = async n => { await leave(); await page.locator(`#tabs .tab[data-t="${n}"]`).click(); await shown(n); };
  await page.evaluate(() => pdfSetZoom(150));
  expect(await pct()).toBe(150);
  // the same book in a second tab: it starts at the size chosen last, and from then on its size is its own
  await leave();
  await page.evaluate(() => openInNewTab({ p: S.tabs[0].params.p, pg: 40 }));
  await shown(1);
  expect(await pct()).toBe(150);
  await page.evaluate(() => pdfSetZoom(80));
  expect(await pct()).toBe(80);
  await toTab(0);
  expect(await pct()).toBe(150);
  await expect(page.locator('#pZoom')).toHaveValue('150');
  // Ctrl + the wheel in the first tab, and the second still has its own
  { const r = await page.locator('#main').boundingBox(); await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); }
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect.poll(pct).toBeGreaterThan(150);
  const first = await page.evaluate(() => S.tabs[0].pz);
  expect(first).toBeGreaterThan(150);
  await toTab(1);
  expect(await pct()).toBe(80);
  // fit width in the second tab; the first keeps its percent, also after its place is written again (syncTab)
  await page.evaluate(() => pdfSetZoom('fit'));
  await toTab(0);
  await page.evaluate(() => pdfGoPage(60)); await page.waitForTimeout(1000);
  expect(await pct()).toBe(Math.round(first));
  expect(await page.evaluate(() => [S.tabs[0].pz, S.tabs[1].pz])).toEqual([first, 'fit']);
  // and a tab read again from the saved settings (the program opened again) still has its own
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ohalei-kedem')).tabs.map(t => t.pz))).toEqual([first, 'fit']);
  // a copy of a tab (its right click) begins at that tab's size, not at the size chosen last (fit width, in the other tab)
  await leave();
  await page.locator('#tabs .tab[data-t="0"]').click({ button: 'right' });
  await page.locator('#ctx.ctx2 button').filter({ hasText: 'שכפול הלשונית' }).click();
  await shown(2);
  expect(await pct()).toBe(Math.round(first));
  expect(await page.evaluate(() => S.tabs.map(t => t.pz))).toEqual([first, 'fit', first]);
  // the split view: the side beside the tab is a tab too, and its size is its own
  await page.evaluate(() => splitJoin(1));
  const pane = page.frameLocator('#splitFrame');
  await expect(pane.locator('.pdfp canvas').first()).toBeVisible({ timeout: 20_000 });
  const side = page.frame({ url: /split=1/ });
  await side.waitForFunction(() => PDFV.pages.length > 0 && !!S.tabs[0].pz);
  await side.evaluate(() => pdfSetZoom(60));
  await expect.poll(() => page.evaluate(() => { const t = S.tabs[S.tabIdx]; return t.split && t.split.pz; })).toBe(60);
  expect(await page.evaluate(() => [S.tabs[S.tabIdx].pz, Math.round(pdfPct())])).toEqual([first, Math.round(first)]);
  await page.waitForFunction(() => PDFV.pages.length > 0 && !!document.querySelector('#pdfv .pdfp canvas'));
  await page.evaluate(() => pdfSetZoom(120));
  await page.waitForTimeout(600);
  expect(await side.evaluate(() => [S.tabs[0].pz, Math.round(pdfPct())])).toEqual([60, 60]);
});
test(mode + ': ' + 'each tab has its own page display: two pages in one tab leave the others as they were', async ({ page }) => {
  await openDoc(page, mode, 'מסמך ארוך', 300);
  const lay = () => page.evaluate(() => [document.querySelectorAll('#pdfv .pdfrow').length > 0, document.querySelector('#pLay-two').classList.contains('on')]);
  const shown = i => page.waitForFunction(k => S.tabIdx === k && PDFV.pages.length > 0 && !!document.querySelector('#pdfv .pdfp canvas'), i);
  const leave = () => page.evaluate(() => { document.querySelectorAll('#pdfv .pdfp canvas').forEach(c => c.remove()); });
  const toTab = async i => { await leave(); await page.locator(`#tabs .tab[data-t="${i}"]`).click(); await shown(i); };
  await expect.poll(lay).toEqual([false, false]);
  await leave();
  await page.evaluate(() => openInNewTab({ p: S.tabs[0].params.p, pg: 40 }));
  await shown(1);
  await page.locator('#pLay-two').click();
  await expect.poll(lay).toEqual([true, true]);
  await page.locator('#pLay-cover').click();
  await toTab(0);
  await expect.poll(lay).toEqual([false, false]);
  await toTab(1);
  await expect.poll(lay).toEqual([true, true]);
  expect(await page.evaluate(() => S.tabs.map(t => [t.pl.two, t.pl.cover]))).toEqual([[false, false], [true, true]]);
  // back to one page there, while a copy of the tab made before keeps two
  await leave();
  await page.locator('#tabs .tab[data-t="1"]').click({ button: 'right' });
  await page.locator('#ctx.ctx2 button').filter({ hasText: 'שכפול הלשונית' }).click();
  await shown(2);
  await expect.poll(lay).toEqual([true, true]);
  await toTab(1);
  await page.locator('#pLay-two').click();
  await toTab(2);
  await expect.poll(lay).toEqual([true, true]);
  // and it is kept with the tab when the program is opened again
  await page.evaluate(() => save());
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ohalei-kedem')).tabs.map(t => t.pl.two))).toEqual([false, false, true]);
});
test(mode + ': ' + 'a book keeps its own size: closed and opened again, it opens at the size it had', async ({ page }) => {
  await openDoc(page, mode, 'מסמך ארוך', 300);
  const pct = () => page.evaluate(() => Math.round(pdfPct()));
  const path = await page.evaluate(() => S.tabs[S.tabIdx].params.p);
  const leave = () => page.evaluate(() => { const v = document.querySelector('#pdfv'); if (v) v.dataset.old = '1'; });
  const shown = () => page.waitForFunction(() => !!document.querySelector('#pdfv:not([data-old]) .pdfp canvas'));
  await page.evaluate(() => pdfSetZoom(130));
  expect(await page.evaluate(p => S.pdfBookZ[p], path)).toBe(130);
  // its tab is closed, and another size is the one chosen last (as after a zoom in another book)
  await page.evaluate(() => { openInNewTab({}); tabClose(0); });
  await page.waitForFunction(() => S.tabs.length === 1 && !document.querySelector('#pdfv'));
  await page.evaluate(() => { S.pdfZoom = 'fit'; save(); });
  await page.evaluate(p => go({ p }), path);
  await shown();
  expect(await pct()).toBe(130);
  await expect(page.locator('#pZoom')).toHaveValue('130');
  // a tab that comes from another book takes this book's size, not the one it had there
  await leave();
  await page.evaluate(p => { openInNewTab({}); const t = S.tabs[S.tabIdx]; t.pz = 70; t.pzb = 'another book'; go({ p }); }, path);
  await shown();
  expect(await pct()).toBe(130);
  // and a book with no size of its own yet opens at the size its tab had
  await leave();
  await page.evaluate(p => { delete S.pdfBookZ[p]; openInNewTab({}); const t = S.tabs[S.tabIdx]; t.pz = 70; t.pzb = 'another book'; go({ p }); }, path);
  await shown();
  expect(await pct()).toBe(70);
  // the saved settings hold it (the program opened again)
  await page.evaluate(() => pdfSetZoom(90));
  expect(await page.evaluate(p => JSON.parse(localStorage.getItem('ohalei-kedem')).pdfBookZ[p], path)).toBe(90);
});
test(mode + ': ' + 'turning the document, kept for that document; page colours', async ({ page }) => {
  await openDoc(page, mode);
  await expect(page.locator('#pRot')).toHaveCount(0); // (in the menu ⋯ only)
  await page.locator('#pViewMenu').click(); await page.locator('#pdfMenu [data-pm="r:90"]').click();
  await page.waitForFunction(() => { const t = PDFV.pages[PDFV.cur - 1].querySelector('.textLayer'); return t && t.getAttribute('data-main-rotation') === '90'; });
  expect(await page.evaluate(() => PDFV.rot)).toBe(90);
  const path = await page.evaluate(() => LIB.files[ST.bookId].path);
  expect(await page.evaluate(p => S.pdfRot[p], path)).toBe(90);
  // the text is still where its words are on the turned page: the selection layer is inside the page
  const inside = await page.evaluate(() => { const p = PDFV.pages[PDFV.cur - 1].getBoundingClientRect(); const s = PDFV.pages[PDFV.cur - 1].querySelector('.textLayer span:not(.markedContent)').getBoundingClientRect(); return s.left >= p.left - 1 && s.right <= p.right + 1 && s.top >= p.top - 1 && s.bottom <= p.bottom + 1 && s.height > s.width; });
  expect(inside).toBe(true);
  await page.keyboard.press('Control+Shift+Minus');
  await expect.poll(() => page.evaluate(() => PDFV.rot)).toBe(0);
  expect(await page.evaluate(p => S.pdfRot[p], path)).toBeUndefined();
  // colours
  await page.locator('#pViewMenu').click(); await page.locator('#pdfMenu [data-pm="c:dark"]').click();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.pdfp canvas')).filter)).toContain('invert');
  await page.locator('#pViewMenu').click(); await page.locator('#pdfMenu [data-pm="c:normal"]').click();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.pdfp canvas')).filter)).toBe('none');
});

test(mode + ': ' + 'the side panel: pages as pictures and the document\'s own table of contents; the document\'s links', async ({ page }) => {
  await openDoc(page, mode);
  await page.locator('#pSide').click();
  await expect(page.locator('.pdfside')).toBeVisible();
  await expect(page.locator('.pdfth')).toHaveCount(6);
  await page.waitForFunction(() => document.querySelectorAll('.pdfth canvas').length >= 3);
  await page.locator('.pdfth[data-n="4"]').click();
  await expect.poll(() => cur(page)).toBe(4);
  await expect(page.locator('.pdfth.on')).toHaveAttribute('data-n', '4');
  // the table of contents
  await page.locator('[data-side="outline"]').click();
  await expect(page.locator('.pdfol button')).toHaveText(['Opening', 'Middle', 'Closing']);
  await page.locator('.pdfol button', { hasText: 'Closing' }).click();
  await expect.poll(() => cur(page)).toBe(6);
  await page.locator('.pdfol button', { hasText: 'Middle' }).click();
  await expect.poll(() => cur(page)).toBe(3);
  // back to the pages, and the panel closed and opened again: the small pictures are there every time
  await page.locator('[data-side="thumbs"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.pdfth canvas').length >= 3);
  await page.locator('#pSide').click();
  await expect(page.locator('.pdfside')).toBeHidden();
  await page.locator('#pSide').click();
  await page.waitForFunction(() => document.querySelectorAll('.pdfth canvas').length >= 3);
  await page.locator('#pSide').click();
  await expect(page.locator('.pdfside')).toBeHidden();
  // the link on page 1 goes to page 5
  await page.locator('#pFirst').click();
  await page.waitForFunction(() => PDFV.pages[0].querySelector('.pdflink'));
  await page.locator('.pdfp[data-n="1"] .pdflink').click();
  await expect.poll(() => cur(page)).toBe(5);
});

test(mode + ': ' + 'find in the document: the engine finds the pages, Enter goes from one to the next, the words are marked', async ({ page }) => {
  await openDoc(page, mode);
  await page.keyboard.press('Control+f');
  await expect(page.locator('#pFind')).toBeFocused();
  await page.locator('#pFind').fill('Delta');
  await page.locator('#pFind').press('Enter');
  await expect(page.locator('#pFindN')).toHaveText('1 / 1 עמוד');
  await expect.poll(() => cur(page)).toBe(4);
  await expect(page.locator('.pdfp[data-n="4"] mark.pdfhit')).toHaveText('Delta');
  // a word on every page: Enter moves on, Shift+Enter back
  await page.locator('#pFind').fill('page');
  await page.locator('#pFind').press('Enter');
  await expect(page.locator('#pFindN')).toHaveText(/^\d \/ 6 עמודים$/);
  const p1 = await cur(page);
  await page.locator('#pFind').press('Enter');
  await expect.poll(() => cur(page)).toBe(p1 % 6 + 1);
  await page.locator('#pFind').press('Shift+Enter');
  await expect.poll(() => cur(page)).toBe(p1);
  // "מילה שלמה": a part of a word finds it, until only whole words are asked for
  await page.locator('#pFind').fill('Delt');
  await page.locator('#pFind').press('Enter');
  await expect(page.locator('#pFindN')).toHaveText('1 / 1 עמוד');
  await page.locator('#pFindWh').click();
  await expect(page.locator('#pFindN')).toHaveText('לא נמצא');
  await page.locator('#pFind').fill('Delta');
  await page.locator('#pFind').press('Enter');
  await expect(page.locator('#pFindN')).toHaveText('1 / 1 עמוד');
  await page.locator('#pFindWh').click();
  await expect(page.locator('#pFindWh')).toHaveAttribute('aria-pressed', 'false');
  // the box is its tab's own: another tab has none, and it comes back with its tab, its words in it
  await page.evaluate(() => openInNewTab({}));
  await expect(page.locator('#pFindBox')).toHaveCount(0);
  await expect(page.locator('#fbBar')).toHaveCount(0);
  await page.locator('#tabs .tab[data-t="0"]').click();
  await expect(page.locator('#pFindBox')).toBeVisible();
  await expect(page.locator('#pFind')).toHaveValue('Delta');
  await expect(page.locator('#pFindN')).toHaveText('1 עמוד');
  await page.locator('#pFind').fill('Zulu');
  await page.locator('#pFind').press('Enter');
  await expect(page.locator('#pFindN')).toHaveText('לא נמצא');
  await page.locator('#pFind').press('Escape');
  await expect(page.locator('mark.pdfhit')).toHaveCount(0);
});

test(mode + ': ' + 'the hand drags the page, the area picture is copied, the details of the document', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openDoc(page, mode);
  await zoomTo(page, '200');
  await page.locator('#pTool-hand').click();
  await expect(page.locator('#pdfv')).toHaveClass(/tool-hand/);
  const y0 = await page.evaluate(() => $('#main').scrollTop);
  const b = await box(page, 1);
  const sx = b.x + 200, sy = Math.max(250, b.y + 300);
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx, sy - 150, { steps: 5 }); await page.mouse.up();
  expect(await page.evaluate(() => $('#main').scrollTop)).toBeGreaterThan(y0 + 100);
  // the area picture
  await page.locator('#pViewMenu').click(); await page.locator('#pdfMenu [data-pm="t:snap"]').click(); // (the area picture is in the menu only)
  // a point on a page, away from the bar
  const { x, y } = await page.evaluate(() => { const m = $('#main').getBoundingClientRect(); for (let y = m.top + 160; y < m.bottom; y += 20) { const el = document.elementFromPoint(m.left + m.width / 2, y); if (el && el.closest('.pdfp') && !el.closest('.pdflink')) return { x: m.left + m.width / 2 - 60, y }; } return {}; });
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 120, y + 80, { steps: 4 }); await page.mouse.up();
  await expect(page.locator('#toast, .toast').first()).toContainText('צילום האזור הועתק');
  const types = await page.evaluate(async () => (await navigator.clipboard.read())[0].types);
  expect(types).toContain('image/png');
  await page.locator('#pTool-select').click();
  // the details
  await page.locator('#pViewMenu').click(); await page.locator('#pdfMenu [data-pm="props"]').click();
  await expect(page.locator('.pdfprops')).toContainText('מספר עמודים');
  await expect(page.locator('.pdfprops')).toContainText('14.1 × 14.1 ס"מ');
});

test(mode + ': ' + 'a scanned page is drawn whichever way it is packed: JBIG2 (black and white) and JPEG 2000', async ({ page }) => {
  await openDoc(page, mode, 'סריקה', 2);
  // how dark the page's picture is at a place in it (0 black … 255 white), read from what is on the screen
  const lum = (n, x, y) => page.evaluate(([n, x, y]) => {
    const cv = PDFV.pages[n - 1].querySelector('canvas'); if (!cv || !cv.width) return -1;
    const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
    const g = c.getContext('2d'); g.drawImage(cv, 0, 0);
    const d = g.getImageData(Math.floor(cv.width * x), Math.floor(cv.height * y), 1, 1).data;
    return Math.round((d[0] + d[1] + d[2]) / 3);
  }, [n, x, y]);
  for (const n of [1, 2]) {
    if (n === 2) { await page.locator('#pLast').click(); await expect.poll(() => cur(page)).toBe(2); }
    await expect.poll(() => lum(n, .25, .25), 'page ' + n + ': the dark quarter').toBeLessThan(90);
    expect(await lum(n, .75, .25), 'page ' + n + ': white beside it').toBeGreaterThan(200);
    expect(await lum(n, .75, .6), 'page ' + n + ': white under it').toBeGreaterThan(200);
    expect(await lum(n, .5, .95), 'page ' + n + ': the dark bar at the bottom').toBeLessThan(90);
  }
});

test(mode + ': ' + 'the bar: under the pages by default, above them by the setting; find opens with Ctrl+F and closes with Esc', async ({ page }) => {
  await openDoc(page, mode);
  const where = () => page.evaluate(() => { const b = $('#bar').getBoundingClientRect(), m = $('#main').getBoundingClientRect(); return { bottom: Math.abs(b.bottom - m.bottom) < 2, top: Math.abs(b.top - m.top) < 2 }; });
  expect(await where()).toEqual({ bottom: true, top: false });
  await expect(page.locator('#bar .title')).toHaveCount(0);
  await expect(page.locator('#pMark, #pTool-snap')).toHaveCount(0);
  await expect(page.locator('#pFindBox')).toBeHidden();
  await page.keyboard.press('Control+f');
  await expect(page.locator('#pFind')).toBeFocused();
  await page.locator('#pFind').press('Escape');
  await expect(page.locator('#pFindBox')).toBeHidden();
  // the setting moves it above the pages at once
  await page.evaluate(() => { S.pdfBar = 'top'; save(); pdfBarPlace(); });
  expect(await where()).toEqual({ bottom: false, top: true });
  await page.evaluate(() => { delete S.pdfBar; save(); pdfBarPlace(); });
  expect(await where()).toEqual({ bottom: true, top: false });
});
}

test('the book\'s menu ⋯ in the text view: only what the owner kept, and ייצוא with its arrow', async ({ page }) => {
  await openDoc(page, 'engine');
  await page.locator('#nvTools #pText').click();
  await expect(page.locator('#nvTools #bMore5')).toBeVisible({ timeout: 20_000 });
  await page.locator('#bMore5').click();
  for (const id of ['#bFind', '#bExp5']) await expect(page.locator('#barMore ' + id)).toBeVisible();
  // a new tab and a bookmark are in the right click, not here (the owner's decision)
  await expect(page.locator('#barMore .bt', { hasText: /לשונית חדשה|סימניה/ })).toHaveCount(0);
  for (const id of ['#bPrevBook', '#bNextBook', '#bToc', '#bZo5', '#bZi5', '#bPrint', '#bExport', '[data-mode="par"]']) await expect(page.locator('#barMore ' + id)).toBeHidden();
  await page.locator('#bExp5').hover();
  await expect(page.locator('#bmSub [data-bx]')).toHaveText([/ייצוא PDF/, /הדפסה/, /ייצוא לטקסט/]);
  // the sub-menu stands beside the menu, not over it
  const [it, sub] = [await page.locator('#bExp5').boundingBox(), await page.locator('#bmSub').boundingBox()];
  expect(sub.x + sub.width <= it.x + 4 || sub.x >= it.x + it.width - 4).toBe(true);
  await page.locator('#bmSub [data-bx="text"]').click();
  await expect(page.locator('#barMore')).not.toHaveClass(/\bopen\b/);
  for (const id of ['#exWord', '#exTxt', '#exRaw']) await expect(page.locator(id)).toBeVisible();
  await expect(page.locator('#ptitle')).toHaveText('ייצוא לטקסט');
});

test('the engine draws what is on the screen, not the pages scrolled past; pdf.js is not even loaded', async ({ page }) => {
  await openDoc(page, 'engine', 'מסמך ארוך', 300);
  // all the pages have their size from the start (so the scroll bar is true), and the text of the first is there
  expect(await page.evaluate(() => PDFV.sizes.length === 300 && PDFV.sizes.every(s => s.w === 400 && s.h === 400))).toBe(true);
  await expect(page.locator('.pdfp[data-n="1"] .textLayer span')).toHaveText('Long page 1');
  // a jump far into the book
  await page.evaluate(() => pdfGoPage(120));
  await page.waitForFunction(() => PDFV.pages[119].querySelector('canvas') && PDFV.q.run === 0);
  // heavy pages (every picture takes the engine 150 ms here), and the scroll bar dragged on through 130 pages in
  // under half a second: the engine is asked only for what is in front of the user at the moment it is free, so
  // nearly all the pages passed on the way are never drawn sharp (their small pictures, kept for the whole book
  // when nothing else waits, are not counted: they are asked for on purpose)
  await page.evaluate(async () => {
    const asked = window.__asked = []; const bin = DESK.callBin;
    DESK.callBin = async (cmd, a) => { if (a.w > pdfSmallW()) asked.push(a.page + 1); await new Promise(r => setTimeout(r, 150)); return bin(cmd, a); };
    const m = $('#main'); const from = m.scrollTop, to = pdfTop(PDFV.pages[249]);
    for (let i = 1; i <= 25; i++) { m.scrollTop = from + (to - from) * i / 25; await new Promise(r => setTimeout(r, 16)); }
  });
  await page.waitForFunction(() => PDFV.cur >= 249 && PDFV.pages[PDFV.cur - 1].querySelector('canvas') && PDFV.q.run === 0);
  await expect(page.locator('.pdfp[data-n="250"] .textLayer span')).toHaveText('Long page 250');
  const asked = await page.evaluate(() => window.__asked);
  expect(asked.filter(n => n > 125 && n < 240).length).toBeLessThan(12);
  // the first picture asked for after the drag ended is of a page on the screen, not of one passed on the way
  expect(asked.some(n => n >= 249 && n <= 251)).toBe(true);
  expect(await page.evaluate(() => !!PDFW.lib)).toBe(false);
});

test('at a great size the part on the screen is drawn again at the screen\'s full sharpness', async ({ page }) => {
  await openDoc(page, 'engine');
  await zoomTo(page, '800');
  // the whole page at 800% is more than one picture may hold: its own picture is less sharp than the screen
  await page.waitForFunction(() => { const r = PDFV.rendered.get(PDFV.cur); return r && r.scale === PDFV.scale && !r.busy; });
  const base = await page.evaluate(() => { const d = PDFV.pages[PDFV.cur - 1]; return d.querySelector('canvas:not(.pdfdet)').width / d.clientWidth; });
  expect(base).toBeLessThan(0.99);
  // ...and the part on the screen is there, a pixel for a pixel, covering all of the page that is seen
  await page.waitForFunction(() => PDFV.pages[PDFV.cur - 1].querySelector('canvas.pdfdet'));
  const det = () => page.evaluate(() => { const d = PDFV.pages[PDFV.cur - 1], c = d.querySelector('canvas.pdfdet'), r = c.getBoundingClientRect(), m = $('#main').getBoundingClientRect(), p = d.getBoundingClientRect();
    return { sharp: c.width / r.width, covers: r.left <= Math.max(m.left, p.left) + 1 && r.top <= Math.max(m.top, p.top) + 1 && r.right >= Math.min(m.right, p.right) - 1 && r.bottom >= Math.min(m.bottom, p.bottom) - 1, top: r.top - p.top }; });
  const d1 = await det();
  expect(d1.sharp).toBeGreaterThan(0.95); expect(d1.covers).toBe(true);
  // scrolled far inside the same page: a new sharp part comes for the new place
  await page.evaluate(() => { $('#main').scrollTop += 2500; });
  await page.waitForFunction(top => { const c = PDFV.pages[PDFV.cur - 1].querySelector('canvas.pdfdet'); return c && c.getBoundingClientRect().top - PDFV.pages[PDFV.cur - 1].getBoundingClientRect().top > top + 1000; }, d1.top);
  expect((await det()).covers).toBe(true);
  // back at an ordinary size the page's own picture is sharp and the extra part is gone
  await zoomTo(page, '100');
  await page.waitForFunction(() => { const r = PDFV.rendered.get(PDFV.cur); return r && r.scale === PDFV.scale && !r.busy && !PDFV.pages[PDFV.cur - 1].querySelector('canvas.pdfdet'); });
});
