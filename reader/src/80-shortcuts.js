/* =====================================================================
   קיצורי המקשים: ONE table of the program's actions (KEYS), each with its keys, and one listener that runs them.
   The user chooses the keys of every action in the settings ← קיצורי מקשים (S.keys = { action id: [keys] }, only
   what differs from the defaults). A key is named by its place on the keyboard (event.code: "KeyL", "Ctrl+Shift+KeyF"),
   so a shortcut works the same with a Hebrew and an English keyboard. As the program is used mostly without
   typing, one key alone may be a shortcut; while the user types in a box only keys with Ctrl or Alt work.
   A new action: KEYS.add({ id, g: group id, name, d?, keys: [defaults], run, when?, typing?, rep? }); every tool
   of TOOLS gets an action "tool:<id>" by itself.
   ===================================================================== */
Object.assign(ICONS, { undo: '<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5 5 0 0 1 0 10H9"/>' });
const KEYS = {
  /** @type {Reader.KeyAction[]} */
  acts: [],
  rec: null,      // the action whose keys are being chosen now
  closed: [],     // tabs closed in this run, for "reopen the closed tab"
  map: null,
  groups: [['app', 'התוכנה'], ['tabs', 'לשוניות'], ['book', 'בספר הפתוח'], ['tools', 'כלים'], ['any', 'מכל תוכנה']],
  /** @param {Reader.KeyAction} a */
  add(a){ const i = this.acts.findIndex(x => x.id === a.id); if (i >= 0) this.acts[i] = a; else this.acts.push(a); this.map = null; return a; },
  // every action, the tools' too
  all(){
    const tools = TOOLS.list.filter(t => !t.download).map(t => ({ id: 'tool:' + t.id, g: 'tools', name: t.name, keys: [], run: () => t.open(), when: () => TOOLS.on(t.id) }));
    return this.acts.concat(tools);
  },
  def: a => a.keys || [],
  of(a){ const u = S.keys && S.keys[a.id]; return Array.isArray(u) ? u : this.def(a); },
  changed(a){ return !!(S.keys && Array.isArray(S.keys[a.id])); },
  // key → action; an action whose keys the user chose comes first, so that a default of another never hides it
  index(){
    const all = this.all(), sig = all.length;
    if (this.map && this.map.sig === sig) return this.map;
    const m = new Map();
    for (const pass of [true, false]) for (const a of all) if (this.changed(a) === pass) for (const c of this.of(a)) if (!m.has(c)) m.set(c, a);
    m.sig = sig; return this.map = m;
  },
  put(a, keys){
    S.keys = S.keys || {};
    const d = this.def(a);
    if (keys && !(keys.length === d.length && keys.every((c, i) => c === d[i]))) S.keys[a.id] = keys; else delete S.keys[a.id];
    this.map = null; save();
    if (a.any) anyKeysTell();   // the helper that holds the keys from any program (87-outside.ts)
  },
};
const KEY_F = /^F\d+$/;   // F1–F12 write nothing, so they work while typing too
const KEY_ALONE = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'CapsLock', 'NumLock', 'ScrollLock', 'ContextMenu', 'Unidentified']);
// keys that stay what they are everywhere: closing, confirming, moving between buttons, and Windows' own copy and paste
const KEY_FIXED = new Set(['Escape', 'Enter', 'NumpadEnter', 'Tab', 'Shift+Tab', 'Space', 'Ctrl+KeyC', 'Ctrl+KeyV', 'Ctrl+KeyX', 'Ctrl+KeyA', 'Ctrl+KeyZ', 'Ctrl+KeyY', 'Alt+F4']);
const KEY_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Equal: '=', Minus: '−', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`',
  Space: 'רווח', NumpadAdd: '+', NumpadSubtract: '−', NumpadMultiply: '*', NumpadDivide: '/', NumpadDecimal: '.', IntlBackslash: '\\' };
function keyCombo(e){
  const c = e.code; if (!c || KEY_ALONE.has(c)) return '';
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + c;
}
// how a key is written for the user: "Ctrl + Shift + F"
function keyLabel(combo){
  if (combo === 'Shift+Equal') return '+';
  if (combo === 'Shift+Slash') return '?';
  const p = combo.split('+'), c = p.pop();
  const n = KEY_NAMES[c] || c.replace(/^Key(?=.$)/, '').replace(/^Digit(?=.$)/, '').replace(/^Numpad(?=\d$)/, '');
  return p.concat([n]).join(' + ');
}
const keyLabels = a => [...new Set(KEYS.of(a).map(keyLabel))];
/** The keys of an action as text, for a hint beside a button or a menu row ('' when it has none). */
function keysHint(id){ const a = KEYS.all().find(x => x.id === id); return a ? keyLabels(a).join(' / ') : ''; }
const keyTyping = () => { const el = document.activeElement; return !!el && (el.isContentEditable && !el.closest('[data-caret]') || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|color|file)$/.test(el.type)); };

// the one listener, before every other (window, capture): a key of an action runs it and goes no further
window.addEventListener('keydown', e => {
  if (KEYS.rec) { keysRecord(e); return; }
  if (e.isComposing) return;
  if (caretKey(e)) return;   // the caret stands in a book's text: the keys that move it are the text's (86-caret.ts)
  const combo = keyCombo(e); if (!combo) return;
  if (combo === 'Ctrl+KeyP') e.preventDefault();   // never the browser's own print window (38-print-window.ts is the only one)
  const a = KEYS.index().get(combo); if (!a) return;
  if (document.querySelector('.okdlg-bg')) return;
  if (keyTyping() && !(a.typing && (e.ctrlKey || e.metaKey || e.altKey || KEY_F.test(e.code)))) return;
  if (document.body.classList.contains('set-open') && a.id !== 'settings') return;
  if (!toolSheetKey(a.id)) return;   // a tool's sheet is over the page (72-tool-sheet.ts)
  // in the split view's pane the keys of the tabs are the window's (its listener on this frame, below): only back and forward are the pane's own
  // (and so is the full screen)
  if (WIN.split && (a.id === 'present' || a.g === 'tabs' && a.id !== 'back' && a.id !== 'fwd')) return;
  if (a.when && !a.when()) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.repeat && !a.rep) return;
  a.run(e);
}, true);
// a page shown inside the window (the files search, a tool's page) keeps the keyboard while it has the
// focus: the keys of the tabs (Ctrl/Alt with a key: next / previous tab, new, close, back…) still work
// there, and Ctrl+Tab never moves the focus out of the program instead; and so does the full screen's key
document.addEventListener('load', ev => {
  const f = ev.target; if (!f || f.tagName !== 'IFRAME') return;
  let w; try { w = f.contentWindow; if (!w || !w.document || w.KEYS_FRAME) return; w.KEYS_FRAME = 1; } catch(_) { return; } // another origin
  w.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey || e.altKey || KEY_F.test(e.code)) || KEYS.rec || e.isComposing) return;
    if (keyCombo(e) === 'Ctrl+KeyP') e.preventDefault();
    const a = KEYS.index().get(keyCombo(e)); if (!a || a.g !== 'tabs' && a.id !== 'present') return;
    if (document.querySelector('.okdlg-bg') || document.body.classList.contains('set-open')) return;
    if (a.when && !a.when()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat && !a.rep) return;
    a.run(e);
  }, true);
}, true);

/* ---------- the actions ---------- */
{
  const book = () => ST.bookId != null;
  // a book, or a comparison of books, whose texts go on together (86-compare-tool.ts)
  const unit = () => book() || (!!cmptHere() && !!CMPT.step);
  const sideShow = v => { if (document.body.classList.contains('set-open')) setClose(); S.side = 'lib'; S.sideView = v; save(); frameApply(); if (v === 'tree') $('#libfilter').focus(); else sideDraw(); };
  // next / previous, and round from the last tab to the first and back, as in Chrome
  const tabTo = d => {
    const n = (S.tabs || []).length; if (n < 2) return;
    const i = ((+S.tabIdx || 0) + d + n) % n, t = $(`#tabs .tab[data-t="${i}"]`);
    if (t) t.click(); else { S.tabIdx = i; save(); ST.hl = null; go(S.tabs[i].params || {}); }
  };
  const selIn = () => { const si = selInfo(), an = window.getSelection().anchorNode; return si && an && an.parentElement && an.parentElement.closest('#view') ? si : null; };
  const A = (id, g, name, keys, run, o = {}) => KEYS.add(Object.assign({ id, g, name, keys, run }, o));
  A('lib', 'app', 'הספרייה, עם הסינון לפי שם', ['KeyL'], () => sideShow('tree'));
  A('search', 'app', 'חיפוש בכל הספרייה', ['Ctrl+Shift+KeyF'], () => go({ search: 1 }), { typing: true });
  A('base', 'app', 'ספרי יסוד', ['KeyG'], () => $('#tbBase').click());
  A('hist', 'app', 'היסטוריה', [], () => sideShow('hist'));
  A('favs', 'app', 'מועדפים וסימניות', [], () => sideShow('fav'));
  A('desks', 'app', 'שולחנות עבודה', [], () => deskMenu(), { when: () => !!$('#tbDesk') });
  A('toolsMenu', 'app', 'תפריט הכלים', [], () => toolsMenu());
  A('settings', 'app', 'הגדרות', ['Ctrl+Comma'], () => $('#tbSet').click(), { typing: true });
  A('feedback', 'app', 'כתבו לנו', [], () => $('#tbFeed').click(), { when: () => !!$('#tbFeed') });
  A('guide', 'app', 'המדריך לתוכנה', ['F1'], () => go({ guide: 1 }));
  A('present', 'app', 'מסך מלא', ['F11'], () => togglePresent(), { typing: true });
  A('keys', 'app', 'רשימת קיצורי המקשים', ['Shift+Slash'], () => openSettings('keys'));

  A('newtab', 'tabs', 'לשונית חדשה', ['Ctrl+KeyT'], () => openInNewTab({}), { typing: true });
  // the last tab too, as its ✕ does: a new home tab takes its place (only a lone home tab is left alone); a pinned one at a second press (59-tabs-more.ts)
  A('closetab', 'tabs', 'סגירת הלשונית', ['Ctrl+KeyW'], () => tabCloseKey(), { d: 'לשונית מוצמדת: בלחיצה שנייה', typing: true, when: () => (S.tabs || []).length > 1 || Object.keys((S.tabs || [])[S.tabIdx]?.params || {}).length > 0 });
  A('reopen', 'tabs', 'פתיחה מחדש של הלשונית האחרונה שנסגרה', ['Ctrl+Shift+KeyT'], () => keysReopen(), { typing: true });
  A('closeall', 'tabs', 'סגירת כל הלשוניות', [], () => keysCloseAll());
  A('tabnext', 'tabs', 'הלשונית הבאה', ['Ctrl+Tab'], () => tabTo(1), { typing: true, rep: true });
  A('tabprev', 'tabs', 'הלשונית הקודמת', ['Ctrl+Shift+Tab'], () => tabTo(-1), { typing: true, rep: true });
  A('back', 'tabs', 'חזרה למקום הקודם', ['Alt+ArrowRight'], () => tabGo(-1), { typing: true, rep: true });
  A('fwd', 'tabs', 'קדימה, אחרי חזרה', ['Alt+ArrowLeft'], () => tabGo(1), { typing: true, rep: true });

  A('next', 'book', 'הפרק (הדף) הבא', ['ArrowLeft'], () => cmptHere() && CMPT.step ? CMPT.step(1) : stepUnit(1), { when: unit, rep: true });
  A('prev', 'book', 'הפרק (הדף) הקודם', ['ArrowRight'], () => cmptHere() && CMPT.step ? CMPT.step(-1) : stepUnit(-1), { when: unit, rep: true });
  A('vnext', 'book', 'הפסוק הבא', ['ArrowDown'], () => stepVerse(1), { d: 'בתצוגת הטקסט עם המפרשים', when: () => book() && !!$('#mg2'), rep: true });
  A('vprev', 'book', 'הפסוק הקודם', ['ArrowUp'], () => stepVerse(-1), { d: 'בתצוגת הטקסט עם המפרשים', when: () => book() && !!$('#mg2'), rep: true });
  A('booknext', 'book', 'הספר הבא', ['Ctrl+ArrowLeft'], () => stepBook(1), { d: 'בראשית ← שמות, ברכות ← פאה', when: book });
  A('bookprev', 'book', 'הספר הקודם', ['Ctrl+ArrowRight'], () => stepBook(-1), { when: book });
  A('parent', 'book', 'חזרה לספר הראשי', ['KeyM'], () => $('#bParent').click(), { d: 'מתוך פירוש', when: () => !!$('#bParent') });
  A('toc', 'book', 'תוכן העניינים', [], () => $('#bToc').click(), { when: () => book() && !!$('#bToc') });
  A('find', 'book', 'חיפוש בדף', ['Ctrl+KeyF'], () => findOpen(), { d: 'סרגל קטן מעל הדף, בכל לשונית', typing: true });
  A('bookmark', 'book', 'הוספת סימניה', ['KeyB'], () => addBookmark(), { when: book });
  A('copysrc', 'book', 'העתקה עם מקור', ['Ctrl+Alt+KeyC'], () => { $('#ctx').style.display = 'none'; ctxCopySrc(selIn()); }, { d: 'של הטקסט המסומן', when: () => !!selIn() });
  A('zoomin', 'book', 'הגדלת הכתב', ['Equal', 'Shift+Equal', 'NumpadAdd'], () => $('#bZoomIn').click(), { rep: true });
  A('zoomout', 'book', 'הקטנת הכתב', ['Minus', 'NumpadSubtract'], () => $('#bZoomOut').click(), { rep: true });
  A('print', 'book', 'הדפסה', ['Ctrl+KeyP'], () => printHere(), { d: 'מה שמוצג עכשיו: ספר, תוצאות חיפוש או כלי', typing: true });
}

