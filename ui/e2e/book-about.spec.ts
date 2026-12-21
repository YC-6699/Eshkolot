// "אודות הספר" (the book's ⋯, 85-book-about.ts; the engine's book_about, about.rs): what the pack knows of the
// book, its source and license — put into a copy of a pack by `packtool about` — and nothing that no one gave.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

test('the book\'s ⋯ opens its about: source as a link, license, pack and version, and the report of a mistake', async ({ page }) => {
  // a copy of the open pack with the library's about files put in
  const dir = mkdtempSync(join(tmpdir(), 'ok-about-'));
  const pack = join(dir, 'עם אודות.okpack');
  copyFileSync(lib.openPack, pack);
  mkdirSync(join(dir, 'about', 'packs'), { recursive: true });
  writeFileSync(join(dir, 'about', 'sources.json'), '{}');
  writeFileSync(join(dir, 'about', 'authors.json'), '{}');
  writeFileSync(join(dir, 'about', 'packs', 'open.json'), JSON.stringify({
    pack: { about: 'חבילה לבדיקה.', url: 'https://example.org' },
    books: { 'test:תנך/תורה/בראשית': { edition: 'מהדורת בדיקה', source: { name: 'מקור לדוגמה', url: 'https://example.org/b' }, license: 'CC BY-SA 4.0', license_url: 'https://creativecommons.org/licenses/by-sa/4.0/' } },
  }));
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'about', pack, join(dir, 'about')], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });

  const answers = [pack];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  const work = await page.evaluate(() => LIB.files.find(f => f.title === 'בראשית')?.pack?.work ?? '');
  expect(work).toBe('test:תנך/תורה/בראשית');
  await page.evaluate(() => { const f = LIB.files.find(b => b.title === 'בראשית'); if (f) go({ p: f.path }); });
  await page.waitForFunction(() => ST.bookId != null && LIB.files[ST.bookId]?.title === 'בראשית');

  // from the menu ⋯ of the text view
  await expect(page.locator('#nvTools #bMore5')).toBeVisible({ timeout: 20_000 });
  await page.locator('#bMore5').click();
  await page.locator('#barMore #bAbout5').click();
  const w = page.locator('#panel .bka');
  await expect(w.locator('.bkatitle')).toHaveText('בראשית');
  await expect(w).toContainText('מהדורת בדיקה');
  await expect(w.locator('a[href="https://example.org/b"]')).toHaveText('מקור לדוגמה');
  await expect(w.locator('a[href^="https://creativecommons.org"]')).toHaveText('CC BY-SA 4.0');
  await expect(w).toContainText('חבילה פתוחה');
  await expect(w.locator('#bkaCredit')).toHaveText('בראשית. מהדורת בדיקה. מקור: מקור לדוגמה. רישיון: CC BY-SA 4.0.');
  // nothing invented: no author, no description, no fixes of ours (not the library אשכולות)
  await expect(w).not.toContainText('המחבר');
  await expect(w).not.toContainText('על הספר');
  await expect(w).not.toContainText('התיקונים שלנו');

  // the other book has no about of its own: only what the pack knows, no license
  await page.evaluate(() => { closePanel(); const f = LIB.files.find(b => b.title === 'ברכות'); if (f) bookAboutOpen(f); });
  await expect(w.locator('.bkatitle')).toHaveText('ברכות');
  await expect(w).not.toContainText('רישיון:');
  await expect(w.locator('#bkaCredit')).toHaveText('ברכות.');

  // a mistake in the book: "כתבו לנו", kind "טעות בספר", the book named
  await w.locator('#bkaReport').click();
  await expect(page.locator('#fbp [data-k="typo"]')).toHaveClass(/on/);
  await expect(page.locator('#fbText')).toHaveValue(/טעות בספר "ברכות" \(מאגר חבילה פתוחה\)/);
});
