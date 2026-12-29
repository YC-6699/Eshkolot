import { test, expect } from '@playwright/test';
import { readFileSync as readExp } from 'node:fs';
// what the window's own search code found, recorded before it was removed (the engine must find the same)
const EXP = JSON.parse(readExp(new URL('./expected/search.json', import.meta.url), 'utf8'));
import { readFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';

test.describe.configure({ mode: 'serial' });

// the file chooser is a prompt for a path in the browser
async function openPacks(page, packs) {
  const answers = [...packs];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  for (const _ of packs) await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(packs.length);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}

test('book packs open as a library, with the tree and the order the packs define', async ({ page }) => {
  await openPacks(page, [lib.openPack]);
  const titles = await page.evaluate(() => LIB.files.filter(f => f.supported).map(f => f.title).sort());
  expect(titles).toEqual(['בראשית', 'ברכות']);
  // the order comes from the pack (תנך before משנה), not from the alphabet
  await page.evaluate(() => { S.treeMode = 'cat'; drawTree(); });
  const top = await page.locator('#tree > .tn.dir.cat').allInnerTexts();
  expect(top.map(t => t.replace(/\s*\d+$/, '').trim())).toEqual(['תנך', 'משנה']);
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/packs-tree.png' });
  // a book opens and shows its text
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'ברכות').path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  await expect(page.locator('#view')).toContainText('תפוזית');
  // and after a restart the packs are still there
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 2);
});

test('the library\'s own order: a book may come before a folder, and a folder may be bold', async ({ page }) => {
  await openPacks(page, [lib.orderedPack]);
  await page.evaluate(() => { S.treeMode = 'cat'; drawTree(); });
  await page.locator('#tree > .tn.dir.cat', { hasText: 'מקרא' }).click();
  const rows = await page.locator('#tree > .kids > .tn').evaluateAll(n => n.map(x => (x.classList.contains('dir') ? 'D:' : 'B:') + x.textContent.replace(/\s*\d+$/, '').trim() + (x.classList.contains('bold') ? '*' : '')));
  expect(rows).toEqual(['B:הקדמה למקרא', 'D:תורה*']);
  // the search's sections are the library's own (the pack's top categories), not a fixed list
  expect(await page.evaluate(() => searchCats().cats)).toEqual(['מקרא']);
  // the old fixed list of sections shows nowhere beside it: not in the sections manager (only the user's own folders'
  // sections are arranged there), not in the search form's count, and a choice saved with old names searches everything
  await page.evaluate(() => openCatManager());
  await expect(page.locator('#okSet .setmain')).toBeVisible();
  expect(await page.locator('#okSet .setmain').textContent()).not.toContain('קבלה וחסידות');
  await page.evaluate(() => setClose());
  expect(await page.evaluate(() => { SRCH.q = { mode: 'basic', terms: [{ text: 'א' }], cats: ['קבלה וחסידות'] }; return spFormHtml(); })).toContain('איפה לחפש: כל הספרייה');
});

