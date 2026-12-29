//! The words of a verse a commentary's passage speaks of: its opening words (דיבור המתחיל) found among the
//! words of the line it is placed on (`bookmap.rs`), so a word of the verse leads to the passages on it and a
//! passage to its words (the owner's request, Dec 28 2026: Rashi on the Torah first, then every commentary).
//!
//! Nothing is kept in a book or in a pack: the words are found when the user clicks one, in ms (`word_links`: the
//! window sends the verse and what is written on it, so no book is read for it). So a nightly change of a
//! commentary or of the Bible's text never leaves a link on the wrong word, and every edition and every book the
//! user adds has them too. What is not surely found is left out — the passage then stands on its verse as before.
//! A line that holds several passages (`parts_of`) has the words of each apart.
//!
//! A word is a run of letters between spaces and maqafs, without vowels, cantillation, notes, the verse's number
//! and {פ} / {ס}; a word written one way and read another is two words, as the text shows both. The answer names
//! words by their number in the line and gives the line's words themselves (`base_words`), by which the window
//! finds them in what it drew.

use anyhow::{anyhow, Result};
use rayon::prelude::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

pub(crate) fn re(cell: &'static OnceLock<Regex>, s: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(s).unwrap())
}

/// The html without what is no word of the text itself: notes and their marks, and the signs of an open or closed
/// section.
pub(crate) fn body(html: &str) -> String {
    static NOTES: OnceLock<Regex> = OnceLock::new();
    static SECT: OnceLock<Regex> = OnceLock::new();
    let t = re(&NOTES, r#"(?s)<i class="footnote">.*?</i>|<sup.*?</sup>"#).replace_all(html, "");
    re(&SECT, r"\{[א-ת]{1,3}\}").replace_all(&t, " ").into_owned()
}

/// Letters of the text with its tags out and its entities read; a tag inside a word does not divide it, a line's
/// break does.
pub(crate) fn plain(html: &str) -> String {
    static BR: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    let t = re(&BR, r"(?i)<br\s*/?>|</p>|</div>").replace_all(html, " ");
    let t = re(&TAG, r"<[^>]*>").replace_all(&t, "");
    let t = t.replace("&nbsp;", " ").replace("&thinsp;", " ").replace("&quot;", "\"").replace("&amp;", "&");
    // a letter kept with its vowel as one (בּ, שׁ) as the letter and its vowel
    if t.contains(|c: char| ('\u{FB1D}'..='\u{FB4F}').contains(&c)) {
        return t.nfkd().collect();
    }
    t
}

fn is_mark(c: char) -> bool {
    // the dots of the Syriac texts too (מ̈יא)
    ('\u{0591}'..='\u{05C7}').contains(&c) && !matches!(c, '\u{05BE}' | '\u{05C0}' | '\u{05C3}' | '\u{05C6}') || ('\u{0300}'..='\u{036F}').contains(&c)
}
fn is_quote(c: char) -> bool {
    matches!(c, '"' | '\'' | '״' | '׳' | '“' | '”' | '„' | '’' | '‘')
}

/// The words of a line of the base text, their letters only.
fn base_words(html: &str) -> Vec<String> {
    static NUM: OnceLock<Regex> = OnceLock::new();
    let t = plain(&body(html));
    // the verse's own number at its head
    let t = re(&NUM, r"^\s*[(\[][א-ת]{1,3}[)\]]\s*").replace(&t, "");
    letters(&t).into_iter().map(|w| w.t).collect()
}

/// A word of a commentary's opening: its letters, and whether it was written with a geresh or gershayim.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Tok {
    pub(crate) t: String,
    pub(crate) abbr: bool,
}

pub(crate) fn letters(s: &str) -> Vec<Tok> {
    let mut out = vec![];
    let mut w = Tok { t: String::new(), abbr: false };
    // gershayim make an abbreviation only inside a word (at its end they close a quotation), a geresh at its end too
    let mut mark = false;
    for ch in s.chars() {
        if ('א'..='ת').contains(&ch) {
            w.abbr |= mark;
            mark = false;
            w.t.push(ch);
        } else if is_mark(ch) || matches!(ch, '\u{200C}'..='\u{200F}' | '\u{2060}' | '\u{034F}' | '\u{FEFF}' | '\u{00AD}') {
        } else if is_quote(ch) {
            if !w.t.is_empty() {
                mark = true;
                w.abbr |= matches!(ch, '\'' | '׳');
            }
        } else if !w.t.is_empty() {
            out.push(std::mem::replace(&mut w, Tok { t: String::new(), abbr: false }));
            mark = false;
        }
    }
    if !w.t.is_empty() {
        out.push(w);
    }
    out
}

// ---------------------------------------------------------------- one word against another

/// Final letters as the others.
pub(crate) fn fin(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        c => c,
    }
}
/// Without ו and י after the first letter: full and defective spelling are one.
fn bones(w: &[char]) -> Vec<char> {
    w.iter().enumerate().filter(|(i, c)| *i == 0 || !matches!(c, 'ו' | 'י')).map(|(_, c)| fin(*c)).collect()
}
const NAME: [&str; 9] = ["ה", "יי", "ד", "השם", "יקוק", "ידוד", "הויה", "ייי", "יהוה"];

/// The base word as a commentary may write it, prefixes apart: the Name, and אלהים written אלקים.
fn name_tail(b: &str, d: &str) -> bool {
    let Some(pre) = b.strip_suffix("יהוה") else { return false };
    pre.chars().count() <= 2 && (NAME.contains(&d) || d.strip_prefix(pre).is_some_and(|r| NAME.contains(&r)))
}
fn eloh(w: &str) -> Option<String> {
    ["אלקי", "אלוקי", "אלוהי", "אלוק", "אלוה"].iter().find_map(|p| {
        let i = w.find(p)?;
        (w[..i].chars().count() <= 2).then(|| format!("{}{}{}", &w[..i], if p.ends_with('י') { "אלהי" } else { "אלה" }, &w[i + p.len()..]))
    })
}

