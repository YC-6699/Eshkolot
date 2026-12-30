// The screenshots of the user guide (reader/guide/guide.html), taken from the program itself.
//
//   node scripts/guide-shots.mjs <work folder> <library file | --download> [<folder of the user's own files>] [--only name,name]
//
// Needs: `cd ui && npm run build` (ui/dist) and `cargo build --release -p devserver`.
// The work folder keeps the program's data and the browser's profile between runs, so the library is
// imported (a library file) or downloaded (--download: every open library of app.json → packsIndex, with their ready
// search indexes; ~3 GB) only the first time. The folder should hold a PDF (the PDF viewer's pictures).
// --attach <address>: the pictures are taken in a program that is open already (a devserver on 8791 and a Chromium started
// with --remote-debugging-port); all but the welcome screen. `--only live` writes reader/guide/live.json: the chapters the
// guide takes from the program itself (settings, shortcuts), which guide-pdf.mjs needs.
// The tool הכי גרסינן downloads its data the first time it opens. The pictures go to ui/public/guide/*.webp.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(repo, 'ui', 'package.json'))('playwright');
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const attach = opt('--attach'); // the debugging address of a browser that already shows the program: only the pictures are taken
const only = (opt('--only') || '').split(',').filter(Boolean);
const dl = args.indexOf('--download'); if (dl >= 0) args.splice(dl, 1, '');
const [work, pack, folder] = args.map(a => a && resolve(a));
if (!attach && (!work || (dl < 0 && !pack))) { console.error('usage: node scripts/guide-shots.mjs <work folder> <library file | --download> [<folder>] [--only a,b]'); process.exit(1); }
const out = join(repo, 'ui', 'public', 'guide');
mkdirSync(out, { recursive: true });
const PORT = Number(process.env.OK_GUIDE_PORT || 8791), BASE = `http://127.0.0.1:${PORT}`;
const W = 1280, H = 800, SCALE = 1.5;

/* ---------- the program: the development server over the work folder ---------- */
function server(data) {
  mkdirSync(data, { recursive: true });
  rmSync(join(data, 'running.marker'), { force: true }); // the last run's server was stopped, not closed: no notice about it
  const exe = join(repo, 'target', 'release', process.platform === 'win32' ? 'devserver.exe' : 'devserver');
  if (!existsSync(exe)) { console.error('build it first: cargo build --release -p devserver'); process.exit(1); }
  const p = spawn(exe, [data, join(repo, 'ui', 'dist'), String(PORT)], { stdio: 'ignore' });
  return p;
}
async function until(f, ms = 600000) { const t0 = Date.now(); for (;;) { try { if (await f()) return; } catch(e) {} if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 500)); } }

async function browser(profile) {
  const ctx = await chromium.launchPersistentContext(profile, { viewport: { width: W, height: H }, deviceScaleFactor: SCALE, locale: 'he-IL' });
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('pageerror', e => console.log('page error:', e.message));
  return { ctx, page };
}
const ready = page => page.waitForFunction(() => typeof LIB !== 'undefined' && LIB.ready && LIB.files.length > 0, null, { timeout: 900000 });

