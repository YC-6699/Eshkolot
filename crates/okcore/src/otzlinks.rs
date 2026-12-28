//! Otzaria's links folder (thousands of "<book>_links.json" files, often over a gigabyte).
//!
//! The window must never receive all the links at once: that froze it after the library
//! was loaded. Instead the links are read here once (in parallel, a few files at a time)
//! into a small SQLite cache in the program's data folder, and the window asks for:
//!   * `summary`  – one short row per pair of books (who links to whom, how many, of what kind);
//!   * `pairs`    – the full line links of the few pairs that the open book needs.
//!
//! The cache is rebuilt by itself when the links folder changes (count, size or dates).

use anyhow::{anyhow, Result};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Deserialize)]
struct L {
    path_2: Option<String>,
    line_index_1: Option<f64>,
    line_index_2: Option<f64>,
    #[serde(rename = "Conection Type")]
    t1: Option<String>,
    #[serde(rename = "Connection Type")]
    t2: Option<String>,
    #[serde(rename = "type")]
    t3: Option<String>,
    #[serde(rename = "heRef_2")]
    he: Option<Value>,
}

const TYPES: [&str; 8] = ["commentary", "targum", "source", "footnotes", "reference", "other", "ein_mishpat", "mesorat_hashas"];
const CACHE_VERSION: i64 = 2; // 2: the kinds ein_mishpat and mesorat_hashas
/// Only one build or read of the cache at a time.
static LOCK: Mutex<()> = Mutex::new(());

/// Same as the reader's otzBase(): file name without folder, extension and "_links".
fn base(s: &str) -> String {
    let n = s.rsplit(['/', '\\']).next().unwrap_or("");
    let lower = n.to_lowercase();
    let mut n = n.to_string();
    for ext in [".txt", ".docx", ".doc", ".pdf", ".json"] {
        if lower.ends_with(ext) {
            n.truncate(n.len() - ext.len());
            break;
        }
    }
    if let Some(x) = n.strip_suffix("_links") {
        n = x.to_string();
    }
    n.trim().to_string()
}

/// The links folder itself, or the Otzaria folder above it (like the reader's otzFilesFromHandle).
fn links_dir(dir: &str) -> PathBuf {
    let p = Path::new(dir);
    for cand in [p.join("links"), p.join("otzaria_latest").join("links")] {
        if cand.is_dir() {
            return cand;
        }
    }
    p.to_path_buf()
}

fn link_files(dir: &Path) -> Result<(Vec<(String, PathBuf)>, String)> {
    let mut files = vec![];
    let (mut size, mut newest) = (0u64, 0u64);
    for e in std::fs::read_dir(dir)? {
        let Ok(e) = e else { continue };
        let name = e.file_name().to_string_lossy().to_string();
        if !name.to_lowercase().ends_with("_links.json") {
            continue;
        }
        let Ok(m) = e.metadata() else { continue };
        if !m.is_file() || crate::fsx::is_cloud(&m) {
            continue;
        }
        size += m.len();
        let t = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        newest = newest.max(t);
        files.push((name, e.path()));
    }
    files.sort();
    let sig = format!("v{CACHE_VERSION}|{}|{}|{}|{}", dir.display(), files.len(), size, newest);
    Ok((files, sig))
}

/// The links of one file, grouped by target book.
struct Chunk {
    src: String,
    tgt: String,
    n: i64,
    comm: i64,
    targ: i64,
    he20: String,
    data: Vec<u8>,
}

/// [u32 n][n×i32 l1][n×i32 l2][n×u8 type][heRef strings joined by \x1f]
fn encode(l1: &[i32], l2: &[i32], ty: &[u8], he: &[String]) -> Vec<u8> {
    let n = l1.len();
    let mut v = Vec::with_capacity(4 + n * 9 + he.iter().map(|s| s.len() + 1).sum::<usize>());
    v.extend_from_slice(&(n as u32).to_le_bytes());
    for x in l1 {
        v.extend_from_slice(&x.to_le_bytes());
    }
    for x in l2 {
        v.extend_from_slice(&x.to_le_bytes());
    }
    v.extend_from_slice(ty);
    v.extend_from_slice(he.join("\u{1f}").as_bytes());
    v
}

