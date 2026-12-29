// The settings: sub-pages (like Windows and Android settings), the source forms of every base text
// (Bar-Ilan's "מבנה כותרות"), how the divine name is shown, and saving, loading and resetting the settings.
import { test, expect } from '@playwright/test';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';

async function ready(page) {
  const answers = [lib.lib, lib.second];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto(READER);
  // the first test starts from a new installation, the ones after it find the library there
  await page.waitForFunction(() => (document.querySelector('#welcome h1') && document.querySelector('#welcome').offsetParent) || (typeof LIB !== 'undefined' && LIB.ready && LIB.files.length > 0), null, { timeout: 30000 });
  if (await page.locator('#welcome h1').isVisible()) {
    for (let i = 0; i < 2; i++) await page.locator('#fxAdd').click();
    await page.locator('#fxGo').click();
  }
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}
async function selectWords(page, words) {
  return page.evaluate(w => {
    const ln = [...document.querySelectorAll('#content [data-i]')].find(e => e.textContent.includes(w.split(' ')[0]));
    const tw = document.createTreeWalker(ln, NodeFilter.SHOW_TEXT); let t; while ((t = tw.nextNode()) && !t.textContent.includes(w.split(' ')[0]));
    const i = t.textContent.indexOf(w.split(' ')[0]); const rg = document.createRange(); rg.setStart(t, i); rg.setEnd(t, Math.min(t.textContent.length, i + w.length));
    getSelection().removeAllRanges(); getSelection().addRange(rg);
    const si = selInfo(); return si ? citeJoin(selCopyText(si), selCite(si)) : null;
  }, words);
}

test.describe.configure({ mode: 'serial' });

// Most test files leave their folder with the engine (it keeps the library's folders for the search in files), and the
// first window after them would open that library: this file begins from an engine with none, whatever ran before it.
test.beforeAll(async ({ request }) => {
  const st = await (await request.post('/api/settings', { data: {} })).json();
  st.roots = [];
  await request.post('/api/save_settings', { data: { settings: st } });
});

test('sub-pages: a row goes into its own page, with a path back; the search finds rows inside sub-pages', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => openSettings('copy'));
  await expect(page.locator('#okSet .setbody h2')).toHaveText('העתקה וסימון');
  // a category's parts are tabs at its top; a row of a part goes into its own page
  await expect(page.locator('#okSet .settabs [role=tab]')).toHaveText(['הטקסט המועתק', 'ציון המקור', 'תפריט לחיצה ימנית']);
  await page.locator('#okSet .settabs [role=tab]', { hasText: 'ציון המקור' }).click();
  await expect(page.locator('#okSet .settabs [role=tab].on')).toHaveText('ציון המקור');
  await page.locator('#okSet .setpage', { hasText: 'תלמוד בבלי' }).click();
  await expect(page.locator('#okSet .setbody h2')).toContainText('תלמוד בבלי');
  await expect(page.locator('#okSet .setcrumb')).toContainText('העתקה וסימון');
  await expect(page.locator('#okSet .setcrumb button[data-crumb]')).toHaveCount(2);
  // the arrow goes back one step, to the part the page is in; Esc closes the settings from anywhere, however deep (the owner's wish)
  await page.locator('#okSet .setback').click();
  await expect(page.locator('#okSet .settabs [role=tab].on')).toHaveText('ציון המקור');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  // what a row explains is behind its (i): shown while the mouse is on it, and by a click
  await page.evaluate(() => openSettings(['copy', 'what']));
  const tip = page.locator('#okSet .setrow', { hasText: 'פסוקי תנ"ך ברצף' }).locator('.seti');
  await expect(page.locator('#okSet .setbody')).not.toContainText('כמה פסוקים בפסקה אחת');
  await tip.click();
  await expect(page.locator('#setTip.on')).toContainText('כמה פסוקים בפסקה אחת');
  await tip.click();
  await expect(page.locator('#setTip.on')).toHaveCount(0);
  await page.mouse.move(5, 300);
  await tip.hover();
  await expect(page.locator('#setTip.on')).toContainText('כמה פסוקים בפסקה אחת');
  await page.evaluate(() => openSettings('copy'));
  await expect(page.locator('#okSet .setbody h2')).toHaveText('העתקה וסימון');
  // the search reaches the rows of the sub-pages, and its heading leads there
  await page.locator('#okSet .setq input').fill('בין דף לעמוד');
  await expect(page.locator('#okSet .setrow')).toContainText(['בין דף לעמוד']);
  await page.locator('#okSet .setwhere').first().click();
  await expect(page.locator('#okSet .setbody h2')).toContainText('תלמוד בבלי');
});

