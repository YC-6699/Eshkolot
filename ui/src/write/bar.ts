// The editor's bar: one row of buttons that says what the cursor's place is (its style, font, size, what is on)
// and changes it. A button is `data-c`; what a button with a list opens is a menu of this page (ui.ts).
import { redo, undo } from 'prosemirror-history';
import type { Command } from 'prosemirror-state';
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, isInTable, mergeCells, setCellAttr, splitCell, toggleHeaderRow } from 'prosemirror-tables';
import { styleIds, styleName } from './app.ts';
import type { App, StyleDef } from './app.ts';
import { blockAttr, canOpen, clearMarks, indentBy, insertBlock, listCmd, markCmd, markOn, markValue, setBlockAttr, setMark, setStyle, styleOf } from './commands.ts';
import { $, esc, icon } from './host.ts';
import { openOf } from './opening.ts';
import { schema } from './schema.ts';
import { menu, popBox } from './ui.ts';
import type { MenuRow } from './ui.ts';

const SIZES = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 48];
const COLORS = ['#000000', '#444444', '#888888', '#7a1f1f', '#c0392b', '#e67e22', '#b8862f', '#27753a', '#12806f', '#005873', '#1f4e9c', '#5b3a9c', '#8e2f73'];
const BGS = ['#fff3a3', '#ffd9a8', '#ffc9c9', '#d3f2c4', '#c6ecf5', '#d6dcff', '#ead2f5', '#e6e6e6'];

const btn = (c: string, ic: string, title: string, more = ''): string => `<button type="button" data-c="${c}" title="${esc(title)}"${more}>${icon(ic)}</button>`;
const drop = (c: string, title: string, cls: string): string => `<button type="button" class="wdrop ${cls}" data-c="${c}" title="${esc(title)}"><span></span>${icon('chev')}</button>`;

export function barHtml(app: App): string {
  const nb = app.info.kind === 'notebook';
  return `
  <div class="wg"><button type="button" class="wname" data-c="details" title="שם החיבור ופרטיו"><b></b></button></div>
  <div class="wg">${btn('undo', 'wundo', 'ביטול (Ctrl+Z)')}${btn('redo', 'wredo', 'ביצוע שוב (Ctrl+Y)')}</div>
  <div class="wg">${drop('style', 'סגנון הפסקה', 'wstyle')}${drop('font', 'גופן', 'wfontb')}${drop('size', 'גודל האותיות', 'wsize')}</div>
  <div class="wg">${btn('strong', 'wbold', 'מודגש (Ctrl+B)')}${btn('em', 'witalic', 'נטוי (Ctrl+I)')}${btn('underline', 'wunder', 'קו תחתון (Ctrl+U)')}${btn('strike', 'wstrike', 'קו חוצה')}${btn('sup', 'wsup', 'כתב עילי')}${btn('sub', 'wsub', 'כתב תחתי')}${btn('color', 'wcolor', 'צבע האותיות')}${btn('bg', 'whilite', 'צבע רקע (הדגשה)')}${btn('clear', 'wclear', 'ניקוי העיצוב מהמילים המסומנות')}</div>
  <div class="wg">${btn('al-right', 'walignr', 'יישור לימין')}${btn('al-center', 'walignc', 'מרכוז')}${btn('al-left', 'walignl', 'יישור לשמאל')}${btn('al-justify', 'walignj', 'יישור לשני הצדדים')}${btn('al-last', 'walignjc', 'יישור לשני הצדדים, והשורה האחרונה באמצע (בקובץ Word השורה האחרונה אינה ממורכזת: אין שם אפשרות כזאת)')}${btn('open', 'wopen', 'מילת פתיחה גדולה')}</div>
  <div class="wg">${btn('ul', 'wul', 'רשימת תבליטים')}${btn('ol', 'wol', 'רשימה ממוספרת')}${btn('olheb', 'wolheb', 'רשימה באותיות')}${btn('outdent', 'woutdent', 'הקטנת הכניסה')}${btn('indent', 'windent', 'הגדלת הכניסה')}</div>
  <div class="wg"><button type="button" class="wtxt" data-c="insert" title="טבלה, תמונה, קישור, קו, ${nb ? 'חוצץ, ' : ''}תוכן עניינים ומפתח מקורות">${icon('plus')}<span>הוספה</span>${icon('chev')}</button><button type="button" class="wtxt" data-c="table" title="שורות, עמודות ותאים של הטבלה שהסמן בה">${icon('wtable')}<span>טבלה</span>${icon('chev')}</button></div>
  <div class="wg"><button type="button" class="wtxt" data-c="note" title="הערה עם סימן במקום הסמן (Ctrl+Alt+F)">${icon('wnote')}<span>הערה</span></button><button type="button" class="wtxt" data-c="dh" title="פירוש על המילים המסומנות, בלי סימן: המילים עצמן פותחות אותו (Ctrl+Alt+D)">${icon('wdh')}<span>דיבור המתחיל</span></button><button type="button" class="wtxt" data-c="texts" title="הטקסטים של החיבור: הוספת טקסט, שמות, סימון ומקום על המסך">${icon('wtexts')}<span>טקסטים</span></button><button type="button" class="wtxt" data-c="wlink" title="קישור מילים בין הטקסט הראשי לטקסט המקביל">${icon('wwlink')}<span>קישור מילים</span></button></div>
  <div class="wg wgend">${btn('find', 'find', 'חיפוש והחלפה (Ctrl+F)')}<button type="button" class="wtxt" data-c="more" title="גרסאות, Word, הדפסה, הוספה לספרייה">${icon('wmore')}</button><span class="wstat" id="wStat"></span></div>`;
}

