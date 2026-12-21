//! The tool "ירוץ קורא": a masechet of the Bavli as a page for giving a shiur (large text, the daf marks,
//! the perakim), with the user's own corrections of the text, explanations of words with pictures and
//! videos, and translations beside a paragraph.
//!
//! The text is not shipped: a masechet is made from the Bavli of an installed book pack (`convert`), and
//! kept in `<data>/yk/cache`. Everything the user makes is kept as plain files in `<data>/yk/user`
//! (`text/NN.html`, `notes/NN.json`, `trans/NN.json`, `media/*`, `models/*`, `state.json`), in the very
//! form of the stand-alone program this tool came from, so a copy of them (`yk_export`) is loaded by copying
//! (`import_start`; the user's folder is only read). The window names a file by its place in that tree
//! (`user/notes/36.json`); `app/data/masechtot/NN.html` is the masechet made from the pack.

use crate::contract::{Nothing, Untyped};
use crate::okpack;
use anyhow::{bail, Result};
use parking_lot::Mutex;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

/// The converter's version: part of the name of a kept conversion.
const VERSION: u32 = 1;

/// The masechtot of the Bavli in their order: (name, seder). A masechet's id is its place here, "01"…"37".
const MASECHTOT: &[(&str, &str)] = &[
    ("ברכות", "זרעים"),
    ("שבת", "מועד"),
    ("עירובין", "מועד"),
    ("פסחים", "מועד"),
    ("ראש השנה", "מועד"),
    ("יומא", "מועד"),
    ("סוכה", "מועד"),
    ("ביצה", "מועד"),
    ("תענית", "מועד"),
    ("מגילה", "מועד"),
    ("מועד קטן", "מועד"),
    ("חגיגה", "מועד"),
    ("יבמות", "נשים"),
    ("כתובות", "נשים"),
    ("נדרים", "נשים"),
    ("נזיר", "נשים"),
    ("סוטה", "נשים"),
    ("גיטין", "נשים"),
    ("קידושין", "נשים"),
    ("בבא קמא", "נזיקין"),
    ("בבא מציעא", "נזיקין"),
    ("בבא בתרא", "נזיקין"),
    ("סנהדרין", "נזיקין"),
    ("מכות", "נזיקין"),
    ("שבועות", "נזיקין"),
    ("עבודה זרה", "נזיקין"),
    ("הוריות", "נזיקין"),
    ("זבחים", "קדשים"),
    ("מנחות", "קדשים"),
    ("חולין", "קדשים"),
    ("בכורות", "קדשים"),
    ("ערכין", "קדשים"),
    ("תמורה", "קדשים"),
    ("כריתות", "קדשים"),
    ("מעילה", "קדשים"),
    ("תמיד", "קדשים"),
    ("נדה", "טהרות"),
];
const SEDARIM: &[&str] = &["זרעים", "מועד", "נשים", "נזיקין", "קדשים", "טהרות"];

fn id_of(i: usize) -> String {
    format!("{:02}", i + 1)
}
fn place_of(id: &str) -> Option<usize> {
    id.parse::<usize>().ok().filter(|n| (1..=MASECHTOT.len()).contains(n) && id.len() == 2).map(|n| n - 1)
}

pub fn root(data_dir: &Path) -> PathBuf {
    data_dir.join("yk")
}

// ------------------------------------------------------------------------------------------
// the commands (`contract::TABLE` names each; they need only the folder of the program's data.
// The backups' four are in ykbackup.rs)
// ------------------------------------------------------------------------------------------

