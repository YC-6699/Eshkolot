//! What each tool of the user's AI program does. Every tool only reads, and answers plain text written for a
//! model to read: short lines, each result with the book's name (`book`, its place in the library) and the line's
//! number, which the other tools take.

use super::text::{cut, plain, snippet};
use super::{period, place, Book, Library};
use crate::bookparse::{Addr, Parsed};
use crate::hebnum::Val;
use crate::rsearch::{Gap, QueryIn, TermIn};
use anyhow::{anyhow, bail, Result};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write;
use std::path::Path;
use std::sync::Arc;

pub fn call(data_dir: &Path, tool: &str, a: &Value) -> Result<String> {
    match tool {
        "eshkolot_guide" => Ok(super::mcp::guide()),
        _ => limited(data_dir, &*super::library(data_dir)?, tool, a),
    }
}
/// An answer that goes to a program outside is counted as copied from the limited books it holds words of
/// (limits.rs). A book that has no more to give today is not read, and is left out of an answer about many books.
fn limited(data_dir: &Path, lib: &Library, tool: &str, a: &Value) -> Result<String> {
    let text = call_in(data_dir, lib, tool, a)?;
    // the limited books of each pack, asked once for a pack (a library is tens of thousands of books)
    let mut packs: HashMap<&str, std::sync::Arc<HashMap<i64, (String, String)>>> = HashMap::new();
    for b in &lib.books {
        if let crate::corpus::Source::Pack { pack, .. } = &b.src {
            if !packs.contains_key(pack.as_str()) {
                packs.insert(pack, crate::limits::of_pack(pack)?);
            }
        }
    }
    let of = |b: &Book| match &b.src {
        crate::corpus::Source::Pack { pack, id, .. } => packs.get(pack.as_str())?.contains_key(id).then(|| (pack.clone(), *id)),
        _ => None,
    };
    // (the book that was asked about is named in the answer by its title alone)
    let asked = book_arg(lib, a).ok().map(|b| b.k.as_str());
    let books: Vec<(String, i64)> = lib.books.iter().filter_map(|b| of(b).filter(|_| asked == Some(b.k.as_str()) || text.contains(&b.k))).collect();
    let how = crate::limits::How::Copy;
    let over = crate::limits::take(data_dir, &books, &text, how, false)?;
    if over.is_empty() {
        return Ok(text);
    }
    let said = crate::limits::say(&over, how);
    if tool == "eshkolot_read" {
        bail!("{said}");
    }
    let rest = Library::of(lib.books.iter().filter(|b| of(b).is_none_or(|(p, i)| !over.iter().any(|o| o.pack == p && o.id == i))).cloned().collect());
    let text = call_in(data_dir, &rest, tool, a)?;
    let books: Vec<(String, i64)> = books.into_iter().filter(|(p, i)| !over.iter().any(|o| o.pack == *p && o.id == *i)).collect();
    crate::limits::must(data_dir, &books, &text)?;
    Ok(format!("{said}\n\n{text}"))
}
/// A tool over a library of the caller's choice: the conversation inside the program reads only a part of it
/// (`chat/reach.rs`), and no tool gives a word of a book that is not in it.
pub fn call_in(data_dir: &Path, lib: &Library, tool: &str, a: &Value) -> Result<String> {
    match tool {
        "eshkolot_library" => library(lib, a),
        "eshkolot_find_book" => find_book(lib, a),
        "eshkolot_search" => search(data_dir, lib, a),
        "eshkolot_read" => read(data_dir, lib, a),
        "eshkolot_contents" => contents(data_dir, lib, a),
        "eshkolot_reference" => reference(data_dir, lib, a),
        "eshkolot_check_refs" => super::check::run(data_dir, lib, a),
        "eshkolot_links" => links(data_dir, lib, a),
        "eshkolot_cited_by" => cited_by(data_dir, lib, a),
        _ => bail!("אין כלי בשם {tool}"),
    }
}

// ---------------------------------------------------------------- the arguments

