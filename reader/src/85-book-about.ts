/* "אודות הספר" (the owner's request, Dec 2026): the book's ⋯ menu, in the text view and in the PDF viewer, opens
   the central window with what is known of the book that is shown — of THIS edition, as each edition is a book
   of its own: its author (kept once per author in the pack, so one correction serves every book of theirs, with
   the author's other books), the book, the edition and where the digital text comes from (a link), the license
   to use and copy it, what the program lets do with it and a ready credit line, our own corrections (the
   library אשכולות only), the library and its version, the size, other editions in the library, and a button
   that reports a mistake in the book through "כתבו לנו".
   The owner's rule: NOTHING is invented. What is not known is not shown at all, and every description is the
   source's own (the engine's `book_about`, about.rs, reads only what the pack carries). */

/** the window for a book; a book of the user's own folders shows what its file tells */
async function bookAboutOpen(f: Reader.Book | null | undefined) {
  if (!f) return;
  const body = openPanel('אודות הספר', '<div class="bka"><p class="bkawait">טוען…</p></div>', 'bkap');
  let html = '';
  try {
    if (f.pack) {
      const a = await DESK.call('book_about', { path: f.pack.path, id: f.pack.id, packs: (PACKS.list || []).map((h: Reader.PackHandle) => h.path) });
      html = await bkaPackHtml(f, a);
    } else html = await bkaFileHtml(f);
  } catch(e) {
    html = `<p class="bkawait">לא ניתן לקרוא את פרטי הספר.</p>`;
  }
  const host = body ? body.querySelector('.bka') : null;
  if (!host || !$('#panel.open')) return;
  host.innerHTML = html;
  bkaWire(host, f);
}

/** a section with a heading, or nothing when it has no rows */
function bkaSec(title: string, rows: string[]): string {
  const r = rows.filter(Boolean);
  return r.length ? `<section class="bkas"><h3>${esc(title)}</h3>${r.join('')}</section>` : '';
}
/** a row: its name and its value (already HTML), or nothing when the value is empty */
function bkaRow(name: string, value: string | null | undefined): string {
  return value ? `<div class="bkar"><span class="bkan">${esc(name)}</span><span class="bkav">${value}</span></div>` : '';
}
/** a link of the source's own (opens in the browser), or its name alone */
function bkaLink(l: Engine.AboutLink | null | undefined): string {
  if (!l || !l.name) return '';
  return l.url && /^https?:\/\//i.test(l.url) ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)}</a>` : esc(l.name);
}
/** a text of the source: paragraphs, never HTML */
function bkaText(t: string | null | undefined): string {
  return t ? String(t).split(/\n{2,}/).map(p => `<p class="bkat">${esc(p.trim())}</p>`).join('') : '';
}
const bkaJoin = (xs: (string | null | undefined)[]) => xs.filter(x => x && String(x).trim()).map(x => esc(String(x))).join(', ');
const bkaNum = (n: number) => n.toLocaleString('he-IL');
function bkaSize(b: number | null | undefined): string {
  if (!b) return '';
  return b >= 1 << 30 ? (b / (1 << 30)).toFixed(1) + ' GB' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
}

/** the other books of this title in the library (other editions, other libraries), the book itself left out */
function bkaOtherCopies(f: Reader.Book): Reader.Book[] {
  const t = (f.title || '').trim();
  if (!t) return [];
  return LIB.files.filter(g => g !== f && g.supported && (g.title || '').trim() === t && libShown(g)).slice(0, 20);
}
function bkaCopiesRow(f: Reader.Book): string {
  const o = bkaOtherCopies(f);
  if (!o.length) return '';
  return bkaRow('מהדורות נוספות בספרייה', o.map(g => {
    const where = g.pack ? (g.pack.edition && g.pack.edition.name) || g.pack.name : 'מהתיקיות שלך';
    return `<a href="#" data-bkopen="${esc(g.path)}">${esc(g.title)} <span class="bkam">(${esc(where)})</span></a>`;
  }).join('<br>'));
}

/** a PDF's pages and whether it has text to search: the PDF viewer knows the pages of the book it shows,
    and the engine's text of it has a heading for every page, or its notice that there is no text layer */
async function bkaPdf(f: Reader.Book): Promise<string[]> {
  let pages = PDFV.path === f.path ? Number(PDFV.n) || 0 : 0;
  let text = '';
  try { text = await getBookText(f); } catch(e) { text = ''; }
  const noText = await pdfHasNoText(f);
  if (!pages && !noText) pages = (text.match(/<h2>עמוד /g) || []).length;
  return [bkaRow('עמודים', pages ? bkaNum(pages) : ''), bkaRow('שכבת טקסט', noText ? 'אין (סריקה בלבד: אי אפשר לחפש בו או להעתיק ממנו)' : 'יש (אפשר לחפש בו ולהעתיק ממנו)')];
}

