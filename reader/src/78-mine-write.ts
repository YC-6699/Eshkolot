/* =====================================================================
   האשכול שלי – the editor of what the user writes (a notebook, a book). The editor is a page of its own
   (ui/write.html, ui/src/write: ProseMirror, built by Vite) shown in a frame, one frame a document, each in a
   tab of its own (#write=<the document's number>). A frame lives while its tab does, so going to another tab
   and back loses nothing; when its tab closes, what was not saved yet is saved and the frame goes.
   This file is the tab and the bridge the page talks through (window.WRITEHOST, ui/types/write-host.d.ts):
   the engine, the program's dialogs, the library, the theme and the settings (הגדרות ← האשכול שלי ← מחברות
   וכתיבה: S.wrFont / S.wrSize the written text, S.wrNFont / S.wrNSize the texts beside it, S.wrWidth, S.wrSave).
   ===================================================================== */
Object.assign(ICONS, {
  wundo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  wredo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  wbold: '<path d="M7.5 5h5.5a3.5 3.5 0 0 1 0 7H7.5z" stroke-width="2.3"/><path d="M7.5 12h6.5a3.5 3.5 0 0 1 0 7H7.5z" stroke-width="2.3"/>',
  witalic: '<path d="M10 5h7M7 19h7M14 5l-4 14"/>',
  wunder: '<path d="M7 4v7a5 5 0 0 0 10 0V4"/><path d="M5 20h14"/>',
  wstrike: '<path d="M4 12h16"/><path d="M16 7.5a4 4 0 0 0-4-2.5c-2.5 0-4 1.3-4 3 0 1.2.7 2.1 2 2.6"/><path d="M8 16.5a4 4 0 0 0 4 2.5c2.5 0 4-1.3 4-3 0-.7-.2-1.3-.6-1.8"/>',
  wsup: '<path d="m4 19 8-10M4 9l8 10"/><path d="M16 6.5c0-2 4-2 4-.3 0 1.5-4 2-4 3.8h4"/>',
  wsub: '<path d="m4 15 8-10M4 5l8 10"/><path d="M16 15.5c0-2 4-2 4-.3 0 1.5-4 2-4 3.8h4"/>',
  wcolor: '<path d="m7 16 5-12 5 12"/><path d="M9 12h6"/><path d="M5 20.5h14" stroke-width="2.6"/>',
  whilite: '<path d="m9 11 6-6 4 4-6 6z"/><path d="m9 11-3 6 1 1 6-3"/><path d="M4 21h9"/>',
  wclear: '<path d="m7 20-3-3a2 2 0 0 1 0-2.8L13.2 5a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L12 20z"/><path d="M7 20h13"/><path d="m9 9 6 6"/>',
  walignr: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
  walignc: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
  walignl: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
  walignj: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
  wul: '<path d="M4 6h11M4 12h11M4 18h11"/><circle cx="19" cy="6" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="19" cy="18" r="1"/>',
  wol: '<path d="M4 6h10M4 12h10M4 18h10"/><path d="M18 4.6 19.5 4v4.5"/><path d="M17.8 13c0-1.6 2.9-1.6 2.9 0 0 1.2-2.9 2-2.9 3.6h3"/>',
  wolheb: '<path d="M4 6h10M4 12h10M4 18h10"/><path d="m17.3 4.5 3.4 5M20.7 4.5c0 1.5-.5 2.3-1.5 2.7M17.3 9.5c0-1.5.5-2.2 1.4-2.7"/>',
  woutdent: '<path d="M4 6h16M4 12h9M4 18h16"/><path d="m17 9.5 3 2.5-3 2.5"/>',
  windent: '<path d="M4 6h16M4 12h9M4 18h16"/><path d="m20 9.5-3 2.5 3 2.5"/>',
  wtable: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 10h16M4 14.5h16M12 5v14"/>',
  wimage: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m20 15-4.5-4.5L8 19"/>',
  whr: '<path d="M4 12h16"/><path d="M8 7h8M8 17h8" opacity=".4"/>',
  wpbreak: '<path d="M6 4v5h12V4"/><path d="M6 20v-5h12v5"/><path d="M3 12h2M8 12h2M14 12h2M19 12h2"/>',
  wdivider: '<path d="M3 12h5M16 12h5"/><rect x="8" y="9" width="8" height="6" rx="1.5"/>',
  wsrcidx: '<path d="M4 6h11M4 12h11M4 18h11"/><path d="M19 6h.01M19 12h.01M19 18h.01" stroke-width="2.4"/>',
  wnote: '<path d="M4 5h9M4 9.5h12"/><path d="M18.5 3.5v5M16.4 4.8l4.2 2.4M20.6 4.8l-4.2 2.4"/><path d="M4 15h16"/><path d="M11 19h9"/>',
  wdh: '<path d="M13 6h7" stroke-width="2.8"/><path d="M4 6h6M4 11h16M4 16h16"/>',
  wtexts: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M10 5v14M3.5 12H10"/>',
  wwlink: '<path d="M4 7h6M14 17h6"/><path d="M7 9.5c0 5 10 0 10 5"/><path d="m15 12.5 2 2 2-2"/>',
  wmore: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  wup: '<path d="m6 14 6-6 6 6"/>',
  wdown: '<path d="m6 10 6 6 6-6"/>',
  wstyle: '<path d="M5 8V6h14v2M12 6v13M9 19h6"/>',
  wword: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m8 13 1.3 5 1.7-4 1.7 4 1.3-5"/>',
  wpages: '<rect x="4" y="3.5" width="11" height="15" rx="1.5"/><path d="M8 21h10.5a1.5 1.5 0 0 0 1.5-1.5V7"/>',
});

