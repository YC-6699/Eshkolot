/* =====================================================================
   חלוקה פנימית לפי סדר "על התורה" (רק בתוכנה – הקבצים לא זזים).
   התיקייה "מכון תורת הגאונים" מוצגת כמו שהיא, בלי חלוקה מחדש.
   ===================================================================== */
const MACHON = 'מכון תורת הגאונים';
const ERA_SUB = new Set(['מפרשי המקרא', 'מפרשי התלמוד', 'הלכה', 'שו"ת', 'מחשבה ומוסר', 'קבלה וחסידות', 'תפילה ופיוט', 'ערבית־יהודית']);
/** @param {Reader.Book} f */
function catSubOf(f, c){
  if (c === 'מקרא') { const d = f.dirs.slice().reverse().find(x => /^(תורה|נביאים|כתובים|חמשה חומשי תורה)$/.test(x)); if (d) return d === 'חמשה חומשי תורה' ? 'תורה' : d; }
  if (ERA_SUB.has(c)) { const d = dateInfo(f); if (d && d.y1 != null) { const e = eraOf(d, f); if (['גאונים', 'ראשונים', 'אחרונים', 'מחברי זמננו'].includes(e)) return e; } }
  return f.dirs[f.dirs.length - 1] || '';
}
const SUB_ORDER = ['תורה', 'נביאים', 'כתובים', 'גאונים', 'ראשונים', 'אחרונים', 'מחברי זמננו'];
/* The library's list as a tree of sections (the side panel in the mode S.treeMode 'cat'), part by part, each in its own file:
   the packs' own tree, and after it the user's folders by the fixed sections (catTreePacks, 41-packs.js → catTreeFolders, below);
   the user's books of a section the library has, inside that section (catTreeOwn, 61-own-sections.js, which draws the two above);
   the user's own מאגרים as sections, and the top sections in the user's order (catTreeSets, catTreeTopOrder: 61-settings-moved.js). */
function drawCatTree(){
  catTreeOwn();
  catTreeSets();
  catTreeTopOrder();
}
function catTreeFolders(){
  const tree = $('#tree'); const cats = catOrder().filter(c => !c.hidden);
  const by = new Map();
  for (const f of LIB.files) { if (!f.supported) continue; const c = categoryOf(f); if (c === MACHON) continue; if (!by.has(c)) by.set(c, new Map()); const sub = catSubOf(f, c); const m = by.get(c); if (!m.has(sub)) m.set(sub, []); m.get(sub).push(f); }
  let h = '';
  // the institute's folder, exactly as it is on the disk
  const mroot = LIB.tree && LIB.tree.dirs.get(MACHON);
  if (mroot && !(cats.find(c => c.name === MACHON) || {}).hidden) {
    const cnt = n => n.files.filter(f => f.supported).length + [...n.dirs.values()].reduce((a, d) => a + cnt(d), 0);
    const rec = n => { let x = ''; for (const d of [...n.dirs.values()].sort((a, b) => a.name.localeCompare(b.name, 'he'))) { const o = openDirs.has(d.path); x += `<div class="tn dir ${o ? 'open' : ''}" data-dir="${esc(d.path)}">${esc(d.name)} <span class="badge">${cnt(d)}</span></div>`; if (o) x += `<div class="kids">${rec(d)}</div>`; } for (const f of n.files.filter(f => f.supported).sort((a, b) => a.name.localeCompare(b.name, 'he', { numeric: true }))) x += fileNode(f); return x; };
    const o = openDirs.has(mroot.path);
    h += `<div class="tn dir cat ${o ? 'open' : ''}" data-dir="${esc(mroot.path)}">${esc(MACHON)} <span class="badge">${cnt(mroot)}</span></div>`;
    if (o) h += `<div class="kids">${rec(mroot)}</div>`;
  }
  for (const c of cats) {
    if (c.name === MACHON) continue;
    const m = by.get(c.name); if (!m) continue;
    const key = 'cat:' + c.name; const open = openDirs.has(key); let n = 0; for (const a of m.values()) n += a.length;
    h += `<div class="tn dir cat ${open ? 'open' : ''}" data-dir="${esc(key)}">${esc(c.name)} <span class="badge">${n}</span></div>`;
    if (!open) continue;
    h += '<div class="kids">';
    const subs = [...m.keys()].sort((a, b) => { const ia = SUB_ORDER.indexOf(a), ib = SUB_ORDER.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'he'); });
    for (const sb of subs) {
      const files = m.get(sb).sort((a, b) => chronoKey(a) - chronoKey(b) || a.name.localeCompare(b.name, 'he', { numeric: true }));
      if (subs.length > 1 && files.length > 1) { const k2 = key + '/' + sb; const o2 = openDirs.has(k2); h += `<div class="tn dir ${o2 ? 'open' : ''}" data-dir="${esc(k2)}">${esc(sb || 'שונות')} <span class="badge">${files.length}</span></div>`; if (o2) h += `<div class="kids">${files.map(f => fileNode(f)).join('')}</div>`; }
      else h += files.map(f => fileNode(f)).join('');
    }
    h += '</div>';
  }
  tree.innerHTML = h || '<div class="empty" style="padding:10px">אין ספרים</div>';
}
// a section's name was written with the mark ״ until Dec 2026: what the user chose for it stays his
{
  const was = 'שו״ת', now = 'שו"ת', to = l => (l || []).map(n => n === was ? now : n);
  if (JSON.stringify([S.cats, S.catMap, S.topSec]).includes(was)) {
    for (const c of S.cats || []) if (c.name === was) c.name = now;
    for (const p in S.catMap || {}) if (S.catMap[p] === was) S.catMap[p] = now;
    if (S.topSec) S.topSec = { order: to(S.topSec.order), hide: to(S.topSec.hide) };
    save();
  }
}
// the order of the categories changed: start from the new order once (hidden flags and the user's own assignments are kept)
if (S.catsV !== 2) { const hid = new Set((S.cats || []).filter(c => c.hidden).map(c => c.name)); S.cats = CAT_DEFAULT.map(n => ({ name: n, hidden: hid.has(n) || undefined })); S.catsV = 2; save(); }