async function bkaPackHtml(f: Reader.Book, a: Engine.BookAbout): Promise<string> {
  const p = a.pack;
  const authors = a.authors.map(x => esc(x.name)).join(', ');
  const head = `<div class="bkah"><div class="bkatitle">${esc(a.title || f.title)}</div>${authors ? `<div class="bkaby">${authors}</div>` : ''}${a.category.length ? `<div class="bkacat">${a.category.map(esc).join(' ‹ ')}</div>` : ''}</div>`;

  const book = bkaSec('על הספר', [
    bkaText(a.short), bkaText(a.long),
    bkaRow('נקרא גם', bkaJoin(a.acronyms)),
    bkaRow('תקופה', bkaJoin(a.generations)),
    bkaRow('שנות הדפסה', bkaJoin(a.print_dates)),
    bkaRow('מקומות הדפסה', bkaJoin(a.print_places)),
  ]);

  const authorSecs = a.authors.map(x => {
    const books = x.books.slice(0, 200);
    const list = books.length ? `<details class="bkabooks"><summary>ספרים נוספים של המחבר (${bkaNum(books.length)})</summary>${books.map(b => `<a href="#" data-bkwork="${esc(b.work)}" data-bkpack="${esc(b.pack)}">${esc(b.title)}</a>`).join('')}</details>` : '';
    return bkaSec(a.authors.length > 1 ? 'המחבר: ' + x.name : 'המחבר', [
      a.authors.length > 1 ? '' : `<div class="bkaname">${esc(x.name)}</div>`,
      bkaRow('שנים', x.years ? esc(x.years) : ''), bkaRow('תקופה', x.era ? esc(x.era) : ''), bkaRow('מקומות', x.places ? esc(x.places) : ''),
      bkaText(x.about), x.about && x.from ? `<div class="bkafrom">מתוך: ${bkaLink(x.from)}</div>` : '',
      list,
    ]);
  }).join('');

  const eds = (xs: Engine.AboutEdition[]) => xs.map(e => [esc(e.title), e.source && /^https?:\/\//i.test(e.source) ? `<a href="${esc(e.source)}" target="_blank" rel="noopener">מקור</a>` : '', e.license ? esc(e.license) : ''].filter(Boolean).join(' · ')).join('<br>');
  const edition = bkaSec('המהדורה והמקור', [
    bkaRow('המהדורה', a.edition ? esc(a.edition) : ''),
    bkaRow('המקור הדיגיטלי', bkaLink(a.source)),
    a.source_about ? bkaText(a.source_about) : '',
    bkaRow('הטקסט נעשה מתוך', eds(a.text_from)),
    bkaRow('נוסחים נוספים בתוך הספר', eds(a.other_editions)),
    bkaCopiesRow(f),
  ]);

  const lic = a.license ? (a.license_url && /^https?:\/\//i.test(a.license_url) ? `<a href="${esc(a.license_url)}" target="_blank" rel="noopener">${esc(a.license)}</a>` : esc(a.license)) : '';
  // a book's own export (the owner's rule, Dec 20 2026): every book, a book of אשכולות too, unless its pack lists it in export_block
  const allowed = bookNoExport(f) ? 'קריאה, העתקה והדפסה. התוכנה אינה מייצאת את הספר הזה.' : 'קריאה, העתקה, הדפסה וייצוא.';
  const credit = [a.title || f.title, a.authors.map(x => x.name).join(', '), a.edition, a.source && a.source.name ? 'מקור: ' + a.source.name : '', a.license ? 'רישיון: ' + a.license : '']
    .filter(x => x && String(x).trim()).join('. ') + '.';
  const use = bkaSec('רישיון ושימוש', [
    bkaRow('רישיון', lic),
    a.notes ? bkaText(a.notes) : '',
    bkaRow('בתוכנה מותר', esc(allowed)),
    `<div class="bkacredit"><span class="bkan">שורת קרדיט</span><code id="bkaCredit">${esc(credit)}</code><button class="setbtn" id="bkaCopy">העתקה</button></div>`,
  ]);

  const fixes = p.id === 'eshkolot' && a.fixes.length ? bkaSec('התיקונים שלנו', [`<ul class="bkafix">${a.fixes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`]) : '';

  const pack = bkaSec('המאגר', [
    bkaRow('שם המאגר', esc(p.name) + (p.version ? ` <span class="bkam">גרסה ${esc(p.version)}</span>` : '')),
    p.about ? bkaText(p.about) : '',
    bkaRow('אתר', p.url && /^https?:\/\//i.test(p.url) ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))}</a>` : ''),
  ]);

  const isPdf = f.ext === 'pdf' || !!a.file_mime;
  const size = bkaSec('גודל', [
    ...(isPdf ? await bkaPdf(f) : []),
    bkaRow('קובץ', isPdf ? bkaSize(a.file_size) : ''),
    bkaRow('שורות', !isPdf && a.lines ? bkaNum(a.lines) : ''),
    bkaRow('מילים', !isPdf && a.words ? bkaNum(a.words) : ''),
  ]);

  return head + book + authorSecs + edition + use + fixes + pack + size
    + `<div class="bkafoot"><button class="setbtn" id="bkaReport">דיווח על טעות בספר</button></div>`;
}

/** a book of the user's own folders: only what its file tells */
async function bkaFileHtml(f: Reader.Book): Promise<string> {
  const head = `<div class="bkah"><div class="bkatitle">${esc(f.title || f.name)}</div><div class="bkacat">מהתיקיות שלך</div></div>`;
  const isPdf = f.ext === 'pdf';
  const when = f.mtime ? new Date(f.mtime).toLocaleDateString('he-IL') : '';
  return head + bkaSec('הקובץ', [
    bkaRow('מיקום', `<span dir="ltr" class="bkapath">${esc(f.path)}</span>`),
    bkaRow('סוג', esc(f.ext.toUpperCase())),
    bkaRow('גודל', bkaSize(f.size)),
    bkaRow('עודכן', esc(when)),
    ...(isPdf ? await bkaPdf(f) : []),
  ]) + bkaSec('המהדורה והמקור', [bkaCopiesRow(f)]);
}

/** the window's clicks: a book of the library, the credit line, the report */
function bkaWire(host: Element, f: Reader.Book) {
  host.querySelectorAll<HTMLElement>('[data-bkopen]').forEach(x => x.onclick = ev => {
    ev.preventDefault();
    const g = LIB.byPath.get(x.dataset.bkopen || '');
    if (g) { closePanel(); openBook({ p: g.path }, ev); }
  });
  host.querySelectorAll<HTMLElement>('[data-bkwork]').forEach(x => x.onclick = ev => {
    ev.preventDefault();
    const g = LIB.files.find(b => !!b.pack && b.pack.work === x.dataset.bkwork && b.pack.name === x.dataset.bkpack)
      || LIB.files.find(b => !!b.pack && b.pack.work === x.dataset.bkwork);
    if (!g) { toast('הספר אינו מוצג בספרייה (ייתכן שהמאגר שלו כבוי)'); return; }
    closePanel(); openBook({ p: g.path }, ev);
  });
  const copy = host.querySelector<HTMLElement>('#bkaCopy'), line = host.querySelector<HTMLElement>('#bkaCredit');
  if (copy && line) copy.onclick = () => navigator.clipboard.writeText(line.textContent || '').then(() => toast('שורת הקרדיט הועתקה'), () => toast('ההעתקה לא הצליחה'));
  const rep = host.querySelector<HTMLElement>('#bkaReport');
  if (rep) rep.onclick = () => {
    const p = f.pack;
    const where = p ? ` (מאגר ${p.name}${p.edition && p.edition.name ? ', מהדורת ' + p.edition.name : ''})` : '';
    const line1 = `טעות בספר "${f.title}"${where}.\nהמקום והטעות:`;
    FB.kind = 'typo';
    FB.text = FB.text && FB.text.trim() ? `${line1}\n${FB.text}` : `${line1}\n`;
    closePanel();
    if ($('#fbp')) feedbackClose();
    feedbackPanel();
  };
}

{
  const st = document.createElement('style');
  st.textContent = `.bka{font-size:14px;line-height:1.6;color:var(--ink);padding:0 8px 8px}
.bkawait{color:var(--muted);padding:20px 0}
.bkah{padding:4px 0 10px;border-bottom:1px solid var(--line);margin-bottom:4px}
.bkatitle{font-family:var(--font);font-size:24px;font-weight:700;color:var(--brand,var(--accent))}
.bkaby{font-size:15px;margin-top:2px}
.bkacat{font-size:12.5px;color:var(--muted);margin-top:4px}
.bkas{padding:10px 0 6px;border-bottom:1px solid var(--line)}
.bkas h3{margin:0 0 6px;font-size:14.5px;font-weight:700;color:var(--brand,var(--accent))}
.bkar{display:flex;gap:12px;padding:2px 0}
.bkan{flex:0 0 150px;color:var(--muted)}
.bkav{flex:1;min-width:0;overflow-wrap:anywhere}
.bkat{margin:4px 0 6px;text-align:justify}
.bkaname{font-weight:700;font-size:15px}
.bkafrom,.bkam{font-size:12.5px;color:var(--muted)}
.bka a{color:var(--brand,var(--accent))}
.bkabooks{margin-top:6px}
.bkabooks summary{cursor:pointer;color:var(--brand,var(--accent))}
.bkabooks a{display:block;padding:1px 14px 1px 0}
.bkacredit{display:flex;gap:12px;align-items:center;margin-top:6px}
.bkacredit code{flex:1;font-family:var(--ui);font-size:13px;background:var(--brandSoft,rgba(0,0,0,.04));border-radius:6px;padding:5px 8px}
.bkafix{margin:2px 0;padding-inline-start:20px}
.bkapath{font-size:12.5px}
.bkafoot{display:flex;justify-content:flex-start;padding-top:12px}`;
  document.head.appendChild(st);
}