test('the source of a copy follows the form chosen for its corpus, a ready form, or a free form with codes', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0 }));
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  expect(await selectWords(page, 'תֹהוּ וָבֹהוּ')).toContain('(בראשית א, ב)');
  // the Tanakh's page: the word "פרק", numbers with gershayim, "פסוק" between them
  await page.evaluate(() => openSettings(['copy', 'cite', 'tanakh']));
  await expect(page.locator('#okSet .setbody h2')).toContainText('תנ"ך');
  await page.locator('#okSet select[aria-label=\'המילה "פרק"\']').selectOption('word');
  await page.locator('#okSet select[aria-label="מספר הפרק"]').selectOption('gersh');
  await page.locator('#okSet select[aria-label="בין פרק לפסוק"]').selectOption('word');
  await page.locator('#okSet select[aria-label="מספר הפסוק"]').selectOption('gersh');
  await expect(page.locator('#okSet .citeprev').first()).toContainText('שמואל א פרק י"ז פסוק ט\'');
  expect(await selectWords(page, 'תֹהוּ וָבֹהוּ')).toContain('(בראשית פרק א\' פסוק ב\')');
  // a ready form
  await page.locator('#okSet .citepre button').nth(1).click();
  expect(await selectWords(page, 'תֹהוּ וָבֹהוּ')).toContain('(בר\' א, ב)');
  // the free form, with Bar-Ilan's codes
  await page.locator('#okSet input[aria-label="התבנית"]').fill('%א %ה, %ט');
  await page.locator('#okSet input[aria-label="התבנית"]').press('Tab');
  expect(await selectWords(page, 'תֹהוּ וָבֹהוּ')).toContain('(בראשית פ"א, פ"ב)');
  // the place of the source, the lines before it, and its marks
  await page.evaluate(() => { S.cite.pos = 'before'; S.cite.lines = 1; S.cite.open = '['; S.cite.close = ']'; });
  expect(await selectWords(page, 'תֹהוּ וָבֹהוּ')).toMatch(/^\[בראשית פ"א, פ"ב\]\nתֹהוּ וָבֹהוּ/);
  // the page's reset brings the default back
  await page.locator('#okSet .setreset').click();
  await page.evaluate(() => { S.cite.pos = 'after'; S.cite.lines = 0; S.cite.open = '('; S.cite.close = ')'; save(); });
  expect(await selectWords(page, 'תֹהוּ וָבֹהוּ')).toContain('(בראשית א, ב)');
  // the boxes of the marks are right to left, as the source is: the mark before it looks there as it does in the copy
  await page.evaluate(() => openSettings(['copy', 'cite']));
  const open = page.locator('#okSet input[aria-label="סימן לפני המקור"]'), close = page.locator('#okSet input[aria-label="סימן אחרי המקור"]');
  await expect(open).toHaveValue('(');
  await expect(close).toHaveValue(')');
  expect(await open.evaluate(e => getComputedStyle(e).direction)).toBe('rtl');
  expect(await close.evaluate(e => getComputedStyle(e).direction)).toBe('rtl');
});

test("an older version's copy settings become the forms of every corpus", async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { const st = JSON.parse(localStorage.getItem('ohalei-kedem')); st.cite = { pos: 'below', br: '[]', name: 'short', word: false, gersh: true, sep: ':', daf: 'amud' }; delete st.citeF; localStorage.setItem('ohalei-kedem', JSON.stringify(st)); });
  await page.reload();
  await page.waitForFunction(() => LIB.ready);
  const r = await page.evaluate(() => ({ cite: S.cite, t: citeExamples('tanakh')[0], b: citeExamples('בבלי')[0], sa: citeExamples('sa')[0] }));
  expect(r.cite).toMatchObject({ pos: 'after', lines: 1, open: '[', close: ']' });
  expect(r.t).toBe('ש"א י"ז:ט\'');
  expect(r.b).toBe('ר"ה כ"ג ע"א');
  expect(r.sa).toBe('שו"ע או"ח ג\':י"ב');
  await page.evaluate(() => { localStorage.setItem('ohalei-kedem', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('ohalei-kedem')), { cite: { pos: 'after', lines: 0, open: '(', close: ')', q: 'heb', v2: true }, citeF: {} }))); });
});

