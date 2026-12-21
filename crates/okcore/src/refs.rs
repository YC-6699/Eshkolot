//! The references written in a book's text, like (בראשית א, ג), (שמות כ״ה ח) or (ביצה ב.), found and resolved
//! by the engine (the reader's REF_RE, resolveRefText and linkifyText): `book_open` gives them with the book,
//! `book_refs` alone, as `[[text, path, u, v]]` — the text exactly as written between and with its brackets,
//! the library's book it means, and the place (a chapter and a verse; a daf: u = daf·2, +1 for its second side, v = 0).
//! The window only puts a link on a bracket whose text is in that list.
use crate::hebnum::{gem, strip_tags};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::OnceLock;

/// The reader's REF_RE (01-core.js), with JavaScript's \s and \d.
fn ref_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        let sp = r"[[\s\x{FEFF}]--\x{85}]";
        let l = r"[א-ת][א-ת׳״'\x22]{0,5}";
        Regex::new(&format!(r"\(([^()0-9]{{2,40}}?){sp}+({l})(?:{sp}*[:,]{sp}*|{sp}+)({l})(?:{sp}*[-–]{sp}*[א-ת׳״'\x22]{{1,6}})?\)|\(([^()0-9]{{2,40}}?){sp}+({l}){sp}*([.:])\)")).unwrap()
    })
}

/// A quote's place, `data-r="…"` (the Bavli of אשכולות).
fn data_r_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"data-r="([^"]{2,60})""#).unwrap())
}
fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

// what the window takes out before it shows a line: cantillation (S.teamim off) and niqqud (S.nikud off),
// as TEAMIM_RE and NIKUD_RE of 01-core.js
fn teamim(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05AF}' | '\u{05BD}' | '\u{05C0}' | '\u{05C6}')
}
fn nikud(c: char) -> bool {
    matches!(c, '\u{05B0}'..='\u{05BC}' | '\u{05BF}' | '\u{05C1}' | '\u{05C2}' | '\u{05C4}' | '\u{05C5}' | '\u{05C7}')
}

/// The place a reference points to, as resolveRefText: the book by `resolve` (its name as written), and the numbers.
fn resolve(name: &str, a: &str, b: Option<&str>, daf: Option<&str>, find: &dyn Fn(&str) -> Option<String>) -> Option<(String, u32, u32)> {
    let path = find(name)?;
    if let Some(side) = daf {
        let g = gem(a).filter(|&g| g > 0)?;
        return Some((path, g * 2 + if side == ":" { 1 } else { 0 }, 0));
    }
    let (ga, gb) = (gem(a).filter(|&g| g > 0)?, gem(b?).filter(|&g| g > 0)?);
    Some((path, ga, gb))
}

/// Every reference of a book's text that names a book of the library, each text once.
pub fn of_text(text: &str, find: &dyn Fn(&str) -> Option<String>) -> Vec<Value> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = vec![];
    for line in text.split('\n') {
        // a verse quoted in the Bavli of אשכולות names its place in the quote's `data-r` ("משלי יג, יב", no
        // brackets): the window looks it up as "(משלי יג, יב)" when the quote is clicked
        let quoted: Vec<String> = if line.contains("data-r=\"") { data_r_re().captures_iter(line).map(|c| format!("({})", unescape(&c[1]))).collect() } else { vec![] };
        if !line.contains('(') && quoted.is_empty() {
            continue;
        }
        let plain = strip_tags(line);
        if !plain.contains('(') && quoted.is_empty() {
            continue;
        }
        // the line as the window may show it: as written, without cantillation, without niqqud, without both
        let mut forms = vec![plain.clone()];
        forms.extend(quoted);
        if plain.chars().any(|c| teamim(c) || nikud(c)) {
            for f in [&teamim as &dyn Fn(char) -> bool, &nikud, &|c| teamim(c) || nikud(c)] {
                let s: String = plain.chars().filter(|&c| !f(c)).collect();
                if !forms.contains(&s) {
                    forms.push(s);
                }
            }
        }
        for form in &forms {
            for c in ref_re().captures_iter(form) {
                let all = c.get(0).unwrap().as_str();
                if !seen.insert(all.to_string()) {
                    continue;
                }
                let g = |n: usize| c.get(n).map(|m| m.as_str());
                let r = if let Some(t) = g(1) { resolve(t, g(2).unwrap(), g(3), None, find) } else { resolve(g(4).unwrap_or(""), g(5).unwrap_or(""), None, g(6), find) };
                if let Some((path, u, v)) = r {
                    out.push(json!([all, path, u, v]));
                }
            }
        }
    }
    out
}

/// The same, with the library's names as the engine last received them (`lib_links`).
pub fn of_book(text: &str) -> Vec<Value> {
    of_text(text, &|n| crate::library::resolve_book(n))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn like_the_reader() {
        let find = |n: &str| -> Option<String> {
            let toks: Vec<String> = crate::hebnum::norm(n).split(' ').filter(|t| !t.is_empty()).map(String::from).collect();
            (0..toks.len()).map(|i| toks[i..].join(" ")).find(|s| s == "בראשית" || s == "ביצה").map(|s| format!("{s}.txt"))
        };
        let t = "<h2>פרק א</h2>\nכמו (בראשית א, ב) ו(ספר בראשית ב:א) ו<b>(בראשית כ״ה, ח)</b> וטווח (בראשית א, א-ב).\n(ביצה ב.) (ביצה ב:) (בראשית 1, 2) (לא ידוע א, ב) (בראשית א, ב) ((בראשית ב, א))\nניקוד (בְּרֵאשִׁית א, ב)";
        let r = of_text(t, &find);
        let want = json!([
            ["(בראשית א, ב)", "בראשית.txt", 1, 2],
            ["(ספר בראשית ב:א)", "בראשית.txt", 2, 1],
            ["(בראשית כ״ה, ח)", "בראשית.txt", 25, 8],
            ["(בראשית א, א-ב)", "בראשית.txt", 1, 1],
            ["(ביצה ב.)", "ביצה.txt", 4, 0],
            ["(ביצה ב:)", "ביצה.txt", 5, 0],
            ["(בראשית ב, א)", "בראשית.txt", 2, 1],
            ["(בְּרֵאשִׁית א, ב)", "בראשית.txt", 1, 2]
        ]);
        assert_eq!(Value::Array(r), want);
    }

    #[test]
    fn a_quotes_place() {
        let find = |n: &str| -> Option<String> { (n == "בראשית").then(|| "בראשית.txt".to_string()) };
        let t = "אמר: <span class=\"es-vs\" data-r=\"בראשית א, ה\">\"ויהי ערב\"</span>, <span class=\"es-vs\" data-r=\"לא ידוע א, ב\">\"…\"</span>";
        assert_eq!(Value::Array(of_text(t, &find)), json!([["(בראשית א, ה)", "בראשית.txt", 1, 5]]));
    }
}
