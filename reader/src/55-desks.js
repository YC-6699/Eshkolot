/* =====================================================================
   שולחנות עבודה: כל שולחן שומר את הלשוניות שלו ואת מה שפתוח וסגור ברשימת הספרים.
   לחיצה על שולחן מחליפה אליו (והקודם נשמר כמו שהוא); עריכת שם, סגירה, שולחן חדש,
   ופתיחה בחלון חדש: עוד עותק מלא של התוכנה על אותו שולחן.
   ===================================================================== */
Object.assign(ICONS, {
  newWin: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/>',
  deskAdd: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M7 20h10M12 16v4"/><path d="M12 7v6M9 10h6"/>',
});
// the window this copy of the program runs in, and the desk it shows
const WIN = (() => {
  const q = new URLSearchParams(location.search);
  let label = 'main';
  try { label = window.__TAURI_INTERNALS__.metadata.currentWindow.label || 'main'; } catch(e) {}
  // the pane of the split view (57-split-view.ts) is another copy too: it keeps no desk and runs nothing in the background
  const split = q.get('split') === '1';
  return { label, desk: q.get('ws') || null, other: !!q.get('ws') || split, split, splitReady: false };
})();
if (!Array.isArray(S.desks) || !S.desks.length) { S.desks = [{ id: 'd1', name: 'שולחן א' }]; S.deskCur = 'd1'; }
if (!S.desks.some(d => d.id === S.deskCur)) S.deskCur = S.desks[0].id;
function deskMine(){ return WIN.desk || S.deskCur; }
// a copy of the program on another desk keeps its tabs in that desk only, and never writes over the others'
if (WIN.other) {
  const d = S.desks.find(x => x.id === WIN.desk);
  if (d) { S.tabs = d.tabs && d.tabs.length ? d.tabs : [{ params: {} }]; S.tabIdx = d.tabIdx || 0; openDirs.clear(); (d.open || []).forEach(k => openDirs.add(k)); }
}
function deskKeep(){
  const d = S.desks.find(x => x.id === deskMine()); if (!d) return;
  d.tabs = JSON.parse(JSON.stringify(S.tabs || [])); d.tabIdx = S.tabIdx || 0; d.open = [...openDirs];
}
// a save keeps this window's desk and what the other windows wrote meanwhile (save, 01-core.js); true = it was written here
SAVE.write.push(() => {
  if (WIN.split) return splitSave();   // the split view's pane: what changed goes to the window, which saves it (57-split-view.ts)
  try {
    deskKeep();
    // what the other windows wrote meanwhile stays: their desks, and (in a second window) the main window's tabs
    const st = JSON.parse(localStorage.getItem('ohalei-kedem') || '{}');
    if (Array.isArray(st.desks)) {
      const mine = deskMine(), my = S.desks.find(d => d.id === mine);
      const others = new Map(st.desks.map(d => [d.id, d]));
      if (WIN.other) {
        // a second window writes only its own desk (and the shared settings), never the main window's tabs
        st.desks = st.desks.map(o => o.id === mine && my ? my : o); if (my && !others.has(mine)) st.desks.push(my);
        S.desks = st.desks;
        for (const [k, v] of Object.entries(S)) if (!['tabs', 'tabIdx', 'deskCur', 'desks'].includes(k)) st[k] = v;
        localStorage.setItem('ohalei-kedem', JSON.stringify(st)); return true;
      }
      // the main window keeps what a second window wrote into its desk
      for (const d of S.desks) { const o = others.get(d.id); if (d.id !== mine && o && o.tabs) { d.tabs = o.tabs; d.tabIdx = o.tabIdx; d.open = o.open; } }
    }
  } catch(e) {}
  return false;
});
// every save of the window reaches the pane of the split view too (57-split-view.ts)
SAVE.after.push(() => { if (!WIN.split) splitShareDown(); });
function deskSwitch(id){
  if (id === deskMine()) return;
  if (WIN.other) { toast('בחלון הזה פתוח שולחן אחר; אפשר לעבור אליו בחלון הראשי'); return; }
  deskKeep();
  const d = S.desks.find(x => x.id === id); if (!d) return;
  S.deskCur = id;
  S.tabs = d.tabs && d.tabs.length ? JSON.parse(JSON.stringify(d.tabs)) : [{ params: {} }];
  S.tabIdx = Math.min(d.tabIdx || 0, S.tabs.length - 1);
  openDirs.clear(); (d.open || []).forEach(k => openDirs.add(k)); localStorage.setItem('ok-open', JSON.stringify([...openDirs]));
  save(); drawTree(); deskName(); drawTabs();
  ST.hl = null; go(S.tabs[S.tabIdx].params || {});
}
function deskNew(){
  deskKeep();
  const letters = 'אבגדהוזחטיכלמנסעפצקרשת';
  let n = S.desks.length; let name; do { name = 'שולחן ' + (letters[n] || (n + 1)); n++; } while (S.desks.some(d => d.name === name));
  const id = 'd' + Date.now().toString(36);
  S.desks.push({ id, name, tabs: [{ params: {} }], tabIdx: 0, open: [] });
  save(); deskSwitch(id); return id;
}
function deskClose(id){
  if (S.desks.length < 2) { toast('זהו השולחן היחיד'); return; }
  const i = S.desks.findIndex(d => d.id === id); if (i < 0) return;
  const wasCur = id === deskMine();
  if (wasCur) deskSwitch(S.desks[i ? i - 1 : 1].id);
  S.desks.splice(S.desks.findIndex(d => d.id === id), 1); save(); deskName();
}
async function deskWindow(id){
  const T = FRAME.T;
  if (!T) { window.open(location.pathname + '?desk=1&ws=' + encodeURIComponent(id), '_blank'); return; }
  deskKeep(); save();
  const label = 'desk-' + id.replace(/[^a-zA-Z0-9]/g, '') + '-' + Date.now().toString(36);
  const d = S.desks.find(x => x.id === id);
  try {
    await T.invoke('plugin:webview|create_webview_window', { options: { label, url: 'index.html?desk=1&ws=' + encodeURIComponent(id), title: (d ? d.name + ' · ' : '') + '@@APP_NAME@@', width: 1280, height: 820, decorations: false, center: true, focus: true, zoomHotkeysEnabled: true } });
  } catch(e) { toast('לא ניתן לפתוח חלון חדש: ' + (e.message || e), 6000); }
}
function deskName(){
  const d = S.desks.find(x => x.id === deskMine());
  const el = $('#tbDeskName'); if (el) el.textContent = S.desks.length > 1 || WIN.other ? (d ? d.name : 'שולחנות עבודה') : 'שולחנות עבודה';
}
function deskMenu(){
  if ($('#deskPop')) { $('#deskPop').remove(); return; }
  const btn = $('#tbDesk'); const r = btn.getBoundingClientRect();
  const p = document.createElement('div'); p.id = 'deskPop'; p.className = 'deskpop';
  p.style.top = Math.round(r.bottom + 6) + 'px'; p.style.right = Math.round(window.innerWidth - r.right) + 'px';
  const draw = (editId) => {
    const mine = deskMine();
    p.innerHTML = S.desks.map(d => `<div class="dkrow ${d.id === mine ? 'on' : ''}" data-id="${d.id}">
        ${editId === d.id ? `<input class="dkin" value="${esc(d.name)}" maxlength="40">` : `<button class="dkname" data-go="${d.id}">${ICON('desks')}<span>${esc(d.name)}</span>${d.tabs && d.tabs.length ? `<small>${d.tabs.length === 1 ? "לשונית אחת" : d.tabs.length + " לשוניות"}</small>` : ''}</button>`}
        <button class="dkb" data-ed="${d.id}" title="שינוי השם">${ICON('pen')}</button>
        <button class="dkb" data-win="${d.id}" title="פתיחה בחלון חדש">${ICON('newWin')}</button>
        <button class="dkb" data-x="${d.id}" title="סגירת השולחן" ${S.desks.length < 2 ? 'disabled' : ''}>${ICON('close')}</button>
      </div>`).join('') + `<button class="dknew" id="dkNew">${ICON('deskAdd')}<span>שולחן חדש</span></button>`;
    $$('[data-go]', p).forEach(x => x.onclick = () => { p.remove(); deskSwitch(x.dataset.go); });
    $$('[data-ed]', p).forEach(x => x.onclick = () => draw(x.dataset.ed));
    $$('[data-win]', p).forEach(x => x.onclick = () => { p.remove(); deskWindow(x.dataset.win); });
    $$('[data-x]', p).forEach(x => x.onclick = () => { deskClose(x.dataset.x); draw(); });
    $('#dkNew', p).onclick = () => { p.remove(); deskNew(); };
    const inp = $('.dkin', p);
    if (inp) {
      inp.focus(); inp.select();
      const done = ok => { const d = S.desks.find(x => x.id === editId); const v = inp.value.trim(); if (ok && d && v) { d.name = v; save(); deskName(); } draw(); };
      inp.onkeydown = e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      inp.onblur = () => done(true);
    }
  };
  draw(); document.body.appendChild(p);
}
document.addEventListener('mousedown', e => { const p = $('#deskPop'); if (p && !e.target.closest('#deskPop') && !e.target.closest('#tbDesk')) p.remove(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#deskPop') && !e.target.closest('#deskPop')) { e.stopPropagation(); $('#deskPop').remove(); } }, true);
$('#tbDesk').onclick = deskMenu;
deskName();
// the window's own buttons act on this window (a second window is not "main")
if (WIN.label !== 'main' && FRAME.T) {
  const w = cmd => FRAME.T.invoke('plugin:window|' + cmd, { label: WIN.label }).catch(() => {});
  const wm = $('#wMin'), wx = $('#wMax'), wc = $('#wClose');
  if (wm) wm.onclick = () => w('minimize'); if (wx) wx.onclick = () => w('toggle_maximize'); if (wc) wc.onclick = () => w('close');
  const g = $('#topgrow');
  if (g) { const n = g.cloneNode(true); g.replaceWith(n); n.addEventListener('mousedown', e => { if (e.button === 0 && e.detail === 1) w('start_dragging'); }); n.addEventListener('dblclick', () => w('toggle_maximize')); }
}
