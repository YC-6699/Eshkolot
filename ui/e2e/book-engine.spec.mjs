// Opening a book in the desktop program: the engine (crates/okcore/src/booktext.rs, bookparse.rs …) converts
// the file and finds its structure, links the library, aligns, maps commentaries. The window once did all this
// in JavaScript; these tests hold the engine to what that code gave, kept in expected/book-engine.json
// (recorded from it before it was removed). A change in what the engine gives must be a change made on purpose:
// then update that file.
import { test, expect } from '@playwright/test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXP = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'expected', 'book-engine.json'), 'utf8'));
// the test folders' random names and Windows' separators are not part of the answer
const same = v => Array.isArray(v) ? v.map(same) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [same(k), same(x)])) : typeof v === 'string' ? v.replace(/\\/g, '/').replace(/ok-[a-z-]+?-[A-Za-z0-9]{6}(?=\/)/g, '<dir>') : v;

const lib = JSON.parse(process.env.OK_E2E);
const READER = '/index.html?desk=1';
const dir = mkdtempSync(join(tmpdir(), 'ok-books-'));

// ---- files of every kind
const files = {};
const put = (name, text) => { writeFileSync(join(dir, name), text); files[name] = join(dir, name); };
// a mishna without headings, broken into short lines like a printed page
const mishna = ['מסכת ברכות', 'פרק ראשון'];
for (let p = 1; p <= 3; p++) {
  if (p > 1) mishna.push(`פרק ${['', 'ראשון', 'שני', 'שלישי'][p]}`);
  for (const m of ['א', 'ב', 'ג', 'ד']) {
    mishna.push(`[${m}] מאימתי קורין את שמע בערבית`, 'משעה שהכהנים נכנסים לאכול', 'בתרומתן עד סוף האשמורה הראשונה', 'דברי רבי אליעזר.', '');
  }
}
put('משניות.txt', mishna.join('\n'));
put('פרידברג.txt', ['כתאב אלאמאנאת', 'סעדיה גאון', '──────────────', '[עמ\' 5]', ...mishna.slice(0, 30), '[עמ׳ 6]', 'סוף הדבר.'].join('\r\n'));
put('פרידברג.json', JSON.stringify({ TitleName: 'ספר הבדיקה', AuthorName: 'המחבר', Editor: 'העורך', PublisherYear: 1900,
  Content: [{ PageNumber: 1, rows: [{ Text: 'פרק א' }, { Text: 'שורה +ראשונה~ ובה {מילה} מודגשת' }] }, { PageNumber: '2', rows: [{ Text: 'שורה שנייה' }, { Text: 7 }] }] }));
