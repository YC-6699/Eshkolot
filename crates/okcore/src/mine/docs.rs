//! What the user writes in the program: notebooks (`kind` "notebook") and books (`kind` "book"), each a *document*
//! of the editor (`ui/src/write`). The editor owns the document's form — the JSON of its text, `body`: a document
//! of several texts (`stream`s: the main text, notes with a mark, notes by their opening words, a text side by
//! side, a free text) — and the engine keeps it, its earlier versions, its pictures, and reads it for what is done
//! here: the search in everything written, the Word file (`docx.rs`), and the book in the library (`publish.rs`).
//!
//! Saving is the editor's, every few seconds, with no action of the user. A version is kept by itself: when a
//! save comes and the last kept version is older than [`VER_EVERY_MS`], the text as it was BEFORE that save is
//! kept (compressed); a version the user names is kept for good. A deleted document stays thirty days.
use super::{now, open, plain, writing};
use crate::contract::{lenient, Nothing};
use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

const KEEP_GONE_MS: i64 = 30 * 24 * 3600 * 1000;
/// a version is kept by itself at most this often
const VER_EVERY_MS: i64 = 10 * 60 * 1000;
const DAY_MS: i64 = 24 * 3600 * 1000;
/// the most a picture may weigh
const FILE_MAX: usize = 40 * 1024 * 1024;

/// A document without its text, for the lists.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocInfo"))]
pub struct Info {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// "notebook" or "book"
    pub kind: String,
    pub title: String,
    pub author: String,
    /// the library book it is written on (its path), "" when it stands by itself
    pub base: String,
    /// made, and last changed (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub mt: i64,
    /// how many words it has
    #[cfg_attr(test, ts(type = "number"))]
    pub words: i64,
    /// its first words, for the lists
    pub head: String,
}

/// A document with its text.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDoc"))]
pub struct Doc {
    #[serde(flatten)]
    #[cfg_attr(test, ts(flatten))]
    pub info: Info,
    /// the editor's JSON
    pub body: String,
}

const COLS: &str = "id, kind, title, author, base, t, mt, plain";

fn info(r: &Row) -> rusqlite::Result<Info> {
    let plain: String = r.get(7)?;
    Ok(Info { id: r.get(0)?, kind: r.get(1)?, title: r.get(2)?, author: r.get(3)?, base: r.get(4)?, t: r.get(5)?, mt: r.get(6)?, words: plain.split_whitespace().count() as i64, head: plain.chars().take(160).collect() })
}

