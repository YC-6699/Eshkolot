/* =====================================================================
   ספרים נעולים: ספרים שבעליהם התירו אותם לאוצריא בלבד (סוכם עם אוצריא,
   30.12.2026). הם מופיעים ברשימה, והטקסט שלהם מוצפן במאגר; פעולת הסרת
   הנעילה קוראת את מאגר אוצריא שמותקן במחשב, וספר שנמצא שם נפתח.
   crates/okcore/src/locks.rs
   ===================================================================== */
ICONS['lock'] = '<rect x="4.5" y="10.5" width="15" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><path d="M12 14.5v2.5"/>';
const LOCKS = { busy: false };

/** Is this book locked now? (its hash says so: the engine gives an open book's own) */
function lockOn(f: Reader.Book | null | undefined): boolean { return !!(f && f.pack && String(f.pack.hash || '').startsWith('locked-')); }

/** The page of a locked book: why it is closed, and the action that takes the lock off. */
function lockShow(f: Reader.Book): void {
  const old = document.getElementById('nvTools'); if (old) old.innerHTML = '';
  need(document.getElementById('view'), '#view').innerHTML = `<div id="content"><div class="lockpg">
    <div class="lkic">${ICON('lock')}</div>
    <h1>${esc(f.title)}</h1>
    <p>הספר הזה פתוח רק למי שמאגר אוצריא מותקן אצלו במחשב.</p>
    <p>יש להוריד ולהתקין את תוכנת אוצריא עם המאגר שלה. התוכנה תקרא את מאגר אוצריא, ותסיר את הנעילה מן הספרים שבו.</p>
    <div class="lkbtns"><button class="pri" id="lkGo">הסרת הנעילה</button><button id="lkPick">בחירת מאגר אוצריא…</button></div>
    <div class="lksay" id="lkSay" role="status"></div></div></div>`;
  need(document.getElementById('lkGo'), '#lkGo').onclick = () => void lockAction();
  need(document.getElementById('lkPick'), '#lkPick').onclick = () => void lockPick();
  S.lastPlace = place(); save(); syncTab();
}

async function lockPick(): Promise<void> {
  const p: unknown = await DESK.pick(false, 'מאגר אוצריא (seforim.db)', ['db']);
  if (typeof p === 'string' && p) await lockAction(p);
}

const lockArgs = () => ({
  packs: PACKS.list.map(h => h.path),
  places: Object.values<Reader.Handle | null>(FX.handles).map(h => h?.path ?? '').filter(Boolean),
});

/** The action, asked by the user: Otzaria's library is looked for and read. */
async function lockAction(db?: string): Promise<void> {
  if (LOCKS.busy) return;
  LOCKS.busy = true;
  const say = (t: string) => { const e = document.getElementById('lkSay'); if (e) e.textContent = t; };
  const btns = [...document.querySelectorAll<HTMLButtonElement>('.lkbtns button')];
  for (const b of btns) b.disabled = true;
  say('התוכנה קוראת את מאגר אוצריא ומסירה את הנעילה…');
  try {
    const r = await DESK.call('lock_open', { ...lockArgs(), ...(db ? { db } : {}) });
    if (r.now) await lockOpened(r.now);
    else say(r.db ? 'מאגר אוצריא נמצא, אבל הספרים הנעולים לא נמצאו בו. כדאי לעדכן את המאגר בתוכנת אוצריא, ולנסות שוב.'
      : 'מאגר אוצריא לא נמצא במחשב. אם הוא מותקן במקום אחר, אפשר לבחור אותו.');
  } catch (e) { say(e instanceof Error ? e.message : String(e)); }
  LOCKS.busy = false;
  for (const b of btns) b.disabled = false;
}

/** At the start, and after the packs changed or the library was scanned again: the same action by itself, once for each library of Otzaria it finds. */
async function lockAuto(): Promise<void> {
  if (LOCKS.busy || !isMainWin() || !LIB.files.some(lockOn)) return;
  LOCKS.busy = true;
  try {
    const r = await DESK.call('lock_open', { ...lockArgs(), quiet: true });
    if (r.now) await lockOpened(r.now);
  } catch (e) { console.warn('locks', e); }
  LOCKS.busy = false;
}

/** Books were opened: the library's list is made anew, and the place shown is drawn again. */
async function lockOpened(n: number): Promise<void> {
  const here = ST.bookId != null ? LIB.files[ST.bookId]?.path : undefined;
  await scanLibrary(); afterScanQuiet();
  toast(n === 1 ? 'התוכנה קראה את מאגר אוצריא והסירה את הנעילה מספר אחד' : `התוכנה קראה את מאגר אוצריא והסירה את הנעילה מ־${n.toLocaleString()} ספרים`, 6000);
  if (here && ST.bookId != null && document.querySelector('#view .lockpg')) rerender();
}
