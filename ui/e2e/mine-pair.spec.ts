// האשכול שלי, a source and its translation on the pages (ui/src/write/pairs.ts, cut.ts, shaped.ts, setter.ts, the notice
// pageodd.ts): both on one page, a paragraph that goes on to the next page is cut in both at the same linked word, line
// against line, and what the program says of a line that broke oddly; and a book of several texts as Word files.
import { test, expect, type APIRequestContext, type FrameLocator, type Page } from '@playwright/test';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
test.afterEach(async ({ request }) => {
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
});

/** the words of a paragraph, every one linked when `g` says so; the translation has a word more at every fifth */
const ONES = ['מילה', 'שורה ארוכה', 'טקסט', 'לדוגמה', 'עוד', 'תיבות'];
const par = (k: string, n: number, words: number, linked: boolean, attrs: object) => ({
  type: 'paragraph',
  attrs: { align: '', style: '', indent: 0, ...attrs },
  content: Array.from({ length: words }, (_, i) => i).flatMap((i) => [
    { type: 'text', text: `${k}${n}-${i}`, ...(linked ? { marks: [{ type: 'wl', attrs: { g: `g${n}-${i}` } }] } : {}) },
    { type: 'text', text: k === 'ג' && i % 5 === 4 ? ` ${ONES[i % ONES.length]} ` : ' ' },
  ]),
});
/** A book and its translation, word against word; the paragraph `bare` has no links. The third is longer than a page. */
function book(page: object, bare = -1) {
  const len = [40, 70, 900, 55, 90, 30];
  return {
    v: 1, styles: {}, page,
    doc: { type: 'doc', content: [
      { type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: len.map((w, n) => par('ט', n, w, n !== bare, { id: 'p' + n })) },
      { type: 'stream', attrs: { id: 'g1', kind: 'par', name: 'תרגום', mark: 'none' }, content: len.map((w, n) => par('ג', n, w, n !== bare, { of: 'p' + n })) },
    ] },
  };
}
const ready = (fr: FrameLocator) => expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
const kept = async (request: APIRequestContext, id: number): Promise<string> => (await api(request, 'mine_doc_get', { id })).body;

