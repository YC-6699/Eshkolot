//! Fast search in the reader's library ("חיפוש בספרייה").
//!
//! One Tantivy document per line of text, in a separate index (`<data>/corpus`), and the packs' ready indexes
//! beside it (`<data>/corpus-packs`). Since version 5 the index answers a search BY ITSELF: every word of a line
//! is kept as the search reads it (`rsearch::words_of`, `rsearch::norm_w`) at its place in the line, so the lines
//! that have the words — with their prefixes, spellings and endings, at their distance and in their order — are
//! found from the index alone, with no book opened (ixfind.rs); a book's text is read only for the few results
//! shown, for their words around. A search no index can answer exactly (parallels) takes its candidate lines from
//! the index and reads those.
//!
//! A pack index of the format before (version 4: each line's set of loose "skeleton" forms, no places) is still
//! read while the pack's new one is not here yet: it gives candidate lines, and each is read and checked
//! (`find`, as every search once was).
//!
//! A book is a key chosen by the reader (its path in the library) and a source: a file on the disk, a book
//! in an Otzaria .db, or a book of a book pack. Every book is indexed in the reader's own format, so line
//! numbers match the reader's: a text in the Otzaria format as it is (lines are read straight from the
//! file), and anything else (Word, PDF, ODT, RTF, JSON, a text without headings) as the engine converts it
//! for the reader (booktext.rs; lines are read from the converted text kept on the disk).

use crate::contract::{lenient, Nothing, Untyped};
#[cfg(test)]
use crate::okpack;
use crate::{booktext, ixfind, platform, rsearch};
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
use tantivy::tokenizer::{PreTokenizedString, TextAnalyzer, Token, WhitespaceTokenizer};
use tantivy::{doc, DocAddress, DocId, Index, IndexReader, IndexWriter, ReloadPolicy, Score, Searcher, SegmentOrdinal, SegmentReader, TantivyDocument, Term};

/// Raise when the way lines are indexed changes: every book is indexed again.
/// The index's format: an index made for a later version is not used; a pack's ready index of the version before
/// (`LEGACY`) is used as it was until the pack's new one comes.
pub const VERSION: u32 = 5;
/// The format before: a line's loose forms, with no places (a pack index downloaded by an earlier version).
pub const LEGACY: u32 = 4;
const TOKENIZER: &str = "ok_ws";
/// Marks kept among a line's words (no word begins with this character): a sentence begins at this place; the
/// line is a heading; the line has notes (the field `n` then holds its words with the notes').
pub const T_SENT: &str = "\u{1}s";
pub const T_HEAD: &str = "\u{1}h";
pub const T_NOTES: &str = "\u{1}n";

// ---------------------------------------------------------------- words, as the reader sees them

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

