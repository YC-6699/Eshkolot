/* =====================================================================
   עיצוב נקי: שורה עליונה אחת (סמל, ניווט, לשוניות, מעבר למקום, כפתורי החלון),
   סרגל צד עם סמלים בקו דק, וערכות נושא.  הסגנון עצמו ב־reader/design.css.
   ===================================================================== */
const DARK_THEMES = new Set(['dark', 'brown', 'navy']);
// the new look starts in the light theme; a theme the user chose stays
if (!S.v6) { S.v6 = 1; if (!S.theme || S.theme === 'light') S.theme = 'clear'; save(); }
ICONS.folderSearch = '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3"/><path d="M3 6v12a2 2 0 0 0 2 2h6"/><circle cx="17" cy="16" r="3"/><path d="m21 20-1.8-1.8"/>';

// one row at the top
(function(){
  const top = $('#top'), tabs = $('#tabs');
  const T = DESK.T || null;
  const icon = (id, name, title) => { const b = $('#' + id); if (!b) return; b.innerHTML = ICON(name); if (title) b.title = title; b.setAttribute('aria-label', b.title || ''); };
  icon('bLib', 'sidebar', 'הצג/הסתר את רשימת הספרים');
  icon('bBack', 'prev', 'אחורה (Alt+→)');
  icon('bFwd', 'next', 'קדימה (Alt+←)');
  icon('bSearch', 'search', 'חיפוש בכל הספרייה (Ctrl+Shift+F)');
  icon('bHelp', 'help', 'קיצורי מקלדת ועזרה');
  $('#bFwd').after(tabs);
  $('#refbox').placeholder = 'מעבר למקום או לספר…';
  const lc = $('#libCats'); if (lc) { lc.innerHTML = ICON('settings'); lc.title = 'ניהול מאגרים'; }

  if (!T) return;
  // the program draws the window's own buttons (the window has no system title bar)
  const box = document.createElement('div'); box.id = 'winctl';
  box.innerHTML = `<button id="wMin" title="מזעור">${ICON('minimize')}</button><button id="wMax" title="הגדלה">${ICON('maximize')}</button><button id="wClose" title="סגירה">${ICON('close')}</button>`;
  top.appendChild(box);
  const w = (cmd) => T.invoke('plugin:window|' + cmd, { label: 'main' });
  $('#wMin').onclick = () => w('minimize').catch(() => {});
  $('#wMax').onclick = () => w('toggle_maximize').catch(() => {});
  $('#wClose').onclick = () => w('close').catch(() => {});
  // the empty parts of the top row move the window (only they: a tab, a button or the box never start a drag)
  const empty = e => e.target === top || e.target === tabs;
  top.addEventListener('mousedown', e => { if (e.button === 0 && empty(e) && e.detail === 1) w('start_dragging').catch(() => {}); });
  top.addEventListener('dblclick', e => { if (empty(e)) w('toggle_maximize').catch(() => {}); });
  const sync = async () => { try { const m = await w('is_maximized'); $('#wMax').innerHTML = ICON(m ? 'restore' : 'maximize'); $('#wMax').title = m ? 'שחזור' : 'הגדלה'; } catch(e) {} };
  window.addEventListener('resize', () => { clearTimeout(sync.t); sync.t = setTimeout(sync, 120); });
  sync();
})();


// the design styles come last, after every style the other parts added
document.head.appendChild($('#designcss'));
