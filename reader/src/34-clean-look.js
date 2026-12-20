/* =====================================================================
   מראה נקי בסגנון "על התורה": חלונות במרכז המסך, בחירת טקסט,
   שלוש תצוגות (מקראות גדולות / חלונית כפולה / פרשן אחד),
   הערות שוליים בתחתית, ניקוד וטעמים, תפריט סימון, ציוני מקורות
   ===================================================================== */
const K5 = { pops: [], selTimer: null };
if (!S.v5) { S.v5 = 1; S.fnMode = 'pane'; save(); }
// the text view shows the text: a note is its mark, and the mark shows it (the owner's wish, Dec 2026); under the paragraph is still a choice in the settings
if (!S.fnV6) { S.fnV6 = 1; if (S.fnMode === 'pane') S.fnMode = 'popup'; save(); }
if (S.chzVerse == null) S.chzVerse = false;

/* ---------- styles ---------- */
(function(){
  const st = document.createElement('style'); st.id = 'k5css';
  st.textContent = `
#top{flex-wrap:nowrap;gap:6px}
#top #refbox{flex:1;min-width:180px}
#bAdd,#bBm,#bView,#bLinks,#bLibSet,#bZoomOut,#bZoomIn,#bSite,#bNb,#bTools,#bGuide{display:none!important}
#bLib{font-size:0}#bLib::before{content:'';font-size:15px}
/* central windows instead of the side panel */
#panel{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(900px,94vw);max-height:86vh;z-index:900;border:1px solid var(--line);border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.35);overflow:hidden}
#panel #panelhead{background:var(--box);font-size:17px;color:var(--accent)}
#panel #panelhead .x{font-size:18px;border:0;background:none;cursor:pointer;color:var(--muted)}
#okBackdrop{position:fixed;inset:0;background:rgba(25,20,15,.38);z-index:899;display:none}
body.modal-open #okBackdrop{display:block}
.okpop{position:fixed;z-index:950;background:var(--paper);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.28);padding:10px;max-height:80vh;overflow:auto;color:var(--ink)}
/* home */
#home5{max-width:1180px;margin:0 auto;padding:18px 22px}
#home5 .hh{display:flex;align-items:center;gap:14px;margin-bottom:12px}
#home5 .hh h1{margin:0;font-size:30px;color:var(--accent);font-family:var(--font)}
#home5 .hh .grow{flex:1}
#home5 .grid5{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:9px;margin:4px 0 14px}
#home5 .t5{display:flex;align-items:center;gap:9px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:var(--ink);text-decoration:none;cursor:pointer;min-height:44px}
#home5 .t5:hover{border-color:var(--gold);box-shadow:0 3px 10px rgba(0,0,0,.1)}
#home5 .t5 .i{font-size:20px}#home5 .t5 .n{font-family:var(--font);font-weight:bold;font-size:17px;color:var(--accent);line-height:1.15}#home5 .t5 .c{font-size:11px;color:var(--muted)}
#home5 h3{margin:6px 0 4px;font-size:15px;color:var(--accent2)}
#home5 .rec{display:flex;flex-wrap:wrap;gap:6px}
#home5 .rec a{padding:4px 10px;border:1px solid var(--line);border-radius:14px;background:var(--paper);cursor:pointer;font-size:13px;color:var(--ink);text-decoration:none}
#home5 .notice{margin:6px 0}
/* text chooser */
.chz{text-align:center}
.chz .seg{display:inline-flex;flex-wrap:wrap;justify-content:center;gap:4px;margin:6px 0}
.chz .seg button{border:1px solid var(--line);background:var(--box);color:var(--ink);padding:5px 14px;border-radius:4px;cursor:pointer;font-size:15px}
.chz .seg button.on{background:#333;color:#fff;border-color:#333}
.chz .seg.corp button{font-size:13px;padding:3px 10px;border-radius:12px}
.chz .grid{display:flex;flex-wrap:wrap;justify-content:center;gap:4px;margin:10px 0}
.chz .grid button{min-width:42px;padding:6px 6px;border:1px solid var(--line);background:var(--box);border-radius:3px;cursor:pointer;font-family:var(--font);font-size:15px;color:var(--ink)}
.chz .grid button:hover{border-color:var(--gold)}
.chz .grid button.on{background:#333;color:#fff}
.chz .grid .lbl{min-width:42px;padding:6px;font-weight:bold;color:var(--muted)}
.chz .vtog{font-size:13px;color:var(--muted);margin-inline-start:14px;cursor:pointer}
.chz h4{margin:8px 0 2px;color:var(--accent2)}
/* book bar */
#bar.bar5{flex-wrap:nowrap;gap:6px;padding:6px 12px}
#bar.bar5 .title{cursor:pointer;font-family:var(--font);font-size:19px;font-weight:bold;color:var(--accent);white-space:nowrap}
#bar.bar5 .title:hover{text-decoration:underline}
#bar.bar5 .grow{flex:1}
#bar .modes5{display:inline-flex;border:1px solid var(--line);border-radius:6px;overflow:hidden}
#bar .modes5 button{border:0;border-inline-start:1px solid var(--line);background:var(--paper);padding:3px 7px;cursor:pointer;line-height:0}
#bar .modes5 button:first-child{border-inline-start:0}
#bar .modes5 button.on{background:var(--accent);}
#bar .modes5 button.on svg{stroke:#fff}
#bar .modes5 svg{width:24px;height:20px;stroke:var(--accent2);fill:none;stroke-width:1.6}
#bar .bt.tg.off{background:var(--accent);color:#fff;border-color:var(--accent)}
#barMore{display:none;position:absolute;top:100%;left:8px;z-index:20;background:var(--paper);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 30px rgba(0,0,0,.25);padding:8px;min-width:250px;max-height:75vh;overflow:auto}
#barMore.open{display:flex;flex-direction:column;gap:3px}
#barMore .bt{text-align:right;width:100%;border:0!important;background:none!important;padding:5px 8px!important}
#barMore .bt:hover{background:var(--box)!important}
#barMore .bt.on{font-weight:bold;color:var(--accent)}
#barMore .sep5{border-top:1px solid var(--line);margin:4px 0}
#barMore .crumbs,#barMore nav{font-size:12px;padding:4px 8px;color:var(--muted)}
#bar.bar5{position:sticky}
#content>.base#baseText{max-height:44vh;overflow:auto}
#content>.base#baseText+.fnpane{max-height:14vh}
/* footnotes pane */
.fnpane{border-top:1px dashed var(--line);max-height:26vh;overflow:auto;padding:4px 12px 6px;font-size:.8em;line-height:1.55;color:var(--ink);background:var(--paper);font-family:var(--cfont);flex:none}
.fnpane .fni{padding:2px 4px;border-radius:4px}
.fnpane .fni b{color:var(--accent2);margin-inline-end:4px}
.fnpane .fni.flash{background:rgba(255,213,79,.45)}
#content>.fnpane.sticky{position:sticky;bottom:0;box-shadow:0 -4px 10px rgba(0,0,0,.06);z-index:2}
body.fnpanes sup.footnote-marker{cursor:pointer}
body.fnhide .fnpane,body.fnhide sup.footnote-marker{display:none!important}
/* selection menu */
#ctx.selmenu{min-width:0;padding:4px}
#ctx.selmenu a{display:block;padding:4px 10px;white-space:nowrap}
#ctx.selmenu .ctxh{display:none}
/* settings menu */
.setm{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.setm button{display:flex;flex-direction:column;align-items:flex-start;gap:3px;text-align:right;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--paper);cursor:pointer;color:var(--ink)}
.setm button:hover{border-color:var(--gold)}
.setm button b{font-size:15px;color:var(--accent)}.setm button small{color:var(--muted)}
.setm button.danger b{color:#b3261e}
.reftip{max-width:520px}
`;
  document.head.appendChild(st);
})();

