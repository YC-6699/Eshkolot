// The blocks of a document that are drawn by the program and not typed: a picture (its file is kept with the
// document, by the engine), the contents and the index of the sources (made from the document as it is now).
import type { Node as PMNode } from 'prosemirror-model';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import type { EditorView, NodeView } from 'prosemirror-view';
import { DOC_ID, call, esc } from './host.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/* ---------- pictures ---------- */
const urls = new Map<string, Promise<string>>();
/** the picture's address in this page: its bytes come from the engine once */
export function pictureUrl(name: string): Promise<string> {
  let u = urls.get(name);
  if (!u) {
    u = call('mine_doc_file', { doc: DOC_ID, name }).then((f) => {
      const bin = atob(f.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: f.mime }));
    });
    urls.set(name, u);
  }
  return u;
}

class ImageView implements NodeView {
  dom: HTMLElement;
  private img = document.createElement('img');
  private src = '';
  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('figure');
    this.dom.className = 'wimg';
    this.img.draggable = false;
    const grip = document.createElement('i');
    grip.className = 'wgrip';
    grip.title = 'גרירה: שינוי גודל התמונה';
    this.dom.append(this.img, grip);
    this.draw();
    grip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      grip.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX;
      const w0 = this.img.getBoundingClientRect().width;
      const max = (this.dom.parentElement?.clientWidth ?? 800) - 8;
      let w = w0;
      const on = (e: PointerEvent): void => {
        // the grip is at the picture's left corner: the mouse going left makes it wider
        w = Math.max(40, Math.min(max, w0 + (x0 - e.clientX)));
        this.img.style.width = Math.round(w) + 'px';
      };
      const off = (): void => {
        grip.removeEventListener('pointermove', on);
        grip.removeEventListener('pointerup', off);
        const pos = this.getPos();
        if (pos !== undefined && Math.round(w) !== Math.round(w0)) this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...this.node.attrs, w: Math.round(w) }));
      };
      grip.addEventListener('pointermove', on);
      grip.addEventListener('pointerup', off);
    });
  }
  private draw(): void {
    const a = this.node.attrs;
    this.dom.dataset['align'] = str(a['align']);
    this.img.style.width = Number(a['w']) ? Number(a['w']) + 'px' : '';
    this.img.alt = str(a['alt']);
    const src = str(a['src']);
    if (src !== this.src) {
      this.src = src;
      this.img.removeAttribute('src');
      if (src) {
        pictureUrl(src).then(
          (u) => {
            if (this.src === src) this.img.src = u;
          },
          () => this.dom.classList.add('lost'),
        );
      }
    }
  }
  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.draw();
    return true;
  }
  selectNode(): void {
    this.dom.classList.add('sel');
  }
  deselectNode(): void {
    this.dom.classList.remove('sel');
  }
  stopEvent(ev: Event): boolean {
    return ev.target instanceof Element && ev.target.classList.contains('wgrip');
  }
  ignoreMutation(): boolean {
    return true;
  }
}

/* ---------- the contents, the index of the sources ---------- */
export interface Heading {
  level: number;
  text: string;
  pos: number;
}
export function headings(doc: PMNode): Heading[] {
  const out: Heading[] = [];
  const main = doc.firstChild;
  main?.descendants((node, rel) => {
    if (node.type.name === 'heading') out.push({ level: Number(node.attrs['level']) || 1, text: node.textContent.trim(), pos: 1 + rel });
    return node.type.name !== 'heading' && !node.isTextblock;
  });
  return out;
}
export interface Source {
  label: string;
  path: string;
  i: number;
  k: string;
  /** the places of the document that bring it */
  at: number[];
}
/** every source the document brings — the blocks of words brought from a book and the words that lead to a place — by its name */
export function sources(doc: PMNode): Source[] {
  const by = new Map<string, Source>();
  const add = (a: PMNode['attrs'], pos: number): void => {
    const label = str(a['label']).trim();
    if (!label) return;
    const s = by.get(label);
    if (s) {
      if (s.at[s.at.length - 1] !== pos) s.at.push(pos);
    } else by.set(label, { label, path: str(a['path']), i: Number(a['i'] ?? -1), k: str(a['k']), at: [pos] });
  };
  doc.descendants((node, pos) => {
    if (node.type.name === 'quote') add(node.attrs, pos);
    if (node.isText) for (const m of node.marks) if (m.type.name === 'cite') add(m.attrs, pos);
    return true;
  });
  return [...by.values()].sort((a, b) => a.label.localeCompare(b.label, 'he'));
}

