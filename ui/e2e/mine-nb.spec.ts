// האשכול שלי, מחברת (reader/src/76-mine-nb.ts; the engine crates/okcore/src/mine/nb.rs): a notebook is a collection of
// things gathered for a subject, each a card — never a text that is written. Words chosen in a book become a new note
// with the way back to their place; a link to a book, a document that is being written, a personal note, a saved
// search, a task, a picture, a file of the computer, a web address and dividers are added from one menu; the cards
// are filtered by kind, searched, dragged into the user's own order, and one taken away comes back. A notebook an
// older version wrote in the editor becomes cards, and nothing of it is lost.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const src = join(lib.base, 'מחברות - מקור');

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
const lines = (n: number) => Array.from({ length: n }, (_, k) => `שורה מספר ${k + 1} של הספר, ובה המילים אבן ${k + 1} וגם עץ ${k + 1}.`).join('\n');

test.beforeAll(() => {
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'ליקוטים.txt'), `<h1>ספר הליקוטים</h1>\n<h2>פרק א</h2>\n${lines(30)}\n`);
  // a small picture: one grey pixel (a Latin path: the test browser's file window takes no other)
  writeFileSync(join(lib.base, 'nb-picture.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64'));
});
// the engine's data are one for all the tests of the run: each test leaves them as it found them
test.afterEach(async ({ request }) => {
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
  for (const m of await api(request, 'mine_marks_all')) await api(request, 'mine_mark_del', { id: m.id });
  const info = await api(request, 'added_info');
  for (const name of [...info.dirs, ...info.files.map(f => f.name)].filter(n => !n.includes('/'))) await api(request, 'added_remove', { name });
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
const kinds = (page: Page) => page.locator('#nbGrid > [data-id]').evaluateAll(els => els.map(e => e.className.replace(/^nbcard k-|^nb| .*$/g, '')));
const texts = (page: Page) => page.locator('#nbGrid .nbcard .nbtext').allTextContents();
/** a row of the menu that is open */
const menu = (page: Page, name: string) => page.locator('#ctx.ctx2 button', { hasText: name }).first();
const items = async (request: APIRequestContext, id: number) => (await api(request, 'mine_nb', { id })).items;

test('a notebook is a collection of cards: a note, a task, a link, a document, an address, a file, a picture and dividers, each added from one menu', async ({ page, request }) => {
  await start(page, [join(src, 'ליקוטים.txt'), join(src, 'ליקוטים.txt')]);
  // a book of the library to link to
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbImpF').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'ספר הליקוטים'));
  // a new notebook opens inside the Eshkol as its own page: no tab, no editor
  await page.evaluate(() => mineGo('notebooks'));
  await page.locator('#dcNew').click();
  await page.locator('.okdlg input').fill('הלכות שבת');
  await page.locator('.okdlg button', { hasText: 'יצירה' }).click();
  await expect(page.locator('#nbName')).toContainText('הלכות שבת');
  await expect(page.locator('body')).toHaveClass(/tool-open/);
  await expect(page.locator('iframe.wrFrame')).toHaveCount(0);
  await expect(page.locator('#nbGrid .mnempty')).toContainText('המחברת ריקה');
  const nb = (await api(request, 'mine_docs', { kind: 'notebook' }))[0]?.id ?? 0;

  // a note from the line at the top: Enter keeps it, each after the one before
  await page.locator('#nbNew').fill('פתק ראשון במחברת');
  await page.locator('#nbNew').press('Enter');
  await page.locator('#nbNew').fill('פתק שני');
  await page.locator('#nbNew').press('Enter');
  await expect.poll(() => texts(page)).toEqual(['פתק ראשון במחברת', 'פתק שני']);
  // a note is changed in its card: a click, the words, and leaving the box keeps them
  await page.locator('#nbGrid .nbcard .nbtext', { hasText: 'פתק שני' }).click();
  await page.locator('#nbGrid textarea.nbedit').fill('פתק שני, שתוקן');
  await page.locator('#nbQ').focus();
  await expect.poll(() => texts(page)).toEqual(['פתק ראשון במחברת', 'פתק שני, שתוקן']);

  // a task, with its done mark
  await page.locator('#nbAdd').click();
  await menu(page, 'משימה').click();
  await page.locator('#nbGrid textarea.nbedit').fill('לבדוק את המקור');
  await page.locator('#nbGrid textarea.nbedit').press('Enter');
  await expect(page.locator('#nbGrid .nbcard.k-task .nbtext')).toHaveText('לבדוק את המקור');
  await page.locator('#nbGrid .nbcheck').click();
  await expect(page.locator('#nbGrid .nbtask')).toHaveClass(/done/);
  expect((await items(request, nb)).find(i => i.kind === 'task')?.done).toBe(true);

  // a divider, a web address, a link to a book, a document that is being written
  await page.locator('#nbAdd').click();
  await menu(page, 'חוצץ').click();
  await page.locator('.okdlg input').fill('מקורות');
  await page.locator('.okdlg button', { hasText: 'הוספה' }).click();
  await expect(page.locator('#nbGrid .nbdiv')).toContainText('מקורות');

  await page.locator('#nbAdd').click();
  await menu(page, 'כתובת אינטרנט').click();
  await page.locator('#nbUrl').fill('example.org/page');
  await page.locator('#nbUrlName').fill('אתר לדוגמה');
  await page.locator('#nbUrlOk').click();
  await expect(page.locator('#nbGrid .nbcard.k-url b')).toHaveText('אתר לדוגמה');
  await expect(page.locator('#nbGrid .nbcard.k-url .nbopen small')).toHaveText('https://example.org/page');

  await page.locator('#nbAdd').click();
  await menu(page, 'קישור לספר').click();
  await page.locator('#nbPickQ').fill('הליקוטים');
  await page.locator('#nbPickList button', { hasText: 'ספר הליקוטים' }).click();
  await expect(page.locator('#nbGrid .nbcard.k-link b')).toHaveText('ספר הליקוטים');

  await page.locator('#nbAdd').click();
  await menu(page, 'מסמך שאני כותב').click();
  await page.locator('#nbPickX').click();
  await page.locator('.okdlg input').fill('חיבור על הלכות שבת');
  await page.locator('.okdlg button', { hasText: 'יצירה' }).click();
  await expect(page.locator('#nbGrid .nbcard.k-doc b')).toHaveText('חיבור על הלכות שבת');
  // the same document is listed in כתיבת ספר: one document, held by the notebook
  expect((await api(request, 'mine_docs', { kind: 'book' })).map(d => d.title)).toEqual(['חיבור על הלכות שבת']);

  // a file of the computer: only its path is kept
  await page.locator('#nbAdd').click();
  await menu(page, 'קובץ מהמחשב').click();
  await expect(page.locator('#nbGrid .nbcard.k-file b')).toHaveText('ליקוטים.txt');
  // a picture, kept with the notebook, and its caption
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#nbAdd').click();
  await menu(page, 'תמונה').click();
  await (await chooser).setFiles(join(lib.base, 'nb-picture.png'));
  await expect(page.locator('#nbGrid .nbcard.k-image img')).toHaveCount(1);
  expect((await api(request, 'mine_doc_file', { doc: nb, name: 'nb-picture.png' })).mime).toBe('image/png');
  // a picture on the clipboard: Ctrl+V on the page makes a card of it, and so does the row of the list
  const png = (await api(request, 'mine_doc_file', { doc: nb, name: 'nb-picture.png' })).b64;
  await page.evaluate(b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await expect(page.locator('#nbGrid .nbcard.k-image img')).toHaveCount(2);
  // (the same picture again is kept once, under the name it has)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 3; c.height = 2;
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('no picture');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  });
  await page.locator('#nbAdd').click();
  await menu(page, 'הדבקת תמונה').click();
  await expect(page.locator('#nbGrid .nbcard.k-image img')).toHaveCount(3);
  expect((await api(request, 'mine_doc_file', { doc: nb, name: 'תמונה מודבקת.png' })).mime).toBe('image/png');
  // text on the clipboard and no picture: nothing is added, and the user is told
  await page.evaluate(() => navigator.clipboard.writeText('מילים'));
  await page.locator('#nbAdd').click();
  await menu(page, 'הדבקת תמונה').click();
  await expect(page.locator('#toast').filter({ hasText: 'אין תמונה בלוח' })).toBeVisible();
  await expect(page.locator('#nbGrid .nbcard.k-image img')).toHaveCount(3);

  // the kinds: one is shown alone, with its count; the search finds by a card's words
  await expect.poll(() => kinds(page)).toEqual(['note', 'note', 'task', 'div', 'url', 'link', 'doc', 'file', 'image', 'image', 'image']);
  await page.locator('.nbkinds [data-k="note"]').click();
  await expect.poll(() => kinds(page)).toEqual(['note', 'note', 'div']);
  await expect(page.locator('.nbkinds [data-k="note"] i')).toHaveText('2');
  await page.locator('.nbkinds [data-k=""]').click();
  await page.locator('#nbQ').fill('לדוגמה');
  await expect.poll(() => kinds(page)).toEqual(['url']);
  await page.locator('#nbQ').fill('');

  // a card taken away comes back; what it named is never touched
  await page.locator('#nbGrid .nbcard.k-doc').hover();
  await page.locator('#nbGrid .nbcard.k-doc .nbmore').click();
  await menu(page, 'הסרה מהמחברת').click();
  await expect(page.locator('#nbGrid .nbcard.k-doc')).toHaveCount(0);
  expect(await api(request, 'mine_docs', { kind: 'book' })).toHaveLength(1);
  await page.locator('#umUndo button').click();
  await expect(page.locator('#nbGrid .nbcard.k-doc')).toHaveCount(1);

  // the link opens its book, the document its tab: the Eshkol goes up
  await page.locator('#nbGrid .nbcard.k-link .nbopen').click();
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
  await expect(page.locator('#content')).toContainText('שורה מספר 1 ');
  await page.evaluate(id => nbOpen(id), nb);
  await page.locator('#nbGrid .nbcard.k-doc .nbopen').click();
  await expect(page.locator('iframe.wrFrame >> visible=true')).toHaveCount(1);

  // the list of the notebooks names it by its first words, and the search of the Eshkol finds a card's words
  await page.evaluate(id => nbOpen(id), nb);
  await page.locator('#nbBack').click();
  await expect(page.locator('.mdrow')).toHaveCount(1);
  await page.locator('#dcQ').fill('שתוקן');
  await page.locator('#dcList .mnhit').click();
  await expect(page.locator('#nbGrid')).toBeVisible();
  await expect.poll(() => kinds(page)).toEqual(['note']);
});

test('the cards stand in the order the user drags them into', async ({ page, request }) => {
  const { id } = await api(request, 'mine_doc_put', { kind: 'notebook', title: 'סדר' });
  for (const text of ['ראשון', 'שני', 'שלישי', 'רביעי']) await api(request, 'mine_nb_put', { nb: id, kind: 'note', text });
  await start(page);
  await page.evaluate(id => nbOpen(id), id);
  await expect.poll(() => texts(page)).toEqual(['ראשון', 'שני', 'שלישי', 'רביעי']);
  const card = (t: string) => page.locator('#nbGrid .nbcard', { hasText: t });
  await card('רביעי').dragTo(card('שני'));
  await expect.poll(() => texts(page)).toEqual(['ראשון', 'רביעי', 'שני', 'שלישי']);
  await card('ראשון').dragTo(card('שלישי'));
  await expect.poll(() => texts(page)).toEqual(['רביעי', 'שני', 'שלישי', 'ראשון']);
  await expect.poll(async () => (await items(request, id)).map(i => i.text)).toEqual(['רביעי', 'שני', 'שלישי', 'ראשון']);
  // while one kind is shown alone the order is not changed
  await page.locator('.nbkinds [data-k="note"]').click();
  await expect(page.locator('#nbGrid')).toHaveClass(/still/);
});

test('words chosen in a book become a new note of the notebook, with the way back to their place; a personal note is held as it is now', async ({ page, request }) => {
  await start(page, [join(src, 'ליקוטים.txt')]);
  const { id } = await api(request, 'mine_doc_put', { kind: 'notebook', title: 'ליקוט' });
  await page.evaluate(() => mineOpen('books'));
  await page.locator('#mbImpF').click();
  await page.waitForFunction(() => LIB.files.some(f => f.title === 'ספר הליקוטים'));
  await page.evaluate(() => { const f = LIB.files.find(f => f.title === 'ספר הליקוטים'); if (f) go({ p: f.path }); });
  await expect(page.locator('#content')).toContainText('שורה מספר 1 ');
  // the words of line 12 are chosen and added
  await expect(async () => {
    await page.evaluate(() => {
      const el = [...document.querySelectorAll('#content .v[data-i], #content p[data-i]')].find(e => (e.textContent ?? '').includes('אבן 12 '));
      const tn = el ? [...el.childNodes].find(n => n.nodeType === 3 && (n.textContent ?? '').includes('אבן 12')) : null;
      if (!el || !(tn instanceof Text)) throw new Error('the line is not shown');
      const at = tn.data.indexOf('אבן 12');
      const r = document.createRange(); r.setStart(tn, at); r.setEnd(tn, at + 6);
      const s = getSelection(); if (!s) return;
      s.removeAllRanges(); s.addRange(r);
      el.scrollIntoView({ block: 'center' });
      const box = r.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: box.left + 3, clientY: box.top + box.height / 2 }));
    });
    await expect(page.locator('#ctx.ctx2')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.locator('#ctx.ctx2 > [data-a="clip"] span').first().click();
  await expect.poll(async () => (await items(request, id)).length).toBe(1);
  const it = (await items(request, id))[0];
  expect(it?.kind).toBe('note');
  expect(it?.text).toBe('אבן 12');
  expect(it?.label).toContain('ספר הליקוטים');

  // a personal note on the book, held by the notebook
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'ספר הליקוטים')?.path ?? '');
  await api(request, 'mine_mark_put', { id: 0, book: path, title: 'ספר הליקוטים', k: '', i: 3, place: 'ספר הליקוטים, פרק א', quote: 'עץ 3', pre: '', post: '', note: 'הערה על העץ', lost: false, t: 0, mt: 0 });
  await page.evaluate(id => nbOpen(id), id);
  // the note is a card: its words can be changed, and its source leads back to the line
  await expect(page.locator('#nbGrid .nbcard.k-note .nbtext')).toHaveText('אבן 12');
  await expect(page.locator('#nbGrid .nbcard.k-note .nbsrc')).toContainText('ספר הליקוטים');
  await page.locator('#nbAdd').click();
  await menu(page, 'הערה אישית').click();
  await page.locator('#nbPickList button', { hasText: 'הערה על העץ' }).click();
  await expect(page.locator('#nbGrid .nbcard.k-mark')).toContainText('עץ 3');
  await expect(page.locator('#nbGrid .nbcard.k-mark')).toContainText('הערה על העץ');
  // the place open behind the Eshkol is added as a link
  await page.locator('#nbAdd').click();
  await menu(page, 'המקום הפתוח עכשיו').click();
  await expect(page.locator('#nbGrid .nbcard.k-link b')).toContainText('ספר הליקוטים');
  // the source of the note opens the book at its line
  await page.locator('#nbGrid .nbcard.k-note .nbsrc').click();
  await expect(page.locator('body')).not.toHaveClass(/tool-open/);
  await expect(page.locator('#content .hit, #content .hitw, #content [data-i]').filter({ hasText: 'אבן 12 ' }).first()).toBeVisible();
});