fn decode(b: &[u8], l1: &mut Vec<i32>, l2: &mut Vec<i32>, ty: &mut Vec<u8>, he: &mut Vec<String>) -> Result<()> {
    if b.len() < 4 {
        return Err(anyhow!("bad links cache"));
    }
    let n = u32::from_le_bytes(b[0..4].try_into()?) as usize;
    let need = 4 + n * 9;
    if b.len() < need {
        return Err(anyhow!("bad links cache"));
    }
    let i32_at = |o: usize| i32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    for i in 0..n {
        l1.push(i32_at(4 + i * 4));
    }
    for i in 0..n {
        l2.push(i32_at(4 + n * 4 + i * 4));
    }
    ty.extend_from_slice(&b[4 + n * 8..need]);
    let text = std::str::from_utf8(&b[need..]).unwrap_or("");
    let mut cnt = 0;
    if n > 0 {
        for s in text.split('\u{1f}') {
            if cnt == n {
                break;
            }
            he.push(s.to_string());
            cnt += 1;
        }
    }
    while cnt < n {
        he.push(String::new());
        cnt += 1;
    }
    Ok(())
}

/// Links of one source book, collected by target book, written out in portions.
struct Acc {
    src: String,
    by: HashMap<String, (Vec<i32>, Vec<i32>, Vec<u8>, Vec<String>)>,
    order: Vec<String>,
    count: usize,
}

impl Acc {
    fn add(&mut self, l: L) {
        let tgt = base(l.path_2.as_deref().unwrap_or(""));
        let (a, b) = (l.line_index_1.unwrap_or(0.0), l.line_index_2.unwrap_or(0.0));
        // written so that a line number that is no number at all (NaN) is refused too
        #[allow(clippy::neg_cmp_op_on_partial_ord)]
        if tgt.is_empty() || !(a > 0.0) || !(b > 0.0) {
            return;
        }
        let t = l.t1.or(l.t2).or(l.t3).unwrap_or_default().to_lowercase();
        let ty = TYPES.iter().position(|x| *x == t).unwrap_or(5) as u8;
        let he = match l.he {
            Some(Value::String(s)) => s.replace('\u{1f}', " "),
            Some(Value::Null) | None => String::new(),
            Some(v) => v.to_string().replace('\u{1f}', " "),
        };
        let order = &mut self.order;
        let p = self.by.entry(tgt.clone()).or_insert_with(|| {
            order.push(tgt);
            (vec![], vec![], vec![], vec![])
        });
        p.0.push(a as i32);
        p.1.push(b as i32);
        p.2.push(ty);
        p.3.push(he);
        self.count += 1;
    }
    fn take(&mut self) -> Vec<Chunk> {
        self.count = 0;
        let order = std::mem::take(&mut self.order);
        order
            .into_iter()
            .filter_map(|tgt| {
                let (l1, l2, ty, he) = self.by.remove(&tgt)?;
                let comm = ty.iter().filter(|&&t| t == 0 || t == 2 || t == 3).count() as i64;
                let targ = ty.iter().filter(|&&t| t == 1).count() as i64;
                let he20 = he.iter().take(20).cloned().collect::<Vec<_>>().join("\u{1f}");
                Some(Chunk { src: self.src.clone(), tgt, n: l1.len() as i64, comm, targ, he20, data: encode(&l1, &l2, &ty, &he) })
            })
            .collect()
    }
}

/// Links per portion: memory stays small even for a links file of hundreds of megabytes.
const PORTION: usize = 200_000;

