/* A save of the settings that the window's storage refused (save, 01-core.js) is never silent: until now such a save
   was dropped without a word, and from that moment nothing the user changed was kept — tabs, bookmarks, settings —
   in the window or in the engine's copy, which is made of the window's (98-user-store.js). The window's storage holds
   a few million letters in all; it refuses when the settings outgrow it, or when it cannot be written at all.

   The user is told once, by a card that stays until it is closed, with the way to write to us; the report then says
   how large the settings are and which of them are the largest — their names and sizes only, never what they hold.
   A save that is written again takes the card away, and a later failure is told anew.

   `save` runs while the page still loads, so nothing here needs a `const` of a later part: the state is `SAVE`'s own
   (`failed`, `told`), and a failure that comes before the page has a body is told by the next one. */

/** The settings' size, and the largest of them: "5,012,330 אותיות: cmpJobs 4,800,120, history 96,400, …". */
function saveSizes(): string {
  const sizes: [string, number][] = [];
  let all = 0;
  for (const [k, v] of Object.entries(S)) {
    let n = 0;
    // (a value that cannot be written is the very thing looked for: it is listed as such)
    try { n = (JSON.stringify(v) ?? '').length; } catch { n = -1; }
    sizes.push([k, n]);
    all += Math.max(n, 0);
  }
  sizes.sort((a, b) => (a[1] < 0 ? -1 : b[1] < 0 ? 1 : b[1] - a[1]));
  const told = (n: number): string => (n < 0 ? 'לא נכתב' : n.toLocaleString('en-US'));
  return `${told(all)} אותיות: ${sizes.slice(0, 5).map(([k, n]) => `${k} ${told(n)}`).join(', ')}`;
}

/** The window's storage refused a save. @param e what it said */
function saveFailed(e: unknown): void {
  SAVE.failed++;
  if (SAVE.told || !document.body) return;
  SAVE.told = true;
  const full = e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22);
  const sizes = saveSizes();
  console.warn('the settings were not saved', e, sizes);
  const d = document.createElement('div');
  d.id = 'saveFail'; d.className = 'updcard'; d.setAttribute('role', 'alert');
  d.innerHTML = `<div class="updcard-ic">${ICON('database')}</div>
    <div class="updcard-t"><b>ההגדרות לא נשמרו</b><small>${full ? 'אין עוד מקום באחסון של החלון.' : 'האחסון של החלון אינו זמין.'} מה שתשנו מעכשיו (לשוניות, סימניות, הגדרות) לא יישמר אחרי סגירת התוכנה.</small></div>
    <button class="updcard-go" data-sf="write">כתבו לנו</button>
    <button class="updcard-x" data-sf="x" title="סגירה" aria-label="סגירה">${ICON('close')}</button>`;
  document.body.appendChild(d);
  need(d.querySelector<HTMLElement>('[data-sf="x"]'), 'the close button').onclick = () => d.remove();
  need(d.querySelector<HTMLElement>('[data-sf="write"]'), 'the report button').onclick = () => {
    const line = `ההגדרות לא נשמרו (${full ? 'האחסון של החלון מלא' : 'האחסון של החלון אינו זמין: ' + String(e).slice(0, 120)}). גודל ההגדרות: ${sizes}.`;
    FB.kind = 'bug';
    FB.text = FB.text && FB.text.trim() ? `${line}\n${FB.text}` : `${line}\n`;
    d.remove();
    if ($('#fbp')) feedbackClose();
    feedbackPanel();
  };
}

/** A save was written again: the card goes, and a later failure is told anew. */
function saveBack(): void {
  SAVE.failed = 0; SAVE.told = false;
  document.getElementById('saveFail')?.remove();
}