const made = new Set<AutoView>();
class AutoView implements NodeView {
  dom: HTMLElement;
  private key = '';
  constructor(
    private kind: 'toc' | 'src',
    private view: EditorView,
    private getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('nav');
    this.dom.className = kind === 'toc' ? 'wtoc' : 'wsrc';
    this.dom.contentEditable = 'false';
    this.dom.addEventListener('mousedown', (ev) => {
      const row = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-pos]') : null;
      ev.preventDefault();
      const pos = row ? Number(row.dataset['pos']) : this.getPos();
      if (pos === undefined) return;
      const tr = this.view.state.tr;
      if (row) {
        const $p = tr.doc.resolve(Math.min(tr.doc.content.size, pos + 1));
        this.view.dispatch(tr.setSelection(NodeSelection.near($p)).scrollIntoView());
      } else this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      this.view.focus();
    });
    made.add(this);
    this.draw();
  }
  draw(): void {
    const doc = this.view.state.doc;
    let html: string;
    if (this.kind === 'toc') {
      const hs = headings(doc);
      html = '<b class="wauto">תוכן העניינים</b>' + (hs.length ? hs.map((h) => `<a class="l${h.level}" data-pos="${h.pos}">${esc(h.text || '(כותרת ריקה)')}</a>`).join('') : '<small>כותרות החיבור יופיעו כאן מעצמן</small>');
    } else {
      const ss = sources(doc);
      html = '<b class="wauto">מפתח המקורות</b>' + (ss.length ? ss.map((s) => `<a data-pos="${s.at[0] ?? 0}">${esc(s.label)}${s.at.length > 1 ? `<small>${s.at.length} פעמים</small>` : ''}</a>`).join('') : '<small>המקורות שתביאו מהספרייה יופיעו כאן מעצמם</small>');
    }
    if (html !== this.key) {
      this.key = html;
      this.dom.innerHTML = html;
    }
  }
  update(node: PMNode): boolean {
    return node.type.name === (this.kind === 'toc' ? 'toc' : 'srcindex');
  }
  selectNode(): void {
    this.dom.classList.add('sel');
  }
  deselectNode(): void {
    this.dom.classList.remove('sel');
  }
  destroy(): void {
    made.delete(this);
  }
  stopEvent(): boolean {
    return true;
  }
  ignoreMutation(): boolean {
    return true;
  }
}
/** the document changed: the contents and the index follow */
export function redrawAuto(): void {
  for (const v of made) v.draw();
}

/** A side heading: a small box in the margin, at the height of its line, written in where it stands. */
class SideView implements NodeView {
  dom: HTMLElement;
  private box: HTMLTextAreaElement;
  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = 'wsh';
    this.dom.contentEditable = 'false';
    this.box = document.createElement('textarea');
    this.box.rows = 1;
    this.box.value = String(node.attrs['text'] ?? '');
    this.box.setAttribute('aria-label', 'כותרת צד');
    this.box.placeholder = 'כותרת צד';
    this.dom.appendChild(this.box);
    const fit = (): void => {
      this.box.style.height = 'auto';
      this.box.style.height = this.box.scrollHeight + 'px';
    };
    this.box.addEventListener('input', fit);
    this.box.addEventListener('blur', () => this.keep());
    this.box.addEventListener('keydown', (ev) => {
      if ((ev.key !== 'Enter' || ev.shiftKey) && ev.key !== 'Escape') return;
      ev.preventDefault();
      const pos = this.getPos();
      this.view.focus();
      if (pos !== undefined && pos + 1 <= this.view.state.doc.content.size) this.view.dispatch(this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(pos + 1))));
    });
    requestAnimationFrame(fit);
  }
  /** what was typed becomes the heading; a heading left empty is no heading */
  private keep(): void {
    const pos = this.getPos();
    if (pos === undefined || this.view.state.doc.nodeAt(pos)?.type !== this.node.type) return;
    const text = this.box.value.replace(/\s+/g, ' ').trim();
    if (!text) this.view.dispatch(this.view.state.tr.delete(pos, pos + 1));
    else if (text !== this.node.attrs['text']) this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { text }));
  }
  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (document.activeElement !== this.box) this.box.value = String(node.attrs['text'] ?? '');
    return true;
  }
  selectNode(): void {
    this.dom.classList.add('sel');
  }
  deselectNode(): void {
    this.dom.classList.remove('sel');
  }
  stopEvent(): boolean {
    return true;
  }
  ignoreMutation(): boolean {
    return true;
  }
}

export const nodeViews = {
  sideh: (node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView => new SideView(node, view, getPos),
  image: (node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView => new ImageView(node, view, getPos),
  toc: (_node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView => new AutoView('toc', view, getPos),
  srcindex: (_node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView => new AutoView('src', view, getPos),
};