put('ספריא.json', JSON.stringify({ heTitle: 'ספר מספריא', text: [['פסוק א', 'פסוק ב'], ['פסוק ג', ['עמוק', 'עמוק יותר']]] }));
put('ספריא-עניינים.json', JSON.stringify({ title: 'Book', text: { 'הקדמה': ['א', 'ב'], 'גוף': [['ג'], ['ד']] } }));
// Word and ODT files are built with Python's zip (the same parts Word and LibreOffice write)
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docx = (name, body, styles) => ({ name, parts: { '[Content_Types].xml': '<Types/>', 'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`, ...(styles ? { 'word/styles.xml': `<?xml version="1.0"?><w:styles ${W}>${styles}</w:styles>` } : {}) } });
const P = (t, o = {}) => `<w:p>${o.style ? `<w:pPr><w:pStyle w:val="${o.style}"/></w:pPr>` : o.ol != null ? `<w:pPr><w:outlineLvl w:val="${o.ol}"/></w:pPr>` : ''}${[].concat(t).map(r => typeof r === 'string' ? `<w:r><w:t xml:space="preserve">${r}</w:t></w:r>` : `<w:r><w:rPr><w:b${r.off ? ' w:val="0"' : ''}/></w:rPr><w:t>${r.b}</w:t><w:tab/><w:t>&amp;סוף</w:t><w:br/></w:r>`).join('')}</w:p>`;
const zips = [
  docx('כותרות.docx', P('ספר בוורד', { style: 'Title' }) + P('פרק א', { style: '1' }) + P(['טקסט ', { b: 'מודגש' }, ' "ועוד"']) + P('פרק ב', { style: 'Heading2' }) + P([{ b: 'לא מודגש', off: true }]) + P('לפי רמה', { ol: 1 }) + P('גוף', { ol: 9 }) + P('') + `<w:tbl><w:tr><w:tc>${P('בתא')}</w:tc></w:tr></w:tbl>`,
    '<w:style w:styleId="1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Heading2"><w:name w:val="Heading 2"/></w:style><w:style w:styleId="Title"><w:name w:val="Title"/></w:style>'),
  docx('משנה.docx', mishna.slice(0, 25).map(l => P(l)).join('')),
  { name: 'מסמך.odt', parts: { mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h text:outline-level="1">פרק <text:span>א</text:span></text:h><text:p>שורה<text:s text:c="3"/>ראשונה<text:tab/>ועוד<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>הערה &lt;קטנה&gt;</text:p></text:note-body></text:note> אחרי</text:p><text:list><text:list-item><text:p>ברשימה</text:p></text:list-item></text:list><text:h text:outline-level="2">פרק ב<text:note><text:note-citation>2</text:note-citation><text:note-body><text:p>לא בכותרת</text:p></text:note-body></text:note></text:h><text:p>  </text:p></office:text></office:body></office:document-content>' } },
  // an Excel synopsis: shared strings (also in several runs), inline strings, numbers, empty places
  { name: 'סינופסיס בדיקה, ב.xlsx', parts: {
    '[Content_Types].xml': '<Types/>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="מילים" sheetId="1" r:id="rId1"/><sheet name="שורות" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>כתב יד</t></si><si><r><t>מינכן </t></r><r><rPr><b/></rPr><t>95</t></r></si><si><t xml:space="preserve"> ‏ואמר &amp; רבי </t></si></sst>',
    'xl/worksheets/sheet1.xml': '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="E1" t="inlineStr"><is><t>וטיקן</t></is></c></row><row r="3"><c r="A3"><v>12</v></c><c r="B3" t="s"><v>2</v></c><c r="AA3" t="str"><v>נוסחה</v></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>',
  } },
];
writeFileSync(join(dir, 'zips.json'), JSON.stringify(zips));
execFileSync('python3', ['-c', `import json,sys,zipfile,os
d=sys.argv[1]
for z in json.load(open(os.path.join(d,'zips.json'),encoding='utf-8')):
    with zipfile.ZipFile(os.path.join(d,z['name']),'w',zipfile.ZIP_DEFLATED) as f:
        for k,v in z['parts'].items(): f.writestr(k,v)
`, dir]);
for (const z of zips) if (!z.name.endsWith('.xlsx')) files[z.name] = join(dir, z.name);
const xlsx = join(dir, zips[zips.length - 1].name);
rmSync(join(dir, 'zips.json'));

// ---- books in the reader's format, of every structure
const books = {
  'תנך': '<h1>בראשית</h1>\n<h2>פרק א</h2>\n(א) בראשית\n(ב) והארץ\n<h2>פרק ב</h2>\nויכלו\n<h3>פסוקים ג-ה</h3>\nשורה\n',
  'בבלי': '<h1>ברכות</h1>\n<h2>דף ב.</h2>\nמשנה\n<h2>דף ב:</h2>\nגמרא\n<h2>ג עמוד א</h2>\nעוד\n<h3>הערה</h3>\nשורה\n',
  'משנה': '<h1>משנה</h1>\n<h2>מסכת ברכות</h2>\n<h3>פרק ראשון</h3>\n<h4>משנה א</h4>\nמאימתי\n<h4>משנה ב</h4>\nהיה קורא\n<h2>מסכת פאה</h2>\n<h3>פרק א</h3>\nאלו דברים\n',
  'סוגריים': '<h1>ספר</h1>\n<h2>פרק א</h2>\n[א] שורה\nהמשך\n[ב] שורה\n[ג] שורה\n[ד] שורה\n<h2>פרק ב</h2>\n[א] שורה\n[ה] שורה\n',
  'שערים': '<h1>ספר</h1>\nפתיחה בלי כותרת\n<h2>הקדמה</h2>\nטקסט\n<h2>שער ראשון</h2>\nטקסט\n<h3>סימן 12</h3>\nטקסט\n<H2 class="x">שער שני</H2>  \nטקסט\n<h2>שער שני</h2> אחרי\n',
  'שמות': '<h1>הלכות</h1>\n<h2>הלכות שבת</h2>\n<h3>פרק א</h3>\nא\n<h3>פרק ב</h3>\nב\n<h2>הלכות עירובין</h2>\n<h3>פרק א</h3>\nג\n',
  'בלי כותרות': '<h1>ספר ארוך</h1>\n' + Array.from({ length: 900 }, (_, i) => 'שורה ' + i).join('\n'),
  'כותרות אחרות': '<h1>ספר</h1>\n<h3>הקדמה</h3>\nא\n<h3>פתיחה</h3>\nב\n',
  'ריק': '',
  'עם BOM': '﻿<h1>ספר</h1>\r\n<h2>פרק א</h2>\r\nשורה\r\n',
};

test.describe.configure({ mode: 'serial' });

test("the engine converts every kind of file exactly as the reader's own code did", async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  for (const [name, disk] of Object.entries(files)) {
    const r = await page.evaluate(async ({ name, disk }) => {
      const stem = name.replace(/\.[^.]+$/, ''), ext = name.split('.').pop();
      const meta = { path: 'בדיקה/' + name, name: stem, ext, title: stem, getFile: () => new DESK.DFileHandle(disk, name).getFile() };
      const eng = await DESK.call('book_text', { path: disk, name: stem });
      return { eng: eng.text, bib: eng.bib };
    }, { name, disk });
    const x = EXP['text:' + name];
    expect(r.eng, name).toBe(x.text);
    expect(r.bib ?? null, name).toEqual(x.bib);
  }
});

test("the engine finds the structure of every kind of book exactly as the reader's own code did", async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  const all = { ...books };
  // and the converted files too
  for (const [name, disk] of Object.entries(files)) all[name] = (await page.evaluate(({ disk, name }) => DESK.call('book_text', { path: disk, name }), { disk, name: name.replace(/\.[^.]+$/, '') })).text;
  for (const [title, text] of Object.entries(all)) {
    const r = await page.evaluate(async ({ title, text }) => {
      const canon = x => Array.isArray(x) ? x.map(canon) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).filter(k => k !== 'lines').sort().map(k => [k, canon(x[k])])) : x;
      const pick = b => canon({ E: b.E, units: b.units, depth: b.depth, ud: b.ud, addrLevels: b.addrLevels, dom: b.dom, kind0: b.kind0, unitOfVal: [...b.unitOfVal] });
      const meta = { id: 0, title };
      const eng = bookFromEngine(await DESK.call('book_parse', { text, title }), meta);
      return { eng: JSON.stringify(pick(eng)) };
    }, { title, text });
    expect(JSON.parse(r.eng), title).toEqual(EXP['parse:' + title]);
  }
});

test('books of a pack and of the disk open through the engine', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  const r = await page.evaluate(async ({ pack, word }) => {
    const cat = await DESK.call('pack_catalog', { paths: [pack] });
    const b = cat.books[0];
    const p = await DESK.call('book_open', { pack, id: b.id, title: b.title });
    const w = await DESK.call('book_open', { path: word, name: 'כותרות', title: 'כותרות' });
    return { pack: p.units.length, packText: p.E.map(e => e.html).join(' '), word: w.E.map(e => e.html).join(' ') };
  }, { pack: lib.openPack, word: files['כותרות.docx'] });
  expect(r.pack).toBeGreaterThan(0);
  expect(r.packText).toMatch(/תפוזית|בנוסח/);
  expect(r.word).toContain('<b>מודגש ');
});

