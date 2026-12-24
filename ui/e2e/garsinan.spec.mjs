// The tool "הכי גרסינן" (reader/src/76-garsinan.js, the engine's garsinan.rs): the readings of the Bavli and the
// Rambam in their witnesses. The data are built by packtool from the synopses, downloaded from their own manifest
// the first time the tool is opened, shown in a tab of their own, and inside the reader beside a daf of the Bavli.
import { test, expect } from '@playwright/test';
import { writeFileSync, readFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';
const dir = mkdtempSync(join(tmpdir(), 'ok-garsinan-'));
const url = f => `http://127.0.0.1:8791/file?path=${encodeURIComponent(f)}`;

// a daf of Tamid (the test library has its text) and a chapter of the Rambam, in the form of the project's files
const hdr = ['', 'וילנא', 'מינכן 95', 'CUL: T-S F 1(1).65'];
const words = [
  ['ע"ב 1 - 10', 'בשלשה', 'בשלשה', ''],
  ['ע"ב 1 - 10', 'מקומות', 'מקומות', 'מקומות'],
  ['ע"ב 1 - 10', 'הכהנים', "הכהני'", 'הכהנים'],
  ['ע"ב 1 - 10', 'שומרים', '', 'שומרים'],
  ['ע"ב 1 - 10', '', 'עומדים', ''],
  ['ע"ב 1 - 10', 'בבית', 'בית', '..'],
  ['ע"ב 1 - 10', 'המקדש', 'המקדש', ''],
];
const input = [
  { p: 'פרידברג בבלי/36 - מסכת תמיד/סינופסיס תמיד, כה.xlsx', s: [
    { n: 'סינופסיס מילים', r: [['בבלי, תמיד, כה'], ['©'], hdr, ...words] },
    { n: 'סינופסיס שורות', r: [['בבלי, תמיד, כה'], ['©'], hdr, ['ע"ב 1 - 10', 'בשלשה מקומות הכהנים שומרים בבית המקדש', "בשלשה מקומות הכהני' עומדים בית המקדש", '..מקומות הכהנים שומרים ..']] }] },
  { p: 'פרידברג בבלי/36 - מסכת תמיד/רשימת עדי הנוסח.docx', d: ['דף כה:', ' ', 'וילנא', 'מהדורות', ' ', 'Cod. hebr. 95 |מינכן 95|', 'כתבי יד "שלמים"', ', Munich (State)', 'אשכנזי | 1342', ' '] },
  { p: 'פרידברג רמבם/01 - ספר המדע/1 - הלכות יסודי התורה/סינופסיס בטורים_רמב_ם, ספר המדע, הלכות יסודי התורה, פרק ראשון.xlsx', s: [
    { n: 'x', r: [['רמב_ם'], ['©'], ['', 'דפוס רומי ר"מ', 'רמב"ם יד שבתי פרנקל'], ['א', 'יסוד היסודות ועמוד החכמות', 'א יסוד היסודות ועמוד החכמה']] }] },
];
const jsonl = join(dir, 'synopses.jsonl');
writeFileSync(jsonl, input.map(x => JSON.stringify(x)).join('\n') + '\n');
const data = join(dir, 'garsinan.sqlite');
execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'garsinan', jsonl, data, '--version', '7'], { cwd: resolve('..'), stdio: 'inherit' });
// the same with a corpus of Otzaria's synopsis plugin (shown only when the data hold it)
const plug = join(dir, 'plugin');
mkdirSync(join(plug, 'data', 'n'), { recursive: true });
writeFileSync(join(plug, 'data', 'n', 'n01.js'), 'window.SYN_DATA(1,' + JSON.stringify([{ book: 'ברכות', chapter: 'פרק א', witnesses: [{ key: 'w1', name: 'קאופמן', fullName: 'כתב יד קאופמן A50' }, { key: 'w2', name: 'פרמה' }],
  units: [{ ref: 'משנה א', cells: { w1: 'מאמתי קורין את שמע בערבים', w2: 'מאימתי קורין את שמע בלילות' } }] }]) + ');');