/* ---------- closed tabs: kept while the program runs, so the last one can be opened again ---------- */
function keysKeepTab(t){
  if (!t || !t.params || !Object.keys(t.params).length) return;
  KEYS.closed.push(JSON.parse(JSON.stringify(t))); if (KEYS.closed.length > 25) KEYS.closed.shift();
}
function keysReopen(){
  const t = KEYS.closed.pop(); if (!t) { toast('אין לשונית סגורה לפתוח'); return; }
  S.tabs = S.tabs || []; S.tabs.push(t); S.tabIdx = S.tabs.length - 1; save(); ST.hl = null; go(t.params);
}
// every tab but the pinned ones (59-tabs-more.ts), and a new home tab after them
function keysCloseAll(){
  const pins = (S.tabs || []).filter(t => t.pin);
  for (const t of S.tabs || []) if (!t.pin) keysKeepTab(t);
  S.tabs = [...pins, { params: {} }]; S.tabIdx = pins.length; save(); ST.hl = null; go({});
}

/* ---------- choosing keys, in the settings ---------- */
function keysRecord(e){
  e.preventDefault(); e.stopImmediatePropagation();
  const a = KEYS.all().find(x => x.id === KEYS.rec); if (!a) { KEYS.rec = null; return; }
  const mods = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
  if (e.code === 'Escape') { KEYS.rec = null; setRedraw(); return; }
  if ((e.code === 'Backspace' || e.code === 'Delete') && !mods) { KEYS.rec = null; KEYS.put(a, []); setRedraw(); return; }
  const combo = keyCombo(e); if (!combo) return;   // Ctrl, Alt or Shift alone: the key itself is still to come
  if (KEY_FIXED.has(combo)) { toast(`${keyLabel(combo)} שמור לשימוש קבוע, ואי אפשר לבחור בו`); return; }
  const why = a.any ? anyKeyWhy(combo) : ''; if (why) { toast(why, 6000); return; }
  KEYS.rec = null; keysAssign(a, combo);
}
async function keysAssign(a, combo){
  const other = KEYS.all().find(x => x !== a && x.id !== a.id && KEYS.of(x).includes(combo));
  if (other) {
    setRedraw();
    if (!await okConfirm(`${keyLabel(combo)} כבר משמש ל"${other.name}". להעביר אותו ל"${a.name}"?`, { ok: 'העברה' })) return;
    KEYS.put(other, KEYS.of(other).filter(c => c !== combo));
  }
  KEYS.put(a, [combo]); setRedraw();
}
// back to the defaults: a default key that another action took meanwhile stays with it
function keysReset(a){
  const taken = c => KEYS.all().some(x => x.id !== a.id && KEYS.changed(x) && KEYS.of(x).includes(c));
  KEYS.put(a, KEYS.def(a).filter(c => !taken(c)));
}
// a click elsewhere stops the choosing
document.addEventListener('mousedown', e => { if (KEYS.rec && !e.target.closest('.keybtn.rec')) { KEYS.rec = null; if ($('#okSet')) setRedraw(); } }, true);

