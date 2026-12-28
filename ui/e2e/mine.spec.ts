// האשכול שלי (reader/src/73-mine.ts …): the user's own things in one tab.
// ספרים שהוספתי: a file or a folder is imported (the program keeps a copy, crates/okcore/src/added.rs) or mirrored (read where
// it is); with book packs all of them are in the library's last top folder. ההערות שלי (75-mine-marks.ts, mine/marks.rs):
// a note in a floating window on any words, even one letter, highlights, the list, and marks that follow their words
// when the book's text changes; a mark whose words are gone is kept and said to have lost its place.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const src = join(lib.base, 'האשכול שלי - מקור');
const mirror = join(lib.base, 'האשכול שלי - שיקוף');

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => `שורה מספר ${from + k} של הספר, ובה המילים אבן ${from + k} וגם עץ ${from + k}.`).join('\n');
const book = (title: string, body: string) => `<h1>${title}</h1>\n<h2>פרק א</h2>\n${body}\n`;

test.beforeAll(() => {
  mkdirSync(join(src, 'תיקייה/פנימית'), { recursive: true });
  mkdirSync(mirror, { recursive: true });
  writeFileSync(join(src, 'חידושים.txt'), book('חידושים שלי', lines(1, 60)));
  writeFileSync(join(src, 'תיקייה/ראשון.txt'), book('ספר ראשון', lines(1, 5)));
  writeFileSync(join(src, 'תיקייה/פנימית/שני.txt'), book('ספר שני', lines(1, 5)));
  writeFileSync(join(mirror, 'מכתבים.txt'), book('מכתבים', lines(1, 40)));
  writeFileSync(join(lib.base, 'האשכול שלי - דף בודד.txt'), book('דף בודד', lines(1, 5)));
});
// the engine's data are one for all the tests of the run: each test leaves them as it found them
test.afterEach(async ({ request }) => {
  const info = await api(request, 'added_info');
  for (const name of [...info.dirs, ...info.files.map(f => f.name)].filter(n => !n.includes('/'))) await api(request, 'added_remove', { name });
  for (const m of await api(request, 'mine_marks_all')) { await api(request, 'mine_mark_del', { id: m.id }); }
  // the folders and files a test mirrored are the window's, and the engine keeps a copy of them: it goes too
  await api(request, 'user_put', { t: Date.now(), del: ['@extra', '@mineFiles'] });
  const st = await api(request, 'settings');
  st.roots = [];
  await api(request, 'save_settings', { settings: st });
});

