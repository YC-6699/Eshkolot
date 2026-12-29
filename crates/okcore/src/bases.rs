//! Which book comments on which (the owner's rule, Dec 2026): in the library's packs a commentary is one because
//! the library's own list says so, never because its name or a stray link made it look like one — many books named
//! "… על התורה" are derashot, not commentaries.
//!
//! The list is one file, the books repo's branch `library` → `order/commentaries.json`:
//!
//! ```json
//! { "books": { "<commentary>": "<its base text>",
//!              "<commentary>": ["<base>", "<base>", "prefix/*"],
//!              "<commentary>": { "base": "<its base text>", "also": ["<another>"] } },
//!   "not": [ "<a book that was checked and is no commentary>", "prefix/*" ] }
//! ```
//!
//! books by their work ids; `prefix/*` = every book whose id begins so (a commentary on the whole Mishneh Torah). A
//! book with one base text stands with it always (the extra `base`, `library::links_of`); a book on several is offered
//! beside each by its line links. `packtool bases <pack> <list>`, run at every build of a pack after its order:
//! writes the bases, marks the pack (`bases` = "explicit": the program then never guesses by the names of its books),
//! and makes every line link of commentary or translation that the list does not know of a reference ("מראה מקום"): it
//! stays, but no longer brings the book among the commentaries. A link is known when the commentary is in the list
//! and the other book is one of its bases, or stands on the same base text as it does (a commentary on Rashi's
//! commentary on Genesis may be linked to Genesis, and to another commentary on it). A pair the source keeps the
//! other way round — the text as the commentary on its commentary — is turned to the list's direction.

use crate::okpack::{books_hash_of, put_extra, unzip_json, zip_links};
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

/// The pack's key that says its commentaries are the list's, and its value.
pub const KEY: &str = "bases";
pub const EXPLICIT: &str = "explicit";

#[derive(Default)]
struct List {
    /// commentary → (its one base text, every book it is on)
    of: HashMap<String, (Option<String>, Vec<String>)>,
    not: HashSet<String>,
    not_under: Vec<String>,
}

/// Does the list's `name` (a work id, or `prefix/*`) mean `work`?
fn means(name: &str, work: &str) -> bool {
    name == work || name.strip_suffix('*').is_some_and(|p| work.starts_with(p))
}

impl List {
    fn read(v: &Value) -> List {
        let texts = |v: &Value| -> Vec<String> { v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect() };
        let mut l = List::default();
        for (w, b) in v["books"].as_object().into_iter().flatten() {
            let (one, all) = match b {
                Value::String(s) => (Some(s.clone()), vec![s.clone()]),
                Value::Array(_) => (None, texts(b)),
                _ => {
                    let one = b["base"].as_str().map(String::from);
                    (one.clone(), one.into_iter().chain(texts(&b["also"])).collect())
                }
            };
            l.of.insert(w.clone(), (one, all));
        }
        for n in texts(&v["not"]) {
            match n.strip_suffix('*') {
                Some(p) => l.not_under.push(p.to_string()),
                None => {
                    l.not.insert(n);
                }
            }
        }
        l
    }
    /// the texts at the bottom of a book: its bases' bases, down to a book that comments on none
    fn roots(&self, work: &str) -> BTreeSet<String> {
        let (mut out, mut seen, mut todo) = (BTreeSet::new(), HashSet::new(), vec![work.to_string()]);
        while let Some(w) = todo.pop() {
            if !seen.insert(w.clone()) {
                continue;
            }
            match self.of.get(&w) {
                Some((_, all)) if !all.is_empty() => todo.extend(all.iter().cloned()),
                _ => {
                    out.insert(w);
                }
            }
        }
        out
    }
    fn knows(&self, com: &str, base: &str) -> bool {
        let Some((_, all)) = self.of.get(com) else { return false };
        if all.iter().any(|b| means(b, base)) {
            return true;
        }
        let under = self.roots(base);
        self.roots(com).iter().any(|a| under.iter().any(|b| means(a, b) || means(b, a)))
    }
    fn is_not(&self, work: &str) -> bool {
        self.not.contains(work) || self.not_under.iter().any(|p| work.starts_with(p))
    }
}

