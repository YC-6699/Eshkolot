//! A book's structure, exactly as the reader has always found it (parseBook in reader/src/01-core.js):
//! its lines, its headings and the kind of each heading level (numbers, dafim, names), the address of
//! every line (chapter.verse, daf, מסכת…), the units shown one at a time (chapters, dafim), and the
//! numbering of the lines inside them. The reader gets it ready, and only draws it.

use crate::hebnum::{gem, heb, js_space, js_trim, parse_heading, strip_tags, Ph, Val};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::OnceLock;

/// `undefined`, `null` or a list: the reader tells the three apart
#[derive(Debug, Clone, PartialEq)]
pub enum Addr {
    Unset,
    Null,
    List(Vec<Val>),
}
impl Addr {
    fn is_unset(&self) -> bool {
        matches!(self, Addr::Unset)
    }
}
impl Serialize for Addr {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Addr::Unset | Addr::Null => s.serialize_none(),
            Addr::List(v) => v.serialize(s),
        }
    }
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub h: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub html: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ph: Option<Ph>,
    pub raw: usize,
    #[serde(skip_serializing_if = "is_false")]
    pub sets: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub label: bool,
    #[serde(skip_serializing_if = "Addr::is_unset")]
    pub addr: Addr,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ord: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rend: Option<i64>,
    /// the passage's own number, where the book writes it only in the heading before it (`passage_numbers`)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub no: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Unit {
    pub title: String,
    pub val: Option<String>,
    pub start: usize,
    pub end: usize,
    pub lines: usize,
}

/// `<hN …>…</hN>` filling a whole line: the level and what is inside
fn heading_line(l: &str) -> Option<(u8, &str)> {
    let t = l.trim_start_matches(js_space);
    let b = t.as_bytes();
    if b.len() < 4 || b[0] != b'<' || !(b[1] == b'h' || b[1] == b'H') || !(b'1'..=b'6').contains(&b[2]) {
        return None;
    }
    if b[3].is_ascii_alphanumeric() || b[3] == b'_' {
        return None;
    }
    let lv = b[2] - b'0';
    let gt = 3 + t[3..].find('>')?;
    let start = gt + 1;
    let te = t.trim_end_matches(js_space);
    let close = format!("</h{lv}>");
    if te.len() < close.len() || !te.is_char_boundary(te.len() - close.len()) {
        return None;
    }
    let cs = te.len() - close.len();
    if !te[cs..].eq_ignore_ascii_case(&close) || cs < start {
        return None;
    }
    Some((lv, &t[start..cs]))
}

fn brackets() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^\s*\[([א-ת]{1,3})\]").unwrap())
}

