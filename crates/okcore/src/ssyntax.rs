//! The syntax of the search (the search plan, stage 4, the owner's decision, Dec 2026): Bar-Ilan's (the Responsa
//! Project's guide, chapters 5 and 9) with four additions of ours — {5} "within 5 words, in any order", =word
//! "approximately", [4:1] read as [1:4], and alternatives offered inside (/). The advanced window shows one search
//! in three ways that are kept alike: this line, a list of the words with their options, and a table; the window
//! never reads or writes the line itself: `search_parse` gives the words of a line, `search_write` the line of
//! the words, and both give the search the engine runs (`QueryIn`).
//!
//! A word: `#נר` with prefixes, `נר#` with endings, `!אהרון` full or defective spelling, `=מילה` approximately,
//! `-בני` not in the line, `+רמב"ם` with or without quotes (always so here), `(עץ/אילן)` one of them; inside a
//! word `*` any letters, `?` one letter, `~` one letter or none, `אירו(ס/ש)ין` one of the letters, `@` no letter.
//! Between words: `[1:4]` the next word 1 to 4 words after this one (negative = before it); none = right after
//! it. Before the words: `10:` every next word up to 10 words after, `משפט:` all in one sentence, `פסקה:` all in
//! the paragraph (a line of the book). Anywhere: `{5}` all within 5 words, in any order.
//!
//! The user's own (stage 6): `<שבט>` a family of words — forms the user saved, any one of them, with the word's
//! marks like any word (`#<שבט>#`) — and `{name}` a saved search, put into the line in its place. Both are the
//! window's settings and come with the request (`Known`).

use crate::rsearch::{Gap, QueryIn, TermIn};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The user's families of words and saved searches, by their names: what `<name>` and `{name}` stand for.
#[derive(Deserialize, Default, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchKnown"))]
pub struct Known {
    /// A family: its forms.
    #[serde(default, deserialize_with = "fams_lenient")]
    #[cfg_attr(test, ts(optional, as = "Option<HashMap<String, Vec<String>>>"))]
    pub fams: HashMap<String, Vec<String>>,
    /// A saved search: its line.
    #[serde(default, deserialize_with = "saved_lenient")]
    #[cfg_attr(test, ts(optional, as = "Option<HashMap<String, String>>"))]
    pub saved: HashMap<String, String>,
}

/// A word of the search, as the window shows it.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchWord"))]
pub struct Word {
    /// The word: letters and * ? ~ (ס/ש) @; alternatives apart by / (עץ/אילן).
    pub w: String,
    #[serde(default)]
    pub pre: bool,
    #[serde(default)]
    pub suf: bool,
    #[serde(default)]
    pub plene: bool,
    #[serde(default)]
    pub approx: bool,
    /// Not in the line.
    #[serde(default)]
    pub neg: bool,
    /// The next word stands `lo`..`hi` words after this one (1, 1 = right after it).
    #[serde(default = "one")]
    pub lo: i32,
    #[serde(default = "one")]
    pub hi: i32,
}
fn one() -> i32 {
    1
}

impl Word {
    pub fn new(w: &str) -> Word {
        Word { w: w.into(), pre: false, suf: false, plene: false, approx: false, neg: false, lo: 1, hi: 1 }
    }
}

/// A search in the syntax's terms.
#[derive(Deserialize, Serialize, Clone, Debug, Default, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchSyntax"))]
pub struct Syntax {
    pub words: Vec<Word>,
    /// '' = by the distances, 'sent' = in one sentence, 'line' = in the paragraph.
    #[serde(default)]
    pub range: String,
    /// All the words within so many words, in any order ({5}); 0 = by the distances.
    #[serde(default)]
    pub within: u32,
}

/// `search_parse`'s answer: the words of the line, the line written again in its plain form, the search to run,
/// and what in the line was not understood (told under it, never silently dropped).
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchParsed"))]
pub struct Parsed {
    #[serde(flatten)]
    pub syntax: Syntax,
    pub text: String,
    pub q: QueryIn,
    pub notes: Vec<String>,
}

/// `search_write`'s answer.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchWritten"))]
pub struct Written {
    pub text: String,
    pub q: QueryIn,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchParseArgs {
    text: String,
    #[serde(flatten)]
    known: Known,
}

/// `search_write`'s arguments: the words, and the families they may name.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchWriteArgs {
    #[serde(flatten)]
    syntax: Syntax,
    #[serde(default, deserialize_with = "fams_lenient")]
    #[cfg_attr(test, ts(optional, as = "Option<HashMap<String, Vec<String>>>"))]
    fams: HashMap<String, Vec<String>>,
}