/* ---------- small helpers ---------- */
const q5 = s => String(s).replace(/׳/g, "'").replace(/״/g, '"');
const hebQ = n => q5(heb(+n));
function okOpenUrl(url){ DESK.call('open_url', { url }).catch(e => toast('לא ניתן לפתוח את הקישור: ' + e.message)); }
document.addEventListener('click', e => {
  const a = e.target.closest('a[href]'); if (!a) return;
  const h = a.getAttribute('href') || '';
  if (/^https?:\/\//i.test(h)) { e.preventDefault(); e.stopPropagation(); if (!mamIntroLink(h, e.ctrlKey || e.metaKey)) okOpenUrl(h); }
}, true);
function closePops(){ K5.pops.forEach(p => p.remove()); K5.pops = []; }
function popAt(anchor, html, cls = ''){
  closePops();
  const p = document.createElement('div'); p.className = 'okpop ' + cls; p.innerHTML = html;
  document.body.appendChild(p); K5.pops.push(p);
  const place = () => {
    const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: innerWidth / 2, right: innerWidth / 2, bottom: 120, top: 120 };
    const w = p.offsetWidth, h = p.offsetHeight;
    let left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
    if (!anchor) left = (innerWidth - w) / 2;
    let top = r.bottom + 4; if (top + h > innerHeight - 8) top = Math.max(8, innerHeight - h - 8);
    p.style.left = left + 'px'; p.style.top = top + 'px';
  };
  place(); p._place = place;
  return p;
}
document.addEventListener('mousedown', e => { if (!K5.pops.length) return; if (e.target.closest('.okpop') || e.target.closest('[data-popkeep]')) return; closePops(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && K5.pops.length) { closePops(); e.stopPropagation(); } }, true);

