/* =====================================================================
   הספרייה בנויה מחבילות ספרים: מסך הפתיחה מציע להוריד את הספרייה
   הפתוחה, להוסיף קובץ של ספרייה פרטית, ולצרף (לא חובה) תיקיות מהמחשב.
   כל חבילה מתעדכנת מעצמה: בכל פתיחה התוכנה בודקת אם יש גרסה חדשה,
   מורידה רק את השינויים (או את כל החבילה), בודקת את החתימה ומחליפה.
   קובץ ספרייה שהמשתמש קיבל מיובא: התוכנה מעתיקה אותו אליה (לתיקיית
   החבילות שלה) ומשתמשת ומעדכנת רק את העותק שלה; הקובץ שקיבל נשאר
   כמו שהוא, ואינו נחוץ עוד. חבילה שנוספה בגרסה קודמת (במקומה) מיובאת
   מעצמה בפתיחה הבאה.
   בגרסה השולחנית בלבד.
   ===================================================================== */
const PKS = {
  index: null,       // the list of packs that can be downloaded: [{ id, name, kind, about, manifest, size }]
  indexErr: '',      // why the list did not come (the list that came before stays)
  indexJob: null,    // the list is being asked for: a promise
  indexWait: false,  // the screen is drawn without it, and will be drawn again when it comes
  indexT: 0,         // when it was last asked for
  info: new Map(),   // path -> pack_version answer
  jobs: new Map(),   // pack id -> { job, done, total, state }
  checking: false,
  busy: new Map(),   // path -> { version, stage: 'download' | 'apply' }: an update under way, shown beside the pack
  ix: new Map(),     // path -> pack_index_status entry: how far the pack's ready search index covers it, a build under way
  ixWatch: false,
  wentOn: false,     // the downloads that were not finished were gone on with in this run
};
// the open libraries' list (app.json → packsIndex); on the test server only what a test sets, never the real list on the internet
const PKS_INDEX_URL = () => DESK.store.get('packsIndex') || (DESK.dev ? '' : '@@APP_PACKS_INDEX@@');
Object.assign(ICONS, { export: '<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>' });
const fmtSize = n => !n ? '' : n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? Math.round(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

const deskFile2 = async p => { try { const st = await DESK.call('fs_stat', { path: p }); return st.exists && st.kind === 'file' ? new DESK.DFileHandle(p, null, st.size, st.mtime) : null; } catch(e) { return null; } };
const tokens = () => DESK.store.get('packTokens') || {};
const tokenFor = id => tokens()[id] || null;
// the keys to try for a pack, in order: the one the user typed for it, the token the pack carries inside (read only,
// set by whoever made it). There is no library key any more (the owner's decision): a private library is sent as a
// file and added with "קובץ ספרייה", and its updates come the same way (one extension for both, PACK_EXT)
const pkTokensOf = v => [...new Set([tokenFor(v.id), v.update_token].filter(Boolean))];
if (DESK.store.get('libKey')) DESK.store.set('libKey', ''); // a key typed in an older version is forgotten
// a whole pack file of a manifest: one url, or parts joined in their order
const fileArgs = f => ({ url: f.url, parts: f.parts, sha256: f.sha256, size: f.size });
const fileOk = f => f && (f.url || (Array.isArray(f.parts) && f.parts.length)) && f.sha256;
const setToken = (id, t) => { const all = tokens(); if (t) all[id] = t; else delete all[id]; DESK.store.set('packTokens', all); };
const needsToken = url => /api\.github\.com/.test(url || '');
// the progress bar beside a pack on the places screen (when it is drawn)
const tickOf = id => J => { const el = document.getElementById('pkbar-' + id); if (!el) return; el.hidden = false; const w = document.getElementById('pkwait-' + id), x = document.getElementById('pkstop-' + id); if (w) w.hidden = !J.waiting; if (x) x.hidden = false; el.querySelector('.pkfill').style.width = (J.total ? Math.round(100 * J.done / J.total) : 0) + '%'; el.querySelector('span').textContent = J.total ? Math.round(100 * J.done / J.total) + '%' : fmtSize(J.done); };

/** asks for the list, one request at a time; the list that came before stays when this one does not come */
function pksLoadIndex(){
  const url = PKS_INDEX_URL();
  if (!url) { PKS.index = []; PKS.indexErr = ''; return Promise.resolve(); }
  return PKS.indexJob ||= (async () => {
    try {
      const j = await DESK.call('net_json', { url });
      if (!Array.isArray(j.packs)) throw new Error('הרשימה שהתקבלה אינה תקינה');
      PKS.index = j.packs; PKS.indexErr = '';
    } catch(e) { PKS.indexErr = String(e.message || e); console.warn('the list of libraries', e); }
    PKS.index ||= []; PKS.indexT = Date.now(); PKS.indexJob = null;
  })();
}
// a list that did not come is asked for again whenever the screen is opened (not at each drawing of it: a filter may
// take a minute to refuse), and when the connection comes back
const pksIndexDue = () => PKS.index == null || (!!PKS.indexErr && Date.now() - PKS.indexT > 15e3);
addEventListener('online', () => { if (PKS.indexErr) { PKS.indexT = 0; void fxRedraw(); } });
async function pksInfo(h){
  try { const v = await DESK.call('pack_version', { path: h.path }); PKS.info.set(h.path, v); return v; } catch(e) { return null; }
}
const installedIds = () => new Set([...PKS.info.values()].map(v => v && v.id).filter(Boolean));

// ---- a download (a new pack, or an update) with its progress on the screen
async function pksRun(key, args, onTick){
  const { job } = await DESK.call('pack_download', args);
  return pksWatch(key, job, args.size || 0, onTick, 'ההורדה');
}
async function pksWatch(key, job, total, onTick, what){
  const J = { job, done: 0, total, state: 'running' }; PKS.jobs.set(key, J);
  for (;;) {
    await new Promise(r => setTimeout(r, 400));
    const s = await DESK.call('pack_download_status', { job });
    Object.assign(J, s); onTick && onTick(J);
    if (s.state !== 'running') break;
  }
  PKS.jobs.delete(key);
  if (J.state === 'error') throw new Error(J.error || what + ' נכשלה');
  if (J.state === 'stopped') throw Object.assign(new Error(what + ' הופסקה'), { stopped: true });
  return J;
}
// ---- a pack's ready search index (the manifest's `index`): it comes once, with the pack, so this computer does
// not index the pack's books itself. After an update of the pack it stays: only the books that changed are indexed
// here. A new one is downloaded only when it no longer holds most of the pack's books, or when the one in use is
// of the format before the program's (corpus_version) and the library now has one of the program's.
// (`anew`: also in place of one that is good enough here, for an export: `pksIxBeforeExport`)
async function pksIndexEnsure(h, man, token, onTick, anew = false){
  const x = man && man.index; if (!x || !fileOk(x) || !isMainWin()) return false;
  const v = PKS.info.get(h.path) || await pksInfo(h); if (!v || !v.id) return false;
  const st = await DESK.call('corpus_status', {});
  // an index of the program's own format, or of the one before (still searched, more slowly, until the library
  // publishes one of this format); of any other the books are indexed here
  const fmt = +x.corpus_version;
  if (fmt !== +st.corpus_version && fmt !== +st.corpus_legacy) return false;
  const have = (st.packs || []).find(p => p.id === v.id);
  // the one in use stays while it is of a newer format, or of the same and holds most of the pack's books
  if (have && (have.format > fmt || (!anew && have.format === fmt && (!have.total || have.covered >= 0.7 * have.total)))) return false;
  if (x.books_hash && x.books_hash !== v.books_hash) return false; // made for another set of the pack's books
  const key = 'index:' + v.id; if (PKS.jobs.has(key)) return false;
  const { job } = await DESK.call('pack_index_download', { ...fileArgs(x), token, id: v.id });
  try { await pksWatch(key, job, x.size || 0, J => { pksIxDraw(); if (onTick) onTick(J); }, 'הורדת אינדקס החיפוש'); }
  // (the line beside the pack says how it ended, whatever screen was drawn meanwhile)
  finally { await pksIxRefresh(); pksIxDraw(); }
  if (LIB.ready) await fastSync(); // (before the library is open, its opening does it)
  return true;
}
// in the background: the library can be used meanwhile (its books are searched as before until the index is in)
function pksIndexLater(h, man, token){
  pksIndexEnsure(h, man, token).then(ok => { if (ok) toast(`אינדקס החיפוש של ${(PKS.info.get(h.path) || {}).name || h.name} מוכן`, 4000); })
    .catch(e => console.warn('pack index', e));
}
PKS.indexEnsure = pksIndexEnsure; // the tests wait for it

// ---- a pack that came without a ready index (a private library sent as a file) gets one built here, once, in
// the background (crates/okcore/src/packindex.rs); its export then carries it, so whoever imports the file can
// search at once. The open libraries get theirs with the download (above), and are never built here.
// Beside each pack, "מקומות הספרייה" says whether its index is up to date, and the percent while it is built.
const ixPacks = () => PACKS.list.map(h => h.path);
async function pksIxRefresh(){
  try { const all = await DESK.call('pack_index_status', { packs: ixPacks() }); PKS.ix.clear(); for (const x of all) PKS.ix.set(x.path, x); }
  catch(e) { console.warn('pack_index_status', e); }
}
const ixBusy = x => x && (x.state === 'running' || x.state === 'waiting');
const ixPct = x => x && x.total ? Math.floor(100 * x.done / x.total) : 0;
/** the line beside a pack: its search index */
function pksIxHtml(h){
  const x = PKS.ix.get(h.path); if (!x || !x.books) return '';
  const v = PKS.info.get(h.path) || {};
  const btn = (t, what) => ` <button class="lbtxt" data-pkix="${esc(h.path)}" data-pkixdo="${what}">${t}</button>`;
  const dl = v.id && PKS.jobs.get('index:' + v.id);
  let t, cls = 'lbnote';
  if (x.state === 'running') t = `בונה אינדקס חיפוש: ${ixPct(x)}% (אפשר להמשיך לעבוד כרגיל)`;
  else if (x.state === 'waiting') t = 'אינדקס החיפוש ממתין לבנייה';
  else if (x.state === 'error') { t = `בניית אינדקס החיפוש לא הצליחה: ${esc(x.error || '')}` + btn('ניסיון נוסף', 'build'); cls = 'lberr'; }
  else if (dl && dl.waiting) t = 'הורדת אינדקס החיפוש ממתינה לחיבור לאינטרנט';
  else if (dl && dl.total && dl.done >= dl.total) t = 'מתקין את אינדקס החיפוש…';
  else if (dl) t = `מוריד אינדקס חיפוש: ${dl.total ? Math.floor(100 * dl.done / dl.total) + '%' : fmtSize(dl.done)}`;
  // books changed since the index was made are searched all the same (indexed here), and a whole new index comes by
  // itself when it holds too few of them (`pksIndexEnsure`, `pack_index_ensure`): nothing the user has to know or do
  else if (x.covered > 0) t = 'אינדקס החיפוש מעודכן';
  else t = x.manifest ? 'אין אינדקס חיפוש מוכן: הספרים נוספים לחיפוש אחד אחד' : 'אין עדיין אינדקס חיפוש' + btn('בנייה', 'build');
  return `<div class="${cls} pknote pkix" data-pkixline="${esc(h.path)}">${t}</div>`;
}
function pksIxDraw(){
  for (const el of document.querySelectorAll('[data-pkixline]')) {
    const h = PACKS.list.find(x => x.path === el.dataset.pkixline); if (!h) continue;
    const t = document.createElement('div'); t.innerHTML = pksIxHtml(h);
    if (t.firstElementChild) el.replaceWith(t.firstElementChild);
  }
  pksIxButtons();
}
function pksIxButtons(){
  $$('[data-pkixdo]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await DESK.call('pack_index_build', { path: b.dataset.pkix }); } catch(e) { toast('בניית אינדקס החיפוש לא התחילה: ' + (e.message || e), 7000); }
    await pksIxRefresh(); pksIxDraw(); pksIxWatchRun();
  });
}
// while a build runs (and only then) its progress is asked for every 1.5 s; at its end the user is told
async function pksIxWatchRun(){
  if (PKS.ixWatch) return; PKS.ixWatch = true;
  try {
    let was = new Set([...PKS.ix.values()].filter(ixBusy).map(x => x.path));
    while (was.size) {
      await new Promise(r => setTimeout(r, 1500));
      await pksIxRefresh(); pksIxDraw();
      const now = new Set([...PKS.ix.values()].filter(ixBusy).map(x => x.path));
      for (const p of was) if (!now.has(p)) {
        const x = PKS.ix.get(p) || {}, nm = (PKS.info.get(p) || {}).name || DESK.baseName(p);
        if (x.state === 'error') toast(`בניית אינדקס החיפוש של ${nm} לא הצליחה: ${x.error || ''}`, 9000);
        else if (x.books && x.covered >= x.books) toast(`אינדקס החיפוש של ${nm} מוכן`, 5000);
      }
      was = now;
    }
  } finally { PKS.ixWatch = false; }
  if (LIB.ready) fastSync(); // the engine took the books from the new index
}
/** packs that came without an index and have none get it built (main window only) */
async function pksIxEnsure(){
  if (!isMainWin() || !PACKS.list.length) return;
  try { await DESK.call('pack_index_ensure', { packs: ixPacks() }); } catch(e) { console.warn('pack_index_ensure', e); }
  await pksIxRefresh();
  if ([...PKS.ix.values()].some(ixBusy)) { pksIxDraw(); pksIxWatchRun(); }
}
/** before an export of a pack that came without an index: its index is made whole, so the file is ready to search */
async function pksIxBeforeExport(h, tick){
  await pksIxRefresh();
  let x = PKS.ix.get(h.path);
  // the index here is of a version from before some of the books were kept for Otzaria's own users, and holds their
  // words: the library's new one is brought first; when it cannot be, the engine exports the library with no index
  if (x && x.guarded) {
    const v = PKS.info.get(h.path) || {}, token = pkTokensOf(v)[0] || null;
    try { if (v.update_url) await pksIndexEnsure(h, await DESK.call('net_json', { url: v.update_url, token }), token, tick, true); }
    catch(e) { console.warn('pack index before the export', e); }
    return;
  }
  if (!x || x.manifest || !x.books || (x.covered >= x.books && !ixBusy(x))) return;
  if (!ixBusy(x)) await DESK.call('pack_index_build', { path: h.path });
  pksIxWatchRun();
  for (;;) {
    await new Promise(r => setTimeout(r, 1000));
    await pksIxRefresh(); x = PKS.ix.get(h.path) || {};
    tick && tick({ done: x.done || 0, total: x.total || 0 });
    if (!ixBusy(x)) break;
  }
  if (x.state === 'error') throw new Error('בניית אינדקס החיפוש לא הצליחה: ' + (x.error || ''));
}
PKS.ixEnsure = pksIxEnsure; PKS.ixRefresh = pksIxRefresh; PKS.ixBeforeExport = pksIxBeforeExport; // the tests use them

