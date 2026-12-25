/* =====================================================================
   Printing a PDF, straight from the program, in ONE window of its own
   (the owner's choice, Dec 2026: no second dialog). The window chooses
   the printer, the pages (all, this one, those on the screen, or a list
   like "1-5, 8, 11-13"), copies, both sides, colour, and under "עוד"
   the paper, two pages a sheet, odd/even pages and the quality; a
   preview shows the sheets. The pages are drawn at print sharpness by
   the engine (or pdf.js) — the first ones already while the window is
   open — laid out in the page itself (#pdfPrintBox, shown only in
   print), and the program (src-tauri print.rs: WebView2's own printing)
   sends them to the printer. Without the program (the test server, or a
   WebView2 too old) the browser's print dialog prints the same box.
   ===================================================================== */
const PDF_PRINT_DPI = 200; // "רגילה"; "גבוהה" = 300
{ const st = document.createElement('style'); st.textContent = `
#pdfPrintBox{display:none}
@page pp{margin:0}
@page ppl{size:landscape;margin:0}
@media print{
  body.pdfprinting>*:not(#pdfPrintBox){display:none!important}
  html:has(body.pdfprinting),body.pdfprinting{height:auto!important;min-height:0!important;overflow:visible!important;background:#fff!important;display:block!important;margin:0!important;padding:0!important}
  body.pdfprinting #pdfPrintBox{display:block!important}
  #pdfPrintBox .s{page:pp;direction:ltr;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;gap:0;overflow:hidden;break-after:page}
  #pdfPrintBox .s.l{page:ppl}
  #pdfPrintBox .s:last-child{break-after:auto}
  #pdfPrintBox img{max-width:100%;max-height:100%;object-fit:contain}
  #pdfPrintBox .s.two img{max-width:50%}
}
.pp{display:grid;grid-template-columns:minmax(300px,1fr) 230px;gap:18px;min-width:560px;font-family:var(--ui)}
.pp .ppopt{display:flex;flex-direction:column;gap:9px;min-width:0}
.pp .pprow{display:grid;grid-template-columns:110px 1fr;align-items:center;gap:8px}
.pp .pprow>span:first-child{color:var(--muted);font-size:13px}
.pp select,.pp input[type=number],.pp input[type=text]{width:100%;box-sizing:border-box;padding:5px 6px;border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);font:inherit;font-size:13px}
.pp input[type=number]{width:80px;text-align:center}
.pp .ppgrp{display:flex;flex-direction:column;gap:5px;padding:8px 10px;border:1px solid var(--line);border-radius:8px}
.pp .ppgrp>b{font-size:13px;font-weight:600;margin-bottom:2px}
.pp .ppgrp label{display:flex;align-items:center;gap:6px;font-size:13px}
.pp .ppgrp label small{color:var(--muted)}
.pp #prPages{flex:1;min-width:0}
.pp #prPages.bad{border-color:#c0392b}
.pp details summary{cursor:pointer;color:var(--brand,#005873);font-size:13px;padding:2px 0;list-style-position:inside}
.pp details[open] summary{margin-bottom:8px}
.pp details>div{display:flex;flex-direction:column;gap:9px}
.pp .ppfoot{display:flex;align-items:center;gap:8px;margin-top:4px}
.pp .ppfoot .grow{flex:1}
.pp .pdfprbar{height:6px;border-radius:3px;background:var(--line);overflow:hidden}
.pp .pdfprbar i{display:block;height:100%;width:0;background:var(--brand,#005873);transition:width .15s}
.pp small{color:var(--muted)}
.pp .ppside{display:flex;flex-direction:column;align-items:center;gap:8px}
.pp .ppsheet{position:relative;width:200px;height:283px;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;gap:2px;overflow:hidden}
.pp .ppsheet img,.pp .ppsheet i{max-width:100%;max-height:100%;object-fit:contain;display:block}
.pp .ppsheet.two img,.pp .ppsheet.two i{max-width:50%}
.pp .ppsheet i{width:70%;height:80%;background:repeating-linear-gradient(0deg,#eee 0 8px,#fff 8px 14px)}
.pp .ppnav{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted)}
.pp .ppnav button{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:5px;width:26px;height:24px;cursor:pointer}
.pp .ppnav button:disabled{opacity:.4;cursor:default}
.pp .ppsum{font-size:12.5px;color:var(--ink);text-align:center}
`; document.head.appendChild(st); }