function exec(app: App, cmd: Command): void {
  cmd(app.view.state, app.view.dispatch, app.view);
  app.view.focus();
}

function styleMenu(app: App, at: HTMLElement): void {
  const cur = styleOf(app.view.state);
  const rows: (MenuRow | '-')[] = styleIds(app.styles).map((id) => ({ t: styleName(app.styles, id), on: id === cur, run: () => exec(app, setStyle(id)) }));
  rows.push('-', { t: 'עיצוב הסגנונות…', ic: 'settings', run: () => app.view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: 'styles' })) });
  menu(at, rows);
}
function fontMenu(app: App, at: HTMLElement): void {
  const cur = markValue(app.view.state, 'font', 'f');
  const rows: (MenuRow | '-')[] = [{ t: 'גופן הסגנון', on: cur === '', run: () => exec(app, setMark('font', null)) }, '-'];
  for (const f of app.fonts) rows.push({ t: f, on: cur === f, css: `font-family:"${f.replace(/["\\;]/g, '')}"`, run: () => exec(app, setMark('font', { f })) });
  menu(at, rows);
}
function sizeMenu(app: App, at: HTMLElement): void {
  const cur = markValue(app.view.state, 'size', 's');
  const rows: (MenuRow | '-')[] = [{ t: 'גודל הסגנון', on: cur === '' || cur === '0', run: () => exec(app, setMark('size', null)) }, '-'];
  for (const s of SIZES) rows.push({ t: String(s), on: cur === String(s), run: () => exec(app, setMark('size', { s })) });
  menu(at, rows);
}
/** how high the opening word of the cursor's paragraph is (0 = it has none) */
function openHere(app: App): number {
  const { $from } = app.view.state.selection;
  if (!canOpen(app.view.state)) return 0;
  const i = $from.index(1);
  return openOf($from.parent, i > 0 ? $from.node(1).child(i - 1) : null, app.styles);
}
export const OPEN_ROWS: [number, string][] = [
  [0, 'בלי'],
  [1, 'גדולה בתוך השורה'],
  [2, 'בגובה שתי שורות'],
  [3, 'בגובה שלוש שורות'],
  [4, 'בגובה ארבע שורות'],
];
function openMenu(app: App, at: HTMLElement): void {
  const now = openHere(app);
  // of itself it is a style's own: that of the paragraph the cursor is in
  const id = (canOpen(app.view.state) && styleOf(app.view.state)) || 'normal';
  const s = app.styles[id];
  const rows: (MenuRow | '-')[] = OPEN_ROWS.map(([n, t]) => ({ t, on: n === now, run: () => exec(app, setBlockAttr('open', n)) }));
  rows.push('-', {
    t: `בתחילת כל פרק, מעצמה (בסגנון "${styleName(app.styles, id)}")`,
    on: !!s?.open && s.openAt !== 'all',
    run: () => {
      const n: StyleDef = { ...(s ?? { name: styleName(app.styles, id) }) };
      if (n.open && n.openAt !== 'all') delete n.open;
      else n.open = now || 3;
      delete n.openAt;
      app.styles[id] = n;
      // the paragraph the height was chosen in follows its style from now on
      exec(app, setBlockAttr('open', null));
      app.restyle();
      app.touch();
      app.redraw();
    },
  });
  rows.push({ t: 'קביעה לכל סגנון…', ic: 'settings', run: () => app.view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: 'styles' })) });
  menu(at, rows);
}
function colorBox(app: App, at: HTMLElement, mark: 'color' | 'bg'): void {
  popBox(at, (box) => {
    box.classList.add('wcolors');
    const list = mark === 'color' ? COLORS : BGS;
    box.innerHTML = list.map((c) => `<button type="button" data-v="${c}" style="background:${c}" title="${c}"></button>`).join('') + `<button type="button" class="none" data-v="">${mark === 'color' ? 'צבע הסגנון' : 'ללא רקע'}</button>`;
    box.addEventListener('click', (ev) => {
      const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('button[data-v]') : null;
      if (!b) return;
      const c = b.dataset['v'] ?? '';
      box.remove();
      exec(app, setMark(mark, c ? { c } : null));
    });
  });
}
/** the grid a table's size is chosen in */
function tableBox(app: App, at: HTMLElement): void {
  popBox(at, (box) => {
    box.classList.add('wtgrid');
    let html = '<div class="cells">';
    for (let r = 1; r <= 8; r++) for (let c = 1; c <= 8; c++) html += `<i data-r="${r}" data-c="${c}"></i>`;
    box.innerHTML = html + '</div><small>בחרו את גודל הטבלה</small>';
    const say = box.querySelector('small');
    box.addEventListener('mouseover', (ev) => {
      const cell = ev.target instanceof HTMLElement && ev.target.dataset['r'] ? ev.target : null;
      if (!cell) return;
      const r = Number(cell.dataset['r']);
      const c = Number(cell.dataset['c']);
      box.querySelectorAll<HTMLElement>('i').forEach((i) => i.classList.toggle('on', Number(i.dataset['r']) <= r && Number(i.dataset['c']) <= c));
      if (say) say.textContent = `${r} שורות על ${c} עמודות`;
    });
    box.addEventListener('click', (ev) => {
      const cell = ev.target instanceof HTMLElement && ev.target.dataset['r'] ? ev.target : null;
      if (!cell) return;
      box.remove();
      insertTable(app, Number(cell.dataset['r']), Number(cell.dataset['c']));
    });
  });
}
export function insertTable(app: App, rows: number, cols: number): void {
  const n = schema.nodes;
  const cell = n['table_cell'];
  const row = n['table_row'];
  const table = n['table'];
  const p = n['paragraph'];
  if (!cell || !row || !table || !p) return;
  const made = table.create(
    null,
    Array.from({ length: rows }, () =>
      row.create(
        null,
        Array.from({ length: cols }, () => cell.create(null, p.create())),
      ),
    ),
  );
  exec(app, insertBlock(made));
}
export function tableRows(app: App): (MenuRow | '-')[] {
  const on = isInTable(app.view.state);
  const r = (t: string, cmd: Command): MenuRow => ({ t, off: !on || !cmd(app.view.state), run: () => exec(app, cmd) });
  return [
    r('שורה מעל', addRowBefore),
    r('שורה מתחת', addRowAfter),
    r('עמודה מימין', addColumnBefore),
    r('עמודה משמאל', addColumnAfter),
    '-',
    r('מחיקת השורה', deleteRow),
    r('מחיקת העמודה', deleteColumn),
    '-',
    r('מיזוג התאים המסומנים', mergeCells),
    r('פיצול התא', splitCell),
    r('שורת כותרת', toggleHeaderRow),
    { t: 'רקע אפור לתא', off: !on, run: () => exec(app, setCellAttr('bg', '#e9e9e9')) },
    { t: 'תא בלי רקע', off: !on, run: () => exec(app, setCellAttr('bg', '')) },
    '-',
    r('מחיקת הטבלה', deleteTable),
  ];
}

