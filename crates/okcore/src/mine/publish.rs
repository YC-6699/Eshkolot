//! A document of the user's as a book of the library (`mine_doc_publish`), and a book of the library as a document
//! to write on (`mine_doc_from_book`).
//!
//! A book of the library is a text file of lines in the reader's own format, and the document is written out so,
//! among the books the user added (`added.rs`): a folder "החיבורים שלי/<name>" with the main text — its notes
//! with a mark inside it as the reader's footnotes, each at its place — and beside it a book for every text that
//! stands against the main one: a commentary by its opening words ("<its name> על <name>": under the main text's
//! own headings, each note a line that opens with its words in bold, which is how the library ties a commentary to
//! its lines) and a parallel text (the same headings, a line against a line). A text tied to nothing follows the
//! main text inside its book. What was written before under another name is taken away, so a document is in the
//! library once.
use super::docs::{attr, body_of, create, kids, kind, text_of};
use super::docx::heb_mark;
use super::opening;
use super::{open, writing};
use crate::bookrich::{pic, table_lines, Cell};
use crate::booktext::BookIn;
use crate::contract::lenient;
use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

/// the folder of the published documents, among the added books
pub(crate) const FOLDER: &str = "החיבורים שלי";

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// A document's name as a file's name.
pub(super) fn file_name(title: &str) -> String {
    let t: String = title.chars().map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { ' ' } else { c }).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t: String = t.trim_start_matches('.').trim().chars().take(80).collect();
    if t.trim().is_empty() {
        "ללא שם".to_string()
    } else {
        t.trim().to_string()
    }
}

struct Pub<'a> {
    /// a note's blocks by its anchor
    notes: HashMap<&'a str, &'a Value>,
    /// the mark of every note that has one, as it is written in the text
    label: HashMap<&'a str, String>,
    /// whose pictures the books name (`books`)
    pics: String,
}

impl Pub<'_> {
    fn inline(&self, n: &Value, out: &mut String) {
        if let Some(t) = n.get("text").and_then(|t| t.as_str()) {
            let mut open = String::new();
            let mut close = String::new();
            for m in n.get("marks").and_then(|m| m.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
                let tag = match kind(m) {
                    "strong" => "b",
                    "em" => "i",
                    "underline" => "u",
                    "strike" => "s",
                    "sup" => "sup",
                    "sub" => "sub",
                    "small" => "small",
                    opening::MARK => {
                        open.push_str("<b>");
                        close.insert_str(0, "</b>");
                        "big"
                    }
                    "size" => match m.get("attrs").and_then(|a| a.get("s")).and_then(|s| s.as_f64()) {
                        Some(s) if s >= 16.0 => "big",
                        Some(s) if s > 0.0 && s <= 10.5 => "small",
                        _ => "",
                    },
                    "link" if attr(m, "href").starts_with("http") => {
                        open.push_str(&format!("<a href=\"{}\">", esc(attr(m, "href")).replace('"', "&quot;")));
                        close.insert_str(0, "</a>");
                        ""
                    }
                    _ => "",
                };
                if !tag.is_empty() {
                    open.push_str(&format!("<{tag}>"));
                    close.insert_str(0, &format!("</{tag}>"));
                }
            }
            out.push_str(&open);
            out.push_str(&esc(t));
            out.push_str(&close);
            return;
        }
        match kind(n) {
            "hard_break" => out.push_str("<br>"),
            // a side heading has no margin in a book of the library: its words stand in the text, bold
            "sideh" => {
                let t = attr(n, "text").trim();
                if !t.is_empty() {
                    out.push_str(&format!("<b>{}.</b> ", esc(t)));
                }
            }
            "fnref" => {
                let aid = attr(n, "aid");
                if let (Some(note), Some(l)) = (self.notes.get(aid), self.label.get(aid)) {
                    let mut text = String::new();
                    self.joined(kids(note), &mut text);
                    out.push_str(&format!("<sup class=\"footnote-marker\">{}</sup><i class=\"footnote\">{}</i>", esc(l), text));
                } else if let Some(note) = self.notes.get(aid) {
                    // a note on a note (its mark stands inside a note, so it has no mark of the main text): the
                    // reader's footnote holds no footnote, and its words stand in the note itself, in brackets
                    let mut text = String::new();
                    self.joined(kids(note), &mut text);
                    if !text.trim().is_empty() {
                        out.push_str(&format!(" [{}]", text.trim()));
                    }
                }
            }
            _ => {}
        }
    }

    fn line(&self, n: &Value) -> String {
        let mut s = String::new();
        for k in kids(n) {
            self.inline(k, &mut s);
        }
        s
    }

    /// A table's rows, each a line (bookrich.rs).
    fn table(&self, n: &Value) -> Vec<String> {
        let num = |c: &Value, k: &str| c.get("attrs").and_then(|a| a.get(k)).and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, 1000) as usize;
        let mut cols: Vec<f64> = Vec::new();
        let mut rows = Vec::new();
        for (i, row) in kids(n).iter().enumerate() {
            let mut cells = Vec::new();
            for cell in kids(row) {
                let mut html = String::new();
                self.joined(kids(cell), &mut html);
                let span = num(cell, "colspan");
                if i == 0 {
                    // the widths the user gave the columns, when he gave all of them one
                    let w: Vec<f64> = cell.get("attrs").and_then(|a| a.get("colwidth")).and_then(|w| w.as_array()).map(|w| w.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
                    cols.extend(if w.len() == span { w } else { vec![0.0; span] });
                }
                cells.push(Cell { html, span, rows: num(cell, "rowspan"), head: kind(cell) == "table_header" });
            }
            rows.push(cells);
        }
        table_lines(&rows, &cols)
    }

    /// A picture: the book names it, and the window asks for it (bookrich.rs): from the document, or, in a library file
    /// made of it, from the file itself.
    fn picture(&self, n: &Value) -> String {
        let src = attr(n, "src");
        if src.is_empty() {
            return "<small>[תמונה]</small>".to_string();
        }
        let w = n.get("attrs").and_then(|a| a.get("w")).and_then(|w| w.as_f64()).unwrap_or(0.0);
        pic(&format!("doc:{}/{src}", self.pics), w, 0.0)
    }

    /// The items of a list, each a line: its sign or its number, and deeper items further in.
    fn list(&self, n: &Value, depth: usize, out: &mut Vec<String>) {
        let ordered = kind(n) == "ordered_list";
        let heb = attr(n, "kind") == "heb";
        for (i, item) in kids(n).iter().enumerate() {
            let mut first = true;
            for b in kids(item) {
                match kind(b) {
                    "bullet_list" | "ordered_list" => self.list(b, depth + 1, out),
                    _ => {
                        let text = self.line(b);
                        if text.trim().is_empty() {
                            continue;
                        }
                        let sign = if !first {
                            String::new()
                        } else if !ordered {
                            "• ".to_string()
                        } else if heb {
                            format!("{}. ", heb_mark(i + 1))
                        } else {
                            format!("{}. ", i + 1)
                        };
                        out.push(format!("{}{sign}{text}", "&nbsp;&nbsp;&nbsp;&nbsp;".repeat(depth + usize::from(!first))));
                        first = false;
                    }
                }
            }
        }
    }

    /// Blocks as lines of a book. `shift` = how many levels down the headings go.
    fn lines(&self, blocks: &[Value], shift: i64, out: &mut Vec<String>) {
        for b in blocks {
            match kind(b) {
                "heading" => {
                    let mut t = String::new();
                    text_of(b, &mut t);
                    if !t.trim().is_empty() {
                        let lv = (b.get("attrs").and_then(|a| a.get("level")).and_then(|l| l.as_i64()).unwrap_or(1) + 1 + shift).clamp(2, 6);
                        out.push(format!("<h{lv}>{}</h{lv}>", esc(t.trim())));
                    }
                }
                "paragraph" => {
                    let text = self.line(b);
                    if !text.trim().is_empty() {
                        out.push(match attr(b, "style") {
                            "title" => format!("<big><b>{text}</b></big>"),
                            "small" => format!("<small>{text}</small>"),
                            _ => text,
                        });
                    }
                }
                "bullet_list" | "ordered_list" => self.list(b, 0, out),
                "table" => out.extend(self.table(b)),
                "image" => out.push(self.picture(b)),
                "quote" => {
                    self.lines(kids(b), shift, out);
                    if !attr(b, "label").is_empty() {
                        out.push(format!("<small>({})</small>", esc(attr(b, "label"))));
                    }
                }
                "divider" if !attr(b, "label").trim().is_empty() => out.push(format!("<h{0}>{1}</h{0}>", (2 + shift).clamp(2, 6), esc(attr(b, "label").trim()))),
                "note" => self.lines(kids(b), shift, out),
                _ => {}
            }
        }
    }

    /// Blocks as one line (a note, a cell of a table).
    fn joined(&self, blocks: &[Value], out: &mut String) {
        let mut lines = Vec::new();
        self.lines(blocks, 0, &mut lines);
        out.push_str(&lines.join("<br> "));
    }
}

