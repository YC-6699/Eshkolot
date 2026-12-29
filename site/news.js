// /news – "מה חדש": the program's versions, newest first, from /api/whatsnew
// (whatsnew/whatsnew.json in the program's repository). Plain browser code.
//   [{version, date: "YYYY-MM-DD", title?, sections: [{title, items: [text | {text, img}]}]}]
// An item's text may hold **bold**, `code` and [a link](https://…); nothing else
// of it is HTML.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const list = $('#nwList');
  const toc = $('#nwToc');

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function inline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  }

  // a section's kind, by its title: its colour and icon
  const KINDS = [
    ['new', /חדש|פונקצי|נוסף|נוספו|כלי/],
    ['fix', /תיקו|תוקן|באג/],
    ['better', /שיפור|שופר|מהיר|ביצוע|זיכרון/],
    ['lib', /ספרי|מאגר/],
  ];
  const ICONS = {
    new: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
    fix: '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-3-1-1-3z"/>',
    better: '<path d="M4 17l6-6 4 4 6-7"/><path d="M15 8h5v5"/>',
    lib: '<path d="M5 4v16M9 4v16M13 5l4 15M19 4v16"/>',
    other: '<circle cx="12" cy="12" r="3"/>',
  };
  const kindOf = (title) => (KINDS.find(([, re]) => re.test(title || '')) || ['other'])[0];

  function day(iso) {
    const d = new Date(String(iso) + 'T12:00:00Z');
    if (isNaN(d)) return { civil: '', heb: '' };
    let heb = '';
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('he-IL-u-ca-hebrew-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
        .formatToParts(d).map((x) => [x.type, x.value]));
      heb = gem(+p.day) + ' ב' + p.month.replace(/׳/g, "'") + ' ' + gem(+p.year % 1000);
    } catch {}
    return { civil: d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), heb };
  }
  // a number in Hebrew letters, with " before the last letter (' after one)
  function gem(n) {
    const L = [[400, 'ת'], [300, 'ש'], [200, 'ר'], [100, 'ק'], [90, 'צ'], [80, 'פ'], [70, 'ע'], [60, 'ס'], [50, 'נ'], [40, 'מ'], [30, 'ל'], [20, 'כ'], [10, 'י'], [9, 'ט'], [8, 'ח'], [7, 'ז'], [6, 'ו'], [5, 'ה'], [4, 'ד'], [3, 'ג'], [2, 'ב'], [1, 'א']];
    let s = '';
    for (const [v, c] of L) while (n >= v) { if (n === 15 || n === 16) { s += 'ט' + (n === 15 ? 'ו' : 'ז'); n = 0; break; } s += c; n -= v; }
    return s.length > 1 ? s.slice(0, -1) + '"' + s.slice(-1) : s + "'";
  }
  const count = (n) => (n === 1 ? 'חידוש אחד' : n + ' חידושים');
  const idOf = (v) => 'v' + String(v).replace(/[^0-9a-z.\-]/gi, '');

  function item(it) {
    if (typeof it === 'string') return `<li>${inline(it)}</li>`;
    if (!it || typeof it.text !== 'string') return '';
    let img = '';
    const m = typeof it.img === 'string' && it.img.match(/^(?:whatsnew\/)?img\/([a-z0-9][a-z0-9._-]*\.(?:webp|png|jpe?g|gif))$/i);
    if (m) img = `<img class="nw-img" loading="lazy" src="/api/whatsnew?img=${encodeURIComponent(m[1])}" alt="">`;
    return `<li>${inline(it.text)}${img}</li>`;
  }

  function version(v, i) {
    const secs = (Array.isArray(v.sections) ? v.sections : []).filter((s) => s && Array.isArray(s.items) && s.items.length);
    const n = secs.reduce((a, s) => a + s.items.length, 0);
    const d = day(v.date);
    const id = idOf(v.version);
    return `<article class="nw-ver rv" id="${esc(id)}">
      <header class="nw-vh">
        <div class="nw-vt">
          <h2><span>גרסה</span> <bdi>${esc(v.version)}</bdi></h2>
          ${i === 0 ? '<span class="nw-tag">הגרסה האחרונה</span>' : ''}
          <a class="nw-anchor" href="#${esc(id)}" title="קישור לגרסה זו" aria-label="קישור לגרסה זו">#</a>
        </div>
        <p class="nw-date">${esc(d.civil)}${d.heb ? ` <span>· ${esc(d.heb)}</span>` : ''}<span class="nw-n">${count(n)}</span></p>
        ${v.title ? `<p class="nw-vtitle">${inline(v.title)}</p>` : ''}
      </header>
      ${secs.map((s) => {
        const k = kindOf(s.title);
        return `<section class="nw-sec k-${k}">
          <h3><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>${inline(s.title || '')}</h3>
          <ul>${s.items.map(item).join('')}</ul>
        </section>`;
      }).join('')}
    </article>`;
  }

  // The page tells version by version from 0.6 on (the owner's wish, Dec 2026);
  // what the program could do before it is one summary at the end, written here.
  // The numbers before 0.5.13 were 5.X.Y, which stands for 0.5.X.
  const SINCE = 6;
  const step = (v) => { const [a, b] = String(v).split('.').map(Number); return a === 0 ? b : a; };
  const BEFORE = [
    ['לימוד בספרים', 'book', [
      '**המפרשים מסביב לטקסט:** כל מפרש, תרגום והערה בחלונית משלו, שגוררים לכל מקום ומשנים את גודלה.',
      '**מפרש אחד:** בין הפסוקים, לצד הטקסט או מתחתיו.',
      '**השוואת נוסחים:** הפרק מול כל טקסט אחר בספרייה, בשני טורים או בטקסט אחד.',
      '**"מצוטט ב…" ו"מי מביא":** היכן מובא הפסוק או הדף בשאר הספרים.',
      '**אודות הספר:** המחבר, המהדורה, מקור הטקסט והרישיון.',
    ]],
    ['חיפוש', 'find', [
      '**חיפוש אחד** לספרים ולקבצים שלכם, עם תוצאות תוך כדי הקלדה.',
      '**מדויק או עם תוספות:** אותיות שימוש, סיומות, וכתיב מלא וחסר.',
      '**חיפוש מתקדם** בתחביר של בר־אילן, משפחות מילים וחיפושים שמורים.',
      '**חיפוש מקבילות:** מדביקים קטע ומוצאים היכן הוא מופיע.',
      '**"איפה לחפש":** מכל הספרייה ועד ספר בודד, ו־Ctrl+F בכל לשונית.',
    ]],
    ['ספרי PDF', 'pdf', [
      '**פתיחה כמעט מיידית** וגלילה חלקה, גם בספרים גדולים.',
      '**עמוד אחד או שניים,** תמונות עמודים, תוכן עניינים וחיפוש בתוך הקובץ.',
      '**צילום אזור,** צבעי עמוד, סיבוב ומסך מלא.',
    ]],
    ['כלים', 'tool', [
      '**ירוץ קורא:** שיעור גמרא על מסך גדול.',
      '**הכי גרסינן:** נוסחאות הבבלי והרמב"ם בכל עדי הנוסח.',
      '**לוח שנה:** חגים, פרשה, לימוד יומי וזמני היום, והתאריך העברי ליד השעון.',
      '**חשבון ושיעורים:** המרת תאריכים, גימטריה, ומידות ושיעורים.',
      '**מודל בית המקדש** בתלת־ממד.',
    ]],
    ['סביבת העבודה', 'desk', [
      '**לשוניות ושולחנות עבודה,** שכל אחד מהם שומר את הספרים שפתחתם בו.',
      '**דף הבית** עם התאריך, הלימוד היומי והספרים האחרונים, ולוח **ספרי יסוד** לפתיחת כל דף בלחיצה.',
      '**העתקה עם ציון המקור,** הדגשות בצבעים וסימניות, בלחיצה ימנית.',
      '**קיצורי מקשים לבחירתכם,** ערכות צבעים וגופנים.',
      '**עדכון אוטומטי,** ו"כתבו לנו" לכל שאלה והצעה.',
    ]],
  ];
  const BEFORE_ICONS = {
    book: '<path d="M12 6.5C10 5 7 4.6 4 5v13c3-.4 6 0 8 1.5 2-1.5 5-1.9 8-1.5V5c-3-.4-6 0-8 1.5zM12 6.5v13"/>',
    find: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5 20 20"/>',
    pdf: '<path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5"/>',
    tool: '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>',
    desk: '<path d="M3 5h18v12H3zM3 9h18M9 21h6M12 17v4"/>',
  };
  function before() {
    return `<article class="nw-ver nw-before rv" id="before">
      <header class="nw-vh">
        <p class="nw-bk">לפני גרסה 0.6</p>
        <h2>מה כבר היה באשכולות</h2>
        <p class="nw-vtitle">הגרסאות הראשונות בנו את היסודות. אלה עיקרי היכולות שכבר היו בתוכנה כשיצאה גרסה 0.6, ומאז הן ממשיכות להשתפר.</p>
      </header>
      <div class="nw-bg">${BEFORE.map(([t, ic, items]) => `<section class="nw-sec">
        <h3><svg viewBox="0 0 24 24" aria-hidden="true">${BEFORE_ICONS[ic]}</svg>${inline(t)}</h3>
        <ul>${items.map(item).join('')}</ul>
      </section>`).join('')}</div>
    </article>`;
  }

  function draw(all) {
    const vs = (Array.isArray(all) ? all : []).filter((v) => v && v.version && step(v.version) >= SINCE);
    if (!vs.length) {
      list.innerHTML = '<p class="nw-state">כאן יופיע כל מה שחדש בתוכנה, מהגרסה הקרובה ואילך.</p>';
      $('.nw-toc').hidden = true;
      return;
    }
    list.innerHTML = vs.map(version).join('') + before();
    toc.innerHTML = vs.map((v) => `<li><a href="#${esc(idOf(v.version))}"><bdi>${esc(v.version)}</bdi><span>${esc(day(v.date).civil.replace(/^יום \S+, /, ''))}</span></a></li>`).join('')
      + '<li><a href="#before">לפני 0.6</a></li>';
    reveal();
    spy();
    if (location.hash) {
      // a link to a version from before 0.6 leads to the summary
      const el = document.getElementById(decodeURIComponent(location.hash.slice(1))) || (/^#v(5\.|0\.5\.)/.test(location.hash) ? $('#before') : null);
      if (el) { el.classList.add('in', 'nw-hit'); el.scrollIntoView({ block: 'start' }); }
    }
  }

  // ---- gentle motion: cards rise in as they come into view ----
  function reveal() {
    const els = [...list.querySelectorAll('.rv')];
    if (still || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((e) => io.observe(e));
  }

  // ---- the list of versions marks the one being read ----
  function spy() {
    const links = new Map([...toc.querySelectorAll('a')].map((a) => [a.getAttribute('href').slice(1), a]));
    let cur = null;
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => { if (e.isIntersecting) cur = e.target.id; });
      links.forEach((a, id) => a.classList.toggle('act', id === cur));
    }, { rootMargin: '-20% 0px -70% 0px' });
    list.querySelectorAll('.nw-ver').forEach((v) => io.observe(v));
  }

  // the "#" beside a version copies its link
  list.addEventListener('click', (e) => {
    const a = e.target.closest('.nw-anchor');
    if (!a) return;
    const url = location.origin + location.pathname + a.getAttribute('href');
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => {
      a.classList.add('done');
      a.dataset.tip = 'הקישור הועתק';
      setTimeout(() => a.classList.remove('done'), 1600);
    }).catch(() => {});
  });

  fetch('/api/whatsnew').then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(draw).catch(() => {
    list.innerHTML = '<p class="nw-state">לא ניתן לטעון את רשימת החידושים כרגע. נסו לרענן בעוד רגע.</p>';
    $('.nw-toc').hidden = true;
  });

  // ---- the header: a few slow specks of gold light ----
  const cv = $('#nwDust');
  if (cv && !still) {
    const g = cv.getContext('2d');
    let w = 0, h = 0, dots = [], vis = true;
    const size = () => {
      const r = devicePixelRatio || 1;
      w = cv.clientWidth; h = cv.clientHeight;
      cv.width = w * r; cv.height = h * r; g.setTransform(r, 0, 0, r, 0, 0);
      dots = Array.from({ length: Math.round(w * h / 9000) }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.6 + .4, s: Math.random() * .25 + .05, a: Math.random() * Math.PI * 2 }));
    };
    size();
    addEventListener('resize', size);
    new IntersectionObserver(([e]) => { vis = e.isIntersecting; if (vis) requestAnimationFrame(tick); }).observe(cv);
    function tick(t) {
      if (!vis) return;
      g.clearRect(0, 0, w, h);
      for (const d of dots) {
        d.y -= d.s; if (d.y < -4) { d.y = h + 4; d.x = Math.random() * w; }
        const al = .25 + .35 * Math.sin(t / 1400 + d.a);
        g.fillStyle = `rgba(216,169,100,${al.toFixed(3)})`;
        g.beginPath(); g.arc(d.x + Math.sin(t / 3000 + d.a) * 6, d.y, d.r, 0, 7); g.fill();
      }
      requestAnimationFrame(tick);
    }
  }
})();
