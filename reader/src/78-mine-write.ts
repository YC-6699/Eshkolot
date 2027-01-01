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
  walignjc: '<path d="M4 6h16M4 10h16M4 14h16M9 18h6"/>',
  wopen: '<path d="M12.5 5.5H20v8M14 13.5v-4" stroke-width="2.6"/><path d="M4 5.5h5M4 9.5h5M4 13.5h5M4 18h16"/>',
  walignj: '<path d="M4 6h16M4 10h16M4 14h16M12 18h8"/>',
  walignjf: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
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
  wfile: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m9 17 .6-2.4 4.6-4.6 1.8 1.8-4.6 4.6z"/>',
  wpages: '<rect x="4" y="3.5" width="11" height="15" rx="1.5"/><path d="M8 21h10.5a1.5 1.5 0 0 0 1.5-1.5V7"/>',
  wpack: '<path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z"/><path d="M4 8.5 12 13l8-4.5M12 13v7"/>',
  wfont: '<path d="m5 19 6-14h2l6 14"/><path d="M8 14h8"/>',
  wpar: '<path d="M17 4v16M12.5 4v16"/><path d="M19 4h-8.5a4 4 0 0 0 0 8h2"/>',
  wstyles: '<path d="M4 6h6M4 12h9M4 18h6"/><path d="m14 8 2-5 2 5M14.8 6.3h2.4" /><path d="M14 13h6v7h-6z"/>',
  wnav: '<path d="M4 5h16M8 10h12M8 15h12M12 20h8"/><path d="M4 9v6h2"/>',
  winfo: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.2" stroke-width="2.4"/>',
  wpin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
  wpaint: '<rect x="5" y="3.5" width="12" height="5" rx="1.2"/><path d="M17 6h2.5v5H12v3"/><rect x="10.5" y="14" width="3" height="6.5" rx="1"/>',
  wsideh: '<rect x="15.5" y="6" width="5" height="5" rx="1"/><path d="M3.5 6h9M3.5 10.5h9M3.5 15h17M3.5 19.5h12"/>',
  wbmark: '<path d="M7 4h10v16l-5-4-5 4z"/>',
});

/* `nbs` = the notebooks: a notebook is no document of the editor, and a place of an older version that names one
   (a tab of another desk, a step back) opens its page of cards; `asked` = documents whose kind was asked for once */