/// The furthest page a search gives.
const MAX_OFFSET: usize = 500;
fn text_of(a: &Value, k: &str) -> String {
    match &a[k] {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}
fn num_of(a: &Value, k: &str) -> Option<u64> {
    match &a[k] {
        Value::Number(n) => n.as_u64().or_else(|| n.as_f64().filter(|f| *f >= 0.0).map(|f| f as u64)),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}
fn flag_of(a: &Value, k: &str) -> bool {
    match &a[k] {
        Value::Bool(b) => *b,
        Value::String(s) => matches!(s.trim(), "true" | "1" | "yes" | "כן"),
        Value::Number(n) => n.as_i64() == Some(1),
        _ => false,
    }
}
fn list_of(a: &Value, k: &str) -> Vec<String> {
    match &a[k] {
        Value::String(s) if !s.trim().is_empty() => vec![s.trim().to_string()],
        Value::Array(v) => v.iter().filter_map(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
        _ => vec![],
    }
}
/// 1,234
fn num(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// A word the index keeps without its final letters, written as it is read.
fn finals(w: &str) -> String {
    let mut c: Vec<char> = w.chars().collect();
    if let Some(l) = c.last_mut() {
        *l = match *l {
            'כ' => 'ך',
            'מ' => 'ם',
            'נ' => 'ן',
            'פ' => 'ף',
            'צ' => 'ץ',
            x => x,
        };
    }
    c.into_iter().collect()
}

// ---------------------------------------------------------------- the books

/// The words of a name, as names are compared.
fn tokens(s: &str) -> Vec<String> {
    super::name_key(s).split(' ').filter(|t| !t.is_empty()).map(String::from).collect()
}

/// The books a name may mean, the best first: (how well, the book).
fn books_named(lib: &Library, name: &str, max: usize) -> Vec<(u32, usize)> {
    let want = tokens(name);
    if want.is_empty() {
        return vec![];
    }
    // a name as people say it: רמב"ם הלכות תשובה, שו"ע אורח חיים
    let said = |short: &str, full: &str| (want[0] == super::name_key(short) && want.len() > 1).then(|| format!("{} {}", super::name_key(full), want[1..].join(" ")));
    let whole = said("רמב\"ם", "משנה תורה").or_else(|| said("שו\"ע", "שולחן ערוך")).or_else(|| said("שלחן ערוך", "שולחן ערוך")).unwrap_or_else(|| want.join(" "));
    let want: Vec<String> = whole.split(' ').map(String::from).collect();
    // the base text a short name means: אבות is משנה אבות, אורח חיים is the Shulchan Arukh's
    let base: Vec<String> = ["משנה", "שולחן ערוך", "משנה תורה", "משנה תורה הלכות", "תלמוד בבלי"].iter().map(|p| super::name_key(&format!("{p} {whole}"))).collect();
    let mut best: HashMap<usize, u32> = HashMap::new();
    for (key, list) in &lib.by_name {
        let score = if *key == whole {
            100
        } else if base.contains(key) {
            95
        } else if key.starts_with(&whole) && key[whole.len()..].starts_with(' ') {
            80
        } else {
            let have: Vec<&str> = key.split(' ').collect();
            if want.iter().all(|w| have.contains(&w.as_str())) {
                70
            } else if key.contains(&whole) {
                55
            } else if want.iter().all(|w| key.contains(w.as_str())) {
                45
            } else {
                0
            }
        };
        if score > 0 {
            // a shorter name answers better than a longer one that also holds the words
            let s = score * 100 + 99 - (key.chars().count().min(99) as u32);
            for &i in list {
                let e = best.entry(i).or_insert(0);
                *e = (*e).max(s);
            }
        }
    }
    // words of the name that are the folders' ("רש"י בראשית": the book בראשית in the folder of רש"י)
    if best.is_empty() && want.len() > 1 {
        for (i, b) in lib.books.iter().enumerate() {
            let t = tokens(&b.title);
            if t.is_empty() || !t.iter().all(|x| want.contains(x)) {
                continue;
            }
            let f = super::name_key(b.folder());
            if want.iter().all(|w| t.contains(w) || f.contains(w.as_str())) {
                best.insert(i, 4000 - t.len() as u32);
            }
        }
    }
    let mut out: Vec<(u32, usize)> = best.into_iter().map(|(i, s)| (s, i)).collect();
    out.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    out.truncate(max);
    out
}

/// The one book a tool was asked about: its place in the library as the tools give it, or its name.
fn book_arg<'a>(lib: &'a Library, a: &Value) -> Result<&'a Book> {
    let name = text_of(a, "book");
    if name.is_empty() {
        bail!("חסר הפרמטר book: שם הספר, או מקומו בספרייה כפי שהכלים נותנים אותו");
    }
    if let Some(b) = lib.get(&name) {
        return Ok(b);
    }
    let found = books_named(lib, &name, 8);
    match found.first() {
        None => bail!("לא נמצא בספרייה ספר בשם \"{name}\". אפשר לחפש את שמו ב־eshkolot_find_book."),
        Some(&(s, i)) => {
            // the name itself, or the one book that answers it
            let exact: Vec<usize> = found.iter().filter(|x| x.0 / 100 == s / 100).map(|x| x.1).collect();
            if s / 100 >= 95 || exact.len() == 1 {
                return Ok(&lib.books[prefer(lib, &exact).unwrap_or(i)]);
            }
            let mut msg = format!("השם \"{name}\" מתאים לכמה ספרים. יש לבחור אחד ולתת את ה־book שלו:\n");
            for (_, i) in &found {
                let _ = writeln!(msg, "- {} | book: {}", lib.books[*i].title, lib.books[*i].k);
            }
            bail!(msg)
        }
    }
}

/// Of several books of one name (the same book in several pools), the one to read: the library אשכולות' own
/// text, then Otzaria's, then the first in the library's order.
pub(super) fn prefer(lib: &Library, list: &[usize]) -> Option<usize> {
    let rank = |i: &usize| match lib.books[*i].pack.as_str() {
        "eshkolot" => 0,
        "otzaria" => 1,
        "" => 3,
        _ => 2,
    };
    list.iter().min_by_key(|i| (rank(i), **i)).copied()
}

pub(super) fn parsed(data_dir: &Path, b: &Book) -> Result<Arc<Parsed>> {
    crate::bookmap::book_of(data_dir, &b.book_src(), &b.title).map_err(|e| anyhow!("הספר \"{}\" לא נקרא: {e}", b.title))
}

/// The link that opens a place in the program (`87-book-links.ts`): only a pack's book has one.
/// Without the title (`t`): the user sees the address itself, so it is kept short, and the window reads the name from `w`.
pub(super) fn link(b: &Book, line: Option<usize>) -> Option<String> {
    if b.pack.is_empty() || b.work.is_empty() {
        return None;
    }
    let enc = |s: &str| {
        let mut o = String::new();
        for &c in s.as_bytes() {
            if c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.' | b'~') {
                o.push(c as char);
            } else {
                let _ = write!(o, "%{c:02X}");
            }
        }
        o
    };
    let mut u = format!("{}://open?p={}&w={}", super::link_scheme(), enc(&b.pack), enc(&b.work));
    if let Some(l) = line {
        let _ = write!(u, "&l={l}");
    }
    Some(u)
}

/// The entry of a book that holds a line of its text.
fn entry_at(p: &Parsed, line: usize) -> usize {
    p.e.iter().rposition(|e| e.raw <= line).unwrap_or(0)
}
/// The headings over an entry, from the top level down.
fn heads_over(p: &Parsed, at: usize) -> Vec<String> {
    let mut heads: Vec<(u8, String)> = vec![];
    for e in &p.e[..=at.min(p.e.len().saturating_sub(1))] {
        if let Some(h) = e.h {
            heads.retain(|(l, _)| *l < h);
            heads.push((h, plain(e.text.as_deref().unwrap_or(&e.html), false)));
        }
    }
    heads.into_iter().map(|x| x.1).collect()
}

/// A line's place as it is told: the headings over it, without the book's own name at their head.
pub(super) fn place_of(p: &Parsed, at: usize, b: &Book) -> String {
    let mut heads = heads_over(p, at);
    if heads.first().is_some_and(|h| super::name_key(h) == super::name_key(&b.title)) {
        heads.remove(0);
    }
    heads.join(" › ")
}

/// The words of a text around the first of `needles` found in it, about `n` letters of them.
pub(super) fn around(text: &str, needles: &[&str], n: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= n {
        return text.to_string();
    }
    let at = needles.iter().filter(|x| !x.is_empty()).find_map(|x| text.find(x)).map(|b| text[..b].chars().count());
    let Some(at) = at else { return cut(text, n) };
    let mut from = at.saturating_sub(n / 2);
    // from the start of a word
    while from > 0 && from < at && chars[from - 1] != ' ' {
        from += 1;
    }
    let rest: String = chars[from..].iter().collect();
    format!("{}{}", if from > 0 { "… " } else { "" }, cut(&rest, n))
}

// ---------------------------------------------------------------- eshkolot_library

fn library(lib: &Library, a: &Value) -> Result<String> {
    let path = text_of(a, "folder").trim_matches('/').to_string();
    let mut folders: BTreeMap<usize, (String, u32)> = BTreeMap::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut books: Vec<&Book> = vec![];
    for (i, b) in lib.books.iter().enumerate() {
        let f = b.folder();
        let rest = if path.is_empty() {
            f
        } else if f == path {
            ""
        } else if let Some(r) = f.strip_prefix(path.as_str()).and_then(|r| r.strip_prefix('/')) {
            r
        } else {
            continue;
        };
        if rest.is_empty() {
            if !path.is_empty() || f.is_empty() {
                books.push(b);
            }
            continue;
        }
        let first = rest.split('/').next().unwrap_or("").to_string();
        let at = *seen.entry(first.clone()).or_insert(i);
        folders.entry(at).or_insert((first, 0)).1 += 1;
    }
    if folders.is_empty() && books.is_empty() {
        bail!("אין בספרייה תיקייה \"{path}\". קריאה בלי folder מציגה את המדורים הראשיים.");
    }
    let mut out = String::new();
    if path.is_empty() {
        let _ = writeln!(out, "הספרייה של {}: {} ספרים.", super::app_name(), num(lib.books.len() as u64));
        let mut pools: BTreeMap<&str, u32> = BTreeMap::new();
        for b in &lib.books {
            *pools
                .entry(if b.pack.is_empty() {
                    "ספרים שהמשתמש הוסיף"
                } else if b.pool.is_empty() {
                    b.pack.as_str()
                } else {
                    b.pool.as_str()
                })
                .or_default() += 1;
        }
        let _ = writeln!(out, "מאגרים: {}", pools.iter().map(|(k, n)| format!("{k} ({})", num(*n as u64))).collect::<Vec<_>>().join(", "));
        let _ = writeln!(out, "\nהמדורים הראשיים (folder):");
    } else {
        let _ = writeln!(out, "התיקייה \"{path}\":");
    }
    for (name, n) in folders.values() {
        let full = if path.is_empty() { name.clone() } else { format!("{path}/{name}") };
        let _ = writeln!(out, "- {full} ({} ספרים)", num(*n as u64));
    }
    let max = num_of(a, "limit").unwrap_or(150).clamp(1, 500) as usize;
    for b in books.iter().take(max) {
        let _ = writeln!(out, "* {} | book: {}", b.title, b.k);
    }
    if books.len() > max {
        let _ = writeln!(out, "(ועוד {} ספרים בתיקייה זו; אפשר להגדיל את limit או לחפש שם ב־eshkolot_find_book)", books.len() - max);
    }
    Ok(out)
}

// ---------------------------------------------------------------- eshkolot_find_book

/// A book in a list: its name, who wrote it and when, its folder and its `book`.
fn book_line(b: &Book) -> String {
    let who = if b.authors.is_empty() { String::new() } else { format!(" — {}", b.authors.join(", ")) };
    let when = if b.era == 0 { String::new() } else { format!(" ({})", period::name(b)) };
    format!("- {}{who}{when} — {} | book: {}", b.title, b.folder(), b.k)
}

fn find_book(lib: &Library, a: &Value) -> Result<String> {
    let (name, author) = (text_of(a, "name"), text_of(a, "author"));
    if name.is_empty() && author.is_empty() {
        bail!("חסר הפרמטר name (שם הספר) או author (שם המחבר)");
    }
    let max = num_of(a, "limit").unwrap_or(if name.is_empty() { 60 } else { 20 }).clamp(1, 300) as usize;
    let mut out = String::new();
    if author.is_empty() {
        let found = books_named(lib, &name, max);
        if found.is_empty() {
            let who = period::authors(lib, &name);
            if !who.names.is_empty() && who.by_book.is_none() {
                return Ok(format!("לא נמצא בספרייה ספר בשם \"{name}\", אבל יש בה ספרים של {}. לרשימתם: author במקום name.", who.names.join(" · ")));
            }
            return Ok(format!("לא נמצא בספרייה ספר ששמו מתאים ל\"{name}\". כדאי לנסות שם קצר יותר או כתיב אחר, או לדפדף ב־eshkolot_library."));
        }
        let _ = writeln!(out, "ספרים ששמם מתאים ל\"{name}\":");
        for (_, i) in found {
            let _ = writeln!(out, "{}", book_line(&lib.books[i]));
        }
        return Ok(out);
    }
    let who = period::authors_or_why(lib, &author)?;
    let mut list: Vec<&Book> = lib.books.iter().filter(|b| by_one_of(b, &who.names)).collect();
    if !name.is_empty() {
        let named: HashSet<usize> = books_named(lib, &name, usize::MAX).into_iter().map(|x| x.1).collect();
        list.retain(|b| lib.by_key.get(&b.k).is_some_and(|i| named.contains(i)));
    }
    if let Some(b) = &who.by_book {
        let _ = writeln!(out, "(המחבר זוהה לפי ספרו \"{b}\")");
    }
    // one person is one line; a name that several bear is told apart
    let count = |n: &String| list.iter().filter(|b| b.authors.contains(n)).count();
    if who.names.len() > 1 {
        let _ = writeln!(out, "השם \"{author}\" מתאים לכמה מחברים: {}. לספרי אחד מהם: author עם שמו המלא.", who.names.iter().take(20).map(|n| format!("{n} ({})", count(n))).collect::<Vec<_>>().join(" · "));
    }
    let _ = writeln!(
        out,
        "{} ספרים של {} בספרייה{}, לפי סדר הספרייה:",
        num(list.len() as u64),
        if who.names.len() == 1 { who.names[0].as_str() } else { "מחברים אלה" },
        if name.is_empty() { String::new() } else { format!(" ששמם מתאים ל\"{name}\"") }
    );
    for b in list.iter().take(max) {
        let _ = writeln!(out, "{}", book_line(b));
    }
    if list.len() > max {
        let _ = writeln!(out, "(ועוד {}; אפשר להגדיל את limit)", list.len() - max);
    }
    let _ = writeln!(out, "(לא לכל ספר בספרייה רשום מחבר, ולכן ייתכנו ספרים נוספים.)");
    Ok(out)
}
fn by_one_of(b: &Book, names: &[String]) -> bool {
    b.authors.iter().any(|x| names.contains(x))
}

// ---------------------------------------------------------------- eshkolot_search

/// The books a search is kept to: each item a book (its place or name) or a folder of the library.
fn scope(lib: &Library, items: &[String]) -> Result<Option<Vec<String>>> {
    if items.is_empty() {
        return Ok(None);
    }
    let mut keys: Vec<String> = vec![];
    for it in items {
        let it = it.trim_matches('/');
        // sections as people call them
        const SAID: [(&str, &str); 12] = [
            ("תנ\"ך", "מקרא"),
            ("תנך", "מקרא"),
            ("ש\"ס", "תלמוד בבלי"),
            ("גמרא", "תלמוד בבלי"),
            ("בבלי", "תלמוד בבלי"),
            ("תלמוד", "תלמוד בבלי"),
            ("ירושלמי", "תלמוד ירושלמי"),
            ("רמב\"ם", "הלכה/משנה תורה"),
            ("שו\"ע", "הלכה/שולחן ערוך"),
            ("שלחן ערוך", "הלכה/שולחן ערוך"),
            ("מדרש", "מדרשים"),
            ("שות", "שו\"ת"),
        ];
        let key = super::name_key(it);
        let it = SAID.iter().find(|x| super::name_key(x.0) == key).map_or(it, |x| x.1);
        if let Some(b) = lib.get(it) {
            keys.push(b.k.clone());
            continue;
        }
        // a folder: by its whole path, or by its last parts ("תלמוד בבלי", "הלכה/שולחן ערוך")
        let inside: Vec<&Book> = lib
            .books
            .iter()
            .filter(|b| {
                let f = b.folder();
                f == it || f.starts_with(&format!("{it}/")) || f.ends_with(&format!("/{it}")) || f.contains(&format!("/{it}/"))
            })
            .collect();
        if !inside.is_empty() {
            keys.extend(inside.iter().map(|b| b.k.clone()));
            continue;
        }
        let named = books_named(lib, it, 40);
        let top = named.first().map(|x| x.0 / 100).unwrap_or(0);
        if top < 70 {
            let mut tops: Vec<&str> = vec![];
            for b in &lib.books {
                let t = b.folder().split('/').next().unwrap_or("");
                if !t.is_empty() && !tops.contains(&t) {
                    tops.push(t);
                }
            }
            bail!("\"{it}\" (בפרמטר in) אינו ספר ואינו תיקייה בספרייה. המדורים הראשיים: {}. תיקיות פנימיות מציג eshkolot_library, ושמות ספרים eshkolot_find_book.", tops.join(", "));
        }
        keys.extend(named.iter().filter(|x| x.0 / 100 == top).map(|x| lib.books[x.1].k.clone()));
    }
    keys.sort();
    keys.dedup();
    Ok(Some(keys))
}

/// What was searched, when nothing was found in the books chosen: that their text is there and was read, so "nothing
/// found" is told apart from a book that has no text or is not in the index yet.
fn searched(data_dir: &Path, lib: &Library, keys: &[String]) -> String {
    let missing: Vec<&str> = crate::corpus::not_indexed(data_dir, keys).into_iter().map(|k| lib.get(k).map_or(k, |b| b.title.as_str())).collect();
    if !missing.is_empty() {
        let names = missing.iter().take(8).copied().collect::<Vec<_>>().join(", ");
        return format!(
            "שים לב: {} מתוך {} הספרים שנבחרו אינם באינדקס החיפוש (אין להם טקסט, או שהאינדקס שלהם עוד לא מוכן או לא עודכן), ולכן לא נבדקו: {names}{}. בהם אי אפשר להסיק שאין התאמה.",
            num(missing.len() as u64),
            num(keys.len() as u64),
            if missing.len() > 8 { ", …" } else { "" }
        );
    }
    match keys {
        [k] => {
            let Some(b) = lib.get(k) else { return String::new() };
            let lines = parsed(data_dir, b).map(|p| p.e.iter().filter(|e| e.h.is_none()).count()).unwrap_or(0);
            if lines == 0 {
                return format!("הטקסט של \"{}\" לא נקרא עכשיו, ולכן אי אפשר להסיק שאין בו התאמה.", b.title);
            }
            format!("הטקסט של \"{}\" קיים בספרייה ונבדק כולו ({} שורות): המילים אינן בו בצורה שחופשה.", b.title, num(lines as u64))
        }
        _ => format!("כל {} הספרים שנבחרו נמצאים באינדקס ונבדקו.", num(keys.len() as u64)),
    }
}

fn search(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let query = text_of(a, "query");
    if query.is_empty() {
        bail!("חסר הפרמטר query");
    }
    let mode = match text_of(a, "mode").as_str() {
        "" | "smart" => "smart",
        "words" => "words",
        "exact" => "exact",
        "phrase" => "phrase",
        "syntax" => "syntax",
        other => bail!("mode לא מוכר: {other}. האפשרויות: smart, words, exact, phrase, syntax"),
    };
    let limit = num_of(a, "limit").unwrap_or(15).clamp(1, 60) as usize;
    // each page reads the books of the pages before it again (they are ranked together), so there is an end to it:
    // an offset of 100,000 read every book found, a minute's work
    let offset = num_of(a, "offset").unwrap_or(0) as usize;
    if offset > MAX_OFFSET {
        bail!("אפשר לדפדף עד offset={MAX_OFFSET}. כדי להגיע לתוצאות אחרות יש לצמצם את החיפוש: מילים נוספות, או הגבלה למדור או לספר (in).");
    }
    let per_book = num_of(a, "per_book").unwrap_or(2).clamp(1, 30) as u32;
    let sort = match text_of(a, "sort").as_str() {
        "library" => Sort::Library,
        "period" => Sort::Period,
        _ => Sort::Best,
    };
    let mut only = scope(lib, &list_of(a, "in"))?;
    let mut notes: Vec<String> = vec![];
    // of some periods, or of an author
    let periods = period::asked_all(&list_of(a, "period"))?;
    let author = text_of(a, "author");
    let who = if author.is_empty() { None } else { Some(period::authors_or_why(lib, &author)?) };
    if !periods.is_empty() || who.is_some() {
        let inside: Option<HashSet<String>> = only.map(|v| v.into_iter().collect());
        let fits = |b: &&Book| (periods.is_empty() || periods.contains(&b.era)) && who.as_ref().is_none_or(|w| by_one_of(b, &w.names)) && inside.as_ref().is_none_or(|s| s.contains(&b.k));
        let keys: Vec<String> = lib.books.iter().filter(fits).map(|b| b.k.clone()).collect();
        if keys.is_empty() {
            bail!("אין בספרייה ספרים שמתאימים לכל ההגבלות יחד (in, period, author).");
        }
        if let Some(w) = &who {
            notes.push(format!("חיפוש בספרי {} ({} ספרים)", w.names.join(" · "), num(keys.len() as u64)));
        }
        only = Some(keys);
    }
    let term = |w: &str, add: bool, stem: bool| TermIn { text: w.to_string(), pre: add, plene: add, suf: add, approx: false, stem, less: vec![] };
    let mut q = match mode {
        "syntax" => {
            let p = crate::ssyntax::parse_with(&query, &Default::default());
            notes.extend(p.notes.iter().map(|n| format!("הערת התחביר: {n}")));
            p.q
        }
        "smart" => {
            let p = crate::squery::prep_as(&query, true);
            if !p.dropped.is_empty() {
                notes.push(format!("מילות שאלה וקישור שלא חופשו: {}", p.dropped.join(", ")));
            }
            QueryIn { mode: "basic".into(), terms: p.text.split_whitespace().map(|w| term(w, true, true)).collect(), smart: true, ..Default::default() }
        }
        _ => {
            let words: Vec<&str> = query.split_whitespace().collect();
            let add = mode == "words";
            let gaps = if mode == "phrase" { vec![Gap { lo: 1, hi: 1 }; words.len().saturating_sub(1)] } else { vec![] };
            QueryIn { mode: "basic".into(), terms: words.iter().map(|w| term(w, add, false)).collect(), gaps, ..Default::default() }
        }
    };
    q.notes = flag_of(a, "notes");
    q.heads = flag_of(a, "headings");
    if q.terms.iter().all(|t| t.text.trim().is_empty()) {
        bail!("אין בשאילתה מילים לחיפוש");
    }
    let scoped = only.is_some();
    // a part of the library is searched as such: the index holds the whole of it
    let only = only.or_else(|| lib.part.then(|| lib.books.iter().map(|b| b.k.clone()).collect()));
    let asked = if scoped { only.clone().unwrap_or_default() } else { vec![] };
    let (hits, found) = crate::corpus::hits_for(data_dir, &q, only.clone()).map_err(|e| anyhow!("החיפוש לא בוצע: {e}"))?;
    let smart = mode == "smart";
    let mode_name = match mode {
        "smart" => "חכם",
        "words" => "מילים עם תוספות",
        "exact" => "מדויק",
        "phrase" => "צירוף רצוף",
        _ => "תחביר",
    };
    let mut out = String::new();
    if hits.total == 0 {
        let _ = writeln!(out, "לא נמצאו תוצאות לחיפוש \"{query}\" ({mode_name}){}.", if scoped { " בספרים שנבחרו" } else { "" });
        for n in &notes {
            let _ = writeln!(out, "{n}");
        }
        if scoped {
            let _ = writeln!(out, "{}", searched(data_dir, lib, &asked));
        }
        let _ = writeln!(out, "הצעות: פחות מילים, מילה נרדפת או כתיב אחר, mode אחר (smart מוצא גם נטיות ושורה שחסרה בה מילה), או בלי ההגבלה in.");
        return Ok(out);
    }
    // the books in the library's own order (the order of the generations inside each section)
    let place = |k: &str| lib.by_key.get(k).copied().unwrap_or(usize::MAX);
    let in_scope = if scoped { " (בספרים שנבחרו)" } else { "" };
    let by_period = sort == Sort::Period && periods.len() != 1;
    let (list, more) = if by_period {
        if offset > 0 {
            bail!("ב־sort=period אין offset: לתוצאות נוספות מתקופה אחת יש לתת period עם שמה (למשל period=[\"ראשונים\"]), ואז offset.");
        }
        (vec![], false)
    } else {
        let mut books = hits.books.clone();
        match sort {
            Sort::Library => books.sort_by_key(|b| place(&b.k)),
            Sort::Best => books.sort_by(|x, y| y.best.cmp(&x.best).then(place(&x.k).cmp(&place(&y.k)))),
            Sort::Period => books.sort_by_key(|b| early_first(lib, smart, &b.k, b.best, 0)),
        }
        // enough books to fill the page asked for, whatever each gives
        let take = books.len().min((offset + limit).max(8));
        let want: Vec<(String, u32)> = books[..take].iter().map(|b| (b.k.clone(), per_book)).collect();
        let mut list = crate::corpus::rows_for(data_dir, &found, &want)?;
        match sort {
            Sort::Library => list.sort_by(|x, y| place(&x.k).cmp(&place(&y.k)).then(x.l.cmp(&y.l))),
            Sort::Best => list.sort_by(|x, y| y.rel.cmp(&x.rel).then(place(&x.k).cmp(&place(&y.k))).then(x.l.cmp(&y.l))),
            Sort::Period => list.sort_by_key(|r| early_first(lib, smart, &r.k, r.rel, r.l)),
        }
        let more = list.len() > offset + limit || books.len() > take;
        (list.into_iter().skip(offset).take(limit).collect(), more)
    };
    if by_period {
        let _ = writeln!(out, "חיפוש \"{query}\" ({mode_name}): {} שורות ב־{} ספרים{in_scope}, לפי תקופות: המוקדמות תחילה, ובכל תקופה המתאימות ביותר.", num(hits.total), num(hits.books.len() as u64));
    } else {
        let _ = writeln!(
            out,
            "חיפוש \"{query}\" ({mode_name}): {} שורות ב־{} ספרים{in_scope}. מוצגות {}–{}, {}.",
            num(hits.total),
            num(hits.books.len() as u64),
            offset + 1,
            offset + list.len(),
            match sort {
                Sort::Library => "לפי סדר הספרייה",
                _ => "הטובות ביותר תחילה, ובין שוות לפי סדר הספרייה",
            }
        );
    }
    for n in &notes {
        let _ = writeln!(out, "{n}");
    }
    // where the lines are, by the library's sections
    // by section and the folder under it, or by section alone when those are too many to read
    let two: HashSet<String> = hits.books.iter().filter_map(|b| lib.get(&b.k)).map(|b| b.folder().split('/').take(2).collect::<Vec<_>>().join("/")).collect();
    let sec_depth = if two.len() > 14 { 1 } else { 2 };
    let mut by_section: BTreeMap<usize, (String, u64, u32)> = BTreeMap::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    for b in &hits.books {
        let Some(bk) = lib.get(&b.k) else { continue };
        let f = bk.folder();
        let sec: String = f.split('/').take(sec_depth).collect::<Vec<_>>().join("/");
        let at = *seen.entry(sec.clone()).or_insert_with(|| place(&b.k));
        let e = by_section.entry(at).or_insert((sec, 0, 0));
        e.1 += b.n as u64;
        e.2 += 1;
    }
    if by_section.len() > 1 {
        let mut secs: Vec<&(String, u64, u32)> = by_section.values().collect();
        let all = secs.len();
        secs.truncate(14);
        let _ = writeln!(out, "לפי מדור: {}{}", secs.iter().map(|(s, n, k)| format!("{s} {} ({k} ספרים)", num(*n))).collect::<Vec<_>>().join(" · "), if all > 14 { " · …" } else { "" });
    }
    // the forms the words were found in (the smart search and the additions)
    let forms: Vec<String> = hits.forms.iter().map(|f| f.iter().filter(|x| x.g >= 2).take(6).map(|x| format!("{} {}", finals(&x.w), num(x.n as u64))).collect::<Vec<_>>().join(", ")).filter(|f| f.contains(',')).collect();
    if !forms.is_empty() {
        let _ = writeln!(out, "הצורות שנמצאו: {}", forms.join(" | "));
    }
    let abbr: Vec<String> = hits.abbr.iter().filter(|s| s.on && s.lines > 0).map(|s| format!("{} ({})", s.form, num(s.lines as u64))).collect();
    if !abbr.is_empty() {
        let _ = writeln!(out, "חופש גם לפי ראשי תיבות: {}", abbr.join(", "));
    }
    if hits.legacy {
        let _ = writeln!(out, "(חלק מהמאגרים עוד לא עודכנו לאינדקס החדש ואינם בתוצאות אלה)");
    }
    if by_period {
        write_periods(&mut out, data_dir, lib, &Periods { q: &q, smart, only: only.as_deref(), limit, per_book, periods: &periods }, &hits, &found)?;
    } else {
        for (i, r) in list.iter().enumerate() {
            write_row(&mut out, lib, r, offset + i + 1, &hits);
        }
        let _ = writeln!(out);
        if more {
            let next = offset + list.len();
            if next <= MAX_OFFSET {
                let _ = writeln!(out, "יש תוצאות נוספות: offset={next}.");
            } else {
                let _ = writeln!(out, "יש תוצאות נוספות, אבל הדפדוף מסתיים כאן. כדי להגיע אליהן יש לצמצם את החיפוש: מילים נוספות, או הגבלה למדור או לספר (in).");
            }
        }
    }
    let _ = writeln!(out, "הקטע המוצג הוא רק סביבת המילים. לפני ציטוט או מסקנה יש לקרוא את המקום ב־eshkolot_read (book, line).");
    Ok(out)
}

#[derive(Clone, Copy, PartialEq)]
enum Sort {
    Best,
    Library,
    Period,
}

/// A result as it is written: its book, place and period, the values the other tools take, and the words around.
fn write_row(out: &mut String, lib: &Library, r: &crate::corpus::Row, n: usize, hits: &crate::corpus::Hits) {
    let b = lib.get(&r.k);
    let title = b.map(|b| b.title.as_str()).unwrap_or(&r.k);
    let mut of: Vec<&str> = b.map(|b| b.folder()).filter(|f| !f.is_empty()).into_iter().collect();
    of.extend(b.filter(|b| b.era > 0).map(period::name));
    let _ = writeln!(out, "\n{n}. {title}{}{}", if r.r.is_empty() { String::new() } else { format!(", {}", r.r) }, if of.is_empty() { String::new() } else { format!(" [{}]", of.join(" · ")) });
    let words_n = hits.forms.len();
    let lacks = r.words.iter().filter(|w| w.is_empty()).count();
    let in_book = hits.books.iter().find(|b| b.k == r.k).map_or(0, |b| b.n);
    let _ = writeln!(
        out,
        "   book: {} | line: {}{}{}",
        r.k,
        r.l,
        if in_book > 1 { format!(" | {} תוצאות בספר", num(in_book as u64)) } else { String::new() },
        if lacks > 0 && words_n > 0 { format!(" | נמצאו {} מתוך {} המילים", words_n.saturating_sub(lacks), words_n) } else { String::new() }
    );
    let _ = writeln!(out, "   {}", cut(&snippet(&r.snip), 700));
}

// ---------------------------------------------------------------- the results by their periods

/// How well a line answers, in a few steps: a line of an early book comes before a line of a later one that answers
/// as well, not only before one that answers the very same. (`rel` of the smart search: 150 and more = every word as
/// it was typed or by the additions, and the tens over it tell how near one another they stand.)
fn step_of(smart: bool, rel: u8) -> u8 {
    match (smart, rel) {
        (true, 180..) => 3,
        (true, 150..) => 2,
        (true, 100..) => 1,
        (true, _) => 0,
        (false, r) => r / 8,
    }
}
type Early = (std::cmp::Reverse<u8>, (u8, u8), usize, u64);
fn early_first(lib: &Library, smart: bool, k: &str, rel: u8, line: u64) -> Early {
    let at = lib.by_key.get(k).copied().unwrap_or(usize::MAX);
    (std::cmp::Reverse(step_of(smart, rel)), lib.books.get(at).map_or((u8::MAX, 0), period::rank), at, line)
}

struct Periods<'a> {
    q: &'a QueryIn,
    smart: bool,
    only: Option<&'a [String]>,
    limit: usize,
    per_book: u32,
    periods: &'a [u8],
}

