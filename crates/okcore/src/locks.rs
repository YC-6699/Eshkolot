//! Locked books of a pack: books whose sources allowed them to Otzaria alone, which are open only to one who has
//! Otzaria's own library on his computer (agreed with Otzaria, Dec 30 2026).
//!
//! `packtool lock <pack> <list.json> --db <seforim.db>`, the last step of a pack's build, takes the text of such a
//! book — and everything made of its words (its extras: the opening words, the references …) — out of the tables every
//! reader reads and keeps it encrypted (`lock_part`); in its place the pack holds a notice, which is all that any
//! part of the program, and any older version of it, can read. A book's key is kept in the pack only wrapped
//! (`lock_book.wraps`), and each wrapping is opened by a few lines of that very book as they stand in Otzaria's
//! database. So no key is in the program or in the pack: `lock_open` reads the books in Otzaria's library on this
//! computer, and what it reads there is what takes the lock off.
//!
//! One place opens the books for all the readers: a connection of `okpack::with_pack` gets, for the books whose key is
//! known, views in place of the tables `chunk`, `book` and `book_extra` (`attach`). Nothing opened is ever written to
//! the disk by it. A locked book's hash begins with [`LOCKED`]; opened, it is the hash of its text, so the library's
//! list and the search index see the change by themselves. The pack's own ready index never holds these books
//! (`guarded`), so an exported pack never carries their words.

use crate::contract::lenient;
use crate::okpack::{self, has_table};
use anyhow::{anyhow, bail, Context, Result};
use chacha20poly1305::aead::Aead;
use chacha20poly1305::{KeyInit, XChaCha20Poly1305, XNonce};
use parking_lot::{Mutex, RwLock};
use rayon::prelude::*;
use rusqlite::functions::FunctionFlags;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

/// What the hash of a locked book begins with, as long as it is locked. (Program 0.7.4 looked for `locked-`,
/// and its page for such a book spoke of a lock, which Otzaria asked not to say: with another beginning it shows the
/// notice that stands in the pack, as the programs before it do.)
pub const LOCKED: &str = "otzaria-";
/// What an update that carries locked books asks of the program (`okpack::KNOWN_NEEDS`).
pub const NEED: &str = "locked";
/// The extras that say nothing of a book's words and stay open: its place among the others.
const OPEN_EXTRAS: [&str; 7] = ["base", "own_base", "edition", "replaces", "replaces_all", "links_out", "about"];
/// Lines side by side that open a book, and the letters they hold together at least.
const RUN: usize = 3;
const RUN_LETTERS: usize = 80;
/// How many such places a book has at most: a few that differ in another version of Otzaria's library do no harm.
const RUNS: usize = 48;

type Key = [u8; 32];

