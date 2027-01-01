//! The names books are called by, for the search in the list of books (`library::qk_find`; yedidya's order of Jan 1
//! 2027, after a user wrote that "רמב"ם" does not bring the book): a book is asked for by the name people call it —
//! רמב"ם, שו"ע או"ח, חומש, גמרא ברכות, ב"ק, מ"ב — and listed by its full one. What was typed is read here in other
//! wordings too (`readings`), each of them looked for in the books' own names: by a table of the names everybody uses
//! (`NAMES`), and a word written as an abbreviation by the abbreviations dictionary (`abbr.rs`) besides. And a place
//! written after a name (`place`): רמב"ם תשובה ג, ב"ק ב., שו"ע או"ח סי' א ס"ב.

use crate::hebnum::norm;

/// A word of what was typed.
#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    /// as `norm` leaves it
    pub t: String,
    pub how: How,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum How {
    /// the beginning of a word, as a word still typed is
    Open,
    /// the letters of an abbreviation (a mark inside them, ב"ק): a word of a name only when it is the whole of it
    Whole,
    /// a word cut short by a geresh (ירמ', יחז')
    Cut,
}

/// One wording of what was typed.
#[derive(Clone, Debug, PartialEq)]
pub struct Reading {
    pub words: Vec<Word>,
    /// how much below the words as typed a book found by it stands
    pub cost: f64,
    /// it may bring a base text before all the others (a doubtful reading of an abbreviation may not)
    pub sure: bool,
}

impl Reading {
    pub fn text(&self) -> String {
        self.words.iter().map(|w| w.t.as_str()).collect::<Vec<_>>().join(" ")
    }
}
impl Word {
    /// The word of a name this word is (`true`: the whole of it, not its beginning).
    pub fn is(&self, w: &str) -> Option<bool> {
        if w == self.t {
            return Some(true);
        }
        match self.how {
            // "הרמב"ם" in a name, for רמב"ם
            How::Whole => w.strip_prefix(['ה', 'ו', 'ב', 'ל', 'מ', 'ש', 'כ']).filter(|r| *r == self.t).map(|_| true),
            _ => w.starts_with(&self.t).then_some(false).or_else(|| (w.strip_prefix('ו') == Some(self.t.as_str())).then_some(true)),
        }
    }
}

/// When a name of the table is read so though it has no mark of an abbreviation.
#[derive(Clone, Copy, PartialEq)]
enum Bare {
    /// it is no beginning of another name, or a word of its own: always
    Yes,
    /// its letters begin other names (במ — במדבר): only with its mark, or when another word follows it
    Done,
}
use Bare::{Done, Yes};

