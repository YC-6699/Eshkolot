//! MAM's introduction as a book of the library אשכולות (the owner's decision, Dec 2026: the notes of MAM's
//! Bible point to it, and they must open it inside the program). The source is MAM-basics' own mirror of the
//! introduction's pages on Hebrew Wikisource (`in/mam-ws-intro/*.mediawiki`, CC BY-SA 4.0, the revisions in its
//! `manifest.json`), made into ONE book at every build: the summary, the five chapters and the appendices, each a
//! `<h2>`, their headings `<h3>`…`<h6>`. Only the wikitext these pages use is read: headings, paragraphs, lists,
//! tables, bold and italic, links, footnotes (`{{הערה}}`, `<ref>`), the sections transcluded from one page into
//! another (`{{#קטע:…}}`), and the templates they use, each written as its own Wikisource page draws it (taken
//! from those pages, Dec 2026). A template it does not know is listed in the report and its words are kept.
//! Links stay Wikisource's addresses: the reader opens the ones into this book and into the Bible inside the
//! program (`87-mam-intro.ts`), every other in the browser. An anchor of the page (`{{עוגן}}`) is kept as an empty
//! `span.mamanc` with its name in `data-a`, so a link to it finds its place.

use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

/// The work id of the book.
pub const WORK: &str = "eshkolot:מבוא למקרא על פי המסורה";
/// Its title.
pub const TITLE: &str = "מבוא למקרא על פי המסורה";
/// The base of the pages' names on Wikisource.
const BASE: &str = "ויקיטקסט:מבוא למקרא על פי המסורה";
/// The pages of the book, in order: the mirror's file, the page's name under BASE.
const PAGES: [(&str, &str); 7] = [("summary", "תקציר"), ("ch1", "פרק א"), ("ch2", "פרק ב"), ("ch3", "פרק ג"), ("ch4", "פרק ד"), ("ch5", "פרק ה"), ("appendices", "נספחים")];
/// The other pages of the mirror, read only for what the book's pages take from them.
const OTHER: [(&str, &str); 2] = [("root", ""), ("index-aleppo", "מפתח לכתר ארם צובה")];

/// The book: its lines, and a report of what was read.
pub struct Intro {
    pub lines: Vec<String>,
    pub report: Value,
}

const NOTE_OPEN: char = '\u{E002}';
const NOTE_CLOSE: char = '\u{E003}';
const KEEP_OPEN: char = '\u{E000}';
const KEEP_CLOSE: char = '\u{E001}';

struct Ctx<'a> {
    /// raw wikitext of every page by its name (without BASE)
    raw: &'a HashMap<String, String>,
    /// the page being read (its name without BASE), for links to `#anchor`
    page: String,
    notes: Vec<String>,
    kept: Vec<String>,
    unknown: BTreeMap<String, usize>,
    /// the title the page gives itself (`{{מבוא למקרא על פי המסורה|…}}`)
    title: Option<String>,
    depth: usize,
}

