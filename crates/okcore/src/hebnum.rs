//! Hebrew numbers, headings and names, exactly as the reader reads them (reader/src/01-core.js):
//! gematria (gem / heb), daf labels, the kind and value of a heading (parseHeading), ordinal words,
//! and the normal form of a book name (norm).

use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

macro_rules! re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).unwrap())
        }
    };
}

/// JavaScript's whitespace (String.prototype.trim, \s): Unicode spaces and the BOM.
pub fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{FEFF}'
}
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

fn hv(c: char) -> u32 {
    match c {
        'א' => 1,
        'ב' => 2,
        'ג' => 3,
        'ד' => 4,
        'ה' => 5,
        'ו' => 6,
        'ז' => 7,
        'ח' => 8,
        'ט' => 9,
        'י' => 10,
        'כ' | 'ך' => 20,
        'ל' => 30,
        'מ' | 'ם' => 40,
        'נ' | 'ן' => 50,
        'ס' => 60,
        'ע' => 70,
        'פ' | 'ף' => 80,
        'צ' | 'ץ' => 90,
        'ק' => 100,
        'ר' => 200,
        'ש' => 300,
        'ת' => 400,
        _ => 0,
    }
}

/// The value of Hebrew letters (a number written in letters); None where the reader gets NaN.
pub fn gem(s: &str) -> Option<u32> {
    let s: Vec<char> = s.chars().filter(|&c| !matches!(c, '׳' | '״' | '\'' | '"' | '`') && !js_space(c)).collect();
    if s.is_empty() || s.len() > 6 {
        return None;
    }
    let pair = |i: usize| -> bool { i + 1 < s.len() && s[i] == 'ט' && (s[i + 1] == 'ו' || s[i + 1] == 'ז') };
    let mut sum = 0;
    let mut prev = u32::MAX;
    for i in 0..s.len() {
        let v = hv(s[i]);
        if v == 0 {
            return None;
        }
        if !pair(i) && !(i > 0 && pair(i - 1)) && v > prev && !(prev == 400 && v == 400) {
            return None;
        }
        sum += v;
        prev = v;
    }
    Some(sum)
}

/// A number in Hebrew letters with geresh / gershayim (15 = ט"ו, 16 = ט"ז), written with the plain marks ' and " as
/// everything the program shows is (the owner's rule).
pub fn heb(n: i64) -> String {
    if n <= 0 {
        return n.to_string();
    }
    #[rustfmt::skip] // a table laid out by hand
    const T: &[(i64, char)] = &[(400, 'ת'), (300, 'ש'), (200, 'ר'), (100, 'ק'), (90, 'צ'), (80, 'פ'), (70, 'ע'), (60, 'ס'), (50, 'נ'), (40, 'מ'), (30, 'ל'), (20, 'כ'), (10, 'י'), (9, 'ט'), (8, 'ח'), (7, 'ז'), (6, 'ו'), (5, 'ה'), (4, 'ד'), (3, 'ג'), (2, 'ב'), (1, 'א')];
    let mut s: Vec<char> = Vec::new();
    let mut x = n;
    'outer: for &(v, c) in T {
        while x >= v {
            if x == 15 {
                s.extend(['ט', 'ו']);
                break 'outer;
            }
            if x == 16 {
                s.extend(['ט', 'ז']);
                break 'outer;
            }
            s.push(c);
            x -= v;
        }
    }
    if s.len() == 1 {
        format!("{}'", s[0])
    } else {
        let last = s.pop().unwrap();
        format!("{}\"{}", s.into_iter().collect::<String>(), last)
    }
}

/// The same with the marks ׳ ״, only for what is written INTO a book's text (a page's heading of a converted PDF, the
/// marks of MAM's notes): changing those letters would make every kept conversion and every pack's book a new text.
pub fn heb_in_text(n: i64) -> String {
    heb(n).replace('"', "״").replace('\'', "׳")
}

pub fn daf_label(v: i64) -> String {
    format!("{}{}", heb(v / 2), if v % 2 == 1 { ':' } else { '.' })
}

