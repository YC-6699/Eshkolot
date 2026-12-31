import { test, expect } from '@playwright/test';
import { readFileSync as readExp, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// what the window's own search code found, recorded before it was removed (the engine must find the same)
const EXP = JSON.parse(readExp(new URL('./expected/search.json', import.meta.url), 'utf8'));
// what the window's own "חיפוש בטקסט" found, recorded before it moved to the engine (grep.rs)
const EXP_TEXT = JSON.parse(readExp(new URL('./expected/text-search.json', import.meta.url), 'utf8'));
// the references the window linked in a book (REF_RE, resolveRefText), recorded before they moved to the engine (refs.rs)
const EXP_REFS = JSON.parse(readExp(new URL('./expected/refs.json', import.meta.url), 'utf8'));

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';

// in the browser the folder chooser is a prompt for a path
async function answerPrompts(page, answers) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
}
async function openLibrary(page, dirs) {
  const answers = [...dirs];
  await answerPrompts(page, answers);
  // a new installation (not an upgrade that brings the folders of the file search with it)
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  for (const _ of dirs) await page.locator('#fxAdd').click();
  await expect(page.locator('#fxDirs .lbitem')).toHaveCount(dirs.length);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}

test.describe.configure({ mode: 'serial' });

// Most test files leave their folder with the engine (it keeps the library's folders for the search in files), and the
// first window after them would open that library: this file begins from an engine with none, whatever ran before it.
test.beforeAll(async ({ request }) => {
  const st = await (await request.post('/api/settings', { data: {} })).json();
  st.roots = [];
  await request.post('/api/save_settings', { data: { settings: st } });
});

test('a new installation asks for the folders and has no folder of its own', async ({ page }) => {
  await page.goto(READER);
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#fxDirs .lbitem')).toHaveCount(0);
  await expect(page.locator('#fxGo')).toBeDisabled();
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/setup.png' });
  expect(await page.evaluate(() => LIB.roots.length)).toBe(0);
});

test('the chosen folders open as the library and are remembered', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  const titles = await page.evaluate(() => LIB.files.filter(f => f.supported).map(f => f.title).sort());
  expect(titles).toEqual(['בראשית', 'ספר נוסף', 'קונטרס הבדיקה']);
  // after a restart the library opens by itself
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 3);
  await expect(page.locator('#welcome')).toHaveCount(0);
  // and the file search got the same folders
  const roots = await page.evaluate(async () => (await DESK.call('settings', {})).roots.map(r => r.path));
  expect(roots.sort()).toEqual([lib.lib, lib.second].sort());
});

test('after an upgrade, the folders the file search already had become the library', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 3);
  expect(await page.evaluate(() => FX.dirs.map(h => h.path).sort())).toEqual([lib.lib, lib.second].sort());
});

test('a book opens and shows its text', async ({ page }) => {
  await openLibrary(page, [lib.lib]);
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'קונטרס הבדיקה').path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  await expect(page.locator('#view')).toContainText('אבטיחון');
});

test('חיפוש במילון: a word with prefix letters finds its entry in the dictionary books', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 3);
  const shown = await page.evaluate(async () => {
    // a dictionary of one entry, as buildDict makes it from the library's dictionary books
    const f = LIB.files.find(f => f.supported && f.title === 'בראשית');
    DICT.books = [f]; DICT.map = new Map([['ראשית', [[f.id, 2]]]]); DICT.of = LIB.files; DICT.made = Promise.resolve();
    await openDict('וּבְרֵאשִׁית');
    return $('#dictb').className + ' | ' + $('#dictb').textContent;
  });
  // the entry itself, not "מחפש…" for ever (the prefix letters ו and ב were taken off)
  expect(shown).toContain('vcpanel');
  expect(shown).toContain('בראשית');
});

test('the next chapter of an open book is drawn at once: no waiting for the engine, no "loading"', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'קונטרס הבדיקה').path);
  await page.goto(READER + '#p=' + encodeURIComponent(path) + '&m=plain');
  await expect(page.locator('#view')).toContainText('אבטיחון');
  const r = await page.evaluate(async () => {
    const calls = []; const c0 = DESK.call;
    DESK.call = function(cmd, a){ calls.push(cmd); return c0.call(this, cmd, a); };
    let loading = false; const mo = new MutationObserver(() => { if (document.querySelector('#view .loading')) loading = true; });
    mo.observe(document.querySelector('#view'), { childList: true, subtree: true });
    const u0 = ST.unit; document.querySelector('#uNext').click();
    for (let i = 0; i < 50 && ST.unit === u0; i++) await new Promise(r => setTimeout(r, 10));
    await new Promise(r => setTimeout(r, 300));
    mo.disconnect(); DESK.call = c0;
    const css = [...document.styleSheets].flatMap(ss => [...ss.cssRules].map(r => r.cssText)).join('\n');
    return { calls, loading, moved: ST.unit !== u0, cv: /\.plain\s*>\s*p[^{]*\{[^}]*content-visibility:\s*auto/.test(css), laid: [...document.querySelectorAll('.plain > p')].every(p => p.classList.contains('laid')) };
  });
  expect(r.moved).toBe(true);
  expect(r.loading).toBe(false);
  expect(r.calls.filter(c => c !== 'corpus_status' && c !== 'update_check')).toEqual([]);
  expect(r.cv).toBe(true); // the first frame lays out only the paragraphs on the screen,
  expect(r.laid).toBe(true); // and the rest right after it, in the background
  await expect(page.locator('#view')).toContainText('דבר שני');
});

test('a folder can be removed, and its books leave the library', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  // as the places screen does: the folder leaves the list, and the open library is read again
  await page.evaluate(async () => { await fxRemoveDir(FX.dirs.indexOf(LIB.roots.find(r => r.name === 'תיקייה שנייה').handle)); CACHE.clear(); await fxOpenLibrary(); });
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 2);
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 2);
});

test('search in the library finds a word', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  await page.goto(READER + '#search=1');
  await page.getByPlaceholder('מילים או שאלה').fill('רימונית');
  await page.locator('#sGo').click();
  await expect(page.locator('#srchPane')).toContainText('ספר נוסף', { timeout: 30_000 });
});

test('the home page: one box for both searches — a book by its name, or the words inside the books —, and "דפדוף בספרייה" beside it', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  await page.evaluate(() => { S.side = null; S.homeQ = 'b'; save(); frameApply(); go({}); });
  await expect(page.locator('#hmQi')).toHaveAttribute('placeholder', 'חיפוש ספר לפי שם או מחבר');
  await expect(page.locator('#hmCal')).toHaveCount(0);
  const title = await page.evaluate(() => LIB.files.find(f => f.supported && f.title.length > 3).title);
  // a book by its name: the engine's list under the box, Enter opens the first
  await page.locator('#hmQi').fill(title.slice(0, 4));
  await expect(page.locator('#hmQl li[data-i]').first()).toBeVisible();
  await expect(page.locator('#hmQl')).toContainText(title);
  await expect(page.locator('#hmQl li.all')).toContainText('בתוך הספרים');
  await page.locator('#hmQi').fill(title);
  await expect(page.locator('#hmQl li.on')).toContainText(title);
  await page.locator('#hmQi').press('Enter');
  await page.waitForFunction(() => !!parseHash().p);
  // the words inside the books: the side panel's search
  await page.evaluate(() => go({}));
  await page.locator('.hm2kind [data-m="t"]').click();
  await page.locator('#hmQi').fill('רימונית');
  await expect(page.locator('#hmQl')).toBeHidden();
  await page.locator('#hmQi').press('Enter');
  await expect(page.locator('#srchPane')).toContainText('ספר נוסף', { timeout: 30_000 });
  await page.evaluate(() => { S.side = null; save(); frameApply(); go({}); });
  await page.locator('#hmBrowse').click();
  await expect(page.locator('.lx3')).toBeVisible();
});

