/* =====================================================================
   תפריט הקשר, הדגשות והערות אישיות, מילון
   ===================================================================== */
function selInfo(){
  const sel = window.getSelection(); const text = sel ? sel.toString().trim() : '';
  if (!text) return null;
  const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  const v = node && node.closest('[data-k]'); const box = node && node.closest('.mgc[data-cid]');
  const vi = node && node.closest('[data-i]');
  return { text, k: v ? v.dataset.k : null, cid: box ? +box.dataset.cid : null, i: vi && !box ? +vi.dataset.i : null };
}
document.addEventListener('contextmenu', ev => {
  if (S.ctxmenu === false) return;
  const si = selInfo(); if (!si || !ev.target.closest('#view')) return;
  ev.preventDefault(); showCtx(ev.clientX, ev.clientY, si);
});
document.addEventListener('mousedown', ev => { if (!ev.target.closest('#ctx')) $('#ctx').style.display = 'none'; });
function userMarks(path, k){ return ((S.notes || {})[path] || {})[k] || []; }
function addUserMark(path, k, m){ S.notes = S.notes || {}; S.notes[path] = S.notes[path] || {}; (S.notes[path][k] = S.notes[path][k] || []).push(Object.assign({ t: Date.now() }, m)); save(); }
function editNote(path, k, quote){
  const cur = userMarks(path, k).find(x => x.note != null);
  const body = openPanel('הערה אישית', `<div class="notice">${quote ? esc(quote) : ''}</div><textarea id="noteT" style="width:100%;height:160px;font-size:14px;font-family:var(--ui)">${esc(cur ? cur.note : '')}</textarea><div class="row"><button class="pbtn pri" id="noteS">שמירה</button>${cur ? '<button class="pbtn" id="noteD">מחיקה</button>' : ''}</div>`);
  $('#noteT').focus();
  $('#noteS').onclick = () => { const t = $('#noteT').value.trim(); if (cur) { cur.note = t; cur.t = Date.now(); save(); } else if (t) addUserMark(path, k, { note: t, quote }); closePanel(); rerender(); };
  if ($('#noteD')) $('#noteD').onclick = () => { S.notes[path][k] = S.notes[path][k].filter(x => x !== cur); save(); closePanel(); rerender(); };
}
/** @param {Reader.Book} f */
function decorateUser(f){
  const marks = (S.notes || {})[f.path]; if (!marks) return;
  $$('#content [data-k]').forEach(v => {
    const list = marks[v.dataset.k]; if (!list || !list.length || v.dataset.dec) return; v.dataset.dec = 1;
    for (const m of list) if (m.text) { const before = $$('mark', v).length; highlightIn(v, { text: m.text, opts: { ignoreMarks: true } }); $$('mark', v).slice(before).forEach(x => { x.className = 'uhl'; x.style.background = m.color; x.title = 'הדגשה אישית (לחיצה ימנית למחיקה)'; x.oncontextmenu = async ev => { ev.preventDefault(); ev.stopPropagation(); if (await okConfirm('למחוק את ההדגשה?', { ok: 'מחיקה', danger: true })) { S.notes[f.path][v.dataset.k] = list.filter(y => y !== m); save(); rerender(); } }; }); }
    const n = list.find(m => m.note);
    if (n) { const ic = document.createElement('span'); ic.className = 'noteic'; ic.innerHTML = ICON('note'); ic.title = n.note; ic.onclick = ev => { ev.stopPropagation(); editNote(f.path, v.dataset.k, n.quote); }; v.appendChild(ic); }
  });
  // highlights of lines that have no verse key (plain books) are kept by the line's number (56-context.js)
  $$('#content [data-i]').forEach(v => {
    if (v.dataset.k) return;
    const list = marks['i' + v.dataset.i]; if (!list || !list.length || v.dataset.dec) return; v.dataset.dec = 1;
    for (const m of list) if (m.text) { const before = $$('mark', v).length; highlightIn(v, { text: m.text, opts: { ignoreMarks: true } }); $$('mark', v).slice(before).forEach(x => { x.className = 'uhl'; x.style.background = m.color; }); }
  });
}
/* dictionary: entries of the dictionary books in the library (bold head-words) */
const DICT = { of: null, made: null, map: new Map(), books: [] };
// a letter that may stand before a word (ו ה ב כ ל מ ש): up to three are taken off to find its entry
const DICT_PFX = /^[והבכלמש]/;
// made once for a list of the library's books (an entry names its book by the book's number in that list), and anew after a scan gave another list
function buildDict(){
  if (DICT.of !== LIB.files) { DICT.of = LIB.files; DICT.made = dictMake(LIB.files); }
  return DICT.made;
}
/** @param {Reader.Book[]} files */
async function dictMake(files){
  const map = new Map();
  const books = files.filter(f => f.supported && f.ext === 'txt' && f.dirs.concat([f.title]).some(d => /מילון|מילונים|ערוך|שרשים|השרשים|מחברת|לקסיקון|אוצר המלים|אוצר הלשון/.test(d)));
  let n = 0;
  for (const f of books) {
    n++; if (n % 3 === 0) { toast(`מכין מילון… ${n}/${books.length}`); await sleep(0); }
    let text; try { text = await getBookText(f); } catch(e) { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      let m = L.match(/^\s*(?:<[^>]+>\s*)*<b>([^<]{1,40})<\/b>/) || L.match(/^\s*<h[3-6][^>]*>([^<]{1,40})<\/h[3-6]>/);
      if (!m) continue;
      const head = stripAllMarks(m[1]).replace(/["'׳״.,:;–\-()\[\]]/g, ' ').trim().split(/\s+/)[0];
      if (!head || head.length < 2) continue;
      const key = head.replace(/[ךםןףץ]/g, c => FINAL[c]);
      if (!map.has(key)) map.set(key, []);
      const arr = map.get(key); if (arr.length < 30) arr.push([f.id, i]);
    }
  }
  if (DICT.of === files) { DICT.map = map; DICT.books = books; }
}
async function openDict(word){
  const w0 = stripAllMarks(word).replace(/["'׳״.,:;–\-()\[\]?!]/g, ' ').trim().split(/\s+/)[0] || '';
  const box = $('#dictb', openPanel('מילון – ' + w0, `<div id="dictb" class="loading">מחפש…</div>`));
  // after each wait: this window may have been closed for another, and a scan may have given the books other numbers
  const mine = () => box.isConnected && DICT.of === LIB.files;
  await buildDict();
  if (!box.isConnected) return;
  if (!mine()) { openDict(word); return; }
  if (!DICT.books.length) { box.innerHTML = '<div class="empty">לא נמצאו בספרייה ספרי מילון (ספרים בתיקייה ששמה כולל "מילון", "ערוך", "שרשים" וכו׳).</div>'; return; }
  const W = w0.replace(/[ךםןףץ]/g, c => FINAL[c]);
  const cands = [W]; let x = W; for (let i = 0; i < 3 && x.length > 2 && DICT_PFX.test(x); i++) { x = x.slice(1); cands.push(x); }
  const extra = []; for (const c of cands.slice()) { if (c.length > 3 && /[הת]$/.test(c)) extra.push(c.slice(0, -1)); if (c.length > 3 && /(ים|ות|ימ)$/.test(c)) extra.push(c.slice(0, -2)); extra.push(c.replace(/[וי]/g, '')); }
  const seen = new Set(); const hits = [];
  for (const c of cands.concat(extra)) for (const k of [c, c.replace(/[וי]/g, '')]) { const arr = DICT.map.get(k); if (arr) for (const h of arr) { const id = h.join('|'); if (!seen.has(id)) { seen.add(id); hits.push(h); } } }
  if (!hits.length) { box.innerHTML = `<div class="empty">לא נמצא ערך ל"${esc(w0)}" ב־${DICT.books.length} ספרי המילון.</div>`; return; }
  const out = [];
  for (const [id, raw] of hits.slice(0, 25)) { const f = LIB.files[id]; const lines = (await getBookText(f)).split(/\r?\n/); if (!mine()) { if (box.isConnected) openDict(word); return; } let t = lines[raw] || ''; for (let j = raw + 1; j < Math.min(lines.length, raw + 4) && t.length < 600; j++) { if (/^\s*(<[^>]+>\s*)*<b>/.test(lines[j]) || /^<h/.test(lines[j])) break; t += ' ' + lines[j]; } out.push(`<div class="vc"><div class="who"><span>${esc(f.title)}</span><a href="#" data-p="${esc(f.path)}" data-l="${raw}">פתח ↗</a></div>${render(t.length > 900 ? t.slice(0, 900) + '…' : t, { links: false })}</div>`); }
  box.className = 'vcpanel'; box.innerHTML = out.join('');
  $$('[data-p]', box).forEach(a => a.onclick = ev => { ev.preventDefault(); go({ p: a.dataset.p, l: a.dataset.l }); });
}
document.addEventListener('dblclick', ev => { if (!S.dictClick || !ev.target.closest('#content')) return; const s = window.getSelection().toString().trim(); if (s && s.length < 30) openDict(s); });
/* footnotes collected at the bottom of each box / verse */
function footnotesToBottom(root){
  if (S.fnMode === 'pane') { fnPanes(root); return; }   // in a pane of their own beside the text (34-clean-look.js)
  if (S.fnMode !== 'bottom') return;
  $$('.plain', root).forEach(c => {
    const fns = $$('i.footnote', c); if (!fns.length) return;
    const list = document.createElement('div'); list.className = 'fnlist';
    fns.forEach((f, i) => { const mk = f.previousElementSibling; const n = mk && mk.matches('sup.footnote-marker') ? fnMk(mk.textContent) : String(i + 1); list.insertAdjacentHTML('beforeend', `<div><b>${esc(n)}</b> ${f.innerHTML}</div>`); });
    c.appendChild(list);
  });
}

const SITE = '@@APP_SITE@@';
const LOGO_SRC = 'brand/eshkolot.webp'; // the program's logo (ui/public/brand)
const LOGO_IMG = (h) => LOGO_SRC ? `<img src="${LOGO_SRC}" alt="@@APP_NAME@@" style="height:${h};width:auto">` : `<svg viewBox="0 0 64 64" style="height:${h};width:${h}"><circle cx="32" cy="32" r="31" fill="#3a2a1f"/><path d="M10 50 L32 14 L54 50 Z" fill="none" stroke="#d9b679" stroke-width="4" stroke-linejoin="round"/><path d="M32 14 L32 50" stroke="#d9b679" stroke-width="3"/><path d="M25 50 Q32 35 39 50" fill="#d9b679"/></svg>`;
