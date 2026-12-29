//! What MAM keeps beside the bare text of the Bible, put into our verses (the owner's decisions of Dec
//! 2026, after the audit of our Bible's text): MAM's notes on the text (`נוסח`) as the
//! reader's footnotes, the readings of the Torah (`מ:עלייה`) as a mark at the verse's start and as the
//! book's other division of the weekly portions, the poetic lines (`ר1`–`ר3`) as marks where a line
//! breaks, and the vocal shewa and the strong dagesh (שווא נע, דגש חזק) — MAM's rules with its
//! sidecar of the atoms that differ from them, made from Al-Hatorah's edition with their agreement,
//! and the owner's own choices where he took Al-Hatorah's reading (`mam_sds_choices.json`).
//!
//! The text itself stays MAM-simple's, as `mam.rs` writes it: these are read from MAM-parsed plus
//! (`MAM-parsed/plus`) and the sidecar (`Sheva-dagesh-sidecar`) of the same MAM-basics, and put in by
//! the letters — plus's letters of a verse are matched to the letters of our verse, so a mark lands on
//! the very word whatever the markup around it. What does not match is left out and counted, never put
//! elsewhere. Everything added is markup the reader can hide: the footnotes, `span.mam-aliyah` and
//! `span.mam-r1`…`mam-r3` carry no text of their own (the reading's words are in `data-a`), and `span.sn` /
//! `span.dh` wrap one letter with its marks — so the search, the copy and the comparison of texts see the
//! verse as before.

use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

/// The marks that belong to a letter (points and cantillation), as against the signs between words.
fn is_mark(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05C7}' | '\u{FB1E}' | '\u{034F}') && !matches!(c, '\u{05BE}' | '\u{05C0}' | '\u{05C3}' | '\u{05C6}')
}

fn is_letter(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c)
}

const SHEVA: char = '\u{05B0}';
const DOT: char = '\u{05BC}';
const VARIKA: char = '\u{FB1E}';
/// In the sidecar's forms: a vocal shewa, a strong dagesh.
const V_SHEVA: char = '\u{05C8}';
const H_DAGESH: char = '\u{05C9}';

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// One note of the text: the letters of the verse it is on (`from..to`), its text.
#[derive(Debug)]
struct Note {
    from: usize,
    to: usize,
    text: String,
}

/// A verse of plus read in the order of its text: its letters, where each letter came from (the path of
/// its string in the verse and its place there, as the sidecar names an atom), its notes, its line
/// breaks and its reading.
#[derive(Default, Debug)]
struct Flat {
    letters: Vec<char>,
    at: HashMap<(String, usize), usize>,
    notes: Vec<Note>,
    breaks: Vec<(usize, u8)>,
    aliyah: Option<Value>,
    unknown: Vec<String>,
}