test('where to search: the library tree with checkboxes, a box for a book\'s name, and the search over the chosen books only', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  await page.waitForFunction(() => FAST.st && FAST.st.ready, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
  await page.getByPlaceholder('מילים או שאלה').fill('ארץ');
  await page.locator('#sCats').click();
  const pk = page.locator('#panelbody .pk');
  await expect(pk.locator('#pkN')).toContainText('נבחרו 3 מתוך 3');
  // nothing chosen, then one book by typing its name: the tree shows it ticked too
  await pk.locator('#pkAll').uncheck();
  await expect(pk.locator('#pkN')).toContainText('נבחרו 0 מתוך 3');
  await pk.locator('#pkQ').fill('קונטרס');
  const hit = pk.locator('#pkDrop .pkhit').filter({ hasText: 'קונטרס הבדיקה' });
  await expect(hit).toHaveCount(1);
  await hit.locator('input').check();
  await expect(pk.locator('#pkN')).toContainText('נבחרו 1 מתוך 3');
  const row = pk.locator('#pkTree .pkfile').filter({ hasText: 'קונטרס הבדיקה' });
  await expect(row.locator('input')).toBeChecked();
  // its folder is half ticked
  expect(await pk.locator('#pkTree [data-dk]').evaluateAll(cs => cs.some(c => c.indeterminate))).toBe(true);
  // untick it in the tree: the list under the box follows
  await row.locator('input').uncheck();
  await pk.locator('#pkQ').fill('קונטרס');
  await expect(hit.locator('input')).not.toBeChecked();
  await hit.locator('input').check();
  await pk.locator('#pkOk').click();
  await expect(page.locator('#sCats')).toContainText('ספר אחד');
  await page.locator('#sGo').click();
  await page.waitForFunction(() => !SRCH.running && SRCH.stat);
  const books = await page.evaluate(() => srGroups().flatMap(g => g.books.map(b => b.f.title)));
  expect(books).toEqual(['קונטרס הבדיקה']);
  // an older choice of sections that no longer exist searches the whole library
  const all = await page.evaluate(async () => { SRCH.q.pick = null; SRCH.q.cats = ['אין כזה']; SRCH.stat = ''; await runCorpusSearch(); return srGroups().flatMap(g => g.books.map(b => b.f.title)).sort(); });
  expect(all).toEqual(['בראשית', 'קונטרס הבדיקה']);
});

test('the line under the library filter: no count of linked books, and a מאגרים button with a tick for each', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  await page.waitForFunction(() => /ספרים/.test(document.querySelector('#libstat').textContent));
  await expect(page.locator('#libstat')).not.toContainText('מקושרים');
  // the choice itself is kept by the settings (LIBPOOLS): the books in the computer, and a מאגר of the user's own
  await page.evaluate(() => { S.libSets = [{ id: 'x', name: 'מאגר אישי', items: [LIB.files.find(f => f.supported).path] }]; save(); updateLibStat(); });
  await page.locator('#libPools').click();
  await expect(page.locator('#poolPop .poolit[data-pool]')).toHaveCount(2);
  await page.locator('#poolPop [data-pool="set:x"]').click();
  await expect(page.locator('#poolPop [data-pool="set:x"]')).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => S.libShow.off)).toEqual(['set:x']);
  await expect(page.locator('#libPools')).toContainText('(1/2)');
  // the last one shown cannot be unticked
  await page.locator('#poolPop [data-pool="own"]').click();
  await expect(page.locator('#poolPop [data-pool="own"]')).toHaveAttribute('aria-checked', 'true');
  // the count is of the books shown now: the books in the computer turned off leave none
  const n0 = await page.evaluate(() => LIB.files.filter(f => f.supported).length);
  await expect(page.locator('#libstat')).toContainText(n0.toLocaleString() + ' ספרים');
  await page.locator('#poolPop [data-pool="set:x"]').click();
  await page.locator('#poolPop [data-pool="own"]').click();
  await expect(page.locator('#libstat')).toContainText(/^0 ספרים/);
  await page.locator('#poolPop [data-pool="own"]').click();
  await expect(page.locator('#libstat')).toContainText(n0.toLocaleString() + ' ספרים');
});