/** the library opens with one book pack, and the answers the folder windows will give */
async function start(page: Page, answers: string[] = []) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(([pack]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-packs', JSON.stringify([pack]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [lib.openPack]);
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
}
/** chooses, in the book shown, the letters `word` (counted without marks and spaces) of the nth line that has them, and opens the menu of chosen words */
async function choose(page: Page, word: string, nth = 0, how: 'mouseup' | 'contextmenu' = 'mouseup') {
  let at: string | null = null;
  // (a book just opened may still be drawn again, which lets the chosen words go: tried until the menu is there)
  await expect(async () => {
  at = await page.evaluate(([word, nth, how]) => {
    let k = 0;
    for (const el of document.querySelectorAll('#content .v[data-i], #content p[data-i]')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let all = '';
      const where: [Text, number][] = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!(n instanceof Text) || n.parentElement?.closest('.vn, sup, i.footnote')) continue;
        for (let i = 0; i < n.data.length; i++) if (/[\p{L}\p{N}]/u.test(n.data.charAt(i))) { all += n.data.charAt(i); where.push([n, i]); }
      }
      const i = all.indexOf(String(word));
      if (i < 0 || k++ !== nth) continue;
      const a = where[i], b = where[i + String(word).length - 1];
      if (!a || !b) return null;
      const r = document.createRange();
      r.setStart(a[0], a[1]); r.setEnd(b[0], b[1] + 1);
      const s = window.getSelection();
      if (!s) return null;
      s.removeAllRanges(); s.addRange(r);
      el.scrollIntoView({ block: 'center' });
      const box = r.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent(how, { bubbles: true, cancelable: true, button: how === 'mouseup' ? 0 : 2, clientX: box.left + 3, clientY: box.top + box.height / 2 }));
      return el.getAttribute('data-i');
    }
    return null;
  }, [word, nth, how] as const);
  expect(at, 'the words ' + word).not.toBeNull();
  await expect(page.locator('#ctx.ctx2')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return Number(at);
}
const open = (page: Page, title: string) => page.evaluate(t => { const f = LIB.files.find(f => f.title === t); if (f) go({ p: f.path }); }, title);

test('imported and mirrored books: listed in the Eshkol, each said to be a copy or a mirror, and all in the last top folder', async ({ page, request }) => {
  await start(page, [join(src, 'חידושים.txt'), join(src, 'תיקייה'), mirror, join(lib.base, 'האשכול שלי - דף בודד.txt') + '|' + join(lib.base, 'אין קובץ כזה.txt')]);
  // the button of the top row opens the tab, at the books
  await page.locator('#tbMine').click();
  await expect(page.locator('.mn .mnsec.sel')).toContainText('ספרים שהוספתי');
  // a file is imported: the program keeps a copy of it
  await page.locator('#mbImpF').click();
  await expect(page.locator('#mbList .mbrow.book', { hasText: 'חידושים שלי' }).locator('.mbhow')).toContainText('עותק בתוכנה');
  expect((await api(request, 'added_info')).files.map(f => f.name)).toEqual(['חידושים.txt']);
  // a folder is imported with its folders
  await page.locator('#mbImpD').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'ספר שני'));
  expect((await api(request, 'added_info')).files.map(f => f.name).sort()).toEqual(['חידושים.txt', 'תיקייה/פנימית/שני.txt', 'תיקייה/ראשון.txt'].sort());
  // a folder is mirrored: nothing is copied
  await page.locator('#mbMirD').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'מכתבים'));
  await expect(page.locator('#mbList .mbrow.dir', { hasText: 'האשכול שלי - שיקוף' }).locator('.mbhow')).toContainText('שיקוף');
  // single files are mirrored; one that is not there is listed as missing, never dropped
  await page.locator('#mbMirF').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'דף בודד'));
  await expect(page.locator('#mbList .mbrow.missing')).toContainText('הקובץ לא נמצא');
  expect((await api(request, 'added_info')).files).toHaveLength(3);
  // with book packs, every book the user added is in ONE top folder, the last
  const cats = await page.evaluate(() => LIB.files.filter(f => !f.pack).map(f => categoryOf(f)));
  expect(new Set(cats)).toEqual(new Set(['ספרים שהוספתי']));
  if (!(await page.locator('#tree').isVisible())) await page.locator('#tbLib').click();
  await expect(page.locator('#tree > .tn.dir.cat').last()).toContainText('ספרים שהוספתי');
  await expect(page.locator('#tree > .tn.dir.cat').last()).toBeVisible();
  // the library's button leads to the Eshkol's books (the Eshkol, a sheet over the page, goes up first)
  await page.evaluate(() => toolSheetClose());
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
  await page.locator('#libMine').click();
  await expect(page.locator('body')).toHaveClass(/tool-open/);
  await expect(page.locator('#mbList')).toBeVisible();
  // the book's details: a name and an author of the user's own
  await page.locator('#mbList .mbrow.book', { hasText: 'חידושים שלי' }).locator('[data-act=more]').click();
  await page.locator('#ctx button', { hasText: 'פרטי הספר' }).click();
  await page.locator('#mdT').fill('חידושי תורה');
  await page.locator('#mdA').fill('פלוני בן פלוני');
  await page.locator('#mdOk').click();
  const row = page.locator('#mbList .mbrow.book', { hasText: 'חידושי תורה' });
  await expect(row).toContainText('פלוני בן פלוני');
  expect(await page.evaluate(() => LIB.byPath.get('ספרים שהוספתי/חידושים.txt')?.title)).toBe('חידושי תורה');
  // a mirrored folder is let go: its books leave the library, the files stay where they are
  await page.locator('#mbList .mbrow.dir', { hasText: 'האשכול שלי - שיקוף' }).locator('[data-act=more]').click();
  await page.locator('#ctx button', { hasText: 'הסרת השיקוף' }).click();
  await page.locator('.okdlg button', { hasText: 'הסרה' }).click();
  await page.waitForFunction(() => !LIB.files.some(f => f.title === 'מכתבים'));
});