// a library the user asked to download is kept in mind until it is in: a download that was cut off goes on from where it
// stopped — by itself while the program runs (packget.rs), and at the next start when the program was closed meanwhile
const pksWanted = () => { const w = DESK.store.get('packsWanted'); return Array.isArray(w) ? w.filter(p => p && p.id && p.manifest) : []; };
const pksWant = (p, on) => DESK.store.set('packsWanted', pksWanted().filter(x => x.id !== p.id).concat(on ? [{ id: p.id, name: p.name, manifest: p.manifest }] : []));
const noNet = e => /חיבור/.test(String(e && e.message || e));
// the server itself is at fault for a while (packget.rs: 408, 429, 5xx): what came is kept, and the next start goes on
const srvDown = e => /השרת החזיר שגיאה (408|429|5\d\d)/.test(String(e && e.message || e));
/** a new library brought and put in the library, the user told of it; `quiet`: gone on with by itself */
async function pksGet(p, quiet){
  pksWant(p, true);
  try {
    const h = await pksDownloadNew(p, tickOf(p.id));
    pksWant(p, false);
    toast(`הורדה הושלמה: ${(PKS.info.get(h.path) || {}).name || p.name}`, 5000); if (LIB.ready) await pksReload();
  } catch(e) {
    if (e && e.stopped) { pksWant(p, false); toast('ההורדה בוטלה', 3000); }
    else if (noNet(e)) {
      if (quiet) console.warn('pack download', e); else toast('אין כרגע חיבור לאינטרנט. ההורדה תמשיך מעצמה כשהחיבור יחזור.', 8000);
      PKS.wentOn = false; addEventListener('online', () => pksGoOn(), { once: true });
    }
    else if (srvDown(e)) {
      if (quiet) console.warn('pack download', e); else toast('השרת אינו זמין כרגע. ההורדה תמשיך מעצמה כשהתוכנה תיפתח שוב, ואפשר גם ללחוץ שוב על הורדה.', 9000);
    }
    else { pksWant(p, false); toast('ההורדה נכשלה: ' + (e.message || e), 8000); }
  }
  fxRedraw();
}
/** the downloads that were not finished when the program was closed go on (once in a run, and when the connection is back) */
async function pksGoOn(){
  if (PKS.wentOn || !isMainWin()) return; PKS.wentOn = true;
  for (const h of PACKS.list) if (!PKS.info.has(h.path)) await pksInfo(h);
  for (const p of pksWanted()) {
    if (installedIds().has(p.id)) { pksWant(p, false); continue; }
    if (!PKS.jobs.has(p.id)) pksGet(p, true);
  }
}
async function pksDownloadNew(p, onTick){
  const token = tokenFor(p.id);
  const man = await DESK.call('net_json', { url: p.manifest, token });
  if (!fileOk(man.file)) throw new Error('קובץ העדכונים של החבילה אינו שלם');
  const dir = await DESK.call('pack_dir', {});
  const out = DESK.join(dir, man.file.name || (p.id + '.okpack'));
  await pksRun(p.id, { ...fileArgs(man.file), out, token, swap: true }, onTick);
  const h = await deskFile2(out); if (!h) throw new Error('הקובץ שהורד לא נמצא');
  if (!PACKS.list.some(x => x.path === out)) PACKS.list.push(h);
  await fxSave(); await pksInfo(h);
  pksIndexLater(h, man, token);
  return h;
}