test('a notebook an older version wrote as a document becomes cards, nothing of it is lost, and its old tab is gone', async ({ page, request }) => {
  const par = (text: string) => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' });
  const body = { v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [
    par('דברים שנכתבו במחברת הישנה'), par(''),
    { type: 'quote', attrs: { path: 'אין/ספר כזה.txt', label: 'ספר פלוני א, ב', i: 4, k: '' }, content: [par('מילים שנאספו מן הספר')] },
    { type: 'divider', attrs: { label: 'חלק שני' } },
    par('עוד דברים שנכתבו'),
  ] }] } };
  const { id } = await api(request, 'mine_doc_put', { kind: 'notebook', title: 'מחברת ישנה', body: JSON.stringify(body) });
  await start(page);
  await page.evaluate(id => { S.tabs = [{ params: {}, title: 'בית' }, { params: { write: String(id) }, title: 'מחברת ישנה' }]; S.tabIdx = 0; save(); }, id);
  await page.reload();
  await page.waitForFunction(() => LIB.ready);
  await expect.poll(() => page.evaluate(() => (S.tabs || []).length)).toBe(1);
  await page.evaluate(id => nbOpen(id), id);
  await expect.poll(() => kinds(page)).toEqual(['note', 'note', 'div', 'note']);
  await expect.poll(() => texts(page)).toEqual(['דברים שנכתבו במחברת הישנה', 'מילים שנאספו מן הספר', 'עוד דברים שנכתבו']);
  await expect(page.locator('#nbGrid .nbsrc')).toContainText('ספר פלוני א, ב');
  await expect(page.locator('#nbGrid .nbdiv')).toContainText('חלק שני');
  // the text as it was written stays among the notebook's versions
  expect((await api(request, 'mine_doc_vers', { id })).some(v => v.label === 'המחברת כפי שנכתבה כמסמך')).toBe(true);
});

