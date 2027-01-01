//! A reference as people write it — "שבת כג ע\"ב", "רמב\"ם הל' תשובה פ\"ג ה\"ב", "משנ\"ב סי' תרעא ס\"ק כ", "רש\"י ברכות ב.
//! ד\"ה מאימתי" — and the passage of the library it means. The book is opened only when its name is the one written:
//! a name that merely holds the words, or a commentator's name left out (Rashi on Genesis opened as Genesis), would
//! show another book's words under the reference.

use super::tools::prefer;
use super::{name_key, Library};
use crate::bookparse::{Addr, Entry, Parsed};
use crate::hebnum::Val;
use anyhow::{anyhow, bail, Result};
use std::collections::HashMap;
use std::sync::Arc;

// ---------------------------------------------------------------- the reference, read

/// What a number of a reference counts; `Any` = written with no word before it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Any,
    Daf,
    Perek,
    Halakha,
    Siman,
    Seif,
    Kattan,
    Other,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Num {
    pub kind: Kind,
    pub n: i64,
    /// a daf's side, 1 or 2
    pub side: Option<u8>,
    /// "א-ג": the last of them
    pub to: Option<i64>,
}

fn quotes(s: &str) -> String {
    s.chars()
        .map(|c| {
            if matches!(c, '״' | '“' | '”' | '„') {
                '"'
            } else if matches!(c, '׳' | '’' | '‘' | '`') {
                '\''
            } else {
                c
            }
        })
        .collect()
}
/// A number in letters (no more than four) or digits.
fn value(s: &str) -> Option<i64> {
    let t: String = s.chars().filter(|c| !matches!(c, '"' | '\'')).collect();
    if let Ok(n) = t.parse::<i64>() {
        return (n > 0).then_some(n);
    }
    if t.is_empty() || t.chars().count() > 4 || !t.chars().all(|c| ('א'..='ת').contains(&c)) {
        return None;
    }
    crate::hebnum::gem(&t).filter(|g| *g > 0).map(|g| g as i64)
}
/// The words that say what the number after them counts.
fn kind_word(w: &str) -> Option<Kind> {
    Some(match w {
        "דף" => Kind::Daf,
        "פרק" | "פ'" | "פר'" | "פרשה" => Kind::Perek,
        "הלכה" | "ה'" | "משנה" | "מ'" | "פסוק" => Kind::Halakha,
        "סימן" | "סי'" | "ס'" | "סימנים" => Kind::Siman,
        "סעיף" | "סע'" | "סעי'" | "סעיפים" => Kind::Seif,
        "ס\"ק" | "סק" | "סעיף-קטן" => Kind::Kattan,
        "אות" | "מצוה" | "מצווה" | "פסקא" | "פיסקא" | "פסקה" | "פיסקה" | "שורש" | "שער" | "כלל" | "נתיב" | "עשה" | "תעשה" | "אופן" | "מאמר" | "דרוש" => Kind::Other,
        _ => return None,
    })
}
/// The word says what the number after it counts (דף, סימן), or a daf's side, or is such a word and its number (פ"ג).
pub fn says_number(w: &str) -> bool {
    kind_word(w).is_some() || side_word(w).is_some() || joined(w).is_some()
}
/// A number joined to the first letter of its word: פ"ג, הי"ב, ס"ה, סק"כ, מ"ב.
fn joined(w: &str) -> Option<(Kind, i64)> {
    if !w.contains('"') {
        return None;
    }
    for (p, k) in [("סק", Kind::Kattan), ("פ", Kind::Perek), ("ה", Kind::Halakha), ("מ", Kind::Halakha), ("ס", Kind::Seif)] {
        if let Some(n) = w.strip_prefix(p).and_then(value) {
            return Some((k, n));
        }
    }
    None
}
fn side_word(w: &str) -> Option<u8> {
    match w {
        "ע\"א" | "ע'א" | "עמוד-א" => Some(1),
        "ע\"ב" | "ע'ב" | "עמוד-ב" => Some(2),
        _ => None,
    }
}