/// The best lines of every period, the early ones first, and whether an early source has the words at all.
fn write_periods(out: &mut String, data_dir: &Path, lib: &Library, a: &Periods, hits: &crate::corpus::Hits, found: &Arc<crate::corpus::Found>) -> Result<()> {
    use crate::corpus::{Found, Hits, HitsBook, Row};
    let era = |k: &str| lib.get(k).map_or(0, |b| b.era);
    let early = |e: u8| e == 1 || e == period::CHAZAL;
    // plenty of lines have every word, so those that lack one were left out: among the early sources they are not
    let near: Option<(Hits, Arc<Found>)> = if hits.whole {
        let inside: Option<HashSet<&str>> = a.only.map(|v| v.iter().map(String::as_str).collect());
        let keys: Vec<String> = lib.books.iter().filter(|b| early(b.era) && inside.as_ref().is_none_or(|s| s.contains(b.k.as_str()))).map(|b| b.k.clone()).collect();
        if keys.is_empty() {
            None
        } else {
            crate::corpus::hits_for(data_dir, a.q, Some(keys)).ok()
        }
    } else {
        None
    };
    let mut groups: BTreeMap<(bool, u8), Vec<&HitsBook>> = BTreeMap::new();
    for b in hits.books.iter().filter(|b| !(near.is_some() && early(era(&b.k)))).chain(near.iter().flat_map(|n| &n.0.books)) {
        let e = era(&b.k);
        groups.entry((e == 0, e)).or_default().push(b);
    }
    // the periods found share the page, the Sages with more of it
    let share = (a.limit / groups.len().max(1)).max(2);
    let mut told_all = false;
    let mut n = 0;
    let mut early_out: Vec<(u8, bool, bool)> = vec![];
    let mut body = String::new();
    for ((_, e), books) in &mut groups {
        let (hits, found) = near.as_ref().filter(|_| early(*e)).map_or((hits, found), |x| (&x.0, &x.1));
        let quota = if *e == period::CHAZAL { share + share / 2 + 1 } else { share };
        books.sort_by_key(|b| early_first(lib, a.smart, &b.k, b.best, 0));
        let want: Vec<(String, u32)> = books.iter().take(quota * 2 + 2).map(|b| (b.k.clone(), a.per_book)).collect();
        let mut rows = crate::corpus::rows_for(data_dir, found, &want)?;
        rows.sort_by_key(|r| early_first(lib, a.smart, &r.k, r.rel, r.l));
        // one place of a book that is in two of the pools is one source
        let mut seen: HashMap<(String, String), String> = HashMap::new();
        rows.retain(|r| {
            let title = lib.get(&r.k).map(|b| super::name_key(&b.title)).unwrap_or_default();
            r.r.is_empty() || *seen.entry((title, r.r.clone())).or_insert_with(|| r.k.clone()) == r.k
        });
        let full = |r: &Row| r.words.iter().all(|w| !w.is_empty()) && (!a.smart || r.rel >= 150);
        if early(*e) {
            early_out.push((*e, true, rows.iter().any(full)));
        }
        let lines: u64 = books.iter().map(|b| b.n as u64).sum();
        let shown = rows.len().min(quota);
        let _ = writeln!(body, "\n=== {}: {} שורות ב־{} ספרים{}", period::PERIODS[*e as usize], num(lines), num(books.len() as u64), if lines > shown as u64 { format!(" (מוצגות {shown})") } else { String::new() });
        told_all |= lines > shown as u64;
        for r in rows.iter().take(quota) {
            n += 1;
            write_row(&mut body, lib, r, n, hits);
        }
    }
    // what an answer to "what is the source" stands on: said outright, never left to be guessed
    let asked: Vec<u8> = [1, period::CHAZAL].into_iter().filter(|e| a.periods.is_empty() || a.periods.contains(e)).collect();
    if a.only.is_none_or(|v| v.iter().any(|k| early(era(k)))) && !asked.is_empty() {
        let names = asked.iter().map(|&e| period::PERIODS[e as usize]).collect::<Vec<_>>().join(" וב");
        if early_out.is_empty() {
            let _ = writeln!(out, "מקור קדום: לא נמצאה ב{names} שורה מתאימה לחיפוש הזה. אין לייחס להם את הלשון בלי חיפוש נוסף בלשון אחרת.");
        } else if !early_out.iter().any(|x| x.2) {
            let _ = writeln!(out, "מקור קדום: ב{names} אין שורה שיש בה את כל המילים כפי שנכתבו; השורות המובאות משם חלקיות או בנטייה אחרת, ויש לקרוא אותן לפני שמייחסים להן את העניין.");
        }
    }
    out.push_str(&body);
    let _ = writeln!(out);
    if told_all {
        let _ = writeln!(out, "לעוד תוצאות מתקופה אחת: period עם שמה (למשל period=[\"ראשונים\"]), ו־offset.");
    }
    Ok(())
}

