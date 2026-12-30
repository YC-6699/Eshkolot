// צ'אט עם AI (the engine's ai/chat, reader/src/97-ai-chat.ts): the tab AI beside the kinds of search leads, with
// no key, to its place in the settings; a question is answered from the library, its source opens in the book, a quotation that was not read is
// told, a conversation is kept and deleted. The service is a pretend one here: nothing is ever sent out.
import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lib: { base: string } = JSON.parse(process.env.OK_E2E ?? '');
const READER = '/index.html?desk=1';
type Part = Record<string, unknown>;

/** The pretend service: a key that begins with "good" is right; each question takes the next answer (null = silence). */
async function service(port: number, answers: (Part[] | null)[]): Promise<{ server: Server; asked: string[] }> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += String(d); });
    req.on('end', () => {
      if (!String(req.headers['x-goog-api-key']).startsWith('good')) { res.writeHead(400).end(JSON.stringify({ error: { code: 400, message: 'API key not valid', details: [{ reason: 'API_KEY_INVALID' }] } })); return; }
      if (req.method === 'GET') { res.end(JSON.stringify({ models: ['gemini-9-pro', 'gemini-9-flash'].map(id => ({ name: 'models/' + id, displayName: id, supportedGenerationMethods: ['generateContent'] })) })); return; }
      asked.push(body);
      const parts = answers.shift(); if (!parts) return;
      res.end(parts.map((p, i) => `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [p] }, ...(i === parts.length - 1 ? { finishReason: 'STOP' } : {}) }] })}\r\n\r\n`).join(''));
    });
  });
  await new Promise<void>(done => server.listen(port, '127.0.0.1', done));
  return { server, asked };
}
async function openLibrary(page: Page): Promise<void> {
  const dir = join(lib.base, 'שיחה');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'הלכות.txt'), '<h1>הלכות</h1>\n<h2>סימן א</h2>\nמצות נר חנוכה נר איש וביתו.\n');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.length >= 1);
  await page.waitForFunction(() => { const st = FAST.st as unknown as { ready?: boolean } | null; return !!st && !!st.ready; }, null, { timeout: 60_000 });
}

