// A small library in a temporary folder, in the Otzaria text format, for the tests.
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function makeLibrary() {
  const base = mkdtempSync(join(tmpdir(), 'ok-e2e-'));
  const lib = join(base, 'ספרייה לבדיקה');
  const second = join(base, 'תיקייה שנייה');
  const data = join(base, 'data');
  for (const d of [join(lib, 'תנך'), join(lib, 'חיבורים'), second, data]) mkdirSync(d, { recursive: true });
  writeFileSync(join(lib, 'תנך', 'בראשית.txt'),
    '<h1>בראשית</h1>\n<h2>פרק א</h2>\n(א) בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ\n(ב) וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל פְּנֵי תְהוֹם\n<h2>פרק ב</h2>\n(א) וַיְכֻלּוּ הַשָּׁמַיִם וְהָאָרֶץ וְכָל צְבָאָם\n');
  writeFileSync(join(lib, 'חיבורים', 'קונטרס הבדיקה.txt'),
    '<h1>קונטרס הבדיקה</h1>\n<h2>שער ראשון</h2>\nדבר ראשון שנכתב כאן לצורך בדיקת התוכנה, ובו המילה אבטיחון.\n<h2>שער שני</h2>\nדבר שני, ובו ציטוט: בראשית ברא אלהים את השמים ואת הארץ.\n');
  writeFileSync(join(second, 'ספר נוסף.txt'), '<h1>ספר נוסף</h1>\n<h2>פתיחה</h2>\nטקסט בתיקייה השנייה, ובו המילה רימונית.\n');
  return { base, lib, second, data, ...makePacks(base) };
}

