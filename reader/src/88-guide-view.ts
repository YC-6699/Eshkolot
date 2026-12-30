/* The user guide inside the program (the owner's order, Dec 30 2026): the whole guide, where every action and setting is
   written, and a short one of a few pages; a list of the chapters by their subjects at the side, and a box that searches it.
   The texts: reader/guide/guide.html, short.html (put beside the page by reader/build.mjs, never inside it: the page stays
   light); the pictures: ui/public/guide (scripts/guide-shots.mjs); the PDFs, from the same sources: scripts/guide-pdf.mjs.
   The chapters of the settings and of the shortcuts are not written by hand: `<div data-live="text">` is filled here from
   the settings themselves (`setSections`) and from `KEYS`, so they are always as the program is now. For the PDF the same
   functions are asked by guide-shots.mjs, which keeps what they say in reader/guide/live.json. */
type GuideKind = 'full' | 'short';
const GUIDE: { text: Map<GuideKind, string>; run: number; seen: IntersectionObserver | null } = { text: new Map(), run: 0, seen: null };

/* ---------- the live chapters ---------- */
const guideText = (v: unknown): string => {
  const d = document.createElement('div'); d.innerHTML = String(typeof v === 'function' ? '' : v ?? '');
  return (d.textContent || '').replace(/\s+/g, ' ').replace(/ ← /g, ' › ').trim();
};
/** What the guide says of a row whose name says it all in the settings, and which has no (i) there. */
const GUIDE_SAY: Record<string, string> = {
  'ערכת נושא': 'צבעי התוכנה: בהירים, חמים וכהים. לחיצה על ערכה מחילה אותה מיד.',
  'גרסה': 'הגרסה המותקנת, בדיקה אם יש חדשה, והאם לבדוק ולהתקין מעצמה.',
  'גופן הספרים': 'הגופן של הטקסט, גודלו, והדגשה (B). ברשימה גם הגופנים שמותקנים במחשב.',
  'גופן המפרשים': 'הגופן, הגודל וההדגשה של מפרשים, תרגומים והערות. אפשר גם כתב רש"י.',
  'איפוס הגדלים שנשמרו': 'כל הספרים חוזרים לגודל הרגיל.',
  'מרווח שורות': 'הרווח בין שורה לשורה, בספרים ובמפרשים.',
  'יישור לשני הצדדים': 'השורות נגמרות בקו ישר, כמו בספר מודפס.',
  'רוחב הספר': 'כמה מרוחב החלון תופס הטקסט.',
  'רוחב בס"מ': 'כשבחרתם "אחר".',
  'ניקוד': 'מציג או מסתיר את הניקוד בכל הספרים.',
  'מספרי פסוקים': 'האות הקטנה שבתחילת כל פסוק.',
  'פרשות ועליות': 'שם הפרשה והעלייה במקום שבו הן מתחילות.',
  'מקום ההערות': 'איפה מוצג הנוסח של הערת שוליים.',
  'עין משפט נר מצוה': 'הציונים של עין משפט ליד הטקסט, בספרים שיש בהם.',
  'פתיחת ראשי תיבות': 'ראשי תיבות מוצגים במילים מלאות.',
  'חלוקה לפסקאות': 'הגמרא מחולקת לפסקאות לפי העניין. כשכבוי, הטקסט רצוף.',
  'ראשי תיבות כבמקור': 'כמו בדפוס וילנא, ולא פתוחים.',
  'ערבית־יהודית באותיות ערביות': 'טקסט בערבית שנכתב באותיות עבריות מוצג באותיות ערביות.',
  'זיהוי טקסט בקבצים סרוקים': 'מפעיל את הזיהוי. הקבצים שלכם אינם משתנים.',
  'מצב': 'כמה עמודים זוהו וכמה נותרו.',
  'עם טעמים': 'הטקסט מועתק עם טעמי המקרא.',
  'עם ניקוד': 'הטקסט מועתק עם הניקוד.',
  'בלי סימני פיסוק בתלמוד': 'הגמרא מועתקת בלי הפיסוק שנוסף לה.',
  'מקום המקור': 'איפה נכתב מראה המקום ביחס לטקסט.',
  'גרשיים': 'הסימן הרגיל שבמקלדת, או הסימן העברי.',
  'התבנית': 'למשל: %א %ב. רשימת הקודים מופיעה מעליה.',
  'נפתח בלחיצה ימנית': 'לחיצה ימנית על טקסט בספר פותחת את התפריט.',
  'נפתח כשמסמנים טקסט': 'התפריט נפתח מעצמו מיד כשמסיימים לסמן.',
  'מילון בלחיצה כפולה על מילה': 'לחיצה כפולה מציגה את פירוש המילה.',
  'כתב הביאורים והתרגום': 'הגופן של הביאורים ושל טור התרגום.',
  'הסתרת הניקוד': 'הגמרא מוצגת בלי ניקוד.',
  'הסתרת הפיסוק': 'הגמרא מוצגת בלי פיסוק.',
  'התצוגה בפתיחה': 'מה מוצג כשפותחים את הלוח.',
  'הזמנים שיוצגו': 'אילו זמנים מוצגים לכל יום, ולפי איזו שיטה.',
  'במחשב': 'הגרסה שהורדה, וכפתור להסרתה.',
  'הנתונים במחשב': 'הגרסה שהורדה והיקפה.',
};
/** The choices of a row, in one line ('' when it has none worth telling). */
function guideOpts(r: Reader.Row): string {
  if (r.kind !== 'seg' && r.kind !== 'select') return '';
  const l: unknown[] = (typeof r.opts === 'function' ? r.opts() : r.opts) || [];
  const names = l.map(o => guideText(Array.isArray(o) ? o[1] : o)).filter(Boolean);
  return names.length > 9 ? names.slice(0, 6).join(' · ') + ' ועוד' : names.join(' · ');
}
function guideRows(rows: Reader.Row[], deep: number): string {
  let h = '';
  for (const r of rows) {
    if (r.kind === 'page') { h += guidePage(r, deep); continue; }
    const name = r.kind === 'themes' ? 'ערכת נושא' : guideText(r.t);
    const subs = r.sub ? guideRows(r.sub(), deep + 1) : '';
    if (name) {
      const d = guideText(r.d) || GUIDE_SAY[name] || '', o = guideOpts(r);
      h += `<tr${deep ? ' class="gsub1"' : ''}><td>${esc(name)}</td><td>${esc(d)}${d && o ? ' ' : ''}${o ? `<span class="gopts">${esc(o)}</span>` : ''}</td></tr>`;
    }
    h += subs;
  }
  return h;
}
/** A page of its own inside a part: its name as a row, and what it holds under it. */
function guidePage(r: Reader.Row, deep: number): string {
  const groups = (typeof r.groups === 'function' ? r.groups() : r.groups) || [];
  const inner = groups.map(g => guideRows(g.rows, deep + 1)).join('');
  return `<tr class="gpage"><td colspan="2">${esc(guideText(r.t))}${r.d ? `<span class="gopts"> ${esc(guideText(r.d))}</span>` : ''}</td></tr>${inner}`;
}
const guideTable = (rows: string) => rows ? `<table class="gkeys gset">${rows}</table>` : '';
/** A category of the settings as tables: a heading for each part, its rows with what each means. */
function guideCategory(id: string): string {
  const s = setSections().find(x => x.id === id); if (!s) return '';
  if (id === 'tools') return guideTools(s);
  let h = '';
  for (const p of s.subs) {
    const body = p.groups.map(g => {
      let rows = g.rows;
      // the form of the source is the same page for every base text: told once
      const pages = rows.filter(r => r.kind === 'page');
      const same = pages.length > 3 ? `<p>${esc(guideText(g.name))}: ${esc(pages.map(r => guideText(r.t)).join(', '))}. בכל אחד מהם, למשל בתנ"ך:</p>` : '';
      if (same) rows = pages.slice(0, 1);
      const table = guideTable(guideRows(rows, 0)), name = guideText(g.name), note = guideText(g.note);
      return table || note ? `${name && !same ? `<h4>${esc(name)}</h4>` : ''}${note ? `<p>${esc(note)}</p>` : ''}${same}${table}` : '';
    }).join('');
    if (body) h += (s.subs.length > 1 ? `<h3>${esc(p.name)}</h3>` : '') + body;
  }
  return h;
}
/** The tools' settings: a heading for each tool that has any. */
function guideTools(s: Reader.Section): string {
  let h = '';
  for (const r of s.subs.flatMap(p => p.groups).flatMap(g => g.rows)) {
    const pages = [r, ...(r.sub ? r.sub() : [])].filter(x => x.kind === 'page');
    const rows = pages.map(p => ((typeof p.groups === 'function' ? p.groups() : p.groups) || []).map(g => guideRows(g.rows, 0)).join('')).join('');
    if (rows) h += `<h3>${esc(guideText(r.t))}</h3>${guideTable(rows)}`;
  }
  return h;
}
const GUIDE_ARROWS: Record<string, string> = { '←': 'חץ שמאלה', '→': 'חץ ימינה', '↑': 'חץ למעלה', '↓': 'חץ למטה', '−': '-' };
function guideKeys(): string {
  const all = KEYS.all();
  let h = '';
  for (const [g, name] of KEYS.groups) {
    const rows = all.filter(a => a.g === g).map(a => {
      const k = keyLabels(a).map(x => x.replace(/[←→↑↓−]/g, (c: string) => GUIDE_ARROWS[c] || c));
      return `<tr><td>${esc(guideText(a.name))}</td><td>${k.length ? k.map(x => `<kbd>${esc(x)}</kbd>`).join(' ') : '<span class="gopts">בלי מקש קבוע</span>'}${a.d ? ` <span class="gopts">${esc(guideText(a.d))}</span>` : ''}</td></tr>`;
    }).join('');
    h += `<h3>${esc(name || '')}</h3>${guideTable(rows)}`;
  }
  const fixed = keysParts().find(p => p.id === 'fixed')?.groups[0]?.rows[0]?.html?.() || '';
  const box = document.createElement('div'); box.innerHTML = fixed.replace(/−/g, '-');
  const rows = $$('tr', box).map(tr => { const [a, b] = $$('td', tr); return `<tr><td>${esc(guideText(b?.innerHTML))}</td><td>${a?.innerHTML || ''}</td></tr>`; }).join('');
  return h + `<h3>מקשים קבועים</h3>${guideTable(rows)}`;
}
const GUIDE_LIVE = ['gen', 'text', 'lib', 'search', 'copy', 'mine', 'tools', 'keys'];
const guideLive = (id: string) => id === 'keys' ? guideKeys() : guideCategory(id);
/** All the live chapters (guide-shots.mjs keeps them for the PDF). */
const guideLiveAll = (): Record<string, string> => Object.fromEntries(GUIDE_LIVE.map(id => [id, guideLive(id)]));

