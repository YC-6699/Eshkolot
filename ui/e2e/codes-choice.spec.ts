// The three codes of the halacha — the Rambam, the Tur and the Shulchan Aruch — each keep their own choice of
// commentaries: with one for all of them, whoever chose on the Shulchan Aruch opened the Tur with none. And a siman
// that opens with the name of its subject ("הלכות ציצית") shows at once what is said on its first passage.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';

function folder(): string {
  const dir = join(lib.base, 'בחירת מפרשים בהלכה');
  const book = (at: string, name: string, lines: string[]) => {
    mkdirSync(join(dir, at), { recursive: true });
    writeFileSync(join(dir, at, name + '.txt'), [`<h1>${name}</h1>`, ...lines].join('\n') + '\n');
  };
  const simanim = (what: string) => ['א', 'ב'].flatMap(s => [`<h2>סימן ${s}</h2>`, `${what} על סימן ${s}`]);
  for (const part of ['אורח חיים', 'יורה דעה']) {
    book('הלכה/טור', `ארבעה טורים, ${part}`, ['<h2>סימן א</h2>', '<b>הלכות ציצית</b>', 'ומיד אחר נטילת ידיו', '<h2>סימן ב</h2>', 'דין אחר']);
    book('הלכה/שולחן ערוך', `שולחן ערוך, ${part}`, simanim('דין'));
    for (const who of ['בית יוסף', 'פרישה']) book('הלכה/טור/מפרשים', `${who} על ארבעה טורים, ${part}`, simanim(who));
    for (const who of ['באר היטב', 'מגן אברהם']) book('הלכה/שולחן ערוך/מפרשים', `${who} על שולחן ערוך, ${part}`, simanim(who));
  }
  return dir;
}

test('each code keeps its own choice of commentaries, in all of its parts', async ({ page }) => {
  const dir = folder();
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await expect(page.locator('#welcome h1')).toContainText('ברוכים הבאים');
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length === 12);
  const seen = await page.evaluate(() => {
    const book = (t: string) => { const f = LIB.files.find(x => x.title === t); if (!f) throw new Error(t); return f; };
    const names = (t: string) => selectedKids(book(t)).map(k => k.label).sort();
    const corp = selCorp(book('ארבעה טורים, אורח חיים'));
    // a choice of the program before, one for all the halacha: only what it names is taken from it
    S.sel['הלכה'] = [comKey('מגן אברהם')];
    const out = { corp, sa: names('שולחן ערוך, אורח חיים'), tur: names('ארבעה טורים, אורח חיים') };
    S.sel['ארבעה טורים'] = [comKey('פרישה')];
    const sa2 = names('שולחן ערוך, יורה דעה'), tur2 = names('ארבעה טורים, יורה דעה');
    S.sel['ארבעה טורים'] = [];
    return { ...out, sa2, tur2, none: names('ארבעה טורים, יורה דעה') };
  });
  expect(seen).toEqual({ corp: 'ארבעה טורים', sa: ['מגן אברהם'], tur: ['בית יוסף'], sa2: ['מגן אברהם'], tur2: ['פרישה'], none: [] });
  // the siman opened stands at its first passage, not at the subject's name above it
  await page.evaluate(() => { S.sel['ארבעה טורים'] = [comKey('בית יוסף')]; });
  const path = await page.evaluate(() => LIB.files.find(f => f.title === 'ארבעה טורים, אורח חיים')?.path ?? '');
  await page.evaluate(p => { go({ p, u: 0, m: 'mg' }); }, path);
  await expect(page.locator('#baseText')).toContainText('הלכות ציצית');
  await expect(page.locator('#baseText .v.cur')).toContainText('ומיד אחר נטילת');
});