/// A file of the tool's own folder, by its path inside it (`user/notes/36.json`).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkFile"))]
pub(crate) struct OfRel {
    rel: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkReadArgs"))]
pub(crate) struct ReadArgs {
    rel: String,
    /// a masechet made from the library is written with רִבִּי
    #[cfg_attr(test, ts(optional = nullable))]
    ribi: Option<bool>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkWriteArgs"))]
pub(crate) struct WriteArgs<'a> {
    rel: String,
    #[cfg_attr(test, ts(optional = nullable))]
    text: Option<&'a str>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkWriteB64Args"))]
pub(crate) struct B64Args<'a> {
    rel: String,
    /// (a video is tens of MB: it stays in the request)
    b64: &'a str,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkMediaArgs"))]
pub(crate) struct PathsArgs {
    /// the user's files (only read)
    #[cfg_attr(test, ts(optional = nullable))]
    paths: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkModel"))]
pub(crate) struct NameArgs {
    #[cfg_attr(test, ts(optional = nullable))]
    name: Option<String>,
}

/// The masechet open in the window as it is on the screen (with what was not saved yet).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkOpenText"))]
pub(crate) struct Cur {
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    html: Option<String>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkSearchArgs"))]
pub(crate) struct SearchArgs {
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    /// the masechtot to search, by their ids (all of them when none is said)
    #[cfg_attr(test, ts(optional = nullable))]
    scope: Option<Vec<String>>,
    #[cfg_attr(test, ts(optional = nullable))]
    cur: Option<Cur>,
    #[cfg_attr(test, ts(optional = nullable))]
    ribi: Option<bool>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "YkImportArgs"))]
pub(crate) struct ImportArgs {
    /// a folder of the tool's files (only read)
    dir: String,
    /// its files win over the ones already here
    #[cfg_attr(test, ts(optional = nullable))]
    replace: Option<bool>,
}

pub(crate) fn yk_index(data_dir: &Path, _: Nothing) -> Result<Untyped> {
    index(data_dir).map(Untyped)
}
pub(crate) fn yk_read(data_dir: &Path, a: ReadArgs) -> Result<Option<String>> {
    read(data_dir, &a.rel, a.ribi.unwrap_or(false))
}
pub(crate) fn yk_write(data_dir: &Path, a: WriteArgs) -> Result<bool> {
    write_atomic(&user_path(data_dir, &a.rel)?, a.text.unwrap_or("").as_bytes())?;
    forget_segments(&a.rel);
    Ok(true)
}
/// A picture or a video as base64 → where it was kept.
pub(crate) fn yk_write_b64(data_dir: &Path, a: B64Args) -> Result<String> {
    add_media_bytes(data_dir, &a.rel, &crate::api::b64_decode(a.b64)?)
}
/// Removes one of the tool's own files of a masechet (its corrected text, explanations, translations) or the
/// places.
pub(crate) fn yk_remove(data_dir: &Path, a: OfRel) -> Result<bool> {
    let r = a.rel.replace('\\', "/");
    if !(r == "user/state.json" || ["user/text/", "user/notes/", "user/trans/"].iter().any(|d| r.starts_with(d))) {
        bail!("אין קובץ כזה של הכלי");
    }
    forget_segments(&r);
    Ok(std::fs::remove_file(user_path(data_dir, &r)?).is_ok())
}
pub(crate) fn yk_exists(data_dir: &Path, a: OfRel) -> Result<bool> {
    Ok(user_path(data_dir, &a.rel)?.is_file())
}
pub(crate) fn yk_list(data_dir: &Path, a: OfRel) -> Result<Vec<String>> {
    Ok(list(&user_path(data_dir, &a.rel)?))
}
pub(crate) fn yk_remove_media(data_dir: &Path, a: OfRel) -> Result<bool> {
    remove_media(data_dir, &a.rel)
}
pub(crate) fn yk_add_media(data_dir: &Path, a: PathsArgs) -> Result<Untyped> {
    add_media_files(data_dir, a.paths.as_deref().unwrap_or_default()).map(Untyped)
}
/// Removes a model: only the tool's own copy, in its models folder.
pub(crate) fn yk_remove_model(data_dir: &Path, a: NameArgs) -> Result<bool> {
    let name = a.name.as_deref().unwrap_or("");
    let p = user_path(data_dir, &format!("user/models/{name}"))?;
    Ok(!name.is_empty() && !name.contains(['/', '\\']) && std::fs::remove_file(p).is_ok())
}
pub(crate) fn yk_search(data_dir: &Path, a: SearchArgs) -> Result<Untyped> {
    search(data_dir, &a).map(Untyped)
}
pub(crate) fn yk_import(data_dir: &Path, a: ImportArgs) -> Result<Untyped> {
    import_start(data_dir, &a).map(Untyped)
}
pub(crate) fn yk_import_status(_: &Path, _: Nothing) -> Result<Untyped> {
    Ok(Untyped(import_status()))
}

// ------------------------------------------------------------------------------------------
// the masechtot of the installed packs
// ------------------------------------------------------------------------------------------

/// Where a masechet is: (pack path, book id, book hash).
type Found = (String, i64, String);

/// The Bavli's masechtot in the packs of `<data>/packs` (looked for again only when those files change).
fn masechtot(data_dir: &Path) -> Vec<Option<Found>> {
    static KEPT: OnceLock<Mutex<(String, Vec<Option<Found>>)>> = OnceLock::new();
    let mut packs: Vec<(String, String)> = std::fs::read_dir(crate::packget::dir(data_dir))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().map(|x| x == "okpack").unwrap_or(false))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let t = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            Some((e.path().to_string_lossy().to_string(), format!("{}:{}", m.len(), t)))
        })
        .collect();
    packs.sort();
    let sig = packs.iter().map(|(p, s)| format!("{p}|{s}")).collect::<Vec<_>>().join("\n");
    let kept = KEPT.get_or_init(|| Mutex::new((String::from("\u{1}"), Vec::new())));
    let mut g = kept.lock();
    if g.0 == sig {
        return g.1.clone();
    }
    let mut out: Vec<Option<Found>> = vec![None; MASECHTOT.len()];
    for (pack, _) in &packs {
        // the library אשכולות has its own Bavli (punctuated, its abbreviations written out, in its own markup):
        // the lesson tool keeps to the text it was made for
        if okpack::pack_id(pack).as_deref() == Some("eshkolot") {
            continue;
        }
        // "…תלמוד בבלי/סדר מועד/שבת": the masechet itself, not a commentary's folder under it
        let Ok(rows) = okpack::books_like(pack, "%תלמוד בבלי/סדר %/%") else { continue };
        for (id, work, title, hash) in rows {
            let tail = work.rsplit_once("תלמוד בבלי/").map(|x| x.1).unwrap_or("");
            let mut parts = tail.split('/');
            let (Some(seder), Some(name), None) = (parts.next(), parts.next(), parts.next()) else { continue };
            if !seder.starts_with("סדר ") {
                continue;
            }
            let name = if MASECHTOT.iter().any(|m| m.0 == name) { name } else { title.as_str() };
            if let Some(i) = MASECHTOT.iter().position(|m| m.0 == name) {
                if out[i].is_none() {
                    out[i] = Some((pack.clone(), id, hash));
                }
            }
        }
    }
    *g = (sig, out.clone());
    out
}

