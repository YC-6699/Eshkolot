// האשכול שלי, the writing (reader/src/76-mine-docs.ts, 78-mine-write.ts, 79-mine-kept.ts; the editor ui/src/write; the
// engine crates/okcore/src/mine): a notebook and a book are documents of the editor, each in a tab of its own, saved by
// themselves. A book has several texts tied to its main one: notes with a mark, a commentary by its opening words. A
// document leaves the program as a Word file and comes in from one, is shown in the library as a book with its
// commentary beside it, is written ON a book of the library whose text stays as it is, and is laid out on pages,
// its notes at the foot of the page of their mark.
import { test, expect, type APIRequestContext, type FrameLocator, type Page } from '@playwright/test';
import { existsSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
// the engine's data are one for all the tests of the run: each test leaves them as it found them
test.afterEach(async ({ request }) => {
  for (const p of await api(request, 'mine_docs_published')) await api(request, 'mine_doc_unpublish', { id: p.id });
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
  for (const m of await api(request, 'mine_marks_all')) await api(request, 'mine_mark_del', { id: m.id });
});

/** the library opens with one book pack, and the answers the file windows will give */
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
/** the editor of the document shown */
async function editor(page: Page): Promise<FrameLocator> {
  const fr = page.frameLocator('iframe.wrFrame >> visible=true');
  await fr.locator('.ProseMirror').waitFor();
  return fr;
}
/** chooses words of a paragraph of the main text, by their numbers */
async function words(fr: FrameLocator, par: number, from: number, to: number) {
  await fr.locator('body').evaluate((_, [par, from, to]) => {
    const p = document.querySelectorAll('.ProseMirror > section.ws-main > p')[par];
    const tn = p ? [...p.childNodes].find(n => n.nodeType === 3) : null;
    if (!(tn instanceof Text)) throw new Error('no text in paragraph ' + par);
    const ws = [...tn.data.matchAll(/\S+/g)];
    const a = ws[from], b = ws[to];
    if (!a || !b) throw new Error('no such words');
    const r = document.createRange();
    r.setStart(tn, a.index); r.setEnd(tn, b.index + b[0].length);
    const s = getSelection();
    if (s) { s.removeAllRanges(); s.addRange(r); }
  }, [par, from, to] as const);
}
const saved = async (request: APIRequestContext, id: number, has: string) => expect(async () => { expect((await api(request, 'mine_doc_get', { id })).body).toContain(has); }).toPass({ timeout: 15000 });

const t = (s: string) => ({ type: 'text', text: s });
const p = (kids: unknown[]) => ({ type: 'paragraph', attrs: { align: '', style: '', indent: 0 }, content: kids });
/** a book of three chapters: every paragraph has words a commentary is written on, every other one a note */
function longBook() {
  const main: unknown[] = [{ type: 'toc' }], notes: unknown[] = [], dhs: unknown[] = [];
  let n = 0, a = 0;
  ['פרק ראשון', 'פרק שני', 'פרק שלישי'].forEach((name, c) => {
    main.push({ type: 'heading', attrs: { level: 1, align: '', style: '', indent: 0, id: 'h' + c }, content: [t(name)] });
    for (let i = 1; i <= 9; i++) {
      n++;
      const kids: unknown[] = [t(`פסקה מספר ${n} של הטקסט הראשי. `), { type: 'text', text: 'מילים לפירוש', marks: [{ type: 'dh', attrs: { aid: 'd' + n, sid: 'c1' } }] }, t(' ' + 'משפט מילוי לניסיון של עימוד העמודים בתוכנה. '.repeat(3 + (n % 4)))];
      dhs.push({ type: 'note', attrs: { aid: 'd' + n }, content: [p([t(`פירוש מספר ${n}: ` + 'דברי הפירוש נמשכים כאן לאורך כמה שורות. '.repeat(1 + (n % 3)))])] });
      if (n % 2) { a++; kids.push({ type: 'fnref', attrs: { aid: 'a' + a, sid: 'n1' } }); notes.push({ type: 'note', attrs: { aid: 'a' + a }, content: [p([t(`הערה מספר ${a}. ` + 'מילות ההערה לניסיון. '.repeat(1 + (a % 5)))])] }); }
      kids.push(t(' סוף הפסקה.'));
      main.push(p(kids));
    }
  });
  return { v: 1, styles: {}, doc: { type: 'doc', content: [
    { type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: main },
    { type: 'stream', attrs: { id: 'n1', kind: 'notes', name: 'הערות', mark: 'num', restart: 'chapter', place: 'foot' }, content: notes },
    { type: 'stream', attrs: { id: 'c1', kind: 'dh', name: 'ביאור', mark: 'none', at: 'below' }, content: dhs },
  ] } };
}

test('a book is written in a tab of its own: saved by itself, with a numbered note and a commentary by its opening words', async ({ page, request }) => {
  await start(page);
  await page.locator('#tbMine').click();
  await page.locator('.mnsec[data-sec=write]').click();
  await page.locator('#dcNew').click();
  await page.locator('#nwName').fill('חיבור לבדיקה');
  await page.locator('#nwBlank').click();
  const fr = await editor(page);
  const id = (await api(request, 'mine_docs', { kind: 'book' }))[0]?.id ?? 0;
  expect(id).toBeGreaterThan(0);
  await fr.locator('.ProseMirror').click();
  await page.keyboard.type('פסקה מספר 1 של הטקסט הראשי, עם כמה מילים.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('פסקה מספר 2 של הטקסט הראשי, עם עוד מילים.');
  await saved(request, id, 'פסקה מספר 2');
  // a note with a mark, at the cursor
  await page.keyboard.press('Control+Alt+f');
  await expect(fr.locator('section.ws-notes .wnote')).toHaveCount(1);
  await page.keyboard.type('זו הערה על הפסקה השנייה.');
  await page.keyboard.press('Escape');
  await expect(fr.locator('section.ws-main .wfn, section.ws-main [data-aid]').first()).toBeVisible();
  // a commentary on chosen words: they open it, with no mark in the text
  await words(fr, 0, 0, 2);
  await page.keyboard.press('Control+Alt+d');
  await expect(fr.locator('section.ws-dh .wnote')).toHaveCount(1);
  await page.keyboard.type('דברי הביאור על המילים הראשונות.');
  await page.keyboard.press('Escape');
  await expect(fr.locator('section.ws-dh .wnote').first()).toHaveAttribute('data-lemma', /פסקה מספר 1/);
  await saved(request, id, 'דברי הביאור על המילים הראשונות');
  const body = JSON.parse((await api(request, 'mine_doc_get', { id })).body);
  expect(body.doc.content.map((s: { attrs: { kind: string } }) => s.attrs.kind)).toEqual(['main', 'notes', 'dh']);
  // the tab closed and the document opened again from the list: all of it is there
  await page.evaluate(id => writeClose(id), id);
  await page.evaluate(() => mineOpen('write'));
  await page.locator('#dcList .mdrow', { hasText: 'חיבור לבדיקה' }).click();
  const again = await editor(page);
  await expect(again.locator('section.ws-notes .wnote')).toContainText('זו הערה על הפסקה השנייה.');
  await expect(again.locator('section.ws-dh .wnote')).toContainText('דברי הביאור על המילים הראשונות.');
});

test('the numbers of the notes and the opening words of a commentary follow every change of the text', async ({ page, request }) => {
  const { id } = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור ממוספר', body: JSON.stringify(longBook()) });
  await start(page);
  await page.evaluate(id => go({ write: String(id) }), id);
  const fr = await editor(page);
  const marks = () => fr.locator('body').evaluate(() => [...document.querySelectorAll('section.ws-main [data-n]')].map(e => e.getAttribute('data-n')).join(' '));
  const notes = () => fr.locator('body').evaluate(() => [...document.querySelectorAll('section.ws-notes .wnote')].map(e => e.getAttribute('data-n') ?? '-').join(' '));
  // three chapters, the notes numbered anew in each
  const first = '1 2 3 4 5 1 2 3 4 1 2 3 4 5';
  await expect.poll(marks).toBe(first);
  await expect.poll(notes).toBe(first);
  // typing inside a paragraph: every number stays drawn, in the text and at its note
  await words(fr, 1, 0, 0);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type(' מילים שנוספו לפסקה ');
  await expect(fr.locator('section.ws-main > p').nth(1)).toContainText('מילים שנוספו לפסקה');
  await expect.poll(marks).toBe(first);
  await expect.poll(notes).toBe(first);
  // typing inside the words a commentary opens with: its opening words are these words
  await fr.locator('body').evaluate(() => {
    const m = document.querySelector('section.ws-main span.wdh[data-aid="d1"]');
    const tn = m?.firstChild;
    if (!(tn instanceof Text)) throw new Error('no commentary words');
    const r = document.createRange();
    r.setStart(tn, 2); r.collapse(true);
    const sel = getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(r); }
  });
  await page.keyboard.type('XY');
  await expect(fr.locator('section.ws-dh .wnote').first()).toHaveAttribute('data-lemma', /XY/);
  // a note more in the first chapter: the numbers after it move on, and only in that chapter
  await words(fr, 1, 1, 1);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+Alt+f');
  await page.keyboard.type('הערה שנוספה.');
  await page.keyboard.press('Escape');
  const more = '1 2 3 4 5 6 1 2 3 4 1 2 3 4 5';
  await expect.poll(marks).toBe(more);
  await expect.poll(notes).toBe(more);
  // the mark of the new note deleted, and brought back by the undo: the numbers follow both ways
  await fr.locator('body').evaluate(() => {
    const m = document.querySelectorAll('section.ws-main [data-n]')[1];
    if (!m) throw new Error('no mark');
    const r = document.createRange();
    r.selectNode(m);
    const sel = getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(r); }
  });
  await page.keyboard.press('Delete');
  await expect.poll(marks).toBe(first);
  await page.keyboard.press('Control+z');
  await expect.poll(marks).toBe(more);
  await expect.poll(notes).toBe(more);
});

