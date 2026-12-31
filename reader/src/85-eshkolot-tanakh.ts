/* The Bible of the library "אשכולות" (the owner's decisions of Dec 2026): what MAM keeps beside the text,
   put into the verses when the pack is built (okcore mamplus.rs) and shown here, each with its switch in the
   settings ← תצוגת הספרים:
   - the vocal shewa and the strong dagesh (`span.sn` / `span.dh` around the letter): ONE setting, `S.sds`
     (default on). With it on, that Bible is shown in the font "Tanakh Eshkolot" — the program's font of
     teamim, with the two marks drawn inside the letter (`body.sds span.sn` → ss01, `span.dh` → ss02) — whatever font
     the user chose for the books, as only that font has the marks; the settings say so beside the switch.
     Only that Bible (`body.eshtnk`, while a book of the pack "eshkolot" is the one shown), never a colour.
   - the poetic lines (`span.mam-r1`…`mam-r3`, Wikisource's templates: a new line, indented once, twice, or
     not at all): `S.poetry` (default on).
   - the readings of the Torah (`span.mam-aliyah`, its words in `data-a`, its portion in `data-p`, `data-w` =
     only a weekday's reading): the existing switch "פרשות ועליות" (`S.aliyah`), and the portions with their
     Shabbat readings as a step of the path under the tabs (`mamCrumb`, called by `navCrumbs`).
   MAM's notes are the reader's footnotes, under the switch "הערות שוליים" like every book's. */

/** Whether a book is of the library "אשכולות". */
function eshBook(f: Reader.Book | undefined | null): boolean {
  if (!f || !f.pack) return false;
  const path = f.pack.path;
  const p = PACKS.cat && PACKS.cat.packs.find(x => x.path === path);
  return !!(p && p.meta && p.meta.id === 'eshkolot');
}

/** The body's classes of these settings and of the book shown; from `applySettings` and after every move (`go`). */
function eshTanakhApply(): void {
  const b = document.body.classList;
  b.toggle('sds', S.sds !== false);
  b.toggle('poetry', S.poetry !== false);
  const f = ST.bookId != null ? LIB.files[ST.bookId] : null;
  b.toggle('eshtnk', eshBook(f) && !eshShasBook(f));   // its Bible and the introduction, never its Bavli
  eshShasApply();   // and its Bavli (85-eshkolot-shas.ts)
}

/** The settings' rows: the one switch of the marks, with the note on its font, and the poetic lines.
    @returns the row of the marks */
function eshSdsRow(): Reader.Row {
  return Object.assign(sw('sds', 'שווא נע ודגש חזק', 'סימן קטן בתוך האות, בתנ"ך של אשכולות. התנ"ך הזה מוצג אז בגופן Tanakh Eshkolot, שבו הסימנים.'), { on: () => S.sds !== false, kw: 'שווא נע דגש חזק סימון גופן Tanakh Eshkolot' });
}
/** Another font was chosen for the Bible while the marks keep the Bible of אשכולות in theirs: the user is told why it stays. */
function eshFontNote(): void {
  if (S.sds !== false && LIB.files.some(f => eshBook(f) && !eshShasBook(f))) toast('התנ"ך של אשכולות נשאר בגופן שלו כל עוד "שווא נע ודגש חזק" פעיל (ניקוד ופיסוק)', 6000);
}
function eshPoetryRow(): Reader.Row {
  return Object.assign(sw('poetry', 'שורות השירה', 'בתנ"ך של אשכולות: בתהלים, משלי, איוב והשירות כל צלע בשורה משלה.'), { on: () => S.poetry !== false, kw: 'שירה צלעות שורות תהלים' });
}

/** A portion and its Shabbat readings, as the path lists them. */
interface MamPart { name: string; i: number; u: number; k: string | null; reads: { name: string; u: number; k: string | null }[] }
/** The parsed book, as far as this part reads it. */
interface MamBook { E: { html?: string; h?: unknown }[]; units: { start: number }[]; mamParts?: MamPart[] }

/** The portions of a book of that Bible, from the marks in its verses (kept on the parsed book). */
function mamParts(b: MamBook): MamPart[] {
  if (b.mamParts) return b.mamParts;
  const out: MamPart[] = [];
  b.E.forEach((e, i) => {
    if (e.h || !e.html || !e.html.includes('mam-aliyah')) return;
    const m = /<span class="mam-aliyah" data-a="([^"]*)"(?: data-p="([^"]*)")?( data-w="1")?><\/span>/.exec(e.html); if (!m) return;
    const [, label = '', portion = '', weekday] = m;
    const at = { u: unitIndexOfEntry(b, i), k: lineKey(b, e) };
    const last = out[out.length - 1];
    if (portion && (!last || last.name !== portion)) { out.push({ name: portion, i, ...at, reads: [] }); return; }
    if (!weekday && last) last.reads.push({ name: unesc(label), ...at });
  });
  b.mamParts = out;
  return out;
}

/** HTML's escapes of a label back to its text. */
function unesc(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** The step of the path "פרשת …": the portion of the chapter shown, and a list of all the book's portions,
    each with its Shabbat readings. */
function mamCrumb(f: Reader.Book, b: MamBook | null): void {
  const el = $('#crumbs2');
  if (!el || !b || !eshBook(f)) return;
  const parts = mamParts(b);
  if (!parts.length) return;
  const step = document.createElement('span');
  step.innerHTML = crSep() + `<button class="cr" id="crMam" title="פרשות ועליות">פרשות</button>`;
  el.append(...step.childNodes);
  const btn = $('#crMam'); if (!btn) return;
  btn.onclick = () => {
    const cur = mamPartAt(parts);
    const html = parts.map((p, i) => `<div class="crmam"><button class="crit ${i === cur ? 'on' : ''}" data-mp="${i}"><span>פרשת ${esc(p.name)}</span></button>`
      + (p.reads.length ? `<div class="crmamr">${p.reads.map((r, j) => `<button class="crmama" data-mp="${i}" data-mr="${j}">${esc(r.name)}</button>`).join('')}</div>` : '') + '</div>').join('');
    const pop = crOpen(btn, html);
    $$('[data-mp]', pop).forEach(x => {
      x.onclick = () => {
        const p = parts[Number(x.dataset.mp)]; if (!p) return;
        const r = x.dataset.mr != null ? p.reads[Number(x.dataset.mr)] : null;
        const to = r || p;
        crClose();
        go(place({ u: to.u, k: to.k }));
      };
    });
  };
}

/** The portion the line at hand is in (-1: before the first). */
function mamPartAt(parts: MamPart[]): number {
  let cur = -1;
  parts.forEach((p, i) => { if (p.i <= NAV.at) cur = i; });
  return cur;
}

/** The step of the portion says the portion being read (from `navPlaceAt`). */
function mamCrumbShow(): void {
  const btn = $('#crMam');
  const b: MamBook | null = NAV.b;
  if (!btn || !b) return;
  const parts = mamParts(b), p = parts[mamPartAt(parts)];
  btn.textContent = p ? 'פרשת ' + p.name : 'פרשות';
}