test('Word, ODT, JSON and texts without headings are searched through the fast index, the same as reading them', async ({ page }) => {
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(dir) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(n => LIB.ready && LIB.files.filter(f => f.supported).length === n, Object.keys(files).length);
  await page.waitForFunction(n => FAST.st && FAST.st.ready && FAST.st.ok === n, Object.keys(files).length, { timeout: 60_000 });
  await page.goto(READER + '#search=1');
  await page.waitForFunction(() => FAST.st && FAST.st.ready, null, { timeout: 60_000 });
  const run = async (q) => {
    await page.evaluate(q => { SRCH.stat = ''; SRCH.q = q; runCorpusSearch(); }, q);
    await page.waitForFunction(() => !SRCH.running && SRCH.stat);
    // (the index answers by itself: every result is asked of it)
    return page.evaluate(async () => ({ live: !!SRCH.live && !SRCH.groups.size, hits: (await srAllHits(20000)).flatMap(b => b.hits.map(x => [b.f.name, x.i, x.ref, x.snip, x.score].join('|'))).sort() }));
  };
  const T = (text) => ({ text, pre: true, plene: true, suf: true });
  const basic = (...w) => ({ mode: 'basic', terms: w.map(x => T(x)), not: '', dist: 5, order: false, notes: false, cats: null });
  const seen = new Set();
  for (const q of [basic('מאימתי'), basic('קורין', 'שמע'), basic('מודגש'), basic('ראשונה'), basic('עמוק'), basic('מילה'), basic('הכהנים')]) {
    const fast = await run(q);
    expect(fast.live, JSON.stringify(q)).toBe(true);
    expect(fast.hits, JSON.stringify(q)).toEqual(EXP['search:' + JSON.stringify(q)]);
    for (const h of fast.hits) seen.add(h.split('|')[0]);
  }
  // the other tests begin with a new installation: the file search forgets this folder
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
  // every kind of file answered
  expect([...seen].sort()).toEqual([...new Set(Object.keys(files).map(n => n.replace(/\.[^.]+$/, '')))].filter(n => n !== 'ספריא-עניינים').sort());
});

