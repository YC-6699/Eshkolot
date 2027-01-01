/* =====================================================================
   The book's menu ⋯ (the owner's design, Dec 2026): what is done with the
   book itself. A new tab is in the tab's own right click, a bookmark in the
   right click on the text it marks (the owner's decision, Dec 29 2026).
   The ways out of the book are ONE item, "ייצוא", whose arrow opens
   ייצוא PDF (a PDF book: its very pages copied out, all or some, with its
   table of contents — never printed again), הדפסה, ייצוא לטקסט. The PDF
   viewer's own ⋯ (36-pdf-viewer.js, pdfMoreMenu) has the same "ייצוא".
   Buttons taken out of the menu stay hidden in it (shortcuts click them).
   ===================================================================== */
{ const st = document.createElement('style'); st.textContent = `
#barMore .gone5,#barMore .gone5+.sep5{display:none!important}
#barMore .bt.bmexp{display:flex;align-items:center;gap:8px}
#barMore .bt.bmexp span{flex:1}
.bmarr{font-size:15px;line-height:1;color:var(--muted)}
.bmexp.open5,.pdfmenu .bmexp.open5{background:var(--box,rgba(0,0,0,.06))!important}
#barMore.pdfbk #bOrig,#barMore.pdfbk #bReveal{display:none!important}
#bmSub{position:fixed;z-index:9100;min-width:200px;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.22);padding:6px;font-family:var(--ui);font-size:13px}
#bmSub button{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer;font:inherit;text-align:start}
#bmSub button:hover,#bmSub button:focus-visible{background:var(--hover,rgba(0,0,0,.06));outline:none}
#bmSub button svg{width:16px;height:16px;flex:none;color:var(--brand,#005873)}
#bmSub button span{flex:1}
#bmSub kbd{font:11px var(--ui);color:var(--muted);direction:ltr}
.exbk{display:flex;flex-direction:column;gap:12px;min-width:360px;max-width:460px;font-family:var(--ui)}
.exbk .exhead{line-height:1.5}
.exbk .exhead b{font-size:15px}
.exbk .exhead small{display:block;color:var(--muted)}
.exbk .excards{display:flex;flex-direction:column;gap:8px}
.exbk .excard{display:flex;align-items:center;gap:12px;width:100%;text-align:start;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:var(--ink);padding:10px 12px;cursor:pointer;font:inherit}
.exbk .excard:hover,.exbk .excard:focus-visible{border-color:var(--brand,#005873);background:var(--brandSoft,rgba(0,88,115,.07));outline:none}
.exbk .excard svg{width:22px;height:22px;flex:none;color:var(--brand,#005873)}
.exbk .excard div{flex:1;display:flex;flex-direction:column;gap:2px}
.exbk .excard b{font-weight:600}
.exbk .excard small{color:var(--muted);line-height:1.4}
.exbk .excard em{font-style:normal;font-size:11.5px;color:var(--muted);direction:ltr}
.exbk .exnote{color:var(--muted);font-size:12px;line-height:1.5}
.exbk #exStat:empty{display:none}
`; document.head.appendChild(st); }