test('typing that never rests is still saved, and a save over a text another window wrote keeps that text', async ({ page, request }) => {
  const { id } = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור נשמר', body: JSON.stringify(longBook()) });
  await start(page);
  // saved a second after the last change, so the longest wait is four seconds
  await page.evaluate(() => { S.wrSave = 1; save(); });
  await page.evaluate(id => go({ write: String(id) }), id);
  const fr = await editor(page);
  await words(fr, 1, 0, 0);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type(' תחילת ההקלדה ');
  const kept = async () => (await api(request, 'mine_doc_get', { id })).body;
  // a key every 300 ms for seven seconds: the text never rests for a second
  for (let i = 0; i < 23; i++) { await page.keyboard.type('א'); await page.waitForTimeout(300); }
  expect(await kept()).toContain('תחילת ההקלדה');
  // another window saves the document meanwhile; the next save of this one goes over it, and that text stays a version
  await expect.poll(kept, { timeout: 8000 }).toContain('א'.repeat(23));
  const other = longBook();
  await api(request, 'mine_doc_put', { id, body: JSON.stringify({ ...other, note: 'מהחלון האחר' }) });
  await page.keyboard.type(' סיום ההקלדה');
  await expect.poll(kept, { timeout: 8000 }).toContain('סיום ההקלדה');
  const vers = await api(request, 'mine_doc_vers', { id });
  const v = vers.find(x => x.label === 'לפני שמירה מחלון אחר');
  expect(v).toBeTruthy();
  expect(JSON.stringify(await api(request, 'mine_doc_ver', { id: v?.id ?? 0 }))).toContain('מהחלון האחר');
});

