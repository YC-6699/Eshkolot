//! What a book holds besides words: tables and pictures (the owner's request, Dec 28 2026, feedback 20: they were
//! seen only in the books written in the program). A book is lines of text, so both are written in its lines:
//! * a table: each row a line of its own, `<table class="wt" data-cols="20 30 50"><tr><td>…</td></tr></table>`
//!   (the columns' widths in percent, the same in every row, so the rows stand one under the other as one table;
//!   `more` = it goes on with the row before), so a search finds the row itself, and a bookmark or a note stands on
//!   it. Rows tied by a cell merged downwards are one line. The window draws it (`45-book-tables.ts`).
//! * a picture: `<span class="docpic" data-pic="…" data-w data-h>[תמונה]</span>`. Nothing is copied: the window
//!   asks for the picture when it comes near the screen (`book_pic`), and it is read then from the user's own file
//!   (Word, ODT), or from the document written in the program that the book was published from
//!   (`doc:<id>-<the moment it was made>/<name>`). A library file made of the user's own files keeps the pictures
//!   inside it (`packfolder.rs`, `okpack::book_pic`), by the same names. Where it cannot be had, the words "[תמונה]" stay.

use crate::booktext::{zip_entry, Kid, Src, SrcIn, Tree};
use crate::hebnum::esc;
use anyhow::Result;
use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// raise when what is written of tables and pictures changes: only books of these kinds are converted again
const RICH_VER: u32 = 1;
/// The mark the conversions of Word and ODT files carry, in the kept text and in the search index.
pub fn mark(path: &Path) -> String {
    match crate::extract::ext_of(path).as_str() {
        "docx" | "odt" => format!("|rich{RICH_VER}"),
        _ => String::new(),
    }
}

/// the largest picture shown
const PIC_MAX: u64 = 40 * 1024 * 1024;

#[derive(Default, Clone)]
pub struct Cell {
    pub html: String,
    pub span: usize,
    pub rows: usize,
    pub head: bool,
}

/// A table's rows as lines of a book. `cols` = the columns' widths, in any unit (empty = not known).
pub fn table_lines(rows: &[Vec<Cell>], cols: &[f64]) -> Vec<String> {
    let sum: f64 = cols.iter().sum();
    let widths = if sum > 0.0 && cols.iter().all(|c| *c > 0.0) { format!(" data-cols=\"{}\"", cols.iter().map(|c| format!("{:.1}", c * 100.0 / sum)).collect::<Vec<_>>().join(" ")) } else { String::new() };
    let mut out: Vec<String> = Vec::new();
    let mut r = 0;
    while r < rows.len() {
        // the rows a cell merged downwards ties to this one
        let (mut end, mut i) = (r + 1, r);
        while i < end {
            end = end.max(i + rows[i].iter().map(|c| c.rows).max().unwrap_or(1)).min(rows.len());
            i += 1;
        }
        if rows[r..end].iter().flatten().any(|c| !c.html.trim().is_empty()) {
            let mut s = format!("<table class=\"wt{}\"{widths}>", if out.is_empty() { "" } else { " more" });
            for row in &rows[r..end] {
                s.push_str("<tr>");
                for c in row {
                    let tag = if c.head { "th" } else { "td" };
                    s.push_str(&format!("<{tag}"));
                    if c.span > 1 {
                        s.push_str(&format!(" colspan=\"{}\"", c.span));
                    }
                    if c.rows > 1 {
                        s.push_str(&format!(" rowspan=\"{}\"", c.rows.min(end - r)));
                    }
                    // the space parts the cell's last word from the next cell's first: a line's words are read without its tags
                    s.push_str(&format!(">{} </{tag}>", c.html.trim()));
                }
                s.push_str("</tr>");
            }
            s.push_str("</table>");
            out.push(s);
        }
        r = end;
    }
    out
}

/// A picture as it is written in a line; `w`, `h` in pixels of the screen (0 = not known).
pub fn pic(key: &str, w: f64, h: f64) -> String {
    let size = |n: &str, v: f64| if (1.0..20_000.0).contains(&v) { format!(" data-{n}=\"{}\"", v.round()) } else { String::new() };
    format!("<span class=\"docpic\" data-pic=\"{}\"{}{}>[תמונה]</span>", esc(key), size("w", w), size("h", h))
}