test('Ctrl+F opens the find bar over the book; a PDF without a text layer says it cannot be searched', async ({ page }) => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  // a scanned-like PDF: one page, no text at all
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 4 0 R >>', '<< /Length 22 >>\nstream\n0 0 1 rg 20 20 50 50 re f\nendstream'];
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const dir = mkdtempSync(join(tmpdir(), 'ok-scan-'));
  writeFileSync(join(dir, 'ספר סרוק.pdf'), pdf);
  await openLibrary(page, [lib.lib, dir]);
  // a text book: Ctrl+F opens the find bar over the page (94-find-bar.ts)
  await page.evaluate(() => { const f = LIB.files.find(x => x.title === 'בראשית'); go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId].title === 'בראשית');
  await page.locator('#main').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+f');
  await expect(page.locator('#fbQ')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fbBar')).toHaveCount(0);
  // the PDF without text
  await page.evaluate(() => { const f = LIB.files.find(x => /סרוק/.test(x.path)); go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null && /סרוק/.test(LIB.files[ST.bookId].path));
  await page.waitForFunction(() => (PDFV.nat || PDFV.doc) && document.querySelector('#pFind'), null, { timeout: 30_000 });
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  // in a PDF, Ctrl+F is the document's own find box (as in a PDF program), and it says the scan cannot be searched
  await page.keyboard.press('Control+f');
  await expect(page.locator('#pFind')).toBeFocused();
  await expect(page.locator('#pFindN')).toContainText('אין שכבת טקסט', { timeout: 15_000 });
  // the book search window says so too
  await page.evaluate(() => openSearch('book'));
  await expect(page.locator('#sstat')).toContainText('אין שכבת טקסט', { timeout: 15_000 });
});

test("the engine finds exactly the lines the page's own search found, in every kind of search", async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  await page.waitForFunction(() => FAST.st && FAST.st.ready && FAST.st.ok === 3, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
  await page.waitForFunction(() => FAST.st && FAST.st.ready, null, { timeout: 60_000 });
  const run = async (q) => {
    await page.evaluate(q => { SRCH.stat = ''; SRCH.q = q; runCorpusSearch(); }, q);
    await page.waitForFunction(() => !SRCH.running && SRCH.stat);
    // (a search of words is answered by the index itself, and every result is asked of it; parallels, and books not
    // in the index yet, are read line by line)
    return page.evaluate(async () => ({ live: !!SRCH.live, hits: (await srAllHits(20000)).flatMap(b => b.hits.map(x => [b.f.title, x.i, x.ref, x.snip, x.score].join('|'))).sort() }));
  };
  const T = (text, pre = true, plene = true, suf = true) => ({ text, pre, plene, suf });
  const basic = (...w) => ({ mode: 'basic', terms: w.map(x => T(x)), not: '', dist: 5, order: false, notes: false, cats: null });
  const cases = [
    basic('ארץ'), basic('השמים', 'הארץ'), basic('אבטיחון'), basic('רימונית'), basic('בראשית', 'ברא'),
    { mode: 'adv', terms: [T('ארץ', false, false, false)], not: '', dist: 5, order: false, notes: false },
    { mode: 'adv', terms: [T('שמים | ארץ')], not: '', dist: 5, order: false, notes: false },
    { mode: 'adv', terms: [T('ב*ת', false, false, false)], not: '', dist: 5, order: false, notes: false },
    { mode: 'adv', terms: [T('ארץ')], not: 'תהו', dist: 5, order: false, notes: false },
    { mode: 'adv', terms: [T('הארץ'), T('השמים')], not: '', dist: 2, order: true, notes: false },
    { mode: 'adv', terms: [T('הארץ'), T('השמים')], not: '', dist: 0, order: false, notes: false },
    { mode: 'par', terms: [], par: 'בראשית ברא אלהים את השמים ואת הארץ', dist: 5, notes: false },
  ];
  let found = 0;
  for (const q of cases) {
    const fast = await run(q);
    expect(fast.live, JSON.stringify(q)).toBe(q.mode !== 'par');
    const slow = { hits: EXP['reader:' + JSON.stringify(q)] };
    expect(fast.hits, JSON.stringify(q)).toEqual(slow.hits);
    // before the index is ready, the engine reads the books itself (corpus_scan): the same lines
    const st = await page.evaluate(() => { const s = FAST.st; FAST.st = Object.assign({}, s, { ready: false }); return s; });
    const scan = await run(q);
    await page.evaluate(s => { FAST.st = s; }, st);
    expect(scan.live).toBe(false);
    expect(scan.hits, JSON.stringify(q)).toEqual(slow.hits);
    found += fast.hits.length;
  }
  expect(found).toBeGreaterThan(10);
});

test('"חיפוש בטקסט" (in this book, its commentaries, a folder, the Tanakh, the library): the engine finds what the window found', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  await page.evaluate(() => { const f = LIB.files.find(x => x.title === 'בראשית'); go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId].title === 'בראשית');
  const calls = [];
  page.on('request', r => { if (r.url().includes('/api/')) calls.push(r.url().split('/api/')[1]); });
  for (const key of Object.keys(EXP_TEXT)) {
    const [scope, q, im, wh, rx] = key.split('|');
    await page.evaluate(s => openSearch(s), scope);
    await page.evaluate(([q, im, wh, rx]) => { $('#sq').value = q; $('#sim').checked = im === '1'; $('#swh').checked = wh === '1'; $('#srx').checked = rx === '1'; }, [q, im, wh, rx]);
    await page.evaluate(() => runSearch());
    await page.waitForFunction(() => !SEARCH.running && /תוצאות ב/.test($('#sstat').textContent));
    const rows = await page.evaluate(() => [...document.querySelectorAll('#sres .res')].map(d => [d.dataset.p, d.dataset.l, d.innerHTML]));
    expect(JSON.parse(JSON.stringify(rows).split(JSON.stringify(lib.base).slice(1, -1)).join('<dir>')), key).toEqual(EXP_TEXT[key]);
  }
  // the books were searched by the engine, not read into the window
  expect(calls).toContain('text_grep');
  expect(calls).not.toContain('book_text');
  // a regular expression the engine cannot take is reported, not silently empty
  await page.evaluate(() => openSearch('all'));
  await page.evaluate(() => { $('#sq').value = '(?<!x)ארץ'; $('#srx').checked = true; runSearch(); });
  await expect(page.locator('#sstat')).toHaveText('ביטוי לא תקין');
});

test('a new version is announced, and one click installs it', async ({ page }) => {
  await openLibrary(page, [lib.lib]);
  // the desktop program's update commands, played by the test
  await page.evaluate(() => {
    window.__installed = false;
    DESK.T = { invoke: async cmd => {
      if (cmd === 'update_check') return { current: '2.0.0', version: '2.1.0', notes: 'חיפוש מהיר יותר' };
      if (cmd === 'update_install') { window.__okUpdateProgress(5 * 1048576, 10 * 1048576); window.__installed = true; return null; }
    } };
    return updCheck().then(u => updBanner(u));
  });
  await expect(page.locator('#updBar')).toContainText('2.1.0');
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/update-banner.png' });
  await page.locator('#updWhat').click();
  await expect(page.locator('#updBody')).toContainText('חיפוש מהיר יותר');
  await page.locator('#updGo').click();
  await expect(page.locator('#updTxt')).toContainText('5.0 מתוך 10.0');
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/update-panel.png' });
  expect(await page.evaluate(() => window.__installed)).toBe(true);
});

test('one clean top row of buttons; the library panel beside the tabs; line icons, no emoji, themes switch', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  // the top row: ספרייה, חיפוש, ספרי יסוד, שולחנות עבודה … כלים, הגדרות, one line
  for (const id of ['#tbLib', '#tbSearch', '#tbBase', '#tbDesk', '#tbTools', '#tbSet']) await expect(page.locator('#top ' + id)).toBeVisible();
  expect(await page.locator('#top').evaluate(e => e.getBoundingClientRect().height)).toBeLessThanOrEqual(44);
  // the side panel goes from the top row down, and the tabs row is beside it (not above it)
  await expect(page.locator('#side')).toBeVisible();
  const [side, tabs] = await Promise.all([page.locator('#side').boundingBox(), page.locator('#stage #tabs').boundingBox()]);
  expect(Math.abs(side.y - tabs.y)).toBeLessThan(2);
  expect(tabs.x + tabs.width).toBeLessThanOrEqual(side.x + 1);
  // no rail any more
  await expect(page.locator('#rail')).toBeHidden();
  // line icons, no pictures
  await expect(page.locator('#tbLib svg.ic').first()).toBeVisible();
  const text = await page.evaluate(() => document.querySelector('#top').innerText + document.querySelector('#side').innerText + document.querySelector('#view').innerText);
  expect(text).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  // every theme in the list applies
  for (const t of ['clear', 'dark', 'navy']) {
    await page.evaluate(t => { S.theme = t; applySettings(); }, t);
    expect(await page.evaluate(() => document.body.className)).toContain('theme-' + t);
  }
});

test('the settings: they slide over the page, a side bar of sections, switches that save at once, search in the settings', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.locator('#tbSet').click();
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await expect(page.locator('#okSet .setwin')).toBeVisible();
  await expect(page.locator('#okSet .setbody h2')).toHaveText('כללי');
  // a theme is chosen with one click (the program's own look: in כללי, the first category)
  await page.locator('#okSet [data-theme="slate"]').click();
  expect(await page.evaluate(() => document.body.classList.contains('theme-slate'))).toBe(true);
  // a switch saves at once
  await page.locator('#okSet .setnav button[data-sec="text"]').click();
  await page.locator('#okSet .settabs [role=tab]', { hasText: 'ניקוד ופיסוק' }).click();
  const before = await page.evaluate(() => S.nikud);
  await page.locator('#okSet .setsw[aria-label="ניקוד"]').click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ohalei-kedem')).nikud)).toBe(!before);
  // search across all sections
  await page.locator('#okSet .setq input').fill('מילון');
  await expect(page.locator('#okSet .setrow')).toContainText(['מילון בלחיצה כפולה']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  // the button rolls them up again
  await page.locator('#tbSet').click();
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await page.locator('#tbSet').click();
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
});

