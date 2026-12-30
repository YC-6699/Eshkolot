/* סיור בתוכנה (the owner's request, Dec 2026): a short guided tour inside the program itself.
   Each step lights up one part of the window (the rest dimmed a little) and a small card beside it says what it is for;
   הבא / הקודם / סיום, Esc ends it. Three tours:
   - 'main': the frame (top row, library panel, tabs, home page) — offered once, the first time the library opens;
   - 'book': the first time a text book is opened (the place row, the views, the book's buttons);
   - 'pdf': the first time a PDF book is opened (its bar).
   Offered by themselves only in the program (and on the test server with ?tour=1), never in a desk window (?ws=).
   S.tourSeen = {main, book, pdf: true}; S.tourHints === false turns the short ones off. Settings: עזרה.
   The guide's chapter "סיור בתוכנה" (reader/guide/guide.html) describes it. */
const TOUR = { cur: null, i: 0, steps: [], els: null };

TOUR.auto = () => {
  const q = location.search;
  return (!!window.__TAURI_INTERNALS__ || /[?&]tour=1/.test(q)) && !/[?&](ws|split)=/.test(q);
};
TOUR.seen = name => !!(S.tourSeen && S.tourSeen[name]);
TOUR.mark = name => { S.tourSeen = Object.assign({}, S.tourSeen, { [name]: true }); save(); };

