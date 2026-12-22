// What the program gives back: a PDF that was left is closed in the engine half a minute later (also the second time it
// is opened), and the window keeps the citations ("מצוטט ב…") of the last few books only.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

/** a small PDF of one page with a line of text */
function pdf(text: string): string {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    (c => `<< /Length ${c.length} >>\nstream\n${c}\nendstream`)(`BT /F1 24 Tf 40 500 Td (${text}) Tj ET`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n'; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  return out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
const BOOKS = 8;
function folder(name: string): string {
  const dir = join(lib.base, 'זיכרון', name);
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= BOOKS; i++) writeFileSync(join(dir, `ספר ${i}.txt`), `<h1>ספר ${i}</h1>\n<h2>פרק א</h2>\nשורה של ספר ${i}\n`);
  writeFileSync(join(dir, 'מסמך.pdf'), pdf('A page'));
  return dir;
}
async function openLibrary(page: Page, dir: string) {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(n => LIB.ready && LIB.files.length === n, BOOKS + 1);
}

test('a PDF that was left is closed in the engine half a minute later, the second time it is opened too', async ({ page }) => {
  await page.clock.install();
  await openLibrary(page, folder('מסמך'));
  test.skip(!await page.evaluate<boolean>('pdfEngineOk()'), 'the engine has no PDFium here');
  // every request to close a document, as the engine gets it
  await page.evaluate(`window.__closed = []; { const call = DESK.call; DESK.call = (cmd, a) => { if (cmd === 'pdf_close') __closed.push(a.path); return call.call(DESK, cmd, a); }; }`);
  const path = await page.evaluate(() => LIB.files.find(f => f.path.endsWith('.pdf'))?.path ?? '');
  for (const times of [1, 2]) {
    await page.evaluate(p => { location.hash = '#p=' + encodeURIComponent(p); }, path);
    await page.waitForFunction('PDFV.nat && document.querySelector(".pdfp canvas")');
    await page.evaluate(() => { location.hash = ''; });
    await expect(page.locator('.pdfv')).toHaveCount(0);
    await page.clock.fastForward(31_000);
    await expect.poll(() => page.evaluate<number>('__closed.length'), { message: `left ${times} times` }).toBe(times);
  }
});

test('the window keeps the citations of the last few books only, and asks again for a book shown again', async ({ page }) => {
  await openLibrary(page, folder('ציטוטים'));
  // the engine's answer: every book is cited once, by itself
  await page.evaluate(`window.__asked = []; { const call = DESK.call; DESK.call = (cmd, a) => { if (cmd !== 'refs_to') return call.call(DESK, cmd, a); __asked.push(a.path); return Promise.resolve({ n: [a.path], by: { '1|1': '0,3' } }); }; }`);
  const state = () => page.evaluate<{ books: number; refs: string[]; asked: number }>(`({ books: CITED.size, refs: [...INDEX.refs.keys()].map(k => LIB.byPath.get(k.split('|')[0]).title).sort(), asked: __asked.length })`);
  await page.evaluate(`(async () => { for (let i = 1; i <= ${BOOKS}; i++) await citedLoad(LIB.files.find(f => f.title === 'ספר ' + i)); })()`);
  const all = await state();
  expect(all).toEqual({ books: 6, refs: [3, 4, 5, 6, 7, 8].map(i => `ספר ${i}`), asked: BOOKS });
  // a book whose citations are kept is not asked again, and it is now the last to go
  await page.evaluate(`citedLoad(LIB.files.find(f => f.title === 'ספר 3'))`);
  expect((await state()).asked).toBe(BOOKS);
  // one that was dropped is asked again, and the oldest of the others goes
  await page.evaluate(`citedLoad(LIB.files.find(f => f.title === 'ספר 1'))`);
  expect(await state()).toEqual({ books: 6, refs: [1, 3, 5, 6, 7, 8].map(i => `ספר ${i}`), asked: BOOKS + 1 });
});