test("the engine links editions, commentaries and translations exactly as the reader's own code did", async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  const paths = [
    'ספרייה/תנך/תורה/בראשית.txt', 'ספרייה/תנך/תורה/שמות.txt', 'ספרייה/תנך/נביאים/שמואל א.txt', 'ספרייה/תנך/כתובים/תהילים.txt',
    'ספרייה/כתר ארם צובה/בראשית.txt', 'ספרייה/אחר/בראשית.txt',
    'ספרייה/מפרשי המקרא/רש"י/רש"י על בראשית.txt', 'ספרייה/מפרשי המקרא/רמב"ן/רמב"ן על התורה/רמב"ן על שמות.txt', 'ספרייה/מפרשי המקרא/מצודות/מצודת דוד על שמואל א.txt',
    'ספרייה/תרגומים/אונקלוס/תרגום אונקלוס על בראשית.txt', 'ספרייה/פירושים/ראשונים/אבן עזרא על תהלים.txt',
    'ספרייה/משנה/סדר זרעים/משנה ברכות.txt', 'ספרייה/משנה/סדר זרעים/משנה פאה.txt', 'ספרייה/משנה נוסח הדפוסים/ברכות.txt',
    'ספרייה/תלמוד בבלי/סדר זרעים/ברכות.txt', 'ספרייה/תלמוד ירושלמי/ברכות.txt', 'ספרייה/תוספתא/ברכות.txt',
    'ספרייה/מפרשי התלמוד/ראשונים/תוספות/תוספות על ברכות.txt', 'ספרייה/מפרשי התלמוד/ראשונים/רש"י על ברכות.txt', 'ספרייה/מפרשי המשנה/ברטנורא/ברטנורא על משנה ברכות.txt',
    'ספרייה/הלכה/משנה תורה/הלכות שבת.txt', 'ספרייה/הלכה/כסף משנה על הלכות שבת.txt', 'ספרייה/הערות/הערות על בראשית.txt', 'ספרייה/ביאורים/ביאור לספר שמות.txt',
    'ספרייה/שונות/ספר בלי קשר.txt', 'ספרייה/שונות/על הספר.txt', 'ספרייה/שונות/מאמר על ברכות ופאה.txt',
  ];
  const r = await page.evaluate(async (paths) => {
    /** @type {() => Reader.Book[]} */
    const mk = () => paths.map((p, id) => { const parts = p.split('/'); const name = parts[parts.length - 1].replace(/\.[^.]+$/, ''); return { id, path: p, name, ext: 'txt', title: id % 5 === 0 ? '' : name.replace('"', '״'), dirs: parts.slice(0, -1), supported: true, mine: true, cloud: false, getFile: async () => new File([], name) }; });
    const fields = F => JSON.stringify({ f: F.map(f => [f.title, f.coll, f.commRoot, f.commish, f.k2 ?? null, f.target, f.role, f.label, f.group]), k: [...LIB.keyMap].sort(), s: [...LIB.shortMap].sort(), t: [...LIB.titleMap].sort() });
    const saved = [LIB.files, LIB.keyMap, LIB.shortMap, LIB.titleMap, LIB.linkCore];
    const B = mk(); LIB.files = B; await prepareLinks(); LIB.keyMap = new Map(); const used = linkCoreEngine(B); const eng = fields(B);
    [LIB.files, LIB.keyMap, LIB.shortMap, LIB.titleMap, LIB.linkCore] = saved;
    return { eng, used, linked: B.filter(f => f.target != null).length };
  }, paths);
  expect(r.used).toBe(true);
  expect(r.linked).toBeGreaterThan(8);
  expect(JSON.parse(r.eng)).toEqual(EXP.links);
});

