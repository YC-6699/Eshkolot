//! The tool "הכי גרסינן": the readings of the Babylonian Talmud and of the Rambam's Mishneh Torah in their
//! witnesses — the first printings, the manuscripts and the Geniza fragments — from the synopses of the
//! Friedberg project (FJMS, "הכי גרסינן"), built into the program with permission.
//!
//! **The data.** `packtool garsinan <input> <out.sqlite>` (`build`) turns the synopsis files into one SQLite
//! file: the input is the folder of the Excel files as downloaded from the project (`פרידברג בבלי/NN - מסכת X/
//! סינופסיס X, <daf>.xlsx` with the sheets "סינופסיס מילים" — a word a row, a witness a column — and
//! "סינופסיס שורות" — the same by passages; `פרידברג רמבם/NN - ספר X/N - הלכות Y/סינופסיס בטורים_…, פרק Z.xlsx`
//! — a halacha a row, its whole text in each witness's column —, and a few chapters "בשורות_…" — a unit at a
//! time, a witness a row, a word a column), or the same files dumped as JSON lines
//! (`{"p": path, "s": [{"n": sheet, "r": [[cell, …], …]}]}`, `{"p": path, "d": [paragraph, …]}` for a list of
//! witnesses in Word). Each daf / chapter becomes a `unit`: its witnesses and its passages (`segs`), each
//! passage a table of word places (`rows`) with the word of every witness there — `""` = the witness has no
//! word there, `null` = the witness does not cover this part (a fragment, a lost page). A Bavli daf keeps
//! the project's own alignment of the words; a Rambam halacha is aligned here, every witness to one of the
//! common printings. The lists of witnesses (Word) give the details of a manuscript (`wit.info`).
//!
//! **Comparing.** `garsinan_unit {id, base}` gives a unit with every word of every witness classed against
//! the witness chosen as the base (`classify`): the same, a difference of spelling or abbreviation only
//! (`אמ'` / `אמר`, `בערבי'` / `בערבין`, full or short spelling, `א"ל` / `אמר ליה` …), a different word, a
//! word the base has and the witness lacks, a word the witness adds, a damaged word, or a part the witness
//! does not cover. The window only draws (reader/src/74-garsinan.js).
//!
//! **The file.** It is published apart from the program (`app.json` → `garsinanManifest`,
//! `{version, date?, notes?, file: {url, sha256, size}}`) and downloaded when the tool is first opened
//! into `<data>/garsinan` (`data-<sha256 head>.sqlite`, `installed.json`), checked by its sha256 before it is
//! used, like the Temple model (`mikdash.rs`); `garsinan_import {path}` takes a copy of such a file the user has.

use crate::contract::{lenient, Nothing, OfPath, Untyped};
use crate::hebnum::{gem, ordinal_words, strip_all_marks};
use crate::packget;
use anyhow::{anyhow, bail, Context, Result};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Where the newest version of the data is announced (empty = none published).
pub const MANIFEST: &str = env!("OK_GARSINAN_MANIFEST");
/// The data format; a file of another format is refused.
pub const FORMAT: i64 = 1;

// ================================================================ words

fn final_plain(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        c => c,
    }
}

/// The Hebrew letters of a word (no points, no marks, no final forms).
pub(crate) fn letters(w: &str) -> String {
    strip_all_marks(w).chars().filter(|c| ('א'..='ת').contains(c)).map(final_plain).collect()
}

/// A word of a witness as it is shown: without the direction marks the files carry.
fn shown(w: &str) -> String {
    w.chars().filter(|c| !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}')).collect::<String>().trim().to_string()
}

/// Damaged: letters lost (`..`) or the place only dots.
fn damaged(w: &str) -> bool {
    w.contains("..") || (!w.is_empty() && w.chars().all(|c| matches!(c, '.' | '?' | '*' | ' ' | '\u{200f}')))
}

/// Written short: a geresh (אמ', ר') or gershayim (א"ל).
pub(crate) fn has_geresh(w: &str) -> bool {
    w.contains('\'') || w.contains('׳')
}
pub(crate) fn has_gershayim(w: &str) -> bool {
    w.contains('"') || w.contains('״')
}

/// Spelling only: the same letters but for ו and י inside the word (not the first letter nor the last),
/// ין / ים at the end, א / ה at the end. אליעזר / אלעזר are two names.
pub(crate) fn spelling_only(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    let pair = |x: &str, y: &str| (a == x && b == y) || (a == y && b == x);
    if pair("אליעזר", "אלעזר") {
        return false;
    }
    let core = |s: &str| -> String {
        let c: Vec<char> = s.chars().collect();
        let n = c.len();
        let mut out: Vec<char> = vec![];
        for (i, &ch) in c.iter().enumerate() {
            if i > 0 && i + 1 < n && (ch == 'ו' || ch == 'י') {
                continue;
            }
            out.push(ch);
        }
        // ין / ים, and א / ה at the end
        if let Some(l) = out.last_mut() {
            if *l == 'נ' {
                *l = 'מ';
            } else if *l == 'א' {
                *l = 'ה';
            }
        }
        out.into_iter().collect()
    };
    core(a) == core(b)
}

/// One word against another, both as written: 0 the same, 1 spelling or abbreviation only, 2 different.
fn word_class(base: &str, wit: &str) -> u8 {
    let (a, b) = (letters(base), letters(wit));
    if a == b {
        return 0;
    }
    if a.is_empty() || b.is_empty() {
        return 2;
    }
    // written short with a geresh: what is written is the start of the other word (אמ' / אמר, בערבי' / בערבין)
    let (sa, sb) = (has_geresh(base) && !has_gershayim(base), has_geresh(wit) && !has_gershayim(wit));
    if (sa && b.starts_with(&a) && a.chars().count() >= 1) || (sb && a.starts_with(&b)) {
        return 1;
    }
    if spelling_only(&a, &b) {
        return 1;
    }
    2
}

/// The letters of an acronym (א"ל) match the given words, one or more letters of each word in its order
/// (כנה"ג = כנסת הגדולה, מנ"ל = מנא ליה); a ו may stand for the connecting ו of the next word.
pub(crate) fn acronym_of(acr: &str, words: &[String]) -> bool {
    if !has_gershayim(acr) || words.len() < 2 {
        return false;
    }
    let l: Vec<char> = letters(acr).chars().collect();
    if l.len() < 2 {
        return false;
    }
    let ws: Vec<Vec<char>> = words.iter().map(|w| letters(w).chars().collect()).collect();
    fn go(l: &[char], li: usize, ws: &[Vec<char>], wi: usize, ci: usize) -> bool {
        if li == l.len() {
            // every word must have given at least its first letter
            return wi == ws.len() - 1 && ci > 0 || wi == ws.len();
        }
        if wi >= ws.len() {
            return false;
        }
        let w = &ws[wi];
        if ci < w.len() && w[ci] == l[li] && (go(l, li + 1, ws, wi, ci + 1) || (ci < w.len() && go(l, li + 1, ws, wi + 1, 0))) {
            return true;
        }
        if l[li] == 'ו' && ci == 0 && go(l, li + 1, ws, wi, 0) {
            return true;
        }
        false
    }
    go(&l, 0, &ws, 0, 0)
}

/// The classes of the words of a passage against the base witness, a row of classes for every word place:
/// 0 the same, 1 spelling or abbreviation only, 2 a different word, 3 the base has a word here and the
/// witness none, 4 the witness has a word here and the base none, 5 damaged (letters lost), 6 the witness
/// does not cover this place. The base's own column is 0 (or 6).
pub fn classify(rows: &[Vec<Option<String>>], base: usize) -> Vec<Vec<u8>> {
    let nw = rows.first().map(|r| r.len()).unwrap_or(0);
    let mut out: Vec<Vec<u8>> = rows.iter().map(|r| vec![0u8; r.len()]).collect();
    let cell = |i: usize, j: usize| -> Option<&str> { rows[i].get(j).and_then(|c| c.as_deref()) };
    for j in 0..nw {
        for i in 0..rows.len() {
            let Some(w) = cell(i, j) else {
                out[i][j] = 6;
                continue;
            };
            if j == base {
                continue;
            }
            let b = cell(i, base);
            // a mark with no letters (*, a lone geresh) is not a word
            let mark = |x: String| if letters(&x).is_empty() && !x.contains("..") { String::new() } else { x };
            let (w, b) = (mark(shown(w)), b.map(shown).map(mark));
            out[i][j] = match b {
                // the base does not cover this place: nothing to compare with
                None => 0,
                Some(b) => {
                    if damaged(&w) && !w.is_empty() {
                        5
                    } else if w.is_empty() && b.is_empty() {
                        0
                    } else if w.is_empty() {
                        3
                    } else if b.is_empty() {
                        4
                    } else {
                        word_class(&b, &w)
                    }
                }
            };
        }
        if j == base {
            continue;
        }
        // words lost with the page: the places the witness has no word for, next to a place of dots only
        // (whole words lost), are not covered rather than lacking
        let lost = |i: usize| cell(i, j).map(|w| damaged(w) && letters(w).is_empty()).unwrap_or(false);
        let mut i = 0;
        while i < rows.len() {
            if out[i][j] != 3 {
                i += 1;
                continue;
            }
            let start = i;
            while i < rows.len() && (out[i][j] == 3 || (out[i][j] == 0 && cell(i, j).map(|w| shown(w).is_empty()).unwrap_or(false))) {
                i += 1;
            }
            // skip the places where neither has a word
            let blank = |k: usize| out[k][j] == 0 && cell(k, j).map(|w| shown(w).is_empty()).unwrap_or(false);
            let mut b = start;
            while b > 0 && blank(b - 1) {
                b -= 1;
            }
            let touches = (b > 0 && (lost(b - 1) || out[b - 1][j] == 6)) || (i < rows.len() && (lost(i) || out[i][j] == 6));
            if touches {
                for r in out.iter_mut().take(i).skip(start) {
                    if r[j] == 3 {
                        r[j] = 6;
                    }
                }
            }
        }
        // an acronym against the words of the next places: א"ל here, אמר | ליה in the base
        let mut i = 0;
        while i < rows.len() {
            let (Some(w), Some(b)) = (cell(i, j), cell(i, base)) else {
                i += 1;
                continue;
            };
            let (w, b) = (shown(w), shown(b));
            let mut done = false;
            if out[i][j] == 2 && has_gershayim(&w) {
                // the base's words from here while the witness has no word of its own
                let mut words = vec![b.clone()];
                let mut k = i + 1;
                while k < rows.len() && words.len() < 6 {
                    match (cell(k, j).map(shown), cell(k, base).map(shown)) {
                        (Some(x), Some(y)) if x.is_empty() && !y.is_empty() => {
                            words.push(y);
                            k += 1;
                            if acronym_of(&w, &words) {
                                for r in out.iter_mut().take(k).skip(i) {
                                    r[j] = 1;
                                }
                                done = true;
                                break;
                            }
                        }
                        (Some(x), Some(y)) if x.is_empty() && y.is_empty() => k += 1,
                        _ => break,
                    }
                }
            }
            if !done && out[i][j] == 2 && has_gershayim(&b) {
                // the other way: the base wrote it short, the witness in full over the next places
                let mut words = vec![w.clone()];
                let mut k = i + 1;
                while k < rows.len() && words.len() < 6 {
                    match (cell(k, j).map(shown), cell(k, base).map(shown)) {
                        (Some(x), Some(y)) if !x.is_empty() && y.is_empty() => {
                            words.push(x);
                            k += 1;
                            if acronym_of(&b, &words) {
                                for r in out.iter_mut().take(k).skip(i) {
                                    r[j] = 1;
                                }
                                done = true;
                                break;
                            }
                        }
                        (Some(x), Some(y)) if x.is_empty() && y.is_empty() => k += 1,
                        _ => break,
                    }
                }
            }
            i += 1;
            let _ = done;
        }
    }
    out
}

// ================================================================ building the data file

/// A file of the input: its path inside the folder, and its sheets (xlsx) or its paragraphs (docx).
struct Rec {
    p: String,
    sheets: Vec<(String, Vec<Vec<String>>)>,
    doc: Option<Vec<String>>,
}

fn rows_of(v: &Value) -> Vec<Vec<String>> {
    v.as_array().map(|rs| rs.iter().map(|r| r.as_array().map(|cs| cs.iter().map(|c| c.as_str().unwrap_or("").to_string()).collect()).unwrap_or_default()).collect()).unwrap_or_default()
}