re!(tags_re, r"<[^>]*>");
pub fn strip_tags(s: &str) -> String {
    if !s.contains('<') {
        return s.to_string();
    }
    tags_re().replace_all(s, "").into_owned()
}

/// The reader's plainOfHtml (reader/src/03-compare.js): a line's text without its notes, tags and spacing.
pub fn plain_of_html(html: &str) -> String {
    static R: std::sync::OnceLock<[regex::Regex; 4]> = std::sync::OnceLock::new();
    let s = r"[[\s\x{FEFF}]--\x{85}]";
    let r = R.get_or_init(|| {
        [
            regex::Regex::new(&format!(r"^{s}*\[[א-ת]{{1,3}}\]{s}*")).unwrap(),
            regex::Regex::new(r#"(?s)<i class="footnote">.*?</i>|<sup.*?</sup>|<openabb>.*?</openabb>|<censored>.*?</censored>"#).unwrap(),
            regex::Regex::new(r"(?i)<br[[\s\x{FEFF}]--\x{85}]*/?>").unwrap(),
            regex::Regex::new(&format!(r"{s}+")).unwrap(),
        ]
    });
    let t = r[0].replace(html, "");
    // the reader takes the four kinds out one after the other; the same, as they cannot nest in one another
    let t = r[1].replace_all(&t, "");
    let t = r[2].replace_all(&t, " ");
    let t = strip_tags(&t).replace("&nbsp;", " ").replace("&amp;", "&");
    js_trim(&r[3].replace_all(&t, " ")).to_string()
}

/// niqqud and cantillation out; the maqaf becomes a space
pub fn strip_all_marks(s: &str) -> String {
    s.chars()
        .filter_map(|c| match c {
            '\u{05BE}' => Some(' '),
            '\u{0591}'..='\u{05C7}' => None,
            c => Some(c),
        })
        .collect()
}

fn alias(w: &str) -> &str {
    match w {
        "תהילימ" => "תהלימ",
        "ישעיה" => "ישעיהו",
        "ירמיה" => "ירמיהו",
        "עירובינ" => "ערובינ",
        "קדושינ" => "קידושינ",
        "עוקצימ" => "עוקצינ",
        "עקצינ" => "עוקצינ",
        "מידות" => "מדות",
        "ביכורימ" => "בכורימ",
        "נידה" => "נדה",
        "מכשירימ" => "מכשירינ",
        "דהי" => "דברי הימימ",
        "שהש" => "שיר השירימ",
        "יחזקל" => "יחזקאל",
        "בראשיה" => "בראשית",
        "איכא" => "איכה",
        w => w,
    }
}

/// The normal form of a name, for finding books by name (the reader's norm).
pub fn norm(s: &str) -> String {
    let s = strip_all_marks(&strip_tags(s));
    let s: String = s
        .chars()
        .filter_map(|c| match c {
            '"' | '\'' | '׳' | '״' | '`' | '’' | '‘' | '”' | '“' => None,
            '-' | '–' | '—' | '_' | ',' | '.' | ':' | ';' | '(' | ')' | '[' | ']' | '{' | '}' | '!' | '?' | '/' | '\\' => Some(' '),
            'ך' => Some('כ'),
            'ם' => Some('מ'),
            'ן' => Some('נ'),
            'ף' => Some('פ'),
            'ץ' => Some('צ'),
            c => Some(c),
        })
        .collect();
    s.split(js_space).filter(|w| !w.is_empty()).map(alias).collect::<Vec<_>>().join(" ")
}

fn ord1(w: &str) -> u32 {
    match w {
        "ראשון" | "ראשונה" => 1,
        "שני" | "שנייה" | "שניה" => 2,
        "שלישי" | "שלישית" | "שלשי" => 3,
        "רביעי" | "רביעית" => 4,
        "חמישי" | "חמשי" | "חמישית" => 5,
        "שישי" | "ששי" | "שישית" => 6,
        "שביעי" | "שביעית" => 7,
        "שמיני" | "שמינית" => 8,
        "תשיעי" | "תשיעית" => 9,
        "עשירי" | "עשירית" => 10,
        _ => 0,
    }
}
fn unitw(w: &str) -> u32 {
    match w {
        "אחד" | "אחת" => 1,
        "שנים" | "שתים" | "שני" | "שתי" => 2,
        "שלשה" | "שלושה" | "שלש" | "שלוש" => 3,
        "ארבעה" | "ארבע" => 4,
        "חמשה" | "חמישה" | "חמש" => 5,
        "ששה" | "שישה" | "שש" => 6,
        "שבעה" | "שבע" => 7,
        "שמונה" => 8,
        "תשעה" | "תשע" => 9,
        _ => 0,
    }
}
fn tenw(w: &str) -> u32 {
    match w {
        "עשרים" => 20,
        "שלשים" | "שלושים" => 30,
        "ארבעים" => 40,
        "חמשים" | "חמישים" => 50,
        _ => 0,
    }
}

/// "פרק שלישי", "עשרים ושנים" … as a number (0 = not a number in words)
pub fn ordinal_words(t: &str) -> u32 {
    let s: String = strip_all_marks(t).chars().filter(|c| !matches!(c, '"' | '\'' | '׳' | '״')).collect();
    let w: Vec<&str> = js_trim(&s).split(js_space).filter(|x| !x.is_empty()).collect();
    let w = if w.is_empty() { vec![""] } else { w };
    if w.len() > 4 {
        return 0;
    }
    let tail = |x: &str| x.strip_prefix('ו').map(|r| r.to_string());
    if w.len() == 1 && ord1(w[0]) > 0 {
        return ord1(w[0]);
    }
    if w.len() == 1 && tenw(w[0]) > 0 {
        return tenw(w[0]);
    }
    if w.len() == 2 && unitw(w[0]) > 0 && (w[1] == "עשר" || w[1] == "עשרה") {
        return 10 + unitw(w[0]);
    }
    if w.len() == 2 && unitw(w[0]) > 0 {
        if let Some(r) = tail(w[1]) {
            if tenw(&r) > 0 {
                return tenw(&r) + unitw(w[0]);
            }
        }
    }
    if w.len() == 2 && tenw(w[0]) > 0 {
        if let Some(r) = tail(w[1]) {
            if unitw(&r) > 0 {
                return tenw(w[0]) + unitw(&r);
            }
        }
    }
    if w.len() == 3 && tenw(w[0]) > 0 && w[1] == "ו" && unitw(w[2]) > 0 {
        return tenw(w[0]) + unitw(w[2]);
    }
    0
}

/// A heading's value: a number, a daf (2 × daf + side), a name (מסכת …), or nothing.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Val {
    N(i64),
    S(String),
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ph {
    pub kind: &'static str,
    pub val: Option<Val>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}
impl Ph {
    pub fn other() -> Ph {
        Ph { kind: "other", val: None, end: None, label: None }
    }
    fn num(v: i64, end: i64) -> Ph {
        Ph { kind: "num", val: Some(Val::N(v)), end: Some(end), label: None }
    }
    fn daf(v: i64) -> Ph {
        Ph { kind: "daf", val: Some(Val::N(v)), end: None, label: None }
    }
}

re!(daf1, r#"^(?:דף\s+)?([א-ת][א-ת׳״'"]{0,5})\s*([.:])$"#);
re!(daf2, r#"^(?:דף\s+)?([א-ת][א-ת׳״'"]{0,5})\s+(?:עמוד|ע["״'׳]?)\s*([אב])['׳]?$"#);
re!(daf3, r"^([0-9]+)([ab])$");
re!(brackets, r"^[\[(]\s*|\s*[\])]$");
re!(prefix_words, r"^(פרק|פסוק|פסוקים|משנה|משניות|הלכה|הלכות|סימן|סעיף|מזמור|פרשה|פרשת|פיסקא|פסקא|פסקה|אות|מאמר|שער|דף|דבור|דיבור|תשובה|שאלה|מצוה|מצווה|ספר|חלק|עמוד)\s+");
re!(name_re, r"^(מסכת|מסכתא|הלכות|ספר|פרשת|סדר)\s+(.{2,60})$");
re!(num_re, r#"^([א-ת][א-ת׳״'"]{0,6})(?:\s*[-–]\s*([א-ת׳״'"0-9]+))?$"#);
re!(digits_re, r"^([0-9]{1,4})(?:\s*[-–]\s*([0-9]+))?$");
re!(spaces, r"\s+");

/// The reader's parseHeading.
pub fn parse_heading(text: &str) -> Ph {
    let t0 = strip_all_marks(&strip_tags(text));
    let t1 = spaces().replace_all(&t0, " ");
    let t = js_trim(&t1);
    if let Some(m) = daf1().captures(t) {
        if let Some(g) = gem(&m[1]) {
            return Ph::daf(g as i64 * 2 + if &m[2] == ":" { 1 } else { 0 });
        }
    }
    if let Some(m) = daf2().captures(t) {
        if let Some(g) = gem(&m[1]) {
            return Ph::daf(g as i64 * 2 + if &m[2] == "ב" { 1 } else { 0 });
        }
    }
    if let Some(m) = daf3().captures(t) {
        if let Ok(n) = m[1].parse::<i64>() {
            return Ph::daf(n * 2 + if &m[2] == "b" { 1 } else { 0 });
        }
    }
    let unbr = brackets().replace_all(t, "").into_owned();
    let t2s = prefix_words().replace(&unbr, "").into_owned();
    let t2 = js_trim(&t2s);
    let ow = ordinal_words(t2);
    if ow > 0 {
        return Ph::num(ow as i64, ow as i64);
    }
    if let Some(m) = name_re().captures(&unbr) {
        if gem(&m[2]).is_none() {
            return Ph { kind: "name", val: Some(Val::S(norm(&m[2]))), end: None, label: Some(m[2].to_string()) };
        }
    }
    if let Some(m) = num_re().captures(t2) {
        if let Some(g) = gem(&m[1]) {
            let e2: f64 = match m.get(2) {
                Some(x) => match gem(x.as_str()) {
                    Some(v) => v as f64,
                    None => js_number(x.as_str()),
                },
                None => 0.0,
            };
            let g = g as i64;
            return Ph::num(g, if e2 > g as f64 { e2 as i64 } else { g });
        }
    }
    if let Some(m) = digits_re().captures(t2) {
        let a: i64 = m[1].parse().unwrap_or(0);
        let b: Option<i64> = m.get(2).and_then(|x| x.as_str().parse().ok());
        return Ph::num(
            a,
            match b {
                Some(b) if b > a => b,
                _ => a,
            },
        );
    }
    Ph::other()
}

/// JavaScript's Number(s) for a short string of digits (anything else is NaN)
fn js_number(s: &str) -> f64 {
    let t = js_trim(s);
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

pub fn esc(s: &str) -> String {
    crate::rsearch::esc(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numbers() {
        assert_eq!(gem("טו"), Some(15));
        assert_eq!(gem("קכ״ג"), Some(123));
        assert_eq!(gem("אב"), None);
        assert_eq!(gem("תתק"), Some(900));
        assert_eq!(heb(15), "ט\"ו");
        assert_eq!(heb(1), "א'");
        assert_eq!(heb(123), "קכ\"ג");
        assert_eq!(heb(400), "ת'");
        assert_eq!(daf_label(5), "ב':");
    }
    #[test]
    fn headings() {
        assert_eq!(parse_heading("דף ב."), Ph::daf(4));
        assert_eq!(parse_heading("ב עמוד ב"), Ph::daf(5));
        assert_eq!(parse_heading("פרק שלישי"), Ph::num(3, 3));
        assert_eq!(parse_heading("<b>פרק</b> יב"), Ph::num(12, 12));
        assert_eq!(parse_heading("פסוקים א-ג"), Ph::num(1, 3));
        assert_eq!(parse_heading("סימן 12"), Ph::num(12, 12));
        assert_eq!(parse_heading("מסכת ברכות").kind, "name");
        assert_eq!(parse_heading("הקדמה"), Ph::other());
        assert_eq!(ordinal_words("עשרים ושנים"), 22);
        assert_eq!(norm("תְּהִלִּים"), "תהלימ");
    }
}
