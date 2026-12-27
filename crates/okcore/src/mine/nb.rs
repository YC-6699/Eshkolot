//! A notebook: a collection of the things the user gathered for one subject — NOT a text that is written (the owner's
//! decision, Dec 27 2026). Its *items*, in the user's own order: a short note (`note`, which may carry the place in
//! a book its words were taken from), a link to a book or to a place in one (`link`), a document that is being
//! written (`doc`), a note or a highlight the user made on a book (`mark`), a saved search (`search`), a task with
//! its done mark (`task`), a picture with a caption (`image`), a file of the computer (`file`: only its path is
//! kept, the file is never read, copied or touched), a web address (`url`) and a divider with a name (`div`, "חוצץ").
//!
//! A notebook is still a row of the documents (`docs.rs`, kind "notebook"): its name, the list, the deletion with its
//! undo, the copy, the earlier versions, the pictures and the backups are the documents' own, and its `body` is
//! `{"nb": 1, "seq": n, "items": [...]}`. A notebook of the form before — a text of the editor — becomes items the
//! first time it is read ([`convert`]): every source gathered a note with its link, the words written between them
//! notes, a divider a divider; the text as it was stays among the notebook's versions, and one that held what a note
//! cannot (a table, a picture, notes of its own) is also kept whole as a book that is being written, attached to the
//! notebook. Nothing is deleted.
use super::docs::{self, attr, body_of, is_textblock, kids, kind, pm_doc, text_of, Info};
use super::marks::Mark;
use super::{now, open, writing};
use crate::contract::lenient;
use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

const KEEP_GONE_MS: i64 = 30 * 24 * 3600 * 1000;
/// the name of the version that keeps a notebook's text as it was written in the editor
const BEFORE: &str = "המחברת כפי שנכתבה כמסמך";
const KINDS: [&str; 10] = ["note", "link", "doc", "mark", "search", "task", "image", "file", "url", "div"];

/// One thing of a notebook.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineNbItem"))]
#[serde(default)]
pub struct Item {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// note | link | doc | mark | search | task | image | file | url | div
    pub kind: String,
    /// the words: a note's, a task's, a picture's caption, the name given to a link, a file, an address or a search,
    /// a divider's name
    pub text: String,
    /// a book's path in the library (note, link), a file's path on the computer (file), the address (url), the
    /// picture's name among the notebook's files (image)
    pub path: String,
    /// the place in a book as it is written: "בראשית א, ג"
    pub label: String,
    /// the passage's number in the book (−1 = the book itself) and its key when it has one
    #[cfg_attr(test, ts(type = "number"))]
    pub i: i64,
    pub k: String,
    /// a document or a mark, named by the moment it was made (its number is another on another computer)
    #[cfg_attr(test, ts(type = "number"))]
    pub of: i64,
    /// a saved search: the search itself, the window's JSON text
    pub q: String,
    /// a task that was done
    pub done: bool,
    /// made, and last changed (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub mt: i64,
    /// deleted then (it stays thirty days: the undo)
    #[cfg_attr(test, ts(optional = nullable, type = "number"))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gone: Option<i64>,
}

struct Book {
    seq: i64,
    items: Vec<Item>,
}

fn body_text(b: &Book) -> String {
    json!({"nb": 1, "seq": b.seq, "items": b.items}).to_string()
}

/// The words of a notebook's items, a line each, for the search and the list's first words.
pub(crate) fn plain_body(body: &Value) -> String {
    let mut out = String::new();
    for it in body.get("items").and_then(|i| i.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
        if it.get("gone").is_some_and(|g| !g.is_null()) {
            continue;
        }
        for key in ["text", "label"] {
            for line in it.get(key).and_then(|t| t.as_str()).unwrap_or("").lines().map(str::trim).filter(|l| !l.is_empty()) {
                out.push_str(line);
                out.push('\n');
            }
        }
    }
    out
}

/// Whether a document's kept text is a notebook's items.
pub(crate) fn is_items(body: &Value) -> bool {
    body.get("nb").is_some()
}

