// The editor's small windows: a menu that opens beside a button or at the mouse, and a dialog in the middle.
import { esc, icon } from './host.ts';

export interface MenuRow {
  t: string;
  /** a name of the reader's icons ('' = none) */
  ic?: string;
  /** written at the row's end: its key, or a word about it */
  key?: string;
  off?: boolean;
  /** the chosen one of its group */
  on?: boolean;
  /** how the row's words are drawn (a font's name in that font) */
  css?: string;
  run: () => unknown;
}

let open: HTMLElement | null = null;
let onClose: (() => void) | null = null;
export function closePop(): void {
  if (open) open.remove();
  open = null;
  const f = onClose;
  onClose = null;
  if (f) f();
}
document.addEventListener(
  'mousedown',
  (ev) => {
    if (open && ev.target instanceof Node && !open.contains(ev.target)) closePop();
  },
  true,
);
document.addEventListener(
  'keydown',
  (ev) => {
    if (ev.key === 'Escape' && open) {
      ev.preventDefault();
      ev.stopPropagation();
      closePop();
    }
  },
  true,
);
window.addEventListener('blur', () => closePop());

/** Puts a box where it was asked for, inside the page: under a button (its right edge at the button's), or at a point. */
function place(box: HTMLElement, at: HTMLElement | { x: number; y: number }): void {
  document.body.appendChild(box);
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  let x: number;
  let y: number;
  if (at instanceof HTMLElement) {
    const r = at.getBoundingClientRect();
    x = r.right - w;
    y = r.bottom + 4;
    if (y + h > innerHeight - 6 && r.top - h - 4 > 0) y = r.top - h - 4;
  } else {
    x = at.x - w;
    y = at.y;
    if (x < 6) x = at.x;
    if (y + h > innerHeight - 6) y = Math.max(6, at.y - h);
  }
  box.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
  box.style.top = Math.max(6, Math.min(y, innerHeight - h - 6)) + 'px';
}

/** A menu of rows. */
export function menu(at: HTMLElement | { x: number; y: number }, rows: (MenuRow | '-')[], closed?: () => void): void {
  closePop();
  const clean: (MenuRow | '-')[] = [];
  for (const r of rows) {
    if (r === '-' && (!clean.length || clean[clean.length - 1] === '-')) continue;
    clean.push(r);
  }
  while (clean.length && clean[clean.length - 1] === '-') clean.pop();
  if (!clean.length) return;
  const box = document.createElement('div');
  box.className = 'wpop wmenu';
  box.innerHTML = clean
    .map((r, n) =>
      r === '-' ? '<hr>' : `<button type="button" data-n="${n}"${r.off ? ' disabled' : ''} class="${r.on ? 'on' : ''}">${r.ic ? icon(r.ic) : '<i class="noic"></i>'}<span${r.css ? ` style="${esc(r.css)}"` : ''}>${esc(r.t)}</span>${r.key ? `<kbd>${esc(r.key)}</kbd>` : ''}</button>`,
    )
    .join('');
  box.addEventListener('mousedown', (ev) => ev.preventDefault());
  box.addEventListener('click', (ev) => {
    const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('button[data-n]') : null;
    if (!b) return;
    const r = clean[Number(b.dataset['n'])];
    closePop();
    if (r && r !== '-') r.run();
  });
  place(box, at);
  open = box;
  onClose = closed ?? null;
  box.querySelector<HTMLElement>('button.on')?.scrollIntoView({ block: 'center' });
}

/** A box of the caller's own making (a grid of colours, of table sizes). */
export function popBox(at: HTMLElement | { x: number; y: number }, build: (box: HTMLElement) => void): void {
  closePop();
  const box = document.createElement('div');
  box.className = 'wpop';
  build(box);
  box.addEventListener('mousedown', (ev) => {
    if (!(ev.target instanceof HTMLInputElement)) ev.preventDefault();
  });
  place(box, at);
  open = box;
}

/** A dialog in the middle of the page; `done` gets the box when the user agrees and says whether it may close. */
export function dialog(title: string, html: string, o: { ok?: string; wide?: boolean; ready?: (box: HTMLElement) => void; done?: (box: HTMLElement) => boolean | Promise<boolean> } = {}): HTMLElement {
  closePop();
  document.querySelector('.wdlgback')?.remove();
  const back = document.createElement('div');
  back.className = 'wdlgback';
  back.innerHTML = `<div class="wdlg${o.wide ? ' wide' : ''}" role="dialog" aria-label="${esc(title)}"><header><b>${esc(title)}</b><button type="button" class="wx" data-x title="סגירה">${icon('close')}</button></header><div class="wdlgbody">${html}</div><footer>${o.done ? `<button type="button" class="pri" data-ok>${esc(o.ok ?? 'אישור')}</button><button type="button" data-x>ביטול</button>` : '<button type="button" data-x>סגירה</button>'}</footer></div>`;
  const close = (): void => back.remove();
  back.addEventListener('mousedown', (ev) => {
    if (ev.target === back) close();
  });
  back.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (t?.closest('[data-x]')) close();
    else if (t?.closest('[data-ok]') && o.done) void Promise.resolve(o.done(back)).then((ok) => ok && close());
  });
  back.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      close();
    } else if (ev.key === 'Enter' && o.done && ev.target instanceof HTMLInputElement) {
      ev.preventDefault();
      void Promise.resolve(o.done(back)).then((ok) => ok && close());
    }
  });
  document.body.appendChild(back);
  if (o.ready) o.ready(back);
  (back.querySelector<HTMLElement>('input, select, textarea') ?? back.querySelector<HTMLElement>('[data-ok]'))?.focus();
  return back;
}
export const dialogOpen = (): boolean => !!document.querySelector('.wdlgback');