impl Flat {
    fn walk(&mut self, x: &Value, path: &mut Vec<Value>) {
        match x {
            Value::String(s) => {
                if s == "__" {
                    return;
                }
                let key = Value::Array(path.clone()).to_string();
                for (k, c) in s.chars().enumerate() {
                    if is_letter(c) {
                        self.at.insert((key.clone(), k), self.letters.len());
                        self.letters.push(c);
                    }
                }
            }
            Value::Array(a) => {
                for (i, y) in a.iter().enumerate() {
                    path.push(json!(i));
                    self.walk(y, path);
                    path.pop();
                }
            }
            Value::Object(o) => {
                let Some(n) = o.get("tmpl_name").and_then(|n| n.as_str()) else { return };
                let p = o.get("tmpl_params").cloned().unwrap_or(Value::Null);
                let mut sub = |me: &mut Flat, k: &str| {
                    if let Some(v) = p.get(k) {
                        path.push(json!("tmpl_params"));
                        path.push(json!(k));
                        me.walk(v, path);
                        path.pop();
                        path.pop();
                    }
                };
                match n {
                    "נוסח" | "מ:הערה-2" => {
                        let from = self.letters.len();
                        sub(self, "1");
                        let text = note_text(&p["2"]);
                        if !text.is_empty() {
                            self.notes.push(Note { from, to: self.letters.len(), text });
                        }
                    }
                    // a new line (Wikisource's templates): ר1 indented, ר2 indented twice, ר3 at the line's start; ר0
                    // and ר4 are only a space, which the text has
                    "ר1" | "ר2" | "ר3" => self.breaks.push((self.letters.len(), n.as_bytes()[n.len() - 1] - b'0')),
                    "מ:פסוק" => {
                        if let Some(a) = p.get("עלייה").and_then(|a| a.get("tmpl_params")) {
                            self.aliyah = Some(a.clone());
                        }
                    }
                    "כו״ק" | "מ:כו״ק מיוחד" => {
                        sub(self, "1");
                        sub(self, "2");
                    }
                    // the qere shown first: as MAM-simple has it
                    "קו״כ" => {
                        sub(self, "2");
                        sub(self, "1");
                    }
                    // a word with its accent's stress helper, a qamats read either way, a ketiv pointed: the
                    // text has one form, the sidecar may name the other, which has the very same letters
                    "מ:דחי" | "מ:צינור" | "מ:קמץ" => {
                        let (main, other) = if n == "מ:קמץ" { ("ד", "ס") } else { ("1", "2") };
                        let from = self.letters.len();
                        sub(self, main);
                        if let Some(v) = p.get(other) {
                            path.push(json!("tmpl_params"));
                            path.push(json!(other));
                            let mut shadow = Flat::default();
                            shadow.walk(v, path);
                            path.pop();
                            path.pop();
                            if shadow.letters == self.letters[from..] {
                                for (k, i) in shadow.at {
                                    self.at.insert(k, from + i);
                                }
                            }
                        }
                    }
                    "מ:קו״כ-אם-2" | "מ:סילוק לפני געיה" | "מ:אות-מיוחדת-במילה" | "מ:אות-ג" | "מ:אות-ק" | "מ:אות תלויה" | "מודגש" => sub(self, "1"),
                    "קרי ולא כתיב" | "כתיב ולא קרי" | "צבע גופן" => sub(self, "2"),
                    // the Decalogue's two cantillations: the text has both in one, the sidecar names the
                    // words of each, found among the joined text's letters
                    "מ:כפול" => {
                        let from = self.letters.len();
                        sub(self, "כפול");
                        for other in ["א", "ב"] {
                            let Some(v) = p.get(other) else { continue };
                            path.push(json!("tmpl_params"));
                            path.push(json!(other));
                            let mut shadow = Flat::default();
                            shadow.walk(v, path);
                            path.pop();
                            path.pop();
                            let mut to = vec![None; shadow.letters.len()];
                            for op in similar::capture_diff_slices(similar::Algorithm::Myers, &shadow.letters, &self.letters[from..]) {
                                if let similar::DiffOp::Equal { old_index, new_index, len } = op {
                                    for k in 0..len {
                                        to[old_index + k] = Some(from + new_index + k);
                                    }
                                }
                            }
                            for (k, i) in shadow.at {
                                if let Some(Some(j)) = to.get(i) {
                                    self.at.entry(k).or_insert(*j);
                                }
                            }
                        }
                    }
                    "ש"
                    | "מ:פסק"
                    | "מ:לגרמיה-2"
                    | "פפ"
                    | "סס"
                    | "ססס"
                    | "פפפ"
                    | "מ:ששש"
                    | "ר0"
                    | "ר4"
                    | "מ:נו״ן הפוכה"
                    | "מ:מקף אפור"
                    | "מ:ספר חדש"
                    | "מ:אין פרשה בתחילת פרק"
                    | "מ:אין פרשה בתחילת פרק בספרי אמ״ת"
                    | "מ:רווח בתרי עשר בפסוק הראשון"
                    | "מ:רווח לספר בתהלים בפסוק הראשון"
                    | "מ:אין רווח של פרשה בתחילת פרשת השבוע"
                    | "מ:עלייה" => {}
                    _ => self.unknown.push(n.to_string()),
                }
            }
            _ => {}
        }
    }
}