/// The names everybody calls a book by → its name in the library; `&[""]` = a word that only says what kind of
/// book it is (מסכת ברכות, חומש בראשית), left out when a name follows.
#[rustfmt::skip] // a table laid out by hand
const NAMES: &[(&str, Bare, &[&str])] = &[
    // the codes, and their parts
    ("רמב\"ם", Yes, &["משנה תורה"]), ("הרמב\"ם", Yes, &["משנה תורה"]),
    ("יד החזקה", Yes, &["משנה תורה"]), ("היד החזקה", Yes, &["משנה תורה"]),
    ("שו\"ע", Yes, &["שולחן ערוך"]), ("השו\"ע", Yes, &["שולחן ערוך"]), ("ש\"ע", Done, &["שולחן ערוך"]),
    ("שלחן", Yes, &["שולחן"]), ("השלחן", Yes, &["השולחן"]),
    ("הטור", Yes, &["ארבעה טורים"]), ("טור", Yes, &["ארבעה טורים"]), ("טורים", Yes, &["ארבעה טורים"]),
    ("או\"ח", Yes, &["אורח חיים"]), ("א\"ח", Done, &["אורח חיים"]),
    ("יו\"ד", Yes, &["יורה דעה"]), ("י\"ד", Done, &["יורה דעה"]),
    ("אה\"ע", Yes, &["אבן העזר"]), ("אהע\"ז", Yes, &["אבן העזר"]), ("אבה\"ע", Yes, &["אבן העזר"]),
    ("חו\"מ", Done, &["חושן משפט"]), ("ח\"מ", Done, &["חושן משפט"]),
    ("הל'", Done, &["הלכות"]), ("הלכ'", Done, &["הלכות"]), ("ה'", Done, &["הלכות"]),
    // the Bible
    ("תנ\"ך", Yes, &["מקרא"]), ("חומש", Yes, &["תורה", ""]), ("חומשים", Yes, &["תורה"]),
    ("נ\"ך", Done, &["נביאים", "כתובים"]), ("ספר", Done, &[""]),
    ("מגילת", Done, &[""]),
    ("שמו\"א", Done, &["שמואל א"]), ("ש\"א", Done, &["שמואל א"]), ("שמו\"ב", Done, &["שמואל ב"]), ("ש\"ב", Done, &["שמואל ב"]),
    ("מל\"א", Done, &["מלכים א"]), ("מל\"ב", Done, &["מלכים ב"]),
    ("דה\"א", Yes, &["דברי הימים א"]), ("דהי\"א", Yes, &["דברי הימים א"]), ("דבהי\"א", Yes, &["דברי הימים א"]),
    ("דה\"ב", Yes, &["דברי הימים ב"]), ("דהי\"ב", Yes, &["דברי הימים ב"]), ("דבהי\"ב", Yes, &["דברי הימים ב"]),
    ("שיה\"ש", Yes, &["שיר השירים"]),
    // the Mishna and the Talmud
    ("משניות", Yes, &["משנה"]), ("המשנה", Yes, &["משנה"]),
    ("ש\"ס", Yes, &["תלמוד בבלי"]), ("בבלי", Yes, &["תלמוד בבלי", ""]),
    ("גמרא", Yes, &["תלמוד בבלי", ""]), ("גמ'", Done, &["תלמוד בבלי", ""]), ("תלמוד", Done, &["תלמוד בבלי"]),
    ("תלמוד בבלי", Yes, &[""]),
    ("פרקי אבות", Yes, &["משנה אבות"]),
    ("מסכת", Yes, &[""]), ("מס'", Done, &[""]), ("מסכ'", Done, &[""]),
    ("ב\"ק", Done, &["בבא קמא"]), ("ב\"מ", Done, &["בבא מציעא"]), ("ב\"ב", Done, &["בבא בתרא"]),
    ("ר\"ה", Done, &["ראש השנה"]), ("ע\"ז", Done, &["עבודה זרה"]), ("עבו\"ז", Yes, &["עבודה זרה"]),
    ("מו\"ק", Done, &["מועד קטן"]), ("מ\"ק", Done, &["מועד קטן"]), ("סנה'", Yes, &["סנהדרין"]),
    ("תוס'", Done, &["תוספות"]), ("תו\"ס", Done, &["תוספות"]),
    // those the abbreviations dictionary does not read surely as the book
    ("מ\"ב", Done, &["משנה ברורה"]), ("משנ\"ב", Yes, &["משנה ברורה"]), ("ביה\"ל", Done, &["ביאור הלכה"]), ("באה\"ל", Done, &["ביאור הלכה"]),
    ("ערוה\"ש", Yes, &["ערוך השולחן"]), ("קצוש\"ע", Yes, &["קיצור שולחן ערוך"]), ("קיצוש\"ע", Yes, &["קיצור שולחן ערוך"]),
    ("ב\"י", Done, &["בית יוסף"]), ("ב\"ח", Done, &["בית חדש", "ב\"ח"]), ("ד\"מ", Done, &["דרכי משה"]), ("כס\"מ", Done, &["כסף משנה"]),
    ("אג\"מ", Done, &["אגרות משה"]), ("אגרו\"מ", Done, &["אגרות משה"]),
    ("שטמ\"ק", Yes, &["שיטה מקובצת"]), ("סמ\"ג", Yes, &["ספר מצוות גדול"]), ("סמ\"ק", Yes, &["ספר מצוות קטן"]),
    ("של\"ה", Done, &["שני לוחות הברית"]),
    ("ב\"ר", Done, &["בראשית רבה"]), ("בר\"ר", Done, &["בראשית רבה"]), ("שמו\"ר", Done, &["שמות רבה"]), ("ויק\"ר", Yes, &["ויקרא רבה"]),
    ("במד\"ר", Done, &["במדבר רבה"]), ("דב\"ר", Done, &["דברים רבה"]),
    ("זוה\"ק", Yes, &["זוהר"]), ("זוהר הקדוש", Yes, &["זוהר"]),
];

