//! What the search box does with the words before they are searched (the search plan, stage 2, Dec 2026):
//! Hebrew typed with the keyboard in English (crtah, → בראשית), a question written freely ("האם יש חיוב לתרום
//! כליה?") made into the words worth searching, and for every word a few of the forms its additions will find
//! (the line under the box: "ימצא גם …"). The search itself is rsearch.rs; the window only shows what this gives.

use crate::rsearch::{norm_w, Term, TermIn};
use serde::{Deserialize, Serialize};

/// The Hebrew keyboard (SI-1452, as in Windows): the letter each key of the English one gives.
fn heb_key(c: char) -> Option<char> {
    Some(match c.to_ascii_lowercase() {
        'q' => '/',
        'w' => '\'',
        'e' => 'ק',
        'r' => 'ר',
        't' => 'א',
        'y' => 'ט',
        'u' => 'ו',
        'i' => 'ן',
        'o' => 'ם',
        'p' => 'פ',
        'a' => 'ש',
        's' => 'ד',
        'd' => 'ג',
        'f' => 'כ',
        'g' => 'ע',
        'h' => 'י',
        'j' => 'ח',
        'k' => 'ל',
        'l' => 'ך',
        ';' => 'ף',
        'z' => 'ז',
        'x' => 'ס',
        'c' => 'ב',
        'v' => 'ה',
        'b' => 'נ',
        'n' => 'מ',
        'm' => 'צ',
        ',' => 'ת',
        '.' => 'ץ',
        _ => return None,
    })
}

/// The final letter of a letter, and back.
fn to_final(c: char) -> char {
    match c {
        'כ' => 'ך',
        'מ' => 'ם',
        'נ' => 'ן',
        'פ' => 'ף',
        'צ' => 'ץ',
        c => c,
    }
}
fn from_final(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        c => c,
    }
}
/// A word written as it is written: final letters only at its end.
fn written(w: &str) -> String {
    let n = w.chars().count();
    w.chars().enumerate().map(|(i, c)| if i + 1 == n { to_final(from_final(c)) } else { from_final(c) }).collect()
}

fn is_heb(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c)
}

/// A word typed with the English keyboard where Hebrew was meant: its letters as the Hebrew keys give them. Only
/// a word of English letters (and the keys of ת ץ ף, , . ;) whose every key is a Hebrew letter, two at least; a
/// word with a capital letter in its middle (an English name) or with digits is left as it is.
fn keyboard_word(w: &str) -> Option<String> {
    if w.chars().count() < 2 || !w.chars().any(|c| c.is_ascii_alphabetic()) || w.chars().any(is_heb) {
        return None;
    }
    // capitals and small letters in one word are English (Genesis); with Caps Lock every letter is a capital
    if w.chars().any(|c| c.is_ascii_uppercase()) && w.chars().any(|c| c.is_ascii_lowercase()) {
        return None;
    }
    let mut out = String::new();
    for (i, c) in w.chars().enumerate() {
        // (the mark of an abbreviation inside it: rnc"o is רמב"ם)
        if c == '"' && i > 0 && i + 1 < w.chars().count() {
            out.push(c);
            continue;
        }
        let h = heb_key(c)?;
        if !is_heb(h) {
            return None;
        }
        out.push(h);
    }
    Some(written(&out))
}

/// The words of a question that ask and join, never what is asked about.
const QUESTION_WORDS: &[&str] = &["האם", "מה", "מהו", "מהי", "מהם", "מי", "מיהו", "מתי", "איך", "כיצד", "למה", "מדוע", "היכן", "איפה", "כמה", "האין", "מאיזה", "איזה", "איזו", "אילו"];
const JOINING_WORDS: &[&str] = &[
    "יש", "של", "את", "על", "עם", "או", "גם", "כל", "זה", "זו", "זאת", "הוא", "היא", "הם", "הן", "אני", "אנחנו", "אתה", "את", "לי", "לו", "לה", "להם", "לנו", "אם", "כי", "אך", "רק", "עוד", "כבר", "אפשר", "צריך", "צריכים", "בין", "אל",
    "אצל", "כמו", "יותר", "פחות", "מאוד", "שום", "כגון", "לגבי", "בעניין", "בענין", "דין", "הדין", "מותר", "אסור", "מותרת", "אסורה", "מותרים", "אסורים",
];