fn index(data_dir: &Path) -> Result<Value> {
    let found = masechtot(data_dir);
    let edited = list(&root(data_dir).join("user/text")).into_iter().filter_map(|f| f.strip_suffix(".html").map(String::from)).collect::<Vec<_>>();
    let ms: Vec<Value> = MASECHTOT
        .iter()
        .enumerate()
        .map(|(i, (name, seder))| {
            let id = id_of(i);
            json!({ "id": id, "name": name, "seder": seder, "have": found[i].is_some() || edited.contains(&id) })
        })
        .collect();
    let models = list(&root(data_dir).join("user/models")).into_iter().filter(|f| f.ends_with(".html") || f.ends_with(".htm")).collect::<Vec<_>>();
    Ok(json!({ "sedarim": SEDARIM, "masechtot": ms, "edited": edited, "models": models, "any": found.iter().any(|f| f.is_some()), "root": root(data_dir).to_string_lossy() }))
}

/// A masechet made from the pack, in the tool's form (kept on the disk for the pack's version of the book).
fn base_html(data_dir: &Path, id: &str, ribi: bool) -> Result<Option<String>> {
    let Some(i) = place_of(id) else { return Ok(None) };
    let Some((pack, book, hash)) = masechtot(data_dir)[i].clone() else { return Ok(None) };
    let short: String = hash.chars().filter(|c| c.is_ascii_alphanumeric()).take(16).collect();
    let kept = root(data_dir).join("cache").join(format!("{id}-{short}-{VERSION}{}.html", if ribi { "r" } else { "" }));
    if let Ok(t) = std::fs::read_to_string(&kept) {
        return Ok(Some(t));
    }
    let html = convert(&okpack::book_text(&pack, book)?, ribi);
    // older conversions of this masechet (another version of the pack) are not needed any more
    if let Ok(rd) = std::fs::read_dir(root(data_dir).join("cache")) {
        let mine = format!("{id}-");
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with(&mine) && n.ends_with(if ribi { "r.html" } else { ".html" }) && (ribi || !n.ends_with("r.html")) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    let _ = write_atomic(&kept, html.as_bytes());
    Ok(Some(html))
}

fn read(data_dir: &Path, rel: &str, ribi: bool) -> Result<Option<String>> {
    if let Some(id) = rel.strip_prefix("app/data/masechtot/").and_then(|r| r.strip_suffix(".html")) {
        return base_html(data_dir, id, ribi);
    }
    let p = user_path(data_dir, rel)?;
    match std::fs::read(&p) {
        Ok(b) => Ok(Some(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}').to_string())),
        Err(_) => Ok(None),
    }
}

// ------------------------------------------------------------------------------------------
// a masechet of a pack in the tool's form
// ------------------------------------------------------------------------------------------

fn is_mark(c: char) -> bool {
    ('\u{0591}'..='\u{05c7}').contains(&c)
}
fn strip_marks(s: &str) -> String {
    s.chars().filter(|c| !is_mark(*c)).collect()
}
fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).expect("a fixed pattern"))
}
fn tags_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"<[^>]*>")
}
/// "מתניתין" / "גמרא" for the short labels of the printed page.
fn label(word: &str) -> Option<&'static str> {
    match strip_marks(word.trim()).replace('\'', "׳").as_str() {
        "מתני׳" | "מתניתין" => Some("מתניתין"),
        "גמ׳" | "גמרא" => Some("גמרא"),
        _ => None,
    }
}
fn heb_num(n: usize) -> String {
    // a plain Hebrew numeral, without geresh or gershayim: א, יא, טו, טז, כד
    const ONES: [&str; 10] = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"];
    const TENS: [&str; 10] = ["", "י", "כ", "ל", "מ", "נ", "ס", "ע", "פ", "צ"];
    let mut n = n;
    let mut out = String::new();
    while n >= 400 {
        out.push('ת');
        n -= 400;
    }
    if n >= 100 {
        out.push_str(["", "ק", "ר", "ש"][n / 100]);
        n %= 100;
    }
    if n == 15 {
        out.push_str("טו");
    } else if n == 16 {
        out.push_str("טז");
    } else {
        out.push_str(TENS[n / 10]);
        out.push_str(ONES[n % 10]);
    }
    out
}
fn daf_span(d: &str) -> String {
    let mut body: String = d.to_string();
    let side = match body.pop() {
        Some('.') => "a",
        Some(':') => "b",
        Some(c) => {
            body.push(c);
            ""
        }
        None => "",
    };
    format!("<span class=\"daf\" contenteditable=\"false\" id=\"daf-{body}{side}\" data-daf=\"{d}\">{d}</span>")
}

