// The panes of the right-hand bar (the owner's design, Dec 28 2026): each button of the bar opens ONE pane beside
// it, and a pane is live — what is chosen in it is done at once, with no "apply". The font pane and the paragraph
// pane act on the words and the paragraph of the cursor, or on a whole style (the switch at their head).
import type { Node as PMNode } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import type { Command, EditorState } from 'prosemirror-state';
import { isInTable } from 'prosemirror-tables';
import { actBtn, actRow } from './acts.ts';
import { BUILTIN, styleIds, styleName } from './app.ts';
import type { App, StyleDef } from './app.ts';
import { BGS, COLORS, OPEN_ROWS, SIZES } from './bar.ts';
import { blockAttr, markOn, markValue, moveBlock, peelMark, setBlockAttr, setMark, setStyle, styleOf } from './commands.ts';
import { findClose, findReplace, findSet, findState, findStep } from './find.ts';
import { DOC_ID, HOST, call, errText, esc, icon } from './host.ts';
import { analysisOf } from './links.ts';
import { MARK_SIZES, WRAPS, headCss, markLook, markSays, markText, refCss } from './marks.ts';
import type { MarkLook } from './marks.ts';
import { openPages } from './pages.ts';
import { fmtOf, newId, schema, streams } from './schema.ts';
import { headings } from './views.ts';

export interface PaneDef {
  id: string;
  name: string;
  /** one line under the name, in the button's tip */
  tip: string;
  ic: string;
  key?: string;
  draw(box: HTMLElement): void;
  /** the cursor moved or the text changed */
  update?(box: HTMLElement): void;
  closed?(): void;
}
export interface PaneCtx {
  cmd(name: string, from: HTMLElement | { x: number; y: number }): void;
  close(): void;
  pinned(id: string): boolean;
  /** the time worked on the document, ms */
  worked(): number;
  /** the element the texts stand in: the pages are shown in their place */
  work: HTMLElement;
  /** the document without the text of the limited book it is on */
  bare(): Promise<EditorState>;
}
/** which style the font and the paragraph panes act on ('' = the words and the paragraph of the cursor) */
export const tgt = { style: '' };

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const q = <T extends HTMLElement = HTMLElement>(box: ParentNode, sel: string): T | null => box.querySelector<T>(sel);
const ALIGN: Record<string, string> = { right: 'לימין', center: 'למרכז', left: 'לשמאל', justify: 'לשני הצדדים', last: 'לשני הצדדים, שורה אחרונה באמצע' };
const FMT_MARKS = ['strong', 'em', 'underline', 'strike', 'sup', 'sub', 'font', 'size', 'color', 'bg'];