/// The families as the window's kept settings hold them: a name whose value is not a list of words is left out,
/// and so is a form that is not text (kept data must never make a search fail).
fn fams_lenient<'de, D: serde::Deserializer<'de>>(d: D) -> Result<HashMap<String, Vec<String>>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    let mut out = HashMap::new();
    if let Some(m) = v.as_object() {
        for (k, f) in m {
            let forms: Vec<String> = f.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            if !forms.is_empty() {
                out.insert(k.clone(), forms);
            }
        }
    }
    Ok(out)
}
/// The saved searches' lines, read the same way.
fn saved_lenient<'de, D: serde::Deserializer<'de>>(d: D) -> Result<HashMap<String, String>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    Ok(v.as_object().map(|m| m.iter().filter_map(|(k, t)| t.as_str().map(|t| (k.clone(), t.to_string()))).collect()).unwrap_or_default())
}

/// `search_parse`: a line of the syntax → its words and the search.
pub(crate) fn search_parse(_: &std::path::Path, a: SearchParseArgs) -> anyhow::Result<Parsed> {
    Ok(parse_with(&a.text, &a.known))
}
/// `search_write`: the words (from the list or the table) → their line and the search.
pub(crate) fn search_write(_: &std::path::Path, a: SearchWriteArgs) -> anyhow::Result<Written> {
    let known = Known { fams: a.fams, saved: HashMap::new() };
    Ok(Written { text: write(&a.syntax), q: query_with(&a.syntax, &known) })
}

/// `<name>` → the name, when the word is a family.
fn fam_name(w: &str) -> Option<&str> {
    w.strip_prefix('<')?.strip_suffix('>').map(str::trim).filter(|n| !n.is_empty())
}

/// `{name}` (not a number: `{5}` is a distance) → the saved search's line, in its place; a saved search may name
/// another, three deep at most.
fn with_saved(text: &str, known: &Known, notes: &mut Vec<String>) -> String {
    let mut out = text.to_string();
    for _ in 0..3 {
        let mut next = String::new();
        let mut rest = out.as_str();
        let mut changed = false;
        while let Some(a) = rest.find('{') {
            next.push_str(&rest[..a]);
            let Some(b) = rest[a..].find('}') else {
                next.push_str(&rest[a..]);
                rest = "";
                break;
            };
            let name = rest[a + 1..a + b].trim();
            if name.parse::<u32>().is_err() && !name.is_empty() {
                match known.saved.get(name) {
                    Some(t) => {
                        next.push_str(t);
                        changed = true;
                    }
                    None => {
                        notes.push(format!("{{{name}}}: אין חיפוש שמור בשם הזה"));
                    }
                }
            } else {
                next.push_str(&rest[a..a + b + 1]);
            }
            rest = &rest[a + b + 1..];
        }
        next.push_str(rest);
        out = next;
        if !changed {
            break;
        }
    }
    out
}

fn is_letter(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c) || ('\u{0591}'..='\u{05C7}').contains(&c) || c.is_ascii_alphanumeric() || matches!(c, '"' | '\'' | '׳' | '״')
}

/// `[a:b]` → the two numbers, smaller first (our addition: [4:1] is [1:4], as typing right to left often turns
/// them round).
fn gap_token(t: &str) -> Option<(i32, i32)> {
    let inner = t.strip_prefix('[')?.strip_suffix(']')?;
    let (a, b) = inner.split_once(':')?;
    let (a, b): (i32, i32) = (a.trim().parse().ok()?, b.trim().parse().ok()?);
    Some((a.min(b), a.max(b)))
}