// ---- the update of one installed pack: the changes only when there is a delta from our version, else the whole pack
async function pksUpdate(h, opts = {}){
  const v = PKS.info.get(h.path) || await pksInfo(h);
  if (!v || !v.update_url) return { state: 'none' };
  const cands = pkTokensOf(v);
  if (needsToken(v.update_url) && !cands.length) {
    if (!opts.ask) return { state: 'token' };
    const t = await pksAskToken(v); if (!t) return { state: 'token' };
    cands.push(t);
  }
  let man, token = cands[0] || null;
  // each key in turn; when all are refused, the user is asked (only when they pressed the button)
  for (let i = 0, asked = false; ; ) {
    try { man = await DESK.call('net_json', { url: v.update_url, token }); break; }
    catch(e) {
      const msg = String(e.message || e);
      if (!/הרשאה/.test(msg)) throw e;
      if (token && tokenFor(v.id) === token) setToken(v.id, null);
      if (++i < cands.length) { token = cands[i]; continue; }
      if (!opts.ask || asked) return { state: 'token', error: msg };
      asked = true; token = await pksAskToken(v, true); if (!token) return { state: 'token', error: msg };
    }
  }
  // the same books in another version: only what is said of the pack changed (that it may be exported, its credits …),
  // which the small update brings; the whole pack is never downloaded for that
  const same = !!man.books_hash && man.books_hash === v.books_hash;
  if (!man.version || man.version === v.version || (same && !(man.deltas || []).some(x => x.from_hash === v.books_hash && x.url && x.sha256))) { pksIndexLater(h, man, token); return { state: 'current', version: v.version }; }
  if (opts.checkOnly) return { state: 'available', version: man.version, man };
  // this version was already downloaded and waits for the next start (Windows held the old file open):
  // not downloaded again (the check every few hours would otherwise bring the whole pack each time)
  const note = pksNoteOf(h);
  if (note && note.pending === man.version && await deskFile2(h.path.replace(/\.[^.\\/]*$/, '') + '.okpack.next')) return { state: 'pending', version: man.version, again: true };
  if (opts.onStart) opts.onStart(man);
  // beside the pack, while it lasts: the old version stays in use (and shown) until the new one is in place,
  // and applying an update to a big pack takes a while after the download
  const busy = st => { PKS.busy.set(h.path, { version: man.version, stage: st }); try { fxRedraw(); } catch(e) {} };
  busy('download');
  try { return await pksUpdateRun(h, v, man, token, opts, busy); }
  finally { PKS.busy.delete(h.path); try { fxRedraw(); } catch(e) {} }
}
async function pksUpdateRun(h, v, man, token, opts, busy){
  const tick = opts.onTick;
  // a delta is made from one exact set of books: from our version, or from another version with the same books
  // (its name says which: "<id>-from-<books_hash>.okdelta")
  const hash = v.books_hash || '';
  const d = (man.deltas || []).find(x => x.from && (x.from === hash || x.from === v.version || (hash && (x.from_hash === hash || (x.name || '').includes('-from-' + hash.slice(0, 12))))));
  let done = false, now = true, why = null;
  if (d && d.url && d.sha256) {
    try {
      const tmp = h.path + '.delta', out = h.path + '.new';
      await pksRun(v.id, { url: d.url, sha256: d.sha256, size: d.size, out: tmp, token, swap: true }, tick);
      busy('apply');
      await DESK.call('pack_apply_delta', { old: h.path, delta: tmp, out });
      const r = await DESK.call('pack_swap', { target: h.path, new: out });
      now = !(r && r.now === false);
      done = true;
    } catch(e) { why = e; console.warn('pack delta', e); }
  }
  // the same books: the whole pack is not downloaded for what is only said of it, but the user is told that the update
  // did not come in, and why (never "up to date", as the installed version is still the one before)
  if (!done && hash && man.books_hash === hash) { if (why) throw why; return { state: 'current', version: v.version }; }
  if (!done) {
    if (!fileOk(man.file)) throw new Error('קובץ העדכונים של החבילה אינו שלם');
    const J = await pksRun(v.id, { ...fileArgs(man.file), out: h.path, token, swap: true }, tick);
    now = !J.deferred;
  }
  // Windows did not let the new file take the place of the open pack: it does so at the next start
  if (!now) return { state: 'pending', version: man.version };
  PKS.info.delete(h.path); await pksInfo(h);
  pksIndexLater(h, man, token);
  return { state: 'updated', version: man.version };
}
function pksAskToken(v, refused){
  return new Promise(res => {
    const body = openPanel('מפתח גישה לספרייה', `<div class="notice">הספרייה <b>${esc(v.name || v.id)}</b> מתעדכנת מאתר פרטי${refused ? ', והאתר לא אישר את הגישה' : ''}. כדי לקבל את העדכונים יש להזין את מפתח הגישה שקיבלתם עם הספרייה. המפתח נשמר רק במחשב הזה.</div>
        <div class="row"><input id="pkTok" type="password" style="width:100%" placeholder="מפתח הגישה" dir="ltr"></div>
        <div class="row"><button class="pbtn pri" id="pkTokOk">שמירה</button><button class="pbtn" id="pkTokNo">לא עכשיו</button></div>`);
    $('#pkTokOk', body).onclick = () => { const t = $('#pkTok', body).value.trim(); if (t) setToken(v.id, t); closePanel(); res(t || null); };
    $('#pkTokNo', body).onclick = () => { closePanel(); res(null); };
  });
}
// ---- importing a pack file: the program copies it into its own folder and uses only the copy
const handleAt = async p => { const h = await deskFile2(p); if (!h) throw new Error('הקובץ לא נמצא: ' + p); return h; };
async function pksImport(src, onTick){
  const v = await DESK.call('pack_version', { path: src }).catch(() => { throw new Error('הקובץ אינו חבילת ספרים'); });
  for (const h of PACKS.list) if (!PKS.info.has(h.path)) await pksInfo(h);
  const same = PACKS.list.find(h => h.path !== src && (PKS.info.get(h.path) || {}).id === v.id && v.id);
  const sameV = same && PKS.info.get(same.path);
  if (sameV && sameV.version === v.version && sameV.books_hash === v.books_hash) {
    if (PACKS.list.some(x => x.path === src)) { PACKS.list = PACKS.list.filter(x => x.path !== src); PKS.info.delete(src); await fxSave(); }
    return { h: same, v, already: true };
  }
  const out = same && await DESK.call('pack_is_ours', { path: same.path }) ? same.path : '';
  const r = await DESK.call('pack_import', { src, out });
  if (r.job) await pksWatch('import:' + src, r.job, 0, onTick, 'העתקת הקובץ');
  const h = await handleAt(r.out);
  // the copy takes the place of the file it came from, and of an older copy of the same pack
  const at = PACKS.list.findIndex(x => x.path === src || x === same);
  PACKS.list = PACKS.list.filter(x => x.path !== src && x !== same && x.path !== r.out);
  PACKS.list.splice(at < 0 ? PACKS.list.length : Math.min(at, PACKS.list.length), 0, h);
  PKS.info.delete(src); PKS.info.delete(r.out); if (same) PKS.info.delete(same.path);
  await fxSave(); await pksInfo(h);
  pksIxEnsure(); // a file that came without a ready index gets one built
  return { h, v };
}
// ---- an update file the user received by hand (a library that is never online: only what changed is sent).
// The engine finds the installed library it was made for, builds the new version beside it and puts it in place.
async function pksUpdateFromFile(src){
  const b = $('#pkAddFile'); if (b) { b.disabled = true; b.textContent = 'מעדכן…'; }
  try {
    const r = await DESK.call('pack_update_file', { src, packs: PACKS.list.map(h => h.path) });
    if (r.already) { toast(`הספרייה ${r.name} כבר מעודכנת לגרסה הזו`, 5000); return; }
    // how far it came, in percent, under the tiles and on the button, and beside the library the note that it is
    // being updated (a big private library takes minutes: the user must see that it moves)
    const h0 = PACKS.list.find(x => x.path === r.out);
    if (h0) { PKS.busy.set(h0.path, { version: r.version, stage: 'apply' }); fxRedraw(); }
    const tick = J => { tickOf('import')(J); const b = $('#pkAddFile'); if (b) { b.disabled = true; b.textContent = 'מעדכן…' + (J.total ? ' ' + Math.round(100 * J.done / J.total) + '%' : ''); } };
    let J;
    try { J = await pksWatch('import', r.job, 0, tick, 'העדכון'); }
    finally { if (h0) PKS.busy.delete(h0.path); fxRedraw(); }
    const h = PACKS.list.find(x => x.path === r.out);
    if (J.deferred) { if (h) pksNote(h, { pending: r.version }); toast(`העדכון של ${r.name} מוכן, ויושלם בהפעלה הבאה של התוכנה`, 7000); return; }
    if (h) { PKS.info.delete(h.path); await pksInfo(h); pksNote(h, null); }
    toast(`הספרייה ${r.name} עודכנה`, 5000);
    if (LIB.ready) await pksReload();
  } catch(e) { toast('העדכון לא הוחל: ' + (e.message || e), 10000); }
}
PKS.updateFromFile = pksUpdateFromFile; // the tests use it

