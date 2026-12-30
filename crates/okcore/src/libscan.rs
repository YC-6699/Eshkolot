//! The library's list of books, made by the engine (the reader's scanLibrary used to collect it in the window):
//! the files of the user's folders (with the titles of text books, remembered between starts in
//! `<data>/titles.json`) and the books of the installed packs (the catalog is kept while the packs are unchanged,
//! so another window, or the next scan, gets it at once). The engine keeps each scan's books, and the next steps
//! — the links between the books (`lib_links`) and their dates (`lib_dates`) — name them by number instead of
//! sending the whole library back and forth.

use crate::bookmeta::DateFile;
use crate::contract::{lenient, Untyped};
use crate::fsx;
use crate::library::FileIn;
use anyhow::Result;
use parking_lot::Mutex;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, OnceLock};

/// The owner's setting "שימוש בטקסטים מדוייקים יותר היכן שקיים" (`exact` of `lib_scan`, on unless the
/// window says otherwise): a pack book that is a more exact text of another pack's book (its extra
/// `replaces`, fixes.rs — the extra books' כתאב אלתאג' commentaries for Otzaria's) is served under that
/// book's name and place, and the other book's line links are not used (`packlinks`), as they count its
/// own lines. Such a book is never listed itself (where the book it replaces is installed).
pub static EXACT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

pub fn exact() -> bool {
    EXACT.load(std::sync::atomic::Ordering::Relaxed)
}

/// A JSON value the engine keeps for later, small: its text, compressed. The list of a library of 40,000 books
/// is ~55 MB as a tree of values and ~2 MB so; the price is reading it back (a tenth of a second) on the rare
/// time it is asked for again.
pub struct Packed(Vec<u8>);

impl Packed {
    pub fn of<T: serde::Serialize>(v: &T) -> Packed {
        // written out whole and compressed at once: a word at a time into the compressor took several times longer
        let text = serde_json::to_vec(v).unwrap_or_default();
        // the compressor gives a buffer as large as the text could ever become, tens of MB for a library's list:
        // only what it wrote is kept
        let mut small = zstd::bulk::compress(&text, 1).unwrap_or_default();
        small.shrink_to_fit();
        Packed(small)
    }
    pub fn get(&self) -> Value {
        self.read().unwrap_or(Value::Null)
    }
    /// Read straight into a type that keeps only what it needs, with no tree of values on the way.
    pub fn read<T: serde::de::DeserializeOwned>(&self) -> Option<T> {
        zstd::decode_all(&self.0[..]).ok().and_then(|b| serde_json::from_slice(&b).ok())
    }
}

/// one book (or file) of a scan, as the next steps need it
#[derive(Clone)]
pub struct Entry {
    /// the place in the library: "root/folder/name.ext"
    pub path: String,
    /// the title the scan gives it (the first heading of a text file; a pack's title; else empty)
    pub title: String,
    /// other names of the book (a pack book the library's order renamed: its source title), for `lib_links`
    pub aliases: Vec<String>,
    /// a pack book's work id (else empty), and the work id of the book it comments on when the library's order
    /// says so (okorder's book rule `base`; else empty): `lib_links` then ties it to that very book
    pub work: String,
    pub base: String,
    /// the id of the pack it comes from (empty for a book of the user's folders): a commentary of a pack goes to
    /// the book of its own pack, where two packs have a book of one name (`lib_links`)
    pub pack: String,
    /// one of several editions of a title, marked so by the library's order (okorder's `edition`): Some(first)
    pub edition: Option<bool>,
    /// a book of a pack whose commentaries are the library's own list (`bases.rs`): `base` alone says what it
    /// comments on, and nothing is guessed by its name
    pub fixed: bool,
}

/// The books of a scan. Each is shared: a pack's books are made once for the pack (`PackRoot`) and every scan only
/// names them (a library of 40,000 books was kept twice, ~12 MB).
pub type Books = Arc<Vec<Arc<Entry>>>;

struct Scans {
    next: u64,
    /// the last few scans (one per window, at most a few at a time)
    list: Vec<(u64, Books, u64)>,
}

fn scans() -> &'static Mutex<Scans> {
    static S: OnceLock<Mutex<Scans>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(Scans { next: 1, list: vec![] }))
}

/// the books of a scan, by its number
pub fn get(scan: u64) -> Option<Books> {
    scans().lock().list.iter().find(|(n, _, _)| *n == scan).map(|(_, v, _)| v.clone())
}
/// the books of the scan made last (the library as the window has it now)
pub fn latest() -> Option<Books> {
    scans().lock().list.last().map(|(_, v, _)| v.clone())
}
/// what a scan holds, as one number: two scans of an unchanged library have the same
fn content(scan: u64) -> Option<u64> {
    scans().lock().list.iter().find(|(n, _, _)| *n == scan).map(|(_, _, h)| *h)
}

fn keep(mut entries: Vec<Arc<Entry>>) -> u64 {
    entries.shrink_to_fit();
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for e in &entries {
        e.path.hash(&mut h);
        e.title.hash(&mut h);
        // lib_links reads them too: a pool that marks its copies anew, or another list of its commentaries, gives another answer
        e.pack.hash(&mut h);
        e.edition.hash(&mut h);
        e.base.hash(&mut h);
        e.fixed.hash(&mut h);
    }
    let hash = h.finish();
    let mut s = scans().lock();
    let n = s.next;
    s.next += 1;
    // a scan of an unchanged library (a rescan, another window) shares the books of the one before
    let same = s
        .list
        .iter()
        .rev()
        .find(|(_, v, h)| *h == hash && v.len() == entries.len() && v.iter().zip(&entries).all(|(a, b)| a.path == b.path && a.title == b.title && a.aliases == b.aliases && a.base == b.base && a.fixed == b.fixed))
        .map(|(_, v, _)| v.clone());
    s.list.push((n, same.unwrap_or_else(|| Arc::new(entries)), hash));
    if s.list.len() > 6 {
        s.list.remove(0);
    }
    n
}

