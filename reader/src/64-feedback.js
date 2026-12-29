/* ---------- כתבו לנו: the users' feedback ----------
   A button beside כלים opens a floating panel: kind, text, pictures (a picture of the program's
   window taken by the engine, a picture file, or one pasted with Ctrl+V), and an optional e-mail.
   The engine sends it (`feedback_send`, feedback.rs); what cannot be sent now waits there and goes
   at the next start (`feedback_flush`). */
Object.assign(ICONS, {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
});
const FB = { kind: 'bug', text: '', email: localStorage.getItem('ok-feedback-email') || '', imgs: [], busy: false };
// each kind: its name, and what the empty box asks
const FB_KINDS = [
  ['bug', 'תקלה', 'ספרו לנו מה קרה, ומה עשיתם רגע לפני כן…'],
  ['idea', 'רעיון או בקשה', 'מה הייתם רוצים שיהיה בתוכנה?'],
  ['typo', 'טעות בספר', 'באיזה ספר ובאיזה מקום, ומה צריך להיות כתוב שם?'],
  ['other', 'משהו אחר', 'כתבו לנו כל מה שתרצו…'],
];

(function(){
  const t = $('#tbTools'); if (!t) return;
  t.insertAdjacentHTML('beforebegin', `<button class="tb2" id="tbFeed" title="כתבו לנו: תקלה, רעיון או כל דבר אחר. נשמח לשמוע מכם">${ICON('mail')}<span>כתבו לנו</span></button>`);
  $('#tbFeed').onclick = feedbackPanel;
  const st = document.createElement('style');
  st.textContent = `
.fbbg{position:fixed;inset:0;z-index:99980;background:rgba(15,15,20,.26);animation:dlgFade .16s ease-out;display:flex;align-items:center;justify-content:center;font-family:var(--ui)}
.fbbg.shoot{visibility:hidden}
.fbwin{position:relative;animation:dlgPop .18s cubic-bezier(.2,.8,.2,1);width:min(560px,92vw);max-height:88vh;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:14px;box-shadow:0 24px 70px rgba(0,0,0,.24);overflow:hidden}
.fbx{position:absolute;top:12px;left:12px;width:32px;height:32px;display:grid;place-items:center;border:0;border-radius:9px;background:transparent;color:var(--muted);cursor:pointer}
.fbx:hover{background:var(--box);color:var(--ink)}
.fbx .ic{width:18px;height:18px;pointer-events:none}
.fbbody{flex:1;min-height:0;overflow:auto;padding:24px 28px 8px;display:flex;flex-direction:column;gap:14px}
.fbbody h2{margin:0;font-size:19px;font-weight:700;color:var(--ink)}
.fblead{text-wrap:balance;margin:-8px 0 0;font-size:13.5px;color:var(--muted);line-height:1.6}
.fblead + .fblead{margin-top:-10px}
.fbaddr{border:0;background:transparent;padding:0;font:inherit;color:var(--accent);cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.fbseg{display:inline-flex;align-self:flex-start;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--paper)}
.fbseg button{border:0;background:transparent;color:var(--ink);padding:6px 15px;font:13.5px var(--ui);cursor:pointer}
.fbseg button + button{border-inline-start:1px solid var(--line)}
.fbseg button.on{background:var(--on);font-weight:600}
.fbin{width:100%;box-sizing:border-box;font:13.5px/1.6 var(--ui);padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--paper);color:var(--ink);min-height:32px}
.fbin:focus{outline:2px solid color-mix(in srgb,var(--accent) 35%,transparent);outline-offset:0;border-color:var(--accent)}
textarea.fbin{min-height:150px;resize:vertical;padding:8px 10px}
.fblbl{font-size:12.5px;color:var(--muted);margin-bottom:6px}
.fbshots{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.fbshots .setbtn{display:inline-flex;align-items:center;gap:6px}
.fbshots .setbtn .ic{width:15px;height:15px}
.fbthumb{position:relative;width:96px;height:64px;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--paper)}
.fbthumb img{width:100%;height:100%;object-fit:cover;display:block}
.fbthumb button{position:absolute;top:3px;inset-inline-end:3px;width:20px;height:20px;border:0;border-radius:6px;background:rgba(0,0,0,.55);color:#fff;display:grid;place-items:center;cursor:pointer;padding:0}
.fbthumb button .ic{width:12px;height:12px;pointer-events:none}
.fbhint{font-size:12px;color:var(--muted)}
.fbfoot{flex:none;display:flex;align-items:center;gap:10px;padding:12px 28px 22px}
.fbfoot .fbmsg{flex:1;font-size:12.5px;color:var(--muted)}
.fbfoot .fbmsg.err{color:#c62828}`;
  document.head.appendChild(st);
})();

