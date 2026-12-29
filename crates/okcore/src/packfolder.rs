//! A book pack built from a folder of the user's own files (a private library that never leaves his
//! computer): every book is converted to the reader's text exactly as the program converts a file it opens
//! (`booktext`), and a PDF is also kept as it is inside the pack (`okpack::Writer::add_file`), so the reader
//! shows its pages while the search, the commentaries and the copy work on its text. The pictures of a Word or
//! ODT file, which its text names (`bookrich`), are kept inside the pack too (`okpack::Writer::add_pic`).
//!
//! Which files, their titles and places come from a list (`map.tsv`), one book a line, tab separated:
//!
//! ```text
//! # path in the folder   title           category (from the top, / between levels)   order   [work id]   [authors, comma separated]
//! קבצים/רמבם.pdf          רמב"ם מוגה       הלכה/רמב"ם                                   3
//! ```
//!
//! An empty title is the file's name; an empty work id is `<pack id>:<path>`, so the same file keeps its
//! notes and its place in an update as long as its path stays. Without a list (`-`) every file of the folder
//! that the program can read becomes a book, in the folder's own tree.

use crate::booktext::{self, Src};
use crate::extract;
use crate::okpack::{BookIn, PackMeta, Writer};
use anyhow::{anyhow, bail, Context, Result};
use std::path::{Path, PathBuf};

/// One line of the list.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FolderBook {
    /// the file, relative to the folder (with `/`)
    pub rel: String,
    pub title: String,
    pub category: Vec<String>,
    pub ord: i64,
    pub work: String,
    pub authors: Vec<String>,
}

/// The whole list: the books, and the order of categories among their siblings (`@cat` lines).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FolderMap {
    pub books: Vec<FolderBook>,
    pub cats: Vec<(Vec<String>, i64)>,
}

/// The kinds of files the program can read as books.
pub const KINDS: [&str; 8] = ["txt", "md", "docx", "doc", "odt", "rtf", "pdf", "json"];

fn norm_rel(s: &str) -> String {
    s.trim().replace('\\', "/").trim_matches('/').to_string()
}

fn split_cat(s: &str) -> Vec<String> {
    s.split(['/', '\\']).map(str::trim).filter(|x| !x.is_empty()).map(str::to_string).collect()
}

/// The list (`map.tsv`): blank lines and lines beginning with `#` are skipped.
/// A book: `file<TAB>title<TAB>category a/b<TAB>order<TAB>work id<TAB>authors` (all but the file may be empty).
/// A category's place among its siblings (books and folders of a category share one order):
/// `@cat<TAB>category a/b<TAB>order`. A category without one comes after those with one, by name.
pub fn read_map(text: &str) -> Result<FolderMap> {
    let mut out = vec![];
    let mut cats = vec![];
    for (i, line) in text.trim_start_matches('\u{FEFF}').lines().enumerate() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let c: Vec<&str> = line.split('\t').collect();
        if c[0].trim() == "@cat" {
            let path = c.get(1).map(|s| split_cat(s)).unwrap_or_default();
            if path.is_empty() {
                bail!("line {}: @cat without a category", i + 1);
            }
            let o = c.get(2).map(|s| s.trim()).unwrap_or_default();
            let ord: i64 = o.parse().map_err(|_| anyhow!("line {}: the order is not a number: {o}", i + 1))?;
            cats.push((path, ord));
            continue;
        }
        let rel = norm_rel(c[0]);
        if rel.is_empty() {
            bail!("line {}: no file", i + 1);
        }
        let ord = match c.get(3).map(|s| s.trim()).filter(|s| !s.is_empty()) {
            Some(s) => s.parse().map_err(|_| anyhow!("line {}: the order is not a number: {s}", i + 1))?,
            None => out.len() as i64,
        };
        out.push(FolderBook {
            rel,
            title: c.get(1).map(|s| s.trim().to_string()).unwrap_or_default(),
            category: c.get(2).map(|s| split_cat(s)).unwrap_or_default(),
            ord,
            work: c.get(4).map(|s| s.trim().to_string()).unwrap_or_default(),
            authors: c.get(5).map(|s| s.split(',').map(str::trim).filter(|a| !a.is_empty()).map(str::to_string).collect()).unwrap_or_default(),
        });
    }
    Ok(FolderMap { books: out, cats })
}

