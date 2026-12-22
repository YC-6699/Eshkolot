//! "מי מביא" (the search plan, the owner's decision, Dec 2026: an expanded "מצוטט ב…"): the places in the
//! library that cite a place of a book in words, also without brackets — "בראשית פרק א פסוק ג", "כמ"ש בבר' א, ג",
//! "ברכות דף ב ע"א" —, which the references kept in the index (`refs`, written in brackets) do not hold. The
//! index's own search finds them: the book's name (its title, its old names, a short form) and then its numbers,
//! a word or two apart ("פרק", "פסוק", "דף"); for a daf the side written after the number (".", ":", ע"א, ע"ב)
//! must be the one asked for, when one is written.
use crate::contract::lenient;
use crate::hebnum::{heb, strip_tags};
use crate::rsearch::norm_w;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use std::path::Path;
use std::time::{Duration, Instant};

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhoCitesArgs {
    /// The book's title.
    #[serde(default)]
    title: String,
    /// Its other names (`aliases` of the scan).
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    aliases: Option<Vec<String>>,
    /// The place: a chapter (or a daf: daf·2, +1 for its second side) …
    #[serde(default)]
    u: u32,
    /// … and a verse (0 for a daf, or a book of one level).
    #[serde(default)]
    v: u32,
    /// The place is a daf.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    daf: bool,
    /// Books (their keys) to leave out.
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    skip: Option<Vec<String>>,
    /// Where the last answer stopped (its `next`).
    #[serde(default, deserialize_with = "lenient::uints")]
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<Vec<u64>>,
    /// For about how long (1.5 s).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    ms: Option<u64>,
}

/// A line that cites the place.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhoCitesHit {
    /// the book (its key)
    pub k: String,
    /// the line
    pub l: u64,
    /// the line's text around the citation, the citation's words marked
    pub snip: String,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhoCites {
    pub hits: Vec<WhoCitesHit>,
    /// Every form was searched to its end (else the time ran out first, and `next` goes on).
    pub done: bool,
    /// Where to go on from (sent back as `from`).
    pub next: Vec<u64>,
    /// The forms searched, as written (for the window's note).
    pub forms: Vec<String>,
}

/// Short forms of the names of the Bible's books, as they are cited (בר', ויק', תהל').
#[rustfmt::skip] // a table laid out by hand
const SHORT: &[(&str, &[&str])] = &[
    ("בראשית", &["בר"]), ("שמות", &["שמ"]), ("ויקרא", &["ויק"]), ("במדבר", &["במד", "במ"]), ("דברים", &["דב", "דבר"]),
    ("יהושע", &["יהוש"]), ("שופטים", &["שופ"]), ("ישעיהו", &["ישעיה", "ישע"]), ("ישעיה", &["ישעיהו", "ישע"]),
    ("ירמיהו", &["ירמיה", "ירמ"]), ("ירמיה", &["ירמיהו", "ירמ"]), ("יחזקאל", &["יחז"]), ("תהלים", &["תהילים", "תהל", "תה"]),
    ("תהילים", &["תהלים", "תהל", "תה"]), ("משלי", &["מש"]), ("קהלת", &["קה"]), ("דניאל", &["דנ"]), ("נחמיה", &["נחמ"]),
];
/// Words a title may begin with that a citation leaves out.
const LEADS: &[&str] = &["ספר ", "מסכת ", "תלמוד בבלי "];