/// The pictures of a Word file: the number a drawing names → the picture's place in the file.
pub fn docx_rels(buf: &[u8]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(Some(x)) = zip_entry(buf, "word/_rels/document.xml.rels") else { return out };
    let Ok(t) = Tree::parse(&x) else { return out };
    let mut all = vec![];
    t.desc(0, &|n| n.local == "Relationship", &mut all);
    for r in all {
        // (a picture that is only linked to is not in the file)
        if t.attr(r, "TargetMode") == Some("External") {
            continue;
        }
        if let (Some(id), Some(to)) = (t.attr(r, "Id"), t.attr(r, "Target")) {
            let place = if let Some(p) = to.strip_prefix('/') {
                p.to_string()
            } else if let Some(p) = to.strip_prefix("../") {
                p.to_string()
            } else {
                format!("word/{to}")
            };
            out.insert(id.to_string(), place);
        }
    }
    out
}

/// The first element under `n` that fits, looked for without entering a text box: its paragraphs are read by themselves.
fn first_here(t: &Tree, n: usize, names: &[&str]) -> Option<usize> {
    for k in &t.nodes[n].kids {
        if let Kid::El(c) = k {
            let l = t.nodes[*c].local.as_str();
            if names.contains(&l) {
                return Some(*c);
            }
            if l != "txbxContent" {
                if let Some(x) = first_here(t, *c, names) {
                    return Some(x);
                }
            }
        }
    }
    None
}

/// A drawing of a Word file: the picture's place in the file, its width and its height.
pub(crate) fn docx_pic(t: &Tree, n: usize, rels: &HashMap<String, String>) -> Option<(String, f64, f64)> {
    let blip = first_here(t, n, &["blip", "imagedata"])?;
    let place = rels.get(t.attr(blip, "r:embed").or_else(|| t.attr(blip, "r:id"))?)?.clone();
    // 914400 EMU an inch, 96 pixels an inch
    let px = |k: &str| first_here(t, n, &["extent"]).and_then(|e| t.attr(e, k)).and_then(|c| c.parse::<f64>().ok()).map(|c| c / 9525.0).unwrap_or(0.0);
    Some((place, px("cx"), px("cy")))
}

/// The rows of a table and the cells of a row, whatever stands around them (a content control, a tracked change),
/// and never those of a table inside it.
pub(crate) fn under(t: &Tree, n: usize, name: &str, out: &mut Vec<usize>) {
    for k in &t.nodes[n].kids {
        if let Kid::El(c) = k {
            match t.nodes[*c].local.as_str() {
                l if l == name => out.push(*c),
                "tbl" | "table" => {}
                _ => under(t, *c, name, out),
            }
        }
    }
}

/// A length of an ODT file ("5.2cm") in pixels of the screen.
pub fn odt_px(v: Option<&str>) -> f64 {
    let Some(v) = v else { return 0.0 };
    let cut = v.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(v.len());
    let n: f64 = v[..cut].parse().unwrap_or(0.0);
    n * match &v[cut..] {
        "cm" => 96.0 / 2.54,
        "mm" => 96.0 / 25.4,
        "in" => 96.0,
        "pt" => 96.0 / 72.0,
        "px" => 1.0,
        _ => 0.0,
    }
}

/// what a picture is, by its first bytes; only what the window can draw
fn mime_of(b: &[u8]) -> Option<&'static str> {
    Some(match b {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'B', b'M', ..] => "image/bmp",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => return None,
    })
}

/// Whether the window can draw a picture (Word also keeps drawings in Windows' own forms, EMF and WMF).
pub(crate) fn drawable(b: &[u8]) -> bool {
    mime_of(b).is_some()
}

/// The pictures a book's lines name, each once, in their order.
pub(crate) fn named(lines: &[String]) -> Vec<String> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r#"<span class="docpic" data-pic="([^"]*)""#).expect("a good expression"));
    let mut seen = std::collections::HashSet::new();
    lines.iter().flat_map(|l| re.captures_iter(l)).map(|c| crate::booktext::unescape(&c[1])).filter(|n| seen.insert(n.clone())).collect()
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct BookPic {
    #[serde(flatten)]
    src: SrcIn,
    /// the picture's `data-pic`
    pic: String,
}

/// A picture of a book as an address the window draws (`data:`); null when it cannot be had.
pub(crate) fn book_pic(data: &Path, a: BookPic) -> Result<Option<String>> {
    // (a book of a library file has its own pictures only: a name in it may be another computer's document)
    let bytes = match a.src.src() {
        Ok(Src::Pack { pack, id }) => crate::okpack::book_pic(&pack, id, &a.pic)?,
        src => match a.pic.strip_prefix("doc:") {
            Some(of) => crate::mine::docs::published_pic(data, of)?,
            None => match src? {
                Src::File { path, .. } => file_pic(Path::new(&path), &a.pic)?,
                _ => None,
            },
        },
    };
    Ok(bytes.and_then(|b| mime_of(&b).map(|m| format!("data:{m};base64,{}", crate::feedback::b64(&b)))))
}

