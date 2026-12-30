//! Otzaria SQLite libraries (.db): books, categories and line texts (often zstd-compressed with a dictionary).
//! Read-only; the file is opened as immutable so a running Otzaria is never disturbed.

use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

struct Db {
    conn: Connection,
    dict: Option<Vec<u8>>,
    content: &'static str, // "line_content" or "line"
    id_range: bool,
    sig: (u64, i64),
}

fn dbs() -> &'static Mutex<HashMap<String, Db>> {
    static D: OnceLock<Mutex<HashMap<String, Db>>> = OnceLock::new();
    D.get_or_init(|| Mutex::new(HashMap::new()))
}

fn has(conn: &Connection, table: &str, col: &str) -> bool {
    let Ok(mut st) = conn.prepare(&format!("PRAGMA table_info(\"{}\")", table.replace('"', "\"\""))) else { return false };
    let cols: Vec<String> = st.query_map([], |r| r.get::<_, String>(1)).map(|it| it.filter_map(|x| x.ok()).collect()).unwrap_or_default();
    !cols.is_empty() && (col.is_empty() || cols.iter().any(|c| c == col))
}

fn sig_of(path: &str) -> (u64, i64) {
    std::fs::metadata(path).map(|m| (m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0))).unwrap_or((0, 0))
}

fn open_conn(path: &str) -> Result<Connection> {
    // immutable: no locks, no journal – safe while Otzaria has the file open
    let uri = format!("file:{}?immutable=1", path.replace('\\', "/").replace('?', "%3f").replace('#', "%23"));
    let c = Connection::open_with_flags(uri, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    Ok(c)
}

pub fn open(path: &str) -> Result<Value> {
    let conn = open_conn(path)?;
    if !has(&conn, "book", "title") || !has(&conn, "line", "bookId") {
        bail!("הקובץ אינו מאגר ספרים של אוצריא (חסרות הטבלאות book/line)");
    }
    let dict: Option<Vec<u8>> = if has(&conn, "zstd_dict", "dict") { conn.query_row("SELECT dict FROM zstd_dict LIMIT 1", [], |r| r.get::<_, Vec<u8>>(0)).ok() } else { None };
    let mut meta = serde_json::Map::new();
    if has(&conn, "schema_meta", "key") {
        let mut st = conn.prepare("SELECT key, value FROM schema_meta")?;
        for r in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.flatten() {
            meta.insert(r.0, json!(r.1));
        }
    }
    let mut cats: HashMap<i64, (Option<i64>, String)> = HashMap::new();
    if has(&conn, "category", "title") {
        let mut st = conn.prepare("SELECT id, parentId, title FROM category")?;
        for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, String>(2)?)))?.flatten() {
            cats.insert(r.0, (r.1, r.2));
        }
    }
    let path_of = |mut id: Option<i64>| {
        let mut out = vec![];
        let mut n = 0;
        while let Some(i) = id {
            let Some((p, t)) = cats.get(&i) else { break };
            out.insert(0, t.clone());
            id = *p;
            n += 1;
            if n > 30 {
                break;
            }
        }
        out
    };
    let mut authors: HashMap<i64, Vec<String>> = HashMap::new();
    if has(&conn, "book_author", "") && has(&conn, "author", "name") {
        let mut st = conn.prepare("SELECT ba.bookId, a.name FROM book_author ba JOIN author a ON a.id = ba.authorId")?;
        for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.flatten() {
            authors.entry(r.0).or_default().push(r.1);
        }
    }
    let col = |c: &str, dflt: &str| if has(&conn, "book", c) { c.to_string() } else { format!("{dflt} AS {c}") };
    let sql = format!("SELECT id, title, {}, {}, {}, {} FROM book ORDER BY orderIndex, id", col("categoryId", "NULL"), col("totalLines", "NULL"), col("orderIndex", "0"), col("fileType", "'txt'"));
    let mut books = vec![];
    {
        let mut st = conn.prepare(&sql)?;
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?, r.get::<_, Option<i64>>(3)?, r.get::<_, Option<String>>(5)?)))?;
        for (id, title, cat, lines, ft) in rows.flatten() {
            books.push(json!({ "id": id, "title": title, "cats": path_of(cat), "lines": lines, "type": ft.unwrap_or_else(|| "txt".into()), "authors": authors.get(&id).cloned().unwrap_or_default() }));
        }
    }
    let content: &'static str = if has(&conn, "line_content", "content") {
        "line_content"
    } else if has(&conn, "line", "content") {
        "line"
    } else {
        bail!("לא נמצאה עמודת טקסט במאגר")
    };
    let id_range = conn.query_row("SELECT id, bookId, lineIndex FROM line ORDER BY id LIMIT 1", [], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))).map(|(id, b, i)| id == b * 1_048_576 + i + 1).unwrap_or(false);
    let (size, mtime) = sig_of(path);
    dbs().lock().insert(path.to_string(), Db { conn, dict, content, id_range, sig: (size, mtime) });
    Ok(json!({ "meta": meta, "books": books, "size": size, "lastModified": mtime * 1000 }))
}