/// Reads the mirror folder (`in/mam-ws-intro`); None when it is not there.
pub fn read(dir: &Path) -> Result<Option<Intro>> {
    if !dir.join("ch1.mediawiki").exists() {
        return Ok(None);
    }
    let mut raw = HashMap::new();
    for (f, name) in PAGES.iter().chain(OTHER.iter()) {
        let p = dir.join(format!("{f}.mediawiki"));
        if let Ok(t) = std::fs::read_to_string(&p) {
            raw.insert(name.to_string(), t);
        }
    }
    let manifest: Value = std::fs::read_to_string(dir.join("manifest.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let mut lines = vec![format!("<h1>{TITLE}</h1>")];
    let newest = manifest["pages"].as_object().into_iter().flatten().filter_map(|(_, p)| p["timestamp"].as_str()).max().map(|t| t.chars().take(10).collect::<String>());
    lines.push(format!("<small>המבוא למהדורת \"מקרא על פי המסורה\", מתוך ויקיטקסט (he.wikisource.org), ברישיון CC BY-SA 4.0. כותביו רשומים בהיסטוריית הדפים שם{}.</small>", newest.map(|d| format!("; נוסח הדפים מ־{d}")).unwrap_or_default()));
    let mut unknown: BTreeMap<String, usize> = BTreeMap::new();
    let mut notes = 0usize;
    for (f, name) in PAGES {
        let Some(src) = raw.get(name) else { anyhow::bail!("MAM's introduction: the page {f} is missing") };
        let mut cx = Ctx { raw: &raw, page: name.to_string(), notes: vec![], kept: vec![], unknown: BTreeMap::new(), title: None, depth: 0 };
        let body = page_lines(&mut cx, src).with_context(|| format!("MAM's introduction, the page {name}"))?;
        let title = cx.title.clone().unwrap_or_else(|| name.to_string());
        lines.push(format!("<h2>{}</h2>", strip_tags(&title)));
        lines.extend(body);
        notes += cx.notes.len();
        for (k, v) in cx.unknown {
            *unknown.entry(k).or_default() += v;
        }
    }
    let report = json!({ "lines": lines.len(), "notes": notes, "unknown_templates": unknown, "revisions": manifest["pages"] });
    Ok(Some(Intro { lines, report }))
}

// ---------------------------------------------------------------- the page

fn page_lines(cx: &mut Ctx, src: &str) -> Result<Vec<String>> {
    let t = pre(cx, src);
    let t = transclude(cx, &t, 0);
    let t = expand(cx, &t);
    let t = refs(cx, &t);
    let mut out = vec![];
    let mut para: Vec<String> = vec![];
    let mut numbers: Vec<usize> = vec![];
    let lines: Vec<&str> = t.split('\n').collect();
    let mut i = 0;
    let flush = |para: &mut Vec<String>, out: &mut Vec<String>, cx: &mut Ctx| {
        if !para.is_empty() {
            let l = inline(cx, &para.join(" "));
            if !l.trim().is_empty() {
                out.push(l.trim().to_string());
            }
            para.clear();
        }
    };
    while i < lines.len() {
        let l = lines[i].trim_end();
        let lt = l.trim_start();
        // a table: every row of it into one line
        if lt.starts_with("{|") {
            flush(&mut para, &mut out, cx);
            let mut j = i;
            let mut depth = 0;
            let mut rows = vec![];
            while j < lines.len() {
                let x = lines[j].trim();
                if x.starts_with("{|") {
                    depth += 1;
                }
                rows.push(x.to_string());
                if x.starts_with("|}") {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                j += 1;
            }
            out.push(table(cx, &rows));
            i = j + 1;
            numbers.clear();
            continue;
        }
        if lt.is_empty() {
            flush(&mut para, &mut out, cx);
            numbers.clear();
            i += 1;
            continue;
        }
        if let Some((lv, text)) = heading(lt) {
            flush(&mut para, &mut out, cx);
            numbers.clear();
            let h = (lv + 1).clamp(3, 6);
            let text = inline(cx, text);
            out.push(format!("<h{h}>{}</h{h}>", text.trim()));
            i += 1;
            continue;
        }
        let marks: String = lt.chars().take_while(|c| matches!(c, '*' | '#' | ':' | ';')).collect();
        if !marks.is_empty() {
            flush(&mut para, &mut out, cx);
            let rest = lt[marks.len()..].trim();
            let depth = marks.chars().count();
            numbers.truncate(depth);
            while numbers.len() < depth {
                numbers.push(0);
            }
            let last = marks.chars().last().unwrap_or('*');
            let lead = "\u{2003}".repeat(depth - 1);
            let head = match last {
                '#' => {
                    numbers[depth - 1] += 1;
                    format!("{}. ", numbers[depth - 1])
                }
                '*' => "• ".to_string(),
                _ => String::new(),
            };
            let indent = if last == ':' { "\u{2003}".repeat(depth) } else { lead };
            let body = inline(cx, rest);
            if !body.trim().is_empty() || !head.is_empty() {
                out.push(format!("{indent}{head}{}", body.trim()));
            }
            i += 1;
            continue;
        }
        numbers.clear();
        para.push(lt.to_string());
        i += 1;
    }
    flush(&mut para, &mut out, cx);
    Ok(out.into_iter().filter(|l| !strip_tags(l).trim().is_empty() || l.contains("mamanc")).collect())
}

/// Comments, `<nowiki>` (kept as it is written), the sections' marks, the list of notes.
fn pre(cx: &mut Ctx, s: &str) -> String {
    let mut t = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find("<!--") {
        t.push_str(&rest[..a]);
        rest = match rest[a..].find("-->") {
            Some(b) => &rest[a + b + 3..],
            None => "",
        };
    }
    t.push_str(rest);
    let mut out = String::with_capacity(t.len());
    let mut rest = t.as_str();
    while let Some(a) = rest.find("<nowiki>") {
        out.push_str(&rest[..a]);
        let after = &rest[a + 8..];
        let (inner, next) = match after.find("</nowiki>") {
            Some(b) => (&after[..b], &after[b + 9..]),
            None => (after, ""),
        };
        cx.kept.push(esc(inner));
        out.push(KEEP_OPEN);
        out.push_str(&(cx.kept.len() - 1).to_string());
        out.push(KEEP_CLOSE);
        rest = next;
    }
    out.push_str(rest);
    // the marks of the sections (`<קטע התחלה=…/>`, `<קטע סוף=…/>`) and the list of notes
    let mut t = String::with_capacity(out.len());
    let mut rest = out.as_str();
    while let Some(a) = rest.find("<קטע ") {
        t.push_str(&rest[..a]);
        rest = match rest[a..].find('>') {
            Some(b) => &rest[a + b + 1..],
            None => "",
        };
    }
    t.push_str(rest);
    t.replace("<references/>", "").replace("<references />", "")
}

/// `{{#קטע:<page>|<section>}}`: a section of a page of the introduction put in its place; a verse of the Bible
/// becomes its reference, which the reader links to the Bible.
fn transclude(cx: &mut Ctx, s: &str, depth: usize) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    const OPEN: &str = "{{#קטע:";
    while let Some(a) = rest.find(OPEN) {
        out.push_str(&rest[..a]);
        let Some(end) = rest[a..].find("}}") else {
            out.push_str(&rest[a..]);
            return out;
        };
        let inner = &rest[a + OPEN.len()..a + end];
        rest = &rest[a + end + 2..];
        let (page, sect) = inner.split_once('|').unwrap_or((inner, ""));
        let (page, sect) = (page.trim(), sect.trim());
        let name = page.strip_prefix(BASE).map(|p| p.trim_start_matches('/').to_string());
        if let Some(name) = name {
            if let (Some(src), true) = (cx.raw.get(&name), depth < 3) {
                let src = src.clone();
                if let Some(part) = section(&src, sect) {
                    let part = pre(cx, &part);
                    out.push_str(&transclude(cx, &part, depth + 1));
                    continue;
                }
            }
            *cx.unknown.entry(format!("#קטע:{page}|{sect}")).or_default() += 1;
            continue;
        }
        // "עזרא ב/טעמים" | "סו" → (עזרא ב, סו)
        if let Some(chap) = page.strip_suffix("/טעמים") {
            out.push_str(&format!("({chap}, {sect})"));
            continue;
        }
        *cx.unknown.entry(format!("#קטע:{page}")).or_default() += 1;
    }
    out.push_str(rest);
    out
}

/// The text between `<קטע התחלה=name/>` and `<קטע סוף=name/>`.
fn section(src: &str, name: &str) -> Option<String> {
    let mut start = None;
    for open in [format!("<קטע התחלה={name}/>"), format!("<קטע התחלה={name} />"), format!("<קטע התחלה=\"{name}\"/>")] {
        if let Some(a) = src.find(&open) {
            start = Some(a + open.len());
            break;
        }
    }
    let a = start?;
    let end = [format!("<קטע סוף={name}/>"), format!("<קטע סוף={name} />"), format!("<קטע סוף=\"{name}\"/>")].iter().filter_map(|c| src[a..].find(c.as_str())).min()?;
    Some(src[a..a + end].to_string())
}

fn heading(l: &str) -> Option<(usize, &str)> {
    let n = l.chars().take_while(|&c| c == '=').count();
    if !(2..=6).contains(&n) {
        return None;
    }
    let t = l.trim_end();
    let m = t.chars().rev().take_while(|&c| c == '=').count();
    if m < n || t.len() < 2 * n {
        return None;
    }
    Some((n, t[n..t.len() - n].trim()))
}

// ---------------------------------------------------------------- templates

/// Expands every `{{…}}` of the text, innermost first.
fn expand(cx: &mut Ctx, s: &str) -> String {
    cx.depth += 1;
    let mut out = String::with_capacity(s.len());
    let b = s.as_bytes();
    let mut i = 0;
    let mut last = 0;
    while i + 1 < b.len() {
        if b[i] == b'{' && b[i + 1] == b'{' && !(i + 2 < b.len() && b[i + 2] == b'{') {
            if let Some(end) = matching(s, i) {
                out.push_str(&s[last..i]);
                let inner = &s[i + 2..end];
                let v = if cx.depth > 20 { String::new() } else { template(cx, inner) };
                out.push_str(&v);
                i = end + 2;
                last = i;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&s[last..]);
    cx.depth -= 1;
    out
}

/// The index of the `}}` that closes the `{{` at `i`.
fn matching(s: &str, i: usize) -> Option<usize> {
    let b = s.as_bytes();
    let mut d = 0i32;
    let mut j = i;
    while j + 1 < b.len() {
        if b[j] == b'{' && b[j + 1] == b'{' {
            d += 1;
            j += 2;
            continue;
        }
        if b[j] == b'}' && b[j + 1] == b'}' {
            d -= 1;
            if d == 0 {
                return Some(j);
            }
            j += 2;
            continue;
        }
        j += 1;
    }
    None
}

/// Splits the arguments of a template at its own `|` (not those inside `{{…}}` or `[[…]]`).
fn split_args(s: &str) -> Vec<&str> {
    let b = s.as_bytes();
    let (mut d, mut l) = (0i32, 0i32);
    let mut out = vec![];
    let mut start = 0;
    let mut j = 0;
    while j < b.len() {
        let two = |x: u8| j + 1 < b.len() && b[j] == x && b[j + 1] == x;
        if two(b'{') {
            d += 1;
            j += 2;
            continue;
        }
        if two(b'}') {
            d -= 1;
            j += 2;
            continue;
        }
        if two(b'[') {
            l += 1;
            j += 2;
            continue;
        }
        if two(b']') {
            l -= 1;
            j += 2;
            continue;
        }
        if b[j] == b'|' && d == 0 && l == 0 {
            out.push(&s[start..j]);
            start = j + 1;
        }
        j += 1;
    }
    out.push(&s[start..]);
    out
}

struct Args {
    pos: Vec<String>,
    named: HashMap<String, String>,
}

impl Args {
    fn get(&self, k: &str) -> Option<&str> {
        if let Some(v) = self.named.get(k) {
            return Some(v);
        }
        k.parse::<usize>().ok().and_then(|n| self.pos.get(n.wrapping_sub(1))).map(String::as_str)
    }
    fn at(&self, k: &str) -> &str {
        self.get(k).unwrap_or("")
    }
}

const GRAY: &str = "<span style=\"color:gray\">";

fn template(cx: &mut Ctx, inner: &str) -> String {
    let parts = split_args(inner);
    let name = parts[0].trim();
    let name = name.strip_prefix("תבנית:").unwrap_or(name).trim();
    let mut a = Args { pos: vec![], named: HashMap::new() };
    for p in &parts[1..] {
        let v = expand(cx, p);
        match p.find('=') {
            Some(e) if is_name(&p[..e]) => {
                let k = p[..e].trim().to_string();
                let v = expand(cx, &p[e + 1..]);
                a.named.insert(k, v.trim().to_string());
            }
            _ => a.pos.push(v),
        }
    }
    // a positional argument written as "1=…" counts as the first
    for k in ["1", "2", "3"] {
        if let Some(v) = a.named.remove(k) {
            let n: usize = k.parse().unwrap_or(1);
            while a.pos.len() < n {
                a.pos.push(String::new());
            }
            a.pos[n - 1] = v;
        }
    }
    let gray = |s: &str| format!("{GRAY}{s}</span>");
    match name {
        "הערה" => {
            cx.notes.push(a.at("1").trim().to_string());
            format!("{NOTE_OPEN}{}{NOTE_CLOSE}", cx.notes.len() - 1)
        }
        "=" => "=".into(),
        "!" => "|".into(),
        "ש" | "ר3" => "<br>".into(),
        "ר1" => "<br>\u{2003}\u{2003}".into(),
        "ר2" => "<br>\u{2003}\u{2003}\u{2003}\u{2003}".into(),
        "ר0" | "ר4" => " ".into(),
        "קו תחתי" | "קו תחתון" => format!("<u>{}</u>", a.at("1")),
        "כתב עילי" => format!("<sup><small><small>{}</small></small></sup>", a.at("1")),
        "מ:אות תלויה" | "אות תלויה במקרא" => format!("<sup>{}</sup>", a.at("1")),
        "צבע גופן" => {
            let c = match a.at("1").trim() {
                "אפור" => "gray",
                "אדום" => "red",
                "כחול" => "blue",
                "ירוק" => "green",
                _ => "",
            };
            if c.is_empty() {
                a.at("2").to_string()
            } else {
                format!("<span style=\"color:{c}\">{}</span>", a.at("2"))
            }
        }
        "מ:מקף אפור" => gray("־"),
        "מ:לגרמיה" => format!("\u{2009}<b>׀</b>{}", if a.at("רווח") == "לא" { "" } else { " " }),
        "מ:לגרמיה-2" => "\u{2009}<b>׀</b>".into(),
        "מ:פסק" => format!("\u{2009}<small><small>{}</small></small>\u{2009}", gray("׀")),
        "מ:אות-ג" | "אות-ג" => format!("<big><b>{}</b></big>", a.at("1")),
        "ג" => format!("<big>{}</big>", a.at("1")),
        "מ:אות-ק" | "אות-ק" | "ק" | "קטן" => format!("<small>{}</small>", a.at("1")),
        "קק" => format!("<small><small>{}</small></small>", a.at("1")),
        "מ:גרשיים ותלישא גדולה" => "\u{059E}\u{05A0}".into(),
        "מ:גרש ותלישא גדולה" => "\u{059C}\u{200D}\u{05A0}".into(),
        "אתנח הפוך" => "\u{05A2}".into(),
        "גלגל" => "\u{05AA}".into(),
        "שני טעמים באות אחת" | "שנין טעמים באות אחת" => a.pos.iter().map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\u{034F}"),
        "מ:ירושלם" => format!("{}{}\u{034F}\u{05B4}", a.at("1"), a.at("2")),
        "מ:קמץ" => format!("{}{}{}", a.at("ד"), a.at("אחר"), a.at("1")),
        "נוסח" => a.at("1").to_string(),
        "כו\"ק" | "כו״ק" => format!("{} {}", gray(a.at("1")), a.at("2")),
        "קו\"כ" | "קו״כ" => format!("{} {}", a.at("2"), gray(a.at("1"))),
        "מ:צינור" => if a.at("2").is_empty() { a.at("1") } else { a.at("2") }.to_string(),
        "מקור" => {
            let shown = if a.at("2").is_empty() { a.at("1") } else { a.at("2") };
            let body = if a.at("1").is_empty() { shown.to_string() } else { format!("[[{}|{}]]", a.at("1"), shown) };
            format!("<small>({body})</small>")
        }
        "ב" => format!("<span title=\"{}\">{}</span>", esc_attr(&strip_tags(a.at("2"))), a.at("1")),
        "עם-ניקוד" => a.get("טקסט").unwrap_or(a.at("1")).to_string(),
        "מרכז" => a.at("1").to_string(),
        "עוגן" | "עוגן בשורה" => a.pos.iter().filter(|x| !x.trim().is_empty()).map(|x| format!("<span class=\"mamanc\" data-a=\"{}\"></span>", esc_attr(x.trim()))).collect(),
        "מבוא למקרא על פי המסורה" => {
            if cx.title.is_none() {
                cx.title = Some(a.at("1").trim().to_string());
            }
            String::new()
        }
        // the edition's banner, the cantillation font around a block, a notice of work in progress, a picture
        "מקרא על פי המסורה" | "טעמי המקרא באינטרנט (עליון)" | "מ:טעמי המקרא" | "מ:טעמי המקרא-סוף" | "בעבודה" | "תצוגת כתי\"ל" | "תצוגת כתי״ל" | "קיצור דרך" | "NNL" => {
            String::new()
        }
        _ => {
            *cx.unknown.entry(name.to_string()).or_default() += 1;
            a.pos.join(" ")
        }
    }
}

fn is_name(k: &str) -> bool {
    let k = k.trim();
    !k.is_empty() && k.chars().count() <= 20 && !k.contains(['[', ']', '{', '}', '<', '>', '\n', '\'', '"', '׳', '״']) && !k.contains(' ') || matches!(k.trim(), "כתיב מנוקד")
}

/// `<ref>…</ref>` as notes, like `{{הערה}}`.
fn refs(cx: &mut Ctx, s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find("<ref") {
        let Some(gt) = rest[a..].find('>') else { break };
        if rest[a..a + gt].ends_with('/') {
            out.push_str(&rest[..a]);
            rest = &rest[a + gt + 1..];
            continue;
        }
        let Some(close) = rest[a + gt..].find("</ref>") else { break };
        out.push_str(&rest[..a]);
        cx.notes.push(rest[a + gt + 1..a + gt + close].trim().to_string());
        out.push(NOTE_OPEN);
        out.push_str(&(cx.notes.len() - 1).to_string());
        out.push(NOTE_CLOSE);
        rest = &rest[a + gt + close + 6..];
    }
    out.push_str(rest);
    out
}

// ---------------------------------------------------------------- tables

fn table(cx: &mut Ctx, rows: &[String]) -> String {
    let mut html = String::from("<table class=\"mamtbl\">");
    let mut cap = String::new();
    let mut row: Vec<(bool, String)> = vec![];
    let mut out_rows: Vec<Vec<(bool, String)>> = vec![];
    let cell = |s: &str| -> String {
        // "attributes | text" → text
        let parts = split_args(s);
        if parts.len() >= 2 && parts[0].contains('=') && !parts[0].contains("[[") {
            parts[1..].join("|")
        } else {
            s.to_string()
        }
    };
    for r in rows {
        let r = r.trim();
        if r.starts_with("{|") || r.starts_with("|}") {
            continue;
        }
        if let Some(c) = r.strip_prefix("|+") {
            cap = cell(c.trim());
        } else if r.starts_with("|-") {
            if !row.is_empty() {
                out_rows.push(std::mem::take(&mut row));
            }
        } else if let Some(c) = r.strip_prefix('!') {
            for x in c.split("!!") {
                row.push((true, cell(x.trim())));
            }
        } else if let Some(c) = r.strip_prefix('|') {
            for x in c.split("||") {
                row.push((false, cell(x.trim())));
            }
        } else if let Some(last) = row.last_mut() {
            // a cell that goes on in the next line
            last.1.push_str("<br>");
            last.1.push_str(r);
        }
    }
    if !row.is_empty() {
        out_rows.push(row);
    }
    if !cap.trim().is_empty() {
        html.push_str(&format!("<tr><th colspan=\"9\">{}</th></tr>", inline(cx, &cap)));
    }
    for r in out_rows {
        html.push_str("<tr>");
        for (h, c) in r {
            let t = if h { "th" } else { "td" };
            html.push_str(&format!("<{t}>{}</{t}>", inline(cx, c.trim())));
        }
        html.push_str("</tr>");
    }
    html.push_str("</table>");
    html
}

// ---------------------------------------------------------------- one line

/// Bold and italic, links, the notes, and `<` that opens no tag of ours written as it is.
fn inline(cx: &mut Ctx, s: &str) -> String {
    let s = notes_in(cx, s);
    let s = links(cx, &s);
    let s = quotes(&s);
    let s = keep_tags(&s);
    restore(cx, &s)
}

fn notes_in(cx: &mut Ctx, s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find(NOTE_OPEN) {
        out.push_str(&rest[..a]);
        let after = &rest[a + NOTE_OPEN.len_utf8()..];
        let Some(b) = after.find(NOTE_CLOSE) else { break };
        let n: usize = after[..b].parse().unwrap_or(0);
        let text = cx.notes.get(n).cloned().unwrap_or_default();
        let body = inline(cx, &text.replace('\n', "<br>"));
        out.push_str(&format!("<sup class=\"footnote-marker\">{}</sup><i class=\"footnote\">{}</i>", n + 1, body.trim()));
        rest = &after[b + NOTE_CLOSE.len_utf8()..];
    }
    out.push_str(rest);
    out
}

fn restore(cx: &Ctx, s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find(KEEP_OPEN) {
        out.push_str(&rest[..a]);
        let after = &rest[a + KEEP_OPEN.len_utf8()..];
        let Some(b) = after.find(KEEP_CLOSE) else { break };
        let n: usize = after[..b].parse().unwrap_or(0);
        out.push_str(cx.kept.get(n).map(String::as_str).unwrap_or(""));
        rest = &after[b + KEEP_CLOSE.len_utf8()..];
    }
    out.push_str(rest);
    out
}

/// A Wikisource address of a page (and an anchor in it).
pub fn ws_url(page: &str, anchor: &str) -> String {
    let p = page.trim().replace(' ', "_");
    let mut u = format!("https://he.wikisource.org/wiki/{p}");
    if !anchor.trim().is_empty() {
        u.push('#');
        u.push_str(&anchor.trim().replace(' ', "_"));
    }
    u
}

fn links(cx: &mut Ctx, s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    loop {
        let (a, internal) = match (rest.find("[["), rest.find("[http")) {
            (Some(x), Some(y)) if y < x => (y, false),
            (Some(x), _) => (x, true),
            (None, Some(y)) => (y, false),
            (None, None) => break,
        };
        out.push_str(&rest[..a]);
        if internal {
            let Some(b) = rest[a..].find("]]") else {
                out.push_str(&rest[a..]);
                rest = "";
                break;
            };
            let inner = &rest[a + 2..a + b];
            rest = &rest[a + b + 2..];
            let (target, text) = match inner.split_once('|') {
                Some((t, x)) => (t.trim(), Some(x.trim())),
                None => (inner.trim(), None),
            };
            out.push_str(&link(cx, target, text));
        } else {
            let Some(b) = rest[a..].find(']') else {
                out.push_str(&rest[a..]);
                rest = "";
                break;
            };
            let inner = &rest[a + 1..a + b];
            rest = &rest[a + b + 1..];
            let (url, text) = inner.split_once(' ').unwrap_or((inner, inner));
            out.push_str(&format!("<a href=\"{}\">{}</a>", esc_attr(url), text.trim()));
        }
    }
    out.push_str(rest);
    out
}

fn link(cx: &Ctx, target: &str, text: Option<&str>) -> String {
    let colon = target.starts_with(':');
    let t = target.trim_start_matches(':');
    let low = t.to_lowercase();
    for p in ["קטגוריה:", "file:", "קובץ:", "תמונה:", "image:"] {
        if low.starts_with(p) {
            return if colon { text.unwrap_or(t).to_string() } else { String::new() };
        }
    }
    let shown = |t: &str| text.map(str::to_string).unwrap_or_else(|| t.trim_start_matches('#').to_string());
    if let Some((pre, page)) = t.split_once(':') {
        let pre = pre.to_lowercase();
        let wiki = match pre.as_str() {
            "w" | "ויקיפדיה" => Some("https://he.wikipedia.org/wiki/"),
            "en" => Some("https://en.wikisource.org/wiki/"),
            _ => None,
        };
        if let Some(w) = wiki {
            if !colon && pre == "en" {
                return String::new();
            }
            return format!("<a href=\"{}\">{}</a>", esc_attr(&format!("{w}{}", page.replace(' ', "_"))), shown(page));
        }
    }
    let (page, anchor) = t.split_once('#').unwrap_or((t, ""));
    let page = if page.trim().is_empty() {
        if cx.page.is_empty() {
            BASE.to_string()
        } else {
            format!("{BASE}/{}", cx.page)
        }
    } else {
        page.trim().to_string()
    };
    format!("<a href=\"{}\">{}</a>", esc_attr(&ws_url(&page, anchor)), shown(t))
}

/// `'''bold'''`, `''italic''` and `'''''both'''''`, line by line.
fn quotes(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let (mut b, mut i) = (false, false);
    let mut rest = s;
    while let Some(a) = rest.find("''") {
        out.push_str(&rest[..a]);
        let n = rest[a..].chars().take_while(|&c| c == '\'').count();
        rest = &rest[a + n..];
        match n {
            2 => {
                out.push_str(if i { "</i>" } else { "<i>" });
                i = !i;
            }
            3 => {
                out.push_str(if b { "</b>" } else { "<b>" });
                b = !b;
            }
            4 => {
                out.push('\'');
                out.push_str(if b { "</b>" } else { "<b>" });
                b = !b;
            }
            _ => {
                out.push_str(&"'".repeat(n.saturating_sub(5)));
                if i {
                    out.push_str("</i>");
                }
                out.push_str(if b { "</b>" } else { "<b>" });
                b = !b;
                if !i {
                    out.push_str("<i>");
                }
                i = !i;
            }
        }
    }
    out.push_str(rest);
    if i {
        out.push_str("</i>");
    }
    if b {
        out.push_str("</b>");
    }
    out
}

const TAGS: [&str; 22] = ["b", "i", "u", "s", "br", "span", "small", "big", "sup", "sub", "code", "table", "tr", "td", "th", "a", "poem", "div", "center", "blockquote", "q", "em"];

/// A `<` that opens a tag of these pages stays; any other (MAM's notation: "<הַ֥לֲלוּ") is a letter.
fn keep_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
    let mut rest = s;
    while let Some(a) = rest.find('<') {
        out.push_str(&rest[..a]);
        let after = &rest[a + 1..];
        let name: String = after.trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
        let closes = after.find('>').is_some();
        if closes && TAGS.contains(&name.as_str()) {
            let gt = after.find('>').unwrap_or(0);
            let tag = &after[..gt];
            let lname = name.as_str();
            // the poem / div / center of the page are only the block around the words
            match lname {
                "poem" | "div" | "center" => {}
                _ => {
                    out.push('<');
                    out.push_str(tag);
                    out.push('>');
                }
            }
            rest = &after[gt + 1..];
        } else {
            out.push_str("&lt;");
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn esc_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut inside = false;
    for c in s.chars() {
        match c {
            '<' => inside = true,
            '>' if inside => inside = false,
            _ if !inside => out.push(c),
            _ => {}
        }
    }
    out
}

/// The book for the pack (its category: the Bible's folder of modern authors, מקרא/מחברי זמננו after the
/// order's renaming — the owner's choice, Dec 2026).
pub fn book(intro: &Intro) -> crate::okpack::BookIn {
    crate::okpack::BookIn {
        work: WORK.into(),
        title: TITLE.into(),
        authors: vec![],
        category: vec!["תנ״ך".into(), "מחברי זמננו".into()],
        ord: 0,
        source: "ויקיטקסט, מבוא למקרא על פי המסורה".into(),
        license: "CC BY-SA 4.0".into(),
        lines: intro.lines.clone(),
        meta: json!({}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cx<'a>(raw: &'a HashMap<String, String>) -> Ctx<'a> {
        Ctx { raw, page: "פרק ב".into(), notes: vec![], kept: vec![], unknown: BTreeMap::new(), title: None, depth: 0 }
    }

    #[test]
    fn a_page_s_wikitext_becomes_the_book_s_lines() {
        let raw = HashMap::new();
        let mut c = cx(&raw);
        let src = "{{מבוא למקרא על פי המסורה|פרק ב. עיצוב}}\n\n==כותרת==\nשורה '''מודגשת''' ו[[#סעיף|קישור]].{{הערה|1=הערה עם = סימן}}\nהמשך.\n\n===תת{{=}}כותרת===\n*פריט\n#אחד\n#שניים\n{{עוגן|שם}}טקסט<הַ֥לֲלוּ {{מ:לגרמיה}}";
        let l = page_lines(&mut c, src).unwrap();
        assert_eq!(c.title.as_deref(), Some("פרק ב. עיצוב"));
        assert_eq!(l[0], "<h3>כותרת</h3>");
        assert!(l[1].starts_with("שורה <b>מודגשת</b> ו<a href=\"https://he.wikisource.org/wiki/ויקיטקסט:מבוא_למקרא_על_פי_המסורה/פרק_ב#סעיף\">קישור</a>."), "{}", l[1]);
        assert!(l[1].contains("<sup class=\"footnote-marker\">1</sup><i class=\"footnote\">הערה עם = סימן</i> המשך."), "{}", l[1]);
        assert_eq!(l[2], "<h4>תת=כותרת</h4>");
        assert_eq!(l[3], "• פריט");
        assert_eq!(l[4], "1. אחד");
        assert_eq!(l[5], "2. שניים");
        assert!(l[6].starts_with("<span class=\"mamanc\" data-a=\"שם\"></span>טקסט&lt;הַ֥לֲלוּ \u{2009}<b>׀</b>"), "{}", l[6]);
        assert!(c.unknown.is_empty());
    }

    #[test]
    fn a_section_of_another_page_and_a_verse_are_put_in() {
        let mut raw = HashMap::new();
        raw.insert("פרק ה".to_string(), "א <קטע התחלה=ק1/>'''תוכן'''<קטע סוף=ק1/> ב".to_string());
        let mut c = cx(&raw);
        let l = page_lines(&mut c, "{{#קטע:ויקיטקסט:מבוא למקרא על פי המסורה/פרק ה|ק1}} ו{{#קטע:עזרא ב/טעמים|סו}}").unwrap();
        assert_eq!(l, vec!["<b>תוכן</b> ו(עזרא ב, סו)".to_string()]);
    }

    #[test]
    fn a_table_is_one_line() {
        let raw = HashMap::new();
        let mut c = cx(&raw);
        let l = page_lines(&mut c, "{| class=\"wikitable\"\n|+ כותרת\n|-\n! א !! ב\n|-\n| align=center | 1 || 2\n|}").unwrap();
        assert_eq!(l, vec!["<table class=\"mamtbl\"><tr><th colspan=\"9\">כותרת</th></tr><tr><th>א</th><th>ב</th></tr><tr><td>1</td><td>2</td></tr></table>".to_string()]);
    }

    #[test]
    fn the_mirror_of_mam_basics_reads_whole_when_it_is_here() {
        let Ok(d) = std::env::var("OK_MAM_INTRO") else { return };
        let i = read(Path::new(&d)).unwrap().unwrap();
        println!("{}", serde_json::to_string_pretty(&i.report).unwrap());
        assert!(i.lines.len() > 1000);
        if let Ok(o) = std::env::var("OK_MAM_INTRO_OUT") {
            std::fs::write(o, i.lines.join("\n")).unwrap();
        }
    }
}
