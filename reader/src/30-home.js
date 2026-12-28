/* =====================================================================
   דף הבית: עיון לפי סדר הדורות
   ===================================================================== */
const HOME_SECTIONS = [
  { id: 'mikra', name: 'מקרא', icon: '', desc: 'תורה, נביאים וכתובים' },
  { id: 'targum', name: 'תרגומים', icon: '', desc: 'אונקלוס, יונתן ותפסירים' },
  { id: 'bayit2', name: 'ספרות בית שני', icon: '', desc: 'חיצוניים, קומראן, פילון ויוספוס' },
  { id: 'mishna', name: 'משנה ותוספתא', icon: '', desc: 'התנאים' },
  { id: 'midrashH', name: 'מדרשי הלכה', icon: '', desc: 'מכילתא, ספרא, ספרי' },
  { id: 'talmud', name: 'תלמודים', icon: '', desc: 'בבלי וירושלמי' },
  { id: 'midrash', name: 'מדרשי אגדה', icon: '', desc: 'רבות, תנחומא וילקוטים' },
  { id: 'geonim', name: 'גאונים', icon: '', desc: 'ספרות הגאונים ובית מדרשם' },
  { id: 'rishonim', name: 'ראשונים', icon: '', desc: 'עד דור הגירוש' },
  { id: 'acharonim', name: 'אחרונים', icon: '', desc: 'מדור הגירוש ואילך' },
  { id: 'modern', name: 'מחברי זמננו ומחקר', icon: '', desc: 'מהדורות, מחקרים ומאמרים' },
  { topic: true, id: 'machon', name: 'מכון תורת הגאונים', icon: '', desc: 'התיקייה כפי שהיא' },
  { topic: true, id: 'parshanut', name: 'פרשנות המקרא', icon: '' },
  { topic: true, id: 'shas', name: 'מפרשי התלמוד', icon: '' },
  { topic: true, id: 'halacha', name: 'הלכה ושו"ת', icon: '' },
  { topic: true, id: 'machshava', name: 'מחשבה ומוסר', icon: '' },
  { topic: true, id: 'kabbala', name: 'קבלה וחסידות', icon: '' },
  { topic: true, id: 'tefila', name: 'תפילה ופיוט', icon: '' },
  { topic: true, id: 'milonim', name: 'מילונים ודקדוק', icon: '' },
  { topic: true, id: 'teudot', name: 'תעודות ואיגרות', icon: '' },
  { topic: true, id: 'yafa', name: 'ספרות יפה ושירה', icon: '' },
  { topic: true, id: 'klali', name: 'כללי', icon: '' },
];
const CAT2SEC = { 'מקרא': 'mikra', 'תרגומים': 'targum', 'בית שני': 'bayit2', 'משנה': 'mishna', 'תוספתא': 'mishna', 'מדרשי הלכה': 'midrashH', 'תלמוד בבלי': 'talmud', 'תלמוד ירושלמי': 'talmud', 'מדרשי אגדה': 'midrash', 'ספרות הגאונים': 'geonim', 'ספרות מחקר': 'modern', 'מכון תורת הגאונים': 'machon' };
const CAT2TOPIC = { 'מפרשי המקרא': 'parshanut', 'מפרשי התלמוד': 'shas', 'הלכה': 'halacha', 'שו"ת': 'halacha', 'מחשבה ומוסר': 'machshava', 'קבלה וחסידות': 'kabbala', 'תפילה ופיוט': 'tefila', 'מילונים ודקדוק': 'milonim', 'תעודות, איגרות והיסטוריה': 'teudot', 'ספרות יפה ושירה': 'yafa', 'ערבית־יהודית': 'geonim', 'כללי': 'klali' };
const ERA2SEC = { 'גאונים': 'geonim', 'ראשונים': 'rishonim', 'אחרונים': 'acharonim', 'מחברי זמננו': 'modern', 'מדרשים': 'midrash', 'תרגומים': 'targum' };
/** @param {Reader.Book} f */
function homeSectionOf(f){
  if (f._sec) return f._sec;
  const c = categoryOf(f);
  if (CAT2SEC[c]) return (f._sec = CAT2SEC[c]);
  const d = dateInfo(f); const era = d && d.y1 != null ? eraOf(d, f) : (f.role === 'trans' ? 'תרגומים' : null);
  if (era && ERA2SEC[era]) return (f._sec = ERA2SEC[era]);
  return (f._sec = CAT2TOPIC[c] || 'klali');
}
function renderSection(id){
  // a section that has a chooser of its own (34-clean-look.js) opens it over the home page
  if (CHZ_SEC[id]) { history.replaceState(null, '', '#'); renderHome(); openChooser(CHZ_SEC[id]); return; }
  const s = HOME_SECTIONS.find(x => x.id === id); if (!s) { renderHome(); return; }
  const list = LIB.files.filter(f => f.supported && homeSectionOf(f) === id);
  const groupOf = id === 'machon' ? (f => f.dirs.slice(1).join(' › ') || 'מכון תורת הגאונים') : categoryOf;
  const byCat = new Map(); for (const f of list) { const c = groupOf(f); if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(f); }
  const order = searchCats().cats;
  const cats = [...byCat.keys()].sort((a, b) => id === 'machon' ? a.localeCompare(b, 'he') : (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
  const draw = q => {
    const nq = norm(q || '');
    $('#secBody').innerHTML = cats.map(c => {
      const fs = byCat.get(c).filter(f => !nq || norm(f.title + ' ' + f.name + ' ' + authorOf(f) + ' ' + f.dirs.join(' ')).includes(nq)).sort((a, b) => chronoKey(a) - chronoKey(b) || a.title.localeCompare(b.title, 'he'));
      if (!fs.length) return '';
      return `<section class="lpcat"><h3>${esc(c)} <small>(${fs.length.toLocaleString()})</small></h3><div class="seclist">${fs.slice(0, 600).map(f => `<a href="#p=${encodeURIComponent(f.path)}" class="secb" title="${esc(placeTip(f))}">${f.mine ? '' : '<small class="srcb" title="מאוצריא">א</small> '}${esc(f.title)} ${f.role !== 'version' && authorOf(f) ? `<small>· ${esc(authorOf(f))}</small>` : ''} ${dateBadge(f)}</a>`).join('')}${fs.length > 600 ? `<div class="empty">ועוד ${fs.length - 600} – צמצמו בעזרת הסינון</div>` : ''}</div></section>`;
    }).join('') || '<div class="empty">אין ספרים</div>';
  };
  $('#view').innerHTML = `<div class="libpage"><div class="lphead"><h2>${s.icon} ${esc(s.name)}</h2><input id="secq" class="sbig" placeholder="סינון לפי שם, מחבר או תיקייה…" style="min-width:300px"><a href="#" id="secHome">← לדף הבית</a></div><div id="secBody"></div></div>`;
  draw('');
  $('#secq').oninput = e => draw(e.target.value);
  $('#secHome').onclick = e => { e.preventDefault(); go({}); };
}
(function(){
  const st = document.createElement('style');
  st.textContent = `.htiles{display:flex;flex-wrap:wrap;gap:10px;align-items:stretch;margin:6px 0 14px}
.htile{display:flex;flex-direction:column;gap:2px;min-width:132px;max-width:170px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:var(--ink);text-decoration:none;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.htile:hover{border-color:var(--gold);box-shadow:0 3px 10px rgba(0,0,0,.1)}
.hti{font-size:22px}.htn{font-family:var(--font);font-size:19px;font-weight:bold;color:var(--accent)}.htc{font-size:12px;color:var(--accent2)}.htd{font-size:11px;color:var(--muted)}
.harrow{align-self:center;color:var(--gold);font-size:18px}
.seclist{columns:3 260px;column-gap:24px}.secb{display:block;padding:3px 0;break-inside:avoid;color:var(--ink);text-decoration:none}.secb:hover{color:var(--accent)}
.srcb{display:inline-block;width:16px;height:16px;border-radius:50%;background:var(--line);color:var(--muted);text-align:center;line-height:16px;font-size:10px}
.dupg{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:8px 0;background:var(--paper)}
.dupg .di{display:flex;gap:8px;align-items:baseline;padding:2px 0}.dupg .di small{color:var(--muted)}
.dupg .keep{color:var(--accent2);font-weight:bold}`;
  document.head.appendChild(st);
})();

