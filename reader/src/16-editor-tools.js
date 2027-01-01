/* =====================================================================
   כלים למהדיר: ערבית־יהודית באותיות ערביות, מחברת מחקר, ציטוט עם עמוד
   ===================================================================== */
const JA_MAP = { 'א':'ا','ב':'ب','ג':'غ','ד':'د','ה':'ه','ו':'و','ז':'ز','ח':'ح','ט':'ط','י':'ي','כ':'ك','ך':'ك','ל':'ل','מ':'م','ם':'م','נ':'ن','ן':'ن','ס':'س','ע':'ع','פ':'ف','ף':'ف','צ':'ص','ץ':'ص','ק':'ق','ר':'ر','ש':'ش','ת':'ت' };
const JA_DOT = { 'ג':'ج','ד':'ذ','ט':'ظ','כ':'خ','ך':'خ','צ':'ض','ץ':'ض','ת':'ث','ע':'غ','ה':'ة','ס':'ش' };
function ja2ar(s){
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]; const nx = s[i + 1] || '';
    if (JA_MAP[c]) {
      const dotted = /['׳ַֿ̇ׄ]/.test(nx) && JA_DOT[c];
      if (dotted) { out += JA_DOT[c]; i++; while (/[֑-ׇ'׳]/.test(s[i + 1] || '')) i++; continue; }
      if (c === 'י' && !/[א-ת]/.test(nx) && i > 0 && /[א-ת]/.test(s[i - 1])) { out += 'ي'; continue; }
      out += JA_MAP[c];
    } else if (/[֑-ׇ]/.test(c)) { /* drop Hebrew vowel marks */ }
    else if (c === '״' || c === '׳') out += '';
    else out += c;
  }
  return out;
}
/** @param {Reader.Book} f */
function isJA(f){ return !!f && (/ערבית|ערבי|Peirush|arab/i.test(f.path) || f.ext === 'json'); }
function jaTransform(root){
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const nodes = []; while (tw.nextNode()) nodes.push(tw.currentNode);
  for (const n of nodes) { if (n.parentElement && n.parentElement.closest('.hw,.pg,.cn,th')) continue; n.nodeValue = ja2ar(n.nodeValue); }
}
/* printed page of the current place, for citations */
function pageOf(b, idx){ for (let i = idx; i >= 0; i--) { const m = String(b.E[i].html || '').match(/<span class="pg">\[עמ׳ ([^\]]+)\]<\/span>(?![\s\S]*<span class="pg">)/); if (m) return m[1]; } return null; }
/** @param {Reader.Book} f */
function citeOf(f, b, idx){
  // a book of the Torah's order (the Bible, the Talmud …): its known name and the place in letters (torahLoc, 34-clean-look.js)
  const tl = torahLoc(f, b, idx); if (tl) return (tl.label ? tl.label + ' ' : '') + tl.name + ' ' + tl.loc;
  const e = b.E[idx]; const ui = unitIndexOfEntry(b, idx); const u = b.units[ui]; const pg = pageOf(b, idx); return `${f.title}${u && unitFull(b, ui) ? ', ' + unitFull(b, ui) : ''}${e && e.ord && lineKey(b, e) ? ':' + heb(e.ord) : ''}${pg ? ', עמ\' ' + pg : ''}`; }
/* (the research notebook that was here is the notebooks of האשכול שלי, 76-mine-docs.ts) */
/* the dates and gematria (once a window here) are the tool חישובים, a tab of its own */

