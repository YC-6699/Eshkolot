//! What the user writes in the program: notebooks (`kind` "notebook") and books (`kind` "book"), each a *document*
//! of the editor (`ui/src/write`). The editor owns the document's form — the JSON of its text, `body`: a document
//! of several texts (`stream`s: the main text, notes with a mark, notes by their opening words, a text side by
//! side, a free text) — and the engine keeps it, its earlier versions, its pictures, and reads it for what is done
//! here: the search in everything written, the Word file (`docx.rs`), and the book in the library (`publish.rs`).
//!
//! Saving is the editor's, every few seconds, with no action of the user. A version is kept by itself: when a
//! save comes and the last kept version is older than [`VER_EVERY_MS`], the text as it was BEFORE that save is
//! kept (compressed); a version the user names is kept for good. A deleted document stays thirty days.
use super::{hollow, now, open, plain, writing};
use crate::contract::{lenient, Nothing};
use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const KEEP_GONE_MS: i64 = 30 * 24 * 3600 * 1000;
/// a version is kept by itself at most this often
const VER_EVERY_MS: i64 = 10 * 60 * 1000;
const DAY_MS: i64 = 24 * 3600 * 1000;
/// the most a picture may weigh
pub(crate) const FILE_MAX: usize = 40 * 1024 * 1024;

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
    /// how many times its text was changed: the editor says which text it began from, so a save over a text another
    /// window wrote meanwhile is known (`mine_doc_put`)
    #[cfg_attr(test, ts(type = "number"))]
    pub rev: i64,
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

/// A list of the documents never reads their whole text: the number of words and the first words are columns of their
/// own, counted once after the text changed (`words` < 0 = not counted yet: then, and only then, the text is read).
const COLS: &str = "id, kind, title, author, base, t, mt, words, head, rev, CASE WHEN words < 0 THEN plain END";

fn counted(plain: &str) -> (i64, String) {
    (plain.split_whitespace().count() as i64, plain.chars().take(160).collect())
}

fn info(r: &Row) -> rusqlite::Result<Info> {
    let (mut words, mut head): (i64, String) = (r.get(7)?, r.get(8)?);
    if words < 0 {
        (words, head) = counted(&r.get::<_, Option<String>>(10)?.unwrap_or_default());
    }
    Ok(Info { id: r.get(0)?, kind: r.get(1)?, title: r.get(2)?, author: r.get(3)?, base: r.get(4)?, t: r.get(5)?, mt: r.get(6)?, words, head, rev: r.get(9)? })
}

/// The document made at this moment (a notebook's item names a document so: its number is another on another computer).
pub(crate) fn by_moment(db: &Connection, t: i64) -> Result<Option<Info>> {
    Ok(db.query_row(&format!("SELECT {COLS} FROM doc WHERE t = ?1 AND kind = 'book' AND gone IS NULL ORDER BY id LIMIT 1"), [t], info).optional()?)
}