const PARTS: &[&str] = &["או\"ח", "יו\"ד", "חו\"מ", "אה\"ע", "אהע\"ז"];

/// A reference in its parts: the words of the name, the numbers from the end (each way of reading them, the most
/// numbers first), and the opening words after ד"ה.
pub struct Reference {
    pub words: Vec<String>,
    pub ways: Vec<(usize, Vec<Num>)>,
    pub opening: String,
}

pub fn read(text: &str) -> Reference {
    let text = quotes(text);
    let (text, opening) = match ["ד\"ה", "בד\"ה", "דיבור המתחיל"].iter().find_map(|m| text.split_once(m)) {
        Some((a, b)) => (a.to_string(), b.trim().to_string()),
        None => (text, String::new()),
    };
    let text = text.replace("ס\"ק", " ס\"ק ").replace("סעיף קטן", " סעיף-קטן ").replace("עמוד א", "עמוד-א").replace("עמוד ב", "עמוד-ב").replace(['–', '—'], "-").replace(['(', ')', '[', ']'], " ");
    // the commas divide; a full stop or a colon after a number is a daf's side
    let mut toks: Vec<String> = vec![];
    for t in text.split(|c: char| c.is_whitespace() || matches!(c, ',' | ';')) {
        // "ג:יב" is two numbers, "ג:" one daf
        let inner = t.trim_end_matches([':', '.']);
        match inner.split_once(':').filter(|(a, b)| value(a).is_some() && value(b).is_some()) {
            Some((a, b)) => toks.extend([a.to_string(), b.to_string()]),
            None => toks.push(t.to_string()),
        }
    }
    toks.retain(|t| t.chars().any(|c| c.is_alphanumeric()));
    let mut ways = vec![];
    let mut at = toks.len();
    let mut nums: Vec<Num> = vec![];
    loop {
        ways.push((at, nums.iter().rev().copied().collect::<Vec<_>>()));
        if at == 0 || nums.len() == 4 {
            break;
        }
        let mut side = side_word(toks[at - 1].trim_end_matches(['.', ':']));
        if side.is_some() {
            at -= 1;
            if at == 0 {
                break;
            }
        }
        let t = &toks[at - 1];
        let bare = t.trim_end_matches(['.', ':']);
        if side.is_none() && bare.len() < t.len() {
            side = Some(if t.ends_with(':') { 2 } else { 1 });
        }
        let (first, last) = match bare.split_once('-') {
            Some((a, b)) if value(a).is_some() && value(b).is_some() => (a, value(b)),
            _ => (bare, None),
        };
        let said = (at > 1).then(|| kind_word(&toks[at - 2])).flatten();
        let num = match (said, side) {
            (Some(kind), _) if value(first).is_some() => {
                at -= 1;
                value(first).map(|n| (kind, n))
            }
            // פ"ג ע"א is a daf, not a chapter
            (_, Some(_)) if value(first).is_some() => value(first).map(|n| (Kind::Any, n)),
            // או"ח, יו"ד: the parts of the Shulchan Aruch, never the numbers 15 and 20
            _ if PARTS.contains(&first) => None,
            _ => joined(first).or_else(|| value(first).map(|n| (Kind::Any, n))),
        };
        let Some((kind, n)) = num else { break };
        at -= 1;
        // a side belongs to a daf, or to a number of which nothing was said ("ברכות ב.")
        let side = side.filter(|_| matches!(kind, Kind::Any | Kind::Daf));
        nums.push(Num { kind, n, side, to: last.filter(|l| *l > n) });
    }
    // the most numbers first: "אורח חיים תרמט ב" is the book and two numbers
    ways.reverse();
    Reference { words: toks, ways, opening }
}

// ---------------------------------------------------------------- the book