test('a backup the program keeps lists the documents by keys, and their text comes back from it', async ({ page, request }) => {
  const { id } = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור לגיבוי', body: JSON.stringify(longBook()) });
  await start(page);
  const made = await page.evaluate(() => bkKeep('בדיקת גיבוי', false));
  try {
    const text = (await api(request, 'settings_backup_read', { name: made.name })).text;
    const docs: { keys?: string[]; rows?: unknown[] } = JSON.parse(text).extra.docs;
    // the document itself is not in the backup's text: the engine keeps it, once
    expect(docs.keys).toHaveLength(1);
    expect(docs.rows).toBeUndefined();
    expect(text).not.toContain('של הטקסט הראשי');
    // the document changed since, and the backup's part is put back: the text of then, the text of now a version
    await api(request, 'mine_doc_put', { id, body: JSON.stringify({ ...longBook(), note: 'נכתב אחרי הגיבוי' }) });
    await page.evaluate(v => BK_EXTRA.find(x => x.id === 'docs')?.apply(v), docs);
    expect((await api(request, 'mine_doc_get', { id })).body).not.toContain('נכתב אחרי הגיבוי');
    expect((await api(request, 'mine_doc_vers', { id })).some(v => v.label === 'לפני שחזור הגיבוי')).toBe(true);
  } finally {
    await api(request, 'settings_backup_remove', { name: made.name });
  }
});