pub(crate) fn decode(v: rusqlite::types::Value, dict: &Option<Vec<u8>>) -> Result<String> {
    use rusqlite::types::Value as V;
    Ok(match v {
        V::Text(s) => s,
        V::Blob(b) => {
            if b.len() >= 4 && b[0..4] == [0x28, 0xB5, 0x2F, 0xFD] {
                let size = zstd::zstd_safe::get_frame_content_size(&b).ok().flatten().unwrap_or((b.len() * 8) as u64).min(64 * 1024 * 1024) as usize;
                let mut d = match dict {
                    Some(dict) => zstd::bulk::Decompressor::with_dictionary(dict)?,
                    None => zstd::bulk::Decompressor::new()?,
                };
                let out = d.decompress(&b, size.max(16))?;
                String::from_utf8_lossy(&out).into_owned()
            } else {
                String::from_utf8_lossy(&b).into_owned()
            }
        }
        V::Null => String::new(),
        other => format!("{other:?}"),
    })
}

pub fn book_text(path: &str, id: i64, lines: Option<i64>) -> Result<String> {
    if !dbs().lock().contains_key(path) || dbs().lock().get(path).map(|d| d.sig != sig_of(path)).unwrap_or(true) {
        open(path)?;
    }
    let g = dbs().lock();
    let db = g.get(path).ok_or_else(|| anyhow!("המאגר לא נפתח"))?;
    let sql = match (db.content, db.id_range, lines) {
        ("line_content", true, Some(n)) => format!("SELECT content FROM line_content WHERE id BETWEEN {} AND {} ORDER BY id", id * 1_048_576 + 1, id * 1_048_576 + n),
        ("line_content", _, _) => format!("SELECT c.content FROM line l JOIN line_content c ON c.id = l.id WHERE l.bookId = {id} ORDER BY l.lineIndex"),
        _ => format!("SELECT content FROM line WHERE bookId = {id} ORDER BY lineIndex"),
    };
    let mut dec_dict = db.dict.clone();
    if dec_dict.as_ref().map(|d| d.is_empty()).unwrap_or(false) {
        dec_dict = None;
    }
    let mut st = db.conn.prepare(&sql)?;
    let rows = st.query_map([], |r| r.get::<_, rusqlite::types::Value>(0))?;
    let mut out: Vec<String> = Vec::new();
    for v in rows {
        out.push(decode(v?, &dec_dict)?.replace(['\r', '\n'], " "));
    }
    Ok(out.join("\n"))
}

/// Some lines of the books of Otzaria's library, read one after the other (`locks.rs`): a connection of its own, with
/// the dictionary prepared once.
pub(crate) struct Lines {
    conn: Connection,
    dict: Option<zstd::dict::DecoderDictionary<'static>>,
    content: bool,
    titles: HashMap<String, Vec<i64>>,
}

impl Lines {
    pub(crate) fn open(path: &str) -> Result<Lines> {
        let conn = open_conn(path)?;
        if !has(&conn, "book", "title") || !has(&conn, "line", "bookId") {
            bail!("הקובץ אינו מאגר ספרים של אוצריא");
        }
        let dict: Option<Vec<u8>> = if has(&conn, "zstd_dict", "dict") { conn.query_row("SELECT dict FROM zstd_dict LIMIT 1", [], |r| r.get(0)).ok() } else { None };
        let mut titles: HashMap<String, Vec<i64>> = HashMap::new();
        {
            let mut st = conn.prepare("SELECT id, title FROM book")?;
            for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
                let (id, t) = r?;
                titles.entry(t.trim().to_string()).or_default().push(id);
            }
        }
        let content = has(&conn, "line_content", "content");
        Ok(Lines { conn, dict: dict.filter(|d| !d.is_empty()).map(|d| zstd::dict::DecoderDictionary::copy(&d)), content, titles })
    }

    /// The books that may be the one of this number and one of these names (a later version may number them anew).
    pub(crate) fn books_of(&self, id: i64, title: &str, name: &str) -> Vec<i64> {
        let mut v = vec![id];
        v.extend([title, name].iter().filter_map(|t| self.titles.get(*t)).flatten());
        let mut seen = std::collections::HashSet::new();
        v.retain(|x| seen.insert(*x));
        v
    }

    /// Lines `at`…`at + n` of a book, as `book_text` reads them.
    pub(crate) fn run(&self, id: i64, at: usize, n: usize) -> Result<Vec<String>> {
        let sql = if self.content {
            "SELECT c.content FROM line l JOIN line_content c ON c.id = l.id WHERE l.bookId = ?1 AND l.lineIndex >= ?2 AND l.lineIndex < ?3 ORDER BY l.lineIndex"
        } else {
            "SELECT content FROM line WHERE bookId = ?1 AND lineIndex >= ?2 AND lineIndex < ?3 ORDER BY lineIndex"
        };
        let mut st = self.conn.prepare_cached(sql)?;
        let to = i64::try_from(at.saturating_add(n)).unwrap_or(i64::MAX);
        let rows = st.query_map(rusqlite::params![id, at as i64, to], |r| r.get::<_, rusqlite::types::Value>(0))?;
        let mut out = vec![];
        for v in rows {
            let t = match v? {
                rusqlite::types::Value::Blob(b) if b.starts_with(&[0x28, 0xB5, 0x2F, 0xFD]) => {
                    let mut d = match &self.dict {
                        Some(d) => zstd::stream::read::Decoder::with_prepared_dictionary(&b[..], d)?,
                        None => zstd::stream::read::Decoder::with_buffer(&b[..])?,
                    };
                    let mut o = vec![];
                    std::io::Read::read_to_end(&mut d, &mut o)?;
                    String::from_utf8_lossy(&o).into_owned()
                }
                v => decode(v, &None)?,
            };
            out.push(t.replace(['\r', '\n'], " "));
        }
        Ok(out)
    }
}
