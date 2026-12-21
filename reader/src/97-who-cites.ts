/* =====================================================================
   "מי מביא" (the search plan, the owner's decision, Dec 2026: an expanded "מצוטט ב…"): under the places whose
   reference in brackets points to the passage (`refsFor`, 04-index.js), the places that cite it in words — "בראשית
   פרק א פסוק ג", "בבר' א, ג", "ברכות דף ב ע"א" — found by the engine's index (`who_cites`, whocites.rs), by book,
   each line with the citation marked. A click opens the line.
   ===================================================================== */
type WcPlace = { u: number; v: number; daf: boolean };
const WC = { seq: 0 };

/** the place of a passage, as the engine counts it (as refsFor reads INDEX.refs) */
function wcPlace(kind0: string | undefined, depth: number | undefined, ord: number, addr: number[] | undefined): WcPlace | null {
  if (!addr || !addr.length || !addr[0]) return null;
  const daf = kind0 === 'daf';
  return { u: addr[0], v: daf ? 0 : depth === 1 ? ord : addr[1] || 0, daf };
}

/** the section "מובא גם בלי סוגריים" of the panel "מצוטט ב…": `had` = the places already listed there ([book, line]).
    The engine searches a second and a half at a time and says where it stopped; the window asks again from there
    while the panel shows this passage, and draws what has come so far.
    @param f the book of the passage */
async function whoCitesMore(f: Reader.Book, at: WcPlace | null, had: [number, number][]): Promise<void> {
  const box = document.querySelector<HTMLElement>('#srcl'); if (!box || !at) return;
  const seq = ++WC.seq;
  box.insertAdjacentHTML('afterend', `<div id="wcBox"><div class="wchead">מובא גם בלי סוגריים</div><div id="wcList" class="loading">מחפש בספרייה…</div></div>`);
  const seen = new Set(had.map(([id, l]) => id + ':' + l));
  const by = new Map<number, Engine.WhoCitesHit[]>();
  let from: number[] = [];
  for (;;) {
    let r: Engine.WhoCites;
    try { r = await DESK.call('who_cites', { title: f.title || '', u: at.u, v: at.v, daf: at.daf, from }); }
    catch (e) { const l = document.querySelector('#wcList'); if (l) { l.className = ''; l.textContent = 'החיפוש נכשל'; } console.warn('who_cites', e); return; }
    if (seq !== WC.seq || !document.querySelector('#wcList')) return;
    for (const h of r.hits) {
      const g = LIB.byPath.get(h.k); if (!g || g.id == null || g.id === f.id || !libShown(g)) continue;
      const key = g.id + ':' + h.l; if (seen.has(key)) continue; seen.add(key);
      const a = by.get(g.id); if (a) a.push(h); else by.set(g.id, [h]);
    }
    wcDraw(by, r.done);
    if (r.done || !r.next.length) return;
    from = r.next;
  }
}

/** what has been found so far, by book (in the library's order), each book's lines in order */
function wcDraw(by: Map<number, Engine.WhoCitesHit[]>, done: boolean): void {
  const list = document.querySelector<HTMLElement>('#wcList'); if (!list) return;
  const books = [...by.entries()].sort((x, y) => x[0] - y[0]);
  const n = books.reduce((s, [, hs]) => s + hs.length, 0);
  const head = document.querySelector('#wcBox .wchead');
  if (head) head.textContent = !n ? 'מובא גם בלי סוגריים' : `מובא גם בלי סוגריים: ${n === 1 ? 'מקום אחד' : n + ' מקומות'} ב־${books.length === 1 ? 'ספר אחד' : books.length + ' ספרים'}${done ? '' : ' (מחפש עוד…)'}`;
  list.className = !n && !done ? 'loading' : '';
  if (!n) { list.innerHTML = done ? '<div class="empty">לא נמצאו מקומות נוספים</div>' : 'מחפש בספרייה…'; return; }
  const flt = document.querySelector<HTMLInputElement>('#srcf');
  const q = flt ? norm(flt.value) : '';
  list.innerHTML = books.map(([id, hs]) => {
    const bk = LIB.files[id]; if (!bk) return '';
    const nm = norm(bk.title || '');
    const rows = hs.slice().sort((x, y) => x.l - y.l).slice(0, 30).map(h => `<div class="res wcres" data-p="${esc(bk.path)}" data-l="${h.l}">${h.snip}</div>`).join('');
    return `<div class="wcbk" data-n="${esc(nm)}"${q && !nm.includes(q) ? ' style="display:none"' : ''}><div class="rt">${esc(bk.title || '')} <span class="wcn">${hs.length}</span></div>${rows}</div>`;
  }).join('');
  list.querySelectorAll<HTMLElement>('.res').forEach(d => { d.onclick = () => go({ p: d.dataset.p || '', l: d.dataset.l || '' }); });
  // the panel's filter by a book's name covers these too
  if (flt && !flt.dataset.wc) {
    flt.dataset.wc = '1';
    flt.addEventListener('input', () => { const v = norm(flt.value); document.querySelectorAll<HTMLElement>('#wcList .wcbk').forEach(d => { d.style.display = !v || (d.dataset.n || '').includes(v) ? '' : 'none'; }); });
  }
}
