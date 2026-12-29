/* =====================================================================
   סינופסיס ויישור בתוכנה במחשב: המנוע (Rust) קורא את קובצי ה־Excel,
   מיישר את מילות כתבי היד זו מול זו, מיישר פסקאות של מקור ותרגום
   (השוואת נוסחים: 86-compare-tool.ts, texts_compare).
   החלון רק מצייר. crates/okcore/src/synopsis.rs
   ===================================================================== */
/** an Excel file of a synopsis (xlsx_read) */
async function readXlsxOf(fmeta){
  const p = deskPathOf(fmeta); if (!p) throw new Error('הקובץ לא נמצא');
  return DESK.call('xlsx_read', { path: p });
}
/** the words of every witness aligned to the first witness, for many rows (align_rows) */
async function alignRowsMany(sets){
  if (!sets.length) return [];
  return DESK.call('align_rows', { sets });
}
/** paragraphs of a source and its translation aligned, for many pairs: a blank where one side has no parallel (align_pars) */
async function alignParsMany(pairs){
  if (!pairs.length) return [];
  const slim = P => P.map(x => ({ text: x.text, mtext: !!x.mtext }));
  const r = await DESK.call('align_pars', { pairs: pairs.map(([A, B]) => [slim(A), slim(B)]) });
  return r.map((rows, k) => rows.map(([[a0, a1], [b0, b1]]) => [pairs[k][0].slice(a0, a1), pairs[k][1].slice(b0, b1)]));
}
