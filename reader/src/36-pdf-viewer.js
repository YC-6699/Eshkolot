/* =====================================================================
   תצוגת מסמך PDF בתוך התוכנה, כמו בתוכנת PDF טובה: העמודים המקוריים,
   עמוד אחד או שניים (מימין לשמאל, עם שער), זום חלק
   סביב העכבר, סיבוב, לוח צד של תמונות עמודים ותוכן העניינים של המסמך,
   קישורים בתוך המסמך, כלי יד וצילום אזור, צבעי עמוד, מסך מלא, מאפיינים,
   וחיפוש במסמך (המנוע מוצא את העמודים; העמוד מסמן את המילים).
   המנוע מצייר (PDFium, pdfview.rs): העמוד שמול העיניים תמיד ראשון, ואחריו
   העמודים שסביבו; גודל כל העמודים ידוע מיד עם הפתיחה. כשהרכיב איננו, או
   שמסמך לא נפתח בו, pdf.js מצייר כמו קודם. כל קריאה של הקובץ – מהדיסק או
   מתוך מאגר – בחלקים בלבד.
   ===================================================================== */
{ const st = document.createElement('style'); st.textContent = `
.pdfwrap{display:flex;align-items:flex-start;gap:12px;position:relative}
.pdfwrap>.pdfv{flex:1;min-width:0;isolation:isolate}
.pdfrow{display:flex;gap:14px;justify-content:center;align-items:flex-start}
/* a page wider than the window keeps its start (the right edge, in a Hebrew window) in reach: centred only while it fits,
   else it runs over to the left only, where the scroll bar reaches it (a centred page lost its right edge, and with the side
   panel open the panel lay over it) */
.pdfv{align-items:safe center}.pdfrow{justify-content:safe center}
/* the row of the side panel and the pages is as wide as they are, and the panel keeps to the window's edge while the
   pages are scrolled sideways: a page wider than the window passes beside it, never lost under it */
/* a page has its own size (set by the viewer): what is inside it never makes the book be laid out again */
.pdfp{contain:strict}
.pdfwrap{min-width:max-content}.pdfside{right:10px;box-shadow:11px 0 0 var(--bg),-12px 0 0 var(--bg)}
.pdfv.nogap,.pdfv.nogap .pdfrow{gap:0}
.pdfbar .pdflay{gap:0}
#bar.pdfbar .pdflay .pib{min-width:26px;padding:3px 3px;border-color:transparent;background:transparent}
#bar.pdfbar .pdflay .pib:hover{background:var(--hov,rgba(0,0,0,.06))}
#bar.pdfbar .pdflay .pib.on{background:var(--brandSoft,rgba(80,140,255,.15));box-shadow:inset 0 0 0 1px var(--brand,#005873);color:var(--brand,#005873)}
#bar.pdfbar.fit1 .pdflay,#bar.pdfbar.fit2 .pdftools,#bar.pdfbar.fit3 #pFirst,#bar.pdfbar.fit3 #pLast,#bar.pdfbar.fit3 .pdfpgn{display:none}
#bar.pdfbar.fit4 #pZo,#bar.pdfbar.fit4 #pZi{display:none}
#bar.pdfbar.fit5 .pdfzm{display:none}
#bar.pdfbar .pdfzoom{gap:0}
#bar.pdfbar .pdfzoom .pib{min-width:26px;padding:3px 3px;border-color:transparent;background:transparent}
#bar.pdfbar .pdfzoom .pib:hover{background:var(--hov,rgba(0,0,0,.06))}
#bar.pdfbar .pdfzoom .pib.on{background:var(--brandSoft,rgba(80,140,255,.15));box-shadow:inset 0 0 0 1px var(--brand,#005873);color:var(--brand,#005873)}
#bar.pdfbar .pdfzoom .pib svg{width:19px;height:19px}
#bar.pdfbar .pdfzoom #pZ-actual{font:600 11px var(--ui);letter-spacing:-.2px;min-width:34px}
.pdfzin{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:5px;background:var(--paper);padding:0 4px 0 2px;margin:0 2px}
.pdfzin:focus-within{border-color:var(--brand,#005873)}
#bar.pdfbar #pZoom{width:36px;border:0;padding:3px 0;background:transparent;color:var(--ink);text-align:center;font:inherit;font-size:13px;outline:none}
.pdfzin span{color:var(--muted);font-size:12px}
.pdfzm{display:inline-flex;margin-inline-start:4px}
#bar.pdfbar .pdflaymore{display:inline-flex;overflow:hidden;max-width:0;opacity:0;visibility:hidden;transform:translateX(6px);transition:max-width .22s ease,opacity .18s ease,transform .22s ease,visibility 0s linear .22s}
#bar.pdfbar .pdflay.open .pdflaymore{max-width:120px;opacity:1;visibility:visible;transform:none;transition-delay:0s}
@media (prefers-reduced-motion: reduce){#bar.pdfbar .pdflaymore{transition:none}}
#bar.pdfbar .pdflay .pib svg{width:19px;height:19px}
.pdfp .textLayer[data-main-rotation="90"]{transform:rotate(90deg) translateY(-100%)}
.pdfp .textLayer[data-main-rotation="180"]{transform:rotate(180deg) translate(-100%,-100%)}
.pdfp .textLayer[data-main-rotation="270"]{transform:rotate(270deg) translateX(-100%)}
.pdfp{--total-scale-factor:var(--scale-factor);--scale-round-x:1px;--scale-round-y:1px}
.pdfp .textLayer.pjs{--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size))}
.pdfp .textLayer.pjs > :not(.markedContent),.pdfp .textLayer.pjs .markedContent span:not(.markedContent){z-index:1;--font-height:0;font-size:calc(var(--text-scale-factor) * var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}
.pdfp .textLayer.pjs .markedContent{display:contents}
.pdfv.tool-hand{cursor:grab}.pdfv.tool-hand.dragging{cursor:grabbing}
.pdfv.tool-hand .textLayer,.pdfv.tool-snap .textLayer{pointer-events:none}
.pdfv.tool-hand .pdfp,.pdfv.tool-snap .pdfp{user-select:none}
.pdfv.tool-snap .pdfp{cursor:crosshair}
.pdfsnap{position:absolute;z-index:5;border:1.5px dashed var(--accent);background:rgba(80,140,255,.12);pointer-events:none}
.pdflinks{position:absolute;inset:0;z-index:3;pointer-events:none}
.pdflink{position:absolute;pointer-events:auto;cursor:pointer;border-radius:2px}
.pdflink:hover{background:rgba(80,140,255,.15);outline:1px solid rgba(80,140,255,.45)}
.pdfp.cur{outline:0}
.pdfp canvas~.pdfnum{display:none}
.pdfside{position:sticky;flex:none;width:168px;overflow:auto;background:var(--paper);border:1px solid var(--line);border-radius:8px;font-family:var(--ui);font-size:13px;display:flex;flex-direction:column}
.pdfside[hidden]{display:none}
.pdfsidetabs{display:flex;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--paper);z-index:1}
.pdfsidetabs button{flex:1;border:0;background:none;padding:7px 2px;color:var(--muted);cursor:pointer;font:inherit;border-bottom:2px solid transparent}
.pdfsidetabs button.on{color:var(--ink);border-bottom-color:var(--accent)}
.pdfsidebody{flex:1;overflow:auto;padding:8px 6px}
.pdfth{display:flex;flex-direction:column;align-items:center;gap:3px;width:100%;border:0;background:none;padding:5px 0;cursor:pointer;color:var(--muted);border-radius:6px}
.pdfth:hover{background:var(--hover,rgba(0,0,0,.05))}
.pdfthbox{display:block;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);outline:2px solid transparent;outline-offset:2px}
.pdfthbox canvas{width:100%;height:100%;display:block}
.pdfth.on .pdfthbox{outline-color:var(--accent)}.pdfth.on small{color:var(--ink);font-weight:600}
.pdfol button{display:block;width:100%;text-align:start;border:0;background:none;padding:4px 6px;border-radius:5px;color:var(--ink);cursor:pointer;font:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pdfol button:hover{background:var(--hover,rgba(0,0,0,.05))}
.pdfsidenote{padding:8px;line-height:1.5}
.pdfbar .pdfgrp{display:inline-flex;align-items:center;gap:2px}
#bar.pdfbar{flex-wrap:nowrap;gap:8px;padding:5px 12px}
#bar.pdfbar.pdfbot{top:auto;bottom:0;border-bottom:0;border-top:1px solid var(--line);z-index:4}
#main.pdfxh{overflow-x:hidden}
.pdfhs{position:absolute;left:0;right:0;top:100%;overflow-x:scroll;overflow-y:hidden}
.pdfbot>.pdfhs{top:auto;bottom:100%}
#view>.pdfhs{position:sticky;top:auto;bottom:0;z-index:4;flex:none;background:var(--bg)}
.pdfhs[hidden]{display:none}
.pdfhs>i{display:block;height:1px}
#view.pdfbotv{min-height:100%;display:flex;flex-direction:column}
#view.pdfbotv>#bar{flex:none}
#view.pdfbotv>#content{flex:1}
.pdfbar .pdfnav{gap:0}
#bar.pdfbar .pdfnav .pib{min-width:24px;padding:3px 4px;border-color:transparent;background:transparent}
#bar.pdfbar .pdfnav .pib:hover{background:var(--hov,rgba(0,0,0,.06));border-color:transparent}
#bar.pdfbar .pdfnav .pib svg{width:15px;height:15px}
.pdfpg{display:inline-flex;align-items:center;gap:4px;margin:0 4px;color:var(--muted);font:13px var(--ui);white-space:nowrap}
#pdfPg{width:52px;text-align:center;padding:3px 4px;border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);font:13px var(--ui);-moz-appearance:textfield;appearance:textfield}
#pdfPg::-webkit-inner-spin-button,#pdfPg::-webkit-outer-spin-button{-webkit-appearance:none;appearance:none;margin:0}
.pdfbar .pdffind{position:absolute;inset-inline-start:12px;top:calc(100% + 6px);display:flex;align-items:center;gap:4px;padding:6px 8px;background:var(--paper);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.18);z-index:6}
.pdfbar.pdfbot .pdffind{top:auto;bottom:calc(100% + 22px)}
.pdfbar .pdffind[hidden]{display:none}
/* the side panel slides in from the window's edge and out to it, as the library's panel does: the pages take their
   new size at once (in the very frame of the click), and the panel moves into the room made for it, or out of it
   over the pages, which already fill the width */
.pdfside{z-index:3}
/* while it slides out the panel stands where it was, out of the row, over the pages that already took its place */
.pdfside.out{position:absolute;pointer-events:none}
.pdfbar .pib{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:28px}
.pdfbar .pib svg,.pdfbar #pViewMenu svg{width:17px;height:17px}
.pdfbar #pViewMenu{display:inline-flex;align-items:center;justify-content:center;min-width:32px;font-size:16px;line-height:1;letter-spacing:1px}
.pdfmenu hr{border:0;border-top:1px solid var(--line);margin:5px 8px}
.pdfbar .bt.on{background:var(--accent-soft,rgba(80,140,255,.15))}
.pdffind input{width:130px;padding:3px 6px;border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);font-family:var(--ui)}
.pdffind .pfwh{border:1px solid var(--line);border-radius:6px;padding:3px 8px;font:12px var(--ui);background:var(--paper);color:var(--ink);cursor:pointer;white-space:nowrap}
.pdffind .pfwh[aria-pressed="true"]{background:var(--brandSoft);border-color:var(--brand);color:var(--brand)}
.pdffind #pFindN{color:var(--muted);font-size:12px;min-width:3em;white-space:nowrap}
.pdffind #pFindN.notext{color:var(--accent);white-space:normal;max-width:260px;line-height:1.3}
.pdfprint{display:flex;flex-direction:column;gap:10px;min-width:320px;font-family:var(--ui)}
.pdfprint label{display:flex;align-items:center;gap:6px}
.pdfprint input[type=number]{width:64px;padding:3px 4px;border:1px solid var(--line);border-radius:5px;background:var(--paper);color:var(--ink);text-align:center}
.pdfprint .pdfprbtns{display:flex;gap:8px;justify-content:flex-start;margin-top:4px}
.pdfprint .pdfprbar{height:6px;border-radius:3px;background:var(--line);overflow:hidden}
.pdfprint .pdfprbar i{display:block;height:100%;width:0;background:var(--brand,#005873);transition:width .15s}
.pdfprint small{color:var(--muted)}
.pdfmenu{position:fixed;z-index:9000;min-width:250px;max-height:80vh;overflow:auto;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.22);padding:6px;font-family:var(--ui);font-size:13px}
.pdfmenu h5{margin:8px 8px 3px;font-size:11.5px;color:var(--muted);font-weight:600}
.pdfmenu button{display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;color:inherit;padding:5px 8px;border-radius:6px;cursor:pointer;font:inherit;text-align:start}
.pdfmenu button:hover{background:var(--hover,rgba(0,0,0,.06))}
.pdfmenu button svg{width:15px;height:15px;visibility:hidden;flex:none}
.pdfmenu button.on svg{visibility:visible}
.pdfmenu button span{flex:1}
.pdfmenu kbd{font:11px var(--ui);color:var(--muted);direction:ltr}
.pdfprops{border-collapse:collapse;font-family:var(--ui);font-size:14px}
.pdfprops th{text-align:start;color:var(--muted);font-weight:500;padding:5px 0 5px 18px;white-space:nowrap;vertical-align:top}
.pdfprops td{padding:5px 0;word-break:break-word}
#main:fullscreen{background:var(--bg)}
html{touch-action:pan-x pan-y}
`; document.head.appendChild(st); }
/* A touchpad's pinch reaches the page as Ctrl + wheel, and the PDF viewer zooms by it. WebView2 sends it only while
   its own pinch is allowed, and a setting changed after the page began to load counts only from the next load, so
   the windows are made with it on (`zoomHotkeysEnabled`: tauri.conf.json, a desk's window in 55-desks.js) — which
   also lets Ctrl + wheel and Ctrl + / − / 0 zoom the program itself unless the page cancels them. So nothing may
   zoom the program: every Ctrl + wheel and every such key that no one used is cancelled here, in the window and in
   every page shown inside it (a touch screen's pinch is held by touch-action above). */
