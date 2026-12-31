/* =====================================================================
   כתבו לנו ← "מה כבר שלחתי" (בקשה של משתמש, 31.12.2026): ההודעות שנכתבו במחשב הזה, החדשה ראשונה,
   ומה עלה בגורל כל אחת. הרשימה נשמרת במנוע (feedback.rs, `feedback_list`), במחשב בלבד, ובלי התמונות.
   היא נפתחת באותו החלון, במקום הטופס; מה שנכתב בטופס ועוד לא נשלח נשאר בו.
   ===================================================================== */
const FBM_STATE: Record<string, readonly [string, string]> = {
  sent: ['הגיעה אלינו', ''],
  waits: ['ממתינה לשליחה', 'התוכנה תשלח אותה מעצמה'],
  refused: ['לא התקבלה', 'אפשר להעתיק את הטקסט ולשלוח שוב'],
};
{
  const st = document.createElement('style');
  st.textContent = `
.fbaddr.fbmineb{font-size:13px;font-weight:400;margin-inline-start:16px}
.fbwin.mine .fbbody:not(.fbmine),.fbwin.mine .fbfoot{display:none}
.fbmine{padding-bottom:24px;gap:0}
.fbmine h2{margin-bottom:14px}
.fbmi{padding:12px 0;border-top:1px solid var(--line)}
.fbmi .h{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12.5px;color:var(--muted);margin-bottom:5px}
.fbmi .h b{font-weight:600;color:var(--ink)}
.fbmi .h .s{margin-inline-start:auto}
.fbmi .h .s:not(.sent){color:var(--ink);font-weight:600}
.fbmi .t{font-size:13.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}`;
  document.head.append(st);
}

function feedbackMineRow(m: Engine.FeedbackMine): string {
  const kind = FB_KINDS.find(k => k[0] === m.kind)?.[1] ?? '';
  const [name, tip] = FBM_STATE[m.state] ?? ['', ''];
  const when = m.at ? new Date(m.at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const pics = m.pics === 1 ? 'תמונה אחת' : m.pics > 1 ? `${m.pics} תמונות` : '';
  return `<div class="fbmi"><div class="h">${kind ? `<b>${esc(kind)}</b>` : ''}<span>${esc(when)}</span>${pics ? `<span>${pics}</span>` : ''}<span class="s ${esc(m.state)}"${tip ? ` title="${tip}"` : ''}>${name}</span></div><div class="t">${esc(m.text)}</div></div>`;
}
/** the list in the place of the form */
async function feedbackMine(): Promise<void> {
  const list = await DESK.call('feedback_list', {}).catch(() => null);
  const win = $('#fbp .fbwin'); if (!win || $('#fbp .fbmine')) return;
  const box = document.createElement('div'); box.className = 'fbbody fbmine';
  box.innerHTML = `<h2>מה כבר שלחתי<button class="fbaddr fbmineb" id="fbBack">חזרה לכתיבה</button></h2>`
    + (!list ? '<p class="fbhint">לא ניתן לקרוא את הרשימה כרגע.</p>' : list.map(feedbackMineRow).join('') || '<p class="fbhint">עוד אין כאן הודעות.</p>')
    + '<p class="fbhint" style="margin:14px 0 0">הודעות שנשלחו מגרסאות קודמות של התוכנה, או במייל, אינן מופיעות כאן.</p>';
  win.classList.add('mine');
  win.append(box);
  const back = need(box.querySelector<HTMLElement>('#fbBack'), 'the way back');
  back.onclick = () => { box.remove(); win.classList.remove('mine'); $('#fbText')?.focus(); };
  back.focus();
}
