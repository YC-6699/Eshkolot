// The site's motion and the download button. Plain browser code, no libraries.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (x) => Math.max(0, Math.min(1, x));

  // ---- download: open, or the "being set up" notice ----
  const soon = $('#soon');
  let open = false;
  const showSoon = () => { soon.hidden = false; $('#soonX').focus(); };
  const hideSoon = () => { soon.hidden = true; };
  $('#soonX').addEventListener('click', hideSoon);
  soon.addEventListener('click', (e) => { if (e.target === soon) hideSoon(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hideSoon(); });
  $$('a.dl').forEach((a) => a.addEventListener('click', (e) => {
    if (open) return;
    e.preventDefault();
    // still counted, apart, as interest ("closed"); never waited for
    try { fetch('/download?src=' + (a.classList.contains('dl-fixed') ? 'top' : a.closest('.hero') ? 'hero' : 'end'), { redirect: 'manual', keepalive: true }); } catch {}
    showSoon();
  }));
  if (/[?&]soon=1/.test(location.search)) { showSoon(); history.replaceState(null, '', location.pathname + location.hash); }
  fetch('/api/version', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j || !j.open || !j.version) return;
    open = true;
    $('#ver').textContent = 'גרסה ' + j.version + ' · ' + new Date(j.date).toLocaleDateString('he-IL') + ' · Windows 10 ו-11 · חינם';
    // how many times it was downloaded: under the button, and among the numbers
    if (j.downloads > 0) {
      $('#dlcN').textContent = j.downloads.toLocaleString('en-US');
      $('#dlc').hidden = false;
      const b = $('#dlNum .count');
      b.dataset.to = String(j.downloads);
      $('#dlNum').hidden = false;
      if (b.dataset.done) roll(b);
    }
  }).catch(() => {});

  // ---- scroll-driven scenes ----
  const hero = $('.hero'), learn = $('.learn'), tilt = $('#tilt'), heroTwo = $('.hero-two');
  const caps = $$('.cap'), shots = $$('.learn-shot img'), dots = $$('.steps-dots i'), frame = $('.learn-shot');
  const rail = $$('.rail a[href^="#"]'), lights = $$('.learn, .mine, .shelf, .library, .faq'), bar = $('.prog i');
  const prog = (el) => { const r = el.getBoundingClientRect(); return clamp(-r.top / Math.max(1, r.height - innerHeight)); };
  let step = -1;
  function frameTick() {
    bar.style.setProperty('--pg', clamp(scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)).toFixed(4));
    // hero: the logo in the dark, then the light comes up and the words come in
    const p = prog(hero);
    hero.style.setProperty('--p', p.toFixed(3));
    // dark logo (to .1), the light opens (to .3), the logo and its words stand
    // on the light (to .6: a whole screen of scrolling), then they go and the words come
    const light = clamp((p - .1) / .2);
    hero.style.setProperty('--light', light.toFixed(3));
    hero.style.setProperty('--out', clamp((p - .6) / .12).toFixed(3));
    hero.style.setProperty('--two', clamp((p - .7) / .14).toFixed(3));
    hero.classList.toggle('lit', light > .45);
    heroTwo.classList.toggle('live', p > .76);
    // the story: the frame is drawn, then the screens follow the step
    const q = prog(learn);
    frame.style.setProperty('--draw', clamp(q * 14).toFixed(3));
    const s = q < .04 ? -1 : Math.min(3, Math.floor((q - .04) / .24));
    if (s !== step) {
      step = s;
      caps.forEach((c, i) => c.classList.toggle('on', i === Math.max(0, s)));
      shots.forEach((c, i) => c.classList.toggle('on', i === s));
      dots.forEach((c, i) => c.classList.toggle('on', i === Math.max(0, s)));
    }
    // the window lies back and rises into place
    const r = tilt.getBoundingClientRect();
    tilt.style.setProperty('--tilt', clamp((r.top - innerHeight * .12) / (innerHeight * .75)).toFixed(3));
    // the rail: which section, and on light or dark
    let cur = rail[0];
    for (const a of rail) { const sec = $(a.getAttribute('href')); if (sec && sec.getBoundingClientRect().top < innerHeight * .45) cur = a; }
    rail.forEach((a) => a.classList.toggle('act', a === cur));
    const mid = innerHeight / 2;
    document.body.classList.toggle('on-light', p > .22 && hero.getBoundingClientRect().bottom > mid || lights.some((l) => { const b = l.getBoundingClientRect(); return b.top < mid && b.bottom > mid; }));
  }
  let ticking = false;
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; frameTick(); }); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  frameTick();
  if (still || matchMedia('(max-width:900px)').matches) shots.forEach((c) => c.classList.add('on'));

  // ---- light / dark window ----
  $$('.toggle button').forEach((b) => b.addEventListener('click', () => {
    $$('.toggle button').forEach((x) => x.classList.toggle('on', x === b));
    tilt.classList.toggle('darkmode', b.dataset.t === 'dark');
  }));

  // ---- reveal on scroll, one after another ----
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    const el = e.target, sibs = [...el.parentElement.children].filter((x) => x.classList.contains('rv'));
    el.style.transitionDelay = still ? '0s' : Math.min(sibs.indexOf(el), 6) * 0.08 + 's';
    el.classList.add('in'); io.unobserve(el);
    $$('.count', el).forEach(roll);
  }), { threshold: 0.12 });
  $$('.rv').forEach((el) => io.observe(el));
  // a number rolls into place, each digit on a wheel of its own (the last ones turn longest)
  function roll(el) {
    const text = (+el.dataset.to).toLocaleString('en-US');
    el.dataset.done = '1';
    if (still) { el.textContent = text + (el.dataset.suf || ''); return; }
    const odo = document.createElement('span'); odo.className = 'odo';
    const wheels = [];
    [...text].forEach((ch, i) => {
      const d = document.createElement('span'); d.className = 'd';
      if (!/\d/.test(ch)) { d.textContent = ch; odo.append(d); return; }
      const strip = document.createElement('span'), turns = 1 + Math.min(2, i), n = turns * 10 + +ch;
      for (let k = 0; k <= n; k++) { const c = document.createElement('i'); c.textContent = String(k % 10); strip.append(c); }
      strip.style.setProperty('--dur', (1.3 + i * 0.28).toFixed(2) + 's');
      d.append(strip); odo.append(d); wheels.push([strip, n]);
    });
    el.textContent = ''; el.append(odo);
    if (el.dataset.suf) el.append(el.dataset.suf);
    requestAnimationFrame(() => requestAnimationFrame(() => wheels.forEach(([w, n]) => { w.style.transform = `translateY(${-n * 1.1}em)`; })));
  }

  // ---- gold dust around the logo (only while the hero is on the screen) ----
  const cv = $('#dust'), cx = cv.getContext('2d');
  let W = 0, H = 0, motes = [], seen = true;
  const size = () => { const d = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; cx.setTransform(d, 0, 0, d, 0, 0); };
  size(); addEventListener('resize', size);
  for (let i = 0; i < 90; i++) motes.push({ x: Math.random(), y: Math.random(), r: .4 + Math.random() * 1.6, v: .00015 + Math.random() * .0005, ph: Math.random() * 6.28 });
  new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) requestAnimationFrame(draw); }).observe(cv);
  function draw(t) {
    if (!seen) return;
    cx.clearRect(0, 0, W, H);
    const fade = 1 - clamp((parseFloat(hero.style.getPropertyValue('--light')) || 0) * 1.4);
    for (const m of motes) {
      if (!still) { m.y -= m.v; if (m.y < -.02) { m.y = 1.02; m.x = Math.random(); } }
      const tw = .5 + .5 * Math.sin(t / 900 + m.ph);
      cx.globalAlpha = (.25 + .6 * tw) * fade;
      cx.fillStyle = '#e8c27e';
      cx.beginPath(); cx.arc(m.x * W + Math.sin(t / 3000 + m.ph) * 12, m.y * H, m.r, 0, 6.29); cx.fill();
    }
    if (!still) requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);

  // ---- the taskbar date: today's Hebrew date, live ----
  try {
    const now = new Date();
    $('#hdate').textContent = new Intl.DateTimeFormat('he-u-ca-hebrew', { day: 'numeric', month: 'long' }).format(now).replace(/^(\d+)/, (m) => heb(+m));
    $('#clk').textContent = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  } catch {}
  function heb(n) {
    const ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'], tens = ['', 'י', 'כ', 'ל'];
    const r = n === 15 ? 'טו' : n === 16 ? 'טז' : tens[Math.floor(n / 10)] + ones[n % 10];
    return r.length > 1 ? r.slice(0, -1) + '"' + r.slice(-1) : r + '\'';
  }
})();

