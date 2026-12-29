// A whole book in one scroll, in both views (reader/src/86-plain-run.ts, 85-eshkolot-flow.ts), and the path that follows
// it (51-path-place.ts): the chapter, the verse and the portion. Besides: a verse's number is drawn without brackets and
// is not one of the commentaries' marks, the text run on, nothing painted or opened by a click on a passage, references
// with no colour of their own, and the commentaries chosen from the text's view too.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
const dir = join(lib.base, 'גלילה');
const LET = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב', 'יג', 'יד', 'טו', 'טז', 'יז', 'יח', 'יט', 'כ', 'כא', 'כב', 'כג', 'כד', 'כה', 'כו', 'כז', 'כח', 'כט', 'ל'];
const CH = 5;

test.beforeAll(() => {
  mkdirSync(join(dir, 'תורה'), { recursive: true });
  const text: string[] = ['<h1>ויקרא</h1>'], com: string[] = ['<h1>פרשן על ויקרא</h1>'];
  for (let c = 0; c < CH; c++) {
    text.push(`<h2>פרק ${LET[c]}</h2>`);
    LET.forEach((v, i) => {
      const portion = i === 0 && c === 0 ? '<aliyah>{פרשת ויקרא}</aliyah> ' : i === 9 && c === 2 ? '<aliyah>{פרשת צו}</aliyah> ' : '';
      if (c === 0 && i === 2) { text.push('(ג) אִם־עֹלָ֤ה קׇרְבָּנוֹ֙ מִן־הַבָּקָ֔ר'); return; }
      text.push(`(${v}) ${portion}פסוק ${i + 1} של פרק ${c + 1} ובו מילים אחדות [ב] ועוד מילים`);
    });
    com.push(`<h2>פרק ${LET[c]}</h2>`);
    for (const i of c === 1 ? [0, 3] : [1]) com.push(`<h3>פסוק ${LET[i]}</h3>`, `<b>פסוק.</b> דברי הפרשן בפרק ${c + 1} על פסוק ${i + 1}, כמו שנאמר (ויקרא ג, ה) ועוד`);
  }
  // a book whose verses stand under headings, "פסוק א", as the translations do, and a commentary on it
  const heads = (h1: string, says: string) => [`<h1>${h1}</h1>`, ...[0, 1].flatMap(c => [`<h2>פרק ${LET[c]}</h2>`, ...[0, 1, 2].flatMap(v => [`<h3>פסוק ${LET[v]}</h3>`, `${says} ${c + 1} פסוק ${v + 1}`])])].join('\n') + '\n';
  writeFileSync(join(dir, 'תורה', 'במדבר.txt'), heads('במדבר', 'דברי הספר בפרק'));
  writeFileSync(join(dir, 'תורה', 'פרשן על במדבר.txt'), heads('פרשן על במדבר', 'דברי הפרשן בפרק'));
  writeFileSync(join(dir, 'תורה', 'ויקרא.txt'), text.join('\n') + '\n');
  writeFileSync(join(dir, 'תורה', 'פרשן על ויקרא.txt'), com.join('\n') + '\n');
});

// 'one': the one commentary between the passages, a way of the view of the commentaries
async function open(page: Page, mode: 'plain' | 'mg' | 'one', u = 0, title = 'ויקרא') {
  await page.setViewportSize({ width: 1500, height: 900 });
  page.on('dialog', d => { void (d.type() === 'prompt' ? d.accept(dir) : d.accept()); });
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(`LIB.ready && LIB.files.some(f => f.title === 'ויקרא' && f.children.length === 1)`);
  await page.evaluate(`{ S.oneHow = '${mode === 'one' ? 'one' : 'side'}'; const f = LIB.files.find(f => f.title === 'ויקרא'); S.sel[corpusOf(f)] = childMetas(f).map(k => norm(mgLab(k))); go({ p: LIB.files.find(f => f.title === '${title}').path, u: ${u}, m: '${mode === 'one' ? 'mg' : mode}' }); }`);
  await expect(page.locator(mode === 'plain' ? '.plain > p' : '#baseText .v').first()).toBeVisible();
}
const get = <T>(page: Page, js: string) => page.evaluate<T>(js);
const portion = (page: Page) => page.locator('#crumbs2 #selParsha option:checked');
const crumbs = (page: Page) => page.locator('#crumbs2');