/// The names a citation of the book may use, each as its words (normalized as the index reads them), and whether
/// it is a full name (which may stand after a prefix; a short form, בר', never does: שבר, כבר).
fn names(title: &str, aliases: &[String]) -> Vec<(Vec<String>, bool)> {
    let mut raw: Vec<(String, bool)> = vec![];
    for t in std::iter::once(title.to_string()).chain(aliases.iter().cloned()) {
        let t = t.trim().to_string();
        if t.is_empty() {
            continue;
        }
        let mut cut = t.clone();
        for l in LEADS {
            if let Some(r) = cut.strip_prefix(l) {
                cut = r.to_string();
            }
        }
        // "תלמוד ירושלמי ברכות" is cited "ירושלמי ברכות"
        if let Some(r) = t.strip_prefix("תלמוד ") {
            raw.push((r.to_string(), true));
        }
        for (n, s) in SHORT {
            if norm_w(&cut) == norm_w(n) {
                raw.extend(s.iter().map(|x| (x.to_string(), x.chars().count() > 3)));
            }
        }
        raw.push((t, true));
        raw.push((cut, true));
    }
    let mut seen = HashSet::new();
    raw.into_iter()
        .map(|(n, full)| (n.split(|c: char| !(c.is_alphabetic() || matches!(c, '\'' | '"' | '׳' | '״'))).map(norm_w).filter(|w| !w.is_empty()).collect::<Vec<_>>(), full))
        .filter(|(w, _)| !w.is_empty() && w.len() <= 6 && seen.insert(w.join(" ")))
        .collect()
}

/// A number as the index reads it: its letters, no quotes (15 = טו).
fn num(n: u32) -> String {
    norm_w(&heb(n as i64))
}

/// The search of one form: the name's words in a row, then the numbers, a word or two apart.
fn query(name: &[String], nums: &[String], pre: bool) -> serde_json::Value {
    let mut terms = vec![];
    let mut gaps = vec![];
    for (i, w) in name.iter().enumerate() {
        // the name may stand after a prefix: "בבראשית", "ובשמות"
        terms.push(json!({ "text": w, "pre": pre && i == 0 }));
        if i > 0 {
            gaps.push(json!({ "lo": 1, "hi": 1 }));
        }
    }
    for n in nums {
        terms.push(json!({ "text": n }));
        // "פרק", "פסוק", "דף", "פ'", "מ'" between them
        gaps.push(json!({ "lo": 1, "hi": 2 }));
    }
    json!({ "mode": "adv", "terms": terms, "gaps": gaps })
}

/// Words that may stand between a book's name and its first number ("בראשית פרק א", "ברכות דף ב").
const BEFORE_FIRST: &[&str] = &["פרק", "פ", "בפרק", "דף", "ד", "בדף"];
/// … and between the first number and the second ("פרק א פסוק ג", "פ"א מ"ב").
const BEFORE_SECOND: &[&str] = &["פסוק", "פס", "פסוקים", "משנה", "מ", "הלכה", "הל"];
/// The prefixes a full name may carry in a citation ("בבראשית", "ובשמות", "דברכות").
const NAME_PREFIXES: &[&str] = &["ב", "ו", "וב", "כ", "וכ", "ד", "ל", "מ"];

/// The words of a line, each with what stands right after it (normalized as the index reads them).
fn words_after(plain: &str) -> Vec<(String, String)> {
    let mut ws: Vec<(String, String)> = vec![];
    let mut cur = String::new();
    let mut after = String::new();
    for c in plain.chars() {
        if c.is_alphabetic() || matches!(c, '\'' | '"' | '׳' | '״') || ('\u{0591}'..='\u{05C7}').contains(&c) {
            // a new word begins once something else stood after the last one
            if !after.is_empty() {
                ws.push((norm_w(&cur), std::mem::take(&mut after)));
                cur.clear();
            }
            cur.push(c);
        } else if !cur.is_empty() {
            after.push(c);
        }
    }
    if !cur.is_empty() {
        ws.push((norm_w(&cur), after));
    }
    ws
}

