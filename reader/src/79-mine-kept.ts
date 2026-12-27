/* האשכול שלי ← סימניות ומועדפים: the places and the books the user kept, and their personal מאגרים, in one list.
   (The owner's decision, Dec 2026: the favourites and the bookmarks stay in the library's side panel as well — this
   is the same list, S.favs and S.bookmarks, seen whole and searched; the personal מאגרים are made and changed in
   the settings ← ספרייה ← מאגרים, and are only shown here, with the way there.) */

type KeptRow =
  | { kind: 'fav'; f: Reader.Book }
  | { kind: 'bm'; n: number; x: Reader.Kept }
  | { kind: 'set'; id: string; name: string; books: number };

function keptRows(): { favs: KeptRow[]; bms: KeptRow[]; sets: KeptRow[] } {
  const favs: KeptRow[] = [];
  for (const p of S.favs || []) { const f = LIB.byPath.get(p); if (f) favs.push({ kind: 'fav', f }); }
  const bms: KeptRow[] = (S.bookmarks || []).map((x, n) => ({ kind: 'bm', n, x }));
  const sets: KeptRow[] = LIBSETS.list().map(s => ({ kind: 'set', id: s.id, name: s.name, books: s.files().length }));
  return { favs, bms, sets };
}
function keptRowHtml(r: KeptRow, i: number): string {
  if (r.kind === 'fav') {
    const where = libTrail(r.f).slice(0, -1).map(t => t.label).join(' › ');
    return `<div class="mdrow mkrow" data-i="${i}" tabindex="0" role="button">
      <span class="mdic">${ICON('star')}</span>
      <div class="mbname"><b>${esc(r.f.title || r.f.name)}</b>${where ? `<small><bdi>${esc(where)}</bdi></small>` : ''}</div>
      <span class="mbmeta"></span><span class="mbmeta mbdate"></span>
      <button class="mbmore" data-del title="הסרה מהמועדפים" aria-label="הסרה מהמועדפים">${ICON('close')}</button></div>`;
  }
  if (r.kind === 'bm') {
    return `<div class="mdrow mkrow" data-i="${i}" tabindex="0" role="button">
      <span class="mdic">${ICON('bookmark')}</span>
      <div class="mbname"><b>${esc(r.x.title || '')}</b><small><bdi>${esc(r.x.label || '')}</bdi>${r.x.quote ? `<i>·</i><bdi>${esc(r.x.quote)}</bdi>` : ''}</small></div>
      <span class="mbmeta"></span><span class="mbmeta mbdate">${mineDate(r.x.t)}</span>
      <button class="mbmore" data-del title="מחיקת הסימניה" aria-label="מחיקת הסימניה">${ICON('close')}</button></div>`;
  }
  return `<div class="mdrow mkrow" data-i="${i}" tabindex="0" role="button">
    <span class="mdic">${ICON('database')}</span>
    <div class="mbname"><b>${esc(r.name)}</b></div>
    <span class="mbmeta">${r.books === 1 ? 'ספר אחד' : r.books.toLocaleString('he-IL') + ' ספרים'}</span><span class="mbmeta mbdate"></span>
    <span class="mbmore mkgo">${ICON('chev')}</span></div>`;
}
/** "removed · undo", for a few seconds: `back` puts it back */
function keptUndo(text: string, back: () => void): void {
  $('#umUndo')?.remove();
  const bar = document.createElement('div');
  bar.id = 'umUndo';
  bar.innerHTML = `<span>${esc(text)}</span><button>ביטול</button>`;
  document.body.appendChild(bar);
  const t = window.setTimeout(() => bar.remove(), 9000);
  need($('button', bar), 'undo').onclick = () => { clearTimeout(t); bar.remove(); back(); };
}
function keptDraw(body: HTMLElement): void {
  const { favs, bms, sets } = keptRows();
  const all = [...favs, ...bms, ...sets];
  const part = (name: string, about: string, rows: KeptRow[], from: number, none: string): string => `
    <h3 class="mkh">${esc(name)}<small>${esc(about)}</small></h3>
    ${rows.length ? `<div class="mblist">${rows.map((r, k) => keptRowHtml(r, from + k)).join('')}</div>` : `<p class="mknone">${esc(none)}</p>`}`;
  body.innerHTML = `<div class="mkk">
    ${part('ספרים מועדפים', 'ספרים שסימנתם בכוכב', favs, 0, 'עדיין אין. הכוכב שבשורה שמעל הספר מוסיף אותו לכאן.')}
    ${part('סימניות', 'מקומות בספרים ששמרתם לחזור אליהם', bms, favs.length, 'עדיין אין. לחיצה ימנית על טקסט בספר, ואז "הוספת סימניה", שומרת את המקום כאן.')}
    ${part('המאגרים האישיים שלי', 'אוספי ספרים שהרכבתם, לחיפוש ולתצוגה', sets, favs.length + bms.length, 'עדיין אין. מאגר אישי מרכיבים בהגדרות, בחלק "מאגרים".')}
    <p class="mbfoot">${ICON('info')}המועדפים והסימניות מופיעים גם בחלונית הספרייה, בלשונית "מועדפים". <button class="mklink" id="mkSets">ניהול המאגרים האישיים בהגדרות</button></p>
  </div>`;
  const again = (): void => { keptDraw(body); sideDraw(); navStar(); };
  $$('.mkrow', body).forEach(row => {
    const r = all[Number(row.dataset['i'])];
    if (!r) return;
    const open = (ev?: MouseEvent): void => {
      mineLeave();
      if (r.kind === 'fav') openBook({ p: r.f.path }, ev);
      else if (r.kind === 'bm') openBook(r.x.params, ev);
      else openSettings(['lib', 'cats']);
    };
    row.onclick = ev => { if (ev.target instanceof Element && ev.target.closest('[data-del]')) return; open(ev); };
    row.onkeydown = ev => { if (ev.key === 'Enter' && ev.target === row) open(); };
    const del = $('[data-del]', row);
    if (del) del.onclick = ev => {
      ev.stopPropagation();
      if (r.kind === 'fav') {
        const list = S.favs || [], at = list.indexOf(r.f.path);
        if (at < 0) return;
        list.splice(at, 1); S.favs = list; save(); again();
        keptUndo('הספר הוסר מהמועדפים', () => { const l = S.favs || []; if (!l.includes(r.f.path)) l.splice(Math.min(at, l.length), 0, r.f.path); S.favs = l; save(); again(); });
      } else if (r.kind === 'bm') {
        const at = S.bookmarks.indexOf(r.x);
        if (at < 0) return;
        S.bookmarks.splice(at, 1); save(); again();
        keptUndo('הסימניה נמחקה', () => { S.bookmarks.splice(Math.min(at, S.bookmarks.length), 0, r.x); save(); again(); });
      }
    };
  });
  need($('#mkSets', body), '#mkSets').onclick = () => openSettings(['lib', 'cats']);
}

ESHKOL.add({
  id: 'kept', ord: 5, name: 'סימניות ומועדפים', icon: 'bookmark',
  about: 'הספרים והמקומות ששמרתם, והמאגרים האישיים שהרכבתם.',
  draw: body => keptDraw(body),
  find: async q => {
    const words = q.split(/\s+/).filter(Boolean).map(w => norm(w));
    const fits = (s: string): boolean => { const hay = norm(s); return words.every(w => hay.includes(w)); };
    const out: MineHit[] = [];
    const { favs, bms } = keptRows();
    for (const r of favs) if (r.kind === 'fav' && fits(r.f.title || r.f.name)) out.push({ title: r.f.title || r.f.name, text: 'ספר מועדף', open: () => { mineLeave(); go({ p: r.f.path }); } });
    for (const r of bms) if (r.kind === 'bm' && fits(`${r.x.title} ${r.x.label} ${r.x.quote || ''}`)) out.push({ title: r.x.title, text: 'סימניה: ' + r.x.label, open: () => { go(r.x.params); } });
    return out.slice(0, 30);
  },
});