const data2 = join(dir, 'garsinan-extra.sqlite');
execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'garsinan', jsonl, data2, '--version', '8', '--extra', plug], { cwd: resolve('..'), stdio: 'inherit' });
const bytes = readFileSync(data);
const MAN = join(dir, 'manifest.json');
writeFileSync(MAN, JSON.stringify({ version: 7, date: '2026-12-15', file: { url: url(data), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }));

test.describe.configure({ mode: 'serial' });

// the reader with the test library's Bavli
async function open(page){
  const answers = [lib.bavliPack];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(m => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); localStorage.setItem('ok-desk-garsinanManifest', m); }, url(MAN));
  await page.goto(READER);
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}

test('downloaded at the first opening; the readings of a daf in three views, against a base of the user\'s choice', async ({ page }) => {
  await open(page);
  await page.evaluate(() => DESK.call('garsinan_remove', {}));
  await page.evaluate(() => { grStatus(); S.grOrder = {}; S.grOff = []; delete S.grView; delete S.grMinor; save(); });

  // in the tools menu; opening it downloads the data
  await page.locator('#tbTools').click();
  await page.locator('#toolsPop [data-t="garsinan"]').click();
  await expect(page.locator('#grBox .grbody section')).toHaveCount(1, { timeout: 30_000 });
  expect(await page.evaluate(async () => (await DESK.call('garsinan_status', {})).installed.version)).toBe(7);
  await expect(page.locator('#grBook')).toHaveValue('0');
  await expect(page.locator('.grp')).toHaveText('ע"ב 1 - 10');
  expect(await page.evaluate(() => S.tabs[S.tabIdx].title)).toBe('הכי גרסינן – תמיד כה');
  // the daf by amudim: this passage is all in ע"ב
  await expect(page.locator('.gramud')).toHaveText('דף כה ע"ב');
  expect(await page.locator('#grUnitSel').inputValue()).toMatch(/^\d+:ב$/);

  // the apparatus (the first view): Munich by its siglum, its name and details on hover; spelling alone not listed
  await expect(page.locator('.grbase')).toContainText('בשלשה מקומות הכהנים שומרים');
  await expect(page.locator('.grae')).toHaveCount(1);
  await expect(page.locator('.grae .sg').first()).toHaveText('מ95');
  expect(await page.locator('.grae .sg').first().getAttribute('title')).toContain('מינכן 95');
  // spelling shown too, in a colour of its own
  await page.locator('#grMinor').uncheck();
  await expect(page.locator('.grae')).toHaveCount(2);
  await expect(page.locator('.grav.m')).toHaveCount(1);
  // a siglum inside a reading with a title of its own: only our tip, the titles around it wait meanwhile (Windows
  // showed the reading's beside it)
  await page.locator('.grav.m .sg').first().hover();
  await expect(page.locator('#otip.on')).toContainText('מינכן 95');
  expect(await page.evaluate(() => [...document.querySelectorAll('.grav.m [title], .grav.m[title]')].length)).toBe(0);
  await page.mouse.move(5, 5);
  await expect(page.locator('#otip.on')).toHaveCount(0);
  await expect(page.locator('.grav.m')).toHaveAttribute('title', 'הבדל של כתיב או קיצור');
  await page.locator('#grMinor').check();
  // the key of the sigla
  await page.locator('#grKey').click();
  await expect(page.locator('.grkey')).toContainText('מ95');
  await expect(page.locator('.grkey')).toContainText('ג1');
  await page.keyboard.press('Escape');

  // the whole texts side by side: the fragment only where it is extant, nothing marked as lacking
  await page.locator('[data-view="full"]').click();
  await expect(page.locator('.grfull th b')).toHaveText(['וי', 'מ95', 'ג1']);
  await expect(page.locator('.grfull tbody tr:not(.grfp):not(.gramudr) td').nth(1)).toContainText('עומדים');
  await expect(page.locator('.grfull td .c2')).toHaveText('בית');
  await expect(page.locator('.grfull .c3')).toHaveCount(0);
  // a word of the base that a witness lacks is shown in its place, struck through (Munich has no שומרים)
  await expect(page.locator('.grfull tbody tr:not(.grfp):not(.gramudr) td').nth(1).locator('.grlk')).toHaveText('שומרים');
  await expect(page.locator('.grfull td.grb .grlk')).toHaveCount(0);
  // a witness's whole text copied (without the base's words it lacks)
  await page.evaluate(() => { navigator.clipboard.writeText = async t => { window.__cp = t; }; });
  await page.locator('.grfull [data-copy]').nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__cp || '')).toContain('עומדים');
  expect(await page.evaluate(() => window.__cp)).not.toContain('שומרים');
  // the details of a manuscript
  await page.locator('.grfull th', { hasText: 'מינכן 95' }).click({ position: { x: 20, y: 30 } });
  await expect(page.locator('.grpop')).toContainText('Munich (State)');
  await page.keyboard.press('Escape');
  // a column dragged to another place
  await page.locator('.grfull th').nth(2).dragTo(page.locator('.grfull th').nth(1));
  await expect.poll(() => page.evaluate(() => S.grOrder.bavli)).toEqual(['CUL: T-S F 1(1).65', 'מינכן 95']);
  await expect(page.locator('.grfull th b')).toHaveText(['וי', 'ג1', 'מ95']);
  await page.evaluate(() => { S.grOrder = {}; save(); });

  // word against word, another base
  await page.locator('[data-view="table"]').click();
  await expect(page.locator('.grtab th')).toHaveCount(3);
  await page.locator('#grBase').selectOption({ label: 'מינכן 95' });
  await expect(page.locator('.grtab th.grb')).toContainText('מינכן 95');
  expect(await page.evaluate(() => S.grBase.bavli)).toBe('מינכן 95');
  await page.locator('#grBase').selectOption({ label: 'וילנא' });

  // a witness hidden
  await page.locator('#grWitBtn').click();
  await page.locator('.grpop [data-nog]').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.grtab th')).toHaveCount(2);
  expect(await page.evaluate(() => S.grOff)).toEqual(['CUL: T-S F 1(1).65']);
  await page.locator('#grWitBtn').click();
  await page.locator('.grpop [data-all]').click();
  await page.keyboard.press('Escape');

  // the Rambam: aligned to Frankel, the halacha's number left out
  await page.locator('[data-view="app"]').click();
  await page.locator('[data-corp="rambam"]').click();
  await expect(page.locator('.grp')).toHaveText('א');
  await expect(page.locator('#grBase')).toHaveValue('1');
  await expect(page.locator('.grbase')).toContainText('יסוד היסודות ועמוד החכמה');
  await expect(page.locator('.grae')).toContainText('החכמה');
  await expect(page.locator('.gramud')).toHaveCount(0);
});