test("Otzaria's commentaries are put on their books in the engine exactly as the reader's own code did", async ({ page }) => {
  const od = mkdtempSync(join(tmpdir(), 'ok-otz-'));
  mkdirSync(join(od, 'links'));
  const links = (tgt, n, type, he) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ path_2: tgt + '.txt', line_index_1: i + 1, line_index_2: i + 2, 'Conection Type': typeof type === 'function' ? type(i) : type, heRef_2: he ? he(i) : '' })));
  writeFileSync(join(od, 'links', 'רש״י על בראשית_links.json'), links('בראשית', 6, 'commentary', i => `בראשית א, ${'אבגדהו'[i]}`));
  writeFileSync(join(od, 'links', 'תרגום אונקלוס על בראשית_links.json'), links('בראשית', 5, 'targum'));
  writeFileSync(join(od, 'links', 'תוספות על ברכות_links.json'), links('ברכות', 4, 'commentary', i => `ברכות ${'בגדה'[i]}., א`));
  writeFileSync(join(od, 'links', 'פירוש חדש על הספר_links.json'), links('ספר בלי קשר', 4, i => i ? 'source' : 'other'));
  writeFileSync(join(od, 'links', 'מאמר על ברכות ופאה_links.json'), links('משנה פאה', 5, i => i < 2 ? 'commentary' : 'reference'));
  writeFileSync(join(od, 'links', 'ספר בלי קשר_links.json'), links('שמות', 2, 'commentary'));
  writeFileSync(join(od, 'links', 'חידושי הרשבא_links.json'), links('ברכות', 4, 'commentary', i => `ברכות ${'בגדה'[i]}:, ג`));
  writeFileSync(join(od, 'links', 'כסף משנה על הלכות שבת_links.json'), links('הלכות שבת', 3, 'commentary'));
  const paths = [
    'ספרייה/תנך/תורה/בראשית.txt', 'ספרייה/אוצריא/תנך/בראשית.txt', 'ספרייה/תנך/תורה/שמות.txt',
    'ספרייה/שונות/רש״י על בראשית.txt', 'ספרייה/תרגומים/תרגום אונקלוס על בראשית.txt',
    'ספרייה/משנה/סדר זרעים/משנה פאה.txt', 'ספרייה/ירושלמי/ברכות.txt', 'ספרייה/תלמוד בבלי/סדר זרעים/ברכות.txt', 'ספרייה/תוספתא/ברכות.txt',
    'ספרייה/שונות/תוספות על ברכות.txt', 'ספרייה/שונות/ספר בלי קשר.txt', 'ספרייה/שונות/פירוש חדש על הספר.txt', 'ספרייה/שונות/מאמר על ברכות ופאה.txt', 'ספרייה/שונות/חידושי הרשבא.txt',
    'ספרייה/הלכה/משנה תורה/הלכות שבת.txt', 'ספרייה/הלכה/כסף משנה על הלכות שבת.txt',
  ];
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  const r = await page.evaluate(async ({ paths, od }) => {
    /** @type {() => Reader.Book[]} */
    const mk = () => paths.map((p, id) => { const parts = p.split('/'); const name = parts[parts.length - 1].replace(/\.[^.]+$/, ''); return { id, path: p, name, ext: 'txt', title: name, dirs: parts.slice(0, -1), supported: true, mine: true, cloud: false, getFile: async () => new File([], name) }; });
    const fields = F => JSON.stringify(F.map(f => [f.target, f.role, f.label, f.group, !!f.otz, f.children, f.versions]));
    const saved = [LIB.files, LIB.byPath, LIB.keyMap, LIB.shortMap, LIB.titleMap, LIB.linkCore, LIB.ready, S.overrides];
    await IDB.set('otzDir', { path: od }); await otzLoadSaved();
    const pairs = OTZ.pairs.length;
    S.overrides = { 'ספרייה/הלכה/כסף משנה על הלכות שבת.txt': '' };
    const B = mk(); LIB.files = B; LIB.byPath = new Map(B.map(f => [f.path, f])); await prepareLinks(); buildLinks(); const eng = fields(B);
    const used = !!(LIB.linkCore && LIB.linkCore.otzOn && LIB.linkCore.otz.length);
    [LIB.files, LIB.byPath, LIB.keyMap, LIB.shortMap, LIB.titleMap, LIB.linkCore, LIB.ready, S.overrides] = saved;
    OTZ.pairs = []; otzIndexPairs(); await IDB.del('kv', 'otzDir');
    return { eng, used, pairs, otz: B.filter(f => f.otz).map(f => [f.name, B[f.target].path, f.role, f.label]) };
  }, { paths, od });
  expect(r.pairs).toBe(8);
  expect(r.used).toBe(true);
  expect(r.otz).toContainEqual(['רש״י על בראשית', 'ספרייה/אוצריא/תנך/בראשית.txt', 'comm', 'רש״י']); // Otzaria's own copy first
  expect(r.otz).toContainEqual(['חידושי הרשבא', 'ספרייה/תלמוד בבלי/סדר זרעים/ברכות.txt', 'comm', 'חידושי הרשבא']); // a daf: the Talmud
  expect(r.otz).toContainEqual(['פירוש חדש על הספר', 'ספרייה/שונות/ספר בלי קשר.txt', 'comm', 'פירוש חדש על הספר']);
  expect(JSON.parse(r.eng)).toEqual(EXP.otz);
  rmSync(od, { recursive: true, force: true });
});

