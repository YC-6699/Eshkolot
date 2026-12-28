// The frame of the editor's page (the owner's design, Dec 28 2026): a narrow bar at the right with a few buttons,
// each of which opens ONE pane beside it; a thin strip of quick access above the texts (or under them, or both),
// which spans the whole width and never moves — a pane opens under it, and only the texts get narrower. Any action
// of the page may be pinned to the strip, by a right click on its button.
import { QUICK, act, actBtn, tipOf } from './acts.ts';
import type { App } from './app.ts';
import { HOST, esc, icon } from './host.ts';
import type { PaneDef } from './panes.ts';
import { tgt } from './panes.ts';
import { menu } from './ui.ts';
import type { MenuRow } from './ui.ts';

/** the buttons of the right-hand bar, in their order: the pane each opens, and the action that opens it */
const RAIL: [string, string][] = [
  ['font', 'pane-font'],
  ['par', 'pane-par'],
  ['styles', 'pane-styles'],
  ['nav', 'pane-nav'],
  ['find', 'find'],
  ['add', 'pane-add'],
  ['pages', 'pages'],
  ['info', 'pane-info'],
];

export function shellHtml(): string {
  const rail = RAIL.map(([p, c]) => {
    const a = act(c);
    return a ? `<button type="button" data-c="${c}" data-p="${p}" title="${esc(tipOf(a))}" aria-label="${esc(a.name)}">${icon(a.ic)}</button>` : '';
  }).join('');
  return `<div id="wrail" role="toolbar" aria-label="כלי הכתיבה" aria-orientation="vertical"><div class="wrtop">${actBtn('undo')}${actBtn('redo')}</div><div class="wrbtns">${rail}</div></div>
    <div id="wcol"><div id="wquick" class="wq" role="toolbar" aria-label="גישה מהירה"></div>
      <div id="wmid"><aside id="wpane" hidden><header><b></b><button type="button" data-pclose title="סגירת החלונית (Esc)">${icon('close')}</button></header><div id="wpbody"></div></aside>
        <div id="wwork"><div id="wlinkbar" hidden><span>קישור מילים: סמנו מילה או כמה מילים בטקסט הראשי, ואחר כך את המילים שמולן בטקסט שלצידו. Alt+לחיצה על מילה מנתקת אותה.</span><button type="button" id="wlAuto" title="הצעה אוטומטית\nמילים שוות או דומות בפסקאות שזו מול זו נקשרות מעצמן. את השאר קושרים ביד.">הצעה אוטומטית</button><button type="button" id="wlDone">סיום</button></div>
          <div id="wstage"><div id="wscroll"></div></div></div></div>
      <div id="wquick2" class="wq" role="toolbar" aria-label="גישה מהירה"></div></div>`;
}

export interface Shell {
  /** opens a pane (the one open already: closes it, unless `keep`) */
  open(id: string, style?: string, keep?: boolean): void;
  close(): void;
  current(): string;
  /** the cursor moved or the text changed */
  update(): void;
  /** the strip is drawn by the settings of now */
  strip(): void;
  pinned(id: string): boolean;
  stat(t: string): void;
}