fn sweep(db: &Connection) -> Result<()> {
    let old = now() - KEEP_GONE_MS;
    db.execute("DELETE FROM doc_ver WHERE doc IN (SELECT id FROM doc WHERE gone IS NOT NULL AND gone < ?1)", [old])?;
    db.execute("DELETE FROM doc_file WHERE doc IN (SELECT id FROM doc WHERE gone IS NOT NULL AND gone < ?1)", [old])?;
    db.execute("DELETE FROM doc_out WHERE doc IN (SELECT id FROM doc WHERE gone IS NOT NULL AND gone < ?1)", [old])?;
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
    let late: Vec<i64> = db.prepare("SELECT id FROM doc WHERE words < 0 AND gone IS NULL")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    let mut st = db.prepare(&format!("SELECT {COLS} FROM doc WHERE gone IS NULL AND (?1 IS NULL OR kind = ?1) ORDER BY mt DESC"))?;
    let rows = st.query_map([a.kind], info)?.collect::<rusqlite::Result<Vec<_>>>()?;
    // what was counted now is kept, for the text as it was when it was counted
    if !late.is_empty() {
        let _g = writing();
        for i in rows.iter().filter(|i| late.contains(&i.id)) {
            db.execute("UPDATE doc SET words = ?2, head = ?3 WHERE id = ?1 AND rev = ?4 AND words < 0", params![i.id, i.words, i.head, i.rev])?;
        }
    }
    Ok(rows)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfDoc {
    #[cfg_attr(test, ts(type = "number"))]
    pub(crate) id: i64,
}

/// A document as it is kept: one written on a limited book without the book's own text (`hollow.rs`).
pub(crate) fn kept_of(db: &Connection, id: i64) -> Result<(Info, String)> {
    db.query_row(&format!("SELECT {COLS}, body FROM doc WHERE id = ?1 AND gone IS NULL"), [id], |r| Ok((info(r)?, r.get::<_, String>(11)?))).optional()?.context("אין חיבור כזה")
}

/// A document with its whole text.
pub(crate) fn body_of(db: &Connection, id: i64) -> Result<(Info, String)> {
    let (info, body) = kept_of(db, id)?;
    let data = db.path().and_then(|p| Path::new(p).parent()).map(Path::to_path_buf).unwrap_or_default();
    Ok((info, hollow::fill_text(&data, body)))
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
    /// the `rev` of the text the editor began from. When the kept text is no longer that one — another window saved the
    /// document meanwhile — the text about to be written over is kept as a version for good, so neither window's words are lost
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    rev: Option<i64>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocPut"))]
pub struct Put {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    #[cfg_attr(test, ts(type = "number"))]
    mt: i64,
    /// the text's `rev` after this save
    #[cfg_attr(test, ts(type = "number"))]
    rev: i64,
    /// this save went over a text another window wrote, which is now among the document's versions
    over: bool,
}
/// the name of the version kept when a window saves over a text another window wrote
const OTHER_WINDOW: &str = "לפני שמירה מחלון אחר";

pub(crate) fn keep_version(db: &Connection, doc: i64, t: i64, label: &str, body: &str) -> Result<()> {
    let z = zstd::encode_all(body.as_bytes(), 6)?;
    db.execute("INSERT INTO doc_ver(doc, t, label, size, body) VALUES(?1, ?2, ?3, ?4, ?5)", params![doc, t, label, body.len() as i64, z])?;
    Ok(())
}

/// The versions kept by themselves thin out as they get old: every one of the last day, one a day of the last
/// month, one a week before that. A version the user named is never taken away. The texts kept when a window
/// saved over another's thin out the same way, among themselves: two windows typing in turns keep one at every turn.
fn thin(db: &Connection, doc: i64) -> Result<()> {
    thin_of(db, doc, "")?;
    thin_of(db, doc, OTHER_WINDOW)
}

fn thin_of(db: &Connection, doc: i64, label: &str) -> Result<()> {
    let now = now();
    let mut st = db.prepare("SELECT id, t FROM doc_ver WHERE doc = ?1 AND label = ?2 ORDER BY t DESC")?;
    let rows = st.query_map(params![doc, label], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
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
pub(crate) fn set_body(db: &Connection, id: i64, old: &str, body: &str, plain: &str, t: i64) -> Result<()> {
    if body == old {
        return Ok(());
    }
    let last: Option<i64> = db.query_row("SELECT MAX(t) FROM doc_ver WHERE doc = ?1", [id], |r| r.get(0))?;
    if last.is_none_or(|l| t - l >= VER_EVERY_MS) && old.len() > 2 {
        keep_version(db, id, t - 1, "", old)?;
        thin(db, id)?;
    }
    db.execute("UPDATE doc SET body = ?2, plain = ?3, mt = ?4, words = -1, rev = rev + 1 WHERE id = ?1", params![id, body, plain, t])?;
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
/// itself, at the cursor), or into a notebook as a new note: "הוספה למחברת" → the time of this save.
pub(crate) fn mine_doc_append(data: &Path, a: DocAppendArgs) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    let (info, old) = kept_of(&db, a.id)?;
    // a notebook is a collection: the words become a new note of it, with their place
    if info.kind == "notebook" {
        return super::nb::clip(&db, a.id, &a.lines, &a.path, a.i.unwrap_or(-1), a.k.as_deref().unwrap_or(""), &a.label);
    }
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
    let mut own;
    let body = if hollow::src(body).is_some() {
        own = body.clone();
        hollow::hollow(&mut own, None);
        &own
    } else {
        body
    };
    db.execute("INSERT INTO doc(kind, title, author, base, body, plain, t, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)", params![kind, title.trim(), author.trim(), base, body.to_string(), plain_of(body), t])?;
    Ok(db.last_insert_rowid())
}

/// Another text for a document, as a save of the editor would put it.
pub(crate) fn replace_body(db: &Connection, id: i64, body: &Value) -> Result<()> {
    let (_, old) = kept_of(db, id)?;
    set_body(db, id, &old, &body.to_string(), &plain_of(body), now())
}

/// Saves a document (a new one gets its number) → its number and the time of this save.
pub(crate) fn mine_doc_put(data: &Path, a: DocPutArgs) -> Result<Put> {
    let _g = writing();
    let db = open(data)?;
    let t = now();
    let id = a.id.unwrap_or(0);
    let was = if id > 0 { Some(kept_of(&db, id)?) } else { None };
    // (the text of a limited book is taken out before anything is kept or compared)
    let own = a.body.and_then(|b| hollow::hollow_text(b, was.as_ref().map(|w| w.1.as_str())));
    let sent = own.as_deref().or(a.body);
    let text = match sent {
        Some(b) => {
            let v: Value = serde_json::from_str(b).context("the document's text is not JSON")?;
            Some(plain_of(&v))
        }
        None => None,
    };
    let Some((was, old)) = was else {
        let kind = a.kind.as_deref().unwrap_or("book");
        if kind != "book" && kind != "notebook" {
            bail!("a document is a book or a notebook");
        }
        db.execute(
            "INSERT INTO doc(kind, title, author, base, body, plain, t, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![kind, a.title.as_deref().unwrap_or("").trim(), a.author.as_deref().unwrap_or("").trim(), a.base.as_deref().unwrap_or(""), sent.unwrap_or("{}"), text.as_deref().unwrap_or(""), t],
        )?;
        let id = db.last_insert_rowid();
        if let (Some(label), Some(body)) = (a.version.as_deref().filter(|l| !l.trim().is_empty()), sent) {
            keep_version(&db, id, t, label.trim(), body)?;
        }
        sweep(&db)?;
        return Ok(Put { id, mt: t, rev: 0, over: false });
    };
    let mut over = false;
    if let Some(body) = sent {
        // a notebook of items is changed by its own commands only: an editor left open on it by an older version (a
        // tab of another desk, a step back) would write its empty text over every item
        let items = |b: &str| serde_json::from_str::<Value>(b).is_ok_and(|v| super::nb::is_items(&v));
        if items(&old) && !items(body) {
            bail!("זו מחברת של כרטיסים, והיא נפתחת מתוך \"מחברות\" ולא בעורך. דבר לא נשמר מעליה.");
        }
        if a.rev.is_some_and(|r| r != was.rev) && body != old && old.len() > 2 {
            keep_version(&db, id, t - 1, OTHER_WINDOW, &old)?;
            thin(&db, id)?;
            over = true;
        }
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
    Ok(Put { id, mt: t, rev: db.query_row("SELECT rev FROM doc WHERE id = ?1", [id], |r| r.get(0))?, over })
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
    let (i, body) = kept_of(&db, a.id)?;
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
    Ok(hollow::fill_text(data, String::from_utf8(zstd::decode_all(&z[..])?)?))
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

/// A picture of a published document, as its book names it: `<id>-<the moment the document was made>/<name>` (the
/// moment, as a number is another document's on another computer).
pub(crate) fn published_pic(data: &Path, of: &str) -> Result<Option<Vec<u8>>> {
    let Some((doc, name)) = of.split_once('/') else { return Ok(None) };
    let Some((id, t)) = doc.split_once('-').and_then(|(i, t)| Some((i.parse::<i64>().ok()?, t.parse::<i64>().ok()?))) else { return Ok(None) };
    let db = open(data)?;
    let same: Option<i64> = db.query_row("SELECT id FROM doc WHERE id = ?1 AND t = ?2", params![id, t], |r| r.get(0)).optional()?;
    Ok(match same {
        Some(id) => file_of(&db, id, name)?.map(|f| f.1),
        None => None,
    })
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

/* ---------- the documents in the backups the program keeps ---------- */

// A backup the program keeps (`backup.rs`) is a JSON text the window makes, and thirty of them are kept: whole documents
// inside it went through the window at every backup and stood on the disk thirty times over (five long books: 29 MB a
// backup). So such a backup holds only a list of keys, `{keys: […]}`, and each document is kept once, by the sha256 of
// its kept form, compressed, in `<data>/backups/mine`: a document that did not change costs nothing in the next backup.
// The kept documents that no backup lists any more are removed at the next one (as `ykbackup.rs` does for the lesson
// tool's files). A file the user carries away still holds the documents themselves (`mine_docs_all`).

fn kept_store(data: &Path) -> PathBuf {
    data.join("backups").join("mine")
}

fn key_ok(k: &str) -> bool {
    k.len() == 64 && k.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The documents of a backup the program keeps: their keys.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocsKeys"))]
pub struct Keys {
    keys: Vec<String>,
}

/// Keeps every document as it is now (its text, not its pictures, which stay in the program's data) → their keys.
pub(crate) fn mine_docs_keep(data: &Path, _: Nothing) -> Result<Keys> {
    let db = open(data)?;
    let ids: Vec<i64> = db.prepare("SELECT id FROM doc WHERE gone IS NULL ORDER BY t")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    let st = kept_store(data);
    if !ids.is_empty() {
        std::fs::create_dir_all(&st)?;
    }
    let mut keys = Vec::with_capacity(ids.len());
    // one document at a time: all of them at once may be tens of MB
    for id in ids {
        let one = db
            .query_row("SELECT kind, title, author, base, t, mt, body FROM doc WHERE id = ?1 AND gone IS NULL", [id], |r| {
                Ok(Kept { kind: r.get(0)?, title: r.get(1)?, author: r.get(2)?, base: r.get(3)?, t: r.get(4)?, mt: r.get(5)?, body: r.get(6)?, files: Vec::new() })
            })
            .optional()?;
        let Some(k) = one else { continue };
        let text = serde_json::to_vec(&k)?;
        let key: String = Sha256::digest(&text).iter().map(|b| format!("{b:02x}")).collect();
        let dst = st.join(&key);
        if !dst.exists() {
            let part = st.join(format!("{key}.part"));
            std::fs::write(&part, zstd::encode_all(&text[..], 6)?)?;
            std::fs::rename(&part, &dst)?;
        }
        keys.push(key);
    }
    kept_gc(data, &keys, Duration::from_secs(600));
    Ok(Keys { keys })
}

/// Removes the kept documents that neither `keep` nor any backup in `<data>/backups` lists, once they are older than
/// `spare` (the backup of the keys given a moment ago is not written yet).
fn kept_gc(data: &Path, keep: &[String], spare: Duration) {
    // only the list of keys is read of a backup, whatever else it holds
    #[derive(Deserialize)]
    struct Backup {
        #[serde(default)]
        extra: Option<Extra>,
    }
    #[derive(Deserialize)]
    struct Extra {
        #[serde(default)]
        docs: Option<Docs>,
    }
    #[derive(Deserialize)]
    struct Docs {
        #[serde(default)]
        keys: Option<Vec<String>>,
    }
    let mut used: std::collections::HashSet<String> = keep.iter().cloned().collect();
    let Ok(rd) = std::fs::read_dir(data.join("backups")) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        // a backup that cannot be read: nothing is removed this time
        let Ok(bytes) = std::fs::read(&p) else { return };
        let Ok(b) = serde_json::from_slice::<Backup>(&bytes) else { return };
        used.extend(b.extra.and_then(|x| x.docs).and_then(|d| d.keys).unwrap_or_default());
    }
    let Ok(rd) = std::fs::read_dir(kept_store(data)) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if used.contains(&name) {
            continue;
        }
        let old = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| SystemTime::now().duration_since(t).ok()).is_none_or(|d| d >= spare);
        if old && (key_ok(&name) || name.strip_suffix(".part").is_some_and(key_ok)) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// A kept document, by its key.
fn kept_read(data: &Path, key: &str) -> Option<Kept> {
    if !key_ok(key) {
        return None;
    }
    let z = std::fs::read(kept_store(data).join(key)).ok()?;
    serde_json::from_slice(&zstd::decode_all(&z[..]).ok()?).ok()
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocsImportArgs {
    /// the documents themselves (a file the user carried here)
    rows: Vec<Kept>,
    /// and the documents a backup the program keeps lists by their keys (`mine_docs_keep`)
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    keys: Option<Vec<String>>,
}

/// What an import of documents did.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocsImported"))]
pub struct Imported {
    /// documents that were not here
    added: usize,
    /// documents whose text became the backup's (the text they had is kept as a version of theirs)
    changed: usize,
    /// documents the backup lists that are no longer kept (the program's folder of backups was emptied by hand)
    missing: usize,
}

/// Puts a backup's documents back. A document that is here (the same kind, made at the same moment) gets the
/// backup's text, name and details, and the text it had stays among its versions, so nothing written is lost; one
/// that was deleted here comes back; one that is not here is added. Documents the backup does not hold stay.
pub(crate) fn mine_docs_import(data: &Path, a: DocsImportArgs) -> Result<Imported> {
    let mut rows = a.rows;
    let mut missing = 0;
    for key in a.keys.unwrap_or_default() {
        match kept_read(data, &key) {
            Some(k) => rows.push(k),
            None => missing += 1,
        }
    }
    let _g = writing();
    let db = open(data)?;
    let (mut added, mut changed) = (0, 0);
    for k in &mut rows {
        if k.kind != "notebook" && k.kind != "book" {
            continue;
        }
        if let Some(own) = hollow::hollow_text(&k.body, None) {
            k.body = own;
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
                db.execute(
                    "UPDATE doc SET title = ?2, author = ?3, base = ?4, body = ?5, plain = ?6, mt = ?7, gone = NULL, words = -1, rev = rev + 1 WHERE id = ?1",
                    params![id, k.title.trim(), k.author.trim(), k.base, k.body, plain_of(&v), k.mt],
                )?;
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
    Ok(Imported { added, changed, missing })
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
pub(crate) fn plain_of(body: &Value) -> String {
    /// The side headings that stand in a block: their words are an attribute, each a line of its own.
    fn sides(n: &Value, out: &mut String) {
        if kind(n) == "sideh" {
            let t = attr(n, "text").trim();
            if !t.is_empty() {
                out.push_str(t);
                out.push('\n');
            }
            return;
        }
        for k in kids(n) {
            sides(k, out);
        }
    }
    fn walk(n: &Value, out: &mut String) {
        if is_textblock(n) {
            let mut line = String::new();
            text_of(n, &mut line);
            let line = line.trim();
            if !line.is_empty() {
                out.push_str(line);
                out.push('\n');
            }
            sides(n, out);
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
    if super::nb::is_items(body) {
        return super::nb::plain_body(body);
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
        assert_eq!(same, Imported { added: 0, changed: 0, missing: 0 });

        // one was changed since and the other deleted: the backup's text comes back, the text of now stays a version
        run(mine_doc_put, d, &json!({"id": a, "body": body("מילים אחרות")})).unwrap();
        run(mine_doc_del, d, &json!({"id": b})).unwrap();
        let back = mine_docs_import(d, args(json!({"rows": kept}))).unwrap();
        assert_eq!(back, Imported { added: 0, changed: 1, missing: 0 });
        assert!(run(mine_doc_get, d, &json!({"id": a})).unwrap()["body"].as_str().unwrap().contains("מילים ראשונות"));
        let vers = run(mine_doc_vers, d, &json!({"id": a})).unwrap();
        assert!(vers.as_array().unwrap().iter().any(|v| v["label"] == "לפני שחזור הגיבוי"), "{vers}");
        assert_eq!(mine_docs(d, args(json!({}))).unwrap().len(), 2);

        // on another computer: both are added, with the picture
        let other = tempfile::tempdir().unwrap();
        let o = other.path();
        assert_eq!(mine_docs_import(o, args(json!({"rows": kept}))).unwrap(), Imported { added: 2, changed: 0, missing: 0 });
        let there = mine_docs(o, args(json!({"kind": "book"}))).unwrap();
        assert_eq!(there[0].title, "חיבור");
        assert_eq!(file_of(&open(o).unwrap(), there[0].id, "pic.png").unwrap().unwrap().1, b"picture bytes");
        assert_eq!(mine_docs_import(o, args(json!({"rows": kept}))).unwrap(), Imported { added: 0, changed: 0, missing: 0 });
    }

    #[test]
    fn the_words_of_a_side_heading_are_searched_and_counted() {
        let v = json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "content": [
            {"type": "paragraph", "content": [{"type": "sideh", "attrs": {"text": "כותרת בשוליים"}}, {"type": "text", "text": "שורה ראשונה"}]}
        ]}]}});
        assert_eq!(plain_of(&v), "שורה ראשונה\nכותרת בשוליים\n");
    }

    #[test]
    fn a_backup_the_program_keeps_holds_each_document_once() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let a = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור", "body": body(&["שורה מספר 1"])})).unwrap()["id"].as_i64().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3));
        run(mine_doc_put, d, &json!({"kind": "notebook", "title": "מחברת", "body": body(&["שורה מספר 2"])})).unwrap();
        let backup = |name: &str, keys: &[String]| std::fs::write(d.join("backups").join(name), json!({"kind": "settings", "reader": {}, "extra": {"docs": {"keys": keys}}}).to_string()).unwrap();
        let kept_files = || std::fs::read_dir(kept_store(d)).unwrap().count();

        let first = mine_docs_keep(d, Nothing {}).unwrap().keys;
        assert_eq!((first.len(), kept_files()), (2, 2));
        backup("auto-1.json", &first);
        // nothing changed: the next backup keeps nothing more
        assert_eq!(mine_docs_keep(d, Nothing {}).unwrap().keys, first);
        assert_eq!(kept_files(), 2);
        // one document changed: only it is kept again, and what the first backup lists stays
        run(mine_doc_put, d, &json!({"id": a, "body": body(&["שורה מספר 3"])})).unwrap();
        let second = mine_docs_keep(d, Nothing {}).unwrap().keys;
        assert_eq!((second.iter().filter(|k| first.contains(k)).count(), kept_files()), (1, 3));
        backup("auto-2.json", &second);

        // the first backup put back: the text of then, the text of now among the versions
        let back = mine_docs_import(d, args(json!({"rows": [], "keys": first}))).unwrap();
        assert_eq!(back, Imported { added: 0, changed: 1, missing: 0 });
        assert!(run(mine_doc_get, d, &json!({"id": a})).unwrap()["body"].as_str().unwrap().contains("שורה מספר 1"));
        // a key that is not kept, or is no key at all, is counted and nothing else
        let none = mine_docs_import(d, args(json!({"rows": [], "keys": ["0".repeat(64), "../auto-1.json"]}))).unwrap();
        assert_eq!(none, Imported { added: 0, changed: 0, missing: 2 });

        // a kept document that no backup lists any more is removed, once it is not of this moment
        std::fs::remove_file(d.join("backups").join("auto-1.json")).unwrap();
        kept_gc(d, &second, Duration::ZERO);
        assert_eq!(kept_files(), 2);
        // and while a backup cannot be read nothing is removed
        std::fs::write(d.join("backups").join("auto-3.json"), "{").unwrap();
        kept_gc(d, &[], Duration::ZERO);
        assert_eq!(kept_files(), 2);
    }

    #[test]
    fn a_save_over_a_text_another_window_wrote_keeps_that_text() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let put = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור", "body": body(&["שורה מספר 1"])})).unwrap();
        let (id, rev) = (put["id"].as_i64().unwrap(), run(mine_doc_get, d, &json!({"id": put["id"]})).unwrap()["rev"].as_i64().unwrap());
        // two windows began from the same text; the first saves, and its answer says the text's number of now
        let one = run(mine_doc_put, d, &json!({"id": id, "rev": rev, "body": body(&["שורה מספר 1", "מהחלון הראשון"])})).unwrap();
        assert_eq!((one["rev"].as_i64().unwrap(), one["over"].as_bool()), (rev + 1, Some(false)));
        let labels = || run(mine_doc_vers, d, &json!({"id": id})).unwrap().as_array().unwrap().iter().map(|v| v["label"].as_str().unwrap_or("").to_string()).collect::<Vec<_>>();
        assert!(!labels().iter().any(|l| l == OTHER_WINDOW));
        // it saves again, from its own text: nothing to keep
        let again = run(mine_doc_put, d, &json!({"id": id, "rev": one["rev"], "body": body(&["שורה מספר 1", "מהחלון הראשון", "ועוד"])})).unwrap();
        assert!(!labels().iter().any(|l| l == OTHER_WINDOW));
        // the second window saves over it, still from the first text: the text it writes over is kept, for good
        let two = run(mine_doc_put, d, &json!({"id": id, "rev": rev, "body": body(&["שורה מספר 1", "מהחלון השני"])})).unwrap();
        assert_eq!((two["rev"].as_i64().unwrap(), two["over"].as_bool()), (again["rev"].as_i64().unwrap() + 1, Some(true)));
        let vers = run(mine_doc_vers, d, &json!({"id": id})).unwrap();
        let kept = vers.as_array().unwrap().iter().find(|v| v["label"] == OTHER_WINDOW).expect("the version");
        let text = run(mine_doc_ver, d, &json!({"id": kept["id"]})).unwrap();
        assert!(text.to_string().contains("מהחלון הראשון"), "{text}");
        // a change of the name alone does not count as another text
        let named = run(mine_doc_put, d, &json!({"id": id, "title": "שם אחר"})).unwrap();
        assert_eq!(named["rev"], two["rev"]);
    }

    #[test]
    fn the_list_of_documents_counts_a_text_once() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור", "body": body(&["שורה מספר 1", "שורה מספר 2"])})).unwrap()["id"].as_i64().unwrap();
        let counted = || open(d).unwrap().query_row("SELECT words FROM doc WHERE id = ?1", [id], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(counted(), -1);
        let list = mine_docs(d, args(json!({}))).unwrap();
        assert_eq!((list[0].words, list[0].head.split_whitespace().collect::<Vec<_>>().join(" ")), (6, "שורה מספר 1 שורה מספר 2".to_string()));
        assert_eq!(counted(), 6);
        assert_eq!(mine_docs(d, args(json!({}))).unwrap()[0].words, 6);
        // the text changed: counted anew
        run(mine_doc_put, d, &json!({"id": id, "body": body(&["שורה מספר 1"])})).unwrap();
        assert_eq!(counted(), -1);
        assert_eq!(mine_docs(d, args(json!({}))).unwrap()[0].words, 3);
        // a database of before these columns gets them
        let old = tempfile::tempdir().unwrap();
        let o = old.path();
        rusqlite::Connection::open(o.join("mine.sqlite"))
            .unwrap()
            .execute_batch(
                "CREATE TABLE doc(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '',
                   base TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '{}', plain TEXT NOT NULL DEFAULT '', t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER);
                 INSERT INTO doc(kind, title, body, plain, t, mt) VALUES('book', 'ישן', '{}', 'שורה מספר 9', 5, 5);",
            )
            .unwrap();
        let list = mine_docs(o, args(json!({}))).unwrap();
        assert_eq!((list[0].title.as_str(), list[0].words, list[0].rev), ("ישן", 3, 0));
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
        // and so do the texts kept when a window saved over another's, among themselves
        for k in 0..6 {
            db.execute("INSERT INTO doc_ver(doc, t, label, size, body) VALUES(?1, ?2, ?3, 1, x'00')", params![id, now() - 3 * DAY_MS - k * 3600 * 1000, OTHER_WINDOW]).unwrap();
        }
        db.execute("INSERT INTO doc_ver(doc, t, label, size, body) VALUES(?1, ?2, ?3, 1, x'00')", params![id, now() - 1000, OTHER_WINDOW]).unwrap();
        thin(&db, id).unwrap();
        let other = |old: bool| {
            let n: i64 = db.query_row("SELECT COUNT(*) FROM doc_ver WHERE doc = ?1 AND label = ?2 AND (t < ?3) = ?4", params![id, OTHER_WINDOW, now() - DAY_MS, old], |r| r.get(0)).unwrap();
            n
        };
        assert!((1..=2).contains(&other(true)), "{}", other(true));
        assert_eq!(other(false), 1);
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