/// The words of a template or text inside a note, as HTML (escaped; a link of the note a link).
fn text_of(x: &Value, out: &mut String) {
    match x {
        Value::String(s) if s != "__" => out.push_str(&esc(s)),
        Value::Array(a) => a.iter().for_each(|y| text_of(y, out)),
        Value::Object(o) => {
            let Some(n) = o.get("tmpl_name").and_then(|n| n.as_str()) else { return };
            let p = o.get("tmpl_params").cloned().unwrap_or(Value::Null);
            let t = |k: &str, out: &mut String| text_of(&p[k], out);
            match n {
                "ש" => out.push_str(" • "),
                "כו״ק" | "מ:כו״ק מיוחד" | "קו״כ" => {
                    out.push('(');
                    t("1", out);
                    out.push_str(") [");
                    t("2", out);
                    out.push(']');
                }
                "מ:קישור בהערה" | "מ:קישור פנימי בהערה" => {
                    let target = p["1"].as_str().unwrap_or("");
                    let url = if target.starts_with("http") { Some(target.to_string()) } else { target.strip_prefix("ויקיטקסט:").map(wikisource) };
                    match url {
                        Some(u) => {
                            out.push_str(&format!("<a href=\"{}\">", esc(&u)));
                            t("2", out);
                            out.push_str("</a>");
                        }
                        None => t("2", out),
                    }
                }
                "קרי ולא כתיב" | "כתיב ולא קרי" | "צבע גופן" => t("2", out),
                "מ:קמץ" => t("ד", out),
                "מ:כפול" => t("כפול", out),
                "מ:מקף אפור" => out.push('־'),
                "מ:פסק" | "מ:לגרמיה-2" => out.push_str(" ׀"),
                "פפ" | "פפפ" => out.push_str("{פ}"),
                "סס" | "ססס" | "מ:ששש" => out.push_str("{ס}"),
                "ר0" | "ר1" | "ר2" | "ר3" | "ר4" => out.push(' '),
                _ => t("1", out),
            }
        }
        _ => {}
    }
}

/// The address of a page of the Hebrew Wikisource (MAM's own home, where its introduction is).
fn wikisource(page: &str) -> String {
    let mut u = String::from("https://he.wikisource.org/wiki/");
    for b in page.replace(' ', "_").bytes() {
        if b.is_ascii_alphanumeric() || b"_-.:/".contains(&b) {
            u.push(b as char);
        } else {
            u.push_str(&format!("%{b:02X}"));
        }
    }
    u
}

/// "ראו במבוא למהדורה, פרק חמישי": the chapter of MAM's introduction, as a link to it.
fn intro_links(s: &str) -> String {
    static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let r = R.get_or_init(|| regex::Regex::new(r"(במבוא למהדורה,? פרק )(ראשון|שני|שלישי|רביעי|חמישי|שישי|ששי|שביעי)").unwrap());
    r.replace_all(s, |c: &regex::Captures| {
        let n = match &c[2] {
            "ראשון" => "א",
            "שני" => "ב",
            "שלישי" => "ג",
            "רביעי" => "ד",
            "חמישי" => "ה",
            "שישי" | "ששי" => "ו",
            _ => "ז",
        };
        format!("במבוא למהדורה, <a href=\"{}\">פרק {}</a>", wikisource(&format!("מבוא למקרא על פי המסורה/פרק {n}")), &c[2])
    })
    .into_owned()
}

fn note_text(x: &Value) -> String {
    let mut s = String::new();
    text_of(x, &mut s);
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    intro_links(s.trim_start_matches(['•', ' ']).trim_end_matches(['•', ' ']))
}

/// A verse of ours as plain text: each character with its place in the HTML (tags left out, an entity
/// one character).
struct Plain {
    chars: Vec<char>,
    at: Vec<(usize, usize)>,
}

