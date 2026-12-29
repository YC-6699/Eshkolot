//! A book's text in the reader's format (lines; `<h1>`…`<h6>` headings; simple inline tags), from every
//! kind of file the reader shows: text books (as they are, or with their structure found: מסכת / פרק /
//! משנה, page marks, lines broken like a printed page joined into paragraphs), Word (docx and the old
//! doc), ODT, RTF, PDF (page by page), and the JSON of the Friedberg project and of Sefaria.
//! This is the reader's own converters (reader/src/05-word-pdf.js, 06-converters.js), moved here.
//! Converted texts are kept on the disk (`<data>/booktext`), so each file is converted once.

use crate::bookrich;
use crate::contract::lenient;
use crate::extract;
use crate::hebnum::{esc, gem, heb_in_text, js_space, js_trim, parse_heading, strip_tags};
use anyhow::{anyhow, bail, Context, Result};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;

/// raise when a converter changes, so that the texts kept on the disk are made again
pub const VER: u32 = 1;

macro_rules! re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).unwrap())
        }
    };
}

/// Where a book comes from.
#[derive(Debug, Clone)]
pub enum Src {
    /// a file on the disk; `name` is its name without the extension (the title of a converted book)
    File { path: String, name: String },
    /// a book of a book pack
    Pack { pack: String, id: i64 },
    /// a book of an Otzaria database
    Db { db: String, id: i64, lines: Option<i64> },
}

/// A book as the window names it: a file (`path`; `name` when it is not the file's own name), a book of a
/// pack (`pack`, `id`) or of an Otzaria database (`db`, `id`, and `lines`). The window builds it from the
/// library's list and from what tabs and the history kept, so each part is read for what it is and anything
/// else counts as not said.
#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookSrc"))]
pub struct SrcIn {
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    pack: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    db: Option<String>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<i64>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    lines: Option<i64>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    path: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    name: Option<String>,
}

impl SrcIn {
    /// the very book, when it is a pack's (`packlinks`: a link serves the book whose lines it counts)
    pub fn own(&self) -> crate::packlinks::Own<'_> {
        Some((self.pack.as_deref()?, self.id?))
    }
    pub fn src(&self) -> Result<Src> {
        let id = self.id.unwrap_or(0);
        if let Some(pack) = self.pack.clone() {
            return Ok(Src::Pack { pack, id });
        }
        if let Some(db) = self.db.clone() {
            return Ok(Src::Db { db, id, lines: self.lines });
        }
        let path = self.path.clone().ok_or_else(|| anyhow!("חסר הפרמטר path"))?;
        let name = self.name.clone().unwrap_or_else(|| Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
        Ok(Src::File { path, name })
    }
}

/// A book and the title it is shown under (its headings are read by it).
#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookRef"))]
pub struct BookIn {
    #[serde(flatten)]
    pub src: SrcIn,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    pub title: Option<String>,
}

impl BookIn {
    pub fn title(&self) -> &str {
        self.title.as_deref().unwrap_or("")
    }
}

impl Src {
    /// The same from a value not read yet (a book named inside other data).
    pub fn from_args(a: &Value) -> Result<Src> {
        SrcIn::deserialize(a).unwrap_or_default().src()
    }
    /// a short name for notes about what the program was doing
    pub fn key(&self) -> String {
        match self {
            Src::File { path, .. } => path.clone(),
            Src::Pack { pack, id } => format!("pack#{pack}#{id}"),
            Src::Db { db, id, .. } => format!("otzdb#{db}#{id}"),
        }
    }
}

/// The text, and the book's details from the Friedberg project's files (author, edition …), if any.
pub struct BookText {
    pub text: String,
    pub bib: Option<Value>,
}

/// Has the text its own headings near the beginning (shown line by line as it is)?
pub fn is_structured(text: &str) -> bool {
    // the first 20,000 letters
    let cut = text.char_indices().nth(20000).map(|(i, _)| i).unwrap_or(text.len());
    let b = &text.as_bytes()[..cut];
    (0..b.len().saturating_sub(3)).any(|i| b[i] == b'<' && (b[i + 1] == b'h' || b[i + 1] == b'H') && (b'1'..=b'6').contains(&b[i + 2]) && (b[i + 3] == b'>' || b[i + 3].is_ascii_whitespace() || b[i + 3] == 0x0B))
}

pub fn get(data_dir: &Path, src: &Src) -> Result<BookText> {
    match src {
        Src::Pack { pack, id } => Ok(from_txt(crate::okpack::book_text(pack, *id)?, "")),
        Src::Db { db, id, lines } => Ok(from_txt(crate::otzdb::book_text(db, *id, *lines)?, "")),
        Src::File { path, name } => file(data_dir, Path::new(path), name),
    }
}

/// Some lines of a pack's book, exactly as `get`'s text has them (line `i` = its `i`-th line), reading only
/// the parts of the pack that hold them; None when the book is converted on reading (a plain text, whose lines
/// `get` makes anew), and the whole text must then be read.
pub fn pack_lines(pack: &str, id: i64, want: &[usize]) -> Result<Option<std::collections::HashMap<usize, String>>> {
    let some = crate::okpack::book_some_lines(pack, id, want, 20000)?;
    let head = some.head.strip_prefix('\u{FEFF}').unwrap_or(&some.head);
    if !is_structured(head) {
        return Ok(None);
    }
    let mut lines = some.lines;
    if let Some(l) = lines.get_mut(&0) {
        if let Some(r) = l.strip_prefix('\u{FEFF}') {
            *l = r.to_string();
        }
    }
    Ok(Some(lines))
}

/// A pack's book in the reader's format, exactly as `get` gives it (for the packs' ready search index).
pub fn text_of_pack_book(pack: &str, id: i64) -> Result<String> {
    Ok(from_txt(crate::okpack::book_text(pack, id)?, "").text)
}

fn from_txt(t: String, name: &str) -> BookText {
    let t = match t.strip_prefix('\u{FEFF}') {
        Some(r) => r.to_string(),
        None => t,
    };
    if is_structured(&t) {
        BookText { text: t, bib: None }
    } else {
        BookText { text: plain_txt_to_text(&t, name), bib: None }
    }
}

/// The folder of the text the OCR found in scanned PDFs (`<data>/ocr`), set when the engine opens. The files search
/// recognises the text of a scan (`set_text` with status "ocr", `Engine::set_text`) and it is kept there too, so a
/// scanned book of the library is shown and searched by it like a book with a text layer.
pub static OCR_DIR: OnceLock<PathBuf> = OnceLock::new();

