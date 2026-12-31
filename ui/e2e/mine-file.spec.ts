// A book that is written, as a file of its own (reader/src/79-mine-file.ts, crates/okcore/src/mine/docfile.rs; the
// owner's request, Dec 31 2026): saved where the user likes, it follows what he writes; opened from outside the
// program (the same way as a double click) it comes into the editor, on this computer or on another; and a text
// changed on two computers is never lost: the user chooses, and the other one stays among the earlier versions.
import { test, expect, type APIRequestContext, type FrameLocator, type Page } from '@playwright/test';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
let dir = '';
test.beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ok-book-')); });
test.afterEach(async ({ request }) => {
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
  rmSync(dir, { recursive: true, force: true });
});
async function start(page: Page) {
  await page.goto('/search.html');
  await page.evaluate(([pack]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-packs', JSON.stringify([pack]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [lib.openPack]);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction(() => LIB.ready);
}
async function editor(page: Page): Promise<FrameLocator> {
  const fr = page.frameLocator('iframe.wrFrame >> visible=true');
  await fr.locator('.ProseMirror').waitFor();
  return fr;
}
const body = (s: string) => JSON.stringify({ v: 1, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] }] } });

test('a book is saved as a file that follows the writing, is opened from the file, and of two texts the user chooses', async ({ page, request }) => {
  const path = join(dir, 'ספר לקובץ.eshkolot');
  const other = join(dir, 'ממחשב אחר.eshkolot');
  await start(page);
  const made = await api(request, 'mine_doc_put', { kind: 'book', title: 'ספר לקובץ', body: body('מילים ראשונות.') });
  await page.evaluate(([id, p]) => { DESK.saveAs = async () => p; writeOpen(id, 'ספר לקובץ'); }, [made.id, path] as const);
  let fr = await editor(page);

  // saved from the pane of the book's details: it says where the file is, and that it follows
  await fr.locator('#wrail button[data-p="info"]').click();
  await fr.locator('.wfilebox button[data-c="file"]').first().click();
  await expect(fr.locator('.wfpath')).toContainText('ספר לקובץ.eshkolot');
  await expect(fr.locator('.wfilebox .whint')).toContainText('מתעדכן מעצמו');
  expect(readFileSync(path).subarray(0, 2).toString()).toBe('PK');
  copyFileSync(path, other);

  // what is written goes into the file, with Ctrl+S at once
  const was = readFileSync(path);
  await fr.locator('.ProseMirror p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' תוספת');
  await page.keyboard.press('Control+s');
  await expect(() => expect(readFileSync(path).equals(was)).toBe(false)).toPass({ timeout: 10000 });

  // the file as it was before, opened from outside: the user is asked, and the text of the file is taken
  await page.evaluate(p => { void window.pksAddFile?.(p); }, other);
  const ask = page.locator('#panel.open .nwtiles');
  await expect(ask.locator('.nwtile')).toHaveCount(2);
  await ask.locator('[data-k="file"]').click();
  await expect(async () => {
    fr = await editor(page);
    await expect(fr.locator('.ProseMirror p').first()).toHaveText('מילים ראשונות.', { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  expect((await api(request, 'mine_doc_vers', { id: made.id })).map(v => v.label)).toContain('לפני פתיחת הקובץ');

  // on a computer that does not have it, it opens as a book that is being written
  await page.evaluate(id => writeClose(id), made.id);
  await api(request, 'mine_doc_del', { id: made.id });
  await page.evaluate(p => { void window.pksAddFile?.(p); }, path);
  fr = await editor(page);
  await expect(fr.locator('.ProseMirror p').first()).toHaveText('מילים ראשונות. תוספת');
});

test('the instructions for an AI are saved from the window of a new book, and every book written by them opens whole in the editor; what was not written as they say is told', async ({ page, request }) => {
  const guide = join(dir, 'הוראות.txt');
  await start(page);
  await page.evaluate(p => { DESK.saveAs = async () => p; docNewBook(); }, guide);
  await page.locator('#nwAi').click();
  await page.locator('#aiSave').click();
  await expect(() => expect(readFileSync(guide, 'utf8')).toContain('<sefer')).toPass({ timeout: 10000 });
  const examples = readFileSync(guide, 'utf8').split('```xml').slice(1).map(x => x.split('```')[0] ?? '');
  expect(examples.length).toBeGreaterThanOrEqual(5);
  for (const [n, ex] of examples.entries()) {
    const path = join(dir, `ספר ${n}.eshkolot`);
    writeFileSync(path, ex);
    await page.evaluate(p => { void window.pksAddFile?.(p); }, path);
    // the editor read it: a form it does not know opens locked, with an empty text
    await expect(page.locator('#tabs .tab.cur')).toContainText(/title="([^"]+)"/.exec(ex)?.[1] ?? '?');
    const fr = await editor(page);
    await expect(fr.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
    const first = />([^<>]{8,})</.exec(ex.slice(ex.indexOf('<text')))?.[1] ?? '?';
    await expect(fr.locator('.ProseMirror')).toContainText(first.trim());
  }
  // the first one has nearly everything
  const docs = await api(request, 'mine_docs', {});
  expect(docs.length).toBe(examples.length);
  expect(await page.locator('#panel.open .mfnotes').count()).toBe(0);

  const bad = join(dir, 'עם טעויות.eshkolot');
  writeFileSync(bad, '<sefer title="עם טעויות"><text kind="main"><p style="אין">מילים <foo>ועוד</foo></p></text></sefer>');
  await page.evaluate(p => { void window.pksAddFile?.(p); }, bad);
  await expect(page.locator('#panel.open .mfnotes li')).toHaveCount(2);
  await expect((await editor(page)).locator('.ProseMirror')).toContainText('מילים ועוד');
  expect(readFileSync(bad, 'utf8')).toContain('<foo>');
});
