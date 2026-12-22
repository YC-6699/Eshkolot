//! Fast search in the reader's library ("חיפוש בספרייה").
//!
//! One Tantivy document per line of text, in a separate index (`<data>/corpus`). The reader keeps its
//! own exact rules (prefixes, full/defective spelling, suffixes, distance between the words, order):
//! this index only finds the CANDIDATE lines, quickly, and must never miss a line that the reader's
//! rules would accept. So every word is indexed in a loose "skeleton" form (see `skel`) together with
//! the forms without each prefix the reader knows, and a query asks for the skeleton of each word
//! (or for words that begin with it, when suffixes are allowed). The reader then checks each candidate
//! line with its own matcher, exactly as it did when it read every book.
//!
//! A book is a key chosen by the reader (its path in the library) and a source: a file on the disk, a book
//! in an Otzaria .db, or a book of a book pack. Every book is indexed in the reader's own format, so line
//! numbers match the reader's: a text in the Otzaria format as it is (lines are read straight from the
//! file), and anything else (Word, PDF, ODT, RTF, JSON, a text without headings) as the engine converts it
//! for the reader (booktext.rs; lines are read from the converted text kept on the disk).

use crate::contract::{lenient, Nothing, Untyped};
#[cfg(test)]
use crate::okpack;
use crate::{booktext, platform, rsearch};
use anyhow::{anyhow, bail, Result};
use parking_lot::{Condvar, Mutex, RwLock};
use rayon::prelude::*;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tantivy::collector::{Collector, SegmentCollector};
use tantivy::columnar::Column;
use tantivy::indexer::NoMergePolicy;
use tantivy::query::{BooleanQuery, Occur, Query, RegexQuery, TermQuery};
use tantivy::schema::{Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions, Value as _, FAST, INDEXED, STORED};
use tantivy::tokenizer::{TextAnalyzer, WhitespaceTokenizer};
use tantivy::{doc, DocAddress, DocId, Index, IndexReader, IndexWriter, ReloadPolicy, Score, Searcher, SegmentOrdinal, SegmentReader, TantivyDocument, Term};

/// Raise when the way lines are indexed changes: every book is indexed again.
/// The index's format: an index made by another version is not used (a pack's ready index is then built here)
pub const VERSION: u32 = 4;
const TOKENIZER: &str = "ok_ws";

// ---------------------------------------------------------------- words, as the reader sees them

/// The reader's PREFIXES (reader/src/13-search-engine.js): one of them may be taken off the start of a word.
const PREFIXES: &[&str] = &["ו", "ה", "ב", "כ", "ל", "מ", "ש", "וה", "וב", "וכ", "ול", "ומ", "וש", "שה", "שב", "שכ", "של", "שמ", "מה", "לה", "כה", "בה", "ושה", "ושב", "ושל", "ומה", "וכש", "כש", "לכש", "ולכש", "דה", "ד", "וד", "ודה", "א"];

/// A character the reader keeps inside a word (`/[^֐-׿a-zA-Z0-9"'׳״]+/` splits between words).
/// The maqaf also splits here: the reader joins "a־b" and then turns the maqaf into a space, so such a
/// word can never match a single search word there anyway.
fn word_char(c: char) -> bool {
    (('\u{0590}'..='\u{05FF}').contains(&c) && c != '\u{05BE}') || c.is_ascii_alphanumeric() || matches!(c, '"' | '\'')
}

/// The reader's normW: no niqqud or cantillation, no quote marks, final letters as ordinary letters.
pub fn norm_w(w: &str) -> String {
    w.chars()
        .filter_map(|c| match c {
            '\u{0591}'..='\u{05C7}' => None,
            '"' | '\'' | '׳' | '״' | '`' => None,
            'ך' => Some('כ'),
            'ם' => Some('מ'),
            'ן' => Some('נ'),
            'ף' => Some('פ'),
            'ץ' => Some('צ'),
            c => Some(c),
        })
        .collect()
}

/// The first letter and then the rest without ו and י. Whenever the reader's looseW of two forms is
/// equal, their skeletons are equal too, and the skeleton of a word that ends with a suffix begins
/// with the skeleton of the word without it, so asking for skeletons never misses a match.
pub fn skel(w: &str) -> String {
    let mut it = w.chars();
    let Some(first) = it.next() else { return String::new() };
    let mut s = String::with_capacity(w.len());
    s.push(first);
    s.extend(it.filter(|&c| c != 'ו' && c != 'י'));
    s
}

/// The indexed forms of one normalised word: its skeleton, and the skeletons without each prefix.
fn forms(w: &str, out: &mut Vec<String>) {
    let n = w.chars().count();
    out.push(skel(w));
    for p in PREFIXES {
        if n > p.chars().count() + 1 && w.starts_with(p) {
            out.push(skel(&w[p.len()..]));
        }
    }
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            c if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

/// The space-separated forms of every word of a line (the text of footnotes included).
fn line_terms(plain: &str) -> String {
    let mut seen: HashSet<String> = HashSet::new();
    let mut buf = Vec::new();
    for raw in plain.split(|c: char| !word_char(c)) {
        if raw.is_empty() {
            continue;
        }
        let w = norm_w(raw);
        if w.is_empty() || w.chars().count() > 60 {
            continue;
        }
        buf.clear();
        forms(&w, &mut buf);
        for f in buf.drain(..) {
            if !f.is_empty() {
                seen.insert(f);
            }
        }
    }
    let mut v: Vec<String> = seen.into_iter().collect();
    v.sort_unstable();
    v.join(" ")
}

/// `<hN …>text</hN>` at the start of a line (the reader's heading pattern): the level and the text.
fn heading(line: &str) -> Option<(usize, String)> {
    let t = line.trim_start();
    let b = t.as_bytes();
    if b.len() < 4 || b[0] != b'<' || !(b[1] == b'h' || b[1] == b'H') || !(b'1'..=b'6').contains(&b[2]) {
        return None;
    }
    let lv = (b[2] - b'0') as usize;
    let rest = &t[3..];
    let gt = rest.find('>')?;
    if !(gt == 0 || rest[..1].chars().all(|c| c.is_whitespace())) {
        return None;
    }
    let inner = &rest[gt + 1..];
    let close = format!("</h{lv}>");
    let end = inner.to_ascii_lowercase().find(&close)?;
    Some((lv, strip_tags(&inner[..end]).trim().to_string()))
}

/// Is this text shown line by line, as it is? (The reader's getBookText: a heading near the beginning.)
fn is_structured(text: &str) -> bool {
    let head: String = text.chars().take(20000).collect::<String>().to_ascii_lowercase();
    let b = head.as_bytes();
    (0..b.len().saturating_sub(3)).any(|i| b[i] == b'<' && b[i + 1] == b'h' && (b'1'..=b'6').contains(&b[i + 2]) && (b[i + 3] == b'>' || b[i + 3].is_ascii_whitespace()))
}

// ---------------------------------------------------------------- references written in the text

/// The reader's REF_SCAN (reader/src/04-index.js): (בראשית א, ג), (שמות כ״ה ח), (ביצה ב.) …
fn ref_scan() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| {
        // JavaScript's \s and \d
        let sp = r"[[\s\x{FEFF}]--\x{85}]";
        let l = r"[א-ת][א-ת׳״'\x22]{0,5}";
        regex::Regex::new(&format!(r"\(([^()0-9]{{2,40}}?){sp}+({l})(?:{sp}*[:,]{sp}*|{sp}+)({l})(?:{sp}*[-–][^)]{{0,12}})?\)|\(([^()0-9]{{2,40}}?){sp}+({l}){sp}*([.:])\)")).unwrap()
    })
}

/// One reference: the line, the book's name as written, the two places (a chapter and a verse, or a daf and
/// '.' / ':' for its side).
#[derive(Debug, Clone, PartialEq)]
pub struct Ref {
    line: u64,
    t: String,
    a: String,
    b: String,
    s: String,
}

/// The references in one line of a book (the reader's indexBook skips only the book's title).
fn refs_of_line(i: u64, line: &str, out: &mut Vec<Ref>) {
    if line.is_empty() || !line.contains('(') {
        return;
    }
    let t = line.trim_start_matches(crate::hebnum::js_space);
    if t.len() >= 3 && t.as_bytes()[..3].eq_ignore_ascii_case(b"<h1") {
        return;
    }
    let plain = crate::hebnum::strip_tags(line);
    if !plain.contains('(') {
        return;
    }
    let pl = crate::hebnum::strip_all_marks(&plain);
    for c in ref_scan().captures_iter(&pl) {
        let g = |n: usize| c.get(n).map(|m| m.as_str().to_string()).unwrap_or_default();
        let r = if c.get(1).is_some() { Ref { line: i, t: g(1), a: g(2), b: g(3), s: String::new() } } else { Ref { line: i, t: g(4), a: g(5), b: String::new(), s: g(6) } };
        out.push(r);
    }
}

/// Adds the lines of one book to the index (book number `ord`), and gives the references written in it.
/// The one place that decides what the index holds: the user's library and the packs' ready indexes both use it.
fn index_text(w: &IndexWriter, f: &F, ord: u64, text: &str, base: u64) -> Vec<Ref> {
    let mut refs = vec![];
    let mut head: [String; 7] = Default::default();
    let mut pos = base;
    for (i, raw) in text.split('\n').enumerate() {
        let off = pos;
        pos += raw.len() as u64 + 1;
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        refs_of_line(i as u64, line, &mut refs);
        if let Some((lv, t)) = heading(line) {
            head[lv] = t;
            for h in head.iter_mut().skip(lv + 1) {
                h.clear();
            }
            continue;
        }
        let plain = strip_tags(line);
        if plain.trim().is_empty() {
            continue;
        }
        let terms = line_terms(&plain);
        if terms.is_empty() {
            continue;
        }
        let reference = head[2..=5].iter().filter(|h| !h.is_empty()).cloned().collect::<Vec<_>>().join(" · ");
        let _ = w.add_document(doc!(f.book => ord, f.line => i as u64, f.words => terms, f.off => off, f.len => line.len() as u64, f.reference => reference));
    }
    refs
}

/// A book pack's ready search index, built once where the pack is built (packtool), so that the program
/// does not index the pack's books itself: `out/index` (the lines, one segment; the book number is the
/// pack's own book id) and `out/pack.sqlite` (`meta`: corpus_version, id, version, books_hash;
/// `books(id, work, hash, state)`: a book of a later version of the pack is still covered when its (work, hash) is here; `refs`: the references written in each book, by book id).
pub fn build_pack_index(pack: &Path, out: &Path) -> Result<Value> {
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 8);
    build_pack_index_with(pack, out, threads, 100_000_000, false, &|_, _| true)
}

/// how often a build that can be taken up again notes how far it is
const BUILD_NOTE: Duration = Duration::from_secs(if cfg!(test) { 0 } else { 45 });

/// A build left in `out` by a program that closed in its middle, when it is of this very pack (its id, version
/// and books, and this version of the index): the index, its list, and how many of the pack's books — in the
/// catalog's order, `ids` — are in both. What the list holds beyond the index's last note is taken out of it.
fn build_resume(out: &Path, want: &[(&str, String)], ids: &[i64]) -> Option<(Index, Connection, usize)> {
    let db = Connection::open(out.join("pack.sqlite")).ok()?;
    for (k, v) in want {
        let has: String = db.query_row("SELECT value FROM meta WHERE key = ?1", params![k], |r| r.get(0)).ok()?;
        if has != *v {
            return None;
        }
    }
    let index = Index::open_in_dir(out.join("index")).ok()?;
    if index.schema() != schema().0 {
        return None;
    }
    let n = index.load_metas().ok()?.payload.and_then(|p| p.parse::<usize>().ok()).unwrap_or(0).min(ids.len());
    db.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=NORMAL; CREATE TEMP TABLE later(id INTEGER PRIMARY KEY);").ok()?;
    let tx = db.unchecked_transaction().ok()?;
    for id in &ids[n..] {
        tx.execute("INSERT OR IGNORE INTO later(id) VALUES (?1)", params![id]).ok()?;
    }
    tx.execute_batch("DELETE FROM books WHERE id IN (SELECT id FROM later); DELETE FROM refs WHERE book IN (SELECT id FROM later); DROP TABLE later;").ok()?;
    tx.commit().ok()?;
    Some((index, db, n))
}

