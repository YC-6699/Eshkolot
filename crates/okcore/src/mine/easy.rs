//! The easy form of a book: a plain text file with tags, which an AI program — or a person — can write from a Word
//! file (the owner's request, Dec 31 2026: "to give an AI, even outside the program, a Word file and with it a file of
//! instructions how to make of it a book of the program, with everything the program can do"). The instructions are
//! `ai_book.md`, saved by the window (`mine_ai_guide`); this file reads what was made by them into the editor's text.
//! What the tags are called is told there and here and nowhere else: a test holds the instructions to `TAGS`, and every
//! example in them is read by it.
//!
//! The file is written by a machine that errs, so the reading never gives up and never drops a word: a tag that is not
//! known leaves its words in their place, a tag that was not closed is closed, and all of it is told (`notes`, each
//! with its line), in words the user can send back to the AI as they are.
use super::docs::FILE_MAX;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::io::Read;

/// Every tag with the attributes it has; a tag named here is told in the instructions, and the other way round.
pub(crate) const TAGS: &[(&str, &[&str])] = &[
    ("sefer", &["title", "author"]),
    (
        "page",
        &["paper", "top", "bottom", "side", "bind", "one-sided", "size", "notes-size", "columns", "notes-columns", "numbers", "first-number", "numbers-from", "header", "layout", "facing", "open-lines", "smallest", "last-line", "main-name"],
    ),
    ("page-head", &["inner", "middle", "outer", "font", "size", "bold", "line", "gap", "on-title", "on-chapter", "two-chapters"]),
    ("page-foot", &["inner", "middle", "outer", "line"]),
    ("place", &["text", "at", "font", "size", "width", "columns", "name", "line", "run", "big", "by-line"]),
    ("style", &["id", "name", "group", "font", "size", "bold", "italic", "color", "align", "before", "after", "first", "line", "open", "open-at"]),
    ("text", &["kind", "name", "mark", "restart", "place", "at", "font", "size", "ref-up", "ref-bold", "ref-color", "ref-size", "ref-wrap", "num-up", "num-bold", "num-color", "num-size", "num-wrap"]),
    ("title", &[]),
    ("h1", CHAPTER),
    ("h2", SECTION),
    ("h3", BLOCK),
    ("h4", BLOCK),
    ("p", &["style", "align", "indent", "before", "after", "line", "first", "open", "id", "of"]),
    ("quote", &["source"]),
    ("ul", &[]),
    ("ol", &["kind"]),
    ("li", &[]),
    ("table", &[]),
    ("tr", &[]),
    ("th", &["colspan", "rowspan", "bg"]),
    ("td", &["colspan", "rowspan", "bg"]),
    ("img", &["src", "width", "align", "alt"]),
    ("hr", &[]),
    ("pagebreak", &[]),
    ("toc", &[]),
    ("sources", &[]),
    ("br", &[]),
    ("b", &[]),
    ("i", &[]),
    ("u", &[]),
    ("s", &[]),
    ("sup", &[]),
    ("sub", &[]),
    ("small", &[]),
    ("mark", &["color"]),
    ("span", &["font", "size", "color"]),
    ("a", &["href"]),
    ("note", &["to"]),
    ("dh", &[]),
    ("comment", &["to"]),
    ("w", &["g"]),
    ("side", &[]),
    ("bookmark", &["name"]),
];
const CHAPTER: &[&str] = &["short", "layout", "style", "align", "indent", "before", "after", "line", "first", "id", "of"];
const SECTION: &[&str] = &["short", "style", "align", "indent", "before", "after", "line", "first", "id", "of"];
const BLOCK: &[&str] = &["style", "align", "indent", "before", "after", "line", "first", "id", "of"];
/// where a text's name is written over it
const NAME_AT: &[(&str, &str)] = &[("page", "page"), ("chapter", "chap"), ("none", "none")];
/// the pages' layouts, as `LayId` of pagelay.ts calls them
const LAYOUTS: &[(&str, &str)] = &[("one", "one"), ("under", "notes"), ("sides", "sides"), ("two-under", "knee"), ("around", "gemara"), ("windows", "mikraot"), ("face", "face")];
/// other names an AI is used to, from HTML
const ALSO: &[(&str, &str)] = &[("strong", "b"), ("em", "i"), ("del", "s"), ("strike", "s"), ("h5", "h4"), ("h6", "h4"), ("blockquote", "quote"), ("footnote", "note")];
/// tags that only hold others: nothing is said of them
const CLEAR: &[&str] = &["div", "section", "body", "html", "main", "article", "tbody", "thead", "tfoot"];
/// tags with nothing in them, which HTML writes without closing
const VOID: &[&str] = &["br", "hr", "img", "toc", "sources", "pagebreak", "bookmark", "page", "page-head", "page-foot", "place", "style"];
/// the order the editor's form keeps the marks of a word in (ui/src/write/schema.ts)
const MARKS: &[&str] = &["strong", "em", "underline", "strike", "sup", "sub", "small", "font", "size", "color", "bg", "link", "cite", "dh", "wl"];
const BUILTIN: &[(&str, &str)] = &[("normal", "רגיל"), ("h1", "כותרת 1"), ("h2", "כותרת 2"), ("h3", "כותרת 3"), ("h4", "כותרת 4"), ("quote", "ציטוט"), ("small", "טקסט קטן"), ("title", "שם החיבור"), ("center", "שורה ממורכזת")];
/// a book longer than this is no text a person or an AI wrote by hand
const TEXT_MAX: u64 = 100 << 20;
const PACK_EXT: &str = env!("OK_PACK_EXT");
/// the remarks shown: the rest are only counted
const NOTES_MAX: usize = 60;

/// A book in the easy form, as it was found in a file: its text, and the pictures that came with it (name, bytes).
pub(crate) struct Easy {
    pub text: String,
    pub pics: Vec<(String, Vec<u8>)>,
}

/// Is there a book in the easy form here? Either the text itself, or a zip with one text file and pictures beside it.
pub(crate) fn find(bytes: &[u8]) -> Option<Easy> {
    if !bytes.starts_with(b"PK\x03\x04") {
        return Some(Easy { text: ours(bytes)?, pics: Vec::new() });
    }
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    // the pictures of one file, all together (a file may come from anyone)
    let mut room = 5 * TEXT_MAX;
    let (mut text, mut pics) = (None, Vec::new());
    for n in 0..z.len() {
        let Ok(f) = z.by_index(n) else { continue };
        if f.is_dir() {
            continue;
        }
        let name = f.name().unwrap_or_default().rsplit(['/', '\\']).next().unwrap_or_default().to_string();
        let ext = name.rsplit('.').next().unwrap_or_default().to_lowercase();
        let page = ["xml", "txt", "html", "md", PACK_EXT].contains(&ext.as_str());
        let pic = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].contains(&ext.as_str());
        if !page && !pic {
            continue;
        }
        // a picture too heavy for a book is told of when it is kept (`file_put`): it is read only so far as to know it
        let most = if pic { FILE_MAX as u64 + 1 } else { TEXT_MAX };
        let mut b = Vec::new();
        if f.take(most).read_to_end(&mut b).is_err() || (pic && b.len() as u64 > room) {
            continue;
        }
        if pic {
            room -= b.len() as u64;
            pics.push((name, b));
        } else if text.is_none() {
            text = ours(&b);
        }
    }
    Some(Easy { text: text?, pics })
}
/// the text, when it is a book of this form: `<sefer` near its beginning (an AI may write a line or a fence before it)
fn ours(bytes: &[u8]) -> Option<String> {
    let text = match bytes {
        // Notepad may have saved it so
        [0xff, 0xfe, rest @ ..] => String::from_utf16_lossy(&rest.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect::<Vec<_>>()),
        _ => {
            let head = &bytes[..bytes.len().min(4000)];
            if !head.windows(6).any(|w| w == b"<sefer") {
                return None;
            }
            String::from_utf8_lossy(bytes).into_owned()
        }
    };
    let at = text.find("<sefer")?;
    (at < 4000).then_some(text)
}

// ---------------------------------------------------------------- the tags

struct El {
    tag: String,
    attrs: Vec<(String, String)>,
    kids: Vec<Kid>,
    line: usize,
}
enum Kid {
    El(El),
    Text(String),
}
impl El {
    fn get(&self, k: &str) -> Option<&str> {
        self.attrs.iter().find(|(n, _)| n == k).map(|(_, v)| v.trim()).filter(|v| !v.is_empty())
    }
}