test('the divine name: as written, ה\', יקוק, ידוד or יי, and אלקים; the old switch still works', async ({ page }) => {
  await ready(page);
  const show = m => page.evaluate(([m, el]) => { S.hashemV = m; S.elokim = el; return hashemShow('וַיֹּאמֶר יְהוָה אֱלֹהִים'); }, m);
  expect(await show(['', false])).toBe('וַיֹּאמֶר יְהוָה אֱלֹהִים');
  expect(await show(['h', false])).toBe('וַיֹּאמֶר ה\' אֱלֹהִים');
  expect(await show(['ykvk', true])).toBe('וַיֹּאמֶר יְקוָק אֱלֹקִים');
  expect(await show(['ydvd', false])).toBe('וַיֹּאמֶר יְדוָד אֱלֹהִים');
  expect(await show(['yy', false])).toBe('וַיֹּאמֶר יי אֱלֹהִים');
  expect(await page.evaluate(() => { S.hashemV = ''; S.elokim = false; S.hashem = true; return [S.hashemV, S.elokim, S.hashem]; })).toEqual(['h', true, true]);
  expect(await page.evaluate(() => { S.hashem = false; return [S.hashemV, S.elokim, 'hashem' in JSON.parse(JSON.stringify(S))]; })).toEqual(['', false, false]);
  // in the settings: the part נוסח of the books' display (the old way in, a sub-page of its own, still leads there)
  await page.evaluate(() => openSettings(['text', 'hashem']));
  await expect(page.locator('#okSet .settabs [role=tab].on')).toHaveText('נוסח');
  await expect(page.locator('#okSet .setbody h4')).toContainText(['שמות ה\'']);
  await page.locator('#okSet .setseg button', { hasText: 'יקוק' }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ohalei-kedem')).hashemV)).toBe('ykvk');
  await page.locator('#okSet .setseg button', { hasText: 'כמו שכתוב' }).click();
  expect(await page.evaluate(() => S.hashemV)).toBe('');
});

test('backups: kept by the engine, listed newest first, read back; a chosen file is read by the engine', async ({ page }) => {
  await ready(page);
  const r = await page.evaluate(async () => {
    const a = await bkKeep('בדיקה', false);
    const list = await DESK.call('settings_backups', {});
    const t = await DESK.call('settings_backup_read', { name: a.name });
    const o = bkCheck(JSON.parse(t.text));
    await DESK.call('settings_backup_remove', { name: a.name });
    return { first: list[0].name === a.name, note: list[0].note, parts: bkHas(o).map(h => h.part.id), theme: o.reader.theme, key: 'libKey' in o.desk };
  });
  expect(r.first).toBe(true);
  expect(r.note).toBe('בדיקה');
  expect(r.parts).toContain('settings');
  expect(r.theme).toBeTruthy();
  expect(r.key).toBe(false);
});

test('loading settings: only the chosen parts replace those here; reset keeps the notes and the desks', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { S.bookmarks = [{ t: 'סימניה לבדיקה' }]; S.fs = 30; save(); });
  // a file with other settings and no bookmarks: only "settings" is loaded
  const file = await page.evaluate(() => { const o = bkMake(new Set(['settings', 'notes'])); o.reader.fs = 18; o.reader.bookmarks = []; return o; });
  await page.evaluate(o => bkOffer(o, 'בדיקה'), file);
  await expect(page.locator('#panel .bkpart')).toHaveCount(2);
  await page.locator('#panel .bkpart input[data-p="notes"]').uncheck();
  await Promise.all([page.waitForEvent('load'), page.locator('#panel #bkGo').click()]);
  await page.waitForFunction(() => typeof LIB !== 'undefined' && LIB.ready);
  expect(await page.evaluate(() => [S.fs, S.bookmarks.length])).toEqual([18, 1]);
  // reset: the settings go back, the bookmark stays (a backup was kept before)
  await page.evaluate(() => { S.fs = 33; save(); });
  await page.evaluate(() => { bkResetAll(); });
  await Promise.all([page.waitForEvent('load'), page.locator('.okdlg .okdlg-ok').click()]);
  await page.waitForFunction(() => typeof LIB !== 'undefined' && LIB.ready);
  expect(await page.evaluate(() => [S.fs, S.bookmarks.length])).toEqual([22, 1]);
  const notes = await page.evaluate(async () => (await DESK.call('settings_backups', {})).map(b => b.note));
  expect(notes).toContain('לפני איפוס ההגדרות');
  expect(notes).toContain('לפני טעינת הגדרות');
  await page.evaluate(() => { S.bookmarks = []; save(); });
});

test("the user's data is kept by the engine: changes reach it, a load reaches it before the reload, a lost window storage comes back", async ({ page, browser }) => {
  await ready(page);
  // a change is sent to the engine (only the keys that changed)
  await page.evaluate(async () => { S.fs = 27; S.bookmarks = [{ t: 'שמורה במנוע' }]; save(); await USTORE.flush(); });
  let eng = await page.evaluate(() => DESK.call('user_all', {}));
  expect(JSON.parse(eng.data.fs)).toBe(27);
  expect(JSON.parse(eng.data.bookmarks)[0].t).toBe('שמורה במנוע');
  expect(JSON.parse(eng.data['@extra']).length).toBeGreaterThan(0);   // the library's places too
  expect(eng.t).toBe(await page.evaluate(() => +localStorage.getItem('ohalei-kedem-t')));
  // loading settings: the engine has them before the page loads again
  const file = await page.evaluate(() => { const o = bkMake(new Set(['settings'])); o.reader.fs = 19; return o; });
  await page.evaluate(o => bkOffer(o, 'בדיקה'), file);
  await Promise.all([page.waitForEvent('load'), page.locator('#panel #bkGo').click()]);
  await page.waitForFunction(() => typeof LIB !== 'undefined' && LIB.ready);
  eng = await page.evaluate(() => DESK.call('user_all', {}));
  expect(JSON.parse(eng.data.fs)).toBe(19);
  // a window whose storage was lost: everything comes back from the engine
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await p2.goto(READER + '&userRestore=1');
  await p2.waitForFunction(() => typeof LIB !== 'undefined' && LIB.ready && LIB.files.length > 0, null, { timeout: 30000 });
  expect(await p2.evaluate(() => [S.fs, S.bookmarks[0] && S.bookmarks[0].t, !!localStorage.getItem('ok-desk-extra')])).toEqual([19, 'שמורה במנוע', true]);
  await expect(p2.locator('#welcome h1')).toBeHidden();
  await ctx.close();
  await page.evaluate(async () => { S.bookmarks = []; S.fs = 22; save(); await USTORE.flush(); });
});