/// Reads one "_links.json" as a stream (never the whole file in memory) and hands over portions.
fn read_file(name: &str, p: &Path, out: &mut dyn FnMut(Vec<Chunk>) -> Result<()>) -> Result<()> {
    use serde::de::{Deserializer, SeqAccess, Visitor};
    struct V<'a> {
        acc: &'a mut Acc,
        out: &'a mut dyn FnMut(Vec<Chunk>) -> Result<()>,
    }
    impl<'de, 'a> Visitor<'de> for V<'a> {
        type Value = ();
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("a list of links")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> std::result::Result<(), A::Error> {
            loop {
                // an entry in an unexpected shape is skipped, not the whole file
                match seq.next_element::<Option<L>>() {
                    Ok(Some(Some(l))) => self.acc.add(l),
                    Ok(Some(None)) => {}
                    Ok(None) => break,
                    Err(e) => return Err(e),
                }
                if self.acc.count >= PORTION {
                    (self.out)(self.acc.take()).map_err(serde::de::Error::custom)?;
                }
            }
            Ok(())
        }
    }
    let f = std::fs::File::open(p)?;
    let mut de = serde_json::Deserializer::from_reader(std::io::BufReader::with_capacity(1 << 20, f));
    let mut acc = Acc { src: base(name), by: HashMap::new(), order: vec![], count: 0 };
    let r = (&mut de).deserialize_seq(V { acc: &mut acc, out: &mut *out });
    // what was read before an error in the file is kept
    out(acc.take())?;
    r.map_err(|e| anyhow!("{e}"))
}

fn open_db(cache: &Path) -> Result<Connection> {
    if let Some(d) = cache.parent() {
        std::fs::create_dir_all(d)?;
    }
    let c = Connection::open(cache)?;
    c.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
         CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
         CREATE TABLE IF NOT EXISTS chunk(src TEXT, tgt TEXT, n INTEGER, comm INTEGER, targ INTEGER, he20 TEXT, data BLOB);
         CREATE INDEX IF NOT EXISTS chunk_pair ON chunk(src, tgt);",
    )?;
    Ok(c)
}

fn meta(c: &Connection, k: &str) -> Option<String> {
    c.query_row("SELECT v FROM meta WHERE k=?1", [k], |r| r.get(0)).optional().ok().flatten()
}

fn rebuild(c: &mut Connection, files: &[(String, PathBuf)], sig: &str, data_dir: &Path) -> Result<()> {
    c.execute_batch("DELETE FROM chunk; DELETE FROM meta;")?;
    let guard = crate::guard::Guard::new(data_dir);
    let skip = skipped(data_dir);
    for (name, p) in files {
        let ps = p.to_string_lossy().to_string();
        if skip.contains(&ps) {
            continue;
        }
        guard.doing("otz", &[ps.as_str()]);
        let mut write = |chunks: Vec<Chunk>| -> Result<()> {
            let tx = c.transaction()?;
            {
                let mut st = tx.prepare_cached("INSERT INTO chunk(src,tgt,n,comm,targ,he20,data) VALUES (?1,?2,?3,?4,?5,?6,?7)")?;
                for k in chunks {
                    st.execute(params![k.src, k.tgt, k.n, k.comm, k.targ, k.he20, k.data])?;
                }
            }
            tx.commit()?;
            Ok(())
        };
        if let Err(e) = read_file(name, p, &mut write) {
            log::warn!("otz links {name}: {e:#}");
        }
    }
    guard.doing("otz", &[]);
    let tx = c.transaction()?;
    tx.execute("INSERT OR REPLACE INTO meta(k,v) VALUES ('files', ?1)", [files.len().to_string()])?;
    tx.execute("INSERT OR REPLACE INTO meta(k,v) VALUES ('built', ?1)", [std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0).to_string()])?;
    tx.execute("INSERT OR REPLACE INTO meta(k,v) VALUES ('sig', ?1)", [sig])?;
    tx.commit()?;
    Ok(())
}

/// Links files that closed the program while they were read (see guard.rs): never read again.
fn skipped(data_dir: &Path) -> std::collections::HashSet<String> {
    std::fs::read_to_string(data_dir.join("otz-skip.txt")).map(|t| t.lines().map(|l| l.to_string()).collect()).unwrap_or_default()
}

pub fn add_skipped(data_dir: &Path, path: &str) {
    let mut t = std::fs::read_to_string(data_dir.join("otz-skip.txt")).unwrap_or_default();
    t.push_str(path);
    t.push('\n');
    let _ = std::fs::write(data_dir.join("otz-skip.txt"), t);
}

