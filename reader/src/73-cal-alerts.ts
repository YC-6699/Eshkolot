/* =====================================================================
   Reminders before the times of the day (the tool "לוח שנה"): their list in the calendar's settings, S.cal.alerts.
   Which one rings when, the silence of Shabbat and the festivals and the card itself are the engine's
   (crates/okcore/src/hcal/alerts.rs); the date's helper shows it (src-tauri/src/alert_win.rs), also while the
   program is closed.
   ===================================================================== */

interface CalNamed { id: string; name: string }
/** what of the engine's hcal_places the list needs */
interface CalTimes { luach: CalNamed[]; zmanim: CalNamed[] }

/** the reminders as the user keeps them; what an older or a broken copy holds beside them is left out */
function calAlerts(): Reader.CalAlert[] {
  const l: unknown = calSet().alerts;
  return Array.isArray(l) ? l.filter((a): a is Reader.CalAlert => !!a && typeof a === 'object' && typeof a.id === 'string') : [];
}

/** the times a reminder may be before: those of the calendar chosen, the candles and the end of Shabbat */
function calAlertTimes(meta: CalTimes): CalNamed[] {
  const day = calSet().luach ? meta.luach.filter(x => x.id !== 'rt') : meta.zmanim;
  return [{ id: 'candles', name: 'הדלקת נרות' }, { id: 'end', name: 'צאת השבת והחג' }, ...day.filter(x => x.id !== 'candles' && x.id !== 'end')];
}

function calAlertsHtml(meta: CalTimes | null): string {
  if (!meta) return '<span class="setmuted">טוען…</span>';
  if (!calPlace()) return '<span class="setmuted">כדי לקבל תזכורות יש לבחור מקום, למעלה.</span>';
  const times = calAlertTimes(meta);
  const rows = calAlerts().map((a, i) => {
    const known = times.some(t => t.id === a.id);
    const opts = (known ? '' : `<option value="${esc(a.id)}" selected>הזמן הזה אינו בלוח שנבחר</option>`) + times.map(t => `<option value="${esc(t.id)}" ${t.id === a.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
    const when = a.id === 'end' ? '<span class="setmuted">כשמגיע הזמן</span>' : `<label><input type="number" class="setnum" min="0" max="180" value="${Math.round(+a.before || 0)}" data-a="before"> דקות לפני</label>`;
    return `<div class="calal" data-i="${i}"><select data-a="id" aria-label="הזמן">${opts}</select><span class="calalw">${when}</span><label><input type="checkbox" data-a="sound" ${a.sound !== false ? 'checked' : ''}> צליל</label><button class="calbtn" data-a="del" title="הסרת התזכורת">${ICON('close')}</button></div>`;
  }).join('');
  return `<div class="calals">${rows}<button class="cdadd" data-a="add">${ICON('plus')} הוספת תזכורת</button></div>`;
}

function calAlertsWire(el: HTMLElement): void {
  const put = (l: Reader.CalAlert[], redraw: boolean) => { calSet().alerts = l; calAfter(); if (redraw) setRedraw(); };
  el.onclick = e => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('button[data-a]') : null;
    if (!b) return;
    const l = calAlerts();
    if (b.dataset['a'] === 'add') put([...l, { id: 'shma_gra', before: 10, sound: true }], true);
    else { const i = Number(b.closest<HTMLElement>('.calal')?.dataset['i']); put(l.filter((_, k) => k !== i), true); }
  };
  el.onchange = e => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;
    const l = calAlerts(), a = l[Number(t.closest<HTMLElement>('.calal')?.dataset['i'])];
    if (!a) return;
    if (t instanceof HTMLSelectElement) { a.id = t.value; put(l, true); }
    else if (t.dataset['a'] === 'sound') { a.sound = t.checked; put(l, false); }
    else { a.before = Math.max(0, Math.min(180, Math.round(+t.value || 0))); t.value = String(a.before); put(l, false); }
  };
}

/** days before one of the user's own days it is told, as the settings keep it; none when it is not set */
function calDayAlert(): number | null {
  const n = calSet().dayAlert;
  return typeof n === 'number' && n >= 0 ? Math.min(30, Math.round(n)) : null;
}
const CAL_REMIND: [number, string][] = [[0, 'ביום עצמו'], [1, 'יום לפני'], [3, 'שלושה ימים לפני'], [7, 'שבוע לפני']];
/** the choices of a reminder before a day: of the settings (none first), or of one day (first: as the settings say) */
function calRemindOpts(cur: unknown, ofDay: boolean): string {
  const now = typeof cur === 'number' ? (cur < 0 ? -1 : Math.round(cur)) : null;
  const all: [number | null, string][] = ofDay ? [[null, 'כמו בהגדרות'], [-1, 'בלי תזכורת'], ...CAL_REMIND] : [[null, 'בלי תזכורת'], ...CAL_REMIND];
  if (now !== null && !all.some(([v]) => v === now)) all.push([now, `${now} ימים לפני`]);
  return all.map(([v, n]) => `<option value="${v === null ? '' : v}" ${v === now ? 'selected' : ''}>${n}</option>`).join('');
}

/** the group of the settings */
function calAlertsGroup(meta: CalTimes | null): Reader.Group {
  return { name: 'תזכורות', rows: [{ kind: 'html', t: 'תזכורות לפני זמני היום', d: 'חלון קטן ליד השעון, גם כשהתוכנה סגורה. מהשקיעה ועד צאת השבת או החג אין תזכורות', wideRow: true, kw: 'התראה התראות צליל קריאת שמע הדלקת נרות',
    html: () => calAlertsHtml(meta), wire: (el: HTMLElement) => calAlertsWire(el) },
  { kind: 'html', t: 'תזכורת לפני יום אישי', d: 'יארצייט, יום הולדת או יום אחר שהוספת. החלון נשאר עד שלוחצים הבנתי. לכל יום אפשר לבחור אחרת בעריכה שלו', kw: 'יארצייט יום הולדת יום פטירה אזכרה התראה',
    html: () => `<select id="calDayAl" aria-label="תזכורת לפני יום אישי">${calRemindOpts(calDayAlert(), false)}</select>`,
    wire: (el: HTMLElement) => { const s = el.querySelector('select'); if (s) s.onchange = () => { const c = calSet(); if (s.value === '') delete c.dayAlert; else c.dayAlert = Number(s.value); calAfter(); }; } }] };
}
