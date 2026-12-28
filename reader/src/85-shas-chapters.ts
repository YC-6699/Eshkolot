// The chapters of the Bavli by their names (the owner's request, Dec 28 2026: as the Torah is gone through by its
// portions): a step of the path after the daf, "פרק מאימתי", that follows the reading and lists the tractate's chapters
// (`shasCrumb`, from `navCrumbs`; `shasCrumbShow`, from `navPlaceAt`), and the same list in the panel of ספרי יסוד,
// beside the dapim (53-base-books.js). It is there for every text of the Bavli and for every book on a tractate that goes
// by its dapim, all from ONE table, so a library's own marks of the chapters are not needed; the exact line is looked for
// in the book itself (`shasChapterLine`).

/** The chapters of each tractate: its name and the amud it begins in (checked line by line against the הדרן of each
    chapter in two texts of the Bavli). */
const SHAS_CHAPTERS: Readonly<Record<string, string>> = {
  'ברכות': 'מאימתי ב.|היה קורא יג.|מי שמתו יז:|תפלת השחר כו.|אין עומדין ל:|כיצד מברכין לה.|שלשה שאכלו מה.|אלו דברים נא:|הרואה נד.',
  'שבת': 'יציאות השבת ב.|במה מדליקין כ:|כירה לו:|במה טומנין מז:|במה בהמה נא:|במה אשה נז.|כלל גדול סז:|המוציא יין עו:|אמר רבי עקיבא פב.|המצניע צ:|הזורק צו.|הבונה קב:|האורג קה.|שמנה שרצים קז.|ואלו קשרים קיא:|כל כתבי קטו.|כל הכלים קכב:|מפנין קכו:|רבי אליעזר דמילה קל.|תולין קלז:|נוטל אדם את בנו קמא:|חבית קמג:|שואל קמח.|מי שהחשיך קנג.',
  'עירובין': 'מבוי ב.|עושין פסין יז:|בכל מערבין כו:|מי שהוציאוהו מא:|כיצד מעברין נב:|הדר סא:|חלון עו.|כיצד משתתפין פב.|כל גגות פט.|המוצא תפילין צה.',
  'פסחים': 'אור לארבעה עשר ב.|כל שעה כא.|אלו עוברין מב.|מקום שנהגו נ.|תמיד נשחט נח.|אלו דברים סה:|כיצד צולין עד.|האשה פז.|מי שהיה טמא צב:|ערבי פסחים צט:',
  'ראש השנה': 'ארבעה ראשי שנים ב.|אם אינן מכירין כב.|ראוהו בית דין כה:|יום טוב כט:',
  'יומא': 'שבעת ימים ב.|בראשונה כב.|אמר להם הממונה כח.|טרף בקלפי לט.|הוציאו לו מז.|שני שעירי סב.|בא לו סח:|יום הכפורים עג:',
  'סוכה': 'סוכה ב.|הישן כ:|לולב הגזול כט:|לולב וערבה מב:|החליל נ.',
  'ביצה': 'ביצה ב.|יום טוב טו:|אין צדין כג:|המביא כדי יין כט:|משילין לה:',
  'תענית': 'מאימתי מזכירין ב.|סדר תעניות כיצד טו.|סדר תעניות אלו יח:|בשלשה פרקים כו.',
  'מגילה': 'מגילה נקראת ב.|הקורא למפרע יז.|הקורא עומד כא.|בני העיר כה:',
  'מועד קטן': 'משקין בית השלחין ב.|מי שהפך יא:|ואלו מגלחין יג:',
  'חגיגה': 'הכל חייבין ב.|אין דורשין יא:|חומר בקודש כ:',
  'יבמות': 'חמש עשרה נשים ב.|כיצד אשת אחיו יז.|ארבעה אחין כו.|החולץ לה:|רבן גמליאל נ.|הבא על יבמתו נג:|אלמנה לכהן גדול סו.|הערל ע.|יש מותרות פד.|האישה רבה פז:|נושאין על האנוסה צז.|מצות חליצה קא.|בית שמאי קז.|חרש שנשא קיב:|האשה שלום קיד:|האשה בתרא קיט.',
  'כתובות': 'בתולה נשאת ב.|האשה שנתארמלה טו:|אלו נערות כט.|נערה שנתפתתה מא:|אף על פי נד:|מציאת האשה סה:|המדיר ע.|האשה שנפלו עח.|הכותב לאשתו פג.|מי שהיה נשוי צ.|אלמנה ניזונת צה:|הנושא את האשה קא:|שני דייני גזירות קד:',
  'נדרים': 'כל כנויי ב.|ואלו מותרין יג:|ארבעה נדרים כ:|אין בין המודר לב:|השותפין שנדרו מה:|הנודר מן המבושל מט.|הנודר מן הירק נד.|קונם יין ס.|רבי אליעזר סד.|נערה המאורסה סו:|ואלו נדרים עט.',
  'נזיר': 'כל כנויי נזירות ב.|הריני נזיר ט.|מי שאמר קמא טז.|מי שאמר בתרא כ:|בית שמאי ל:|שלשה מינין לד.|כהן גדול מז.|שני נזירים נז.|הכותים אין להם נזירות סא.',
  'סוטה': 'המקנא ב.|היה מביא יד.|היה נוטל יט.|ארוסה כג:|כשם שהמים כז:|מי שקינא לא.|אלו נאמרין לב.|משוח מלחמה מב.|עגלה ערופה מד:',
  'גיטין': 'המביא קמא ב.|המביא בתרא טו.|כל הגט כד.|השולח לב.|הניזקין מח:|האומר התקבל סב:|מי שאחזו סז:|הזורק גט עז.|המגרש פב.',
  'קידושין': 'האשה נקנית ב.|האיש מקדש מא.|האומר לחברו נח:|עשרה יוחסין סט.',
  'בבא קמא': "ארבעה אבות ב.|כיצד הרגל יז.|המניח כז.|שור שנגח ד' וה' לו.|שור שנגח את הפרה מו.|הכונס נה:|מרובה סב:|החובל פג:|הגוזל עצים צג:|הגוזל בתרא קיא:",
  'בבא מציעא': 'שנים אוחזין ב.|אלו מציאות כא.|המפקיד לג:|הזהב מד.|איזהו נשך ס:|השוכר את האומנין עה:|השוכר את הפועלים פג.|השואל את הפרה צד.|המקבל שדה מחבירו קג.|הבית והעלייה קטז:',
  'בבא בתרא': 'השותפין ב.|לא יחפור יז.|חזקת הבתים כח.|המוכר את הבית סא.|המוכר את הספינה עג.|המוכר פירות צב.|בית כור קב:|יש נוחלין קח.|מי שמת קלט:|גט פשוט קס.',
  'סנהדרין': 'דיני ממונות ב.|כהן גדול יח.|זה בורר כג.|אחד דיני ממונות לב.|היו בודקין מ.|נגמר הדין מב:|ארבע מיתות מט:|בן סורר ומורה סח:|הנשרפין עה.|אלו הן הנחנקין פד:|חלק צ.',
  'מכות': 'כיצד העדים ב.|אלו הן הגולין ז.|אלו הן הלוקין יג.',
  'שבועות': 'שבועות שתים קמא ב.|ידיעות הטומאה יד.|שבועות שתים בתרא יט:|שבועת העדות ל.|שבועת הפקדון לו:|שבועת הדיינין לח:|כל הנשבעין מד:|ארבעה שומרין מט.',
  'עבודה זרה': 'לפני אידיהן ב.|אין מעמידין כב.|כל הצלמים מ:|רבי ישמעאל מט:|השוכר את הפועל סב.',
  'הוריות': 'הורו בית דין ב.|הורה כהן משיח ו:|כהן משיח ט:',
  'זבחים': 'כל הזבחים ב.|כל הזבחים שקבלו דמן טו:|כל הפסולין לא:|בית שמאי לו:|איזהו מקומן מז.|קדשי קדשים נח.|חטאת העוף סו.|כל הזבחים שנתערבו ע:|המזבח מקדש פג.|כל התדיר פט.|דם חטאת צב.|טבול יום צח:|השוחט והמעלה קו.|פרת חטאת קיב.',
  'מנחות': 'כל המנחות ב.|הקומץ את המנחה יג.|הקומץ רבה יז.|התכלת לח.|כל המנחות באות מצה נב:|רבי ישמעאל סג:|אלו מנחות נקמצות עב:|התודה היתה באה עו:|כל קרבנות ציבור פג:|שתי מדות פז.|שתי הלחם צד.|המנחות והנסכים ק:|הרי עלי עשרון קד:',
  'חולין': 'הכל שוחטין ב.|השוחט כז.|אלו טרפות מב.|בהמה המקשה סח.|אותו ואת בנו עח.|כסוי הדם פג:|גיד הנשה פט:|כל הבשר קג:|העור והרוטב קיז:|הזרוע והלחיים קל.|ראשית הגז קלה.|שילוח הקן קלח:',
  'בכורות': 'הלוקח עובר חמורו ב.|הלוקח עובר פרתו יג.|הלוקח בהמה יט:|עד כמה כו:|כל פסולי המוקדשין לא.|על אלו מומין לז.|מומין אלו מג.|יש בכור מו.|מעשר בהמה נג.',
  'ערכין': 'הכל מעריכין ב.|אין נערכין ז:|יש בערכין יג:|השג יד יז.|האומר משקלי עלי יט.|שום היתומים כא:|אין מקדישין כד.|המקדיש שדהו כז.|המוכר שדהו כט:',
  'תמורה': 'הכל ממירין ב.|יש בקרבנות יד.|אלו קדשים יז:|ולד חטאת כא:|כיצד מערימין כד:|כל האסורין כח.|יש בקדשי מזבח לא.',
  'כריתות': 'שלשים ושש ב.|ארבעה מחוסרי כפרה ח:|אמרו לו יא:|ספק אכל חלב יז.|דם שחיטה כ:|המביא אשם כג:',
  'מעילה': 'קדשי קדשים ב.|חטאת העוף ח.|ולד חטאת י:|קדשי מזבח טו.|הנהנה מן ההקדש יח.|השליח שעשה שליחותו כ.',
  'תמיד': 'בשלשה מקומות כה:|ראוהו אחיו כח:|אמר להם הממונה בואו ל.|לא היו כופתין ל:|אמר להם הממונה ברכו לב:|החלו עולים לג.|בזמן שכהן גדול לג:',
  'נדה': 'שמאי אומר ב.|כל היד יג.|המפלת חתיכה כא.|בנות כותים לא:|יוצא דופן מ.|בא סימן מח.|דם הנדה נד:|הרואה כתם נז:|האשה שהיא עושה נט:|תינוקת סד:',
};