/// The reader's text of a masechet (a line a paragraph, `<h2>דף ב.</h2>` before each amud, the opening
/// words of a perek and the labels in `<big><strong>`, "הדרן עלך…" closing a perek) as the tool's page:
/// a heading for each perek (named by its הדרן), paragraphs, the daf marks inside the text — a paragraph
/// that goes on over the amud's end stays one paragraph —, labels, and the numbers of the mishnayot.
pub fn convert(text: &str, ribi: bool) -> String {
    static DAF: OnceLock<Regex> = OnceLock::new();
    static EMPH: OnceLock<Regex> = OnceLock::new();
    static MNUM: OnceLock<Regex> = OnceLock::new();
    static RIBI: OnceLock<Regex> = OnceLock::new();
    let daf_re = re(&DAF, r"^<h2>דף ([^<]+)</h2>$");
    let emph = re(&EMPH, r"<(?:strong>\s*<big|big>\s*<strong)>([^<]*)</(?:big>\s*</strong|strong>\s*</big)>");
    let mnum = re(&MNUM, r"^<b>([א-ת]{1,3})</b> ?");

    enum Line<'a> {
        Daf(&'a str),
        Hadran(String),
        Text(String),
    }
    let mut lines: Vec<Line> = Vec::new();
    let mut titles: Vec<String> = Vec::new();
    for raw in text.lines() {
        let ln = raw.trim_end();
        if ln.trim().is_empty() || ln.starts_with("<h1>") {
            continue;
        }
        if let Some(c) = daf_re.captures(ln) {
            lines.push(Line::Daf(c.get(1).map(|m| m.as_str().trim()).unwrap_or("")));
            continue;
        }
        if ln.starts_with("<h2>") {
            continue;
        }
        let ln = ln.replace("<br>", " ").replace("<br/>", " ");
        let ln = ln.trim();
        if ln.is_empty() {
            continue;
        }
        let plain = tags_re().replace_all(ln, "");
        let plain = plain.trim();
        let bare = strip_marks(plain);
        if bare.starts_with("הדרן על") {
            let mut words = bare.split_whitespace().skip(2).collect::<Vec<_>>().join(" ");
            if let Some(k) = words.find("וסליקא") {
                words.truncate(k);
            }
            titles.push(words.trim().trim_end_matches(|c: char| ".,:;".contains(c)).trim().to_string());
            lines.push(Line::Hadran(plain.trim_end_matches(|c: char| c == '.' || c.is_whitespace()).to_string()));
            continue;
        }
        lines.push(Line::Text(ln.to_string()));
    }

    let mut out: Vec<String> = Vec::new();
    let mut para: Option<String> = None;
    let mut pend: Option<&str> = None;
    let (mut perek, mut new_perek) = (0usize, true);
    let close = |para: &mut Option<String>, out: &mut Vec<String>| {
        if let Some(p) = para.take() {
            out.push(format!("<p>{p}\n</p>"));
        }
    };
    for l in &lines {
        match l {
            Line::Daf(d) => pend = Some(d),
            Line::Hadran(h) => {
                close(&mut para, &mut out);
                out.push(format!("<p class=\"hadran\">{h}</p>"));
                new_perek = true;
            }
            Line::Text(ln) => {
                let mut first_open: Option<String> = None;
                let mut s = String::new();
                // the number of a mishna, where the source gives it
                let rest = match mnum.captures(ln) {
                    Some(c) => {
                        s.push_str(&format!("<span class=\"mnum\" contenteditable=\"false\">{}</span>", &c[1]));
                        &ln[c.get(0).map(|m| m.end()).unwrap_or(0)..]
                    }
                    None => ln.as_str(),
                };
                // a plain label at the start ("מַתְנִי׳ <big>…")
                let rest = match rest.split_once(' ') {
                    Some((w, after)) if !w.contains('<') && label(w).is_some() => {
                        s.push_str(&format!("<span class=\"lbl\">{}</span> ", label(w).unwrap_or("")));
                        after
                    }
                    _ => rest,
                };
                let mut at = 0;
                for c in emph.captures_iter(rest) {
                    let m = c.get(0).expect("the whole match");
                    s.push_str(&rest[at..m.start()]);
                    at = m.end();
                    let inner = c[1].trim();
                    match label(inner).filter(|_| m.start() == 0) {
                        Some(lb) => {
                            s.push_str(&format!("<span class=\"lbl\">{lb}</span> "));
                            at += rest[at..].len() - rest[at..].trim_start().len();
                        }
                        None => {
                            if first_open.is_none() {
                                first_open = Some(strip_marks(inner));
                            }
                            s.push_str(&format!("<span class=\"open\">{inner}</span>"));
                        }
                    }
                }
                s.push_str(&rest[at..]);
                let s = s.trim_end().to_string();
                if new_perek {
                    close(&mut para, &mut out);
                    perek += 1;
                    new_perek = false;
                    let title = titles.get(perek - 1).cloned().filter(|t| !t.is_empty()).or(first_open).unwrap_or_default();
                    out.push(format!("<h2 class=\"perek\" id=\"perek-{perek}\"><span>פרק {}</span> {title}</h2>", heb_num(perek)));
                }
                if let Some(d) = pend.take() {
                    // a sentence that goes on over the amud's end: the mark stands inside the paragraph
                    let open_sentence = para.as_deref().map(|p| !p.trim_end().ends_with(['.', ':', '!', '?', '״'])).unwrap_or(false);
                    if open_sentence {
                        let p = para.as_mut().expect("checked above");
                        p.push_str(&format!("\n {} \n{s}", daf_span(d)));
                        continue;
                    }
                    close(&mut para, &mut out);
                    para = Some(format!("{} {s}", daf_span(d)));
                    continue;
                }
                close(&mut para, &mut out);
                para = Some(s);
            }
        }
    }
    close(&mut para, &mut out);
    let html = out.join("\n");
    if ribi {
        // "רִבִּי", as the name is read in the old traditions, for "רַבִּי"
        return re(&RIBI, "ר\u{05b7}(ב[\u{05b4}\u{05bc}]{2}י)").replace_all(&html, "ר\u{05b4}$1").to_string();
    }
    html
}

// ------------------------------------------------------------------------------------------
// the user's files
// ------------------------------------------------------------------------------------------