/// A notebook written in the editor, as items → the items, and whether it held what an item cannot.
fn convert(body: &Value, t0: i64) -> (Vec<Item>, bool) {
    struct Out {
        items: Vec<Item>,
        free: Vec<String>,
        rich: bool,
        t: i64,
    }
    impl Out {
        fn push(&mut self, mut it: Item) {
            self.t += 1;
            it.id = self.items.len() as i64 + 1;
            it.i = if it.kind == "note" && !it.path.is_empty() { it.i } else { -1 };
            it.t = self.t;
            it.mt = self.t;
            self.items.push(it);
        }
        fn flush(&mut self) {
            if !self.free.is_empty() {
                let text = std::mem::take(&mut self.free).join("\n");
                self.push(Item { kind: "note".into(), text, ..Item::default() });
            }
        }
    }
    fn lines_of(n: &Value, out: &mut Vec<String>, rich: &mut bool) {
        if is_textblock(n) {
            let mut line = String::new();
            text_of(n, &mut line);
            if kids(n).iter().any(|k| matches!(kind(k), "image" | "fnref")) {
                *rich = true;
            }
            out.push(line.trim().to_string());
            return;
        }
        if !matches!(kind(n), "quote" | "bullet_list" | "ordered_list" | "list_item" | "blockquote") {
            *rich = true;
        }
        for k in kids(n) {
            lines_of(k, out, rich);
        }
    }
    let mut o = Out { items: vec![], free: vec![], rich: false, t: t0 };
    let streams = kids(pm_doc(body));
    for (n, stream) in streams.iter().enumerate() {
        if n > 0 {
            // a notes text, a commentary: a note holds none of them
            if kids(stream).iter().any(|b| !kids(b).is_empty()) {
                o.rich = true;
            }
            continue;
        }
        for block in kids(stream) {
            match kind(block) {
                "quote" => {
                    o.flush();
                    let mut lines = vec![];
                    lines_of(block, &mut lines, &mut o.rich);
                    let i = block.pointer("/attrs/i").and_then(|v| v.as_i64()).unwrap_or(-1);
                    o.push(Item {
                        kind: "note".into(),
                        text: lines.into_iter().filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n"),
                        path: attr(block, "path").into(),
                        label: attr(block, "label").into(),
                        i,
                        k: attr(block, "k").into(),
                        ..Item::default()
                    });
                }
                "divider" => {
                    o.flush();
                    o.push(Item { kind: "div".into(), text: attr(block, "label").into(), ..Item::default() });
                }
                _ => {
                    let mut lines = vec![];
                    lines_of(block, &mut lines, &mut o.rich);
                    for l in lines {
                        // an empty line between the words written: what follows is another note
                        if l.is_empty() {
                            o.flush();
                        } else {
                            o.free.push(l);
                        }
                    }
                }
            }
        }
    }
    o.flush();
    (o.items, o.rich)
}

/// The notebook's items as they are kept; one written in the editor becomes items now, and is kept so.
fn load(db: &Connection, id: i64) -> Result<(Info, String, Book)> {
    let (info, old) = body_of(db, id)?;
    if info.kind != "notebook" {
        bail!("זו לא מחברת");
    }
    let v: Value = serde_json::from_str(&old).unwrap_or(Value::Null);
    if is_items(&v) {
        let items: Vec<Item> = v.get("items").cloned().map(serde_json::from_value).transpose().unwrap_or_default().unwrap_or_default();
        let seq = v.get("seq").and_then(|s| s.as_i64()).unwrap_or(0).max(items.iter().map(|i| i.id).max().unwrap_or(0));
        return Ok((info, old, Book { seq, items }));
    }
    let (mut items, rich) = convert(&v, info.t);
    // all of it or nothing: a program closed in the middle must not leave the copy made and the notebook as it was
    let tx = db.unchecked_transaction()?;
    if rich {
        // what a note cannot hold is not lost: the text as it was goes on as a book that is being written, with its
        // pictures, and the notebook holds it
        let t = now();
        db.execute("INSERT INTO doc(kind, title, author, base, body, plain, t, mt) SELECT 'book', title, author, base, body, plain, ?2, ?2 FROM doc WHERE id = ?1", params![id, t])?;
        let copy = db.last_insert_rowid();
        db.execute("INSERT INTO doc_file(doc, name, mime, data) SELECT ?2, name, mime, data FROM doc_file WHERE doc = ?1", params![id, copy])?;
        items.insert(0, Item { id: items.len() as i64 + 1, kind: "doc".into(), of: t, i: -1, t: info.t, mt: info.t, ..Item::default() });
    }
    let book = Book { seq: items.len() as i64, items };
    if !items_empty(&v) {
        docs::keep_version(db, id, now() - 1, BEFORE, &old)?;
    }
    let body = body_text(&book);
    // the time it was changed last stays: becoming items is no change of the user's
    db.execute("UPDATE doc SET body = ?2, plain = ?3, words = -1, rev = rev + 1 WHERE id = ?1", params![id, body, plain_body(&json!({"items": book.items}))])?;
    tx.commit()?;
    Ok((info, body, book))
}