test('ספרייה opens and closes the panel, a book opens in a new tab, and a tab closes with its X', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.evaluate(() => { S.side = 'lib'; S.sideView = 'tree'; S.bookNewTab = true; save(); frameApply(); });
  await expect(page.locator('#side')).toBeVisible();
  await page.locator('#tbLib').click();
  await expect(page.locator('#side')).toBeHidden();
  await page.waitForTimeout(500); // (not a double click)
  await page.locator('#tbLib').click();
  await expect(page.locator('#side')).toBeVisible();
  // two books from the list: two tabs
  const n0 = await page.locator('#tabs .tab[data-t]').count();
  await page.evaluate(() => { const fs = LIB.files.filter(f => f.supported && f.target == null); openBook({ p: fs[0].path }); });
  await page.waitForFunction(() => ST.bookId != null);
  await page.evaluate(() => { const fs = LIB.files.filter(f => f.supported && f.target == null); openBook({ p: fs[1].path }); });
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(n0 + 1);
  // the row under the tabs says where we are
  await expect(page.locator('#crumbs2 .cr').first()).toBeVisible();
  // a new tab, then its X closes it
  const n = await page.locator('#tabs .tab[data-t]').count();
  await page.locator('#tabAdd').click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(n + 1);
  await page.locator('#tabs .tab.cur b[data-close]').click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(n);
  // a click on the X's line itself (the svg inside) closes it too
  await page.locator('#tabAdd').click();
  // (the tab row may be drawn again meanwhile: the click waits for the X that is there)
  await page.locator('#tabs .tab.cur b[data-close] svg').click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(n);
});

test('the fonts: the program brings its own, and the books and commentaries can use any Hebrew font of the computer', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  // the defaults come with the program: they load from its own files, on any computer
  const loaded = await page.evaluate(async () => {
    const own = ['SBL BibLit', 'Frank Ruehl CLM', 'Noto Sans Hebrew', 'Tanakh Eshkolot', 'Tanakh Eshkolot Bold'];
    await Promise.all(own.map(f => document.fonts.load(`20px "${f}"`, 'אבג')));
    const cs = getComputedStyle(document.documentElement);
    return { ok: own.map(f => document.fonts.check(`20px "${f}"`, 'אבג')), font: cs.getPropertyValue('--font'), cfont: cs.getPropertyValue('--cfont'), ui: getComputedStyle(document.body).fontFamily };
  });
  expect(loaded.ok).toEqual([true, true, true, true, true]);
  expect(loaded.font).toMatch(/^"SBL BibLit"/);
  expect(loaded.cfont).toMatch(/^"Frank Ruehl CLM"/);
  expect(loaded.ui).toMatch(/^"Noto Sans Hebrew"/);
  // the choice lists the computer's Hebrew fonts, read by the engine
  const sys = await page.evaluate(() => DESK.call('fonts_list', {}));
  await page.locator('#tbSet').click();
  await page.locator('#okSet .setnav button[data-sec="text"]').click();
  const books = page.locator('#okSet select[data-font="font"]'), comm = page.locator('#okSet select[data-font="cfont"]');
  await expect(books).toBeVisible();
  await expect(books.locator('optgroup[label="מובנים בתוכנה"] option')).toHaveText(['Noto Serif Hebrew', 'Frank Ruehl CLM', 'Noto Rashi Hebrew', 'Tanakh Eshkolot', 'Tanakh Eshkolot מודגש']);
  if (sys.length) {
    await expect(books.locator('optgroup[label="מותקנים במחשב"] option').first()).toHaveAttribute('value', sys.find(f => !['SBL BibLit', 'Noto Serif Hebrew', 'Frank Ruehl CLM', 'Noto Rashi Hebrew', 'Tanakh Eshkolot', 'Tanakh Eshkolot Bold'].includes(f.family)).family);
    const pick = sys[0].family;
    await books.selectOption(pick);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font'))).toMatch(new RegExp('^"' + pick));
  }
  // the commentaries have their own choice
  await comm.selectOption('Noto Rashi Hebrew');
  expect(await page.evaluate(() => [S.cfont, getComputedStyle(document.documentElement).getPropertyValue('--cfont')])).toEqual(['Noto Rashi Hebrew', '"Noto Rashi Hebrew","Frank Ruehl CLM",serif']);
  // back to the defaults
  await books.selectOption(''); await comm.selectOption('');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font'))).toMatch(/^"SBL BibLit"/);
  // the font and its size are one row: B makes the books bold, the slider sets the size
  const row = page.locator('#okSet .setrow-font').first();
  await row.locator('[data-bold]').click();
  expect(await page.evaluate(() => [S.fbold, document.body.classList.contains('fbold')])).toEqual([true, true]);
  await row.locator('[data-bold]').click();
  await row.locator('input[type=range]').fill('30');
  expect(await page.evaluate(() => [S.fs, getComputedStyle(document.documentElement).getPropertyValue('--fs')])).toEqual([30, '30px']);
  await row.locator('input[type=range]').fill('22');
  // text with teamim has its own font (Tanakh Eshkolot), which can be changed or turned off
  const tf = page.locator('#okSet select[data-font="tfont"]');
  await expect(tf).toBeVisible();
  const mark = await page.evaluate(() => { const d = document.createElement('div'); d.className = 'base'; d.innerHTML = render('בְּרֵאשִׁ֖ית בָּרָ֣א <b>אֱלֹהִ֑ים</b> ואמר'); document.body.appendChild(d); const r = [d.querySelectorAll('.tm').length, getComputedStyle(d.querySelector('.tm')).fontFamily]; d.remove(); return r; });
  expect(mark[0]).toBe(2);
  expect(mark[1]).toMatch(/^"Tanakh Eshkolot"/);
  await tf.selectOption('Tanakh Eshkolot Bold');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tfont'))).toMatch(/^"Tanakh Eshkolot Bold"/);
  await tf.selectOption('');
  // the switch and the font are one row, right under the books' font
  const own = page.locator('#okSet .setsw[aria-label=\'גופן התנ"ך\']');
  await own.click();
  await expect(tf).toBeDisabled();
  expect(await page.evaluate(() => document.body.classList.contains('tmfont'))).toBe(false);
  await own.click();
  await expect(tf).toBeEnabled();
  // the sample by the fonts: a line in the books' font beside the verse, which is in the Bible's
  const fam = sel => page.evaluate(q => getComputedStyle(document.querySelector(q)).fontFamily, sel);
  await books.selectOption('Noto Rashi Hebrew');
  expect(await fam('#okSet .pvb:not(.pvt)')).toMatch(/^"Noto Rashi Hebrew"/);
  expect(await fam('#okSet .pvt .sn')).toMatch(/^"Tanakh Eshkolot"/);
  await books.selectOption('');
  // the sample by the marks shows sheva na and dagesh chazak, and follows their switch, whatever the Bible's font is
  await tf.selectOption('Noto Rashi Hebrew');
  await page.locator('#okSet .settabs [role=tab]', { hasText: 'ניקוד ופיסוק' }).click();
  const sds = () => page.evaluate(() => ['.sn', '.dh'].map(q => { const c = getComputedStyle(document.querySelector('#okSet .pvt ' + q)); return [c.fontFamily.split(',')[0], c.fontFeatureSettings]; }));
  expect(await sds()).toEqual([['"Tanakh Eshkolot"', '"ss01"'], ['"Tanakh Eshkolot"', '"ss02"']]);
  await page.locator('#okSet .setsw[aria-label="שווא נע ודגש חזק"]').click();
  expect(await sds()).toEqual([['"Noto Rashi Hebrew"', 'normal'], ['"Noto Rashi Hebrew"', 'normal']]);
  await page.locator('#okSet .setsw[aria-label="שווא נע ודגש חזק"]').click();
  // a setting that follows another is folded inside it: away while that one is off, and by its arrow
  await page.locator('#okSet .settabs [role=tab]', { hasText: 'סימונים' }).click();
  const sub = page.locator('#okSet .setgrp[data-g="fn"] .setsub select');
  await expect(sub).toBeVisible();
  await page.locator('#okSet .setsw[aria-label="הפניות להערות"]').click();
  await expect(sub).toHaveCount(0);
  await page.locator('#okSet .setsw[aria-label="הפניות להערות"]').click();
  await expect(page.locator('#okSet .setgrp.open[data-g="fn"]')).toHaveCount(1);
  await page.locator('#okSet [data-exp="fn"]').click();
  await expect(page.locator('#okSet .setgrp.open[data-g="fn"]')).toHaveCount(0);
  await page.locator('#okSet [data-exp="fn"]').click();
  await expect(sub).toBeVisible();
  await page.keyboard.press('Escape');
});