fn ocr_path(path: &Path) -> Option<PathBuf> {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(path.to_string_lossy().as_bytes());
    let hex: String = h.iter().take(12).map(|b| format!("{b:02x}")).collect();
    Some(OCR_DIR.get()?.join(format!("{hex}.txt")))
}

/// the file's size and time of change, as its OCR text was made from it
fn ocr_stamp(path: &Path) -> Option<String> {
    let m = std::fs::metadata(path).ok()?;
    let mt = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
    Some(format!("{}|{mt}", m.len()))
}

/// Keeps the text the OCR found in a scanned PDF (pages as `pdf_text_full` gives them: "\f[עמוד N]\n…").
pub fn ocr_put(path: &str, text: &str) -> Result<()> {
    let p = Path::new(path);
    let (Some(op), Some(stamp)) = (ocr_path(p), ocr_stamp(p)) else { return Ok(()) };
    if let Some(d) = op.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = op.with_extension("part");
    std::fs::write(&tmp, format!("{stamp}\n{text}"))?;
    std::fs::rename(&tmp, &op)?;
    Ok(())
}

/// The OCR text of a scanned PDF, while the file is the one it was made from.
fn ocr_text(path: &Path) -> Option<String> {
    let s = std::fs::read_to_string(ocr_path(path)?).ok()?;
    let (stamp, text) = s.split_once('\n')?;
    (Some(stamp.to_string()) == ocr_stamp(path)).then(|| text.to_string())
}

/// A mark that changes when a PDF gets its OCR text: the kept conversion and the search index take it then.
pub fn ocr_mark(path: &Path) -> String {
    match ocr_path(path) {
        Some(op) if extract::ext_of(path) == "pdf" => std::fs::metadata(op).map(|m| format!("|ocr{}", m.len())).unwrap_or_default(),
        _ => String::new(),
    }
}

fn cache_path(data_dir: &Path, path: &Path) -> PathBuf {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(path.to_string_lossy().as_bytes());
    let hex: String = h.iter().take(12).map(|b| format!("{b:02x}")).collect();
    data_dir.join("booktext").join(format!("{hex}.zst"))
}

/// a file's size and time of change: the converted text kept on the disk is used while they stay the same
fn file_sig(path: &Path) -> Result<String> {
    let m = std::fs::metadata(path).with_context(|| format!("הקובץ לא נמצא: {}", path.display()))?;
    let mt = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
    Ok(format!("OKBT{VER}{}{}{}|{}|{mt}|{}", extract::pdf_mark(path), ocr_mark(path), crate::bookrich::mark(path), m.len(), path.display()))
}

fn read_cache(cp: &Path, sig: &str) -> Option<BookText> {
    let raw = std::fs::read(cp).ok()?;
    let s = String::from_utf8(zstd::decode_all(&raw[..]).ok()?).ok()?;
    let (head, rest) = s.split_once('\n')?;
    if head != sig {
        return None;
    }
    let (bib, text) = rest.split_once('\n')?;
    Some(BookText { text: text.to_string(), bib: if bib.is_empty() { None } else { serde_json::from_str(bib).ok() } })
}

fn write_cache(cp: &Path, sig: &str, bt: &BookText) {
    let bib = bt.bib.as_ref().map(|b| b.to_string()).unwrap_or_default();
    let body = format!("{sig}\n{bib}\n{}", bt.text);
    if let Some(d) = cp.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    if let Ok(z) = zstd::encode_all(body.as_bytes(), 3) {
        let tmp = cp.with_extension("tmp");
        if std::fs::write(&tmp, z).is_ok() {
            let _ = std::fs::rename(&tmp, cp);
        }
    }
}

/// A file's converted text only if it was converted already (nothing is converted now).
pub fn cached(data_dir: &Path, path: &str) -> Option<String> {
    let p = Path::new(path);
    read_cache(&cache_path(data_dir, p), &file_sig(p).ok()?).map(|b| b.text)
}

/// The signature under which a file's converted text is kept (for the fast search index).
pub fn sig_of(path: &str) -> Option<String> {
    file_sig(Path::new(path)).ok()
}

/// The largest PDF converted into a book (the files search keeps its own, smaller limit).
pub const MAX_BOOK_PDF_BYTES: u64 = 4 * 1024 * 1024 * 1024;

fn file(data_dir: &Path, path: &Path, name: &str) -> Result<BookText> {
    let ext = extract::ext_of(path);
    if ext == "txt" || ext == "md" {
        let t = extract::decode_text(&std::fs::read(path)?);
        let t = t.strip_prefix('\u{FEFF}').map(|s| s.to_string()).unwrap_or(t);
        if is_structured(&t) {
            return Ok(BookText { text: t, bib: None });
        }
    }
    let sig = file_sig(path)?;
    let cp = cache_path(data_dir, path);
    if let Some(bt) = read_cache(&cp, &sig) {
        return Ok(bt);
    }
    let size = std::fs::metadata(path)?.len();
    // a PDF is read page by page and converted once (then kept), so a big book is read whole too
    let limit = if ext == "pdf" { MAX_BOOK_PDF_BYTES } else { extract::MAX_OTHER_BYTES };
    if size > limit {
        bail!("הקובץ גדול מדי ({} מ\"ב)", size / (1024 * 1024));
    }
    // a panic inside a third-party parser must not bring the program down
    let p = path.to_path_buf();
    let nm = name.to_string();
    let bt = match std::panic::catch_unwind(move || convert(&p, &ext, &nm)) {
        Ok(r) => r?,
        Err(_) => bail!("הקובץ פגום או בפורמט לא צפוי"),
    };
    write_cache(&cp, &sig, &bt);
    Ok(bt)
}