/// The tokens of a line: words, and [..] / (..) / {..} kept whole even with spaces inside.
fn tokens(text: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut depth: i32 = 0;
    for c in text.chars() {
        match c {
            '[' | '(' | '{' => depth += 1,
            ']' | ')' | '}' => depth -= 1,
            _ => {}
        }
        if c.is_whitespace() && depth <= 0 {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            depth = 0;
            continue;
        }
        if !c.is_whitespace() {
            cur.push(c);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// One word of the line with its marks → the word, or what is wrong with it.
fn word_token(t: &str, known: &Known) -> Result<Word, String> {
    let mut w = Word::new("");
    let mut s = t;
    if let Some(r) = s.strip_prefix('-') {
        w.neg = true;
        s = r;
    }
    loop {
        if let Some(r) = s.strip_prefix('#') {
            w.pre = true;
            s = r;
        } else if let Some(r) = s.strip_prefix('!') {
            w.plene = true;
            s = r;
        } else if let Some(r) = s.strip_prefix('=') {
            w.approx = true;
            s = r;
        } else if let Some(r) = s.strip_prefix('+') {
            s = r;
        } else {
            break;
        }
    }
    if let Some(r) = s.strip_suffix('#') {
        w.suf = true;
        s = r;
    }
    // (עץ/אילן): one of the words; (ס/ש) inside a word stays as it is, letters in turn
    let core = match s.strip_prefix('(').and_then(|r| r.strip_suffix(')')) {
        Some(inner) if !inner.contains(['(', ')']) => inner.to_string(),
        _ => s.to_string(),
    };
    if core.is_empty() {
        return Err(format!("\"{t}\": אין כאן מילה"));
    }
    if core.starts_with('<') {
        return match fam_name(&core) {
            Some(n) if known.fams.get(n).is_some_and(|f| !f.is_empty()) => {
                w.w = format!("<{n}>");
                Ok(w)
            }
            Some(n) => Err(format!("<{n}>: אין משפחת מילים בשם הזה")),
            None => Err(format!("\"{t}\": משפחת מילים נכתבת כך: <שם>")),
        };
    }
    let mut depth = 0;
    for c in core.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            '*' | '?' | '~' | '@' | '/' => {}
            c if is_letter(c) => {}
            c => return Err(format!("\"{t}\": הסימן {c} אינו מוכר כאן")),
        }
        if !(0..=1).contains(&depth) {
            return Err(format!("\"{t}\": הסוגריים אינם סגורים"));
        }
    }
    if depth != 0 {
        return Err(format!("\"{t}\": הסוגריים אינם סגורים"));
    }
    w.w = core;
    Ok(w)
}

pub fn parse(text: &str) -> Parsed {
    parse_with(text, &Known::default())
}
pub fn parse_with(text: &str, known: &Known) -> Parsed {
    let mut sx = Syntax::default();
    let mut notes = vec![];
    let text = with_saved(text, known, &mut notes);
    let text = text.as_str();
    let mut all: Option<(i32, i32)> = None;
    let mut set: Vec<bool> = vec![];
    for (i, t) in tokens(text).iter().enumerate() {
        let t = t.as_str();
        if i == 0 || sx.words.is_empty() {
            match t {
                "משפט:" => {
                    sx.range = "sent".into();
                    continue;
                }
                "פסקה:" | "שורה:" => {
                    sx.range = "line".into();
                    continue;
                }
                "מסמך:" | "ספר:" => {
                    sx.range = "line".into();
                    notes.push("חיפוש בכל הספר עדיין אינו קיים: חיפשתי בפסקה".into());
                    continue;
                }
                _ => {}
            }
            if let Some(n) = t.strip_suffix(':').and_then(|n| n.parse::<i32>().ok()) {
                all = Some((1.min(n), n.max(1)));
                continue;
            }
        }
        if let Some(n) = t.strip_prefix('{').and_then(|r| r.strip_suffix('}')).and_then(|n| n.trim().parse::<u32>().ok()) {
            sx.within = n.max(1);
            continue;
        }
        if t.starts_with('[') {
            match (gap_token(t), sx.words.last_mut()) {
                (Some((lo, hi)), Some(w)) => {
                    w.lo = lo;
                    w.hi = hi;
                    if let Some(x) = set.last_mut() {
                        *x = true;
                    }
                }
                (Some(_), None) => notes.push(format!("{t}: מרחק בא בין שתי מילים")),
                (None, _) => notes.push(format!("{t}: מרחק נכתב כך: [1:4]")),
            }
            continue;
        }
        if t.starts_with('{') {
            notes.push(format!("{t}: מרחק נכתב כך: {{5}}, וחיפוש שמור כך: {{שם}}"));
            continue;
        }
        match word_token(t, known) {
            Ok(w) => {
                sx.words.push(w);
                set.push(false);
            }
            Err(e) => notes.push(e),
        }
    }
    if let Some((lo, hi)) = all {
        for (w, s) in sx.words.iter_mut().zip(&set) {
            if !s {
                w.lo = lo;
                w.hi = hi;
            }
        }
    }
    if !sx.words.is_empty() && sx.words.iter().all(|w| w.neg) {
        notes.push("כל המילים בשלילה: צריך לפחות מילה אחת לחפש".into());
    }
    Parsed { text: write(&sx), q: query_with(&sx, known), syntax: sx, notes }
}

/// The word with its marks, as the line writes it.
fn word_text(w: &Word) -> String {
    let mut s = String::new();
    if w.neg {
        s.push('-');
    }
    if w.pre {
        s.push('#');
    }
    if w.plene {
        s.push('!');
    }
    if w.approx {
        s.push('=');
    }
    let mut depth = 0;
    let whole_alts = w.w.chars().any(|c| {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        c == '/' && depth == 0
    });
    if whole_alts {
        s.push('(');
        s.push_str(&w.w);
        s.push(')');
    } else {
        s.push_str(&w.w);
    }
    if w.suf {
        s.push('#');
    }
    s
}

pub fn write(sx: &Syntax) -> String {
    let mut parts: Vec<String> = vec![];
    match sx.range.as_str() {
        "sent" => parts.push("משפט:".into()),
        "line" => parts.push("פסקה:".into()),
        _ => {}
    }
    let words: Vec<&Word> = sx.words.iter().filter(|w| !w.w.trim().is_empty()).collect();
    let by_gaps = sx.range.is_empty() && sx.within == 0;
    // the positive words: a distance is written after each but the last of them
    let last_pos = words.iter().rposition(|w| !w.neg);
    for (i, w) in words.iter().enumerate() {
        parts.push(word_text(w));
        if by_gaps && !w.neg && Some(i) != last_pos && (w.lo, w.hi) != (1, 1) {
            parts.push(format!("[{}:{}]", w.lo, w.hi));
        }
    }
    if sx.within > 0 {
        parts.push(format!("{{{}}}", sx.within));
    }
    parts.join(" ")
}

/// The search the engine runs.
pub fn query(sx: &Syntax) -> QueryIn {
    query_with(sx, &Known::default())
}
pub fn query_with(sx: &Syntax, known: &Known) -> QueryIn {
    let term = |w: &Word| {
        // a family: any of its forms
        if let Some(f) = fam_name(&w.w).and_then(|n| known.fams.get(n)) {
            let forms: Vec<&str> = f.iter().map(|x| x.trim()).filter(|x| !x.is_empty()).collect();
            return TermIn { text: forms.join("|"), pre: w.pre, plene: w.plene, suf: w.suf, approx: w.approx, stem: false, less: vec![] };
        }
        // whole-word alternatives (outside parentheses) become the matcher's |
        let mut text = String::new();
        let mut depth = 0;
        for c in w.w.chars() {
            match c {
                '(' => depth += 1,
                ')' => depth -= 1,
                _ => {}
            }
            text.push(if c == '/' && depth == 0 { '|' } else { c });
        }
        TermIn { text, pre: w.pre, plene: w.plene, suf: w.suf, approx: w.approx, stem: false, less: vec![] }
    };
    let words: Vec<&Word> = sx.words.iter().filter(|w| !w.w.trim().is_empty()).collect();
    let pos: Vec<&&Word> = words.iter().filter(|w| !w.neg).collect();
    let mut q = QueryIn { mode: "adv".into(), terms: pos.iter().map(|w| term(w)).collect(), nots: words.iter().filter(|w| w.neg).map(|w| term(w)).collect(), ..Default::default() };
    if sx.within > 0 {
        q.dist = sx.within as usize;
        q.order = false;
    } else if !sx.range.is_empty() {
        q.range = sx.range.clone();
    } else {
        q.gaps = pos.iter().take(pos.len().saturating_sub(1)).map(|w| Gap { lo: w.lo, hi: w.hi }).collect();
        q.order = true;
    }
    q
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rsearch::Search;

    fn found(q: &str, line: &str) -> bool {
        let p = parse(q);
        assert!(p.notes.is_empty(), "{q}: {:?}", p.notes);
        Search::new(p.q).unwrap().test_line(line).is_some()
    }

    #[test]
    fn the_line_is_read_and_written_again_alike() {
        for t in ["#נר# חנוכה", "!אהרון [1:4] הכהן", "(עץ/אילן) -פרי", "אירו(ס/ש)ין", "=מילה {5}", "משפט: נר שבת", "-בני ישראל"] {
            let p = parse(t);
            assert!(p.notes.is_empty(), "{t}: {:?}", p.notes);
            assert_eq!(p.text, t);
            assert_eq!(write(&p.syntax), t);
        }
        // [4:1] is [1:4]; "10:" is every distance; + is dropped (quotes are never counted)
        assert_eq!(parse("נר [4:1] שבת").text, "נר [1:4] שבת");
        assert_eq!(parse("10: נר שבת חנוכה").text, "נר [1:10] שבת [1:10] חנוכה");
        assert_eq!(parse("+רמב\"ם").text, "רמב\"ם");
    }

    #[test]
    fn families_and_saved_searches_are_the_users_own() {
        let known =
            Known { fams: HashMap::from([("שבט".to_string(), vec!["שבט".to_string(), "שבטים".to_string(), "מטה".to_string()])]), saved: HashMap::from([("חנוכה".to_string(), "#נר [1:3] חנוכה".to_string())]) };
        let p = parse_with("#<שבט> לוי", &known);
        assert!(p.notes.is_empty(), "{:?}", p.notes);
        assert_eq!(p.text, "#<שבט> לוי");
        let s = Search::new(p.q).unwrap();
        assert!(s.test_line("ויהי למטה לוי").is_some());
        assert!(s.test_line("שבטים לוי").is_some());
        assert!(s.test_line("בית לוי").is_none());
        // a saved search goes into the line in its place, a distance stays one
        let p = parse_with("{חנוכה}", &known);
        assert!(p.notes.is_empty(), "{:?}", p.notes);
        assert_eq!(p.text, "#נר [1:3] חנוכה");
        let p = parse_with("{חנוכה} {5}", &known);
        assert!(p.notes.is_empty(), "{:?}", p.notes);
        assert_eq!(p.text, "#נר חנוכה {5}");
        // unknown names are told
        assert!(!parse_with("<אין>", &known).notes.is_empty());
        assert!(!parse_with("{אין}", &known).notes.is_empty());
        // the window's words name a family too
        let w = search_write(std::path::Path::new("."), SearchWriteArgs { syntax: parse_with("<שבט>", &known).syntax, fams: known.fams.clone() }).unwrap();
        assert_eq!(w.q.terms[0].text, "שבט|שבטים|מטה");
    }

    #[test]
    fn what_is_not_understood_is_told() {
        assert!(!parse("נר [1-4] שבת").notes.is_empty());
        assert!(!parse("נר$").notes.is_empty());
        assert!(!parse("-נר").notes.is_empty());
        assert!(!parse("אירו(ס/שין").notes.is_empty());
    }

    #[test]
    fn the_syntax_finds_what_it_says() {
        // right after it, in order (Bar-Ilan's default)
        assert!(found("נר חנוכה", "מצות נר חנוכה"));
        assert!(!found("נר חנוכה", "חנוכה נר"));
        assert!(!found("נר חנוכה", "נר של חנוכה"));
        // distances, also backwards
        assert!(found("נר [1:3] חנוכה", "נר של חנוכה"));
        assert!(found("נר [-2:2] חנוכה", "חנוכה של נר"));
        assert!(!found("נר [1:2] חנוכה", "חנוכה של נר"));
        // {N}: any order
        assert!(found("נר חנוכה {3}", "חנוכה של נר"));
        // prefixes, endings, spelling
        assert!(!found("נר", "ונר"));
        assert!(found("#נר", "ונר"));
        assert!(found("נר#", "נרות"));
        assert!(found("!אהרון", "אהרן"));
        // alternatives, letters in turn, one letter or none
        assert!(found("(עץ/אילן)", "תחת אילן גדול"));
        assert!(found("#(עץ/אילן)", "תחת האילן הזה"));
        assert!(found("אירו(ס/ש)ין", "אירושין"));
        assert!(found("טר(י/@)פה", "טרפה"));
        assert!(found("ש~מר", "שמר"));
        assert!(found("ש~מר", "שומר"));
        // approximately: a misread letter
        assert!(found("=בראשית", "בראשיה ברא"));
        assert!(!found("בראשית", "בראשיה ברא"));
        // not in the line
        assert!(!found("נר -שבת", "נר של שבת"));
        assert!(found("נר -שבת", "נר של חנוכה"));
        // in one sentence / in the paragraph
        assert!(found("משפט: נר שבת", "הדליק נר בערב שבת. ואחר כך"));
        assert!(!found("משפט: נר שבת", "הדליק נר. בערב שבת"));
        assert!(found("פסקה: נר שבת", "הדליק נר. בערב שבת"));
    }
}
