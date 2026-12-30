/* =====================================================================
   Choosing where to search (the owner's request, Dec 2026): the whole library tree, down to single books,
   in the library's own order (libKids: the packs' order, the order set in the order editor and the
   user's own order in the settings, so it follows every change by itself), a checkbox on every row
   (a folder is ticked, empty or half), a box for typing a book's name with a list of the books it
   finds (each with its own checkbox, the same choice as in the tree), and apart from the tree the
   user's own מאגרים (LIBSETS, from the settings; a "search only" one is chosen only here).
   The choice is kept in the search: q.pick = { inc: [paths] } or { exc: [paths] } (the shorter one;
   none = the whole library) and q.sets = [ids]. An older choice of sections (q.cats) still works.
   What the user hid from the library (a pool switched off, a section or a category hidden: the settings ←
   ספרייה ← מאגרים) is not searched either, and is not in this tree (the owner's wish: a big pool hidden
   from the list must not fill the results); a personal מאגר ticked here is searched even when hidden.
   ===================================================================== */
const PICK = { files: new Map(), all: null, v: '' };
// the steps of the list exactly as the library shows them (its order and the user's, without what he hid);
// the user's own מאגרים ('set:…') are not in the tree, they have their own group below it
const pickKids = key => { const k = libKids(key); return { dirs: k.dirs.filter(d => !String(d.key).startsWith('set:')), files: k.files.filter(f => libShown(f)) }; };
// the kept answers are for one state of the library and of what is shown
function pickFresh(){
  const v = [LU.ver, LIB.scanN || 0, LIB.files.length, JSON.stringify((S.libShow && S.libShow.off) || []), S.treeMode || ''].join('|');
  if (PICK.v !== v) { PICK.v = v; PICK.files.clear(); PICK.all = null; }
}

// every book under a step of the list (its key in libKids), each once
function pickFilesUnder(key){
  pickFresh();
  if (PICK.files.has(key)) return PICK.files.get(key);
  const k = key === '' ? pickTop() : pickKids(key), out = new Set(k.files.filter(f => f.supported).map(f => f.path));
  for (const d of k.dirs) for (const p of pickFilesUnder(d.key)) out.add(p);
  const arr = [...out]; PICK.files.set(key, arr); return arr;
}
// the top of the tree: as in the library
function pickTop(){ return pickKids(''); }
// the whole library as shown: every book the list reaches (a book under a hidden category, or of a pool
// switched off, is not searched); with nothing hidden, every book
function pickAll(){
  pickFresh();
  if (PICK.all) return PICK.all;
  const sup = LIB.files.filter(f => f.supported);
  const hid = (S.libShow && (S.libShow.off || []).length) || (S.libUser && (S.libUser.hide || []).length) || (S.topSec && (S.topSec.hide || []).length);
  let s = null;
  if (hid) { try { const reach = new Set(pickFilesUnder('')); s = new Set(sup.filter(f => reach.has(f.path)).map(f => f.path)); } catch(e) { s = null; } }
  PICK.all = s || new Set(sup.map(f => f.path));
  PICK.hidden = sup.length - PICK.all.size;
  return PICK.all;
}
function pickReset(){ PICK.files.clear(); PICK.all = null; }
function pickSets(){
  try { return LIBSETS.list() || []; } catch(e) { return []; }
}
function pickSetPaths(set){ try { return (set.files() || []).filter(f => f && f.supported).map(f => f.path); } catch(e) { return []; } }

// the books a search goes over (a Set of paths), or null for the whole library
function searchPickSet(q){
  if (!q) return null;
  const all = pickAll();
  let sel = null;
  if (q.pick && (q.pick.inc || q.pick.exc)) {
    if (q.pick.inc) sel = new Set(q.pick.inc.filter(p => all.has(p)));
    else { const ex = new Set(q.pick.exc); sel = new Set([...all].filter(p => !ex.has(p))); }
  } else if (q.cats && q.cats.length) {
    // a choice of sections saved before: the books of the sections that exist now; none left = everything
    const have = q.cats.filter(c => searchCats().cats.includes(c));
    if (have.length) { const cs = new Set(have); sel = new Set(LIB.files.filter(f => f.supported && all.has(f.path) && cs.has(categoryOf(f))).map(f => f.path)); }
  }
  const sets = (q.sets || []).map(id => pickSets().find(s => s.id === id)).filter(Boolean);
  if (sets.length) { if (!sel) sel = new Set(); for (const s of sets) for (const p of pickSetPaths(s)) sel.add(p); }
  if (!sel) return PICK.hidden ? all : null;
  if (!sets.length && !q.pick && sel.size === all.size && !PICK.hidden) return null;
  return sel;
}
function searchPickLabel(q){
  if (!LIB.ready) return 'איפה לחפש: כל הספרייה';
  const s = searchPickSet(q);
  if (!s || (s === pickAll() && PICK.hidden)) return 'איפה לחפש: כל הספרייה';
  const sets = (q.sets || []).map(id => pickSets().find(x => x.id === id)).filter(Boolean);
  if (sets.length && !(q.pick && (q.pick.inc || q.pick.exc))) return 'איפה לחפש: ' + sets.map(x => x.name).join(', ');
  return s.size === 1 ? 'איפה לחפש: ספר אחד' : `איפה לחפש: ${s.size.toLocaleString()} ספרים`;
}

