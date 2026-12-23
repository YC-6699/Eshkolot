// Find and replace inside the document: every place marked, the one in turn brought to the screen. Niqqud and
// cantillation are passed over unless the user asks for them (a word is found whether it was written with them
// or not), and a place is found also where the letters lie in pieces of different looks.
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { EditorView } from 'prosemirror-view';

export interface Found {
  from: number;
  to: number;
}
interface FindState {
  q: string;
  exact: boolean;
  found: Found[];
  cur: number;
  deco: DecorationSet;
}
export const findKey = new PluginKey<FindState>('find');

const MARKS = /[\u0591-\u05C7]/;
/** the letters of a text as they are compared, and for each of them its place in the text */
function plain(text: string, exact: boolean): { s: string; at: number[] } {
  let s = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (!exact && MARKS.test(c)) continue;
    s += exact ? c : c.toLowerCase();
    at.push(i);
  }
  return { s, at };
}

export function findAll(doc: PMNode, q: string, exact: boolean): Found[] {
  const want = plain(q, exact).s;
  const out: Found[] = [];
  if (!want.trim()) return out;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // the block's letters in one line; what is no letter (a note's mark, a line break) takes one place and matches nothing
    let text = '';
    node.forEach((child) => {
      text += child.isText ? (child.text ?? '') : '\uFFFC'.repeat(child.nodeSize);
    });
    const p = plain(text, exact);
    let from = 0;
    for (;;) {
      const i = p.s.indexOf(want, from);
      if (i < 0) break;
      const a = p.at[i] ?? 0;
      const b = (p.at[i + want.length - 1] ?? a) + 1;
      out.push({ from: pos + 1 + a, to: pos + 1 + b });
      from = i + want.length;
    }
    return false;
  });
  return out;
}

function build(state: EditorState, q: string, exact: boolean, cur: number): FindState {
  const found = findAll(state.doc, q, exact);
  const at = found.length ? Math.max(0, Math.min(cur, found.length - 1)) : -1;
  return { q, exact, found, cur: at, deco: DecorationSet.create(state.doc, found.map((f, n) => Decoration.inline(f.from, f.to, { class: n === at ? 'wfound cur' : 'wfound' }))) };
}

export function findPlugin(): Plugin<FindState> {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: (_, state) => build(state, '', false, 0),
      apply(tr, old, _b, state) {
        const m = tr.getMeta(findKey) as { q: string; exact: boolean; cur: number } | undefined;
        if (m) return build(state, m.q, m.exact, m.cur);
        return tr.docChanged && old.q ? build(state, old.q, old.exact, old.cur) : old;
      },
    },
    props: { decorations: (state) => findKey.getState(state)?.deco ?? null },
  });
}

export const findState = (view: EditorView): FindState | undefined => findKey.getState(view.state);
/** Looks for words; the place in turn is the first one at or after the cursor. */
export function findSet(view: EditorView, q: string, exact: boolean): void {
  const found = findAll(view.state.doc, q, exact);
  const from = view.state.selection.from;
  const cur = Math.max(
    0,
    found.findIndex((f) => f.to >= from),
  );
  view.dispatch(view.state.tr.setMeta(findKey, { q, exact, cur }));
  show(view);
}
function show(view: EditorView): void {
  const st = findState(view);
  const f = st ? st.found[st.cur] : undefined;
  if (!f) return;
  const dom = view.domAtPos(f.from).node;
  const el = dom instanceof Element ? dom : dom.parentElement;
  el?.scrollIntoView({ block: 'center' });
}
export function findStep(view: EditorView, d: 1 | -1): void {
  const st = findState(view);
  if (!st || !st.found.length) return;
  const cur = (st.cur + d + st.found.length) % st.found.length;
  view.dispatch(view.state.tr.setMeta(findKey, { q: st.q, exact: st.exact, cur }));
  show(view);
}
/** Replaces the place in turn (or every place) → how many were replaced. */
export function findReplace(view: EditorView, to: string, all: boolean): number {
  const st = findState(view);
  if (!st || !st.found.length) return 0;
  const list = all ? [...st.found].reverse() : [st.found[st.cur]].filter((f): f is Found => !!f);
  const tr = view.state.tr;
  for (const f of list) {
    // the new words take the look of the first letter they replace
    const marks = tr.doc.resolve(f.from + 1).marks();
    if (to) tr.replaceWith(f.from, f.to, view.state.schema.text(to, marks));
    else tr.delete(f.from, f.to);
  }
  view.dispatch(tr);
  show(view);
  return list.length;
}
export function findClose(view: EditorView): void {
  const st = findState(view);
  const f = st ? st.found[st.cur] : undefined;
  const tr = view.state.tr.setMeta(findKey, { q: '', exact: false, cur: 0 });
  if (f) tr.setSelection(TextSelection.create(tr.doc, f.from, f.to));
  view.dispatch(tr);
}