test('a note: written in a floating window on words or on one letter, kept by itself, deleted when closed empty, and listed', async ({ page, request }) => {
  await start(page, [join(src, 'חידושים.txt')]);
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbImpF').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'חידושים שלי'));
  await open(page, 'חידושים שלי');
  await expect(page.locator('#content')).toContainText('שורה מספר 1 ');
  // words are chosen, and the menu's "הערה אישית" opens the note's window
  await choose(page, 'אבן3וגם');
  await page.locator('#ctx.ctx2 [data-a="note"]').click();
  const win = page.locator('.unw');
  await expect(win).toHaveCount(1);
  await win.locator('textarea').fill('הערה על האבן השלישית');
  // kept with no save action; the words get a thin dotted line
  await expect.poll(async () => (await api(request, 'mine_marks_all')).map(m => m.note)).toEqual(['הערה על האבן השלישית']);
  const under = page.locator('#content .um.umn');
  await expect(under.first()).toBeVisible();
  expect(await under.evaluateAll(els => els.map(e => e.textContent).join(''))).toBe('אבן 3 וגם');
  // a note on ONE letter (words chosen open the menu by themselves; one letter, by the right click)
  await choose(page, 'ע', 6, 'contextmenu');
  await page.locator('#ctx.ctx2 [data-a="note"]').click();
  await expect(win).toHaveCount(2);
  await win.last().locator('textarea').fill('על אות אחת');
  await expect.poll(async () => (await api(request, 'mine_marks_all')).map(m => m.quote).sort()).toEqual(['אבן 3 וגם', 'ע'].sort());
  // closed empty = deleted
  await win.last().locator('textarea').fill('');
  await win.last().locator('[data-a="close"]').click();
  await expect(win).toHaveCount(1);
  await expect.poll(async () => (await api(request, 'mine_marks_all')).length).toBe(1);
  // the window stays while the text is scrolled, and waits at the edge when its words are out of sight
  await page.evaluate(() => { const el = document.querySelector('#content [data-i]:last-of-type') ?? document.querySelector('#content'); [...document.querySelectorAll('#content [data-i]')].pop()?.scrollIntoView(); void el; });
  await expect(win).toHaveClass(/edge/);
  await expect(win).toBeVisible();
  await win.locator('.unwh').click();   // a click on a waiting window goes back to its words
  await expect(win).not.toHaveClass(/edge/);
  await win.locator('[data-a="close"]').click();
  await expect(win).toHaveCount(0);
  // after the program starts again the line is there, and a click on the words opens the note
  await page.reload();
  await page.waitForFunction(() => LIB.ready);
  await expect(page.locator('#content .um.umn').first()).toBeVisible();
  await page.locator('#content .um.umn').first().click();
  await expect(win.locator('textarea')).toHaveValue('הערה על האבן השלישית');
  await win.locator('[data-a="close"]').click();
  // a highlight is a mark with a colour and no line under it; the eraser takes it away
  await choose(page, 'עץ5');
  await page.locator('#ctx.ctx2 [data-col]').first().click();
  await expect(page.locator('#content mark.um.umh')).toHaveText('עץ 5');
  await expect.poll(async () => (await api(request, 'mine_marks_all')).length).toBe(2);
  // the list: both, by book; the quick filters; the search in the notes' words
  await page.evaluate(() => mineOpen('marks'));
  await expect(page.locator('.mlrow')).toHaveCount(2);
  await expect(page.locator('.mlh')).toContainText('חידושים שלי');
  await page.locator('#mlKind [data-k="hl"]').click();
  await expect(page.locator('.mlrow')).toHaveCount(1);
  await expect(page.locator('.mlrow .mlq')).toHaveText('עץ 5');
  await page.locator('#mlKind [data-k="note"]').click();
  await expect(page.locator('.mlrow .mln')).toHaveText('הערה על האבן השלישית');
  await page.locator('#mlKind [data-k=""]').click();
  await page.locator('#mlQ').fill('השלישית');
  await expect(page.locator('.mlrow')).toHaveCount(1);
  await page.locator('#mlQ').fill('');
  await expect(page.locator('.mlrow')).toHaveCount(2);
  // the note is changed in the list itself
  await page.locator('.mlrow .mln').click();
  await page.locator('.mlrow textarea').fill('הערה מתוקנת');
  await page.locator('#mlQ').focus();
  await expect(page.locator('.mlrow .mln')).toHaveText('הערה מתוקנת');
  // deleted, and brought back
  await page.locator('.mlrow.note [data-act=more]').click();
  await page.locator('#ctx button', { hasText: 'מחיקה' }).click();
  await expect(page.locator('.mlrow')).toHaveCount(1);
  await page.locator('#umUndo button').click();
  await expect(page.locator('.mlrow')).toHaveCount(2);
  // a click on a row goes to its words in the book
  await page.locator('.mlrow.note .mlq').click();
  await expect(page.locator('#content .um.umn').first()).toBeVisible();
});