test('a document is laid out on pages: each note and each commentary at the foot of the page of its words, and the pages go out to be printed', async ({ page, request }) => {
  await start(page);
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור לעימוד', body: JSON.stringify(longBook()) });
  await page.evaluate(id => writeOpen(id, 'חיבור לעימוד'), made.id);
  const fr = await editor(page);
  await fr.locator('#wrail [data-p="pages"]').click();
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  const pages = await fr.locator('body').evaluate(() => [...document.querySelectorAll('#wpgPages .wpg-page')].map(pg => {
    const body = pg.querySelector('.wpg-body');
    let low = 0;
    if (body) for (const el of body.querySelectorAll('*')) { const q = el.getBoundingClientRect(); if (q.height && q.bottom > low) low = q.bottom; }
    return {
      over: body ? Math.round(low - body.getBoundingClientRect().bottom) : 999,
      marks: [...pg.querySelectorAll('.wpg-main .pfn')].map(x => x.textContent).join(','),
      notes: [...pg.querySelectorAll('.wpg-area.notes .pnl')].map(x => x.textContent).join(','),
      dh: pg.querySelectorAll('.wpg-area.dh .pdl').length,
      lemmas: (pg.querySelector('.wpg-main')?.textContent ?? '').split('מילים לפירוש').length - 1,
    };
  }));
  expect(pages.length).toBeGreaterThan(3);
  for (const pg of pages) {
    // nothing runs out of its page, and a page's notes are those of the marks on it
    expect(pg.over).toBeLessThanOrEqual(1);
    expect(pg.notes).toBe(pg.marks);
  }
  // every note and every piece of the commentary is on some page
  expect(pages.reduce((s, pg) => s + (pg.marks ? pg.marks.split(',').length : 0), 0)).toBe(14);
  expect(pages.reduce((s, pg) => s + pg.dh, 0)).toBeGreaterThanOrEqual(27);
  // the notes are numbered anew in every chapter
  expect(pages.map(pg => pg.marks).join(',').split(',').filter(m => m === '1')).toHaveLength(3);
  // the table of contents names the page each chapter begins on
  const toc = await fr.locator('#wpgPages .ptoc .ptn').allTextContents();
  expect(toc).toHaveLength(3);
  expect(toc.every(x => x.trim().length > 0)).toBe(true);
  // another paper: the pages are set again
  await fr.locator('#wpane [data-sec="page"] > summary').click();
  await fr.locator('#wpane [data-p="c:paper"]').selectOption('a5');
  await expect(async () => { expect(await fr.locator('#wpgPages .wpg-page').count()).toBeGreaterThan(pages.length); }).toPass({ timeout: 60000 });
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  // to the printer: the pages are handed to the window, which prints them from a box only printing shows
  await page.evaluate(() => { window.print = () => undefined; });
  await fr.locator('#wpane [data-out="print"]').click();
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy)).toBe(true);
  await page.locator('#prGo').click();
  await expect(async () => { expect(await page.evaluate(() => PRINTW.last?.pages ?? 0)).toBeGreaterThan(pages.length); }).toPass();
  expect(await page.evaluate(() => PRINTW.last)).toMatchObject({ how: 'print', w: 148, h: 210 });
  await expect(page.locator('#wrPrintBox')).toHaveCount(0);
  // back to the writing; the paper chosen is kept with the document
  await page.keyboard.press('Escape');
  await expect(fr.locator('#wpages')).toHaveCount(0);
  await saved(request, made.id, '"paper":"a5"');
});