test('the duplicates tool finds in the engine exactly the groups the reader found', async ({ page }) => {
  const d2 = mkdtempSync(join(tmpdir(), 'ok-dups-'));
  const text = n => '<h1>ספר</h1>\n<h2>פרק א</h2>\n' + Array.from({ length: 60 }, (_, i) => `שורה ${n} מספר ${i} ובה דברים של תורה ומצוות ומעשים טובים ללמוד וללמד`).join('\n');
  const other = '<h1>ספר</h1>\n' + Array.from({ length: 60 }, (_, i) => `טקסט אחר לגמרי ${i} על נושא שונה שאין בו שום דמיון לספר הראשון כלל`).join('\n');
  writeFileSync(join(d2, 'ספר הישר.txt'), text('א'));
  writeFileSync(join(d2, 'עותק של ספר.txt'), text('א')); // identical file, another name
  writeFileSync(join(d2, 'ספר הישר (מתוקן).txt'), text('א') + '\nתוספת קטנה');
  writeFileSync(join(d2, 'ספר המדע.txt'), text('ב'));
  writeFileSync(join(d2, 'ספר המדע חדש.txt'), other); // similar name only
  writeFileSync(join(d2, 'שונה לגמרי.txt'), other.replace('אחר', 'שלישי'));
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(d2) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 6);
  const r = await page.evaluate(async () => {
    const show = gs => JSON.stringify(gs.map(g => ({ items: g.items.map(f => f.path), kind: g.kind, sim: Math.round(g.sim * 1000), hide: [...g.hide].sort() })));
    return { eng: show(await dupFind(() => {})) };
  });
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
  expect(JSON.parse(r.eng).length).toBeGreaterThan(0);
  expect(same(JSON.parse(r.eng))).toEqual(EXP.dups);
});

test("the engine reads Excel files and aligns witnesses and paragraphs exactly as the reader's own code did", async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  const r = await page.evaluate(async (disk) => ({ eng: await DESK.call('xlsx_read', { path: disk }) }), xlsx);
  expect(r.eng).toEqual(EXP.xlsx);
  expect(r.eng[0].rows[2][1]).toContain('ואמר & רבי');

  const words = ['ואמר', 'אמר', 'רבי', 'ר׳', 'יוחנן', 'יוחנן', 'משום', 'מישום', 'רבי', 'שמעון', 'בן', 'יוחי', 'הלכה', 'כדברי', 'בית', 'הלל', 'וְהַלָּכָה', 'כן', 'לא', 'מצינו', ''];
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const text = n => Array.from({ length: n }, () => words[rnd(words.length)]).join(rnd(5) ? ' ' : '  ').trim();
  const sets = Array.from({ length: 40 }, (_, i) => Array.from({ length: 1 + rnd(6) }, () => rnd(7) ? text(rnd(30)) : ''));
  sets.push(['', '', ''], [], ['אחת', ''], [text(900), text(900)]);
  const par = (n, mt) => Array.from({ length: n }, (_, i) => ({ text: text(3 + rnd(40)), mtext: mt && !rnd(4), i }));
  const pairs = Array.from({ length: 30 }, () => [par(rnd(12), true), par(rnd(14), rnd(2))]);
  pairs.push([[], []], [par(1), []], [[], par(3)]);
  const a = await page.evaluate(async ({ sets, pairs }) => {
    const ids = rows => rows.map(([A, B]) => [A.map(x => x.i), B.map(x => x.i)]);
    return {
      rowsEng: await alignRowsMany(sets), parsEng: (await alignParsMany(pairs)).map(ids),
    };
  }, { sets, pairs });
  expect(a.rowsEng).toEqual(EXP.rows);
  expect(a.parsEng).toEqual(EXP.pars);
});

test('"cited in" comes from the engine\'s index, the same places the reader\'s own index found', async ({ page }) => {
  const d3 = mkdtempSync(join(tmpdir(), 'ok-cited-'));
  const verses = (book, ch) => `<h1>${book}</h1>\n` + Array.from({ length: ch }, (_, c) => `<h2>פרק ${'אבגד'[c]}</h2>\n` + Array.from({ length: 5 }, (_, v) => `(${'אבגדה'[v]}) פסוק ${v + 1}`).join('\n')).join('\n');
  writeFileSync(join(d3, 'בראשית.txt'), verses('בראשית', 3));
  writeFileSync(join(d3, 'שמות.txt'), verses('שמות', 2));
  writeFileSync(join(d3, 'ביצה.txt'), '<h1>ביצה</h1>\n<h2>דף ב.</h2>\nמשנה\n<h2>דף ב:</h2>\nגמרא\n<h2>דף ג.</h2>\nעוד');
  writeFileSync(join(d3, 'דרשות.txt'), ['<h1>דרשות (בראשית א, א)</h1>', '<h2>דרוש (בראשית ב, א)</h2>',
    'כמו שנאמר (בראשית א, ג) וכן (שְׁמוֹת ב׳, ד׳) ועוד (בראשית ג ה)', 'ובגמרא (ביצה ב.) וכן (ביצה ב:) ו(ביצה ג.)',
    'לא הפניה (בראשית א) ולא (ספר שאיננו א, ב) <b>(בראשית ב, ב)</b>', '(שמות א, א-ג) (בראשית פרק א)'].join('\n'));
  writeFileSync(join(d3, 'פירוש.txt'), '<h1>פירוש</h1>\n<h2>א</h2>\nעיין (בראשית א, ג) ו(ביצה ב.)\nושם (שמות ב, ד)');
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(d3) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 5);
  await page.waitForFunction(() => FAST.st && FAST.st.ready && FAST.st.ok === 5, null, { timeout: 60_000 });
  const r = await page.evaluate(async () => {
    const F = LIB.files.filter(f => f.supported);
    const eng = {};
    // the engine names each citing book once and gives a place's citations as "book no.,line,…": here as [[book, line], …]
    for (const f of F) { const m = await DESK.call('refs_to', { path: f.path }); for (const [place, t] of Object.entries(m.by)) { const a = t.split(','); const list = []; for (let i = 0; i < a.length; i += 2) list.push([m.n[+a[i]], +a[i + 1]]); eng[f.path + '|' + place] = list; } }
    const sorted = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    // and the reader shows it next to the verse
    const g = F.find(f => f.name === 'בראשית'); const b = await loadBook(g.id); await BOOKENG.citedLoad(g); // the book is shown at once, its citations come after it
    const e = b.E.find(e => !e.h && e.addr && e.addr[0] === 1 && e.ord === 3);
    return { eng: sorted(eng), n: Object.keys(eng).length, shown: refsFor(g, b, e).map(([id, raw]) => LIB.files[id].name + ':' + raw).sort() };
  });
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
  rmSync(d3, { recursive: true, force: true });
  expect(r.n).toBeGreaterThan(6);
  expect(same(JSON.parse(r.eng))).toEqual(EXP.cited);
  expect(r.shown).toEqual(['דרשות:2', 'פירוש:2']);
});

