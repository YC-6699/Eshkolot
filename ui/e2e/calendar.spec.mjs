// The tool "לוח שנה" (reader/src/73-calendar.js, the engine's crates/okcore/src/hcal): a sheet that slides down over the page with the
// Hebrew month, the chosen day in full, the converter, the user's own days (no Google, no export, for now).
import { test, expect } from '@playwright/test';

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';

test.describe.configure({ mode: 'serial' });

async function openLibrary(page) {
  const answers = [lib.lib];
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length > 0);
}

test('the calendar slides down from כלים, no tab: a Hebrew month, festivals, the portion, the day in full', async ({ page }) => {
  await openLibrary(page);
  await page.evaluate(() => { S.cal = { israel: true }; save(); });
  await page.locator('#tbTools').click();
  await page.locator('#toolsPop [data-t="cal"]').click();
  await expect(page.locator('#toolSheet #calRoot .calgrid')).toBeVisible();
  // while it is down the calendar has a button of its own in the top row, the pressed one; כלים stays as it is
  const own = page.locator('#top .tbpin.tbtemp[data-tool="cal"]');
  await expect(own).toHaveClass(/sheet/);
  await expect(own).toHaveText('לוח שנה');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#tbTools'), '::before').content)).toBe('none');
  await page.keyboard.press('Escape');
  await expect(own).toHaveCount(0);
  await page.evaluate(() => { toolsPinSet('cal', true); calOpen(); });
  await expect(page.locator('#top .tbpin[data-tool="cal"]')).toHaveClass(/sheet/);
  await page.evaluate(() => toolsPinSet('cal', false));
  await expect(own).toHaveCount(1);
  const tabs = await page.evaluate(() => S.tabs.length);
  expect(await page.evaluate(() => toolSheetOn('cal') && !S.tabs.some(t => t.params && t.params.cal))).toBe(true);
  // Tishrei 5787: Rosh Hashana on Shabbat 12 September 2026, Yom Kippur, Sukkot
  await page.evaluate(() => calJump('2026-09-12'));
  await expect(page.locator('#calTitle')).toContainText('תשרי תשפ"ז');
  const rh = page.locator('.calday[data-d="2026-09-12"]');
  await expect(rh).toContainText('ראש השנה');
  await expect(rh.locator('.calnum b')).toHaveText('א\'');
  await expect(page.locator('.calday[data-d="2026-09-21"]')).toContainText('יום הכיפורים');
  await expect(page.locator('.calday[data-d="2026-09-14"]')).toContainText('צום גדליה');
  // a Shabbat carries its portion; the chosen day is drawn in full beside the month
  await page.locator('.calday[data-d="2026-10-10"]').click();
  await expect(page.locator('.calday[data-d="2026-10-10"]')).toContainText('פרשת בראשית');
  await expect(page.locator('#calSide')).toContainText('יום שבת, כ"ט תשרי ה\'תשפ"ז');
  await expect(page.locator('#calSide')).toContainText('דף יומי בבלי');
  // in Israel Jerusalem is the place until another is chosen: the times of the day are there
  await expect(page.locator('#calSide')).toContainText('זמני היום – ירושלים');
  await expect(page.locator('#calSide .cdz').first()).toContainText(/\d\d:\d\d/);
  // the times of Shabbat and of a festival: in the month's squares, and at the head of any day's details
  await expect(page.locator('.calday[data-d="2026-10-09"] .calsht')).toHaveText(/^הדלקת נרות\d\d:\d\d$/);
  await expect(page.locator('.calday[data-d="2026-10-10"] .calsht')).toHaveText(/^צאת השבת\d\d:\d\d$/);
  await expect(page.locator('.calday[data-d="2026-09-20"] .calsht')).toContainText('הדלקת נרות');
  await expect(page.locator('.calday[data-d="2026-09-21"] .calsht')).toContainText('צאת החג');
  await expect(page.locator('.calday[data-d="2026-10-07"] .calsht')).toHaveCount(0);
  await page.locator('.calday[data-d="2026-10-07"]').click();
  await expect(page.locator('#calSide .cdshw h5')).toContainText('זמני השבת – ירושלים');
  await expect(page.locator('#calSide .cdsh')).toHaveText([/הדלקת נרות.*שישי/, /צאת השבת – 8\.5°.*שבת/, /רבנו תם/]);
  // the New Year of 5787: Shabbat and the festival together, from either of its days
  await page.locator('.calday[data-d="2026-09-13"]').click();
  await expect(page.locator('#calSide .cdshw h5')).toContainText('זמני החג והשבת');
  await expect(page.locator('#calSide .cdsh').first()).toContainText('שישי');
  // the second evening: not before the first day went out, by every opinion of the end that is shown
  await expect(page.locator('.calday[data-d="2026-09-12"] .calsht')).toContainText('נרות לא לפני');
  await expect(page.locator('#calSide .cdsh')).toHaveText([/^הדלקת נרות.*שישי/, /לא לפני – 8\.5°.*שבת/, /לא לפני – רבנו תם.*שבת/, /צאת החג.*ראשון/, /רבנו תם/]);
  // Shavuot 5787, a Friday: the candles of its eve and those of Shabbat, in the squares and in the details
  await page.evaluate(() => calOpen('2027-06-11'));
  await expect(page.locator('.calday[data-d="2027-06-10"] .calsht')).toContainText('הדלקת נרות');
  await expect(page.locator('.calday[data-d="2027-06-11"] .calsht')).toContainText('הדלקת נרות');
  await expect(page.locator('.calday[data-d="2027-06-12"] .calsht')).toContainText('צאת השבת');
  await expect(page.locator('#calSide .cdsh')).toHaveText([/הדלקת נרות.*חמישי/, /הדלקת נרות.*שישי/, /צאת השבת/, /רבנו תם/]);
  await page.evaluate(() => calOpen('2026-10-10'));
  await page.locator('.calday[data-d="2026-10-10"]').click();
  // the end of Shabbat by the opinions the user chose
  await expect(page.locator('#calSide .cdz.hi')).toHaveText([/צאת השבת – 8\.5°/, /צאת השבת – רבנו תם \(72 דקות\)/]);
  await page.evaluate(() => { S.cal.shabEnd = ['tzeit645', 'rt90']; calAfter(); });
  await expect(page.locator('#calSide .cdz.hi')).toHaveText([/6\.45°/, /רבנו תם \(90 דקות\)/]);
  await page.evaluate(() => { delete S.cal.shabEnd; calAfter(); });
  // the times as a printed calendar has them: its own end of Shabbat, and without one the user does not want
  await page.evaluate(() => { S.cal.luach = 'itim'; S.cal.luachOff = ['plag']; calAfter(); });
  await expect(page.locator('#calSide .cdz.hi')).toHaveText([/^צאת השבת/]);
  await expect(page.locator('#calSide .cdz', { hasText: 'רבנו תם' })).toHaveCount(1);
  await expect(page.locator('#calSide .cdz', { hasText: 'פלג המנחה' })).toHaveCount(0);
  await page.evaluate(() => { S.cal.luach = ''; calAfter(); });
  // the diaspora keeps a second festival day
  await page.evaluate(() => { S.cal.israel = false; calAfter(); });
  await expect(page.locator('.calday[data-d="2026-09-27"]')).toContainText('סוכות (יום ב\')');
  await page.evaluate(() => { S.cal.israel = true; calAfter(); });
  await expect(page.locator('.calday[data-d="2026-09-27"]')).toContainText('חול המועד');
  // the year and the list of its days
  await page.locator('#calViews [data-v="year"]').click();
  await expect(page.locator('.calmini')).toHaveCount(13); // 5787 is a leap year
  await page.locator('#calViews [data-v="list"]').click();
  await expect(page.locator('.callist b', { hasText: /^פורים קטן$/ })).toHaveCount(1);
  // the tools menu's row closes it again, and opens it again; no tab was ever made
  await page.evaluate(() => TOOLS.list.find(t => t.id === 'cal').open());
  await expect(page.locator('#calRoot')).toBeHidden();
  await page.evaluate(() => TOOLS.list.find(t => t.id === 'cal').open());
  await expect(page.locator('#calRoot')).toBeVisible();
  // the taskbar date never closes it
  await page.evaluate(() => calOpen());
  await expect(page.locator('#calRoot')).toBeVisible();
  // Esc closes it
  await page.keyboard.press('Escape');
  await expect(page.locator('#calRoot')).toBeHidden();
  expect(await page.evaluate(() => S.tabs.length)).toBe(tabs);
});

