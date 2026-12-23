/* =====================================================================
   שמירת נתוני המשתמש במנוע: ההגדרות, ההערות, ההדגשות, הסימניות, שולחנות
   העבודה, ההיסטוריה ומקומות הספרייה נשמרים בקובץ של התוכנה
   (<data>/user.sqlite, store.rs), ולא רק באחסון של החלון.
   - החלון שומר עותק אצלו, כדי לקרוא אותו מיד כשהדף נטען; כל שינוי נשלח
     למנוע (רק המפתחות שהשתנו, כשנייה אחרי השינוי, ומיד כשהחלון נסגר).
   - בפתיחה: אם האחסון של החלון אבד (למשל אחרי ניקוי של WebView2),
     הנתונים חוזרים מהמנוע; אחרת החלון קובע, והמנוע מתעדכן במה שהשתנה.
   ===================================================================== */
const USTORE = (() => {
  const KEY = 'ohalei-kedem', TK = 'ohalei-kedem-t';
  // the desktop keys that are the user's own (not caches, marks or test overrides): '@name'
  const DK = ['extra', 'fixed', 'cleared', 'extraBak', 'fixedBak', 'libKey', 'packTokens', 'packs', 'open', 'mineFiles'];
  const lsKey = n => n === 'open' ? 'ok-open' : 'ok-desk-' + n;
  const sent = new Map();   // key → the JSON text the engine has
  let chain = Promise.resolve(), timer = 0, ready = false;
  /** What the window has now: { key: JSON text }. */
  function local(){
    const o = {};
    let st = {}; try { st = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch(e) {}
    for (const [k, v] of Object.entries(st)) if (v !== undefined) o[k] = JSON.stringify(v);
    for (const n of DK) { const v = localStorage.getItem(lsKey(n)); if (v != null) o['@' + n] = v; }
    return o;
  }
  async function push0(){
    const cur = local(), set = {}, del = [];
    for (const [k, v] of Object.entries(cur)) if (sent.get(k) !== v) set[k] = v;
    for (const k of sent.keys()) if (!(k in cur)) del.push(k);
    if (!Object.keys(set).length && !del.length) return;
    const t = +localStorage.getItem(TK) || Date.now();
    await DESK.call('user_put', { t, set, del });
    for (const [k, v] of Object.entries(set)) sent.set(k, v);
    for (const k of del) sent.delete(k);
  }
  /** Sends what changed now; the answer comes when the engine has kept it. */
  function flush(){
    clearTimeout(timer); timer = 0;
    if (!ready) return Promise.resolve();
    chain = chain.then(push0).catch(e => console.warn('user store', e));
    return chain;
  }
  /** Something changed: noted now, sent a moment later. */
  function touch(){
    try { localStorage.setItem(TK, String(Date.now())); } catch(e) {}
    if (ready && !timer) timer = setTimeout(flush, 1000);
  }
  /** Before the program starts: the window's copy and the engine's are made one. */
  async function sync(){
    let eng;
    try { eng = await Promise.race([DESK.call('user_all', {}), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 3000))]); }
    catch(e) { console.warn('user store', e); return; }   // an older engine, or no answer: the window's copy only
    const data = (eng && eng.data) || {}, et = (eng && eng.t) || 0, lt = +localStorage.getItem(TK) || 0;
    // the window lost its storage (or the engine is newer): the engine's copy is put back, and the page loads again.
    // (the test server shares one engine among tests that each start empty: there only when asked, ?userRestore=1)
    const restore = et > lt && Object.keys(data).length && (lt || !DESK.dev || /[?&]userRestore=1/.test(location.search)) && !sessionStorage.getItem('ok-uRestored');
    if (restore) {
      const st = {};
      for (const [k, v] of Object.entries(data)) if (k[0] !== '@') { try { st[k] = JSON.parse(v); } catch(e) {} }
      localStorage.setItem(KEY, JSON.stringify(st));
      for (const n of DK) { const v = data['@' + n]; if (v != null) localStorage.setItem(lsKey(n), v); else localStorage.removeItem(lsKey(n)); }
      localStorage.setItem(TK, String(et));
      sessionStorage.setItem('ok-uRestored', '1');
      sessionStorage.setItem('ok-bkMsg', 'ההגדרות וההערות שוחזרו מהקובץ של התוכנה');
      location.reload();
      return new Promise(() => {});   // the page is loading again
    }
    for (const [k, v] of Object.entries(data)) sent.set(k, v);
    if (!lt) { try { localStorage.setItem(TK, String(Date.now())); } catch(e) {} }
    ready = true;
    await flush();   // the window's copy wins: only what differs is sent
  }
  addEventListener('pagehide', () => { if (ready) flush(); });
  return { sync, flush, touch, local, get ready(){ return ready; } };
})();

// every save (save, 01-core.js) and every desktop key written (DESK.store.set, 33-desktop.js) is noted for the engine too
SAVE.after.push(() => USTORE.touch());
