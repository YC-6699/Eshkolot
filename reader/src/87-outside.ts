/* 87-outside.ts – the program opened from any other program at its library or its search (a user's request, passed on by
   the owner, Dec 31 2026: a macro of Word that sends words to the search, and wanted to open the library too).
   - Two links any program can open (from Word: ActiveDocument.FollowHyperlink, or ShellExecute), with the program in
     front, behind or closed:
       <scheme>://search?q=<words>    the words searched in the books, as if typed in the search and Enter pressed
       <scheme>://library?q=<text>    the library's list, filtered by a book's name, or by a place ("ברכות ב ע"א"),
                                      which is offered first
     without q the place opens empty-handed: what was there stays. They come the way a link to a book does
     (87-book-links.ts `linkOpen`).
   - Two key combinations that work from any program (settings ← קיצורי מקשים ← מכל תוכנה; none until chosen): kept
     with the other shortcuts (`S.keys`), held by the helper (src-tauri/src/any_keys.rs), which opens these links with
     the words marked in the program in front (`sel`; `own` = our own window is in front: the words marked in it). */

interface OutsideAsk { to: 'search' | 'library'; q: string; sel?: boolean; own?: boolean }

/** Words marked in a text, as they are searched: without niqqud, punctuation and the signs of the search's syntax. For
    the search also without what stands in brackets (a reference inside a quotation), unless that is all there is; for
    the library the reference is the very thing, and its points and commas stay. */
function outsideWords(text: string, to: OutsideAsk['to']): string {
  const t = stripAllMarks(text);
  const clean = (x: string): string => x.replace(to === 'search' ? /[^\p{L}\p{N}\s"'\u05f3\u05f4]/gu : /[()[\]{}<>*~#!=+?|\\/]/g, ' ')
    .replace(/(^|\s)["'\u05f3\u05f4]+/g, '$1').replace(/["\u05f4]+(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
  return (to === 'search' ? clean(t.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, ' ')) : '') || clean(t);
}

/** what a link of this kind asks for, or null when it is none; its text is held to a line's length */
function outsideParse(url: string): OutsideAsk | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/(search|library)\/?(?:\?(.*))?$/is.exec(String(url || '').trim());
  if (!m || m[1]?.toLowerCase() !== LINK.scheme.toLowerCase()) return null;
  const u = new URLSearchParams(m[3] ?? '');
  const q = (u.get('q') ?? '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim();
  return { to: m[2]?.toLowerCase() === 'search' ? 'search' : 'library', q: q.slice(0, 400), sel: u.get('sel') === '1', own: u.get('own') === '1' };
}

/** the library or the search comes up, whatever is over the page */
async function outsideOpen(ask: OutsideAsk): Promise<boolean> {
  const own = ask.own ? (window.getSelection()?.toString() ?? '').slice(0, 400) : '';
  for (let i = 0; i < 600 && !LIB.ready; i++) await new Promise(r => setTimeout(r, 200));
  if (!LIB.ready) return false;
  if (document.body.classList.contains('set-open')) setClose();
  toolSheetClose();
  const q = own || ask.sel ? outsideWords(own || ask.q, ask.to) : ask.q;
  if (ask.to === 'library') {
    S.side = 'lib'; S.sideView = 'tree'; save(); frameApply();
    const i = $<HTMLInputElement>('#libfilter'); if (!i) return false;
    if (q) { i.value = q; drawTree(); }
    i.focus(); i.select();
    return true;
  }
  aiOff();
  if (q) { srchWords(q); return true; }
  S.side = 'search'; save(); frameApply(); srchPaneShow(); renderSearchPage();
  setTimeout(() => { const i = $<HTMLInputElement>('#sBasic'); i?.focus(); i?.select(); }, 60);
  return true;
}

/* ---------- the keys from any program ---------- */

const ANYK = { ids: { library: 'any-lib', search: 'any-search' }, taken: [] as string[], at: 0, n: 0 };
KEYS.add({ id: ANYK.ids.library, g: 'any', name: 'פתיחת הספרייה', d: 'אם מסומן שם ספר או מראה מקום, בוורד למשל, הספרייה נפתחת עליו.', keys: [], any: true, typing: true, run: () => { void outsideOpen({ to: 'library', q: '', own: true }); } });
KEYS.add({ id: ANYK.ids.search, g: 'any', name: 'פתיחת החיפוש', d: 'אם מסומנות מילים, בוורד למשל, הן מחופשות מיד בכל הספרייה.', keys: [], any: true, typing: true, run: () => { void outsideOpen({ to: 'search', q: '', own: true }); } });

/** why a combination cannot be one that works from any program ('' = it can): such a one is taken from every other
    program, so it needs two of Ctrl, Alt and Shift, or one of them with F1–F12 */
function anyKeyWhy(combo: string): string {
  const p = combo.split('+'), key = p.pop() ?? '';
  if (!/^(Key[A-Z]|Digit\d|F\d+|Space)$/.test(key)) return 'לקיצור מכל תוכנה בוחרים אות, ספרה, רווח או F1 עד F12';
  if (p.length < 2 && !(p.length === 1 && p[0] !== 'Shift' && KEY_F.test(key))) return 'קיצור מכל תוכנה צריך שניים מהמקשים Ctrl, Alt ו־Shift, כדי שלא יתפוס מקש של תוכנה אחרת';
  if (TOOLS.on('work') && wkHotkey() === combo) return 'הצירוף הזה כבר משמש את שעון העבודה';
  return '';
}
/** beside the keys in the settings, for as long as another program holds them */
function anyKeyNote(id: string): string {
  const of = id === ANYK.ids.library ? 'library' : 'search';
  return ANYK.taken.includes(of) ? 'תפוס על ידי תוכנה אחרת' : '';
}
/** The helper hears of the choice; then, once Windows answered it, whether another program holds one of them. Only the
    main window tells it. */
async function anyKeysSync(): Promise<void> {
  const T = DESK.T; if (!T || /[?&](ws|split)=/.test(location.search)) return;
  const n = ++ANYK.n;
  ANYK.at = Date.now();
  const key = (id: string): string => (S.keys?.[id] ?? [])[0] ?? '';
  const args = { library: key(ANYK.ids.library), search: key(ANYK.ids.search) };
  await T.invoke('any_keys', { args: { ...args, again: true } });
  if (!args.library && !args.search) { ANYK.taken = []; return; }
  await new Promise(r => setTimeout(r, 2500));
  if (n !== ANYK.n) return;
  const a: unknown = await T.invoke('any_keys', { args });
  const t = a && typeof a === 'object' && 'taken' in a && Array.isArray(a.taken) ? a.taken.map(String) : [];
  if (n !== ANYK.n || t.join() === ANYK.taken.join()) return;
  ANYK.taken = t;
  if (document.body.classList.contains('set-open') && !KEYS.rec && $('.keybtn[data-key^="any-"]')) setRedraw();
}
const anyKeysTell = (): void => { anyKeysSync().catch((e: unknown) => console.warn('any_keys', e)); };
if (DESK.T) setTimeout(anyKeysTell, 5000);