fn docx_paragraphs(buf: &[u8]) -> Result<Vec<String>> {
    let x = crate::booktext::zip_entry(buf, "word/document.xml")?.ok_or_else(|| anyhow!("לא נמצא תוכן במסמך"))?;
    let para = regex::Regex::new(r"(?s)<w:p[ >].*?</w:p>").unwrap();
    let t = regex::Regex::new(r"<w:t(?: [^>]*)?>([^<]*)</w:t>").unwrap();
    Ok(para.find_iter(&x).map(|p| t.captures_iter(p.as_str()).map(|c| quick_xml::escape::unescape(&c[1]).map(|s| s.into_owned()).unwrap_or_else(|_| c[1].to_string())).collect::<String>()).collect())
}

/// Every file of the input, in turn.
fn each_input(input: &Path, f: &mut dyn FnMut(Rec) -> Result<()>) -> Result<()> {
    let skip = |name: &str| name.starts_with("~$") || name.starts_with("קובץ מיוחד");
    if input.is_dir() {
        let mut files: Vec<PathBuf> = walkdir::WalkDir::new(input).into_iter().flatten().filter(|e| e.file_type().is_file()).map(|e| e.into_path()).collect();
        files.sort();
        for path in files {
            let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let rel = path.strip_prefix(input).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            if skip(&name) {
                continue;
            }
            if name.ends_with(".xlsx") {
                let sh = crate::synopsis::read_xlsx(&path.to_string_lossy()).with_context(|| rel.clone())?;
                let sheets = sh.as_array().map(|a| a.iter().map(|s| (s["name"].as_str().unwrap_or("").to_string(), rows_of(&s["rows"]))).collect()).unwrap_or_default();
                f(Rec { p: rel, sheets, doc: None })?;
            } else if name.ends_with(".docx") && name.starts_with("רשימת עדי") {
                let d = docx_paragraphs(&std::fs::read(&path)?).with_context(|| rel.clone())?;
                f(Rec { p: rel, sheets: vec![], doc: Some(d) })?;
            }
        }
        return Ok(());
    }
    use std::io::BufRead;
    let rd = std::io::BufReader::new(std::fs::File::open(input).with_context(|| input.display().to_string())?);
    for line in rd.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let v: Value = serde_json::from_str(&line)?;
        let p = v["p"].as_str().unwrap_or("").to_string();
        let name = p.rsplit('/').next().unwrap_or("").to_string();
        if skip(&name) || v.get("err").is_some() {
            continue;
        }
        if let Some(d) = v.get("d").and_then(|d| d.as_array()) {
            if name.starts_with("רשימת עדי") {
                f(Rec { p, sheets: vec![], doc: Some(d.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect()) })?;
            }
            continue;
        }
        let sheets = v["s"].as_array().map(|a| a.iter().map(|s| (s["n"].as_str().unwrap_or("").to_string(), rows_of(&s["r"]))).collect()).unwrap_or_default();
        f(Rec { p, sheets, doc: None })?;
    }
    Ok(())
}

/// "01 - מסכת ברכות" → (1, "ברכות")
fn numbered(dir: &str) -> (i64, String) {
    match dir.split_once(" - ") {
        Some((n, rest)) if n.trim().chars().all(|c| c.is_ascii_digit()) => (n.trim().parse().unwrap_or(999), rest.trim().to_string()),
        _ => (999, dir.trim().to_string()),
    }
}

fn file_stem(p: &str) -> String {
    let n = p.rsplit('/').next().unwrap_or(p);
    let n = n.strip_suffix(".xlsx").unwrap_or(n);
    // "… (1)": a second download of the same file
    let re = regex::Regex::new(r"\s*\(\d+\)$").unwrap();
    re.replace(n, "").trim().to_string()
}

/// The order of a chapter of the Rambam by its name: the openings first, the closings last.
fn chapter_ord(label: &str) -> i64 {
    let l = label.trim();
    if l.starts_with("פתיחה") || l.starts_with("תחילת") || l.starts_with("הקדמ") || l.starts_with("כותרות") || l.starts_with('[') {
        return 0;
    }
    if l.starts_with("חתימ") {
        return 1000;
    }
    if let Some(rest) = l.strip_prefix("פרק ") {
        let n = ordinal_words(rest);
        if n > 0 {
            return n as i64;
        }
        if let Some(n) = gem(rest) {
            return n as i64;
        }
    }
    500
}

/// One passage while building: its label and its word places (a cell for every witness of the unit).
struct Seg {
    p: String,
    rows: Vec<Vec<Option<String>>>,
}

struct Unit {
    corpus: &'static str,
    book: String,
    book_ord: i64,
    sub: String,
    sub_ord: Option<i64>,
    label: String,
    ord: i64,
    form: &'static str,
    wits: Vec<String>,
    segs: Vec<Seg>,
}

fn clean_cell(s: &str) -> String {
    shown(s)
}

/// A Bavli daf: the word places of the sheet "סינופסיס מילים", in the passages of "סינופסיס שורות".
fn bavli_unit(r: &Rec) -> Option<Unit> {
    let parts: Vec<&str> = r.p.split('/').collect();
    if parts.len() < 3 {
        return None;
    }
    let (book_ord, book) = numbered(parts[1]);
    let book = book.strip_prefix("מסכת ").unwrap_or(&book).to_string();
    let stem = file_stem(&r.p);
    let label = stem.rsplit(", ").next().unwrap_or("").trim().to_string();
    let ord = gem(&label).map(|v| v as i64).unwrap_or(10_000);
    let words = r.sheets.iter().find(|s| s.0.contains("מילים")).or_else(|| r.sheets.first())?;
    let lines = r.sheets.iter().find(|s| s.0.contains("שורות"));
    let hdr = words.1.get(2)?;
    let nw = hdr.len().saturating_sub(1);
    if nw == 0 {
        return None;
    }
    let wits: Vec<String> = hdr[1..].iter().map(|s| clean_cell(s)).collect();
    // the passages of the lines' sheet, the same label twice in a row joined: label → the text of every witness
    let mut lsegs: Vec<(String, Vec<String>)> = vec![];
    if let Some(ls) = lines {
        for row in ls.1.iter().skip(3) {
            if row.is_empty() || row[0].trim().is_empty() {
                continue;
            }
            let texts: Vec<String> = (0..nw).map(|j| row.get(j + 1).map(|s| clean_cell(s)).unwrap_or_default()).collect();
            match lsegs.last_mut() {
                Some(l) if l.0 == row[0] => {
                    for (a, b) in l.1.iter_mut().zip(texts) {
                        if !b.is_empty() {
                            if !a.is_empty() {
                                a.push(' ');
                            }
                            a.push_str(&b);
                        }
                    }
                }
                _ => lsegs.push((row[0].clone(), texts)),
            }
        }
    }
    // the word places, by passage
    let mut segs: Vec<Seg> = vec![];
    let mut raw: Vec<(String, Vec<Vec<String>>)> = vec![];
    for row in words.1.iter().skip(3) {
        if row.is_empty() {
            continue;
        }
        let cells: Vec<String> = (0..nw).map(|j| row.get(j + 1).map(|s| clean_cell(s)).unwrap_or_default()).collect();
        if cells.iter().all(|c| c.is_empty()) {
            continue;
        }
        match raw.last_mut() {
            Some(l) if l.0 == row[0] => l.1.push(cells),
            _ => raw.push((row[0].clone(), vec![cells])),
        }
    }
    let mut li = 0;
    for (label_p, rows) in raw {
        // the same passage in the lines' sheet: which witnesses have it, and whether its start or end is lost
        let mut found: Option<&Vec<String>> = None;
        for (k, l) in lsegs.iter().enumerate().skip(li) {
            if l.0 == label_p {
                found = Some(&l.1);
                li = k + 1;
                break;
            }
        }
        let mut out: Vec<Vec<Option<String>>> = rows.iter().map(|r| r.iter().map(|c| Some(c.clone())).collect()).collect();
        for j in 0..nw {
            let first = rows.iter().position(|r| !r[j].is_empty());
            let last = rows.iter().rposition(|r| !r[j].is_empty());
            let text = found.map(|t| t[j].trim().to_string());
            let lost_start = text.as_deref().map(|t| t.starts_with('.') || t.starts_with('?')).unwrap_or(false);
            let lost_end = text.as_deref().map(|t| t.ends_with('.') || t.ends_with('?')).unwrap_or(false);
            let none = first.is_none() || text.as_deref().map(|t| t.is_empty()).unwrap_or(false);
            for (i, r) in out.iter_mut().enumerate() {
                let gone = none || (lost_start && Some(i) < first) || (lost_end && last.map(|l| i > l).unwrap_or(true));
                if gone {
                    r[j] = None;
                }
            }
        }
        segs.push(Seg { p: label_p, rows: out });
    }
    Some(Unit { corpus: "bavli", book, book_ord, sub: String::new(), sub_ord: Some(0), label, ord, form: "words", wits, segs })
}

/// The words of a text, for aligning: loose letters (ו and י dropped but for the first letter).
fn align_key(w: &str) -> String {
    let l = letters(w);
    let mut it = l.chars();
    match it.next() {
        Some(f) => {
            // the plural's ין / ים alike, and the vowel letters ו / י left out
            let mut k: String = std::iter::once(f).chain(it.filter(|c| *c != 'ו' && *c != 'י')).collect();
            if l.chars().count() > 3 && (l.ends_with("ין") || l.ends_with("ימ") || l.ends_with("ינ")) {
                k.pop();
            }
            k
        }
        None => shown(w),
    }
}

/// The texts of the witnesses of one halacha as word places: every witness aligned to the anchor's words;
/// words a witness adds go into a place of their own after the anchor's word they follow.
fn align_texts(texts: &[Option<Vec<String>>], anchor: usize) -> Vec<Vec<Option<String>>> {
    use similar::{capture_diff_slices, Algorithm, DiffOp};
    let nw = texts.len();
    let a: Vec<String> = texts[anchor].clone().unwrap_or_default();
    let ak: Vec<String> = a.iter().map(|w| align_key(w)).collect();
    let n = a.len();
    // per anchor word: the word of each witness; per gap (before word 0 = 0, after word i = i + 1): the added words
    let mut at: Vec<Vec<String>> = vec![vec![String::new(); nw]; n];
    let mut adds: Vec<Vec<Vec<String>>> = vec![vec![vec![]; nw]; n + 1];
    for j in 0..nw {
        let Some(t) = &texts[j] else { continue };
        if j == anchor {
            for (i, w) in a.iter().enumerate() {
                at[i][j] = w.clone();
            }
            continue;
        }
        let tk: Vec<String> = t.iter().map(|w| align_key(w)).collect();
        // a word left out beside a word put in is one word read otherwise: the diff gives them apart
        let mut ops: Vec<DiffOp> = vec![];
        for op in capture_diff_slices(Algorithm::Myers, &ak, &tk) {
            let merged = match (ops.last(), &op) {
                (Some(&DiffOp::Delete { old_index, old_len, new_index }), &DiffOp::Insert { new_len, .. }) => Some(DiffOp::Replace { old_index, old_len, new_index, new_len }),
                (Some(&DiffOp::Insert { old_index, new_index, new_len }), &DiffOp::Delete { old_len, .. }) => Some(DiffOp::Replace { old_index, old_len, new_index, new_len }),
                _ => None,
            };
            match merged {
                Some(m) => *ops.last_mut().unwrap() = m,
                None => ops.push(op),
            }
        }
        for op in ops {
            match op {
                DiffOp::Equal { old_index, new_index, len } => {
                    for k in 0..len {
                        at[old_index + k][j] = t[new_index + k].clone();
                    }
                }
                DiffOp::Delete { .. } => {}
                DiffOp::Insert { old_index, new_index, new_len } => adds[old_index][j].extend(t[new_index..new_index + new_len].iter().cloned()),
                DiffOp::Replace { old_index, old_len, new_index, new_len } => {
                    let m = old_len.min(new_len);
                    for k in 0..m {
                        at[old_index + k][j] = t[new_index + k].clone();
                    }
                    if new_len > m {
                        adds[old_index + old_len][j].extend(t[new_index + m..new_index + new_len].iter().cloned());
                    }
                }
            }
        }
    }
    let present = |j: usize| texts[j].is_some();
    let mut rows: Vec<Vec<Option<String>>> = vec![];
    let push_adds = |rows: &mut Vec<Vec<Option<String>>>, g: &Vec<Vec<String>>| {
        if g.iter().any(|x| !x.is_empty()) {
            // the longest addition sets how many places: the words of each witness one a place
            let len = g.iter().map(|x| x.len()).max().unwrap_or(0);
            for k in 0..len {
                rows.push((0..nw).map(|j| if present(j) { Some(g[j].get(k).cloned().unwrap_or_default()) } else { None }).collect());
            }
        }
    };
    push_adds(&mut rows, &adds[0]);
    for i in 0..n {
        rows.push((0..nw).map(|j| if present(j) { Some(at[i][j].clone()) } else { None }).collect());
        push_adds(&mut rows, &adds[i + 1]);
    }
    rows
}

