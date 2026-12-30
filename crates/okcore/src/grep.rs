//! The reader's "חיפוש בטקסט" panel (search in this book, in it and its commentaries, in a folder,
//! in the Tanakh as a concordance, in the whole library): every line of every book is checked with
//! the user's words or regular expression. It used to read each book into the window and scan it there;
//! now the engine reads the books (kept converted in `<data>/booktext`) and the window only shows the lines found.
//! The window sends the books in slices and the engine works on each for a short time, so the
//! search can be stopped at any moment and shows its progress.

use crate::booktext;
use crate::contract::{lenient, Untyped};
use crate::rsearch::esc;
use anyhow::{anyhow, Result};
use regex::Regex;
use serde::Deserialize;
use serde_json::json;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

fn is_mark(c: char) -> bool {
    ('\u{0591}'..='\u{05C7}').contains(&c)
}
fn is_letter(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c)
}

/// the query as a regular expression, as the reader built it (makeSearchRe)
pub struct Query {
    re: Regex,
    whole: bool,
    ignore_marks: bool,
}

impl Query {
    pub fn new(q: &str, ignore_marks: bool, whole: bool, regex: bool) -> Result<Query> {
        if q.is_empty() {
            return Err(anyhow!("ביטוי לא תקין"));
        }
        let src = if regex {
            q.to_string()
        } else {
            let t: String = if ignore_marks {
                q.chars()
                    .filter_map(|c| {
                        if c == '\u{05BE}' {
                            Some(' ')
                        } else if is_mark(c) {
                            None
                        } else {
                            Some(c)
                        }
                    })
                    .collect()
            } else {
                q.to_string()
            };
            let t = t.trim();
            let mut o = String::new();
            for c in t.chars() {
                if ignore_marks && is_letter(c) {
                    o.push(c);
                    o.push_str(r"[\u{200B}\u{0591}-\u{05C7}]*");
                } else if ignore_marks && c == ' ' {
                    o.push_str(r"[\s־]+");
                } else {
                    o.push_str(&regex::escape(&c.to_string()));
                }
            }
            o
        };
        let re = Regex::new(&src).map_err(|_| anyhow!("ביטוי לא תקין"))?;
        Ok(Query { re, whole: whole && !regex, ignore_marks })
    }

    /// the first match in `hay`, as char positions [start, end)
    fn first(&self, hay: &str) -> Option<(usize, usize)> {
        let mut at = 0;
        while at <= hay.len() {
            let m = self.re.find_at(hay, at)?;
            if !self.whole || self.whole_ok(hay, m.start(), m.end()) {
                return Some((hay[..m.start()].chars().count(), hay[..m.end()].chars().count()));
            }
            // try again from the next letter
            at = m.start() + hay[m.start()..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        }
        None
    }

    /// a whole word: no letter (a Hebrew one with its marks, a Latin one or a digit) right before it, and none
    /// right after it
    fn whole_ok(&self, hay: &str, s: usize, e: usize) -> bool {
        let of_word = |c: char| is_letter(c) || c.is_ascii_alphanumeric();
        let before = hay[..s].chars().rev().find(|&c| !(c == '\u{200B}' || is_mark(c)));
        if before.is_some_and(of_word) {
            return false;
        }
        !hay[e..].chars().next().is_some_and(of_word)
    }

    /// the first match in a line of a book, with its snippet; None for no match
    pub fn line(&self, plain: &str) -> Option<String> {
        let hay: String;
        let h = if self.ignore_marks {
            hay = plain
                .chars()
                .map(|c| {
                    if c == '\u{05BE}' {
                        ' '
                    } else if is_mark(c) {
                        '\u{200B}'
                    } else {
                        c
                    }
                })
                .collect();
            hay.as_str()
        } else {
            plain
        };
        let (ms, me) = self.first(h)?;
        let ch: Vec<char> = plain.chars().collect();
        let n = ch.len();
        let s = ms.saturating_sub(60);
        let e = (me + 60).min(n);
        let part = |a: usize, b: usize| esc(&ch[a..b].iter().collect::<String>());
        Some(format!("{}{}<mark>{}</mark>{}{}", if s > 0 { "…" } else { "" }, part(s, ms), part(ms, me), part(me, e), if e < n { "…" } else { "" }))
    }
}

fn tags() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"<[^>]*>").unwrap())
}
fn footnotes() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"(?s)<i class="footnote">.*?</i>"#).unwrap())
}
fn heading() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?is)^\s*<h([2-6])[^>]*>(.*?)</h([2-6])>").unwrap())
}
fn strip_tags(s: &str) -> String {
    tags().replace_all(s, "").into_owned()
}

/// every line of a book's text that matches: [line, heading, sub-heading, snippet], at most `max`
pub fn book(text: &str, q: &Query, max: usize) -> Vec<(usize, String, String, String)> {
    let mut out = vec![];
    let (mut head, mut head3) = (String::new(), String::new());
    for (i, l) in text.split('\n').enumerate() {
        if out.len() >= max {
            break;
        }
        let l = l.strip_suffix('\r').unwrap_or(l);
        if l.contains("<h") || l.contains("<H") {
            if let Some(c) = heading().captures(l) {
                if c[1] == c[3] {
                    if &c[1] == "2" {
                        head = strip_tags(&c[2]);
                        head3.clear();
                    } else {
                        head3 = strip_tags(&c[2]);
                    }
                    continue;
                }
            }
        }
        let plain = crate::rsearch::spaces_of(if l.contains('<') { strip_tags(&footnotes().replace_all(l, "")) } else { l.to_string() });
        if let Some(snip) = q.line(&plain) {
            out.push((i, head.clone(), head3.clone(), snip));
        }
    }
    out
}