test('the settings are in order: no duplicates, footnotes in one switch, base texts as a part of the library', async ({ page }) => {
  await ready(page);
  const r = await page.evaluate(() => {
    const titles = [];
    for (const s of setSections()) for (const x of setAllRows(s)) if (x.row.t) titles.push(x.where + '|' + x.row.t);
    const dup = titles.filter((t, i) => titles.indexOf(t) !== i);
    return { dup, secs: setSections().map(s => s.name), guide: titles.filter(t => t.endsWith('|מדריך לתוכנה')).length };
  });
  expect(r.dup).toEqual([]);
  expect(r.guide).toBe(1);
  // the categories, as the side bar lists them: help and About last, apart (the owner's order, Dec 2026)
  expect(r.secs).toEqual(['כללי', 'תצוגת הספרים', 'ספרייה', 'חיפוש', 'העתקה וסימון', 'האשכול שלי', 'כלים', 'קיצורי מקשים', 'עזרה', 'אודות']);
  // every part of every category has rows, and no row's explanation is a scroll (the owner's rule: a line or two behind the (i))
  expect(await page.evaluate(() => setSections().flatMap(s => s.subs.filter(p => !setAllRows(s).some(x => x.part === p.id)).map(p => s.id + '/' + p.id)))).toEqual([]);
  expect(await page.evaluate(() => setSections().flatMap(s => setAllRows(s).filter(x => String(x.row.d || '').replace(/<[^>]*>/g, '').length > 130).map(x => x.where + '|' + x.row.t)))).toEqual([]);
  // the general category: the look, the updates, the backups (the old ways in still lead there)
  await page.evaluate(() => openSettings('sys'));
  await expect(page.locator('#okSet .setbody h2')).toHaveText('כללי');
  await expect(page.locator('#okSet .setnav > *').last()).toHaveText('אודות');
  await expect(page.locator('#okSet .setnav .setnavsep + button')).toHaveText('עזרה');
  await expect(page.locator('#okSet .settabs [role=tab]')).toHaveText(['מראה ולשוניות', 'עדכונים', 'גיבוי ואיפוס']);
  await expect(page.locator('#okSet .setbody h4')).toContainText(['ערכת נושא', 'חלון ולשוניות']);
  await page.evaluate(() => openSettings('backup'));
  await expect(page.locator('#okSet .settabs [role=tab].on')).toHaveText('גיבוי ואיפוס');
  await expect(page.locator('#okSet .setbody h4')).toContainText(['העברה בין מחשבים', 'איפוס']);
  // About, a category of its own: "תוכנת" the logo "מבית" the institute's logo, and the way to the institute's site (only there)
  await page.evaluate(() => openSettings('about'));
  await expect(page.locator('#okSet .setbody h2')).toHaveText('אודות');
  await expect(page.locator('#okSet .setbody .setcard').first().locator('.abcard .abmain')).toBeVisible();
  await expect(page.locator('#okSet .abcard [data-absite]')).toContainText('מכון אהלי קדם');
  await expect(page.locator('#okSet .abcard > .aboutcredit')).toHaveText('מילון ראשי התיבות נבנה בעזרת נתונים של ספריא.');
  await expect(page.locator('#okSet .setbody').getByText('אתר אשכולות')).toHaveCount(0);
  // no Rashi switch: Noto Rashi Hebrew is a font of the commentaries' list
  expect(await page.evaluate(() => setSections().some(s => setAllRows(s).some(x => x.row.k === 'rashi')))).toBe(false);
  // the four sections of the books' look are one now: an old way in still finds its place
  await page.evaluate(() => openSettings('mg'));
  await expect(page.locator('#okSet .settabs [role=tab].on')).toHaveText('מפרשים ותרגומים');
  await page.evaluate(() => openSettings('look'));
  await expect(page.locator('#okSet .setbody h2')).toHaveText('תצוגת הספרים');
  // one switch for the footnotes: the marks and the commentaries' popup together
  await page.evaluate(() => openSettings(['text', 'signs']));
  await page.locator('#okSet .setsw[aria-label="הפניות להערות"]').click();
  expect(await page.evaluate(() => [S.fn, S.fnHide])).toEqual([false, true]);
  await expect(page.locator('#okSet select[aria-label="מקום ההערות"]')).toHaveCount(0);
  await page.locator('#okSet .setsw[aria-label="הפניות להערות"]').click();
  await page.locator('#okSet select[aria-label="מקום ההערות"]').selectOption('inline');
  expect(await page.evaluate(() => [S.fn, S.fnHide, S.fninline])).toEqual([true, false, true]);
  await page.locator('#okSet select[aria-label="מקום ההערות"]').selectOption('pane');
  expect(await page.evaluate(() => [S.fninline, S.fnMode])).toEqual([false, 'pane']);
  // ספרי יסוד: a part of the library
  await page.evaluate(() => openSettings(['lib', 'base']));
  await expect(page.locator('#okSet .settabs [role=tab].on')).toHaveText('ספרי יסוד');
  await expect(page.locator('#okSet .borow')).toHaveCount(8);
});