test('ספרי יסוד: a panel with its own tabs, numbers by tens, and it stays where it is', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.locator('#tbBase').click();
  await expect(page.locator('.bsp')).toBeVisible();
  await expect(page.locator('#bsp [data-corp]').first()).toBeVisible();
  const at = await page.locator('.bsp').boundingBox();
  // Genesis is there, and its chapters are a grid of rows of ten
  await page.locator('#bsp [data-corp="tanakh"]').click();
  await expect(page.locator('#bsp .bsphead b')).toHaveText('בראשית');
  await expect(page.locator('.bsp .trow').first()).toBeVisible();
  const after = await page.locator('.bsp').boundingBox();
  expect(Math.abs(after.y - at.y)).toBeLessThan(2);
  await page.locator('#bsp .trow button.tc').first().click();
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId].title === 'בראשית');
  await page.keyboard.press('Escape');
  await expect(page.locator('.bsp')).toBeHidden();
});

test('the selection menu: copy with the source, a highlight in colour, a bookmark', async ({ page, context }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.evaluate(() => go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0 }));
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  // select a few words of the second verse: the menu opens by itself
  const r = await page.evaluate(() => {
    const ln = [...document.querySelectorAll('#content [data-i]')].find(e => e.textContent.includes('תֹהוּ'));
    const tw = document.createTreeWalker(ln, NodeFilter.SHOW_TEXT); let t; while ((t = tw.nextNode()) && !t.textContent.includes('תֹהוּ'));
    const i = t.textContent.indexOf('תֹהוּ'); const rg = document.createRange(); rg.setStart(t, i); rg.setEnd(t, i + 'תֹהוּ וָבֹהוּ'.length);
    getSelection().removeAllRanges(); getSelection().addRange(rg);
    const b = rg.getBoundingClientRect(); return { x: b.left + 5, y: b.top + b.height / 2 };
  });
  await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y })), r);
  await expect(page.locator('#ctx.ctx2')).toBeVisible();
  await expect(page.locator('#ctx.ctx2 [data-a="copysrc"]')).toBeVisible();
  // the searches are a sub-menu that opens on the hover; there is no "copy to Word" and no "read aloud"
  await page.locator('#ctx.ctx2 [data-g="search"]').hover();
  await expect(page.locator('#ctxSub [data-a="parsrch"]')).toBeVisible();
  await page.locator('#ctx.ctx2 [data-g="dict"]').hover();
  await expect(page.locator('#ctxSub [data-a="ja"]')).toBeVisible();
  await expect(page.locator('#ctx [data-a="copyword"], #ctx [data-a="speak"]')).toHaveCount(0);
  // the text has niqqud and the default copy keeps it: the menu offers the copy without it
  await expect(page.locator('#ctx.ctx2 [data-a="copyalt"]')).toContainText('בלי ניקוד');
  // the text and its source, in the chosen form
  const cite = await page.evaluate(() => citeJoin(selCopyText(K5.lastSi), selCite(K5.lastSi)));
  expect(cite).toContain('תֹהוּ וָבֹהוּ');
  expect(cite).toContain('(בראשית א, ב)');
  expect(await page.evaluate(() => { S.copyOpt.nik = false; const t = selCopyText(K5.lastSi); S.copyOpt.nik = true; return t; })).toBe('תהו ובהו');
  // a colour marks the words, kept on this computer
  await page.locator('#ctx.ctx2 [data-col]').first().click();
  await expect(page.locator('#content mark.um.umh').first()).toBeVisible();
  // a bookmark of the place, listed with the favourites
  await page.evaluate(() => ctxBookmark(K5.lastSi));
  await page.evaluate(() => { S.side = 'lib'; S.sideView = 'fav'; save(); frameApply(); sideDraw(); });
  await expect(page.locator('#sideList')).toContainText('בראשית');
});

test('work desks: a new desk has its own tabs, and the old desk comes back as it was', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.evaluate(() => go({ p: LIB.files.find(f => f.title === 'בראשית').path }));
  await page.waitForFunction(() => ST.bookId != null && S.tabs[S.tabIdx].params.p && !document.querySelector("#view .loading"));
  // (the tabs' books, not their titles: a title may still change while the book finishes opening)
  const tabsNow = () => JSON.stringify(S.tabs.map(t => t.params.p || ''));
  const before = await page.evaluate(tabsNow);
  const first = await page.evaluate(() => deskMine());
  await page.evaluate(() => deskNew());
  await page.waitForFunction(() => S.tabs.length === 1 && !S.tabs[0].params.p);
  expect(await page.evaluate(() => S.desks.length)).toBeGreaterThan(1);
  await page.locator('#tbDesk').click();
  await expect(page.locator('#deskPop')).toBeVisible();
  await page.locator(`#deskPop [data-go="${first}"]`).click();
  await page.waitForFunction(b => JSON.stringify(S.tabs.map(t => t.params.p || '')) === b, before);
});