/// Builds the cache if the links folder changed. Returns the open cache.
fn ready(dir: &str, cache: &Path) -> Result<Connection> {
    let ld = links_dir(dir);
    let data_dir = cache.parent().unwrap_or(Path::new("."));
    let (files, sig) = link_files(&ld)?;
    let sig = format!("{sig}|skip{}", skipped(data_dir).len());
    let mut c = open_db(cache)?;
    if meta(&c, "sig").as_deref() != Some(sig.as_str()) {
        rebuild(&mut c, &files, &sig, data_dir)?;
    }
    Ok(c)
}

/// Like the reader's test in otzPickTarget: a heRef such as "ביצה ב., א" (a daf and side).
fn looks_like_daf(he: &str) -> bool {
    let c: Vec<char> = he.chars().collect();
    for i in 0..c.len() {
        if !c[i].is_whitespace() {
            continue;
        }
        let mut j = i + 1;
        while j < c.len() && ('א'..='ת').contains(&c[j]) && j - i <= 3 {
            j += 1;
        }
        let letters = j - i - 1;
        if (1..=3).contains(&letters) && j < c.len() && (c[j] == '.' || c[j] == ':') && (j + 1 == c.len() || c[j + 1].is_whitespace() || c[j + 1] == ',') {
            return true;
        }
    }
    false
}

/// One row per pair of books: [src, tgt, links, commentary-like, targum, daf-style refs].
pub fn summary(dir: &str, cache: &Path) -> Result<Value> {
    if crate::packlinks::is_packs(dir) {
        return crate::packlinks::summary(dir);
    }
    let _g = LOCK.lock();
    let c = ready(dir, cache)?;
    let files: usize = meta(&c, "files").and_then(|s| s.parse().ok()).unwrap_or(0);
    let built: u64 = meta(&c, "built").and_then(|s| s.parse().ok()).unwrap_or(0);
    let mut st = c.prepare("SELECT src, tgt, SUM(n), SUM(comm), SUM(targ), MIN(rowid) FROM chunk GROUP BY src, tgt ORDER BY MIN(rowid)")?;
    let mut he_st = c.prepare("SELECT he20 FROM chunk WHERE rowid=?1")?;
    let mut rows = vec![];
    let mut links = 0i64;
    let mut q = st.query([])?;
    while let Some(r) = q.next()? {
        let (src, tgt, n, comm, targ, first): (String, String, i64, i64, i64, i64) = (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?);
        let he20: String = he_st.query_row([first], |r| r.get(0)).unwrap_or_default();
        links += n;
        let daf = he20.split('\u{1f}').any(looks_like_daf);
        rows.push(json!([src, tgt, n, comm, targ, daf]));
    }
    let over = over(rows.iter().filter_map(|r| Some((r[0].as_str()?, r[1].as_str()?, r[3].as_i64()? + r[4].as_i64()?))));
    Ok(json!({ "pairs": rows, "files": files, "links": links, "built": built, "over": over }))
}

/// Which books are a commentary on a commentary, and on which (מזרחי on רש"י, נתינה לגר on Onkelos), told by the line
/// links themselves and never by a name: `pairs` = (commentary, the book it is on, how many commentary links). Such a
/// book is linked to the text its commentary is on too, a line for a line; one that is a commentary on the text itself
/// has far more links there than to another commentary it cites.
pub fn over<'a>(pairs: impl Iterator<Item = (&'a str, &'a str, i64)>) -> Vec<(String, String)> {
    let mut on: std::collections::HashMap<&str, std::collections::HashMap<&str, i64>> = Default::default();
    for (src, tgt, n) in pairs.filter(|p| p.2 > 0) {
        *on.entry(src).or_default().entry(tgt).or_default() += n;
    }
    let mut out = vec![];
    for (src, tgts) in &on {
        for (tgt, n) in tgts.iter().filter(|(_, n)| **n >= 20) {
            // the texts that `tgt` itself is on
            let Some(texts) = on.get(tgt) else { continue };
            let most = texts.iter().filter(|(t, m)| *t != src && **m >= 20).filter_map(|(t, _)| tgts.get(t)).max();
            if most.is_some_and(|m| n * 10 >= m * 6) {
                out.push((src.to_string(), tgt.to_string()));
            }
        }
    }
    out.sort();
    out
}