/** a page drawn at `dpi` (print sharpness, or small for the preview), as a canvas */
async function pdfPrintPage(n, dpi = PDF_PRINT_DPI){
  const s = pdfSz(n - 1); let k = dpi / 72;
  if (s.w * k * s.h * k > 9e6 * (dpi / PDF_PRINT_DPI) ** 2) k = Math.sqrt(9e6 * (dpi / PDF_PRINT_DPI) ** 2 / (s.w * s.h)); // a huge page: not past ~9 million pixels at 200 dpi
  if (PDFV.nat) {
    const buf = await DESK.callBin('pdf_page', { path: PDFV.nat.path, page: n - 1, w: Math.max(1, Math.round(s.w * k)), h: Math.max(1, Math.round(s.h * k)), rot: PDFV.rot / 90 });
    return pdfCanvasOf(buf);
  }
  const page = await PDFV.doc.getPage(n);
  const vp = page.getViewport({ scale: k, rotation: pdfRotOf(page) });
  const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  await page.render({ canvas: null, canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
  return cv;
}
/** "1-5, 8, 11-13" → [1..5, 8, 11..13] (in the order written, each page once); `bad` when something is not a page */
function pdfParsePages(t, N){
  const out = [], seen = new Set(); let bad = false;
  for (const part of String(t || '').split(/[,;،\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:[-–־](\d+))?$/);
    if (!m) { bad = true; continue; }
    let a = +m[1], z = m[2] ? +m[2] : a;
    if (a < 1 || a > N) { bad = true; continue; }
    z = Math.min(N, Math.max(1, z));
    const st = a <= z ? 1 : -1;
    for (let p = a; st > 0 ? p <= z : p >= z; p += st) if (!seen.has(p)) { seen.add(p); out.push(p); }
  }
  return { list: out, bad: bad || !out.length };
}
/** the pages now on the screen (at least partly) */
function pdfPagesOnScreen(){
  const m = $('#main').getBoundingClientRect(), out = [];
  PDFV.pages.forEach((el, k) => { const r = el.getBoundingClientRect(); if (r.bottom > m.top + 4 && r.top < m.bottom - 4 && r.right > m.left && r.left < m.right) out.push(k + 1); });
  return out.length ? out : [PDFV.cur];
}
const pdfRangeText = l => { // [1,2,3,5] → "1-3, 5"
  const out = []; for (let k = 0; k < l.length;) { let j = k; while (j + 1 < l.length && l[j + 1] === l[j] + 1) j++; out.push(j > k ? `${l[k]}-${l[j]}` : `${l[k]}`); k = j + 1; } return out.join(', ');
};
function pdfPrintGone(){
  const box = $('#pdfPrintBox'); if (box) { (box._urls || []).forEach(u => URL.revokeObjectURL(u)); box.remove(); }
  document.body.classList.remove('pdfprinting');
}
const PP = { cache: new Map(), dpi: 0, key: '', th: new Map(), printers: null, caps: new Map() };
function ppReset(){ for (const v of PP.cache.values()) URL.revokeObjectURL(v.url); PP.cache.clear(); PP.th.clear(); }
/** the printers (the program only): asked once a run */
async function ppPrinters(){
  if (PP.printers) return PP.printers;
  if (!DESK.T) return (PP.printers = { printers: [], native: false });
  try { const r = await DESK.T.invoke('print_printers'); return (PP.printers = Object.assign({ native: true }, r)); }
  catch(e) { return (PP.printers = { printers: [], native: false }); }
}
async function ppCaps(name){
  if (!name || !DESK.T) return null;
  if (!PP.caps.has(name)) PP.caps.set(name, DESK.T.invoke('print_caps', { printer: name }).catch(() => null));
  return PP.caps.get(name);
}
/** a page at print sharpness, kept as a PNG while the window is open (the same picture is printed) */
function ppFull(n, dpi){
  const key = PDFV.key + '|' + PDFV.rot;
  if (PP.key !== key || PP.dpi !== dpi) { ppReset(); PP.key = key; PP.dpi = dpi; }
  let v = PP.cache.get(n); if (v) return v.p;
  const p = pdfPrintPage(n, dpi).then(cv => new Promise(r => cv.toBlob(r, 'image/png')).then(blob => {
    const land = cv.width > cv.height; cv.width = 0;
    if (!blob) throw new Error('blob');
    const url = URL.createObjectURL(blob); const e = PP.cache.get(n); if (e) Object.assign(e, { url, land });
    return { url, land };
  }));
  PP.cache.set(n, v = { p }); p.catch(() => PP.cache.delete(n));
  return p;
}
/** a small picture of a page for the preview */
function ppThumb(n){
  const key = PDFV.key + '|' + PDFV.rot + '|' + n;
  if (!PP.th.has(key)) PP.th.set(key, pdfPrintPage(n, Math.max(12, 260 / pdfSz(n - 1).w * 72)).then(cv => { const u = cv.toDataURL('image/jpeg', .8); cv.width = 0; return u; }).catch(() => ''));
  return PP.th.get(key);
}

function pdfPrint(){
  const f = LIB.files[ST.bookId]; if (!f || !$('#pdfv')) return;
  const N = PDFV.pages.length, cur = PDFV.cur, vis = pdfPagesOnScreen();
  const o = Object.assign({ duplex: 'one', color: true, per: 1, parity: 'all', q: PDF_PRINT_DPI, paper: {} }, S.pdfPrint || {});
  const visTxt = pdfRangeText(vis);
  const body = openPanel('הדפסה', `<div class="pp">
    <div class="ppopt">
      <div class="pprow" id="ppPrnRow" hidden><span>מדפסת</span><select id="prPrinter"></select></div>
      <div class="ppgrp"><b>עמודים</b>
        <label><input type="radio" name="pdfpr" value="all" checked> כל הספר <small>(${N.toLocaleString()})</small></label>
        <label><input type="radio" name="pdfpr" value="cur"> העמוד הזה <small>(${cur})</small></label>
        ${visTxt !== String(cur) ? `<label><input type="radio" name="pdfpr" value="vis"> העמודים שעל המסך <small>(${visTxt})</small></label>` : ''}
        <label><input type="radio" name="pdfpr" value="rng"> עמודים: <input type="text" id="prPages" dir="ltr" autocomplete="off" spellcheck="false" placeholder="1-5, 8, 11-13" value="${cur}-${Math.min(N, cur + 9)}"></label>
      </div>
      <div class="pprow ppnat" hidden><span>עותקים</span><input type="number" id="prCopies" min="1" max="999" value="1"></div>
      <div class="pprow ppnat" id="ppDupRow" hidden><span>שני צדי הדף</span><select id="prDuplex"><option value="one">צד אחד</option><option value="long">שני הצדדים (כמו ספר)</option><option value="short">שני הצדדים (היפוך למעלה)</option></select></div>
      <div class="pprow ppnat" id="ppColRow" hidden><span>צבע</span><select id="prColor"><option value="1">צבע</option><option value="0">שחור־לבן</option></select></div>
      <details id="prMore"><summary>עוד אפשרויות</summary><div>
        <div class="pprow ppnat" id="ppPaperRow" hidden><span>נייר</span><select id="prPaper"></select></div>
        <div class="pprow"><span>עמודים בכל דף</span><select id="prPer"><option value="1">עמוד אחד</option><option value="2">שני עמודים זה ליד זה</option></select></div>
        <div class="pprow"><span>אילו מהם</span><select id="prParity"><option value="all">כולם</option><option value="odd">האי־זוגיים בלבד</option><option value="even">הזוגיים בלבד</option></select></div>
        <div class="pprow"><span>איכות</span><select id="prQ"><option value="d" hidden>חדה, ישר למדפסת (מומלץ)</option><option value="200">כתמונה, רגילה</option><option value="300">כתמונה, גבוהה (איטית יותר)</option></select></div>
      </div></details>
      <div class="ppfoot"><small id="prNote"></small><span class="grow"></span><button class="bt" id="prStop" hidden>עצירה</button><button class="bt pbtn pri" id="prGo">הדפסה</button></div>
      <div id="prProg" hidden><div class="pdfprbar"><i></i></div><small></small></div>
    </div>
    <div class="ppside"><div class="ppsheet" id="prSheet"></div><div class="ppnav"><button id="prPrevS" title="הדף הקודם">›</button><span id="prSheetN"></span><button id="prNextS" title="הדף הבא">‹</button></div><div class="ppsum" id="prSum"></div></div>
  </div>`);
  const q = s => $(s, body);
  q('#prDuplex').value = o.duplex; q('#prColor').value = o.color ? '1' : '0'; q('#prPer').value = String(o.per); q('#prParity').value = o.parity; q('#prQ').value = String(o.q);
  // straight onto the printer (the engine draws on the printer itself: `pdf_print`) where it can be done, unless
  // the user chose the pictures; the pictures' sharpness chosen last stays for the day it is needed
  const direct = () => q('#prQ').value === 'd';
  const dpiNow = () => direct() ? +o.q || PDF_PRINT_DPI : +q('#prQ').value;
  if (o.per !== 1 || o.parity !== 'all' || (o.how === 'pic' && +o.q !== PDF_PRINT_DPI)) q('#prMore').open = true;
  let canDirect = false;
  const keep = () => {
    S.pdfPrint = Object.assign({}, S.pdfPrint || {}, { printer: q('#prPrinter').value || (S.pdfPrint || {}).printer, duplex: q('#prDuplex').value, color: q('#prColor').value === '1', per: +q('#prPer').value, parity: q('#prParity').value, q: dpiNow(), how: canDirect ? (direct() ? 'direct' : 'pic') : o.how, paper: o.paper });
    if (!direct()) o.q = dpiNow();
    save();
  };
  // which pages, as a list, and as sheets
  const chosen = () => {
    const how = $('input[name="pdfpr"]:checked', body).value;
    let list, bad = false;
    if (how === 'all') list = Array.from({ length: N }, (_, k) => k + 1);
    else if (how === 'cur') list = [cur];
    else if (how === 'vis') list = vis.slice();
    else ({ list, bad } = pdfParsePages(q('#prPages').value, N));
    const par = q('#prParity').value;
    if (par !== 'all') list = list.filter(p => (p % 2 === 1) === (par === 'odd'));
    q('#prPages').classList.toggle('bad', how === 'rng' && bad);
    const per = +q('#prPer').value, sheets = [];
    for (let k = 0; k < list.length; k += per) sheets.push(list.slice(k, k + per));
    return { list, sheets, bad: how === 'rng' && bad, per };
  };
  let sh = 0, prepTok = 0, printing = false;
  const paper = () => { const p = q('#prPaper'); const v = p && !q('#ppPaperRow').hidden ? p.value : ''; return v ? v.split('x').map(Number) : null; };
  const drawPreview = async () => {
    const c = chosen(), box = q('#prSheet'); if (!box) return;
    const n = c.sheets.length; sh = Math.max(0, Math.min(sh, n - 1));
    const pg = c.sheets[sh] || [];
    // the sheet's shape: the paper chosen (or A4), turned for a wide page or two pages side by side
    const [pw, ph] = paper() || [210, 297];
    const wide = c.per === 2 || (pg[0] && pdfSz(pg[0] - 1).w > pdfSz(pg[0] - 1).h);
    const [W, H] = wide ? [Math.max(pw, ph), Math.min(pw, ph)] : [Math.min(pw, ph), Math.max(pw, ph)];
    const sc = Math.min(220 / W, 283 / H);
    box.style.width = Math.round(W * sc) + 'px'; box.style.height = Math.round(H * sc) + 'px';
    box.className = 'ppsheet' + (c.per === 2 ? ' two' : '');
    box.style.direction = 'ltr'; box.style.flexDirection = c.per === 2 && pdfOpt().rtl ? 'row-reverse' : 'row'; // a Hebrew book: its first page on the right
    box.innerHTML = pg.map(() => '<i></i>').join('');
    q('#prSheetN').textContent = n ? `דף ${sh + 1} מתוך ${n.toLocaleString()}` : '';
    q('#prPrevS').disabled = sh <= 0; q('#prNextS').disabled = sh >= n - 1;
    const copies = Math.max(1, +q('#prCopies').value || 1), nat = !q('#ppPrnRow').hidden;
    q('#prSum').textContent = c.bad ? 'מספרי העמודים לא ברורים' : !n ? 'אין עמודים להדפסה' : `${c.list.length.toLocaleString()} עמודים · ${n.toLocaleString()} דפים${nat && copies > 1 ? ` · ${copies} עותקים` : ''}`;
    q('#prGo').disabled = printing || c.bad || !n;
    const mine = sh, urls = await Promise.all(pg.map(ppThumb));
    if (mine !== sh || !box.isConnected) return;
    box.innerHTML = urls.map(u => u ? `<img src="${u}">` : '<i></i>').join('');
  };
  // the first pages are drawn at print sharpness while the window is open, so printing starts at once
  const prep = async () => {
    if (direct()) return;
    const tok = ++prepTok, c = chosen(), dpi = dpiNow();
    for (const n of c.list.slice(0, 6)) { if (tok !== prepTok || printing || !body.isConnected) return; try { await ppFull(n, dpi); } catch(e) { return; } }
  };
  let tm = 0;
  const changed = () => { keep(); drawPreview(); clearTimeout(tm); tm = setTimeout(prep, 250); };
  $$('input[name="pdfpr"]', body).forEach(r => r.onchange = () => { sh = 0; changed(); });
  q('#prPages').onfocus = () => { q('input[value="rng"]').checked = true; q('#prPages').select(); };
  q('#prPages').oninput = () => { q('input[value="rng"]').checked = true; sh = 0; changed(); };
  q('#prPages').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); q('#prGo').click(); } };
  for (const id of ['#prCopies', '#prDuplex', '#prColor', '#prPer', '#prParity', '#prQ', '#prPaper']) { const x = q(id); x.onchange = x.oninput = () => { if (id === '#prPaper') { o.paper[q('#prPrinter').value] = x.value; } if (id === '#prPer' || id === '#prParity') sh = 0; changed(); }; }
  q('#prPrevS').onclick = () => { sh--; drawPreview(); };
  q('#prNextS').onclick = () => { sh++; drawPreview(); };
  // the printers: the program only (on the test server the browser's dialog prints)
  const fillCaps = async () => {
    const name = q('#prPrinter').value, c = await ppCaps(name); if (!body.isConnected || q('#prPrinter').value !== name) return;
    q('#ppDupRow').hidden = !(c && c.duplex);
    q('#ppColRow').hidden = !(c && c.color);
    const papers = (c && c.papers) || [];
    q('#ppPaperRow').hidden = !papers.length;
    const want = o.paper[name] || '';
    q('#prPaper').innerHTML = `<option value="">כברירת המחדל של המדפסת</option>` + papers.map(([nm, w, h]) => `<option value="${w}x${h}">${esc(nm)}</option>`).join('');
    q('#prPaper').value = papers.some(([, w, h]) => `${w}x${h}` === want) ? want : '';
    drawPreview();
  };
  ppPrinters().then(P => {
    if (!body.isConnected || !P.native || !P.printers.length) return;
    q('#ppPrnRow').hidden = false; $$('.ppnat', body).forEach(x => { if (!['ppDupRow', 'ppColRow', 'ppPaperRow'].includes(x.id)) x.hidden = false; });
    q('#prPrinter').innerHTML = P.printers.map(p => `<option value="${esc(p)}">${esc(p)}${p === P.default ? ' (ברירת המחדל)' : ''}</option>`).join('');
    const want = (S.pdfPrint || {}).printer;
    q('#prPrinter').value = P.printers.includes(want) ? want : (P.default && P.printers.includes(P.default) ? P.default : P.printers[0]);
    q('#prPrinter').onchange = () => { keep(); fillCaps(); };
    if (PDFV.nat) { canDirect = true; q('#prQ option[value="d"]').hidden = false; if (o.how !== 'pic') q('#prQ').value = 'd'; }
    fillCaps();
  });
  let stop = false, sending = false;
  q('#prStop').onclick = () => { stop = true; if (sending) DESK.call('pdf_print_stop', {}).catch(() => {}); };
  const rest = () => { printing = false; q('#prGo').disabled = false; q('#prStop').hidden = true; q('#prProg').hidden = true; };
  /** the sheets drawn by the engine on the printer itself → true: sent; false: stopped; a failure throws */
  const sendDirect = async (c, bar, note) => {
    const rtl = pdfOpt().rtl, pp = paper(), T = c.sheets.length;
    /** @type {Engine.PdfPrintArgs} */
    const a = { path: PDFV.nat.path, printer: q('#prPrinter').value, sheets: c.sheets.map(s => c.per === 2 && rtl ? s.slice().reverse() : s.slice()), copies: Math.max(1, +q('#prCopies').value || 1), rot: PDFV.rot / 90, name: LIB.files[ST.bookId] ? LIB.files[ST.bookId].title : '' };
    if (!q('#ppDupRow').hidden) a.duplex = q('#prDuplex').value;
    if (!q('#ppColRow').hidden) a.color = q('#prColor').value === '1';
    if (pp) a.paper = pp;
    note.textContent = 'שולח למדפסת…'; bar.style.width = '0%';
    sending = true;
    const tm = setInterval(async () => {
      try { const st = await DESK.call('pdf_print_state', {}); if (sending && st.on && st.total) { bar.style.width = Math.round(st.done / st.total * 100) + '%'; note.textContent = `שולח למדפסת: דף ${Math.min(st.done + 1, st.total)} מתוך ${T}`; } } catch(e) {}
    }, 400);
    try { await DESK.call('pdf_print', a); return true; }
    catch(e) { if (stop) return false; throw e; }
    finally { sending = false; clearInterval(tm); }
  };
  q('#prGo').onclick = async () => {
    const c = chosen(); if (c.bad || !c.list.length) return;
    keep();
    const tok = PDFV.token, dpi = dpiNow(), T = c.list.length;
    printing = true; stop = false;
    q('#prGo').disabled = true; q('#prStop').hidden = false; q('#prProg').hidden = false;
    const bar = $('.pdfprbar i', body), note = $('#prProg small', body);
    pdfPrintGone();
    if (direct() && canDirect && PDFV.nat && q('#prPrinter').value) {
      try {
        const sent = await sendDirect(c, bar, note);
        if (!sent) { rest(); toast('ההדפסה נעצרה'); return; }
        PDFV.lastPrint = { from: c.list[0], to: c.list[c.list.length - 1], pages: c.list.length, sheets: c.sheets.length, direct: true };
        printing = false; closePanel(); toast(`נשלח להדפסה: ${q('#prPrinter').value}`);
        return;
      } catch(e) {
        // what the engine could not put on the printer (nothing of it was printed) goes out as pictures, as before
        console.warn('pdf print, direct', e);
        if (stop || tok !== PDFV.token || !body.isConnected) { rest(); return; }
        bar.style.width = '0%';
      }
    }
    const got = new Map(); let done = 0;
    try {
      // the next pages are drawn while the last are still being packed (off the window's thread); at most three wait,
      // so a long book never fills the memory
      const waits = [];
      for (let k = 0; k < T; k++) {
        if (stop || tok !== PDFV.token) throw 0;
        const n = c.list[k];
        note.textContent = `מכין את עמוד ${k + 1} מתוך ${T}`;
        waits.push(ppFull(n, dpi).then(v => { got.set(n, v); bar.style.width = Math.round(++done / T * 100) + '%'; }));
        if (k >= 2) await waits[k - 2];
      }
      await Promise.all(waits);
      if (stop || tok !== PDFV.token) throw 0;
    } catch(e) {
      printing = false; q('#prGo').disabled = false; q('#prStop').hidden = true; q('#prProg').hidden = true;
      if (e) { console.warn('pdf print', e); toast('לא ניתן היה להכין את העמודים להדפסה'); }
      return;
    }
    // the sheets, in the page itself (shown only in print); the pictures now belong to it
    const box = document.createElement('div'); box.id = 'pdfPrintBox'; box._urls = [];
    const rtl = pdfOpt().rtl;
    box.innerHTML = c.sheets.map(s => {
      const imgs = (c.per === 2 && rtl ? s.slice().reverse() : s).map(n => `<img src="${got.get(n).url}">`).join('');
      const land = c.per === 2 || got.get(s[0]).land;
      return `<div class="s${land ? ' l' : ''}${c.per === 2 ? ' two' : ''}">${imgs}</div>`;
    }).join('');
    for (const n of c.list) { const v = PP.cache.get(n); if (v && v.url) box._urls.push(v.url); PP.cache.delete(n); }
    document.body.appendChild(box);
    note.textContent = 'שולח למדפסת…';
    await Promise.all([...box.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
    PDFV.lastPrint = { from: c.list[0], to: c.list[c.list.length - 1], pages: c.list.length, sheets: c.sheets.length, w: (box.querySelector('img') || {}).naturalWidth };
    document.body.classList.add('pdfprinting');
    const P = await ppPrinters();
    if (P.native && q('#prPrinter').value) {
      const pp = paper();
      const opts = { printer: q('#prPrinter').value, copies: Math.max(1, +q('#prCopies').value || 1) };
      if (!q('#ppDupRow').hidden) opts.duplex = q('#prDuplex').value;
      if (!q('#ppColRow').hidden) opts.color = q('#prColor').value === '1';
      if (pp) opts.paper = pp;
      try {
        await DESK.T.invoke('print_now', { opts });
        closePanel(); toast(`נשלח להדפסה: ${opts.printer}`);
      } catch(e) {
        toast('ההדפסה נכשלה: ' + (e && e.message || e), 6000);
        printing = false; q('#prGo').disabled = false; q('#prStop').hidden = true; q('#prProg').hidden = true;
      }
      pdfPrintGone(); printing = false;
      return;
    }
    // no printing of the program's own: the browser's dialog prints the same sheets
    closePanel();
    window.addEventListener('afterprint', () => setTimeout(pdfPrintGone, 500), { once: true });
    window.print();
    printing = false;
  };
  drawPreview(); prep();
  q('#prGo').focus();
}