test('with book packs, the books of the user\'s own folders are in one top folder, the last: "ספרים שהוספתי"', async ({ page }) => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { basename } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'ok-own-'));
  mkdirSync(join(dir, 'נביאים'), { recursive: true }); mkdirSync(join(dir, 'קבלה'), { recursive: true });
  writeFileSync(join(dir, 'נביאים', 'יונה.txt'), 'פרק א\nויהי דבר ה׳ אל יונה\n');
  writeFileSync(join(dir, 'קבלה', 'קונטרס.txt'), 'פרק א\nדברי קבלה\n');
  const answers = [lib.orderedPack, dir];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 4);
  // whatever the old fixed sections would say of them (a prophet's book: "מקרא"), the user's books are in their own top folder
  expect(await page.evaluate(() => LIB.files.filter(f => f.supported && !f.pack).map(f => f.title + ':' + categoryOf(f)).sort())).toEqual(['יונה:ספרים שהוספתי', 'קונטרס:ספרים שהוספתי']);
  await page.evaluate(() => { S.treeMode = 'cat'; drawTree(); });
  const top = await page.locator('#tree > .tn.dir.cat').allInnerTexts();
  expect(top.map(t => t.replace(/\s*\d+$/, '').trim())).toEqual(['מקרא', 'ספרים שהוספתי']);
  // the library's own section holds only the library's books
  await page.locator('#tree > .tn.dir.cat', { hasText: 'מקרא' }).click();
  const rows = await page.locator('#tree > .kids > .tn').evaluateAll(n => n.map(x => x.textContent.replace(/\s*\d+$/, '').trim()));
  expect(rows).toEqual(['הקדמה למקרא', 'תורה']);
  // under "ספרים שהוספתי": the mirrored folder by its name, and in it its own folders
  await page.locator('#tree > .tn.dir.cat.mine').click();
  await expect(page.locator('#tree > .tn.dir.cat.mine + .kids > .tn')).toHaveText([new RegExp('^' + basename(dir))]);
  // the same in the list's steps and in the place of the book
  expect(await page.evaluate(() => libKids('').dirs.map(d => d.label))).toEqual(['מקרא', 'ספרים שהוספתי']);
  expect(await page.evaluate(() => libKids(PACKS.root + '/מקרא').dirs.map(d => d.label))).toEqual(['תורה']);
  expect(await page.evaluate(() => libKids(MINE_KEY).dirs.map(d => d.label))).toEqual([basename(dir)]);
  expect(await page.evaluate(() => libKids(libKids(MINE_KEY).dirs[0].key).dirs.map(d => d.label))).toEqual(['נביאים', 'קבלה']);
  expect(await page.evaluate(() => libTrail(LIB.files.find(f => f.title === 'יונה')).map(s => s.label))).toEqual(['ספרים שהוספתי', basename(dir), 'נביאים']);
  // the engine forgets the folder (the next tests start from a new installation)
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
});

test('an installed pack can be exported to a file, to carry it to a computer without the internet', async ({ page }) => {
  const { mkdtempSync, existsSync, readFileSync: rf } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dest = join(mkdtempSync(join(tmpdir(), 'ok-export-')), 'מאגר לדיסק.okpack');
  const answers = [lib.openPack, dest];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#pkHave [data-pkexp]').click();
  await expect.poll(() => existsSync(dest), { timeout: 20_000 }).toBe(true);
  // the exported file is the pack itself, the same as the original the user once received (the same books),
  // with the search index the program built for it inside (this pack came without one)
  await expect.poll(() => existsSync(dest + '.part'), { timeout: 20_000 }).toBe(false);
  const [vd, vo] = await page.evaluate(([a, b]) => Promise.all([DESK.call('pack_version', { path: a }), DESK.call('pack_version', { path: b })]), [dest, lib.openPack]);
  expect(vd.books_hash).toBe(vo.books_hash);
  expect(vd.version).toBe(vo.version);
  expect(rf(dest).length).toBeGreaterThan(rf(lib.openPack).length);
  expect(existsSync(dest + '.part')).toBe(false);
  // the copy inside the program is removed again (the next tests start from a new installation)
  await page.locator('#pkHave [data-pkrm2]').click();
  await page.locator('.okdlg button', { hasText: 'הסרה' }).click().catch(() => {});
});

test('the same book in two packs is shown from the pack with the higher priority', async ({ page }) => {
  await openPacks(page, [lib.openPack, lib.privatePack]);
  const books = await page.evaluate(() => LIB.files.filter(f => f.supported).map(f => ({ title: f.title, pack: f.pack.name, alts: f.pack.alts.length })));
  expect(books.filter(b => b.title === 'בראשית')).toEqual([{ title: 'בראשית', pack: 'חבילה פרטית', alts: 1 }]);
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'בראשית').path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  await expect(page.locator('#view')).toContainText('בנוסח המדויק');
});

test('a book from a pack can be exported to a Word file and to a text file', async ({ page }) => {
  await openPacks(page, [lib.openPack]);
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'ברכות').path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  await expect(page.locator('#view')).toContainText('תפוזית');
  const out = { word: join(lib.base, 'ברכות.doc'), txt: join(lib.base, 'ברכות.txt') };
  for (const [kind, btn] of [['word', '#exWord'], ['txt', '#exTxt']]) {
    page.removeAllListeners('dialog');
    page.on('dialog', d => d.type() === 'prompt' ? d.accept(out[kind]) : d.accept());
    await page.locator('#bMore5').click(); await page.locator('#bExp5').click(); await page.locator('#bmSub [data-bx="text"]').click();
    await page.locator(btn).click();
    await expect.poll(() => { try { return readFileSync(out[kind], 'utf8'); } catch { return ''; } }).toContain('תפוזית');
    await expect(page.locator(btn)).toBeHidden(); // the panel closes after the file is saved
  }
  expect(readFileSync(out.word, 'utf8')).toMatch(/<h1>ברכות<\/h1>/);
  expect(readFileSync(out.txt, 'utf8')).not.toMatch(/<h\d/);
});

