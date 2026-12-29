// A PDF book is never one of the texts beside a text (85-comm-kids.ts): its words are what the OCR read of a scan. It
// is not in the list of commentaries, a choice kept from before that names it shows no window for it, and a book whose
// only commentary is a PDF opens as text; the library still knows whose commentary it is, and it opens by itself.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'פירוש סרוק');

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

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  const verses = Array.from({ length: 4 }, (_, i) => `פסוק מספר ${i + 1} של הספר`);
  for (const name of ['דברים', 'ויקרא']) writeFileSync(join(dir, 'תורה', `${name}.txt`), `<h1>${name}</h1>\n<h2>פרק א</h2>\n${verses.join('\n')}\n`);
  writeFileSync(join(dir, 'תורה', 'ספורנו על דברים.txt'), '<h1>ספורנו על דברים</h1>\n<h2>פרק א</h2>\n<h3>פסוק א</h3>\nדברי הספורנו על הפסוק הראשון\n');
  writeFileSync(join(dir, 'תורה', 'חזקוני על דברים.pdf'), pdf('A scanned commentary'));
  writeFileSync(join(dir, 'תורה', 'חזקוני על ויקרא.pdf'), pdf('Another scanned commentary'));
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'דברים' && f.children.length === 2) && LIB.files.some(f => f.title === 'ויקרא' && f.children.length === 1)`);
}
const book = (t: string) => `LIB.files.find(f => f.title === '${t}')`;

test('a PDF commentary is not offered beside the text, and a kept choice that names it shows nothing', async ({ page }) => {
  await open(page);
  // a choice kept by an older version, with the PDF in it
  await page.evaluate(`S.sel[selCorp(${book('דברים')})] = childMetas(${book('דברים')}).map(k => comKey(k.label)); save()`);
  await page.evaluate(`go({ p: ${book('דברים')}.path, u: 0, m: 'mg' })`);
  await page.locator('#baseText .v', { hasText: 'פסוק מספר 1' }).click();
  const tiles = page.locator('#mg2 .mgc.tile .mgcn');
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toContainText('ספורנו');
  await page.locator('#mg2pick').click();
  const rows = page.locator('.mgp .mgpl .mgpr');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('ספורנו');
  // "all" takes no PDF either
  expect(await page.evaluate(`mgAll(${book('דברים')}, CACHE.get(${book('דברים')}.id)).map(k => k.ext)`)).toEqual(['txt']);
  expect(await page.evaluate(`defaultSel(${book('דברים')}).length`)).toBe(1);
});

test('a book whose only commentary is a PDF opens as text; the PDF still opens, and knows its text', async ({ page }) => {
  await open(page);
  await page.evaluate(`go({ p: ${book('ויקרא')}.path, u: 0 })`);
  await expect(page.locator('.plain')).toContainText('פסוק מספר 1');
  await expect(page.locator('#mg2')).toHaveCount(0);
  await expect(page.locator('[data-m5="mg"]')).toHaveCount(0);
  expect(await page.evaluate(`LIB.files[${book('חזקוני על ויקרא')}.target].title`)).toBe('ויקרא');
  await page.evaluate(`go({ p: ${book('חזקוני על ויקרא')}.path })`);
  await expect(page.locator('.pdfv')).toBeVisible();
});
