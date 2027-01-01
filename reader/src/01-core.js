"use strict";
/* =====================================================================
   @@APP_NAME@@ — קורא ספרים אופליין לספריית טקסטים בפורמט אוצריא
   קובץ יחיד; אין צורך באינטרנט. נבדק בכרום ובאדג'.
   ===================================================================== */
/** The first element of the page (or inside `r`) that fits, or null when none does.
 *  @type {<T extends HTMLElement = HTMLElement>(s: string, r?: ParentNode) => T | null} */
const $ = (s, r = document) => r.querySelector(s);
/** Every element of the page (or inside `r`) that fits.
 *  @type {<T extends HTMLElement = HTMLElement>(s: string, r?: ParentNode) => T[]} */
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
/** A text as it is written inside HTML. @type {(s: unknown) => string} */
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const yieldUI = () => (window.scheduler && typeof scheduler.yield === 'function') ? scheduler.yield() : new Promise(r => setTimeout(r, 0));
const SLICE = { t: 0 };
async function maybeYield(ms = 30){ const now = performance.now(); if (now - SLICE.t > ms) { await yieldUI(); SLICE.t = performance.now(); } }
function toast(msg, ms = 2200){ const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => t.style.display = 'none', ms); }

/* ---------------- settings ---------------- */
const DEF = {
  fs: 22, cfs: 17, lh: 1.75, font: '', theme: 'light', mgcols: 3,
  nikud: true, teamim: true, vn: true, fn: true, fninline: false, abb: false, emnm: true, aliyah: true,
  par: true, treeMode: 'cat', cats: null, catMap: {}, watch: [], watchSec: 20, autoIndex: true, justify: true, jaArabic: false, hashem: false, rashi: false, pg: true, fnMode: 'popup', dictClick: false, ctxmenu: true, pairs: {}, synHide: [], synSkipEmpty: true, tabs: null, tabIdx: 0, notes: {}, useIndex: true, cmpIgnore: true, cmpPlene: false, cmpOnly: false, censor: false, flow: false, sync: true,
  mode: {}, sel: {}, bookmarks: [], history: [], overrides: {}, libOpen: true, lastPlace: null
};
/** @type {Reader.Settings} */
let S = Object.assign({}, DEF);
try { Object.assign(S, JSON.parse(localStorage.getItem('ohalei-kedem') || '{}')); } catch(e){}
/* Saving the settings (S) into the window's own storage. Two parts of the program take part, each adding itself from its
   own file once it is ready (a save made while the page still loads goes without them, as it always did):
   SAVE.write – may write in its own way, and says so (true): a desk's window writes only its own desk (55-desks.js)
   SAVE.after – what follows every writing of the user's data: the engine's copy hears of it (98-user-store.js)
   SAVE.off   – nothing is written any more: other settings were loaded, and the page is about to load again (59-settings-backup.js)
   SAVE.failed – how many saves in a row the window's storage refused (0 = the last one was written), and SAVE.told – the
                 user was told of it: a save that fails is never silent (02-save-failed.ts) */
/** @type {{ write: (() => boolean)[], after: (() => void)[], off: boolean, failed: number, told: boolean }} */
const SAVE = { write: [], after: [], off: false, failed: 0, told: false };
function save(){
  if (SAVE.off) return;
  let ok = SAVE.write.some(w => w());
  if (!ok) { try { localStorage.setItem('ohalei-kedem', JSON.stringify(S)); ok = true; } catch(e) { saveFailed(e); } }
  if (ok && SAVE.failed) saveBack();
  for (const a of SAVE.after) a();
}
// how the divine name is shown (הגדרות ← טקסט ← שמות ה׳): '' as written, 'h' ה׳, 'ykvk' יקוק, 'ydvd' ידוד, 'yy' יי;
// S.elokim: אלקים for אלהים. (S.hashem, of older versions, meant ה׳ and אלקים together.)
if (S.hashem === true && S.hashemV == null) { S.hashemV = 'h'; S.elokim = true; }
// older switches (the commentaries' popup) still turn S.hashem on and off: it stands for both together, and is not saved
delete S.hashem;
Object.defineProperty(S, 'hashem', { enumerable: false, configurable: true, get: () => !!(S.hashemV || S.elokim), set: v => { S.hashemV = v ? (S.hashemV || 'h') : ''; S.elokim = !!v; } });
const HASHEM_RE = /י([\u0591-\u05C7]*)ה([\u0591-\u05C7]*)ו([\u0591-\u05C7]*)ה([\u0591-\u05C7]*)(?![א-ת])/g;
function hashemShow(v){
  const m = S.hashemV;
  if (m === 'h') v = v.replace(HASHEM_RE, 'ה\'');
  else if (m === 'yy') v = v.replace(HASHEM_RE, 'יי');
  else if (m === 'ykvk' || m === 'ydvd') { const x = m === 'ykvk' ? 'ק' : 'ד'; v = v.replace(HASHEM_RE, `י$1${x}$2ו$3${x}$4`); }
  if (S.elokim) v = v.replace(/(^|[^א-ת])(ו?[\u0591-\u05C7]*(?:[לבכמה][\u0591-\u05C7]*)?)א([\u0591-\u05C7]*)ל([\u0591-\u05C7]*)ה([\u0591-\u05C7]*)(?=י[\u0591-\u05C7]*[םנהכ])/g, '$1$2א$3ל$4ק$5');
  return v;
}
function applySettings(){
  const r = document.documentElement.style, b = document.body.classList;
  r.setProperty('--fs', S.fs + 'px'); r.setProperty('--cfs', S.cfs + 'px'); r.setProperty('--lh', S.lh);
  r.setProperty('--mgcols', S.mgcols);
  // the books' and the commentaries' fonts: any font of the computer, or those that come with the program (the default)
  const fam = f => `"${String(f).replace(/["\\]/g, '')}"`;
  if (S.font) r.setProperty('--font', `${fam(S.font)},"Noto Serif Hebrew",serif`); else r.removeProperty('--font');
  if (S.cfont) r.setProperty('--cfont', `${fam(S.cfont)},"Frank Ruehl CLM",serif`); else r.removeProperty('--cfont');
  // text with teamim: its own font (Tanakh Eshkolot unless another was chosen), unless turned off (S.tfontOn === false)
  r.setProperty('--tfont', `${fam(S.tfont || 'Tanakh Eshkolot')},var(--font)`); b.toggle('tmfont', S.tfontOn !== false);
  b.toggle('fbold', !!S.fbold); b.toggle('cbold', !!S.cbold);
  // the theme: its own class, and the shared dark rules for the dark themes (38-design.js)
  [...b].filter(c => c.startsWith('theme-')).forEach(c => b.remove(c));
  if (S.theme !== 'light') b.add('theme-' + S.theme);
  if (DARK_THEMES.has(S.theme) && S.theme !== 'dark') b.add('theme-dark');
  b.toggle('novn', !S.vn); b.toggle('nofn', !S.fn); b.toggle('fninline', S.fninline); b.toggle('expandabb', S.abb);
  b.toggle('noemnm', !S.emnm); b.toggle('noaliyah', !S.aliyah); b.toggle('nopar', !S.par);
  b.toggle('justify', S.justify !== false); b.toggle('rashifont', S.rashi); b.toggle('nopg', !S.pg); b.toggle('censor', S.censor);
  eshTanakhApply();   // the Bible of אשכולות: the marks of sheva na / dagesh chazak, its font, the poetic lines (85-eshkolot-tanakh.ts)
  $('#lib').classList.toggle('hidden', !S.libOpen); $('#bLib').classList.toggle('on', S.libOpen);
  b.toggle('fnhide', !!S.fnHide);
  // the frame: the side panel, and the width of the book's page (50-frame.js, 52-frame-settings.js)
  frameApply();
  r.setProperty('--pageW', S.pageW === 'a4' ? '21cm' : S.pageW === 'cm' ? Math.max(8, Math.min(80, +S.pageCm || 21)) + 'cm' : 'none');
  if (YK.frame) ykLookSoon();        // the open lesson tool takes the new theme and fonts (71-yk.js)
  if (WR.frames.size) wrLookAll();   // and so does every book that is being written (78-mine-write.ts)
  tabFsGeneral(); bookFsApply();     // a tab, and a book, with a size of letters of its own keeps it (81-book-view.js)
}

