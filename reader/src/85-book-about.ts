/* "אודות הספר" (the owner's request, Dec 2026): the book's ⋯ menu, in the text view and in the PDF viewer, opens
   the central window with what is known of the book that is shown — of THIS edition, as each edition is a book
   of its own. ONE compact table, no scrolling (the owner's design, Dec 21 2026): the book and its place in the
   library, the author (with their article in the Hebrew Wikipedia when a source gives it, and their other books;
   kept once per author in the pack, so one correction serves every book of theirs), the library and its version,
   where the text comes from (a link when there is a digital source), our own changes of it and who made them,
   the license (linked), what the program lets do with it, a ready credit line, the size (lines and words, or a
   PDF's pages), other editions in the library, and a link that reports a mistake through "כתבו לנו".
   The owner's rule: NOTHING is invented. What is not known is not shown at all (the engine's `book_about`,
   about.rs, reads only what the pack carries). */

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

/** a row of the window's one table: its name and its value (already HTML), or nothing when the value is empty */
function bkaRow(name: string, value: string | null | undefined, cls = ''): string {
  return value ? `<div class="bkan${cls}">${esc(name)}</div><div class="bkav${cls}">${value}</div>` : '';
}
/** an address of a source (opens in the browser): only http(s) */
const bkaUrl = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);
/** a link of the source's own, or its name alone */
function bkaLink(l: Engine.AboutLink | null | undefined): string {
  if (!l || !l.name) return '';
  return bkaUrl(l.url) ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)}</a>` : esc(l.name);
}
const bkaNum = (n: number) => n.toLocaleString('he-IL');
function bkaSize(b: number | null | undefined): string {
  if (!b) return '';
  return b >= 1 << 30 ? (b / (1 << 30)).toFixed(1) + ' GB' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
}
/** the parts of a value, joined by a thin dot */
const bkaDots = (xs: (string | null | undefined | false)[]) => xs.filter(x => x && String(x).trim()).join(' <span class="bkam">·</span> ');

/** a PDF's pages and whether it has text to search: the PDF viewer knows the pages of the book it shows,
    and the engine's text of it has a heading for every page, or its notice that there is no text layer */
async function bkaPdf(f: Reader.Book): Promise<string[]> {
  let pages = PDFV.path === f.path ? Number(PDFV.n) || 0 : 0;
  let text = '';
  try { text = await getBookText(f); } catch(e) { text = ''; }
  const noText = await pdfHasNoText(f);
  if (!pages && !noText) pages = (text.match(/<h2>עמוד /g) || []).length;
  return [pages ? bkaNum(pages) + ' עמודים' : '', noText ? 'סריקה בלי שכבת טקסט' : 'עם שכבת טקסט'];
}

/** the book's name, and under it its place in the library */
function bkaHead(title: string, place: string): string {
  return `<div class="bkan">הספר</div><div class="bkav"><div class="bkatitle">${esc(title)}</div>${place ? `<div class="bkacat">${place}</div>` : ''}</div>`;
}

async function bkaPackHtml(f: Reader.Book, a: Engine.BookAbout): Promise<string> {
  const p = a.pack;
  const title = a.title || f.title;
  const rows: string[] = [bkaHead(title, a.category.map(esc).join(' ‹ '))];

  // the author: their name, their article in the Hebrew Wikipedia (NetFree sends its users to המכלול by itself), their other books
  for (const x of a.authors) {
    const books = x.books.slice(0, 200);
    const wiki = bkaUrl(x.wiki) ? ` <a class="bkawiki" href="${esc(x.wiki)}" target="_blank" rel="noopener">הערך בוויקיפדיה</a>` : '';
    const list = books.length ? `<details class="bkabooks"><summary>ספרים נוספים של המחבר (${bkaNum(books.length)})</summary><div>${books.map(b => `<a href="#" data-bkwork="${esc(b.work)}" data-bkpack="${esc(b.pack)}">${esc(b.title)}</a>`).join('')}</div></details>` : '';
    rows.push(bkaRow('המחבר', `<span class="bkaname">${esc(x.name)}</span>${wiki}${list}`));
  }

  rows.push(bkaRow('מאגר', bkaDots([esc(p.name), p.version ? `<span class="bkam">גרסה ${esc(p.version)}</span>` : ''])));
  // the source: the digital source as a link when it has one, else what the text was made from; the printed edition beside it
  const from = a.text_from.map(e => esc(e.title)).join(', ');
  const src = bkaLink(a.source) || from;
  rows.push(bkaRow('מקור הספר', bkaDots([src, a.edition ? esc(a.edition) : '', src === from ? '' : from])));
  // a more exact text, served in the place of another library's book (the setting exactTexts)
  if (a.instead_of) rows.push(bkaRow('נוסח', `מוצג נוסח מדויק יותר, מתוך ${esc(p.name)}`));
  // our own changes of the book, and who made them
  if (a.fixes.length) rows.push(bkaRow('שינויים בספר', `${a.fixes.map(esc).join('; ')} <span class="bkam">(בידי @@APP_NAME@@)</span>`));

  const lic = a.license ? (bkaUrl(a.license_url) ? `<a href="${esc(a.license_url)}" target="_blank" rel="noopener">${esc(a.license)}</a>` : esc(a.license)) : '';
  rows.push(bkaRow('רישיון', bkaDots([lic, a.notes ? `<span class="bkam">${esc(a.notes)}</span>` : ''])));
  // a book's own export (the owner's rule, Dec 20 2026): every book, a book of אשכולות too, unless its pack lists it in export_block
  rows.push(bkaRow('בתוכנה מותר', bookNoExport(f) ? 'קריאה, העתקה והדפסה (לא ייצוא)' : 'קריאה, העתקה, הדפסה וייצוא'));
  const credit = [title, a.authors.map(x => x.name).join(', '), a.edition, a.source && a.source.name ? 'מקור: ' + a.source.name : '', a.license ? 'רישיון: ' + a.license : '']
    .filter(x => x && String(x).trim()).join('. ') + '.';
  rows.push(bkaRow('שורת קרדיט', `<span class="bkacredit"><code id="bkaCredit">${esc(credit)}</code><a href="#" class="bkacopy" id="bkaCopy">העתקה</a></span>`));

  const isPdf = f.ext === 'pdf' || !!a.file_mime;
  rows.push(bkaRow('גודל', bkaDots(isPdf ? [...await bkaPdf(f), bkaSize(a.file_size)]
    : [a.lines ? bkaNum(a.lines) + ' שורות' : '', a.words ? bkaNum(a.words) + ' מילים' : ''])));
  rows.push(bkaRow('מהדורות נוספות', bkaCopies(f)));

  return `<div class="bkag">${rows.join('')}</div><div class="bkafoot"><a href="#" id="bkaReport">דיווח על טעות בספר</a></div>`;
}

/** the other books of this title in the library (other editions, other libraries), the book itself left out */
function bkaOtherCopies(f: Reader.Book): Reader.Book[] {
  const t = (f.title || '').trim();
  if (!t) return [];
  return LIB.files.filter(g => g !== f && g.supported && (g.title || '').trim() === t && libShown(g)).slice(0, 20);
}
function bkaCopies(f: Reader.Book): string {
  return bkaOtherCopies(f).map(g => {
    const where = g.pack ? (g.pack.edition && g.pack.edition.name) || g.pack.name : 'מהתיקיות שלך';
    return `<a href="#" data-bkopen="${esc(g.path)}">${esc(where)}</a>`;
  }).join(', ');
}

/** a book of the user's own folders: only what its file tells */
async function bkaFileHtml(f: Reader.Book): Promise<string> {
  const isPdf = f.ext === 'pdf';
  const when = f.mtime ? new Date(f.mtime).toLocaleDateString('he-IL') : '';
  const rows = [
    bkaHead(f.title || f.name, 'מהתיקיות שלך'),
    bkaRow('מיקום', `<span dir="ltr" class="bkapath">${esc(f.path)}</span>`),
    bkaRow('הקובץ', bkaDots([esc(f.ext.toUpperCase()), bkaSize(f.size), when ? 'עודכן ' + esc(when) : ''])),
    isPdf ? bkaRow('גודל', bkaDots(await bkaPdf(f))) : '',
    bkaRow('מהדורות נוספות', bkaCopies(f)),
  ];
  return `<div class="bkag">${rows.join('')}</div>`;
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
  if (copy && line) copy.onclick = (ev: MouseEvent) => { ev.preventDefault(); void navigator.clipboard.writeText(line.textContent || '').then(() => toast('שורת הקרדיט הועתקה'), () => toast('ההעתקה לא הצליחה')); };
  const rep = host.querySelector<HTMLElement>('#bkaReport');
  if (rep) rep.onclick = (ev: MouseEvent) => {
    ev.preventDefault();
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
  st.textContent = `.bka{font-size:14px;line-height:1.5;color:var(--ink);padding:0 6px 6px}