/* ---------- the tours ---------- */
// a step: { el: selector | [selectors] | () => element(s), t: title, d: text, prep?: () => void (before it is shown) }
// a step whose element is not on the screen is skipped; no el = a card in the middle of the window
const TOUR_STEPS = {
  main: () => [
    { t: 'ברוכים הבאים ל@@APP_NAME@@', d: 'סיור קצר, של דקה, על החלקים העיקריים של החלון. אפשר לסיים אותו בכל רגע, ולחזור אליו מההגדרות.' },
    { el: '#tbLib', t: 'ספרייה', d: 'פותח וסוגר את רשימת הספרים בצד. לחיצה כפולה פותחת את הספרייה המורחבת, בריבועים גדולים.' },
    { el: '#side', prep: () => { if (S.side !== 'lib') { S.side = 'lib'; S.sideView = 'tree'; save(); frameApply(); } },
      t: 'רשימת הספרים', d: 'כל הספרייה, לפי נושאים. התיבה שלמעלה מוצאת ספר לפי שמו (המקש L מגיע אליה מכל מקום), ולידה ההיסטוריה והמועדפים.' },
    { el: '#tbSearch', t: 'חיפוש', d: 'מקלידים מילים, והתוצאות מכל הספרים מופיעות מיד. "חכם" מוצא גם צורות אחרות של המילים, ואפשר לבחור באילו ספרים לחפש.' },
    { el: '#tbBase', t: 'ספרי יסוד', d: 'מעבר מהיר לפרק, לדף או לסימן: מקרא, משנה, בבלי, ירושלמי, משנה תורה, טור ושולחן ערוך. גם במקש G.' },
    { el: '#tabs', t: 'לשוניות', d: 'כל ספר נפתח בלשונית משלו, וכל לשונית זוכרת איפה הייתם בה. הכפתור + פותח לשונית חדשה, עם דף הבית.' },
    { el: '.hm2find', t: 'חיפוש מדף הבית', d: 'כותבים שם של ספר, או מקום כמו "שבת לא", וקופצים אליו. הכפתור שמעל התיבה מחליף לחיפוש בתוך הספרים.' },
    { el: () => ($('#hmLearnSec') && !$('#hmLearnSec').hidden) ? $('#hmLearnSec') : null, t: 'לימוד יומי', d: 'הדף היומי, המשנה היומית, הרמב"ם ועוד. לחיצה פותחת את המקום של היום. מה מופיע כאן, בוחרים בהגדרות של לוח השנה.' },
    { el: '#tbDesk', t: 'שולחנות עבודה', d: 'קבוצות של לשוניות, שולחן לכל נושא: לשיעור, לחיבור, ללימוד הקבוע. לחיצה על שולחן מחליפה את כל הלשוניות.' },
    { el: '#tbMine', t: 'האשכול שלי', d: 'כל מה ששלכם במקום אחד: ספרים שתוסיפו מהמחשב, הערות, מחברות, סימניות, וגם עורך לכתיבת ספר.' },
    { el: '#tbTools', t: 'כלים', d: 'לוח שנה וזמני היום, השוואת נוסחים, כתבי היד של הבבלי, חשבון ושיעורים, ניהול זמן ועוד. כלי שאתם מרבים להשתמש בו אפשר להצמיד לשורה העליונה.' },
    { el: '#tbFeed', t: 'כתבו לנו', d: 'תקלה, הצעה או טעות בספר: כותבים, אפשר לצרף צילום של החלון, ושולחים.' },
    { el: '#tbSet', t: 'הגדרות', d: 'כל ההגדרות במקום אחד, עם תיבת חיפוש: כותבים מה רוצים לשנות. ב"עזרה" נמצאים המדריך הקצר והמדריך המלא (המקש F1).' },
    { t: 'זהו, אפשר להתחיל', d: 'פתחו ספר מהרשימה שבצד. בפעם הראשונה שתפתחו ספר, יופיע הסבר קצר על הכפתורים שלו.' },
  ],
  book: () => [
    { el: () => { const c = $$('#navrow .cr'); return c.length ? c : null; }, t: 'שורת המקום', d: 'איפה אתם: המאגר, הספר והפרק. כל שלב הוא רשימה: לחיצה על הפרק מראה את כל הפרקים. החצים שלידו, וגם מקשי החצים, עוברים לפרק הקודם ולבא.' },
    { el: ['#crVs', '#crMam', '#crPk'], t: 'מיקום מדויק', d: 'הפסוק, הפרשה או הפרק שאתם קוראים עכשיו. השורה מתעדכנת בזמן הגלילה, ולחיצה פותחת רשימה למעבר.' },
    { el: '#nvBack', t: 'אחורה וקדימה', d: 'למקום הקודם בלשונית הזאת, כמו בדפדפן.' },
    { el: '#nvStar', t: 'מועדפים', d: 'הכוכב מוסיף את הספר למועדפים שבחלונית הספרייה.' },
    { el: '#bLook5', t: 'תצוגת הטקסט', d: 'ניקוד, טעמים, פיסוק, ציוני המפרשים, הערות וטקסט רציף: מתג לכל אחד.' },
    { el: '#bSg5', t: 'מבנה הסוגיה', d: 'פותח בצד את מהלך הגמרא: המשנה, הסוגיות והשלבים שלהן. לחיצה על שלב קופצת אליו.' },
    { el: '#navrow .modes5.lab', t: 'טקסט או מפרשים', d: 'טקסט: הספר לבדו. מפרשים: כל מפרש ותרגום בחלונית משלו מסביב לספר, על המקום שבו אתם קוראים.' },
    { el: '#mg2pick', t: 'בחירת המפרשים', d: 'כל המפרשים לפי תקופות, ולצד כל אחד: על כמה מקומות בפרק הוא מפרש. את החלוניות גוררים בכותרת שלהן כדי לסדר אותן.' },
    { el: '#bMore5', t: 'עוד פעולות', d: 'חיפוש בספר, השוואת נוסחים, ייצוא והדפסה, ופרטים על הספר.' },
    { el: () => $('#baseText') || $('#content'), t: 'לחיצה ימנית', d: 'סמנו מילים ולחצו לחיצה ימנית: העתקה עם מקור, הערה אישית, הדגשה בצבע, הוספה למחברת, חיפוש ומילון.' },
  ],
  pdf: () => [
    { el: '#bar.pdfbar', t: 'הסרגל של ה־PDF', d: 'כל מה שצריך לקריאה במסמך, בשורה אחת. בהגדרות אפשר להעביר אותו מעל העמודים.' },
    { el: '#pSide', t: 'לוח צד', d: 'תמונות קטנות של כל העמודים, ותוכן העניינים של המסמך כשיש לו.' },
    { el: () => { const b = $$('#bar [id^="pLay-"]').filter(x => x.offsetWidth); return b.length ? b : null; }, t: 'תצוגת העמודים', d: 'עמוד אחד, או שני עמודים זה לצד זה, כמו ספר פתוח.' },
    { el: ['#pFirst', '#pdfPg', '#pLast'], t: 'מעבר בין עמודים', d: 'העמוד הראשון, הקודם, מספר העמוד (אפשר להקליד), הבא והאחרון.' },
    { el: ['#pZo', '#pZoom', '#pZi', '#pZ-actual', '#pZ-fit', '#pZ-page'], t: 'גודל התצוגה', d: 'הקטנה, אחוז, הגדלה, וגודל אמיתי, רוחב או עמוד שלם. גם Ctrl עם גלגלת העכבר, או צביטה במשטח המגע.' },
    { el: ['#pTool-select', '#pTool-hand'], t: 'הכלים', d: 'בחירת טקסט, או יד לגרירת העמוד.' },
    { el: '#pViewMenu', t: 'עוד אפשרויות', d: 'סיבוב, צבעי העמוד, צילום אזור כתמונה, מסך מלא ופרטי המסמך.' },
    { el: '#pText', t: 'טקסט ה־OCR', d: 'הטקסט של המסמך כספר רגיל, להעתקה ולקריאה. Ctrl+F מחפש במסמך, ו־Ctrl+P מדפיס.' },
  ],
};