test('a place of the editor that names a notebook opens its cards and never an editor over them; the text as it was written opens as a book', async ({ page, request }) => {
  const par = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const body = { v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [par('דברים שנכתבו במחברת הישנה')] }] } };
  const { id } = await api(request, 'mine_doc_put', { kind: 'notebook', title: 'מחברת שהומרה', body: JSON.stringify(body) });
  await api(request, 'mine_nb', { id });
  await api(request, 'mine_nb_put', { nb: id, kind: 'note', text: 'פתק שנוסף אחר כך' });
  await start(page);
  // a step back in a tab, a tab kept in another desk: the place of the editor with the notebook's number
  await page.evaluate(id => { location.hash = '#write=' + id; }, id);
  await expect(page.locator('#nbGrid')).toBeVisible();
  await expect.poll(() => texts(page)).toEqual(['דברים שנכתבו במחברת הישנה', 'פתק שנוסף אחר כך']);
  expect(await page.locator('iframe.wrframe, #main iframe[src*="write.html"]').count()).toBe(0);
  expect(await page.evaluate(() => location.hash.includes('write='))).toBe(false);
  // and at the start of the program, before the list of documents is known
  await page.evaluate(id => { S.tabs = [{ params: { write: String(id) }, title: 'מחברת שהומרה' }]; S.tabIdx = 0; save(); location.hash = '#write=' + id; }, id);
  await page.reload();
  await page.waitForFunction(() => LIB.ready);
  await expect.poll(() => page.evaluate(() => location.hash.includes('write='))).toBe(false);
  expect(await page.locator('#main iframe[src*="write.html"]').count()).toBe(0);
  // the engine itself refuses an editor's text over the cards
  const no = await request.post('/api/mine_doc_put', { data: { id, rev: (await api(request, 'mine_nb', { id })).info.rev, body: JSON.stringify(body) } });
  expect(JSON.stringify(await no.json())).toContain('מחברת של כרטיסים');
  expect((await items(request, id)).length).toBe(2);
  // the text as it was written: a button of the notebook opens it as a book that is being written, made once
  await page.evaluate(id => nbOpen(id), id);
  await page.locator('#nbOld').click();
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('write=');
  const books = await api(request, 'mine_docs', { kind: 'book' });
  expect(books.map(b => b.title)).toEqual(['מחברת שהומרה (כפי שנכתבה)']);
  await page.evaluate(id => nbOpen(id), id);
  await page.locator('#nbOld').click();
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('write=');
  expect((await api(request, 'mine_docs', { kind: 'book' })).length).toBe(1);
});

