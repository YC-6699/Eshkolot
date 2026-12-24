/* =====================================================================
   הכלים (the owner's request, Dec 2026): ONE list of the program's tools, TOOLS, from which both the
   menu of the button כלים and the settings section "כלים" are drawn. In the settings every tool has a
   switch (S.toolsOff = the ids turned off: such a tool is not in the menu), and inside it, as a derived
   setting, the way to that tool's own settings.
   A new tool registers itself (from its own file, after this one or before it):
     TOOLS.add({ id, icon, name, about, open: () => …,
                   settings: () => [{ name, rows }]              // its own settings, a sub-page of "כלים": groups of rows
                                                                 // (or plain rows) in the form setSections() uses; or
                   settings: { path: ['lib', 'links'] }          // its settings live elsewhere in the settings });
   TOOLS.list = all the tools, TOOLS.on(id) = whether the user left it on.
   ===================================================================== */
const TOOLS = {
  /** @type {Reader.Tool[]} */
  list: [],
  /** @param {Reader.Tool} t */
  add(t){
    if (!t || !t.id) return;
    const i = this.list.findIndex(x => x.id === t.id);
    if (i >= 0) this.list[i] = Object.assign({}, this.list[i], t); else this.list.push(t);
    if (document.body.classList.contains('set-open') && SETW.cur === 'tools') setRedraw();
  },
  on: id => !(S.toolsOff || []).includes(id),
  // a tool turned on or off; its own `toggled(on)` hears of it
  set(id, on){
    const off = new Set(S.toolsOff || []); on ? off.delete(id) : off.add(id); S.toolsOff = [...off]; save();
    const t = this.list.find(x => x.id === id); if (t && t.toggled) t.toggled(on);
    toolsPinDraw();
  },
};
if (!Array.isArray(S.toolsOff)) S.toolsOff = [];

// the tools the program has had until now (the menu of 50-frame.js, in its order)
TOOLS.add({ id: 'nb', icon: 'notebook', name: 'מחברות', about: 'מחברת לכל נושא: מקורות שאספתם מהספרים, ומה שכתבתם ביניהם', open: () => mineOpen('notebooks') });
TOOLS.add({ id: 'links', icon: 'link', name: 'קישורים בין ספרים', about: 'מפרשים, תרגומים ומהדורות של כל ספר', open: () => openOtzPanel() });
TOOLS.add({ id: 'dups', icon: 'dups', name: 'ספרים כפולים', about: 'אותו ספר ביותר ממקום אחד', open: () => go({ dups: 1 }) });
TOOLS.add({ id: 'gloss', icon: 'abc', name: 'המילון האישי', about: 'מילים ופירושים שהוספתם', open: () => openGlossary() });
TOOLS.add({ id: 'calc', icon: 'calc', name: 'חשבון ושיעורים', about: 'המרת תאריכים ושנים, גימטריה, מידות ושיעורים', open: () => calcOpen() }); // its tab and settings: 73-calc.js

// the menu under the button: only the tools turned on, and the way to this list in the settings
function toolsMenu(){
  const old = $('#toolsPop'); if (old) { old.remove(); return; }
  const btn = $('#tbTools'), r = btn.getBoundingClientRect();
  const items = TOOLS.list.filter(t => !t.download && TOOLS.on(t.id));
  const p = document.createElement('div'); p.id = 'toolsPop'; p.className = 'deskpop toolspop';
  p.innerHTML = (items.length ? items.map(t => `<button class="tlrow" data-t="${esc(t.id)}">${ICON(t.icon || 'tools')}<span><b>${esc(t.name)}</b><small>${esc(t.about || '')}</small></span></button>`).join('')
      : '<div class="tlempty">כל הכלים כבויים</div>')
    + `<button class="tlmore" id="tlSet">${ICON('settings')}<span>בחירת הכלים והגדרותיהם</span></button>`;
  document.body.appendChild(p);
  p.style.top = (r.bottom + 6) + 'px'; p.style.left = Math.max(6, r.left) + 'px';
  // a tool opens in front: the settings, if open, slide up and close (else they would cover it)
  $$('[data-t]', p).forEach(b => b.onclick = () => {
    p.remove();
    if (document.body.classList.contains('set-open')) setClose();
    items.find(t => t.id === b.dataset.t).open();
  });
  $('#tlSet', p).onclick = () => { p.remove(); openSettings('tools'); };
}
$('#tbTools').onclick = toolsMenu;

// the settings section "כלים", after ספרייה
SET_MORE.push(secs => {
  const rows = TOOLS.list.map(t => {
    // a program of its own: only the way to download it, no switch (it is in no menu)
    if (t.download) return act(t.name, t.about || '', 'הורדה', () => t.open(), { kw: 'כלי כלים תוכנה הורדה' });
    /** @type {Reader.Row} */
    const r = { kind: 'toggle', k: `tool:${t.id}`, t: t.name, d: t.about || '', kw: 'כלי כלים תפריט',
      on: () => TOOLS.on(t.id), set: v => TOOLS.set(t.id, v) };
    // settings: () => groups (or plain rows) is the short form of { groups }
    const own = t.settings;
    /** @type {Reader.ToolSettings} */
    const st = typeof own === 'function' ? { groups: () => { const g = own() || []; return /** @type {Reader.Group[]} */ (g.length && !(/** @type {Reader.Group} */ (g[0])).rows ? [{ name: '', rows: g }] : g); } } : own;
    // the small pin of the row: the tool's button of the top row (70-tools-pin.ts)
    r.extra = () => toolsPinHtml(t);
    if (st && (st.groups || st.path)) {
      r.sub = () => [st.groups
        ? page('tool-' + t.id, 'הגדרות ' + t.name, st.about || '', st.groups, st.opt || {})
        : act('הגדרות ' + t.name, st.about || '', 'פתיחה', () => openSettings(st.path))];
      r.subOn = () => TOOLS.on(t.id);
    }
    return r;
  });
  setAt(secs, 'tools/list').push(...rows);
});
{
  const st = document.createElement('style');
  st.textContent = `.toolspop .tlempty{padding:10px 14px;color:var(--muted);font-size:13px}
.toolspop .tlmore{display:flex;align-items:center;gap:8px;width:100%;border:0;border-top:1px solid var(--line);background:none;color:var(--muted);font:inherit;font-size:12.5px;padding:8px 14px;cursor:pointer;text-align:start}
.toolspop .tlmore:hover{color:var(--brand,var(--accent));background:var(--brandSoft,var(--box))}
.toolspop .tlmore svg{width:15px;height:15px}`;
  document.head.appendChild(st);
}