/// The witness every halacha is aligned to: one of the common printings when the chapter has it.
fn rambam_anchor(wits: &[String]) -> usize {
    for pref in ["דפוס ורשה-וילנה", "רמב\"ם יד שבתי פרנקל", "רמב\"ם מהדורת הרב קאפח", "רמב\"ם מדויק, הרב שילת", "מפעל משנה תורה"] {
        if let Some(i) = wits.iter().position(|w| w == pref) {
            return i;
        }
    }
    0
}

fn split_words(t: &str) -> Vec<String> {
    t.split_whitespace().map(|w| w.to_string()).collect()
}

/// A chapter of the Rambam "בטורים": a halacha a row, its text in each witness's column.
fn rambam_unit(r: &Rec) -> Option<Unit> {
    let parts: Vec<&str> = r.p.split('/').collect();
    let stem = file_stem(&r.p);
    let (form, name) = if let Some(x) = stem.strip_prefix("סינופסיס בטורים_") {
        ("cols", x)
    } else {
        let x = stem.strip_prefix("סינופסיס בשורות_")?;
        ("rows", x)
    };
    // "רמב_ם, ספר המדע, הלכות יסודי התורה, פרק ראשון"
    let f: Vec<&str> = name.split(", ").collect();
    if f.len() < 4 {
        return None;
    }
    let book = f[1].trim().to_string();
    let sub = f[2].trim().to_string();
    let label = f[3..].join(", ").trim().to_string();
    // the folders' numbers give the order (a file in a folder of its own: only the book's)
    let (mut book_ord, mut sub_ord) = (999, None);
    if parts.len() >= 3 {
        let (n, b) = numbered(parts[1]);
        if b == book || parts[1].contains(&book) {
            book_ord = n;
            if parts.len() >= 4 {
                sub_ord = Some(numbered(parts[2]).0);
            }
        }
    }
    let sheet = r.sheets.first()?;
    let mut segs = vec![];
    let wits: Vec<String>;
    if form == "cols" {
        let hdr = sheet.1.get(2)?;
        let nw = hdr.len().saturating_sub(1);
        if nw == 0 {
            return None;
        }
        wits = hdr[1..].iter().map(|s| clean_cell(s)).collect();
        let anchor = rambam_anchor(&wits);
        for row in sheet.1.iter().skip(3) {
            if row.is_empty() {
                continue;
            }
            let lab = row[0].trim().to_string();
            let texts: Vec<Option<Vec<String>>> = (0..nw)
                .map(|j| {
                    let t = row.get(j + 1).map(|s| clean_cell(s)).unwrap_or_default();
                    if t.is_empty() {
                        return None;
                    }
                    let mut w = split_words(&t);
                    // the halacha's number written at its start (א, *א*, א*)
                    if let Some(first) = w.first() {
                        let f: String = first.chars().filter(|c| *c != '*').collect();
                        if !f.is_empty() && f == lab {
                            w.remove(0);
                        }
                    }
                    Some(w)
                })
                .collect();
            if texts.iter().all(|t| t.is_none()) {
                continue;
            }
            let anchor = if texts[anchor].is_some() { anchor } else { texts.iter().position(|t| t.is_some()).unwrap_or(0) };
            segs.push(Seg { p: lab, rows: align_texts(&texts, anchor) });
        }
    } else {
        // "יחידה מספר: N", then a witness a row, a word a column
        let mut names: Vec<String> = vec![];
        let mut units: Vec<(String, Vec<(String, Vec<String>)>)> = vec![];
        for row in sheet.1.iter().skip(2) {
            let first = row.first().map(|s| s.trim()).unwrap_or("");
            if first.is_empty() {
                continue;
            }
            if let Some(n) = first.strip_prefix("יחידה מספר:") {
                units.push((n.trim().to_string(), vec![]));
                continue;
            }
            let Some(u) = units.last_mut() else { continue };
            let name = clean_cell(first);
            if !names.contains(&name) {
                names.push(name.clone());
            }
            u.1.push((name, row[1..].iter().map(|s| clean_cell(s)).collect()));
        }
        wits = names;
        for (lab, rws) in units {
            let len = rws.iter().map(|r| r.1.len()).max().unwrap_or(0);
            let mut rows = vec![];
            for k in 0..len {
                let cells: Vec<Option<String>> = wits.iter().map(|w| rws.iter().find(|r| &r.0 == w).map(|r| r.1.get(k).cloned().unwrap_or_default())).collect();
                if cells.iter().all(|c| c.as_deref().map(|s| s.is_empty()).unwrap_or(true)) {
                    continue;
                }
                rows.push(cells);
            }
            if !rows.is_empty() {
                segs.push(Seg { p: lab, rows });
            }
        }
    }
    if segs.is_empty() {
        return None;
    }
    let ord = chapter_ord(&label);
    Some(Unit { corpus: "rambam", book, book_ord, sub, sub_ord, label, ord, form: if form == "cols" { "cols" } else { "rows" }, wits, segs })
}

/// The details of the manuscripts in a list of witnesses (Word): a block a witness, between empty paragraphs —
/// "II.1.7 |פירנצה 7|", the kind, ", Florence (National)", "אשכנזי | 1177".
fn witness_blocks(paras: &[String]) -> Vec<(String, String, Value)> {
    let mut out = vec![];
    let mut cur: Vec<String> = vec![];
    let mut flush = |cur: &mut Vec<String>| {
        if cur.len() >= 2 {
            let head = cur[0].clone();
            let (shelf, short) = match (head.find('|'), head.rfind('|')) {
                (Some(a), Some(b)) if b > a => (head[..a].trim().to_string(), head[a + 1..b].trim().to_string()),
                _ => (String::new(), head.trim().to_string()),
            };
            let mut info = json!({ "kind": cur[1].trim() });
            if !shelf.is_empty() {
                info["shelf"] = json!(shelf);
            }
            for l in &cur[2..] {
                let l = l.trim();
                if let Some(x) = l.strip_prefix(',') {
                    info["place"] = json!(x.trim());
                } else if let Some((a, b)) = l.split_once('|') {
                    info["trad"] = json!(a.trim());
                    info["date"] = json!(b.trim());
                } else if !l.is_empty() {
                    info["note"] = json!(l);
                }
            }
            out.push((head.trim().to_string(), short, info));
        }
        cur.clear();
    };
    for p in paras {
        let t = p.trim();
        if t.is_empty() {
            flush(&mut cur);
            continue;
        }
        if t.starts_with("דף ") || t.starts_with("עדי נוסח") || (t.starts_with('(') && t.ends_with(')') && t[1..t.len() - 1].chars().all(|c| c.is_ascii_digit())) {
            continue;
        }
        cur.push(t.to_string());
    }
    flush(&mut cur);
    out
}

const SCHEMA: &str = "
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE wit(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, info TEXT);
CREATE TABLE unit(id INTEGER PRIMARY KEY, corpus TEXT NOT NULL, book TEXT NOT NULL, book_ord INTEGER, sub TEXT NOT NULL,
  sub_ord INTEGER, label TEXT NOT NULL, ord INTEGER, form TEXT, words INTEGER, data BLOB NOT NULL);
";

/// Builds the data file. → `{units, bavli, rambam, witnesses, size}`.
pub fn build(input: &Path, out: &Path, version: &str) -> Result<Value> {
    build_with(input, None, out, version)
}

/// The corpora of the Tannaitic literature in the files of Otzaria's synopsis plugin (data/<letter>/*.js),
/// by their folder's letter: (letter, corpus id, its source).
const EXTRA: [(&str, &str, &str); 6] =
    [("n", "mishnah", "Digital Mishnah"), ("t", "tosefta", "תורת התנאים"), ("k", "mekhilta", "תורת התנאים"), ("s", "sifra", "תורת התנאים"), ("b", "sifrei_bam", "תורת התנאים"), ("d", "sifrei_dev", "תורת התנאים")];

/// The extra corpora's records: (corpus, the file's number, its records), from the plugin's folder or file.
fn extra_inputs(path: &Path) -> Result<Vec<(&'static str, i64, Vec<Value>)>> {
    let mut files: Vec<(String, String)> = vec![]; // (inner path, text)
    if path.is_dir() {
        for (l, _, _) in EXTRA {
            let dir = path.join("data").join(l);
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().map(|x| x == "js").unwrap_or(false) {
                    files.push((format!("data/{l}/{}", e.file_name().to_string_lossy()), std::fs::read_to_string(&p)?));
                }
            }
        }
    } else {
        let mut z = zip::ZipArchive::new(std::fs::File::open(path).with_context(|| format!("לא נפתח {}", path.display()))?)?;
        for i in 0..z.len() {
            let mut f = z.by_index(i)?;
            let name = f.name()?.to_string();
            if EXTRA.iter().any(|(l, _, _)| name.starts_with(&format!("data/{l}/"))) && name.ends_with(".js") {
                let mut t = String::new();
                std::io::Read::read_to_string(&mut f, &mut t)?;
                files.push((name, t));
            }
        }
    }
    files.sort();
    let mut out = vec![];
    for (name, text) in files {
        let l = &name[5..6];
        let Some(&(_, corpus, _)) = EXTRA.iter().find(|x| x.0 == l) else { continue };
        let Some(open) = text.find("SYN_DATA(") else { continue };
        let rest = &text[open + 9..];
        let comma = rest.find(',').ok_or_else(|| anyhow!("{name}: אין נתונים"))?;
        let n: i64 = rest[..comma].trim().parse().unwrap_or(999);
        let body = rest[comma + 1..].trim_end().trim_end_matches(';').trim_end().trim_end_matches(')');
        let recs: Vec<Value> = serde_json::from_str(body).with_context(|| format!("{name}: הנתונים אינם תקינים"))?;
        out.push((corpus, n, recs));
    }
    Ok(out)
}

/// A unit of the extra corpora: the running text of each witness, passage by passage, aligned word by word
/// to the witness that has the most words (as the Rambam's chapters).
fn extra_unit(corpus: &'static str, book_ord: i64, ord: i64, r: &Value) -> Option<Unit> {
    let wits: Vec<(String, String)> = r["witnesses"].as_array()?.iter().map(|w| (w["key"].as_str().unwrap_or("").to_string(), shown(w["name"].as_str().unwrap_or("")))).collect();
    let mut segs = vec![];
    for x in r["units"].as_array()? {
        let texts: Vec<Option<Vec<String>>> = wits.iter().map(|(k, _)| x["cells"][k].as_str().map(split_words).filter(|w| !w.is_empty())).collect();
        if texts.iter().all(|t| t.is_none()) {
            continue;
        }
        let anchor = (0..texts.len()).max_by_key(|&j| (texts[j].as_ref().map(|t| t.len()).unwrap_or(0), std::cmp::Reverse(j))).unwrap_or(0);
        segs.push(Seg { p: x["ref"].as_str().unwrap_or("").to_string(), rows: align_texts(&texts, anchor) });
    }
    if segs.is_empty() {
        return None;
    }
    let mut label = r["chapter"].as_str().unwrap_or("").to_string();
    if let Some(hr) = r["hr"].as_str().filter(|h| !h.is_empty()) {
        label = format!("{label} (עמ' {hr})");
    }
    Some(Unit { corpus, book: r["book"].as_str().unwrap_or("").to_string(), book_ord, sub: String::new(), sub_ord: Some(0), label, ord, form: "cols", wits: wits.into_iter().map(|w| w.1).collect(), segs })
}