/** a chapter of a tractate as a book has it: its number and the line it begins at */
interface ShasChapter { n: number; name: string; daf: string; i: number }
/** what this part reads of a parsed book */
interface ShasDafBook {
  E: { h?: unknown; html?: string; text?: string; ord?: number | null; raw: number }[];
  units: { start: number; end: number; title?: string }[];
}
const SHAS_FOUND = new WeakMap<ShasDafBook, ShasChapter[]>();

/** The tractate a book is on: its base text, or the base of that one (a book on Tosafot). */
function shasOn(f: Reader.Book): Reader.Book {
  let at = f;
  for (let k = 0; k < 4 && at.target != null; k++) at = LIB.files[at.target] ?? at;
  return at;
}

/** The names of a tractate's chapters, with the amud each begins in ("יג."); none for a book that is not on one. */
function shasNames(f: Reader.Book | null | undefined): { n: number; name: string; daf: string }[] {
  if (!f || corpOfFile(f) !== 'בבלי') return [];
  const want = norm(masName(shasOn(f)));
  const key = Object.keys(SHAS_CHAPTERS).find(k => norm(k) === want);
  return key ? (SHAS_CHAPTERS[key] ?? '').split('|').map((s, k) => { const at = s.lastIndexOf(' '); return { n: k + 1, name: s.slice(0, at), daf: s.slice(at + 1) }; }) : [];
}