/* ---------- drawing ---------- */
function tourStyle(){
  if ($('#tourCss')) return;
  const st = document.createElement('style'); st.id = 'tourCss';
  st.textContent = `
#tourBlock{position:fixed;inset:0;z-index:99990;background:transparent}
#tourBlock.mid{background:rgba(15,15,20,.38)}
#tourHole{position:fixed;z-index:99991;border-radius:10px;pointer-events:none;box-shadow:0 0 0 9999px rgba(15,15,20,.38),0 0 0 2px var(--brand2,#b2834b);transition:left .22s,top .22s,width .22s,height .22s}
#tourCard{position:fixed;z-index:99992;width:min(340px,calc(100vw - 24px));box-sizing:border-box;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-top:3px solid var(--brand,#005873);border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.24);padding:14px 16px 12px;font-family:var(--ui);direction:rtl;animation:tourIn .2s cubic-bezier(.2,.8,.2,1)}
@keyframes tourIn{from{opacity:0;transform:translateY(6px)}}
@media (prefers-reduced-motion:reduce){#tourCard{animation:none}#tourHole{transition:none}}
#tourCard h3{margin:0 0 6px;font-size:16px;color:var(--brand,#005873)}
#tourCard p{margin:0 0 12px;font-size:14px;line-height:1.6}
#tourCard .tourfoot{display:flex;align-items:center;gap:8px}
#tourCard .tourn{color:var(--muted);font-size:12.5px;margin-inline-end:auto}
#tourCard button{font-family:var(--ui);font-size:13px;padding:5px 14px;border-radius:8px;border:1px solid var(--line);background:var(--paper);color:var(--ink);cursor:pointer}
#tourCard button:hover{border-color:var(--muted)}
#tourCard button.pri{background:var(--pri,var(--brand));color:var(--priInk,#fff);border-color:transparent}
#tourCard .tourx{position:absolute;top:8px;left:8px;border:0;background:none;padding:2px;color:var(--muted);line-height:0}
#tourCard .tourx svg{width:16px;height:16px}`;
  document.head.appendChild(st);
}
function tourEls(s){
  let e = typeof s.el === 'function' ? s.el() : Array.isArray(s.el) ? s.el.map(x => $(x)) : s.el ? $(s.el) : null;
  if (!e) return null;
  e = (e.length !== undefined && !(e instanceof Element) ? [...e] : [e]).filter(x => x && x.getClientRects().length && x.offsetWidth > 0);
  return e.length ? e : null;
}
function tourRect(els){
  const rs = els.map(e => e.getBoundingClientRect());
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), r = Math.max(...rs.map(r => r.right)), b = Math.max(...rs.map(r => r.bottom));
  const pad = 4, W = innerWidth, H = innerHeight;
  const x = Math.max(2, l - pad), y = Math.max(2, t - pad);
  return { x, y, w: Math.min(W - 2, r + pad) - x, h: Math.min(H - 2, b + pad) - y };
}
function tourPlace(card, r){
  const W = innerWidth, H = innerHeight, cw = card.offsetWidth, ch = card.offsetHeight, m = 12;
  let x, y;
  if (!r) { x = (W - cw) / 2; y = (H - ch) / 2; }
  else if (r.y + r.h + m + ch <= H - 8) { y = r.y + r.h + m; x = r.x + r.w / 2 - cw / 2; }        // below
  else if (r.y - m - ch >= 8) { y = r.y - m - ch; x = r.x + r.w / 2 - cw / 2; }                   // above
  else if (r.x - m - cw >= 8) { x = r.x - m - cw; y = r.y + r.h / 2 - ch / 2; }                   // left of it
  else if (r.x + r.w + m + cw <= W - 8) { x = r.x + r.w + m; y = r.y + r.h / 2 - ch / 2; }        // right of it
  else { x = r.x + r.w / 2 - cw / 2; y = r.y + r.h / 2 - ch / 2; }                                // over a part as big as the window
  card.style.left = Math.round(Math.max(8, Math.min(W - cw - 8, x))) + 'px';
  card.style.top = Math.round(Math.max(8, Math.min(H - ch - 8, y))) + 'px';
}
async function tourShow(dir = 1){
  // the next step whose part is on the screen (a step that opens its part first waits for it to slide in)
  let i = TOUR.i, s, els;
  const run = TOUR.run = {};
  for (; i >= 0 && i < TOUR.steps.length; i += dir) {
    s = TOUR.steps[i];
    if (s.prep) {
      try { s.prep(); } catch(e) {}
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const moving = document.getAnimations().map(a => a.finished.catch(() => {}));
      await Promise.race([Promise.all(moving), new Promise(r => setTimeout(r, 900))]);
      if (TOUR.run !== run || !TOUR.cur) return;
    }
    els = s.el ? tourEls(s) : null;
    if (!s.el || els) break;
  }
  if (i < 0 || i >= TOUR.steps.length) { if (dir > 0) tourEnd(); else { TOUR.i = 0; tourShow(1); } return; }
  TOUR.i = i; TOUR.els = els;
  const ok = x => !x.el || x.prep || tourEls(x);
  const shown = TOUR.steps.map((x, k) => k).filter(k => k === i || ok(TOUR.steps[k]));
  const pos = shown.indexOf(i) + 1, last = !TOUR.steps.slice(i + 1).some(ok);
  const hole = $('#tourHole'), card = $('#tourCard'), block = $('#tourBlock');
  block.classList.toggle('mid', !els); hole.hidden = !els;
  card.innerHTML = `<button class="tourx" title="סיום הסיור (Esc)" aria-label="סיום הסיור">${ICON('close')}</button>
    <h3>${esc(s.t)}</h3><p>${esc(s.d)}</p>
    <div class="tourfoot"><span class="tourn">${pos} מתוך ${shown.length}</span>
    ${pos > 1 ? '<button class="tourprev">הקודם</button>' : ''}<button class="pri tournext">${last ? 'סיום' : 'הבא'}</button></div>`;
  card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
  card.querySelector('.tourx').onclick = () => tourEnd();
  if (card.querySelector('.tourprev')) card.querySelector('.tourprev').onclick = () => { TOUR.i--; tourShow(-1); };
  card.querySelector('.tournext').onclick = () => { if (last) tourEnd(); else { TOUR.i++; tourShow(1); } };
  tourLayout();
  // a part that is still sliding in (the side panel) is measured again once it is in place
  clearTimeout(TOUR.t1); clearTimeout(TOUR.t2);
  TOUR.t1 = setTimeout(tourLayout, 250); TOUR.t2 = setTimeout(tourLayout, 600);
  card.querySelector('.tournext').focus({ preventScroll: true });
}
function tourLayout(){
  if (!TOUR.cur) return;
  const hole = $('#tourHole'), card = $('#tourCard');
  const els = TOUR.els && TOUR.els.filter(e => e.isConnected);
  const r = els && els.length ? tourRect(els) : null;
  if (r) Object.assign(hole.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  tourPlace(card, r);
}
function tourKey(e){
  if (!TOUR.cur) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); tourEnd(); }
}

