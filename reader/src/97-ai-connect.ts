/* =====================================================================
   הספרייה כמקור לתוכנת AI של המשתמש (the owner's decision, Dec 24 2026): the settings' part חיפוש ← חיבור ל־AI.
   A program on the user's computer that speaks MCP (Claude's desktop program) gets tools that search and read
   the library through the engine, reading only; the AI is the user's own, the program carries no key.
   Everything is the engine's (crates/okcore/src/ai): `ai_status`, `ai_set {on}`, `ai_claude {on}`. Here are only
   the rows: the switch, Claude's connection in one click, and the lines for another program.
   ===================================================================== */
const AIC: { st: Engine.Commands['ai_status']['answer'] | null; busy: boolean; asked: number } = { st: null, busy: false, asked: 0 };

/** the state as the engine tells it now; the settings are drawn again when it came */
function aicRefresh(): void {
  const at = Date.now();
  if (at - AIC.asked < 1500) return;
  AIC.asked = at;
  void DESK.call('ai_status', {}).then(st => { const was = JSON.stringify(AIC.st); AIC.st = st; if (JSON.stringify(st) !== was && document.querySelector('#okSet')) setRedraw(); }, () => {});
}
/** one change at a time: the engine's answer is the new state */
async function aicDo(what: 'ai_set' | 'ai_claude', on: boolean, done: string): Promise<void> {
  if (AIC.busy) return;
  AIC.busy = true;
  // the user decided about it himself: it is not offered any more
  if (!S.aiOffered) { S.aiOffered = true; save(); }
  document.getElementById('aiOffer')?.remove();
  try { AIC.st = await DESK.call(what, { on }); if (done) toast(done, 6000); }
  catch(e) { toast(String(e instanceof Error ? e.message : e), 8000); }
  AIC.busy = false;
  if (document.querySelector('#okSet')) setRedraw();
}
function aicClaudeHtml(): string {
  const st = AIC.st;
  if (!st) return '<span class="setmuted">בודק…</span>';
  if (!st.claude) return '<span class="setmuted">Claude למחשב לא נמצא במחשב הזה</span>';
  const state = st.connected ? (st.moved ? 'מחובר למקום קודם של התוכנה' : 'מחובר') : 'לא מחובר';
  const btn = st.connected && !st.moved ? '<button class="setbtn" data-aic="off">ניתוק</button>' : `<button class="setbtn pri" data-aic="on">${st.connected ? 'חיבור מחדש' : 'חיבור'}</button>`;
  return `<span class="setmuted">${state}</span> ${btn}`;
}
function aicClaudeWire(box: HTMLElement): void {
  box.querySelectorAll<HTMLElement>('[data-aic]').forEach(b => b.onclick = () => {
    const on = b.dataset.aic === 'on';
    void aicDo('ai_claude', on, on ? AIC_DONE : 'נותק. השינוי ייכנס לתוקף כש־Claude ייפתח מחדש.');
  });
}

/** Offered ONCE (the owner's decision, Dec 27 2026: never connected without being asked): the library is open and
    Claude's desktop program is on this computer, not connected yet — a small card at the bottom corner, as the
    notice of a new version. Whatever is answered, or nothing, it does not come back; the settings always have it. */
async function aicOffer(): Promise<void> {
  if (S.aiOffered || !isMainWin() || !LIB.files.length) return;
  let st: Engine.Commands['ai_status']['answer'];
  try { st = await DESK.call('ai_status', {}); } catch { return; }
  AIC.st = st;
  // no Claude here, or connected already; another card is on the screen: the next start asks again
  if (S.aiOffered || !st.claude || st.connected || document.querySelector('.updcard')) return;
  S.aiOffered = true; save();
  const d = document.createElement('div');
  d.id = 'aiOffer'; d.className = 'updcard'; d.setAttribute('role', 'status');
  d.innerHTML = `<div class="updcard-ic">${ICON('search')}</div>
    <div class="updcard-t"><b>לחבר את Claude לספרייה?</b><small>כשתשאלו אותו, הוא יוכל לחפש ולקרוא בספרים שכאן. קריאה בלבד.</small></div>
    <button class="updcard-go" data-aio="yes">חיבור</button>
    <button class="updcard-what" data-aio="no">לא תודה</button>`;
  document.body.appendChild(d);
  need(d.querySelector<HTMLElement>('[data-aio="yes"]'), 'the offer').onclick = () => { void aicDo('ai_claude', true, AIC_DONE); };
  need(d.querySelector<HTMLElement>('[data-aio="no"]'), 'the offer').onclick = () => { d.remove(); toast('אפשר לחבר בכל עת: הגדרות ← חיפוש ← חיבור ל־AI', 6000); };
}
const AIC_DONE = 'חובר. יש לסגור את Claude לגמרי ולפתוח אותו מחדש.';

SET_MORE.push(secs => {
  aicRefresh();
  const rows = setAt(secs, 'search/ai');
  rows.push({
    kind: 'toggle', k: 'aiOn', t: 'הספרייה כמקור ל־AI', kw: 'בינה מלאכותית AI Claude קלוד MCP חיבור מקור שאל את הספרים',
    d: 'תוכנת AI שבמחשב שלך (כמו Claude) תוכל לחפש ולקרוא בספרים של @@APP_NAME@@. קריאה בלבד, ורק כשהיא נשאלת.',
    get: () => !!AIC.st?.on, on: () => !!AIC.st?.on,
    set: (v: boolean) => { void aicDo('ai_set', !!v, ''); },
    subOn: () => !!AIC.st?.on,
    sub: () => [
      { kind: 'html', t: 'Claude למחשב', d: 'מוסיף את @@APP_NAME@@ לרשימת המקורות של Claude. שאר ההגדרות שלו לא משתנות, ונשמר עותק. אחרי עדכון של @@APP_NAME@@ פותחים את Claude מחדש.', html: aicClaudeHtml, wire: aicClaudeWire },
      act('תוכנת AI אחרת', 'לתוכנה אחרת שתומכת ב־MCP: מדביקים את השורות האלה ברשימת השרתים המקומיים שלה.', 'העתקת השורות', () => {
        const text = AIC.st?.snippet || '';
        if (text) void navigator.clipboard.writeText(text).then(() => toast('השורות הועתקו'), () => toast('ההעתקה לא הצליחה'));
      }),
      { kind: 'html', t: 'הספרים הזמינים', d: 'הרשימה מתעדכנת בכל פעם שהספרייה נפתחת כאן.', html: () => `<span class="setmuted">${AIC.st && AIC.st.books ? AIC.st.books.toLocaleString() + ' ספרים' : 'הרשימה תישמר כשהספרייה תיפתח'}</span>` },
    ],
  });
});