const zoomGuard = w => {
  w.addEventListener('wheel', e => { if ((e.ctrlKey || e.metaKey) && !e.defaultPrevented) e.preventDefault(); }, { passive: false });
  w.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && /^(Equal|Minus|Digit0|NumpadAdd|NumpadSubtract|Numpad0)$/.test(e.code) && !e.defaultPrevented) e.preventDefault(); });
};
zoomGuard(window);
document.addEventListener('load', ev => {
  const f = ev.target; if (!f || f.tagName !== 'IFRAME' || f.id === 'splitFrame') return;   // the split view's pane guards itself (57-split-view.ts)
  try { const w = f.contentWindow; if (w && w.document && !w.ZOOM_GUARD) { w.ZOOM_GUARD = 1; zoomGuard(w); } } catch(_) {} // another origin keeps its own
}, true);
const PDFV = { doc: /** @type {import('pdfjs-dist').PDFDocumentProxy | null} */ (null), nat: null, n: 0, q: { run: 0, ms: 0, t: 0 }, sv: null, thumbWant: new Map(), key: null, path: null, token: 0, scale: 1, pages: [], sizes: [], cur: 1, io: null, vis: new Set(), rendered: new Map(), onScroll: null, onResize: null, hlRe: null, hlOpts: null, wantHit: null, raf: 0, rot: 0, find: null, thumbIO: null, thumbs: new Map(), small: new Map(), smallBusy: new Set(), outline: null };
// sizes in percent of the page's real size (100% = as printed), like every PDF program
const PDF_ZOOMS = [25, 33, 50, 67, 75, 85, 100, 125, 150, 175, 200, 250, 300, 400, 600, 800];
const PDF_PT = 96 / 72, PDF_GAP = 14;
Object.assign(ICONS, {
  pfirst: '<path d="M18 6v12"/><path d="m8 6 6 6-6 6"/>', plast: '<path d="M6 6v12"/><path d="m16 6-6 6 6 6"/>',
  pup: '<path d="m6 15 6-6 6 6"/>', pdown: '<path d="m6 9 6 6 6-6"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>', rotatel: '<path d="M4 11a8 8 0 1 1 2.3 5.7"/><path d="M4 4v7h7"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11V4.5a1.5 1.5 0 0 1 3 0V12"/><path d="M14 11V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3.5 15a1.5 1.5 0 0 1 2.5-1.6L8 16"/>',
  ibeam: '<path d="M9 4h6"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  expand: '<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>',
  pgtwo: '<rect x="3" y="5" width="8" height="14" rx="1"/><rect x="13" y="5" width="8" height="14" rx="1"/>',
  pgcover: '<rect x="13" y="2" width="7.5" height="9" rx="1"/><path d="M15 5h3.5"/><rect x="3.5" y="13" width="7.5" height="9" rx="1"/><rect x="13" y="13" width="7.5" height="9" rx="1"/>',
  pgltr: '<rect x="2.5" y="2.5" width="8.5" height="12.5" rx="1"/><rect x="13" y="2.5" width="8.5" height="12.5" rx="1"/><path d="M6.75 6v6"/><path d="m5.5 7 1.25-1"/><path d="M15.5 7a1.75 1.75 0 0 1 3.5.2c0 1.6-3.5 2.6-3.5 4.8H19"/><path d="M4 20.5h15"/><path d="m16 18 3 2.5-3 2.5"/>',
  pggap: '<rect x="1.5" y="5" width="7" height="14" rx="1"/><rect x="15.5" y="5" width="7" height="14" rx="1"/><path d="M10 12h4"/><path d="m11.5 10-1.75 2 1.75 2"/><path d="m12.5 10 1.75 2-1.75 2"/>',
  zfitw: '<path d="M3 4v16"/><path d="M21 4v16"/><path d="M6.5 12h11"/><path d="m9.5 8.5-3.5 3.5 3.5 3.5"/><path d="m14.5 8.5 3.5 3.5-3.5 3.5"/>',
  zfitp: '<path d="M4 3h16"/><path d="M4 21h16"/><path d="M12 6.5v11"/><path d="m8.5 9.5 3.5-3.5 3.5 3.5"/><path d="m8.5 14.5 3.5 3.5 3.5-3.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.5"/>',
  openext: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v6H4V6h6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
});
if (!ICONS.minus) ICONS.minus = '<path d="M5 12h14"/>';
if (!ICONS.check) ICONS.check = '<path d="m5 12 5 5 9-10"/>';
/** the viewer's own choices, kept like every setting: layout, tool, page colours, the side panel, page order */
/** The page display, like a PDF program's: always scrolling (the owner dropped "a whole page at a time", Dec 2026),
    one page a row or two (two), the cover alone (cover), the pages of a row right to left — a Hebrew book, the
    default — or turned left to right (rtl false), gaps between the pages. An older `layout` / `paged` goes. */
const pdfOpt = () => {
  S.pdfv = S.pdfv || {}; const o = S.pdfv;
  if (o.layout) { const l = o.layout; delete o.layout; o.two = l === 'two' || l === 'twoCover'; if (l === 'twoCover') o.cover = true; }
  delete o.paged;
  o.two = !!o.two; o.cover = !!o.cover; if (o.gaps == null) o.gaps = true;
  o.tool = o.tool || 'select'; o.colors = o.colors || 'auto'; if (o.rtl == null) o.rtl = true; return o;
};
/** How the pages are laid out in the tab shown: one page or two, the cover, the order, the gaps. Each tab has its own
    (the owner's request, Dec 31 2026), as its size (`pz`); `S.pdfv` holds the last chosen, and a tab takes it the
    first time it shows a document. @returns {Reader.PdfLay} */
const pdfLay = () => {
  const o = pdfOpt(), t = pdfZTab(), l = t && t.pl;
  if (l && typeof l === 'object') return l;
  const n = { two: !!o.two, cover: !!o.cover, rtl: !!o.rtl, gaps: !!o.gaps };
  if (t) t.pl = n;
  return n;
};
// an older numeric zoom (pdf.js scale, 1 = 75% of the real size) becomes a percent once
if (typeof S.pdfZoom === 'number' && S.pdfZoom < 10) S.pdfZoom = Math.round(S.pdfZoom * 75);