/// The data, with the Tannaitic corpora of Otzaria's synopsis plugin too (`extra`, its folder or file).
pub fn build_with(input: &Path, extra: Option<&Path>, out: &Path, version: &str) -> Result<Value> {
    let tmp = out.with_extension("part");
    let _ = std::fs::remove_file(&tmp);
    let mut db = Connection::open(&tmp)?;
    db.execute_batch("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA page_size=8192;")?;
    db.execute_batch(SCHEMA)?;
    let mut wit_ids: HashMap<String, i64> = HashMap::new();
    let mut blocks: Vec<(String, String, Value)> = vec![];
    let mut seen: HashMap<(String, String, String, String), i64> = HashMap::new();
    let (mut nb, mut nr, mut ne) = (0, 0, 0);
    let mut extra_info: HashMap<String, Value> = HashMap::new();
    let mut with_info;
    let tx = db.transaction()?;
    {
        let mut add_wit = tx.prepare("INSERT INTO wit(name) VALUES(?1)")?;
        let mut add_unit = tx.prepare("INSERT INTO unit(corpus, book, book_ord, sub, sub_ord, label, ord, form, words, data) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)")?;
        let mut repl_unit = tx.prepare("UPDATE unit SET form=?2, words=?3, data=?4 WHERE id=?1")?;
        let mut add = |u: Unit| -> Result<()> {
            let mut ids = vec![];
            for w in &u.wits {
                let id = match wit_ids.get(w) {
                    Some(&i) => i,
                    None => {
                        add_wit.execute(params![w])?;
                        let i = tx.last_insert_rowid();
                        wit_ids.insert(w.clone(), i);
                        i
                    }
                };
                ids.push(id);
            }
            let words: usize = u.segs.iter().map(|s| s.rows.len()).sum();
            let segs: Vec<Value> = u.segs.iter().map(|s| json!({ "p": s.p, "r": s.rows })).collect();
            let data = zstd::encode_all(serde_json::to_vec(&json!({ "w": ids, "s": segs }))?.as_slice(), 19)?;
            let key = (u.corpus.to_string(), u.book.clone(), u.sub.clone(), u.label.clone());
            // the same chapter twice (in columns and in rows): the columns win, they keep whole halachot
            if let Some(&id) = seen.get(&key) {
                if u.form == "cols" {
                    repl_unit.execute(params![id, u.form, words as i64, data])?;
                }
                return Ok(());
            }
            add_unit.execute(params![u.corpus, u.book, u.book_ord, u.sub, u.sub_ord, u.label, u.ord, u.form, words as i64, data])?;
            seen.insert(key, tx.last_insert_rowid());
            match u.corpus {
                "bavli" => nb += 1,
                "rambam" => nr += 1,
                _ => ne += 1,
            }
            Ok(())
        };
        each_input(input, &mut |r: Rec| {
            if let Some(d) = &r.doc {
                blocks.extend(witness_blocks(d));
                return Ok(());
            }
            let u = if r.p.starts_with("פרידברג בבלי/") {
                bavli_unit(&r)
            } else if r.p.starts_with("פרידברג רמבם/") {
                rambam_unit(&r)
            } else {
                None
            };
            let Some(u) = u else { return Ok(()) };
            add(u)
        })?;
        if let Some(extra) = extra {
            for (corpus, n, recs) in extra_inputs(extra)? {
                for (k, r) in recs.iter().enumerate() {
                    if let Some(u) = extra_unit(corpus, n, k as i64, r) {
                        for w in &u.wits {
                            let note = r["witnesses"].as_array().and_then(|l| l.iter().find(|x| shown(x["name"].as_str().unwrap_or("")) == *w)).and_then(|x| x["fullName"].as_str()).unwrap_or("");
                            if !note.is_empty() && note != w {
                                extra_info.entry(w.clone()).or_insert_with(|| json!({ "note": note }));
                            }
                        }
                        add(u)?;
                    }
                }
            }
        }
    }
    // the order of a book or of hilchot known only from another of its files
    tx.execute_batch(
        "UPDATE unit SET book_ord=(SELECT MIN(u.book_ord) FROM unit u WHERE u.corpus=unit.corpus AND u.book=unit.book AND u.book_ord<999) WHERE book_ord>=999 AND EXISTS(SELECT 1 FROM unit u WHERE u.corpus=unit.corpus AND u.book=unit.book AND u.book_ord<999);
         UPDATE unit SET sub_ord=(SELECT MIN(u.sub_ord) FROM unit u WHERE u.corpus=unit.corpus AND u.book=unit.book AND u.sub=unit.sub AND u.sub_ord IS NOT NULL) WHERE sub_ord IS NULL;
         UPDATE unit SET sub_ord=999 WHERE sub_ord IS NULL;",
    )?;
    // the details of the manuscripts: a list's witness is a column's name, or the end of it ("CUL: T-S NS 329.509")
    {
        let mut set = tx.prepare("UPDATE wit SET info=?2 WHERE id=?1")?;
        with_info = 0;
        for (name, id) in &wit_ids {
            let b = blocks.iter().find(|b| &b.1 == name).or_else(|| blocks.iter().find(|b| b.0.len() > 4 && name.ends_with(b.0.as_str()))).or_else(|| blocks.iter().find(|b| b.1.len() > 4 && name.ends_with(b.1.as_str())));
            if let Some(b) = b {
                set.execute(params![id, b.2.to_string()])?;
                with_info += 1;
            } else if let Some(i) = extra_info.get(name) {
                set.execute(params![id, i.to_string()])?;
                with_info += 1;
            }
        }
    }
    for (k, v) in [("kind", "garsinan".to_string()), ("format", FORMAT.to_string()), ("version", version.to_string()), ("source", "FJMS – פרויקט הכי גרסינן של קרן פרידברג".to_string())] {
        tx.execute("INSERT INTO meta(k, v) VALUES(?1, ?2)", params![k, v])?;
    }
    tx.commit()?;
    db.execute_batch("CREATE INDEX unit_place ON unit(corpus, book_ord, sub_ord, ord); VACUUM;")?;
    drop(db);
    std::fs::rename(&tmp, out)?;
    let size = std::fs::metadata(out).map(|m| m.len()).unwrap_or(0);
    Ok(json!({ "units": nb + nr + ne, "bavli": nb, "rambam": nr, "extra": ne, "witnesses": wit_ids.len(), "with_info": with_info, "size": size }))
}

// ================================================================ the installed file

pub fn root(data_dir: &Path) -> PathBuf {
    data_dir.join("garsinan")
}

fn installed_path(data_dir: &Path) -> PathBuf {
    root(data_dir).join("installed.json")
}

fn installed(data_dir: &Path) -> Option<Value> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(installed_path(data_dir)).ok()?).ok()?;
    let f = root(data_dir).join(v.get("name")?.as_str()?);
    f.is_file().then(|| {
        let mut v = v;
        v["path"] = json!(f.to_string_lossy());
        v
    })
}

/// The open data file (one, kept open between calls).
static DB: Mutex<Option<(PathBuf, Connection)>> = Mutex::new(None);

fn with_db<T>(data_dir: &Path, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
    let inst = installed(data_dir).ok_or_else(|| anyhow!("נתוני הנוסחאות עוד לא הורדו"))?;
    let path = PathBuf::from(inst["path"].as_str().unwrap_or(""));
    let mut g = DB.lock();
    if g.as_ref().map(|(p, _)| p != &path).unwrap_or(true) {
        let c = Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        *g = Some((path, c));
    }
    f(&g.as_ref().unwrap().1)
}

// ================================================================ sigla

/// The short sign (siglum) of every witness, the same in every unit of the data: the printings and the
/// editions by a fixed table, a whole manuscript by its city's letters and its number (מ95 = מינכן 95),
/// and the fragments numbered in the data's order: ג12 a Geniza fragment, כ3 one from a binding, ק7 another.
#[rustfmt::skip] // a table laid out by hand
const SIG_FIXED: &[(&str, &str)] = &[
    ("וילנא", "וי"), ("שונצינו (רמ\"ד - רמ”ט)", "דש"), ("ונציה (ר\"פ - רפ”ג)", "דו"), ("פארה (רנ\"ז בערך)", "דפא"),
    ("פארה? (לפני רנ\"ח)", "דפא2"), ("ואד אלחגארה (ר\"מ בערך)", "דוא"), ("איטליה (רמ\"ט - רנ\"ח)", "דאי"),
    ("פיזרו (רס\"ט - רע”ו)", "דפז"), ("קושטא (רס\"ה - רס\"ט)", "דקו"), ("פס (רע\"ו - רפ\"ב)", "דפס"),
    ("ברקו (רנ\"ח - רנ\"ט)", "דבר"), ("טולידו? (ר\"מ - ר\"ן)", "דטו"),
    ("דפוס רומי ר\"מ", "דר"), ("דפוס קושטא רס\"ט", "דק"), ("דפוס וינציה ש\"י-שי\"א", "דו1"), ("דפוס וינציה של\"ד", "דו2"),
    ("דפוס ורשה-וילנה", "ור"), ("מפעל משנה תורה", "ממ\"ת"), ("רמב\"ם יד שבתי פרנקל", "פרנקל"),
    ("רמב\"ם מדויק, הרב שילת", "שילת"), ("רמב\"ם מהדורת הרב קאפח", "קאפח"),
    ("ששון-לונצר", "שש"), ("יד הרב הרצוג", "הר"), ("אסקוריאל", "אס"), ("נירנברג (פפנהיים)", "נר"),
    ("קרמונה", "קרמ"), ("פרידברג", "פרד"), ("קרלסרוהה רוכלין 2", "קר2"),
];
/// A whole manuscript: its city (as the data name it) → letters, before its number.
#[rustfmt::skip] // a table laid out by hand
const SIG_CITY: &[(&str, &str)] = &[
    ("פירנצה", "פ"), ("מינכן", "מ"), ("אוקספורד", "א"), ("פריס", "פר"), ("וטיקן", "ות"), ("אנלאו", "אנ"),
    ("קולומביה", "קו"), ("ביהמ\"ל", "בה"), ("הספריה הבריטית", "ל"), ("גטינגן", "גט"), ("המבורג", "ה"),
    ("אראס", "אר"), ("פירקוביץ", "פי"), ("כי\"ח", "כח"),
];

fn is_geniza(name: &str, kind: &str) -> bool {
    kind.contains("גניזה") || ["CUL:", "Lewis", "BL:", "Oxford:", "JTS: ENA", "St. Peterburg", "Manchester", "AIU", "Mosseri", "HUC", "Cambridge", "Paris: AIU", "Budapest, MTA: Kaufmann"].iter().any(|p| name.starts_with(p))
}

/// id → siglum, for all the witnesses of the data (`wit` rows in id order).
pub fn sigla_of(rows: &[(i64, String, String)]) -> HashMap<i64, String> {
    let mut out = HashMap::new();
    let (mut g, mut b, mut k) = (0, 0, 0);
    let mut used: std::collections::HashSet<String> = Default::default();
    for (id, name, kind) in rows {
        let fixed = SIG_FIXED.iter().find(|(n, _)| n == name).map(|(_, s)| s.to_string());
        let city = || {
            SIG_CITY.iter().find(|(c, _)| name.starts_with(&format!("{c} "))).map(|(c, l)| {
                // the number, with a letter after it (וטיקן 109 א → ות109א); a range keeps its first number
                let rest: String = name[c.len()..]
                    .trim()
                    .split(['–', '-'])
                    .next()
                    .unwrap_or("")
                    .chars()
                    .filter_map(|ch| match ch {
                        'a' | 'A' => Some('א'),
                        'b' | 'B' => Some('ב'),
                        _ if ch.is_ascii_digit() || ('\u{05d0}'..='\u{05ea}').contains(&ch) => Some(ch),
                        _ => None,
                    })
                    .collect();
                format!("{l}{rest}")
            })
        };
        let whole = kind.contains("שלמים") || kind.contains("מהדורות") || kind.contains("דפוסים");
        let sig = match fixed.or_else(|| if whole || !is_geniza(name, kind) { city() } else { None }) {
            Some(s) => s,
            None if is_geniza(name, kind) => {
                g += 1;
                format!("ג{g}")
            }
            None if kind.contains("כריכות") => {
                b += 1;
                format!("כ{b}")
            }
            None => {
                k += 1;
                format!("ק{k}")
            }
        };
        // two witnesses never share a sign
        let mut s = sig.clone();
        let mut n = 2;
        while !used.insert(s.clone()) {
            s = format!("{sig}~{n}");
            n += 1;
        }
        out.insert(*id, s);
    }
    out
}

static SIG: Mutex<Option<(PathBuf, std::sync::Arc<HashMap<i64, String>>)>> = Mutex::new(None);