const WR: { frames: Map<number, HTMLIFrameElement>; titles: Map<number, string>; fonts: string[] | null } = { frames: new Map(), titles: new Map(), fonts: null };
const WR_FONT = 'Frank Ruehl CLM';
Object.assign(SET_FONT_DEF, { wrFont: WR_FONT, wrNFont: WR_FONT });

const wrIdOf = (p: Reader.Place | null | undefined): number => (p ? Math.max(0, Math.round(Number(p['write']) || 0)) : 0);
const wrPage = (id: number): WritePage | null => {
  try { return WR.frames.get(id)?.contentWindow?.WRITE ?? null; } catch { return null; }
};
const wrNum = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def);

/* ---------- what the editor's page asks of the program ---------- */
function wrLook(): WriteLook {
  const cs = getComputedStyle(document.body);
  const vars: Record<string, string> = {};
  for (const v of ['--bg', '--ink', '--muted', '--line', '--top', '--sel', '--paper', '--brand', '--brand2', '--brandSoft', '--pri', '--priInk']) {
    const x = cs.getPropertyValue(v).trim();
    if (x) vars[v] = x;
  }
  vars['--hov'] = cs.getPropertyValue('--hov').trim() || vars['--sel'] || '';
  vars['color-scheme'] = cs.colorScheme || 'light';
  return { vars, font: S.wrFont || WR_FONT, size: wrNum(S.wrSize, 19, 12, 40), nfont: S.wrNFont || '', nsize: wrNum(S.wrNSize, 88, 60, 120), width: wrNum(S.wrWidth, 0, 0, 40), saveEvery: wrNum(S.wrSave, 3, 1, 60), spell: false };
}
/** a setting or the theme changed: every open editor follows */
function wrLookAll(): void {
  for (const id of WR.frames.keys()) wrPage(id)?.look();
}
async function wrFonts(): Promise<string[]> {
  if (WR.fonts) return WR.fonts;
  let sys: string[] = [];
  try { sys = (await DESK.call('fonts_list', {})).map(f => f.family); } catch (e) { console.warn('fonts', e); }
  WR.fonts = [...new Set([...SET_FONTS_OWN, 'Noto Sans Hebrew', ...sys])];
  return WR.fonts;
}
window.WRITEHOST = {
  call: DESK.call,
  confirm: (msg, o) => okConfirm(msg, o ?? {}),
  prompt: (msg, def, o) => okPrompt(msg, def ?? '', o ?? {}),
  toast: msg => toast(msg, 3800),
  icon: name => ICON(name),
  look: wrLook,
  openPlace(path, i) {
    if (!LIB.byPath.get(path)) { toast('הספר אינו בספרייה עכשיו'); return; }
    openInNewTab(i >= 0 ? { p: path, l: i } : { p: path });
  },
  async pickFile(title, exts) {
    const p: unknown = await DESK.pick(false, title, exts);
    return typeof p === 'string' && p ? p : null;
  },
  async saveFile(name) {
    const p: unknown = await DESK.saveAs(name);
    return typeof p === 'string' && p ? p : null;
  },
  fonts: wrFonts,
  changed(id, title) {
    if (WR.titles.get(id) !== title) writeRenamed(id, title);
  },
  async published() {
    await mineRescan(false);
  },
  print: html => minePrint(html),
  clip: text => { void navigator.clipboard.writeText(text); },
  async bookFind(q) {
    const r = await bookFind(q, 12);
    const out: { path: string; title: string }[] = [];
    for (const f of r ? r.list : []) out.push({ path: f.path, title: f.title || f.name });
    return out;
  },
};