/// The file a name of the tool's tree stands for. Only `user/…` is the user's; nothing outside
/// `<data>/yk` can be named.
pub(crate) fn user_path(data_dir: &Path, rel: &str) -> Result<PathBuf> {
    let rel = rel.replace('\\', "/");
    if !(rel == "user" || rel.starts_with("user/")) {
        bail!("שם קובץ לא תקין");
    }
    let p = Path::new(&rel);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) {
        bail!("שם קובץ לא תקין");
    }
    Ok(root(data_dir).join(p))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension(format!("{}.part", path.extension().and_then(|e| e.to_str()).unwrap_or("")));
    std::fs::write(&tmp, bytes)?;
    if std::fs::rename(&tmp, path).is_err() {
        // Windows refuses to rename over a file something reads this moment
        std::fs::copy(&tmp, path)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

fn list(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| !n.ends_with(".part")).collect();
    v.sort();
    v
}

fn clean_name(name: &str) -> String {
    let n: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() {
        "קובץ".to_string()
    } else {
        n
    }
}

/// A free name in the media folder for `name`: the name itself, or "name (2).ext"…; a file that is already
/// there with these very bytes is used as it is.
fn media_place(data_dir: &Path, name: &str, same: impl Fn(&Path) -> bool) -> (PathBuf, String) {
    let dir = root(data_dir).join("user/media");
    let name = clean_name(name);
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.clone(), String::new()),
    };
    let mut n = 1;
    loop {
        let cand = if n == 1 { name.clone() } else { format!("{stem} ({n}){ext}") };
        let p = dir.join(&cand);
        if !p.exists() || same(&p) {
            return (p, format!("user/media/{cand}"));
        }
        n += 1;
    }
}

fn add_media_bytes(data_dir: &Path, rel: &str, bytes: &[u8]) -> Result<String> {
    let name = rel.replace('\\', "/");
    let name = name.rsplit('/').next().unwrap_or("");
    let (path, rel) = media_place(data_dir, name, |p| std::fs::metadata(p).map(|m| m.len() == bytes.len() as u64).unwrap_or(false) && std::fs::read(p).map(|b| b == bytes).unwrap_or(false));
    if !path.exists() {
        write_atomic(&path, bytes)?;
    }
    Ok(rel)
}

fn media_kind(name: &str) -> Option<&'static str> {
    let ext = name.rsplit_once('.').map(|x| x.1.to_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "avif" => Some("image"),
        "mp4" | "webm" | "mov" | "m4v" | "mkv" | "ogv" => Some("video"),
        _ => None,
    }
}

/// Copies pictures and videos the user chose into the media folder (the user's files are only read).
fn add_media_files(data_dir: &Path, paths: &[String]) -> Result<Value> {
    let mut out = Vec::new();
    for p in paths {
        let src = Path::new(p);
        let name = src.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let Some(kind) = media_kind(&name) else { continue };
        let len = std::fs::metadata(src)?.len();
        let (path, rel) = media_place(data_dir, &name, |q| std::fs::metadata(q).map(|m| m.len() == len).unwrap_or(false));
        if !path.exists() {
            if let Some(d) = path.parent() {
                std::fs::create_dir_all(d)?;
            }
            let tmp = path.with_extension("part");
            std::fs::copy(src, &tmp)?;
            std::fs::rename(&tmp, &path)?;
        }
        out.push(json!({ "kind": kind, "path": rel, "name": name }));
    }
    Ok(Value::Array(out))
}

/// Removes a file of the media folder, unless an explanation of any masechet still shows it.
fn remove_media(data_dir: &Path, rel: &str) -> Result<bool> {
    let rel = rel.replace('\\', "/");
    if !rel.starts_with("user/media/") {
        return Ok(false);
    }
    let p = user_path(data_dir, &rel)?;
    let notes = root(data_dir).join("user/notes");
    let quoted = serde_json::to_string(&rel)?;
    for f in list(&notes) {
        if std::fs::read_to_string(notes.join(&f)).map(|t| t.contains(&quoted)).unwrap_or(false) {
            return Ok(false);
        }
    }
    Ok(std::fs::remove_file(p).is_ok())
}

// ------------------------------------------------------------------------------------------
// search in the masechtot
// ------------------------------------------------------------------------------------------

struct Seg {
    daf: String,
    norm: Vec<char>,
}

const PUNCT: &str = ".,:;?!–—-()[]\"״׳'…׃";

/// Letters only: no niqqud or teamim, punctuation as spaces, one space between words.
fn norm(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = true;
    for c in s.chars() {
        if is_mark(c) {
            continue;
        }
        if c.is_whitespace() || PUNCT.contains(c) || c == '\u{a0}' {
            if !space {
                out.push(' ');
                space = true;
            }
        } else {
            out.push(c);
            space = false;
        }
    }
    out.trim_end().to_string()
}

