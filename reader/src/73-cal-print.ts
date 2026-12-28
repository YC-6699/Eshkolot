/* =====================================================================
   Printing the calendar (the tool "לוח שנה"; the owner's decision, Dec 28 2026): the month shown, Hebrew or civil,
   as one sheet of squares, or the Hebrew year as one sheet of its months. The sheet is made here from the engine's
   days (hcal_days, hcal_hmonth, hcal_zmanim) and goes out as every page of the program does: the program's own
   printing, or a PDF file (writePagesOut, 78-mine-write.ts) — never the browser's window.
   ===================================================================== */

/** a day as the engine's hcal_days gives it (what the sheet needs of it) */
interface CalPDay {
  date: string; dow: number; hd: string; hm: string; h: number[]; g: number[];
  items?: { k: string; t: string }[]; parasha?: string;
}
interface CalPMonth { start: string; len: number; name: string; year: string; yearFull: string; m: number; dow: number; months: [number, string][] }
interface CalPShown { name: string; t: number; hi?: boolean }

/** the choices of the last sheet printed, for as long as the program is open */
const CALPR = { what: 'month', land: true, times: true, mine: true };
/** what was made last (the tests read it) */
const CALPRINT: { last: { what: string; w: number; h: number; html: string } | null } = { last: null };

const CALPR_CSS = `
.wpg-page.calpr{box-sizing:border-box;background:#fff;color:#111;direction:rtl;font-family:"Noto Sans Hebrew",sans-serif;padding:11mm 10mm 9mm;display:flex;flex-direction:column;overflow:hidden}
.calpr header{display:flex;align-items:baseline;gap:5mm;border-bottom:.6mm solid #005873;padding-bottom:2mm;margin-bottom:3mm}
.calpr header h1{margin:0;font-size:20pt;color:#005873;font-weight:700}
.calpr header span{font-size:11pt;color:#555}
.calpr header i{margin-inline-start:auto;font-style:normal;font-size:9pt;color:#777}
.calpr .pm{flex:1;display:grid;grid-template-columns:repeat(7,1fr);grid-template-rows:6.5mm;grid-auto-rows:1fr;border-top:.25mm solid #9aa;border-inline-start:.25mm solid #9aa;min-height:0}
.calpr .pm>b{font-size:9.5pt;text-align:center;line-height:6.5mm;background:#eef4f6;color:#005873;border-bottom:.25mm solid #9aa;border-inline-end:.25mm solid #9aa}
.calpr .pd{border-bottom:.25mm solid #9aa;border-inline-end:.25mm solid #9aa;padding:1mm 1.4mm;overflow:hidden;min-height:0;min-width:0;font-size:9pt;line-height:1.3}
.calpr .pd.out{background:#f6f6f6;color:#999}
.calpr .pd.shab{background:#f3f8fa}
.calpr .pd .n{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.4mm}
.calpr .pd .n b{font-size:15pt;font-weight:700}
.calpr .pd.out .n b{font-weight:400}
.calpr .pd .n small{font-size:8pt;color:#666}
.calpr .pd div{overflow-wrap:anywhere}
.calpr .pd .yt{font-weight:700;color:#005873}
.calpr .pd .fast{font-weight:700}
.calpr .pd .ev{color:#8a5a1c}
.calpr .pd .zt{color:#444}
.calpr .pd .zt span{white-space:nowrap;font-weight:600}
.calpr .py{flex:1;display:grid;gap:5mm 7mm;min-height:0;align-content:space-between}
.calpr .py section{min-width:0}
.calpr .py h4{margin:0 0 1mm;font-size:11.5pt;color:#005873;border-bottom:.25mm solid #9aa;padding-bottom:.6mm}
.calpr .py .g{display:grid;grid-template-columns:repeat(7,1fr);font-size:9pt;text-align:center;row-gap:.5mm}
.calpr .py .g i{font-style:normal;color:#777;font-size:7pt}
.calpr .py .g span{line-height:1.25}
.calpr .py .g span small{display:block;font-size:6.2pt;color:#888;line-height:1}
.calpr .py .g .yt{font-weight:700;color:#005873}
.calpr .py .g .fast{font-weight:700}
.calpr .py .g .shab{background:#eef4f6}
.calpr .py .g .ev{text-decoration:underline;text-decoration-color:#b2834b;text-decoration-thickness:.4mm}
.calpr footer{font-size:7.5pt;color:#777;margin-top:2mm;display:flex;justify-content:space-between}
`;