/** Starts a tour ('main' | 'book' | 'pdf'); it is marked seen at once, so it is never offered again by itself. */
function tourStart(name){
  if (TOUR.cur) tourEnd();
  const steps = TOUR_STEPS[name] && TOUR_STEPS[name]();
  if (!steps) return;
  tourStyle();
  TOUR.cur = name; TOUR.steps = steps; TOUR.i = 0; TOUR.mark(name);
  const block = document.createElement('div'); block.id = 'tourBlock';
  block.onmousedown = e => e.preventDefault();   // the window waits while the tour shows it
  const hole = document.createElement('div'); hole.id = 'tourHole';
  const card = document.createElement('div'); card.id = 'tourCard'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-live', 'polite');
  document.body.append(block, hole, card);
  addEventListener('keydown', tourKey, true);
  addEventListener('resize', tourLayout);
  tourShow(1);
}
function tourEnd(){
  if (!TOUR.cur) return;
  TOUR.cur = null; TOUR.els = null; clearTimeout(TOUR.t1); clearTimeout(TOUR.t2);
  ['#tourBlock', '#tourHole', '#tourCard'].forEach(s => { const e = $(s); if (e) e.remove(); });
  removeEventListener('keydown', tourKey, true);
  removeEventListener('resize', tourLayout);
}