function feedbackClose(){ const p = $('#fbp'); if (p) { feedbackKeep(); p.remove(); } const b = $('#tbFeed'); if (b) b.classList.remove('on'); }
function feedbackKeep(){ const t = $('#fbText'), m = $('#fbMail'); if (t) FB.text = t.value; if (m) { FB.email = m.value.trim(); feedbackMailKeep(); } }
// the e-mail is remembered for the next time as soon as it is typed (only a valid one, or none)
function feedbackMailKeep(){ if (!FB.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(FB.email)) try { localStorage.setItem('ok-feedback-email', FB.email); } catch(e) {} }

function feedbackPanel(){
  if ($('#fbp')) { feedbackClose(); return; }
  const p = document.createElement('div'); p.id = 'fbp'; p.className = 'fbbg';
  p.innerHTML = `<div class="fbwin" role="dialog" aria-label="כתבו לנו"><button class="fbx" id="fbX" title="סגירה (Esc)">${ICON('close')}</button>
    <div class="fbbody">
      <h2>נשמח לשמוע מכם</h2>
      <p class="fblead">נתקלתם בתקלה? חסר לכם משהו? יש לכם רעיון? כתבו לנו. כל הודעה עוזרת לנו לשפר את @@APP_NAME@@.</p>
      <p class="fblead">אנחנו קוראים כל תגובה וכל בקשה, רק שלפעמים עוברים כמה ימים עד שאנחנו משיבים.</p>
      <div class="fbseg" role="radiogroup">${FB_KINDS.map(([k, n]) => `<button data-k="${k}" role="radio">${n}</button>`).join('')}</div>
      <textarea class="fbin" id="fbText"></textarea>
      <div><div class="fblbl">צילום מסך עוזר לנו מאוד להבין במה מדובר (לא חובה)</div>
        <div class="fbshots" id="fbShots"></div></div>
      <div><div class="fblbl">המייל שלכם, כדי שנוכל לברר פרטים נוספים אם יש צורך, וגם להודות לכם (לא חובה)</div><input type="email" class="fbin" id="fbMail" dir="ltr" autocomplete="email" placeholder="name@example.com"><div class="fbhint" style="margin-top:5px">התוכנה תזכור אותו בשבילכם לפעם הבאה.</div></div>
      <p class="fbhint" style="margin:0;font-size:13px">נוח לכם יותר לכתוב במייל? כתבו לנו אל <button class="fbaddr" id="fbAddr" dir="ltr" title="העתקת הכתובת">@@APP_MAIL@@</button></p>
    </div>
    <div class="fbfoot"><span class="fbmsg" id="fbMsg">נצרף גם את מספר הגרסה ופרטים טכניים על המחשב.</span><button class="setbtn" id="fbCancel">ביטול</button><button class="setbtn pri" id="fbSend">שליחה</button></div></div>`;
  document.body.appendChild(p);
  $('#tbFeed').classList.add('on');
  $('#fbText').value = FB.text; $('#fbMail').value = FB.email;
  $('#fbX').onclick = $('#fbCancel').onclick = feedbackClose;
  $$('[data-k]', p).forEach(b => b.onclick = () => { FB.kind = b.dataset.k; feedbackKinds(); });
  $('#fbSend').onclick = feedbackSend;
  $('#fbAddr').onclick = () => { navigator.clipboard.writeText('@@APP_MAIL@@').then(() => toast('הכתובת הועתקה'), () => toast('ההעתקה לא הצליחה')); };
  $('#fbMail').onchange = () => { FB.email = $('#fbMail').value.trim(); feedbackMailKeep(); };
  p.addEventListener('paste', e => {
    const it = [...(e.clipboardData && e.clipboardData.items || [])].find(x => x.type.startsWith('image/'));
    if (!it) return;
    e.preventDefault();
    const f = it.getAsFile(); if (f) feedbackAddFile(f);
  });
  feedbackKinds(); feedbackShots();
  $('#fbText').focus();
}
function feedbackKinds(){ $$('#fbp [data-k]').forEach(b => { b.classList.toggle('on', b.dataset.k === FB.kind); b.setAttribute('aria-checked', b.dataset.k === FB.kind); });
  const t = $('#fbText'), k = FB_KINDS.find(x => x[0] === FB.kind); if (t && k) t.placeholder = k[2]; }