fn convert(path: &Path, ext: &str, name: &str) -> Result<BookText> {
    let text = match ext {
        "txt" | "md" => plain_txt_to_text(&extract::decode_text(&std::fs::read(path)?), name),
        "json" => {
            let o: Value = serde_json::from_str(js_trim(&extract::decode_text(&std::fs::read(path)?))).context("JSON לא תקין")?;
            if o.get("Content").map(|c| c.is_array()).unwrap_or(false) {
                let (t, bib) = friedberg_json_to_text(&o, name);
                return Ok(BookText { text: t, bib });
            }
            if truthy(o.get("text")) || truthy(o.get("chapter")) {
                sefaria_json_to_text(&o, name)
            } else {
                bail!("מבנה JSON לא מוכר")
            }
        }
        "doc" => {
            let lines: Vec<String> = doc_lines(&std::fs::read(path)?)?.iter().map(|l| esc(l)).collect();
            structurize(&lines, name)
        }
        "rtf" => {
            let t = extract::rtf_text(&std::fs::read(path)?);
            let lines: Vec<String> = t.split('\n').map(|s| s.trim_end_matches(js_space)).filter(|s| !js_trim(s).is_empty()).map(esc).collect();
            structurize(&lines, name)
        }
        "odt" => structurize(&odt_lines(&std::fs::read(path)?)?, name),
        "docx" => {
            let t = docx_to_text(&std::fs::read(path)?, name)?;
            if has_h2_6(&t) {
                t
            } else {
                let lines: Vec<String> = t.split('\n').skip(1).map(|s| s.to_string()).collect();
                structurize(&lines, name)
            }
        }
        "pdf" => pdf_to_text(path, name)?,
        _ => bail!("סוג קובץ לא נתמך"),
    };
    Ok(BookText { text, bib: None })
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(true),
        _ => true,
    }
}

fn has_h2_6(t: &str) -> bool {
    let b = t.as_bytes();
    (0..b.len().saturating_sub(3)).any(|i| b[i] == b'<' && b[i + 1] == b'h' && (b'2'..=b'6').contains(&b[i + 2]) && b[i + 3] == b'>')
}

// ---------------------------------------------------------------- plain text