/// Short names as references write them, each with what it may stand for.
const SHORT: &[(&str, &[&str])] = &[
    ("שו\"ע", &["שולחן ערוך"]),
    ("השו\"ע", &["שולחן ערוך"]),
    ("או\"ח", &["אורח חיים"]),
    ("יו\"ד", &["יורה דעה"]),
    ("חו\"מ", &["חושן משפט"]),
    ("אה\"ע", &["אבן העזר"]),
    ("אהע\"ז", &["אבן העזר"]),
    // (his glosses stand in the Shulchan Aruch)
    ("רמ\"א", &["שולחן ערוך", "רמ\"א"]),
    ("רמב\"ם", &["משנה תורה", "רמב\"ם"]),
    ("הרמב\"ם", &["משנה תורה", "רמב\"ם"]),
    ("הל'", &["הלכות"]),
    ("משנ\"ב", &["משנה ברורה"]),
    ("מ\"ב", &["משנה ברורה"]),
    ("ביה\"ל", &["ביאור הלכה"]),
    ("מג\"א", &["מגן אברהם"]),
    ("ט\"ז", &["טורי זהב", "ט\"ז"]),
    ("ש\"ך", &["שפתי כהן", "ש\"ך"]),
    ("ב\"י", &["בית יוסף"]),
    ("ב\"ח", &["בית חדש", "ב\"ח"]),
    ("טור", &["טור", "ארבעה טורים"]),
    ("הטור", &["טור", "ארבעה טורים"]),
    ("ערוה\"ש", &["ערוך השולחן"]),
    ("קצוש\"ע", &["קיצור שולחן ערוך"]),
    ("תוס'", &["תוספות"]),
    ("תוד\"ה", &["תוספות"]),
    ("ב\"ק", &["בבא קמא"]),
    ("ב\"מ", &["בבא מציעא"]),
    ("ב\"ב", &["בבא בתרא"]),
    ("ר\"ה", &["ראש השנה"]),
    ("ע\"ז", &["עבודה זרה"]),
    ("מו\"ק", &["מועד קטן"]),
    ("מ\"ק", &["מועד קטן"]),
    ("סנה'", &["סנהדרין"]),
    ("קדושין", &["קידושין"]),
    ("ב\"ר", &["בראשית רבה"]),
    ("בר\"ר", &["בראשית רבה"]),
    ("שמו\"ר", &["שמות רבה"]),
    ("ויק\"ר", &["ויקרא רבה"]),
    ("במד\"ר", &["במדבר רבה"]),
    ("דב\"ר", &["דברים רבה"]),
    ("מכילתא", &["מכילתא דרבי ישמעאל", "מכילתא"]),
    ("זוה\"ק", &["זוהר"]),
];
/// Words of a reference that name no book, and words a title may have beyond those written.
const IDLE: &[&str] = &["ספר", "מסכת", "מס'", "גמרא", "גמ'", "תלמוד", "בבלי", "חומש", "על", "הקדוש", "עיין", "ראה", "ע'", "עי'"];
const EXTRA: &[&str] = &["הלכות", "שו\"ת", "שאלות", "ותשובות", "תשובות", "פירוש", "חידושי", "שולחן", "ערוך", "טור", "חלק", "דרבי", "ישמעאל", "משנה", "תורה"];
const CODES: [&str; 4] = ["אורח חיים", "יורה דעה", "אבן העזר", "חושן משפט"];

fn keys(list: &[&str]) -> Vec<String> {
    list.iter().map(|w| bare(&name_key(w))).collect()
}
/// A word of a name without "the" at its head: החינוך and חינוך, הזוהר and זוהר.
fn bare(w: &str) -> String {
    match w.strip_prefix('ה') {
        Some(r) if r.chars().count() >= 3 => r.to_string(),
        _ => w.to_string(),
    }
}
fn split(s: &str) -> Vec<String> {
    name_key(s).split(' ').filter(|w| !w.is_empty()).map(bare).collect()
}

/// A book's name read: the books that bear it (of the same standing), and the part of the book it names besides
/// ("בית יוסף או"ח": the book holds the four parts).
struct Named {
    books: Vec<usize>,
    part: Option<String>,
}