/// The words of a text as the index keeps them: each word as the search reads it (`rsearch::norm_w`) at its
/// place among the text's words (`rsearch::words_of`: the very places the matcher counts by), and a mark where a
/// new sentence begins. A word of no letters, or longer than any word, keeps its place and is not kept.
fn tokens_of(plain: &str, out: &mut Vec<Token>) {
    let (words, sent) = rsearch::words_of(plain);
    for (k, w) in words.iter().enumerate() {
        if k > 0 && sent[k] != sent[k - 1] {
            out.push(token(T_SENT.to_string(), k));
        }
        let n = rsearch::norm_w(w);
        if !n.is_empty() && n.len() <= 120 {
            out.push(token(n, k));
        }
    }
}
fn token(text: String, position: usize) -> Token {
    Token { offset_from: 0, offset_to: 0, position, text, position_length: 1 }
}
fn pre(tokens: Vec<Token>) -> PreTokenizedString {
    PreTokenizedString { text: String::new(), tokens }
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
/// A line is a document: its words without its notes (`w`), and, when it has notes, its words with them (`n`); a
/// heading is a document too, marked (`T_HEAD`), so a search may ask for the headings as well.
fn index_text(w: &IndexWriter, f: &F, ord: u64, text: &str, base: u64) -> Vec<Ref> {
    let mut refs = vec![];
    let mut head: [String; 7] = Default::default();
    let mut pos = base;
    for (i, raw) in text.split('\n').enumerate() {
        let off = pos;
        pos += raw.len() as u64 + 1;
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        refs_of_line(i as u64, line, &mut refs);
        let mut words = vec![];
        let mut d = TantivyDocument::default();
        if let Some((lv, t)) = heading(line) {
            // the heading's own place: the headings above it
            let reference = head[2..lv.max(2)].iter().filter(|h| !h.is_empty()).cloned().collect::<Vec<_>>().join(" · ");
            words.push(token(T_HEAD.to_string(), 0));
            tokens_of(&t, &mut words);
            head[lv] = t;
            for h in head.iter_mut().skip(lv + 1) {
                h.clear();
            }
            if words.len() < 2 {
                continue;
            }
            d.add_text(f.reference, reference);
        } else {
            let plain = rsearch::plain_of(line, false);
            tokens_of(&plain, &mut words);
            // its notes: the line's words with theirs, as a search that asks for the notes reads it
            let mut noted = vec![];
            if line.contains("<sup") || line.contains("footnote") {
                let full = rsearch::plain_of(line, true);
                if full != plain {
                    noted.push(token(T_NOTES.to_string(), 0));
                    tokens_of(&full, &mut noted);
                }
            }
            if words.is_empty() && noted.len() < 2 {
                continue;
            }
            if noted.len() > 1 {
                d.add_pre_tokenized_text(f.n, pre(noted));
            }
            d.add_text(f.reference, head[2..=5].iter().filter(|h| !h.is_empty()).cloned().collect::<Vec<_>>().join(" · "));
        }
        d.add_u64(f.book, ord);
        d.add_u64(f.line, i as u64);
        d.add_u64(f.off, off);
        d.add_u64(f.len, line.len() as u64);
        d.add_pre_tokenized_text(f.w, pre(words));
        let _ = w.add_document(d);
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
    let locked = crate::locks::guarded(&path)?;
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
        // (a book with a lock on it is never in the pack's own index, opened here or not: the index goes with the pack)
        let hash = if locked.contains(&id) && !crate::locks::is_locked(hash) { "" } else { hash };
        let text = if locked.contains(&id) { None } else { crate::booktext::text_of_pack_book(&path, id).ok().filter(|t| is_structured(t)) };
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
    // (a heading is a document too)
    let lines = {
        let s = index.reader()?.searcher();
        s.num_docs().saturating_sub(s.doc_freq(&Term::from_field_text(f.w, T_HEAD)).unwrap_or(0))
    };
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
                return Some(format!("{VERSION}{}{}|{len}|{mt}", crate::extract::pdf_mark(Path::new(p)), booktext::ocr_mark(Path::new(p)) + &crate::bookrich::mark(Path::new(p))));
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
            // a locked book (locks.rs): nothing of it is searched, as if it were not there
            if crate::locks::is_locked(h) {
                return None;
            }
            return Some(format!("{VERSION}|{h}"));
        }
        Some(format!("{VERSION}|{len}|{mt}"))
    }
    pub(crate) fn book_src(&self) -> booktext::Src {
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
    pub(crate) k: String,
    #[serde(flatten)]
    pub(crate) src: Source,
}

#[derive(Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusSyncArgs"))]
pub struct SyncArgs {
    /// Every book of the library the search should hold.
    pub(crate) books: Vec<BookIn>,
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
    // the library's list for the user's AI program (ai/mod.rs; kept only while that is turned on)
    crate::ai::note(data_dir, &a, false);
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
    /// the index's format: `VERSION`, or `LEGACY` (the lines' loose forms: candidates only, `find`)
    ver: u32,
    _index: Index,
    reader: IndexReader,
    db: Mutex<Connection>,
    /// every (work, hash) the index was made from — what it is up to date for — with the book's id in the pack
    /// index, or None for a book with no text to index (one map: these names are long, and there are tens of
    /// thousands of them)
    by_wh: HashMap<(String, String), Option<u64>>,
    /// where each book's lines are among the documents of each part of the index (`runs`), found once
    runs: OnceLock<Vec<Vec<Run>>>,
}

/// Documents `from`..`to` of a part of an index are lines of the book `book`.
#[derive(Clone, Copy)]
struct Run {
    from: u32,
    to: u32,
    book: u64,
}

/// The books of a part of an index, by its documents (a book's lines stand together, in a few stretches).
fn runs_of(seg: &SegmentReader) -> Vec<Run> {
    let mut out: Vec<Run> = vec![];
    let Ok(col) = seg.fast_fields().u64("book") else { return out };
    let n = seg.max_doc();
    let full = col.get_cardinality() == tantivy::columnar::Cardinality::Full;
    let mut buf = vec![0u64; 4096];
    let mut d = 0u32;
    while d < n {
        let len = ((n - d) as usize).min(buf.len());
        if full {
            col.values.get_range(d as u64, &mut buf[..len]);
        } else {
            for (i, b) in buf[..len].iter_mut().enumerate() {
                *b = col.first(d + i as u32).unwrap_or(u64::MAX);
            }
        }
        for (i, &b) in buf[..len].iter().enumerate() {
            let doc = d + i as u32;
            match out.last_mut() {
                Some(r) if r.book == b && r.to == doc => r.to = doc + 1,
                _ => out.push(Run { from: doc, to: doc + 1, book: b }),
            }
        }
        d += len as u32;
    }
    out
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
    /// the books' places in each part of the index
    fn runs(&self) -> &Vec<Vec<Run>> {
        self.runs.get_or_init(|| self.reader.searcher().segment_readers().iter().map(runs_of).collect())
    }
}

impl PackIx {
    fn open(dir: &Path) -> Result<PackIx> {
        let db = Connection::open_with_flags(dir.join("pack.sqlite"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let meta = |k: &str| db.query_row("SELECT value FROM meta WHERE key = ?1", params![k], |r| r.get::<_, String>(0));
        let ver: u32 = meta("corpus_version")?.parse().unwrap_or(0);
        if ver != VERSION && ver != LEGACY {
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
        if index.schema() != if ver == VERSION { schema().0 } else { schema4().0 } {
            return Err(anyhow!("a pack index of another format"));
        }
        index.tokenizers().register(TOKENIZER, TextAnalyzer::from(WhitespaceTokenizer::default()));
        let reader = index.reader_builder().reload_policy(ReloadPolicy::Manual).try_into()?;
        Ok(PackIx { id, version, books_hash, dir: dir.to_path_buf(), ver, _index: index, reader, db: Mutex::new(db), by_wh, runs: OnceLock::new() })
    }
}

/// How much free room inside `corpus.sqlite` is worth writing it anew (`shrink`)
#[cfg(not(test))]
const SHRINK_FROM: i64 = 32 * 1024 * 1024;
#[cfg(test)]
const SHRINK_FROM: i64 = 0;

/// Where the packs' ready indexes are kept
fn packs_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("corpus-packs")
}

/// The ready indexes of the data folder: the newest of each pack; the rest (an older one, a broken one,
/// one of another version) are deleted (at the start nothing holds them open).
fn load_pack_indexes(data_dir: &Path) -> Vec<Arc<PackIx>> {
    let d = packs_dir(data_dir);
    crate::packget::sweep(&d, Path::new(""));
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(&d).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    dirs.sort();
    let mut by_id: HashMap<String, Arc<PackIx>> = HashMap::new();
    for p in dirs {
        if !p.is_dir() {
            // (the beginning of an index whose download was cut off is gone on with, packget.rs)
            let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if ![".okindex", ".okindex.part", ".okindex.part.of"].iter().any(|x| name.ends_with(x)) {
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
                // the dirs are numbered in the order they came: a later one replaces an earlier one, but never an
                // index of the format before one of this format
                if by_id.get(&ix.id).is_some_and(|old| old.ver > ix.ver) {
                    drop(ix);
                    let _ = std::fs::remove_dir_all(&p);
                    continue;
                }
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
    let ver = ix.ver;
    let of = ix.id.clone();
    drop(ix);
    let fin = d.join(format!("{id}-{n}"));
    std::fs::rename(root, &fin)?;
    // (only after the move: the first opening of the corpus here clears what was left half unpacked, the `.tmp`)
    let c = get(data_dir)?;
    // an index of the format before never takes the place of one of this format
    if c.packs.read().iter().any(|x| x.id == of && x.ver > ver) {
        let _ = std::fs::remove_dir_all(&fin);
        return Err(anyhow!("האינדקס שבשימוש חדש יותר"));
    }
    let ix = Arc::new(PackIx::open(&fin)?);
    let out = json!({ "id": ix.id, "version": ix.version, "books_hash": ix.books_hash, "books": ix.books() });
    c.add_pack_index(ix);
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
    /// that index's format (`VERSION`; one of the format before, `LEGACY`, is still searched, more slowly)
    pub format: Option<u32>,
    /// that index holds words of books a lock is on in the pack (`index_holds_guarded`)
    pub guarded: bool,
}

/// A pack's books by id: its id (the pack's own), and each book's (work, hash)
struct PackCat {
    id: String,
    books: HashMap<i64, (String, String)>,
}

#[derive(Clone, Copy)]
pub(crate) struct F {
    pub book: Field,
    pub line: Field,
    /// the line's words, each at its place (without the notes)
    pub w: Field,
    /// a line with notes: its words with theirs
    pub n: Field,
    pub off: Field,
    pub len: Field,
    pub reference: Field,
}
/// The fields of the format before (`LEGACY`): `words` = the line's loose forms.
#[derive(Clone, Copy)]
struct F4 {
    words: Field,
    reference: Field,
}

struct Cached {
    key: String,
    hits: Vec<Hit>,
    /// the searchers the hits came from (their documents are read from the same ones), each with its field of
    /// the line's place
    searchers: Vec<(Searcher, Field)>,
    /// a matcher for each thread of the search (parallels: with the passage's seeds, `par_about`)
    each: Vec<Arc<Mutex<rsearch::Search>>>,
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
    /// the last search the index answered by itself (`found`)
    fast: Mutex<Vec<Arc<Found>>>,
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
    // every word at its place; no norms (nothing is scored by a line's length)
    let words = || TextOptions::default().set_indexing_options(TextFieldIndexing::default().set_tokenizer(TOKENIZER).set_index_option(IndexRecordOption::WithFreqsAndPositions).set_fieldnorms(false));
    let f = F {
        book: b.add_u64_field("book", INDEXED | FAST),
        line: b.add_u64_field("line", FAST),
        w: b.add_text_field("w", words()),
        n: b.add_text_field("n", words()),
        off: b.add_u64_field("off", FAST),
        len: b.add_u64_field("len", FAST),
        reference: b.add_text_field("ref", STORED),
    };
    (b.build(), f)
}
/// The schema of the format before (`LEGACY`), to read a pack index made with it.
fn schema4() -> (Schema, F4) {
    let mut b = Schema::builder();
    let words = TextOptions::default().set_indexing_options(TextFieldIndexing::default().set_tokenizer(TOKENIZER).set_index_option(IndexRecordOption::Basic));
    b.add_u64_field("book", INDEXED | FAST);
    b.add_u64_field("line", FAST);
    let words = b.add_text_field("words", words);
    b.add_u64_field("off", FAST);
    b.add_u64_field("len", FAST);
    let reference = b.add_text_field("ref", STORED);
    (b.build(), F4 { words, reference })
}

static OPEN: OnceLock<Mutex<HashMap<PathBuf, Arc<Corpus>>>> = OnceLock::new();

/// Nothing was searched for a while (`rest.rs`): the last search's candidates, kept for its next pages, are given
/// back with the index readers they hold, the forms of the last words searched (`ixfind::rest`), and the
/// databases' page caches. A next page asked after that is
/// searched again.
pub(crate) fn rest() {
    crate::ixfind::rest();
    let all: Vec<Arc<Corpus>> = OPEN.get().map(|m| m.lock().values().cloned().collect()).unwrap_or_default();
    for c in all {
        *c.last.lock() = None;
        // the answers the index gave (`found`): the window asks again when it needs more of one (`gone`)
        c.fast.lock().clear();
        c.shrink();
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
            fast: Mutex::new(vec![]),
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

    /// The list of books the window gave last, when it gave one in this run.
    pub(crate) fn last_list(&self) -> Option<SyncArgs> {
        let last = self.last_sync.lock().clone()?;
        serde_json::from_value(last.get()).ok()
    }

    /// The reader's list of books: new and changed ones are indexed in the background, removed ones are dropped.
    pub fn sync(&self, a: SyncArgs) -> Result<Value> {
        *self.last_sync.lock() = Some(Arc::new(crate::libscan::Packed::of(&a)));
        self.fast.lock().clear();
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
            self.fast.lock().clear();
            // the files of what went: the commit could not delete those the reader still held open (Windows)
            let _ = self.writer.lock().garbage_collect_files().wait();
            crate::rest::used(); // (its room on the disk is given back when nothing is searched: `shrink`)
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

    /// Gives back to the disk the room of what was taken out of `corpus.sqlite` (the references of thousands of books
    /// that a pack's ready index now serves): SQLite keeps it for itself otherwise.
    /// Every search waits while it is done, so it is done only when nothing was searched for a while (`rest`).
    fn shrink(&self) {
        let db = self.db.lock();
        let of = |q: &str| db.query_row(q, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
        let (free, all, page) = (of("PRAGMA freelist_count"), of("PRAGMA page_count"), of("PRAGMA page_size"));
        if free * page > SHRINK_FROM && free * 2 > all {
            let _ = db.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
        }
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
                json!({ "id": ix.id, "version": ix.version, "books_hash": ix.books_hash, "books": ix.books(), "covered": covered, "total": total, "format": ix.ver })
            })
            .collect();
        json!({ "books": bs.by_key.len(), "ok": ok, "pending": pending, "skip": skip, "ready": pending == 0 && !bs.by_key.is_empty(), "corpus_version": VERSION, "corpus_legacy": LEGACY, "legacy": self.packs.read().iter().any(|x| x.ver != VERSION), "packs": packs })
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
        self.fast.lock().clear();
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
        // parallels begin where they begin in the index's books (`par_about`)
        if s.is_par() {
            let (seeds, weights) = self.par_about(&s.par_words);
            s.par_seeds(&seeds, &weights);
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
}

impl Corpus {
    /// The parts of the index of this format: the library's own, and the packs' ready indexes of this format.
    fn fresh(&self) -> Vec<(Searcher, Option<Arc<PackIx>>)> {
        let mut v = vec![(self.reader.searcher(), None)];
        v.extend(self.packs.read().iter().filter(|x| x.ver == VERSION).map(|x| (x.reader.searcher(), Some(x.clone()))));
        v
    }
    /// The packs' ready indexes of the format before (candidates only).
    fn legacy(&self) -> Vec<Arc<PackIx>> {
        self.packs.read().iter().filter(|x| x.ver == LEGACY).cloned().collect()
    }

    /// The candidate lines of a query in the packs' indexes of the format before (only books of the library whose
    /// text is there), in the order of the books and their lines; the searchers they came from are added to `searchers`.
    fn candidates4(&self, q: &dyn Query, searchers: &mut Vec<(Searcher, Field)>) -> Result<Vec<Hit>> {
        let mut hits = vec![];
        let bs = self.books.read();
        for ix in self.legacy() {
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
            searchers.push((s, schema4().1.reference));
        }
        Ok(hits)
    }

    /// The words of this format's indexes that are a word of a passage, loosely (`rsearch::loose_w`: ו and י past
    /// its first letter do not count), in one part of the index.
    fn loose_forms(&self, seg: &SegmentReader, w: &str) -> Vec<String> {
        let l = rsearch::loose_w(w);
        let mut pat = String::new();
        for (i, c) in l.chars().enumerate() {
            if i > 0 {
                pat.push_str("[וי]*");
            }
            pat.push_str(&regex_escape(&c.to_string()));
        }
        pat.push_str("[וי]*");
        ixfind::dict_words(seg, &self.f, &pat, &|v| rsearch::loose_w(v) == l).unwrap_or_default()
    }

    /// Parallels in this format's indexes: the lines in which a seed's words stand one after the other, and those that
    /// have all the passage's words near one another (`PAR_NEAR`; of very many, the `PAR_ALL` where they are closest).
    fn par_candidates(&self, words: &[String], seeds: &[(usize, usize)], searchers: &mut Vec<(Searcher, Field)>) -> Result<Vec<Hit>> {
        let mut hits = vec![];
        let mut runs: Vec<&[String]> = seeds.iter().map(|&(i, n)| &words[i..i + n]).collect();
        runs.sort();
        runs.dedup();
        let mut own: Vec<&str> = vec![];
        for w in words {
            if !own.iter().any(|x| rsearch::loose_w(x) == rsearch::loose_w(w)) {
                own.push(w);
            }
        }
        let mut near: Vec<(u32, Hit)> = vec![];
        for (s, pack) in self.fresh() {
            let n = searchers.len() as u32;
            let map = pack.as_ref().map(|ix| self.books.read().cov.get(&ix.id).cloned().unwrap_or_default());
            for (so, seg) in s.segment_readers().iter().enumerate() {
                let mut forms: HashMap<&str, Vec<String>> = HashMap::new();
                let mut docs: Vec<u32> = vec![];
                for r in &runs {
                    let run: Vec<Vec<String>> = r.iter().map(|w| forms.entry(w.as_str()).or_insert_with(|| self.loose_forms(seg, w)).clone()).collect();
                    docs.extend(ixfind::phrase_docs(seg, &self.f, &run, None)?);
                }
                docs.sort_unstable();
                docs.dedup();
                let all: Vec<Vec<String>> = own.iter().map(|&w| forms.entry(w).or_insert_with(|| self.loose_forms(seg, w)).clone()).collect();
                let mut far = ixfind::near_docs(seg, &self.f, &all, rsearch::PAR_NEAR)?;
                far.retain(|x| docs.binary_search(&x.0).is_err());
                let ff = seg.fast_fields();
                let (book, line, off, len) = (ff.u64("book")?, ff.u64("line")?, ff.u64("off")?, ff.u64("len")?);
                for (d, apart) in docs.into_iter().map(|d| (d, None)).chain(far.into_iter().map(|x| (x.0, Some(x.1)))) {
                    let (Some(b), Some(l), Some(o), Some(ln)) = (book.first(d), line.first(d), off.first(d), len.first(d)) else { continue };
                    let ord = match &map {
                        Some(m) => match m.get(&b) {
                            Some(o) => *o,
                            None => continue,
                        },
                        None => b,
                    };
                    let h = Hit { book: ord, line: l, off: o, len: ln, addr: DocAddress::new(so as u32, d), ix: n };
                    match apart {
                        Some(a) => near.push((a, h)),
                        None => hits.push(h),
                    }
                }
            }
            searchers.push((s, self.f.reference));
        }
        near.sort_by_key(|x| x.0);
        near.truncate(PAR_ALL);
        hits.extend(near.into_iter().map(|x| x.1));
        Ok(hits)
    }

    /// A pack file's catalog (its id and each book's work and hash), read once for each version of the file.
    fn pack_cat(&self, pack: &str) -> Option<Arc<PackCat>> {
        // the pack's own version says when its books changed (a file's time can stay the same after a fast update)
        let v = crate::okpack::version_info(Path::new(pack)).ok()?;
        let sig = format!("{}|{}|{}|{}", v.id(), v.version.as_deref().unwrap_or(""), v.books_hash.as_deref().unwrap_or(""), crate::locks::turn());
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
        // (the very same folder when the corpus was opened only now, and found it by itself: `put_in_place`)
        let old: Vec<Arc<PackIx>> = ps.iter().filter(|x| x.id == ix.id && x.dir != ix.dir).cloned().collect();
        ps.retain(|x| x.id != ix.id);
        ps.push(ix);
        drop(ps);
        *self.last.lock() = None;
        self.fast.lock().clear();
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
        Some(PackCover { id: cat.id.clone(), books: cat.books.len(), covered, index: ix.is_some(), version: ix.as_ref().map(|x| x.version.clone()), format: ix.as_ref().map(|x| x.ver), guarded: self.index_holds_guarded(pack, &cat.id) })
    }

    /// The ready index in use of the pack `pack_id` was made before a lock was put on some of the pack's books (`pack` =
    /// the pack file), and holds their words: it serves here only one who may read them (their text's hash is not the
    /// pack's now), and it never leaves this computer. When it cannot be told, it is taken to hold them.
    pub fn index_holds_guarded(&self, pack: &str, pack_id: &str) -> bool {
        let Some(ix) = self.packs.read().iter().find(|x| x.id == pack_id).cloned() else { return false };
        match crate::locks::guarded_works(pack) {
            Ok(works) => !works.is_empty() && ix.by_wh.iter().any(|((w, _), id)| id.is_some() && works.contains(w)),
            Err(_) => true,
        }
    }

    /// The pack was removed from the program: its ready index goes too (a big library's index takes much room).
    pub fn remove_pack_index(&self, pack_id: &str) {
        let mut ps = self.packs.write();
        let old: Vec<Arc<PackIx>> = ps.iter().filter(|x| x.id == pack_id).cloned().collect();
        ps.retain(|x| x.id != pack_id);
        drop(ps);
        *self.last.lock() = None;
        self.fast.lock().clear();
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
        let words = schema4().1.words;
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
            let q: Box<dyn Query> = if suf { Box::new(RegexQuery::from_pattern(&format!("{}.*", regex_escape(&st)), words)?) } else { Box::new(TermQuery::new(Term::from_field_text(words, &st), IndexRecordOption::Basic)) };
            shoulds.push((Occur::Should, q));
        }
        Ok(if shoulds.is_empty() { None } else { Some(Box::new(BooleanQuery::new(shoulds))) })
    }

    /// The search that READS its candidate lines (rsearch.rs): the parallels, and any search in the books of a pack
    /// whose ready index is still of the format before (`LEGACY`) — a search of words in this format's indexes is
    /// answered by the index itself (`found`, `rows`). Answers the matching lines found from candidate `from` on, at
    /// most `limit` of them and for about a quarter of a second:
    /// { results: [{k, l, r, snip, score, words}], next, done, candidates, stale, ms }.
    pub fn find(&self, a: FindArgs) -> Result<Value> {
        let t0 = Instant::now();
        // the candidates of a search are kept for its next pages: known by the search itself
        let key = format!("find|{}|{}", self.gen.load(Ordering::SeqCst), serde_json::to_string(&a.q).unwrap_or_default());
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
        let (hits, searchers, each): (Vec<Hit>, Vec<(Searcher, Field)>, Vec<Arc<Mutex<rsearch::Search>>>) = {
            let mut last = self.last.lock();
            if last.as_ref().map(|c| c.key != key).unwrap_or(true) {
                let mut searchers = vec![];
                let mut hits;
                // parallels: the runs of the passage that may begin a match (not the very common ones)
                let (seeds, weights) = if s.is_par() { self.par_about(&s.par_words) } else { Default::default() };
                if s.is_par() {
                    hits = self.par_candidates(&s.par_words, &seeds, &mut searchers)?;
                    // in an index of the format before: a line that holds all the words of a seed
                    if !self.legacy().is_empty() {
                        let mut runs: Vec<Vec<String>> = seeds.iter().map(|&(i, n)| s.par_words[i..i + n].iter().map(|w| skel(w)).collect::<Vec<_>>()).filter(|r| r.iter().all(|w| !w.is_empty())).collect();
                        // and one that has all the passage's words
                        runs.push(s.par_words.iter().map(|w| skel(w)).filter(|w| !w.is_empty()).collect());
                        runs.sort();
                        runs.dedup();
                        let shoulds: Vec<(Occur, Box<dyn Query>)> = runs.iter().map(|r| (Occur::Should, self.all_of(r))).collect();
                        hits.extend(self.candidates4(&BooleanQuery::new(shoulds), &mut searchers)?);
                    }
                } else if self.legacy().is_empty() {
                    hits = vec![];
                } else {
                    let mut musts: Vec<(Occur, Box<dyn Query>)> = vec![];
                    for t in s.terms.iter().filter(|t| t.indexable()) {
                        if let Some(q) = self.term_query(&t.alts, t.suf)? {
                            musts.push((Occur::Must, q));
                        }
                    }
                    // only patterns or approximate words: every line is a candidate
                    let q: Box<dyn Query> = if musts.is_empty() { Box::new(tantivy::query::AllQuery) } else { Box::new(BooleanQuery::new(musts)) };
                    hits = self.candidates4(&*q, &mut searchers)?;
                }
                hits.sort_unstable_by_key(|h| (h.book, h.line));
                // a matcher for each thread, kept with the candidates: it remembers the words it tested, and the
                // pages of one search test the same words again and again
                let mut each = vec![];
                for _ in 0..search_pool().current_num_threads() {
                    let mut t = rsearch::Search::new(qin.clone()).map_err(|e| anyhow!(e))?;
                    t.par_seeds(&seeds, &weights);
                    each.push(Arc::new(Mutex::new(t)));
                }
                *last = Some(Cached { key: key.clone(), hits, searchers, each });
            }
            match last.as_ref() {
                Some(c) => (c.hits.get(from..).unwrap_or(&[]).to_vec(), c.searchers.clone(), c.each.clone()),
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

    /// A line holding every one of these index words (an index of the format before).
    fn all_of(&self, words: &[String]) -> Box<dyn Query> {
        let f = schema4().1.words;
        Box::new(BooleanQuery::new(words.iter().map(|w| (Occur::Must, Box::new(TermQuery::new(Term::from_field_text(f, w), IndexRecordOption::Basic)) as Box<dyn Query>)).collect()))
    }

    /// Parallels: the runs of the passage's words (`words`, normalised) that may begin a match, as (first word,
    /// number of words). From each word, the shortest run of two to four words that the library has one after the
    /// other in at most `PAR_COMMON` lines; a word whose runs are all more common begins none (אמר רבי, את השמים
    /// alone make no parallel). When no run is so rare, the rarest one.
    /// And what each word weighs, by the number of lines it stands in (`smart_weights`).
    fn par_about(&self, words: &[String]) -> (Vec<(usize, usize)>, Vec<u8>) {
        // the pages of one search ask again: the last passage's answer is kept while the index is the same
        static LAST: parking_lot::Mutex<Option<(String, (Vec<(usize, usize)>, Vec<u8>))>> = parking_lot::Mutex::new(None);
        let key = format!("{}|{}|{}", self.data_dir.display(), self.gen.load(Ordering::SeqCst), words.join(" "));
        if let Some((k, runs)) = LAST.lock().as_ref() {
            if *k == key {
                return runs.clone();
            }
        }
        let about = self.par_about_now(words);
        *LAST.lock() = Some((key, about.clone()));
        about
    }

    fn par_about_now(&self, words: &[String]) -> (Vec<(usize, usize)>, Vec<u8>) {
        let fresh = self.fresh();
        let old: Vec<Searcher> = self.legacy().iter().map(|ix| ix.reader.searcher()).collect();
        let sk: Vec<String> = words.iter().map(|w| skel(w)).collect();
        // the passage's words as each part of this format's indexes writes them
        let segs: Vec<&SegmentReader> = fresh.iter().flat_map(|(s, _)| s.segment_readers().iter()).collect();
        let forms: Vec<Vec<Vec<String>>> = segs.iter().map(|seg| words.iter().map(|w| self.loose_forms(seg, w)).collect()).collect();
        // in how many lines a run of the words stands (at most a little over `PAR_COMMON` is counted)
        let count = |i: usize, n: usize| -> u64 {
            let mut c = 0u64;
            for (si, seg) in segs.iter().enumerate() {
                c += ixfind::phrase_docs(seg, &self.f, &forms[si][i..i + n], Some(PAR_COMMON as usize)).map(|d| d.len() as u64).unwrap_or(0);
                if c > PAR_COMMON {
                    return c;
                }
            }
            if !old.is_empty() {
                let q = self.all_of(&sk[i..i + n]);
                c += old.iter().map(|s| s.search(&*q, &tantivy::collector::Count).unwrap_or(0) as u64).sum::<u64>();
            }
            c
        };
        let mut counted: HashMap<(usize, usize), u64> = HashMap::new();
        let mut runs = vec![];
        let mut rarest: Option<(u64, usize, usize)> = None;
        for i in 0..sk.len().saturating_sub(1) {
            if sk[i].is_empty() || sk[i + 1].is_empty() {
                continue;
            }
            // counting lines of common words takes time: a long passage has enough rarer runs
            if counted.len() >= PAR_COUNTS {
                continue;
            }
            for n in 2..=4.min(sk.len() - i) {
                if sk[i..i + n].iter().any(|w| w.is_empty()) {
                    break;
                }
                let c = *counted.entry((i, n)).or_insert_with(|| count(i, n));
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
        let mut lines = vec![0u64; words.len()];
        for (si, seg) in segs.iter().enumerate() {
            for (i, n) in lines.iter_mut().enumerate() {
                *n += ixfind::docs_count(seg, &self.f, &forms[si][i]).unwrap_or(0);
            }
        }
        (runs, rsearch::smart_weights(&lines))
    }

    /// The matching lines of one book's candidates (all of one book), and the book's key when it changed since
    /// it was indexed (the reader then reads it itself).
    fn find_in_book(&self, s: &rsearch::Search, hits: &[Hit], searchers: &[(Searcher, Field)], skip: &HashSet<String>, only: Option<&HashSet<String>>) -> Result<(Vec<Value>, Option<String>)> {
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
                let (sr, rf) = &searchers[h.ix as usize];
                let d: TantivyDocument = sr.doc(h.addr)?;
                let r = d.get_first(*rf).and_then(|v| v.as_str()).unwrap_or("");
                out.push(rsearch::hit_json(&k, h.line, r, &hit));
            }
        }
        Ok((out, None))
    }
}

// ---------------------------------------------------------------- the search the index answers by itself

/// `corpus_hits`: a search of words in the whole library, answered by the index alone.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusHitsArgs"))]
pub struct HitsArgs {
    q: rsearch::QueryIn,
    /// Books (their keys) to leave out.
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    skip: Option<Vec<String>>,
    /// When given, only these books are searched: the window sends whichever of the two lists is shorter.
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    only: Option<Vec<String>>,
}
/// A book in which a search found lines.
#[derive(Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusHitsBook"))]
pub struct HitsBook {
    /// the book's key
    pub k: String,
    /// how many of its lines were found
    pub n: u32,
    /// the best of them (`rsearch::Search::relevance`)
    pub best: u8,
}
/// A form a word of the search was found in.
#[derive(Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusHitsForm"))]
pub struct HitsForm {
    pub w: String,
    /// in how many of the lines found
    pub n: u32,
    /// how near the form is to the word typed: 3 the word itself, 2 by its additions, 1 only another form of
    /// its root (`rsearch::Term::grade`)
    pub g: u8,
}
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusHits"))]
pub struct Hits {
    /// The answer's name, for asking for its results (`corpus_rows`).
    pub id: String,
    /// Every line found.
    pub total: u64,
    /// The books they are in, in no order (the window orders them).
    pub books: Vec<HitsBook>,
    /// For each word of the search, the forms it was found in, most lines first.
    pub forms: Vec<Vec<HitsForm>>,
    /// Packs whose ready index is still of the format before are in use: their books are searched by `corpus_find`.
    pub legacy: bool,
    /// The smart search found plenty of lines that have every word, and took no line that lacks one
    /// (`SearchQuery::whole`): the books the index does not hold are to be read so too.
    pub whole: bool,
    /// The smart search: the other wordings of the words that the abbreviations dictionary knows (`abbr.rs`),
    /// those searched (with the lines each found) and those only offered.
    pub abbr: Vec<crate::abbr::Site>,
    pub ms: u64,
    /// The search cannot be made (no words were typed).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub error: Option<String>,
}

/// `corpus_rows`: the results to show, of the books and in the order the window asks.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusRowsArgs"))]
pub struct RowsArgs {
    /// The answer of `corpus_hits` they are of.
    id: String,
    /// The results wanted, book by book.
    want: Vec<RowsWant>,
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusRowsWant"))]
pub struct RowsWant {
    /// the book
    k: String,
    /// from which of its results, and how many
    #[serde(default)]
    from: u32,
    n: u32,
    /// their order: 'rel' = the best first, else as they stand in the book
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<String>"))]
    by: String,
}
impl RowsWant {
    /// All of a book's results (at most `n`), as they stand in the book.
    pub(crate) fn all(k: &str, n: u32) -> RowsWant {
        RowsWant { k: k.to_string(), from: 0, n, by: String::new() }
    }
}
/// A result: a line found, with its words around.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusRow"))]
pub struct Row {
    pub k: String,
    /// its number among the book's results in the order asked
    pub i: u32,
    /// the line
    pub l: u64,
    /// the line's place in the book (its headings)
    pub r: String,
    /// the words around, the words found marked
    pub snip: String,
    /// the words found, as they are written
    pub words: Vec<String>,
    pub rel: u8,
}
#[derive(Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CorpusRows"))]
pub struct Rows {
    pub rows: Vec<Row>,
    /// Books that changed since they were indexed: the window searches them again when they are indexed anew.
    pub stale: Vec<String>,
    /// The answer asked of is no longer kept (several searches were made since, or the library changed): the
    /// window searches again.
    pub gone: bool,
}

/// `corpus_hits`
pub(crate) fn corpus_hits(data_dir: &Path, a: HitsArgs) -> Result<Hits> {
    let t0 = Instant::now();
    let c = get(data_dir)?;
    let legacy = !c.legacy().is_empty();
    Ok(match c.found(&a.q, a.skip, a.only) {
        Ok(f) => Hits { legacy, ms: t0.elapsed().as_millis() as u64, ..f.told() },
        Err(e) => Hits { id: String::new(), total: 0, books: vec![], forms: vec![], legacy, whole: false, abbr: vec![], ms: 0, error: Some(e.to_string()) },
    })
}
/// `corpus_rows`
pub(crate) fn corpus_rows(data_dir: &Path, a: RowsArgs) -> Result<Rows> {
    let c = get(data_dir)?;
    crate::rest::used();
    let f = c.fast.lock().iter().find(|f| f.id == a.id).cloned();
    match f {
        Some(f) => c.rows(&f, &a.want),
        None => Ok(Rows { gone: true, ..Default::default() }),
    }
}

/// `corpus_hits` and `corpus_rows` for the engine's own use (the tools of the user's AI program, ai/tools.rs): the
/// answer itself is held by whoever asked, as an AI asks several searches at once and only a few answers are kept.
pub(crate) fn hits_for(data_dir: &Path, q: &rsearch::QueryIn, only: Option<Vec<String>>) -> Result<(Hits, Arc<Found>)> {
    let c = get(data_dir)?;
    let f = c.found(q, None, only)?;
    Ok((Hits { legacy: !c.legacy().is_empty(), ..f.told() }, f))
}
/// Is the book reached by a search of words: in the index, and not in a pack index of the format before (`old`:
/// those packs' ids), which `corpus_hits` leaves out.
fn searched_book(b: &Book, old: &[String]) -> bool {
    match b.state {
        State::Ok | State::Conv => true,
        State::Ready => b.cov.as_ref().is_some_and(|(pack, _)| !old.contains(pack)),
        State::Pending | State::Skip => false,
    }
}
/// Of these books, those a search of words does not reach: with no text, not in the index yet, or in a pack whose
/// index is still of the format before.
pub(crate) fn not_indexed<'a>(data_dir: &Path, keys: &'a [String]) -> Vec<&'a str> {
    let Ok(c) = get(data_dir) else { return vec![] };
    let old: Vec<String> = c.legacy().iter().map(|x| x.id.clone()).collect();
    let bs = c.books.read();
    keys.iter().filter(|k| !bs.by_key.get(*k).is_some_and(|b| searched_book(b, &old))).map(String::as_str).collect()
}
/// `want`: (book, how many of its best results).
pub(crate) fn rows_for(data_dir: &Path, f: &Found, want: &[(String, u32)]) -> Result<Vec<Row>> {
    let want: Vec<RowsWant> = want.iter().map(|(k, n)| RowsWant { k: k.clone(), from: 0, n: *n, by: "rel".into() }).collect();
    Ok(get(data_dir)?.rows(f, &want)?.rows)
}

/// a line found: its document (the searcher, the part of the index, the document) and how well it answers
#[derive(Clone, Copy)]
struct FHit {
    doc: u32,
    seg: u16,
    ix: u8,
    rel: u8,
}
struct FoundBook {
    ord: u64,
    k: String,
    n: u32,
    best: u8,
    /// its lines among `Found::hits`
    from: usize,
    kept: usize,
}
/// What a search found in the index: kept while its results are shown.
pub(crate) struct Found {
    key: String,
    pub(crate) id: String,
    q: rsearch::QueryIn,
    total: u64,
    books: Vec<FoundBook>,
    by_key: HashMap<String, usize>,
    hits: Vec<FHit>,
    searchers: Vec<Searcher>,
    /// each part's columns of the line's number and its place in the book's text
    cols: Vec<Vec<(Column<u64>, Column<u64>, Column<u64>)>>,
    forms: Vec<Vec<HitsForm>>,
    /// the other wordings of the search (`abbr.rs`), and those of them that were searched
    abbr: Vec<crate::abbr::Site>,
    also: Vec<crate::abbr::Variant>,
}
impl Found {
    /// The answer as it is told: how many lines, and in which books.
    fn told(&self) -> Hits {
        Hits {
            id: self.id.clone(),
            total: self.total,
            books: self.books.iter().map(|b| HitsBook { k: b.k.clone(), n: b.n, best: b.best }).collect(),
            forms: self.forms.clone(),
            legacy: false,
            whole: self.q.whole,
            abbr: self.abbr.clone(),
            ms: 0,
            error: None,
        }
    }
}
/// More lines than this are counted, book by book, but not kept (a word found in millions of lines).
const KEEP_HITS: usize = 2_000_000;
/// The answers kept: the search shown, and one or two asked beside it (a suggestion's count, "מי מביא").
const KEEP_FOUND: usize = 3;

impl Corpus {
    /// Every line of the library that answers a search of words, from the index alone (ixfind.rs): the library's
    /// own index and the packs' ready indexes of this format. The last search's answer is kept for its rows.
    pub(crate) fn found(&self, q: &rsearch::QueryIn, skip: Option<Vec<String>>, only: Option<Vec<String>>) -> Result<Arc<Found>> {
        let skip = skip.filter(|v| !v.is_empty());
        let key = {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            skip.hash(&mut h);
            only.hash(&mut h);
            format!("{}|{}|{:x}", self.gen.load(Ordering::SeqCst), serde_json::to_string(q).unwrap_or_default(), h.finish())
        };
        // (kept only to answer faster: given back when the engine rests, `rest`)
        crate::rest::used();
        {
            let mut kept = self.fast.lock();
            if let Some(i) = kept.iter().position(|f| f.key == key) {
                let f = kept.remove(i);
                kept.push(f.clone());
                return Ok(f);
            }
        }
        let mut s = rsearch::Search::new(q.clone()).map_err(|e| anyhow!(e))?;
        if s.is_par() {
            bail!("parallels are searched by their candidates");
        }
        // the smart search may do without a word — but where plenty of lines have every word, the lines that lack
        // one are not added: nobody reads that far, and of common words they are most of the library
        if s.q.smart && !s.q.whole && s.need() < s.terms.len() {
            let mut whole = q.clone();
            whole.whole = true;
            let f = self.found(&whole, skip.clone(), only.clone())?;
            if f.total >= rsearch::SMART_PLENTY {
                return Ok(f);
            }
        }
        // each word's weight, by how many lines of the library have it
        let mut q = std::borrow::Cow::Borrowed(q);
        if s.q.smart && s.q.weights.is_empty() && s.need() < s.terms.len() {
            let mut lines = vec![0u64; s.terms.len()];
            for (sr, _) in self.fresh() {
                for seg in sr.segment_readers() {
                    ixfind::term_lines(seg, &self.f, &s, &mut lines)?;
                }
            }
            q.to_mut().weights = rsearch::smart_weights(&lines);
            s = rsearch::Search::new(q.as_ref().clone()).map_err(|e| anyhow!(e))?;
        }
        let q: &rsearch::QueryIn = &q;
        // the other wordings of the words (an abbreviation's reading, a reading's abbreviation), each searched too
        let mut sites = crate::abbr::sites(q);
        let also = crate::abbr::variants(q, &sites);
        let also_s: Vec<rsearch::Search> = also.iter().filter_map(|v| rsearch::Search::new(v.q.clone()).ok()).collect();
        let skip: HashSet<String> = skip.unwrap_or_default().into_iter().collect();
        let only: Option<HashSet<String>> = only.map(|v| v.into_iter().collect());
        let narrowed = !skip.is_empty() || only.is_some();
        let pool = search_pool();
        let mut searchers = vec![];
        let mut cols = vec![];
        // (the book's place among `books`, the line)
        let mut all: Vec<(u32, FHit)> = vec![];
        let mut books: Vec<FoundBook> = vec![];
        let mut slot: HashMap<u64, u32> = HashMap::new();
        let mut forms: Vec<HashMap<String, u32>> = vec![HashMap::new(); s.terms.len()];
        let mut total = 0u64;
        for (sr, pack) in self.fresh() {
            let ix = searchers.len() as u8;
            // which of this index's books are searched: a book of the library, not left out
            let wanted = |bs: &Books, ord: u64| -> bool {
                match bs.keys.get(&ord) {
                    Some(k) => !skip.contains(k) && only.as_ref().is_none_or(|o| o.contains(k)),
                    None => false,
                }
            };
            for (so, seg) in sr.segment_readers().iter().enumerate() {
                // the documents of the books searched, and each stretch's book
                let own_runs;
                let runs: &Vec<Run> = match &pack {
                    Some(p) => match p.runs().get(so) {
                        Some(r) => r,
                        None => continue,
                    },
                    None => {
                        own_runs = runs_of(seg);
                        &own_runs
                    }
                };
                let mut ords: Vec<Option<u64>> = Vec::with_capacity(runs.len());
                let mut every = true;
                {
                    let bs = self.books.read();
                    let cov = pack.as_ref().and_then(|p| bs.cov.get(&p.id));
                    for r in runs {
                        let ord = match &pack {
                            Some(_) => cov.and_then(|m| m.get(&r.book)).copied(),
                            None => Some(r.book),
                        }
                        .filter(|o| wanted(&bs, *o));
                        every &= ord.is_some();
                        ords.push(ord);
                    }
                }
                let allowed = if every && !narrowed {
                    None
                } else {
                    let mut b = ixfind::Bits::new(seg.max_doc());
                    for (r, o) in runs.iter().zip(&ords) {
                        if o.is_some() {
                            b.set_range(r.from, r.to);
                        }
                    }
                    Some(b)
                };
                if allowed.as_ref().is_some_and(|b| b.is_empty()) {
                    continue;
                }
                let mut f = ixfind::seg_found(seg, &self.f, &s, allowed.as_ref(), pool)?;
                if also_s.len() == also.len() {
                    for (v, vs) in also.iter().zip(&also_s) {
                        let more = ixfind::seg_found(seg, &self.f, vs, allowed.as_ref(), pool)?;
                        sites[v.site].lines += more.docs.len() as u32;
                        f.join(&more.docs, &more.rel, crate::abbr::LESS);
                    }
                }
                for (i, m) in f.found.into_iter().enumerate() {
                    for (w, n) in m {
                        *forms[i].entry(w).or_insert(0) += n;
                    }
                }
                total += f.docs.len() as u64;
                // each line's book: the lines come in the documents' order, and so do the books' stretches
                let mut ri = 0;
                let bs = self.books.read();
                for (d, rel) in f.docs.iter().zip(&f.rel) {
                    while ri < runs.len() && runs[ri].to <= *d {
                        ri += 1;
                    }
                    let Some(Some(ord)) = ords.get(ri) else { continue };
                    let sl = *slot.entry(*ord).or_insert_with(|| {
                        books.push(FoundBook { ord: *ord, k: bs.keys.get(ord).cloned().unwrap_or_default(), n: 0, best: 0, from: 0, kept: 0 });
                        (books.len() - 1) as u32
                    });
                    let b = &mut books[sl as usize];
                    b.n += 1;
                    b.best = b.best.max(*rel);
                    if all.len() < KEEP_HITS {
                        all.push((sl, FHit { doc: *d, seg: so as u16, ix, rel: *rel }));
                    }
                }
            }
            let mut cs = vec![];
            for seg in sr.segment_readers() {
                let ff = seg.fast_fields();
                cs.push((ff.u64("line")?, ff.u64("off")?, ff.u64("len")?));
            }
            cols.push(cs);
            searchers.push(sr);
        }
        // the lines by book
        let mut at = 0;
        for b in books.iter_mut() {
            b.from = at;
            at += b.n as usize;
        }
        let mut hits = vec![FHit { doc: 0, seg: 0, ix: 0, rel: 0 }; all.len()];
        if all.len() < at {
            // not all were kept: each book's place by what was kept of it
            let mut kept = vec![0usize; books.len()];
            for (sl, _) in &all {
                kept[*sl as usize] += 1;
            }
            let mut at = 0;
            for (b, k) in books.iter_mut().zip(&kept) {
                b.from = at;
                at += k;
            }
        }
        for (sl, h) in all {
            let b = &mut books[sl as usize];
            hits[b.from + b.kept] = h;
            b.kept += 1;
        }
        let forms: Vec<Vec<HitsForm>> = forms
            .into_iter()
            .enumerate()
            .map(|(i, m)| {
                let mut v: Vec<HitsForm> = m.into_iter().map(|(w, n)| HitsForm { g: s.terms[i].grade(&w), w, n }).collect();
                v.sort_by(|a, b| b.n.cmp(&a.n).then_with(|| a.w.cmp(&b.w)));
                v
            })
            .collect();
        let by_key = books.iter().enumerate().map(|(i, b)| (b.k.clone(), i)).collect();
        let id = {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            key.hash(&mut h);
            format!("{:x}", h.finish())
        };
        let f = Arc::new(Found { key, id, q: q.clone(), total, books, by_key, hits, searchers, cols, forms, abbr: sites, also });
        let mut kept = self.fast.lock();
        if kept.len() >= KEEP_FOUND {
            kept.remove(0);
        }
        kept.push(f.clone());
        Ok(f)
    }

    /// The books a search of words found lines in (their keys), in the library's order of books.
    pub(crate) fn found_books(&self, q: &rsearch::QueryIn, skip: &[String]) -> Result<(Arc<Found>, Vec<String>)> {
        let f = self.found(q, if skip.is_empty() { None } else { Some(skip.to_vec()) }, None)?;
        let mut v: Vec<(u64, String)> = f.books.iter().map(|b| (b.ord, b.k.clone())).collect();
        v.sort();
        Ok((f, v.into_iter().map(|x| x.1).collect()))
    }

    /// The results to show: for each book asked, its lines `from`.. in the order asked, each read from the book
    /// with its words around (the books side by side).
    pub(crate) fn rows(&self, f: &Found, want: &[RowsWant]) -> Result<Rows> {
        let pool = search_pool();
        let q = &f.q;
        // a matcher for each book read at once (it marks the words found in the line shown)
        let also = || -> Vec<rsearch::Search> { f.also.iter().filter_map(|v| rsearch::Search::new(v.q.clone()).ok()).collect() };
        let each: Vec<Mutex<(rsearch::Search, Vec<rsearch::Search>)>> = (0..want.len().clamp(1, pool.current_num_threads().max(1))).filter_map(|_| rsearch::Search::new(q.clone()).ok().map(|s| Mutex::new((s, also())))).collect();
        if each.is_empty() {
            return Ok(Rows::default());
        }
        let one = |w: &RowsWant| -> Result<(Vec<Row>, Option<String>)> {
            let Some(b) = f.by_key.get(&w.k).map(|&i| &f.books[i]) else { return Ok((vec![], None)) };
            // the book's lines found are kept as they stand in the book; by relevance the best come first
            let all = &f.hits[b.from..b.from + b.kept];
            let (from, n) = (w.from as usize, w.n.min(2000) as usize);
            let page: Vec<(usize, FHit)> = if w.by == "rel" {
                let mut ix: Vec<u32> = (0..all.len() as u32).collect();
                ix.sort_by_key(|&i| std::cmp::Reverse(all[i as usize].rel));
                ix.into_iter().enumerate().skip(from).take(n).map(|(at, i)| (at, all[i as usize])).collect()
            } else {
                all.iter().copied().enumerate().skip(from).take(n).collect()
            };
            let mut hits = Vec::with_capacity(page.len());
            for (_, h) in &page {
                let c = &f.cols[h.ix as usize][h.seg as usize];
                hits.push(Hit { book: b.ord, line: c.0.first(h.doc).unwrap_or(0), off: c.1.first(h.doc).unwrap_or(0), len: c.2.first(h.doc).unwrap_or(0), addr: DocAddress::new(h.seg as u32, h.doc), ix: h.ix as u32 });
            }
            let job = {
                let bs = self.books.read();
                bs.by_key.get(&w.k).map(|x| (x.src.clone(), x.sig.clone(), x.state))
            };
            let Some((src, sig, st)) = job else { return Ok((vec![], None)) };
            // changed since it was indexed: its lines are no longer where the index says
            let Some(mut text) = (if src.sig().as_deref() == Some(sig.as_str()) { BookBytes::open(self, &src, st, &hits).ok() } else { None }) else {
                return Ok((vec![], Some(w.k.clone())));
            };
            let s = each[rayon::current_thread_index().unwrap_or(0) % each.len()].lock();
            let mut out = Vec::with_capacity(hits.len());
            for (h, (i, fh)) in hits.iter().zip(&page) {
                let Ok(line) = text.line(h) else { continue };
                let d: TantivyDocument = f.searchers[h.ix as usize].doc(h.addr)?;
                let r = d.get_first(self.f.reference).and_then(|v| v.as_str()).unwrap_or("").to_string();
                // (a line that another wording of the search found, `abbr.rs`: its words, each at the place of
                // the word of the search it stands for)
                let other = || {
                    s.1.iter().zip(&f.also).find_map(|(vs, v)| {
                        let x = vs.test_line(&line)?;
                        let words = v.map.iter().map(|&(a, n)| x.words.get(a..a + n).map(|w| w.join(" ")).unwrap_or_default()).collect();
                        Some((x.snip, words))
                    })
                };
                let (snip, words) = match s.0.test_line(&line).map(|x| (x.snip, x.words)).or_else(other) {
                    Some(x) => x,
                    // (the index found it and the matcher does not: never, as both read a line alike; the line is
                    // still shown, by its beginning)
                    None => (rsearch::esc(&rsearch::plain_of(&line, false).chars().take(160).collect::<String>()), vec![]),
                };
                out.push(Row { k: w.k.clone(), i: *i as u32, l: h.line, r, snip, words, rel: fh.rel });
            }
            Ok((out, None))
        };
        let done: Vec<Result<(Vec<Row>, Option<String>)>> = if want.len() > 1 { pool.install(|| want.par_iter().map(one).collect()) } else { want.iter().map(one).collect() };
        let mut out = Rows::default();
        for r in done {
            let (rows, stale) = r?;
            out.rows.extend(rows);
            out.stale.extend(stale);
        }
        Ok(out)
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
/// (`par_about`), and at most `PAR_COUNTS` such counts are made for one passage.
const PAR_COMMON: u64 = 5000;
const PAR_COUNTS: usize = 40;
/// Parallels: how many lines that only have all the passage's words, not one after the other, are read.
const PAR_ALL: usize = 5000;

/// The threads that read the candidates' books of a search side by side: the user waits for them, so they run
/// at normal priority, and one core is left for the window.
pub(crate) fn search_pool() -> &'static rayon::ThreadPool {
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
    fn a_book_of_an_older_pack_index_is_not_said_to_be_searched() {
        let book = |state, cov: Option<(String, u64)>| Book { ord: 1, src: Source::File { p: "א.txt".into() }, sig: String::new(), state, cov };
        let old = vec!["old".to_string()];
        assert!(searched_book(&book(State::Ok, None), &old));
        assert!(searched_book(&book(State::Ready, Some(("new".into(), 1))), &old));
        assert!(!searched_book(&book(State::Ready, Some(("old".into(), 1))), &old));
        assert!(!searched_book(&book(State::Pending, None), &old) && !searched_book(&book(State::Skip, None), &old));
    }

    #[test]
    fn words_like_the_reader() {
        assert_eq!(norm_w("בְּרֵאשִׁית"), "בראשית");
        assert_eq!(norm_w("ר\"ת"), "רת");
        assert_eq!(norm_w("שָׁלוֹם"), "שלומ");
        assert_eq!(skel("שלומ"), "שלמ");
        assert_eq!(skel("בי"), "ב");
        // a line's words as the index keeps them: each at its place, a mark where a new sentence begins, and
        // words joined by a maqaf apart
        let mut v = vec![];
        tokens_of("וַיְהִי־אוֹר. וירא", &mut v);
        let got: Vec<(String, usize)> = v.iter().map(|t| (t.text.clone(), t.position)).collect();
        assert_eq!(got, vec![("ויהי".to_string(), 0), ("אור".to_string(), 1), (T_SENT.to_string(), 2), ("וירא".to_string(), 2)]);
    }

    /// A search of words with the additions, as the window sends it: the lines found, in the books' order.
    fn seek(c: &Corpus, terms: Value, extra: Value) -> (Vec<(String, u64, String, String)>, Vec<String>) {
        let mut q = json!({ "mode": "basic", "terms": terms });
        let mut skip = None;
        let mut only = None;
        for (k, v) in extra.as_object().unwrap() {
            match k.as_str() {
                "skip" => skip = serde_json::from_value(v.clone()).unwrap(),
                "only" => only = serde_json::from_value(v.clone()).unwrap(),
                _ => q[k] = v.clone(),
            }
        }
        let qin: rsearch::QueryIn = serde_json::from_value(q).unwrap();
        let f = c.found(&qin, skip.clone(), only.clone()).unwrap();
        let want: Vec<RowsWant> = f.books.iter().map(|b| RowsWant::all(&b.k, 100)).collect();
        assert_eq!(f.total, f.books.iter().map(|b| b.n as u64).sum::<u64>());
        let r = c.rows(&f, &want).unwrap();
        let mut v: Vec<(String, u64, String, String)> = r.rows.into_iter().map(|x| (x.k, x.l, x.r, x.snip.replace("<mark>", "").replace("</mark>", ""))).collect();
        v.sort();
        (v, r.stale)
    }
    fn word(w: &str) -> Value {
        json!([{ "text": w, "pre": true, "plene": true, "suf": false }])
    }

    /// The index answers a search by itself (ixfind.rs), and its answer must be the matcher's own (rsearch.rs),
    /// which reads the line: for many searches, the lines found and how well each answers are compared.
    #[test]
    fn the_index_answers_as_the_matcher_does() {
        let tmp = tempfile::tempdir().unwrap();
        let lines: Vec<String> = [
            "<h1>ספר הבדיקה</h1>",
            "<h2>פרק א</h2>",
            "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃",
            "וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל־פְּנֵי תְהוֹם וְרוּחַ אֱלֹהִים מְרַחֶפֶת עַל־פְּנֵי הַמָּיִם׃",
            "וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי־אוֹר׃",
            "וירא אלהים את האור כי טוב. ויבדל אלהים בין האור ובין החשך: ויקרא אלהים לאור יום.",
            "<h2>פרק ב</h2>",
            "אמר רבי יוחנן משום רבי שמעון בן יוחי, כל האומר דבר בשם אומרו מביא גאולה לעולם.",
            "נר חנוכה מצוה להניחה על פתח ביתו מבחוץ, ובשעת הסכנה מניחה על שולחנו ודיו.",
            "מצות נר חנוכה<sup>א</sup> נר איש וביתו. <i class=\"footnote\">הערה על נרות חנוכה והמהדרין</i> והמהדרין נר לכל אחד ואחד.",
            "ספרים רבים נכתבו בענין זה, וספריהם של הראשונים קודמים לספרי האחרונים; עיין בספרו.",
            "הוועד התכנס בשבועות. ועת לכל חפץ, והועד חזר ונתכנס.",
            "שלום רב לאוהבי תורתך ואין למו מכשול! השלום והברכה? שלומות.",
            "אור חדש על ציון תאיר ונזכה כולנו מהרה לאורו",
            "דבר אחר: האור הזה, אורה של תורה. אורות מאופל אמר ויהי.",
            "<h3>סימן תרע</h3>",
            "דברים האסורים והמותרים בימי חנוכה, ובו ג' סעיפים. אין להדליק נרות בשמן שריפה",
            "כתיב \"ויהי ערב ויהי בקר\" (בראשית א, ה) ר\"ת וכו'",
            "",
            "abc def 123 אבג",
        ]
        .iter()
        .map(|x| x.to_string())
        .collect();
        let book = tmp.path().join("b.txt");
        std::fs::write(&book, lines.join("\n")).unwrap();
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let c = Corpus::open(&data).unwrap();
        c.sync(crate::contract::args(json!({ "books": [{ "k": "b", "p": book.to_string_lossy() }] }))).unwrap();
        let t0 = Instant::now();
        while !c.status()["ready"].as_bool().unwrap() {
            assert!(t0.elapsed() < Duration::from_secs(20), "not indexed");
            std::thread::sleep(Duration::from_millis(50));
        }
        let t = |text: &str, pre: bool, plene: bool, suf: bool| json!({ "text": text, "pre": pre, "plene": plene, "suf": suf });
        let all = |text: &str| t(text, true, true, true);
        let exact = |text: &str| t(text, false, false, false);
        let mut qs: Vec<Value> = vec![];
        for w in ["אור", "אלהים", "נר", "חנוכה", "ספר", "שלום", "ועד", "ועת", "האור", "ויהי", "פני", "ארץ", "תורה", "אמר", "הערה", "מהדרין", "abc", "123", "רת", "ג"] {
            for (pre, plene, suf) in [(false, false, false), (true, false, false), (false, true, false), (false, false, true), (true, true, false), (true, true, true)] {
                qs.push(json!({ "terms": [t(w, pre, plene, suf)] }));
                qs.push(json!({ "terms": [t(w, pre, plene, suf)], "notes": true }));
            }
        }
        for (a, b) in [("נר", "חנוכה"), ("ויהי", "אור"), ("אלהים", "אור"), ("אור", "אור"), ("רבי", "רבי"), ("אמר", "ויהי"), ("ספר", "ראשונים"), ("על", "פני"), ("חנוכה", "מהדרין"), ("שלום", "ברכה")]
        {
            for extra in [
                json!({}),
                json!({ "dist": 1 }),
                json!({ "dist": 1, "order": true }),
                json!({ "dist": 5 }),
                json!({ "dist": 30, "order": true }),
                json!({ "range": "sent" }),
                json!({ "range": "line" }),
                json!({ "gaps": [{ "lo": 1, "hi": 3 }] }),
                json!({ "gaps": [{ "lo": -2, "hi": 2 }] }),
                json!({ "notes": true }),
                json!({ "notes": true, "range": "line" }),
            ] {
                for (ta, tb) in [(exact(a), exact(b)), (all(a), all(b)), (all(a), exact(b))] {
                    let mut q = json!({ "terms": [ta, tb] });
                    for (k, v) in extra.as_object().unwrap() {
                        q[k] = v.clone();
                    }
                    qs.push(q);
                }
            }
        }
        // three words, a word that must not be there, patterns and a word sought approximately
        qs.push(json!({ "terms": [all("אלהים"), all("אור"), all("טוב")], "dist": 10 }));
        qs.push(json!({ "terms": [all("נר"), all("חנוכה"), all("ביתו")], "range": "line" }));
        qs.push(json!({ "terms": [all("אור")], "not": "אלהים" }));
        qs.push(json!({ "terms": [all("נר")], "nots": [exact("סכנה")] }));
        qs.push(json!({ "terms": [all("נר")], "nots": [all("סכנה")] }));
        for w in ["או*", "*ור", "ח?וכה", "ספר*", "(אור/נר)", "של~ם", "א*ר"] {
            qs.push(json!({ "terms": [exact(w)] }));
            qs.push(json!({ "terms": [all(w), all("אלהים")], "range": "line" }));
        }
        for w in ["חנוכא", "אלוהים", "שולחן", "גאולא"] {
            qs.push(json!({ "terms": [{ "text": w, "approx": true }] }));
            qs.push(json!({ "terms": [{ "text": w, "approx": true, "pre": true, "suf": true }, all("על")], "range": "line" }));
        }
        qs.push(json!({ "terms": [all("פרק")], "heads": true }));
        qs.push(json!({ "terms": [all("סימן"), all("תרע")], "heads": true }));
        // the smart search: other forms of a word's root, a line that lacks a word, only whole lines
        let st = |text: &str| json!({ "text": text, "pre": true, "plene": true, "suf": true, "stem": true });
        for w in ["נרות", "ספרים", "להדליק", "אורות", "האומר", "מדליקין", "התכנסות", "שלומות", "מצוה"] {
            qs.push(json!({ "terms": [st(w)], "smart": true }));
            qs.push(json!({ "terms": [st(w)], "smart": true, "notes": true }));
        }
        for ws in [
            vec!["נרות", "חנוכה"],
            vec!["להדליק", "נר", "חנוכה"],
            vec!["מדליקין", "נרות", "שמן"],
            vec!["נר", "חנוכה", "מהדרין", "סכנה"],
            vec!["אור", "אלהים", "טוב", "חשך"],
            vec!["אמר", "רבי", "יוחנן", "גאולה", "עולם"],
            vec!["ספר", "ראשונים", "אחרונים"],
            vec!["אור", "תורה", "ציון"],
            vec!["הדלקה", "נרות", "חנוכה", "שבת"],
            vec!["שלום", "ברכה", "תורה", "מכשול", "אהבה", "חסד"],
            // (a sentence pasted whole: sixteen words and more, which the count of a line's words must hold)
            vec!["אמר", "רבי", "יוחנן", "משום", "רבי", "שמעון", "בן", "יוחי", "כל", "האומר", "דבר", "בשם", "אומרו", "מביא", "גאולה", "לעולם"],
            vec!["אמר", "רבי", "יוחנן", "משום", "רבי", "שמעון", "בן", "יוחי", "כל", "האומר", "דבר", "בשם", "אומרו", "מביא", "גאולה", "לעולם", "שלום"],
            vec!["אמר", "רבי", "יוחנן", "משום", "רבי", "שמעון", "בן", "יוחי", "כל", "האומר", "דבר", "בשם", "אומרו", "מביא", "גאולה", "לעולם", "שלום", "אור"],
        ] {
            let terms: Vec<Value> = ws.iter().map(|w| st(w)).collect();
            qs.push(json!({ "terms": terms, "smart": true }));
            qs.push(json!({ "terms": terms, "smart": true, "whole": true }));
            qs.push(json!({ "terms": terms, "smart": true, "notes": true }));
            qs.push(json!({ "terms": terms, "smart": true, "weights": (1..=ws.len()).collect::<Vec<_>>() }));
            // (a word made exact by its tag has no other forms)
            let mut mixed = terms.clone();
            mixed[0] = exact(ws[0]);
            qs.push(json!({ "terms": mixed, "smart": true }));
        }
        let mut found_any = 0;
        let mut smart_partial = 0;
        for mut q in qs {
            q["mode"] = json!("basic");
            let qin: rsearch::QueryIn = serde_json::from_value(q.clone()).unwrap();
            if rsearch::Search::new(qin.clone()).is_err() {
                continue;
            }
            c.fast.lock().clear();
            let f = c.found(&qin, None, None).unwrap();
            // (the search as the engine ran it: the smart search's words get their weights from the index)
            let s = rsearch::Search::new(f.q.clone()).unwrap();
            assert!(qin.smart || serde_json::to_string(&f.q).unwrap() == serde_json::to_string(&qin).unwrap());
            let partial = s.need() < s.terms.len();
            let want: Vec<(u64, u8)> = lines.iter().enumerate().filter(|(_, l)| qin.heads || heading(l).is_none()).filter_map(|(i, l)| s.test_line(l).map(|h| (i as u64, h.rel.min(255) as u8))).collect();
            if partial && lines.iter().filter_map(|l| s.test_line(l)).any(|h| h.words.iter().any(|w| w.is_empty())) {
                smart_partial += 1;
            }
            let r = c.rows(&f, &[RowsWant::all("b", 1000)]).unwrap();
            let got: Vec<(u64, u8)> = r.rows.iter().map(|x| (x.l, x.rel)).collect();
            assert_eq!(got, want, "{q}");
            assert_eq!(f.total as usize, want.len(), "{q}");
            // the forms counted are the words found
            if !want.is_empty() {
                found_any += 1;
                assert_eq!(f.forms.len(), s.terms.len());
                for fs in f.forms.iter().filter(|_| !partial) {
                    assert!(fs.iter().map(|x| x.n as usize).sum::<usize>() >= want.len(), "{q}: {:?}", fs.iter().map(|x| (&x.w, x.n)).collect::<Vec<_>>());
                }
            }
        }
        assert!(found_any > 200, "{found_any}");
        assert!(smart_partial > 5, "{smart_partial}");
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
        let (r, _) = seek(&c, word("ארץ"), json!({}));
        assert_eq!(r, vec![("pack/ספר.txt".to_string(), 2, "פרק א".to_string(), "וְהָאָרֶץ הָיְתָה תֹהוּ".to_string())]);
    }

    /// The smart search asks an abbreviation also as its reading and a reading also as its abbreviation
    /// (abbr.rs), and the lines of every wording come as one answer.
    #[test]
    fn the_smart_search_reads_abbreviations() {
        let tmp = tempfile::tempdir().unwrap();
        let pack = tmp.path().join("p.okpack");
        let mut w = okpack::Writer::create(&pack, okpack::PackMeta { id: "t".into(), name: "t".into(), ..Default::default() }).unwrap();
        let lines = ["<h1>ספר</h1>", "<h2>פרק א</h2>", "ישראל אע\"פ שחטא ישראל הוא", "ישראל אַף עַל פִּי שחטא ישראל הוא", "אף הוא אמר על פי שנים עדים שחטא", "דבר אחר לגמרי", "פסקו ב\"ד הלכה", "מב\"ד פסקו הלכה", "לבד פסקו הלכה כבד"];
        w.add(okpack::BookIn { work: "w1".into(), title: "ספר".into(), category: vec!["קטגוריה".into()], lines: lines.iter().map(|l| l.to_string()).collect(), ..Default::default() }).unwrap();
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
        let ask = |words: &[&str], smart: bool, less: &[&str]| {
            let terms: Vec<Value> = words.iter().enumerate().map(|(i, w)| json!({ "text": w, "pre": true, "plene": true, "suf": true, "stem": smart, "less": if i == 0 { less.to_vec() } else { vec![] } })).collect();
            let q: rsearch::QueryIn = serde_json::from_value(json!({ "mode": "basic", "terms": terms, "smart": smart, "dist": 30 })).unwrap();
            let f = c.found(&q, None, None).unwrap();
            let rows = c.rows(&f, &[RowsWant::all("pack/ספר.txt", 100)]).unwrap().rows;
            let mut got: Vec<(u64, Vec<String>, u8)> = rows.into_iter().map(|r| (r.l, r.words, r.rel)).collect();
            got.sort();
            (got, f.abbr.clone(), f.total)
        };
        // the abbreviation typed: its line, and the line that writes it out — the words of the reading side by
        // side (line 4 has them apart), as one word found, a little below the line as typed
        let (got, abbr, total) = ask(&["אע\"פ", "שחטא"], true, &[]);
        assert_eq!(total, 2);
        assert_eq!(got.iter().map(|g| (g.0, g.1.clone())).collect::<Vec<_>>(), [(2, vec!["אע\"פ".to_string(), "שחטא".into()]), (3, vec!["אַף עַל פִּי".to_string(), "שחטא".into()])]);
        assert!(got[0].2 > got[1].2, "{got:?}");
        let on: Vec<_> = abbr.iter().filter(|s| s.on).collect();
        assert_eq!((on.len(), on[0].form.as_str(), on[0].lines), (1, "אף על פי", 1));
        // the reading typed finds the abbreviation too, and it stands for each of the reading's words
        let (got, abbr, _) = ask(&["אף", "על", "פי", "שחטא"], true, &[]);
        assert_eq!(got.iter().map(|g| g.0).collect::<Vec<_>>(), [2, 3, 4]);
        assert_eq!(got[0].1, ["אע\"פ", "אע\"פ", "אע\"פ", "שחטא"]);
        assert!(abbr.iter().any(|s| s.on && s.short && s.form == "אע\"פ" && s.lines == 1), "{abbr:?}");
        // a wording the user took out is not searched, and only the smart search does any of it
        let (got, _, _) = ask(&["אע\"פ", "שחטא"], true, &["אף על פי"]);
        assert_eq!(got.iter().map(|g| g.0).collect::<Vec<_>>(), [2]);
        let (got, abbr, _) = ask(&["אע\"פ", "שחטא"], false, &[]);
        assert_eq!((got.iter().map(|g| g.0).collect::<Vec<_>>(), abbr.len()), (vec![2], 0));
        // the index keeps ב"ד as בד: the abbreviation takes no letter before it by rule, or it would find לבד and
        // כבד — only the letters the dictionary counted as safe (מב"ד), whether the words were typed or the
        // abbreviation
        let (got, _, _) = ask(&["בית", "דין", "הלכה"], true, &[]);
        assert_eq!(got.iter().map(|g| g.0).collect::<Vec<_>>(), [6, 7]);
        let (got, _, _) = ask(&["ב\"ד", "הלכה"], true, &[]);
        assert_eq!(got.iter().map(|g| g.0).collect::<Vec<_>>(), [6, 7]);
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
            for w in ["והארצ", "השמימ", "ויכלו"] {
                let q = TermQuery::new(Term::from_field_text(f.w, w), IndexRecordOption::Basic);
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
            for w in ["והארצ", "השמימ"] {
                let q = TermQuery::new(Term::from_field_text(f.w, w), IndexRecordOption::Basic);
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
            let (r, _) = seek(c, word("ארץ"), json!({}));
            r.into_iter().map(|(k, l, r, t)| format!("{k} {l} {r} {t}")).collect::<Vec<String>>()
        };
        let local = found(&c);
        assert_eq!(local.len(), 2, "{local:?}");
        let segs = || std::fs::read_dir(data.join("corpus")).unwrap().flatten().filter(|f| f.path().extension().is_some_and(|e| e == "idx")).count();
        assert!(segs() > 0);
        // the ready index comes: the same results, and the books are no longer in the program's own index
        let r = install_pack_index(&data, &archive).unwrap();
        assert_eq!(r["books"], 2);
        assert!(!archive.exists());
        books(&c);
        let st = c.status();
        assert_eq!(st["packs"][0]["covered"], 2, "{st}");
        // and what was indexed here meanwhile takes no room on the disk any more
        assert_eq!(segs(), 0);
        c.shrink();
        assert_eq!(c.db.lock().query_row("PRAGMA freelist_count", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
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
        // (its two headings and its line)
        assert_eq!(c.reader.searcher().num_docs(), 3);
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
        let (r, _) = seek(&c, word("כותרות"), json!({}));
        assert_eq!(r, vec![("lib/plain.txt".to_string(), 1, String::new(), "שורה בלי כותרות, הארץ".to_string())]);
        // "והארץ" with prefixes and full spelling; line numbers as the reader counts them (the file's lines)
        let (r, _) = seek(&c, word("ארץ"), json!({}));
        assert_eq!(r.len(), 2);
        assert_eq!(r[0], ("lib/b.txt".to_string(), 3, "פרק א".to_string(), "וְהָאָרֶץ הָיְתָה תֹהוּ".to_string()));
        // a suffix: "שמ" finds "השמים"
        let (r, _) = seek(&c, json!([{ "text": "שמ", "pre": true, "plene": true, "suf": true }]), json!({}));
        assert_eq!(r, vec![("lib/b.txt".to_string(), 5, "פרק ב".to_string(), "וַיְכֻלּוּ הַשָּׁמַיִם".to_string())]);
        // a heading is found only when headings are searched
        assert!(seek(&c, word("פרק"), json!({})).0.is_empty());
        let (r, _) = seek(&c, word("פרק"), json!({ "heads": true }));
        assert_eq!(r.iter().map(|x| x.1).collect::<Vec<_>>(), vec![1, 4]);
        // over chosen books only, or without some books
        let fq = |extra: Value| {
            let mut ks: Vec<String> = seek(&c, word("הארץ"), extra).0.into_iter().map(|x| x.0).collect();
            ks.dedup();
            ks
        };
        assert_eq!(fq(json!({})), vec!["lib/b.txt", "lib/plain.txt"]);
        assert_eq!(fq(json!({ "only": ["lib/plain.txt"] })), vec!["lib/plain.txt"]);
        assert_eq!(fq(json!({ "skip": ["lib/plain.txt"] })), vec!["lib/b.txt"]);
        assert!(fq(json!({ "only": [] })).is_empty());
        // two words that are not on the same line
        assert!(seek(&c, json!([{ "text": "בראשית" }, { "text": "תהו" }]), json!({})).0.is_empty());
        // the book changed after it was indexed: the window is told, and searches it again when it is indexed anew
        std::thread::sleep(Duration::from_millis(1100));
        std::fs::write(&book, "<h1>ספר</h1>\nוְהָאָרֶץ\n").unwrap();
        c.fast.lock().clear();
        let (r, stale) = seek(&c, word("ארץ"), json!({}));
        assert_eq!(stale, vec!["lib/b.txt"]);
        assert_eq!(r.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), vec!["lib/plain.txt"]);
        // the book is removed from the library
        c.sync(crate::contract::args(json!({ "books": [] }))).unwrap();
        c.writer.lock().commit().unwrap();
        c.reader.reload().unwrap();
        c.fast.lock().clear();
        assert!(seek(&c, word("ארץ"), json!({})).0.is_empty());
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
