// השוואת נוסחים with more than two texts, its three views and what is no difference (reader/src/86-compare-tool.ts;
// the engine's texts_compare)
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const lib: { lib: string; second: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

async function reader(page: Page, dirs = [lib.lib, lib.second]) {
  const answers = dirs.slice();
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.waitForFunction('!!document.querySelector("#welcome") || (LIB.ready && LIB.files.length > 0)');
  if (await page.locator('#welcome #fxAdd').count()) {
    for (let n = 0; n < dirs.length; n++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');
}

const A = 'אמר רבי יוחנן הלכה כרבי מאיר\\nשורה שנייה זהה';
const B = "אמר ר' יוחנן הלכה כרבי יהודה\\nשורה שנייה זהה";
const C = 'אמר רבי יוחנן אין הלכה כרבי מאיר\\nשורה שנייה זהה';

test('three texts: columns, the main text with what differs under it, word against word; a text made the main one, taken out, added', async ({ page }) => {
  await reader(page);
  await page.evaluate(`S.cmpView = 'two'; S.cmpOnly = false; S.cmpAbbr = false; S.cmpIgnore = true; S.cmpPlene = false;
    S.cmpJobs = [{ id: 't3', a: { kind: 'text', text: '${A}', label: 'ראשון' }, b: { kind: 'text', text: "${B}", label: 'שני' }, more: [{ kind: 'text', text: '${C}', label: 'שלישי' }] }]; save(); go({ cmpt: 't3' });`);
  const picks = page.locator('.cmptpick');
  await expect(picks).toHaveCount(3);
  await expect(picks.nth(2)).toContainText('שלישי');
  await expect(page.locator('#cmptSwap')).toHaveCount(0);
  // columns: a column a text; the short word is the same word written otherwise, the other name another reading
  await expect(page.locator('.cmp5t.many thead th')).toHaveCount(4);
  await expect(page.locator('#cmpN')).toHaveText('3 הבדלים בשורה אחת מתוך 2');
  const row = page.locator('#cmpBody tr[data-r="0"]');
  await expect(row.locator('td').nth(2).locator('.cmpm')).toHaveText(["ר'"]);
  await expect(row.locator('td').nth(2).locator('.cmpo')).toHaveText(['יהודה']);
  await expect(row.locator('td').nth(3).locator('ins')).toHaveText(['אין']);
  await expect(row.locator('td').nth(1).locator('.cmpv')).toHaveText(['מאיר']);
  await expect(page.locator('#cmpBody tr[data-r="1"]')).toHaveClass(/same/);
  await expect(page.locator('#cmptFoot')).toContainText('ב שני');
  // the main text, and under the row what each of the others reads
  await page.locator('[data-cv="one"]').click();
  const ap = page.locator('#cmpBody p[data-r="0"] .cmpae');
  await expect(ap).toHaveCount(3);
  await expect(ap.nth(0)).toHaveText("רבי] ר' ב");
  await expect(ap.nth(1)).toHaveText('יוחנן +] אין ג');
  await expect(ap.nth(2)).toHaveText('מאיר] יהודה ב');
  await expect(page.locator('#cmpBody p[data-r="1"] .cmpae')).toHaveCount(0);
  // word against word: a line a text
  await page.locator('[data-cv="words"]').click();
  const tab = page.locator('#cmpBody .cmpw[data-r="0"] .cmpwt').first();
  await expect(tab.locator('tr')).toHaveCount(3);
  await expect(tab.locator('td.k4')).toHaveText(['אין']);
  await expect(tab.locator('td.k2')).toHaveText(['יהודה']);
  await expect(tab.locator('td.k1')).toHaveText(["ר'"]);
  // words written short are no difference when asked
  await page.locator('#cmpOpt').click();
  await page.locator('input[data-o="cmpAbbr"]').check();
  await expect(page.locator('#cmpN')).toHaveText('2 הבדלים בשורה אחת מתוך 2');
  await expect(page.locator('#cmpBody .cmpw[data-r="0"] td.k1')).toHaveCount(0);
  // only the rows that differ
  await page.locator('#cmpOpt').click();
  await page.locator('input[data-o="cmpOnly"]').check();
  await expect(page.locator('#cmpBody .cmpw')).toHaveCount(1);
  await expect(page.locator('#cmpBody .cmpgap')).toHaveText('שורה אחת זהה');
  // the second text becomes the main one
  await picks.nth(1).click();
  await page.locator('.cmptpop [data-act="base"]').click();
  await expect(picks.nth(0)).toContainText('שני');
  await expect(picks.nth(1)).toContainText('ראשון');
  // a text taken out: two are left, and they can change places again
  await picks.nth(2).click();
  await page.locator('.cmptpop [data-act="out"]').click();
  await expect(picks).toHaveCount(2);
  await expect(page.locator('#cmptSwap')).toBeVisible();
  // and one added
  await page.locator('#cmptAdd').click();
  await page.locator('.cmptpop .cmptta').fill('אמר רבי יוחנן');
  await page.locator('.cmptpop .cmptok').click();
  await expect(picks).toHaveCount(3);
  await expect(page.locator('.tab.cur')).toContainText('שני מול 2 נוסחים');
  // the kept comparison comes back with its three texts
  await page.reload();
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');
  await expect(page.locator('.cmptpick')).toHaveCount(3);
});

test('two texts: the same word written otherwise has a softer colour, and an acronym stands against its words', async ({ page }) => {
  await reader(page);
  await page.evaluate(`S.cmpView = 'two'; S.cmpOnly = false; S.cmpAbbr = false; S.cmpIgnore = true; S.cmpPlene = false;
    cmptStart({ kind: 'text', text: 'אמר ליה רבי יוחנן שלום', label: 'ראשון' }, { kind: 'text', text: 'א"ל רבי יוחנן שלם ברכה', label: 'שני' });`);
  const row = page.locator('#cmpBody tr[data-r="0"]');
  await expect(row.locator('td.b ins.m')).toHaveText(['א"ל', 'שלם']);
  await expect(row.locator('td.b ins:not(.m)')).toHaveText(['ברכה']);
  await expect(row.locator('td.a del.m')).toHaveText(['אמר', 'ליה', 'שלום']);
  await expect(page.locator('#cmptFoot')).toContainText('מהמילים זהות');
  await page.locator('[data-cv="one"]').click();
  await expect(page.locator('#cmpBody p[data-r="0"]')).toHaveText('אמר א"ל ליה רבי יוחנן שלום שלם ברכה');
});

test('a comparison kept with a name: listed, opened, renamed, taken off with its undo; words chosen join an open comparison', async ({ page }) => {
  await reader(page);
  await page.evaluate(`S.cmpView = 'two'; S.cmpJobs = [{ id: 'k1', a: { kind: 'text', text: '${A}', label: 'ראשון' }, b: { kind: 'text', text: "${B}", label: 'שני' } }]; save(); go({ cmpt: 'k1' });`);
  await expect(page.locator('.cmptpick')).toHaveCount(2);
  // kept under a name: the tab is called by it, and it outlives the twelve last ones
  await page.locator('#cmptKept').click();
  await expect(page.locator('.cmpknone')).toBeVisible();
  await page.locator('.cmpksave').click();
  await page.locator('.okdlg-in').fill('רבי יוחנן');
  await page.locator('.okdlg-ok').click();
  await expect.poll(() => page.evaluate('S.cmpJobs[0].name')).toBe('רבי יוחנן');
  await expect.poll(() => page.evaluate('cmptTitle()')).toBe('רבי יוחנן');
  await page.evaluate(`for (let n = 0; n < 20; n++) cmptKeep({ id: 'x' + n, a: null, b: null });`);
  expect(await page.evaluate(`S.cmpJobs.some(j => j.id === 'k1')`)).toBe(true);
  // a new comparison offers the kept ones under its chooser; a click opens it
  await page.locator('#cmptNew').click();
  await expect(page.locator('.cmptkept .cmpkr')).toHaveCount(1);
  await page.locator('.cmptkept .cmpko').click();
  await expect.poll(() => page.evaluate(`parseHash().cmpt`)).toBe('k1');
  await expect(page.locator('.cmptpick')).toHaveCount(2);
  // words chosen in a book go in as one more text of the comparison that is open
  expect(await page.evaluate('cmptAddName()')).toContain('רבי יוחנן');
  await page.evaluate(`cmptSelAdd({ text: 'אמר רבי יוחנן הלכה כרבי שמעון' })`);
  await expect(page.locator('.cmptpick')).toHaveCount(3);
  await expect(page.locator('.cmp5t.many thead th')).toHaveCount(4);
  // another name, then off the list, and back
  await page.locator('#cmptKept').click();
  await page.locator('.cmpkpop [data-ren]').click();
  await page.locator('.okdlg-in').fill('שם אחר');
  await page.locator('.okdlg-ok').click();
  await expect.poll(() => page.evaluate(`S.cmpJobs.find(j => j.id === 'k1').name`)).toBe('שם אחר');
  await page.locator('#cmptKept').click();
  await page.locator('.cmpkpop [data-del]').click();
  await expect.poll(() => page.evaluate(`S.cmpJobs.find(j => j.id === 'k1').name ?? null`)).toBe(null);
  await page.locator('#umUndo button').click();
  await expect.poll(() => page.evaluate(`S.cmpJobs.find(j => j.id === 'k1').name`)).toBe('שם אחר');
});

test('a long text is kept by the engine: the settings hold only its key, and a comparison put back finds it again', async ({ page, request }) => {
  await reader(page);
  const long = Array.from({ length: 400 }, (_, i) => `שורה מספר ${i} של הנוסח הראשון`).join('\n');
  const key: string = await page.evaluate(`(() => {
    const long = ${JSON.stringify(long)};
    S.cmpView = 'cols'; S.cmpOnly = false;
    cmptStart({ kind: 'text', text: long, label: 'ארוך' }, { kind: 'text', text: long.replace('מספר 7 ', 'מספר שבע '), label: 'קצר' });
    const a = S.cmpJobs[0].a;
    return a.text === undefined ? a.tk || '' : '';
  })()`);
  expect(key).toMatch(/^cmp:/);
  await expect(page.locator('#cmpBody [data-r="7"]')).toContainText('שבע');
  // the settings as they are saved hold no letter of it
  const saved = await page.evaluate(() => localStorage.getItem('ohalei-kedem') ?? '');
  expect(saved).toContain(key);
  expect(saved).not.toContain('שורה מספר 399');
  const kept = async (): Promise<Record<string, string>> => (await (await request.post('/api/user_texts', { data: { ks: [key] } })).json()) as Record<string, string>;
  await expect.poll(async () => (await kept())[key]).toBe(long);
  // the window opened again asks the engine for the words
  await page.reload();
  await page.waitForFunction('LIB.ready && LIB.files.length > 0');
  await expect(page.locator('#cmpBody [data-r="399"]')).toContainText('שורה מספר 399');
  // the text replaced by another, and the old comparison put back (an undo, a backup): its words are still there
  await page.evaluate(`{ const j = S.cmpJobs[0]; window.__old = JSON.parse(JSON.stringify(j.a)); cmptSet(j, 0, { kind: 'text', text: 'קצר מאוד', label: 'חדש' }); }`);
  await expect(page.locator('#cmpBody [data-r="0"]')).toContainText('קצר מאוד');
  await page.evaluate(`cmptSet(S.cmpJobs[0], 0, window.__old)`);
  await expect(page.locator('#cmpBody [data-r="399"]')).toContainText('שורה מספר 399');
  expect((await kept())[key]).toBe(long);
});

test('the next chapter in all the texts together: arrows and keys, a part chosen by hand keeps its distance, none for a pasted text', async ({ page }) => {
  // two editions of one book, a few chapters each
  const dir = mkdtempSync(join(tmpdir(), 'ok-cmp-'));
  for (const [name, word] of [['מהדורה ראשונה', 'נוסח'], ['מהדורה שנייה', 'גרסה']] as const) {
    writeFileSync(join(dir, name + '.txt'), `<h1>${name}</h1>\n` + ['א', 'ב', 'ג', 'ד'].map(c => `<h2>פרק ${c}</h2>\nזה ${word} של פרק ${c} בספר\n`).join(''));
  }
  await reader(page, [dir]);
  const at = (): Promise<string[]> => page.locator('.cmptu select').evaluateAll(l => l.map(x => (x as HTMLSelectElement).value));
  const start = (b: string): Promise<void> => page.evaluate(`{ S.cmpView = 'two'; S.cmpOnly = false; const path = LIB.files.find(f => f.title === 'מהדורה ראשונה').path, other = LIB.files.find(f => f.title === 'מהדורה שנייה').path; cmptStart({ kind: 'book', path, u: 0 }, ${b}); }`);
  const prev = page.locator('#cmptPrevU'), next = page.locator('#cmptNextU');
  await start(`{ kind: 'book', path: other }`);
  await expect.poll(at).toEqual(['0', '0']);
  await expect(prev).toBeDisabled();
  await next.click();
  await expect.poll(at).toEqual(['1', '1']);
  await expect(page.locator('#cmpN')).toHaveText('הבדל אחד בשורה אחת מתוך 1');
  await expect(page.locator('#cmpBody [data-r="0"]')).toContainText('של פרק ב');
  // the keys of the next and the previous chapter
  await page.keyboard.press('ArrowLeft');
  await expect.poll(at).toEqual(['2', '2']);
  await expect(prev).toBeEnabled();
  await page.keyboard.press('ArrowRight');
  await expect.poll(at).toEqual(['1', '1']);
  // a part chosen by hand
  await expect(prev).toBeEnabled();
  await page.locator('.cmptu select').nth(1).selectOption('2');
  await expect.poll(at).toEqual(['1', '2']);
  await expect(prev).toBeEnabled();
  await prev.click();
  await expect.poll(at).toEqual(['0', '1']);
  // a text that is no book has no next chapter
  await start(`{ kind: 'text', text: 'מילים שהודבקו', label: 'הודבק' }`);
  await expect(page.locator('#cmpBody [data-r="0"]')).toBeVisible();
  await expect(next).toHaveCount(0);
});