test('the tab AI: with no key the way to one, an answer from the library, its warning, a stop, and the conversations kept', async ({ page, request, baseURL }) => {
  const call = (name: string, args: Part): Part => ({ functionCall: { name, args } });
  const { server, asked } = await service(Number(new URL(baseURL ?? '').port) + 1, [
    [call('eshkolot_find_book', { name: 'הלכות' }), call('eshkolot_search', { query: 'נר חנוכה' })],
    [{ text: '<tit' }, { text: 'le>הדלקת נר חנוכה</title>\n\n## התשובה\nכתוב "מצות נר חנוכה נר איש וביתו".\n' }, { text: '- **ראשון** <img src=x onerror=alert(1)>\n- "לשון שלא נכתבה בשום ספר" [אתר](https://example.com)' }],
    null,
  ]);
  try {
    await request.post('/api/chat_key', { data: { key: '', agreed: false } });
    await openLibrary(page);
    await page.goto(READER + '#search=1');
    await expect(page.locator('.spmodes [data-smode=basic]')).toBeVisible();
    // with no key the tab is there, and leads to the settings, where it is told how to get one
    await page.locator('[data-ai]').click();
    const body = page.locator('#okSet .setbody');
    await expect(body.locator('#aiKeyIn')).toBeInViewport();
    await expect(body.getByText('Create API key')).toBeInViewport();
    await expect(body.getByRole('button', { name: 'פתיחת האתר' })).toBeInViewport();
    // left with no key: the search as it was
    await page.evaluate('setClose()');
    await expect(page.locator('#sBasic')).toBeVisible();
    await expect(page.locator('.spmodes .on')).toHaveText('בסיסי');
    await page.locator('[data-ai]').click();

    // a wrong key is refused and not kept
    await body.locator('#aiKeyIn').fill('wrong-key-000');
    await body.locator('[data-aikey=on]').click();
    // the service's terms first: with no tick there is no going on, and Enter does not pass it either
    const dlg = page.locator('.okdlg');
    await expect(dlg.locator('.okdlg-ok')).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(dlg).toBeVisible();
    await dlg.locator('.okdlg-no').click();
    expect(await (await request.post('/api/chat_status', { data: {} })).text()).toContain('"key":false');
    await body.locator('[data-aikey=on]').click();
    await dlg.locator('.okdlg-tick input').check();
    await dlg.locator('.okdlg-ok').click();
    await expect(page.locator('#toast')).toContainText('המפתח אינו תקף');
    await body.locator('#aiKeyIn').fill('good-key-000');
    await body.locator('[data-aikey=on]').click();
    await dlg.locator('.okdlg-tick input').check();
    await dlg.locator('.okdlg-ok').click();
    await expect(body).toContainText('המפתח שמור');
    await expect(body.locator('select[aria-label="מודל"]')).toHaveValue('gemini-9-flash');
    // a model that only a paying key may use is marked, and told of before it is chosen
    const model = body.locator('select[aria-label="מודל"]');
    await expect(model.locator('option[value="gemini-9-pro"]')).toHaveText('gemini-9-pro (בתשלום)');
    await expect(model.locator('option[value="gemini-9-flash"]')).toHaveText('gemini-9-flash');
    await model.selectOption('gemini-9-pro');
    await expect(dlg).toContainText('מודל בתשלום');
    await dlg.locator('.okdlg-no').click();
    await expect(model).toHaveValue('gemini-9-flash');
    await model.selectOption('gemini-9-pro');
    await dlg.locator('.okdlg-ok').click();
    await expect.poll(async () => (await request.post('/api/chat_status', { data: {} })).text()).toContain('"model":"gemini-9-pro"');
    await expect(model).toHaveValue('gemini-9-pro');
    // the way back asks nothing
    await model.selectOption('gemini-9-flash');
    await expect(dlg).toHaveCount(0);
    await expect.poll(async () => (await request.post('/api/chat_status', { data: {} })).text()).toContain('"model":"gemini-9-flash"');
    // the user's own books are read until he turns it off
    const own = body.getByRole('switch', { name: 'גם מהספרים הפרטיים שלי' });
    await expect(own).toBeChecked();
    await own.click();
    await expect(own).not.toBeChecked();
    await own.click();
    await expect(own).toBeChecked();
    // a second click before the engine answered the first turns over what is shown, and the last choice is the one kept
    await page.route('**/api/chat_own', async r => { await new Promise(done => setTimeout(done, 700)); await r.continue(); });
    const kept = async (): Promise<string> => (await request.post('/api/chat_status', { data: {} })).text();
    await own.click();
    await expect(own).not.toBeChecked();
    await own.click();
    await expect(own).toBeChecked();
    await own.click();
    await expect(own).not.toBeChecked();
    await expect.poll(kept).toContain('"own":false');
    await own.click();
    await expect.poll(kept).toContain('"own":true');
    await expect(own).toBeChecked();
    await page.unroute('**/api/chat_own');
    // the window never gets the key back
    expect(await (await request.post('/api/chat_status', { data: {} })).text()).not.toContain('good-key');
    await page.evaluate('setClose()');

    // the tab: the form's other rows and the results give their place to the conversation
    await expect(page.locator('#aiQ')).toBeVisible();
    await expect(page.locator('#sBasic')).toBeHidden();
    await expect(page.locator('.spmodes .on')).toHaveText('AI');
    await page.locator('#aiQ').fill('מה דין נר חנוכה?');
    await page.locator('#aiQ').press('Enter');
    await expect(page.locator('.aia h4')).toHaveText('התשובה', { timeout: 20_000 });
    await expect(page.locator('.aia li b')).toHaveText('ראשון');
    // the conversation is called by the title the model gave, not by the question; the title is no part of the answer
    await expect(page.locator('.aihead .grow')).toHaveText('הדלקת נר חנוכה');
    await expect(page.locator('.aia')).not.toContainText('title');
    // the answer's text is never HTML, and a link that is not of the library is only its words
    await expect(page.locator('.aia img, .aia a')).toHaveCount(0);
    expect(asked[1]).toContain('נר איש וביתו');
    await expect(page.locator('.aibad')).toContainText('לשון שלא נכתבה בשום ספר');
    await expect(page.locator('.aibad')).not.toContainText('מצות נר');
    await page.locator('.aisteps summary').click();
    await expect(page.locator('.aisteps')).toContainText('חיפוש: נר חנוכה');

    // the service is silent: stopped at once
    await page.locator('#aiQ').fill('ועוד');
    await page.locator('#aiGo').click();
    await expect(page.locator('.aiwait')).toContainText('חושב');
    await page.locator('#aiGo').click();
    await expect(page.locator('.aierr')).toContainText('נעצר');

    // a new conversation, and back to the one kept; then it is deleted
    await page.locator('#aiNew').click();
    await expect(page.locator('.aiq')).toHaveCount(0);
    await page.locator('#aiOld').click();
    await expect(page.locator('.aiold span').first()).toHaveText('הדלקת נר חנוכה');
    await page.locator('.aiold span').first().click();
    await expect(page.locator('.aiq')).toHaveCount(2);
    await page.locator('#aiOld').click();
    await page.locator('.aiold [data-del]').first().click();
    await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
    await expect(page.locator('.aiq')).toHaveCount(0);

    // back to the search: its form as it was; the key taken out, the tab leads to the settings again
    await page.locator('[data-smode=basic]').click();
    await expect(page.locator('#sBasic')).toBeVisible();
    await expect(page.locator('#aiPane')).toHaveCount(0);
    await page.evaluate('openSettings(["search", "ai"])');
    await body.locator('[data-aikey=off]').click();
    await expect(body.locator('#aiKeyIn')).toBeVisible();
    await page.evaluate('setClose()');
    await page.locator('[data-ai]').click();
    await expect(body.locator('#aiKeyIn')).toBeInViewport();
  } finally { server.closeAllConnections(); server.close(); }
});

