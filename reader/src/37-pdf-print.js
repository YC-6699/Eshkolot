/* =====================================================================
   Printing a PDF from the print window (38-print-window.ts, the one of
   the whole program): the pages of its preview, and how they go out.
   The engine draws them straight onto the printer (`pdf_print`); what it
   cannot, and a document pdf.js shows, goes out as pictures at print
   sharpness, laid out in the page itself (#pdfPrintBox, shown only in
   print) and sent by the program (src-tauri print.rs: WebView2's own
   printing). On the test server the browser's dialog prints that box.
   ===================================================================== */
const PDF_PRINT_DPI = 200; // the pictures' way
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

/** The print window (38-print-window.ts) over the PDF: its pages, and the two ways they are sent. */
function pdfPrint(){
  const f = LIB.files[ST.bookId]; if (!f || !$('#pdfv')) return;
  const rtl = pdfOpt().rtl, rot = PDFV.rot, tok = PDFV.token;
  /** the pages at print sharpness, as pictures: only when the engine cannot put them on the printer itself */
  let prep = 0;
  printOpen({
    title: f.title, limited: () => [f],
    doc: {
      n: PDFV.pages.length, cur: PDFV.cur, vis: pdfPagesOnScreen(), rtl,
      size: n => pdfSz(n - 1),
      thumb: ppThumb,
      // the first pages are drawn at print sharpness while the window is open, so printing starts at once
      ready: async list => {
        const mine = ++prep, P = await ppPrinters();
        if (P.native && PDFV.nat) return;
        for (const n of list.slice(0, 6)) { if (mine !== prep || tok !== PDFV.token) return; try { await ppFull(n, PDF_PRINT_DPI); } catch(e) { return; } }
      },
      send: async (o, say, stopped) => {
        prep++;
        pdfPrintGone();
        PDFV.lastPrint = null;
        const last = { from: o.list[0], to: o.list[o.list.length - 1], pages: o.list.length, sheets: o.sheets.length };
        if (DESK.T && PDFV.nat && o.printer) {
          try {
            if (!await pdfPrintDirect(o, rtl, rot, f.title, say, stopped)) return 'ההדפסה נעצרה';
            PDFV.lastPrint = Object.assign(last, { direct: true });
            return '';
          } catch(e) {
            // what the engine could not put on the printer (nothing of it was printed) goes out as pictures
            console.warn('pdf print, direct', e);
          }
        }
        return pdfPrintPics(o, rtl, () => stopped() || tok !== PDFV.token, say, last);
      },
    },
  });
}
/** The sheets drawn by the engine on the printer itself → true: sent; false: stopped; a failure throws.
    @param {PrintOut} o */
async function pdfPrintDirect(o, rtl, rot, name, say, stopped){
  const T = o.sheets.length;
  /** @type {Engine.PdfPrintArgs} */
  const a = { path: PDFV.nat.path, printer: o.printer, sheets: o.sheets.map(s => o.per === 2 && rtl ? s.slice().reverse() : s.slice()), copies: o.copies, rot: rot / 90, name };
  if (o.duplex) a.duplex = o.duplex;
  if (o.color !== null) a.color = o.color;
  if (o.paper) a.paper = o.paper;
  let on = true, asked = false;
  const tm = setInterval(async () => {
    if (stopped() && !asked) { asked = true; DESK.call('pdf_print_stop', {}).catch(() => {}); }
    try { const st = await DESK.call('pdf_print_state', {}); if (on && st.on && st.total) say(`שולח למדפסת: דף ${Math.min(st.done + 1, st.total)} מתוך ${T}`, st.done / st.total); } catch(e) {}
  }, 300);
  try { await DESK.call('pdf_print', a); return true; }
  catch(e) { if (stopped()) return false; throw e; }
  finally { on = false; clearInterval(tm); }
}
/** The sheets as pictures, laid out in the page itself (#pdfPrintBox, shown only in print) and printed by the program,
    or by the browser's own window on the test server → '' or what stopped it.
    @param {PrintOut} o */
async function pdfPrintPics(o, rtl, stopped, say, last){
  const T = o.list.length, got = new Map(); let done = 0;
  try {
    // the next pages are drawn while the last are still being packed (off the window's thread); at most three wait,
    // so a long book never fills the memory
    const waits = [];
    for (let k = 0; k < T; k++) {
      if (stopped()) return 'ההדפסה נעצרה';
      const n = o.list[k];
      waits.push(ppFull(n, PDF_PRINT_DPI).then(v => { got.set(n, v); say(`מכין את עמוד ${Math.min(k + 2, T)} מתוך ${T}`, ++done / T); }));
      if (k >= 2) await waits[k - 2];
    }
    await Promise.all(waits);
    if (stopped()) return 'ההדפסה נעצרה';
  } catch(e) { console.warn('pdf print', e); return 'לא ניתן היה להכין את העמודים להדפסה'; }
  // the pictures now belong to the box
  const box = document.createElement('div'); box.id = 'pdfPrintBox'; box._urls = [];
  box.innerHTML = o.sheets.map(s => {
    const imgs = (o.per === 2 && rtl ? s.slice().reverse() : s).map(n => `<img src="${got.get(n).url}">`).join('');
    return `<div class="s${o.per === 2 || got.get(s[0]).land ? ' l' : ''}${o.per === 2 ? ' two' : ''}">${imgs}</div>`;
  }).join('');
  for (const n of o.list) { const v = PP.cache.get(n); if (v && v.url) box._urls.push(v.url); PP.cache.delete(n); }
  document.body.appendChild(box);
  await Promise.all([...box.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
  PDFV.lastPrint = Object.assign(last, { w: (box.querySelector('img') || {}).naturalWidth });
  document.body.classList.add('pdfprinting');
  if (!DESK.T || !o.printer) {
    window.addEventListener('afterprint', () => setTimeout(pdfPrintGone, 500), { once: true });
    window.print();
    return '';
  }
  /** @type {Record<string, unknown>} */
  const opts = { printer: o.printer, copies: o.copies };
  if (o.duplex) opts.duplex = o.duplex;
  if (o.color !== null) opts.color = o.color;
  if (o.paper) opts.paper = o.paper;
  try { await DESK.T.invoke('print_now', { opts }); return ''; }
  catch(e) { return 'ההדפסה נכשלה: ' + (e && e.message || e); }
  finally { pdfPrintGone(); }
}