test('from a daf open in the reader: its readings beside the text, and in the tool\'s tab', async ({ page }) => {
  await open(page);
  await page.evaluate(() => grStatus());
  await page.evaluate(() => { const f = LIB.files.find(x => x.title === 'תמיד'); go({ p: f.path }); });
  await expect(page.locator('#bGr5')).toHaveText('נוסחאות');
  await page.locator('#bGr5').click();
  await expect(page.locator('#content .grtext')).toContainText('בשלשה מקומות');
  await expect(page.locator('#bGr5')).toHaveText('חזרה לספר');
  // beside the daf the tool is as high as the window and only its body scrolls, so the witnesses' row stays on top
  await page.locator('[data-view="full"]').click();
  const fit = await page.evaluate(() => {
    const m = document.querySelector('#main'), b = document.querySelector('#content .grbody');
    return { page: m.scrollHeight - m.clientHeight, body: getComputedStyle(b).overflowY, th: getComputedStyle(document.querySelector('#content .grfull th')).position };
  });
  expect(fit).toEqual({ page: 0, body: 'auto', th: 'sticky' });
  await page.locator('[data-view="app"]').click();
  await page.locator('#grTab').click();
  await expect(page.locator('#grBox .grtext')).toContainText('בשלשה מקומות');
  await page.evaluate(() => DESK.call('garsinan_remove', {}));
});