/* ---------- a picture: the whole window or a part of it, as WebP ---------- */
let cdp = null;
async function snap(page, name, { clip, marks, wait = 700 } = {}) {
  if (only.length && !only.includes(name)) return;
  await page.waitForTimeout(wait);
  if (marks) await mark(page, marks);
  // Page.captureScreenshot directly: Playwright's own screenshot waits for fonts the page never uses
  const r = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...(clip || { x: 0, y: 0, width: W, height: H }), scale: attach ? SCALE : 1 } });
  if (marks) await page.evaluate(() => document.querySelectorAll('.gshot-mark').forEach(x => x.remove()));
  // to WebP, by the browser itself (no other tool needed)
  const webp = await page.evaluate(async png => {
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/webp', 0.86).split(',')[1];
  }, r.data);
  writeFileSync(join(out, name + '.webp'), Buffer.from(webp, 'base64'));
  console.log('  ' + name);
}
// numbered marks beside parts of the window: [[selector, number, 'right'|'left'|'below'|'center']]
async function mark(page, marks) {
  await page.evaluate(marks => {
    for (const [sel, n, where] of marks) {
      const el = document.querySelector(sel); if (!el) { console.warn('no ' + sel); continue; }
      const b = el.getBoundingClientRect(), m = document.createElement('div');
      m.className = 'gshot-mark'; m.textContent = n;
      const x = where === 'left' ? b.left - 12 : where === 'right' ? b.right - 12 : b.left + b.width / 2 - 12;
      const y = where === 'below' ? b.bottom - 6 : where === 'center' ? b.top + b.height / 2 - 12 : b.top + b.height / 2 - 12;
      Object.assign(m.style, { position: 'fixed', left: Math.max(2, Math.min(innerWidth - 26, x)) + 'px', top: Math.max(2, Math.min(innerHeight - 26, y)) + 'px', width: '24px', height: '24px', borderRadius: '50%', background: '#c0392b', color: '#fff', font: 'bold 14px/24px "Noto Sans Hebrew",sans-serif', textAlign: 'center', zIndex: 99999, boxShadow: '0 0 0 2px #fff, 0 1px 4px rgba(0,0,0,.4)', pointerEvents: 'none' });
      document.body.appendChild(m);
    }
  }, marks);
}
const box = (page, sel, pad = 0) => page.evaluate(([sel, pad]) => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: Math.max(0, b.left - pad), y: Math.max(0, b.top - pad), width: Math.min(innerWidth, b.width + 2 * pad), height: Math.min(innerHeight, b.height + 2 * pad) }; }, [sel, pad]);
const top = (b, h) => ({ ...b, height: Math.min(b.height, h) });
const union = (...bs) => { const x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y)); return { x, y, width: Math.max(...bs.map(b => b.x + b.width)) - x, height: Math.max(...bs.map(b => b.y + b.height)) - y }; };