/// A picture inside a Word or ODT file of the user's, which is only read.
pub(crate) fn file_pic(path: &Path, name: &str) -> Result<Option<Vec<u8>>> {
    if mark(path).is_empty() {
        return Ok(None);
    }
    let mut z = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(path)?))?;
    let Ok(f) = z.by_name(name) else { return Ok(None) };
    if f.size() > PIC_MAX {
        return Ok(None);
    }
    let mut b = Vec::new();
    f.take(PIC_MAX).read_to_end(&mut b)?;
    Ok(Some(b))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::booktext;
    use std::io::Write;

    const W: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"r\" xmlns:a=\"a\" xmlns:wp=\"wp\"";
    pub(crate) const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn zipped(parts: &[(&str, &[u8])]) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (n, b) in parts {
            z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b).unwrap();
        }
        z.finish().unwrap().into_inner()
    }
    fn p(t: &str) -> String {
        format!("<w:p><w:r><w:t>{t}</w:t></w:r></w:p>")
    }
    fn tc(pr: &str, body: &str) -> String {
        format!("<w:tc><w:tcPr>{pr}</w:tcPr>{body}</w:tc>")
    }
    /// A Word file of one line and a picture, `png`.
    pub(crate) fn docx_with(text: &str, png: &[u8]) -> Vec<u8> {
        let rels = "<Relationships><Relationship Id=\"rId5\" Target=\"media/image1.png\"/><Relationship Id=\"rId6\" Target=\"media/image2.emf\"/></Relationships>";
        let draw = |id: &str| format!("<w:p><w:r><w:drawing><wp:inline><wp:extent cx=\"952500\" cy=\"476250\"/><a:blip r:embed=\"{id}\"/></wp:inline></w:drawing></w:r></w:p>");
        let doc = format!("<w:document {W}><w:body>{}{}{}</w:body></w:document>", p(text), draw("rId5"), draw("rId6"));
        zipped(&[("word/document.xml", doc.as_bytes()), ("word/_rels/document.xml.rels", rels.as_bytes()), ("word/media/image1.png", png), ("word/media/image2.emf", b"EMF drawing")])
    }
    fn docx(body: &str) -> Vec<u8> {
        let rels = "<Relationships><Relationship Id=\"rId5\" Target=\"media/image1.png\"/><Relationship Id=\"rId6\" Target=\"http://x/y.png\" TargetMode=\"External\"/></Relationships>";
        let doc = format!("<w:document {W}><w:body>{body}</w:body></w:document>");
        zipped(&[("word/document.xml", doc.as_bytes()), ("word/_rels/document.xml.rels", rels.as_bytes()), ("word/media/image1.png", PNG)])
    }
    fn lines(body: &str) -> Vec<String> {
        booktext::docx_to_text(&docx(body), "ספר").unwrap().split('\n').skip(1).map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_word_table_is_a_line_a_row() {
        let t = format!(
            "<w:tbl><w:tblGrid><w:gridCol w:w=\"1000\"/><w:gridCol w:w=\"3000\"/></w:tblGrid><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr><w:tr>{}</w:tr></w:tbl>",
            tc("", &p("אלף")),
            tc("", &(p("בית") + &p("גימל"))),
            tc("", &p("דלת")),
            tc("", &p("")),
            tc("<w:gridSpan w:val=\"2\"/>", &p("סוף")),
        );
        let l = lines(&(p("לפני") + &t + &p("אחרי")));
        assert_eq!(
            l,
            [
                "לפני",
                "<table class=\"wt\" data-cols=\"25.0 75.0\"><tr><td>אלף </td><td>בית<br> גימל </td></tr></table>",
                "<table class=\"wt more\" data-cols=\"25.0 75.0\"><tr><td>דלת </td><td> </td></tr></table>",
                "<table class=\"wt more\" data-cols=\"25.0 75.0\"><tr><td colspan=\"2\">סוף </td></tr></table>",
                "אחרי"
            ]
        );
        // the words of two cells are not one word
        assert_eq!(crate::rsearch::words_of(&crate::rsearch::plain_of(&l[1], false)).0.len(), 3);
    }

    #[test]
    fn rows_tied_by_a_merged_cell_are_one_line() {
        let t = format!("<w:tbl><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr></w:tbl>", tc("<w:vMerge w:val=\"restart\"/>", &p("א")), tc("", &p("ב")), tc("<w:vMerge/>", &p("")), tc("", &p("ג")), tc("", &p("ד")), tc("", &p("ה")),);
        assert_eq!(lines(&t), ["<table class=\"wt\"><tr><td rowspan=\"2\">א </td><td>ב </td></tr><tr><td>ג </td></tr></table>", "<table class=\"wt more\"><tr><td>ד </td><td>ה </td></tr></table>"]);
    }

    #[test]
    fn a_table_that_only_lays_the_page_out_stays_text() {
        // one column (a frame around words), or one that holds the book's headings
        assert_eq!(lines(&format!("<w:tbl><w:tr>{}</w:tr></w:tbl>", tc("", &(p("א") + &p("ב"))))), ["א", "ב"]);
        let h = "<w:p><w:pPr><w:outlineLvl w:val=\"0\"/></w:pPr><w:r><w:t>פרק</w:t></w:r></w:p>";
        assert_eq!(lines(&format!("<w:tbl><w:tr>{}{}</w:tr></w:tbl>", tc("", h), tc("", &p("ב")))), ["<h3>פרק</h3>", "ב"]);
    }

    #[test]
    fn a_table_in_a_book_without_headings_is_no_heading() {
        let t = format!("<w:tbl><w:tr>{}{}</w:tr></w:tbl>", tc("", &p("פרק א")), tc("", &p("ענין")));
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("ספר.docx");
        std::fs::write(&f, docx(&(p("פתיחה") + &t))).unwrap();
        let got = booktext::get(dir.path(), &Src::File { path: f.to_string_lossy().into(), name: "ספר".into() }).unwrap().text;
        assert_eq!(got.split('\n').collect::<Vec<_>>(), ["<h1>ספר</h1>", "פתיחה", "<table class=\"wt\"><tr><td>פרק א </td><td>ענין </td></tr></table>"]);
    }

    #[test]
    fn a_picture_of_a_word_file_is_read_from_the_file() {
        let draw = |id: &str| format!("<w:drawing><wp:inline><wp:extent cx=\"952500\" cy=\"476250\"/><a:blip r:embed=\"{id}\"/></wp:inline></w:drawing>");
        let body = format!("<w:p><w:r><w:t>לפני</w:t>{}</w:r></w:p><w:p><w:r>{}</w:r></w:p>", draw("rId5"), draw("rId6"));
        let l = lines(&body);
        assert_eq!(l, ["לפני<span class=\"docpic\" data-pic=\"word/media/image1.png\" data-w=\"100\" data-h=\"50\">[תמונה]</span>"]);
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("ספר.docx");
        std::fs::write(&f, docx(&body)).unwrap();
        let ask = |pic: &str| book_pic(dir.path(), crate::contract::args(serde_json::json!({"path": f.to_string_lossy(), "pic": pic}))).unwrap();
        assert_eq!(ask("word/media/image1.png"), Some(format!("data:image/png;base64,{}", crate::feedback::b64(PNG))));
        // what is not a picture, or is not there, is not given
        assert_eq!(ask("word/document.xml"), None);
        assert_eq!(ask("word/media/none.png"), None);
    }

    #[test]
    fn an_odt_file_gives_its_tables_and_pictures() {
        let x = "<d xmlns:text=\"t\" xmlns:table=\"b\" xmlns:draw=\"w\" xmlns:svg=\"s\" xmlns:xlink=\"l\"><table:table><table:table-row><table:table-cell table:number-columns-spanned=\"2\"><text:p>א</text:p></table:table-cell><table:covered-table-cell/></table:table-row><table:table-row><table:table-cell><text:p>ב</text:p></table:table-cell><table:table-cell><text:p>ג</text:p></table:table-cell></table:table-row></table:table><text:p>ציור<draw:frame svg:width=\"2.54cm\" svg:height=\"1in\"><draw:image xlink:href=\"Pictures/a.png\"/></draw:frame></text:p></d>";
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("ספר.odt");
        std::fs::write(&f, zipped(&[("content.xml", x.as_bytes()), ("Pictures/a.png", PNG)])).unwrap();
        let got = booktext::get(dir.path(), &Src::File { path: f.to_string_lossy().into(), name: "ספר".into() }).unwrap().text;
        assert_eq!(
            got.split('\n').skip(1).collect::<Vec<_>>(),
            [
                "<table class=\"wt\"><tr><td colspan=\"2\">א </td></tr></table>",
                "<table class=\"wt more\"><tr><td>ב </td><td>ג </td></tr></table>",
                "ציור<span class=\"docpic\" data-pic=\"Pictures/a.png\" data-w=\"96\" data-h=\"96\">[תמונה]</span>"
            ]
        );
    }
}
