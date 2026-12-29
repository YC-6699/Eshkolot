//! A book's "אודות" (the owner's request, Dec 2026): who wrote it, what it is, which printed edition and which
//! digital source its text comes from, the library it came in and the license to use and copy it.
//!
//! Nothing here is written by the program: every field is what a source says, and a field no source fills
//! is left out (the owner's rule: never invent). The data lives in the packs:
//! - the book's own row and meta (title, authors, category; Otzaria's descriptions, generations, dates and
//!   places of print, acronyms), its extra `versions` (other editions inside the book) and its extra `about`:
//!   `{edition, source: {name, url}, license, license_url, notes, text_from: [{title, source, license, notes}],
//!   fixes: [note]}` — `text_from` written by the build from Otzaria's database (the editions the text was made
//!   from), the rest by `packtool about` from the library's own files;
//! - the pack's key `about` (`packtool about`): `{pack: {about, url, fixes}, sources: {key: Source},
//!   authors: {name: Author}}`, every author written ONCE, so one correction reaches all their books.
//!
//! `apply` is `packtool about <pack> <folder>`: the folder (the branch `library` → `about/`) holds
//! `sources.json`, `authors.json` and `packs/<pack id>.json` (`{pack, all: {...}, books: {work: {...}}}`: `all` for every
//! book of the pack, then each book's own). `authors: [name]` of a book there is written into the book's own row: the
//! author of a book whose source names them only in its text.

use crate::okpack::{has_table, unzip_json, with_pack};
use anyhow::{anyhow, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

/// In a book's extra `about`: a book of our own (`ownbooks.rs`), which `all` of the library's file does not speak of.
pub(crate) const OWN: &str = "own";

/// A source of texts (a digital library) as the library's `about/sources.json` describes it.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AboutSource {
    /// its name in Hebrew
    #[serde(default)]
    pub name: Option<String>,
    /// its site
    #[serde(default)]
    pub url: Option<String>,
    /// the book's page there: `{ref}` / `{title}` are filled with the book's own reference or title
    #[serde(default)]
    pub book_url: Option<String>,
    /// the license all its texts carry, when it is one for all
    #[serde(default)]
    pub license: Option<String>,
    #[serde(default)]
    pub license_url: Option<String>,
    /// a few words on it
    #[serde(default)]
    pub about: Option<String>,
}

/// An author, as `about/authors.json` describes them; `from` = where it was taken from.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AboutAuthor {
    pub name: String,
    #[serde(default)]
    pub about: Option<String>,
    /// years of life, as the source writes them
    #[serde(default)]
    pub years: Option<String>,
    #[serde(default)]
    pub places: Option<String>,
    #[serde(default)]
    pub era: Option<String>,
    #[serde(default)]
    pub from: Option<AboutLink>,
    /// their article in the Hebrew Wikipedia, or in המכלול when only it has one (an address a source gives, never made up from the name)
    #[serde(default)]
    pub wiki: Option<String>,
    /// other names the packs give them
    #[serde(default)]
    pub aliases: Vec<String>,
    /// other books of theirs in the installed packs (filled by `book_about`)
    #[serde(default)]
    pub books: Vec<AboutBookRef>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AboutLink {
    pub name: String,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AboutBookRef {
    pub title: String,
    pub work: String,
    /// the pack it is in
    pub pack: String,
}

/// An edition of the text: the one it was made from, or another one the book carries.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AboutEdition {
    pub title: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub license: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AboutPack {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: String,
    /// the pack is never exported whole (meta `export` = "no"); its books are, unless its meta `export_block` names them
    pub no_export: bool,
    pub about: Option<String>,
    pub url: Option<String>,
}

/// Everything known about one book of a pack.
#[derive(Serialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookAbout {
    pub title: String,
    pub work: String,
    /// its place in the library, the top first
    pub category: Vec<String>,
    pub authors: Vec<AboutAuthor>,
    /// the book in a line, and at length (Otzaria's descriptions)
    pub short: Option<String>,
    pub long: Option<String>,
    pub generations: Vec<String>,
    pub print_dates: Vec<String>,
    pub print_places: Vec<String>,
    pub acronyms: Vec<String>,
    /// the printed edition the text follows
    pub edition: Option<String>,
    /// where the digital text comes from, with a link to it
    pub source: Option<AboutLink>,
    pub source_about: Option<String>,
    /// the license to use and copy it, and where it is written
    pub license: Option<String>,
    pub license_url: Option<String>,
    pub notes: Option<String>,
    /// the notices of rights and thanks the source puts at the head of the book (Otzaria's banners), in its own words;
    /// a link in them is written `[words](address)`
    pub rights: Vec<String>,
    /// the editions the text was made from, and the other editions the book carries inside it
    pub text_from: Vec<AboutEdition>,
    pub other_editions: Vec<AboutEdition>,
    /// our own corrections of the book (shown for the library אשכולות only)
    pub fixes: Vec<String>,
    /// it is shown in place of another installed library's book, as the more exact text (`replaces`): that library's name
    pub instead_of: Option<String>,
    pub pack: AboutPack,
    pub lines: i64,
    pub words: i64,
    /// the book's own file kept in the pack (a PDF)
    pub file_mime: Option<String>,
    pub file_size: Option<i64>,
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(|s| s.trim().to_string()).or_else(|| (!x.is_null()).then(|| x.to_string()))).filter(|s| !s.is_empty()).collect()
}
fn text(v: &Value) -> Option<String> {
    v.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}