/** the button of the calendar's bar: what to print, then out */
function calPrintOpen(): void {
  const place = calPlace();
  CALPR.what = CAL.view === 'year' || CAL.view === 'list' ? 'year' : 'month';
  const month = CAL.view === 'gm' ? 'החודש הלועזי שמוצג' : 'החודש העברי שמוצג';
  const w: HTMLElement = calDlg('הדפסת הלוח', `
    <div class="cvrow"><label>מה להדפיס</label><div class="calseg" id="cpW"><button data-v="month" class="${CALPR.what === 'month' ? 'on' : ''}">${month}</button><button data-v="year" class="${CALPR.what === 'year' ? 'on' : ''}">השנה כולה בדף אחד</button></div></div>
    <div class="cvrow"><label>הדף</label><div class="calseg" id="cpL"><button data-v="1" class="${CALPR.land ? 'on' : ''}">A4 לרוחב</button><button data-v="0" class="${CALPR.land ? '' : 'on'}">A4 לאורך</button></div></div>
    <div class="cvrow"><label>בתוך הלוח</label><label class="cvchk"><input type="checkbox" id="cpM" ${CALPR.mine ? 'checked' : ''}> הימים שלי</label>
      <label class="cvchk" id="cpTl"><input type="checkbox" id="cpT" ${CALPR.times && place ? 'checked' : ''} ${place ? '' : 'disabled'}> הדלקת נרות וצאת השבת${place ? ` (${esc(place.name || 'מיקום אישי')})` : ''}</label></div>
    <div class="cvrow end"><button class="calpill" id="cpPdf">שמירה כקובץ PDF</button><button class="calpill pri" id="cpGo">הדפסה</button></div>`);
  const seg = (id: string) => $$<HTMLElement>(`#${id} button`, w).forEach(b => { b.onclick = () => { $$(`#${id} button`, w).forEach(x => x.classList.toggle('on', x === b)); read(); }; });
  const on = (id: string) => w.querySelector<HTMLElement>(`#${id} button.on`)?.dataset['v'] || '';
  const read = () => {
    CALPR.what = on('cpW') === 'year' ? 'year' : 'month';
    CALPR.land = on('cpL') === '1';
    CALPR.mine = !!w.querySelector<HTMLInputElement>('#cpM')?.checked;
    CALPR.times = !!w.querySelector<HTMLInputElement>('#cpT')?.checked;
    // the times are of the month's sheet only
    const tl = w.querySelector<HTMLElement>('#cpTl');
    if (tl) tl.style.visibility = CALPR.what === 'year' ? 'hidden' : '';
  };
  seg('cpW'); seg('cpL'); read();
  const out = async (how: 'print' | 'pdf') => {
    read();
    try {
      const sheet = CALPR.what === 'year' ? await calPrintYear() : await calPrintMonth();
      calDlgClose();
      CALPRINT.last = { what: CALPR.what, w: sheet.w, h: sheet.h, html: sheet.html };
      await writePagesOut(how, { title: sheet.title, w: sheet.w, h: sheet.h, css: CALPR_CSS, html: sheet.html });
    } catch (e) { toast('הכנת הדף נכשלה: ' + (e instanceof Error ? e.message : String(e)), 6000); }
  };
  const go = w.querySelector<HTMLElement>('#cpGo'), pdf = w.querySelector<HTMLElement>('#cpPdf');
  if (go) go.onclick = () => { void out('print'); };
  if (pdf) pdf.onclick = () => { void out('pdf'); };
}