/// A word (normalised) of a list of words written as they are written.
fn in_list(n: &str, list: &[&str]) -> bool {
    list.iter().any(|x| norm_w(x) == n)
}

/// The box's text before it is searched.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchPrepArgs {
    text: String,
    /// The smart search: the words that ask and join are left out of any text, not only of a question.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    smart: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchPrep {
    /// What to search: the text itself when nothing was changed.
    pub text: String,
    /// The text as typed, when its words were typed with the English keyboard and were made Hebrew.
    pub keyboard: Option<String>,
    /// A question written freely: only the words worth searching were kept.
    pub question: bool,
    /// The words of the question that were left out.
    pub dropped: Vec<String>,
}

/// `search_prep`: the text typed in the search box → what is searched.
pub(crate) fn search_prep(_: &std::path::Path, a: SearchPrepArgs) -> anyhow::Result<SearchPrep> {
    Ok(prep_as(&a.text, a.smart))
}

pub fn prep(text: &str) -> SearchPrep {
    prep_as(text, false)
}
/// `prep`; `smart` = the smart search, whose every text is read as a question is.
pub fn prep_as(text: &str, smart: bool) -> SearchPrep {
    let words: Vec<&str> = text.split_whitespace().collect();
    // the English keyboard: a text with no Hebrew letter at all, whose words are Hebrew keys (an English word
    // among Hebrew ones was meant so)
    let conv: Vec<Option<String>> = words.iter().map(|w| keyboard_word(w)).collect();
    let mut keyboard = None;
    let mut ws: Vec<String> = words.iter().map(|w| w.to_string()).collect();
    if !text.chars().any(is_heb) && conv.iter().any(|c| c.is_some()) {
        keyboard = Some(text.trim().to_string());
        ws = words.iter().zip(&conv).map(|(w, c)| c.clone().unwrap_or_else(|| w.to_string())).collect();
    }
    // a question: it ends with a question mark, or its first word asks
    let first = ws.first().map(|w| norm_w(w.trim_end_matches('?'))).unwrap_or_default();
    let asks = ws.last().map(|w| w.ends_with('?')).unwrap_or(false) || in_list(&first, QUESTION_WORDS);
    let mut dropped = vec![];
    let mut question = false;
    if (asks && ws.len() >= 3) || (smart && ws.len() >= 2) {
        let mut kept = vec![];
        // (a joining word inside words that the abbreviations dictionary reads as one — אף על פי — stays)
        let whole = if smart { crate::abbr::in_reading(&ws.iter().map(|w| w.as_str()).collect::<Vec<_>>()) } else { vec![] };
        for (i, w) in ws.iter().enumerate() {
            let bare: String = w.trim_matches(|c: char| !(is_heb(c) || c.is_alphanumeric() || c == '"' || c == '\'' || c == '*' || c == '|')).to_string();
            let n = norm_w(&bare);
            if n.is_empty() {
                continue;
            }
            if !whole.get(i).copied().unwrap_or(false) && (in_list(&n, QUESTION_WORDS) || in_list(&n, JOINING_WORDS)) {
                dropped.push(bare);
            } else {
                kept.push(bare);
            }
        }
        // a question of joining words only is searched as it is, and words that do not ask keep two words at
        // least (מה נשתנה, על הניסים are what is sought)
        let asked = asks && ws.len() >= 3;
        if !kept.is_empty() && !dropped.is_empty() && (asked || kept.len() >= 2) {
            question = true;
            ws = kept;
        } else {
            dropped.clear();
        }
    }
    SearchPrep { text: if keyboard.is_some() || question { ws.join(" ") } else { text.to_string() }, keyboard, question, dropped }
}

/// The words of the box, each with its additions.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchFormsArgs {
    terms: Vec<TermIn>,
}

/// `search_forms`: for each word, a few of the other forms it will find (none when it has no additions).
pub(crate) fn search_forms(_: &std::path::Path, a: SearchFormsArgs) -> anyhow::Result<Vec<Vec<String>>> {
    Ok(a.terms.iter().map(forms).collect())
}