test('search in the library finds pack books through the fast index, the same as reading them', async ({ page }) => {
  await openPacks(page, [lib.openPack, lib.privatePack]);
  await page.waitForFunction(() => FAST.st && FAST.st.ready && FAST.st.ok === 2, null, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
  await page.waitForFunction(() => FAST.st && FAST.st.ready, null, { timeout: 60_000 });
  const run = async (words) => {
    await page.getByPlaceholder('מילים או שאלה').fill(words);
    await page.locator('#sGo').click();
    await page.waitForFunction(() => !SRCH.running && SRCH.stat);
    const r = await page.evaluate(async () => ({ live: !!SRCH.live && !SRCH.groups.size, hits: (await srAllHits(20000)).flatMap(b => b.hits.map(x => b.f.title + ':' + x.i + ':' + x.ref)).sort() }));
    await page.evaluate(() => { SRCH.stat = ''; });
    return r;
  };
  for (const words of ['תפוזית', 'בנוסח המדויק']) {
    const fast = await run(words);
    expect(fast.live).toBe(true);
    expect(fast.hits.length).toBeGreaterThan(0);
    expect(fast.hits).toEqual(EXP['packs:' + words]);
  }
});

test('מאגרים: the user orders and hides categories at every level, and makes מאגרים of his own, also for search only', async ({ page }) => {
  await openPacks(page, [lib.nestedPack]);
  await page.evaluate(() => { S.treeMode = 'cat'; drawTree(); });
  const mikra = await page.evaluate(() => LIB.files.find(f => f.title === 'בראשית').path.split('/').slice(0, 2).join('/'));
  const kidsOf = key => page.evaluate(k => libKids(k).dirs.map(d => d.label), key);
  const lib0 = await kidsOf(mikra);
  expect(lib0.sort()).toEqual(['כתובים', 'נביאים', 'תורה']);
  // the editor in the settings: the inner categories open under their section
  await page.evaluate(() => openSettings(['lib', 'cats']));
  const ed = page.locator('.luted');
  await expect(ed.locator('.lurow[data-par=""]')).toHaveCount(2);
  await ed.locator(`[data-lx="${mikra}"]`).click();
  const inner = ed.locator(`.lurow[data-par="${mikra}"]`);
  await expect(inner).toHaveCount(3);
  const before = await inner.evaluateAll(n => n.map(x => x.dataset.lab));
  expect(before).toEqual(await kidsOf(mikra));
  // the last one up: the list, the tree and the editor follow
  await inner.nth(2).locator('[data-cu]').click();
  const want = [before[0], before[2], before[1]];
  await expect.poll(() => kidsOf(mikra)).toEqual(want);
  expect(await ed.locator(`.lurow[data-par="${mikra}"]`).evaluateAll(n => n.map(x => x.dataset.lab))).toEqual(want);
  await page.evaluate(k => { openDirs.add(k); drawTree(); }, mikra);
  const treeKids = () => page.locator('#tree > .kids').first().locator(':scope > .tn.dir').evaluateAll(n => n.map(x => x.textContent.replace(/\s*\d+$/, '').trim()));
  expect(await treeKids()).toEqual(want);
  // hidden: gone from the list and the tree, still in the editor
  await ed.locator(`.lurow[data-par="${mikra}"]`).nth(0).locator('[data-cv]').click();
  await expect.poll(() => kidsOf(mikra)).toEqual(want.slice(1));
  expect(await treeKids()).toEqual(want.slice(1));
  await expect(ed.locator(`.lurow[data-par="${mikra}"].off`)).toHaveCount(1);
  // and not searched: "the whole library" leaves out the books under it (the owner's wish), and so does the picker's tree
  const searched = () => page.evaluate(() => { const all = LIB.files.filter(f => f.supported); const s = searchPickSet({}); return [all.length, s ? s.size : all.length, searchPickLabel({})]; });
  const [nAll, nSearched, label] = await searched();
  expect(nSearched).toBeLessThan(nAll);
  expect(nSearched).toBeGreaterThan(0);
  expect(label).toBe('איפה לחפש: כל הספרייה');
  // a new מאגר of his own: named in the program's own dialog, books and categories found by typing
  await page.locator('.setrow', { hasText: 'מאגר אישי חדש' }).locator('.setbtn').click();
  await page.locator('.okdlg-in').fill('לימוד הבוקר');
  await page.locator('.okdlg-ok').click();
  await expect(page.locator('.setbody h2')).toContainText('לימוד הבוקר');
  await page.locator('#luQ').fill('תהל');
  await page.locator('.luhit', { hasText: 'תהלים' }).click();
  await page.locator('#luQ').fill('תורה');
  await page.locator('.luhit', { hasText: 'תורה' }).first().click();
  await expect(page.locator('.lufind ~ .ctxed .ctxe')).toHaveCount(2);
  const sets = () => page.evaluate(() => LIBSETS.list().map(s => [s.name, s.files().map(f => f.title).sort()]));
  expect(await sets()).toEqual([['לימוד הבוקר', ['בראשית', 'שמות', 'תהלים']]]);
  // a normal one is a section of the library list and of the tree
  expect(await page.evaluate(() => libKids(null).dirs.map(d => d.label))).toContain('לימוד הבוקר');
  await expect(page.locator('#tree > .tn.dir.cat', { hasText: 'לימוד הבוקר' })).toHaveCount(1);
  // not shown: not in the library at all, still offered for the search
  await page.locator('.setrow', { hasText: 'מוצג בספרייה' }).locator('.setsw').click();
  expect(await sets()).toEqual([['לימוד הבוקר', ['בראשית', 'שמות', 'תהלים']]]);
  expect(await page.evaluate(() => libKids(null).dirs.map(d => d.label))).not.toContain('לימוד הבוקר');
  await expect(page.locator('#tree > .tn.dir.cat', { hasText: 'לימוד הבוקר' })).toHaveCount(0);
  expect(await page.evaluate(() => LIBPOOLS.list().map(p => [p.name, p.on]))).toEqual([['חבילה מקוננת', true], ['לימוד הבוקר', false]]);
  // a personal מאגר not shown is still searched when it is ticked in the search
  expect(await page.evaluate(() => { const id = S.libSets[0].id; return [...searchPickSet({ sets: [id] })].map(p => LIB.files.find(f => f.path === p).title).sort(); })).toEqual(['בראשית', 'שמות', 'תהלים']);
  // a pack turned off (the same choice as the library panel's button): its books leave the list, the tree and the filter
  await page.evaluate(() => window.addEventListener('libpools', () => { window.__lp = (window.__lp || 0) + 1; }));
  await page.evaluate(() => LIBPOOLS.set(LIBPOOLS.list()[0].id, false));
  expect(await page.evaluate(() => [libKids(null).dirs.length, document.querySelectorAll('#tree .tn').length, window.__lp])).toEqual([0, 0, 1]);
  await page.evaluate(() => { $('#libfilter').value = 'בראשית'; drawTree(); });
  await expect(page.locator('#tree .tn')).toHaveCount(0);
  // ... and the search: nothing of it is searched
  expect(await page.evaluate(() => searchPickSet({}).size)).toBe(0);
  await page.evaluate(() => { $('#libfilter').value = ''; LIBPOOLS.set(LIBPOOLS.list()[0].id, true); });
  expect(await page.evaluate(() => libKids(null).dirs.length)).toBeGreaterThan(0);
  // the default brings back the library's own order (his מאגרים stay)
  await page.evaluate(() => openSettings(['lib', 'cats']));
  await page.locator('.setreset').click();
  await expect.poll(() => kidsOf(mikra)).toEqual(lib0);
  expect((await sets()).length).toBe(1);
  // a מאגר saved by the version that had "לחיפוש בלבד" becomes one that is not shown
  await page.evaluate(() => { S.libSets.push({ id: 'old', name: 'ישן', searchOnly: true, items: [] }); save(); });
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  expect(await page.evaluate(() => [S.libSets.find(x => x.id === 'old').searchOnly, LIBPOOLS.list().find(p => p.id === 'set:old').on])).toEqual([undefined, false]);
});

test('a library built from a folder keeps a PDF whole: shown page by page from inside the pack, its text searched', async ({ page }) => {
  await openPacks(page, [lib.folderPack]);
  const f = await page.evaluate(() => { const f = LIB.files.find(x => x.title === 'ספר מודפס'); return f && { path: f.path, name: f.name, ext: f.ext }; });
  expect(f.ext).toBe('pdf');
  expect(f.path).toMatch(/\.txt$/); // the book's place stays the same (notes, links)
  await page.goto(READER + '#p=' + encodeURIComponent(f.path));
  // the pages themselves, drawn from the file inside the pack
  await page.waitForFunction(() => document.querySelectorAll('.pdfv canvas').length >= 1 && (PDFV.nat || PDFV.doc) && PDFV.n === 2, null, { timeout: 30_000 });
  // its text (from the text layer): the text view, and the library search
  await page.locator('#nvTools #pText').click();
  await expect(page.locator('#view')).toContainText('Zebrafinch');
  // the text is only by that button: the book itself is a click away in the row under the tabs, and opening the
  // book again (from the list, history, a tab) always shows its pages
  await expect(page.locator('#nvTools #bPdfView')).toBeVisible();
  expect(await page.evaluate(() => location.hash)).toContain('ocr=1');
  await page.locator('#nvTools #bPdfView').click();
  await page.waitForFunction(() => ST.mode === 'pdf' && document.querySelector('.pdfv canvas'), null, { timeout: 30_000 });
  await page.evaluate(p => go({ p, m: 'plain' }), f.path);
  await page.waitForFunction(() => ST.mode === 'pdf' && document.querySelector('.pdfv'), null, { timeout: 30_000 });
  await page.locator('#nvTools #pText').click();
  await expect(page.locator('#view')).toContainText('Zebrafinch');
  expect(await page.evaluate(() => S.history[0].params.m)).toBe('pdf');
  expect(await page.evaluate(async () => (await getBookText(LIB.files.find(x => x.title === 'ספר מודפס'))).includes('Kingfisher'))).toBe(true);
  // read by ranges, never whole (read_bytes of okpack-file:)
  const bytes = await page.evaluate(async () => { const fl = await LIB.files.find(x => x.title === 'ספר מודפס').getFile(); return new TextDecoder().decode(await fl.slice(0, 8).arrayBuffer()); });
  expect(bytes).toBe('%PDF-1.4');
});

test('an update file received by hand updates the installed library; one for another version says so', async ({ page }) => {
  await openPacks(page, [lib.folderPack]);
  const read = () => page.evaluate(async () => { const f = LIB.files.find(x => x.title === 'הערות'); return f ? getBookText(f) : ''; });
  expect(await read()).toContain('תותית');
  // an update made for version 2 → 3 does not fit version 1
  await page.evaluate(p => PKS.updateFromFile(p), lib.folderDelta23);
  await expect(page.locator('#toast')).toContainText('מגרסה 2 לגרסה 3');
  await expect(page.locator('#toast')).toContainText('גרסה 1');
  // the right one, as the user gets it: the library files' one extension, opened as a library file
  // (told apart from a whole library by what is inside it, as a double click on it does)
  const asFile = join(lib.base, 'עדכון למאגר שלי 2.eshkolot');
  copyFileSync(lib.folderDelta12, asFile);
  await page.evaluate(p => pksAddFile(p), asFile);
  await expect(page.locator('#toast')).toContainText('עודכנה');
  await page.waitForFunction(async () => { const f = LIB.files.find(x => x.title === 'הערות'); return f && (await getBookText(f)).includes('פטלית'); }, null, { timeout: 30_000 });
  // the PDF, which did not change, is still there, whole
  const size = await page.evaluate(async () => (await LIB.files.find(x => x.title === 'ספר מודפס').getFile()).size);
  expect(size).toBe(readFileSync(join(lib.base, 'pack-src', 'folder', 'סרוקים', 'ספר מודפס.pdf')).length);
  // again: nothing to do
  await page.evaluate(p => PKS.updateFromFile(p), lib.folderDelta12);
  await expect(page.locator('#toast')).toContainText('כבר מעודכנת');
  // the user's update file is only read
  expect(readFileSync(lib.folderDelta12).length).toBeGreaterThan(0);
  // exporting the library now gives the updated version, whole
  const dest = join(lib.base, 'exported-mine.okpack');
  const r = await page.evaluate(async d => { const p = PACKS.list[0].path; const { job } = await DESK.call('pack_export', { path: p, dest: d });
    for (;;) { await new Promise(r => setTimeout(r, 200)); const s = await DESK.call('pack_download_status', { job }); if (s.state !== 'running') return s.state; } }, dest);
  expect(r).toBe('ok');
  const v = await page.evaluate(d => DESK.call('pack_version', { path: d }), dest);
  expect(v.version).toBe('2');
  expect(v.books_hash).toBe((await page.evaluate(p => DESK.call('pack_version', { path: p }), lib.folderPack2)).books_hash);
});

test('in the list a book is not called again by the name of its folder ("X על …", "X, …", "X - …"); the full name stays in the tooltip and the tab', async ({ page }) => {
  await openPacks(page, [lib.editionsPack]);
  await page.evaluate(() => { S.treeMode = 'cat'; drawTree(); });
  await page.locator('#tree > .tn.dir.cat', { hasText: 'מוסר' }).click();
  await page.locator('#tree .tn.dir', { hasText: 'תרגום' }).click();
  const rows = page.locator('#tree .kids .kids > .tn.file');
  expect((await rows.allInnerTexts()).map(t => t.trim()).sort()).toEqual(['בראשית', 'הקדמה', 'שמות']);
  // a book's row has no number beside it; a folder's has the count of its books
  await expect(page.locator('#tree .tn.file .badge')).toHaveCount(0);
  await expect(page.locator('#tree .tn.dir .badge').first()).toBeVisible();
  await expect(rows.filter({ hasText: 'בראשית' })).toHaveAttribute('title', 'מוסר › תרגום › תרגום אונקלוס על בראשית');
  await rows.filter({ hasText: 'בראשית' }).click();
  await expect(page.locator('#view')).toContainText('בקדמין');
  await expect(page.locator('#tabs')).toContainText('תרגום אונקלוס על בראשית');
  // the rule itself: a name goes when a folder above says it or the whole folder repeats it, never two rows of one label
  const r = await page.evaluate(() => {
    const L = (dir, ts) => { const fs = ts.map(t => ({ name: t, path: 'ס/' + dir + '/' + t + '.txt' })); const m = shortNames(fs); return fs.map(f => m.get(f) || f.name); };
    return {
      single: L('מקרא/אחרונים', ['רש"י על בראשית', 'אור החיים על התורה', 'ברכת שמואל על יבמות', 'ברכת שמואל על גיטין', 'שפתי חכמים']),
      told: L('מקרא/ראשונים/רש"י', ['רש"י על בראשית']),
      deep: L('הלכה/מפרשים/כסף משנה/ספר זמנים', ['כסף משנה על משנה תורה, הלכות שבת', 'כסף משנה על משנה תורה, הלכות עירובין']),
      comma: L('הלכה/משנה תורה/ספר מדע', ['משנה תורה, הלכות דעות', 'משנה תורה, הלכות תשובה']),
      dash: L('מקרא/תרגומים/פשיטתא', ['פשיטתא - בראשית', 'פשיטתא - שמות']),
      shulchan: L('הלכה/שלחן ערוך', ['שולחן ערוך, אורח חיים', 'שולחן ערוך, יורה דעה', 'מפתח']),
      space: L('תלמוד בבלי/ראשונים/רי"ף/סדר קדשים', ['רי"ף חולין']),
      tied: L('סדר התפילה/הגדה', ['הגדה של פסח', 'הגדה של פסח עם פירוש']),
      lead: L('משנה/ראשונים/ברטנורא', ['ברטנורא על משנה ברכות', 'ברטנורא על משנה פאה']),
      untold: L('חסידות/סאטמר', ['דברי יואל על התורה', 'דברי יואל על המועדים']),
      same: L('כללי', ['א על ב', 'א על ג', 'א על ד', 'ב']),
    };
  });
  expect(r).toEqual({
    single: ['רש"י על בראשית', 'אור החיים על התורה', 'ברכת שמואל על יבמות', 'ברכת שמואל על גיטין', 'שפתי חכמים'],
    told: ['בראשית'], deep: ['הלכות שבת', 'הלכות עירובין'], comma: ['הלכות דעות', 'הלכות תשובה'], dash: ['בראשית', 'שמות'],
    shulchan: ['אורח חיים', 'יורה דעה', 'מפתח'], space: ['חולין'], tied: ['הגדה של פסח', 'הגדה של פסח עם פירוש'], lead: ['ברכות', 'פאה'],
    untold: ['דברי יואל על התורה', 'דברי יואל על המועדים'], same: ['א על ב', 'ג', 'ד', 'ב'],
  });
});

test('a private pool that marks its copy of an open book as an edition joins that book: one row, the open book shown first', async ({ page }) => {
  await openPacks(page, [lib.editionsPack, lib.edPrivPack]);
  const shown = () => page.evaluate(() => LIB.files.filter(f => f.title === 'ספר אחר' && !edHidden(f)).map(f => f.pack.name));
  expect(await shown()).toEqual(['חבילת מהדורות']);
  // each pack's commentary goes to its own pack's edition (the owner's rule): the open pack's to the open book,
  // which is the main one whichever the scan lists first, and the private pool's to the pool's edition
  expect(await page.evaluate(() => ['פירוש על ספר אחר', 'ביאור על ספר אחר'].map(t => { const c = LIB.files.find(f => f.title === t); return c && c.target != null ? LIB.files[c.target].pack.name : null; }))).toEqual(['חבילת מהדורות', 'מאגר פרטי']);
  // an edition is a book of its own, never "a parallel version" of the main one that sends a click there
  expect(await page.evaluate(() => LIB.files.filter(f => f.title === 'ספר אחר').map(f => [f.pack.name, f.role || null, f.target ?? null]).sort())).toEqual([['חבילת מהדורות', null, null], ['מאגר פרטי', null, null]].sort());
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר אחר' && !edHidden(f)).path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  await expect(page.locator('#crEd')).toHaveText('חבילת מהדורות');
  await page.locator('#crEd').click();
  await expect(page.locator('#crPop [data-e]')).toHaveCount(2);
  await page.locator('#crPop [data-e]', { hasText: 'נוסח פרטי' }).click();
  await expect(page.locator('#view')).toContainText('תאנית');
  expect(await shown()).toEqual(['מאגר פרטי']);
  // every edition is named by its title alone: the number that tells their paths apart is never shown
  expect(await page.evaluate(() => LIB.files.filter(f => f.title === 'ספר אחר').map(f => f.name))).toEqual(['ספר אחר', 'ספר אחר']);
  // the pool's edition opened by itself — as a search result opens it — stays itself: its own text, no notice, and a
  // click on a passage keeps the user there (it once opened the open pack's book)
  const own = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר אחר' && f.pack.name === 'מאגר פרטי').path);
  await page.goto(READER + '#p=' + encodeURIComponent(own) + '&m=plain');
  await expect(page.locator('#view')).toContainText('תאנית');
  await expect(page.locator('#view .notice')).toHaveCount(0);
  await page.locator('#view p', { hasText: 'תאנית' }).first().click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => LIB.files[ST.bookId].pack.name)).toBe('מאגר פרטי');
  await expect(page.locator('#view')).toContainText('תאנית');
});

