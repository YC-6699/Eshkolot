/* =====================================================================
   Excel (xlsx) – קריאה, וסינופסיס של כתבי יד (פרויקט פרידברג)
   ===================================================================== */
const SYN = new Map(); // key -> [file meta]
const MASECHTOT = ['ברכות','פאה','דמאי','כלאים','שביעית','תרומות','מעשרות','מעשר שני','חלה','ערלה','בכורים','שבת','ערובין','פסחים','שקלים','יומא','סוכה','ביצה','ראש השנה','תענית','מגילה','מועד קטן','חגיגה','יבמות','כתובות','נדרים','נזיר','סוטה','גיטין','קידושין','בבא קמא','בבא מציעא','בבא בתרא','סנהדרין','מכות','שבועות','עדיות','עבודה זרה','אבות','הוריות','זבחים','מנחות','חולין','בכורות','ערכין','תמורה','כריתות','מעילה','תמיד','מדות','קנים','כלים','אהלות','נגעים','פרה','טהרות','מקואות','נדה','מכשירין','זבים','טבול יום','ידים','עוקצין'];
const MAS_N = MASECHTOT.map(norm);
/** @param {Reader.Book} f */
function synKeyOfFile(f){
  if (f.ext !== 'xlsx' || !/סינופסיס/.test(f.name)) return null;
  let m = f.name.match(/סינופסיס בטורים_רמב_ם,\s*ספר ([^,]+),\s*(.+?),\s*(.+)$/);
  if (m) {
    const h = norm(m[2].replace(/^הלכות\s+/, '')); const part = m[3].trim();
    let n = /^פתיחה/.test(part) ? 0 : /^חתימ/.test(part) ? 999 : ordinalWords(part.replace(/^פרק\s+/, ''));
    if (!n && n !== 0) return null;
    return 'רמבם|' + h + '|' + n;
  }
  m = f.name.match(/^סינופסיס\s+(.+?),\s*([א-ת"'׳״]+)$/);
  if (m) { const d = gem(m[2]); if (d > 0) return 'בבלי|' + norm(m[1]) + '|' + d; }
  return null;
}
function buildSynIndex(){
  SYN.clear();
  for (const f of LIB.files) { if (f.ext !== 'xlsx') continue; const k = synKeyOfFile(f); if (!k) continue; f.synKey = k; if (!SYN.has(k)) SYN.set(k, []); SYN.get(k).push(f); }
}
/** @param {Reader.Book} f */
function synInfoFor(f, b, u){
  if (!SYN.size || !f || !b || !u || u.val == null) return null;
  if (f.coll === 'בבלי' && b.kind0 === 'daf') {
    const tr = norm(f.name.replace(/^בבלי\s+/, '')); const v = +String(u.val).split('.').pop();
    const files = SYN.get('בבלי|' + tr + '|' + Math.floor(v / 2)); if (!files) return null;
    return { kind: 'bavli', files, amud: v % 2 ? 'ב' : 'א' };
  }
  const hm = f.title.match(/הלכות\s+([^,]+?)\s*(?:,|$)/) || f.name.match(/הלכות\s+([^,]+?)\s*(?:,|$)/);
  if (hm && /משנה תורה|רמב"?ם|רמב״ם|רמבם/.test(f.path + f.title)) {
    const h = norm(hm[1]); const n = +String(u.val).split('.').pop();
    let files = SYN.get('רמבם|' + h + '|' + n);
    if (!files) { const ht = new Set(h.split(' ')); for (const [k, v] of SYN) { const [kind, kh, kn] = k.split('|'); if (kind !== 'רמבם' || +kn !== n) continue; const kt = kh.split(' '); if (kt.filter(t => ht.has(t)).length >= Math.max(1, Math.min(kt.length, ht.size) - 1)) { files = v; break; } } }
    if (!files) return null;
    return { kind: 'rambam', files };
  }
  return null;
}
const SYNCACHE = new Map();
async function loadSynopsis(fmeta){
  if (SYNCACHE.has(fmeta.path)) return SYNCACHE.get(fmeta.path);
  const sheets = await readXlsxOf(fmeta);
  let res;
  const words = sheets.find(s => /מילים/.test(s.name));
  const any = words || sheets[0];
  const hdr = any.rows.findIndex((r, i) => i < 6 && r.filter(Boolean).length > 2 && !r[0]);
  const wit = (any.rows[hdr] || []).slice(1).map(x => (x || '').trim());
  if (words) {
    const segs = []; let cur = null;
    for (const r of words.rows.slice(hdr + 1)) {
      const lab = (r[0] || '').trim(); if (!lab && !r.slice(1).some(Boolean)) continue;
      if (!cur || cur.label !== lab) { cur = { label: lab, cols: [] }; segs.push(cur); }
      cur.cols.push(wit.map((_, j) => (r[j + 1] || '').replace(/‏/g, '').trim()));
    }
    res = { wit, segs, word: true };
  } else {
    const segs = [];
    for (const r of any.rows.slice(hdr + 1)) { const lab = (r[0] || '').trim(); const texts = wit.map((_, j) => (r[j + 1] || '').replace(/‏/g, '').trim()); if (!texts.some(Boolean)) continue; segs.push({ label: lab, texts }); }
    res = { wit, segs, word: false };
  }
  res.title = (any.rows[0] || [])[0] || fmeta.name;
  SYNCACHE.set(fmeta.path, res);
  return res;
}
const synN = w => stripAllMarks(String(w || '')).replace(/[^א-ת]/g, '').replace(/[ךםןףץ]/g, c => FINAL[c]);
const synLoose = w => { const s = synN(w); return s.length > 2 ? s[0] + s.slice(1).replace(/[וי]/g, '') : s; };
function synClass(w, base){
  if (!w) return '';
  if (w === base) return '';
  if (synN(w) === synN(base)) return 'sv0';
  if (!base) return 'sv2';
  if (synLoose(w) === synLoose(base) || synN(w).startsWith(synN(base).slice(0, 3)) && Math.abs(synN(w).length - synN(base).length) <= 2) return 'sv1';
  return 'sv2';
}
function synTableHtml(wit, cols, extra, label){
  const hide = new Set(S.synHide || []);
  const vis = wit.map((w, j) => j).filter(j => !hide.has(wit[j]) && (!S.synSkipEmpty || cols.some(c => c[j])));
  const base = j0 => cols.map(c => c[vis.find(j => c[j]) ?? 0] || '');
  const ref = cols.map(c => { for (const j of vis) if (c[j]) return c[j]; return ''; });
  const rows = vis.map(j => `<tr><th title="${esc(wit[j])}">${esc(wit[j])}</th>${cols.map((c, i) => { const w = c[j] || ''; const cl = synClass(w, ref[i]); const ex = extra && extra[i][j].length ? ` <span class="sv2 ins">${esc(extra[i][j].join(' '))}</span>` : ''; return `<td>${w ? `<span class="${cl}">${esc(w)}</span>` : (ref[i] ? '<span class="sv-miss">·</span>' : '')}${ex}</td>`; }).join('')}</tr>`).join('');
  return `<div class="syn"><div class="synlab">${esc(label || '')}</div><div class="synscroll"><table class="syntab"><tbody>${rows}</tbody></table></div></div>`;
}
async function synopsisHtmlFor(info, b, e){
  const out = [];
  for (const fm of info.files) {
    let d; try { d = await loadSynopsis(fm); } catch(err) { out.push(`<div class="empty">שגיאה בקריאת ${esc(fm.name)}</div>`); continue; }
    let segs = d.segs;
    if (info.kind === 'bavli') {
      segs = segs.filter(s => s.label.replace(/^\s*ע["״]?/, '').startsWith(info.amud));
      if (e) { // keep the segments whose words appear in the current passage
        const pw = new Set(plainOfHtml(e.html).split(/\s+/).map(synN).filter(Boolean));
        const scored = segs.map(s => { const ws = s.cols.map(c => c[0] || c.find(Boolean) || '').map(synN).filter(Boolean); return { s, sc: ws.length ? ws.filter(w => pw.has(w)).length / ws.length : 0 }; });
        const best = scored.filter(x => x.sc >= 0.6).map(x => x.s);
        if (best.length) segs = best;
      }
      for (const s of segs) out.push(synTableHtml(d.wit, s.cols, null, s.label));
    } else {
      if (e) { const lab = heb(e.ord).replace(/["'׳״]/g, ''); const m = segs.filter(s => s.label.replace(/[׳״'"]/g, '') === lab); if (m.length) segs = m; }
      const als = await alignRowsMany(segs.map(s => s.texts));
      segs.forEach((s, i) => { const al = als[i]; if (al) out.push(synTableHtml(d.wit, al.cols, al.extra, s.label ? 'הלכה ' + s.label : '')); });
    }
  }
  return out.join('') || '<div class="empty">לא נמצא קטע תואם בסינופסיס</div>';
}
// the mode כ״י from the user's own synopsis files (renderSyn, 76-garsinan.js, comes here when the tool has no data for the place)
/** @param {Reader.Book} f */
async function renderSynFiles(f, b, token){
  const u = b.units[ST.unit]; const info = synInfoFor(f, b, u);
  const c = $('#content');
  if (!info) { c.innerHTML = '<div class="notice">לא נמצא סינופסיס לפרק/לדף זה. הוסיפו את תיקיית הסינופסיס (פרויקט פרידברג) לספרייה דרך ספרייה.</div>'; return; }
  c.innerHTML = `<div class="unit-h">כתבי יד ודפוסים – ${esc(f.title)} ${esc(u.title || '')}</div>${synLegend()}<div id="synb" class="loading">טוען…</div>`;
  const html = await synopsisHtmlFor(info, b, null);
  if (token !== ST.loadingToken) return;
  $('#synb').className = ''; $('#synb').innerHTML = html;
}
function synLegend(){ return `<div class="notice" style="text-align:center"><span class="sv0">כחול בהיר</span> = כתיב אחר · <span class="sv1">כחול</span> = הבדל קל · <span class="sv2">אדום</span> = מילה אחרת/תוספת · <span class="sv-miss">·</span> = חסר <button class="pbtn" onclick="openSynWitnesses()">בחירת עדי נוסח</button></div>`; }

