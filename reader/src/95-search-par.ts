/* =====================================================================
   מקבילות: מדביקים קטע, ונמצא איפה הוא כתוב – גם בשינויי נוסח, גם כשחסרות
   בו מילים, וגם כשהמילים כתובות יחד ולא ברצף (rsearch.rs, Par). החלטת
   ידידיה: זה חיפוש של מחפשי נוסחאות, ולכן הוא חלק מ"מתקדם" – בחלונית
   ובחלון המלא – ולא סוג של חיפוש בפני עצמו.
   ===================================================================== */
const PAR_SAY = 'הדביקו קטע של 4 מילים או יותר, ונמצא איפה הוא כתוב: גם בשינויי נוסח, גם כשחסרות מילים באמצע';

/** the two ways of "מתקדם": words in the syntax, or a passage */
function parKindHtml(par: boolean): string {
  return `<div class="advseg" role="tablist" aria-label="מה לחפש">${([['adv', 'מילים', 'שורת חיפוש עם סימנים ואפשרויות לכל מילה'], ['par', 'מקבילות', 'איפה עוד כתוב הקטע הזה']] as const)
    .map(([k, n, t]) => `<button data-advk="${k}" role="tab" title="${t}" aria-selected="${(k === 'par') === par}" class="${(k === 'par') === par ? 'on' : ''}">${n}</button>`).join('')}</div>`;
}
/** the row under the words, the same in both ways: which of them, and the full window */
function parRowHtml(par: boolean): string {
  return `<div class="sbrow advkrow">${parKindHtml(par)}<button class="spsmall" id="sAdvOpen" title="${par ? 'הקטע בחלון רחב' : 'המילים ברשימה או בטבלה, עם כל האפשרויות'} (גם: לחיצה כפולה על חיפוש)">החלון המלא</button></div>`;
}
/** the words of the other way, when this one is still empty: words with no signs are a passage, and a passage words */
function parFill(q: Reader.Search, to: string): void {
  const plain = (s: string) => s && !advIsSyntax(s) ? s : '';
  if (to === 'par') { if (!(q.par || '').trim()) q.par = plain((q.adv || '').trim()); }
  else if (!(q.adv || '').trim()) { const p = (q.par || '').trim(); q.adv = p.split(/\s+/).length <= 8 ? plain(p) : ''; }
}

/* ---- in the side panel ---- */
function parPaneHtml(q: Reader.Search): string {
  return `<div class="spq sbq parq"><textarea id="sPar" placeholder="${esc(PAR_SAY)}" aria-label="הקטע לחיפוש מקבילות">${esc(q.par || '')}</textarea>
      <button class="spgo" id="sGo" title="חיפוש (Enter)">${SRCH.running ? ICON('stop') : ICON('search')}</button></div>
    ${parRowHtml(true)}`;
}
/** both ways of the panel: the switch between them, the full window, and Enter in the passage's box */
function parPaneWire(box: HTMLElement): void {
  $$<HTMLButtonElement>('[data-advk]', box).forEach(b => b.onclick = () => {
    if (b.classList.contains('on')) return;
    readSearchFormSafe(); const q = SRCH.q; if (!q) return;
    q.mode = b.dataset.advk === 'par' ? 'par' : 'adv'; parFill(q, q.mode);
    renderSearchPage();
  });
  const t = $<HTMLTextAreaElement>('#sPar', box); if (!t) return;
  t.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); readSearchForm(); void runCorpusSearch(); } };
  const o = $<HTMLButtonElement>('#sAdvOpen', box); if (o) o.onclick = () => { readSearchFormSafe(); advOpen(); };
}

/* ---- in the full window: over the words' place, which keeps its size ---- */
function parWinHtml(q: Reader.Search | null): string {
  return `<div class="advpar" id="advParW"><textarea id="advPar" placeholder="${esc(PAR_SAY)}" aria-label="הקטע לחיפוש מקבילות">${esc((q && q.par) || '')}</textarea>
    <p>נמצאים ציטוטים ונוסחים אחרים של הקטע. קודם השורות שהקטע כתוב בהן ברצף, ואחריהן שורות שיש בהן כל המילים, לא ברצף. מילים נדירות מקרבות תוצאה, ולשון שגורה מרחיקה אותה.</p></div>`;
}
/** which way the window shows */
function parWinShow(par: boolean): void {
  const w = ADV.el; if (!w) return;
  const q: Reader.Search = { adv: ADV.text, par: $<HTMLTextAreaElement>('#advPar', w)?.value || '' };
  const line = $<HTMLInputElement>('#advQ', w); if (line) q.adv = line.value;
  parFill(q, par ? 'par' : 'adv');
  ADV.par = par;
  need($('.advwin', w), '.advwin').classList.toggle('ispar', par);
  $$('[data-advk]', w).forEach(b => { const on = (b.dataset.advk === 'par') === par; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  const t = $<HTMLTextAreaElement>('#advPar', w); if (t && par) { t.value = q.par || ''; t.focus(); }
  if (line && !par) { if (line.value !== (q.adv || '')) { line.value = q.adv || ''; line.dispatchEvent(new Event('input')); } line.focus(); }
}
/** the window's search of a passage */
function parWinRun(): boolean {
  const text = ($<HTMLTextAreaElement>('#advPar')?.value || '').trim();
  if (text.split(/\s+/).filter(Boolean).length < 4) { toast('יש להדביק לפחות 4 מילים'); return false; }
  const q: Reader.Search = Object.assign({}, SRCH.q || {}, { mode: 'par', par: text, terms: [] });
  delete q.eq;
  advRunWith(q);
  return true;
}