/** The choice of the books. `on`: the search it is about when that is not the panel's (the advanced window's, which
    runs nothing until its own button), and what to do once it is made.
    @param {{ q: Reader.Search, done: () => void }} [on] */
function openCatPicker(on){
  if (!LIB.ready) { toast('הספרייה עוד נטענת'); return; }
  pickReset();
  if (!on) readSearchFormSafe();
  const q = on ? on.q : SRCH.q, all = pickAll();
  // the choice now: the books ticked in the tree (without the מאגרים) and the מאגרים ticked
  let sel;
  if (q.pick && (q.pick.inc || q.pick.exc)) sel = new Set(q.pick.inc ? q.pick.inc.filter(p => all.has(p)) : [...all].filter(p => !new Set(q.pick.exc).has(p)));
  else if (q.cats && q.cats.length && !(q.sets || []).length) sel = searchPickSet({ cats: q.cats }) || new Set(all);
  else sel = (q.sets || []).length ? new Set() : new Set(all);
  const setsOn = new Set(q.sets || []);
  const open = new Set(PICK.open || []);
  const byPath = new Map(LIB.files.map(f => [f.path, f]));
  const sets = pickSets();

  const body = openPanel('איפה לחפש', `<div class="pk">
    <div class="pkfind"><span class="pkic">${ICON('search')}</span><input id="pkQ" type="text" placeholder="הקלידו שם של ספר…" autocomplete="off" aria-label="חיפוש ספר לבחירה"><div class="pkdrop" id="pkDrop" hidden></div></div>
    <div class="pkbar"><label class="pkrow pkall"><input type="checkbox" id="pkAll"> <b>כל הספרייה</b></label><span class="grow"></span><span class="pkn" id="pkN"></span></div>
    <div class="pktree" id="pkTree" role="tree"></div>
    <div class="pksets">
      <div class="pkh">המאגרים שלך<span class="grow"></span><a href="#" id="pkMng" ${on ? 'hidden' : ''}>ניהול מאגרים</a></div>
      ${sets.length ? sets.map(s => `<label class="pkrow pkset"><input type="checkbox" data-set="${esc(s.id)}" ${setsOn.has(s.id) ? 'checked' : ''}> ${esc(s.name)} <small>(${pickSetPaths(s).length.toLocaleString()})</small></label>`).join('')
        : '<div class="pkempty">עוד לא יצרתם מאגרים משלכם. אפשר ליצור אותם בהגדרות ← ספרייה ← מאגרים, וגם מאגרים לחיפוש בלבד.</div>'}
    </div>
    <div class="row pkbtns"><button class="pbtn pri" id="pkOk">אישור</button><button class="pbtn" id="pkCancel">ביטול</button></div>
  </div>`, 'pkbody');

  const tree = $('#pkTree', body);
  const stateOf = paths => { let n = 0; for (const p of paths) if (sel.has(p)) n++; return n === 0 ? 0 : n === paths.length ? 2 : 1; };
  const rowDir = (d, depth) => {
    const paths = pickFilesUnder(d.key); if (!paths.length) return '';
    const o = open.has(d.key);
    return `<div class="pkrow pkdir ${o ? 'open' : ''}" role="treeitem" aria-expanded="${o}" style="--d:${depth}" data-key="${esc(d.key)}"><button class="pktw" data-tw="${esc(d.key)}" aria-label="${o ? 'סגירה' : 'פתיחה'}">${ICON('chev')}</button><input type="checkbox" data-dk="${esc(d.key)}"><span class="pkl" data-tw="${esc(d.key)}">${esc(d.label)}</span> <small>(${paths.length.toLocaleString()})</small></div>${o ? `<div class="pkkids">${kidsHtml(d.key, depth + 1)}</div>` : ''}`;
  };
  const rowFile = (f, depth, label) => `<label class="pkrow pkfile" role="treeitem"${label ? ` title="${esc(f.title)}"` : ''} style="--d:${depth}"><input type="checkbox" data-fp="${esc(f.path)}"> <span class="pkl">${esc(label || f.title)}</span></label>`;
  const kidsHtml = (key, depth) => { const k = key === '' ? pickTop() : pickKids(key), short = shortKids(key, k.files); return k.dirs.map(d => rowDir(d, depth)).join('') + k.files.filter(f => f.supported).map(f => rowFile(f, depth, short.get(f))).join(''); };
  // every checkbox on the screen shows the choice as it is now
  const refresh = () => {
    for (const c of $$('[data-dk]', body)) { const st = stateOf(pickFilesUnder(c.dataset.dk)); c.checked = st === 2; c.indeterminate = st === 1; }
    for (const c of $$('[data-fp]', body)) c.checked = sel.has(c.dataset.fp);
    const a = $('#pkAll', body), st = sel.size === 0 ? 0 : sel.size >= all.size ? 2 : 1; a.checked = st === 2; a.indeterminate = st === 1;
    const extra = [...setsOn].length;
    $('#pkN', body).textContent = `נבחרו ${sel.size.toLocaleString()} מתוך ${all.size.toLocaleString()} ספרים${extra ? ` · ${extra} מאגרים שלך` : ''}`;
  };
  const draw = () => { tree.innerHTML = kidsHtml('', 0); wire(); refresh(); };
  const wire = () => {
    $$('[data-tw]', tree).forEach(b => b.onclick = ev => { ev.preventDefault(); const k = b.dataset.tw; open.has(k) ? open.delete(k) : open.add(k); PICK.open = [...open]; const y = tree.scrollTop; draw(); tree.scrollTop = y; });
    $$('[data-dk]', tree).forEach(c => c.onchange = () => { const ps = pickFilesUnder(c.dataset.dk); const on = stateOf(ps) !== 2; for (const p of ps) on ? sel.add(p) : sel.delete(p); refresh(); });
    $$('[data-fp]', tree).forEach(c => c.onchange = () => { c.checked ? sel.add(c.dataset.fp) : sel.delete(c.dataset.fp); refresh(); });
  };
  $('#pkAll', body).onchange = e => { if (e.target.checked) for (const p of all) sel.add(p); else sel.clear(); refresh(); };
  $$('[data-set]', body).forEach(c => c.onchange = () => { c.checked ? setsOn.add(c.dataset.set) : setsOn.delete(c.dataset.set); refresh(); });
  $('#pkMng', body).onclick = ev => { ev.preventDefault(); closePanel(); openSettings(['lib', 'cats']); };
  $('#pkCancel', body).onclick = () => closePanel();
  $('#pkOk', body).onclick = () => {
    if (!sel.size && !setsOn.size) { toast('לא נבחר אף ספר'); return; }
    q.scope = null;   // a ready scope (92-search-basic.ts) gives way to the choice made here
    if (sel.size >= all.size && !setsOn.size) q.pick = null;
    else if (sel.size * 2 <= all.size) q.pick = { inc: [...sel] };
    else q.pick = { exc: [...all].filter(p => !sel.has(p)) };
    q.sets = setsOn.size ? [...setsOn] : null;
    q.cats = null;
    if (on) { closePanel(); on.done(); return; }
    SRCH.q = q; S.lastSearch = q; save(); closePanel(); renderSearchPage(); sbRerun();
  };

  // the box for a book's name: the books it finds, each with its checkbox (the same choice as in the tree)
  const inp = $('#pkQ', body), drop = $('#pkDrop', body);
  const nrm = s => stripAllMarks(String(s || '')).replace(/["'׳״`]/g, '').toLowerCase().trim();
  const titles = LIB.files.filter(f => f.supported).map(f => [f, nrm(f.title)]);
  const trail = f => { try { return libTrail(f).map(x => x.label).join(' › '); } catch(e) { return ''; } };
  const find = () => {
    const t = nrm(inp.value);
    if (!t) { drop.hidden = true; drop.innerHTML = ''; return; }
    const starts = [], has = [];
    for (const [f, n] of titles) { if (n.startsWith(t)) starts.push(f); else if (n.includes(t)) has.push(f); if (starts.length >= 80) break; }
    const hits = starts.concat(has).slice(0, 80);
    drop.innerHTML = hits.length ? hits.map(f => `<label class="pkrow pkhit"><input type="checkbox" data-hp="${esc(f.path)}" ${sel.has(f.path) ? 'checked' : ''}> <span class="pkl">${esc(f.title)}</span><small>${esc(trail(f))}</small></label>`).join('') : '<div class="pkempty">לא נמצא ספר בשם הזה</div>';
    drop.hidden = false;
    $$('[data-hp]', drop).forEach(c => c.onchange = () => {
      c.checked ? sel.add(c.dataset.hp) : sel.delete(c.dataset.hp);
      // the book's place in the tree opens, so the tick is seen there too
      const f = byPath.get(c.dataset.hp); if (f && c.checked) { try { for (const s of libTrail(f)) open.add(s.key); PICK.open = [...open]; } catch(e) {} draw(); }
      else refresh();
    });
  };
  inp.oninput = find;
  inp.onfocus = () => { if (inp.value) find(); };
  inp.onkeydown = e => { if (e.key === 'Escape' && !drop.hidden) { e.stopPropagation(); drop.hidden = true; } else if (e.key === 'Enter') { const c = $('[data-hp]', drop); if (c) { c.checked = !c.checked; c.onchange(new Event('change')); } } };
  body.addEventListener('mousedown', e => { if (!drop.hidden && !e.target.closest('.pkfind')) drop.hidden = true; });
  draw();
  setTimeout(() => inp.focus(), 50);
}
