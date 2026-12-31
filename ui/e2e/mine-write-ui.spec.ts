// The frame of the editor of האשכול שלי (ui/src/write/shell.ts, panes.ts, acts.ts; the owner's design of Dec 28
// 2026): a narrow bar at the right whose buttons each open ONE pane, a thin strip of quick access that never moves
// and to which any action is pinned, panes that act at once — on the place of the cursor or on a whole style —,
// side headings and bookmarks, and the window of a new book with the four ways it begins.
import { test, expect, type APIRequestContext, type FrameLocator, type Page } from '@playwright/test';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
test.afterEach(async ({ request }) => {
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
});

async function start(page: Page) {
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
async function editor(page: Page): Promise<FrameLocator> {
  const fr = page.frameLocator('iframe.wrFrame >> visible=true');
  await fr.locator('.ProseMirror').waitFor();
  return fr;
}
const saved = async (request: APIRequestContext, id: number, has: string) => expect(async () => { expect((await api(request, 'mine_doc_get', { id })).body).toContain(has); }).toPass({ timeout: 15000 });
const t = (s: string) => ({ type: 'text', text: s });
const p = (s: string) => ({ type: 'paragraph', content: [t(s)] });
const h = (level: number, s: string) => ({ type: 'heading', attrs: { level }, content: [t(s)] });
const book = () => ({ v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [
  h(1, 'פרק ראשון'), p('פסקה ראשונה ובה כמה מילים לבדיקה.'), h(2, 'סעיף בפרק הראשון'), p('פסקה שנייה.'),
  h(1, 'פרק שני'), p('פסקה שלישית.'), h(1, 'פרק שלישי'), p('פסקה רביעית.'),
] }] } });
async function open(page: Page, request: APIRequestContext, title: string): Promise<{ fr: FrameLocator; id: number }> {
  await start(page);
  const made = await api(request, 'mine_doc_put', { kind: 'book', title, body: JSON.stringify(book()) });
  await page.evaluate(([id, name]) => writeOpen(id, name), [made.id, title] as const);
  return { fr: await editor(page), id: made.id };
}
const P = '.ProseMirror > section.ws-main > p';
const rect = (fr: FrameLocator, sel: string) => fr.locator(sel).evaluate(e => { const q = e.getBoundingClientRect(); return [Math.round(q.left), Math.round(q.top), Math.round(q.width), Math.round(q.height)]; });

test('the editor has a narrow bar at the right and a strip that never moves: a pane opens under the strip, acts at once on the cursor\'s place or on a whole style, and every button tells its name and what it does', async ({ page, request }) => {
  const { fr, id } = await open(page, request, 'ספר לממשק');
  // eight buttons, and a tip of two lines on each: the name (and the key), and what it does
  const tips = await fr.locator('#wrail .wrbtns button').evaluateAll(bs => bs.map(b => b.getAttribute('title') ?? b.getAttribute('data-otip') ?? ''));
  expect(tips.length).toBe(8);
  for (const tip of tips) expect(tip.split('\n').length).toBe(2);
  expect(tips[4]).toContain('Ctrl+F');
  expect((await rect(fr, '#wrail'))[2]).toBeLessThanOrEqual(44);
  // a pane opens beside the bar: the strip stays where it was, and only the texts get narrower
  const strip = await rect(fr, '#wquick');
  const stage = await rect(fr, '#wstage');
  await fr.locator(P).nth(0).click();
  await fr.locator('#wrail [data-p="font"]').click();
  await expect(fr.locator('#wpane')).toBeVisible();
  expect(await rect(fr, '#wquick')).toEqual(strip);
  expect((await rect(fr, '#wstage'))[2]).toBeLessThan(stage[2] ?? 0);
  // on the words chosen
  await fr.locator(P).nth(0).dblclick();
  await fr.locator('#wpane [data-c="strong"]').click();
  await saved(request, id, '"type":"strong"');
  // on a whole style: every paragraph of it follows, and nothing is written into the paragraphs
  await fr.locator('#wpane [data-tg="style"]').click();
  await expect(fr.locator('#wpane [data-tgs]')).toHaveValue('normal');
  await fr.locator('#wpane [data-s="size"]').fill('22');
  await fr.locator('#wpane [data-s="size"]').blur();
  await saved(request, id, '"normal":{"name":"רגיל","size":22}');
  await expect.poll(() => fr.locator(P).nth(2).evaluate(e => Math.round(parseFloat(getComputedStyle(e).fontSize) * 0.75))).toBe(22);
  // the same button again closes the pane
  await fr.locator('#wrail [data-p="font"]').click();
  await expect(fr.locator('#wpane')).toBeHidden();
  expect(await rect(fr, '#wstage')).toEqual(stage);
  // Word's keys: both sides, and the pane of the search, which Esc closes
  await fr.locator(P).nth(1).click();
  await page.keyboard.press('Control+j');
  await saved(request, id, '"align":"justify"');
  await page.keyboard.press('Control+f');
  await expect(fr.locator('#wfQ')).toBeFocused();
  await fr.locator('#wfQ').fill('פסקה');
  await expect(fr.locator('#wfN')).toHaveText(/מתוך 4/);
  await page.keyboard.press('Escape');
  await expect(fr.locator('#wpane')).toBeHidden();
});