/** The chapters in a book that goes by the dapim, in the order they stand (kept with the parsed book): by the book's own
    הדרן at the end of each, when it has them all, else by the amud each begins in. */
function shasChapters(f: Reader.Book | null | undefined, b: ShasDafBook | null): ShasChapter[] {
  if (!f || !b) return [];
  let out = SHAS_FOUND.get(b);
  if (!out) {
    const names = shasNames(f);
    out = [];
    if (names.length) {
      const vals = b.units.map(u => { const h = parseHeading(u.title || ''); return h.kind === 'daf' ? Number(h.val) : -1; });
      if (vals.filter(v => v > 0).length * 2 > b.units.length) {
        // the Rif, and what is written on it, has pages of its own, not the Talmud's
        const base = f.target != null ? LIB.files[f.target] : null;
        const rif = [f, base].some(x => !!x && / ריפ( |$)/.test(' ' + norm(x.path.replace(/\.[^./]*$/, ''))));
        const byDaf = rif ? [] : shasByDapim(b, names, vals), own = shasByEnds(b, names, vals.findIndex(v => v > 0));
        // the lines of the הדרן serve only when each is by the amud its chapter begins in
        out = own.length && (rif || own.every(c => { const d = byDaf.find(x => x.n === c.n); return !d || Math.abs(unitIndexOfEntry(b, d.i) - unitIndexOfEntry(b, c.i)) <= 1; })) ? own : byDaf;
      }
    }
    // the amud as this book has it: the Rif's pages, or the next one a commentary has something on
    out = out.map(c => ({ ...c, daf: (b.units[unitIndexOfEntry(b, c.i)]?.title || c.daf).replace(/^דף\s+/, '') }));
    SHAS_FOUND.set(b, out);
  }
  return out;
}

