/* =====================================================================
   "מצוטט ב…" (קישורים הפוכים): מהאינדקס של המנוע
   ===================================================================== */
const INDEX = { ready: false, blooms: new Map(), have: new Set(), bloomsP: null, refs: new Map(), building: false, stop: false, stale: 0 };
/* the index of the library (words and references) is the engine's (corpus.rs; 40-fast-search.js, 47-cited-engine.js):
   it keeps itself up to date, and "מצוטט ב…" is read from it when a book is opened (refs_to → INDEX.refs) */
async function loadIndex(){
  CITED.clear(); // what was asked of the engine for each book (47-cited-engine.js)
  INDEX.blooms = new Map(); INDEX.have = new Set(); INDEX.refs = new Map(); INDEX.stale = 0; INDEX.bloomsP = Promise.resolve();
  INDEX.ready = true; INDEX.engine = true;
  updateLibStat();
}
async function buildIndex(){ fastSync(); }
/** the places that cite a line: the references written in the library's books (the engine's index, INDEX.refs), and Otzaria's links of the line
    @param {Reader.Book} f */
function refsFor(f, b, e){
  let list = [];
  if (INDEX.ready && e && e.addr && e.addr.length) {
    const v = b.kind0 === 'daf' ? '' : b.depth === 1 ? e.ord : e.addr[1];
    list = citedList(INDEX.refs.get(f.path + '|' + e.addr[0] + '|' + v));
  }
  if (!OTZ.ready || S.otzOff) return list;
  const seen = new Set(list.map(([id, raw]) => id + ':' + raw)); const add = [];
  for (const x of otzLinksFor(f, b, e)) { const k = x.id + ':' + x.raw; if (!seen.has(k)) { seen.add(k); add.push([x.id, x.raw]); } }
  return add.length ? list.concat(add) : list;
}
/** @param {Reader.Book} f */
async function openSources(f, b, e){
  const list = refsFor(f, b, e);
  const u = b.units[ST.unit];
  const body = openPanel(`${!list.length ? 'מי מביא' : list.length === 1 ? "מצוטט במקום אחד" : `מצוטט ב־${list.length} מקומות`} – ${f.title} ${dafShort(u.title || '')}:${heb(e.ord)}`, `<div class="vcpanel"><div class="row"><input id="srcf" placeholder="סינון לפי שם ספר…" style="flex:1;padding:5px"></div><div id="srcl" class="loading">טוען…</div></div>`);
  const byBook = new Map(); for (const [id, raw] of list) { if (!byBook.has(id)) byBook.set(id, []); byBook.get(id).push(raw); }
  const out = []; let n = 0;
  for (const [id, raws] of byBook) {
    const bk = LIB.files[id];
    let lines; try { lines = (await getBookText(bk)).split(/\r?\n/); } catch(err) { continue; }
    for (const raw of raws.slice(0, 20)) {
      const plain = plainOfHtml(lines[raw] || '');
      out.push(`<div class="res" data-p="${esc(bk.path)}" data-l="${raw}" data-n="${esc(norm(bk.title))}"><div class="rt">${esc(bk.title)}</div>${esc(plain.length > 260 ? plain.slice(0, 260) + '…' : plain)}</div>`);
    }
    if (++n % 10 === 0 && $('#srcl')) $('#srcl').textContent = `טוען… ${n}/${byBook.size}`;
  }
  if (!$('#srcl')) return;
  $('#srcl').className = ''; $('#srcl').innerHTML = out.join('') || '<div class="empty">אין הפניה בסוגריים</div>';
  // "מי מביא": the places that cite it in words, without brackets (97-who-cites.ts)
  whoCitesMore(f, wcPlace(b.kind0, b.depth, e.ord, e.addr), list);
  $$('#srcl .res').forEach(d => d.onclick = () => go({ p: d.dataset.p, l: d.dataset.l }));
  $('#srcf').oninput = ev => { const q = norm(ev.target.value); $$('#srcl .res').forEach(d => d.style.display = !q || d.dataset.n.includes(q) ? '' : 'none'); };
}

