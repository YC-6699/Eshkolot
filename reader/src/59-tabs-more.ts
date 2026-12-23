/* =====================================================================
   More of the tabs (the owner's request, Dec 23 2026, "as in Chrome", every option on the tab's right click):
   - a tab is dragged to another place in the row (the others slide aside while it moves);
   - a tab has a colour of its own (`t.color`, one of TAB_COLORS): a soft shade when it is not shown, a line
     on its top when it is;
   - a tab is pinned (`t.pin`): it stands small at the start of the row, with no close button, "close all"
     and "close the others" leave it, and Ctrl+W closes it only when pressed a second time;
   - close the others, close those after it, close all.
   The tab's HTML is made here (`tabHtml`, called by drawTabs of 10-navigation.js), and its menu by
   cpTabMenu (91-ctx-plain.ts).
   ===================================================================== */
Object.assign(ICONS, {
  pin: '<path d="M9 4h6"/><path d="M10 4v5.5L7 13v1.5h10V13l-3-3.5V4"/><path d="M12 14.5V20"/>',
  unpin: '<path d="M9 4h6"/><path d="M10 4v5.5L7 13v1.5h10V13l-3-3.5V4"/><path d="M12 14.5V20"/><path d="M4 4l16 16"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.5-1-.2-2.2 1.2-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10.5" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>',
  closeOthers: '<rect x="3" y="7" width="12" height="12" rx="2"/><path d="M9 4h10a2 2 0 0 1 2 2v10"/><path d="m7 11 4 4M11 11l-4 4"/>',
});

/** The colours a tab may have (Chrome's colours of a tab group), by their names as kept in `t.color`. */
const TAB_COLORS: { k: string; c: string; name: string }[] = [
  { k: 'grey', c: '#80868b', name: 'אפור' },
  { k: 'blue', c: '#1a73e8', name: 'כחול' },
  { k: 'red', c: '#d93025', name: 'אדום' },
  { k: 'yellow', c: '#e8a400', name: 'צהוב' },
  { k: 'green', c: '#1e8e3e', name: 'ירוק' },
  { k: 'pink', c: '#d01884', name: 'ורוד' },
  { k: 'purple', c: '#9334e6', name: 'סגול' },
  { k: 'cyan', c: '#12a4af', name: 'טורקיז' },
  { k: 'orange', c: '#f07c2a', name: 'כתום' },
];

/** The tab's colour, or null (none, or a name an older version kept that is no colour now). */
function tabColorOf(t: Reader.Tab): { k: string; c: string; name: string } | null {
  return TAB_COLORS.find(x => x.k === t.color) || null;
}