/* ---------- the page ---------- */
async function guideShow(which: unknown){
  const kind: GuideKind = which === 'short' ? 'short' : 'full', run = ++GUIDE.run;
  const view = need($('#view'), '#view');
  let text = GUIDE.text.get(kind);
  if (text === undefined) {
    view.innerHTML = '';
    text = await fetch(`guide/${kind}.html`).then(r => r.ok ? r.text() : '').catch(() => '');
    if (run !== GUIDE.run || !/[#&]guide=/.test(location.hash)) return;
    if (!text) { view.innerHTML = '<div class="guide"><p>המדריך לא נטען. נסו לפתוח אותו שוב.</p></div>'; return; }
    GUIDE.text.set(kind, text);
  }
  const box = document.createElement('div'); box.innerHTML = text;
  $$('[data-live]', box).forEach(d => d.innerHTML = guideLive(d.dataset.live || ''));
  $$('figure[data-shot]', box).forEach(f => {
    const img = document.createElement('img'), cap = f.querySelector('figcaption');
    img.src = `guide/${f.dataset.shot}.webp`; img.loading = 'lazy'; img.decoding = 'async'; img.alt = cap?.textContent || '';
    if (f.dataset.w && f.dataset.h) { img.width = Number(f.dataset.w); img.height = Number(f.dataset.h); }
    img.onerror = () => f.classList.add('noimg');
    img.onclick = () => guideZoom(img.src);
    f.prepend(img);
  });
  const secs = $$('section[id]', box);
  let part = '';
  const toc = secs.map(s => {
    const p = s.dataset.part || '', head = p && p !== part ? `<div class="gpart">${esc(p)}</div>` : ''; part = p;
    return `${head}<a href="#" data-g="${esc(s.id)}">${esc(s.querySelector('h2')?.textContent || '')}</a>`;
  }).join('');
  const other = (k: GuideKind, name: string) => `<button data-gk="${k}" class="${k === kind ? 'on' : ''}" aria-pressed="${k === kind}">${name}</button>`;
  view.innerHTML = `<div class="guide ${kind}"><div class="ghead">${LOGO_IMG('56px')}<div><h1>מדריך לתוכנת @@APP_NAME@@</h1><div class="gsub">גרסה @@APP_VERSION@@</div></div>
    <div class="gkind" role="group" aria-label="איזה מדריך">${other('short', 'מדריך קצר')}${other('full', 'המדריך המלא')}</div></div>
    <div class="gcols"><aside class="gside"><input type="search" class="gfind" placeholder="חיפוש במדריך" aria-label="חיפוש במדריך"><nav class="gtoc" aria-label="תוכן המדריך">${toc}</nav><div class="ghits" hidden></div></aside><div class="gbody"></div></div></div>`;
  need($('#main'), '#main').scrollTop = 0;   // (the place of the guide shown before, the short or the whole one)
  secs.forEach(s => s.id = 'g-' + s.id);
  const body = need($('.gbody', view), '.gbody'); body.append(...box.childNodes);
  const goTo = (id: string, smooth = true) => $('#g-' + id)?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  $$('[data-gk]', view).forEach(b => b.onclick = () => { if (b.dataset.gk !== kind) go({ guide: b.dataset.gk === 'short' ? 'short' : 1 }); });
  $$('.gtoc a', view).forEach(a => a.onclick = ev => { ev.preventDefault(); goTo(a.dataset.g || ''); });
  // a link inside the text to another chapter
  $$('.gbody a[href^="#"]', view).forEach(a => a.onclick = ev => { ev.preventDefault(); goTo((a.getAttribute('href') || '').slice(1)); });
  guideFind(view, body);
  // the chapter being read is marked in the list
  // (one watch at a time, and none once the guide left the page: a watch keeps the chapters it looks at in memory)
  guideUnwatch();
  const seen = GUIDE.seen = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) $$('.gtoc a', view).forEach(a => {
    const on = 'g-' + a.dataset.g === e.target.id; a.classList.toggle('on', on);
    const nav = a.parentElement; if (on && nav && nav.scrollHeight > nav.clientHeight) nav.scrollTop = a.offsetTop - nav.clientHeight / 2;
  }); }, { rootMargin: '-15% 0px -80% 0px' });
  secs.forEach(s => seen.observe(s));
}
function guideUnwatch(){ GUIDE.seen?.disconnect(); GUIDE.seen = null; }
window.addEventListener('hashchange', () => { if (GUIDE.seen && !/[#&]guide=/.test(location.hash)) guideUnwatch(); });
/** The search in the guide: the lines that have all the words, by chapter; a click goes to the line. */
function guideFind(view: HTMLElement, body: HTMLElement){
  const box = need($('.gfind', view), '.gfind'), toc = need($('.gtoc', view), '.gtoc'), hits = need($('.ghits', view), '.ghits');
  if (!(box instanceof HTMLInputElement)) return;
  const clean = (s: string) => s.replace(/["'׳״]/g, '').replace(/\s+/g, ' ').toLowerCase();
  const lines = $$('h2,h3,h4,p,li,tr,dd', body).filter(e => !e.querySelector('li,tr,p')).map(e => ({ e, t: clean(e.textContent || ''), head: /^H/.test(e.tagName) }));
  box.oninput = () => {
    const words = clean(box.value).trim().split(' ').filter(Boolean);
    toc.hidden = words.length > 0; hits.hidden = !words.length;
    if (!words.length) return;
    // a word is looked for where one begins, also after the letters that join it
    const res = words.map(w => new RegExp('(^|[^א-תa-z0-9])[ובלכמשה]{0,3}' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const found = lines.filter(l => res.every(r => r.test(l.t))).sort((a, b) => Number(b.head) - Number(a.head)).slice(0, 60);
    hits.innerHTML = found.length ? found.map((l, i) => {
      const s = (l.e.tagName === 'TR' ? $$('td', l.e).map(td => td.textContent || '').filter(Boolean).join(': ') : l.e.textContent || '').replace(/\s+/g, ' ').trim();
      return `<a href="#" data-h="${i}"><b>${esc(l.e.closest('section')?.querySelector('h2')?.textContent || '')}</b>${l.e.tagName === 'H2' ? '' : `<span>${esc(s.length > 110 ? s.slice(0, 110) + '…' : s)}</span>`}</a>`;
    }).join('') : '<div class="gpart">לא נמצא במדריך</div>';
    $$('[data-h]', hits).forEach(a => a.onclick = ev => {
      ev.preventDefault(); const l = found[Number(a.dataset.h)]; if (!l) return;
      l.e.scrollIntoView({ block: 'center', behavior: 'smooth' });
      l.e.classList.remove('gflash'); void l.e.offsetWidth; l.e.classList.add('gflash');
    });
  };
}
function guideZoom(src: string){
  const o = document.createElement('div'); o.className = 'gzoom'; o.innerHTML = `<img src="${esc(src)}" alt="">`;
  o.onclick = () => o.remove(); document.body.appendChild(o);
}