#[derive(Default)]
struct Notes {
    list: Vec<String>,
    said: HashSet<String>,
    more: usize,
}
impl Notes {
    fn say(&mut self, line: usize, what: String) {
        // the same remark once, at its first place
        if !self.said.insert(what.clone()) {
            return;
        }
        if self.list.len() >= NOTES_MAX {
            self.more += 1;
        } else {
            self.list.push(format!("שורה {line}: {what}"));
        }
    }
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest.char_indices().take(12).find(|(_, c)| *c == ';').map(|(n, _)| n);
        let got = end.and_then(|e| {
            let name = &rest[1..e];
            match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                "thinsp" => Some('\u{2009}'),
                "ndash" => Some('–'),
                "mdash" => Some('—'),
                "hellip" => Some('…'),
                _ => name.strip_prefix('#').and_then(|n| n.strip_prefix(['x', 'X']).map_or_else(|| n.parse().ok(), |h| u32::from_str_radix(h, 16).ok())).and_then(char::from_u32),
            }
        });
        match (got, end) {
            (Some(c), Some(e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            _ => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// One tag as it is written, from its `<` → (its end, closing?, empty?, name, attributes); `None` = this `<` opens no tag.
fn tag_at(s: &str) -> Option<(usize, bool, bool, String, Vec<(String, String)>)> {
    let b = s.as_bytes();
    let close = b.get(1) == Some(&b'/');
    let mut i = if close { 2 } else { 1 };
    if !b.get(i)?.is_ascii_alphabetic() {
        return None;
    }
    let from = i;
    while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'-') {
        i += 1;
    }
    let name = s[from..i].to_ascii_lowercase();
    let mut attrs = Vec::new();
    loop {
        while b.get(i).is_some_and(|c| c.is_ascii_whitespace()) {
            i += 1;
        }
        match b.get(i)? {
            b'>' => return Some((i + 1, close, false, name, attrs)),
            b'/' if b.get(i + 1) == Some(&b'>') => return Some((i + 2, close, true, name, attrs)),
            c if c.is_ascii_alphabetic() => {
                let from = i;
                while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b':')) {
                    i += 1;
                }
                let k = s[from..i].to_ascii_lowercase();
                while b.get(i).is_some_and(|c| c.is_ascii_whitespace()) {
                    i += 1;
                }
                if b.get(i) != Some(&b'=') {
                    attrs.push((k, "yes".into()));
                    continue;
                }
                i += 1;
                while b.get(i).is_some_and(|c| c.is_ascii_whitespace()) {
                    i += 1;
                }
                let v = match b.get(i)? {
                    q @ (b'"' | b'\'') => {
                        // gershayim inside a value, title="שו"ת": the value ends at a quote with a space, / or > after it
                        let from = i + 1;
                        let mut e = from;
                        loop {
                            e += s[e..].find(*q as char)?;
                            if b.get(e + 1).is_none_or(|n| n.is_ascii_whitespace() || matches!(n, b'/' | b'>' | b'?')) {
                                break;
                            }
                            e += 1;
                        }
                        i = e + 1;
                        &s[from..e]
                    }
                    _ => {
                        let from = i;
                        i += s[i..].find(|c: char| c.is_ascii_whitespace() || c == '>')?;
                        &s[from..i]
                    }
                };
                attrs.push((k, unescape(v)));
            }
            _ => i += s[i..].chars().next()?.len_utf8(),
        }
    }
}

fn tree(text: &str, notes: &mut Notes) -> El {
    let mut stack = vec![El { tag: String::new(), attrs: Vec::new(), kids: Vec::new(), line: 1 }];
    let push_text = |stack: &mut Vec<El>, s: &str| {
        if let (false, Some(top)) = (s.is_empty(), stack.last_mut()) {
            let s = unescape(s);
            if let Some(Kid::Text(t)) = top.kids.last_mut() {
                t.push_str(&s);
            } else {
                top.kids.push(Kid::Text(s));
            }
        }
    };
    /// closes the last one open
    fn shut(stack: &mut Vec<El>) {
        if stack.len() > 1 {
            if let (Some(e), Some(top)) = (stack.pop(), stack.last_mut()) {
                top.kids.push(Kid::El(e));
            }
        }
    }
    let start = text.find("<sefer").unwrap_or(0);
    let mut line = 1 + text[..start].matches('\n').count();
    let mut rest = &text[start..];
    while !rest.is_empty() {
        let at = rest.find('<').unwrap_or(rest.len());
        push_text(&mut stack, &rest[..at]);
        line += rest[..at].matches('\n').count();
        rest = &rest[at..];
        if rest.is_empty() {
            break;
        }
        // what is no part of the text
        let skip = [("<!--", "-->"), ("<?", "?>"), ("<!", ">")].iter().find(|(a, _)| rest.starts_with(a)).map(|(a, z)| rest[a.len()..].find(z).map_or(rest.len(), |e| a.len() + e + z.len()));
        if let Some(e) = skip {
            line += rest[..e].matches('\n').count();
            rest = &rest[e..];
            continue;
        }
        let Some((end, close, empty, name, attrs)) = tag_at(rest) else {
            push_text(&mut stack, "&lt;");
            rest = &rest[1..];
            continue;
        };
        let name = ALSO.iter().find(|(a, _)| *a == name).map_or(name, |(_, b)| b.to_string());
        let void = VOID.contains(&name.as_str());
        if close {
            if !void {
                match stack.iter().rposition(|e| e.tag == name) {
                    Some(n) if n > 0 => {
                        while stack.len() > n + 1 {
                            if let Some(e) = stack.last() {
                                notes.say(e.line, format!("התג <{}> לא נסגר לפני </{name}>", e.tag));
                            }
                            shut(&mut stack);
                        }
                        shut(&mut stack);
                        if name == "sefer" {
                            // what an AI adds after the book is no part of it
                            break;
                        }
                    }
                    _ => notes.say(line, format!("התג </{name}> נסגר בלי שנפתח")),
                }
            }
        } else {
            // a paragraph that was not closed ends where the next one begins, as in HTML
            if ["p", "h1", "h2", "h3", "h4"].contains(&name.as_str()) && stack.last().is_some_and(|e| ["p", "h1", "h2", "h3", "h4"].contains(&e.tag.as_str())) {
                if let Some(e) = stack.last() {
                    notes.say(e.line, format!("התג <{}> לא נסגר לפני <{name}>", e.tag));
                }
                shut(&mut stack);
            }
            stack.push(El { tag: name, attrs, kids: Vec::new(), line });
            if empty || void {
                shut(&mut stack);
            }
        }
        line += rest[..end].matches('\n').count();
        rest = &rest[end..];
    }
    while stack.len() > 1 {
        if let Some(e) = stack.last() {
            notes.say(e.line, format!("התג <{}> לא נסגר עד סוף הקובץ. ייתכן שהקובץ נקטע באמצע.", e.tag));
        }
        shut(&mut stack);
    }
    stack.pop().unwrap_or(El { tag: String::new(), attrs: Vec::new(), kids: Vec::new(), line: 1 })
}

// ---------------------------------------------------------------- the texts of the book

struct Stream {
    id: String,
    kind: &'static str,
    name: String,
    attrs: Map<String, Value>,
    content: Vec<Value>,
}
/// where words stand: what may be tied to them there
#[derive(Clone, Copy, PartialEq)]
enum At {
    Main,
    /// a note of the text of notes with this place among the texts
    Note(usize),
    Other,
}
struct Make<'a> {
    notes: Notes,
    streams: Vec<Stream>,
    /// a style's id or name, as the file calls it → its id in the document
    styles: HashMap<String, String>,
    pics: &'a [(String, Vec<u8>)],
    used: HashSet<String>,
    seq: usize,
    /// the pages: the head and the foot, the layout and what was set for it, the texts' places, and the chapters that
    /// have a layout of their own
    head: Map<String, Value>,
    layout: Option<&'static str>,
    lay: Map<String, Value>,
    places: Vec<Value>,
    parts: Map<String, Value>,
}

fn num(v: &str) -> Option<f64> {
    v.trim_end_matches(['%', 'p', 't', 'm', 'x', 'e']).trim().parse::<f64>().ok().filter(|n| n.is_finite())
}
/// a number as JSON, whole when it is whole
fn jnum(n: f64) -> Value {
    if n.fract() == 0.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}