// packs added by an earlier version were used where the user kept them: they are imported now, once
// a library file the user chose or opened by a double click: a whole library is imported, an update (the same
// extension; told apart by what is inside, its meta delta_from) is applied to the installed library it was made from
async function pksAddFile(p){
  // a book the user writes has the same extension: it opens in the editor (79-mine-file.ts)
  if (await bookFileOpen(p)) return;
  let v = null;
  try { v = await DESK.call('pack_version', { path: p }); } catch(e) { toast('הקובץ אינו קובץ של התוכנה, או שהוא פגום', 7000); return; }
  if (v && (v.delta_from || v.delta_from_hash)) { await pksUpdateFromFile(p); fxRedraw(); return; }
  if (PACKS.list.some(h => h.path === p)) { toast('הקובץ כבר בספרייה'); return; }
  const b = $('#pkAddFile'); if (b) { b.disabled = true; b.textContent = 'מעתיק…'; }
  PKS.jobs.set('import', { done: 0, total: 0 }); tickOf('import')({ done: 0, total: 0 });
  try {
    const r = await pksImport(p, J => { PKS.jobs.set('import', J); tickOf('import')(J); });
    const info = await DESK.call('pack_open', { path: r.h.path });
    if (r.already) toast(`הספרייה ${info.meta.name || r.h.name} כבר בתוכנה, באותה גרסה`, 5000);
    else { toast(`יובאה הספרייה ${info.meta.name || r.h.name}: ${info.books.length.toLocaleString()} ספרים. הקובץ שבחרתם אינו נחוץ עוד לתוכנה.`, 7000); if (LIB.ready) await pksReload(); }
  } catch(e) { toast('הייבוא נכשל: ' + (e.message || e), 8000); }
  PKS.jobs.delete('import');
  fxRedraw();
}
window.pksAddFile = pksAddFile;
async function pksAdopt(){
  const moved = [];
  for (const h of PACKS.list.slice()) {
    try {
      if (await DESK.call('pack_is_ours', { path: h.path })) continue;
      const r = await pksImport(h.path);
      moved.push((PKS.info.get(r.h.path) || {}).name || h.name);
    } catch(e) { console.warn('pack import', h.path, e); toast(`לא ניתן היה להעתיק לתוכנה את הספרייה ${h.name}: ${e.message || e}`, 8000); }
  }
  return moved;
}

