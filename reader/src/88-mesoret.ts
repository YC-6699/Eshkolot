/* מסורת התלמוד and עין משפט of a passage of the Talmud (the owner's wish, Dec 2026: "clickable, without the letters"):
   the line links Otzaria's library keeps for them (kinds `mesorat_hashas` and `ein_mishpat`, apart from the other
   references since packlinks.rs gives them classes of their own) are offered beside the passage chosen in the view of
   many texts, after "מצוטט ב…" (`mgCite`, 82-mg-view.js): a button for each, which opens the list of the places —
   the book, its place (the headings over the line, `book_around`) and the line's opening words — and a click opens one
   (with Ctrl, in a new tab). No letter is put into the text. */

/** The kinds offered, as `otzLinksFor` names them, with their buttons' names. */
const MESORET_KINDS: readonly (readonly [string, string, string])[] = [
  ['mesorat', 'מסורת התלמוד', 'המקומות המקבילים בתלמוד ובשאר הספרות'],
  ['ein_mishpat', 'עין משפט', 'ההלכה במשנה תורה, בטור ובשולחן ערוך'],
];

/** The links of a line of these kinds, each place once. */
function mesoretOf(f: Reader.Book, b: unknown, e: unknown, kind: string): { id: number; raw: number }[] {
  const out: { id: number; raw: number }[] = [];
  const seen = new Set<string>();
  const all: unknown = otzLinksFor(f, b, e);
  if (!Array.isArray(all)) return out;
  for (const x of all) {
    if (!x || typeof x !== 'object' || !('type' in x) || x.type !== kind || !('id' in x) || !('raw' in x)) continue;
    const id = Number(x.id), raw = Number(x.raw);
    const k = id + ':' + raw;
    if (seen.has(k) || !LIB.files[id]) continue;
    seen.add(k);
    out.push({ id, raw });
  }
  return out;
}

/** The buttons beside the passage chosen (from `mgCite`). */
function mesoretButtons(f: Reader.Book, b: unknown, e: unknown, v: Element): void {
  for (const [kind, name, about] of MESORET_KINDS) {
    const l = mesoretOf(f, b, e, kind);
    if (!l.length) continue;
    const bt = document.createElement('button');
    bt.className = 'mgcite mesoret';
    bt.title = about;
    bt.textContent = name;
    bt.onclick = ev => { ev.stopPropagation(); void mesoretPop(bt, name, l); };
    v.appendChild(bt);
  }
}

/** The list of the places, beside its button. */
async function mesoretPop(bt: HTMLElement, name: string, l: { id: number; raw: number }[]): Promise<void> {
  const p = grPopAt(bt, `<h4>${esc(name)}</h4><div class="mesl"><div class="loading">טוען…</div></div>`);
  const rows = await Promise.all(l.slice(0, 60).map(async x => {
    const bk = LIB.files[x.id];
    if (!bk) return '';
    const src = bookSrc(bk);
    let place = '', words = '';
    try {
      const a = src ? await DESK.call('book_around', { c: Object.assign({ title: bk.title }, src), line: x.raw, n: 0 }) : null;
      if (a) {
        place = a.heads.filter(h => norm(h) !== norm(bk.title)).slice(-2).join(' ');
        const hit = a.lines.find(y => y.hit) || a.lines[0];
        const t = hit ? plainOfHtml(hit.html).split(/\s+/).filter(Boolean) : [];
        words = t.slice(0, 10).join(' ') + (t.length > 10 ? '…' : '');
      }
    } catch (err) { place = ''; }
    return `<div class="mesr" data-p="${esc(bk.path)}" data-l="${x.raw}"><b>${esc(bk.title)}</b>${place ? ` <span class="mesp">${esc(place)}</span>` : ''}${words ? `<div class="mesw">${esc(words)}</div>` : ''}</div>`;
  }));
  if (!p.isConnected) return;
  const box = p.querySelector('.mesl');
  if (!box) return;
  box.innerHTML = rows.join('') + (l.length > 60 ? `<div class="mesw">ועוד ${l.length - 60}</div>` : '');
  for (const d of Array.from(box.querySelectorAll<HTMLElement>('.mesr'))) {
    d.onclick = ev => {
      grPopClose();
      const prm: Reader.Place = { p: d.dataset.p || '', l: d.dataset.l || '' };
      if (ev.ctrlKey || ev.metaKey) openInNewTab(prm); else go(prm);
    };
  }
}