/* ---------------- Hebrew helpers ---------------- */
const HV = {'א':1,'ב':2,'ג':3,'ד':4,'ה':5,'ו':6,'ז':7,'ח':8,'ט':9,'י':10,'כ':20,'ך':20,'ל':30,'מ':40,'ם':40,'נ':50,'ן':50,'ס':60,'ע':70,'פ':80,'ף':80,'צ':90,'ץ':90,'ק':100,'ר':200,'ש':300,'ת':400};
function gem(s){
  s = String(s).replace(/[׳״'"`\s]/g, '');
  if (!s || s.length > 6) return NaN;
  let sum = 0, prev = 1e9;
  for (let i = 0; i < s.length; i++){
    const v = HV[s[i]]; if (!v) return NaN;
    const pair = s.slice(i, i + 2);
    if (!(pair === 'טו' || pair === 'טז') && !(i > 0 && (s.slice(i - 1, i + 1) === 'טו' || s.slice(i - 1, i + 1) === 'טז'))) {
      if (v > prev && !(prev === 400 && v === 400)) return NaN;
    }
    sum += v; prev = v;
  }
  return sum;
}
function heb(n){
  if (!(n > 0)) return String(n);
  let s = '', x = n;
  const T = [[400,'ת'],[300,'ש'],[200,'ר'],[100,'ק'],[90,'צ'],[80,'פ'],[70,'ע'],[60,'ס'],[50,'נ'],[40,'מ'],[30,'ל'],[20,'כ'],[10,'י'],[9,'ט'],[8,'ח'],[7,'ז'],[6,'ו'],[5,'ה'],[4,'ד'],[3,'ג'],[2,'ב'],[1,'א']];
  for (const [v, c] of T) while (x >= v) { if (x === 15) { s += 'טו'; x = 0; break; } if (x === 16) { s += 'טז'; x = 0; break; } s += c; x -= v; }
  return s.length === 1 ? s + '\'' : s.slice(0, -1) + '"' + s.slice(-1);
}
const stripTags = s => String(s).replace(/<[^>]*>/g, '');
const NIKUD_RE = /[ְ-ׇּֿׁׂׅׄ]/g;
const TEAMIM_RE = /[\u0591-\u05AF\u05BD\u05C0\u05C6]/g;
const TEAMIM1 = /[\u0591-\u05AF]/;   // a cantillation mark (not meteg): the text has teamim
const stripAllMarks = s => s.replace(/[֑-ׇ]/g, m => m === '־' ? ' ' : '');
const FINAL = {'ך':'כ','ם':'מ','ן':'נ','ף':'פ','ץ':'צ'};
const ALIAS = {
  'תהילימ':'תהלימ','ישעיה':'ישעיהו','ירמיה':'ירמיהו','עירובינ':'ערובינ','קדושינ':'קידושינ','עוקצימ':'עוקצינ','עקצינ':'עוקצינ',
  'מידות':'מדות','ביכורימ':'בכורימ','נידה':'נדה','מכשירימ':'מכשירינ','דהי':'דברי הימימ','שהש':'שיר השירימ','יחזקל':'יחזקאל',
  'בראשיה':'בראשית','איכא':'איכה','שופטימ':'שופטימ','אבות דרבי נתנ':'אבות דרבי נתנ'
};
const NORM_KEPT = new Map(); // the same names are asked again and again: the answers are kept
function norm(s){
  const kept = NORM_KEPT.get(s); if (kept !== undefined) return kept;
  const asked = s;
  s = stripAllMarks(stripTags(String(s)));
  s = s.replace(/["'׳״`’‘”“]/g, '').replace(/[-–—_,.:;()\[\]{}!?\/\\]/g, ' ').replace(/[ךםןףץ]/g, c => FINAL[c]);
  let t = s.split(/\s+/).filter(Boolean).map(w => ALIAS[w] || w).join(' ');
  for (const k in ALIAS) if (k.includes(' ') && t.includes(k)) t = t.split(k).join(ALIAS[k]);
  t = t.trim();
  if (NORM_KEPT.size > 300000) NORM_KEPT.clear();
  NORM_KEPT.set(asked, t);
  return t;
}
const TANAKH = ['בראשית','שמות','ויקרא','במדבר','דברים','יהושע','שופטים','שמואל א','שמואל ב','מלכים א','מלכים ב','ישעיהו','ירמיהו','יחזקאל','הושע','יואל','עמוס','עבדיה','יונה','מיכה','נחום','חבקוק','צפניה','חגי','זכריה','מלאכי','תהלים','משלי','איוב','שיר השירים','רות','איכה','קהלת','אסתר','דניאל','עזרא','נחמיה','דברי הימים א','דברי הימים ב'];
const TANAKH_N = new Set(TANAKH.map(norm));
const TORAH_N = new Set(TANAKH.slice(0, 5).map(norm));
const PREFIX_WORDS = /^(פרק|פסוק|פסוקים|משנה|משניות|הלכה|הלכות|סימן|סעיף|מזמור|פרשה|פרשת|פיסקא|פסקא|פסקה|אות|מאמר|שער|דף|דבור|דיבור|תשובה|שאלה|מצוה|מצווה|ספר|חלק|עמוד)\s+/;

/* heading -> {kind:'num'|'daf'|'other', val} */
function parseHeading(text){
  let t = stripAllMarks(stripTags(text)).replace(/\s+/g, ' ').trim();
  let m = t.match(/^(?:דף\s+)?([א-ת][א-ת׳״'"]{0,5})\s*([.:])$/);
  if (m) { const g = gem(m[1]); if (g > 0) return {kind:'daf', val: g * 2 + (m[2] === ':' ? 1 : 0)}; }
  m = t.match(/^(?:דף\s+)?([א-ת][א-ת׳״'"]{0,5})\s+(?:עמוד|ע["״'׳]?)\s*([אב])['׳]?$/);
  if (m) { const g = gem(m[1]); if (g > 0) return {kind:'daf', val: g * 2 + (m[2] === 'ב' ? 1 : 0)}; }
  m = t.match(/^(\d+)([ab])$/); if (m) return {kind:'daf', val: +m[1] * 2 + (m[2] === 'b' ? 1 : 0)};
  let t2 = t.replace(/^[\[(]\s*|\s*[\])]$/g, '').replace(PREFIX_WORDS, '').trim();
  const ow = ordinalWords(t2); if (ow) return {kind:'num', val: ow, end: ow};
  const nm = t.replace(/^[\[(]\s*|\s*[\])]$/g, '').match(/^(מסכת|מסכתא|הלכות|ספר|פרשת|סדר)\s+(.{2,60})$/);
  if (nm && !(gem(nm[2]) > 0)) return {kind:'name', val: norm(nm[2]), label: nm[2]};
  m = t2.match(/^([א-ת][א-ת׳״'"]{0,6})(?:\s*[-–]\s*([א-ת׳״'"\d]+))?$/);
  if (m) { const g = gem(m[1]); if (g > 0) { const e2 = m[2] ? (gem(m[2]) || +m[2]) : 0; return {kind:'num', val: g, end: e2 > g ? e2 : g}; } }
  m = t2.match(/^(\d{1,4})(?:\s*[-–]\s*(\d+))?$/); if (m) return {kind:'num', val: +m[1], end: m[2] && +m[2] > +m[1] ? +m[2] : +m[1]};
  return {kind:'other', val: null};
}
const ORD1 = {'ראשון':1,'ראשונה':1,'שני':2,'שנייה':2,'שניה':2,'שלישי':3,'שלישית':3,'שלשי':3,'רביעי':4,'רביעית':4,'חמישי':5,'חמשי':5,'חמישית':5,'שישי':6,'ששי':6,'שישית':6,'שביעי':7,'שביעית':7,'שמיני':8,'שמינית':8,'תשיעי':9,'תשיעית':9,'עשירי':10,'עשירית':10};
const UNITW = {'אחד':1,'אחת':1,'שנים':2,'שתים':2,'שני':2,'שתי':2,'שלשה':3,'שלושה':3,'שלש':3,'שלוש':3,'ארבעה':4,'ארבע':4,'חמשה':5,'חמישה':5,'חמש':5,'ששה':6,'שישה':6,'שש':6,'שבעה':7,'שבע':7,'שמונה':8,'תשעה':9,'תשע':9};
const TENW = {'עשרים':20,'שלשים':30,'שלושים':30,'ארבעים':40,'חמשים':50,'חמישים':50};
function ordinalWords(t){
  const w = stripAllMarks(t).replace(/["'׳״]/g, '').trim().split(/\s+/);
  if (!w.length || w.length > 4) return 0;
  if (w.length === 1 && ORD1[w[0]]) return ORD1[w[0]];
  if (w.length === 1 && TENW[w[0]]) return TENW[w[0]];
  if (w.length === 2 && UNITW[w[0]] && /^(עשר|עשרה)$/.test(w[1])) return 10 + UNITW[w[0]];
  if (w.length === 2 && UNITW[w[0]] && /^ו/.test(w[1]) && TENW[w[1].slice(1)]) return TENW[w[1].slice(1)] + UNITW[w[0]];
  if (w.length === 2 && TENW[w[0]] && /^ו/.test(w[1]) && UNITW[w[1].slice(1)]) return TENW[w[0]] + UNITW[w[1].slice(1)];
  if (w.length === 3 && TENW[w[0]] && w[1] === 'ו' && UNITW[w[2]]) return TENW[w[0]] + UNITW[w[2]];
  return 0;
}

/* ---------------- IndexedDB ---------------- */
const CACHE_STORES = new Set(['idx', 'bloom', 'conv']);
const IDB = {
  db: null,
  cdb: null,
  // index + converted texts live in a separate database, so the older version of the program keeps working unchanged
  async open(st){ if (st && CACHE_STORES.has(st)) return this.openC(); return this.open0(); },
  async openC(){ if (this.cdb) return this.cdb; this.cdb = await new Promise((res, rej) => { const r = indexedDB.open('ohalei-kedem-cache', 1); r.onupgradeneeded = () => { const d = r.result; for (const st of CACHE_STORES) if (!d.objectStoreNames.contains(st)) d.createObjectStore(st); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); return this.cdb; },
  async open0(){ if (this.db) return this.db; this.db = await new Promise((res, rej) => { const r = indexedDB.open('ohalei-kedem', 3); r.onupgradeneeded = () => { const d = r.result; for (const st of ['kv', 'idx', 'files']) if (!d.objectStoreNames.contains(st)) d.createObjectStore(st); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); return this.db; },
  async get(k){ try { const db = await this.open(); return await new Promise((res) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); } catch(e){ return undefined; } },
  async set(k, v){ return this.put('kv', k, v); },
  async getFrom(st, k){ try { const db = await this.open(st); return await new Promise((res) => { const r = db.transaction(st).objectStore(st).get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); } catch(e){ return undefined; } },
  async keys(st){ try { const db = await this.open(st); return await new Promise((res) => { const r = db.transaction(st).objectStore(st).getAllKeys(); r.onsuccess = () => res(r.result || []); r.onerror = () => res([]); }); } catch(e){ return []; } },
  async put(st, k, v){ try { const db = await this.open(st); await new Promise((res) => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(v, k); tx.oncomplete = res; tx.onerror = res; }); } catch(e){} },
  async del(st, k){ try { const db = await this.open(st); await new Promise((res) => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).delete(k); tx.oncomplete = res; tx.onerror = res; }); } catch(e){} },
  async clear(st){ try { const db = await this.open(st); await new Promise((res) => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).clear(); tx.oncomplete = res; tx.onerror = res; }); } catch(e){} }
};

/* ---------------- Library ---------------- */
/** @type {Reader.Library} */
const LIB = { roots: [], files: [], byPath: new Map(), keyMap: new Map(), shortMap: new Map(), titleMap: new Map(), ready: false, tree: null };
const SUPPORTED = /\.(txt|docx|doc|odt|pdf|json)$/i;

/** the title of a text file: its first <h1>. The engine reads the beginnings of a folder's files with the folder (fs_heads, walkHandle) */
async function readTitle(file){
  const h1 = head => { const m = (head || '').match(/<h1[^>]*>([\s\S]*?)<\/h1>/i); return m ? stripTags(m[1]).trim() : ''; };
  if (file && file.head !== undefined) return h1(file.head);
  if (file && file.cloud) return '';
  // anything else: give it 6 seconds at most
  return Promise.race([file.slice(0, 1500).text().then(h1), new Promise(r => setTimeout(() => r(''), 6000))]);
}
/** the files of places the engine's scan does not list (scanRaw, 49-library-scan.js): an Otzaria database, books added to the
    program, and every place when that scan fails; a folder is then listed by walkHandle, the packs by packRootEntries
    @param {{keepRaw?: boolean}} opts
    @param {Reader.Root[]} roots
    @returns {Promise<Reader.RawFile[]>} */
async function scanByWalk(opts, roots){
  /** @type {Reader.RawFile[]} */
  const raw = [];
  for (const r of roots) {
    if (opts.keepRaw && r.raw) { raw.push(...r.raw); continue; } // unchanged folders are not walked again
    /** @type {Reader.RawFile[]} */
    const part = [];
    try {
      if (r.pack) await packRootEntries(r, part);
      else if (r.handle && r.handle.kind === 'file') await dbRootEntries(r, part);
      else if (r.handle) await walkHandle(r.handle, r.name, part);
    } catch(e) { console.warn('scan failed', r.name, e); toast('לא ניתן לקרוא את התיקייה ' + r.name); }
    for (const x of part) x.mine = r.mine !== false;
    r.raw = part; raw.push(...part);
  }
  return raw;
}
async function scanLibrary(opts = {}){
  setProg(2); $('#libstat').textContent = 'סורק את התיקיות…';
  const raw = await scanRaw(opts);
  const cache = (await IDB.get('titles')) || {}; let cacheNew = false;
  /** @type {Reader.Book[]} */
  const files = [];
  let i = 0;
  for (const f of raw) {
    i++;
    if (i % 50 === 0) { setProg(2 + 90 * i / raw.length); $('#libstat').textContent = `קורא כותרות ${i}/${raw.length}…`; await maybeYield(); }
    if (JUNK.test(f.name)) continue; // Word lock files (~$…), temp files, install logs
    const ext = (f.name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
    const parts = f.path.split('/');
    /** @type {Reader.Book} */
    const rec = { path: f.path, name: f.name.replace(/\.[^.]+$/, ''), ext, dirs: parts.slice(0, -1), getFile: f.getFile, supported: SUPPORTED.test(f.name), title: '', mine: f.mine !== false, cloud: !!f.cloud };
    if (f.g != null) rec.g = f.g;
    if (rec.supported && f.db) { rec.size = f.size; rec.mtime = f.mtime; rec.title = f.title; rec.db = true; rec.dbPath = f.dbPath; rec.dbId = f.dbId; rec.dbLines = f.dbLines; if (f.author) rec._author = f.author; if (f.pack) { rec.pack = f.pack; rec.packCat = f.packCat; rec.ord = f.ord; const dup = ' (' + f.pack.id + ')'; if (rec.name.endsWith(dup)) rec.name = rec.name.slice(0, -dup.length); } } // a pack book of the same name as another in its folder (another edition) has its id in its path, never in its name
    else if (rec.supported && f.g != null) { rec.size = f.size; rec.mtime = f.mtime; rec.title = ext === 'txt' ? f.title || '' : rec.name; } // read by the engine (lib_scan)
    else if (rec.supported) {
      try {
        const file = await f.getFile();
        rec.size = file.size; rec.mtime = file.lastModified;
        const ck = f.path + '|' + file.size + '|' + file.lastModified;
        if (cache[ck] !== undefined) rec.title = cache[ck];
        else { rec.title = ext === 'txt' ? await readTitle(file) : rec.name; cache[ck] = rec.title; cacheNew = true; }
      } catch(e) { rec.supported = false; }
    }
    mineMetaOn(rec); // the name and the author the user gave a book of his own (74-mine-books.ts)
    files.push(rec);
  }
  if (cacheNew) IDB.set('titles', cache);
  files.sort((a, b) => a.path.localeCompare(b.path, 'he'));
  files.forEach((f, idx) => f.id = idx);
  const was = LIB.files;
  LIB.files = files; LIB.byPath = new Map(files.map(f => [f.path, f]));
  libRenumber(was); // a book's number is its place in this list: what was kept by number goes with its book (09-renumber.ts)
  await prepareLinks();
  buildLinks();
  await datesFetch();
  buildSynIndex();
  buildTree();
  LIB.ready = true;
  setProg(0);
  updateLibStat();
}

/* ---------------- automatic linking ---------------- */
function tokensOf(s){ return norm(s).split(' ').filter(Boolean); }
/** no answer from the engine: the books stand alone (no automatic links) until it answers */
function linkCoreNone(F){
  for (const f of F) { f.target = null; f.role = null; f.label = ''; f.group = ''; f.children = []; f.versions = []; f.title = f.title || f.name; f.coll = null; f.commRoot = -1; f.commish = false; }
}
function buildLinks(){
  const F = LIB.files.filter(f => f.supported);
  LIB.keyMap = new Map(); LIB.shortMap = new Map(); LIB.titleMap = new Map();
  if (!linkCoreEngine(F)) linkCoreNone(F);
  // user overrides
  for (const [path, tp] of Object.entries(S.overrides || {})) {
    const f = LIB.byPath.get(path); if (!f) continue;
    if (!tp) { f.target = null; f.role = null; continue; }
    const t = LIB.byPath.get(tp.path); if (!t) continue;
    f.target = t.id; f.role = tp.role || f.role || 'comm'; if (tp.label) f.label = tp.label; if (!f.label) f.label = f.title; f.group = f.group || 'קישורים ידניים';
  }
  for (const f of F) { f.children = []; f.versions = []; }
  for (const f of F) if (f.target != null && f.role !== 'version') LIB.files[f.target].children.push(f.id);
  for (const f of F) if (f.target != null && f.role === 'version') LIB.files[f.target].versions.push(f.id);
  // disambiguate duplicate labels under the same target
  for (const f of F) {
    const seen = new Map();
    for (const id of f.children.concat(f.versions)) {
      const c = LIB.files[id]; const k = norm(c.label);
      if (seen.has(k)) { c.label += ' · ' + (c.dirs[1] || ''); if (seen.has(norm(c.label))) c.label += ' · ' + (c.dirs[c.dirs.length - 1] || ''); if (norm(c.label) === k) c.label += ' ' + c.id; }
      seen.set(norm(c.label), 1);
    }
  }
  // Otzaria's commentaries on their books, as the engine matched them (45-library-engine.js)
  try { otzAugment(); } catch(e) { console.warn('otzAugment', e); }
  // a book of the canon is no one's commentary (34-clean-look.js), and an edition beside its main book is a book of its
  // own (edTwin); both stay among the main book's versions
  for (const f of LIB.files) {
    if (f.target == null || !(isCanonBase(f) || edTwin(f))) continue;
    const t = LIB.files[f.target]; if (t) t.children = (t.children || []).filter(x => x !== f.id);
    f.target = null; f.role = undefined; f.otz = false;
  }
  CORPB.files = null; // the lists of corpBooks depend on the links (34-clean-look.js)
}

/** An edition of a book in the same folder under the same name (a private pool's copy beside Otzaria's, one row of the
    list with a choice of edition, 84-editions.js): the engine names it a version of the main book, but it is a book
    of its own (the owner's rule, Dec 2026). It is opened, clicked and searched as itself, with its own pack's
    commentaries, never sent on to the main book.
    @param {Reader.Book} f */
function edTwin(f){
  const t = f.role === 'version' && f.target != null ? LIB.files[f.target] : null;
  return !!t && norm(t.title || t.name) === norm(f.title || f.name) && t.dirs.length === f.dirs.length && t.dirs.every((d, i) => d === f.dirs[i]);
}

/* ---------------- book parsing ---------------- */
const CACHE = new Map(); // id -> parsed
/** a book ready to show. `o.quiet` = opened only as a commentary beside another book: its citations and its own line links
    are asked for when it is opened itself */
async function loadBook(id, o){
  let b = CACHE.get(id);
  if (b) { CACHE.delete(id); CACHE.set(id, b); }
  else {
    const f = LIB.files[id];
    b = await bookData(f);
    if (LIB.files[id] === f) { // (after a scan that ended meanwhile the number may be another book's: then it is not kept under it)
      CACHE.set(id, b);
      let total = 0; for (const x of CACHE.values()) total += x.size;
      for (const [k, x] of CACHE) { if (total < 60e6 || CACHE.size < 4) break; if (k !== id) { CACHE.delete(k); total -= x.size; } }
    }
  }
  // the places that cite it come in the background, never waited for (refs_to may take seconds for a book of the Torah);
  // the view of many texts, which counts them under the windows, is drawn again when they come (47-cited-engine.js)
  if (!(o && o.quiet)) {
    const f = LIB.files[id]; const first = !(f && CITED.has(f.path));
    citedLoad(f).then(() => { if (first && MG.f === f && $('#mg2')) mgCommsSoon(); }, e => console.warn('cited', e));
  }
  // a commentary is mapped onto its base text as soon as it is opened (the base text is open first; 48-map-engine.js)
  const t = b && b.meta && b.meta.target;
  if (t != null && CACHE.has(t)) { try { await BOOKENG.mapFetch(b, CACHE.get(t)); } catch(e) { console.warn('map', e); } }
  if (!(o && o.quiet)) try { await BOOKENG.otzLines(b); } catch(e) { console.warn('otz lines', e); }
  return b;
}
function lineKey(b, e){ if (e.h || !e.addr || e.addr.length < b.depth || b.depth === 0) return null; return e.addr.slice(0, b.depth).join('.') + '#' + e.ord; }
function unitIndexOfEntry(b, idx){ let lo = 0, hi = b.units.length - 1, r = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (b.units[m].start <= idx) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
function rawToEntry(b, raw){ let best = 0; for (let i = 0; i < b.E.length; i++) { if (b.E[i].raw <= raw) best = i; else break; } return best; }

/* ---------------- HTML rendering of a line ---------------- */
const ALLOWED = new Set(['B','I','U','EM','STRONG','BIG','SMALL','SUP','SUB','SPAN','BR','ABB','OPENABB','EMNM','ALIYAH','DIV','CENSORED','UNCENSORED','DOTS','FONT','S','STRIKE','Q','CITE','A','MARK','P','UL','OL','LI','TABLE','TR','TD','TH','TBODY','HR','CODE','PRE','BLOCKQUOTE']);
const tpl = document.createElement('template');
/* references written in the text, like (בראשית א׳:ג׳), (שמות כ״ה, ח) or (בבלי ביצה ב.): the engine finds them and
   resolves them to the library's books (refs.rs) when a book is opened (book_open → refs); the window links a bracket
   only when its text is one of them */
const REFS = new Map();   // a reference's text, with its brackets, as written → [path, u, v]
function refsAdd(list){
  if (!list || !list.length) return;
  if (REFS.size > 200000) REFS.clear();
  for (const [t, p, u, v] of list) REFS.set(t, [p, u, v]);
}
// after a scan the library's names may have changed: the references of the books already open are asked for again
function refsRefresh(){
  for (const b of CACHE.values()) { const src = b && b.meta && BOOKENG.src(b.meta); if (src) DESK.call('book_refs', src).then(r => refsAdd(r.refs)).catch(() => {}); }
}
function linkifyText(node){
  if (!REFS.size) return;
  const s = node.nodeValue; let k = s.indexOf('('); if (k < 0) return;
  let last = 0, frag = null;
  while (k >= 0) {
    const j = s.indexOf(')', k); if (j < 0) break;
    const k2 = s.lastIndexOf('(', j);   // a reference has no bracket inside it
    const r = REFS.get(s.slice(k2, j + 1)), f = r && LIB.byPath.get(r[0]);
    if (f) {
      frag = frag || document.createDocumentFragment();
      frag.appendChild(document.createTextNode(s.slice(last, k2)));
      const a = document.createElement('a'); a.className = 'ref'; a.textContent = s.slice(k2, j + 1);
      a.dataset.id = f.id; a.dataset.u = r[1]; if (r[2]) a.dataset.v = r[2];
      frag.appendChild(a); last = j + 1;
    }
    k = s.indexOf('(', j + 1);
  }
  if (frag) { frag.appendChild(document.createTextNode(s.slice(last))); node.parentNode.replaceChild(frag, node); }
}
// a line's own number written at its start, "(א)", is marked (`span.vnt`), so it may be drawn smaller than the text
// (the Bible of אשכולות: shell.html, body.eshtnk)
const VNT_LEAD = /^(\s*(?:<[^>]+>\s*)*)(\([א-ת׳'"״]{1,4}\))/;
// a commentary's line that begins with the place it is on, "{א, ג}" (תורת הגאונים): marked `span.vref`, and not
// shown where the line already stands beside that verse (the commentaries' windows, frame.css)
const VREF_LEAD = /^(\s*(?:<[^>]+>\s*)*)(\{[א-ת׳'"״]{1,4}, ?[א-ת׳'"״]{1,4}\})/;
/** a note's mark as it is written for the reader: its letters alone, without the geresh (the owner's wish) */
function fnMk(t){ return String(t || '').replace(/[׳״'"]/g, ''); }
function render(html, opt = {}){
  const c0 = html.charCodeAt(0);
  if (c0 === 40 || c0 === 60) html = html.replace(VNT_LEAD, '$1<span class="vnt">$2</span>');
  if (c0 === 123 || c0 === 60) html = html.replace(VREF_LEAD, '$1<span class="vref">$2</span>');
  if (html.indexOf('{מ:') >= 0) html = html.replace(/\{מ:פסק\}/g, ' ׀ ').replace(/\{מ:([^}]*)\}/g, '<small class="mnote" title="הערת מסורה">($1)</small>');
  // a poetic line's mark that a library built before Dec 29 2026 put after the bracket that opens the line: (נודו) [נוּדִי]
  if (html.indexOf('(<span class="mam-r') >= 0 || html.indexOf('[<span class="mam-r') >= 0) html = html.replace(/([(\[])(<span class="mam-r\d"><\/span>)/g, '$2$1');
  // the maqaf that joins two words is part of the cantillation (the owner's rule): it is hidden with it, a space in its place
  const maqaf = !S.teamim && TEAMIM1.test(html);
  // a weekday's reading is written "[לוי]" in the source: the label has a frame of its own, so the brackets go (the owner's wish)
  // (a petucha / setuma: its text stays for a copy, unseen; the letter is drawn by the style at the size of its place)
  if (html.indexOf('mam-spi-') >= 0) html = html.replace(/(<span class="mam-spi-(?:pe|samekh)">)([^<]*)(<\/span>)/g, '$1<i>$2</i>$3');
  if (html.indexOf('mam-aliyah') >= 0) html = html.replace(/(class="mam-aliyah" data-a=")\[([^"\]]*)\]/g, '$1$2');
  tpl.innerHTML = html;
  const walk = (el) => {
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 1) {
        const tag = n.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'LINK' || tag === 'META' || tag === 'IMG' || tag === 'H1' && opt.noH1) { n.remove(); continue; }
        for (const at of Array.from(n.attributes)) { const an = at.name.toLowerCase(); if (an.startsWith('on') || an === 'style' && /url\(/i.test(at.value) || an === 'href' && !(tag === 'A' && /^https?:\/\//i.test(at.value)) || an === 'src') n.removeAttribute(at.name); else if (!S.nikud && (an === 'data-o' || an === 'data-c')) n.setAttribute(at.name, at.value.replace(NIKUD_RE, '')); }   // the words a setting shows in their place (85-eshkolot-shas.ts)
        if (!ALLOWED.has(tag) && !/^H[1-6]$/.test(tag)) { /* unknown tags are kept as inline containers */ }
        walk(n);
      } else if (n.nodeType === 3) {
        let v = n.nodeValue;
        if (!S.teamim) v = v.replace(TEAMIM_RE, '');
        if (maqaf) v = v.replace(/\u05BE\s*/g, ' ');
        if (!S.nikud) v = v.replace(NIKUD_RE, '');
        if (S.hashemV || S.elokim) v = hashemShow(v);
        if (opt.hl) v = v; // highlighting is done after
        n.nodeValue = v;
        // text with teamim gets its own font (S.tfont, body.tmfont): its element is marked, or the text wrapped when it has none
        if (S.teamim && TEAMIM1.test(v)) {
          const p = n.parentNode;
          if (p && p.nodeType === 1) p.classList.add('tm');
          else if (p) { const sp = document.createElement('span'); sp.className = 'tm'; p.insertBefore(sp, n); sp.appendChild(n); }
        }
        if (opt.links !== false) linkifyText(n);
      }
    }
  };
  walk(tpl.content);
  if (html.includes('<table class="wt')) tablesDraw(tpl.content);   // a table of the user's Word file (45-book-rich.ts)
  if (opt.hl) highlightIn(tpl.content, opt.hl);
  // the punctuation marks hidden (the setting): out of the text shown, never out of the book (81-book-view.js)
  let out = S.punct === false ? punctStrip(tpl.innerHTML) : tpl.innerHTML;
  // the commentaries' marks hidden (the setting; 83-look-menu.ts)
  // a note's mark in the text is its letters alone, without the geresh (the owner's wish); the geresh stays in the
  // mark's text, hidden, as the mark is found by its text
  if (out.includes('footnote-marker')) out = out.replace(/(<sup class="footnote-marker"[^>]*>)([^<]*)(?=<\/sup>)/g, (m, a, t) => a + t.replace(/[׳״'"]/g, '<span class="fng">$&</span>'));
  return S.refMarks === false ? refMarksStrip(out) : out;
}
function highlightIn(root, q){
  // a search result: each word it found, marked as the find bar marks (94-find-bar.ts)
  // (words found side by side are one mark, with the space between them: marksJoin, 93-search-results.ts)
  if (q.words) { for (const w of q.words) highlightIn(root, { text: w, opts: Object.assign({ whole: true }, q.opts), cls: 'fbm' }); marksJoin(root); return; }
  const re = makeSearchRe(q.text, q.opts); if (!re) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = []; while (tw.nextNode()) nodes.push(tw.currentNode);
  for (const n of nodes) {
    const s = n.nodeValue; const base = q.opts.ignoreMarks ? stripAllMarksKeepLen(s) : s;
    re.lastIndex = 0; let m, last = 0, frag = null;
    while ((m = re.exec(base))) { if (!m[0].length) { re.lastIndex++; continue; } frag = frag || document.createDocumentFragment(); frag.appendChild(document.createTextNode(s.slice(last, m.index))); const mk = document.createElement('mark'); if (q.cls) mk.className = q.cls; mk.textContent = s.slice(m.index, m.index + m[0].length); frag.appendChild(mk); last = m.index + m[0].length; }
    if (frag) { frag.appendChild(document.createTextNode(s.slice(last))); n.parentNode.replaceChild(frag, n); }
  }
}
// marks replaced by a placeholder that the regex skips, so offsets stay aligned
function stripAllMarksKeepLen(s){ return s.replace(/[֑-ׇ]/g, m => m === '־' ? ' ' : '​'); }

/* ---------------- state / routing ---------------- */
/** @type {Reader.View} */
const ST = { bookId: null, unit: 0, sel: null, mode: 'mg', hl: null, line: null, loadingToken: 0, lastBook: null };
/** @param {Reader.Book} f */
function corpusOf(f){ if (TANAKH_N.has(norm(f.name)) || TANAKH_N.has(norm(f.title))) return 'תנך'; return f.coll || (f.dirs[1] || f.dirs[0] || 'כללי'); }
/** the address of the place shown, as `route` read it or as the view wrote it since (`placeKeep`) */
let PLACE_AT = '';
/** The address already names another place, asked for by `go`, a link or the back button, and it is not shown yet (route
    runs a moment later): what the view of the place that is left still writes to the address (a line reached by
    scrolling) would lead back to it. */
function placeWaits(){ return location.hash !== PLACE_AT; }
/** The view says where it is now: the address changes and nothing is opened.
    @param {string} h */
function placeKeep(h){ history.replaceState(null, '', h); PLACE_AT = location.hash; }
/* To a place: its parameters become the address (#p=…&u=…), and route shows it. */
function go(params, push = true){
  const tab = tabGoFrom();          // the tab that is left keeps its spot (86-tab-place.js)
  if (!srchGo(params)) {            // every way that opened the search page opens the search panel (57-search-pane.js)
    const h = '#' + Object.entries(params).filter(([k, v]) => v != null && v !== '').map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    if (push) { if ((location.hash || '#') === h) route(); else location.hash = h; } else { placeKeep(h); route(); }
  }
  tabGoTo(tab, params);             // a tab come back to is put at its spot, once the view is drawn
}
/** the place the address names
    @returns {Reader.Place} */
function parseHash(){ const o = {}; location.hash.slice(1).split('&').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); }); return o; }
async function route(){
  PLACE_AT = location.hash;
  const p = parseHash();
  for (let i = TABVIEWS.length - 1; i >= 0; i--) { const v = TABVIEWS[i]; if (v.leave && !p[v.key]) v.leave(); }   // a tool's own page is left (10-navigation.js)
  if (p.p && LIB.byPath) { const f = LIB.byPath.get(p.p); if (f) ST.lastBook = f.id; }   // the last book a place named (the gematria can search it)
  if (!LIB.ready) return;
  pdfTeardown();
  if (ST.hl && ST.hl.path !== p.p) ST.hl = null;
  if (p.search) { ST.bookId = null; markTree(); const run = SRCH.pendingRun; SRCH.pendingRun = false; renderSearchPage(run); syncTab(); return; }
  if (p.guide) { ST.bookId = null; markTree(); renderGuide(p.guide); syncTab(); return; }
  if (p.libpage) { ST.bookId = null; markTree(); renderLibPage(); syncTab(); return; }
  if (p.find) { ST.bookId = null; markTree(); renderFind(); syncTab(); return; }
  if (p.sec) { ST.bookId = null; markTree(); renderSection(p.sec); syncTab(); return; }
  if (p.editor) { go({}, false); return; } // (the edition editor was removed: an old tab of it shows the home page)
  if (!p.p) { ST.bookId = null; renderHome(); return; }
  const f = LIB.byPath.get(p.p);
  if (!f) { renderHome('הספר לא נמצא בספרייה: ' + p.p); return; }
  if ($('#panel').classList.contains('open') && $('#panel').dataset.book !== String(f.id) && $('.vcpanel, .toc', $('#panelbody'))) closePanel();
  ST.bookId = f.id; ST.unit = +p.u || 0; ST.sel = p.k || null; ST.line = p.l != null ? +p.l : null;
  // a PDF opens as its pages, always; its OCR text only when asked for by its own button (ocr=1 in the place)
  ST.mode = f.ext === 'pdf' && !p.ocr ? 'pdf' : (p.m || S.mode[corpusOf(f)] || 'mg');
  if (ST.mode === 'pdf' && f.ext !== 'pdf') ST.mode = S.mode[corpusOf(f)] || 'mg';
  // the old views' names, in links and history kept from earlier versions
  if (ST.mode === 'mgv') ST.mode = 'mg'; else if (ST.mode === 'verse') ST.mode = 'one';
  // "source and translation" belongs to a book that has a paired book; it is never the default of other books
  if (!p.m && (ST.mode === 'par' || ST.mode === 'syn') && !(ST.mode === 'par' && pairOf(f))) ST.mode = 'mg';
  ST.pg = p.pg != null ? +p.pg : null;
  await showBook(!!p.m);
}
function place(extra = {}){ const f = LIB.files[ST.bookId]; return Object.assign({ p: f.path, u: ST.unit, m: ST.mode, k: ST.sel, pg: ST.mode === 'pdf' && ST.pg ? ST.pg : null, ocr: f.ext === 'pdf' && ST.mode !== 'pdf' ? 1 : null }, extra); }

/* ---------------- views ---------------- */
function setProg(p){ $('#prog').style.width = p ? p + '%' : '0'; }

// `asked`: the view was asked for by name, and is not only the usual one
async function showBook(asked = true){
  const token = ++ST.loadingToken;
  const f = LIB.files[ST.bookId];
  markTree(f);
  if (lockOn(f)) { lockShow(f); return; }   // a book only Otzaria's library opens (85-locks.ts)
  if (ST.mode === 'pdf' && f.ext === 'pdf') { await renderPdfView(f, token); if (ST.mode === 'pdf') tourOffer('pdf', 1200); return; } // the original document, page by page
  // a book already in memory (the next chapter) is drawn at once, without a "loading" flash
  if (!CACHE.has(f.id)) $('#view').innerHTML = `<div id="content"><div class="loading">טוען את ${esc(f.title)}…</div></div>`;
  let b;
  try { b = await loadBook(f.id); } catch(e) { $('#view').innerHTML = `<div id="content"><div class="notice">שגיאה בקריאת הקובץ: ${esc(e.message)}</div></div>`; return; }
  if (token !== ST.loadingToken) return;
  if (ST.line != null) { const ei = rawToEntry(b, ST.line); ST.unit = unitIndexOfEntry(b, ei); }
  if (ST.unit >= b.units.length) ST.unit = b.units.length - 1;
  if (ST.unit < 0) ST.unit = 0;
  const hasMG = (b.depth > 0 && (commKids(f).length || synInfoFor(f, b, b.units[Math.min(ST.unit, b.units.length - 1)]))) || bookHasNotes(b) || (b.depth > 0 && (glossOn(f).length > 0 || !!baseOf(f))); // bookHasNotes: 82-mg-view.js
  // a commentary with commentaries of its own (85-gloss-links.ts) opens as it always did, as text, until one of them is chosen
  // (and so one whose other text is only the text it was written on, 85-base-beside.ts)
  if (!asked && ST.mode === 'mg' && !f.children.length && !f.versions.length && (glossOn(f).length || baseOf(f)) && !mgSelKids(f, b).some(k => !baseIs(k, f)) && !bookHasNotes(b)) ST.mode = 'plain';
  if (ST.mode === 'cmp') ST.mode = S.mode[corpusOf(f)] || 'mg';   // a place kept by an older version: the comparison is a tool now (86-compare-tool.ts)
  if (!hasMG && !['plain', 'par', 'syn'].includes(ST.mode)) ST.mode = 'plain';
  pushHistory(f, b);
  renderBar(f, b, hasMG);
  if (ST.mode === 'plain') renderPlain(f, b);
  else if (ST.mode === 'par') await renderPar(f, b, token);
  else if (ST.mode === 'syn') await renderSyn(f, b, token);
  else await renderMG(f, b, token);
  if (token === ST.loadingToken) { umLater(); footnotesToBottom($('#content')); if (ST.mode === 'plain') plainRunStart(b); }   // umLater: the user's notes and highlights (75-mine-marks.ts)
  S.lastPlace = place(); save(); syncTab();
}
/** @param {Reader.Book} f */
function pushHistory(f, b){
  const u = b.units[ST.unit]; const label = u ? unitName(b, ST.unit) : '';
  let params = place(); delete params.k;
  // the text of a PDF: the history reopens the book itself, at the page of that place
  if (f.ext === 'pdf') { const pg = u && /^\d+$/.test(String(u.val)) ? +u.val : pdfPageOfUnitTitle(u); params = { p: f.path, m: 'pdf', pg: pg || 1 }; }
  S.history = (S.history || []).filter(h => !(h.params.p === params.p && h.params.u == params.u));
  S.history.unshift({ title: f.title, label, params, t: Date.now() });
  S.history = S.history.slice(0, histMax());
}
/** how many places the history keeps: the user's choice in the settings (`S.histMax`), 60 by default, at most 200 */
function histMax(){ const n = +S.histMax; return n >= 10 ? Math.min(200, n) : 60; }
function unitOptions(b){ return b.units.map((u, i) => `<option value="${i}" ${i === ST.unit ? 'selected' : ''}>${esc(u.title || ('חלק ' + heb(i + 1)))}</option>`).join(''); }
/** The buttons of the book shown. They are made as one bar (barBuild) and then put where they are seen; each part is
   written in its own file, and runs in this order.
    @param {Reader.Book} f */
function renderBar(f, b, hasMG){
  const t0 = $('#nvTools'); if (t0) t0.innerHTML = '';   // the row's old buttons go first: the parts find their buttons by id (#bMore5 …)
  barBuild(f, b);                 // every button, in the bar #bar
  barShort(f, b, hasMG);          // few of them stay, the rest go under ⋯ (34-clean-look.js)
  barNotes(f, b);                 // notes shown or hidden (34-clean-look.js)
  barPdfBack(f, b);               // the OCR text of a PDF book: the way back to its pages (35-pdf-priority.js)
  barToRow(f, b);                 // all of it into the row under the tabs, beside the breadcrumb (51-navrow.js)
  grBarButton(f, b);              // נוסחאות (76-garsinan.js)
  sgBarButton(f, b);              // מבנה הסוגיה, and its side panel (88-sugya.ts)
  mgBarViews(f, b, hasMG);        // the views טקסט / מפרשים, and the menu of niqqud and notes (82-mg-view.js)
  bmBarMenu(f);                   // the menu ⋯ as the owner designed it (83-book-menu.js)
  if (ST.mode !== 'pdf') tourOffer('book', 1200);   // the first book opened: the short tour (87-tour.js)
}
/** @param {Reader.Book} f */
function barBuild(f, b){
  const parent = f.target != null ? LIB.files[f.target] : null;
  let parsha = '';
  if (TORAH_N.has(norm(f.name)) || TORAH_N.has(norm(f.title))) {
    if (!b.parsha) { b.parsha = []; b.E.forEach((e, i) => { if (!e.h) { const m = e.html.match(/<aliyah>\{(פרשת [^}]+)\}<\/aliyah>/); if (m) b.parsha.push({ name: m[1], i, u: unitIndexOfEntry(b, i), k: lineKey(b, e) }); } }); }
    if (b.parsha.length) parsha = `<select id="selParsha" title="פרשה"><option value="">פרשה…</option>${b.parsha.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('')}</select>`;
  }
  const bar = document.createElement('div'); bar.id = 'bar';
  bar.innerHTML = `<span class="title">${esc(f.title)}</span>
    <button class="bt" id="uPrev" title="הקודם (→)">‹ הקודם</button>
    <select id="selUnit">${unitOptions(b)}</select>
    <button class="bt" id="uNext" title="הבא (←)">הבא ›</button>
    ${parsha}
    <span class="grow"></span>
    <button class="bt" id="bCmp5" title="החלק הזה מול טקסט אחר מהספרייה, וההבדלים מסומנים">השוואת נוסחים</button>
    <button class="bt ${ST.mode==='par'?'on':''}" data-mode="par" title="מקור ותרגום זה מול זה (למשל ערבית ועברית)">מקור ותרגום</button>
    ${synInfoFor(f, b, b.units[ST.unit]) || grBookOk(f, b) || (SYN.size && (f.coll === 'בבלי' || /משנה תורה|רמב/.test(f.path))) ? `<button class="bt ${ST.mode==='syn'?'on':''}" data-mode="syn" title="כתבי יד ודפוסים – סינופסיס">כ"י</button>` : ''}
    ${parent ? `<button class="bt" id="bParent" title="חזרה לספר הראשי שעליו נכתב הפירוש (M)">${esc(parent.title)}</button>` : ''}
    <button class="bt" id="bPrevBook" title="הספר הקודם בסדרה (Ctrl+→)">ספר קודם</button><button class="bt" id="bNextBook" title="הספר הבא בסדרה (Ctrl+←)">ספר הבא</button>
    <button class="bt" id="bNav" title="ניווט מהיר: ספר ← פרק ← פסוק (G)">${ICON('compass')}</button>
    <button class="bt" id="bToc" title="תוכן עניינים">תוכן</button>
    <button class="bt" id="bFind" title="חיפוש בספר זה">בספר</button>
    <button class="bt" id="bPrint" title="הדפסה">${ICON('printer')}</button>`;
  $('#view').innerHTML = ''; $('#view').appendChild(bar);
  const c = document.createElement('div'); c.id = 'content'; $('#view').appendChild(c);
  $('#selUnit').onchange = e => go(place({ u: +e.target.value, k: null }));
  $('#uPrev').onclick = () => stepUnit(-1); $('#uNext').onclick = () => stepUnit(1);
  if ($('#selParsha')) $('#selParsha').onchange = e => { const p = b.parsha[+e.target.value]; if (p) go(place({ u: p.u, k: p.k })); };
  $$('[data-mode]', bar).forEach(x => x.onclick = () => { ST.mode = x.dataset.mode; if (!['par', 'syn'].includes(ST.mode)) S.mode[corpusOf(f)] = ST.mode; save(); go(place({ m: ST.mode })); });
  if ($('#bParent')) $('#bParent').onclick = () => openParentAt(f, b);
  $('#bCmp5').onclick = () => cmptFromBook(f);
  $('#bToc').onclick = () => openToc(f, b);
  $('#bPrevBook').onclick = () => stepBook(-1); $('#bNextBook').onclick = () => stepBook(1);
  $('#bNav').onclick = () => basePanel();
  bar.insertAdjacentHTML('beforeend', breadcrumbsHtml(f, b)); wireCrumbs(f);
  $('#bFind').onclick = () => findOpen();   // the bar over the page (94-find-bar.ts)
  $('#bPrint').onclick = () => printHere();
}
function stepUnit(d){ if (ST.mode === 'pdf' && $('.pdfv')) { pdfGoPage(pdfStepPage(d)); return; } const b = CACHE.get(ST.bookId); if (!b) return; const u = (d > 0 && !ST.unit && unitFront(b) ? 1 : ST.unit) + d; if (u < 0 || u >= b.units.length) return; go(place({ u, k: null, l: null })); $('#main').scrollTop = 0; }

/* commentators selection */
/* The name a commentary is kept by in the user's choices (which are shown, their order and places): one name in every
   part of a work, also where a library without a list of its commentaries (okcore bases.rs) names it by its folders —
   "כסף משנה (ספר מדע)", "תרגום תורה (אונקלוס)", "פשיטתא (נביאים)". */
/** @param {string} label */
function comKey(label){
  return norm(label).replace(/ ספר (?:המדע|מדע|אהבה|זמנימ|נשימ|קדושה|הפלאה|זרעימ|עבודה|קרבנות|טהרה|נזיקינ|נזקימ|קניינ|קנינ|משפטימ|שופטימ)$/, '')
    .replace(/^תרגומ (?:תורה|נביאימ|כתובימ) (אונקלוס|יונתנ)$/, 'תרגומ $1').replace(/^פשיטתא (?:תורה|נביאימ|כתובימ)$/, 'פשיטתא');
}
/** @param {Reader.Book} f */
function childMetas(f){ return f.versions.concat(f.children).map(id => LIB.files[id]); }
/* Whose commentaries are chosen together: one choice for a whole corpus, but in the halacha each of the three codes has
   its own, as their commentaries are other books: a choice made on the Shulchan Aruch left the Tur with none. */
/** @param {Reader.Book} f */
function selCorp(f){ const c = corpusOf(f), m = c === 'הלכה' ? /^(ארבעה טורים|שולחן ערוך|משנה תורה), /.exec(f.title || '') : null; return m ? m[1] : c; }
/** The names of the commentaries chosen for this book (kept from now on). @param {Reader.Book} f @returns {string[]} */
function selNames(f){
  const c = selCorp(f), all = S.sel[corpusOf(f)] || [];
  // (the choice made while the halacha had one for all of it goes on where it names any of this book's commentaries)
  return S.sel[c] || (S.sel[c] = childMetas(f).some(k => all.includes(comKey(k.label))) ? all.slice() : defaultSel(f));
}
/** @param {Reader.Book} f */
function defaultSel(f){
  const kids = commKids(f); const corp = corpusOf(f); // (85-comm-kids.ts: never a PDF book)
  const pref = corp === 'תנך' ? ['תרגום אונקלוס','תרגום יונתן','רש"י','אבן עזרא','רמב"ן','רד"ק','ספורנו','מצודות']
    : corp === 'משנה' ? ['ברטנורא','רמב"ם','תוספות יום טוב','כתב יד קאופמן','משנת ארץ ישראל']
    : corp === 'בבלי' ? ['רש"י','תוספות','ביאור שטיינזלץ']
    : selCorp(f) === 'ארבעה טורים' ? ['בית יוסף','דרכי משה','ב"ח'] : [];
  const out = [];
  // the very name first (תוספות, not תוספות רבינו יהודה החסיד), then the largest book of that name
  for (const p of pref) { const np = norm(p); const c = kids.filter(k => norm(k.label).includes(np) && !out.includes(comKey(k.label))).sort((a, b) => (norm(b.label) === np) - (norm(a.label) === np) || (b.size || 0) - (a.size || 0))[0]; if (c) out.push(comKey(c.label)); if (out.length >= 4) break; }
  if (!out.length) kids.slice(0, 3).forEach(k => out.push(comKey(k.label)));
  return out;
}
/** @param {Reader.Book} f */
function selectedKids(f){
  const want = selNames(f); const kids = commKids(f);
  const out = [];
  for (const w of want) { const k = kids.find(c => comKey(c.label) === w); if (k && !out.includes(k)) out.push(k); }
  if (S.sortChrono !== false) out.sort((a, c) => chronoKey(a) - chronoKey(c));
  return out;
}

async function pool(items, n, fn){ let i = 0; const run = async () => { while (i < items.length) { const it = items[i++]; await fn(it); } }; await Promise.all(Array.from({ length: Math.min(n, items.length) }, run)); }

// a line that begins with its own number, "(א)", needs no second one
const VN_IN_TEXT = /^\s*(?:<[^>]+>\s*)*\([א-ת׳'"״]{1,4}\)/;
// the program's own number of a line ("א׳ ב׳") is a verse number: it is shown only in the books of the Bible (the
// setting is "מספרי פסוקים"). Elsewhere a line is only a paragraph — of a mishna, a seif, a daf (the owner's rule, Dec
// 2026: these letters are the program's, not the book's) — and its number is the book's own, written in its text.
// In the Bible too, a line alone in its part (a verse under its own heading) is named by that heading; and so is every
// line of a book whose parts are mostly one line each
function lineAlone(b, i){
  if (b.verses == null) b.verses = !!(b.meta && corpusOf(b.meta) === 'תנך');
  if (!b.verses) return true;
  if (!b.alone) {
    b.alone = new Set(); let parts = 0, ones = 0;
    for (const u of b.units) { let n = 0, at = -1; for (let j = u.start; j < u.end && n < 2; j++) if (!b.E[j].h) { n++; at = j; } if (n) parts++; if (n === 1) ones++, b.alone.add(at); }
    b.paraLines = b.kind0 !== 'daf' && parts >= 3 && ones * 2 >= parts;
  }
  return b.paraLines ? !!b.E[i] && !b.E[i].h : b.alone.has(i);
}
function renderBaseUnit(b, u){
  const out = [], vs = verseBook(b);
  for (let i = u.start; i < u.end; i++) {
    const e = b.E[i];
    const hit = ST.line != null && e.raw === ST.line ? (ST.hl && ST.hl.words ? ' hitw' : ' hit') : '';
    if (e.h) { if (i !== u.start && !verseHeadNum(b, i)) out.push(`<div class="unit-h${hit}" style="font-size:.9em">${render(dafHead(e.html))}</div>`); continue; }
    const key = lineKey(b, e);
    out.push(`<span class="v${hit}" data-k="${esc(key || '')}" data-i="${i}">${verseHeadHtml(b, i) || (S.vn && key && !VN_IN_TEXT.test(e.html) && !lineAlone(b, i) ? `<span class="vn">${heb(e.ord)}</span>` : '')}${vs ? verseNo(render(e.html, { hl: ST.hl })) : render(e.html, { hl: ST.hl })} </span>`);
  }
  return out.join('');
}
function scrollToHit(){
  // a search result's line: its words are the current ones (mark.fbm.cur), the line itself is not painted
  const w = $('.hitw'); if (w) $$('mark.fbm', w).forEach(m => m.classList.add('cur'));
  const h = $('.hit') || (w && ($('mark.fbm', w) || w)) || $('mark'); if (!h) return;
  if (tabRestoring()) return;   // a tab come back to goes back to where the user left it (86-tab-place.js), not to the result
  // the paragraphs above it are laid out after it is drawn (content-visibility, layoutRest), so their true heights move
  // it: it is brought to the middle again each frame for a moment, until the user scrolls or presses a key
  const t0 = performance.now(); let user = false;
  const off = () => { user = true; };
  for (const k of ['wheel', 'keydown', 'mousedown', 'touchstart']) window.addEventListener(k, off, { once: true, capture: true });
  const step = () => {
    if (user || !h.isConnected) return;
    h.scrollIntoView({ block: 'center' });
    if (performance.now() - t0 < 1500) requestAnimationFrame(step);
  };
  step();
}
/** A long chapter is shown at once: the screen draws only the paragraphs it shows (content-visibility in
    shell.html), and right after that the rest are laid out in the background, a small part every frame, so
    that scrolling fast later never meets text that is not ready and the scroll bar soon has its true length */
function layoutRest(root){
  if (!root) return;
  const items = root.children; let i = 0;
  const step = () => {
    if (!root.isConnected) return;
    const t = performance.now();
    while (i < items.length && performance.now() - t < 4) { for (const end = Math.min(i + 10, items.length); i < end; i++) items[i].classList.add('laid'); items[i - 1].offsetHeight; }
    if (i < items.length) requestAnimationFrame(() => setTimeout(step, 0));
  };
  requestAnimationFrame(() => setTimeout(step, 0));
}
/** One unit of a book's text, a paragraph a line: the text alone is drawn unit after unit (86-plain-run.ts).
    @param {Reader.Book} f */
function plainUnitHtml(f, b, n){
  const u = b.units[n], out = [];
  const vs = verseBook(b);
  for (let i = u.start; i < u.end; i++) {
    const e = b.E[i];
    if (e.h) { if (e.h === 1 || verseHeadNum(b, i)) continue; out.push(`<div class="ph${e.h}" id="e${i}">${render(dafHead(e.html))}</div>`); continue; }
    const hit = ST.line != null && e.raw === ST.line ? (ST.hl && ST.hl.words ? 'hitw' : 'hit') : '';
    const h = render(e.html, { hl: ST.hl });
    out.push(`<p id="e${i}" class="${hit}" data-i="${i}">${verseHeadHtml(b, i)}${vs ? verseNo(h) : h}</p>`);
  }
  return out.join('');
}
/** A book whose lines are verses: a book of the Bible, or a translation of one. */
function verseBook(b){ lineAlone(b, 0); return b.verses || !!(b.meta && mgIsTr(b.meta)); }
/** A verse's own number, "(א)" at its start, is drawn as a number beside the verse and not as a word of it: its letters
    alone, small and in another colour (`.vnb`, the look of the program's own numbers, `.vn`). The brackets stay in the
    text, hidden: the copying and the user's marks read them. */
const verseNo = h => h.replace(/<span class="vnt">\(([^<()]+)\)<\/span>/, '<span class="vnt vnb"><i>(</i>$1<i>)</i></span>');
/** @param {Reader.Book} f */
function renderPlain(f, b){
  $('#content').innerHTML = `<div class="plain${S.flow ? ' flow' : ''}">${plainUnitHtml(f, b, ST.unit) || '<div class="empty">אין טקסט</div>'}</div>`;
  caretHosts();   // a click puts a caret in the text (86-caret.ts), and nothing else: it never opens another book
  layoutRest($('.plain'));
  if (ST.line != null || ST.hl) scrollToHit();
  else if (ST.sel && ST.sel.startsWith('e')) { const el = $('#' + ST.sel); if (el) el.scrollIntoView({ block: 'start' }); }
}

/* jumps between linked books */
/** @param {Reader.Book} f */
async function openParentAtEntry(f, b, i){
  const p = LIB.files[f.target]; const pb = await loadBook(p.id); const e = b.E[i];
  if (!e.addr || !e.addr.length) { go({ p: p.path }); return; }
  const uk = e.addr.slice(0, pb.ud || 1).join('.'); const u = pb.unitOfVal.get(uk) ?? 0;
  let k = null;
  if (pb.depth > 0) { const m = (await mapOntoReady(b, pb)).get(uk) || []; const bl = m.find(x => x.idx.includes(i)); if (bl) k = bl.key.includes('#') ? bl.key : null; }
  const nl = comKey(f.label), sel = selNames(p); if (!sel.includes(nl)) { sel.unshift(nl); save(); }
  go({ p: p.path, u, k });
}
/** @param {Reader.Book} f */
async function openParentAt(f, b){ const i = NAV.b === b ? NAV.at : b.units[ST.unit] ? b.units[ST.unit].start : 0; let j = i; while (j < b.E.length && (b.E[j].h || !b.E[j].addr || !b.E[j].addr.length)) j++; openParentAtEntry(f, b, j < b.E.length ? j : i); }
async function openChildAt(cid, b, newTab = false){
  const c = LIB.files[cid]; const cb = await loadBook(cid); const u = b.units[ST.unit];
  const ui = cb.unitOfVal.get(String(u.val));
  let idx = null;
  const m = (await mapOntoReady(cb, b)).get(u.val) || [];
  const bl = (ST.sel && m.find(x => x.key === ST.sel)) || m[0];
  if (bl) idx = bl.idx[0];
  const unit = idx != null ? unitIndexOfEntry(cb, idx) : (ui ?? 0);
  const at = { p: c.path, u: unit, m: 'plain', l: idx != null ? cb.E[idx].raw : null };
  if (newTab) openInNewTab(at); else go(at);
}

/* ---------------- panels ---------------- */
function openPanel(title, html, cls = ''){ $('#panel').dataset.book = ST.bookId; $('#ptitle').textContent = title; $('#panelbody').innerHTML = html; $('#panelbody').className = cls; $('#panel').classList.add('open'); return $('#panelbody'); }
function closePanel(){ $('#panel').classList.remove('open'); }
$('#pclose').onclick = closePanel;


/** @param {Reader.Book} f */
function openToc(f, b){
  const items = [];
  b.E.forEach((e, i) => { if (e.h && e.h > 1 && e.h <= 4) items.push(`<a class="l${e.h}" data-i="${i}">${esc(e.text)}</a>`); });
  const body = openPanel('תוכן – ' + f.title, `<div class="toc">${items.join('') || '<div class="empty">אין כותרות בספר</div>'}</div>`);
  $$('a', body).forEach(a => a.onclick = () => { const i = +a.dataset.i; const u = unitIndexOfEntry(b, i); go(place({ u, k: null, l: b.E[i].raw })); });
}

/* bookmarks */
function addBookmark(){
  const pdf = ST.mode === 'pdf';   // a PDF shown as its pages: the place is the page, and the book's text need not have been read
  const f = LIB.files[ST.bookId]; const b = CACHE.get(ST.bookId); if (!f || (!b && !pdf)) return;
  const u = pdf ? null : b.units[ST.unit]; let label = pdf ? 'עמוד ' + (ST.pg || 1) : u ? unitName(b, ST.unit) : '';
  if (ST.sel && !pdf) { const e = b.E.find(x => !x.h && lineKey(b, x) === ST.sel); if (e) label += ':' + heb(e.ord); }
  S.bookmarks = S.bookmarks || []; S.bookmarks.unshift({ title: f.title, label, params: place(), t: Date.now() }); save(); toast('נוספה סימניה');
  if (S.side === 'lib' && S.sideView === 'fav') sideDraw();   // the library panel's favourites show it (50-frame.js)
}


function rerender(){ if (ST.bookId != null) showBook(); }

/* the list of the user's own links between books, drawn into `body` (the settings' page קישורים ידניים, 61-settings-moved.js) */
function linksManager(body){
  const F = LIB.files.filter(f => f.supported);
  const bases = F.filter(f => f.children.length || f.versions.length).sort((a, b) => b.children.length - a.children.length);
  body.innerHTML = `
    <div class="notice">הקישורים נוצרים אוטומטית לפי שמות הקבצים והתיקיות. כאן אפשר לבדוק ולתקן: לקשר ספר לספר אחר, לבטל קישור, או לשנות את השם שמופיע בכותרת הטור.</div>
    <div class="row"><input id="lkq" placeholder="חפש ספר…" style="flex:1;padding:5px"><select id="lkf"><option value="all">הכל</option><option value="linked">מקושרים</option><option value="unlinked">לא מקושרים</option><option value="bases">ספרי בסיס</option></select></div>
    <div id="lkl"></div>
    <datalist id="lkdl">${[...new Set(F.filter(f => f.role !== 'version').map(f => f.path))].slice(0, 6000).map(p => `<option value="${esc(p)}">`).join('')}</datalist>`;
  const draw = () => {
    const q = norm($('#lkq').value), mode = $('#lkf').value;
    let list = mode === 'bases' ? bases : F.filter(f => mode === 'all' || (mode === 'linked' ? f.target != null : f.target == null));
    if (q) list = list.filter(f => norm(f.path).includes(q) || norm(f.title).includes(q));
    list = list.slice(0, 150);
    $('#lkl').innerHTML = mode === 'bases' ? list.map(f => `<div class="res" data-open="${f.id}"><span class="rt">${esc(f.title)}</span> – ${f.children.length} פירושים, ${f.versions.length} נוסחים</div>`).join('')
      : `<table class="links">${list.map(f => `<tr><td><b>${esc(f.title)}</b><br><small style="color:var(--muted)">${esc(placeTip(f))}</small><br>${f.target != null ? `${esc(LIB.files[f.target].title)} · <i>${esc(f.label)}</i> · ${f.role === 'version' ? 'נוסח' : f.role === 'trans' ? 'תרגום' : 'פירוש'}` : '<span style="color:var(--muted)">לא מקושר</span>'}</td><td style="width:60px"><button class="pbtn" data-edit="${f.id}">ערוך</button></td></tr>`).join('')}</table>`;
    $$('[data-open]', body).forEach(d => d.onclick = () => go({ p: LIB.files[+d.dataset.open].path }));
    $$('[data-edit]', body).forEach(b => b.onclick = () => editLink(LIB.files[+b.dataset.edit], b.closest('td').previousElementSibling));
  };
  $('#lkq').oninput = draw; $('#lkf').onchange = draw; draw();
}
/** @param {Reader.Book} f */
function editLink(f, cell){
  cell.innerHTML = `<b>${esc(f.title)}</b><div class="row"><input list="lkdl" id="lkT" placeholder="נתיב הספר שאליו לקשר (ריק = ביטול)" style="flex:1" value="${f.target != null ? esc(LIB.files[f.target].path) : ''}"></div>
   <div class="row"><input id="lkL" placeholder="שם הטור" value="${esc(f.label || '')}" style="flex:1"><select id="lkR"><option value="comm">פירוש</option><option value="trans" ${f.role==='trans'?'selected':''}>תרגום (מקביל פסוק לפסוק)</option><option value="version" ${f.role==='version'?'selected':''}>נוסח מקביל</option></select></div>
   <div class="row"><button class="pbtn pri" id="lkS">שמור</button><button class="pbtn" id="lkA">החזר לאוטומטי</button></div>`;
  $('#lkS').onclick = () => { const tp = $('#lkT').value.trim(); S.overrides[f.path] = tp ? { path: tp, label: $('#lkL').value.trim(), role: $('#lkR').value } : ''; save(); for (const b of CACHE.values()) b.mapCache.clear(); buildLinks(); buildTree(); toast('נשמר'); openLinks(); };
  $('#lkA').onclick = () => { delete S.overrides[f.path]; save(); for (const b of CACHE.values()) b.mapCache.clear(); buildLinks(); buildTree(); openLinks(); };
}

/* ---------------- search ---------------- */
function makeSearchRe(q, o){
  if (!q) return null;
  try {
    let src;
    if (o.regex) src = q;
    else {
      let t = o.ignoreMarks ? stripAllMarks(q) : q;
      t = t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // allow vowel marks / placeholders between letters
      if (o.ignoreMarks) t = t.split('').map(ch => /[א-ת]/.test(ch) ? ch + '[\\u200B\\u0591-\\u05C7]*' : ch === ' ' ? '\\s+' : ch).join('');
      if (o.ignoreMarks) t = t.replace(/\\s\+/g, '[\\s\\u05BE]+');
      src = o.whole ? `(?<![א-תA-Za-z0-9][\u200B\u0591-\u05C7]*)${t}(?![א-תA-Za-z0-9])` : t;
    }
    return new RegExp(src, 'g');
  } catch(e) { return null; }
}
let SEARCH = { stop: false };
function openSearch(scope){
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const body = openPanel('חיפוש בטקסט', `
    <div class="row"><input id="sq" placeholder="מה לחפש?" style="flex:1;padding:6px;font-size:15px"><button class="pbtn pri" id="sgo">חפש</button></div>
    <div class="row"><select id="ssc">
      ${f ? `<option value="book" ${scope==='book'?'selected':''}>בספר הנוכחי</option><option value="family">בספר ובכל מפרשיו</option>` : ''}
      <option value="folder" ${scope==='folder'?'selected':''}>בתיקייה: ${esc(SEARCH.folder || (f ? f.dirs.join('/') : (LIB.roots[0]||{}).name || ''))}</option>
      <option value="all" ${scope==='all'||!f?'selected':''}>בכל הספרייה</option>
      <option value="tanakh" ${scope==='tanakh'?'selected':''}>בתנ"ך בלבד (קונקורדנציה)</option>
      ${f && f.coll ? `<option value="coll">בכל ספרי ה${esc(f.coll)}</option>` : ''}</select></div>
    <label class="chk"><input type="checkbox" id="sim" checked> התעלם מניקוד וטעמים</label>
    <label class="chk"><input type="checkbox" id="swh"> מילה שלמה</label>
    <label class="chk"><input type="checkbox" id="srx"> ביטוי רגולרי (מתקדם)</label>
    <div id="sstat" style="color:var(--muted);font-size:12px;margin:6px 0"></div><div id="sres"></div>`);
  if (!SEARCH.folder && f) SEARCH.folder = f.dirs.join('/');
  $('#sq').focus();
  $('#sq').onkeydown = e => { if (e.key === 'Enter') runSearch(); };
  $('#sgo').onclick = () => { if (SEARCH.running) { SEARCH.stop = true; } else runSearch(); };
  searchNoTextNote(scope);   // a scanned PDF has no text to search (69-pdf-notext.ts)
}
async function runSearch(){
  const q = $('#sq').value.trim(); if (!q) return;
  const opts = { ignoreMarks: $('#sim').checked, whole: $('#swh').checked, regex: $('#srx').checked };
  const re = makeSearchRe(q, opts); if (!re) { $('#sstat').textContent = 'ביטוי לא תקין'; return; }
  const scope = $('#ssc').value; const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  let list;
  if (scope === 'book') list = [f];
  else if (scope === 'family') list = [f].concat(childMetas(f));
  else if (scope === 'folder') list = LIB.files.filter(x => x.supported && (x.dirs.join('/') + '/').startsWith(SEARCH.folder + '/'));
  else if (scope === 'tanakh') list = TANAKH.map(n => LIB.keyMap.get(norm(n))).filter(id => id != null).map(id => LIB.files[id]);
  else if (scope === 'coll') list = LIB.files.filter(x => x.supported && x.coll === f.coll && x.role == null);
  else list = LIB.files.filter(x => x.supported);
  SEARCH.running = true; SEARCH.stop = false; $('#sgo').textContent = 'עצור';
  const res = $('#sres'); res.innerHTML = ''; let count = 0, filesDone = 0; const MAX = 3000;
  const t0 = performance.now(); let err = '';
  // the engine reads the books and checks their lines (crates/okcore/src/grep.rs); the window shows what it found
  const books = list.map(bk => ({ bk, src: BOOKENG.src(bk) })).filter(x => x.src);
  while (filesDone < books.length && count < MAX && !SEARCH.stop) {
    const part = books.slice(filesDone, filesDone + 200);
    let r;
    try { r = await DESK.call('text_grep', { books: part.map(x => x.src), q, ignoreMarks: opts.ignoreMarks, whole: opts.whole, regex: opts.regex, max: MAX - count, ms: 250 }); }
    catch(e) { err = String(e && e.message || e); break; }
    const frag = r.hits.map(([k, l, head, head3, snip]) => { const bk = part[k].bk; return `<div class="res" data-p="${esc(bk.path)}" data-l="${l}"><div class="rt">${esc(bk.title)} ${esc(head)} ${esc(head3)}</div>${snip}</div>`; });
    count += r.hits.length; filesDone += Math.max(1, r.done);
    if (frag.length) res.insertAdjacentHTML('beforeend', frag.join(''));
    if ($('#sstat')) $('#sstat').textContent = `נסרקו ${filesDone}/${books.length} ספרים · ${count} תוצאות`;
  }
  SEARCH.running = false; $('#sgo').textContent = 'חפש';
  if (err) { $('#sstat').textContent = err; return; }
  $('#sstat').textContent = `${count}${count >= MAX ? '+' : ''} תוצאות ב־${filesDone} ספרים (${((performance.now() - t0) / 1000).toFixed(1)} שנ')${SEARCH.stop ? ' – נעצר' : ''}`;
  SEARCH.last = { text: q, opts };
  $$('.res', res).forEach(d => d.onclick = () => { ST.hl = Object.assign({ path: d.dataset.p }, SEARCH.last); go({ p: d.dataset.p, l: d.dataset.l }); });
}

/* ---------------- tree ---------------- */
function buildTree(){
  const root = { name: '', dirs: new Map(), files: [] };
  for (const f of LIB.files) {
    let n = root;
    for (const d of f.dirs) { if (!n.dirs.has(d)) n.dirs.set(d, { name: d, dirs: new Map(), files: [], path: (n.path ? n.path + '/' : '') + d }); n = n.dirs.get(d); }
    n.files.push(f);
  }
  LIB.tree = root;
  drawTree();
}
const openDirs = new Set(JSON.parse(localStorage.getItem('ok-open') || '[]'));
function drawTree(){
  const q = norm($('#libfilter').value || '');
  const tree = $('#tree');
  $$('#libmode button').forEach(b => b.classList.toggle('pri', b.dataset.tm === (S.treeMode || 'cat')));
  if (!q && (S.treeMode || 'cat') === 'cat' && LIB.tree) { drawCatTree(); markTree(ST.bookId != null ? LIB.files[ST.bookId] : null); return; }
  if (q) {
    const qt = q.split(' ');
    const hits = LIB.files.filter(f => { if (!libShown(f)) return false; const h = norm(f.title + ' ' + f.name + ' ' + f.dirs.slice(-2).join(' ')); return qt.every(t => h.includes(t)); }).slice(0, 300);
    tree.innerHTML = hits.map(f => fileNode(f, true)).join('') || '<div class="empty" style="padding:10px">לא נמצא</div>';
    // the engine's search then replaces it: base texts first, old names, acronyms, the English keyboard (96-book-find.ts)
    libFindDraw($('#libfilter').value || '');
  } else {
    const rec = (n) => {
      let h = '';
      for (const d of [...n.dirs.values()].sort(treeDirCmp)) {
        const open = openDirs.has(d.path);
        h += `<div class="tn dir ${open ? 'open' : ''}" data-dir="${esc(d.path)}" title="${esc(dirTip(d.path))}">${esc(d.name)}</div>`;
        if (open) h += `<div class="kids">${rec(d)}</div>`;
      }
      const short = shortNames(n.files);
      for (const f of n.files.slice().sort(treeFileCmp)) h += fileNode(f, false, short.get(f));
      return h;
    };
    tree.innerHTML = rec(LIB.tree || { dirs: new Map(), files: [] });
  }
  markTree(ST.bookId != null ? LIB.files[ST.bookId] : null);
}
// (the order of folders and books in the folder view is the packs': treeDirCmp, treeFileCmp, 41-packs.js)
// label: a shorter name for the list (88-short-names.js); the full name is then in the row's tooltip
// a book's row has no number beside it (the owner's choice, Dec 2026: only a folder shows one, the count of its books)
// its tooltip is its place in the library, with small arrows, ending in its full name: "תלמוד בבלי › סדר קדשים › תמיד"
// (a pack book: never the program's inner path, its root "חבילות הספרים" or ".txt"; a file of the user's own keeps its file name)
const PLACE_SEP = ' › '; // U+203A: mirrored in right-to-left text, so it points left, into the folder
/** @param {Reader.Book} f */
function placeDirs(f){ return (f.pack ? f.dirs.slice(1) : f.dirs); }
function dirTip(path){ const p = String(path || '').split('/'); return (p[0] === PACKS.root ? p.slice(1) : p).join(PLACE_SEP); }
/** @param {Reader.Book} f */
function placeTip(f){ return placeDirs(f).concat(f.pack ? f.title || f.name : f.path.split('/').pop()).join(PLACE_SEP); }
/** a book's row in the tree by folders
    @param {Reader.Book} f
    @param {boolean} [showPath] with its title and its place under it (a row of the filter's results)
    @param {string} [label] another name for the row */
function fileNode(f, showPath, label){
  return `<div class="tn file ${f.supported ? '' : 'unsupported'}" data-file="${f.id}" title="${esc(placeTip(f))}${f.supported ? '' : ' – סוג קובץ שאינו נתמך'}">${esc(showPath ? f.title : label || f.name)}${showPath ? `<div style="font-size:11px;color:var(--muted)">${esc(placeDirs(f).slice(-2).join(PLACE_SEP))}</div>` : ''}</div>`;
}
$('#tree').onclick = e => {
  const d = e.target.closest('[data-dir]');
  if (d) { const p = d.dataset.dir; openDirs.has(p) ? openDirs.delete(p) : openDirs.add(p); localStorage.setItem('ok-open', JSON.stringify([...openDirs])); SEARCH.folder = p; drawTree(); return; }
  const fl = e.target.closest('[data-file]');
  if (fl) { const f = LIB.files[+fl.dataset.file]; if (!f.supported) { toast(f.synKey ? 'זהו קובץ סינופסיס – הוא מוצג בכפתור כ"י בתוך הספר עצמו' : 'סוג הקובץ אינו נתמך'); return; } ST.hl = null; if (e.ctrlKey || e.metaKey) openInNewTab({ p: f.path }); else go({ p: f.path }); }
};
$$('#libmode [data-tm]').forEach(b => b.onclick = () => { S.treeMode = b.dataset.tm; save(); drawTree(); });
$('#libCats').onclick = () => LIB.ready && openCatManager();
$('#libfilter').oninput = () => { clearTimeout(drawTree._t); drawTree._t = setTimeout(drawTree, 150); };
/** marks the book shown in the tree; none = no book is shown
    @param {Reader.Book} [f] */
function markTree(f){ $$('.tn.cur').forEach(x => x.classList.remove('cur')); if (f) { const el = $(`.tn[data-file="${f.id}"]`); if (el) el.classList.add('cur'); } }

/* ---------------- reference box ---------------- */
/** a place written as a book's name and its numbers ("ברכות ב.", "בראשית א, ג"): the book (the longest beginning
    that names one) and the rest; null when no beginning names a book
    @param {string} txt
    @returns {{id: number, rest: string[]} | null} */
function refFind(txt){
  const raw = txt.trim().replace(/[,]/g, ' ').replace(/([א-ת׳״"'])([.:])(?=\s|$)/g, '$1 $2').replace(/:/g, ' : ');
  const toks = raw.split(/\s+/).filter(Boolean);
  for (let n = Math.min(toks.length, 7); n >= 1; n--) {
    const name = norm(toks.slice(0, n).join(' '));
    let id = LIB.keyMap.get(name);
    if (id == null) { const s = LIB.shortMap.get(name); if (s && s.length) id = (s.find(x => !x.coll) || s[0]).id; }
    if (id == null) id = LIB.titleMap.get(name);
    if (id == null) continue;
    return { id, rest: toks.slice(n).filter(t => t !== ':') };
  }
  return null;
}
/** Opens the place of a book that its numbers name (`rest`: a chapter and a verse, a daf and "." or ":" after it).
    @param {Reader.Book} f @param {string[]} rest */
function gotoPlace(f, rest){
  const num = t => gem(t) || +t;
  loadBook(f.id).then(b => {
    let u = 0, k = null;
    if (rest.length && b.depth > 0) {
      let v1;
      if (b.kind0 === 'daf') { const g = num(rest[0]); const sep = rest[1] === '.' || rest[1] === ':' ? rest[1] : (/[:]$/.test(rest[0]) ? ':' : '.'); v1 = g * 2 + (sep === ':' ? 1 : 0); }
      else v1 = num(rest[0]);
      u = b.unitOfVal.get(String(v1)) ?? 0;
      const vr = rest.find((t, i) => i > 0 && t !== '.' && t !== ':');
      if (vr && b.kind0 !== 'daf') { const v2 = num(vr); if (v2 > 0) { const e = b.E.find(x => !x.h && x.addr && x.addr[0] === v1 && lineKey(b, x) && (b.depth === 1 ? x.ord === v2 : x.addr[1] === v2)); if (e) k = lineKey(b, e); } }
    } else if (rest.length) { const g = num(rest[0]); if (g > 0 && g <= b.units.length) u = g - 1; }
    ST.hl = null; go({ p: f.path, u, k });
  });
}
function gotoRef(txt){
  if (!LIB.ready) return;
  txt = txt.trim(); if (!txt) return;
  const r = refFind(txt);
  if (r) { gotoPlace(LIB.files[r.id], r.rest); return; }
  // otherwise: title search in the library pane
  S.libOpen = true; applySettings(); $('#libfilter').value = txt; drawTree();
}
$('#refbox').onkeydown = e => { if (e.key === 'Enter') { gotoRef(e.target.value); e.target.blur(); } };

/* ---------------- hover previews & footnotes ---------------- */
let tipTimer = null;
document.addEventListener('mouseover', e => {
  const a = e.target.closest && e.target.closest('a.ref');
  if (!a) return;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(async () => {
    const id = +a.dataset.id; const f = LIB.files[id]; const b = await loadBook(id);
    const ui = b.unitOfVal.get(String(a.dataset.u)); if (ui == null) return;
    const u = b.units[ui]; let html = '';
    if (a.dataset.v) { const e2 = b.E.slice(u.start, u.end).find(x => !x.h && (b.depth === 1 ? x.ord === +a.dataset.v : x.addr && x.addr[1] === +a.dataset.v)); if (e2) html = render(e2.html, { links: false }); }
    else html = b.E.slice(u.start, Math.min(u.end, u.start + 6)).filter(x => !x.h).map(x => render(x.html, { links: false })).join(' ');
    showTip(a, `<div class="tt">${esc(f.title)} ${esc(dafShort(u.title || ''))}${a.dataset.v ? ':' + heb(+a.dataset.v) : ''}</div>${html}`);
  }, 350);
});
document.addEventListener('mouseout', e => { if (e.target.closest && e.target.closest('a.ref')) { clearTimeout(tipTimer); setTimeout(() => { if (!$('#tip:hover')) hideTip(); }, 250); } });
$('#tip').onmouseleave = hideTip;
function showTip(anchor, html){ const t = $('#tip'); t.innerHTML = html; t.style.display = 'block'; const r = anchor.getBoundingClientRect(); const w = Math.min(480, window.innerWidth - 20); t.style.left = Math.max(10, Math.min(window.innerWidth - w - 10, r.left + r.width / 2 - w / 2)) + 'px'; t.style.top = (r.bottom + 6 + 300 > window.innerHeight ? Math.max(10, r.top - 6 - Math.min(300, t.offsetHeight)) : r.bottom + 6) + 'px'; }
function hideTip(){ $('#tip').style.display = 'none'; }
/** Opens the place a reference names: the book by its number, its unit by its value (a chapter, a daf: u), and
    the verse (v) when there is one; in a new tab with Ctrl. The links of the text (a.ref) and the quoted verses of
    the Bavli of אשכולות (85-eshkolot-shas.ts) open so. */
async function openRefAt(id, uv, v, newTab){
  hideTip();
  const b = await loadBook(id); const ui = b.unitOfVal.get(String(uv)) ?? 0; let k = null;
  if (v) { const u = b.units[ui]; const e2 = b.E.slice(u.start, u.end).find(x => !x.h && (b.depth === 1 ? x.ord === +v : x.addr && x.addr[1] === +v)); if (e2) k = lineKey(b, e2); }
  ST.hl = null; const prm = { p: LIB.files[id].path, u: ui, k }; newTab ? openInNewTab(prm) : go(prm);
}
document.addEventListener('click', async e => {
  const a = e.target.closest('a.ref');
  if (a) { e.preventDefault(); e.stopPropagation(); openRefAt(+a.dataset.id, a.dataset.u, a.dataset.v, e.ctrlKey || e.metaKey); return; }
  const fm = e.target.closest('sup.footnote-marker');
  if (fm) { e.stopPropagation(); const n = fm.nextElementSibling; if (n && n.matches('i.footnote')) { if ($('#tip').style.display === 'block' && $('#tip').dataset.fm === fm.textContent) { hideTip(); return; } showTip(fm, `<div class="tt">הערה ${esc(fnMk(fm.textContent))}</div>${n.innerHTML}`); $('#tip').dataset.fm = fm.textContent; } return; }
  if (!e.target.closest('#tip')) hideTip();
}, true);

/* ---------------- top bar & keys ---------------- */
$('#logo').onclick = () => { ST.hl = null; go({}); };
$('#bLib').onclick = () => { S.libOpen = !S.libOpen; save(); applySettings(); };
$('#bBack').onclick = () => history.back();
$('#bFwd').onclick = () => history.forward();
$('#bSearch').onclick = () => go({ search: 1 });
$('#bGuide').onclick = () => go({ guide: 1 });
$('#bNb').onclick = () => mineOpen('notebooks');
$('#bTools').onclick = () => calcOpen();
$('#bLinks').onclick = () => LIB.ready ? openLinks() : toast('יש לפתוח ספרייה קודם');
$('#bAdd').onclick = () => mineOpen('books');
$('#bNavTop').onclick = () => LIB.ready ? basePanel() : toast('יש לפתוח ספרייה קודם');
$('#bHelp').onclick = () => openHelp();
const zoom = d => { if (ST.mode === 'pdf' && $('.pdfv')) { pdfZoomStep(d > 0 ? 1 : -1); return; } S.fs = Math.max(12, Math.min(44, S.fs + d)); S.cfs = Math.max(11, Math.min(34, S.cfs + d * 0.75)); applySettings(); mgSizeSoon(); save(); };
$('#bZoomIn').onclick = () => zoom(2); $('#bZoomOut').onclick = () => zoom(-2);
// the shortcuts are in 80-shortcuts.js (KEYS: every action and its keys, which the user may change); Esc stays here
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { document.activeElement.blur(); return; }
  closePanel(); hideTip();
});
window.addEventListener('hashchange', route);