/// One book of the document, as it is written.
struct BookOut {
    /// its file among the added books: `החיבורים שלי/<name>/<file>.txt`
    file: String,
    title: String,
    /// "main", "dh" or "par"
    kind: &'static str,
    text: String,
}

/// the most words a note opens with, where the text it is on is a limited book's
const LEMMA: usize = 15;

/// The books a document becomes: the main one first.
/// `pics` = whose pictures the books name (`<id>-<the moment it was made>`).
/// A document written on a limited book gives only the user's own texts, to stand beside the book itself.
fn books(title: &str, body: &Value, pics: String) -> Result<Vec<BookOut>> {
    let on_book = super::hollow::src(body).is_some();
    let mut own;
    let body = if on_book {
        own = body.clone();
        super::hollow::by_words(&mut own);
        &own
    } else {
        body
    };
    let pm = &opening::mark_words(body);
    let streams = kids(pm);
    let main = streams.first().context("אין עדיין טקסט בספר הזה")?;
    let mut notes: HashMap<&str, &Value> = HashMap::new();
    for s in streams {
        for n in kids(s) {
            if kind(n) == "note" {
                notes.insert(attr(n, "aid"), n);
            }
        }
    }
    // the texts of notes with a mark: the first is marked plainly, the others in brackets
    let marked: Vec<&Value> = streams.iter().skip(1).filter(|s| attr(s, "kind") == "notes").collect();
    let mut label: HashMap<&str, String> = HashMap::new();
    let mut lemma: HashMap<&str, String> = HashMap::new();
    // the notes of a commentary in the order of their places, each with the block of the main text it stands on
    let mut dh_at: Vec<(&str, &str, usize)> = Vec::new();
    let mut count: HashMap<&str, usize> = HashMap::new();
    fn walk<'a>(n: &'a Value, block: usize, marked: &[&'a Value], label: &mut HashMap<&'a str, String>, lemma: &mut HashMap<&'a str, String>, dh_at: &mut Vec<(&'a str, &'a str, usize)>, count: &mut HashMap<&'a str, usize>) {
        if kind(n) == "fnref" {
            let sid = attr(n, "sid");
            if let Some(at) = marked.iter().position(|s| attr(s, "id") == sid) {
                let c = count.entry(sid).or_insert(0);
                *c += 1;
                let l = if attr(marked[at], "mark") == "let" { heb_mark(*c) } else { c.to_string() };
                label.insert(attr(n, "aid"), if at == 0 { l } else { format!("({l})") });
            }
        }
        if let Some(t) = n.get("text").and_then(|t| t.as_str()) {
            for m in n.get("marks").and_then(|m| m.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
                if kind(m) == "dh" {
                    let aid = attr(m, "aid");
                    if !lemma.contains_key(aid) {
                        dh_at.push((aid, attr(m, "sid"), block));
                    }
                    lemma.entry(aid).or_default().push_str(t);
                }
            }
        }
        for k in kids(n) {
            walk(k, block, marked, label, lemma, dh_at, count);
        }
    }
    // the lines written on: the main text's, and of a book of the library its own footnotes too
    let mut on: Vec<&Value> = kids(main).iter().collect();
    if on_book {
        on.extend(streams.iter().skip(1).filter(|s| !attr(s, "src").is_empty()).flat_map(kids));
    }
    for (bi, b) in on.iter().copied().enumerate() {
        if kind(b) == "heading" && b.get("attrs").and_then(|a| a.get("level")).and_then(|l| l.as_i64()) == Some(1) {
            for s in marked.iter().filter(|s| attr(s, "restart") == "chapter") {
                count.insert(attr(s, "id"), 0);
            }
        }
        walk(b, bi, &marked, &mut label, &mut lemma, &mut dh_at, &mut count);
    }
    for l in lemma.values_mut() {
        *l = l.split_whitespace().collect::<Vec<_>>().join(" ").trim_end_matches([',', '.', ';', ':', '!', '?', '-', '–']).to_string();
        if on_book && l.split(' ').count() > LEMMA {
            *l = l.split(' ').take(LEMMA).collect::<Vec<_>>().join(" ") + "…";
        }
    }
    let p = Pub { notes, label, pics };
    let name = file_name(title);
    // (the author is no line of the book: a book that opened on a page holding only a name was a poor opening;
    // the window keeps the author with the book's details, from the answer)
    let head = |t: &str| vec![format!("<h1>{}</h1>", esc(t))];
    let shown = if title.trim().is_empty() { "ללא שם" } else { title.trim() };

    let mut out: Vec<BookOut> = Vec::new();
    if !on_book {
        let mut lines = head(shown);
        p.lines(kids(main), 0, &mut lines);
        for s in streams.iter().skip(1).filter(|s| attr(s, "kind") == "free") {
            let mut inner = Vec::new();
            p.lines(kids(s), 1, &mut inner);
            if !inner.is_empty() {
                lines.push(format!("<h2>{}</h2>", esc(attr(s, "name"))));
                lines.extend(inner);
            }
        }
        out.push(BookOut { file: format!("{FOLDER}/{name}/{name}.txt"), title: shown.to_string(), kind: "main", text: lines.join("\n") });
    }
    let mut taken: Vec<String> = if on_book { Vec::new() } else { vec![name.clone()] };
    let mut beside = |stream: &Value, kind: &'static str, lines: Vec<String>, out: &mut Vec<BookOut>| {
        let sname = if attr(stream, "name").trim().is_empty() { "טקסט נוסף" } else { attr(stream, "name").trim() };
        // on a book of the library the document's name is its first text's own
        let title = match (on_book, out.is_empty()) {
            (false, _) => format!("{sname} על {shown}"),
            (true, true) => shown.to_string(),
            (true, false) => format!("{shown} - {sname}"),
        };
        let mut file = file_name(&title);
        let mut n = 2;
        while taken.contains(&file) {
            file = format!("{} {n}", file_name(&title));
            n += 1;
        }
        taken.push(file.clone());
        let mut all = head(&title);
        all.extend(lines);
        out.push(BookOut { file: format!("{FOLDER}/{name}/{file}.txt"), title, kind, text: all.join("\n") });
    };
    for s in streams.iter().skip(1) {
        let sid = attr(s, "id");
        match attr(s, "kind") {
            "dh" => {
                // under the main text's own headings: a commentary is tied to its book by them, and by its opening words
                let mut lines = Vec::new();
                let mut any = false;
                for (bi, b) in on.iter().copied().enumerate() {
                    if kind(b) == "heading" {
                        p.lines(std::slice::from_ref(b), 0, &mut lines);
                        continue;
                    }
                    for (aid, _, _) in dh_at.iter().filter(|d| d.1 == sid && d.2 == bi) {
                        let Some(note) = p.notes.get(aid) else { continue };
                        let mut text = String::new();
                        p.joined(kids(note), &mut text);
                        let l = lemma.get(aid).map(|l| l.as_str()).unwrap_or("");
                        if text.trim().is_empty() && l.is_empty() {
                            continue;
                        }
                        lines.push(format!("<b>{}.</b> {}", esc(l), text));
                        any = true;
                    }
                }
                if any {
                    beside(s, "dh", lines, &mut out);
                }
            }
            "par" => {
                let mut lines = Vec::new();
                let mut any = false;
                let blocks = kids(main);
                let known: Vec<&str> = blocks.iter().map(|b| attr(b, "id")).filter(|i| !i.is_empty()).collect();
                for (bi, b) in blocks.iter().enumerate() {
                    if kind(b) == "heading" {
                        p.lines(std::slice::from_ref(b), 0, &mut lines);
                    }
                    let id = attr(b, "id");
                    let mut row = Vec::new();
                    for pb in kids(s) {
                        let of = attr(pb, "of");
                        if (!id.is_empty() && of == id) || (bi + 1 == blocks.len() && !known.contains(&of)) {
                            p.lines(std::slice::from_ref(pb), 0, &mut row);
                        }
                    }
                    // a heading of the parallel text that stands against a heading is not written twice
                    row.retain(|l| !l.starts_with("<h"));
                    if !row.is_empty() {
                        lines.push(row.join("<br>"));
                        any = true;
                    }
                }
                if any {
                    beside(s, "par", lines, &mut out);
                }
            }
            "free" if on_book => {
                let mut lines = Vec::new();
                p.lines(kids(s), 0, &mut lines);
                if !lines.is_empty() {
                    beside(s, "free", lines, &mut out);
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

/// A text of a published document beside its main one.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MinePublishedText"))]
pub struct PubText {
    /// its place among the added books
    pub file: String,
    pub title: String,
    /// "dh" (a commentary by its opening words) or "par" (a parallel text); of a document on a limited book also "free"
    pub kind: String,
}

/// What a document became in the library.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MinePublished"))]
pub struct Published {
    /// the main book's place among the added books (`folder/name.txt`)
    pub main: String,
    pub title: String,
    pub author: String,
    pub texts: Vec<PubText>,
    /// a document written on a limited book: the library book (its path when the document was made) its texts stand
    /// beside — `main` is then the first of them, and `texts` are all of them; "" = it has a main book of its own
    pub on: String,
    /// files of an earlier publishing that are no longer there
    pub gone: Vec<String>,
}

fn kept(db: &Connection, id: i64) -> Vec<String> {
    db.query_row("SELECT v FROM kv WHERE k = ?1", [format!("pub:{id}")], |r| r.get::<_, String>(0)).ok().and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default()
}

/// Takes files of a publishing away (the program's own copies), and their folder when nothing is left in it.
fn take_away(root: &Path, files: &[String]) {
    for f in files {
        if let Ok(p) = crate::added::place(root, f) {
            let _ = std::fs::remove_file(&p);
            if let Some(up) = p.parent() {
                let _ = std::fs::remove_dir(up);
            }
        }
    }
    // (a folder that still holds something stays: removing it so fails, as it should)
    let _ = std::fs::remove_dir(root.join(FOLDER));
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfDocId {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
}

/// Writes a document as books of the library, among the added books. Written again, it replaces what it wrote before.
pub(crate) fn mine_doc_publish(data: &Path, a: OfDocId) -> Result<Published> {
    let _g = writing();
    let db = open(data)?;
    let (info, body) = body_of(&db, a.id)?;
    let v: Value = serde_json::from_str(&body).context("the document's text is not JSON")?;
    let made = books(&info.title, &v, format!("{}-{}", a.id, info.t))?;
    let on_book = super::hollow::src(&v).is_some();
    if on_book && super::hollow::away(&v) {
        bail!("הספר שעליו נכתב החיבור אינו פתוח בספרייה עכשיו");
    }
    if made.is_empty() || !on_book && made[0].text.lines().count() <= 1 {
        bail!("אין עדיין מה להציג בספרייה: {}", if on_book { "עוד לא נכתב דבר על הספר" } else { "הטקסט הראשי ריק" });
    }
    let root = crate::added::dir(data);
    let before = kept(&db, a.id);
    let now: Vec<String> = made.iter().map(|b| b.file.clone()).collect();
    // another document already stands under this name: it is not written over
    let others: Vec<String> = {
        let mut st = db.prepare("SELECT v FROM kv WHERE k LIKE 'pub:%' AND k <> ?1")?;
        let rows = st.query_map([format!("pub:{}", a.id)], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.iter().flat_map(|v| serde_json::from_str::<Vec<String>>(v).unwrap_or_default()).collect()
    };
    if now.iter().any(|f| others.contains(f)) {
        bail!("יש כבר חיבור אחר בספרייה בשם \"{}\". שנו את שם החיבור ונסו שוב.", made[0].title);
    }
    // nor is a book the user put there himself (a file imported into that very folder): only what this document wrote
    // before is written again — and only that is ever taken away
    for b in &made {
        if !before.contains(&b.file) && crate::added::place(&root, &b.file)?.exists() {
            bail!("בספרים שהוספתם יש כבר קובץ במקום הזה ({}), והוא אינו של החיבור. שנו את שם החיבור, או את שם הקובץ ההוא, ונסו שוב.", b.file);
        }
    }
    // the files are noted as this document's BEFORE they are written: were the program closed in the middle, the next time
    // would find them there and take them for the user's own
    let note = |files: &[String]| -> Result<()> {
        db.execute("INSERT INTO kv(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v", params![format!("pub:{}", a.id), serde_json::to_string(files)?])?;
        Ok(())
    };
    let mut both = before.clone();
    both.extend(now.iter().filter(|f| !before.contains(f)).cloned());
    note(&both)?;
    for b in &made {
        let to = crate::added::place(&root, &b.file)?;
        if let Some(up) = to.parent() {
            std::fs::create_dir_all(up)?;
        }
        let part = to.with_extension("txt.part");
        std::fs::write(&part, b.text.as_bytes())?;
        if std::fs::rename(&part, &to).is_err() {
            std::fs::copy(&part, &to)?;
            let _ = std::fs::remove_file(&part);
        }
    }
    let gone: Vec<String> = before.into_iter().filter(|f| !now.contains(f)).collect();
    take_away(&root, &gone);
    note(&now)?;
    Ok(Published {
        main: made[0].file.clone(),
        title: made[0].title.clone(),
        author: info.author.trim().to_string(),
        texts: made.iter().skip(usize::from(!on_book)).map(|b| PubText { file: b.file.clone(), title: b.title.clone(), kind: b.kind.to_string() }).collect(),
        on: if on_book { info.base.clone() } else { String::new() },
        gone,
    })
}

/// Takes a document's books out of the library (the document itself stays) → the files that were taken.
pub(crate) fn mine_doc_unpublish(data: &Path, a: OfDocId) -> Result<Vec<String>> {
    let _g = writing();
    let db = open(data)?;
    let files = kept(&db, a.id);
    take_away(&crate::added::dir(data), &files);
    db.execute("DELETE FROM kv WHERE k = ?1", [format!("pub:{}", a.id)])?;
    Ok(files)
}

/// Where each document stands in the library: its number and its main book's place.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MinePublishedDoc"))]
pub struct PubDoc {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub main: String,
    pub files: Vec<String>,
}

/// The documents that stand in the library.
pub(crate) fn mine_docs_published(data: &Path, _: crate::contract::Nothing) -> Result<Vec<PubDoc>> {
    let db = open(data)?;
    let mut st = db.prepare("SELECT k, v FROM kv WHERE k LIKE 'pub:%'")?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(k, v)| {
            let id = k.strip_prefix("pub:")?.parse().ok()?;
            let files: Vec<String> = serde_json::from_str(&v).ok()?;
            Some(PubDoc { id, main: files.first()?.clone(), files })
        })
        .collect())
}

// ---------------------------------------------------------------- a book of the library, to write on

/// A line of a book (the reader's format) as the editor's words: what is bold, small … stays so, a footnote of the
/// book becomes a note of the text `fn`, and every other tag leaves only its words.
fn line_nodes(html: &str, notes: &mut Vec<Value>, seq: &mut usize) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut marks: Vec<&'static str> = Vec::new();
    // a footnote being read: its mark, and its words so far
    let mut foot: Option<Vec<Value>> = None;
    let mut in_marker = false;
    let mut rest = html;
    let push = |out: &mut Vec<Value>, foot: &mut Option<Vec<Value>>, text: &str, marks: &[&'static str]| {
        if text.is_empty() {
            return;
        }
        let t = unescape(text);
        let ms: Vec<Value> = marks.iter().filter(|m| !m.is_empty()).map(|m| json!({"type": m})).collect();
        let node = if ms.is_empty() { json!({"type": "text", "text": t}) } else { json!({"type": "text", "text": t, "marks": ms}) };
        match foot {
            Some(f) => f.push(node),
            None => out.push(node),
        }
    };
    while !rest.is_empty() {
        let Some(lt) = rest.find('<') else {
            if !in_marker {
                push(&mut out, &mut foot, rest, &marks);
            }
            break;
        };
        if lt > 0 && !in_marker {
            push(&mut out, &mut foot, &rest[..lt], &marks);
        }
        let Some(gt) = rest[lt..].find('>') else {
            if !in_marker {
                push(&mut out, &mut foot, &rest[lt..], &marks);
            }
            break;
        };
        let tag = &rest[lt + 1..lt + gt];
        rest = &rest[lt + gt + 1..];
        let closing = tag.starts_with('/');
        let name: String = tag.trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
        let mark = match name.as_str() {
            "b" | "strong" => "strong",
            "i" | "em" => "em",
            "u" => "underline",
            "s" | "strike" => "strike",
            "sup" => "sup",
            "sub" => "sub",
            "small" => "small",
            _ => "",
        };
        if name == "sup" && !closing && tag.contains("footnote-marker") {
            in_marker = true;
            continue;
        }
        if name == "sup" && closing && in_marker {
            in_marker = false;
            continue;
        }
        if name == "i" && !closing && tag.contains("footnote") && foot.is_none() {
            foot = Some(Vec::new());
            marks.push("");
            continue;
        }
        if name == "i" && closing && foot.is_some() && marks.last() == Some(&"") {
            marks.pop();
            let words = foot.take().unwrap_or_default();
            *seq += 1;
            let aid = format!("s{seq}");
            notes.push(json!({"type": "note", "attrs": {"aid": aid}, "content": [{"type": "paragraph", "content": words}]}));
            out.push(json!({"type": "fnref", "attrs": {"aid": aid, "sid": "fn"}}));
            continue;
        }
        if name == "br" {
            match &mut foot {
                Some(f) => f.push(json!({"type": "text", "text": " "})),
                None => out.push(json!({"type": "hard_break"})),
            }
            continue;
        }
        if mark.is_empty() {
            continue;
        }
        if closing {
            if let Some(i) = marks.iter().rposition(|m| *m == mark) {
                marks.remove(i);
            }
        } else if !marks.contains(&mark) {
            marks.push(mark);
        }
    }
    out
}

/// The text of a book's line with its HTML entities read: the named ones the books use, and the numbered ones.
/// One it does not know stays as it is written.
fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find('&') {
        out.push_str(&rest[..a]);
        rest = &rest[a..];
        let end = rest[1..].find(|c: char| !(c.is_ascii_alphanumeric() || c == '#')).map(|e| e + 1);
        let read = match end {
            Some(e) if rest.as_bytes()[e] == b';' => {
                let name = &rest[1..e];
                let c = match name {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "nbsp" => Some('\u{a0}'),
                    "thinsp" => Some('\u{2009}'),
                    "ensp" => Some('\u{2002}'),
                    "emsp" => Some('\u{2003}'),
                    "ndash" => Some('\u{2013}'),
                    "mdash" => Some('\u{2014}'),
                    "lrm" => Some('\u{200e}'),
                    "rlm" => Some('\u{200f}'),
                    "zwj" => Some('\u{200d}'),
                    "zwnj" => Some('\u{200c}'),
                    _ => match name.strip_prefix('#') {
                        Some(n) => match n.strip_prefix(['x', 'X']) {
                            Some(h) => u32::from_str_radix(h, 16).ok(),
                            None => n.parse::<u32>().ok(),
                        }
                        .and_then(char::from_u32),
                        None => None,
                    },
                };
                c.map(|c| (c, e + 1))
            }
            _ => None,
        };
        match read {
            Some((c, n)) => {
                out.push(c);
                rest = &rest[n..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// A letter that is no part of a word's letters: niqqud, cantillation and the marks between words.
fn is_mark(c: char) -> bool {
    ('\u{0591}'..='\u{05C7}').contains(&c) && c != '\u{05BE}'
}

/// Where `quote` stands in `text`, in letters (from, to), not counting niqqud and cantillation and taking any run of
/// spaces as one. When it stands there more than once, the place whose words before it end as `pre` does.
pub(crate) fn find_quote(text: &str, quote: &str, pre: &str) -> Option<(usize, usize)> {
    let bare = |s: &str| -> (Vec<char>, Vec<usize>) {
        let (mut letters, mut at) = (Vec::new(), Vec::new());
        let mut space = true;
        for (i, c) in s.chars().enumerate() {
            if is_mark(c) {
                continue;
            }
            if c.is_whitespace() || c == '\u{05BE}' {
                if !space {
                    letters.push(' ');
                    at.push(i);
                }
                space = true;
            } else {
                letters.push(c);
                at.push(i);
                space = false;
            }
        }
        (letters, at)
    };
    let (t, at) = bare(text);
    let (mut q, _) = bare(quote);
    while q.last() == Some(&' ') {
        q.pop();
    }
    if q.is_empty() || q.len() > t.len() {
        return None;
    }
    let (p, _) = bare(pre);
    let tail: Vec<char> = p.iter().rev().take(12).rev().copied().collect();
    let mut first = None;
    for s in 0..=t.len() - q.len() {
        if t[s..s + q.len()] != q[..] {
            continue;
        }
        let total = text.chars().count();
        let place = (at[s], at.get(s + q.len()).copied().unwrap_or(total));
        // the end of the quote is the last letter's place and one more (the marks on it go with it)
        let end = at[s + q.len() - 1] + 1;
        let end = end + text.chars().skip(end).take_while(|c| is_mark(*c)).count();
        let place = (place.0, end.min(place.1.max(end)));
        if first.is_none() {
            first = Some(place);
        }
        let before: Vec<char> = t[..s].iter().rev().take(tail.len()).rev().copied().collect();
        let (a, b): (String, String) = (before.iter().collect(), tail.iter().collect());
        if !tail.is_empty() && a.trim_end() == b.trim_end() {
            return Some(place);
        }
    }
    first
}

/// Puts a mark (the `dh` of a note) on the letters `from..to` of a paragraph's words.
pub(crate) fn mark_letters(line: &mut Vec<Value>, from: usize, to: usize, mark: &Value) {
    let mut out: Vec<Value> = Vec::with_capacity(line.len() + 2);
    let mut at = 0;
    for n in line.drain(..) {
        let Some(text) = n.get("text").and_then(|t| t.as_str()).map(|s| s.to_string()) else {
            // what is no letters (a note's mark, a line break) takes no place among them
            out.push(n);
            continue;
        };
        let len = text.chars().count();
        let (a, b) = (from.max(at), to.min(at + len));
        if a >= b {
            out.push(n);
        } else {
            let cut = |x: usize, y: usize| -> String { text.chars().skip(x - at).take(y - x).collect() };
            let with = |t: String, marked: bool| -> Value {
                let mut m = n.clone();
                m["text"] = json!(t);
                if marked {
                    let mut marks = m.get("marks").and_then(|x| x.as_array()).cloned().unwrap_or_default();
                    marks.push(mark.clone());
                    m["marks"] = Value::Array(marks);
                }
                m
            };
            if a > at {
                out.push(with(cut(at, a), false));
            }
            out.push(with(cut(a, b), true));
            if b < at + len {
                out.push(with(cut(b, at + len), false));
            }
        }
        at += len;
    }
    *line = out;
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FromBookArgs {
    /// the book, as the window names it for the engine, with its title
    #[serde(flatten)]
    #[cfg_attr(test, ts(flatten))]
    book: BookIn,
    /// the book's place in the library: the document is written on it, and the user's notes on it are found by it
    lib: String,
    /// the document's name (when not said: "ביאור על <the book>")
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    named: Option<String>,
    /// the text that is written on the book: "dh" (a commentary by its opening words; when not said) or "notes" (notes with a mark)
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    text: Option<String>,
    /// the user's notes on the book become the commentary's first notes, each on its words
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    marks: Option<bool>,
}

/// What `mine_doc_from_book` made.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineFromBook"))]
pub struct FromBook {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// how many of the user's notes on the book went in, and how many found no place (they come last, on no words)
    pub notes: usize,
    pub lost: usize,
}

/// A book's text as the editor's blocks.
pub(crate) struct Blocks {
    pub blocks: Vec<Value>,
    /// its own footnotes
    pub notes: Vec<Value>,
    /// the paragraph each line of the book became: its place among the blocks
    block_of: HashMap<usize, usize>,
}
/// The same of a book's text as it is read now (`hollow.rs`).
pub(crate) fn book_blocks(text: &str, title: &str) -> Blocks {
    blocks_of(&crate::bookparse::parse_book(text, title))
}
fn blocks_of(parsed: &crate::bookparse::Parsed) -> Blocks {
    let mut notes: Vec<Value> = Vec::new();
    let mut seq = 0usize;
    let mut block_of: HashMap<usize, usize> = HashMap::new();
    let mut blocks: Vec<Value> = Vec::new();
    for (i, e) in parsed.e.iter().enumerate() {
        match e.h {
            Some(1) => continue,
            Some(lv) => {
                let t = crate::hebnum::strip_tags(&e.html);
                if !t.trim().is_empty() {
                    blocks.push(json!({"type": "heading", "attrs": {"level": (lv - 1).clamp(1, 4), "ln": e.raw}, "content": [{"type": "text", "text": unescape(t.trim())}]}));
                }
            }
            None => {
                let line = line_nodes(&e.html, &mut notes, &mut seq);
                if line.is_empty() {
                    continue;
                }
                block_of.insert(i, blocks.len());
                blocks.push(json!({"type": "paragraph", "attrs": {"ln": e.raw}, "content": line}));
            }
        }
    }
    Blocks { blocks, notes, block_of }
}

/// A new document written on a book of the library: the book's text is its main text, which stays as it is (the
/// book is copied, never changed), and beside it a text of the user's — a commentary by its opening words or
/// notes with a mark — to write in.
pub(crate) fn mine_doc_from_book(data: &Path, a: FromBookArgs) -> Result<FromBook> {
    let src = a.book.src.src()?;
    let bt = crate::booktext::get(data, &src)?;
    let title = a.book.title().trim().to_string();
    let parsed = crate::bookparse::parse_book(&bt.text, &title);
    if parsed.e.len() > 6000 {
        bail!("הספר ארוך מכדי לכתוב עליו כחיבור אחד ({} שורות). אפשר לכתוב הערות אישיות על הספר עצמו, ולהפוך אותן לחיבור לפי פרקים.", parsed.e.len());
    }
    let notes_kind = a.text.as_deref() == Some("notes");
    let sid = if notes_kind { "n1" } else { "c1" };
    let Blocks { mut blocks, notes: source_notes, block_of } = blocks_of(&parsed);
    if blocks.is_empty() {
        bail!("בספר הזה אין טקסט שאפשר לכתוב עליו");
    }
    // the user's notes on the book: each on its words, in the order of the book
    let mut mine: Vec<Value> = Vec::new();
    let (mut placed, mut lost) = (0usize, 0usize);
    if a.marks == Some(true) {
        let marks = super::marks::mine_marks(data, super::marks::OfBook { book: a.lib.clone() })?;
        for (n, m) in marks.iter().filter(|m| m.note.as_deref().is_some_and(|t| !t.trim().is_empty())).enumerate() {
            let aid = format!("u{}", n + 1);
            let text = m.note.as_deref().unwrap_or("").trim();
            let pars: Vec<Value> = text.lines().filter(|l| !l.trim().is_empty()).map(|l| json!({"type": "paragraph", "content": [{"type": "text", "text": l.trim()}]})).collect();
            // the line it was made on, and when its words are not there, the lines around it
            let around = [0i64, -1, 1, -2, 2];
            let found = around.iter().find_map(|d| {
                let bi = *block_of.get(&usize::try_from(m.i + d).ok()?)?;
                let mut plain = String::new();
                for k in kids(&blocks[bi]) {
                    if let Some(t) = k.get("text").and_then(|t| t.as_str()) {
                        plain.push_str(t);
                    }
                }
                find_quote(&plain, &m.quote, &m.pre).map(|(from, to)| (bi, from, to))
            });
            match found {
                Some((bi, from, to)) => {
                    if let Some(line) = blocks[bi].get_mut("content").and_then(|c| c.as_array_mut()) {
                        if notes_kind {
                            // a note with a mark stands after its words
                            let mut at = 0;
                            let mut pos = line.len();
                            for (k, node) in line.iter().enumerate() {
                                let len = node.get("text").and_then(|t| t.as_str()).map(|t| t.chars().count()).unwrap_or(0);
                                if at + len >= to {
                                    pos = k;
                                    break;
                                }
                                at += len;
                            }
                            if pos < line.len() {
                                let node = line[pos].clone();
                                let text: Vec<char> = node.get("text").and_then(|t| t.as_str()).unwrap_or("").chars().collect();
                                let cut = to - at;
                                let mut parts = Vec::new();
                                let mut head = node.clone();
                                head["text"] = json!(text[..cut].iter().collect::<String>());
                                parts.push(head);
                                parts.push(json!({"type": "fnref", "attrs": {"aid": aid, "sid": sid}}));
                                if cut < text.len() {
                                    let mut tail = node.clone();
                                    tail["text"] = json!(text[cut..].iter().collect::<String>());
                                    parts.push(tail);
                                }
                                line.splice(pos..=pos, parts);
                            } else {
                                line.push(json!({"type": "fnref", "attrs": {"aid": aid, "sid": sid}}));
                            }
                        } else {
                            mark_letters(line, from, to, &json!({"type": "dh", "attrs": {"aid": aid, "sid": sid}}));
                        }
                    }
                    placed += 1;
                    mine.push(json!({"type": "note", "attrs": {"aid": aid}, "content": pars}));
                }
                None => {
                    // its words are not in the book as it is now: the note is kept, said so, at the end
                    lost += 1;
                    let mut pars = pars;
                    pars.insert(0, json!({"type": "paragraph", "content": [{"type": "text", "text": format!("[המקום לא נמצא: {} · \"{}\"]", m.place, m.quote), "marks": [{"type": "small"}]}]}));
                    mine.push(json!({"type": "note", "attrs": {"aid": aid}, "content": pars}));
                }
            }
        }
    }
    // (a text always holds a paragraph: the editor does not read an empty one)
    for c in [&mut blocks, &mut mine] {
        if c.is_empty() {
            c.push(super::docs::par(""));
        }
    }
    let mut streams = vec![json!({"type": "stream", "attrs": {"id": "main", "kind": "main", "name": if title.is_empty() { "הספר" } else { title.as_str() }, "lock": true}, "content": blocks})];
    streams.push(if notes_kind {
        json!({"type": "stream", "attrs": {"id": sid, "kind": "notes", "name": "הערות", "mark": "num", "place": "foot", "at": "side"}, "content": mine})
    } else {
        json!({"type": "stream", "attrs": {"id": sid, "kind": "dh", "name": "ביאור", "at": "side"}, "content": mine})
    });
    if !source_notes.is_empty() {
        streams.push(json!({"type": "stream", "attrs": {"id": "fn", "kind": "notes", "name": "הערות הספר", "mark": "let", "place": "foot", "at": "below", "lock": true}, "content": source_notes}));
    }
    // the text of a limited book is no part of what is kept (`hollow.rs`)
    if let Some((work, pack)) = a.book.src.own().and_then(|(p, id)| Some((crate::limits::of_pack(p).ok()?.get(&id)?.0.clone(), p))) {
        for s in streams.iter_mut().filter(|s| s["attrs"]["lock"] == json!(true)) {
            s["attrs"]["src"] = json!(super::hollow::src_attr(&work, pack));
        }
    }
    let body = json!({"v": 1, "doc": {"type": "doc", "content": streams}});
    let name = a.named.as_deref().map(str::trim).filter(|n| !n.is_empty()).map(|n| n.to_string()).unwrap_or_else(|| {
        if title.is_empty() {
            "חיבור על ספר".to_string()
        } else {
            format!("{} על {title}", if notes_kind { "הערות" } else { "ביאור" })
        }
    });
    let _g = writing();
    let db = open(data)?;
    let id = create(&db, "book", &name, "", &a.lib, &body)?;
    Ok(FromBook { id, notes: placed, lost })
}

/* ---------- a document as a library file ---------- */

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocPackArgs {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// the file to write (a library file of the program's)
    path: String,
}

/// What was written.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocPack"))]
pub struct Packed {
    /// the books in the file: the main one, and one for each text that stands against it
    books: usize,
    #[cfg_attr(test, ts(type = "number"))]
    size: u64,
}

/// The folder a library file is made in: the program's own, removed when the work is over, however it ended.
struct Work(std::path::PathBuf);
impl Drop for Work {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Writes a document as a library file, to give to someone else: whoever adds it ("קובץ ספרייה") has the book in
/// the library, with the texts written on it as its commentaries. The same books `mine_doc_publish` writes, made
/// into a pack of their own by the pack builder itself (`packfolder::build`); the document's pack keeps one id
/// (the moment the document was made), so a newer file of it replaces the older one where it is added.
/// Written beside its place and put there when whole.
pub(crate) fn mine_doc_pack(data: &Path, a: DocPackArgs) -> Result<Packed> {
    let db = open(data)?;
    let (info, body) = body_of(&db, a.id)?;
    // both kinds of file have one extension: a file to read is never put over the file a book is written in
    if super::docfile::is_tied(&db, &a.path)? {
        bail!("בקובץ הזה נשמר ספר שאתם כותבים. בחרו שם אחר לקובץ הספרייה.");
    }
    drop(db);
    let v: Value = serde_json::from_str(&body).context("the document's text is not JSON")?;
    let made = books(&info.title, &v, format!("{}-{}", a.id, info.t))?;
    let on_book = super::hollow::src(&v).is_some();
    if on_book && super::hollow::away(&v) {
        bail!("הספר שעליו נכתב החיבור אינו פתוח בספרייה עכשיו");
    }
    if made.is_empty() || !on_book && made[0].text.lines().count() <= 1 {
        bail!("אין עדיין מה לייצא: {}", if on_book { "עוד לא נכתב דבר על הספר" } else { "הטקסט הראשי ריק" });
    }
    let out = Path::new(&a.path);
    let work = Work(data.join(format!("mine-pack-{}", super::now())));
    std::fs::create_dir_all(&work.0).context("אין אפשרות לכתוב בתיקיית הנתונים")?;
    let src = work.0.join("src");
    let id = format!("mine-{}", info.t);
    let author = info.author.trim();
    let mut map = crate::packfolder::FolderMap::default();
    for (n, b) in made.iter().enumerate() {
        let rel = format!("{n}.txt");
        std::fs::create_dir_all(&src)?;
        std::fs::write(src.join(&rel), b.text.as_bytes())?;
        map.books.push(crate::packfolder::FolderBook {
            rel,
            title: b.title.clone(),
            category: vec![FOLDER.to_string(), made[0].title.clone()],
            ord: n as i64 + 1,
            work: if n == 0 && !on_book { format!("{id}/main") } else { format!("{id}/{}-{n}", b.kind) },
            authors: if author.is_empty() { Vec::new() } else { vec![author.to_string()] },
        });
    }
    let secs = (super::now() / 1000).max(0);
    let meta = crate::okpack::PackMeta { id, name: made[0].title.clone(), priority: 50, kind: "private".into(), version: secs.to_string(), update_url: String::new() };
    let pack = work.0.join("out.okpack");
    let pic = |_: &Path, name: &str| name.strip_prefix("doc:").map_or(Ok(None), |of| super::docs::published_pic(data, of));
    let rep = crate::packfolder::build_from(&src, &map, &pack, meta, &work.0.join("cache"), "", "", None, &pic)?;
    if rep.books == 0 {
        bail!("הקובץ לא נבנה");
    }
    let mut part = out.as_os_str().to_os_string();
    part.push(".part");
    let part = std::path::PathBuf::from(part);
    if let Err(e) = std::fs::copy(&pack, &part) {
        let _ = std::fs::remove_file(&part);
        return Err(e).with_context(|| format!("אין אפשרות לכתוב אל {}", out.display()));
    }
    super::put_file(&part, out)?;
    Ok(Packed { books: rep.books, size: std::fs::metadata(out).map(|m| m.len()).unwrap_or(0) })
}

#[cfg(test)]
mod tests {
    use super::super::docs::{mine_doc_get, mine_doc_put, pm_doc};
    use super::*;
    use crate::contract::{args, run};

    fn t(s: &str) -> Value {
        json!({"type": "text", "text": s})
    }
    fn par(id: &str, of: &str, kids: Vec<Value>) -> Value {
        json!({"type": "paragraph", "attrs": {"id": id, "of": of}, "content": kids})
    }
    fn dh(text: &str, aid: &str) -> Value {
        json!({"type": "text", "text": text, "marks": [{"type": "dh", "attrs": {"aid": aid, "sid": "c1"}}]})
    }
    fn note(aid: &str, text: &str) -> Value {
        json!({"type": "note", "attrs": {"aid": aid}, "content": [{"type": "paragraph", "content": [t(text)]}]})
    }

    fn body() -> Value {
        json!({"v": 1, "doc": {"type": "doc", "content": [
            {"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
                {"type": "heading", "attrs": {"level": 1, "id": "h1"}, "content": [t("פרק א")]},
                par("m1", "", vec![t("פסקה מספר אחת "), dh("מילים ראשונות,", "d1"), t(" והמשך"), json!({"type": "fnref", "attrs": {"aid": "a1", "sid": "n1"}}), t(" ועוד "), dh("מילים שניות", "d2"), t(".")]),
                {"type": "heading", "attrs": {"level": 1, "id": "h2"}, "content": [t("פרק ב")]},
                par("m2", "", vec![json!({"type": "sideh", "attrs": {"text": "כותרת צד"}}), json!({"type": "bmark", "attrs": {"name": "סימניה"}}), json!({"type": "text", "text": "פסקה <מספר> שתיים", "marks": [{"type": "strong"}]}), json!({"type": "fnref", "attrs": {"aid": "a2", "sid": "n1"}})]),
                {"type": "bullet_list", "content": [{"type": "list_item", "content": [par("", "", vec![t("פריט")])]}]},
                {"type": "table", "content": [{"type": "table_row", "content": [{"type": "table_cell", "content": [par("", "", vec![t("תא")])]}]}]},
            ]},
            {"type": "stream", "attrs": {"id": "n1", "kind": "notes", "name": "הערות", "mark": "let", "restart": "chapter"}, "content": [json!({"type": "note", "attrs": {"aid": "a1"}, "content": [{"type": "paragraph", "content": [t("הערה ראשונה"), {"type": "fnref", "attrs": {"aid": "b1", "sid": "n2"}}]}]}), note("a2", "הערה שנייה")]},
            {"type": "stream", "attrs": {"id": "n2", "kind": "notes", "name": "הערות על ההערות", "mark": "num"}, "content": [note("b1", "הערה על ההערה")]},
            {"type": "stream", "attrs": {"id": "c1", "kind": "dh", "name": "ביאור"}, "content": [note("d1", "דברי הביאור הראשון"), note("d2", "דברי הביאור השני")]},
            {"type": "stream", "attrs": {"id": "p1", "kind": "par", "name": "תרגום"}, "content": [par("q1", "m1", vec![t("מקבילה אחת")]), par("q2", "m2", vec![t("מקבילה שתיים")])]},
            {"type": "stream", "attrs": {"id": "f1", "kind": "free", "name": "נספח"}, "content": [par("", "", vec![t("דברי הנספח")])]},
        ]}})
    }

    #[test]
    fn a_document_becomes_books_of_the_library_and_is_taken_out_again() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור: ניסיון", "author": "פלוני", "body": body().to_string()})).unwrap()["id"].as_i64().unwrap();
        let p = mine_doc_publish(d, args(json!({"id": id}))).unwrap();
        assert_eq!(p.main, "החיבורים שלי/חיבור ניסיון/חיבור ניסיון.txt");
        assert_eq!(p.texts.iter().map(|t| (t.file.as_str(), t.kind.as_str())).collect::<Vec<_>>(), vec![("החיבורים שלי/חיבור ניסיון/ביאור על חיבור ניסיון.txt", "dh"), ("החיבורים שלי/חיבור ניסיון/תרגום על חיבור ניסיון.txt", "par")]);
        let read = |f: &str| std::fs::read_to_string(d.join("added").join(f)).unwrap();
        let main = read(&p.main);
        let lines: Vec<&str> = main.lines().collect();
        assert_eq!(&lines[..2], ["<h1>חיבור: ניסיון</h1>", "<h2>פרק א</h2>"]);
        // a note with a mark is the reader's footnote at its place; the marks begin again at a chapter
        assert_eq!(lines[2], "פסקה מספר אחת מילים ראשונות, והמשך<sup class=\"footnote-marker\">א</sup><i class=\"footnote\">הערה ראשונה [הערה על ההערה]</i> ועוד מילים שניות.");
        // a side heading stands in the text, bold; a bookmark is not a part of the book
        assert_eq!(lines[4], "<b>כותרת צד.</b> <b>פסקה &lt;מספר&gt; שתיים</b><sup class=\"footnote-marker\">א</sup><i class=\"footnote\">הערה שנייה</i>");
        assert_eq!(&lines[5..], ["• פריט", "<table class=\"wt\"><tr><td>תא </td></tr></table>", "<h2>נספח</h2>", "דברי הנספח"]);
        // the commentary: the main text's headings, and each note a line opened by its words
        assert_eq!(read(&p.texts[0].file).lines().collect::<Vec<_>>(), ["<h1>ביאור על חיבור: ניסיון</h1>", "<h2>פרק א</h2>", "<b>מילים ראשונות.</b> דברי הביאור הראשון", "<b>מילים שניות.</b> דברי הביאור השני", "<h2>פרק ב</h2>"]);
        assert_eq!(read(&p.texts[1].file).lines().skip(1).collect::<Vec<_>>(), ["<h2>פרק א</h2>", "מקבילה אחת", "<h2>פרק ב</h2>", "מקבילה שתיים"]);
        // the reader's own parser reads the main book as a book with two chapters
        let parsed = crate::bookparse::parse_book(&main, "חיבור: ניסיון");
        assert_eq!(parsed.e.iter().filter(|e| e.h == Some(2)).map(|e| crate::hebnum::strip_tags(&e.html)).collect::<Vec<_>>(), ["פרק א", "פרק ב", "נספח"]);
        assert_eq!(mine_docs_published(d, crate::contract::Nothing {}).unwrap().iter().map(|x| (x.id, x.main.clone())).collect::<Vec<_>>(), vec![(id, p.main.clone())]);

        // under another name: the old files go, the new ones are there
        run(mine_doc_put, d, &json!({"id": id, "title": "שם חדש"})).unwrap();
        let p2 = mine_doc_publish(d, args(json!({"id": id}))).unwrap();
        assert_eq!(p2.main, "החיבורים שלי/שם חדש/שם חדש.txt");
        assert_eq!(p2.gone.len(), 3);
        assert!(!d.join("added").join(&p.main).exists() && !d.join("added/החיבורים שלי/חיבור ניסיון").exists());
        assert!(d.join("added").join(&p2.main).exists());
        // another document of the same name is not written over it
        let other = run(mine_doc_put, d, &json!({"kind": "book", "title": "שם חדש", "body": body().to_string()})).unwrap()["id"].as_i64().unwrap();
        assert!(mine_doc_publish(d, args(json!({"id": other}))).is_err());
        // nor over a book the user put at that very place himself: it is refused, and that book stays as it was
        let own = d.join("added/החיבורים שלי/ספר שלי/ספר שלי.txt");
        std::fs::create_dir_all(own.parent().unwrap()).unwrap();
        std::fs::write(&own, "הספר של המשתמש").unwrap();
        let third = run(mine_doc_put, d, &json!({"kind": "book", "title": "ספר שלי", "body": body().to_string()})).unwrap()["id"].as_i64().unwrap();
        let no = mine_doc_publish(d, args(json!({"id": third}))).unwrap_err().to_string();
        assert!(no.contains("אינו של החיבור"), "{no}");
        assert_eq!(std::fs::read_to_string(&own).unwrap(), "הספר של המשתמש");
        assert!(mine_doc_unpublish(d, args(json!({"id": third}))).unwrap().is_empty());
        assert_eq!(std::fs::read_to_string(&own).unwrap(), "הספר של המשתמש");
        std::fs::remove_dir_all(own.parent().unwrap()).unwrap();
        // an empty document has nothing to show
        let empty = run(mine_doc_put, d, &json!({"kind": "book", "title": "ריק", "body": super::super::docs::empty_body().to_string()})).unwrap()["id"].as_i64().unwrap();
        assert!(mine_doc_publish(d, args(json!({"id": empty}))).is_err());
        // out of the library: the files go, the document stays
        assert_eq!(mine_doc_unpublish(d, args(json!({"id": id}))).unwrap().len(), 3);
        assert!(!d.join("added/החיבורים שלי").exists());
        assert!(mine_doc_get(d, args(json!({"id": id}))).is_ok());
        assert!(mine_docs_published(d, crate::contract::Nothing {}).unwrap().is_empty());
    }

    #[test]
    fn a_book_of_the_library_becomes_a_document_to_write_on_with_the_notes_made_on_it() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let book = d.join("ספר.txt");
        std::fs::write(
            &book,
            "<h1>ספר לדוגמה</h1>\n<h2>פרק א</h2>\nשׁוּרָה רִאשׁוֹנָה שֶׁל הַסֵּפֶר <b>מודגשת</b> וסופה<sup class=\"footnote-marker\">1</sup><i class=\"footnote\">הערת המקור</i>\nשורה שנייה של הספר\n<h2>פרק ב</h2>\nשורה שלישית &amp; אחרונה\n",
        )
        .unwrap();
        let lib = "ספרים שהוספתי/ספר.txt";
        let parsed = crate::bookparse::parse_book(&std::fs::read_to_string(&book).unwrap(), "ספר לדוגמה");
        let line = |s: &str| parsed.e.iter().position(|e| e.h.is_none() && e.html.contains(s)).unwrap() as i64;
        // three notes of the user's: on words without their niqqud, on a line that moved, and on words that are gone
        for (i, quote, pre, text) in [(line("רִאשׁוֹנָה"), "ראשונה של", "שורה ", "הערה על הראשונה"), (line("שנייה") + 1, "שנייה", "שורה ", "הערה על השנייה\nובה שתי שורות"), (line("שלישית"), "מילים שאינן", "", "הערה שאיבדה את מקומה")]
        {
            run(super::super::marks::mine_mark_put, d, &json!({"book": lib, "title": "ספר לדוגמה", "i": i, "quote": quote, "pre": pre, "note": text})).unwrap();
        }
        // a highlight without a note is no note
        run(super::super::marks::mine_mark_put, d, &json!({"book": lib, "i": line("שלישית"), "quote": "שלישית", "color": "y"})).unwrap();
        let made = mine_doc_from_book(d, args(json!({"path": book.to_string_lossy(), "name": "ספר", "title": "ספר לדוגמה", "lib": lib, "marks": true}))).unwrap();
        assert_eq!((made.notes, made.lost), (2, 1));
        let got = mine_doc_get(d, args(json!({"id": made.id}))).unwrap();
        assert_eq!((got.info.title.as_str(), got.info.base.as_str(), got.info.kind.as_str()), ("ביאור על ספר לדוגמה", lib, "book"));
        let v: Value = serde_json::from_str(&got.body).unwrap();
        let streams = kids(pm_doc(&v));
        assert_eq!(streams.iter().map(|s| (attr(s, "id"), attr(s, "kind"), s["attrs"]["lock"].as_bool().unwrap_or(false))).collect::<Vec<_>>(), vec![("main", "main", true), ("c1", "dh", false), ("fn", "notes", true)]);
        let main = kids(&streams[0]);
        assert_eq!(main.iter().map(kind).collect::<Vec<_>>(), ["heading", "paragraph", "paragraph", "heading", "paragraph"]);
        // the words noted carry the note's mark, with their niqqud, and the rest of the line is as it was
        let first = kids(&main[1]);
        let marked: String = first.iter().filter(|n| n["marks"].as_array().is_some_and(|m| m.iter().any(|x| x["type"] == "dh" && x["attrs"]["aid"] == "u1"))).filter_map(|n| n["text"].as_str()).collect();
        assert_eq!(marked, "רִאשׁוֹנָה שֶׁל");
        let all: String = first.iter().filter_map(|n| n["text"].as_str()).collect();
        assert_eq!(all, "שׁוּרָה רִאשׁוֹנָה שֶׁל הַסֵּפֶר מודגשת וסופה");
        assert!(first.iter().any(|n| n["text"] == "מודגשת" && n["marks"][0]["type"] == "strong"));
        assert!(first.iter().any(|n| kind(n) == "fnref" && attr(n, "sid") == "fn"));
        assert!(kids(&main[2]).iter().any(|n| n["text"] == "שנייה" && n["marks"][0]["attrs"]["aid"] == "u2"));
        assert_eq!(kids(&main[4])[0]["text"], "שורה שלישית & אחרונה");
        // the notes: the two that found their words, and the third kept with its place said
        let mine = kids(&streams[1]);
        assert_eq!(mine.len(), 3);
        assert_eq!(kids(&mine[1]).len(), 2);
        let mut s = String::new();
        text_of(&mine[2], &mut s);
        assert!(s.contains("המקום לא נמצא") && s.contains("הערה שאיבדה את מקומה"));
        let mut s = String::new();
        text_of(&kids(&streams[2])[0], &mut s);
        assert_eq!(s.trim(), "הערת המקור");
        // as notes with a mark: the mark stands after the words
        let made = mine_doc_from_book(d, args(json!({"path": book.to_string_lossy(), "name": "ספר", "title": "ספר לדוגמה", "lib": lib, "marks": true, "text": "notes"}))).unwrap();
        let v: Value = serde_json::from_str(&mine_doc_get(d, args(json!({"id": made.id}))).unwrap().body).unwrap();
        let first = kids(&kids(&kids(pm_doc(&v))[0])[1]).to_vec();
        let at = first.iter().position(|n| kind(n) == "fnref" && attr(n, "aid") == "u1").unwrap();
        assert!(first[at - 1]["text"].as_str().unwrap().ends_with("רִאשׁוֹנָה שֶׁל"));
    }

    #[test]
    fn a_large_opening_word_is_large_in_the_book_too() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let body = json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
            {"type": "paragraph", "attrs": {"open": 3}, "content": [t("פתיחה של פסקה")]}, par("", "", vec![t("פסקה רגילה")])]}]}});
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור", "body": body.to_string()})).unwrap()["id"].as_i64().unwrap();
        let p = mine_doc_publish(d, args(json!({"id": id}))).unwrap();
        let main = std::fs::read_to_string(d.join("added").join(&p.main)).unwrap();
        assert_eq!(main.lines().skip(1).collect::<Vec<_>>(), ["<b><big>פתיחה </big></b>של פסקה", "פסקה רגילה"]);
    }

    #[test]
    fn a_document_goes_out_as_a_library_file() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור: ניסיון", "author": "פלוני", "body": body().to_string()})).unwrap()["id"].as_i64().unwrap();
        let out = d.join("חיבור.eshkolot");
        let made = mine_doc_pack(d, args(json!({"id": id, "path": out.to_string_lossy()}))).unwrap();
        assert_eq!(made.books, 3);
        assert!(made.size > 0 && out.is_file());
        // nothing is left beside it, nor in the data folder
        assert!(!d.join("חיבור.eshkolot.part").exists());
        assert!(std::fs::read_dir(d).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with("mine-pack-")));
        // written again over itself (before anything opens it: Windows renames over no file something holds open)
        mine_doc_pack(d, args(json!({"id": id, "path": out.to_string_lossy()}))).unwrap();
        // the file is a pack the program reads: the three books, the main one first, in one folder
        let pack = crate::okpack::open(&out.to_string_lossy()).unwrap();
        let titles: Vec<String> = pack["books"].as_array().unwrap().iter().map(|b| b["title"].as_str().unwrap_or("").to_string()).collect();
        assert_eq!(titles.len(), 3, "{pack}");
        assert!(titles.contains(&"חיבור: ניסיון".to_string()) && titles.contains(&"ביאור על חיבור: ניסיון".to_string()), "{titles:?}");
    }

    #[test]
    fn the_pictures_of_a_document_go_with_its_library_file() {
        let png: &[u8] = b"\x89PNG\r\n\x1a\nrest";
        let (dir, elsewhere) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור"})).unwrap()["id"].as_i64().unwrap();
        let name = run(super::super::docs::mine_doc_file_put, d, &json!({"doc": id, "name": "א.png", "mime": "image/png", "b64": crate::feedback::b64(png)})).unwrap();
        let name = name.as_str().unwrap();
        let body = json!({"v": 1, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
            par("", "", vec![t("פסקה")]), {"type": "image", "attrs": {"src": name, "w": 120}}]}]}});
        run(mine_doc_put, d, &json!({"id": id, "body": body.to_string()})).unwrap();
        let out = d.join("חיבור.eshkolot");
        mine_doc_pack(d, args(json!({"id": id, "path": out.to_string_lossy()}))).unwrap();
        // on another computer, where the document is not
        let pack = out.to_string_lossy().to_string();
        let names = crate::okpack::pic_names(&pack, 1).unwrap();
        assert_eq!(names.len(), 1);
        assert!(crate::okpack::book_lines(&pack, 1).unwrap().iter().any(|l| l.contains(&format!("data-pic=\"{}\"", names[0]))));
        let ask = |book: i64| crate::bookrich::book_pic(elsewhere.path(), args(json!({"pack": pack, "id": book, "pic": names[0]}))).unwrap();
        assert_eq!(ask(1), Some(format!("data:image/png;base64,{}", crate::feedback::b64(png))));
        assert_eq!(ask(2), None);
    }

    #[test]
    fn the_entities_of_a_books_line_are_read() {
        assert_eq!(unescape("א&thinsp;׀ ב&nbsp;ג &amp; &lt;ד&gt; &#1488;&#x5d1; &unknown; & סוף"), "א\u{2009}׀ ב\u{a0}ג & <ד> אב &unknown; & סוף");
    }

    #[test]
    fn a_quote_is_found_by_its_letters() {
        assert_eq!(find_quote("אבג דהו אבג", "אבג", ""), Some((0, 3)));
        assert_eq!(find_quote("אבג דהו אבג", "אבג", "דהו "), Some((8, 11)));
        // (a quote may be a part of a word: a note may stand on one letter)
        assert_eq!(find_quote("בְּרֵאשִׁית בָּרָא", "ברא", ""), Some((0, 6)));
        assert_eq!(find_quote("בְּרֵאשִׁית בָּרָא", "ברא", "בראשית "), Some((12, 18)));
        assert_eq!(find_quote("אבג", "דהו", ""), None);
        assert_eq!(file_name(" ../a:b*c?.txt "), "a b c .txt");
        assert_eq!(file_name("///"), "ללא שם");
    }
}