/// The words typed, each with what its marks say of it.
fn words(q: &str) -> Vec<(String, Word)> {
    let plain: String = q
        .chars()
        .map(|c| match c {
            '״' | '”' | '“' | '„' => '"',
            '׳' | '’' | '‘' | '`' => '\'',
            ',' => ' ',
            c => c,
        })
        .collect();
    let plain = plain.replace("''", "\"");
    let mut out = vec![];
    for w in plain.split_whitespace() {
        let n = norm(w);
        let marked = crate::abbr::is_abbr(w);
        let how = match (marked, w.ends_with('\'')) {
            _ if n.contains(' ') => How::Open,
            (true, false) => How::Whole,
            (true, true) => How::Cut,
            _ => How::Open,
        };
        out.extend(n.split(' ').filter(|x| !x.is_empty()).map(|t| (w.to_string(), Word { t: t.to_string(), how })));
    }
    out
}
fn plain(s: &str) -> Vec<Word> {
    norm(s).split(' ').filter(|w| !w.is_empty()).map(|t| Word { t: t.to_string(), how: How::Open }).collect()
}

struct Name {
    from: Vec<String>,
    bare: Bare,
    to: Vec<Vec<Word>>,
}
fn names() -> &'static [Name] {
    static N: std::sync::OnceLock<Vec<Name>> = std::sync::OnceLock::new();
    N.get_or_init(|| NAMES.iter().map(|(f, bare, to)| Name { from: norm(f).split(' ').map(str::to_string).collect(), bare: *bare, to: to.iter().map(|t| plain(t)).collect() }).collect())
}

/// How many wordings of what was typed are looked for at most.
const MOST: usize = 10;

/// The wordings of what was typed, as it is first.
pub fn readings(q: &str) -> Vec<Reading> {
    let ws = words(q);
    // (each with how many of its short names are still as they were typed)
    let mut out: Vec<(usize, Reading)> = vec![(0, Reading { words: vec![], cost: 0.0, sure: true })];
    let mut i = 0;
    while i < ws.len() {
        let last = |len: usize| i + len == ws.len();
        // the longest name of the table that stands here
        let hit = names().iter().filter(|n| ws.len() >= i + n.from.len() && n.from.iter().zip(&ws[i..]).all(|(a, b)| *a == b.1.t)).filter(|n| n.bare == Yes || !last(n.from.len()) || ws[i].1.how != How::Open).max_by_key(|n| n.from.len());
        let len = hit.map_or(1, |n| n.from.len());
        let here: Vec<Word> = ws[i..i + len].iter().map(|w| w.1.clone()).collect();
        let mut ways: Vec<(Vec<Word>, f64, bool)> = vec![(here, 0.0, true)];
        if let Some(n) = hit {
            // (a word that is only the kind of the book says nothing alone)
            let alone = ws.len() == len;
            ways.extend(n.to.iter().filter(|t| !(alone && t.is_empty())).enumerate().map(|(k, t)| (t.clone(), 1.0 + k as f64, true)));
        } else if ws[i].1.how == How::Whole {
            if let Some((_, e)) = crate::abbr::lookup(&ws[i].0) {
                ways.extend(e.reads.iter().take(4).map(|(t, g)| (plain(t), [12.0, 12.0, 4.0, 2.0][(*g).min(3) as usize], *g >= 3)));
            }
        }
        let mut next: Vec<(usize, Reading)> = vec![];
        for (left, r) in &out {
            for (k, (w, cost, sure)) in ways.iter().enumerate() {
                let left = left + usize::from(k == 0 && ways.len() > 1);
                next.push((left, Reading { words: [r.words.as_slice(), w].concat(), cost: r.cost + cost, sure: r.sure && *sure }));
            }
        }
        // as it was typed always stays; then the wordings with the fewest short names left unread
        next[1..].sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cost.total_cmp(&b.1.cost)));
        next.truncate(MOST);
        out = next;
        i += len;
    }
    // the letters of an abbreviation are the beginning of other words too (רא"ש of ראש השנה, תוס' of תוספתא)
    out[0].1.sure = ws.iter().all(|w| w.1.how == How::Open || (w.1.how == How::Cut && !names().iter().any(|n| n.from.len() == 1 && n.from[0] == w.1.t)));
    let mut seen = std::collections::HashSet::new();
    out.into_iter().map(|r| r.1).filter(|r| !r.words.is_empty() && seen.insert(r.text())).collect()
}

