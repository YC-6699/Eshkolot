/* =====================================================================
   The update window (Dec 2026 look): a card of its own instead of the old panel.
   A new version: its number, what is new (the release notes as short sections),
   one button that downloads, installs and opens the program again, with its
   progress inside the button. Up to date: a quiet check mark. The notice that a
   version came out is a small card at the bottom corner, not a bar over the page.
   The switch "check by itself" lives only in the settings (עזרה ואודות):
   this window only links there. Replaces updBanner / openUpdatePanel / updInstall
   of 37-updates.js (updCheck stays there).
   ===================================================================== */
Object.assign(ICONS, { check: ICONS.check || '<path d="m5 12.5 4.5 4.5L19 7"/>' });
const UPDW = { el: null };
/** The release notes as HTML: "כותרת:" lines become small headings, "- " lines a list. */
function updNotesHtml(s){
  const out = []; let ul = false;
  const close = () => { if (ul) { out.push('</ul>'); ul = false; } };
  for (const raw of String(s || '').slice(0, 6000).split(/\r?\n/)) {
    const l = raw.trim(); if (!l) { close(); continue; }
    const li = l.match(/^[-*•]\s+(.*)$/);
    if (li) { if (!ul) { out.push('<ul>'); ul = true; } out.push(`<li>${esc(li[1])}</li>`); continue; }
    close();
    if (/[:：]$/.test(l) && l.length < 60) out.push(`<h4>${esc(l.replace(/[:：]$/, ''))}</h4>`);
    else out.push(`<p>${esc(l)}</p>`);
  }
  close();
  return out.join('');
}
function updClose(){
  const w = UPDW.el; if (!w) return; UPDW.el = null;
  if (UPD.busy) { w.remove(); return; }
  w.classList.add('out'); setTimeout(() => w.remove(), 160);
}
function updWindow(){
  if (UPDW.el && document.body.contains(UPDW.el)) return UPDW.el;
  const bg = document.createElement('div'); bg.className = 'updwin-bg';
  bg.innerHTML = `<div class="updwin" role="dialog" aria-modal="true" aria-label="עדכון התוכנה"><button class="updx" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button><div id="updBody"></div></div>`;
  bg.onmousedown = e => { if (e.target === bg && !UPD.busy) updClose(); };
  $('.updx', bg).onclick = () => { if (!UPD.busy) updClose(); };
  document.body.appendChild(bg); UPDW.el = bg;
  return bg;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && UPDW.el && !UPD.busy) { e.stopPropagation(); updClose(); } }, true);

/** The notice of a new version: a small card at the bottom corner. */
function updNotice(u){
  if ($('#updBar') || S.updSkip === u.version) return;
  // put aside ("אחר כך"): the hourly check does not bring the same version back at once
  if (UPD.noticed && UPD.noticed.v === u.version && Date.now() - UPD.noticed.t < 6 * 3600e3 - 60e3) return;
  UPD.noticed = { v: u.version, t: Date.now() };
  const d = document.createElement('div'); d.id = 'updBar'; d.className = 'updcard'; d.setAttribute('role', 'status');
  d.innerHTML = `<div class="updcard-ic">${ICON('download')}</div>
    <div class="updcard-t"><b>גרסה ${esc(u.version)} זמינה</b><small>אצלך מותקנת ${esc(u.current)}</small></div>
    <button class="updcard-go" id="updNow">עדכון</button><button class="updcard-what" id="updWhat">מה חדש</button>
    <button class="updcard-x" id="updLater" title="אחר כך" aria-label="אחר כך">${ICON('close')}</button>`;
  document.body.appendChild(d);
  const gone = () => { d.classList.add('out'); setTimeout(() => d.remove(), 180); };
  $('#updNow').onclick = () => { d.remove(); openUpdatePanel(true); };
  $('#updWhat').onclick = () => { d.remove(); openUpdatePanel(); };
  $('#updLater').onclick = gone;
}