test('two editions of a book are one row in the list; its path chooses the edition, and the choice is kept', async ({ page }) => {
  await openPacks(page, [lib.editionsPack]);
  await page.evaluate(() => { S.treeMode = 'cat'; drawTree(); });
  await page.locator('#tree > .tn.dir.cat', { hasText: 'מוסר' }).click();
  const rows = await page.locator('#tree > .kids > .tn').allInnerTexts();
  expect(rows.map(t => t.trim()).filter(t => t.startsWith('כל בו')).length).toBe(1);
  // the edition the library marked first is shown
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'כל בו' && !edHidden(f)).path);
  await page.goto(READER + '#p=' + encodeURIComponent(path));
  await expect(page.locator('#view')).toContainText('אגסית');
  await expect(page.locator('#crEd')).toHaveText('דפוס ונציה');
  // the other one, from the path
  await page.locator('#crEd').click();
  await expect(page.locator('#crPop [data-e]')).toHaveCount(2);
  if (process.env.OK_SHOTS) await page.screenshot({ path: process.env.OK_SHOTS + '/editions.png' });
  await page.locator('#crPop [data-e]', { hasText: 'כתב יד' }).click();
  await expect(page.locator('#view')).toContainText('שזיפית');
  await expect(page.locator('#crEd')).toHaveText('כתב יד');
  // the list now shows that edition, still one row
  expect(await page.evaluate(() => LIB.files.filter(f => f.title === 'כל בו' && !edHidden(f)).map(f => f.pack.edition.name))).toEqual(['כתב יד']);
  await page.reload();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  expect(await page.evaluate(() => LIB.files.filter(f => f.title === 'כל בו' && !edHidden(f)).map(f => f.pack.edition.name))).toEqual(['כתב יד']);
});