/// Every readable file of the folder, in its own tree (by name), for building without a list.
pub fn walk(dir: &Path) -> Result<FolderMap> {
    fn go(dir: &Path, rel: &[String], out: &mut Vec<FolderBook>) -> Result<()> {
        let mut ents: Vec<_> = std::fs::read_dir(dir).with_context(|| format!("cannot read {}", dir.display()))?.filter_map(|e| e.ok()).collect();
        ents.sort_by_key(|e| e.file_name());
        for e in ents {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name.starts_with("~$") {
                continue;
            }
            let p = e.path();
            if p.is_dir() {
                let mut r = rel.to_vec();
                r.push(name);
                go(&p, &r, out)?;
            } else if KINDS.contains(&extract::ext_of(&p).as_str()) {
                let mut parts = rel.to_vec();
                parts.push(name);
                out.push(FolderBook { rel: parts.join("/"), category: rel.to_vec(), ord: out.len() as i64, ..Default::default() });
            }
        }
        Ok(())
    }
    let mut out = vec![];
    go(dir, &[], &mut out)?;
    Ok(FolderMap { books: out, cats: vec![] })
}

/// What a build did: the books written, and those left out with the reason.
#[derive(Debug, Default)]
pub struct Report {
    pub books: usize,
    pub files: usize,
    /// pictures of the books (Word, ODT) kept in the pack
    pub pics: usize,
    /// pictures that are not in the pack: a drawing the window cannot show (EMF, WMF), or one that is not in the file
    pub pics_out: Vec<(String, String)>,
    pub left_out: Vec<(String, String)>,
    /// books whose text could not be read; a PDF among them is still shown as it is
    pub no_text: Vec<(String, String)>,
    /// books whose file is no longer in the folder, taken as they are from the earlier version of the pack
    pub from_base: usize,
}

/// Builds `out` from the files of `dir` listed in `books`. `cache` keeps the converted texts between builds
/// (a long PDF is read once, not at every build).
///
/// `base`: an earlier version of this pack. A book of the list whose file is no longer in the folder is taken
/// from it, by its work id — its text as it is and its PDF —, so the user may delete his files once they are in
/// the pack and keep only the list: a new version is then built from the old pack and the files added since.
pub fn build(dir: &Path, map: &FolderMap, out: &Path, meta: PackMeta, cache: &Path, source: &str, license: &str) -> Result<Report> {
    build_with_base(dir, map, out, meta, cache, source, license, None)
}

#[allow(clippy::too_many_arguments)]
pub fn build_with_base(dir: &Path, map: &FolderMap, out: &Path, meta: PackMeta, cache: &Path, source: &str, license: &str, base: Option<&Path>) -> Result<Report> {
    build_from(dir, map, out, meta, cache, source, license, base, &crate::bookrich::file_pic)
}