/* ---------- side panel → window in the middle of the screen ---------- */
(function(){
  const bd = document.createElement('div'); bd.id = 'okBackdrop'; document.body.appendChild(bd);
  bd.addEventListener('mousedown', () => closePanel());
  const sync = () => document.body.classList.toggle('modal-open', $('#panel').classList.contains('open'));
  new MutationObserver(sync).observe($('#panel'), { attributes: true, attributeFilter: ['class'] });
})();

/* ---------- canonical books never become "translations" of other books ---------- */
const MAS_PFX = /^(משנה|תוספתא|תלמוד בבלי|תלמוד ירושלמי|בבלי|ירושלמי|מסכת)\s+/;
const masName = f => String(f.name || '').replace(MAS_PFX, '').replace(MAS_PFX, '').trim();
/** @param {Reader.Book} f */
function isCanonBase(f){
  if (!f) return false;
  if (TANAKH_N.has(norm(f.name)) || (TANAKH_N.has(norm(f.title)) && !/ על /.test(f.title))) return true;
  return ['משנה', 'בבלי', 'ירושלמי', 'תוספתא'].includes(f.coll) && MAS_N.includes(norm(masName(f))) && !/ על /.test(f.name);
}

/* ---------- citations in the accepted Torah style ---------- */
function corpusShortName(t){
  if (TANAKH_N.has(norm(t.name)) || TANAKH_N.has(norm(t.title))) return { name: t.name, kind: 'tanakh' };
  const m = masName(t);
  if (t.coll === 'משנה') return { name: m, kind: 'mishna' };
  if (t.coll === 'בבלי') return { name: m, kind: 'bavli' };
  if (t.coll === 'ירושלמי') return { name: 'ירושלמי ' + m, kind: 'yer' };
  if (t.coll === 'תוספתא') return { name: 'תוספתא ' + m, kind: 'tos' };
  return null;
}
/** @param {Reader.Book} f */
function torahLoc(f, b, idx){
  const e = b.E[idx]; if (!e) return null;
  const t = f.target != null ? LIB.files[f.target] : f;
  const cn = t && corpusShortName(t); if (!cn) return null;
  const ui = unitIndexOfEntry(b, idx); const u = b.units[ui];
  let ch, vs;
  if (f.target != null) { const a = e.addr || []; ch = a[0] != null ? a[0] : (u && u.val); vs = a[1]; }
  else { ch = e.addr && e.addr[0] != null ? e.addr[0] : (u && u.val); vs = lineKey(b, e) ? e.ord : null; }
  ch = +ch; if (!(ch > 0)) return null;
  let loc;
  if (b.kind0 === 'daf' || cn.kind === 'bavli') loc = hebQ(Math.floor(ch / 2)) + ' ע"' + (ch % 2 ? 'ב' : 'א');
  else loc = hebQ(ch) + (vs > 0 ? ', ' + hebQ(vs) : '');
  return { name: cn.name, loc, label: f.target != null ? f.label : '' };
}
/* ---------- home page: everything on one screen ---------- */
(function(){
  const want = ['mikra', 'targum', 'mishna', 'bavli', 'tosefta', 'yerushalmi', 'midrashH', 'midrash', 'bayit2', 'geonim', 'rishonim', 'acharonim', 'modern'];
  const extra = { bavli: { id: 'bavli', name: 'תלמוד בבלי', icon: '', desc: '' }, tosefta: { id: 'tosefta', name: 'תוספתא', icon: '', desc: '' }, yerushalmi: { id: 'yerushalmi', name: 'תלמוד ירושלמי', icon: '', desc: '' } };
  const byId = new Map(HOME_SECTIONS.map(s => [s.id, s]));
  if (byId.get('mishna')) byId.get('mishna').name = 'משנה';
  const chrono = want.map(id => byId.get(id) || extra[id]).filter(Boolean);
  const topics = HOME_SECTIONS.filter(s => s.topic);
  HOME_SECTIONS.splice(0, HOME_SECTIONS.length, ...chrono, ...topics);
  Object.assign(CAT2SEC, { 'משנה': 'mishna', 'תוספתא': 'tosefta', 'תלמוד בבלי': 'bavli', 'תלמוד ירושלמי': 'yerushalmi' });
})();
const CHZ_SEC = { mikra: 'tanakh', mishna: 'משנה', bavli: 'בבלי', tosefta: 'תוספתא', yerushalmi: 'ירושלמי' };
// the home page while the library is still being read (renderHome, 54-home.js)
function homeWaiting(msg){
  const last = S.lastPlace && LIB.byPath.get(S.lastPlace.p);
  const recent = (S.history || []).slice(0, 8);
  $('#view').innerHTML = `<div id="home5">
    <div class="hh">${LOGO_IMG('54px')}<h1>@@APP_NAME@@</h1><span class="grow"></span>
      ${last ? `<button class="big" id="hCont">▶ המשך: ${esc(last.title)}</button>` : ''}</div>
    ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
    <div class="loading">טוען את הספרייה…</div>
    ${recent.length ? `<h3>נקראו לאחרונה</h3><div class="rec">${recent.map((h, i) => `<a data-hist="${i}">${esc(h.title)} ${esc(h.label || '')}</a>`).join('')}</div>` : ''}
  </div>`;
  $$('#home5 [data-hist]').forEach(d => d.onclick = () => go(S.history[+d.dataset.hist].params));
  if ($('#hCont')) $('#hCont').onclick = () => go(S.lastPlace);
}

