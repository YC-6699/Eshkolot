// The chapters of the Bavli by their names (reader/src/85-shas-chapters.ts): a step of the path that follows the reading,
// in the text itself and in a commentary on it, and the list in the panel of ספרי יסוד.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'פרקי השס', 'תלמוד בבלי');
const LET = ['', '', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב', 'יג', 'יד', 'טו', 'טז', 'יז', 'יח', 'יט', 'כ', 'כא', 'כב', 'כג', 'כד', 'כה', 'כו', 'כז', 'כח', 'כט', 'ל', 'לא', 'לב'];
// (Megillah: its chapters begin on ב. יז. כא. כה:)
const STARTS: Record<string, [string, string]> = { 'יז.': ['מגילה נקראת', 'הקורא למפרע'], 'כא.': ['הקורא למפרע', 'הקורא עומד'], 'כה:': ['הקורא עומד', 'בני העיר'] };

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  const text = ['<h1>מגילה</h1>'], com = ['<h1>פרשן על מגילה</h1>'];
  for (let d = 2; d <= 32; d++) for (const side of ['.', ':']) {
    const daf = (LET[d] ?? '') + side, start = STARTS[daf];
    text.push(`<h2>דף ${daf}</h2>`);
    for (let i = 1; i <= 4; i++) text.push(`שורה ${i} של דף ${daf} ובה מילים אחדות מן הגמרא ועוד מילים`);
    if (start) text.push(`הדרן עלך ${start[0]}`, `<big><strong>מתני׳</strong></big> ${start[1]} וכל דברי המשנה הזאת`, 'שורה אחרי המשנה');
    // the commentary says nothing on the second chapter's first amud, and has no הדרן
    if (daf === 'יז.' || d % 3 === 0) continue;
    com.push(`<h2>דף ${daf}</h2>`, `<b>שורה.</b> דברי הפרשן על דף ${daf}`);
    if (start) com.push(`<b>${start[1]}.</b> דברי הפרשן על המשנה`);
  }
  writeFileSync(join(dir, 'מגילה.txt'), text.join('\n') + '\n');
  writeFileSync(join(dir, 'פרשן על מגילה.txt'), com.join('\n') + '\n');
});

async function open(page: Page, title: string, mode: 'plain' | 'mg') {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(join(lib.base, 'פרקי השס')) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'מגילה' && f.children.length === 1)`);
  await page.evaluate(`go({ p: LIB.files.find(f => f.title === '${title}').path, u: 0, m: '${mode}' })`);
  await expect(page.locator('#crPk')).toBeVisible();
}
const at = (page: Page) => page.evaluate<string>(`NAV.b.E[NAV.at].html.replace(/<[^>]+>/g, '')`);

for (const mode of ['plain', 'mg'] as const) {
  test(`the chapters of a tractate by name in the path (${mode})`, async ({ page }) => {
    await open(page, 'מגילה', mode);
    const step = page.locator('#crPk'), rows = page.locator('#crPop [data-pk]');
    await expect(step).toHaveText('פרק מגילה נקראת');
    await step.click();
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(3)).toContainText('בני העיר');
    await expect(rows.nth(3)).toContainText('דף כה:');
    await rows.nth(2).click();
    // the line of the Mishna itself, not the amud's first line
    await expect(step).toHaveText('פרק הקורא עומד');
    await expect(page.locator('#crumbs2')).toContainText('דף כא.');
    expect(await at(page)).toContain('הקורא עומד וכל דברי המשנה');
    // the step follows the reading, right after such a jump too
    await page.waitForTimeout(700);
    const box = await page.locator(mode === 'plain' ? '#main' : '#baseText').boundingBox();
    if (!box) throw new Error('no text');
    await page.mouse.move(box.x + box.width / 2, box.y + 60);
    await page.mouse.wheel(0, -500);
    await expect(step).toHaveText('פרק הקורא למפרע');
  });
}

test('a commentary with no marks of the chapters has them too', async ({ page }) => {
  await open(page, 'פרשן על מגילה', 'plain');
  await page.locator('#crPk').click();
  const rows = page.locator('#crPop [data-pk]');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('דף יז:');   // the first amud of the chapter it has something on
  await rows.nth(3).click();
  await expect(page.locator('#crPk')).toHaveText('פרק בני העיר');
  expect(await at(page)).toContain('בני העיר. דברי הפרשן על המשנה');
});

test('the chapters by name in the panel of the base texts', async ({ page }) => {
  await open(page, 'מגילה', 'plain');
  await page.locator('#tbBase').click();
  await page.locator('#bsp [data-corp="בבלי"]').click();
  await page.locator('#bspBody [data-par="1"]').click();
  await expect(page.locator('#bspBody [data-pk]')).toHaveCount(4);
  await page.locator('#bspBody [data-pk="1"]').click();
  await expect(page.locator('#crPk')).toHaveText('פרק הקורא למפרע');
  await expect(page.locator('#crumbs2')).toContainText('דף יז.');
});