interface CalSheet { title: string; w: number; h: number; html: string }
const calPrSize = () => CALPR.land ? { w: 297, h: 210 } : { w: 210, h: 297 };
const calPrFoot = () => `<footer><span>@@APP_NAME@@ · לוח שנה</span><span>${esc(calIsrael() ? 'ארץ ישראל' : 'חוץ לארץ')}</span></footer>`;
/** the lines of a day's square: what falls on it, the portion, the user's own days */
function calPrLines(d: CalPDay): string {
  let h = '';
  for (const it of d.items || []) {
    if (it.k === 'info' || (it.k === 'ev' && !CALPR.mine)) continue;
    h += `<div class="${it.k === 'yt' ? 'yt' : it.k === 'fast' ? 'fast' : it.k === 'ev' ? 'ev' : ''}">${esc((it.t.split(' – המולד')[0] || it.t))}</div>`;
  }
  if (d.parasha) h += `<div>${esc('פרשת ' + d.parasha)}</div>`;
  return h;
}

/** the month shown, a square a day */
async function calPrintMonth(): Promise<CalSheet> {
  let first: string, len: number, title: string, sub: string;
  const heb = CAL.view !== 'gm';
  if (heb) {
    const h: CalPMonth = await DESK.call('hcal_hmonth', { y: CAL.hy, m: CAL.hm });
    first = h.start; len = h.len; title = `${h.name} ${h.year}`;
    const a = first.split('-').map(Number), b = calAdd(first, len - 1).split('-').map(Number);
    sub = `${CAL_GM[(a[1] || 1) - 1]}${a[0] !== b[0] ? ' ' + a[0] : ''}${a[1] !== b[1] ? '–' + CAL_GM[(b[1] || 1) - 1] : ''} ${b[0]}`;
  } else {
    first = `${CAL.gy}-${String(CAL.gm).padStart(2, '0')}-01`;
    len = new Date(CAL.gy, CAL.gm, 0).getDate();
    title = `${CAL_GM[CAL.gm - 1]} ${CAL.gy}`;
    const o = { day_plain: calSet().dayPlain === true };
    const a: { text: string } = await DESK.call('hcal_convert', { ...o, date: first }), b: { text: string } = await DESK.call('hcal_convert', { ...o, date: calAdd(first, len - 1) });
    const an = a.text.split(' ').slice(1), bn = b.text.split(' ').slice(1);
    sub = an.join(' ') === bn.join(' ') ? an.join(' ') : `${an.slice(0, -1).join(' ')}–${bn.join(' ')}`;
  }
  const lead = new Date(first + 'T12:00:00Z').getUTCDay();
  const cells = Math.ceil((lead + len) / 7) * 7;
  const days: CalPDay[] = await calDays(calAdd(first, -lead), cells);
  const last = calAdd(first, len - 1);
  // the candles and the end of Shabbat and of a festival, of the place chosen
  const times = new Map<string, string>();
  const place = calPlace();
  if (CALPR.times && place) {
    const { candles, ...want } = calWant();
    await Promise.all(days.filter(d => d.date >= first && d.date <= last).map(async d => {
      try {
        const z: { shown: CalPShown[] } = await DESK.call('hcal_zmanim', { date: d.date, lat: place.lat, lon: place.lon, elev: place.elev || 0, name: place.name || '', israel: calIsrael(), ...want, zm: want.zm ?? null, shab_end: want.shab_end ?? null, ...(candles === null ? {} : { candles }) });
        const hi = z.shown.filter(x => x.hi);
        // the short name of a time, unless two of the day's times share it (two opinions of the end of Shabbat)
        const short = (n: string) => n.split(' – ')[0] || n;
        const name = (x: CalPShown) => hi.filter(y => short(y.name) === short(x.name)).length > 1 ? x.name : short(x.name);
        if (hi.length) times.set(d.date, hi.map(x => `<div class="zt">${esc(name(x))} <span>${calTime(x.t, place.tz)}</span></div>`).join(''));
      } catch (e) { /* a day without its times is printed without them */ }
    }));
  }
  const body = days.map(d => {
    const out = d.date < first || d.date > last;
    const big = heb ? d.hd : String(d.g[2]);
    const small = heb ? (d.g[2] === 1 ? `${d.g[2]} ${CAL_GM[(d.g[1] || 1) - 1]}` : String(d.g[2])) : (d.h[2] === 1 ? `${d.hd} ${d.hm}` : d.hd);
    return `<div class="pd${out ? ' out' : ''}${d.dow === 6 ? ' shab' : ''}"><div class="n"><b>${esc(big)}</b><small>${esc(small)}</small></div>${out ? '' : calPrLines(d) + (times.get(d.date) || '')}</div>`;
  }).join('');
  const { w, h } = calPrSize();
  const html = `<div class="wpg-page calpr" style="width:${w}mm;height:${h}mm"><header><h1>${esc(title)}</h1><span>${esc(sub)}</span>${CALPR.times && place ? `<i>הזמנים: ${esc(place.name || 'מיקום אישי')}</i>` : ''}</header>
    <div class="pm">${CAL_DOW.map(n => `<b>${n}</b>`).join('')}${body}</div>${calPrFoot()}</div>`;
  return { title: 'לוח ' + title, w, h, html };
}

