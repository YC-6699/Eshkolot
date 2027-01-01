// האשכול שלי, the pages of a written book (ui/src/write/pagelay.ts, setter.ts, shaped.ts, pagehead.ts, the pane
// pagepane.ts): the layouts of several texts on a page, a text dragged to another place, the head and the foot, a chapter
// with a layout of its own. Every word of the book here is written once, so a layout that loses a word, prints one twice
// or puts it out of its order is seen at once.
import { test, expect, type APIRequestContext, type FrameLocator, type Page } from '@playwright/test';

const lib: { base: string; openPack: string } = JSON.parse(process.env.OK_E2E ?? '');

async function api<K extends keyof Engine.Commands>(request: APIRequestContext, cmd: K, args?: Engine.Commands[K]['args']): Promise<Engine.Commands[K]['answer']> {
  return (await request.post('/api/' + cmd, { data: args ?? {} })).json();
}
test.afterEach(async ({ request }) => {
  for (const d of await api(request, 'mine_docs', {})) await api(request, 'mine_doc_del', { id: d.id });
});

const t = (s: string) => ({ type: 'text', text: s });
const p = (kids: unknown[]) => ({ type: 'paragraph', attrs: { align: '', style: '', indent: 0 }, content: kids });
/** `n` words no other place of the book has: the letter of their text and a running number */
const count: Record<string, number> = {};
const run = (k: string, n: number) => Array.from({ length: n }, () => `${k}${(count[k] = (count[k] ?? 0) + 1)}`).join(' ');

/** A book of two chapters with two commentaries, notes and a text beside it: 16 paragraphs, some passages long and most short;
    with more chapters, a long one. */
function book(chapters = 2) {
  for (const k of Object.keys(count)) delete count[k];
  const main: unknown[] = [], one: unknown[] = [], two: unknown[] = [], notes: unknown[] = [], beside: unknown[] = [];
  for (let c = 0; c < chapters; c++) {
    main.push({ type: 'heading', attrs: { level: 1, align: '', style: '', indent: 0, id: 'h' + c }, content: [t(['פרק ראשון', 'פרק שני'][c] ?? 'פרק נוסף')] });
    for (let i = 0; i < 8; i++) {
      const n = c * 8 + i;
      main.push({
        type: 'paragraph',
        attrs: { align: '', style: '', indent: 0, id: 'p' + n },
        content: [
          t(run('ט', 6) + ' '),
          { type: 'text', text: run('ט', 2), marks: [{ type: 'dh', attrs: { aid: 'r' + n, sid: 'c1' } }, { type: 'dh', attrs: { aid: 's' + n, sid: 'c2' } }] },
          t(' ' + run('ט', 12 + (n % 4) * 9)),
          { type: 'fnref', attrs: { aid: 'n' + n, sid: 'n1' } },
          t(' ' + run('ט', 4)),
        ],
      });
      one.push({ type: 'note', attrs: { aid: 'r' + n }, content: [p([t(run('ר', n === 5 ? 260 : 14 + (n % 5) * 11))])] });
      two.push({ type: 'note', attrs: { aid: 's' + n }, content: [p([t(run('ת', 10 + (n % 3) * 16))])] });
      notes.push({ type: 'note', attrs: { aid: 'n' + n }, content: [p([t(run('ה', 7))])] });
      beside.push({ type: 'paragraph', attrs: { align: '', style: '', indent: 0, of: 'p' + n }, content: [t(run('ג', 14))] });
    }
  }
  return {
    v: 1, styles: {},
    doc: { type: 'doc', content: [
      { type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: main },
      { type: 'stream', attrs: { id: 'c1', kind: 'dh', name: 'פירוש ראשון', mark: 'none', at: 'below' }, content: one },
      { type: 'stream', attrs: { id: 'c2', kind: 'dh', name: 'פירוש שני', mark: 'none', at: 'below' }, content: two },
      { type: 'stream', attrs: { id: 'n1', kind: 'notes', name: 'הערות', mark: 'num', restart: 'chapter', place: 'foot' }, content: notes },
      { type: 'stream', attrs: { id: 'g1', kind: 'par', name: 'תרגום', mark: 'none' }, content: beside },
    ] },
  };
}