test('a document goes out as a Word file and a Word file comes in as a document, with its notes', async ({ page, request }) => {
  const out = join(lib.base, 'האשכול שלי - חיבור.docx');
  rmSync(out, { force: true });
  await start(page, [out, out]);
  // its first paragraph has a space before it and a height of lines of its own
  const book = longBook();
  const first = book.doc.content[0]?.content[2];
  if (!first || typeof first !== 'object' || !('attrs' in first) || typeof first.attrs !== 'object' || first.attrs === null) throw new Error('no first paragraph');
  Object.assign(first.attrs, { fmt: { b: 2, l: 2.4 } });
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור ל־Word', body: JSON.stringify(book) });
  await page.locator('#tbMine').click();
  await page.locator('.mnsec[data-sec=write]').click();
  await page.locator('#dcList .mdrow', { hasText: 'חיבור ל־Word' }).locator('.mbmore').click();
  // the file is written in a font that is not the editor's own
  await page.evaluate(() => { S.wrFont = 'Noto Serif Hebrew'; });
  await page.locator('#ctx button', { hasText: 'ייצוא ל־Word' }).click();
  // (a book of several texts: the way Word itself arranges them, mine-pair.spec.ts has the others)
  await page.locator('.wwask [data-k="word"]').click();
  await expect(async () => { expect(existsSync(out) && statSync(out).size > 2000).toBe(true); }).toPass();
  await page.evaluate(() => { delete S.wrFont; });
  // the file read back: a new document, the file itself untouched
  const size = statSync(out).size;
  await page.locator('#dcNew').click();
  await page.locator('#dcWord').click();
  const fr = await editor(page);
  // it looks as the file does: the file's font and size are the document's usual style, whatever the editor's are
  const look = await fr.locator('section.ws-main > p').first().evaluate(p => { const c = getComputedStyle(p); return { font: c.fontFamily, px: parseFloat(c.fontSize), own: getComputedStyle(document.documentElement).getPropertyValue('--wfont') }; });
  expect(look.font).toMatch(/^"?Noto Serif Hebrew"?,/);
  expect(look.own).not.toContain('Noto Serif Hebrew');
  expect(Math.abs(look.px - 13 * 96 / 72)).toBeLessThan(0.1);
  // and a paragraph that is not as the others of its style keeps what it has of its own
  const pars = await fr.locator('section.ws-main > p', { hasText: /פסקה מספר [12] של/ }).evaluateAll(ps => ps.slice(0, 2).map(p => { const c = getComputedStyle(p); return { top: parseFloat(c.marginTop) / parseFloat(c.fontSize), line: parseFloat(c.lineHeight) / parseFloat(c.fontSize), fmt: p.getAttribute('data-fmt') }; }));
  expect(pars[0]?.fmt).toBe('{"b":2,"l":2.4}');
  expect(Math.abs((pars[0]?.top ?? 0) - 2)).toBeLessThan(0.02);
  expect(Math.abs((pars[0]?.line ?? 0) - 2.4)).toBeLessThan(0.02);
  expect(pars[1]?.fmt).toBeNull();
  expect(pars[1]?.top ?? 9).toBeLessThan(0.02);
  await expect(fr.locator('section.ws-main h1')).toHaveText(['פרק ראשון', 'פרק שני', 'פרק שלישי', 'ביאור']);
  await expect(fr.locator('section.ws-notes .wnote')).toHaveCount(14);
  await expect(fr.locator('section.ws-notes .wnote').first()).toContainText('הערה מספר 1.');
  expect(statSync(out).size).toBe(size);
  const docs = await api(request, 'mine_docs', { kind: 'book' });
  expect(docs.map(d => d.title).sort()).toEqual(['האשכול שלי - חיבור', 'חיבור ל־Word'].sort());
  expect(docs.find(d => d.id === made.id)?.words).toBeGreaterThan(500);
  rmSync(out, { force: true });
});

test('a book the user wrote goes out as a library file, which the program reads as a pack of its books', async ({ page, request }) => {
  const out = join(lib.base, 'חיבור לחבר.eshkolot');
  rmSync(out, { force: true });
  await start(page, [out]);
  await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור לחבר', author: 'פלוני', body: JSON.stringify(longBook()) });
  await page.locator('#tbMine').click();
  await page.locator('.mnsec[data-sec=write]').click();
  await page.locator('#dcList .mdrow', { hasText: 'חיבור לחבר' }).locator('.mbmore').click();
  await page.locator('#ctx button', { hasText: 'ייצוא כקובץ ספרייה' }).click();
  await expect(async () => { expect(existsSync(out) && statSync(out).size > 2000).toBe(true); }).toPass();
  expect(existsSync(out + '.part')).toBe(false);
  // the file is a pack: the book, and the commentary written on it
  const pack: { books: { title: string }[] } = await api(request, 'pack_open', { path: out });
  expect(pack.books.map(b => b.title).sort()).toEqual(['ביאור על חיבור לחבר', 'חיבור לחבר'].sort());
  // the file stays where it is: the engine keeps a pack it read open, and Windows deletes no open file
});