/* ---------- offered by themselves, once ---------- */
// the main tour comes first: the first time the open library shows anything (never over the welcome screen or the settings);
// the short ones after it, the first time a book or a PDF is shown
function tourOffer(name, delay){
  if (!TOUR.auto() || TOUR.cur || tourOffer.wait) return;
  if (!TOUR.seen('main')) name = 'main';
  if (TOUR.seen(name) || (name !== 'main' && S.tourHints === false)) return;
  tourOffer.wait = true;
  setTimeout(() => {
    tourOffer.wait = false;
    if (TOUR.cur || TOUR.seen(name) || document.body.classList.contains('set-open') || $('.okdlg-bg') || $('#panel.open')) return;
    if (name === 'main' && !(LIB.ready && $('#tbLib'))) return;
    if (name === 'book' && !(ST.mode !== 'pdf' && ST.bookId != null && $('#navrow .crbook'))) return;
    if (name === 'pdf' && !(ST.mode === 'pdf' && $('#bar.pdfbar'))) return;
    tourStart(name);
  }, delay);
}
// the short tours are offered where a book or a PDF is shown: renderBar and showBook (01-core.js)

/* ---------- the settings: עזרה ---------- */
SET_MORE.push(secs => {
  setAt(secs, 'help/help').push(
    act('סיור בתוכנה', 'ליווי קצר בתוך התוכנה: כל חלק של החלון בתורו.', 'התחלה', () => { setClose(); go({}); setTimeout(() => tourStart('main'), 450); }, { kw: 'סיור הדרכה ליווי התחלה' }),
    Object.assign(sw('tourHints', 'סיורים קצרים', 'הסבר קצר על הכפתורים, בפעם הראשונה שפותחים ספר או קובץ PDF.'), { on: () => S.tourHints !== false }),
    act('הצגת הסיורים מחדש', 'כל הסיורים יוצעו שוב, כמו בפעם הראשונה.', 'איפוס', () => { S.tourSeen = {}; save(); toast('הסיורים יוצעו שוב'); }),
  );
});