/// The text of a page of the tool, cut at the daf marks.
fn segments(html: &str) -> Vec<Seg> {
    static PIR: OnceLock<Regex> = OnceLock::new();
    static DAF: OnceLock<Regex> = OnceLock::new();
    static END: OnceLock<Regex> = OnceLock::new();
    let t = re(&PIR, r#"<span class="pir"[^>]*>[^<]*</span>"#).replace_all(html, "");
    let t = re(&DAF, r#"<span class="daf"[^>]*data-daf="([^"]*)"[^>]*>[^<]*</span>"#).replace_all(&t, "\u{1}$1\u{2}");
    let t = re(&END, r"</p>|</h2>").replace_all(&t, " ");
    let t = tags_re().replace_all(&t, "");
    let t = t.replace("&nbsp;", " ").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
    let mut segs = Vec::new();
    for part in t.split('\u{1}') {
        match part.split_once('\u{2}') {
            None => {
                if !part.trim().is_empty() {
                    segs.push(Seg { daf: String::new(), norm: norm(part).chars().collect() });
                }
            }
            Some((daf, rest)) => segs.push(Seg { daf: daf.to_string(), norm: norm(rest).chars().collect() }),
        }
    }
    segs
}

type Kept = HashMap<String, (String, std::sync::Arc<Vec<Seg>>)>;
fn kept_segments() -> &'static Mutex<Kept> {
    static K: OnceLock<Mutex<Kept>> = OnceLock::new();
    K.get_or_init(|| Mutex::new(HashMap::new()))
}
/// After the user's text of a masechet was written, its kept search text is made again.
pub(crate) fn forget_segments(rel: &str) {
    if let Some(id) = rel.strip_prefix("user/text/").and_then(|r| r.strip_suffix(".html")) {
        kept_segments().lock().remove(id);
    }
}

fn segments_of(data_dir: &Path, id: &str, ribi: bool) -> Result<std::sync::Arc<Vec<Seg>>> {
    let user = root(data_dir).join(format!("user/text/{id}.html"));
    let sig = match std::fs::metadata(&user) {
        Ok(m) => format!("u{}:{:?}", m.len(), m.modified().ok()),
        Err(_) => format!("b{}:{ribi}", place_of(id).and_then(|i| masechtot(data_dir)[i].clone()).map(|f| f.2).unwrap_or_default()),
    };
    if let Some((s, v)) = kept_segments().lock().get(id) {
        if *s == sig {
            return Ok(v.clone());
        }
    }
    let html = match std::fs::read_to_string(&user) {
        Ok(t) => t,
        Err(_) => base_html(data_dir, id, ribi)?.unwrap_or_default(),
    };
    let v = std::sync::Arc::new(segments(&html));
    kept_segments().lock().insert(id.to_string(), (sig, v.clone()));
    Ok(v)
}

/// `{q, scope?: [ids], cur?: {id, html}}` → `{total, results: [{id, name, daf, k, pre, hit, post}]}`: the
/// places where the words stand (letters only), `k` = which of the places after that daf mark it is.
/// `cur` is the masechet open in the window as it is on the screen (with what was not saved yet).
fn search(data_dir: &Path, a: &SearchArgs) -> Result<Value> {
    let ribi = a.ribi.unwrap_or(false);
    let q: Vec<char> = norm(a.q.as_deref().unwrap_or("")).chars().collect();
    if q.len() < 2 {
        return Ok(json!({ "total": 0, "results": [], "short": true }));
    }
    let scope: Vec<String> = match &a.scope {
        Some(ids) => ids.clone(),
        None => (0..MASECHTOT.len()).map(id_of).collect(),
    };
    let cur_id = a.cur.as_ref().and_then(|c| c.id.as_deref()).unwrap_or("");
    let cur_segs = a.cur.as_ref().and_then(|c| c.html.as_deref()).map(segments);
    const MAX: usize = 400;
    const AROUND: usize = 60;
    let mut total = 0usize;
    let mut res = Vec::new();
    for id in &scope {
        let Some(i) = place_of(id) else { continue };
        let kept;
        let segs: &Vec<Seg> = match (&cur_segs, id == cur_id) {
            (Some(s), true) => s,
            _ => {
                kept = segments_of(data_dir, id, ribi)?;
                &kept
            }
        };
        for seg in segs {
            let (mut from, mut k) = (0usize, 0usize);
            while from + q.len() <= seg.norm.len() {
                let Some(at) = (from..=seg.norm.len() - q.len()).find(|&j| seg.norm[j..j + q.len()] == q[..]) else { break };
                total += 1;
                if res.len() < MAX {
                    let (x, y) = (at.saturating_sub(AROUND), (at + q.len() + AROUND).min(seg.norm.len()));
                    let txt = |r: std::ops::Range<usize>| seg.norm[r].iter().collect::<String>();
                    res.push(json!({
                        "id": id, "name": MASECHTOT[i].0, "daf": seg.daf, "k": k,
                        "pre": format!("{}{}", if x > 0 { "…" } else { "" }, txt(x..at)),
                        "hit": txt(at..at + q.len()),
                        "post": format!("{}{}", txt(at + q.len()..y), if y < seg.norm.len() { "…" } else { "" }),
                    }));
                }
                from = at + q.len();
                k += 1;
            }
        }
    }
    Ok(json!({ "total": total, "results": res, "q": q.iter().collect::<String>() }))
}

// ------------------------------------------------------------------------------------------
// loading a folder of the tool's files: a copy made by `yk_export` (or the old stand-alone program's folder, the same form)
// ------------------------------------------------------------------------------------------

#[derive(Default, Clone)]
struct ImportState {
    running: bool,
    done: bool,
    files: u64,
    total: u64,
    bytes: u64,
    error: Option<String>,
    masechtot: Vec<String>,
}
fn import_state() -> &'static Mutex<ImportState> {
    static S: OnceLock<Mutex<ImportState>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(ImportState::default()))
}

/// The `user` folder of the program's folder the user pointed at (the folder itself, its `user`, or the
/// folder above `app` and `user`).
fn old_user_dir(dir: &Path) -> Option<PathBuf> {
    let looks = |d: &Path| ["notes", "text", "trans", "media"].iter().any(|k| d.join(k).is_dir()) || d.join("state.json").is_file();
    let user = dir.join("user");
    if user.is_dir() && looks(&user) {
        return Some(user);
    }
    looks(dir).then(|| dir.to_path_buf())
}