// beside Otzaria's library while it is offered (three users asked): Otzaria on the computer does not take its place
function pksOwnCopyHtml(p){
  return p.id === 'otzaria' ? '<div class="lbnote pkown">יש להוריד אותה גם אם תוכנת אוצריא כבר מותקנת במחשב: @@APP_NAME@@ משתמשת בעותק משלה, עם הקישורים ואינדקס החיפוש.</div>' : '';
}
// a word beside a library whose books we know nothing about (the owner's wording, Dec 2026)
function pksAboutHtml(v){
  return v && v.id === 'extra' ? '<div class="lbnote pkabout">אין לנו מידע על הספרים שיש כאן, והשימוש במאגר זה הוא על אחריות המשתמש בלבד.</div>' : '';
}

// after an update the library is read again (the reader reopens a changed pack by itself)
// (the library's places are read again: a pack added or removed while the library is open joins it or leaves it at once)
async function pksReload(){ CACHE.clear(); await fxOpenLibrary(); void lockAuto(); }

// ---- every start: check the packs, update them in the background, tell the user when done
async function pksAutoUpdate(){
  if (PKS.checking || !PACKS.list.length || !isMainWin()) return;
  PKS.checking = true; const done = [], pending = [], failed = [];
  try {
    const moved = await pksAdopt();
    if (moved.length) { await pksReload(); toast(`הספרייה הועתקה לתוכנה: ${moved.join(', ')}. הקובץ המקורי אינו נחוץ עוד לתוכנה.`, 9000); }
    if (S.packAuto === false) return;
    for (const h of PACKS.list.slice()) {
      // the pack's own name (אוצריא), never the program's file of it (otzaria.okpack): read its details first
      const v = PKS.info.get(h.path) || await pksInfo(h), name = (v && v.name) || DESK.baseName(h.path).replace(/\.[^.]*$/, '');
      try {
        // the update runs in the background; the user is told it has begun (it may take some minutes)
        const r = await pksUpdate(h, { onStart: man => toast(`מוריד עדכון לספרייה ${name} (גרסה ${man.version}). אפשר להמשיך לעבוד כרגיל.`, 6000) });
        pksNote(h, r.state === 'pending' ? { pending: r.version } : null);
        if (r.state === 'updated') done.push(name);
        else if (r.state === 'pending' && !r.again) pending.push(name);
      } catch(e) {
        // the user is told, quietly, and the reason stays beside the library in "מקומות הספרייה"
        const msg = String(e.message || e); console.warn('pack update', h.path, e);
        pksNote(h, { err: msg }); failed.push(name + ': ' + msg);
      }
    }
  } finally { PKS.checking = false; }
  if (done.length) { await pksReload(); toast(`הספרייה עודכנה: ${done.join(', ')}`, 6000); }
  if (pending.length) toast(`העדכון של ${pending.join(', ')} הורד, ויושלם בהפעלה הבאה של התוכנה`, 8000);
  if (failed.length) toast(`עדכון הספרייה לא הצליח. ${failed.join('; ')}`, 10000);
}
/** what happened to the last automatic update of a pack (kept, so it is shown beside the pack) */
function pksNote(h, note){
  const all = JSON.parse(localStorage.getItem('ok-desk-packNote') || '{}');
  if (note) all[h.path] = Object.assign({ t: Date.now() }, note); else delete all[h.path];
  localStorage.setItem('ok-desk-packNote', JSON.stringify(all));
}
const pksNoteOf = h => JSON.parse(localStorage.getItem('ok-desk-packNote') || '{}')[h.path] || null;
PKS.goOn = pksGoOn; PKS.autoUpdate = pksAutoUpdate; // the tests start it at once

