//! Book packs (`.okpack`): the program's own book format.
//!
//! A pack is one SQLite file that holds books, the catalog (categories and their order) and,
//! later, links. The program never knows a book in advance: the tree, the order, the names,
//! the source and the license of every book come from the pack. Packs are layered by priority:
//! when the same work (the same `work` id) is in two packs, the pack with the higher priority
//! is shown and the other one is kept as an alternative.
//!
//! Text is kept per line (a line = a paragraph, a verse, a heading), in chunks compressed with
//! zstd and a dictionary trained on the pack itself. Headings keep their level, and every line
//! has a reference built from the headings above it.

use anyhow::{anyhow, bail, Context, Result};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The format version written into every pack. A reader refuses a pack with a higher major format.
pub const FORMAT: i64 = 1;
/// Lines in one compressed chunk. Readers use each chunk's `first` line, so packs with other chunk
/// sizes (and updates that mix them) still read right. Bigger chunks compress better: 1024 lines
/// make a pack about 22% smaller than 64, which keeps the whole Otzaria library under 2 GB.
pub(crate) const CHUNK: usize = 1024;
/// Text gathered before the dictionary is trained.
const DICT_SAMPLE: usize = 24 * 1024 * 1024;
const DICT_SIZE: usize = 112 * 1024;
pub(crate) const LEVEL: i32 = 19;

const SCHEMA: &str = r#"
CREATE TABLE pack (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE category (id INTEGER PRIMARY KEY, parent INTEGER, title TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0, description TEXT);
CREATE TABLE book (
  id INTEGER PRIMARY KEY,
  work TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]',
  category INTEGER,
  ord INTEGER NOT NULL DEFAULT 0,
  lines INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  license TEXT,
  hash TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE placement (book INTEGER NOT NULL, category INTEGER NOT NULL, ord INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (book, category)) WITHOUT ROWID;
CREATE TABLE section (book INTEGER NOT NULL, idx INTEGER NOT NULL, level INTEGER NOT NULL, ref TEXT NOT NULL, PRIMARY KEY (book, idx)) WITHOUT ROWID;
CREATE TABLE chunk (book INTEGER NOT NULL, n INTEGER NOT NULL, first INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (book, n)) WITHOUT ROWID;
CREATE TABLE dict (id INTEGER PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE link (
  id INTEGER PRIMARY KEY,
  from_work TEXT NOT NULL, from_ref TEXT NOT NULL, from_start INTEGER, from_end INTEGER,
  to_work TEXT NOT NULL, to_ref TEXT NOT NULL, to_start INTEGER, to_end INTEGER,
  kind TEXT NOT NULL
);
CREATE TABLE keep (work TEXT PRIMARY KEY, id INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX link_from ON link (from_work, from_ref);
CREATE INDEX link_to ON link (to_work, to_ref);
CREATE TABLE IF NOT EXISTS link_kind (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS link_pair (from_book INTEGER NOT NULL, to_book INTEGER NOT NULL, kind INTEGER NOT NULL, n INTEGER NOT NULL, hash TEXT NOT NULL, data BLOB, PRIMARY KEY (from_book, to_book, kind)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS link_pair_to ON link_pair (to_book);
CREATE TABLE IF NOT EXISTS relation (book INTEGER NOT NULL, kind TEXT NOT NULL, other INTEGER NOT NULL, ord INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (book, kind, other)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS book_extra (book INTEGER NOT NULL, key TEXT NOT NULL, hash TEXT NOT NULL, data BLOB, PRIMARY KEY (book, key)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS book_file (book INTEGER PRIMARY KEY, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, part INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS book_file_part (book INTEGER NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (book, n));
CREATE TABLE IF NOT EXISTS book_pic (book INTEGER NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (book, name)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pic (sha256 TEXT PRIMARY KEY, data BLOB NOT NULL);
"#;

/// The locked books (`locks.rs`), only in a pack that has some: what the text of each is known by and its key, wrapped;
/// and the text and the extras themselves (`key` "" = the text's chunk `n`), encrypted.
pub(crate) const LOCK_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS lock_book (book INTEGER PRIMARY KEY, hash TEXT NOT NULL, lines INTEGER NOT NULL, otz INTEGER NOT NULL, chk TEXT NOT NULL, wraps BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS lock_part (book INTEGER NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL, first INTEGER NOT NULL, hash TEXT NOT NULL, data BLOB, PRIMARY KEY (book, key, n)) WITHOUT ROWID;
"#;

/// The original file of a book kept inside the pack (a PDF: the scanned or printed pages, shown as they
/// are), in parts of this size, so that showing one page reads only the parts it needs.
pub const FILE_PART: usize = 1024 * 1024;
/// The path the reader asks `read_bytes` for, to read part of a book's own file inside a pack:
/// `okpack-file:<book id>:<pack path>`.
pub const FILE_PREFIX: &str = "okpack-file:";

/// Links, relations and extras compress with plain zstd (the text dictionary does not fit them).
const LINK_LEVEL: i32 = 19;

/// What a pack says about itself.
#[derive(Clone, Debug, Default)]
pub struct PackMeta {
    /// a short stable id, such as `otzaria` or `private`
    pub id: String,
    /// the name shown to the user
    pub name: String,
    /// bigger wins when two packs hold the same work
    pub priority: i64,
    /// `open`, `extra` or `private`
    pub kind: String,
    pub version: String,
    /// where updates are looked for (empty = none)
    pub update_url: String,
}

/// One book on its way into a pack.
#[derive(Clone, Debug, Default)]
pub struct BookIn {
    /// the stable id of the work; the same work in two packs has the same id
    pub work: String,
    pub title: String,
    pub authors: Vec<String>,
    /// the category titles from the top of the tree down
    pub category: Vec<String>,
    pub ord: i64,
    pub source: String,
    pub license: String,
    pub lines: Vec<String>,
    pub meta: Value,
}

/// The level of a heading line (`<h1>`…`<h6>`), 0 for text.
pub fn heading_level(line: &str) -> i64 {
    let b = line.trim_start().as_bytes();
    if b.len() > 3 && b[0] == b'<' && (b[1] == b'h' || b[1] == b'H') && (b'1'..=b'6').contains(&b[2]) && (b[3] == b'>' || b[3] == b' ') {
        (b[2] - b'0') as i64
    } else {
        0
    }
}

/// The text of a line without its markup.
pub fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut tag = false;
    for c in line.chars() {
        match c {
            '<' => tag = true,
            '>' if tag => tag = false,
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A reference for every line: the headings above it (from level 2 down, the book's own title is level 1),
/// and for text lines their number under the last heading.
pub fn refs(lines: &[String]) -> Vec<(i64, String)> {
    let mut chain: Vec<(i64, String)> = vec![];
    let mut n = 0usize;
    let mut out = Vec::with_capacity(lines.len());
    for l in lines {
        let lv = heading_level(l);
        if lv > 0 {
            while chain.last().map(|c| c.0 >= lv).unwrap_or(false) {
                chain.pop();
            }
            if lv > 1 {
                chain.push((lv, plain(l)));
            }
            n = 0;
            out.push((lv, chain.iter().map(|c| c.1.as_str()).collect::<Vec<_>>().join(", ")));
        } else {
            n += 1;
            let head = chain.iter().map(|c| c.1.as_str()).collect::<Vec<_>>().join(", ");
            out.push((0, if head.is_empty() { n.to_string() } else { format!("{head}, {n}") }));
        }
    }
    out
}

/// A short fingerprint of a book's text, to see which books changed between two versions.
pub fn fingerprint(lines: &[String]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for l in lines {
        for b in l.as_bytes().iter().chain(std::iter::once(&b'\n')) {
            h ^= *b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
    }
    format!("{h:016x}")
}

// ------------------------------------------------------------------------------------------
// writing
// ------------------------------------------------------------------------------------------

/// Writes a new pack. Books are kept in memory until enough text has come to train the
/// compression dictionary; from then on they are written as they come.
pub struct Writer {
    conn: Connection,
    meta: PackMeta,
    cats: HashMap<Vec<String>, i64>,
    cat_ord: HashMap<Vec<String>, i64>,
    pending: Vec<BookIn>,
    pending_bytes: usize,
    dict: Option<Vec<u8>>,
    next_book: i64,
    works: HashMap<String, i64>,
    kinds: HashMap<String, i64>,
    cat_desc: HashMap<Vec<String>, String>,
    /// VACUUM at the end (compacts the file; a pack written once from scratch has little to gain, and a big one of
    /// whole PDFs, many GB, would need as much free space again and a long time for it)
    vacuum: bool,
    /// sources and works whose words never go into the dictionary, which everyone can read (`locks.rs`)
    unsampled: HashSet<String>,
}

impl Writer {
    /// Books that will be locked (`locks.rs`): nothing of them is taken into the pack's dictionary.
    pub fn unsampled(&mut self, names: HashSet<String>) {
        self.unsampled = names;
    }

    /// No VACUUM at the end (see `vacuum`).
    pub fn no_vacuum(&mut self) {
        self.vacuum = false;
    }

    /// A writer that compresses with a dictionary given in advance (an update compresses with the dictionary
    /// of the pack it updates, so the books it does not change are copied as they are).
    pub fn with_dict(path: &Path, meta: PackMeta, dict: Vec<u8>) -> Result<Self> {
        let mut w = Self::create(path, meta)?;
        if !dict.is_empty() {
            w.conn.execute("INSERT INTO dict (id, data) VALUES (1, ?1)", params![dict])?;
        }
        w.dict = Some(dict);
        Ok(w)
    }

    pub fn create(path: &Path, meta: PackMeta) -> Result<Self> {
        if path.exists() {
            std::fs::remove_file(path).with_context(|| format!("cannot replace {}", path.display()))?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 8192;")?;
        conn.execute_batch(SCHEMA)?;
        conn.execute_batch("BEGIN")?;
        Ok(Self {
            conn,
            meta,
            cats: HashMap::new(),
            cat_ord: HashMap::new(),
            pending: vec![],
            pending_bytes: 0,
            dict: None,
            next_book: 1,
            works: HashMap::new(),
            kinds: HashMap::new(),
            cat_desc: HashMap::new(),
            vacuum: true,
            unsampled: HashSet::new(),
        })
    }

    /// The place of a category among its siblings (categories without one come after, by name).
    pub fn category_order(&mut self, path: &[String], ord: i64) {
        self.cat_ord.insert(path.to_vec(), ord);
    }

    /// A category's description (shown with the category).
    pub fn category_description(&mut self, path: &[String], text: &str) {
        self.cat_desc.insert(path.to_vec(), text.to_string());
    }

    fn category(&mut self, path: &[String]) -> Result<Option<i64>> {
        if path.is_empty() {
            return Ok(None);
        }
        if let Some(id) = self.cats.get(path) {
            return Ok(Some(*id));
        }
        let parent = self.category(&path[..path.len() - 1])?;
        let ord = self.cat_ord.get(path).copied().unwrap_or(i64::from(i32::MAX));
        let desc = self.cat_desc.get(path).cloned();
        self.conn.execute("INSERT INTO category (parent, title, ord, description) VALUES (?1, ?2, ?3, ?4)", params![parent, path[path.len() - 1], ord, desc])?;
        let id = self.conn.last_insert_rowid();
        self.cats.insert(path.to_vec(), id);
        Ok(Some(id))
    }

    pub fn add(&mut self, b: BookIn) -> Result<()> {
        if b.work.is_empty() {
            bail!("a book without a work id: {}", b.title);
        }
        if self.works.contains_key(&b.work) || self.pending.iter().any(|p| p.work == b.work) {
            bail!("the work id {} is used twice", b.work);
        }
        if self.dict.is_some() {
            return self.write(b);
        }
        self.pending_bytes += b.lines.iter().map(|l| l.len() + 1).sum::<usize>();
        self.pending.push(b);
        if self.pending_bytes >= DICT_SAMPLE {
            self.train()?;
        }
        Ok(())
    }

    fn train(&mut self) -> Result<()> {
        let mut samples: Vec<Vec<u8>> = vec![];
        for b in self.pending.iter().filter(|b| !self.unsampled.contains(&b.source) && !self.unsampled.contains(&b.work)) {
            for c in b.lines.chunks(CHUNK) {
                samples.push(c.join("\n").into_bytes());
            }
        }
        let total: usize = samples.iter().map(|s| s.len()).sum();
        // a dictionary helps only with enough samples; a tiny pack is compressed without one
        let dict = if samples.len() >= 64 && total >= 256 * 1024 { zstd::dict::from_samples(&samples, DICT_SIZE).unwrap_or_default() } else { vec![] };
        if !dict.is_empty() {
            self.conn.execute("INSERT INTO dict (id, data) VALUES (1, ?1)", params![dict])?;
        }
        self.dict = Some(dict);
        for b in std::mem::take(&mut self.pending) {
            self.write(b)?;
        }
        Ok(())
    }

    fn write(&mut self, b: BookIn) -> Result<()> {
        let cat = self.category(&b.category)?;
        let id = self.next_book;
        self.next_book += 1;
        self.works.insert(b.work.clone(), id);
        self.conn.execute(
            "INSERT INTO book (id, work, title, authors, category, ord, lines, source, license, hash, meta) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![id, b.work, b.title, serde_json::to_string(&b.authors)?, cat, b.ord, b.lines.len() as i64, b.source, b.license, fingerprint(&b.lines), b.meta.to_string()],
        )?;
        {
            let mut st = self.conn.prepare_cached("INSERT INTO section (book, idx, level, ref) VALUES (?1, ?2, ?3, ?4)")?;
            for (i, (lv, r)) in refs(&b.lines).into_iter().enumerate() {
                st.execute(params![id, i as i64, lv, r])?;
            }
        }
        let dict = self.dict.clone().unwrap_or_default();
        let mut comp = if dict.is_empty() { zstd::bulk::Compressor::new(LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(LEVEL, &dict)? };
        let mut st = self.conn.prepare_cached("INSERT INTO chunk (book, n, first, data) VALUES (?1, ?2, ?3, ?4)")?;
        for (n, c) in b.lines.chunks(CHUNK).enumerate() {
            let data = comp.compress(c.join("\n").as_bytes())?;
            st.execute(params![id, n as i64, (n * CHUNK) as i64, data])?;
        }
        Ok(())
    }

    /// Writes the books still waiting for the dictionary, so every added book has its id.
    pub fn flush(&mut self) -> Result<()> {
        if self.dict.is_none() {
            self.train()?;
        }
        Ok(())
    }

    /// The id of a written book (after `flush`).
    pub fn book_id(&self, work: &str) -> Option<i64> {
        self.works.get(work).copied()
    }

    fn kind_id(&mut self, name: &str) -> Result<i64> {
        if let Some(k) = self.kinds.get(name) {
            return Ok(*k);
        }
        let k = self.kinds.len() as i64 + 1;
        self.conn.execute("INSERT INTO link_kind (id, name) VALUES (?1, ?2)", params![k, name])?;
        self.kinds.insert(name.to_string(), k);
        Ok(k)
    }

    /// The line links from one book to another, of one kind. Each row is
    /// `[from_line, from_end|null, to_line, to_end|null, extra]` (lines counted from 0; `extra` is 0 or
    /// an object: `a` anchors `[[side, char_start, char_end|null, label|null]…]` (side 0 = from, 1 = to),
    /// `s` `[from_mask, to_mask]` sides the source marks as not to show, `p` how the direction was known).
    pub fn add_links(&mut self, from: i64, to: i64, kind: &str, rows: &Value) -> Result<()> {
        let k = self.kind_id(kind)?;
        let (n, hash, data) = zip_links(rows)?;
        self.conn.execute("INSERT OR REPLACE INTO link_pair (from_book, to_book, kind, n, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![from, to, k, n, hash, data])?;
        Ok(())
    }

    /// A relation between two books: `base` (the book comments on `other`), `commentator` and `targum`
    /// (the ones shown by default with the book, in `ord` order).
    pub fn add_relation(&mut self, book: i64, kind: &str, other: i64, ord: i64) -> Result<()> {
        self.conn.execute("INSERT OR REPLACE INTO relation (book, kind, other, ord) VALUES (?1, ?2, ?3, ?4)", params![book, kind, other, ord])?;
        Ok(())
    }

    /// More data of a book, kept compressed: `refs` (the source's own reference of every line),
    /// `alt_toc` (other divisions, like the weekly portions), `notes` (footnotes).
    pub fn add_extra(&mut self, book: i64, key: &str, v: &Value) -> Result<()> {
        let text = v.to_string();
        let data = zstd::bulk::compress(text.as_bytes(), LINK_LEVEL)?;
        self.conn.execute("INSERT OR REPLACE INTO book_extra (book, key, hash, data) VALUES (?1, ?2, ?3, ?4)", params![book, key, fingerprint(&[text]), data])?;
        Ok(())
    }

    /// The book's own file (a PDF), kept as it is beside the book's text (`book` = its id, after `flush`).
    /// The text of the book stays its lines (for a PDF: the text layer, a `<h2>עמוד …</h2>` per page),
    /// which the search and the commentaries use; the reader shows the file.
    pub fn add_file(&mut self, book: i64, mime: &str, file: &Path) -> Result<()> {
        use sha2::{Digest, Sha256};
        use std::io::Read;
        let mut f = std::fs::File::open(file).with_context(|| format!("cannot open {}", file.display()))?;
        self.conn.execute("DELETE FROM book_file_part WHERE book = ?1", params![book])?;
        let mut h = Sha256::new();
        let (mut n, mut size) = (0i64, 0u64);
        let mut buf = vec![0u8; FILE_PART];
        loop {
            // fill a whole part (a read may return less)
            let mut got = 0;
            while got < FILE_PART {
                let k = f.read(&mut buf[got..])?;
                if k == 0 {
                    break;
                }
                got += k;
            }
            if got == 0 {
                break;
            }
            h.update(&buf[..got]);
            self.conn.execute("INSERT INTO book_file_part (book, n, data) VALUES (?1, ?2, ?3)", params![book, n, &buf[..got]])?;
            n += 1;
            size += got as u64;
            if got < FILE_PART {
                break;
            }
        }
        let sha: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
        self.conn.execute("INSERT OR REPLACE INTO book_file (book, mime, size, sha256, part) VALUES (?1, ?2, ?3, ?4, ?5)", params![book, mime, size as i64, sha, FILE_PART as i64])?;
        Ok(())
    }

    /// A picture that the book's text names (`data-pic`, `bookrich.rs`), kept as it is; the same picture in many
    /// places and books is kept once (`book` = its id, after `flush`).
    pub fn add_pic(&mut self, book: i64, name: &str, data: &[u8]) -> Result<()> {
        let sha = sha256_of(data);
        self.conn.prepare_cached("INSERT OR IGNORE INTO pic (sha256, data) VALUES (?1, ?2)")?.execute(params![sha, data])?;
        self.conn.prepare_cached("INSERT OR REPLACE INTO book_pic (book, name, sha256) VALUES (?1, ?2, ?3)")?.execute(params![book, name, sha])?;
        Ok(())
    }

    pub fn finish(self) -> Result<()> {
        self.finish_with(&[])
    }

    fn finish_with(mut self, extra: &[(&str, String)]) -> Result<()> {
        if self.dict.is_none() {
            self.train()?;
        }
        let m = &self.meta;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        for (k, v) in [
            ("format", FORMAT.to_string()),
            ("id", m.id.clone()),
            ("name", m.name.clone()),
            ("priority", m.priority.to_string()),
            ("kind", m.kind.clone()),
            ("version", m.version.clone()),
            ("update_url", m.update_url.clone()),
            ("created", now.to_string()),
        ] {
            self.conn.execute("INSERT INTO pack (key, value) VALUES (?1, ?2)", params![k, v])?;
        }
        for (k, v) in extra {
            self.conn.execute("INSERT OR REPLACE INTO pack (key, value) VALUES (?1, ?2)", params![k, v])?;
        }
        let bh: String = books_hash_of(&self.conn, "main")?;
        self.conn.execute("INSERT OR REPLACE INTO pack (key, value) VALUES ('books_hash', ?1)", params![bh])?;
        self.conn.execute_batch("COMMIT; ANALYZE;")?;
        if self.vacuum {
            self.conn.execute_batch("VACUUM")?;
        }
        Ok(())
    }
}

// ------------------------------------------------------------------------------------------
// reading
// ------------------------------------------------------------------------------------------

/// An open pack: its connections and its prepared dictionary. Reading a book takes a connection of its own,
/// so books of the same pack are read side by side (the view of many texts reads dozens at once, the search
/// and the index read meanwhile), and the decompression runs with no lock held.
struct Pack {
    sig: (u64, i64),
    dict: Option<zstd::dict::DecoderDictionary<'static>>,
    idle: Mutex<Vec<Connection>>,
    /// the locked books that are open here, with their keys (`locks.rs`)
    keys: Option<std::sync::Arc<HashMap<i64, [u8; 32]>>>,
}
/// What a reading gets: one connection, and the pack's dictionary.
pub(crate) struct PackConn<'a> {
    pub(crate) conn: &'a Connection,
    pub(crate) dict: Option<&'a zstd::dict::DecoderDictionary<'static>>,
}
/// connections kept open per pack, beyond those in use
const IDLE_CONNS: usize = 6;

fn packs() -> &'static Mutex<HashMap<String, std::sync::Arc<Pack>>> {
    static P: OnceLock<Mutex<HashMap<String, std::sync::Arc<Pack>>>> = OnceLock::new();
    P.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) fn sig_of(path: &str) -> (u64, i64) {
    std::fs::metadata(path).map(|m| (m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0))).unwrap_or((0, 0))
}

fn connect(path: &str) -> Result<(Pack, Connection)> {
    // read-only and immutable: a pack is never changed in place (an update replaces the whole file)
    let conn = plain_conn(Path::new(path))?;
    let format: Option<String> = conn.query_row("SELECT value FROM pack WHERE key = 'format'", [], |r| r.get(0)).optional().map_err(|_| anyhow!("הקובץ אינו חבילת ספרים"))?;
    let format: i64 = format.and_then(|f| f.parse().ok()).ok_or_else(|| anyhow!("הקובץ אינו חבילת ספרים"))?;
    if format > FORMAT {
        bail!("החבילה נוצרה בגרסה חדשה יותר של התוכנה. יש לעדכן את התוכנה כדי לקרוא אותה.");
    }
    let dict: Vec<u8> = conn.query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let dict = if dict.is_empty() { None } else { Some(zstd::dict::DecoderDictionary::try_copy(&dict).map_err(|e| anyhow!("מילון החבילה פגום: {e}"))?) };
    // the locked books that are open here
    let keys = crate::locks::keys_for(&conn)?;
    if let Some(k) = &keys {
        crate::locks::attach(&conn, k)?;
    }
    Ok((Pack { sig: sig_of(path), dict, idle: Mutex::new(vec![]), keys }, conn))
}

/// Puts a new version of a pack in place of the old one (the update): no reading of the pack
/// can happen in between, and the old file's cached connection is closed first, since Windows
/// does not rename an open file. A failure leaves the old pack as it was.
pub fn swap_in(target: &Path, new: &Path) -> Result<()> {
    // Windows refuses to rename a file that another program holds open (an antivirus scanning the new
    // file, a backup program…); such a hold is usually short, so the swap is tried again for a while.
    // The packs' lock is held only during each attempt, so the books stay readable meanwhile.
    let until = std::time::Instant::now() + SWAP_WAIT;
    loop {
        match swap_once(target, new) {
            Ok(()) => return Ok(()),
            Err(e) if std::time::Instant::now() >= until => return Err(e),
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(400)),
        }
    }
}
const SWAP_WAIT: std::time::Duration = std::time::Duration::from_secs(20);

fn swap_once(target: &Path, new: &Path) -> Result<()> {
    let mut g = packs().lock();
    g.remove(&target.to_string_lossy().to_string());
    let bak = target.with_extension("okpack.bak");
    let _ = std::fs::remove_file(&bak);
    let had = target.exists();
    if had {
        std::fs::rename(target, &bak).map_err(|e| anyhow!("{e} ({})", target.display()))?;
    }
    if let Err(e) = std::fs::rename(new, target) {
        if had {
            let _ = std::fs::rename(&bak, target);
        }
        return Err(anyhow!("{e} ({})", new.display()));
    }
    let _ = std::fs::remove_file(&bak);
    Ok(())
}

/// The finished update of a pack that could not take the pack's place yet: it waits beside it.
pub fn pending_of(target: &Path) -> PathBuf {
    target.with_extension("okpack.next")
}

/// Like [`swap_in`], but when the pack cannot be replaced now (on Windows: something still holds it
/// open), the new file waits beside it and [`finish_pending`] puts it in place at the next start.
/// Returns whether the pack was replaced now.
pub fn swap_or_defer(target: &Path, new: &Path) -> Result<bool> {
    if target.extension().and_then(|e| e.to_str()) != Some("okpack") {
        return swap_in(target, new).map(|_| true); // only a pack waits for the next start
    }
    match swap_in(target, new) {
        Ok(()) => Ok(true),
        Err(e) => {
            let p = pending_of(target);
            if new != p {
                let _ = std::fs::remove_file(&p);
                std::fs::rename(new, &p).map_err(|_| e)?;
            }
            Ok(false)
        }
    }
}

/// At the start of the program, before anything opens a pack: updates that waited are put in place, and what an update
/// that did not end left beside a pack (each as large as the pack itself) is cleared away.
pub fn finish_pending(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for f in rd.flatten() {
        let p = f.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else { continue };
        if let Some(base) = name.strip_suffix(".okpack.bak") {
            // the version before: only the program's closing in the very middle of a swap leaves it alone
            let target = p.with_file_name(format!("{base}.okpack"));
            if target.exists() {
                let _ = std::fs::remove_file(&p);
            } else {
                let _ = std::fs::rename(&p, &target);
            }
            continue;
        }
        if name.ends_with(".okpack.new") || name.ends_with(".okpack.delta") {
            let _ = std::fs::remove_file(&p);
            continue;
        }
        let Some(base) = name.strip_suffix(".okpack.next") else { continue };
        let target = p.with_file_name(format!("{base}.okpack"));
        if version_info(&p).is_err() {
            let _ = std::fs::remove_file(&p);
            continue;
        }
        let _ = swap_once(&target, &p);
    }
}

/// Nothing read the packs for a while (`rest.rs`): the spare connections are closed, and their page caches go
/// with them. Each pack stays known, with its dictionary; the next reading opens a connection again.
pub(crate) fn rest() {
    let all: Vec<std::sync::Arc<Pack>> = packs().lock().values().cloned().collect();
    for p in all {
        let spare = std::mem::take(&mut *p.idle.lock());
        drop(spare);
    }
}

pub(crate) fn with_pack<T>(path: &str, f: impl FnOnce(&PackConn) -> Result<T>) -> Result<T> {
    crate::rest::used();
    let sig = sig_of(path);
    let (pk, conn) = {
        let mut g = packs().lock();
        match g.get(path).filter(|p| p.sig == sig) {
            Some(p) => (p.clone(), None),
            None => {
                let (p, c) = connect(path)?;
                let p = std::sync::Arc::new(p);
                g.insert(path.to_string(), p.clone());
                (p, Some(c))
            }
        }
    };
    let conn = match conn.or_else(|| pk.idle.lock().pop()) {
        Some(c) => c,
        None => {
            let c = plain_conn(Path::new(path))?;
            if let Some(k) = &pk.keys {
                crate::locks::attach(&c, k)?;
            }
            c
        }
    };
    let r = f(&PackConn { conn: &conn, dict: pk.dict.as_ref() });
    let mut idle = pk.idle.lock();
    if idle.len() < IDLE_CONNS {
        idle.push(conn);
    }
    r
}

fn meta_of(p: &PackConn) -> Result<serde_json::Map<String, Value>> {
    let mut m = serde_json::Map::new();
    let mut st = p.conn.prepare("SELECT key, value FROM pack")?;
    for r in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.flatten() {
        let v = if r.0 == "priority" || r.0 == "format" { json!(r.1.parse::<i64>().unwrap_or(0)) } else { json!(r.1) };
        m.insert(r.0, v);
    }
    Ok(m)
}

/// A pack's own description and catalog: categories (with parent and order) and books.
pub fn open(path: &str) -> Result<Value> {
    with_pack(path, |p| {
        let meta = meta_of(p)?;
        let mut cats = vec![];
        let mut st = p.conn.prepare("SELECT id, parent, title, ord, description FROM category ORDER BY id")?;
        for r in st.query_map([], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "parent": r.get::<_, Option<i64>>(1)?, "title": r.get::<_, String>(2)?, "ord": r.get::<_, i64>(3)?, "description": r.get::<_, Option<String>>(4)? })))? {
            cats.push(r?);
        }
        // books whose own file (a PDF) is kept in the pack
        let files: HashMap<i64, (String, i64)> = if has_table(p.conn, "main", "book_file")? {
            let mut st = p.conn.prepare("SELECT book, mime, size FROM book_file")?;
            let m = st.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?.collect::<rusqlite::Result<_>>()?;
            m
        } else {
            HashMap::new()
        };
        // a book whose text the program may serve in place of another pack's book (`replaces`, fixes.rs):
        // the other book's work id
        let replaces: HashMap<i64, String> = if has_table(p.conn, "main", "book_extra")? {
            let mut st = p.conn.prepare("SELECT book, data FROM book_extra WHERE key = 'replaces'")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter().filter_map(|(b, d)| Some((b, unzip_json(&d).ok()?.as_str()?.to_string()))).collect()
        } else {
            HashMap::new()
        };
        // the books it is the whole of (`replaces: [..]`, fixes.rs): their work ids
        let wholes: HashMap<i64, Value> = if has_table(p.conn, "main", "book_extra")? {
            let mut st = p.conn.prepare("SELECT book, data FROM book_extra WHERE key = 'replaces_all'")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter().filter_map(|(b, d)| Some((b, unzip_json(&d).ok()?))).collect()
        } else {
            HashMap::new()
        };
        // the book it comments on, when the library's order names it (okorder's `base`): a work id
        let bases: HashMap<i64, String> = if has_table(p.conn, "main", "book_extra")? {
            let mut st = p.conn.prepare("SELECT book, data FROM book_extra WHERE key = 'base'")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter().filter_map(|(b, d)| Some((b, unzip_json(&d).ok()?.as_str()?.to_string()))).collect()
        } else {
            HashMap::new()
        };
        let editions: HashMap<i64, Value> = if has_table(p.conn, "main", "book_extra")? {
            let mut st = p.conn.prepare("SELECT book, data FROM book_extra WHERE key = 'edition'")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter().filter_map(|(b, d)| Some((b, unzip_json(&d).ok()?))).collect()
        } else {
            HashMap::new()
        };
        let mut books = vec![];
        let mut st = p.conn.prepare("SELECT id, work, title, authors, category, ord, lines, source, license, hash, meta FROM book ORDER BY id")?;
        for r in st.query_map([], |r| {
            // a book renamed by the library's order keeps its source title in meta "aliases" (okorder)
            let meta: Option<String> = r.get(10)?;
            let aliases = meta.filter(|m| m.contains("\"aliases\"")).and_then(|m| serde_json::from_str::<Value>(&m).ok()).and_then(|m| m.get("aliases").cloned()).unwrap_or(Value::Null);
            let mut b = json!({
                "id": r.get::<_, i64>(0)?, "work": r.get::<_, String>(1)?, "title": r.get::<_, String>(2)?,
                "authors": serde_json::from_str::<Value>(&r.get::<_, String>(3)?).unwrap_or(json!([])),
                "cat": r.get::<_, Option<i64>>(4)?, "ord": r.get::<_, i64>(5)?, "lines": r.get::<_, i64>(6)?,
                "source": r.get::<_, Option<String>>(7)?, "license": r.get::<_, Option<String>>(8)?, "hash": r.get::<_, String>(9)?,
            });
            if !aliases.is_null() {
                b["aliases"] = aliases;
            }

            if let Some((mime, size)) = files.get(&b["id"].as_i64().unwrap_or(0)) {
                b["file"] = json!({ "mime": mime, "size": size });
            }
            if let Some(w) = replaces.get(&b["id"].as_i64().unwrap_or(0)) {
                b["replaces"] = json!(w);
            }
            if let Some(w) = wholes.get(&b["id"].as_i64().unwrap_or(0)) {
                b["replaces_all"] = w.clone();
            }
            // one of several editions of the same title in one folder (okorder's "edition"): {name, first}
            if let Some(e) = editions.get(&b["id"].as_i64().unwrap_or(0)) {
                b["edition"] = e.clone();
            }
            if let Some(w) = bases.get(&b["id"].as_i64().unwrap_or(0)) {
                b["base"] = json!(w);
            }
            Ok(b)
        })? {
            books.push(r?);
        }
        Ok(json!({ "meta": meta, "cats": cats, "books": books }))
    })
}

/// The lines of one book, as they were written (headings as `<hN>` lines).
pub fn book_lines(path: &str, id: i64) -> Result<Vec<String>> {
    with_pack(path, |p| {
        let mut d = match p.dict {
            Some(dd) => zstd::bulk::Decompressor::with_prepared_dictionary(dd)?,
            None => zstd::bulk::Decompressor::new()?,
        };
        let mut st = p.conn.prepare_cached("SELECT data FROM chunk WHERE book = ?1 ORDER BY n")?;
        let mut out = vec![];
        for blob in st.query_map(params![id], |r| r.get::<_, Vec<u8>>(0))? {
            let blob = blob?;
            let size = zstd::zstd_safe::get_frame_content_size(&blob).ok().flatten().unwrap_or((blob.len() * 16) as u64).min(256 * 1024 * 1024) as usize;
            let text = d.decompress(&blob, size.max(16))?;
            out.extend(String::from_utf8_lossy(&text).split('\n').map(str::to_string));
        }
        if out.is_empty() {
            let exists: Option<i64> = p.conn.query_row("SELECT id FROM book WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
            if exists.is_none() {
                bail!("הספר לא נמצא בחבילה");
            }
        }
        Ok(out)
    })
}

/// Some lines of one book, decompressing only the chunks that hold them (the library search reads a few lines
/// of thousands of books: a whole book each time was most of its time), and its opening lines `head`, as far as
/// they hold `head_chars` letters (or the whole book): what decides how the book is read (`booktext::is_structured`).
pub struct SomeLines {
    pub head: String,
    pub lines: HashMap<usize, String>,
}

pub fn book_some_lines(path: &str, id: i64, want: &[usize], head_chars: usize) -> Result<SomeLines> {
    with_pack(path, |p| {
        let mut d = match p.dict {
            Some(dd) => zstd::bulk::Decompressor::with_prepared_dictionary(dd)?,
            None => zstd::bulk::Decompressor::new()?,
        };
        let firsts: Vec<(i64, usize)> = {
            let mut st = p.conn.prepare_cached("SELECT n, first FROM chunk WHERE book = ?1 ORDER BY n")?;
            let r = st.query_map(params![id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?.max(0) as usize)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            r
        };
        if firsts.is_empty() {
            let exists: Option<i64> = p.conn.query_row("SELECT id FROM book WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
            if exists.is_none() {
                bail!("הספר לא נמצא בחבילה");
            }
        }
        let mut st = p.conn.prepare_cached("SELECT data FROM chunk WHERE book = ?1 AND n = ?2")?;
        let mut blob_of = |n: i64| -> Result<Vec<u8>> { Ok(st.query_row(params![id, n], |r| r.get(0))?) };
        let mut read = |blob: Vec<u8>| -> Result<String> {
            let size = zstd::zstd_safe::get_frame_content_size(&blob).ok().flatten().unwrap_or((blob.len() * 16) as u64).min(256 * 1024 * 1024) as usize;
            Ok(String::from_utf8_lossy(&d.decompress(&blob, size.max(16))?).into_owned())
        };
        let mut out = SomeLines { head: String::new(), lines: HashMap::new() };
        let mut want: Vec<usize> = want.to_vec();
        want.sort_unstable();
        want.dedup();
        let mut wi = 0;
        let mut head_letters = 0;
        for (k, &(n, first)) in firsts.iter().enumerate() {
            let end = firsts.get(k + 1).map(|x| x.1).unwrap_or(usize::MAX);
            let for_head = head_letters <= head_chars;
            while wi < want.len() && want[wi] < first {
                wi += 1;
            }
            let has_wanted = wi < want.len() && want[wi] < end;
            if !for_head && !has_wanted {
                if wi >= want.len() {
                    break;
                }
                continue;
            }
            if !has_wanted {
                // only its opening is wanted: decompressed no further than it (a part is ~1,000 lines)
                let blob = blob_of(n)?;
                let mut dec = match p.dict {
                    Some(dd) => zstd::stream::read::Decoder::with_prepared_dictionary(&blob[..], dd)?,
                    None => zstd::stream::read::Decoder::with_buffer(&blob[..])?,
                };
                let need = (head_chars + 1 - head_letters) * 4 + 4;
                let mut b = Vec::with_capacity(need);
                std::io::Read::read_to_end(&mut std::io::Read::take(&mut dec, need as u64), &mut b)?;
                let text = String::from_utf8_lossy(&b);
                if !out.head.is_empty() {
                    out.head.push('\n');
                }
                out.head.push_str(&text);
                head_letters += text.chars().count() + 1;
                continue;
            }
            if !for_head {
                // decompressed only as far as the last line asked for in this part
                let last = want[wi..].iter().take_while(|&&w| w < end).last().copied().unwrap_or(first);
                let blob = blob_of(n)?;
                let dec = match p.dict {
                    Some(dd) => zstd::stream::read::Decoder::with_prepared_dictionary(&blob[..], dd)?,
                    None => zstd::stream::read::Decoder::with_buffer(&blob[..])?,
                };
                let mut r = std::io::BufReader::with_capacity(64 * 1024, dec);
                let mut buf = Vec::new();
                for at in first..=last {
                    buf.clear();
                    if std::io::BufRead::read_until(&mut r, b'\n', &mut buf)? == 0 {
                        break;
                    }
                    while wi < want.len() && want[wi] < at {
                        wi += 1;
                    }
                    if want.get(wi) == Some(&at) {
                        let l = buf.strip_suffix(b"\n").unwrap_or(&buf);
                        out.lines.insert(at, String::from_utf8_lossy(l).into_owned());
                    }
                }
                continue;
            }
            let text = read(blob_of(n)?)?;
            if for_head {
                if !out.head.is_empty() {
                    out.head.push('\n');
                }
                out.head.push_str(&text);
                head_letters += text.chars().count() + 1;
            }
            {
                for (i, l) in text.split('\n').enumerate() {
                    let at = first + i;
                    while wi < want.len() && want[wi] < at {
                        wi += 1;
                    }
                    if wi >= want.len() {
                        break;
                    }
                    if want[wi] == at {
                        out.lines.insert(at, l.to_string());
                    }
                }
            }
        }
        Ok(out)
    })
}

pub fn book_text(path: &str, id: i64) -> Result<String> {
    Ok(book_lines(path, id)?.join("\n"))
}

/// Bytes `start..end` of a book's own file in a pack (`end` past the file = to its end), read from
/// the parts that hold them only.
pub fn file_range(path: &str, id: i64, start: u64, end: Option<u64>) -> Result<Vec<u8>> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_file")? {
            bail!("לספר הזה אין קובץ בחבילה");
        }
        let (size, part): (i64, i64) = p.conn.query_row("SELECT size, part FROM book_file WHERE book = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?.ok_or_else(|| anyhow!("לספר הזה אין קובץ בחבילה"))?;
        let (size, part) = (size as u64, part.max(1) as u64);
        let end = end.unwrap_or(size).min(size);
        let start = start.min(end);
        if end - start > crate::fsx::MAX_READ {
            bail!("הקובץ גדול מדי לקריאה בבת אחת ({} מ\"ב)", (end - start) / (1024 * 1024));
        }
        let mut out = Vec::with_capacity((end - start) as usize);
        if end == start {
            return Ok(out);
        }
        let (first, last) = (start / part, (end - 1) / part);
        let mut st = p.conn.prepare_cached("SELECT n, data FROM book_file_part WHERE book = ?1 AND n BETWEEN ?2 AND ?3 ORDER BY n")?;
        let mut rows = st.query(params![id, first as i64, last as i64])?;
        let mut want = first;
        while let Some(r) = rows.next()? {
            let n: i64 = r.get(0)?;
            if n as u64 != want {
                bail!("קובץ הספר בחבילה פגום (חסר חלק {want})");
            }
            let data = r.get_ref(1)?.as_blob()?;
            let base = n as u64 * part;
            let a = start.saturating_sub(base) as usize;
            let b = ((end - base) as usize).min(data.len());
            if a < b {
                out.extend_from_slice(&data[a..b]);
            }
            want += 1;
        }
        if out.len() as u64 != end - start {
            bail!("קובץ הספר בחבילה פגום");
        }
        Ok(out)
    })
}

/// A picture of a book, by the name its text gives it; None when the pack does not hold it.
pub fn book_pic(path: &str, id: i64, name: &str) -> Result<Option<Vec<u8>>> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_pic")? {
            return Ok(None);
        }
        Ok(p.conn.query_row("SELECT p.data FROM book_pic b JOIN pic p ON p.sha256 = b.sha256 WHERE b.book = ?1 AND b.name = ?2", params![id, name], |r| r.get(0)).optional()?)
    })
}

/// The names of the pictures the pack holds of a book.
pub fn pic_names(path: &str, id: i64) -> Result<Vec<String>> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_pic")? {
            return Ok(vec![]);
        }
        let mut st = p.conn.prepare("SELECT name FROM book_pic WHERE book = ?1 ORDER BY name")?;
        let v = st.query_map(params![id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    })
}

/// The pictures no book of the pack has any more, taken out (after books were taken out of it).
fn drop_lone_pics(conn: &Connection) -> Result<()> {
    if has_table(conn, "main", "pic")? {
        conn.execute("DELETE FROM pic WHERE sha256 NOT IN (SELECT sha256 FROM book_pic)", [])?;
    }
    Ok(())
}

/// Writes a book's own file out of the pack to `dest`, part by part (through `<dest>.part`, renamed when whole).
/// A file already there with the same size is kept as it is.
pub fn file_copy_out(path: &str, id: i64, dest: &Path) -> Result<u64> {
    use std::io::Write;
    let size = virtual_size(&format!("{FILE_PREFIX}{id}:{path}")).ok_or_else(|| anyhow!("לספר הזה אין קובץ בחבילה"))?;
    if std::fs::metadata(dest).map(|m| m.len() == size).unwrap_or(false) {
        return Ok(size);
    }
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = dest.with_extension("part");
    let mut f = std::io::BufWriter::new(std::fs::File::create(&tmp).with_context(|| format!("cannot write {}", tmp.display()))?);
    let step = 8 * 1024 * 1024;
    let mut at = 0;
    while at < size {
        let end = (at + step).min(size);
        f.write_all(&file_range(path, id, at, Some(end))?)?;
        at = end;
    }
    f.flush()?;
    drop(f);
    let _ = std::fs::remove_file(dest);
    std::fs::rename(&tmp, dest)?;
    Ok(size)
}

/// `read_bytes` of `okpack-file:<book id>:<pack path>` (see [`FILE_PREFIX`]); None for any other path.
pub fn read_virtual(path: &str, start: u64, end: Option<u64>) -> Option<Result<Vec<u8>>> {
    let rest = path.strip_prefix(FILE_PREFIX)?;
    let (id, pack) = rest.split_once(':')?;
    let id: i64 = id.parse().ok()?;
    Some(file_range(pack, id, start, end))
}

/// The size of a book's own file in a pack (for `okpack-file:` paths), if it has one.
pub fn virtual_size(path: &str) -> Option<u64> {
    let (id, pack) = path.strip_prefix(FILE_PREFIX)?.split_once(':')?;
    let id: i64 = id.parse().ok()?;
    with_pack(pack, |p| {
        if !has_table(p.conn, "main", "book_file")? {
            return Ok(None);
        }
        Ok(p.conn.query_row("SELECT size FROM book_file WHERE book = ?1", params![id], |r| r.get::<_, i64>(0)).optional()?.map(|s| s as u64))
    })
    .ok()
    .flatten()
}

pub(crate) fn unzip_json(data: &[u8]) -> Result<Value> {
    let size = zstd::zstd_safe::get_frame_content_size(data).ok().flatten().unwrap_or((data.len() * 16) as u64).min(1 << 30) as usize;
    let raw = zstd::bulk::decompress(data, size.max(16))?;
    Ok(serde_json::from_slice(&raw)?)
}

/// A pair's links as the pack keeps them: (how many, their fingerprint, the data).
pub(crate) fn zip_links(rows: &Value) -> Result<(i64, String, Vec<u8>)> {
    let text = rows.to_string();
    let data = zstd::bulk::compress(text.as_bytes(), LINK_LEVEL)?;
    Ok((rows.as_array().map_or(0, |a| a.len()) as i64, fingerprint(&[text]), data))
}

/// The link pairs of a pack: `[[from_book, to_book, kind, n]…]` (a small table, read once).
pub fn link_pairs(path: &str) -> Result<Value> {
    let (kinds, rows) = link_pair_rows(path)?;
    Ok(Value::Array(rows.into_iter().map(|(f, t, k, n)| json!([f, t, kinds[k as usize], n])).collect()))
}

pub type LinkPairRows = (Vec<String>, Vec<(i64, i64, u32, i64)>);
/// The same as plain numbers — (from_book, to_book, kind's number in the list of kinds, links) — and the kinds'
/// names: half a million pairs in Otzaria's pack, which as JSON took a few hundred MB for a moment.
pub fn link_pair_rows(path: &str) -> Result<LinkPairRows> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "link_pair")? {
            return Ok((vec![], vec![]));
        }
        let mut kinds: Vec<String> = vec![];
        let mut kid: HashMap<i64, u32> = HashMap::new();
        let mut st = p.conn.prepare("SELECT id, name FROM link_kind")?;
        for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
            let (id, name) = r?;
            kid.insert(id, kinds.len() as u32);
            kinds.push(name);
        }
        let mut st = p.conn.prepare("SELECT from_book, to_book, kind, n FROM link_pair ORDER BY from_book, to_book")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?)))?;
        let mut out = vec![];
        for r in rows {
            let (f, t, k, n) = r?;
            if let Some(&k) = kid.get(&k) {
                out.push((f, t, k, n));
            }
        }
        Ok((kinds, out))
    })
}