/** What a button of the bar does; the buttons whose work is another file's go out as the event `wcmd`. */
export function barClick(app: App, c: string, el: HTMLElement): void {
  const view = app.view;
  switch (c) {
    case 'undo':
      return exec(app, undo);
    case 'redo':
      return exec(app, redo);
    case 'strong':
    case 'em':
    case 'underline':
    case 'strike':
    case 'sup':
    case 'sub':
      return exec(app, markCmd(c));
    case 'clear':
      return exec(app, clearMarks);
    case 'style':
      return styleMenu(app, el);
    case 'font':
      return fontMenu(app, el);
    case 'size':
      return sizeMenu(app, el);
    case 'color':
    case 'bg':
      return colorBox(app, el, c);
    case 'al-right':
    case 'al-center':
    case 'al-left':
    case 'al-justify':
    case 'al-last': {
      const a = c.slice(3);
      return exec(app, setBlockAttr('align', blockAttr(view.state, 'align') === a || a === 'right' ? '' : a));
    }
    case 'open':
      return openMenu(app, el);
    case 'ul':
      return exec(app, listCmd('bullet'));
    case 'ol':
      return exec(app, listCmd('num'));
    case 'olheb':
      return exec(app, listCmd('heb'));
    case 'indent':
      return exec(app, indentBy(1));
    case 'outdent':
      return exec(app, indentBy(-1));
    case 'table':
      return menu(el, tableRows(app));
    case 'insert': {
      const node = (name: string): Command => {
        const t = schema.nodes[name];
        return t ? insertBlock(t.create()) : () => false;
      };
      const rows: (MenuRow | '-')[] = [
        { t: 'טבלה…', ic: 'wtable', run: () => tableBox(app, el) },
        { t: 'תמונה…', ic: 'wimage', run: () => view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: 'image' })) },
        { t: 'קישור לאתר…', ic: 'link', key: 'Ctrl+K', run: () => view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: 'link' })) },
        '-',
        { t: 'קו מפריד', ic: 'whr', run: () => exec(app, node('horizontal_rule')) },
        { t: 'מעבר עמוד', ic: 'wpbreak', key: 'Ctrl+Enter', run: () => exec(app, node('page_break')) },
        { t: 'חוצץ (נושא חדש)…', ic: 'wdivider', run: () => view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: 'divider' })) },
        '-',
        { t: 'תוכן עניינים', ic: 'list', run: () => exec(app, node('toc')) },
        { t: 'מפתח מקורות', ic: 'wsrcidx', run: () => exec(app, node('srcindex')) },
        '-',
        { t: 'מקור מהספרייה…', ic: 'book', run: () => view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: 'quotehelp' })) },
      ];
      return menu(el, rows);
    }
    default:
      view.dom.dispatchEvent(new CustomEvent('wcmd', { detail: c }));
  }
}

