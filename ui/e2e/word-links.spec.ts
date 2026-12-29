// The words of a verse and what is written on them (85-word-links.ts, the engine's wordlinks.rs / wordtargum.rs): a click on
// a word marks the passages of the commentaries that speak of it, and the very word of Onkelos; a click on a passage marks
// its words in the verse. Several passages written in one line are each a passage of its own. A commentary on Rashi is linked
// to the words of Rashi alone (85-gloss-links.ts, glosslinks.rs).
import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const dir = join(lib.base, 'מילים');
const text = (title: string, on: [string, string[]][]) => `<h1>${title}</h1>\n<h2>פרק א</h2>\n${on.map(([v, l]) => (v ? `<h3>פסוק ${v}</h3>\n` : '') + l.join('\n')).join('\n')}\n`;
const long = Array.from({ length: 120 }, (_, i) => `המשך דברי הפירוש ${i + 1}`).join(' ');

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  const put = (title: string, on: [string, string[]][]) => writeFileSync(join(dir, 'תורה', title.replaceAll('"', '') + '.txt'), text(title, on));
  put('בראשית', [['', ['בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ׃', 'וְהָאָ֗רֶץ הָיְתָ֥ה תֹ֙הוּ֙<sup class="footnote-marker">א</sup><i class="footnote">תהו בהערה</i> וָבֹ֔הוּ וְחֹ֖שֶׁךְ עַל־פְּנֵ֣י תְה֑וֹם', 'וַיֹּ֥אמֶר אֱלֹהִ֖ים יְהִ֣י א֑וֹר וַֽיְהִי־אֽוֹר׃']]]);
  put('רש"י על בראשית', [['א', ['<b>בראשית.</b> ראשון']], ['ב', [`<b>והארץ.</b> תחילה ${long}`, '<b>תהו ובהו.</b> לשון תמה', '<b>על פני תהום.</b> על פני המים']]]);
  put('מזרחי על בראשית', [['ב', ['<b>לשון תמה.</b> פירוש ולא לשון ריקות', '<b>תהו ובהו. לשון תמה.</b> עוד בענין']]]);
  put('רמבן על בראשית', [['ב', ['<b>והארץ</b> <b>היתה</b> - ראשון בקטע. <b>תהו</b> - שני בקטע. <b>ובהו</b> - שלישי בקטע']]]);
  put('תרגום אונקלוס על בראשית', [['א', ['בְּקַדְמִין בְּרָא יְיָ יָת שְׁמַיָּא וְיָת אַרְעָא:']], ['ב', ['וְאַרְעָא הֲוַת צָדְיָא וְרֵיקַנְיָא וַחֲשׁוֹכָא עַל אַפֵּי תְהוֹמָא']], ['ג', ['וַאֲמַר יְיָ יְהֵי נְהוֹרָא וַהֲוָה נְהוֹרָא:']]]);
  // Rav Saadia's own words, and under each a line of their translation (a window of two columns)
  put('תרגום ותפסיר רסג על בראשית', [['א', ['אֻוַּלֻ מַא כַ\'לַקַ אַללַּהֻ אַלסַּמַאוַאתִ וַאלּאַרץַ\'', '<small>תרגום:</small> תְּחִלַּת מַה שֶּׁבָּרָא אֱלֹהִים, הַשָּׁמַיִם וְהָאָרֶץ.']], ['ב', ['וַאלּאַרץֻ\' כַּאנַת', '<small>תרגום:</small> וְהָאָרֶץ הָיְתָה']]]);
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto('/index.html?desk=1');
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'בראשית' && f.children.length === 5)`);
  // what the line links of a library say, told here: מזרחי is on Rashi
  await page.evaluate(`glossSet([['מזרחי על בראשית', 'רשי על בראשית']])`);
}
async function show(page: Page, kids = 3) {
  await page.evaluate(`{ const f = LIB.files.find(f => f.title === 'בראשית'); S.sel[corpusOf(f)] = childMetas(f).filter(k => ${kids} > 1 || /רש"י/.test(k.title)).map(k => norm(mgLab(k))); go({ p: f.path, u: 0, m: 'mg' }); }`);
  await expect(page.locator('#mg2 .mgc[data-cid]').first()).toBeVisible();
}
/** Clicks the word (its letters) that is drawn in an element. */
async function word(page: Page, el: Locator, w: string) {
  await el.click({ trial: true });   // (once it stands still)
  const p = await el.evaluate((e, w) => {
    const at = new Function('e', 'w', 'const u = wlUnits(e).find(x => x.t === w); const r = document.createRange(); r.setStart(u.sn, u.so); r.setEnd(u.en, u.eo); return r.getBoundingClientRect();');
    const b = at(e, w) as DOMRect;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }, w);
  await page.mouse.click(p.x, p.y);
}
/** The words marked, without vowels, of one of the page's highlights. */
const marked = (page: Page, name: string) => page.evaluate(`[...(CSS.highlights.get(${JSON.stringify(name)}) || [])].map(r => { const g = document.createRange(); g.setStart(r.startContainer, r.startOffset); g.setEnd(r.endContainer, r.endOffset); return g.toString().replace(/[\\u0591-\\u05c7]/g, '').trim(); })`) as Promise<string[]>;
const verse2 = (page: Page) => page.locator('#baseText .v[data-i="3"]');

test('a click on a word of the verse shows what is written on it, and the word of Onkelos', async ({ page }) => {
  await open(page);
  await show(page);
  await word(page, verse2(page), 'תהו');
  await expect(page.locator('.mgl.es-anc')).toHaveText(['תהו ובהו. לשון תמה']);
  // the passage is brought into its own window, under the long one before it
  await expect(page.locator('.mgl.es-anc')).toBeInViewport();
  expect(await marked(page, 'wl-part')).toEqual(['תהו - שני בקטע.']);
  // only the word of Onkelos is painted: nothing in the verse itself
  expect(await marked(page, 'es-an')).toEqual(['צדיא']);
  // another word; with the vowels and the cantillation hidden the words are found as well
  await page.evaluate(`S.nikud = false; S.teamim = false; applySettings(); route()`);
  await word(page, verse2(page), 'תהום');
  await expect(page.locator('.mgl.es-anc')).toHaveText(['על פני תהום. על פני המים']);
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהומא']);
  expect(await marked(page, 'wl-part')).toEqual([]);
  // another verse taken in hand: the marks go
  await page.evaluate(`mgSelect(2, { user: true })`);
  await expect(page.locator('.mgl.es-anc')).toHaveCount(0);
  expect(await marked(page, 'es-an')).toEqual([]);
});

test('a click on a passage shows its words in the verse', async ({ page }) => {
  await open(page);
  await show(page);
  // (its window is long: a click on its word brings it into view)
  await word(page, verse2(page), 'ובהו');
  await expect(page.locator('.mgl.es-anc')).toBeInViewport();
  await page.locator('.mgl', { hasText: 'לשון תמה' }).first().click();
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהו', 'ובהו']);
  // one of several passages of a line
  await page.locator('.mgl b', { hasText: 'היתה' }).click();
  await expect.poll(() => marked(page, 'es-an')).toEqual(['והארץ', 'היתה']);
  expect(await marked(page, 'wl-part')).toEqual(['והארץ היתה - ראשון בקטע.']);
  // a word of Onkelos and the word it translates
  await word(page, page.locator('.mgl', { hasText: 'תְהוֹמָא' }), 'וריקניא');
  await expect.poll(async () => (await marked(page, 'es-an')).sort()).toEqual(['ובהו', 'וריקניא']);
});

test('another word of the same verse asks the engine nothing', async ({ page }) => {
  await open(page);
  await show(page);
  await page.evaluate(`{ window.wlAsked = 0; const c = DESK.call; DESK.call = (cmd, ...a) => { if (cmd === 'word_links') window.wlAsked++; return c.call(DESK, cmd, ...a); }; }`);
  await word(page, verse2(page), 'תהו');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['צדיא']);
  await word(page, verse2(page), 'תהום');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהומא']);
  expect(await page.evaluate('window.wlAsked')).toBe(1);
  // another verse: asked anew
  await word(page, page.locator('#baseText .v[data-i="4"]'), 'אור');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['נהורא']);
  expect(await page.evaluate('window.wlAsked')).toBe(2);
});