test('the context menu: its order, what is in a sub-menu, what is hidden, and new groups are set in the settings', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { S.ctxLayout = null; S.ctxHidden = []; save(); openSettings(['ctx', 'layout']); });
  await expect(page.locator('#okSet .setbody h2')).toContainText('סידור התפריט');
  const row = name => page.locator('#okSet .ctxe', { hasText: name }).first();
  // hide "הוספה למחברת"
  await row('הוספה למחברת').locator('[data-vis]').click();
  expect(await page.evaluate(() => S.ctxHidden)).toContain('clip');
  expect(await page.evaluate(() => JSON.stringify(ctxLayout()))).not.toContain('"clip"');
  // "מקבילות" out of the search group into the main menu
  await row('מקבילות').locator('[data-where]').selectOption('');
  expect(await page.evaluate(() => ctxLayout().filter(x => typeof x === 'string'))).toContain('parsrch');
  // "העתקה עם מקור" up, above "העתקה"
  await row('העתקה עם מקור').locator('[data-up]').click();
  expect(await page.evaluate(() => ctxLayout().slice(0, 2))).toEqual(['copysrc', 'copy']);
  // a new group, and "חיפוש במילון" into it
  await page.locator('#okSet [data-addgrp]').click();
  await page.locator('.okdlg .okdlg-in').fill('שלי');
  await page.locator('.okdlg .okdlg-ok').click();
  await row('חיפוש במילון').locator('[data-where]').selectOption({ label: 'בתוך "שלי"' });
  const g = await page.evaluate(() => ctxLayout().find(x => x && x.t === 'שלי'));
  expect(g.items).toEqual(['dict']);
  // the menu itself follows
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.evaluate(() => go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0 }));
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  await page.evaluate(() => { const ln = document.querySelector('#content [data-i]'); const r = document.createRange(); r.selectNodeContents(ln); getSelection().removeAllRanges(); getSelection().addRange(r); showCtx(200, 200, selInfo()); });
  await expect(page.locator('#ctx [data-a="clip"]')).toHaveCount(0);
  await expect(page.locator('#ctx [data-a="parsrch"]')).toBeVisible();
  await expect(page.locator('#ctx', { hasText: 'שלי' })).toBeVisible();
  // the page's reset brings the default menu back
  await page.evaluate(() => openSettings(['ctx', 'layout']));
  await page.locator('#okSet .setreset').click();
  expect(await page.evaluate(() => [S.ctxLayout, S.ctxHidden.length])).toEqual([null, 0]);
});

test('every setting is in the settings: a settings button elsewhere only opens its place there', async ({ page }) => {
  await ready(page);
  const at = () => page.evaluate(() => [document.body.classList.contains('set-open'), SETW.cur, [SETW.sub[SETW.cur]].concat(SETW.path).join('/')]);
  const shut = () => page.evaluate(() => setClose());
  // the gear of the library panel: the categories
  await page.evaluate(() => { S.side = 'lib'; save(); frameApply(); });
  await page.locator('#libCats').click();
  expect(await at()).toEqual([true, 'lib', 'cats']);
  // the sections at the top of the library list: hidden and ordered here, and so in the list
  const tops = () => page.evaluate(() => libKids(null).dirs.map(d => d.label));
  const t0 = await tops();
  expect(t0.length).toBeGreaterThan(1);
  const top0 = () => page.locator('#okSet .lurow[data-par=""]').first();
  await top0().locator('[data-cv]').click();
  expect(await tops()).toEqual(t0.slice(1));
  await expect(page.locator('#tree .tn.cat', { hasText: t0[0] })).toHaveCount(0);
  await top0().locator('[data-cv]').click();
  await top0().locator('[data-cd]').click();
  expect((await tops()).slice(0, 2)).toEqual([t0[1], t0[0]]);
  expect(await page.evaluate(() => [...document.querySelectorAll('#tree > .tn.cat')].slice(0, 2).map(r => r.firstChild.textContent.trim()))).toEqual([t0[1], t0[0]]);
  await page.locator('#okSet .setreset').click();
  expect(await tops()).toEqual(t0);
  await shut();
  // the links between books, and the manual links inside them (a page of the settings only: not among the tools)
  await page.evaluate(() => openOtzPanel());
  expect(await at()).toEqual([true, 'lib', 'links']);
  await page.locator('#okSet .setsw[aria-label="השבתת הקישורים של אוצריא"]').click();
  expect(await page.evaluate(() => S.otzOff)).toBe(true);
  await page.locator('#okSet .setsw[aria-label="השבתת הקישורים של אוצריא"]').click();
  await page.locator('#okSet .setpage', { hasText: 'קישורים ידניים' }).click();
  await expect(page.locator('#okSet #lkq')).toBeVisible();
  await shut();
  // the places of the library, while it is open
  await page.evaluate(() => fxSetup());
  expect(await at()).toEqual([true, 'lib', 'places']);
  await expect(page.locator('#okSet #fxHost #pkAddFile')).toBeVisible();
  await expect(page.locator('#okSet #fxHost #fxMine')).toBeVisible();   // the user's own books and folders are added in the Eshkol
  await expect(page.locator('#view #welcome')).toHaveCount(0);
  await shut();
  // ספרי יסוד: the choice down to a verse is a button in the panel itself, for each base text apart (the owner's wish)
  await page.evaluate(() => { S.chzSub = {}; save(); });
  await page.locator('#tbBase').click();
  await page.locator('#bsp [data-corp="tanakh"]').click();
  await page.locator('#bspSubT').click();
  await expect(page.locator('#bspSubT')).toHaveClass(/on/);
  expect(await page.evaluate(() => [S.chzSub.tanakh, !!S.chzSub['משנה'], baseSubOn('tanakh'), baseSubOn('משנה')])).toEqual([true, false, true, false]);
  await page.locator('#bspSubT').click();
  expect(await page.evaluate(() => S.chzSub.tanakh)).toBe(false);
  // the codes go down to the seif until turned off, each on its own
  expect(await page.evaluate(() => { const r = [baseSubOn('sa'), baseSubOn('tur')]; S.chzSub.sa = false; r.push(baseSubOn('sa'), baseSubOn('tur')); delete S.chzSub.sa; return r; })).toEqual([true, true, false, true]);
  expect(await page.evaluate(() => setSections().some(s => setAllRows(s).some(x => x.row.k === 'chzVerse' || x.row.k === 'chzRambam')))).toBe(false);
  await page.keyboard.press('Escape');
  // the keyboard shortcuts (the key ?)
  await page.evaluate(() => openHelp());
  expect(await at()).toEqual([true, 'keys', 'k-app']);
  await shut();
  // the files search was joined to the one search: only its OCR of scanned files is left, a part of the library (the old way in leads there)
  await page.evaluate(() => openSettings(['files']));
  expect(await at()).toEqual([true, 'lib', 'ocr']);
  await expect(page.locator('#okSet .setbody')).toContainText('זיהוי טקסט בקבצים סרוקים');
  await shut();
  await page.evaluate(() => { S.side = 'lib'; save(); frameApply(); });
});