/// The line pairs of every link that starts or ends in one of `books`: (from_book, to_book, kind, [(from line, to line)]).
pub fn lines_touching(path: &str, books: &[i64]) -> Result<Vec<(i64, i64, String, Vec<(i64, i64)>)>> {
    #[derive(serde::Deserialize)]
    struct Row(i64, serde::de::IgnoredAny, i64, serde::de::IgnoredAny, #[serde(default)] serde::de::IgnoredAny);
    with_pack(path, |p| {
        if books.is_empty() || !has_table(p.conn, "main", "link_pair")? {
            return Ok(vec![]);
        }
        let ids = books.iter().map(|b| b.to_string()).collect::<Vec<_>>().join(",");
        let mut st = p.conn.prepare(&format!("SELECT p.from_book, p.to_book, k.name, p.data FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.from_book IN ({ids}) UNION ALL SELECT p.from_book, p.to_book, k.name, p.data FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.to_book IN ({ids}) AND p.from_book NOT IN ({ids})"))?;
        let mut rows = st.query([])?;
        let mut out = vec![];
        let mut dec = zstd::bulk::Decompressor::new()?;
        while let Some(r) = rows.next()? {
            let data: Vec<u8> = r.get(3)?;
            let size = zstd::zstd_safe::get_frame_content_size(&data).ok().flatten().unwrap_or((data.len() * 16) as u64).min(1 << 30) as usize;
            let raw = dec.decompress(&data, size.max(16))?;
            let v: Vec<Row> = serde_json::from_slice(&raw)?;
            out.push((r.get(0)?, r.get(1)?, r.get::<_, String>(2)?, v.into_iter().map(|x| (x.0, x.2)).collect()));
        }
        Ok(out)
    })
}

/// Every book's links to another pack's books (`links_out`): [(book, [[title, kind, [line, line there, …], "in"?], …])].
/// "in": the other book is the commentary (or translation) of this one, its links pointing in.
pub fn links_out(path: &str) -> Result<Vec<(i64, Value)>> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_extra")? {
            return Ok(vec![]);
        }
        let mut st = p.conn.prepare_cached("SELECT book, data FROM book_extra WHERE key = 'links_out'")?;
        let mut rows = st.query([])?;
        let mut out = vec![];
        while let Some(r) = rows.next()? {
            let data: Vec<u8> = r.get(1)?;
            out.push((r.get(0)?, unzip_json(&data)?));
        }
        Ok(out)
    })
}

/// The line pairs (from line, to line) of every link between two books of a pack, from `from` to `to`, by kind.
pub fn pair_lines(path: &str, from: i64, to: i64) -> Result<Vec<(String, Vec<(i64, i64)>)>> {
    #[derive(serde::Deserialize)]
    struct Row(i64, serde::de::IgnoredAny, i64, serde::de::IgnoredAny, #[serde(default)] serde::de::IgnoredAny);
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "link_pair")? {
            return Ok(vec![]);
        }
        let mut st = p.conn.prepare_cached("SELECT k.name, p.data FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.from_book = ?1 AND p.to_book = ?2")?;
        let mut rows = st.query(params![from, to])?;
        let mut out = vec![];
        while let Some(r) = rows.next()? {
            let data: Vec<u8> = r.get(1)?;
            let size = zstd::zstd_safe::get_frame_content_size(&data).ok().flatten().unwrap_or((data.len() * 16) as u64).min(1 << 30) as usize;
            let raw = zstd::bulk::decompress(&data, size.max(16))?;
            let v: Vec<Row> = serde_json::from_slice(&raw)?;
            out.push((r.get::<_, String>(0)?, v.into_iter().map(|x| (x.0, x.2)).collect()));
        }
        Ok(out)
    })
}

/// Every link of one book, both ways: `{from: [{book, kind, rows}], to: [{book, kind, rows}]}`;
/// `from` = links that start in this book (rows as in `Writer::add_links`), `to` = links that point to it.
pub fn book_links(path: &str, id: i64) -> Result<Value> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "link_pair")? {
            return Ok(json!({ "from": [], "to": [] }));
        }
        let read = |sql: &str| -> Result<Vec<Value>> {
            let mut st = p.conn.prepare_cached(sql)?;
            let mut rows = st.query(params![id])?;
            let mut out = vec![];
            while let Some(r) = rows.next()? {
                let data: Vec<u8> = r.get(2)?;
                out.push(json!({ "book": r.get::<_, i64>(0)?, "kind": r.get::<_, String>(1)?, "rows": unzip_json(&data)? }));
            }
            Ok(out)
        };
        let from = read("SELECT p.to_book, k.name, p.data FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.from_book = ?1")?;
        let to = read("SELECT p.from_book, k.name, p.data FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.to_book = ?1")?;
        Ok(json!({ "from": from, "to": to }))
    })
}

/// What the pack says about one book beyond the catalog (descriptions, acronyms, generation…).
pub fn book_meta(path: &str, id: i64) -> Result<Value> {
    with_pack(path, |p| {
        let m: Option<String> = p.conn.query_row("SELECT meta FROM book WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
        Ok(m.and_then(|m| serde_json::from_str(&m).ok()).unwrap_or(Value::Null))
    })
}

/// The relations of a pack: `[[book, kind, other, ord]…]`.
pub fn relations(path: &str) -> Result<Value> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "relation")? {
            return Ok(json!([]));
        }
        let mut st = p.conn.prepare("SELECT book, kind, other, ord FROM relation ORDER BY book, kind, ord")?;
        let v: Vec<Value> = st.query_map([], |r| Ok(json!([r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?])))?.collect::<rusqlite::Result<_>>()?;
        Ok(Value::Array(v))
    })
}

/// One extra of a book (`refs`, `alt_toc`, `notes`), or null.
pub fn book_extra(path: &str, id: i64, key: &str) -> Result<Value> {
    with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_extra")? {
            return Ok(Value::Null);
        }
        let data: Option<Vec<u8>> = p.conn.query_row("SELECT data FROM book_extra WHERE book = ?1 AND key = ?2", params![id, key], |r| r.get(0)).optional()?;
        match data {
            Some(d) => unzip_json(&d),
            None => Ok(Value::Null),
        }
    })
}

/// Sets one key of a pack's own table (e.g. a private pack's `update_token`). Standard keys are refused.
pub fn set_key(path: &Path, key: &str, value: &str) -> Result<()> {
    if ["format", "id", "books_hash", "delta_from", "delta_from_hash", "target_hash", "needs"].contains(&key) {
        bail!("the key {key} cannot be set");
    }
    let conn = Connection::open(path)?;
    conn.execute("INSERT OR REPLACE INTO pack (key, value) VALUES (?1, ?2)", params![key, value])?;
    Ok(())
}

/// Reads every book of a pack back and checks it against the fingerprint and line count taken from
/// the source text when the pack was built. Returns (books checked, books that differ with why).
pub fn verify(path: &str) -> Result<(usize, Vec<(String, String)>)> {
    let rows: Vec<(i64, String, i64, String)> = with_pack(path, |p| {
        let mut st = p.conn.prepare("SELECT id, title, lines, hash FROM book ORDER BY id")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(v)
    })?;
    let mut bad = vec![];
    for (id, title, lines, hash) in &rows {
        // (a locked book's words cannot be read here: only the notice in their place is)
        let hash = if crate::locks::is_locked(hash) { &book_lines(path, *id).map(|l| fingerprint(&l)).unwrap_or_default() } else { hash };
        match book_lines(path, *id) {
            Ok(l) if l.len() as i64 != *lines => bad.push((title.clone(), format!("{} lines, expected {lines}", l.len()))),
            Ok(l) if fingerprint(&l) != *hash => bad.push((title.clone(), "the text differs from the source".into())),
            Ok(_) => {}
            Err(e) => bad.push((title.clone(), format!("{e:#}"))),
        }
    }
    // the books' own files: read back whole and checked against their SHA-256
    let files: Vec<(i64, String, i64, String)> = with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_file")? {
            return Ok(vec![]);
        }
        let mut st = p.conn.prepare("SELECT f.book, b.title, f.size, f.sha256 FROM book_file f JOIN book b ON b.id = f.book ORDER BY f.book")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(v)
    })?;
    for (id, title, size, sha) in files {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        let mut at = 0u64;
        let mut err = None;
        while at < size as u64 {
            let to = (at + 64 * 1024 * 1024).min(size as u64);
            match file_range(path, id, at, Some(to)) {
                Ok(b) => h.update(&b),
                Err(e) => {
                    err = Some(format!("{e:#}"));
                    break;
                }
            }
            at = to;
        }
        let got: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if let Some(e) = err {
            bad.push((title, format!("file: {e}")));
        } else if got != sha {
            bad.push((title, "the file differs from the source".into()));
        }
    }
    // the books' pictures: each is there, and is the very one that was put in
    let pics: Vec<(String, String)> = with_pack(path, |p| {
        if !has_table(p.conn, "main", "book_pic")? {
            return Ok(vec![]);
        }
        let mut good: HashSet<String> = HashSet::new();
        let mut st = p.conn.prepare("SELECT sha256, data FROM pic")?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            let sha: String = r.get(0)?;
            if sha256_of(r.get_ref(1)?.as_blob()?) == sha {
                good.insert(sha);
            }
        }
        let mut st = p.conn.prepare("SELECT b.title, x.name, x.sha256 FROM book_pic x JOIN book b ON b.id = x.book ORDER BY x.book, x.name")?;
        let v: Vec<(String, String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(v.into_iter().filter(|x| !good.contains(&x.2)).map(|x| (x.0, format!("the picture {} is missing or differs from the source", x.1))).collect())
    })?;
    bad.extend(pics);
    Ok((rows.len(), bad))
}

/// The references of a book's lines (level 0 = text, 1..6 = a heading).
pub fn sections(path: &str, id: i64) -> Result<Value> {
    with_pack(path, |p| {
        let mut st = p.conn.prepare_cached("SELECT level, ref FROM section WHERE book = ?1 ORDER BY idx")?;
        let rows: Vec<Value> = st.query_map(params![id], |r| Ok(json!([r.get::<_, i64>(0)?, r.get::<_, String>(1)?])))?.collect::<rusqlite::Result<_>>()?;
        Ok(json!(rows))
    })
}