/// How well a word of the opening (`d`) is the word `b` of the verse: 4 the very word (full or defective), 3 but for
/// a letter before it, 2 but for an ending or a letter changed, 0 another word.
fn same(d: &str, b: &str) -> i32 {
    if d == b || name_tail(b, d) {
        return 4;
    }
    let e;
    let d = match eloh(d) {
        Some(x) => {
            e = x;
            if e == b {
                return 4;
            }
            e.as_str()
        }
        None => d,
    };
    let (dc, bc): (Vec<char>, Vec<char>) = (d.chars().collect(), b.chars().collect());
    let (dn, bn) = (bones(&dc), bones(&bc));
    // (a word that is only ו and י after its first letter — הוא, היא — is compared as it is written)
    if dn == bn && dn.len() >= 2 && (dc.len().min(bc.len()) >= 3 || dc.len().abs_diff(bc.len()) <= 1) {
        return 4;
    }
    if tail_of(&bc, &dc) || tail_of(&dc, &bc) {
        return 3;
    }
    // each with a letter of its own before it: וכפת, הכפת
    if dc.len() >= 4 && dc.len() == bc.len() && "והבלמשכ".contains(dc[0]) && "והבלמשכ".contains(bc[0]) && dc[1..] == bc[1..] {
        return 3;
    }
    // one weak letter for another at the end: דכה, דכא
    if dc.len() == bc.len() && dc.len() >= 3 && dc[..dc.len() - 1] == bc[..bc.len() - 1] && [dc[dc.len() - 1], bc[bc.len() - 1]].iter().all(|c| "אהו".contains(*c)) {
        return 3;
    }
    if dn.len() >= 3 && bn.len() >= 3 {
        // an ending cut or added
        if dc.len().abs_diff(bc.len()) <= 2 && (bn.starts_with(&dn) || dn.starts_with(&bn)) {
            return 2;
        }
        // one letter changed, left out or added
        if dn.len() >= 4 && bn.len() >= 4 && one_edit(&dn, &bn) {
            return 2;
        }
    }
    0
}
/// How surely a word of a Hebrew translation is the word of the verse itself: 0–1.
pub(crate) fn hebrew_of(d: &str, b: &str) -> f32 {
    match same(d, b) {
        _ if d == "ה" && b.contains("אלהי") => 0.9,
        4 => 1.0,
        3 => 0.9,
        2 => 0.4,
        _ => 0.0,
    }
}
/// Is `y` the word `x` without the letters before it (one, or two like וב, שה)?
fn tail_of(x: &[char], y: &[char]) -> bool {
    let ok = |n: usize| {
        x.len() > n + 1 && y.len() >= 2 && {
            let r = &x[n..];
            r == y || r[0] == y[0] && bones(r).len() >= 2 && bones(r) == bones(y)
        }
    };
    let one = |c: char| "והבלמשכ".contains(c);
    x.first().is_some_and(|c| one(*c)) && (ok(1) || y.len() >= 3 && matches!((x[0], x.get(1)), ('ו' | 'ש', Some(c)) if one(*c)) && ok(2))
}
fn one_edit(a: &[char], b: &[char]) -> bool {
    if a.len() == b.len() {
        return a.iter().zip(b).filter(|(x, y)| x != y).count() <= 1;
    }
    let (a, b) = if a.len() > b.len() { (b, a) } else { (a, b) };
    b.len() == a.len() + 1 && (0..b.len()).any(|i| b[..i] == a[..i] && b[i + 1..] == a[i..])
}

/// An abbreviation as the first letters of the `n` words from `i`: בנ"י, א"ה.
fn stands_for(d: &str, b: &[String]) -> bool {
    fn go(d: &[char], b: &[String]) -> bool {
        let Some((w, rest)) = b.split_first() else { return d.is_empty() };
        let w: Vec<char> = w.chars().collect();
        (1..=d.len().min(w.len())).any(|n| d[..n] == w[..n] && go(&d[n..], rest))
    }
    let d: Vec<char> = d.chars().collect();
    go(&d, b)
}

// ---------------------------------------------------------------- the opening words of a passage

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    /// written as an opening: bold, or in quotes
    Marked,
    /// in quotes, after words of the commentary's own (ומה שנאמר "והצל"): when they are not here, the passage goes on
    /// with the one before it
    Told,
    /// the words before the first stop or dash: an opening only if all of them are in the verse
    Plain,
    /// words of the verse that go on into the commentary's own with nothing to divide them (<b>טפכם</b> נשיכם ואמר):
    /// as many of them as stand together in the verse, so many at the least
    Began(usize),
}
/// The opening words: runs, each divided into parts where it says וגו' / … (the words between them are meant too).
/// Runs are what a comma or a stop divides: ויצא, ויצעק.
#[derive(Clone, Debug)]
struct Opening {
    runs: Vec<Vec<Vec<Tok>>>,
    kind: Kind,
}

const ETC: [&str; 6] = ["וגו", "וכו", "כו", "גו", "וגומר", "וכולי"];

fn run_of(s: &str) -> Vec<Vec<Tok>> {
    let mut out = vec![vec![]];
    for piece in s.split('…') {
        out.push(vec![]);
        for (i, t) in letters(piece).into_iter().enumerate() {
            if ETC.contains(&t.t.as_str()) {
                out.push(vec![]);
            } else if !(i == 0 && t.abbr && ["דה", "בדה"].contains(&t.t.as_str())) {
                out.last_mut().unwrap().push(t);
            }
        }
    }
    out.retain(|p| !p.is_empty());
    out
}
fn runs_of(s: &str) -> Vec<Vec<Vec<Tok>>> {
    let s = s.replace("...", "…");
    s.split([',', '.', ':', ';']).map(run_of).filter(|r| !r.is_empty()).collect()
}

/// Words that open a sentence of the commentary's own as often as they are the verse's: one of them alone, with
/// no stop after it, says nothing.
#[rustfmt::skip]
pub(crate) const COMMON: [&str; 44] = [
    "כי", "וכי", "לא", "ולא", "אם", "ואם", "גם", "וגם", "על", "ועל", "אל", "ואל", "כל", "וכל", "אשר", "את", "ואת",
    "הנה", "והנה", "זה", "וזה", "זאת", "וזאת", "כן", "וכן", "אך", "רק", "עוד", "או", "יש", "ויש", "מה", "ומה", "הוא",
    "והוא", "היא", "אמר", "ואמר", "ויאמר", "עתה", "ועתה", "הן", "כאשר", "לכן",
];