const BM_HIDE = ['bPrevBook', 'bNextBook', 'bToc', 'bZo5', 'bZi5', 'bPrint'];
/** @param {Reader.Book} f */
function bmBarMenu(f){
  const more = $('#barMore'); if (!more || !f) return;
  for (const id of BM_HIDE) { const x = $('#' + id, more); if (x) x.classList.add('gone5'); }
  $$('[data-mode="par"]', more).forEach(x => x.classList.add('gone5'));
  // a PDF book: its file goes out by ייצוא PDF, so no "original file" / folder rows (the owner's design)
  more.classList.toggle('pdfbk', f.ext === 'pdf');
  // a separator that now stands first, last or after another one is not drawn
  const kids = Array.from(more.children), shown = x => !x.classList.contains('gone5');
  let prev = null;
  for (const x of kids) {
    if (!shown(x)) continue;
    if (x.classList.contains('sep5') && (!prev || prev.classList.contains('sep5'))) { x.classList.add('gone5'); continue; }
    prev = x;
  }
  if (prev && prev.classList.contains('sep5')) prev.classList.add('gone5');
  if (!$('#bExp5', more)) {
    const x = document.createElement('button'); x.className = 'bt bmexp'; x.id = 'bExp5'; x.title = 'ייצוא הספר: PDF, הדפסה, טקסט';
    x.innerHTML = '<span>ייצוא</span><i class="bmarr">‹</i>';
    more.appendChild(x);
    bmSubOn(x, () => bookExportItems(f, 'text'), () => more.classList.remove('open'));
  }
  // a link to the book, to send to a friend (87-book-links.ts)
  if (!$('#bLink5', more)) {
    const x = document.createElement('button'); x.className = 'bt'; x.id = 'bLink5'; x.title = 'קישור שפותח את הספר בתוכנה';
    x.innerHTML = '<span>העתקת קישור לספר</span>';
    x.onclick = () => { more.classList.remove('open'); linkCopyBook(ST.bookId != null ? LIB.files[ST.bookId] : f); };
    more.appendChild(x);
  }
  // אודות הספר (85-book-about.ts): of the book shown now, the edition chosen included
  if (!$('#bAbout5', more)) {
    const x = document.createElement('button'); x.className = 'bt'; x.id = 'bAbout5'; x.title = 'המחבר, הספר, המהדורה, המקור והרישיון';
    x.innerHTML = '<span>אודות הספר</span>';
    x.onclick = () => { more.classList.remove('open'); bookAboutOpen(ST.bookId != null ? LIB.files[ST.bookId] : f); };
    more.appendChild(x);
  }
}

/** the three ways out of a book, for the text view ('text') or the PDF viewer ('pdf')
    @param {Reader.Book} f */