test('a download of a new version that failed is not begun again at every check, only after six hours', async ({ page }) => {
  await ready(page);
  let n = 0;
  await page.exposeFunction('fetchStopped', () => { n++; });
  await page.evaluate("DESK.T = { invoke: async () => { await fetchStopped(); throw new Error('blocked'); } }");
  const check = () => page.evaluate(() => updBanner({ version: '9.9.9', current: '1.0.0' }));
  const calls = () => n;
  await check();
  await expect(page.locator('#updBar')).toBeVisible();
  await check(); await check();
  expect(calls()).toBe(1);
  await page.evaluate(() => { UPD.failed.t -= 6 * 3600e3; });
  await check();
  await expect.poll(calls).toBe(2);
  await expect.poll(() => page.evaluate('UPD.fetching')).toBe(false);
  // another version is another file
  await page.evaluate(() => updBanner({ version: '9.9.10', current: '1.0.0' }));
  await expect.poll(calls).toBe(3);
});

test('a new version found by the automatic check downloads and waits for the program to close; with the setting off, the notice', async ({ page }) => {
  await ready(page);
  // the window's own connection is stubbed: the test server has none
  await page.evaluate(() => { window.__calls = []; DESK.T = { invoke: async (c) => { __calls.push(c); return c === 'update_fetch' ? '9.9.9' : null; } }; });
  await page.evaluate(() => updBanner({ version: '9.9.9', current: '1.0.0' }));
  // a card: open the program again now, or later (installed when it closes)
  await expect(page.locator('#updReady')).toContainText('9.9.9');
  await expect(page.locator('#updReady')).toContainText('כשתסגרו');
  await expect(page.locator('#updReady #updRestart')).toBeVisible();
  await page.locator('#updReady #updReadyLater').click();
  expect(await page.evaluate(() => [UPD.pending, !!document.querySelector('#updBar'), __calls.join()])).toEqual(['9.9.9', false, 'update_fetch']);
  // turned off: the download is forgotten, and a new version shows the notice
  await page.evaluate(() => { S.updClose = false; updCloseChanged(); });
  expect(await page.evaluate(() => [UPD.pending, __calls.join()])).toEqual([null, 'update_fetch,update_drop']);
  await page.evaluate(() => updBanner({ version: '9.9.9', current: '1.0.0' }));
  await expect(page.locator('#updBar')).toBeVisible();
  // a skipped version: nothing at all
  await page.evaluate(() => { document.querySelector('#updBar').remove(); S.updClose = true; S.updSkip = '9.9.9'; __calls.length = 0; updBanner({ version: '9.9.9', current: '1.0.0' }); });
  expect(await page.evaluate(() => [__calls.length, !!document.querySelector('#updBar')])).toEqual([0, false]);
});

test('כלים: every tool has a switch in the settings (off = not in the menu) and, inside it, the way to its own settings', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { S.toolsOff = []; save(); });
  await page.locator('#tbTools').click();
  expect(await page.locator('#toolsPop [data-t]').evaluateAll(n => n.map(x => x.dataset.t))).toEqual(['gloss', 'calc', 'yk', 'cal', 'mikdash', 'garsinan', 'compare', 'work']);
  // the menu's last row opens the list in the settings
  await page.locator('#tlSet').click();
  await expect(page.locator('.setbody h2')).toHaveText('כלים');
  const row = t => page.locator('.setgrp', { has: page.locator('.setrow', { hasText: t }) }).first();
  // turned off: gone from the menu, and its settings fold away
  await page.locator('.setrow', { hasText: 'המילון האישי' }).locator('.setsw').click();
  expect(await page.evaluate(() => S.toolsOff)).toEqual(['gloss']);
  // a tool another part of the program registers, with its own settings: a sub-page here
  await page.evaluate(() => TOOLS.add({ id: 'test', icon: 'tools', name: 'כלי ניסיון', about: 'לבדיקה', open: () => { window.__opened = 1; }, settings: () => [{ kind: 'toggle', k: '', t: 'מתג ניסיון', d: '', get: () => false, set: () => {} }] }));
  await expect(page.locator('.setrow .sett b', { hasText: /^כלי ניסיון$/ })).toHaveCount(1);
  await row('כלי ניסיון').locator('.setmore').click();
  await expect(page.locator('.setbody')).toContainText('מתג ניסיון');
  await page.evaluate(() => setClose());
  await page.locator('#tbTools').click();
  const ids = await page.locator('#toolsPop [data-t]').evaluateAll(n => n.map(x => x.dataset.t));
  expect(ids).not.toContain('gloss');
  expect(ids).toContain('test');
  await page.locator('#toolsPop [data-t=test]').click();
  expect(await page.evaluate(() => window.__opened)).toBe(1);
  // a tool chosen while the settings are open: they close, so the tool is not hidden behind them
  await page.evaluate(() => { window.__opened = 0; openSettings('tools'); });
  await expect(page.locator('body')).toHaveClass(/set-open/);
  await page.locator('#tbTools').click();
  await page.locator('#toolsPop [data-t=test]').click();
  expect(await page.evaluate(() => [window.__opened, document.body.classList.contains('set-open')])).toEqual([1, false]);
  await page.evaluate(() => { S.toolsOff = []; save(); });
});