fn plain(html: &str) -> Plain {
    let (mut chars, mut at) = (vec![], vec![]);
    let b = html.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'<' => i = html[i..].find('>').map(|e| i + e + 1).unwrap_or(b.len()),
            b'&' => {
                let e = html[i..].find(';').map(|e| i + e + 1).unwrap_or(i + 1);
                chars.push(match &html[i..e] {
                    "&nbsp;" => '\u{00A0}',
                    "&thinsp;" => '\u{2009}',
                    "&amp;" => '&',
                    "&lt;" => '<',
                    "&gt;" => '>',
                    _ => ' ',
                });
                at.push((i, e));
                i = e;
            }
            _ => {
                let c = html[i..].chars().next().unwrap_or(' ');
                chars.push(c);
                at.push((i, i + c.len_utf8()));
                i += c.len_utf8();
            }
        }
    }
    Plain { chars, at }
}

/// Shewa and dagesh of an atom by MAM's rules (Sheva-dagesh-sidecar/README.md): for each letter,
/// (vocal shewa, strong dagesh).
fn rules(cl: &[(char, String)]) -> Vec<(bool, bool)> {
    let n = cl.len();
    let letters: String = cl.iter().map(|c| c.0).collect();
    let tetra = letters.ends_with("יהוה");
    (0..n)
        .map(|i| {
            let (l, m) = (cl[i].0, &cl[i].1);
            let prev_sheva = i > 0 && cl[i - 1].1.contains(SHEVA);
            let dot = m.contains(DOT);
            let hazaq = dot && !"והא".contains(l) && (!"בגדכךפףת".contains(l) || !(i == 0 || prev_sheva));
            let vocal = m.contains(SHEVA) && (m.contains(VARIKA) || (!tetra && (i == 0 || (i + 1 < n && (dot || prev_sheva)))));
            (vocal, hazaq)
        })
        .collect()
}

/// The owner's own choices of shewa and dagesh (where he took Al-Hatorah's reading over MAM's).
#[derive(serde::Deserialize)]
struct Choice {
    book: String,
    chapter: usize,
    verse: usize,
    atom: String,
    nth: usize,
    letter: usize,
    kind: String,
    value: bool,
}

fn choices() -> Vec<Choice> {
    serde_json::from_str(include_str!("mam_sds_choices.json")).expect("mam_sds_choices.json")
}

/// What was done to a verse, and what could not be.
#[derive(Default, Debug, Clone, serde::Serialize)]
pub struct Report {
    pub verses: usize,
    pub notes: usize,
    pub notes_left: usize,
    pub aliyot: usize,
    pub breaks: usize,
    pub breaks_left: usize,
    pub sds_entries: usize,
    pub sds_entries_left: usize,
    pub sds_left: Vec<String>,
    pub choices: usize,
    pub vocal: usize,
    pub hazaq: usize,
    pub unmatched_verses: Vec<String>,
    pub unknown: Vec<String>,
}

/// MAM-parsed plus and the sidecar, by our books (mam.rs `BOOKS`, in the same order as plus's files).
pub struct Extras {
    books: HashMap<String, Value>,
    sds: HashMap<(String, usize, usize), Vec<Value>>,
    choices: Vec<Choice>,
    used: Vec<bool>,
    pub report: Report,
}

/// One of our verses with what plus has on it: the new HTML, and its reading (for the division).
pub struct Done {
    pub html: String,
    pub aliyah: Option<Value>,
}