test('a mark follows its words when the book changes; one whose words are gone is kept, said to have lost its place, and attached anew', async ({ page, request }) => {
  const file = join(mirror, 'מכתבים.txt');
  writeFileSync(file, book('מכתבים', lines(1, 40)));
  await start(page, [mirror]);
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbMirD').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'מכתבים'));
  await open(page, 'מכתבים');
  await expect(page.locator('#content')).toContainText('שורה מספר 1 ');
  const was = await choose(page, 'אבן20וגם');
  await page.locator('#ctx.ctx2 [data-a="note"]').click();
  await page.locator('.unw textarea').fill('על שורה עשרים');
  await page.locator('.unw [data-a="close"]').click();
  await choose(page, 'אבן7וגם');
  await page.locator('#ctx.ctx2 [data-a="note"]').click();
  await page.locator('.unw textarea').fill('על שורה שבע');
  await page.locator('.unw [data-a="close"]').click();
  await expect.poll(async () => (await api(request, 'mine_marks_all')).length).toBe(2);
  // the file changes: lines are added before line 20, and line 7 is written anew
  const text = lines(1, 40).split('\n');
  text[6] = 'כאן נכתב משהו אחר לגמרי.';
  text.splice(10, 0, 'שורה חדשה ראשונה.', 'שורה חדשה שנייה.', 'שורה חדשה שלישית.');
  writeFileSync(file, book('מכתבים', text.join('\n')));
  // (the book is read again slowly, and the page changes meanwhile: the notes wait for the text of now, never lost from the view)
  await page.route('**/api/book_open', async r => { await new Promise(done => setTimeout(done, 700)); await r.continue(); });
  await page.evaluate(() => mineRescan(false));
  // the note of line 20 is on its words, three lines further
  await expect(page.locator(`#content [data-i="${was + 3}"] .um.umn`)).toHaveText('אבן 20 וגם');
  await expect.poll(async () => (await api(request, 'mine_marks_all')).map(m => [m.note, m.lost]).sort()).toEqual([['על שורה עשרים', false], ['על שורה שבע', true]].sort());
  // the other is kept and listed as one that lost its place
  await page.evaluate(() => mineOpen('marks'));
  const lost = page.locator('.mlrow.lost');
  await expect(lost).toContainText('על שורה שבע');
  await expect(lost).toContainText('המקום השתנה');
  await page.locator('#mlKind [data-k="lost"]').click();
  await expect(page.locator('.mlrow')).toHaveCount(1);
  // attached to other words
  await lost.locator('[data-act=more]').click();
  await page.locator('#ctx button', { hasText: 'הצמדה למילים אחרות' }).click();
  await expect(page.locator('#umAttach')).toBeVisible();
  await expect(page.locator('#content')).toContainText('כאן נכתב משהו אחר');
  await choose(page, 'משהואחר');
  await page.locator('#ctx.ctx2 [data-a="note"]').click();
  await expect(page.locator('#umAttach')).toHaveCount(0);
  await expect.poll(async () => (await api(request, 'mine_marks_all')).filter(m => m.note === 'על שורה שבע').map(m => [m.quote, m.lost])).toEqual([['משהו אחר', false]]);
  // the folder is let go, so the next test starts clean
  rmSync(file);
  writeFileSync(file, book('מכתבים', lines(1, 40)));
});

test('the notes and highlights an older version kept in the settings are taken in once', async ({ page, request }) => {
  await start(page, [join(src, 'חידושים.txt')]);
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbImpF').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'חידושים שלי'));
  await page.evaluate(() => {
    S.notes = { 'ספרים שהוספתי/חידושים.txt': { i3: [{ text: 'אבן 2', color: '#fde047', t: 1 }, { quote: 'עץ 2', note: 'הערה ישנה', t: 2 }] } };
    save();
  });
  await page.reload();
  await page.waitForFunction(() => LIB.ready);
  await expect.poll(async () => (await api(request, 'mine_marks_all')).map(m => m.quote).sort()).toEqual(['אבן 2', 'עץ 2'].sort());
  // the window empties its own copy when the engine's answer reaches it, a moment after the engine has the marks
  await expect.poll(() => page.evaluate(() => Object.keys(S.notes || {}).length)).toBe(0);
  await open(page, 'חידושים שלי');
  await expect(page.locator('#content mark.um.umh')).toHaveText('אבן 2');
  await expect(page.locator('#content .um.umn')).toHaveText('עץ 2');
});