/// A place written after a book's name: how many of the words are the name, and its numbers ("א" … or digits; a
/// daf's side is "." or ":" after its number), each way of dividing the words, the longest name first.
pub fn places(q: &str) -> Vec<(String, Vec<String>)> {
    let r = crate::ai::place::read(q);
    // a word is a number only when a number is written so: "ברא", "שבת" are words
    let number = |w: &str| {
        let w: String = w.chars().filter(|c| !matches!(c, '"' | '\'' | '.' | ':')).collect();
        w.parse::<u32>().is_ok() || crate::hebnum::gem(&w).is_some_and(|g| crate::hebnum::heb(g as i64).replace(['"', '\''], "") == w)
    };
    let mut out: Vec<(String, Vec<String>)> = vec![];
    for (at, nums) in r.ways.iter().rev() {
        if nums.is_empty() || *at == 0 {
            continue;
        }
        // (the letters after a name's words: each of them a number, a word of numbering, or both in one: פ"ג)
        if !r.words[*at..].iter().all(|w| number(w) || w.contains('-') || crate::ai::place::says_number(w)) {
            break;
        }
        let mut v = vec![];
        for n in nums {
            v.push(crate::hebnum::heb(n.n));
            match n.side {
                Some(1) => v.push(".".into()),
                Some(_) => v.push(":".into()),
                None => {}
            }
        }
        out.push((r.words[..*at].join(" "), v));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn texts(q: &str) -> Vec<String> {
        readings(q).iter().map(Reading::text).collect()
    }
    #[test]
    fn what_was_typed_is_read_in_the_names_of_the_books_too() {
        for (q, want) in [("רמב\"ם שבת", "משנה תורה שבת"), ("שו\"ע או\"ח", "שולחן ערוך אורח חיים"), ("מס' ב\"ב", "בבא בתרא"), ("חומש ויקרא", "ויקרא"), ("רש\"י ב\"מ", "רשי בבא מציעא")]
        {
            assert!(texts(q).iter().any(|t| *t == norm(want)), "{q}: {:?}", texts(q));
        }
        // as it was typed it is always the first, and a plain word has no other reading
        assert_eq!(texts("רמב\"ם")[0], norm("רמב\"ם"));
        assert_eq!(texts("בראשית"), ["בראשית"]);
        // a word still typed is not taken for the abbreviation of its letters
        assert_eq!(texts("במ"), [norm("במ")]);
        assert!(readings("").is_empty());
        assert!(readings("ב\"ק ב\"מ ב\"ב ר\"ה ע\"ז מו\"ק").len() <= MOST);
    }
    #[test]
    fn the_letters_of_an_abbreviation_are_a_whole_word() {
        let w = &readings("ר\"ה")[0].words[0];
        assert_eq!((w.is("רה"), w.is("הרה"), w.is("תמורה"), w.is("רהט")), (Some(true), Some(true), None, None));
    }
    #[test]
    fn a_place_is_numbers_after_a_name() {
        assert!(places("ברא").is_empty());
        assert!(places("שבת").is_empty());
        assert!(places("רמב\"ם").is_empty());
        let p = places("שמואל א ג");
        assert_eq!(p[0].0, "שמואל א");
    }
}