test('קיצורי מקשים: every action has keys the user may choose, one key alone too; a taken key moves only when the user agrees', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { S.keys = {}; KEYS.map = null; S.tabs = [{ params: {} }]; S.tabIdx = 0; S.side = null; save(); frameApply(); go({ p: LIB.files.find(f => f.title === 'בראשית').path, u: 0 }); });
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  const unit = () => page.evaluate(() => ST.unit);
  // the keys the program always had still work: the next chapter, a new tab, the library with its filter
  await page.keyboard.press('ArrowLeft'); await expect.poll(unit).toBe(1);
  await page.keyboard.press('ArrowRight'); await expect.poll(unit).toBe(0);
  await page.keyboard.press('KeyL');
  await expect(page.locator('#libfilter')).toBeFocused();
  // while typing, a key alone is a letter and not a shortcut
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('KeyB');
  expect(await unit()).toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+KeyT');
  expect(await page.evaluate(() => [S.tabs.length, S.tabIdx])).toEqual([2, 1]);
  // closing a tab and opening it again; the tab before and after
  await page.keyboard.press('Control+Shift+Tab');
  expect(await page.evaluate(() => S.tabIdx)).toBe(0);
  await page.keyboard.press('Control+KeyW');
  expect(await page.evaluate(() => [S.tabs.length, !!S.tabs[0].params.p])).toEqual([1, false]);
  await page.keyboard.press('Control+Shift+KeyT');
  await expect.poll(() => page.evaluate(() => [S.tabs.length, S.tabIdx, !!S.tabs[1].params.p, ST.bookId != null])).toEqual([2, 1, true, true]);
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  // the settings: Ctrl+, opens them; in them the other keys rest
  await page.keyboard.press('Control+Comma');
  await expect(page.locator('#okSet')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  expect(await unit()).toBe(0);
  await page.evaluate(() => openSettings('keys'));
  const row = t => page.locator('#okSet .setrow', { has: page.locator('.sett b', { hasText: new RegExp('^' + t + '$') }) });
  await expect(row('הספרייה, עם הסינון לפי שם').locator('kbd')).toHaveText(['L']);
  await expect(row('חיפוש בכל הספרייה').locator('kbd')).toHaveText(['Ctrl + Shift + F']);
  await expect(row('הגדלת הכתב').locator('kbd')).toHaveText(['=', '+']);
  await expect(row('תוכן העניינים').locator('.keynone')).toBeVisible();
  // every tool has an action of its own
  await expect(row('המילון האישי').locator('.keybtn')).toBeVisible();
  // one key alone for the table of contents
  await row('תוכן העניינים').locator('.keybtn').click();
  await expect(row('תוכן העניינים').locator('.keybtn')).toHaveClass(/rec/);
  await page.keyboard.press('Control+KeyC');                // a fixed key is refused, and the choosing goes on
  await expect(row('תוכן העניינים').locator('.keybtn')).toHaveClass(/rec/);
  await page.keyboard.press('KeyT');
  await expect(row('תוכן העניינים').locator('kbd')).toHaveText(['T']);
  expect(await page.evaluate(() => S.keys)).toEqual({ toc: ['KeyT'] });
  // Esc while choosing only stops the choosing: the settings stay open
  await row('הוספת סימניה').locator('.keybtn').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#okSet')).toBeVisible();
  await expect(row('הוספת סימניה').locator('kbd')).toHaveText(['B']);
  // a key of another action: asked first; "no" changes nothing, "yes" moves it
  await row('הוספת סימניה').locator('.keybtn').click();
  await page.keyboard.press('KeyL');
  await expect(page.locator('.okdlg')).toContainText('הספרייה, עם הסינון לפי שם');
  await page.locator('.okdlg-no').click();
  expect(await page.evaluate(() => S.keys)).toEqual({ toc: ['KeyT'] });
  await row('הוספת סימניה').locator('.keybtn').click();
  await page.keyboard.press('KeyL');
  await page.locator('.okdlg-ok').click();
  await expect(row('הוספת סימניה').locator('kbd')).toHaveText(['L']);
  await expect(row('הספרייה, עם הסינון לפי שם').locator('.keynone')).toBeVisible();
  expect(await page.evaluate(() => S.keys)).toEqual({ toc: ['KeyT'], lib: [], bookmark: ['KeyL'] });
  // Delete leaves an action with no key; its arrow brings the usual key back
  await row('הפרק \\(הדף\\) הבא').locator('.keybtn').click();
  await page.keyboard.press('Delete');
  await expect(row('הפרק \\(הדף\\) הבא').locator('.keynone')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/set-open/);
  // now the keys do what was chosen: T opens the book's contents, L adds a bookmark, the left arrow rests
  const marks = await page.evaluate(() => (S.bookmarks || []).length);
  await page.keyboard.press('KeyL');
  expect(await page.evaluate(() => (S.bookmarks || []).length)).toBe(marks + 1);
  await page.keyboard.press('ArrowLeft');
  expect(await unit()).toBe(0);
  await page.keyboard.press('KeyT');
  await expect(page.locator('#panel.open .toc')).toBeVisible();
  await page.evaluate(() => closePanel());
  // the usual key of one action comes back, except a key another action took; then all of them
  await page.evaluate(() => openSettings('keys'));
  await row('הפרק \\(הדף\\) הבא').locator('.keyrst').click();
  await expect(row('הפרק \\(הדף\\) הבא').locator('kbd')).toHaveText(['←']);
  await row('הספרייה, עם הסינון לפי שם').locator('.keyrst').click();
  await expect(row('הספרייה, עם הסינון לפי שם').locator('.keynone')).toBeVisible();
  await page.locator('#okSet .setreset', { hasText: 'איפוס כל הקיצורים' }).click();
  await page.locator('.okdlg-ok').click();
  expect(await page.evaluate(() => S.keys)).toEqual({});
  await expect(row('הספרייה, עם הסינון לפי שם').locator('kbd')).toHaveText(['L']);
  // the settings' search finds an action by its name
  await page.locator('#okSet .setq input').fill('סימניה');
  await expect(page.locator('#okSet .setbody')).toContainText('הוספת סימניה');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.evaluate(() => { S.bookmarks = (S.bookmarks || []).slice(1); S.tabs = [{ params: {} }]; S.tabIdx = 0; S.side = 'lib'; save(); frameApply(); go({}); });
});

