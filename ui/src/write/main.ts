// The editor of what the user writes in the program — a notebook, a book — in a page of its own, shown by the
// reader in a tab (reader/src/78-mine-write.ts). One document, several texts (schema.ts), each in its pane
// (layout.ts), tied to one another (links.ts). The document is the engine's to keep (`mine_doc_*`): this page
// sends it a few seconds after every change, with no action of the user.
import { type PageConf, pageConf, pageDefaults } from './setter.ts';
import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { Fragment, Slice } from 'prosemirror-model';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { EditorState, NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { Command, Transaction } from 'prosemirror-state';
import { columnResizing, goToNextCell, isInTable, tableEditing } from 'prosemirror-tables';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { stylesCss } from './app.ts';
import type { App, StyleDef } from './app.ts';
import { barClick, barUpdate, tableRows } from './bar.ts';
import { addStream, anchorAtSel, attachNote, blockAttr, deleteNote, indentBy, insertBlock, insertDh, insertNote, jump, linkWords, markCmd, moveBlock, noteOfSel, pairOfSel, setBlockAttr, setMark, setStyle, shiftPar, splitOpen, streamAt, streamOfSel, styleOf, unlinkWords, wordsOf } from './commands.ts';
import { textsDialog, versionsDialog } from './dialogs.ts';
import { findPlugin, findStep } from './find.ts';
import { $, DOC_ID, HOST, call, errText, esc } from './host.ts';
import { Layout, viewDefaults } from './layout.ts';
import type { ViewConf } from './layout.ts';
import { analysisOf, linksPlugin } from './links.ts';
import { glyphsReady, openCss, openKey, openPlugin, openStyles } from './opening.ts';
import { makePanes } from './panes.ts';
import type { PaneDef } from './panes.ts';
import { emptyDoc, schema, streams } from './schema.ts';
import { makeShell, shellHtml } from './shell.ts';
import type { Shell } from './shell.ts';
import { closePop, menu } from './ui.ts';
import type { MenuRow } from './ui.ts';
import { nodeViews, redrawAuto } from './views.ts';
import './write.css';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/* ---------- the words picked first, while words are tied to the text beside ---------- */
interface Range {
  from: number;
  to: number;
}
const pickKey = new PluginKey<Range | null>('pick');
const pickPlugin = new Plugin<Range | null>({
  key: pickKey,
  state: {
    init: () => null,
    apply(tr, old) {
      const m = tr.getMeta(pickKey) as Range | null | undefined;
      if (m !== undefined) return m;
      return old ? { from: tr.mapping.map(old.from), to: tr.mapping.map(old.to) } : null;
    },
  },
  props: {
    decorations(state) {
      const p = pickKey.getState(state);
      return p && p.to > p.from ? DecorationSet.create(state.doc, [Decoration.inline(p.from, p.to, { class: 'wpick' })]) : null;
    },
  },
});

/** a selection never runs from one text of the document into another */
const oneStream = new Plugin({
  props: {
    createSelectionBetween(view, $anchor, $head) {
      const a = streamAt(view.state.doc, $anchor.pos);
      const h = streamAt(view.state.doc, $head.pos);
      if (!a || !h || a.id === h.id) return null;
      const edge = $head.pos > $anchor.pos ? a.pos + a.node.nodeSize - 1 : a.pos + 1;
      const near = TextSelection.near(view.state.doc.resolve(edge), $head.pos > $anchor.pos ? -1 : 1);
      return TextSelection.create(view.state.doc, $anchor.pos, near.head);
    },
  },
});

/** a word as it is compared: its letters and digits only, the final letters as the ordinary ones */
const bare = (w: string): string => w.replace(/[^\p{L}\p{N}]/gu, '').replace(/[\u0591-\u05C7]/g, '').replace(/[ךםןףץ]/g, (c) => 'כמנפצ'.charAt('ךםןףץ'.indexOf(c)));
/** two words that are one word: the same letters, the same but for a letter at its head (ו ה ב כ ל מ ש), or but for one letter inside */
function alike(a: string, b: string): boolean {
  const x = bare(a);
  const y = bare(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (l.length - s.length > 1 || s.length < 2) return false;
  if (l.length === s.length + 1 && 'והבכלמש'.includes(l.charAt(0)) && l.slice(1) === s) return true;
  if (s.length < 3) return false;
  // one letter more, less or other
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return l.length === s.length ? s.slice(i + 1) === l.slice(i + 1) : s.slice(i) === l.slice(i + 1);
}

/** what a paste brings is not tied to what is here: a tie whose other end is in this document already is taken off */
function untie(slice: Slice, view: EditorView): Slice {
  const an = analysisOf(view.state);
  const groups = new Set<string>();
  view.state.doc.descendants((node) => {
    if (node.isText) for (const m of node.marks) if (m.type.name === 'wl') groups.add(str(m.attrs['g']));
    return true;
  });
  const drop = (m: Mark): boolean => (m.type.name === 'dh' && an.anchors.has(str(m.attrs['aid']))) || (m.type.name === 'wl' && groups.has(str(m.attrs['g'])));
  const clean = (frag: Fragment): Fragment => {
    const out: PMNode[] = [];
    frag.forEach((n) => out.push(n.isText ? n.mark(n.marks.filter((m) => !drop(m))) : n.copy(clean(n.content))));
    return Fragment.fromArray(out);
  };
  return new Slice(clean(slice.content), slice.openStart, slice.openEnd);
}

/** the reader's theme on this page */
function theme(): WriteLook {
  const l = HOST.look();
  for (const [k, v] of Object.entries(l.vars)) document.documentElement.style.setProperty(k, v);
  return l;
}

/** do the chosen words touch the text of a limited book that is written on? */
function ofLimited(view: EditorView): boolean {
  const { from, to } = view.state.selection;
  return from < to && streams(view.state.doc).some((s) => !!s.node.attrs['src'] && from < s.pos + s.node.nodeSize && to > s.pos);
}
/** Words copied out of such a text: asked of the program first, which counts them and tells the user when they are too many. */
function takeOut(view: EditorView, ev: Event): boolean {
  if (!ofLimited(view)) return false;
  ev.preventDefault();
  const { dom, text } = view.serializeForClipboard(view.state.selection.content());
  const html = dom.innerHTML;
  void HOST.limit(DOC_ID, html)
    .then((ok) => (ok ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]) : undefined))
    .catch(() => HOST.toast('ההעתקה לא הצליחה'));
  return true;
}