impl Extras {
    /// `root` = the folder of MAM-basics (that holds `MAM-simple`); None when plus is not there.
    pub fn load(root: &Path) -> Result<Option<Extras>> {
        let plus = root.join("MAM-parsed").join("plus");
        if !plus.is_dir() {
            return Ok(None);
        }
        let mut files: Vec<_> = std::fs::read_dir(&plus)?.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        files.sort();
        let (mut books, mut sds) = (HashMap::new(), HashMap::new());
        let mut k = 0;
        for f in &files {
            let v: Value = serde_json::from_str(&std::fs::read_to_string(f)?).map_err(|e| anyhow!("{}: {e}", f.display()))?;
            let side = root.join("Sheva-dagesh-sidecar").join(f.file_name().unwrap_or_default());
            let side: Value = if side.is_file() { serde_json::from_str(&std::fs::read_to_string(&side)?)? } else { Value::Null };
            for (i, b) in v["book39s"].as_array().into_iter().flatten().enumerate() {
                let Some((_, osis, _)) = crate::mam::BOOKS.get(k) else { return Err(anyhow!("plus has more than 39 books")) };
                books.insert(osis.to_string(), b["chapters"].clone());
                for e in side["book39s"][i]["entries"].as_array().into_iter().flatten() {
                    let (Some(c), Some(vs)) = (e["chapter"].as_u64(), e["verse"].as_u64()) else { continue };
                    sds.entry((osis.to_string(), c as usize, vs as usize)).or_insert_with(Vec::new).push(e.clone());
                }
                k += 1;
            }
        }
        if k != 39 {
            return Err(anyhow!("plus has {k} books, not 39"));
        }
        let choices = choices();
        let used = vec![false; choices.len()];
        Ok(Some(Extras { books, sds, choices, used, report: Report::default() }))
    }

    /// The choices of the owner that found no letter (a change in MAM's text): none must be left.
    pub fn choices_left(&self) -> Vec<String> {
        self.choices.iter().zip(&self.used).filter(|(_, u)| !**u).map(|(c, _)| format!("{} {}:{} {}", c.book, c.chapter, c.verse, c.atom)).collect()
    }