/// `pic` gives a picture that the text of a file of the folder names: from the file itself, or, for the texts of a
/// document written in the program (`mine::publish`), from the document.
#[allow(clippy::too_many_arguments)]
pub(crate) fn build_from(dir: &Path, map: &FolderMap, out: &Path, meta: PackMeta, cache: &Path, source: &str, license: &str, base: Option<&Path>, pic: &dyn Fn(&Path, &str) -> Result<Option<Vec<u8>>>) -> Result<Report> {
    let mut rep = Report::default();
    let prefix = meta.id.clone();
    let mut w = Writer::create(out, meta)?;
    w.no_vacuum();
    for (path, ord) in &map.cats {
        w.category_order(path, *ord);
    }
    let mut files: Vec<(String, PathBuf)> = vec![];
    let mut old_files: Vec<(String, String, i64)> = vec![];
    // the pictures' names of each book: (work, the file as the list names it, the file, names)
    let mut pics: Vec<(String, String, PathBuf, Vec<String>)> = vec![];
    let mut old_pics: Vec<(String, String, i64)> = vec![];
    let mut seen = std::collections::HashSet::new();
    for b in &map.books {
        let path = b.rel.split('/').fold(dir.to_path_buf(), |p, s| p.join(s));
        let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let title = if b.title.is_empty() { stem } else { b.title.clone() };
        let work = if b.work.is_empty() { format!("{prefix}:{}", b.rel) } else { b.work.clone() };
        if !seen.insert(work.clone()) {
            rep.left_out.push((b.rel.clone(), format!("the work id {work} is used twice")));
            continue;
        }
        if !path.is_file() {
            let bp = base.map(|p| p.to_string_lossy().to_string());
            let old = match &bp {
                Some(bp) => crate::okpack::book_by_work(bp, &work)?.map(|(id, _)| (bp.clone(), id)),
                None => None,
            };
            let Some((bp, id)) = old else {
                rep.left_out.push((b.rel.clone(), if base.is_some() { "the file is not there, nor in the earlier pack".into() } else { "the file is not there".into() }));
                continue;
            };
            let lines = crate::okpack::book_lines(&bp, id)?;
            w.add(BookIn { work: work.clone(), title, authors: b.authors.clone(), category: b.category.clone(), ord: b.ord, source: source.into(), license: license.into(), lines, meta: serde_json::json!({}) })?;
            if crate::okpack::virtual_size(&format!("{}{id}:{bp}", crate::okpack::FILE_PREFIX)).is_some() {
                old_files.push((work.clone(), bp.clone(), id));
            }
            old_pics.push((work, bp, id));
            rep.books += 1;
            rep.from_base += 1;
            continue;
        }
        let pdf = extract::ext_of(&path) == "pdf";
        let text = match booktext::get(cache, &Src::File { path: path.to_string_lossy().to_string(), name: title.clone() }) {
            Ok(t) => t.text,
            Err(e) if pdf => {
                // the pages are still shown; only the text (search, copy) is missing
                rep.no_text.push((b.rel.clone(), format!("{e:#}")));
                format!("<h1>{}</h1>\n<h2>עמוד א</h2>\nלא ניתן היה לקרוא את הטקסט של הקובץ הזה, ולכן אי אפשר לחפש בו.", title.replace('<', "&lt;"))
            }
            Err(e) => {
                rep.left_out.push((b.rel.clone(), format!("{e:#}")));
                continue;
            }
        };
        if pdf && text.contains("אין שכבת טקסט (כנראה סריקה") {
            rep.no_text.push((b.rel.clone(), "a scan without a text layer".into()));
        }
        let lines: Vec<String> = text.split('\n').map(|l| l.trim_end_matches('\r').to_string()).collect();
        let names = crate::bookrich::named(&lines);
        w.add(BookIn { work: work.clone(), title, authors: b.authors.clone(), category: b.category.clone(), ord: b.ord, source: source.into(), license: license.into(), lines, meta: serde_json::json!({}) })?;
        if pdf {
            files.push((work, path));
        } else if !names.is_empty() {
            pics.push((work, b.rel.clone(), path, names));
        }
        rep.books += 1;
    }
    w.flush()?;
    for (work, path) in files {
        let id = w.book_id(&work).ok_or_else(|| anyhow!("no book for {work}"))?;
        w.add_file(id, "application/pdf", &path)?;
        rep.files += 1;
    }
    // a PDF of the earlier pack: copied out for a moment (next to the new pack), put in, and deleted
    for (work, bp, old_id) in old_files {
        let id = w.book_id(&work).ok_or_else(|| anyhow!("no book for {work}"))?;
        let mut tmp = out.as_os_str().to_owned();
        tmp.push(".base-file.pdf");
        let tmp = PathBuf::from(tmp);
        let _ = std::fs::remove_file(&tmp);
        crate::okpack::file_copy_out(&bp, old_id, &tmp)?;
        let r = w.add_file(id, "application/pdf", &tmp);
        let _ = std::fs::remove_file(&tmp);
        r?;
        rep.files += 1;
    }
    for (work, rel, path, names) in pics {
        let id = w.book_id(&work).ok_or_else(|| anyhow!("no book for {work}"))?;
        for name in names {
            // a picture that cannot be had leaves its words in the text, never the book out
            match pic(&path, &name) {
                Ok(Some(b)) if crate::bookrich::drawable(&b) => {
                    w.add_pic(id, &name, &b)?;
                    rep.pics += 1;
                }
                Ok(Some(_)) => rep.pics_out.push((rel.clone(), format!("{name}: not a form the program shows"))),
                Ok(None) => rep.pics_out.push((rel.clone(), format!("{name}: not in the file"))),
                Err(e) => rep.pics_out.push((rel.clone(), format!("{name}: {e:#}"))),
            }
        }
    }
    for (work, bp, old_id) in old_pics {
        let id = w.book_id(&work).ok_or_else(|| anyhow!("no book for {work}"))?;
        for name in crate::okpack::pic_names(&bp, old_id)? {
            if let Some(b) = crate::okpack::book_pic(&bp, old_id, &name)? {
                w.add_pic(id, &name, &b)?;
                rep.pics += 1;
            }
        }
    }
    w.finish()?;
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_read_with_defaults() {
        let m = read_map("# comment\n\nספרים\\א.pdf\tספר א\tהלכה / רמבם\t3\n@cat\tהלכה / רמבם\t7\n ב.txt \t\t\t\twork-b\tר' א, ר' ב\n").unwrap();
        assert_eq!(m.cats, vec![(vec!["הלכה".to_string(), "רמבם".to_string()], 7)]);
        let m = m.books;
        assert_eq!(m[0], FolderBook { rel: "ספרים/א.pdf".into(), title: "ספר א".into(), category: vec!["הלכה".into(), "רמבם".into()], ord: 3, ..Default::default() });
        assert_eq!(m[1].rel, "ב.txt");
        assert_eq!(m[1].ord, 1);
        assert_eq!(m[1].work, "work-b");
        assert_eq!(m[1].authors, vec!["ר' א", "ר' ב"]);
        assert!(read_map("a.txt\tx\ty\tשלוש").is_err());
        assert!(read_map("@cat\tא\t").is_err());
        assert!(read_map("@cat\t\t3").is_err());
    }

    #[test]
    fn categories_take_the_order_the_list_gives() {
        let dir = std::env::temp_dir().join(format!("okfolder-cats-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["a.txt", "b.txt", "c.txt"] {
            std::fs::write(dir.join(f), format!("<h1>{f}</h1>\nשורה")).unwrap();
        }
        // by name the tractates would be בבא קמא, ברכות, שבת; the list puts them in the order of the Shas
        let map = read_map("a.txt\tא\tמתיבתא/שבת\n b.txt\tב\tמתיבתא/ברכות\n c.txt\tג\tמתיבתא/בבא קמא\n@cat\tמתיבתא/ברכות\t1\n@cat\tמתיבתא/שבת\t2\n@cat\tמתיבתא/בבא קמא\t20\n").unwrap();
        let out = dir.join("p.okpack");
        let meta = PackMeta { id: "t".into(), name: "t".into(), version: "1".into(), ..Default::default() };
        let rep = build(&dir, &map, &out, meta, &dir.join("cache"), "", "").unwrap();
        assert_eq!(rep.books, 3);
        let info = crate::okpack::open(out.to_str().unwrap()).unwrap();
        let mut kids: Vec<(i64, String)> = info["cats"].as_array().unwrap().iter().filter(|c| c["parent"].is_i64()).map(|c| (c["ord"].as_i64().unwrap(), c["title"].as_str().unwrap().to_string())).collect();
        kids.sort();
        assert_eq!(kids.iter().map(|k| k.1.as_str()).collect::<Vec<_>>(), ["ברכות", "שבת", "בבא קמא"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_version_takes_the_deleted_files_from_the_earlier_pack() {
        let dir = std::env::temp_dir().join(format!("okfolder-base-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "<h1>א</h1>\nשורה ראשונה של א").unwrap();
        // not a real PDF: its text cannot be read, but the file itself is kept whole in the pack
        let pdf = b"%PDF-1.4 not really a pdf, kept as it is".to_vec();
        std::fs::write(dir.join("b.pdf"), &pdf).unwrap();
        let meta = |v: &str| PackMeta { id: "t".into(), name: "t".into(), version: v.into(), ..Default::default() };
        let v1 = dir.join("v1.okpack");
        let rep = build(&dir, &read_map("a.txt\tא\tקטגוריה\nb.pdf\tב\tקטגוריה\n").unwrap(), &v1, meta("1"), &dir.join("cache"), "", "").unwrap();
        assert_eq!((rep.books, rep.files), (2, 1));
        // the files are deleted, a new one comes, and the list grows by one line
        std::fs::remove_file(dir.join("a.txt")).unwrap();
        std::fs::remove_file(dir.join("b.pdf")).unwrap();
        std::fs::write(dir.join("c.txt"), "<h1>ג</h1>\nשורה של ג").unwrap();
        let map = read_map("a.txt\tא\tקטגוריה\nb.pdf\tב\tקטגוריה\nc.txt\tג\tקטגוריה\n").unwrap();
        let without = build(&dir, &map, &dir.join("x.okpack"), meta("2"), &dir.join("cache"), "", "").unwrap();
        assert_eq!((without.books, without.left_out.len()), (1, 2));
        let v2 = dir.join("v2.okpack");
        let rep = build_with_base(&dir, &map, &v2, meta("2"), &dir.join("cache"), "", "", Some(&v1)).unwrap();
        assert_eq!((rep.books, rep.from_base, rep.files, rep.left_out.len()), (3, 2, 1, 0));
        let (p1, p2) = (v1.to_str().unwrap(), v2.to_str().unwrap());
        for work in ["t:a.txt", "t:b.pdf"] {
            let (i1, h1) = crate::okpack::book_by_work(p1, work).unwrap().unwrap();
            let (i2, h2) = crate::okpack::book_by_work(p2, work).unwrap().unwrap();
            assert_eq!(h1, h2, "{work}");
            assert_eq!(crate::okpack::book_lines(p1, i1).unwrap(), crate::okpack::book_lines(p2, i2).unwrap());
        }
        let (ib, _) = crate::okpack::book_by_work(p2, "t:b.pdf").unwrap().unwrap();
        assert_eq!(crate::okpack::file_range(p2, ib, 0, None).unwrap(), pdf);
        assert!(crate::okpack::book_by_work(p2, "t:c.txt").unwrap().is_some());
        assert_eq!(crate::okpack::verify(p2).unwrap().1.len(), 0);
        // the update from the first version carries only the new book
        let d = dir.join("u.okdelta");
        crate::okpack::diff(&v1, &v2, &d).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_pictures_of_word_files_are_kept_in_the_pack_and_in_its_updates() {
        use crate::bookrich::tests::{docx_with, PNG};
        use crate::okpack;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut other = PNG.to_vec();
        other.extend(b"another");
        std::fs::write(dir.join("a.docx"), docx_with("שורה", PNG)).unwrap();
        std::fs::write(dir.join("b.docx"), docx_with("שורה אחרת", PNG)).unwrap();
        let meta = |v: &str| PackMeta { id: "t".into(), name: "t".into(), version: v.into(), ..Default::default() };
        let v1 = dir.join("v1.okpack");
        let rep = build(dir, &read_map("a.docx\tא\nb.docx\tב\n").unwrap(), &v1, meta("1"), &dir.join("cache"), "", "").unwrap();
        // a drawing the window cannot show is told, and only its words stay in the text
        assert_eq!((rep.books, rep.pics, rep.pics_out.len()), (2, 2, 2), "{:?}", rep.pics_out);
        let pic = |pack: &Path, work: &str| {
            let p = pack.to_str().unwrap();
            let (id, _) = okpack::book_by_work(p, work).unwrap().unwrap();
            // as the window asks for it
            crate::bookrich::book_pic(dir, crate::contract::args(serde_json::json!({"pack": p, "id": id, "pic": "word/media/image1.png"}))).unwrap()
        };
        let shown = |b: &[u8]| Some(format!("data:image/png;base64,{}", crate::feedback::b64(b)));
        assert_eq!((pic(&v1, "t:a.docx"), pic(&v1, "t:b.docx")), (shown(PNG), shown(PNG)));
        assert_eq!(okpack::verify(v1.to_str().unwrap()).unwrap(), (2, vec![]));
        // the same picture in two books is kept once
        let kept = |p: &Path| rusqlite::Connection::open(p).unwrap().query_row("SELECT count(*) FROM pic", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(kept(&v1), 1);

        // the next version: one file deleted (taken from the earlier pack), another picture in a book whose words are the same
        std::fs::remove_file(dir.join("a.docx")).unwrap();
        std::fs::write(dir.join("b.docx"), docx_with("שורה אחרת", &other)).unwrap();
        let v2 = dir.join("v2.okpack");
        let rep = build_with_base(dir, &read_map("a.docx\tא\nb.docx\tב\n").unwrap(), &v2, meta("2"), &dir.join("cache"), "", "", Some(&v1)).unwrap();
        assert_eq!((rep.books, rep.from_base, rep.pics), (2, 1, 2));
        assert_eq!((pic(&v2, "t:a.docx"), pic(&v2, "t:b.docx")), (shown(PNG), shown(&other)));
        // the update carries only the new picture, and gives the very new version
        let (d, got) = (dir.join("u.okdelta"), dir.join("got.okpack"));
        assert_eq!(okpack::diff(&v1, &v2, &d).unwrap(), (0, 2));
        assert_eq!(kept(&d), 1);
        assert_eq!(okpack::delta_carries(&d).unwrap(), (1, 0, true), "a new picture is an update, though no book's words changed");
        okpack::apply_delta(&v1, &d, &got).unwrap();
        assert_eq!((pic(&got, "t:a.docx"), pic(&got, "t:b.docx")), (shown(PNG), shown(&other)));
        assert_eq!(okpack::version_info(&got).unwrap().books_hash, okpack::version_info(&v2).unwrap().books_hash);
        assert_eq!(okpack::verify(got.to_str().unwrap()).unwrap(), (2, vec![]));
        // an update that asks for what this program does not know says that the program is old
        let newer = dir.join("newer.okdelta");
        std::fs::copy(&d, &newer).unwrap();
        let needs = |p: &Path| rusqlite::Connection::open(p).unwrap().query_row("SELECT count(*) FROM pack WHERE key = 'needs'", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!((needs(&d), needs(&got)), (1, 0), "it is the update's own, never the library's");
        rusqlite::Connection::open(&newer).unwrap().execute("UPDATE pack SET value = 'pictures sounds' WHERE key = 'needs'", []).unwrap();
        let e = okpack::apply_delta(&v1, &newer, &dir.join("no.okpack")).unwrap_err().to_string();
        assert!(e.contains("עדכנו את התוכנה"), "{e}");
        // a book divided into its parts: each part has the pictures its lines name
        let cut = dir.join("cut.okpack");
        std::fs::copy(&got, &cut).unwrap();
        let (id, _) = okpack::book_by_work(cut.to_str().unwrap(), "t:a.docx").unwrap().unwrap();
        let mut lines = vec!["<h1>א</h1>".to_string(), "<h2>ראשון</h2>".into(), "בלי תמונה".into(), "<h2>שני</h2>".into()];
        lines.extend(okpack::book_lines(cut.to_str().unwrap(), id).unwrap().into_iter().filter(|l| l.contains("docpic")));
        okpack::rewrite_book(&cut, "t:a.docx", |old, _| Ok(Some(crate::fixes::Applied { map: vec![None; old.len()], lines, changed: Default::default(), pieces: Default::default() }))).unwrap();
        let parts = okpack::split_book(&cut, "t:a.docx", 2, &Default::default()).unwrap().unwrap();
        assert_eq!((pic(&cut, &parts[0].0), pic(&cut, &parts[1].0)), (None, shown(PNG)));
        assert_eq!(okpack::verify(cut.to_str().unwrap()).unwrap().1.len(), 0);
        // a book taken out takes its pictures with it
        okpack::remove_book(&got, "t:b.docx").unwrap();
        assert_eq!(kept(&got), 1);
        assert_eq!(pic(&got, "t:a.docx"), shown(PNG));
    }
}