// ---------------------------------------------------------------- eshkolot_read

fn write_lines(out: &mut String, p: &Parsed, from: usize, to: usize, niqqud: bool, max_chars: usize) -> usize {
    let mut i = from;
    let start = out.len();
    while i < to && i < p.e.len() {
        let e = &p.e[i];
        if let Some(h) = e.h {
            let _ = writeln!(out, "{} {}", "#".repeat((h as usize).clamp(1, 6)), plain(e.text.as_deref().unwrap_or(&e.html), niqqud));
        } else {
            let t = plain(&e.html, niqqud);
            if !t.is_empty() {
                let _ = writeln!(out, "[{}] {t}", e.raw);
            }
        }
        i += 1;
        if out.len() - start > max_chars {
            break;
        }
    }
    i
}

fn read(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let b = book_arg(lib, a)?;
    let p = parsed(data_dir, b)?;
    if p.e.is_empty() {
        bail!("הספר \"{}\" ריק או שאין לו טקסט (ספר סרוק בלי שכבת טקסט)", b.title);
    }
    let niqqud = flag_of(a, "niqqud");
    let line = num_of(a, "line");
    let at = line.map(|l| entry_at(&p, l as usize)).unwrap_or(0);
    let before = num_of(a, "before").unwrap_or(if line.is_some() { 1 } else { 0 }).min(100) as usize;
    let after = num_of(a, "after").unwrap_or(12).min(200) as usize;
    let from = at.saturating_sub(before);
    let to = (at + after + 1).min(p.e.len());
    let mut out = String::new();
    let _ = writeln!(out, "{}{}", b.title, if b.folder().is_empty() { String::new() } else { format!(" [{}]", b.folder()) });
    let place = place_of(&p, at, b);
    if !place.is_empty() {
        let _ = writeln!(out, "מקום: {place}");
    }
    if let Some(u) = link(b, Some(p.e[at].raw)) {
        let _ = writeln!(out, "קישור לפתיחה בתוכנה (להביא גלוי, בבלוק קוד משלו): {u}");
    }
    let _ = writeln!(out);
    let end = write_lines(&mut out, &p, from, to, niqqud, 24_000);
    let _ = writeln!(out);
    if end < p.e.len() {
        let _ = writeln!(out, "להמשך הקריאה: line={} (before=0).", p.e[end].raw);
    } else {
        let _ = writeln!(out, "(סוף הספר)");
    }
    Ok(out)
}

