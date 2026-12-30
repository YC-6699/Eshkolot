/* =====================================================================
   חיפוש בתוכנה אחרת (the owner's idea, Dec 24 2026): the search as it is set in our form — or the words chosen in
   a book — is sent into another program the user has, the Responsa Project (Bar-Ilan) or Otzar HaChochma: that
   program is brought to the front and the search is typed into its own search box, in its own syntax. Nothing of
   theirs is read; everything runs in their program. All of it is the engine's (crates/okcore/src/extsearch):
   `ext_search_status` (which of the programs are on this computer), `ext_search_send {prog, q}`. Here are only
   the ways in: a small button at the head of the search form (#sExt, there only while such a program is here;
   it stands in the empty part of that line, so nothing moves), the rows inside "חיפוש" of the menu of chosen
   words (CTX_ITEMS `extresp`, `extotzar`, 56-context.js), a shortcut for each program (EXT_KEYS: the words chosen
   in a book, else the search that is on the screen, `extQueryNow`), and the settings' part חיפוש ← תוכנות אחרות.
   The line sent stays on the clipboard, so when the other program did not take it the user pastes it himself.
   ===================================================================== */
type ExtProg = Engine.Commands['ext_search_send']['args']['prog'];
const EXTS: { st: Engine.Commands['ext_search_status']['answer'] | null; busy: boolean } = { st: null, busy: false };

Object.assign(ICONS, {
  extsearch: '<rect x="3" y="5" width="13" height="11" rx="1.5"/><path d="M8 20h3M9.5 16v4"/><circle cx="17.5" cy="15.5" r="3"/><path d="m19.7 17.7 2.3 2.3"/>',
});

/** the programs of this computer a search can be sent to (none while the user turned it off) */
function extProgs(): { prog: ExtProg; name: string }[] {
  if (S.extSearch === false || !EXTS.st || !EXTS.st.can) return [];
  return EXTS.st.programs.filter(p => !!p.exe).map(p => ({ prog: p.prog, name: p.name }));
}
function extHas(prog: ExtProg): boolean { return extProgs().some(p => p.prog === prog); }

/** asked once when the page starts, and again from the settings */
function extRefresh(): void {
  void DESK.call('ext_search_status', {}).then(st => { EXTS.st = st; extPlace(); if (document.querySelector('#okSet')) setRedraw(); }, () => {});
}

/** the search that is on the screen — the advanced window's when it is open, else the form's —, as the engine is
    asked it (as `fastSearch` asks, 40-fast-search.js) and as it is written now, also when it was not run; null = no words */
