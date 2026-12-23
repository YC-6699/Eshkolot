/* =====================================================================
   האשכול שלי – the one place of everything the user adds and writes himself (the owner's design, Dec 2026):
   the books he added, his notes and highlights, his notebooks, the books he writes, and his bookmarks.
   A button of the top row (beside שולחנות עבודה) opens it in ONE tab of the program (#mine=<section>).

   This file is the frame only: the button, the tab, the list of sections at its side and the box that searches
   all of them. A section is a part of its own that adds itself here (ESHKOL.add), from its own file:
     74-mine-books.ts   ספרים שהוספתי   (a copy in the program, or a file mirrored where it lies)
     75-mine-marks.ts   ההערות שלי      (notes and highlights on the books)
     76-mine-docs.ts    מחברות, כתיבת ספר (77-mine-marks-list.ts: the list of the notes; 78-mine-write.ts: the editor's tab)
     79-mine-kept.ts    סימניות ומועדפים, המאגרים האישיים
   What is kept is the engine's (crates/okcore/src/mine, added.rs); the parts here only draw.
   Its settings are a section of the settings (האשכול שלי), and only there.
   ===================================================================== */
const MINE_NAME = 'האשכול שלי';
interface MineSection {
  id: string;
  /** its place among the sections */
  ord: number;
  name: string;
  /** a name of ICON */
  icon: string;
  /** the line under the page's name */
  about: string;
  /** draws the section into the page's body; `arg` is what came after the section's name in the place (`#mine=marks:…`) */
  draw: (body: HTMLElement, arg: string) => unknown;
  /** what the search of the whole Eshkol finds in this section */
  find?: (q: string) => Promise<MineHit[]>;
}
/** one thing the Eshkol's search found */
interface MineHit {
  /** the first line: a name; and the second: where, or the words found */
  title: string;
  text: string;
  open: () => unknown;
}
const ESHKOL: { secs: MineSection[]; add: (s: MineSection) => void; q: string } = {
  secs: [],
  add(s) { ESHKOL.secs.push(s); ESHKOL.secs.sort((a, b) => a.ord - b.ord); },
  q: '',
};
ICONS['mine'] = '<circle cx="9" cy="10.5" r="2.3"/><circle cx="15" cy="10.5" r="2.3"/><circle cx="12" cy="15" r="2.3"/><circle cx="12" cy="19.6" r="1.9"/><path d="M12 8V4.5c1.4-1.6 3.4-1.8 5-.6"/>';
ICONS['mirror'] = '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>';
ICONS['copyin'] = '<path d="M12 4v10"/><path d="m8 10 4 4 4-4"/><path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>';

/* ---------- the tab ---------- */
/** the place's `mine` parameter is `<section>` or `<section>:<what the section itself reads>` */
function mineParts(v: unknown): [string, string] {
  const s = typeof v === 'string' ? v : '';
  const i = s.indexOf(':');
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
}
const mineTabIdx = () => (S.tabs || []).findIndex(t => t && t.params && t.params['mine']);
/** Opens the Eshkol at a section (the one shown last, when none is named): in its own tab when it has one. */
function mineOpen(sec?: string, arg = ''): void {
  const id = sec && ESHKOL.secs.some(s => s.id === sec) ? sec : (S.mineSec && ESHKOL.secs.some(s => s.id === S.mineSec) ? S.mineSec : 'books');
  const want = { mine: arg ? id + ':' + arg : id };
  const i = mineTabIdx();
  if (i >= 0 && S.tabs) {
    S.tabIdx = i;
    const t = S.tabs[i]; if (t) t.params = want;
    save(); ST.hl = null; go(want); return;
  }
  if (Object.keys(parseHash()).length) openInNewTab(want); else go(want);
}
function mineShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  const [id, arg] = mineParts(parseHash()['mine']);
  const sec = ESHKOL.secs.find(s => s.id === id) ?? need(ESHKOL.secs[0], 'a section of the Eshkol');
  if (S.mineSec !== sec.id) { S.mineSec = sec.id; save(); }
  const view = need($('#view'), '#view');
  view.innerHTML = `<div class="mn">
      <nav class="mnnav" aria-label="${MINE_NAME}">
        <div class="mnlogo"><button id="mnFold">${ICON('mine', 'own')}${ICON('sidebar', 'fold')}</button><b>${MINE_NAME}</b></div>
        ${ESHKOL.secs.map(s => `<button class="mnsec ${s.id === sec.id ? 'sel' : ''}" data-sec="${esc(s.id)}" data-name="${esc(s.name)}">${ICON(s.icon)}<span>${esc(s.name)}</span></button>`).join('')}
        <div class="mngrow"></div>
        <button class="mnsec mnset" id="mnSet" data-name="הגדרות האשכול">${ICON('settings')}<span>הגדרות האשכול</span></button>
      </nav>
      <section class="mnmain">
        <header class="mnhead">
          <div class="mnttl"><h2>${esc(sec.name)}</h2><small>${esc(sec.about)}</small></div>
          <div class="mnfind"><input id="mnQ" type="search" placeholder="חיפוש בכל האשכול" value="${esc(ESHKOL.q)}" aria-label="חיפוש בכל האשכול">${ICON('search')}</div>
        </header>
        <div class="mnbody" id="mnBody"></div>
      </section></div>`;
  $$('.mnsec[data-sec]', view).forEach(b => b.onclick = () => { ESHKOL.q = ''; mineGo(need(b.dataset['sec'], 'a section')); });
  need($('#mnSet'), '#mnSet').onclick = () => openSettings(['mine']);
  need($('#mnFold'), '#mnFold').onclick = () => { S.mineFold = !S.mineFold; save(); mineFoldApply(); };
  mineFoldApply();
  const q = need($<HTMLInputElement>('#mnQ'), '#mnQ');
  let timer = 0;
  q.oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => { ESHKOL.q = q.value.trim(); mineDrawBody(sec, arg); }, 250); };
  q.onkeydown = e => { if (e.key === 'Escape' && q.value) { e.stopPropagation(); q.value = ''; ESHKOL.q = ''; mineDrawBody(sec, arg); } };
  setTimeout(syncTab, 0);
  mineDrawBody(sec, arg);
}
/** the bar of sections whole, or folded to its icons (the owner's wish: the logo itself is the button — under the mouse it shows
    the bar's icon). Folded, a section's name is its tip; nothing of the page is drawn again. */
