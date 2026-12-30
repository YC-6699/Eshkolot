//! The ready search index of a pack that came without one (a private library sent as a file): the program
//! builds it here, once, in the background — the very index `packtool index` makes where an open library is
//! built — and an export of the pack carries it (`packget::export`), so whoever imports the exported file can
//! search it at once. A pack whose manifest offers an index (the open libraries) gets that one by download
//! (`packget::start_index`), and is never built here.
//!
//! One build at a time; while a pack's index is built its books are not indexed one by one (`Corpus::hold`).
//! After an update the index stays: the books that changed are indexed here alone, as for any pack.

use crate::{corpus, okpack, platform};
use anyhow::{anyhow, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

/// Below this share of a pack's books, an index is built again by itself (the rest are indexed here one by one).
const REBUILD_BELOW: f64 = 0.7;

struct Build {
    id: String,
    done: AtomicU64,
    total: AtomicU64,
    stop: AtomicBool,
    /// waiting | running | ok | error | stopped
    state: Mutex<(String, Option<String>)>,
}

fn builds() -> &'static Mutex<HashMap<String, Arc<Build>>> {
    static B: OnceLock<Mutex<HashMap<String, Arc<Build>>>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(HashMap::new()))
}

/// one build at a time: the others wait for it
fn one_at_a_time() -> &'static Mutex<()> {
    static L: OnceLock<Mutex<()>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(()))
}

fn running(path: &str) -> bool {
    builds().lock().get(path).map(|b| matches!(b.state.lock().0.as_str(), "waiting" | "running")).unwrap_or(false)
}

/// Whether a pack gets its index by download with its updates (an open library: it has an `update_url`).
fn from_manifest(info: &okpack::PackInfo) -> bool {
    info.update_url.as_deref().is_some_and(|s| !s.trim().is_empty())
}

/// A build that was asked for: `waiting` for its turn, or `running` already.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PackIndexBuild"))]
pub struct Started {
    state: &'static str,
}

/// Builds the index of the pack `{path}` in the background (also when one is in use: then it is made anew).
pub fn start(data_dir: &Path, path: &str) -> Result<Started> {
    if path.is_empty() {
        return Err(anyhow!("חסר המאגר"));
    }
    let path = path.to_string();
    let info = okpack::version_info(Path::new(&path)).map_err(|_| anyhow!("המאגר פגום"))?;
    let id = info.id().to_string();
    if id.is_empty() {
        return Err(anyhow!("למאגר אין מזהה"));
    }
    if running(&path) {
        return Ok(Started { state: "running" });
    }
    let b = Arc::new(Build { id: id.clone(), done: 0.into(), total: 0.into(), stop: false.into(), state: Mutex::new(("waiting".into(), None)) });
    builds().lock().insert(path.clone(), b.clone());
    let c = corpus::get(data_dir)?;
    let _ = c.pack_cover(&path); // its catalog is read, so the books it holds are known while it is held
    c.hold(&id, true);
    let data = data_dir.to_path_buf();
    std::thread::Builder::new().name("pack-index".into()).spawn(move || {
        platform::background_thread();
        let _one = one_at_a_time().lock();
        let r = if b.stop.load(Ordering::SeqCst) {
            Err(anyhow!("stopped"))
        } else {
            *b.state.lock() = ("running".into(), None);
            corpus::build_pack_index_here(&data, Path::new(&path), &|d, t| {
                b.done.store(d, Ordering::Relaxed);
                b.total.store(t, Ordering::Relaxed);
                !b.stop.load(Ordering::SeqCst)
            })
        };
        // the books the new index holds are taken from it; the rest are indexed here. Done before the build is
        // reported finished, so whoever sees it finished finds the pack's books already taken from it.
        c.hold(&b.id, false);
        *b.state.lock() = match r {
            Ok(_) => ("ok".into(), None),
            Err(_) if b.stop.load(Ordering::SeqCst) => ("stopped".into(), None),
            Err(e) => ("error".into(), Some(format!("{e:#}"))),
        };
    })?;
    Ok(Started { state: "waiting" })
}

/// The pack files a command is about.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct OfPacks {
    pub packs: Vec<String>,
}

/// The packs whose index began to be built.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PackIndexEnsured"))]
pub struct Ensured {
    started: Vec<String>,
}