test('a document is shown in the library as a book, its commentary beside it, and taken out again', async ({ page, request }) => {
  await start(page);
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור לספרייה', author: 'פלוני', body: JSON.stringify(longBook()) });
  await page.locator('#tbMine').click();
  await page.locator('.mnsec[data-sec=write]').click();
  const row = page.locator('#dcList .mdrow', { hasText: 'חיבור לספרייה' });
  await row.locator('.mbmore').click();
  await page.locator('#ctx button', { hasText: 'הצגה בספרייה כספר' }).click();
  const main = 'ספרים שהוספתי/החיבורים שלי/חיבור לספרייה/חיבור לספרייה.txt';
  await page.waitForFunction(path => LIB.byPath.has(path), main);
  await expect(row.locator('.mdlib')).toBeVisible();
  // the commentary is a book of its own, tied to the main one as its commentary
  const kids = await page.evaluate(path => { const f = LIB.byPath.get(path); return f ? childMetas(f).map(c => c?.label ?? '') : []; }, main);
  expect(kids).toEqual(['ביאור על חיבור לספרייה']);
  expect(await page.evaluate(path => S.mineMeta?.[path]?.author, main)).toBe('פלוני');
  // the book as the reader shows it
  await row.locator('.mbmore').click();
  await page.locator('#ctx button', { hasText: 'פתיחת הספר שבספרייה' }).click();
  await expect(page.locator('#content')).toContainText('פסקה מספר 1 של הטקסט הראשי');
  // changed and shown again: the book in the library is the document of now
  const body = longBook();
  body.doc.content[0]?.content.push(p([t('פסקה שנוספה אחרי ההצגה בספרייה.')]));
  await api(request, 'mine_doc_put', { id: made.id, body: JSON.stringify(body) });
  await page.evaluate(id => writePublish(id), made.id);
  await page.evaluate(() => mineOpen('write'));
  // taken out: the books leave the library, the document stays
  await row.locator('.mbmore').click();
  await page.locator('#ctx button', { hasText: 'הסרה מהספרייה' }).click();
  await page.locator('.okdlg button', { hasText: 'הסרה מהספרייה' }).click();
  await page.waitForFunction(path => !LIB.byPath.has(path), main);
  expect(await page.evaluate(() => LIB.files.filter(f => f.path.includes('החיבורים שלי')).length)).toBe(0);
  expect((await api(request, 'mine_docs', { kind: 'book' })).map(d => d.title)).toEqual(['חיבור לספרייה']);
});

test('writing on a book of the library: its text stays as it is, and the note the user wrote on it comes in on its words', async ({ page, request }) => {
  await start(page);
  const book = await page.evaluate(async () => {
    const f = LIB.files.find(x => x.pack && x.supported && !/\.pdf$/i.test(x.name));
    if (!f) throw new Error('no book');
    const b = await loadBook(f.id);
    const at = b.E.findIndex((e: { html?: string }) => (e.html ?? '').replace(/<[^>]+>/g, '').trim().split(/\s+/).length > 6);
    const div = document.createElement('div');
    div.innerHTML = b.E[at].html;
    return { path: f.path, title: f.title || f.name, i: at, raw: b.E[at].raw as number, text: div.textContent ?? '' };
  });
  const ws = book.text.split(/\s+/).filter(Boolean);
  const quote = ws.slice(2, 5).join(' ');
  await api(request, 'mine_mark_put', { id: 0, book: book.path, title: book.title, k: '', i: book.raw, place: book.title, quote, pre: ws.slice(0, 2).join(' ') + ' ', post: '', note: 'הערה אישית על המילים האלה.', lost: false, t: Date.now(), mt: Date.now() });
  await page.locator('#tbMine').click();
  await page.locator('.mnsec[data-sec=write]').click();
  await page.locator('#dcNew').click();
  await page.locator('#dcOnBook').click();
  await page.locator('#wbB').fill(book.title);
  await page.locator('#wbL button').first().waitFor();
  await page.evaluate(title => { const bs = [...document.querySelectorAll<HTMLElement>('#wbL button')]; (bs.find(x => x.querySelector('b')?.textContent === title) ?? bs[0])?.click(); }, book.title);
  await page.locator('#wbM').check();
  await page.locator('#wbOk').click();
  const fr = await editor(page);
  await expect(fr.locator('section.ws-main')).toHaveClass(/locked/);
  // the user's note is a piece of the commentary, opened by the words it was written on
  await expect(fr.locator('section.ws-dh .wnote')).toHaveCount(1);
  await expect(fr.locator('section.ws-dh .wnote')).toContainText('הערה אישית על המילים האלה.');
  // the book's text does not change under the keys
  const before = await fr.locator('section.ws-main').evaluate(s => s.textContent?.length ?? 0);
  await fr.locator('section.ws-main > p').first().click();
  await page.keyboard.type('מילים שלא ייכנסו');
  expect(await fr.locator('section.ws-main').evaluate(s => s.textContent?.length ?? 0)).toBe(before);
  const docs = await api(request, 'mine_docs', { kind: 'book' });
  expect(docs[0]?.base).toBe(book.path);
});

test('the bookmarks and the favourites are listed in the Eshkol, and one taken away comes back', async ({ page }) => {
  await start(page);
  const book = await page.evaluate(() => {
    const f = LIB.files.find(x => x.pack && x.supported);
    if (!f) throw new Error('no book');
    S.favs = [f.path];
    S.bookmarks = [{ title: f.title || f.name, label: 'מקום שמור', params: { p: f.path }, t: Date.now() }];
    save();
    return f.title || f.name;
  });
  await page.evaluate(() => mineOpen('kept'));
  await expect(page.locator('.mkk .mkrow')).toHaveCount(2);
  await expect(page.locator('.mkk .mkrow').nth(1)).toContainText('מקום שמור');
  await page.locator('.mkk .mkrow').nth(1).locator('[data-del]').click();
  await expect(page.locator('.mkk .mkrow')).toHaveCount(1);
  expect(await page.evaluate(() => S.bookmarks.length)).toBe(0);
  await page.locator('#umUndo button').click();
  await expect(page.locator('.mkk .mkrow')).toHaveCount(2);
  expect(await page.evaluate(() => S.bookmarks[0]?.label)).toBe('מקום שמור');
  // a favourite opens its book
  await page.locator('.mkk .mkrow').first().click();
  await expect(page.locator('#navrow')).toContainText(book);
});

