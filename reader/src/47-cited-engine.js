/* =====================================================================
   "מצוטט ב…" בתוכנה במחשב: המנוע (Rust), כשהוא מכניס ספר לאינדקס של
   הספרייה, שומר כל הפניה שבו – (בראשית א, ג), (ביצה ב.) – ויודע לומר אילו
   מקומות בספרייה מפנים אל הספר הפתוח (crates/okcore/src/corpus.rs, refs_to).
   החלון כבר לא בונה אינדקס משלו (שקרא כל ספר בספרייה).
   ===================================================================== */
const CITED = new Map(); // book path -> how far the engine's index was when it was asked; the book asked last is last
/** The citations of the last few books only stay in the window: a book of the Torah's are ~11 MB, and with no
    limit a program left open for days kept those of every book ever opened. A book shown again is asked again. */
const CITED_KEEP = 6;
function citedDrop(path){
  CITED.delete(path);
  const pre = path + '|';
  for (const k of [...INDEX.refs.keys()]) if (k.startsWith(pre)) INDEX.refs.delete(k);
}
/** the places that cite this book, into INDEX.refs (as the window's own index kept them)
    @param {Reader.Book} f */
async function citedLoad(f){
  if (!f || !f.supported) return;
  const at = FAST.st ? FAST.st.ok + '|' + FAST.st.pending : '';
  const was = CITED.get(f.path);
  if (was && (was.at === at || (FAST.st && FAST.st.pending && Date.now() - was.t < 5000))) { CITED.delete(f.path); CITED.set(f.path, was); return was.p; } // while the library is being indexed, ask at most every few seconds (an answer on its way is waited for)
  const p = (async () => {
    let r; try { r = await DESK.call('refs_to', { path: f.path }); } catch(e) { CITED.delete(f.path); console.warn('refs_to', e); return; }
    if (!CITED.has(f.path)) return;   // dropped meanwhile (other books were opened, or the library was scanned again: the numbers are other books' now)
    const pre = f.path + '|';
    for (const k of [...INDEX.refs.keys()]) if (k.startsWith(pre)) INDEX.refs.delete(k);
    // the citing books by their numbers of now, once for the whole answer; a place's citations stay the engine's text
    // of numbers ("book,line,book,line…") and become a list when the place is asked for (citedList)
    const ids = r.n.map(p => { const g = LIB.byPath.get(p); return g ? g.id : -1; });
    if (ids.some(id => id >= 0)) for (const [place, t] of Object.entries(r.by)) INDEX.refs.set(pre + place, { ids, t });
  })();
  CITED.delete(f.path); CITED.set(f.path, { at, t: Date.now(), p });
  for (const old of [...CITED.keys()]) { if (CITED.size <= CITED_KEEP) break; citedDrop(old); }
  return p;
}
BOOKENG.citedLoad = citedLoad;
/** a place's citations as kept (citedLoad) → [[book number, line], …]
    @param {{ ids: number[], t: string } | undefined} kept */
function citedList(kept){
  const out = []; if (!kept) return out;
  const a = kept.t.split(',');
  for (let i = 0; i + 1 < a.length; i += 2) { const id = kept.ids[+a[i]]; if (id != null && id >= 0) out.push([id, +a[i + 1]]); }
  return out;
}