/// A line link (`okpack::Writer::add_links`) seen from its other book.
fn turn_link(x: &Value) -> Value {
    let mut extra = x[4].clone();
    for a in extra.get_mut("a").and_then(|a| a.as_array_mut()).into_iter().flatten() {
        a[0] = json!(1 - a[0].as_i64().unwrap_or(0));
    }
    if let Some(s) = extra.get_mut("s").and_then(|s| s.as_array_mut()) {
        s.reverse();
    }
    json!([x[2], x[3], x[0], x[1], extra])
}

/// What `apply` did.
#[derive(Serialize, Debug, Default)]
pub struct Report {
    /// books of the pack that the list has as commentaries, and those of them with one base text
    pub commentaries: usize,
    pub with_one_base: usize,
    /// pairs of books whose links of commentary became references, and how many links
    pub pairs_to_reference: usize,
    pub links_to_reference: i64,
    /// pairs the source has the wrong way round (the text as a commentary on its commentary), turned
    pub pairs_turned: usize,
    /// books that look like commentaries (their name, or links of commentary) and that the list says nothing of: new
    /// ones of the source, to be decided. Until then they are no commentaries.
    pub undecided: Vec<Undecided>,
}

#[derive(Serialize, Debug)]
pub struct Undecided {
    pub work: String,
    pub title: String,
    /// the book most of its links of commentary point at, and how many
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked: Option<(String, i64)>,
}

