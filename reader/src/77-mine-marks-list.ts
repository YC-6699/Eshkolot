/* =====================================================================
   האשכול שלי ← ההערות שלי: the list of every note and highlight (75-mine-marks.ts draws them on the books).
   By book, in the order of the book, or the newest first; notes only, highlights only (and by colour), by subject,
   and by words of the note or of the words it was written on. The engine finds and sorts (mine_marks_find); a
   click goes to the words in the book; a note is changed right here. A mark whose words are no longer in its
   book is listed as "המקום השתנה" and can be attached to other words; it is never deleted by the program.
   ===================================================================== */
const ML: { kind: '' | 'note' | 'hl' | 'lost'; color: string; topic: string; book: string; sort: '' | 'time'; q: string; found: Engine.MineMarksFound | null; seq: number } = {
  kind: '', color: '', topic: '', book: '', sort: '', q: '', found: null, seq: 0,
};
let mlBody: HTMLElement | null = null;
function mlAsk(): Engine.Commands['mine_marks_find']['args'] {
  return { ...(ML.q ? { q: ML.q } : {}), ...(ML.kind ? { kind: ML.kind } : {}), ...(ML.color ? { color: ML.color } : {}), ...(ML.topic ? { topic: ML.topic } : {}), ...(ML.book ? { book: ML.book } : {}), ...(ML.sort ? { sort: ML.sort } : {}) };
}
async function mlDraw(body: HTMLElement, arg = ''): Promise<void> {
  mlBody = body;
  if (arg) { ML.book = arg; ML.kind = ''; ML.color = ''; ML.topic = ''; ML.q = ''; }
  if (!$('.ml', body)) {
    body.innerHTML = `<div class="ml">
      <div class="mlbar">
        <div class="mbchips" id="mlKind"><button data-k="">הכול</button><button data-k="note">הערות</button><button data-k="hl">הדגשות</button><button data-k="lost" hidden>המקום השתנה</button></div>
        <div class="mlcolors" id="mlColors"></div>
        <select id="mlTopic" class="mlsel" aria-label="נושא"></select>
        <select id="mlSort" class="mlsel" aria-label="סדר"><option value="">לפי ספר</option><option value="time">החדשות תחילה</option></select>
        <span class="mngrow"></span>
        <div class="mnfind mlfind"><input id="mlQ" type="search" placeholder="חיפוש בהערות" aria-label="חיפוש בהערות">${ICON('search')}</div>
        <button class="pbtn" id="mlOut" title="ייצוא או הדפסה של ההערות שברשימה">${ICON('printer')}ייצוא והדפסה</button>
      </div>
      <div class="mlcols"><aside class="mlbooks" id="mlBooks"></aside><div class="mllist" id="mlList"></div></div>
    </div>`;
    $$('#mlKind [data-k]', body).forEach(b => b.onclick = () => { const k = b.dataset['k']; ML.kind = k === 'note' || k === 'hl' || k === 'lost' ? k : ''; void mlDraw(body); });
    need($<HTMLSelectElement>('#mlTopic', body), '#mlTopic').onchange = ev => { ML.topic = (ev.target as HTMLSelectElement).value; void mlDraw(body); };
    need($<HTMLSelectElement>('#mlSort', body), '#mlSort').onchange = ev => { ML.sort = (ev.target as HTMLSelectElement).value === 'time' ? 'time' : ''; void mlDraw(body); };
    const q = need($<HTMLInputElement>('#mlQ', body), '#mlQ');
    let timer = 0;
    q.oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => { ML.q = q.value.trim(); void mlDraw(body); }, 220); };
    need($('#mlOut', body), '#mlOut').onclick = ev => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); cpShow(r.left, r.bottom + 4, mlOutRows()); };
  }
  const n = ++ML.seq;
  let found: Engine.MineMarksFound;
  try { found = await DESK.call('mine_marks_find', mlAsk()); } catch (e) { need($('#mlList', body), '#mlList').innerHTML = `<div class="mnempty">הרשימה לא נקראה: ${esc(mineErr(e))}</div>`; return; }
  if (n !== ML.seq || !body.isConnected) return;
  ML.found = found;
  const lost = found.rows.some(m => m.lost) || ML.kind === 'lost';
  $$('#mlKind [data-k]', body).forEach(b => { b.classList.toggle('sel', (b.dataset['k'] || '') === ML.kind); if (b.dataset['k'] === 'lost') b.hidden = !lost; });
  const qBox = need($<HTMLInputElement>('#mlQ', body), '#mlQ');
  if (document.activeElement !== qBox) qBox.value = ML.q;   // (never over what is being typed)
  need($<HTMLSelectElement>('#mlSort', body), '#mlSort').value = ML.sort;
  const colors = need($('#mlColors', body), '#mlColors');
  colors.innerHTML = found.colors.map(c => `<button class="mlcol ${ML.color === c ? 'sel' : ''}" data-c="${esc(c)}" style="--c:${esc(c)}" title="רק הדגשות בצבע זה"></button>`).join('');
  $$('[data-c]', colors).forEach(b => b.onclick = () => { const c = b.dataset['c'] || ''; ML.color = ML.color === c ? '' : c; void mlDraw(body); });
  const topic = need($<HTMLSelectElement>('#mlTopic', body), '#mlTopic');
  topic.hidden = !found.topics.length;
  topic.innerHTML = `<option value="">כל הנושאים</option>` + found.topics.map(([t, c]) => `<option value="${esc(t)}" ${ML.topic === t ? 'selected' : ''}>${esc(t)} (${c})</option>`).join('');
  // the books that have marks
  const all = found.books.reduce((s, b) => s + b[2] + b[3], 0);
  const books = need($('#mlBooks', body), '#mlBooks');
  books.innerHTML = `<button class="mlbook ${ML.book ? '' : 'sel'}" data-b=""><b>כל הספרים</b><small>${all.toLocaleString()}</small></button>` + found.books.map(([p, t, notes, hls]) =>
    `<button class="mlbook ${ML.book === p ? 'sel' : ''} ${LIB.ready && !LIB.byPath.get(p) ? 'gone' : ''}" data-b="${esc(p)}" title="${notes ? notes + ' הערות' : ''}${notes && hls ? ', ' : ''}${hls ? hls + ' הדגשות' : ''}${LIB.ready && !LIB.byPath.get(p) ? ' · הספר אינו בספרייה עכשיו' : ''}"><b>${esc(mlTitle(p, t))}</b><small>${(notes + hls).toLocaleString()}</small></button>`).join('');
  $$('[data-b]', books).forEach(b => b.onclick = () => { ML.book = b.dataset['b'] || ''; void mlDraw(body); });
  // the marks
  const list = need($('#mlList', body), '#mlList');
  if (!found.rows.length) {
    list.innerHTML = all ? mineEmpty('search', 'אין ברשימה הערות כאלה', 'נסו סינון אחר, או נקו את החיפוש.')
      : mineEmpty('note', 'עוד לא כתבתם הערות', 'בספר פתוח: סמנו מילים, לחצו לחיצה ימנית ובחרו "הערה אישית" או צבע של הדגשה.');
    return;
  }
  let html = '', cur: string | null = null;
  found.rows.forEach((m, k) => {
    if (ML.sort !== 'time' && m.book !== cur) {
      cur = m.book;
      html += `<h3 class="mlh"><button data-open="${esc(m.book)}" title="פתיחת הספר">${ICON('book')}<span>${esc(mlTitle(m.book, m.title))}</span></button></h3>`;
    }
    html += mlRowHtml(m, k, ML.sort === 'time');
  });
  if (found.total > found.rows.length) html += `<div class="mlmore">מוצגות ${found.rows.length.toLocaleString()} מתוך ${found.total.toLocaleString()}. סננו כדי לראות את השאר.</div>`;
  list.innerHTML = html;
  $$('[data-open]', list).forEach(b => b.onclick = () => { const f = LIB.byPath.get(b.dataset['open'] || ''); if (f) openInNewTab({ p: f.path }); else toast('הספר אינו בספרייה עכשיו'); });
  $$<HTMLElement>('.mlrow', list).forEach(el => {
    const m = need(found.rows[+need(el.dataset['n'], 'row')], 'a mark');
    el.onclick = ev => {
      const t = ev.target instanceof Element ? ev.target : null; if (!t) return;
      if (t.closest('[data-act="more"]')) { const r = need(t.closest('[data-act="more"]'), 'more').getBoundingClientRect(); ev.stopPropagation(); cpShow(r.left, r.bottom + 4, mlRowMenu(m, el)); return; }
      if (t.closest('.mln, textarea')) { mlEdit(m, el); return; }
      if (m.lost) { toast('המילים שההערה נכתבה עליהן אינן בספר עוד. אפשר להצמיד אותה למילים אחרות (בתפריט ⋯).', 6000); return; }
      void umGo(m);
    };
    el.oncontextmenu = ev => { ev.preventDefault(); ev.stopPropagation(); cpShow(ev.clientX, ev.clientY, mlRowMenu(m, el)); };
  });
}
const mlTitle = (path: string, title: string): string => LIB.byPath.get(path)?.title || title || path.split('/').pop() || path;
function mlRowHtml(m: Engine.MineMark, n: number, withBook: boolean): string {
  const q = m.quote.replace(/\s+/g, ' ').trim();
  return `<div class="mlrow ${m.lost ? 'lost' : ''} ${m.note != null ? 'note' : 'hl'}" data-n="${n}" tabindex="0">
      <i class="mlbar2" style="--c:${esc(m.color || 'transparent')}"></i>
      <div class="mlmain">
        <div class="mlq">${esc(q.length > 260 ? q.slice(0, 260) + '…' : q) || '<span class="mlnoq">(בלי מילים)</span>'}</div>
        ${m.note != null ? `<div class="mln" title="לחיצה: עריכת ההערה">${esc(m.note || '')}</div>` : ''}
        <div class="mlmeta">${withBook ? `<b>${esc(mlTitle(m.book, m.title))}</b>` : ''}${m.place ? `<span>${esc(m.place)}</span>` : ''}<span>${mineDate(m.mt)}</span>${m.topic ? `<span class="mltopic">${esc(m.topic)}</span>` : ''}${m.lost ? '<span class="mllost">המקום השתנה</span>' : ''}</div>
      </div>
      <button class="mbmore" data-act="more" title="פעולות" aria-label="פעולות">${ICON('more')}</button>
    </div>`;
}
/** the note is changed in its row: kept when the box is left */
function mlEdit(m: Engine.MineMark, row: HTMLElement): void {
  const box = $('.mln', row); if (!box || $('textarea', row)) return;
  const ta = document.createElement('textarea');
  ta.className = 'mlta'; ta.value = m.note || ''; ta.dir = 'auto';
  box.replaceWith(ta);
  ta.style.height = Math.max(64, ta.scrollHeight + 4) + 'px';
  ta.focus();
  ta.onkeydown = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); ta.blur(); } };
  ta.onblur = async () => {
    const text = ta.value;
    if (text !== (m.note || '')) {
      if (!text.trim() && !m.color) { await DESK.call('mine_mark_del', { id: m.id }); umUndoBar(m); }
      else { await DESK.call('mine_mark_put', { ...m, note: text.trim() ? text : null }); }
      UM.by.delete(m.book); umBump(m.book);
    }
    mlRedraw();
  };
}
function mlRowMenu(m: Engine.MineMark, row: HTMLElement): CtxRow[] {
  const rows: CtxRow[] = [];
  if (!m.lost) rows.push({ t: 'מעבר למקום בספר', ic: 'book', run: () => umGo(m) });
  else rows.push({ t: 'הצמדה למילים אחרות…', ic: 'link', run: async () => { const f = LIB.byPath.get(m.book); if (!f) { toast('הספר אינו בספרייה עכשיו'); return; } openInNewTab({ p: f.path }); umAttachStart(m); } });
  if (m.note != null) rows.push({ t: 'עריכת ההערה', ic: 'pen', run: () => mlEdit(m, row) });
  else rows.push({ t: 'הוספת הערה', ic: 'note', run: async () => { await DESK.call('mine_mark_put', { ...m, note: ' ' }); UM.by.delete(m.book); umBump(m.book); await mlDraw(need(mlBody, 'the list')); const r = $(`.mlrow[data-n]`, need(mlBody, 'the list')); void r; mlEditById(m.id); } });
  rows.push({ t: m.topic ? 'נושא: ' + m.topic + '…' : 'נושא…', ic: 'topic', run: async () => { await umTopicAsk(m); mlRedraw(); } });
  rows.push({ t: 'העתקת ההערה', ic: 'copy', off: !m.note, run: () => clipWrite((m.quote ? '"' + m.quote.trim() + '"\n' : '') + (m.note || '') + '\n(' + [mlTitle(m.book, m.title), m.place].filter(Boolean).join(', ') + ')', 'הועתק', mlBooks([m])) });
  rows.push('-');
  rows.push({ t: 'מחיקה', ic: 'trash', run: async () => { await DESK.call('mine_mark_del', { id: m.id }); UM.by.delete(m.book); umBump(m.book); umUndoBar(m); mlRedraw(); } });
  return rows;
}
function mlEditById(id: number): void {
  const body = mlBody, found = ML.found; if (!body || !found) return;
  const n = found.rows.findIndex(x => x.id === id); if (n < 0) return;
  const row = $<HTMLElement>(`.mlrow[data-n="${n}"]`, body), m = found.rows[n];
  if (row && m) mlEdit(m, row);
}
function mlRedraw(): void { const b = mlBody; if (b && b.isConnected && $('.ml', b)) void mlDraw(b); }
window.addEventListener('minemarks', () => { if (!$('.mlta')) mlRedraw(); });