/* ---------- "choose a text" window (like Al HaTorah) ---------- */
const SEDARIM = [['זרעים', 0, 11], ['מועד', 11, 23], ['נשים', 23, 30], ['נזיקין', 30, 40], ['קדשים', 40, 51], ['טהרות', 51, 63]];
const PARSHIOT = {
  'בראשית': [['בראשית',1,1],['נח',6,9],['לך לך',12,1],['וירא',18,1],['חיי שרה',23,1],['תולדות',25,19],['ויצא',28,10],['וישלח',32,4],['וישב',37,1],['מקץ',41,1],['ויגש',44,18],['ויחי',47,28]],
  'שמות': [['שמות',1,1],['וארא',6,2],['בא',10,1],['בשלח',13,17],['יתרו',18,1],['משפטים',21,1],['תרומה',25,1],['תצוה',27,20],['כי תשא',30,11],['ויקהל',35,1],['פקודי',38,21]],
  'ויקרא': [['ויקרא',1,1],['צו',6,1],['שמיני',9,1],['תזריע',12,1],['מצורע',14,1],['אחרי מות',16,1],['קדושים',19,1],['אמור',21,1],['בהר',25,1],['בחוקותי',26,3]],
  'במדבר': [['במדבר',1,1],['נשא',4,21],['בהעלותך',8,1],['שלח',13,1],['קרח',16,1],['חקת',19,1],['בלק',22,2],['פינחס',25,10],['מטות',30,2],['מסעי',33,1]],
  'דברים': [['דברים',1,1],['ואתחנן',3,23],['עקב',7,12],['ראה',11,26],['שופטים',16,18],['כי תצא',21,10],['כי תבוא',26,1],['נצבים',29,9],['וילך',31,1],['האזינו',32,1],['וזאת הברכה',33,1]],
};
const CORP5 = [['tanakh', 'מקרא'], ['משנה', 'משנה'], ['בבלי', 'תלמוד בבלי'], ['תוספתא', 'תוספתא'], ['ירושלמי', 'תלמוד ירושלמי']];
// the lists are kept until the library or its links change (buildLinks forgets them), and made in the background after a scan
const CORPB = { files: null, m: new Map() };
function corpBooks(c){
  if (CORPB.files !== LIB.files) { CORPB.files = LIB.files; CORPB.m.clear(); }
  if (CORPB.m.has(c)) return CORPB.m.get(c);
  const out = [];
  if (c === 'tanakh') {
      TANAKH.forEach((n, i) => { const cands = LIB.files.filter(f => f.supported && f.role == null && f.target == null && norm(f.name) === norm(n)); const f = cands.find(x => x.mine) || cands[0] || (LIB.keyMap.get(norm(n)) != null ? LIB.files[LIB.keyMap.get(norm(n))] : null); if (f) out.push({ f, nm: n, grp: i < 5 ? 'תורה' : i < 26 ? 'נביאים' : 'כתובים' }); });
  } else {
    const seen = new Set();
    const fs = LIB.files.filter(x => x.supported && x.coll === c && x.role == null && x.target == null && MAS_N.includes(norm(masName(x))));
    fs.sort((a, b) => MAS_N.indexOf(norm(masName(a))) - MAS_N.indexOf(norm(masName(b))) || (b.mine ? 1 : 0) - (a.mine ? 1 : 0));
    for (const f of fs) { const k = norm(masName(f)); if (seen.has(k)) continue; seen.add(k); const i = MAS_N.indexOf(k); const sd = SEDARIM.find(s => i >= s[1] && i < s[2]); out.push({ f, nm: masName(f), grp: sd ? sd[0] : '' }); }
  }
  CORPB.m.set(c, out);
  return out;
}
function corpBooksPrep(){ if (!LIB.ready) return; let i = 0; const step = () => { if (i < CORP5.length) { corpBooks(CORP5[i++][0]); (window.requestIdleCallback || setTimeout)(step); } }; step(); }
/** @param {Reader.Book} f */
function corpOfFile(f){
  if (!f) return null;
  const t = f.target != null ? LIB.files[f.target] : f;
  if (TANAKH_N.has(norm(t.name))) return 'tanakh';
  return ['משנה', 'בבלי', 'תוספתא', 'ירושלמי'].includes(t.coll) ? t.coll : null;
}
/** @param {Reader.Book} f */
async function gotoChapterVerse(f, ch, vs){
  const b = await loadBook(f.id);
  let ui = b.units.findIndex(u => +u.val === ch); if (ui < 0) ui = Math.min(ch, b.units.length - 1);
  const u = b.units[ui]; let k = null;
  if (vs > 1) for (let i = u.start; i < u.end; i++) { const e = b.E[i]; if (!e.h && e.ord === vs && lineKey(b, e)) { k = lineKey(b, e); break; } }
  closePanel(); go({ p: f.path, u: ui, k });
}
function openChooser(corp){
  const curF = ST.bookId != null ? LIB.files[ST.bookId] : null;
  const curT = curF && (curF.target != null ? LIB.files[curF.target] : curF);
  const avail = CORP5.filter(([c]) => corpBooks(c).length);
  if (!avail.length) { toast('לא נמצאו בספרייה ספרי מקרא, משנה או תלמוד'); return; }
  const st = { corp: corp && avail.some(a => a[0] === corp) ? corp : (corpOfFile(curF) && avail.some(a => a[0] === corpOfFile(curF)) ? corpOfFile(curF) : avail[0][0]), grp: null, book: null, mode: 'ch', unit: null };
  const body = openPanel('בחרו טקסט', '<div class="chz" id="chz"></div>');
  const draw = async () => {
    const books = corpBooks(st.corp);
    const groups = [...new Set(books.map(x => x.grp))];
    if (!st.book || !books.includes(st.book)) st.book = books.find(x => curT && x.f.id === curT.id) || books.find(x => x.grp === (st.grp || groups[0])) || books[0];
    st.grp = st.book.grp;
    const isTorah = st.corp === 'tanakh' && PARSHIOT[st.book.nm];
    if (st.mode === 'par' && !isTorah) st.mode = 'ch';
    const isDaf = st.corp === 'בבלי';
    let gridHtml = '<div class="loading">טוען…</div>';
    $('#chz').innerHTML = `
      ${avail.length > 1 ? `<div class="seg corp">${avail.map(([c, n]) => `<button data-corp="${c}" class="${c === st.corp ? 'on' : ''}">${n}</button>`).join('')}</div><br>` : ''}
      ${groups.length > 1 ? `<div class="seg">${groups.map(g => `<button data-grp="${esc(g)}" class="${g === st.grp ? 'on' : ''}">${esc(g)}</button>`).join('')}</div><br>` : ''}
      <div class="seg">${books.filter(x => x.grp === st.grp).map(x => `<button data-bk="${x.f.id}" class="${x === st.book ? 'on' : ''}">${esc(x.nm)}</button>`).join('')}</div><br>
      <div class="seg">${isTorah ? `<button data-mode="par" class="${st.mode === 'par' ? 'on' : ''}">בחרו פרשה</button>` : ''}<button data-mode="ch" class="${st.mode === 'ch' ? 'on' : ''}">בחרו ${isDaf ? 'דף' : 'פרק שלם'}</button><label class="vtog"><input type="checkbox" id="chzV" ${S.chzVerse ? 'checked' : ''}> בחירה גם לפי ${st.corp === 'tanakh' ? 'פסוק' : isDaf ? 'קטע' : st.corp === 'ירושלמי' ? 'הלכה' : st.corp === 'תוספתא' ? 'הלכה' : 'משנה'}</label></div>
      <div class="grid" id="chzG">${gridHtml}</div><div id="chzVs"></div>`;
    $$('#chz [data-corp]').forEach(x => x.onclick = () => { st.corp = x.dataset.corp; st.book = null; st.grp = null; draw(); });
    $$('#chz [data-grp]').forEach(x => x.onclick = () => { st.grp = x.dataset.grp; st.book = books.find(y => y.grp === st.grp); draw(); });
    $$('#chz [data-bk]').forEach(x => x.onclick = () => { st.book = books.find(y => y.f.id === +x.dataset.bk); draw(); });
    $$('#chz [data-mode]').forEach(x => x.onclick = () => { st.mode = x.dataset.mode; draw(); });
    $('#chzV').onchange = e => { S.chzVerse = e.target.checked; save(); $('#chzVs').innerHTML = ''; };
    const f = st.book.f;
    if (st.mode === 'par') {
      $('#chzG').innerHTML = PARSHIOT[st.book.nm].map(([n, c, v]) => `<button data-par="${c},${v}">${esc(n)}</button>`).join('');
      $$('#chzG [data-par]').forEach(x => x.onclick = () => { const [c, v] = x.dataset.par.split(',').map(Number); gotoChapterVerse(f, c, v); });
      return;
    }
    let b; try { b = await loadBook(f.id); } catch(e) { $('#chzG').innerHTML = '<div class="empty">לא ניתן לקרוא את הספר</div>'; return; }
    if (!$('#chzG') || st.book.f !== f) return;
    const curU = curT && curT.id === f.id ? ST.unit : -1;
    const lbl = u => String(u.title || '').replace(/^(פרק|דף|הלכה)\s+/, '').replace(/^.*?פרק[\s-]+/, '');
    $('#chzG').innerHTML = `<span class="lbl">${isDaf ? 'דף:' : 'פרק:'}</span>` + b.units.map((u, i) => `<button data-u="${i}" class="${i === curU ? 'on' : ''}">${esc(lbl(u) || heb(i + 1))}</button>`).join('');
    $$('#chzG [data-u]').forEach(x => x.onclick = () => {
      const ui = +x.dataset.u;
      if (!S.chzVerse) { closePanel(); go({ p: f.path, u: ui }); return; }
      const lines = unitLineIdx(b, b.units[ui]);
      if (lines.length < 2) { closePanel(); go({ p: f.path, u: ui }); return; }
      $$('#chzG [data-u]').forEach(y => y.classList.toggle('on', y === x));
      $('#chzVs').innerHTML = `<h4>${esc(b.units[ui].title || '')}</h4><div class="grid">${lines.map(i => `<button data-k="${esc(lineKey(b, b.E[i]))}">${heb(b.E[i].ord).replace(/[׳״]/g, '')}</button>`).join('')}</div>`;
      $$('#chzVs [data-k]').forEach(y => y.onclick = () => { closePanel(); go({ p: f.path, u: ui, k: y.dataset.k }); });
    });
  };
  draw();
}

