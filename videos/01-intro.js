/* The first training video. Everything on the screen is a function of the time: render(t) draws the moment t (seconds).
   P = the parts with their start and length (scripts/video.mjs measures them from the narration), so the picture follows the voice. */
const $ = s => document.querySelector(s);
const H = (id, cls, html, par = '#win') => { const e = document.createElement('div'); e.id = id; e.className = cls; e.innerHTML = html; $(par).appendChild(e); return e; };
const cl = x => Math.max(0, Math.min(1, x)), ease = x => { x = cl(x); return x < .5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; };
const mix = (a, b, k) => a + (b - a) * k;
const ic = n => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>`;
const st = (e, o) => { for (const k in o) e.style[k] = typeof o[k] === 'number' && k !== 'opacity' && k !== 'zIndex' ? o[k] + 'px' : o[k]; };
let P, T;
const at = (id, f = 0) => { const p = P.find(x => x.id === id); return p.start + p.dur * f; };
const go = (t, t0, d = .6) => ease((t - t0) / d);                       // 0 → 1 from t0, in d seconds
const inout = (t, a, b, d = .4) => Math.min(go(t, a, d), 1 - go(t, b, d));

const TB = [['lib', 'library', 'ספרייה', 1380, 118], ['search', 'search', 'חיפוש', 1252, 112], ['base', 'book', 'ספרי יסוד', 1096, 144], ['desk', 'desks', 'שולחנות עבודה', 890, 194],
  ['tools', 'tools', 'כלים', 142, 100], ['set', 'settings', 'הגדרות', 14, 120]];
const ROWS = [['h', 'מקרא'], ['b', 'בראשית'], ['', 'שמות'], ['h', 'משנה'], ['', 'אבות'], ['h', 'תלמוד בבלי'], ['b', 'ברכות'], ['', 'שבת'], ['h', 'הלכה'], ['', 'משנה תורה'], ['', 'שלחן ערוך']];
const BOOKS = { mish: ['אבות, פרק א', 'אבות'], gen: ['בראשית, פרק א', 'בראשית'], ber: ['ברכות, דף ב', 'ברכות'], shab: ['שבת, דף כא', 'שבת'], ramb: ['הלכות חנוכה', 'משנה תורה'], sa: ['אורח חיים, תרע', 'שלחן ערוך'], home: ['דף הבית', ''] };
const els = {};
function build(){
  H('top', '', '');
  $('#top').innerHTML = `<img src="../ui/public/brand/eshkolot.webp" style="position:absolute;right:14px;top:7px;height:46px">`;
  for (const [id, i, n, x, w] of TB) st(H('tb-' + id, 'tb', ic(i) + `<span>${n}</span>`, '#top'), { left: x, width: w });
  H('tabs', '', '');
  for (const k in BOOKS) els['tab-' + k] = H('tab-' + k, 'tab', `<span class="pin" style="display:none">${ic('pin')}</span><span>${BOOKS[k][0]}</span>`, '#tabs');
  H('plus', 'abs', ic('plus'), '#tabs'); $('#plus').style.top = '20px';
  for (const k in BOOKS) if (k !== 'home') {
    const p = H('pg-' + k, 'pg', `<h2>${BOOKS[k][0]}</h2><div class="sc"></div>`), sc = p.querySelector('.sc');
    let seed = k.charCodeAt(0) * 7 + k.length;
    for (let i = 0; i < 34; i++) { seed = (seed * 137 + 41) % 997; const last = i % 4 === 3;
      const l = document.createElement('div'); l.className = 'ln' + (k === 'ber' && i === 11 ? ' g' : ''); st(l, { top: 120 + i * 38 + (i >> 2) * 16, right: '7%', width: (last ? 30 + seed % 40 : 86) + '%' }); sc.appendChild(l); }
  }
  const h = H('home', 'home', `<img src="../ui/public/brand/eshkolot.webp" style="height:130px;margin-top:36px">
    <div id="hq" class="abs" style="left:50%;margin-left:-380px;top:200px;width:760px;height:66px;border-radius:33px;background:#fff;border:2px solid var(--line);font-size:23px;color:#7c858e;text-align:right;padding:15px 34px">חיפוש ספר לפי שם או מחבר</div>
    <div id="hr" class="abs" style="left:50%;margin-left:-520px;top:306px;width:1040px;height:160px"></div><div id="hl" class="abs" style="left:50%;margin-left:-520px;top:506px;width:1040px;height:160px"></div>`);
  [['hr', 'המשך לימוד', ['בראשית', 'ברכות', 'משנה תורה', 'שלחן ערוך']], ['hl', 'לימוד יומי', ['הדף היומי', 'משנה יומית', 'רמב"ם יומי', 'תהילים']]].forEach(([id, n, a]) => {
    $('#' + id).innerHTML = `<div style="text-align:right;font-size:21px;font-weight:700;color:${id === 'hr' ? 'var(--brand)' : '#8a6331'}">${n}</div>` + a.map((x, i) => `<div class="card" style="right:${i * 264}px;top:46px;width:248px">${x}<div class="ln" style="right:20px;top:58px;width:110px;height:11px"></div></div>`).join(''); });
  H('side', '', `<div class="f">סינון ספרים לפי שם</div>` + ROWS.map(([c, n], i) => `<div class="row ${c === 'h' ? 'h' : ''}" id="row-${i}" style="top:${78 + i * 44}px;${c === 'h' ? '' : 'padding-right:38px'}">${n}</div>`).join(''));
  H('tmenu', 'menu', `<div class="m" id="mPin" style="top:10px">${ic('pin')}<span>הצמדת הלשונית</span></div><div class="m" style="top:58px"><span>צבע</span></div>` +
    ['#1a73e8', '#d93025', '#e8a400', '#1e8e3e', '#9334e6'].map((c, i) => `<div class="sw" style="background:${c};top:68px;right:${84 + i * 38}px"></div>`).join('') + `<div class="m" style="top:106px">${ic('close')}<span>סגירת הלשונית</span></div>`);
  st($('#tmenu'), { width: 300, height: 162 });
  H('dmenu', 'menu', `<div class="m" id="dA" style="top:10px">${ic('desks')}<span>לימוד קבוע</span></div><div class="m" id="dB" style="top:60px">${ic('desks')}<span>הכנת שיעור</span></div><div class="m" style="top:110px;color:var(--brand)">${ic('plus')}<span>שולחן חדש</span></div>`);
  st($('#dmenu'), { width: 300, height: 166, left: 840, top: 66 });
  H('dim', '', '<div id="hole"></div>'); ['שורה ראשית', 'רשימת הספרים', 'הספר'].forEach((x, i) => H('lab' + i, 'lab', x));
  st($('#lab0'), { left: 700, top: 92 }); st($('#lab1'), { left: 990, top: 400 }); st($('#lab2'), { left: 540, top: 460 });
  H('rip', '', ''); H('cur', '', '<svg viewBox="0 0 24 24" width="40" height="40"><path d="M5 2v17l4.6-4.2 2.9 6.6 2.9-1.3-2.9-6.4H19z" fill="#fff" stroke="#17363f" stroke-width="1.5" stroke-linejoin="round"/></svg>');
}

/* the pointer's way: [time it arrives, x, y, click?] */
let WAY;
const tabX = {};                                                          // the middle of every tab, as drawn last
function way(){
  const row = i => 62 + 78 + i * 44 + 20;
  WAY = [[at('top', .02), 800, 640], [at('lib', .1), 1440, 36, 1], [at('lib', .68), 1440, 36, 1],
    [at('open', .1), 1430, row(1), 1], [at('open', .58), 1430, row(6), 1], [at('place', .02), 700, 560], [at('place', .46), 909, 92, 1], [at('place', .74), 691, 92, 1],
    [at('menu', .28), 691, 92, 1], [at('menu', .5), 720, 146, 1], [at('menu', .66), 1127, 92, 1], [at('menu', .74), 1069, 193, 1], [at('desk', .3), 985, 36, 1],
    [at('switch', .1), 1000, 152, 1], [at('switch', .62), 985, 36, 1], [at('switch', .72), 1000, 104, 1], [at('home', .08), 558, 92, 1], [at('home', .3), 500, 800]];
}
/* the camera: [time, zoom, x, y] = what stands in the middle of the picture */
let CAM;
function cams(){ const W = [1, 800, 430];
  CAM = [[0, ...W], [at('top', .0), 1.3, 985, 330], [at('top', .72), 1.3, 616, 330], [at('lib'), ...W], [at('open'), 1.12, 800, 384],
    [at('menu'), 1.5, 1000, 287], [at('desk'), 1.35, 900, 318], [at('switch', .3), 1.12, 800, 384], [at('home'), ...W]]; }
const last = (a, t) => { let i = 0; while (i + 1 < a.length && a[i + 1][0] <= t) i++; return i; };

function render(t){
  // the desk in use and its tabs, each with the moment it came
  const c = (id, f) => at(id, f) + .12, second = t >= c('switch', .1) && t < c('switch', .72);
  const home = t >= c('home', .08);
  const pinned = t >= c('menu', .5), green = t >= c('menu', .74);
  let list = second ? [['shab', 0], ['ramb', 0], ['sa', 0]] : [['mish', 0], ['gen', c('open', .1)], ['ber', c('open', .58)]];
  if (!second && pinned) list = [list[2], list[0], list[1]];
  if (home) list.push(['home', c('home', .08)]);
  list = list.filter(x => t >= x[1]);
  let on = second ? 'shab' : home ? 'home' : t >= c('open', .58) && !(t >= c('place', .46) && t < c('place', .74)) ? 'ber' : t >= c('open', .1) ? 'gen' : 'mish';
  const side = 1 - (go(t, c('lib', .1), .5) - go(t, c('lib', .68), .5));                       // 1 = the list is open
  const R = 1600 - 360 * side; st($('#side'), { left: 1600 - 360 * side });
  // tabs
  for (const k in BOOKS) els['tab-' + k].style.display = 'none';
  let x = R - 6; const swap = pinned && !second ? go(t, c('menu', .5), .45) : 1;
  list.forEach(([k, t0], i) => { const e = els['tab-' + k], w = 214, g = t0 ? go(t, t0, .35) : 1; let L = x - w;
    if (swap < 1 && k !== 'home') L += (i === 0 ? -2 * (w + 4) : w + 4) * (1 - swap);
    st(e, { display: 'flex', left: L, width: w, opacity: g, transform: `translateY(${(1 - g) * 26}px)` });
    e.classList.toggle('on', k === on); tabX[k] = L + w / 2;
    const own = k === 'ber' && !second; e.querySelector('.pin').style.display = own && pinned ? '' : 'none';
    e.style.background = own && green ? (k === on ? 'linear-gradient(#b7dcc2,#dff0e4)' : '#b7dcc2') : ''; x -= w + 4; });
  st($('#plus'), { left: x - 34 });
  // pages
  for (const k in BOOKS) if (k !== 'home') st($('#pg-' + k), { display: k === on ? '' : 'none', left: 60, width: R - 120, opacity: 1 });
  if (on === 'gen') $('#pg-gen').style.opacity = go(t, c('open', .1), .4);
  const scr = 230 * go(t, at('place', .08), at('place', .3) - at('place', .08)); $('#pg-ber .sc').style.transform = `translateY(${-scr}px)`; $('#pg-ber h2').style.transform = `translateY(${-scr}px)`;
  document.querySelectorAll('.ln.g').forEach(l => { l.style.background = t >= at('place', .3) && t < at('menu') ? '#dba861' : ''; if (t < at('place', .3) || t >= at('menu')) l.style.background = 'var(--bar)'; });
  st($('#home'), { display: on === 'home' ? '' : 'none', right: 360 * side, opacity: go(t, c('home', .08), .4) });
  const hl = (id, a, b) => { const k = inout(t, at('home', a), at('home', b), .3); $(id).style.transform = `scale(${1 + .05 * k})`; $(id).style.filter = k ? `drop-shadow(0 8px 16px rgba(178,131,75,${.45 * k}))` : ''; };
  hl('#hq', .4, .56); hl('#hr', .56, .76); hl('#hl', .76, 1);
  // the list and the top row
  ROWS.forEach((r, i) => $('#row-' + i).classList.toggle('on', (i === 1 && on === 'gen') || (i === 6 && on === 'ber') || (i === 4 && on === 'mish') || (i === 7 && on === 'shab')));
  $('#tb-lib').classList.toggle('on', side > .5);
  const deskOpen = (t >= c('desk', .3) && t < c('switch', .1)) || (t >= c('switch', .62) && t < c('switch', .72)); $('#tb-desk').classList.toggle('on', deskOpen);
  const pop = (id, a, b) => { const k = Math.min(go(t, a, .25), 1 - go(t, b, .15)); st($(id), { display: k > 0 ? '' : 'none', opacity: k, transform: `translateY(${(1 - k) * -14}px)` }); return k; };
  const d1 = t < c('switch', .3); pop('#dmenu', d1 ? c('desk', .3) : c('switch', .62), d1 ? c('switch', .1) : c('switch', .72));
  $('#dA').classList.toggle('on', !second); $('#dB').classList.toggle('on', second);
  const m1 = t < c('menu', .58); st($('#tmenu'), { left: m1 ? 560 : 980, top: 112 }); pop('#tmenu', m1 ? c('menu', .28) : c('menu', .66), m1 ? c('menu', .5) : c('menu', .74));
  // the light on a part, and its name
  const HO = [[at('three', .3), 0, 0, 1600, 62], [at('three', .53), 1240, 62, 360, 798], [at('three', .76), 0, 62, 1240, 798]];
  let a = 0, ho = [0, 0, 1600, 62];
  if (t >= HO[0][0] - .1 && t < at('top')) { const i = last(HO, t), f = HO[Math.max(0, i - 1)], k = i ? go(t, HO[i][0], .45) : 1; ho = [1, 2, 3, 4].map(n => mix(f[n], HO[i][n], k)); a = inout(t, HO[0][0] - .1, at('top') - .35, .35);
    [0, 1, 2].forEach(n => st($('#lab' + n), { display: n === i ? '' : 'none', opacity: Math.min(a, go(t, HO[n][0] + .15, .3)) })); }
  else [0, 1, 2].forEach(n => $('#lab' + n).style.display = 'none');
  const TT = [['lib', .33], ['search', .42], ['base', .5], ['desk', .6], ['tools', .84], ['set', .92]];
  if (t >= at('top', .33) && t < at('lib')) { const i = last(TT.map(x => [at('top', x[1])]), t), b = n => { const z = TB.find(y => y[0] === TT[n][0]); return [z[3] - 2, 7, z[4] + 4, 48]; }, f = b(Math.max(0, i - 1)), g = b(i), k = i ? go(t, at('top', TT[i][1]), .35) : 1;
    ho = f.map((v, n) => mix(v, g[n], k)); a = inout(t, at('top', .33), at('lib') - .3, .3); }
  st($('#dim'), { display: a > 0 ? '' : 'none', opacity: a }); st($('#hole'), { left: ho[0], top: ho[1], width: ho[2], height: ho[3] });
  // the pointer
  let i = last(WAY, t), w = WAY[i], n = WAY[i + 1], px = w[1], py = w[2];
  if (n) { const k = go(t, n[0] - .75, .7); px = mix(px, n[1], k); py = mix(py, n[2], k); }
  const cu = Math.min(go(t, at('lib') - .4), 1 - go(t, at('home', .3), .4)), since = w[3] ? t - w[0] : 9;
  st($('#cur'), { left: px - 8, top: py - 3, opacity: cu, transform: `scale(${1 - .18 * Math.max(0, 1 - Math.abs(since - .08) / .12)})` });
  st($('#rip'), { left: w[1] - 40, top: w[2] - 40, display: since < .5 ? '' : 'none', opacity: 1 - since / .5, transform: `scale(${.25 + since * 1.6})` });
  // the camera
  const j = last(CAM, t), f = CAM[Math.max(0, j - 1)], g = CAM[j], k = j ? go(t, g[0], .9) : 1, z = mix(f[1], g[1], k), cx = mix(f[2], g[2], k), cy = mix(f[3], g[3], k);
  $('#cam').style.transform = `translate(${800 - cx * z}px,${430 - cy * z}px) scale(${z})`;
  // the words under the picture
  const p = P[last(P.map(q => [q.start]), t)], cap = p.cap; $('#cap').innerHTML = cap ? `<span>${cap}</span>` : ''; st($('#cap'), { opacity: inout(t, p.start + .1, p.start + p.dur - .25, .25) });
  $('#prog i').style.width = 100 * t / T + '%';
  st($('#title'), { display: t < at('three') ? '' : 'none', opacity: 1 - go(t, at('three') - .6, .6) }); st($('#title').firstElementChild, { transform: `scale(${mix(.88, 1, go(t, 0, 1.2))})` });
  st($('#end'), { display: t >= at('end') ? '' : 'none', opacity: go(t, at('end'), .6) });
}
window.start = async parts => { P = parts; const l = P[P.length - 1]; T = l.start + l.dur; build(); way(); cams(); await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode())); render(0); await document.fonts.ready; return T; };