async function boot(): Promise<void> {
  const got = await call('mine_doc_get', { id: DOC_ID });
  const info: Engine.MineDocInfo = { id: got.id, kind: got.kind, title: got.title, author: got.author, base: got.base, t: got.t, mt: got.mt, words: got.words, head: got.head, rev: got.rev };
  let doc: PMNode = emptyDoc();
  let styles: Record<string, StyleDef> = {};
  let conf: ViewConf = viewDefaults();
  let page: PageConf = pageDefaults();
  /** the kept text did not read (a form of a newer version, a damaged body): the document opens locked, and nothing is
   *  ever saved over what the engine keeps */
  let broken = false;
  try {
    const j: unknown = JSON.parse(got.body || '{}');
    if (isObj(j) && isObj(j['doc'])) {
      // (a text with nothing in it, as a document written on a book was once made: the paragraph it lacks)
      const texts = j['doc']['content'];
      for (const t of Array.isArray(texts) ? texts : []) if (isObj(t) && !(Array.isArray(t['content']) && t['content'].length)) t['content'] = [{ type: 'paragraph' }];
      doc = schema.nodeFromJSON(j['doc']);
      doc.check();
      if (isObj(j['styles'])) styles = j['styles'] as Record<string, StyleDef>;
      if (isObj(j['view'])) conf = { ...conf, ...(j['view'] as Partial<ViewConf>) };
      page = pageConf(j['page']);
    }
  } catch (e) {
    console.warn('the document did not read', e);
    HOST.toast('החיבור לא נקרא, ולכן אי אפשר לשנות אותו ושום דבר לא יישמר עליו: ' + errText(e));
    doc = emptyDoc();
    broken = true;
  }

  /** the time worked on the document, ms: counted while it is written in, kept with it */
  let worked = 0;
  let lastAct = 0;
  try {
    const j: unknown = JSON.parse(got.body || '{}');
    if (isObj(j) && typeof j['work'] === 'number' && j['work'] > 0) worked = j['work'];
  } catch {
    worked = 0;
  }
  document.body.innerHTML = shellHtml();
  let shell: Shell | null = null;
  /** the format painter is on: the next words selected with the mouse get the look that was copied */
  let armed = false;
  let panes: PaneDef[] = [];
  const stage = $('#wstage');
  const scroll = $('#wscroll');
  const styleEl = document.createElement('style');
  document.head.appendChild(styleEl);

  let dirty = false;
  let saving: Promise<void> | null = null;
  let timer = 0;
  /** when the first change that is not saved yet was made */
  let since = 0;
  let statText = '';
  const stat = (t: string): void => {
    statText = t;
    shell?.stat(t);
  };
  const body = (): string => JSON.stringify({ v: 1, doc: app.view.state.doc.toJSON(), styles: app.styles, view: app.conf, page: app.page, work: Math.round(worked) });
  // Every save says which text this window began from (`rev`). When the engine holds another one — the document is
  // open in another window too, which saved meanwhile — it keeps that text among the versions before this save goes
  // over it, and the user is told, once.
  let told = false;
  const saved = (put: Engine.MineDocPut): void => {
    info.rev = put.rev;
    if (!put.over || told) return;
    told = true;
    HOST.toast('החיבור נשמר גם מחלון אחר. הטקסט שנשמר שם נמצא ב"גרסאות קודמות".');
  };
  const flush = async (): Promise<void> => {
    clearTimeout(timer);
    if (saving) await saving;
    if (!dirty || broken) return;
    dirty = false;
    since = 0;
    saving = call('mine_doc_put', { id: DOC_ID, body: body(), rev: info.rev })
      .then(
        (put) => {
          saved(put);
          const text = app.view.state.doc.textBetween(0, app.view.state.doc.content.size, ' ', ' ');
          info.words = text.split(/\s+/).filter(Boolean).length;
          stat(dirty ? '' : 'נשמר');
          HOST.changed(DOC_ID, info.title);
        },
        (e: unknown) => {
          dirty = true;
          stat('השמירה נכשלה');
          console.warn('save', e);
          timer = window.setTimeout(() => void flush(), 15000);
        },
      )
      .finally(() => {
        saving = null;
      });
    await saving;
  };
  /** Ctrl+S: saved at once, and the book's own file with it */
  const saveNow = (): void => {
    dirty = true;
    void flush().then(() => HOST.file.sync(DOC_ID));
  };
  // The text is saved a few seconds after the last change (the setting). But typing that never rests would then never
  // be saved: so no change waits longer than four times that, and never more than half a minute.
  const touch = (): void => {
    const every = Math.max(1, app.look.saveEvery) * 1000;
    const longest = Math.max(every, Math.min(every * 4, 30000));
    const now = Date.now();
    if (!dirty || !since) since = now;
    dirty = true;
    stat('');
    clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), Math.max(0, Math.min(every, since + longest - now)));
  };

  const dispatch = (tr: Transaction): void => {
    const view = app.view;
    if (broken && tr.docChanged) {
      stat('החיבור לא נקרא');
      return;
    }
    const state = view.state.apply(tr);
    view.updateState(state);
    if (tr.docChanged) {
      // the time between two changes is time of work, unless the writing rested for more than two minutes
      const now = Date.now();
      if (lastAct && !tr.getMeta('load')) worked += Math.min(now - lastAct, 120000);
      lastAct = now;
      touch();
      app.layout.docChanged();
      app.layout.update();
      redrawAuto();
    }
    const note = noteOfSel(state);
    const aid = note ? note.aid : anchorAtSel(state);
    let group: string | null = null;
    const $f = state.selection.$from;
    for (const m of [...($f.nodeAfter?.marks ?? []), ...($f.nodeBefore?.marks ?? [])]) if (m.type.name === 'wl') group = str(m.attrs['g']);
    app.layout.mark(aid, group);
    if (aid && !note && tr.selectionSet) {
      const a = analysisOf(state).anchors.get(aid);
      if (a) app.layout.showNote(a.sid, aid);
    }
    app.redraw();
  };

  /* the keys */
  const li = schema.nodes['list_item'];
  if (!li) throw new Error('schema');
  const wcmd = (name: string): Command => () => {
    cmd(name, document.body);
    return true;
  };
  const selectStream: Command = (state, d) => {
    const s = streamOfSel(state);
    if (!s) return false;
    const a = TextSelection.findFrom(state.doc.resolve(s.pos + 1), 1);
    const b = TextSelection.findFrom(state.doc.resolve(s.pos + s.node.nodeSize - 1), -1);
    if (a && b && d) d(state.tr.setSelection(TextSelection.create(state.doc, a.from, b.to)));
    return true;
  };
  const leaveNote: Command = (state) => {
    const n = noteOfSel(state);
    if (!n) return false;
    return jump(app.view, n.aid, 'anchor');
  };
  const hardBreak: Command = (state, d) => {
    const br = schema.nodes['hard_break'];
    if (!br || !state.selection.$from.parent.isTextblock) return false;
    if (d) d(state.tr.replaceSelectionWith(br.create()).scrollIntoView());
    return true;
  };
  const pageBreak: Command = (state, d) => {
    const pb = schema.nodes['page_break'];
    return pb ? insertBlock(pb.create())(state, d) : false;
  };
  const keys: Record<string, Command> = {
    'Mod-z': undo,
    'Mod-y': redo,
    'Shift-Mod-z': redo,
    'Mod-b': markCmd('strong'),
    'Mod-i': markCmd('em'),
    'Mod-u': markCmd('underline'),
    Enter: chainCommands(splitListItem(li), splitOpen),
    'Shift-Enter': hardBreak,
    'Mod-Enter': pageBreak,
    Tab: chainCommands(goToNextCell(1), sinkListItem(li), indentBy(1)),
    'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(li), indentBy(-1)),
    'Mod-a': selectStream,
    'Alt-Shift-ArrowUp': moveBlock(-1),
    'Alt-Shift-ArrowDown': moveBlock(1),
    'Mod-Alt-0': setStyle('normal'),
    'Mod-Alt-1': setStyle('h1'),
    'Mod-Alt-2': setStyle('h2'),
    'Mod-Alt-3': setStyle('h3'),
    'Mod-Alt-4': setStyle('h4'),
    Escape: leaveNote,
    'Mod-Alt-f': wcmd('note'),
    'Mod-Alt-d': wcmd('dh'),
    'Mod-f': wcmd('find!'),
    'Mod-h': wcmd('find!'),
    'Mod-p': wcmd('pages'),
    'Mod-e': wcmd('al-center'),
    'Mod-j': wcmd('al-justify'),
    'Mod-r': wcmd('al-right'),
    'Mod-l': wcmd('al-left'),
    'Shift-Mod-c': wcmd('paint-copy'),
    'Shift-Mod-v': wcmd('paint-put'),
    F12: wcmd('word'),
    'Mod-k': wcmd('link'),
    'Mod-s': () => {
      saveNow();
      return true;
    },
    F3: () => {
      findStep(app.view, 1);
      return true;
    },
    'Shift-F3': () => {
      findStep(app.view, -1);
      return true;
    },
  };

  openStyles(styles);
  const state = EditorState.create({
    doc,
    plugins: [linksPlugin(), openPlugin, findPlugin(), pickPlugin, oneStream, history(), keymap(keys), keymap(baseKeymap), dropCursor({ color: 'var(--wbrand)', width: 2 }), gapCursor(), columnResizing(), tableEditing()],
  });
  const view = new EditorView(scroll, {
    state,
    dispatchTransaction: dispatch,
    nodeViews,
    attributes: { spellcheck: 'false', lang: 'he', dir: 'rtl' },
    transformPasted: (slice, v) => untie(slice, v),
    handleDoubleClickOn(v, _pos, node) {
      if (node.type.name === 'fnref') return jump(v, str(node.attrs['aid']), 'note');
      if (node.type.name === 'divider') {
        cmd('divider', document.body);
        return true;
      }
      return false;
    },
    handleClick(v, pos, ev) {
      const t = ev.target instanceof Element ? ev.target : null;
      // the source written under words brought from a book opens the book there
      const quote = t?.matches('blockquote.wquote') ? t : null;
      const cite = ev.ctrlKey ? t?.closest<HTMLElement>('a.wcite') : null;
      const from = quote instanceof HTMLElement ? quote : cite;
      if (from?.dataset['path']) {
        HOST.openPlace(from.dataset['path'], Number(from.dataset['i'] ?? -1), from.dataset['k'] ?? '');
        return true;
      }
      const link = ev.ctrlKey ? t?.closest<HTMLAnchorElement>('a.wlink') : null;
      if (link) {
        void call('open_url', { url: link.href });
        return true;
      }
      if (ev.ctrlKey) {
        const $p = v.state.doc.resolve(pos);
        for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === 'note') return jump(v, str($p.node(d).attrs['aid']), 'anchor');
      }
      return false;
    },
    // the words of a limited book are counted before they are on the clipboard, and are not dragged away
    handleDOMEvents: {
      copy: takeOut,
      cut: takeOut,
      dragstart: (v, ev) => {
        if (!ofLimited(v)) return false;
        ev.preventDefault();
        return true;
      },
    },
    handlePaste(_v, ev) {
      const files = [...(ev.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return false;
      void addPictures(files);
      return true;
    },
    handleDrop(_v, ev) {
      const files = [...(ev.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return false;
      ev.preventDefault();
      void addPictures(files);
      return true;
    },
  });

  const app: App = {
    view,
    layout: new Layout(view, stage, scroll, conf, () => touch()),
    info,
    styles,
    conf,
    page,
    look: HOST.look(),
    fonts: HOST.ownFonts,
    fontsIn: false,
    linking: false,
    touch,
    flush,
    restyle: () => {
      const draw = (): void => {
        styleEl.textContent = openCss('.ProseMirror', app.look.font) + stylesCss(app.styles, '.ProseMirror');
        view.dispatch(view.state.tr.setMeta(openKey, true));
      };
      openStyles(app.styles);
      draw();
      app.layout.base = app.styles['normal']?.size ?? 0;
      app.layout.update(true);
      // the letters of a font that was still on its way are measured when it is here
      void glyphsReady([app.look.font, ...Object.values(app.styles).map((s) => s.font ?? '')]).then((any) => {
        if (any) draw();
      });
    },
    redraw: () => {
      barUpdate(app);
      document.querySelectorAll('[data-c="paint"]').forEach((b) => b.classList.toggle('on', armed));
      shell?.update();
    },
    pane: (id, style) => shell?.open(id, style, true),
  };
  const sh = (shell = makeShell(app, () => panes));
  panes = makePanes(app, {
    cmd: (name, from) => cmd(name, from),
    close: () => sh.close(),
    pinned: (id) => sh.pinned(id),
    worked: () => worked,
    work: $('#wwork'),
    async bare() {
      await flush();
      const j: unknown = JSON.parse(await call('mine_doc_bare', { id: DOC_ID }));
      if (!isObj(j) || !isObj(j['doc'])) throw new Error('החיבור לא נקרא');
      return EditorState.create({ doc: schema.nodeFromJSON(j['doc']), plugins: [linksPlugin()] });
    },
  });
  look();
  sh.stat(statText);
  app.layout.base = styles['normal']?.size ?? 0;
  app.layout.update(true);
  app.redraw();
  void HOST.fonts().then((f) => {
    app.fonts = f;
    app.fontsIn = true;
    app.redraw();
  });

  function look(): void {
    const l = (app.look = theme());
    const root = document.documentElement;
    root.style.setProperty('--wfont', l.font ? `"${l.font.replace(/["\\;]/g, '')}"` : 'inherit');
    root.style.setProperty('--wsize', (l.size || 18) + 'px');
    root.style.setProperty('--wnfont', l.nfont ? `"${l.nfont.replace(/["\\;]/g, '')}"` : 'var(--wfont)');
    root.style.setProperty('--wnsize', (l.nsize || 88) + '%');
    root.style.setProperty('--wwidth', l.width ? l.width + 'cm' : 'none');
    view.dom.spellcheck = l.spell;
    app.restyle();
    shell?.strip();
  }

  /* pictures */
  async function addPictures(files: File[]): Promise<void> {
    for (const f of files) {
      try {
        const buf = new Uint8Array(await f.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        const name = await call('mine_doc_file_put', { doc: DOC_ID, name: f.name || 'תמונה.png', mime: f.type, b64: btoa(bin) });
        const img = schema.nodes['image'];
        if (img) insertBlock(img.create({ src: name }))(view.state, view.dispatch);
      } catch (e) {
        HOST.toast('התמונה לא נוספה: ' + errText(e));
      }
    }
  }

  /* notes */
  let lastNotes = '';
  let lastDh = '';
  function noteInto(kind: 'notes' | 'dh', at: HTMLElement | { x: number; y: number }): void {
    // a note on a note: with the cursor in a note, the new note goes to a text of notes after that note's own, and
    // when there is none such a text is made
    const all = streams(view.state.doc);
    const on = kind === 'notes' ? noteOfSel(view.state) : null;
    const from = on ? all.findIndex((s) => s.id === on.sid && s.kind === 'notes') : -1;
    if (on && from >= 0) {
      const next = all.filter((s, n) => s.kind === 'notes' && n > from);
      const first = next[0];
      const sid = first ? first.id : addStream(view, { kind: 'notes', name: 'הערות על ' + (str(all[from]?.node.attrs['name']) || 'ההערות'), mark: str(all[from]?.node.attrs['mark']) === 'let' ? 'num' : 'let' });
      if (!insertNote(view, sid)) HOST.toast('ההערה לא נוספה');
      if (!first) app.layout.update(true);
      view.focus();
      return;
    }
    const ss = all.filter((s) => s.kind === kind);
    const put = (sid: string): void => {
      const ok = kind === 'notes' ? insertNote(view, sid) : insertDh(view, sid);
      if (!ok) HOST.toast(kind === 'notes' ? 'הציבו את הסמן בטקסט הראשי, במקום שההערה שייכת אליו' : 'סמנו בטקסט הראשי את המילים שהפירוש עומד עליהן');
      else if (kind === 'notes') lastNotes = sid;
      else lastDh = sid;
      view.focus();
    };
    if (!ss.length) {
      put(addStream(view, kind === 'notes' ? { kind, name: 'הערות' } : { kind, name: 'פירוש' }));
      app.layout.update(true);
      return;
    }
    const last = ss.find((s) => s.id === (kind === 'notes' ? lastNotes : lastDh));
    const only = ss.length === 1 ? ss[0] : last;
    if (only && !(at instanceof HTMLElement && ss.length > 1 && !last)) return put(only.id);
    menu(
      at,
      ss.map((s) => ({ t: str(s.node.attrs['name']), ic: kind === 'notes' ? 'wnote' : 'wdh', run: () => put(s.id) })),
    );
  }

  /* tying words */
  function snap(r: Range): Range | null {
    const $f = view.state.doc.resolve(r.from);
    if (!$f.parent.isTextblock) return null;
    const words = wordsOf($f.parent, $f.before()).filter((w) => (r.from === r.to ? w.from <= r.from && w.to >= r.from : w.to > r.from && w.from < r.to));
    const first = words[0];
    const last = words[words.length - 1];
    return first && last ? { from: first.from, to: last.to } : null;
  }
  function linkPicked(ev: MouseEvent): void {
    const sel = view.state.selection;
    const s = streamOfSel(view.state);
    const r = snap({ from: sel.from, to: sel.to });
    if (!s || !r) return;
    if (ev.altKey) return unlinkWords(view, r);
    const picked = pickKey.getState(view.state);
    if (s.kind === 'main') view.dispatch(view.state.tr.setMeta(pickKey, r));
    else if (s.kind === 'par') {
      if (!picked) return HOST.toast('סמנו קודם את המילים בטקסט הראשי');
      linkWords(view, picked, r);
      view.dispatch(view.state.tr.setMeta(pickKey, null).setSelection(TextSelection.create(view.state.doc, r.to)));
    }
  }
  view.dom.addEventListener('mouseup', (ev) => {
    if (app.linking) setTimeout(() => linkPicked(ev), 0);
  });
  function linking(on: boolean): void {
    app.linking = on;
    $('#wlinkbar').hidden = !on;
    view.dom.classList.toggle('wlinking', on);
    if (!on) view.dispatch(view.state.tr.setMeta(pickKey, null));
    app.redraw();
    app.layout.update(true);
  }
  /** Ties by themselves the words the engine finds alike, in every pair of paragraphs that has no tie yet. */
  async function linkAuto(): Promise<void> {
    const ss = streams(view.state.doc);
    const main = ss[0];
    const here = streamOfSel(view.state);
    const par = here?.kind === 'par' ? here : ss.find((s) => s.kind === 'par');
    if (!main || !par) return;
    const byId = new Map<string, { node: PMNode; pos: number }>();
    main.node.forEach((n, off) => {
      if (n.isTextblock && n.attrs['id']) byId.set(str(n.attrs['id']), { node: n, pos: main.pos + 1 + off });
    });
    const pairs: { a: ReturnType<typeof wordsOf>; b: ReturnType<typeof wordsOf> }[] = [];
    const tied = (n: PMNode): boolean => {
      let any = false;
      n.descendants((c) => {
        if (c.marks.some((m) => m.type.name === 'wl')) any = true;
        return !any;
      });
      return any;
    };
    par.node.forEach((n, off) => {
      const m = byId.get(str(n.attrs['of']));
      if (!m || !n.isTextblock || !n.content.size || !m.node.content.size || tied(n)) return;
      pairs.push({ a: wordsOf(m.node, m.pos), b: wordsOf(n, par.pos + 1 + off) });
    });
    if (!pairs.length) return HOST.toast('אין פסקאות שעוד לא קושרו');
    const ans: unknown = await call('align_rows', { sets: pairs.map((p) => [p.a.map((w) => w.w).join(' '), p.b.map((w) => w.w).join(' ')]) });
    if (!Array.isArray(ans)) return;
    const tr = view.state.tr.setMeta('anchor', true);
    const wl = schema.marks['wl'];
    let made = 0;
    ans.forEach((set: unknown, n) => {
      const p = pairs[n];
      if (!p || !isObj(set) || !Array.isArray(set['cols']) || !Array.isArray(set['extra']) || set['baseIdx'] !== 0 || !wl) return;
      const cols: unknown[] = set['cols'];
      const extra: unknown[] = set['extra'];
      if (cols.length !== p.a.length) return;
      // each word of the main text: the word that stands against it (-1 = none), whether the two are alike, and
      // whether words with no partner follow it on the other side
      const at: { b: number; same: boolean; gap: boolean }[] = [];
      let j = 0;
      cols.forEach((col, i) => {
        const other = Array.isArray(col) ? str(col[1]) : '';
        const ex = extra[i];
        const more = Array.isArray(ex) && Array.isArray(ex[1]) ? ex[1].length : 0;
        at.push({ b: other ? j : -1, same: !!other && alike(str(p.a[i]?.w), other), gap: more > 0 });
        if (other) j++;
        j += more;
      });
      if (j !== p.b.length) return;
      // words that are alike are tied; other words only where nothing is lacking between them and the nearest
      // alike words (or the paragraph's ends): there they stand one against one
      const sure = (i: number, step: 1 | -1): boolean => {
        for (let k = i; ; k += step) {
          const from = at[k];
          const to = at[k + step];
          // words with no partner stand between this word and the next one on that side
          if (step === 1 ? from?.gap : to?.gap) return false;
          if (!to) return true;
          if (to.b < 0) return false;
          if (to.same) return true;
        }
      };
      at.forEach((x, i) => {
        const a = p.a[i];
        const b = x.b >= 0 ? p.b[x.b] : undefined;
        if (!a || !b || !(x.same || (sure(i, 1) && sure(i, -1)))) return;
        const g = 'w' + n.toString(36) + '-' + i.toString(36) + '-' + Date.now().toString(36).slice(-5);
        tr.addMark(a.from, a.to, wl.create({ g }));
        tr.addMark(b.from, b.to, wl.create({ g }));
        made++;
      });
    });
    if (made) view.dispatch(tr);
    HOST.toast(made ? `קושרו ${made} מילים. מה שלא נמצא לו בן זוג מקשרים ביד.` : 'לא נמצאו מילים דומות לקשר');
  }

  /* the format painter: the look of one place given to another (Ctrl+Shift+C, then Ctrl+Shift+V or a selection) */
  const LOOKS = ['strong', 'em', 'underline', 'strike', 'sup', 'sub', 'font', 'size', 'color', 'bg'];
  let paint: { marks: Mark[]; style: string; align: unknown } | null = null;
  function paintCopy(): void {
    const st = view.state;
    const sel = st.selection;
    const marks = sel.empty ? (st.storedMarks ?? sel.$from.marks()) : st.doc.resolve(Math.min(sel.from + 1, sel.to)).marks();
    paint = { marks: marks.filter((m) => LOOKS.includes(m.type.name)), style: styleOf(st) || 'normal', align: blockAttr(st, 'align') };
  }
  function paintPut(): void {
    armed = false;
    const p = paint;
    if (!p) return HOST.toast('קודם מעתיקים עיצוב: הציבו את הסמן במקום שהעיצוב שלו רצוי, ולחצו Ctrl+Shift+C');
    const st = view.state;
    const sel = st.selection;
    if (sel.empty) {
      // with no words selected the paragraph gets the paragraph's look
      setStyle(p.style)(view.state, view.dispatch);
      setBlockAttr('align', p.align ?? '')(view.state, view.dispatch);
    } else {
      const tr = st.tr;
      for (const n of LOOKS) {
        const t = schema.marks[n];
        if (t) tr.removeMark(sel.from, sel.to, t);
      }
      for (const m of p.marks) tr.addMark(sel.from, sel.to, m);
      view.dispatch(tr);
    }
    app.redraw();
    view.focus();
  }
  view.dom.addEventListener('mouseup', () => {
    if (armed) setTimeout(() => (view.state.selection.empty ? null : paintPut()), 0);
  });

  /* a side heading, a bookmark: both stand at a place of the main text */
  function inMain(): boolean {
    const s = streamOfSel(view.state);
    if (s?.kind === 'main' && !s.node.attrs['lock'] && view.state.selection.$from.parent.isTextblock) return true;
    HOST.toast('הציבו את הסמן בטקסט הראשי');
    return false;
  }
  function sideHeading(): void {
    const t = schema.nodes['sideh'];
    if (!t || !inMain()) return;
    const pos = view.state.selection.from;
    view.dispatch(view.state.tr.insert(pos, t.create({ text: '' })));
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.querySelector('textarea')?.focus();
  }
  function bookmark(): void {
    const t = schema.nodes['bmark'];
    if (!t || !inMain()) return;
    const sel = view.state.selection;
    const words = sel.empty ? sel.$from.parent.textContent : view.state.doc.textBetween(sel.from, sel.to, ' ');
    void HOST.prompt('שם הסימניה', words.trim().split(/\s+/).slice(0, 5).join(' ') || 'סימניה', { title: 'סימניה', ok: 'הוספה' }).then((name) => {
      if (name === null) return;
      view.dispatch(view.state.tr.insert(sel.from, t.create({ name: name.trim() || 'סימניה' })));
      HOST.toast('הסימניה נוספה. היא ברשימה שבחלונית הניווט.');
      view.focus();
    });
  }

  $('#wlDone').onclick = () => linking(false);
  $('#wlAuto').onclick = () => void linkAuto().catch((e: unknown) => HOST.toast(errText(e)));

  /* what a button, a key or a menu row asks for */
  function cmd(name: string, from: HTMLElement | { x: number; y: number }): void {
    // where a list opens: at the button pressed, else at a button of that action on the page, else at the cursor
    let at: HTMLElement | { x: number; y: number } = from;
    if (from instanceof HTMLElement && from.dataset['c'] !== name) {
      const b = [...document.querySelectorAll<HTMLElement>(`[data-c="${name}"]`)].find((e) => e.offsetParent);
      const c = view.coordsAtPos(view.state.selection.head);
      at = b ?? { x: c.left, y: c.bottom };
    }
    if (name.startsWith('pane-')) return sh.open(name.slice(5));
    switch (name) {
      case 'note':
        return noteInto('notes', at);
      case 'dh':
        return noteInto('dh', at);
      case 'texts':
        return textsDialog(app);
      case 'details':
        return sh.open('info', undefined, true);
      case 'styles':
        return sh.open('styles', undefined, true);
      case 'find':
        return sh.open('find');
      case 'find!':
        // the key: the pane opens, and when it is open the box takes the words again
        if (sh.current() === 'find') sh.close();
        return sh.open('find');
      case 'wlink':
        return linking(!app.linking);
      case 'versions':
        return versionsDialog(app, restore);
      case 'pages':
        return sh.open('pages');
      case 'file':
        void flush().then(() => HOST.file.save(DOC_ID, info.title));
        return;
      case 'word':
        void flush().then(() => HOST.word(DOC_ID, info.title));
        return;
      case 'publish':
        void flush().then(() => HOST.publish(DOC_ID));
        return;
      case 'pack':
        void flush().then(() => HOST.pack(DOC_ID, info.title));
        return;
      case 'sideh':
        return sideHeading();
      case 'bmark':
        return bookmark();
      case 'paint':
        if (armed) armed = false;
        else {
          paintCopy();
          armed = true;
          HOST.toast('העיצוב הועתק. סמנו עכשיו את המילים שיקבלו אותו.');
        }
        return app.redraw();
      case 'paint-copy':
        paintCopy();
        return HOST.toast('העיצוב הועתק. Ctrl+Shift+V נותן אותו למילים המסומנות.');
      case 'paint-put':
        return paintPut();
      case 'image':
        void HOST.pickFile('בחירת תמונה', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']).then(async (path) => {
          if (!path) return;
          try {
            const kept = await call('mine_doc_file_put', { doc: DOC_ID, name: path, path });
            const img = schema.nodes['image'];
            if (img) insertBlock(img.create({ src: kept }))(view.state, view.dispatch);
            view.focus();
          } catch (e) {
            HOST.toast('התמונה לא נוספה: ' + errText(e));
          }
        });
        return;
      case 'link': {
        const sel = view.state.selection;
        const cur = schema.marks['link']?.isInSet(sel.$from.marks());
        void HOST.prompt('כתובת הקישור (ריק = הסרת הקישור)', cur ? str(cur.attrs['href']) : 'https://', { title: 'קישור לאתר' }).then((href) => {
          if (href === null) return;
          const url = href.trim();
          if (url && !/^https?:\/\/\S+$/i.test(url)) return HOST.toast('כתובת של אתר מתחילה ב־https://');
          if (sel.empty && url) {
            const link = schema.marks['link'];
            if (link) view.dispatch(view.state.tr.replaceSelectionWith(schema.text(url, [link.create({ href: url })]), false));
          } else setMark('link', url ? { href: url } : null)(view.state, view.dispatch);
          view.focus();
        });
        return;
      }
      case 'divider': {
        const sel = view.state.selection;
        const old = sel instanceof NodeSelection && sel.node.type.name === 'divider' ? sel : null;
        void HOST.prompt('שם החוצץ (הנושא שמתחיל כאן)', old ? str(old.node.attrs['label']) : '', { title: 'חוצץ' }).then((label) => {
          if (label === null) return;
          const d = schema.nodes['divider'];
          if (!d) return;
          if (old) view.dispatch(view.state.tr.setNodeMarkup(old.from, null, { label: label.trim() }));
          else insertBlock(d.create({ label: label.trim() }))(view.state, view.dispatch);
          view.focus();
        });
        return;
      }
      case 'quotehelp':
        void HOST.confirm('מביאים מקור מהספרייה מתוך הספר עצמו: פותחים את הספר, מסמנים את המילים, לוחצים לחיצה ימנית ובוחרים "הוספה למחברת או לחיבור". המילים נכנסות לכאן עם ציון המקור, ולחיצה על המקור פותחת את הספר במקומו.', { ok: 'הבנתי', cancel: 'סגירה', title: 'מקור מהספרייה' });
        return;
      default:
        barClick(app, name, at);
    }
  }
  // a button never takes the cursor out of the text
  document.addEventListener('mousedown', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (t && !t.closest('.ProseMirror') && t.closest('#wrail,.wq,#wpane') && t.closest('button') && !t.closest('[draggable="true"]')) ev.preventDefault();
  });
  document.addEventListener('click', (ev) => {
    const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('button[data-c]') : null;
    if (b && !b.closest('.ProseMirror') && b.closest('#wrail,.wq,#wpane')) cmd(str(b.dataset['c']), b);
  });
  // the keys of the page that work also while a pane has the keyboard
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || view.hasFocus()) return;
    const k = ev.code === 'KeyF' || ev.code === 'KeyH' ? 'find!' : ev.code === 'KeyP' ? 'pages' : ev.code === 'KeyS' ? 'save' : '';
    if (!k) return;
    ev.preventDefault();
    if (k === 'save') {
      saveNow();
    } else cmd(k, document.body);
  });
  view.dom.addEventListener('wcmd', (ev) => {
    if (ev instanceof CustomEvent && typeof ev.detail === 'string') cmd(ev.detail, document.body);
  });
  // a note that lost its place: its two buttons
  view.dom.addEventListener('mousedown', (ev) => {
    const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-orph]') : null;
    const aid = b?.closest<HTMLElement>('.worph')?.dataset['aid'];
    if (!b || !aid) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (b.dataset['orph'] === 'del') {
      const n = analysisOf(view.state).notes.get(aid);
      void (n && n.node.textContent.trim() ? HOST.confirm('למחוק את ההערה הזאת עם מה שכתוב בה?', { ok: 'מחיקה', danger: true }) : Promise.resolve(true)).then((yes) => yes && deleteNote(view, aid));
    } else {
      const r = attachNote(view, aid);
      if (r !== 'ok') HOST.toast(r === 'needwords' ? 'סמנו בטקסט הראשי את המילים שהפירוש עומד עליהן, ואז לחצו שוב' : 'הציבו את הסמן בטקסט הראשי במקום של ההערה, ואז לחצו שוב');
    }
  });

  function restore(text: string): void {
    try {
      const j: unknown = JSON.parse(text);
      const d = isObj(j) && isObj(j['doc']) ? j['doc'] : j;
      const node = schema.nodeFromJSON(d);
      node.check();
      if (broken) {
        // nothing of this window may be written: the text the engine keeps is kept as a version of its own, the version
        // chosen takes its place, and the page loads again and opens it unlocked
        void call('mine_doc_get', { id: DOC_ID })
          .then((d) => call('mine_doc_put', { id: DOC_ID, body: d.body, version: 'לפני השחזור' }))
          .then(() => call('mine_doc_put', { id: DOC_ID, body: isObj(j) && isObj(j['doc']) ? text : JSON.stringify({ v: 1, doc: d }) }))
          .then(() => location.reload())
          .catch((e: unknown) => HOST.toast('השחזור לא הצליח, והחיבור נשאר כפי שהיה: ' + errText(e)));
        return;
      }
      void flush()
        .then(() => call('mine_doc_put', { id: DOC_ID, body: body(), version: 'לפני השחזור', rev: info.rev }))
        .then((put) => {
          saved(put);
          view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, node.content).setMeta('load', true));
          if (isObj(j) && isObj(j['styles'])) {
            app.styles = j['styles'] as Record<string, StyleDef>;
            app.restyle();
          }
          app.layout.update(true);
          HOST.toast('החיבור הוחזר לגרסה שנבחרה');
        });
    } catch (e) {
      HOST.toast('הגרסה לא נקראה: ' + errText(e));
    }
  }

  /* the right click */
  view.dom.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const at = view.posAtCoords({ left: ev.clientX, top: ev.clientY });
    const sel0 = view.state.selection;
    if (at && (at.pos < sel0.from || at.pos > sel0.to)) {
      const inside = at.inside >= 0 ? view.state.doc.nodeAt(at.inside) : null;
      const tr = view.state.tr;
      if (inside && inside.isAtom && !inside.isText) tr.setSelection(NodeSelection.create(tr.doc, at.inside));
      else tr.setSelection(TextSelection.near(tr.doc.resolve(at.pos)));
      view.dispatch(tr);
    }
    const state = view.state;
    const sel = state.selection;
    const s = streamOfSel(state);
    const rows: (MenuRow | '-')[] = [];
    const p = { x: ev.clientX, y: ev.clientY };
    const note = noteOfSel(state);
    const anchor = s?.kind === 'main' ? anchorAtSel(state) : null;
    if (s?.kind === 'main') {
      const ss = streams(state.doc);
      const notes = ss.filter((x) => x.kind === 'notes');
      const dhs = ss.filter((x) => x.kind === 'dh');
      if (anchor) rows.push({ t: 'מעבר להערה', ic: 'next', run: () => jump(view, anchor, 'note') }, { t: 'מחיקת ההערה', ic: 'close', run: () => deleteNote(view, anchor) }, '-');
      if (notes.length > 1) for (const n of notes) rows.push({ t: `הערה ב"${str(n.node.attrs['name'])}"`, ic: 'wnote', run: () => (insertNote(view, n.id), view.focus()) });
      else rows.push({ t: 'הערה כאן', ic: 'wnote', key: 'Ctrl+Alt+F', run: () => noteInto('notes', p) });
      // a commentary stands on words: it is offered when words are selected
      if (!sel.empty) {
        if (dhs.length > 1) for (const n of dhs) rows.push({ t: `פירוש על המילים ב"${str(n.node.attrs['name'])}"`, ic: 'wdh', run: () => (insertDh(view, n.id), view.focus()) });
        else rows.push({ t: 'פירוש על המילים', ic: 'wdh', key: 'Ctrl+Alt+D', run: () => noteInto('dh', p) });
      }
      if (!s.node.attrs['lock']) rows.push({ t: 'כותרת צד כאן', ic: 'wsideh', run: () => sideHeading() }, { t: 'סימניה כאן', ic: 'wbmark', run: () => bookmark() });
    }
    if (note) rows.push({ t: 'מעבר למקום בטקסט', ic: 'prev', key: 'Esc', off: !analysisOf(state).anchors.has(note.aid), run: () => jump(view, note.aid, 'anchor') }, { t: 'מחיקת ההערה', ic: 'close', run: () => deleteNote(view, note.aid) });
    const pair = pairOfSel(state);
    if (pair !== null) {
      rows.push('-', { t: s?.kind === 'par' ? 'מעבר לפסקה שבטקסט הראשי' : 'מעבר לפסקה המקבילה', ic: 'wtexts', run: () => (view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(pair))).scrollIntoView()), view.focus()) });
      if (s?.kind === 'par') rows.push({ t: 'הזזה מול הפסקה הבאה (עם כל מה שאחריה)', ic: 'wdown', off: !shiftPar(1)(state), run: () => shiftPar(1)(view.state, view.dispatch) }, { t: 'הזזה מול הפסקה הקודמת', ic: 'wup', off: !shiftPar(-1)(state), run: () => shiftPar(-1)(view.state, view.dispatch) });
    }
    const t = ev.target instanceof Element ? ev.target : null;
    const quote = t?.closest<HTMLElement>('blockquote.wquote');
    if (quote?.dataset['path']) rows.push('-', { t: 'פתיחת המקור בספרייה', ic: 'book', run: () => HOST.openPlace(str(quote.dataset['path']), Number(quote.dataset['i'] ?? -1), str(quote.dataset['k'])) });
    if (sel instanceof NodeSelection && sel.node.type.name === 'image') {
      const set = (a: Record<string, unknown>): void => view.dispatch(view.state.tr.setNodeMarkup(sel.from, null, { ...sel.node.attrs, ...a }));
      rows.push('-', { t: 'תמונה בימין', run: () => set({ align: 'right' }) }, { t: 'תמונה במרכז', run: () => set({ align: '' }) }, { t: 'תמונה בשמאל', run: () => set({ align: 'left' }) }, { t: 'הגודל המקורי', run: () => set({ w: 0 }) });
    }
    rows.push(
      '-',
      { t: 'גזירה', ic: 'cut', key: 'Ctrl+X', off: sel.empty, run: () => document.execCommand('cut') },
      { t: 'העתקה', ic: 'copy', key: 'Ctrl+C', off: sel.empty, run: () => document.execCommand('copy') },
      {
        t: 'הדבקה',
        ic: 'paste',
        key: 'Ctrl+V',
        run: () =>
          void call('clip_read', {}).then((c) => {
            if (c.here && c.text) view.pasteText(c.text);
            else HOST.toast('להדבקה לחצו Ctrl+V');
          }),
      },
    );
    if (isInTable(state)) rows.push('-', ...tableRows(app));
    menu(p, rows);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flush();
  });
  window.addEventListener('pagehide', () => void flush());

  window.WRITE = {
    flush,
    title: () => info.title,
    file: () => document.querySelector('.wfilebox')?.dispatchEvent(new Event('wfile')),
    look,
    focus: () => view.focus(),
    pages: () => {
      if (sh.current() !== 'pages') sh.open('pages');
    },
    find: (q) => {
      sh.open('find', undefined, true);
      const box = document.querySelector<HTMLInputElement>('#wfQ');
      if (!box || !q) return;
      box.value = q;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    },
    quote(q, atEnd) {
      const p = schema.nodes['paragraph'];
      const quote = schema.nodes['quote'];
      if (!p || !quote) return;
      const lines = q.lines.map((l) => l.trim()).filter(Boolean);
      const node = quote.create({ path: q.path, label: q.label, i: q.i, k: q.k }, lines.length ? lines.map((l) => p.create(null, schema.text(l))) : [p.create()]);
      const main = view.state.doc.firstChild;
      const sel = view.state.selection;
      if (!main) return;
      const inMain = sel.from >= 1 && sel.to <= main.nodeSize - 1;
      if (atEnd || !inMain || main.attrs['lock']) {
        const tr = view.state.tr.insert(main.nodeSize - 1, [node, p.create()]);
        tr.setSelection(TextSelection.near(tr.doc.resolve(tr.doc.firstChild ? tr.doc.firstChild.nodeSize - 2 : 1), -1));
        view.dispatch(tr.scrollIntoView());
      } else insertBlock(node)(view.state, view.dispatch);
    },
  };
  closePop();
  view.focus();
  stat('נשמר');
  const q0 = new URLSearchParams(location.search).get('q');
  if (q0) window.WRITE.find(q0);
}

boot().catch((e: unknown) => {
  console.error(e);
  document.body.innerHTML = `<p class="wfail">החיבור לא נפתח: ${esc(errText(e))}</p>`;
});