// ---------------------------------------------------------------- eshkolot_contents

fn contents(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let b = book_arg(lib, a)?;
    let p = parsed(data_dir, b)?;
    let from = num_of(a, "from_line").unwrap_or(0) as usize;
    let to = num_of(a, "to_line").map(|x| x as usize).unwrap_or(usize::MAX);
    let heads: Vec<(u8, usize, String)> = p.e.iter().filter(|e| e.raw >= from && e.raw <= to).filter_map(|e| e.h.map(|h| (h, e.raw, plain(e.text.as_deref().unwrap_or(&e.html), false)))).collect();
    let mut out = format!("{}{} — תוכן העניינים{}:\n", b.title, if b.folder().is_empty() { String::new() } else { format!(" [{}]", b.folder()) }, if from > 0 || to != usize::MAX { " (חלק)" } else { "" });
    if heads.is_empty() {
        let _ = writeln!(out, "(אין כותרות בספר; {} שורות. לקריאה: eshkolot_read)", p.e.len());
        return Ok(out);
    }
    let find = text_of(a, "find");
    if !find.is_empty() {
        return Ok(headings_named(out, &heads, &find));
    }
    // as deep as fits: the deepest level whose list is not too long
    let max = 160;
    let levels: Vec<u8> = {
        let mut l: Vec<u8> = heads.iter().map(|h| h.0).collect();
        l.sort();
        l.dedup();
        l
    };
    let asked = num_of(a, "depth").map(|d| d.clamp(1, 6) as usize);
    let mut deep = asked.unwrap_or(levels.len()).min(levels.len());
    if asked.is_none() {
        let count = |deep: usize| heads.iter().filter(|h| levels[..deep].contains(&h.0)).count();
        while deep > 1 && count(deep) > max {
            deep -= 1;
        }
        // a list of a handful of headings over a long one (a book's name over its simanim): the long one, in parts
        if deep < levels.len() && count(deep) < 8 {
            deep += 1;
        }
    }
    let shown: Vec<&(u8, usize, String)> = heads.iter().filter(|h| levels[..deep].contains(&h.0)).collect();
    for h in shown.iter().take(400) {
        let ind = levels.iter().position(|l| *l == h.0).unwrap_or(0);
        let _ = writeln!(out, "{}{} | line: {}", "  ".repeat(ind), h.2, h.1);
    }
    if shown.len() > 400 {
        let _ = writeln!(out, "(הרשימה נקטעה אחרי 400 כותרות; להמשך: from_line={})", shown[400].1);
    }
    if deep < levels.len() {
        let _ = writeln!(out, "(יש עוד {} רמות של כותרות פנימיות; כדי לראות אותן בחלק מהספר: from_line ו־to_line, או depth)", levels.len() - deep);
    }
    let _ = writeln!(out, "לקריאה: eshkolot_read עם book ו־line של הכותרת.");
    Ok(out)
}