/* ---------- the tab ---------- */
/** the names of the documents, for their tabs and for "הוספה למחברת" */
async function writeTitles(): Promise<void> {
  try {
    const list = await DESK.call('mine_docs', {});
    WR.titles.clear();
    for (const d of list) WR.titles.set(d.id, d.title);
  } catch (e) { console.warn('docs', e); }
}
const writeTitleOf = (id: number): string => WR.titles.get(id) ?? '';
/** a document got another name: its tab follows */
function writeRenamed(id: number, title: string): void {
  WR.titles.set(id, title);
  let any = false;
  for (const t of S.tabs || []) if (t && wrIdOf(t.params) === id && t.title !== (title || 'כתיבה')) { t.title = title || 'כתיבה'; any = true; }
  if (any) { save(); drawTabs(); }
}
/** Opens a document in its tab (the tab it has, when it has one); `q` = words to find in it. */
function writeOpen(id: number, title = '', q = ''): void {
  if (title) WR.titles.set(id, title);
  const i = (S.tabs || []).findIndex(t => t && wrIdOf(t.params) === id);
  const t = i >= 0 && S.tabs ? S.tabs[i] : null;
  if (t) {
    S.tabIdx = i; save(); ST.hl = null; go(t.params);
    if (q) wrPage(id)?.find(q);
    return;
  }
  openInNewTab(q ? { write: id, q } : { write: id });
}
/** what an open editor has not saved yet is saved now */
async function writeFlush(id: number): Promise<void> {
  try { await wrPage(id)?.flush(); } catch (e) { console.warn('flush', e); }
}
/** the tab of a document that is no more is closed */
function writeClose(id: number): void {
  const i = (S.tabs || []).findIndex(t => t && wrIdOf(t.params) === id);
  if (i >= 0) $<HTMLElement>(`#tabs [data-close="${i}"]`)?.click();
}
/** Words of a book go into a document open in its editor; false = it is not open (the engine adds them). */
function writeQuote(id: number, q: WriteQuote, atEnd: boolean): boolean {
  const page = wrPage(id);
  if (!page) return false;
  page.quote(q, atEnd);
  return true;
}
/** in another tab the frame is only hidden, keeping its size: never display:none, which leaves its page with no layout */
function wrHide(fr: HTMLIFrameElement, hide: boolean): boolean {
  const was = fr.classList.contains('wroff');
  if (!hide) { if (was) { fr.classList.remove('wroff'); fr.style.width = fr.style.height = ''; } return was; }
  if (was) return false;
  const r = fr.getBoundingClientRect();
  if (r.width && r.height) { fr.style.width = r.width + 'px'; fr.style.height = r.height + 'px'; }
  fr.classList.add('wroff');
  return true;
}
function writeSync(): void {
  const cur = wrIdOf(parseHash());
  document.body.classList.toggle('wr', !!cur);
  if (!WR.frames.size) return;
  const open = new Set((S.tabs || []).map(t => (t ? wrIdOf(t.params) : 0)));
  for (const [id, fr] of [...WR.frames]) {
    if (id === cur) { if (wrHide(fr, false)) wrPage(id)?.focus(); continue; }
    const left = wrHide(fr, true);
    const page = wrPage(id);
    if (!open.has(id)) {
      WR.frames.delete(id);
      Promise.resolve(page?.flush()).catch(() => {}).then(() => fr.remove());
    } else if (left) page?.flush().catch(() => {});
  }
}
function writeShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  need($('#view'), '#view').innerHTML = '';
  const p = parseHash(), id = wrIdOf(p);
  if (id && !WR.frames.has(id)) {
    const f = document.createElement('iframe');
    f.className = 'wrFrame'; f.title = 'כתיבה';
    f.src = 'write.html?id=' + id + (typeof p['q'] === 'string' && p['q'] ? '&q=' + encodeURIComponent(p['q']) : '');
    need($('#main'), '#main').appendChild(f);
    WR.frames.set(id, f);
    if (!WR.titles.has(id)) void writeTitles().then(() => writeRenamed(id, writeTitleOf(id)));
  }
  writeSync();
  setTimeout(syncTab, 0);
}
TABVIEWS.push({
  key: 'write', show: writeShow, leave: writeSync,
  title: () => writeTitleOf(wrIdOf(parseHash())) || 'כתיבה',
  crumb: () => MINE_NAME + ' · ' + (writeTitleOf(wrIdOf(parseHash())) || 'כתיבה'),
  tabsDrawn: () => { if (WR.frames.size) writeSync(); },
});
window.addEventListener('hashchange', writeSync);
// the program is closed, or its page loads again: what the editors hold is sent to the engine first
window.addEventListener('pagehide', () => { for (const id of WR.frames.keys()) void wrPage(id)?.flush(); });
void writeTitles();