/// Line links of one pair, as the reader keeps them: (l1, l2, ty, he).
pub type PairLists = (Vec<i32>, Vec<i32>, Vec<u8>, Vec<String>);

/// The pairs by the reader's normalised names, as OTZ.bySrc (a later pair with the same names takes the place of
/// the earlier one) and OTZ.byTgt (every pair), per folder.
#[derive(Default)]
struct Names {
    by_src: HashMap<String, Vec<(String, (String, String))>>,
    by_tgt: HashMap<String, Vec<(String, String)>>,
}
static NAMES: Mutex<Option<(String, String, std::sync::Arc<Names>)>> = Mutex::new(None);

fn names(c: &Connection, dir: &str) -> Result<std::sync::Arc<Names>> {
    let sig = meta(c, "sig").unwrap_or_default();
    let mut g = NAMES.lock();
    if let Some((d, s, n)) = &*g {
        if d == dir && *s == sig {
            return Ok(n.clone());
        }
    }
    let mut m = Names::default();
    let mut st = c.prepare("SELECT src, tgt FROM chunk GROUP BY src, tgt ORDER BY MIN(rowid)")?;
    let mut q = st.query([])?;
    while let Some(r) = q.next()? {
        let (src, tgt): (String, String) = (r.get(0)?, r.get(1)?);
        let (ns, nt) = (crate::hebnum::norm(&src), crate::hebnum::norm(&tgt));
        let v = m.by_src.entry(ns).or_default();
        match v.iter_mut().find(|(k, _)| *k == nt) {
            Some(x) => x.1 = (src.clone(), tgt.clone()),
            None => v.push((nt.clone(), (src.clone(), tgt.clone()))),
        }
        m.by_tgt.entry(nt).or_default().push((src, tgt));
    }
    let n = std::sync::Arc::new(m);
    *g = Some((dir.to_string(), sig, n.clone()));
    Ok(n)
}

fn lists(c: &Connection, src: &str, tgt: &str) -> Result<PairLists> {
    let mut st = c.prepare_cached("SELECT data FROM chunk WHERE src=?1 AND tgt=?2 ORDER BY rowid")?;
    let (mut l1, mut l2, mut ty, mut he) = (vec![], vec![], vec![], vec![]);
    let mut q = st.query(params![src, tgt])?;
    while let Some(r) = q.next()? {
        let b: Vec<u8> = r.get(0)?;
        decode(&b, &mut l1, &mut l2, &mut ty, &mut he)?;
    }
    Ok((l1, l2, ty, he))
}

/// The reader's lookup in mapOnto: the pair whose commentary is one of `src_names` (tried in order) and whose
/// base text is one of `tgt_names`, with all its line links (`src`, `tgt`: the very books, when they are a pack's).
pub fn pair_for(dir: &str, cache: &Path, src_names: &[&str], tgt_names: &[&str], src: crate::packlinks::Own, tgt: crate::packlinks::Own) -> Result<Option<PairLists>> {
    if crate::packlinks::is_packs(dir) {
        return crate::packlinks::pair_for(dir, src_names, tgt_names, src, tgt);
    }
    let _g = LOCK.lock();
    let c = ready(dir, cache)?;
    let m = names(&c, dir)?;
    let Some(by_tgt) = src_names.iter().find_map(|n| m.by_src.get(&crate::hebnum::norm(n))) else { return Ok(None) };
    let Some((src, tgt)) = tgt_names.iter().find_map(|n| {
        let k = crate::hebnum::norm(n);
        by_tgt.iter().find(|(x, _)| *x == k).map(|(_, p)| p)
    }) else {
        return Ok(None);
    };
    Ok(Some(lists(&c, src, tgt)?))
}

