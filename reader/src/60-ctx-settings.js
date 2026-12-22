/* =====================================================================
   הגדרות ← העתקה וסימון ← תפריט לחיצה ימנית ← סידור התפריט: מה בתפריט הראשי ובאיזה סדר, מה בתוך
   תפריט משנה (קבוצה עם חץ), מה מוסתר, קבוצות חדשות, קווים מפרידים.
   הסידור נשמר ב־S.ctxLayout (ו־S.ctxHidden למוסתרים), בצורה שתפריט ההקשר
   עצמו (56-context.js, ctxLayout) קורא.
   ===================================================================== */
// the layout being edited: every item, also the hidden ones (they stay in their place, marked hidden)
function ctxEditModel(){
  const src = Array.isArray(S.ctxLayout) && S.ctxLayout.length ? S.ctxLayout : CTX_LAYOUT_DEF;
  const seen = new Set(), L = [];
  for (const x of src) {
    if (x === '-') { L.push('-'); continue; }
    if (x === 'hl') { if (!seen.has('hl')) { seen.add('hl'); L.push('hl'); } continue; }
    if (typeof x === 'string') { if (CTX_ITEMS[x] && !seen.has(x)) { seen.add(x); L.push(x); } continue; }
    if (x && x.g) L.push({ g: x.g, t: x.t || x.g, ic: x.ic || 'more', items: (x.items || []).filter(id => CTX_ITEMS[id] && !seen.has(id) && seen.add(id)) });
  }
  if (!seen.has('hl')) L.push('hl');
  const missing = Object.keys(CTX_ITEMS).filter(id => !seen.has(id));
  if (missing.length) {
    let more = L.find(x => x && x.g === 'more');
    if (!more) { more = { g: 'more', t: 'עוד', ic: 'more', items: [] }; L.push(more); }
    more.items.push(...missing);
  }
  return L;
}
function ctxEditSave(L){ S.ctxLayout = JSON.parse(JSON.stringify(L)); save(); }
const ctxName = id => id === '-' ? 'קו מפריד' : id === 'hl' ? 'צבעי ההזרחה' : (t => typeof t === 'function' ? t() : t)((CTX_ITEMS[id] || {}).t || id);
const ctxHid = () => new Set(Array.isArray(S.ctxHidden) ? S.ctxHidden : []);

