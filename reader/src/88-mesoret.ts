/* מסורת התלמוד and עין משפט of a passage of the Talmud (the owner's wish, Dec 2026: "clickable, without the letters"):
   the line links Otzaria's library keeps for them (kinds `mesorat_hashas` and `ein_mishpat`, apart from the other
   references since packlinks.rs gives them classes of their own) are offered beside the passage chosen in the view of
   many texts — at first as buttons at its end; since Dec 23 2026 only in the right click's menu (the owner's rule: the text
   stays clean; `mesoretCtxHas` / `mesoretCtxOpen`, items of 56-context.js), each opening the list of the places —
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

/** The places of a kind for the passage a right click chose (`56-context.js`): the lines the selection holds — in the
    Bavli of אשכולות our paragraph (`cpLine`) —, each place once; `el` = the passage's start, where the list opens. */
function mesoretCtx(si: unknown, kind: string): { el: HTMLElement; list: { id: number; raw: number }[] } | null {
  const p: unknown = selPlace(si);
  if (!p || typeof p !== 'object' || !('f' in p) || !('b' in p) || !('i1' in p)) return null;
  const f = p.f as Reader.Book;
  const b = p.b as { E?: unknown[] } | null;
  const i1 = Number(p.i1), i2 = 'i2' in p && p.i2 != null ? Number(p.i2) : i1;
  if (!b || !Array.isArray(b.E) || !Number.isInteger(i1)) return null;
  const list: { id: number; raw: number }[] = [];
  const seen = new Set<string>();
  for (let i = i1; i <= Math.max(i1, i2); i++) {
    const e = b.E[i];
    if (!e) continue;
    for (const x of mesoretOf(f, b, e, kind)) {
      const k = x.id + ':' + x.raw;
      if (!seen.has(k)) { seen.add(k); list.push(x); }
    }
  }
  const el = document.querySelector<HTMLElement>(`#view [data-i="${i1}"]`);
  return el && list.length ? { el, list } : null;
}
/** Whether the menu offers a kind for the passage. */
function mesoretCtxHas(si: unknown, kind: string): boolean {
  return mesoretCtx(si, kind) != null;
}
/** The menu's item: the list of the places, at the passage. */
function mesoretCtxOpen(si: unknown, kind: string): void {
  const at = mesoretCtx(si, kind);
  const k = MESORET_KINDS.find(x => x[0] === kind);
  if (at && k) void mesoretPop(at.el, k[1], at.list);
}

/** The list of the places, at the passage. */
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