test('one commentary between the verses', async ({ page }) => {
  await open(page);
  await page.evaluate(`S.oneHow = 'one'`);
  await show(page, 1);
  await expect(page.locator('#baseText .mgin').first()).toBeVisible();
  await word(page, verse2(page), 'ובהו');
  await expect(page.locator('.mgl.es-anc')).toHaveText(['תהו ובהו. לשון תמה']);
  await page.locator('.mgl', { hasText: 'על פני המים' }).click();
  await expect.poll(() => marked(page, 'es-an')).toEqual(['על', 'פני', 'תהום']);
});

test('Rav Saadia\'s translation, his own words and the Hebrew under them', async ({ page }) => {
  await open(page);
  await show(page);
  await word(page, page.locator('#baseText .v[data-i="2"]'), 'השמים');
  await expect.poll(async () => (await marked(page, 'es-an')).sort()).toEqual(['אלסמאואת', 'השמים', 'שמיא']);
  await word(page, page.locator('.mgl', { hasText: 'אַללַּהֻ' }), 'אללה');
  await expect.poll(async () => (await marked(page, 'es-an')).sort()).toEqual(['אלהים', 'אללה']);
});

test('a commentary on Rashi is linked to the words of Rashi, and only to them', async ({ page }) => {
  await open(page);
  await show(page);
  const rashi = page.locator('.mgl', { hasText: 'תהו ובהו. לשון תמה' }).first(), mizrachi = page.locator('.mgl', { hasText: 'ולא לשון ריקות' });
  // a word of the verse: Rashi is on it, and not the one who comments on Rashi
  await word(page, verse2(page), 'תהו');
  await expect(page.locator('.mgl.es-anc')).toHaveText(['תהו ובהו. לשון תמה']);
  // his passage: the words of Rashi are marked, and none of the verse
  await mizrachi.click();
  await expect.poll(() => marked(page, 'es-an')).toEqual(['לשון', 'תמה']);
  await expect(page.locator('.mgl.es-anc')).toHaveText(['לשון תמה. פירוש ולא לשון ריקות']);
  await expect(rashi).toBeInViewport();
  // a word of Rashi: what is written on it, beside his own passage and the words of the verse that it speaks of
  await word(page, rashi, 'תמה');
  await expect(page.locator('.mgl.es-anc')).toHaveText(['תהו ובהו. לשון תמה', 'לשון תמה. פירוש ולא לשון ריקות', 'תהו ובהו. לשון תמה. עוד בענין']);
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהו', 'ובהו']);
});