/// What is brought in: the texts, explanations, translations, media, models and the last places. Not the
/// program's own browser data (`webview`).
fn import_files(user: &Path) -> Vec<(PathBuf, String)> {
    let mut v = Vec::new();
    for sub in ["text", "notes", "trans", "media", "models"] {
        for e in walkdir::WalkDir::new(user.join(sub)).into_iter().flatten().filter(|e| e.file_type().is_file()) {
            if let Ok(r) = e.path().strip_prefix(user) {
                v.push((e.path().to_path_buf(), format!("user/{}", r.to_string_lossy().replace('\\', "/"))));
            }
        }
    }
    if user.join("state.json").is_file() {
        v.push((user.join("state.json"), "user/state.json".to_string()));
    }
    v
}

/// `{dir, replace?}` → `{ok, files, bytes}` and the copying goes on in the background (`yk_import_status`).
/// A file that is already here is kept (the newer work is the one in the program) unless `replace`.
fn import_start(data_dir: &Path, a: &ImportArgs) -> Result<Value> {
    let dir = PathBuf::from(&a.dir);
    let replace = a.replace.unwrap_or(false);
    let Some(user) = old_user_dir(&dir) else { bail!("בתיקייה הזאת לא נמצאו נתונים של ירוץ קורא (התיקייה user)") };
    if std::fs::canonicalize(&user).ok() == std::fs::canonicalize(root(data_dir).join("user")).ok() {
        bail!("זו התיקייה של התוכנה עצמה");
    }
    {
        let mut st = import_state().lock();
        if st.running {
            bail!("ייבוא כבר פועל");
        }
        *st = ImportState { running: true, ..Default::default() };
    }
    let files = import_files(&user);
    let total = files.len() as u64;
    import_state().lock().total = total;
    let data = data_dir.to_path_buf();
    std::thread::Builder::new().name("yk-import".into()).spawn(move || {
        crate::platform::background_thread();
        let r = (|| -> Result<()> {
            for (src, rel) in &files {
                let dst = user_path(&data, rel)?;
                if replace || !dst.exists() {
                    if let Some(d) = dst.parent() {
                        std::fs::create_dir_all(d)?;
                    }
                    let tmp = dst.with_extension("part");
                    let n = std::fs::copy(src, &tmp)?;
                    if std::fs::rename(&tmp, &dst).is_err() {
                        std::fs::copy(&tmp, &dst)?;
                        let _ = std::fs::remove_file(&tmp);
                    }
                    import_state().lock().bytes += n;
                    forget_segments(rel);
                }
                let mut st = import_state().lock();
                st.files += 1;
                if let Some(id) = rel.strip_prefix("user/text/").and_then(|r| r.strip_suffix(".html")) {
                    st.masechtot.push(id.to_string());
                }
            }
            Ok(())
        })();
        let mut st = import_state().lock();
        st.running = false;
        st.done = true;
        st.error = r.err().map(|e| format!("{e:#}"));
    })?;
    Ok(json!({ "ok": true, "total": total }))
}