fn edition_of(v: &Value) -> Option<AboutEdition> {
    let title = text(&v["title"])?;
    // Sefaria's "unknown" license says nothing: it is left out
    let license = text(&v["license"]).filter(|l| !l.eq_ignore_ascii_case("unknown"));
    Some(AboutEdition { title, source: text(&v["source"]), license, notes: text(&v["notes"]) })
}

/// The words of a book's text, its tags left out.
fn count_words(lines: &[String]) -> i64 {
    let mut n = 0i64;
    for l in lines {
        let mut in_tag = false;
        let mut in_word = false;
        for c in l.chars() {
            match c {
                '<' => {
                    in_tag = true;
                    in_word = false;
                }
                '>' => in_tag = false,
                _ if in_tag => {}
                c if c.is_alphanumeric() => {
                    if !in_word {
                        n += 1;
                        in_word = true;
                    }
                }
                '"' | '\'' | '״' | '׳' | '\u{05be}' => {}
                _ => in_word = false,
            }
        }
    }
    n
}

/// A book's title as it stands in a notice's address (`…/wiki/{title}`): what would end the link or the address is written by its code.
fn title_in_address(title: &str) -> String {
    title.replace(' ', "_").replace('"', "%22").replace('(', "%28").replace(')', "%29")
}

/// `book_about`: everything known about the book `id` of the pack `path`; `packs` = the installed packs,
/// searched for the authors' other books.
pub fn book_about(path: &str, id: i64, packs: &[String]) -> Result<BookAbout> {
    let (mut a, replaces) = with_pack(path, |p| {
        let c = p.conn;
        let meta: BTreeMap<String, String> = {
            let mut st = c.prepare("SELECT key, value FROM pack")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
            rows.flatten().collect()
        };
        let about: Value = meta.get("about").and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null);
        let (work, title, authors, cat, lines, source, license, bmeta): (String, String, String, Option<i64>, i64, Option<String>, Option<String>, String) = c
            .query_row("SELECT work, title, authors, category, lines, source, license, meta FROM book WHERE id = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))
            .optional()?
            .ok_or_else(|| anyhow!("הספר לא נמצא בחבילה"))?;
        let bm: Value = serde_json::from_str(&bmeta).unwrap_or(Value::Null);
        let extra = |key: &str| -> Result<Value> {
            if !has_table(c, "main", "book_extra")? {
                return Ok(Value::Null);
            }
            let d: Option<Vec<u8>> = c.query_row("SELECT data FROM book_extra WHERE book = ?1 AND key = ?2", params![id, key], |r| r.get(0)).optional()?;
            d.map(|d| unzip_json(&d)).unwrap_or(Ok(Value::Null))
        };
        let ba = extra("about")?;
        let versions = extra("versions")?;
        let mut replaces = strings(&extra("replaces_all")?);
        replaces.extend(text(&extra("replaces")?));
        // the category's path
        let mut category = vec![];
        let mut at = cat;
        let mut guard = 0;
        while let Some(i) = at {
            let r: Option<(Option<i64>, String)> = c.query_row("SELECT parent, title FROM category WHERE id = ?1", params![i], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
            let Some((par, t)) = r else { break };
            category.insert(0, t);
            at = par;
            guard += 1;
            if guard > 40 {
                break;
            }
        }
        let file: Option<(String, i64)> = if has_table(c, "main", "book_file")? { c.query_row("SELECT mime, size FROM book_file WHERE book = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?))).optional()? } else { None };
        // the source: the book's own words first, then the library's description of its source
        let src_key = source.clone().unwrap_or_default();
        // a book that names its own source (our MAM Bible names Wikisource) takes nothing of its pack's source:
        // neither its description nor its license
        let own_source = ba.get("source").filter(|s| s.is_object()).is_some();
        let src: AboutSource = if own_source { AboutSource::default() } else { serde_json::from_value(about["sources"][&src_key].clone()).unwrap_or_default() };
        let book_ref = text(&bm["ref"]).unwrap_or_else(|| title.clone());
        let fill = |u: &str| u.replace("{ref}", &book_ref.replace(' ', "_")).replace("{title}", &title.replace(' ', "_"));
        let source_link = if let Some(s) = ba.get("source").filter(|s| s.is_object()) {
            text(&s["name"]).map(|name| AboutLink { name, url: text(&s["url"]) })
        } else if let Some(name) = src.name.clone() {
            Some(AboutLink { name, url: src.book_url.as_deref().map(fill).or(src.url.clone()) })
        } else {
            None
        };
        let lic = text(&ba["license"]).or(src.license.clone()).or_else(|| license.clone().filter(|l| !l.trim().is_empty()));
        let lic_url = if text(&ba["license"]).is_some() { text(&ba["license_url"]) } else { src.license_url.clone() };
        let names: Vec<String> = serde_json::from_str(&authors).unwrap_or_default();
        let authors: Vec<AboutAuthor> = names
            .iter()
            .map(|n| {
                let mut x: AboutAuthor = serde_json::from_value(about["authors"][n].clone()).unwrap_or_default();
                x.name = n.clone();
                x
            })
            .collect();
        let pk = &about["pack"];
        let mut fixes = strings(&ba["fixes"]);
        if let Some(f) = text(&pk["fixes"]) {
            fixes.insert(0, f);
        }
        let rights = strings(&bm["banners"]).iter().map(|b| b.replace("{title}", &title_in_address(&title))).collect();
        let a = BookAbout {
            title,
            work,
            category,
            authors,
            // the long description, when it only goes on from the short one, is the one shown
            short: text(&bm["about"]).filter(|a| !text(&bm["description"]).is_some_and(|d| d != *a && d.starts_with(a.trim_end_matches(['.', ' '])))),
            long: text(&bm["description"]).filter(|d| Some(d) != text(&bm["about"]).as_ref()),
            generations: strings(&bm["generations"]),
            print_dates: strings(&bm["printDates"]),
            print_places: strings(&bm["printPlaces"]),
            acronyms: strings(&bm["acronyms"]),
            edition: text(&ba["edition"]),
            source: source_link,
            source_about: src.about.clone(),
            license: lic,
            license_url: lic_url,
            notes: text(&ba["notes"]),
            rights,
            text_from: ba["text_from"].as_array().into_iter().flatten().filter_map(edition_of).collect(),
            other_editions: versions.as_array().into_iter().flatten().filter_map(edition_of).collect(),
            fixes,
            instead_of: None,
            pack: AboutPack {
                id: meta.get("id").cloned().unwrap_or_default(),
                name: meta.get("name").cloned().unwrap_or_default(),
                version: meta.get("version").cloned().unwrap_or_default(),
                kind: meta.get("kind").cloned().unwrap_or_default(),
                no_export: meta.get("export").map(|e| e == "no").unwrap_or(false),
                about: text(&pk["about"]),
                url: text(&pk["url"]),
            },
            lines,
            words: 0,
            file_mime: file.as_ref().map(|f| f.0.clone()),
            file_size: file.map(|f| f.1),
        };
        Ok((a, replaces))
    })?;
    // the book whose place it takes (or one of those it is the whole of), only where that book is installed
    for w in replaces {
        if a.instead_of.is_some() {
            break;
        }
        a.instead_of = packs.iter().filter(|p| *p != path).find_map(|p| {
            with_pack(p, |p| {
                let there = p.conn.query_row("SELECT 1 FROM book WHERE work = ?1", params![w], |_| Ok(())).optional()?.is_some();
                Ok(if there { p.conn.query_row("SELECT value FROM pack WHERE key = 'name'", [], |r| r.get::<_, String>(0)).optional()? } else { None })
            })
            .ok()
            .flatten()
        });
    }
    // a PDF's text is its OCR layer: its words say little of the book
    if a.file_mime.is_none() {
        a.words = count_words(&crate::okpack::book_lines(path, id)?);
    }
    // the authors' other books, in every installed pack
    for au in a.authors.iter_mut() {
        let mut names: Vec<String> = vec![au.name.clone()];
        names.extend(au.aliases.iter().cloned());
        let mut seen = HashSet::new();
        for pk in packs.iter().map(String::as_str).chain(std::iter::once(path)) {
            if !seen.insert(pk.to_string()) {
                continue;
            }
            let found = with_pack(pk, |p| {
                let pname: String = p.conn.query_row("SELECT value FROM pack WHERE key = 'name'", [], |r| r.get(0)).optional()?.unwrap_or_default();
                let mut out = vec![];
                let mut st = p.conn.prepare_cached("SELECT title, work FROM book WHERE authors LIKE ?1 ORDER BY category, ord LIMIT 200")?;
                for n in &names {
                    for r in st.query_map(params![format!("%{}%", serde_json::to_string(n)?)], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.flatten() {
                        out.push(AboutBookRef { title: r.0, work: r.1, pack: pname.clone() });
                    }
                }
                Ok(out)
            });
            if let Ok(found) = found {
                au.books.extend(found.into_iter().filter(|b| b.work != a.work));
            }
        }
        let mut w = HashSet::new();
        au.books.retain(|b| w.insert(b.work.clone()));
    }
    Ok(a)
}

/// What `apply` did.
#[derive(Serialize, Debug, Default)]
pub struct ApplyReport {
    pub books: usize,
    pub authors: usize,
    /// books whose authors were written by the list
    pub named: usize,
    pub sources: usize,
    /// works named in the pack's file that the pack does not hold
    pub missing: Vec<String>,
}

fn read_json(p: &Path) -> Result<Value> {
    if !p.exists() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&std::fs::read_to_string(p)?).map_err(|e| anyhow!("{}: {e}", p.display()))
}

/// `packtool about <pack> <folder>`: the library's descriptions of sources, authors and books, put into the pack
/// (its key `about`, and each book's extra `about`, merged with what the build wrote there).
pub fn apply(pack: &Path, dir: &Path) -> Result<ApplyReport> {
    let sources = read_json(&dir.join("sources.json"))?;
    let authors = read_json(&dir.join("authors.json"))?;
    crate::okpack::forget(pack);
    let conn = Connection::open(pack)?;
    let id: String = conn.query_row("SELECT value FROM pack WHERE key = 'id'", [], |r| r.get(0)).optional()?.unwrap_or_default();
    let own = read_json(&dir.join("packs").join(format!("{id}.json")))?;
    let mut rep = ApplyReport::default();
    // a book whose source gave no author of its own, only in its text: the list names them
    for (work, v) in own["books"].as_object().into_iter().flatten() {
        let names = strings(&v["authors"]);
        if !names.is_empty() && conn.execute("UPDATE book SET authors = ?2 WHERE work = ?1", params![work, json!(names).to_string()])? > 0 {
            rep.named += 1;
        }
    }
    // only what this pack's books use
    let mut used_sources = HashSet::new();
    let mut used_authors = HashSet::new();
    {
        let mut st = conn.prepare("SELECT source, authors FROM book")?;
        for r in st.query_map([], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?)))?.flatten() {
            if let Some(s) = r.0 {
                used_sources.insert(s);
            }
            for a in serde_json::from_str::<Vec<String>>(&r.1).unwrap_or_default() {
                used_authors.insert(a);
            }
        }
    }
    let mut src_out = Map::new();
    for (k, v) in sources.as_object().into_iter().flatten() {
        if used_sources.contains(k) {
            src_out.insert(k.clone(), v.clone());
        }
    }
    let mut au_out = Map::new();
    for (k, v) in authors.as_object().into_iter().flatten() {
        let names: Vec<String> = std::iter::once(k.clone()).chain(strings(&v["aliases"])).collect();
        for n in names.iter().filter(|n| used_authors.contains(*n)) {
            let mut v = v.clone();
            v["name"] = json!(k);
            au_out.insert(n.clone(), v);
        }
    }
    rep.sources = src_out.len();
    rep.authors = au_out.len();
    let about = json!({ "pack": own["pack"], "sources": src_out, "authors": au_out });
    conn.execute("INSERT OR REPLACE INTO pack (key, value) VALUES ('about', ?1)", params![about.to_string()])?;
    // the books' own descriptions, over what the build wrote: `all` for every book of the pack, then each its own
    let tx = conn.unchecked_transaction()?;
    let mut each: Vec<(String, Value)> = vec![];
    if let Some(all) = own["all"].as_object().filter(|a| !a.is_empty()) {
        // a book of our own says of itself what it is (`ownbooks.rs`)
        let mut st = tx.prepare("SELECT b.work, x.data FROM book b LEFT JOIN book_extra x ON x.book = b.id AND x.key = 'about' ORDER BY b.id")?;
        let rows: Vec<(String, Option<Vec<u8>>)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        let own_book = |d: &Option<Vec<u8>>| d.as_ref().is_some_and(|d| unzip_json(d).is_ok_and(|v| v[OWN] == true));
        let works = rows.into_iter().filter(|r| !own_book(&r.1)).map(|r| r.0);
        each.extend(works.map(|w| (w, Value::Object(all.clone()))));
    }
    for (work, v) in own["books"].as_object().into_iter().flatten() {
        each.push((work.clone(), v.clone()));
    }
    for (work, v) in &each {
        let bid: Option<i64> = tx.query_row("SELECT id FROM book WHERE work = ?1", params![work], |r| r.get(0)).optional()?;
        let Some(bid) = bid else {
            rep.missing.push(work.clone());
            continue;
        };
        let old: Option<Vec<u8>> = tx.query_row("SELECT data FROM book_extra WHERE book = ?1 AND key = 'about'", params![bid], |r| r.get(0)).optional()?;
        let mut cur = old.map(|d| unzip_json(&d)).transpose()?.unwrap_or_else(|| json!({}));
        for (k, x) in v.as_object().into_iter().flatten() {
            cur[k] = x.clone();
        }
        crate::okpack::put_extra(&tx, bid, "about", &cur)?;
        rep.books += 1;
    }
    tx.commit()?;
    drop(conn);
    crate::okpack::refresh_books_hash(pack)?;
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::okpack::{BookIn, PackMeta, Writer};

    #[test]
    fn about_comes_from_the_pack_and_the_library_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.okpack");
        let mut w = Writer::create(&path, PackMeta { id: "p".into(), name: "חבילה".into(), version: "1".into(), kind: "open".into(), ..Default::default() }).unwrap();
        let bk = |work: &str, title: &str, authors: &[&str], meta: Value| BookIn {
            work: work.into(),
            title: title.into(),
            authors: authors.iter().map(|s| s.to_string()).collect(),
            category: vec!["תנ״ך".into(), "ראשונים".into()],
            ord: 0,
            source: "Sefaria".into(),
            license: String::new(),
            lines: vec!["<h1>רש\"י</h1>".into(), "<b>בראשית.</b> אין המקרא הזה אומר".into()],
            meta,
        };
        w.add(bk(
            "p/a",
            "רש\"י על בראשית",
            &["רש״י"],
            json!({"about": "פירושו של רש\"י", "description": "פירושו של רש\"י", "generations": ["ראשונים"], "printDates": ["1476"], "banners": ["© כל הזכויות שמורות\nלתיקון [כאן](https://x.org/{title})"], "ref": "רש\"י על בראשית"}),
        ))
        .unwrap();
        w.add(bk("p/b", "רש\"י על שמות", &["רש״י"], json!({}))).unwrap();
        w.add(bk("p/c", "ספר בלי מחבר", &[], json!({}))).unwrap();
        w.flush().unwrap();
        let a_id = w.book_id("p/a").unwrap();
        w.add_extra(a_id, "about", &json!({"text_from": [{"title": "מקראות גדולות", "source": "https://x", "license": "unknown"}]})).unwrap();
        w.finish().unwrap();
        let ab = dir.path().join("about");
        std::fs::create_dir_all(ab.join("packs")).unwrap();
        std::fs::write(ab.join("sources.json"), r#"{"Sefaria": {"name": "ספריא", "url": "https://www.sefaria.org", "book_url": "https://www.sefaria.org/{ref}"}, "Other": {"name": "x"}}"#).unwrap();
        std::fs::write(ab.join("authors.json"), r#"{"רבי שלמה יצחקי": {"about": "גדול המפרשים", "years": "1040–1105", "aliases": ["רש״י"], "from": {"name": "ספריא"}}}"#).unwrap();
        std::fs::write(ab.join("packs/p.json"), r#"{"pack": {"about": "ספרייה לבדיקה", "fixes": "תיקנו"}, "books": {"p/b": {"edition": "דפוס ונציה", "license": "CC BY 4.0"}, "p/c": {"authors": ["רש״י"]}, "p/none": {}}}"#).unwrap();
        let rep = apply(&path, &ab).unwrap();
        assert_eq!((rep.books, rep.authors, rep.named, rep.sources), (2, 1, 1, 1));
        assert_eq!(rep.missing, vec!["p/none".to_string()]);
        let p = path.to_string_lossy().to_string();
        let a = book_about(&p, a_id, &[]).unwrap();
        assert_eq!(a.short.as_deref(), Some("פירושו של רש\"י"));
        assert!(a.long.is_none(), "the long description equal to the short one is not repeated");
        assert_eq!(a.source.as_ref().unwrap().url.as_deref(), Some("https://www.sefaria.org/רש\"י_על_בראשית"));
        assert_eq!(a.license, None, "no license is invented");
        assert_eq!(a.rights, vec!["© כל הזכויות שמורות\nלתיקון [כאן](https://x.org/רש%22י_על_בראשית)"], "the notice at the head of the book, in its own words");
        assert_eq!(a.text_from[0].license, None, "an unknown license says nothing");
        assert_eq!(a.authors[0].name, "רש״י");
        assert_eq!(a.authors[0].years.as_deref(), Some("1040–1105"));
        assert_eq!(a.authors[0].books.iter().map(|b| b.title.as_str()).collect::<Vec<_>>(), vec!["רש\"י על שמות", "ספר בלי מחבר"]);
        assert_eq!(book_about(&p, w_id(&p, "p/c"), &[]).unwrap().authors[0].years.as_deref(), Some("1040–1105"), "an author the list names is an author like any other");
        assert_eq!(a.category, vec!["תנ״ך", "ראשונים"]);
        assert_eq!(a.words, 6);
        assert_eq!(a.fixes, vec!["תיקנו"]);
        assert_eq!(a.pack.about.as_deref(), Some("ספרייה לבדיקה"));
        let b = book_about(&p, w_id(&p, "p/b"), &[]).unwrap();
        assert_eq!(b.edition.as_deref(), Some("דפוס ונציה"));
        assert_eq!(b.license.as_deref(), Some("CC BY 4.0"));
        assert!(crate::okpack::verify(&p).unwrap().1.is_empty());
        // a more exact text of another library's book says in whose place it is shown, only where that library is installed
        let q = dir.path().join("q.okpack");
        let mut w = Writer::create(&q, PackMeta { id: "q".into(), name: "השלמה".into(), version: "1".into(), kind: "open".into(), ..Default::default() }).unwrap();
        w.add(bk("q/a", "רש\"י על בראשית", &[], json!({}))).unwrap();
        w.flush().unwrap();
        let q_id = w.book_id("q/a").unwrap();
        w.add_extra(q_id, "replaces", &json!("p/a")).unwrap();
        w.finish().unwrap();
        let q = q.to_string_lossy().to_string();
        assert_eq!(book_about(&q, q_id, &[p.clone(), q.clone()]).unwrap().instead_of.as_deref(), Some("חבילה"));
        assert_eq!(book_about(&q, q_id, std::slice::from_ref(&q)).unwrap().instead_of, None);
        assert_eq!(book_about(&p, a_id, &[p.clone(), q]).unwrap().instead_of, None);
    }

    fn w_id(p: &str, work: &str) -> i64 {
        Connection::open(p).unwrap().query_row("SELECT id FROM book WHERE work = ?1", params![work], |r| r.get(0)).unwrap()
    }
}