/// Several packs as one library. Categories are joined by their titles; the order of a category is
/// taken from the lowest-priority pack that has it (the open pack builds the tree, the others add to it).
/// A work that is in more than one pack is shown from the pack with the highest priority, and the
/// others are listed under `alts`.
pub fn catalog(paths: &[String]) -> Result<Value> {
    struct P {
        path: String,
        meta: serde_json::Map<String, Value>,
        info: Value,
    }
    let mut ps = vec![];
    let mut errors = vec![];
    for path in paths {
        match open(path) {
            Ok(info) => ps.push(P { path: path.clone(), meta: info["meta"].as_object().cloned().unwrap_or_default(), info }),
            Err(e) => errors.push(json!({ "path": path, "error": e.to_string() })),
        }
    }
    let prio = |p: &P| p.meta.get("priority").and_then(|v| v.as_i64()).unwrap_or(0);
    // lowest priority first: the base tree comes first, and later packs win on the same work
    let mut order: Vec<usize> = (0..ps.len()).collect();
    order.sort_by_key(|&i| prio(&ps[i]));
    let mut cat_ord: BTreeMap<Vec<String>, i64> = BTreeMap::new();
    let mut works: HashMap<String, (usize, Value)> = HashMap::new();
    let mut alts: HashMap<String, Vec<Value>> = HashMap::new();
    let mut seq: Vec<String> = vec![];
    // which packs hold each category (to know where several packs meet)
    let mut cat_packs: HashMap<Vec<String>, HashSet<usize>> = HashMap::new();
    let mut cat_src: HashMap<Vec<String>, usize> = HashMap::new();
    // each pack's books are taken out of its list as they are joined (never copied: tens of thousands of them)
    let counts: Vec<usize> = ps.iter().map(|p| p.info["books"].as_array().map(|a| a.len()).unwrap_or(0)).collect();
    for &pi in &order {
        let own = match ps[pi].info.get_mut("books").map(Value::take) {
            Some(Value::Array(v)) => v,
            _ => vec![],
        };
        let p = &ps[pi];
        let cats: HashMap<i64, (Option<i64>, String, i64)> =
            p.info["cats"].as_array().into_iter().flatten().filter_map(|c| Some((c["id"].as_i64()?, (c["parent"].as_i64(), c["title"].as_str()?.to_string(), c["ord"].as_i64().unwrap_or(0))))).collect();
        let path_of = |mut id: Option<i64>| {
            let mut out = vec![];
            let mut n = 0;
            while let Some(i) = id {
                let Some((par, t, _)) = cats.get(&i) else { break };
                out.insert(0, t.clone());
                id = *par;
                n += 1;
                if n > 40 {
                    break;
                }
            }
            out
        };
        for (id, (par, _, ord)) in &cats {
            let mut full = path_of(*par);
            full.push(cats[id].1.clone());
            cat_packs.entry(full.clone()).or_default().insert(pi);
            cat_src.entry(full.clone()).or_insert(pi);
            cat_ord.entry(full).or_insert(*ord);
        }
        for mut e in own {
            let work = e["work"].as_str().unwrap_or("").to_string();
            e["pack"] = json!(pi);
            e["path"] = json!(path_of(e["cat"].as_i64()));
            if let Some((old_pi, old)) = works.remove(&work) {
                let _ = old_pi;
                alts.entry(work.clone()).or_default().push(json!({ "pack": old["pack"], "id": old["id"], "title": old["title"] }));
            } else {
                seq.push(work.clone());
            }
            works.insert(work, (pi, e));
        }
    }
    let mut books: Vec<Value> = seq
        .iter()
        .filter_map(|w| {
            let (_, mut e) = works.remove(w)?;
            if let Some(a) = alts.remove(w) {
                e["alts"] = json!(a);
            }
            Some(e)
        })
        .collect();
    // the order's flags (okorder): bold categories, and categories whose children go by name, books of
    // every pack and folders together
    let mut flags: BTreeMap<Vec<String>, serde_json::Map<String, Value>> = BTreeMap::new();
    for &pi in &order {
        let Some(f) = ps[pi].meta.get("cat_flags").and_then(|v| v.as_str()) else { continue };
        for e in serde_json::from_str::<Value>(f).unwrap_or(json!([])).as_array().into_iter().flatten() {
            let path: Vec<String> = e["path"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
            let m = flags.entry(path).or_default();
            for (k, v) in e.as_object().into_iter().flatten() {
                if k != "path" {
                    m.insert(k.clone(), v.clone());
                }
            }
        }
    }
    // a pack the library's order was applied to (okorder) has places of its own; another pack (one built
    // from the user's folder, …) only a list
    let ordered: Vec<bool> = ps.iter().map(|p| p.meta.contains_key("cat_flags")).collect();
    // the folders and the books of every category, found once: each rule below asks only for its own
    // category's children (asking every book for every rule took seconds in a library of 40,000 books)
    let all = Kids::of(&cat_ord, &books);
    for (path, f) in &flags {
        if f.get("alpha").is_none() {
            continue;
        }
        let mid = crate::okorder::ALPHA_MID;
        // (title, is a folder, index)
        let mut kids: Vec<(String, bool, usize)> = vec![];
        // with them, what a pack without the library's order puts here (a private pack built from a folder)
        let unordered_cat = |k: &Vec<String>| !cat_src.get(k).map(|&p| ordered.get(p).copied().unwrap_or(false)).unwrap_or(false);
        let unordered_book = |b: &Value| !ordered.get(b["pack"].as_u64().unwrap_or(0) as usize).copied().unwrap_or(false);
        let cat_keys: Vec<Vec<String>> = all.dirs(path).iter().filter(|k| cat_ord.get(*k).is_some_and(|o| *o == mid) || unordered_cat(k)).cloned().collect();
        for (i, k) in cat_keys.iter().enumerate() {
            kids.push((k.last().cloned().unwrap_or_default(), true, i));
        }
        for &i in all.books(path) {
            let b = &books[i];
            if b["ord"].as_i64() == Some(mid) || unordered_book(b) {
                kids.push((b["title"].as_str().unwrap_or("").to_string(), false, i));
            }
        }
        kids.sort_by_cached_key(|k| (crate::okorder::alpha_key(&k.0), k.0.clone()));
        for (n, (_, is_cat, i)) in kids.into_iter().enumerate() {
            let o = mid + n as i64;
            if is_cat {
                cat_ord.insert(cat_keys[i].clone(), o);
            } else {
                books[i]["ord"] = json!(o);
            }
        }
    }
    mix_by_name(&ordered, &flags, &cat_packs, &cat_src, &all, &mut cat_ord, &mut books);
    // a folder in the canonical order (okorder's `canon`): the children of every pack, folders and books, in
    // the order of the Bible / the tractates … where they hold such places (a private pack's books too)
    for (path, f) in &flags {
        if f.get("canon").is_none() || f.get("alpha").is_some() {
            continue;
        }
        // (ord, is a book, name, a folder's path | a book's index)
        let mut items: Vec<(i64, bool, String, Result<Vec<String>, usize>)> = all.dirs(path).iter().map(|k| (cat_ord.get(k).copied().unwrap_or(0), false, k.last().cloned().unwrap_or_default(), Ok(k.clone()))).collect();
        for &i in all.books(path) {
            let b = &books[i];
            items.push((b["ord"].as_i64().unwrap_or(0), true, b["title"].as_str().unwrap_or("").to_string(), Err(i)));
        }
        items.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
        let names: Vec<String> = items.iter().map(|x| x.2.clone()).collect();
        let Some(perm) = crate::okorder::canon_resort(&names, path.first().map(|s| s.as_str())) else { continue };
        let base = items.first().map(|x| x.0).unwrap_or(0);
        for (n, &k) in perm.iter().enumerate() {
            let o = base + n as i64;
            match &items[k].3 {
                Ok(p) => {
                    cat_ord.insert(p.clone(), o);
                }
                Err(i) => books[*i]["ord"] = json!(o),
            }
        }
    }
    let packs: Vec<Value> = ps.iter().zip(&counts).map(|(p, n)| json!({ "path": p.path, "meta": p.meta, "books": n })).collect();
    let cats: Vec<Value> = cat_ord
        .into_iter()
        .map(|(k, v)| {
            let bold = flags.get(&k).map(|f| f.contains_key("bold")).unwrap_or(false);
            if bold {
                json!({ "path": k, "ord": v, "bold": true })
            } else {
                json!({ "path": k, "ord": v })
            }
        })
        .collect();
    Ok(json!({ "packs": packs, "cats": cats, "books": books, "errors": errors }))
}

/// The children of every category of a joined catalog: its folders (their paths, in the order of the
/// paths) and its books (their places in the list, rising).
struct Kids {
    dirs: HashMap<Vec<String>, Vec<Vec<String>>>,
    books: HashMap<Vec<String>, Vec<usize>>,
}

impl Kids {
    fn of(cat_ord: &BTreeMap<Vec<String>, i64>, books: &[Value]) -> Kids {
        let mut k = Kids { dirs: HashMap::new(), books: HashMap::new() };
        for path in cat_ord.keys().filter(|p| !p.is_empty()) {
            k.dirs.entry(path[..path.len() - 1].to_vec()).or_default().push(path.clone());
        }
        for (i, b) in books.iter().enumerate() {
            let path: Vec<String> = b["path"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
            k.books.entry(path).or_default().push(i);
        }
        k
    }
    fn dirs(&self, parent: &[String]) -> &[Vec<String>] {
        self.dirs.get(parent).map(|v| v.as_slice()).unwrap_or(&[])
    }
    fn books(&self, parent: &[String]) -> &[usize] {
        self.books.get(parent).map(|v| v.as_slice()).unwrap_or(&[])
    }
}

/// The books of the Bible, the tractates of the Mishna and the Talmud, and the four parts of the
/// Shulchan Aruch, in their order: books named for them keep this order when packs are joined.
#[rustfmt::skip] // a table laid out by hand
const CANON: &[&str] = &[
    "בראשית", "שמות", "ויקרא", "במדבר", "דברים", "יהושע", "שופטים", "שמואל", "מלכים", "ישעיה", "ישעיהו", "ירמיה", "ירמיהו", "יחזקאל",
    "הושע", "יואל", "עמוס", "עובדיה", "יונה", "מיכה", "נחום", "חבקוק", "צפניה", "חגי", "זכריה", "מלאכי", "תהלים", "תהילים", "משלי", "איוב",
    "שיר השירים", "רות", "איכה", "קהלת", "אסתר", "דניאל", "עזרא", "נחמיה", "דברי הימים",
    "ברכות", "פאה", "דמאי", "כלאים", "כלאיים", "שביעית", "תרומות", "מעשרות", "מעשר שני", "חלה", "ערלה", "ביכורים", "בכורים",
    "שבת", "עירובין", "ערובין", "פסחים", "שקלים", "יומא", "סוכה", "ביצה", "ראש השנה", "תענית", "מגילה", "מועד קטן", "חגיגה",
    "יבמות", "כתובות", "נדרים", "נזיר", "סוטה", "גיטין", "קידושין", "קדושין",
    "בבא קמא", "בבא מציעא", "בבא בתרא", "סנהדרין", "מכות", "שבועות", "עדיות", "עבודה זרה", "אבות", "הוריות",
    "זבחים", "מנחות", "חולין", "בכורות", "ערכין", "תמורה", "כריתות", "מעילה", "תמיד", "מדות", "מידות", "קנים", "קינים",
    "כלים", "אהלות", "אוהלות", "נגעים", "פרה", "טהרות", "מקואות", "מקוואות", "נדה", "נידה", "מכשירין", "זבים", "טבול יום", "ידים", "ידיים", "עוקצין", "עוקצים",
    "אורח חיים", "יורה דעה", "אבן העזר", "חושן משפט",
];

/// The six orders of the Mishna, after `CANON`.
const SEDERS: &[&str] = &["זרעים", "מועד", "נשים", "נזיקין", "קדשים", "קודשים", "טהרות"];

/// The place in `CANON` of the last name of it in a title (פני יהושע על ברכות → ברכות), if any.
pub(crate) fn canon_rank(title: &str) -> Option<usize> {
    // the orders of the Mishna: "סדר זרעים" … "סדר טהרות" (טהרות alone is a tractate)
    if let Some(rest) = title.trim().strip_prefix("סדר ") {
        if let Some(i) = SEDERS.iter().position(|s| rest.split_whitespace().next() == Some(*s)) {
            return Some(CANON.len() + i);
        }
    }
    // the names' words, split once: this is asked for every book where packs meet
    static NAMES: std::sync::OnceLock<Vec<Vec<&'static str>>> = std::sync::OnceLock::new();
    let names = NAMES.get_or_init(|| CANON.iter().map(|n| n.split(' ').collect()).collect());
    let words: Vec<String> = title.split(|c: char| c.is_whitespace() || "-–,.:()[]".contains(c)).map(|w| w.chars().filter(|c| !"״\"׳'".contains(*c)).collect::<String>()).filter(|w| !w.is_empty()).collect();
    let mut best: Option<(usize, usize)> = None; // (position in the title, place in CANON)
    for (r, nw) in names.iter().enumerate() {
        for at in (0..words.len()).rev() {
            if at + nw.len() <= words.len() && nw.iter().zip(&words[at..]).all(|(a, b)| *a == b.as_str()) {
                if best.map(|b| at > b.0).unwrap_or(true) {
                    best = Some((at, r));
                }
                break;
            }
        }
    }
    best.map(|b| b.1)
}

/// The tractates in the order of the Babylonian / the Jerusalem Talmud's own books (the order of their
/// folders in the library, which differs here and there from the Mishna's): their commentaries follow it.
#[rustfmt::skip] // a table laid out by hand
const BAVLI: &[&str] = &[
    "ברכות", "שבת", "עירובין", "ערובין", "פסחים", "ראש השנה", "יומא", "סוכה", "ביצה", "תענית", "מגילה", "מועד קטן", "חגיגה",
    "יבמות", "כתובות", "נדרים", "נזיר", "סוטה", "גיטין", "קידושין", "קדושין", "בבא קמא", "בבא מציעא", "בבא בתרא", "סנהדרין", "מכות",
    "שבועות", "עבודה זרה", "הוריות", "זבחים", "מנחות", "חולין", "בכורות", "ערכין", "תמורה", "כריתות", "מעילה", "תמיד", "נדה",
];
#[rustfmt::skip] // a table laid out by hand
const YERUSHALMI: &[&str] = &[
    "ברכות", "פאה", "דמאי", "כלאים", "שביעית", "תרומות", "מעשרות", "מעשר שני", "חלה", "ערלה", "ביכורים", "בכורים", "שבת", "עירובין",
    "ערובין", "פסחים", "יומא", "שקלים", "סוכה", "ראש השנה", "ביצה", "תענית", "מגילה", "חגיגה", "מועד קטן", "יבמות", "סוטה", "כתובות",
    "נדרים", "נזיר", "גיטין", "קידושין", "קדושין", "בבא קמא", "בבא מציעא", "בבא בתרא", "סנהדרין", "שבועות", "עבודה זרה", "מכות", "הוריות", "נדה",
];

/// `canon_rank` inside a section of the library (its top folder): under תלמוד בבלי / תלמוד ירושלמי the
/// tractates take the places of `CANON`'s tractates in that Talmud's own order (`BAVLI`, `YERUSHALMI`), so a
/// commentary's folder follows the order of the books it comments on; other names keep their places.
pub(crate) fn canon_rank_in(title: &str, section: Option<&str>) -> Option<usize> {
    use std::sync::OnceLock;
    static PERMS: OnceLock<[Vec<usize>; 2]> = OnceLock::new();
    let r = canon_rank(title)?;
    let k = match section {
        Some("תלמוד בבלי") => 0,
        Some("תלמוד ירושלמי") => 1,
        _ => return Some(r),
    };
    let perms = PERMS.get_or_init(|| {
        [BAVLI, YERUSHALMI].map(|own| {
            let mut perm: Vec<usize> = (0..CANON.len()).collect();
            let slots: Vec<usize> = (0..CANON.len()).filter(|&i| own.contains(&CANON[i])).collect();
            let mut by_own = slots.clone();
            by_own.sort_by_key(|&i| own.iter().position(|n| *n == CANON[i]));
            for (slot, from) in slots.iter().zip(by_own) {
                perm[from] = *slot;
            }
            perm
        })
    });
    Some(perms[k].get(r).copied().unwrap_or(r))
}

#[cfg(test)]
pub(crate) fn canon_rank_for_test(t: &str) -> Option<usize> {
    canon_rank(t)
}

/// Where several packs meet in one category, their lists must not follow one another (each pack's
/// folders, then each pack's books). What has a place of its own stays there: a folder with its
/// source's order (Otzaria's `orderIndex`, not its default 999) or a place in the library's order
/// (`okorder`, below `BOOKS_FROM`), a book placed by the library's order — only in a pack the library's
/// order was applied to (it has `cat_flags`); a pack built from a folder has no such places. The rest is put in one
/// order, folders first, then books: by name, but books named for the Bible, the tractates or the
/// parts of the Shulchan Aruch (most of them) in that order (`CANON`), the books of all packs together.
/// A category ordered by name (`alpha`) is put in order in `catalog` itself.
/// The folders of the generations, in their order; any other name comes before them (0).
const ERAS: [&str; 6] = ["תנאים", "אמוראים", "גאונים", "ראשונים", "אחרונים", "מחברי זמננו"];
fn era_rank(name: &str) -> usize {
    ERAS.iter().position(|e| *e == name.trim()).map(|i| i + 1).unwrap_or(0)
}

fn mix_by_name(
    ordered: &[bool],
    flags: &BTreeMap<Vec<String>, serde_json::Map<String, Value>>,
    cat_packs: &HashMap<Vec<String>, HashSet<usize>>,
    cat_src: &HashMap<Vec<String>, usize>,
    all: &Kids,
    cat_ord: &mut BTreeMap<Vec<String>, i64>,
    books: &mut [Value],
) {
    use crate::okorder::{alpha_key, ALPHA_MID};
    const BOOKS_FROM: i64 = 1_000_000;
    const OTZ_DEFAULT: i64 = 999;
    let mut packs_in: HashMap<&[String], HashSet<usize>> = HashMap::new();
    for (parent, dirs) in &all.dirs {
        let e = packs_in.entry(parent.as_slice()).or_default();
        for k in dirs {
            e.extend(cat_packs.get(k).into_iter().flatten().copied());
        }
    }
    for (path, list) in &all.books {
        packs_in.entry(path.as_slice()).or_default().extend(list.iter().map(|&i| books[i]["pack"].as_u64().unwrap_or(0) as usize));
    }
    for (&parent, ps) in &packs_in {
        if ps.len() < 2 || flags.get(parent).map(|f| f.contains_key("alpha")).unwrap_or(false) {
            continue;
        }
        let mut n = ALPHA_MID;
        // the folders here, with the places they have now
        let here: Vec<(&Vec<String>, i64)> = all.dirs(parent).iter().map(|k| (k, cat_ord.get(k).copied().unwrap_or(0))).collect();
        // (era, name's key, name, path)
        let mut free: Vec<(usize, String, String, Vec<String>)> = here
            .iter()
            .filter(|(k, o)| *o == OTZ_DEFAULT || *o >= BOOKS_FROM - 1 || !cat_src.get(*k).map(|&p| ordered.get(p).copied().unwrap_or(false)).unwrap_or(false))
            .map(|(k, _)| {
                let name = k.last().cloned().unwrap_or_default();
                (era_rank(&name), alpha_key(&name), name, (*k).clone())
            })
            .collect();
        // the folders of an era (ראשונים, אחרונים …) come after the others, in the order of the generations:
        // under תוספתא, "דפוס וילנא", "מהדורת ליברמן", "נוסח אחר", then "אחרונים", "מחברי זמננו"
        free.sort_by(|a, b| (a.0, &a.1, &a.2).cmp(&(b.0, &b.1, &b.2)));
        // where an ordered pack puts the texts first and then the folders of the eras (משנה: the six
        // orders, then ראשונים …), a free folder that is not an era's — another text, "משנה כתב יד
        // קאופמן" of a private pool — comes right before the first of those era folders, not after them all
        let free_paths: HashSet<&Vec<String>> = free.iter().map(|f| &f.3).collect();
        let is_free = |k: &Vec<String>, o: i64| free_paths.contains(k) || o >= BOOKS_FROM - 1;
        let era_of = |k: &Vec<String>| era_rank(k.last().map(String::as_str).unwrap_or(""));
        let first_era = here.iter().filter(|(k, o)| !is_free(k, *o) && era_of(k) > 0).map(|(_, o)| *o).min();
        // only where all the ordered folders after the first era are eras too (not under קבלה, whose
        // folders of authors come after its eras: a free folder there is more likely an author's)
        let first_era = first_era.filter(|&e| !here.iter().any(|(k, o)| !is_free(k, *o) && *o > e && era_of(k) == 0));
        let plain = free.iter().filter(|f| f.0 == 0).count() as i64;
        if let (Some(e), true) = (first_era, plain > 0) {
            for (k, o) in &here {
                if !is_free(k, *o) && *o >= e {
                    cat_ord.insert((*k).clone(), *o + plain);
                }
            }
            for &i in all.books(parent) {
                let o = books[i]["ord"].as_i64().unwrap_or(0);
                if o >= e && o < BOOKS_FROM && ordered.get(books[i]["pack"].as_u64().unwrap_or(0) as usize).copied().unwrap_or(false) {
                    books[i]["ord"] = json!(o + plain);
                }
            }
        }
        let mut before = first_era.unwrap_or(0);
        for (era, _, _, k) in free {
            if first_era.is_some() && era == 0 {
                cat_ord.insert(k, before);
                before += 1;
            } else {
                cat_ord.insert(k, n);
                n += 1;
            }
        }
        // (place in the canon, name's key, name, index)
        let mut free: Vec<(Option<usize>, String, String, usize)> = all
            .books(parent)
            .iter()
            .copied()
            .filter(|&i| books[i]["ord"].as_i64().unwrap_or(0) >= BOOKS_FROM || !ordered.get(books[i]["pack"].as_u64().unwrap_or(0) as usize).copied().unwrap_or(false))
            .map(|i| {
                let t = books[i]["title"].as_str().unwrap_or("").to_string();
                (canon_rank(&t), alpha_key(&t), t, i)
            })
            .collect();
        let canon = free.iter().filter(|x| x.0.is_some()).count() * 5 >= free.len() * 3;
        free.sort_by(|a, b| {
            let c = if canon { a.0.unwrap_or(usize::MAX).cmp(&b.0.unwrap_or(usize::MAX)) } else { std::cmp::Ordering::Equal };
            c.then_with(|| (&a.1, &a.2).cmp(&(&b.1, &b.2)))
        });
        n = n.max(ALPHA_MID + 100_000);
        for (_, _, _, i) in free {
            books[i]["ord"] = json!(n);
            n += 1;
        }
    }
}

// ------------------------------------------------------------------------------------------
// updates: a pack is updated by a small "delta" pack that holds only the books that changed
// ------------------------------------------------------------------------------------------

/// A fingerprint of a whole catalog: every work with the fingerprint of its text, and the tree.
/// After an update is applied, the result must have the same fingerprint as the new version.
pub(crate) fn books_hash_of(conn: &Connection, db: &str) -> Result<String> {
    let mut parts: Vec<String> = vec![];
    let mut st = conn.prepare(&format!("SELECT work, hash, title, category, ord FROM {db}.book ORDER BY work"))?;
    for r in st.query_map([], |r| Ok(format!("{}\t{}\t{}\t{:?}\t{}", r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<i64>>(3)?, r.get::<_, i64>(4)?)))? {
        parts.push(r?);
    }
    let mut st = conn.prepare(&format!("SELECT id, parent, title, ord FROM {db}.category ORDER BY id"))?;
    for r in st.query_map([], |r| Ok(format!("c{}\t{:?}\t{}\t{}", r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?)))? {
        parts.push(r?);
    }
    // the order's flags (bold, alphabetical), when the pack has them (`okorder`)
    if let Some(f) = conn.query_row(&format!("SELECT value FROM {db}.pack WHERE key = 'cat_flags'"), [], |r| r.get::<_, String>(0)).optional()? {
        parts.push(format!("f{f}"));
    }
    // links, relations and extras, when the pack has them (older packs keep their fingerprint)
    let mut more = |sql: String| -> Result<()> {
        let mut st = conn.prepare(&sql)?;
        let mut rows: Vec<String> = st.query_map([], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<_>>()?;
        rows.sort();
        parts.extend(rows);
        Ok(())
    };
    if has_table(conn, db, "link_pair")? {
        more(format!(
            "SELECT 'l' || a.work || char(9) || b.work || char(9) || k.name || char(9) || p.hash FROM {db}.link_pair p JOIN {db}.book a ON a.id = p.from_book JOIN {db}.book b ON b.id = p.to_book JOIN {db}.link_kind k ON k.id = p.kind"
        ))?;
    }
    if has_table(conn, db, "relation")? {
        more(format!("SELECT 'r' || a.work || char(9) || r.kind || char(9) || b.work || char(9) || r.ord FROM {db}.relation r JOIN {db}.book a ON a.id = r.book JOIN {db}.book b ON b.id = r.other"))?;
    }
    if has_table(conn, db, "book_extra")? {
        more(format!("SELECT 'x' || a.work || char(9) || e.key || char(9) || e.hash FROM {db}.book_extra e JOIN {db}.book a ON a.id = e.book"))?;
    }
    if has_table(conn, db, "book_file")? {
        more(format!("SELECT 'p' || a.work || char(9) || f.mime || char(9) || f.size || char(9) || f.sha256 FROM {db}.book_file f JOIN {db}.book a ON a.id = f.book"))?;
    }
    if has_table(conn, db, "book_pic")? {
        more(format!("SELECT 'i' || a.work || char(9) || x.name || char(9) || x.sha256 FROM {db}.book_pic x JOIN {db}.book a ON a.id = x.book"))?;
    }
    if has_table(conn, db, "lock_book")? {
        for q in crate::locks::rows_sql(db) {
            more(q)?;
        }
    }
    Ok(fingerprint(&parts))
}

pub(crate) fn has_table(conn: &Connection, db: &str, name: &str) -> Result<bool> {
    Ok(conn.query_row(&format!("SELECT count(*) FROM {db}.sqlite_master WHERE type = 'table' AND name = ?1"), params![name], |r| r.get::<_, i64>(0))? > 0)
}

fn sha256_of(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// The SHA-256 of a file, in hex (for the manifest).
pub fn sha256_file(path: &Path) -> Result<String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn uri(path: &Path) -> String {
    // the same form as `connect` (and otzdb): file:C:/... on Windows, file:/... elsewhere
    format!("file:{}?immutable=1", path.to_string_lossy().replace('%', "%25").replace('\\', "/").replace('?', "%3f").replace('#', "%23"))
}

/// Rewrites one book of a finished pack in place: `f` gets its lines and hash and answers the corrected
/// lines with where each old line went (`fixes::Applied`), or None to leave it. The book's text, sections
/// and hash change, and everything that counts its lines follows: link pairs from and to it, and its
/// extras (references and other editions line by line, other divisions, notes, opening words, divine
/// names; the last two count letters too, so they are dropped on a changed line). False: no such book.
/// Call `refresh_books_hash` after the last one.
pub fn rewrite_book(path: &Path, work: &str, f: impl FnOnce(&[String], &str) -> Result<Option<crate::fixes::Applied>>) -> Result<bool> {
    forget(path);
    let conn = Connection::open(path)?;
    let Some((id, hash)): Option<(i64, String)> = conn.query_row("SELECT id, hash FROM book WHERE work = ?1", params![work], |r| Ok((r.get(0)?, r.get(1)?))).optional()? else {
        return Ok(false);
    };
    let dict: Vec<u8> = conn.query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let lines = decompress_all(&conn, "main", id, &dict)?;
    let Some(a) = f(&lines, &hash)? else { return Ok(true) };
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM chunk WHERE book = ?1", params![id])?;
    tx.execute("DELETE FROM section WHERE book = ?1", params![id])?;
    for (i, (lv, r)) in refs(&a.lines).into_iter().enumerate() {
        tx.execute("INSERT INTO section (book, idx, level, ref) VALUES (?1, ?2, ?3, ?4)", params![id, i as i64, lv, r])?;
    }
    let mut comp = if dict.is_empty() { zstd::bulk::Compressor::new(LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(LEVEL, &dict)? };
    for (n, c) in a.lines.chunks(CHUNK).enumerate() {
        tx.execute("INSERT INTO chunk (book, n, first, data) VALUES (?1, ?2, ?3, ?4)", params![id, n as i64, (n * CHUNK) as i64, comp.compress(c.join("\n").as_bytes())?])?;
    }
    tx.execute("UPDATE book SET lines = ?1, hash = ?2 WHERE id = ?3", params![a.lines.len() as i64, fingerprint(&a.lines), id])?;
    let at = |v: &Value| v.as_i64().and_then(|i| a.map.get(i as usize).copied().flatten()).map(|i| json!(i));
    // a letter of a line that was cut in pieces: the piece, and the letters before it
    let piece = |line: &Value, off: &Value| -> Option<(usize, u64)> {
        let (v, o) = (a.pieces.get(&(line.as_u64()? as usize))?, off.as_u64()?);
        v.iter().take_while(|x| x.0 as u64 <= o).last().map(|x| (x.1, x.0 as u64))
    };
    let zip = |v: &Value| -> Result<(String, Vec<u8>)> {
        let t = v.to_string();
        Ok((fingerprint(std::slice::from_ref(&t)), zstd::bulk::compress(t.as_bytes(), LINK_LEVEL)?))
    };
    // link pairs: [from_line, from_end, to_line, to_end, extra]; this book's side follows its lines
    if has_table(&tx, "main", "link_pair")? {
        let rows: Vec<(i64, i64, i64, Vec<u8>)> = {
            let mut st = tx.prepare("SELECT from_book, to_book, kind, data FROM link_pair WHERE from_book = ?1 OR to_book = ?1")?;
            let v = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;
            v
        };
        for (fb, tb, k, data) in rows {
            let mut out = vec![];
            for mut r in unzip_json(&data)?.as_array().cloned().unwrap_or_default() {
                let mut keep = true;
                for (side, b) in [(0usize, fb), (2, tb)] {
                    if b == id {
                        // [side, letter, letter, label]: the link stands on the piece of its first letter
                        let no = side as u64 / 2;
                        let own = |x: &Value| x[0].as_u64() == Some(no);
                        let cut = r[4]["a"].as_array().and_then(|v| v.iter().find(|x| own(x))).and_then(|x| piece(&r[side], &x[1]));
                        if let Some((n, before)) = cut {
                            let line = r[side].clone();
                            let v: Vec<Value> = r[4]["a"].as_array().into_iter().flatten().filter(|x| !own(x) || piece(&line, &x[1]).is_some_and(|p| p.0 == n)).map(|x| if own(x) { shifted(x, &[1, 2], before) } else { x.clone() }).collect();
                            r[4]["a"] = Value::Array(v);
                            r[side] = json!(n);
                            r[side + 1] = Value::Null;
                            continue;
                        }
                        match at(&r[side]) {
                            Some(n) => r[side] = n,
                            None => keep = false,
                        }
                        r[side + 1] = if r[side + 1].is_null() { Value::Null } else { at(&r[side + 1]).unwrap_or(Value::Null) };
                    }
                }
                if keep {
                    out.push(r);
                }
            }
            let v = Value::Array(out);
            let (h, z) = zip(&v)?;
            tx.execute("UPDATE link_pair SET n = ?1, hash = ?2, data = ?3 WHERE from_book = ?4 AND to_book = ?5 AND kind = ?6", params![v.as_array().unwrap().len() as i64, h, z, fb, tb, k])?;
        }
    }
    if has_table(&tx, "main", "book_extra")? {
        let rows: Vec<(String, Vec<u8>)> = {
            let mut st = tx.prepare("SELECT key, data FROM book_extra WHERE book = ?1")?;
            let v = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
            v
        };
        for (key, data) in rows {
            let v = unzip_json(&data)?;
            let nv = match key.as_str() {
                // one entry per line
                k if k == "refs" || k.starts_with("version:") => {
                    let mut out = vec![json!(""); a.lines.len()];
                    for (i, x) in v.as_array().into_iter().flatten().enumerate() {
                        if let Some(Some(n)) = a.map.get(i) {
                            if out[*n] == json!("") {
                                out[*n] = x.clone();
                            }
                        }
                    }
                    while out.last() == Some(&json!("")) {
                        out.pop();
                    }
                    Value::Array(out)
                }
                "alt_toc" => {
                    let mut v = v;
                    for s in v.as_array_mut().into_iter().flatten() {
                        for e in s["entries"].as_array_mut().into_iter().flatten() {
                            if !e[2].is_null() {
                                e[2] = at(&e[2]).unwrap_or(Value::Null);
                            }
                        }
                    }
                    v
                }
                // links to another pack's books: [[title, kind, [line, line there, …], "in"?], …]
                "links_out" => Value::Array(
                    v.as_array()
                        .into_iter()
                        .flatten()
                        .map(|x| {
                            let l: Vec<i64> = x[2].as_array().into_iter().flatten().filter_map(|n| n.as_i64()).collect();
                            let mut m = vec![];
                            for c in l.chunks(2) {
                                if let (Some(n), Some(&y)) = (at(&json!(c[0])).and_then(|n| n.as_i64()), c.get(1)) {
                                    m.push(n);
                                    m.push(y);
                                }
                            }
                            let mut y = json!([x[0], x[1], m]);
                            if let Some(d) = x.get(3) {
                                y.as_array_mut().unwrap().push(d.clone());
                            }
                            y
                        })
                        .collect(),
                ),
                // [line, …], counting letters in the line too (notes, divine names) or not (opening words)
                "notes" | "dh" | "divine_names" => Value::Array(
                    v.as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|x| {
                            // the letter: [line, number, letter, …] of a note, [line, letter, length] of a name
                            let letter = if key == "notes" { 2 } else { 1 };
                            if let Some((n, before)) = piece(&x[0], &x[letter]).filter(|_| key != "dh") {
                                let mut x = shifted(x, &[letter], before);
                                x[0] = json!(n);
                                return Some(x);
                            }
                            let n = at(&x[0])?;
                            if key != "dh" && a.changed.contains(&(n.as_u64()? as usize)) {
                                return None;
                            }
                            let mut x = x.clone();
                            x[0] = n;
                            Some(x)
                        })
                        .collect(),
                ),
                _ => v,
            };
            let (h, z) = zip(&nv)?;
            tx.execute("UPDATE book_extra SET hash = ?1, data = ?2 WHERE book = ?3 AND key = ?4", params![h, z, id, key])?;
        }
    }
    tx.commit()?;
    Ok(true)
}

/// A row whose items `at` count letters from the line's beginning, counted from `before` letters further on.
fn shifted(x: &Value, at: &[usize], before: u64) -> Value {
    let mut x = x.clone();
    for &i in at {
        if let Some(n) = x[i].as_u64() {
            x[i] = json!(n.saturating_sub(before));
        }
    }
    x
}

/// One extra of a book (by its id) written on an open connection, as `Writer::add_extra` writes it.
pub(crate) fn put_extra(conn: &Connection, book: i64, key: &str, v: &Value) -> Result<()> {
    let text = v.to_string();
    let data = zstd::bulk::compress(text.as_bytes(), LINK_LEVEL)?;
    conn.execute("INSERT OR REPLACE INTO book_extra (book, key, hash, data) VALUES (?1, ?2, ?3, ?4)", params![book, key, fingerprint(&[text]), data])?;
    Ok(())
}

/// Sets (or, with null, removes) one extra of a book, by its work id. False: no such book.
/// Call `refresh_books_hash` after the last one.
pub fn set_extra(path: &Path, work: &str, key: &str, v: &Value) -> Result<bool> {
    forget(path);
    let conn = Connection::open(path)?;
    let Some(id): Option<i64> = conn.query_row("SELECT id FROM book WHERE work = ?1", params![work], |r| r.get(0)).optional()? else {
        return Ok(false);
    };
    if v.is_null() {
        conn.execute("DELETE FROM book_extra WHERE book = ?1 AND key = ?2", params![id, key])?;
        return Ok(true);
    }
    let text = v.to_string();
    let data = zstd::bulk::compress(text.as_bytes(), LINK_LEVEL)?;
    conn.execute("INSERT OR REPLACE INTO book_extra (book, key, hash, data) VALUES (?1, ?2, ?3, ?4)", params![id, key, fingerprint(&[text]), data])?;
    Ok(true)
}

/// Takes a book out of a pack, by its work id, with everything that belongs to it: its place, text,
/// divisions, links and relations from or to it, extras and kept file. False: no such book.
/// Call `refresh_books_hash` after the last one.
pub fn remove_book(path: &Path, work: &str) -> Result<bool> {
    forget(path);
    let conn = Connection::open(path)?;
    let Some(id): Option<i64> = conn.query_row("SELECT id FROM book WHERE work = ?1", params![work], |r| r.get(0)).optional()? else {
        return Ok(false);
    };
    let has = |t: &str| -> Result<bool> { Ok(conn.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1", params![t], |r| r.get::<_, i64>(0))? > 0) };
    let tx = conn.unchecked_transaction()?;
    for (t, w) in [
        ("placement", "book = ?1"),
        ("section", "book = ?1"),
        ("chunk", "book = ?1"),
        ("link_pair", "from_book = ?1 OR to_book = ?1"),
        ("relation", "book = ?1 OR other = ?1"),
        ("book_extra", "book = ?1"),
        ("book_file", "book = ?1"),
        ("book_file_part", "book = ?1"),
        ("book_pic", "book = ?1"),
    ] {
        if has(t)? {
            tx.execute(&format!("DELETE FROM {t} WHERE {w}"), params![id])?;
        }
    }
    drop_lone_pics(&tx)?;
    tx.execute("DELETE FROM link WHERE from_work = ?1 OR to_work = ?1", params![work])?;
    tx.execute("DELETE FROM book WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(true)
}

/// Takes every line link and relation of a book out of the pack, the book itself staying (`fixes.rs`,
/// `unlink`). False: no such book. The caller refreshes `books_hash`.
pub fn unlink_book(path: &Path, work: &str) -> Result<bool> {
    forget(path);
    let conn = Connection::open(path)?;
    let Some(id): Option<i64> = conn.query_row("SELECT id FROM book WHERE work = ?1", params![work], |r| r.get(0)).optional()? else {
        return Ok(false);
    };
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM link_pair WHERE from_book = ?1 OR to_book = ?1", params![id])?;
    tx.execute("DELETE FROM relation WHERE book = ?1 OR other = ?1", params![id])?;
    tx.execute("DELETE FROM book_extra WHERE book = ?1 AND key = 'links_out'", params![id])?;
    tx.execute("DELETE FROM link WHERE from_work = ?1 OR to_work = ?1", params![work])?;
    tx.commit()?;
    Ok(true)
}

/// Puts a book into a pack that is already written (a book of our own beside the source's, made at every
/// build: MAM's introduction in the library אשכולות, `mamintro.rs`): its categories are found by their titles
/// from the top, or made, and its text is compressed with the pack's own dictionary. A book of that work id
/// that is there already is replaced. Answers the book's id; the caller refreshes `books_hash`.
pub fn insert_book(path: &Path, b: &BookIn) -> Result<i64> {
    if b.work.is_empty() {
        bail!("a book without a work id: {}", b.title);
    }
    remove_book(path, &b.work)?;
    forget(path);
    let conn = Connection::open(path)?;
    let tx = conn.unchecked_transaction()?;
    let mut parent: Option<i64> = None;
    for t in &b.category {
        let found: Option<i64> = tx.query_row("SELECT id FROM category WHERE parent IS ?1 AND title = ?2 ORDER BY id LIMIT 1", params![parent, t], |r| r.get(0)).optional()?;
        parent = Some(match found {
            Some(id) => id,
            None => {
                tx.execute("INSERT INTO category (parent, title, ord) VALUES (?1, ?2, ?3)", params![parent, t, i64::from(i32::MAX)])?;
                tx.last_insert_rowid()
            }
        });
    }
    let id: i64 = tx.query_row("SELECT COALESCE(MAX(id), 0) + 1 FROM book", [], |r| r.get(0))?;
    tx.execute(
        "INSERT INTO book (id, work, title, authors, category, ord, lines, source, license, hash, meta) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![id, b.work, b.title, serde_json::to_string(&b.authors)?, parent, b.ord, b.lines.len() as i64, b.source, b.license, fingerprint(&b.lines), b.meta.to_string()],
    )?;
    for (i, (lv, r)) in refs(&b.lines).into_iter().enumerate() {
        tx.execute("INSERT INTO section (book, idx, level, ref) VALUES (?1, ?2, ?3, ?4)", params![id, i as i64, lv, r])?;
    }
    let dict: Vec<u8> = tx.query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let mut comp = if dict.is_empty() { zstd::bulk::Compressor::new(LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(LEVEL, &dict)? };
    for (n, c) in b.lines.chunks(CHUNK).enumerate() {
        tx.execute("INSERT INTO chunk (book, n, first, data) VALUES (?1, ?2, ?3, ?4)", params![id, n as i64, (n * CHUNK) as i64, comp.compress(c.join("\n").as_bytes())?])?;
    }
    tx.commit()?;
    Ok(id)
}

/// A pack of some of another pack's books: `src` copied to `out`, every book whose work id `keep` refuses taken
/// out (with its links, relations, extras and files), categories left empty dropped, and the meta `set` written
/// over (a new id, name, priority …; `""` removes a key). The books keep their work ids, so a pack of higher
/// priority shows its copy in place of the other's, and the links that the other pack keeps by the books'
/// titles still serve it (the lines are the same). Made for the library "אשכולות" (the owner's own pack, Dec
/// 2026), whose Bible is Otzaria's books of the Bible with MAM's text. Answers the number of books kept.
pub fn subset(src: &Path, out: &Path, keep: impl Fn(&str) -> bool, set: &[(String, String)]) -> Result<usize> {
    std::fs::copy(src, out)?;
    forget(out);
    let conn = Connection::open(out)?;
    let works: Vec<(i64, String)> = {
        let mut st = conn.prepare("SELECT id, work FROM book")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };
    let has = |t: &str| -> Result<bool> { Ok(conn.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1", params![t], |r| r.get::<_, i64>(0))? > 0) };
    let tx = conn.unchecked_transaction()?;
    tx.execute_batch("CREATE TEMP TABLE kept (id INTEGER PRIMARY KEY, work TEXT NOT NULL)")?;
    let mut n = 0;
    for (id, w) in &works {
        if keep(w) {
            tx.execute("INSERT INTO kept (id, work) VALUES (?1, ?2)", params![id, w])?;
            n += 1;
        }
    }
    for (t, w) in [
        ("placement", "book NOT IN (SELECT id FROM kept)"),
        ("section", "book NOT IN (SELECT id FROM kept)"),
        ("chunk", "book NOT IN (SELECT id FROM kept)"),
        ("link_pair", "from_book NOT IN (SELECT id FROM kept) OR to_book NOT IN (SELECT id FROM kept)"),
        ("relation", "book NOT IN (SELECT id FROM kept) OR other NOT IN (SELECT id FROM kept)"),
        ("book_extra", "book NOT IN (SELECT id FROM kept)"),
        ("book_file", "book NOT IN (SELECT id FROM kept)"),
        ("book_file_part", "book NOT IN (SELECT id FROM kept)"),
        ("book_pic", "book NOT IN (SELECT id FROM kept)"),
        ("link", "from_work NOT IN (SELECT work FROM kept) OR to_work NOT IN (SELECT work FROM kept)"),
        ("keep", "work NOT IN (SELECT work FROM kept)"),
        ("book", "id NOT IN (SELECT id FROM kept)"),
    ] {
        if has(t)? {
            tx.execute(&format!("DELETE FROM {t} WHERE {w}"), [])?;
        }
    }
    drop_lone_pics(&tx)?;
    // the categories that hold a kept book (in either way a book is placed), and their ancestors
    let mut need: HashSet<i64> = HashSet::new();
    {
        let parent: HashMap<i64, Option<i64>> = {
            let mut st = tx.prepare("SELECT id, parent FROM category")?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<HashMap<_, _>>>()?;
            rows
        };
        let mut st = tx.prepare("SELECT category FROM book WHERE category IS NOT NULL UNION SELECT category FROM placement")?;
        let cats = st.query_map([], |r| r.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        for c in cats {
            let mut x = Some(c);
            while let Some(i) = x {
                if !need.insert(i) {
                    break;
                }
                x = parent.get(&i).copied().flatten();
            }
        }
    }
    tx.execute_batch("CREATE TEMP TABLE needcat (id INTEGER PRIMARY KEY)")?;
    for c in &need {
        tx.execute("INSERT INTO needcat (id) VALUES (?1)", params![c])?;
    }
    tx.execute("DELETE FROM category WHERE id NOT IN (SELECT id FROM needcat)", [])?;
    for (k, v) in set {
        if v.is_empty() {
            tx.execute("DELETE FROM pack WHERE key = ?1", params![k])?;
        } else {
            tx.execute("INSERT OR REPLACE INTO pack (key, value) VALUES (?1, ?2)", params![k, v])?;
        }
    }
    tx.commit()?;
    let h = books_hash_of(&conn, "main")?;
    conn.execute("INSERT OR REPLACE INTO pack (key, value) VALUES ('books_hash', ?1)", params![h])?;
    conn.execute_batch("VACUUM")?;
    Ok(n)
}

/// A heading line one level up: `<h3 …>x</h3>` → `<h2 …>x</h2>`.
fn heading_up(l: &str, lv: i64) -> String {
    let t = l.trim_start();
    let close = format!("</h{lv}>");
    let body = &t[3..];
    match body.strip_suffix(&close) {
        Some(b) => format!("<h{}{b}</h{}>", lv - 1, lv - 1),
        None => format!("<h{}{body}", lv - 1),
    }
}

/// Splits a book that holds several works one after another (a source's "מרדכי על תלמוד בבלי", one
/// book of all the tractates) into one book per heading of `level` (2: each `<h2>`), by its work id.
/// Each part becomes a book of its own in the same place: its work id is the book's folder + "/" + the
/// heading (or `titles[heading]`), its title the heading (or `titles[heading]`), its text `<h1>title</h1>`,
/// the book's author line (the line after its `<h1>`, when that is not a heading) and the part's lines
/// with their headings one level up. Everything that counts the book's lines (links, references, notes,
/// opening words, other editions, another division of it, links out) goes with the part that holds the line, and
/// what is known of the book (its meta) with every part; the book itself is then taken out. Lines before the first heading (the title page) belong to no part. Answers the new
/// books as (work, title); None: no such book; an empty list: the book has no such headings.
/// Call `refresh_books_hash` after the last one.
pub fn split_book(path: &Path, work: &str, level: i64, titles: &HashMap<String, String>) -> Result<Option<Vec<(String, String)>>> {
    forget(path);
    let conn = Connection::open(path)?;
    type B = (i64, String, Option<i64>, i64, Option<String>, Option<String>, String);
    let Some((id, authors, category, ord, source, license, meta)): Option<B> =
        conn.query_row("SELECT id, authors, category, ord, source, license, meta FROM book WHERE work = ?1", params![work], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?))).optional()?
    else {
        return Ok(None);
    };
    let dict: Vec<u8> = conn.query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let lines = decompress_all(&conn, "main", id, &dict)?;
    let starts: Vec<usize> = (0..lines.len()).filter(|&i| heading_level(&lines[i]) == level).collect();
    if starts.is_empty() {
        return Ok(Some(vec![]));
    }
    // the author line under the title, carried into every part
    let author = lines.iter().position(|l| heading_level(l) == 1).and_then(|h| lines.get(h + 1)).filter(|l| heading_level(l) == 0 && !l.trim().is_empty() && starts.first().is_some_and(|&s| s > 1)).cloned();
    let folder = work.rsplit_once('/').map(|x| x.0).unwrap_or(work);
    let next_id: i64 = conn.query_row("SELECT COALESCE(MAX(id), 0) + 1 FROM book", [], |r| r.get(0))?;
    // part p: (new id, work, title, lines); where[i] = (part, line there) of the book's line i
    let mut parts: Vec<(i64, String, String, Vec<String>)> = vec![];
    let mut place: Vec<Option<(usize, usize)>> = vec![None; lines.len()];
    let mut taken: HashSet<String> = HashSet::new();
    let heads: Vec<String> = starts.iter().map(|&s| plain(&lines[s]).trim().to_string()).collect();
    for (p, &s) in starts.iter().enumerate() {
        let e = starts.get(p + 1).copied().unwrap_or(lines.len());
        let head = plain(&lines[s]);
        let title = titles.get(&head).cloned().unwrap_or_else(|| head.clone());
        let mut w = format!("{folder}/{title}");
        let mut n = 2;
        while taken.contains(&w) || (w != work && conn.query_row("SELECT count(*) FROM book WHERE work = ?1", params![w], |r| r.get::<_, i64>(0))? > 0) {
            w = format!("{folder}/{title} ({n})");
            n += 1;
        }
        taken.insert(w.clone());
        let mut out = vec![format!("<h1>{title}</h1>")];
        place[s] = Some((p, 0));
        if let Some(a) = &author {
            out.push(a.clone());
        }
        for (i, l) in lines.iter().enumerate().take(e).skip(s + 1) {
            let lv = heading_level(l);
            let l = if lv > level { heading_up(l, lv) } else { l.clone() };
            place[i] = Some((p, out.len()));
            out.push(l);
        }
        parts.push((next_id + p as i64, w, title, out));
    }
    let tx = conn.unchecked_transaction()?;
    let mut comp = if dict.is_empty() { zstd::bulk::Compressor::new(LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(LEVEL, &dict)? };
    let cats: Vec<(i64, i64)> = {
        let mut st = tx.prepare("SELECT category, ord FROM placement WHERE book = ?1")?;
        let v = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    for (k, (nid, w, title, out)) in parts.iter().enumerate() {
        tx.execute(
            "INSERT INTO book (id, work, title, authors, category, ord, lines, source, license, hash, meta) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![nid, w, title, authors, category, ord + k as i64, out.len() as i64, source, license, fingerprint(out), meta],
        )?;
        for (c, o) in &cats {
            tx.execute("INSERT INTO placement (book, category, ord) VALUES (?1, ?2, ?3)", params![nid, c, o + k as i64])?;
        }
        for (i, (lv, r)) in refs(out).into_iter().enumerate() {
            tx.execute("INSERT INTO section (book, idx, level, ref) VALUES (?1, ?2, ?3, ?4)", params![nid, i as i64, lv, r])?;
        }
        for (n, c) in out.chunks(CHUNK).enumerate() {
            tx.execute("INSERT INTO chunk (book, n, first, data) VALUES (?1, ?2, ?3, ?4)", params![nid, n as i64, (n * CHUNK) as i64, comp.compress(c.join("\n").as_bytes())?])?;
        }
    }
    let at = |v: &Value| v.as_i64().and_then(|i| place.get(i as usize).copied().flatten());
    let zip = |v: &Value| -> Result<(String, Vec<u8>)> {
        let t = v.to_string();
        Ok((fingerprint(std::slice::from_ref(&t)), zstd::bulk::compress(t.as_bytes(), LINK_LEVEL)?))
    };
    // link pairs: each row goes to the part that holds its line (both sides, for a link inside the book)
    if has_table(&tx, "main", "link_pair")? {
        let rows: Vec<(i64, i64, i64, Vec<u8>)> = {
            let mut st = tx.prepare("SELECT from_book, to_book, kind, data FROM link_pair WHERE from_book = ?1 OR to_book = ?1")?;
            let v = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;
            v
        };
        let mut new: std::collections::BTreeMap<(i64, i64, i64), Vec<Value>> = Default::default();
        for (fb, tb, k, data) in rows {
            for mut r in unzip_json(&data)?.as_array().cloned().unwrap_or_default() {
                let mut ends = [fb, tb];
                let mut keep = true;
                for (j, side) in [0usize, 2].into_iter().enumerate() {
                    if ends[j] != id {
                        continue;
                    }
                    match at(&r[side]) {
                        Some((p, n)) => {
                            ends[j] = parts[p].0;
                            r[side] = json!(n);
                            r[side + 1] = match at(&r[side + 1]) {
                                Some((q, m)) if q == p => json!(m),
                                _ => Value::Null,
                            };
                        }
                        None => keep = false,
                    }
                }
                if keep {
                    new.entry((ends[0], ends[1], k)).or_default().push(r);
                }
            }
        }
        tx.execute("DELETE FROM link_pair WHERE from_book = ?1 OR to_book = ?1", params![id])?;
        for ((fb, tb, k), v) in new {
            let n = v.len() as i64;
            let (h, z) = zip(&Value::Array(v))?;
            tx.execute("INSERT OR REPLACE INTO link_pair (from_book, to_book, kind, n, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![fb, tb, k, n, h, z])?;
        }
    }
    // the relations (commentary of …) hold for every part
    if has_table(&tx, "main", "relation")? {
        for nid in parts.iter().map(|p| p.0) {
            tx.execute("INSERT OR IGNORE INTO relation (book, kind, other, ord) SELECT ?2, kind, other, ord FROM relation WHERE book = ?1", params![id, nid])?;
            tx.execute("INSERT OR IGNORE INTO relation (book, kind, other, ord) SELECT book, kind, ?2, ord FROM relation WHERE other = ?1", params![id, nid])?;
        }
    }
    // … except that of two books divided alike (the Tur and its commentaries) a part is of the parts it is written on, by the links of a commentary
    if has_table(&tx, "main", "relation")? && has_table(&tx, "main", "link_pair")? {
        let ids: Vec<i64> = parts.iter().map(|p| p.0).collect();
        let linked = |a: i64, b: i64| -> Result<bool> {
            Ok(tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.n > 0 AND k.name IN ('commentary', 'targum') AND ((from_book = ?1 AND to_book = ?2) OR (from_book = ?2 AND to_book = ?1)))",
                params![a, b],
                |r| r.get(0),
            )?)
        };
        let rows: Vec<(i64, i64, String)> = {
            let mut st = tx.prepare("SELECT DISTINCT r.book, r.other, b.work FROM relation r JOIN book b ON b.id = r.other")?;
            let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<Vec<(i64, i64, String)>>>()?;
            v.into_iter().filter(|(b, o, _)| ids.contains(b) || ids.contains(o)).map(|(b, o, w)| (b, o, w.rsplit_once('/').map_or(w.clone(), |x| x.0.to_string()))).collect()
        };
        let mut with: HashSet<(i64, &str)> = HashSet::new();
        let mut lone = vec![];
        for (b, o, folder) in &rows {
            if linked(*b, *o)? {
                with.insert((*b, folder));
            } else {
                lone.push((*b, *o, folder.as_str()));
            }
        }
        // (one with no link to any of them stays a commentary of them all)
        for (b, o, _) in lone.into_iter().filter(|x| with.contains(&(x.0, x.2))) {
            tx.execute("DELETE FROM relation WHERE book = ?1 AND other = ?2", params![b, o])?;
        }
    }
    // the book's extras, line by line into the parts
    if has_table(&tx, "main", "book_extra")? {
        let rows: Vec<(String, Vec<u8>)> = {
            let mut st = tx.prepare("SELECT key, data FROM book_extra WHERE book = ?1")?;
            let v = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
            v
        };
        for (key, data) in rows {
            let v = unzip_json(&data)?;
            let mut per: Vec<Option<Value>> = vec![None; parts.len()];
            match key.as_str() {
                k if k == "refs" || k.starts_with("version:") => {
                    let mut outs: Vec<Vec<Value>> = parts.iter().map(|p| vec![json!(""); p.3.len()]).collect();
                    for (i, x) in v.as_array().into_iter().flatten().enumerate() {
                        if let Some(Some((p, n))) = place.get(i) {
                            outs[*p][*n] = x.clone();
                        }
                    }
                    for (p, mut o) in outs.into_iter().enumerate() {
                        while o.last() == Some(&json!("")) {
                            o.pop();
                        }
                        if !o.is_empty() {
                            per[p] = Some(Value::Array(o));
                        }
                    }
                }
                "links_out" => {
                    let mut outs: Vec<Vec<Value>> = vec![vec![]; parts.len()];
                    for x in v.as_array().into_iter().flatten() {
                        let l: Vec<i64> = x[2].as_array().into_iter().flatten().filter_map(|n| n.as_i64()).collect();
                        let mut m: Vec<Vec<i64>> = vec![vec![]; parts.len()];
                        for c in l.chunks(2) {
                            if let (Some((p, n)), Some(&y)) = (at(&json!(c[0])), c.get(1)) {
                                m[p].push(n as i64);
                                m[p].push(y);
                            }
                        }
                        for (p, mm) in m.into_iter().enumerate() {
                            if !mm.is_empty() {
                                let mut y = json!([x[0], x[1], mm]);
                                if let Some(d) = x.get(3) {
                                    y.as_array_mut().unwrap().push(d.clone());
                                }
                                outs[p].push(y);
                            }
                        }
                    }
                    for (p, o) in outs.into_iter().enumerate() {
                        if !o.is_empty() {
                            per[p] = Some(Value::Array(o));
                        }
                    }
                }
                "notes" | "dh" | "divine_names" => {
                    let mut outs: Vec<Vec<Value>> = vec![vec![]; parts.len()];
                    for x in v.as_array().into_iter().flatten() {
                        if let Some((p, n)) = at(&x[0]) {
                            let mut x = x.clone();
                            x[0] = json!(n);
                            outs[p].push(x);
                        }
                    }
                    for (p, o) in outs.into_iter().enumerate() {
                        if !o.is_empty() {
                            per[p] = Some(Value::Array(o));
                        }
                    }
                }
                // another division of the book (the Tur's subjects): each part has the entries that lead into it, the
                // names that led nowhere (the parts' own) left out, and its levels count from its own first
                "alt_toc" => {
                    for (p, slot) in per.iter_mut().enumerate() {
                        let mut all = vec![];
                        for s in v.as_array().into_iter().flatten() {
                            let mine: Vec<(i64, &Value, usize)> = s["entries"].as_array().into_iter().flatten().filter_map(|e| at(&e[2]).filter(|x| x.0 == p).map(|x| (e[0].as_i64().unwrap_or(0), &e[1], x.1))).collect();
                            let top = mine.iter().map(|e| e.0).min().unwrap_or(0);
                            if !mine.is_empty() {
                                let mut s = s.clone();
                                s["entries"] = mine.into_iter().map(|(l, t, n)| json!([l - top, t, n])).collect();
                                all.push(s);
                            }
                        }
                        *slot = (!all.is_empty()).then_some(Value::Array(all));
                    }
                }
                // the editions the text was made from: one named for another part ("יורה דעה, וילנה") is not this one's
                "versions" => {
                    for (p, slot) in per.iter_mut().enumerate() {
                        let names = |x: &Value, q: usize| x["title"].as_str().is_some_and(|t| t.contains(&heads[q]));
                        let mine: Vec<Value> = v.as_array().into_iter().flatten().filter(|x| names(x, p) || !(0..heads.len()).any(|q| names(x, q))).cloned().collect();
                        *slot = (!mine.is_empty()).then_some(Value::Array(mine));
                    }
                }
                // a mark of the whole book: no part takes it
                "replaces" | "replaces_all" => {}
                // what counts no lines (a list of names, a source's own data): every part keeps it
                _ => per = vec![Some(v.clone()); parts.len()],
            }
            for (p, x) in per.into_iter().enumerate() {
                if let Some(x) = x {
                    let (h, z) = zip(&x)?;
                    tx.execute("INSERT OR REPLACE INTO book_extra (book, key, hash, data) VALUES (?1, ?2, ?3, ?4)", params![parts[p].0, key, h, z])?;
                }
            }
        }
    }
    // the book's pictures go with the lines that name them
    if has_table(&tx, "main", "book_pic")? {
        for (nid, _, _, out) in &parts {
            for name in crate::bookrich::named(out) {
                tx.execute("INSERT OR IGNORE INTO book_pic (book, name, sha256) SELECT ?2, name, sha256 FROM book_pic WHERE book = ?1 AND name = ?3", params![id, nid, name])?;
            }
        }
    }
    // Otzaria's own link rows name the book by its work id and count its lines from 1
    if has_table(&tx, "main", "link")? {
        for side in ["from", "to"] {
            let rows: Vec<(i64, Option<i64>, Option<i64>)> = {
                let mut st = tx.prepare(&format!("SELECT id, {side}_start, {side}_end FROM link WHERE {side}_work = ?1"))?;
                let v = st.query_map(params![work], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
                v
            };
            for (lid, s, e) in rows {
                match s.and_then(|s| place.get((s - 1).max(0) as usize).copied().flatten()) {
                    Some((p, n)) => {
                        let e = e.and_then(|e| place.get((e - 1).max(0) as usize).copied().flatten()).filter(|x| x.0 == p).map(|x| x.1 as i64 + 1);
                        tx.execute(&format!("UPDATE link SET {side}_work = ?1, {side}_start = ?2, {side}_end = ?3 WHERE id = ?4"), params![parts[p].1, n as i64 + 1, e, lid])?;
                    }
                    None => {
                        tx.execute("DELETE FROM link WHERE id = ?1", params![lid])?;
                    }
                }
            }
        }
    }
    for (t, w) in [
        ("placement", "book = ?1"),
        ("section", "book = ?1"),
        ("chunk", "book = ?1"),
        ("relation", "book = ?1 OR other = ?1"),
        ("book_extra", "book = ?1"),
        ("book_file", "book = ?1"),
        ("book_file_part", "book = ?1"),
        ("book_pic", "book = ?1"),
    ] {
        if has_table(&tx, "main", t)? {
            tx.execute(&format!("DELETE FROM {t} WHERE {w}"), params![id])?;
        }
    }
    drop_lone_pics(&tx)?;
    tx.execute("DELETE FROM book WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(Some(parts.into_iter().map(|p| (p.1, p.2)).collect()))
}

/// A book of a pack by its work id: (id, hash).
pub fn book_by_work(path: &str, work: &str) -> Result<Option<(i64, String)>> {
    with_pack(path, |p| Ok(p.conn.query_row("SELECT id, hash FROM book WHERE work = ?1", params![work], |r| Ok((r.get(0)?, r.get(1)?))).optional()?))
}

/// The books of a pack whose work id matches an SQL LIKE pattern: (id, work, title, hash).
/// A pack's own id (its meta `id`), when it has one.
pub fn pack_id(path: &str) -> Option<String> {
    with_pack(path, |p| Ok(p.conn.query_row("SELECT value FROM pack WHERE key = 'id'", [], |r| r.get::<_, String>(0)).ok())).ok().flatten()
}

pub fn books_like(path: &str, like: &str) -> Result<Vec<(i64, String, String, String)>> {
    with_pack(path, |p| {
        let mut st = p.conn.prepare("SELECT id, work, title, hash FROM book WHERE work LIKE ?1")?;
        let rows = st.query_map(params![like], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

/// Writes the pack's books_hash again after its books were rewritten in place.
pub fn refresh_books_hash(path: &Path) -> Result<()> {
    forget(path);
    let conn = Connection::open(path)?;
    let h = books_hash_of(&conn, "main")?;
    conn.execute("INSERT OR REPLACE INTO pack (key, value) VALUES ('books_hash', ?1)", params![h])?;
    Ok(())
}

fn plain_conn(path: &Path) -> Result<Connection> {
    Ok(Connection::open_with_flags(uri(path), OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX)?)
}

fn meta_map(conn: &Connection, db: &str) -> Result<HashMap<String, String>> {
    let mut st = conn.prepare(&format!("SELECT key, value FROM {db}.pack"))?;
    let m = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<rusqlite::Result<HashMap<_, _>>>()?;
    Ok(m)
}

fn meta_from(m: &HashMap<String, String>) -> PackMeta {
    let g = |k: &str| m.get(k).cloned().unwrap_or_default();
    PackMeta { id: g("id"), name: g("name"), priority: g("priority").parse().unwrap_or(0), kind: g("kind"), version: g("version"), update_url: g("update_url") }
}

fn decompress_all(conn: &Connection, db: &str, id: i64, dict: &[u8]) -> Result<Vec<String>> {
    let mut d = if dict.is_empty() { zstd::bulk::Decompressor::new()? } else { zstd::bulk::Decompressor::with_dictionary(dict)? };
    let mut st = conn.prepare_cached(&format!("SELECT data FROM {db}.chunk WHERE book = ?1 ORDER BY n"))?;
    let mut out = vec![];
    for blob in st.query_map(params![id], |r| r.get::<_, Vec<u8>>(0))? {
        let blob = blob?;
        let size = zstd::zstd_safe::get_frame_content_size(&blob).ok().flatten().unwrap_or((blob.len() * 16) as u64).min(256 * 1024 * 1024) as usize;
        out.extend(String::from_utf8_lossy(&d.decompress(&blob, size.max(16))?).split('\n').map(str::to_string));
    }
    Ok(out)
}

/// Whether the first part of every book reads with the pack's dictionary: an update must never leave a
/// pack whose books cannot be opened (its fingerprint counts the books' hashes, not what is written).
fn first_chunks_read(conn: &Connection, dict: &[u8]) -> Result<bool> {
    let mut d = if dict.is_empty() { zstd::bulk::Decompressor::new()? } else { zstd::bulk::Decompressor::with_dictionary(dict)? };
    let mut st = conn.prepare("SELECT data FROM main.chunk WHERE n = 0")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let blob = r.get_ref(0)?.as_blob()?;
        let size = zstd::zstd_safe::get_frame_content_size(blob).ok().flatten().unwrap_or((blob.len() * 16) as u64).min(256 * 1024 * 1024) as usize;
        if d.decompress(blob, size.max(16)).is_err() {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Writes the update from `old` to `new`: the new catalog, the books whose text changed or that are new,
/// and for every unchanged book only its work id (`keep`). The update is compressed with the NEW pack's
/// dictionary and carries it, so the installed pack it makes has the very dictionary of the version
/// published (each build trains its own: an update compressed with the old one left the next update,
/// made against the published pack, unreadable — "Dictionary mismatch"). Returns (books in the update, books kept).
pub fn diff(old: &Path, new: &Path, out: &Path) -> Result<(usize, usize)> {
    let conn = plain_conn(new)?;
    conn.execute("ATTACH DATABASE ?1 AS o", params![uri(old)])?;
    let om = meta_map(&conn, "o")?;
    let nm = meta_map(&conn, "main")?;
    if om.get("id") != nm.get("id") {
        bail!("the two packs are not versions of the same pack ({:?} / {:?})", om.get("id"), nm.get("id"));
    }
    let ndict: Vec<u8> = conn.query_row("SELECT data FROM main.dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let mut w = Writer::with_dict(out, meta_from(&nm), ndict.clone())?;
    // the whole tree, with the new pack's ids
    {
        let mut st = conn.prepare("SELECT id, parent, title, ord, description FROM main.category ORDER BY id")?;
        let rows: Vec<(i64, Option<i64>, String, i64, Option<String>)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?.collect::<rusqlite::Result<_>>()?;
        for r in rows {
            w.conn.execute("INSERT INTO category (id, parent, title, ord, description) VALUES (?1, ?2, ?3, ?4, ?5)", params![r.0, r.1, r.2, r.3, r.4])?;
        }
    }
    let old_hash: HashMap<String, String> = {
        let mut st = conn.prepare("SELECT work, hash FROM o.book")?;
        let m = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        m
    };
    type Row = (i64, String, String, String, Option<i64>, i64, i64, Option<String>, Option<String>, String, String);
    let books: Vec<Row> = {
        let mut st = conn.prepare("SELECT id, work, title, authors, category, ord, lines, source, license, hash, meta FROM main.book ORDER BY id")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    let (mut changed, mut kept) = (0, 0);
    let mut comp = if ndict.is_empty() { zstd::bulk::Compressor::new(LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(LEVEL, &ndict)? };
    for b in books {
        // the text is the same; the catalog row (title, place, order) still comes from the update
        let same_text = old_hash.get(&b.1) == Some(&b.9);
        w.conn
            .execute("INSERT INTO book (id, work, title, authors, category, ord, lines, source, license, hash, meta) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)", params![b.0, b.1, b.2, b.3, b.4, b.5, b.6, b.7, b.8, b.9, b.10])?;
        if same_text {
            w.conn.execute("INSERT INTO keep (work, id) VALUES (?1, ?2)", params![b.1, b.0])?;
            kept += 1;
            continue;
        }
        let lines = decompress_all(&conn, "main", b.0, &ndict)?;
        for (i, (lv, r)) in refs(&lines).into_iter().enumerate() {
            w.conn.execute("INSERT INTO section (book, idx, level, ref) VALUES (?1, ?2, ?3, ?4)", params![b.0, i as i64, lv, r])?;
        }
        for (n, c) in lines.chunks(CHUNK).enumerate() {
            let data = comp.compress(c.join("\n").as_bytes())?;
            w.conn.execute("INSERT INTO chunk (book, n, first, data) VALUES (?1, ?2, ?3, ?4)", params![b.0, n as i64, (n * CHUNK) as i64, data])?;
        }
        changed += 1;
    }
    diff_links(&conn, &w.conn)?;
    let locked = diff_locks(&conn, &w.conn)?;
    let target = books_hash_of(&conn, "main")?;
    w.next_book = i64::MAX; // nothing more is added
                            // the new version's own keys beyond the standard ones (e.g. a private pack's update_token) go with the update
    const OWN: [&str; 10] = ["format", "id", "name", "priority", "kind", "version", "update_url", "created", "books_hash", "needs"];
    let mut extra: Vec<(&str, String)> = nm.iter().filter(|(k, _)| !OWN.contains(&k.as_str())).map(|(k, v)| (k.as_str(), v.clone())).collect();
    extra.sort();
    // a program that does not know what this update holds says so, instead of failing at its fingerprint
    let mut needs = vec![];
    if w.conn.query_row("SELECT EXISTS (SELECT 1 FROM book_pic)", [], |r| r.get(0))? {
        needs.push("pictures");
    }
    if locked {
        needs.push(crate::locks::NEED);
    }
    if !needs.is_empty() {
        extra.push(("needs", needs.join(" ")));
    }
    extra.extend([("delta_from", om.get("version").cloned().unwrap_or_default()), ("delta_from_hash", om.get("books_hash").cloned().unwrap_or_default()), ("target_hash", target)]);
    w.finish_with(&extra)?;
    Ok((changed, kept))
}

/// What an update made by `diff` carries besides the books' texts: (new pictures, books with a file of their
/// own, whether it changes the pack at all). A picture replaced in a book whose words are the same leaves
/// `diff`'s count of books at 0.
pub fn delta_carries(delta: &Path) -> Result<(i64, i64, bool)> {
    let conn = plain_conn(delta)?;
    let m = meta_map(&conn, "main")?;
    let count = |t: &str, sql: &str| -> Result<i64> { Ok(if has_table(&conn, "main", t)? { conn.query_row(sql, [], |r| r.get(0))? } else { 0 }) };
    Ok((count("pic", "SELECT count(*) FROM pic")?, count("book_file_part", "SELECT count(DISTINCT book) FROM book_file_part")?, m.get("delta_from_hash") != m.get("target_hash")))
}

/// What an update may ask of the program that applies it (its key `needs`, names with a space between them).
const KNOWN_NEEDS: [&str; 2] = ["pictures", crate::locks::NEED];

/// The links, relations and extras of the new version (`conn` = new pack, with the old one as `o`)
/// into the update (`w`): link pairs and extras that did not change carry no data, and are taken from
/// the installed pack when the update is applied.
fn diff_links(conn: &Connection, w: &Connection) -> Result<()> {
    diff_files(conn, w)?;
    diff_pics(conn, w)?;
    if !has_table(conn, "main", "link_pair")? {
        return Ok(());
    }
    let old_links = has_table(conn, "o", "link_pair")?;
    let mut st = conn.prepare("SELECT id, name FROM main.link_kind")?;
    for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let r = r?;
        w.execute("INSERT INTO link_kind (id, name) VALUES (?1, ?2)", params![r.0, r.1])?;
    }
    let old_pairs: HashMap<(String, String, String), String> = if old_links {
        let mut st = conn.prepare("SELECT a.work, b.work, k.name, p.hash FROM o.link_pair p JOIN o.book a ON a.id = p.from_book JOIN o.book b ON b.id = p.to_book JOIN o.link_kind k ON k.id = p.kind")?;
        let m = st.query_map([], |r| Ok(((r.get(0)?, r.get(1)?, r.get(2)?), r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;
        m
    } else {
        HashMap::new()
    };
    let mut st = conn.prepare(
        "SELECT p.from_book, p.to_book, p.kind, p.n, p.hash, p.data, a.work, b.work, k.name FROM main.link_pair p JOIN main.book a ON a.id = p.from_book JOIN main.book b ON b.id = p.to_book JOIN main.link_kind k ON k.id = p.kind",
    )?;
    let mut ins = w.prepare("INSERT INTO link_pair (from_book, to_book, kind, n, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let key: (String, String, String) = (r.get(6)?, r.get(7)?, r.get(8)?);
        let hash: String = r.get(4)?;
        let data: Option<Vec<u8>> = if old_pairs.get(&key) == Some(&hash) { None } else { r.get(5)? };
        ins.execute(params![r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, hash, data])?;
    }
    if has_table(conn, "main", "relation")? {
        let mut st = conn.prepare("SELECT book, kind, other, ord FROM main.relation")?;
        let mut ins = w.prepare("INSERT INTO relation (book, kind, other, ord) VALUES (?1, ?2, ?3, ?4)")?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            ins.execute(params![r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?])?;
        }
    }
    if has_table(conn, "main", "book_extra")? {
        let old_x: HashMap<(String, String), String> = if has_table(conn, "o", "book_extra")? {
            let mut st = conn.prepare("SELECT a.work, e.key, e.hash FROM o.book_extra e JOIN o.book a ON a.id = e.book")?;
            let m = st.query_map([], |r| Ok(((r.get(0)?, r.get(1)?), r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
            m
        } else {
            HashMap::new()
        };
        let mut st = conn.prepare("SELECT e.book, e.key, e.hash, e.data, a.work FROM main.book_extra e JOIN main.book a ON a.id = e.book")?;
        let mut ins = w.prepare("INSERT INTO book_extra (book, key, hash, data) VALUES (?1, ?2, ?3, ?4)")?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            let key: (String, String) = (r.get(4)?, r.get(1)?);
            let hash: String = r.get(2)?;
            let data: Option<Vec<u8>> = if old_x.get(&key) == Some(&hash) { None } else { r.get(3)? };
            ins.execute(params![r.get::<_, i64>(0)?, key.1, hash, data])?;
        }
    }
    Ok(())
}

/// The locked books of the new version into the update: what the installed pack already holds carries no data.
/// Whether there are any.
fn diff_locks(conn: &Connection, w: &Connection) -> Result<bool> {
    if !has_table(conn, "main", "lock_book")? {
        return Ok(false);
    }
    w.execute_batch(LOCK_SCHEMA)?;
    let mut ins = w.prepare("INSERT INTO lock_book (book, hash, lines, otz, chk, wraps) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
    let mut st = conn.prepare("SELECT book, hash, lines, otz, chk, wraps FROM main.lock_book ORDER BY book")?;
    let mut rows = st.query([])?;
    let mut any = false;
    while let Some(r) = rows.next()? {
        any = true;
        ins.execute(params![r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get_ref(5)?.as_blob()?])?;
    }
    let old: HashSet<(String, String, i64, String)> = if has_table(conn, "o", "lock_part")? {
        let mut st = conn.prepare("SELECT a.work, p.key, p.n, p.hash FROM o.lock_part p JOIN o.book a ON a.id = p.book")?;
        let m = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;
        m
    } else {
        HashSet::new()
    };
    let mut ins = w.prepare("INSERT INTO lock_part (book, key, n, first, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
    let mut st = conn.prepare("SELECT p.book, p.key, p.n, p.first, p.hash, p.data, a.work FROM main.lock_part p JOIN main.book a ON a.id = p.book ORDER BY p.book, p.key, p.n")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let k: (String, String, i64, String) = (r.get(6)?, r.get(1)?, r.get(2)?, r.get(4)?);
        let data: Option<Vec<u8>> = if old.contains(&k) { None } else { r.get(5)? };
        ins.execute(params![r.get::<_, i64>(0)?, k.1, k.2, r.get::<_, i64>(3)?, k.3, data])?;
    }
    Ok(any)
}

/// The books' own files of the new version into the update: a file that the installed pack already
/// holds (the same work, the same SHA-256) carries no parts, and is taken from it when the update is applied.
fn diff_files(conn: &Connection, w: &Connection) -> Result<()> {
    if !has_table(conn, "main", "book_file")? {
        return Ok(());
    }
    let old: std::collections::HashSet<(String, String)> = if has_table(conn, "o", "book_file")? {
        let mut st = conn.prepare("SELECT a.work, f.sha256 FROM o.book_file f JOIN o.book a ON a.id = f.book")?;
        let m = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        m
    } else {
        Default::default()
    };
    let rows: Vec<(i64, String, i64, String, i64, String)> = {
        let mut st = conn.prepare("SELECT f.book, f.mime, f.size, f.sha256, f.part, a.work FROM main.book_file f JOIN main.book a ON a.id = f.book")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    for (book, mime, size, sha, part, work) in rows {
        w.execute("INSERT INTO book_file (book, mime, size, sha256, part) VALUES (?1, ?2, ?3, ?4, ?5)", params![book, mime, size, sha, part])?;
        if !old.contains(&(work, sha)) {
            let mut st = conn.prepare_cached("SELECT n, data FROM main.book_file_part WHERE book = ?1 ORDER BY n")?;
            let mut rows = st.query(params![book])?;
            while let Some(r) = rows.next()? {
                w.execute("INSERT INTO book_file_part (book, n, data) VALUES (?1, ?2, ?3)", params![book, r.get::<_, i64>(0)?, r.get_ref(1)?.as_blob()?])?;
            }
        }
    }
    Ok(())
}

/// The books' pictures of the new version into the update: which picture each book has, and the pictures
/// themselves only when the installed pack does not hold them already.
fn diff_pics(conn: &Connection, w: &Connection) -> Result<()> {
    if !has_table(conn, "main", "book_pic")? {
        return Ok(());
    }
    let mut ins = w.prepare("INSERT INTO book_pic (book, name, sha256) VALUES (?1, ?2, ?3)")?;
    let mut st = conn.prepare("SELECT book, name, sha256 FROM main.book_pic")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        ins.execute(params![r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?])?;
    }
    let not_there = if has_table(conn, "o", "pic")? { " WHERE sha256 NOT IN (SELECT sha256 FROM o.pic)" } else { "" };
    let mut ins = w.prepare("INSERT INTO pic (sha256, data) VALUES (?1, ?2)")?;
    let mut st = conn.prepare(&format!("SELECT sha256, data FROM main.pic{not_there}"))?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        ins.execute(params![r.get::<_, String>(0)?, r.get_ref(1)?.as_blob()?])?;
    }
    Ok(())
}

/// Builds the new version of a pack from the installed one and an update. Nothing is changed in place:
/// the result is written to `out` and checked against the update's fingerprint; the caller replaces the
/// installed file only when this returns Ok.
pub fn apply_delta(old: &Path, delta: &Path, out: &Path) -> Result<()> {
    if out.exists() {
        std::fs::remove_file(out)?;
    }
    let conn = Connection::open(out)?;
    conn.execute_batch("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 8192;")?;
    conn.execute_batch(SCHEMA)?;
    conn.execute("ATTACH DATABASE ?1 AS o", params![uri(old)])?;
    conn.execute("ATTACH DATABASE ?1 AS d", params![uri(delta)])?;
    let om = meta_map(&conn, "o")?;
    let dm = meta_map(&conn, "d")?;
    if !dm.contains_key("delta_from") {
        bail!("הקובץ אינו עדכון של חבילה");
    }
    if om.get("id") != dm.get("id") {
        bail!("העדכון שייך לחבילה אחרת");
    }
    if dm.get("needs").is_some_and(|n| n.split_whitespace().any(|x| !KNOWN_NEEDS.contains(&x))) {
        bail!("העדכון הזה נעשה לגרסה חדשה יותר של התוכנה. עדכנו את התוכנה ונסו שוב. הספרייה הקיימת לא שונתה.");
    }
    if om.get("books_hash") != dm.get("delta_from_hash") {
        bail!("העדכון מתאים לגרסה אחרת של החבילה ({} ולא {})", dm.get("delta_from").cloned().unwrap_or_default(), om.get("version").cloned().unwrap_or_default());
    }
    // The update's books are compressed with the dictionary it carries (none = without one): the new
    // version's since `diff` writes so, the old version's in updates made before. The result keeps that
    // one, and the books it keeps from the installed pack are compressed with it again when the
    // installed pack has another (the published version it was made from had another).
    let odict: Vec<u8> = conn.query_row("SELECT data FROM o.dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let ddict: Vec<u8> = conn.query_row("SELECT data FROM d.dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    conn.execute_batch(
        "BEGIN;
         INSERT INTO dict SELECT * FROM d.dict;
         INSERT INTO category SELECT * FROM d.category;
         INSERT INTO book SELECT * FROM d.book;
         INSERT INTO section SELECT * FROM d.section;
         INSERT INTO chunk SELECT * FROM d.chunk;
         INSERT INTO section SELECT k.id, s.idx, s.level, s.ref FROM d.keep k JOIN o.book b ON b.work = k.work JOIN o.section s ON s.book = b.id;",
    )?;
    if odict == ddict {
        conn.execute_batch("INSERT INTO chunk SELECT k.id, c.n, c.first, c.data FROM d.keep k JOIN o.book b ON b.work = k.work JOIN o.chunk c ON c.book = b.id;")?;
    } else {
        let mut dec = if odict.is_empty() { zstd::bulk::Decompressor::new()? } else { zstd::bulk::Decompressor::with_dictionary(&odict)? };
        let mut comp = if ddict.is_empty() { zstd::bulk::Compressor::new(LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(LEVEL, &ddict)? };
        let mut st = conn.prepare("SELECT k.id, c.n, c.first, c.data FROM d.keep k JOIN o.book b ON b.work = k.work JOIN o.chunk c ON c.book = b.id")?;
        let mut ins = conn.prepare("INSERT INTO chunk (book, n, first, data) VALUES (?1, ?2, ?3, ?4)")?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            let blob = r.get_ref(3)?.as_blob()?;
            let size = zstd::zstd_safe::get_frame_content_size(blob).ok().flatten().unwrap_or((blob.len() * 16) as u64).min(256 * 1024 * 1024) as usize;
            let text = dec.decompress(blob, size.max(16)).map_err(|e| anyhow!("ספר בחבילה המותקנת אינו נקרא ({e}); החבילה הקיימת לא שונתה."))?;
            ins.execute(params![r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, comp.compress(&text)?])?;
        }
    }
    conn.execute_batch(
        "INSERT INTO link SELECT * FROM d.link;
         INSERT INTO placement SELECT * FROM d.placement;
         INSERT INTO pack SELECT key, value FROM d.pack WHERE key NOT IN ('delta_from', 'delta_from_hash', 'target_hash', 'needs');
         COMMIT;",
    )?;
    // links, relations and extras: what did not change comes from the installed pack
    if has_table(&conn, "d", "link_pair")? {
        let has_old = has_table(&conn, "o", "link_pair")?;
        conn.execute_batch("INSERT INTO link_kind SELECT * FROM d.link_kind; INSERT INTO relation SELECT * FROM d.relation;")?;
        let old_data = if has_old {
            "(SELECT op.data FROM o.link_pair op JOIN o.book oa ON oa.id = op.from_book JOIN o.book ob ON ob.id = op.to_book JOIN o.link_kind ok ON ok.id = op.kind
              WHERE oa.work = a.work AND ob.work = b.work AND ok.name = k.name AND op.hash = p.hash)"
        } else {
            "NULL"
        };
        conn.execute_batch(&format!(
            "INSERT INTO link_pair SELECT p.from_book, p.to_book, p.kind, p.n, p.hash, COALESCE(p.data, {old_data})
             FROM d.link_pair p JOIN d.book a ON a.id = p.from_book JOIN d.book b ON b.id = p.to_book JOIN d.link_kind k ON k.id = p.kind;"
        ))?;
        let old_x = if has_table(&conn, "o", "book_extra")? { "(SELECT oe.data FROM o.book_extra oe JOIN o.book oa ON oa.id = oe.book WHERE oa.work = a.work AND oe.key = e.key AND oe.hash = e.hash)" } else { "NULL" };
        conn.execute_batch(&format!("INSERT INTO book_extra SELECT e.book, e.key, e.hash, COALESCE(e.data, {old_x}) FROM d.book_extra e JOIN d.book a ON a.id = e.book;"))?;
    }
    // the locked books: from the update, or the same parts of the installed pack
    let mut lock_holes = 0i64;
    if has_table(&conn, "d", "lock_book")? {
        conn.execute_batch(LOCK_SCHEMA)?;
        let old = if has_table(&conn, "o", "lock_part")? { "(SELECT op.data FROM o.book oa JOIN o.lock_part op ON op.book = oa.id WHERE oa.work = a.work AND op.key = p.key AND op.n = p.n AND op.hash = p.hash)" } else { "NULL" };
        conn.execute_batch(&format!(
            "INSERT INTO lock_book SELECT * FROM d.lock_book;
             INSERT INTO lock_part SELECT p.book, p.key, p.n, p.first, p.hash, COALESCE(p.data, {old}) FROM d.lock_part p JOIN d.book a ON a.id = p.book;"
        ))?;
        lock_holes = conn.query_row("SELECT count(*) FROM lock_part WHERE data IS NULL", [], |r| r.get(0))?;
    }
    // the books' own files: parts in the update, or the installed pack's parts of the same file
    let mut file_holes = 0i64;
    if has_table(&conn, "d", "book_file")? {
        let old_parts = if has_table(&conn, "o", "book_file")? {
            "INSERT INTO book_file_part SELECT f.book, op.n, op.data FROM d.book_file f JOIN d.book a ON a.id = f.book
               JOIN o.book ob ON ob.work = a.work JOIN o.book_file ofl ON ofl.book = ob.id AND ofl.sha256 = f.sha256
               JOIN o.book_file_part op ON op.book = ob.id
             WHERE NOT EXISTS (SELECT 1 FROM d.book_file_part dp WHERE dp.book = f.book);"
        } else {
            ""
        };
        conn.execute_batch(&format!("INSERT INTO book_file SELECT * FROM d.book_file; INSERT INTO book_file_part SELECT * FROM d.book_file_part; {old_parts}"))?;
        file_holes = conn.query_row("SELECT count(*) FROM book_file f WHERE f.size != COALESCE((SELECT sum(length(p.data)) FROM book_file_part p WHERE p.book = f.book), 0)", [], |r| r.get(0))?;
    }
    // the books' pictures: from the update, or those the installed pack holds already
    if has_table(&conn, "d", "book_pic")? {
        conn.execute_batch("INSERT INTO book_pic SELECT * FROM d.book_pic; INSERT INTO pic SELECT * FROM d.pic;")?;
        if has_table(&conn, "o", "pic")? {
            conn.execute_batch("INSERT INTO pic SELECT * FROM o.pic WHERE sha256 IN (SELECT sha256 FROM book_pic) AND sha256 NOT IN (SELECT sha256 FROM main.pic);")?;
        }
        file_holes += conn.query_row("SELECT count(*) FROM book_pic WHERE sha256 NOT IN (SELECT sha256 FROM main.pic)", [], |r| r.get::<_, i64>(0))?;
    }
    let holes: i64 = lock_holes + file_holes + conn.query_row::<i64, _, _>("SELECT (SELECT count(*) FROM link_pair WHERE data IS NULL) + (SELECT count(*) FROM book_extra WHERE data IS NULL)", [], |r| r.get(0))?;
    let missing: i64 = conn.query_row("SELECT count(*) FROM d.keep k WHERE NOT EXISTS (SELECT 1 FROM o.book b WHERE b.work = k.work)", [], |r| r.get(0))?;
    let got = books_hash_of(&conn, "main")?;
    if missing > 0 || holes > 0 || Some(&got) != dm.get("target_hash") || !first_chunks_read(&conn, &ddict)? {
        drop(conn);
        let _ = std::fs::remove_file(out);
        bail!("העדכון לא הושלם כראוי (טביעת האצבע אינה תואמת). החבילה הקיימת לא שונתה.");
    }
    conn.execute_batch("DETACH DATABASE o; DETACH DATABASE d; ANALYZE;")?;
    Ok(())
}

/// What is needed to decide on an update: the pack's id, version and catalog fingerprint.
#[derive(Serialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PackInfo {
    pub id: Option<String>,
    pub name: Option<String>,
    pub kind: Option<String>,
    pub version: Option<String>,
    pub books_hash: Option<String>,
    pub update_url: Option<String>,
    pub update_token: Option<String>,
    /// an update file only: the version it was made from, that version's `books_hash`, and the one it gives
    pub delta_from: Option<String>,
    pub delta_from_hash: Option<String>,
    pub target_hash: Option<String>,
    pub has_credits: bool,
    /// "no" = the pack is never exported whole (its books may be, each by itself, unless the meta `export_block` names them)
    pub export: Option<String>,
}

impl PackInfo {
    /// The pack's id ("" when it has none).
    pub fn id(&self) -> &str {
        self.id.as_deref().unwrap_or("")
    }
}

pub fn version_info(path: &Path) -> Result<PackInfo> {
    let conn = plain_conn(path)?;
    let m = meta_map(&conn, "main")?;
    let g = |k: &str| m.get(k).cloned();
    Ok(PackInfo {
        id: g("id"),
        name: g("name"),
        kind: g("kind"),
        version: g("version"),
        books_hash: g("books_hash"),
        update_url: g("update_url"),
        update_token: g("update_token"),
        delta_from: g("delta_from"),
        delta_from_hash: g("delta_from_hash"),
        target_hash: g("target_hash"),
        has_credits: m.get("credits").is_some_and(|c| !c.trim().is_empty()),
        export: g("export"),
    })
}

/// The pack's credits (meta `credits`, Markdown), for the About page; empty when it has none.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PackCredits {
    id: Option<String>,
    name: Option<String>,
    credits: String,
}

pub fn credits(path: &Path) -> Result<PackCredits> {
    let conn = plain_conn(path)?;
    let mut m = meta_map(&conn, "main")?;
    Ok(PackCredits { id: m.remove("id"), name: m.remove("name"), credits: m.remove("credits").unwrap_or_default() })
}

/// Closes the cached connection of a pack (before the program deletes its own copy of it).
/// Every pack is opened anew at the next reading (the books that are open have changed, `locks.rs`).
pub(crate) fn forget_all() {
    packs().lock().clear();
}

pub fn forget(path: &Path) {
    packs().lock().remove(&path.to_string_lossy().to_string());
}

// ------------------------------------------------------------------------------------------
// building from a library in the Otzaria layout
// ------------------------------------------------------------------------------------------

/// Settings for [`build_from_otzaria`].
#[derive(Clone, Debug, Default)]
pub struct OtzariaSource {
    /// the folder whose sub-folders are the categories (Otzaria's `אוצריא` folder)
    pub books: std::path::PathBuf,
    /// Otzaria's `metadata.json` (titles, authors, order), if there is one
    pub metadata: Option<std::path::PathBuf>,
    /// put before every work id, such as `otzaria`
    pub work_prefix: String,
    pub source: String,
    pub license: String,
}

fn read_text(p: &Path) -> Result<String> {
    let b = std::fs::read(p)?;
    let b = b.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(&b);
    Ok(match std::str::from_utf8(b) {
        Ok(s) => s.to_string(),
        Err(_) => encoding_rs::WINDOWS_1255.decode(b).0.into_owned(),
    })
}

/// The name of a file that gives the order of a folder's contents instead of being a book.
const ORDER_FILE: &str = "סדר";
/// Where names missing from a folder's order file go: after the listed ones.
const ORDER_UNLISTED: i64 = 100_000;

/// Turns a folder of books in the Otzaria layout (category folders with `.txt` books) into a pack.
/// Returns the number of books written.
pub fn build_from_otzaria(src: &OtzariaSource, out: &Path, meta: PackMeta) -> Result<usize> {
    let mut md: HashMap<String, Value> = HashMap::new();
    if let Some(m) = &src.metadata {
        let v: Value = serde_json::from_str(&read_text(m)?).with_context(|| format!("cannot read {}", m.display()))?;
        for e in v.as_array().into_iter().flatten() {
            if let Some(t) = e["title"].as_str() {
                md.entry(t.trim().to_string()).or_insert_with(|| e.clone());
            }
        }
    }
    let ord_of = |t: &str| md.get(t).and_then(|e| e["order"].as_f64()).map(|o| o.round() as i64);
    let mut w = Writer::create(out, meta)?;
    let mut files: Vec<std::path::PathBuf> =
        walkdir::WalkDir::new(&src.books).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file() && e.path().extension().map(|x| x.eq_ignore_ascii_case("txt")).unwrap_or(false)).map(|e| e.into_path()).collect();
    files.sort();
    let cat_of = |f: &Path| -> Vec<String> {
        let rel = f.strip_prefix(&src.books).unwrap_or(f);
        let mut cat: Vec<String> = rel.parent().map(|p| p.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect()).unwrap_or_default();
        cat.retain(|c| !c.is_empty());
        cat
    };
    // a file named "סדר.txt" is not a book: it lists, one per line, the order of the folders and books
    // beside it
    let mut lists: HashMap<Vec<String>, Vec<String>> = HashMap::new();
    files.retain(|f| {
        if f.file_stem().map(|s| s.to_string_lossy().trim() == ORDER_FILE).unwrap_or(false) {
            let names = read_text(f).unwrap_or_default().lines().map(|l| l.trim_start_matches('\u{feff}').trim().to_string()).filter(|l| !l.is_empty()).collect();
            lists.insert(cat_of(f), names);
            false
        } else {
            true
        }
    });
    // the place of a folder or book within its folder: by the folder's list, else by the metadata
    let place = |folder: &[String], name: &str| -> Option<i64> {
        match lists.get(folder) {
            Some(l) => Some(l.iter().position(|x| x == name).map(|i| i as i64).unwrap_or_else(|| ORDER_UNLISTED + ord_of(name).unwrap_or(0))),
            None => ord_of(name),
        }
    };
    // notes kept in a book of their own beside the book ("הערות על X"), linked by nothing: moved into the
    // book as its footnotes when their marks match (notes.rs); the notes book is then left out
    let mut merged: HashMap<std::path::PathBuf, Vec<String>> = HashMap::new();
    {
        let stem = |f: &Path| f.file_stem().map(|s| s.to_string_lossy().trim().to_string()).unwrap_or_default();
        let by_place: HashMap<(Vec<String>, String), &std::path::PathBuf> = files.iter().map(|f| ((cat_of(f), stem(f)), f)).collect();
        for f in &files {
            let Some(base) = crate::notes::notes_of(&stem(f)).map(str::to_string) else { continue };
            // beside it, or in the folder above (a folder of notes inside the book's folder)
            let cat = cat_of(f);
            let up = cat[..cat.len().saturating_sub(1)].to_vec();
            let Some(bf) = by_place.get(&(cat, base.clone())).or_else(|| by_place.get(&(up, base.clone()))) else { continue };
            let mut lines: Vec<String> = read_text(bf)?.lines().map(|l| l.trim_end().to_string()).collect();
            let notes: Vec<String> = read_text(f)?.lines().map(|l| l.trim_end().to_string()).collect();
            match crate::notes::merge(&mut lines, &notes) {
                Ok(r) => {
                    eprintln!("notes: {} -> {base} ({} of {} marks, {} notes)", stem(f), r.matched, r.marks, r.notes);
                    merged.insert((*bf).clone(), lines);
                    merged.insert(f.clone(), vec![]);
                }
                Err(r) => eprintln!("notes: {} kept apart ({} of {} marks, {} notes)", stem(f), r.matched, r.marks, r.notes),
            }
        }
    }
    let mut n = 0;
    let mut placed: Vec<(Vec<String>, String, String)> = vec![];
    for f in files {
        if merged.get(&f).is_some_and(|l| l.is_empty()) {
            continue;
        }
        let cat = cat_of(&f);
        for i in 1..=cat.len() {
            if let Some(o) = place(&cat[..i - 1], &cat[i - 1]) {
                w.category_order(&cat[..i], o);
            }
        }
        let title = f.file_stem().map(|s| s.to_string_lossy().trim().to_string()).unwrap_or_default();
        let lines: Vec<String> = match merged.remove(&f) {
            Some(l) => l,
            None => read_text(&f)?.lines().map(|l| l.trim_end().to_string()).collect(),
        };
        let e = md.get(&title);
        let authors: Vec<String> = e.and_then(|e| e["author"].as_str()).map(|a| a.split(&[',', ';'][..]).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()).unwrap_or_default();
        let mut extra = serde_json::Map::new();
        if let Some(e) = e {
            for k in ["heShortDesc", "pubDate", "pubPlace", "compDate", "compPlace", "extraTitles"] {
                if !e[k].is_null() {
                    extra.insert(k.into(), e[k].clone());
                }
            }
        }
        let mut wp = cat.clone();
        wp.push(title.clone());
        let work = if src.work_prefix.is_empty() { wp.join("/") } else { format!("{}:{}", src.work_prefix, wp.join("/")) };
        let ord = place(&cat, &title).unwrap_or(i64::from(i32::MAX));
        placed.push((cat.clone(), title.clone(), work.clone()));
        w.add(BookIn { work, title, authors, category: cat, ord, source: src.source.clone(), license: src.license.clone(), lines, meta: Value::Object(extra) })?;
        n += 1;
    }
    w.flush()?;
    folder_links(&src.books, &placed, &mut w)?;
    w.finish()?;
    Ok(n)
}

/// The links of a books folder in Otzaria's form: "<book>_links.json" beside the book or in a "links" folder
/// beside it, each a list of {line_index_1, line_index_2 (counted from 1), path_2 (the other book's file),
/// "Conection Type"}. Only links between books of this pack are kept (as link pairs, lines counted from 0);
/// the others are counted and left out.
fn folder_links(root: &Path, placed: &[(Vec<String>, String, String)], w: &mut Writer) -> Result<()> {
    let mut by_place: HashMap<(&[String], &str), &str> = HashMap::new();
    let mut by_title: HashMap<&str, Vec<&str>> = HashMap::new();
    for (c, t, wk) in placed {
        by_place.insert((c.as_slice(), t.as_str()), wk.as_str());
        by_title.entry(t.as_str()).or_default().push(wk.as_str());
    }
    let find = |folder: &[String], t: &str| -> Option<&str> { by_place.get(&(folder, t)).copied().or_else(|| by_title.get(t).filter(|v| v.len() == 1).map(|v| v[0])) };
    #[derive(serde::Deserialize)]
    struct L {
        line_index_1: Option<f64>,
        line_index_2: Option<f64>,
        path_2: Option<String>,
        #[serde(rename = "Conection Type")]
        t1: Option<String>,
        #[serde(rename = "Connection Type")]
        t2: Option<String>,
    }
    let (mut kept, mut outside) = (0usize, 0usize);
    let mut pairs: std::collections::BTreeMap<(i64, i64, String), Vec<Value>> = Default::default();
    // links to books of another pack (Otzaria's, by the file's title): kept with the book, `links_out`
    let mut out: std::collections::BTreeMap<i64, std::collections::BTreeMap<(String, String), Vec<i64>>> = Default::default();
    for e in walkdir::WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let name = e.file_name().to_string_lossy().to_string();
        let Some(stem) = name.strip_suffix("_links.json") else { continue };
        let rel = e.path().strip_prefix(root).unwrap_or(e.path());
        let mut folder: Vec<String> = rel.parent().map(|p| p.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect()).unwrap_or_default();
        if folder.last().is_some_and(|l| l == "links") {
            folder.pop();
        }
        let Some(from) = find(&folder, stem.trim()).and_then(|wk| w.book_id(wk)) else { continue };
        let Ok(list) = serde_json::from_str::<Vec<L>>(read_text(e.path())?.trim_start_matches('\u{feff}')) else {
            eprintln!("links: cannot read {}", rel.display());
            continue;
        };
        for l in list {
            let (Some(a), Some(b)) = (l.line_index_1.filter(|x| *x >= 1.0), l.line_index_2.filter(|x| *x >= 1.0)) else { continue };
            let p2 = l.path_2.unwrap_or_default();
            let t2 = Path::new(&p2).file_stem().map(|s| s.to_string_lossy().trim().to_string()).unwrap_or_default();
            let kind = l.t1.or(l.t2).unwrap_or_else(|| "other".into()).to_lowercase();
            let Some(to) = find(&folder, &t2).and_then(|wk| w.book_id(wk)) else {
                // (a notes book that is not in the pack was put into its book as footnotes: nothing to link)
                if !t2.is_empty() && !t2.starts_with("הערות על ") {
                    let v = out.entry(from).or_default().entry((t2, kind)).or_default();
                    v.push(a as i64 - 1);
                    v.push(b as i64 - 1);
                    outside += 1;
                }
                continue;
            };
            pairs.entry((from, to, kind)).or_default().push(json!([a as i64 - 1, Value::Null, b as i64 - 1, Value::Null, 0]));
            kept += 1;
        }
    }
    for ((a, b, k), rows) in pairs {
        w.add_links(a, b, &k, &Value::Array(rows))?;
    }
    for (from, m) in out {
        let v: Vec<Value> = m.into_iter().map(|((t, k), l)| json!([t, k, l])).collect();
        w.add_extra(from, "links_out", &Value::Array(v))?;
    }
    eprintln!("links: {kept} kept, {outside} to books outside this pack (kept as links_out)");
    Ok(())
}

/// Turns an Otzaria library database (`seforim.db`) into a pack: its category tree and order, its books
/// with their authors, and their text. Books without text lines (PDF entries) are left out.
/// Returns (books written, books left out with the reason).
pub fn build_from_otzaria_db(db: &Path, out: &Path, meta: PackMeta, work_prefix: &str, source: &str, license: &str, locked: HashSet<String>) -> Result<(usize, Vec<(String, String)>)> {
    let path = db.to_string_lossy().to_string();
    let conn = plain_conn(db)?;
    let has = |table: &str, col: &str| -> bool {
        let Ok(mut st) = conn.prepare(&format!("PRAGMA table_info(\"{}\")", table)) else { return false };
        let cols: Vec<String> = st.query_map([], |r| r.get::<_, String>(1)).map(|it| it.filter_map(|x| x.ok()).collect()).unwrap_or_default();
        !cols.is_empty() && (col.is_empty() || cols.iter().any(|c| c == col))
    };
    // the tree with its order
    let ord_col = if has("category", "orderIndex") { "orderIndex" } else { "0" };
    let mut cats: HashMap<i64, (Option<i64>, String, i64)> = HashMap::new();
    {
        let mut st = conn.prepare(&format!("SELECT id, parentId, title, {ord_col} FROM category"))?;
        for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<f64>>(3)?.unwrap_or(0.0) as i64)))? {
            let (id, par, t, o) = r?;
            cats.insert(id, (par, t.trim().to_string(), o));
        }
    }
    let path_of = |mut id: Option<i64>| {
        let mut out = vec![];
        let mut n = 0;
        while let Some(i) = id {
            let Some((p, t, _)) = cats.get(&i) else { break };
            out.insert(0, t.clone());
            id = *p;
            n += 1;
            if n > 40 {
                break;
            }
        }
        out
    };
    // the source of every book, when the database records it
    let mut sources: HashMap<i64, String> = HashMap::new();
    if has("book", "sourceId") && has("source", "name") {
        let mut st = conn.prepare("SELECT b.id, s.name FROM book b JOIN source s ON s.id = b.sourceId")?;
        for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.flatten() {
            sources.insert(r.0, r.1);
        }
    }
    let mut book_cat: HashMap<i64, Option<i64>> = HashMap::new();
    if has("book", "categoryId") {
        let mut st = conn.prepare("SELECT id, categoryId FROM book")?;
        for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?)))?.flatten() {
            book_cat.insert(r.0, r.1);
        }
    }
    let book_meta = otz_book_meta(&conn);
    let info = crate::otzdb::open(&path)?;
    let mut w = Writer::create(out, meta)?;
    w.unsampled(locked);
    let cat_desc: HashMap<i64, String> = otz_rows(&conn, "SELECT id, coalesce(heDesc, heShortDesc) FROM category WHERE coalesce(heDesc, heShortDesc) IS NOT NULL", |r| Ok((r.get(0)?, r.get(1)?))).into_iter().collect();
    for (id, (par, _, o)) in &cats {
        let mut p = path_of(*par);
        p.push(cats[id].1.clone());
        w.category_order(&p, *o);
        if let Some(d) = cat_desc.get(id).filter(|d| !d.trim().is_empty()) {
            w.category_description(&p, d.trim());
        }
    }
    let mut skipped = vec![];
    let mut n = 0;
    let mut used: HashMap<String, usize> = HashMap::new();
    let mut work_of: HashMap<i64, String> = HashMap::new();
    for (i, b) in info["books"].as_array().into_iter().flatten().enumerate() {
        let id = b["id"].as_i64().unwrap_or(0);
        let title = b["title"].as_str().unwrap_or("").trim().to_string();
        let ty = b["type"].as_str().unwrap_or("txt");
        if !ty.is_empty() && !ty.eq_ignore_ascii_case("txt") {
            skipped.push((title, format!("type {ty}")));
            continue;
        }
        let text = match crate::otzdb::book_text(&path, id, b["lines"].as_i64()) {
            Ok(t) => t,
            Err(e) => {
                skipped.push((title, e.to_string()));
                continue;
            }
        };
        let lines: Vec<String> = text.split('\n').map(str::to_string).collect();
        if lines.iter().all(|l| l.trim().is_empty()) {
            skipped.push((title, "no text".into()));
            continue;
        }
        // the links count lines by Otzaria's line index: the book's lines must be exactly those
        if let Some(t) = b["lines"].as_i64().filter(|t| *t > 0 && *t != lines.len() as i64) {
            eprintln!("warning: {title}: {} lines, Otzaria says {t}", lines.len());
        }
        let category = path_of(book_cat.get(&id).copied().flatten());
        let mut wp = category.clone();
        wp.push(title.clone());
        let mut work = if work_prefix.is_empty() { wp.join("/") } else { format!("{work_prefix}:{}", wp.join("/")) };
        // two books with the same place and title in the database keep apart
        let k = used.entry(work.clone()).or_insert(0);
        *k += 1;
        if *k > 1 {
            work = format!("{work}#{k}");
        }
        let authors: Vec<String> = b["authors"].as_array().into_iter().flatten().filter_map(|a| a.as_str().map(str::to_string)).collect();
        work_of.insert(id, work.clone());
        let mut bm = book_meta.get(&id).cloned().unwrap_or_else(|| json!({}));
        bm["otzariaId"] = json!(id);
        w.add(BookIn { work, title, authors, category, ord: i as i64, source: sources.get(&id).cloned().unwrap_or_else(|| source.to_string()), license: license.to_string(), lines, meta: bm })?;
        n += 1;
    }
    w.flush()?;
    let ids: HashMap<i64, i64> = work_of.iter().filter_map(|(o, wk)| w.book_id(wk).map(|p| (*o, p))).collect();
    otz_links(&conn, &mut w, &ids)?;
    otz_relations(&conn, &mut w, &ids)?;
    otz_extras(&conn, &mut w, &ids)?;
    w.finish()?;
    // the rules for other names of books (acronyms, short forms), used to recognise references
    let rules: Vec<Value> = otz_rows(&conn, "SELECT kind, pattern, replacement FROM book_alias_rule ORDER BY id", |r| Ok(json!([r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?])));
    if !rules.is_empty() {
        set_key(out, "alias_rules", &Value::Array(rules).to_string())?;
    }
    set_key(out, "credits", &otz_credits(&conn))?;
    Ok((n, skipped))
}

/// The credits of a pack made from Otzaria's library, shown in the program's About: Otzaria, and every source
/// of the texts with the number of its books and the licenses its editions carry, as Otzaria's database lists them.
fn otz_credits(conn: &Connection) -> String {
    let mut s = String::from(
        "# ספריית אוצריא\n\n\
         הספרייה באדיבות **פרויקט אוצריא** ([otzaria.org](https://www.otzaria.org)), שהתיר את הפצתה בתוכנה.\n\
         העיבוד, הסידור, הקישורים והנתונים של הספרייה הם עבודתו של פרויקט אוצריא.\n\
         הטקסטים עצמם נשמרים ברישיונות של מקורותיהם, המפורטים כאן.\n\n## המקורות\n\n",
    );
    for (name, n) in otz_rows(conn, "SELECT s.name, count(b.id) FROM source s JOIN book b ON b.sourceId = s.id GROUP BY s.id ORDER BY count(b.id) DESC, s.name", |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
        s.push_str(&format!("- {name} – {n} ספרים\n"));
    }
    let lic = otz_rows(conn, "SELECT v.versionSource, v.license, count(*) FROM book_version v WHERE coalesce(v.license, '') <> '' GROUP BY v.versionSource, v.license ORDER BY count(*) DESC", |r| {
        Ok((r.get::<_, Option<String>>(0)?.unwrap_or_default(), r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
    });
    if !lic.is_empty() {
        s.push_str("\n## רישיונות של מהדורות\n\n");
        for (src, l, n) in lic {
            let src = src.trim();
            if src.is_empty() {
                s.push_str(&format!("- {l} – {n} מהדורות\n"));
            } else {
                s.push_str(&format!("- {l} – {n} מהדורות ({src})\n"));
            }
        }
    }
    s
}

/// Runs a query on Otzaria's database; a table or column this version of the database lacks gives no rows.
fn otz_rows<T>(conn: &Connection, sql: &str, f: impl FnMut(&rusqlite::Row) -> rusqlite::Result<T>) -> Vec<T> {
    let Ok(mut st) = conn.prepare(sql) else { return vec![] };
    let Ok(rows) = st.query_map([], f) else { return vec![] };
    rows.flatten().collect()
}

/// What Otzaria's database says about each book beyond its title: descriptions, acronyms, generation,
/// topics, places and dates of print, and whether it is a base text.
fn otz_book_meta(conn: &Connection) -> HashMap<i64, Value> {
    let mut m: HashMap<i64, Value> = HashMap::new();
    for (id, he_ref, short, long, base, dep, coll, teamim, nekudot) in otz_rows(conn, "SELECT id, heRef, heShortDesc, heDesc, isBaseBook, dependenceType, collectiveTitleHe, hasTeamim, hasNekudot FROM book", |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, Option<i64>>(4)?,
            r.get::<_, Option<String>>(5)?,
            r.get::<_, Option<String>>(6)?,
            r.get::<_, Option<i64>>(7)?,
            r.get::<_, Option<i64>>(8)?,
        ))
    }) {
        let e = m.entry(id).or_insert_with(|| json!({}));
        let mut put = |k: &str, v: Option<String>| {
            if let Some(v) = v.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
                e[k] = json!(v);
            }
        };
        put("ref", he_ref);
        put("about", short);
        put("description", long);
        put("dependence", dep);
        put("collective", coll);
        if base == Some(1) {
            e["base"] = json!(true);
        }
        if teamim == Some(1) {
            e["teamim"] = json!(true);
        }
        if nekudot == Some(1) {
            e["nekudot"] = json!(true);
        }
    }
    for (key, sql) in [
        ("acronyms", "SELECT bookId, term FROM book_acronym ORDER BY bookId, term"),
        ("generations", "SELECT x.bookId, g.name FROM book_generation x JOIN generation g ON g.id = x.generationId"),
        ("topics", "SELECT x.bookId, t.name FROM book_topic x JOIN topic t ON t.id = x.topicId"),
        ("printPlaces", "SELECT x.bookId, p.name FROM book_pub_place x JOIN pub_place p ON p.id = x.pubPlaceId"),
        ("printDates", "SELECT x.bookId, d.date FROM book_pub_date x JOIN pub_date d ON d.id = x.pubDateId"),
        ("banners", "SELECT x.bookId, b.text FROM book_banner x JOIN banner b ON b.id = x.bannerId"),
    ] {
        for (id, v) in otz_rows(conn, sql, |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))) {
            let e = m.entry(id).or_insert_with(|| json!({}));
            if !e[key].is_array() {
                e[key] = json!([]);
            }
            e[key].as_array_mut().unwrap().push(json!(v));
        }
    }
    for (id, level) in otz_rows(conn, "SELECT bookId, level FROM book_protection", |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))) {
        m.entry(id).or_insert_with(|| json!({}))["protection"] = json!(level);
    }
    m
}

/// Otzaria's line links, grouped by pair of books and kind (see `Writer::add_links` for the rows).
fn otz_links(conn: &Connection, w: &mut Writer, ids: &HashMap<i64, i64>) -> Result<()> {
    if !has_table(conn, "main", "link")? {
        return Ok(());
    }
    // anchors, ranges and hidden sides of the links that have them
    let mut extra: HashMap<i64, Value> = HashMap::new();
    for (link, side, a, b, label) in otz_rows(conn, "SELECT linkId, side, charStart, charEnd, label FROM link_anchor ORDER BY linkId, side, charStart", |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, Option<i64>>(3)?, r.get::<_, Option<String>>(4)?))
    }) {
        let e = extra.entry(link).or_insert_with(|| json!({}));
        if !e["a"].is_array() {
            e["a"] = json!([]);
        }
        e["a"].as_array_mut().unwrap().push(json!([side, a, b, label]));
    }
    let mut ends: HashMap<(i64, i64), i64> = HashMap::new();
    for (link, side, end) in otz_rows(conn, "SELECT linkId, side, endLineIndex FROM link_range", |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))) {
        ends.insert((link, side), end);
    }
    for (link, side, mask) in otz_rows(conn, "SELECT linkId, side, reasonMask FROM link_suppressed_side", |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))) {
        let e = extra.entry(link).or_insert_with(|| json!({}));
        if !e["s"].is_array() {
            e["s"] = json!([0, 0]);
        }
        e["s"][side.clamp(0, 1) as usize] = json!(mask);
    }
    let mut st = conn.prepare(
        "SELECT l.id, l.sourceBookId, l.targetBookId, s.lineIndex, l.targetLineIndex, c.name, l.baseProvenance
         FROM link l JOIN line s ON s.id = l.sourceLineId JOIN connection_type c ON c.id = l.connectionTypeId
         ORDER BY l.sourceBookId, l.targetBookId, c.name, s.lineIndex, l.targetLineIndex",
    )?;
    let mut rows = st.query([])?;
    let mut cur: Option<(i64, i64, String)> = None;
    let mut acc: Vec<Value> = vec![];
    let flush = |w: &mut Writer, cur: &Option<(i64, i64, String)>, acc: &mut Vec<Value>| -> Result<()> {
        if let Some((a, b, k)) = cur {
            if let (Some(pa), Some(pb)) = (ids.get(a), ids.get(b)) {
                if !acc.is_empty() {
                    w.add_links(*pa, *pb, &k.to_lowercase(), &Value::Array(std::mem::take(acc)))?;
                }
            }
        }
        acc.clear();
        Ok(())
    };
    while let Some(r) = rows.next()? {
        let (link, a, b, fl, tl, kind, prov): (i64, i64, i64, i64, i64, String, i64) = (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?);
        let key = (a, b, kind);
        if cur.as_ref() != Some(&key) {
            flush(w, &cur, &mut acc)?;
            cur = Some(key);
        }
        let mut x = extra.remove(&link).unwrap_or(Value::Null);
        if prov != 0 {
            if x.is_null() {
                x = json!({});
            }
            x["p"] = json!(prov);
        }
        let x = if x.is_null() { json!(0) } else { x };
        acc.push(json!([fl, ends.get(&(link, 0)), tl, ends.get(&(link, 1)), x]));
    }
    flush(w, &cur, &mut acc)?;
    Ok(())
}

/// Base texts, and the commentaries and translations Otzaria shows with a book by default.
fn otz_relations(conn: &Connection, w: &mut Writer, ids: &HashMap<i64, i64>) -> Result<()> {
    for (kind, sql) in
        [("base", "SELECT bookId, baseBookId, 0 FROM book_base_text"), ("commentator", "SELECT bookId, commentatorBookId, position FROM default_commentator"), ("targum", "SELECT bookId, targumBookId, position FROM default_targum")]
    {
        for (a, b, ord) in otz_rows(conn, sql, |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))) {
            if let (Some(pa), Some(pb)) = (ids.get(&a), ids.get(&b)) {
                w.add_relation(*pa, kind, *pb, ord)?;
            }
        }
    }
    Ok(())
}

