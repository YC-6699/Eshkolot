/* =====================================================================
   The times of Shabbat and of a festival where one looks for them in the calendar (feedback 93 and 94: two users
   thought the candles and the end of Shabbat were missing; they stood only at the end of the day's details, and only
   on that very day): in the month, at the foot of the square of the eve and of the day it ends; and at the head of
   the details of ANY day chosen, those of the Shabbat or festival of that day, or of the next one. The times are the
   engine's (hcal_zmanim), by the calendar's settings; with no place chosen there are none.
   ===================================================================== */

interface CalShTime { id: string; name: string; t: number; hi?: boolean }

/** the times of a day at a place, kept until a setting changes (calAfter) */
async function calZmOf(iso: string, place: { lat: number; lon: number; elev?: number; name?: string }): Promise<{ shown: CalShTime[] } | null> {
  const k = iso + '|' + place.lat + '|' + place.lon + '|' + (place.elev || 0);
  const kept: { shown: CalShTime[] } | undefined = CAL.zm.get(k);
  if (kept) return kept;
  try {
    const { candles, ...want } = calWant();
    const z: { shown: CalShTime[] } = await DESK.call('hcal_zmanim', { date: iso, lat: place.lat, lon: place.lon, elev: place.elev || 0, name: place.name || '', israel: calIsrael(), ...want, zm: want.zm ?? null, shab_end: want.shab_end ?? null, ...(candles === null ? {} : { candles }) });
    CAL.zm.set(k, z);
    return z;
  } catch (e) { return null; }
}
/** Shabbat, or a festival on which work is not done */
const calHoly = (d: CalPDay | undefined): boolean => !!d && (d.dow === 6 || (d.items || []).some(x => x.k === 'yt'));
const calIsEnd = (x: CalShTime): boolean => !!x.hi && x.id !== 'candles' && !x.id.startsWith('chametz');

/** The line at the foot of a day's square, for the days that have one: all of them before the month is drawn, so
    nothing moves when they come. In a narrow window only the short name is seen (the rest is in the inner span). */
async function calShFoots(days: CalPDay[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(), place = calPlace();
  if (!place) return out;
  const next = days.length ? (await calDays(calAdd(days[days.length - 1]?.date ?? '', 1), 1))[0] as CalPDay | undefined : undefined;
  await Promise.all(days.map(async (d, i) => {
    const now = calHoly(d), then = calHoly(days[i + 1] ?? next);
    if (now === then) return;
    const x = (await calZmOf(d.date, place))?.shown.find(now ? calIsEnd : y => y.id === 'candles');
    if (x) out.set(d.date, `<span class="calsht"><i>${now ? `צאת<span> ${d.dow === 6 ? 'השבת' : 'החג'}</span>` : '<span>הדלקת </span>נרות'}</i><b>${calTime(x.t, place.tz)}</b></span>`);
  }));
  return out;
}

/** The part at the head of a day's details: the Shabbat or festival of the day, or the next one. */
async function calShSection(iso: string): Promise<string> {
  const place = calPlace();
  if (!place) return '';
  // from a week back, as the day may be the last of several; a Shabbat is never further than a week on
  const days: CalPDay[] = await calDays(calAdd(iso, -7), 18);
  let a = 7;
  while (a < days.length && !calHoly(days[a])) a++;
  let z = a;
  while (a > 0 && calHoly(days[a - 1])) a--;
  while (calHoly(days[z + 1])) z++;
  const eve = days[a - 1], last = days[z];
  if (!eve || !last) return '';
  const [e, l] = await Promise.all([calZmOf(eve.date, place), calZmOf(last.date, place)]);
  const row = (x: CalShTime, d: CalPDay) => `<div class="cdsh"><span>${esc(x.name)}<small>יום ${esc(CAL_DOW[d.dow] ?? '')}, ${esc(d.hd)} ${esc(d.hm)}</small></span><b>${calTime(x.t, place.tz)}</b></div>`;
  const rows = (e?.shown ?? []).filter(x => x.id === 'candles').map(x => row(x, eve)).concat((l?.shown ?? []).filter(calIsEnd).map(x => row(x, last)));
  if (!rows.length) return '';
  const run = days.slice(a, z + 1), shab = run.some(d => d.dow === 6), yt = run.some(d => (d.items || []).some(x => x.k === 'yt'));
  return `<section class="cdshw"><h5>${yt && shab ? 'זמני החג והשבת' : yt ? 'זמני החג' : 'זמני השבת'} – ${esc(place.name || 'מיקום אישי')}</h5>${rows.join('')}</section>`;
}
