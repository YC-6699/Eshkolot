/* =====================================================================
   "מה חדש": what each version of the program brought, in the program itself.
   ONE source, whatsnew/whatsnew.json (see scripts/whatsnew.mjs): the build puts the file of that
   moment into the page (reader/build.mjs, with its pictures beside the page, whatsnew/img), and the
   window asks the repository for the file of now (app.json → whatsnewUrl), so a version that came
   out after this one was built is told too; with no internet the copy inside serves, or the last
   one that was read (localStorage `ok-whatsnew`). The update window (63-update-window.js) shows the
   new version's part (`whatsNewFor`), the whole history is a window of its own (`openWhatsNew`:
   settings ← עזרה, and a link in the update window).
   An item's text holds only **bold** and `code`; everything else is shown as it is written.
   ===================================================================== */
type WnItem = { text: string; img: string };
type WnSection = { title: string; items: WnItem[] };
type WnVersion = { version: string; date: string; title: string; sections: WnSection[] };

const WN_BASE = '@@WHATSNEW_URL@@';
const WN: { list: WnVersion[]; el: HTMLElement | null; asking: Promise<boolean> | null; fresh: boolean } = { list: [], el: null, asking: null, fresh: false };

/** The file's list, as far as it is what it should be: an item or a version of another form is left out. */
function wnParse(v: unknown): WnVersion[] {
  if (!Array.isArray(v)) return [];
  const str = (x: unknown) => typeof x === 'string' ? x : '';
  const out: WnVersion[] = [];
  for (const e of v as unknown[]) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>, version = str(o['version']);
    if (!/^\d+(\.\d+){1,3}$/.test(version) || !Array.isArray(o['sections'])) continue;
    const sections: WnSection[] = [];
    for (const s of o['sections'] as unknown[]) {
      if (!s || typeof s !== 'object') continue;
      const so = s as Record<string, unknown>, items: WnItem[] = [];
      if (Array.isArray(so['items'])) for (const i of so['items'] as unknown[]) {
        if (typeof i === 'string') { if (i.trim()) items.push({ text: i, img: '' }); continue; }
        if (!i || typeof i !== 'object') continue;
        const io = i as Record<string, unknown>, text = str(io['text']), img = str(io['img']);
        if (text.trim()) items.push({ text, img: /^whatsnew\/img\/[\w.-]+\.webp$/.test(img) ? img : '' });
      }
      if (items.length) sections.push({ title: str(so['title']), items });
    }
    if (sections.length) out.push({ version, date: str(o['date']), title: str(o['title']), sections });
  }
  return out.sort((a, b) => wnCmp(b.version, a.version));
}
/** Which version is the later one: > 0 when a is. */
function wnCmp(a: string, b: string): number {
  // 0.X.Y stands where X.Y.0 would (the beta numbering after 5.12.0): 0.5.13 is later than 5.12.0
  const key = (v: string): number[] => { const n = v.split('.').map(Number); return n[0] === 0 ? n.slice(1).concat(0) : n; };
  const x = key(a), y = key(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
function wnTop(l: WnVersion[]): string { const f = l[0]; return f ? f.version : '0'; }

// the copy inside the program, and the last one read from the repository when it knows a later version (or the same)
{
  const inside: unknown = "@@WHATSNEW_JSON@@";
  WN.list = wnParse(inside);
  try {
    const kept = wnParse(JSON.parse(localStorage.getItem('ok-whatsnew') || 'null'));
    if (kept.length && wnCmp(wnTop(kept), wnTop(WN.list)) >= 0) WN.list = kept;
  } catch(e) { /* a kept copy that cannot be read: the copy inside serves */ }
}

/** Where the file of now is read from: the program asks the repository, the test server only an address a test names. */
function wnBase(): string {
  let b = '';
  try { b = localStorage.getItem('ok-desk-whatsnew') || ''; } catch(e) { /* no storage */ }
  if (!b && DESK.T) b = WN_BASE;
  return /^https?:\/\//.test(b) ? b.replace(/\/?$/, '/') : '';
}
/** Reads the file of now, once in a run of the program (again after a failure). True when the list changed. */
function wnRefresh(): Promise<boolean> {
  if (WN.fresh) return Promise.resolve(false);
  if (WN.asking) return WN.asking;
  const base = wnBase();
  if (!base) return Promise.resolve(false);
  const ask = (async () => {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 6000);
    try {
      const r = await fetch(base + 'whatsnew.json', { cache: 'no-store', signal: stop.signal });
      if (!r.ok) return false;
      const text = await r.text(), list = wnParse(JSON.parse(text));
      if (!list.length) return false;
      WN.fresh = true;
      const changed = JSON.stringify(list) !== JSON.stringify(WN.list);
      WN.list = list;
      if (text.length < 600000) try { localStorage.setItem('ok-whatsnew', text); } catch(e) { /* full: read again next time */ }
      return changed;
    } catch(e) { return false; }
    finally { clearTimeout(timer); WN.asking = null; }
  })();
  WN.asking = ask;
  return ask;
}

/** An item's text: **bold** and `code`, nothing else. */
function wnText(s: string): string {
  return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
}
/** 2026-12-18 → 18.12.2026 */
function wnDate(d: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d);
  return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : '';
}
function wnSections(v: WnVersion): string {
  return v.sections.map(s => `${s.title ? `<h4>${esc(s.title)}</h4>` : ''}<ul>${s.items.map(i =>
    `<li>${wnText(i.text)}${i.img ? `<img class="wnimg" loading="lazy" alt="" src="${esc(i.img)}" data-wn="${esc(i.img.replace(/^whatsnew\//, ''))}">` : ''}</li>`).join('')}</ul>`).join('');
}
function wnVersionHtml(v: WnVersion): string {
  const date = wnDate(v.date);
  return `<section class="wnv" data-v="${esc(v.version)}"><header><h3><span>גרסה</span> <bdi>${esc(v.version)}</bdi></h3>${date ? `<time>${date}</time>` : ''}${v.version === '@@APP_VERSION@@' ? '<em>הגרסה שלך</em>' : ''}</header>
    ${v.title ? `<p class="wnt">${esc(v.title)}</p>` : ''}${wnSections(v)}</section>`;
}
// a picture the program does not hold (of a version newer than this one) comes from the repository; one that
// cannot be had is taken away, never left as a broken box
document.addEventListener('error', e => {
  const im = e.target;
  if (!(im instanceof HTMLImageElement) || !im.classList.contains('wnimg')) return;
  const rest = im.dataset['wn'], base = wnBase();
  if (rest && base) { delete im.dataset['wn']; im.src = base + rest; } else im.remove();
}, true);