/// The headings that have the words asked for, whole and side by side ("קצו" is not "תקצו"), each with the headings
/// over it: the way to one siman of a book of many hundreds.
fn headings_named(mut out: String, heads: &[(u8, usize, String)], find: &str) -> String {
    const MOST: usize = 60;
    let want = tokens(find);
    let mut over: Vec<&(u8, usize, String)> = vec![];
    let mut n = 0;
    for h in heads {
        while over.last().is_some_and(|o| o.0 >= h.0) {
            over.pop();
        }
        let words = tokens(&h.2);
        if !want.is_empty() && words.windows(want.len()).any(|w| w == want) {
            n += 1;
            if n <= MOST {
                let path = over.iter().map(|o| o.2.as_str()).chain([h.2.as_str()]).collect::<Vec<_>>().join(" › ");
                let _ = writeln!(out, "{path} | line: {}", h.1);
            }
        }
        over.push(h);
    }
    if n == 0 {
        let _ = writeln!(out, "אין בספר כותרת עם \"{find}\" (מתוך {} כותרות). אפשר לנסות מספר אחר או מילה אחרת מהכותרת, או את התוכן בלי find.", num(heads.len() as u64));
        return out;
    }
    if n > MOST {
        let _ = writeln!(out, "(מוצגות {MOST} מתוך {} כותרות; כדאי לדייק את find)", num(n as u64));
    }
    let _ = writeln!(out, "לקריאה: eshkolot_read עם book ו־line של הכותרת.");
    out
}

// ---------------------------------------------------------------- eshkolot_reference

fn reference(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let text = text_of(a, "ref");
    if text.is_empty() {
        bail!("חסר הפרמטר ref, למשל: בראשית א, ג · ברכות ב. · רמב\"ם הל' תשובה פ\"ג ה\"ב · משנ\"ב סי' תרעא ס\"ק כ");
    }
    let at = place::find(lib, &text, &|i| parsed(data_dir, &lib.books[i]))?;
    let (b, p) = (&lib.books[at.book], &at.parsed);
    let mut out = String::new();
    let _ = writeln!(out, "{}{}", b.title, if b.folder().is_empty() { String::new() } else { format!(" [{}]", b.folder()) });
    let place = place_of(p, at.from, b);
    if !place.is_empty() {
        let _ = writeln!(out, "מקום: {place}");
    }
    let _ = writeln!(out, "book: {} | line: {}", b.k, p.e[at.from].raw);
    if let Some(u) = link(b, Some(p.e[at.from].raw)) {
        let _ = writeln!(out, "קישור לפתיחה בתוכנה (להביא גלוי, בבלוק קוד משלו): {u}");
    }
    if at.whole_book {
        let _ = writeln!(out, "(במראה המקום לא נכתב מקום בספר; זו תחילת הספר)");
    }
    let _ = writeln!(out);
    let before = num_of(a, "before").unwrap_or(0).min(50) as usize;
    // the passage to its end: a verse or a seif alone, a daf's side, a chapter, a siman whole
    let to = match num_of(a, "after") {
        Some(n) => at.from + n.min(200) as usize + 1,
        None => at.to.min(at.from + if at.whole_book { 12 } else { 61 }),
    };
    let end = write_lines(&mut out, p, at.from.saturating_sub(before), to.min(p.e.len()), flag_of(a, "niqqud"), 24_000);
    if end < p.e.len() {
        let _ = writeln!(out, "\nלהמשך הקריאה: eshkolot_read עם line={}.", p.e[end].raw);
    }
    Ok(out)
}

// ---------------------------------------------------------------- eshkolot_links

/// The packs' line links, named as the window names them to the engine (`packlinks.rs`).
fn links_dir(lib: &Library) -> String {
    let mut packs: Vec<&str> = vec![];
    for b in &lib.books {
        if let crate::corpus::Source::Pack { pack, .. } = &b.src {
            if !packs.contains(&pack.as_str()) {
                packs.push(pack);
            }
        }
    }
    format!("@packs\n{}", packs.join("\n"))
}

/// A link's kind (`otzlinks::TYPES`), as the AI is told it. `here`: the other book's line is about this one.
fn kind_name(t: i64, here: bool) -> &'static str {
    match (t, here) {
        (0, true) => "פירוש",
        (0, false) => "הטקסט שהשורה מפרשת",
        (1, true) => "תרגום",
        (1, false) => "המקור שהשורה מתרגמת",
        (2, _) => "מקור",
        (3, _) => "הערות",
        (6, _) => "עין משפט",
        (7, _) => "מסורת הש\"ס",
        (_, true) => "מפנה אל המקום הזה",
        (_, false) => "מקום שהשורה מפנה אליו",
    }
}
/// The kinds in the order they are shown: the commentaries, the translations, then the rest.
fn kind_rank(t: i64, here: bool) -> u8 {
    match (t, here) {
        (0, true) => 0,
        (1, true) => 1,
        (0 | 1, false) => 2,
        (6 | 7, _) => 3,
        (2 | 3, _) => 4,
        (_, false) => 5,
        (_, true) => 6,
    }
}