/// Is the place really cited in this line, in the form a citation takes: the name (a full name maybe after a
/// prefix), a word of `BEFORE_FIRST` or none, the first number, a word of `BEFORE_SECOND` or none, the second? For
/// a daf, the side written right after its number: Some(Some(0)) for ".", ע"א, עמוד א; Some(Some(1)) for ":",
/// ע"ב, עמוד ב; Some(None) when none is written (the whole daf). None = the line does not cite it so.
fn cited_in(plain: &str, name: &[String], nums: &[String], pre: bool) -> Option<Option<u32>> {
    let ws = words_after(plain);
    let first_ok = |w: &str| w == name[0] || (pre && NAME_PREFIXES.iter().any(|p| w.strip_prefix(p) == Some(name[0].as_str())));
    let num_at = |k: usize, n: &str, skip: &[&str]| -> Option<usize> {
        match ws.get(k) {
            Some(w) if w.0 == n => Some(k),
            Some(w) if skip.iter().any(|s| norm_w(s) == w.0) => ws.get(k + 1).filter(|x| x.0 == n).map(|_| k + 1),
            _ => None,
        }
    };
    for i in 0..ws.len() {
        if !first_ok(&ws[i].0) || !name.iter().enumerate().skip(1).all(|(j, n)| ws.get(i + j).map(|w| w.0 == *n).unwrap_or(false)) {
            continue;
        }
        let Some(k) = num_at(i + name.len(), &nums[0], BEFORE_FIRST) else { continue };
        if let Some(n2) = nums.get(1) {
            // the first number and the second only a mark apart ("א, ג", "א:ג", "א ג"), or a word of BEFORE_SECOND
            if num_at(k + 1, n2, BEFORE_SECOND).is_some() {
                return Some(None);
            }
            continue;
        }
        let sep = ws[k].1.trim();
        if sep.starts_with(':') {
            return Some(Some(1));
        }
        if sep.starts_with('.') {
            return Some(Some(0));
        }
        let next: Vec<&str> = ws.iter().skip(k + 1).take(2).map(|w| w.0.as_str()).collect();
        return Some(match next.as_slice() {
            ["עא", ..] | ["עמוד", "א", ..] | ["עמ", "א", ..] => Some(0),
            ["עב", ..] | ["עמוד", "ב", ..] | ["עמ", "ב", ..] => Some(1),
            _ => None,
        });
    }
    None
}

fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