function pdfPageOfUnitTitle(u){ const m = u && String(u.title || '').match(/עמוד\s+([א-ת׳״'"]+|\d+)/); if (!m) return 0; return /^\d+$/.test(m[1]) ? +m[1] : (gem(m[1]) || 0); }
/** @param {Reader.Book} f */
async function pdfPageFromLine(f, line){
  const lines = (await getBookText(f)).split(/\r?\n/); let pg = 0;
  for (let i = 0; i <= Math.min(line, lines.length - 1); i++) { const m = lines[i].match(/^\s*<h2>עמוד\s+([^<]+)<\/h2>/); if (m) pg = gem(m[1].trim()) || pg; }
  return pg;
}
function pdfTeardown(){
  PDFV.token++;
  if (PDFV.barRO) PDFV.barRO.disconnect();
  if (PDFV.io) { PDFV.io.disconnect(); PDFV.io = null; }
  if (PDFV.thumbIO) { PDFV.thumbIO.disconnect(); PDFV.thumbIO = null; }
  if (PDFV.onScroll) { $('#main').removeEventListener('scroll', PDFV.onScroll); PDFV.onScroll = null; }
  if (PDFV.onWheel) { $('#main').removeEventListener('wheel', PDFV.onWheel); PDFV.onWheel = null; }
  $('#main').classList.remove('pdfxh'); $('#view').classList.remove('pdfbotv');
  const hs = $('#pdfHs'); if (hs) hs.remove();
  if (PDFV.onResize) { window.removeEventListener('resize', PDFV.onResize); PDFV.onResize = null; }
  for (const rec of PDFV.rendered.values()) { pdfCancel(rec); pdfPageFree(rec); }
  pdfFreeAll();
  PDFV.rendered.clear(); PDFV.vis.clear(); PDFV.pages = []; PDFV.thumbs.clear(); PDFV.thumbWant.clear(); PDFV.small.clear(); PDFV.smallBusy.clear(); PDFV.find = null; PDFV.sv = null; PDFV.q.ms = 0;
  // no PDF shown for a while: the book's small pictures (PDFN.tiny, up to 64 MB) and the pictures' worker, with all
  // it allocated, are given back (on Windows ~150 MB stayed in the page after two books were read and left)
  clearTimeout(PDFN.idleT); const tok = PDFV.token;
  PDFN.idleT = setTimeout(() => { if (PDFV.token !== tok || PDFV.pages.length || document.querySelector('.pdfv')) return; PDFN.tiny = null; if (PDFN.w && !PDFN.wait.size) { PDFN.w.terminate(); PDFN.w = undefined; }
    // and the engine closes the books in every drawing thread (they would stay open five minutes)
    for (const path of PDFN.open) DESK.call('pdf_close', { path }).catch(() => {}); PDFN.open.clear();
    // and a document pdf.js had open is closed with its worker (it stayed open, with all it had read, until another PDF was opened)
    if (PDFV.doc) { PDFV.doc.loadingTask.destroy().catch(() => {}); PDFV.doc = null; PDFV.key = null; PDFV.outline = null; } }, 30000);
}
/** a picture's pixels given back now: WebView2 keeps a canvas's pixels (on the graphics card) until the canvas is
    collected, and with the page's own memory small that may take long — 1.4 GB was seen in its graphics process */
const pdfFree = c => { if (c && c.tagName === 'CANVAS') { c.width = 0; c.height = 0; } };
function pdfFreeAll(){
  document.querySelectorAll('.pdfv canvas, .pdfside canvas').forEach(pdfFree);
  for (const c of PDFV.small.values()) pdfFree(c);
  for (const r of PDFV.rendered.values()) pdfFree(r.cv);
  if (PDFW.lib) queueMicrotask(() => PDFW.lib.TextLayer.cleanup()); // pdf.js's own text layers: the canvases it measured their letters with (once the layers just cancelled are gone)
}
function pdfCancel(rec){ rec.cancel = true; try { rec.task && rec.task.cancel(); } catch(e) {} try { rec.tt && rec.tt.cancel(); } catch(e) {} }
/** opens the document for the viewer: by the engine (`PDFV.nat` = {path, n, sizes}) when it can, else by pdf.js (`PDFV.doc`)
    @param {Reader.Book} f */
async function pdfOpenDoc(f){
  const file = await f.getFile();
  const key = f.path + '|' + file.size + '|' + file.lastModified;
  // the last document stays open: going back to it is instant (the engine may have closed it meanwhile and opens it
  // again by itself at the first request: it is noted as open, or it stayed open there five minutes after it is left)
  if (PDFV.key === key && (PDFV.nat || PDFV.doc)) { if (PDFV.nat) PDFN.open.add(PDFV.nat.path); return; }
  if (PDFV.doc) { try { await PDFV.doc.loadingTask.destroy(); } catch(e) {} }
  PDFV.doc = null; PDFV.nat = null; PDFV.key = null; PDFV.outline = null;
  if (file.path && !PDFN.off.has(key) && !DESK.BAD.has('pdfview#' + file.path) && await pdfEngineOk()) {
    try {
      const r = await DESK.call('pdf_open', { path: file.path });
      PDFV.nat = { path: file.path, n: r.pages, sizes: r.sizes }; PDFN.open.add(file.path); PDFV.n = r.pages; PDFV.key = key; PDFV.path = f.path;
      return;
    } catch(e) { PDFN.off.add(key); } // a document PDFium does not open: pdf.js tries, and says why if it cannot either
  }
  const lib = await ensurePdfJs(); if (!lib) throw new Error('רכיב ה־PDF לא נטען');
  const base = { isEvalSupported: false, disableFontFace: false, useSystemFonts: true, wasmUrl: PDFW.wasm };
  const pw = pdfWorker('view'); if (pw) base.worker = pw;
  /** @type {import('pdfjs-dist').PDFDocumentLoadingTask} */
  let task;
  if (file.size > 8 * 1048576 && lib.PDFDataRangeTransport) { // big files: only the parts on screen are read (the first page shows at once)
    const first = new Uint8Array(await file.slice(0, 1048576).arrayBuffer());
    const tr = new lib.PDFDataRangeTransport(file.size, first);
    tr.requestDataRange = (b, e) => { file.slice(b, e).arrayBuffer().then(buf => tr.onDataRange(b, new Uint8Array(buf))); };
    task = lib.getDocument(Object.assign({ range: tr, length: file.size, rangeChunkSize: 1048576, disableAutoFetch: true, disableStream: true }, base));
  } else task = lib.getDocument(Object.assign({ data: new Uint8Array(await file.arrayBuffer()) }, base));
  const doc = await task.promise;
  PDFV.doc = doc; PDFV.n = doc.numPages; PDFV.key = key; PDFV.path = f.path;
}

/* ---------- the engine draws (PDFium, pdfview.rs): what is on the screen comes first ---------- */
const PDFN = { ok: null, workers: 1, off: new Set(), w: undefined, wait: new Map(), id: 0, tiny: null, pos: new Map(), open: new Set() };
const PDF_PIX = 16e6;  // a page's picture: at most this many pixels
const PDF_KEEP = 32e6; // the pictures kept, in pixels (the pages on the screen are always kept): 128 MB
/** whether the engine can draw PDFs here (asked once; the first question also loads its library).
    `ok-desk-pdfjs` = 1 in localStorage keeps to pdf.js (its tests use that). */
function pdfEngineOk(){
  if (PDFN.ok == null) PDFN.ok = (async () => { try {
    if (DESK.store.get('pdfjs') === 1) return false;
    const a = await DESK.call('pdf_available', {}); PDFN.workers = Math.max(1, Math.min(8, +a.workers || 1)); // how many pages it draws at once
    return !!a.ok;
  } catch(e) { return false; } })();
  return PDFN.ok;
}
/** a picture from the engine as a canvas's pixels (ImageData): 16 bytes ("OKPG", the kind, the width, the height), then the
    pixels by the kind — 4: four bytes a pixel, as a canvas keeps them (used as they are); 1: grey, a byte a pixel;
    2: grey in runs ([n] 1–127 = the next n bytes as they are, [n, v] 128–254 = v, n − 125 times,
    [255, v, count (4 bytes)] = v, count times). It runs in a worker (below), so it uses nothing outside itself. */
function pdfPixDecode(buf){
  const u = new Uint8Array(buf);
  if (u.length < 16 || u[0] !== 79 || u[1] !== 75 || u[2] !== 80 || u[3] !== 71) throw new Error('תמונת העמוד לא התקבלה');
  const dv = new DataView(buf), w = dv.getUint32(8, true), h = dv.getUint32(12, true), kind = u[4];
  if (kind === 4) return new ImageData(new Uint8ClampedArray(buf, 16, w * h * 4), w, h);
  let lut = globalThis.__okGrey;
  if (!lut) { lut = globalThis.__okGrey = new Uint32Array(256); for (let i = 0; i < 256; i++) lut[i] = (0xFF000000 | i * 0x010101) >>> 0; }
  const out = new Uint32Array(w * h), n = u.length;
  let i = 16, o = 0;
  if (kind === 1) while (i < n) out[o++] = lut[u[i++]];
  else while (i < n) {
    const c = u[i++];
    if (c < 128) { for (const e = o + c; o < e; ) out[o++] = lut[u[i++]]; continue; }
    const v = lut[u[i++]]; let len = c - 125;
    if (c === 255) { len = (u[i] | u[i + 1] << 8 | u[i + 2] << 16 | u[i + 3] << 24) >>> 0; i += 4; }
    if (len < 24) for (const e = o + len; o < e; ) out[o++] = v; else { out.fill(v, o, o + len); o += len; }
  }
  return new ImageData(new Uint8ClampedArray(out.buffer), w, h);
}
/** the worker that turns the engine's pictures into finished bitmaps: the window's main thread only puts the
    finished picture in its place, so the scrolling never stutters while a page arrives (null: no worker here) */
function pdfPixWorker(){
  if (PDFN.w !== undefined) return PDFN.w;
  try {
    const src = `const decode = ${pdfPixDecode.toString()};
      onmessage = async e => { const { id, buf } = e.data; try { const bmp = await createImageBitmap(decode(buf), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); postMessage({ id, bmp }, [bmp]); } catch (err) { postMessage({ id, err: String(err && err.message || err) }); } };`;
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = e => { const p = PDFN.wait.get(e.data.id); PDFN.wait.delete(e.data.id); if (p) { if (e.data.bmp) p[0](e.data.bmp); else p[1](new Error(e.data.err || 'שגיאה')); } };
    w.onerror = () => { PDFN.w = null; for (const p of PDFN.wait.values()) p[1](new Error('רכיב התמונות נעצר')); PDFN.wait.clear(); };
    PDFN.w = w;
  } catch(e) { PDFN.w = null; }
  return PDFN.w;
}
async function pdfCanvasOf(buf){
  const cv = document.createElement('canvas');
  const w = pdfPixWorker(), c = w && cv.getContext('bitmaprenderer');
  if (c) {
    const bmp = await new Promise((res, rej) => { const id = ++PDFN.id; PDFN.wait.set(id, [res, rej]); w.postMessage({ id, buf }, [buf]); });
    cv.width = bmp.width; cv.height = bmp.height; c.transferFromImageBitmap(bmp);
  } else {
    const img = pdfPixDecode(buf); cv.width = img.width; cv.height = img.height;
    cv.getContext('2d', { alpha: false }).putImageData(img, 0, 0);
  }
  return cv;
}
/** the pixels of page k's picture (k from 0) at the size shown: as sharp as the screen, within PDF_PIX */
function pdfPixOf(k){
  const s = pdfSz(k), w = Math.max(1, Math.round(s.w * PDFV.scale)), h = Math.max(1, Math.round(s.h * PDFV.scale));
  let r = Math.min(3, window.devicePixelRatio || 1);
  if (w * h * r * r > PDF_PIX) r = Math.sqrt(PDF_PIX / (w * h));
  return { w: Math.max(1, Math.round(w * r)), h: Math.max(1, Math.round(h * r)) };
}
/** how far page n is from the user's eyes: under 1 when it is on the screen (the nearer the middle, the smaller),
    else 1 + its distance in pixels; Infinity for a page that is not shown at all */
function pdfFar(n, m){
  const d = PDFV.pages[n - 1]; if (!d) return Infinity;
  const r = d.getBoundingClientRect(); if (!r.width || !r.height) return Infinity;
  if (r.bottom > m.top && r.top < m.bottom) return Math.min(0.99, Math.abs((r.top + r.bottom) / 2 - (m.top + m.bottom) / 2) / 1e5);
  return 1 + (r.top >= m.bottom ? r.top - m.bottom : m.top - r.bottom);
}
/** how far ahead of the scrolling pages are drawn: the distance (in pixels, negative = upwards) the user will cover
    in the next half second at the speed of now, at most two screens and a half; 0 when the page rests */
function pdfLead(m){
  const v = PDFV.sv; if (!v || performance.now() - v.t > 250) return 0;
  const max = (m.bottom - m.top) * 2.5;
  return Math.max(-max, Math.min(max, v.v * 500));
}
/** what the engine should do next. The order: the picture of a page on the screen; while scrolling, of the pages
    about to come onto it; at a great size, the part of a page in front of the user at the screen's full sharpness;
    the text and links of the pages on the screen; and only
    when nothing else is being drawn (so a page that comes onto the screen never waits behind two others) the
    pages around, the nearest first, their text, and the small pictures of the side panel. */
/** a picture drawn at this size, or a little larger (shrunk by up to a tenth, it stays sharp), serves as it is */
const pdfNearScale = (had, want) => had != null && had >= want * 0.995 && had <= want * 1.1;
function pdfNextJob(busy){
  const scale = PDFV.scale, rot = PDFV.rot, m = $('#main').getBoundingClientRect();
  const list = [...PDFV.vis].map(n => [pdfFar(n, m), n]).filter(x => x[0] < Infinity).sort((a, b) => a[0] - b[0]);
  const pic = n => { const r = PDFV.rendered.get(n); return !r || (!r.busy && (!pdfNearScale(r.scale, scale) || r.rot !== rot)); };
  const txt = n => { const r = PDFV.rendered.get(n); return r && r.cv && r.text == null; };
  // a page on the screen with nothing on it yet: first its small picture, stretched (a few hundredths of a second;
  // the engine then also knows what kind of page it is, so the sharp picture needs no trial of its own), then the sharp one
  const bare = n => { const r = PDFV.rendered.get(n); return !(r && r.cv) && !PDFV.small.has(n) && !PDFV.smallBusy.has(n) && !pdfTinyHas(n); };
  for (const [d, n] of list) if (d < 1 && bare(n)) return () => pdfSmallNat(n);
  for (const [d, n] of list) if (d < 1 && pic(n)) return () => pdfDrawNat(n);
  // the side panel's pictures in front of the user are as urgent as the pages themselves (they are small: quick)
  const sb = PDFV.thumbWant.size && $('.pdfsidebody'), sr = sb && sb.getBoundingClientRect();
  if (sr) for (const [n, el] of [...PDFV.thumbWant].reverse()) {
    if (!el.isConnected || PDFV.thumbs.has(n) || PDFV.small.has(n)) { PDFV.thumbWant.delete(n); continue; }
    const r = el.getBoundingClientRect();
    if (r.bottom > sr.top && r.top < sr.bottom && !PDFV.smallBusy.has(n)) { PDFV.thumbWant.delete(n); return () => pdfSmallNat(n); }
  }
  // while the user scrolls, the pages about to come onto the screen (half a second ahead) are as urgent
  const lead = pdfLead(m);
  if (lead) for (const [d, n] of list) if (d >= 1 && d - 1 < Math.abs(lead) && pic(n) && (PDFV.pages[n - 1].getBoundingClientRect().top > m.top) === (lead > 0)) return () => pdfDrawNat(n);
  for (const [d, n] of list) if (d < 1) { const g = pdfDetailWant(n, m); if (g) return () => pdfDetailNat(n, g); }
  for (const [d, n] of list) if (d < 1 && txt(n)) return () => pdfTextNat(n);
  if (busy) return null;
  for (const [, n] of list) if (pic(n)) return () => pdfDrawNat(n);
  for (const [, n] of list) if (txt(n)) return () => pdfTextNat(n);
  while (PDFV.thumbWant.size) { // the small picture asked for last is the one in front of the user now
    const [n, el] = [...PDFV.thumbWant].pop(); PDFV.thumbWant.delete(n);
    if (el.isConnected && !PDFV.thumbs.has(n) && !PDFV.small.has(n) && !PDFV.smallBusy.has(n)) return () => pdfSmallNat(n);
  }
  // nothing else to do: the small picture of every page of the book, nearest first, so that even pages flying past
  // far faster than they can be drawn show at once (blurred), never an empty page
  const t = pdfTinyNext(); if (t) return () => pdfSmallNat(t, true);
  return null;
}
/** a few requests are with the engine at a time (one more than its drawing threads): so a new choice is made
    after every page, by where the user is then — pages scrolled past are never drawn */
function pdfPump(){
  if (!PDFV.nat) return;
  const Q = PDFV.q;
  // pages flying past far faster than they can be drawn even ahead of time (the scroll bar dragged through a book:
  // in the time one page takes, many screens go by) are not asked for: the engine stays free, and the moment the
  // movement slows it draws what is then on the screen
  const v = PDFV.sv;
  if (v && Q.ms && performance.now() - v.t < 50 && Math.abs(v.v) * Q.ms > $('#main').clientHeight * 8) { clearTimeout(Q.t); Q.t = setTimeout(pdfPump, 50); return; }
  // one request more than the engine's drawing threads, so none of them waits for the window between two pages;
  // what is not urgent leaves one of them free for the page that comes onto the screen next
  const W = PDFN.workers || 1;
  while (Q.run < W + 1) {
    const job = pdfNextJob(Q.run >= Math.max(1, W - 1)); if (!job) return;
    Q.run++;
    job().catch(e => console.warn('pdf', e)).finally(() => { Q.run--; pdfPump(); });
  }
}
async function pdfDrawNat(n){
  const tok = PDFV.token, N = PDFV.nat, div = PDFV.pages[n - 1], scale = PDFV.scale, rot = PDFV.rot, t0 = performance.now();
  const rec = PDFV.rendered.get(n) || {}; rec.busy = true; PDFV.rendered.set(n, rec);
  const mine = () => tok === PDFV.token && PDFV.rendered.get(n) === rec;
  try {
    const px = pdfPixOf(n - 1);
    const buf = await DESK.callBin('pdf_page', { path: N.path, page: n - 1, w: px.w, h: px.h, rot: rot / 90 });
    const cv = mine() && await pdfCanvasOf(buf);
    if (!mine()) { if (cv) cv.width = 0; return; }
    // the new picture replaces the old one only when it is ready: zooming never shows an empty page
    div.querySelectorAll('canvas:not(.pdfdet)').forEach(x => { x.width = 0; x.remove(); });
    div.classList.remove('err'); div.prepend(cv);
    rec.cv = true; rec.scale = scale; rec.rot = rot;
    // the small picture of the page, for the side panel, made from this one (nothing asked of the engine)
    if (!PDFV.small.has(n) && rot === PDFV.rot) { pdfSmallKeep(n, pdfShrink(cv, pdfSmallW())); pdfSmallUse(n); }
    PDFV.q.ms = PDFV.q.ms ? 0.7 * PDFV.q.ms + 0.3 * (performance.now() - t0) : performance.now() - t0; // how long a page of this book takes
    // a sharper part drawn at another size stays (stretched) until its replacement comes, unless the page's own picture is now as sharp
    if (rec.det && !pdfBig(n - 1)) { div.querySelectorAll('canvas.pdfdet').forEach(x => { x.width = 0; x.remove(); }); rec.det = null; }
  } catch(e) {
    // not asked for again at this size (the page says that it cannot be shown, unless an older picture of it is there)
    if (mine()) { rec.scale = scale; rec.rot = rot; if (!rec.cv) div.classList.add('err'); console.warn('pdf page', n, e); }
  } finally { rec.busy = false; if (mine()) pdfTrim(); }
}
/** whether page k (from 0), at the size shown, has more pixels than one picture may hold: then its own picture is
    less sharp than the screen, and the part in front of the user is drawn again, sharp, over it */
function pdfBig(k){ const s = pdfSz(k), r = Math.min(3, window.devicePixelRatio || 1); return s.w * PDFV.scale * s.h * PDFV.scale * r * r > PDF_PIX; }
/** the part of page n that needs a sharp picture now: what is on the screen and some more around it (so a small
    scroll needs no new picture), in the page's own pixels; null when what is there covers the screen already */
function pdfDetailWant(n, m){
  if (!pdfBig(n - 1)) return null;
  const rec = PDFV.rendered.get(n);
  if (!rec || !rec.cv || rec.busy || rec.dbusy || !pdfNearScale(rec.scale, PDFV.scale) || rec.rot !== PDFV.rot || rec.derr === PDFV.scale) return null; // the page's own picture comes first
  const div = PDFV.pages[n - 1], W = div.clientWidth, H = div.clientHeight, r = div.getBoundingClientRect();
  const x0 = Math.max(0, m.left - r.left), y0 = Math.max(0, m.top - r.top), x1 = Math.min(W, m.right - r.left), y1 = Math.min(H, m.bottom - r.top);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const t = rec.det;
  if (t && t.scale === PDFV.scale && t.rot === PDFV.rot && t.x <= x0 && t.y <= y0 && t.x + t.w >= x1 && t.y + t.h >= y1) return null;
  const mx = (m.right - m.left) * 0.3, my = (m.bottom - m.top) * 0.5;
  const g = { x: Math.floor(Math.max(0, x0 - mx)), y: Math.floor(Math.max(0, y0 - my)), W, H, k: Math.min(3, window.devicePixelRatio || 1) };
  g.w = Math.ceil(Math.min(W, x1 + mx)) - g.x; g.h = Math.ceil(Math.min(H, y1 + my)) - g.y;
  if (g.w * g.h * g.k * g.k > PDF_PIX) g.k = Math.sqrt(PDF_PIX / (g.w * g.h));
  return g;
}
async function pdfDetailNat(n, g){
  const tok = PDFV.token, N = PDFV.nat, div = PDFV.pages[n - 1], rec = PDFV.rendered.get(n), scale = PDFV.scale, rot = PDFV.rot; rec.dbusy = true;
  const mine = () => tok === PDFV.token && PDFV.rendered.get(n) === rec;
  try {
    const k = g.k, buf = await DESK.callBin('pdf_page', { path: N.path, page: n - 1, w: Math.round(g.W * k), h: Math.round(g.H * k), rot: rot / 90, x: Math.round(g.x * k), y: Math.round(g.y * k), cw: Math.round(g.w * k), ch: Math.round(g.h * k) });
    const cv = mine() && await pdfCanvasOf(buf);
    if (!mine()) { if (cv) cv.width = 0; return; }
    div.querySelectorAll('canvas.pdfdet').forEach(x => { x.width = 0; x.remove(); });
    // placed in parts of the page, so it stays in its place (stretched) when the size changes, until the next one comes
    cv.className = 'pdfdet'; Object.assign(cv.style, { left: g.x / g.W * 100 + '%', top: g.y / g.H * 100 + '%', width: g.w / g.W * 100 + '%', height: g.h / g.H * 100 + '%' });
    const base = div.querySelector('canvas'); if (base) base.after(cv); else div.prepend(cv);
    rec.det = { x: g.x, y: g.y, w: g.w, h: g.h, scale, rot };
  } catch(e) { if (mine()) rec.derr = scale; }
  finally { rec.dbusy = false; }
}
/** the text layer (select and copy, the search marks) and the document's links of a page whose picture is there */
async function pdfTextNat(n){
  const tok = PDFV.token, N = PDFV.nat, div = PDFV.pages[n - 1], rec = PDFV.rendered.get(n); rec.text = 1;
  try {
    const t = await DESK.call('pdf_layer', { path: N.path, page: n - 1 });
    if (tok !== PDFV.token || PDFV.rendered.get(n) !== rec) return;
    div.querySelectorAll('.textLayer,.pdflinks').forEach(x => x.remove());
    rec.textDivs = pdfTextLayer(div, t);
    pdfMarkHits(rec.textDivs, n);
    pdfLinksNat(div, t);
  } catch(e) { rec.textDivs = []; }
}
/** the page's lines as transparent text over its picture, each where it is seen: `t` = {w, h, runs: [[x, y, w, h, text]]}
    in points on the page as it is shown; the layer follows --scale-factor and the user's turn like pdf.js's own */
function pdfTextLayer(div, t){
  const tl = document.createElement('div'); tl.className = 'textLayer';
  tl.style.width = `calc(var(--scale-factor) * ${t.w}px)`; tl.style.height = `calc(var(--scale-factor) * ${t.h}px)`;
  tl.setAttribute('data-main-rotation', PDFV.rot);
  // a measuring context for this page only: a context keeps the shaping of every text it measured as long as it lives
  // (a book read through left ~60 MB in a kept one), so none outlives its page
  const mctx = new OffscreenCanvas(1, 1).getContext('2d'); mctx.font = '20px sans-serif';
  const out = [];
  for (const [x, y, w, h, text] of t.runs || []) {
    const sp = document.createElement('span'); sp.textContent = text; sp.dir = 'auto';
    const nat = mctx.measureText(text).width * h / 20; // the line's width in the layer's own font, at this height
    sp.style.cssText = `left:${(x / t.w * 100).toFixed(3)}%;top:${(y / t.h * 100).toFixed(3)}%;font-size:calc(var(--scale-factor) * ${h}px);font-family:sans-serif` + (nat > 0 ? `;transform:scaleX(${(w / nat).toFixed(4)})` : '');
    tl.appendChild(sp); out.push(sp);
  }
  div.appendChild(tl);
  return out;
}
/** a rectangle of the page as it is shown, after the user's turn: [left, top, width, height] and the turned page's size */
function pdfTurnRect(x, y, w, h, W, H, rot){
  if (rot === 90) return [H - (y + h), x, h, w, H, W];
  if (rot === 180) return [W - (x + w), H - (y + h), w, h, W, H];
  if (rot === 270) return [y, W - (x + w), h, w, H, W];
  return [x, y, w, h, W, H];
}
function pdfLinksNat(div, t){
  if (!t.links || !t.links.length) return;
  const box = document.createElement('div'); box.className = 'pdflinks';
  for (const [x, y, w, h, pg, url] of t.links) {
    const [l, tp, ww, hh, W, H] = pdfTurnRect(x, y, w, h, t.w, t.h, PDFV.rot);
    const el = document.createElement('a'); el.className = 'pdflink';
    Object.assign(el.style, { left: l / W * 100 + '%', top: tp / H * 100 + '%', width: ww / W * 100 + '%', height: hh / H * 100 + '%' });
    el.title = url ? url : 'מעבר למקום במסמך';
    el.onclick = e => { e.preventDefault(); if (url) pdfOpenUrl(url); else pdfGoPage(pg + 1); };
    box.appendChild(el);
  }
  div.appendChild(box);
}
/* ---------- the small picture of a page: ONE for the side panel and for the page itself until its sharp picture
   comes. The engine draws it in a few hundredths of a second (a scan's pictures are read at the small size), and
   a sharp picture drawn first gives it for nothing. The last ones are kept, so the panel never asks twice. ---------- */
const PDF_SMALL_KEEP = 120; // (each page's small picture is also kept as the engine's bytes, PDFN.tiny, made into one at once)
const pdfSmallW = () => Math.round(PDF_TW * Math.min(2, window.devicePixelRatio || 1) * 1.5);
function pdfSmallKeep(n, cv){
  PDFV.small.delete(n); PDFV.small.set(n, cv);
  while (PDFV.small.size > PDF_SMALL_KEEP) { const k = PDFV.small.keys().next().value; const c = PDFV.small.get(k); PDFV.small.delete(k); c.width = 0; }
}
/** a copy of a picture at width w (cheap: the screen's own graphics do it) */
function pdfShrink(src, w){
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.min(w, src.width)); cv.height = Math.max(1, Math.round(src.height * cv.width / src.width));
  const g = cv.getContext('2d', { alpha: false }); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}
/** the small picture goes where it is wanted: the side panel's box, and a page that has no picture yet (stretched) */
function pdfSmallUse(n){
  const cv = PDFV.small.get(n); if (!cv) return;
  const box = $(`.pdfth[data-n="${n}"] .pdfthbox`);
  if (box && !box.firstChild) { box.append(pdfShrink(cv, Math.round(PDF_TW * Math.min(2, window.devicePixelRatio || 1)))); PDFV.thumbs.set(n, true); }
  const d = PDFV.pages[n - 1], rec = PDFV.rendered.get(n);
  if (d && !(rec && rec.cv) && !d.querySelector('canvas')) { const c = pdfShrink(cv, cv.width); c.className = 'pdfprev'; d.prepend(c); }
}
/* the small pictures of the whole book, as the engine sent them (a few tens of KB a page: a grey page in runs),
   kept while the book is the one open (also when it is opened again), up to PDF_TINY_BYTES; made into a picture
   only when the page comes near the screen */
const PDF_TINY_BYTES = 64e6;
function pdfTinyStore(){
  const N = PDFV.nat; if (!N) return null;
  const key = N.path + '|' + PDFV.rot + '|' + pdfSmallW();
  if (!PDFN.tiny || PDFN.tiny.key !== key) PDFN.tiny = { key, map: new Map(), bytes: 0, show: new Set() };
  return PDFN.tiny;
}
function pdfTinyHas(n){ const t = pdfTinyStore(); return !!(t && t.map.has(n)); }
function pdfTinyPut(n, buf){
  const t = pdfTinyStore(); if (!t || t.map.has(n) || t.bytes + buf.byteLength > PDF_TINY_BYTES) return;
  t.map.set(n, buf); t.bytes += buf.byteLength;
}
/** the next page whose small picture is not kept yet, nearest to the page in front first (null: all are, or no room) */
function pdfTinyNext(){
  const t = pdfTinyStore(); if (!t || t.bytes > PDF_TINY_BYTES * 0.98 || t.map.size >= PDFV.n) return null;
  const c = PDFV.cur, n = PDFV.n;
  for (let k = 0; k < n; k++) for (const p of [c + k, c - k - 1]) if (p >= 1 && p <= n && !t.map.has(p) && !PDFV.smallBusy.has(p)) return p;
  return null;
}
/** a page near the screen with no picture: its kept small picture, made into one at once (no request to the engine) */
async function pdfTinyShow(n){
  const t = pdfTinyStore(); if (!t || PDFV.small.has(n) || t.show.has(n)) return false;
  const buf = t.map.get(n); if (!buf) return false;
  const tok = PDFV.token; t.show.add(n);
  try { const cv = await pdfCanvasOf(buf.slice(0)); if (tok !== PDFV.token) return true; if (!PDFV.small.has(n)) pdfSmallKeep(n, cv); pdfSmallUse(n); }
  catch(e) {} finally { t.show.delete(n); }
  return true;
}
async function pdfSmallNat(n, pre){
  const tok = PDFV.token, N = PDFV.nat, rot = PDFV.rot; PDFV.smallBusy.add(n);
  try {
    const s = pdfSz(n - 1), w = pdfSmallW();
    const buf = await DESK.callBin('pdf_page', { path: N.path, page: n - 1, w, h: Math.max(1, Math.round(w * s.h / s.w)), rot: rot / 90 });
    if (tok !== PDFV.token || rot !== PDFV.rot) return;
    pdfTinyPut(n, buf.slice(0));
    // only kept for later (the whole book's small pictures): made into a picture now only if the page is near the screen
    if (pre && !PDFV.vis.has(n) && !PDFV.thumbWant.has(n)) return;
    const cv = await pdfCanvasOf(buf);
    if (tok !== PDFV.token || rot !== PDFV.rot) return;
    if (!PDFV.small.has(n)) pdfSmallKeep(n, cv);
    pdfSmallUse(n);
  } catch(e) {} finally { if (tok === PDFV.token) PDFV.smallBusy.delete(n); }
}

/* ---------- sizes and layout ---------- */
/** the bar's height above the pages (0 when it is at the bottom), and its whole height */
function pdfBarH(){ const b = $('#bar'); return b && !b.classList.contains('pdfbot') ? b.offsetHeight : 0; }
function pdfBarAll(){ const b = $('#bar'); return b ? b.offsetHeight : 0; }
/** the bar of a PDF goes under the pages (the default) or above them, as set in the settings */
function pdfBarPlace(){
  const bar = $('#bar'), c = $('#content'); if (!bar || !c || !bar.classList.contains('pdfbar')) return;
  const bot = S.pdfBar !== 'top';
  bar.classList.toggle('pdfbot', bot);
  if (!PDFV.barRO) PDFV.barRO = new ResizeObserver(() => { pdfBarFit(); pdfHsSync(); });
  PDFV.barRO.observe(bar);
  if (bot) c.after(bar); else c.before(bar);
  // the pages fill the window's height, so the bar under them (and our sideways scroll bar) stays at its bottom
  $('#view').classList.add('pdfbotv');
  $('#main').classList.add('pdfxh');
  let hs = $('#pdfHs');
  if (!hs) {
    hs = document.createElement('div'); hs.id = 'pdfHs'; hs.className = 'pdfhs'; hs.hidden = true; hs.innerHTML = '<i></i>';
    hs.onscroll = () => { const m = $('#main'); if (Math.abs(m.scrollLeft - hs.scrollLeft) > 1) { m.scrollLeft = hs.scrollLeft; pdfBarX(); } };
  }
  // under the pages: against the bar, above it; the bar above them: at the window's bottom all the same (the owner's
  // rule: the scroll bar is always at the bottom), on its own
  if (bot) { if (hs.parentNode !== bar) { hs.style.transform = ''; bar.prepend(hs); } }
  else if (hs.parentNode !== c.parentNode || hs.previousElementSibling !== c) c.after(hs);
  pdfHsSync();
  pdfSideHeight();
}
/** a narrow window: the bar stays one row, and gives up (in this order) the page display buttons, the tools, the first
    and last page, the zoom's + and − (Ctrl and the wheel still zoom); what it gave up comes into the bar's menu ⋯. Measured whenever the bar's width changes, never by a timer. */
/** our sideways scroll bar, always at the window's bottom (above the bar when the bar is under the pages): the
    window's own one would come under the bar at the bottom and push it up whenever the pages grow wider than the window.
    The pages scroll sideways only by our code (this bar, the wheel with Shift, the hand, the zoom), so the bar is kept in
    place in the same frame (pdfBarX), never a frame late */
function pdfBarX(){
  const m = $('#main'); if (!m) return;
  const t = m.scrollLeft ? `translateX(${m.scrollLeft}px)` : '';
  const bar = $('#bar.pdfbar'); if (bar) bar.style.transform = t;
  const hs = $('#pdfHs'); if (hs && hs.parentNode !== bar) hs.style.transform = t;
}
function pdfHsSync(){
  const hs = $('#pdfHs'), m = $('#main'), bar = $('#bar.pdfbar'); if (!hs || !m) return;
  // measured without the bar's own shift (a shifted bar would itself keep the pages wider than the window)
  if (bar) bar.style.transform = '';
  hs.style.transform = '';
  // while the side panel slides out, the pages (already at their new size) may stand wider than their column
  const over = $('.pdfside.out') ? 0 : m.scrollWidth - m.clientWidth;
  pdfBarX();
  hs.hidden = over < 2; if (hs.hidden) return;
  hs.firstChild.style.width = hs.clientWidth + over + 'px';
  if (Math.abs(hs.scrollLeft - m.scrollLeft) > 1) hs.scrollLeft = m.scrollLeft;
}
function pdfBarFit(){
  const bar = $('#bar.pdfbar'); if (!bar) return;
  const all = ['fit1', 'fit2', 'fit3', 'fit4', 'fit5'];
  bar.classList.remove(...all);
  for (const c of all) { if (bar.scrollWidth <= bar.clientWidth + 1) break; bar.classList.add(c); }
}
function pdfFindOpen(){ const box = $('#pFindBox'); if (!box) return; box.hidden = false; const i = $('#pFind'); i.focus(); i.select(); if (fbTabFind() == null) fbKeep(true, i.value.trim()); pdfNoTextNote(); }
function pdfFindClose(){ const box = $('#pFindBox'), i = $('#pFind'); if (i) { i.value = ''; pdfFindRun(''); } if (box) box.hidden = true; fbKeep(false, ''); }
function pdfTop(el){ const main = $('#main'); return el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop; }
/** a page's size at 100% of pdf.js (1 pt = 1 px), turned as the user turned the document */
function pdfSz(k){ const s = PDFV.sizes[k] || PDFV.sizes[0] || { w: 600, h: 800 }; return PDFV.rot % 180 ? { w: s.h, h: s.w } : s; }
const pdfTwo = () => pdfLay().two;
const pdfGap = () => pdfLay().gaps ? PDF_GAP : 0;
/** the page one step on (d = 1) or back (d = -1): two pages a row step a whole row */
function pdfStepPage(d){
  const row = pdfRowOf(PDFV.cur - 1);
  if (d > 0) return Math.min(PDFV.pages.length, row[row.length - 1] + 2);
  return row[0] > 0 ? pdfRowOf(row[0] - 1)[0] + 1 : 1;
}
/** the pages (0-based) that stand in one row with page k */
function pdfRowOf(k){
  if (!pdfTwo()) return [k];
  const n = PDFV.pages.length, cover = pdfLay().cover;
  if (cover && k === 0) return [0];
  const a = cover ? k - ((k - 1) % 2) : k - (k % 2);
  return a + 1 < n ? [a, a + 1] : [a];
}
function pdfAvailW(){ const main = $('#main'); const side = $('.pdfside:not([hidden]):not(.out)'); return main.clientWidth - 44 - (side ? side.offsetWidth + 12 : 0); }
function pdfFitScale(mode){
  const main = $('#main'); const row = pdfRowOf(PDFV.cur - 1);
  // two pages a row: always the size of a pair, also at the cover or the last page standing alone, so every row has
  // the same size and the pages never grow to the whole width when the current row has only one
  const two = pdfTwo() && PDFV.pages.length > 1, W = row.reduce((a, k) => a + pdfSz(k).w, 0) * (two && row.length === 1 ? 2 : 1), H = Math.max(...row.map(k => pdfSz(k).h));
  const fw = Math.max(0.1, (pdfAvailW() - (two ? pdfGap() : 0)) / W);
  if (mode === 'page') return Math.max(0.1, Math.min(fw, (main.clientHeight - pdfBarAll() - 28) / H));
  return Math.min(8, fw);
}
function pdfScaleOf(z){ return z === 'fit' || z === 'page' || !z ? pdfFitScale(z || 'fit') : z === 'actual' ? PDF_PT : (+z / 100) * PDF_PT; }
const pdfPct = () => Math.round(PDFV.scale / PDF_PT * 100);
const pdfPct0 = () => PDFV.scale / PDF_PT * 100; // not rounded: a pinch's small steps add up
function pdfLayout(){
  PDFV.pages.forEach((d, k) => { const s = pdfSz(k); d.style.width = Math.round(s.w * PDFV.scale) + 'px'; d.style.height = Math.round(s.h * PDFV.scale) + 'px'; d.style.setProperty('--scale-factor', PDFV.scale); });
  pdfHsSync();
}
/** the pages in the chosen layout: one column, one page at a time, or two pages a row (right to left for a Hebrew book) */
function pdfArrange(){
  const v = $('#pdfv'); if (!v) return;
  const o = pdfLay(), look = pdfOpt();
  v.className = 'pdfv' + (o.two ? ' two' : '') + (o.two && !o.gaps ? ' nogap' : '') + ' tool-' + look.tool + ' pc-' + look.colors;
  const pages = PDFV.pages; v.replaceChildren();
  if (!pdfTwo()) { pages.forEach(p => v.appendChild(p)); }
  else for (let k = 0; k < pages.length; ) {
    const row = pdfRowOf(k); const r = document.createElement('div'); r.className = 'pdfrow'; r.style.direction = o.rtl ? 'rtl' : 'ltr';
    row.forEach(i => r.appendChild(pages[i])); v.appendChild(r); k = row[row.length - 1] + 1;
  }
  pages.forEach((p, k) => p.classList.toggle('cur', k === PDFV.cur - 1));
}

/* ---------- drawing the pages: only those near the screen, sharp at every size ---------- */
function pdfObserve(){
  if (PDFV.io) PDFV.io.disconnect();
  PDFV.vis.clear();
  const tok = PDFV.token;
  PDFV.io = new IntersectionObserver(ents => {
    if (tok !== PDFV.token) return;
    for (const en of ents) { const n = +en.target.dataset.n; if (en.isIntersecting) { PDFV.vis.add(n); if (!PDFV.nat) pdfRenderPage(n); else if (PDFV.small.has(n)) pdfSmallUse(n); else { const r = PDFV.rendered.get(n); if (!(r && r.cv)) pdfTinyShow(n); } } else PDFV.vis.delete(n); }
    if (PDFV.nat) pdfPump();
    pdfTrim();
  }, { root: $('#main'), rootMargin: PDFV.nat ? '250% 600px' : '1200px 600px' }); // the engine's candidates: the pages up to two screens and a half away
  PDFV.pages.forEach(d => PDFV.io.observe(d));
}
function pdfTrim(){ // keep memory low: pages far off screen give back their pictures
  for (const c of document.querySelectorAll('.pdfv canvas.pdfprev')) { const n = +c.parentNode.dataset.n; if (!PDFV.vis.has(n)) { c.width = 0; c.remove(); } }
  let max = 16;
  if (PDFV.nat) { const p = pdfPixOf(Math.max(0, PDFV.cur - 1)); max = Math.max(6, Math.min(48, Math.floor(PDF_KEEP / (p.w * p.h)))); }
  if (PDFV.rendered.size <= max) return;
  const far = [...PDFV.rendered.keys()].filter(n => !PDFV.vis.has(n)).sort((a, b) => Math.abs(b - PDFV.cur) - Math.abs(a - PDFV.cur));
  for (const n of far) { if (PDFV.rendered.size <= max - 4) break; pdfUnrender(n); }
}
/** a page pdf.js drew gives back what it decoded for it: pdf.js keeps a page's pictures until told so, and a scanned
    page at 600 dpi is ~100 MB decoded (a scanned book read for a minute was seen holding 9 GB, also after it was left) */
function pdfPageFree(rec){ if (rec && rec.page) { try { rec.page.cleanup(); } catch(e) {} rec.page = null; } }
function pdfUnrender(n){
  const rec = PDFV.rendered.get(n); if (rec) { pdfCancel(rec); pdfPageFree(rec); }
  PDFV.rendered.delete(n);
  const d = PDFV.pages[n - 1]; if (d) d.querySelectorAll('canvas,.textLayer,.pdflinks').forEach(x => { if (x.tagName === 'CANVAS') { x.width = 0; x.height = 0; } x.remove(); });
}
const pdfRotOf = page => (page.rotate + PDFV.rot) % 360;
async function pdfRenderPage(n){
  if (PDFV.nat) { PDFV.vis.add(n); pdfPump(); return; }
  if (!PDFV.doc) return;
  const old = PDFV.rendered.get(n);
  if (old && old.scale === PDFV.scale && old.rot === PDFV.rot) return;  // drawn already at this size
  if (old && old.busy) { old.again = true; return; }
  const tok = PDFV.token, div = PDFV.pages[n - 1]; if (!div) return;
  const rec = old || { cancel: false }; rec.busy = true; rec.again = false; PDFV.rendered.set(n, rec);
  const scale = PDFV.scale, rot = PDFV.rot;
  try {
    /** @type {import('pdfjs-dist').PDFPageProxy} */
    const page = rec.page || await PDFV.doc.getPage(n); rec.page = page;
    if (tok !== PDFV.token || rec.cancel) return;
    const v1 = page.getViewport({ scale: 1 }), s = PDFV.sizes[n - 1];
    if (Math.abs(v1.width - s.w) > 1 || Math.abs(v1.height - s.h) > 1) { // a page of another size: fix its box without moving what is on screen
      const main = $('#main'); const above = pdfTop(div) < main.scrollTop; const oldH = div.offsetHeight;
      PDFV.sizes[n - 1] = { w: v1.width, h: v1.height };
      const z = pdfSz(n - 1); div.style.width = Math.round(z.w * PDFV.scale) + 'px'; div.style.height = Math.round(z.h * PDFV.scale) + 'px';
      if (above) main.scrollTop += div.offsetHeight - oldH;
    }
    const vp = page.getViewport({ scale, rotation: pdfRotOf(page) });
    // as sharp as the screen allows, within what a canvas may hold (16M pixels)
    let k = Math.min(3, window.devicePixelRatio || 1);
    if (vp.width * vp.height * k * k > 16e6) k = Math.sqrt(16e6 / (vp.width * vp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.floor(vp.width * k); cv.height = Math.floor(vp.height * k);
    const ctx = cv.getContext('2d', { alpha: false });
    rec.task = page.render({ canvas: null, canvasContext: ctx, viewport: vp, transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null });
    await rec.task.promise;
    if (tok !== PDFV.token || rec.cancel) { cv.width = 0; return; }
    // the new picture replaces the old one only when it is ready: zooming never shows an empty page
    div.querySelectorAll('canvas').forEach(x => { x.width = 0; x.remove(); });
    div.classList.remove('err'); div.prepend(cv);
    rec.scale = scale;
    if (rec.rot !== rot) {
      rec.rot = rot;
      div.querySelectorAll('.textLayer,.pdflinks').forEach(x => x.remove());
      // the text layer (select and copy, the search marks) and the document's links; both follow --scale-factor
      const tc = await page.getTextContent();
      if (tok !== PDFV.token || rec.cancel) return;
      const tl = document.createElement('div'); tl.className = 'textLayer pjs'; div.appendChild(tl);
      const vpt = page.getViewport({ scale: PDFV.scale, rotation: pdfRotOf(page) });
      rec.tt = new PDFW.lib.TextLayer({ textContentSource: tc, container: tl, viewport: vpt });
      await rec.tt.render();
      if (tok !== PDFV.token || rec.cancel) return;
      rec.textDivs = rec.tt.textDivs;
      pdfMarkHits(rec.textDivs, n);
      pdfLinks(page, div).catch(() => {});
    }
  } catch(e) {
    if (e && /Cancel/i.test(e.name || '')) return;
    console.warn('pdf page', n, e); if (tok === PDFV.token) { div.classList.add('err'); PDFV.rendered.delete(n); }
  } finally {
    rec.busy = false;
    if (rec.again && tok === PDFV.token && PDFV.vis.has(n)) pdfRenderPage(n);
  }
}
/** the document's own links: to another page of it, or to a web address
    @param {import('pdfjs-dist').PDFPageProxy} page @param {HTMLElement} div */
async function pdfLinks(page, div){
  const ann = (await page.getAnnotations({ intent: 'display' })).filter(a => a.subtype === 'Link' && (a.url || a.dest || a.unsafeUrl));
  if (!ann.length) return;
  const vp = page.getViewport({ scale: 1, rotation: pdfRotOf(page) });
  const box = document.createElement('div'); box.className = 'pdflinks';
  for (const a of ann) {
    const p = vp.convertToViewportPoint(a.rect[0], a.rect[1]), q = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
    const r = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    const el = document.createElement('a'); el.className = 'pdflink';
    Object.assign(el.style, { left: r[0] / vp.width * 100 + '%', top: r[1] / vp.height * 100 + '%', width: (r[2] - r[0]) / vp.width * 100 + '%', height: (r[3] - r[1]) / vp.height * 100 + '%' });
    const url = a.url || a.unsafeUrl;
    el.title = url ? url : 'מעבר למקום במסמך';
    el.onclick = e => { e.preventDefault(); if (url) pdfOpenUrl(url); else pdfGoDest(a.dest); };
    box.appendChild(el);
  }
  div.appendChild(box);
}
function pdfOpenUrl(url){
  if (!/^(https?:|mailto:)/i.test(url)) return;
  okOpenUrl(url);
}
async function pdfGoDest(dest){
  try {
    const d = typeof dest === 'string' ? await PDFV.doc.getDestination(dest) : dest; // (the engine's table of contents gives [page from 0])
    if (!d) return;
    const n = typeof d[0] === 'object' ? await PDFV.doc.getPageIndex(d[0]) + 1 : (+d[0] + 1);
    pdfGoPage(n);
  } catch(e) { toast('המקום במסמך לא נמצא'); }
}

/* ---------- the search marks (found by the engine; the page only marks them) ---------- */
function pdfMarkHits(divs, n){
  const re = PDFV.hlRe; if (!re) return;
  const ign = !PDFV.hlOpts || PDFV.hlOpts.ignoreMarks !== false;
  let first = null;
  for (const d of divs) {
    const t = d.textContent; if (!t || !t.trim()) continue;
    const hay = ign ? marksToZw(t) : t; re.lastIndex = 0;
    let m, last = 0, html = '', any = false;
    while ((m = re.exec(hay))) { if (!m[0].length) { re.lastIndex++; continue; } any = true; html += esc(t.slice(last, m.index)) + '<mark class="pdfhit">' + esc(t.slice(m.index, m.index + m[0].length)) + '</mark>'; last = m.index + m[0].length; }
    if (any) { d.innerHTML = html + esc(t.slice(last)); if (!first) first = d; }
  }
  if (first && PDFV.wantHit === n) { PDFV.wantHit = null; const main = $('#main'); main.scrollTop = Math.max(0, pdfTop(first) - main.clientHeight * 0.35); }
}
function pdfRemark(){
  for (const [n, rec] of PDFV.rendered) {
    if (!rec.textDivs) continue;
    for (const d of rec.textDivs) if (d.firstElementChild) d.textContent = d.textContent;
    pdfMarkHits(rec.textDivs, n);
  }
}
/** the search in this document: the engine searches the document's text (one heading "עמוד …" a page) and
    answers in which pages the words are; the viewer goes from page to page and marks them */
async function pdfFindRun(q, stay){
  const f = LIB.files[ST.bookId]; const out = $('#pFindN');
  q = String(q || '').trim();
  if (!q) { PDFV.find = null; PDFV.hlRe = null; pdfRemark(); if (out) out.textContent = ''; return; }
  fbKeep(true, q);   // the tab's own find (94-find-bar.ts)
  const whole = fbWhole();
  if (PDFV.find && PDFV.find.q === q && PDFV.find.whole === whole) return;
  const tok = PDFV.token; if (out) out.textContent = '…';
  if (await pdfNoTextNote()) return;
  let pages = [];
  try {
    const src = BOOKENG.src(f);
    const r = await DESK.call('text_grep', { books: [src], q, ignoreMarks: true, whole, regex: false, max: 20000, ms: 5000 });
    pages = [...new Set((r.hits || []).map(h => pdfPageOfUnitTitle({ title: h[2] })).filter(Boolean))].sort((a, b) => a - b);
  } catch(e) { if (out) out.textContent = 'החיפוש נכשל'; return; }
  if (tok !== PDFV.token) return;
  PDFV.find = { q, pages, i: -1, whole };
  PDFV.hlRe = makeSearchRe(q, { ignoreMarks: true, whole }); PDFV.hlOpts = { ignoreMarks: true };
  pdfRemark();
  if (!pages.length) { if (out) out.textContent = 'לא נמצא'; return; }
  const i = pages.findIndex(p => p >= PDFV.cur);
  // a tab shown again keeps its page: the words are marked, and Enter goes on from here
  if (stay) { PDFV.find.i = (i < 0 ? 0 : i) - 1; if (out) out.textContent = `${pages.length} ${pages.length === 1 ? 'עמוד' : 'עמודים'}`; return; }
  pdfFindGo(i < 0 ? 0 : i);
}
/** a scan without a text layer cannot be searched: the find box says so, instead of finding nothing */
async function pdfNoTextNote(){
  const f = LIB.files[ST.bookId]; const out = $('#pFindN');
  const none = await pdfHasNoText(f).catch(() => false);
  if (none && out) { out.classList.add('notext'); out.textContent = 'במסמך הזה אין שכבת טקסט (הוא סרוק כתמונה), ולכן אי אפשר לחפש בו מילים.'; }
  return none;
}
function pdfFindGo(i){
  const F = PDFV.find; if (!F || !F.pages.length) return;
  F.i = (i + F.pages.length) % F.pages.length;
  const pg = F.pages[F.i]; PDFV.wantHit = pg;
  pdfGoPage(pg);
  const rec = PDFV.rendered.get(pg); if (rec && rec.textDivs) pdfMarkHits(rec.textDivs, pg);
  const out = $('#pFindN'); if (out) out.textContent = `${F.i + 1} / ${F.pages.length} ${F.pages.length === 1 ? 'עמוד' : 'עמודים'}`;
}
async function pdfFindStep(d){
  const q = $('#pFind')?.value || '';
  if (!PDFV.find || PDFV.find.q !== q.trim()) { await pdfFindRun(q); return; }
  pdfFindGo(PDFV.find.i + d);
}

/* ---------- moving in the document ---------- */
function pdfTrackPage(){
  const main = $('#main'); const ps = PDFV.pages; if (!ps.length) return;
  const mid = main.scrollTop + pdfBarH() + (main.clientHeight - pdfBarAll()) * 0.3;
  let lo = 0, hi = ps.length - 1, r = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (pdfTop(ps[m]) <= mid) { r = m; lo = m + 1; } else hi = m - 1; }
  // two pages a row: the row's first page (in reading order)
  pdfSetCur(pdfRowOf(r)[0] + 1);
}
function pdfSetCur(n){
  if (n === PDFV.cur && ST.pg === n) return;
  const prev = PDFV.pages[PDFV.cur - 1]; if (prev) prev.classList.remove('cur');
  PDFV.cur = n; ST.pg = n;
  const el = PDFV.pages[n - 1]; if (el) el.classList.add('cur');
  const inp = $('#pdfPg'); if (inp && document.activeElement !== inp) inp.value = n;
  pdfThumbCur();
  if (ST.bookId == null || placeWaits()) return;
  placeKeep('#' + Object.entries(place({ l: null })).filter(([a, v]) => v != null && v !== '').map(([a, v]) => a + '=' + encodeURIComponent(v)).join('&'));
  // the tab keeps its page at once (switching to another tab and back never returns to an older page); the rest
  // (history, the saved settings, the tab's title) when the pages rest — and only for this tab and this book
  const f = LIB.files[ST.bookId], t = S.tabs && S.tabs[S.tabIdx];
  if (t && t.params && f && t.params.p === f.path) t.params.pg = n;
  S.lastPlace = place(); clearTimeout(pdfSetCur._t);
  const idx = S.tabIdx, bid = ST.bookId;
  pdfSetCur._t = setTimeout(() => { if (S.tabIdx !== idx || ST.bookId !== bid || ST.mode !== 'pdf') return; pdfHistory(LIB.files[ST.bookId]); save(); syncTab(); }, 800);
}
/** where in its page the user is (the page shown, the share of it above the window's top, the sideways scroll),
    kept for each document: a tab, or the book, opened again comes back to this very place */
function pdfKeepPos(){
  const f = LIB.files[ST.bookId], el = PDFV.pages[PDFV.cur - 1], main = $('#main'); if (!f || !el) return;
  const y = Math.max(0, Math.min(1, (main.scrollTop + pdfBarH() - pdfTop(el)) / Math.max(1, el.offsetHeight)));
  PDFN.pos.delete(f.path); PDFN.pos.set(f.path, { pg: PDFV.cur, y: Math.round(y * 1000) / 1000, x: main.scrollLeft });
  if (PDFN.pos.size > 50) PDFN.pos.delete(PDFN.pos.keys().next().value);
}
function pdfGoPage(n){
  if (!PDFV.pages.length) return;
  n = Math.max(1, Math.min(PDFV.pages.length, n | 0));
  const main = $('#main');
  main.scrollTop = Math.max(0, pdfTop(PDFV.pages[n - 1]) - pdfBarH() - 8);
  pdfSetCur(n);
}
/* ---------- zoom: the pictures stretch at once, then are drawn again sharp ---------- */
/* The size of the pages is each tab's own (the owner's rule, Dec 2026: a zoom in one tab never changes another): kept
   in the tab, `pz` (syncTab carries it on, 10-navigation.js; the split view's pane is a tab too). `S.pdfZoom` is only
   the size chosen last, which a tab takes the first time it shows a document (`pdfZKeep`) and then keeps. */
const pdfZTab = () => S.tabs && S.tabs[S.tabIdx];
function pdfZ(){ const t = pdfZTab(); return (t && t.pz) || S.pdfZoom || 'fit'; }
const PDF_BOOKZ_KEEP = 500;
/** the document shown: the key its own size is kept under */
function pdfZBook(){ const f = LIB.files[ST.bookId]; return f ? f.path : ''; }
function pdfZPut(z){
  const t = pdfZTab(), b = pdfZBook(); if (t) { t.pz = z; if (b) t.pzb = b; } S.pdfZoom = z;
  // and the book keeps it, for the day it is opened again (the owner's wish, Dec 27 2026); the oldest give way
  if (b) { const m = S.pdfBookZ = S.pdfBookZ || {}; delete m[b]; m[b] = z; const ks = Object.keys(m); if (ks.length > PDF_BOOKZ_KEEP) delete m[ks[0]]; }
}
/** The size a tab shows a document at: its own while it stays in that document; a document new to the tab at the
    size that document had last, else the tab's, else the size chosen last. */
function pdfZKeep(){
  const t = pdfZTab(), b = pdfZBook(); if (!t) return;
  if (t.pz && (!b || t.pzb === b)) return;
  const kept = b && S.pdfBookZ ? S.pdfBookZ[b] : null;
  const ok = kept === 'fit' || kept === 'page' || kept === 'actual' || (typeof kept === 'number' && kept > 0);
  t.pz = ok ? kept : t.pz || S.pdfZoom || 'fit'; if (b) t.pzb = b;
}
/** a tab's size goes with it to the tab made of it (a copy, the split view's side)
 * @param {Reader.Tab} from @param {Reader.Tab} to */
function pdfZCarry(from, to){
  if (from.pl) to.pl = { ...from.pl }; else delete to.pl;   // and how its pages are laid out
  if (from.pz) { to.pz = from.pz; if (from.pzb) to.pzb = from.pzb; else delete to.pzb; } else { delete to.pz; delete to.pzb; }
}
function pdfSetZoom(z, at){
  const main = $('#main'); const keep = PDFV.cur; const el = PDFV.pages[keep - 1];
  // the point that stays in place: the mouse (zoom with the wheel), or the top of the current page
  // (sideways: a right-to-left window counts scrollLeft from its right edge, 0 down to minus the overflow)
  const rtl = getComputedStyle(main).direction === 'rtl', x0 = () => main.scrollLeft + (rtl ? main.scrollWidth - main.clientWidth : 0);
  let ax, ay, fx, fy;
  if (at && el) { const r = main.getBoundingClientRect(); ax = at.x - r.left; ay = at.y - r.top; fx = (x0() + ax) / Math.max(1, main.scrollWidth); fy = (main.scrollTop + ay) / Math.max(1, main.scrollHeight); }
  const rel = el ? (main.scrollTop + pdfBarH() - pdfTop(el)) / Math.max(1, el.offsetHeight) : 0;
  pdfZPut(z); save();
  PDFV.scale = pdfScaleOf(z); pdfLayout(); pdfDrawZoom();
  if (at) { main.scrollTop = fy * main.scrollHeight - ay; main.scrollLeft = fx * main.scrollWidth - ax - (x0() - main.scrollLeft); }
  else { const el2 = PDFV.pages[keep - 1]; if (el2) main.scrollTop = Math.max(0, pdfTop(el2) + rel * el2.offsetHeight - pdfBarH()); }
  // the bar and our scroll bar keep their place in this very frame (the scroll event comes only in the next one,
  // and a frame with the bar shifted is seen: the owner's report, Dec 2026)
  pdfHsSync();
  clearTimeout(pdfSetZoom._t);
  pdfSetZoom._t = setTimeout(() => { if (PDFV.nat) pdfPump(); else for (const n of PDFV.vis) pdfRenderPage(n); }, PDFV.nat ? 40 : 90);
}
function pdfZoomStep(dir, at){
  const p = pdfPct(); let nx = dir > 0 ? PDF_ZOOMS.find(z => z > p + 0.5) : [...PDF_ZOOMS].reverse().find(z => z < p - 0.5);
  if (nx == null) nx = dir > 0 ? PDF_ZOOMS[PDF_ZOOMS.length - 1] : PDF_ZOOMS[0];
  pdfSetZoom(nx, at);
}
/** the size box shows the size now (also of fit width / whole page), unless the user is typing in it; the three size buttons show which is chosen */
function pdfDrawZoom(force){
  const zin = $('#pZoom'); if (!zin) return;
  const z = String(pdfZ());
  if (force || document.activeElement !== zin) zin.value = pdfPct();
  for (const k of ['fit', 'page', 'actual']) { const b = $('#pZ-' + k); if (b) { b.classList.toggle('on', z === k); b.setAttribute('aria-pressed', z === k); } }
}
/* ---------- turning the document (kept for each document) ---------- */
function pdfRotate(d){
  const f = LIB.files[ST.bookId]; if (!f) return;
  PDFV.rot = (PDFV.rot + d + 360) % 360;
  S.pdfRot = S.pdfRot || {}; if (PDFV.rot) S.pdfRot[f.path] = PDFV.rot; else delete S.pdfRot[f.path];
  const keys = Object.keys(S.pdfRot); if (keys.length > 300) delete S.pdfRot[keys[0]];
  save();
  const keep = PDFV.cur; for (const n of [...PDFV.rendered.keys()]) pdfUnrender(n);
  PDFV.token++; $$('.pdfth canvas').forEach(c => { pdfFree(c); c.remove(); }); for (const c of PDFV.small.values()) pdfFree(c); PDFV.thumbs.clear(); PDFV.small.clear(); PDFV.smallBusy.clear();
  PDFV.scale = pdfScaleOf(pdfZ()); pdfLayout(); pdfThumbSizes(); pdfDrawZoom(); pdfGoPage(keep); pdfObserve(); pdfThumbObserve();
}
/** change the page display: { two, cover, rtl, gaps } (any of them); the page in front stays in front */
function pdfSetLayout(ch){
  const o = pdfLay(), was = { two: o.two, cover: o.cover }; Object.assign(o, ch);
  Object.assign(pdfOpt(), ch);   // what a new tab begins with
  pdfDrawTools(); // the button first
  const keep = PDFV.cur;
  // the pages move to other rows only when two pages or the cover changed; the order and the gaps are only styles
  // (the observer keeps watching the same pages wherever they stand, so it is not made anew)
  if (was.two !== o.two || was.cover !== o.cover) pdfArrange();
  else { const v = $('#pdfv'); if (v) { v.classList.toggle('nogap', o.two && !o.gaps); $$('.pdfrow', v).forEach(r => r.style.direction = o.rtl ? 'rtl' : 'ltr'); } }
  const sc = pdfScaleOf(pdfZ());
  if (sc !== PDFV.scale) { PDFV.scale = sc; pdfLayout(); pdfDrawZoom(); }
  pdfGoPage(keep);
  if (PDFV.nat) pdfPump(); else for (const n of PDFV.vis) pdfRenderPage(n);
  clearTimeout(pdfSetLayout._t); pdfSetLayout._t = setTimeout(save, 400); // many clicks, one write
}
/** the bar's page display buttons: one page or two (the owner's design: ONE button), and only while two pages are
    shown — sliding in beside it — the three that mean something only then: the cover alone, left to right, gaps */
const PDF_LAY = [
  ['two', 'pgtwo', 'שני עמודים זה ליד זה (לחיצה נוספת: עמוד אחד)', o => o.two, o => ({ two: !o.two })],
  ['cover', 'pgcover', 'עמוד השער לבדו (הזוגות מתחילים מהעמוד השני)', o => o.cover, o => ({ cover: !o.cover })],
  ['ltr', 'pgltr', 'משמאל לימין: העמוד הראשון משמאל (ספר לועזי). בלי זה: מימין לשמאל, כבספר עברי', o => !o.rtl, o => ({ rtl: !o.rtl })],
  ['gaps', 'pggap', 'רווח בין העמודים', o => o.gaps, o => ({ gaps: !o.gaps })],
];
function pdfSetTool(t){ pdfOpt().tool = t; save(); const v = $('#pdfv'); if (v) { v.classList.remove('tool-select', 'tool-hand', 'tool-snap'); v.classList.add('tool-' + t); } pdfDrawTools(); }
function pdfSetColors(c){ pdfOpt().colors = c; save(); const v = $('#pdfv'); if (v) { v.classList.remove('pc-auto', 'pc-normal', 'pc-dark', 'pc-sepia'); v.classList.add('pc-' + c); } }
function pdfDrawTools(){
  const o = pdfOpt(), l = pdfLay();
  for (const t of ['select', 'hand', 'snap']) { const b = $('#pTool-' + t); if (b) b.classList.toggle('on', o.tool === t); }
  for (const [id, , , on] of PDF_LAY) { const b = $('#pLay-' + id); if (b) { b.classList.toggle('on', on(l)); b.setAttribute('aria-pressed', on(l)); } }
  // the other three are shown only with two pages (and out of the keyboard's reach while hidden)
  const lay = $('#bar.pdfbar .pdflay'); if (lay) { lay.classList.toggle('open', l.two); const more = $('.pdflaymore', lay); if (more) more.inert = !l.two; }
  const sb = $('#pSide'); if (sb) sb.classList.toggle('on', !!o.side);
}
function pdfFullScreen(){
  const m = $('#main');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (m.requestFullscreen) m.requestFullscreen().catch(() => toast('מסך מלא אינו זמין כאן'));
}

/* ---------- the side panel: pages as small pictures, and the document's own table of contents ---------- */
function pdfSideOpen(which, now){
  const o = pdfOpt(), side = $('.pdfside'), v = $('#pdfv');
  const calm = now || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const closing = which === o.side;
  const z = pdfZ(), fit = z === 'fit' || z === 'page';
  pdfSideStop(); // a slide still under way ends at once: every click is answered in its own moment
  // The new place of everything is set at once, in this very click; then the panel and the pages SLIDE from where
  // they stood to it, as moves the compositor draws by itself (transforms), so the slide runs whole and smooth
  // even while the page is busy laying out a long book and drawing the small pictures.
  const el = PDFV.pages[PDFV.cur - 1], before = !calm && el && v ? el.getBoundingClientRect() : null;
  let ghost = null, gr = null;
  if (closing && side && !side.hidden && before) { gr = side.getBoundingClientRect(); side.classList.add('out'); ghost = side; }
  o.side = closing ? null : which; save();
  if (!ghost) pdfSideDraw(true);
  pdfDrawTools();
  if (fit) pdfSetZoom(z); else pdfHsSync(); // the pages' row is wider or narrower now: the sideways scroll bar follows
  if (o.side) pdfThumbCur(true);
  if (!before || !side) return;
  // the panel sliding out stays on the screen where it stood, whatever the pages did meanwhile
  if (ghost) { const w = side.parentNode.getBoundingClientRect(); Object.assign(side.style, { top: gr.top - w.top + 'px', right: w.right - gr.right + 'px' }); }
  const after = el.getBoundingClientRect(), vr = v.getBoundingClientRect();
  const opt = { duration: closing ? 200 : 220, easing: closing ? 'cubic-bezier(.4,0,.6,1)' : 'cubic-bezier(.2,.8,.2,1)' };
  const anims = [], sw = side.offsetWidth + 12;
  const k = before.width / Math.max(1, after.width), dx = before.right - after.right, dy = before.top - after.top;
  if (Math.abs(dx) > .5 || Math.abs(dy) > .5 || Math.abs(k - 1) > .002) {
    v.style.transformOrigin = `${after.right - vr.left}px ${after.top - vr.top}px`; // the current page's corner
    anims.push(v.animate([{ transform: `translate(${dx}px,${dy}px) scale(${k})` }, { transform: 'none' }], opt));
  }
  anims.push(side.animate(closing ? [{ transform: 'none' }, { transform: `translateX(${sw}px)` }] : [{ transform: `translateX(${sw}px)` }, { transform: 'none' }], { ...opt, fill: closing ? 'forwards' : 'none' }));
  const run = PDFV.sideRun = { anims, ghost };
  Promise.all(anims.map(a => a.finished)).then(() => { if (PDFV.sideRun === run) pdfSideStop(); }, () => {});
}
/** the side panel's slide, if one is under way, finished at once */
function pdfSideStop(){
  const run = PDFV.sideRun; if (!run) return; PDFV.sideRun = null;
  for (const a of run.anims) a.cancel();
  const v = $('#pdfv'); if (v) v.style.transformOrigin = '';
  if (run.ghost) { run.ghost.classList.remove('out'); run.ghost.style.right = ''; pdfSideHeight(); if (!pdfOpt().side) pdfSideDraw(); }
  pdfHsSync();
}
function pdfSideDraw(later){
  const side = $('.pdfside'); if (!side) return;
  const o = pdfOpt();
  side.hidden = !o.side;
  if (PDFV.thumbIO) { PDFV.thumbIO.disconnect(); PDFV.thumbIO = null; }
  if (!o.side) return;
  pdfSideHeight();
  side.innerHTML = `<div class="pdfsidetabs"><button class="${o.side === 'thumbs' ? 'on' : ''}" data-side="thumbs">עמודים</button><button class="${o.side === 'outline' ? 'on' : ''}" data-side="outline">תוכן עניינים</button></div><div class="pdfsidebody"></div>`;
  $$('[data-side]', side).forEach(b => b.onclick = () => { pdfOpt().side = b.dataset.side; save(); pdfSideDraw(); });
  const body = $('.pdfsidebody', side);
  if (o.side === 'thumbs') {
    // the list is made anew every time the panel (or this tab of it) opens, so its pictures are drawn anew too
    // (remembering them as drawn left the list empty the second time it was opened)
    PDFV.thumbs.clear(); PDFV.thumbWant.clear();
    body.innerHTML = PDFV.pages.map((_, k) => `<button class="pdfth" data-n="${k + 1}" title="עמוד ${k + 1}"><span class="pdfthbox"></span><small>${k + 1}</small></button>`).join('');
    pdfThumbSizes();
    $$('.pdfth', body).forEach(b => b.onclick = () => pdfGoPage(+b.dataset.n));
    pdfThumbObserve(); if (!later) pdfThumbCur(true);
    // the pictures of the pages around the current one are put in at once, from what is kept, so the panel slides in
    // full (the observer's first answer comes only a frame later)
    if (PDFV.nat) for (let n = Math.max(1, PDFV.cur - 3); n <= Math.min(PDFV.n, PDFV.cur + 5); n++) { const t = body.children[n - 1]; if (t) pdfThumbRender(n, t); } // (pdfSideOpen does it once the pages have their place: one layout, not two)
  } else pdfOutlineDraw(body);
}
function pdfSideHeight(){ const side = $('.pdfside'); if (!side) return; const main = $('#main'); side.style.top = pdfBarH() + 'px'; side.style.height = Math.max(200, main.clientHeight - pdfBarAll()) + 'px'; }
const PDF_TW = 120;
function pdfThumbSizes(){ $$('.pdfth .pdfthbox').forEach((b, k) => { const s = pdfSz(k); b.style.width = PDF_TW + 'px'; b.style.height = Math.round(PDF_TW * s.h / s.w) + 'px'; }); }
function pdfThumbObserve(){
  const body = $('.pdfsidebody'); if (!body || pdfOpt().side !== 'thumbs') return;
  if (PDFV.thumbIO) PDFV.thumbIO.disconnect();
  const tok = PDFV.token;
  PDFV.thumbIO = new IntersectionObserver(ents => { for (const en of ents) { if (tok !== PDFV.token) return; const n = +en.target.dataset.n;
    if (en.isIntersecting) pdfThumbRender(n, en.target);
    else { const c = en.target.querySelector('.pdfthbox canvas'); if (c) { pdfFree(c); c.remove(); PDFV.thumbs.delete(n); } PDFV.thumbWant.delete(n); } } },
    { root: body, rootMargin: '400px 0px' }); // a picture far from the panel's view is given back; it comes back from the small pictures at once
  $$('.pdfth', body).forEach(t => PDFV.thumbIO.observe(t));
}
async function pdfThumbRender(n, el){
  if (PDFV.nat) { if (PDFV.small.has(n)) { pdfSmallUse(n); return; } if (pdfTinyHas(n)) { pdfTinyShow(n); return; } if (!PDFV.thumbs.has(n)) { PDFV.thumbWant.set(n, el); pdfPump(); } return; }
  if (PDFV.thumbs.has(n) || !PDFV.doc) return;
  PDFV.thumbs.set(n, true); const tok = PDFV.token;
  try {
    const page = await PDFV.doc.getPage(n); if (tok !== PDFV.token) return;
    const v1 = page.getViewport({ scale: 1, rotation: pdfRotOf(page) });
    const k = Math.min(2, window.devicePixelRatio || 1), sc = PDF_TW / v1.width;
    const vp = page.getViewport({ scale: sc, rotation: pdfRotOf(page) });
    const cv = document.createElement('canvas'); cv.width = Math.floor(vp.width * k); cv.height = Math.floor(vp.height * k);
    await page.render({ canvas: null, canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp, transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null }).promise;
    if (tok !== PDFV.token) return;
    const box = $('.pdfthbox', el); if (box) { box.replaceChildren(cv); box.style.height = Math.round(vp.height) + 'px'; }
    if (!PDFV.rendered.has(n)) try { page.cleanup(); } catch(e) {} // only its small picture was wanted (a page being drawn large keeps what it has)
  } catch(e) { PDFV.thumbs.delete(n); }
}
function pdfThumbCur(scroll){
  const body = $('.pdfsidebody'); if (!body || pdfOpt().side !== 'thumbs') return;
  $$('.pdfth.on', body).forEach(b => b.classList.remove('on'));
  const t = $(`.pdfth[data-n="${PDFV.cur}"]`, body); if (!t) return; t.classList.add('on');
  const r = t.getBoundingClientRect(), br = body.getBoundingClientRect();
  if (scroll || r.top < br.top || r.bottom > br.bottom) body.scrollTop += r.top - br.top - body.clientHeight / 3;
}
async function pdfOutlineDraw(body){
  body.innerHTML = '<div class="muted pdfsidenote">טוען…</div>';
  let ol = PDFV.outline;
  try {
    if (!ol && PDFV.nat) { const conv = l => (l || []).map(o => ({ title: o.t, dest: o.p != null ? [o.p] : null, url: o.u, items: conv(o.k) })); ol = PDFV.outline = conv(await DESK.call('pdf_outline', { path: PDFV.nat.path })); }
    if (!ol) ol = PDFV.outline = (await PDFV.doc.getOutline()) || [];
  } catch(e) { ol = []; }
  if (!ol.length) { body.innerHTML = '<div class="muted pdfsidenote">למסמך הזה אין תוכן עניינים משלו. אפשר לעבור לעמוד בתמונות העמודים.</div>'; return; }
  const items = [];
  const draw = (list, depth) => list.map(it => { const i = items.push(it) - 1; return `<div class="pdfol" style="padding-inline-start:${depth * 14}px"><button data-ol="${i}" title="${esc(it.title || '')}">${esc(it.title || '')}</button></div>` + (it.items && it.items.length ? draw(it.items, depth + 1) : ''); }).join('');
  body.innerHTML = draw(ol, 0);
  $$('[data-ol]', body).forEach(b => b.onclick = () => { const it = items[+b.dataset.ol]; if (it.dest) pdfGoDest(it.dest); else if (it.url) pdfOpenUrl(it.url); });
}

/* ---------- the tools: select text, the hand (drag the page), and a picture of an area (copied) ---------- */
function pdfPointerTools(c){
  c.addEventListener('click', e => { if (c._moved) { c._moved = false; e.preventDefault(); e.stopPropagation(); } }, true);
  c.addEventListener('pointerdown', e => {
    const tool = pdfOpt().tool; if (e.button !== 0) return;
    const main = $('#main');
    if (tool === 'hand') {
      // the hand drags from anywhere, also from a link; a link is still followed by a click that did not move
      e.preventDefault(); const x0 = e.clientX, y0 = e.clientY, sx = main.scrollLeft, sy = main.scrollTop;
      c.classList.add('dragging'); c._moved = false;
      const mv = ev => { if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 4) c._moved = true; main.scrollLeft = sx - (ev.clientX - x0); main.scrollTop = sy - (ev.clientY - y0); };
      const up = () => { c.classList.remove('dragging'); document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
      return;
    } else if (tool === 'snap') {
      if (e.target.closest('.pdflink')) return;
      const pg = e.target.closest('.pdfp'); if (!pg) return;
      e.preventDefault(); const pr = pg.getBoundingClientRect(); const x0 = e.clientX - pr.left, y0 = e.clientY - pr.top;
      const box = document.createElement('div'); box.className = 'pdfsnap'; pg.appendChild(box);
      c.setPointerCapture(e.pointerId);
      const at = ev => { const x = Math.max(0, Math.min(pr.width, ev.clientX - pr.left)), y = Math.max(0, Math.min(pr.height, ev.clientY - pr.top)); return { l: Math.min(x, x0), t: Math.min(y, y0), w: Math.abs(x - x0), h: Math.abs(y - y0) }; };
      const mv = ev => { const r = at(ev); Object.assign(box.style, { left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px' }); };
      const up = ev => { c.removeEventListener('pointermove', mv); c.removeEventListener('pointerup', up); const r = at(ev); box.remove(); if (r.w > 6 && r.h > 6) pdfSnap(pg, r); };
      c.addEventListener('pointermove', mv); c.addEventListener('pointerup', up);
    }
  });
}
async function pdfSnap(pg, r){
  // a picture's words cannot be counted
  if (limitOn(LIB.files[ST.bookId])) { toast('בספר הזה אפשר להעתיק טקסט, ולא תמונה של העמוד', 4000); return; }
  const cv = $('canvas', pg); if (!cv) { toast('העמוד עוד לא צויר'); return; }
  const k = cv.width / pg.clientWidth;
  const out = document.createElement('canvas'); out.width = Math.round(r.w * k); out.height = Math.round(r.h * k);
  out.getContext('2d').drawImage(cv, r.l * k, r.t * k, r.w * k, r.h * k, 0, 0, out.width, out.height);
  try {
    const blob = await new Promise(res => out.toBlob(res, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('צילום האזור הועתק. אפשר להדביק אותו בוורד או בכל מקום אחר.', 4000);
  } catch(e) { toast('לא ניתן היה להעתיק את התמונה: ' + (e.message || e), 6000); }
}

/* ---------- the document's details ---------- */
/** @param {Reader.Book} f */
async function pdfProps(f){
  let m = {}; try { m = PDFV.nat ? { info: await DESK.call('pdf_meta', { path: PDFV.nat.path }) } : await PDFV.doc.getMetadata(); } catch(e) {}
  const info = m.info || {}; if (info.version) info.PDFFormatVersion = info.version; const file = await f.getFile().catch(() => null);
  const date = s => { const x = String(s || '').match(/^D:(\d{4})(\d{2})?(\d{2})?/); return x ? [x[3], x[2], x[1]].filter(Boolean).join('/') : ''; };
  const s0 = pdfSz(0);
  const rows = [['כותרת', info.Title], ['מחבר', info.Author], ['נושא', info.Subject], ['נוצר בתוכנה', info.Creator], ['הופק בעזרת', info.Producer], ['תאריך יצירה', date(info.CreationDate)], ['תאריך שינוי', date(info.ModDate)],
    ['מספר עמודים', PDFV.pages.length.toLocaleString()], ['גודל העמוד', `${(s0.w / 72 * 2.54).toFixed(1)} × ${(s0.h / 72 * 2.54).toFixed(1)} ס"מ`], ['גרסת PDF', info.PDFFormatVersion], ['גודל הקובץ', file ? (file.size / 1048576).toFixed(1) + ' מ"ב' : '']]
    .filter(([, v]) => v);
  openPanel('מאפייני המסמך', `<table class="pdfprops">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(String(v))}</td></tr>`).join('')}</table>`);
}
/* ---------- the row under the tabs: the star and the book's menu ⋯ (print, the computer's PDF program, the folder) ---------- */
/** @param {Reader.Book} f */
function pdfNavTools(f){
  const tools = $('#nvTools'); if (!tools || !$('#pdfv') || !f) return;
  tools.innerHTML = ''; // (what a text view of the book left there does not belong to its pages)
  const star = document.createElement('button'); star.className = 'nvb'; star.id = 'nvStar'; star.innerHTML = ICON('star'); star.onclick = () => favToggle(NAV.f || f);
  // the book as text (its OCR layer), where the text view has "הספר ב־PDF": one place, the button turning over (the owner's design)
  const tx = document.createElement('button'); tx.className = 'bt'; tx.id = 'pText'; tx.title = 'הספר כטקסט: הטקסט שבשכבת החיפוש של המסמך (OCR)'; tx.textContent = 'טקסט ה־OCR';
  tx.onclick = async () => {
    toast('טוען את הטקסט…'); let b; try { b = await loadBook(f.id); } catch(e) { toast('לא ניתן לקרוא את הטקסט'); return; }
    let u = 0; b.units.forEach((x, k) => { const v = /^\d+$/.test(String(x.val)) ? +x.val : pdfPageOfUnitTitle(x); if (v && v <= PDFV.cur) u = k; });
    go({ p: f.path, u, m: 'plain', ocr: 1 });
  };
  const more = document.createElement('button'); more.className = 'bt'; more.id = 'pMore'; more.title = 'עוד פעולות'; more.textContent = '⋯';
  more.onclick = e => { e.stopPropagation(); pdfMoreMenu(more, f); };
  tools.append(star, tx, more);
  navStar();
}
function pdfMoreMenu(btn, f){
  const old = $('#pdfMenu'); if (old) { old.remove(); if (old.dataset.of === 'more') return; }
  const it = (id, label, key) => `<button data-pm="${id}">${ICON('check') || ''}<span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}</button>`;
  // the same as the book's menu in the text view (the owner's design): what is on the bars is not here, and the ways
  // out of the book are ONE item, ייצוא, whose arrow opens ייצוא PDF / הדפסה / ייצוא לטקסט (83-book-menu.js)
  pdfMenuAt(btn, 'more', it('find', 'חיפוש בספר', 'Ctrl+F')
    + `<button class="bmexp" id="pExp">${ICON('check') || ''}<span>ייצוא</span><i class="bmarr">‹</i></button>` + it('link', 'העתקת קישור לספר') + it('about', 'אודות הספר'), k => {
    if (k === 'find') pdfFindOpen();
    else if (k === 'link') linkCopyBook(f);
    else if (k === 'about') bookAboutOpen(f);
  });
  const ex = $('#pExp'); if (ex) bmSubOn(ex, () => bookExportItems(f, 'pdf'), () => { const m = $('#pdfMenu'); if (m) m.remove(); });
}
/** a small menu under (or above) a button, closed by a click elsewhere */
function pdfMenuAt(btn, of, html, pick){
  const m = document.createElement('div'); m.id = 'pdfMenu'; m.className = 'pdfmenu'; m.dataset.of = of; m.innerHTML = html;
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  if (r.top > innerHeight / 2) { m.style.bottom = innerHeight - r.top + 4 + 'px'; m.style.maxHeight = Math.max(200, r.top - 14) + 'px'; }
  else { m.style.top = r.bottom + 4 + 'px'; m.style.maxHeight = Math.max(200, innerHeight - r.bottom - 14) + 'px'; }
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  const close = () => { m.remove(); document.removeEventListener('pointerdown', out, true); };
  const out = e => { if (!m.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(); };
  document.addEventListener('pointerdown', out, true);
  $$('[data-pm]', m).forEach(b => b.onclick = () => { close(); pick(b.dataset.pm); });
}

/* (printing: 37-pdf-print.js) */
/* ---------- the menu "תצוגה": every way of showing the document, in one place ---------- */
function pdfViewMenu(btn){
  const old = $('#pdfMenu'); if (old) { old.remove(); if (old.dataset.of !== 'more') return; }
  const o = pdfOpt(), l = pdfLay(); const z = String(pdfZ());
  const it = (id, label, on, key) => `<button data-pm="${id}" class="${on ? 'on' : ''}">${ICON('check') || ''}<span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}</button>`;
  const m = document.createElement('div'); m.id = 'pdfMenu'; m.className = 'pdfmenu';
  // what the bar shows is not repeated here (the owner's rule); what a narrow bar folded away (pdfBarFit) is
  const bar = $('#bar.pdfbar'), fold = c => !!bar && bar.classList.contains(c);
  m.innerHTML = (fold('fit1') ? `<h5>תצוגת העמודים</h5>${it('l:two', 'שני עמודים זה ליד זה', l.two)}${l.two ? it('l:cover', 'עמוד השער לבדו', l.cover) + it('l:ltr', 'משמאל לימין (ספר לועזי)', !l.rtl) + it('l:gaps', 'רווח בין העמודים', l.gaps) : ''}` : '')
    + (fold('fit5') ? `<h5>גודל</h5>${it('z:fit', 'התאמה לרוחב', z === 'fit', 'Ctrl+2')}${it('z:page', 'עמוד שלם', z === 'page', 'Ctrl+0')}${it('z:actual', 'גודל אמיתי', z === 'actual', 'Ctrl+1')}` : '')
    + `<h5>סיבוב</h5>${it('r:90', 'סיבוב ימינה', false, 'Ctrl+Shift+ +')}${it('r:-90', 'סיבוב שמאלה', false, 'Ctrl+Shift+ −')}
    <h5>צבעי העמוד</h5>${it('c:auto', 'לפי ערכת הצבעים של התוכנה', o.colors === 'auto')}${it('c:normal', 'כמו במסמך', o.colors === 'normal')}${it('c:dark', 'כהים (לילה)', o.colors === 'dark')}${it('c:sepia', 'נייר חם', o.colors === 'sepia')}
    <h5>כלים</h5>${it('t:select', 'בחירת טקסט', o.tool === 'select')}${it('t:hand', 'יד (גרירת העמוד)', o.tool === 'hand')}${it('t:snap', 'צילום אזור (מועתק כתמונה)', o.tool === 'snap')}
    <hr>${it('full', 'מסך מלא', !!document.fullscreenElement, keysHint('present'))}${it('props', 'מאפייני המסמך')}`;
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  // opens toward the page: under the button, or above it when the bar is at the bottom (right-aligned to it, as a Hebrew menu)
  if (r.top > innerHeight / 2) { m.style.bottom = innerHeight - r.top + 4 + 'px'; m.style.maxHeight = Math.max(200, r.top - 14) + 'px'; }
  else { m.style.top = r.bottom + 4 + 'px'; m.style.maxHeight = Math.max(200, innerHeight - r.bottom - 14) + 'px'; }
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
  const close = () => { m.remove(); document.removeEventListener('pointerdown', out, true); };
  const out = e => { if (!m.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(); };
  document.addEventListener('pointerdown', out, true);
  $$('[data-pm]', m).forEach(b => b.onclick = () => {
    const [k, v] = b.dataset.pm.split(':'); close();
    if (k === 'l') { const L = PDF_LAY.find(x => x[0] === v); if (L) pdfSetLayout(L[4](pdfLay())); }
    else if (k === 'z') pdfSetZoom(v);
    else if (k === 'r') pdfRotate(+v);
    else if (k === 'c') pdfSetColors(v);
    else if (k === 't') pdfSetTool(v);
    else if (k === 's') pdfSideOpen(v);
    else if (k === 'full') pdfFullScreen();
    else if (k === 'props') pdfProps(LIB.files[ST.bookId]);
  });
}
/** @param {Reader.Book} f */
function pdfHistory(f){
  if (!f) return;
  const params = { p: f.path, m: 'pdf', pg: PDFV.cur };
  S.history = (S.history || []).filter(h => h.params.p !== f.path);
  S.history.unshift({ title: f.title, label: 'עמוד ' + heb(PDFV.cur), params, t: Date.now() });
  S.history = S.history.slice(0, histMax());
}
/** @param {Reader.Book} f */
async function renderPdfView(f, token){
  // the user may have left for another tab (a home page, a tool) while the document opened: that does not always
  // change the loading token, so the book itself is checked too
  const gone = () => token !== ST.loadingToken || ST.mode !== 'pdf' || LIB.files[ST.bookId] !== f;
  const view = $('#view');
  view.innerHTML = `<div id="content"><div class="loading">פותח את ${esc(f.title)}…</div></div>`;
  let pg = ST.pg || 1;
  if (ST.line != null) { try { pg = (await pdfPageFromLine(f, ST.line)) || pg; } catch(e) {} }
  try { await pdfOpenDoc(f); }
  catch(e) {
    if (gone()) return;
    view.innerHTML = `<div id="content"><div class="notice">לא ניתן להציג את מסמך ה־PDF: ${esc(e.message || e)}<br><button class="pbtn" id="pTextOnly">הצגת הטקסט שלו</button></div></div>`;
    $('#pTextOnly').onclick = () => go({ p: f.path, m: 'plain', ocr: 1 });
    return;
  }
  if (gone()) return;
  pdfTeardown(); const tok = PDFV.token;
  const n = PDFV.n; pg = Math.max(1, Math.min(n, pg));
  if (PDFV.nat) { // the engine knows every page's size at once: the whole book is laid out right from the start
    const z = PDFV.nat.sizes; PDFV.sizes = Array.from({ length: n }, (_, k) => ({ w: z[2 * k] || 595, h: z[2 * k + 1] || 842 }));
  } else {
    const doc = PDFV.doc;
    let p0; try { p0 = await doc.getPage(pg); } catch(e) { p0 = await doc.getPage(1); }
    if (gone() || tok !== PDFV.token) return;
    const v0 = p0.getViewport({ scale: 1 });
    PDFV.sizes = Array.from({ length: n }, () => ({ w: v0.width, h: v0.height }));
  }
  PDFV.rot = (S.pdfRot && S.pdfRot[f.path]) || 0;
  PDFV.cur = pg; ST.pg = pg;
  PDFV.hlRe = ST.hl && ST.hl.text && (!ST.hl.path || ST.hl.path === f.path) ? makeSearchRe(ST.hl.text, Object.assign({ ignoreMarks: true }, ST.hl.opts || {})) : null;
  PDFV.hlOpts = ST.hl ? Object.assign({ ignoreMarks: true }, ST.hl.opts || {}) : null;
  PDFV.wantHit = PDFV.hlRe ? pg : null;
  const o = pdfLay();
  // the bar: moving between pages, the search in the document, size, and the view's tools; the rest in the menu תצוגה
  const bar = document.createElement('div'); bar.id = 'bar'; bar.className = 'pdfbar';
  const b = (id, ic, title, txt) => `<button class="bt pib" id="${id}" title="${title}">${ICON(ic)}${txt ? `<span>${txt}</span>` : ''}</button>`;
  bar.innerHTML = `<span class="pdfgrp">${b('pSide', 'sidebar', 'תמונות העמודים ותוכן העניינים')}</span>
    <span class="pdfgrp pdflay${o.two ? ' open' : ''}" role="group" aria-label="תצוגת העמודים">${b('pLay-two', PDF_LAY[0][1], PDF_LAY[0][2])}<span class="pdflaymore"${o.two ? '' : ' inert'}>${PDF_LAY.slice(1).map(([id, ic, t]) => b('pLay-' + id, ic, t)).join('')}</span></span>
    <span class="grow"></span>
    <span class="pdfgrp pdfnav">${b('pFirst', 'pfirst', 'העמוד הראשון (Home)')}${b('pPrev', 'prev', 'העמוד הקודם (→)')}<span class="pdfpg" dir="ltr"><input id="pdfPg" type="number" min="1" max="${n}" value="${pg}" title="מעבר לעמוד"><span class="pdfpgn">/ ${n.toLocaleString()}</span></span>${b('pNext', 'next', 'העמוד הבא (←)')}${b('pLast', 'plast', 'העמוד האחרון (End)')}</span>
    <span class="grow"></span>
    <span class="pdfgrp pdfzoom">${b('pZo', 'minus', 'הקטנה (Ctrl+−)')}<span class="pdfzin" dir="ltr" title="גודל התצוגה באחוזים: הקלדה ו־Enter"><input id="pZoom" inputmode="numeric" autocomplete="off" spellcheck="false"><span>%</span></span>${b('pZi', 'plus', 'הגדלה (Ctrl++)')}<span class="pdfzm"><button class="bt pib" id="pZ-actual" title="גודל אמיתי: כגודל הדף המודפס (Ctrl+1)">100%</button>${b('pZ-fit', 'zfitw', 'התאמה לרוחב (Ctrl+2)')}${b('pZ-page', 'zfitp', 'עמוד שלם בגובה החלון (Ctrl+0)')}</span></span>
    <span class="grow"></span>
    <span class="pdfgrp pdftools">${b('pTool-select', 'ibeam', 'בחירת טקסט')}${b('pTool-hand', 'hand', 'יד: גרירת העמוד')}</span>
    <button class="bt" id="pViewMenu" title="עוד אפשרויות: סיבוב, צבעי העמוד, כלים, מסך מלא, מאפייני המסמך">⋯</button>
    <span class="pdffind" id="pFindBox" hidden><input id="pFind" type="search" placeholder="חיפוש במסמך" title="Enter: העמוד הבא שבו המילים. Esc: סגירה">${b('pFindUp', 'pup', 'הקודם (Shift+Enter)')}${b('pFindDn', 'pdown', 'הבא (Enter)')}<button id="pFindWh" class="pfwh" aria-pressed="${fbWhole()}" title="רק המילה כפי שנכתבה, ולא כחלק ממילה אחרת">מילה שלמה</button><small id="pFindN"></small>${b('pFindX', 'close', 'סגירה (Esc)')}</span>
    <button class="bt" id="bPrevBook" title="הספר הקודם בסדרה (Ctrl+→)" hidden></button><button class="bt" id="bNextBook" title="הספר הבא בסדרה (Ctrl+←)" hidden></button>`;
  view.innerHTML = ''; view.appendChild(bar);
  const c = document.createElement('div'); c.id = 'content'; c.className = 'pdfcontent';
  c.innerHTML = `<div class="pdfwrap"><aside class="pdfside" hidden></aside><div class="pdfv" id="pdfv"></div></div>`;
  view.appendChild(c);
  pdfBarPlace();
  const v = $('#pdfv', c);
  v.innerHTML = Array.from({ length: n }, (_, k) => `<div class="pdfp" data-n="${k + 1}"><span class="pdfnum">${k + 1}</span></div>`).join('');
  PDFV.pages = $$('.pdfp', v);
  pdfArrange();
  pdfZKeep();
  PDFV.scale = pdfScaleOf(pdfZ()); pdfLayout(); pdfDrawZoom(); pdfDrawTools();
  // wiring
  $('#pFirst').onclick = () => pdfGoPage(1); $('#pLast').onclick = () => pdfGoPage(n);
  $('#pPrev').onclick = () => pdfGoPage(pdfStepPage(-1));
  $('#pNext').onclick = () => pdfGoPage(pdfStepPage(1));
  for (const [id, , , , ch] of PDF_LAY) $('#pLay-' + id).onclick = () => pdfSetLayout(ch(pdfLay()));
  $('#pdfPg').onchange = e => pdfGoPage(+e.target.value);
  // a click in the box takes the whole number: typing replaces it at once
  $('#pdfPg').onfocus = e => e.target.select();
  $('#pdfPg').onpointerdown = e => { if (document.activeElement !== e.target) { e.preventDefault(); e.target.focus(); } };
  $('#pdfPg').onkeydown = e => { if (e.key === 'Enter') { pdfGoPage(+e.target.value); e.target.blur(); } };
  $('#pFind').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); pdfFindStep(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); pdfFindClose(); } };
  $('#pFindX').onclick = pdfFindClose;
  // only the whole word (the same choice as the find bar's, 94-find-bar.ts)
  $('#pFindWh').onclick = e => { S.findWhole = !fbWhole(); save(); e.currentTarget.setAttribute('aria-pressed', String(fbWhole())); const i = $('#pFind'); if (i.value.trim()) pdfFindRun(i.value); i.focus(); };
  $('#pFind').oninput = e => { if (!e.target.value) pdfFindRun(''); };
  $('#pFindUp').onclick = () => pdfFindStep(-1); $('#pFindDn').onclick = () => pdfFindStep(1);
  // this tab's own find comes back with it (94-find-bar.ts): the box open, its words in it
  const fq = fbTabFind(); if (fq != null) { $('#pFindBox').hidden = false; $('#pFind').value = fq; if (fq) pdfFindRun(fq, true); }
  $('#pZo').onclick = () => pdfZoomStep(-1); $('#pZi').onclick = () => pdfZoomStep(1);
  // the size box: typed in, like the page box (a click takes the whole number); Enter applies, Esc goes back
  const zin = $('#pZoom');
  const zset = () => { const v = parseFloat(String(zin.value).replace(',', '.')); if (v > 0) pdfSetZoom(Math.max(10, Math.min(1600, Math.round(v * 10) / 10))); else pdfDrawZoom(true); };
  zin.onfocus = () => zin.select();
  zin.onpointerdown = e => { if (document.activeElement !== zin) { e.preventDefault(); zin.focus(); } };
  zin.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); zset(); zin.blur(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pdfDrawZoom(true); zin.blur(); } };
  zin.onchange = zset;
  zin.onblur = () => pdfDrawZoom(true);
  for (const z of ['fit', 'page', 'actual']) $('#pZ-' + z).onclick = () => pdfSetZoom(z);
  for (const t of ['select', 'hand']) $('#pTool-' + t).onclick = () => pdfSetTool(t);
  $('#pSide').onclick = () => pdfSideOpen(pdfOpt().side || 'thumbs');
  $('#pViewMenu').onclick = e => pdfViewMenu(e.currentTarget);
  $('#bPrevBook').onclick = () => stepBook(-1); $('#bNextBook').onclick = () => stepBook(1);
  // Ctrl + the wheel, and the touchpad's pinch (which the browser sends as Ctrl + the wheel, many small steps): zoom
  // around the mouse. A notch of the wheel (100 or more at once, whatever the system's settings) is one gentle step
  // of about a tenth; a pinch's small steps follow the fingers. The steps of one frame are joined into one change.
  $('#main').addEventListener('wheel', PDFV.onWheel = e => {
    if (!$('#pdfv')) return;
    if (e.ctrlKey) {
      e.preventDefault();
      const d = Math.max(-12, Math.min(12, e.deltaY * (e.deltaMode ? 33 : 1)));
      PDFV.zAcc = (PDFV.zAcc || 1) * Math.exp(-d / 100); PDFV.zAt = { x: e.clientX, y: e.clientY };
      if (!PDFV.zRaf) PDFV.zRaf = requestAnimationFrame(() => {
        PDFV.zRaf = 0; const f2 = PDFV.zAcc; PDFV.zAcc = 1; if (!$('#pdfv')) return;
        const pct = Math.max(10, Math.min(1600, pdfPct0() * f2));
        pdfSetZoom(Math.round(pct * 10) / 10, PDFV.zAt);
      });
      return;
    }
    const m = $('#main'); if (!m.classList.contains('pdfxh') || m.scrollWidth <= m.clientWidth + 1) return;
    const k = e.deltaMode ? 40 : 1, dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k;
    if (dx) { m.scrollLeft += dx; pdfBarX(); if (e.shiftKey) e.preventDefault(); }
  }, { passive: false });
  pdfPointerTools(v);
  const main = $('#main');
  PDFV.onScroll = () => {
    if (PDFV.nat) { // the speed of the scrolling (pixels a millisecond, over the last 150 ms): the engine draws ahead of it
      const t = performance.now(), top = main.scrollTop, h = PDFV.sv && t - PDFV.sv.t < 200 ? PDFV.sv.h : [];
      while (h.length && t - h[0][0] > 150) h.shift();
      h.push([t, top]);
      PDFV.sv = { t, h, v: h.length > 1 && t > h[0][0] ? (top - h[0][1]) / (t - h[0][0]) : 0 };
    }
    const hs = $('#pdfHs'); if (hs && !hs.hidden && Math.abs(hs.scrollLeft - main.scrollLeft) > 1) hs.scrollLeft = main.scrollLeft;
    pdfBarX();
    if (!PDFV.raf) PDFV.raf = requestAnimationFrame(() => { PDFV.raf = 0; pdfTrackPage(); pdfKeepPos(); if (PDFV.nat && PDFV.q.run < (PDFN.workers || 1) + 1) pdfPump(); });
    // at a great size, when the scrolling rests the part now on the screen is drawn sharp
    if (PDFV.nat && pdfBig(PDFV.cur - 1)) { clearTimeout(PDFV._dt); PDFV._dt = setTimeout(pdfPump, 70); }
  };
  main.addEventListener('scroll', PDFV.onScroll, { passive: true });
  PDFV.onResize = () => { clearTimeout(PDFV._rz); PDFV._rz = setTimeout(() => { pdfSideHeight(); const z = pdfZ(); if (z === 'fit' || z === 'page') pdfSetZoom(z); }, 150); };
  window.addEventListener('resize', PDFV.onResize);
  main.onscroll = null;
  pdfSideDraw(); pdfNavTools(f);
  if (pdfOpt().side) { PDFV.scale = pdfScaleOf(pdfZ()); pdfLayout(); pdfDrawZoom(); }
  pdfGoPage(pg);
  // back in a tab (or the book opened again) at the page it was left at: the very place inside the page too
  const pos = PDFN.pos.get(f.path), el0 = PDFV.pages[pg - 1];
  if (pos && pos.pg === pg && el0 && !PDFV.wantHit) { main.scrollTop = Math.max(0, pdfTop(el0) + pos.y * el0.offsetHeight - pdfBarH()); main.scrollLeft = pos.x || 0; }
  pdfObserve();
  pdfRenderPage(pg); // the page the user came for is asked for at once, before the observer's first answer
  pdfHistory(f); S.lastPlace = place(); save(); syncTab();
}
// the engine's PDF library is loaded a little after the start, so the first document opens as fast as the next ones
setTimeout(() => (window.requestIdleCallback || setTimeout)(() => { pdfEngineOk(); }), 5000);
// the find box of the PDF bar gets the cursor (the action find of 80-shortcuts.js: Ctrl+F, or the key the user chose); false when no PDF is shown
function pdfFindFocus(){ const i = $('#pdfv') && $('#pFind'); if (!i) return false; pdfFindOpen(); return true; } // (the box shows over the bar only now)
// the keys of a PDF program, while a PDF is shown (the keys the user may choose, 80-shortcuts.js, come before them)
document.addEventListener('keydown', e => {
  if (ST.mode !== 'pdf' || !$('#pdfv') || document.body.classList.contains('set-open')) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName || '');
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (ctrl && e.code === 'KeyL') { stop(); pdfFullScreen(); return; }
  if (typing) return;
  if (ctrl && e.shiftKey && (e.code === 'Equal' || e.code === 'NumpadAdd')) { stop(); pdfRotate(90); return; }
  if (ctrl && e.shiftKey && (e.code === 'Minus' || e.code === 'NumpadSubtract')) { stop(); pdfRotate(-90); return; }
  if (ctrl && !e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0')) { stop(); pdfSetZoom('page'); return; }
  if (ctrl && !e.shiftKey && (e.code === 'Digit1' || e.code === 'Numpad1')) { stop(); pdfSetZoom('actual'); return; }
  if (ctrl && !e.shiftKey && (e.code === 'Digit2' || e.code === 'Numpad2')) { stop(); pdfSetZoom('fit'); return; }
  if (ctrl && !e.shiftKey && (e.code === 'Equal' || e.code === 'NumpadAdd')) { stop(); pdfZoomStep(1); return; }
  if (ctrl && !e.shiftKey && (e.code === 'Minus' || e.code === 'NumpadSubtract')) { stop(); pdfZoomStep(-1); return; }
  if (ctrl) return;
  if (k === 'Home') { stop(); pdfGoPage(1); return; }
  if (k === 'End') { stop(); pdfGoPage(PDFV.pages.length); return; }
}, true);
document.addEventListener('fullscreenchange', () => { if ($('#pdfv')) { pdfSideHeight(); const z = pdfZ(); if (z === 'fit' || z === 'page') setTimeout(() => pdfSetZoom(z), 60); } });

/* ---------- names are normalised once, not on every click ---------- */