/// A line that opens with a number of its own, "(ג)": the verse as the book itself writes it.
fn written(html: &str) -> Option<i64> {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| Regex::new(r#"^\s*(?:<[^>]+>\s*)*\((?:<[^>]+>)*([א-ת]{1,3}|[א-ת]{1,2}["'׳״][א-ת]?)(?:<[^>]+>)*\)"#).unwrap());
    r.captures(html).and_then(|c| gem(&c[1])).map(|g| g as i64)
}

/// A line that is the translation of the line before it: the book keeps each verse in its source and under it
/// `<small>תרגום:</small>` (Rav Saadia's Tafsir; the window's MG_TR_RE).
pub(crate) fn is_translation(html: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^\s*(?:<[^>]+>\s*)?<small>\s*תרגום[^<]{0,12}</small>").unwrap()).is_match(html)
}

/// A line that is nothing but its number, "(ג)": the verse itself is written in the lines after it.
fn number_alone(html: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| Regex::new(r#"^\s*\(([א-ת]{1,3}|[א-ת]{1,2}["'׳״][א-ת]?)\)\s*$"#).unwrap());
    r.is_match(html)
}

/// Do the numbers written at the head of the lines count the lines of every chapter? Then a line's number is the
/// one written, not its place: the Peshitta has no verse for the title of a psalm, and its first line is "(ב)" or
/// "(ג)". Only a book numbered so throughout, whose numbers begin anew at each heading and go up — a commentary
/// whose marks run on from chapter to chapter counts something else, and stays by the order of its lines. A line that
/// goes on with the numbered line before it (its translation, or the verse whose number stands alone) needs none.
fn numbered_lines(e: &[Entry], text_lines: usize) -> bool {
    let (mut with, mut back, mut heads, mut fresh) = (0usize, 0usize, 0usize, 0usize);
    let (mut goes_on, mut alone) = (0usize, false);
    // a targum of a few verses here and there: a chapter's first number is any verse, often below the last one of the
    // chapter before, and hardly ever the very next number
    let (mut back_to, mut runs_on, mut last) = (0usize, 0usize, 0i64);
    let mut prev: Option<i64> = None;
    for x in e {
        if x.h.is_some() {
            (prev, alone) = (None, false);
        } else if let Some(n) = written(&x.html) {
            with += 1;
            alone = number_alone(&x.html);
            match prev {
                None => {
                    heads += 1;
                    fresh += usize::from(n <= 3);
                    back_to += usize::from(n > 3 && n <= last);
                    runs_on += usize::from(n > 3 && n == last + 1);
                }
                Some(p) => back += usize::from(n < p),
            }
            prev = Some(n);
            last = n;
        } else if prev.is_some() && (alone || is_translation(&x.html)) {
            goes_on += 1;
        }
    }
    with > 3 && with * 100 >= (text_lines - goes_on) * 95 && (back <= 5 || back * 200 <= with) && (fresh * 10 >= heads * 9 || (heads > 20 && (fresh + back_to) * 10 >= heads * 7 && runs_on * 20 <= heads))
}

/// The number of the first of these lines was already written under its heading: is it a second series, or a verse or
/// two whose number the book wrote twice by mistake? After a mistake the count goes on, within two lines, past the
/// last number written.
fn begins_anew(rest: &[Entry], seen: &HashSet<i64>, last: i64) -> bool {
    let next = rest.iter().take_while(|x| x.h.is_none()).filter_map(|x| written(&x.html)).skip(1).take(2);
    !next.into_iter().any(|n| n > last && !seen.contains(&n))
}

fn val_str(v: &Val) -> String {
    match v {
        Val::N(n) => n.to_string(),
        Val::S(s) => s.clone(),
    }
}

#[derive(Default, Clone, Copy)]
struct Kinds {
    num: usize,
    daf: usize,
    other: usize,
    name: usize,
}

/// A parsed book, as the engine keeps it (bookmap.rs works on it).
#[derive(Debug, Clone)]
pub struct Parsed {
    pub e: Vec<Entry>,
    pub units: Vec<Unit>,
    pub levels: Vec<usize>,
    pub addr_levels: Vec<usize>,
    pub dom: [Option<&'static str>; 7],
    pub ud: usize,
    pub kind0: &'static str,
    pub size: usize,
}

impl Parsed {
    pub fn depth(&self) -> usize {
        self.addr_levels.len()
    }
    /// the reader's b.unitOfVal: the first unit of every value
    pub fn unit_of_val(&self, v: &str) -> Option<usize> {
        self.units.iter().position(|u| u.val.as_deref() == Some(v))
    }
    pub fn to_json(&self) -> Value {
        let mut domj = serde_json::Map::new();
        for &lv in &self.levels {
            if let Some(d) = self.dom[lv] {
                domj.insert(lv.to_string(), json!(d));
            }
        }
        json!({
            "E": self.e,
            "units": self.units,
            "depth": self.addr_levels.len(),
            "ud": self.ud,
            "addrLevels": self.addr_levels,
            "dom": domj,
            "kind0": self.kind0,
            "size": self.size,
        })
    }
}

/// The reader's parseBook (without the parts that live only in the window).
pub fn parse(text: &str, title: &str) -> Value {
    parse_book(text, title).to_json()
}

/// The numbers a commentary gives its passages, where the book has them only as headings, `<h3>סעיף קטן ד</h3>` (the Shach
/// on Yoreh De'ah): the passage right after such a heading gets the number, `Entry::no`, as a window beside a text shows a
/// commentary without its headings. A passage that writes a number at its head itself gets none. A heading "סעיף ד" may
/// name the se'if of the text the book is on, and not the passage: it is the passages' own number only in a book where
/// these headings nearly always count up one by one, or nearly always hold one passage each.
fn passage_numbers(e: &mut [Entry]) {
    static HEAD: OnceLock<Regex> = OnceLock::new();
    static OWN: OnceLock<Regex> = OnceLock::new();
    let head = HEAD.get_or_init(|| Regex::new(r#"^(סעיף קטן|ס["״'׳]{1,2}ק|אות|הערה|סעיף)\s+([א-ת]["״'׳א-ת]{0,6})[.:]?$"#).unwrap());
    // "(ד)", "[ד]", "ד)", "(ס"ק ד)", "ס"ק ד'": any number; one with no bracket, "ד.", only when it is the heading's own
    let own = OWN.get_or_init(|| Regex::new(r#"^\s*(?:[(\[{]?\s*ס["״'׳]{1,2}ק\s|[(\[{]?\s*(?:[א-ת]["״'׳]?){1,3}\s*[)\]}])"#).unwrap());
    // (the heading, its number's letters, the number, whether it says "סעיף")
    let mut found: Vec<(usize, String, i64, bool)> = vec![];
    let (mut seifs, mut singles, mut jumps, mut last) = (0usize, 0usize, 0usize, 0i64);
    for i in 0..e.len() {
        let Some(level) = e[i].h.filter(|&h| h > 1) else { continue };
        let m = e[i].text.as_deref().filter(|t| t.len() < 40).and_then(|t| head.captures(t));
        let Some((kind, letters, n)) = m.and_then(|m| Some((m[1].to_string(), m[2].replace(['"', '״', '\'', '׳'], ""), gem(&m[2])? as i64))) else {
            last = 0;
            continue;
        };
        let seif = kind == "סעיף";
        if seif {
            seifs += 1;
            jumps += usize::from(n != last + 1);
            singles += usize::from(e.get(i + 1).is_some_and(|x| x.h.is_none()) && e.get(i + 2).is_none_or(|x| x.h.is_some_and(|h| h <= level)));
        }
        last = n;
        if e.get(i + 1).is_some_and(|x| x.h.is_none()) {
            found.push((i, letters, n, seif));
        }
    }
    let theirs = jumps * 20 <= seifs || singles * 10 >= seifs * 9;
    for (i, letters, _, seif) in found {
        if seif && !theirs {
            continue;
        }
        let line = strip_tags(&e[i + 1].html);
        let first = js_trim(&line).split_whitespace().next().unwrap_or("").replace(['"', '״', '\'', '׳', '.', ':'], "");
        if first != letters && !own.is_match(&line) {
            e[i + 1].no = Some(letters);
        }
    }
}

pub fn parse_book(text: &str, title: &str) -> Parsed {
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let mut e: Vec<Entry> = Vec::new();
    let mut hcount = [0usize; 7];
    let mut kinds = [Kinds::default(); 7];
    let (mut bracket_lines, mut text_lines) = (0usize, 0usize);
    let mut raw = 0usize;
    let mut rest = text;
    loop {
        let (l, next) = match rest.find('\n') {
            Some(i) => (&rest[..i], Some(&rest[i + 1..])),
            None => (rest, None),
        };
        let l = l.strip_suffix('\r').unwrap_or(l);
        if let Some((lv, inner)) = heading_line(l) {
            let t = js_trim(&strip_tags(inner)).to_string();
            let ph = if lv == 1 { Ph::other() } else { parse_heading(inner) };
            if lv > 1 {
                hcount[lv as usize] += 1;
                let k = &mut kinds[lv as usize];
                match ph.kind {
                    "num" => k.num += 1,
                    "daf" => k.daf += 1,
                    "name" => k.name += 1,
                    _ => k.other += 1,
                }
            }
            e.push(Entry { h: Some(lv), text: Some(t), html: inner.to_string(), ph: Some(ph), raw, sets: false, label: false, addr: Addr::Unset, ord: None, rend: None, no: None });
        } else if !js_trim(l).is_empty() {
            text_lines += 1;
            if brackets().is_match(l) {
                bracket_lines += 1;
            }
            e.push(Entry { h: None, text: None, html: l.to_string(), ph: None, raw, sets: false, label: false, addr: Addr::Unset, ord: None, rend: None, no: None });
        }
        raw += 1;
        match next {
            Some(n) => rest = n,
            None => break,
        }
    }
    passage_numbers(&mut e);
    // which heading levels carry addresses
    let levels: Vec<usize> = (2..=6).filter(|&lv| hcount[lv] > 0).collect();
    let mut dom: [Option<&'static str>; 7] = [None; 7];
    for &lv in &levels {
        let k = kinds[lv];
        let nd = k.num + k.daf;
        if nd >= 1 && nd as f64 >= k.other as f64 * 0.5 && nd as f64 >= 0.3 * hcount[lv] as f64 {
            dom[lv] = Some(if k.daf > k.num { "daf" } else { "num" });
        } else if k.name >= 1 && k.name as f64 >= 0.5 * hcount[lv] as f64 {
            dom[lv] = Some("name");
        }
    }
    // a "name" level (מסכת / הלכות) counts only above a numbered level
    let numbered = |d: Option<&str>| matches!(d, Some("num") | Some("daf"));
    for &lv in &levels {
        if dom[lv] == Some("name") && !levels.iter().any(|&l2| l2 > lv && numbered(dom[l2])) {
            dom[lv] = None;
        }
    }
    let addr_levels: Vec<usize> = levels.iter().copied().filter(|&lv| dom[lv].is_some()).collect();
    let use_brackets = bracket_lines as f64 > 0.15 * text_lines as f64 && bracket_lines > 3;
    let use_written = !use_brackets && numbered_lines(&e, text_lines);
    // cur[lv]: None = not set, Some(None) = set to nothing, Some(Some(v)) = a value
    let mut cur: [Option<Option<Val>>; 7] = Default::default();
    let mut cur_end: [Option<Val>; 7] = Default::default();
    let (mut ord, mut last_br) = (0i64, 0i64);
    // the numbers written since the heading, and whether they began anew under it: two series of (א), (ב) in one
    // siman must not give two lines one place, so from the second series on the lines go on by their order
    let (mut seen, mut anew) = (HashSet::<i64>::new(), false);
    // the line before is only the number of the lines after it
    let mut alone = false;
    let mut units: Vec<Unit> = vec![];
    let first_al: Option<usize> = addr_levels.iter().copied().find(|&lv| numbered(dom[lv])).or(addr_levels.first().copied());
    let ud = first_al.map(|f| addr_levels.iter().position(|&x| x == f).unwrap() + 1).unwrap_or(0);
    let mut name_text: [Option<String>; 7] = Default::default();
    let min_level = levels.iter().copied().min();
    let addr_of = |cur: &[Option<Option<Val>>; 7]| -> Addr {
        let mut a = vec![];
        for &lv in &addr_levels {
            match &cur[lv] {
                None => break,
                Some(None) => return Addr::Null,
                Some(Some(v)) => a.push(v.clone()),
            }
        }
        Addr::List(a)
    };
    let unit_val = |cur: &[Option<Option<Val>>; 7]| -> Option<String> {
        let mut a = vec![];
        for &lv in addr_levels.iter().take(ud) {
            match &cur[lv] {
                Some(Some(v)) => a.push(val_str(v)),
                _ => return None,
            }
        }
        Some(a.join("."))
    };
    let new_unit = |units: &mut Vec<Unit>, title: String, val: Option<String>, start: usize| {
        units.push(Unit { title, val, start, end: start, lines: 0 });
    };
    for idx in 0..e.len() {
        if let Some(h) = e[idx].h {
            let h = h as usize;
            if h == 1 {
                continue;
            }
            if let Some(d) = dom[h] {
                let p = e[idx].ph.clone().unwrap();
                if p.kind == d {
                    cur[h] = Some(p.val.clone());
                    cur_end[h] = match p.end {
                        Some(x) if x != 0 => Some(Val::N(x)),
                        _ => p.val.clone(),
                    };
                    for &lv in &addr_levels {
                        if lv > h {
                            cur[lv] = None;
                        }
                    }
                    (ord, last_br, anew, alone) = (0, 0, false, false);
                    seen.clear();
                    e[idx].sets = true;
                } else if p.kind == "other" {
                    cur[h] = Some(None);
                    for &lv in &addr_levels {
                        if lv > h {
                            cur[lv] = None;
                        }
                    }
                    (ord, last_br, anew, alone) = (0, 0, false, false);
                    seen.clear();
                    e[idx].sets = true;
                } else {
                    e[idx].label = true;
                }
            }
            if dom[h] == Some("name") && e[idx].sets {
                name_text[h] = e[idx].text.clone();
            }
            let et = e[idx].text.clone().unwrap_or_default();
            if first_al.is_some() && e[idx].sets && h < first_al.unwrap() && dom[h].is_some() {
                new_unit(&mut units, et, None, idx);
            } else if match first_al {
                Some(f) => h == f && e[idx].sets,
                None => h == 2 || (hcount[2] == 0 && Some(h) == min_level),
            } {
                let (t, v) = if first_al.is_some() {
                    let mut parts: Vec<String> = addr_levels.iter().take(ud.saturating_sub(1)).filter_map(|&lv| name_text[lv].clone()).filter(|s| !s.is_empty()).collect();
                    parts.push(et);
                    (parts.join(" · "), unit_val(&cur))
                } else {
                    (et, None)
                };
                new_unit(&mut units, t, v, idx);
            }
            e[idx].addr = addr_of(&cur);
            continue;
        }
        // a line of text
        if use_brackets || use_written {
            let n = if use_written { written(&e[idx].html) } else { brackets().captures(&e[idx].html).and_then(|bm| gem(&bm[1])).map(|g| g as i64) };
            if let Some(n) = n {
                if use_written && !anew && n < last_br && seen.contains(&n) && begins_anew(&e[idx..], &seen, last_br) {
                    anew = true;
                    ord = seen.iter().copied().max().unwrap_or(ord);
                }
                last_br = n;
                seen.insert(n);
                alone = use_written && number_alone(&e[idx].html);
            }
            if use_written && n.is_none() && last_br != 0 && (alone || is_translation(&e[idx].html)) {
                // it goes on with the numbered line before it, in its very place
            } else if last_br != 0 && !anew {
                ord = last_br;
            } else {
                ord += 1;
            }
        } else {
            ord += 1;
        }
        e[idx].ord = Some(ord);
        let a = addr_of(&cur);
        if let Addr::List(v) = &a {
            if let Some(last) = v.last() {
                let lv = addr_levels[v.len() - 1];
                if let (Some(Val::N(end)), Val::N(x)) = (&cur_end[lv], last) {
                    if end > x {
                        e[idx].rend = Some(*end);
                    }
                }
            }
        }
        e[idx].addr = a;
        if units.is_empty() {
            new_unit(&mut units, if first_al.is_some() { "פתיחה".to_string() } else { title.to_string() }, None, idx);
        }
        units.last_mut().unwrap().lines += 1;
    }
    // drop empty units (e.g. a tractate heading directly followed by a chapter heading)
    if units.len() >= 2 {
        let mut u = units.len() - 2;
        loop {
            if units[u].lines == 0 {
                units[u + 1].start = units[u].start;
                units.remove(u);
            }
            if u == 0 {
                break;
            }
            u -= 1;
        }
    }
    for u in 0..units.len() {
        units[u].end = if u + 1 < units.len() { units[u + 1].start } else { e.len() };
    }
    // books with no headings: one unit, or pages of 400 lines
    if units.is_empty() {
        units.push(Unit { title: title.to_string(), val: None, start: 0, end: e.len(), lines: 0 });
    }
    if units.len() == 1 && e.len() > 600 && first_al.is_none() {
        units.clear();
        let mut s = 0;
        while s < e.len() {
            units.push(Unit { title: format!("עמוד {}", heb((s / 400 + 1) as i64)), val: None, start: s, end: (s + 400).min(e.len()), lines: 0 });
            s += 400;
        }
    }
    let kind0 = first_al.and_then(|f| dom[f]).unwrap_or("num");
    Parsed { e, units, levels, addr_levels, dom, ud, kind0, size: text.encode_utf16().count() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chapters_and_verses() {
        let b = parse("<h1>ספר</h1>\n<h2>פרק א</h2>\nשורה\nשורה\n<h2>פרק ב</h2>\nשורה", "ספר");
        assert_eq!(b["depth"], 1);
        assert_eq!(b["units"].as_array().unwrap().len(), 2);
        assert_eq!(b["units"][1]["val"], "2");
        assert_eq!(b["E"][5]["addr"], json!([2]));
        assert_eq!(b["E"][5]["ord"], 1);
        assert!(b["E"][0].get("addr").is_none());
    }
    #[test]
    fn a_passage_whose_number_is_only_in_its_heading_gets_it() {
        let nos = |t: &str| parse_book(t, "ספר").e.iter().filter(|e| e.h.is_none()).map(|e| e.no.clone().unwrap_or_default()).collect::<Vec<_>>();
        // only the first line after the heading, and never a second number beside one the passage writes itself
        assert_eq!(nos("<h2>סימן א</h2>\nפתיחה\n<h3>סעיף קטן א</h3>\n<b>וכן המנהג. </b>מלה\nהמשך\n<h3>סעיף קטן ט\"ו</h3>\nמלה\n<h3>ס\"ק טז</h3>\n(טז) מלה\n<h3>אות יז</h3>\nיז מת ביו\"ט"), ["", "א", "", "טו", "", ""]);
        // "סעיף" that counts the passages, and one that names the se'if of the text spoken of
        assert_eq!(nos("<h2>סימן א</h2>\n<h3>סעיף א</h3>\nמלה\n<h3>סעיף ב</h3>\nמלה\nמלה"), ["א", "ב", ""]);
        assert_eq!(nos("<h2>סימן א</h2>\n<h3>סעיף א</h3>\nמלה\nמלה\n<h3>סעיף ד</h3>\nמלה\nמלה"), ["", "", "", ""]);
        // the place's own headings are no number of a passage
        // a passage that opens with a short word and a stop has no number of its own
        assert_eq!(nos("<h3>אות א</h3>\n<b>דין.</b> מלה\n<h3>אות ב</h3>\nב. מלה\n<h3>אות ג</h3>\n[כ\"ג] מלה"), ["א", "", ""]);
        assert_eq!(nos("<h2>סימן א</h2>\nמלה\n<h2>פרק ב</h2>\nמלה"), ["", ""]);
    }
    #[test]
    fn the_numbers_written_in_the_book_count_its_verses() {
        let ords = |t: &str| parse_book(t, "ספר").e.iter().filter(|e| e.h.is_none()).map(|e| e.ord.unwrap()).collect::<Vec<_>>();
        // a psalm whose title is no verse, a line with no number of its own, and a verse in its other place
        assert_eq!(ords("<h2>פרק א</h2>\n(א) מלה\n(ב) מלה\n<h2>פרק ב</h2>\n(ג) מלה\n<b>(ד)</b> מלה\n(ו) מלה\n(ז) מלה"), [1, 2, 3, 4, 6, 7]);
        // a series that begins anew under one heading goes on by the order of the lines; a verse moved from its place keeps its number
        assert_eq!(ords("<h2>פרק א</h2>\n(א) מלה\n(ב) מלה\n(ד) מלה\n(ג) מלה\n(<b>ה)</b> מלה\n(א) מלה\n(ב) מלה\n<h2>פרק ב</h2>\n(ב) מלה"), [1, 2, 4, 3, 5, 6, 7, 2]);
        // a verse or two whose number the book wrote twice by mistake keep it, and the count goes on as it is written
        assert_eq!(ords("<h2>פרק א</h2>\n(א) מלה\n(ב) מלה\n(ג) מלה\n(ב) מלה\n(ג) מלה\n(ה) מלה\n(ו) מלה"), [1, 2, 3, 2, 3, 5, 6]);
        // a verse and its translation have one place, and so have a number that stands alone and the lines after it
        let tr = "<small>תרגום:</small> מלה";
        assert_eq!(ords(&format!("<h2>פרק א</h2>\n<b>(א) מלה</b>\n{tr}\n<b>(ב) מלה</b>\n{tr}\n<h2>פרק ב</h2>\n<b>(א) מלה</b>\n{tr}\n<b>(ג) מלה</b>\n{tr}")), [1, 1, 2, 2, 1, 1, 3, 3]);
        assert_eq!(ords("<h2>פרק א</h2>\n(א)\nמלה\nמלה\n(ב)\nמלה\n<h2>פרק ב</h2>\n(ב)\nמלה\n(ה)\nמלה"), [1, 1, 1, 2, 2, 2, 2, 5, 5]);
        // a targum of a few verses here and there: its chapters seldom begin at the first verse, and yet these are verses
        let few: String = (0..30).map(|i| format!("<h2>פרק {}</h2>\n(ז) מלה\n(ט) מלה\n(טו) מלה\n", crate::hebnum::heb(i + 1))).collect();
        assert_eq!(ords(&few)[..6], [7, 9, 15, 7, 9, 15]);
        // marks that run on from chapter to chapter are no verses
        assert_eq!(ords("<h2>פרק א</h2>\n(א) מלה\n(ב) מלה\n<h2>פרק ב</h2>\n(ג) מלה\n(ד) מלה\n<h2>פרק ג</h2>\n(ה) מלה\n<h2>פרק ד</h2>\n(ו) מלה"), [1, 2, 1, 2, 1, 1]);
        // a book where only some lines have one is counted by its lines
        assert_eq!(ords("<h2>פרק א</h2>\n(ב) מלה\nמלה\n(ד) מלה\n(ה) מלה\n(ו) מלה"), [1, 2, 3, 4, 5]);
    }
    #[test]
    fn talmud_dafim() {
        let b = parse("<h1>ברכות</h1>\n<h2>דף ב.</h2>\nא\n<h2>דף ב:</h2>\nב", "ברכות");
        assert_eq!(b["kind0"], "daf");
        assert_eq!(b["units"][1]["val"], "5");
    }
    #[test]
    fn heading_pattern() {
        assert_eq!(heading_line("  <h2 class=x>פרק <b>א</b></h2>  "), Some((2, "פרק <b>א</b>")));
        assert_eq!(heading_line("<h2>a</h3>"), None);
        assert_eq!(heading_line("<h22>a</h2>"), None);
    }
}