test('a notebook is printed: all of it or the items chosen, as it stands or as a numbered sheet of sources with lines to write on', async ({ page, request }) => {
  await start(page);
  const nb = (await api(request, 'mine_doc_put', { kind: 'notebook', title: 'שיעור לדוגמה' })).id;
  const put = (a: Omit<Engine.Commands['mine_nb_put']['args'], 'nb'>) => api(request, 'mine_nb_put', { nb, ...a });
  await put({ kind: 'note', text: 'פתק פתיחה' });
  await put({ kind: 'div', text: 'חלק ראשון' });
  await put({ kind: 'note', text: 'מילות המקור הראשון\nושורה שנייה בו', path: 'ספר/דוגמה.txt', label: 'ספר לדוגמה, פרק א', i: 3 });
  await put({ kind: 'task', text: 'משימה לבדיקה', done: true });
  await put({ kind: 'div', text: 'חלק שני' });
  await put({ kind: 'note', text: 'מילות המקור השני', path: 'ספר/דוגמה.txt', label: 'ספר לדוגמה, פרק ב', i: 9 });
  await put({ kind: 'note', text: '' });
  await page.evaluate(id => nbOpen(id), nb);
  await page.locator('#nbPrt').click();
  // everything is ticked, and an empty note is not offered
  await expect(page.locator('.nbplist [data-id]')).toHaveCount(6);
  await expect(page.locator('#nbpN')).toHaveText('נבחרו 4 פריטים');
  // the pages, whole, are read as they go out
  await page.evaluate(() => { window.print = () => { document.querySelector('#prCopy')?.remove(); const c = document.createElement('div'); c.id = 'prCopy'; c.innerHTML = document.querySelector('#wrPrintBox')?.innerHTML ?? ''; document.body.appendChild(c); }; });
  const pages = page.locator('#prCopy .wpg-page');
  const ready = () => expect.poll(() => page.evaluate(() => !!document.querySelector('#printWin') && !PRINTW.busy), { timeout: 30000 }).toBe(true);
  await ready();
  await expect(page.locator('#prSheet .wpg-page')).toHaveCount(1);
  await page.locator('#prGo').click();
  await expect(pages).toHaveCount(1);
  const all = ((await pages.first().textContent()) ?? '').replace(/\s+/g, ' ');
  for (const s of ['שיעור לדוגמה', 'פתק פתיחה', 'חלק ראשון', 'מילות המקור הראשון', 'ושורה שנייה בו', 'ספר לדוגמה, פרק א', 'משימה לבדיקה', 'חלק שני', 'ספר לדוגמה, פרק ב']) expect(all).toContain(s);
  expect(await page.evaluate(() => PRINTW.last?.pages)).toBe(1);
  // the notebook is as it was
  await expect(page.locator('#printWin')).toHaveCount(0);
  await expect(page.locator('#nbGrid > [data-id]')).toHaveCount(7);
  // only the second part, as a numbered sheet, with three lines after each source
  await page.locator('#nbPrt').click();
  await page.locator('.nbpq [data-q="none"]').click();
  await expect(page.locator('#prGo')).toBeDisabled();
  await page.locator('.nbprow.div', { hasText: 'חלק שני' }).click();
  await expect(page.locator('#nbpN')).toHaveText('נבחר פריט אחד');
  await page.locator('.nbprow', { hasText: 'מילות המקור הראשון' }).click();
  await page.locator('#prR-form').selectOption('sheet');
  await page.locator('#prR-lines').fill('3');
  await page.locator('#prR-lines').press('Tab');
  await ready();
  await page.locator('#prGo').click();
  await expect(pages.first()).toContainText('א. ספר לדוגמה, פרק א');
  const some = ((await pages.first().textContent()) ?? '').replace(/\s+/g, ' ');
  expect(some).toContain('ב. ספר לדוגמה, פרק ב');
  expect(some).not.toContain('פתק פתיחה');
  expect(some).not.toContain('משימה לבדיקה');
  await expect(pages.first().locator('p.st-line')).toHaveCount(6);
  // Esc closes the window alone
  await page.locator('#nbPrt').click();
  await expect(page.locator('#printWin')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#printWin')).toHaveCount(0);
  await expect(page.locator('#nbGrid')).toBeVisible();
  // what a search shows now is what is ticked; and it can be opened as a book that is being written
  await page.locator('#nbQ').fill('הראשון');
  await page.locator('#nbPrt').click();
  await expect(page.locator('#nbpN')).toHaveText('נבחר פריט אחד');
  expect(await page.locator('#prR-form').inputValue()).toBe('sheet');
  await page.locator('#prMoreB button').click();
  await expect(page.frameLocator('iframe.wrFrame').locator('.ProseMirror')).toContainText('מילות המקור הראשון');
  expect((await api(request, 'mine_docs', { kind: 'book' })).map(d => d.title)).toEqual(['שיעור לדוגמה']);
  expect((await items(request, nb)).length).toBe(7);
});