test('any action is pinned to the quick access strip by a right click, and taken off it the same way; the settings keep the list', async ({ page, request }) => {
  const { fr } = await open(page, request, 'ספר לגישה מהירה');
  await expect(fr.locator('#wquick [data-c="ins-table"]')).toHaveCount(0);
  await fr.locator('#wrail [data-p="add"]').click();
  await fr.locator('#wpane [data-c="ins-table"]').click({ button: 'right' });
  await fr.locator('.wmenu button', { hasText: 'הצמדה לגישה המהירה' }).click();
  await expect(fr.locator('#wquick [data-c="ins-table"]')).toBeVisible();
  await expect(fr.locator('#wpane [data-c="ins-table"] .wpin')).toBeVisible();
  expect(await page.evaluate(() => S.wrQuick?.includes('ins-table'))).toBe(true);
  // a pane's button of the bar too
  await fr.locator('#wrail [data-p="nav"]').click({ button: 'right' });
  await fr.locator('.wmenu button', { hasText: 'הצמדה לגישה המהירה' }).click();
  await fr.locator('#wquick [data-c="pane-nav"]').click();
  await expect(fr.locator('#wpane .wnavlist')).toBeVisible();
  // and off
  await fr.locator('#wquick [data-c="ins-table"]').click({ button: 'right' });
  await fr.locator('.wmenu button', { hasText: 'הסרה מהגישה המהירה' }).click();
  await expect(fr.locator('#wquick [data-c="ins-table"]')).toHaveCount(0);
  // under the texts, by the setting
  const top = (await rect(fr, '#wquick'))[1];
  await page.evaluate(() => { S.wrQuickAt = 'bottom'; save(); wrLookAll(); });
  await expect(fr.locator('#wquick')).toBeHidden();
  expect((await rect(fr, '#wquick2'))[1]).toBeGreaterThan((top ?? 0) + 200);
  await page.evaluate(() => { delete S.wrQuickAt; delete S.wrQuick; save(); });
});