/// `text_grep {books:[src…], q, ignoreMarks, whole, regex, max, ms}`: searches the books in order,
/// for about `ms` milliseconds, up to `max` lines. Answers `{hits:[[book index, line, heading, sub-heading, snippet]], done}`:
/// `done` = how many of the books were searched (the window sends the rest in the next call).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "TextGrepArgs"))]
pub(crate) struct GrepArgs {
    /// the books to search, in order (one that is no book is passed over, and counted)
    #[serde(default, deserialize_with = "lenient::each")]
    books: Vec<Option<booktext::SrcIn>>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    #[serde(default, rename = "ignoreMarks", deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    ignore_marks: Option<bool>,
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    whole: Option<bool>,
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    regex: Option<bool>,
    /// at most so many lines (3000), in about so many milliseconds (250)
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    max: Option<u64>,
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    ms: Option<u64>,
}

pub(crate) fn text_grep(data_dir: &Path, a: GrepArgs) -> Result<Untyped> {
    let b = |x: Option<bool>| x.unwrap_or(false);
    let q = Query::new(a.q.as_deref().unwrap_or("").trim(), b(a.ignore_marks), b(a.whole), b(a.regex))?;
    let max = a.max.unwrap_or(3000) as usize;
    let budget = Duration::from_millis(a.ms.unwrap_or(250));
    let books = a.books;
    let t0 = Instant::now();
    let mut hits = vec![];
    let mut done = 0;
    for (k, src) in books.iter().enumerate() {
        if hits.len() >= max || (k > 0 && t0.elapsed() >= budget) {
            break;
        }
        done = k + 1;
        let Some(Ok(src)) = src.as_ref().map(|s| s.src()) else { continue };
        let Ok(bt) = booktext::get(data_dir, &src) else { continue };
        for (l, h, h3, snip) in book(&bt.text, &q, max - hits.len()) {
            hits.push(json!([k, l, h, h3, snip]));
        }
    }
    Ok(Untyped(json!({ "hits": hits, "done": done })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_whole_word_in_latin_letters_too() {
        let text = "<h1>Book</h1>\nDelta and Deltas, page 12 of 120";
        let n = |q: &str, whole: bool| book(text, &Query::new(q, true, whole, false).unwrap(), 10).len();
        assert_eq!((n("Delt", false), n("Delt", true), n("Delta", true)), (1, 0, 1));
        assert_eq!((n("12", true), n("120", true), n("20", true)), (1, 1, 0));
    }

    #[test]
    fn like_the_reader() {
        let text = "<h1>ספר</h1>\n<h2>פרק א</h2>\n<h3>פסוק א</h3>\nבְּרֵאשִׁית בָּרָא אֱלֹהִים\n<b>וְהָאָרֶץ</b> הָיְתָה תֹהוּ<i class=\"footnote\">בראשית הערה</i>\r\n<h2>פרק ב</h2>\nויכלו השמים והארץ";
        let q = Query::new("בראשית ברא", true, false, false).unwrap();
        let r = book(text, &q, 10);
        assert_eq!(r, vec![(3, "פרק א".into(), "פסוק א".into(), "<mark>בְּרֵאשִׁית בָּרָא</mark> אֱלֹהִים".into())]);
        // the footnote is not searched; marks ignored; the heading follows
        let q = Query::new("הארץ", true, false, false).unwrap();
        let r = book(text, &q, 10);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].3, "וְ<mark>הָאָרֶץ</mark> הָיְתָה תֹהוּ");
        assert_eq!((r[1].0, r[1].1.as_str(), r[1].2.as_str()), (6, "פרק ב", ""));
        // a whole word: "ארץ" inside "והארץ" is not one
        let q = Query::new("ארץ", true, true, false).unwrap();
        assert!(book(text, &q, 10).is_empty());
        let q = Query::new("השמים", false, true, false).unwrap();
        assert_eq!(book(text, &q, 10)[0].3, "ויכלו <mark>השמים</mark> והארץ");
        // with marks kept, a plain query does not match a pointed word
        let q = Query::new("בראשית", false, false, false).unwrap();
        assert!(book(text, &q, 10).is_empty());
        // a regular expression
        let q = Query::new("ה.מים", false, false, true).unwrap();
        assert_eq!(book(text, &q, 10).len(), 1);
        assert!(Query::new("(", false, false, true).is_err());
        // the snippet: 60 letters on each side, with … where cut
        let long = format!("{}מילה{}", "א".repeat(80), "ב".repeat(80));
        let q = Query::new("מילה", false, false, false).unwrap();
        assert_eq!(q.line(&long).unwrap(), format!("…{}<mark>מילה</mark>{}…", "א".repeat(60), "ב".repeat(60)));
        // special characters are escaped in a plain query and in the snippet
        let q = Query::new("a<b", false, false, false).unwrap();
        assert_eq!(q.line("x a<b y").unwrap(), "x <mark>a&lt;b</mark> y");
    }
}