/// A pack and its ready search index.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PackIndexStatus"))]
pub struct Status {
    id: String,
    /// the pack's books, and how many of them the index was made from (as they are now)
    books: usize,
    covered: usize,
    /// a ready index of the pack is in use, and its version
    index: bool,
    version: Option<String>,
    /// the index's format is the one before this program's: it is searched more slowly until a new one comes
    old: bool,
    /// the index is of a version from before some of the pack's books were kept for Otzaria's own users, and holds
    /// their words: an export goes with the pack's own new index, or with none
    guarded: bool,
    path: String,
    /// the pack gets its index by download, with its updates: it is never built here
    manifest: bool,
    /// a build under way, or the last one that failed: `waiting`, `running`, `error`
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    error: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    done: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    total: Option<u64>,
}

/// The packs `{packs: [paths]}` that came without a ready index and have none here (or one that holds less than
/// most of their books) get one built, one after the other.
pub fn ensure(data_dir: &Path, a: &OfPacks) -> Result<Ensured> {
    let c = corpus::get(data_dir)?;
    let mut started = vec![];
    for p in a.packs.iter().map(String::as_str) {
        if running(p) || !crate::packget::is_ours(data_dir, Path::new(p)) {
            continue;
        }
        // one that failed is not tried again by itself (the user can, from the library places)
        if builds().lock().get(p).map(|b| b.state.lock().0 == "error").unwrap_or(false) {
            continue;
        }
        let Ok(info) = okpack::version_info(Path::new(p)) else { continue };
        if from_manifest(&info) {
            continue;
        }
        let Some(cov) = c.pack_cover(p) else { continue };
        // (an index of the format before is built anew: it is searched meanwhile, more slowly)
        let old = cov.format.is_some_and(|f| f < corpus::VERSION);
        if cov.books == 0 || (!old && cov.covered as f64 >= REBUILD_BELOW * cov.books as f64) {
            continue;
        }
        start(data_dir, p)?;
        started.push(p.to_string());
    }
    Ok(Ensured { started })
}

/// For each pack `{packs: [paths]}`: how far its ready index covers it, and a build under way (or the last
/// one that failed).
pub fn status(data_dir: &Path, a: &OfPacks) -> Result<Vec<Status>> {
    let c = corpus::get(data_dir)?;
    let mut out = vec![];
    for p in &a.packs {
        let Some(cov) = c.pack_cover(p) else { continue };
        let manifest = okpack::version_info(Path::new(p)).map(|i| from_manifest(&i)).unwrap_or(false);
        let mut v = Status {
            id: cov.id,
            books: cov.books,
            covered: cov.covered,
            index: cov.index,
            version: cov.version,
            old: cov.format.is_some_and(|f| f < corpus::VERSION),
            guarded: cov.guarded,
            path: p.clone(),
            manifest,
            state: None,
            error: None,
            done: None,
            total: None,
        };
        if let Some(b) = builds().lock().get(p) {
            let st = b.state.lock().clone();
            if st.0 != "ok" && st.0 != "stopped" {
                v.state = Some(st.0);
                v.error = Some(st.1);
                v.done = Some(b.done.load(Ordering::Relaxed));
                v.total = Some(b.total.load(Ordering::Relaxed));
            }
        }
        out.push(v);
    }
    Ok(out)
}

/// Stops a build of the pack `path` (it is removed, or replaced by another file).
pub fn cancel(path: &Path) {
    let k = path.to_string_lossy().to_string();
    if let Some(b) = builds().lock().get(&k) {
        b.stop.store(true, Ordering::SeqCst);
    }
}

// ---------------------------------------------------------------- inside an exported pack

/// The ready index rides inside an exported pack file in these tables (the program's own copy never holds them:
/// they are taken out when the file is imported). `books_hash` does not cover them, so the pack stays the same
/// pack for its updates.
const T_DATA: &str = "ready_index";
const T_INFO: &str = "ready_index_info";
const PART: usize = 16 * 1024 * 1024;