/** The bar says what the cursor's place is. */
export function barUpdate(app: App, bar: HTMLElement): void {
  const state = app.view.state;
  for (const m of ['strong', 'em', 'underline', 'strike', 'sup', 'sub']) $(`[data-c="${m}"]`, bar).classList.toggle('on', markOn(state, m));
  const align = String(blockAttr(state, 'align') || 'right');
  for (const a of ['right', 'center', 'left', 'justify', 'last']) $(`[data-c="al-${a}"]`, bar).classList.toggle('on', align === a);
  const op = $<HTMLButtonElement>('[data-c="open"]', bar);
  op.disabled = !canOpen(state);
  op.classList.toggle('on', openHere(app) > 0);
  $('.wstyle span', bar).textContent = styleName(app.styles, styleOf(state));
  const f = markValue(state, 'font', 'f');
  $('.wfontb span', bar).textContent = f === null ? '' : f || 'גופן';
  const s = markValue(state, 'size', 's');
  $('.wsize span', bar).textContent = s === null ? '' : s && s !== '0' ? s : 'גודל';
  $('.wname b', bar).textContent = app.info.title || (app.info.kind === 'notebook' ? 'מחברת בלי שם' : 'חיבור בלי שם');
  $<HTMLButtonElement>('[data-c="undo"]', bar).disabled = !undo(state);
  $<HTMLButtonElement>('[data-c="redo"]', bar).disabled = !redo(state);
  $<HTMLButtonElement>('[data-c="table"]', bar).disabled = !isInTable(state);
  const hasPar = state.doc.content.content.some((n) => n.attrs['kind'] === 'par');
  const wl = $('[data-c="wlink"]', bar);
  wl.style.display = hasPar ? '' : 'none';
  wl.classList.toggle('on', app.linking);
}