fn sweep(db: &Connection) -> Result<()> {
    let old = now() - KEEP_GONE_MS;
    db.execute("DELETE FROM doc_ver WHERE doc IN (SELECT id FROM doc WHERE gone IS NOT NULL AND gone < ?1)", [old])?;
    db.execute("DELETE FROM doc_file WHERE doc IN (SELECT id FROM doc WHERE gone IS NOT NULL AND gone < ?1)", [old])?;
    db.execute("DELETE FROM doc WHERE gone IS NOT NULL AND gone < ?1", [old])?;
    Ok(())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocsArgs {
    /// only notebooks, or only books
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
}

/// The documents, the one changed last first.
pub(crate) fn mine_docs(data: &Path, a: DocsArgs) -> Result<Vec<Info>> {
    let db = open(data)?;
    let mut st = db.prepare(&format!("SELECT {COLS} FROM doc WHERE gone IS NULL AND (?1 IS NULL OR kind = ?1) ORDER BY mt DESC"))?;
    let rows = st.query_map([a.kind], info)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfDoc {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
}

pub(crate) fn body_of(db: &Connection, id: i64) -> Result<(Info, String)> {
    db.query_row(&format!("SELECT {COLS}, body FROM doc WHERE id = ?1 AND gone IS NULL"), [id], |r| Ok((info(r)?, r.get::<_, String>(8)?))).optional()?.context("אין חיבור כזה")
}

/// A document with its text.
pub(crate) fn mine_doc_get(data: &Path, a: OfDoc) -> Result<Doc> {
    let (info, body) = body_of(&open(data)?, a.id)?;
    Ok(Doc { info, body })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocPutArgs<'a> {
    /// its number; 0 or not sent = a new document
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<i64>,
    /// "notebook" or "book" (of a new one; a kept one keeps its kind unless this says otherwise)
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    title: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    author: Option<String>,
    /// the library book it is written on
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    base: Option<String>,
    /// the editor's JSON; not sent = only the details above change
    #[serde(default, borrow)]
    #[cfg_attr(test, ts(optional = nullable, type = "string"))]
    body: Option<&'a str>,
    /// keep the text as it is after this save as a version of this name, for good
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    version: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocPut"))]
pub struct Put {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    #[cfg_attr(test, ts(type = "number"))]
    mt: i64,
}

fn keep_version(db: &Connection, doc: i64, t: i64, label: &str, body: &str) -> Result<()> {
    let z = zstd::encode_all(body.as_bytes(), 6)?;
    db.execute("INSERT INTO doc_ver(doc, t, label, size, body) VALUES(?1, ?2, ?3, ?4, ?5)", params![doc, t, label, body.len() as i64, z])?;
    Ok(())
}

/// The versions kept by themselves thin out as they get old: every one of the last day, one a day of the last
/// month, one a week before that. A version with a name is never taken away.
fn thin(db: &Connection, doc: i64) -> Result<()> {
    let now = now();
    let mut st = db.prepare("SELECT id, t FROM doc_ver WHERE doc = ?1 AND label = '' ORDER BY t DESC")?;
    let rows = st.query_map([doc], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut last_slot = i64::MIN;
    for (id, t) in rows {
        let age = now - t;
        if age <= DAY_MS {
            continue;
        }
        let slot = if age <= 30 * DAY_MS { t / DAY_MS } else { -(t / (7 * DAY_MS)) - 1 };
        if slot == last_slot {
            db.execute("DELETE FROM doc_ver WHERE id = ?1", [id])?;
        }
        last_slot = slot;
    }
    Ok(())
}

/// A document's text becomes another: the text as it was is kept as a version, when none was kept for a while.
fn set_body(db: &Connection, id: i64, old: &str, body: &str, plain: &str, t: i64) -> Result<()> {
    if body == old {
        return Ok(());
    }
    let last: Option<i64> = db.query_row("SELECT MAX(t) FROM doc_ver WHERE doc = ?1", [id], |r| r.get(0))?;
    if last.is_none_or(|l| t - l >= VER_EVERY_MS) && old.len() > 2 {
        keep_version(db, id, t - 1, "", old)?;
        thin(db, id)?;
    }
    db.execute("UPDATE doc SET body = ?2, plain = ?3, mt = ?4 WHERE id = ?1", params![id, body, plain, t])?;
    Ok(())
}

/// The editor's text of a document that has none yet: one text, the main one, with one empty paragraph.
pub(crate) fn empty_body() -> Value {
    json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main", "name": "הטקסט הראשי"}, "content": [{"type": "paragraph"}]}]}})
}

/// A paragraph of plain text, as the editor keeps it.
pub(crate) fn par(text: &str) -> Value {
    if text.is_empty() {
        json!({"type": "paragraph"})
    } else {
        json!({"type": "paragraph", "content": [{"type": "text", "text": text}]})
    }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocAppendArgs {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// the lines brought from the book, as plain text
    lines: Vec<String>,
    /// the book's path, the line and its key there
    path: String,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    i: Option<i64>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    k: Option<String>,
    /// the source as it is written: "בראשית א, ג"
    label: String,
}

/// Words of a book of the library are put at the end of a document that is not open now (the open one takes them
/// itself, at the cursor): "הוסף למחברת" → the time of this save.
pub(crate) fn mine_doc_append(data: &Path, a: DocAppendArgs) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    let (_, old) = body_of(&db, a.id)?;
    let mut v: Value = serde_json::from_str(&old).unwrap_or(Value::Null);
    if v.pointer("/doc/content/0/content").and_then(|c| c.as_array()).is_none() {
        v = empty_body();
    }
    let main = v.pointer_mut("/doc/content/0/content").and_then(|c| c.as_array_mut()).context("the document has no text")?;
    // an empty paragraph the text ends with gives its place to the words brought
    if main.last().is_some_and(|n| kind(n) == "paragraph" && kids(n).is_empty()) {
        main.pop();
    }
    let lines: Vec<Value> = a.lines.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).map(par).collect();
    if lines.is_empty() {
        bail!("אין מה להוסיף");
    }
    main.push(json!({"type": "quote", "attrs": {"path": a.path, "label": a.label, "i": a.i.unwrap_or(-1), "k": a.k.unwrap_or_default()}, "content": lines}));
    main.push(par(""));
    let body = v.to_string();
    let t = now();
    set_body(&db, a.id, &old, &body, &plain_of(&v), t)?;
    Ok(t)
}

/// A new document with this text → its number.
pub(crate) fn create(db: &Connection, kind: &str, title: &str, author: &str, base: &str, body: &Value) -> Result<i64> {
    let t = now();
    db.execute("INSERT INTO doc(kind, title, author, base, body, plain, t, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)", params![kind, title.trim(), author.trim(), base, body.to_string(), plain_of(body), t])?;
    Ok(db.last_insert_rowid())
}

/// Another text for a document, as a save of the editor would put it.
pub(crate) fn replace_body(db: &Connection, id: i64, body: &Value) -> Result<()> {
    let (_, old) = body_of(db, id)?;
    set_body(db, id, &old, &body.to_string(), &plain_of(body), now())
}

/// Saves a document (a new one gets its number) → its number and the time of this save.
pub(crate) fn mine_doc_put(data: &Path, a: DocPutArgs) -> Result<Put> {
    let _g = writing();
    let db = open(data)?;
    let t = now();
    let text = match a.body {
        Some(b) => {
            let v: Value = serde_json::from_str(b).context("the document's text is not JSON")?;
            Some(plain_of(&v))
        }
        None => None,
    };
    let id = a.id.unwrap_or(0);
    if id <= 0 {
        let kind = a.kind.as_deref().unwrap_or("book");
        if kind != "book" && kind != "notebook" {
            bail!("a document is a book or a notebook");
        }
        db.execute(
            "INSERT INTO doc(kind, title, author, base, body, plain, t, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![kind, a.title.as_deref().unwrap_or("").trim(), a.author.as_deref().unwrap_or("").trim(), a.base.as_deref().unwrap_or(""), a.body.unwrap_or("{}"), text.as_deref().unwrap_or(""), t],
        )?;
        let id = db.last_insert_rowid();
        if let (Some(label), Some(body)) = (a.version.as_deref().filter(|l| !l.trim().is_empty()), a.body) {
            keep_version(&db, id, t, label.trim(), body)?;
        }
        sweep(&db)?;
        return Ok(Put { id, mt: t });
    }
    let (_, old) = body_of(&db, id)?;
    if let Some(body) = a.body {
        set_body(&db, id, &old, body, text.as_deref().unwrap_or(""), t)?;
        if let Some(label) = a.version.as_deref().filter(|l| !l.trim().is_empty()) {
            keep_version(&db, id, t, label.trim(), body)?;
        }
    }
    if let Some(x) = &a.title {
        db.execute("UPDATE doc SET title = ?2, mt = ?3 WHERE id = ?1", params![id, x.trim(), t])?;
    }
    if let Some(x) = &a.author {
        db.execute("UPDATE doc SET author = ?2, mt = ?3 WHERE id = ?1", params![id, x.trim(), t])?;
    }
    if let Some(x) = &a.base {
        db.execute("UPDATE doc SET base = ?2, mt = ?3 WHERE id = ?1", params![id, x, t])?;
    }
    if let Some(x) = a.kind.as_deref().filter(|k| *k == "book" || *k == "notebook") {
        db.execute("UPDATE doc SET kind = ?2, mt = ?3 WHERE id = ?1", params![id, x, t])?;
    }
    Ok(Put { id, mt: t })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocDelArgs {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// true = bring a deleted one back; not sent = take it out
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    back: Option<bool>,
}

/// Deletes a document — it stays thirty days and can be brought back (`back`) — → whether it was there.
pub(crate) fn mine_doc_del(data: &Path, a: DocDelArgs) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let n = if a.back == Some(true) { db.execute("UPDATE doc SET gone = NULL WHERE id = ?1 AND gone IS NOT NULL", [a.id])? } else { db.execute("UPDATE doc SET gone = ?2 WHERE id = ?1 AND gone IS NULL", params![a.id, now()])? };
    Ok(n > 0)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocCopyArgs {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// the copy's title (the same when not sent) and kind (a notebook that goes on as a book)
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    title: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
}

/// A copy of a document, with its pictures → the copy's number.
pub(crate) fn mine_doc_copy(data: &Path, a: DocCopyArgs) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    let (i, body) = body_of(&db, a.id)?;
    let kind = a.kind.filter(|k| k == "book" || k == "notebook").unwrap_or(i.kind);
    let t = now();
    let plain: String = db.query_row("SELECT plain FROM doc WHERE id = ?1", [a.id], |r| r.get(0))?;
    db.execute("INSERT INTO doc(kind, title, author, base, body, plain, t, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)", params![kind, a.title.unwrap_or(i.title).trim(), i.author, i.base, body, plain, t])?;
    let id = db.last_insert_rowid();
    db.execute("INSERT INTO doc_file(doc, name, mime, data) SELECT ?2, name, mime, data FROM doc_file WHERE doc = ?1", params![a.id, id])?;
    Ok(id)
}

/// A kept version of a document, without its text.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocVer"))]
pub struct Ver {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    #[cfg_attr(test, ts(type = "number"))]
    t: i64,
    /// the name the user gave it, "" for one kept by itself
    label: String,
    #[cfg_attr(test, ts(type = "number"))]
    size: i64,
}

/// A document's kept versions, the newest first.
pub(crate) fn mine_doc_vers(data: &Path, a: OfDoc) -> Result<Vec<Ver>> {
    let db = open(data)?;
    let mut st = db.prepare("SELECT id, t, label, size FROM doc_ver WHERE doc = ?1 ORDER BY t DESC, id DESC")?;
    let rows = st.query_map([a.id], |r| Ok(Ver { id: r.get(0)?, t: r.get(1)?, label: r.get(2)?, size: r.get(3)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfDocVer {
    /// the version's number
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// true = take the version away
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    del: Option<bool>,
}

/// The text of a kept version (or, with `del`, the version is taken away and "" answered).
pub(crate) fn mine_doc_ver(data: &Path, a: OfDocVer) -> Result<String> {
    let db = open(data)?;
    if a.del == Some(true) {
        let _g = writing();
        db.execute("DELETE FROM doc_ver WHERE id = ?1", [a.id])?;
        return Ok(String::new());
    }
    let z: Vec<u8> = db.query_row("SELECT body FROM doc_ver WHERE id = ?1", [a.id], |r| r.get(0)).optional()?.context("אין גרסה כזאת")?;
    Ok(String::from_utf8(zstd::decode_all(&z[..])?)?)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocFilePut<'a> {
    #[cfg_attr(test, ts(type = "number"))]
    doc: i64,
    /// the file's name as the user had it; the answer is the name it was kept under
    name: String,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    mime: Option<String>,
    /// the file, as base64 (a picture pasted or dropped: the window has only its bytes)
    #[serde(borrow, default)]
    #[cfg_attr(test, ts(optional = nullable))]
    b64: Option<&'a str>,
    /// … or the path of a file of the computer, which is only read
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    path: Option<String>,
}

fn mime_of(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

pub(crate) fn file_put(db: &Connection, doc: i64, name: &str, mime: Option<&str>, bytes: &[u8]) -> Result<String> {
    if bytes.is_empty() {
        bail!("הקובץ ריק");
    }
    if bytes.len() > FILE_MAX {
        bail!("התמונה גדולה מדי (עד 40 MB)");
    }
    let clean: String = name.rsplit(['/', '\\']).next().unwrap_or(name).chars().filter(|c| !c.is_control() && !matches!(c, '"' | '<' | '>' | '|' | '?' | '*' | ':')).collect();
    let clean = if clean.trim().is_empty() { "picture".to_string() } else { clean.trim().to_string() };
    let (stem, ext) = match clean.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (clean.clone(), String::new()),
    };
    // the same picture put in twice is kept once; another picture of the same name gets a name of its own
    let mut kept = clean.clone();
    for n in 2.. {
        let have: Option<Vec<u8>> = db.query_row("SELECT data FROM doc_file WHERE doc = ?1 AND name = ?2", params![doc, kept], |r| r.get(0)).optional()?;
        match have {
            None => break,
            Some(d) if d == bytes => return Ok(kept),
            Some(_) => kept = format!("{stem} ({n}){ext}"),
        }
    }
    db.execute("INSERT INTO doc_file(doc, name, mime, data) VALUES(?1, ?2, ?3, ?4)", params![doc, kept, mime.filter(|m| !m.is_empty()).unwrap_or(mime_of(&kept)), bytes])?;
    Ok(kept)
}

/// Keeps a picture of a document → the name it is kept under (what the document's text names it by).
pub(crate) fn mine_doc_file_put(data: &Path, a: DocFilePut) -> Result<String> {
    let bytes = match (a.b64, &a.path) {
        (Some(b), _) => crate::api::b64_decode(b)?,
        (None, Some(p)) => {
            let size = std::fs::metadata(p).with_context(|| format!("הקובץ לא נמצא: {p}"))?.len();
            if size > FILE_MAX as u64 {
                bail!("התמונה גדולה מדי (עד 40 MB)");
            }
            std::fs::read(p)?
        }
        (None, None) => bail!("לא נשלח קובץ"),
    };
    let _g = writing();
    let db = open(data)?;
    file_put(&db, a.doc, &a.name, a.mime.as_deref(), &bytes)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfDocFile {
    #[cfg_attr(test, ts(type = "number"))]
    doc: i64,
    name: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocFile"))]
pub struct FileOut {
    mime: String,
    b64: String,
}

pub(crate) fn file_of(db: &Connection, doc: i64, name: &str) -> Result<Option<(String, Vec<u8>)>> {
    Ok(db.query_row("SELECT mime, data FROM doc_file WHERE doc = ?1 AND name = ?2", params![doc, name], |r| Ok((r.get(0)?, r.get(1)?))).optional()?)
}

/// A picture of a document.
pub(crate) fn mine_doc_file(data: &Path, a: OfDocFile) -> Result<FileOut> {
    let (mime, bytes) = file_of(&open(data)?, a.doc, &a.name)?.context("אין תמונה כזאת")?;
    Ok(FileOut { mime, b64: crate::feedback::b64(&bytes) })
}

/* ---------- the documents in a backup ---------- */

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocsAllArgs {
    /// with the documents' pictures (a file the user carries away; a backup the program keeps has the text only,
    /// as the pictures stay in the program's data)
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional))]
    files: Option<bool>,
}

/// A whole document as a backup holds it. A document is known by the moment it was made (`t`) and its kind:
/// its number is only its place in this computer's data.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocKept"))]
pub struct Kept {
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub base: String,
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub mt: i64,
    /// the editor's JSON
    pub body: String,
    /// its pictures: [name, mime, base64]
    #[serde(default)]
    pub files: Vec<(String, String, String)>,
}

/// Every document (not the deleted ones), whole, for a backup.
pub(crate) fn mine_docs_all(data: &Path, a: DocsAllArgs) -> Result<Vec<Kept>> {
    let db = open(data)?;
    let mut st = db.prepare("SELECT id, kind, title, author, base, t, mt, body FROM doc WHERE gone IS NULL ORDER BY t")?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, Kept { kind: r.get(1)?, title: r.get(2)?, author: r.get(3)?, base: r.get(4)?, t: r.get(5)?, mt: r.get(6)?, body: r.get(7)?, files: Vec::new() })))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::with_capacity(rows.len());
    for (id, mut k) in rows {
        if a.files == Some(true) {
            let mut fs = db.prepare("SELECT name, mime, data FROM doc_file WHERE doc = ?1 ORDER BY name")?;
            k.files = fs.query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, crate::feedback::b64(&r.get::<_, Vec<u8>>(2)?))))?.collect::<rusqlite::Result<Vec<_>>>()?;
        }
        out.push(k);
    }
    Ok(out)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocsImportArgs {
    rows: Vec<Kept>,
}

/// What an import of documents did.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocsImported"))]
pub struct Imported {
    /// documents that were not here
    added: usize,
    /// documents whose text became the backup's (the text they had is kept as a version of theirs)
    changed: usize,
}

/// Puts a backup's documents back. A document that is here (the same kind, made at the same moment) gets the
/// backup's text, name and details, and the text it had stays among its versions, so nothing written is lost; one
/// that was deleted here comes back; one that is not here is added. Documents the backup does not hold stay.
pub(crate) fn mine_docs_import(data: &Path, a: DocsImportArgs) -> Result<Imported> {
    let _g = writing();
    let db = open(data)?;
    let (mut added, mut changed) = (0, 0);
    for k in &a.rows {
        if k.kind != "notebook" && k.kind != "book" {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&k.body) else { continue };
        let have: Option<(i64, String)> = db.query_row("SELECT id, body FROM doc WHERE kind = ?1 AND t = ?2 ORDER BY id LIMIT 1", params![k.kind, k.t], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let id = match have {
            Some((id, old)) => {
                if old != k.body {
                    if old.len() > 2 {
                        keep_version(&db, id, now(), "לפני שחזור הגיבוי", &old)?;
                    }
                    changed += 1;
                }
                db.execute("UPDATE doc SET title = ?2, author = ?3, base = ?4, body = ?5, plain = ?6, mt = ?7, gone = NULL WHERE id = ?1", params![id, k.title.trim(), k.author.trim(), k.base, k.body, plain_of(&v), k.mt])?;
                id
            }
            None => {
                db.execute("INSERT INTO doc(kind, title, author, base, body, plain, t, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)", params![k.kind, k.title.trim(), k.author.trim(), k.base, k.body, plain_of(&v), k.t, k.mt])?;
                added += 1;
                db.last_insert_rowid()
            }
        };
        for (name, mime, b64) in &k.files {
            let Ok(bytes) = crate::api::b64_decode(b64) else { continue };
            if bytes.is_empty() || bytes.len() > FILE_MAX {
                continue;
            }
            // under the very name the text calls it by
            db.execute("INSERT OR REPLACE INTO doc_file(doc, name, mime, data) VALUES(?1, ?2, ?3, ?4)", params![id, name, mime, bytes])?;
        }
    }
    Ok(Imported { added, changed })
}

/* ---------- reading the editor's JSON ---------- */

/// The editor's document inside the kept JSON (`{v, doc, …}`), or the JSON itself when it is the document.
pub(crate) fn pm_doc(body: &Value) -> &Value {
    match body.get("doc") {
        Some(d) if d.is_object() => d,
        _ => body,
    }
}

/// The node's children.
pub(crate) fn kids(n: &Value) -> &[Value] {
    n.get("content").and_then(|c| c.as_array()).map(|v| v.as_slice()).unwrap_or(&[])
}

pub(crate) fn kind(n: &Value) -> &str {
    n.get("type").and_then(|t| t.as_str()).unwrap_or("")
}

pub(crate) fn attr<'a>(n: &'a Value, k: &str) -> &'a str {
    n.get("attrs").and_then(|a| a.get(k)).and_then(|v| v.as_str()).unwrap_or("")
}