test('the search panel: one search, and the old search page opens the panel', async ({ page }) => {
  await page.goto(READER + '#search=1');
  await page.waitForFunction(() => LIB.ready);
  await expect(page.locator('#srchPane #sBasic')).toBeVisible();
  await expect(page.locator('#lib')).toBeHidden();
  await expect(page).not.toHaveURL(/search=1/);
  // one search: no switch of books / files in the panel
  await expect(page.locator('#srchPane [data-sm]')).toHaveCount(0);
  await expect(page.locator('#spFiles')).toHaveCount(0);
  // the folders the files search had become the library's, once (29-files-merge.ts)
  const extra = await page.evaluate(() => DESK.store.get('extra'));
  const merged = await page.evaluate(async () => { DESK.store.set('filesMerged', false); const r = await filesRootsMerge(['/somewhere'], true); return [r, DESK.store.get('filesMerged'), DESK.store.get('extra')]; });
  expect(merged[0][0]).toBe('/somewhere');
  expect(merged[0]).toContain(lib.lib);
  expect(merged[1]).toBe(true);
  expect(merged[2]).toEqual(merged[0]);
  expect(await page.evaluate(() => filesRootsMerge(['/x'], true))).toEqual(['/x']);
  await page.evaluate(d => DESK.store.set('extra', d), extra);
  // a file tab of an older place still opens
  await page.evaluate(p => okFileTab({ path: p, q: 'ארץ', pfx: 1 }), lib.lib + '/תנך/בראשית.txt');
  await expect(page).toHaveURL(/fpv=/);
  await expect(page.locator('#view iframe.fpvframe')).toBeVisible();
});

test('switching from the library to the search: the new panel slides in over the old one, and the settings slide down the first time too', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.locator('#tbSet').click();
  await page.waitForTimeout(40);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#okSet')).transform)).not.toBe('none');
  await page.locator('#tbSet').click();
  await page.evaluate(() => { S.side = 'lib'; S.sideView = 'tree'; frameApply(); });
  await page.waitForTimeout(300);
  await page.locator('#tbSearch').click();
  expect(await page.evaluate(() => [...document.querySelectorAll('#side .sw-new')].map(e => e.id))).toEqual(['srchPane']);
  expect(await page.evaluate(() => [...document.querySelectorAll('#side .sw-old')].map(e => e.id))).toEqual(['libTop', 'lib']);
  await expect(page.locator('#lib')).toBeHidden();
  await expect(page.locator('#srchPane')).toBeVisible();
  expect(await page.evaluate(() => document.querySelectorAll('#side .sw-new, #side .sw-old').length)).toBe(0);
  // with the settings open, חיפוש (already open) closes them and keeps the panel; ספרייה closes them and shows the library
  await page.locator('#tbSet').click();
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await page.locator('#tbSearch').click();
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  await expect(page.locator('#srchPane')).toBeVisible();
  await page.locator('#tbSet').click();
  await page.locator('#tbLib').click();
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  await expect(page.locator('#lib')).toBeVisible();
});

test('the page is light: PDF.js is loaded only when a PDF is shown, and then works', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof ensurePdfJs === 'function');
  const size = await page.evaluate(() => document.documentElement.outerHTML.length);
  // the page itself grows with the program (1.68M letters, Dec 2026, and ~170K more with האשכול שלי, whose editor is a
  // page of its own; 2.09M by Dec 24, 2.11M by Dec 27, 2.28M by Dec 28, 2.53M by Dec 29); PDF.js inside it would add far more
  expect(size).toBeLessThan(2.6 * 1048576);
  expect(await page.evaluate(() => !!PDFW.lib)).toBe(false);
  // a one-page PDF, written here
  const text = await page.evaluate(async () => {
    const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', null,
      '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
    const stream = 'BT /F1 12 Tf 20 50 Td (Hello pages) Tj ET';
    objs[3] = `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`;
    let pdf = '%PDF-1.4\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const x = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    pdf += `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
    const lib = await ensurePdfJs();
    const doc = await lib.getDocument({ data: new TextEncoder().encode(pdf), worker: pdfWorker('view') }).promise;
    const pg = await doc.getPage(1); const tc = await pg.getTextContent();
    return doc.numPages + ':' + tc.items.map(i => i.str).join('');
  });
  expect(text).toBe('1:Hello pages');
});

test('tabs: "+" always opens a tab; each tab has its own back and forward, grey when there is nowhere to go', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  // close every tab, then the last one too: "+" still opens a new tab, and only one
  while (await page.locator('#tabs [data-close]').count() > 1) await page.locator('#tabs [data-close] svg').first().click();
  await page.locator('#tabs [data-close] svg').first().click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(1);
  await page.locator('#tabAdd').click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(2);
  await page.locator('#tabAdd').click();
  await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(3);
  // a new tab: nowhere to go back to
  await expect(page.locator('#nvBack')).toBeDisabled();
  await expect(page.locator('#nvFwd')).toBeDisabled();
  const gen = await page.evaluate(() => LIB.files.find(f => f.title === 'בראשית').path);
  await page.evaluate(p => go({ p, u: 0 }), gen);
  await page.waitForFunction(() => ST.bookId != null);
  await expect(page.locator('#nvBack')).toBeEnabled();
  await page.evaluate(p => go({ p, u: 1 }), gen);
  await page.waitForFunction(() => ST.unit === 1);
  // another tab with a book of its own: its back is grey, it never leads into the first tab's pages
  await page.evaluate(() => openInNewTab({ p: LIB.files.find(f => f.title === 'קונטרס הבדיקה').path }));
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId].title === 'קונטרס הבדיקה');
  await expect(page.locator('#nvBack')).toBeDisabled();
  // back in the first tab: chapter 2 → chapter 1 → the home page; then forward again
  await page.locator('#tabs .tab[data-t="2"]').click();
  await page.waitForFunction(() => ST.unit === 1);
  await page.locator('#nvBack').click();
  await page.waitForFunction(() => ST.bookId != null && ST.unit === 0);
  await page.locator('#nvBack').click();
  await page.waitForFunction(() => ST.bookId == null);
  await expect(page.locator('#nvBack')).toBeDisabled();
  await expect(page.locator('#nvFwd')).toBeEnabled();
  await page.locator('#nvFwd').click();
  await page.waitForFunction(() => ST.bookId != null && ST.unit === 0);
});

test('the book menu "…" opens also after moving to another chapter; a click on a verse adds no buttons', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.evaluate(() => go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0 }));
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  await page.evaluate(() => stepUnit(1));
  await page.waitForFunction(() => ST.unit === 1);
  await page.locator('#nvTools #bMore5').click();
  await expect(page.locator('#nvTools #barMore')).toBeVisible();
  await page.mouse.click(5, 300);
  await page.locator('#content [data-i]').first().click();
  await expect(page.locator('.vtools')).toHaveCount(0);
});

test('ספרי יסוד: finding a book and a chapter by typing', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  await page.locator('#tbBase').click();
  // the box is ready for typing, and the tabs do not move when another one is chosen
  await expect(page.locator('#bspQ')).toBeFocused();
  const xs = () => page.evaluate(() => [...document.querySelectorAll('.bsptabs [data-corp]')].map(b => Math.round(b.getBoundingClientRect().left)));
  const x0 = await xs();
  if (x0.length > 1) { await page.locator('.bsptabs [data-corp]').nth(1).click(); expect(await xs()).toEqual(x0); }
  await page.locator('#bspQ').fill('בראשית ב');
  await expect(page.locator('#bsp .bspres button').first()).toContainText('בראשית');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId].title === 'בראשית' && ST.unit === 1);
  await expect(page.locator('.bsp')).toBeHidden();
});