fn sigla(data_dir: &Path, c: &Connection) -> Result<std::sync::Arc<HashMap<i64, String>>> {
    let path = PathBuf::from(installed(data_dir).and_then(|i| i["path"].as_str().map(String::from)).unwrap_or_default());
    let mut g = SIG.lock();
    if let Some((p, m)) = g.as_ref() {
        if p == &path {
            return Ok(m.clone());
        }
    }
    let mut st = c.prepare("SELECT id, name, info FROM wit ORDER BY id")?;
    let rows: Vec<(i64, String, String)> = st
        .query_map([], |r| {
            let info: Option<String> = r.get(2)?;
            let kind = info.and_then(|i| serde_json::from_str::<Value>(&i).ok()).and_then(|v| v["kind"].as_str().map(String::from)).unwrap_or_default();
            Ok((r.get(0)?, r.get(1)?, kind))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let m = std::sync::Arc::new(sigla_of(&rows));
    *g = Some((path, m.clone()));
    Ok(m)
}

/// Checks that a file is a data file of this tool, of a format this version reads. → its version.
fn check_file(path: &Path) -> Result<String> {
    let c = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| anyhow!("הקובץ אינו קובץ נתוני נוסחאות"))?;
    let get = |k: &str| -> Option<String> { c.query_row("SELECT v FROM meta WHERE k=?1", [k], |r| r.get(0)).optional().ok().flatten() };
    if get("kind").as_deref() != Some("garsinan") {
        bail!("הקובץ אינו קובץ נתוני נוסחאות");
    }
    let f: i64 = get("format").and_then(|v| v.parse().ok()).unwrap_or(0);
    if f > FORMAT {
        bail!("קובץ הנתונים חדש מגרסה זו של התוכנה: יש לעדכן את התוכנה");
    }
    Ok(get("version").unwrap_or_default())
}

struct Pending {
    job: u64,
    manifest: Value,
    name: String,
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static LAST_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn record(data_dir: &Path, name: &str, rec: Value) -> Result<()> {
    let tmp = installed_path(data_dir).with_extension("json.part");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&rec)?)?;
    std::fs::rename(&tmp, installed_path(data_dir))?;
    *LAST_ERROR.lock() = None;
    // the older files (one still open is closed first; one Windows still holds goes at the next time)
    {
        let mut g = DB.lock();
        if g.as_ref().map(|(p, _)| !p.ends_with(name)).unwrap_or(false) {
            *g = None;
        }
    }
    if let Ok(rd) = std::fs::read_dir(root(data_dir)) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("data-") && n != name {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    Ok(())
}

fn status(data_dir: &Path) -> Result<Value> {
    let mut busy = Value::Null;
    let mut g = PENDING.lock();
    if let Some(p) = g.as_ref() {
        let st = packget::status(p.job)?;
        match st.state.as_str() {
            // the manifest gives the size when the server does not: the window always has a whole to fill
            "running" => {
                let total = Some(st.total).filter(|t| *t > 0).or_else(|| p.manifest["file"]["size"].as_u64()).unwrap_or(0);
                busy = json!({ "done": st.done, "total": total })
            }
            "ok" => {
                let p = g.take().unwrap();
                let f = root(data_dir).join(&p.name);
                match check_file(&f) {
                    Ok(_) => {
                        let m = &p.manifest;
                        record(data_dir, &p.name, json!({ "name": p.name, "version": m["version"], "date": m["date"], "notes": m["notes"], "sha256": m["file"]["sha256"], "size": m["file"]["size"] }))?;
                    }
                    Err(e) => {
                        *LAST_ERROR.lock() = Some(format!("{e:#}"));
                        let _ = std::fs::remove_file(f);
                    }
                }
            }
            _ => {
                let p = g.take().unwrap();
                *LAST_ERROR.lock() = st.error.or_else(|| Some("ההורדה נעצרה".into()));
                let _ = std::fs::remove_file(root(data_dir).join(&p.name));
            }
        }
    }
    drop(g);
    Ok(json!({ "installed": installed(data_dir), "busy": busy, "error": *LAST_ERROR.lock(), "manifest": MANIFEST }))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GarsinanCheckArgs"))]
pub(crate) struct CheckArgs {
    /// another manifest (for testing); the program's own when none or empty
    #[cfg_attr(test, ts(optional = nullable))]
    url: Option<String>,
}

fn check(data_dir: &Path, a: &CheckArgs) -> Result<Value> {
    if PENDING.lock().is_some() {
        return status(data_dir);
    }
    let url = a.url.as_deref().filter(|u| !u.is_empty()).unwrap_or(MANIFEST);
    if url.is_empty() {
        return Err(anyhow!("נתוני הנוסחאות עוד לא פורסמו"));
    }
    let m = match packget::get_json(url, None) {
        Ok(m) => m,
        Err(e) => {
            *LAST_ERROR.lock() = Some(format!("{e:#}"));
            return Err(e);
        }
    };
    let f = &m["file"];
    let sha = f["sha256"].as_str().ok_or_else(|| anyhow!("קובץ העדכונים של הנתונים אינו תקין"))?.to_lowercase();
    let have = installed(data_dir);
    if have.as_ref().and_then(|h| h["sha256"].as_str()).map(|s| s.eq_ignore_ascii_case(&sha)).unwrap_or(false) {
        *LAST_ERROR.lock() = None;
        let mut st = status(data_dir)?;
        st["update"] = json!(false);
        st["latest"] = m["version"].clone();
        return Ok(st);
    }
    let name = format!("data-{}.sqlite", &sha[..sha.len().min(12)]);
    let out = root(data_dir).join(&name);
    std::fs::create_dir_all(root(data_dir))?;
    let _ = std::fs::remove_file(&out);
    // the file in parts when the manifest lists them, else its one address
    let parts = match f.get("parts").filter(|p| p.is_array()) {
        Some(ps) => Some(serde_json::from_value::<Vec<packget::Part>>(ps.clone()).map_err(|_| anyhow!("חסרה כתובת של חלק מהקובץ"))?),
        None => None,
    };
    let url = if parts.is_none() { f["url"].as_str().map(str::to_string) } else { None };
    let req = packget::Download { url, parts, sha256: sha.clone(), size: f["size"].as_u64().unwrap_or(0), out: Some(out.to_string_lossy().into_owned()), ..Default::default() };
    let job = packget::start(req)?.job;
    *PENDING.lock() = Some(Pending { job, manifest: m.clone(), name });
    let mut st = status(data_dir)?;
    st["update"] = json!(true);
    st["latest"] = m["version"].clone();
    Ok(st)
}

/// A data file the user has (`{path}`): copied into the program's folder (the user's file is only read).
fn import(data_dir: &Path, a: &OfPath) -> Result<Value> {
    let src = PathBuf::from(&a.path);
    let version = check_file(&src)?;
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    std::io::copy(&mut std::fs::File::open(&src)?, &mut h)?;
    let sha: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    std::fs::create_dir_all(root(data_dir))?;
    let name = format!("data-{}.sqlite", &sha[..12]);
    let dst = root(data_dir).join(&name);
    if !dst.is_file() {
        let part = dst.with_extension("part");
        std::fs::copy(&src, &part)?;
        std::fs::rename(&part, &dst)?;
    }
    let size = std::fs::metadata(&dst).map(|m| m.len()).unwrap_or(0);
    record(data_dir, &name, json!({ "name": name, "version": version, "sha256": sha, "size": size, "imported": true }))?;
    status(data_dir)
}

// ================================================================ reading

/// The list of the books: `{version, bavli: [{n, u: [[id, label], …]}], rambam: [{n, s: [{n, u}]}]}`.
fn toc(data_dir: &Path) -> Result<Value> {
    with_db(data_dir, |c| {
        let version: String = c.query_row("SELECT v FROM meta WHERE k='version'", [], |r| r.get(0)).optional()?.unwrap_or_default();
        let mut st = c.prepare("SELECT id, corpus, book, sub, label FROM unit ORDER BY corpus, book_ord, book, sub_ord, sub, ord, label")?;
        // the Rambam: book → hilchot → chapter; every other corpus: book (a tractate, a parasha …) → unit
        let mut out = serde_json::Map::new();
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)))?;
        for row in rows {
            let (id, corpus, book, sub, label) = row?;
            let tree = corpus == "rambam";
            let list = out.entry(corpus).or_insert_with(|| json!([])).as_array_mut().unwrap();
            if list.last().map(|b| b["n"] != json!(book)).unwrap_or(true) {
                list.push(if tree { json!({ "n": book, "s": [] }) } else { json!({ "n": book, "u": [] }) });
            }
            let b = list.last_mut().unwrap();
            if !tree {
                b["u"].as_array_mut().unwrap().push(json!([id, label]));
            } else {
                let s = b["s"].as_array_mut().unwrap();
                if s.last().map(|x| x["n"] != json!(sub)).unwrap_or(true) {
                    s.push(json!({ "n": sub, "u": [] }));
                }
                s.last_mut().unwrap()["u"].as_array_mut().unwrap().push(json!([id, label]));
            }
        }
        let corpora: Vec<String> = out.keys().cloned().collect();
        for k in ["bavli", "rambam"] {
            out.entry(k).or_insert_with(|| json!([]));
        }
        out.insert("version".into(), json!(version));
        out.insert("corpora".into(), json!(corpora));
        Ok(Value::Object(out))
    })
}

/// The unit before or after, in the order of the list.
fn neighbour(c: &Connection, corpus: &str, key: (i64, String, i64, String, i64, String), after: bool) -> Result<Value> {
    let (bo, b, so, s, o, l) = key;
    let sql = if after {
        "SELECT id, book, sub, label FROM unit WHERE corpus=?1 AND (book_ord, book, sub_ord, sub, ord, label) > (?2, ?3, ?4, ?5, ?6, ?7) ORDER BY book_ord, book, sub_ord, sub, ord, label LIMIT 1"
    } else {
        "SELECT id, book, sub, label FROM unit WHERE corpus=?1 AND (book_ord, book, sub_ord, sub, ord, label) < (?2, ?3, ?4, ?5, ?6, ?7) ORDER BY book_ord DESC, book DESC, sub_ord DESC, sub DESC, ord DESC, label DESC LIMIT 1"
    };
    Ok(c.query_row(sql, params![corpus, bo, b, so, s, o, l], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "book": r.get::<_, String>(1)?, "sub": r.get::<_, String>(2)?, "label": r.get::<_, String>(3)? }))).optional()?.unwrap_or(Value::Null))
}