fn named(lib: &Library, words: &[String]) -> Option<Named> {
    // every reading of the short names
    let mut readings: Vec<Vec<String>> = vec![vec![]];
    for (i, w) in words.iter().enumerate() {
        let w = w.trim_end_matches([':', '.']);
        // "ח"א" is a part of the book, and in the names "חלק א" or "א" alone
        let part = w.strip_prefix('ח').filter(|r| w.contains('"') && value(r).is_some() && i > 0).map(|r| r.replace('"', ""));
        let forms: Vec<String> =
            if let Some(p) = part.filter(|_| w != "חו\"מ") { vec![format!("חלק {p}"), p] } else { SHORT.iter().find(|s| s.0 == w).map(|s| s.1.iter().map(|x| x.to_string()).collect()).unwrap_or_else(|| vec![w.to_string()]) };
        readings = readings.iter().flat_map(|r| forms.iter().map(move |f| [r.as_slice(), &split(f)].concat())).take(16).collect();
    }
    let idle = keys(IDLE);
    let clean = |r: &[String]| -> Vec<String> {
        let mut v: Vec<String> = r.iter().filter(|w| !idle.contains(w)).cloned().collect();
        // "מדרש רבה בראשית" is בראשית רבה
        if v.contains(&bare(&name_key("רבה"))) {
            v.retain(|w| *w != name_key("מדרש"));
        }
        v
    };
    for r in &readings {
        if let Some(books) = whole_name(lib, &clean(r)) {
            return Some(Named { books, part: None });
        }
    }
    // a book of all the four parts, with the part named
    for r in &readings {
        let joined = clean(r);
        for c in CODES {
            let cw = split(c);
            if joined.len() > cw.len() && cw.iter().all(|w| joined.contains(w)) {
                let rest: Vec<String> = joined.iter().filter(|w| !cw.contains(w)).cloned().collect();
                if let Some(books) = whole_name(lib, &rest) {
                    return Some(Named { books, part: Some(c.to_string()) });
                }
            }
        }
    }
    None
}

/// The books whose name is these words, with nothing more than the words a title has around them.
fn whole_name(lib: &Library, want: &[String]) -> Option<Vec<usize>> {
    if want.is_empty() {
        return None;
    }
    let (idle, extra) = (keys(IDLE), keys(EXTRA));
    let rambam = want.len() > 2 && keys(&["משנה", "תורה"]).iter().all(|w| want.contains(w));
    let mut best: HashMap<usize, usize> = HashMap::new();
    for (key, list) in &lib.by_name {
        let have: Vec<String> = key.split(' ').map(bare).collect();
        if have.len() < want.len() || !want.iter().all(|w| have.contains(w)) {
            // "הלכות חנוכה" of the Rambam are "הלכות מגילה וחנוכה"
            if !(rambam && want.iter().all(|w| have.iter().any(|h| h == w || h.strip_prefix('ו') == Some(w.as_str())))) {
                continue;
            }
        }
        let mut cost = 0;
        let mut fits = true;
        for h in have.iter().filter(|h| !want.contains(h)) {
            cost += if idle.contains(h) {
                1
            } else if extra.contains(h) {
                4
            } else {
                fits = false;
                20
            };
        }
        // (the Rambam's own books, never the commentaries on them)
        let of_rambam = rambam && !fits && list.iter().all(|&i| lib.books[i].folder().contains("משנה תורה") && !lib.books[i].folder().contains("מפרשים"));
        if fits || of_rambam {
            for &i in list {
                let e = best.entry(i).or_insert(usize::MAX);
                *e = (*e).min(cost);
            }
        }
    }
    let least = *best.values().min()?;
    let mut books: Vec<usize> = best.into_iter().filter(|x| x.1 == least).map(|x| x.0).collect();
    books.sort();
    // the first is the one to read: of one name in several pools, by `prefer`
    if let Some(p) = prefer(lib, &books) {
        books.retain(|&i| i != p);
        books.insert(0, p);
    }
    Some(books)
}

// ---------------------------------------------------------------- the place in it