fn sha(parts: &[&[u8]]) -> Key {
    let mut h = Sha256::new();
    for p in parts {
        h.update((p.len() as u64).to_le_bytes());
        h.update(p);
    }
    h.finalize().into()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> Option<Key> {
    unhex_all(s)?.try_into().ok()
}

fn check_of(key: &Key) -> String {
    hex(&sha(&[b"check", key])[..8])
}

/// The same text under the same key is always the same bytes, so an update carries only what changed (the nonce is made
/// of the text itself).
fn seal(key: &Key, data: &[u8]) -> Result<Vec<u8>> {
    let nonce = &sha(&[b"nonce", key, data])[..24];
    let mut out = nonce.to_vec();
    out.extend(XChaCha20Poly1305::new(key.into()).encrypt(XNonce::from_slice(nonce), data).map_err(|_| anyhow!("encryption failed"))?);
    Ok(out)
}

fn unseal(key: &Key, data: &[u8]) -> Result<Vec<u8>> {
    if data.len() < 24 {
        bail!("a locked part is cut short");
    }
    XChaCha20Poly1305::new(key.into()).decrypt(XNonce::from_slice(&data[..24]), &data[24..]).map_err(|_| anyhow!("a locked part does not open"))
}

/// A zstd frame that holds `data` as it is: read the same with the pack's dictionary and without one.
fn stored_frame(data: &[u8]) -> Vec<u8> {
    const BLOCK: usize = 128 * 1024;
    let mut out = vec![0x28, 0xB5, 0x2F, 0xFD, 0xE0]; // one segment, its size in 8 bytes, no checksum, no dictionary
    out.extend((data.len() as u64).to_le_bytes());
    let n = data.len().div_ceil(BLOCK).max(1);
    for i in 0..n {
        let b = &data[(i * BLOCK).min(data.len())..((i + 1) * BLOCK).min(data.len())];
        out.extend_from_slice(&(((b.len() as u32) << 3) | u32::from(i + 1 == n)).to_le_bytes()[..3]);
        out.extend_from_slice(b);
    }
    out
}

fn unzip(data: &[u8]) -> Result<Vec<u8>> {
    Ok(zstd::stream::decode_all(data)?)
}

// ------------------------------------------------------------------------------------------
// locking: at the build of a pack
// ------------------------------------------------------------------------------------------

/// Where a book's key is wrapped: `n` lines from line `at` of the book in Otzaria's database; `tag` tells whether they
/// are the lines, `wrap` is the key under them.
#[derive(Serialize, Deserialize, Clone)]
struct Wrap(usize, usize, String, String);

fn run_text(lines: &[String]) -> String {
    lines.iter().map(|l| l.trim()).collect::<Vec<_>>().join("\n")
}

fn run_ok(lines: &[String]) -> bool {
    lines.iter().map(|l| l.trim().chars().count()).sum::<usize>() >= RUN_LETTERS
}

fn run_key(work: &str, text: &str) -> (String, Key) {
    (hex(&sha(&[b"tag", work.as_bytes(), text.as_bytes()])[..8]), sha(&[b"wrap", work.as_bytes(), text.as_bytes()]))
}

fn xor(a: &Key, b: &Key) -> Key {
    std::array::from_fn(|i| a[i] ^ b[i])
}

fn wraps_of(work: &str, key: &Key, lines: &[String]) -> Vec<Wrap> {
    let one = |at: usize, n: usize| {
        let (tag, k) = run_key(work, &run_text(&lines[at..at + n]));
        Wrap(at, n, tag, hex(&xor(key, &k)))
    };
    let good: Vec<usize> = (0..(lines.len() + 1).saturating_sub(RUN)).filter(|&i| run_ok(&lines[i..i + RUN])).collect();
    if good.is_empty() {
        return vec![one(0, lines.len())];
    }
    let n = good.len().min(RUNS);
    (0..n).map(|k| one(good[k * good.len() / n], RUN)).collect()
}

fn unwrap_with(work: &str, chk: &str, w: &Wrap, text: &str) -> Option<Key> {
    let (tag, k) = run_key(work, text);
    if tag != w.2 {
        return None;
    }
    let key = xor(&unhex(&w.3)?, &k);
    (check_of(&key) == chk).then_some(key)
}

/// The lines every reader gets of a locked book. The user is never told of a lock, at Otzaria's request: the program
/// reads Otzaria's library.
fn notice(title: &str) -> Vec<String> {
    vec![
        format!("<h1>{title}</h1>"),
        "כדי להציג את הספר הזה, התוכנה צריכה לקרוא את מאגר אוצריא שבמחשב.".into(),
        "אם אוצריא עדיין לא מותקנת, אפשר להוריד אותה מאתר אוצריא (otzaria.org) ולהתקין אותה עם המאגר שלה. לאחר מכן התוכנה תקרא את המאגר, והספר ייפתח.".into(),
        "אם מאגר אוצריא כבר מותקן, יש לעדכן את התוכנה לגרסה החדשה.".into(),
    ]
}

/// Every name in the list of locked books: sources and works alike.
pub fn names(list: &Value) -> HashSet<String> {
    ["sources", "works"].iter().flat_map(|k| list[*k].as_array().into_iter().flatten()).filter_map(|x| x.as_str().map(str::to_string)).collect()
}

#[derive(Serialize, Debug, Default)]
pub struct LockReport {
    pub books: usize,
    pub lines: i64,
    /// the books locked of each source
    pub sources: std::collections::BTreeMap<String, usize>,
}

/// Locks the books that `list` names: `{sources: [the source's name], works: [work id]}`. A book that cannot be locked —
/// its text is not in the database — stops the build: it is never left open.
pub fn lock(pack: &Path, db: &Path, list: &Value) -> Result<LockReport> {
    let names = |k: &str| -> HashSet<String> { list[k].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() };
    let (sources, works) = (names("sources"), names("works"));
    if sources.is_empty() && works.is_empty() {
        bail!("the list names no books to lock");
    }
    let dbp = db.to_string_lossy().to_string();
    let p = pack.to_string_lossy().to_string();
    let mut conn = Connection::open(pack)?;
    conn.execute_batch(okpack::LOCK_SCHEMA)?;
    let dict: Vec<u8> = conn.query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let rows: Vec<(i64, String, String, String, String, String, i64)> = {
        let mut st = conn.prepare("SELECT id, work, title, coalesce(source, ''), hash, meta, lines FROM book ORDER BY id")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    let mut rep = LockReport::default();
    // first everything is read and sealed, and only then written: the books are read through connections that take the
    // file as one that never changes, and a big transaction writes into it before its end
    let mut out = vec![];
    let mut seen = HashSet::new();
    for (id, work, title, source, hash, meta, n_lines) in rows {
        if (!sources.contains(&source) && !works.contains(&work)) || hash.starts_with(LOCKED) {
            continue;
        }
        seen.insert(source.clone());
        seen.insert(work.clone());
        let otz = serde_json::from_str::<Value>(&meta).ok().and_then(|m| m["otzariaId"].as_i64()).ok_or_else(|| anyhow!("{work}: no number in Otzaria's database, it cannot be locked"))?;
        for t in ["book_file", "book_pic"] {
            if has_table(&conn, "main", t)? && conn.query_row(&format!("SELECT EXISTS (SELECT 1 FROM {t} WHERE book = ?1)"), params![id], |r| r.get(0))? {
                bail!("{work}: it has files of its own in the pack, and they cannot be locked");
            }
        }
        let raw: Vec<String> = crate::otzdb::book_text(&dbp, otz, None).with_context(|| work.clone())?.split('\n').map(str::to_string).collect();
        if raw.iter().all(|l| l.trim().is_empty()) {
            bail!("{work}: no text in Otzaria's database, it cannot be locked");
        }
        let lines = okpack::book_lines(&p, id)?;
        let key = sha(&[b"eshkolot book", work.as_bytes(), lines.join("\n").as_bytes()]);
        let wraps = serde_json::to_vec(&wraps_of(&work, &key, &raw))?;
        let parts: Vec<Vec<u8>> = lines.par_chunks(okpack::CHUNK).map(|c| seal(&key, &zstd::bulk::compress(c.join("\n").as_bytes(), okpack::LEVEL)?)).collect::<Result<_>>()?;
        out.push((id, title, hash, n_lines, otz, key, wraps, parts));
        rep.books += 1;
        rep.lines += n_lines;
        *rep.sources.entry(source).or_default() += 1;
    }
    // a name that fits nothing: the source was renamed, and its books would stay open
    if let Some(s) = sources.iter().chain(&works).find(|s| !seen.contains(*s)) {
        bail!("nothing in the pack is of {s}: the list of locked books must be corrected first");
    }
    okpack::forget(pack);
    let tx = conn.transaction()?;
    for (id, title, hash, n_lines, otz, key, wraps, parts) in out {
        tx.execute("INSERT INTO lock_book (book, hash, lines, otz, chk, wraps) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![id, hash, n_lines, otz, check_of(&key), wraps])?;
        // the text, in the chunks it had
        let mut put = tx.prepare_cached("INSERT INTO lock_part (book, key, n, first, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
        for (n, data) in parts.into_iter().enumerate() {
            put.execute(params![id, "", n as i64, (n * okpack::CHUNK) as i64, hex(&sha(&[&data])[..8]), data])?;
        }
        // and what was made of its words
        let extras: Vec<(String, Vec<u8>)> = {
            let mut st = tx.prepare_cached("SELECT key, data FROM book_extra WHERE book = ?1 ORDER BY key")?;
            let v = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            v.into_iter().filter(|x: &(String, Vec<u8>)| !OPEN_EXTRAS.contains(&x.0.as_str())).collect()
        };
        for (k, data) in extras {
            let data = seal(&key, &data)?;
            put.execute(params![id, k, 0, 0, hex(&sha(&[&data])[..8]), data])?;
            tx.execute("DELETE FROM book_extra WHERE book = ?1 AND key = ?2", params![id, k])?;
        }
        // in its place, the notice
        let say = notice(&title);
        tx.execute("DELETE FROM chunk WHERE book = ?1", params![id])?;
        tx.execute("DELETE FROM section WHERE book = ?1", params![id])?;
        for (i, (lv, r)) in okpack::refs(&say).into_iter().enumerate() {
            tx.execute("INSERT INTO section (book, idx, level, ref) VALUES (?1, ?2, ?3, ?4)", params![id, i as i64, lv, r])?;
        }
        let text = say.join("\n");
        let data = if dict.is_empty() { zstd::bulk::Compressor::new(okpack::LEVEL)? } else { zstd::bulk::Compressor::with_dictionary(okpack::LEVEL, &dict)? }.compress(text.as_bytes())?;
        tx.execute("INSERT INTO chunk (book, n, first, data) VALUES (?1, 0, 0, ?2)", params![id, data])?;
        tx.execute("UPDATE book SET hash = ?2, lines = ?3 WHERE id = ?1", params![id, format!("{LOCKED}{hash}"), say.len() as i64])?;
    }
    tx.commit()?;
    // what was taken out must not stay in the file's free pages
    conn.execute_batch("PRAGMA journal_mode = OFF; VACUUM;")?;
    drop(conn);
    okpack::refresh_books_hash(pack)?;
    okpack::forget(pack);
    Ok(rep)
}

/// The books of a pack that a lock is on, opened here or not: its ready index never holds them.
pub fn guarded(path: &str) -> Result<HashSet<i64>> {
    okpack::with_pack(path, |p| {
        if !has_table(p.conn, "main", "lock_book")? {
            return Ok(HashSet::new());
        }
        let mut st = p.conn.prepare("SELECT book FROM main.lock_book")?;
        let v = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    })
}

/// The same books by their work ids: a search index of a version from before the lock knows them so.
pub fn guarded_works(path: &str) -> Result<HashSet<String>> {
    okpack::with_pack(path, |p| {
        if !has_table(p.conn, "main", "lock_book")? {
            return Ok(HashSet::new());
        }
        let mut st = p.conn.prepare("SELECT b.work FROM main.lock_book l JOIN main.book b ON b.id = l.book")?;
        let v = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    })
}

// ------------------------------------------------------------------------------------------
// opening: in the program
// ------------------------------------------------------------------------------------------

/// What is kept of the action that opened the books: the library of Otzaria they were read from, and their keys, sealed
/// under some lines of that library (`samples`), which are read there again each time. By itself it opens nothing.
#[derive(Default, Serialize, Deserialize, Clone)]
struct Opened {
    db: String,
    #[serde(default)]
    samples: Vec<Place>,
    /// {work: key}, sealed under the samples' lines
    #[serde(default)]
    keys: String,
    /// what was looked for last with no answer, and where: not looked for again by itself (`Args::quiet`)
    #[serde(default)]
    tried: String,
}

/// Lines `at`…`at + n` of a book of Otzaria's database, by its number there.
#[derive(Serialize, Deserialize, Clone)]
struct Place(i64, usize, usize);

/// In how many places of Otzaria's library the note is sealed.
const SAMPLES: usize = 12;

/// The key the note is sealed under: the samples' lines, as they are in Otzaria's library now.
fn note_key(lib: &crate::otzdb::Lines, samples: &[Place]) -> Option<Key> {
    let texts: Vec<String> = samples.iter().map(|p| lib.run(p.0, p.1, p.2).ok().map(|l| run_text(&l)).filter(|t| !t.is_empty())).collect::<Option<_>>()?;
    let parts: Vec<&[u8]> = std::iter::once(&b"note"[..]).chain(texts.iter().map(|t| t.as_bytes())).collect();
    (!texts.is_empty()).then(|| sha(&parts))
}

/// The keys a note holds, read by Otzaria's library.
fn note_keys(lib: &crate::otzdb::Lines, k: &Opened) -> Option<HashMap<String, Key>> {
    let plain = unseal(&note_key(lib, &k.samples)?, &unhex_all(&k.keys)?).ok()?;
    let m: HashMap<String, String> = serde_json::from_slice(&plain).ok()?;
    Some(m.into_iter().filter_map(|(w, h)| Some((w, unhex(&h)?))).collect())
}

fn unhex_all(s: &str) -> Option<Vec<u8>> {
    (0..s.len() / 2).map(|i| u8::from_str_radix(s.get(2 * i..2 * i + 2)?, 16).ok()).collect()
}

fn opened() -> &'static RwLock<HashMap<String, Key>> {
    static K: OnceLock<RwLock<HashMap<String, Key>>> = OnceLock::new();
    K.get_or_init(|| RwLock::new(HashMap::new()))
}

/// Counts the changes of what is open: whatever is kept of a pack's list of books is kept for one count.
static TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub fn turn() -> u64 {
    TURN.load(std::sync::atomic::Ordering::Acquire)
}

fn set_keys(keys: HashMap<String, Key>) {
    {
        let mut g = opened().write();
        if *g == keys {
            return;
        }
        *g = keys;
        TURN.fetch_add(1, std::sync::atomic::Ordering::AcqRel);
    }
    okpack::forget_all();
    crate::bookmap::rest();
}

fn file(data_dir: &Path) -> PathBuf {
    data_dir.join("locks.json")
}

fn kept(data_dir: &Path) -> Opened {
    std::fs::read(file(data_dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Otzaria's database as it is now: its place, its size and when it was written.
fn state_of(db: &str) -> Option<(String, u64, u64)> {
    let m = std::fs::metadata(db).ok().filter(|m| m.is_file())?;
    let t = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    Some((db.to_string(), m.len(), t))
}

/// The library read last and the note it was read by, whether it opened the note or not: the same two are not read again
/// (each scan of the library asks), until the action writes the note anew.
static READ: Mutex<Option<(Key, (String, u64, u64))>> = Mutex::new(None);

/// At the start, and before each scan of the library: the books are open as long as Otzaria's library, which opened
/// them, is on the computer. A few of its lines are read in it again, and only they open the note, unless it is the very
/// file that was read in this run.
pub fn refresh(data_dir: &Path) {
    let mut read = READ.lock();
    let note = std::fs::read(file(data_dir)).unwrap_or_default();
    let k: Opened = serde_json::from_slice(&note).unwrap_or_default();
    let now = state_of(&k.db).map(|s| (sha(&[&note]), s));
    if now.is_some() && *read == now {
        return;
    }
    let keys = now.as_ref().and_then(|_| note_keys(&crate::otzdb::Lines::open(&k.db).ok()?, &k));
    *read = now;
    set_keys(keys.unwrap_or_default());
}

/// The keys of the books of this pack that are open here, by the book's number in it.
pub(crate) fn keys_for(conn: &Connection) -> Result<Option<Arc<HashMap<i64, Key>>>> {
    if opened().read().is_empty() || !has_table(conn, "main", "lock_book")? {
        return Ok(None);
    }
    let mut st = conn.prepare("SELECT l.book, b.work, l.chk FROM main.lock_book l JOIN main.book b ON b.id = l.book")?;
    let rows: Vec<(i64, String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    let g = opened().read();
    let m: HashMap<i64, Key> = rows.into_iter().filter_map(|(id, w, chk)| Some((id, *g.get(&w).filter(|k| check_of(k) == chk)?))).collect();
    Ok((!m.is_empty()).then(|| Arc::new(m)))
}

/// Gives a connection to a pack the books that are open here: views in place of the tables, which every reading finds
/// first.
pub(crate) fn attach(conn: &Connection, keys: &Arc<HashMap<i64, Key>>) -> Result<()> {
    let k = keys.clone();
    // ok_open(book, is it a chunk, data)
    conn.create_scalar_function("ok_open", 3, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC, move |c| {
        let id: i64 = c.get(0)?;
        let chunk: bool = c.get(1)?;
        let data = c.get_raw(2).as_blob().map_err(|e| rusqlite::Error::UserFunctionError(Box::new(e)))?;
        let go = || -> Result<Vec<u8>> {
            let plain = unseal(k.get(&id).ok_or_else(|| anyhow!("locked"))?, data)?;
            if chunk {
                Ok(stored_frame(&unzip(&plain)?))
            } else {
                Ok(plain)
            }
        };
        go().map_err(|e| rusqlite::Error::UserFunctionError(e.into()))
    })?;
    conn.execute_batch("CREATE TEMP TABLE ok_unlocked (book INTEGER PRIMARY KEY);")?;
    {
        let mut st = conn.prepare("INSERT INTO temp.ok_unlocked (book) VALUES (?1)")?;
        for id in keys.keys() {
            st.execute(params![id])?;
        }
    }
    conn.execute_batch(
        "CREATE TEMP VIEW chunk AS
           SELECT book, n, first, data FROM main.chunk WHERE book NOT IN (SELECT book FROM temp.ok_unlocked)
           UNION ALL SELECT book, n, first, ok_open(book, 1, data) AS data FROM main.lock_part WHERE key = '' AND book IN (SELECT book FROM temp.ok_unlocked);
         CREATE TEMP VIEW book_extra AS
           SELECT book, key, hash, data FROM main.book_extra
           UNION ALL SELECT book, key, hash, ok_open(book, 0, data) AS data FROM main.lock_part WHERE key <> '' AND book IN (SELECT book FROM temp.ok_unlocked);
         CREATE TEMP VIEW book AS
           SELECT b.id, b.work, b.title, b.authors, b.category, b.ord,
             coalesce((SELECT l.lines FROM main.lock_book l WHERE l.book = b.id AND l.book IN (SELECT book FROM temp.ok_unlocked)), b.lines) AS lines, b.source, b.license,
             coalesce((SELECT l.hash FROM main.lock_book l WHERE l.book = b.id AND l.book IN (SELECT book FROM temp.ok_unlocked)), b.hash) AS hash, b.meta
           FROM main.book b;",
    )?;
    Ok(())
}

/// The places Otzaria keeps its library in, on Windows.
fn usual_places() -> Vec<PathBuf> {
    let mut v = vec![];
    for (var, sub) in [("ProgramData", "otzaria"), ("APPDATA", "otzaria"), ("LOCALAPPDATA", "otzaria"), ("USERPROFILE", "otzaria"), ("SystemDrive", "/otzaria")] {
        if let Some(b) = std::env::var_os(var) {
            let mut b = b;
            if let Some(s) = sub.strip_prefix('/') {
                b.push("\\");
                v.push(PathBuf::from(b).join(s));
            } else {
                v.push(PathBuf::from(b).join(sub));
            }
        }
    }
    if cfg!(windows) {
        v.extend(["D", "E", "F"].iter().map(|d| PathBuf::from(format!("{d}:\\otzaria"))));
    }
    v
}

/// Otzaria's database in a folder (or the file itself), a few folders deep.
fn db_in(p: &Path) -> Option<PathBuf> {
    let fits = |f: &Path| f.extension().is_some_and(|e| e.eq_ignore_ascii_case("db")) && f.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("seforim"));
    if p.is_file() {
        return Some(p.to_path_buf());
    }
    if !p.is_dir() {
        return None;
    }
    walkdir::WalkDir::new(p).max_depth(3).into_iter().flatten().find(|e| e.file_type().is_file() && fits(e.path())).map(|e| e.into_path())
}

struct LockedBook {
    work: String,
    title: String,
    otz: i64,
    chk: String,
    wraps: Vec<Wrap>,
}

fn locked_books(pack: &str) -> Result<Vec<LockedBook>> {
    okpack::with_pack(pack, |p| {
        if !has_table(p.conn, "main", "lock_book")? {
            return Ok(vec![]);
        }
        let mut st = p.conn.prepare("SELECT b.work, b.title, l.otz, l.chk, l.wraps FROM main.lock_book l JOIN main.book b ON b.id = l.book ORDER BY l.book")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, Vec<u8>>(4)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter().map(|(work, title, otz, chk, w)| Ok(LockedBook { work, title, otz, chk, wraps: serde_json::from_slice(&w)? })).collect()
    })
}

/// A book's key, and where it was found, by its own lines in Otzaria's library: at the places they stood when the pack was made, or anywhere in it.
fn key_from(lib: &crate::otzdb::Lines, b: &LockedBook) -> Option<(Key, Place)> {
    let ids = lib.books_of(b.otz, &b.title, b.work.rsplit('/').next().unwrap_or(""));
    for &id in &ids {
        for w in &b.wraps {
            if let Some(k) = lib.run(id, w.0, w.1).ok().and_then(|l| unwrap_with(&b.work, &b.chk, w, &run_text(&l))) {
                return Some((k, Place(id, w.0, w.1)));
            }
        }
    }
    for id in ids {
        let Ok(lines) = lib.run(id, 0, usize::MAX) else { continue };
        let by: HashMap<&str, &Wrap> = b.wraps.iter().map(|w| (w.2.as_str(), w)).collect();
        for n in b.wraps.iter().map(|w| w.1).collect::<HashSet<_>>() {
            for at in 0..(lines.len() + 1).saturating_sub(n) {
                let l = &lines[at..at + n];
                if n == RUN && !run_ok(l) {
                    continue;
                }
                let text = run_text(l);
                if let Some(k) = by.get(run_key(&b.work, &text).0.as_str()).and_then(|w| unwrap_with(&b.work, &b.chk, w, &text)) {
                    return Some((k, Place(id, at, n)));
                }
            }
        }
    }
    None
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LockArgs"))]
pub struct Args {
    /// The installed packs' paths.
    #[serde(default)]
    packs: Vec<String>,
    /// Otzaria's library as the user chose it (the file, or a folder it is in); none = where Otzaria puts it.
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    db: Option<String>,
    /// Other places the program knows of (the user's own Otzaria places).
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    places: Option<Vec<String>>,
    /// Asked by the program itself at its start: what was looked for in this very library already is not looked for again.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    quiet: Option<bool>,
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LockState"))]
pub struct State {
    /// The books of the packs that a lock is on, and how many of them are open here.
    pub books: usize,
    pub open: usize,
    /// How many this call opened.
    pub now: usize,
    /// Otzaria's library as it was found on this computer.
    pub db: Option<String>,
}

/// `lock_state`: how many books are locked in the installed packs, and how many of them are open here.
pub(crate) fn lock_state(data_dir: &Path, a: Args) -> Result<State> {
    let (mut books, mut open) = (0, 0);
    let g = opened().read().clone();
    for p in &a.packs {
        for b in locked_books(p).unwrap_or_default() {
            books += 1;
            open += usize::from(g.get(&b.work).is_some_and(|k| check_of(k) == b.chk));
        }
    }
    let k = kept(data_dir);
    Ok(State { books, open, now: 0, db: (!k.db.is_empty() && Path::new(&k.db).is_file()).then_some(k.db) })
}

/// `lock_open`: the action that takes the lock off. Otzaria's library is looked for on this computer, the locked books
/// are read in it, and each book whose lines are found there is open from now on.
pub(crate) fn lock_open(data_dir: &Path, a: Args) -> Result<State> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock();
    let mut k = kept(data_dir);
    let db = match a.db.as_deref().filter(|d| !d.is_empty()) {
        Some(d) => Some(db_in(Path::new(d)).ok_or_else(|| anyhow!("לא נמצא שם מאגר אוצריא (הקובץ seforim.db)"))?),
        None => std::iter::once(PathBuf::from(&k.db)).chain(a.places.iter().flatten().map(PathBuf::from)).chain(usual_places()).filter(|p| !p.as_os_str().is_empty()).find_map(|p| db_in(&p)),
    };
    let packs = Args { packs: a.packs.clone(), db: None, places: None, quiet: None };
    let Some(db) = db else {
        refresh(data_dir);
        return lock_state(data_dir, packs);
    };
    let db = db.to_string_lossy().to_string();
    refresh(data_dir);
    // (what is kept is of one library: in another one every book is looked for)
    let mut have = if k.db == db { opened().read().clone() } else { HashMap::new() };
    let mut todo = vec![];
    for p in &a.packs {
        todo.extend(locked_books(p)?.into_iter().filter(|b| have.get(&b.work).is_none_or(|x| check_of(x) != b.chk)));
    }
    let (_, len, mt) = state_of(&db).ok_or_else(|| anyhow!("אין גישה למאגר אוצריא"))?;
    let sig = hex(&sha(&[db.as_bytes(), &len.to_le_bytes(), &mt.to_le_bytes(), todo.iter().map(|b| b.chk.as_str()).collect::<String>().as_bytes()])[..12]);
    if todo.is_empty() || (a.quiet == Some(true) && k.tried == sig) {
        refresh(data_dir);
        return lock_state(data_dir, packs);
    }
    let lib = crate::otzdb::Lines::open(&db)?;
    // Otzaria's library is read here, each of the books in it, on half the cores and below the program's own work
    let half = std::thread::available_parallelism().map_or(1, |n| n.get().div_ceil(2));
    let pool = rayon::ThreadPoolBuilder::new().num_threads(half).start_handler(|_| crate::platform::background_thread()).build()?;
    let got: Vec<(String, (Key, Place))> = pool.install(|| todo.par_iter().map_init(|| crate::otzdb::Lines::open(&db).ok(), |lib, b| Some((b.work.clone(), key_from(lib.as_ref()?, b)?))).flatten().collect());
    let now = got.len();
    // another library of Otzaria that opens fewer of the books does not take the place of the one that opened them
    if now > 0 && (k.db == db || now >= opened().read().len()) {
        if k.db != db || have.is_empty() {
            let step = now.div_ceil(SAMPLES);
            k.samples = got.iter().step_by(step).map(|(_, (_, p))| p.clone()).collect();
        }
        have.extend(got.into_iter().map(|(w, (x, _))| (w, x)));
        let plain: HashMap<&str, String> = have.iter().map(|(w, x)| (w.as_str(), hex(x))).collect();
        k.keys = hex(&seal(&note_key(&lib, &k.samples).ok_or_else(|| anyhow!("אין גישה למאגר אוצריא"))?, &serde_json::to_vec(&plain)?)?);
        k.db = db;
    } else if k.samples.is_empty() {
        k.db = db;
    }
    k.tried = if now < todo.len() { sig } else { String::new() };
    let part = data_dir.join("locks.json.part");
    std::fs::write(&part, serde_json::to_vec(&k)?)?;
    std::fs::rename(&part, file(data_dir))?;
    *READ.lock() = None;
    refresh(data_dir);
    Ok(State { now, ..lock_state(data_dir, packs)? })
}

/// Whether the hash is of a book that is locked now.
pub fn is_locked(hash: &str) -> bool {
    hash.starts_with(LOCKED)
}

/// The hash of what a pack's lock table holds, for its fingerprint and its updates.
pub(crate) fn rows_sql(db: &str) -> [String; 2] {
    [
        format!("SELECT 'k' || a.work || char(9) || l.hash || char(9) || l.chk || char(9) || l.lines FROM {db}.lock_book l JOIN {db}.book a ON a.id = l.book"),
        format!("SELECT 'q' || a.work || char(9) || p.key || char(9) || p.n || char(9) || p.hash FROM {db}.lock_part p JOIN {db}.book a ON a.id = p.book"),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::okpack::{BookIn, PackMeta, Writer};
    use serde_json::json;

    fn text(name: &str, n: usize) -> Vec<String> {
        let mut v = vec![format!("<h1>{name}</h1>"), "<h2>פרק א</h2>".to_string()];
        v.extend((0..n).map(|i| format!("{name} שורה {i}: כאן נכתבו דברי הספר באריכות, כדי שיהיה בהם די אותיות לפתוח בהם את הנעילה")));
        v
    }

    /// Otzaria's database: each book by its number
    fn otz(path: &Path, books: &[(i64, &str, &[String])]) {
        let mut db = Connection::open(path).unwrap();
        // one writing for all the lines: a writing a line, each waited for on the disk, took half an hour on Windows
        let c = db.transaction().unwrap();
        c.execute_batch("CREATE TABLE book (id INTEGER PRIMARY KEY, title TEXT); CREATE TABLE line (id INTEGER PRIMARY KEY, bookId INTEGER, lineIndex INTEGER, content TEXT);").unwrap();
        for (id, t, lines) in books {
            c.execute("INSERT INTO book VALUES (?1, ?2)", params![id, t]).unwrap();
            for (i, l) in lines.iter().enumerate() {
                c.execute("INSERT INTO line (bookId, lineIndex, content) VALUES (?1, ?2, ?3)", params![id, i as i64, l]).unwrap();
            }
        }
        c.commit().unwrap();
    }

    fn pack(path: &Path, version: &str, closed: &[String], open: &[String]) {
        let mut w = Writer::create(path, PackMeta { id: "o".into(), version: version.into(), ..Default::default() }).unwrap();
        w.unsampled(HashSet::from(["OnlyOtzaria".to_string()]));
        for (i, (t, src, l)) in [("סגור", "OnlyOtzaria", closed), ("פתוח", "Free", open)].into_iter().enumerate() {
            w.add(BookIn { work: format!("o:{t}"), title: t.into(), category: vec!["א".into()], source: src.into(), meta: json!({ "otzariaId": i as i64 + 1 }), lines: l.to_vec(), ..Default::default() }).unwrap();
            let id = i as i64 + 1; // the books take their numbers in their order
            w.add_extra(id, "refs", &json!(["סוד המקומות"])).unwrap();
            w.add_extra(id, "about", &json!({ "notes": "x" })).unwrap();
        }
        w.finish().unwrap();
    }

    fn args(p: &str, db: Option<&Path>) -> Args {
        Args { packs: vec![p.to_string()], db: db.map(|d| d.to_string_lossy().to_string()), places: None, quiet: None }
    }

    /// What is open is one for the whole program: the test that opens is one.
    #[test]
    fn a_locked_book_is_open_only_to_one_who_has_otzarias_library() {
        let d = tempfile::tempdir().unwrap();
        let (a, b) = (text("סגור", 700), text("פתוח", 40));
        let db = d.path().join("seforim.db");
        otz(&db, &[(1, "סגור", &a), (2, "פתוח", &b)]);
        let list = json!({ "sources": ["OnlyOtzaria"] });
        let p1 = d.path().join("one.okpack");
        pack(&p1, "1", &a, &b);
        // a source that is not in the pack: the list is out of date, and nothing is published open by mistake
        assert!(lock(&p1, &db, &json!({ "sources": ["OnlyOtzaria", "Renamed"] })).is_err());
        let rep = lock(&p1, &db, &list).unwrap();
        assert_eq!((rep.books, rep.lines), (1, 702));
        let p = p1.to_string_lossy().to_string();
        assert_eq!(okpack::verify(&p).unwrap().1, Vec::<(String, String)>::new());
        let row = |p: &str, t: &str| okpack::open(p).unwrap()["books"].as_array().unwrap().iter().find(|b| b["title"] == t).unwrap().clone();
        let id = row(&p, "סגור")["id"].as_i64().unwrap();
        // locked: only the notice, no words of the book anywhere in the file, nothing for the index
        assert!(is_locked(row(&p, "סגור")["hash"].as_str().unwrap()));
        assert!(okpack::book_text(&p, id).unwrap().contains("לקרוא את מאגר אוצריא"));
        assert_eq!(okpack::book_extra(&p, id, "refs").unwrap(), Value::Null);
        assert_eq!(okpack::book_extra(&p, id, "about").unwrap()["notes"], "x");
        assert_eq!(okpack::book_text(&p, row(&p, "פתוח")["id"].as_i64().unwrap()).unwrap(), b.join("\n"));
        assert_eq!(guarded(&p).unwrap(), HashSet::from([id]));

        // no library of Otzaria, or one without the book: it stays locked
        let data = d.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let other = d.path().join("other").join("seforim.db");
        std::fs::create_dir_all(other.parent().unwrap()).unwrap();
        otz(&other, &[(1, "סגור", &text("אחר", 50))]);
        let st = lock_open(&data, args(&p, Some(&other))).unwrap();
        assert_eq!((st.books, st.open, st.now), (1, 0, 0));
        assert!(lock_open(&data, args(&p, Some(&d.path().join("none")))).is_err());

        // a later version of Otzaria's: the book under another number, and lines put in before it
        let later = d.path().join("later").join("seforim.db");
        std::fs::create_dir_all(later.parent().unwrap()).unwrap();
        let mut moved = vec!["שורה חדשה".to_string()];
        moved.extend(a.iter().cloned());
        otz(&later, &[(1, "אחר", &b), (77, "סגור", &moved)]);
        let st = lock_open(&data, args(&p, Some(later.parent().unwrap()))).unwrap();
        assert_eq!((st.books, st.open, st.now), (1, 1, 1));
        assert_eq!(okpack::book_text(&p, id).unwrap(), a.join("\n"));
        assert_eq!(okpack::book_some_lines(&p, id, &[600], 0).unwrap().lines[&600], a[600]);
        assert_eq!(okpack::book_extra(&p, id, "refs").unwrap(), json!(["סוד המקומות"]));
        assert_eq!(row(&p, "סגור")["lines"], 702);
        assert_eq!(row(&p, "סגור")["hash"], json!(okpack::fingerprint(&a)));
        assert_eq!(guarded(&p).unwrap(), HashSet::from([id]));

        // an update: the locked book changed in one place, and only that goes with it
        let p2 = d.path().join("two.okpack");
        let mut a2 = a.clone();
        a2[600].push_str(" ונוסף");
        let db2 = d.path().join("db2.db");
        otz(&db2, &[(1, "סגור", &a2), (2, "פתוח", &b)]);
        pack(&p2, "2", &a2, &b);
        lock(&p2, &db2, &list).unwrap();
        let (delta, out) = (d.path().join("u.okdelta"), d.path().join("out.okpack"));
        okpack::diff(&p1, &p2, &delta).unwrap();
        assert!(okpack::open(&delta.to_string_lossy()).unwrap()["meta"]["needs"].as_str().unwrap().contains(NEED));
        okpack::apply_delta(&p1, &delta, &out).unwrap();
        let o = out.to_string_lossy().to_string();
        assert_eq!(okpack::version_info(&out).unwrap().books_hash, okpack::version_info(&p2).unwrap().books_hash);
        // its key is another now: read again in Otzaria's library
        assert!(is_locked(row(&o, "סגור")["hash"].as_str().unwrap()));
        assert_eq!(lock_open(&data, args(&o, Some(&later))).unwrap().open, 1);
        assert_eq!(okpack::book_text(&o, row(&o, "סגור")["id"].as_i64().unwrap()).unwrap(), a2.join("\n"));

        // nothing kept here opens a book by itself: another file in the library's place, and it is locked
        let real = std::fs::read(&later).unwrap();
        let note = std::fs::read_to_string(file(&data)).unwrap();
        assert!(opened().read().values().all(|k| !note.contains(&hex(k))));
        std::fs::write(&later, b"").unwrap();
        refresh(&data);
        assert!(is_locked(row(&o, "סגור")["hash"].as_str().unwrap()));
        std::fs::write(&later, real).unwrap();
        refresh(&data);
        assert_eq!(okpack::book_text(&o, row(&o, "סגור")["id"].as_i64().unwrap()).unwrap(), a2.join("\n"));

        // Otzaria's library was updated in the very lines the note is sealed under: locked, until the action the program
        // does by itself after a scan reads the book there again
        let c = Connection::open(&later).unwrap();
        for s in kept(&data).samples {
            c.execute("UPDATE line SET content = content || ' ותוקן בגרסה חדשה של המאגר' WHERE bookId = ?1 AND lineIndex = ?2", params![s.0, s.1 as i64]).unwrap();
        }
        c.execute_batch("CREATE TABLE more (x); INSERT INTO more VALUES (zeroblob(100000));").unwrap();
        drop(c);
        refresh(&data);
        assert!(is_locked(row(&o, "סגור")["hash"].as_str().unwrap()));
        assert_eq!(lock_open(&data, Args { quiet: Some(true), ..args(&o, None) }).unwrap().now, 1);
        assert_eq!(okpack::book_text(&o, row(&o, "סגור")["id"].as_i64().unwrap()).unwrap(), a2.join("\n"));

        // Otzaria's library was taken off the computer: locked again
        std::fs::remove_file(&later).unwrap();
        refresh(&data);
        assert!(okpack::book_text(&o, row(&o, "סגור")["id"].as_i64().unwrap()).unwrap().contains("לקרוא את מאגר אוצריא"));
        assert!(is_locked(row(&o, "סגור")["hash"].as_str().unwrap()));
    }

    #[test]
    fn no_words_of_a_locked_book_are_left_in_the_file() {
        let d = tempfile::tempdir().unwrap();
        let a = text("סגור", 1500);
        // short lines, enough of them for a dictionary
        let b: Vec<String> = std::iter::once("<h1>פתוח</h1>".to_string()).chain((0..66 * okpack::CHUNK).map(|i| format!("שורה {i}"))).collect();
        let (db, p) = (d.path().join("seforim.db"), d.path().join("p.okpack"));
        otz(&db, &[(1, "סגור", &a), (2, "פתוח", &b)]);
        pack(&p, "1", &a, &b);
        lock(&p, &db, &json!({ "works": ["o:סגור"] })).unwrap();
        let c = Connection::open(&p).unwrap();
        let dict: Option<Vec<u8>> = c.query_row("SELECT data FROM dict WHERE id = 1", [], |r| r.get(0)).optional().unwrap();
        let free: i64 = c.query_row("PRAGMA freelist_count", [], |r| r.get(0)).unwrap();
        assert_eq!(free, 0);
        // the pack's own dictionary, which everyone can read, holds none of them
        assert!(dict.is_some());
        let d = String::from_utf8_lossy(&dict.unwrap_or_default()).to_string();
        assert!(!d.contains("סגור שורה"), "the pack's dictionary holds words of a locked book");
    }

    /// A pack updated by its small update keeps the index it had. One made before the lock holds the book's words, so an
    /// export goes without it; the pack's new index goes with the export as always.
    #[test]
    fn an_index_from_before_the_lock_is_never_exported() {
        let d = tempfile::tempdir().unwrap();
        let (a, b) = (text("סגור", 700), text("פתוח", 40));
        let (db, data) = (d.path().join("seforim.db"), d.path().join("data"));
        otz(&db, &[(1, "סגור", &a), (2, "פתוח", &b)]);
        let packs = crate::packget::dir(&data);
        std::fs::create_dir_all(&packs).unwrap();
        let p = packs.join("o.okpack");
        pack(&p, "1", &a, &b);
        let export = |name: &str| {
            let dest = d.path().join(name);
            let r = crate::packget::export_start(&data, &p.to_string_lossy(), &dest.to_string_lossy()).unwrap();
            let t0 = std::time::Instant::now();
            while crate::packget::status(r.job).unwrap().state == "running" {
                assert!(t0.elapsed().as_secs() < 30);
                std::thread::sleep(std::time::Duration::from_millis(30));
            }
            let st = crate::packget::status(r.job).unwrap();
            assert_eq!(st.state, "ok", "{name}: {:?}", st.error);
            let c = Connection::open(&dest).unwrap();
            (r.index, has_table(&c, "main", "ready_index").unwrap())
        };
        crate::corpus::build_pack_index_here(&data, &p, &|_, _| true).unwrap();
        let c = crate::corpus::get(&data).unwrap();
        assert!(!c.index_holds_guarded(&p.to_string_lossy(), "o"));
        assert_eq!(export("before.okpack"), (true, true));
        lock(&p, &db, &json!({ "sources": ["OnlyOtzaria"] })).unwrap();
        assert!(c.index_holds_guarded(&p.to_string_lossy(), "o"));
        assert_eq!(export("old.okpack"), (false, false));
        crate::corpus::build_pack_index_here(&data, &p, &|_, _| true).unwrap();
        assert!(!c.index_holds_guarded(&p.to_string_lossy(), "o"));
        assert_eq!(export("new.okpack"), (true, true));
    }
}