/** the Hebrew year, its months on one sheet */
async function calPrintYear(): Promise<CalSheet> {
  const h0: CalPMonth & { leap?: boolean } = await DESK.call('hcal_hmonth', { y: CAL.hy, m: 7 });
  const infos: CalPMonth[] = [];
  for (const [m] of h0.months) infos.push(await DESK.call('hcal_hmonth', { y: CAL.hy, m }));
  const start = infos[0]?.start || calToday();
  const total = infos.reduce((a, x) => a + x.len, 0);
  const days: CalPDay[] = await calDays(start, total);
  let k = 0;
  const months = infos.map(info => {
    const list = days.slice(k, k + info.len); k += info.len;
    const g1 = list[0]?.g || [], g2 = list[list.length - 1]?.g || [];
    const civil = `${CAL_GM[(g1[1] || 1) - 1]}${g1[1] !== g2[1] ? '–' + CAL_GM[(g2[1] || 1) - 1] : ''} ${g2[0]}`;
    return `<section><h4>${esc(info.name)} <small style="font-weight:400;color:#777;font-size:8pt">${esc(civil)}</small></h4><div class="g">${CAL_DOW.map(n => `<i>${n === 'שבת' ? 'ש' : n[0]}</i>`).join('')}${'<span></span>'.repeat(info.dow)}${list.map(d => {
      const ks = (d.items || []).map(x => x.k);
      const c = [ks.includes('yt') ? 'yt' : ks.includes('fast') ? 'fast' : '', d.dow === 6 ? 'shab' : '', CALPR.mine && ks.includes('ev') ? 'ev' : ''].filter(Boolean).join(' ');
      return `<span class="${c}">${esc(d.hd.replace(/["']/g, ''))}<small>${d.g[2]}</small></span>`;
    }).join('')}</div></section>`;
  }).join('');
  const { w, h } = calPrSize();
  const cols = CALPR.land ? (infos.length > 12 ? 5 : 4) : 3;
  const html = `<div class="wpg-page calpr" style="width:${w}mm;height:${h}mm"><header><h1>שנת ${esc(h0.yearFull)}</h1><span>${h0.leap ? 'שנה מעוברת' : 'שנה פשוטה'} · ${total} ימים</span></header>
    <div class="py" style="grid-template-columns:repeat(${cols},1fr)">${months}</div>
    <footer><span>@@APP_NAME@@ · לוח שנה · מודגש: יום טוב ותענית${CALPR.mine ? ' · קו תחתון: הימים שלי' : ''}</span><span>${esc(calIsrael() ? 'ארץ ישראל' : 'חוץ לארץ')}</span></footer></div>`;
  return { title: 'לוח שנת ' + h0.yearFull, w, h, html };
}