async function open(page: Page, request: APIRequestContext, chapters = 2) {
  await page.goto('/search.html');
  await page.evaluate(([pack]) => {
    localStorage.clear();
    localStorage.setItem('ok-desk-places2', 'true');
    localStorage.setItem('ok-desk-packs', JSON.stringify([pack]));
    localStorage.setItem('ok-desk-packsIndex', JSON.stringify(''));
  }, [lib.openPack]);
  await page.goto('/index.html?desk=1');
  await page.waitForFunction(() => LIB.ready);
  const { id } = await api(request, 'mine_doc_put', { kind: 'book', title: 'ספר לתבניות', body: JSON.stringify(book(chapters)) });
  await page.evaluate(id => writeOpen(id, 'ספר לתבניות'), id);
  const fr = page.frameLocator('iframe.wrFrame >> visible=true');
  await fr.locator('.ProseMirror').waitFor();
  await fr.locator('#wrail [data-p="pages"]').click();
  await ready(fr);
  return { fr, id };
}
const ready = (fr: FrameLocator) => expect(fr.locator('#wpages')).not.toHaveClass(/busy|wait/, { timeout: 60000 });
const saved = (request: APIRequestContext, id: number, has: string) => expect.poll(async () => (await api(request, 'mine_doc_get', { id })).body, { timeout: 15000 }).toContain(has);

/** what is wrong with the pages: words missing, written twice or out of order, and what stands outside its page */
const faults = (fr: FrameLocator, want: Record<string, number>) => fr.locator('#wpgPages').evaluate((box, want) => {
  const out: string[] = [];
  // (the words a passage is on stand at its head too: they are the text's, not counted again)
  const words: string[] = [];
  for (const b of box.querySelectorAll('.wpg-body')) {
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (!w.currentNode.parentElement?.closest('.pdl')) words.push(w.currentNode.textContent ?? '');
  }
  const text = words.join(' ');
  for (const [k, n] of Object.entries(want)) {
    const got = [...text.matchAll(new RegExp(k + '(\\d+)', 'g'))].map((m) => Number(m[1]));
    if (got.length !== n) out.push(`${k}: ${got.length} words of ${n}`);
    const bad = got.findIndex((v, i) => v !== i + 1);
    if (bad >= 0) out.push(`${k}: ${got[bad]} at the place of ${bad + 1}`);
  }
  box.querySelectorAll('.wpg-page').forEach((pg, i) => {
    const r = pg.getBoundingClientRect();
    const foot = pg.querySelector('.wpg-foot')?.getBoundingClientRect().top ?? r.bottom;
    for (const e of pg.querySelectorAll('.wpg-body p')) for (const l of e.getClientRects()) {
      if (l.height && (l.bottom > foot + 2 || l.left < r.left || l.right > r.right)) { out.push(`page ${i + 1}: ${e.textContent.slice(0, 20)} outside`); break; }
    }
  });
  return out;
}, want);

test('every layout of the pages holds every word of every text once, in its order, inside the page', async ({ page, request }) => {
  const { fr, id } = await open(page, request);
  const want = { ...count };
  const pages: Record<string, number> = {};
  for (const lay of ['notes', 'sides', 'knee', 'gemara', 'mikraot', 'face']) {
    await fr.locator(`#wpane [data-lay="${lay}"]`).click();
    await expect(fr.locator(`#wpane [data-lay="${lay}"]`)).toHaveClass(/on/);
    await ready(fr);
    expect(await faults(fr, want), lay).toEqual([]);
    pages[lay] = await fr.locator('#wpgPages .wpg-page').count();
    // (two pages that face each other begin on an even one: the page before them is left empty, with no head and no number)
    await expect(fr.locator('#wpgPages .wpg-page.empty')).toHaveCount(lay === 'face' ? 1 : 0);
  }
  // a commentary is on the page of its words: around the text each page has all three
  expect(pages['gemara']).toBeLessThan(12);
  await saved(request, id, '"lay":"face"');
  // the text alone: the others stand after it, or not at all, and it is whole
  await fr.locator('#wpane [data-lay="one"]').click();
  await ready(fr);
  expect(await faults(fr, { 'ט': want['ט'] ?? 0 })).toEqual([]);
});

