// The editor's way to everything outside its own page: the reader's window it is shown in (see
// ui/types/write-host.d.ts). Opened by itself, with no reader around it, the page has nothing to work with.
function find(): WriteHost {
  try {
    const h = window.parent !== window ? window.parent.WRITEHOST : undefined;
    if (h) return h;
  } catch {
    /* another origin: no reader */
  }
  document.body.textContent = 'הדף הזה נפתח מתוך התוכנה.';
  throw new Error('the editor has no host');
}
export const HOST: WriteHost = find();
export const call: Engine.Call = HOST.call;
export const icon = (name: string): string => HOST.icon(name);
/** the document this page edits: `write.html?id=<n>` */
export const DOC_ID = Number(new URLSearchParams(location.search).get('id')) || 0;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"]/g, (c) => ESC[c] ?? c);
export const errText = (e: unknown): string => String((e && typeof e === 'object' && 'message' in e && e.message) || e);
/** an element that is surely in the page */
export function $<T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error('not in the page: ' + sel);
  return el;
}
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T[] => [...root.querySelectorAll<T>(sel)];