test('the logo of the bar of sections folds it to its icons and opens it again, and the choice is kept', async ({ page }) => {
  await start(page);
  await page.locator('#tbMine').click();
  const nav = page.locator('.mn .mnnav'), fold = page.locator('#mnFold');
  const wide = (await nav.boundingBox())?.width ?? 0;
  // under the mouse the cluster gives its place to the bar's icon
  // (its tip is read before the mouse comes: under the mouse the program's own tip holds the title)
  await expect(fold).toHaveAttribute('title', 'כיווץ סרגל הצד');
  await expect(fold.locator('svg.own')).toHaveCSS('opacity', '1');
  await fold.hover();
  await expect(fold.locator('svg.fold')).toHaveCSS('opacity', '1');
  await expect(fold.locator('svg.own')).toHaveCSS('opacity', '0');
  // folded: only the icons, a section's name is its tip, and the sections still work
  // (it slides there, its width passing through the sizes between, and no icon moves from its place)
  const icon = async (): Promise<number> => Math.round((await nav.locator('.mnsec[data-sec=marks] svg').boundingBox())?.x ?? 0);
  const at = await icon();
  await nav.evaluate(n => { n.addEventListener('transitionrun', e => { if (e instanceof TransitionEvent && e.target === n && e.propertyName === 'width') n.dataset['slid'] = '1'; }); });
  await fold.click();
  await expect(page.locator('.mn')).toHaveClass(/fold/);
  await expect.poll(async () => (await nav.boundingBox())?.width ?? 0).toBeLessThan(wide / 2);
  await expect(nav).toHaveAttribute('data-slid', '1');
  expect(await icon()).toBe(at);
  await expect(nav.locator('.mnsec[data-sec=marks] span')).toBeHidden();
  await expect(nav.locator('.mnsec[data-sec=marks]')).toHaveAttribute('title', 'ההערות שלי');
  await nav.locator('.mnsec[data-sec=marks]').click();
  await expect(page.locator('.mnhead h2')).toHaveText('ההערות שלי');
  await expect(page.locator('.mn')).toHaveClass(/fold/);
  expect(await page.evaluate(() => S.mineFold)).toBe(true);
  // and open again
  await page.locator('#mnFold').click();
  await expect(page.locator('.mn')).not.toHaveClass(/fold/);
  await expect(nav.locator('.mnsec[data-sec=marks] span')).toBeVisible();
  expect(await page.evaluate(() => S.mineFold)).toBe(false);
});

test('"הוספה למחברת" is one row: the row adds to the notebook used last, the arrow at its end lists the notebooks and the books being written', async ({ page, request }) => {
  await start(page, [join(src, 'חידושים.txt')]);
  const first = await api(request, 'mine_doc_put', { kind: 'notebook', title: 'מחברת ראשונה' });
  const second = await api(request, 'mine_doc_put', { kind: 'notebook', title: 'מחברת שנייה' });
  await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור בכתיבה' });
  const text = async (id: number) => (await api(request, 'mine_doc_get', { id })).body;
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbImpF').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'חידושים שלי'));
  await open(page, 'חידושים שלי');
  await expect(page.locator('#content')).toContainText('שורה מספר 1 ');
  // one row, with an arrow at its end; no second row for another notebook
  await choose(page, 'אבן3וגם');
  const row = page.locator('#ctx.ctx2 > [data-a="clip"]');
  await expect(row).toHaveCount(1);
  await expect(page.locator('#ctx.ctx2 [data-a="clipto"]')).toHaveCount(0);
  await expect(page.locator('#ctx.ctx2 button', { hasText: 'מחברת אחרת' })).toHaveCount(0);
  // the arrow lists every notebook, the books being written and a new notebook, and one of them takes the words
  await row.locator('.ctxmore').hover();
  const sub = page.locator('#ctxSub');
  await expect(sub.locator('button')).toHaveCount(4);
  expect((await sub.locator('button').allTextContents()).slice(0, 2).sort()).toEqual(['מחברת ראשונה', 'מחברת שנייה']);
  await expect(sub.locator('button').nth(2)).toHaveText('חיבור בכתיבה');
  await expect(sub.locator('button').nth(3)).toHaveText('מחברת חדשה…');
  await expect(sub.locator('.ctxh')).toHaveText(['מחברות', 'חיבורים']);
  await sub.locator('button', { hasText: 'מחברת שנייה' }).click();
  await expect(page.locator('#ctx')).toBeHidden();
  await expect.poll(() => text(second.id)).toContain('אבן 3');
  expect(await text(first.id)).not.toContain('אבן');
  // from now the row itself adds to that notebook, and says so
  await choose(page, 'עץ5');
  await expect(row).toContainText('מחברת שנייה');
  await row.locator('span').click();
  await expect.poll(() => text(second.id)).toContain('עץ 5');
  expect(await text(first.id)).not.toContain('עץ');
  // a click on the arrow opens the list too
  await choose(page, 'אבן7');
  await row.locator('.ctxmore').click();
  await sub.locator('button', { hasText: 'מחברת ראשונה' }).click();
  await expect.poll(() => text(first.id)).toContain('אבן 7');
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
});