for (const mode of ['plain', 'mg', 'one'] as const) {
  test(`the whole book is one scroll and the path follows it (${mode})`, async ({ page }) => {
    await open(page, mode);
    const box = mode === 'plain' ? '#main' : '#baseText';
    await expect(crumbs(page)).toContainText('פרק א');
    await expect(crumbs(page)).toContainText('פסוק א');
    await expect(portion(page)).toHaveText('פרשת ויקרא');
    const r = await page.locator(box).boundingBox();
    if (!r) throw new Error('no text');
    await page.mouse.move(r.x + r.width / 2, r.y + 200);
    // on into the third chapter, past the verse where the next portion begins
    await expect.poll(async () => { await page.mouse.wheel(0, 500); await page.waitForTimeout(60); return get<number>(page, 'NAV.at >= 0 && ST.unit === 2 ? NAV.at - NAV.b.units[2].start : ST.unit > 2 ? 99 : -1'); }, { intervals: [60] }).toBeGreaterThan(12);
    await expect(crumbs(page)).toContainText(/פרק [גד]/);
    await expect(portion(page)).toHaveText('פרשת צו');
    expect(await get<string>(page, 'S.tabs[S.tabIdx].title')).toMatch(/פרק [גד]/);
    // and back to the beginning
    await expect.poll(async () => { await page.mouse.wheel(0, -1500); await page.waitForTimeout(60); return get<number>(page, 'ST.unit'); }, { intervals: [60] }).toBe(0);
    await expect(portion(page)).toHaveText('פרשת ויקרא');
    // a verse chosen in the path
    await page.locator('#crVs').click();
    await page.locator('#crPop [data-n="9"]').click();
    await expect(page.locator('#crVs')).toHaveText('פסוק ט');
    await page.locator('[data-vs="1"]').click();
    await expect(page.locator('#crVs')).toHaveText('פסוק י');
  });

  test(`a book opened at its last chapter stays there, with the one before above it (${mode})`, async ({ page }) => {
    await open(page, mode, CH - 1);
    await expect(crumbs(page)).toContainText('פרק ה');
    await page.waitForTimeout(500);
    expect(await get<number>(page, 'ST.unit')).toBe(CH - 1);
    await expect(page.locator(mode === 'plain' ? '.plain' : '#baseText')).toContainText('פסוק 30 של פרק 4');
  });
}

test('the number of a verse: no brackets, a colour of its own, and no mark of a commentary; the text run on', async ({ page }) => {
  await open(page, 'plain');
  const p = page.locator('.plain > p').nth(1), n = p.locator('.vnb');
  expect(await n.locator('i').evaluateAll(x => x.map(e => Math.round(e.getBoundingClientRect().width)))).toEqual([0, 0]);
  // what is copied is as it is written in the book: the brackets take no room, and are in the text
  expect(await n.evaluate(x => x.textContent)).toBe('(ב)');
  expect(await n.evaluate(x => getComputedStyle(x).color)).not.toBe(await p.evaluate(x => getComputedStyle(x).color));
  // the commentaries' marks hidden: the mark goes, the verse's number stays
  await expect(p).toContainText('[ב]');
  await page.locator('#bLook5').hover();
  await page.locator('.lookpop .lkrow', { hasText: 'ציוני המפרשים' }).click();
  await expect(page.locator('.plain > p').nth(1)).not.toContainText('[ב]');
  await expect(page.locator('.plain > p').nth(1).locator('.vnb')).toBeVisible();
  // the text run on, here too
  await page.locator('#bLook5').hover();
  if (!await page.locator('.lookpop').count()) { await page.mouse.move(5, 500); await page.locator('#bLook5').hover(); }
  await page.locator('.lookpop .lkrow', { hasText: 'טקסט רציף' }).click();
  const tops = () => page.locator('.plain > p').evaluateAll(x => x.slice(0, 2).map(e => Math.round(e.querySelector('.vnb')?.getBoundingClientRect().top ?? 0)));
  await expect.poll(async () => { const [a, b] = await tops(); return a === b; }).toBe(true);
  // the maqaf is hidden with the cantillation, a space in its place
  const v3 = page.locator('.plain > p').nth(2);
  await expect(v3).toContainText('אִם־עֹלָ֤ה');
  await page.evaluate('S.teamim = false; save(); rerender()');
  await expect(v3).toContainText('אִם עֹלָה קׇרְבָּנוֹ מִן הַבָּקָר');
  // room after the name of a portion
  expect(await page.locator('.plain aliyah').first().evaluate(x => parseFloat(getComputedStyle(x).marginLeft))).toBeGreaterThan(4);
});