test("commentaries are put on their base text, and Otzaria's links on every line, in the engine exactly as the reader's own code did", async ({ page }) => {
  const d4 = mkdtempSync(join(tmpdir(), 'ok-map-'));
  const o4 = mkdtempSync(join(tmpdir(), 'ok-map-otz-'));
  mkdirSync(join(d4, 'כתר')); mkdirSync(join(o4, 'links'));
  const verses = (book, ch, w = 'פסוק') => `<h1>${book}</h1>\n` + Array.from({ length: ch }, (_, c) => `<h2>פרק ${'אבגד'[c]}</h2>\n` + Array.from({ length: 5 }, (_, v) => `(${'אבגדה'[v]}) ${w} ${v + 1}`).join('\n')).join('\n');
  writeFileSync(join(d4, 'בראשית.txt'), verses('בראשית', 3));
  writeFileSync(join(d4, 'כתר', 'בראשית.txt'), verses('בראשית', 3, 'נוסח'));
  writeFileSync(join(d4, 'תרגום אונקלוס על בראשית.txt'), verses('תרגום אונקלוס על בראשית', 2, 'תרגום'));
  writeFileSync(join(d4, 'רש״י על בראשית.txt'), ['<h1>רש״י על בראשית</h1>', '<h2>פרק א</h2>', '<h3>פסוק א</h3>', 'בראשית ברא', 'המשך', '<h3>פסוקים ב-ג</h3>', 'והארץ',
    '<h2>פרק ב</h2>', '<h3>פסוק ד</h3>', 'אלה תולדות', '<h4>הערה</h4>', 'עוד'].join('\n'));
  writeFileSync(join(d4, 'פירוש אוצריא על בראשית.txt'), ['<h1>פירוש אוצריא על בראשית</h1>', '<h2>פרק א</h2>', 'דיבור ראשון', 'המשך', '<h3>הערה</h3>', 'דיבור שני', '<h2>פרק ב</h2>', 'דיבור שלישי', 'סוף'].join('\n'));
  writeFileSync(join(d4, 'ביצה.txt'), '<h1>ביצה</h1>\n<h2>דף ב.</h2>\nמשנה\nפרק ראשון ביצה\nעוד\n<h2>דף ב:</h2>\nגמרא\nשנייה\n<h2>דף ג.</h2>\nעוד');
  writeFileSync(join(d4, 'תוספות אוצריא על ביצה.txt'), '<h1>תוספות אוצריא על ביצה</h1>\nאחד\nשניים\n<h3>ד"ה</h3>\nשלושה\nארבעה');
  const L = (tgt, rows) => JSON.stringify(rows.map(([a, b, he]) => ({ path_2: tgt + '.txt', line_index_1: a, line_index_2: b, 'Conection Type': 'commentary', heRef_2: he })));
  writeFileSync(join(o4, 'links', 'פירוש אוצריא על בראשית_links.json'), L('בראשית', [[3, 3, 'בראשית א, א'], [6, 5, 'בראשית א, ג'], [8, 10, 'בראשית ב, ב']]));
  writeFileSync(join(o4, 'links', 'תוספות אוצריא על ביצה_links.json'), L('ביצה', [[2, 900, 'ביצה ב., א'], [3, 901, 'ביצה ב., ב'], [5, 902, 'ביצה ב:, ב'], [6, 903, 'ביצה ג., א']]));
  page.on('dialog', d => d.type() === 'prompt' ? d.accept(d4) : d.accept());
  await page.goto('/search.html');
  await page.evaluate(() => localStorage.setItem('ok-desk-places2', 'true'));
  await page.goto(READER);
  await page.locator('#fxAdd').click();
  await page.locator('#fxGo').click();
  await page.waitForFunction(() => LIB.ready && LIB.files.filter(f => f.supported).length === 7);
  let r = await page.evaluate(async (o4) => {
    await IDB.set('otzDir', { path: o4 }); await otzLoadSaved(); await otzApply();
    const lines = [];
    for (const f of LIB.files.filter(f => f.supported)) {
      const b = await loadBook(f.id); b._he = null;
      const eng = JSON.stringify(b.E.map(e => otzLinksFor(f, b, e)));
      lines.push({ name: f.name, eng, got: !!b.otzLines, n: b.E.reduce((a, e) => a + otzLinksFor(f, b, e).length, 0) });
    }
    const show = m => JSON.stringify([...m].map(([uv, bl]) => [uv, bl.map(x => [x.key, x.label, x.idx, x.v1 ?? null])]));
    const out = [];
    for (const f of LIB.files.filter(f => f.supported && f.target != null)) {
      const b = await loadBook(f.target); const c = await loadBook(f.id);
      c.engMap = null; const eng = show(await BOOKENG.mapFetch(c, b));
      out.push({ name: f.name, role: f.role, otz: !!f.otz, eng, used: show(mapOnto(c, b)) === eng });
    }
    OTZ.pairs = []; otzIndexPairs(); await IDB.del('kv', 'otzDir');
    return { out, lines };
  }, o4);
  await page.evaluate(async () => { const st = await DESK.call('settings', {}); st.roots = []; await DESK.call('save_settings', { settings: st }); });
  rmSync(d4, { recursive: true, force: true }); rmSync(o4, { recursive: true, force: true });
  for (const x of r.lines) { expect(x.got, x.name).toBe(true); expect(same(JSON.parse(x.eng)), x.name).toEqual(EXP['otzlines:' + x.name]); }
  expect(r.lines.find(x => x.name === 'בראשית').n).toBe(3);
  expect(r.lines.find(x => x.name === 'ביצה').n).toBe(4);
  expect(r.lines.find(x => x.name === 'תוספות אוצריא על ביצה').n).toBe(4);
  r = r.out;
  expect(r.map(x => x.name).sort()).toEqual(['פירוש אוצריא על בראשית', 'רש״י על בראשית', 'תוספות אוצריא על ביצה', 'תרגום אונקלוס על בראשית']);
  for (const x of r) {
    expect(same(JSON.parse(x.eng)), x.name).toEqual(EXP['map:' + x.name]);
    expect(x.used, x.name).toBe(true);
    expect(x.eng.length, x.name).toBeGreaterThan(10);
  }
});