test('Rashi open by himself, with the commentaries on him beside him', async ({ page }) => {
  await open(page);
  // he opens as text, as before, until a commentary is chosen
  await page.evaluate(`{ const f = LIB.files.find(f => f.title === 'רש"י על בראשית'); S.sel[corpusOf(f)] = []; go({ p: f.path, u: 0 }); }`);
  await expect(page.locator('.plain')).toBeVisible();
  await page.evaluate(`{ const f = LIB.files[ST.bookId]; S.sel[corpusOf(f)] = glossOn(f).map(k => norm(mgLab(k))); go({ p: f.path, u: 0, m: 'mg' }); }`);
  const line = page.locator('#baseText .v', { hasText: 'לשון תמה' });
  // (the text's window becomes smaller when the first passages come beside it: a word is clicked once it stands still)
  await line.click();
  await expect(page.locator('#mg2 .mgl', { hasText: 'ולא לשון ריקות' })).toBeVisible();
  await word(page, line, 'תמה');
  await expect(page.locator('.mgl.es-anc')).toHaveText(['לשון תמה. פירוש ולא לשון ריקות', 'תהו ובהו. לשון תמה. עוד בענין']);
  await page.locator('.mgl', { hasText: 'ולא לשון ריקות' }).click();
  await expect.poll(() => marked(page, 'es-an')).toEqual(['לשון', 'תמה']);
});

test('a commentary open as a book, with the verses beside it', async ({ page }) => {
  await open(page);
  const show = (title: string) => page.evaluate(`{ const f = LIB.files.find(f => f.title === ${JSON.stringify(title)}); S.sel[corpusOf(f)] = glossOn(f).map(k => norm(mgLab(k))); go({ p: f.path, u: 0, m: 'mg' }); }`);
  await show('רש"י על בראשית');
  const line = page.locator('#baseText .v', { hasText: 'לשון תמה' });
  await line.click();
  const verse = page.locator('#mg2 .mgl', { hasText: 'וָבֹ֔הוּ' });
  await expect(verse).toBeVisible();
  // his passage: its words in the verse, and with them what is written on his own word; nothing is painted in his text
  await word(page, line, 'תמה');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהו', 'ובהו']);
  await expect(page.locator('.mgl.es-anc')).toHaveText(['לשון תמה. פירוש ולא לשון ריקות', 'תהו ובהו. לשון תמה. עוד בענין']);
  await expect(page.locator('#baseText .es-anc')).toHaveCount(0);
  // a word of the verse: his passages on it, and never those of the one who comments on him
  await word(page, verse, 'תהום');
  await expect(page.locator('.es-anc')).toHaveText(['על פני תהום. על פני המים']);
  await expect(page.locator('#baseText .es-anc')).toBeInViewport();
  // several passages in one line: the one clicked, and the one on the word
  await show('רמבן על בראשית');
  const ramban = page.locator('#baseText .v', { hasText: 'שני בקטע' });
  await ramban.click();
  await word(page, ramban, 'שני');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהו']);
  await word(page, verse, 'ובהו');
  await expect.poll(() => marked(page, 'wl-part')).toEqual(['ובהו - שלישי בקטע']);
  // Onkelos: word against word, both ways
  await show('תרגום אונקלוס על בראשית');
  const targum = page.locator('#baseText .v', { hasText: 'תְהוֹמָא' });
  await targum.click();
  await word(page, targum, 'וריקניא');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['ובהו']);
  await word(page, verse, 'תהום');
  await expect.poll(() => marked(page, 'es-an')).toEqual(['תהומא']);
});
