/* =====================================================================
   ניקוי כפולים – רק בתוך התוכנה. שום קובץ במחשב לא משתנה.
   עדיפות: קבצים של ישי > אוצריא (תיקייה) > מאגר אוצריא; טקסט > PDF
   ===================================================================== */
const DUP = { running: false, stop: false, groups: [] };
function renderDups(){
  const hidden = S.dupHidden || {};
  const nh = Object.keys(hidden).length;
  $('#view').innerHTML = `<div class="libpage"><div class="lphead"><h2>ניקוי כפולים</h2></div>
   <div class="notice">הכלי מסתיר <b>מתוך התוכנה בלבד</b> ספרים שמופיעים פעמיים. <b>שום קובץ במחשב לא נמחק, לא זז ולא משתנה</b>, ואפשר להחזיר כל הסתרה בלחיצה.<br>
   כשיש שני עותקים, נשאר זה שלך ומוסתר זה של אוצריא; בין שני עותקים שלך – נשאר קובץ הטקסט/וורד, ואחריו הגדול יותר. עותקים שלך שאינם זהים לגמרי, וספרים שדומים רק בשמם, <b>לא מסומנים מראש</b> – תחליטו עליהם.</div>
   <div class="row"><button class="pbtn pri" id="dupRun">${DUP.running ? 'עצור' : 'חיפוש כפולים'}</button>${nh ? `<button class="pbtn" id="dupShowH">הספרים המוסתרים (${nh})</button><button class="pbtn" id="dupClearAll">החזרת כל המוסתרים</button>` : ''}</div>
   <div id="dupStat" class="sstat"></div><div id="dupBody"></div></div>`;
  $('#dupRun').onclick = async () => {
    if (DUP.running) { DUP.stop = true; return; }
    DUP.running = true; DUP.stop = false; $('#dupRun').textContent = 'עצור'; SLICE.t = performance.now();
    const t0 = performance.now();
    try { DUP.groups = await dupFind(m => { if ($('#dupStat')) $('#dupStat').textContent = m; }); } catch(e) { console.warn(e); toast('שגיאה בחיפוש הכפולים: ' + e.message); }
    DUP.running = false; if ($('#dupRun')) $('#dupRun').textContent = 'חיפוש כפולים';
    if ($('#dupStat')) $('#dupStat').textContent = `נמצאו ${DUP.groups.length.toLocaleString()} קבוצות של ספרים כפולים · ${((performance.now() - t0) / 1000).toFixed(1)} שנ'${DUP.stop ? ' · נעצר' : ''}`;
    dupDraw();
  };
  if ($('#dupShowH')) $('#dupShowH').onclick = () => dupDrawHidden();
  if ($('#dupClearAll')) $('#dupClearAll').onclick = async () => { if (!(await okConfirm('להחזיר לספרייה את כל הספרים שהוסתרו?', { ok: 'החזרה' }))) return; S.dupHidden = {}; save(); await dupApply(); renderDups(); };
  if (DUP.groups.length) dupDraw();
}
const dupSrc = f => f.mine ? 'שלך' : f.db ? 'מאגר אוצריא' : 'אוצריא';
function dupDraw(){
  const label = g => g.kind === 'same' ? 'קבצים זהים' : g.kind === 'text' ? `טקסט דומה (${Math.round(g.sim * 100)}%)` : 'שם דומה בלבד – לבדוק';
  $('#dupBody').innerHTML = (DUP.groups.length ? `<div class="row"><button class="pbtn pri" id="dupApply">הסתרת המסומנים מהתוכנה</button><button class="pbtn" id="dupNone">ביטול כל הסימונים</button></div>` : '') +
    DUP.groups.slice(0, 1500).map((g, gi) => `<div class="dupg"><div><b>${esc(g.keep.title)}</b> <small>· ${label(g)}</small></div>${g.items.map(f => `<label class="di">${f === g.keep ? '<span class="keep" title="העותק שיישאר">נשאר</span>' : `<input type="checkbox" data-g="${gi}" data-p="${esc(f.path)}" ${g.hide.has(f.path) ? 'checked' : ''}> להסתיר`} <span>${esc(f.title)}</span> <small>(${dupSrc(f)} · ${esc(f.ext)} · ${esc(f.path)})</small>${g.linked && g.linked.has(f.path) && f !== g.keep ? ' <small title="פירושים של אוצריא מקושרים לספר הזה שורה־שורה; אם תסתירו אותו, הקישורים יעברו לעותק שלך וייתכן שלא יתאימו">מקושר לפירושים</small>' : ''} <a href="#p=${encodeURIComponent(f.path)}" target="_self">פתיחה</a></label>`).join('')}</div>`).join('');
  $$('[data-g]').forEach(c => c.onchange = () => { const g = DUP.groups[+c.dataset.g]; c.checked ? g.hide.add(c.dataset.p) : g.hide.delete(c.dataset.p); });
  if ($('#dupNone')) $('#dupNone').onclick = () => { for (const g of DUP.groups) g.hide.clear(); dupDraw(); };
  if ($('#dupApply')) $('#dupApply').onclick = async () => {
    S.dupHidden = S.dupHidden || {}; let n = 0;
    for (const g of DUP.groups) for (const p of g.hide) { S.dupHidden[p] = g.keep.path; n++; }
    save(); await dupApply(); toast(`הוסתרו ${n.toLocaleString()} ספרים מהתוכנה (הקבצים במחשב לא השתנו)`, 6000); DUP.groups = []; renderDups();
  };
}
function dupDrawHidden(){
  const h = S.dupHidden || {};
  $('#dupBody').innerHTML = `<h3>ספרים מוסתרים</h3>` + Object.entries(h).map(([p, k]) => `<div class="dupg"><div class="di"><button class="pbtn" data-un="${esc(p)}">החזרה</button> <span>${esc(p)}</span> <small>← הוסתר לטובת ${esc(k)}</small></div></div>`).join('');
  $$('[data-un]').forEach(b => b.onclick = async () => { delete S.dupHidden[b.dataset.un]; save(); await dupApply(); dupDrawHidden(); });
}
async function dupApply(){ await scanLibrary({ keepRaw: true }); afterScanQuiet(); }