const LONG = 'משפט מילוי לניסיון של פסקה ארוכה בתוכנה. '.repeat(14).trim();
/** a chapter whose paragraphs show a large opening word and a last line in the middle */
function openings() {
  const h = (s: string, id: string) => ({ type: 'heading', attrs: { level: 1, align: '', style: '', indent: 0, id }, content: [t(s)] });
  return { v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [h('פרק ראשון', 'h1'), p([t('פתיחה של פרק. ' + LONG)]), p([t('המשך של הפרק. ' + LONG)]), h('פרק שני', 'h2'), p([t('ועוד פתיחה. ' + LONG)])] }] } };
}
/** the paragraph's lines, and its opening word, as they are on the screen */
const lines = (fr: FrameLocator, sel: string) => fr.locator(sel).evaluate(el => {
  const word = el.querySelector('.wopen');
  const r = document.createRange();
  const rows: { top: number; left: number; right: number }[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.parentElement?.closest('.wopen')) continue;
    r.selectNodeContents(n);
    for (const q of r.getClientRects()) {
      const last = rows[rows.length - 1];
      if (q.width < 1) continue;
      if (last && Math.abs(last.top - q.top) < 3) { last.left = Math.min(last.left, q.left); last.right = Math.max(last.right, q.right); } else rows.push({ top: q.top, left: q.left, right: q.right });
    }
  }
  const b = el.getBoundingClientRect(), o = word?.getBoundingClientRect();
  return { rows, box: { left: b.left, right: b.right }, word: word && o ? { text: word.textContent, left: o.left, height: o.height } : null, lh: rows[1] && rows[0] ? rows[1].top - rows[0].top : 0 };
});