/** a line of the book as words alone */
function shasPlain(b: ShasDafBook, i: number): string {
  const e = b.E[i];
  return e ? norm(e.html || e.text || '') : '';
}

/** The chapters by the הדרן of each one; none when the book has not one for every chapter (the last one's may lack). */
function shasByEnds(b: ShasDafBook, names: { n: number; name: string; daf: string }[], first: number): ShasChapter[] {
  const word = norm('הדרן עלך'), at = [navFirstLine(b, first)];
  let ends = 0;
  for (let i = 0; i < b.E.length; i++) {
    if (b.E[i]?.h || !shasPlain(b, i).startsWith(word)) continue;
    ends++;
    let j = i + 1;
    while (b.E[j]?.h) j++;
    if (b.E[j]) at.push(j);
  }
  if (ends > names.length || at.length < names.length) return [];
  return names.map((c, k) => ({ ...c, i: at[k] ?? -1 }));
}

/** The chapters by the amud each begins in; a chapter the book says nothing on is left out. */
function shasByDapim(b: ShasDafBook, names: { n: number; name: string; daf: string }[], vals: number[]): ShasChapter[] {
  const amud = vals.some(v => v > 0 && v % 2 === 1);   // a book divided by whole dapim has the first amud's number only
  const val = (daf: string): number => gem(daf.slice(0, -1)) * 2 + (daf.endsWith(':') && amud ? 1 : 0);
  const out: ShasChapter[] = [];
  names.forEach((c, k) => {
    const n = val(c.daf), next = names[k + 1], till = next ? val(next.daf) : Infinity;
    const exact = vals.indexOf(n);
    const u = exact >= 0 ? exact : vals.findIndex(v => v > n && v < till);
    if (u < 0) return;
    const i = exact >= 0 ? shasChapterLine(b, u, c.name) : navFirstLine(b, u), last = out[out.length - 1];
    if (!last || i > last.i) out.push({ ...c, i });
  });
  return out;
}