test('the converter and the user\'s own days', async ({ page }) => {
  await openLibrary(page);
  await page.evaluate(() => { S.cal = { israel: true }; S.calEvents = []; save(); calOpen(); });
  await expect(page.locator('#calRoot .calgrid')).toBeVisible();
  await page.locator('#calConv').click();
  await page.locator('#cvT').fill('כ"ד כסלו תשפ"ז');
  await expect(page.locator('#cvTo')).toContainText('4 בדצמבר 2026');
  await page.locator('#cvG').fill('2027-04-22');
  await expect(page.locator('#cvGout')).toContainText('ט"ו ניסן');
  await page.locator('#cvJump').click();
  await expect(page.locator('.calday[data-d="2027-04-22"]')).toContainText('פסח');
  // a yahrzeit kept by its Hebrew date, shown every year
  await page.evaluate(() => calEventEdit(null, '2027-04-22'));
  await page.locator('#evN').fill('ר\' ראובן');
  await page.locator('#evOk').click();
  expect(await page.evaluate(() => S.calEvents.map(e => [e.cal, e.m, e.d, e.kind]))).toEqual([['h', 1, 15, 'yahrzeit']]);
  await expect(page.locator('.calday[data-d="2027-04-22"]')).toContainText('יום פטירת ר\' ראובן');
  await page.evaluate(() => calJump('2028-04-11')); // 15 Nisan 5788
  await expect(page.locator('.calday[data-d="2028-04-11"]')).toContainText('יום פטירת ר\' ראובן (שנה אחת)');
  // Google and the export are taken out for now (the owner's wish)
  await expect(page.locator('#calExp')).toHaveCount(0);
  // the taskbar's date: ON by default (the owner's choice); off hides its rows, and on again shows its form
  // (icon / text / both) and, for text, its side
  await page.evaluate(() => openSettings(['tools', 'tool-cal']));
  const row = t => page.locator('#okSet .setrow', { hasText: t });
  expect(await page.evaluate(() => S.cal.tray)).toBeUndefined();
  await expect(row('הצורה')).toHaveCount(1);
  await row('התאריך העברי בשורת המשימות').locator('.setsw').click();
  expect(await page.evaluate(() => S.cal.tray)).toBe(false);
  await expect(row('הצורה')).toHaveCount(0);
  await row('התאריך העברי בשורת המשימות').locator('.setsw').click();
  expect(await page.evaluate(() => S.cal.tray)).toBe(true);
  await expect(row('צד הטקסט')).toHaveCount(0);
  await row('הצורה').locator('.setseg button', { hasText: 'שניהם' }).click();
  expect(await page.evaluate(() => S.cal.trayStyle)).toBe('both');
  await row('צד הטקסט').locator('.setseg button', { hasText: 'ימין' }).click();
  expect(await page.evaluate(() => S.cal.trayPos)).toBe('right');
  await row('צד הטקסט').locator('.setseg button', { hasText: 'שמאל' }).click();
  expect(await page.evaluate(() => S.cal.trayPos)).toBe('left');
  // what stands in the text, and when the day turns (an older setting is read as it was)
  await row('מה כתוב בו').locator('label', { hasText: 'השעה' }).click();
  expect(await page.evaluate(() => S.cal.trayParts)).toEqual(['weekday', 'event', 'hour']);
  await page.evaluate(() => { S.cal.traySunset = true; });
  expect(await page.evaluate(() => calTurn())).toBe('sunset');
  await row('התאריך מתחלף').locator('.setseg button', { hasText: 'בצאת הכוכבים' }).click();
  expect(await page.evaluate(() => calTurn())).toBe('night');
  // a group of days left out, and Purim of a walled city
  await row('הימים שיוצגו').locator('label', { hasText: 'שבת מברכים' }).click();
  await row('פורים בט"ו באדר').locator('.setsw').click();
  const told = await page.evaluate(async () => {
    const d = await calDays('2027-03-24', 1), all = await calDays('2027-01-01', 60);
    return [S.cal.hide, d[0].items.map(i => i.t), all.some(x => x.items.some(i => i.t.includes('מברכים')))];
  });
  expect(told).toEqual([['mev'], ['פורים (בערים המוקפות חומה)'], false]);
  // reminders: one is added, its time and minutes chosen, a second at the end of Shabbat has no minutes; one is taken out
  const rem = page.locator('#okSet .calals');
  await rem.locator('[data-a="add"]').click();
  await rem.locator('select').selectOption({ label: 'הדלקת נרות' });
  await rem.locator('[data-a="before"]').fill('25');
  await rem.locator('[data-a="before"]').press('Tab');
  await rem.locator('[data-a="add"]').click();
  await rem.locator('select').nth(1).selectOption({ label: 'צאת השבת והחג' });
  await expect(rem.locator('[data-a="before"]')).toHaveCount(1);
  await rem.locator('[data-a="sound"]').nth(1).uncheck();
  expect(await page.evaluate(() => S.cal.alerts)).toEqual([{ id: 'candles', before: 25, sound: true }, { id: 'end', before: 10, sound: false }]);
  await rem.locator('[data-a="del"]').first().click();
  expect(await page.evaluate(() => S.cal.alerts.map(a => a.id))).toEqual(['end']);
  await page.evaluate(() => { S.calEvents = []; save(); localStorage.clear(); });
});