test('a large opening word and a last line in the middle are seen while writing, by the paragraph or by its style, and so on the pages, with a margin for the binding there alone', async ({ page, request }) => {
  await start(page);
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור עם פתיחות', body: JSON.stringify(openings()) });
  await page.evaluate(id => writeOpen(id, 'חיבור עם פתיחות'), made.id);
  const fr = await editor(page);
  const P = '.ProseMirror > section.ws-main > p';
  await expect(fr.locator('.wopen')).toHaveCount(0);
  // three lines high, for the paragraph the cursor is in: the text stands beside it, and the fourth line is full again
  await fr.locator(P).nth(0).click();
  await fr.locator('#wrail [data-p="par"]').click();
  await fr.locator('#wpane [data-s="open"]').selectOption('3');
  await expect(fr.locator('.wopen')).toHaveText(['פתיחה']);
  const one = await lines(fr, `${P} >> nth=0`);
  expect(one.word?.height).toBeGreaterThan(one.lh * 2.8);
  expect(one.word?.height).toBeLessThan(one.lh * 3.05);
  for (const row of one.rows.slice(0, 3)) expect(row.right).toBeLessThanOrEqual((one.word?.left ?? 0) + 1);
  expect(one.rows[3]?.right).toBeGreaterThan(one.box.right - 3);
  // Enter inside it: only the part that begins the paragraph keeps it
  await saved(request, made.id, '"open":3');
  await words(fr, 0, 3, 3);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(fr.locator(P)).toHaveCount(4);
  await expect(fr.locator('.wopen')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(fr.locator(P)).toHaveCount(3);
  // the last line in the middle: the others keep both sides
  await fr.locator(P).nth(0).click();
  await fr.locator('#wpane [data-c="al-last"]').click();
  const mid = await lines(fr, `${P} >> nth=0`);
  const last = mid.rows[mid.rows.length - 1];
  expect(Math.abs((last?.left ?? 0) - mid.box.left - (mid.box.right - (last?.right ?? 0)))).toBeLessThan(4);
  expect(mid.rows[4]?.left).toBeLessThan(mid.box.left + 3);
  // the third kind: the last line too reaches both sides; then back to the middle
  await fr.locator('#wpane [data-c="al-full"]').click();
  const full = await lines(fr, `${P} >> nth=0`);
  const fl = full.rows[full.rows.length - 1];
  expect((fl?.left ?? 99999) - full.box.left).toBeLessThan(4);
  expect(full.box.right - (fl?.right ?? 0)).toBeLessThan(4);
  await expect(fr.locator('#wpane [data-c="al-full"]')).toHaveClass(/on/);
  await fr.locator('#wpane [data-c="al-last"]').click();
  // of itself at the head of every chapter: the style's, so the second chapter has it too and the paragraph between has not
  await fr.locator('#wpane [data-tg="style"]').click();
  await fr.locator('#wpane [data-s="open"]').selectOption('3');
  await expect(fr.locator('.wopen')).toHaveText(['פתיחה', 'ועוד']);
  // one paragraph without it
  await fr.locator(P).nth(2).click();
  await fr.locator('#wpane [data-tg=""]').click();
  await fr.locator('#wpane [data-s="open"]').selectOption('0');
  await expect(fr.locator('.wopen')).toHaveText(['פתיחה']);
  await saved(request, made.id, '"align":"last"');
  // on the pages the same, and there the binding's side: the right on the first page
  await fr.locator('#wrail [data-p="pages"]').click();
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  await expect(fr.locator('#wpgPages .wopen')).toHaveText(['פתיחה']);
  const pads = () => fr.locator('#wpgPages .wpg-page').evaluateAll(els => els.map(e => { const c = getComputedStyle(e); return [Math.round(parseFloat(c.paddingRight) / 96 * 25.4), Math.round(parseFloat(c.paddingLeft) / 96 * 25.4)]; }));
  expect((await pads())[0]).toEqual([24, 24]);
  await fr.locator('#wpane [data-sec="page"] > summary').click();
  await fr.locator('#wpane [data-p="c:paper"]').selectOption('a5');
  await fr.locator('#wpane [data-p="c:size"]').fill('20');
  await fr.locator('#wpane [data-p="c:size"]').blur();
  await fr.locator('#wpane [data-p="c:bind"]').fill('10');
  await fr.locator('#wpane [data-p="c:bind"]').blur();
  await expect(async () => { const all = await pads(); expect(all.length).toBeGreaterThan(1); expect(all.slice(0, 2)).toEqual([[34, 24], [24, 34]]); }).toPass({ timeout: 30000 });
  await fr.locator('#wpane [data-p="c:one"]').selectOption('1');
  await expect(async () => { expect((await pads()).slice(0, 2)).toEqual([[34, 24], [34, 24]]); }).toPass({ timeout: 30000 });
  await saved(request, made.id, '"bind":10');
});

test('a large opening word is a setting of each style by itself: the paragraph pane, set to a whole style, sets its height and where', async ({ page, request }) => {
  await start(page);
  const h = (s: string) => ({ type: 'heading', attrs: { level: 1 }, content: [t(s)] });
  const q = (s: string, style: string) => ({ type: 'paragraph', attrs: { style }, content: [t(s)] });
  const body = { v: 1, styles: { 'c-a': { name: 'סגנון שני' } }, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [h('פרק ראשון'), q('אחת בסגנון הרגיל', ''), h('פרק שני'), q('שתיים בסגנון השני', 'c-a'), q('שלוש בסגנון השני', 'c-a')] }] } };
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור בשני סגנונות', body: JSON.stringify(body) });
  await page.evaluate(id => writeOpen(id, 'חיבור בשני סגנונות'), made.id);
  const fr = await editor(page);
  await fr.locator('.ProseMirror > section.ws-main > p').nth(1).click();
  // the paragraph pane, set to act on a whole style: the style of the paragraph with the cursor
  await fr.locator('#wrail [data-p="par"]').click();
  await fr.locator('#wpane [data-tg="style"]').click();
  await expect(fr.locator('#wpane [data-tgs]')).toHaveValue('c-a');
  await fr.locator('#wpane [data-s="open"]').selectOption('3');
  await expect(fr.locator('.wopen')).toHaveText(['שתיים']);
  await fr.locator('[data-s="openAt"]').selectOption('all');
  await expect(fr.locator('.wopen')).toHaveText(['שתיים', 'שלוש']);
  await fr.locator('#wpane [data-tgs]').selectOption('normal');
  await fr.locator('[data-s="open"]').selectOption('2');
  await expect(fr.locator('.wopen')).toHaveText(['אחת', 'שתיים', 'שלוש']);
  await fr.locator('#wpane [data-tgs]').selectOption('c-a');
  await expect(fr.locator('[data-s="open"]')).toHaveValue('3');
  await saved(request, made.id, '"openAt":"all"');
});
