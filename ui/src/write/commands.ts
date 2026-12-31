// What the editor's buttons, keys and menus do to the document.
import { setBlockType, splitBlockAs, toggleMark } from 'prosemirror-commands';
import { Fragment } from 'prosemirror-model';
import type { Mark, MarkType, Node as PMNode, NodeType } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import type { Command, EditorState, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { analyse, analysisOf, mainSelOf } from './links.ts';
import { newId, schema, streams } from './schema.ts';
import type { StreamKind } from './schema.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
function nodeType(name: string): NodeType {
  const t = schema.nodes[name];
  if (!t) throw new Error('no node ' + name);
  return t;
}
function markType(name: string): MarkType {
  const t = schema.marks[name];
  if (!t) throw new Error('no mark ' + name);
  return t;
}

/** the stream a place of the document is in */
export function streamAt(doc: PMNode, pos: number): { node: PMNode; pos: number; id: string; kind: StreamKind } | null {
  for (const s of streams(doc)) if (pos > s.pos && pos < s.pos + s.node.nodeSize) return s;
  return null;
}
export const streamOfSel = (state: EditorState): ReturnType<typeof streamAt> => streamAt(state.doc, state.selection.from);

/* ---------- letters ---------- */
export const markCmd = (name: string): Command => toggleMark(markType(name));
export function markOn(state: EditorState, name: string): boolean {
  const t = markType(name);
  const { from, $from, to, empty } = state.selection;
  return empty ? !!t.isInSet(state.storedMarks || $from.marks()) : state.doc.rangeHasMark(from, to, t);
}
/** the value of a mark that has one (font, size, colour) at the cursor; '' when none, null when the selection has several */
export function markValue(state: EditorState, name: string, attr: string): string | null {
  const t = markType(name);
  const { from, $from, to, empty } = state.selection;
  if (empty) {
    const m = t.isInSet(state.storedMarks || $from.marks());
    return m ? String(m.attrs[attr] ?? '') : '';
  }
  let seen: string | null = null;
  let mixed = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return true;
    const m = t.isInSet(node.marks);
    const v = m ? String(m.attrs[attr] ?? '') : '';
    if (seen === null) seen = v;
    else if (seen !== v) mixed = true;
    return false;
  });
  return mixed ? null : (seen ?? '');
}
/** Sets a mark that has a value on the selection (or for what is typed next); an empty value takes it away. */
export function setMark(name: string, attrs: Record<string, unknown> | null): Command {
  return (state, dispatch) => {
    const t = markType(name);
    const { from, to, empty } = state.selection;
    if (!dispatch) return true;
    const tr = state.tr;
    if (empty) {
      if (attrs) tr.addStoredMark(t.create(attrs));
      else tr.removeStoredMark(t);
    } else {
      tr.removeMark(from, to, t);
      if (attrs) tr.addMark(from, to, t.create(attrs));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}
/** Takes every mark of letters off the selection (the ties to notes and to the text beside stay). */
export const clearMarks: Command = (state, dispatch) => {
  const { from, to, empty } = state.selection;
  if (empty) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const name of ['strong', 'em', 'underline', 'strike', 'sup', 'sub', 'small', 'font', 'size', 'color', 'bg']) tr.removeMark(from, to, markType(name));
    dispatch(tr);
  }
  return true;
};

/* ---------- paragraphs ---------- */
/** the top-level textblocks the selection touches */
function eachBlock(state: EditorState, f: (node: PMNode, pos: number) => void): void {
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      f(node, pos);
      return false;
    }
    return true;
  });
}
/** A style changed: the letters of its paragraphs follow it. Text that was pasted, or came from a Word file, often
 *  carries a font, a size or a colour on every letter, which hid the style's own; what most of a paragraph's letters
 *  carry is that paragraph's look and not a word set apart, so it is taken off, and a word that differs stays. */