.bkawait{color:var(--muted);padding:20px 0}
.bkag{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:0 14px}
.bkag>.bkan,.bkag>.bkav{padding:5px 0;border-bottom:1px solid var(--line)}
.bkan{color:var(--muted);white-space:nowrap}
.bkav{overflow-wrap:anywhere}
.bkatitle{font-family:var(--font);font-size:20px;font-weight:700;line-height:1.3;color:var(--brand,var(--accent))}
.bkacat{font-size:12.5px;color:var(--muted)}
.bkaname{font-weight:700}
.bkawiki{font-size:12.5px;margin-inline-start:8px}
.bkam{font-size:12.5px;color:var(--muted)}
.bka a{color:var(--brand,var(--accent))}
.bkabooks summary{cursor:pointer;color:var(--brand,var(--accent));font-size:13px}
.bkabooks>div{max-height:150px;overflow:auto;columns:2;column-gap:16px;font-size:13px}
.bkabooks a{display:block}
.bkacredit{display:flex;gap:6px;align-items:center}
.bkacredit code{flex:1;font-family:var(--ui);font-size:12.5px;background:var(--brandSoft,rgba(0,0,0,.04));border-radius:6px;padding:3px 8px}
.bkacopy{font-size:12.5px;white-space:nowrap}
.bkapath{font-size:12.5px}
.bkafoot{padding-top:8px;font-size:13px}`;
  document.head.appendChild(st);
}
