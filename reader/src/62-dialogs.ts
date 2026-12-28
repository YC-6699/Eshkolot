/* =====================================================================
   Dialogs in the program's own look (Dec 2026): the central window (#panel)
   gets a line-icon close button, and the browser's own confirm / prompt boxes
   are replaced by okConfirm / okPrompt, which look like the rest of the program.
   The styles are in frame.css ("dialogs").
   ===================================================================== */
{
  const x = $('#pclose');
  if (x) { x.innerHTML = ICON('close'); x.title = 'סגירה (Esc)'; x.setAttribute('aria-label', 'סגירה'); }
  const p = $('#panel'); if (p) { p.setAttribute('role', 'dialog'); p.setAttribute('aria-labelledby', 'ptitle'); }
}

/** what a dialog of the program says: `input` = the text its box begins with (null: no box), `cancel` '' = one button only */
type OkDialog = { msg?: string; title?: string; input?: string | null; ok?: string; cancel?: string; danger?: boolean; tick?: string; link?: [string, string] };
/** the words of a dialog's buttons and its title, where the usual ones do not fit */
type OkWords = { ok?: string; cancel?: string; danger?: boolean; title?: string;
  /** a box that must be ticked before the button works, with these words */ tick?: string;
  /** a page to read first: its name and address (opened in the browser) */ link?: [string, string] };
/** an element of the dialog that it surely has */
const okPart = (sel: string, bg: HTMLElement) => need($(sel, bg), sel);

/** A small dialog of the program: a message, an optional text box, and buttons. Resolves with the button's value:
    the text of the box (null when cancelled), or true / false when there is no box. */
function okDialog({ msg = '', title = '', input = null, ok = 'אישור', cancel = 'ביטול', danger = false, tick = '', link }: OkDialog): Promise<string | boolean | null> {
  return new Promise(res => {
    const prev = document.activeElement;
    const bg = document.createElement('div'); bg.className = 'okdlg-bg';
    bg.innerHTML = `<div class="okdlg" role="dialog" aria-modal="true">
      ${title ? `<h3></h3>` : ''}<p></p>
      ${input != null ? `<input type="text" class="okdlg-in">` : ''}
      ${link ? `<button class="okdlg-link"></button>` : ''}${tick ? `<label class="okdlg-tick"><input type="checkbox"><span></span></label>` : ''}
      <div class="okdlg-btns"><button class="okdlg-ok${danger ? ' danger' : ''}"></button>${cancel ? `<button class="okdlg-no"></button>` : ''}</div>
    </div>`;
    const okBtn = okPart('.okdlg-ok', bg);
    if (title) okPart('h3', bg).textContent = title;
    okPart('p', bg).textContent = msg;
    okBtn.textContent = ok;
    if (cancel) okPart('.okdlg-no', bg).textContent = cancel;
    if (link) { const b = okPart('.okdlg-link', bg); b.textContent = link[0]; b.onclick = () => { void okOpenUrl(link[1]); }; }
    const box = $<HTMLInputElement>('.okdlg-tick input', bg);
    if (box && okBtn instanceof HTMLButtonElement) { okPart('.okdlg-tick span', bg).textContent = tick; okBtn.disabled = true; box.onchange = () => { okBtn.disabled = !box.checked; }; }
    const inp = $<HTMLInputElement>('.okdlg-in', bg); if (inp) inp.value = input ?? '';
    const done = (v: string | boolean | null) => { window.removeEventListener('keydown', key, true); bg.remove(); if (prev && 'focus' in prev && typeof prev.focus === 'function') try { prev.focus(); } catch {} res(v); };
    const yes = () => { if (!box || box.checked) done(inp ? inp.value : true); }, no = () => done(inp ? null : false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); no(); }
      else if (e.key === 'Enter' && (inp ? document.activeElement === inp : true)) { e.preventDefault(); e.stopPropagation(); yes(); }
    };
    // the dialog is above everything: it takes its keys first (the window, on the key's way down), so Esc never
    // also closes the window the dialog was opened from
    window.addEventListener('keydown', key, true);
    okBtn.onclick = yes;
    if (cancel) okPart('.okdlg-no', bg).onclick = no;
    bg.onmousedown = e => { if (e.target === bg) no(); };
    document.body.appendChild(bg);
    setTimeout(() => { if (inp) { inp.focus(); inp.select(); } else okBtn.focus(); }, 0);
  });
}
/** Instead of confirm(): resolves true or false. */
function okConfirm(msg: string, o: OkWords = {}): Promise<boolean> { return okDialog({ msg, ok: o.ok || 'אישור', cancel: o.cancel || 'ביטול', danger: !!o.danger, title: o.title || '', tick: o.tick || '', ...(o.link ? { link: o.link } : {}) }).then(v => v === true); }
/** Instead of prompt(): resolves the text, or null when cancelled. */
function okPrompt(msg: string, def: string | number | null = '', o: OkWords = {}): Promise<string | null> { return okDialog({ msg, input: def == null ? '' : String(def), ok: o.ok || 'אישור', title: o.title || '' }).then(v => typeof v === 'string' ? v : null); }