fn links(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let b = book_arg(lib, a)?;
    let line = num_of(a, "line").ok_or_else(|| anyhow!("חסר הפרמטר line: מספר השורה בספר, כפי שנותנים החיפוש והקריאה"))? as usize;
    let p = parsed(data_dir, b)?;
    let at = entry_at(&p, line);
    let dir = links_dir(lib);
    let mut names = vec![b.title.clone()];
    names.extend(b.aliases.iter().cloned());
    let name_refs: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
    let own = match &b.src {
        crate::corpus::Source::Pack { pack, id, .. } => Some((pack.as_str(), *id)),
        _ => None,
    };
    let (as_tgt, as_src) = crate::otzlinks::pairs_touching(&dir, &data_dir.join("otzlinks.sqlite"), &name_refs, own)?;
    let raw = p.e[at].raw as i64 + 1;
    // (the other book's name, its line there, the kind, this book is the one commented on)
    let mut found: Vec<(String, i64, i64, bool)> = vec![];
    for (src, _, (l1, l2, ty, _)) in &as_tgt {
        for j in 0..l2.len() {
            if l2[j] as i64 == raw {
                found.push((src.clone(), l1[j] as i64 - 1, ty.get(j).copied().unwrap_or(5) as i64, true));
            }
        }
    }
    for (_, tgt, (l1, l2, ty, _)) in &as_src {
        for j in 0..l1.len() {
            if l1[j] as i64 == raw {
                found.push((tgt.clone(), l2[j] as i64 - 1, ty.get(j).copied().unwrap_or(5) as i64, false));
            }
        }
    }
    let mut out = String::new();
    let _ = writeln!(out, "{}, {} | line: {}", b.title, place_of(&p, at, b), p.e[at].raw);
    let _ = writeln!(out, "הקטע: {}", cut(&plain(&p.e[at].html, false), 300));
    if found.is_empty() {
        let _ = writeln!(out, "\nאין בספרייה קישורים לשורה הזאת (מפרשים, תרגומים או מקבילות). ייתכן שהקישורים רשומים על שורה סמוכה, או שאין לספר הזה קישורים במאגרים המותקנים.");
        return Ok(out);
    }
    let only: Vec<String> = list_of(a, "only").iter().map(|s| super::name_key(s)).collect();
    let max_chars = num_of(a, "max_chars").unwrap_or(700).clamp(100, 6000) as usize;
    let limit = num_of(a, "limit").unwrap_or(12).clamp(1, 60) as usize;
    // each book once, its lines together: by kind, and inside a kind in the library's order
    // (a book is listed once, by the first of its kinds: the links name a commentary's tie both ways)
    let mut once: HashMap<String, (u8, usize, i64, bool, Vec<i64>)> = HashMap::new();
    for (name, l, ty, here) in found {
        let rank = kind_rank(ty, here);
        let e = once.entry(name.clone()).or_insert_with(|| {
            let idx = lib.by_name.get(&super::name_key(&name)).and_then(|v| {
                // the book of the same pool first
                v.iter().find(|i| lib.books[**i].pack == b.pack).or_else(|| v.first()).copied()
            });
            (rank, idx.unwrap_or(usize::MAX), ty, here, vec![])
        });
        if rank < e.0 {
            (e.0, e.2, e.3) = (rank, ty, here);
            e.4.clear();
        }
        if rank == e.0 && !e.4.contains(&l) {
            e.4.push(l);
        }
    }
    let mut by_book: BTreeMap<(u8, usize, String), (i64, bool, Vec<i64>)> = BTreeMap::new();
    for (name, (rank, idx, ty, here, mut lines)) in once {
        lines.sort();
        by_book.insert((rank, idx, name), (ty, here, lines));
    }
    let all = by_book.len();
    let _ = writeln!(out, "\n{all} ספרים מקושרים לשורה הזאת (מפרשים תחילה, לפי סדר הספרייה):");
    let mut texts = 0;
    let mut listed: Vec<String> = vec![];
    for ((_, idx, name), (ty, here, lines)) in &by_book {
        let wanted = only.is_empty() || only.iter().any(|o| super::name_key(name).contains(o.as_str()));
        let other = lib.books.get(*idx);
        if !wanted {
            continue;
        }
        let Some(other) = other.filter(|_| texts < limit) else {
            listed.push(format!("{name} ({})", kind_name(*ty, *here)));
            continue;
        };
        texts += 1;
        let _ = writeln!(out, "\n• {} ({}) | book: {}", other.title, kind_name(*ty, *here), other.k);
        match parsed(data_dir, other) {
            Ok(op) => {
                let mut left = max_chars;
                for l in lines.iter().take(6) {
                    let i = entry_at(&op, (*l).max(0) as usize);
                    let t = cut(&plain(op.e.get(i).map(|e| e.html.as_str()).unwrap_or(""), false), left);
                    let _ = writeln!(out, "  [{}] {t}", op.e.get(i).map(|e| e.raw).unwrap_or(0));
                    left = left.saturating_sub(t.chars().count());
                    if left < 60 {
                        break;
                    }
                }
            }
            Err(_) => {
                let _ = writeln!(out, "  (הספר לא נקרא)");
            }
        }
    }
    if !listed.is_empty() {
        let more = listed.len();
        listed.truncate(60);
        let _ = writeln!(out, "\nעוד {more} מקושרים שלא הוצגו (להצגתם: only עם שם הספר, או limit גדול יותר): {}{}", listed.join(", "), if more > 60 { " …" } else { "" });
    }
    Ok(out)
}

// ---------------------------------------------------------------- eshkolot_cited_by

