//! "האשכול שלי": what the user wrote in the program — notes and highlights on the books (`marks`), notebooks and
//! the books the user writes (`docs`) — kept in `<data>/mine.sqlite`. The window only draws: what is kept, found,
//! sorted and exported is done here.
//!
//! Every command opens the database itself (a connection is a few tens of microseconds, and nothing is held
//! between calls), and every write goes through one lock: two windows of the program may write at one moment.
use anyhow::Result;
use rusqlite::Connection;
use std::path::Path;
use std::sync::Mutex;

pub mod docs;
pub mod docx;
pub mod docx_in;
pub mod marks;
pub mod publish;

static LOCK: Mutex<()> = Mutex::new(());

/// The lock of the writes.
pub(crate) fn writing() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn open(data: &Path) -> Result<Connection> {
    std::fs::create_dir_all(data)?;
    let db = Connection::open(data.join("mine.sqlite"))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
         CREATE TABLE IF NOT EXISTS mark(
           id INTEGER PRIMARY KEY, book TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', k TEXT NOT NULL DEFAULT '',
           i INTEGER NOT NULL DEFAULT -1, place TEXT NOT NULL DEFAULT '', quote TEXT NOT NULL DEFAULT '',
           pre TEXT NOT NULL DEFAULT '', post TEXT NOT NULL DEFAULT '', color TEXT, note TEXT, topic TEXT,
           lost INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER);
         CREATE INDEX IF NOT EXISTS mark_book ON mark(book);
         CREATE TABLE IF NOT EXISTS doc(
           id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '',
           base TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '{}', plain TEXT NOT NULL DEFAULT '',
           t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER);
         CREATE TABLE IF NOT EXISTS doc_ver(
           id INTEGER PRIMARY KEY, doc INTEGER NOT NULL, t INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '',
           size INTEGER NOT NULL DEFAULT 0, body BLOB NOT NULL);
         CREATE INDEX IF NOT EXISTS doc_ver_doc ON doc_ver(doc, t);
         CREATE TABLE IF NOT EXISTS doc_file(
           doc INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '', data BLOB NOT NULL, PRIMARY KEY(doc, name));
         CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);",
    )?;
    Ok(db)
}

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// A text as the searches of the user's own things compare it: no niqqud, no cantillation, no tags, the final
/// letters as the ordinary ones, quotation marks out, one space between words.
pub(crate) fn plain(s: &str) -> String {
    let s = crate::hebnum::strip_all_marks(&crate::hebnum::strip_tags(s));
    let mut out = String::with_capacity(s.len());
    let mut space = true;
    for c in s.chars() {
        let c = match c {
            'ך' => 'כ',
            'ם' => 'מ',
            'ן' => 'נ',
            'ף' => 'פ',
            'ץ' => 'צ',
            '"' | '\'' | '׳' | '״' | '`' | '’' | '‘' | '”' | '“' => continue,
            c if c.is_whitespace() => ' ',
            c => c,
        };
        if c == ' ' {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.extend(c.to_lowercase());
            space = false;
        }
    }
    out.trim_end().to_string()
}

/// Whether every word of the question (already [`plain`]) is in the text.
pub(crate) fn has_all(text: &str, words: &[&str]) -> bool {
    let t = plain(text);
    words.iter().all(|w| t.contains(w))
}