test('the conversation in a tab of its own: opened from the panel, begun and gone on there, beside its source, and back', async ({ page, request, baseURL }) => {
  const long = (w: string): Part[] => [{ text: Array.from({ length: 90 }, (_, i) => `${w} שורה ${i}`).join('\n\n') }];
  const { server } = await service(Number(new URL(baseURL ?? '').port) + 1, [long('תשובה ראשונה'), long('תשובה שנייה'), long('תשובה שלישית')]);
  const aiPlace = (): Promise<string> => page.evaluate(() => String(parseHash()['aichat'] ?? ''));
  const top = (): Promise<number> => page.locator('#aiMsgs').evaluate(e => e.scrollTop);
  try {
    await request.post('/api/chat_key', { data: { key: 'good-key-000', agreed: true } });
    await openLibrary(page);
    await page.goto(READER + '#search=1');
    await page.locator('[data-ai]').click();
    // what was written in the panel goes along to the tab, and the panel gives its room
    await page.locator('#aiQ').fill('שאלה ראשונה');
    await page.locator('#aiMove').click();
    await expect(page.locator('.aitab #aiQ')).toHaveValue('שאלה ראשונה');
    await expect(page.locator('#srchPane')).toBeHidden();
    await expect(page.locator('#tabs .tab.cur')).toContainText("צ'אט עם AI");
    // begun there: the tab takes the conversation's number and name
    await page.locator('#aiQ').press('Enter');
    await expect(page.locator('.aia')).toContainText('שורה 89', { timeout: 20_000 });
    const first = await aiPlace();
    expect(first).toMatch(/^\d+$/);
    await expect(page.locator('#tabs .tab.cur')).toContainText('שאלה ראשונה');
    await expect(page.locator('#aiRows .aiold.on span')).toHaveText('שאלה ראשונה');
    // and gone on there
    await page.locator('#aiQ').fill('שאלה שנייה');
    await page.locator('#aiQ').press('Enter');
    await expect(page.locator('.aia')).toHaveCount(2, { timeout: 20_000 });
    expect(await aiPlace()).toBe(first);

    // another tab and back: the words stay where they were scrolled to
    await page.locator('#aiMsgs').evaluate(e => { e.scrollTop = 700; });
    await expect.poll(top).toBe(700);
    await page.locator('#tabAdd').click();
    await expect(page.locator('.aitab')).toHaveCount(0);
    // the panel shows the same conversation beside what is open
    await page.locator('#tbSearch').click();
    await expect(page.locator('#srchPane .aiq')).toHaveCount(2);
    await page.locator('#tabs .tab', { hasText: 'שאלה ראשונה' }).click();
    await expect(page.locator('.aitab .aiq')).toHaveCount(2);
    expect(await top()).toBe(700);
    await expect(page.locator('#srchPane .aiaway')).toBeVisible();
    await expect(page.locator('#aiPane')).toHaveCount(1);

    // a source, opened as an answer's link opens it (linkOpen), has the conversation beside it
    await page.evaluate(() => openInNewTab({ p: need(LIB.files.find(f => f.name.startsWith('הלכות')), 'the book').path }));
    await expect(page.locator('#view')).toContainText('מצות נר חנוכה');
    await expect(page.locator('#srchPane .aiq')).toHaveCount(2);
    await page.locator('#tabs .tab', { hasText: 'שאלה ראשונה' }).click();
    await expect(page.locator('.aitab .aiq')).toHaveCount(2);

    // a new conversation, and back to the first by the list
    await page.locator('#aiNew2').click();
    await expect(page.locator('.aitab .aiq')).toHaveCount(0);
    await page.locator('#aiQ').fill('עניין אחר');
    await page.locator('#aiQ').press('Enter');
    await expect(page.locator('.aia')).toHaveCount(1, { timeout: 20_000 });
    await page.locator('#aiRows .aiold span', { hasText: 'שאלה ראשונה' }).click();
    await expect(page.locator('.aitab .aiq')).toHaveCount(2);
    expect(await aiPlace()).toBe(first);

    // the program opened again: the tab shows its conversation
    await page.reload();
    await expect(page.locator('.aitab .aiq')).toHaveCount(2, { timeout: 20_000 });

    // back to the panel: the tab is closed
    const n = await page.locator('#tabs .tab[data-t]').count();
    await page.locator('.aitab #aiMove').click();
    await expect(page.locator('#srchPane .aiq')).toHaveCount(2);
    await expect(page.locator('.aitab')).toHaveCount(0);
    await expect(page.locator('#tabs .tab[data-t]')).toHaveCount(n - 1);

    // with the key taken out a tab of the conversation says what is lacking
    await page.locator('#srchPane #aiMove').click();
    await expect(page.locator('.aitab .aiq')).toHaveCount(2);
    await request.post('/api/chat_key', { data: { key: '', agreed: false } });
    await page.reload();
    await expect(page.locator('.aitab')).toContainText('צריך מפתח אישי', { timeout: 20_000 });
    await page.locator('#aiGoSet').click();
    await expect(page.locator('#okSet #aiKeyIn')).toBeInViewport();
  } finally { server.closeAllConnections(); server.close(); }
});

test('a link of an answer opens its place, and only links of the program are links', async ({ page }) => {
  await page.goto(READER);
  const html = await page.evaluate(() => aiHtml('ראו [ברכות ב](eshkolot://open?p=x&w=%D7%90&l=3), [רע](javascript:alert(1)) ו[**מודגש**](eshkolot://open?p=x&w=b).\n> ציטוט\n1. א\n2. ב'));
  expect(html).toContain('data-u="eshkolot://open?p=x&amp;w=%D7%90&amp;l=3"');
  expect(html).not.toContain('javascript');
  expect(html).toContain('<b>מודגש</b></a>');
  expect(html).toContain('<blockquote>ציטוט</blockquote><ol><li>א</li><li>ב</li></ol>');
});