/// [`build_pack_index`] with the writer's threads and memory (per thread) given — the program builds a pack's
/// index on the user's computer with fewer of both, in the background — and `progress(done, total)` after each
/// book; it returns false to stop (the build then fails). `resume`: the build can be taken up again — every
/// [`BUILD_NOTE`] what was done is kept in `out` (the list first, then the index with the number of books in it
/// as its note, so the index never holds less than its note says), and a build found there, of this very pack,
/// goes on from its last note instead of beginning again (a big library takes the better part of an hour, and a
/// program closed before that began anew at every start).
pub fn build_pack_index_with(pack: &Path, out: &Path, threads: usize, heap: usize, resume: bool, progress: &dyn Fn(u64, u64) -> bool) -> Result<Value> {
    let t0 = Instant::now();
    let path = pack.to_string_lossy().to_string();
    let cat = crate::okpack::open(&path)?;
    let m = &cat["meta"];
    let want = [("corpus_version", VERSION.to_string()), ("id", m["id"].as_str().unwrap_or("").to_string()), ("version", m["version"].as_str().unwrap_or("").to_string()), ("books_hash", m["books_hash"].as_str().unwrap_or("").to_string())];
    let list: Vec<&Value> = cat["books"].as_array().into_iter().flatten().collect();
    let ids: Vec<i64> = list.iter().map(|b| b["id"].as_i64().unwrap_or(0)).collect();
    let dir = out.join("index");
    let (index, db, from) = match if resume { build_resume(out, &want, &ids) } else { None } {
        Some(r) => r,
        None => {
            let _ = std::fs::remove_dir_all(out);
            std::fs::create_dir_all(&dir)?;
            let (sch, _) = schema();
            let index = Index::create_in_dir(&dir, sch)?;
            let db = Connection::open(out.join("pack.sqlite"))?;
            // a build that can be taken up again must find its list whole after the program closed in its middle
            db.execute_batch(if resume { "PRAGMA journal_mode=DELETE; PRAGMA synchronous=NORMAL;" } else { "PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" })?;
            db.execute_batch(
                "CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE books(id INTEGER PRIMARY KEY, work TEXT NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL);
                CREATE TABLE refs(book INTEGER NOT NULL, line INTEGER NOT NULL, t TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, s TEXT NOT NULL);",
            )?;
            for (k, v) in &want {
                db.execute("INSERT INTO meta(key, value) VALUES (?1, ?2)", params![k, v])?;
            }
            (index, db, 0)
        }
    };
    let (_, f) = schema();
    index.tokenizers().register(TOKENIZER, TextAnalyzer::from(WhitespaceTokenizer::default()));
    let mut w = index.writer_with_num_threads(threads.max(1), heap.max(20_000_000) * threads.max(1))?;
    // no merges of its own: the segments are joined into one at the end, and a merge the writer started by itself
    // after the commit took segments from under that one ("The segments that were merged could not be found in
    // the SegmentManager", seen on a big private pack built in the program)
    w.set_merge_policy(Box::new(NoMergePolicy));
    let all = list.len() as u64;
    let mut noted = Instant::now();
    db.execute_batch("BEGIN")?;
    for (i, b) in list.iter().enumerate().skip(from) {
        if !progress(i as u64, all) {
            bail!("stopped");
        }
        if resume && noted.elapsed() >= BUILD_NOTE {
            db.execute_batch("COMMIT")?;
            let mut c = w.prepare_commit()?;
            c.set_payload(&i.to_string());
            c.commit()?;
            db.execute_batch("BEGIN")?;
            noted = Instant::now();
        }
        let id = ids[i];
        let hash = b["hash"].as_str().unwrap_or("");
        let work = b["work"].as_str().unwrap_or("");
        let text = crate::booktext::text_of_pack_book(&path, id).ok().filter(|t| is_structured(t));
        let state = match &text {
            Some(t) => {
                let refs = index_text(&w, &f, id as u64, t, 0);
                let mut ins = db.prepare_cached("INSERT INTO refs(book, line, t, a, b, s) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
                for r in &refs {
                    ins.execute(params![id, r.line as i64, r.t, r.a, r.b, r.s])?;
                }
                "ok"
            }
            None => "skip",
        };
        db.execute("INSERT INTO books(id, work, hash, state) VALUES (?1, ?2, ?3, ?4)", params![id, work, hash, state])?;
    }
    progress(all, all);
    db.execute_batch("CREATE INDEX IF NOT EXISTS refs_t ON refs(t); CREATE INDEX IF NOT EXISTS refs_book ON refs(book); COMMIT;")?;
    let mut c = w.prepare_commit()?;
    c.set_payload(&all.to_string());
    c.commit()?;
    // one segment: smaller, and searched as fast as possible
    let ids = index.searchable_segment_ids()?;
    if ids.len() > 1 {
        w.merge(&ids).wait()?;
    }
    w.wait_merging_threads()?;
    let lines = index.reader()?.searcher().num_docs();
    let count = |st: &str| db.query_row("SELECT count(*) FROM books WHERE state = ?1", params![st], |r| r.get::<_, i64>(0)).unwrap_or(0);
    Ok(json!({ "books": count("ok"), "skipped": count("skip"), "lines": lines, "resumed": from, "ms": t0.elapsed().as_millis() as u64 }))
}

// ---------------------------------------------------------------- books

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(untagged)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusSource"))]
pub enum Source {
    /// a book in an Otzaria .db
    Db {
        db: String,
        id: i64,
        #[serde(default)]
        #[cfg_attr(test, ts(optional = nullable))]
        n: Option<i64>,
    },
    /// a book in a book pack (.okpack)
    /// `h`: the book's own hash in the pack, so a new version of the pack re-reads only the books that changed
    Pack {
        pack: String,
        id: i64,
        #[serde(default)]
        #[cfg_attr(test, ts(optional = nullable))]
        h: Option<String>,
    },
    /// a text file on the disk
    File { p: String },
}

/// a file's size and time, or None when it is not on the disk
fn file_stat(path: &str) -> Option<(u64, u64)> {
    let m = std::fs::metadata(path).ok()?;
    let mt = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    Some((m.len(), mt))
}

impl Source {
    fn sig(&self) -> Option<String> {
        self.sig_in(&mut HashMap::new())
    }
    /// [`Source::sig`] for many books at once: a pack or a database that holds thousands of them is looked at once
    /// (`seen`), not once for each of its books.
    fn sig_in(&self, seen: &mut HashMap<String, Option<(u64, u64)>>) -> Option<String> {
        let path = match self {
            // a file of the user's is one book: nothing to remember
            Source::File { p } => {
                let (len, mt) = file_stat(p)?;
                // a PDF of the user's is indexed again when the PDF reading improved (a pack book carries its own hash)
                return Some(format!("{VERSION}{}{}|{len}|{mt}", crate::extract::pdf_mark(Path::new(p)), booktext::ocr_mark(Path::new(p))));
            }
            Source::Db { db, .. } => db,
            Source::Pack { pack, .. } => pack,
        };
        let st = match seen.get(path) {
            Some(st) => *st,
            None => {
                let st = file_stat(path);
                seen.insert(path.clone(), st);
                st
            }
        };
        let (len, mt) = st?;
        if let Source::Pack { h: Some(h), .. } = self {
            return Some(format!("{VERSION}|{h}"));
        }
        Some(format!("{VERSION}|{len}|{mt}"))
    }
    fn book_src(&self) -> booktext::Src {
        match self {
            Source::File { p } => booktext::Src::File { path: p.clone(), name: Path::new(p).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default() },
            Source::Db { db, id, n } => booktext::Src::Db { db: db.clone(), id: *id, lines: *n },
            Source::Pack { pack, id, .. } => booktext::Src::Pack { pack: pack.clone(), id: *id },
        }
    }
    /// The book's text in the reader's format, where it begins in the file (after a BOM), and whether it
    /// is a conversion (then its lines are read from the converted text, not from the file).
    fn text(&self, c: &Corpus, who: &str) -> Result<(String, u64, bool)> {
        if let Source::File { p } = self {
            let b = std::fs::read(p)?;
            if let Ok(s) = std::str::from_utf8(&b) {
                let (t, base) = match s.strip_prefix('\u{FEFF}') {
                    Some(r) => (r, 3),
                    None => (s, 0),
                };
                if is_structured(t) {
                    return Ok((t.to_string(), base, false));
                }
            }
            // converted, as the reader shows it; a file that closed the program once is not read again
            if c.bad.contains(p) {
                anyhow::bail!("skipped");
            }
            c.guard.doing(who, &[p.as_str()]);
            let r = booktext::get(&c.data_dir, &self.book_src());
            c.guard.doing(who, &[]);
            return Ok((r?.text, 0, true));
        }
        Ok((booktext::get(&c.data_dir, &self.book_src())?.text, 0, false))
    }
}

/// A book of the library as the search knows it: its key (its place in the library) and where its text is.
#[derive(Debug, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusBook"))]
pub struct BookIn {
    k: String,
    #[serde(flatten)]
    src: Source,
}

#[derive(Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusSyncArgs"))]
pub struct SyncArgs {
    /// Every book of the library the search should hold.
    books: Vec<BookIn>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusFindArgs"))]
pub struct FindArgs {
    q: rsearch::QueryIn,
    /// The candidate to go on from (the last answer's `next`).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<u64>,
    /// How many lines at most (500).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    limit: Option<u64>,
    /// For about how long (250 ms).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    ms: Option<u64>,
    /// Books (their keys) to leave out.
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    skip: Option<Vec<String>>,
    /// When given, only these books are searched: the window sends whichever of the two lists is shorter.
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    only: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusScanArgs"))]
pub struct ScanArgs {
    q: rsearch::QueryIn,
    /// The books to read.
    books: Vec<BookIn>,
    /// The book to start at (the last answer's `next`).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<u64>,
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    limit: Option<u64>,
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    ms: Option<u64>,
}

// the commands (crate::contract): the library's search is one for the whole engine

/// `corpus_sync`: the reader's list of books → the search's state (as `corpus_status`).
pub(crate) fn corpus_sync(data_dir: &Path, a: SyncArgs) -> Result<Untyped> {
    Ok(Untyped(get(data_dir)?.sync(a)?))
}
/// `corpus_status`: how far the index is, and the books it will not hold.
pub(crate) fn corpus_status(data_dir: &Path, _: Nothing) -> Result<Untyped> {
    Ok(Untyped(get(data_dir)?.status()))
}
/// `corpus_find`: the search in the index.
pub(crate) fn corpus_find(data_dir: &Path, a: FindArgs) -> Result<Untyped> {
    Ok(Untyped(get(data_dir)?.find(a)?))
}
/// `corpus_scan`: the search in books the index does not hold.
pub(crate) fn corpus_scan(data_dir: &Path, a: ScanArgs) -> Result<Untyped> {
    Ok(Untyped(get(data_dir)?.scan(a)?))
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum State {
    Pending,
    Ok,
    /// indexed from the converted text (a file that is not in the reader's format)
    Conv,
    Skip,
    /// in a pack's ready index (see `PackIx`): not indexed here
    Ready,
}

struct Book {
    ord: u64,
    src: Source,
    sig: String,
    state: State,
    /// for `Ready`: the pack index (its pack id) and the book's id there
    cov: Option<(String, u64)>,
}

fn state_str(st: State, cov: &Option<(String, u64)>) -> String {
    match (st, cov) {
        (State::Ready, Some((p, id))) => format!("pack\t{p}\t{id}"),
        (State::Ok, _) => "ok".into(),
        (State::Conv, _) => "conv".into(),
        (State::Skip, _) => "skip".into(),
        _ => "pending".into(),
    }
}

/// A book pack's ready index (built by `build_pack_index`, downloaded with the pack), in `<data>/corpus-packs/<id>-<n>`.
/// A book of the library is searched there when the pack index holds the same text: the same (work, hash).
struct PackIx {
    id: String,
    version: String,
    books_hash: String,
    dir: PathBuf,
    _index: Index,
    reader: IndexReader,
    db: Mutex<Connection>,
    /// every (work, hash) the index was made from — what it is up to date for — with the book's id in the pack
    /// index, or None for a book with no text to index (one map: these names are long, and there are tens of
    /// thousands of them)
    by_wh: HashMap<(String, String), Option<u64>>,
}

impl PackIx {
    /// the book's id in the pack index, when the index holds its text
    fn book(&self, wh: &(String, String)) -> Option<u64> {
        self.by_wh.get(wh).copied().flatten()
    }
    /// how many books the index holds the text of
    fn books(&self) -> usize {
        self.by_wh.values().filter(|v| v.is_some()).count()
    }
}

impl PackIx {
    fn open(dir: &Path) -> Result<PackIx> {
        let db = Connection::open_with_flags(dir.join("pack.sqlite"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let meta = |k: &str| db.query_row("SELECT value FROM meta WHERE key = ?1", params![k], |r| r.get::<_, String>(0));
        if meta("corpus_version")? != VERSION.to_string() {
            return Err(anyhow!("a pack index of another version"));
        }
        let (id, version, books_hash) = (meta("id")?, meta("version").unwrap_or_default(), meta("books_hash").unwrap_or_default());
        let mut by_wh: HashMap<(String, String), Option<u64>> = HashMap::new();
        {
            let mut st = db.prepare("SELECT id, work, hash, state FROM books")?;
            for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?.flatten() {
                let id = (r.3 == "ok").then_some(r.0 as u64);
                // the same text twice: the one that was indexed serves
                let e = by_wh.entry((r.1, r.2)).or_insert(None);
                if id.is_some() {
                    *e = id;
                }
            }
        }
        let index = Index::open_in_dir(dir.join("index"))?;
        if index.schema() != schema().0 {
            return Err(anyhow!("a pack index of another format"));
        }
        index.tokenizers().register(TOKENIZER, TextAnalyzer::from(WhitespaceTokenizer::default()));
        let reader = index.reader_builder().reload_policy(ReloadPolicy::Manual).try_into()?;
        Ok(PackIx { id, version, books_hash, dir: dir.to_path_buf(), _index: index, reader, db: Mutex::new(db), by_wh })
    }
}

/// Where the packs' ready indexes are kept
fn packs_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("corpus-packs")
}

/// The ready indexes of the data folder: the newest of each pack; the rest (an older one, a broken one,
/// one of another version) are deleted (at the start nothing holds them open).
fn load_pack_indexes(data_dir: &Path) -> Vec<Arc<PackIx>> {
    let d = packs_dir(data_dir);
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(&d).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    dirs.sort();
    let mut by_id: HashMap<String, Arc<PackIx>> = HashMap::new();
    for p in dirs {
        if !p.is_dir() {
            if p.extension().and_then(|e| e.to_str()) != Some("okindex") {
                let _ = std::fs::remove_file(&p);
            }
            continue;
        }
        // an index that was being unpacked when the program closed
        if p.extension().and_then(|e| e.to_str()) == Some("tmp") {
            let _ = std::fs::remove_dir_all(&p);
            continue;
        }
        // one that was being built: its build goes on from it (`build_pack_index_here`), unless it was left long ago
        if p.extension().and_then(|e| e.to_str()) == Some("part") {
            let age = std::fs::metadata(p.join("pack.sqlite")).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
            if age.map(|a| a > Duration::from_secs(30 * 86400)).unwrap_or(true) {
                let _ = std::fs::remove_dir_all(&p);
            }
            continue;
        }
        match PackIx::open(&p) {
            Ok(ix) => {
                // the dirs are numbered in the order they came: a later one replaces an earlier one
                if let Some(old) = by_id.insert(ix.id.clone(), Arc::new(ix)) {
                    let dir = old.dir.clone();
                    drop(old);
                    let _ = std::fs::remove_dir_all(dir);
                }
            }
            Err(_) => {
                let _ = std::fs::remove_dir_all(&p);
            }
        }
    }
    by_id.into_values().collect()
}

/// Packs `build_pack_index`'s folder into the file the program downloads (`<id>.okindex`: tar + zstd).
pub fn pack_index_archive(dir: &Path, file: &Path) -> Result<()> {
    pack_index_archive_at(dir, file, 9)
}

/// [`pack_index_archive`] at a zstd level (the program packs an index into an exported pack quicker, at 3).
pub fn pack_index_archive_at(dir: &Path, file: &Path, level: i32) -> Result<()> {
    let enc = zstd::stream::write::Encoder::new(std::fs::File::create(file)?, level)?;
    let mut tb = tar::Builder::new(enc);
    tb.append_dir_all(".", dir)?;
    tb.into_inner()?.finish()?.sync_all()?;
    Ok(())
}

/// Unpacks a downloaded pack index (`<id>.okindex`: tar + zstd of `build_pack_index`'s folder) into the
/// data folder and checks it; it is used from then on. Gives the pack index's description.
pub fn install_pack_index(data_dir: &Path, archive: &Path) -> Result<Value> {
    let d = packs_dir(data_dir);
    std::fs::create_dir_all(&d)?;
    let n = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|t| t.as_millis()).unwrap_or(0);
    let tmp = d.join(format!("new-{n}.tmp"));
    let _ = std::fs::remove_dir_all(&tmp);
    let r = (|| -> Result<Value> {
        let f = std::fs::File::open(archive)?;
        let mut ar = tar::Archive::new(zstd::stream::read::Decoder::new(f)?);
        // only plain files and folders, only inside the new folder
        for e in ar.entries()? {
            let mut e = e?;
            let raw = e.path()?.to_path_buf();
            if raw.components().any(|c| !matches!(c, std::path::Component::Normal(_) | std::path::Component::CurDir)) {
                return Err(anyhow!("קובץ האינדקס פגום"));
            }
            let path: PathBuf = raw.components().filter(|c| matches!(c, std::path::Component::Normal(_))).collect();
            match e.header().entry_type() {
                tar::EntryType::Directory => std::fs::create_dir_all(tmp.join(&path))?,
                tar::EntryType::Regular => {
                    let to = tmp.join(&path);
                    if let Some(p) = to.parent() {
                        std::fs::create_dir_all(p)?;
                    }
                    e.unpack(&to)?;
                }
                _ => {}
            }
        }
        // the archive may hold the folder itself or its contents
        let root =
            if tmp.join("pack.sqlite").exists() { tmp.clone() } else { std::fs::read_dir(&tmp)?.flatten().map(|e| e.path()).find(|p| p.join("pack.sqlite").exists()).ok_or_else(|| anyhow!("קובץ האינדקס אינו שלם"))? };
        put_in_place(data_dir, &root, n)
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    let _ = std::fs::remove_file(archive);
    r
}

/// A finished pack index folder (`build_pack_index`'s) becomes the pack's index in use: it is checked, moved
/// into the data folder's `corpus-packs` as `<id>-<n>`, and replaces the pack's earlier one.
fn put_in_place(data_dir: &Path, root: &Path, n: u128) -> Result<Value> {
    let d = packs_dir(data_dir);
    let ix = PackIx::open(root).map_err(|e| anyhow!("קובץ האינדקס אינו מתאים לגרסה הזו של התוכנה ({e})"))?;
    let id: String = ix.id.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    drop(ix);
    let fin = d.join(format!("{id}-{n}"));
    std::fs::rename(root, &fin)?;
    let ix = Arc::new(PackIx::open(&fin)?);
    let out = json!({ "id": ix.id, "version": ix.version, "books_hash": ix.books_hash, "books": ix.books() });
    get(data_dir)?.add_pack_index(ix);
    Ok(out)
}

/// Builds the ready index of a pack installed here (a library that came without one, such as a private library
/// sent as a file) and puts it to use at once: the same index `packtool index` makes where a pack is built, so an
/// export of the pack can carry it (`packget::export`). Runs where it is called (the caller's background thread);
/// `progress(done, total)` after each book, false stops it.
pub fn build_pack_index_here(data_dir: &Path, pack: &Path, progress: &dyn Fn(u64, u64) -> bool) -> Result<Value> {
    let d = packs_dir(data_dir);
    std::fs::create_dir_all(&d)?;
    let n = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|t| t.as_millis()).unwrap_or(0);
    let id = crate::okpack::version_info(pack)?.id().to_string();
    let tmp = build_dir(data_dir, &id);
    // half the computer at most, and modest memory: the user goes on working meanwhile
    let threads = std::thread::available_parallelism().map(|n| n.get() / 2).unwrap_or(1).clamp(1, 4);
    let r = build_pack_index_with(pack, &tmp, threads, 60_000_000, true, progress).and_then(|info| {
        let mut out = put_in_place(data_dir, &tmp, n)?;
        out["built"] = info;
        Ok(out)
    });
    // a build that was stopped or failed leaves nothing; one cut off by the program's closing stays, to be taken up
    let _ = std::fs::remove_dir_all(&tmp);
    r
}

/// Where the index of the pack `id` is built here. The folder outlives the program (unlike a `.tmp` one, removed at
/// the start): a build the program's closing cut off goes on from it. It goes when the build ends, when the pack
/// is removed, and when nothing touched it for a month.
fn build_dir(data_dir: &Path, id: &str) -> PathBuf {
    let safe: String = id.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    packs_dir(data_dir).join(format!("build-{safe}.part"))
}

#[derive(Default)]
struct Books {
    by_key: HashMap<String, Book>,
    keys: HashMap<u64, String>,
    next: u64,
    /// pack id → (the book's id in the pack index → the book's number here)
    cov: HashMap<String, HashMap<u64, u64>>,
}
impl Books {
    fn rebuild_cov(&mut self) {
        self.cov.clear();
        for b in self.by_key.values() {
            if let (State::Ready, Some((p, id))) = (b.state, &b.cov) {
                self.cov.entry(p.clone()).or_default().insert(*id, b.ord);
            }
        }
    }
}

/// How far a pack's ready index covers the pack (`Corpus::pack_cover`).
pub struct PackCover {
    pub id: String,
    pub books: usize,
    pub covered: usize,
    /// a ready index of the pack is in use
    pub index: bool,
    /// that index's version
    pub version: Option<String>,
}

/// A pack's books by id: its id (the pack's own), and each book's (work, hash)
struct PackCat {
    id: String,
    books: HashMap<i64, (String, String)>,
}

#[derive(Clone, Copy)]
struct F {
    book: Field,
    line: Field,
    words: Field,
    off: Field,
    len: Field,
    reference: Field,
}

struct Cached {
    key: String,
    hits: Vec<Hit>,
    /// the searchers the hits came from (their documents are read from the same ones)
    searchers: Vec<Searcher>,
    /// parallels: the runs of the passage's words that begin a match (`par_seed_runs`)
    seeds: Vec<(usize, usize)>,
}

/// a matching line: book, line number, where its bytes are in the book, and its document
#[derive(Clone, Copy)]
struct Hit {
    book: u64,
    line: u64,
    off: u64,
    len: u64,
    addr: DocAddress,
    /// which searcher found it: 0 the library's own index, n the n-th pack index
    ix: u32,
}

/// `refs_to`'s answer: the places that cite a book.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RefsTo {
    /// the citing books' keys, each once
    pub n: Vec<String>,
    /// by the place cited ("chapter|verse", "daf-side|"): "book no.,line,book no.,line,…", the book by its
    /// number in `n`
    pub by: std::collections::BTreeMap<String, String>,
}

pub struct Corpus {
    data_dir: PathBuf,
    guard: crate::guard::Guard,
    /// files that closed the program while they were read
    bad: HashSet<String>,
    _index: Index,
    reader: IndexReader,
    writer: Mutex<IndexWriter>,
    f: F,
    db: Mutex<Connection>,
    books: RwLock<Books>,
    queue: Mutex<VecDeque<String>>,
    wake: Condvar,
    busy: AtomicBool,
    done: AtomicUsize,
    last: Mutex<Option<Cached>>,
    /// changes with every commit (new references may have come)
    gen: std::sync::atomic::AtomicU64,
    /// which names written in references mean which book: (library's names, gen, book key → names)
    ref_names: Mutex<Option<(u64, u64, HashMap<String, Vec<String>>)>>,
    /// the packs' ready indexes
    packs: RwLock<Vec<Arc<PackIx>>>,
    /// the books of each pack file (by path): its signature, and the catalog
    cats: Mutex<HashMap<String, (String, Arc<PackCat>)>>,
    /// packs (by id) whose ready index is being built here: their books wait for it instead of being indexed
    /// one by one (`hold`); meanwhile the reader reads them itself (they are in `status`'s `skip`)
    held: Mutex<HashSet<String>>,
    /// the reader's last list of books, to sync again when a pack's index comes in
    last_sync: Mutex<Option<Arc<crate::libscan::Packed>>>,
}

fn schema() -> (Schema, F) {
    let mut b = Schema::builder();
    let words = TextOptions::default().set_indexing_options(TextFieldIndexing::default().set_tokenizer(TOKENIZER).set_index_option(IndexRecordOption::Basic));
    let f = F {
        book: b.add_u64_field("book", INDEXED | FAST),
        line: b.add_u64_field("line", FAST),
        words: b.add_text_field("words", words),
        off: b.add_u64_field("off", FAST),
        len: b.add_u64_field("len", FAST),
        reference: b.add_text_field("ref", STORED),
    };
    (b.build(), f)
}

static OPEN: OnceLock<Mutex<HashMap<PathBuf, Arc<Corpus>>>> = OnceLock::new();

/// Nothing was searched for a while (`rest.rs`): the last search's candidates, kept for its next pages, are given
/// back with the index readers they hold, and the databases' page caches. A next page asked after that is
/// searched again.
pub(crate) fn rest() {
    let all: Vec<Arc<Corpus>> = OPEN.get().map(|m| m.lock().values().cloned().collect()).unwrap_or_default();
    for c in all {
        *c.last.lock() = None;
        let _ = c.db.lock().execute_batch("PRAGMA shrink_memory");
        for ix in c.packs.read().iter() {
            let _ = ix.db.lock().execute_batch("PRAGMA shrink_memory");
        }
    }
}

/// The library index of this data folder (opened, and its worker started, the first time).
pub fn get(data_dir: &Path) -> Result<Arc<Corpus>> {
    let mut m = OPEN.get_or_init(|| Mutex::new(HashMap::new())).lock();
    if let Some(c) = m.get(data_dir) {
        return Ok(c.clone());
    }
    let c = Corpus::open(data_dir)?;
    m.insert(data_dir.to_path_buf(), c.clone());
    Ok(c)
}

impl Corpus {
    fn open(data_dir: &Path) -> Result<Arc<Corpus>> {
        let dir = data_dir.join("corpus");
        std::fs::create_dir_all(&dir)?;
        let (sch, f) = schema();
        let index = match Index::open_in_dir(&dir) {
            Ok(i) if i.schema() == sch => i,
            _ => {
                // a new index, or one written by an older version: start again
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::create_dir_all(&dir)?;
                let _ = std::fs::remove_file(data_dir.join("corpus.sqlite"));
                Index::create_in_dir(&dir, sch)?
            }
        };
        index.tokenizers().register(TOKENIZER, TextAnalyzer::from(WhitespaceTokenizer::default()));
        let reader = index.reader_builder().reload_policy(ReloadPolicy::OnCommitWithDelay).try_into()?;
        let writer = index.writer_with_num_threads(1, 64_000_000)?;
        let db = Connection::open(data_dir.join("corpus.sqlite"))?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS books(key TEXT PRIMARY KEY, ord INTEGER NOT NULL, src TEXT NOT NULL, sig TEXT NOT NULL, state TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS refs(book INTEGER NOT NULL, line INTEGER NOT NULL, t TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, s TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS refs_t ON refs(t); CREATE INDEX IF NOT EXISTS refs_book ON refs(book);",
        )?;
        let mut books = Books::default();
        {
            let mut st = db.prepare("SELECT key, ord, src, sig, state FROM books")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)))?;
            for r in rows.flatten() {
                let Ok(src) = serde_json::from_str::<Source>(&r.2) else { continue };
                let mut cov = None;
                let state = match r.4.as_str() {
                    "ok" => State::Ok,
                    "conv" => State::Conv,
                    "skip" => State::Skip,
                    x if x.starts_with("pack\t") => {
                        let mut it = x.split('\t').skip(1);
                        match (it.next(), it.next().and_then(|v| v.parse::<u64>().ok())) {
                            (Some(p), Some(id)) => {
                                cov = Some((p.to_string(), id));
                                State::Ready
                            }
                            _ => State::Pending,
                        }
                    }
                    _ => State::Pending,
                };
                let ord = r.1 as u64;
                books.next = books.next.max(ord + 1);
                books.keys.insert(ord, r.0.clone());
                books.by_key.insert(r.0, Book { ord, src, sig: r.3, state, cov });
            }
        }
        // a book whose pack index is gone is indexed here again
        let packs = load_pack_indexes(data_dir);
        for b in books.by_key.values_mut() {
            if b.state == State::Ready && !b.cov.as_ref().map(|(p, _)| packs.iter().any(|x| &x.id == p)).unwrap_or(false) {
                b.state = State::Pending;
                b.cov = None;
            }
        }
        books.rebuild_cov();
        let pending: VecDeque<String> = books.by_key.iter().filter(|(_, b)| b.state == State::Pending).map(|(k, _)| k.clone()).collect();
        let guard = crate::guard::Guard::new(data_dir);
        let bad = guard.bad_files().into_iter().collect();
        let c = Arc::new(Corpus {
            data_dir: data_dir.to_path_buf(),
            guard,
            bad,
            _index: index,
            reader,
            writer: Mutex::new(writer),
            f,
            db: Mutex::new(db),
            books: RwLock::new(books),
            queue: Mutex::new(pending),
            wake: Condvar::new(),
            busy: AtomicBool::new(false),
            done: AtomicUsize::new(0),
            last: Mutex::new(None),
            gen: std::sync::atomic::AtomicU64::new(0),
            ref_names: Mutex::new(None),
            packs: RwLock::new(packs),
            cats: Mutex::new(HashMap::new()),
            held: Mutex::new(HashSet::new()),
            last_sync: Mutex::new(None),
        });
        let w = c.clone();
        std::thread::Builder::new().name("corpus".into()).spawn(move || w.work())?;
        Ok(c)
    }

    /// The reader's list of books: new and changed ones are indexed in the background, removed ones are dropped.
    pub fn sync(&self, a: SyncArgs) -> Result<Value> {
        *self.last_sync.lock() = Some(Arc::new(crate::libscan::Packed::of(&a)));
        let list = a.books;
        let mut want: HashMap<String, (Source, Option<String>)> = HashMap::with_capacity(list.len());
        let mut seen = HashMap::new();
        for b in list {
            let sig = b.src.sig_in(&mut seen);
            want.insert(b.k, (b.src, sig));
        }
        // each pack's catalog is asked for once (asking means opening the pack's file: a library of forty thousand
        // books opened it for every book, and a core stayed busy for a long while after the library was open)
        let cats: HashMap<String, Option<Arc<PackCat>>> = {
            let mut m: HashMap<String, Option<Arc<PackCat>>> = HashMap::new();
            for (src, _) in want.values() {
                if let Source::Pack { pack, .. } = src {
                    if !m.contains_key(pack) {
                        m.insert(pack.clone(), self.pack_cat(pack));
                    }
                }
            }
            m
        };
        let mut gone: Vec<(String, u64)> = vec![];
        let mut todo: Vec<String> = vec![];
        // which pack books a pack index holds already (the same work with the same text)
        let covers: HashMap<String, (String, u64)> = {
            let packs = self.packs.read().clone();
            let mut out = HashMap::new();
            if !packs.is_empty() {
                for (k, (src, _)) in &want {
                    if let Source::Pack { pack, id, .. } = src {
                        let Some(cat) = cats.get(pack).and_then(|c| c.as_ref()) else { continue };
                        let Some(ix) = packs.iter().find(|x| x.id == cat.id) else { continue };
                        if let Some((work, hash)) = cat.books.get(id) {
                            let h = match src {
                                Source::Pack { h: Some(h), .. } => h.clone(),
                                _ => hash.clone(),
                            };
                            if let Some(old) = ix.book(&(work.clone(), h)) {
                                out.insert(k.clone(), (ix.id.clone(), old));
                            }
                        }
                    }
                }
            }
            out
        };
        let mut dropped: Vec<u64> = vec![];
        {
            let mut bs = self.books.write();
            let db = self.db.lock();
            let tx = db.unchecked_transaction()?;
            for (k, b) in bs.by_key.iter() {
                if !want.contains_key(k) {
                    gone.push((k.clone(), b.ord));
                }
            }
            for (k, ord) in &gone {
                bs.by_key.remove(k);
                bs.keys.remove(ord);
                tx.execute("DELETE FROM books WHERE key = ?1", params![k])?;
                tx.execute("DELETE FROM refs WHERE book = ?1", params![*ord as i64])?;
            }
            for (k, (src, sig)) in want {
                let Some(sig) = sig else {
                    // not on the disk right now: nothing to index
                    if let Some(b) = bs.by_key.remove(&k) {
                        bs.keys.remove(&b.ord);
                        gone.push((k.clone(), b.ord));
                        tx.execute("DELETE FROM books WHERE key = ?1", params![k])?;
                        tx.execute("DELETE FROM refs WHERE book = ?1", params![b.ord as i64])?;
                    }
                    continue;
                };
                let cov = covers.get(&k).cloned();
                let same = bs.by_key.get(&k).map(|b| b.sig == sig && b.src == src && b.state != State::Pending && (b.state == State::Ready) == cov.is_some() && b.cov == cov).unwrap_or(false);
                if same {
                    continue;
                }
                if let Some(cov) = cov {
                    // in a pack index: nothing to index here, and what was indexed here goes
                    let ord = match bs.by_key.get(&k) {
                        Some(b) => {
                            if matches!(b.state, State::Ok | State::Conv | State::Pending) {
                                dropped.push(b.ord);
                            }
                            b.ord
                        }
                        None => {
                            let o = bs.next;
                            bs.next += 1;
                            o
                        }
                    };
                    let st = state_str(State::Ready, &Some(cov.clone()));
                    tx.execute("INSERT OR REPLACE INTO books(key, ord, src, sig, state) VALUES (?1, ?2, ?3, ?4, ?5)", params![k, ord as i64, src_json(&src), sig, st])?;
                    tx.execute("DELETE FROM refs WHERE book = ?1", params![ord as i64])?;
                    bs.keys.insert(ord, k.clone());
                    bs.by_key.insert(k.clone(), Book { ord, src, sig, state: State::Ready, cov: Some(cov) });
                    continue;
                }
                let ord = match bs.by_key.get(&k) {
                    Some(b) => b.ord,
                    None => {
                        let o = bs.next;
                        bs.next += 1;
                        o
                    }
                };
                tx.execute("INSERT OR REPLACE INTO books(key, ord, src, sig, state) VALUES (?1, ?2, ?3, ?4, 'pending')", params![k, ord as i64, src_json(&src), sig])?;
                bs.keys.insert(ord, k.clone());
                bs.by_key.insert(k.clone(), Book { ord, src, sig, state: State::Pending, cov: None });
                todo.push(k);
            }
            tx.commit()?;
            bs.rebuild_cov();
        }
        if !dropped.is_empty() {
            let w = self.writer.lock();
            for ord in &dropped {
                w.delete_term(Term::from_field_u64(self.f.book, *ord));
            }
            drop(w);
            // the books first, then the queue, as everywhere (the worker's commit holds them in that order)
            let bs = self.books.read();
            let mut q = self.queue.lock();
            q.retain(|k| bs.by_key.get(k).map(|b| b.state != State::Ready).unwrap_or(false));
            drop(q);
            drop(bs);
            if self.writer.lock().commit().is_ok() {
                let _ = self.reader.reload();
            }
            *self.last.lock() = None;
        }
        if !gone.is_empty() {
            let w = self.writer.lock();
            for (_, ord) in &gone {
                w.delete_term(Term::from_field_u64(self.f.book, *ord));
            }
        }
        if !gone.is_empty() || !todo.is_empty() {
            let gone_keys: HashSet<&String> = gone.iter().map(|(g, _)| g).collect();
            let bs = self.books.read();
            let mut q = self.queue.lock();
            q.retain(|k| !gone_keys.contains(k));
            // a book of a pack whose index is being built waits for it. Asked now, with the queue in hand: a build that
            // began while this list was being gone over has already taken its books out of the queue (`hold`), and
            // they must not come back into it (they did: such a pack was indexed twice at once, here and by the build)
            let held = self.held_files();
            let mut inq: HashSet<String> = q.iter().cloned().collect();
            for k in todo {
                if !held.is_empty() && matches!(bs.by_key.get(&k).map(|b| &b.src), Some(Source::Pack { pack, .. }) if held.contains(pack)) {
                    continue;
                }
                if inq.insert(k.clone()) {
                    q.push_back(k);
                }
            }
            self.wake.notify_all();
        }
        if !gone.is_empty() && self.queue.lock().is_empty() {
            let _ = self.writer.lock().commit();
        }
        Ok(self.status())
    }

    /// How far the index is: books ready, waiting, and the keys of books the reader must search itself.
    pub fn status(&self) -> Value {
        let held_files = self.held_files();
        let bs = self.books.read();
        let (mut ok, mut pending) = (0usize, 0usize);
        let mut skip: Vec<&String> = vec![];
        for (k, b) in &bs.by_key {
            match b.state {
                State::Ok | State::Conv | State::Ready => ok += 1,
                // waiting for its pack's index: the reader reads it itself meanwhile
                State::Pending if matches!(&b.src, Source::Pack { pack, .. } if held_files.contains(pack)) => skip.push(k),
                State::Pending => pending += 1,
                State::Skip => skip.push(k),
            }
        }
        let packs: Vec<Value> = self
            .packs
            .read()
            .iter()
            .map(|ix| {
                let covered = bs.cov.get(&ix.id).map(|m| m.len()).unwrap_or(0);
                // the books of this pack in the library (its catalog's id), covered by the index or not
                let total = bs
                    .by_key
                    .values()
                    .filter(|b| match (&b.src, &b.cov) {
                        (_, Some((p, _))) => p == &ix.id,
                        (Source::Pack { pack, .. }, None) => self.cats.lock().get(pack).map(|(_, c)| c.id == ix.id).unwrap_or(false),
                        _ => false,
                    })
                    .count();
                json!({ "id": ix.id, "version": ix.version, "books_hash": ix.books_hash, "books": ix.books(), "covered": covered, "total": total })
            })
            .collect();
        json!({ "books": bs.by_key.len(), "ok": ok, "pending": pending, "skip": skip, "ready": pending == 0 && !bs.by_key.is_empty(), "corpus_version": VERSION, "packs": packs })
    }

    fn work(self: Arc<Self>) {
        platform::background_thread();
        let mut last_commit = Instant::now();
        let mut done: Vec<(String, State, u64, Vec<Ref>)> = vec![];
        loop {
            let next = {
                let mut q = self.queue.lock();
                if q.is_empty() {
                    if !done.is_empty() {
                        drop(q);
                        self.commit(&mut done);
                        last_commit = Instant::now();
                        continue;
                    }
                    self.busy.store(false, Ordering::SeqCst);
                    self.wake.wait(&mut q);
                    continue;
                }
                self.busy.store(true, Ordering::SeqCst);
                q.pop_front()
            };
            let Some(k) = next else { continue };
            let job = self.books.read().by_key.get(&k).map(|b| (b.ord, b.src.clone()));
            let Some((ord, src)) = job else { continue };
            // its pack's index is being built: the book waits for it (it stays pending, and is synced again after)
            if matches!(&src, Source::Pack { pack, .. } if self.held_files().contains(pack)) {
                continue;
            }
            // a book the engine cannot read must never stop the index
            let (state, refs) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.index_book(ord, &src))).unwrap_or((State::Skip, vec![]));
            done.push((k, state, ord, refs));
            self.done.fetch_add(1, Ordering::Relaxed);
            if done.len() >= 300 || last_commit.elapsed() > Duration::from_secs(4) {
                self.commit(&mut done);
                last_commit = Instant::now();
            }
        }
    }

    fn index_book(&self, ord: u64, src: &Source) -> (State, Vec<Ref>) {
        // the text first (a conversion can take a while), then the writer
        let read = src.text(self, "corpus");
        let w = self.writer.lock();
        w.delete_term(Term::from_field_u64(self.f.book, ord));
        let Ok((text, base, conv)) = read else { return (State::Skip, vec![]) };
        if !is_structured(&text) {
            return (State::Skip, vec![]);
        }
        let refs = index_text(&w, &self.f, ord, &text, base);
        (if conv { State::Conv } else { State::Ok }, refs)
    }

    fn commit(&self, done: &mut Vec<(String, State, u64, Vec<Ref>)>) {
        if self.writer.lock().commit().is_err() {
            return;
        }
        let _ = self.reader.reload();
        *self.last.lock() = None;
        let mut bs = self.books.write();
        let db = self.db.lock();
        let Ok(tx) = db.unchecked_transaction() else { return };
        for (k, st, ord, refs) in done.drain(..) {
            if let Some(b) = bs.by_key.get_mut(&k) {
                // changed again while it was being read: it is in the queue again, and stays pending
                if b.state == State::Pending && b.ord == ord && !self.queue.lock().contains(&k) {
                    b.state = st;
                    let _ = tx.execute(
                        "UPDATE books SET state = ?1 WHERE key = ?2",
                        params![
                            match st {
                                State::Ok => "ok",
                                State::Conv => "conv",
                                _ => "skip",
                            },
                            k
                        ],
                    );
                    let _ = tx.execute("DELETE FROM refs WHERE book = ?1", params![ord as i64]);
                    if let Ok(mut ins) = tx.prepare_cached("INSERT INTO refs(book, line, t, a, b, s) VALUES (?1, ?2, ?3, ?4, ?5, ?6)") {
                        for r in &refs {
                            let _ = ins.execute(params![ord as i64, r.line as i64, r.t, r.a, r.b, r.s]);
                        }
                    }
                }
            }
        }
        let _ = tx.commit();
        self.gen.fetch_add(1, Ordering::SeqCst);
    }

    /// "Cited in": every place in the library whose references point to this book, by the place pointed to:
    /// { n: [book keys], by: { "chapter|verse" or "daf-side|": "book no.,line,book no.,line,…" } } — the citing
    /// books named once each, by their numbers in `n`, and a place's citations as one text of numbers. (A book
    /// of the Torah is cited some 400,000 times: with the citing book's key written in every one of them this
    /// was ~150 MB here for a moment, a text of tens of MB to send and to read, and as many small arrays kept
    /// in the window.)
    pub fn refs_to(&self, key: &str) -> Result<RefsTo> {
        let lib = crate::library::known_gen();
        let gen = self.gen.load(Ordering::SeqCst);
        let names = {
            let mut rn = self.ref_names.lock();
            if !matches!(&*rn, Some((l, g, _)) if *l == lib && *g == gen) {
                let db = self.db.lock();
                let mut st = db.prepare("SELECT DISTINCT t FROM refs")?;
                let mut all: Vec<String> = st.query_map([], |r| r.get::<_, String>(0))?.flatten().collect();
                drop(st);
                drop(db);
                for ix in self.packs.read().iter() {
                    let db = ix.db.lock();
                    let ts: Vec<String> = match db.prepare("SELECT DISTINCT t FROM refs") {
                        Ok(mut st) => st.query_map([], |r| r.get::<_, String>(0))?.flatten().collect(),
                        Err(_) => vec![],
                    };
                    all.extend(ts);
                }
                all.sort();
                all.dedup();
                let mut m: HashMap<String, Vec<String>> = HashMap::new();
                for t in all {
                    if let Some(p) = crate::library::resolve_book(&t) {
                        m.entry(p).or_default().push(t);
                    }
                }
                *rn = Some((lib, gen, m));
            }
            rn.as_ref().and_then(|(_, _, m)| m.get(key).cloned()).unwrap_or_default()
        };
        // (the citing book — its number in `from` —, its line, the place's number in `places`): a book of the
        // Torah is cited a million times and more, so each is 12 bytes
        let mut hits: Vec<(u32, u32, u32)> = vec![];
        let mut places: Vec<String> = vec![];
        let mut place_no: HashMap<String, u32> = HashMap::new();
        let mut no = |place: String| -> u32 {
            if let Some(&i) = place_no.get(&place) {
                return i;
            }
            places.push(place.clone());
            place_no.insert(place, places.len() as u32 - 1);
            places.len() as u32 - 1
        };
        // the citing books: number here → number in `from`, where its key is
        let mut from_no: HashMap<u64, u32> = HashMap::new();
        let mut from: Vec<String> = vec![];
        let mut citing = |ord: u64, key: &String| -> u32 {
            *from_no.entry(ord).or_insert_with(|| {
                from.push(key.clone());
                from.len() as u32 - 1
            })
        };
        {
            let bs = self.books.read();
            let db = self.db.lock();
            let mut st = db.prepare_cached("SELECT book, line, a, b, s FROM refs WHERE t = ?1")?;
            for t in &names {
                let rows = st.query_map(params![t], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)))?;
                for (book, line, a, b, s) in rows.flatten() {
                    let Some(k) = bs.keys.get(&(book as u64)) else { continue };
                    let Some(place) = ref_place(&a, &b, &s) else { continue };
                    hits.push((citing(book as u64, k), line as u32, no(place)));
                }
            }
            drop(st);
            drop(db);
            // the references written in the books that the packs' ready indexes hold
            for ix in self.packs.read().iter() {
                let Some(map) = bs.cov.get(&ix.id) else { continue };
                let pdb = ix.db.lock();
                let Ok(mut st) = pdb.prepare_cached("SELECT book, line, a, b, s FROM refs WHERE t = ?1") else { continue };
                for t in &names {
                    let rows = st.query_map(params![t], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)))?;
                    for (book, line, a, b, s) in rows.flatten() {
                        let Some((&ord, k)) = map.get(&(book as u64)).and_then(|o| Some((o, bs.keys.get(o)?))) else { continue };
                        if let Some(place) = ref_place(&a, &b, &s) {
                            hits.push((citing(ord, k), line as u32, no(place)));
                        }
                    }
                }
            }
        }
        // as the reader listed them: by the citing book (its key, as the window sorts text), then by its lines
        let mut order: Vec<u32> = (0..from.len() as u32).collect();
        order.sort_by(|&x, &y| from[x as usize].encode_utf16().cmp(from[y as usize].encode_utf16()));
        let mut rank = vec![0u32; from.len()];
        for (r, &i) in order.iter().enumerate() {
            rank[i as usize] = r as u32;
        }
        for h in hits.iter_mut() {
            h.0 = rank[h.0 as usize];
        }
        hits.sort_unstable();
        let mut slot: Vec<Option<String>> = from.into_iter().map(Some).collect();
        let n: Vec<String> = order.iter().filter_map(|&i| slot[i as usize].take()).collect();
        let mut by: Vec<String> = vec![String::new(); places.len()];
        for (from, line, place) in hits {
            use std::fmt::Write;
            let s = &mut by[place as usize];
            if !s.is_empty() {
                s.push(',');
            }
            let _ = write!(s, "{from},{line}");
        }
        Ok(RefsTo { n, by: places.into_iter().zip(by).collect() })
    }

    /// The search in books the index does not hold (yet): they are read and every line is checked, as the reader
    /// did. Answers { results, next, done, ms }.
    pub fn scan(&self, a: ScanArgs) -> Result<Value> {
        let t0 = Instant::now();
        let mut s = match rsearch::Search::new(a.q) {
            Ok(s) => s,
            Err(e) => return Ok(json!({ "error": e })),
        };
        // parallels begin where they begin in the index's books (`par_seed_runs`)
        if s.is_par() {
            let seeds = self.par_seed_runs(&s.par_words);
            s.par_seeds(&seeds);
        }
        let books = a.books;
        let from = a.from.unwrap_or(0) as usize;
        let limit = a.limit.unwrap_or(500).clamp(1, 20000) as usize;
        let budget = Duration::from_millis(a.ms.unwrap_or(250));
        let mut results = vec![];
        let mut i = from;
        while i < books.len() && results.len() < limit && t0.elapsed() < budget {
            let b = &books[i];
            i += 1;
            let Ok((text, _, _)) = b.src.text(self, "scan") else { continue };
            let mut head: [String; 7] = Default::default();
            for (n, raw) in text.split('\n').enumerate() {
                let line = raw.strip_suffix('\r').unwrap_or(raw);
                if let Some((lv, t)) = heading(line) {
                    head[lv] = t;
                    for h in head.iter_mut().skip(lv + 1) {
                        h.clear();
                    }
                    continue;
                }
                if let Some(hit) = s.test_line(line) {
                    let r = head[2..=5].iter().filter(|h| !h.is_empty()).cloned().collect::<Vec<_>>().join(" · ");
                    results.push(rsearch::hit_json(&b.k, n as u64, &r, &hit));
                    if results.len() >= limit {
                        break;
                    }
                }
            }
        }
        Ok(json!({ "results": results, "next": i, "done": i >= books.len(), "ms": t0.elapsed().as_millis() as u64 }))
    }

    /// Candidate lines for the reader's search words. `terms`: [{ alts: [normalised word, …], suf }];
    /// a word with * or ? is not narrowed here. Answers one page: { total, items: [{ k, l, r, t }] }.
    pub fn search(&self, a: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        struct TermIn {
            alts: Vec<String>,
            #[serde(default)]
            suf: bool,
        }
        let terms: Vec<TermIn> = serde_json::from_value(a.get("terms").cloned().unwrap_or_default())?;
        let offset = a.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let limit = a.get("limit").and_then(|v| v.as_u64()).unwrap_or(2000).clamp(1, 20000) as usize;
        let t0 = Instant::now();
        let mut musts: Vec<(Occur, Box<dyn Query>)> = vec![];
        for t in &terms {
            if t.alts.is_empty() || t.alts.iter().any(|x| x.contains('*') || x.contains('?')) {
                continue;
            }
            let mut shoulds: Vec<(Occur, Box<dyn Query>)> = vec![];
            for alt in &t.alts {
                let alt = norm_w(alt);
                let s = skel(&alt);
                if s.is_empty() {
                    continue;
                }
                let mut stems = vec![s];
                // the reader also accepts the word without a final ה/ת, when suffixes are allowed
                if t.suf && (alt.ends_with('ה') || alt.ends_with('ת')) && alt.chars().count() > 1 {
                    let mut cut = alt.clone();
                    cut.pop();
                    stems = vec![skel(&cut)];
                }
                for st in stems {
                    let q: Box<dyn Query> =
                        if t.suf { Box::new(RegexQuery::from_pattern(&format!("{}.*", regex_escape(&st)), self.f.words)?) } else { Box::new(TermQuery::new(Term::from_field_text(self.f.words, &st), IndexRecordOption::Basic)) };
                    shoulds.push((Occur::Should, q));
                }
            }
            if !shoulds.is_empty() {
                musts.push((Occur::Must, Box::new(BooleanQuery::new(shoulds))));
            }
        }
        if musts.is_empty() {
            return Err(anyhow!("no word to look for"));
        }
        let key = serde_json::to_string(&terms.iter().map(|t| (&t.alts, t.suf)).collect::<Vec<_>>())?;
        crate::rest::used();
        let mut last = self.last.lock();
        if last.as_ref().map(|c| c.key != key).unwrap_or(true) {
            let q = BooleanQuery::new(musts);
            let (hits, searchers) = self.candidates(&q)?;
            *last = Some(Cached { key, hits, searchers, seeds: vec![] });
        }
        let cached = last.as_ref().unwrap();
        let total = cached.hits.len();
        let page: Vec<Hit> = cached.hits.iter().skip(offset).take(limit).copied().collect();
        let searchers = cached.searchers.clone();
        drop(last);
        let jobs: Vec<(u64, Option<(String, Source, String, State)>)> = {
            let bs = self.books.read();
            let mut seen = HashSet::new();
            page.iter().filter(|h| seen.insert(h.book)).map(|h| (h.book, bs.keys.get(&h.book).and_then(|k| bs.by_key.get(k).map(|b| (k.clone(), b.src.clone(), b.sig.clone(), b.state))))).collect()
        };
        let mut items = Vec::with_capacity(page.len());
        let mut stale = vec![];
        for (ord, job) in jobs {
            let Some((k, src, sig, st)) = job else { continue };
            // changed since it was indexed: the reader reads this book itself
            let mine: Vec<Hit> = page.iter().filter(|h| h.book == ord).copied().collect();
            let Some(text) = (if src.sig().as_deref() == Some(sig.as_str()) { BookBytes::open(self, &src, st, &mine).ok() } else { None }) else {
                stale.push(k);
                continue;
            };
            let mut text = text;
            for h in &mine {
                let Ok(line) = text.line(h) else { continue };
                let d: TantivyDocument = searchers[h.ix as usize].doc(h.addr)?;
                let r = d.get_first(self.f.reference).and_then(|v| v.as_str()).unwrap_or("").to_string();
                items.push(json!({ "k": k, "l": h.line, "r": r, "t": line }));
            }
        }
        Ok(json!({ "total": total, "items": items, "stale": stale, "ms": t0.elapsed().as_millis() as u64 }))
    }
}

