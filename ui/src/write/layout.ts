// Where the texts of a document are on the screen. Not a page: panes inside the tab, as the program shows a book
// with its commentaries (the owner's design):
//   – the main text scrolls in the middle, and a text side by side shares its scroll, paragraph against paragraph:
//     both are rows of ONE grid, so a row is as tall as its taller side with nothing measured;
//   – every other text is a pane of its own, beside the main text or under it, scrolled by itself; when the main
//     text is scrolled, a pane of notes follows it to the note of the first place on the screen.
// The panes are the document's own nodes (the editor draws one document), put in their places by a style sheet
// this file writes; the lines between them are dragged.
import type { EditorView } from 'prosemirror-view';
import { streams } from './schema.ts';

export interface ViewConf {
  /** percent of the width that the panes beside take, and of the height that the panes under take */
  sideW: number;
  lowH: number;
}
export const viewDefaults = (): ViewConf => ({ sideW: 36, lowH: 32 });

/** the strip of the ground around a text's sheet (#wscroll in write.css has the same), and between two panes in a row */
const STRIP = 12;
/** the main text's own margin at its sides (.ProseMirror in write.css), and the room between two texts side by side */
const SIDE = 44;
const GAP = 68;
/** and that room where the texts are narrow */
const GAP_LOW = 36;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const q = (id: string): string => id.replace(/["\\]/g, '');

export class Layout {
  private sheet = document.createElement('style');
  private hot = document.createElement('style');
  private gSide = document.createElement('div');
  private gLow = document.createElement('div');
  private key = '';
  /** the size of the document's regular style, points (0 = it has none, and the texts have the writing's own) */
  base = 0;
  private anchors = new Map<string, HTMLElement[]>();
  private raf = 0;
  /** the pane the user is scrolling himself: it is not moved under his hand */
  private held: string | null = null;

  constructor(
    private view: EditorView,
    private stage: HTMLElement,
    private scroll: HTMLElement,
    private conf: ViewConf,
    private changed: () => void,
  ) {
    document.head.append(this.sheet, this.hot);
    this.gSide.className = 'wgut wgut-side';
    this.gLow.className = 'wgut wgut-low';
    this.gSide.title = this.gLow.title = 'גרירה: שינוי גודל החלוניות';
    stage.append(this.gSide, this.gLow);
    this.drag(this.gSide, (x, _y, r) => {
      this.conf.sideW = Math.max(15, Math.min(70, ((x - r.left) / r.width) * 100));
    });
    this.drag(this.gLow, (_x, y, r) => {
      this.conf.lowH = Math.max(12, Math.min(75, ((r.bottom - y) / r.height) * 100));
    });
    new ResizeObserver(() => this.update(true)).observe(stage);
    scroll.addEventListener('scroll', () => this.syncSoon(), { passive: true });
    view.dom.addEventListener(
      'wheel',
      (ev) => {
        const pane = ev.target instanceof Element ? ev.target.closest<HTMLElement>('section.ws[data-at="side"], section.ws[data-at="below"]') : null;
        this.held = pane ? str(pane.dataset['id']) : null;
      },
      { passive: true },
    );
  }

  private drag(g: HTMLElement, move: (x: number, y: number, r: DOMRect) => void): void {
    g.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      g.setPointerCapture(ev.pointerId);
      g.classList.add('on');
      const on = (e: PointerEvent): void => {
        move(e.clientX, e.clientY, this.stage.getBoundingClientRect());
        this.update(true);
      };
      const off = (): void => {
        g.classList.remove('on');
        g.removeEventListener('pointermove', on);
        g.removeEventListener('pointerup', off);
        g.removeEventListener('pointercancel', off);
        this.changed();
      };
      g.addEventListener('pointermove', on);
      g.addEventListener('pointerup', off);
      g.addEventListener('pointercancel', off);
    });
  }

  /** Writes the places anew when the texts, their places or the window's size changed. */
  update(force = false): void {
    const ss = streams(this.view.state.doc);
    const r = this.stage.getBoundingClientRect();
    const key = ss.map((s) => s.id + ':' + s.kind + ':' + str(s.node.attrs['at']) + ':' + str(s.node.attrs['font']) + ':' + Number(s.node.attrs['size'])).join('|') + `|${Math.round(r.width)}x${Math.round(r.height)}|${this.conf.sideW}|${this.conf.lowH}`;
    if (key === this.key && !force) return;
    this.key = key;
    const cols = ss.filter((s) => s.kind === 'main' || s.kind === 'par');
    const side = ss.filter((s) => s.kind !== 'main' && s.kind !== 'par' && s.node.attrs['at'] !== 'below');
    const low = ss.filter((s) => s.kind !== 'main' && s.kind !== 'par' && s.node.attrs['at'] === 'below');
    const sideW = side.length ? Math.round((r.width * this.conf.sideW) / 100) : 0;
    const lowH = low.length ? Math.round((r.height * this.conf.lowH) / 100) : 0;
    // the main text keeps to the right, the panes beside it to the left (a Hebrew page begins at the right)
    this.scroll.style.left = sideW + 'px';
    this.scroll.style.bottom = lowH + 'px';
    this.gSide.style.display = side.length ? '' : 'none';
    this.gSide.style.left = sideW - 3 + 'px';
    this.gLow.style.display = low.length ? '' : 'none';
    this.gLow.style.bottom = lowH - 3 + 'px';
    this.gLow.style.left = sideW + 'px';
    let css = `.ProseMirror{grid-template-columns:repeat(${cols.length},minmax(0,1fr))}`;
    if (cols.length > 1) {
      // texts side by side are rows of one grid, so the strip that parts them into sheets is drawn in their ground
      const n = cols.length;
      const gap = (r.width - sideW) / n < 420 ? GAP_LOW : GAP;
      const stops = ['var(--paper) 0'];
      for (let k = 1; k < n; k++) {
        const at = (d: number): string => `calc((100% - ${2 * SIDE + gap * (n - 1)}px) * ${k / n} + ${SIDE + gap * (k - 0.5) + d}px)`;
        const [a, b] = [at(-STRIP / 2), at(STRIP / 2)];
        const [a1, b1] = [at(-STRIP / 2 - 1), at(STRIP / 2 + 1)];
        stops.push(`var(--paper) ${a1}`, `var(--line) ${a1}`, `var(--line) ${a}`, `var(--bg) ${a}`, `var(--bg) ${b}`, `var(--line) ${b}`, `var(--line) ${b1}`, `var(--paper) ${b1}`);
      }
      css += `.ProseMirror{max-width:none;column-gap:${gap}px;background:linear-gradient(to left,${stops.join(',')})}`;
    }
    cols.forEach((s, n) => {
      css += `.ProseMirror>section[data-id="${q(s.id)}"]>*{grid-column:${n + 1}}`;
    });
    side.forEach((s, n) => {
      const h = r.height / side.length;
      const [a, b] = [n ? STRIP / 2 : STRIP, n < side.length - 1 ? STRIP / 2 : STRIP];
      css += `.ProseMirror>section[data-id="${q(s.id)}"]{left:${Math.round(r.left + STRIP)}px;top:${Math.round(r.top + n * h + a)}px;width:${sideW - 3 - 2 * STRIP}px;height:${Math.round(h - a - b)}px}`;
    });
    low.forEach((s, n) => {
      const w = (r.width - sideW) / low.length;
      // the first of them at the right, as the text is read
      const [a, b] = [n < low.length - 1 ? STRIP / 2 : STRIP, n ? STRIP / 2 : STRIP];
      css += `.ProseMirror>section[data-id="${q(s.id)}"]{left:${Math.round(r.left + sideW + (low.length - 1 - n) * w + a)}px;top:${Math.round(r.bottom - lowH + 3 + STRIP)}px;width:${Math.round(w - a - b)}px;height:${lowH - 3 - 2 * STRIP}px}`;
    });
    for (const s of ss) {
      const font = str(s.node.attrs['font']);
      const size = Number(s.node.attrs['size']) || 0;
      if (!font && !size) continue;
      const sec = `.ProseMirror>section[data-id="${q(s.id)}"]`;
      const sel = s.kind === 'main' || s.kind === 'par' ? sec + '>*' : sec;
      // the text's own comes before the regular style's (a paragraph of another style keeps that style's)
      css += `${sec} p:not([class*="st-"]){${font ? `font-family:"${font.replace(/["\\;{}]/g, '')}",var(--wfont);` : ''}${size && this.base ? `font-size:${(this.base * Math.max(50, Math.min(200, size))) / 100}pt;` : ''}}`;
      css += `${sel}{${font ? `font-family:"${font.replace(/["\\;{}]/g, '')}",var(--wfont);` : ''}${size ? `font-size:${Math.max(50, Math.min(200, size))}%;` : ''}}`;
    }
    this.sheet.textContent = css;
    this.docChanged();
  }

  /** the document changed: the places of the anchors on the page are not known any more */
  docChanged(): void {
    this.anchors.clear();
  }

  /** Marks what belongs together with the cursor's place: a note and its place in the main text, tied words. */
  mark(aid: string | null, group: string | null): void {
    let css = '';
    if (aid) {
      const a = q(aid);
      css += `sup.wfn[data-aid="${a}"],span.wdh[data-aid="${a}"]{background:var(--whot);border-radius:3px}.wnote[data-aid="${a}"]{background:var(--whot2)}`;
    }
    if (group) css += `span.wwl[data-g="${q(group)}"]{background:var(--whot);border-radius:3px;box-shadow:0 0 0 1px var(--wbrand)}`;
    if (this.hot.textContent !== css) this.hot.textContent = css;
  }

  private pane(id: string): HTMLElement | null {
    return this.view.dom.querySelector<HTMLElement>(`:scope > section.ws[data-id="${q(id)}"]`);
  }

  /** Brings a note to the top of its pane. */
  showNote(sid: string, aid: string, force = false): void {
    const pane = this.pane(sid);
    const note = pane?.querySelector<HTMLElement>(`.wnote[data-aid="${q(aid)}"]`);
    if (!pane || !note) return;
    const top = note.offsetTop - 30;
    if (force || top < pane.scrollTop || note.offsetTop + Math.min(note.offsetHeight, pane.clientHeight - 40) > pane.scrollTop + pane.clientHeight) pane.scrollTop = Math.max(0, top);
  }

  syncSoon(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.sync();
    });
  }

  /** The panes of notes follow the main text: each to the note of the first of its places on the screen. */
  private sync(): void {
    const top = this.scroll.getBoundingClientRect().top + 4;
    const focus = this.view.hasFocus() ? this.view.domAtPos(this.view.state.selection.from).node : null;
    for (const s of streams(this.view.state.doc)) {
      if (s.kind !== 'notes' && s.kind !== 'dh') continue;
      const pane = this.pane(s.id);
      if (!pane || this.held === s.id || (focus && pane.contains(focus))) continue;
      let list = this.anchors.get(s.id);
      if (!list) {
        list = [...this.view.dom.querySelectorAll<HTMLElement>(`sup.wfn[data-sid="${q(s.id)}"],span.wdh[data-sid="${q(s.id)}"]`)];
        this.anchors.set(s.id, list);
      }
      // the first anchor that is not above the screen (they are in the order of the page)
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const el = list[mid];
        if (el && el.getBoundingClientRect().bottom < top) lo = mid + 1;
        else hi = mid;
      }
      const first = list[lo] ?? list[list.length - 1];
      const aid = first?.dataset['aid'];
      if (aid) this.showNote(s.id, aid, true);
    }
    this.held = null;
  }
}