export function makePanes(app: App, ctx: PaneCtx): PaneDef[] {
  const view = app.view;
  const exec = (c: Command): void => {
    c(view.state, view.dispatch, view);
    view.focus();
  };
  const styleNow = (): string => styleOf(view.state) || 'normal';
  /** changes a style: every paragraph of it follows at once */
  const styleSet = (id: string, change: (s: StyleDef) => void): void => {
    const s: StyleDef = { ...(app.styles[id] ?? { name: styleName(app.styles, id) }) };
    change(s);
    app.styles[id] = s;
    app.restyle();
    app.touch();
    app.redraw();
  };
  /** the letters of a style's paragraphs that had a font (a size, a colour) of their own follow the style again */
  const peel = (id: string, mark: string): void => {
    peelMark(id, mark)(view.state, view.dispatch, view);
  };
  const styleDef = (id: string): StyleDef => app.styles[id] ?? { name: styleName(app.styles, id) };

  /* ---------- on what the pane acts ---------- */
  const tgtHead = (what: string): string =>
    `<div class="wtgt" role="group" aria-label="על מה העיצוב חל"><button type="button" data-tg="" title="${what}\nמה שתבחרו כאן יחול רק במקום שהסמן בו.">${what}</button><button type="button" data-tg="style" title="סגנון שלם\nמה שתבחרו כאן יחול על כל הפסקאות של הסגנון, בכל הספר.">סגנון שלם</button></div><label class="wfld wtgs"><span>הסגנון שמעצבים</span><select data-tgs aria-label="הסגנון שמעצבים"></select></label>`;
  const tgtUpdate = (box: HTMLElement): void => {
    box.classList.toggle('onstyle', !!tgt.style);
    box.querySelectorAll<HTMLElement>('[data-tg]').forEach((b) => b.classList.toggle('on', (b.dataset['tg'] === 'style') === !!tgt.style));
    const lab = q(box, '.wtgs');
    const sel = q<HTMLSelectElement>(box, '[data-tgs]');
    if (!lab || !sel) return;
    lab.hidden = !tgt.style;
    if (!tgt.style || document.activeElement === sel) return;
    sel.innerHTML = styleIds(app.styles)
      .map((id) => `<option value="${esc(id)}"${id === tgt.style ? ' selected' : ''}>${esc(styleName(app.styles, id))}</option>`)
      .join('');
  };
  const tgtWire = (box: HTMLElement, redraw: () => void): void => {
    box.addEventListener('click', (ev) => {
      const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tg]') : null;
      if (!b) return;
      tgt.style = b.dataset['tg'] === 'style' ? styleNow() : '';
      redraw();
    });
    box.addEventListener('change', (ev) => {
      if (!(ev.target instanceof HTMLSelectElement) || ev.target.dataset['tgs'] === undefined) return;
      tgt.style = ev.target.value;
      redraw();
    });
    // a button of the bar that a style has too (bold, italic, the side) sets the style, while a style is what is designed
    box.addEventListener(
      'click',
      (ev) => {
        const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('button[data-c]') : null;
        const c = b?.dataset['c'] ?? '';
        if (!b || !tgt.style) return;
        const id = tgt.style;
        if (c === 'strong' || c === 'em') {
          const k = c === 'strong' ? 'bold' : 'italic';
          styleSet(id, (s) => (s[k] = !s[k]));
          if (!app.styles[id]?.[k]) peel(id, c);
        } else if (c.startsWith('al-')) {
          const a = c.slice(3);
          styleSet(id, (s) => {
            if (s.align === a) delete s.align;
            else s.align = a;
          });
        } else return;
        ev.stopPropagation();
      },
      true,
    );
  };
  const numVal = (el: HTMLInputElement | HTMLSelectElement): number | null => {
    const n = Number(el.value);
    return el.value === '' || !Number.isFinite(n) ? null : n;
  };
  const put = (box: HTMLElement, f: string, v: string, hint = ''): void => {
    const el = q<HTMLInputElement | HTMLSelectElement>(box, `[data-s="${f}"]`);
    if (!el || document.activeElement === el) return;
    el.value = v;
    if (el instanceof HTMLInputElement && el.type === 'number') el.placeholder = hint || 'רגיל';
  };
  const swatches = (mark: 'color' | 'bg'): string =>
    `<div class="wsw" data-sw="${mark}">${(mark === 'color' ? COLORS : BGS).map((c) => `<button type="button" data-v="${c}" style="background:${c}" title="${c}" aria-label="${c}"></button>`).join('')}<button type="button" class="none" data-v="">${mark === 'color' ? 'צבע הסגנון' : 'בלי רקע'}</button></div>`;
  const num = (f: string, t: string, tip: string, min: number, max: number, step: number): string => `<label class="wfld sm" title="${esc(t + '\n' + tip)}"><span>${t}</span><input type="number" data-s="${f}" min="${min}" max="${max}" step="${step}"></label>`;

  /* ---------- the font ---------- */
  const font: PaneDef = {
    id: 'font',
    name: 'גופן',
    tip: 'כל מה ששייך לאותיות: גופן, גודל, הדגשה וצבע.',
    ic: 'wfont',
    draw(box) {
      box.innerHTML = `${tgtHead('מילים מסומנות')}
        <label class="wfld"><span>גופן</span><select data-s="font" aria-label="גופן"></select></label>
        <div class="wprow"><label class="wfld sm" title="גודל האותיות\nבנקודות, כמו ב־Word."><span>גודל</span><input type="number" data-s="size" min="6" max="96" step="0.5" list="wSizes"></label><datalist id="wSizes">${SIZES.map((s) => `<option value="${s}">`).join('')}</datalist>
        <div class="wpbtns">${actBtn('strong')}${actBtn('em')}${actBtn('underline')}</div></div>
        <div class="wplab">צבע האותיות</div>${swatches('color')}
        <details class="wmore"><summary title="מפורטות\nמה שצריך לעיתים רחוקות יותר.">מפורטות</summary>
          <div class="wpbtns">${actBtn('strike')}${actBtn('sup')}${actBtn('sub')}${actBtn('clear')}${actBtn('paint')}</div>
          <div class="wplab">צבע רקע</div>${swatches('bg')}
        </details>`;
      tgtWire(box, () => font.update?.(box));
      box.addEventListener('change', (ev) => {
        const el = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement ? ev.target : null;
        const f = el?.dataset['s'];
        if (!el || !f) return;
        const n = numVal(el);
        if (tgt.style) {
          styleSet(tgt.style, (s) => {
            if (f === 'font') {
              if (el.value) s.font = el.value;
              else delete s.font;
            } else if (f === 'size') {
              if (n === null) delete s.size;
              else s.size = n;
            }
          });
          if (f === 'font' || f === 'size') peel(tgt.style, f);
        } else if (f === 'font') exec(setMark('font', el.value ? { f: el.value } : null));
        else if (f === 'size') exec(setMark('size', n ? { s: n } : null));
      });
      box.addEventListener('click', (ev) => {
        const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.wsw [data-v]') : null;
        const mark = b?.closest<HTMLElement>('[data-sw]')?.dataset['sw'];
        if (!b || (mark !== 'color' && mark !== 'bg')) return;
        const c = b.dataset['v'] ?? '';
        if (!tgt.style) return exec(setMark(mark, c ? { c } : null));
        if (mark === 'color') {
          styleSet(tgt.style, (s) => {
            if (c) s.color = c;
            else delete s.color;
          });
          peel(tgt.style, 'color');
        }
      });
      font.update?.(box);
    },
    update(box) {
      tgtUpdate(box);
      const st = tgt.style ? styleDef(tgt.style) : null;
      const fsel = q<HTMLSelectElement>(box, '[data-s="font"]');
      const cur = st ? (st.font ?? '') : (markValue(view.state, 'font', 'f') ?? '');
      // drawn again when the computer's fonts come in, even with the list in hand: until then it is nearly empty
      const says = [st ? 1 : 0, cur, app.fonts.length, app.fontsIn ? 1 : 0].join('|');
      if (fsel && fsel.dataset['says'] !== says) {
        fsel.dataset['says'] = says;
        // a font a style has from a Word file, which this computer may lack, is still its font
        const list = cur && !app.fonts.includes(cur) ? [cur, ...app.fonts] : app.fonts;
        fsel.innerHTML = `<option value="">${st ? 'הגופן הרגיל של הכתיבה' : 'גופן הסגנון'}</option>` + list.map((f) => `<option${f === cur ? ' selected' : ''}>${esc(f)}</option>`).join('') + (app.fontsIn ? '' : '<option disabled>טוען את הגופנים שבמחשב…</option>');
      }
      const size = st ? (st.size ? String(st.size) : '') : (markValue(view.state, 'size', 's') ?? '');
      put(box, 'size', size === '0' ? '' : size, st ? 'רגיל' : 'הסגנון');
      const color = st ? (st.color ?? '') : (markValue(view.state, 'color', 'c') ?? '');
      box.querySelectorAll<HTMLElement>('[data-sw="color"] [data-v]').forEach((b) => b.classList.toggle('on', (b.dataset['v'] ?? '') === color));
      for (const c of ['underline', 'strike', 'sup', 'sub', 'clear', 'paint']) box.querySelectorAll<HTMLButtonElement>(`[data-c="${c}"]`).forEach((b) => (b.disabled = !!st));
      box.querySelectorAll<HTMLButtonElement>('[data-sw="bg"] button').forEach((b) => (b.disabled = !!st));
      if (st) {
        q(box, '[data-c="strong"]')?.classList.toggle('on', !!st.bold);
        q(box, '[data-c="em"]')?.classList.toggle('on', !!st.italic);
      }
    },
  };

  /* ---------- the paragraph ---------- */
  const FMT: Record<string, 'b' | 'a' | 'l' | 'f'> = { before: 'b', after: 'a', line: 'l', first: 'f' };
  const par: PaneDef = {
    id: 'par',
    name: 'פסקה',
    tip: 'כל מה ששייך לפסקה: יישור, רווחים, כניסה, רשימות ומילת פתיחה.',
    ic: 'wpar',
    draw(box) {
      box.innerHTML = `${tgtHead('הפסקה הזאת')}
        <div class="wplab">יישור</div><div class="wpbtns">${actBtn('al-right')}${actBtn('al-center')}${actBtn('al-left')}${actBtn('al-justify')}${actBtn('al-last')}${actBtn('al-full')}</div>
        <div class="wplab">רשימה וכניסה</div><div class="wpbtns">${actBtn('ul')}${actBtn('ol')}${actBtn('olheb')}${actBtn('outdent')}${actBtn('indent')}</div>
        <div class="wplab">רווחים</div>
        <div class="wpgrid">${num('before', 'לפני הפסקה', 'רווח מעל הפסקה, בשורות.', 0, 6, 0.1)}${num('after', 'אחרי הפסקה', 'רווח מתחת לפסקה, בשורות.', 0, 6, 0.1)}${num('line', 'גובה שורה', 'המרחק משורה לשורה: 1.5 הוא הרגיל.', 1, 3, 0.05)}${num('first', 'שורה ראשונה', 'כמה נכנסת השורה הראשונה של הפסקה פנימה.', 0, 6, 0.5)}</div>
        <label class="wfld" title="מילת פתיחה גדולה\nהמילה הראשונה של הפסקה גדולה, בגובה שורה אחת או כמה שורות."><span>מילת פתיחה גדולה</span><select data-s="open"></select></label>
        <label class="wfld" data-only="style"><span>באילו פסקאות</span><select data-s="openAt"><option value="">הראשונה אחרי כל כותרת</option><option value="all">כל הפסקאות</option></select></label>
        <details class="wmore" data-only="sel"><summary title="מפורטות\nמה שצריך לעיתים רחוקות יותר.">מפורטות</summary>
          <button type="button" class="wrow" data-mv="-1" title="העברת הפסקה למעלה (Alt+Shift+↑)\nהפסקה מחליפה מקום עם זו שלפניה.">${icon('wup')}<span>העברת הפסקה למעלה</span></button>
          <button type="button" class="wrow" data-mv="1" title="העברת הפסקה למטה (Alt+Shift+↓)\nהפסקה מחליפה מקום עם זו שאחריה.">${icon('wdown')}<span>העברת הפסקה למטה</span></button>
        </details>`;
      tgtWire(box, () => par.update?.(box));
      box.addEventListener('change', (ev) => {
        const el = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement ? ev.target : null;
        const f = el?.dataset['s'];
        if (!el || !f) return;
        const n = numVal(el);
        if (tgt.style)
          return styleSet(tgt.style, (s) => {
            if (f === 'before' || f === 'after' || f === 'line' || f === 'first') {
              if (n === null) delete s[f];
              else s[f] = n;
            } else if (f === 'open') {
              if (n && n > 0) s.open = n;
              else delete s.open;
            } else if (f === 'openAt') {
              if (el.value) s.openAt = el.value;
              else delete s.openAt;
            }
          });
        const k = FMT[f];
        if (k) {
          const now = { ...(fmtOf(blockAttr(view.state, 'fmt')) ?? {}) };
          if (n === null) delete now[k];
          else now[k] = n;
          exec(setBlockAttr('fmt', fmtOf(now)));
        } else if (f === 'open') exec(setBlockAttr('open', n));
      });
      box.addEventListener('click', (ev) => {
        const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-mv]') : null;
        if (b) exec(moveBlock(b.dataset['mv'] === '1' ? 1 : -1));
      });
      par.update?.(box);
    },
    update(box) {
      tgtUpdate(box);
      const st = tgt.style ? styleDef(tgt.style) : null;
      box.querySelectorAll<HTMLElement>('[data-only]').forEach((e) => (e.hidden = (e.dataset['only'] === 'style') !== !!st || (!!st && /^h[1-4]$/.test(tgt.style))));
      const own = fmtOf(blockAttr(view.state, 'fmt')) ?? {};
      const base = styleDef(styleNow());
      const show = (f: 'before' | 'after' | 'line' | 'first'): void => {
        const k = FMT[f];
        const v = st ? st[f] : k ? own[k] : undefined;
        put(box, f, v === undefined ? '' : String(v), st ? 'רגיל' : base[f] === undefined ? 'הסגנון' : String(base[f]));
      };
      show('before');
      show('after');
      show('line');
      show('first');
      const osel = q<HTMLSelectElement>(box, '[data-s="open"]');
      if (osel && document.activeElement !== osel) {
        const cur = st ? String(st.open ?? 0) : blockAttr(view.state, 'open') === null || blockAttr(view.state, 'open') === undefined ? '' : String(blockAttr(view.state, 'open'));
        osel.innerHTML = (st ? '' : '<option value="">כמו בסגנון</option>') + OPEN_ROWS.map(([n, t]) => `<option value="${n}"${String(n) === cur ? ' selected' : ''}>${t}</option>`).join('');
        osel.disabled = !!st && /^h[1-4]$/.test(tgt.style);
      }
      put(box, 'openAt', st?.openAt ?? '');
      for (const c of ['ul', 'ol', 'olheb', 'outdent', 'indent']) box.querySelectorAll<HTMLButtonElement>(`[data-c="${c}"]`).forEach((b) => (b.disabled = !!st));
      if (st) for (const a of Object.keys(ALIGN)) q(box, `[data-c="al-${a}"]`)?.classList.toggle('on', st.align === a);
      box.querySelectorAll<HTMLButtonElement>('[data-mv]').forEach((b) => (b.disabled = !moveBlock(b.dataset['mv'] === '1' ? 1 : -1)(view.state)));
    },
  };

  /* ---------- the styles ---------- */
  let editing = '';
  const groupOf = (id: string): string => app.styles[id]?.group || (/^h[1-4]$/.test(id) || id === 'title' ? 'כותרות' : id in BUILTIN ? 'טקסט' : 'הסגנונות שלי');
  /** what was done by hand at the cursor, over what its style gives */
  const manual = (): string[] => {
    const st = view.state;
    const out: string[] = [];
    const names: [string, string][] = [
      ['strong', 'מודגש'],
      ['em', 'נטוי'],
      ['underline', 'קו תחתון'],
      ['strike', 'קו חוצה'],
      ['sup', 'כתב עילי'],
      ['sub', 'כתב תחתי'],
    ];
    for (const [m, t] of names) if (markOn(st, m)) out.push(t);
    const f = markValue(st, 'font', 'f');
    if (f) out.push('גופן ' + f);
    const s = markValue(st, 'size', 's');
    if (s && s !== '0') out.push('גודל ' + s);
    if (markValue(st, 'color', 'c')) out.push('צבע אותיות');
    if (markValue(st, 'bg', 'c')) out.push('צבע רקע');
    const a = str(blockAttr(st, 'align'));
    if (a) out.push('יישור ' + (ALIGN[a] ?? a));
    if (fmtOf(blockAttr(st, 'fmt'))) out.push('רווחים של הפסקה');
    if (Number(blockAttr(st, 'indent')) > 0) out.push('כניסה');
    const o = blockAttr(st, 'open');
    if (o !== null && o !== undefined) out.push(Number(o) > 0 ? 'מילת פתיחה גדולה' : 'בלי מילת פתיחה');
    return out;
  };
  const clearManual = (): void => {
    const st = view.state;
    const { $from, $to, empty } = st.selection;
    const from = empty ? $from.start() : st.selection.from;
    const to = empty ? $from.end() : st.selection.to;
    const tr = st.tr;
    for (const n of FMT_MARKS) {
      const t = schema.marks[n];
      if (t) tr.removeMark(from, to, t);
    }
    st.doc.nodesBetween($from.start(), $to.end(), (node, pos) => {
      if (!node.isTextblock) return true;
      const a: Record<string, unknown> = { ...node.attrs };
      if ('align' in a) a['align'] = '';
      if ('fmt' in a) a['fmt'] = null;
      if ('indent' in a) a['indent'] = 0;
      if ('open' in a) a['open'] = null;
      tr.setNodeMarkup(pos, null, a);
      return false;
    });
    view.dispatch(tr.setStoredMarks([]));
    view.focus();
  };
  const lookCss = (s: StyleDef, id: string): string => {
    const d: string[] = [];
    if (s.font) d.push(`font-family:"${s.font.replace(/["\\;{}<>]/g, '')}",var(--wfont)`);
    else d.push('font-family:var(--wfont)');
    // in the list a style is written in its look, at a size that is read: its own size only against the others'
    const base = id === 'title' ? 20 : id === 'h1' ? 19 : id === 'h2' ? 17 : id === 'h3' ? 15.5 : id === 'small' ? 12.5 : 15;
    d.push(`font-size:${s.size ? Math.max(12.5, Math.min(21, (s.size / 13) * 15)) : base}px`);
    if (s.bold ?? (/^h[1-4]$/.test(id) || id === 'title')) d.push('font-weight:700');
    if (s.italic) d.push('font-style:italic');
    if (s.color && /^#[0-9a-f]{3,8}$/i.test(s.color)) d.push(`color:${s.color}`);
    return d.join(';');
  };
  /* ---------- the look of the notes' marks: `<the text's id>|rm` in the main text, `|nm` at the note's head ---------- */
  let marking = '';
  const markAt = (key: string): { pos: number; node: PMNode; f: 'rm' | 'nm'; look: MarkLook } | null => {
    const [sid, f] = key.split('|');
    const st = streams(view.state.doc).find((x) => x.id === sid && x.kind === 'notes');
    if (!st || (f !== 'rm' && f !== 'nm')) return null;
    return { pos: st.pos, node: st.node, f, look: markLook(st.node.attrs[f]) };
  };
  const markSet = (change: (l: MarkLook) => void): void => {
    const at = markAt(marking);
    if (!at) return;
    const look = { ...at.look };
    change(look);
    view.dispatch(view.state.tr.setNodeMarkup(at.pos, null, { ...at.node.attrs, [at.f]: Object.keys(look).length ? look : null }));
  };
  const drawMarks = (box: HTMLElement): void => {
    const list = q(box, '.wmarks');
    const ed = q(box, '.wmedit');
    if (!list || !ed) return;
    const ns = streams(view.state.doc).filter((x) => x.kind === 'notes');
    const html = ns.length
      ? `<h5 title="הפניות להערות\nאיך נראה הסימן של הערה: במקום שלו בטקסט, ובראש ההערה עצמה. לכל טקסט של הערות בנפרד.">הפניות להערות</h5>` +
        ns
          .map((x) => {
            const name = str(x.node.attrs['name']) || 'הערות';
            const row = (f: 'rm' | 'nm', what: string, tip: string): string => {
              const look = markLook(x.node.attrs[f]);
              const key = x.id + '|' + f;
              const css = f === 'rm' ? refCss(look) : headCss(look);
              return `<button type="button" class="wmk${key === marking ? ' on' : ''}" data-mk="${esc(key)}" title="${esc(what + ' (' + name + ')\n' + tip)}"><span class="wmkn">${what}<small>${esc(name)}</small></span><span class="wmks" data-up="${(look.up ?? f === 'rm') ? 1 : 0}"><i style="${esc(css)}">${esc(markText(str(x.node.attrs['mark']) === 'let' ? 'א' : '1', look))}</i></span><em>${esc(markSays(look, f === 'nm'))}</em></button>`;
            };
            return row('rm', 'ההפניה בטקסט', 'הסימן שעומד בטקסט הראשי, במקום שההערה שייכת אליו.') + row('nm', 'הסימן בראש ההערה', 'הסימן שפותח את ההערה עצמה.');
          })
          .join('')
      : '';
    if (list.dataset['h'] !== html) {
      list.innerHTML = html;
      list.dataset['h'] = html;
    }
    const at = markAt(marking);
    const shown = !ed.hidden && ed.dataset['id'] === marking;
    ed.hidden = !at;
    if (!at) return;
    const sig = marking + JSON.stringify(at.look);
    if (ed.dataset['sig'] === sig) return;
    ed.dataset['id'] = marking;
    ed.dataset['sig'] = sig;
    const head = at.f === 'nm';
    const l = at.look;
    ed.innerHTML = `<h5>${head ? 'הסימן בראש ההערה' : 'ההפניה בטקסט'}: ${esc(str(at.node.attrs['name']) || 'הערות')}</h5>
      <label class="wchk" title="מוגבהת\nהסימן קטן ומורם מעל השורה. בלי זה הוא עומד על השורה כמו שאר האותיות."><input type="checkbox" data-m="up"${(l.up ?? !head) ? ' checked' : ''}><span>מוגבהת מעל השורה</span></label>
      <label class="wchk" title="מודגשת\nהסימן באות עבה."><input type="checkbox" data-m="b"${(l.b ?? head) ? ' checked' : ''}><span>מודגשת</span></label>
      <div class="wprow"><label class="wfld" title="גודל\nבאחוזים מגודל האותיות שסביב הסימן."><span>גודל</span><select data-m="size"><option value="">כרגיל</option>${MARK_SIZES.map((n) => `<option value="${n}"${l.size === n ? ' selected' : ''}>${n}%</option>`).join('')}</select></label>
      <label class="wfld" title="מה סביב הסימן\nסוגריים סביבו, נקודה אחריו, או כלום."><span>סביב הסימן</span><select data-m="wrap">${WRAPS.map(([w, n]) => `<option value="${esc(w)}"${(l.wrap ?? '') === w ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="wfld"><span>צבע</span><div class="wsw" data-msw>${COLORS.map((c) => `<button type="button" data-v="${c}" class="${l.color === c ? 'on' : ''}" style="background:${c}" title="${c}" aria-label="${c}"></button>`).join('')}<button type="button" class="none${l.color ? '' : ' on'}" data-v="">כרגיל</button></div></div>
      <button type="button" class="wlink" data-mreset title="חזרה לרגיל\nהסימן חוזר להיראות כפי שהתוכנה קבעה.">חזרה לרגיל</button>`;
    if (!shown) ed.scrollIntoView({ block: 'nearest' });
  };

  const styles: PaneDef = {
    id: 'styles',
    name: 'סגנונות',
    tip: 'כל הסגנונות של הספר, ומה חל במקום שהסמן בו.',
    ic: 'wstyles',
    draw(box) {
      box.innerHTML = `<div class="winsp"><h4 title="מה חל כאן\nהסגנון של הפסקה שהסמן בה, ומה ששיניתם בה ביד.">מה חל כאן</h4>
          <div class="wirow"><span>סגנון הפסקה</span><b data-i="style"></b></div>
          <div class="wirow"><span>שינויים ביד</span><em data-i="manual"></em></div>
          <button type="button" class="wlink" data-clearall title="ניקוי השינויים\nמסיר את מה שנעשה ביד, והפסקה חוזרת להיראות כמו הסגנון שלה.">ניקוי השינויים</button></div>
        <div class="wslist"></div>
        <button type="button" class="wrow" data-new title="סגנון חדש\nנוצר מהסגנון של הפסקה שהסמן בה, ואפשר לשנות אותו.">${icon('plus')}<span>סגנון חדש</span></button>
        <div class="wsedit" hidden></div>
        <div class="wmarks"></div>
        <div class="wmedit" hidden></div>`;
      box.addEventListener('click', (ev) => {
        const t = ev.target instanceof Element ? ev.target : null;
        const mk = t?.closest<HTMLElement>('[data-mk]');
        const msw = t?.closest<HTMLElement>('.wmedit [data-msw] [data-v]');
        if (mk) {
          marking = marking === mk.dataset['mk'] ? '' : str(mk.dataset['mk']);
          styles.update?.(box);
          return;
        }
        if (msw) {
          const v = str(msw.dataset['v']);
          markSet((l) => {
            if (v) l.color = v;
            else delete l.color;
          });
          return;
        }
        if (t?.closest('[data-mreset]')) {
          markSet((l) => {
            for (const k of Object.keys(l)) delete (l as Record<string, unknown>)[k];
          });
          return;
        }
        const ed = t?.closest<HTMLElement>('[data-ed]');
        const pick = t?.closest<HTMLElement>('.wslist [data-id]');
        const cur = editing;
        if (ed) {
          editing = editing === ed.dataset['ed'] ? '' : str(ed.dataset['ed']);
          styles.update?.(box);
        } else if (pick) exec(setStyle(str(pick.dataset['id'])));
        else if (t?.closest('[data-clearall]')) clearManual();
        else if (t?.closest('[data-new]')) {
          const from = styleNow();
          const id = newId('c-');
          app.styles[id] = { ...styleDef(from), name: 'סגנון חדש', group: 'הסגנונות שלי' };
          app.restyle();
          app.touch();
          editing = id;
          styles.update?.(box);
          q<HTMLInputElement>(box, '[data-e="name"]')?.select();
        } else if (t?.closest('[data-efont]')) app.pane('font', cur);
        else if (t?.closest('[data-epar]')) app.pane('par', cur);
        else if (t?.closest('[data-reset]')) {
          const old = app.styles[cur];
          if (cur in BUILTIN) delete app.styles[cur];
          else app.styles[cur] = { name: old?.name ?? 'סגנון', ...(old?.group ? { group: old.group } : {}) };
          app.restyle();
          app.touch();
          styles.update?.(box);
        } else if (t?.closest('[data-kill]')) {
          void HOST.confirm(`למחוק את הסגנון "${styleName(app.styles, cur)}"? פסקאות שכתובות בו יחזרו לסגנון הרגיל.`, { ok: 'מחיקה', danger: true }).then((yes) => {
            if (!yes) return;
            delete app.styles[cur];
            editing = '';
            app.restyle();
            app.touch();
            styles.update?.(box);
          });
        }
      });
      box.addEventListener('change', (ev) => {
        const m = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement ? ev.target : null;
        const mf = m?.dataset['m'];
        if (m && mf) {
          markSet((l) => {
            if (mf === 'up' && m instanceof HTMLInputElement) l.up = m.checked;
            else if (mf === 'b' && m instanceof HTMLInputElement) l.b = m.checked;
            else if (mf === 'size') {
              if (Number(m.value)) l.size = Number(m.value);
              else delete l.size;
            } else if (mf === 'wrap') {
              if (m.value) l.wrap = m.value;
              else delete l.wrap;
            }
          });
          return;
        }
        const el = ev.target instanceof HTMLInputElement ? ev.target : null;
        const f = el?.dataset['e'];
        if (!el || !f || !editing) return;
        const v = el.value.trim();
        styleSet(editing, (s) => {
          if (f === 'name' && v) s.name = v;
          else if (f === 'group') {
            if (v) s.group = v;
            else delete s.group;
          }
        });
        styles.update?.(box);
      });
      styles.update?.(box);
    },
    update(box) {
      const cur = styleNow();
      const b = q(box, '[data-i="style"]');
      if (b) b.textContent = styleName(app.styles, cur);
      const m = manual();
      const em = q(box, '[data-i="manual"]');
      if (em) em.textContent = m.length ? m.join(', ') : 'אין';
      const cl = q<HTMLButtonElement>(box, '[data-clearall]');
      if (cl) cl.disabled = !m.length;
      const list = q(box, '.wslist');
      if (list) {
        const groups = new Map<string, string[]>();
        for (const id of styleIds(app.styles)) groups.set(groupOf(id), [...(groups.get(groupOf(id)) ?? []), id]);
        const html = [...groups]
          .map(
            ([g, ids]) =>
              `<h5>${esc(g)}</h5>` +
              ids
                .map(
                  (id) =>
                    `<div class="wsit${id === editing ? ' ed' : ''}"><button type="button" data-id="${esc(id)}" class="${id === cur ? 'on' : ''}" style="${esc(lookCss(styleDef(id), id))}" title="${esc(styleName(app.styles, id))}\nלחיצה נותנת את הסגנון לפסקה שהסמן בה.">${esc(styleName(app.styles, id))}</button><button type="button" class="wsed" data-ed="${esc(id)}" title="שינוי הסגנון\nשם, קבוצה ועיצוב.">${icon('pen')}</button></div>`,
                )
                .join(''),
          )
          .join('');
        if (list.dataset['h'] !== html) {
          list.innerHTML = html;
          list.dataset['h'] = html;
        }
      }
      drawMarks(box);
      const ed = q(box, '.wsedit');
      if (!ed) return;
      const want = editing && (editing in app.styles || editing in BUILTIN) ? editing : '';
      const shown = !ed.hidden && ed.dataset['id'] === want;
      ed.hidden = !want;
      if (!want || (ed.dataset['id'] === want && ed.contains(document.activeElement))) return;
      ed.dataset['id'] = want;
      const s = styleDef(want);
      const gs = [...new Set(styleIds(app.styles).map(groupOf))];
      ed.innerHTML = `<label class="wfld"><span>שם הסגנון</span><input data-e="name" value="${esc(s.name)}"></label>
        <label class="wfld" title="קבוצה\nסגנונות של קבוצה אחת עומדים יחד ברשימה."><span>קבוצה</span><input data-e="group" list="wGroups" value="${esc(groupOf(want))}"></label><datalist id="wGroups">${gs.map((g) => `<option value="${esc(g)}">`).join('')}</datalist>
        <div class="wprow"><button type="button" class="wb" data-efont title="עיצוב האותיות\nהגופן, הגודל, ההדגשה והצבע של הסגנון.">${icon('wfont')}<span>אותיות</span></button><button type="button" class="wb" data-epar title="עיצוב הפסקה\nהיישור, הרווחים ומילת הפתיחה של הסגנון.">${icon('wpar')}<span>פסקה</span></button></div>
        <div class="wprow"><button type="button" class="wlink" data-reset title="חזרה לרגיל\nהסגנון חוזר להיראות כפי שהתוכנה קבעה.">חזרה לרגיל</button>${want in BUILTIN ? '' : '<button type="button" class="wlink" data-kill>מחיקת הסגנון</button>'}</div>`;
      if (!shown) ed.scrollIntoView({ block: 'nearest' });
    },
  };

  /* ---------- the way around the book ---------- */
  let navTab: 'h' | 'b' = 'h';
  let navSides = false;
  let navDoc: PMNode | null = null;
  /** what the list drawn says (the rows' levels and words), so a change that only moves places redraws nothing */
  let navSays = '';
  interface Entry {
    level: number;
    text: string;
    pos: number;
  }
  const marksOf = (type: string, attr: string): Entry[] => {
    const out: Entry[] = [];
    view.state.doc.firstChild?.descendants((node, rel) => {
      if (node.type.name === type) out.push({ level: 5, text: str(node.attrs[attr]), pos: 1 + rel });
      return true;
    });
    return out;
  };
  /** A chapter — a heading with all that is under it — goes before another heading (null = to the end). */
  const moveChapter = (from: number, before: number | null): void => {
    const doc = view.state.doc;
    const main = doc.firstChild;
    if (!main || main.attrs['lock']) return HOST.toast('הטקסט הזה אינו ניתן לשינוי');
    const hs = headings(doc).filter((h) => doc.resolve(h.pos).depth === 1);
    const h = hs.find((x) => x.pos === from);
    if (!h) return;
    const next = hs.find((x) => x.pos > h.pos && x.level <= h.level);
    const end = next ? next.pos : main.nodeSize - 1;
    const to = before ?? main.nodeSize - 1;
    if (to >= h.pos && to <= end) return;
    const slice = doc.slice(h.pos, end);
    const tr = view.state.tr.delete(h.pos, end);
    const at = tr.mapping.map(to);
    tr.insert(at, slice.content);
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
    view.dispatch(tr.scrollIntoView());
  };
  const nav: PaneDef = {
    id: 'nav',
    name: 'ניווט',
    tip: 'מעבר מהיר בספר לפי הכותרות ולפי סימניות. גרירת כותרת מעבירה את כל הפרק שלה.',
    ic: 'wnav',
    draw(box) {
      box.innerHTML = `<div class="wtgt" role="tablist"><button type="button" data-nt="h" title="כותרות\nהכותרות של הספר, לפי הסדר. לחיצה עוברת אל הכותרת.">כותרות</button><button type="button" data-nt="b" title="סימניות\nמקומות ששמרתם כדי לחזור אליהם.">סימניות</button></div>
        <label class="wchk" data-only="h" title="כותרות צד\nמראה ברשימה גם את כותרות הצד."><input type="checkbox" data-sides> גם כותרות צד</label>
        <button type="button" class="wrow" data-only="b" data-c="bmark" title="סימניה כאן\nשומר את המקום שהסמן בו, בשם שתתנו לו.">${icon('plus')}<span>סימניה במקום הסמן</span></button>
        <div class="wnavlist"></div>`;
      box.addEventListener('click', (ev) => {
        const t = ev.target instanceof Element ? ev.target : null;
        const tab = t?.closest<HTMLElement>('[data-nt]');
        const del = t?.closest<HTMLElement>('[data-bdel]');
        const row = t?.closest<HTMLElement>('[data-pos]');
        if (tab) {
          navTab = tab.dataset['nt'] === 'b' ? 'b' : 'h';
          navDoc = null;
          nav.update?.(box);
        } else if (del) {
          const pos = Number(del.dataset['bdel']);
          if (view.state.doc.nodeAt(pos)?.type.name === 'bmark') view.dispatch(view.state.tr.delete(pos, pos + 1));
        } else if (row) {
          const pos = Math.min(Number(row.dataset['pos']) + 1, view.state.doc.content.size);
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))).scrollIntoView());
          view.focus();
        }
      });
      box.addEventListener('change', (ev) => {
        if (!(ev.target instanceof HTMLInputElement) || ev.target.dataset['sides'] === undefined) return;
        navSides = ev.target.checked;
        navDoc = null;
        nav.update?.(box);
      });
      // a heading dragged onto another goes before it, with its whole chapter
      let dragged = -1;
      box.addEventListener('dragstart', (ev) => {
        const row = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-h]') : null;
        if (!row) return;
        dragged = Number(row.dataset['pos']);
        ev.dataTransfer?.setData('text/plain', row.textContent);
      });
      const over = (ev: DragEvent): HTMLElement | null => {
        const row = ev.target instanceof Element ? (ev.target.closest<HTMLElement>('[data-h]') ?? ev.target.closest<HTMLElement>('.wnavend')) : null;
        box.querySelectorAll('.drop').forEach((e) => e.classList.remove('drop'));
        if (dragged < 0 || !row) return null;
        ev.preventDefault();
        row.classList.add('drop');
        return row;
      };
      box.addEventListener('dragover', over);
      box.addEventListener('drop', (ev) => {
        const row = over(ev);
        box.querySelectorAll('.drop').forEach((e) => e.classList.remove('drop'));
        if (row) moveChapter(dragged, row.dataset['pos'] ? Number(row.dataset['pos']) : null);
        dragged = -1;
      });
      box.addEventListener('dragend', () => {
        dragged = -1;
        box.querySelectorAll('.drop').forEach((e) => e.classList.remove('drop'));
      });
      navDoc = null;
      navSays = '';
      nav.update?.(box);
    },
    update(box) {
      box.querySelectorAll<HTMLElement>('[data-nt]').forEach((b) => b.classList.toggle('on', b.dataset['nt'] === navTab));
      box.querySelectorAll<HTMLElement>('[data-only]').forEach((e) => (e.hidden = e.dataset['only'] !== navTab));
      const list = q(box, '.wnavlist');
      if (!list) return;
      const doc = view.state.doc;
      if (navDoc !== doc) {
        navDoc = doc;
        // The list is written anew only when what it says changed: typing in a paragraph only moves the places, and
        // those are written into the rows that are there.
        const rows: Entry[] = navTab === 'h' ? [...headings(doc), ...(navSides ? marksOf('sideh', 'text') : [])].sort((a, b) => a.pos - b.pos) : marksOf('bmark', 'name');
        const says = navTab + rows.map((r) => r.level + ' ' + r.text).join('\n');
        if (says === navSays) {
          const els = list.querySelectorAll<HTMLElement>('[data-pos]');
          rows.forEach((r, k) => {
            const el = els[k];
            if (el) el.dataset['pos'] = String(r.pos);
          });
          list.querySelectorAll<HTMLElement>('[data-bdel]').forEach((el, k) => {
            const r = rows[k];
            if (r) el.dataset['bdel'] = String(r.pos);
          });
        } else if (navTab === 'h') {
          navSays = says;
          list.innerHTML = rows.length
            ? rows.map((h) => `<button type="button" class="wnav l${h.level}" data-pos="${h.pos}"${h.level < 5 ? ' data-h draggable="true"' : ''} title="${esc(h.text)}">${esc(h.text || '(כותרת ריקה)')}</button>`).join('') + '<div class="wnavend" title="גרירה לכאן מעבירה את הפרק לסוף הספר"></div>'
            : '<p class="whint">כאן יופיעו הכותרות של הספר, וכך עוברים ביניהן בלחיצה. כותרת עושים בסגנון "כותרת 1" (Ctrl+Alt+1), "כותרת 2" וכן הלאה.</p>';
        } else {
          navSays = says;
          list.innerHTML = rows.length
            ? rows.map((b) => `<div class="wsit"><button type="button" class="wnav" data-pos="${b.pos}">${icon('wbmark')}<span>${esc(b.text || 'סימניה')}</span></button><button type="button" class="wsed" data-bdel="${b.pos}" title="הסרת הסימניה">${icon('close')}</button></div>`).join('')
            : '<p class="whint">סימניה שומרת מקום בספר כדי לחזור אליו אחר כך. היא לא נדפסת.</p>';
        }
      }
      const at = view.state.selection.from;
      let cur: HTMLElement | null = null;
      list.querySelectorAll<HTMLElement>('[data-h]').forEach((r) => {
        r.classList.remove('cur');
        if (Number(r.dataset['pos']) <= at) cur = r;
      });
      (cur as HTMLElement | null)?.classList.add('cur');
    },
  };

  /* ---------- find and replace ---------- */
  const find: PaneDef = {
    id: 'find',
    name: 'חיפוש',
    tip: 'חיפוש בספר, והחלפה.',
    ic: 'find',
    key: 'Ctrl+F',
    draw(box) {
      box.innerHTML = `<label class="wfld"><span>מה לחפש</span><input id="wfQ" type="search" aria-label="חיפוש בספר"></label>
        <div class="wprow"><span id="wfN"></span><button type="button" class="wb" id="wfPrev" title="הקודם (Shift+Enter)\nעובר למקום הקודם שנמצא.">${icon('wup')}</button><button type="button" class="wb" id="wfNext" title="הבא (Enter)\nעובר למקום הבא שנמצא.">${icon('wdown')}</button></div>
        <label class="wchk" title="בדיוק כפי שנכתב\nבלי הסימון הזה, מילה נמצאת גם אם היא כתובה בניקוד או בטעמים."><input type="checkbox" id="wfExact"> בדיוק כפי שנכתב</label>
        <label class="wfld"><span>במה להחליף</span><input id="wfR" aria-label="החלפה ב"></label>
        <div class="wprow"><button type="button" class="wb" id="wfOne" title="החלפה\nמחליף את המקום המסומן ועובר לבא.">החלפה</button><button type="button" class="wb" id="wfAll" title="החלפת הכול\nמחליף את כל המקומות שנמצאו. אפשר לבטל ב־Ctrl+Z.">החלפת הכול</button></div>
        <p class="whint">החיפוש מוצא מילה גם כשהיא מנוקדת. Enter עובר לבא, F3 ממשיך גם אחרי שחזרתם לכתוב.</p>`;
      const fq = q<HTMLInputElement>(box, '#wfQ');
      const fr = q<HTMLInputElement>(box, '#wfR');
      const fx = q<HTMLInputElement>(box, '#wfExact');
      if (!fq || !fr || !fx) return;
      const count = (): void => {
        const st = findState(view);
        const n = q(box, '#wfN');
        if (n) n.textContent = !st || !st.q ? '' : st.found.length ? `${st.cur + 1} מתוך ${st.found.length}` : 'לא נמצא';
      };
      const set = (): void => {
        findSet(view, fq.value, fx.checked);
        count();
      };
      const sel = view.state.selection;
      const picked = sel.empty ? '' : view.state.doc.textBetween(sel.from, sel.to, ' ');
      if (picked && picked.length < 80 && !picked.includes('\n')) fq.value = picked;
      fq.addEventListener('input', set);
      fx.addEventListener('change', set);
      box.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          if (ev.target === fr) findReplace(view, fr.value, false);
          else findStep(view, ev.shiftKey ? -1 : 1);
          count();
        } else if (ev.key === 'F3') {
          ev.preventDefault();
          findStep(view, ev.shiftKey ? -1 : 1);
          count();
        }
      });
      box.addEventListener('click', (ev) => {
        const id = ev.target instanceof Element ? ev.target.closest('button')?.id : '';
        if (id === 'wfNext') findStep(view, 1);
        else if (id === 'wfPrev') findStep(view, -1);
        else if (id === 'wfOne') findReplace(view, fr.value, false);
        else if (id === 'wfAll') {
          const n = findReplace(view, fr.value, true);
          HOST.toast(n ? `הוחלפו ${n} מקומות` : 'לא נמצא מה להחליף');
        } else return;
        count();
      });
      set();
      fq.focus();
      fq.select();
    },
    closed() {
      findClose(view);
    },
  };

  /* ---------- what is added to the text ---------- */
  const add: PaneDef = {
    id: 'add',
    name: 'הוספה',
    tip: 'מה שמוסיפים לספר: טבלה, תמונה, הערה, פירוש, כותרת צד, תוכן עניינים ועוד.',
    ic: 'plus',
    draw(box) {
      const rows = (ids: string[]): string => ids.map((id) => actRow(id, ctx.pinned(id))).join('');
      box.innerHTML = `<h5>בתוך הטקסט</h5>${rows(['ins-table', 'table', 'image', 'link', 'quotehelp', 'pbreak', 'hr'])}
        <h5>הערות, פירושים וסימנים</h5>${rows(['note', 'dh', 'sideh', 'bmark', 'texts', 'wlink'])}
        <h5>נבנים מעצמם</h5>${rows(['toc', 'srcindex'])}
        <p class="whint">לחיצה ימנית על כל שורה כאן מצמידה אותה לפס הגישה המהירה שמעל הטקסט.</p>`;
      add.update?.(box);
    },
    update(box) {
      const st = view.state;
      const t = q<HTMLButtonElement>(box, '[data-c="table"]');
      if (t) t.hidden = !isInTable(st);
      const w = q<HTMLButtonElement>(box, '[data-c="wlink"]');
      if (w) w.hidden = !st.doc.content.content.some((n) => n.attrs['kind'] === 'par');
    },
  };

  /* ---------- the pages, and the ways out ---------- */
  const handle: { close?: () => void; update?: () => void } = {};
  let fontsSeen = -1;
  let closing = false;
  const pages: PaneDef = {
    id: 'pages',
    name: 'תצוגת עימוד',
    tip: 'הספר מעומד על דפים, כפי שיודפס: כל הטקסטים הקשורים יחד על העמוד. מכאן גם מדפיסים ושומרים.',
    ic: 'wpages',
    key: 'Ctrl+P',
    draw(box) {
      const more = `<h4>שמירה במקום אחר</h4>${actRow('file', ctx.pinned('file'))}${actRow('word', ctx.pinned('word'))}${actRow('publish', ctx.pinned('publish'))}${actRow('pack', ctx.pinned('pack'))}`;
      openPages(
        {
          get state() {
            return view.state;
          },
          title: app.info.title,
          author: app.info.author,
          fonts: () => app.fonts,
          setHead: (pos, attrs) => {
            const n = view.state.doc.nodeAt(pos);
            if (n?.type.name === 'heading') view.dispatch(view.state.tr.setNodeMarkup(pos, null, { ...n.attrs, ...attrs }));
          },
          headId: (pos) => {
            const n = view.state.doc.nodeAt(pos);
            if (n?.type.name !== 'heading') return '';
            const id = str(n.attrs['id']) || newId('p');
            if (!n.attrs['id']) view.dispatch(view.state.tr.setNodeMarkup(pos, null, { ...n.attrs, id }));
            return id;
          },
          styles: app.styles,
          font: app.look.font,
          what: 'הספר',
          host: ctx.work,
          side: box,
          more,
          link: (id) => {
            ctx.close();
            let at = -1;
            view.state.doc.firstChild?.forEach((n, off) => {
              if (at < 0 && n.attrs['id'] === id) at = off + 2;
            });
            if (at > 0) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at))).scrollIntoView());
            if (!app.linking) ctx.cmd('wlink', box);
          },
          handle,
          ...(view.state.doc.firstChild?.attrs['src'] ? { bare: () => ctx.bare() } : {}),
          closed: () => {
            delete handle.close;
            delete handle.update;
            if (!closing) ctx.close();
            view.focus();
          },
        },
        app.page,
        (c) => {
          app.page = c;
          app.touch();
        },
      );
    },
    update() {
      // the computer's fonts came in: they are in the lists
      if (fontsSeen >= 0 && fontsSeen !== app.fonts.length) handle.update?.();
      fontsSeen = app.fonts.length;
    },
    closed() {
      closing = true;
      handle.close?.();
      closing = false;
    },
  };

  /* ---------- what is known of the document ---------- */
  const when = (t: number): string => (t > 0 ? new Date(t).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const span = (ms: number): string => {
    const m = Math.round(ms / 60000);
    if (m < 1) return 'פחות מדקה';
    const h = Math.floor(m / 60);
    const r = m % 60;
    const hh = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
    const mm = r === 1 ? 'דקה' : `${r} דקות`;
    return h ? (r ? `${hh} ו־${mm}` : hh) : mm;
  };
  /** the file of its own that the book is kept in, when it has one */
  const fileDraw = async (box: HTMLElement): Promise<void> => {
    const f = await HOST.file.state(DOC_ID).catch(() => null);
    const el = q(box, '.wfilebox');
    if (!el) return;
    el.dataset['path'] = f?.path ?? '';
    if (!f) {
      el.innerHTML = actRow('file', ctx.pinned('file'));
      return;
    }
    const says =
      f.state === 'missing' ? 'הקובץ אינו במקומו, ולכן אינו מתעדכן.' : f.state === 'changed' ? 'הקובץ השתנה מחוץ לתוכנה.' : f.state === 'error' ? 'הקובץ לא נכתב. ' + f.why : 'הקובץ מתעדכן מעצמו בזמן הכתיבה.';
    el.innerHTML = `<h5>הספר נשמר גם בקובץ</h5><div class="wfpath" title="${esc(f.path)}">${icon('wfile')}<bdi>${esc(f.path.split(/[\\/]/).pop() ?? '')}</bdi></div><p class="whint">${esc(says)}</p>
      <div class="wprow">${f.state === 'changed' ? '<button type="button" class="wb" data-f="choose" title="בחירת הנוסח\nהנוסח שבקובץ או זה שבתוכנה. השני נשמר בגרסאות קודמות.">בחירת הנוסח…</button>' : ''}<button type="button" class="wb" data-f="show" title="הצגה בתיקייה\nפותח את התיקייה שהקובץ בה.">הצגה בתיקייה</button><button type="button" class="wb" data-c="file" title="שמירה במקום אחר\nהספר יישמר בקובץ במקום שתבחרו, ומעכשיו יתעדכן שם. הקובץ הקודם נשאר.">במקום אחר…</button><button type="button" class="wb" data-f="off" title="ניתוק\nהספר נשאר בתוכנה, והקובץ נשאר כמו שהוא ולא יתעדכן יותר.">ניתוק</button></div>`;
  };
  let infoAt = 0;
  let infoDoc: PMNode | null = null;
  const info: PaneDef = {
    id: 'info',
    name: 'מידע',
    tip: 'שם הספר ושם המחבר, מתי נוצר ונשמר, כמה זמן עבדתם עליו, וכמה מילים יש בו.',
    ic: 'winfo',
    draw(box) {
      const i = app.info;
      box.innerHTML = `<label class="wfld"><span>שם הספר</span><input data-i="title" value="${esc(i.title)}"></label>
        <label class="wfld"><span>שם המחבר</span><input data-i="author" value="${esc(i.author)}"></label>
        <dl class="winfo"></dl>
        <div class="wfilebox"></div>
        ${actRow('versions', ctx.pinned('versions'))}
        <p class="whint">הספר נשמר מעצמו בזמן הכתיבה. זמן העבודה נספר רק בזמן שכותבים בו.</p>`;
      box.addEventListener('change', (ev) => {
        const el = ev.target instanceof HTMLInputElement ? ev.target : null;
        const f = el?.dataset['i'];
        if (!el || (f !== 'title' && f !== 'author')) return;
        const v = el.value.trim();
        if (f === 'title' && !v) {
          el.value = i.title;
          return;
        }
        void call('mine_doc_put', f === 'title' ? { id: DOC_ID, title: v } : { id: DOC_ID, author: v }).then(
          () => {
            i[f] = v;
            HOST.changed(DOC_ID, i.title);
          },
          (e: unknown) => HOST.toast('השמירה נכשלה: ' + errText(e)),
        );
      });
      const fbox = q(box, '.wfilebox');
      fbox?.addEventListener('click', (ev) => {
        const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-f]') : null;
        const path = fbox.dataset['path'] ?? '';
        if (b?.dataset['f'] === 'show') HOST.file.show(path);
        else if (b?.dataset['f'] === 'off') void HOST.file.off(DOC_ID);
        else if (b?.dataset['f'] === 'choose') void HOST.file.choose(path);
      });
      fbox?.addEventListener('wfile', () => void fileDraw(box));
      void fileDraw(box);
      infoDoc = null;
      info.update?.(box);
    },
    update(box) {
      const doc = view.state.doc;
      const now = Date.now();
      if (infoDoc === doc || (infoDoc && now - infoAt < 1500)) return;
      infoDoc = doc;
      infoAt = now;
      const dl = q(box, '.winfo');
      if (!dl) return;
      const main = doc.firstChild;
      const text = main ? main.textBetween(0, main.content.size, ' ', ' ') : '';
      let pars = 0;
      main?.descendants((n) => {
        if (n.isTextblock && n.content.size) pars++;
        return !n.isTextblock;
      });
      const an = analysisOf(view.state);
      const ss = streams(doc);
      const rows: [string, string][] = [
        ['נוצר', when(app.info.t)],
        ['נשמר לאחרונה', when(app.info.mt)],
        ['זמן העבודה', span(ctx.worked())],
        ['מילים בטקסט הראשי', text.split(/\s+/).filter(Boolean).length.toLocaleString('he-IL')],
        ['אותיות', text.replace(/[^\p{L}\p{N}]/gu, '').length.toLocaleString('he-IL')],
        ['פסקאות', pars.toLocaleString('he-IL')],
        ['כותרות', String(headings(doc).length)],
        ['הערות ופירושים', String(an.notes.size)],
        ['טקסטים בספר', ss.map((s) => str(s.node.attrs['name'])).join(', ')],
        ['בספרייה', HOST.shown(DOC_ID) ? 'מוצג כספר' : 'לא מוצג'],
      ];
      dl.innerHTML = rows
        .filter(([, v]) => v)
        .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
        .join('');
    },
  };

  return [font, par, styles, nav, find, add, pages, info];
}
