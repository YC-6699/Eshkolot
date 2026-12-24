// ניהול זמן עבודה: the two quiet offers of the tool (the owner's wish: smart, never nagging). Each is ONE small card
// at the window's bottom corner, shown once, with its own "not again":
//   - while the user writes in a document of האשכול שלי and the clock rests, the card offers to start it on the job
//     used last (S.workOffer; never the other way: leaving the document stops nothing — his work is also searches,
//     Word and other programs);
//   - after a long stretch of work with no break, the card says so and offers a break (S.workLong minutes; off
//     until the user sets it).
const WKN: {
  /** the moment the offer to start was shown last (once in half an hour at most) */
  offered: number;
  /** the stretch of work with no break that is on now began then (0 = none), and whether its card was shown */
  since: number;
  told: boolean;
} = { offered: 0, since: 0, told: false };

function wkNudge(text: string, buttons: { name: string; pri?: boolean; run: () => void }[]): void {
  $('#wkNudge')?.remove();
  const card = document.createElement('div');
  card.id = 'wkNudge'; card.className = 'wknudge'; card.setAttribute('role', 'status');
  card.innerHTML = `${ICON('work')}<span>${esc(text)}</span>${buttons.map((b, i) => `<button class="pbtn ${b.pri ? 'pri' : ''}" data-n="${i}">${esc(b.name)}</button>`).join('')}<button class="wkib" data-n="x" title="סגירה">${ICON('close')}</button>`;
  document.body.appendChild(card);
  $$('[data-n]', card).forEach(el => el.onclick = () => { card.remove(); buttons[+need(el.dataset['n'], 'a button')]?.run(); });
  setTimeout(() => card.remove(), 45000);
}

/** A document of האשכול שלי was changed (78-mine-write.ts tells): the clock is offered when it rests. */
function wkWriting(): void {
  if (!TOOLS.on('work') || S.workOffer === false || $('#wkNudge') || Date.now() - WKN.offered < 30 * 60000) return;
  WKN.offered = Date.now();
  (async () => {
    await wkLoad();   // always asked anew: the clock may have been started a moment ago, by the icon beside Windows' clock or in another window
    if (wkRunning()) return;
    const last = S.workJob || WK.now?.last_job || 0, job = WK.by.get(last);
    if (!job || job.gone) return;   // someone who never used the clock is offered nothing
    wkNudge('שעון העבודה לא פועל', [
      { name: `הפעלה: ${job.name}`, pri: true, run: () => { wkStart(job.id).then(() => toast('השעון פועל: ' + wkName(job.id))).catch((e: unknown) => toast(wkErr(e))); } },
      { name: 'אל תציע שוב', run: () => { S.workOffer = false; save(); toast('ההצעה כובתה. אפשר להחזיר אותה בהגדרות הכלי.'); } },
    ]);
  })().catch((e: unknown) => console.warn('work', e));
}

/** Once a minute while a clock runs (wkBeat): a long stretch with no break is told once. */
function wkLongCheck(): void {
  const r = wkRunning();
  if (!r || r.paused != null) { WKN.since = 0; WKN.told = false; return; }
  // the stretch began with the record, or — after a break — when this window first saw the clock run again
  if (!WKN.since) WKN.since = r.brk ? Date.now() : r.start;
  const mins = typeof S.workLong === 'number' ? S.workLong : 0;
  if (!mins || WKN.told || Date.now() - WKN.since < mins * 60000) return;
  WKN.told = true;
  wkNudge(`${wkDur(Date.now() - WKN.since)} של עבודה בלי הפסקה`, [
    { name: 'הפסקה', pri: true, run: () => { wkPause().catch((e: unknown) => toast(wkErr(e))); } },
    { name: 'ממשיכים', run: () => { WKN.since = Date.now(); WKN.told = false; } },
  ]);
}

/* ---------- the words written in the program, for a job whose output is counted in words ---------- */
const wkInWords = (unit: string): boolean => /מי?לים/.test(unit);
async function wkWordsNow(): Promise<number> {
  return (await DESK.call('mine_docs', {})).reduce((n, d) => n + d.words, 0);
}
/** The clock began (wkStart): the words written so far are noted, when the job's output is words. */
async function wkWordsMark(): Promise<void> {
  const r = wkRunning();
  if (!r || !wkInWords(wkUnit(r.job))) return;
  try { S.workWords = { rec: r.id, n: await wkWordsNow() }; save(); } catch (e) { console.warn('work', e); }
}
/** The clock ends (wkStop): the words written in the program since this record began, or null when not known. */
async function wkWordsDone(rec: number, unit: string): Promise<number | null> {
  const at = S.workWords;
  if (!wkInWords(unit) || !at || typeof at !== 'object' || at.rec !== rec || typeof at.n !== 'number') return null;
  try {
    for (const f of $$<HTMLIFrameElement>('iframe')) { try { await f.contentWindow?.WRITE?.flush(); } catch { /* a frame that is no editor */ } }
    const n = await wkWordsNow() - at.n;
    return n > 0 ? n : null;
  } catch (e) { console.warn('work', e); return null; }
}