impl Corpus {
    /// The candidate lines of a query, from the library's own index and from the packs' ready indexes (only books
    /// of the library whose text is there), in the order of the books and their lines; and the searchers they came from.
    fn candidates(&self, q: &dyn Query) -> Result<(Vec<Hit>, Vec<Searcher>)> {
        let main = self.reader.searcher();
        let mut hits = main.search(q, &LinesCollector)?;
        let mut searchers = vec![main];
        let packs = self.packs.read().clone();
        if !packs.is_empty() {
            let bs = self.books.read();
            for ix in packs.iter() {
                let Some(map) = bs.cov.get(&ix.id) else { continue };
                let s = ix.reader.searcher();
                let n = searchers.len() as u32;
                for mut h in s.search(q, &LinesCollector)? {
                    if let Some(ord) = map.get(&h.book) {
                        h.book = *ord;
                        h.ix = n;
                        hits.push(h);
                    }
                }
                searchers.push(s);
            }
        }
        hits.sort_unstable_by_key(|h| (h.book, h.line));
        Ok((hits, searchers))
    }

    /// A pack file's catalog (its id and each book's work and hash), read once for each version of the file.
    fn pack_cat(&self, pack: &str) -> Option<Arc<PackCat>> {
        // the pack's own version says when its books changed (a file's time can stay the same after a fast update)
        let v = crate::okpack::version_info(Path::new(pack)).ok()?;
        let sig = format!("{}|{}|{}", v.id(), v.version.as_deref().unwrap_or(""), v.books_hash.as_deref().unwrap_or(""));
        if let Some((s0, c)) = self.cats.lock().get(pack) {
            if *s0 == sig {
                return Some(c.clone());
            }
        }
        crate::okpack::forget(Path::new(pack)); // a connection to the earlier file would give its old catalog
        let v = crate::okpack::open(pack).ok()?;
        let id = v["meta"]["id"].as_str()?.to_string();
        let books = v["books"].as_array()?.iter().filter_map(|b| Some((b["id"].as_i64()?, (b["work"].as_str()?.to_string(), b["hash"].as_str()?.to_string())))).collect();
        let c = Arc::new(PackCat { id, books });
        self.cats.lock().insert(pack.to_string(), (sig, c.clone()));
        Some(c)
    }