export function peelMark(style: string, name: string): Command {
  return (state, dispatch) => {
    const type = markType(name);
    const tr = state.tr;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'stream' && node.attrs['lock']) return false;
      if (!node.isTextblock) return true;
      const id = node.type.name === 'heading' ? 'h' + Number(node.attrs['level']) : str(node.attrs['style']) || 'normal';
      if (id !== style) return false;
      let all = 0;
      const has = new Map<string, { mark: Mark; n: number }>();
      node.descendants((k) => {
        const len = k.isText ? (k.text ?? '').replace(/\s/g, '').length : 0;
        all += len;
        const mark = len ? type.isInSet(k.marks) : undefined;
        if (!mark) return;
        const key = JSON.stringify(mark.attrs);
        const had = has.get(key);
        if (had) had.n += len;
        else has.set(key, { mark, n: len });
      });
      for (const { mark, n } of has.values()) if (n * 2 > all) tr.removeMark(pos + 1, pos + 1 + node.content.size, mark);
      return false;
    });
    if (!tr.docChanged) return false;
    dispatch?.(tr);
    return true;
  };
}
export function setBlockAttr(attr: string, value: unknown): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const tr = state.tr;
    eachBlock(state, (node, pos) => {
      if (attr in node.attrs) tr.setNodeMarkup(pos, null, { ...node.attrs, [attr]: value });
    });
    dispatch(tr);
    return true;
  };
}
export function blockAttr(state: EditorState, attr: string): unknown {
  let v: unknown = undefined;
  eachBlock(state, (node) => {
    if (v === undefined) v = node.attrs[attr];
  });
  return v;
}
export const indentBy = (d: number): Command => (state, dispatch) => {
  // inside a list the list itself goes in and out
  const li = nodeType('list_item');
  if (d > 0 && sinkListItem(li)(state, dispatch)) return true;
  if (d < 0 && liftListItem(li)(state, dispatch)) return true;
  if (!dispatch) return true;
  const tr = state.tr;
  eachBlock(state, (node, pos) => {
    const now = Number(node.attrs['indent']) || 0;
    tr.setNodeMarkup(pos, null, { ...node.attrs, indent: Math.max(0, Math.min(8, now + d)) });
  });
  dispatch(tr);
  return true;
};
/** A paragraph of a style, or a heading of a level (`h1`…`h4`); the paragraph's own ties (its id, its pair) stay. */
export function setStyle(style: string): Command {
  return (state, dispatch) => {
    const h = /^h([1-4])$/.exec(style);
    if (!dispatch) return true;
    const tr = state.tr;
    eachBlock(state, (node, pos) => {
      // what a paragraph had of its own over its old style (`fmt`) is not kept: it now looks as its new style does
      const keep = { align: node.attrs['align'], indent: node.attrs['indent'], id: node.attrs['id'], of: node.attrs['of'], ln: node.attrs['ln'] };
      if (h) tr.setNodeMarkup(pos, nodeType('heading'), { ...keep, style: '', level: Number(h[1]) });
      else tr.setNodeMarkup(pos, nodeType('paragraph'), { ...keep, open: node.attrs['open'] ?? null, style: style === 'normal' ? '' : style });
    });
    dispatch(tr.scrollIntoView());
    return true;
  };
}
export function styleOf(state: EditorState): string {
  let v = '';
  let n = 0;
  eachBlock(state, (node) => {
    if (n++) return;
    v = node.type.name === 'heading' ? 'h' + Number(node.attrs['level']) : str(node.attrs['style']) || 'normal';
  });
  return v;
}
export function listCmd(kind: 'bullet' | 'num' | 'heb'): Command {
  return (state, dispatch) => {
    const type = nodeType(kind === 'bullet' ? 'bullet_list' : 'ordered_list');
    const { $from } = state.selection;
    // inside a list of this kind: out of it
    for (let d = $from.depth; d > 0; d--) {
      const n = $from.node(d);
      if (n.type === type && (kind === 'bullet' || n.attrs['kind'] === kind)) return liftListItem(nodeType('list_item'))(state, dispatch);
      if (n.type.name === 'bullet_list' || n.type.name === 'ordered_list') {
        if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), type, kind === 'bullet' ? null : { kind }));
        return true;
      }
    }
    return wrapInList(type, kind === 'bullet' ? null : { kind })(state, dispatch);
  };
}
/** Enter in a paragraph with an opening word of its own: only the part that begins the paragraph keeps it. */
export const splitOpen: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const p = $from.parent;
  if (p.type.name !== 'paragraph' || typeof p.attrs['open'] !== 'number') return false;
  if (empty && $from.parentOffset === 0 && p.content.size) {
    if (dispatch) dispatch(state.tr.insert($from.before(), nodeType('paragraph').create()).scrollIntoView());
    return true;
  }
  return splitBlockAs((node, atEnd) => (atEnd ? null : { type: node.type, attrs: { ...node.attrs, open: null } }))(state, dispatch, view);
};
/** the cursor's paragraph can have an opening word: one that stands in a text by itself, not in a note, a list or a cell */
export const canOpen = (state: EditorState): boolean => {
  const { $from } = state.selection;
  return $from.depth === 2 && $from.parent.type.name === 'paragraph';
};
export const paragraphCmd: Command = (state, dispatch) => setBlockType(nodeType('paragraph'))(state, dispatch);