/* ---------- the book bar: few buttons, the rest under "⋯" ---------- */
const MODE_NAME = { cmp: 'השוואת נוסחים', par: 'מקור ותרגום', syn: 'כתבי יד ודפוסים' };
function unitMarks(b){
  const u = b.units[ST.unit]; let s = '';
  if (u) for (let i = u.start; i < u.end && s.length < 20000; i++) s += b.E[i].html;
  return { n: /[ְ-ׇֻּׁׂ]/.test(s), t: /[֑-֯]/.test(s), fn: /class="footnote/.test(s) };
}
/** @param {Reader.Book} f */
function barShort(f, b, hasMG){
  const bar = $('#bar'); bar.classList.add('bar5');
  const title = $('.title', bar);
  const more = document.createElement('div'); more.id = 'barMore';
  const keep = ['uPrev', 'selUnit', 'uNext', 'selParsha', 'bParent'];
  const kids = Array.from(bar.children).filter(x => x !== title && !keep.includes(x.id) && !x.classList.contains('grow'));
  const mk = unitMarks(b);
  const corpNav = corpOfFile(f);
  title.textContent = f.title + ' ▾'; title.title = 'בחירת ספר ופרק';
  title.onclick = () => corpNav ? openChooser(corpNav) : openToc(f, b);
  // the "more" menu
  const sec = (label) => { const d = document.createElement('div'); d.className = 'sep5'; more.appendChild(d); };
  for (const x of kids) {
    if (x.dataset && x.dataset.mode) { x.textContent = MODE_NAME[x.dataset.mode] || x.textContent; }
    if (x.id === 'bNav') { x.remove(); continue; }
    const LBL = { bNewWin: 'פתיחה בלשונית חדשה', bMark: 'הוספת סימניה', bPrint: 'הדפסה', bToc: 'תוכן עניינים', bFind: 'חיפוש בספר' };
    if (LBL[x.id]) x.textContent = LBL[x.id];
    more.appendChild(x);
  }
  sec(); more.insertAdjacentHTML('beforeend', `<button class="bt" id="bZo5">הקטנת טקסט (−)</button><button class="bt" id="bZi5">הגדלת טקסט (+)</button>`);
  const tg = (id, on, a, b2, t) => `<button class="bt tg ${on ? '' : 'off'}" id="${id}" title="${t}">${on ? a : b2}</button>`;
  const grp = document.createElement('span'); grp.style.cssText = 'display:inline-flex;gap:6px;align-items:center';
  grp.innerHTML = `
      ${mk.n || !S.nikud ? tg('bNik5', S.nikud, 'הסרת ניקוד', 'החזרת ניקוד', 'הסרת הניקוד מהטקסט; לחיצה נוספת מחזירה') : ''}
      ${mk.t || !S.teamim ? tg('bTea5', S.teamim, 'הסרת טעמים', 'החזרת טעמים', 'הסרת טעמי המקרא; לחיצה נוספת מחזירה') : ''}
      ${hasMG ? '<span class="modes5"></span>' : ''}
      <button class="bt" id="bMore5" data-popkeep title="עוד פעולות">⋯</button>`;
  const grow = $('.grow', bar) || (() => { const g = document.createElement('span'); g.className = 'grow'; bar.appendChild(g); return g; })();
  grow.after(grp); bar.appendChild(more); bar.style.position = 'sticky';
  if ($('#bNik5')) $('#bNik5').onclick = () => { S.nikud = !S.nikud; save(); rerender(); };
  if ($('#bTea5')) $('#bTea5').onclick = () => { S.teamim = !S.teamim; save(); rerender(); };
  $('#bMore5').onclick = e => { e.stopPropagation(); more.classList.toggle('open'); };
  $('#bZo5').onclick = () => zoom(-1); $('#bZi5').onclick = () => zoom(1);
  more.addEventListener('click', e => { if (e.target.closest('.bt')) more.classList.remove('open'); });
  // buttons added later by the desktop bridge (original file / folder) go into the menu too
  new MutationObserver(() => { ['bOrig', 'bReveal'].forEach(id => { const x = bar.querySelector('#' + id); if (x && x.parentNode === bar) more.appendChild(x); }); }).observe(bar, { childList: true });
  document.documentElement.style.setProperty('--k5off', Math.round(bar.getBoundingClientRect().bottom + 6) + 'px');
}
document.addEventListener('mousedown', e => { const m = $('#barMore'); if (m && m.classList.contains('open') && !e.target.closest('#barMore') && !e.target.closest('#bMore5')) m.classList.remove('open'); });

/* ---------- commentators: helpers ---------- */
function covers5(key){ const sec = key.split('#')[0], vn = +key.split('#')[1]; return x => x.key === key || x.key === sec || (x.v1 && x.key.split('#')[0] === sec && +x.key.split('#')[1] <= vn && x.v1 >= vn); }
function transOf(k){
  const p = pairOf(k); if (p && p !== k) return p;
  const strip = t => norm(t).replace(/\s*-?\s*תרגו[םמ](\s+עברי)?$/, '').trim();
  const base = strip(k.title);
  return childMetas(LIB.files[k.target] || k).find(x => x !== k && norm(x.title) !== norm(k.title) && strip(x.title) === base) || null;
}
const isTransName = k => /תרגום( עברי)?\s*$|\(עברית\)\s*$/.test(k.title || '');
/** @param {Reader.Book} f */
function commList(f){ const kids = childMetas(f).slice().sort((a, c) => chronoKey(a) - chronoKey(c)); return kids.filter(k => !(isTransName(k) && kids.some(o => o !== k && transOf(o) === k))); }
function blockHtml(c, bl){ return bl.idx.map(i => render(c.E[i].html)).join('<br>'); }

/* ---------- footnotes at the bottom of every text, with their own scrolling ---------- */
let FN5 = 0;
function fnPanes(root){
  document.body.classList.add('fnpanes');
  const targets = $$('#baseText, .plain', root || document);
  for (const t of targets) {
    if (t.dataset.fn5) continue;
    if (t.matches('#baseText') && t.closest('.mg2')) continue;
    if (targets.some(o => o !== t && o.contains(t) && !o.matches('#baseText'))) continue;
    const fns = $$('i.footnote', t); if (!fns.length) continue;
    t.dataset.fn5 = 1;
    const pane = document.createElement('div'); pane.className = 'fnpane';
    fns.forEach((fn, i) => {
      const id = 'fn5_' + (++FN5);
      const mk = fn.previousElementSibling && fn.previousElementSibling.matches('sup.footnote-marker') ? fn.previousElementSibling : null;
      if (mk) mk.dataset.fn5 = id;
      pane.insertAdjacentHTML('beforeend', `<div class="fni" id="${id}"><b>${esc(mk ? mk.textContent : String(i + 1))}</b>${fn.innerHTML}</div>`);
    });
    if (t.matches('.plain') && t.parentNode && t.parentNode.id === 'content') { pane.classList.add('sticky'); t.parentNode.appendChild(pane); }
    else t.after(pane);
  }
}
window.addEventListener('click', e => {
  const mk = e.target.closest && e.target.closest('sup.footnote-marker[data-fn5]'); if (!mk) return;
  const it = document.getElementById(mk.dataset.fn5); if (!it) return;
  e.stopPropagation(); e.preventDefault();
  const pane = it.parentNode; pane.scrollTop = it.offsetTop - pane.offsetTop - 4;
  $$('.fni.flash').forEach(x => x.classList.remove('flash')); it.classList.add('flash'); setTimeout(() => it.classList.remove('flash'), 1800);
}, true);
// the footnotes toggle in the book bar
/** @param {Reader.Book} f */
function barNotes(f, b){
  const grp = $('#bMore5') && $('#bMore5').parentNode; if (!grp) return;
  const anyFn = unitMarks(b).fn || (f.children || []).length;
  if (!anyFn) return;
  const bt = document.createElement('button'); bt.className = 'bt tg' + (S.fnHide ? ' off' : ''); bt.id = 'bFn5';
  bt.textContent = S.fnHide ? 'הצגת הערות' : 'הסתרת הערות'; bt.title = 'הערות שוליים';
  bt.onclick = () => { S.fnHide = !S.fnHide; save(); applySettings(); bt.textContent = S.fnHide ? 'הצגת הערות' : 'הסתרת הערות'; bt.classList.toggle('off', !!S.fnHide); };
  grp.insertBefore(bt, grp.querySelector('.modes5') || $('#bMore5'));
}

/* (selecting text opens the menu: 56-context.js) */

/* ---------- settings menu, search window explanation, wiping the program's library ---------- */
async function wipeLibrary(){
  const body = openPanel('מחיקת האינדקס והספרים מהתוכנה', `<div class="notice">הפעולה מוחקת מתוך התוכנה בלבד:
    <ul><li>את האינדקס (של החיפוש בספרייה ושל החיפוש בקבצים)</li><li>את רשימת הספרים והתיקיות שבתוכנה, וטקסטים מומרים שנשמרו</li><li>ספרים שהוספתם לתוכנה בכפתור "הוספת ספרים" (עותקים פנימיים)</li></ul>
    <b>הקבצים שבמחשב שלך לא נמחקים, לא מוזזים ולא משתנים.</b> סימניות, הערות אישיות והגדרות התצוגה נשמרים.<br>
    אחרי המחיקה התוכנה תיפתח בלי ספרים. כדי להחזיר אותם: הגדרות ← תיקיות הספרייה ← מקומות הספרייה.</div>
    <label class="chk"><input type="checkbox" id="wpOk"> הבנתי, למחוק מהתוכנה</label>
    <div class="row"><button class="pbtn pri" id="wpGo" disabled>מחיקה</button><button class="pbtn" id="wpNo">ביטול</button></div>`);
  $('#wpOk').onchange = e => $('#wpGo').disabled = !e.target.checked;
  $('#wpNo').onclick = closePanel;
  $('#wpGo').onclick = async () => {
    $('#wpGo').disabled = true; $('#wpGo').textContent = 'מוחק…';
    try { if (WATCH.timer) { clearInterval(WATCH.timer); WATCH.timer = null; } } catch(e) {}
    try { if (FX.timer) { clearInterval(FX.timer); FX.timer = null; } } catch(e) {}
    for (const st of ['idx', 'bloom', 'conv', 'files']) await IDB.clear(st);
    for (const k of ['titles', 'roots', 'fixed', 'otzLinks', 'otzPairs', 'meta', 'index', 'idxMeta']) { try { await IDB.del('kv', k); } catch(e) {} }
    try { await IDB.clear('kv'); } catch(e) {}
    try { await addedWipe(); } catch(e) { console.warn(e); }   // the added books: the program's own copies (09-added-store.ts)
    try { await DESK.call('wipe', {}); } catch(e) { console.warn(e); }
    DESK.store.set('fixedBak', DESK.store.get('fixed') || {}); DESK.store.set('extraBak', DESK.store.get('extra') || []); DESK.store.set('fixed', Object.fromEntries(FIXED.map(s => [s.key, '']))); DESK.store.set('extra', []); DESK.store.set('cleared', true);
    S.lastPlace = null; S.tabs = null; save();
    LIB.roots = []; LIB.files = []; LIB.byPath = new Map(); CACHE.clear();
    INDEX.ready = false; INDEX.blooms.clear();
    closePanel(); toast('האינדקס והספרים נמחקו מהתוכנה. הקבצים במחשב לא נגעו.', 6000);
    setTimeout(() => location.reload(), 900);
  };
}
$('#bSearch').textContent = 'חיפוש';
$('#bNavTop').textContent = 'בחירת טקסט';
$('#bNavTop').onclick = () => basePanel();
window.addEventListener('hashchange', closePops);