    /// A pack index takes the place of the pack's earlier one; the reader then syncs its books again (`corpus_sync`),
    /// and the books it holds stop being indexed here.
    fn add_pack_index(&self, ix: Arc<PackIx>) {
        let mut ps = self.packs.write();
        let old: Vec<Arc<PackIx>> = ps.iter().filter(|x| x.id == ix.id).cloned().collect();
        ps.retain(|x| x.id != ix.id);
        ps.push(ix);
        drop(ps);
        *self.last.lock() = None;
        self.gen.fetch_add(1, Ordering::SeqCst);
        // the earlier one's folder is deleted when nothing reads it any more (else at the next start)
        for o in old {
            let dir = o.dir.clone();
            drop(o);
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// While a pack's ready index is built here, its books are not indexed one by one (`on`); afterwards
    /// (`!on`) the reader's books are synced again: those the new index holds are taken from it, the rest
    /// (all of them, when the build failed) are indexed here as usual.
    pub fn hold(&self, pack_id: &str, on: bool) {
        if on {
            self.held.lock().insert(pack_id.to_string());
            let files = self.held_files();
            let bs = self.books.read();
            self.queue.lock().retain(|k| !matches!(bs.by_key.get(k).map(|b| &b.src), Some(Source::Pack { pack, .. }) if files.contains(pack)));
        } else {
            self.held.lock().remove(pack_id);
            self.resync();
        }
    }

    /// The pack files whose index is being built now (by the catalogs already read): their books wait for it.
    fn held_files(&self) -> HashSet<String> {
        let held = self.held.lock();
        if held.is_empty() {
            return HashSet::new();
        }
        self.cats.lock().iter().filter(|(_, (_, c))| held.contains(&c.id)).map(|(p, _)| p.clone()).collect()
    }

    /// Syncs the reader's last list of books again (after a pack index came in or was given up).
    pub fn resync(&self) {
        let last = self.last_sync.lock().clone();
        if let Some(a) = last.and_then(|a| SyncArgs::deserialize(a.get()).ok()) {
            let _ = self.sync(a);
        }
    }

    /// How far a pack's ready index covers the pack (`pack` = the pack file): `{id, books, covered, version}`;
    /// `covered` counts the pack's books whose very text the index was made from. Without an index, `covered` is 0.
    pub fn pack_cover(&self, pack: &str) -> Option<PackCover> {
        let cat = self.pack_cat(pack)?;
        let ix = self.packs.read().iter().find(|x| x.id == cat.id).cloned();
        let covered = ix.as_ref().map(|ix| cat.books.values().filter(|wh| ix.by_wh.contains_key(*wh)).count()).unwrap_or(0);
        Some(PackCover { id: cat.id.clone(), books: cat.books.len(), covered, index: ix.is_some(), version: ix.as_ref().map(|x| x.version.clone()) })
    }

    /// The pack was removed from the program: its ready index goes too (a big library's index takes much room).
    pub fn remove_pack_index(&self, pack_id: &str) {
        let mut ps = self.packs.write();
        let old: Vec<Arc<PackIx>> = ps.iter().filter(|x| x.id == pack_id).cloned().collect();
        ps.retain(|x| x.id != pack_id);
        drop(ps);
        *self.last.lock() = None;
        self.gen.fetch_add(1, Ordering::SeqCst);
        for o in old {
            let dir = o.dir.clone();
            drop(o);
            let _ = std::fs::remove_dir_all(dir);
        }
        // and a build of it that an earlier run left unfinished
        let _ = std::fs::remove_dir_all(build_dir(&self.data_dir, pack_id));
    }

    /// The folder of a pack's ready index in use (by the pack's id), for an export of the pack.
    pub fn pack_index_dir(&self, pack_id: &str) -> Option<PathBuf> {
        self.packs.read().iter().find(|x| x.id == pack_id).map(|x| x.dir.clone())
    }

    /// The words of one search term, as index terms (skeletons; with suffixes, every word that starts with one).
    fn term_query(&self, alts: &[String], suf: bool) -> Result<Option<Box<dyn Query>>> {
        if alts.is_empty() || alts.iter().any(|x| x.contains(['*', '?', '~', '('])) {
            return Ok(None);
        }
        let mut shoulds: Vec<(Occur, Box<dyn Query>)> = vec![];
        for alt in alts {
            let alt = norm_w(alt);
            let s = skel(&alt);
            if s.is_empty() {
                continue;
            }
            let mut st = s;
            if suf && (alt.ends_with('ה') || alt.ends_with('ת')) && alt.chars().count() > 1 {
                let mut cut = alt.clone();
                cut.pop();
                st = skel(&cut);
            }
            let q: Box<dyn Query> = if suf { Box::new(RegexQuery::from_pattern(&format!("{}.*", regex_escape(&st)), self.f.words)?) } else { Box::new(TermQuery::new(Term::from_field_text(self.f.words, &st), IndexRecordOption::Basic)) };
            shoulds.push((Occur::Should, q));
        }
        Ok(if shoulds.is_empty() { None } else { Some(Box::new(BooleanQuery::new(shoulds))) })
    }

    /// The whole library search (rsearch.rs). Answers the matching lines found from candidate `from` on, at most
    /// `limit` of them and for about a quarter of a second:
    /// { results: [{k, l, r, snip, score, words}], next, done, candidates, stale, ms }.
    pub fn find(&self, a: FindArgs) -> Result<Value> {
        let t0 = Instant::now();
        // the candidates of a search are kept for its next pages: known by the search itself
        let key = format!("find|{}", serde_json::to_string(&a.q).unwrap_or_default());
        let qin = a.q.clone();
        let s = match rsearch::Search::new(a.q) {
            Ok(s) => s,
            Err(e) => return Ok(json!({ "error": e })),
        };
        let from = a.from.unwrap_or(0) as usize;
        let limit = a.limit.unwrap_or(500).clamp(1, 20000) as usize;
        let budget = Duration::from_millis(a.ms.unwrap_or(250));
        let skip: HashSet<String> = a.skip.unwrap_or_default().into_iter().collect();
        let only: Option<HashSet<String>> = a.only.map(|v| v.into_iter().collect());
        crate::rest::used();
        // (taken under the one lock: a commit of the index, or the engine's rest, empties `last` at any moment)
        let (hits, searchers, seeds): (Vec<Hit>, Vec<Searcher>, Vec<(usize, usize)>) = {
            let mut last = self.last.lock();
            if last.as_ref().map(|c| c.key != key).unwrap_or(true) {
                // parallels: the runs of the passage that may begin a match (not the very common ones)
                let seeds = if s.is_par() { self.par_seed_runs(&s.par_words) } else { vec![] };
                let q: Box<dyn Query> = if s.is_par() {
                    // a parallel begins with a run of the passage's words (a seed): the line holds them all
                    let mut runs: Vec<Vec<String>> = seeds.iter().map(|&(i, n)| s.par_words[i..i + n].iter().map(|w| skel(w)).collect::<Vec<_>>()).filter(|r| r.iter().all(|w| !w.is_empty())).collect();
                    runs.sort();
                    runs.dedup();
                    let shoulds: Vec<(Occur, Box<dyn Query>)> = runs.iter().map(|r| (Occur::Should, self.all_of(r))).collect();
                    Box::new(BooleanQuery::new(shoulds))
                } else {
                    let mut musts: Vec<(Occur, Box<dyn Query>)> = vec![];
                    for t in s.terms.iter().filter(|t| t.indexable()) {
                        if let Some(q) = self.term_query(&t.alts, t.suf)? {
                            musts.push((Occur::Must, q));
                        }
                    }
                    // only patterns or approximate words: every line is a candidate
                    if musts.is_empty() {
                        Box::new(tantivy::query::AllQuery)
                    } else {
                        Box::new(BooleanQuery::new(musts))
                    }
                };
                let (hits, searchers) = self.candidates(&*q)?;
                *last = Some(Cached { key: key.clone(), hits, searchers, seeds });
            }
            match last.as_ref() {
                Some(c) => (c.hits.get(from..).unwrap_or(&[]).to_vec(), c.searchers.clone(), c.seeds.clone()),
                None => (vec![], vec![], vec![]),
            }
        };
        let candidates = from + hits.len();
        let mut results = vec![];
        let mut stale = vec![];
        // the candidates by book: each book is read once, by the parts that hold its lines, and several books
        // side by side (`search_pool`), a round of them at a time, until the page is full or its time is up
        let mut groups = vec![];
        let mut j = 0;
        while j < hits.len() {
            let ord = hits[j].book;
            let end = hits[j..].iter().position(|h| h.book != ord).map(|p| j + p).unwrap_or(hits.len());
            groups.push((j, end));
            j = end;
        }
        let pool = search_pool();
        let round = pool.current_num_threads() * 2;
        // a matcher for each thread: it remembers the words it tested (not shared between threads)
        let mut each = vec![];
        if !groups.is_empty() {
            for _ in 0..pool.current_num_threads() {
                let mut t = rsearch::Search::new(qin.clone()).map_err(|e| anyhow!(e))?;
                t.par_seeds(&seeds);
                each.push(parking_lot::Mutex::new(t));
            }
        }
        let mut i = 0;
        let mut g = 0;
        while g < groups.len() {
            if results.len() >= limit || t0.elapsed() > budget {
                break;
            }
            let part = &groups[g..(g + round).min(groups.len())];
            let done: Vec<Result<(Vec<Value>, Option<String>)>> = pool.install(|| {
                part.par_iter()
                    .map(|&(a, b)| {
                        let s = each[rayon::current_thread_index().unwrap_or(0) % each.len()].lock();
                        self.find_in_book(&s, &hits[a..b], &searchers, &skip, only.as_ref())
                    })
                    .collect()
            });
            for r in done {
                let (found, gone) = r?;
                results.extend(found);
                stale.extend(gone);
            }
            g += part.len();
            i = part.last().map(|x| x.1).unwrap_or(i);
        }
        Ok(json!({ "results": results, "next": from + i, "done": i >= hits.len(), "candidates": candidates, "stale": stale, "ms": t0.elapsed().as_millis() as u64 }))
    }

    /// A line holding every one of these index words.
    fn all_of(&self, words: &[String]) -> Box<dyn Query> {
        Box::new(BooleanQuery::new(words.iter().map(|w| (Occur::Must, Box::new(TermQuery::new(Term::from_field_text(self.f.words, w), IndexRecordOption::Basic)) as Box<dyn Query>)).collect()))
    }

    /// Parallels: the runs of the passage's words (`words`, normalised) that may begin a match, as (first word,
    /// number of words). From each word, the shortest run of two to four words that the library has together
    /// in at most `PAR_COMMON` lines; a word whose runs are all more common begins none (אמר רבי, את השמים
    /// alone make no parallel). When no run is so rare, the rarest one.
    fn par_seed_runs(&self, words: &[String]) -> Vec<(usize, usize)> {
        // the pages of one search ask again: the last passage's answer is kept while the index is the same
        static LAST: parking_lot::Mutex<Option<(String, Vec<(usize, usize)>)>> = parking_lot::Mutex::new(None);
        let key = format!("{}|{}|{}", self.data_dir.display(), self.gen.load(Ordering::SeqCst), words.join(" "));
        if let Some((k, runs)) = LAST.lock().as_ref() {
            if *k == key {
                return runs.clone();
            }
        }
        let runs = self.par_seed_runs_now(words);
        *LAST.lock() = Some((key, runs.clone()));
        runs
    }

    fn par_seed_runs_now(&self, words: &[String]) -> Vec<(usize, usize)> {
        let mut searchers = vec![self.reader.searcher()];
        searchers.extend(self.packs.read().iter().map(|ix| ix.reader.searcher()));
        let sk: Vec<String> = words.iter().map(|w| skel(w)).collect();
        let df = |w: &str| -> u64 { searchers.iter().map(|s| s.doc_freq(&Term::from_field_text(self.f.words, w)).unwrap_or(0)).sum() };
        let mut counted: HashMap<Vec<String>, u64> = HashMap::new();
        let mut runs = vec![];
        let mut rarest: Option<(u64, usize, usize)> = None;
        for i in 0..sk.len().saturating_sub(1) {
            if sk[i].is_empty() || sk[i + 1].is_empty() {
                continue;
            }
            if df(&sk[i]).min(df(&sk[i + 1])) <= PAR_COMMON {
                runs.push((i, 2));
                continue;
            }
            // counting lines of common words takes time: a long passage has enough rarer runs
            if counted.len() >= PAR_COUNTS {
                continue;
            }
            for n in 2..=4.min(sk.len() - i) {
                let r = sk[i..i + n].to_vec();
                if r.iter().any(|w| w.is_empty()) {
                    break;
                }
                let q = self.all_of(&r);
                let c = *counted.entry(r).or_insert_with(|| searchers.iter().map(|s| s.search(&*q, &tantivy::collector::Count).unwrap_or(0) as u64).sum());
                if c <= PAR_COMMON {
                    runs.push((i, n));
                    break;
                }
                if rarest.is_none_or(|x| c < x.0) {
                    rarest = Some((c, i, n));
                }
            }
        }
        if runs.is_empty() {
            runs.extend(rarest.map(|x| (x.1, x.2)));
        }
        runs
    }

    /// The matching lines of one book's candidates (all of one book), and the book's key when it changed since
    /// it was indexed (the reader then reads it itself).
    fn find_in_book(&self, s: &rsearch::Search, hits: &[Hit], searchers: &[Searcher], skip: &HashSet<String>, only: Option<&HashSet<String>>) -> Result<(Vec<Value>, Option<String>)> {
        let Some(first) = hits.first() else { return Ok((vec![], None)) };
        let job = {
            let bs = self.books.read();
            bs.keys.get(&first.book).and_then(|k| bs.by_key.get(k).map(|b| (k.clone(), b.src.clone(), b.sig.clone(), b.state)))
        };
        let Some((k, src, sig, st)) = job else { return Ok((vec![], None)) };
        if skip.contains(&k) || only.is_some_and(|o| !o.contains(&k)) {
            return Ok((vec![], None));
        }
        let Some(mut text) = (if src.sig().as_deref() == Some(sig.as_str()) { BookBytes::open(self, &src, st, hits).ok() } else { None }) else {
            return Ok((vec![], Some(k)));
        };
        let mut out = vec![];
        for h in hits {
            let Ok(line) = text.line(h) else { continue };
            if let Some(hit) = s.test_line(&line) {
                let d: TantivyDocument = searchers[h.ix as usize].doc(h.addr)?;
                let r = d.get_first(self.f.reference).and_then(|v| v.as_str()).unwrap_or("");
                out.push(rsearch::hit_json(&k, h.line, r, &hit));
            }
        }
        Ok((out, None))
    }
}

/// The place a reference points to, as the reader keys it: "chapter|verse", or "daf-side|"
fn ref_place(a: &str, b: &str, s: &str) -> Option<String> {
    if !s.is_empty() {
        let g = crate::hebnum::gem(a).filter(|&g| g > 0)?;
        Some(format!("{}|", g * 2 + u32::from(s == ":")))
    } else {
        let x = crate::hebnum::gem(a).filter(|&g| g > 0)?;
        let y = crate::hebnum::gem(b).filter(|&g| g > 0)?;
        Some(format!("{x}|{y}"))
    }
}

fn src_json(s: &Source) -> String {
    match s {
        Source::File { p } => json!({ "p": p }).to_string(),
        Source::Db { db, id, n } => json!({ "db": db, "id": id, "n": n }).to_string(),
        Source::Pack { pack, id, h } => json!({ "pack": pack, "id": id, "h": h }).to_string(),
    }
}

fn regex_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 4);
    for c in s.chars() {
        if "\\.+*?()|[]{}^$#&-~\"'<>@".contains(c) {
            o.push('\\');
        }
        o.push(c);
    }
    o
}