function feedbackShots(){
  const h = $('#fbShots'); if (!h) return;
  const can = FB.imgs.length < 5;
  h.innerHTML = FB.imgs.map((s, i) => `<div class="fbthumb"><img src="${s}" alt=""><button data-del="${i}" title="הסרה">${ICON('close')}</button></div>`).join('')
    + (can ? `<button class="setbtn" id="fbShoot" title="צילום חלון התוכנה כפי שהוא עכשיו">${ICON('camera')}צילום החלון</button><button class="setbtn" id="fbPick">${ICON('image')}צירוף תמונה</button><span class="fbhint">אפשר גם להדביק תמונה (Ctrl+V)</span>` : '');
  $$('[data-del]', h).forEach(b => b.onclick = () => { FB.imgs.splice(+b.dataset.del, 1); feedbackShots(); });
  const s = $('#fbShoot'); if (s) s.onclick = feedbackShoot;
  const pk = $('#fbPick'); if (pk) pk.onclick = () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
    inp.onchange = () => [...inp.files].forEach(feedbackAddFile);
    inp.click();
  };
}

// a big picture is made smaller, so that a report is never too heavy to send
function feedbackFit(src){
  return new Promise(res => {
    if (src.length < 2.5e6) return res(src);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 1920 / im.width);
      const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      res(c.toDataURL('image/jpeg', 0.88));
    };
    im.onerror = () => res(null);
    im.src = src;
  });
}
/** @param {File} f a picture for the report */
function feedbackAddFile(f){
  if (!f || !f.type.startsWith('image/') || FB.imgs.length >= 5) return;
  const r = new FileReader();
  r.onload = async () => {
    let s = String(r.result);
    if (!/^data:image\/(png|jpeg)/.test(s) || s.length > 2.5e6) {
      // another kind of picture (gif, webp, bmp…) becomes a png or a jpeg
      const im = new Image();
      s = await new Promise(res => { im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); res(c.toDataURL('image/png')); }; im.onerror = () => res(null); im.src = s; });
      if (s) s = await feedbackFit(s);
    }
    if (!s) { toast('לא ניתן לקרוא את התמונה'); return; }
    FB.imgs.push(s); feedbackShots();
  };
  r.readAsDataURL(f);
}
async function feedbackShoot(){
  const p = $('#fbp'); if (!p) return;
  feedbackKeep();
  p.classList.add('shoot');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))));
  try {
    const r = await DESK.call('screen_capture', {});
    const s = await feedbackFit(r.png);
    if (s) FB.imgs.push(s);
  } catch(e) { toast('לא ניתן לצלם את החלון: ' + (e && e.message || e)); }
  p.classList.remove('shoot');
  feedbackShots();
}

async function feedbackSend(){
  if (FB.busy) return;
  feedbackKeep();
  const msg = $('#fbMsg');
  const say = (t, err) => { msg.textContent = t; msg.classList.toggle('err', !!err); };
  if (!FB.text.trim()) { say('נשמח אם תכתבו לנו כמה מילים לפני השליחה.', true); $('#fbText').focus(); return; }
  if (FB.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(FB.email)) { say('נראה שיש טעות בכתובת המייל. אפשר לתקן, או להשאיר ריק.', true); $('#fbMail').focus(); return; }
  FB.busy = true; $('#fbSend').disabled = true; say('שולח…');
  try { localStorage.setItem('ok-feedback-email', FB.email); } catch(e) {}
  const ua = navigator.userAgent, win = (ua.match(/Windows NT [\d.]+/) || [''])[0];
  const info = [win, `מסך ${screen.width}×${screen.height}`, `חלון ${innerWidth}×${innerHeight}`, S.theme ? 'ערכת צבע ' + S.theme : ''].filter(Boolean).join(' · ');
  try {
    const r = await DESK.call('feedback_send', { kind: FB.kind, text: FB.text, email: FB.email, version: '@@APP_VERSION@@', info, images: FB.imgs });
    FB.text = ''; FB.imgs = [];
    const p = $('#fbp'); if (p) p.remove(); $('#tbFeed').classList.remove('on');
    toast(r && r.ok ? 'ההודעה הגיעה אלינו. תודה רבה שכתבתם!' : 'תודה שכתבתם! אין חיבור כרגע, וההודעה תישלח מעצמה בפעם הבאה שהתוכנה תיפתח.', 4200);
  } catch(e) {
    say('ההודעה לא נשלחה: ' + (e && e.message || e), true);
  }
  FB.busy = false; const b = $('#fbSend'); if (b) b.disabled = false;
}

document.addEventListener('mousedown', e => { if (e.target.id === 'fbp' && !FB.busy) feedbackClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#fbp')) { e.stopPropagation(); feedbackClose(); } }, true);

// reports that waited are sent a little after the start (the main window only)
if (!/[?&](ws|split)=/.test(location.search)) setTimeout(() => {
  DESK.call('feedback_pending', {}).then(r => { if (r && r.pending) DESK.call('feedback_flush', {}).then(f => { if (f && f.sent) toast(f.sent === 1 ? 'ההודעה ששמרנו לכם נשלחה. תודה!' : `${f.sent} ההודעות ששמרנו לכם נשלחו. תודה!`, 3500); }).catch(() => {}); }).catch(() => {});
}, 20000);