fn head_text(e: &Entry) -> String {
    super::text::plain(e.text.as_deref().unwrap_or(&e.html), false)
}
/// A heading's number: "דף כג ע"ב" / "דף ב:" → (Daf, 23, side 2), "סימן תרמט - דיני…" → (Siman, 649).
fn head_num(e: &Entry) -> Option<(Kind, i64, Option<u8>)> {
    let t = quotes(&head_text(e)).replace("עמוד א", "עמוד-א").replace("עמוד ב", "עמוד-ב");
    let toks: Vec<&str> = t.split(|c: char| c.is_whitespace() || matches!(c, ',' | '-' | '–' | '(' | ')')).filter(|x| !x.is_empty()).collect();
    let toks: Vec<&str> = if t.contains("עמוד-") { t.split_whitespace().collect() } else { toks };
    let first = toks.first()?;
    let kind = kind_word(first);
    let num = if kind.is_some() { toks.get(1)? } else { first };
    let bare = num.trim_end_matches(['.', ':']);
    // a heading with no such word is a number only when it is nothing else
    if kind.is_none() && toks.len() > 1 {
        return None;
    }
    let mut side = toks.get(if kind.is_some() { 2 } else { 1 }).and_then(|s| side_word(s));
    if side.is_none() && kind == Some(Kind::Daf) {
        side = if num.ends_with(':') {
            Some(2)
        } else if num.ends_with('.') {
            Some(1)
        } else {
            None
        };
    }
    Some((kind.unwrap_or(Kind::Any), value(bare)?, side))
}
/// Where the part under a heading ends.
fn part_end(p: &Parsed, at: usize, end: usize) -> usize {
    let level = p.e[at].h.unwrap_or(u8::MAX);
    (at + 1..end).find(|&i| p.e[i].h.is_some_and(|h| h <= level)).unwrap_or(end)
}
/// A line's own number, as its words begin with it: "(ב) …", "ב. …".
fn line_num(e: &Entry) -> Option<i64> {
    let t = super::text::plain(&e.html, false);
    let t = t.trim_start();
    if let Some(r) = t.strip_prefix('(') {
        return value(&quotes(r.split_once(')')?.0));
    }
    let (a, _) = t.split_once(['.', ' '])?;
    t[a.len()..].starts_with('.').then(|| value(&quotes(a))).flatten()
}

/// The part of `from..to` that a number of the reference names.
fn step(p: &Parsed, (from, to): (usize, usize), x: &Num, by_daf: bool) -> Option<(usize, usize)> {
    let heads: Vec<(usize, (Kind, i64, Option<u8>))> = (from..to).filter(|&i| p.e[i].h.is_some()).filter_map(|i| Some((i, head_num(&p.e[i])?))).collect();
    let same = |k: Kind| k == x.kind;
    // a word that no heading here bears says only that it is a number: "פרשה א" where the book writes "פרק א"
    let strict = x.kind != Kind::Any && heads.iter().any(|h| same(h.1 .0));
    let hit: Vec<&(usize, (Kind, i64, Option<u8>))> = heads.iter().filter(|h| h.1 .1 == x.n && (!strict || same(h.1 .0))).collect();
    if by_daf && matches!(x.kind, Kind::Daf | Kind::Any) {
        let of_side = |s: u8| hit.iter().find(|h| h.1 .2 == Some(s)).map(|h| h.0);
        let end = |i: usize| part_end(p, i, to);
        return match x.side {
            Some(s) => of_side(s).map(|i| (i, end(i))),
            None => match (of_side(1), of_side(2)) {
                (Some(a), Some(b)) => Some((a, end(b))),
                (Some(a), None) | (None, Some(a)) => Some((a, end(a))),
                _ => hit.first().map(|h| (h.0, end(h.0))),
            },
        };
    }
    // a seif, a halakha, a verse: the lines' own numbers, unless headings bear that very word
    if !strict {
        let lines = |i: &usize| p.e[*i].h.is_none();
        let numbered = (from..to).filter(lines).any(|i| line_num(&p.e[i]).is_some());
        let of = |i: usize| if numbered { line_num(&p.e[i]) } else { p.e[i].ord };
        let direct = matches!(x.kind, Kind::Halakha | Kind::Seif | Kind::Kattan) || hit.is_empty();
        if let Some(i) = (from..to).filter(lines).find(|&i| of(i) == Some(x.n)).filter(|_| direct) {
            let last = x.to.and_then(|t| (i..to).filter(lines).find(|&j| of(j) == Some(t))).unwrap_or(i);
            // to the next numbered line, or the next heading
            let end = (last + 1..to).find(|&j| p.e[j].h.is_some() || of(j).is_some()).unwrap_or(to);
            return Some((i, end));
        }
    }
    let first = hit.iter().min_by_key(|h| (p.e[h.0].h, h.0)).map(|h| h.0)?;
    let last = x.to.and_then(|t| heads.iter().find(|h| h.0 > first && h.1 .1 == t && p.e[h.0].h == p.e[first].h)).map(|h| h.0).unwrap_or(first);
    Some((first, part_end(p, last, to)))
}

