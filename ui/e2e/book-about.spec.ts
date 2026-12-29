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
  await expect(w).toContainText('קריאה, העתקה, הדפסה וייצוא');
  await expect(w.locator('#bkaCredit')).toHaveText('בראשית. מהדורת בדיקה. מקור: מקור לדוגמה. רישיון: CC BY-SA 4.0.');
  // nothing invented: no author, no changes of ours where none is recorded
  await expect(w).not.toContainText('המחבר');
  await expect(w).not.toContainText('שינויים בספר');

  // the other book has no about of its own: only what the pack knows, no license
  await page.evaluate(() => { closePanel(); const f = LIB.files.find(b => b.title === 'ברכות'); if (f) bookAboutOpen(f); });
  await expect(w.locator('.bkatitle')).toHaveText('ברכות');
  await expect(w).not.toContainText('רישיון:');
  await expect(w.locator('#bkaCredit')).toHaveText('ברכות.');

  await expect(w).not.toContainText('זכויות');

  // the source's notice of rights (Otzaria's, at the head of the book): whole in the window, its links live, and in the credit line;
  // a whole license is folded behind its first line, and only that line is in the credit
  const withMore = (more: Partial<Engine.BookAbout>) => page.evaluate(async more => {
    closePanel();
    const call = DESK.call, f = LIB.files.find(b => b.title === 'ברכות');
    DESK.call = (async (cmd: string, args: unknown) => {
      const a = await (call as (c: string, x: unknown) => Promise<unknown>)(cmd, args);
      return cmd === 'book_about' ? { ...(a as Engine.BookAbout), ...more } : a;
    }) as typeof DESK.call;
    try { await bookAboutOpen(f); } finally { DESK.call = call; }
  }, more);
  await withMore({ rights: ['© כל הזכויות שמורות, מותר בשימוש אישי בלבד. <b>a@example.org</b>.'] });
  await expect(w.locator('.bkanote')).toHaveText('© כל הזכויות שמורות, מותר בשימוש אישי בלבד. <b>a@example.org</b>.');
  await expect(w).toContainText('בכפוף לזכויות שלמעלה');
  await expect(w.locator('#bkaCredit')).toHaveText('ברכות. © כל הזכויות שמורות, מותר בשימוש אישי בלבד. <b>a@example.org</b>.');
  await withMore({ rights: ["באדיבות 'אוצר'\nאפשר ללחוץ [כאן](https://example.org/w%28a%29) ולתקן את הדף", 'נלקח מהדף: [כאן](https://example.org/%D7%90), מתוך [האתר](https://example.org/)'] });
  await expect(w.locator('.bkanote a').first()).toHaveAttribute('href', 'https://example.org/w%28a%29');
  await expect(w.locator('#bkaCredit')).toHaveText("ברכות. באדיבות 'אוצר'. נלקח מהדף: https://example.org/א, מתוך האתר (https://example.org/).");
  await withMore({ rights: ['כל הזכויות שמורות ל"בדיקה".\n' + 'Permission is granted. '.repeat(40)] });
  await expect(w.locator('details .bkastart')).toHaveText('כל הזכויות שמורות ל"בדיקה".');
  await expect(w.locator('#bkaCredit')).toHaveText('ברכות. כל הזכויות שמורות ל"בדיקה".');

  // what the source tells of the book: its description (closed behind an arrow), its era, where and when it was printed
  const long = 'נדפס לראשונה בליוורנו. '.repeat(30).trim();
  await withMore({ short: 'ספר פולמוס.', long, generations: ['אחרונים'], print_places: ['ליוורנו'], print_dates: ['1861', 'ה\'תרכ"א'] });
  await expect(w).toContainText('תיאור הספר');
  await expect(w.locator('.bkadesc > div'), 'closed until its arrow is clicked').toBeHidden();
  await w.locator('.bkadesc summary').click();
  await expect(w.locator('.bkadesc > div')).toBeVisible();
  await expect(w.locator('.bkadesc > div')).toHaveText(`ספר פולמוס. ${long}`);
  await expect(w).toContainText('ליוורנו, ה\'תרכ"א (1861)');
  await expect(w).toContainText('אחרונים');

  // an author's article: the link says where it leads
  const author = { name: 'פלוני', about: null, years: null, places: null, era: null, from: null, aliases: [], books: [] };
  await withMore({ authors: [{ ...author, wiki: 'https://he.wikipedia.org/wiki/%D7%90' }, { ...author, name: 'אלמוני', wiki: 'https://www.hamichlol.org.il/%D7%90' }] });
  await expect(w.locator('.bkawiki')).toHaveText(['הערך בוויקיפדיה', 'הערך במכלול']);

  // a mistake in the book: "כתבו לנו", kind "טעות בספר", the book named
  await w.locator('#bkaReport').click();
  await expect(page.locator('#fbp [data-k="typo"]')).toHaveClass(/on/);
  await expect(page.locator('#fbText')).toHaveValue(/טעות בספר "ברכות" \(מאגר חבילה פתוחה\)/);
});

test('a more exact text shown in the place of another library\'s book says so; with the setting off the library\'s own text says nothing', async ({ page }) => {
  // a second library, whose בראשית is a more exact text of the open pack's (the correction "replaces")
  const dir = mkdtempSync(join(tmpdir(), 'ok-about-x-'));
  const pack = join(dir, 'מדויקת.okpack'), cwd = fileURLToPath(new URL('../../', import.meta.url));
  mkdirSync(join(dir, 'books', 'תנך', 'תורה'), { recursive: true });
  mkdirSync(join(dir, 'fixes'));
  writeFileSync(join(dir, 'books', 'תנך', 'תורה', 'בראשית.txt'), '<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא, בנוסח המדויק יותר\n');
  writeFileSync(join(dir, 'metadata.json'), '[]');
  writeFileSync(join(dir, 'fixes', 'a.json'), JSON.stringify({ work: 'exact:תנך/תורה/בראשית', note: '', replaces: 'test:תנך/תורה/בראשית' }));
  const tool = (...args: string[]) => execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', ...args], { cwd });
  tool('build-otzaria', join(dir, 'books'), pack, '--metadata', join(dir, 'metadata.json'), '--prefix', 'exact', '--id', 'exact', '--name', 'חבילה מדויקת', '--priority', '5');
  tool('fixes', pack, join(dir, 'fixes'));

  const answers = [lib.openPack, pack];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  for (const n of [1, 2]) {
    await page.locator('#pkAddFile').click();
    await expect(page.locator('#pkHave .lbitem')).toHaveCount(n);
  }
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
  const about = () => page.evaluate(() => { closePanel(); const f = LIB.files.filter(b => b.title === 'בראשית'); if (f.length === 1 && f[0]) bookAboutOpen(f[0]); return f.length; });
  const w = page.locator('#panel .bka');
  expect(await about(), 'one book, never two').toBe(1);
  await expect(w).toContainText('מוצג נוסח מדויק יותר, מתוך חבילה מדויקת');

  await page.evaluate(async () => { closePanel(); S.exactTexts = false; await scanLibrary(); });
  expect(await about(), 'one book, never two').toBe(1);
  await expect(w).toContainText('חבילה פתוחה');
  await expect(w).not.toContainText('נוסח מדויק יותר');
});