fn yes(v: &str) -> Option<bool> {
    match v {
        "yes" | "true" | "1" | "כן" => Some(true),
        "no" | "false" | "0" | "לא" => Some(false),
        _ => None,
    }
}
fn color(v: &str) -> Option<String> {
    let v = v.to_lowercase();
    let hex = v.strip_prefix('#').is_some_and(|h| matches!(h.len(), 3 | 6) && h.chars().all(|c| c.is_ascii_hexdigit()));
    if hex {
        return Some(v);
    }
    let known = [
        ("black", "#000000"),
        ("red", "#c00000"),
        ("blue", "#1f4e9e"),
        ("green", "#2e7d32"),
        ("gray", "#666666"),
        ("grey", "#666666"),
        ("brown", "#7a4a1e"),
        ("yellow", "#ffe066"),
        ("white", "#ffffff"),
        ("orange", "#d9730d"),
        ("purple", "#6a3d9a"),
    ];
    known.iter().find(|(n, _)| *n == v).map(|(_, c)| c.to_string())
}
fn mark(kind: &str, attrs: Value) -> Value {
    if attrs.is_null() {
        json!({"type": kind})
    } else {
        json!({"type": kind, "attrs": attrs})
    }
}
/// the marks of a word with one more, in the editor's order; a font inside a font is the inner one's
fn with(marks: &[Value], m: Value) -> Vec<Value> {
    let kind = m["type"].as_str().unwrap_or_default().to_string();
    let out_of = |x: &Value| {
        let k = x["type"].as_str().unwrap_or_default();
        (k == kind && !["dh", "wl"].contains(&k)) || (k == "sup" && kind == "sub") || (k == "sub" && kind == "sup")
    };
    let mut out: Vec<Value> = marks.iter().filter(|x| !out_of(x)).cloned().collect();
    out.push(m);
    out.sort_by_key(|x| MARKS.iter().position(|k| x["type"] == *k));
    out
}
/// spaces and line breaks of the file are one space, as in HTML (a space that does not break stays)
fn squeeze(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, ' ' | '\t' | '\n' | '\r') {
            if !out.ends_with(' ') {
                out.push(' ');
            }
        } else if !c.is_control() {
            out.push(c);
        }
    }
    out
}
/// The words of a paragraph: no space at its ends or doubled between its parts, words that look alike joined.
fn tidy(line: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    // at the start, or after a space or a line break, a space more is none
    let mut open = true;
    for mut n in line {
        let Some(t) = n["text"].as_str() else {
            if n["type"] == "hard_break" {
                open = true;
            }
            out.push(n);
            continue;
        };
        let t = if open { t.trim_start_matches(' ').to_string() } else { t.to_string() };
        if t.is_empty() {
            continue;
        }
        open = t.ends_with(' ');
        if let Some(last) = out.last_mut().filter(|l| l["type"] == "text" && l["marks"] == n["marks"]) {
            let joined = format!("{}{t}", last["text"].as_str().unwrap_or_default());
            last["text"] = json!(joined);
            continue;
        }
        n["text"] = json!(t);
        out.push(n);
    }
    // the space at the end; a mark of a note may stand after it
    if let Some(at) = out.iter().rposition(|n| n["type"] == "text") {
        if out[at + 1..].is_empty() {
            let t = out[at]["text"].as_str().unwrap_or_default().trim_end_matches(' ').to_string();
            if t.is_empty() {
                out.remove(at);
            } else {
                out[at]["text"] = json!(t);
            }
        }
    }
    out
}
const BLOCKS: &[&str] = &["title", "h1", "h2", "h3", "h4", "p", "quote", "ul", "ol", "li", "table", "tr", "th", "td", "img", "hr", "pagebreak", "toc", "sources", "text", "page", "page-head", "page-foot", "place", "style", "sefer"];
fn is_block(e: &El) -> bool {
    BLOCKS.contains(&e.tag.as_str()) || (CLEAR.contains(&e.tag.as_str()) && e.kids.iter().any(|k| matches!(k, Kid::El(x) if is_block(x))))
}
fn blank(kids: &[Kid]) -> bool {
    kids.iter().all(|k| matches!(k, Kid::Text(t) if squeeze(t).trim_matches(' ').is_empty()))
}

