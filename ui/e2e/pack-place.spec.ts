// The place the libraries are kept in (43-pack-place.ts, the engine's place.rs): the row of the places' screen, the
// copying to another folder with its confirmation, and calling it off. (The move itself, at the next start, is the
// engine's own test: the server of these tests is not started again in the middle.)
import { test, expect } from '@playwright/test';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const lib: { openPack: string } = JSON.parse(process.env.OK_E2E ?? '');

test('the libraries are copied to a folder the user chooses, and the move is called off', async ({ page }) => {
  const other = mkdtempSync(join(tmpdir(), 'ok-place-'));
  const answers = [lib.openPack, other];
  page.on('dialog', d => void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()));
  await page.goto('/search.html');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ok-desk-places2', 'true'); });
  await page.goto('/index.html?desk=1');
  await page.locator('#pkAddFile').click();
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);

  const row = page.locator('#plRow');
  await expect(row).toContainText('מקום השמירה במחשב');
  await expect(row.locator('#plBack')).toHaveCount(0);
  await row.locator('#plMove').click();
  const box = page.locator('.okdlg', { hasText: 'רק אז יימחק העותק מהמקום הקודם' });
  await expect(box).toContainText(other);
  await box.getByRole('button', { name: 'העברה', exact: true }).click();
  await expect(row).toContainText('המעבר יושלם בהפעלה הבאה', { timeout: 20_000 });
  const [ours] = readdirSync(other);
  expect(ours).toContain('ספריות');
  expect(readdirSync(join(other, ours ?? '', 'packs')).length).toBeGreaterThan(0);

  await row.locator('#plStop').click();
  await expect(row.locator('#plMove')).toBeVisible();
  expect(readdirSync(other)).toHaveLength(0);
  await expect(page.locator('#pkHave .lbitem')).toHaveCount(1);
  await page.evaluate(async () => {
    const p = PACKS.list[0]?.path;
    if (p) await DESK.call('pack_remove', { path: p });
    localStorage.clear();
  });
});