function keysCtlHtml(a){
  const rec = KEYS.rec === a.id, ls = keyLabels(a);
  const inner = rec ? '<span class="keywait">הקישו את המקש או הצירוף…</span>' : ls.length ? ls.map(l => `<kbd dir="ltr">${esc(l)}</kbd>`).join('') : '<span class="keynone">בלי קיצור</span>';
  const note = a.any ? anyKeyNote(a.id) : '';
  return `<div class="keyctl">${note ? `<span class="keytaken">${note}</span>` : ''}<button class="keybtn${rec ? ' rec' : ''}" data-key="${esc(a.id)}" title="לחיצה, ואז המקש הרצוי" aria-label="הקיצור של ${esc(a.name)}">${inner}</button>`
    + `<button class="keyrst" data-keyrst="${esc(a.id)}" title="חזרה לקיצור הרגיל" aria-label="חזרה לקיצור הרגיל של ${esc(a.name)}" ${KEYS.changed(a) ? '' : 'disabled'}>${ICON('undo')}</button></div>`;
}
function keysWire(el, a){
  $('.keybtn', el).onclick = () => { KEYS.rec = KEYS.rec === a.id ? null : a.id; setRedraw(); };
  $('.keyrst', el).onclick = () => { KEYS.rec = null; keysReset(a); setRedraw(); };
}
/** The groups of the settings section קיצורי מקשים (39-settings.js).
    @returns {Reader.Group[]} */