/// a category or title as a part of a library path (the reader's safeSeg)
pub fn safe_seg(s: &str) -> String {
    let t: String = s.chars().map(|c| if c == '/' || c == '\\' { '∕' } else { c }).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() {
        "ללא שם".into()
    } else {
        t
    }
}

fn h1() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?is)<h1[^>]*>(.*?)</h1>").unwrap())
}
fn tags() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"<[^>]*>").unwrap())
}
/// the title of a text book: its first <h1>, as the reader's readTitle
fn title_of_head(head: &str) -> String {
    h1().captures(head).map(|c| tags().replace_all(&c[1], "").trim().to_string()).unwrap_or_default()
}

/// titles of text files, by "disk path|size|mtime", kept between starts
struct Titles {
    map: HashMap<String, String>,
    changed: bool,
}
fn titles(data_dir: &Path) -> &'static Mutex<Titles> {
    static T: OnceLock<Mutex<Titles>> = OnceLock::new();
    T.get_or_init(|| {
        let map = std::fs::read(data_dir.join("titles.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Mutex::new(Titles { map, changed: false })
    })
}
fn save_titles(data_dir: &Path) {
    let text = {
        let mut t = titles(data_dir).lock();
        if !t.changed {
            return;
        }
        t.changed = false;
        serde_json::to_vec(&t.map).unwrap_or_default()
    };
    // written after the lock is released
    let p = data_dir.join("titles.json");
    let tmp = p.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        let _ = std::fs::rename(&tmp, &p);
    }
}

/// the installed packs as they are now (a changed pack changes this)
fn pack_key(paths: &[String]) -> String {
    paths
        .iter()
        .map(|p| {
            let m = std::fs::metadata(p).ok();
            format!("{p}|{}|{:?}", m.as_ref().map(|m| m.len()).unwrap_or(0), m.and_then(|m| m.modified().ok()))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LibScanArgs"))]
pub struct ScanArgs {
    /// The library's places, in the reader's order (one of a kind the engine does not know has no books).
    #[serde(default, deserialize_with = "lenient::each")]
    roots: Vec<Option<Root>>,
    /// The setting "more exact texts where there are" ([`EXACT`]; on when not sent).
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    exact: Option<bool>,
}

/// A place of the library.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LibRoot"))]
pub enum Root {
    /// A folder of the user's.
    Dir {
        #[serde(default, deserialize_with = "lenient::text")]
        #[cfg_attr(test, ts(type = "string"))]
        name: Option<String>,
        #[serde(default, deserialize_with = "lenient::text")]
        #[cfg_attr(test, ts(type = "string"))]
        path: Option<String>,
        /// Only these files of the folder itself are books of the place (single files the user attached, "שיקוף"
        /// of a file: `74-mine-books.ts`); not sent = every file of the folder and of the folders in it.
        #[serde(default, deserialize_with = "lenient::texts")]
        #[cfg_attr(test, ts(optional = nullable))]
        only: Option<Vec<String>>,
        /// The names the user gave books of the folder, in pairs: a file's path under the folder, then its name
        /// (`74-mine-books.ts`, the book's details). The book is known by that name, and by its own as an old name.
        #[serde(default, deserialize_with = "lenient::texts")]
        #[cfg_attr(test, ts(optional = nullable))]
        named: Option<Vec<String>>,
    },
    /// The installed packs, together.
    Packs {
        #[serde(default, deserialize_with = "lenient::text")]
        #[cfg_attr(test, ts(type = "string"))]
        name: Option<String>,
        #[serde(default, deserialize_with = "lenient::each")]
        packs: Vec<Option<PackAt>>,
    },
}

/// An installed pack, by its file.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PackAt {
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(type = "string"))]
    path: Option<String>,
}

/// `lib_scan`: every root's files, in the order the reader collected them. Answers `{scan, roots:[{g0, rows, …}]}`
/// (rows are short arrays, see scan_dir and pack_root; a pack root also has the catalog's `packs`, `cats` and
/// `errors`). The n-th row of a root is book number g0 + n of this scan, for `lib_links` and `lib_dates`.
pub(crate) fn lib_scan(data_dir: &Path, a: ScanArgs) -> Result<Untyped> {
    let mut entries: Vec<Arc<Entry>> = vec![];
    let mut out_roots = vec![];
    let exact = a.exact.unwrap_or(true);
    EXACT.store(exact, std::sync::atomic::Ordering::Relaxed);
    // the locked books are open only while Otzaria's library is on the computer (locks.rs)
    crate::locks::refresh(data_dir);
    for r in a.roots {
        let res = match r {
            Some(Root::Dir { name, path, only, named }) => scan_dir(data_dir, name.as_deref().unwrap_or(""), path.as_deref().unwrap_or(""), only.as_deref(), named.as_deref().unwrap_or(&[]), &mut entries),
            Some(Root::Packs { name, packs }) => scan_packs(name.as_deref().unwrap_or(""), packs.into_iter().filter_map(|p| p?.path).collect(), exact, &mut entries),
            None => Ok(json!({ "g0": entries.len(), "rows": [] })),
        };
        out_roots.push(res.unwrap_or_else(|e| json!({ "error": e.to_string(), "g0": 0, "rows": [] })));
    }
    save_titles(data_dir);
    let n = keep(entries);
    Ok(Untyped(json!({ "scan": n, "roots": out_roots })))
}