export function makeShell(app: App, defs: () => PaneDef[]): Shell {
  const need = <T extends HTMLElement>(sel: string): T => {
    const el = document.querySelector<T>(sel);
    if (!el) throw new Error('the page lacks ' + sel);
    return el;
  };
  const pane = need('#wpane');
  const body = need('#wpbody');
  let cur: PaneDef | null = null;
  let statText = '';
  const quick = (): string[] => (app.look.quick ?? QUICK).filter((id) => act(id));
  const pinned = (id: string): boolean => quick().includes(id);

  const strip = (): void => {
    const ids = quick();
    let html = '';
    let g = '';
    for (const id of ids) {
      const a = act(id);
      if (!a) continue;
      if (g && g !== a.g) html += '<i class="wsep"></i>';
      g = a.g;
      html += actBtn(id);
    }
    if (!ids.length) html = '<span class="wqhint">לחיצה ימנית על כל כפתור מצמידה אותו לכאן</span>';
    const at = app.look.quickAt;
    const top = need('#wquick');
    const low = need('#wquick2');
    top.hidden = at === 'bottom';
    low.hidden = at !== 'bottom' && at !== 'both';
    // both: the strip above keeps its first half, the one under the texts the rest
    if (at === 'both') {
      const parts = html.split('<i class="wsep"></i>');
      const half = Math.ceil(parts.length / 2);
      top.innerHTML = parts.slice(0, half).join('<i class="wsep"></i>');
      low.innerHTML = parts.slice(half).join('<i class="wsep"></i>');
    } else {
      top.innerHTML = at === 'bottom' ? '' : html;
      low.innerHTML = at === 'bottom' ? html : '';
    }
    (top.hidden ? low : top).insertAdjacentHTML('beforeend', '<span class="wstat" id="wStat"></span>');
    stat(statText);
    // the rows of the pane that lists the actions say which of them are pinned
    const box = body.firstElementChild;
    if (cur?.id === 'add' && box instanceof HTMLElement) {
      box.replaceChildren();
      cur.draw(box);
    }
    app.redraw();
  };
  const stat = (t: string): void => {
    statText = t;
    const el = document.querySelector('#wStat');
    if (el) el.textContent = t;
  };

  const mark = (): void => {
    document.querySelectorAll<HTMLElement>('#wrail [data-p]').forEach((b) => b.classList.toggle('on', b.dataset['p'] === cur?.id));
  };
  const close = (): void => {
    const was = cur;
    if (!was) return;
    cur = null;
    pane.hidden = true;
    body.replaceChildren();
    mark();
    was.closed?.();
    app.layout.update(true);
    app.view.focus();
  };
  const open = (id: string, style?: string, keep = false): void => {
    if (style !== undefined) tgt.style = style;
    if (cur?.id === id) {
      if (style === undefined && !keep) return close();
      cur.update?.(need('#wpbody > div'));
      return;
    }
    const def = defs().find((d) => d.id === id);
    if (!def) return;
    const was = cur;
    cur = null;
    was?.closed?.();
    if (style === undefined && id !== 'font' && id !== 'par') tgt.style = '';
    cur = def;
    pane.hidden = false;
    pane.dataset['p'] = id;
    const b = pane.querySelector('header b');
    if (b) b.textContent = def.name;
    // a pane's listeners are its box's own: a new box for every opening
    const box = document.createElement('div');
    box.className = 'wpbox wp-' + id;
    body.replaceChildren(box);
    def.draw(box);
    mark();
    app.layout.update(true);
    app.redraw();
  };

  pane.addEventListener('click', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('[data-pclose]')) close();
  });
  pane.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ev.defaultPrevented) return;
    ev.preventDefault();
    close();
  });

  /* pinning: a right click on any button of an action */
  document.addEventListener('contextmenu', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (!t || t.closest('.ProseMirror')) return;
    const typing = t.closest('input,textarea,select');
    if (typing) return;
    ev.preventDefault();
    const b = t.closest<HTMLElement>('[data-c]');
    const id = b?.dataset['c'] ?? '';
    const a = act(id);
    if (!a) return;
    const ids = quick();
    const i = ids.indexOf(id);
    const set = (next: string[]): void => HOST.setQuick(next);
    const rows: (MenuRow | '-')[] = [];
    if (i < 0) rows.push({ t: 'הצמדה לגישה המהירה', ic: 'wpin', run: () => set([...ids, id]) });
    else {
      const swap = (j: number): void => {
        const next = [...ids];
        const other = next[j];
        if (other === undefined) return;
        next[j] = id;
        next[i] = other;
        set(next);
      };
      rows.push({ t: 'הסרה מהגישה המהירה', ic: 'close', run: () => set(ids.filter((x) => x !== id)) });
      if (b?.closest('.wq')) rows.push('-', { t: 'הזזה ימינה', off: i === 0, run: () => swap(i - 1) }, { t: 'הזזה שמאלה', off: i === ids.length - 1, run: () => swap(i + 1) });
    }
    rows.push('-', { t: 'חזרה לכפתורים הרגילים', run: () => set([...QUICK]) });
    menu({ x: ev.clientX, y: ev.clientY }, rows);
  });

  return {
    open,
    close,
    current: () => cur?.id ?? '',
    update() {
      const box = body.firstElementChild;
      if (cur && box instanceof HTMLElement) cur.update?.(box);
    },
    strip,
    pinned,
    stat,
  };
}