/// Puts a pack's ready index (its folder, `dir`) into a pack file being exported (`file`, the copy beside the
/// destination). `tmp` = a scratch file for the archive. `tick(bytes)` as it goes.
pub fn embed(dir: &Path, file: &Path, tmp: &Path, tick: &dyn Fn(u64)) -> Result<()> {
    let r = (|| -> Result<()> {
        corpus::pack_index_archive_at(dir, tmp, 3)?;
        let size = std::fs::metadata(tmp)?.len();
        let conn = rusqlite::Connection::open(file)?;
        conn.execute_batch(&format!(
            "PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
             DROP TABLE IF EXISTS {T_DATA}; DROP TABLE IF EXISTS {T_INFO};
             CREATE TABLE {T_DATA}(n INTEGER PRIMARY KEY, data BLOB NOT NULL);
             CREATE TABLE {T_INFO}(key TEXT PRIMARY KEY, value TEXT NOT NULL);"
        ))?;
        let tx = conn.unchecked_transaction()?;
        let mut f = std::fs::File::open(tmp)?;
        let mut buf = vec![0u8; PART];
        let mut n = 0i64;
        loop {
            let got = read_full(&mut f, &mut buf)?;
            if got == 0 {
                break;
            }
            tx.execute(&format!("INSERT INTO {T_DATA}(n, data) VALUES (?1, ?2)"), rusqlite::params![n, &buf[..got]])?;
            tick(got as u64);
            n += 1;
        }
        tx.execute(&format!("INSERT INTO {T_INFO}(key, value) VALUES ('size', ?1)"), rusqlite::params![size.to_string()])?;
        tx.execute(&format!("INSERT INTO {T_INFO}(key, value) VALUES ('corpus_version', ?1)"), rusqlite::params![corpus::VERSION.to_string()])?;
        tx.commit()?;
        Ok(())
    })();
    let _ = std::fs::remove_file(tmp);
    r
}

fn read_full(f: &mut std::fs::File, buf: &mut [u8]) -> Result<usize> {
    use std::io::Read;
    let mut got = 0;
    while got < buf.len() {
        let n = f.read(&mut buf[got..])?;
        if n == 0 {
            break;
        }
        got += n;
    }
    Ok(got)
}

/// Takes the ready index out of an imported pack file (the program's copy, before it is put in place): writes it
/// to `archive` and removes it from the file. → whether the file held one.
pub fn take_out(file: &Path, archive: &Path) -> Result<bool> {
    let conn = rusqlite::Connection::open(file)?;
    let has: i64 = conn.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1", rusqlite::params![T_DATA], |r| r.get(0))?;
    if has == 0 {
        return Ok(false);
    }
    let r = (|| -> Result<()> {
        use std::io::Write;
        let mut out = std::fs::File::create(archive)?;
        let mut st = conn.prepare(&format!("SELECT data FROM {T_DATA} ORDER BY n"))?;
        let mut rows = st.query([])?;
        while let Some(row) = rows.next()? {
            let b: Vec<u8> = row.get(0)?;
            out.write_all(&b)?;
        }
        out.sync_all()?;
        Ok(())
    })();
    if r.is_err() {
        let _ = std::fs::remove_file(archive);
    }
    conn.execute_batch(&format!("PRAGMA journal_mode = OFF; DROP TABLE IF EXISTS {T_DATA}; DROP TABLE IF EXISTS {T_INFO};"))?;
    r.map(|_| true)
}