re!(struct_mark, r"^(?:\[?\s*(?:מסכת|מסכתא)\s|\[?\s*פרק\s|משנה\s+\[|\[[א-ת]{1,3}\]\s)");
re!(h_open, r"^<h[0-9]");
re!(h_open_i, r"(?i)^<h[0-9]");
re!(pg_start, r#"^<span class="pg">"#);
re!(ends_sentence, r#"[.:״"!?]$"#);

fn plain(l: &str) -> String {
    js_trim(&strip_tags(l)).to_string()
}
fn jlen(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Lines that were broken like a printed page are joined into paragraphs.
pub fn join_printed(lines: Vec<String>) -> Vec<String> {
    let pl: Vec<String> = lines.iter().map(|l| plain(l)).collect();
    let mut lens: Vec<usize> = pl.iter().filter(|p| !p.is_empty()).map(|p| jlen(p)).collect();
    if lens.len() < 40 {
        return lines;
    }
    lens.sort_unstable();
    let med = lens[lens.len() >> 1];
    if med > 75 {
        return lines;
    }
    let mut out = vec![];
    let mut cur = String::new();
    for (l, p) in lines.iter().zip(pl.iter()) {
        if p.is_empty() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            continue;
        }
        let is_h = h_open().is_match(l);
        if is_h || struct_mark().is_match(p) || (pg_start().is_match(l) && cur.is_empty()) {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            if is_h {
                out.push(l.clone());
                continue;
            }
        }
        if cur.is_empty() {
            cur = l.clone();
        } else {
            cur.push(' ');
            cur.push_str(l);
        }
        if (jlen(p) as f64) < med as f64 * 0.6 && ends_sentence().is_match(p) {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

re!(perek_line, r"^\[?\s*פרק\s+[^\[\]]{1,90}\]?\s*$");
re!(br_line, r"^\[[א-ת]{1,3}\]\s+\S");
re!(perek_start, r"^\[?\s*פרק\s");
re!(br_start, r"^\[([א-ת]{1,3})\]\s");
re!(struct_heading, r"^\[?\s*(פרק|מסכת|מסכתא)\s");
re!(pg_only, r#"^<span class="pg">[^<]*</span>$"#);
re!(mishna_re, r"^(?:מסכת\s+(.+?)\s+)?(?:פרק\s+(.+?)\s+)?משנה\s+\[([א-ת]{1,3})\]\s*");
re!(mishna_cut, r"^(?s:.)*?משנה\s+\[[א-ת]{1,3}\]\s*");
re!(masechet_re, r"^\[?\s*(?:מסכת|מסכתא)\s+([^\[\]]{1,30}?)\s*\]?$");
re!(perek_re, r"^\[?\s*פרק\s+([^\[\]]{1,90}?)\s*\]?$");
re!(dash_split, r"\s*[–—:-]\s*");
re!(br_num, r"^\[([א-ת]{1,3})\]\s+");
re!(br_cut, r"^\s*\[[א-ת]{1,3}\]\s+");

/// מסכת / פרק / משנה in plain lines become headings.
pub fn structurize(lines: &[String], title: &str) -> String {
    let mut out = vec![format!("<h1>{}</h1>", esc(title))];
    // a row of a table (bookrich.rs) is a row whatever is written in it: never a heading, nor a mishna's number
    let row = |l: &str| l.starts_with("<table");
    let perek_lines = lines.iter().filter(|l| !row(l)).filter(|l| perek_line().is_match(&plain(l))).count();
    let br_lines = lines.iter().filter(|l| !row(l)).filter(|l| br_line().is_match(&plain(l))).count();
    // bracketed letters count as mishna numbers only if each chapter starts again from [א]
    let (mut starts, mut starts_a, mut after_perek) = (0usize, 0usize, false);
    for l in lines.iter().filter(|l| !row(l)) {
        let t = plain(l);
        if perek_start().is_match(&t) {
            after_perek = true;
            continue;
        }
        if let Some(bm) = br_start().captures(&t) {
            if after_perek {
                starts += 1;
                if &bm[1] == "א" {
                    starts_a += 1;
                }
                after_perek = false;
            }
        }
    }
    let mishna_br = perek_lines >= 1 && br_lines >= 3 && starts > 0 && starts_a as f64 >= 0.7 * starts as f64;
    let mut pending = String::new();
    let push = |out: &mut Vec<String>, pending: &mut String, h: String| {
        if !pending.is_empty() && !h_open().is_match(&h) {
            let h2 = format!("{} {}", pending, h);
            pending.clear();
            out.push(h2);
        } else {
            out.push(h);
        }
    };
    for l0 in lines {
        let mut l = l0.clone();
        if row(&l) {
            push(&mut out, &mut pending, l);
            continue;
        }
        if h_open_i().is_match(&l) {
            let ht = plain(&l);
            if !struct_heading().is_match(&ht) {
                out.push(l);
                continue;
            }
            l = esc(&ht);
        }
        let t = plain(&l);
        if t.is_empty() {
            continue;
        }
        let lt = js_trim(&l);
        if pg_only().is_match(lt) {
            pending.push_str(lt);
            continue;
        }
        if let Some(m) = mishna_re().captures(&t) {
            if let Some(x) = m.get(1) {
                out.push(format!("<h2>מסכת {}</h2>", esc(x.as_str())));
            }
            if let Some(x) = m.get(2) {
                out.push(format!("<h3>פרק {}</h3>", esc(x.as_str())));
            }
            out.push(format!("<h4>משנה {}</h4>", &m[3]));
            let rest = mishna_cut().replace(&l, "").into_owned();
            if !js_trim(&strip_tags(&rest)).is_empty() {
                push(&mut out, &mut pending, rest);
            }
            continue;
        }
        if let Some(m) = masechet_re().captures(&t) {
            out.push(format!("<h2>מסכת {}</h2>", esc(&m[1])));
            continue;
        }
        if let Some(m) = perek_re().captures(&t) {
            let parts: Vec<&str> = dash_split().split(&m[1]).collect();
            let num = js_trim(parts[0]);
            if parse_heading(&format!("פרק {num}")).kind == "num" {
                out.push(format!("<h3>פרק {}</h3>", esc(num)));
                if parts.len() > 1 {
                    push(&mut out, &mut pending, format!("<span class=\"mtext\">{}</span>", esc(&parts[1..].join(" – "))));
                }
                continue;
            }
        }
        if mishna_br {
            if let Some(m) = br_num().captures(&t) {
                if gem(&m[1]).is_some() {
                    out.push(format!("<h4>משנה {}</h4>", &m[1]));
                    let rest = br_cut().replace(&l, "").into_owned();
                    push(&mut out, &mut pending, format!("<span class=\"mtext\">{rest}</span>"));
                    continue;
                }
            }
        }
        push(&mut out, &mut pending, l);
    }
    if !pending.is_empty() {
        out.push(pending);
    }
    out.join("\n")
}

fn pg(n: &str) -> String {
    format!("<span class=\"pg\">[עמ׳ {n}]</span>")
}

re!(sep_line, r"^[─━—_=-]{10,}$");
re!(page_mark, r"^\[עמ['׳]?\s*([^\]]{1,8})\]$");
re!(line_split, r"\r?\n");

/// A text file without headings of its own.
pub fn plain_txt_to_text(text: &str, name: &str) -> String {
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let mut lines: Vec<&str> = line_split().split(text).collect();
    let mut title = name.to_string();
    // header of the Friedberg Judeo-Arabic corpus files
    let sep = lines.iter().enumerate().position(|(i, l)| i < 15 && sep_line().is_match(js_trim(l)));
    if let Some(sep) = sep.filter(|&s| s > 0) {
        let t0 = js_trim(lines[0]);
        if !t0.is_empty() {
            title = t0.to_string();
        }
        let by = js_trim(lines.get(1).copied().unwrap_or(""));
        if !by.is_empty() && jlen(by) < 40 {
            title = format!("{title} – {by}");
        }
        lines = lines[sep + 1..].to_vec();
    }
    let lines: Vec<String> = lines
        .iter()
        .map(|l| match page_mark().captures(js_trim(l)) {
            Some(m) => pg(&m[1]),
            None => esc(l),
        })
        .collect();
    structurize(&join_printed(lines), &title)
}

// ---------------------------------------------------------------- JSON

re!(fb_plus, r"\+([^~+]*)~");
re!(fb_brace, r"\{([^{}]*)\}");

fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else {
                n.to_string()
            }
        }
        other => other.to_string(),
    }
}

/// heb(n) of a value that may be a number or a string, as JavaScript does it
fn heb_any(v: &Value) -> String {
    let n = match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => js_trim(s).parse::<f64>().ok(),
        _ => None,
    };
    match n {
        Some(x) if x > 0.0 => heb_in_text(x.floor() as i64),
        _ => js_string(v),
    }
}

/// The JSON of the Friedberg project (Content → pages → rows).
pub fn friedberg_json_to_text(o: &Value, name: &str) -> (String, Option<Value>) {
    let g = |k: &str| -> String {
        match o.get(k) {
            Some(v) if truthy(Some(v)) => js_trim(&js_string(v)).to_string(),
            _ => String::new(),
        }
    };
    let mut bib = serde_json::Map::new();
    let author = if !g("AuthorName").is_empty() { g("AuthorName") } else { g("FullName") };
    let btitle = if !g("TitleName").is_empty() { g("TitleName") } else { g("OriginalName") };
    let edition = if !g("Editor").is_empty() { format!("מהדורת {}", g("Editor")) } else { g("Edition") };
    for (k, v) in [("author", author), ("title", btitle), ("edition", edition), ("place", g("PublisherCity")), ("publisher", g("Publisher")), ("year", g("PublisherYear"))] {
        if !v.is_empty() {
            bib.insert(k.into(), json!(v));
        }
    }
    let tn = o.get("TitleName").filter(|v| truthy(Some(v))).map(js_string).unwrap_or_else(|| name.to_string());
    let title = match o.get("AuthorName").filter(|v| truthy(Some(v))) {
        Some(a) => format!("{tn} – {}", js_string(a)),
        None => tn,
    };
    let mut lines = vec![];
    for p in o.get("Content").and_then(|c| c.as_array()).into_iter().flatten() {
        lines.push(pg(&heb_any(p.get("PageNumber").unwrap_or(&Value::Null))));
        for r in p.get("rows").and_then(|r| r.as_array()).into_iter().flatten() {
            let t = match r.get("Text") {
                Some(v) if truthy(Some(v)) => esc(&js_string(v)),
                _ => String::new(),
            };
            let t = fb_plus().replace_all(&t, "$1");
            let t = fb_brace().replace_all(&t, "<span class=\"hw\">$1</span>");
            lines.push(t.into_owned());
        }
    }
    (structurize(&join_printed(lines), &title), if bib.is_empty() { None } else { Some(Value::Object(bib)) })
}

/// Sefaria's JSON (text / chapter: nested arrays of strings).
pub fn sefaria_json_to_text(o: &Value, name: &str) -> String {
    let title = [o.get("heTitle"), o.get("title")].into_iter().flatten().find(|v| truthy(Some(v))).map(js_string).unwrap_or_else(|| name.to_string());
    let mut out = vec![format!("<h1>{}</h1>", esc(&title))];
    let t = if truthy(o.get("text")) { o.get("text") } else { o.get("chapter") };
    fn walk(x: &Value, depth: usize, out: &mut Vec<String>) {
        match x {
            Value::String(s) => {
                if !js_trim(s).is_empty() {
                    out.push(s.clone());
                }
            }
            Value::Array(a) => {
                for (i, y) in a.iter().enumerate() {
                    if y.is_array() && depth < 4 {
                        let h = (depth + 2).min(6);
                        out.push(format!("<h{h}>{}</h{h}>", heb_in_text(i as i64 + 1)));
                    }
                    walk(y, depth + 1, out);
                }
            }
            Value::Object(m) => {
                for (k, v) in m {
                    out.push(format!("<h2>{}</h2>", esc(k)));
                    walk(v, depth + 1, out);
                }
            }
            _ => {}
        }
    }
    match t {
        Some(Value::Array(a)) if a.first().map(|f| f.is_array()).unwrap_or(false) => {
            for (i, ch) in a.iter().enumerate() {
                out.push(format!("<h2>{}</h2>", heb_in_text(i as i64 + 1)));
                walk(ch, 1, &mut out);
            }
        }
        Some(t) => walk(t, 0, &mut out),
        None => {}
    }
    out.join("\n")
}

// ---------------------------------------------------------------- Word 97-2003

fn doc_lines(buf: &[u8]) -> Result<Vec<String>> {
    let t = extract::doc_text(buf)?;
    Ok(t.replace('\u{00A0}', " ").split('\n').map(|s| s.trim_end_matches(js_space).to_string()).filter(|s| !js_trim(s).is_empty()).collect())
}

// ---------------------------------------------------------------- XML (docx, odt)

/// A small tree of an XML document: enough to read Word and ODT as the reader's DOM did.
pub(crate) struct Node {
    /// the element's name without its prefix
    pub(crate) local: String,
    /// is it in Word's main namespace?
    pub(crate) w: bool,
    pub(crate) attrs: Vec<(String, String)>,
    pub(crate) kids: Vec<Kid>,
}
pub(crate) enum Kid {
    El(usize),
    Text(String),
}
pub(crate) struct Tree {
    pub(crate) nodes: Vec<Node>,
}

const W_NS: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

impl Tree {
    pub(crate) fn parse(xml: &str) -> Result<Tree> {
        use quick_xml::events::Event;
        use quick_xml::name::ResolveResult;
        let mut r = quick_xml::NsReader::from_str(xml);
        let mut nodes = vec![Node { local: String::new(), w: false, attrs: vec![], kids: vec![] }];
        let mut stack = vec![0usize];
        let add = |nodes: &mut Vec<Node>, stack: &Vec<usize>, e: &quick_xml::events::BytesStart, ns: ResolveResult| -> usize {
            let local = e.local_name().as_ref().to_string();
            let w = matches!(ns, ResolveResult::Bound(n) if n.as_ref() == W_NS);
            let attrs = e.attributes().flatten().map(|a| (a.key.as_ref().to_string(), unescape(a.value.as_ref()))).collect();
            nodes.push(Node { local, w, attrs, kids: vec![] });
            let id = nodes.len() - 1;
            let parent = *stack.last().unwrap();
            nodes[parent].kids.push(Kid::El(id));
            id
        };
        let push_text = |nodes: &mut Vec<Node>, stack: &Vec<usize>, s: String| {
            let parent = *stack.last().unwrap();
            if let Some(Kid::Text(t)) = nodes[parent].kids.last_mut() {
                t.push_str(&s);
            } else {
                nodes[parent].kids.push(Kid::Text(s));
            }
        };
        loop {
            match r.read_resolved_event() {
                Ok((ns, Event::Start(e))) => {
                    let id = add(&mut nodes, &stack, &e, ns);
                    stack.push(id);
                }
                Ok((ns, Event::Empty(e))) => {
                    add(&mut nodes, &stack, &e, ns);
                }
                Ok((_, Event::End(_))) => {
                    if stack.len() > 1 {
                        stack.pop();
                    }
                }
                Ok((_, Event::Text(t))) => {
                    let s: String = t.as_ref().to_string();
                    push_text(&mut nodes, &stack, unescape(&s));
                }
                Ok((_, Event::GeneralRef(e))) => {
                    let name: String = e.as_ref().to_string();
                    push_text(&mut nodes, &stack, unescape(&format!("&{name};")));
                }
                Ok((_, Event::CData(t))) => {
                    let s: String = t.as_ref().to_string();
                    push_text(&mut nodes, &stack, s);
                }
                Ok((_, Event::Eof)) => break,
                Err(e) => bail!("XML פגום: {e}"),
                _ => {}
            }
        }
        Ok(Tree { nodes })
    }
    /// every element under `n` (not `n` itself), in document order
    pub(crate) fn desc(&self, n: usize, f: &dyn Fn(&Node) -> bool, out: &mut Vec<usize>) {
        for k in &self.nodes[n].kids {
            if let Kid::El(c) = k {
                if f(&self.nodes[*c]) {
                    out.push(*c);
                }
                self.desc(*c, f, out);
            }
        }
    }
    pub(crate) fn first(&self, n: usize, f: &dyn Fn(&Node) -> bool) -> Option<usize> {
        for k in &self.nodes[n].kids {
            if let Kid::El(c) = k {
                if f(&self.nodes[*c]) {
                    return Some(*c);
                }
                if let Some(x) = self.first(*c, f) {
                    return Some(x);
                }
            }
        }
        None
    }
    pub(crate) fn text_content(&self, n: usize, out: &mut String) {
        for k in &self.nodes[n].kids {
            match k {
                Kid::Text(t) => out.push_str(t),
                Kid::El(c) => self.text_content(*c, out),
            }
        }
    }
    pub(crate) fn attr(&self, n: usize, key: &str) -> Option<&str> {
        self.nodes[n].attrs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
}

pub(crate) fn unescape(s: &str) -> String {
    quick_xml::escape::unescape(s).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string())
}

pub(crate) fn zip_entry(buf: &[u8], name: &str) -> Result<Option<String>> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(buf)).context("קובץ Word פגום")?;
    let r = match z.by_name(name) {
        Ok(mut f) => {
            let mut b = Vec::new();
            f.read_to_end(&mut b)?;
            Some(String::from_utf8_lossy(&b).into_owned())
        }
        Err(_) => None,
    };
    Ok(r)
}