test('a side heading is tied to its words and written in the margin; a bookmark and the headings are the ways around the book, and a heading dragged takes its chapter with it', async ({ page, request }) => {
  const { fr, id } = await open(page, request, 'ספר לניווט');
  // a short right click: what belongs to the place
  await fr.locator(P).nth(0).click({ button: 'right' });
  const rows = await fr.locator('.wmenu button').allTextContents();
  expect(rows.length).toBeLessThanOrEqual(7);
  await fr.locator('.wmenu button', { hasText: 'כותרת צד כאן' }).click();
  await expect(fr.locator('.ProseMirror .wsh textarea')).toBeFocused();
  await page.keyboard.type('עניין הפסקה');
  await page.keyboard.press('Enter');
  await saved(request, id, '{"type":"sideh","attrs":{"text":"עניין הפסקה"}}');
  // a side heading left empty is no heading
  await fr.locator(P).nth(1).click({ button: 'right' });
  await fr.locator('.wmenu button', { hasText: 'כותרת צד כאן' }).click();
  await page.keyboard.press('Enter');
  await expect(fr.locator('.ProseMirror .wsh')).toHaveCount(1);
  // a bookmark, by its name
  await fr.locator(P).nth(2).click();
  await fr.locator('#wrail [data-p="nav"]').click();
  await fr.locator('#wpane [data-nt="b"]').click();
  await fr.locator('#wpane [data-c="bmark"]').click();
  await page.locator('.okdlg input').fill('לחזור לכאן');
  await page.locator('.okdlg button', { hasText: 'הוספה' }).click();
  await expect(fr.locator('#wpane .wnavlist .wnav')).toHaveText(['לחזור לכאן']);
  await saved(request, id, '{"type":"bmark","attrs":{"name":"לחזור לכאן"}}');
  // the headings, the one of the cursor marked
  await fr.locator('#wpane [data-nt="h"]').click();
  await expect(fr.locator('#wpane .wnavlist [data-h]')).toHaveText(['פרק ראשון', 'סעיף בפרק הראשון', 'פרק שני', 'פרק שלישי']);
  await fr.locator('#wpane .wnavlist [data-h]').nth(3).click();
  await expect(fr.locator('#wpane .wnavlist .cur')).toHaveText('פרק שלישי');
  // the third chapter dragged onto the first: it goes before it, with its paragraph
  await fr.locator('#wpane .wnavlist [data-h]').nth(3).dragTo(fr.locator('#wpane .wnavlist [data-h]').nth(0));
  await expect(fr.locator('#wpane .wnavlist [data-h]')).toHaveText(['פרק שלישי', 'פרק ראשון', 'סעיף בפרק הראשון', 'פרק שני']);
  await expect(fr.locator(P).nth(0)).toHaveText('פסקה רביעית.');
  await page.keyboard.press('Control+z');
  // on the pages the side heading stands in the margin, and the bookmark is not printed
  await fr.locator('#wrail [data-p="pages"]').click();
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  await expect(fr.locator('#wpgPages .psh')).toHaveCount(1);
  expect(await fr.locator('#wpgPages .psh').evaluate(e => getComputedStyle(e, '::after').content)).toContain('עניין הפסקה');
  await expect(fr.locator('#wpgPages .pbm').first()).toBeHidden();
  // the main text in two columns, on the pages alone: a chapter's heading crosses both, and its text stands in two
  await fr.locator('#wpane [data-p="c:mcols"]').selectOption('2');
  await expect(fr.locator('#wpgPages .wpg-in.m2').first()).toBeVisible({ timeout: 60000 });
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  const two = await fr.locator('#wpgPages .wpg-page').first().evaluate((pg) => {
    const box = pg.querySelector('.wpg-in')?.getBoundingClientRect();
    const h1 = pg.querySelector('.wpg-in > h1')?.getBoundingClientRect();
    const ps = [...pg.querySelectorAll('.wpg-in > p')].map((e) => e.getBoundingClientRect());
    return { w: box?.width ?? 0, h1: h1?.width ?? 0, narrow: ps.every((r) => r.width < (box?.width ?? 0) * 0.55), sides: new Set(ps.map((r) => Math.round(r.right))).size };
  });
  expect(two.h1).toBeGreaterThan(two.w * 0.9);
  expect(two.narrow).toBe(true);
  expect(two.sides).toBeGreaterThan(1);
  await saved(request, id, '"mcols":2');
  await expect(fr.locator('.ProseMirror')).not.toHaveClass(/m2/);
  // the pane of the pages closed: the writing is back
  await fr.locator('#wpane [data-pclose]').click();
  await expect(fr.locator('#wpages')).toHaveCount(0);
  // what is known of the book
  await fr.locator('#wrail [data-p="info"]').click();
  await expect(fr.locator('#wpane .winfo')).toContainText('זמן העבודה');
  await expect(fr.locator('#wpane [data-i="title"]')).toHaveValue('ספר לניווט');
});