const WR: { frames: Map<number, HTMLIFrameElement>; titles: Map<number, string>; nbs: Set<number>; asked: Set<number>; fonts: string[] | null } = { frames: new Map(), titles: new Map(), nbs: new Set(), asked: new Set(), fonts: null };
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
  return { vars, font: S.wrFont || WR_FONT, size: wrNum(S.wrSize, 19, 12, 40), nfont: S.wrNFont || '', nsize: wrNum(S.wrNSize, 88, 60, 120), width: wrNum(S.wrWidth, 0, 0, 40), saveEvery: wrNum(S.wrSave, 3, 1, 60), spell: false, quick: Array.isArray(S.wrQuick) ? S.wrQuick.filter(x => typeof x === 'string') : null, quickAt: S.wrQuickAt === 'bottom' || S.wrQuickAt === 'both' ? S.wrQuickAt : 'top' };
}
/** a setting or the theme changed: every open editor follows */
function wrLookAll(): void {
  for (const id of WR.frames.keys()) wrPage(id)?.look();
}
const WR_FONTS_OWN = [...SET_FONTS_OWN, 'Noto Sans Hebrew'];
async function wrFonts(): Promise<string[]> {
  if (WR.fonts) return WR.fonts;
  let sys: string[];
  // not kept when it failed: the next book that is opened asks again
  try { sys = (await DESK.call('fonts_list', {})).map(f => f.family); } catch (e) { console.warn('fonts', e); return WR_FONTS_OWN; }
  WR.fonts = [...new Set([...WR_FONTS_OWN, ...sys])];
  return WR.fonts;
}
window.WRITEHOST = {
  appName: '@@APP_NAME@@',
  call: DESK.call,
  confirm: (msg, o) => okConfirm(msg, o ?? {}),
  prompt: (msg, def, o) => okPrompt(msg, def ?? '', o ?? {}),
  toast: msg => toast(msg, 3800),
  icon: name => ICON(name),
  look: wrLook,
  setQuick(ids) { S.wrQuick = ids.slice(0, 60); save(); for (const f of WR.frames.values()) f.contentWindow?.WRITE?.look(); },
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
  ownFonts: WR_FONTS_OWN,
  fonts: wrFonts,
  changed(id, title) {
    writeFileTouch(id);
    if (WR.titles.get(id) !== title) writeRenamed(id, title);
    else wkWriting();   // saved after a change: the work clock may be offered (88-work-nudge.ts)
  },
  word: (id, title) => writeWord(id, title),
  pack: (id, title) => writePack(id, title),
  file: {
    state: id => writeFileHost.state(id),
    save: (id, title) => writeFileHost.save(id, title),
    sync: id => writeFileHost.sync(id),
    off: id => writeFileHost.off(id),
    show: path => writeFileHost.show(path),
    choose: path => writeFileHost.choose(path),
  },
  publish: id => writePublish(id),
  shown: id => WRPUB.has(id),
  pages: async (how, o) => { await printPages(how, o, await writeBookOf(wrIdOf(parseHash()))); },
  limit: async (id, html) => limitTake(await writeBookOf(id), limitHtml(html)),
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
    WR.titles.clear(); WR.nbs.clear();
    for (const d of list) { WR.titles.set(d.id, d.title); if (d.kind === 'notebook') WR.nbs.add(d.id); }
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
  // from the Eshkol: it goes up (the document may be the very tab behind it, and then no place changes)
  if (toolSheetOn('mine')) toolSheetClose();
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
      Promise.resolve(page?.flush()).catch(() => {}).then(() => { fr.remove(); if (MFILE.at.get(id)) void writeFileSync(id); });
    } else if (left) page?.flush().catch(() => {});
  }
}
/** The place names a notebook: the tab shows the home page, and the notebook opens where it lives, in the Eshkol. */
function writeIsNotebook(id: number): void {
  if (wrIdOf(parseHash()) !== id) return;
  go({}, false);
  nbOpen(id);
}
function writeShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  need($('#view'), '#view').innerHTML = '';
  const p = parseHash(), id = wrIdOf(p);
  if (id && !WR.frames.has(id)) {
    if (WR.nbs.has(id)) { setTimeout(() => writeIsNotebook(id), 0); return; }
    if (!WR.titles.has(id) && !WR.asked.has(id)) {
      // not known yet (the program has just started): its kind first, so no editor ever opens on a notebook
      WR.asked.add(id);
      void writeTitles().then(() => { if (wrIdOf(parseHash()) === id) writeShow(); });
      writeSync(); setTimeout(syncTab, 0);
      return;
    }
    const f = document.createElement('iframe');
    f.className = 'wrFrame'; f.title = 'כתיבה';
    f.src = 'write.html?id=' + id + (typeof p['q'] === 'string' && p['q'] ? '&q=' + encodeURIComponent(p['q']) : '');
    need($('#main'), '#main').appendChild(f);
    WR.frames.set(id, f);
    void writeFileCheck(id);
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
/* ---------- what leaves a document, and what comes in as one ---------- */
/** the documents that stand in the library as books: a document's number → its main book's place there */
const WRPUB = new Map<number, string>();
async function writePubLoad(): Promise<void> {
  try {
    const list = await DESK.call('mine_docs_published', {});
    WRPUB.clear();
    for (const p of list) WRPUB.set(p.id, ADDED_ROOT + '/' + p.main);
  } catch (e) { console.warn('published', e); }
}
const wrFileName = (title: string): string => (title || 'חיבור').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'חיבור';

/** the limited book a document is written on (its text is not kept with it: the engine's mine/hollow.rs) */
async function writeBookOf(id: number): Promise<Reader.Book[]> {
  const s = id ? await DESK.call('mine_doc_src', { id }) : null;
  return s ? LIB.files.filter(f => f.pack?.path === s.pack && Number(f.pack.id) === s.id) : [];
}

/** A book of several texts goes into Word in one of three ways, and the user says which → null = none. A Word file
    knows only notes: what ties the texts to one another, and their places on the page, are the program's own. */
function writeWordAsk(texts: readonly Engine.DocText[]): Promise<'word' | 'one' | 'files' | null> {
  return new Promise(res => {
    const par = texts.some(t => t.kind === 'par'), notes = texts.some(t => t.kind === 'notes');
    const line = (x: number, y: number, w: number, c = 'var(--muted)', h = 2): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="${c}"/>`;
    const page = (x: number, y: number, w: number, h: number): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3.5" fill="var(--bg)" stroke="var(--line)" stroke-width="1.5"/>`;
    const art = {
      word: page(13, 4, 46, 56) + [13, 19, 25, 31].map((y, i) => line(i === 3 ? 30 : 20, y, i === 3 ? 22 : 32)).join('') + line(34, 39, 18, 'var(--line)', 1) + [44, 50].map((y, i) => line(i ? 28 : 20, y, i ? 24 : 32, 'var(--brand)')).join(''),
      one: page(13, 4, 46, 56) + line(28, 10, 16, 'var(--brand2)', 3) + [17, 22].map((y, i) => line(i ? 30 : 20, y, i ? 22 : 32)).join('') + line(28, 33, 16, 'var(--brand2)', 3) + [40, 45, 50].map((y, i) => line(i === 2 ? 32 : 20, y, i === 2 ? 20 : 32, 'var(--brand)')).join(''),
      files: page(38, 4, 30, 40) + [12, 18, 24, 30].map((y, i) => line(i === 3 ? 50 : 44, y, i === 3 ? 12 : 18)).join('') + page(4, 20, 30, 40) + [28, 34, 40, 46].map((y, i) => line(i === 3 ? 18 : 10, y, i === 3 ? 10 : 18, 'var(--brand)')).join(''),
    };
    const tile = (k: 'word' | 'one' | 'files', t: string, d: string): string => `<button class="nwtile" data-k="${k}"><svg class="nwart" viewBox="0 0 72 64" aria-hidden="true">${art[k]}</svg><b>${t}</b><small>${d}</small></button>`;
    const asWord = par && notes ? 'ההערות הן הערות שוליים של Word, והטקסט המקביל עומד בטבלה מול הטקסט הראשי.' : par ? 'הטקסט המקביל עומד בטבלה מול הטקסט הראשי.' : notes ? 'ההערות הן הערות שוליים של Word. טקסט אחר בא אחרי הטקסט הראשי.' : 'הטקסטים האחרים באים אחרי הטקסט הראשי.';
    const body = need(openPanel('ייצוא ל־Word', `<div class="mnform wwask">
        <p class="mnhint">בספר הזה ${texts.length} טקסטים: ${esc(texts.map(t => t.name).join(', '))}. איך לייצא אותם?</p>
        <div class="nwtiles">${tile('word', 'קובץ אחד, כמו ש־Word מסדר', asWord)}${tile('one', 'קובץ אחד, זה אחר זה', 'כל טקסט בשלמותו תחת השם שלו, גם ההערות.')}${tile('files', 'קובץ נפרד לכל טקסט', 'כל הקבצים בתיקייה חדשה, וכל קובץ בשם של הטקסט שלו.')}</div>
        <p class="mnhint">הקישורים בין הטקסטים והמקום של כל טקסט בעמוד נשמרים רק כאן בתוכנה. בשתי האפשרויות האחרונות המספר של כל הערה ומילות הפתיחה של כל קטע נשארים כתובים, וכל טקסט מסודר תחת כותרות הפרקים.</p>
        <div class="row"><button class="pbtn" id="wwNo">ביטול</button></div></div>`, 'mnpanel'), 'the window');
    let done = false;
    const end = (v: 'word' | 'one' | 'files' | null): void => { if (done) return; done = true; closePanel(); res(v); };
    $$('[data-k]', body).forEach(b => b.onclick = () => { const k = b.dataset['k']; end(k === 'one' || k === 'files' ? k : 'word'); });
    need($('#wwNo', body), '#wwNo').onclick = () => end(null);
    need($('#pclose'), '#pclose').addEventListener('click', () => end(null), { once: true });
  });
}
/** A document as a Word file, at the place the user chooses; of several texts also as a file for each, in a folder there. */
async function writeWord(id: number, title: string): Promise<void> {
  await writeFlush(id);
  let bare = false, way: 'word' | 'one' | 'files' | null = 'word';
  try {
    const texts = await DESK.call('mine_doc_texts', { id });
    if (texts.length > 1) way = await writeWordAsk(texts);
    if (!way) return;
    const s = await DESK.call('mine_doc_src', { id });
    if (s?.over) {
      if (!await okConfirm(s.over + ' אפשר לייצא את מה שכתבתם בלי טקסט הספר, עם הכותרות והמילים שעליהן כתבתם.', { title: 'ספר מוגבל', ok: 'ייצוא בלי טקסט הספר' })) return;
      bare = true;
    }
  } catch (e) { toast('הייצוא נכשל: ' + mineErr(e), 6000); return; }
  const p: unknown = way === 'files' ? await DESK.pick(true, 'היכן לשמור את קובצי ה־Word') : await DESK.saveAs(wrFileName(title) + '.docx');
  if (typeof p !== 'string' || !p) return;
  const path = way === 'files' || /\.docx$/i.test(p) ? p : p + '.docx';
  try {
    const r = await DESK.call('mine_doc_docx', { id, path, way, font: S.wrFont || WR_FONT, bare });
    toast(way === 'files' ? `${r.files} קובצי Word נשמרו בתיקייה: ${r.path}` : 'קובץ ה־Word נשמר: ' + r.path, 6000);
  } catch (e) { toast('הייצוא נכשל: ' + mineErr(e), 6000); }
}

/** A Word file as a new document (the file is only read). */
async function writeFromWord(kind: 'book' | 'notebook'): Promise<void> {
  const p: unknown = await DESK.pick(false, 'קובץ Word לייבוא', ['docx']);
  if (typeof p !== 'string' || !p) return;
  try {
    const id = await DESK.call('mine_docx_read', { path: p, kind });
    await writeTitles();
    docsRedraw();
    writeOpen(id, WR.titles.get(id) || '');
    toast('הקובץ יובא כחיבור חדש. הקובץ המקורי לא השתנה.', 5000);
  } catch (e) { toast('הייבוא נכשל: ' + mineErr(e), 7000); }
}

/** Shows a document in the library, as a book among the added books (again: the book there is made anew). */
async function writePublish(id: number): Promise<void> {
  await writeFlush(id);
  let p: Engine.MinePublished;
  try { p = await DESK.call('mine_doc_publish', { id }); } catch (e) { toast(mineErr(e), 7000); return; }
  const at = (rel: string): string => ADDED_ROOT + '/' + rel;
  const meta = S.mineMeta = S.mineMeta || {};
  for (const g of p.gone) { delete S.overrides[at(g)]; delete meta[at(g)]; }
  if (p.author) meta[at(p.main)] = { author: p.author }; else delete meta[at(p.main)];
  // a text that stands against the main one is its commentary in the library too: shown beside it, line by line
  // (one written on a limited book stands beside the book itself: there is no second copy of it)
  for (const t of p.texts) {
    if (t.kind === 'free') continue;
    S.overrides[at(t.file)] = { path: p.on || at(p.main), label: t.title, role: 'comm' };
    if (p.author) meta[at(t.file)] = { author: p.author };
  }
  save();
  const again = WRPUB.has(id);
  WRPUB.set(id, at(p.main));
  await mineRescan(false);
  docsRedraw();
  toast(again ? 'הספר שבספרייה עודכן' : `"${p.title}" מוצג עכשיו בספרייה, בתיקייה "${ADDED_ROOT}"`, 6000);
}
/** Takes a document's book out of the library; the document itself stays. */
async function writeUnpublish(id: number): Promise<void> {
  if (!await okConfirm('הספר יוסר מהספרייה. החיבור עצמו נשאר כאן, ואפשר להציג אותו שוב בכל עת.', { ok: 'הסרה מהספרייה', title: 'הסרה מהספרייה' })) return;
  try {
    const gone = await DESK.call('mine_doc_unpublish', { id });
    for (const g of gone) { delete S.overrides[ADDED_ROOT + '/' + g]; if (S.mineMeta) delete S.mineMeta[ADDED_ROOT + '/' + g]; }
    save();
    WRPUB.delete(id);
    await mineRescan(false);
    docsRedraw();
    toast('הספר הוסר מהספרייה');
  } catch (e) { toast(mineErr(e), 6000); }
}
function writeOpenInLibrary(id: number): void {
  const path = WRPUB.get(id), f = path ? LIB.byPath.get(path) : undefined;
  if (!f) { toast('הספר אינו בספרייה עכשיו'); return; }
  openInNewTab({ p: f.path });
}

/** A new document written on a book of the library: the book's text stays as it is, and beside it the user writes. */
function writeOnBook(first: Reader.Book | null, marks: boolean): void {
  let book: Reader.Book | null = first;
  const body = need(openPanel('כתיבה על ספר מהספרייה', `<div class="mnform">
      <label>הספר
        <span class="mdbase"><input id="wbB" placeholder="שם הספר" autocomplete="off"><button class="mbmore" id="wbBx" title="ניקוי" hidden>${ICON('close')}</button></span>
        <div class="mdlist" id="wbL" hidden></div>
      </label>
      <label>מה כותבים עליו
        <select id="wbK"><option value="dh">ביאור: כל קטע נפתח במילים שעליהן הוא נכתב (דיבור המתחיל)</option><option value="notes">הערות: סימן בטקסט, וההערה לצידו</option></select>
      </label>
      <label class="mncheck"><input type="checkbox" id="wbM" ${marks ? 'checked' : ''}><span>להביא את ההערות האישיות שכתבתי על הספר הזה, כל אחת על המילים שלה</span></label>
      <small class="mnhint">טקסט הספר מוצג בחיבור ואינו משתנה בו; הספר שבספרייה נשאר כמות שהוא. אפשר להוסיף אחר כך טקסטים נוספים.</small>
      <div class="row"><button class="pbtn pri" id="wbOk">יצירת החיבור</button><button class="pbtn" id="wbNo">ביטול</button></div>
    </div>`, 'mnpanel'), 'the window');
  const inp = need($<HTMLInputElement>('#wbB', body), '#wbB'), list = need($('#wbL', body), '#wbL'), clear = need($('#wbBx', body), '#wbBx');
  const show = (): void => { inp.value = book ? book.title || book.name : ''; inp.classList.toggle('set', !!book); clear.hidden = !book; list.hidden = true; };
  show();
  let seq = 0;
  inp.oninput = () => {
    book = null; inp.classList.remove('set'); clear.hidden = true;
    const n = ++seq, q = inp.value.trim();
    if (q.length < 2) { list.hidden = true; return; }
    void bookFind(q, 12).then(r => {
      if (n !== seq || !list.isConnected) return;
      const found = (r ? r.list : []).filter(x => !/\.pdf$/i.test(x.name));
      list.hidden = !found.length;
      list.innerHTML = found.map((x, i) => `<button data-b="${i}"><b>${esc(x.title || x.name)}</b><small>${esc(libTrail(x).map(t => t.label).join(' › '))}</small></button>`).join('');
      $$('[data-b]', list).forEach(b => b.onclick = ev => { ev.preventDefault(); book = found[+need(b.dataset['b'], 'book')] || null; show(); });
    });
  };
  clear.onclick = ev => { ev.preventDefault(); book = null; show(); inp.focus(); };
  need($('#wbNo', body), '#wbNo').onclick = closePanel;
  const ok = need($<HTMLButtonElement>('#wbOk', body), '#wbOk');
  ok.onclick = async () => {
    if (!book) { toast('בחרו ספר מהרשימה'); inp.focus(); return; }
    const src = bookSrc(book);
    if (!src) { toast('הספר לא נמצא'); return; }
    const text = need($<HTMLSelectElement>('#wbK', body), '#wbK').value === 'notes' ? 'notes' : 'dh';
    ok.disabled = true; ok.textContent = 'קורא את הספר…';
    try {
      const made = await DESK.call('mine_doc_from_book', { ...src, title: book.title || book.name, lib: book.path, text, marks: need($<HTMLInputElement>('#wbM', body), '#wbM').checked });
      closePanel();
      await writeTitles();
      docsRedraw();
      writeOpen(made.id, WR.titles.get(made.id) || '');
      if (made.notes || made.lost) toast((made.notes === 1 ? 'נכנסה הערה אישית אחת' : `נכנסו ${made.notes} הערות אישיות`) + (made.lost ? `. ${made.lost} לא מצאו את מקומן והן בסוף, עם ציון המקום.` : ''), 7000);
    } catch (e) { ok.disabled = false; ok.textContent = 'יצירת החיבור'; toast(mineErr(e), 8000); }
  };
  if (!book) setTimeout(() => inp.focus(), 0);
}

/** A book the user wrote as a library file (the engine's `mine_doc_pack`): the file is for someone else, who adds
    it with "קובץ ספרייה" and has the book and the texts written on it; nothing changes here. */
async function writePack(id: number, title: string): Promise<void> {
  await writeFlush(id);
  // a name of its own: the file the book is written in may stand in the same folder, with the same extension
  const p: unknown = await DESK.saveAs(wrFileName(title) + ' - לקריאה.' + PACK_EXT);
  if (typeof p !== 'string' || !p) return;
  const path = PACK_FILE_RE.test(p) ? p : p + '.' + PACK_EXT;
  try {
    const made = await DESK.call('mine_doc_pack', { id, path });
    toast((made.books > 1 ? `קובץ הספרייה נשמר, ובו הספר ו־${made.books - 1} הטקסטים שעליו: ` : 'קובץ הספרייה נשמר: ') + path, 6000);
  } catch (e) { toast('הייצוא נכשל: ' + mineErr(e), 6000); }
}

/** the rows of a document in the lists' menu that take it out of the program or into the library */
function writeDocRows(d: Engine.MineDocInfo): CtxRow[] {
  const rows: CtxRow[] = ['-', { t: 'ייצוא ל־Word…', ic: 'wword', run: () => { void writeWord(d.id, d.title); } }];
  if (d.kind === 'book') {
    rows.push({ t: 'שמירה כקובץ @@APP_NAME@@…', ic: 'wfile', run: () => { void writeFileSave(d.id, d.title); } });
    if (WRPUB.has(d.id)) rows.push(
      { t: 'פתיחת הספר שבספרייה', ic: 'book', run: () => writeOpenInLibrary(d.id) },
      { t: 'עדכון הספר שבספרייה', ic: 'download', run: () => { void writePublish(d.id); } },
      { t: 'הסרה מהספרייה', ic: 'close', run: () => { void writeUnpublish(d.id); } });
    else rows.push({ t: 'הצגה בספרייה כספר', ic: 'book', run: () => { void writePublish(d.id); } });
    rows.push({ t: 'ייצוא כקובץ ספרייה, לקריאה…', ic: 'wpack', run: () => { void writePack(d.id, d.title); } });
  }
  return rows;
}

/* ---------- the settings (הגדרות ← האשכול שלי ← כתיבת ספר) ---------- */
SET_MORE.push(secs => {
  const after = wrLookAll;
  setAt(secs, 'mine/docs').push(
    { kind: 'font', k: 'wrFont', t: 'גופן הכתיבה', d: 'הגופן של הטקסט הראשי בחיבורים. בכל חיבור אפשר לבחור גופן אחר לסגנון או למילים מסוימות.', after },
    num('wrSize', 'גודל האותיות', 'בנקודות מסך. הגודל של הטקסט הראשי בזמן הכתיבה.', 12, 40, { get: () => wrNum(S.wrSize, 19, 12, 40), after }),
    { kind: 'font', k: 'wrNFont', t: 'גופן הטקסטים שבצד', d: 'הערות, פירוש וטקסטים נוספים שמוצגים ליד הטקסט הראשי או מתחתיו.', after },
    num('wrNSize', 'גודל הטקסטים שבצד', 'באחוזים מגודל הטקסט הראשי.', 60, 120, { get: () => wrNum(S.wrNSize, 88, 60, 120), after }),
    num('wrWidth', 'רוחב הכתיבה', 'בסנטימטרים. 0 = כל רוחב החלון.', 0, 40, { get: () => wrNum(S.wrWidth, 0, 0, 40), after }),
    num('wrSave', 'שמירה אוטומטית', 'כמה שניות אחרי השינוי האחרון נשמר החיבור מעצמו.', 1, 60, { get: () => wrNum(S.wrSave, 3, 1, 60), after }),
    Object.assign(seg('wrQuickAt', 'פס הגישה המהירה', 'הפס הדק עם הכפתורים שהצמדתם. לחיצה ימנית על כל פעולה בכתיבה מצמידה אותה אליו.', [['top', 'מעל הטקסט'], ['bottom', 'מתחתיו'], ['both', 'גם וגם']]), { get: () => S.wrQuickAt || 'top', after, kw: 'סרגל כלים כפתורים הצמדה' }),
    { kind: 'action', t: 'הכפתורים שבגישה המהירה', d: 'מחזיר לפס את הכפתורים הרגילים.', btn: 'חזרה לרגיל', run: () => { delete S.wrQuick; save(); wrLookAll(); toast('פס הגישה המהירה חזר לכפתורים הרגילים'); } },
  );
});