re!(heading_style, r"heading\s*([0-9])|כותרת\s*([0-9])");

/// Word (docx): headings by their style or outline level, bold runs kept.
pub fn docx_to_text(buf: &[u8], name: &str) -> Result<String> {
    let xml = zip_entry(buf, "word/document.xml")?.ok_or_else(|| anyhow!("לא נמצא תוכן במסמך"))?;
    let mut style_name: std::collections::HashMap<String, String> = Default::default();
    if let Ok(Some(sx)) = zip_entry(buf, "word/styles.xml") {
        if let Ok(st) = Tree::parse(&sx) {
            let mut styles = vec![];
            st.desc(0, &wn("style"), &mut styles);
            for s in styles {
                let id = st.attr(s, "w:styleId");
                let nm = st.first(s, &wn("name"));
                if let (Some(id), Some(nm)) = (id, nm) {
                    if !id.is_empty() {
                        style_name.insert(id.to_string(), st.attr(nm, "w:val").unwrap_or("").to_lowercase());
                    }
                }
            }
        }
    }
    let d = Tree::parse(&xml)?;
    let mut w = Docx { d: &d, style_name, rels: bookrich::docx_rels(buf), out: vec![format!("<h1>{}</h1>", esc(name))] };
    w.blocks(0);
    Ok(w.out.join("\n"))
}