/// What may be the opening of a passage, the likeliest first; none when it goes on with the one before it.
fn openings(html: &str) -> Vec<Opening> {
    let mut out = vec![];
    static EMPTY: OnceLock<Regex> = OnceLock::new();
    static BOLD: OnceLock<Regex> = OnceLock::new();
    static NOTE: OnceLock<Regex> = OnceLock::new();
    static CUT: OnceLock<Regex> = OnceLock::new();
    static LEAD: OnceLock<Regex> = OnceLock::new();
    static TELLS: OnceLock<Regex> = OnceLock::new();
    let empty = re(&EMPTY, r"<(\w+)[^>]*>\s*</(\w+)>");
    let mut h = re(&NOTE, r#"(?s)<i class="footnote">.*?</i>|<sup.*?</sup>"#).replace_all(html, "").into_owned();
    while empty.is_match(&h) {
        let n = empty.replace_all(&h, "").into_owned();
        if n == h {
            break;
        }
        h = n;
    }
    // bold at its head, after no more than a mark, a number in brackets or a few words that lead to it
    // (או <b>בן אמך</b>, אמר הכתוב בכאן <b>…</b>)
    let bold = re(
        &BOLD,
        r#"(?s)^(?:\s|</?(?:big|small|span|i|em|p)\b[^>]*>|[(\[][^)\]<]{1,8}[)\]]|[א-ת]{1,4}\]|["'״“*.,:(\[]|[א-ת\u{591}-\u{5BD}\u{5BF}-\u{5C7}"'׳״]{1,4}\s)*(?:[א-ת\u{591}-\u{5BD}\u{5BF}-\u{5C7}"'׳״]+\s+){0,4}<(?:b|strong)[^>]*>(.*?)</(?:b|strong)>"#,
    );
    // (each word bold by itself, as the editions of כתאב אלתאג' have them: <b>בראשית</b> <b>ברא</b>)
    static SIDE: OnceLock<Regex> = OnceLock::new();
    let h = re(&SIDE, r"</b>([\s־]*)<b>").replace_all(&h, "$1").into_owned();
    // a heading of the commentary's own before the words: a note of its editor, <b>שאלות:</b>, <b>על דרך המדרש</b>
    static HEAD: OnceLock<Regex> = OnceLock::new();
    let h = re(&HEAD, r"^\s*(?:<b>\s*\[הערה:[^\]]*\]\s*</b>|\[הערה:[^\]]*\]|<b>\s*(?:שאלות:?|ו?על דרך [א-ת]+[,.:]?)\s*</b>)[\s,.:]*(?:<br\s*/?>\s*)*").replace(&h, "").into_owned();
    // (the bold of <b>ועל</b> דרך המדרש marks where a passage begins, not the verse's words)
    static WAY: OnceLock<Regex> = OnceLock::new();
    let way = re(&WAY, r"^\s*ו?על דרך ה?(?:פשט|מדרש|שכל|קבלה)").is_match(&plain(&h));
    let h = if way { h.replacen("<b>", "", 1).replacen("</b>", "", 1) } else { h };
    let mut from = 0;
    if let Some(m) = bold.captures(&h).filter(|_| !way) {
        let (runs, whole) = (runs_of(&plain(&m[1])), m.get(0).map_or(0, |x| x.end()));
        let n: usize = runs.iter().flatten().map(|p| p.len()).sum();
        let head = plain(&m[1]);
        let after = plain(&h[whole..]);
        let on = |c: char| c.is_whitespace() || is_quote(c) || is_mark(c) || ('א'..='ת').contains(&c);
        // one bold word and the sentence goes on: the word and as many after it as are the verse's
        let goes_on = n == 1 && head.chars().chain(after.chars().take(2)).all(on);
        if goes_on {
            let all = format!("{head} {after}");
            let cut = all.find(['.', ':', ';', ',', '(', '[']).unwrap_or(all.len());
            out.extend(began(&all[..cut], 1));
        } else if n > 0 {
            out.push(Opening { runs, kind: Kind::Marked });
        }
        // a longer opening is the opening; a word or two may be only a heading (<b>פס'</b> ובקצרכם את קציר)
        if n > 2 || goes_on {
            return out;
        }
        from = whole;
    }
    let t = plain(&h[from..]);
    let t = t.trim_start_matches(|c: char| !(is_quote(c) || ('א'..='ת').contains(&c)));
    // "פס'." or ד"א before the words themselves, a number or a note in brackets, על דרך המדרש
    let t = re(&LEAD, r#"^(?:(?:פס['׳]|פסוק|ד["״'׳]+א|דבר אחר|ו?על דרך ה?(?:פשט|מדרש|שכל|קבלה)|מלבי"ם)[\s.,:]+|(?:\[[^\]]*|[א-ת]{1,4})\]\s*)+"#).replace(t, "").into_owned();
    // words of the commentary's own that say the verse's words come now: וטעם … , ומלת …
    let own = re(&TELLS, r#"^ו?(?:(?:טעם|מלת|מילת|ביאור|פי(?:רוש|['׳])|אמרו|אומרו|מאמר)\s+|(אמר|נאמר|מה ש(?:אמר|נאמר|כתוב)|מ["״]ש)\s+|(?:השאלה|הספק)\s+\S+\s+(?:הוא\s+)?ב(אומרו|אמרו|מה שאמר)\s+)+"#);
    let (t, told) = match own.captures(&t) {
        // (one word alone is believed only after a word that surely tells of a word)
        Some(m) if m.get(0).is_some_and(|x| x.end() < t.len()) => (t[m[0].len()..].to_string(), Some(if m.get(1).or(m.get(2)).is_some() { 2 } else { 1 })),
        _ => (t, None),
    };
    // words in quotes at its head: "והארץ היתה" –
    let mut it = t.char_indices();
    if let Some((_, q)) = it.next().filter(|(_, c)| is_quote(*c)) {
        let from = q.len_utf8();
        let end = t[from..].char_indices().find(|&(i, c)| is_quote(c) && !matches!(c, '\'' | '׳') && !t[from + i + c.len_utf8()..].chars().next().is_some_and(|n| ('א'..='ת').contains(&n)));
        if let Some((e, _)) = end.filter(|(e, _)| *e < 400) {
            let runs = runs_of(&t[from..from + e]);
            if !runs.is_empty() {
                out.push(Opening { runs, kind: if told.is_some() { Kind::Told } else { Kind::Marked } });
                return out;
            }
        }
    }
    let cut = re(&CUT, r"[.:;,–—(\[]| -|- ").find(&t).map_or(t.len(), |m| m.start());
    let runs = runs_of(&t[..cut]);
    let n: usize = runs.iter().flatten().map(|p| p.len()).sum();
    if (1..=12).contains(&n) {
        out.push(Opening { runs, kind: Kind::Plain });
    }
    out.extend(began(&t[..t.find(['.', ':', ';', '(', '[']).unwrap_or(t.len())], told.unwrap_or(3)));
    out
}

/// Does a passage that names no word of its verse go on with the one before it? Not when a few words and a stop open
/// it as a passage of its own (words of another reading, or of another verse), nor a list of questions on the chapter.
pub(crate) fn goes_on(html: &str) -> bool {
    static JOINS: OnceLock<Regex> = OnceLock::new();
    let t = plain(&body(html));
    let t = t.trim_start_matches(|c: char| !('א'..='ת').contains(&c));
    let head = &t[..t.find(['.', ':']).unwrap_or(t.len())];
    let joins = re(&JOINS, r#"^(?:ו|או |עוד |גם |אבל |אמנם |אולם |אך |אלא |לכן |לפי |על כן |כלומר |דבר אחר|ד["״]א|ר['׳] |רבי |אמר |תניא|שאל)"#);
    !["השאלה", "הספק", "שאלות"].iter().any(|w| t.starts_with(w)) && (letters(head).len() > 6 || joins.is_match(t))
}

/// A passage, or a part of one: a line of a commentary may hold several passages one after another, each opened by
/// its words in bold and a dash (<b>תהו</b> <b>ובהו</b> - …).
struct Part {
    html: String,
    /// for a part after the first: the bold words of the line before it, which is where the window finds it
    bold: Option<usize>,
}
fn parts_of(html: &str) -> Vec<Part> {
    static RUN: OnceLock<Regex> = OnceLock::new();
    static NOTE: OnceLock<Regex> = OnceLock::new();
    let h = re(&NOTE, r#"(?s)<i class="footnote">.*?</i>|<sup.*?</sup>"#).replace_all(html, "").into_owned();
    // (a bold word with a stop ends what is before it: קראו <b>אור.</b> <b>ויהי אור</b> - …)
    let run = re(&RUN, r"(?:<b>(?:[^<.:]|\.\.\.)*</b>[\s־]*)*<b>[^<]*</b>\s*(?:וגו['׳]|וכו['׳]|\.\.\.|…)?\s*[-–—―]\s");
    let cuts = run.find_iter(&h).map(|m| m.start()).filter(|&at| !letters(&plain(&h[..at])).is_empty());
    let cuts: Vec<usize> = std::iter::once(0).chain(cuts).chain([h.len()]).collect();
    let part = |w: &[usize]| Part { html: h[w[0]..w[1]].to_string(), bold: (w[0] > 0).then(|| h[..w[0]].matches("<b>").count()) };
    cuts.windows(2).map(part).collect()
}

fn began(s: &str, least: usize) -> Option<Opening> {
    let mut d = letters(s);
    d.truncate(30);
    (d.len() >= least).then(|| Opening { runs: vec![vec![d]], kind: Kind::Began(least) })
}
/// The words of the line that a passage begins with, as many as stand together.
fn began_places(d: &[Tok], b: &[String], least: usize) -> Vec<Place> {
    let mut out: Vec<Place> = vec![];
    for s in 0..b.len() {
        let (mut i, mut score, mut got) = (s, 0, 0);
        for t in d {
            let Some((v, len)) = (i < b.len()).then(|| word_at(t, b, i)).flatten().filter(|x| x.0 >= 3) else { break };
            (i, score, got) = (i + len, score + v, got + 1);
        }
        let alone = got == 1 && (d[0].t.chars().count() < 3 || [&d[0].t, &b[s]].iter().any(|w| COMMON.contains(&w.as_str())));
        if got >= least && !alone {
            out.push(Place { s, e: i - 1, score, got, of: got });
        }
    }
    best_of(&mut out);
    out
}

// ---------------------------------------------------------------- the opening among the words of the line

/// Where an opening may stand: its words' run, and how good it is.
#[derive(Clone, Debug)]
pub(crate) struct Place {
    pub(crate) s: usize,
    pub(crate) e: usize,
    /// points of the words found
    pub(crate) score: i32,
    /// words of the opening found, of `of`
    pub(crate) got: usize,
    pub(crate) of: usize,
}

/// The best place for one run of words beginning at each word of the line.
fn places(d: &[Tok], b: &[String], from: usize) -> Vec<Place> {
    let (k, n) = (d.len(), b.len());
    let mut out: Vec<Place> = vec![];
    for s in from..n {
        // the first word found is d[0] or, when that one is another reading, d[1]
        let first = (0..k.min(2)).find(|&j| word_at(&d[j], b, s).is_some());
        let Some(j0) = first else { continue };
        let (mut j, mut i, mut score, mut got, mut e) = (j0, s, -2 * j0 as i32, 0, s);
        while j < k && i < n {
            if let Some((v, len)) = word_at(&d[j], b, i) {
                score += v;
                got += 1;
                e = i + len - 1;
                i += len;
                j += 1;
                continue;
            }
            // two words written here as one there
            if j + 1 < k && same(&format!("{}{}", d[j].t, d[j + 1].t), &b[i]) >= 4 {
                score += 7;
                got += 2;
                e = i;
                i += 1;
                j += 2;
                continue;
            }
            // a word of the verse left out (or the written form beside the read one), a word another, a word more
            let next = |j: usize, i: usize| j < k && i < n && word_at(&d[j], b, i).is_some_and(|x| x.0 >= 3);
            if next(j, i + 1) {
                score -= 1;
                i += 1;
            } else if next(j + 1, i + 1) {
                score -= 2;
                i += 1;
                j += 1;
            } else if next(j + 1, i) {
                score -= 2;
                j += 1;
            } else if next(j, i + 2) {
                score -= 2;
                i += 2;
            } else {
                break;
            }
        }
        score -= 2 * (k - j) as i32;
        if got > 0 {
            out.push(Place { s, e, score, got, of: k });
        }
    }
    out
}
pub(crate) fn word_at(d: &Tok, b: &[String], i: usize) -> Option<(i32, usize)> {
    let v = same(&d.t, &b[i]);
    if v > 0 {
        return Some((v, 1));
    }
    // one word written here as two there: פוטיפרע
    if i + 1 < b.len() && b[i].len() >= 4 && d.t.starts_with(&b[i]) && same(&d.t, &format!("{}{}", b[i], b[i + 1])) >= 4 {
        return Some((4, 2));
    }
    let n = d.t.chars().count();
    // a word cut by a geresh (ויאמ'), and an abbreviation of several words
    if d.abbr && n >= 2 && b[i].starts_with(&d.t) {
        return Some((3, 1));
    }
    if d.abbr && (2..=5).contains(&n) {
        for len in 2..=n.min(b.len() - i) {
            if stands_for(&d.t, &b[i..i + len]) {
                return Some((4, len));
            }
        }
    }
    None
}

/// Is this place sure enough to be shown?
fn sure(p: &Place, d: &[Tok], kind: Kind) -> bool {
    let long = |t: &Tok| t.t.chars().count() >= 2;
    match (kind, p.of) {
        (_, 1) => long(&d[0]) && p.score >= if kind == Kind::Plain { 4 } else { 3 },
        (Kind::Plain, _) => p.got == p.of && p.score >= 4 * p.of as i32 - 2,
        (Kind::Marked | Kind::Told, 2) => p.got == 2,
        (_, _) => p.got * 3 >= p.of * 2 && p.score >= 2 * p.of as i32,
    }
}

/// The places of each run of an opening on a line, in the runs' order; none when none is found.
fn runs_places(o: &Opening, b: &[String]) -> Vec<Vec<Place>> {
    if let Kind::Began(least) = o.kind {
        let p = began_places(&o.runs[0][0], b, least);
        return if p.is_empty() { vec![] } else { vec![p] };
    }
    let mut ps: Vec<Vec<Place>> = o.runs.iter().map(|r| run_places(r, o.kind, b)).collect();
    if o.kind == Kind::Plain && ps[0].is_empty() {
        return vec![];
    }
    ps.retain(|p| !p.is_empty());
    let [run] = o.runs.as_slice() else { return ps };
    if !ps.is_empty() || o.kind == Kind::Plain || run.len() != 1 {
        return ps;
    }
    let words = &run[0];
    // from … עד …
    if let Some(i) = words.iter().position(|t| t.t == "עד").filter(|&i| i > 0 && i + 1 < words.len()) {
        let p = run_places(&[words[..i].to_vec(), words[i + 1..].to_vec()], o.kind, b);
        if !p.is_empty() {
            return vec![p];
        }
    }
    // words of the line named one by one (קערות וכפות וקשוות): each of them there
    if (2..=8).contains(&words.len()) {
        let each: Vec<Vec<Place>> = words.iter().map(|t| run_places(&[vec![t.clone()]], o.kind, b)).collect();
        if each.iter().all(|p| p.len() == 1) {
            return each;
        }
    }
    vec![]
}

/// The places of a run of the opening, in the line's order: only those as good as the best of them.
fn run_places(parts: &[Vec<Tok>], kind: Kind, b: &[String]) -> Vec<Place> {
    let mut first: Vec<Place> = places(&parts[0], b, 0).into_iter().filter(|p| sure(p, &parts[0], kind)).collect();
    // a single word by its stem (מזבח for מזבחתם), when the line has one such word
    if let ([t], true) = (parts[0].as_slice(), first.is_empty() && kind == Kind::Marked && parts.len() == 1) {
        let d: Vec<char> = t.t.chars().collect();
        let stem = |w: &String| {
            let w: Vec<char> = w.chars().collect();
            d.len() >= 3 && (0..=2).any(|n| w.len() > n + d.len() && w[n..].starts_with(&d) && (n == 0 || tail_of(&w, &w[n..])))
        };
        let hit: Vec<usize> = (0..b.len()).filter(|&i| stem(&b[i])).collect();
        if let [i] = hit.as_slice() {
            return vec![Place { s: *i, e: *i, score: 2, got: 1, of: 1 }];
        }
    }
    best_of(&mut first);
    // the words after וגו': on to them, when they are found further in the line
    for part in &parts[1..] {
        for p in &mut first {
            let next = places(part, b, p.e + 1).into_iter().filter(|q| sure(q, part, kind)).min_by_key(|q| (-q.score, q.s));
            if let Some(q) = next {
                p.e = q.e;
                p.score += q.score;
            }
        }
        best_of(&mut first);
    }
    first
}
fn best_of(v: &mut Vec<Place>) {
    let best = v.iter().map(|p| p.score).max().unwrap_or(0);
    v.retain(|p| p.score == best);
}

/// Words found: the line's number in `lines` of `of_lines`, the first word there and the last.
type Run = (usize, usize, usize);

/// The opening of a passage that is not on its own line: on two lines together, or on another line of the same
/// chapter — there only when every word is found, and at one place alone.
fn elsewhere(o: &Opening, lines: &[Vec<String>], own: usize) -> Vec<Run> {
    let parts = &o.runs[0];
    if let Kind::Began(_) = o.kind {
        // three words together at least, and nowhere else as many
        let mut hit: Vec<(usize, Place)> = vec![];
        for (i, l) in lines.iter().enumerate().filter(|(i, _)| *i != own) {
            hit.extend(began_places(&parts[0], l, 3).into_iter().map(|p| (i, p)));
        }
        let best = hit.iter().map(|h| h.1.got).max().unwrap_or(0);
        hit.retain(|h| h.1.got == best);
        return match hit.as_slice() {
            [(i, p)] => vec![(*i, p.s, p.e)],
            _ => vec![],
        };
    }
    for first in [Some(own), own.checked_sub(1)].into_iter().flatten().filter(|&i| i + 1 < lines.len()) {
        let (x, y) = (&lines[first], &lines[first + 1]);
        let both: Vec<String> = x.iter().chain(y).cloned().collect();
        let p: Vec<Place> = run_places(parts, o.kind, &both).into_iter().filter(|p| p.s < x.len() && p.e >= x.len()).collect();
        if let [p] = p.as_slice() {
            return vec![(first, p.s, x.len() - 1), (first + 1, 0, p.e - x.len())];
        }
    }
    let words = parts[0].len();
    let long: usize = parts[0].iter().map(|t| t.t.chars().count()).sum();
    // (words that nothing marks as the verse's are believed only when there are enough of them)
    if (o.kind == Kind::Plain && (words < 2 || long < 8)) || (words == 1 && long < 4) {
        return vec![];
    }
    let mut hit: Vec<(usize, Place)> = vec![];
    for (i, l) in lines.iter().enumerate().filter(|(i, _)| *i != own) {
        hit.extend(run_places(parts, o.kind, l).into_iter().filter(|p| p.got == p.of && p.score >= 4 * p.of as i32 - 1).map(|p| (i, p)));
    }
    match hit.as_slice() {
        [(i, p)] => vec![(*i, p.s, p.e)],
        _ => vec![],
    }
}

/// The words each passage on one line (`lines[own]`) speaks of. `rows`: the passages placed on the line, in the
/// book's order; `lines`: the words of its chapter. A passage with no opening of its own goes on with the one before.
/// A part inside a passage is one only when all its opening words are there, on this line.
fn of_line(rows: &[Part], lines: &[Vec<String>], own: usize) -> Vec<Vec<Run>> {
    let b = &lines[own];
    let mut out: Vec<Vec<Run>> = vec![vec![]; rows.len()];
    // the runs that may stand at several places: (row, places)
    let mut at: Vec<(usize, Vec<Place>)> = vec![];
    let mut on = vec![false; rows.len()];
    for (i, r) in rows.iter().enumerate() {
        let os = openings(&r.html);
        if r.bold.is_some() {
            let ps = os.first().map(|o| runs_places(o, b)).unwrap_or_default();
            if !ps.is_empty() && ps.iter().flatten().all(|p| p.got == p.of && p.score >= 3 * p.of as i32) {
                at.extend(ps.into_iter().map(|p| (i, p)));
            }
            continue;
        }
        if let Some(ps) = os.iter().map(|o| runs_places(o, b)).find(|ps| !ps.is_empty()) {
            at.extend(ps.into_iter().map(|p| (i, p)));
            continue;
        }
        out[i] = os.iter().map(|o| elsewhere(o, lines, own)).find(|r| !r.is_empty()).unwrap_or_default();
        // no words of its own: it goes on with the one before it
        on[i] = out[i].is_empty() && os.first().is_none_or(|o| o.kind != Kind::Marked) && goes_on(&r.html);
    }
    for ((i, ps), j) in at.iter().zip(in_order(&at)) {
        out[*i].push((own, ps[j].s, ps[j].e));
    }
    for i in 0..rows.len() {
        out[i].sort_unstable();
        out[i].dedup();
        if let (true, Some(p)) = (on[i], (0..i).rev().find(|&p| rows[p].bold.is_none() || !out[p].is_empty())) {
            out[i] = out[p].clone();
        }
    }
    out
}

/// Where the same words stand twice in the line the passages' own order chooses: a commentary goes on along the
/// verse, so the choice with the fewest steps back, and then the earliest words. For each of `at` (the passage and its
/// places) the number of the place chosen.
pub(crate) fn in_order(at: &[(usize, Vec<Place>)]) -> Vec<usize> {
    let mut cost: Vec<Vec<(i64, usize)>> = vec![];
    for (n, (r, ps)) in at.iter().enumerate() {
        let row = ps
            .iter()
            .map(|p| {
                let here = p.s as i64;
                let prev = n.checked_sub(1).map(|m| at[m].1.iter().zip(&cost[m]).enumerate());
                let step = |q: &Place| match p.s.cmp(&q.s) {
                    std::cmp::Ordering::Less => 1000,
                    // the very words again in the next passage are the next place of them (ילמדון, ילמדון)
                    std::cmp::Ordering::Equal if p.e == q.e && at[n - 1].0 != *r => 500,
                    _ => 0,
                };
                prev.and_then(|v| v.map(|(j, (q, c))| (c.0 + here + step(q), j)).min()).unwrap_or((here, 0))
            })
            .collect();
        cost.push(row);
    }
    let mut out = vec![0; at.len()];
    if let Some(last) = cost.last() {
        let mut j = (0..last.len()).min_by_key(|&j| last[j].0).unwrap_or(0);
        for n in (0..at.len()).rev() {
            out[n] = j;
            j = cost[n][j].1;
        }
    }
    out
}

// ---------------------------------------------------------------- the command

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WordLine"))]
pub(crate) struct LineIn {
    /// the entry's number in its book
    pub(crate) i: usize,
    pub(crate) html: String,
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WordLinksBook"))]
pub(crate) struct BookIn {
    /// its title: a targum that goes word for word is known by it
    pub(crate) title: String,
    /// what it says on the line, in its order
    pub(crate) rows: Vec<RowIn>,
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WordRow"))]
pub(crate) struct RowIn {
    /// the entry's number in its book
    pub(crate) i: usize,
    pub(crate) html: String,
    /// the first and the last line of the base text it is placed on, when they are several (a passage on verses א–ג)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub(crate) on: Option<(usize, usize)>,
}
/// `word_links`: the words of a line of the base text (a verse) that each passage written on it speaks of.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WordLinksArgs"))]
pub(crate) struct Args {
    /// the lines of the chapter: an opening may go over two verses, or be of another verse
    lines: Vec<LineIn>,
    /// the line spoken of, by its number (`i`)
    at: usize,
    books: Vec<BookIn>,
}

/// Words `s`–`e` of line `i` of the base text, spoken of by the entry `c` of a commentary.
#[derive(Serialize, PartialEq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct WordLink {
    pub(crate) c: usize,
    pub(crate) i: usize,
    pub(crate) s: usize,
    pub(crate) e: usize,
    /// the very word there that translates them (a targum)
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub(crate) own: Option<usize>,
    /// a passage that is only a part of the entry: the number of its bold words (`<b>`) it begins at, and the
    /// one the next passage begins at (none = to the entry's end)
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub(crate) part: Option<(usize, Option<usize>)>,
}
/// The words of a line, by which the window finds them in what it drew.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct LineWords {
    pub(crate) i: usize,
    pub(crate) words: Vec<String>,
}
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct BookWords {
    pub(crate) links: Vec<WordLink>,
    /// a targum's lines
    pub(crate) words: Vec<LineWords>,
}
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct WordLinks {
    /// the lines of the base text that are spoken of
    pub(crate) lines: Vec<LineWords>,
    /// for each of `books`
    pub(crate) books: Vec<BookWords>,
}

type Within = Option<(usize, Option<usize>)>;

/// The words that each of `rows`, placed on the lines `from`–`to` together, speaks of, and in which part of it.
fn on_lines(rows: &[RowIn], lines: &[Vec<String>], (from, to): (usize, usize)) -> Vec<Vec<(Run, Within)>> {
    // several lines are looked in as one
    let mut all = lines[..from].to_vec();
    all.push(lines[from..=to].concat());
    all.extend_from_slice(&lines[to + 1..]);
    let parts: Vec<Vec<Part>> = rows.iter().map(|r| parts_of(&r.html)).collect();
    let counts: Vec<usize> = parts.iter().map(|p| p.len()).collect();
    let parts: Vec<Part> = parts.into_iter().flatten().collect();
    let mut found = of_line(&parts, &all, from).into_iter().zip(&parts);
    counts
        .into_iter()
        .map(|n| {
            // a part whose words were not found is no passage of its own: the one before it goes on over it
            let mine: Vec<(Vec<Run>, &Part)> = found.by_ref().take(n).filter(|(f, p)| p.bold.is_none() || !f.is_empty()).collect();
            let mut out = vec![];
            for (k, (runs, p)) in mine.iter().enumerate() {
                let next = mine.get(k + 1).and_then(|x| x.1.bold);
                let part = (mine.len() > 1).then_some((p.bold.unwrap_or(0), next));
                out.extend(runs.iter().flat_map(|r| back(*r, lines, from, to)).map(|r| (r, part)));
            }
            out
        })
        .collect()
}
/// A run found where the lines `from`–`to` are one, as the runs of the lines themselves.
fn back((l, s, e): Run, lines: &[Vec<String>], from: usize, to: usize) -> Vec<Run> {
    if l != from {
        return vec![(if l > from { l + to - from } else { l }, s, e)];
    }
    let mut out = vec![];
    let mut at = 0;
    for (i, line) in lines.iter().enumerate().take(to + 1).skip(from) {
        let end = at + line.len();
        if s < end && e >= at {
            out.push((i, s.max(at) - at, e.min(end - 1) - at));
        }
        at = end;
    }
    out
}

pub(crate) fn word_links(_: &Path, a: Args) -> Result<WordLinks> {
    let lines: Vec<Vec<String>> = a.lines.iter().map(|l| base_words(&l.html)).collect();
    let own = a.lines.iter().position(|l| l.i == a.at).ok_or_else(|| anyhow!("השורה אינה בין השורות"))?;
    // (with a hundred commentaries open: a book for each thread)
    let one = |b: &BookIn| {
        let mut used = vec![];
        let mut out = BookWords { links: vec![], words: vec![] };
        if let Some(of) = crate::wordtargum::word_for_word(&b.title) {
            let words: Vec<Vec<String>> = b.rows.iter().map(|r| base_words(&r.html)).collect();
            // (Rav Saadia's lines each stand against the whole verse: his own words, and a translation of them)
            let each = if of == crate::wordtargum::Targum::Rasag { 1 } else { words.len().max(1) };
            for (n, some) in words.chunks(each).enumerate() {
                let places: Vec<(usize, usize)> = some.iter().enumerate().flat_map(|(r, w)| (0..w.len()).map(move |x| (n * each + r, x))).collect();
                for (x, y) in crate::wordtargum::align(&lines[own], &some.concat(), of) {
                    let (r, w) = places[y];
                    out.links.push(WordLink { c: b.rows[r].i, i: a.at, s: x, e: x, own: Some(w), part: None });
                }
            }
            out.words = b.rows.iter().zip(words).map(|(r, words)| LineWords { i: r.i, words }).collect();
        } else {
            // the passages that stand on the same lines together, as their order helps to place them
            let pos = |i: usize| a.lines.iter().position(|l| l.i == i);
            let span = |r: &RowIn| r.on.and_then(|(x, y)| Some((pos(x)?, pos(y)?))).filter(|(x, y)| (*x..=*y).contains(&own)).unwrap_or((own, own));
            for same in b.rows.chunk_by(|x, y| span(x) == span(y)) {
                for (r, links) in same.iter().zip(on_lines(same, &lines, span(&same[0]))) {
                    for ((l, s, e), part) in links {
                        used.push(l);
                        out.links.push(WordLink { c: r.i, i: a.lines[l].i, s, e, own: None, part });
                    }
                }
            }
        }
        (used, out)
    };
    let found: Vec<(Vec<usize>, BookWords)> = match a.books.len() {
        0..=3 => a.books.iter().map(one).collect(),
        _ => crate::corpus::search_pool().install(|| a.books.par_iter().map(one).collect()),
    };
    let (used, books): (Vec<_>, Vec<_>) = found.into_iter().unzip();
    let used: std::collections::BTreeSet<usize> = std::iter::once(own).chain(used.into_iter().flatten()).collect();
    let lines = used.into_iter().map(|l| LineWords { i: a.lines[l].i, words: lines[l].clone() }).collect();
    Ok(WordLinks { lines, books })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The links of one commentary: "entry: words of the verse", a part of the entry with where it begins.
    fn links(verses: &[&str], at: usize, title: &str, rows: &[(&str, Option<(usize, usize)>)]) -> Vec<String> {
        let lines = verses.iter().enumerate().map(|(i, h)| LineIn { i, html: h.to_string() }).collect();
        let rows = rows.iter().enumerate().map(|(i, (h, on))| RowIn { i, html: h.to_string(), on: *on }).collect();
        let r = word_links(Path::new(""), Args { lines, at, books: vec![BookIn { title: title.into(), rows }] }).unwrap();
        let words = |i: usize| &r.lines.iter().find(|l| l.i == i).unwrap().words;
        let part = |l: &WordLink| l.part.map_or(String::new(), |(a, b)| format!("[{a}-{}]", b.map_or(String::new(), |b| b.to_string())));
        r.books[0].links.iter().map(|l| format!("{}{}: {}", l.c, part(l), words(l.i)[l.s..=l.e].join(" "))).collect()
    }
    const V2: &str = "(ב) וְהָאָ֗רֶץ הָיְתָ֥ה תֹ֙הוּ֙ וָבֹ֔הוּ וְחֹ֖שֶׁךְ עַל־פְּנֵ֣י תְה֑וֹם וְר֣וּחַ אֱלֹהִ֔ים מְרַחֶ֖פֶת עַל־פְּנֵ֥י הַמָּֽיִם׃ {ס}";
    const V3: &str = "(ג) וַיֹּ֥אמֶר אֱלֹהִ֖ים יְהִ֣י א֑וֹר וַֽיְהִי־אֽוֹר׃";

    #[test]
    fn a_passage_leads_to_its_opening_words() {
        let rows = [("<b>תהו ובהו.</b> דברי הפירוש", None), ("<b>על פני המים.</b> עוד דברים", None), ("ורוח אלקים מרחפת – ופירושו", None)];
        // (on פני, which is in the verse twice, the words after it say where)
        assert_eq!(links(&[V2], 0, "פירוש", &rows), ["0: תהו ובהו", "1: על פני המים", "2: ורוח אלהים מרחפת"]);
        // words that are not in the verse, and a passage of the commentary's own words, are linked to nothing
        assert!(links(&[V2], 0, "פירוש", &[("<b>שלש אמות.</b> דברים", None)]).is_empty());
    }
    #[test]
    fn a_passage_goes_on_with_the_one_before_and_over_two_verses() {
        assert_eq!(links(&[V2], 0, "פירוש", &[("<b>תהום.</b> דברים", None), ("ויש שפירשו בדרך אחרת לגמרי", None)]), ["0: תהום", "1: תהום"]);
        assert_eq!(links(&[V2, V3], 0, "פירוש", &[("<b>המים ויאמר אלהים.</b> סמוכים", None)]), ["0: המים", "0: ויאמר אלהים"]);
    }
    #[test]
    fn what_comes_before_the_words_of_the_verse() {
        let one = |row: &str| links(&[V2], 0, "פירוש", &[(row, None)]);
        assert_eq!(one("<small>[לג]</small> <b>תהו ובהו</b>. דברי הפירוש"), ["0: תהו ובהו"]);
        assert_eq!(one("[קכח] ורוח אלהים מרחפת, ר\"ל דברי הפירוש"), ["0: ורוח אלהים מרחפת"]);
        assert_eq!(one("<b>ועל</b> דרך המדרש, ״וחשך על פני תהום״ – דברי המדרש"), ["0: וחשך על פני תהום"]);
        assert_eq!(one("וטעם מרחפת כאשר יעשה הנשר"), ["0: מרחפת"]);
        // a list of questions on the chapter, and a passage on words that are not here, are not of the one before
        for row in ["השאלה הב' למה לא נזכרה בריאת המלאכים בכל המעשה הזה", "שלש אמות. דברי הפירוש"] {
            assert_eq!(links(&[V2], 0, "פירוש", &[("<b>תהום.</b> דברים", None), (row, None)]), ["0: תהום"]);
        }
    }
    #[test]
    fn the_same_words_twice_go_in_the_order_of_the_passages() {
        let rows = [("<b>אור.</b> הראשון", None), ("<b>אור.</b> השני", None)];
        let r = word_links(
            Path::new(""),
            Args { lines: vec![LineIn { i: 7, html: V3.into() }], at: 7, books: vec![BookIn { title: "פירוש".into(), rows: rows.iter().enumerate().map(|(i, (h, on))| RowIn { i, html: h.to_string(), on: *on }).collect() }] },
        );
        assert_eq!(r.unwrap().books[0].links.iter().map(|l| (l.c, l.s)).collect::<Vec<_>>(), [(0, 3), (1, 5)]);
    }
    #[test]
    fn several_passages_in_one_line_on_several_verses() {
        // as the editions of כתאב אלתאג' are: every word of the verse bold, a passage opened by them and a dash
        let row = "<b>והארץ</b> <b>היתה</b> - ראשון, וכן <b>תהו</b> בסוף הדברים. <b>מרחפת</b> - שני. <b>אבגד</b> - אינו בפסוק. <b>יהי</b> <b>אור</b> - שלישי";
        let want = ["0[0-3]: והארץ היתה", "0[3-5]: מרחפת", "0[5-]: יהי אור"];
        assert_eq!(links(&[V2, V3], 0, "פירוש", &[(row, Some((0, 1)))]), want);
        assert_eq!(links(&[V2, V3], 1, "פירוש", &[(row, Some((0, 1)))]), want);
    }
    #[test]
    fn a_targum_word_for_word() {
        let r = word_links(
            Path::new(""),
            Args {
                lines: vec![LineIn { i: 0, html: V3.into() }], at: 0, books: vec![BookIn { title: "תרגום אונקלוס על בראשית".into(), rows: vec![RowIn { i: 4, html: "וַאֲמַר יְיָ יְהֵי נְהוֹרָא וַהֲוָה נְהוֹרָא:".into(), on: None }] }]
            },
        )
        .unwrap();
        let b = &r.books[0];
        let pairs: Vec<String> = b.links.iter().map(|l| format!("{}={}", r.lines[0].words[l.s], b.words[0].words[l.own.unwrap()])).collect();
        assert_eq!(pairs, ["ויאמר=ואמר", "אלהים=יי", "יהי=יהי", "אור=נהורא", "ויהי=והוה", "אור=נהורא"]);
    }
}
