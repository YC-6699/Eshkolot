//! The search engine: settings, index, background indexer, folder watcher, search.

use crate::extract::{self, Status};
use crate::query::{self, Highlight, Node};
use crate::schema::{self, Fields};
use crate::snippet;
use anyhow::{anyhow, Context, Result};
use crossbeam_channel::{unbounded, Receiver, Sender};
use parking_lot::{Mutex, RwLock};
use rayon::prelude::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::ops::Bound;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tantivy::collector::{Count, TopDocs};
use tantivy::query::{AllQuery, BooleanQuery, BoostQuery, Occur, PhraseQuery, Query, RangeQuery, RegexQuery, TermQuery};
use tantivy::schema::{IndexRecordOption, Value};
use tantivy::{doc, DocAddress, Index, IndexReader, IndexWriter, ReloadPolicy, TantivyDocument, Term};

const INDEX_VERSION: u32 = 1;
/// Files above this size are read one at a time (a big PDF can take several times its size in memory).
const ALONE_BYTES: u64 = 16 * 1024 * 1024;
/// Some parsers go very deep on unusual files; a stack overflow would close the whole program.
const BIG_STACK: usize = 512 * 1024 * 1024;
/// Status of a file that closed the program while it was read (it is not read again until it changes).
pub const CRASH_STATUS: &str = "error: הקובץ גרם לסגירת התוכנה ולכן דולג";