    /// Our verse `html` (book `osis`, our chapter and verse, `title` our book's name) with what plus has
    /// on MAM's verse `src` (chapter, verse) — `whole` when our verse is all of it. `note_no` counts the
    /// chapter's footnotes.
    #[allow(clippy::too_many_arguments)]
    pub fn verse(&mut self, osis: &str, title: &str, ch: usize, vs: usize, src: (usize, usize), whole: bool, html: &str, note_no: &mut usize) -> Done {
        let row = &self.books.get(osis).map(|b| b[src.0.to_string()][src.1.to_string()].clone()).unwrap_or(Value::Null);
        if row.is_null() {
            return Done { html: html.to_string(), aliyah: None };
        }
        let mut f = Flat::default();
        f.walk(row, &mut vec![]);
        for u in &f.unknown {
            if !self.report.unknown.contains(u) {
                self.report.unknown.push(u.clone());
            }
        }
        let p = plain(html);
        // our letters, without the marks of the portions ({פ}, {ס}), which are no letters of the text
        let mut ours: Vec<usize> = vec![];
        let mut brace = false;
        for (i, &c) in p.chars.iter().enumerate() {
            match c {
                '{' => brace = true,
                '}' => brace = false,
                c if is_letter(c) && !brace => ours.push(i),
                _ => {}
            }
        }
        let theirs_letters: Vec<char> = ours.iter().map(|&i| p.chars[i]).collect();
        // plus's letter -> our letter
        let mut map: Vec<Option<usize>> = vec![None; f.letters.len()];
        let mut same = 0;
        for op in similar::capture_diff_slices(similar::Algorithm::Myers, &f.letters, &theirs_letters) {
            if let similar::DiffOp::Equal { old_index, new_index, len } = op {
                for k in 0..len {
                    map[old_index + k] = Some(new_index + k);
                }
                same += len;
            }
        }
        if ours.is_empty() || same * 10 < ours.len() * 9 {
            self.report.unmatched_verses.push(format!("{title} {ch}:{vs}"));
            return Done { html: html.to_string(), aliyah: None };
        }
        self.report.verses += 1;
        // the atoms of our verse: runs of letters and their marks
        let n = p.chars.len();
        let in_atom = |i: usize| is_letter(p.chars[i]) || (is_mark(p.chars[i]) && i > 0);
        let atom_start = |mut i: usize| {
            while i > 0 && in_atom(i - 1) {
                i -= 1;
            }
            i
        };
        let atom_end = |mut i: usize| {
            while i < n && in_atom(i) {
                i += 1;
            }
            i
        };
        // (offset in the HTML, order at one offset, text)
        let mut ins: Vec<(usize, u8, String)> = vec![];
        let first_here = map.first().copied().flatten().is_some() || f.letters.is_empty();
        let aliyah = if first_here { f.aliyah.clone() } else { None };
        if let Some(a) = &aliyah {
            if let Some(l) = a["א"].as_str() {
                // the portion it is in (`data-p`, without niqqud), and whether it is only a weekday's reading (`data-w`):
                // the reader's path lists the portions and their Shabbat readings
                let plain = |s: &str| s.chars().filter(|c| !is_mark(*c)).collect::<String>();
                let p = a["ב0"].as_str().map(|p| format!(" data-p=\"{}\"", esc(plain(p).trim()))).unwrap_or_default();
                let w = if a["ב1"].is_null() && a["ב3"].is_null() { " data-w=\"1\"" } else { "" };
                ins.push((0, 0, format!("<span class=\"mam-aliyah\" data-a=\"{}\"{p}{w}></span>", esc(l.trim()))));
                self.report.aliyot += 1;
            }
        }
        // notes, after the last word they are on
        for note in &f.notes {
            let found = (note.from..note.to).rev().find_map(|i| map[i]);
            let at = match found {
                Some(j) => Some(p.at[atom_end(ours[j]) - 1].1),
                None if note.from == note.to && note.from == 0 => first_here.then_some(0),
                None if note.from == note.to => (0..note.from).rev().find_map(|i| map[i]).map(|j| p.at[atom_end(ours[j]) - 1].1),
                None => None,
            };
            match at {
                Some(o) => {
                    *note_no += 1;
                    ins.push((o, 1, format!("<sup class=\"footnote-marker\">\u{2060}{}</sup><i class=\"footnote\">{} </i>", crate::hebnum::heb_in_text(*note_no as i64), note.text)));
                    self.report.notes += 1;
                }
                None if whole => self.report.notes_left += 1,
                None => {}
            }
        }
        // poetic lines: before the first word of the new line
        for &(l, d) in &f.breaks {
            match (l..f.letters.len()).find_map(|i| map[i]) {
                Some(j) if l < f.letters.len() => {
                    // a bracket that opens right before the word begins the line with it: (נודו) [נוּדִי]
                    let mut o = p.at[atom_start(ours[j])].0;
                    while o > 0 && matches!(html.as_bytes()[o - 1], b'(' | b'[') {
                        o -= 1;
                    }
                    ins.push((o, 2, format!("<span class=\"mam-r{d}\"></span>")));
                    self.report.breaks += 1;
                }
                _ if whole => self.report.breaks_left += 1,
                _ => {}
            }
        }
        // shewa and dagesh: by the rules, by the sidecar's atoms, by the owner's choices
        let mut atoms: Vec<(usize, usize)> = vec![]; // plain start, end
        let mut i = 0;
        while i < n {
            if is_letter(p.chars[i]) {
                let e = atom_end(i);
                atoms.push((i, e));
                i = e;
            } else {
                i += 1;
            }
        }
        let clusters = |s: usize, e: usize| -> Vec<(usize, char, String)> {
            let mut out: Vec<(usize, char, String)> = vec![];
            for k in s..e {
                let c = p.chars[k];
                if is_letter(c) {
                    out.push((k, c, String::new()));
                } else if let Some(l) = out.last_mut() {
                    l.2.push(c);
                }
            }
            out
        };
        let mut flags: Vec<Vec<(bool, bool)>> = atoms
            .iter()
            .map(|&(s, e)| {
                let cl: Vec<(char, String)> = clusters(s, e).into_iter().map(|x| (x.1, x.2)).collect();
                rules(&cl)
            })
            .collect();
        let atom_of = |pl: usize| atoms.iter().position(|&(s, e)| s <= pl && pl < e);
        for e in self.sds.get(&(osis.to_string(), src.0, src.1)).into_iter().flatten() {
            let key = (e["path"].to_string(), e["offset"].as_u64().unwrap_or(0) as usize);
            let form = e["form"].as_str().unwrap_or("");
            let got = f.at.get(&key).and_then(|&l| map[l]).and_then(|j| atom_of(ours[j]).filter(|&a| atoms[a].0 == ours[j]));
            let Some(a) = got else {
                if whole {
                    self.report.sds_entries_left += 1;
                    self.report.sds_left.push(format!("{title} {ch}:{vs} {form} (not found)"));
                }
                continue;
            };
            let mut fl: Vec<(char, bool, bool)> = vec![];
            for c in form.chars() {
                if is_letter(c) {
                    fl.push((c, false, false));
                } else if let Some(l) = fl.last_mut() {
                    l.1 |= c == V_SHEVA;
                    l.2 |= c == H_DAGESH;
                }
            }
            let cl = clusters(atoms[a].0, atoms[a].1);
            if fl.len() != cl.len() || fl.iter().zip(&cl).any(|(x, y)| x.0 != y.1) {
                self.report.sds_entries_left += 1;
                self.report.sds_left.push(format!("{title} {ch}:{vs} {form} ≠ {}", cl.iter().map(|x| x.1).collect::<String>()));
                continue;
            }
            flags[a] = fl.iter().map(|x| (x.1, x.2)).collect();
            self.report.sds_entries += 1;
        }
        for (ci, c) in self.choices.iter().enumerate() {
            if c.book != title || c.chapter != ch || c.verse != vs {
                continue;
            }
            let mut seen = 0;
            for (a, &(s, e)) in atoms.iter().enumerate() {
                let cl = clusters(s, e);
                if cl.iter().map(|x| x.1).collect::<String>() != c.atom {
                    continue;
                }
                seen += 1;
                if seen == c.nth && c.letter < cl.len() {
                    match c.kind.as_str() {
                        "sheva" if cl[c.letter].2.contains(SHEVA) => flags[a][c.letter].0 = c.value,
                        "dagesh" if cl[c.letter].2.contains(DOT) => flags[a][c.letter].1 = c.value,
                        _ => break,
                    }
                    self.used[ci] = true;
                    self.report.choices += 1;
                    break;
                }
            }
        }
        for (a, &(s, e)) in atoms.iter().enumerate() {
            for (k, (pl, _, _)) in clusters(s, e).into_iter().enumerate() {
                let (v, h) = flags[a][k];
                if !v && !h {
                    continue;
                }
                let end = (pl + 1..e).find(|&q| is_letter(p.chars[q])).unwrap_or(e);
                let (hs, he) = (p.at[pl].0, p.at[end - 1].1);
                if html[hs..he].contains('<') {
                    continue;
                }
                let class = match (v, h) {
                    (true, true) => "sn dh",
                    (true, false) => "sn",
                    _ => "dh",
                };
                self.report.vocal += v as usize;
                self.report.hazaq += h as usize;
                ins.push((hs, 3, format!("<span class=\"{class}\">")));
                ins.push((he, 0, "</span>".into()));
            }
        }
        ins.sort_by_key(|x| (x.0, x.1));
        let mut out = String::with_capacity(html.len() + ins.iter().map(|x| x.2.len()).sum::<usize>());
        let mut last = 0;
        for (o, _, t) in ins {
            out.push_str(&html[last..o]);
            out.push_str(&t);
            last = o;
        }
        out.push_str(&html[last..]);
        Done { html: out, aliyah }
    }
}