function ctxEditorHtml(){
  const L = ctxEditModel(), hid = ctxHid();
  const groups = L.filter(x => typeof x === 'object');
  const mv = (up, dn) => `<button class="bomv" data-up ${up ? '' : 'disabled'} title="למעלה">${ICON('chev', 'up')}</button><button class="bomv" data-dn ${dn ? '' : 'disabled'} title="למטה">${ICON('chev')}</button>`;
  const where = (cur, id) => id === '-' || id === 'hl' ? '' : `<select class="setsel ctxwhere" data-where title="איפה בתפריט"><option value="" ${cur == null ? 'selected' : ''}>בתפריט הראשי</option>${groups.map(g => `<option value="${esc(g.g)}" ${cur === g.g ? 'selected' : ''}>בתוך "${esc(g.t)}"</option>`).join('')}</select>`;
  const vis = id => id === '-' ? `<button class="bomv" data-del title="הסרת הקו">${ICON('close')}</button>` : `<button class="setsw ${hid.has(id) ? '' : 'on'}" data-vis role="switch" aria-checked="${!hid.has(id)}" aria-label="הצגת ${esc(ctxName(id))}"><i></i></button>`;
  const item = (id, i, n, g) => {
    const it = CTX_ITEMS[id];
    return `<div class="ctxe ${g != null ? 'in' : ''} ${id !== '-' && hid.has(id) ? 'off' : ''}" data-at="${g != null ? esc(g) + ':' : ''}${i}">${vis(id)}<span class="nm">${it ? ICON(it.ic) : ''}${esc(ctxName(id))}${it && it.when ? ' <small>(רק כשמתאים)</small>' : ''}</span>${where(g, id)}${mv(i > 0, i < n - 1)}</div>`;
  };
  let h = '';
  L.forEach((x, i) => {
    if (typeof x !== 'object') { h += item(x, i, L.length, null); return; }
    h += `<div class="ctxe grp" data-at="${i}"><span class="setgo">${ICON('chev', 'left')}</span><input class="settxt" data-gname value="${esc(x.t)}" aria-label="שם הקבוצה"><small class="setmuted">${x.items.length ? x.items.length + ' פריטים, בתפריט משנה' : 'ריקה'}</small>${x.g !== 'more' ? `<button class="bomv" data-gdel title="מחיקת הקבוצה (הפריטים שבה עוברים לתפריט הראשי)">${ICON('close')}</button>` : ''}${mv(i > 0, i < L.length - 1)}</div>`;
    x.items.forEach((id, j) => { h += item(id, j, x.items.length, x.g); });
  });
  return `<div class="ctxed">${h}</div><div class="ctxadd"><button class="setbtn" data-addline>הוספת קו מפריד</button><button class="setbtn" data-addgrp>קבוצה חדשה</button></div>`;
}
function ctxEditorWire(box){
  const L = ctxEditModel();
  const done = () => { ctxEditSave(L); setRedraw(); };
  const at = el => { const a = el.closest('[data-at]').dataset.at; if (a.includes(':')) { const k = a.lastIndexOf(':'); return { g: a.slice(0, k), i: +a.slice(k + 1) }; } return { g: null, i: +a }; };
  const list = g => g == null ? L : L.find(x => typeof x === 'object' && x.g === g).items;
  $$('[data-up],[data-dn]', box).forEach(b => b.onclick = () => {
    const { g, i } = at(b), arr = list(g), j = i + (b.hasAttribute('data-up') ? -1 : 1);
    if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; done();
  });
  $$('[data-vis]', box).forEach(b => b.onclick = () => {
    const { g, i } = at(b), id = list(g)[i], h = ctxHid();
    if (h.has(id)) h.delete(id); else h.add(id);
    S.ctxHidden = [...h]; done();
  });
  $$('[data-del]', box).forEach(b => b.onclick = () => { const { g, i } = at(b); list(g).splice(i, 1); done(); });
  $$('[data-where]', box).forEach(s => s.onchange = () => {
    const { g, i } = at(s), id = list(g)[i]; list(g).splice(i, 1);
    const to = s.value || null;
    if (to == null) { const gi = L.findIndex(x => typeof x === 'object' && x.g === g); L.splice(gi >= 0 ? gi : L.length, 0, id); }
    else list(to).push(id);
    done();
  });
  $$('[data-gname]', box).forEach(inp => inp.onchange = () => { const { i } = at(inp); L[i].t = inp.value.trim() || L[i].t; done(); });
  $$('[data-gdel]', box).forEach(b => b.onclick = () => { const { i } = at(b); const grp = L[i]; L.splice(i, 1, ...grp.items); done(); });
  $('[data-addline]', box).onclick = () => { const k = L.lastIndexOf('hl'); L.splice(k >= 0 ? k : L.length, 0, '-'); done(); };
  $('[data-addgrp]', box).onclick = async () => {
    const name = await okPrompt('שם הקבוצה החדשה:', 'קבוצה חדשה', { ok: 'הוספה' }); if (!name || !name.trim()) return;
    const k = L.findIndex(x => x && x.g === 'more');
    L.splice(k >= 0 ? k : L.length, 0, { g: 'u' + Date.now().toString(36), t: name.trim(), ic: 'list', items: [] });
    done();
  };
}
SET_MORE.push(secs => {
  setAt(secs, 'copy/ctx').push(
    page('layout', 'סידור התפריט', 'מה בתפריט ובאיזה סדר, מה בתוך תפריט משנה, ומה מוסתר.', () => [
      { name: 'הפריטים', note: 'לכל פריט: מתג להצגה, ובחירה אם הוא בתפריט הראשי או בקבוצה. החצים משנים את הסדר.', rows: [
        { kind: 'html', t: '', d: '', wideRow: true, html: ctxEditorHtml, wire: ctxEditorWire },
      ] },
    ], { val: () => { const n = Object.keys(CTX_ITEMS).length - ctxHid().size; return n + ' פריטים מוצגים'; }, kw: 'תפריט משנה קבוצה סדר הסתרה', reset: () => { S.ctxLayout = null; S.ctxHidden = []; } }));
});
{
  const st = document.createElement('style');
  st.textContent = `.ctxed{display:flex;flex-direction:column;width:100%}
.ctxe{display:flex;align-items:center;gap:10px;padding:6px 4px;border-bottom:1px solid var(--line)}
.ctxe:last-child{border-bottom:0}
.ctxe .nm{flex:1;display:flex;align-items:center;gap:8px;font-size:14px}
.ctxe .nm .ic{width:16px;height:16px;color:var(--muted)}
.ctxe .nm small{color:var(--muted);font-size:12px}
.ctxe.in{padding-inline-start:36px}
.ctxe.off .nm{color:var(--muted);text-decoration:line-through}
.ctxe.grp{background:var(--box);border-radius:6px;margin-top:6px}
.ctxe.grp .settxt{flex:1;font-weight:600}
.ctxe .ctxwhere{min-width:150px}
.ctxadd{display:flex;gap:8px;margin-top:10px}`;
  document.head.appendChild(st);
}
