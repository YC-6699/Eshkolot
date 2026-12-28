// The tools pinned to the top row (the owner's request, Dec 24 2026): in the settings ← כלים a small pin in each tool's row chooses which
// tools have a button of their own in the top row (`S.toolsPin`, the tools' ids); a pinned tool's button is always
// there, beside האשכול שלי, and opens the tool. A tool that draws its own button (the work clock, `#tbWork`, which
// shows the running time) keeps it: it only asks `toolsPinned(id)`; every button of a tool carries `data-tool`, and
// the one whose sheet is down is marked (`toolsPinMark`, class `sheet`; the look is at the end of frame.css).
// A tool that is not pinned has its button there for as long as its sheet is down (the owner's wish, Dec 28 2026:
// כלים only opens a list and is no tool's button, so it stays as it is), class `tbtemp`.

// the work clock's button is there from the start (the owner expected it beside האשכול שלי); the user may unpin it
if (!Array.isArray(S.toolsPin)) S.toolsPin = ['work'];

function toolsPinned(id: string): boolean {
  return (S.toolsPin ?? []).includes(id) && TOOLS.on(id);
}
function toolsPinSet(id: string, on: boolean): void {
  const pins = new Set(S.toolsPin ?? []);
  if (on) pins.add(id); else pins.delete(id);
  S.toolsPin = [...pins]; save();
  toolsPinDraw();
}
/** Is the tool's button in the top row now: it is pinned, or its sheet is down. */
function toolsPinShown(id: string): boolean {
  return toolsPinned(id) || (TOOLS.on(id) && toolSheetOn(id));
}
let toolsPinBusy = false;
/** The buttons of the pinned tools and of the tool whose sheet is down, in the tools' own order; drawn again when a
    pin, a tool's switch or the sheet changes. */
function toolsPinDraw(): void {
  if (toolsPinBusy) return;
  toolsPinBusy = true;
  try { toolsPinButtons(); } finally { toolsPinBusy = false; }
  toolsPinPaint();
}
function toolsPinButtons(): void {
  $$('#top .tbpin').forEach(b => b.remove());
  let after = $('#tbMine') ?? $('#tbDesk');
  if (!after) return;
  for (const t of TOOLS.list) {
    if (t.id === 'work' || !toolsPinShown(t.id)) continue;
    const b = document.createElement('button');
    b.className = toolsPinned(t.id) ? 'tb2 tbpin' : 'tb2 tbpin tbtemp'; b.dataset['tool'] = t.id; b.title = t.name;
    b.innerHTML = `${ICON(t.icon || 'tools')}<span>${esc(t.short ?? t.name)}</span>`;
    b.onclick = () => { if (document.body.classList.contains('set-open')) setClose(); t.open(); };
    after.after(b); after = b;
  }
  wkChip();
}
/** A sheet came down or went up: its tool's button is there while it is down, and is the pressed one. */
function toolsPinMark(): void {
  if (toolsPinBusy) toolsPinPaint(); else toolsPinDraw();
}
function toolsPinPaint(): void {
  const id = toolSheetOn() ? TSHEET.id : '';
  $$('#top [data-tool]').forEach(b => b.classList.toggle('sheet', !!id && b.dataset['tool'] === id));
}

/** The small pin in a tool's row of the settings (70-tools.js): pressed = the tool has its button in the top row. */
function toolsPinHtml(t: Reader.Tool): string {
  if (!TOOLS.on(t.id)) return '';
  const on = toolsPinned(t.id);
  const tip = on ? 'מוצמד לשורה העליונה. לחיצה מסירה את הכפתור משם' : 'הצמדה לשורה העליונה: כפתור קבוע של הכלי ליד האשכול שלי';
  return `<button class="setpin${on ? ' on' : ''}" data-pin="${esc(t.id)}" aria-pressed="${on}" aria-label="הצמדה לשורה העליונה: ${esc(t.name)}" title="${tip}">${ICON(on ? 'pin' : 'pinOff')}</button>`;
}
document.addEventListener('click', e => {
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>('#okSet .setpin') : null;
  const id = b?.dataset['pin'];
  if (!id) return;
  e.stopPropagation();
  toolsPinSet(id, !toolsPinned(id));
  setRedraw();
}, true);
window.setTimeout(toolsPinDraw, 0);