/// A Word file being written as a book.
struct Docx<'a> {
    d: &'a Tree,
    style_name: std::collections::HashMap<String, String>,
    /// its pictures, by the numbers the drawings name
    rels: std::collections::HashMap<String, String>,
    out: Vec<String>,
}

/// Is it an element of this name in Word's main namespace?
fn wn(l: &'static str) -> impl Fn(&Node) -> bool {
    move |n: &Node| n.w && n.local == l
}

impl<'a> Docx<'a> {
    /// The paragraphs and tables under an element, in their order.
    fn blocks(&mut self, n: usize) {
        let d: &'a Tree = self.d;
        for k in &d.nodes[n].kids {
            let Kid::El(c) = k else { continue };
            let c = *c;
            if wn("tbl")(&d.nodes[c]) {
                if let Some(rows) = self.table(c) {
                    self.out.extend(rows);
                    continue;
                }
            } else if wn("p")(&d.nodes[c]) {
                let (lvl, html, pics) = self.para(c);
                match lvl {
                    Some(l) if l <= 5.0 => {
                        if !js_trim(&html).is_empty() {
                            let h = ((l + 2.0) as i64).min(6);
                            self.out.push(format!("<h{h}>{}</h{h}>", strip_tags(&html)));
                        }
                        // a picture inside a heading stands under it
                        if !pics.is_empty() {
                            self.out.push(pics);
                        }
                    }
                    _ => {
                        let line = html + &pics;
                        if !js_trim(&line).is_empty() {
                            self.out.push(line);
                        }
                    }
                }
            }
            self.blocks(c);
        }
    }

    /// A paragraph: the level of its heading, its words and its pictures.
    fn para(&self, p: usize) -> (Option<f64>, String, String) {
        let d = self.d;
        let sid = d.first(p, &wn("pStyle")).and_then(|x| d.attr(x, "w:val")).unwrap_or("").to_string();
        let sname = self.style_name.get(&sid).cloned().unwrap_or_else(|| sid.to_lowercase());
        let ol = d.first(p, &wn("outlineLvl"));
        let lvl: Option<f64> = if let Some(hm) = heading_style().captures(&sname) {
            hm.get(1).or(hm.get(2)).and_then(|x| x.as_str().parse::<f64>().ok())
        } else if sname == "title" {
            Some(0.0)
        } else {
            ol.map(|o| match d.attr(o, "w:val") {
                None => 1.0,
                Some(v) => {
                    let t = js_trim(v);
                    (if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }) + 1.0
                }
            })
        };
        let heading = lvl.is_some_and(|l| l <= 5.0);
        let (mut html, mut pics) = (String::new(), String::new());
        // the pictures of this paragraph: a drawing may be written twice, for an older Word too
        let mut seen: Vec<String> = vec![];
        let mut runs = vec![];
        d.desc(p, &wn("r"), &mut runs);
        for r in runs {
            let mut t = String::new();
            for k in &d.nodes[r].kids {
                if let Kid::El(c) = k {
                    match d.nodes[*c].local.as_str() {
                        "t" => {
                            let mut s = String::new();
                            d.text_content(*c, &mut s);
                            t.push_str(&esc(&s));
                        }
                        "tab" => t.push(' '),
                        // (the space parts the words: a line's words are read without its tags)
                        "br" => t.push_str("<br> "),
                        "drawing" | "pict" | "object" | "AlternateContent" => {
                            if let Some((place, w, h)) = bookrich::docx_pic(d, *c, &self.rels).filter(|x| !seen.contains(&x.0)) {
                                (if heading { &mut pics } else { &mut t }).push_str(&bookrich::pic(&place, w, h));
                                seen.push(place);
                            }
                        }
                        _ => {}
                    }
                }
            }
            if t.is_empty() {
                continue;
            }
            let bold = d.first(r, &wn("rPr")).and_then(|rp| d.first(rp, &wn("b"))).map(|b| d.attr(b, "w:val") != Some("0")).unwrap_or(false);
            if bold {
                html.push_str("<b>");
                html.push_str(&t);
                html.push_str("</b>");
            } else {
                html.push_str(&t);
            }
        }
        (lvl, html, pics)
    }

    /// A table as lines, a row a line; None when it only lays the page out (one column, or the book's headings
    /// inside it), and its paragraphs are then read as any others.
    fn table(&self, tbl: usize) -> Option<Vec<String>> {
        let d = self.d;
        let mut trs = vec![];
        bookrich::under(d, tbl, "tr", &mut trs);
        // each cell with the column it begins at, and whether it goes on with the one above it
        let mut rows: Vec<Vec<(usize, Option<bool>, bookrich::Cell)>> = vec![];
        for tr in trs {
            let mut tcs = vec![];
            bookrich::under(d, tr, "tc", &mut tcs);
            let head = d.nodes[tr].kids.iter().any(|k| matches!(k, Kid::El(c) if wn("trPr")(&d.nodes[*c]) && d.first(*c, &wn("tblHeader")).is_some()));
            let (mut col, mut row) = (0, vec![]);
            for tc in tcs {
                let pr = d.nodes[tc].kids.iter().find_map(|k| match k {
                    Kid::El(c) if wn("tcPr")(&d.nodes[*c]) => Some(*c),
                    _ => None,
                });
                let span = pr.and_then(|p| d.first(p, &wn("gridSpan"))).and_then(|g| d.attr(g, "w:val")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).clamp(1, 100);
                let merged = pr.and_then(|p| d.first(p, &wn("vMerge"))).map(|v| d.attr(v, "w:val") == Some("restart"));
                let mut ps = vec![];
                d.desc(tc, &wn("p"), &mut ps);
                let mut parts = vec![];
                for p in ps {
                    let (lvl, html, pics) = self.para(p);
                    if lvl.is_some_and(|l| l <= 5.0) && !js_trim(&html).is_empty() {
                        return None;
                    }
                    let line = html + &pics;
                    if !js_trim(&line).is_empty() {
                        parts.push(line);
                    }
                }
                row.push((col, merged, bookrich::Cell { html: parts.join("<br> "), span, rows: 1, head }));
                col += span;
            }
            rows.push(row);
        }
        if rows.iter().all(|r| r.len() <= 1) {
            return None;
        }
        for r in 0..rows.len() {
            for c in 0..rows[r].len() {
                if rows[r][c].1 == Some(true) {
                    let col = rows[r][c].0;
                    let more = rows[r + 1..].iter().take_while(|next| next.iter().any(|x| x.0 == col && x.1 == Some(false))).count();
                    rows[r][c].2.rows = 1 + more;
                }
            }
        }
        let cells: Vec<Vec<bookrich::Cell>> = rows.into_iter().map(|r| r.into_iter().filter(|c| c.1 != Some(false)).map(|c| c.2).collect()).collect();
        let mut grid = vec![];
        if let Some(g) = d.nodes[tbl].kids.iter().find_map(|k| match k {
            Kid::El(c) if wn("tblGrid")(&d.nodes[*c]) => Some(*c),
            _ => None,
        }) {
            bookrich::under(d, g, "gridCol", &mut grid);
        }
        let cols: Vec<f64> = grid.iter().map(|g| d.attr(*g, "w:w").and_then(|v| v.parse().ok()).unwrap_or(0.0)).collect();
        Some(bookrich::table_lines(&cells, &cols))
    }
}