test('the inbox folder: a new book put in it joins the library by itself (the engine signs the folder in one call)', async ({ page }) => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const d = mkdtempSync(join(tmpdir(), 'ok-inbox-')); mkdirSync(join(d, 'קליטה'));
  writeFileSync(join(d, 'ספר ראשון.txt'), '<h1>ספר ראשון</h1>\n<h2>פרק א</h2>\nשורה');
  await openLibrary(page, [d]);
  const calls = await page.evaluate(async () => {
    const calls = []; const c0 = DESK.call; DESK.call = function(cmd, a){ calls.push(cmd); return c0.call(this, cmd, a); };
    LIB.roots[0].inbox = 'קליטה'; fxStartInbox(); await sleep(300); while (FX.busy) await sleep(50);
    DESK.call = c0; return calls;
  });
  expect(calls).toContain('fs_sig');
  expect(calls).not.toContain('fs_list'); // no walking of the folder from the window
  writeFileSync(join(d, 'קליטה', 'ספר חדש.txt'), '<h1>ספר חדש</h1>\n<h2>פרק א</h2>\nשורה');
  await page.evaluate(() => fxInboxTick());
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'ספר חדש'), null, { timeout: 20_000 });
  await page.evaluate(() => { clearInterval(FX.timer); });
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
});

test('the guide opens from the settings, with every chapter and every picture', async ({ page }) => {
  await openLibrary(page, [lib.lib]);
  await page.locator('#tbSet').click();
  await page.locator('#okSet .setnav button[data-sec="help"]').click();
  // the guide is offered once
  await expect(page.locator('#okSet').getByText('מדריך לתוכנה', { exact: true })).toHaveCount(1);
  await page.locator('#okSet .setrow', { hasText: 'מדריך לתוכנה' }).locator('.setbtn').click();
  await expect(page.locator('.guide h1')).toContainText('מדריך לתוכנת');
  const toc = await page.locator('.guide .gtoc a').count();
  expect(toc).toBeGreaterThan(10);
  expect(await page.locator('.guide section').count()).toBe(toc);
  // every picture of the guide is in the program
  const figs = await page.locator('.guide figure img').count();
  expect(figs).toBeGreaterThan(15);
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.guide figure img')].map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
  const broken = await page.evaluate(() => [...document.querySelectorAll('.guide figure img')].filter(i => !i.naturalWidth).map(i => i.getAttribute('src')));
  expect(broken).toEqual([]);
  // a chapter from the table of contents
  await page.locator('.guide .gtoc a', { hasText: 'ספרי יסוד' }).click();
  await expect(page.locator('#g-base')).toBeInViewport();
  // the chapters taken from the program itself: the settings, the shortcuts, the editor's actions
  await expect(page.locator('#g-set-text table tr').first()).toBeAttached();
  expect(await page.locator('#g-keys kbd').count()).toBeGreaterThan(20);
  expect(await page.locator('#g-mwrite tr').count()).toBeGreaterThan(50);
  expect(await page.locator('.guide').textContent()).not.toMatch(/undefined|@@/);
  // its search: a line found, and a click on it goes to its place
  await page.locator('.gfind').fill('גודל כתב נפרד');
  await page.locator('.ghits a').first().click();
  await expect(page.locator('.gflash')).toBeInViewport();
  await page.locator('.gfind').fill('');
  await expect(page.locator('.guide .gtoc')).toBeVisible();
  // the short guide, from its beginning
  await page.locator('.gkind button', { hasText: 'מדריך קצר' }).click();
  await expect(page.locator('.guide.short #g-s-start')).toBeInViewport();
  expect(await page.locator('.guide .gtoc a').count()).toBeLessThan(12);
});

test('the guided tour: offered once when the library opens, the short tour of a book, and again from the settings', async ({ page }) => {
  await openLibrary(page, [lib.lib]);
  // on the test server only with ?tour=1 (the other tests never see it)
  await expect(page.locator('#tourCard')).toHaveCount(0);
  await page.goto(READER + '&tour=1');
  await page.waitForFunction(() => LIB.ready);
  await expect(page.locator('#tourCard h3')).toContainText('ברוכים הבאים', { timeout: 10000 });
  // step by step: the library button, then its panel (opened by the tour itself), each lit up
  await page.locator('#tourCard .tournext').click();
  await expect(page.locator('#tourCard h3')).toHaveText('ספרייה');
  await expect(page.locator('#tourHole')).toBeVisible();
  await page.locator('#tourCard .tournext').click();
  await expect(page.locator('#tourCard h3')).toHaveText('רשימת הספרים');
  await expect(page.locator('#side')).toBeVisible();
  await page.locator('#tourCard .tourprev').click();
  await expect(page.locator('#tourCard h3')).toHaveText('ספרייה');
  // Esc ends it, and it is not offered again
  await page.keyboard.press('Escape');
  await expect(page.locator('#tourCard')).toHaveCount(0);
  expect(await page.evaluate(() => S.tourSeen && S.tourSeen.main)).toBe(true);
  // the first book opened: its short tour, to the last step
  await page.evaluate(() => go({ p: LIB.files.find(f => f.supported && !/\.pdf$/i.test(f.path)).path }));
  await expect(page.locator('#tourCard h3')).toHaveText('שורת המקום', { timeout: 10000 });
  for (let k = 0; k < 15 && await page.locator('#tourCard .tournext').count(); k++) {
    const last = (await page.locator('#tourCard .tournext').textContent()) === 'סיום';
    await page.locator('#tourCard .tournext').click();
    if (last) break;
  }
  await expect(page.locator('#tourCard')).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => LIB.ready);
  await page.waitForTimeout(2000);
  await expect(page.locator('#tourCard')).toHaveCount(0);
  // the settings: start it again, turn the short ones off, offer them all again
  await page.locator('#tbSet').click();
  await page.locator('#okSet .setnav button[data-sec="help"]').click();
  await page.locator('#okSet .setrow', { hasText: 'סיור בתוכנה' }).locator('.setbtn').click();
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  await expect(page.locator('#tourCard h3')).toContainText('ברוכים הבאים');
  await page.locator('#tourCard .tourx').click();
  await expect(page.locator('#tourCard')).toHaveCount(0);
  await page.locator('#tbSet').click();
  await page.locator('#okSet .setnav button[data-sec="help"]').click();
  await page.locator('#okSet .setrow', { hasText: 'סיורים קצרים' }).locator('.setsw').click();
  expect(await page.evaluate(() => S.tourHints)).toBe(false);
  await page.locator('#okSet .setrow', { hasText: 'הצגת הסיורים מחדש' }).locator('.setbtn').click();
  expect(await page.evaluate(() => JSON.stringify(S.tourSeen))).toBe('{}');
});

test("the program's own dialogs: confirm and prompt in its look, the update window, the quiet notice", async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
  // confirm: Esc says no, the button says yes
  let r = page.evaluate(() => okConfirm('למחוק?', { ok: 'מחיקה', danger: true }));
  await expect(page.locator('.okdlg p')).toHaveText('למחוק?');
  await page.keyboard.press('Escape');
  expect(await r).toBe(false);
  r = page.evaluate(() => okConfirm('למחוק?'));
  await page.locator('.okdlg .okdlg-ok').click();
  expect(await r).toBe(true);
  // prompt: the text typed, or null
  r = page.evaluate(() => okPrompt('שם:', 'א'));
  await expect(page.locator('.okdlg-in')).toBeFocused();
  await page.locator('.okdlg-in').fill('שלום');
  await page.keyboard.press('Enter');
  expect(await r).toBe('שלום');
  await expect(page.locator('.okdlg')).toHaveCount(0);
  // up to date: a check mark, and the settings of the updates are only a link to the settings
  await page.evaluate(() => { DESK.T = { invoke: async cmd => cmd === 'update_check' ? { current: '9.9.9' } : null }; openUpdatePanel(); });
  await expect(page.locator('.updwin')).toContainText('התוכנה מעודכנת');
  await expect(page.locator('.updwin input[type=checkbox]')).toHaveCount(0);
  await page.locator('#updSet').click();
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await expect(page.locator('.updwin')).toHaveCount(0);
  await page.locator('#tbSet').click();
  // the notice at the top, with a line-icon close button
  await page.evaluate(() => deskNotice('הודעה'));
  await expect(page.locator('.oknote')).toContainText('הודעה');
  await page.locator('.oknote button').click();
  await expect(page.locator('.oknote')).toHaveCount(0);
});

