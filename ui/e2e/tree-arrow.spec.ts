// The library list (reader/frame.css): an open folder's arrow stays on its own row at every depth. Below the
// fourth level an open folder is not stuck to the top, and it once lost its place for its arrow too (position
// static), so the arrow was drawn in the middle of the folder above it (the owner's report, Dec 2026).
import { test, expect } from '@playwright/test';

test('an open folder at any depth holds its own arrow', async ({ page }) => {
  await page.goto('/index.html?desk=1');
  await page.waitForSelector('#tree', { state: 'attached' });
  const pos = await page.evaluate(() => {
    const tree = document.querySelector('#tree');
    if (!(tree instanceof HTMLElement)) throw new Error('no #tree');
    tree.style.display = 'block';
    let html = '';
    for (let d = 0; d < 6; d++) html += `<div class="tn dir open" data-dir="d${d}">תיקייה ${d}</div><div class="kids">` + '<div class="tn file">ספר</div>'.repeat(5);
    tree.innerHTML = html + '</div>'.repeat(6);
    return [...tree.querySelectorAll('.tn.dir.open')].map(r => ({ position: getComputedStyle(r).position }));
  });
  expect(pos.length).toBe(6);
  for (const p of pos) expect(p.position).not.toBe('static');
});