// ---- the welcome screen, and later "מקומות הספרייה"
// a short word in a pack's update button ("מעודכן"), for a few seconds; the button then is itself again
function pksUpdSaid(path, text){
  const i = PACKS.list.findIndex(h => h.path === path); const b = i >= 0 && $(`[data-pkupd="${i}"]`); if (!b) return;
  const back = b.innerHTML, title = tipOf(b);
  b.classList.add('said'); b.innerHTML = ICON('check') + `<span>${esc(text)}</span>`; b.title = text; b.setAttribute('aria-label', text);
  clearTimeout(b._said); b._said = setTimeout(() => { if (!b.isConnected) return; b.classList.remove('said'); b.innerHTML = back; b.title = title; b.setAttribute('aria-label', title); }, 2800);
}
/** the first screen of a new installation, and later "מקומות הספרייה": what the library has (packs, folders, Otzaria places),
    what can be downloaded or added. While the library is open it is drawn only inside the settings (fxHostEl, 61-settings-moved.js),
    and asked for from elsewhere it opens them there */
async function fxSetup(){
  if (LIB.ready && !(document.getElementById('fxHost') && document.body.classList.contains('set-open'))) { setOpenAt(['lib', 'places']); return; }
  const first = !LIB.ready;
  // the screen does not wait long for the list: it is drawn without it, and again when it comes
  if (PKS.indexJob || pksIndexDue()) {
    const came = pksLoadIndex();
    await Promise.race([came, new Promise(r => setTimeout(r, LIB.ready ? 300 : 2500))]);
    if (PKS.indexJob && !PKS.indexWait) { PKS.indexWait = true; void came.then(() => { PKS.indexWait = false; return fxRedraw(); }); }
  }
  if (PKS.dir == null) PKS.dir = await DESK.call('pack_dir', {}).catch(() => '');
  const ours = p => !!PKS.dir && p.startsWith(PKS.dir);
  for (const h of PACKS.list) if (!PKS.info.has(h.path)) await pksInfo(h);
  const have = installedIds();
  const offer = (PKS.index || []).filter(p => p.manifest && !have.has(p.id) && p.kind !== 'private');
  const job = id => PKS.jobs.get(id);
  const bar = (id, J) => `<div class="pkbar" id="pkbar-${esc(id)}" ${J ? '' : 'hidden'}><div class="pkfill" style="width:${J && J.total ? Math.round(100 * J.done / J.total) : 0}%"></div><span>${J ? (J.total ? Math.round(100 * J.done / J.total) + '%' : fmtSize(J.done)) : ''}</span></div><div class="lbnote pkwait" id="pkwait-${esc(id)}" ${J && J.waiting ? '' : 'hidden'}>החיבור לאינטרנט נקטע. ההורדה תמשיך מעצמה מהמקום שבו נעצרה, כשהחיבור יחזור.</div>`;
  // one plain screen: what the library has, what can be added (big tiles), and one button to open it
  const item = (ic, name, meta, acts, cls = '', extra = '') => `<div class="lbitem ${cls}"><span class="lbic">${ICON(ic)}</span><div class="lbname"><b>${name}</b>${meta ? `<small>${meta}</small>` : ''}${extra}</div><div class="lbacts">${acts}</div></div>`;
  const iconBtn = (ic, title, attr) => `<button class="lbbtn" title="${title}" aria-label="${title}" ${attr}>${ICON(ic)}</button>`;
  const noteHtml = h => { const b = PKS.busy.get(h.path);
    if (b) return `<div class="lbnote pknote">${b.stage === 'apply' ? 'מחיל את העדכון לגרסה' : 'מוריד עדכון לגרסה'} ${esc(b.version)}… (אפשר להמשיך לעבוד כרגיל)</div>`;
    const n = pksNoteOf(h); if (!n) return '';
    return n.err ? `<div class="lberr pknote">העדכון האחרון לא הצליח: ${esc(n.err)}</div>` : n.pending ? `<div class="lbnote pknote">גרסה ${esc(n.pending)} הורדה, ותיכנס בהפעלה הבאה של התוכנה</div>` : ''; };
  await pksIxRefresh();
  const packItems = packOrder(PACKS.list, h => (PKS.info.get(h.path) || {}).id || DESK.baseName(h.path)).map(i => { const h = PACKS.list[i], v = PKS.info.get(h.path) || {}; return item('book', esc(v.name || h.name), [v.version ? 'גרסה ' + esc(v.version) : '', ours(h.path) ? '' : `<bdi dir="ltr">${esc(h.path)}</bdi>`].filter(Boolean).join(' · '),
    (v.update_url ? iconBtn('backup', 'בדיקת עדכון', `data-pkupd="${i}"`) : '') + (ours(h.path) && v.export !== 'no' ? iconBtn('export', 'ייצוא המאגר לקובץ (להעברה למחשב אחר)', `data-pkexp="${i}"`) : '') + iconBtn('close', 'הסרה', `data-pkrm2="${i}"`), '', bar(v.id || h.path, job(v.id) || job('export:' + h.path)) + noteHtml(h) + pksIxHtml(h) + pksAboutHtml(v)); }).join('')
    + PACKS.gone.map((p, i) => item('book', esc(DESK.baseName(p)), 'לא נמצא', iconBtn('close', 'הסרה', `data-pkgone2="${i}"`), 'gone')).join('');
  // the user's own folders are listed here only on the first start; once the library is open they are in the Eshkol
  // (האשכול שלי ← ספרים שהוספתי, 74-mine-books.ts: the owner's decision, Dec 2026 — the library adds no books of the user's)
  const dirItems = !first ? '' : FX.dirs.map((h, i) => item('folder', esc(h.name), h.path ? `<bdi dir="ltr">${esc(h.path)}</bdi>` : '', iconBtn('close', 'הסרה', `data-fxrm="${i}"`))).join('')
    + (FX.gone || []).map((p, i) => item('folder', esc(DESK.baseName(p)), 'לא נמצאה', iconBtn('close', 'הסרה', `data-fxgone="${i}"`), 'gone')).join('');
  const otzItems = FIXED.filter(s => FX.handles[s.key]).map(s => item(s.kind === 'file' ? 'database' : 'folder', esc(s.label), `<bdi dir="ltr">${esc(fxWhere(FX.handles[s.key]))}</bdi>`, iconBtn('close', 'הסרה', `data-fxoff="${s.key}"`))).join('');
  const offerItems = offer.map(p => item('download', esc(p.name), p.size ? fmtSize(p.size) : '',
    `<button class="lbbtn" id="pkstop-${esc(p.id)}" data-pkstop="${esc(p.id)}" title="ביטול ההורדה" aria-label="ביטול ההורדה" ${job(p.id) ? '' : 'hidden'}>${ICON('close')}</button><button class="lbget" data-pkget="${esc(p.id)}" title="${esc(p.about || '')}" ${job(p.id) ? 'disabled' : ''}>${job(p.id) ? 'מוריד…' : 'הורדה'}</button>`, 'offer', bar(p.id, job(p.id)) + pksOwnCopyHtml(p) + pksAboutHtml(p))).join('');
  // why no library is offered, also to one who has some already (a list that did not come looks as if there were no more)
  const listSay = offer.length ? '' : PKS.indexJob ? '<div class="lbnote" id="pkSoon">רשימת הספריות להורדה נטענת…</div>'
    : PKS.indexErr ? `<div class="lbnote" id="pkSoon">${navigator.onLine === false ? 'אין כרגע חיבור לאינטרנט, ולכן אי אפשר להציג את הספריות להורדה.' : 'רשימת הספריות להורדה לא נטענה. אם האינטרנט פועל, ייתכן שהסינון חוסם את הגישה אליה.'} <button class="lbtxt" id="pkAgain">ניסיון נוסף</button></div>` : '';
  const has = PACKS.list.length || PACKS.gone.length || dirItems || otzItems;
  // on the first start the main view; later, inside the settings (61-settings-moved.js)
  const host = fxHostEl(); if (!host) return;
  host.innerHTML = `<div id="welcome" class="lb"><div class="lbhead">${LOGO_IMG('56px')}<h1>${first ? 'ברוכים הבאים' : 'הספרייה שלי'}</h1></div>
     ${has ? `<div class="lblabel">בספרייה</div><div class="lblist"><div id="pkHave">${packItems}</div><div id="fxDirs">${dirItems}</div>${otzItems}</div>` : ''}
     ${offerItems ? `<div class="lblabel">להורדה</div><div class="lblist" id="pkOffer">${offerItems}</div>` : ''}
     ${listSay}
     <div class="lblist"><div class="lbitem" id="plRow" hidden></div></div>
     <div class="lblabel">הוספה</div>
     <div class="lbtiles">
       <button class="lbtile" id="pkAddFile" title="קובץ ספרייה ‎(.${PACK_EXT})‎ שקיבלתם: ספרייה שלמה, או עדכון לספרייה שכבר מותקנת. התוכנה שומרת עותק משלה ומעדכנת אותו." ${job('import') ? 'disabled' : ''}>${ICON('file')}<span>קובץ ספרייה<small>ספרייה או עדכון שקיבלתם</small></span></button>
       ${first ? `<button class="lbtile" id="fxAdd" title="Word, PDF וטקסט מהמחשב. התוכנה רק קוראת, ולא משנה שום קובץ.">${ICON('folder')}<span>תיקייה מהמחשב<small>Word, PDF וטקסט</small></span></button>`
         : `<button class="lbtile" id="fxMine" title="ספרים, קבצים ותיקיות משלכם מוסיפים ומנהלים באשכול שלי">${ICON('mine')}<span>ספרים משלכם<small>באשכול שלי</small></span></button>`}
     </div>
     ${bar('import', job('import'))}
     ${first ? `<button class="lbgo" id="fxGo" ${fxPlaces().length ? '' : 'disabled'}>פתיחת הספרייה</button>` : ''}</div>`;
  pksIxButtons(); if ([...PKS.ix.values()].some(ixBusy)) pksIxWatchRun();
  void placeDraw(); // (43-pack-place.ts)
  $$('[data-fxgone]').forEach(b => b.onclick = async () => { FX.gone.splice(+b.dataset.fxgone, 1); await fxSave(); fxRedraw(); });
  const again = $('#pkAgain');
  if (again) {
    again.onclick = () => { again.disabled = true; again.textContent = 'טוען…'; PKS.indexT = 0; void fxRedraw(); };
  }
  $$('[data-pkget]').forEach(b => b.onclick = async () => {
    const p = offer.find(x => x.id === b.dataset.pkget); b.disabled = true; b.textContent = 'מוריד…';
    pksGet(p);
  });
  $$('[data-pkstop]').forEach(b => b.onclick = () => { const J = PKS.jobs.get(b.dataset.pkstop); if (J && J.job) { b.disabled = true; DESK.call('pack_download_stop', { job: J.job }); } });
  if (first) pksGoOn();
  $$('[data-pkupd]').forEach(b => b.onclick = async () => {
    const i = +b.dataset.pkupd, h = PACKS.list[i]; b.disabled = true; b.classList.add('busy'); b.title = 'בודק…';
    let said = null;
    try {
      const v = PKS.info.get(h.path) || {};
      const r = await pksUpdate(h, { ask: true, onTick: tickOf(v.id || h.path) });
      pksNote(h, r.state === 'pending' ? { pending: r.version } : null);
      // up to date: said in the button itself, quietly (the owner's wish), not in a notice
      if (r.state === 'current') said = 'מעודכן';
      else if (r.state === 'pending') { said = 'הורד'; toast('העדכון הורד, ויושלם בהפעלה הבאה של התוכנה', 6000); }
      else if (r.state === 'updated') { said = 'עודכן'; toast('הספרייה עודכנה לגרסה ' + r.version, 5000); if (LIB.ready) await pksReload(); }
      else if (r.state === 'token') toast(r.error || 'בלי מפתח גישה אי אפשר לקבל עדכונים לספרייה הזו', 6000);
    } catch(e) { pksNote(h, { err: String(e.message || e) }); toast('העדכון נכשל: ' + (e.message || e), 8000); }
    await fxRedraw();
    if (said) pksUpdSaid(h.path, said);
  });
  $('#pkAddFile').onclick = async () => {
    const p = await DESK.pick(false, 'ייבוא קובץ ספרייה או קובץ עדכון', PACK_EXTS); if (p) await pksAddFile(p);
  };
  $$('[data-pkrm2]').forEach(b => b.onclick = async () => {
    const h = PACKS.list[+b.dataset.pkrm2]; if (!h) return;
    const mine = await DESK.call('pack_is_ours', { path: h.path }).catch(() => false);
    const nm = (PKS.info.get(h.path) || {}).name || h.name;
    if (mine && !(await okConfirm(`להסיר את הספרייה "${nm}"?\nהעותק שלה יימחק מהתוכנה, ואפשר יהיה להוריד או לייבא אותה שוב.`, { ok: 'הסרה', danger: true }))) return;
    PACKS.list = PACKS.list.filter(x => x !== h); PKS.info.delete(h.path); await fxSave();
    if (mine) { try { await DESK.call('pack_remove', { path: h.path }); } catch(e) { toast('לא ניתן היה למחוק את הקובץ: ' + (e.message || e), 7000); } }
    if (LIB.ready) await pksReload();
    fxRedraw();
  });
  // export: the program's copy of a pack to a file the user chooses (a disk on key for a computer without the
  // internet; there it is added with "קובץ ספרייה"). Only the program's own copy is read; it is never changed.
  $$('[data-pkexp]').forEach(b => b.onclick = async () => {
    const h = PACKS.list[+b.dataset.pkexp]; if (!h) return;
    const v = PKS.info.get(h.path) || {};
    const nm = String(v.name || h.name || 'מאגר').replace(/[\\/:*?"<>|]+/g, ' ').trim();
    const dest = await DESK.saveAs(`${nm}${v.version ? ' ' + v.version : ''}.${PACK_EXT}`); if (!dest) return;
    const key = 'export:' + h.path, tick = tickOf(v.id || h.path);
    b.disabled = true;
    try {
      // the file carries the pack's search index: a library that came without one has it made whole first
      await pksIxBeforeExport(h, J => tick(J));
      const r = await DESK.call('pack_export', { path: h.path, dest });
      await pksWatch(key, r.job, 0, J => tick(J), 'הייצוא');
      toast(`המאגר "${v.name || h.name}" יוצא לקובץ${r.index ? ', עם אינדקס החיפוש שלו' : ''}. במחשב האחר מוסיפים אותו בהגדרות ← ספרייה ← קובץ ספרייה${r.index ? ', ואפשר לחפש בו מיד' : ''}.`, 8000);
    } catch(e) { toast('הייצוא נכשל: ' + (e.message || e), 8000); }
    fxRedraw();
  });
  $$('[data-pkgone2]').forEach(b => b.onclick = async () => { PACKS.gone.splice(+b.dataset.pkgone2, 1); await fxSave(); fxRedraw(); });
  // while the library is open, a change here goes into it at once (as a pack added or removed does)
  const intoLib = async () => { if (LIB.ready) await pksReload(); fxRedraw(); };
  if ($('#fxAdd')) $('#fxAdd').onclick = async () => { if (await fxAddDir()) await intoLib(); };
  if ($('#fxMine')) $('#fxMine').onclick = () => { setClose(); mineOpen('books'); };
  $$('[data-fxrm]').forEach(b => b.onclick = async () => { await fxRemoveDir(+b.dataset.fxrm); await intoLib(); });
  $$('[data-fxoff]').forEach(b => b.onclick = async () => { FX.handles[b.dataset.fxoff] = null; await fxSave(); await intoLib(); });
  if ($('#fxGo')) $('#fxGo').onclick = async () => { setClose(); CACHE.clear(); await fxOpenLibrary(); fxOpened(); };
  fxSetupExtras(); // the restore button after a wipe
}