pub(crate) fn who_cites(data_dir: &Path, a: WhoCitesArgs) -> Result<WhoCites> {
    let t0 = Instant::now();
    let budget = Duration::from_millis(a.ms.unwrap_or(1500).clamp(200, 30000));
    let start = a.from.unwrap_or_default();
    let (form0, from0) = (start.first().copied().unwrap_or(0) as usize, start.get(1).copied().unwrap_or(0));
    let names = names(&a.title, a.aliases.as_deref().unwrap_or(&[]));
    let (nums, side) = if a.daf {
        (vec![num(a.u / 2)], Some(a.u % 2))
    } else if a.v > 0 {
        (vec![num(a.u), num(a.v)], None)
    } else {
        (vec![num(a.u)], None)
    };
    let mut out = WhoCites { hits: vec![], done: true, next: vec![], forms: names.iter().map(|(n, _)| format!("{} {}", n.join(" "), nums.join(" "))).collect() };
    if a.u == 0 || names.is_empty() {
        return Ok(out);
    }
    let c = crate::corpus::get(data_dir)?;
    let skip = a.skip.unwrap_or_default();
    let mut seen: HashSet<(String, u64)> = HashSet::new();
    // a call searches for about `ms` and says where it stopped: the window asks again from there. The index finds
    // the lines in which the name and the numbers stand as the form asks; they are read, some books at a time, to
    // see that they cite the place in a citation's form. (The books of a pack whose index is of the format before
    // are then searched by their candidate lines, which are very many for a short number, "א".)
    let book0 = start.get(2).copied().unwrap_or(0) as usize;
    let mut take = |k: &str, l: u64, snip: &str, name: &[String], full: bool, out: &mut WhoCites| {
        // only a line that cites the place in a citation's form (the search lets words stand between), and for
        // a daf the side asked, when one is written
        match cited_in(&unescape(&strip_tags(snip)), name, &nums, full) {
            None => return,
            Some(Some(s)) if side.is_some_and(|w| w != s) => return,
            _ => {}
        }
        if seen.insert((k.to_string(), l)) {
            out.hits.push(WhoCitesHit { k: k.to_string(), l, snip: snip.to_string() });
        }
    };
    'forms: for (fi, (name, full)) in names.iter().enumerate().skip(form0) {
        let q = query(name, &nums, *full);
        let qin: crate::rsearch::QueryIn = serde_json::from_value(q.clone())?;
        let (mut from, mut book) = if fi == form0 { (from0, book0) } else { (0, 0) };
        if let Ok((f, books)) = c.found_books(&qin, &skip) {
            while book < books.len() {
                if t0.elapsed() >= budget {
                    out.done = false;
                    out.next = vec![fi as u64, from, book as u64];
                    break 'forms;
                }
                let part = &books[book..(book + 16).min(books.len())];
                let want: Vec<crate::corpus::RowsWant> = part.iter().map(|k| crate::corpus::RowsWant::all(k, 2000)).collect();
                let r = c.rows(&f, &want)?;
                for h in &r.rows {
                    take(&h.k, h.l, &h.snip, name, *full, &mut out);
                }
                book += part.len();
            }
        }
        loop {
            let left = budget.saturating_sub(t0.elapsed());
            if left.is_zero() {
                out.done = false;
                out.next = vec![fi as u64, from, book as u64];
                break 'forms;
            }
            let r = c.find(serde_json::from_value(json!({ "q": q, "from": from, "limit": 2000, "ms": left.as_millis() as u64, "skip": skip }))?)?;
            if r.get("error").is_some() {
                break;
            }
            for h in r["results"].as_array().into_iter().flatten() {
                let (Some(k), Some(l), Some(snip)) = (h["k"].as_str(), h["l"].as_u64(), h["snip"].as_str()) else { continue };
                take(k, l, snip, name, *full, &mut out);
            }
            if r["done"].as_bool().unwrap_or(true) {
                break;
            }
            from = r["next"].as_u64().unwrap_or(0);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_names_a_citation_uses() {
        let has = |v: &[(Vec<String>, bool)], w: &str, full: bool| v.iter().any(|(n, f)| n.join(" ") == w && *f == full);
        let n = names("בראשית", &[]);
        assert!(has(&n, "בראשית", true) && has(&n, "בר", false));
        assert!(has(&names("תלמוד ירושלמי ברכות", &[]), "ירושלמי ברכות", true));
        assert!(has(&names("מסכת תמיד", &["ספר תמיד".to_string()]), "תמיד", true));
        assert_eq!(num(15), "טו");
        assert_eq!(num(1), "א");
    }

    #[test]
    fn a_citations_form() {
        let w = |x: &str| x.split(' ').map(String::from).collect::<Vec<_>>();
        let (brk, n2, n1) = (w("ברכות"), w("א ג"), w("ב"));
        let gen = w("בראשית");
        assert_eq!(cited_in("כמו שכתוב בבראשית פרק א פסוק ג יהי אור", &gen, &n2, true), Some(None));
        assert_eq!(cited_in("ועיין בראשית א, ג שם", &gen, &n2, true), Some(None));
        assert_eq!(cited_in("ועיין בראשית א' ג' שם", &gen, &n2, true), Some(None));
        assert_eq!(cited_in("ועיין בראשית א, ד ג", &gen, &n2, true), None);
        assert_eq!(cited_in("ועיין בראשית יא ג", &gen, &n2, true), None);
        // a short form never after a prefix
        assert_eq!(cited_in("שבר א ג", &w("בר"), &n2, false), None);
        assert_eq!(cited_in("עיין בר' א, ג", &w("בר"), &n2, false), Some(None));
        assert_eq!(cited_in("עיין ברכות ב. ושם", &brk, &n1, true), Some(Some(0)));
        assert_eq!(cited_in("עיין בברכות דף ב ע\"ב ושם", &brk, &n1, true), Some(Some(1)));
        assert_eq!(cited_in("עיין ברכות ב: ושם", &brk, &n1, true), Some(Some(1)));
        assert_eq!(cited_in("עיין ברכות דף ב ושם", &brk, &n1, true), Some(None));
        // another daf, a number further on
        assert_eq!(cited_in("והצל\"ח ברכות כ\"ו ב' תמה", &brk, &n1, true), None);
        assert_eq!(cited_in("עיין שבת ב ושם", &brk, &n1, true), None);
    }
}