re!(ws_run, r"\s+");
re!(pic_marks, "\u{4}([^\u{5}]*)\u{5}([^\u{5}]*)\u{5}([^\u{6}]*)\u{6}");
re!(note_marks, "\u{1}([^\u{2}]*)\u{2}([^\u{3}]*)\u{3}");
re!(note_strip, "\u{4}[^\u{6}]*\u{6}|[\u{1}-\u{3}][^\u{3}]*\u{3}?");

/// ODT: headings by their outline level, footnotes kept as the reader shows them.
fn odt_lines(buf: &[u8]) -> Result<Vec<String>> {
    let xml = zip_entry(buf, "content.xml")?.ok_or_else(|| anyhow!("לא נמצא תוכן בקובץ"))?;
    let d = Tree::parse(&xml)?;
    fn txt(d: &Tree, n: usize) -> String {
        let mut s = String::new();
        for k in &d.nodes[n].kids {
            match k {
                Kid::Text(t) => s.push_str(t),
                Kid::El(c) => {
                    let c = *c;
                    match d.nodes[c].local.as_str() {
                        "s" => {
                            let k = d.attr(c, "text:c").and_then(|v| js_trim(v).parse::<usize>().ok()).unwrap_or(1);
                            s.extend(std::iter::repeat_n(' ', k.min(1000)));
                        }
                        "tab" | "line-break" => s.push(' '),
                        // a picture: its place in the file and its size, made a tag once the words are escaped (`fin`)
                        "frame" if d.first(c, &|n: &Node| n.local == "image" && n.attrs.iter().any(|a| a.0 == "xlink:href")).is_some() => {
                            let img = d.first(c, &|n: &Node| n.local == "image" && n.attrs.iter().any(|a| a.0 == "xlink:href"));
                            let href = img.and_then(|i| d.attr(i, "xlink:href")).unwrap_or("").trim_start_matches("./");
                            s.push_str(&format!("\u{4}{href}\u{5}{}\u{5}{}\u{6}", bookrich::odt_px(d.attr(c, "svg:width")), bookrich::odt_px(d.attr(c, "svg:height"))));
                        }
                        "note" => {
                            if let Some(b) = d.first(c, &|n: &Node| n.local == "note-body") {
                                let cit = d.first(c, &|n: &Node| n.local == "note-citation").map(|x| {
                                    let mut t = String::new();
                                    d.text_content(x, &mut t);
                                    t
                                });
                                s.push('\u{1}');
                                s.push_str(&cit.unwrap_or_else(|| "*".into()));
                                s.push('\u{2}');
                                s.push_str(js_trim(&txt(d, b)));
                                s.push('\u{3}');
                            }
                        }
                        _ => s.push_str(&txt(d, c)),
                    }
                }
            }
        }
        s
    }
    let fin = |t: &str| -> String {
        let t = ws_run().replace_all(t, " ");
        let e = esc(js_trim(&t));
        let e = note_marks().replace_all(&e, "<sup class=\"footnote-marker\">$1</sup><i class=\"footnote\">$2</i>");
        let px = |s: &str| s.parse::<f64>().unwrap_or(0.0);
        // (the place was escaped with the words: `pic` escapes it by itself)
        pic_marks().replace_all(&e, |m: &regex::Captures| bookrich::pic(&unescape(&m[1]), px(&m[2]), px(&m[3]))).into_owned()
    };
    let mut out = vec![];
    /// a table, as `Docx::table`
    fn table(d: &Tree, tbl: usize, fin: &dyn Fn(&str) -> String) -> Option<Vec<String>> {
        let mut trs = vec![];
        bookrich::under(d, tbl, "table-row", &mut trs);
        let num = |n: usize, k: &str| d.attr(n, k).and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).clamp(1, 1000);
        let mut rows = vec![];
        for tr in trs {
            let mut tcs = vec![];
            bookrich::under(d, tr, "table-cell", &mut tcs);
            let mut row = vec![];
            for tc in tcs {
                if d.first(tc, &|n: &Node| n.local == "h").is_some() {
                    return None;
                }
                let mut ps = vec![];
                d.desc(tc, &|n: &Node| n.local == "p", &mut ps);
                let html = ps.iter().map(|p| fin(&txt(d, *p))).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("<br> ");
                let cell = bookrich::Cell { html, span: num(tc, "table:number-columns-spanned"), rows: num(tc, "table:number-rows-spanned"), head: false };
                // empty cells side by side are written once, with how many they are
                row.extend(std::iter::repeat_n(cell, num(tc, "table:number-columns-repeated").min(50)));
            }
            rows.push(row);
        }
        if rows.iter().all(|r| r.len() <= 1) {
            return None;
        }
        Some(bookrich::table_lines(&rows, &[]))
    }
    fn walk(d: &Tree, n: usize, out: &mut Vec<String>, fin: &dyn Fn(&str) -> String) {
        for k in &d.nodes[n].kids {
            if let Kid::El(c) = k {
                let c = *c;
                match d.nodes[c].local.as_str() {
                    "h" => {
                        let lvl = match d.attr(c, "text:outline-level") {
                            Some(v) if !v.is_empty() => js_trim(v).parse::<i64>().unwrap_or(1),
                            _ => 1,
                        };
                        let t0 = txt(d, c);
                        let t1 = note_strip().replace_all(&t0, "");
                        let t2 = ws_run().replace_all(&t1, " ");
                        let t = js_trim(&t2);
                        if !t.is_empty() {
                            let h = (lvl + 1).min(6);
                            out.push(format!("<h{h}>{}</h{h}>", esc(t)));
                        }
                    }
                    "p" => {
                        let t = fin(&txt(d, c));
                        if !t.is_empty() {
                            out.push(t);
                        }
                    }
                    "table" => match table(d, c, fin) {
                        Some(rows) => out.extend(rows),
                        None => walk(d, c, out, fin),
                    },
                    _ => walk(d, c, out, fin),
                }
            }
        }
    }
    // the document element's children (the tree's root holds the document element)
    if let Some(Kid::El(root)) = d.nodes[0].kids.iter().find(|k| matches!(k, Kid::El(_))) {
        walk(&d, *root, &mut out, &fin);
    }
    Ok(out)
}