fn import_status() -> Value {
    let st = import_state().lock().clone();
    json!({ "running": st.running, "done": st.done, "files": st.files, "total": st.total, "bytes": st.bytes, "error": st.error, "masechtot": st.masechtot })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{args, run};

    const SAMPLE: &str = "<h1>תמיד</h1>\n<h2>דף כה:</h2>\nמַתְנִי׳ <strong><big>בִּשְׁלֹשָׁה</big></strong> מְקוֹמוֹת, אָמַר רַבִּי יְהוּדָה: הוֹלֵךְ לוֹ\n<h2>דף כו.</h2>\nבִּמְסִיבָּה הַהוֹלֶכֶת.\n<strong><big>גְּמָ׳</big></strong> מְנָא הָנֵי מִילֵּי? \n<h2>דף כו:</h2>\nאָמַר אַבָּיֵי.\n<br><br><big><strong>הֲדַרַן עֲלָךְ בִּשְׁלֹשָׁה מְקוֹמוֹת </strong></big><br>\n<big><strong>רָאוּהוּ אֶחָיו</strong></big> שֶׁיָּרַד.\n<b>ב</b> הֵחֵלּוּ מַעֲלִין.\n<strong><big>הֲדַרַן עֲלָךְ רָאוּהוּ אֶחָיו וּסְלִיקָא לַהּ מַסֶּכֶת תָּמִיד.</big></strong>";

    #[test]
    fn a_masechet_in_the_tools_form() {
        let h = convert(SAMPLE, false);
        let lines: Vec<&str> = h.split('\n').collect();
        assert_eq!(lines[0], "<h2 class=\"perek\" id=\"perek-1\"><span>פרק א</span> בשלשה מקומות</h2>");
        assert!(lines[1].starts_with("<p><span class=\"daf\" contenteditable=\"false\" id=\"daf-כהb\" data-daf=\"כה:\">כה:</span> <span class=\"lbl\">מתניתין</span> <span class=\"open\">בִּשְׁלֹשָׁה</span> מְקוֹמוֹת"), "{}", lines[1]);
        // the sentence goes on over the amud's end: one paragraph, the mark inside it
        assert_eq!(lines[2], " <span class=\"daf\" contenteditable=\"false\" id=\"daf-כוa\" data-daf=\"כו.\">כו.</span> ");
        assert_eq!(lines[3], "בִּמְסִיבָּה הַהוֹלֶכֶת.");
        assert_eq!(lines[4], "</p>");
        assert_eq!(lines[5], "<p><span class=\"lbl\">גמרא</span> מְנָא הָנֵי מִילֵּי?");
        // a sentence that ended: the next amud begins a paragraph
        assert!(lines[7].starts_with("<p><span class=\"daf\" contenteditable=\"false\" id=\"daf-כוb\""));
        assert!(h.contains("<p class=\"hadran\">הֲדַרַן עֲלָךְ בִּשְׁלֹשָׁה מְקוֹמוֹת</p>\n<h2 class=\"perek\" id=\"perek-2\"><span>פרק ב</span> ראוהו אחיו</h2>\n<p><span class=\"open\">רָאוּהוּ אֶחָיו</span> שֶׁיָּרַד."));
        assert!(h.contains("<p><span class=\"mnum\" contenteditable=\"false\">ב</span>הֵחֵלּוּ מַעֲלִין."));
        assert!(h.ends_with("<p class=\"hadran\">הֲדַרַן עֲלָךְ רָאוּהוּ אֶחָיו וּסְלִיקָא לַהּ מַסֶּכֶת תָּמִיד</p>"));
        assert!(!h.contains("<br>") && !h.contains("<big>"));
        assert!(h.contains("רַבִּי") && convert(SAMPLE, true).contains("רִבִּי") && !convert(SAMPLE, true).contains("רַבִּי"));
    }

    #[test]
    fn search_ignores_niqqud_and_punctuation() {
        let segs = segments(&convert(SAMPLE, false));
        assert_eq!(segs.iter().map(|s| s.daf.as_str()).collect::<Vec<_>>(), ["", "כה:", "כו.", "כו:"]);
        let dir = tempfile::tempdir().unwrap();
        let cur = json!({ "id": "36", "html": convert(SAMPLE, false) });
        let r = search(dir.path(), &args(json!({ "q": "מנא הני, מילי", "scope": ["36"], "cur": cur }))).unwrap();
        assert_eq!(r["total"], 1);
        assert_eq!(r["results"][0]["daf"], "כו.");
        assert_eq!(r["results"][0]["hit"], "מנא הני מילי");
        assert_eq!(r["results"][0]["name"], "תמיד");
    }

    #[test]
    fn the_users_files_stay_inside_the_tools_folder() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        assert!(user_path(d, "user/../../x").is_err());
        assert!(user_path(d, "app/x").is_err());
        assert!(user_path(d, "/etc/passwd").is_err());
        run(yk_write, d, &json!({ "rel": "user/notes/36.json", "text": "{\"a\":{\"html\":\"x\",\"images\":[{\"path\":\"user/media/a.png\"}]}}" })).unwrap();
        assert!(run(yk_read, d, &json!({ "rel": "user/notes/36.json" })).unwrap().as_str().unwrap().contains("user/media/a.png"));
        assert_eq!(run(yk_read, d, &json!({ "rel": "user/notes/01.json" })).unwrap(), Value::Null);
        // a picture: the same bytes twice are one file, other bytes under the same name get a name of their own
        let a = run(yk_write_b64, d, &json!({ "rel": "user/media/a.png", "b64": "QUJD" })).unwrap();
        let b = run(yk_write_b64, d, &json!({ "rel": "user/media/a.png", "b64": "QUJD" })).unwrap();
        let c = run(yk_write_b64, d, &json!({ "rel": "user/media/a.png", "b64": "QUJE" })).unwrap();
        assert_eq!((a.as_str(), b.as_str(), c.as_str()), (Some("user/media/a.png"), Some("user/media/a.png"), Some("user/media/a (2).png")));
        // a picture an explanation shows is not removed
        assert_eq!(run(yk_remove_media, d, &json!({ "rel": "user/media/a.png" })).unwrap(), json!(false));
        assert_eq!(run(yk_remove_media, d, &json!({ "rel": "user/media/a (2).png" })).unwrap(), json!(true));
        assert_eq!(run(yk_list, d, &json!({ "rel": "user/media" })).unwrap(), json!(["a.png"]));
    }

    #[test]
    fn the_old_folder_is_copied_and_left_as_it_was() {
        let old = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        for (f, t) in [
            ("user/text/36.html", "<p>שלום</p>"),
            ("user/notes/36.json", "{}"),
            ("user/media/תמונה.png", "P"),
            ("user/settings.json", "{\"size\":72}"),
            ("user/state.json", "{\"last\":\"36\"}"),
            ("user/webview/x/y", "no"),
            ("app/app.js", "no"),
        ] {
            let p = old.path().join(f);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, t).unwrap();
        }
        run(yk_write, data.path(), &json!({ "rel": "user/notes/36.json", "text": "{\"mine\":1}" })).unwrap();
        run(yk_import, data.path(), &json!({ "dir": old.path().to_string_lossy() })).unwrap();
        let st = loop {
            let st = import_status();
            if st["done"] == json!(true) {
                break st;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        assert_eq!(st["error"], Value::Null);
        assert_eq!(st["masechtot"], json!(["36"]));
        let r = |rel: &str| run(yk_read, data.path(), &json!({ "rel": rel })).unwrap();
        assert_eq!(r("user/text/36.html"), json!("<p>שלום</p>"));
        assert_eq!(r("user/notes/36.json"), json!("{\"mine\":1}"), "what is already in the program is kept");
        assert_eq!(r("user/state.json"), json!("{\"last\":\"36\"}"));
        assert!(root(data.path()).join("user/media/תמונה.png").is_file());
        assert!(!root(data.path()).join("user/webview").exists() && !root(data.path()).join("user/settings.json").exists());
        assert!(old.path().join("user/text/36.html").is_file());
        assert_eq!(run(yk_index, data.path(), &json!({})).unwrap()["edited"], json!(["36"]));
    }
}