/* ---------- what the lists of the Eshkol offer of a document (76-mine-docs.ts) ---------- */
/** rows of a document's menu in its list */
function writeDocRows(_d: Engine.MineDocInfo): CtxRow[] {
  return [];
}
/** the buttons beside "חיבור חדש" */
function writeNewButtons(): string {
  return '';
}
function writeNewWire(_body: HTMLElement): void {}

/* ---------- the settings (הגדרות ← האשכול שלי ← מחברות וכתיבה) ---------- */
SET_MORE.push(secs => {
  const after = wrLookAll;
  setAt(secs, 'mine/docs/כתיבה').push(
    { kind: 'font', k: 'wrFont', t: 'גופן הכתיבה', d: 'הגופן של הטקסט הראשי במחברות ובחיבורים. בכל חיבור אפשר לבחור גופן אחר לסגנון או למילים מסוימות.', after },
    num('wrSize', 'גודל האותיות', 'בנקודות מסך. הגודל של הטקסט הראשי בזמן הכתיבה.', 12, 40, { get: () => wrNum(S.wrSize, 19, 12, 40), after }),
    { kind: 'font', k: 'wrNFont', t: 'גופן הטקסטים שבצד', d: 'הערות, פירוש וטקסטים נוספים שמוצגים ליד הטקסט הראשי או מתחתיו.', after },
    num('wrNSize', 'גודל הטקסטים שבצד', 'באחוזים מגודל הטקסט הראשי.', 60, 120, { get: () => wrNum(S.wrNSize, 88, 60, 120), after }),
    num('wrWidth', 'רוחב הכתיבה', 'בסנטימטרים. 0 = כל רוחב החלון.', 0, 40, { get: () => wrNum(S.wrWidth, 0, 0, 40), after }),
    num('wrSave', 'שמירה אוטומטית', 'כמה שניות אחרי השינוי האחרון נשמר החיבור מעצמו.', 1, 60, { get: () => wrNum(S.wrSave, 3, 1, 60), after }),
  );
});
