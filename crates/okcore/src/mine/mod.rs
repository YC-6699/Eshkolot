//! "האשכול שלי": what the user wrote in the program — notes and highlights on the books (`marks`), the books the
//! user writes (`docs`) and the notebooks, each a collection of things gathered for a subject (`nb`) — kept in `<data>/mine.sqlite`. The window only draws: what is kept, found,
//! sorted and exported is done here.
//!
//! Every command opens the database itself (a connection is a few tens of microseconds, and nothing is held
//! between calls), and every write goes through one lock: two windows of the program may write at one moment.
use anyhow::Result;
use rusqlite::Connection;
use std::path::Path;
use std::sync::Mutex;

pub(crate) mod docfile;
pub mod docs;
pub mod docx;
pub mod docx_in;
mod docx_look;
mod docx_page;
mod easy;
pub(crate) mod hollow;
pub mod marks;
pub mod nb;
mod opening;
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
           t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER,
           words INTEGER NOT NULL DEFAULT -1, head TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS doc_ver(
           id INTEGER PRIMARY KEY, doc INTEGER NOT NULL, t INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '',
           size INTEGER NOT NULL DEFAULT 0, body BLOB NOT NULL);
         CREATE INDEX IF NOT EXISTS doc_ver_doc ON doc_ver(doc, t);
         CREATE TABLE IF NOT EXISTS doc_file(
           doc INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '', data BLOB NOT NULL, PRIMARY KEY(doc, name));
         CREATE TABLE IF NOT EXISTS doc_out(
           doc INTEGER PRIMARY KEY, path TEXT NOT NULL, sig TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, mt INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);",
    )?;
    // a database made before the documents' list had its own columns gets them, once (`user_version` says it has them)
    // (under a lock of its own: `open` is called by those who hold the lock of the writes)
    let version = |db: &Connection| db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0));
    if version(&db)? < 1 {
        static ONCE: Mutex<()> = Mutex::new(());
        let _g = ONCE.lock().unwrap_or_else(|e| e.into_inner());
        for (name, kind) in [("words", "INTEGER NOT NULL DEFAULT -1"), ("head", "TEXT NOT NULL DEFAULT ''"), ("rev", "INTEGER NOT NULL DEFAULT 0")] {
            let there: i64 = db.query_row("SELECT count(*) FROM pragma_table_info('doc') WHERE name = ?1", [name], |r| r.get(0))?;
            if there == 0 {
                db.execute_batch(&format!("ALTER TABLE doc ADD COLUMN {name} {kind}"))?;
            }
        }
        db.execute_batch("PRAGMA user_version = 1")?;
    }
    Ok(db)
}

/// A file made for the user, written as `<out>.part`, takes its place. When it cannot — the file of that name is open in
/// another program, Word above all — nothing of ours is left beside the user's file, and the reason is said in words
/// (never the system's own message, which names an error number).
pub(crate) fn put_file(part: &Path, out: &Path) -> Result<()> {
    if std::fs::rename(part, out).is_ok() {
        return Ok(());
    }
    let _ = std::fs::remove_file(part);
    let name = out.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    anyhow::bail!("אין אפשרות לשמור את הקובץ \"{name}\". ייתכן שהוא פתוח בתוכנה אחרת (למשל ב־Word): סגרו אותו ונסו שוב, או בחרו שם אחר.")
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