/// Parallels: a run of the passage's words found together in more lines than this does not begin a match
/// (`par_seed_runs`), and at most `PAR_COUNTS` such counts are made for one passage.
const PAR_COMMON: u64 = 5000;
const PAR_COUNTS: usize = 40;

/// The threads that read the candidates' books of a search side by side: the user waits for them, so they run
/// at normal priority, and one core is left for the window.
fn search_pool() -> &'static rayon::ThreadPool {
    static P: std::sync::OnceLock<rayon::ThreadPool> = std::sync::OnceLock::new();
    P.get_or_init(|| {
        let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).saturating_sub(1).clamp(1, 8);
        rayon::ThreadPoolBuilder::new().num_threads(n).thread_name(|i| format!("search-{i}")).build().expect("thread pool")
    })
}
/// The text of one book, for reading its matching lines: a file read at the lines' places, a pack's book by
/// the parts that hold the lines asked for (`want`), or the whole converted text.
enum BookBytes {
    File(std::fs::File),
    Lines(HashMap<usize, String>),
    Text(String),
}
impl BookBytes {
    fn open(c: &Corpus, src: &Source, st: State, want: &[Hit]) -> Result<Self> {
        Ok(match src {
            Source::File { p } if st != State::Conv => BookBytes::File(std::fs::File::open(p)?),
            Source::Pack { pack, id, .. } => {
                let lines: Vec<usize> = want.iter().map(|h| h.line as usize).collect();
                match booktext::pack_lines(pack, *id, &lines)? {
                    Some(l) => BookBytes::Lines(l),
                    None => BookBytes::Text(booktext::get(&c.data_dir, &src.book_src())?.text),
                }
            }
            _ => BookBytes::Text(booktext::get(&c.data_dir, &src.book_src())?.text),
        })
    }
    fn line(&mut self, h: &Hit) -> Result<String> {
        use std::io::{Read, Seek, SeekFrom};
        let (off, len) = (h.off, h.len);
        match self {
            BookBytes::File(f) => {
                let mut b = vec![0u8; len as usize];
                f.seek(SeekFrom::Start(off))?;
                f.read_exact(&mut b)?;
                Ok(String::from_utf8(b)?)
            }
            BookBytes::Lines(m) => {
                let l = m.get(&(h.line as usize)).ok_or_else(|| anyhow!("line out of range"))?;
                let l = l.strip_suffix('\r').unwrap_or(l);
                if l.len() as u64 != len {
                    bail!("line changed");
                }
                Ok(l.to_string())
            }
            BookBytes::Text(s) => Ok(s.get(off as usize..(off + len) as usize).ok_or_else(|| anyhow!("line out of range"))?.to_string()),
        }
    }
}