/* ---------- the welcome screen: a new data folder and profile, nothing added ---------- */
async function welcome() {
  if (only.length && !only.includes('welcome')) return;
  const tmp = join(work, 'welcome'); rmSync(tmp, { recursive: true, force: true });
  const srv = server(join(tmp, 'data'));
  try {
    await until(async () => (await fetch(BASE + '/index.html')).ok);
    const { ctx, page } = await browser(join(tmp, 'profile'));
    cdp = await ctx.newCDPSession(page);
    // the test server offers no libraries by itself: show the real list of open libraries (app.json → packsIndex)
    const app = JSON.parse(readFileSync(join(repo, 'app.json'), 'utf8'));
    if (app.packsIndex) await page.addInitScript(u => localStorage.setItem('ok-desk-packsIndex', JSON.stringify(u)), app.packsIndex);
    await page.goto(BASE + '/index.html?desk=1');
    await page.waitForSelector('#welcome h1');
    if (app.packsIndex) await page.waitForSelector('#pkOffer', { timeout: 20000 }).catch(() => console.log('no libraries offered'));
    await page.evaluate(() => { S.side = null; save(); frameApply(); });
    await page.waitForFunction(() => { const r = document.querySelector('#welcome').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 40; }, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(800);
    await snap(page, 'welcome', { clip: await box(page, '#welcome', 24) });
    await ctx.close();
  } finally { srv.kill(); rmSync(tmp, { recursive: true, force: true }); }
}

/* ---------- everything else, over a library ---------- */
async function main() {
  await welcome();
  if (only.length === 1 && only[0] === 'welcome') return;
  const data = join(work, 'data'), profile = join(work, 'profile');
  const fresh = !existsSync(join(data, 'packs'));
  const srv = server(data);
  try {
    await until(async () => (await fetch(BASE + '/index.html')).ok);
    const { ctx, page } = await browser(profile);
    cdp = await ctx.newCDPSession(page);
    page.on('dialog', d => d.accept());
    if (fresh) {
      // the file chooser is a prompt for a path in a browser
      const answers = [pack, folder].filter(Boolean);
      page.removeAllListeners('dialog'); page.on('dialog', d => d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept());
      const app = JSON.parse(readFileSync(join(repo, 'app.json'), 'utf8'));
      if (dl >= 0) await page.addInitScript(u => localStorage.setItem('ok-desk-packsIndex', JSON.stringify(u)), app.packsIndex);
      await page.goto(BASE + '/search.html');
      await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
      await page.goto(BASE + '/index.html?desk=1');
      await page.waitForSelector('#welcome h1');
      let want = 1;
      if (dl >= 0) {
        // every library offered, one after the other (a notice card may ask to confirm)
        await page.waitForSelector('[data-pkget]', { timeout: 60000 });
        const ids = await page.evaluate(() => [...document.querySelectorAll('[data-pkget]')].map(b => b.dataset.pkget));
        for (const id of ids) {
          await page.locator(`[data-pkget="${id}"]`).click(); await page.waitForTimeout(1500);
          const ok = page.locator('.okdlg .okdlg-ok').first();
          if (await ok.count()) { await ok.click().catch(() => {}); await page.waitForTimeout(800); }
        }
        want = ids.length;
      } else await page.locator('#pkAddFile').click();
      await page.waitForFunction(n => document.querySelectorAll('#pkHave .lbitem').length >= n, want, { timeout: 7200000, polling: 5000 });
      if (folder) { await page.locator('#fxAdd').click(); await page.waitForTimeout(1000); }
      await page.locator('#fxGo').click();
      await ready(page);
      console.log('library in place; waiting for the search index');
      page.removeAllListeners('dialog'); page.on('dialog', d => d.accept());
    }
    await page.goto(BASE + '/index.html?desk=1');
    await ready(page);
    // a search index for the whole library takes a while the first time
    await until(() => page.evaluate(async () => { const st = await DESK.call('corpus_status', {}); return st && st.ready === true; }), 1800000).catch(() => console.log('index not finished; going on'));
    await shots(page);
    await ctx.close();
  } finally { srv.kill(); }
}

/* ---------- the pictures ---------- */
// what the pictures of the user's own things show (his books, a notebook, a book he writes, hours of work): made anew for
// the pictures, from texts of the library itself
async function sample(page) {
  return page.evaluate(async () => {
    const call = (c, a) => DESK.call(c, a);
    for (const d of await call('mine_docs', {})) await call('mine_doc_del', { id: d.id });
    for (const m of await call('mine_marks_all', {})) await call('mine_mark_del', { id: m.id });
    const plain = h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent.replace(/[֑-ׇ]/g, '').replace(/\s+/g, ' ').trim(); };
    const by = t => LIB.files.find(f => f.title === t && !/\(\d+\)/.test(f.path)), text = async t => { return String(await getBookText(by(t))).split('\n'); };
    // a book: the first mishnayot, and under them the Bartenura as numbered notes
    const mishna = (await text('משנה ברכות')).slice(2, 9).map(plain).filter(Boolean), bart = (await text('ברטנורא על משנה ברכות')).slice(4, 14).map(plain).filter(x => x.length > 40);
    const p = kids => ({ type: 'paragraph', attrs: { align: '', style: '', indent: 0 }, content: kids }), t = s => ({ type: 'text', text: s });
    const main = [{ type: 'heading', attrs: { level: 1, align: '', style: '', indent: 0, id: 'h1' }, content: [t('פרק א')] }], notes = [];
    let n = 0;
    for (const m of mishna) {
      const parts = m.split(/(?<=\.) /), kids = [];
      parts.forEach((x, i) => { kids.push(t((i ? ' ' : '') + x)); if (i % 3 === 1 && bart[n]) { kids.push({ type: 'fnref', attrs: { aid: 'a' + n, sid: 'n1' } }); notes.push({ type: 'note', attrs: { aid: 'a' + n }, content: [p([t(bart[n].slice(0, 260).replace(/\s\S*$/, '') + '.')])] }); n++; } });
      main.push(p(kids));
    }
    const body = JSON.stringify({ v: 1, styles: {}, doc: { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: main }, { type: 'stream', attrs: { id: 'n1', kind: 'notes', name: 'הערות', mark: 'num', restart: 'chapter', place: 'foot' }, content: notes }] } });
    const book = await call('mine_doc_put', { kind: 'book', title: 'ביאורים במשנה', author: '', body });
    // a notebook
    const nb = await call('mine_doc_put', { kind: 'notebook', title: 'זמני קריאת שמע', body: JSON.stringify({ nb: 1, seq: 0, items: [] }) });
    const put = a => call('mine_nb_put', { nb: nb.id, ...a });
    const ber = by('ברכות').path;
    await put({ kind: 'div', text: 'מקורות' });
    await put({ kind: 'note', text: mishna[0].slice(0, 170).replace(/\s\S*$/, '') + '…', path: by('משנה ברכות').path, i: 2, label: 'משנה ברכות פרק א' });
    await put({ kind: 'link', text: 'ברכות דף ב', path: ber, label: 'ברכות דף ב' });
    await put({ kind: 'link', text: 'משנה תורה, הלכות קריאת שמע', path: by('משנה תורה, הלכות קריאת שמע')?.path || ber, label: 'משנה תורה, הלכות קריאת שמע' });
    await put({ kind: 'div', text: 'להמשך' });
    await put({ kind: 'note', text: 'לסדר את המקורות לפי הסדר: משנה, גמרא, רמב"ם, שולחן ערוך.' });
    await put({ kind: 'task', text: 'לבדוק את הסוגיה בדף ט' });
    await put({ kind: 'task', text: 'להדפיס דף מקורות לשיעור', done: true });
    await put({ kind: 'doc', text: 'ביאורים במשנה', of: book.mt || undefined }).catch(() => {});
    // hours of work and tasks
    if (!(await call('work_jobs', {})).length) {
      const now = Date.now(), off = -new Date().getTimezoneOffset(), job = (name, parent, color, rate) => call('work_job_put', { id: 0, parent, name, details: '', color, rate, fixed: null, unit: '', hidden: false, ord: 0, t: now, kind: 0, rates: [], since: [], cur: '', round: 0, memo: '', vat: 0 });
      const c = await job('הוצאת ספרים', 0, '#2f6f8f', 80), a = await job('עריכת ספר', c, '#2f6f8f', null), b = await job('הגהה', c, '#b2834b', null);
      const day = new Date(); day.setHours(0, 0, 0, 0);
      const rec = (d, h, m, j, note) => call('work_rec_put', { id: 0, job: j, start: +day - d * 864e5 + h * 36e5, end: +day - d * 864e5 + h * 36e5 + m * 6e4, off, brk: 0, paused: null, note, details: '', out: null, kind: 0, task: 0 });
      await rec(0, 9, 95, a, 'פרק ראשון'); await rec(0, 11, 50, b, 'הגהה שנייה');
      const task = (title, o) => call('work_task_put', { id: 0, list: 0, title, note: '', star: false, done: null, myday: '', due: '', rep: '', job: 0, steps: [], ord: 0, t: now, off, est: 0, ms: 0, ...o });
      const iso = wkIso(new Date());
      await task('לשלוח את הפרק להגהה', { myday: iso, star: true }); await task('להכין דף מקורות לשיעור', { myday: iso });
      await call('work_seder_put', { id: 0, name: 'סדר א', from: 9 * 60, to: 13 * 60, days: 31, job: 0, ord: 0, t: now, skip: 0, remind: false });
    }
    return { book: book.id, nb: nb.id };
  });
}
async function shots(page) {
  const $ = s => page.locator(s);
  const W1 = ms => page.waitForTimeout(ms);
  const esc = async () => { await page.keyboard.press('Escape'); await W1(300); };
  const away = () => page.mouse.move(300, 795);
  const side = v => page.evaluate(v => { S.side = v; S.sideView = 'tree'; save(); frameApply(); }, v);
  // every picture by itself: one that fails is told, and the others are still taken
  const failed = []; page.setDefaultTimeout(9000);
  const pic = async (names, f) => {
    if (only.length && !names.some(n => only.includes(n))) return;
    try { await f(); } catch (e) { failed.push(names.join(',') + ': ' + String(e.message).split('\n')[0]); }
    await page.evaluate(() => { try { closePanel(); } catch(e) {} document.querySelectorAll('#poolPop,#deskPop,#toolsPop').forEach(x => x.remove()); toolSheetClose(); setClose(); }).catch(() => {});
    await esc(); await esc(); await away();
  };
  // a clean start: one desk, one tab, the clear theme, the panel pinned and open on the books, no tours
  await page.evaluate(() => {
    S.theme = 'clear'; S.sidePin = true; S.side = 'lib'; S.sideView = 'tree'; S.treeMode = 'cat'; S.sideW = undefined;
    S.desks = [{ id: 'd1', name: 'שולחן א' }, { id: 'd2', name: 'שיעור בברכות' }]; S.deskCur = 'd1'; S.tabs = [{ params: {}, title: 'דף הבית' }]; S.tabIdx = 0;
    S.history = []; S.favs = []; S.bookmarks = []; S.srchHist = []; S.srchSaved = []; S.cmpJobs = []; S.toolsPin = undefined; S.workMoney = false;
    S.tourSeen = { main: true, book: true, pdf: true, write: true }; S.packAuto = false; S.updAuto = false; S.aiOffered = true;
    S.mode = {}; S.mgPos = 'around'; S.srchWhere = 'side'; S.shasKt = true; S.sgPanel = false;
    save(); applySettings();
  });
  await page.goto(BASE + '/index.html?desk=1#'); await page.reload(); await ready(page); await W1(1500);
  const path = t => page.evaluate(t => (LIB.files.find(f => f.title === t && !/\(\d+\)/.test(f.path)) || {}).path, t);
  const gen = await path('בראשית'), ber = await path('ברכות'), mishna = await path('משנה ברכות'), rambam = await path('משנה תורה, הלכות קריאת שמע');
  console.log({ gen, ber, mishna, rambam });
  const own = await sample(page);
  // (the engine is asked for the user's things by the page that is loaded after they were made)
  await page.reload(); await ready(page); await W1(1500);
  const goP = async (p, wait = 2500) => { await page.evaluate(p => go(p), p); await W1(wait); };
  const rows = async (sel, a, b) => page.evaluate(([sel, a, b]) => {
    const v = document.querySelectorAll(sel)[0], w = document.createTreeWalker(v, NodeFilter.SHOW_TEXT); let t, best = null;
    while ((t = w.nextNode())) if (!best && t.nodeValue.trim().length > b) { const k = document.createRange(); k.selectNodeContents(t); const q = k.getBoundingClientRect(); if (q.width > 40 && q.top > 130 && q.bottom < innerHeight - 60) best = t; }
    const rg = document.createRange(); rg.setStart(best, a); rg.setEnd(best, b); const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
    const r = rg.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height };
  }, [sel, a, b]);

  await pic(['home'], async () => { for (const p of [rambam, mishna, ber]) if (p) await goP({ p }, 1500); await goP({}, 2500); await snap(page, 'home'); });
  await pic(['window'], async () => {
    await goP({ p: gen, u: 0, m: 'mg' }, 5000);
    await snap(page, 'window', { marks: [['#tbLib', 1, 'below'], ['#tbSearch', 2, 'below'], ['#tbBase', 3, 'below'], ['#tbDesk', 4, 'below'], ['#tbMine', 5, 'below'], ['#tbTools', 6, 'below'], ['#tabs .tab.cur', 7, 'left'], ['#crumbs2 .crbook', 8, 'below'], ['#navrow .modes5.lab', 9, 'below']] });
  });
  await pic(['mg'], async () => { await side(null); await goP({ p: gen, u: 0, m: 'mg' }, 5000); await snap(page, 'mg'); });
  await pic(['mg-picker'], async () => { await goP({ p: gen, u: 0, m: 'mg' }, 3500); await $('#mg2pick').click(); await W1(1200); await snap(page, 'mg-picker', { clip: top(union(await box(page, '#mg2pick', 6), await box(page, '.mgp', 8)), 620) }); });
  await pic(['reading'], async () => { await side('lib'); await goP({ p: gen, u: 0, m: 'plain' }, 3500); await snap(page, 'reading'); });
  await pic(['look'], async () => { await goP({ p: gen, u: 0, m: 'plain' }, 2000); await $('#bLook5').hover(); await page.waitForSelector('.lookpop'); await W1(500); await snap(page, 'look', { clip: union(await box(page, '#bLook5', 8), await box(page, '.lookpop', 8)) }); });
  await pic(['tab-menu'], async () => { await page.locator('#tabs .tab.cur').click({ button: 'right' }); await W1(600); await snap(page, 'tab-menu', { clip: union(await box(page, '#tabs .tab.cur', 8), await box(page, '#ctx', 10)) }); });
  await pic(['desks'], async () => { await $('#tbDesk').click(); await W1(700); await snap(page, 'desks', { clip: union(await box(page, '#tbDesk', 6), await box(page, '#deskPop', 10)) }); });
  await pic(['library-filter'], async () => { await side('lib'); await $('#libfilter').fill('קריאת שמע'); await W1(1500); await snap(page, 'library-filter', { clip: top(await box(page, '#side'), 520) }); await $('#libfilter').fill(''); await W1(400); });
  await pic(['libx'], async () => { await side(null); await $('#tbLib').dblclick(); await W1(2500); await snap(page, 'libx'); });
  await pic(['base', 'base-bavli'], async () => {
    await goP({ p: gen, u: 0, m: 'plain' }, 1500);
    await $('#tbBase').click(); await W1(1200); await page.locator('#bsp [data-corp=תנ\\"ך], #bsp [data-corp=מקרא]').first().click({ timeout: 1500 }).catch(() => {}); await W1(700);
    await snap(page, 'base', { clip: await box(page, '#bsp', 10) });
    await page.locator('#bsp [data-corp=בבלי]').click(); await W1(1000); await snap(page, 'base-bavli', { clip: await box(page, '#bsp', 10) });
  });
  await pic(['shas'], async () => { await side(null); await page.evaluate(() => { S.sgPanel = true; save(); }); await goP({ p: ber, u: 0, m: 'mg' }, 5000); if (!(await $('#sgPane, .sgpane, #sgPanel').count())) { await $('#bSg5').click(); await W1(1500); } await snap(page, 'shas'); await page.evaluate(() => { S.sgPanel = false; save(); }); });
  await pic(['pdf'], async () => {
    const pdf = await page.evaluate(() => { const f = LIB.files.find(f => /\.pdf$/i.test(f.path)); return f && f.path; });
    if (!pdf) throw new Error('no PDF in the library');
    await page.evaluate(() => { S.side = null; S.pdfv = Object.assign(S.pdfv || {}, { side: 'thumbs', two: true, cover: true, rtl: true, gaps: true }); S.pdfZoom = 'fit'; S.pdfBar = 'bottom'; save(); frameApply(); });
    await goP({ p: pdf }, 5000); await page.locator('#pdfPg').fill('4'); await page.keyboard.press('Enter'); await W1(3000); await snap(page, 'pdf');
  });
  await pic(['print'], async () => { await goP({ p: mishna, u: 0, m: 'plain' }, 2500); await page.evaluate(() => printHere()); await W1(5000); await snap(page, 'print'); });
  const search = async q => { if (!(await page.evaluate(() => S.side === 'search'))) await $('#tbSearch').click(); await W1(900); await page.locator('#srchPane [data-smode=basic]').click(); await W1(300); await page.locator('#srchPane input[type=text], #srchPane input[type=search], #srchPane input:not([type])').first().fill(q); await page.keyboard.press('Enter'); await W1(6000); };
  await pic(['search'], async () => { await goP({ p: ber, u: 0, m: 'plain' }, 2500); await search('נר חנוכה'); await snap(page, 'search'); });
  await pic(['results-tab'], async () => { await page.evaluate(() => { S.srchWhere = 'tab'; SR.where = 'tab'; save(); }); await search('נר חנוכה'); await W1(1500); await snap(page, 'results-tab'); await page.evaluate(() => { SR.where = 'side'; S.srchWhere = 'side'; save(); }); });
  await pic(['adv'], async () => { await page.evaluate(() => { if (typeof advOpen === 'function') advOpen(); }); await W1(1200); const m = page.locator('[data-advk]').filter({ hasText: 'מילים', visible: true }); if (await m.count()) await m.last().click(); await W1(500); await snap(page, 'adv'); });
  await pic(['findbar'], async () => { await side(null); await goP({ p: ber, u: 0, m: 'plain' }, 2500); await page.keyboard.press('Control+f'); await W1(500); await page.keyboard.type('קורין'); await W1(1500); const b = await box(page, '#fbBar', 20); await snap(page, 'findbar', { clip: { x: Math.max(0, b.x - 260), y: b.y, width: Math.min(W - Math.max(0, b.x - 260), b.width + 300), height: 260 } }); });
  await pic(['select-menu'], async () => {
    await side(null); await goP({ p: gen, u: 0, m: 'plain' }, 2500);
    const r = await rows('.plain', 6, 34); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' }); await W1(800);
    await snap(page, 'select-menu', { clip: union(await box(page, '#ctx', 12), { x: r.x - 60, y: r.y - 20, width: r.width + 120, height: r.height + 40 }) });
  });
  await pic(['mine-marks'], async () => {
    await side(null); await goP({ p: mishna, u: 0, m: 'plain' }, 2500);
    await rows('.plain', 10, 40); await page.evaluate(() => umNoteFromSel()); await W1(900); await page.keyboard.type('להשוות לתחילת מסכת ברכות בתוספתא.'); await W1(1200); await snap(page, 'mine-marks');
  });
  await pic(['mine-books'], async () => { await page.evaluate(() => mineOpen('books')); await W1(1500); await snap(page, 'mine-books'); });
  await pic(['notebook'], async () => { await page.evaluate(id => nbOpen(id), own.nb); await W1(1800); await snap(page, 'notebook'); });
  await pic(['write', 'write-pages'], async () => {
    await page.evaluate(id => writeOpen(id, 'ביאורים במשנה'), own.book); const fr = page.frameLocator('iframe.wrFrame >> visible=true'); await fr.locator('.ProseMirror').waitFor(); await W1(1500);
    await fr.locator('.ws-main p').first().click(); await W1(800); await snap(page, 'write');
    await fr.locator('#wrail button').nth(8).click().catch(() => {}); await W1(4000); await snap(page, 'write-pages');
  });
  await pic(['tools'], async () => { await $('#tbTools').click(); await W1(600); await snap(page, 'tools', { clip: union(await box(page, '#tbTools', 6), await box(page, '#toolsPop', 10)) }); });
  await side(null);
  await pic(['compare'], async () => { const a = await path('משנה ברכות'), b = await page.evaluate(() => (LIB.files.find(f => /^משנה ברכות$/.test(f.title) && /\(\d+\)/.test(f.path)) || {}).path); await page.evaluate(([a, b]) => cmptStart({ kind: 'book', path: a, u: 0 }, { kind: 'book', path: b, u: 0 }), [a, b]); await W1(4000); await snap(page, 'compare'); });
  await pic(['garsinan'], async () => { await page.evaluate(() => TOOLS.list.find(t => t.id === 'garsinan').open()); await page.waitForSelector('#gars .grw, #main [class*=grw], #grQ', { timeout: 240000 }).catch(() => {}); await W1(4000); await snap(page, 'garsinan'); });
  await pic(['calc'], async () => { await page.evaluate(() => calcOpen('dates')); await W1(2500); await snap(page, 'calc'); });
  await pic(['yk'], async () => { await page.evaluate(() => TOOLS.list.find(t => t.id === 'yk').open()); await W1(4000); await page.frameLocator('#ykFrame').getByText('ברכות', { exact: true }).first().click({ timeout: 5000 }).catch(() => {}); await W1(4000); await snap(page, 'yk'); });
  await goP({ p: ber, u: 0, m: 'plain' }, 1500);
  await pic(['calendar'], async () => { await page.evaluate(() => calOpen()); await W1(2500); await snap(page, 'calendar'); });
  await pic(['work'], async () => { await page.evaluate(() => workOpen('today')); await W1(2000); await snap(page, 'work'); });
  await pic(['settings'], async () => { await page.evaluate(() => openSettings(['text', 'font'])); await W1(1500); await snap(page, 'settings'); });
  await pic(['settings-cite'], async () => { await page.evaluate(() => openSettings(['copy', 'cite'])); await W1(1500); await snap(page, 'settings-cite'); });
  await pic(['tour'], async () => { await goP({}, 1500); await page.evaluate(() => tourStart('main')); await W1(600); for (let k = 0; k < 8 && (await page.locator('#tourCard h3').textContent()) !== 'ספרי יסוד'; k++) { await page.locator('#tourCard .tournext').click(); await W1(700); } await snap(page, 'tour', { wait: 900 }); await page.evaluate(() => tourEnd()); });
  // the chapters of the settings and the shortcuts, as the program says them now: for the PDF (88-guide-view.ts)
  if (!only.length || only.includes('live')) writeFileSync(join(repo, 'reader', 'guide', 'live.json'), JSON.stringify(await page.evaluate(() => guideLiveAll()), null, 1) + '\n');
  if (failed.length) console.log('NOT TAKEN:\n  ' + failed.join('\n  '));
}
if (attach) {
  const b = await chromium.connectOverCDP(attach), ctx = b.contexts()[0], page = ctx.pages().find(p => p.url().startsWith(BASE)) || ctx.pages()[0];
  page.on('pageerror', e => console.log('page error:', e.message)); cdp = await ctx.newCDPSession(page);
  await shots(page); process.exit(0);
} else main().catch(e => { console.error(e); process.exit(1); });
