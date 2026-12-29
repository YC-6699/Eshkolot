/* =====================================================================
   פירוש על ספר הבסיס בתוכנה במחשב: המנוע (Rust) מוצא אילו שורות של פירוש,
   תרגום או נוסח אחר שייכות לאיזה מקום בספר הבסיס – לפי הכתובות, או לפי
   קישורי השורות של אוצריא (crates/okcore/src/bookmap.rs). החלון רק מצייר.
   ===================================================================== */
const mapArgs = (bk) => { const s = BOOKENG.src(bk.meta); return s ? Object.assign({ title: bk.meta.title || '' }, s) : null; };
// what the answer depends on: the base book, the commentary's role, and the Otzaria links in use
const mapKey = (c, b) => b.id + '|' + (c.meta.role || '') + '|' + (OTZ.ready && !S.otzOff && c.meta.role !== 'version' ? (OTZ.stat && OTZ.stat.t) || 1 : 0);
/** asks the engine for mapOnto(c, b) and keeps the answer with the commentary */
BOOKENG.mapFetch = async function(c, b){
  if (!c || !b || !c.meta || !b.meta) return null;
  const k = mapKey(c, b); if (c.engMap && c.engMap.has(k)) return c.engMap.get(k);
  // asked once: a second call while the first is on its way (the view drawn again meanwhile) waits for it
  c.mapWait = c.mapWait || new Map();
  if (!c.mapWait.has(k)) c.mapWait.set(k, mapAsk(c, b, k).finally(() => c.mapWait.delete(k)));
  return c.mapWait.get(k);
};
const mapAsk = async function(c, b, k){
  const ca = mapArgs(c), ba = mapArgs(b); if (!ca || !ba) return null;
  const otzOn = OTZ.ready && !S.otzOff && c.meta.role !== 'version';
  let r;
  try {
    r = await DESK.call('book_map', { c: ca, b: ba, role: c.meta.role || '', cn: [c.meta.name, c.meta.title || c.meta.name], bn: [b.meta.name, b.meta.title || b.meta.name], otz: otzOn ? await DESK.otzDir() : null });
  } catch(e) { console.warn('book_map', e); return null; }
  const m = new Map(r.res.map(([uv, blocks]) => [uv, blocks.map(([key, label, idx, v1]) => ({ key, label, idx, v1 }))]));
  if (!c.engMap) c.engMap = new Map();
  c.engMap.set(k, m);
  return m;
};
/* which lines of a commentary, translation or edition belong to which place of its base text, Map(unit → [{key, label, idx: []}]):
   the engine works it out. mapOnto gives the answer the engine already gave, mapOntoReady asks for it */
async function mapOntoReady(c, b){ try { await BOOKENG.mapFetch(c, b); await glossMap(c, b); await baseMap(c, b); } catch(e) { console.warn('map', e); } return mapOnto(c, b); }
function mapOnto(c, b){
  const m = c.engMap && c.engMap.get(mapKey(c, b));
  return m || new Map(); // not asked yet (callers that draw use mapOntoReady)
}
/* Otzaria's links of every line of an opened book ("מצוטט ב…" and the links of a line): the engine reads
   them from its own copy of the links and finds the lines; the window no longer receives the links */
const otzKey = () => OTZ.ready && !S.otzOff ? String((OTZ.stat && OTZ.stat.t) || 1) : '';
BOOKENG.otzLines = async function(b){
  const k = otzKey(); if (!k || !b || !b.meta) { if (b) b.otzLines = null; return; }
  if (b.otzLines && b.otzLines.key === k) return;
  // asked once: a second call while the first is on its way waits for it (a book of the Torah: megabytes of links)
  if (b.otzWait && b.otzWait.key === k) return b.otzWait.p;
  const p = (async () => {
    const ba = mapArgs(b); const dir = await DESK.otzDir(); if (!ba || !dir) return;
    let r; try { r = await DESK.call('otz_lines', { b: ba, names: [b.meta.name, b.meta.title || b.meta.name], otz: dir }); } catch(e) { console.warn('otz_lines', e); return; }
    b.otzLines = { key: k, by: r };
  })();
  b.otzWait = { key: k, p };
  try { await p; } finally { if (b.otzWait && b.otzWait.p === p) b.otzWait = null; }
};
// an entry's place in its book, without searching the book for it every time (a whole book is asked line by line)
const EIDX = new WeakMap();
const entryIndex = (b, e) => { let m = EIDX.get(b.E); if (!m) { m = new Map(); b.E.forEach((x, i) => m.set(x, i)); EIDX.set(b.E, m); } const i = m.get(e); return i == null ? -1 : i; };
/** Otzaria's links of one line (joined to "מצוטט ב…" by refsFor, 04-index.js)
    @param {Reader.Book} f */
function otzLinksFor(f, b, e){
  if (!OTZ.ready || !e || e.raw == null) return [];
  const L = b.otzLines; if (!L || L.key !== otzKey()) return [];
  const out = [];
  const N = L.by.n || [], nm = i => N[i] != null ? N[i] : i; // books by their number in the answer's list
  // a line's links are kept as the engine's text and read when the line is asked for: a book of the Torah has some
  // 300,000 of them, which as arrays stayed in memory for as long as the book was kept
  const text = L.by.by[entryIndex(b, e)]; if (!text) return out;
  for (const x of JSON.parse(text)) {
    if (x[0] === 't') { const src = otzFilesNamed(norm(nm(x[1])))[0]; if (src) out.push({ id: src.id, raw: x[2], type: OTZ_TYPES[x[3]] }); }
    else {
      // the base text of a commentary: by the pair's own choice, or (the packs' summary keeps only commentaries) by its name
      const m = OTZ.bySrc.get(norm(nm(x[1]))); const p = m && m.get(norm(nm(x[2])));
      const t = p ? otzPickTarget(p) : otzFilesNamed(norm(nm(x[2])))[0];
      if (t) out.push({ id: t.id, raw: x[3], type: OTZ_TYPES[x[4]], he: x[5] });
    }
  }
  return out;
}