async function openUpdatePanel(startNow){
  closePanel();
  const box = $('#updBody', updWindow());
  box.className = 'upd-check';
  box.innerHTML = `<div class="updhero"><div class="updspin"></div><h2>בודק אם יש גרסה חדשה</h2><p>רגע אחד…</p></div>`;
  let u, err = null;
  try { u = await updCheck(); } catch(e) { err = e; }
  // no internet now, but the new version was already downloaded: it can be installed all the same
  if (err && UPD.pending) { u = { version: UPD.pending, current: '@@APP_VERSION@@' }; err = null; }
  if (err) { const e = err;
    box.className = 'upd-err';
    box.innerHTML = `<div class="updhero"><div class="updmark err">${ICON('close')}</div><h2>לא ניתן היה לבדוק</h2><p>אולי אין חיבור לאינטרנט.</p><small class="upderr">${esc(String(e.message || e)).slice(0, 300)}</small></div>
      <div class="updacts"><button class="updbtn pri" id="updRetry">ניסיון נוסף</button></div>`;
    $('#updRetry').onclick = () => openUpdatePanel();
    return;
  }
  const setLink = `<button class="updlink" id="updSet">${ICON('settings')}<span>הגדרות העדכונים</span></button>`;
  const allLink = `<button class="updlink" id="updAll">מה חדש בכל הגרסאות</button>`;
  if (!u || !u.version) {
    box.className = 'upd-ok';
    box.innerHTML = `<div class="updhero"><div class="updmark ok">${ICON('check')}</div><h2>התוכנה מעודכנת</h2><p>הגרסה המותקנת: <b>${esc(u ? u.current : '@@APP_VERSION@@')}</b></p></div>
      <div class="updacts"><button class="updbtn" id="updAgain">בדיקה שוב</button>${setLink}</div><div class="updfoot">${allLink}</div>`;
    $('#updAgain').onclick = () => openUpdatePanel();
  } else {
    // what is new in that version: its part of whatsnew.json (90-whatsnew.ts), else the release's plain notes
    const wn = await whatsNewFor(u.version);
    if (!UPDW.el || !document.body.contains(box)) return;
    box.className = 'upd-new';
    box.innerHTML = `<div class="updhead"><span class="updtag">גרסה חדשה</span><h2>${esc(u.version)}</h2><p>אצלך מותקנת ${esc(u.current)}</p></div>
      ${wn ? `<div class="updnotes wn">${wn}</div>` : u.notes ? `<div class="updnotes">${updNotesHtml(u.notes)}</div>` : ''}
      ${UPD.pending === u.version ? `<p class="updsafe">${ICON('download')}<span>הגרסה כבר ירדה, ותותקן כשתסגרו את התוכנה. אפשר גם להתקין עכשיו.</span></p>` : ''}
      <p class="updsafe">${ICON('check')}<span>הספרים, הסימניות, ההערות וההגדרות נשארים כמו שהם.</span></p>
      <div class="updacts">
        <button class="updbtn pri updgo" id="updGo"><span class="updfill" id="updFill"></span><span class="updlbl" id="updTxt">${UPD.pending === u.version ? 'התקנה והפעלה מחדש עכשיו' : 'עדכון והפעלה מחדש'}</span></button>
        <button class="updbtn" id="updLaterW">לא עכשיו</button>
      </div>
      <div class="updfoot"><button class="updlink" id="updSkip">לדלג על הגרסה הזאת</button>${allLink}${setLink}</div>
      <div id="updProg" hidden></div>`;
    $('#updGo').onclick = () => updInstall();
    $('#updLaterW').onclick = () => updClose();
    $('#updSkip').onclick = () => { S.updSkip = u.version; save(); updClose(); toast('לא תוצג שוב הודעה על גרסה ' + u.version); };
    if (startNow) updInstall();
  }
  const al = $('#updAll'); if (al) al.onclick = () => { updClose(); openWhatsNew(); };
  const sl = $('#updSet'); if (sl) sl.onclick = () => { updClose(); openSettings(['gen', 'upd']); };
}

window.__okUpdateProgress = function(done, total){
  const f = $('#updFill'), t = $('#updTxt'); if (!f) return;
  const mb = n => (n / 1048576).toFixed(1);
  if (total) {
    const pc = Math.min(100, done * 100 / total);
    f.style.width = pc.toFixed(1) + '%';
    t.textContent = done >= total ? 'מתקין… התוכנה תיפתח מחדש מיד' : `מוריד ${Math.floor(pc)}% · ${mb(done)} מתוך ${mb(total)} מ"ב`;
  } else t.textContent = `מוריד ${mb(done)} מ"ב`;
};

async function updInstall(){
  if (UPD.busy) return; UPD.busy = true;
  const go = $('#updGo'); if (!go) { UPD.busy = false; return; }
  go.classList.add('busy'); go.disabled = true;
  $$('#updLaterW,#updSkip,.updwin .updx').forEach(b => b.disabled = true);
  $('#updTxt').textContent = 'מתחיל להוריד…';
  // the program closes at once when the installer starts: the user's latest changes are kept first (at most 3 s)
  try { save(); await Promise.race([USTORE.flush(), new Promise(r => setTimeout(r, 3000))]); } catch(e) {}
  try { await DESK.T.invoke('update_install'); }
  catch(e) {
    UPD.busy = false; go.classList.remove('busy'); go.disabled = false;
    $$('#updLaterW,#updSkip,.updwin .updx').forEach(b => b.disabled = false);
    $('#updFill').style.width = '0';
    $('#updTxt').textContent = 'ניסיון נוסף';
    const box = $('#updBody'); let m = $('.upderrline', box);
    if (!m) { m = document.createElement('p'); m.className = 'upderrline'; $('.updacts', box).before(m); }
    m.textContent = 'העדכון נכשל: ' + String(e.message || e).slice(0, 200) + '. התוכנה נשארה כמו שהייתה.';
  }
}