fn scan_dir(data_dir: &Path, root: &str, dir: &str, only: Option<&[String]>, named: &[String], entries: &mut Vec<Arc<Entry>>) -> Result<Value> {
    let list = match only {
        // single files of a folder: only they are looked at, the folder is not walked
        Some(names) => names.iter().filter(|n| !n.contains(['/', '\\'])).filter_map(|n| fsx::walked_file(dir, n)).collect(),
        None => fsx::walk(dir)?,
    };
    let sep = if dir.contains('\\') { "\\" } else { "/" };
    let base = dir.trim_end_matches(['\\', '/']);
    let g0 = entries.len();
    // [path under the folder, size, mtime, in the cloud only (1), title of a .txt file]
    let mut rows = Vec::with_capacity(list.len());
    let mut need: Vec<(usize, String, String)> = vec![]; // (row, disk path, key of the remembered title)
    {
        let t = titles(data_dir).lock();
        for e in &list {
            let (rel, size, mtime, cloud) = (e.p.as_str(), e.size, e.mtime, e.cloud);
            let mut title = Value::Null;
            if rel.to_lowercase().ends_with(".txt") {
                let disk = format!("{base}{sep}{}", rel.split('/').collect::<Vec<_>>().join(sep));
                let key = format!("{disk}|{size}|{mtime}");
                if let Some(x) = t.map.get(&key) {
                    title = json!(x);
                } else if cloud {
                    title = json!(""); // not downloaded: not read now (and not remembered)
                } else {
                    need.push((rows.len(), disk, key));
                }
            }
            entries.push(Arc::new(Entry { path: format!("{root}/{rel}"), title: title.as_str().unwrap_or("").to_string(), aliases: vec![], work: String::new(), base: String::new(), pack: String::new(), edition: None, fixed: false }));
            rows.push(json!([rel, size, mtime, cloud as u8, title]));
        }
    }
    if !need.is_empty() {
        let heads = fsx::heads(need.iter().map(|x| x.1.clone()).collect(), 1500);
        let mut t = titles(data_dir).lock();
        for (k, (i, _, key)) in need.into_iter().enumerate() {
            let title = heads.get(k).and_then(|h| h.as_deref()).map(title_of_head).unwrap_or_default();
            // made a moment ago and named by no one else yet
            if let Some(e) = Arc::get_mut(&mut entries[g0 + i]) {
                e.title = title.clone();
            }
            rows[i][4] = json!(title);
            if heads.get(k).is_some_and(|h| h.is_some()) {
                t.map.insert(key, title);
                t.changed = true;
            }
        }
    }
    // the names the user gave: the book is known by them, and by its own name as an old one
    if named.len() >= 2 {
        let at: HashMap<&str, usize> = rows.iter().enumerate().filter_map(|(i, r)| Some((r[0].as_str()?, i))).collect();
        for [rel, name] in named.as_chunks::<2>().0 {
            let (Some(&i), name) = (at.get(rel.as_str()), name.trim()) else { continue };
            if name.is_empty() {
                continue;
            }
            if let Some(e) = Arc::get_mut(&mut entries[g0 + i]) {
                let own = if e.title.is_empty() { file_stem(rel) } else { std::mem::take(&mut e.title) };
                if own != name && !own.is_empty() {
                    e.aliases.push(own);
                }
                e.title = name.to_string();
            }
        }
    }
    Ok(json!({ "g0": g0, "rows": rows }))
}

/// a file's name without its folders and its ending
fn file_stem(rel: &str) -> String {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    name.rsplit_once('.').map_or(name, |(a, _)| a).to_string()
}

/// a pack root's books, kept while the packs are unchanged: compact rows for the window, and the entries
struct PackRoot {
    rows: Packed,
    entries: Vec<Arc<Entry>>,
    packs: Value,
    cats: Value,
    errors: Value,
}

fn pack_kept() -> &'static Mutex<Option<(String, Arc<PackRoot>)>> {
    static C: OnceLock<Mutex<Option<(String, Arc<PackRoot>)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(None))
}

/// The library's own order of the packs' books, for whoever lists the library outside the window (ai/mod.rs):
/// the place among its siblings of every folder ("folder/folder", as the books' paths write it) and of every
/// book (by its path), and the packs' names by their ids.
pub(crate) struct PackOrder {
    pub folders: HashMap<String, i64>,
    pub books: HashMap<String, i64>,
    pub names: HashMap<String, String>,
}
/// Of a pack book's row only its path (element 0) and its place among its siblings (element 8).
struct RowPlace(String, i64);
impl<'de> serde::Deserialize<'de> for RowPlace {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<RowPlace, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = RowPlace;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a book's row")
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut s: A) -> std::result::Result<RowPlace, A::Error> {
                use serde::de::IgnoredAny;
                let path = s.next_element::<String>()?.unwrap_or_default();
                for _ in 1..8 {
                    s.next_element::<IgnoredAny>()?;
                }
                let ord = s.next_element::<Option<i64>>()?.flatten().unwrap_or(i64::MAX);
                while s.next_element::<IgnoredAny>()?.is_some() {}
                Ok(RowPlace(path, ord))
            }
        }
        d.deserialize_seq(V)
    }
}
pub(crate) fn pack_order() -> Option<PackOrder> {
    let kept = pack_kept().lock().as_ref().map(|(_, v)| v.clone())?;
    let mut folders = HashMap::new();
    for c in kept.cats.as_array().into_iter().flatten() {
        let path: Vec<String> = c["path"].as_array().into_iter().flatten().map(|s| safe_seg(s.as_str().unwrap_or(""))).collect();
        folders.insert(path.join("/"), c["ord"].as_i64().unwrap_or(i64::MAX));
    }
    // (a library's rows as a tree of values are ~55 MB, and this runs at every sync of the search's books)
    let books = kept.rows.read::<Vec<RowPlace>>()?.into_iter().map(|r| (r.0, r.1)).collect();
    let names = kept.packs.as_array().into_iter().flatten().filter_map(|p| Some((p["meta"]["id"].as_str()?.to_string(), p["meta"]["name"].as_str().unwrap_or("").to_string()))).collect();
    Some(PackOrder { folders, books, names })
}

/// The books that a pack's book is shown in place of with the setting on: the one it is a more exact text of,
/// or those it is the whole of.
pub(crate) fn replaced_by(b: &Value) -> impl Iterator<Item = &str> {
    b["replaces"].as_str().into_iter().chain(b["replaces_all"].as_array().into_iter().flatten().filter_map(|w| w.as_str()))
}