impl Make<'_> {
    fn check(&mut self, e: &El) {
        let Some((_, known)) = TAGS.iter().find(|(t, _)| *t == e.tag) else {
            if !CLEAR.contains(&e.tag.as_str()) && !e.tag.is_empty() {
                self.notes.say(e.line, format!("התג <{}> אינו מוכר. המילים שבתוכו נשארו.", e.tag));
            }
            return;
        };
        for (k, _) in &e.attrs {
            if !known.contains(&k.as_str()) {
                self.notes.say(e.line, format!("לתג <{}> אין מאפיין {k}", e.tag));
            }
        }
    }
    fn bad(&mut self, e: &El, k: &str, v: &str) {
        self.notes.say(e.line, format!("בתג <{}> הערך {k}=\"{v}\" אינו אפשרי", e.tag));
    }
    /// an attribute that is a number between two others
    fn number(&mut self, e: &El, k: &str, min: f64, max: f64) -> Option<Value> {
        let v = e.get(k)?;
        match num(v) {
            Some(n) if (min..=max).contains(&n) => Some(jnum(n)),
            _ => {
                self.bad(e, k, v);
                None
            }
        }
    }
    fn flag(&mut self, e: &El, k: &str) -> Option<bool> {
        let v = e.get(k)?;
        let b = yes(v);
        if b.is_none() {
            self.bad(e, k, v);
        }
        b
    }
    /// an attribute that is one of a few words → what the editor calls it
    fn one_of(&mut self, e: &El, k: &str, words: &[(&str, &'static str)]) -> Option<&'static str> {
        let v = e.get(k)?;
        let got = words.iter().find(|(w, _)| *w == v).map(|(_, x)| *x);
        if got.is_none() {
            self.bad(e, k, v);
        }
        got
    }
    fn paint(&mut self, e: &El, k: &str) -> Option<String> {
        let v = e.get(k)?;
        let c = color(v);
        if c.is_none() {
            self.bad(e, k, v);
        }
        c
    }
    fn align(&mut self, e: &El) -> Option<&'static str> {
        self.one_of(e, "align", &[("right", "right"), ("center", "center"), ("left", "left"), ("justify", "justify"), ("justify-center", "last"), ("justify-full", "full")])
    }

    /* ---------- what is said before the text ---------- */

    fn style(&mut self, e: &El) -> Option<(String, Value)> {
        let id = e.get("id").or_else(|| e.get("name"))?.to_string();
        let built = BUILTIN.iter().find(|(b, n)| *b == id || *n == id);
        let name = e.get("name").or(built.map(|b| b.1)).unwrap_or(&id).to_string();
        let kept = match built {
            Some((b, _)) => b.to_string(),
            None => {
                self.seq += 1;
                format!("c-a{}", self.seq)
            }
        };
        let mut s = Map::new();
        s.insert("name".into(), json!(name));
        for k in ["group", "font"] {
            if let Some(v) = e.get(k) {
                s.insert(k.into(), json!(v));
            }
        }
        for (k, to, min, max) in [("size", "size", 6.0, 96.0), ("before", "before", 0.0, 6.0), ("after", "after", 0.0, 6.0), ("first", "first", 0.0, 6.0), ("line", "line", 1.0, 3.0), ("open", "open", 0.0, 6.0)] {
            if let Some(v) = self.number(e, k, min, max) {
                s.insert(to.into(), v);
            }
        }
        for k in ["bold", "italic"] {
            if let Some(v) = self.flag(e, k) {
                s.insert(k.into(), json!(v));
            }
        }
        if let Some(c) = self.paint(e, "color") {
            s.insert("color".into(), json!(c));
        }
        if let Some(a) = self.align(e) {
            s.insert("align".into(), json!(a));
        }
        if self.one_of(e, "open-at", &[("first", "first"), ("all", "all")]) == Some("all") {
            s.insert("openAt".into(), json!("all"));
        }
        self.styles.insert(id, kept.clone());
        self.styles.insert(name, kept.clone());
        Some((kept, Value::Object(s)))
    }
    fn page(&mut self, e: &El) -> Value {
        let mut p = Map::new();
        if let Some(v) = self.one_of(e, "paper", &[("a4", "a4"), ("b5", "b5"), ("17x24", "s17"), ("a5", "a5"), ("letter", "letter")]) {
            p.insert("paper".into(), json!(v));
        }
        for (k, to, min, max) in [
            ("top", "top", 5.0, 60.0),
            ("bottom", "bottom", 5.0, 60.0),
            ("side", "side", 5.0, 60.0),
            ("bind", "bind", 0.0, 40.0),
            ("size", "size", 7.0, 30.0),
            ("notes-size", "nsize", 6.0, 24.0),
            ("columns", "mcols", 1.0, 2.0),
            ("notes-columns", "cols", 1.0, 2.0),
        ] {
            if let Some(v) = self.number(e, k, min, max) {
                p.insert(to.into(), v);
            }
        }
        for (k, to) in [("one-sided", "one"), ("header", "head")] {
            if let Some(v) = self.flag(e, k) {
                p.insert(to.into(), json!(v));
            }
        }
        if let Some(v) = self.one_of(e, "numbers", &[("hebrew", "heb"), ("digits", "num"), ("none", "none")]) {
            p.insert("nums".into(), json!(v));
        }
        for (k, to, max) in [("first-number", "start", 9999.0), ("numbers-from", "from", 999.0)] {
            if let Some(v) = self.number(e, k, 1.0, max) {
                self.head.insert(to.into(), v);
            }
        }
        self.layout = self.one_of(e, "layout", LAYOUTS);
        if let Some(l) = self.layout {
            p.insert("lay".into(), json!(l));
        }
        for (k, to, min, max) in [("open-lines", "rows", 0.0, 12.0), ("smallest", "keep", 20.0, 100.0)] {
            if let Some(v) = self.number(e, k, min, max) {
                self.lay.insert(to.into(), v);
            }
        }
        if let Some(v) = self.flag(e, "facing") {
            self.lay.insert("spread".into(), json!(v));
        }
        if let Some(v) = self.one_of(e, "last-line", &[("middle", "m"), ("start", "s")]) {
            self.lay.insert("mid".into(), json!(v == "m"));
        }
        if let Some(v) = self.one_of(e, "main-name", NAME_AT) {
            self.lay.insert("main".into(), json!(v));
        }
        Value::Object(p)
    }
    /// The head or the foot of the pages: what stands in its three places, and how it looks.
    fn page_line(&mut self, e: &El) {
        let up = e.tag == "page-head";
        let places: Vec<Value> = ["inner", "middle", "outer"]
            .iter()
            .map(|k| {
                let v = e.get(k).unwrap_or_default().trim();
                let known = [("", ""), ("none", ""), ("title", "title"), ("author", "author"), ("chapter", "chap"), ("section", "sec"), ("range", "range"), ("number", "num")];
                match known.iter().find(|(w, _)| *w == v) {
                    Some((_, k)) => json!({"k": k}),
                    // anything else is the user's own words
                    None => json!({"k": "text", "t": v}),
                }
            })
            .collect();
        self.head.insert(if up { "head" } else { "foot" }.into(), json!(places));
        if let Some(v) = self.one_of(e, "line", &[("none", "none"), ("thin", "thin"), ("double", "double")]) {
            self.head.insert(if up { "line" } else { "fline" }.into(), json!(v));
        }
        if !up {
            return;
        }
        if let Some(v) = e.get("font") {
            self.head.insert("font".into(), json!(v));
        }
        for (k, min, max) in [("size", 40.0, 160.0), ("gap", 0.0, 20.0)] {
            if let Some(v) = self.number(e, k, min, max) {
                self.head.insert(k.into(), v);
            }
        }
        for (k, to) in [("bold", "bold"), ("on-title", "onTitle"), ("on-chapter", "onOpen")] {
            if let Some(v) = self.flag(e, k) {
                self.head.insert(to.into(), json!(v));
            }
        }
        if let Some(v) = self.flag(e, "two-chapters") {
            self.head.insert("chap".into(), json!(if v { "both" } else { "first" }));
        }
    }
    /// Where one text stands on the pages, and how it looks there. The text is known by its name.
    fn place(&mut self, e: &El) {
        let name = e.get("text").unwrap_or_default();
        let Some(sid) = self.streams.iter().skip(1).find(|s| s.name == name).map(|s| s.id.clone()) else {
            return self.notes.say(e.line, format!("התג <place> מדבר על הטקסט \"{name}\", ואין טקסט בשם הזה"));
        };
        let ats: &[(&str, &'static str)] = &[
            ("under", "foot"),
            ("inner", "in"),
            ("outer", "out"),
            ("beside-top", "tr"),
            ("window", "win"),
            ("window-facing", "winl"),
            ("facing", "left"),
            ("margin-inner", "mrgi"),
            ("margin-outer", "mrgo"),
            ("beside", "beside"),
            ("after", "end"),
            ("none", "none"),
        ];
        let Some(at) = self.one_of(e, "at", ats) else {
            if e.get("at").is_none() {
                self.notes.say(e.line, format!("בתג <place> של \"{name}\" חסר at"));
            }
            return;
        };
        let mut p = Map::from_iter([("sid".to_string(), json!(sid)), ("at".to_string(), json!(at))]);
        if let Some(v) = e.get("font") {
            p.insert("font".into(), json!(v));
        }
        for (k, to, min, max) in [("size", "size", 4.0, 60.0), ("width", "w", 8.0, 60.0), ("columns", "cols", 1.0, 4.0)] {
            if let Some(v) = self.number(e, k, min, max) {
                p.insert(to.into(), v);
            }
        }
        if let Some(v) = self.one_of(e, "name", NAME_AT) {
            p.insert("name".into(), json!(v));
        }
        if let Some(v) = self.one_of(e, "line", &[("none", "none"), ("short", "short"), ("thin", "thin"), ("double", "double")]) {
            p.insert("line".into(), json!(v));
        }
        for k in ["run", "big"] {
            if let Some(v) = self.flag(e, k) {
                p.insert(k.into(), json!(v));
            }
        }
        if self.flag(e, "by-line") == Some(true) {
            p.insert("by".into(), json!("line"));
        }
        self.places.push(Value::Object(p));
    }
    /// A text of the book as its tag says it. The words come later: the texts are known before the first note is read.
    fn declare(&mut self, e: &El) -> usize {
        let kind = self.one_of(e, "kind", &[("main", "main"), ("notes", "notes"), ("commentary", "dh"), ("side", "par"), ("free", "free")]).unwrap_or("free");
        let usual = match kind {
            "main" => "הטקסט הראשי",
            "notes" => "הערות",
            "dh" => "פירוש",
            "par" => "טקסט מקביל",
            _ => "טקסט נוסף",
        };
        let name = e.get("name").unwrap_or(usual).to_string();
        let n = self.add(kind, &name);
        let mut a = Map::new();
        let words: &[(&str, &str, &[(&str, &'static str)])] = &[
            ("mark", "mark", &[("numbers", "num"), ("letters", "let"), ("none", "none")]),
            ("restart", "restart", &[("book", "book"), ("chapter", "chapter")]),
            ("place", "place", &[("foot", "foot"), ("chapter-end", "end"), ("book-end", "endbook")]),
            ("at", "at", &[("side", "side"), ("below", "below")]),
        ];
        for (k, to, w) in words {
            if let Some(v) = self.one_of(e, k, w) {
                a.insert(to.to_string(), json!(v));
            }
        }
        if let Some(v) = e.get("font") {
            a.insert("font".into(), json!(v));
        }
        if let Some(v) = self.number(e, "size", 50.0, 200.0) {
            a.insert("size".into(), v);
        }
        for (pre, to) in [("ref", "rm"), ("num", "nm")] {
            let mut m = Map::new();
            for (k, to) in [("up", "up"), ("bold", "b")] {
                if let Some(v) = self.flag(e, &format!("{pre}-{k}")) {
                    m.insert(to.into(), json!(v));
                }
            }
            if let Some(v) = self.paint(e, &format!("{pre}-color")) {
                m.insert("color".into(), json!(v));
            }
            if let Some(v) = self.number(e, &format!("{pre}-size"), 30.0, 200.0) {
                m.insert("size".into(), v);
            }
            if let Some(v) = self.one_of(e, &format!("{pre}-wrap"), &[("none", ""), ("()", "()"), ("[]", "[]"), (".", "."), (")", ")")]) {
                m.insert("wrap".into(), json!(v));
            }
            if !m.is_empty() {
                a.insert(to.into(), Value::Object(m));
            }
        }
        self.streams[n].attrs = a;
        n
    }
    fn add(&mut self, kind: &'static str, name: &str) -> usize {
        self.seq += 1;
        let id = if kind == "main" { "main".to_string() } else { format!("t{}", self.seq) };
        self.streams.push(Stream { id, kind, name: name.to_string(), attrs: Map::new(), content: Vec::new() });
        self.streams.len() - 1
    }
    /// The text of notes that a note goes to: the one it names, else the first of its kind; made when there is none.
    /// A note on a note goes to a text that stands after its own.
    fn goal(&mut self, e: &El, kind: &'static str, after: usize) -> usize {
        let fits = |n: usize, s: &Stream| s.kind == kind && n > after;
        if let Some(to) = e.get("to").map(str::to_string) {
            if let Some(n) = self.streams.iter().enumerate().position(|(n, s)| s.name == to && fits(n, s)) {
                return n;
            }
            if self.streams.iter().any(|s| s.name == to) {
                let why = if kind == "dh" { "אינו טקסט של פירוש" } else { "אינו טקסט של הערות שעומד אחרי הטקסט שההערה בו" };
                self.notes.say(e.line, format!("\"{to}\" {why}, ולכן נוסף טקסט חדש"));
                return self.add(kind, &format!("{to} (2)"));
            }
            return self.add(kind, &to);
        }
        if let Some(n) = self.streams.iter().enumerate().position(|(n, s)| fits(n, s)) {
            return n;
        }
        self.add(
            kind,
            if kind == "dh" {
                "פירוש"
            } else if after > 0 {
                "הערות על ההערות"
            } else {
                "הערות"
            },
        )
    }

    /* ---------- the words ---------- */

    fn words(&mut self, kids: &[Kid], marks: &[Value], at: At, out: &mut Vec<Value>) {
        for k in kids {
            let e = match k {
                Kid::Text(t) => {
                    let t = squeeze(t);
                    if !t.is_empty() {
                        out.push(if marks.is_empty() { json!({"type": "text", "text": t}) } else { json!({"type": "text", "text": t, "marks": marks}) });
                    }
                    continue;
                }
                Kid::El(e) => e,
            };
            self.check(e);
            let plain = match e.tag.as_str() {
                "b" => Some("strong"),
                "i" => Some("em"),
                "u" => Some("underline"),
                "s" => Some("strike"),
                "sup" => Some("sup"),
                "sub" => Some("sub"),
                "small" => Some("small"),
                _ => None,
            };
            if let Some(m) = plain {
                self.words(&e.kids, &with(marks, mark(m, Value::Null)), at, out);
                continue;
            }
            match e.tag.as_str() {
                "br" => out.push(json!({"type": "hard_break"})),
                "mark" => {
                    let c = self.paint(e, "color").unwrap_or_else(|| "#ffe066".into());
                    self.words(&e.kids, &with(marks, mark("bg", json!({"c": c}))), at, out);
                }
                "span" => {
                    let mut m = marks.to_vec();
                    if let Some(f) = e.get("font") {
                        m = with(&m, mark("font", json!({"f": f})));
                    }
                    if let Some(s) = self.number(e, "size", 6.0, 96.0) {
                        m = with(&m, mark("size", json!({"s": s})));
                    }
                    if let Some(c) = self.paint(e, "color") {
                        m = with(&m, mark("color", json!({"c": c})));
                    }
                    self.words(&e.kids, &m, at, out);
                }
                "a" => {
                    let href = e.get("href").unwrap_or_default().to_string();
                    let web = href.starts_with("http://") || href.starts_with("https://");
                    if !web {
                        self.notes.say(e.line, format!("הקישור \"{href}\" אינו כתובת אינטרנט, והמילים נשארו בלי קישור"));
                    }
                    let m = if web { with(marks, mark("link", json!({"href": href}))) } else { marks.to_vec() };
                    self.words(&e.kids, &m, at, out);
                }
                "side" => {
                    let t = squeeze(&said(e)).trim().to_string();
                    if at != At::Main {
                        self.notes.say(e.line, "כותרת צד עומדת רק בטקסט הראשי. המילים נשארו במקומן.".into());
                        self.words(&e.kids, marks, at, out);
                    } else if !t.is_empty() {
                        out.push(json!({"type": "sideh", "attrs": {"text": t}}));
                    }
                }
                "bookmark" => {
                    if let Some(n) = e.get("name") {
                        out.push(json!({"type": "bmark", "attrs": {"name": n}}));
                    }
                }
                "w" => match e.get("g").map(str::to_string) {
                    Some(g) => self.words(&e.kids, &with(marks, mark("wl", json!({"g": g}))), at, out),
                    None => self.words(&e.kids, marks, at, out),
                },
                "note" => self.note(e, marks, at, out),
                "dh" => {
                    let (said, on): (Vec<&Kid>, Vec<&Kid>) = e.kids.iter().partition(|k| matches!(k, Kid::El(c) if c.tag == "comment"));
                    let mut m = marks.to_vec();
                    if said.is_empty() {
                        self.notes.say(e.line, "בתג <dh> אין <comment>: אין מה לקשור למילים".into());
                    }
                    for c in said {
                        let Kid::El(c) = c else { continue };
                        self.check(c);
                        if at != At::Main {
                            self.beside(c, marks, at, out);
                            continue;
                        }
                        let n = self.goal(c, "dh", 0);
                        let aid = self.aid();
                        m = with(&m, mark("dh", json!({"aid": aid, "sid": self.streams[n].id})));
                        self.put_note(n, &aid, c, At::Other);
                    }
                    for k in on {
                        self.words(std::slice::from_ref(k), &m, at, out);
                    }
                }
                "comment" => {
                    self.notes.say(e.line, "התג <comment> עומד רק בתוך <dh>. המילים נשארו בטקסט, בסוגריים.".into());
                    self.beside(e, marks, at, out);
                }
                // a tag of a paragraph inside a paragraph, or one that is not known: its words stay
                _ => {
                    if is_block(e) && !out.is_empty() {
                        out.push(json!({"type": "hard_break"}));
                    }
                    self.words(&e.kids, marks, at, out);
                }
            }
        }
    }
    fn aid(&mut self) -> String {
        self.seq += 1;
        format!("e{}", self.seq)
    }
    /// words that cannot be a note where they stand: they stay in the text, in brackets
    fn beside(&mut self, e: &El, marks: &[Value], at: At, out: &mut Vec<Value>) {
        out.push(json!({"type": "text", "text": " ["}));
        self.words(&e.kids, marks, at, out);
        out.push(json!({"type": "text", "text": "]"}));
    }
    fn note(&mut self, e: &El, marks: &[Value], at: At, out: &mut Vec<Value>) {
        let after = match at {
            At::Main => 0,
            At::Note(n) => n,
            At::Other => {
                self.notes.say(e.line, "הערה עומדת רק בטקסט הראשי או בתוך הערה אחרת. המילים נשארו במקומן, בסוגריים.".into());
                return self.beside(e, marks, at, out);
            }
        };
        let n = self.goal(e, "notes", after);
        let aid = self.aid();
        out.push(json!({"type": "fnref", "attrs": {"aid": aid, "sid": self.streams[n].id}}));
        // its place among the notes is kept before a note inside it is read
        self.put_note(n, &aid, e, At::Note(n));
    }
    fn put_note(&mut self, n: usize, aid: &str, e: &El, at: At) {
        let place = self.streams[n].content.len();
        self.streams[n].content.push(Value::Null);
        let mut blocks = Vec::new();
        self.blocks(&e.kids, at, &mut blocks);
        // a note holds paragraphs, lists, tables and pictures; a heading in it is a paragraph
        let mut kept = Vec::new();
        for b in blocks {
            match b["type"].as_str().unwrap_or_default() {
                "paragraph" | "bullet_list" | "ordered_list" | "table" | "image" => kept.push(b),
                "heading" => kept.push(json!({"type": "paragraph", "content": b["content"]})),
                "quote" => kept.extend(b["content"].as_array().cloned().unwrap_or_default()),
                _ => {}
            }
        }
        if kept.is_empty() {
            kept.push(json!({"type": "paragraph"}));
        }
        self.streams[n].content[place] = json!({"type": "note", "attrs": {"aid": aid}, "content": kept});
    }

    /* ---------- the paragraphs ---------- */

    fn block_attrs(&mut self, e: &El) -> Map<String, Value> {
        let mut a = Map::new();
        if let Some(s) = e.get("style").map(str::to_string) {
            let id = self.styles.get(&s).cloned().or_else(|| BUILTIN.iter().find(|(b, n)| *b == s || *n == s).map(|(b, _)| b.to_string()));
            match id {
                Some(id) => {
                    if id != "normal" {
                        a.insert("style".into(), json!(id));
                    }
                }
                None => self.notes.say(e.line, format!("הסגנון \"{s}\" לא הוגדר בתג <style>")),
            }
        }
        if let Some(v) = self.align(e) {
            a.insert("align".into(), json!(v));
        }
        if let Some(v) = self.number(e, "indent", 0.0, 8.0) {
            a.insert("indent".into(), json!(v.as_f64().unwrap_or(0.0).round() as i64));
        }
        let mut f = Map::new();
        for (k, to, min, max) in [("before", "b", 0.0, 6.0), ("after", "a", 0.0, 6.0), ("line", "l", 1.0, 3.0), ("first", "f", 0.0, 6.0)] {
            if let Some(v) = self.number(e, k, min, max) {
                f.insert(to.into(), v);
            }
        }
        if !f.is_empty() {
            a.insert("fmt".into(), Value::Object(f));
        }
        for k in ["id", "of"] {
            if let Some(v) = e.get(k) {
                a.insert(k.into(), json!(v));
            }
        }
        a
    }
    /// One paragraph's words, and what may stand among them only as a block of its own (a picture, a list) between its parts.
    fn paragraph(&mut self, kids: &[Kid], kind: &str, attrs: Map<String, Value>, at: At, out: &mut Vec<Value>) {
        let mut line = Vec::new();
        let begun = out.len();
        let flush = |line: &mut Vec<Value>, out: &mut Vec<Value>, last: bool| {
            let w = tidy(std::mem::take(line));
            // an empty paragraph that was written so is an empty line of the book
            if w.is_empty() && !(last && out.len() == begun) {
                return;
            }
            let mut a = attrs.clone();
            if out.len() > begun {
                a.remove("id");
                a.remove("open");
            }
            let mut n = json!({"type": kind, "attrs": a});
            if !w.is_empty() {
                n["content"] = json!(w);
            }
            out.push(n);
        };
        for k in kids {
            match k {
                Kid::El(e) if matches!(e.tag.as_str(), "img" | "ul" | "ol" | "table" | "hr" | "quote" | "pagebreak") => {
                    flush(&mut line, out, false);
                    self.block(e, at, out);
                }
                k => self.words(std::slice::from_ref(k), &[], at, &mut line),
            }
        }
        flush(&mut line, out, true);
    }
    fn blocks(&mut self, kids: &[Kid], at: At, out: &mut Vec<Value>) {
        let mut from = 0;
        for (n, k) in kids.iter().enumerate() {
            let Kid::El(e) = k else { continue };
            if !is_block(e) {
                continue;
            }
            if !blank(&kids[from..n]) {
                self.paragraph(&kids[from..n], "paragraph", Map::new(), at, out);
            }
            from = n + 1;
            self.block(e, at, out);
        }
        if !blank(&kids[from..]) {
            self.paragraph(&kids[from..], "paragraph", Map::new(), at, out);
        }
    }
    fn block(&mut self, e: &El, at: At, out: &mut Vec<Value>) {
        self.check(e);
        match e.tag.as_str() {
            "p" => {
                let mut a = self.block_attrs(e);
                if let Some(v) = self.number(e, "open", 0.0, 6.0) {
                    a.insert("open".into(), json!(v.as_f64().unwrap_or(0.0).round() as i64));
                }
                self.paragraph(&e.kids, "paragraph", a, at, out);
            }
            "title" => {
                let a = Map::from_iter([("style".to_string(), json!("title"))]);
                self.paragraph(&e.kids, "paragraph", a, at, out);
            }
            "h1" | "h2" | "h3" | "h4" => {
                let mut a = self.block_attrs(e);
                a.insert("level".into(), json!(e.tag[1..].parse::<i64>().unwrap_or(1)));
                if let Some(v) = e.get("short").map(str::trim).filter(|v| !v.is_empty()) {
                    a.insert("short".into(), json!(v));
                }
                if let Some(l) = self.one_of(e, "layout", LAYOUTS) {
                    // a chapter's own layout is kept by its heading's id
                    let id = match a.get("id").and_then(|i| i.as_str()) {
                        Some(i) => i.to_string(),
                        None => {
                            self.seq += 1;
                            format!("c{}", self.seq)
                        }
                    };
                    a.insert("id".into(), json!(id));
                    self.parts.insert(id, json!(l));
                }
                self.paragraph(&e.kids, "heading", a, at, out);
            }
            "quote" => {
                let mut inner = Vec::new();
                self.blocks(&e.kids, at, &mut inner);
                let (pars, rest): (Vec<Value>, Vec<Value>) = inner.into_iter().partition(|b| b["type"] == "paragraph");
                if !pars.is_empty() {
                    out.push(json!({"type": "quote", "attrs": {"label": e.get("source").unwrap_or_default()}, "content": pars}));
                }
                out.extend(rest);
            }
            "ul" | "ol" => {
                let mut items = Vec::new();
                for k in &e.kids {
                    match k {
                        Kid::El(li) if li.tag == "li" => {
                            self.check(li);
                            items.push(self.item(&li.kids, at));
                        }
                        k if blank(std::slice::from_ref(k)) => {}
                        k => items.push(self.item(std::slice::from_ref(k), at)),
                    }
                }
                if items.is_empty() {
                    return;
                }
                let kind = self.one_of(e, "kind", &[("numbers", "num"), ("letters", "heb")]).unwrap_or("num");
                out.push(if e.tag == "ul" { json!({"type": "bullet_list", "content": items}) } else { json!({"type": "ordered_list", "attrs": {"kind": kind}, "content": items}) });
            }
            "table" => self.table(e, at, out),
            "img" => {
                let src = e.get("src").unwrap_or_default().rsplit(['/', '\\']).next().unwrap_or_default().to_string();
                if !self.pics.iter().any(|(n, _)| *n == src) {
                    self.notes.say(e.line, format!("התמונה \"{src}\" לא צורפה לקובץ"));
                    return;
                }
                self.used.insert(src.clone());
                let w = self.number(e, "width", 10.0, 4000.0).unwrap_or(json!(0));
                let align = self.one_of(e, "align", &[("right", "right"), ("center", "center"), ("left", "left")]).unwrap_or_default();
                out.push(json!({"type": "image", "attrs": {"src": src, "w": w, "align": align, "alt": e.get("alt").unwrap_or_default()}}));
            }
            "hr" => out.push(json!({"type": "horizontal_rule"})),
            "pagebreak" => out.push(json!({"type": "page_break"})),
            "toc" => out.push(json!({"type": "toc"})),
            "sources" => out.push(json!({"type": "srcindex"})),
            // said at the head of the book, and read there
            "page" | "page-head" | "page-foot" | "place" | "style" => self.notes.say(e.line, format!("התג <{}> עומד רק בתחילת הקובץ, לפני הטקסטים", e.tag)),
            _ => self.blocks(&e.kids, at, out),
        }
    }
    /// a paragraph, and after it paragraphs and lists inside it
    fn item(&mut self, kids: &[Kid], at: At) -> Value {
        let mut c = self.flat(kids, at);
        if c[0]["type"] != "paragraph" {
            c.insert(0, json!({"type": "paragraph"}));
        }
        json!({"type": "list_item", "content": c})
    }
    /// blocks for a place that holds only paragraphs and lists (a list's item, a table's cell)
    fn flat(&mut self, kids: &[Kid], at: At) -> Vec<Value> {
        let mut b = Vec::new();
        self.blocks(kids, at, &mut b);
        let mut out = Vec::new();
        for x in b {
            match x["type"].as_str().unwrap_or_default() {
                "paragraph" | "bullet_list" | "ordered_list" => out.push(x),
                "heading" => out.push(json!({"type": "paragraph", "content": x["content"]})),
                "quote" => out.extend(x["content"].as_array().cloned().unwrap_or_default()),
                k => {
                    let what = if k == "table" { "טבלה" } else { "תמונה או קו" };
                    self.notes.say(0, format!("{what} בתוך תא של טבלה או שורה של רשימה אינה אפשרית, והיא הושמטה"));
                }
            }
        }
        if out.is_empty() {
            out.push(json!({"type": "paragraph"}));
        }
        out
    }
    fn table(&mut self, e: &El, at: At, out: &mut Vec<Value>) {
        /// the rows, also inside <tbody>
        fn rows<'e>(e: &'e El, out: &mut Vec<&'e El>) {
            for k in &e.kids {
                let Kid::El(x) = k else { continue };
                if x.tag == "tr" {
                    out.push(x);
                } else if CLEAR.contains(&x.tag.as_str()) {
                    rows(x, out);
                }
            }
        }
        let mut trs = Vec::new();
        rows(e, &mut trs);
        let mut made = Vec::new();
        for tr in trs {
            let mut cells = Vec::new();
            for k in &tr.kids {
                let Kid::El(c) = k else { continue };
                if c.tag != "td" && c.tag != "th" {
                    continue;
                }
                self.check(c);
                let mut a = Map::new();
                for k in ["colspan", "rowspan"] {
                    if let Some(v) = self.number(c, k, 1.0, 200.0) {
                        a.insert(k.into(), v);
                    }
                }
                if let Some(v) = self.paint(c, "bg") {
                    a.insert("bg".into(), json!(v));
                }
                let content = self.flat(&c.kids, at);
                cells.push(json!({"type": if c.tag == "th" { "table_header" } else { "table_cell" }, "attrs": a, "content": content}));
            }
            if !cells.is_empty() {
                made.push(json!({"type": "table_row", "content": cells}));
            }
        }
        if !made.is_empty() {
            out.push(json!({"type": "table", "content": made}));
        }
    }
}
/// all the words inside a tag
fn said(e: &El) -> String {
    e.kids
        .iter()
        .map(|k| {
            if let Kid::El(x) = k {
                said(x)
            } else if let Kid::Text(t) = k {
                t.clone()
            } else {
                String::new()
            }
        })
        .collect()
}

/// A book read from the easy form.
pub(crate) struct Made {
    pub title: String,
    pub author: String,
    pub body: Value,
    /// the pictures the text shows, by their place among those that came
    pub pics: Vec<usize>,
    /// what was not as the instructions say, each with its line; for the user, and for the AI that wrote it
    pub notes: Vec<String>,
}

/// The side by side texts: a paragraph that names none stands against the one in its place, when none of them names any.
fn pair(streams: &mut [Stream], notes: &mut Notes) {
    let block = |b: &Value| matches!(b["type"].as_str(), Some("paragraph" | "heading"));
    let Some((main, others)) = streams.split_first_mut() else { return };
    if !others.iter().any(|s| s.kind == "par") {
        return;
    }
    let mut ids = Vec::new();
    for (n, b) in main.content.iter_mut().filter(|b| block(b)).enumerate() {
        if b["attrs"]["id"].as_str().is_none() {
            b["attrs"]["id"] = json!(format!("m{}", n + 1));
        }
        ids.push(b["attrs"]["id"].as_str().unwrap_or_default().to_string());
    }
    let known: HashSet<&String> = ids.iter().collect();
    for s in others.iter_mut().filter(|s| s.kind == "par") {
        let bs: Vec<&mut Value> = s.content.iter_mut().filter(|b| block(b)).collect();
        if bs.iter().any(|b| b["attrs"]["of"].is_string()) {
            for b in bs {
                if let Some(of) = b["attrs"]["of"].as_str().filter(|of| !known.contains(&of.to_string())) {
                    notes.say(0, format!("בטקסט \"{}\" יש of=\"{of}\", ואין בטקסט הראשי פסקה שזה ה־id שלה", s.name));
                }
            }
            continue;
        }
        if bs.len() != ids.len() {
            notes.say(0, format!("בטקסט \"{}\" יש {} פסקאות ובטקסט הראשי {}. הן הוצמדו לפי הסדר, ויש לבדוק את ההתאמה.", s.name, bs.len(), ids.len()));
        }
        for (n, b) in bs.into_iter().enumerate() {
            if let Some(id) = ids.get(n).or(ids.last()) {
                b["attrs"]["of"] = json!(id);
            }
        }
    }
}

pub(crate) fn read(book: &Easy) -> Made {
    let mut notes = Notes::default();
    let top = tree(&book.text, &mut notes);
    let mut m = Make { notes, streams: Vec::new(), styles: HashMap::new(), pics: &book.pics, used: HashSet::new(), seq: 0, head: Map::new(), layout: None, lay: Map::new(), places: Vec::new(), parts: Map::new() };
    let empty = El { tag: "sefer".into(), attrs: Vec::new(), kids: Vec::new(), line: 1 };
    let root = top.kids.iter().find_map(|k| if let Kid::El(e) = k { (e.tag == "sefer").then_some(e) } else { None }).unwrap_or(&empty);
    m.check(root);
    // first what the book is made of: its styles, its page and its texts, wherever they were written
    let (mut styles, mut page, mut main) = (Map::new(), Value::Null, None);
    let mut texts: Vec<(usize, &El)> = Vec::new();
    let mut places: Vec<&El> = Vec::new();
    m.add("main", "הטקסט הראשי");
    for k in &root.kids {
        let Kid::El(e) = k else { continue };
        match e.tag.as_str() {
            "style" => {
                m.check(e);
                if let Some((id, s)) = m.style(e) {
                    styles.insert(id, s);
                } else {
                    m.notes.say(e.line, "לסגנון אין id".into());
                }
            }
            "page" => {
                m.check(e);
                page = m.page(e);
            }
            "page-head" | "page-foot" => {
                m.check(e);
                m.page_line(e);
            }
            "place" => {
                m.check(e);
                places.push(e);
            }
            "text" => {
                m.check(e);
                if e.get("kind") == Some("main") && main.is_none() {
                    main = Some(e);
                    if let Some(n) = e.get("name") {
                        m.streams[0].name = n.to_string();
                    }
                    continue;
                }
                if e.get("kind") == Some("main") {
                    m.notes.say(e.line, "יש יותר מטקסט ראשי אחד. השני נוסף כטקסט נפרד.".into());
                    let n = m.add("free", e.get("name").unwrap_or("טקסט נוסף"));
                    texts.push((n, e));
                    continue;
                }
                let n = m.declare(e);
                texts.push((n, e));
            }
            _ => {}
        }
    }
    // the main text: its notes and commentaries go to their texts as they are met
    let mut blocks = Vec::new();
    match main {
        Some(e) => m.blocks(&e.kids, At::Main, &mut blocks),
        None => {
            m.notes.say(root.line, "אין בקובץ <text kind=\"main\">. מה שנכתב מחוץ לטקסטים הוא הטקסט הראשי.".into());
            for k in &root.kids {
                if !matches!(k, Kid::El(e) if ["text", "page", "page-head", "page-foot", "place", "style"].contains(&e.tag.as_str())) {
                    m.blocks(std::slice::from_ref(k), At::Main, &mut blocks);
                }
            }
        }
    }
    m.streams[0].content = blocks;
    for (n, e) in texts {
        let kind = m.streams[n].kind;
        if blank(&e.kids) {
            continue;
        }
        let mut b = Vec::new();
        m.blocks(&e.kids, At::Other, &mut b);
        if kind == "notes" || kind == "dh" {
            // words written inside a text of notes, with no place in the main text: a text of its own keeps them
            m.notes.say(e.line, format!("ב\"{}\" נכתבו מילים בתוך התג <text>. הערות ופירוש נכתבים במקומם בטקסט הראשי, ולכן המילים נוספו כטקסט נפרד.", m.streams[n].name));
            let name = format!("{} (בלי מקום)", m.streams[n].name);
            let n = m.add("free", &name);
            m.streams[n].content = b;
        } else {
            m.streams[n].content = b;
        }
    }
    for e in places {
        m.place(e);
    }
    let Make { mut streams, mut notes, used, head, layout, mut lay, places, parts, .. } = m;
    if !places.is_empty() {
        lay.insert("places".into(), json!(places));
    }
    for (k, v) in [("hf", head), ("parts", parts), ("lays", if lay.is_empty() { Map::new() } else { Map::from_iter([(layout.unwrap_or("notes").to_string(), Value::Object(lay))]) })] {
        if !v.is_empty() {
            if !page.is_object() {
                page = json!({});
            }
            page[k] = Value::Object(v);
        }
    }
    pair(&mut streams, &mut notes);
    for (n, _) in book.pics.iter().filter(|(n, _)| !used.contains(n)) {
        notes.say(0, format!("התמונה \"{n}\" צורפה לקובץ ואינה מופיעה בטקסט"));
    }
    let content: Vec<Value> = streams
        .into_iter()
        .map(|s| {
            let mut a = s.attrs;
            a.insert("id".into(), json!(s.id));
            a.insert("kind".into(), json!(s.kind));
            a.insert("name".into(), json!(s.name));
            let c = if s.content.is_empty() { vec![json!({"type": "paragraph"})] } else { s.content };
            json!({"type": "stream", "attrs": a, "content": c})
        })
        .collect();
    let mut body = json!({"v": 1, "doc": {"type": "doc", "content": content}, "styles": styles});
    if page.is_object() {
        body["page"] = page;
    }
    let mut list: Vec<String> = notes.list.into_iter().map(|s| s.trim_start_matches("שורה 0: ").to_string()).collect();
    if notes.more > 0 {
        list.push(format!("ועוד {} הערות", notes.more));
    }
    let pics = book.pics.iter().enumerate().filter(|(_, (n, _))| used.contains(n)).map(|(n, _)| n).collect();
    Made { title: root.get("title").unwrap_or("ספר חדש").to_string(), author: root.get("author").unwrap_or_default().to_string(), body, pics, notes: list }
}

/// The instructions for an AI program: how a Word file becomes a book in this form, and everything there is in it.
pub(crate) fn guide() -> String {
    include_str!("ai_book.md").replace("@@APP_NAME@@", env!("OK_APP_NAME")).replace("@@PACK_EXT@@", PACK_EXT)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn easy(s: &str) -> Made {
        read(&find(s.as_bytes()).expect("a book of the easy form"))
    }
    fn body(s: &str) -> Made {
        easy(&format!("<sefer title=\"ת\"><text kind=\"main\">{s}</text></sefer>"))
    }
    /// every node of a kind, in the order of the book
    fn all<'v>(v: &'v Value, kind: &str, out: &mut Vec<&'v Value>) {
        if v["type"] == kind {
            out.push(v);
        }
        for k in v["content"].as_array().into_iter().flatten() {
            all(k, kind, out);
        }
    }
    fn of<'v>(m: &'v Made, kind: &str) -> Vec<&'v Value> {
        let mut out = Vec::new();
        all(&m.body["doc"], kind, &mut out);
        out
    }
    fn words(v: &Value) -> String {
        let mut t = Vec::new();
        all(v, "text", &mut t);
        t.iter().map(|x| x["text"].as_str().unwrap_or_default()).collect()
    }

    #[test]
    fn the_instructions_tell_every_tag_and_their_examples_are_read_with_no_remark() {
        let g = guide();
        assert!(!g.contains("@@"));
        let mut n = 0;
        for ex in g.split("```xml").skip(1) {
            let ex = ex.split("```").next().unwrap();
            let m = easy(ex);
            assert!(m.notes.is_empty(), "{:?}\n{ex}", m.notes);
            assert!(words(&m.body["doc"]).split_whitespace().count() > 5);
            n += 1;
        }
        assert!(n >= 5);
        for (tag, attrs) in TAGS {
            assert!(g.contains(&format!("<{tag}")) || (tag.starts_with('h') && tag.len() == 2 && g.contains(&format!("`{tag}`"))), "<{tag}> is not told");
            for a in *attrs {
                assert!(g.contains(&format!("`{a}`")) || g.contains(&format!("{a}=\"")), "{a} of <{tag}> is not told");
            }
        }
    }

    #[test]
    fn notes_commentaries_and_a_text_beside_go_to_their_texts() {
        let g = guide();
        let ex = |title: &str| g.split("```xml").map(|x| x.split("```").next().unwrap()).find(|x| x.contains(&format!("title=\"{title}\""))).unwrap().to_string();
        let m = easy(&ex("דוגמה להערות"));
        let texts = m.body["doc"]["content"].as_array().unwrap();
        assert_eq!(texts.iter().map(|s| s["attrs"]["name"].as_str().unwrap()).collect::<Vec<_>>(), ["הטקסט הראשי", "הערות", "מקורות"]);
        // the note on a note stands before the source that comes after it in the text
        assert_eq!(texts[2]["content"].as_array().unwrap().iter().map(words).collect::<Vec<_>>(), ["מקור הדברים שבהערה.", "פסקה ראשונה.פסקה שנייה."]);
        assert_eq!(texts[1]["attrs"]["rm"], json!({"up": false, "size": 80, "wrap": "()"}));
        let refs = of(&m, "fnref");
        assert_eq!(refs[0]["attrs"]["aid"], texts[1]["content"][0]["attrs"]["aid"]);

        let m = easy(&ex("דוגמה לפירוש"));
        let dh = of(&m, "text").into_iter().find(|t| t["text"] == "המילים שעליהן הפירוש").unwrap();
        assert_eq!(dh["marks"].as_array().unwrap().len(), 2);

        let m = easy(&ex("דוגמה לטקסט מקביל"));
        assert_eq!(m.body["doc"]["content"][1]["content"][2]["attrs"]["of"], "a2");
        // with no names, by their order
        let m = easy("<sefer title='x'><text kind='main'><p>א</p><h2>ב</h2></text><text kind='side'><p>1</p><p>2</p></text></sefer>");
        assert!(m.notes.is_empty(), "{:?}", m.notes);
        assert_eq!(m.body["doc"]["content"][1]["content"][1]["attrs"]["of"], m.body["doc"]["content"][0]["content"][1]["attrs"]["id"]);
    }

    #[test]
    fn what_an_ai_does_wrong_is_told_and_no_word_is_dropped() {
        let m = body("<p>רש\"י ותוס' & עוד < כאן&nbsp;<foo>מילים</foo> <b>מודגש<p>פסקה <note>הערה</p><h2 style=\"אין\" zzz=\"1\">כותרת</h2><span color='צבע'>חופשי</span>");
        let t = words(&m.body["doc"]);
        for w in ["רש\"י ותוס' & עוד < כאן\u{a0}מילים", "מודגש", "פסקה", "הערה", "כותרת", "חופשי"] {
            assert!(t.contains(w), "{w}: {t}");
        }
        for w in ["<foo>", "<b>", "zzz", "אין", "צבע", "<note>"] {
            assert!(m.notes.iter().any(|n| n.contains(w)), "{w}: {:?}", m.notes);
        }
        assert!(m.notes.iter().all(|n| n.starts_with("שורה 1: ")));
        // cut off in the middle, with a fence and a word of the AI before it
        let m = easy("הנה הקובץ:\n```xml\n<?xml version=\"1.0\"?>\n<sefer title=\"שו\"ת\">\n<text kind=\"main\">\n<p>אחד</p>\n<p>שנ");
        assert_eq!((m.title.as_str(), words(&m.body["doc"]).as_str()), ("שו\"ת", "אחדשנ"));
        assert!(m.notes.iter().any(|n| n.starts_with("שורה 7: ") && n.contains("נקטע")), "{:?}", m.notes);
        // a note where there can be none
        let m = easy("<sefer title='x'><text kind='main'><p>א</p></text><text kind='free'><p>ב<note>ג</note></p></text></sefer>");
        assert_eq!(words(&m.body["doc"]["content"][1]), "ב [ג]");
        assert_eq!(m.notes.len(), 1);
        assert!(find("סתם טקסט".as_bytes()).is_none());
    }

    /// The page as the instructions tell it is what the pages read (`pageConf` of setter.ts).
    #[test]
    fn the_layout_of_the_pages_and_every_texts_place() {
        let g = guide();
        let ex = g.split("```xml").skip(1).map(|x| x.split("```").next().unwrap()).find(|x| x.contains("<place ")).unwrap();
        let m = easy(ex);
        let p = &m.body["page"];
        assert_eq!(p["lay"], "gemara");
        let texts = m.body["doc"]["content"].as_array().unwrap();
        let sid = |n: &str| texts.iter().find(|t| t["attrs"]["name"] == n).unwrap()["attrs"]["id"].clone();
        let places = p["lays"]["gemara"]["places"].as_array().unwrap();
        assert_eq!((&places[0]["sid"], &places[0]["at"]), (&sid("פירוש ראשון"), &json!("in")));
        assert!(places.iter().any(|x| x["sid"] == sid("מקורות") && x["at"] == "mrgo"));
        assert_eq!(p["hf"]["head"], json!([{"k": "chap"}, {"k": "title"}, {"k": "num"}]));
        assert_eq!(p["hf"]["foot"][1], json!({"k": "text", "t": "לעילוי נשמת"}));
        // a chapter with a layout and a short name of its own
        let h = of(&m, "heading");
        let own = h.iter().find(|h| h["attrs"].get("short").is_some()).unwrap();
        assert_eq!(p["parts"][own["attrs"]["id"].as_str().unwrap()], "notes");
        // a source and its translation on one page, line against line
        let ex = g.split("```xml").skip(1).map(|x| x.split("```").next().unwrap()).find(|x| x.contains("by-line")).unwrap();
        let m2 = easy(ex);
        assert!(m2.notes.is_empty(), "{:?}", m2.notes);
        let f = &m2.body["page"]["lays"]["face"];
        assert_eq!((&f["spread"], &f["places"][0]["at"], &f["places"][0]["by"]), (&json!(false), &json!("left"), &json!("line")));
        let m = easy("<sefer title='x'><place text='אין' at='under'/><text kind='main'><p>א</p></text></sefer>");
        assert!(m.notes.len() == 1 && m.notes[0].contains("<place>") && m.body.get("page").is_none(), "{:?}", m.notes);
    }

    #[test]
    fn spaces_marks_and_what_stands_inside_a_paragraph() {
        let m = body("<p>\n  אחד <b> שניים </b>\n שלושה<note>ה</note> .<br/> ארבע </p><p>לפני<img src=\"a.png\"/>אחרי</p><p><span font='A'>x<span font='B'>y</span></span></p>");
        let p = of(&m, "paragraph");
        assert_eq!(words(p[0]), "אחד שניים שלושה .ארבע");
        assert_eq!(m.notes.len(), 1, "the picture was not there: {:?}", m.notes);
        assert_eq!((words(p[1]).as_str(), words(p[2]).as_str()), ("לפני", "אחרי"));
        assert_eq!(p[3]["content"][1]["marks"], json!([{"type": "font", "attrs": {"f": "B"}}]));
    }
}