/** The line of an amud a chapter begins at: the mark a text has for it (אשכולות: `span.es-pk`), else the line after the
    הדרן of the chapter before, else the line that opens with the chapter's name or with the word "פרק", else the amud's
    first line. */
function shasChapterLine(b: ShasDafBook, u: number, name: string): number {
  const unit = b.units[u], first = navFirstLine(b, u);
  if (!unit) return first;
  const lines: number[] = [];
  for (let i = unit.start; i < unit.end; i++) if (!b.E[i]?.h) lines.push(i);
  const mark = lines.find(i => (b.E[i]?.html || '').includes('class="es-pk"'));
  if (mark != null) return mark;
  const end = norm('הדרן עלך'), at = lines.findIndex(i => shasPlain(b, i).startsWith(end));
  const after = at >= 0 ? lines[at + 1] : undefined;
  if (after != null) return after;
  const word = norm(name);
  // the words that lead to the opening ones: במשנה, מתני', תוס' ד"ה
  const lead = /^(?:(?:ב?מתני(?:תינ)?|ב?משנה|ב?גמ(?:רא)?|ב?תוס(?:פות)?|רשי|ב?דה)\s+)+/;
  return lines.find(i => shasPlain(b, i).replace(lead, '').startsWith(word)) ?? lines.find(i => /^פרק\s/.test(shasPlain(b, i))) ?? first;
}

/** The chapter a line is in (-1: before the first). */
function shasChapterAt(list: ShasChapter[], i: number): number {
  let cur = -1;
  list.forEach((c, k) => { if (c.i <= i) cur = k; });
  return cur;
}

/** The rows of the chapters' list: the number, the name and the amud. */
function shasRows(list: { n: number; name: string; daf: string }[], cur: number): string {
  return list.map((c, k) => `<button class="crit ${k === cur ? 'on' : ''}" data-pk="${k}"><small class="crpkn">${heb(c.n)}</small><span>${esc(c.name)}</span><small>דף ${esc(c.daf)}</small></button>`).join('');
}

/** The step of the path "פרק …" and its list (from `navCrumbs`). */
function shasCrumb(f: Reader.Book, b: ShasDafBook | null): void {
  const el = $('#crumbs2'), list = shasChapters(f, b);
  if (!el || !b || !list.length) return;
  const step = document.createElement('span');
  step.innerHTML = crSep() + '<button class="cr" id="crPk" title="פרקי המסכת לפי שמותיהם">פרקים</button>';
  el.append(...step.childNodes);
  const btn = $('#crPk');
  if (!btn) return;
  btn.onclick = () => {
    const pop = crOpen(btn, shasRows(list, shasChapterAt(list, NAV.at)));
    $$('[data-pk]', pop).forEach(x => {
      x.onclick = () => {
        const c = list[Number(x.dataset.pk)];
        crClose();
        if (c) navLineGo(b, c.i);
      };
    });
  };
}

/** The step says the chapter being read (from `navPlaceAt`). */
function shasCrumbShow(): void {
  const btn = $('#crPk');
  if (!btn) return;
  const list = shasChapters(NAV.f, NAV.b), c = list[shasChapterAt(list, NAV.at)];
  btn.textContent = c ? 'פרק ' + c.name : 'פרקים';
}

/** The chapters of a tractate by name in the panel of ספרי יסוד, in place of the grid of the dapim. */
function shasBasePanel(box: HTMLElement, f: Reader.Book): void {
  const names = shasNames(f);
  box.innerHTML = `<div class="bsppk">${shasRows(names, -1)}</div>`;
  $$('[data-pk]', box).forEach(x => {
    x.onclick = async () => {
      const c = names[Number(x.dataset.pk)];
      if (!c) return;
      const b = await loadBook(f.id), at = shasChapters(f, b).find(y => y.n === c.n);
      baseOpen(at ? { p: f.path, u: unitIndexOfEntry(b, at.i), k: lineKey(b, b.E[at.i]) } : { p: f.path });
    };
  });
}