/* ---------- out: a file for Word, or the printer ---------- */
/** the books the marks are of (their words are counted for a limited book, 41-limits.ts) */
const mlBooks = (rows: Engine.MineMark[]): Reader.Book[] => rows.flatMap(m => LIB.byPath.get(m.book) ?? []);
const ML_PRINT_CSS = '.wpg h2{border-bottom:.4pt solid #999}.wpg p.p{margin:.7em 0 .1em;font-size:.92em;break-after:avoid}.wpg p.q{color:#333}';
/** the notes, book after book; every line an element of its own, so a page may end between any two */
function mlOutBody(rows: Engine.MineMark[]): string {
  let out = '', cur: string | null = null;
  for (const m of rows) {
    if (m.book !== cur) { cur = m.book; out += `<h2>${esc(mlTitle(m.book, m.title))}</h2>`; }
    out += `${m.place ? `<p class="p"><b>${esc(m.place)}</b></p>` : ''}${m.quote.trim() ? `<p class="q">"${esc(m.quote.trim())}"</p>` : ''}${m.note ? `<p class="n">${esc(m.note).replace(/\n/g, '<br>')}</p>` : ''}`;
  }
  return out;
}
function mlOutHtml(rows: Engine.MineMark[]): string {
  return `<html dir="rtl" lang="he"><head><meta charset="utf-8"><title>ההערות שלי</title><style>body{font-family:David,'Noto Serif Hebrew',serif;font-size:13pt;direction:rtl}h1{font-size:20pt}h2{font-size:15pt;margin:18pt 0 6pt;border-bottom:1px solid #999}p{margin:2pt 0;text-align:justify}.q{color:#444;font-style:italic}.p{font-size:11pt;margin-top:10pt}</style></head><body><h1>ההערות שלי</h1>${mlOutBody(rows)}</body></html>`;
}
/** every mark the list's filters answer, in the order of the books */
async function mlAllRows(): Promise<Engine.MineMark[]> {
  const a = mlAsk(); delete a.sort;
  return (await DESK.call('mine_marks_find', a)).rows;
}
async function mlPrint(): Promise<void> {
  const rows = await mlAllRows(); if (!rows.length) { toast('אין מה להדפיס'); return; }
  await printText({ title: 'ההערות שלי', key: 'marks', html: '<h1>ההערות שלי</h1>' + mlOutBody(rows), css: ML_PRINT_CSS, limited: () => mlBooks(rows) });
}
function mlOutRows(): CtxRow[] {
  return [
    { t: 'שמירה כקובץ Word', ic: 'file', run: async () => { const rows = await mlAllRows(); if (!rows.length) { toast('אין מה לייצא'); return; } if (await limitTake(mlBooks(rows), mlOutBody(rows))) await downloadBlob(new Blob(['\ufeff', mlOutHtml(rows)], { type: 'application/msword' }), 'ההערות שלי.doc'); } },
    { t: 'שמירה כקובץ טקסט', ic: 'text', run: async () => {
      const rows = await mlAllRows(); if (!rows.length) { toast('אין מה לייצא'); return; }
      if (!await limitTake(mlBooks(rows), mlOutBody(rows))) return;
      let out = '', cur: string | null = null;
      for (const m of rows) { if (m.book !== cur) { cur = m.book; out += `\r\n=== ${mlTitle(m.book, m.title)} ===\r\n`; } out += `\r\n${m.place ? m.place + '\r\n' : ''}${m.quote.trim() ? '"' + m.quote.trim() + '"\r\n' : ''}${m.note ? m.note.replace(/\r?\n/g, '\r\n') + '\r\n' : ''}`; }
      await downloadBlob(new Blob(['\ufeff', out], { type: 'text/plain' }), 'ההערות שלי.txt');
    } },
    { t: 'הדפסה', ic: 'printer', run: mlPrint },
    '-',
    // the notes on a book become a text of their own beside it, each opened by the words it was written on
    { t: ML.book && LIB.byPath.get(ML.book) ? 'הפיכת ההערות על הספר הזה לחיבור…' : 'הפיכת הערות על ספר לחיבור…', ic: 'pen', run: () => writeOnBook((ML.book && LIB.byPath.get(ML.book)) || null, true) },
  ];
}
ESHKOL.add({
  id: 'marks', ord: 2, name: 'ההערות שלי', icon: 'note',
  about: 'כל ההערות וההדגשות שלכם על הספרים, לפי ספר.',
  draw: (body, arg) => mlDraw(body, arg),
  find: async q => (await DESK.call('mine_marks_find', { q })).rows.slice(0, 30).map(m => ({
    title: (m.note || m.quote).replace(/\s+/g, ' ').slice(0, 90), text: [mlTitle(m.book, m.title), m.place].filter(Boolean).join(' · '), open: () => { void umGo(m); },
  })),
});

/* the notes and highlights in the program's backups and in a settings file (59-settings-backup.js) */
BK_EXTRA.push({
  id: 'marks', name: 'ההערות וההדגשות שלי', def: true,
  d: 'כל ההערות האישיות וההדגשות שעל הספרים, עם הנושאים שלהן',
  make: async () => { const rows = await DESK.call('mine_marks_all', {}); return rows.length ? { rows } : null; },
  count: (v: { rows?: unknown[] } | null) => (v && Array.isArray(v.rows) ? v.rows.length : 0),
  apply: async (v: { rows?: Engine.MineMark[] } | null) => { if (v && Array.isArray(v.rows)) await DESK.call('mine_marks_import', { rows: v.rows, replace: true }); },
});