/// Whether a text of the editor holds nothing at all (a notebook just made).
fn items_empty(v: &Value) -> bool {
    let mut s = String::new();
    text_of(pm_doc(v), &mut s);
    s.trim().is_empty() && !v.to_string().contains("\"image\"")
}

fn store(db: &Connection, id: i64, old: &str, book: &mut Book) -> Result<i64> {
    let t = now();
    book.items.retain(|i| i.gone.is_none_or(|g| t - g < KEEP_GONE_MS));
    let body = body_text(book);
    docs::set_body(db, id, old, &body, &plain_body(&json!({"items": book.items})), t)?;
    Ok(t)
}

/// A notebook as it is shown: its items in their order, and the documents and the marks they name as they are now.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineNb"))]
pub struct Nb {
    pub info: Info,
    pub items: Vec<Item>,
    /// the documents the items of kind `doc` name (an item whose document is not here: it was deleted)
    pub docs: Vec<Info>,
    /// the marks the items of kind `mark` name
    pub marks: Vec<Mark>,
    /// the version that keeps the text of a notebook an older version wrote in the editor (`mine_doc_ver` reads it)
    #[cfg_attr(test, ts(type = "number | null"))]
    pub before: Option<i64>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfNb {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
}

pub(crate) fn mine_nb(data: &Path, a: OfNb) -> Result<Nb> {
    let _g = writing();
    let db = open(data)?;
    let (mut info, _, book) = load(&db, a.id)?;
    info.rev = db.query_row("SELECT rev FROM doc WHERE id = ?1", [a.id], |r| r.get(0))?;
    let items: Vec<Item> = book.items.into_iter().filter(|i| i.gone.is_none()).collect();
    let mut docs = vec![];
    let mut marks = vec![];
    for it in &items {
        match it.kind.as_str() {
            "doc" => docs.extend(docs::by_moment(&db, it.of)?),
            "mark" => marks.extend(super::marks::by_moment(&db, it.of)?),
            _ => {}
        }
    }
    // not for a notebook that held what a note cannot: that one is already kept whole as a book, pictures and all
    let before = db.query_row("SELECT id, body FROM doc_ver WHERE doc = ?1 AND label = ?2 ORDER BY t LIMIT 1", params![a.id, BEFORE], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?))).optional()?;
    let plain = |z: &[u8]| zstd::decode_all(z).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).is_some_and(|v| !convert(&v, 0).1);
    let before = before.filter(|(_, z)| plain(z)).map(|(id, _)| id);
    Ok(Nb { info, items, docs, marks, before })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct NbPutArgs {
    /// the notebook
    #[cfg_attr(test, ts(type = "number"))]
    nb: i64,
    /// the item to change; none = a new one, of `kind`
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<i64>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    text: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    path: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    label: Option<String>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    i: Option<i64>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    k: Option<String>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    of: Option<i64>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    done: Option<bool>,
    /// a new item's place: right after this item (0 = first); not sent = last
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    after: Option<i64>,
}