/// Every pair that touches a book (the reader's otzLinksFor): the pairs that comment on it (OTZ.byTgt of its
/// name, else of its title) and the pairs it comments with (OTZ.bySrc), each with its line links.
pub fn pairs_touching(dir: &str, cache: &Path, book_names: &[&str], own: crate::packlinks::Own) -> Result<(Vec<(String, String, PairLists)>, Vec<(String, String, PairLists)>)> {
    if crate::packlinks::is_packs(dir) {
        return crate::packlinks::pairs_touching(dir, book_names, own);
    }
    let _g = LOCK.lock();
    let c = ready(dir, cache)?;
    let m = names(&c, dir)?;
    let norms: Vec<String> = book_names.iter().map(|n| crate::hebnum::norm(n)).collect();
    let mut as_tgt = vec![];
    if let Some(v) = norms.iter().find_map(|n| m.by_tgt.get(n)) {
        for (s, t) in v {
            as_tgt.push((s.clone(), t.clone(), lists(&c, s, t)?));
        }
    }
    let mut as_src = vec![];
    if let Some(v) = norms.iter().find_map(|n| m.by_src.get(n)) {
        for (_, (s, t)) in v {
            as_src.push((s.clone(), t.clone(), lists(&c, s, t)?));
        }
    }
    Ok((as_tgt, as_src))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_and_reads_back() {
        let t = tempfile::tempdir().unwrap();
        let links = t.path().join("links");
        std::fs::create_dir(&links).unwrap();
        std::fs::write(
            links.join("רשי על בראשית_links.json"),
            r#"[{"path_2":"בראשית.txt","line_index_1":3,"line_index_2":5,"Conection Type":"commentary","heRef_2":"בראשית א, א"},
                {"path_2":"בראשית.txt","line_index_1":4,"line_index_2":6,"Conection Type":"commentary","heRef_2":"בראשית א, ב"},
                {"path_2":"שמות.txt","line_index_1":9,"line_index_2":1,"Conection Type":"reference","heRef_2":null},
                {"path_2":"","line_index_1":1,"line_index_2":1}]"#,
        )
        .unwrap();
        std::fs::write(links.join("broken_links.json"), "not json").unwrap();
        let cache = t.path().join("data").join("otzlinks.sqlite");
        let s = summary(t.path().to_str().unwrap(), &cache).unwrap();
        assert_eq!(s["files"], 2);
        assert_eq!(s["links"], 3);
        let p = &s["pairs"][0];
        assert_eq!(p[0], "רשי על בראשית");
        assert_eq!(p[1], "בראשית");
        assert_eq!(p[2], 2);
        assert_eq!(p[3], 2);
        assert_eq!(p[5], false);
        assert!(looks_like_daf("ביצה ב., א") && looks_like_daf("שבת קיב:") && !looks_like_daf("בראשית א, ב"));
        let (l1, l2, ty, _) = pair_for(links.to_str().unwrap(), &cache, &["רשי על בראשית"], &["בראשית"], None, None).unwrap().unwrap();
        assert_eq!((l1, l2, ty), (vec![3, 4], vec![5, 6], vec![0, 0]));
        let (_, _, ty, he) = pair_for(links.to_str().unwrap(), &cache, &["רשי על בראשית"], &["שמות"], None, None).unwrap().unwrap();
        assert_eq!((ty, he), (vec![4], vec![String::new()]));
        // a second call uses the cache; a changed folder rebuilds it
        std::fs::write(links.join("תוספות_links.json"), r#"[{"path_2":"שבת.txt","line_index_1":1,"line_index_2":2,"type":"commentary","heRef_2":"שבת ב., א"}]"#).unwrap();
        let s2 = summary(t.path().to_str().unwrap(), &cache).unwrap();
        assert_eq!(s2["links"], 4);
    }

    #[test]
    fn a_commentary_on_a_commentary_is_told_by_its_links() {
        let pairs = [("רש\"י", "בראשית", 1500), ("מזרחי", "רש\"י", 1400), ("מזרחי", "בראשית", 1450), ("רמב\"ן", "בראשית", 900), ("רמב\"ן", "רש\"י", 60)];
        assert_eq!(over(pairs.into_iter()), vec![("מזרחי".to_string(), "רש\"י".to_string())]);
    }
}