/// The threads that read small files: few, each with a large stack.
fn extract_pool() -> &'static rayon::ThreadPool {
    static P: std::sync::OnceLock<rayon::ThreadPool> = std::sync::OnceLock::new();
    P.get_or_init(|| {
        let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 6);
        rayon::ThreadPoolBuilder::new().num_threads(n).stack_size(64 * 1024 * 1024).thread_name(|i| format!("extract-{i}")).start_handler(|_| crate::platform::background_thread()).build().expect("thread pool")
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Root {
    pub path: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Settings {
    #[serde(default)]
    pub roots: Vec<Root>,
    #[serde(default = "yes")]
    pub prefixes: bool,
    #[serde(default)]
    pub ocr: bool,
    #[serde(default = "yes")]
    pub watch: bool,
    /// free-form UI preferences (theme, font size …) kept by the front end
    #[serde(default)]
    #[cfg_attr(test, ts(type = "any"))]
    pub ui: serde_json::Value,
}
fn yes() -> bool {
    true
}
impl Default for Settings {
    fn default() -> Self {
        Settings { roots: vec![], prefixes: true, ocr: false, watch: true, ui: serde_json::json!({}) }
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Progress {
    pub running: bool,
    pub phase: String,
    pub total: usize,
    pub done: usize,
    pub current: String,
    pub errors: usize,
    pub indexed_files: usize,
    pub last_finished: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchOpts {
    pub q: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub prefixes: Option<bool>,
    /// all plain words within this many words of each other
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub near: Option<u32>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub roots: Vec<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub exts: Vec<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub from: Option<i64>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub to: Option<i64>,
    /// "rel" | "name" | "date" | "date_asc"
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub sort: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub offset: usize,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub limit: usize,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub names_only: bool,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Hit {
    pub path: String,
    pub name: String,
    pub root: String,
    pub dir: String,
    pub ext: String,
    pub mtime: i64,
    pub size: u64,
    pub status: String,
    pub score: f32,
    pub snippet: String,
    pub matches: usize,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchResult {
    pub total: usize,
    pub hits: Vec<Hit>,
    pub took_ms: u128,
    pub highlight: Highlight,
    pub prefixes: bool,
    pub error: Option<String>,
}

enum Job {
    Scan,
    Paths(Vec<PathBuf>),
    Shutdown,
}

pub struct Engine {
    pub data_dir: PathBuf,
    #[allow(dead_code)]
    index: Index,
    reader: IndexReader,
    writer: Mutex<IndexWriter<TantivyDocument>>,
    f: Fields,
    db: Mutex<Connection>,
    settings: RwLock<Settings>,
    progress: Mutex<Progress>,
    cancel: AtomicBool,
    jobs: Sender<Job>,
    pub guard: crate::guard::Guard,
    watcher: Mutex<Option<notify_debouncer_full::Debouncer<notify_debouncer_full::notify::RecommendedWatcher, notify_debouncer_full::RecommendedCache>>>,
}

pub fn now_s() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}
fn mtime_of(m: &std::fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0)
}

impl Engine {
    pub fn open(data_dir: &Path) -> Result<Arc<Engine>> {
        std::fs::create_dir_all(data_dir)?;
        let _ = crate::booktext::OCR_DIR.set(data_dir.join("ocr"));
        // the libraries were moved to another drive (nothing holds them now)
        crate::place::finish(data_dir);
        // updates of book packs that could not take the old pack's place last time (nothing holds them now)
        crate::okpack::finish_pending(&crate::packget::dir(data_dir));
        // the locked books that Otzaria's library on this computer opened (locks.rs)
        crate::locks::refresh(data_dir);
        // the user connected an AI program: the tools it asks for are answered from now on (ai/mod.rs)
        if crate::ai::is_on(data_dir) {
            let _ = crate::ai::host_start(data_dir);
        }
        let idx_dir = data_dir.join("index");
        // a new index format means a fresh index; the file list is reset with it
        let ver_file = data_dir.join("index.version");
        let ver_ok = std::fs::read_to_string(&ver_file).map(|s| s.trim() == INDEX_VERSION.to_string()).unwrap_or(false);
        if !ver_ok && idx_dir.exists() {
            let _ = std::fs::remove_dir_all(&idx_dir);
            let _ = std::fs::remove_file(data_dir.join("state.db"));
        }
        std::fs::create_dir_all(&idx_dir)?;
        let (sch, f) = schema::schema();
        let dir = tantivy::directory::MmapDirectory::open(&idx_dir).map_err(|e| anyhow!("{e}"))?;
        let index = Index::open_or_create(dir, sch)?;
        schema::register(&index);
        std::fs::write(&ver_file, INDEX_VERSION.to_string())?;
        let reader = index.reader_builder().reload_policy(ReloadPolicy::OnCommitWithDelay).try_into()?;
        let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 4);
        let writer = index.writer_with_num_threads(threads, 64 * 1024 * 1024 * threads)?;

        let db = Connection::open(data_dir.join("state.db"))?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, root TEXT, mtime INTEGER, size INTEGER, status TEXT, pages INTEGER, chars INTEGER, at INTEGER);
             CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY, q TEXT, opts TEXT, t INTEGER);
             CREATE TABLE IF NOT EXISTS favorites(path TEXT PRIMARY KEY, t INTEGER);
             CREATE TABLE IF NOT EXISTS recent(path TEXT PRIMARY KEY, t INTEGER);
             CREATE TABLE IF NOT EXISTS suspect(path TEXT PRIMARY KEY, t INTEGER);",
        )?;
        // the program was closed in the middle of something: never let the same file do it again
        let guard = crate::guard::Guard::new(data_dir);
        let crash = guard.start();
        if crash.happened && !crash.items.is_empty() {
            let idx: Vec<&String> = crash.items.iter().filter(|(w, _)| w == "index").map(|(_, i)| i).collect();
            if idx.len() == 1 {
                // the one file that was being read: listed as faulty, not read again until it changes
                let p = idx[0];
                if let Ok(m) = std::fs::metadata(p) {
                    db.execute("INSERT OR REPLACE INTO files(path, root, mtime, size, status, pages, chars, at) VALUES (?1,'',?2,?3,?4,0,0,?5)", params![p, mtime_of(&m), m.len() as i64, CRASH_STATUS, now_s()])?;
                }
                db.execute("DELETE FROM suspect WHERE path = ?1", params![p])?;
            } else {
                // several files were being read together: each of them is read again alone
                for p in idx {
                    db.execute("INSERT OR REPLACE INTO suspect(path, t) VALUES (?1, ?2)", params![p, now_s()])?;
                }
            }
            // a file the fast search index was converting: not read again
            for (_, p) in crash.items.iter().filter(|(w, _)| w == "corpus") {
                guard.add_bad_file(p);
            }
            // a PDF that PDFium was drawing: the window shows it with pdf.js from now on
            for (_, p) in crash.items.iter().filter(|(w, _)| w.starts_with("pdfview")) {
                guard.add_bad_file(&format!("pdfview#{p}"));
            }
            for (_, p) in crash.items.iter().filter(|(w, _)| w == "otz") {
                crate::otzlinks::add_skipped(data_dir, p);
            }
            // a file the window was reading: the window will not ask for it again
            let ipc: Vec<&String> = crash.items.iter().filter(|(w, _)| w == "ipc").map(|(_, i)| i).collect();
            for i in &ipc {
                let f: Vec<&str> = i.split('\t').collect();
                // only when it was the one heavy request running, or a whole-file read
                if ipc.len() == 1 || f.first() == Some(&"read") {
                    if let Some(key) = f.get(1) {
                        if !key.is_empty() {
                            guard.add_bad_file(key);
                        }
                    }
                }
            }
            guard.save_report(&crate::guard::report(&crash));
        } else if crash.happened {
            crate::guard::log_line(data_dir, "the previous run ended without a normal exit (nothing risky was running)");
            guard.save_report(&serde_json::json!({ "items": [], "unknown": true }));
        }
        let settings: Settings = std::fs::read_to_string(data_dir.join("settings.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let (tx, rx) = unbounded();
        let eng = Arc::new(Engine {
            data_dir: data_dir.to_path_buf(),
            index,
            reader,
            writer: Mutex::new(writer),
            f,
            db: Mutex::new(db),
            settings: RwLock::new(settings),
            progress: Mutex::new(Progress::default()),
            cancel: AtomicBool::new(false),
            jobs: tx,
            guard,
            watcher: Mutex::new(None),
        });
        {
            let e = eng.clone();
            std::thread::Builder::new().name("indexer".into()).spawn(move || {
                crate::platform::background_thread();
                e.job_loop(rx)
            })?;
        }
        eng.progress.lock().indexed_files = eng.count_files();
        Ok(eng)
    }

    // ------------------------------------------------------------ settings
    pub fn settings(&self) -> Settings {
        self.settings.read().clone()
    }
    pub fn save_settings(self: &Arc<Self>, s: Settings) -> Result<()> {
        let old_roots: HashSet<String> = self.settings.read().roots.iter().map(|r| r.path.clone()).collect();
        let mut s = s;
        for r in s.roots.iter_mut() {
            if r.name.trim().is_empty() {
                r.name = Path::new(&r.path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or(r.path.clone());
            }
        }
        let new_roots: HashSet<String> = s.roots.iter().map(|r| r.path.clone()).collect();
        std::fs::write(self.data_dir.join("settings.json"), serde_json::to_string_pretty(&s)?)?;
        *self.settings.write() = s;
        // folders that were removed: drop their files from the index; new ones: scan
        let removed: Vec<String> = old_roots.difference(&new_roots).cloned().collect();
        if !removed.is_empty() {
            self.remove_roots(&removed)?;
        }
        if new_roots.difference(&old_roots).next().is_some() {
            self.start_scan();
        }
        self.restart_watcher();
        Ok(())
    }

    fn remove_roots(&self, roots: &[String]) -> Result<()> {
        let mut w = self.writer.lock();
        let db = self.db.lock();
        for r in roots {
            w.delete_term(Term::from_field_text(self.f.root, r));
            db.execute("DELETE FROM files WHERE root = ?1", params![r])?;
        }
        w.commit()?;
        drop(db);
        drop(w);
        self.reader.reload()?;
        self.progress.lock().indexed_files = self.count_files();
        Ok(())
    }

    fn root_of(&self, p: &Path) -> Option<String> {
        let s = self.settings.read();
        s.roots.iter().filter(|r| p.starts_with(&r.path)).max_by_key(|r| r.path.len()).map(|r| r.path.clone())
    }

    pub fn count_files(&self) -> usize {
        self.db.lock().query_row("SELECT COUNT(*) FROM files", [], |r| r.get::<_, i64>(0)).unwrap_or(0) as usize
    }

    // ------------------------------------------------------------ indexing
    pub fn start_scan(&self) {
        self.cancel.store(false, Ordering::SeqCst);
        let _ = self.jobs.send(Job::Scan);
    }
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }
    pub fn progress(&self) -> Progress {
        self.progress.lock().clone()
    }
    pub fn shutdown(&self) {
        self.guard.stop();
        self.cancel.store(true, Ordering::SeqCst);
        let _ = self.jobs.send(Job::Shutdown);
        *self.watcher.lock() = None;
        // the books that are kept in files of their own get the last words written
        crate::mine::docfile::sync_all(&self.data_dir);
    }

    pub fn rebuild(&self) -> Result<()> {
        self.cancel.store(true, Ordering::SeqCst);
        {
            let mut w = self.writer.lock();
            w.delete_all_documents()?;
            w.commit()?;
            self.db.lock().execute("DELETE FROM files", [])?;
        }
        self.reader.reload()?;
        self.progress.lock().indexed_files = 0;
        self.start_scan();
        Ok(())
    }

    /// Forgets the whole index and the list of folders. The user's files are not touched.
    pub fn wipe(self: &Arc<Self>) -> Result<()> {
        self.cancel.store(true, Ordering::SeqCst);
        {
            let mut w = self.writer.lock();
            w.delete_all_documents()?;
            w.commit()?;
            self.db.lock().execute("DELETE FROM files", [])?;
        }
        self.reader.reload()?;
        {
            let mut p = self.progress.lock();
            p.indexed_files = 0;
        }
        let mut st = self.settings();
        st.roots.clear();
        self.save_settings(st)?;
        *self.watcher.lock() = None;
        Ok(())
    }

    fn job_loop(self: Arc<Self>, rx: Receiver<Job>) {
        while let Ok(job) = rx.recv() {
            let r = match job {
                Job::Shutdown => break,
                Job::Scan => {
                    // several queued scans collapse into one
                    while let Ok(Job::Scan) = rx.try_recv() {}
                    self.run_scan()
                }
                Job::Paths(mut ps) => {
                    while let Ok(Job::Paths(more)) = rx.try_recv() {
                        ps.extend(more);
                    }
                    self.run_paths(ps)
                }
            };
            if let Err(e) = r {
                log::warn!("indexing failed: {e:#}");
                let mut p = self.progress.lock();
                p.running = false;
                p.phase = format!("שגיאה: {e:#}");
            }
        }
    }

    fn set_phase(&self, phase: &str, total: usize) {
        let mut p = self.progress.lock();
        p.running = true;
        p.phase = phase.into();
        p.total = total;
        p.done = 0;
        p.errors = 0;
        p.current.clear();
    }

    fn run_scan(&self) -> Result<()> {
        self.cancel.store(false, Ordering::SeqCst);
        self.set_phase("סורק תיקיות", 0);
        let roots = self.settings.read().roots.clone();
        // what is on the disk now
        let mut on_disk: HashMap<String, (String, i64, u64)> = HashMap::new();
        for r in &roots {
            if !Path::new(&r.path).exists() {
                continue;
            }
            for e in walkdir::WalkDir::new(&r.path).follow_links(false).into_iter().filter_entry(|e| !e.file_name().to_string_lossy().starts_with('.')).filter_map(|e| e.ok()) {
                if self.cancel.load(Ordering::SeqCst) {
                    break;
                }
                if !e.file_type().is_file() || !extract::is_supported(e.path()) {
                    continue;
                }
                if let Ok(m) = e.metadata() {
                    if crate::fsx::is_cloud(&m) {
                        continue; // "online only" files are not downloaded in the background
                    }
                    on_disk.insert(e.path().to_string_lossy().to_string(), (r.path.clone(), mtime_of(&m), m.len()));
                }
                let n = on_disk.len();
                if n.is_multiple_of(500) {
                    self.progress.lock().current = format!("נמצאו {n} קבצים");
                }
            }
        }
        if self.cancel.load(Ordering::SeqCst) {
            self.finish("נעצר");
            return Ok(());
        }
        // what the index knows
        let known: HashMap<String, (i64, i64)> = {
            let db = self.db.lock();
            let mut st = db.prepare("SELECT path, mtime, size FROM files")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))))?;
            rows.filter_map(|r| r.ok()).collect()
        };
        let gone: Vec<String> = known.keys().filter(|p| !on_disk.contains_key(*p)).cloned().collect();
        let mut todo: Vec<(String, String)> = on_disk.iter().filter(|(p, (_, mt, sz))| known.get(*p).map(|(km, ks)| km != mt || *ks as u64 != *sz).unwrap_or(true)).map(|(p, (r, _, _))| (p.clone(), r.clone())).collect();
        // small files first: the index becomes useful sooner
        todo.sort_by_key(|(p, _)| on_disk.get(p).map(|x| x.2).unwrap_or(0));
        if !gone.is_empty() {
            let w = self.writer.lock();
            let db = self.db.lock();
            for p in &gone {
                w.delete_term(Term::from_field_text(self.f.path, p));
                db.execute("DELETE FROM files WHERE path = ?1", params![p])?;
            }
        }
        self.index_files(todo, "מאנדקס")?;
        self.finish("");
        Ok(())
    }

    fn run_paths(&self, paths: Vec<PathBuf>) -> Result<()> {
        let mut todo: Vec<(String, String)> = Vec::new();
        let mut gone: Vec<String> = Vec::new();
        let mut seen = HashSet::new();
        for p in paths {
            let s = p.to_string_lossy().to_string();
            if !seen.insert(s.clone()) {
                continue;
            }
            let Some(root) = self.root_of(&p) else { continue };
            if p.is_dir() {
                for e in walkdir::WalkDir::new(&p).into_iter().filter_map(|e| e.ok()) {
                    if e.file_type().is_file() && extract::is_supported(e.path()) {
                        todo.push((e.path().to_string_lossy().to_string(), root.clone()));
                    }
                }
            } else if p.is_file() {
                if extract::is_supported(&p) {
                    // unchanged files (e.g. only opened) are skipped
                    let m = std::fs::metadata(&p).ok();
                    let cur = m.as_ref().map(|m| (mtime_of(m), m.len() as i64));
                    let known: Option<(i64, i64)> = self.db.lock().query_row("SELECT mtime, size FROM files WHERE path = ?1", params![s], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten();
                    if cur.is_some() && cur == known {
                        continue;
                    }
                    todo.push((s, root));
                }
            } else {
                // deleted (a file or a whole folder)
                gone.push(s);
            }
        }
        if !gone.is_empty() {
            let mut w = self.writer.lock();
            let db = self.db.lock();
            for g in &gone {
                let mut st = db.prepare("SELECT path FROM files WHERE path = ?1 OR path LIKE ?2")?;
                let like = format!("{}{}%", g.replace('%', "\\%"), std::path::MAIN_SEPARATOR);
                let list: Vec<String> = st.query_map(params![g, like], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
                for p in list {
                    w.delete_term(Term::from_field_text(self.f.path, &p));
                    db.execute("DELETE FROM files WHERE path = ?1", params![p])?;
                }
            }
            drop(db);
            w.commit()?;
        }
        if !todo.is_empty() {
            self.index_files(todo, "מעדכן")?;
        }
        self.reader.reload()?;
        self.finish("");
        Ok(())
    }

    fn finish(&self, phase: &str) {
        let n = self.count_files();
        let mut p = self.progress.lock();
        p.running = false;
        p.phase = phase.into();
        p.current.clear();
        p.indexed_files = n;
        p.last_finished = Some(now_s());
    }

    fn index_files(&self, todo: Vec<(String, String)>, phase: &str) -> Result<()> {
        self.set_phase(phase, todo.len());
        let mut last_commit = Instant::now();
        let suspects: HashSet<String> = {
            let db = self.db.lock();
            let mut st = db.prepare("SELECT path FROM suspect")?;
            let v: Vec<String> = st.query_map([], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
            v.into_iter().collect()
        };
        // small files are read several at a time; big files, and files that were being read
        // when the program was closed, are read alone (memory) on a thread with a large stack
        let (mut small, mut alone): (Vec<(String, String)>, Vec<(String, String)>) = (vec![], vec![]);
        for t in todo {
            let size = std::fs::metadata(&t.0).map(|m| m.len()).unwrap_or(0);
            if size > ALONE_BYTES || suspects.contains(&t.0) {
                alone.push(t);
            } else {
                small.push(t);
            }
        }
        let pool = extract_pool();
        let chunk = (pool.current_num_threads() * 4).max(8);
        let mut batches: Vec<Vec<(String, String)>> = small.chunks(chunk).map(|c| c.to_vec()).collect();
        batches.extend(alone.into_iter().map(|t| vec![t]));
        for part in batches {
            if self.cancel.load(Ordering::SeqCst) {
                break;
            }
            let names: Vec<&str> = part.iter().map(|(p, _)| p.as_str()).collect();
            self.guard.doing("index", &names);
            let results: Vec<(String, String, Option<std::fs::Metadata>, extract::Extracted)> = if part.len() == 1 {
                let (p, r) = part[0].clone();
                let h = std::thread::Builder::new().name("extract-one".into()).stack_size(BIG_STACK).spawn(move || {
                    crate::platform::background_thread();
                    let path = Path::new(&p);
                    let m = std::fs::metadata(path).ok();
                    let ex = extract::extract(path);
                    (p, r, m, ex)
                })?;
                match h.join() {
                    Ok(x) => vec![x],
                    Err(_) => vec![],
                }
            } else {
                pool.install(|| {
                    part.par_iter()
                        .map(|(p, r)| {
                            let path = Path::new(p);
                            let m = std::fs::metadata(path).ok();
                            let ex = extract::extract(path);
                            (p.clone(), r.clone(), m, ex)
                        })
                        .collect()
                })
            };
            self.guard.doing("index", &[]);
            {
                let w = self.writer.lock();
                let db = self.db.lock();
                for (p, r, m, ex) in results {
                    let Some(m) = m else { continue };
                    self.add_doc(&w, &p, &r, mtime_of(&m), m.len(), &ex.status, &ex.text)?;
                    let st = status_str(&ex.status);
                    db.execute("INSERT OR REPLACE INTO files(path, root, mtime, size, status, pages, chars, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)", params![p, r, mtime_of(&m), m.len() as i64, st, ex.pages, ex.text.len() as i64, now_s()])?;
                    db.execute("DELETE FROM suspect WHERE path = ?1", params![p])?;
                    let mut pr = self.progress.lock();
                    pr.done += 1;
                    if matches!(ex.status, Status::Error(_)) {
                        pr.errors += 1;
                    }
                    pr.current = Path::new(&p).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                }
            }
            if last_commit.elapsed() > Duration::from_secs(4) {
                self.writer.lock().commit()?;
                last_commit = Instant::now();
                self.progress.lock().indexed_files = self.count_files();
            }
        }
        self.writer.lock().commit()?;
        self.reader.reload()?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn add_doc(&self, w: &IndexWriter<TantivyDocument>, path: &str, root: &str, mtime: i64, size: u64, status: &Status, text: &str) -> Result<()> {
        let f = &self.f;
        w.delete_term(Term::from_field_text(f.path, path));
        let p = Path::new(path);
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let dir = p.parent().and_then(|d| d.strip_prefix(root).ok()).map(|d| d.to_string_lossy().to_string()).unwrap_or_default();
        let stem = p.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        w.add_document(doc!(
            f.path => path,
            f.root => root,
            f.name => name.clone(),
            f.name_pfx => stem,
            f.dir => dir,
            f.ext => extract::ext_of(p),
            f.mtime => mtime,
            f.size => size,
            f.status => status_str(status),
            f.body => text,
            f.body_pfx => text,
        ))?;
        Ok(())
    }

    /// Text found by OCR (or supplied otherwise) replaces the empty text of a scanned file.
    pub fn set_text(&self, path: &str, text: &str, status: &str) -> Result<()> {
        let p = Path::new(path);
        let m = std::fs::metadata(p)?;
        let root = self.root_of(p).ok_or_else(|| anyhow!("הקובץ אינו בתיקיות הספרייה"))?;
        let st = if status == "ocr" { Status::Ok } else { Status::Scanned };
        {
            let mut w = self.writer.lock();
            self.add_doc(&w, path, &root, mtime_of(&m), m.len(), &st, text)?;
            w.commit()?;
        }
        self.db.lock().execute("UPDATE files SET status = ?2, chars = ?3 WHERE path = ?1", params![path, status, text.len() as i64])?;
        self.reader.reload()?;
        // the library's view and search of the book take it too (booktext.rs)
        if status == "ocr" {
            crate::booktext::ocr_put(path, text)?;
        }
        Ok(())
    }

    pub fn scanned_files(&self) -> Vec<String> {
        let db = self.db.lock();
        let Ok(mut st) = db.prepare("SELECT path FROM files WHERE status = 'scanned' ORDER BY size") else { return vec![] };
        let v = st.query_map([], |r| r.get(0)).map(|it| it.filter_map(|r| r.ok()).collect()).unwrap_or_default();
        v
    }

    // ------------------------------------------------------------ watcher
    pub fn restart_watcher(self: &Arc<Self>) {
        let s = self.settings.read().clone();
        let mut slot = self.watcher.lock();
        *slot = None;
        if !s.watch || s.roots.is_empty() {
            return;
        }
        let tx = self.jobs.clone();
        let deb = notify_debouncer_full::new_debouncer(Duration::from_secs(2), None, move |res: notify_debouncer_full::DebounceEventResult| {
            if let Ok(events) = res {
                let mut ps: Vec<PathBuf> = Vec::new();
                for ev in events {
                    if ev.kind.is_access() {
                        continue;
                    }
                    ps.extend(ev.paths.iter().cloned());
                }
                ps.retain(|p| !p.file_name().map(|n| n.to_string_lossy().starts_with("~$")).unwrap_or(false));
                if !ps.is_empty() {
                    let _ = tx.send(Job::Paths(ps));
                }
            }
        });
        match deb {
            Ok(mut d) => {
                for r in &s.roots {
                    if let Err(e) = d.watch(&r.path, notify_debouncer_full::notify::RecursiveMode::Recursive) {
                        log::warn!("watch {}: {e}", r.path);
                    }
                }
                *slot = Some(d);
            }
            Err(e) => log::warn!("watcher: {e}"),
        }
    }

    // ------------------------------------------------------------ search
    fn field_query(&self, n: &Node, prefixes: bool, names: bool) -> Option<Box<dyn Query>> {
        let field = match (names, prefixes) {
            (false, true) => self.f.body_pfx,
            (false, false) => self.f.body,
            (true, true) => self.f.name_pfx,
            (true, false) => self.f.name,
        };
        let term = |w: &str| Term::from_field_text(field, w);
        let phrase = |ws: &[String], slop: u32| -> Box<dyn Query> {
            if ws.len() == 1 {
                Box::new(TermQuery::new(term(&ws[0]), IndexRecordOption::WithFreqs))
            } else {
                let mut q = PhraseQuery::new(ws.iter().map(|w| term(w)).collect());
                q.set_slop(slop);
                Box::new(q)
            }
        };
        Some(match n {
            Node::Word { w, wild } => {
                if *wild {
                    let pat = format!("{}.*", regex_escape(w));
                    Box::new(RegexQuery::from_pattern(&pat, field).ok()?)
                } else {
                    Box::new(TermQuery::new(term(w), IndexRecordOption::WithFreqs))
                }
            }
            Node::Phrase { words, slop } => phrase(words, *slop),
            Node::Near { a, b, n } => {
                let mut ab = a.clone();
                ab.extend(b.iter().cloned());
                let mut ba = b.clone();
                ba.extend(a.iter().cloned());
                Box::new(BooleanQuery::new(vec![(Occur::Should, phrase(&ab, *n)), (Occur::Should, phrase(&ba, *n))]))
            }
            Node::And(v) => {
                let mut subs: Vec<(Occur, Box<dyn Query>)> = vec![];
                let mut has_pos = false;
                for x in v {
                    if let Node::Not(inner) = x {
                        if let Some(q) = self.field_query(inner, prefixes, names) {
                            subs.push((Occur::MustNot, q));
                        }
                    } else if let Some(q) = self.field_query(x, prefixes, names) {
                        subs.push((Occur::Must, q));
                        has_pos = true;
                    }
                }
                if !has_pos {
                    subs.push((Occur::Must, Box::new(AllQuery)));
                }
                Box::new(BooleanQuery::new(subs))
            }
            Node::Or(v) => Box::new(BooleanQuery::new(v.iter().filter_map(|x| self.field_query(x, prefixes, names).map(|q| (Occur::Should, q))).collect())),
            Node::Not(inner) => Box::new(BooleanQuery::new(vec![(Occur::Must, Box::new(AllQuery)), (Occur::MustNot, self.field_query(inner, prefixes, names)?)])),
        })
    }

    pub fn search(&self, o: &SearchOpts) -> SearchResult {
        let t0 = Instant::now();
        let prefixes = o.prefixes.unwrap_or(self.settings.read().prefixes);
        let empty = |err: Option<String>| SearchResult { total: 0, hits: vec![], took_ms: t0.elapsed().as_millis(), highlight: Highlight::default(), prefixes, error: err };
        let Some(mut node) = query::parse(&o.q) else { return empty(None) };
        if let Some(n) = o.near {
            node = query::apply_near(node, n);
        }
        let mut hl = query::highlight_terms(&node);
        hl.raw = query::raw_terms(&o.q);
        let content = if o.names_only { None } else { self.field_query(&node, prefixes, false) };
        let Some(name_q) = self.field_query(&node, prefixes, true) else { return empty(None) };
        let mut main: Vec<(Occur, Box<dyn Query>)> = vec![(Occur::Should, Box::new(BoostQuery::new(name_q, 2.0)))];
        if let Some(c) = content {
            main.push((Occur::Should, c));
        }
        let mut all: Vec<(Occur, Box<dyn Query>)> = vec![(Occur::Must, Box::new(BooleanQuery::new(main)))];
        if !o.roots.is_empty() {
            all.push((Occur::Must, Box::new(BooleanQuery::new(o.roots.iter().map(|r| (Occur::Should, Box::new(TermQuery::new(Term::from_field_text(self.f.root, r), IndexRecordOption::Basic)) as Box<dyn Query>)).collect()))));
        }
        if !o.exts.is_empty() {
            all.push((Occur::Must, Box::new(BooleanQuery::new(o.exts.iter().map(|e| (Occur::Should, Box::new(TermQuery::new(Term::from_field_text(self.f.ext, &e.to_lowercase()), IndexRecordOption::Basic)) as Box<dyn Query>)).collect()))));
        }
        if o.from.is_some() || o.to.is_some() {
            let lo = o.from.map(|v| Bound::Included(Term::from_field_i64(self.f.mtime, v))).unwrap_or(Bound::Unbounded);
            let hi = o.to.map(|v| Bound::Included(Term::from_field_i64(self.f.mtime, v))).unwrap_or(Bound::Unbounded);
            all.push((Occur::Must, Box::new(RangeQuery::new(lo, hi))));
        }
        let q = BooleanQuery::new(all);
        let searcher = self.reader.searcher();
        let limit = if o.limit == 0 { 50 } else { o.limit };
        let res = (|| -> Result<SearchResult> {
            let total = searcher.search(&q, &Count)?;
            let rel = o.sort.is_empty() || o.sort == "rel";
            // relevance pages straight from the index; other orders sort up to 5000 best matches
            let fetch = if rel { o.offset + limit } else { 5000.max(o.offset + limit) };
            let top: Vec<(f32, DocAddress)> = searcher.search(&q, &TopDocs::with_limit(fetch.max(1)).order_by_score())?;
            let mut docs: Vec<(f32, TantivyDocument)> = Vec::with_capacity(top.len());
            let need_all = !rel;
            for (i, (s, a)) in top.into_iter().enumerate() {
                if !need_all && i < o.offset {
                    continue;
                }
                docs.push((s, searcher.doc(a)?));
            }
            let get_s = |d: &TantivyDocument, f| d.get_first(f).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let get_i = |d: &TantivyDocument, f| d.get_first(f).and_then(|v| v.as_i64()).unwrap_or(0);
            if !rel {
                match o.sort.as_str() {
                    "name" => docs.sort_by_key(|a| get_s(&a.1, self.f.name)),
                    "date_asc" => docs.sort_by_key(|d| get_i(&d.1, self.f.mtime)),
                    _ => docs.sort_by_key(|d| -get_i(&d.1, self.f.mtime)),
                }
                docs = docs.into_iter().skip(o.offset).collect();
            }
            docs.truncate(limit);
            let hits: Vec<Hit> = docs
                .into_par_iter()
                .map(|(score, d)| {
                    let body = d.get_first(self.f.body).and_then(|v| v.as_str()).unwrap_or("");
                    let (snip, matches) = snippet::snippet(body, &hl, prefixes, 28);
                    let snip = if snip.is_empty() { snippet::escape(&body.chars().take(220).collect::<String>()) } else { snip };
                    Hit {
                        path: get_s(&d, self.f.path),
                        name: get_s(&d, self.f.name),
                        root: get_s(&d, self.f.root),
                        dir: get_s(&d, self.f.dir),
                        ext: get_s(&d, self.f.ext),
                        mtime: get_i(&d, self.f.mtime),
                        size: d.get_first(self.f.size).and_then(|v| v.as_u64()).unwrap_or(0),
                        status: get_s(&d, self.f.status),
                        score,
                        snippet: snip,
                        matches,
                    }
                })
                .collect();
            Ok(SearchResult { total, hits, took_ms: t0.elapsed().as_millis(), highlight: hl.clone(), prefixes, error: None })
        })();
        res.unwrap_or_else(|e| empty(Some(format!("{e:#}"))))
    }

    /// The extracted text of one file (for the preview of formats the viewer cannot draw itself).
    pub fn text_of(&self, path: &str) -> Result<String> {
        let searcher = self.reader.searcher();
        let q = TermQuery::new(Term::from_field_text(self.f.path, path), IndexRecordOption::Basic);
        let top = searcher.search(&q, &TopDocs::with_limit(1).order_by_score())?;
        if let Some((_, a)) = top.first() {
            let d: TantivyDocument = searcher.doc(*a)?;
            return Ok(d.get_first(self.f.body).and_then(|v| v.as_str()).unwrap_or("").to_string());
        }
        // not indexed yet: extract on the spot
        Ok(extract::extract(Path::new(path)).text)
    }

    pub fn file_info(&self, path: &str) -> Option<serde_json::Value> {
        let db = self.db.lock();
        db.query_row("SELECT root, mtime, size, status, pages, chars FROM files WHERE path = ?1", params![path], |r| {
            Ok(serde_json::json!({"path": path, "root": r.get::<_, String>(0)?, "mtime": r.get::<_, i64>(1)?, "size": r.get::<_, i64>(2)?, "status": r.get::<_, String>(3)?, "pages": r.get::<_, i64>(4)?, "chars": r.get::<_, i64>(5)?}))
        })
        .optional()
        .ok()
        .flatten()
    }

    pub fn stats(&self) -> serde_json::Value {
        let db = self.db.lock();
        let mut by: Vec<serde_json::Value> = vec![];
        if let Ok(mut st) = db.prepare("SELECT root, status, COUNT(*) FROM files GROUP BY root, status") {
            if let Ok(rows) = st.query_map([], |r| Ok(serde_json::json!({"root": r.get::<_, String>(0)?, "status": r.get::<_, String>(1)?, "n": r.get::<_, i64>(2)?}))) {
                by = rows.filter_map(|r| r.ok()).collect();
            }
        }
        let mut ext_n: HashMap<String, i64> = HashMap::new();
        if let Ok(mut st) = db.prepare("SELECT path FROM files") {
            if let Ok(rows) = st.query_map([], |r| r.get::<_, String>(0)) {
                for p in rows.flatten() {
                    *ext_n.entry(extract::ext_of(Path::new(&p))).or_insert(0) += 1;
                }
            }
        }
        let mut exts: Vec<(String, i64)> = ext_n.into_iter().collect();
        exts.sort_by_key(|e| std::cmp::Reverse(e.1));
        let exts: Vec<serde_json::Value> = exts.into_iter().map(|(e, n)| serde_json::json!({"ext": e, "n": n})).collect();
        drop(db);
        serde_json::json!({"by_root": by, "exts": exts, "files": self.count_files()})
    }

    // ------------------------------------------------------------ history / favourites / recent
    pub fn add_history(&self, q: &str, opts: &serde_json::Value) -> Result<()> {
        if q.trim().is_empty() {
            return Ok(());
        }
        let db = self.db.lock();
        db.execute("DELETE FROM history WHERE q = ?1", params![q])?;
        db.execute("INSERT INTO history(q, opts, t) VALUES (?1, ?2, ?3)", params![q, opts.to_string(), now_s()])?;
        db.execute("DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY t DESC, id DESC LIMIT 300)", [])?;
        Ok(())
    }
    pub fn list(&self, which: &str) -> Result<serde_json::Value> {
        let db = self.db.lock();
        let v: Vec<serde_json::Value> = match which {
            "history" => {
                let mut st = db.prepare("SELECT q, opts, t FROM history ORDER BY t DESC, id DESC LIMIT 100")?;
                let r = st.query_map([], |r| Ok(serde_json::json!({"q": r.get::<_, String>(0)?, "opts": serde_json::from_str::<serde_json::Value>(&r.get::<_, String>(1)?).unwrap_or_default(), "t": r.get::<_, i64>(2)?})))?;
                r.filter_map(|x| x.ok()).collect()
            }
            "favorites" | "recent" => {
                let mut st = db.prepare(&format!("SELECT path, t FROM {which} ORDER BY t DESC LIMIT 200"))?;
                let r = st.query_map([], |r| Ok(serde_json::json!({"path": r.get::<_, String>(0)?, "t": r.get::<_, i64>(1)?})))?;
                r.filter_map(|x| x.ok()).collect()
            }
            _ => vec![],
        };
        Ok(serde_json::Value::Array(v))
    }
    pub fn touch(&self, which: &str, path: &str, on: bool) -> Result<()> {
        if !matches!(which, "favorites" | "recent") {
            return Ok(());
        }
        let db = self.db.lock();
        if on {
            db.execute(&format!("INSERT OR REPLACE INTO {which}(path, t) VALUES (?1, ?2)"), params![path, now_s()])?;
            if which == "recent" {
                db.execute("DELETE FROM recent WHERE path NOT IN (SELECT path FROM recent ORDER BY t DESC LIMIT 100)", [])?;
            }
        } else {
            db.execute(&format!("DELETE FROM {which} WHERE path = ?1"), params![path])?;
        }
        Ok(())
    }
    pub fn clear(&self, which: &str) -> Result<()> {
        if matches!(which, "history" | "favorites" | "recent") {
            self.db.lock().execute(&format!("DELETE FROM {which}"), [])?;
        }
        Ok(())
    }

    // ------------------------------------------------------------ export
    pub fn export(&self, o: &SearchOpts, file: &str) -> Result<usize> {
        let mut o = o.clone();
        o.offset = 0;
        o.limit = 100_000;
        let r = self.search(&o);
        let strip = |s: &str| s.replace("<mark>", "«").replace("</mark>", "»").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&");
        let date = |t: i64| {
            let d = t.div_euclid(86400);
            let (y, m, dd) = civil(d);
            format!("{dd:02}/{m:02}/{y}")
        };
        if file.to_lowercase().ends_with(".xlsx") {
            use rust_xlsxwriter::{Format, Workbook};
            let mut wb = Workbook::new();
            let ws = wb.add_worksheet();
            ws.set_right_to_left(true);
            let bold = Format::new().set_bold();
            let heads = ["שם הקובץ", "תיקייה", "סוג", "תאריך שינוי", "מופעים", "קטע", "נתיב מלא"];
            for (i, h) in heads.iter().enumerate() {
                ws.write_string_with_format(0, i as u16, *h, &bold)?;
            }
            for (k, h) in r.hits.iter().enumerate() {
                let row = (k + 1) as u32;
                ws.write_string(row, 0, &h.name)?;
                ws.write_string(row, 1, Path::new(&h.root).join(&h.dir).to_string_lossy())?;
                ws.write_string(row, 2, &h.ext)?;
                ws.write_string(row, 3, date(h.mtime))?;
                ws.write_number(row, 4, h.matches as f64)?;
                ws.write_string(row, 5, strip(&h.snippet))?;
                ws.write_string(row, 6, &h.path)?;
            }
            ws.set_column_width(0, 40)?;
            ws.set_column_width(1, 40)?;
            ws.set_column_width(5, 90)?;
            ws.autofilter(0, 0, r.hits.len() as u32, 6)?;
            wb.save(file)?;
        } else {
            let mut out = String::from("\u{FEFF}שם הקובץ,תיקייה,סוג,תאריך שינוי,מופעים,קטע,נתיב מלא\r\n");
            let q = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
            for h in &r.hits {
                out.push_str(&[q(&h.name), q(&Path::new(&h.root).join(&h.dir).to_string_lossy()), q(&h.ext), q(&date(h.mtime)), h.matches.to_string(), q(&strip(&h.snippet)), q(&h.path)].join(","));
                out.push_str("\r\n");
            }
            std::fs::write(file, out).with_context(|| format!("לא ניתן לשמור את {file}"))?;
        }
        Ok(r.hits.len())
    }
}

fn status_str(s: &Status) -> String {
    match s {
        Status::Ok => "ok".into(),
        Status::Scanned => "scanned".into(),
        Status::TooBig => "toobig".into(),
        Status::Error(e) => format!("error: {e}"),
    }
}

fn regex_escape(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() {
        if "\\.+*?()|[]{}^$#&-~".contains(c) {
            o.push('\\');
        }
        o.push(c);
    }
    o
}

/// days since 1970-01-01 → (year, month, day)
fn civil(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}