function bookExportItems(f, where){
  const isPdf = f && f.ext === 'pdf';
  const out = [];
  if (isPdf) out.push({ id: 'pdf', icon: 'file', label: 'ייצוא PDF', run: () => pdfExport(f) });
  out.push({ id: 'print', icon: 'printer', label: 'הדפסה', key: 'Ctrl+P', run: () => {
    if (where === 'pdf' && $('#pdfv')) pdfPrint();
    else printHere();
  } });
  out.push({ id: 'text', icon: 'download', label: 'ייצוא לטקסט', run: () => openExportBook(f) });
  // a book its pack marked as one that may not be exported (`export_block`): printing only
  return bookNoExport(f) ? out.filter(x => x.id === 'print') : out;
}
/** an item with an arrow: its sub-menu opens beside it on hover or click, toward the side that has room */
function bmSubOn(item, items, closeAll){
  let tm = 0;
  const open = () => {
    clearTimeout(tm); if ($('#bmSub') && $('#bmSub').__of === item) return;
    bmSubClose();
    const m = document.createElement('div'); m.id = 'bmSub'; m.__of = item; m.setAttribute('role', 'menu');
    const list = items();
    m.innerHTML = list.map(x => `<button data-bx="${x.id}" role="menuitem">${ICON(x.icon) || ''}<span>${x.label}</span>${x.key ? `<kbd>${x.key}</kbd>` : ''}</button>`).join('');
    document.body.appendChild(m); item.classList.add('open5');
    const r = item.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
    // a Hebrew menu: to the left of the item when there is room, else to its right
    let x = r.left - w + 2; if (x < 8) x = Math.min(innerWidth - w - 8, r.right - 2);
    m.style.left = Math.max(8, x) + 'px';
    m.style.top = Math.max(8, Math.min(r.top - 6, innerHeight - h - 8)) + 'px';
    m.addEventListener('mouseenter', () => clearTimeout(tm));
    m.addEventListener('mouseleave', later);
    $$('[data-bx]', m).forEach(b => b.onclick = e => {
      e.stopPropagation(); const it = list.find(x => x.id === b.dataset.bx);
      bmSubClose(); if (closeAll) closeAll(); if (it) it.run();
    });
  };
  const later = () => { clearTimeout(tm); tm = setTimeout(() => { const m = $('#bmSub'); if (m && m.__of === item && !m.matches(':hover') && !item.matches(':hover')) bmSubClose(); }, 250); };
  item.addEventListener('mouseenter', () => { clearTimeout(tm); tm = setTimeout(open, 120); });
  item.addEventListener('mouseleave', later);
  item.addEventListener('click', e => { e.stopPropagation(); clearTimeout(tm); open(); });
  item.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'Enter') { e.preventDefault(); open(); const b = $('#bmSub button'); if (b) b.focus(); } });
}
function bmSubClose(){ const m = $('#bmSub'); if (m) { if (m.__of) m.__of.classList.remove('open5'); m.remove(); } }
document.addEventListener('pointerdown', e => { if ($('#bmSub') && !e.target.closest('#bmSub') && !e.target.closest('.bmexp')) bmSubClose(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#bmSub')) { bmSubClose(); } }, true);

/* ---------- ייצוא PDF: the book's own pages copied into a new file (all of it, a page, or a range), with its table of
   contents and details (the engine: pdf_export). Not printing to a PDF: the pages stay as they are, text and all ---------- */
/** @param {Reader.Book} f */
async function pdfExport(f){
  f = f || LIB.files[ST.bookId]; if (!f || f.ext !== 'pdf') return;
  let path = null;
  try { path = (await f.getFile()).path; } catch(e) {}
  if (!path) { toast('לא ניתן לייצא את הקובץ הזה'); return; }
  let N = 0, cur = 1;
  const live = $('#pdfv') && PDFV.path === f.path && PDFV.pages.length;
  if (live) { N = PDFV.pages.length; cur = PDFV.cur || 1; }
  else {
    try { N = (await DESK.call('pdf_open', { path })).pages || 0; } catch(e) {}
    const b = CACHE.get(ST.bookId), u = b && b.units && b.units[ST.unit];
    if (u) cur = (/^\d+$/.test(String(u.val)) ? +u.val : pdfPageOfUnitTitle(u)) || 1;
  }
  if (!N) { toast('לא ניתן לקרוא את המסמך'); return; }
  cur = Math.max(1, Math.min(N, cur));
  const body = openPanel('ייצוא PDF', `<div class="pdfprint exbk">
    <div class="exhead"><b>${esc(f.title || f.name)}</b><small>העמודים מועתקים כמות שהם, עם הטקסט שבהם, תוכן העניינים ופרטי המסמך. הספר עצמו אינו משתנה.</small></div>
    <label><input type="radio" name="pdfpx" value="all" checked> כל הספר (${N.toLocaleString()} עמודים)</label>
    <label><input type="radio" name="pdfpx" value="cur"> העמוד הזה (${cur})</label>
    <label><input type="radio" name="pdfpx" value="rng"> העמודים <input type="number" id="pxFrom" min="1" max="${N}" value="${cur}"> עד <input type="number" id="pxTo" min="1" max="${N}" value="${Math.min(N, cur + 9)}"></label>
    <div class="pdfprbtns"><button class="bt pbtn pri" id="pxGo">שמירה בשם…</button></div>
    <small id="pxStat"></small></div>`);
  const rng = $('input[value="rng"]', body);
  for (const id of ['#pxFrom', '#pxTo']) { const i = $(id, body); i.onfocus = () => { rng.checked = true; i.select(); }; }
  $('#pxGo', body).onclick = async () => {
    const how = $('input[name="pdfpx"]:checked', body).value;
    let a = 1, z = N;
    if (how === 'cur') a = z = cur;
    else if (how === 'rng') { a = Math.max(1, Math.min(N, +$('#pxFrom', body).value || 1)); z = Math.max(1, Math.min(N, +$('#pxTo', body).value || N)); if (z < a) [a, z] = [z, a]; }
    const nm = exportName(f) + (a === 1 && z === N ? '' : a === z ? ` - עמוד ${a}` : ` - עמודים ${a}-${z}`) + '.pdf';
    const out = await DESK.saveAs(nm); if (!out) return;
    if (limitOn(f) && !await limitTake([f], await limitPdfText([f], Array.from({ length: z - a + 1 }, (_, k) => a + k)))) return;
    const st = $('#pxStat', body), go = $('#pxGo', body);
    go.disabled = true; st.textContent = 'מעתיק את העמודים…';
    try {
      const r = await DESK.call('pdf_export', { path, out, from: a, to: z });
      PDFV.lastExport = Object.assign({ out, from: a, to: z }, r);
      closePanel(); toast('נשמר: ' + out);
    } catch(e) { go.disabled = false; st.textContent = 'הייצוא נכשל: ' + (e.message || e); }
  };
  $('#pxGo', body).focus();
}

/* ---------- ייצוא לטקסט: the export window (the converters are in 42-export-book.js) ---------- */
/** @param {Reader.Book} f */
function openExportBook(f){
  if (!f) return;
  if (bookNoExport(f)) { toast('את הספר הזה אי אפשר לייצא, רק להדפיס', 4000); return; }
  const src = f.pack ? `מתוך ${esc(f.pack.name)}` : f.db ? 'מתוך מאגר אוצריא' : f.ext === 'pdf' ? 'הטקסט שבשכבת החיפוש של המסמך (OCR)' : '';
  const card = (id, icon, title, about, ext) => `<button class="excard" id="${id}">${ICON(icon)}<div><b>${title}</b><small>${about}</small></div><em>${ext}</em></button>`;
  // of a limited book (41-limits.ts) the part shown now is offered first
  const bk = limitOn(f) ? CACHE.get(f.id) : null, uni = bk && ST.bookId === f.id && bk.units.length > 1 ? bk.units[ST.unit] : null, lim = !!uni;
  const body = openPanel('ייצוא לטקסט', `<div class="exbk">
    <div class="exhead"><b>${esc(f.title || f.name)}</b>${src ? `<small>${src}</small>` : ''}</div>
    <div class="excards">
      ${card('exWord', 'file', 'מסמך Word', 'הכותרות נשמרות ככותרות, והפסקאות כפסקאות. נפתח ב־Word ובכל מעבד תמלילים.', '.doc')}
      ${card('exTxt', 'note', 'טקסט פשוט', 'הטקסט בלבד, בלי עיצוב: לכל תוכנה.', '.txt')}
      ${card('exRaw', 'list', 'טקסט עם סימון', 'הטקסט עם תגי הכותרות וההדגשות, כמו בקובצי אוצריא.', '.txt')}
    </div>
    ${lim ? `<div class="exnote" id="exPart"><label><input type="radio" name="expart" value="here" checked> ${esc(uni.title || 'החלק הזה')}</label> <label><input type="radio" name="expart" value="all"> כל הספר</label></div>` : ''}
    <div class="exnote">הקובץ נשמר במקום שתבחרו. הספר עצמו אינו משתנה.</div>
    <div id="exStat" class="sstat"></div></div>`);
  const run = async kind => {
    $('#exStat', body).textContent = 'קורא את הספר…';
    let text;
    try { text = await getBookText(f); } catch(e) { $('#exStat', body).textContent = 'לא ניתן היה לקרוא את הספר: ' + (e.message || e); return; }
    let nm = exportName(f);
    if (lim && $('#exPart input[value="here"]', body).checked) {
      const a = bk.E[uni.start], z = bk.E[uni.end];
      text = text.split('\n').slice(a ? a.raw : 0, z ? z.raw : undefined).join('\n');
      nm += ' - ' + exportName({ title: uni.title });
    }
    if (!await limitTake([f], text)) { $('#exStat', body).textContent = ''; return; }
    if (kind === 'word') await downloadBlob(bookToWord(nm, text), nm + '.doc');
    else if (kind === 'txt') await downloadBlob('﻿' + bookToPlain(text), nm + '.txt');
    else await downloadBlob(text, nm + '.txt');
    closePanel();
  };
  $('#exWord', body).onclick = () => run('word');
  $('#exTxt', body).onclick = () => run('txt');
  $('#exRaw', body).onclick = () => run('raw');
  $('#exWord', body).focus();
}