test('a new book begins in one window of four ways; a book with notes opens with its notes beside it, and the look of the notes\' marks is the user\'s', async ({ page, request }) => {
  await start(page);
  await page.locator('#tbMine').click();
  await page.locator('.mnsec[data-sec=write]').click();
  await page.locator('#dcNew').click();
  await expect(page.locator('.nwtile')).toHaveCount(4);
  await page.locator('#nwName').fill('ספר עם הערותיו');
  await page.locator('#nwNotes').click();
  const fr = await editor(page);
  await expect(fr.locator('.ProseMirror > section.ws-notes')).toHaveCount(1);
  // the Eshkol's button of the top row is pressed only while its sheet is down, not while a document is open
  await expect(page.locator('#tbMine')).not.toHaveClass(/(^| )(on|sheet)( |$)/);
  const made = (await api(request, 'mine_docs', { kind: 'book' }))[0];
  expect(made?.title).toBe('ספר עם הערותיו');
  await fr.locator('.ProseMirror > section.ws-main > p').first().click();
  await page.keyboard.type('מילים ראשונות');
  await page.keyboard.press('Control+Alt+f');
  await page.keyboard.type('הערה ראשונה');
  await saved(request, made?.id ?? 0, 'הערה ראשונה');
  // the look of the notes' marks is set in the styles pane, the mark in the text and the one at the note's head apart
  await fr.locator('#wrail [data-p="styles"]').click();
  await expect(fr.locator('#wpane .wmk')).toHaveCount(2);
  await fr.locator('#wpane .wmk').nth(0).click();
  await fr.locator('#wpane .wmedit [data-m="wrap"]').selectOption('()');
  await fr.locator('#wpane .wmedit [data-m="up"]').uncheck();
  const ref = fr.locator('.ProseMirror sup.wfn');
  await expect(ref).toHaveAttribute('data-n', '(1)');
  expect(await ref.evaluate((e) => getComputedStyle(e).verticalAlign)).toBe('baseline');
  await fr.locator('#wpane .wmk').nth(1).click();
  await fr.locator('#wpane .wmedit [data-m="wrap"]').selectOption('.');
  await expect(fr.locator('.ProseMirror .wnote')).toHaveAttribute('data-n', '1.');
  await saved(request, made?.id ?? 0, '"rm":{"wrap":"()","up":false}');
  // on the pages the same
  await fr.locator('#wrail [data-p="pages"]').click();
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  await expect(fr.locator('#wpages .pfn').first()).toHaveText('(1)');
  await expect(fr.locator('#wpages .pnl').first()).toHaveText('1.');
  // a note on a note: with the cursor in the note, the same key adds a note to a text of notes after it, made when there is none
  await fr.locator('#wrail [data-p="pages"]').click();
  await expect(fr.locator('#wpages')).toHaveCount(0);
  await fr.locator('.ProseMirror .wnote p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Alt+f');
  await expect(fr.locator('.ProseMirror > section.ws-notes')).toHaveCount(2);
  await page.keyboard.type('הערה על ההערה');
  await expect(fr.locator('.ProseMirror > section.ws-notes').nth(0).locator('sup.wfn')).toHaveCount(1);
  await expect(fr.locator('.ProseMirror > section.ws-notes').nth(1).locator('.wnote')).toHaveText('הערה על ההערה');
  await expect(fr.locator('.ProseMirror > section.ws-notes').nth(1).locator('.wnote')).toHaveAttribute('data-n', 'א');
  await saved(request, made?.id ?? 0, 'הערה על ההערה');
  // the mark of the note on the note stays through a save and a change (it is no mark that leads nowhere)
  await page.keyboard.type(' ועוד');
  await expect(fr.locator('.ProseMirror > section.ws-notes').nth(0).locator('sup.wfn')).toHaveCount(1);
  // on the pages both notes stand under the text, the note and the note on it
  await fr.locator('#wrail [data-p="pages"]').click();
  await expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
  await expect(fr.locator('#wpgPages .pn')).toHaveCount(2);
  await expect(fr.locator('#wpgPages .pn').nth(0).locator('.pfn')).toHaveText('א');
  await expect(fr.locator('#wpgPages .pn').nth(1)).toContainText('הערה על ההערה');
});

test('a document whose kept text does not read opens locked: nothing typed changes it, and nothing is saved over what the engine keeps', async ({ page, request }) => {
  await start(page);
  // a node this version does not know, as a document written by a newer one would hold
  const body = JSON.stringify({ v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [{ type: 'paragraph', content: [{ type: 'מהעתיד' }, t('מילים שאסור לאבד')] }] }] } });
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'מסמך שלא נקרא', body });
  await page.evaluate(([id, name]) => writeOpen(id, name), [made.id, 'מסמך שלא נקרא'] as const);
  const fr = await editor(page);
  await fr.locator('.ProseMirror').click();
  await page.keyboard.type('הקלדה');
  await expect(fr.locator('.ProseMirror')).not.toContainText('הקלדה');
  await page.evaluate((id) => writeFlush(id), made.id);
  expect((await api(request, 'mine_doc_get', { id: made.id })).body).toBe(body);
});