// ================= motion, round two (Dec 2026) =================
// Ideas from award-winning scroll sites, in the site's own quiet tone:
// words that rise out of their lines, a gold thread drawn down the page as it is
// read, the tools passing sideways, names of books drifting by faster with the
// scroll, a light that follows the mouse, screens that lean toward it.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const main = $('main');

  // ---- headlines: every word in a line of its own, rising in turn ----
  $$('.big, .huge').forEach((h) => {
    let i = 0;
    const wrap = (node) => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.append(' '); return; }
            const w = document.createElement('span'), inner = document.createElement('span');
            w.className = 'w'; inner.textContent = part; inner.style.setProperty('--i', i++);
            w.append(inner); frag.append(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && n.tagName !== 'BR') wrap(n);
      }
    };
    wrap(h);
    h.classList.add('split');
    if (!h.classList.contains('rv')) h.classList.add('in');
  });

  // ---- the gold thread down the page's left edge (wide screens) ----
  const svg = $('#thread'), base = $('.th-base', svg), line = $('.th-line', svg), knots = $('.th-nodes', svg);
  const stops = ['#learn', '.nums', '#search', '#ai', '#mine', '#window', '#features', '#tools', '.shelf', '#library', '#faq', '.end'].map((s) => $(s)).filter(Boolean);
  let th = null;
  function threadLayout() {
    const on = !still && innerWidth >= 1300;
    document.body.classList.toggle('threaded', on);
    if (!on) { th = null; return; }
    const top0 = main.getBoundingClientRect().top + scrollY;
    const ys = stops.map((s) => s.getBoundingClientRect().top + scrollY - top0);
    const y0 = ys[0] + 60, y1 = ys[ys.length - 1] + 260;
    const xAt = (y) => 38 + 18 * Math.sin((y - y0) / 1100 * Math.PI * 2);
    let d = '';
    for (let y = y0; y <= y1; y += 24) d += (d ? ' L' : 'M') + xAt(y).toFixed(1) + ' ' + y.toFixed(0);
    base.setAttribute('d', d); line.setAttribute('d', d);
    const len = line.getTotalLength();
    line.style.strokeDasharray = len + ' ' + len;
    knots.innerHTML = ys.slice(1).map((y) => `<circle cx="${xAt(y + 40).toFixed(1)}" cy="${(y + 40).toFixed(0)}" r="3.5"/>`).join('');
    th = { y0, y1, len, top0, ys: ys.slice(1).map((y) => y + 40), cs: $$('circle', knots) };
  }
  function threadTick() {
    if (!th) return;
    const at = scrollY + innerHeight * 0.62 - th.top0;
    const f = clamp((at - th.y0) / (th.y1 - th.y0));
    line.style.strokeDashoffset = (th.len * (1 - f)).toFixed(1);
    th.cs.forEach((c, i) => c.classList.toggle('lit', at >= th.ys[i]));
  }

  // ---- the tools pass sideways while the page is scrolled (wide screens) ----
  const hs = $('#hs'), track = hs && $('.hs-track', hs), panels = hs ? $$('.panel', hs) : [];
  let hsOn = false;
  function hsLayout() {
    hsOn = !!hs && !still && innerWidth >= 1000;
    hs?.classList.toggle('hs-on', hsOn);
    if (hs) hs.style.setProperty('--n', String(panels.length));
    if (!hsOn && track) { track.style.transform = ''; panels.forEach((p) => p.classList.add('near')); }
  }
  function hsTick() {
    if (!hsOn) return;
    const r = hs.getBoundingClientRect();
    const p = clamp(-r.top / Math.max(1, r.height - innerHeight));
    const dist = Math.max(0, track.scrollWidth - innerWidth);
    track.style.transform = `translate3d(${(p * dist).toFixed(1)}px,0,0)`;
    hs.style.setProperty('--hp', p.toFixed(3));
    for (const el of panels) {
      const b = el.getBoundingClientRect(), c = (b.left + b.right) / 2;
      el.classList.toggle('near', Math.abs(c - innerWidth / 2) < innerWidth * 0.42);
    }
  }

  // ---- names of books drifting by, faster while the page is scrolled ----
  const rows = $$('.shelf-row').map((el) => ({ el, v: +el.dataset.v || 1, x: Math.random() * 400, w: 0 }));
  let shelfSeen = false, boost = 0, lastY = scrollY, shelfRun = false;
  const measure = () => rows.forEach((r) => { r.w = r.el.firstElementChild.offsetWidth; });
  function shelfFrame() {
    if (!shelfSeen || still) { shelfRun = false; return; }
    const dy = scrollY - lastY; lastY = scrollY;
    boost = boost * 0.92 + Math.min(40, Math.abs(dy)) * 0.08;
    for (const r of rows) {
      if (!r.w) continue;
      r.x += r.v * (0.45 + boost * 0.9) * (dy < 0 ? -1 : 1);
      const pos = ((r.x % r.w) + r.w) % r.w;
      r.el.style.transform = `translate3d(${pos.toFixed(1)}px,0,0)`;
    }
    requestAnimationFrame(shelfFrame);
  }
  if (rows.length && !still) {
    measure();
    new IntersectionObserver(([e]) => {
      shelfSeen = e.isIntersecting;
      if (shelfSeen && !shelfRun) { shelfRun = true; lastY = scrollY; requestAnimationFrame(shelfFrame); }
    }).observe($('.shelf'));
  }

  // ---- the mouse: a light over the dark sections, screens and buttons lean to it ----
  if (fine && !still) {
    $$('.features, .tools').forEach((sec) => sec.addEventListener('pointermove', (e) => {
      const r = sec.getBoundingClientRect();
      sec.style.setProperty('--mx', (e.clientX - r.left).toFixed(0) + 'px');
      sec.style.setProperty('--my', (e.clientY - r.top).toFixed(0) + 'px');
    }));
    $$('.panel .p-shot').forEach((s) => {
      s.classList.add('tl');
      s.addEventListener('pointermove', (e) => {
        const r = s.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        s.style.setProperty('--rx', ((0.5 - y) * 5).toFixed(2) + 'deg');
        s.style.setProperty('--ry', ((x - 0.5) * 7).toFixed(2) + 'deg');
        s.style.setProperty('--gx', (x * 100).toFixed(0) + '%');
        s.style.setProperty('--gy', (y * 100).toFixed(0) + '%');
        s.style.setProperty('--go', '1');
      });
      s.addEventListener('pointerleave', () => { ['--rx', '--ry'].forEach((k) => s.style.setProperty(k, '0deg')); s.style.setProperty('--go', '0'); });
    });
    $$('.btn.gold, .dl-fixed').forEach((b) => {
      b.addEventListener('pointermove', (e) => {
        const r = b.getBoundingClientRect();
        b.style.setProperty('--bx', ((e.clientX - r.left - r.width / 2) * 0.22).toFixed(1) + 'px');
        b.style.setProperty('--by', ((e.clientY - r.top - r.height / 2) * 0.3).toFixed(1) + 'px');
      });
      b.addEventListener('pointerleave', () => { b.style.setProperty('--bx', '0px'); b.style.setProperty('--by', '0px'); });
    });
  }

  // ---- the features: a stack of cards, each held while the next rises over it ----
  const feat = $('.features'), cards = feat ? [...feat.children].filter((c) => c.matches('.panel, .duo')) : [];
  let stackOn = false;
  function stackLayout() {
    stackOn = !still && innerWidth >= 1000 && innerHeight >= 700 && cards.every((c) => c.offsetHeight < innerHeight * 0.86);
    feat?.classList.toggle('stack-on', stackOn);
    cards.forEach((c, i) => { c.style.setProperty('--si', String(i)); c.classList.toggle('last', i === cards.length - 1); if (!stackOn) c.style.transform = c.style.filter = ''; });
  }
  function stackTick() {
    if (!stackOn) return;
    cards.forEach((c, i) => {
      const next = cards[i + 1];
      if (!next) return;
      const a = c.getBoundingClientRect(), b = next.getBoundingClientRect();
      const cover = clamp(1 - (b.top - a.top) / a.height);
      c.style.transform = cover > 0 ? `scale(${(1 - cover * 0.07).toFixed(4)})` : '';
      c.style.filter = cover > 0 ? `brightness(${(1 - cover * 0.45).toFixed(3)})` : '';
    });
  }

  // ---- the wheel: a heavier, smoother scroll, so each scene is seen ----
  // (a notch moves about half as far, and the page glides there; the keys, the
  // scroll bar and a touch screen keep their own way)
  if (!still && fine) {
    let target = scrollY, cur = scrollY, run = false, last = 0;
    const maxY = () => document.documentElement.scrollHeight - innerHeight;
    // a screen of the program in the middle of the window holds the wheel more:
    // the page slows down as it comes and lets it be seen (the pinned scenes
    // already hold by themselves)
    const held = $$('#tilt, #sd, .search-shots > .panel, .ai-shots > .panel, .search-shots > .duo > .panel, .features > .panel, .features > .duo > .panel, .lib-shot');
    const hold = () => {
      let m = 0;
      for (const el of held) {
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) continue;
        const c = clamp(1 - Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) / (innerHeight * 0.5));
        m = Math.max(m, c * c * (3 - 2 * c));
      }
      return m;
    };
    addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (!run) target = cur = scrollY;
      const d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? innerHeight : 1);
      target = Math.max(0, Math.min(maxY(), target + d * 0.5 * (1 - 0.6 * hold())));
      if (!run) { run = true; last = performance.now(); requestAnimationFrame(glide); }
    }, { passive: false });
    function glide(t) {
      const k = 1 - Math.pow(1 - 0.07, Math.min(4, (t - last) / 16.7));
      last = t;
      cur += (target - cur) * k;
      if (Math.abs(target - cur) < 0.4) { cur = target; run = false; }
      scrollTo({ top: cur, behavior: 'instant' });
      if (run) requestAnimationFrame(glide);
    }
    // the scroll bar, the keys or a link moved the page: start from there
    addEventListener('scroll', () => { if (!run) target = cur = scrollY; }, { passive: true });
  }

  // ---- האשכול שלי: a deck of screens; the scroll deals the top one away and the next is seen ----
  const mine = $('.mine'), figs = $$('#deck figure'), mcaps = $$('.mcaps .cap'), mdots = $$('.mdots i');
  let deckOn = false, deckStep = -1;
  function deckLayout() {
    deckOn = !!mine && !still && innerWidth > 900;
    figs.forEach((f, k) => { f.style.zIndex = String(figs.length - k); if (!deckOn) f.style.transform = f.style.opacity = ''; });
    if (!deckOn) { mcaps.forEach((c) => c.classList.add('on')); deckStep = -1; }
  }
  function deckTick() {
    if (!deckOn) return;
    const r = mine.getBoundingClientRect();
    if (r.bottom < -200 || r.top > innerHeight + 200) return;
    const p = clamp(-r.top / Math.max(1, r.height - innerHeight)), n = figs.length;
    // every screen stands for most of its part of the way, and leaves in the last third of it
    const f = p * (n - 1) * 1.02, st = Math.min(n - 1, Math.floor(f)), fly = st < n - 1 ? clamp((f - st - 0.62) / 0.38) : 0;
    const e = fly * fly * (3 - 2 * fly), at = st + e;
    figs.forEach((fig, k) => {
      const d = at - k;
      if (d <= 0) {
        const depth = -d;
        fig.style.transform = `translate3d(${(depth * 1.6).toFixed(2)}%,${(depth * -18).toFixed(1)}px,0) rotate(${(depth * (k % 2 ? 1.1 : -1.1)).toFixed(2)}deg) scale(${(1 - depth * 0.045).toFixed(4)})`;
        fig.style.opacity = depth > 2.6 ? '0' : '1';
      } else {
        const g = Math.min(1, d);
        fig.style.transform = `translate3d(${(-g * 118).toFixed(2)}%,${(-g * 30).toFixed(1)}px,0) rotate(${(-g * 13).toFixed(2)}deg)`;
        fig.style.opacity = (1 - clamp((g - 0.55) / 0.45)).toFixed(3);
      }
    });
    const now = Math.min(n - 1, st + (fly > 0.5 ? 1 : 0));
    if (now !== deckStep) {
      deckStep = now;
      mcaps.forEach((c, i) => c.classList.toggle('on', i === now));
      mdots.forEach((c, i) => c.classList.toggle('on', i === now));
    }
  }

  // ---- the search demo: the words are typed, the results come, the three ways take turns ----
  const sd = $('#sd'), sdQ = $('#sdQ'), hows = $$('#sdHow b'), pill = $('.sd-pill'), sdN = $('#sdN'), sdB = $('#sdB');
  const sdStat = $('#sdStat'), sdAlso = $('#sdAlso'), sdRes = $('#sdRes');
  let howNow = 1, sdSeen = false, sdBusy = false, shown = [0, 0];
  function pillPut() {
    const b = hows[howNow]; if (!b || !pill) return;
    pill.style.right = (b.parentElement.clientWidth - b.offsetLeft - b.offsetWidth) + 'px';
    pill.style.width = b.offsetWidth + 'px';
    hows.forEach((x, i) => x.classList.toggle('on', i === howNow));
  }
  function sdCount(to, el, i, dur) {
    const from = shown[i], t0 = performance.now(); shown[i] = to;
    const fr = (t) => { const k = dur ? Math.min(1, (t - t0) / dur) : 1, v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))); el.textContent = v.toLocaleString('en-US'); if (k < 1) requestAnimationFrame(fr); };
    requestAnimationFrame(fr);
  }
  function sdHow(i, dur = 900) {
    howNow = i; pillPut();
    sdCount(+hows[i].dataset.n, sdN, 0, dur); sdCount(+hows[i].dataset.b, sdB, 1, dur);
    sdAlso.classList.toggle('on', i === 2);
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function sdRun() {
    if (sdBusy) return; sdBusy = true;
    const words = 'נר חנוכה';
    while (sdSeen) {
      sdQ.textContent = ''; shown = [0, 0];
      sdStat.classList.remove('on'); sdRes.classList.remove('on'); sdAlso.classList.remove('on');
      howNow = 1; pillPut();
      await wait(900);
      for (let i = 1; i <= words.length; i++) {
        sdQ.textContent = words.slice(0, i);
        await wait(170 + Math.random() * 90);
      }
      sdStat.classList.add('on'); sdHow(1, 700); sdRes.classList.add('on');
      await wait(4200); if (!sdSeen) break;
      sdHow(2); await wait(4600); if (!sdSeen) break;
      sdHow(0); await wait(3800); if (!sdSeen) break;
      sdHow(1); await wait(3600);
    }
    sdBusy = false;
  }
  if (sd) {
    $$('#sdRes li').forEach((li, i) => li.style.setProperty('--i', String(i)));
    if (still) { sdQ.textContent = 'נר חנוכה'; sdStat.classList.add('on'); sdRes.classList.add('on'); sdHow(2, 0); }
    else {
      new IntersectionObserver(([en]) => { sdSeen = en.isIntersecting; if (sdSeen) sdRun(); }, { threshold: 0.35 }).observe(sd);
      hows.forEach((b, i) => { b.style.cursor = 'pointer'; b.addEventListener('click', () => sdHow(i, 500)); });
    }
  }
  // the talk with Claude comes line after line
  $$('#cl > *').forEach((x, i) => x.style.setProperty('--i', String(i)));
  // the chips of a list come one after another
  $$('.chips').forEach((ul) => [...ul.children].forEach((li, i) => li.style.setProperty('--i', String(i))));

  // ---- one frame of work per scroll ----
  let ticking = false;
  const tick = () => { ticking = false; threadTick(); hsTick(); stackTick(); deckTick(); };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(tick); } }, { passive: true });
  const layout = () => { hsLayout(); stackLayout(); deckLayout(); threadLayout(); measure(); pillPut(); tick(); };
  addEventListener('resize', layout);
  addEventListener('load', layout);
  if ('ResizeObserver' in window) { let t = 0; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(layout, 150); }).observe(main); }
  layout();
})();
