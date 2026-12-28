// The bar of sections at the side of a tool's sheet (72-tool-sheet.ts): ONE bar for every tool that has one —
// האשכול שלי and ניהול זמן (the owner's decision, Dec 28 2026: it is the same bar, so a change made here is seen in both).
//
//   sheetBar(box, { name, icon, secs, cur, go, set, fold })  – puts the bar into the tool's page (`.mn`), before its section
//
// The tool's own icon at the head is the button that folds the bar to its icons and opens it again (under the mouse it
// gives its place to the bar's icon). Folded or open is each tool's own choice, kept in the setting it names (the owner's
// decision). The bar slides softly: only its width moves and its names fade, the icons stay where they are — all of it is in reader/mine.css
// (`.mnnav`), and nothing of the page is drawn again.

interface SheetBar {
  /** the tool's name, at the head */
  name: string;
  /** the tool's icon, a name of ICON */
  icon: string;
  secs: { id: string; name: string; icon: string }[];
  /** the section shown */
  cur: string;
  go: (sec: string) => void;
  /** the row at the foot: the tool's settings */
  set: { name: string; open: () => void };
  /** the setting that keeps whether this tool's bar is folded */
  fold: 'mineFold' | 'workFold';
}
function sheetBar(box: HTMLElement, o: SheetBar): void {
  const nav = document.createElement('nav');
  nav.className = 'mnnav';
  nav.setAttribute('aria-label', o.name);
  nav.innerHTML = `<div class="mnlogo"><button id="mnFold">${ICON(o.icon, 'own')}${ICON('sidebar', 'fold')}</button><b>${esc(o.name)}</b></div>
      ${o.secs.map(s => `<button class="mnsec ${s.id === o.cur ? 'sel' : ''}" data-sec="${esc(s.id)}" data-name="${esc(s.name)}">${ICON(s.icon)}<span>${esc(s.name)}</span></button>`).join('')}
      <div class="mngrow"></div>
      <button class="mnsec mnset" id="mnSet" data-name="${esc(o.set.name)}">${ICON('settings')}<span>${esc(o.set.name)}</span></button>`;
  $$('.mnsec[data-sec]', nav).forEach(b => b.onclick = () => o.go(need(b.dataset['sec'], 'a section')));
  need($('#mnSet', nav), '#mnSet').onclick = o.set.open;
  need($('#mnFold', nav), '#mnFold').onclick = () => { S[o.fold] = !S[o.fold]; save(); sheetBarFold(box, nav, !!S[o.fold]); };
  sheetBarFold(box, nav, !!S[o.fold]);
  box.prepend(nav);
}
/** the bar whole, or folded to its icons: folded, a section's name is its tip */
function sheetBarFold(box: HTMLElement, nav: HTMLElement, fold: boolean): void {
  box.classList.toggle('fold', fold);
  const b = need($('#mnFold', nav), '#mnFold');
  b.title = fold ? 'הרחבת סרגל הצד' : 'כיווץ סרגל הצד';
  b.setAttribute('aria-expanded', String(!fold));
  $$('.mnsec', nav).forEach(s => { if (fold) s.title = s.dataset['name'] ?? ''; else s.removeAttribute('title'); });
}