// ---------------------------------------------------------------- PDF

/// PDF: the text of each page under a heading "עמוד …"; a scan of images has no text to show.
pub fn pdf_to_text(path: &Path, name: &str) -> Result<String> {
    let (t, _) = extract::pdf_text_full(path)?;
    pdf_pages_to_text(&t, name, path)
}

/// The pages of a PDF ("\f[עמוד N]\n…") in the reader's format; a scan with no text takes the text the OCR found in it.
fn pdf_pages_to_text(t: &str, name: &str, path: &Path) -> Result<String> {
    let mut out = vec![format!("<h1>{}</h1>", esc(name))];
    let mut chars = 0usize;
    let mut pages: Vec<Vec<String>> = vec![];
    for part in t.split('\u{0C}').skip(1) {
        let mut lines = part.split('\n');
        lines.next(); // "[עמוד N]"
        pages.push(lines.map(|l| js_trim(l).to_string()).filter(|l| !l.is_empty()).map(|l| esc(&l)).collect());
    }
    for p in &pages {
        chars += p.iter().map(|l| jlen(l)).sum::<usize>();
    }
    if chars < 20 {
        if let Some(o) = ocr_text(path).filter(|o| o.chars().filter(|c| c.is_alphabetic()).count() >= 20) {
            return pdf_pages_to_text(&o, name, Path::new(""));
        }
        for pn in 1..=pages.len().clamp(1, 9) {
            out.push(format!("<h2>עמוד {}</h2>", heb_in_text(pn as i64)));
        }
        out.push("בקובץ ה־PDF הזה אין שכבת טקסט (כנראה סריקה של תמונות), ולכן אי אפשר להציג אותו כטקסט או לחפש בו. אפשר לפתוח את הקובץ המקורי במחשב.".into());
        return Ok(out.join("\n"));
    }
    for (i, p) in pages.into_iter().enumerate() {
        out.push(format!("<h2>עמוד {}</h2>", heb_in_text(i as i64 + 1)));
        out.extend(p);
    }
    Ok(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mishna_structure() {
        let t = "מסכת ברכות\nפרק ראשון\n[א] מאימתי קורין את שמע\n[ב] ועוד\nפרק שני\n[א] היה קורא\n[ב] אלו\n";
        let out = plain_txt_to_text(t, "משנה");
        assert!(out.starts_with("<h1>משנה</h1>\n<h2>מסכת ברכות</h2>\n<h3>פרק ראשון</h3>\n<h4>משנה א</h4>"), "{out}");
    }
    #[test]
    fn a_scanned_pdf_takes_the_text_its_ocr_found_while_the_file_is_the_same() {
        let dir = std::env::temp_dir().join(format!("okbt-ocr-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ocr = OCR_DIR.get_or_init(|| dir.join("ocr")).clone();
        let pdf = dir.join("סרוק.pdf");
        std::fs::write(&pdf, b"%PDF-1.4 scanned").unwrap();
        let none = "\u{0C}[עמוד 1]\n\n\u{0C}[עמוד 2]\n";
        // no OCR yet: the notice
        assert!(pdf_pages_to_text(none, "סרוק", &pdf).unwrap().contains("אין שכבת טקסט"));
        let before = ocr_mark(&pdf);
        ocr_put(pdf.to_str().unwrap(), "\u{0C}[עמוד 1]\nבראשית ברא אלהים את השמים ואת הארץ\n\u{0C}[עמוד 2]\nוהארץ היתה תהו ובהו").unwrap();
        assert!(ocr.exists());
        assert_ne!(ocr_mark(&pdf), before, "the kept conversion and the index take the new text");
        let t = pdf_pages_to_text(none, "סרוק", &pdf).unwrap();
        assert_eq!(t, "<h1>סרוק</h1>\n<h2>עמוד א׳</h2>\nבראשית ברא אלהים את השמים ואת הארץ\n<h2>עמוד ב׳</h2>\nוהארץ היתה תהו ובהו");
        // the file changed: its old OCR text is not its text
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(&pdf, b"%PDF-1.4 scanned, another one").unwrap();
        assert!(pdf_pages_to_text(none, "סרוק", &pdf).unwrap().contains("אין שכבת טקסט"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn structured_text_is_kept() {
        assert!(is_structured("<h1>x</h1>\nשורה"));
        assert!(!is_structured("שורה\nשורה"));
    }
}