/// Whether a node is a block that holds a line of text (its children are words, not blocks).
pub(crate) fn is_textblock(n: &Value) -> bool {
    matches!(kind(n), "paragraph" | "heading")
}

/// The words of a node and of everything in it, as one line.
pub(crate) fn text_of(n: &Value, out: &mut String) {
    if let Some(t) = n.get("text").and_then(|t| t.as_str()) {
        out.push_str(t);
        return;
    }
    match kind(n) {
        "hard_break" => out.push(' '),
        "fnref" | "image" => {}
        _ => {
            for (i, k) in kids(n).iter().enumerate() {
                if i > 0 && !is_inline(k) {
                    out.push(' ');
                }
                text_of(k, out);
            }
        }
    }
}

fn is_inline(n: &Value) -> bool {
    n.get("text").is_some() || matches!(kind(n), "hard_break" | "fnref" | "image")
}

/// Every line of text of the document, a line a block, for the search.
fn plain_of(body: &Value) -> String {
    fn walk(n: &Value, out: &mut String) {
        if is_textblock(n) {
            let mut line = String::new();
            text_of(n, &mut line);
            let line = line.trim();
            if !line.is_empty() {
                out.push_str(line);
                out.push('\n');
            }
            return;
        }
        if kind(n) == "divider" {
            let l = attr(n, "label");
            if !l.is_empty() {
                out.push_str(l);
                out.push('\n');
            }
        }
        if kind(n) == "quote" {
            let l = attr(n, "label");
            for k in kids(n) {
                walk(k, out);
            }
            if !l.is_empty() {
                out.push_str(l);
                out.push('\n');
            }
            return;
        }
        for k in kids(n) {
            walk(k, out);
        }
    }
    let mut out = String::new();
    walk(pm_doc(body), &mut out);
    out
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocsFindArgs {
    /// words: every one of them must be in the line
    q: String,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
    /// only this document
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    doc: Option<i64>,
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocHit"))]
pub struct Hit {
    #[cfg_attr(test, ts(type = "number"))]
    doc: i64,
    kind: String,
    title: String,
    /// the line found (shortened around the words), and its number among the document's lines
    text: String,
    #[cfg_attr(test, ts(type = "number"))]
    line: usize,
}

/// Lines of the documents that have all the words (without niqqud, as the notes' search): up to 8 a document.
pub(crate) fn mine_docs_find(data: &Path, a: DocsFindArgs) -> Result<Vec<Hit>> {
    let q = plain(&a.q);
    let words: Vec<&str> = q.split(' ').filter(|w| !w.is_empty()).collect();
    if words.is_empty() {
        return Ok(vec![]);
    }
    let db = open(data)?;
    let mut st = db.prepare("SELECT id, kind, title, plain FROM doc WHERE gone IS NULL AND (?1 IS NULL OR kind = ?1) AND (?2 IS NULL OR id = ?2) ORDER BY mt DESC")?;
    let docs = st.query_map(params![a.kind, a.doc], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = vec![];
    for (id, kind, title, text) in docs {
        let mut n = 0;
        if super::has_all(&title, &words) {
            out.push(Hit { doc: id, kind: kind.clone(), title: title.clone(), text: String::new(), line: 0 });
            n += 1;
        }
        for (i, line) in text.lines().enumerate() {
            if n >= 8 {
                break;
            }
            if super::has_all(line, &words) {
                out.push(Hit { doc: id, kind: kind.clone(), title: title.clone(), text: around(line, words[0]), line: i });
                n += 1;
            }
        }
    }
    Ok(out)
}

/// A long line shortened to the part around a word.
fn around(line: &str, word: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= 220 {
        return line.to_string();
    }
    // the place of the word, by the letters that count
    let at = (0..chars.len()).find(|&i| plain(&chars[i..(i + word.chars().count() * 3 + 8).min(chars.len())].iter().collect::<String>()).starts_with(word)).unwrap_or(0);
    let from = at.saturating_sub(80);
    let to = (from + 220).min(chars.len());
    format!("{}{}{}", if from > 0 { "…" } else { "" }, chars[from..to].iter().collect::<String>().trim(), if to < chars.len() { "…" } else { "" })
}

/// How many documents there are, for the Eshkol's first page.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineCounts"))]
pub struct Counts {
    #[cfg_attr(test, ts(type = "number"))]
    notebooks: i64,
    #[cfg_attr(test, ts(type = "number"))]
    books: i64,
    #[cfg_attr(test, ts(type = "number"))]
    notes: i64,
    #[cfg_attr(test, ts(type = "number"))]
    highlights: i64,
}

pub(crate) fn mine_counts(data: &Path, _: Nothing) -> Result<Counts> {
    let db = open(data)?;
    let one = |sql: &str| -> Result<i64> { Ok(db.query_row(sql, [], |r| r.get(0))?) };
    Ok(Counts {
        notebooks: one("SELECT COUNT(*) FROM doc WHERE gone IS NULL AND kind = 'notebook'")?,
        books: one("SELECT COUNT(*) FROM doc WHERE gone IS NULL AND kind = 'book'")?,
        notes: one("SELECT COUNT(*) FROM mark WHERE gone IS NULL AND note IS NOT NULL")?,
        highlights: one("SELECT COUNT(*) FROM mark WHERE gone IS NULL AND note IS NULL")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{args, run};
    use serde_json::json;

    fn body(lines: &[&str]) -> String {
        let pars: Vec<Value> = lines.iter().map(|l| json!({ "type": "paragraph", "content": [{ "type": "text", "text": l }] })).collect();
        json!({ "v": 1, "doc": { "type": "doc", "content": [{ "type": "stream", "attrs": { "id": "main", "kind": "main" }, "content": pars }] } }).to_string()
    }

    #[test]
    fn the_documents_go_into_a_backup_and_come_back() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let body = |w: &str| json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": w}]}]}]}}).to_string();
        let a = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור", "author": "פלוני", "body": body("מילים ראשונות")})).unwrap()["id"].as_i64().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3));
        let b = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "מחברת", "body": body("דברי המחברת")})).unwrap()["id"].as_i64().unwrap();
        run(mine_doc_file_put, d, &json!({"doc": a, "name": "pic.png", "b64": crate::feedback::b64(b"picture bytes")})).unwrap();
        let light = mine_docs_all(d, args(json!({}))).unwrap();
        assert_eq!(light.len(), 2);
        assert!(light[0].files.is_empty());
        let kept = mine_docs_all(d, args(json!({"files": true}))).unwrap();
        assert_eq!(kept[0].files.len(), 1);
        assert_eq!(kept[0].files[0].0, "pic.png");

        // the same documents, put back where nothing changed: nothing is done
        let same = mine_docs_import(d, args(json!({"rows": kept}))).unwrap();
        assert_eq!(same, Imported { added: 0, changed: 0 });

        // one was changed since and the other deleted: the backup's text comes back, the text of now stays a version
        run(mine_doc_put, d, &json!({"id": a, "body": body("מילים אחרות")})).unwrap();
        run(mine_doc_del, d, &json!({"id": b})).unwrap();
        let back = mine_docs_import(d, args(json!({"rows": kept}))).unwrap();
        assert_eq!(back, Imported { added: 0, changed: 1 });
        assert!(run(mine_doc_get, d, &json!({"id": a})).unwrap()["body"].as_str().unwrap().contains("מילים ראשונות"));
        let vers = run(mine_doc_vers, d, &json!({"id": a})).unwrap();
        assert!(vers.as_array().unwrap().iter().any(|v| v["label"] == "לפני שחזור הגיבוי"), "{vers}");
        assert_eq!(mine_docs(d, args(json!({}))).unwrap().len(), 2);

        // on another computer: both are added, with the picture
        let other = tempfile::tempdir().unwrap();
        let o = other.path();
        assert_eq!(mine_docs_import(o, args(json!({"rows": kept}))).unwrap(), Imported { added: 2, changed: 0 });
        let there = mine_docs(o, args(json!({"kind": "book"}))).unwrap();
        assert_eq!(there[0].title, "חיבור");
        assert_eq!(file_of(&open(o).unwrap(), there[0].id, "pic.png").unwrap().unwrap().1, b"picture bytes");
        assert_eq!(mine_docs_import(o, args(json!({"rows": kept}))).unwrap(), Imported { added: 0, changed: 0 });
    }

    #[test]
    fn a_document_is_kept_changed_copied_deleted_and_brought_back() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let put = run(mine_doc_put, d, &json!({ "kind": "notebook", "title": " סוגיית שנים אוחזין ", "body": body(&["שורה ראשונה", "שורה שנייה"]) })).unwrap();
        let id = put["id"].as_i64().unwrap();
        assert!(id > 0);
        let got = mine_doc_get(d, args(json!({ "id": id }))).unwrap();
        assert_eq!((got.info.kind.as_str(), got.info.title.as_str(), got.info.words), ("notebook", "סוגיית שנים אוחזין", 4));
        assert!(got.body.contains("שורה ראשונה"));
        // only the title
        run(mine_doc_put, d, &json!({ "id": id, "title": "שם אחר" })).unwrap();
        let got = mine_doc_get(d, args(json!({ "id": id }))).unwrap();
        assert_eq!(got.info.title, "שם אחר");
        assert!(got.body.contains("שורה ראשונה"));
        // a notebook goes on as a book: a copy, of the other kind
        let copy = mine_doc_copy(d, args(json!({ "id": id, "kind": "book", "title": "הספר" }))).unwrap();
        assert_eq!(mine_docs(d, args(json!({ "kind": "book" }))).unwrap().iter().map(|i| (i.id, i.title.clone())).collect::<Vec<_>>(), vec![(copy, "הספר".to_string())]);
        assert_eq!(mine_docs(d, args(json!({}))).unwrap().len(), 2);
        // deleted, and back
        assert_eq!(run(mine_doc_del, d, &json!({ "id": id })).unwrap(), json!(true));
        assert!(mine_doc_get(d, args(json!({ "id": id }))).is_err());
        assert_eq!(mine_docs(d, args(json!({}))).unwrap().len(), 1);
        assert_eq!(run(mine_doc_del, d, &json!({ "id": id, "back": true })).unwrap(), json!(true));
        assert_eq!(mine_docs(d, args(json!({}))).unwrap().len(), 2);
        // what is no JSON is refused, and a kind that is none
        assert!(run(mine_doc_put, d, &json!({ "id": id, "body": "לא JSON" })).is_err());
        assert!(run(mine_doc_put, d, &json!({ "kind": "אחר", "body": "{}" })).is_err());
        let c = mine_counts(d, Nothing {}).unwrap();
        assert_eq!((c.notebooks, c.books), (1, 1));
    }

    #[test]
    fn versions_are_kept_by_themselves_and_by_name() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let id = run(mine_doc_put, d, &json!({ "kind": "book", "title": "ספר", "body": body(&["נוסח א"]) })).unwrap()["id"].as_i64().unwrap();
        // the first change keeps the text as it was before it
        run(mine_doc_put, d, &json!({ "id": id, "body": body(&["נוסח ב"]) })).unwrap();
        let vers = mine_doc_vers(d, args(json!({ "id": id }))).unwrap();
        assert_eq!(vers.len(), 1);
        assert!(mine_doc_ver(d, args(json!({ "id": vers[0].id }))).unwrap().contains("נוסח א"));
        // a change right after it keeps none; the same text saved again changes nothing
        run(mine_doc_put, d, &json!({ "id": id, "body": body(&["נוסח ג"]) })).unwrap();
        run(mine_doc_put, d, &json!({ "id": id, "body": body(&["נוסח ג"]) })).unwrap();
        assert_eq!(mine_doc_vers(d, args(json!({ "id": id }))).unwrap().len(), 1);
        // a version with a name is the text of now
        run(mine_doc_put, d, &json!({ "id": id, "body": body(&["נוסח ג"]), "version": "לפני העריכה" })).unwrap();
        let vers = mine_doc_vers(d, args(json!({ "id": id }))).unwrap();
        assert_eq!((vers.len(), vers[0].label.as_str()), (2, "לפני העריכה"));
        assert!(mine_doc_ver(d, args(json!({ "id": vers[0].id }))).unwrap().contains("נוסח ג"));
        // old versions kept by themselves thin out; a named one stays
        let db = open(d).unwrap();
        for k in 0..6 {
            db.execute("INSERT INTO doc_ver(doc, t, label, size, body) VALUES(?1, ?2, '', 1, x'00')", params![id, now() - 3 * DAY_MS - k * 3600 * 1000]).unwrap();
        }
        db.execute("INSERT INTO doc_ver(doc, t, label, size, body) VALUES(?1, ?2, 'ישנה', 1, x'00')", params![id, now() - 3 * DAY_MS]).unwrap();
        thin(&db, id).unwrap();
        let left = mine_doc_vers(d, args(json!({ "id": id }))).unwrap();
        assert!(left.iter().any(|v| v.label == "ישנה"));
        assert!(left.iter().filter(|v| v.label.is_empty() && now() - v.t > DAY_MS).count() <= 2, "{}", left.len());
        // taken away
        mine_doc_ver(d, args(json!({ "id": vers[0].id, "del": true }))).unwrap();
        assert!(!mine_doc_vers(d, args(json!({ "id": id }))).unwrap().iter().any(|v| v.label == "לפני העריכה"));
    }

    #[test]
    fn pictures_and_the_search() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let id = run(mine_doc_put, d, &json!({ "kind": "notebook", "title": "מחברת נר חנוכה", "body": body(&["נֵר חנוכה מצוה להניחה", "ענין אחר לגמרי"]) })).unwrap()["id"].as_i64().unwrap();
        let other = run(mine_doc_put, d, &json!({ "kind": "book", "title": "ספר", "body": body(&["אין כאן כלום"]) })).unwrap()["id"].as_i64().unwrap();
        // a picture: kept once, another of the same name beside it
        assert_eq!(run(mine_doc_file_put, d, &json!({ "doc": id, "name": "C:\\x\\ציור.png", "b64": "QUJD" })).unwrap(), json!("ציור.png"));
        assert_eq!(run(mine_doc_file_put, d, &json!({ "doc": id, "name": "ציור.png", "b64": "QUJD" })).unwrap(), json!("ציור.png"));
        assert_eq!(run(mine_doc_file_put, d, &json!({ "doc": id, "name": "ציור.png", "b64": "REVG" })).unwrap(), json!("ציור (2).png"));
        let f = mine_doc_file(d, args(json!({ "doc": id, "name": "ציור (2).png" }))).unwrap();
        assert_eq!((f.mime.as_str(), f.b64.as_str()), ("image/png", "REVG"));
        // a copy takes the pictures along
        let copy = mine_doc_copy(d, args(json!({ "id": id }))).unwrap();
        assert!(mine_doc_file(d, args(json!({ "doc": copy, "name": "ציור.png" }))).is_ok());
        run(mine_doc_del, d, &json!({ "id": copy })).unwrap();
        // the search: without niqqud, every word, in one document or in all; a title too
        let find = |a: Value| mine_docs_find(d, args(a)).unwrap();
        let hits = find(json!({ "q": "חנוכה נר" }));
        assert_eq!(hits.iter().map(|h| (h.doc, h.line)).collect::<Vec<_>>(), vec![(id, 0), (id, 0)]);
        assert_eq!(hits[0].text, "");
        assert!(hits[1].text.contains("מצוה להניחה"));
        assert_eq!(find(json!({ "q": "כלום", "doc": id })).len(), 0);
        assert_eq!(find(json!({ "q": "כלום" }))[0].doc, other);
        assert_eq!(find(json!({ "q": "כלום", "kind": "notebook" })).len(), 0);
        assert_eq!(find(json!({ "q": "  " })).len(), 0);
    }
}