/// The weekly portions and their readings as the book's other division (the extra `alt_toc`, in
/// Otzaria's form): `[(line, reading)]` in order.
pub fn portions(marks: &[(usize, Value)]) -> Value {
    let plain = |s: &str| s.chars().filter(|c| !is_mark(*c)).collect::<String>();
    let mut entries = vec![];
    let mut cur = String::new();
    for (line, a) in marks {
        let Some(p) = a["ב0"].as_str() else { continue };
        if p != cur {
            cur = p.to_string();
            entries.push(json!([0, plain(p), line]));
        }
        for k in ["ב1", "ב3"] {
            if let Some(r) = a[k].as_str() {
                entries.push(json!([1, plain(r), line]));
            }
        }
    }
    json!([{ "key": "Parasha", "title": "פרשות", "entries": entries }])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rules_of_shewa_and_dagesh() {
        let cl = |s: &str| {
            let mut v: Vec<(char, String)> = vec![];
            for c in s.chars() {
                if is_letter(c) {
                    v.push((c, String::new()));
                } else if let Some(l) = v.last_mut() {
                    l.1.push(c);
                }
            }
            v
        };
        // בְּרֵאשִׁית: the bet's shewa is vocal (first letter), its dagesh light
        assert_eq!(rules(&cl("בְּרֵאשִׁית"))[0], (true, false));
        // הַשָּׁמַיִם: the shin's dagesh strong
        assert_eq!(rules(&cl("הַשָּׁמַיִם"))[1], (false, true));
        // יִשְׁמְרוּ: the shin's shewa rests, the mem's (after a shewa) is vocal
        let r = rules(&cl("יִשְׁמְרוּ"));
        assert_eq!((r[1].0, r[2].0), (false, true));
        // the Name: no vocal shewa by R1
        assert!(!rules(&cl("יְהֹוָה"))[0].0);
    }

    #[test]
    fn a_poetic_line_begins_with_its_opening_bracket() {
        let mut x = Extras { books: HashMap::new(), sds: HashMap::new(), choices: vec![], used: vec![], report: Report::default() };
        let row = json!([["__"], [], ["אֵיךְ ", {"tmpl_name": "ר2"}, "(נודו) הר"]]);
        x.books.insert("Ps".into(), json!({"11": {"1": row}}));
        let mut no = 0;
        let d = x.verse("Ps", "תהילים", 11, 1, (11, 1), true, "אֵיךְ (נודו) הר׃", &mut no);
        assert!(d.html.contains("אֵיךְ <span class=\"mam-r2\"></span>(נודו)"), "{}", d.html);
    }

    #[test]
    fn notes_breaks_and_marks_land_on_their_words() {
        let mut x = Extras { books: HashMap::new(), sds: HashMap::new(), choices: vec![], used: vec![], report: Report::default() };
        let row = json!([["__"], [{"tmpl_name": "מ:פסוק", "tmpl_params": {"עלייה": {"tmpl_name": "מ:עלייה", "tmpl_params": {"א": "שני", "ב0": "נֹח", "ב1": "שני"}}}}],
            ["אַשְׁרֵי ", {"tmpl_name": "נוסח", "tmpl_params": {"1": "הָאִישׁ", "2": ["=ל", {"tmpl_name": "ש"}, "<הערה>"]}}, {"tmpl_name": "ר1"}, " אֲשֶׁר"]]);
        x.books.insert("Ps".into(), json!({"1": {"1": row}}));
        let mut no = 0;
        let d = x.verse("Ps", "תהילים", 1, 1, (1, 1), true, "אַשְׁרֵי <big>הָ</big>אִישׁ אֲשֶׁר׃", &mut no);
        assert_eq!(d.html, "<span class=\"mam-aliyah\" data-a=\"שני\" data-p=\"נח\"></span>אַשְׁרֵי <big>הָ</big>אִישׁ<sup class=\"footnote-marker\">\u{2060}א׳</sup><i class=\"footnote\">=ל • &lt;הערה&gt; </i> <span class=\"mam-r1\"></span>אֲשֶׁר׃");
        assert_eq!(x.report.notes, 1);
        assert_eq!(portions(&[(2, d.aliyah.unwrap())]), json!([{"key": "Parasha", "title": "פרשות", "entries": [[0, "נח", 2], [1, "שני", 2]]}]));
    }

    #[test]
    fn a_vocal_shewa_is_wrapped() {
        let mut x = Extras { books: HashMap::new(), sds: HashMap::new(), choices: vec![], used: vec![], report: Report::default() };
        x.books.insert("Gen".into(), json!({"1": {"1": [["__"], [], ["בְּרֵאשִׁית"]]}}));
        let d = x.verse("Gen", "בראשית", 1, 1, (1, 1), true, "בְּרֵאשִׁית", &mut 0);
        assert_eq!(d.html, "<span class=\"sn\">בְּ</span>רֵאשִׁית");
    }
}