test('an earlier version put back in a document that opened locked: what the engine kept stays as a version, the version chosen is the text, and it opens unlocked', async ({ page, request }) => {
  await start(page);
  const good = JSON.stringify({ v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [{ type: 'paragraph', content: [t('הגרסה הטובה')] }] }] } });
  const bad = JSON.stringify({ v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [{ type: 'paragraph', content: [{ type: 'מהעתיד' }, t('מילים שאסור לאבד')] }] }] } });
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'מסמך להצלה', body: good });
  await api(request, 'mine_doc_put', { id: made.id, body: good, version: 'טובה' });
  await api(request, 'mine_doc_put', { id: made.id, body: bad });
  await page.evaluate(([id, name]) => writeOpen(id, name), [made.id, 'מסמך להצלה'] as const);
  let fr = await editor(page);
  await fr.locator('#wrail [data-p="info"]').click();
  await fr.locator('#wpane [data-c="versions"]').click();
  await fr.locator('#wvList [data-v]', { hasText: 'טובה' }).click();
  await fr.locator('#wvPrev [data-back]').click();
  await page.locator('.okdlg button', { hasText: 'שחזור' }).click();
  await expect.poll(async () => (await api(request, 'mine_doc_get', { id: made.id })).body).toBe(good);
  fr = await editor(page);
  await expect(fr.locator('.ProseMirror')).toContainText('הגרסה הטובה');
  // what did not read is not lost: it is one of the versions
  const vers = await api(request, 'mine_doc_vers', { id: made.id });
  const texts = await Promise.all(vers.map(v => api(request, 'mine_doc_ver', { id: v.id })));
  expect(texts.some(x => String(x).includes('מילים שאסור לאבד'))).toBe(true);
  // and the document is no longer locked
  await fr.locator('.ProseMirror').click();
  await page.keyboard.type('הקלדה');
  await expect(fr.locator('.ProseMirror')).toContainText('הקלדה');
});

test('the text is a sheet with a thin strip of the ground around it, in every theme, and an open book follows a change of the theme at once', async ({ page, request }) => {
  const { fr } = await open(page, request, 'ספר על דף');
  const color = (sel: string) => fr.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor);
  const [left = 0, top = 0, width = 0] = await rect(fr, '.ProseMirror');
  const [sLeft = 0, sTop = 0, sWidth = 0] = await rect(fr, '#wstage');
  for (const strip of [left - sLeft, top - sTop, sLeft + sWidth - left - width]) {
    expect(strip).toBeGreaterThanOrEqual(10);
    expect(strip).toBeLessThanOrEqual(34);   // with the room kept for the scroll bar
  }
  const paper = await color('.ProseMirror');
  expect(paper).not.toBe(await color('body'));
  await page.evaluate(() => { S.theme = 'dark'; applySettings(); });
  await expect.poll(() => color('.ProseMirror')).not.toBe(paper);
  expect(await color('.ProseMirror')).toBe(await page.evaluate(() => { const d = document.body.appendChild(document.createElement('div')); d.style.background = 'var(--paper)'; const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }));
  expect(await color('.ProseMirror')).not.toBe(await color('body'));
});

test('every text is a sheet of its own on the same ground: a text side by side, row against row, and the notes', async ({ page, request }) => {
  await start(page);
  const main = { type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [
    { type: 'paragraph', attrs: { id: 'm1' }, content: [t('פסקה ראשונה.'), { type: 'fnref', attrs: { aid: 'a1', sid: 'n1' } }] },
    { type: 'paragraph', attrs: { id: 'm2' }, content: [t('פסקה שנייה.')] },
  ] };
  const par = { type: 'stream', attrs: { id: 'p1', kind: 'par', name: 'תרגום' }, content: [
    { type: 'paragraph', attrs: { id: 'q1', of: 'm1' }, content: [t('תרגום הפסקה הראשונה.')] },
    { type: 'paragraph', attrs: { id: 'q2', of: 'm2' }, content: [t('תרגום הפסקה השנייה.')] },
  ] };
  const notes = (id: string, at: string, aid: string) => ({ type: 'stream', attrs: { id, kind: 'notes', name: 'הערות', at }, content: [{ type: 'note', attrs: { aid }, content: [p('הערה.')] }] });
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'ספר של כמה טקסטים', body: JSON.stringify({ v: 1, doc: { type: 'doc', content: [main, par, notes('n1', 'below', 'a1')] } }) });
  await page.evaluate((id) => writeOpen(id, 'ספר של כמה טקסטים'), made.id);
  const fr = await editor(page);
  // the notes: the very ground and border of the main text, with the strip on every side of their pane
  const look = (sel: string) => fr.locator(sel).evaluate(e => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderTopColor, c.borderTopLeftRadius].join(' '); });
  const pane = '.ProseMirror > section[data-id="n1"]';
  expect(await look(pane)).toBe(await look('.ProseMirror'));
  const bg = (sel: string) => fr.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor);
  expect(await bg(pane)).not.toBe(await bg('body'));
  const [left = 0, top = 0, width = 0, height = 0] = await rect(fr, pane);
  const [sLeft = 0, sTop = 0, sWidth = 0, sHeight = 0] = await rect(fr, '#wstage');
  for (const strip of [left - sLeft, sLeft + sWidth - left - width, sTop + sHeight - top - height]) {
    expect(strip).toBeGreaterThanOrEqual(8);
    expect(strip).toBeLessThanOrEqual(34);
  }
  // the text side by side: each paragraph in the row of its own, and between the two sheets the strip of the ground
  for (const n of [1, 2]) {
    const [mLeft = 0, mTop = 0] = await rect(fr, `${P}:nth-of-type(${n})`);
    const [qLeft = 0, qTop = 0, qWidth = 0] = await rect(fr, `.ProseMirror > section[data-id="p1"] > p:nth-of-type(${n})`);
    expect(qTop).toBe(mTop);
    expect(mLeft - qLeft - qWidth).toBeGreaterThanOrEqual(40);
  }
  expect(await fr.locator('.ProseMirror').evaluate(e => getComputedStyle(e).backgroundImage)).toContain('linear-gradient');
});

