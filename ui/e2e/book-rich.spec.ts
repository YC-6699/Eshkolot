// Tables and pictures inside a book (45-book-rich.ts; the engine's bookrich.rs): a Word file the user added shows its
// tables as tables, a row a line of the book, and its pictures, read from the file itself; and so does a book written
// in the program and shown in the library, and a library file made of such files, whose pictures are inside it.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const READER = '/index.html?desk=1';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const dir = mkdtempSync(join(tmpdir(), 'ok-rich-'));
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const p = (t: string, pr = '') => `<w:p>${pr}<w:r><w:t>${t}</w:t></w:r></w:p>`;
const h = (t: string) => p(t, '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>');
const tr = (...cells: string[]) => `<w:tr>${cells.map(c => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`;
const drawing = '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><a:blip r:embed="rId5"/></wp:inline></w:drawing></w:r></w:p>';
const body = h('רשימה') + p('שורה לפני הטבלה.')
  + `<w:tbl><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="3000"/></w:tblGrid>${tr('סימן', 'תיאור')}${tr('ראשון', 'דף ארוך')}${tr('שני', 'קרע קטן ' + 'מילים '.repeat(60))}</w:tbl>`
  + p('שורה אחרי הטבלה.') + drawing + p('סוף.');
writeFileSync(join(dir, 'parts.json'), JSON.stringify({
  '[Content_Types].xml': '<Types/>',
  'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`,
  'word/_rels/document.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Target="media/image1.png"/></Relationships>',
}));
execFileSync('python3', ['-c', `import json,sys,zipfile,os,base64
d=sys.argv[1]
os.mkdir(os.path.join(d,'books'))
with zipfile.ZipFile(os.path.join(d,'books','rich-book.docx'),'w') as f:
    for k,v in json.load(open(os.path.join(d,'parts.json'),encoding='utf-8')).items(): f.writestr(k,v)
    f.writestr('word/media/image1.png', base64.b64decode(sys.argv[2]))
`, dir, PNG]);

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
async function start(page: Page) {
  await page.goto('/search.html');
  await page.evaluate(d => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-extra', JSON.stringify([d]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, join(dir, 'books'));
  await page.goto(READER);
  await page.waitForFunction(() => LIB.ready);
}

test('a Word book shows its table, each row a line of the book, and its picture from the file itself', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const f = LIB.files.find(x => x.name === 'rich-book');
    if (!f) throw new Error('the book is not in the library');
    go({ p: f.path, m: 'plain' });
  });
  const rows = page.locator('.plain > p[data-i] > .wtb');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.plain > p[data-i] > .wtb.more')).toHaveCount(2);
  await expect(rows.nth(1).locator('.wtd')).toHaveText(['ראשון', 'דף ארוך']);
  // one under the other as one table: no gap between the rows, and the columns stand in one line, 1 : 3
  const at = await rows.evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom, w: Array.from(el.children, c => c.getBoundingClientRect().width) }; }));
  const [a, b, c] = at;
  if (!a || !b || !c) throw new Error('three rows');
  expect(Math.abs(b.t - a.b)).toBeLessThan(1.5);
  expect(Math.abs(c.t - b.b)).toBeLessThan(1.5);
  expect(a.w.map(Math.round)).toEqual(c.w.map(Math.round));
  expect((a.w[1] ?? 0) / (a.w[0] ?? 1)).toBeGreaterThan(2.8);
  // long words of a cell are broken into lines inside it
  expect(await rows.nth(2).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(c.b - c.t).toBeGreaterThan(2 * (a.b - a.t));
  // the picture, at its size in the file
  const img = page.locator('.plain .docpic.have img');
  await expect(img).toHaveCount(1);
  expect(await img.evaluate(el => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })).toEqual([200, 100]);
  // the text shown as one run: a table stays a table
  await page.evaluate(() => { S.flow = true; void route(); });
  await expect(page.locator('.plain.flow .wtb')).toHaveCount(3);
  expect(await rows.first().evaluate(el => el.parentElement ? getComputedStyle(el.parentElement).display : '')).toBe('block');
  await img.click();
  await expect(page.locator('#panel .nbbig img')).toBeVisible();
});

test('a book written in the program shows its table and its picture in the library', async ({ page, request }) => {
  const doc = await api(request, 'mine_doc_put', { kind: 'book', title: 'חיבור עם טבלה' });
  const id = doc.id;
  try {
    const name = await api(request, 'mine_doc_file_put', { doc: id, name: 'a.png', mime: 'image/png', b64: PNG });
    const par = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
    const cell = (t: string, attrs = {}) => ({ type: 'table_cell', attrs: { colspan: 1, rowspan: 1, colwidth: null, bg: '', ...attrs }, content: [par(t)] });
    const pm = { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: '' }, content: [
      par('פתיחה.'),
      { type: 'table', content: [{ type: 'table_row', content: [cell('מאוחד', { rowspan: 2 }), cell('א')] }, { type: 'table_row', content: [cell('ב')] }, { type: 'table_row', content: [cell('ג'), cell('ד')] }] },
      { type: 'image', attrs: { src: name, w: 120, align: '', alt: '' } },
    ] }] };
    await api(request, 'mine_doc_put', { id, body: JSON.stringify({ doc: pm }) });
    await api(request, 'mine_doc_publish', { id });
    await start(page);
    await page.evaluate(() => {
      const f = LIB.files.find(x => x.name === 'חיבור עם טבלה');
      if (!f) throw new Error('the book is not in the library');
      go({ p: f.path, m: 'plain' });
    });
    // the two rows a merged cell ties are one line
    await expect(page.locator('.plain .wtb')).toHaveCount(2);
    const [merged, first, second] = await page.locator('.plain .wtb').first().locator('.wtd').evaluateAll(els => els.map(el => el.getBoundingClientRect().height));
    expect(merged).toBeGreaterThan((first ?? 0) + (second ?? 0) - 2);
    await expect(page.locator('.plain .docpic.have img')).toHaveCount(1);
  } finally {
    await api(request, 'mine_doc_unpublish', { id });
    await api(request, 'mine_doc_del', { id });
  }
});

test('a library file made of a Word file has its picture inside it', async ({ page }) => {
  const pack = join(dir, 'עם תמונות.eshkolot');
  writeFileSync(join(dir, 'map.tsv'), 'rich-book.docx\tספר עם תמונה\tבדיקה\n');
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'build-folder', join(dir, 'books'), join(dir, 'map.tsv'), pack, '--id', 'pics', '--name', 'עם תמונות'], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(pack) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-packsIndex', JSON.stringify('')); });
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  await page.evaluate(() => {
    const f = LIB.files.find(x => x.title === 'ספר עם תמונה');
    if (!f) throw new Error('the book is not in the library');
    go({ p: f.path, m: 'plain' });
  });
  await expect(page.locator('.plain > p[data-i] > .wtb')).toHaveCount(3);
  await expect(page.locator('.plain .docpic.have img')).toHaveCount(1);
});