test('references written in a book, like (בראשית א, ב) or (בראשית ב.), are found by the engine and linked as before', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  const text = [
    '<h1>מראי מקומות לבדיקה</h1>',
    '<h2>פרק א</h2>',
    'כמו שכתוב (בראשית א, ב) וגם (בראשית ב:א) ועוד (בראשית א׳:ב׳).',
    'בלי פסיק (בראשית א ב) ועם טווח (בראשית א, א-ב) ועם קו ארוך (בראשית ב, א – ג).',
    'שם ארוך (ספר בראשית א, א) ושם לא ידוע (ספר שאינו קיים א, ב).',
    'דף (בראשית ב.) ועמוד ב (בראשית ב:) ובלי ספר (א, ב).',
    'מספרים (בראשית 1, 2) לא נמצא, וגם (בראשית) לבד.',
    '<b>מודגש (בראשית א, א)</b> ובתוך תגית <i>(בראשית ב, א)</i>.',
    'שניים בשורה (בראשית א, א) ו(בראשית א, ב) וסוגריים כפולים ((בראשית ב, א)).',
    'גרשיים (בראשית כ״ה, ח) ופסוק גבוה (בראשית נ, כו) וקונטרס (קונטרס הבדיקה א, ב).',
    'ניקוד (בְּרֵאשִׁית א, ב) וטעמים, ושם הספר בסוף: (פרק א בראשית א, א).',
    '<h2>פרק ב</h2>',
    'ראה (ספר נוסף ב, ג) ו(הבדיקה א, א).',
  ].join('\n') + '\n';
  const p = join(lib.base, 'מראי מקומות.txt'); writeFileSync(p, text);
  const got = await page.evaluate(async p => {
    const f = { path: p, name: 'מראי מקומות.txt', ext: 'txt', title: 'מראי מקומות לבדיקה' };
    const b = bookFromEngine(await DESK.call('book_open', { path: p, name: f.name, title: f.title }), f);
    const out = [];
    b.E.forEach((e, i) => {
      const d = document.createElement('div'); d.innerHTML = render(e.html);
      for (const a of d.querySelectorAll('a.ref')) out.push([i, a.textContent, LIB.files[+a.dataset.id].path, +a.dataset.u, a.dataset.v ? +a.dataset.v : 0]);
    });
    return { out, re: typeof REF_RE !== 'undefined' };
  }, p);
  expect(got.out).toEqual(EXP_REFS);
  expect(got.re).toBe(false);   // the window has no recognizer of its own
});

test('a new version downloaded in the background: a card with "הפעלה מחדש" and "אחר כך", once for each version; the program is checked every hour', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof updReadyCard === 'function');
  await page.evaluate(() => updReadyCard('9.9.9'));
  await expect(page.locator('#updReady')).toContainText('גרסה 9.9.9 ירדה');
  await expect(page.locator('#updReady #updRestart')).toHaveText('הפעלה מחדש');
  await page.locator('#updReady #updReadyLater').click();
  await expect(page.locator('#updReady')).toHaveCount(0);
  await page.evaluate(() => updReadyCard('9.9.9'));   // the next check finds the same version: no second card
  await expect(page.locator('#updReady')).toHaveCount(0);
  expect(await page.evaluate(() => [typeof checksPeriodic, CHECK_EVERY / 3600e3, PACKS_EVERY])).toEqual(['function', 1, 6]);
  // the notice of a version put aside does not come back with the next hourly check, only after some hours
  const notice = () => page.evaluate(() => { updNotice({ version: '9.9.8', current: '1' }); return !!document.querySelector('#updBar'); });
  expect(await notice()).toBe(true);
  await page.locator('#updBar #updLater').click();
  await expect(page.locator('#updBar')).toHaveCount(0);
  expect(await notice()).toBe(false);
  await page.evaluate(() => { UPD.noticed.t -= 6 * 3600e3; });
  expect(await notice()).toBe(true);
});

test('a library file dropped on the window is never added as a book: it goes to the library import', async ({ page }) => {
  await openLibrary(page, [lib.lib]);
  await page.evaluate(() => { window.__picked = null; DESK.pick = async (...a) => { window.__picked = a; return null; }; });
  const drop = names => page.evaluate(names => { const dt = new DataTransfer(); for (const n of names) dt.items.add(new File(['x'], n)); document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, names);
  // a pack alone: no "add books" window, a question, then the import's own file window
  await drop(['ספרייה.eshkolot']);
  await expect(page.locator('.okdlg').filter({ hasText: 'קובץ ספרייה' })).toBeVisible();
  await expect(page.locator('#abPick')).toHaveCount(0);
  await page.getByRole('button', { name: 'בחירת הקובץ' }).click();
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await expect.poll(() => page.evaluate(() => window.__picked && window.__picked[2])).toEqual(['eshkolot', 'okpack', 'okdelta']);
  // a book with a pack: the book is imported (האשכול שלי ← ספרים שהוספתי), the pack is not
  await page.keyboard.press('Escape');
  await drop(['ספר שנגרר.txt', 'עדכון למאגר.eshkolot']);
  await expect(page.locator('#mbList .mbrow.book', { hasText: 'ספר שנגרר' })).toHaveCount(1);
  await expect(page.locator('#mbList')).not.toContainText('eshkolot');
  await expect(page.locator('.okdlg').filter({ hasText: 'קובץ עדכון' })).toBeVisible();
  await page.locator('.okdlg button', { hasText: 'ביטול' }).click();
  // the engine's data are one for all the tests: the imported book is taken out again
  await page.request.post('/api/added_remove', { data: { name: 'ספר שנגרר.txt' } });
});

test('the tip of a button is the program\'s own small window, and the button keeps its title', async ({ page }) => {
  await openLibrary(page, [lib.lib, lib.second]);
  const title = await page.locator('#tbTools').getAttribute('title');
  expect(title).toBeTruthy();
  await page.locator('#tbTools').hover();
  await expect(page.locator('#otip.on')).toHaveText(title);
  // while the mouse is there Windows' own tip has nothing to show
  expect(await page.locator('#tbTools').getAttribute('title')).toBeNull();
  await page.mouse.move(700, 600);
  await expect(page.locator('#otip.on')).toHaveCount(0);
  expect(await page.locator('#tbTools').getAttribute('title')).toBe(title);
  // a click hides it at once
  await page.locator('#tbSet').hover();
  await expect(page.locator('#otip.on')).toHaveCount(1);
  await page.mouse.down(); await page.mouse.up();
  await expect(page.locator('#otip.on')).toHaveCount(0);
});