/// Where an imported pack's index waits to be put to use
pub fn import_archive(data_dir: &Path, pack: &Path) -> PathBuf {
    let n = pack.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "pack".into());
    data_dir.join("corpus-packs").join(format!("{n}.import.okindex.tmp"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::{Duration, Instant};

    fn wait_job(job: u64) {
        let t0 = Instant::now();
        loop {
            let s = crate::packget::status(job).unwrap();
            match s.state.as_str() {
                "running" => {}
                "ok" => return,
                other => panic!("{other}: {:?}", s.error),
            }
            assert!(t0.elapsed() < Duration::from_secs(30), "job did not end");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn has_table(p: &Path, t: &str) -> bool {
        let c = rusqlite::Connection::open(p).unwrap();
        c.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1", [t], |r| r.get::<_, i64>(0)).unwrap() > 0
    }

    #[test]
    fn a_private_pack_gets_its_index_here_and_carries_it_when_exported() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("data");
        let packs = crate::packget::dir(&data);
        std::fs::create_dir_all(&packs).unwrap();
        let pack = packs.join("priv.okpack");
        let mut w = okpack::Writer::create(&pack, okpack::PackMeta { id: "priv".into(), name: "פרטי".into(), version: "1".into(), ..Default::default() }).unwrap();
        w.add(okpack::BookIn {
            work: "w1".into(), title: "ספר".into(), category: vec!["ק".into()], lines: vec!["<h1>ספר</h1>".into(), "<h2>פרק א</h2>".into(), "וְהָאָרֶץ הָיְתָה תֹהוּ".into()], ..Default::default()
        })
        .unwrap();
        w.add(okpack::BookIn { work: "w2".into(), title: "שני".into(), category: vec!["ק".into()], lines: vec!["<h1>שני</h1>".into(), "<h2>פרק ב</h2>".into(), "והארץ נתנה".into()], ..Default::default() }).unwrap();
        w.finish().unwrap();
        okpack::forget(&pack);
        let p = pack.to_string_lossy().to_string();
        let list = |pack: &Path| {
            let cat = okpack::open(&pack.to_string_lossy()).unwrap();
            json!({ "books": cat["books"].as_array().unwrap().iter().map(|b| json!({ "k": format!("pack/{}", b["title"].as_str().unwrap()), "pack": pack.to_string_lossy(), "id": b["id"], "h": b["hash"] })).collect::<Vec<_>>() })
        };
        let c = corpus::get(&data).unwrap();
        // no index yet: it is built, and meanwhile the pack's books wait for it (the reader reads them itself)
        let packs = OfPacks { packs: vec![p.clone()] };
        let st = status(&data, &packs).unwrap();
        assert_eq!((st[0].covered, st[0].books), (0, 2));
        let r = ensure(&data, &packs).unwrap();
        assert_eq!(r.started, std::slice::from_ref(&p));
        let s = c.sync(crate::contract::args(list(&pack).clone())).unwrap();
        assert_eq!(s["pending"], 0, "{s}");
        let t0 = Instant::now();
        loop {
            let st = status(&data, &packs).unwrap();
            if st[0].covered == 2 && st[0].state.is_none() {
                break;
            }
            assert!(t0.elapsed() < Duration::from_secs(30), "not built: {:?} {:?}", st[0].state, st[0].error);
            std::thread::sleep(Duration::from_millis(50));
        }
        // its books are taken from it, none indexed one by one; and it is not built again
        let s = c.status();
        assert_eq!(s["ok"], 2, "{s}");
        assert_eq!(s["skip"], json!([]), "{s}");
        assert_eq!(s["packs"][0]["covered"], 2, "{s}");
        assert!(ensure(&data, &packs).unwrap().started.is_empty());

        // exported: the file carries the index; the program's copy stays as it was
        let dest = tmp.path().join("out").join("פרטי 1.okpack");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        let r = crate::packget::export_start(&data, &p, &dest.to_string_lossy()).unwrap();
        assert!(r.index);
        wait_job(r.job);
        assert!(has_table(&dest, T_DATA));
        assert!(!has_table(&pack, T_DATA));
        assert_eq!(okpack::version_info(&dest).unwrap().books_hash, okpack::version_info(&pack).unwrap().books_hash);

        // imported on another computer: ready to search at once, nothing to build or index there
        let data2 = tmp.path().join("data2");
        std::fs::create_dir_all(&data2).unwrap();
        let r = crate::packget::import_start(&data2, &dest.to_string_lossy(), None).unwrap();
        wait_job(r.job.unwrap());
        let out = PathBuf::from(&r.out);
        assert!(!has_table(&out, T_DATA), "the copy keeps no index inside");
        assert!(has_table(&dest, T_DATA), "the user's file is only read");
        let o = out.to_string_lossy().to_string();
        let packs2 = OfPacks { packs: vec![o] };
        assert_eq!(status(&data2, &packs2).unwrap()[0].covered, 2);
        assert!(ensure(&data2, &packs2).unwrap().started.is_empty());
        let c2 = corpus::get(&data2).unwrap();
        let s = c2.sync(crate::contract::args(list(&out).clone())).unwrap();
        assert_eq!(s["pending"], 0, "{s}");
        assert_eq!(s["ok"], 2, "{s}");
        let q: crate::rsearch::QueryIn = crate::contract::args(json!({ "mode": "basic", "terms": [{ "text": "הארץ", "pre": true, "plene": true, "suf": false }] }));
        let (found, books) = c2.found_books(&q, &[]).unwrap();
        assert_eq!(books.len(), 2, "{books:?}");
        let want: Vec<corpus::RowsWant> = books.iter().map(|k| corpus::RowsWant::all(k, 10)).collect();
        assert_eq!(c2.rows(&found, &want).unwrap().rows.len(), 2);

        // a library removed from the program takes its index with it
        let dirs = |d: &Path| std::fs::read_dir(d.join("corpus-packs")).unwrap().flatten().filter(|e| e.path().is_dir()).count();
        assert_eq!(dirs(&data), 1);
        crate::packget::remove(&data, &p).unwrap();
        assert_eq!(dirs(&data), 0);
        assert!(c.pack_index_dir("priv").is_none());
    }
}
