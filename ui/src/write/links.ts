// What ties the texts of a document together, kept right whatever is typed, cut or pasted:
//   – a note is in the order of its place in the main text (so notes never need sorting by hand), its mark is
//     counted by the program (1 2 3 / א ב ג, anew at each chapter when the text says so), and a note by its opening
//     words shows the very words it stands on, as they are now;
//   – a note whose place was deleted is never dropped: it stays where it was, marked, until the user gives it a
//     place again or deletes it (only an empty one goes by itself);
//   – a text side by side keeps a paragraph against every paragraph of the main text.
// `analyse` reads the document, `linksPlugin` draws what it found (decorations) and repairs what a change broke
// (appendTransaction: one kind of repair a round, until nothing is left to repair).
import { Fragment } from 'prosemirror-model';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { EditorState, Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { newId, schema, streams } from './schema.ts';
import { hebMark } from './setter.ts';
import type { StreamKind } from './schema.ts';
import { headVars, markLook, markText, refCss } from './marks.ts';
import type { MarkLook } from './marks.ts';

export interface Anchor {
  aid: string;
  sid: string;
  /** where it begins in the document */
  pos: number;
  /** a note with a mark: the mark */
  label: string;
  /** a note by its opening words: the words */
  lemma: string;
  /** `ref` = an fnref node, `dh` = words that bear the mark */
  how: 'ref' | 'dh';
}
interface NoteAt {
  aid: string;
  sid: string;
  pos: number;
  node: PMNode;
}
export interface Analysis {
  /** by aid: the first place that bears it */
  anchors: Map<string, Anchor>;
  /** by stream: its anchors in the order of the main text */
  order: Map<string, string[]>;
  notes: Map<string, NoteAt>;
  /** notes whose place in the main text is gone */
  orphans: Set<string>;
  /** an fnref that bears an aid another one bears before it (pasted): [place, aid, sid] */
  dupRefs: { pos: number; aid: string; sid: string }[];
  /** fnrefs that lead to no stream of notes, or stand outside the main text */
  deadRefs: number[];
  /** ranges of a `dh` mark that leads to no such stream, or stands outside the main text */
  deadMarks: { from: number; to: number; aid: string; sid: string }[];
  /** notes that bear an aid a note before them bears */
  dupNotes: number[];
  kinds: Map<string, StreamKind>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function analyse(doc: PMNode): Analysis {
  const an: Analysis = { anchors: new Map(), order: new Map(), notes: new Map(), orphans: new Set(), dupRefs: [], deadRefs: [], deadMarks: [], dupNotes: [], kinds: new Map() };
  const ss = streams(doc);
  for (const s of ss) {
    an.kinds.set(s.id, s.kind);
    if (s.kind === 'notes' || s.kind === 'dh') an.order.set(s.id, []);
  }
  const counters = new Map<string, number>();
  const lastEnd = new Map<string, number>();
  // A note on a note: a mark inside a note of one text of notes that leads to a text of notes AFTER it. Such a mark
  // is counted where its note's own mark stands in the main text, so the notes on notes keep the main text's order.
  const rankOf = new Map(ss.map((x, n) => [x.id, n]));
  const noteAt = new Map<string, { node: PMNode; pos: number; sid: string }>();
  for (const x of ss.slice(1)) {
    if (x.kind !== 'notes') continue;
    x.node.forEach((c, off) => {
      const aid = str(c.attrs['aid']);
      if (c.type.name === 'note' && aid && !noteAt.has(aid)) noteAt.set(aid, { node: c, pos: x.pos + 1 + off, sid: x.id });
    });
  }
  const nested = new Set<number>();
  const place = (pos: number, aid: string, sid: string): void => {
    const n = (counters.get(sid) ?? 0) + 1;
    counters.set(sid, n);
    const how = str(ss.find((x) => x.id === sid)?.node.attrs['mark']);
    an.anchors.set(aid, { aid, sid, pos, label: how === 'let' ? hebMark(n) : how === 'none' ? '' : String(n), lemma: '', how: 'ref' });
    an.order.get(sid)?.push(aid);
    const note = noteAt.get(aid);
    if (!note || note.sid !== sid) return;
    note.node.descendants((node, rel) => {
      if (node.type.name !== 'fnref') return true;
      const at = note.pos + 1 + rel;
      const a2 = str(node.attrs['aid']);
      const s2 = str(node.attrs['sid']);
      if (a2 && an.kinds.get(s2) === 'notes' && (rankOf.get(s2) ?? 0) > (rankOf.get(sid) ?? 0) && !an.anchors.has(a2)) {
        nested.add(at);
        place(at, a2, s2);
      }
      return false;
    });
  };
  const main = ss[0];
  if (main) {
    const base = main.pos + 1;
    main.node.descendants((node, rel) => {
      const pos = base + rel;
      if (node.type.name === 'heading' && node.attrs['level'] === 1) {
        for (const s of ss) if (s.node.attrs['restart'] === 'chapter') counters.set(s.id, 0);
        return true;
      }
      if (node.type.name === 'fnref') {
        const aid = str(node.attrs['aid']);
        const sid = str(node.attrs['sid']);
        if (an.kinds.get(sid) !== 'notes' || !aid) an.deadRefs.push(pos);
        else if (an.anchors.has(aid)) an.dupRefs.push({ pos, aid, sid });
        else place(pos, aid, sid);
        return false;
      }
      if (node.isText) {
        for (const m of node.marks) {
          if (m.type.name !== 'dh') continue;
          const aid = str(m.attrs['aid']);
          const sid = str(m.attrs['sid']);
          if (an.kinds.get(sid) !== 'dh' || !aid) {
            an.deadMarks.push({ from: pos, to: pos + node.nodeSize, aid, sid });
            continue;
          }
          const a = an.anchors.get(aid);
          const text = node.text ?? '';
          if (!a) {
            an.anchors.set(aid, { aid, sid, pos, label: '', lemma: text, how: 'dh' });
            an.order.get(sid)?.push(aid);
          } else if (a.how === 'dh') a.lemma += (lastEnd.get(aid) === pos ? '' : ' ') + text;
          lastEnd.set(aid, pos + node.nodeSize);
        }
      }
      return true;
    });
  }
  for (const s of ss.slice(1)) {
    const base = s.pos + 1;
    // an anchor outside the main text leads nowhere, but for the mark of a note on a note
    s.node.descendants((node, rel) => {
      if (node.type.name === 'fnref') {
        if (!nested.has(base + rel)) an.deadRefs.push(base + rel);
      }
      else if (node.isText) for (const m of node.marks) if (m.type.name === 'dh') an.deadMarks.push({ from: base + rel, to: base + rel + node.nodeSize, aid: str(m.attrs['aid']), sid: str(m.attrs['sid']) });
      return true;
    });
    if (s.kind !== 'notes' && s.kind !== 'dh') continue;
    s.node.forEach((child, off) => {
      if (child.type.name !== 'note') return;
      const aid = str(child.attrs['aid']);
      if (!aid || an.notes.has(aid)) {
        an.dupNotes.push(base + off);
        return;
      }
      an.notes.set(aid, { aid, sid: s.id, pos: base + off, node: child });
      const a = an.anchors.get(aid);
      if (!a || a.sid !== s.id) an.orphans.add(aid);
    });
  }
  return an;
}

/* ---------- the rows of the texts side by side ---------- */
interface Rows {
  /** by the place of a top-level block of the main text or of a text beside it: its row and how many rows it takes */
  at: Map<number, [number, number]>;
  /** main blocks that should have a paragraph beside them in a stream and have none: [stream id, the main block's id, index among the main blocks] */
  lacking: { sid: string; of: string; m: number }[];
  /** the main text's top-level paragraphs and headings that need an id (none, or one another block bears) */
  needId: number[];
  /** streams whose blocks are not in the main text's order, or name a block that is not there */
  disorder: { sid: string; pos: number; node: PMNode; want: { node: PMNode; of: string }[] }[];
  /** empty paragraphs of a text beside that stand against nothing */
  loose: number[];
}
function parRows(doc: PMNode): Rows | null {
  const ss = streams(doc);
  const pars = ss.filter((s) => s.kind === 'par');
  const main = ss[0];
  if (!pars.length || !main) return null;
  const rows: Rows = { at: new Map(), lacking: [], needId: [], disorder: [], loose: [] };
  const blocks: { pos: number; node: PMNode; id: string; text: boolean }[] = [];
  const index = new Map<string, number>();
  main.node.forEach((node, off) => {
    const text = node.isTextblock;
    const id = text ? str(node.attrs['id']) : '';
    if (text && (!id || index.has(id))) rows.needId.push(main.pos + 1 + off);
    else if (id) index.set(id, blocks.length);
    blocks.push({ pos: main.pos + 1 + off, node, id, text });
  });
  const need = blocks.map(() => 1);
  const placed: { pos: number; m: number; j: number }[][] = [];
  for (const s of pars) {
    const mine: { pos: number; m: number; j: number }[] = [];
    const count = blocks.map(() => 0);
    let last = 0;
    let sorted = true;
    const want: { node: PMNode; of: string; m: number; n: number }[] = [];
    s.node.forEach((node, off) => {
      const of = str(node.attrs['of']);
      const named = index.get(of);
      const pos = s.pos + 1 + off;
      if (named === undefined && node.isTextblock && node.content.size === 0 && s.node.childCount > 1) {
        rows.loose.push(pos);
        return;
      }
      // a block that names no block of the main text stays with the one before it
      const m = named === undefined ? last : named;
      if (m < last) sorted = false;
      if (named === undefined && node.isTextblock && blocks[m]?.id) sorted = false;
      want.push({ node, of: blocks[m]?.id ?? '', m, n: want.length });
      last = Math.max(last, m);
      const j = count[m] ?? 0;
      count[m] = j + 1;
      mine.push({ pos, m, j });
    });
    if (!sorted) {
      want.sort((a, b) => a.m - b.m || a.n - b.n);
      rows.disorder.push({ sid: s.id, pos: s.pos, node: s.node, want });
    }
    blocks.forEach((b, m) => {
      const c = count[m] ?? 0;
      if (b.text && b.id && !c) rows.lacking.push({ sid: s.id, of: b.id, m });
      if (c > (need[m] ?? 1)) need[m] = c;
    });
    placed.push(mine);
  }
  const start: number[] = [];
  let r = 1;
  blocks.forEach((b, m) => {
    start.push(r);
    rows.at.set(b.pos, [r, need[m] ?? 1]);
    r += need[m] ?? 1;
  });
  for (const mine of placed) {
    mine.forEach((p, n) => {
      const next = mine[n + 1];
      const lastOfGroup = !next || next.m !== p.m;
      rows.at.set(p.pos, [(start[p.m] ?? 1) + p.j, lastOfGroup ? (need[p.m] ?? 1) - p.j : 1]);
    });
  }
  return rows;
}

/* ---------- the plugin ---------- */
/** What is drawn over the document: `deco`, made of `count` decorations that say `sig` (see `drawn`). */
interface LinkState {
  sig: string;
  count: number;
  an: Analysis;
  deco: DecorationSet;
  /** the last place of the cursor in the main text: where a note that lost its place is given one */
  mainSel: { from: number; to: number } | null;
}
export const linksKey = new PluginKey<LinkState>('links');
export const analysisOf = (state: EditorState): Analysis => linksKey.getState(state)?.an ?? analyse(state.doc);
export const mainSelOf = (state: EditorState): { from: number; to: number } | null => linksKey.getState(state)?.mainSel ?? null;

/** what a note that lost its place offers: drawn inside it, above its words */
function orphanBar(aid: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'worph';
  el.contentEditable = 'false';
  el.dataset['aid'] = aid;
  el.innerHTML = '<span>המקום של ההערה בטקסט נמחק</span><button type="button" data-orph="attach" title="ההערה תוצמד למקום הסמן (או למילים המסומנות) בטקסט הראשי">הצמדה למקום הסמן</button><button type="button" data-orph="del">מחיקה</button>';
  return el;
}

/** The decorations of a document, and a line that says everything they say except their places (`sig`). */
function drawn(doc: PMNode, an: Analysis): { list: Decoration[]; sig: string } {
  const out: Decoration[] = [];
  const sig: string[] = [];
  // the look the user gave the marks of each text of notes
  const looks = new Map<string, { rm: MarkLook; nm: MarkLook }>();
  doc.forEach((st) => {
    if (st.attrs['kind'] === 'notes') looks.set(str(st.attrs['id']), { rm: markLook(st.attrs['rm']), nm: markLook(st.attrs['nm']) });
  });
  for (const [aid, a] of an.anchors) {
    if (a.how !== 'ref') continue;
    const look = looks.get(a.sid)?.rm ?? {};
    const attrs: Record<string, string> = { 'data-n': markText(a.label, look) };
    const css = refCss(look);
    if (css) attrs['style'] = css;
    out.push(Decoration.node(a.pos, a.pos + 1, attrs));
    sig.push('r', aid, attrs['data-n'] ?? '', css);
  }
  for (const n of an.notes.values()) {
    const a = an.anchors.get(n.aid);
    const orphan = an.orphans.has(n.aid);
    const attrs: Record<string, string> = { class: (an.kinds.get(n.sid) === 'dh' ? 'dh' : 'num') + (orphan ? ' orphan' : '') };
    if (a && !orphan) {
      if (a.how === 'ref') {
        const look = looks.get(n.sid)?.nm ?? {};
        attrs['data-n'] = markText(a.label, look);
        const vars = headVars(look);
        if (vars) attrs['style'] = vars;
      }
      else attrs['data-lemma'] = a.lemma.replace(/\s+/g, ' ').trim().replace(/[\s,.;:!?\-–]+$/, '');
    }
    out.push(Decoration.node(n.pos, n.pos + n.node.nodeSize, attrs));
    sig.push('n', n.aid, attrs['class'] ?? '', attrs['data-n'] ?? '', attrs['data-lemma'] ?? '', attrs['style'] ?? '');
    if (orphan) out.push(Decoration.widget(n.pos + 1, () => orphanBar(n.aid), { side: -1, key: 'orph-' + n.aid, ignoreSelection: true }));
  }
  const rows = parRows(doc);
  if (rows) {
    for (const [pos, [row, span]] of rows.at) {
      const node = doc.nodeAt(pos);
      if (!node) continue;
      out.push(Decoration.node(pos, pos + node.nodeSize, { style: `grid-row:${row}/span ${span}` }));
      sig.push('g', String(row), String(span));
    }
  }
  return { list: out, sig: sig.join('\u0001') };
}

/** The plugin's state for a document. A set of decorations is made from nothing in a time that grows with the square
    of what a text holds (ProseMirror looks through all of them for every paragraph: 84 ms a key were measured in a book
    of 4,500 paragraphs with their notes), so while a change leaves every decoration saying what it said — typing
    inside a paragraph, nearly always — the set of before is only moved to the new places. It is made anew when
    anything they say changed, or when one of them lost its node (a note or a mark deleted, moved or put in again). */
function linkState(doc: PMNode, an: Analysis, mainSel: LinkState['mainSel'], old: LinkState | null, tr: Transaction | null): LinkState {
  const { list, sig } = drawn(doc, an);
  if (old && tr && sig === old.sig && list.length === old.count) {
    const deco = old.deco.map(tr.mapping, doc);
    if (deco.find().length === old.count) return { an, deco, sig, count: old.count, mainSel };
  }
  return { an, deco: DecorationSet.create(doc, list), sig, count: list.length, mainSel };
}

/** where a place of the document is inside a top-level block of a stream: [stream's place, child's number, offset inside the child] */
function inStream(doc: PMNode, pos: number): [number, number, number] | null {
  const $p = doc.resolve(pos);
  if ($p.depth < 2) return null;
  return [$p.before(1), $p.index(1), pos - $p.posAtIndex($p.index(1), 1)];
}

/** Puts a stream's blocks in another order, the cursor staying in the block it was in. */
function reorder(tr: Transaction, streamPos: number, order: number[], nodes: PMNode[]): void {
  const doc = tr.doc;
  const stream = doc.nodeAt(streamPos);
  if (!stream) return;
  const sel = tr.selection;
  const a = inStream(doc, sel.anchor);
  const h = inStream(doc, sel.head);
  tr.replaceWith(streamPos + 1, streamPos + stream.nodeSize - 1, Fragment.from(nodes));
  const moved = (p: [number, number, number] | null): number | null => {
    if (!p || p[0] !== streamPos) return null;
    const now = order.indexOf(p[1]);
    if (now < 0) return null;
    let at = streamPos + 1;
    for (let i = 0; i < now; i++) at += nodes[i]?.nodeSize ?? 0;
    return at + p[2];
  };
  const na = moved(a);
  const nh = moved(h);
  if (na !== null && nh !== null) {
    try {
      tr.setSelection(TextSelection.create(tr.doc, na, nh));
    } catch {
      /* the place is no text any more: the mapped selection stays */
    }
  }
}

/** One round of repairs of what a change left wrong; null when the document is right. */
function repair(state: EditorState): Transaction | null {
  const doc = state.doc;
  // the plugin's state already read this very document (`apply` runs before `appendTransaction`): it is not read twice
  const an = analysisOf(state);
  const tr = state.tr;
  // anchors that lead nowhere
  if (an.deadRefs.length || an.deadMarks.length) {
    for (const m of an.deadMarks) tr.removeMark(m.from, m.to, schema.marks['dh']?.create({ aid: m.aid, sid: m.sid }));
    for (const pos of [...an.deadRefs].sort((x, y) => y - x)) tr.delete(pos, pos + 1);
    return tr;
  }
  // a pasted copy of a note's mark gets a note of its own, with the same words
  if (an.dupRefs.length) {
    const made: { after: number; node: PMNode }[] = [];
    for (const d of an.dupRefs) {
      const aid = newId('n');
      tr.setNodeMarkup(d.pos, null, { aid, sid: d.sid });
      const from = an.notes.get(d.aid);
      const note = schema.nodes['note']?.create({ aid }, from ? from.node.content : schema.nodes['paragraph']?.create());
      const s = streams(doc).find((x) => x.id === d.sid);
      if (note && s) made.push({ after: from ? from.pos + from.node.nodeSize : s.pos + s.node.nodeSize - 1, node: note });
    }
    for (const m of made.sort((x, y) => y.after - x.after)) tr.insert(m.after, m.node);
    return tr;
  }
  if (an.dupNotes.length) {
    for (const pos of an.dupNotes) tr.setNodeMarkup(pos, null, { aid: newId('n') });
    return tr;
  }
  // inside the streams of notes: what is no note becomes one, empty leftovers go
  const sel = state.selection;
  const ss = streams(doc);
  for (const s of ss) {
    if (s.kind !== 'notes' && s.kind !== 'dh') continue;
    let notes = 0;
    s.node.forEach((c) => {
      if (c.type.name === 'note') notes++;
    });
    const edits: { from: number; to: number; with: PMNode | null }[] = [];
    s.node.forEach((c, off) => {
      const from = s.pos + 1 + off;
      const to = from + c.nodeSize;
      const inside = sel.from >= from && sel.to <= to;
      if (c.type.name === 'note') {
        // an empty note that has no place is nothing
        if (an.orphans.has(str(c.attrs['aid'])) && c.textContent.trim() === '' && c.childCount === 1 && c.firstChild?.isTextblock && !inside && s.node.childCount - edits.filter((e) => !e.with).length > 1) edits.push({ from, to, with: null });
        return;
      }
      if (c.isTextblock && c.content.size === 0) {
        if (notes > 0) edits.push({ from, to, with: null });
        return;
      }
      const body = c.type.name === 'heading' ? schema.nodes['paragraph']?.create(null, c.content) : c;
      const note = body && schema.nodes['note']?.validContent(Fragment.from(body)) ? schema.nodes['note']?.create({ aid: newId('n') }, body) : null;
      if (note) edits.push({ from, to, with: note });
    });
    if (edits.length) {
      for (const e of edits.sort((x, y) => y.from - x.from)) {
        if (e.with) tr.replaceWith(e.from, e.to, e.with);
        else tr.delete(e.from, e.to);
      }
      return tr;
    }
    // the notes in the order of their places; one that has none stays after the note it followed
    const kids: PMNode[] = [];
    s.node.forEach((c) => kids.push(c));
    const order = an.order.get(s.id) ?? [];
    const rank = new Map(order.map((aid, n) => [aid, n]));
    let lastKey = -1;
    const keyed = kids.map((c, n) => {
      const r = rank.get(str(c.attrs['aid']));
      const placedHere = r !== undefined && !an.orphans.has(str(c.attrs['aid']));
      const key = placedHere ? r : lastKey + 0.5;
      if (placedHere) lastKey = r;
      return { c, n, key };
    });
    const sorted = [...keyed].sort((x, y) => x.key - y.key || x.n - y.n);
    if (sorted.some((x, n) => x.n !== n)) {
      reorder(
        tr,
        s.pos,
        sorted.map((x) => x.n),
        sorted.map((x) => x.c),
      );
      return tr;
    }
  }
  // the texts side by side
  const rows = parRows(doc);
  if (rows) {
    if (rows.needId.length) {
      for (const pos of rows.needId) {
        const node = doc.nodeAt(pos);
        if (node) tr.setNodeMarkup(pos, null, { ...node.attrs, id: newId('p') });
      }
      return tr;
    }
    if (rows.loose.length) {
      for (const pos of [...rows.loose].sort((x, y) => y - x)) {
        const node = doc.nodeAt(pos);
        if (node) tr.delete(pos, pos + node.nodeSize);
      }
      return tr;
    }
    const first = rows.disorder[0];
    if (first) {
      const nodes = first.want.map((w) => (w.node.isTextblock && str(w.node.attrs['of']) !== w.of ? w.node.type.create({ ...w.node.attrs, of: w.of }, w.node.content, w.node.marks) : w.node));
      tr.replaceWith(first.pos + 1, first.pos + first.node.nodeSize - 1, Fragment.from(nodes));
      return tr;
    }
    if (rows.lacking.length) {
      // a paragraph beside every paragraph of the main text: put in after the last block of the paragraphs before it
      for (const s of ss.filter((x) => x.kind === 'par').reverse()) {
        const lack = rows.lacking.filter((l) => l.sid === s.id);
        if (!lack.length) continue;
        const mainIds: string[] = [];
        ss[0]?.node.forEach((n) => mainIds.push(n.isTextblock ? str(n.attrs['id']) : ''));
        const rankOf = new Map(mainIds.map((id, n) => [id, n]));
        const have: { end: number; m: number }[] = [];
        s.node.forEach((n, off) => have.push({ end: s.pos + 1 + off + n.nodeSize, m: rankOf.get(str(n.attrs['of'])) ?? -1 }));
        for (const l of [...lack].sort((x, y) => y.m - x.m)) {
          let at = s.pos + 1;
          for (const h of have) if (h.m <= l.m) at = h.end;
          const p = schema.nodes['paragraph']?.create({ of: l.of });
          if (p) tr.insert(at, p);
        }
      }
      return tr;
    }
  }
  return null;
}

export function linksPlugin(): Plugin<LinkState> {
  return new Plugin<LinkState>({
    key: linksKey,
    state: {
      init: (_, state) => {
        const an = analyse(state.doc);
        return linkState(state.doc, an, null, null, null);
      },
      apply(tr, old, _before, state) {
        let mainSel = old.mainSel ? { from: tr.mapping.map(old.mainSel.from), to: tr.mapping.map(old.mainSel.to) } : null;
        const main = state.doc.firstChild;
        const s = state.selection;
        if (main && s.from >= 1 && s.to <= main.nodeSize - 1) mainSel = { from: s.from, to: s.to };
        if (!tr.docChanged) return mainSel === old.mainSel ? old : { ...old, mainSel };
        const an = analyse(state.doc);
        return linkState(state.doc, an, mainSel, old, tr);
      },
    },
    props: {
      decorations: (state) => linksKey.getState(state)?.deco ?? null,
    },
    appendTransaction(trs, _old, state) {
      if (!trs.some((t) => t.docChanged)) return null;
      const tr = repair(state);
      return tr ? tr.setMeta('anchor', true) : null;
    },
    /** a text that is not the user's to change (a book of the library that is written on) takes only what ties notes to it */
    filterTransaction(tr, state) {
      if (!tr.docChanged || tr.getMeta('anchor') || tr.getMeta('history$') || tr.getMeta('load')) return true;
      const locked = streams(state.doc).filter((s) => s.node.attrs['lock']);
      if (!locked.length) return true;
      let ok = true;
      for (const step of tr.steps) {
        step.getMap().forEach((from, to) => {
          for (const s of locked) if (from < s.pos + s.node.nodeSize - 1 && to > s.pos) ok = false;
        });
      }
      return ok;
    },
  });
}