/** A colour as a soft shade (the background of a tab that is not shown). */
function tabSoft(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},.26)`;
}

/** One tab of the row: (on the one shown) the second outward curve, a pin, its title, the close button. */
function tabHtml(t: Reader.Tab, i: number): string {
  const cur = i === S.tabIdx, col = tabColorOf(t);
  const style = col ? ` style="--tc:${col.c};--tcs:${tabSoft(col.c)}"` : '';
  const both = t.split ? (t.title || 'בית') + ' | ' + (t.split.title || 'בית') : '';   // split view: both places (57-split-view.ts)
  const title = (both || t.title || '') + (t.pin ? ' (מוצמדת)' : '');
  return `<span class="tab${cur ? ' cur' : ''}${t.pin ? ' pin' : ''}${col ? ' tcol' : ''}${t.split ? ' tsplit' : ''}" data-t="${i}" title="${esc(title)}"${style}>`
    + (cur ? '<i class="ce"></i>' : '')
    + (t.pin ? `<i class="tpin">${ICON('pin')}</i>` : '')
    + (t.split ? `<i class="tspl">${ICON('split')}</i>` : '')
    + `<span class="tt">${esc((both || t.title || 'בית').slice(0, t.split ? 60 : 34))}</span>`
    + (t.pin ? '' : `<b data-close="${i}" title="סגור" role="button" aria-label="סגירת הלשונית">${ICON('close')}</b>`)
    + '</span>';
}

/** The pinned tabs stand first (a tab opened again, or kept by a desk, may come after them): the order is mended,
 *  and the tab shown stays the one shown. */
function tabsPinFirst(): void {
  const tabs = S.tabs || [];
  if (tabs.every((t, i) => !t.pin || i === 0 || !!tabs[i - 1]?.pin)) return;
  const cur = tabs[S.tabIdx];
  S.tabs = [...tabs.filter(t => t.pin), ...tabs.filter(t => !t.pin)];
  if (cur) S.tabIdx = S.tabs.indexOf(cur);
}

/** Closes the tabs `drop` names (pinned ones only when `pins`), keeping each to be opened again, and shows
 *  the tab `show` (when it stays), else the nearest one that stays; with none left, a new home tab. */
function tabsCloseWhere(drop: (t: Reader.Tab, i: number) => boolean, show: number): void {
  const tabs = S.tabs || [], keep: Reader.Tab[] = [];
  const want = tabs[show];
  let near: Reader.Tab | undefined;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i]; if (!t) continue;
    if (drop(t, i)) { keysKeepTab(t); continue; }
    keep.push(t);
    if (i <= show || !near) near = t;
  }
  if (!keep.length) keep.push({ params: {} });
  S.tabs = keep;
  const shown = want && keep.includes(want) ? want : near;
  S.tabIdx = shown ? Math.max(0, keep.indexOf(shown)) : 0;
  save(); ST.hl = null; go((S.tabs[S.tabIdx] || { params: {} }).params || {});
}

/** Pins a tab or unpins it: a pinned tab goes after the pinned ones, an unpinned one right after them. */
function tabPin(i: number, on: boolean): void {
  const tabs = S.tabs || [], t = tabs[i]; if (!t) return;
  const cur = tabs[S.tabIdx];
  tabs.splice(i, 1);
  if (on) t.pin = true; else delete t.pin;
  const at = tabs.filter(x => x.pin).length;
  tabs.splice(at, 0, t);
  if (cur) S.tabIdx = tabs.indexOf(cur);
  save(); drawTabs();
}

/** The tab's colour (k = '' takes it away). */
function tabPaint(i: number, k: string): void {
  const t = (S.tabs || [])[i]; if (!t) return;
  if (k) t.color = k; else delete t.color;
  save(); drawTabs();
}

/** Ctrl+W (the action `closetab`): the tab shown is closed; a pinned one only at a second press. */
const TABPIN = { warn: 0 };
function tabCloseKey(): void {
  const i = S.tabIdx || 0, t = (S.tabs || [])[i]; if (!t) return;
  if (t.pin && Date.now() - TABPIN.warn > 4000) {
    TABPIN.warn = Date.now();
    toast(`הלשונית מוצמדת. כדי לסגור אותה, לחצו שוב ${keysHint('closetab') || 'Ctrl+W'}`, 4000);
    return;
  }
  TABPIN.warn = 0;
  tabClose(i);
}

/* ---------- dragging a tab to another place ----------
   The tab follows the mouse; the tabs it passes slide aside to make room, and when the mouse is let go the
   tab takes that place. A pinned tab moves among the pinned ones, any other among the others. */
const TABDRAG = { until: 0 };
/** A click that ends a drag is not a click on the tab. */
function tabDragged(): boolean { return Date.now() < TABDRAG.until; }
function tabDragInit(): void {
  const row = $('#tabs');
  if (!row || row.dataset['drag']) return;
  row.dataset['drag'] = '1';
  row.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    const target = ev.target instanceof Element ? ev.target : null;
    const tab = target && target.closest<HTMLElement>('.tab[data-t]');
    if (!tab || !target || target.closest('[data-close]')) return;
    const all = $$('.tab[data-t]', row), from = Number(tab.dataset['t']);
    const tabs = S.tabs || [], me = tabs[from];
    if (!me || all.length < 2) return;
    const rects = all.map(b => b.getBoundingClientRect()), r0 = rects[from];
    if (!r0) return;
    const s = getComputedStyle(row).direction === 'rtl' ? -1 : 1;
    const x0 = ev.clientX, pid = ev.pointerId, w = r0.width;
    // how far it may go: the first and the last tab of its own kind
    const kin = all.map((_, j) => !!tabs[j]?.pin === !!me.pin);
    const ends = rects.filter((_, j) => kin[j]);
    const lo = Math.min(...ends.map(r => r.left)) - r0.left, hi = Math.max(...ends.map(r => r.right)) - r0.right;
    let moving = false, to = from;
    const move = (e: PointerEvent): void => {
      if (e.pointerId !== pid) return;
      const dx = Math.max(lo, Math.min(hi, e.clientX - x0));
      if (!moving) {
        if (Math.abs(e.clientX - x0) < 6) return;
        moving = true;
        try { tab.setPointerCapture(pid); } catch(_) { /* the pointer is gone already */ }
        row.classList.add('tabdrag'); tab.classList.add('drag');
      }
      // the place it takes is where the mouse is, also past the last tab's middle (the tab itself stops at the row's end)
      const c = (r0.left + r0.right) / 2 + e.clientX - x0;
      to = from;
      rects.forEach((r, j) => {
        if (j === from || !kin[j]) return;
        const m = (r.left + r.right) / 2;
        if (j > from && s * c > s * m) to = Math.max(to, j);
        if (j < from && s * c < s * m) to = Math.min(to, j);
      });
      all.forEach((b, j) => {
        if (j === from) return;
        const sh = from < to && j > from && j <= to ? -s * w : to < from && j >= to && j < from ? s * w : 0;
        b.style.transform = sh ? `translateX(${sh}px)` : '';
      });
      tab.style.transform = `translateX(${dx}px)`;
    };
    const up = (e: PointerEvent): void => {
      if (e.pointerId !== pid) return;
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', up, true);
      removeEventListener('pointercancel', up, true);
      if (!moving) return;
      TABDRAG.until = Date.now() + 80;
      row.classList.remove('tabdrag');
      all.forEach(b => { b.style.transform = ''; b.classList.remove('drag'); });
      if (to === from || e.type === 'pointercancel') return;
      const list = S.tabs || [], cur = list[S.tabIdx];
      const [t] = list.splice(from, 1);
      if (!t) return;
      list.splice(to, 0, t);
      if (cur) S.tabIdx = list.indexOf(cur);
      save(); drawTabs();
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
  });
}
tabDragInit();