async function extQueryOfForm(): Promise<Engine.SearchQuery | null> {
  if (ADV.el) {
    if (ADV.par) return null;
    const line = $<HTMLInputElement>('#advQ');
    if (line && line.value.trim() !== ADV.text) await advParse(line.value); else if (!ADV.q) await advParse(ADV.text);
    return ADV.q && ADV.q.terms.length ? Object.assign({}, ADV.q) : null;
  }
  if (document.querySelector('#sBasic, #sAdvQ')) readSearchFormSafe();
  if (!SRCH.q || SRCH.q.mode === 'par') return null;
  const q: Reader.Search = Object.assign({}, SRCH.q);
  if (!await advPrepare(q)) return null;   // (words written in the syntax are read anew: `q.eq` is of the last search that ran)
  const qq: Engine.SearchQuery = q.eq
    ? Object.assign({}, q.eq)
    : { mode: q.mode || 'basic', terms: sbTermsOf(q), not: q.not || '', dist: q.dist || 0, order: !!q.order, smart: sbSmart(q) };
  return qq.terms.some(t => /[\p{L}\p{N}]/u.test(t.text)) ? qq : null;
}
/** words chosen in a book: searched as they stand, one after the other */
function extQueryOfText(text: string): Engine.SearchQuery | null {
  const words = text.replace(/[\u0591-\u05C7]/g, '').split(/[^\p{L}\p{N}"'׳״]+/u).filter(w => /[\p{L}\p{N}]/u.test(w)).slice(0, 12);
  if (!words.length) return null;
  return { mode: 'basic', terms: words.map(w => ({ text: w })), dist: 0, order: true };
}

/** What a shortcut sends: the words chosen in what is read; with none chosen (or while the user types in the
    search), the search that is on the screen. */
async function extQueryNow(): Promise<Engine.SearchQuery | null> {
  const si = ADV.el || keyTyping() ? null : selInfo();
  if (si) return extQueryOfText(si.text);
  const btn = document.querySelector<HTMLElement>('#sExt');   // it is seen while the form is (not in the chat with the AI)
  return ADV.el || btn?.offsetParent || parseHash()['sres'] ? extQueryOfForm() : null;
}
const EXT_KEYS: { id: string; prog: ExtProg; name: string; key: string }[] = [
  { id: 'ext-responsa', prog: 'responsa', name: 'שליחת החיפוש לפרויקט השו"ת', key: 'Alt+KeyB' },
  { id: 'ext-otzar', prog: 'otzar', name: 'שליחת החיפוש לאוצר החכמה', key: 'Alt+KeyO' },
];
for (const k of EXT_KEYS) {
  KEYS.add({ id: k.id, g: 'app', name: k.name, d: 'המילים המסומנות בספר, או החיפוש שבחלונית. כשהתוכנה מותקנת במחשב.', keys: [k.key], typing: true,
    when: () => extHas(k.prog), run: async () => { const q = await extQueryNow(); $('#ctx')?.style.setProperty('display', 'none'); await extSend(k.prog, q, 'סמנו מילים בספר, או כתבו חיפוש'); } });
}
/** the keys of the shortcut that sends to the program, for a hint beside its name */
function extKey(prog: ExtProg): string { const k = EXT_KEYS.find(x => x.prog === prog); return k ? keysHint(k.id) : ''; }

/** The search goes to the program; what became of it is told in a line. */
async function extSend(prog: ExtProg, q: Engine.SearchQuery | null, none = 'אין מילים לחיפוש'): Promise<void> {
  if (EXTS.busy) return;
  if (!q) { toast(none); return; }
  const name = extProgs().find(p => p.prog === prog)?.name || '';
  EXTS.busy = true;
  toast(`שולח את החיפוש אל ${name}…`, 15000);
  try {
    const r = await DESK.call('ext_search_send', { prog, q });
    const notes = r.notes.length ? ' ' + r.notes.join(' ') : '';
    if (r.ok) toast(`החיפוש נשלח אל ${name}: ${r.text}${notes}`, r.notes.length ? 9000 : 4000);
    else toast(`${r.why || 'החיפוש לא נשלח'}. החיפוש הועתק, ואפשר להדביק אותו שם ב־Ctrl+V.`, 10000);
  } catch(e) { toast(String(e instanceof Error ? e.message : e), 8000); }
  EXTS.busy = false;
}

/** the button at the head of the search form: one program = it sends, more = a short list */
function extPlace(): void {
  const clear = document.querySelector<HTMLElement>('.sptop #sClear');
  const was = document.querySelector<HTMLElement>('#sExt');
  const progs = extProgs();
  if (!clear || !progs.length) { was?.remove(); return; }
  const one = progs.length === 1 ? progs[0] : undefined, key = one ? extKey(one.prog) : '';
  const tip = one ? `אותו חיפוש ב${one.name}${key ? ` (${key})` : ''}` : 'אותו חיפוש בתוכנה אחרת שבמחשב';
  const b = was || document.createElement('button');
  b.id = 'sExt'; b.className = 'spsmall'; b.title = tip;
  b.innerHTML = ICON('extsearch');   // an icon alone: the line has little room in a narrow panel
  if (!was) clear.before(b);
  b.onclick = () => {
    const list = extProgs();
    const send = async (p: ExtProg) => extSend(p, await extQueryOfForm());
    const one = list[0];
    if (list.length === 1 && one) { void send(one.prog); return; }
    const r = b.getBoundingClientRect();
    cpShow(r.left, r.bottom + 4, list.map(p => ({ t: `חיפוש ב${p.name}`, ic: 'extsearch', key: extKey(p.prog), run: () => send(p.prog) })));
  };
}

SET_MORE.push(secs => {
  const rows = setAt(secs, 'search/ext');
  rows.push({
    kind: 'toggle', k: 'extSearch', t: 'חיפוש בתוכנות אחרות', kw: 'בר אילן פרויקט השו"ת אוצר החכמה תוכנה אחרת חיצוני שליחת חיפוש',
    d: 'כפתור בחיפוש, שורות בלחיצה ימנית על מילים וקיצורי מקשים, ששולחים את החיפוש לתוכנה אחרת שבמחשב. החיפוש נעשה שם.',
    get: () => S.extSearch !== false,
    set: (v: boolean) => { S.extSearch = !!v; save(); extPlace(); },
    subOn: () => S.extSearch !== false,
    sub: () => (EXTS.st ? EXTS.st.programs : []).map(p => ({
      kind: 'html' as const, t: p.name, d: 'התוכנה מזוהה מעצמה כשהיא מותקנת במחשב.',
      html: () => `<span class="setmuted">${!EXTS.st?.can ? 'אפשרי רק ב־Windows' : p.exe ? 'נמצאה במחשב' : 'לא נמצאה במחשב'}</span>`,
    })),
  });
});

// asked once, when the page has loaded: the menu of chosen words and the search form read the answer
window.addEventListener('load', () => extRefresh(), { once: true });