async function open(page: Page, request: APIRequestContext, body: object) {
  await page.goto('/search.html');
  await page.evaluate(([pack]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-packs', JSON.stringify([pack]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [lib.openPack]);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction(() => LIB.ready);
  const { id } = await api(request, 'mine_doc_put', { kind: 'book', title: 'מקור ותרגום', body: JSON.stringify(body) });
  await page.evaluate((id) => writeOpen(id, 'מקור ותרגום'), id);
  const fr = page.frameLocator('iframe.wrFrame >> visible=true');
  await fr.locator('.ProseMirror').waitFor();
  await fr.locator('#wrail [data-p="pages"]').click();
  await ready(fr);
  return { fr, id };
}

/** every page's words: of the source (`t`) and of the translation (`g`), in their order; and the lines of line against line */
const pagesOf = (fr: FrameLocator) => fr.locator('#wpgPages').evaluate((box) => {
  const words = (root: Element, k: string): string[] => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let s = '';
    while (w.nextNode()) s += w.currentNode.textContent ?? '';
    return [...s.matchAll(new RegExp(k + '(\\d+-\\d+)(?!\\d)', 'g'))].map((m) => m[1] ?? '');
  };
  return {
    pages: [...box.querySelectorAll('.wpg-page')].map((p) => ({ t: words(p, 'ט'), g: words(p, 'ג') })),
    rows: [...box.querySelectorAll<HTMLElement>('.wpg-page')].flatMap((pg) => {
      const top = (e: Element): number => e.getBoundingClientRect().top;
      const lines = [...pg.querySelectorAll<HTMLElement>('p')];
      // the translation of a line is what begins at its very height, on the same page
      return lines.filter((l) => l.dataset['w'] !== undefined).map((l) => ({ t: words(l, 'ט'), g: lines.filter((x) => x !== l && Math.abs(top(x) - top(l)) < 3).flatMap((x) => words(x, 'ג')) }));
    }),
    odd: box.querySelectorAll('[data-odd]').length,
  };
});
const all = (k: 't' | 'g', pages: { t: string[]; g: string[] }[]) => pages.flatMap((p) => p[k]);
const whole = (b: ReturnType<typeof book>) => {
  const s = b.doc.content[0];
  return (s?.content ?? []).flatMap((p, n) => p.content.filter((_, i) => i % 2 === 0).map((_, i) => `${n}-${i}`));
};

test('a source and its translation stand on one page, and a paragraph cut by the page is cut in both at the same word', async ({ page, request }) => {
  const b = book({ lay: 'face' });
  const { fr, id } = await open(page, request, b);
  // the usual is two pages that face each other; without the tick both are on the same page
  const faced = (await pagesOf(fr)).pages;
  const spread = fr.locator('#wpane [data-p="l:spread"]');
  await expect(spread).toBeChecked();
  await spread.uncheck();
  await ready(fr);
  await expect.poll(() => kept(request, id), { timeout: 15000 }).toContain('"spread":false');
  const { pages, odd } = await pagesOf(fr);
  expect(pages.length).toBeGreaterThan(2);
  for (const l of [faced, pages]) {
    expect(all('t', l)).toEqual(whole(b));
    expect(all('g', l)).toEqual(whole(b));
  }
  // every page has the very same words of both, also where the long paragraph goes on
  for (const p of pages) expect(p.g).toEqual(p.t);
  expect(pages.filter((p) => p.t.some((w) => w.startsWith('2-'))).length).toBeGreaterThan(1);
  expect(odd).toBe(0);
  await expect(fr.locator('.wodd')).toBeHidden();
  // and so on two pages: a page and the one it faces
  const one = (l: string[]) => l.join(' ');
  const src = faced.filter((p) => p.t.length).map((p) => one(p.t)), tr = faced.filter((p) => p.g.length).map((p) => one(p.g));
  expect(tr).toEqual(src);
});

test('line against line: every row has the words of one line and their translation; a paragraph with no links says so, and a choice for one place is kept and taken back', async ({ page, request }) => {
  const b = book({ lay: 'face', lays: { face: { spread: false } } }, 1);
  const { fr, id } = await open(page, request, b);
  // the paragraph with no links is whole against its translation, so nothing is to be told of it yet
  await fr.locator('#wpane [data-p="by:g1"]').check();
  await ready(fr);
  await expect.poll(() => kept(request, id), { timeout: 15000 }).toContain('"by":"line"');
  const { pages, rows } = await pagesOf(fr);
  expect(all('t', pages)).toEqual(whole(b));
  expect(all('g', pages)).toEqual(whole(b));
  const lines = rows.filter((r) => r.t.length && !r.t[0]?.startsWith('1-'));
  expect(lines.length).toBeGreaterThan(40);
  for (const r of lines) expect(r.g).toEqual(r.t);

  const box = fr.locator('.wodd');
  await expect(box).toContainText('בפסקה אחת המילים אינן מקושרות');
  await box.locator('[data-bare]').click();
  await ready(fr);
  await expect(box).not.toContainText('אינן מקושרות');
  await expect(box.locator('[data-forget]')).toContainText('(1)');
  await expect.poll(() => kept(request, id), { timeout: 15000 }).toContain('"spots":{');
  await box.locator('[data-forget]').click();
  await ready(fr);
  await expect(box).toContainText('בפסקה אחת המילים אינן מקושרות');
  // the way to the linking: the writing comes back, in that paragraph
  await box.locator('[data-link]').click();
  await expect(fr.locator('#wpages')).toBeHidden();
});

test('a line left short for the sake of its translation is told of, joined to the next one or its paragraph set free, each by itself', async ({ page, request }) => {
  const b = book({ lay: 'face', lays: { face: { spread: false, places: [{ sid: 'g1', at: 'left', by: 'line' }] } } });
  // one word in the fourth paragraph is translated by many, so its line has room for few others
  const many = b.doc.content[1]?.content[3]?.content.find((x) => x.text === 'ג3-24');
  if (many) many.text += ' ' + Array.from({ length: 6 }, (_, i) => ONES[i % ONES.length]).join(' ');
  const { fr, id } = await open(page, request, b);
  const box = fr.locator('.wodd');
  await expect(box.locator('.woddrow').first()).toBeVisible();
  const at = (await pagesOf(fr)).rows.length;
  const n = await box.locator('[data-say^="join:"]').count();
  expect(n).toBeGreaterThan(0);
  await box.locator('[data-say^="join:"]').first().click();
  await ready(fr);
  await expect.poll(async () => (await pagesOf(fr)).rows.length).toBe(at - 1);
  await expect.poll(() => kept(request, id), { timeout: 15000 }).toContain('"join"');
  await box.locator('[data-forget]').click();
  await ready(fr);
  await expect.poll(async () => (await pagesOf(fr)).rows.length).toBe(at);
  await box.locator('[data-say^="par:"]').first().click();
  await ready(fr);
  // that paragraph alone is run on
  await expect.poll(async () => (await pagesOf(fr)).rows.filter((r) => r.t[0]?.startsWith('3-')).length).toBe(0);
  expect((await pagesOf(fr)).rows.length).toBeGreaterThan(40);
  expect(all('t', (await pagesOf(fr)).pages)).toEqual(whole(b));
});

test('a book of several texts goes to Word as one file or as a file for each, as the user says; a book of one text is not asked about', async ({ page, request }) => {
  const { id } = await open(page, request, book({}));
  const dir = mkdtempSync(join(tmpdir(), 'ok-word-'));
  await page.evaluate((dir) => {
    DESK.pick = async () => dir;
    DESK.saveAs = async (name: string) => dir + '/' + name;
  }, dir);
  const out = (id: number) => page.evaluate((id) => { void writeWord(id, 'מקור ותרגום'); }, id);
  await out(id);
  const ask = page.locator('.wwask');
  await expect(ask).toContainText('בספר הזה 2 טקסטים: הטקסט הראשי, תרגום.');
  await ask.locator('[data-k="files"]').click();
  await expect.poll(() => readdirSync(dir)).toEqual(['מקור ותרגום']);
  await expect.poll(() => readdirSync(join(dir, 'מקור ותרגום')).sort()).toEqual(['מקור ותרגום - הטקסט הראשי.docx', 'מקור ותרגום - תרגום.docx']);
  await out(id);
  await ask.locator('[data-k="one"]').click();
  await expect.poll(() => readdirSync(dir).sort()).toEqual(['מקור ותרגום', 'מקור ותרגום.docx']);
  await out(id);
  await ask.locator('#wwNo').click();
  await expect(ask).toBeHidden();

  const { id: single } = await api(request, 'mine_doc_put', { kind: 'book', title: 'לבדו', body: JSON.stringify({ v: 1, doc: { type: 'doc', content: [book({}).doc.content[0]] } }) });
  await page.evaluate((id) => { void writeWord(id, 'לבדו'); }, single);
  await expect.poll(() => readdirSync(dir).includes('לבדו.docx')).toBe(true);
  await expect(ask).toBeHidden();
});
