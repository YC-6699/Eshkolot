//! Books of our own that the library אשכולות carries beside the source's (`eshkolot-library/books/*.json`, Dec 2026: the
//! glosses printed on the daf, typed from the page). `packtool books <pack> <folder>` puts them into the pack at every
//! build, after the pack's own corrections: `{work, title, authors, category: [..], ord, source, license, lines: [..],
//! base?, replaces?, links_out?, about?}` — `base` the work id of the book it comments on (which `bases` then takes as it is),
//! `replaces` the book of another library it is the better text of, and `links_out` its line links, as a
//! correction's (`fixes.rs`).

use crate::okpack::{insert_book, refresh_books_hash, set_extra, BookIn};
use anyhow::{bail, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

/// The extra that keeps such a book's `base` until `bases` reads it: the extra `base` itself is made anew by the order.
pub(crate) const BASE: &str = "own_base";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OwnBook {
    work: String,
    title: String,
    #[serde(default)]
    authors: Vec<String>,
    category: Vec<String>,
    #[serde(default)]
    ord: i64,
    #[serde(default)]
    source: String,
    #[serde(default)]
    license: String,
    lines: Vec<String>,
    base: Option<String>,
    replaces: Option<String>,
    #[serde(default)]
    links_out: Vec<Value>,
    /// what is known of the book for the window אודות הספר, in the form of `about.rs`
    #[serde(default)]
    about: serde_json::Map<String, Value>,
}

/// Puts every book of the folder into the pack; answers how many. A file that does not read, a book with no text or
/// links that name a line it does not have fail the build: these are our own files.
pub fn apply(pack: &Path, dir: &Path) -> Result<usize> {
    let mut files: Vec<_> = std::fs::read_dir(dir)?.filter_map(|e| Some(e.ok()?.path())).filter(|p| p.extension().is_some_and(|e| e == "json")).collect();
    files.sort();
    for f in &files {
        let b: OwnBook = serde_json::from_slice(&std::fs::read(f)?).with_context(|| f.display().to_string())?;
        if b.lines.is_empty() || b.category.is_empty() {
            bail!("{}: a book with no text or no place", f.display());
        }
        let n = b.lines.len() as u64;
        for l in &b.links_out {
            let rows = l[2].as_array().map(Vec::as_slice).unwrap_or_default();
            if l[0].as_str().is_none() || rows.is_empty() || rows.len() % 2 != 0 || rows.iter().step_by(2).any(|x| x.as_u64().is_none_or(|x| x >= n)) {
                bail!("{}: links that do not fit the book", f.display());
            }
        }
        let work = b.work.clone();
        insert_book(pack, &BookIn { work: b.work, title: b.title, authors: b.authors, category: b.category, ord: b.ord, source: b.source, license: b.license, lines: b.lines, meta: json!({}) })?;
        for (k, v) in [(BASE, &b.base), ("replaces", &b.replaces)] {
            if let Some(v) = v {
                set_extra(pack, &work, k, &json!(v))?;
            }
        }
        // the book's own description: what the library says of all its other books is not said of it (`about.rs`)
        let mut about = b.about;
        about.insert(crate::about::OWN.into(), json!(true));
        set_extra(pack, &work, "about", &Value::Object(about))?;
        if !b.links_out.is_empty() {
            crate::fixes::add_links_out(pack, &work, &b.links_out)?;
        }
    }
    refresh_books_hash(pack)?;
    Ok(files.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::okpack::{book_by_work, book_extra, book_links, open, PackMeta, Writer};

    #[test]
    fn our_books_come_into_the_pack_with_their_base_and_links() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.okpack");
        let mut w = Writer::create(&path, PackMeta { id: "p".into(), name: "p".into(), ..Default::default() }).unwrap();
        w.add(BookIn { work: "o/ברכות".into(), title: "ברכות".into(), category: vec!["תלמוד בבלי".into()], lines: ["<h1>ברכות</h1>", "א", "ב"].map(String::from).to_vec(), ..Default::default() }).unwrap();
        w.finish().unwrap();
        let books = dir.path().join("books");
        std::fs::create_dir(&books).unwrap();
        let b = json!({ "work": "e/גרא", "title": "הגהות הגר\"א על ברכות", "category": ["תלמוד בבלי", "אחרונים"], "lines": ["<h1>x</h1>", "הגהה"],
            "base": "o/ברכות", "replaces": "z/ישן", "links_out": [["ברכות", "commentary", [1, 2]]], "about": { "edition": "הוקלד" } });
        std::fs::write(books.join("a.json"), b.to_string()).unwrap();
        // twice, as a pack that is built again: the book is there once
        assert_eq!((apply(&path, &books).unwrap(), apply(&path, &books).unwrap()), (1, 1));
        crate::okorder::apply(&path, &json!({ "books": [] })).unwrap();
        let r = crate::bases::apply(&path, &json!({ "books": {}, "not": [] })).unwrap();
        assert_eq!((r.pairs_to_reference, r.undecided.len()), (0, 0));
        let p = path.to_string_lossy().to_string();
        let (id, _) = book_by_work(&p, "e/גרא").unwrap().unwrap();
        assert_eq!((book_extra(&p, id, "base").unwrap(), book_extra(&p, id, "replaces").unwrap()), (json!("o/ברכות"), json!("z/ישן")));
        assert_eq!(book_links(&p, id).unwrap()["from"][0]["kind"], json!("commentary"));
        assert_eq!(open(&p).unwrap()["books"].as_array().unwrap().len(), 2);
        // what the library says of all its books is not said of this one
        let ab = dir.path().join("about");
        std::fs::create_dir_all(ab.join("packs")).unwrap();
        std::fs::write(ab.join("packs/p.json"), json!({ "pack": {}, "all": { "edition": "אחרת" }, "books": {} }).to_string()).unwrap();
        crate::about::apply(&path, &ab).unwrap();
        assert_eq!(book_extra(&p, id, "about").unwrap()["edition"], json!("הוקלד"));
        let (base, _) = book_by_work(&p, "o/ברכות").unwrap().unwrap();
        assert_eq!(book_extra(&p, base, "about").unwrap()["edition"], json!("אחרת"));
        std::fs::write(books.join("b.json"), json!({ "work": "e/ב", "title": "ב", "category": ["ג"], "lines": ["א"], "links_out": [["ברכות", "commentary", [5, 1]]] }).to_string()).unwrap();
        assert!(apply(&path, &books).is_err());
    }
}