fn cited_by(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let b = book_arg(lib, a)?;
    let line = num_of(a, "line").ok_or_else(|| anyhow!("חסר הפרמטר line"))? as usize;
    let p = parsed(data_dir, b)?;
    let at = entry_at(&p, line);
    // the names of the library's books that references are read by are the window's (`lib_links`)
    if crate::library::known_gen() == 0 {
        bail!("רשימת הציטוטים זמינה כשחלון {} פתוח. יש לפתוח את התוכנה ולנסות שוב; בינתיים אפשר לחפש את מראה המקום עצמו ב־eshkolot_search (mode=phrase).", super::app_name());
    }
    // the place's numbers, as references name it: the heading's number and the line's own under it
    let Some(u) = p.e[..=at].iter().rev().find_map(|e| match &e.addr {
        Addr::List(l) => match l.last() {
            Some(Val::N(n)) => Some(*n),
            _ => None,
        },
        _ => None,
    }) else {
        bail!("לשורה הזאת אין מקום ממוספר (פרק ופסוק, או דף) שמראי מקומות מפנים אליו");
    };
    let refs = crate::corpus::get(data_dir)?.refs_to(&b.k)?;
    // a verse of its chapter, and a daf's side as a whole
    // a book cited by its dapim: the daf's side as a whole; else the verse of its chapter
    // (a line of a daf has a number of its own too, and "4|2" there would be chapter 4, mishna 2 of the tractate)
    let daf = heads_over(&p, at).last().is_some_and(|h| h.starts_with("דף "));
    let keys = match p.e[at].ord.filter(|v| *v > 0 && !daf) {
        Some(v) => vec![format!("{u}|{v}")],
        None if daf => {
            // and the daf written with its side as a number or as ע"א / ע"ב: (ברכות ה, א), (ברכות ה ע"ב)
            let (d, second) = (u / 2, u % 2 == 1);
            vec![format!("{u}|"), format!("{d}|{}", if second { 2 } else { 1 }), format!("{d}|{}", if second { 72 } else { 71 })]
        }
        None => vec![format!("{u}|")],
    };
    let mut cites: Vec<(usize, u64)> = vec![];
    let mut seen: HashSet<(usize, u64)> = HashSet::new();
    for k in &keys {
        let Some(s) = refs.by.get(k) else { continue };
        let nums: Vec<u64> = s.split(',').filter_map(|x| x.parse().ok()).collect();
        for c in nums.chunks(2) {
            if c.len() == 2 && seen.insert((c[0] as usize, c[1])) {
                cites.push((c[0] as usize, c[1]));
            }
        }
    }
    // (only books this library has)
    cites.retain(|c| refs.n.get(c.0).is_some_and(|k| lib.get(k).is_some()));
    let mut out = String::new();
    let _ = writeln!(out, "{}, {} | line: {}", b.title, place_of(&p, at, b), p.e[at].raw);
    if cites.is_empty() {
        let _ = writeln!(out, "לא נמצאו בספרייה מראי מקומות בסוגריים שמפנים למקום הזה. אפשר לחפש ציטוט של לשון הקטע עצמו ב־eshkolot_search (mode=phrase).");
        return Ok(out);
    }
    // in the library's order
    let place = |n: usize| refs.n.get(n).and_then(|k| lib.by_key.get(k)).copied().unwrap_or(usize::MAX);
    cites.sort_by(|x, y| place(x.0).cmp(&place(y.0)).then(x.1.cmp(&y.1)));
    let limit = num_of(a, "limit").unwrap_or(25).clamp(1, 100) as usize;
    let offset = num_of(a, "offset").unwrap_or(0) as usize;
    let books: HashSet<usize> = cites.iter().map(|c| c.0).collect();
    let _ = writeln!(out, "המקום מצוטט במראה מקום {} פעמים ב־{} ספרים. מוצגים {}–{}, לפי סדר הספרייה:", num(cites.len() as u64), num(books.len() as u64), offset + 1, (offset + limit).min(cites.len()));
    if daf {
        let _ = writeln!(out, "(נספרו גם מראי מקום בצורה \"דף, עמוד\", כמו ה, א. בספרים על המשנה צורה כזאת עשויה להפנות לפרק ומשנה ולא לדף, ולכן יש לקרוא את הציטוט עצמו.)");
    }
    for (n, l) in cites.iter().skip(offset).take(limit) {
        let Some(other) = refs.n.get(*n).and_then(|k| lib.get(k)) else { continue };
        let text = parsed(data_dir, other).ok().map(|op| {
            let i = entry_at(&op, *l as usize);
            // the words around the citation itself: the cited book's name, as a reference writes it
            (place_of(&op, i, other), around(&plain(&op.e[i].html, false), &[&format!("({}", b.title), &b.title], 320))
        });
        let (heads, t) = text.unwrap_or_default();
        let _ = writeln!(out, "\n• {}{} | book: {} | line: {l}", other.title, if heads.is_empty() { String::new() } else { format!(", {heads}") }, other.k);
        if !t.is_empty() {
            let _ = writeln!(out, "  {t}");
        }
    }
    if cites.len() > offset + limit {
        let _ = writeln!(out, "\nיש עוד: offset={}.", offset + limit);
    }
    Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;

    /// A small library in a data folder of its own: two books in the index, their list noted as the window's
    /// sync notes it.
    pub(crate) fn library_of(tmp: &Path) -> std::path::PathBuf {
        let data = tmp.join("data");
        std::fs::create_dir_all(&data).unwrap();
        let torah = tmp.join("בראשית.txt");
        std::fs::write(
            &torah,
            ["<h1>בראשית</h1>", "<h2>פרק א</h2>", "(א) בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃", "(ב) וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ׃", "(ג) וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי־אוֹר׃", "<h2>פרק ב</h2>", "(א) וַיְכֻלּוּ הַשָּׁמַיִם וְהָאָרֶץ וְכָל־צְבָאָם׃"].join("\n"),
        )
        .unwrap();
        let halakha = tmp.join("ספר ההלכות.txt");
        std::fs::write(
            &halakha,
            [
                "<h1>ספר ההלכות</h1>",
                "<h2>סימן א</h2>",
                "(א) מצות נר חנוכה<sup class=\"footnote-marker\">1</sup><i class=\"footnote\">הערה על המהדרין</i> נר איש וביתו.",
                "(ב) מי שאין לו לולב נוטל את של חבירו, כמו שנאמר (בראשית א, ג) יהי אור.",
                "<h2>סימן ב</h2>",
                "(א) אין מדליקין בשמן שריפה ביום טוב.",
            ]
            .join("\n"),
        )
        .unwrap();
        let books = json!({ "books": [{ "k": "ספרים/מקרא/תורה/בראשית.txt", "p": torah.to_string_lossy() }, { "k": "ספרים/הלכה/ספר ההלכות.txt", "p": halakha.to_string_lossy() }] });
        let c = crate::corpus::get(&data).unwrap();
        let args: crate::corpus::SyncArgs = crate::contract::args(books.clone());
        crate::ai::note(&data, &args, true);
        c.sync(crate::contract::args(books)).unwrap();
        let t0 = std::time::Instant::now();
        while !c.status()["ready"].as_bool().unwrap() {
            assert!(t0.elapsed() < std::time::Duration::from_secs(30), "not indexed");
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        data
    }

    #[test]
    fn the_tools_search_and_read_the_library() {
        let tmp = tempfile::tempdir().unwrap();
        let data = library_of(tmp.path());
        let ask = |tool: &str, a: Value| call(&data, tool, &a);
        // the library and a book by its name
        let lib = ask("eshkolot_library", json!({})).unwrap();
        assert!(lib.contains("2 ספרים") && lib.contains("- מקרא (1 ספרים)") && lib.contains("- הלכה (1 ספרים)"), "{lib}");
        let inside = ask("eshkolot_library", json!({ "folder": "מקרא" })).unwrap();
        assert!(inside.contains("מקרא/תורה"), "{inside}");
        let found = ask("eshkolot_find_book", json!({ "name": "ההלכות" })).unwrap();
        assert!(found.contains("book: ספרים/הלכה/ספר ההלכות.txt"), "{found}");
        assert!(ask("eshkolot_find_book", json!({ "name": "ספר שאינו" })).unwrap().contains("לא נמצא"));
        // a search: the line's book, place and number, and the words found marked
        let s = ask("eshkolot_search", json!({ "query": "נר חנוכה", "mode": "phrase" })).unwrap();
        assert!(s.contains("1 שורות ב־1 ספרים"), "{s}");
        assert!(s.contains("ספר ההלכות, סימן א") && s.contains("book: ספרים/הלכה/ספר ההלכות.txt | line: 2") && s.contains("**נר חנוכה**"), "{s}");
        // a free question, in the smart search: the words that only ask are left out, an inflection is found
        let s = ask("eshkolot_search", json!({ "query": "מי שאין לו לולב האם נוטל של חברו" })).unwrap();
        assert!(s.contains("line: 3") && s.contains("**חבירו**") && s.contains("שלא חופשו: מי, לו, האם, של"), "{s}");
        // kept to a folder, and to a book by its name
        let s = ask("eshkolot_search", json!({ "query": "אור", "mode": "words", "in": ["מקרא"] })).unwrap();
        assert!(s.contains("בראשית, פרק א") && !s.contains("ספר ההלכות"), "{s}");
        let s = ask("eshkolot_search", json!({ "query": "אור", "mode": "words", "in": ["ספר ההלכות"] })).unwrap();
        assert!(s.contains("ספר ההלכות, סימן א") && !s.contains("בראשית, פרק"), "{s}");
        // a section as people call it, and one that is not there named with those that are
        let s = ask("eshkolot_search", json!({ "query": "אור", "mode": "words", "in": ["תנ\"ך"] })).unwrap();
        assert!(s.contains("בראשית, פרק א") && !s.contains("ספר ההלכות"), "{s}");
        let e = ask("eshkolot_search", json!({ "query": "אור", "in": ["אין כזאת"] })).unwrap_err().to_string();
        assert!(e.contains("המדורים הראשיים: מקרא, הלכה"), "{e}");
        // a reference opens a book only by its own name, never one that holds the words written, nor the book of a
        // place whose commentator is named and is not here
        assert!(ask("eshkolot_reference", json!({ "ref": "קיצור ההלכות סימן א" })).is_err());
        assert!(ask("eshkolot_reference", json!({ "ref": "רש\"י בראשית א, א" })).is_err());
        let none = ask("eshkolot_search", json!({ "query": "אבגדהוז", "mode": "exact" })).unwrap();
        assert!(none.contains("לא נמצאו תוצאות"), "{none}");
        assert!(!none.contains("נבדק"), "{none}");
        // nothing found in a book chosen: its text is there, and was read
        let none = ask("eshkolot_search", json!({ "query": "אבגדהוז", "mode": "exact", "in": ["ספר ההלכות"] })).unwrap();
        assert!(none.contains("הטקסט של \"ספר ההלכות\" קיים בספרייה ונבדק כולו (3 שורות)"), "{none}");
        let none = ask("eshkolot_search", json!({ "query": "אבגדהוז", "mode": "exact", "in": ["מקרא", "הלכה"] })).unwrap();
        assert!(none.contains("כל 2 הספרים שנבחרו נמצאים באינדקס"), "{none}");
        // a book the index does not hold is never said to have been searched
        let l = crate::ai::library(&data).unwrap();
        let t = searched(&data, &l, &["אין.txt".to_string()]);
        assert!(t.contains("אינם באינדקס") && !t.contains("נבדק כולו"), "{t}");
        // paging has an end, said to the AI: a far page would read every book found
        assert!(ask("eshkolot_search", json!({ "query": "אור", "offset": MAX_OFFSET })).is_ok());
        let e = ask("eshkolot_search", json!({ "query": "אור", "offset": MAX_OFFSET + 1 })).unwrap_err().to_string();
        assert!(e.contains("offset=500") && e.contains("לצמצם"), "{e}");
        assert_eq!(crate::ai::books_count(&data), 2);
        // reading: the line with its number, no niqqud unless asked, a footnote in its place, where to go on
        let r = ask("eshkolot_read", json!({ "book": "ספר ההלכות", "line": 2, "before": 0, "after": 1 })).unwrap();
        assert!(r.contains("מקום: סימן א") && r.contains("[2] (א) מצות נר חנוכה") && r.contains("[הערה 1: הערה על המהדרין]") && r.contains("[3] (ב) מי שאין לו לולב"), "{r}");
        assert!(r.contains("line=4"), "{r}");
        let r = ask("eshkolot_read", json!({ "book": "בראשית", "line": 2, "before": 0, "after": 0 })).unwrap();
        assert!(r.contains("[2] (א) בראשית ברא אלהים את השמים ואת הארץ"), "{r}");
        let r = ask("eshkolot_read", json!({ "book": "בראשית", "line": 2, "before": 0, "after": 0, "niqqud": true })).unwrap();
        assert!(r.contains("בְּרֵאשִׁית"), "{r}");
        assert!(ask("eshkolot_read", json!({ "book": "אין ספר כזה" })).is_err());
        // the contents, and a reference: a verse of the Torah, a seif of a siman
        let c = ask("eshkolot_contents", json!({ "book": "ספר ההלכות" })).unwrap();
        assert!(c.contains("סימן א | line: 1") && c.contains("סימן ב | line: 4"), "{c}");
        // one siman by its number, a whole word of the heading
        let c = ask("eshkolot_contents", json!({ "book": "ספר ההלכות", "find": "סימן ב" })).unwrap();
        assert!(c.contains("סימן ב | line: 4") && !c.contains("line: 1"), "{c}");
        let c = ask("eshkolot_contents", json!({ "book": "ספר ההלכות", "find": "ימן" })).unwrap();
        assert!(c.contains("אין בספר כותרת"), "{c}");
        let r = ask("eshkolot_reference", json!({ "ref": "(בראשית א, ג)" })).unwrap();
        assert!(r.contains("line: 4") && r.contains("[4] (ג) ויאמר אלהים יהי אור ויהי־אור") && !r.contains("[5]"), "{r}");
        let r = ask("eshkolot_reference", json!({ "ref": "ספר ההלכות סימן א סעיף ב" })).unwrap();
        assert!(r.contains("[3] (ב) מי שאין לו לולב"), "{r}");
        let r = ask("eshkolot_reference", json!({ "ref": "ספר ההלכות סימן ב" })).unwrap();
        assert!(r.contains("## סימן ב") && r.contains("[5] (א) אין מדליקין"), "{r}");
        assert!(ask("eshkolot_reference", json!({ "ref": "ספר ההלכות סימן צט" })).is_err());
        assert!(ask("eshkolot_reference", json!({ "ref": "דברים בעלמא" })).is_err());
        // nothing but these tools is answered
        assert!(ask("eshkolot_delete", json!({})).is_err());
        // the list is kept for a program started with no window: read back from the disk
        crate::ai::forget(&data);
        assert_eq!(crate::ai::books_count(&data), 2);
        assert!(ask("eshkolot_find_book", json!({ "name": "בראשית" })).unwrap().contains("book: ספרים/מקרא/תורה/בראשית.txt"));
    }

    #[test]
    fn numbers_and_names() {
        assert_eq!(finals("שאינ"), "שאין");
        assert_eq!(num(1234567), "1,234,567");
        assert_eq!(around("אבג דהו זחט יכל מנס עפצ קרש", &["מנס"], 12), "… יכל מנס עפצ …".to_string());
    }
}