/// Adds an item to a notebook, or changes one → the item as it is kept.
pub(crate) fn mine_nb_put(data: &Path, a: NbPutArgs) -> Result<Item> {
    let _g = writing();
    let db = open(data)?;
    let (_, old, mut book) = load(&db, a.nb)?;
    let t = now();
    let at = match a.id.filter(|i| *i > 0) {
        Some(id) => book.items.iter().position(|i| i.id == id && i.gone.is_none()).context("הפריט כבר לא במחברת")?,
        None => {
            let kind = a.kind.clone().unwrap_or_default();
            if !KINDS.contains(&kind.as_str()) {
                bail!("a notebook has no item of the kind \"{kind}\"");
            }
            book.seq += 1;
            let it = Item { id: book.seq, kind, i: -1, t, ..Item::default() };
            let at = match a.after {
                Some(0) => 0,
                Some(after) => book.items.iter().position(|i| i.id == after).map(|p| p + 1).unwrap_or(book.items.len()),
                None => book.items.len(),
            };
            book.items.insert(at, it);
            at
        }
    };
    let it = &mut book.items[at];
    if let Some(x) = a.text {
        it.text = x.trim().to_string();
    }
    if let Some(x) = a.path {
        it.path = x;
    }
    if let Some(x) = a.label {
        it.label = x.trim().to_string();
    }
    if let Some(x) = a.i {
        it.i = x;
    }
    if let Some(x) = a.k {
        it.k = x;
    }
    if let Some(x) = a.of {
        it.of = x;
    }
    if let Some(x) = a.q {
        it.q = x;
    }
    if let Some(x) = a.done {
        it.done = x;
    }
    it.mt = t;
    let out = it.clone();
    store(&db, a.nb, &old, &mut book)?;
    Ok(out)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct NbDelArgs {
    #[cfg_attr(test, ts(type = "number"))]
    nb: i64,
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// the deletion is undone
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    back: Option<bool>,
}

/// Takes an item out of a notebook (it stays thirty days, so the deletion can be undone), or puts it back. What the
/// item names — a book, a document, a mark, a file — is never touched.
pub(crate) fn mine_nb_del(data: &Path, a: NbDelArgs) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let (_, old, mut book) = load(&db, a.nb)?;
    let back = a.back.unwrap_or(false);
    let Some(it) = book.items.iter_mut().find(|i| i.id == a.id) else { return Ok(false) };
    it.gone = if back { None } else { Some(now()) };
    store(&db, a.nb, &old, &mut book)?;
    Ok(true)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct NbOrderArgs {
    #[cfg_attr(test, ts(type = "number"))]
    nb: i64,
    /// the items in their new order (one not named keeps its place after them)
    #[cfg_attr(test, ts(type = "Array<number>"))]
    ids: Vec<i64>,
}

/// The user's own order of a notebook's items.
pub(crate) fn mine_nb_order(data: &Path, a: NbOrderArgs) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let (_, old, mut book) = load(&db, a.nb)?;
    let place = |id: i64| a.ids.iter().position(|x| *x == id).unwrap_or(usize::MAX);
    book.items.sort_by_key(|i| place(i.id));
    store(&db, a.nb, &old, &mut book)?;
    Ok(true)
}