// two book packs built by the program's own pack tool: an open one, and a private one with a more exact text of one of its books
function makePacks(base) {
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const src = (name, books, meta) => {
    const dir = join(base, 'pack-src', name);
    for (const [rel, text] of Object.entries(books)) { const f = join(dir, 'books', rel); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); }
    writeFileSync(join(dir, 'metadata.json'), JSON.stringify(meta));
    return dir;
  };
  const build = (dir, out, args) => execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'build-otzaria', join(dir, 'books'), out, '--metadata', join(dir, 'metadata.json'), '--prefix', 'test', ...args], { cwd: repo, stdio: 'inherit' });
  const openPack = join(base, 'פתוחה.okpack'), privatePack = join(base, 'פרטית.okpack');
  build(src('open', {
    'תנך/תורה/בראשית.txt': '<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא, בנוסח של החבילה הפתוחה\n',
    'משנה/ברכות.txt': '<h1>ברכות</h1>\n<h2>פרק א</h2>\nמאימתי קורין את שמע, ובו המילה תפוזית\n',
  }, [{ title: 'תנך', order: 1 }, { title: 'משנה', order: 2 }]), openPack, ['--id', 'open', '--name', 'חבילה פתוחה', '--priority', '10']);
  build(src('private', {
    'תנך/תורה/בראשית.txt': '<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא, בנוסח המדויק של החבילה הפרטית\n',
  }, []), privatePack, ['--id', 'private', '--name', 'חבילה פרטית', '--priority', '50', '--kind', 'private']);
  // a pack in the library's own order (packtool order): a renamed category, a book before a folder, a bold folder
  const orderedPack = join(base, 'מסודרת.okpack');
  build(src('ordered', {
    'תנך/תורה/בראשית.txt': '<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא\n',
    'תנך/הקדמה למקרא.txt': '<h1>הקדמה למקרא</h1>\nהקדמה\n',
  }, []), orderedPack, ['--id', 'ordered', '--name', 'חבילה מסודרת', '--priority', '10']);
  const rules = join(base, 'order.json');
  writeFileSync(rules, JSON.stringify({ cats: [{ from: ['תנך'], to: ['מקרא'] }], books: [], order: [{ path: ['מקרא'], seq: ['w:test:תנך/הקדמה למקרא', 'c:תורה'] }], bold: [['מקרא', 'תורה']] }));
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'order', orderedPack, rules], { cwd: repo, stdio: 'inherit' });
  // a pack with categories inside categories, for the user's own order and the user's own מאגרים (settings.spec)
  const nestedPack = join(base, 'מקוננת.okpack');
  const bk = t => `<h1>${t}</h1>\n<h2>פרק א</h2>\nטקסט של ${t}\n`;
  build(src('nested', {
    'מקרא/תורה/בראשית.txt': bk('בראשית'), 'מקרא/תורה/שמות.txt': bk('שמות'), 'מקרא/נביאים/יהושע.txt': bk('יהושע'),
    'מקרא/כתובים/תהלים.txt': bk('תהלים'), 'משנה/זרעים/ברכות.txt': bk('ברכות'),
  }, [{ title: 'מקרא', order: 1 }, { title: 'משנה', order: 2 }]), nestedPack, ['--id', 'nested', '--name', 'חבילה מקוננת', '--priority', '10']);
  // a pack with two editions of one book (okorder's book rule "edition"): one row in the list, the edition chosen in the path
  const editionsPack = join(base, 'מהדורות.okpack');
  build(src('editions', {
    'מוסר/כל בו.txt': '<h1>כל בו</h1>\n<h2>סימן א</h2>\nנוסח המהדורה הראשונה, ובו המילה אגסית\n',
    'מוסר/כלבו.txt': '<h1>כלבו</h1>\n<h2>סימן א</h2>\nנוסח המהדורה השנייה, ובו המילה שזיפית\n',
    'מוסר/ספר אחר.txt': '<h1>ספר אחר</h1>\nספר אחר\n',
    'מוסר/מפרשים/פירוש על ספר אחר.txt': '<h1>פירוש על ספר אחר</h1>\nפירוש\n',
    'מוסר/תרגום/תרגום אונקלוס על בראשית.txt': '<h1>תרגום אונקלוס על בראשית</h1>\nבקדמין\n',
    'מוסר/תרגום/תרגום אונקלוס על שמות.txt': '<h1>תרגום אונקלוס על שמות</h1>\nואלין\n',
    'מוסר/תרגום/הקדמה.txt': '<h1>הקדמה</h1>\nהקדמה\n',
  }, []), editionsPack, ['--id', 'eds', '--name', 'חבילת מהדורות', '--priority', '10']);
  const edRules = join(base, 'order-editions.json');
  writeFileSync(edRules, JSON.stringify({ cats: [], books: [{ work: 'test:מוסר/כל בו', edition: 'דפוס ונציה', edition_default: true }, { work: 'test:מוסר/כלבו', title: 'כל בו', edition: 'כתב יד' }] }));
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'order', editionsPack, edRules], { cwd: repo, stdio: 'inherit' });
  // a private pool that marks its own copy of the editions pack's (unmarked) "ספר אחר" as an edition of it
  const edPrivPack = join(base, 'מהדורות-פרטי.okpack');
  const edPriv = src('editions-private', { 'מוסר/ספר אחר.txt': '<h1>ספר אחר</h1>\nנוסח המאגר הפרטי, ובו המילה תאנית\n', 'מוסר/מפרשים/ביאור על ספר אחר.txt': '<h1>ביאור על ספר אחר</h1>\nביאור\n' }, []);
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'build-otzaria', join(edPriv, 'books'), edPrivPack, '--metadata', join(edPriv, 'metadata.json'), '--prefix', 'mine2', '--id', 'eds-private', '--name', 'מאגר פרטי', '--priority', '50', '--kind', 'private'], { cwd: repo, stdio: 'inherit' });
  const edPrivRules = join(base, 'order-editions-private.json');
  writeFileSync(edPrivRules, JSON.stringify({ cats: [], books: [{ work: 'mine2:מוסר/ספר אחר', edition: 'נוסח פרטי' }] }));
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'order', edPrivPack, edPrivRules], { cwd: repo, stdio: 'inherit' });
  // a library offered for download, and a second version of it (an update), served by pack-setup.spec's own small web server
  // (not by the development server: it answers one request at a time, and the download is a request it makes itself)
  const served = f => `http://127.0.0.1:8792/file?path=${encodeURIComponent(f)}`;
  const manifest = join(base, 'manifest.json'), index = join(base, 'packs-index.json');
  const dl1 = join(base, 'dl-1.okpack'), dl2 = join(base, 'dl-2.okpack');
  const dlSrc = (extra) => src('dl' + (extra ? '2' : '1'), Object.assign({ 'משנה/פאה.txt': '<h1>פאה</h1>\n<h2>פרק א</h2>\nאלו דברים שאין להם שיעור, ובו המילה אגסית\n' }, extra || {}), []);
  const dlArgs = v => ['--id', 'dl', '--name', 'ספרייה להורדה', '--priority', '10', '--version', v, '--update-url', served(manifest)];
  build(dlSrc(null), dl1, dlArgs('1'));
  build(dlSrc({ 'משנה/דמאי.txt': '<h1>דמאי</h1>\n<h2>פרק א</h2>\nהקלין שבדמאי, ובו המילה שזיפית\n' }), dl2, dlArgs('2'));
  writeFileSync(index, JSON.stringify({ packs: [{ id: 'dl', name: 'ספרייה להורדה', kind: 'open', about: 'ספרייה לבדיקה', manifest: served(manifest) }] }));
  writeManifest(manifest, '1', dl1);
  // version 2 as the pack tool publishes it: the whole pack, and the changes from version 1 only
  const delta = join(base, 'dl-1-2.okdelta'), manifest2 = join(base, 'manifest-2.json');
  const tool = (...a) => execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', ...a], { cwd: repo, stdio: 'inherit' });
  tool('diff', dl1, dl2, delta);
  tool('manifest', dl2, 'http://127.0.0.1:8792', manifest2, '--delta', delta);
  // the ready search index of version 1, as the books repository publishes it beside the pack
  const okindex = join(base, 'dl-1.okindex');
  const ix = JSON.parse(execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'index', dl1, join(base, 'dl-1-index'), '--okindex', okindex], { cwd: repo }).toString().trim().split('\n').pop());
  const indexInfo = { name: 'dl.okindex', url: served(okindex), size: ix.okindex.size, sha256: ix.okindex.sha256, corpus_version: ix.corpus_version };
  // a private library built from a folder of the user's own files (packtool build-folder): a PDF kept whole inside, and a text book
  const folder = join(base, 'pack-src', 'folder');
  mkdirSync(join(folder, 'סרוקים'), { recursive: true });
  writeFileSync(join(folder, 'סרוקים', 'ספר מודפס.pdf'), textPdf(['Zebrafinch on the first page', 'Kingfisher on the second page']));
  writeFileSync(join(folder, 'הערות.txt'), '<h1>הערות</h1>\n<h2>פרק א</h2>\nהערה שכתבתי, ובו המילה תותית\n');
  const map = join(base, 'folder-map.tsv');
  writeFileSync(map, '# file\ttitle\tcategory\torder\nסרוקים/ספר מודפס.pdf\tספר מודפס\tספרים שלי/סרוקים\t1\nהערות.txt\t\tספרים שלי\t2\n');
  const folderPack = join(base, 'מתיקייה.okpack');
  const buildFolder = (out, v) => execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'build-folder', folder, map, out, '--id', 'mine', '--name', 'הספרים שלי', '--version', v, '--cache', join(base, 'folder-cache')], { cwd: repo, stdio: 'inherit' });
  buildFolder(folderPack, '1');
  // its next versions, sent by hand as update files: v2 changes the text book (the PDF stays), v3 adds a book
  const folderPack2 = join(base, 'מתיקייה-2.okpack'), folderPack3 = join(base, 'מתיקייה-3.okpack');
  writeFileSync(join(folder, 'הערות.txt'), '<h1>הערות</h1>\n<h2>פרק א</h2>\nהערה שתוקנה, ובו המילה פטלית\n');
  buildFolder(folderPack2, '2');
  writeFileSync(join(folder, 'עוד.txt'), '<h1>עוד</h1>\nספר שנוסף\n');
  writeFileSync(map, readFileSync(map, 'utf8') + 'עוד.txt\t\tספרים שלי\t3\n');
  buildFolder(folderPack3, '3');
  const folderDelta12 = join(base, 'מתיקייה-1-2.okdelta'), folderDelta23 = join(base, 'מתיקייה-2-3.okdelta');
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'diff', folderPack, folderPack2, folderDelta12], { cwd: repo, stdio: 'inherit' });
  execFileSync('cargo', ['run', '--release', '-q', '-p', 'packtool', '--', 'diff', folderPack2, folderPack3, folderDelta23], { cwd: repo, stdio: 'inherit' });
  // a pack with a masechet of the Bavli, for the lesson tool (yk.spec), and a folder of the tool's files (the form of a copy it makes), for loading it
  const bavliPack = join(base, 'בבלי.okpack');
  build(src('bavli', {
    'תלמוד בבלי/סדר קדשים/תמיד.txt': '<h1>תמיד</h1>\n<h2>דף כה:</h2>\nמַתְנִי׳ <strong><big>בִּשְׁלֹשָׁה</big></strong> מְקוֹמוֹת הַכֹּהֲנִים שׁוֹמְרִים, אָמַר רַבִּי יְהוּדָה: הוֹלֵךְ לוֹ\n<h2>דף כו.</h2>\nבִּמְסִבָּה הַהוֹלֶכֶת.\nגְּמָ׳ <big><strong>מְנָא</strong></big> הָנֵי מִילֵּי? אָמַר אַבָּיֵי.\n<br><strong><big>הֲדַרַן עֲלָךְ בִּשְׁלֹשָׁה מְקוֹמוֹת</big></strong>\n<h2>דף כח:</h2>\nמַתְנִי׳ <strong><big>רָאָה</big></strong> אֲחִיו שֶׁיָּרַד, וְהֵם רָצִים וּבָאִים.\n',
  }, [{ title: 'תלמוד בבלי', order: 1 }]), bavliPack, ['--id', 'bavli', '--name', 'בבלי לבדיקה', '--priority', '10']);
  const ykOld = join(base, 'ירוץ קורא ישן');
  for (const d of ['notes', 'media', 'models']) mkdirSync(join(ykOld, 'user', d), { recursive: true });
  writeFileSync(join(ykOld, 'user', 'notes', '36.json'), JSON.stringify({ n1: { html: 'ביאור שיובא מהתוכנה הישנה', images: [{ type: 'image', path: 'user/media/pic.png', name: 'pic.png' }] } }));
  writeFileSync(join(ykOld, 'user', 'media', 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  writeFileSync(join(ykOld, 'user', 'models', 'model.html'), '<!doctype html><title>model</title><p>מודל לבדיקה</p>');
  writeFileSync(join(ykOld, 'user', 'state.json'), JSON.stringify({ last: '36', pos: { '36': { i: 2, frac: 0, daf: 'כו.' } } }));
  return { bavliPack, ykOld, editionsPack, edPrivPack, openPack, privatePack, orderedPack, nestedPack, folderPack, folderPack2, folderDelta12, folderDelta23, dl1, dl2, manifest, manifest2, index, indexUrl: served(index), okindex, indexInfo };
}

/** a small PDF with a line of real text on each page (the standard Helvetica font, so its text layer can be read);
    opts.outline [[title, page index]] = the document's own table of contents, opts.links [[from page, to page]] = a link
    on that page (a box around its text) to another page */
export function textPdf(pages, opts = {}) {
  const outline = opts.outline || [], links = opts.links || [];
  const np = pages.length, pageObj = i => 4 + i * 2;
  const objs = [`<< /Type /Catalog /Pages 2 0 R${outline.length ? ` /Outlines ${3 + np * 2 + 1} 0 R` : ''} >>`, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${np} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  // objects after the pages: the outline root, its items, then the links
  const after = 3 + np * 2 + 1; const linkBase = after + (outline.length ? 1 + outline.length : 0);
  pages.forEach((t, i) => {
    const s = `BT /F1 20 Tf 40 300 Td (${t}) Tj ET`;
    const annots = links.map((l, k) => l[0] === i ? `${linkBase + k} 0 R` : '').filter(Boolean);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
    objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  if (outline.length) {
    objs.push(`<< /Type /Outlines /First ${after + 1} 0 R /Last ${after + outline.length} 0 R /Count ${outline.length} >>`);
    outline.forEach(([title, pg], k) => objs.push(`<< /Title (${title}) /Parent ${after} 0 R${k ? ` /Prev ${after + k} 0 R` : ''}${k < outline.length - 1 ? ` /Next ${after + k + 2} 0 R` : ''} /Dest [${pageObj(pg)} 0 R /Fit] >>`));
  }
  links.forEach(([, to]) => objs.push(`<< /Type /Annot /Subtype /Link /Rect [30 280 380 330] /Border [0 0 0] /Dest [${pageObj(to)} 0 R /Fit] >>`));
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

/** a scanned book in small: two pages, each one picture (64 x 64, its top-left quarter and a bar along its bottom dark,
    the rest white) that fills the page — page 1 packed as JBIG2 (black and white), page 2 as JPEG 2000 (colour), the two
    ways a scan is packed that a PDF library needs a decoder of its own for. Returns the file's bytes. */
export function scanPdf() {
  const jb2 = Buffer.from('AAAAADAAAQAAABMAAABAAAAAQAAAAAAAAAAAAAAAAAAAASYAAQAAAC0AAABAAAAAQAAAAAAAAAAAAAEmoNX///////////////j///+TUDw3//wAQAQ=', 'base64');
  const jp2 = Buffer.from('AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAQAAAAEAAAwcHAAAAAAAPY29scgEAAAAAABAAAAPLanAyY/9P/1EALwAAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAUEBAAB/1wAE0BASEhQSEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAADRAAB/5PPtBQFfom7Kt+AKAez6JQS34AoB7PolBLH2gsfaCwPnCAF7S1czwn2DpAPCW3Ty8/AGj7QWD6gUA0xGZb3twnWBQU/CW3W4r/PwBo+0Fg+oFANMRmW97cJ1gUFPwlt1uK/x9oVH2h8D5w4Ff83mLYHh3dO2QAoLzXJ5B0XmEZnvuYw7xX8KpCdin/PwC5+AhB9QOAV/11QAk6eaHbibgAoLzXJ5B0XnaKCLcGdPW8V/CqQ62AZz8AufgIQfUDgFf9dUAJOnmh24m4AKC81yeQdF52igi3BnT1vFfwqkOtgGcfaHx9o1B9QOCFtAl3XZ8wCMmckvunubwDKILtFmUjz1In8p25sdlM3q6x/enOnzXefJN06tM7XR8/AQn4DUPtCACFtAl3XZ1Fd3i5lGO4NKL8AyiC7RZlI89SJ/KujQu1vUBTu5fiC4KQ5fSTdOrTO2d7Vz8BCfgNQ+0IAIW0CXddnUV3eLmUY7g0ovwDKILtFmUjz1In8q6NC7W9QFO7l+ILgpDl9JN06tM7Z3tXH2icfaPwfUDg18jechRhX49GU0FzgH2EHdkmKZ2qBudDIswtvQdVz0xYhH2vgsb4BqJvjI6UekWb/f4L/OrLo0CfPwFp+BHD7QkA18jechRhX49itz22Pr9Zl2eQ6CV9/Z2qBudDIswtvQdVz00n8gGDTf9dZIQmVTz1T5RHkNXFdQoeC/zqy6NWnLn/PwFp+BHD7QkA18jechRhX49itz22Pr9Zl2eQ6CV9/Z2qBudDIswtvQdVz00n8gGDTf9dZIQmVTz1T5RHkNXFdQoeC/zqy6NWnLn/H2h8faPQfUChe+sUnbvR8HydLocMB7qnEMOoD4m3/blmIRQrMRcAAABhHoZ7vhICW+gwLUD/IMgKUn8/APn4F0H1AgMgx9+GUyGskz1++Kzavf8gx2/MZ7bULR5+4QcMAwjq6xQBgBkzvoCwUvkgpQgBgWoFjyRgprSCuZ7BTWkHIMfsLz8A+fgXQfUCAyDH34ZTIayTPX74rNq9/yDHb8xnttQtHn7hBwwDCOrrFAGAGTO+gLBS+SClCAGBagWPJGCmtIK5nsFNaQcgx+wv/2Q==', 'base64');
  const B = s => Buffer.from(s, 'latin1');
  const stream = (dict, body) => Buffer.concat([B(`<< ${dict} /Length ${body.length} >>\nstream\n`), body, B('\nendstream')]);
  const pageOf = (content, img) => B(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`);
  const draw = B('q 200 0 0 200 0 0 cm /Im0 Do Q');
  const image = 'Type /XObject /Subtype /Image /Width 64 /Height 64';
  const objs = [B('<< /Type /Catalog /Pages 2 0 R >>'), B('<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>'),
    pageOf(4, 5), stream('', draw), stream(`/${image} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode`, jb2),
    pageOf(7, 8), stream('', draw), stream(`/${image} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode`, jp2)];
  const parts = [B('%PDF-1.5\n')]; const offs = []; let at = parts[0].length;
  objs.forEach((o, i) => { const b = Buffer.concat([B(`${i + 1} 0 obj\n`), o, B('\nendobj\n')]); offs.push(at); at += b.length; parts.push(b); });
  parts.push(B(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

/** the update file of the library offered for download: its version, and the file of that version */
export function writeManifest(manifest, version, file) {
  const b = readFileSync(file);
  const url = `http://127.0.0.1:8792/file?path=${encodeURIComponent(file)}`;
  writeFileSync(manifest, JSON.stringify({ format: 1, id: 'dl', name: 'ספרייה להורדה', kind: 'open', version, file: { name: 'dl.okpack', url, size: b.length, sha256: createHash('sha256').update(b).digest('hex') }, deltas: [] }));
}