test('a text is dragged to another place, has its name over it, columns and a font of its own, and the usual comes back', async ({ page, request }) => {
  const { fr, id } = await open(page, request);
  const want = { ...count };
  await fr.locator('#wpane [data-lay="gemara"]').click();
  await ready(fr);
  const at = (sid: string) => fr.locator(`#wpane .wzone [data-chip="${sid}"], #wpane .wtray [data-chip="${sid}"]`).evaluate((e) => e.closest<HTMLElement>('[data-at]')?.dataset['at'] ?? '');
  expect([await at('c1'), await at('c2')].sort()).toEqual(['in', 'out']);
  await fr.locator('#wpane [data-chip="c2"]').dragTo(fr.locator('#wpane [data-at="foot"]').first());
  await ready(fr);
  expect(await at('c2')).toBe('foot');
  expect(await faults(fr, want)).toEqual([]);
  // the text that was dragged is the one that is set: two columns, its name over it on every page, its own size
  await fr.locator('#wpane [data-p="t:cols"]').selectOption('2');
  await fr.locator('#wpane [data-p="t:name"]').selectOption('page');
  await fr.locator('#wpane [data-p="t:size"]').fill('8');
  await fr.locator('#wpane [data-p="t:size"]').blur();
  await ready(fr);
  await expect(fr.locator('#wpgPages .wpg-an', { hasText: 'פירוש שני' }).first()).toBeVisible();
  await expect(fr.locator('#wpgPages .wpg-tx.cn').first()).toBeVisible();
  expect(await faults(fr, want)).toEqual([]);
  await saved(request, id, '"at":"foot"');
  // out of the page altogether: the book keeps it, the pages do not show it
  await fr.locator('#wpane [data-p="t:at"]').selectOption('none');
  await ready(fr);
  expect(await faults(fr, { 'ט': want['ט'] ?? 0, 'ר': want['ר'] ?? 0, 'ת': 0 })).toEqual([]);
  await fr.locator('#wpane [data-layreset]').click();
  await ready(fr);
  expect([await at('c1'), await at('c2')].sort()).toEqual(['in', 'out']);
  expect(await faults(fr, want)).toEqual([]);
});

test('the head of the pages: a ready arrangement, a field of the user\'s own, a short name of a chapter, and a chapter with a layout of its own', async ({ page, request }) => {
  const { fr, id } = await open(page, request);
  const want = { ...count };
  await fr.locator('#wpane [data-sec="lay"] > summary').click();
  await fr.locator('#wpane [data-sec="where"] > summary').click();
  await fr.locator('#wpane [data-sec="head"] > summary').click();
  await fr.locator('#wpane [data-ready="classic"]').click();
  await ready(fr);
  const heads = () => fr.locator('#wpgPages .wpg-page').evaluateAll((l) => l.map((e) => e.querySelector('.wpg-head')?.textContent ?? ''));
  const first = await heads();
  // the page that opens the chapter has no head; the ones after it say which chapter it is
  expect(first[0]).not.toContain('פרק');
  expect(first[1]).toContain('פרק ראשון');
  expect(first.at(-1)).toContain('פרק שני');
  await fr.locator('#wpane [data-hw="foot:0"]').click();
  await fr.locator('.wmenu button, .wpop button', { hasText: 'מילים' }).first().click();
  await fr.locator('#wpane [data-p="ht:foot:0"]').fill('מהדורה לבדיקה');
  await fr.locator('#wpane [data-p="ht:foot:0"]').blur();
  await ready(fr);
  await expect(fr.locator('#wpgPages .wpg-foot').nth(1)).toContainText('מהדורה לבדיקה');
  // a chapter's short name for the head, and a layout of its own
  await fr.locator('#wpane [data-sec="chaps"] > summary').click();
  const short = fr.locator('#wpane [data-p^="short:"]').nth(1);
  await short.fill('השני');
  await short.blur();
  await expect.poll(async () => (await heads()).at(-1)).toContain('השני');
  await ready(fr);
  await fr.locator('#wpane [data-p^="part:"]').nth(1).selectOption('gemara');
  await ready(fr);
  expect(await faults(fr, want)).toEqual([]);
  const shaped = await fr.locator('#wpgPages .wpg-page').evaluateAll((l) => l.map((e) => !!e.querySelector('.wpg-shape')));
  expect(shaped[0]).toBe(false);
  expect(shaped.at(-1)).toBe(true);
  await saved(request, id, '"gemara"');
});

test('a long book is seen as its pages are made, whole at the end, and a change leaves the place that is looked at', async ({ page, request }) => {
  const { fr } = await open(page, request, 24);
  const want = { ...count };
  // how many pages were on the screen at each change of them
  await fr.locator('#wpgPages').evaluate((box) => {
    const seen: number[] = [];
    new MutationObserver(() => { seen.push(box.querySelectorAll('.wpg-page').length); box.dataset['seen'] = seen.join(' '); }).observe(box, { childList: true });
  });
  await fr.locator('#wpane [data-lay="knee"]').click();
  await ready(fr);
  const all = await fr.locator('#wpgPages .wpg-page').count();
  const seen = ((await fr.locator('#wpgPages').getAttribute('data-seen')) ?? '').split(' ').map(Number);
  expect(seen.at(-1)).toBe(all);
  expect(seen.length).toBeGreaterThan(1);
  expect(seen[0] ?? all).toBeLessThan(all);
  expect(await faults(fr, want)).toEqual([]);
  // far inside it another layout is chosen: the window stays there
  const top = await fr.locator('#wpgView').evaluate((v) => (v.scrollTop = v.scrollHeight / 2));
  await fr.locator('#wpane [data-lay="sides"]').click();
  await ready(fr);
  expect(await fr.locator('#wpgView').evaluate((v) => v.scrollTop)).toBeGreaterThan(top * 0.8);
  expect(await faults(fr, want)).toEqual([]);
});

