
/* =====================================================================
   עדכון בסגירת התוכנה (בחירת ידידיה): כשהבדיקה האוטומטית מוצאת גרסה חדשה,
   היא יורדת ברקע (החתימה נבדקת), ומותקנת כשסוגרים את התוכנה – בלי לחיצה
   ובלי לפתוח את התוכנה מחדש. ההגדרה: הגדרות ← כללי ← עדכונים
   (S.updClose, פעילה כברירת מחדל). כשהיא כבויה – ההודעה הרגילה (updBanner).
   ===================================================================== */
UPD.pending = null;               // the version downloaded and waiting for the program to close
const updOnClose = () => S.updAuto !== false && S.updClose !== false;
async function updFetch(u){
  if (UPD.fetching || !DESK.T) return null;
  UPD.fetching = true;
  try {
    const v = await DESK.T.invoke('update_fetch');
    UPD.pending = v || null;
    if (v && updOnClose()) updReadyCard(v);
    return v;
  } catch(e) { console.warn('update fetch', e); return null; }
  finally { UPD.fetching = false; }
}
// a new version was found (the automatic checks, 37-updates.js and 65-checks-periodic.ts): with the setting on it is
// downloaded and waits for the program to close; else, or when the download fails, the notice
function updBanner(u){
  if (!u || !u.version || S.updSkip === u.version) return;
  if (UPD.fetching) return;   // a slow connection: the download of the check before is still under way
  // a download that failed is not begun again at every check (each hour): a filter that stops the file stops it every time
  const f = UPD.failed;
  if (updOnClose() && !(f && f.v === u.version && Date.now() - f.t < 6 * 3600e3 - 60e3)) {
    updFetch(u).then(v => { if (v) return; UPD.failed = { v: u.version, t: Date.now() }; updNotice(u); });
    return;
  }
  updNotice(u);
}
// turned off: the downloaded version is forgotten (nothing is installed on close)
function updCloseChanged(){
  if (!updOnClose() && UPD.pending && DESK.T) { DESK.T.invoke('update_drop').catch(() => {}); UPD.pending = null; }
}

/* the version is ready: a small card (like the notice of a new version) with a button that opens the program
   again on the new version now; "אחר כך" leaves it to be installed when the program is closed.
   Shown once for each version, also when the check every few hours (65-checks-periodic.ts) finds it again. */
function updReadyCard(v){
  if (UPD.readyShown === v || $('#updReady')) return;
  UPD.readyShown = v;
  const d = document.createElement('div'); d.id = 'updReady'; d.className = 'updcard'; d.setAttribute('role', 'status');
  d.innerHTML = `<div class="updcard-ic">${ICON('download')}</div>
    <div class="updcard-t"><b>גרסה ${esc(v)} ירדה</b><small>הפעילו מחדש את התוכנה כדי לעבור אליה. אחרת היא תותקן כשתסגרו את התוכנה.</small></div>
    <button class="updcard-go" id="updRestart">הפעלה מחדש</button>
    <button class="updcard-what" id="updReadyLater">אחר כך</button>`;
  document.body.appendChild(d);
  const gone = () => { d.classList.add('out'); setTimeout(() => d.remove(), 180); };
  // the update window installs the downloaded version at once and opens the program again (its progress shows there)
  $('#updRestart').onclick = () => { d.remove(); try { save(); } catch(e) {} openUpdatePanel(true); };
  $('#updReadyLater').onclick = gone;
}