pub fn apply(pack: &Path, list: &Value) -> Result<Report> {
    let mut list = List::read(list);
    crate::okpack::forget(pack);
    let mut conn = Connection::open(pack)?;
    let tx = conn.transaction()?;
    let mut rep = Report::default();
    let books: Vec<(i64, String, String)> = {
        let mut st = tx.prepare("SELECT id, work, title FROM book ORDER BY work")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    // a book of our own says itself what it comments on (`ownbooks.rs`)
    for (id, work, _) in &books {
        if list.of.contains_key(work) {
            continue;
        }
        let d: Option<Vec<u8>> = tx.query_row("SELECT data FROM book_extra WHERE book = ?1 AND key = ?2", params![id, crate::ownbooks::BASE], |r| r.get(0)).optional()?;
        if let Some(b) = d.map(|d| unzip_json(&d)).transpose()?.as_ref().and_then(|b| b.as_str()) {
            list.of.insert(work.clone(), (Some(b.to_string()), vec![b.to_string()]));
        }
    }
    for (id, work, _) in &books {
        let Some((one, _)) = list.of.get(work) else { continue };
        rep.commentaries += 1;
        if let Some(b) = one {
            put_extra(&tx, *id, "base", &json!(b))?;
            rep.with_one_base += 1;
        }
    }
    // ---- the line links
    let work_of: HashMap<i64, &str> = books.iter().map(|b| (b.0, b.1.as_str())).collect();
    let kinds: HashMap<i64, String> = {
        let mut st = tx.prepare("SELECT id, name FROM link_kind")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    // which of the two books is the commentary: as `packlinks` reads a pack
    let rels: HashSet<(i64, i64)> = {
        let mut st = tx.prepare("SELECT book, other FROM relation WHERE kind IN ('base', 'targum')")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    let db_order = !rels.is_empty();
    let rows: Vec<(i64, i64, i64, i64)> = {
        let mut st = tx.prepare("SELECT from_book, to_book, kind, n FROM link_pair")?;
        let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;
        v
    };
    let mut linked: HashMap<&str, HashMap<&str, i64>> = HashMap::new();
    let mut stray: Vec<(i64, i64, i64, i64)> = vec![];
    let mut turned: Vec<(i64, i64, i64)> = vec![];
    for (from, to, kind, n) in rows {
        if kinds.get(&kind).is_none_or(|k| crate::packlinks::class(k) > 1) {
            continue;
        }
        let (Some(&f), Some(&t)) = (work_of.get(&from), work_of.get(&to)) else { continue };
        let turn = rels.contains(&(to, from)) || (db_order && !rels.contains(&(from, to)));
        let (com, base) = if turn { (t, f) } else { (f, t) };
        if list.knows(com, base) {
            continue;
        }
        if list.knows(base, com) {
            turned.push((from, to, kind));
        } else {
            if !list.of.contains_key(com) {
                *linked.entry(com).or_default().entry(base).or_default() += n;
            }
            stray.push((from, to, kind, n));
        }
    }
    rep.pairs_turned = turned.len();
    for (from, to, kind) in turned {
        let data: Vec<u8> = tx.query_row("SELECT data FROM link_pair WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, kind], |r| r.get(0))?;
        let mut rows: Vec<Value> = unzip_json(&data)?.as_array().into_iter().flatten().map(turn_link).collect();
        rows.sort_by_key(|x| (x[0].as_i64(), x[2].as_i64()));
        let (n, hash, data) = zip_links(&Value::Array(rows))?;
        tx.execute("DELETE FROM link_pair WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, kind])?;
        tx.execute("INSERT OR REPLACE INTO link_pair (from_book, to_book, kind, n, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![to, from, kind, n, hash, data])?;
    }
    if !stray.is_empty() {
        tx.execute("INSERT OR IGNORE INTO link_kind (id, name) SELECT coalesce(max(id), 0) + 1, 'reference' FROM link_kind WHERE NOT EXISTS (SELECT 1 FROM link_kind WHERE name = 'reference')", [])?;
        let reference: i64 = tx.query_row("SELECT id FROM link_kind WHERE name = 'reference'", [], |r| r.get(0))?;
        let pairs: HashSet<(i64, i64)> = stray.iter().map(|x| (x.0, x.1)).collect();
        rep.pairs_to_reference = pairs.len();
        for (from, to, kind, n) in stray {
            rep.links_to_reference += n;
            let there: Option<Vec<u8>> = tx.query_row("SELECT data FROM link_pair WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, reference], |r| r.get(0)).optional()?;
            let Some(there) = there else {
                tx.execute("UPDATE link_pair SET kind = ?4 WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, kind, reference])?;
                continue;
            };
            // the two books have references already: one list of both
            let here: Vec<u8> = tx.query_row("SELECT data FROM link_pair WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, kind], |r| r.get(0))?;
            let mut all = unzip_json(&there)?.as_array().cloned().unwrap_or_default();
            all.extend(unzip_json(&here)?.as_array().into_iter().flatten().cloned());
            all.sort_by_key(|x| (x[0].as_i64(), x[2].as_i64()));
            all.dedup_by_key(|x| (x[0].as_i64(), x[2].as_i64()));
            let (n, hash, data) = zip_links(&Value::Array(all))?;
            tx.execute("UPDATE link_pair SET n = ?4, hash = ?5, data = ?6 WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, reference, n, hash, data])?;
            tx.execute("DELETE FROM link_pair WHERE from_book = ?1 AND to_book = ?2 AND kind = ?3", params![from, to, kind])?;
        }
    }
    for (_, work, title) in &books {
        if list.of.contains_key(work) || list.is_not(work) {
            continue;
        }
        let best = linked.get(work.as_str()).and_then(|m| m.iter().max_by_key(|(b, n)| (**n, std::cmp::Reverse(**b)))).map(|(b, n)| (b.to_string(), *n));
        if best.is_some() || title.contains(" על ") {
            rep.undecided.push(Undecided { work: work.clone(), title: title.clone(), linked: best });
        }
    }
    tx.execute("INSERT OR REPLACE INTO pack (key, value) VALUES (?1, ?2)", params![KEY, EXPLICIT])?;
    let h = books_hash_of(&tx, "main")?;
    tx.execute("INSERT OR REPLACE INTO pack (key, value) VALUES ('books_hash', ?1)", params![h])?;
    tx.commit()?;
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_is_a_commentary_only_where_the_list_says_so() {
        let l = List::read(&json!({
            "books": {
                "רשי/בראשית": "תנך/בראשית", "מזרחי": ["רשי/בראשית", "רשי/שמות"], "רשי/שמות": "תנך/שמות",
                "אור": "רמבם/*", "חתם": { "base": "שוע", "also": ["טור"] }
            },
            "not": ["דרשות/*", "דברי יואל"]
        }));
        assert!(l.knows("רשי/בראשית", "תנך/בראשית"));
        assert!(!l.knows("רשי/בראשית", "תנך/שמות"));
        // a commentary on Rashi stands on Genesis too, and one on both books on each
        assert!(l.knows("מזרחי", "תנך/בראשית") && l.knows("מזרחי", "רשי/שמות") && !l.knows("מזרחי", "תנך/ויקרא"));
        assert!(l.knows("אור", "רמבם/הלכות שבת") && !l.knows("אור", "שוע"));
        assert!(l.knows("חתם", "טור"));
        // a book of no commentary has none, also towards a commentary on it
        assert!(!l.knows("תנך/בראשית", "רשי/בראשית") && !l.knows("דברי יואל", "תנך/בראשית"));
        assert!(l.is_not("דרשות/א") && l.is_not("דברי יואל") && !l.is_not("אור"));
    }

    #[test]
    fn a_pack_takes_its_commentaries_from_the_list() {
        use crate::okpack::{book_extra, book_links, open, BookIn, PackMeta, Writer};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.okpack");
        let mut w = Writer::create(&path, PackMeta { id: "p".into(), name: "p".into(), ..Default::default() }).unwrap();
        for t in ["בראשית", "רשי", "דרשות על בראשית", "גידולי תרומה", "ספר התרומות", "חדש על בראשית"] {
            w.add(BookIn { work: t.into(), title: t.into(), category: vec!["ספרים".into()], lines: ["<h1>x</h1>", "א", "ב", "ג"].map(String::from).to_vec(), ..Default::default() }).unwrap();
        }
        w.flush().unwrap();
        let id: HashMap<&str, i64> = ["בראשית", "רשי", "דרשות על בראשית", "גידולי תרומה", "ספר התרומות"].into_iter().map(|t| (t, w.book_id(t).unwrap())).collect();
        w.add_links(id["רשי"], id["בראשית"], "commentary", &json!([[1, null, 1, null, 0]])).unwrap();
        w.add_links(id["דרשות על בראשית"], id["בראשית"], "commentary", &json!([[1, null, 1, null, 0], [3, null, 2, null, 0]])).unwrap();
        w.add_links(id["דרשות על בראשית"], id["בראשית"], "reference", &json!([[1, null, 1, null, 0], [2, null, 3, null, 0]])).unwrap();
        w.add_links(id["ספר התרומות"], id["גידולי תרומה"], "commentary", &json!([[1, null, 3, null, 0], [2, 3, 1, null, { "a": [[0, 4, 7, "א"]], "p": 1 }]])).unwrap();
        w.finish().unwrap();

        let list = json!({ "books": { "רשי": "בראשית", "גידולי תרומה": "ספר התרומות" }, "not": ["דרשות*"] });
        let r = apply(&path, &list).unwrap();
        assert_eq!((r.commentaries, r.with_one_base, r.pairs_to_reference, r.links_to_reference, r.pairs_turned), (2, 2, 1, 2, 1));
        assert_eq!(r.undecided.iter().map(|u| u.title.as_str()).collect::<Vec<_>>(), ["חדש על בראשית"]);
        let p = path.to_string_lossy().to_string();
        assert_eq!(open(&p).unwrap()["meta"][KEY], EXPLICIT);
        assert_eq!(book_extra(&p, id["רשי"], "base").unwrap(), json!("בראשית"));
        assert_eq!(book_extra(&p, id["דרשות על בראשית"], "base").unwrap(), Value::Null);
        // the derashot's links stay, as references, each once
        let l = book_links(&p, id["דרשות על בראשית"]).unwrap();
        assert_eq!(l["from"].as_array().unwrap().len(), 1);
        assert_eq!((&l["from"][0]["kind"], l["from"][0]["rows"].as_array().unwrap().len()), (&json!("reference"), 3));
        // the source had the text as a commentary on its commentary
        let l = book_links(&p, id["גידולי תרומה"]).unwrap();
        assert_eq!((&l["to"], &l["from"][0]["book"]), (&json!([]), &json!(id["ספר התרומות"])));
        assert_eq!(l["from"][0]["rows"], json!([[1, null, 2, 3, { "a": [[1, 4, 7, "א"]], "p": 1 }], [3, null, 1, null, 0]]));
    }
}