test('who wrote a book and when: the dates of the commentators and Otzaria\'s records come from the engine', async ({ page }) => {
  await page.goto(READER);
  await page.waitForFunction(() => typeof BOOKENG !== 'undefined');
  const r = await page.evaluate(async () => {
    const d = await DESK.call('lib_dates', { files: [
      { label: 'רש״י', name: 'רש״י על בראשית', title: 'רש״י על בראשית', dirs: ['ספרייה', 'מפרשים'], commRoot: -1, target: 'בראשית' },
      { label: '', name: 'דברי חמודות על ברכות', title: 'דברי חמודות על ברכות', dirs: [], commRoot: -1, target: null },
      { label: '', name: 'רמב״ן - פירוש', title: 'פירוש', dirs: [], commRoot: -1, target: null },
      { label: '', name: 'בראשית', title: 'בראשית', dirs: [], commRoot: -1, target: null },
    ] });
    const f = await DESK.call('meta_find', { tt: ['חמודות'], at: ['הלר'], limit: 5 });
    return { d, f };
  });
  expect(r.d[0][0]).toMatchObject({ y1: 1040, y2: 1105, place: 'צרפת' });
  expect(r.d[1][1]).toMatchObject({ author: 'יום-טוב ליפמן הלר', year: 1602 });
  expect(r.d[1][0]).toMatchObject({ y1: 1602, author: 'יום-טוב ליפמן הלר' });
  expect(r.d[2][0]).toMatchObject({ y1: 1194 });
  expect(r.d[3]).toEqual([null, null]);
  expect(r.f.count).toBeGreaterThan(8000);
  expect(r.f.list.map(m => m.title)).toContain('דברי חמודות על ברכות');
});