/** Puts a block in after the block the cursor is in (at the stream's own level). */
export function insertBlock(node: PMNode): Command {
  return (state, dispatch) => {
    const { $to } = state.selection;
    if ($to.depth < 1) return false;
    // inside a note, a list or a table the block goes after the paragraph when it may stand there; else after the stream's block
    let depth = $to.depth;
    while (depth > 1 && !$to.node(depth - 1).canReplaceWith($to.indexAfter(depth - 1), $to.indexAfter(depth - 1), node.type)) depth--;
    if (depth < 2 && !$to.node(1).canReplaceWith($to.indexAfter(1), $to.indexAfter(1), node.type)) return false;
    const at = $to.after(Math.max(2, depth));
    if (dispatch) {
      const tr = state.tr.insert(at, node);
      // an empty paragraph the cursor stood in was only waiting for the block
      const cur = $to.parent;
      if (cur.isTextblock && cur.content.size === 0 && $to.depth === 2 && $to.node(1).childCount > 1) tr.delete($to.before(2), $to.after(2));
      const mapped = tr.mapping.map(at);
      if (node.isAtom) {
        // a line, a picture, a divider: the writing goes on after it, in the paragraph that follows or in a new one
        const next = tr.doc.resolve(mapped).nodeAfter;
        const par = state.schema.nodes['paragraph'];
        if (!next?.isTextblock && par) tr.insert(mapped, par.create());
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, mapped + 1)), 1));
      } else {
        // a table or a quoted source that ends its text gets a paragraph after it, to go on writing in
        const par = state.schema.nodes['paragraph'];
        if (!tr.doc.resolve(mapped).nodeAfter && par && (node.type.name === 'table' || node.type.name === 'quote')) tr.insert(mapped, par.create());
        const after = tr.doc.resolve(Math.min(tr.doc.content.size, mapped));
        const sel = TextSelection.findFrom(tr.doc.resolve(Math.max(0, mapped - node.nodeSize + 1)), 1, true);
        tr.setSelection(sel ?? TextSelection.near(after, -1));
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Moves the stream's block the cursor is in one place up or down. */
export function moveBlock(dir: -1 | 1): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.depth < 2) return false;
    const stream = $from.node(1);
    const i = $from.index(1);
    const j = i + dir;
    if (j < 0 || j >= stream.childCount) return false;
    if (stream.attrs['kind'] === 'notes' || stream.attrs['kind'] === 'dh' || stream.attrs['lock']) return false;
    if (dispatch) {
      const a = Math.min(i, j);
      const start = $from.posAtIndex(a, 1);
      const first = stream.child(a);
      const second = stream.child(a + 1);
      const off = state.selection.from - $from.before(2);
      const tr = state.tr.replaceWith(start, start + first.nodeSize + second.nodeSize, [second, first]);
      const now = dir < 0 ? start : start + second.nodeSize;
      try {
        tr.setSelection(TextSelection.create(tr.doc, now + off));
      } catch {
        tr.setSelection(TextSelection.near(tr.doc.resolve(now + 1)));
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/* ---------- the texts of the document ---------- */
export interface StreamOpts {
  kind: StreamKind;
  name: string;
  mark?: string;
  restart?: string;
  place?: string;
  at?: string;
}
/** Adds a text to the document → its id. A text side by side gets a paragraph for every paragraph of the main text. */
export function addStream(view: EditorView, o: StreamOpts): string {
  const id = newId('s');
  const state = view.state;
  const attrs = { id, kind: o.kind, name: o.name, mark: o.mark ?? (o.kind === 'notes' ? 'num' : 'none'), restart: o.restart ?? 'book', place: o.place ?? 'foot', at: o.at ?? (o.kind === 'par' ? 'col' : 'side') };
  const node = nodeType('stream').create(attrs, nodeType('paragraph').create());
  view.dispatch(state.tr.insert(state.doc.content.size, node).setMeta('anchor', true));
  return id;
}
export function setStreamAttrs(view: EditorView, id: string, attrs: Record<string, unknown>): void {
  const s = streams(view.state.doc).find((x) => x.id === id);
  if (!s) return;
  view.dispatch(view.state.tr.setNodeMarkup(s.pos, null, { ...s.node.attrs, ...attrs }).setMeta('anchor', true));
}
/** Takes a text out of the document, with what ties the main text to it. */
export function removeStream(view: EditorView, id: string): void {
  const state = view.state;
  const s = streams(state.doc).find((x) => x.id === id);
  if (!s || s.kind === 'main') return;
  const tr = state.tr.setMeta('anchor', true);
  tr.delete(s.pos, s.pos + s.node.nodeSize);
  const main = state.doc.firstChild;
  if (main) {
    const refs: number[] = [];
    main.descendants((node, rel) => {
      const pos = 1 + rel;
      if (node.type.name === 'fnref' && node.attrs['sid'] === id) refs.push(pos);
      if (node.isText) for (const m of node.marks) if (m.type.name === 'dh' && m.attrs['sid'] === id) tr.removeMark(pos, pos + node.nodeSize, m);
      return true;
    });
    for (const pos of refs.reverse()) tr.delete(pos, pos + 1);
  }
  view.dispatch(tr);
}

/** the place inside a note where its words begin */
function noteStart(doc: PMNode, aid: string): number | null {
  const n = analyse(doc).notes.get(aid);
  if (!n) return null;
  const sel = TextSelection.findFrom(doc.resolve(n.pos + 1), 1, true);
  return sel ? sel.from : null;
}
function intoNote(tr: Transaction, aid: string): void {
  const n = analyse(tr.doc).notes.get(aid);
  if (!n) return;
  const end = TextSelection.findFrom(tr.doc.resolve(n.pos + n.node.nodeSize - 1), -1, true);
  if (end) tr.setSelection(end);
}
/** where the main text takes a new anchor: the selection when it is there, else the place the cursor was last there */
function mainRange(state: EditorState): { from: number; to: number } | null {
  const main = state.doc.firstChild;
  if (!main) return null;
  const { from, to } = state.selection;
  const inside = (a: number, b: number): boolean => a >= 1 && b <= main.nodeSize - 1;
  if (inside(from, to)) return { from, to };
  const kept = mainSelOf(state);
  return kept && inside(kept.from, kept.to) ? kept : null;
}

/** A note with a mark, at the end of the selection in the main text; the cursor goes into the note. */
export function insertNote(view: EditorView, sid: string): boolean {
  const state = view.state;
  const all = streams(state.doc);
  const s = all.find((x) => x.id === sid && x.kind === 'notes');
  // a note on a note: the cursor stands in a note of a text of notes that comes before this one
  const on = noteOfSel(state);
  const inNote = on && all.findIndex((x) => x.id === on.sid && x.kind === 'notes') >= 0 && all.findIndex((x) => x.id === on.sid) < all.findIndex((x) => x.id === sid);
  const r = inNote ? { from: state.selection.from, to: state.selection.to } : mainRange(state);
  if (!r || !s) return false;
  const $at = state.doc.resolve(r.to);
  if (!$at.parent.isTextblock) return false;
  const aid = newId('n');
  const tr = state.tr.setMeta('anchor', true);
  tr.insert(r.to, nodeType('fnref').create({ aid, sid }));
  const end = tr.mapping.map(s.pos + s.node.nodeSize - 1);
  tr.insert(end, nodeType('note').create({ aid }, nodeType('paragraph').create()));
  intoNote(tr, aid);
  view.dispatch(tr.scrollIntoView());
  return true;
}
/** A note by its opening words, on the words selected in the main text; the cursor goes into the note. */
export function insertDh(view: EditorView, sid: string): boolean {
  const state = view.state;
  const r = mainRange(state);
  const s = streams(state.doc).find((x) => x.id === sid && x.kind === 'dh');
  if (!r || !s || r.from === r.to) return false;
  const aid = newId('n');
  const tr = state.tr.setMeta('anchor', true);
  tr.addMark(r.from, r.to, markType('dh').create({ aid, sid }));
  tr.insert(s.pos + s.node.nodeSize - 1, nodeType('note').create({ aid }, nodeType('paragraph').create()));
  intoNote(tr, aid);
  view.dispatch(tr.scrollIntoView());
  return true;
}
/** the note the cursor is in */
export function noteOfSel(state: EditorState): { aid: string; sid: string; pos: number; node: PMNode } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name === 'note') return { aid: str(n.attrs['aid']), sid: str($from.node(1).attrs['id']), pos: $from.before(d), node: n };
  }
  return null;
}
/** the anchor at the cursor in the main text: the mark of a note beside it, or words a note stands on */
export function anchorAtSel(state: EditorState): string | null {
  const sel = state.selection;
  if (sel instanceof NodeSelection && sel.node.type.name === 'fnref') return str(sel.node.attrs['aid']);
  const { $from } = sel;
  const before = $from.nodeBefore;
  const after = $from.nodeAfter;
  if (after?.type.name === 'fnref') return str(after.attrs['aid']);
  if (before?.type.name === 'fnref') return str(before.attrs['aid']);
  const m = [...(after?.marks ?? []), ...(before?.marks ?? [])].find((x) => x.type.name === 'dh');
  return m ? str(m.attrs['aid']) : null;
}
/** Takes a note out with its place in the main text. */
export function deleteNote(view: EditorView, aid: string): void {
  const state = view.state;
  const an = analysisOf(state);
  const tr = state.tr.setMeta('anchor', true);
  const n = an.notes.get(aid);
  if (n) {
    const stream = streamAt(state.doc, n.pos);
    // a stream is never left with nothing in it
    if (stream && stream.node.childCount === 1) tr.replaceWith(n.pos, n.pos + n.node.nodeSize, nodeType('paragraph').create());
    else tr.delete(n.pos, n.pos + n.node.nodeSize);
  }
  const main = state.doc.firstChild;
  if (main) {
    const refs: number[] = [];
    main.descendants((node, rel) => {
      const pos = 1 + rel;
      if (node.type.name === 'fnref' && node.attrs['aid'] === aid) refs.push(pos);
      if (node.isText) for (const m of node.marks) if (m.type.name === 'dh' && m.attrs['aid'] === aid) tr.removeMark(pos, pos + node.nodeSize, m);
      return true;
    });
    for (const pos of refs.reverse()) tr.delete(pos, pos + 1);
  }
  view.dispatch(tr);
}
/** Gives a note that lost its place a place: the cursor's (a mark) or the selected words (opening words). */
export function attachNote(view: EditorView, aid: string): 'ok' | 'nosel' | 'needwords' {
  const state = view.state;
  const an = analysisOf(state);
  const n = an.notes.get(aid);
  const kept = mainSelOf(state);
  if (!n || !kept) return 'nosel';
  const kind = an.kinds.get(n.sid);
  const tr = state.tr.setMeta('anchor', true);
  if (kind === 'dh') {
    if (kept.from === kept.to) return 'needwords';
    tr.addMark(kept.from, kept.to, markType('dh').create({ aid, sid: n.sid }));
  } else {
    if (!state.doc.resolve(kept.to).parent.isTextblock) return 'nosel';
    tr.insert(kept.to, nodeType('fnref').create({ aid, sid: n.sid }));
  }
  view.dispatch(tr);
  return 'ok';
}
/** The cursor into the note of an anchor, or from a note to its place in the main text. */
export function jump(view: EditorView, aid: string, to: 'note' | 'anchor'): boolean {
  const state = view.state;
  if (to === 'note') {
    const at = noteStart(state.doc, aid);
    if (at === null) return false;
    const n = analysisOf(state).notes.get(aid);
    const end = n ? TextSelection.findFrom(state.doc.resolve(n.pos + n.node.nodeSize - 1), -1, true) : null;
    view.dispatch(state.tr.setSelection(end ?? TextSelection.create(state.doc, at)).scrollIntoView());
  } else {
    const a = analysisOf(state).anchors.get(aid);
    if (!a) return false;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, a.how === 'ref' ? a.pos + 1 : a.pos)).scrollIntoView());
  }
  view.focus();
  return true;
}