test('תצוגת הספרים: a size for each book apart, punctuation hidden, how a PDF opens', async ({ page }) => {
  await ready(page);
  const fs = () => page.evaluate(() => [S.fs, getComputedStyle(document.documentElement).getPropertyValue('--fs').trim()]);
  const open = t => page.evaluate(t => go({ p: LIB.files.find(f => f.title === t).path, u: 0 }), t);
  await page.evaluate(() => { S.keys = {}; KEYS.map = null; S.bookZoom = false; S.bookFs = {}; S.punct = true; S.fs = 22; S.cfs = 17; S.side = null; save(); frameApply(); applySettings(); });
  await open('בראשית');
  await page.waitForFunction(() => document.querySelectorAll('#content [data-i]').length > 1);
  // without the setting, + changes the size of this tab alone (the general size stays)
  await page.keyboard.press('Equal');
  expect(await fs()).toEqual([22, '24px']);
  await page.keyboard.press('Minus');
  // with it, + inside a book is kept for that book only
  await page.evaluate(() => openSettings(['text', 'font']));
  await page.locator('#okSet .setsw[aria-label="גודל כתב נפרד לכל ספר"]').click();
  await expect(page.locator('#okSet .setbody')).toContainText('לא נשמר לאף ספר');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Equal'); await page.keyboard.press('Equal');
  expect(await fs()).toEqual([22, '26px']);
  const other = await page.evaluate(() => LIB.files.find(f => f.title !== 'בראשית' && /\.txt$/.test(f.path)).title);
  await open(other);
  await expect.poll(async () => (await fs())[1]).toBe('22px');
  await open('בראשית');
  await expect.poll(async () => (await fs())[1]).toBe('26px');
  expect(await page.evaluate(() => Object.values(S.bookFs))).toEqual([4]);
  // the sizes kept are forgotten from the settings
  await page.evaluate(() => openSettings(['text', 'font']));
  await expect(page.locator('#okSet .setbody')).toContainText('נשמר ל־1 ספרים');
  await page.locator('#okSet .setrow', { hasText: 'איפוס הגדלים שנשמרו' }).locator('.setbtn').click();
  await page.locator('.okdlg-ok').click();
  expect(await fs()).toEqual([22, '22px']);
  await page.locator('#okSet .setsw[aria-label="גודל כתב נפרד לכל ספר"]').click();
  await page.keyboard.press('Escape');
  // punctuation leaves the text shown, not the book: a reference keeps its comma, and so does a heading
  const shown = h => page.evaluate(h => render(h, { links: false }), h);
  const line = '(א) אמר רבי, מאי טעמא דכתיב: (שם) ויאמר למה? כך!';
  // (the verse number at the start is marked, span.vnt, so the Bible of אשכולות may draw it smaller)
  expect(await shown(line)).toBe(line.replace('(א)', '<span class="vnt">(א)</span>'));
  await page.evaluate(() => { S.punct = false; });
  expect(await shown(line)).toBe('<span class="vnt">(א)</span> אמר רבי מאי טעמא דכתיב (שם) ויאמר למה כך');
  expect(await shown('<a>בראשית א, ג</a> וגו\'.')).toBe('<a>בראשית א, ג</a> וגו\'');
  expect(await shown('<h2>פרק א. ראשון</h2>')).toBe('<h2>פרק א. ראשון</h2>');
  await page.evaluate(() => { S.punct = true; });
  // a switch of the settings, and the open book is drawn again
  await page.evaluate(() => openSettings(['text', 'marks']));
  await page.locator('#okSet .setsw[aria-label="סימני פיסוק"]').click();
  expect(await page.evaluate(() => S.punct)).toBe(false);
  await expect.poll(() => page.evaluate(() => /[,.:]/.test(document.querySelector('#content [data-i]').textContent))).toBe(false);
  await page.locator('#okSet .setsw[aria-label="סימני פיסוק"]').click();
  expect(await page.evaluate(() => S.punct)).toBe(true);
  // a PDF always opens as its pages: no setting for it (the owner's rule)
  await expect(page.locator('#okSet .setrow', { hasText: 'פתיחת ספרי PDF' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { S.side = 'lib'; save(); frameApply(); go({}); });
});