/// Each book's own references of its lines, its other divisions (like the weekly portions) and its footnotes.
fn otz_extras(conn: &Connection, w: &mut Writer, ids: &HashMap<i64, i64>) -> Result<()> {
    // the reference of every line: a list as long as the book, "" where there is none
    {
        let mut st = conn.prepare("SELECT bookId, lineIndex, heRef FROM line WHERE heRef IS NOT NULL AND heRef <> '' ORDER BY bookId, lineIndex")?;
        let mut rows = st.query([])?;
        let mut cur: Option<i64> = None;
        let mut acc: Vec<Value> = vec![];
        let put = |w: &mut Writer, cur: Option<i64>, acc: &mut Vec<Value>| -> Result<()> {
            if let Some(pb) = cur.and_then(|c| ids.get(&c)) {
                if !acc.is_empty() {
                    w.add_extra(*pb, "refs", &Value::Array(std::mem::take(acc)))?;
                }
            }
            acc.clear();
            Ok(())
        };
        while let Some(r) = rows.next()? {
            let (b, i, rf): (i64, i64, String) = (r.get(0)?, r.get(1)?, r.get(2)?);
            if cur != Some(b) {
                put(w, cur, &mut acc)?;
                cur = Some(b);
            }
            while (acc.len() as i64) < i {
                acc.push(json!(""));
            }
            acc.push(json!(rf));
        }
        put(w, cur, &mut acc)?;
    }
    // other divisions: per book, per structure, the entries [level, title, line]
    let mut alt: HashMap<i64, Vec<Value>> = HashMap::new();
    let structs = otz_rows(conn, "SELECT id, bookId, key, heTitle, title FROM alt_toc_structure ORDER BY bookId, id", |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?))
    });
    let mut entries: HashMap<i64, Vec<Value>> = HashMap::new();
    for (sid, lv, t, li) in otz_rows(conn, "SELECT e.structureId, e.level, x.text, l.lineIndex FROM alt_toc_entry e JOIN tocText x ON x.id = e.textId LEFT JOIN line l ON l.id = e.lineId ORDER BY e.structureId, e.id", |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<i64>>(3)?))
    }) {
        entries.entry(sid).or_default().push(json!([lv, t, li]));
    }
    for (sid, b, key, he, en) in structs {
        alt.entry(b).or_default().push(json!({ "key": key, "title": he.or(en), "entries": entries.remove(&sid).unwrap_or_default() }));
    }
    for (b, v) in alt {
        if let Some(pb) = ids.get(&b) {
            w.add_extra(*pb, "alt_toc", &Value::Array(v))?;
        }
    }
    // footnotes: [line, number, character, has a mark in the text, text]
    let mut notes: HashMap<i64, Vec<Value>> = HashMap::new();
    for (b, li, n, pos, mark, body) in otz_rows(conn, "SELECT l.bookId, l.lineIndex, n.noteIndex, n.charPos, n.hasMarker, n.body FROM line_note n JOIN line l ON l.id = n.lineId ORDER BY l.bookId, l.lineIndex, n.noteIndex", |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, String>(5)?))
    }) {
        notes.entry(b).or_default().push(json!([li, n, pos, mark, body]));
    }
    for (b, v) in notes {
        if let Some(pb) = ids.get(&b) {
            w.add_extra(*pb, "notes", &Value::Array(v))?;
        }
    }
    // the opening words (ד"ה) of a commentary's comments: [line, words as searched, words as shown]
    let mut dh: HashMap<i64, Vec<Value>> = HashMap::new();
    for (b, t, li, shown) in otz_rows(conn, "SELECT bookId, dhText, lineIndex, dhDisplay FROM line_dh ORDER BY bookId, lineIndex", |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?))) {
        dh.entry(b).or_default().push(json!([li, t, shown]));
    }
    for (b, v) in dh {
        if let Some(pb) = ids.get(&b) {
            w.add_extra(*pb, "dh", &Value::Array(v))?;
        }
    }
    // other editions of a book, line by line with the book (with or without niqqud and teamim, other
    // sources, translations): "versions" lists them, "version:N" holds the text of edition N
    let dict: Option<Vec<u8>> = conn.query_row("SELECT dict FROM zstd_dict LIMIT 1", [], |r| r.get::<_, Vec<u8>>(0)).ok().filter(|d| !d.is_empty());
    let versions = otz_rows(conn, "SELECT id, bookId, versionTitle, heVersionTitle, versionSource, license, priority, versionNotes, heVersionNotes FROM book_version WHERE hasContent = 1 ORDER BY bookId, priority DESC, id", |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, Option<String>>(4)?,
            r.get::<_, Option<String>>(5)?,
            r.get::<_, Option<f64>>(6)?,
            r.get::<_, Option<String>>(7)?,
            r.get::<_, Option<String>>(8)?,
        ))
    });
    let mut list: HashMap<i64, Vec<Value>> = HashMap::new();
    for (vid, b, title, he, src, lic, prio, notes, he_notes) in versions {
        let Some(pb) = ids.get(&b) else { continue };
        let mut lines: Vec<Value> = vec![];
        if let Ok(mut st) = conn.prepare_cached("SELECT l.lineIndex, x.content FROM version_line x JOIN line l ON l.id = x.lineId WHERE x.versionId = ?1 ORDER BY l.lineIndex") {
            let mut rows = st.query(params![vid])?;
            while let Some(r) = rows.next()? {
                let i: i64 = r.get(0)?;
                let text = crate::otzdb::decode(r.get::<_, rusqlite::types::Value>(1)?, &dict)?;
                while (lines.len() as i64) < i {
                    lines.push(json!(""));
                }
                lines.push(json!(text.replace(['\r', '\n'], " ")));
            }
        }
        if lines.is_empty() {
            continue;
        }
        let e = list.entry(b).or_default();
        let n = e.len();
        w.add_extra(*pb, &format!("version:{n}"), &Value::Array(lines))?;
        e.push(json!({ "n": n, "title": he.filter(|t| !t.trim().is_empty()).unwrap_or(title.clone()), "titleEn": title, "source": src, "license": lic, "priority": prio, "notes": he_notes.or(notes) }));
    }
    for (b, v) in list {
        if let Some(pb) = ids.get(&b) {
            w.add_extra(*pb, "versions", &Value::Array(v))?;
        }
    }
    // the editions the book's own text was made from (Otzaria keeps them without their text), for its "אודות"
    let mut from: HashMap<i64, Vec<Value>> = HashMap::new();
    for (b, title, he, src, lic, notes, he_notes) in
        otz_rows(conn, "SELECT bookId, versionTitle, heVersionTitle, versionSource, license, versionNotes, heVersionNotes FROM book_version WHERE hasContent = 0 ORDER BY bookId, priority DESC, id", |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, Option<String>>(6)?))
        })
    {
        if ids.contains_key(&b) {
            from.entry(b).or_default().push(json!({ "title": he.filter(|t| !t.trim().is_empty()).unwrap_or(title), "source": src, "license": lic, "notes": he_notes.or(notes) }));
        }
    }
    for (b, v) in from {
        if let Some(pb) = ids.get(&b) {
            w.add_extra(*pb, "about", &json!({ "text_from": v }))?;
        }
    }
    // where the divine names are in each line: [line, character, length]
    let mut names: HashMap<i64, Vec<Value>> = HashMap::new();
    for (b, li, st, n) in otz_rows(conn, "SELECT l.bookId, l.lineIndex, d.charStart, d.span FROM line_divine_name d JOIN line l ON l.id = d.lineId ORDER BY l.bookId, l.lineIndex, d.charStart", |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?))
    }) {
        names.entry(b).or_default().push(json!([li, st, n]));
    }
    for (b, v) in names {
        if let Some(pb) = ids.get(&b) {
            w.add_extra(*pb, "divine_names", &Value::Array(v))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(s: &str) -> Vec<String> {
        s.lines().map(str::to_string).collect()
    }

    #[test]
    fn references_follow_the_headings() {
        let r = refs(&lines("<h1>בראשית</h1>\n<h2>פרק א</h2>\nא\nב\n<h2>פרק ב</h2>\nג"));
        assert_eq!(r[0], (1, String::new()));
        assert_eq!(r[1], (2, "פרק א".into()));
        assert_eq!(r[3], (0, "פרק א, 2".into()));
        assert_eq!(r[5], (0, "פרק ב, 1".into()));
    }

    fn book(work: &str, title: &str, cat: &[&str], text: &str) -> BookIn {
        BookIn { work: work.into(), title: title.into(), category: cat.iter().map(|s| s.to_string()).collect(), lines: lines(text), ..Default::default() }
    }

    #[test]
    fn a_pack_keeps_books_order_and_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.okpack");
        let mut w = Writer::create(&path, PackMeta { id: "a".into(), name: "א".into(), priority: 10, kind: "open".into(), ..Default::default() }).unwrap();
        w.category_order(&["תנך".into()], 1);
        w.category_order(&["משנה".into()], 2);
        w.add(book("tanakh/bereshit", "בראשית", &["תנך", "תורה"], "<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא")).unwrap();
        w.add(book("mishna/berakhot", "ברכות", &["משנה"], "<h1>ברכות</h1>\nמאימתי")).unwrap();
        assert!(w.add(book("mishna/berakhot", "ברכות", &["משנה"], "")).is_err());
        w.finish().unwrap();
        let p = path.to_string_lossy().to_string();
        let info = open(&p).unwrap();
        assert_eq!(info["meta"]["priority"], 10);
        assert_eq!(info["books"].as_array().unwrap().len(), 2);
        let id = info["books"][0]["id"].as_i64().unwrap();
        assert_eq!(book_text(&p, id).unwrap(), "<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא");
        assert_eq!(sections(&p, id).unwrap()[2], json!([0, "פרק א, 1"]));
        let cat = catalog(std::slice::from_ref(&p)).unwrap();
        let tanakh = cat["cats"].as_array().unwrap().iter().find(|c| c["path"] == json!(["תנך"])).unwrap();
        assert_eq!(tanakh["ord"], 1);
        assert_eq!(cat["books"][0]["path"], json!(["תנך", "תורה"]));
    }

    /// bytes that look random (no two parts alike), `n` of them
    fn noise(n: usize, seed: u64) -> Vec<u8> {
        let mut x = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (0..n)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                (x >> 24) as u8
            })
            .collect()
    }

    #[test]
    fn a_books_own_file_is_kept_in_parts_and_read_back_by_ranges() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("f.okpack");
        let pdf = noise(FILE_PART * 2 + 12345, 7);
        let src = dir.path().join("a.pdf");
        std::fs::write(&src, &pdf).unwrap();
        let mut w = Writer::create(&path, PackMeta { id: "f".into(), name: "f".into(), ..Default::default() }).unwrap();
        w.add(book("a", "א", &["ספרים"], "<h1>א</h1>\n<h2>עמוד א</h2>\nטקסט")).unwrap();
        w.add(book("b", "ב", &["ספרים"], "<h1>ב</h1>\nבלי קובץ")).unwrap();
        w.flush().unwrap();
        let id = w.book_id("a").unwrap();
        w.add_file(id, "application/pdf", &src).unwrap();
        w.finish().unwrap();
        let p = path.to_string_lossy().to_string();
        let info = open(&p).unwrap();
        let a = info["books"].as_array().unwrap().iter().find(|b| b["work"] == "a").unwrap();
        assert_eq!(a["file"], json!({ "mime": "application/pdf", "size": pdf.len() }));
        assert!(info["books"].as_array().unwrap().iter().find(|b| b["work"] == "b").unwrap().get("file").is_none());
        let n = pdf.len() as u64;
        let fp = FILE_PART as u64;
        for (s, e) in [(0, Some(1)), (0, None), (fp - 3, Some(fp + 3)), (fp, Some(fp)), (fp * 2, Some(n)), (n - 5, Some(n + 100)), (10, Some(fp * 2 + 1))] {
            let want = &pdf[s as usize..e.unwrap_or(n).min(n) as usize];
            assert_eq!(file_range(&p, id, s, e).unwrap(), want, "{s}..{e:?}");
        }
        // as read_bytes asks for it (a Windows path has a colon too)
        let v = format!("{FILE_PREFIX}{id}:{p}");
        assert_eq!(read_virtual(&v, 5, Some(9)).unwrap().unwrap(), &pdf[5..9]);
        assert_eq!(crate::fsx::read_range(&v, 0, Some(4)).unwrap(), &pdf[0..4]);
        assert_eq!(virtual_size(&v), Some(n));
        assert!(read_virtual("C:\\x.okpack", 0, None).is_none());
        assert!(file_range(&p, w_id_of(&p, "b"), 0, None).is_err());
        assert_eq!(verify(&p).unwrap(), (2, vec![]));
        // copied out whole (to open it in the computer's own program)
        let out = dir.path().join("tmp").join("a.pdf");
        assert_eq!(file_copy_out(&p, id, &out).unwrap(), n);
        assert_eq!(std::fs::read(&out).unwrap(), pdf);
        assert!(file_copy_out(&p, w_id_of(&p, "b"), &dir.path().join("b.pdf")).is_err());
        // a changed file is part of the version
        let path2 = dir.path().join("f2.okpack");
        let mut pdf2 = pdf.clone();
        pdf2[FILE_PART + 1] ^= 1;
        std::fs::write(&src, &pdf2).unwrap();
        let mut w = Writer::create(&path2, PackMeta { id: "f".into(), name: "f".into(), ..Default::default() }).unwrap();
        w.add(book("a", "א", &["ספרים"], "<h1>א</h1>\n<h2>עמוד א</h2>\nטקסט")).unwrap();
        w.add(book("b", "ב", &["ספרים"], "<h1>ב</h1>\nבלי קובץ")).unwrap();
        w.flush().unwrap();
        let id2 = w.book_id("a").unwrap();
        w.add_file(id2, "application/pdf", &src).unwrap();
        w.finish().unwrap();
        assert_ne!(version_info(&path).unwrap().books_hash, version_info(&path2).unwrap().books_hash);
    }

    fn w_id_of(p: &str, work: &str) -> i64 {
        open(p).unwrap()["books"].as_array().unwrap().iter().find(|b| b["work"] == work).unwrap()["id"].as_i64().unwrap()
    }

    #[test]
    fn an_update_carries_only_the_files_that_changed() {
        let dir = tempfile::tempdir().unwrap();
        let big = noise(FILE_PART * 3 + 99, 1);
        let small_v1 = noise(5000, 2);
        let small_v2 = noise(6000, 3);
        let mk = |file: &str, version: &str, small: &[u8], extra_text: &str| {
            let path = dir.path().join(file);
            let (fb, fs) = (dir.path().join(format!("{file}-big.pdf")), dir.path().join(format!("{file}-small.pdf")));
            std::fs::write(&fb, &big).unwrap();
            std::fs::write(&fs, small).unwrap();
            let mut w = Writer::create(&path, PackMeta { id: "p".into(), name: "p".into(), version: version.into(), ..Default::default() }).unwrap();
            w.add(book("big", "גדול", &["ספרים"], "<h1>גדול</h1>\n<h2>עמוד א</h2>\nא")).unwrap();
            w.add(book("small", "קטן", &["ספרים"], &format!("<h1>קטן</h1>\n<h2>עמוד א</h2>\n{extra_text}"))).unwrap();
            w.add(book("plain", "רגיל", &["ספרים"], "<h1>רגיל</h1>\nטקסט")).unwrap();
            w.flush().unwrap();
            let (ib, is) = (w.book_id("big").unwrap(), w.book_id("small").unwrap());
            w.add_file(ib, "application/pdf", &fb).unwrap();
            w.add_file(is, "application/pdf", &fs).unwrap();
            w.finish().unwrap();
            path
        };
        let v1 = mk("v1.okpack", "1", &small_v1, "ישן");
        // the small book's file changes, its text does not: the book is "kept", its file still comes
        let v2 = mk("v2.okpack", "2", &small_v2, "ישן");
        let delta = dir.path().join("d.okdelta");
        assert_eq!(diff(&v1, &v2, &delta).unwrap(), (0, 3));
        // the big file, which did not change, is not in the update
        assert!(std::fs::metadata(&delta).unwrap().len() < (FILE_PART as u64) / 2, "{}", std::fs::metadata(&delta).unwrap().len());
        let out = dir.path().join("built.okpack");
        apply_delta(&v1, &delta, &out).unwrap();
        let o = out.to_string_lossy().to_string();
        assert_eq!(version_info(&out).unwrap().books_hash, version_info(&v2).unwrap().books_hash);
        assert_eq!(file_range(&o, w_id_of(&o, "big"), 0, None).unwrap(), big);
        assert_eq!(file_range(&o, w_id_of(&o, "small"), 0, None).unwrap(), small_v2);
        assert_eq!(verify(&o).unwrap(), (3, vec![]));
        // a pack without files updated to one with files, and back
        let plain = dir.path().join("plain.okpack");
        let mut w = Writer::create(&plain, PackMeta { id: "p".into(), name: "p".into(), version: "0".into(), ..Default::default() }).unwrap();
        w.add(book("plain", "רגיל", &["ספרים"], "<h1>רגיל</h1>\nטקסט")).unwrap();
        w.finish().unwrap();
        let d0 = dir.path().join("d0.okdelta");
        diff(&plain, &v2, &d0).unwrap();
        let out0 = dir.path().join("built0.okpack");
        apply_delta(&plain, &d0, &out0).unwrap();
        assert_eq!(verify(&out0.to_string_lossy()).unwrap(), (3, vec![]));
        let d1 = dir.path().join("d1.okdelta");
        diff(&v2, &plain, &d1).unwrap();
        let out1 = dir.path().join("built1.okpack");
        apply_delta(&v2, &d1, &out1).unwrap();
        assert_eq!(version_info(&out1).unwrap().books_hash, version_info(&plain).unwrap().books_hash);
    }

    #[test]
    fn updates_one_after_another_read_though_each_build_trains_its_own_dictionary() {
        // each build trains a dictionary of its own: an update applied to an installed pack must leave it
        // readable, and so must the next update, made against the published version (the eshkolot pack,
        // Dec 2026: the second update in a row gave "Dictionary mismatch" on every changed book)
        let dir = tempfile::tempdir().unwrap();
        const SYL: [&str; 16] = ["בר", "את", "של", "ום", "מר", "כה", "לי", "דו", "חנ", "קט", "פס", "תו", "זי", "גל", "עמ", "יש"];
        let words = |seed: u64| -> String {
            let mut x = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let mut out = String::new();
            for i in 0..900 {
                x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let a = (x >> 33) as usize;
                out.push_str(SYL[(a + seed as usize) % 16]);
                out.push_str(SYL[(a >> 4) % 16]);
                out.push(if i % 12 == 11 { '\n' } else { ' ' });
            }
            out
        };
        // version v: books below `upto` are written anew with seed v
        let mk = |name: &str, v: u64, upto: usize| -> std::path::PathBuf {
            let path = dir.path().join(name);
            let mut w = Writer::create(&path, PackMeta { id: "d".into(), name: "d".into(), version: v.to_string(), ..Default::default() }).unwrap();
            for i in 0..80usize {
                let seed = if i < upto { v } else { 0 } * 1000 + i as u64;
                w.add(book(&format!("b{i}"), &format!("ספר {i}"), &["ספרים"], &format!("<h1>ספר {i}</h1>\n{}", words(seed)))).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let dict_of = |p: &std::path::Path| -> Vec<u8> { plain_conn(p).unwrap().query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).unwrap() };
        let (v1, v2, v3) = (mk("v1.okpack", 1, 0), mk("v2.okpack", 2, 30), mk("v3.okpack", 3, 50));
        assert!(dict_of(&v1) != dict_of(&v2) && dict_of(&v2) != dict_of(&v3), "the builds must have dictionaries of their own");
        let (d12, d23) = (dir.path().join("d12.okdelta"), dir.path().join("d23.okdelta"));
        assert_eq!(diff(&v1, &v2, &d12).unwrap(), (30, 50));
        assert_eq!(diff(&v2, &v3, &d23).unwrap(), (50, 30));
        let (a2, a3) = (dir.path().join("a2.okpack"), dir.path().join("a3.okpack"));
        apply_delta(&v1, &d12, &a2).unwrap();
        assert_eq!(dict_of(&a2), dict_of(&v2), "the installed pack gets the published version's dictionary");
        apply_delta(&a2, &d23, &a3).unwrap();
        let (s3, p3) = (a3.to_string_lossy().to_string(), v3.to_string_lossy().to_string());
        for i in 0..80 {
            let w = format!("b{i}");
            assert_eq!(book_text(&s3, w_id_of(&s3, &w)).unwrap(), book_text(&p3, w_id_of(&p3, &w)).unwrap(), "{w}");
        }
        assert!(verify(&s3).unwrap().1.is_empty());
        // an update made before (compressed with the old version's dictionary, and carrying it) still applies:
        // the books kept from the installed pack are compressed again with the update's dictionary
        let old_style = dir.path().join("old.okdelta");
        std::fs::copy(&d23, &old_style).unwrap();
        {
            let c = Connection::open(&old_style).unwrap();
            let (d2, d3) = (dict_of(&v2), dict_of(&v3));
            let mut dec = zstd::bulk::Decompressor::with_dictionary(&d3).unwrap();
            let mut comp = zstd::bulk::Compressor::with_dictionary(LEVEL, &d2).unwrap();
            let rows: Vec<(i64, i64, Vec<u8>)> = c.prepare("SELECT book, n, data FROM chunk").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(|r| r.unwrap()).collect();
            for (b, n, data) in rows {
                let t = dec.decompress(&data, 1 << 24).unwrap();
                c.execute("UPDATE chunk SET data = ?1 WHERE book = ?2 AND n = ?3", params![comp.compress(&t).unwrap(), b, n]).unwrap();
            }
            c.execute("UPDATE dict SET data = ?1 WHERE id = 1", params![d2]).unwrap();
        }
        let a3b = dir.path().join("a3b.okpack");
        apply_delta(&v2, &old_style, &a3b).unwrap();
        let s3b = a3b.to_string_lossy().to_string();
        assert_eq!(book_text(&s3b, w_id_of(&s3b, "b70")).unwrap(), book_text(&p3, w_id_of(&p3, "b70")).unwrap());
        // an installed pack whose books do not read with its dictionary is never "updated": the update fails,
        // and the program downloads the whole version instead
        let broken = dir.path().join("broken.okpack");
        std::fs::copy(&a2, &broken).unwrap();
        Connection::open(&broken).unwrap().execute("UPDATE dict SET data = ?1 WHERE id = 1", params![dict_of(&v1)]).unwrap();
        forget(&broken);
        assert!(apply_delta(&broken, &d23, &dir.path().join("never.okpack")).is_err());
    }

    #[test]
    fn a_long_book_reads_back_whole_across_many_chunks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long.okpack");
        let text = std::iter::once("<h1>ארוך</h1>".to_string()).chain((0..CHUNK * 2 + 37).map(|i| format!("שורה {i}"))).collect::<Vec<_>>().join("\n");
        let mut w = Writer::create(&path, PackMeta { id: "l".into(), name: "ל".into(), ..Default::default() }).unwrap();
        w.add(book("long", "ארוך", &["ספרים"], &text)).unwrap();
        w.finish().unwrap();
        let p = path.to_string_lossy().to_string();
        let id = open(&p).unwrap()["books"][0]["id"].as_i64().unwrap();
        assert_eq!(book_text(&p, id).unwrap(), text);
        assert_eq!(verify(&p).unwrap(), (1, vec![]));
    }

    #[test]
    fn some_lines_of_a_long_book_are_read_by_their_parts_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long.okpack");
        let lines: Vec<String> = std::iter::once("<h1>ארוך</h1>".to_string()).chain((0..CHUNK * 3 + 5).map(|i| format!("שורה {i}"))).collect();
        let mut w = Writer::create(&path, PackMeta { id: "l".into(), name: "ל".into(), ..Default::default() }).unwrap();
        w.add(book("long", "ארוך", &["ספרים"], &lines.join("\n"))).unwrap();
        w.finish().unwrap();
        let p = path.to_string_lossy().to_string();
        let id = open(&p).unwrap()["books"][0]["id"].as_i64().unwrap();
        let want = [CHUNK * 2 + 7, 3, CHUNK, CHUNK * 3 + 5, CHUNK - 1, 3];
        let got = book_some_lines(&p, id, &want, 100).unwrap();
        for w in want {
            assert_eq!(got.lines.get(&w), Some(&lines[w]), "line {w}");
        }
        assert_eq!(got.lines.len(), 5);
        // the opening: as far as the letters asked for, when no line of its part is asked for
        assert!(got.head.starts_with("<h1>ארוך</h1>\nשורה 0"));
        let far = book_some_lines(&p, id, &[CHUNK * 2 + 7], 100).unwrap();
        assert_eq!(far.lines.get(&(CHUNK * 2 + 7)), Some(&lines[CHUNK * 2 + 7]));
        assert!(far.head.starts_with("<h1>ארוך</h1>\nשורה 0") && far.head.chars().count() >= 100 && far.head.len() < 2000, "{}", far.head.len());
        // a line past the end is not there; a book that is not there is an error
        assert!(book_some_lines(&p, id, &[CHUNK * 9], 0).unwrap().lines.is_empty());
        assert!(book_some_lines(&p, id + 99, &[0], 0).is_err());
    }

    #[test]
    fn where_packs_meet_without_an_order_the_folders_of_the_eras_come_last_in_their_order() {
        let dir = tempfile::tempdir().unwrap();
        let mk = |name: &str, folders: &[&str]| {
            let path = dir.path().join(format!("{name}.okpack"));
            let mut w = Writer::create(&path, PackMeta { id: name.into(), name: name.into(), ..Default::default() }).unwrap();
            for f in folders {
                w.add(book(&format!("{name}/{f}"), "ספר", &["תוספתא", f], "טקסט")).unwrap();
            }
            w.finish().unwrap();
            path.to_string_lossy().to_string()
        };
        let a = mk("a", &["דפוס וילנא", "מהדורת ליברמן"]);
        let b = mk("b", &["מחברי זמננו", "אחרונים", "נוסח אחר"]);
        let cat = catalog(&[a, b]).unwrap();
        let mut kids: Vec<(i64, String)> = cat["cats"].as_array().unwrap().iter().filter(|c| c["path"].as_array().unwrap().len() == 2).map(|c| (c["ord"].as_i64().unwrap(), c["path"][1].as_str().unwrap().to_string())).collect();
        kids.sort();
        let names: Vec<&str> = kids.iter().map(|k| k.1.as_str()).collect();
        assert_eq!(names, ["דפוס וילנא", "מהדורת ליברמן", "נוסח אחר", "אחרונים", "מחברי זמננו"]);
    }

    #[test]
    fn another_text_of_a_free_pack_comes_before_the_ordered_packs_era_folders() {
        let dir = tempfile::tempdir().unwrap();
        let mk = |name: &str, folders: &[(&str, i64)], ordered: bool| {
            let path = dir.path().join(format!("{name}.okpack"));
            let mut w = Writer::create(&path, PackMeta { id: name.into(), name: name.into(), ..Default::default() }).unwrap();
            for (f, o) in folders {
                w.add(book(&format!("{name}/{f}"), "ספר", &["משנה", f], "טקסט")).unwrap();
                if ordered {
                    w.category_order(&["משנה".to_string(), f.to_string()], *o);
                }
            }
            w.finish().unwrap();
            if ordered {
                let c = Connection::open(&path).unwrap();
                c.execute("INSERT OR REPLACE INTO pack (key, value) VALUES ('cat_flags', '[]')", []).unwrap();
            }
            path.to_string_lossy().to_string()
        };
        let open_p = mk("open", &[("סדר זרעים", 127010), ("סדר טהרות", 127015), ("ראשונים", 127016), ("אחרונים", 127017), ("מחברי זמננו", 127018)], true);
        let free_p = mk("free", &[("משנה נוסח הדפוסים", 0), ("משנה כתב יד קאופמן", 0), ("אחרונים", 0), ("תנאים", 0)], false);
        let cat = catalog(&[open_p, free_p]).unwrap();
        let mut kids: Vec<(i64, String)> = cat["cats"].as_array().unwrap().iter().filter(|c| c["path"].as_array().unwrap().len() == 2).map(|c| (c["ord"].as_i64().unwrap(), c["path"][1].as_str().unwrap().to_string())).collect();
        kids.sort();
        let names: Vec<&str> = kids.iter().map(|k| k.1.as_str()).collect();
        assert_eq!(names, ["סדר זרעים", "סדר טהרות", "משנה כתב יד קאופמן", "משנה נוסח הדפוסים", "ראשונים", "אחרונים", "מחברי זמננו", "תנאים"]);
    }

    #[test]
    fn the_higher_priority_pack_wins_the_same_work() {
        let dir = tempfile::tempdir().unwrap();
        let mk = |name: &str, prio: i64, text: &str, extra: bool| {
            let path = dir.path().join(format!("{name}.okpack"));
            let mut w = Writer::create(&path, PackMeta { id: name.into(), name: name.into(), priority: prio, ..Default::default() }).unwrap();
            w.add(book("tanakh/bereshit", "בראשית", &["תנך"], text)).unwrap();
            if extra {
                w.add(book("private/kuntres", "קונטרס", &["תנך"], "חידוש")).unwrap();
            }
            w.finish().unwrap();
            path.to_string_lossy().to_string()
        };
        let open_p = mk("open", 10, "נוסח רגיל", false);
        let private_p = mk("private", 50, "נוסח מדויק", true);
        let cat = catalog(&[private_p.clone(), open_p.clone()]).unwrap();
        let books = cat["books"].as_array().unwrap();
        assert_eq!(books.len(), 2);
        let b = books.iter().find(|b| b["work"] == "tanakh/bereshit").unwrap();
        let pack = &cat["packs"][b["pack"].as_u64().unwrap() as usize];
        assert_eq!(pack["meta"]["id"], "private");
        assert_eq!(book_text(pack["path"].as_str().unwrap(), b["id"].as_i64().unwrap()).unwrap(), "נוסח מדויק");
        assert_eq!(b["alts"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_pack_of_some_books_keeps_their_works_and_wins_over_the_pack_they_came_from() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("o.okpack");
        let mut w = Writer::create(&src, PackMeta { id: "otzaria".into(), name: "אוצריא".into(), priority: 10, ..Default::default() }).unwrap();
        w.add(book("o:תנ״ך/תורה/בראשית", "בראשית", &["תנ״ך", "תורה"], "<h1>בראשית</h1>\nבראשית ברא")).unwrap();
        w.add(book("o:תנ״ך/ראשונים/רש״י על בראשית", "רש״י על בראשית", &["תנ״ך", "ראשונים"], "<h1>רש״י</h1>\nבראשית - פירוש")).unwrap();
        w.finish().unwrap();
        let out = dir.path().join("e.okpack");
        let set = vec![("id".to_string(), "eshkolot".to_string()), ("name".to_string(), "אשכולות".to_string()), ("priority".to_string(), "30".to_string()), ("export".to_string(), "no".to_string())];
        let n = subset(&src, &out, |w| w.ends_with("/תורה/בראשית"), &set).unwrap();
        assert_eq!(n, 1);
        let o = out.to_string_lossy().to_string();
        let info = open(&o).unwrap();
        assert_eq!(info["meta"]["id"], "eshkolot");
        assert_eq!(info["meta"]["export"], "no");
        assert_eq!(version_info(&out).unwrap().export.as_deref(), Some("no"));
        // only the kept book, and only the folders that hold it
        let titles: Vec<&str> = info["books"].as_array().unwrap().iter().map(|b| b["title"].as_str().unwrap()).collect();
        assert_eq!(titles, vec!["בראשית"]);
        let cat = catalog(&[src.to_string_lossy().to_string(), o.clone()]).unwrap();
        assert!(cat["cats"].as_array().unwrap().iter().any(|c| c["path"] == json!(["תנ״ך", "ראשונים"])));
        let b = cat["books"].as_array().unwrap().iter().find(|b| b["title"] == "בראשית").unwrap();
        assert_eq!(cat["packs"][b["pack"].as_u64().unwrap() as usize]["meta"]["id"], "eshkolot");
        // the source pack is untouched, and the new one reads back whole
        assert_eq!(open(&src.to_string_lossy()).unwrap()["books"].as_array().unwrap().len(), 2);
        assert!(verify(&o).unwrap().1.is_empty());
    }

    #[test]
    fn an_update_carries_only_what_changed_and_rebuilds_the_new_version() {
        let dir = tempfile::tempdir().unwrap();
        let mk = |file: &str, version: &str, books: &[(&str, &str, &[&str], &str)]| {
            let path = dir.path().join(file);
            let mut w = Writer::create(&path, PackMeta { id: "open".into(), name: "x".into(), priority: 10, version: version.into(), ..Default::default() }).unwrap();
            for (work, title, cat, text) in books {
                w.add(book(work, title, cat, text)).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let long: String = (0..300).map(|i| format!("שורה {i} של ספר ארוך")).collect::<Vec<_>>().join("\n");
        let v1 = mk("v1.okpack", "1", &[("a", "א", &["תנך"], "<h1>א</h1>\nישן"), ("b", "ב", &["משנה"], &long), ("c", "ג", &["משנה"], "יוסר")]);
        let v2 = mk("v2.okpack", "2", &[("a", "א", &["תנך"], "<h1>א</h1>\nחדש"), ("b", "ב", &["משנה"], &long), ("d", "ד", &["תנך"], "נוסף")]);
        set_key(&v2, "update_token", "tok").unwrap();
        let delta = dir.path().join("v1-v2.okdelta");
        assert_eq!(diff(&v1, &v2, &delta).unwrap(), (2, 1));
        let out = dir.path().join("v2-built.okpack");
        apply_delta(&v1, &delta, &out).unwrap();
        let o = out.to_string_lossy().to_string();
        let info = open(&o).unwrap();
        assert_eq!(info["meta"]["version"], "2");
        // the new version's own keys come with the update
        assert_eq!(info["meta"]["update_token"], "tok");
        let titles: Vec<&str> = info["books"].as_array().unwrap().iter().map(|b| b["title"].as_str().unwrap()).collect();
        assert_eq!(titles, vec!["א", "ב", "ד"]);
        for b in info["books"].as_array().unwrap() {
            let want = match b["work"].as_str().unwrap() {
                "a" => "<h1>א</h1>\nחדש".to_string(),
                "b" => long.clone(),
                _ => "נוסף".to_string(),
            };
            assert_eq!(book_text(&o, b["id"].as_i64().unwrap()).unwrap(), want);
        }
        assert_eq!(version_info(&out).unwrap().books_hash, version_info(&v2).unwrap().books_hash);
        // an update does not apply to a different version
        assert!(apply_delta(&v2, &delta, &dir.path().join("bad.okpack")).is_err());
    }

    #[test]
    fn an_otzaria_database_becomes_a_pack_with_its_order() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("seforim.db");
        {
            let c = Connection::open(&db).unwrap();
            c.execute_batch(
                "CREATE TABLE category (id INTEGER PRIMARY KEY, parentId INTEGER, title TEXT, orderIndex INTEGER);
                 CREATE TABLE book (id INTEGER PRIMARY KEY, title TEXT, categoryId INTEGER, totalLines INTEGER, orderIndex INTEGER, fileType TEXT);
                 CREATE TABLE line (id INTEGER PRIMARY KEY, bookId INTEGER, lineIndex INTEGER, content TEXT);
                 INSERT INTO category VALUES (1, NULL, 'תנך', 2), (2, NULL, 'משנה', 1), (3, 1, 'תורה', 1);
                 INSERT INTO book VALUES (1, 'ברכות', 2, 2, 1, 'txt'), (2, 'בראשית', 3, 3, 2, 'txt'), (3, 'ספר סרוק', 2, 0, 3, 'pdf');
                 INSERT INTO line VALUES (1, 1, 0, '<h1>ברכות</h1>'), (2, 1, 1, 'מאימתי'), (3, 2, 0, '<h1>בראשית</h1>'), (4, 2, 1, '<h2>פרק א</h2>'), (5, 2, 2, 'בראשית ברא');
                 ALTER TABLE line ADD COLUMN heRef TEXT;
                 UPDATE line SET heRef = 'בראשית א:א' WHERE id = 5;
                 CREATE TABLE connection_type (id INTEGER PRIMARY KEY, name TEXT);
                 INSERT INTO connection_type VALUES (1, 'COMMENTARY'), (4, 'REFERENCE');
                 CREATE TABLE link (id INTEGER PRIMARY KEY, sourceBookId INTEGER, targetBookId INTEGER, sourceLineId INTEGER, targetLineId INTEGER, targetLineIndex INTEGER, connectionTypeId INTEGER, baseProvenance INTEGER);
                 INSERT INTO link VALUES (10, 1, 2, 2, 5, 2, 1, 2), (11, 1, 2, 1, 4, 1, 4, 0);
                 CREATE TABLE link_anchor (linkId INTEGER, side INTEGER, charStart INTEGER, charEnd INTEGER, label TEXT);
                 INSERT INTO link_anchor VALUES (10, 0, 3, 7, 'א');
                 CREATE TABLE link_range (linkId INTEGER, side INTEGER, endLineId INTEGER, endLineIndex INTEGER);
                 INSERT INTO link_range VALUES (10, 1, 5, 2);
                 CREATE TABLE book_base_text (bookId INTEGER, baseBookId INTEGER);
                 INSERT INTO book_base_text VALUES (1, 2);
                 CREATE TABLE book_acronym (bookId INTEGER, term TEXT);
                 INSERT INTO book_acronym VALUES (2, 'ברא');
                 CREATE TABLE book_alias_rule (id INTEGER PRIMARY KEY, kind TEXT, pattern TEXT, replacement TEXT);
                 INSERT INTO book_alias_rule VALUES (1, 'section', 'בבא קמא', 'בק');
                 CREATE TABLE line_dh (bookId INTEGER, dhText TEXT, lineIndex INTEGER, dhDisplay TEXT);
                 INSERT INTO line_dh VALUES (1, 'מאימתי', 1, 'מאימתי');
                 CREATE TABLE book_version (id INTEGER PRIMARY KEY, bookId INTEGER, versionTitle TEXT, heVersionTitle TEXT, versionSource TEXT, priority REAL, license TEXT, versionNotes TEXT, heVersionNotes TEXT, hasContent INTEGER);
                 INSERT INTO book_version VALUES (7, 2, 'Text Only', 'טקסט בלבד', 'tanach.us', 1.0, 'Public Domain', NULL, NULL, 1), (8, 2, 'Empty', NULL, NULL, NULL, NULL, NULL, NULL, 0);
                 CREATE TABLE version_line (versionId INTEGER, lineId INTEGER, content TEXT);
                 INSERT INTO version_line VALUES (7, 5, 'בראשית ברא'), (7, 3, 'בראשית');",
            )
            .unwrap();
        }
        let out = dir.path().join("o.okpack");
        let (n, skipped) = build_from_otzaria_db(&db, &out, PackMeta { id: "otzaria".into(), ..Default::default() }, "otzaria", "אוצריא", "", HashSet::new()).unwrap();
        assert_eq!(n, 2);
        assert_eq!(skipped.len(), 1);
        let o = out.to_string_lossy().to_string();
        let cat = catalog(std::slice::from_ref(&o)).unwrap();
        let ord = |p: Value| cat["cats"].as_array().unwrap().iter().find(|c| c["path"] == p).unwrap()["ord"].as_i64().unwrap();
        assert!(ord(json!(["משנה"])) < ord(json!(["תנך"])));
        let b = cat["books"].as_array().unwrap().iter().find(|b| b["title"] == "בראשית").unwrap().clone();
        assert_eq!(b["work"], "otzaria:תנך/תורה/בראשית");
        let bid = b["id"].as_i64().unwrap();
        assert_eq!(book_text(&o, bid).unwrap(), "<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא");
        // what the database says about the book, its links, its relations and its own references
        assert_eq!(book_meta(&o, bid).unwrap()["acronyms"], json!(["ברא"]));
        let berakhot = cat["books"].as_array().unwrap().iter().find(|b| b["title"] == "ברכות").unwrap()["id"].as_i64().unwrap();
        let l = book_links(&o, bid).unwrap();
        assert_eq!(l["from"], json!([]));
        let to = l["to"].as_array().unwrap();
        assert_eq!(to.len(), 2);
        let com = to.iter().find(|x| x["kind"] == "commentary").unwrap();
        assert_eq!(com["book"], berakhot);
        assert_eq!(com["rows"], json!([[1, null, 2, 2, {"a": [[0, 3, 7, "א"]], "p": 2}]]));
        assert_eq!(to.iter().find(|x| x["kind"] == "reference").unwrap()["rows"], json!([[0, null, 1, null, 0]]));
        assert_eq!(link_pairs(&o).unwrap().as_array().unwrap().len(), 2);
        assert_eq!(relations(&o).unwrap(), json!([[berakhot, "base", bid, 0]]));
        assert_eq!(book_extra(&o, bid, "refs").unwrap(), json!(["", "", "בראשית א:א"]));
        assert_eq!(book_extra(&o, berakhot, "refs").unwrap(), Value::Null);
        assert_eq!(book_extra(&o, berakhot, "dh").unwrap(), json!([[1, "מאימתי", "מאימתי"]]));
        let vs = book_extra(&o, bid, "versions").unwrap();
        assert_eq!(vs.as_array().unwrap().len(), 1);
        assert_eq!(vs[0]["title"], "טקסט בלבד");
        assert_eq!(book_extra(&o, bid, "version:0").unwrap(), json!(["בראשית", "", "בראשית ברא"]));
        assert_eq!(open(&o).unwrap()["meta"]["alias_rules"], json!(r#"[["section","בבא קמא","בק"]]"#));
        assert!(open(&o).unwrap()["meta"]["credits"].as_str().unwrap().contains("פרויקט אוצריא"));
        assert_eq!(verify(&o).unwrap().1.len(), 0);
    }

    #[test]
    fn an_update_keeps_links_that_did_not_change_and_carries_those_that_did() {
        let dir = tempfile::tempdir().unwrap();
        let mk = |file: &str, v: &str, link_rows: Value, note: &str| {
            let path = dir.path().join(file);
            let mut w = Writer::create(&path, PackMeta { id: "o".into(), version: v.into(), ..Default::default() }).unwrap();
            w.add(book("a", "א", &["ספרים"], "<h1>א</h1>\nשורה")).unwrap();
            w.add(book("b", "ב", &["ספרים"], "<h1>ב</h1>\nפירוש")).unwrap();
            w.add(book("c", "ג", &["ספרים"], "<h1>ג</h1>\nעוד")).unwrap();
            w.flush().unwrap();
            let (a, b, c) = (w.book_id("a").unwrap(), w.book_id("b").unwrap(), w.book_id("c").unwrap());
            w.add_links(b, a, "commentary", &json!([[1, null, 1, null, 0]])).unwrap();
            w.add_links(c, a, "reference", &link_rows).unwrap();
            w.add_relation(b, "base", a, 0).unwrap();
            w.add_extra(a, "notes", &json!([[1, 1, 0, 1, note]])).unwrap();
            w.finish().unwrap();
            path
        };
        let v1 = mk("v1.okpack", "1", json!([[0, null, 0, null, 0]]), "הערה");
        let v2 = mk("v2.okpack", "2", json!([[1, null, 1, null, 0]]), "הערה מתוקנת");
        let delta = dir.path().join("d.okdelta");
        diff(&v1, &v2, &delta).unwrap();
        {
            // only the changed link pair and extra carry data
            let c = Connection::open(&delta).unwrap();
            let with_data: i64 = c.query_row("SELECT count(*) FROM link_pair WHERE data IS NOT NULL", [], |r| r.get(0)).unwrap();
            let without: i64 = c.query_row("SELECT count(*) FROM link_pair WHERE data IS NULL", [], |r| r.get(0)).unwrap();
            assert_eq!((with_data, without), (1, 1));
        }
        let out = dir.path().join("v2b.okpack");
        apply_delta(&v1, &delta, &out).unwrap();
        let o = out.to_string_lossy().to_string();
        assert_eq!(version_info(&out).unwrap().books_hash, version_info(&v2).unwrap().books_hash);
        let a = open(&o).unwrap()["books"].as_array().unwrap().iter().find(|b| b["work"] == "a").unwrap()["id"].as_i64().unwrap();
        let l = book_links(&o, a).unwrap();
        assert_eq!(l["to"].as_array().unwrap().iter().find(|x| x["kind"] == "reference").unwrap()["rows"], json!([[1, null, 1, null, 0]]));
        assert_eq!(l["to"].as_array().unwrap().iter().find(|x| x["kind"] == "commentary").unwrap()["rows"], json!([[1, null, 1, null, 0]]));
        assert_eq!(book_extra(&o, a, "notes").unwrap(), json!([[1, 1, 0, 1, "הערה מתוקנת"]]));
        assert_eq!(relations(&o).unwrap().as_array().unwrap().len(), 1);
        // a change in the links alone changes the fingerprint, so an update is offered
        assert_ne!(version_info(&v1).unwrap().books_hash, version_info(&v2).unwrap().books_hash);
    }

    #[test]
    fn otzaria_folders_become_a_pack() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("אוצריא");
        std::fs::create_dir_all(books.join("תנך").join("תורה")).unwrap();
        std::fs::create_dir_all(books.join("משנה")).unwrap();
        std::fs::write(books.join("תנך").join("תורה").join("בראשית.txt"), "\u{feff}<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא\n").unwrap();
        std::fs::write(books.join("משנה").join("ברכות.txt"), "<h1>ברכות</h1>\nמאימתי\n").unwrap();
        let md = dir.path().join("metadata.json");
        std::fs::write(&md, r#"[{"title":"תנך","order":1},{"title":"משנה","order":2},{"title":"בראשית","author":"משה רבנו","order":1}]"#).unwrap();
        let out = dir.path().join("o.okpack");
        let n = build_from_otzaria(&OtzariaSource { books, metadata: Some(md), work_prefix: "otz".into(), source: "test".into(), license: "test".into() }, &out, PackMeta { id: "o".into(), ..Default::default() }).unwrap();
        assert_eq!(n, 2);
        let info = open(&out.to_string_lossy()).unwrap();
        let b = info["books"].as_array().unwrap().iter().find(|b| b["title"] == "בראשית").unwrap().clone();
        assert_eq!(b["work"], "otz:תנך/תורה/בראשית");
        assert_eq!(b["authors"], json!(["משה רבנו"]));
        assert_eq!(book_text(&out.to_string_lossy(), b["id"].as_i64().unwrap()).unwrap(), "<h1>בראשית</h1>\n<h2>פרק א</h2>\nבראשית ברא");
    }

    #[test]
    fn an_order_file_orders_its_folder_and_is_not_a_book() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("ספרים");
        for c in ["תנך", "משנה", "הלכה"] {
            std::fs::create_dir_all(books.join(c)).unwrap();
            std::fs::write(books.join(c).join(format!("ספר {c}.txt")), "<h1>ספר</h1>\nשורה\n").unwrap();
        }
        std::fs::write(books.join("משנה").join("א.txt"), "שורה\n").unwrap();
        std::fs::write(books.join("סדר.txt"), "\u{feff}משנה\nתנך\n").unwrap();
        std::fs::write(books.join("משנה").join("סדר.txt"), "א\nספר משנה\n").unwrap();
        let out = dir.path().join("o.okpack");
        let n = build_from_otzaria(&OtzariaSource { books, metadata: None, work_prefix: "x".into(), source: "t".into(), license: "t".into() }, &out, PackMeta { id: "o".into(), ..Default::default() }).unwrap();
        assert_eq!(n, 4);
        let info = open(&out.to_string_lossy()).unwrap();
        assert!(info["books"].as_array().unwrap().iter().all(|b| b["title"] != "סדר"));
        let ord = |list: &str, t: &str| info[list].as_array().unwrap().iter().find(|x| x["title"] == t).unwrap()["ord"].as_i64().unwrap();
        // by the list: משנה, then תנך, then what the list leaves out
        assert!(ord("cats", "משנה") < ord("cats", "תנך") && ord("cats", "תנך") < ord("cats", "הלכה"));
        assert!(ord("books", "א") < ord("books", "ספר משנה"));
    }

    #[test]
    fn separate_notes_go_into_their_book_and_folder_links_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("ספרים");
        let f = books.join("הלכה");
        std::fs::create_dir_all(f.join("links")).unwrap();
        std::fs::write(f.join("ספר.txt"), "<h1>ספר</h1>\nשורה<sup>א</sup>\nשורה<sup>ב</sup>\n").unwrap();
        std::fs::write(f.join("הערות על ספר.txt"), "<sup>א</sup> הערה א\n<sup>ב</sup> הערה ב\n").unwrap();
        std::fs::write(f.join("פירוש על ספר.txt"), "<h1>פירוש</h1>\nדבור\n").unwrap();
        std::fs::write(
            f.join("links").join("פירוש על ספר_links.json"),
            r#"[{"line_index_1":2,"line_index_2":3,"path_2":"ספר.txt","Conection Type":"commentary"},{"line_index_1":2,"line_index_2":1,"path_2":"בראשית.txt","Conection Type":"source"}]"#,
        )
        .unwrap();
        let out = dir.path().join("o.okpack");
        let n = build_from_otzaria(&OtzariaSource { books, metadata: None, work_prefix: "x".into(), source: "t".into(), license: "t".into() }, &out, PackMeta { id: "o".into(), ..Default::default() }).unwrap();
        assert_eq!(n, 2);
        let p = out.to_string_lossy().to_string();
        let info = open(&p).unwrap();
        let id = |t: &str| info["books"].as_array().unwrap().iter().find(|b| b["title"] == t).unwrap()["id"].as_i64().unwrap();
        assert_eq!(book_lines(&p, id("ספר")).unwrap()[2], "שורה<sup class=\"footnote-marker\">ב</sup><i class=\"footnote\">הערה ב</i>");
        let l = book_links(&p, id("פירוש על ספר")).unwrap();
        assert_eq!(l["from"][0]["kind"], "commentary");
        assert_eq!(l["from"][0]["rows"][0][0], 1);
        assert_eq!(l["from"][0]["rows"][0][2], 2);
        assert_eq!(l["from"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_correction_rewrites_a_book_and_its_links_follow() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("ספרים");
        let f = books.join("הלכה");
        std::fs::create_dir_all(&f).unwrap();
        std::fs::write(f.join("ספר.txt"), "<h1>ספר</h1>\nא\nב\nג\n").unwrap();
        std::fs::write(f.join("פירוש על ספר.txt"), "<h1>פירוש</h1>\nעל ג\n").unwrap();
        std::fs::write(f.join("פירוש על ספר_links.json"), r#"[{"line_index_1":2,"line_index_2":4,"path_2":"ספר.txt","Conection Type":"commentary"}]"#).unwrap();
        let out = dir.path().join("o.okpack");
        build_from_otzaria(&OtzariaSource { books, metadata: None, work_prefix: "x".into(), source: "t".into(), license: "t".into() }, &out, PackMeta { id: "o".into(), ..Default::default() }).unwrap();
        let before = version_info(&out).unwrap().books_hash;
        let fixes = dir.path().join("fixes");
        std::fs::create_dir_all(&fixes).unwrap();
        std::fs::write(fixes.join("a.json"), r#"{"work":"x:הלכה/ספר","edits":[{"at":3,"old":["ג"],"new":["<h2>פרק ב</h2>","ג"]}]}"#).unwrap();
        std::fs::write(fixes.join("b.json"), r#"[{"work":"x:הלכה/ספר","edits":[{"at":9,"old":["אין כזה"],"new":["x"]}]},{"work":"x:אין/כזה","edits":[]}]"#).unwrap();
        let r = crate::fixes::apply_dir(&out, &fixes).unwrap();
        assert_eq!(r["applied"], 1);
        assert_eq!(r["failed"].as_array().unwrap().len(), 1);
        assert_eq!(r["missing"].as_array().unwrap().len(), 1);
        let p = out.to_string_lossy().to_string();
        let info = open(&p).unwrap();
        let id = |t: &str| info["books"].as_array().unwrap().iter().find(|b| b["title"] == t).unwrap()["id"].as_i64().unwrap();
        assert_eq!(book_lines(&p, id("ספר")).unwrap()[3], "<h2>פרק ב</h2>");
        assert_eq!(book_links(&p, id("פירוש על ספר")).unwrap()["from"][0]["rows"][0][2], 4);
        assert_eq!(verify(&p).unwrap().1.len(), 0);
        assert_ne!(version_info(&out).unwrap().books_hash, before);

        // a book taken out, with the links that pointed at it; a removal whose book changed stays
        let (_, h) = book_by_work(&p, "x:הלכה/ספר").unwrap().unwrap();
        let rm = dir.path().join("rm");
        std::fs::create_dir_all(&rm).unwrap();
        std::fs::write(rm.join("a.json"), serde_json::to_string(&crate::fixes::remove_for(&p, "x:הלכה/ספר", "copy").unwrap()).unwrap()).unwrap();
        std::fs::write(rm.join("b.json"), r#"{"work":"x:הלכה/פירוש על ספר","source_hash":"old","remove":true}"#).unwrap();
        let r = crate::fixes::apply_dir(&out, &rm).unwrap();
        assert_eq!((r["removed"].as_i64(), r["failed"].as_array().unwrap().len()), (Some(1), 1));
        assert!(book_by_work(&p, "x:הלכה/ספר").unwrap().is_none());
        assert!(!h.is_empty());
        let info = open(&p).unwrap();
        assert_eq!(info["books"].as_array().unwrap().len(), 1);
        assert_eq!(book_links(&p, id("פירוש על ספר")).unwrap()["from"].as_array().map_or(0, |a| a.len()), 0);
        assert_eq!(verify(&p).unwrap().1.len(), 0);
    }

    #[test]
    fn a_book_of_several_works_is_split_and_its_links_follow() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("ספרים");
        let f = books.join("בבלי");
        std::fs::create_dir_all(&f).unwrap();
        std::fs::write(f.join("מרדכי על הש״ס.txt"), "<h1>מרדכי על הש״ס</h1>\nרבי מרדכי\n<h2>מרדכי על ברכות</h2>\n<h3>דף ב</h3>\nא\n<h2>מרדכי על שבת</h2>\n<h3>דף ג</h3>\nב\nג\n").unwrap();
        std::fs::write(f.join("ספר.txt"), "<h1>ספר</h1>\nש\n").unwrap();
        std::fs::write(f.join("ספר_links.json"), r#"[{"line_index_1":2,"line_index_2":9,"path_2":"מרדכי על הש״ס.txt","Conection Type":"commentary"}]"#).unwrap();
        let out = dir.path().join("o.okpack");
        build_from_otzaria(&OtzariaSource { books, metadata: None, work_prefix: "x".into(), source: "t".into(), license: "t".into() }, &out, PackMeta { id: "o".into(), ..Default::default() }).unwrap();
        let fixes = dir.path().join("fixes");
        std::fs::create_dir_all(&fixes).unwrap();
        std::fs::write(fixes.join("a.json"), r#"[{"work":"x:בבלי/מרדכי על הש״ס","split":{"titles":{"מרדכי על שבת":"מרדכי שבת"}}},{"work":"x:בבלי/ספר","split":{}}]"#).unwrap();
        std::fs::write(fixes.join("b.json"), r#"{"work":"x:בבלי/מרדכי על ברכות","edits":[{"at":3,"old":["א"],"new":["א מתוקן"]}]}"#).unwrap();
        let r = crate::fixes::apply_dir(&out, &fixes).unwrap();
        assert_eq!(r["split"][0]["parts"], json!([["x:בבלי/מרדכי על ברכות", "מרדכי על ברכות"], ["x:בבלי/מרדכי שבת", "מרדכי שבת"]]));
        assert_eq!(r["failed"].as_array().unwrap().len(), 1, "a book with no such headings is reported");
        assert_eq!(r["applied"], 1, "a correction names a part");
        let p = out.to_string_lossy().to_string();
        assert!(book_by_work(&p, "x:בבלי/מרדכי על הש״ס").unwrap().is_none());
        let (b, _) = book_by_work(&p, "x:בבלי/מרדכי על ברכות").unwrap().unwrap();
        assert_eq!(book_lines(&p, b).unwrap(), ["<h1>מרדכי על ברכות</h1>", "רבי מרדכי", "<h2>דף ב</h2>", "א מתוקן"]);
        let (s, _) = book_by_work(&p, "x:בבלי/מרדכי שבת").unwrap().unwrap();
        assert_eq!(book_lines(&p, s).unwrap(), ["<h1>מרדכי שבת</h1>", "רבי מרדכי", "<h2>דף ג</h2>", "ב", "ג"]);
        // the link to the old book's line 9 ("ג") is now to the second part's line 4
        let (k, _) = book_by_work(&p, "x:בבלי/ספר").unwrap().unwrap();
        let l = book_links(&p, k).unwrap();
        assert_eq!(l["from"].as_array().unwrap().len(), 1);
        assert_eq!(l["from"][0]["rows"][0][2], 4);
        assert_eq!(verify(&p).unwrap().1.len(), 0);
    }

    #[test]
    fn a_book_of_long_lines_is_divided_and_every_passage_goes_to_its_paragraph() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("ספרים");
        let f = books.join("טור");
        std::fs::create_dir_all(&f).unwrap();
        let seif = |n: &str| format!("<b data-seif=\"true\">[סעיף {n}]</b>");
        let by = |n: u32| format!("<i data-commentator=\"BY\" data-order=\"{n}.1\"></i>");
        // siman א: three paragraphs, with a mark of the commentary before the second one; siman ב of the other part
        let siman = format!("{} דין ראשון של הסימן הזה כאן: {}{} דין שני של הסימן הזה כאן: {} דין שלישי והוא האחרון שבסימן{}", seif("א"), by(1), seif("ב"), seif("ג"), by(3));
        std::fs::write(f.join("טור.txt"), format!("<h1>טור</h1>\nהמחבר\n<h2>אורח</h2>\n<h3>סימן א</h3>\n{siman}\n<h2>יורה</h2>\n<h3>סימן א</h3>\nדין אחר לגמרי של היורה\n")).unwrap();
        // the commentary: passage א by the link's letter, ב by its opening words, ג by its mark; in its text a mark of the third book
        let note = "<i data-commentator=\"DM\" data-order=\"1\"></i>";
        std::fs::write(
            f.join("בית.txt"),
            format!("<h1>בית</h1>\nהמחבר\n<h2>אורח</h2>\n<h3>סימן א</h3>\n<h4>סעיף קטן א</h4>\nעל השני\n<h4>סעיף קטן ב</h4>\n<b>דין שלישי והוא האחרון</b> פירוש\n<h4>סעיף קטן ג</h4>\nסוף {note}\n<h2>יורה</h2>\n<h3>סימן א</h3>\n<h4>סעיף קטן א</h4>\nעל היורה\n"),
        )
        .unwrap();
        std::fs::write(f.join("דרכי.txt"), "<h1>דרכי</h1>\nהמחבר\n<h2>אורח</h2>\n<h3>סימן א</h3>\n<h4>סעיף קטן א</h4>\nואני אומר\n<h2>יורה</h2>\n<h3>סימן א</h3>\n<h4>סעיף קטן א</h4>\nועוד\n").unwrap();
        // the links of the source: one with the letter, and one to another siman
        std::fs::write(f.join("טור_links.json"), r#"[{"line_index_1":5,"line_index_2":6,"path_2":"בית.txt","Conection Type":"commentary"},{"line_index_1":5,"line_index_2":14,"path_2":"בית.txt","Conection Type":"commentary"},{"line_index_1":5,"line_index_2":6,"path_2":"דרכי.txt","Conection Type":"commentary"}]"#).unwrap();
        let out = dir.path().join("o.okpack");
        build_from_otzaria(&OtzariaSource { books, metadata: None, work_prefix: "x".into(), source: "t".into(), license: "t".into() }, &out, PackMeta { id: "o".into(), ..Default::default() }).unwrap();
        let p = out.to_string_lossy().to_string();
        let old = {
            let (t, _) = book_by_work(&p, "x:טור/טור").unwrap().unwrap();
            let (b, _) = book_by_work(&p, "x:טור/בית").unwrap().unwrap();
            let c = Connection::open(&out).unwrap();
            // the letter: inside the second paragraph
            let at = plain(&siman).chars().count() * 2 / 5;
            let (n, h, z) = zip_links(&json!([[4, null, 5, null, {"a": [[0, at, at + 3, "א"]]}], [4, null, 13, null, 0]])).unwrap();
            c.execute("UPDATE link_pair SET n = ?1, hash = ?2, data = ?3 WHERE from_book = ?4 AND to_book = ?5", params![n, h, z, t, b]).unwrap();
            c.execute("UPDATE book SET meta = '{\"description\":\"תיאור\"}' WHERE id = ?1", params![t]).unwrap();
            let (_, _, z) = zip_links(&json!([{"key": "Topic", "title": "נושאים", "entries": [[0, "אורח", null], [1, "הלכות א", 4], [0, "יורה", null], [1, "הלכות ב", 7]]}])).unwrap();
            c.execute("INSERT INTO book_extra (book, key, hash, data) VALUES (?1, 'alt_toc', 'h', ?2)", params![t, z]).unwrap();
            drop(c);
            forget(&out);
            book_lines(&p, t).unwrap()
        };
        let fixes = dir.path().join("fixes");
        std::fs::create_dir_all(&fixes).unwrap();
        let split = json!({"titles": {"אורח": "טור, אורח", "יורה": "טור, יורה"}});
        let all = json!([
            {"work": "x:טור/טור", "divide": {"mark": "data-seif", "commentaries": {"x:טור/בית": ["BY"], "x:טור/דרכי": ["DM"]}}, "split": split},
            {"work": "x:טור/בית", "split": {"titles": {"אורח": "בית, אורח", "יורה": "בית, יורה"}}},
        ]);
        std::fs::write(fixes.join("a.json"), all.to_string()).unwrap();
        let r = crate::fixes::apply_dir(&out, &fixes).unwrap();
        assert_eq!(r["failed"], json!([]));
        let told = &r["divided"][0]["told"];
        assert_eq!(told["paragraphs"], 2);
        let b = &told["commentaries"]["x:טור/בית"];
        assert_eq!((&b["letter"], &b["words"], &b["mark"], &b["other_siman"], &b["new"]), (&json!(1), &json!(1), &json!(1), &json!(1), &json!(3)), "{b}");
        assert_eq!(told["commentaries"]["x:טור/דרכי"]["through"], 1, "{told}");
        // the text is the very text, in three paragraphs
        let (t, _) = book_by_work(&p, "x:טור/טור, אורח").unwrap().unwrap();
        let lines = book_lines(&p, t).unwrap();
        assert_eq!(lines.len(), 6);
        assert_eq!(lines[3..].concat().replace(' ', ""), old[4].replace(' ', ""));
        assert!(lines[4].starts_with(&by(1)), "the mark before a paragraph goes with it: {}", lines[4]);
        // each passage on its paragraph
        let c = Connection::open(&out).unwrap();
        let rows = |w: &str, o: &str| -> Vec<(u64, u64)> {
            let id = |w: &str| book_by_work(&p, w).unwrap().unwrap().0;
            let z: Vec<u8> = c.query_row("SELECT data FROM link_pair WHERE from_book = ?1 AND to_book = ?2", params![id(w), id(o)], |r| r.get(0)).unwrap();
            unzip_json(&z).unwrap().as_array().unwrap().iter().map(|r| (r[0].as_u64().unwrap(), r[2].as_u64().unwrap())).collect()
        };
        assert_eq!(rows("x:טור/טור, אורח", "x:טור/בית, אורח"), [(4, 4), (5, 6), (5, 8)]);
        assert_eq!(rows("x:טור/טור, יורה", "x:טור/בית, יורה"), [(3, 4)], "a passage linked to another siman is put right");
        assert_eq!(rows("x:טור/טור, אורח", "x:טור/דרכי"), [(5, 5)]);
        // a part keeps what is known of the book, and its own share of the other division
        let (meta, z): (String, Vec<u8>) = c.query_row("SELECT b.meta, x.data FROM book b JOIN book_extra x ON x.book = b.id AND x.key = 'alt_toc' WHERE b.id = ?1", params![t], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert!(meta.contains("תיאור"));
        assert_eq!(unzip_json(&z).unwrap()[0]["entries"], json!([[0, "הלכות א", 3]]));
        assert_eq!(verify(&p).unwrap().1.len(), 0);
    }
}