/** The new version's part for the update window: its sections as HTML, or '' when the file does not tell of it. */
async function whatsNewFor(version: string): Promise<string> {
  const find = () => WN.list.find(v => v.version === version);
  if (!find()) await Promise.race([wnRefresh(), new Promise(r => setTimeout(r, 3000))]);
  const v = find();
  return v ? `${v.title ? `<p class="wnt">${esc(v.title)}</p>` : ''}${wnSections(v)}` : '';
}

function wnClose(): void {
  const w = WN.el; if (!w) return; WN.el = null;
  w.classList.add('out'); setTimeout(() => w.remove(), 160);
}
/** The window tells of each version from this one on; what came before it is one summary at its end (the owner's
    wish, Dec 29 2026, as on the site's /news page). The file itself keeps every version. */
const WN_SINCE = '0.6.0';
const WN_BEFORE: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['לימוד בספרים', [
    '**המפרשים מסביב לטקסט:** כל מפרש, תרגום והערה בחלונית משלו, שגוררים לכל מקום ומשנים את גודלה.',
    '**מפרש אחד:** בין הפסוקים, לצד הטקסט או מתחתיו.',
    '**השוואת נוסחים:** הפרק מול כל טקסט אחר בספרייה, בשני טורים או בטקסט אחד.',
    '**"מצוטט ב…" ו"מי מביא":** היכן מובא הפסוק או הדף בשאר הספרים.',
    '**אודות הספר:** המחבר, המהדורה, מקור הטקסט והרישיון.',
  ]],
  ['חיפוש', [
    '**חיפוש אחד** לספרים ולקבצים שלכם, עם תוצאות תוך כדי הקלדה.',
    '**מדויק או עם תוספות:** אותיות שימוש, סיומות, וכתיב מלא וחסר.',
    '**חיפוש מתקדם** בתחביר של בר־אילן, משפחות מילים וחיפושים שמורים.',
    '**חיפוש מקבילות:** מדביקים קטע ומוצאים היכן הוא מופיע.',
    '**"איפה לחפש":** מכל הספרייה ועד ספר בודד, ו־Ctrl+F בכל לשונית.',
  ]],
  ['ספרי PDF', [
    '**פתיחה כמעט מיידית** וגלילה חלקה, גם בספרים גדולים.',
    '**עמוד אחד או שניים,** תמונות עמודים, תוכן עניינים וחיפוש בתוך הקובץ.',
    '**צילום אזור,** צבעי עמוד, סיבוב ומסך מלא.',
  ]],
  ['כלים', [
    '**ירוץ קורא:** שיעור גמרא על מסך גדול.',
    '**הכי גרסינן:** נוסחאות הבבלי והרמב"ם בכל עדי הנוסח.',
    '**לוח שנה:** חגים, פרשה, לימוד יומי וזמני היום, והתאריך העברי ליד השעון.',
    '**חשבון ושיעורים:** המרת תאריכים, גימטריה, ומידות ושיעורים.',
    '**מודל בית המקדש** בתלת־ממד.',
  ]],
  ['סביבת העבודה', [
    '**לשוניות ושולחנות עבודה,** שכל אחד מהם שומר את הספרים שפתחתם בו.',
    '**דף הבית** עם התאריך, הלימוד היומי והספרים האחרונים, ולוח **ספרי יסוד** לפתיחת כל דף בלחיצה.',
    '**העתקה עם ציון המקור,** הדגשות בצבעים וסימניות, בלחיצה ימנית.',
    '**קיצורי מקשים לבחירתכם,** ערכות צבעים וגופנים.',
    '**עדכון אוטומטי,** ו"כתבו לנו" לכל שאלה והצעה.',
  ]],
];
function wnBeforeHtml(): string {
  const secs = WN_BEFORE.map(([title, items]) => ({ title, items: items.map(text => ({ text, img: '' })) }));
  return `<section class="wnv wnbefore"><p class="wnk">לפני גרסה 0.6</p><h3>מה כבר היה ב@@APP_NAME@@</h3>
    <p class="wnl">הגרסאות הראשונות בנו את היסודות. אלה עיקרי היכולות שכבר היו בתוכנה כשיצאה גרסה 0.6, ומאז הן ממשיכות להשתפר.</p>${wnSections({ version: '', date: '', title: '', sections: secs })}</section>`;
}
function wnDraw(): void {
  const box = WN.el && WN.el.querySelector<HTMLElement>('.wnlist'); if (!box) return;
  const top = box.scrollTop;
  box.innerHTML = WN.list.filter(v => wnCmp(v.version, WN_SINCE) >= 0).map(wnVersionHtml).join('') + wnBeforeHtml();
  box.scrollTop = top;
}
/** The window of the versions, the newest first, and at its end what was there before them. */
function openWhatsNew(): void {
  if (WN.el && document.body.contains(WN.el)) return;
  const bg = document.createElement('div'); bg.className = 'updwin-bg';
  bg.innerHTML = `<div class="updwin wnwin" role="dialog" aria-modal="true" aria-label="מה חדש"><button class="updx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button>
    <div class="wnhead"><h2>מה חדש ב@@APP_NAME@@</h2><p>מה התחדש בכל גרסה, מהחדשה לישנה</p></div><div class="wnlist" tabindex="0"></div></div>`;
  bg.addEventListener('mousedown', e => { if (e.target === bg) wnClose(); });
  need(bg.querySelector<HTMLElement>('.updx'), 'the close button').onclick = wnClose;
  document.body.appendChild(bg); WN.el = bg;
  wnDraw();
  wnRefresh().then(changed => { if (changed) wnDraw(); });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && WN.el) { e.stopPropagation(); wnClose(); } }, true);

/* ---------- the settings: עזרה ---------- */
SET_MORE.push(secs => {
  setAt(secs, 'help/help').push(act('מה חדש', 'מה התחדש בכל גרסה של התוכנה.', 'פתיחה', () => openWhatsNew(), { kw: 'מה חדש גרסאות שינויים חידושים היסטוריה' }));
});
