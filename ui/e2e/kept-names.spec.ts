// A commentary has one name in every part of a work (01-core.js comKey): what was chosen when it was named by its
// folders — "תרגום תורה (אונקלוס)", "כסף משנה (ספר מדע)" — is still chosen after the names changed.
import { test, expect } from '@playwright/test';

const SET = 'ohalei-kedem';

test('the commentaries chosen by their older names stay chosen', async ({ page }) => {
  await page.goto('/search.html');
  await page.evaluate(k => localStorage.setItem(k, JSON.stringify({
    sel: { 'תנך': ['תרגומ תורה אונקלוס', 'רשי', 'תרגומ אונקלוס', 'פשיטתא כתובימ'], 'רמבמ': ['כספ משנה ספר מדע', 'ספר המדע'] },
    mgOrder: { 'תנך': ['פשיטתא נביאימ', 'רשי'] }, mgWhere: { 'תרגומ נביאימ יונתנ': 'side' }, mgSrc: { 'תרגומ תורה אונקלוס': false },
  })), SET);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction('typeof S === "object" && !!S.sel');
  const got = await page.evaluate('({ sel: S.sel, order: S.mgOrder, where: S.mgWhere, src: S.mgSrc, name: comKey("תרגום תורה (אונקלוס)") })');
  expect(got).toEqual({
    sel: { 'תנך': ['תרגומ אונקלוס', 'רשי', 'פשיטתא'], 'רמבמ': ['כספ משנה', 'ספר המדע'] },
    order: { 'תנך': ['פשיטתא', 'רשי'] }, where: { 'תרגומ יונתנ': 'side' }, src: { 'תרגומ אונקלוס': false }, name: 'תרגומ אונקלוס',
  });
});