/// The root and its rows (just made, or read back from the kept ones).
fn pack_root(root: &str, paths: &[String], exact: bool) -> Result<(Arc<PackRoot>, Value)> {
    let c = pack_kept();
    let key = format!("{root}\n{exact}\n{}\n{}", crate::locks::turn(), pack_key(paths));
    let kept = c.lock().as_ref().filter(|(k, _)| *k == key).map(|(_, v)| v.clone());
    if let Some(v) = kept {
        let rows = v.rows.get();
        return Ok((v, rows));
    }
    let cat = crate::okpack::catalog(paths)?;
    let mut used: HashSet<String> = HashSet::new();
    let books = cat["books"].as_array().map(|v| v.as_slice()).unwrap_or(&[]);
    let mut rows = Vec::with_capacity(books.len());
    // the books the rows are of, for the entries (made after the rows, see below)
    let mut of: Vec<&Value> = Vec::with_capacity(books.len());
    // a more exact text of another installed book (`replaces`): never listed, and served in that book's
    // place when the setting is on
    let works: HashSet<&str> = books.iter().filter_map(|b| b["work"].as_str()).collect();
    let mut better: HashMap<&str, &Value> = HashMap::new();
    for b in books {
        if let Some(w) = b["replaces"].as_str().filter(|w| works.contains(w)) {
            better.insert(w, b);
        }
    }
    // a book that is the whole of others (`replaces_all`): it or they, by the setting, never both
    let mut parts: HashSet<&str> = HashSet::new();
    for b in books {
        parts.extend(b["replaces_all"].as_array().into_iter().flatten().filter_map(|w| w.as_str()).filter(|w| works.contains(w)));
    }
    for b in books {
        if b["replaces"].as_str().is_some_and(|w| better.contains_key(w)) {
            continue;
        }
        let whole = b["replaces_all"].as_array().is_some_and(|l| l.iter().any(|w| w.as_str().is_some_and(|w| works.contains(w))));
        if (whole && !exact) || (exact && b["work"].as_str().is_some_and(|w| parts.contains(w))) {
            continue;
        }
        let served = if exact { b["work"].as_str().and_then(|w| better.get(w)).copied().unwrap_or(b) } else { b };
        let title = b["title"].as_str().unwrap_or("");
        let mut p = String::from(root);
        for seg in b["path"].as_array().into_iter().flatten() {
            p.push('/');
            p.push_str(&safe_seg(seg.as_str().unwrap_or("")));
        }
        p.push('/');
        p.push_str(&safe_seg(title));
        if used.contains(&p) {
            p = format!("{p} ({})", b["id"]);
        }
        used.insert(p.clone());
        let authors: Vec<&str> = b["authors"].as_array().into_iter().flatten().filter_map(|x| x.as_str()).collect();
        let path = format!("{p}.txt");
        let mut alts = b.get("alts").filter(|a| a.as_array().is_some_and(|a| !a.is_empty())).cloned().unwrap_or(Value::Null);
        // a book served with another pack's text is still this pack's book (the window's pools: `libShown`)
        if !std::ptr::eq(served, b) {
            let mut a = alts.as_array().cloned().unwrap_or_default();
            a.push(json!({ "pack": b["pack"], "id": b["id"], "title": b["title"] }));
            alts = Value::Array(a);
        }
        // [path, title, lines, author, pack, id, work, hash, ord, first category, alts, source, license, own file {mime, size}, edition]
        let s = served;
        let mut row = json!([path, title, s["lines"].as_i64().unwrap_or(0), authors.join(", "), s["pack"], s["id"], s["work"], s["hash"], b["ord"], b["path"].get(0).cloned().unwrap_or(Value::Null), alts, s["source"], s["license"]]);
        let r = row.as_array_mut().expect("an array");
        if let Some(f) = s.get("file") {
            r.push(f.clone());
        }
        // one of several editions of a title in one folder (okorder's "edition"): {name, first}
        if let Some(e) = b.get("edition") {
            if r.len() < 14 {
                r.push(Value::Null);
            }
            r.push(e.clone());
        }
        rows.push(row);
        of.push(b);
    }
    // the entries are kept and the rows are not: made in a pass of their own they lie together in the memory,
    // not between the rows (where each would be left alone in the middle of freed memory)
    let entries: Vec<Arc<Entry>> = rows
        .iter()
        .zip(&of)
        .map(|(row, b)| {
            let aliases: Vec<String> = b["aliases"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
            let s = |k: &str| b[k].as_str().unwrap_or("").to_string();
            let edition = b.get("edition").map(|e| e["first"].as_bool().unwrap_or(false));
            Arc::new(Entry {
                path: row[0].as_str().unwrap_or("").to_string(),
                title: row[1].as_str().unwrap_or("").to_string(),
                aliases,
                work: s("work"),
                base: s("base"),
                pack: b["pack"].as_u64().and_then(|n| cat["packs"][n as usize]["meta"]["id"].as_str()).unwrap_or("").to_string(),
                edition,
                fixed: b["pack"].as_u64().is_some_and(|n| cat["packs"][n as usize]["meta"][crate::bases::KEY] == crate::bases::EXPLICIT),
            })
        })
        .collect();
    let rows = Value::Array(rows);
    let v = Arc::new(PackRoot { rows: Packed::of(&rows), entries, packs: cat["packs"].clone(), cats: cat["cats"].clone(), errors: cat["errors"].clone() });
    *c.lock() = Some((key, v.clone()));
    Ok((v, rows))
}

fn scan_packs(root: &str, paths: Vec<String>, exact: bool, entries: &mut Vec<Arc<Entry>>) -> Result<Value> {
    let (pr, rows) = pack_root(root, &paths, exact)?;
    let g0 = entries.len();
    entries.extend(pr.entries.iter().cloned());
    Ok(json!({ "g0": g0, "rows": rows, "packs": pr.packs, "cats": pr.cats, "errors": pr.errors }))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LibLinksArgs"))]
pub struct LinksArgs {
    /// The scan whose books `gs` names by number (`lib_scan`'s answer), with the window's id of each in `ids`.
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    scan: Option<u64>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    gs: Option<Vec<u64>>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    ids: Option<Vec<i64>>,
    /// The books in full, when they are not all of one scan.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    files: Option<Vec<FileIn>>,
    /// The Otzaria links folder, or the installed packs as their source (`@packs` …), when the library has links.
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    otz: Option<String>,
}

/// `lib_links`: which books are editions, commentaries and translations of which (the reader's buildLinks,
/// crate::library::links_of).
pub(crate) fn lib_links(data_dir: &Path, a: LinksArgs) -> Result<Untyped> {
    use std::hash::Hash;
    // with the Otzaria links folder: which of its commentaries go on which books
    // (of the packs' links only the pairs otz_candidates keeps: the window's summary, a small part of them)
    let otz = a.otz.as_deref().and_then(|p| if crate::packlinks::is_packs(p) { crate::packlinks::summary_for_window(p).ok() } else { crate::otzlinks::summary(p, &data_dir.join("otzlinks.sqlite")).ok() });
    let pairs = otz.as_ref().and_then(|s| s.get("pairs"));
    // the kept answer is known by the summary's own version, never by writing its rows out again
    let ver = otz.as_ref().map(|s| json!([s["built"], s["files"], s["links"], s["pairs"].as_array().map_or(0, |p| p.len())]).to_string());
    // books of a scan are known by the scan's content and their short lists, without making the whole input first
    let by_num = a.scan.and_then(|n| Some((content(n)?, get(n)?, a.gs.as_ref()?, a.ids.as_ref()?)));
    let mut files = a.files;
    if by_num.is_none() && files.is_none() {
        anyhow::bail!("חסר הפרמטר files");
    }
    let mut h = hasher("links");
    ver.hash(&mut h);
    match &by_num {
        Some((c, _, gs, ids)) => (c, gs, ids).hash(&mut h),
        None => files.hash(&mut h),
    }
    let mut make = Some(|| match &by_num {
        Some((_, sc, gs, ids)) => links_files(sc, gs, ids),
        None => files.take().unwrap_or_default(),
    });
    let (v, key, hit) = memo_k(h, || crate::library::links_of((make.take().expect("once"))(), pairs))?;
    // the library's names (for resolving references) are this answer's, also when it was kept from before
    match make.take() {
        Some(make) if hit => crate::library::recall_known(key, &v, make),
        _ => crate::library::keep_known(key),
    }
    Ok(Untyped(v))
}

/// The input of `lib_links` from a scan: the books numbered `gs`, each with the window's id of it.
fn links_files(sc: &[Arc<Entry>], gs: &[u64], ids: &[i64]) -> Vec<FileIn> {
    let sel: Vec<(&Entry, i64)> = gs.iter().zip(ids).filter_map(|(g, id)| Some((&**sc.get(*g as usize)?, *id))).collect();
    // a book whose base the library's order names (okorder `base`) gets that book's id, when it is in the list
    let by_work: HashMap<&str, i64> = if sel.iter().any(|(e, _)| !e.base.is_empty()) { sel.iter().filter(|(e, _)| !e.work.is_empty()).map(|(e, id)| (e.work.as_str(), *id)).collect() } else { HashMap::new() };
    sel.iter()
        .map(|(e, id)| FileIn {
            id: *id,
            path: e.path.clone(),
            name: None,
            title: e.title.clone(),
            aliases: e.aliases.clone(),
            base: by_work.get(e.base.as_str()).filter(|_| !e.base.is_empty()).copied(),
            pool: Some(e.pack.clone()).filter(|p| !p.is_empty()),
            edition: e.edition,
            fixed: e.fixed,
        })
        .collect()
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LibDatesArgs"))]
pub struct DatesArgs<'a> {
    /// The scan whose books `rows` names by number (`lib_scan`'s answer).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    scan: Option<u64>,
    /// A row a book: [its number, its label, its title, the place of its commentaries' folder or -1, the title
    /// of the book it comments on]. Read where they are in the request.
    #[serde(borrow, default)]
    #[cfg_attr(test, ts(optional))]
    rows: Option<Vec<(u64, &'a str, &'a str, i64, Option<&'a str>)>>,
    /// The books in full, when they are not all of one scan.
    #[serde(borrow, default)]
    #[cfg_attr(test, ts(optional))]
    files: Option<Vec<DateFile<'a>>>,
}

/// `lib_dates`: for every book, [its date or null, Otzaria's record or null] (crate::bookmeta).
pub(crate) fn lib_dates(_: &Path, a: DatesArgs) -> Result<Untyped> {
    use std::hash::Hash;
    let by_num = a.scan.and_then(|n| Some((content(n)?, get(n)?, a.rows.as_ref()?)));
    let mut h = hasher("dates");
    match &by_num {
        Some((c, _, rows)) => (c, rows).hash(&mut h),
        None => a.files.hash(&mut h),
    }
    let (v, _, _) = memo_k(h, || {
        Ok(match &by_num {
            // a book's name and folders are its path's, in the scan
            Some((_, sc, rows)) => crate::bookmeta::dates(rows.iter().filter_map(|&(g, label, title, comm_root, target)| {
                let e = sc.get(g as usize)?;
                let mut parts: Vec<&str> = e.path.split('/').collect();
                let file = parts.pop().unwrap_or("");
                let name = match file.rfind('.') {
                    Some(i) if i + 1 < file.len() => &file[..i],
                    _ => file,
                };
                Some(DateFile { label: Some(label), name: Some(name), title: Some(title), dirs: Some(parts), comm_root: Some(comm_root), target })
            })),
            None => crate::bookmeta::dates(a.files.unwrap_or_default().into_iter()),
        })
    })?;
    Ok(Untyped(v))
}

type Hasher = std::collections::hash_map::DefaultHasher;
/// The start of the key of a kept answer: its kind; the command adds what it was asked.
fn hasher(kind: &str) -> Hasher {
    use std::hash::Hash;
    let mut h = Hasher::new();
    kind.hash(&mut h);
    h
}

/// The answer of `lib_links` / `lib_dates` for the same books is kept (a rescan of an unchanged library,
/// another window): the last few answers, by a hash of what was asked (`asked`). Answers the value, its key
/// and whether it was kept from before.
fn memo_k(asked: Hasher, f: impl FnOnce() -> Result<Value>) -> Result<(Value, u64, bool)> {
    use std::hash::Hasher as _;
    static M: OnceLock<Mutex<Vec<(u64, Arc<Packed>)>>> = OnceLock::new();
    let m = M.get_or_init(|| Mutex::new(vec![]));
    let key = asked.finish();
    let kept = m.lock().iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone());
    if let Some(v) = kept {
        return Ok((v.get(), key, true));
    }
    let v = f()?;
    let mut l = m.lock();
    l.push((key, Arc::new(Packed::of(&v))));
    if l.len() > 8 {
        l.remove(0);
    }
    Ok((v, key, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `lib_scan` as the window sends it.
    fn scan(data_dir: &Path, a: &Value) -> Value {
        crate::contract::run(lib_scan, data_dir, a).unwrap()
    }

    /// The engine keeps only the last few scans, and the tests run side by side: a test that asks for its scan again
    /// holds this for as long as it runs, so the scans of the other tests never push its own out.
    fn alone() -> parking_lot::MutexGuard<'static, ()> {
        static ONE: Mutex<()> = Mutex::new(());
        ONE.lock()
    }

    #[test]
    fn a_kept_value_comes_back_as_it_was() {
        let v = json!({ "rows": [["חבילות/תנ\"ך/בראשית.txt", "בְּרֵאשִׁית", 1533, "", 0, 7, null, { "mime": "application/pdf", "size": 12345678901u64 }], []], "g0": 0, "ב": [true, false, -3] });
        let p = Packed::of(&v);
        assert_eq!(p.get(), v);
        assert_eq!(p.get().to_string(), v.to_string(), "the keys keep their order");
    }

    #[test]
    fn a_scan_of_an_unchanged_library_shares_the_books_of_the_one_before() {
        let _alone = alone();
        let list = |last: &str| {
            vec![
                Entry { path: "שורש/א.txt".into(), title: "א".into(), aliases: vec![], work: String::new(), base: String::new(), pack: String::new(), edition: None, fixed: false },
                Entry { path: format!("שורש/{last}.txt"), title: last.into(), aliases: vec!["שם ישן".into()], work: String::new(), base: String::new(), pack: String::new(), edition: None, fixed: false },
            ]
        };
        let list = |last: &str| list(last).into_iter().map(Arc::new).collect::<Vec<_>>();
        let (a, b, c) = (keep(list("ב")), keep(list("ב")), keep(list("ג")));
        assert!(Arc::ptr_eq(&get(a).unwrap(), &get(b).unwrap()));
        assert!(!Arc::ptr_eq(&get(a).unwrap(), &get(c).unwrap()));
        assert_eq!(get(c).unwrap()[1].title, "ג");
    }

    #[test]
    fn titles_and_paths_like_the_reader() {
        let _alone = alone();
        assert_eq!(safe_seg("  a/b \\ c  "), "a∕b ∕ c");
        assert_eq!(safe_seg("   "), "ללא שם");
        assert_eq!(title_of_head("x<H1 class=\"t\">ספר <b>טוב</b> </h1>y"), "ספר טוב");
        assert_eq!(title_of_head("בלי כותרת"), "");
        let base = std::env::temp_dir().join(format!("ok-libscan-{}", std::process::id()));
        let lib = base.join("lib");
        std::fs::create_dir_all(lib.join("תנך")).unwrap();
        std::fs::create_dir_all(lib.join(".git")).unwrap();
        std::fs::write(lib.join("תנך").join("בראשית.txt"), "<h1>ספר בראשית</h1>\nא").unwrap();
        std::fs::write(lib.join("הערות.docx"), "x").unwrap();
        std::fs::write(lib.join(".git").join("x.txt"), "x").unwrap();
        let data = base.join("data");
        std::fs::create_dir_all(&data).unwrap();
        let r = scan(&data, &json!({ "roots": [{ "name": "שלי", "kind": "dir", "path": lib.to_string_lossy() }] }));
        let rows = r["roots"][0]["rows"].as_array().unwrap();
        let mut got: Vec<(String, Value)> = rows.iter().map(|e| (e[0].as_str().unwrap().to_string(), e[4].clone())).collect();
        got.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(got, vec![("הערות.docx".to_string(), Value::Null), ("תנך/בראשית.txt".to_string(), json!("ספר בראשית"))]);
        // the title is remembered between starts
        assert!(std::fs::read_to_string(data.join("titles.json")).unwrap().contains("ספר בראשית"));
        // the next steps get the books by number
        let n = r["scan"].as_u64().unwrap();
        let g = r["roots"][0]["g0"].as_u64().unwrap() + rows.iter().position(|e| e[0] == "תנך/בראשית.txt").unwrap() as u64;
        let f = links_files(&get(n).unwrap(), &[g], &[7]);
        assert_eq!((f.len(), f[0].id, f[0].path.as_str(), f[0].title.as_str(), f[0].base), (1, 7, "שלי/תנך/בראשית.txt", "ספר בראשית", None));
        // a name the user gave a book: the engine knows the book by it, and by its own name as an old one;
        // a file with no title of its own is known by its file's name
        let r2 = scan(&data, &json!({ "roots": [{ "name": "שלי", "kind": "dir", "path": lib.to_string_lossy(), "named": ["תנך/בראשית.txt", "חומש ראשון", "הערות.docx", "הערות שלי", "אין כזה.txt", "x", 5] }] }));
        let n2 = r2["scan"].as_u64().unwrap();
        let rows2 = r2["roots"][0]["rows"].as_array().unwrap();
        let at = |rel: &str| r2["roots"][0]["g0"].as_u64().unwrap() + rows2.iter().position(|e| e[0] == rel).unwrap() as u64;
        let f2 = links_files(&get(n2).unwrap(), &[at("תנך/בראשית.txt"), at("הערות.docx")], &[1, 2]);
        assert_eq!((f2[0].title.as_str(), f2[0].aliases.clone()), ("חומש ראשון", vec!["ספר בראשית".to_string()]));
        assert_eq!((f2[1].title.as_str(), f2[1].aliases.clone()), ("הערות שלי", vec!["הערות".to_string()]));
        // (the row still tells the file's own title)
        assert_eq!(rows2[at("תנך/בראשית.txt") as usize - r2["roots"][0]["g0"].as_u64().unwrap() as usize][4], json!("ספר בראשית"));
        // the dates of a book named by its number are those of the same book given in full (its name and
        // folders are its path's): Rashi, by the folder of the commentaries it is in
        let by_num = crate::contract::run(lib_dates, data.as_path(), &json!({ "scan": n, "rows": [[g, "", "ספר בראשית", 0, null]] })).unwrap();
        let full = crate::contract::run(lib_dates, data.as_path(), &json!({ "files": [{ "label": "", "name": "בראשית", "title": "ספר בראשית", "dirs": ["שלי", "תנך"], "commRoot": 0, "target": null }] })).unwrap();
        assert_eq!(by_num, full);
        assert_eq!(by_num.as_array().map(|l| l.len()), Some(1));
        // a scan the engine no longer keeps, and no books in full: nothing to tie, said as an error
        assert!(crate::contract::run(lib_links, data.as_path(), &json!({ "scan": 0, "gs": [g], "ids": [7] })).is_err());
        let l = crate::contract::run(lib_links, data.as_path(), &json!({ "scan": n, "gs": [g], "ids": [7] })).unwrap();
        assert_eq!((l["n"].as_u64(), l["files"][0][0].as_str()), (Some(1), Some("ספר בראשית")), "{l}");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_more_exact_text_is_served_under_the_other_books_name() {
        let _alone = alone();
        use crate::okpack::{self, BookIn, PackMeta, Writer};
        let dir = tempfile::tempdir().unwrap();
        let mk = |name: &str, prio: i64, books: &[(&str, &str, &str)]| {
            let path = dir.path().join(format!("{name}.okpack"));
            let mut w = Writer::create(&path, PackMeta { id: name.into(), name: name.into(), priority: prio, ..Default::default() }).unwrap();
            for (work, title, text) in books {
                w.add(BookIn { work: work.to_string(), title: title.to_string(), category: vec!["מקרא".into()], lines: text.lines().map(String::from).collect(), ..Default::default() }).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let o = mk("o", 10, &[("o/rashi", "רש\"י על בראשית", "<h1>רש\"י</h1>\nישן"), ("o/ramban", "רמב\"ן על בראשית", "<h1>רמב\"ן</h1>\nרמבן")]);
        let e = mk("e", 20, &[("e/rashi", "רש״י על בראשית", "<h1>רש\"י</h1>\nמדויק"), ("e/only", "רבי יוסף קרא", "<h1>קרא</h1>\nקרא"), ("e/lost", "רלב״ג", "x")]);
        okpack::set_extra(&e, "e/rashi", "replaces", &json!("o/rashi")).unwrap();
        // the book it would replace is not installed: it stays a book of its own
        okpack::set_extra(&e, "e/lost", "replaces", &json!("o/nothing")).unwrap();
        let packs = json!([{ "path": o.to_string_lossy() }, { "path": e.to_string_lossy() }]);
        let rows = |exact: bool| {
            let r = scan(dir.path(), &json!({ "exact": exact, "roots": [{ "name": "ספרייה", "kind": "packs", "packs": packs }] }));
            r["roots"][0].clone()
        };
        for exact in [true, false] {
            let root = rows(exact);
            let r = root["rows"].as_array().unwrap();
            let titles: Vec<&str> = r.iter().map(|x| x[1].as_str().unwrap()).collect();
            assert_eq!(titles.len(), 4, "{titles:?}");
            assert!(!titles.contains(&"רש״י על בראשית") && titles.contains(&"רבי יוסף קרא") && titles.contains(&"רלב״ג"));
            let rashi = r.iter().find(|x| x[1] == "רש\"י על בראשית").unwrap();
            assert_eq!(rashi[6], if exact { "e/rashi" } else { "o/rashi" });
            assert_eq!(rashi[10].is_array(), exact, "the book's own pack stays among its places");
            let pack = root["packs"][rashi[4].as_u64().unwrap() as usize]["path"].as_str().unwrap();
            assert_eq!(okpack::book_text(pack, rashi[5].as_i64().unwrap()).unwrap().ends_with("מדויק"), exact);
        }
    }

    #[test]
    fn a_whole_book_is_listed_instead_of_its_parts() {
        let _alone = alone();
        use crate::okpack::{self, BookIn, PackMeta, Writer};
        let dir = tempfile::tempdir().unwrap();
        let mk = |name: &str, prio: i64, books: &[(&str, &str)]| {
            let path = dir.path().join(format!("{name}.okpack"));
            let mut w = Writer::create(&path, PackMeta { id: name.into(), name: name.into(), priority: prio, ..Default::default() }).unwrap();
            for (work, title) in books {
                w.add(BookIn { work: work.to_string(), title: title.to_string(), category: vec!["הלכה".into()], lines: vec![format!("<h1>{title}</h1>"), "טקסט".into()], ..Default::default() }).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let o = mk("o", 10, &[("o/1", "הספר חלק א"), ("o/2", "הספר חלק ב"), ("o/3", "ספר אחר")]);
        let e = mk("e", 20, &[("e/all", "הספר"), ("e/lost", "השלם")]);
        let fx = dir.path().join("fixes");
        std::fs::create_dir_all(&fx).unwrap();
        std::fs::write(fx.join("a.json"), r#"[{"work": "e/all", "replaces": ["o/1", "o/2"]}, {"work": "e/lost", "replaces": ["o/nothing"]}]"#).unwrap();
        let done = crate::fixes::apply_dir(&e, &fx).unwrap();
        assert!(done["missing"].as_array().unwrap().is_empty() && done["failed"].as_array().unwrap().is_empty(), "{done}");
        let titles = |exact: bool, packs: &[&std::path::PathBuf]| {
            let packs: Vec<Value> = packs.iter().map(|p| json!({ "path": p.to_string_lossy() })).collect();
            let r = scan(dir.path(), &json!({ "exact": exact, "roots": [{ "name": "ספרייה", "kind": "packs", "packs": packs }] }));
            let mut t: Vec<String> = r["roots"][0]["rows"].as_array().unwrap().iter().map(|x| x[1].as_str().unwrap().to_string()).collect();
            t.sort();
            t
        };
        assert_eq!(titles(true, &[&o, &e]), ["הספר", "השלם", "ספר אחר"]);
        assert_eq!(titles(false, &[&o, &e]), ["הספר חלק א", "הספר חלק ב", "השלם", "ספר אחר"]);
        // only one of the libraries installed: its own books, whatever the setting
        for exact in [true, false] {
            assert_eq!(titles(exact, &[&e]), ["הספר", "השלם"]);
            assert_eq!(titles(exact, &[&o]), ["הספר חלק א", "הספר חלק ב", "ספר אחר"]);
        }
        let _ = okpack::verify(&e.to_string_lossy()).unwrap();
        let (p, q) = (e.to_string_lossy().to_string(), o.to_string_lossy().to_string());
        assert_eq!(crate::about::book_about(&p, 1, &[q, p.clone()]).unwrap().instead_of.as_deref(), Some("o"));
    }

    #[test]
    fn a_commentary_whose_base_the_order_names_is_tied_to_that_very_book() {
        let _alone = alone();
        use crate::okpack::{self, BookIn, PackMeta, Writer};
        let dir = tempfile::tempdir().unwrap();
        let mk = |name: &str, prio: i64, books: &[(&str, &str, &[&str])]| {
            let path = dir.path().join(format!("{name}.okpack"));
            let mut w = Writer::create(&path, PackMeta { id: name.into(), name: name.into(), priority: prio, ..Default::default() }).unwrap();
            for (work, title, cat) in books {
                let lines = vec![format!("<h1>{title}</h1>"), "<h2>א</h2>".into(), "<h3>א</h3>".into(), "טקסט".into()];
                w.add(BookIn { work: work.to_string(), title: title.to_string(), category: cat.iter().map(|s| s.to_string()).collect(), lines, ..Default::default() }).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let o = mk("o", 10, &[("o/tos", "תוספתא שבת", &["תוספתא", "דפוס וילנא"])]);
        let c = mk("c", 40, &[("c/tos", "תוספתא שבת", &["תוספתא", "מהדורה אחרת"]), ("c/lib", "מסורת התוספתא תוספתא שבת", &["תוספתא", "מחברי זמננו", "ר' שאול ליברמן", "מסורת התוספתא"])]);
        okpack::set_extra(&c, "c/lib", "base", &json!("c/tos")).unwrap();
        let packs = json!([{ "path": o.to_string_lossy() }, { "path": c.to_string_lossy() }]);
        let r = scan(dir.path(), &json!({ "roots": [{ "name": "ספרייה", "kind": "packs", "packs": packs }] }));
        let rows = r["roots"][0]["rows"].as_array().unwrap().clone();
        let g0 = r["roots"][0]["g0"].as_u64().unwrap() as usize;
        let gs: Vec<usize> = (g0..g0 + rows.len()).collect();
        let out = crate::contract::run(lib_links, dir.path(), &json!({ "scan": r["scan"], "gs": gs, "ids": gs })).unwrap();
        let at = |work: &str| rows.iter().position(|x| x[6] == work).unwrap();
        let lib = &out["files"][at("c/lib")];
        assert_eq!(lib[5], json!(gs[at("c/tos")]), "{lib}");
        assert_eq!(lib[6], "comm");
        assert_eq!(lib[7], "מסורת התוספתא");
    }

    #[test]
    fn a_pack_whose_commentaries_are_a_list_is_not_matched_by_names() {
        let _alone = alone();
        use crate::okpack::{BookIn, PackMeta, Writer};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.okpack");
        let mut w = Writer::create(&path, PackMeta { id: "p".into(), name: "p".into(), ..Default::default() }).unwrap();
        for (title, cat) in [("בראשית", "תורה"), ("רש\"י על בראשית", "מפרשים"), ("דרשות פלוני על בראשית", "מפרשים")] {
            w.add(BookIn { work: title.into(), title: title.into(), category: vec!["מקרא".into(), cat.into()], lines: vec![format!("<h1>{title}</h1>"), "א".into()], ..Default::default() }).unwrap();
        }
        w.finish().unwrap();
        let roles = |path: &std::path::Path| {
            let r = scan(dir.path(), &json!({ "roots": [{ "name": "ספרייה", "kind": "packs", "packs": [{ "path": path.to_string_lossy() }] }] }));
            let rows = r["roots"][0]["rows"].as_array().unwrap().clone();
            let g0 = r["roots"][0]["g0"].as_u64().unwrap() as usize;
            let gs: Vec<usize> = (g0..g0 + rows.len()).collect();
            let out = crate::contract::run(lib_links, dir.path(), &json!({ "scan": r["scan"], "gs": gs, "ids": gs })).unwrap();
            ["רש\"י על בראשית", "דרשות פלוני על בראשית"].map(|w| out["files"][rows.iter().position(|x| x[6] == w).unwrap()][6].clone())
        };
        assert_eq!(roles(&path), [json!("comm"), json!("comm")], "no list: by the names");
        let listed = dir.path().join("listed.okpack");
        std::fs::copy(&path, &listed).unwrap();
        crate::bases::apply(&listed, &json!({ "books": { "רש\"י על בראשית": "בראשית" } })).unwrap();
        assert_eq!(roles(&listed), [json!("comm"), Value::Null]);
    }
}

#[cfg(test)]
mod row_tests {
    use super::*;

    #[test]
    fn a_rows_place_is_read_without_the_row() {
        let p = Packed::of(&serde_json::json!([["a/b", 1, null, [1, { "x": 2 }], 4, 5, 6, 7, 12, "more", {}], ["c", 1, 2, 3, 4, 5, 6, 7, null], ["d"]]));
        let got: Vec<(String, i64)> = p.read::<Vec<RowPlace>>().unwrap().into_iter().map(|r| (r.0, r.1)).collect();
        assert_eq!(got, [("a/b".to_string(), 12), ("c".to_string(), i64::MAX), ("d".to_string(), i64::MAX)]);
    }
}