// his remark, Jan 1 2027: in the small drawings the texts stuck to one another, and one could not see what a layout is
test('in the small drawing of every layout a clear space stands between one text and another', async ({ page, request }) => {
  const { fr } = await open(page, request);
  const near = (id: string) =>
    fr.locator(`[data-lay="${id}"] svg`).evaluate((svg) => {
      const scale = svg.getBoundingClientRect().width / (svg as SVGSVGElement).viewBox.baseVal.width;
      const all = [...svg.querySelectorAll('path')].map((e) => ({ c: e.getAttribute('class') ?? '', b: e.getBBox() }));
      let least = 99;
      for (const a of all) for (const z of all) if (a.c !== z.c) least = Math.min(least, scale * Math.max(a.b.x - z.b.x - z.b.width, z.b.x - a.b.x - a.b.width, a.b.y - z.b.y - z.b.height, z.b.y - a.b.y - a.b.height));
      return least;
    });
  const ids = await fr.locator('.wlays [data-lay]').evaluateAll((l) => l.map((b) => b.getAttribute('data-lay') ?? ''));
  expect(ids).toHaveLength(7);
  for (const id of ids) expect(await near(id), id).toBeGreaterThanOrEqual(4);
  await fr.locator('[data-lay="mikraot"]').click();
  await ready(fr);
  await fr.locator('[data-p="l:spread"]').check();
  await expect(fr.locator('[data-lay="mikraot"] svg.two')).toBeVisible();
  expect(await near('mikraot')).toBeGreaterThanOrEqual(4);
});

// his request, Jan 1 2027: the lines between the texts, one text with its line and another without it
test('each text has the line over it or not, by itself, also where two stand side by side', async ({ page, request }) => {
  const { fr, id } = await open(page, request);
  const tick = (sid: string) => fr.locator(`.wplines [data-p="ln:${sid}"]`);
  /** the lines drawn on all the pages: over a text of its own (by the text), and over the halves of a pair */
  const drawn = () =>
    fr.locator('#wpgPages').evaluate((box) => {
      const has = (e: Element) => getComputedStyle(e, '::before').content !== 'none' && getComputedStyle(e, '::before').display !== 'none' && parseFloat(getComputedStyle(e, '::before').borderTopWidth) > 0;
      const own: Record<string, string> = {};
      for (const a of box.querySelectorAll<HTMLElement>('.wpg-area')) own[a.dataset['sid'] ?? ''] = (own[a.dataset['sid'] ?? ''] ?? '') + (has(a) ? '1' : '0');
      const halves = [...box.querySelectorAll('.wpg-l2')].map((l) => [...l.children].map((i) => (has(i) ? '1' : '0')).join(''));
      const whole = [...box.querySelectorAll('.wpg-part:has(>.wpg-shape)')].filter(has).length;
      return { own, halves: [...new Set(halves)], whole, between: box.querySelectorAll('.wpg-fl.vr').length };
    });
  await fr.locator('[data-lay="notes"]').click();
  await ready(fr);
  await expect(tick('c1')).toBeChecked();
  expect(Object.values((await drawn()).own).join('')).not.toContain('0');
  await tick('c1').uncheck();
  await ready(fr);
  const one = (await drawn()).own;
  expect(one['c1']).toMatch(/^0+$/);
  expect(one['c2']).toMatch(/^1+$/);
  expect(one['n1']).toMatch(/^1+$/);

  // two side by side: one line over both; with one of them without it, only over the other's half, and none between them
  await fr.locator('[data-lay="knee"]').click();
  await ready(fr);
  const both = await drawn();
  expect(both.whole).toBeGreaterThan(0);
  expect(both.between).toBeGreaterThan(0);
  expect(both.halves).toEqual([]);
  await tick('c2').uncheck();
  await ready(fr);
  const half = await drawn();
  expect(half.halves.sort()).toEqual(['01', '10']);
  expect(half.between).toBe(0);
  await tick('c1').uncheck();
  await ready(fr);
  const none = await drawn();
  expect([none.whole, none.between, none.halves]).toEqual([0, 0, []]);
  await saved(request, id, '"line":"none"');
  // and where nothing parts the texts, no tick is offered that does nothing
  await fr.locator('[data-lay="gemara"]').click();
  await ready(fr);
  await expect(tick('n1')).toBeVisible();
  await expect(tick('c1')).toHaveCount(0);
});