/// One unit, its words classed against the base: `{id, corpus, book, sub, label, form, prev, next,
/// wits: [{n, s (siglum), info}], base, segs: [{p, r: [[word | null, …]], c: [[class, …]]}]}`. `base` = a witness's
/// name (the first of `bases` the unit has, else the first witness).
fn unit(data_dir: &Path, a: &UnitArgs) -> Result<Value> {
    let id = a.id.ok_or_else(|| anyhow!("חסר מספר"))?;
    with_db(data_dir, |c| {
        let (corpus, book, book_ord, sub, sub_ord, label, ord, form, data): (String, String, i64, String, i64, String, i64, String, Vec<u8>) = c
            .query_row("SELECT corpus, book, book_ord, sub, sub_ord, label, ord, form, data FROM unit WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)))
            .optional()?
            .ok_or_else(|| anyhow!("אין יחידה כזו"))?;
        let d: Value = serde_json::from_slice(&zstd::decode_all(data.as_slice())?)?;
        let ids: Vec<i64> = serde_json::from_value(d["w"].clone())?;
        let sig = sigla(data_dir, c)?;
        let mut wits = vec![];
        for wid in &ids {
            let (n, info): (String, Option<String>) = c.query_row("SELECT name, info FROM wit WHERE id=?1", [wid], |r| Ok((r.get(0)?, r.get(1)?)))?;
            wits.push(json!({ "n": n, "s": sig.get(wid), "info": info.and_then(|i| serde_json::from_str::<Value>(&i).ok()) }));
        }
        let names: Vec<&str> = wits.iter().map(|w| w["n"].as_str().unwrap_or("")).collect();
        let mut bases: Vec<String> = vec![];
        bases.extend(a.base.clone());
        bases.extend(a.bases.iter().flatten().cloned());
        let base = pick_base(&names, &bases);
        let mut segs = vec![];
        for s in d["s"].as_array().cloned().unwrap_or_default() {
            let rows: Vec<Vec<Option<String>>> = serde_json::from_value(s["r"].clone())?;
            let cls = classify(&rows, base);
            let app = apparatus(&rows, &cls, base);
            segs.push(json!({ "p": s["p"], "r": rows, "c": cls, "a": app }));
        }
        let key = (book_ord, book.clone(), sub_ord, sub.clone(), ord, label.clone());
        let prev = neighbour(c, &corpus, key.clone(), false)?;
        let next = neighbour(c, &corpus, key, true)?;
        Ok(json!({ "id": id, "corpus": corpus, "book": book, "sub": sub, "label": label, "form": form, "prev": prev, "next": next, "wits": wits, "base": base, "segs": segs }))
    })
}

/// The base among a unit's witnesses: the first of `wanted` it has, else the usual printing or edition, else
/// the first.
fn pick_base(names: &[&str], wanted: &[String]) -> usize {
    const USUAL: [&str; 4] = ["וילנא", "דפוס ורשה-וילנה", "רמב\"ם יד שבתי פרנקל", "רמב\"ם מהדורת הרב קאפח"];
    wanted.iter().map(|s| s.as_str()).chain(USUAL).find_map(|b| names.iter().position(|n| *n == b)).unwrap_or(0)
}

/// The apparatus of a passage, as in a critical edition: every run of places where a witness reads
/// otherwise than the base, the witnesses that read alike together:
/// `[[from, to, lemma, [[text, kind, minor, [witness, …]], …]], …]` (places `from..to` of the passage;
/// kind 0 another reading, 1 lacking, 2 added — the lemma is then the base's word before it; minor = 1
/// when it is spelling or abbreviation only). Damaged and lost places are not readings.
pub fn apparatus(rows: &[Vec<Option<String>>], cls: &[Vec<u8>], base: usize) -> Value {
    let n = rows.len();
    let nw = rows.first().map(|r| r.len()).unwrap_or(0);
    let word = |i: usize, j: usize| rows[i].get(j).and_then(|c| c.as_deref()).map(shown);
    // (from, to, text) → (minor, witnesses)
    let mut found: Vec<((usize, usize, String), (bool, Vec<usize>))> = vec![];
    let mut at: HashMap<(usize, usize, String), usize> = HashMap::new();
    for j in (0..nw).filter(|&j| j != base) {
        let mut run: Option<(usize, usize, bool, Vec<String>)> = None;
        let mut flush = |run: &mut Option<(usize, usize, bool, Vec<String>)>| {
            if let Some((from, last, minor, words)) = run.take() {
                let key = (from, last + 1, words.join(" "));
                match at.get(&key) {
                    Some(&k) => {
                        found[k].1 .0 &= minor;
                        found[k].1 .1.push(j);
                    }
                    None => {
                        at.insert(key.clone(), found.len());
                        found.push((key, (minor, vec![j])));
                    }
                }
            }
        };
        for i in 0..=n {
            let c = if i < n { cls[i].get(j).copied().unwrap_or(6) } else { 0 };
            // a place neither has a word for (another witness adds there) neither starts nor ends a run
            if i < n && c == 0 && word(i, base).map(|b| b.is_empty()).unwrap_or(false) {
                continue;
            }
            if i < n && (1..=4).contains(&c) {
                // spelling apart from real readings, so the spelling alone can be left out
                if run.as_ref().map(|r| r.2 != (c == 1)).unwrap_or(false) {
                    flush(&mut run);
                }
                let r = run.get_or_insert((i, i, c == 1, vec![]));
                r.1 = i;
                if let Some(w) = word(i, j).filter(|w| !w.is_empty()) {
                    r.3.push(w);
                }
                continue;
            }
            flush(&mut run);
        }
    }
    let mut by_range: Vec<((usize, usize), Vec<Value>)> = vec![];
    found.sort_by(|a, b| (a.0 .0, a.0 .1).cmp(&(b.0 .0, b.0 .1)).then(b.1 .1.len().cmp(&a.1 .1.len())));
    for ((from, to, text), (minor, wits)) in found {
        let lemma: Vec<String> = (from..to).filter_map(|i| word(i, base)).filter(|w| !w.is_empty()).collect();
        let kind = if text.is_empty() {
            1
        } else if lemma.is_empty() {
            2
        } else {
            0
        };
        let v = json!([text, kind, minor as u8, wits]);
        match by_range.last_mut() {
            Some((r, list)) if *r == (from, to) => list.push(v),
            _ => by_range.push(((from, to), vec![v])),
        }
    }
    let base_words_before = |i: usize| (0..i).rev().filter_map(|k| word(k, base)).find(|w| !w.is_empty()).unwrap_or_default();
    Value::Array(
        by_range
            .into_iter()
            .map(|((from, to), vars)| {
                let lemma: Vec<String> = (from..to).filter_map(|i| word(i, base)).filter(|w| !w.is_empty()).collect();
                let lemma = if lemma.is_empty() { base_words_before(from) } else { lemma.join(" ") };
                json!([from, to, lemma, vars])
            })
            .collect(),
    )
}

// ================================================================ search

/// A witness's words of a passage for searching: the letters of each word that has any, with its place.
fn seq_of(rows: &[Vec<Option<String>>], j: usize) -> (String, Vec<(usize, usize)>) {
    let mut text = String::new();
    let mut at = vec![]; // (start in text, place)
    for (i, r) in rows.iter().enumerate() {
        let Some(w) = r.get(j).and_then(|c| c.as_deref()) else { continue };
        let l = letters(w);
        if l.is_empty() {
            continue;
        }
        if !text.is_empty() {
            text.push(' ');
        }
        at.push((text.len(), i));
        text.push_str(&l);
    }
    (text, at)
}

/// Where the words `q` (letters, one space between) are in a witness's words: the places of each finding.
fn find_in(text: &str, at: &[(usize, usize)], q: &str) -> Vec<Vec<usize>> {
    let mut out = vec![];
    let mut from = 0;
    while let Some(k) = text[from..].find(q) {
        let (s, e) = (from + k, from + k + q.len());
        let first = at.partition_point(|x| x.0 <= s).saturating_sub(1);
        let last = at.partition_point(|x| x.0 < e).saturating_sub(1);
        out.push((first..=last).map(|x| at[x].1).collect());
        from = e;
    }
    out
}

/// A search of the witnesses' words. In one unit (`id`): `{pos: [[passage, place, witness], …]}`, every
/// word found. Else in the units of a corpus (`corpus`, optionally `book`), about 250 ms at a time from
/// `from`: `{hits: [{id, book, sub, label, wits: [names], s: words around it, b: the base has it}], next,
/// total}` (`next` null at the end). The words are compared by their letters only (no marks, no finals),
/// and a word may be a part of one (as in the synopses themselves).
fn search(data_dir: &Path, a: &SearchArgs) -> Result<Value> {
    let q = a.q.as_deref().unwrap_or("").split_whitespace().map(letters).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    if q.is_empty() {
        bail!("אין מה לחפש");
    }
    let bases = a.bases.clone().unwrap_or_default();
    with_db(data_dir, |c| {
        let names_of = |ids: &[i64]| -> Result<Vec<String>> { ids.iter().map(|wid| Ok(c.query_row("SELECT name FROM wit WHERE id=?1", [wid], |r| r.get::<_, String>(0))?)).collect() };
        let load = |data: Vec<u8>| -> Result<(Vec<i64>, Vec<Vec<Vec<Option<String>>>>)> {
            #[derive(serde::Deserialize)]
            struct Seg {
                r: Vec<Vec<Option<String>>>,
            }
            #[derive(serde::Deserialize)]
            struct D {
                w: Vec<i64>,
                s: Vec<Seg>,
            }
            let d: D = serde_json::from_slice(&zstd::decode_all(data.as_slice())?)?;
            Ok((d.w, d.s.into_iter().map(|s| s.r).collect()))
        };
        if let Some(id) = a.id {
            let data: Vec<u8> = c.query_row("SELECT data FROM unit WHERE id=?1", [id], |r| r.get(0)).optional()?.ok_or_else(|| anyhow!("אין יחידה כזו"))?;
            let (w, segs) = load(data)?;
            let mut pos = vec![];
            for (si, rows) in segs.iter().enumerate() {
                for j in 0..w.len() {
                    let (text, at) = seq_of(rows, j);
                    for f in find_in(&text, &at, &q) {
                        pos.extend(f.into_iter().map(|i| json!([si, i, j])));
                    }
                }
            }
            return Ok(json!({ "pos": pos }));
        }
        let corpus = a.corpus.as_deref().unwrap_or("bavli");
        let book = a.book.as_deref().unwrap_or("");
        let from = a.from.unwrap_or(0) as usize;
        let mut st = c.prepare("SELECT id FROM unit WHERE corpus=?1 AND (?2='' OR book=?2) ORDER BY book_ord, book, sub_ord, sub, ord, label")?;
        let ids: Vec<i64> = st.query_map(params![corpus, book], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        // the units are read from the file in turn and searched side by side, a batch at a time
        let one = |book: String, sub: String, label: String, id: i64, w: Vec<i64>, names: Vec<String>, segs: Vec<Vec<Vec<Option<String>>>>| -> Option<Value> {
            let base = pick_base(&names.iter().map(|s| s.as_str()).collect::<Vec<_>>(), &bases);
            let mut wits = vec![false; w.len()];
            let mut snippet: Option<(usize, String)> = None; // (witness, words)
            for rows in &segs {
                for (j, has) in wits.iter_mut().enumerate() {
                    let (text, at) = seq_of(rows, j);
                    let f = find_in(&text, &at, &q);
                    let Some(first) = f.first() else { continue };
                    *has = true;
                    // the words around the first finding, of the base if it has them
                    if snippet.as_ref().map(|s| s.0 != base && j == base).unwrap_or(true) {
                        let places: Vec<usize> = at.iter().map(|x| x.1).collect();
                        let k0 = places.iter().position(|&p| p == first[0]).unwrap_or(0);
                        let k1 = places.iter().position(|&p| p == *first.last().unwrap()).unwrap_or(k0);
                        let w = |p: usize| rows[p][j].as_deref().map(shown).unwrap_or_default();
                        let before: Vec<String> = places[k0.saturating_sub(6)..k0].iter().map(|&p| w(p)).collect();
                        let hit: Vec<String> = places[k0..=k1].iter().map(|&p| w(p)).collect();
                        let after: Vec<String> = places[(k1 + 1).min(places.len())..(k1 + 7).min(places.len())].iter().map(|&p| w(p)).collect();
                        snippet = Some((j, format!("{} «{}» {}", before.join(" "), hit.join(" "), after.join(" ")).trim().to_string()));
                    }
                }
            }
            if !wits.iter().any(|&x| x) {
                return None;
            }
            let found: Vec<&String> = names.iter().zip(&wits).filter(|x| *x.1).map(|x| x.0).collect();
            Some(json!({ "id": id, "book": book, "sub": sub, "label": label, "wits": found, "s": snippet.map(|s| s.1).unwrap_or_default(), "b": wits.get(base).copied().unwrap_or(false) }))
        };
        let t0 = std::time::Instant::now();
        let mut hits = vec![];
        let mut k = from;
        while k < ids.len() && t0.elapsed().as_millis() < 250 {
            let mut batch = vec![];
            for &id in ids.iter().skip(k).take(48) {
                let (book, sub, label, data): (String, String, String, Vec<u8>) = c.query_row("SELECT book, sub, label, data FROM unit WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
                batch.push((id, book, sub, label, data));
            }
            k += batch.len();
            use rayon::prelude::*;
            let loaded: Vec<_> = batch.into_par_iter().map(|(id, book, sub, label, data)| load(data).map(|(w, segs)| (id, book, sub, label, w, segs))).collect::<Result<_>>()?;
            let named: Vec<_> = loaded.into_iter().map(|(id, book, sub, label, w, segs)| Ok((id, book, sub, label, names_of(&w)?, w, segs))).collect::<Result<_>>()?;
            hits.extend(named.into_par_iter().filter_map(|(id, book, sub, label, names, w, segs)| one(book, sub, label, id, w, names, segs)).collect::<Vec<_>>());
        }
        Ok(json!({ "hits": hits, "next": if k < ids.len() { json!(k) } else { Value::Null }, "total": ids.len() }))
    })
}

/// A unit saved as an Excel file (`path`), as the window shows it: the witnesses of `order` that are not
/// `hidden`, against the base of `bases`; `minor` = spelling differences left out of the apparatus. Three
/// sheets: the apparatus, the words of every witness place by place (a colour for each kind of difference)
/// and the witnesses' details.
fn export(data_dir: &Path, a: &ExportArgs) -> Result<Value> {
    use rust_xlsxwriter::{Color, Format, FormatBorder, Workbook};
    let path = Some(a.path.as_str()).filter(|p| !p.is_empty()).ok_or_else(|| anyhow!("חסר שם קובץ"))?;
    let u = unit(data_dir, &a.unit)?;
    let (hidden, order) = (a.hidden.clone().unwrap_or_default(), a.order.clone().unwrap_or_default());
    let hide_minor = a.minor.unwrap_or(true);
    let wits = u["wits"].as_array().cloned().unwrap_or_default();
    let names: Vec<String> = wits.iter().map(|w| w["n"].as_str().unwrap_or("").to_string()).collect();
    let base = u["base"].as_u64().unwrap_or(0) as usize;
    let mut cols: Vec<usize> = (0..names.len()).filter(|&j| j == base || !hidden.contains(&names[j])).collect();
    cols.sort_by_key(|&j| (j != base, order.iter().position(|n| *n == names[j]).unwrap_or(usize::MAX), j));
    let title = [u["book"].as_str(), u["sub"].as_str(), u["label"].as_str()].iter().flatten().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(" ");

    let mut wb = Workbook::new();
    let bold = Format::new().set_bold();
    let wrap = Format::new().set_text_wrap();
    let fill = |c: u32| Format::new().set_background_color(Color::RGB(c)).set_border(FormatBorder::Thin).set_border_color(Color::RGB(0xdddddd));
    let kinds = [fill(0xffffff), fill(0xfff4c2), fill(0xf8c9c4), fill(0xe2e2e2), fill(0xcdebd3), fill(0xf2f2f2), fill(0xffffff)];
    let kind_names = ["", "כתיב או קיצור", "נוסח אחר", "חסר", "נוסף", "פגום", ""];

    // the apparatus
    let ws = wb.add_worksheet();
    ws.set_name("חילופי נוסח")?;
    ws.set_right_to_left(true);
    ws.write_string_with_format(0, 0, &title, &bold)?;
    for (i, h) in ["מקום", "נוסח הבסיס", "חילוף", "בעדים"].iter().enumerate() {
        ws.write_string_with_format(1, i as u16, *h, &bold)?;
    }
    let mut row = 2u32;
    for seg in u["segs"].as_array().cloned().unwrap_or_default() {
        let place = seg["p"].as_str().unwrap_or("").to_string();
        for e in seg["a"].as_array().cloned().unwrap_or_default() {
            let lemma = e[2].as_str().unwrap_or("");
            for v in e[3].as_array().cloned().unwrap_or_default() {
                let ws_of: Vec<String> = v[3].as_array().cloned().unwrap_or_default().iter().filter_map(|x| x.as_u64()).map(|j| j as usize).filter(|j| cols.contains(j)).map(|j| names[j].clone()).collect();
                if ws_of.is_empty() || (hide_minor && v[2].as_u64() == Some(1)) {
                    continue;
                }
                let text = match v[1].as_u64() {
                    Some(1) => "חסר".to_string(),
                    Some(2) => format!("נוסף אחריו: {}", v[0].as_str().unwrap_or("")),
                    _ => v[0].as_str().unwrap_or("").to_string(),
                };
                ws.write_string(row, 0, &place)?;
                ws.write_string(row, 1, lemma)?;
                ws.write_string(row, 2, &text)?;
                ws.write_string_with_format(row, 3, ws_of.join(", "), &wrap)?;
                row += 1;
            }
        }
    }
    ws.set_column_width(0, 14)?;
    ws.set_column_width(1, 30)?;
    ws.set_column_width(2, 30)?;
    ws.set_column_width(3, 60)?;

    // the words, place by place
    let ws = wb.add_worksheet();
    ws.set_name("מילים")?;
    ws.set_right_to_left(true);
    ws.write_string_with_format(0, 0, &title, &bold)?;
    ws.write_string_with_format(1, 0, "מקום", &bold)?;
    for (k, &j) in cols.iter().enumerate() {
        ws.write_string_with_format(1, (k + 1) as u16, &names[j], &bold)?;
        ws.set_column_width((k + 1) as u16, 14)?;
    }
    let mut row = 2u32;
    for seg in u["segs"].as_array().cloned().unwrap_or_default() {
        let place = seg["p"].as_str().unwrap_or("");
        let (r, c) = (seg["r"].as_array().cloned().unwrap_or_default(), seg["c"].as_array().cloned().unwrap_or_default());
        for (i, words) in r.iter().enumerate() {
            if cols.iter().all(|&j| words[j].as_str().map(|w| shown(w).is_empty()).unwrap_or(true)) {
                continue;
            }
            ws.write_string(row, 0, place)?;
            for (k, &j) in cols.iter().enumerate() {
                let mut cl = c[i][j].as_u64().unwrap_or(0) as usize;
                if cl == 1 && hide_minor {
                    cl = 0;
                }
                let w = words[j].as_str().map(shown).unwrap_or_default();
                let text = if cl == 3 { "—".to_string() } else { w };
                ws.write_string_with_format(row, (k + 1) as u16, &text, &kinds[cl.min(6)])?;
            }
            row += 1;
        }
    }
    ws.set_freeze_panes(2, 1)?;
    let legend = row + 1;
    for (k, n) in kind_names.iter().enumerate().filter(|x| !x.1.is_empty()) {
        ws.write_string_with_format(legend + k as u32, 1, *n, &kinds[k])?;
    }

    // the witnesses
    let ws = wb.add_worksheet();
    ws.set_name("עדי הנוסח")?;
    ws.set_right_to_left(true);
    for (i, h) in ["עד", "סוג", "מספר", "ספרייה", "מסורת", "זמן"].iter().enumerate() {
        ws.write_string_with_format(0, i as u16, *h, &bold)?;
    }
    for (k, &j) in cols.iter().enumerate() {
        let info = &wits[j]["info"];
        ws.write_string((k + 1) as u32, 0, &names[j])?;
        for (i, f) in ["kind", "shelf", "place", "trad", "date"].iter().enumerate() {
            ws.write_string((k + 1) as u32, (i + 1) as u16, info[*f].as_str().unwrap_or(""))?;
        }
    }
    ws.set_column_width(0, 30)?;
    ws.set_column_width(3, 30)?;
    wb.save(path).with_context(|| format!("לא ניתן לשמור את {path}"))?;
    Ok(json!({ "rows": row }))
}

/// A unit by its place: `{corpus, book, sub?, label}` (a daf as a number or in letters; the names loosely)
/// → `{id}` or null.
fn find(data_dir: &Path, a: &FindArgs) -> Result<Value> {
    let s = |x: &Option<String>| x.as_deref().unwrap_or("").trim().to_string();
    let corpus = s(&a.corpus);
    let key = |x: &str| letters(x.strip_prefix("מסכת ").unwrap_or(x));
    let (book, sub) = (key(&s(&a.book)), key(&s(&a.sub)));
    let label = s(&a.label);
    let want_daf = a.daf.or_else(|| gem(&label).map(|v| v as i64));
    with_db(data_dir, |c| {
        let mut st = c.prepare("SELECT id, book, sub, label, ord FROM unit WHERE corpus=?1 ORDER BY book_ord, sub_ord, ord")?;
        let rows = st.query_map([&corpus], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?)))?;
        let mut first_of_book = None;
        for row in rows {
            let (id, b, su, l, o) = row?;
            // the book may be left out (a chapter of the Rambam named by its hilchot alone); the hilchot's
            // name may come with the book's ("רמב"ם הלכות …")
            let sub_ok = sub.is_empty() || key(&su) == sub || (key(&su).len() > 6 && sub.contains(&key(&su)));
            if (!book.is_empty() && key(&b) != book) || !sub_ok {
                continue;
            }
            first_of_book.get_or_insert(id);
            let hit = match want_daf {
                Some(n) if corpus == "bavli" => o == n,
                Some(n) => o == n || chapter_ord(&l) == n,
                None => letters(&l) == letters(&label),
            };
            if hit {
                return Ok(json!({ "id": id }));
            }
        }
        Ok(match (first_of_book, a.near.unwrap_or(false)) {
            (Some(id), true) => json!({ "id": id, "near": true }),
            _ => Value::Null,
        })
    })
}

// ================================================================ the commands
// (`contract::TABLE` names each; they need only the folder of the program's data. The answers are still trees
// of values, described where each is built.)

/// A unit and the base its witnesses are classed against.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GarsinanUnitArgs"))]
pub(crate) struct UnitArgs {
    /// the unit's number (it may come from a tab's address: what is no number is "none")
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(type = "number"))]
    id: Option<i64>,
    /// witnesses' names: the first of them the unit has is its base (`base` before `bases`)
    #[cfg_attr(test, ts(optional = nullable))]
    base: Option<String>,
    /// (the user's choices, as the settings keep them)
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    bases: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GarsinanSearchArgs"))]
pub(crate) struct SearchArgs {
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    /// in this unit only; else in the units of `corpus` (the Bavli when none), of `book` only when it is named,
    /// from the unit numbered `from` in their order
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<i64>,
    #[cfg_attr(test, ts(optional = nullable))]
    corpus: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    book: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<u64>,
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    bases: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GarsinanExportArgs"))]
pub(crate) struct ExportArgs {
    #[serde(flatten)]
    unit: UnitArgs,
    /// the Excel file to write
    path: String,
    /// the witnesses hidden, the witnesses' order, spelling differences left out (so when none is said):
    /// the user's choices, as the settings keep them
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    hidden: Option<Vec<String>>,
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    order: Option<Vec<String>>,
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    minor: Option<bool>,
}

/// A unit by its place.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GarsinanPlace"))]
pub(crate) struct FindArgs {
    #[cfg_attr(test, ts(optional = nullable))]
    corpus: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    book: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    sub: Option<String>,
    /// the daf or the chapter in letters or words, or `daf`, its number (read from the book's own heading)
    #[cfg_attr(test, ts(optional = nullable))]
    label: Option<String>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    daf: Option<i64>,
    /// when the place is not there, the first unit of its book
    #[cfg_attr(test, ts(optional = nullable))]
    near: Option<bool>,
}

pub(crate) fn garsinan_status(data_dir: &Path, _: Nothing) -> Result<Untyped> {
    status(data_dir).map(Untyped)
}
pub(crate) fn garsinan_check(data_dir: &Path, a: CheckArgs) -> Result<Untyped> {
    check(data_dir, &a).map(Untyped)
}
pub(crate) fn garsinan_import(data_dir: &Path, a: OfPath) -> Result<Untyped> {
    import(data_dir, &a).map(Untyped)
}
/// Removes the data: only the program's own folder of them.
pub(crate) fn garsinan_remove(data_dir: &Path, _: Nothing) -> Result<()> {
    if let Some(p) = PENDING.lock().take() {
        packget::stop(p.job);
    }
    *DB.lock() = None;
    let _ = std::fs::remove_dir_all(root(data_dir));
    *LAST_ERROR.lock() = None;
    Ok(())
}
pub(crate) fn garsinan_toc(data_dir: &Path, _: Nothing) -> Result<Untyped> {
    toc(data_dir).map(Untyped)
}
pub(crate) fn garsinan_unit(data_dir: &Path, a: UnitArgs) -> Result<Untyped> {
    unit(data_dir, &a).map(Untyped)
}
pub(crate) fn garsinan_find(data_dir: &Path, a: FindArgs) -> Result<Untyped> {
    find(data_dir, &a).map(Untyped)
}
pub(crate) fn garsinan_search(data_dir: &Path, a: SearchArgs) -> Result<Untyped> {
    search(data_dir, &a).map(Untyped)
}
pub(crate) fn garsinan_export(data_dir: &Path, a: ExportArgs) -> Result<Untyped> {
    export(data_dir, &a).map(Untyped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::args;

    #[test]
    fn sigla_are_short_and_unique() {
        let w = |i: i64, n: &str, k: &str| (i, n.to_string(), k.to_string());
        let m = sigla_of(&[
            w(1, "וילנא", "מהדורות"),
            w(2, "מינכן 95", "כתבי יד \"שלמים\""),
            w(3, "וטיקן 109 א", "כתבי יד \"שלמים\""),
            w(4, "CUL: T-S F 1(1).65", "גניזה"),
            w(5, "JTS: ENA 2068/16", ""),
            w(6, "Bologna, AS: Fr. ebr. 5", "כריכות"),
            w(7, "Graz, U: Cod. 608", "קטעים אחרים"),
            w(8, "קולומביה 294–295", "כתבי יד \"שלמים\""),
            w(9, "Erlangen: 1270.1", ""),
        ]);
        let g = |i: i64| m[&i].as_str();
        assert_eq!([g(1), g(2), g(3), g(4), g(5), g(6), g(7), g(8), g(9)], ["וי", "מ95", "ות109א", "ג1", "ג2", "כ1", "ק1", "קו294", "ק2"]);
    }

    fn row(v: &[&str]) -> Vec<Option<String>> {
        v.iter().map(|s| if *s == "-" { None } else { Some(s.to_string()) }).collect()
    }

    #[test]
    fn classes_of_words() {
        // base, a printing, a manuscript, a fragment
        let rows = vec![
            row(&["אמר", "אמ'", "א\"ל", "-"]),
            row(&["ליה", "ליה", "", "-"]),
            row(&["רבי", "ר'", "רבי", "ר..."]),
            row(&["אליעזר", "אלעזר", "אליעזר", "אליעזר"]),
            row(&["", "", "הכי", ""]),
            row(&["בערבין", "בערבי'", "בערבים", "בערבין"]),
            row(&["עמוד", "עמד", "", "עמוד"]),
        ];
        let c = classify(&rows, 0);
        let col = |j: usize| c.iter().map(|r| r[j]).collect::<Vec<_>>();
        assert_eq!(col(0), vec![0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(col(1), vec![1, 0, 1, 2, 0, 1, 1]);
        // א"ל stands for אמר ליה; הכי is added; עמוד is lacking
        assert_eq!(col(2), vec![1, 1, 0, 0, 4, 1, 3]);
        assert_eq!(col(3), vec![6, 6, 5, 0, 0, 0, 0]);
        // the other way round: the base is the manuscript
        let c = classify(&rows, 2);
        assert_eq!(c[0][0], 1);
        assert_eq!(c[1][0], 1);
        assert_eq!(c[4][0], 3);
    }

    #[test]
    fn acronyms() {
        let w = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(acronym_of("א\"ל", &w(&["אמר", "ליה"])));
        assert!(acronym_of("כנה\"ג", &w(&["כנסת", "הגדולה"])));
        assert!(acronym_of("מנ\"ל", &w(&["מנא", "ליה"])));
        assert!(acronym_of("ת\"ש", &w(&["תא", "שמע"])));
        assert!(!acronym_of("א\"ל", &w(&["אמר", "רבא"])));
        assert!(!acronym_of("אמר", &w(&["אמר", "ליה"])));
    }

    fn jsonl(lines: &[Value]) -> tempfile::NamedTempFile {
        let mut f = tempfile::Builder::new().suffix(".jsonl").tempfile().unwrap();
        use std::io::Write;
        for l in lines {
            writeln!(f, "{}", l).unwrap();
        }
        f
    }

    /// A small input in the form of the project's files.
    pub fn sample_input() -> Vec<Value> {
        let hdr = json!(["", "וילנא", "מינכן 95", "CUL: T-S F 1(1).65"]);
        vec![
            json!({ "p": "פרידברג בבלי/01 - מסכת ברכות/סינופסיס ברכות, ב.xlsx", "s": [
                { "n": "סינופסיס מילים", "r": [["בבלי, ברכות, ב"], ["©"], hdr,
                    ["ע\"א 1 - 14", "מאימתי", "מאמתי", ""],
                    ["ע\"א 1 - 14", "קורין", "קורין", "קורין"],
                    ["ע\"א 1 - 14", "את", "", "את"],
                    ["ע\"א 1 - 14", "שמע", "שמע", ""],
                    ["ע\"א 15", "גמ'", "גמרא", ""]] },
                { "n": "סינופסיס שורות", "r": [["בבלי, ברכות, ב"], ["©"], hdr,
                    ["ע\"א 1 - 14", "מאימתי קורין את שמע", "מאמתי קורין שמע", "..קורין את.."],
                    ["ע\"א 15", "גמ'", "גמרא", ""]] }] }),
            json!({ "p": "פרידברג בבלי/01 - מסכת ברכות/סינופסיס ברכות, ג.xlsx", "s": [
                { "n": "סינופסיס מילים", "r": [["בבלי, ברכות, ג"], ["©"], ["", "וילנא", "מינכן 95"], ["ע\"א 1", "תנא", "תאנא"]] },
                { "n": "סינופסיס שורות", "r": [["בבלי, ברכות, ג"], ["©"], ["", "וילנא", "מינכן 95"], ["ע\"א 1", "תנא", "תאנא"]] }] }),
            json!({ "p": "פרידברג בבלי/01 - מסכת ברכות/רשימת עדי הנוסח.docx", "d": ["דף ב':", "עדי נוסח למקטע זה ", "(3)", "", " ", "וילנא", "מהדורות", " ", "Cod. hebr. 95 |מינכן 95|", "כתבי יד \"שלמים\"", ", Munich (State)", "אשכנזי | 1342", " ", "T-S F 1(1).65", "גניזה", ", Cambridge (CUL)", " "] }),
            json!({ "p": "פרידברג רמבם/01 - ספר המדע/1 - הלכות יסודי התורה/סינופסיס בטורים_רמב_ם, ספר המדע, הלכות יסודי התורה, פרק שני.xlsx", "s": [
                { "n": "x", "r": [["רמב_ם"], ["©"], ["", "דפוס רומי ר\"מ", "רמב\"ם יד שבתי פרנקל", "JTS: X"],
                    ["א", "האל הזה הנכבד", "א האל הזה הנכבד והנורא", ""],
                    ["ב", "ומה היא הדרך", "*ב* ומה היא הדרך לאהבתו", "ומה הדרך"]] }] }),
            json!({ "p": "פרידברג רמבם/01 - ספר המדע/1 - הלכות יסודי התורה/סינופסיס בטורים_רמב_ם, ספר המדע, הלכות יסודי התורה, פרק ראשון.xlsx", "s": [
                { "n": "x", "r": [["רמב_ם"], ["©"], ["", "דפוס רומי ר\"מ", "רמב\"ם יד שבתי פרנקל"], ["א", "יסוד היסודות", "יסוד היסודות"]] }] }),
            json!({ "p": "פרידברג רמבם/פרקים בודדים/סינופסיס בשורות_רמב_ם, ספר המדע, הלכות דעות, פרק ששי.xlsx", "s": [
                { "n": "x", "r": [["רמב_ם"], ["©"], [], ["יחידה מספר: 1"], ["דפוס רומי ר\"מ", "דרך", "בריאתו"], ["JTS: X", "דרך", "בריאתו", "של"], [], ["יחידה מספר: 2"], ["דפוס רומי ר\"מ", "לפיכך"]] }] }),
        ]
    }

    #[test]
    fn builds_and_reads() {
        let input = jsonl(&sample_input());
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("g.sqlite");
        let st = build(input.path(), &out, "1").unwrap();
        assert_eq!(st["bavli"], 2);
        assert_eq!(st["rambam"], 3);
        // installed by hand
        let data = d.path().join("data");
        let r = import(&data, &args(json!({ "path": out.to_string_lossy() }))).unwrap();
        assert_eq!(r["installed"]["version"], "1");
        let t = toc(&data).unwrap();
        assert_eq!(t["bavli"][0]["n"], "ברכות");
        assert_eq!(t["bavli"][0]["u"][0][1], "ב");
        assert_eq!(t["rambam"][0]["n"], "ספר המדע");
        // the chapters in their order, and the hilchot of a file outside the folders after the others
        assert_eq!(t["rambam"][0]["s"][0]["n"], "הלכות יסודי התורה");
        assert_eq!(t["rambam"][0]["s"][0]["u"][0][1], "פרק ראשון");
        assert_eq!(t["rambam"][0]["s"][0]["u"][1][1], "פרק שני");
        assert_eq!(t["rambam"][0]["s"][1]["n"], "הלכות דעות");

        let id = t["bavli"][0]["u"][0][0].as_i64().unwrap();
        let u = unit(&data, &args(json!({ "id": id }))).unwrap();
        assert_eq!(u["wits"][0]["n"], "וילנא");
        assert_eq!(u["wits"][1]["info"]["trad"], "אשכנזי");
        assert_eq!(u["wits"][2]["info"]["kind"], "גניזה");
        assert_eq!(u["base"], 0);
        let s0 = &u["segs"][0];
        assert_eq!(s0["p"], "ע\"א 1 - 14");
        // the fragment: its start and end are lost, so the places before and after its words are not covered
        assert_eq!(s0["r"][0][2], Value::Null);
        assert_eq!(s0["r"][3][2], Value::Null);
        assert_eq!(s0["c"][2][1], 3);
        assert_eq!(s0["c"][0][1], 1);
        // a passage the fragment lacks altogether
        assert_eq!(u["segs"][1]["r"][0][2], Value::Null);
        assert_eq!(u["segs"][1]["c"][0][1], 1);
        assert!(u["prev"].is_null());
        assert_eq!(u["next"]["label"], "ג");
        // another base
        let u2 = unit(&data, &args(json!({ "id": id, "base": "מינכן 95" }))).unwrap();
        assert_eq!(u2["base"], 1);

        // a Rambam chapter: aligned to Frankel, the halacha's number dropped, added words in places of their own
        let f = find(&data, &args(json!({ "corpus": "rambam", "book": "ספר המדע", "sub": "הלכות יסודי התורה", "label": "פרק שני" }))).unwrap();
        let u = unit(&data, &args(json!({ "id": f["id"] }))).unwrap();
        assert_eq!(u["wits"][u["base"].as_u64().unwrap() as usize]["n"], "רמב\"ם יד שבתי פרנקל");
        let s = &u["segs"][0];
        let words = |j: usize| s["r"].as_array().unwrap().iter().map(|r| r[j].as_str().unwrap_or("-").to_string()).collect::<Vec<_>>();
        assert_eq!(words(1), vec!["האל", "הזה", "הנכבד", "והנורא"]);
        assert_eq!(words(0), vec!["האל", "הזה", "הנכבד", ""]);
        assert_eq!(s["c"][3][0], 3);
        assert_eq!(s["r"][0][2], Value::Null);
        assert_eq!(u["segs"][1]["r"].as_array().unwrap().len(), 4);
        // the chapter in rows
        let f = find(&data, &args(json!({ "corpus": "rambam", "book": "ספר המדע", "sub": "הלכות דעות", "label": "פרק ששי" }))).unwrap();
        let u = unit(&data, &args(json!({ "id": f["id"] }))).unwrap();
        assert_eq!(u["form"], "rows");
        assert_eq!(u["segs"][0]["r"][2][1], "של");
        assert_eq!(u["segs"][1]["r"][0][1], Value::Null);
        // a daf by number
        let f2 = find(&data, &args(json!({ "corpus": "rambam", "sub": "רמב\"ם הלכות דעות", "daf": 6 }))).unwrap();
        assert_eq!(f2["id"], f["id"]);
        let f = find(&data, &args(json!({ "corpus": "bavli", "book": "מסכת ברכות", "daf": 3 }))).unwrap();
        assert!(f["id"].as_i64().is_some());
        garsinan_remove(&data, Nothing {}).unwrap();
        assert!(!root(&data).exists());
    }

    #[test]
    fn apparatus_groups_witnesses() {
        // base, two witnesses that read alike, one that lacks, one that adds
        let rows = vec![row(&["אמר", "אמר", "אמר", "אמר", "אמר"]), row(&["רבי", "ר'", "ר'", "", "רבי"]), row(&["", "", "", "", "יוחנן"]), row(&["שמעון", "שמעון", "שמעון", "שמעון", "שמעון"])];
        let cls = classify(&rows, 0);
        let a = apparatus(&rows, &cls, 0);
        let a = a.as_array().unwrap();
        assert_eq!(a.len(), 2, "{a:?}");
        // רבי: ר' (spelling only) in 1 and 2, lacking in 3
        assert_eq!(a[0][2], json!("רבי"));
        let vars = a[0][3].as_array().unwrap();
        assert_eq!(vars[0], json!(["ר'", 0, 1, [1, 2]]));
        assert_eq!(vars[1], json!(["", 1, 0, [3]]));
        // יוחנן added after רבי
        assert_eq!(a[1][2], json!("רבי"));
        assert_eq!(a[1][3][0], json!(["יוחנן", 2, 0, [4]]));
    }

    #[test]
    fn aligns_a_word_read_otherwise() {
        let t = |s: &str| Some(split_words(s));
        let rows = align_texts(&[t("משעה שהכהנים נכנסים לאכל"), t("משעה שהכהנים נכנסין לאכול"), t("משעה שהכוהנים באים לאכל")], 0);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[2], vec![Some("נכנסים".into()), Some("נכנסין".into()), Some("באים".into())]);
    }

    #[test]
    fn searches_and_builds_the_extra_corpora() {
        let dir = std::env::temp_dir().join(format!("ok-garsinan-extra-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("plugin/data/n")).unwrap();
        let rec = json!([{ "book": "ברכות", "chapter": "פרק א", "witnesses": [{ "key": "w1", "name": "קאופמן", "fullName": "כתב יד קאופמן, בודפשט" }, { "key": "w2", "name": "פרמה" }],
            "units": [{ "ref": "משנה א", "cells": { "w1": "מאמתי קורין את שמע בערבים", "w2": "מאימתי קורין את שמע בערבין" } }] }]);
        std::fs::write(dir.join("plugin/data/n/n01.js"), format!("window.SYN_DATA(1,{rec});")).unwrap();
        std::fs::write(dir.join("in.jsonl"), "").unwrap();
        let out = dir.join("g.sqlite");
        let r = build_with(&dir.join("in.jsonl"), Some(&dir.join("plugin")), &out, "1").unwrap();
        assert_eq!(r["extra"], json!(1));
        let data = dir.join("data");
        import(&data, &args(json!({ "path": out.to_string_lossy() }))).unwrap();
        let t = toc(&data).unwrap();
        assert_eq!(t["corpora"], json!(["mishnah"]));
        let id = t["mishnah"][0]["u"][0][0].as_i64().unwrap();
        let u = unit(&data, &args(json!({ "id": id }))).unwrap();
        assert_eq!(u["wits"][0]["info"]["note"], json!("כתב יד קאופמן, בודפשט"));
        // spelling only: מאימתי, בערבין
        assert!(u["segs"][0]["a"].as_array().unwrap().iter().all(|e| e[3][0][2] == json!(1)));
        let f = search(&data, &args(json!({ "q": "קורין את", "corpus": "mishnah" }))).unwrap();
        assert_eq!(f["hits"][0]["wits"], json!(["קאופמן", "פרמה"]));
        assert_eq!(f["hits"][0]["s"], json!("מאמתי «קורין את» שמע בערבים"));
        let p = search(&data, &args(json!({ "q": "בערבים", "id": id }))).unwrap();
        assert_eq!(p["pos"], json!([[0, 4, 0]]));
        let x = dir.join("out.xlsx");
        export(&data, &args(json!({ "id": id, "path": x.to_string_lossy() }))).unwrap();
        assert!(std::fs::metadata(&x).unwrap().len() > 1000);
        garsinan_remove(&data, Nothing {}).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