/// Words of a book go into a notebook as a new note that holds them, with the place they were taken from.
pub(crate) fn clip(db: &Connection, nb: i64, lines: &[String], path: &str, i: i64, k: &str, label: &str) -> Result<i64> {
    let (_, old, mut book) = load(db, nb)?;
    let text = lines.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n");
    if text.is_empty() {
        bail!("אין מה להוסיף");
    }
    let t = now();
    book.seq += 1;
    book.items.push(Item { id: book.seq, kind: "note".into(), text, path: path.into(), label: label.trim().into(), i, k: k.into(), t, mt: t, ..Item::default() });
    store(db, nb, &old, &mut book)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{args, run};
    use crate::mine::docs::{mine_doc_append, mine_doc_put, mine_doc_vers, mine_docs, mine_docs_find};

    fn old_body() -> String {
        let par = |t: &str| if t.is_empty() { json!({"type": "paragraph"}) } else { json!({"type": "paragraph", "content": [{"type": "text", "text": t}]}) };
        json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
            par("שורה ראשונה שנכתבה"), par("שורה שנייה שנכתבה"), par(""), par("פתק אחר"),
            {"type": "quote", "attrs": {"path": "lib/book.txt", "label": "ספר הדוגמה א, ב", "i": 7, "k": "1:2"}, "content": [par("מילים מן הספר")]},
            {"type": "divider", "attrs": {"label": "נושא שני"}},
            par("אחרי החוצץ"), par(""),
        ]}]}})
        .to_string()
    }

    #[test]
    fn a_notebook_written_in_the_editor_becomes_items_and_nothing_is_lost() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "נושא", "body": old_body()})).unwrap()["id"].as_i64().unwrap();
        let nb = mine_nb(d, args(json!({"id": id}))).unwrap();
        let kinds: Vec<&str> = nb.items.iter().map(|i| i.kind.as_str()).collect();
        assert_eq!(kinds, ["note", "note", "note", "div", "note"]);
        assert_eq!(nb.items[0].text, "שורה ראשונה שנכתבה\nשורה שנייה שנכתבה");
        assert_eq!(nb.items[1].text, "פתק אחר");
        assert_eq!((nb.items[2].text.as_str(), nb.items[2].path.as_str(), nb.items[2].label.as_str(), nb.items[2].i, nb.items[2].k.as_str()), ("מילים מן הספר", "lib/book.txt", "ספר הדוגמה א, ב", 7, "1:2"));
        assert_eq!(nb.items[3].text, "נושא שני");
        assert!(nb.docs.is_empty());
        // the text as it was is among the versions, under its name
        let vers = mine_doc_vers(d, args(json!({"id": id}))).unwrap();
        assert!(serde_json::to_value(&vers).unwrap().to_string().contains(BEFORE));
        // read again: the same items, no second version
        let again = mine_nb(d, args(json!({"id": id}))).unwrap();
        assert_eq!(again.items, nb.items);
        assert_eq!(mine_doc_vers(d, args(json!({"id": id}))).unwrap().len(), vers.len());
        // the search in the notebooks still finds its words, and the list shows its first ones
        assert_eq!(mine_docs_find(d, args(json!({"q": "מילים מן", "kind": "notebook"}))).unwrap().len(), 1);
        assert!(mine_docs(d, args(json!({"kind": "notebook"}))).unwrap()[0].head.starts_with("שורה ראשונה"));
    }

    #[test]
    fn an_editor_left_open_on_a_notebook_never_writes_over_its_items() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "נושא", "body": old_body()})).unwrap()["id"].as_i64().unwrap();
        let nb = mine_nb(d, args(json!({"id": id}))).unwrap();
        assert!(nb.before.is_some());
        run(mine_nb_put, d, &json!({"nb": id, "kind": "note", "text": "פתק שנוסף"})).unwrap();
        let n = mine_nb(d, args(json!({"id": id}))).unwrap().items.len();
        // the editor of an older tab: its text, with the newest rev
        let rev = mine_nb(d, args(json!({"id": id}))).unwrap().info.rev;
        let editor = json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "א"}]}]}]}}).to_string();
        let no = run(mine_doc_put, d, &json!({"id": id, "rev": rev, "body": editor}));
        assert!(no.is_err_and(|e| e.to_string().contains("מחברת של כרטיסים")));
        assert_eq!(mine_nb(d, args(json!({"id": id}))).unwrap().items.len(), n);
        // its name is still changed so
        run(mine_doc_put, d, &json!({"id": id, "title": "שם אחר"})).unwrap();
        assert_eq!(mine_nb(d, args(json!({"id": id}))).unwrap().info.title, "שם אחר");
    }

    #[test]
    fn a_notebook_that_held_a_table_is_also_kept_whole_as_a_document() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let body = json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": "לפני הטבלה"}]},
            {"type": "table", "content": [{"type": "table_row", "content": [{"type": "table_cell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "תא"}]}]}]}]},
        ]}]}})
        .to_string();
        let id = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "עם טבלה", "body": body})).unwrap()["id"].as_i64().unwrap();
        let nb = mine_nb(d, args(json!({"id": id}))).unwrap();
        assert_eq!(nb.items[0].kind, "doc");
        assert_eq!(nb.docs.len(), 1);
        // the book it became is the text as it was written: no second way to it
        assert!(nb.before.is_none() && mine_nb(d, args(json!({"id": id}))).unwrap().before.is_none());
        assert_eq!((nb.docs[0].kind.as_str(), nb.docs[0].title.as_str()), ("book", "עם טבלה"));
        assert!(nb.items.iter().any(|i| i.text.contains("לפני הטבלה")));
        assert_eq!(mine_docs(d, args(json!({"kind": "book"}))).unwrap().len(), 1);
    }

    #[test]
    fn items_are_added_changed_ordered_and_a_deletion_is_undone() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let nb = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "מחברת"})).unwrap()["id"].as_i64().unwrap();
        let a = mine_nb_put(d, args(json!({"nb": nb, "kind": "note", "text": " פתק ראשון "}))).unwrap();
        let b = mine_nb_put(d, args(json!({"nb": nb, "kind": "task", "text": "משימה"}))).unwrap();
        let c = mine_nb_put(d, args(json!({"nb": nb, "kind": "div", "text": "חוצץ", "after": 0}))).unwrap();
        assert_eq!(a.text, "פתק ראשון");
        assert!(mine_nb_put(d, args(json!({"nb": nb, "kind": "nothing"}))).is_err());
        let ids = |d: &Path| mine_nb(d, args(json!({"id": nb}))).unwrap().items.iter().map(|i| i.id).collect::<Vec<_>>();
        assert_eq!(ids(d), [c.id, a.id, b.id]);
        // a change keeps what was not sent
        let b2 = mine_nb_put(d, args(json!({"nb": nb, "id": b.id, "done": true}))).unwrap();
        assert_eq!((b2.text.as_str(), b2.done), ("משימה", true));
        mine_nb_order(d, args(json!({"nb": nb, "ids": [b.id, a.id, c.id]}))).unwrap();
        assert_eq!(ids(d), [b.id, a.id, c.id]);
        assert!(mine_nb_del(d, args(json!({"nb": nb, "id": a.id}))).unwrap());
        assert_eq!(ids(d), [b.id, c.id]);
        assert!(mine_nb_put(d, args(json!({"nb": nb, "id": a.id, "text": "x"}))).is_err());
        assert!(mine_nb_del(d, args(json!({"nb": nb, "id": a.id, "back": true}))).unwrap());
        assert_eq!(ids(d), [b.id, a.id, c.id]);
        // a new item never takes the number of one that was there
        let e = mine_nb_put(d, args(json!({"nb": nb, "kind": "url", "path": "https://example.org", "text": "אתר"}))).unwrap();
        assert!(e.id > c.id);
    }

    #[test]
    fn words_of_a_book_become_a_new_note_with_their_place() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let nb = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "מחברת"})).unwrap()["id"].as_i64().unwrap();
        mine_doc_append(d, args(json!({"id": nb, "lines": ["מילים שסומנו", "ועוד שורה"], "path": "lib/a.txt", "i": 3, "k": "", "label": "ספר א, ג"}))).unwrap();
        let items = mine_nb(d, args(json!({"id": nb}))).unwrap().items;
        assert_eq!(items.len(), 1);
        assert_eq!((items[0].kind.as_str(), items[0].text.as_str(), items[0].path.as_str(), items[0].i, items[0].label.as_str()), ("note", "מילים שסומנו\nועוד שורה", "lib/a.txt", 3, "ספר א, ג"));
    }

    #[test]
    fn a_document_and_a_mark_of_a_notebook_are_shown_as_they_are_now() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let nb = run(mine_doc_put, d, &json!({"kind": "notebook", "title": "מחברת"})).unwrap()["id"].as_i64().unwrap();
        let doc = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור"})).unwrap()["id"].as_i64().unwrap();
        let made = mine_docs(d, args(json!({"kind": "book"}))).unwrap()[0].t;
        let mark = crate::mine::marks::mine_mark_put(d, args(json!({"book": "lib/a.txt", "quote": "מילים", "note": "הערה", "i": 2}))).unwrap();
        let mt = crate::mine::marks::mine_marks(d, args(json!({"book": "lib/a.txt"}))).unwrap()[0].t;
        mine_nb_put(d, args(json!({"nb": nb, "kind": "doc", "of": made}))).unwrap();
        mine_nb_put(d, args(json!({"nb": nb, "kind": "mark", "of": mt}))).unwrap();
        run(mine_doc_put, d, &json!({"id": doc, "title": "חיבור בשם אחר"})).unwrap();
        let got = mine_nb(d, args(json!({"id": nb}))).unwrap();
        assert_eq!(got.docs[0].title, "חיבור בשם אחר");
        assert_eq!((got.marks[0].id, got.marks[0].note.as_deref()), (mark, Some("הערה")));
    }
}