/** the parts of the category קיצורי מקשים: a part for each group of actions, and the keys that cannot be chosen
    @returns {Reader.Part[]} */
function keysParts(){
  const all = KEYS.all();
  const row = a => Object.assign(htm(a.name, a.d || '', () => keysCtlHtml(a), el => keysWire(el, a)), { kw: 'קיצור מקש מקלדת ' + keyLabels(a).join(' ') });
  /** @type {Reader.Part[]} */
  const out = [];
  for (const [g, name] of KEYS.groups) { const rows = all.filter(a => a.g === g).map(row); if (rows.length) out.push({ id: 'k-' + g, name, groups: [Object.assign({ name: '', rows }, g === 'any' ? { note: 'פועלים מכל תוכנה, גם כשהתוכנה סגורה. בוחרים שניים מהמקשים Ctrl, Alt ו־Shift, ואות או ספרה.' } : {})] }); }
  out.push({ id: 'fixed', name: 'קבועים', groups: [{ name: '', note: 'אלה אינם ניתנים לשינוי.', rows: [Object.assign(htm('', '', () => `<table class="keyfix">
    <tr><td><kbd dir="ltr">Esc</kbd></td><td>סגירת חלון, חלונית או ההגדרות</td></tr>
    <tr><td><kbd dir="ltr">Ctrl + C</kbd></td><td>העתקת הטקסט המסומן (כפי שנקבע בהגדרות ← העתקה וסימון)</td></tr>
    <tr><td><kbd dir="ltr">Ctrl</kbd> + לחיצה</td><td>על ספר ברשימה או על הפניה: פתיחה בלשונית חדשה</td></tr>
    <tr><td>לחצן האמצע של העכבר</td><td>על לשונית: סגירה</td></tr>
    <tr><td>לחצני "אחורה" ו"קדימה" של העכבר</td><td>חזרה למקום הקודם, וקדימה</td></tr>
    <tr><td>סימון מילים, או לחיצה ימנית</td><td>התפריט: העתקה עם מקור, סימניה, הזרחה, חיפוש, מילון</td></tr>
    <tr><td>לחיצה כפולה על מילה</td><td>מילון (אם הופעל בהגדרות ← העתקה וסימון)</td></tr>
    <tr><td>בספר PDF: <kbd dir="ltr">Ctrl + 0</kbd> <kbd dir="ltr">Ctrl + 1</kbd> <kbd dir="ltr">Ctrl + 2</kbd></td><td>עמוד שלם, הגודל האמיתי, רוחב העמוד</td></tr>
    <tr><td>בספר PDF: <kbd dir="ltr">Ctrl + =</kbd> <kbd dir="ltr">Ctrl + −</kbd></td><td>הגדלה והקטנה (עם Shift: סיבוב הדף)</td></tr>
    <tr><td>בספר PDF: <kbd dir="ltr">Home</kbd> <kbd dir="ltr">End</kbd></td><td>העמוד הראשון, העמוד האחרון</td></tr>
  </table>`), { wideRow: true })] }] });
  return out;
}
// "back to the usual" of the whole category (false = nothing was done)
async function keysResetAll(){
  if (!Object.keys(S.keys || {}).length) { toast('הקיצורים כבר כמו בהתחלה'); return false; }
  if (!await okConfirm('להחזיר את כל קיצורי המקשים לקיצורים הרגילים?', { ok: 'איפוס' })) return false;
  S.keys = {}; KEYS.map = null; anyKeysTell();
}
SET_MORE.push(secs => {
  const sec = secs.find(s => s.id === 'keys'); if (!sec) return;
  sec.subs = keysParts();
  sec.flat = true;   // one list under the groups' names: a key taken from another action is seen moving
  sec.note = 'לוחצים על קיצור ומקישים את המקש החדש. גם מקש אחד לבדו יכול להיות קיצור. Esc מבטל, ו־Delete משאיר את הפעולה בלי קיצור.';
  sec.reset = keysResetAll; sec.resetName = 'איפוס כל הקיצורים';
});
{
  const st = document.createElement('style');
  st.textContent = `
.keyctl{display:flex;align-items:center;gap:6px}
.keybtn{display:flex;align-items:center;gap:5px;min-width:150px;min-height:34px;justify-content:center;padding:4px 10px;border:1px solid var(--line);border-radius:8px;background:var(--box);color:var(--ink);cursor:pointer;font-family:inherit;font-size:13px}
.keybtn:hover{border-color:var(--muted)}
.keybtn.rec{border-color:var(--brand);box-shadow:0 0 0 2px var(--brandSoft);color:var(--brand)}
.keybtn kbd,.keyfix kbd{font-family:inherit;font-size:12.5px;padding:2px 8px;border:1px solid var(--line);border-bottom-width:2px;border-radius:6px;background:var(--bg);color:var(--ink);white-space:nowrap}
.keytaken{color:var(--muted);font-size:12.5px}
.keynone{color:var(--muted)}
.keyrst{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:8px;background:none;color:var(--muted);cursor:pointer}
.keyrst:hover{background:var(--brandSoft);color:var(--brand)}
.keyrst[disabled]{visibility:hidden}
.keyrst svg{width:16px;height:16px}
.keyfix{width:100%;border-collapse:collapse;font-size:13.5px}
.keyfix td{padding:7px 6px;border-bottom:1px solid var(--line);line-height:1.9}
.keyfix tr:last-child td{border-bottom:0}
.keyfix td:first-child{white-space:nowrap;width:1%;padding-inline-end:24px}`;
  document.head.appendChild(st);
}