/* ---------- the text side by side ---------- */
/** the main text's block that stands against the cursor's paragraph, or the paragraph beside the cursor's block */
export function pairOfSel(state: EditorState, sid?: string): number | null {
  const { $from } = state.selection;
  if ($from.depth < 2) return null;
  const s = $from.node(1);
  const block = $from.node(2);
  const ss = streams(state.doc);
  if (s.attrs['kind'] === 'par') {
    const of = str(block.attrs['of']);
    let found: number | null = null;
    ss[0]?.node.forEach((n, off) => {
      if (found === null && n.isTextblock && n.attrs['id'] === of) found = 2 + off;
    });
    return found;
  }
  if (s.attrs['kind'] !== 'main') return null;
  const id = str(block.attrs['id']);
  const par = ss.find((x) => x.kind === 'par' && (!sid || x.id === sid));
  if (!par || !id) return null;
  let found: number | null = null;
  par.node.forEach((n, off) => {
    if (found === null && n.attrs['of'] === id) found = par.pos + 2 + off;
  });
  return found;
}
/** Moves the paragraph of a text beside, and all after it, one paragraph of the main text down (or up). */
export function shiftPar(dir: -1 | 1): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.depth < 2 || $from.node(1).attrs['kind'] !== 'par') return false;
    const stream = $from.node(1);
    const ids: string[] = [];
    state.doc.firstChild?.forEach((n) => {
      if (n.isTextblock && n.attrs['id']) ids.push(str(n.attrs['id']));
    });
    const at = $from.index(1);
    const first = ids.indexOf(str(stream.child(at).attrs['of']));
    if (first < 0 || first + dir < 0) return false;
    // going up is only into the room the paragraph before leaves
    if (dir < 0 && at > 0 && ids.indexOf(str(stream.child(at - 1).attrs['of'])) >= first && stream.child(at - 1).content.size > 0) return false;
    if (!dispatch) return true;
    const kids: PMNode[] = [];
    let moved = 0;
    stream.forEach((n, _off, i) => {
      if (i < at) {
        // an empty paragraph that held the place the moved ones take is not needed twice
        if (dir < 0 && i === at - 1 && n.content.size === 0 && ids.indexOf(str(n.attrs['of'])) === first - 1) return;
        kids.push(n);
        return;
      }
      const now = ids.indexOf(str(n.attrs['of']));
      const want = ids[Math.min(ids.length - 1, Math.max(0, (now < 0 ? first : now) + dir))] ?? '';
      if (n.isTextblock) {
        kids.push(n.type.create({ ...n.attrs, of: want }, n.content, n.marks));
        moved++;
      } else kids.push(n);
    });
    if (!moved) return false;
    const start = $from.before(1) + 1;
    const off = state.selection.from - $from.before(2);
    const tr = state.tr.replaceWith(start, start + stream.content.size, Fragment.from(kids));
    let now = start;
    const gone = stream.childCount - kids.length;
    for (let i = 0; i < at - gone; i++) now += kids[i]?.nodeSize ?? 0;
    try {
      tr.setSelection(TextSelection.create(tr.doc, now + off));
    } catch {
      /* the mapped selection stays */
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** the words of a textblock: [from, to) places in the document and the word itself */
export function wordsOf(node: PMNode, pos: number): { from: number; to: number; w: string }[] {
  const out: { from: number; to: number; w: string }[] = [];
  let cur: { from: number; to: number; w: string } | null = null;
  node.forEach((child, off) => {
    const base = pos + 1 + off;
    if (!child.isText) {
      // the mark of a note is no part of a word, and cuts none
      if (child.type.name !== 'fnref') cur = null;
      return;
    }
    const text = child.text ?? '';
    for (let i = 0; i < text.length; i++) {
      const c = text.charAt(i);
      if (/\s/.test(c)) {
        cur = null;
        continue;
      }
      if (!cur) {
        cur = { from: base + i, to: base + i + 1, w: c };
        out.push(cur);
      } else {
        cur.to = base + i + 1;
        cur.w += c;
      }
    }
  });
  return out;
}
/** Ties words of the main text to words of the text beside it: one group, or the group either side is already in. */
export function linkWords(view: EditorView, a: { from: number; to: number }, b: { from: number; to: number }): void {
  const state = view.state;
  const t = markType('wl');
  const groups = (r: { from: number; to: number }): string[] => {
    const out: string[] = [];
    state.doc.nodesBetween(r.from, r.to, (node) => {
      if (node.isText) for (const m of node.marks) if (m.type === t && !out.includes(str(m.attrs['g']))) out.push(str(m.attrs['g']));
      return true;
    });
    return out;
  };
  const ga = groups(a);
  const gb = groups(b);
  const g = ga[0] ?? gb[0] ?? newId('w');
  const tr = state.tr.setMeta('anchor', true);
  // groups that meet become one
  const others = [...ga, ...gb].filter((x) => x !== g);
  if (others.length) {
    state.doc.descendants((node, pos) => {
      if (node.isText)
        for (const m of node.marks)
          if (m.type === t && others.includes(str(m.attrs['g']))) {
            tr.removeMark(pos, pos + node.nodeSize, m);
            tr.addMark(pos, pos + node.nodeSize, t.create({ g }));
          }
      return true;
    });
  }
  tr.addMark(a.from, a.to, t.create({ g }));
  tr.addMark(b.from, b.to, t.create({ g }));
  view.dispatch(tr);
}
/** Unties the words of a range from whatever they are tied to. */
export function unlinkWords(view: EditorView, r: { from: number; to: number }): void {
  view.dispatch(view.state.tr.setMeta('anchor', true).removeMark(r.from, r.to, markType('wl')));
}