fn locate(p: &Parsed, part: Option<&str>, nums: &[Num]) -> Option<(usize, usize)> {
    let mut at = (0, p.e.len());
    if let Some(part) = part {
        let i = p.e.iter().position(|e| e.h.is_some() && name_key(&head_text(e)) == name_key(part))?;
        at = (i, part_end(p, i, at.1));
    }
    let by_daf = p.e.iter().filter(|e| e.h.is_some()).filter_map(head_num).any(|h| h.0 == Kind::Daf);
    let mut nums = nums.to_vec();
    if by_daf {
        // "נט, ב" in a book of dapim is a daf and its side
        if let [a, b] = nums[..] {
            if a.side.is_none() && matches!(a.kind, Kind::Any | Kind::Daf) && b.kind == Kind::Any && b.side.is_none() && b.n <= 2 {
                nums = vec![Num { side: Some(b.n as u8), ..a }];
            }
        }
        // a daf's side is told by its mark or its word: a number with neither, in a book of dapim, is a daf
    } else if nums.iter().any(|x| x.kind == Kind::Daf) {
        return None;
    }
    let mut first = true;
    for x in &nums {
        // inside a part: its own heading is not one of its numbers
        let inside = (if p.e.get(at.0).is_some_and(|e| e.h.is_some()) && (!first || part.is_some()) { at.0 + 1 } else { at.0 }, at.1);
        at = match step(p, inside, x, by_daf && first) {
            Some(r) => r,
            // the numbers the book was read with (its units), when its headings write them another way
            None if first && nums.len() <= 2 => {
                let i = by_units(p, x.n, nums.get(1).map_or(0, |y| y.n))?;
                return Some((i, (i + 1..p.e.len()).find(|&j| p.e[j].h.is_some() || (nums.len() > 1 && p.e[j].ord.is_some())).unwrap_or(p.e.len())));
            }
            None => return None,
        };
        first = false;
    }
    Some(at)
}
/// The entry of a chapter and a line by the numbers the book was parsed with (`Entry::addr`, `ord`).
fn by_units(p: &Parsed, u: i64, v: i64) -> Option<usize> {
    let is = |e: &Entry| matches!(&e.addr, Addr::List(l) if l.len() == 1 && matches!(l.last(), Some(Val::N(n)) if *n == u));
    p.e.iter().position(|e| is(e) && if v > 0 { e.h.is_none() && e.ord == Some(v) } else { true })
}

/// The passage a reference means.
pub struct Place {
    pub book: usize,
    pub parsed: Arc<Parsed>,
    /// its lines, `from..to` (the heading over them first, when the reference names a whole part)
    pub from: usize,
    pub to: usize,
    /// no number was written: the whole book
    pub whole_book: bool,
}