test('the apparatus, the search in the witnesses, their order, the view copied and saved; another corpus only when the data hold it', async ({ page }) => {
  await open(page);
  await page.evaluate(() => DESK.call('garsinan_remove', {}));
  await page.evaluate(p => DESK.call('garsinan_import', { path: p }), data);
  await page.evaluate(() => { GR.st = null; GR.toc = null; GR.cache.clear(); S.grMinor = true; S.grOrder = {}; S.grOff = []; S.grView = 'app'; save(); grOpen(); });
  await page.waitForSelector('.grapp');
  // two corpora: buttons
  await expect(page.locator('[data-corp]')).toHaveCount(2);
  await page.locator('[data-corp="bavli"]').click();
  // the apparatus: numbered places, the witnesses that read so
  await expect(page.locator('.grbase')).toContainText('בשלשה מקומות הכהנים שומרים');
  await expect(page.locator('.grae')).toHaveCount(1);
  await expect(page.locator('.grae').first()).toContainText('שומרים בבית');
  // a note's number leads to the note of its own passage: the numbers begin again in every passage
  await page.evaluate(() => { const s = document.querySelector('.grseg1'); s.after(s.cloneNode(true)); });
  await page.locator('.grseg1').nth(1).locator('.grbase sup[data-n="1"]').click();
  await expect(page.locator('.grseg1').nth(1).locator('.grae.grhit')).toHaveCount(1);
  await expect(page.locator('.grseg1').nth(0).locator('.grae.grhit')).toHaveCount(0);
  await page.evaluate(() => document.querySelectorAll('.grseg1')[1].remove());
  await expect(page.locator('.grae').first()).toContainText('עומדים בית');
  await expect(page.locator('.grae .sg', { hasText: 'מ95' })).toHaveCount(1);
  // spelling too: one more place
  await page.locator('#grMinor').uncheck();
  await expect(page.locator('.grae')).toHaveCount(2);
  await expect(page.locator('.grae').first()).toContainText("הכהני'");
  await page.locator('#grMinor').check();

  // the search: here, and in the whole corpus
  await page.locator('#grQ').fill('עומדים');
  await page.locator('#grQ').press('Enter');
  await expect(page.locator('#grQn')).toHaveText('1 מקומות');
  await page.locator('[data-view="full"]').click();
  await expect(page.locator('.grfull .grhit')).toHaveText('עומדים');
  await page.locator('#grQAll').click();
  await expect(page.locator('.grfind .r')).toHaveCount(1);
  await expect(page.locator('.grfind .r .s mark')).toHaveText('עומדים');
  // found in a witness, not in the base
  await page.locator('#grFOnly').check();
  await expect(page.locator('.grfind .r')).toHaveCount(1);
  await page.locator('#grFClose').click();
  await page.locator('#grQ').fill('');
  await page.locator('#grQ').press('Enter');

  // the witnesses' order
  await page.locator('#grWitBtn').click();
  await page.locator('.grwo [data-dn]').first().click();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => S.grOrder.bavli)).toEqual(['CUL: T-S F 1(1).65', 'מינכן 95']);
  await expect(page.locator('.grfull th b')).toHaveText(['וי', 'ג1', 'מ95']);

  // the editors' marks explained; the view saved as an Excel file
  await page.locator('#grMore').click();
  await page.locator('[data-a="signs"]').click();
  await expect(page.locator('.grsig')).toContainText('נמחק בכתב היד');
  await page.keyboard.press('Escape');
  const x = join(dir, 'out.xlsx');
  await page.evaluate(p => { DESK.saveAs = async () => p; }, x);
  await page.locator('#grMore').click();
  await page.locator('[data-a="xlsx"]').click();
  await expect.poll(() => { try { return readFileSync(x).length > 1000; } catch { return false; } }).toBe(true);

  // data with another corpus: it is offered, and its units are shown
  await page.evaluate(p => DESK.call('garsinan_import', { path: p }), data2);
  await page.evaluate(() => { GR.toc = null; GR.cache.clear(); grRedraw(); });
  await expect(page.locator('#grCorp option')).toHaveText(['בבלי', 'רמב"ם', 'משנה']);
  await page.locator('#grCorp').selectOption('mishnah');
  await page.locator('[data-view="app"]').click();
  await expect(page.locator('.grbase')).toContainText('מאמתי קורין את שמע בערבים');
  await expect(page.locator('.grae')).toContainText('בלילות');
  await page.evaluate(() => DESK.call('garsinan_remove', {}));
});

test('the tool\'s settings page follows a check and a download of the data by itself', async ({ page }) => {
  await open(page);
  await page.evaluate(() => DESK.call('garsinan_remove', {}));
  await page.evaluate(async () => { await grStatus(); openSettings(['tools', 'tool-garsinan']); });
  await expect(page.locator('#okSet .mkinfo')).toContainText('הנתונים עוד לא הורדו');
  // a tool's page is a sub-page of the section כלים
  expect(await page.evaluate(() => [SETW.cur, SETW.path])).toEqual(['tools', ['tool-garsinan']]);
  await page.locator('#okSet button', { hasText: 'בדיקה עכשיו' }).click();
  await expect(page.locator('#okSet .mkinfo')).toContainText('גרסה 7', { timeout: 30_000 });
  await page.evaluate(() => DESK.call('garsinan_remove', {}));
});