/// Every matching line, read from the fast columns (no stored document is opened).
struct LinesCollector;
struct LinesSeg {
    seg: SegmentOrdinal,
    book: Column<u64>,
    line: Column<u64>,
    off: Column<u64>,
    len: Column<u64>,
    out: Vec<Hit>,
}
impl Collector for LinesCollector {
    type Fruit = Vec<Hit>;
    type Child = LinesSeg;
    fn for_segment(&self, seg: SegmentOrdinal, r: &SegmentReader) -> tantivy::Result<LinesSeg> {
        let ff = r.fast_fields();
        Ok(LinesSeg { seg, book: ff.u64("book")?, line: ff.u64("line")?, off: ff.u64("off")?, len: ff.u64("len")?, out: vec![] })
    }
    fn requires_scoring(&self) -> bool {
        false
    }
    fn merge_fruits(&self, parts: Vec<Vec<Hit>>) -> tantivy::Result<Self::Fruit> {
        Ok(parts.into_iter().flatten().collect())
    }
}
impl SegmentCollector for LinesSeg {
    type Fruit = Vec<Hit>;
    fn collect(&mut self, doc: DocId, _: Score) {
        if let (Some(book), Some(line), Some(off), Some(len)) = (self.book.first(doc), self.line.first(doc), self.off.first(doc), self.len.first(doc)) {
            self.out.push(Hit { book, line, off, len, addr: DocAddress::new(self.seg, doc), ix: 0 });
        }
    }
    fn harvest(self) -> Self::Fruit {
        self.out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_like_the_reader() {
        assert_eq!(norm_w("בְּרֵאשִׁית"), "בראשית");
        assert_eq!(norm_w("ר\"ת"), "רת");
        assert_eq!(norm_w("שָׁלוֹם"), "שלומ");
        assert_eq!(skel("שלומ"), "שלמ");
        assert_eq!(skel("בי"), "ב");
        let mut v = vec![];
        forms("והשמימ", &mut v);
        assert!(v.contains(&skel("שמימ")), "{v:?}");
        assert!(v.contains(&skel("השמימ")));
    }

    #[test]
    fn indexes_books_of_a_pack() {
        let tmp = tempfile::tempdir().unwrap();
        let pack = tmp.path().join("p.okpack");
        let mut w = okpack::Writer::create(&pack, okpack::PackMeta { id: "t".into(), name: "t".into(), ..Default::default() }).unwrap();
        w.add(okpack::BookIn {
            work: "w1".into(), title: "ספר".into(), category: vec!["קטגוריה".into()], lines: vec!["<h1>ספר</h1>".into(), "<h2>פרק א</h2>".into(), "וְהָאָרֶץ הָיְתָה תֹהוּ".into()], ..Default::default()
        })
        .unwrap();
        w.finish().unwrap();
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let c = Corpus::open(&data).unwrap();
        c.sync(crate::contract::args(json!({ "books": [{ "k": "pack/ספר.txt", "pack": pack.to_string_lossy(), "id": 1, "h": "abc" }] }))).unwrap();
        let t0 = Instant::now();
        while !c.status()["ready"].as_bool().unwrap() {
            assert!(t0.elapsed() < Duration::from_secs(20), "not indexed");
            std::thread::sleep(Duration::from_millis(50));
        }
        let r = c.search(&json!({ "terms": [{ "alts": ["ארצ"] }] })).unwrap();
        assert_eq!(r["items"][0]["l"], 2);
        assert_eq!(r["items"][0]["r"], "פרק א");
        assert_eq!(r["items"][0]["t"], "וְהָאָרֶץ הָיְתָה תֹהוּ");
    }

    #[test]
    fn the_books_of_a_pack_whose_index_is_being_built_wait_for_it() {
        let tmp = tempfile::tempdir().unwrap();
        let mk = |id: &str, n: usize| {
            let pack = tmp.path().join(format!("{id}.okpack"));
            let mut w = okpack::Writer::create(&pack, okpack::PackMeta { id: id.into(), name: id.into(), ..Default::default() }).unwrap();
            for i in 0..n {
                w.add(okpack::BookIn { work: format!("{id}{i}"), title: format!("ספר {i}"), category: vec!["קטגוריה".into()], lines: vec!["<h1>ספר</h1>".into(), format!("שורה של {id} {i}")], ..Default::default() }).unwrap();
            }
            w.finish().unwrap();
            pack.to_string_lossy().to_string()
        };
        let (held, free) = (mk("held", 3), mk("free", 1));
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let c = Corpus::open(&data).unwrap();
        // the build begins before the reader's list comes (as at the start of the program), and the same list
        // comes again while it runs: neither may send the pack's books to be indexed one by one
        c.hold("held", true);
        let list = json!({ "books": [
            { "k": "p/held0.txt", "pack": held, "id": 1 }, { "k": "p/held1.txt", "pack": held, "id": 2 }, { "k": "p/held2.txt", "pack": held, "id": 3 },
            { "k": "p/free0.txt", "pack": free, "id": 1 },
        ] });
        for _ in 0..2 {
            c.sync(crate::contract::args(list.clone())).unwrap();
            let t0 = Instant::now();
            while c.status()["ok"] != 1 || !c.status()["ready"].as_bool().unwrap() {
                assert!(t0.elapsed() < Duration::from_secs(20), "the other pack's book was not indexed: {}", c.status());
                std::thread::sleep(Duration::from_millis(30));
            }
            std::thread::sleep(Duration::from_millis(200));
            let st = c.status();
            assert_eq!((st["ok"].as_u64(), st["pending"].as_u64(), st["skip"].as_array().map(|a| a.len())), (Some(1), Some(0), Some(3)), "{st}");
        }
        // the build is given up: now they are indexed here
        c.hold("held", false);
        let t0 = Instant::now();
        while c.status()["ok"] != 4 {
            assert!(t0.elapsed() < Duration::from_secs(20), "not indexed after the build: {}", c.status());
            std::thread::sleep(Duration::from_millis(30));
        }
    }

    #[test]
    fn a_packs_ready_index_holds_what_the_program_would_index() {
        let tmp = tempfile::tempdir().unwrap();
        let pack = tmp.path().join("p.okpack");
        let mut w = okpack::Writer::create(&pack, okpack::PackMeta { id: "t".into(), name: "t".into(), version: "7".into(), ..Default::default() }).unwrap();
        w.add(okpack::BookIn {
            work: "w1".into(), title: "ספר".into(), category: vec!["ק".into()], lines: vec!["<h1>ספר</h1>".into(), "<h2>פרק א</h2>".into(), "וְהָאָרֶץ הָיְתָה תֹהוּ (בראשית א, ב)".into()], ..Default::default()
        })
        .unwrap();
        w.add(okpack::BookIn {
            work: "w2".into(), title: "שני".into(), category: vec!["ק".into()], lines: vec!["<h1>שני</h1>".into(), "<h2>פרק ב</h2>".into(), "ויכלו השמים".into(), "והארץ".into()], ..Default::default()
        })
        .unwrap();
        w.finish().unwrap();
        let out = tmp.path().join("ix");
        let r = build_pack_index(&pack, &out).unwrap();
        assert_eq!(r["books"], 2);
        assert_eq!(r["lines"], 3);
        let db = Connection::open(out.join("pack.sqlite")).unwrap();
        let meta = |k: &str| db.query_row("SELECT value FROM meta WHERE key = ?1", params![k], |r| r.get::<_, String>(0)).unwrap();
        assert_eq!(meta("corpus_version"), VERSION.to_string());
        assert_eq!(meta("version"), "7");
        assert_eq!(db.query_row("SELECT t || ' ' || a || ' ' || b FROM refs WHERE book = 1", [], |r| r.get::<_, String>(0)).unwrap(), "בראשית א ב");
        // the same documents as the program's own index of that pack: book, line, place in the text, words
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let c = Corpus::open(&data).unwrap();
        c.sync(crate::contract::args(json!({ "books": [{ "k": "a", "pack": pack.to_string_lossy(), "id": 1, "h": "1" }, { "k": "b", "pack": pack.to_string_lossy(), "id": 2, "h": "2" }] }))).unwrap();
        let t0 = Instant::now();
        while !c.status()["ready"].as_bool().unwrap() {
            assert!(t0.elapsed() < Duration::from_secs(20), "not indexed");
            std::thread::sleep(Duration::from_millis(50));
        }
        let docs = |idx: &Index, ord_of: &dyn Fn(u64) -> u64| {
            let (_, f) = schema();
            let s = idx.reader().unwrap().searcher();
            let mut v = vec![];
            for w in ["ארצ", "שמימ", "יכלו"] {
                let q = TermQuery::new(Term::from_field_text(f.words, &skel(w)), IndexRecordOption::Basic);
                for h in s.search(&q, &LinesCollector).unwrap() {
                    let d: TantivyDocument = s.doc(h.addr).unwrap();
                    v.push((w, ord_of(h.book), h.line, h.off, h.len, d.get_first(f.reference).and_then(|x| x.as_str()).unwrap_or("").to_string()));
                }
            }
            v.sort();
            v
        };
        let ready = Index::open_in_dir(out.join("index")).unwrap();
        ready.tokenizers().register(TOKENIZER, TextAnalyzer::from(WhitespaceTokenizer::default()));
        let mine = Index::open_in_dir(data.join("corpus")).unwrap();
        let ords: HashMap<u64, u64> = {
            let bs = c.books.read();
            bs.by_key.iter().map(|(k, b)| (b.ord, if k == "a" { 1 } else { 2 })).collect()
        };
        let a = docs(&ready, &|b| b);
        assert_eq!(a.len(), 4, "{a:?}");
        assert_eq!(a, docs(&mine, &|b| ords[&b]));
    }

    #[test]
    fn a_build_cut_off_goes_on_from_where_it_was_and_gives_the_same_index() {
        let tmp = tempfile::tempdir().unwrap();
        let pack = tmp.path().join("p.okpack");
        let mut w = okpack::Writer::create(&pack, okpack::PackMeta { id: "t".into(), name: "t".into(), version: "7".into(), ..Default::default() }).unwrap();
        for i in 1..=9 {
            w.add(okpack::BookIn {
                work: format!("w{i}"),
                title: format!("ספר {i}"),
                category: vec!["ק".into()],
                lines: vec![format!("<h1>ספר {i}</h1>"), "<h2>פרק א</h2>".into(), format!("והארץ היתה תהו {i} (בראשית א, ב)"), "ויכלו השמים".into()],
                ..Default::default()
            })
            .unwrap();
        }
        w.finish().unwrap();
        let whole = tmp.path().join("whole");
        let r0 = build_pack_index_with(&pack, &whole, 1, 20_000_000, false, &|_, _| true).unwrap();
        assert_eq!(r0["resumed"], 0);
        // the program "closes" at the sixth book, then at the eighth, and the third run finishes
        let out = tmp.path().join("ix");
        assert!(build_pack_index_with(&pack, &out, 1, 20_000_000, true, &|i, _| i < 5).is_err());
        assert!(build_pack_index_with(&pack, &out, 1, 20_000_000, true, &|i, _| i < 7).is_err());
        let r = build_pack_index_with(&pack, &out, 1, 20_000_000, true, &|_, _| true).unwrap();
        assert!(r["resumed"].as_u64().unwrap() >= 5, "the build began again: {r}");
        assert_eq!((&r["books"], &r["lines"]), (&r0["books"], &r0["lines"]));
        let rows = |d: &Path, q: &str| -> Vec<String> {
            let db = Connection::open(d.join("pack.sqlite")).unwrap();
            let mut st = db.prepare(q).unwrap();
            let v: Vec<String> = st.query_map([], |r| r.get::<_, String>(0)).unwrap().flatten().collect();
            v
        };
        for q in ["SELECT id || work || hash || state FROM books ORDER BY id", "SELECT book || '|' || line || t || a || b || s FROM refs ORDER BY book, line", "SELECT key || value FROM meta ORDER BY key"] {
            assert_eq!(rows(&out, q), rows(&whole, q), "{q}");
        }
        // every line once: nothing of the runs that were cut off stayed twice
        let hits = |d: &Path| {
            let ix = PackIx::open(d).unwrap();
            let (_, f) = schema();
            let s = ix.reader.searcher();
            let mut v = vec![];
            for w in ["ארצ", "שמימ"] {
                let q = TermQuery::new(Term::from_field_text(f.words, &skel(w)), IndexRecordOption::Basic);
                for h in s.search(&q, &LinesCollector).unwrap() {
                    v.push((w, h.book, h.line, h.off, h.len));
                }
            }
            v.sort();
            v
        };
        assert_eq!(hits(&out).len(), 18);
        assert_eq!(hits(&out), hits(&whole));
        // another version of the pack: a build left for the earlier one is not taken up
        okpack::forget(&pack);
        okpack::set_key(&pack, "version", "8").unwrap();
        okpack::forget(&pack);
        let r = build_pack_index_with(&pack, &out, 1, 20_000_000, true, &|_, _| true).unwrap();
        assert_eq!(r["resumed"], 0);
    }

    #[test]
    fn a_packs_ready_index_is_searched_instead_of_indexing_its_books() {
        let tmp = tempfile::tempdir().unwrap();
        let mk = |p: &Path, version: &str, second: &str| {
            okpack::forget(p); // Windows: a file that is open cannot be replaced
            let _ = std::fs::remove_file(p);
            let mut w = okpack::Writer::create(p, okpack::PackMeta { id: "t".into(), name: "t".into(), version: version.into(), ..Default::default() }).unwrap();
            w.add(okpack::BookIn {
                work: "w1".into(), title: "ספר".into(), category: vec!["ק".into()], lines: vec!["<h1>ספר</h1>".into(), "<h2>פרק א</h2>".into(), "וְהָאָרֶץ הָיְתָה תֹהוּ".into()], ..Default::default()
            })
            .unwrap();
            w.add(okpack::BookIn { work: "w2".into(), title: "שני".into(), category: vec!["ק".into()], lines: vec!["<h1>שני</h1>".into(), "<h2>פרק ב</h2>".into(), second.into()], ..Default::default() }).unwrap();
            w.finish().unwrap();
            okpack::forget(p);
        };
        let pack = tmp.path().join("t.okpack");
        mk(&pack, "1", "והארץ נתנה");
        // built where the pack is built, and shipped as tar + zstd
        let built = tmp.path().join("built");
        build_pack_index(&pack, &built).unwrap();
        let archive = tmp.path().join("t.okindex");
        pack_index_archive(&built, &archive).unwrap();
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let c = get(&data).unwrap();
        let books = |c: &Corpus| {
            let cat = crate::okpack::open(&pack.to_string_lossy()).unwrap();
            let list: Vec<Value> = cat["books"].as_array().unwrap().iter().map(|b| json!({ "k": format!("pack/{}", b["title"].as_str().unwrap()), "pack": pack.to_string_lossy(), "id": b["id"], "h": b["hash"] })).collect();
            c.sync(crate::contract::args(json!({ "books": list }))).unwrap();
            let t0 = Instant::now();
            while !c.status()["ready"].as_bool().unwrap() {
                assert!(t0.elapsed() < Duration::from_secs(20), "not indexed");
                std::thread::sleep(Duration::from_millis(50));
            }
        };
        books(&c);
        let found = |c: &Corpus| {
            let r = c.search(&json!({ "terms": [{ "alts": ["ארצ"] }] })).unwrap();
            let mut v: Vec<String> = r["items"].as_array().unwrap().iter().map(|i| format!("{} {} {} {}", i["k"].as_str().unwrap(), i["l"], i["r"].as_str().unwrap(), i["t"].as_str().unwrap())).collect();
            v.sort();
            v
        };
        let local = found(&c);
        assert_eq!(local.len(), 2, "{local:?}");
        // the ready index comes: the same results, and the books are no longer in the program's own index
        let r = install_pack_index(&data, &archive).unwrap();
        assert_eq!(r["books"], 2);
        assert!(!archive.exists());
        books(&c);
        let st = c.status();
        assert_eq!(st["packs"][0]["covered"], 2, "{st}");
        assert_eq!(found(&c), local);
        assert_eq!(c.reader.searcher().num_docs(), 0);
        // a new version of the pack: the changed book is indexed here, the other stays in the ready index
        mk(&pack, "2", "והארץ היתה שממה");
        books(&c);
        let st = c.status();
        assert_eq!(st["packs"][0]["covered"], 1, "{st}");
        assert_eq!(st["packs"][0]["total"], 2, "{st}");
        let now = found(&c);
        assert_eq!(now.len(), 2, "{now:?}");
        assert!(now.iter().any(|x| x.ends_with("והארץ היתה שממה")), "{now:?}");
        assert_eq!(c.reader.searcher().num_docs(), 1);
        // and after a restart the ready index is found again, with the books it holds
        let ps = load_pack_indexes(&data);
        assert_eq!(ps.len(), 1);
        assert_eq!(ps[0].id, "t");
        let st: String = c.db.lock().query_row("SELECT state FROM books WHERE key = 'pack/ספר'", [], |r| r.get(0)).unwrap();
        assert!(st.starts_with("pack\tt\t"), "{st}");
    }

    #[test]
    fn headings_and_structure() {
        assert_eq!(heading("<h2>פרק א</h2>"), Some((2, "פרק א".into())));
        assert_eq!(heading("  <H3 class=x>פסוק <b>ב</b></h3> סוף"), Some((3, "פסוק ב".into())));
        assert_eq!(heading("<hr>"), None);
        assert!(is_structured("<h1>ספר</h1>\nטקסט"));
        assert!(!is_structured("טקסט בלי כותרות"));
    }

    #[test]
    fn finds_candidate_lines_and_drops_removed_books() {
        let tmp = tempfile::tempdir().unwrap();
        let book = tmp.path().join("b.txt");
        std::fs::write(&book, "\u{FEFF}<h1>ספר</h1>\n<h2>פרק א</h2>\nבְּרֵאשִׁית בָּרָא אֱלֹהִים\r\nוְהָאָרֶץ הָיְתָה תֹהוּ\n<h2>פרק ב</h2>\nוַיְכֻלּוּ הַשָּׁמַיִם\n").unwrap();
        let plain = tmp.path().join("plain.txt");
        std::fs::write(&plain, "שורה בלי כותרות, הארץ\n").unwrap();
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let c = Corpus::open(&data).unwrap();
        let st = c.sync(crate::contract::args(json!({ "books": [{ "k": "lib/b.txt", "p": book.to_string_lossy() }, { "k": "lib/plain.txt", "p": plain.to_string_lossy() }] }))).unwrap();
        assert_eq!(st["books"], 2);
        let t0 = Instant::now();
        while !c.status()["ready"].as_bool().unwrap() {
            assert!(t0.elapsed() < Duration::from_secs(20), "not indexed");
            std::thread::sleep(Duration::from_millis(50));
        }
        // a text without headings is indexed as the reader shows it (converted: a title line, then its lines)
        assert_eq!(c.status()["skip"], json!([]));
        let r = c.search(&json!({ "terms": [{ "alts": ["כותרות"], "suf": false }] })).unwrap();
        assert_eq!(r["items"][0]["k"], "lib/plain.txt");
        assert_eq!(r["items"][0]["l"], 1);
        assert_eq!(r["items"][0]["t"], "שורה בלי כותרות, הארץ");
        // "והארץ" with prefixes and full spelling; line numbers as the reader counts them (the file's lines)
        let r = c.search(&json!({ "terms": [{ "alts": ["ארצ"], "suf": false }] })).unwrap();
        assert_eq!(r["total"], 2);
        // the order of books in the index is the order they were added (a HashMap's order here)
        let b = r["items"].as_array().unwrap().iter().find(|i| i["k"] == "lib/b.txt").unwrap().clone();
        assert_eq!(b["l"], 3);
        assert_eq!(b["r"], "פרק א");
        assert_eq!(b["t"], "וְהָאָרֶץ הָיְתָה תֹהוּ");
        // a suffix: "שמ" finds "השמים"
        let r = c.search(&json!({ "terms": [{ "alts": ["שמ"], "suf": true }] })).unwrap();
        assert_eq!(r["items"][0]["l"], 5);
        assert_eq!(r["items"][0]["t"], "וַיְכֻלּוּ הַשָּׁמַיִם");
        assert_eq!(r["items"][0]["r"], "פרק ב");
        // the whole search (find) over chosen books only, or without some books
        let fq = |extra: Value| {
            let mut a = json!({ "q": { "mode": "basic", "terms": [{ "text": "הארץ", "pre": true, "plene": true, "suf": false }] } });
            for (k, v) in extra.as_object().unwrap() {
                a[k] = v.clone();
            }
            let r = c.find(crate::contract::args(a.clone())).unwrap();
            let mut ks: Vec<String> = r["results"].as_array().unwrap().iter().map(|x| x["k"].as_str().unwrap().to_string()).collect();
            ks.sort();
            ks.dedup();
            ks
        };
        assert_eq!(fq(json!({})), vec!["lib/b.txt", "lib/plain.txt"]);
        assert_eq!(fq(json!({ "only": ["lib/plain.txt"] })), vec!["lib/plain.txt"]);
        assert_eq!(fq(json!({ "skip": ["lib/plain.txt"] })), vec!["lib/b.txt"]);
        assert!(fq(json!({ "only": [] })).is_empty());
        // two words that are not on the same line
        let r = c.search(&json!({ "terms": [{ "alts": ["בראשית"] }, { "alts": ["תהו"] }] })).unwrap();
        assert_eq!(r["total"], 0);
        // the book changed after it was indexed: the reader is told to read it itself
        std::thread::sleep(Duration::from_millis(1100));
        std::fs::write(&book, "<h1>ספר</h1>\nוְהָאָרֶץ\n").unwrap();
        *c.last.lock() = None;
        let r = c.search(&json!({ "terms": [{ "alts": ["ארצ"], "suf": false }] })).unwrap();
        assert_eq!(r["stale"], json!(["lib/b.txt"]));
        assert_eq!(r["items"].as_array().unwrap().iter().map(|i| i["k"].clone()).collect::<Vec<_>>(), vec![json!("lib/plain.txt")]);
        // the book is removed from the library
        c.sync(crate::contract::args(json!({ "books": [] }))).unwrap();
        c.writer.lock().commit().unwrap();
        c.reader.reload().unwrap();
        *c.last.lock() = None;
        let r = c.search(&json!({ "terms": [{ "alts": ["ארצ"] }] })).unwrap();
        assert_eq!(r["total"], 0);
    }
}

#[cfg(test)]
mod ref_tests {
    use super::*;
    #[test]
    fn references_like_the_reader() {
        let mut v = vec![];
        refs_of_line(3, "כמו שנאמר (בראשית א, ג) וכן (שְׁמוֹת ב׳, ד׳) ועוד (בראשית ג ה) <b>(ביצה ב.)</b> (שמות א, א-ג) (בראשית א)", &mut v);
        let got: Vec<(String, String, String, String)> = v.iter().map(|r| (r.t.clone(), r.a.clone(), r.b.clone(), r.s.clone())).collect();
        assert_eq!(
            got,
            vec![
                ("בראשית".into(), "א".into(), "ג".into(), "".into()),
                ("שמות".into(), "ב׳".into(), "ד׳".into(), "".into()),
                ("בראשית".into(), "ג".into(), "ה".into(), "".into()),
                ("ביצה".into(), "ב".into(), "".into(), ".".into()),
                ("שמות".into(), "א".into(), "א".into(), "".into()),
            ]
        );
        let mut h = vec![];
        refs_of_line(0, "  <H1>ספר (בראשית א, א)</h1>", &mut h);
        refs_of_line(1, "<h2>(בראשית ב, א)</h2>", &mut h);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].line, 1);
    }
}