/// A few forms of the word that the search will find besides the word itself: with a prefix, in the other
/// spelling, with an ending. Each is tested by the matcher itself, so only what is really found is shown.
pub fn forms(t: &TermIn) -> Vec<String> {
    let w = norm_w(t.text.trim());
    if w.chars().count() < 2 || !w.chars().all(is_heb) {
        return vec![];
    }
    let m = Term::new(t);
    let mut cands: Vec<String> = vec![];
    if t.pre {
        cands.push(format!("ו{w}"));
        cands.push(if w.starts_with('ה') { format!("ב{w}") } else { format!("ה{w}") });
        cands.push(format!("ש{w}"));
    }
    if t.plene {
        let n = w.chars().count();
        let inner: Vec<(usize, char)> = w.chars().enumerate().filter(|&(i, c)| i > 0 && i + 1 < n && (c == 'ו' || c == 'י')).collect();
        if !inner.is_empty() {
            cands.push(w.chars().enumerate().filter(|&(i, c)| !(i > 0 && i + 1 < n && (c == 'ו' || c == 'י'))).map(|(_, c)| c).collect());
        } else if n >= 3 {
            let mut s: String = w.chars().take(1).collect();
            s.push('ו');
            s.extend(w.chars().skip(1));
            cands.push(s);
        }
    }
    if t.suf {
        let cut: String = w.chars().take(w.chars().count() - 1).collect();
        if w.ends_with('ה') {
            cands.push(format!("{cut}ת"));
            cands.push(format!("{cut}ות"));
        } else {
            cands.push(format!("{w}ים"));
            cands.push(format!("{w}ות"));
            cands.push(format!("{w}ו"));
        }
    }
    let mut out: Vec<String> = vec![];
    for c in cands {
        if c != w && m.test(&c) && !out.contains(&c) {
            out.push(c);
        }
    }
    out.truncate(6);
    out.iter().map(|f| written(f)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hebrew_typed_with_the_english_keyboard_is_made_hebrew() {
        let p = prep("crtah,");
        assert_eq!(p.text, "בראשית");
        assert_eq!(p.keyboard.as_deref(), Some("crtah,"));
        assert_eq!(prep("br jbufv").text, "נר חנוכה");
        // final letters where they belong
        assert_eq!(prep("akuo").text, "שלום");
        // Hebrew is left as it is, and so is an English name among Hebrew words
        assert_eq!(prep("נר חנוכה"), SearchPrep { text: "נר חנוכה".into(), keyboard: None, question: false, dropped: vec![] });
        assert_eq!(prep("ספר Genesis").keyboard, None);
    }

    #[test]
    fn a_question_keeps_the_words_worth_searching() {
        let p = prep("האם יש חיוב לתרום כליה?");
        assert!(p.question);
        assert_eq!(p.text, "חיוב לתרום כליה");
        assert_eq!(p.dropped, vec!["האם", "יש"]);
        assert_eq!(prep("מה דין נר חנוכה שכבה").text, "נר חנוכה שכבה");
        // words alone are no question
        assert!(!prep("נר חנוכה").question);
        assert!(!prep("מה נשתנה").question);
        assert_eq!(prep("נר של שבת").text, "נר של שבת");
    }

    #[test]
    fn the_smart_search_leaves_joining_words_out_of_any_text() {
        let p = prep_as("נר של שבת", true);
        assert_eq!((p.text.as_str(), p.dropped.clone()), ("נר שבת", vec!["של".to_string()]));
        assert_eq!(prep_as("אסור להדליק נר בשמן שריפה", true).text, "להדליק נר בשמן שריפה");
        // what is left must be two words at least: these are what is sought
        assert_eq!(prep_as("מה נשתנה", true).text, "מה נשתנה");
        assert_eq!(prep_as("על הניסים", true).text, "על הניסים");
        assert_eq!(prep_as("חנוכה", true).text, "חנוכה");
    }

    #[test]
    fn the_forms_shown_are_forms_the_search_finds() {
        let t = |text: &str, on: bool| TermIn { text: text.into(), pre: on, plene: on, suf: on, approx: false, stem: false, less: vec![] };
        let f = forms(&t("חנוכה", true));
        assert!(f.contains(&"וחנוכה".to_string()), "{f:?}");
        assert!(f.contains(&"חנוכת".to_string()), "{f:?}");
        assert!(f.contains(&"חנכה".to_string()), "{f:?}");
        let f = forms(&t("נר", true));
        assert!(f.contains(&"הנר".to_string()) && f.contains(&"נרות".to_string()), "{f:?}");
        // a word with no additions finds only itself
        assert!(forms(&t("נר", false)).is_empty());
        // final letters at the end only
        assert!(forms(&t("שלום", true)).iter().all(|w| !w[..w.len() - 2].contains('ם')));
    }
}