/// The passage of the library that a reference means; the error says what of it was found.
pub fn find(lib: &Library, text: &str, parsed: &dyn Fn(usize) -> Result<Arc<Parsed>>) -> Result<Place> {
    let r = read(text);
    let mut why: Option<anyhow::Error> = None;
    for (at, nums) in &r.ways {
        let Some(n) = named(lib, &r.words[..*at]) else { continue };
        for (k, &book) in n.books.iter().take(4).enumerate() {
            let p = parsed(book)?;
            let Some((mut from, mut to)) = locate(&p, n.part.as_deref(), nums) else {
                if k == 0 && why.is_none() {
                    let b = &lib.books[book];
                    why = Some(anyhow!("הספר \"{}\" נמצא (book: {}), אבל המקום שבמראה המקום לא נמצא בו. אפשר לאתר אותו ב־eshkolot_contents (find).", b.title, b.k));
                }
                continue;
            };
            if !r.opening.is_empty() {
                let want = name_key(&r.opening);
                let want = want.trim_end_matches(" וכו").trim_end_matches(" וגו");
                match (from..to).find(|&i| p.e[i].h.is_none() && opens(&p.e[i], want)) {
                    Some(i) => (from, to) = (i, i + 1),
                    None => {
                        let b = &lib.books[book];
                        bail!("המקום נמצא ב\"{}\" (book: {} | line: {}), אבל אין בו דיבור המתחיל \"{}\".", b.title, b.k, p.e[from].raw, r.opening);
                    }
                }
            }
            return Ok(Place { book, parsed: p, from, to, whole_book: nums.is_empty() && r.opening.is_empty() });
        }
    }
    Err(why.unwrap_or_else(|| {
        anyhow!("מראה המקום \"{}\" לא זוהה: אין בספרייה ספר ששמו כפי שנכתב. הכלי קורא שם ספר (גם בקיצור: או\"ח, ב\"מ, רמב\"ם, תוס') ואחריו המקום (פרק ופסוק, דף ועמוד, סימן וסעיף, פ\"ג ה\"ב). לשם אחר של הספר: eshkolot_find_book, ואז eshkolot_contents.", text.trim())
    }))
}
fn opens(e: &Entry, want: &str) -> bool {
    let t = name_key(&super::text::plain(&e.html, false));
    // (a number, or "ד"ה", may stand before the opening words)
    t.starts_with(want) || t.split_once(' ').is_some_and(|(_, r)| r.starts_with(want))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nums(s: &str) -> (String, String) {
        let r = read(s);
        // (the first with a name before its numbers)
        let (at, n) = r.ways.iter().find(|w| w.0 > 0).unwrap();
        (r.words[..*at].join(" "), n.iter().map(|x| format!("{:?} {}{}", x.kind, x.n, x.side.map_or(String::new(), |s| format!("/{s}")))).collect::<Vec<_>>().join(", "))
    }

    #[test]
    fn a_reference_is_read_as_people_write_it() {
        for (s, name, want) in [
            ("(בראשית א, ג)", "בראשית", "Any 1, Any 3"),
            ("ברכות ב.", "ברכות", "Any 2/1"),
            ("שבת לא:", "שבת", "Any 31/2"),
            ("ב\"ק פ\"ג ע\"א", "ב\"ק", "Any 83/1"),
            ("בבא מציעא דף נ״ט ע״ב", "בבא מציעא", "Daf 59/2"),
            ("רמב\"ם הל' תשובה פ\"ג הי\"ב", "רמב\"ם הל' תשובה", "Perek 3, Halakha 12"),
            ("שו\"ע או\"ח סי' תרמט ס\"ב", "שו\"ע או\"ח", "Siman 649, Seif 2"),
            ("משנה ברורה סימן א ס\"ק ב", "משנה ברורה", "Siman 1, Kattan 2"),
            ("מג\"א סי' א סק\"ח", "מג\"א", "Siman 1, Kattan 8"),
            ("ט\"ז יו\"ד סימן א ס\"ק א", "ט\"ז יו\"ד", "Siman 1, Kattan 1"),
            ("בראשית יב:ג", "בראשית", "Any 12, Any 3"),
        ] {
            assert_eq!(nums(s), (name.to_string(), want.to_string()), "{s}");
        }
        assert_eq!(read("רש\"י ברכות ב. ד\"ה מאימתי קורין").opening, "מאימתי קורין");
    }
}