test('a font chosen for a style is seen in all of its paragraphs, also where the letters had a font of their own; and the list of fonts fills when the computer\'s come in', async ({ page, request }) => {
  await start(page);
  // the computer's fonts come only after the pane is open
  let give = (): void => undefined;
  const wait = new Promise<void>(res => { give = res; });
  await page.route('**/api/fonts_list', async route => { await wait; await route.fulfill({ json: [{ family: 'גופן מהמחשב', niqqud: true, teamim: false }] }); });
  const worn = (s: string, f: string) => ({ type: 'text', text: s, marks: [{ type: 'font', attrs: { f } }] });
  const doc = { type: 'doc', content: [
    { type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [
      { type: 'paragraph', content: [worn('פסקה שהודבקה, וכל אות בה באה עם גופן משלה, ורק ', 'David'), worn('מילה', 'Noto Rashi Hebrew'), worn(' אחת שונה.', 'David')] },
      p('פסקה רגילה.'),
      { type: 'heading', attrs: { level: 1 }, content: [worn('כותרת', 'David')] },
    ] },
  ] };
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'גופנים', body: JSON.stringify({ v: 1, doc }) });
  await page.evaluate(id => writeOpen(id, 'גופנים'), made.id);
  const fr = await editor(page);
  const font = (sel: string) => fr.locator(sel).first().evaluate(e => { let n: Node = e; while (n.firstChild) n = n.firstChild; const at = n.parentElement; return at ? getComputedStyle(at).fontFamily.split(',')[0]?.replace(/"/g, '') : ''; });
  await fr.locator(P).nth(0).click();
  await fr.locator('#wrail [data-p="font"]').click();
  const list = fr.locator('#wpane [data-s="font"]');
  await expect(list.locator('option', { hasText: 'טוען את הגופנים' })).toHaveCount(1);
  await list.focus();
  give();
  await expect(list.locator('option', { hasText: 'גופן מהמחשב' })).toHaveCount(1);
  await expect(list.locator('option', { hasText: 'טוען את הגופנים' })).toHaveCount(0);
  expect(await font(P)).toBe('David');
  await fr.locator('#wpane [data-tg="style"]').click();
  await list.selectOption('SBL BibLit');
  expect(await font(P)).toBe('SBL BibLit');
  expect(await fr.locator(P).nth(1).evaluate(e => getComputedStyle(e).fontFamily)).toContain('SBL BibLit');
  // the word that was set apart stays so, and a paragraph of another style is not touched
  await expect(fr.locator('.ProseMirror span[style*="Rashi"]')).toHaveText('מילה');
  expect(await font('.ProseMirror h1')).toBe('David');
  // on words chosen by hand
  await fr.locator('#wpane [data-tg=""]').click();
  await fr.locator(P).nth(1).dblclick();
  await list.selectOption('גופן מהמחשב');
  await expect(fr.locator(P).nth(1).locator('span[style*="גופן מהמחשב"]')).toHaveCount(1);
  await saved(request, made.id, '"normal":{"name":"רגיל","font":"SBL BibLit"}');
});