function mineFoldApply(): void {
  const box = $('#view > .mn'); if (!box) return;
  const fold = !!S.mineFold;
  box.classList.toggle('fold', fold);
  const b = $('#mnFold', box); if (b) { b.title = fold ? 'הרחבת סרגל הצד' : 'כיווץ סרגל הצד'; b.setAttribute('aria-expanded', String(!fold)); }
  $$('.mnsec', box).forEach(s => { if (fold) s.title = s.dataset['name'] ?? ''; else s.removeAttribute('title'); });
}
/** another section in the same tab */
function mineGo(sec: string, arg = ''): void {
  const want = { mine: arg ? sec + ':' + arg : sec };
  const i = mineTabIdx();
  if (i >= 0 && S.tabs) { const t = S.tabs[i]; if (t) t.params = want; }
  go(want, false);
}
let mineFindN = 0;
/** the section itself, or — while the search box holds words — what they find in every section */
function mineDrawBody(sec: MineSection, arg: string): void {
  const body = need($('#mnBody'), '#mnBody');
  if (!ESHKOL.q) { body.className = 'mnbody'; sec.draw(body, arg); return; }
  const n = ++mineFindN, q = ESHKOL.q;
  body.className = 'mnbody mnres';
  body.innerHTML = '<div class="mnwait">מחפש…</div>';
  const secs = ESHKOL.secs.filter(s => s.find);
  Promise.all(secs.map(s => need(s.find, 'find')(q).catch((e: unknown) => { console.warn('mine find', s.id, e); return [] as MineHit[]; }))).then(found => {
    if (n !== mineFindN || !body.isConnected) return;
    const hits: MineHit[] = [];
    let html = '';
    found.forEach((list, i) => {
      if (!list.length) return;
      const s = need(secs[i], 'a section');
      html += `<h3 class="mnrh">${ICON(s.icon)}<span>${esc(s.name)}</span><small>${list.length}</small></h3>` + list.map(h => { hits.push(h); return `<button class="mnhit" data-hit="${hits.length - 1}"><b>${esc(h.title)}</b><span>${esc(h.text)}</span></button>`; }).join('');
    });
    body.innerHTML = html || `<div class="mnempty">לא נמצא "${esc(q)}" באשכול</div>`;
    $$('[data-hit]', body).forEach(b => b.onclick = () => need(hits[+need(b.dataset['hit'], 'hit')], 'a hit').open());
  });
}
TABVIEWS.push({ key: 'mine', show: mineShow, title: () => MINE_NAME, crumb: () => { const s = ESHKOL.secs.find(x => x.id === mineParts(parseHash()['mine'])[0]); return s ? MINE_NAME + ' · ' + s.name : MINE_NAME; } });

/* ---------- the button of the top row, beside שולחנות עבודה ---------- */
(function () {
  const desk = $('#tbDesk'); if (!desk || $('#tbMine')) return;
  desk.insertAdjacentHTML('afterend', `<button class="tb2" id="tbMine" title="${MINE_NAME}: הספרים שהוספתם, ההערות, המחברות והספרים שאתם כותבים">${ICON('mine')}<span>${MINE_NAME}</span></button>`);
  need($('#tbMine'), '#tbMine').onclick = () => mineOpen();
})();
/* the library's list no longer adds books (the owner's decision): under it one button leads to the books the user added */
(function () {
  const tree = $('#tree'); if (!tree || $('#libMine')) return;
  tree.insertAdjacentHTML('afterend', `<button id="libMine" title="ספרים, קבצים ותיקיות משלכם: מוסיפים ומנהלים ב${MINE_NAME}">${ICON('plus')}<span>לספרים שהוספתי</span>${ICON('next', 'arr')}</button>`);
  need($('#libMine'), '#libMine').onclick = () => mineOpen('books');
})();
/** the button shows that the tab on the screen is the Eshkol's */
function mineBtnState(): void {
  const b = $('#tbMine'); const h = parseHash(); if (b) b.classList.toggle('on', !!h['mine'] || !!h['write']);
}
window.addEventListener('hashchange', mineBtnState);

/** small things the sections share */
const mineDate = (t: number): string => t ? new Date(t).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '';
function mineEmpty(icon: string, title: string, text: string): string {
  return `<div class="mnempty">${ICON(icon)}<b>${esc(title)}</b><span>${esc(text)}</span></div>`;
}