test('a commentary opened as a text: a click opens nothing and paints nothing, a reference has the colour of the text', async ({ page }) => {
  await open(page, 'plain', 0, 'פרשן על ויקרא');
  const p = page.locator('.plain > p').first();
  await expect(page.locator('#content .notice')).toHaveCount(0);
  await p.hover();
  expect(await p.evaluate(x => getComputedStyle(x).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await p.click({ position: { x: 30, y: 8 } });
  await page.waitForTimeout(300);
  expect(await get<string>(page, 'LIB.files[ST.bookId].title')).toContain('פרשן');
  const ref = p.locator('a.ref').first();
  await expect(ref).toBeVisible();
  expect(await ref.evaluate(x => getComputedStyle(x).color)).toBe(await p.evaluate(x => getComputedStyle(x).color));
  // the way to the book it comments on is its button
  await page.locator('#bParent').click();
  await expect.poll(() => get<string>(page, 'LIB.files[ST.bookId].title')).toBe('ויקרא');
});

test('the commentaries are chosen from the view of the text too, each with the number of its passages in the chapter', async ({ page }) => {
  await open(page, 'plain', 1);
  await page.locator('#mg2pick').click();
  const row = page.locator('.mgpop .mgpr', { hasText: 'פרשן' });
  await expect(row.locator('.c')).toHaveText('2');
  expect(await get<string>(page, 'ST.mode')).toBe('plain');
  // a choice made there moves to the view of the commentaries
  await row.locator('input').uncheck();
  await row.locator('input').check();
  await expect.poll(() => get<string>(page, 'ST.mode')).not.toBe('plain');
  await expect(page.locator('#mg2')).toBeVisible();
});

test('one commentary between the passages: every chapter comes with its own words, and the passage they are on is the one read', async ({ page }) => {
  await open(page, 'one', 1);
  // each chapter's commentary right under its passage, in the chapters after and before the one opened too
  for (const [c, vs] of [[0, [1]], [1, [0, 3]], [2, [1]]] as const) {
    const u = page.locator(`#baseText > .mgu[data-u="${c}"]`);
    await expect(u.locator('.mgin')).toHaveCount(vs.length);
    for (const v of vs) await expect(u.locator('.v', { hasText: new RegExp(`פסוק ${v + 1} של פרק ${c + 1} `) }).locator('xpath=following-sibling::*[1]')).toContainText(`דברי הפרשן בפרק ${c + 1} על פסוק ${v + 1},`);
  }
  await expect(crumbs(page)).toContainText('פרק ב');
  // the passages stand in their order, none twice
  expect(await get<boolean>(page, `(() => { const a = $$('#baseText .v[data-i]').map(x => +x.dataset.i); return a.every((x, i) => !i || x > a[i - 1]); })()`)).toBe(true);
  // scrolled until the commentary on verse 4 is at the top, its verse above it: the place is still verse 4
  await page.locator('#baseText').hover();
  await expect.poll(async () => {
    await page.mouse.wheel(0, 1);   // (the user himself moves the page: the chapter opened is no longer kept at the top)
    await page.waitForTimeout(60);
    await get(page, `{ const t = $('#baseText'), c = $$('.mgu[data-u="1"] .mgin', t)[1]; t.scrollTop += c.getBoundingClientRect().bottom - 60 - t.getBoundingClientRect().top; }`);
    await page.waitForTimeout(60);
    return page.locator('#crVs').textContent();
  }, { intervals: [100] }).toContain('פסוק ד');
});

// a heading that is only a verse's number is drawn as the number at the head of the verse (86-verse-heads.ts)
test('"פסוק א" stands as a number at the head of its verse, in a commentary too, and still leads to its place', async ({ page }) => {
  await open(page, 'plain', 1, 'פרשן על ויקרא');
  const second = page.locator('.plain > p', { hasText: 'בפרק 2 על פסוק 4' });
  await expect(second.locator('.vnh')).toHaveAttribute('data-n', 'ד');
  // the number is drawn, and is no word of the book
  await expect(second).toHaveText(/^פסוק\. דברי הפרשן/);
  expect(await second.locator('.vnh').evaluate(x => getComputedStyle(x, '::before').content)).toBe('"ד"');
  await expect(page.locator('.plain > .ph3')).toHaveCount(0);
  await expect(page.locator('.plain > .ph2').first()).toBeVisible();
  // the path keeps the verse's step, and going to it finds the number
  await expect(page.locator('#crSub')).toHaveText('פסוק א');
  await page.locator('#crSubStep [data-ss="1"]').click();
  await expect(page.locator('#crSub')).toHaveText('פסוק ד');
  // the same in the view of many texts, whole or between the passages
  for (const how of ['side', 'one']) {
    await page.evaluate(`{ S.oneHow = '${how}'; const f = LIB.files.find(f => f.title === 'במדבר'); S.sel[corpusOf(f)] = childMetas(f).map(k => norm(mgLab(k))); go({ p: f.path, u: 1, m: 'mg' }); }`);
    await expect(page.locator('#baseText .v', { hasText: 'דברי הספר בפרק 2 פסוק 3' }).locator('.vnh')).toHaveAttribute('data-n', 'ג');
    await expect(page.locator('#mg2')).toContainText('דברי הפרשן בפרק 2 פסוק 1');
    await expect(page.locator('#baseText .unit-h', { hasText: /^פסוק/ })).toHaveCount(0);
  }
});
