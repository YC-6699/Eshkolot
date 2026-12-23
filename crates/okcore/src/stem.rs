//! Words of one root, by the grammar's rules alone (the smart search, `TermIn::stem`): there is no dictionary of
//! every Hebrew and Aramaic word of the books that we may ship, so a word's root is what is left of it without
//! the letters the grammar adds — the particles (ו ה ב כ ל מ ש …), the letters of the tenses and the binyanim
//! (י ת א נ מ ה, הת…), the endings — and without the ו and י inside it. Two words are of one root when what is
//! left of them is the same letters. The rules sometimes join words that only look alike (שמן and שמונה), so what
//! they find is ranked last and shown to the user form by form.
//!
//! The rule is not the same for the word typed and for a word of the books: of the word typed only what is surely
//! an addition is taken off (its two letters left are a root only where little was taken), while a word of the
//! books may be any form of the root.

use crate::rsearch::{PREFIXES, SUFFIXES};
use std::collections::HashSet;
use std::sync::OnceLock;

/// The letters a verb's tense and binyan put before its root (after the particles).
const VERBAL: &[&str] = &["י", "ת", "א", "נ", "מ", "ה", "ל", "הת", "מת", "נת", "ית", "את", "תת", "לה", "להת"];
/// Endings beside the search's own (`SUFFIXES`), with plain final letters as they are.
const MORE_SUFFIXES: &[&str] = &["נה", "הו", "תו", "תה", "ונ", "נות", "ותי", "תא"];
/// The prefixes after which the word typed is surely a verb's infinitive: two letters left are then its root.
const INFINITIVE: &[&str] = &["ל", "לה", "להת"];
/// The plural's endings: the word typed without one is the word itself.
const PLURAL: &[&str] = &["ות", "ימ", "ינ"];
/// No more letters than this are taken off either end of a word.
const MAX_CUT: usize = 5;

fn prefixes() -> &'static HashSet<String> {
    static P: OnceLock<HashSet<String>> = OnceLock::new();
    P.get_or_init(|| {
        let mut s = HashSet::new();
        for p in std::iter::once(&"").chain(PREFIXES) {
            for v in std::iter::once(&"").chain(VERBAL) {
                let x = format!("{p}{v}");
                if !x.is_empty() && x.chars().count() <= MAX_CUT {
                    s.insert(x);
                }
            }
        }
        s
    })
}
fn suffixes() -> &'static HashSet<String> {
    static S: OnceLock<HashSet<String>> = OnceLock::new();
    S.get_or_init(|| SUFFIXES.iter().chain(MORE_SUFFIXES).chain(SHORT_SUFFIXES).chain(HE_SUFFIXES).map(|x| x.to_string()).collect())
}

/// What is left of a word's middle without its ו and י.
fn bones(core: &[char]) -> String {
    core.iter().filter(|&&c| c != 'ו' && c != 'י').collect()
}

/// The endings under which two letters are a root (נר־ות, קמ־ו, חוב־ה): the plural's, a verb's, a noun's own.
/// Only these are taken off the word typed, too.
const SHORT_SUFFIXES: &[&str] = &["ימ", "ות", "ינ", "ה", "ת", "ו", "י", "יה", "תי", "נו", "תמ", "תנ", "יות", "תו", "תה", "ותיו", "ותיה", "ותי"];
/// The endings of a root that ends with ה, in place of its ה (עשה: עשו, עשית, עשיתי, עשינו, עושים, עשוי, עשייה).
const HE_SUFFIXES: &[&str] = &["ה", "ו", "ית", "יתי", "ינו", "יתמ", "יתנ", "ות", "ימ", "ינ", "תה", "וי", "ויה", "ויימ", "ייה", "יית"];

/// One way of reading a word as prefix + root + ending.
struct Reading<'a> {
    prefix: &'a str,
    suffix: &'a str,
    /// the root's letters
    root: &'a str,
    /// the root is two letters and the ה such roots end with (עשו, עשיתי → עשה; תורות → תורה)
    closed: bool,
    /// what stands between the prefix and the ending begins with ו or י
    weak_start: bool,
    /// what stands there is the root's letters alone, or with a ו after the first (עש, עוש; and before a ה the
    /// word itself ends with: עשה, עושה): the form of a root that ends with ה. כליה, אכילה are not.
    plain: bool,
}

/// Is a root of three letters one that ends with ה (עשה, קנה; and the nouns written so: תורה, שנה)?
fn ends_he(root: &str) -> bool {
    root.chars().count() == 3 && root.ends_with('ה')
}

/// Every way of reading a (normalised) word as prefix + root + ending. The root's letters are two at least; a
/// root of two letters read under an ending is also given with the ה such roots end with (`closed`).
fn readings(w: &str, mut f: impl FnMut(&Reading)) {
    let cs: Vec<char> = w.chars().collect();
    let n = cs.len();
    if n < 2 {
        return;
    }
    let (pre, suf) = (prefixes(), suffixes());
    for pl in 0..=MAX_CUT.min(n - 2) {
        let p: String = cs[..pl].iter().collect();
        if pl > 0 && !pre.contains(&p) {
            continue;
        }
        for sl in 0..=MAX_CUT.min(n - pl - 2) {
            let s: String = cs[n - sl..].iter().collect();
            if sl > 0 && !suf.contains(&s) {
                continue;
            }
            let core = &cs[pl..n - sl];
            let weak_start = matches!(core[0], 'ו' | 'י');
            let b = bones(core);
            let bl = b.chars().count();
            let two = match core.last() {
                Some('ה') if sl == 0 && bl == 3 => &core[..core.len() - 1],
                _ => core,
            };
            let plain = matches!(two, [x, y] | [x, 'ו', y] if !matches!(x, 'ו' | 'י') && !matches!(y, 'ו' | 'י'));
            if bl >= 2 {
                f(&Reading { prefix: &p, suffix: &s, root: &b, closed: false, weak_start, plain });
                if sl > 0 && bl == 2 {
                    f(&Reading { prefix: &p, suffix: &s, root: &format!("{b}ה"), closed: true, weak_start, plain });
                }
            }
            // the ת of התפעל stands after a root's first letter when that is ש or ס (השתמש), and is ט after צ, ד after ז
            if pl > 0 && core.len() >= 4 && matches!((core[0], core[1]), ('ש' | 'ס', 'ת') | ('צ', 'ט') | ('ז', 'ד')) {
                let mut c2 = vec![core[0]];
                c2.extend_from_slice(&core[2..]);
                let b = bones(&c2);
                if b.chars().count() >= 3 {
                    f(&Reading { prefix: &p, suffix: &s, root: &b, closed: false, weak_start, plain: false });
                }
            }
        }
    }
}

/// The word typed without its plural ending (נרות → נר, מברכים → מברכ), when two letters at least are left.
pub fn singular(a: &str) -> Option<String> {
    PLURAL.iter().find_map(|e| a.strip_suffix(e)).filter(|x| x.chars().count() >= 2).map(|x| x.to_string())
}

/// The roots the word typed may be of (its letters as they are, normalised): see the module's words. A root that
/// ends with ה is taken only of a word in such a root's own form (עשה, עושים, לעשות; תורה): כליה is a noun, and
/// its forms are the additions'.
pub fn of_query(a: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    readings(a, |r| {
        let bl = r.root.chars().count() - usize::from(r.closed);
        let ok = match (r.prefix.is_empty(), r.suffix.is_empty()) {
            (true, true) => true,
            (true, false) => SHORT_SUFFIXES.contains(&r.suffix) && (bl >= 3 || PLURAL.contains(&r.suffix)),
            (false, true) => bl >= 3 || INFINITIVE.contains(&r.prefix),
            (false, false) => SHORT_SUFFIXES.contains(&r.suffix) && bl >= 3,
        };
        let he = !ends_he(r.root) || (r.plain && (!r.closed || HE_SUFFIXES.contains(&r.suffix)));
        if ok && he && !out.iter().any(|x| x == r.root) {
            out.push(r.root.to_string());
        }
    });
    out
}

/// Is this (normalised) word of the books of one of the roots? A root of three letters or more by any reading of
/// the word. Two letters are a root only under an ending such roots take (`SHORT_SUFFIXES`) and after the
/// particles, not after a tense's letter (תנור is not נר); a root that ends with ה only in a form of its own
/// (`plain`, `HE_SUFFIXES`: עשו and יעשה are of עשה, אכילה and יכולים are not of כלה).
pub fn same(roots: &[String], w: &str) -> bool {
    let mut found = false;
    readings(w, |r| {
        if found || !roots.iter().any(|x| x == r.root) {
            return;
        }
        found = if ends_he(r.root) {
            r.plain && !r.weak_start && (!r.closed || HE_SUFFIXES.contains(&r.suffix))
        } else if r.root.chars().count() >= 3 {
            true
        } else {
            (r.suffix.is_empty() || SHORT_SUFFIXES.contains(&r.suffix)) && (r.prefix.is_empty() || (PREFIXES.contains(&r.prefix) && !r.weak_start))
        };
    });
    found
}

/// A pattern over a whole word of the dictionary that takes every word of the root, and others (each is tested
/// by `same`): the letters that may stand before a root, the root's letters with ו and י among them, an ending.
pub fn dict_pattern(root: &str) -> String {
    // (the very lists the rule reads a word by: a pattern of any five letters found a tenth of the dictionary)
    static ENDS: OnceLock<(String, String)> = OnceLock::new();
    let (before, after) = ENDS.get_or_init(|| {
        let alt = |set: &HashSet<String>| {
            let mut v: Vec<&str> = set.iter().map(|x| x.as_str()).collect();
            v.sort_unstable();
            format!("(?:{})?", v.join("|"))
        };
        (alt(prefixes()), alt(suffixes()))
    });
    let mut mid = String::from("[וי]*");
    let cs: Vec<char> = root.chars().collect();
    for (i, c) in cs.iter().enumerate() {
        // a root given with the ה it ends with is found without it too
        let last_h = i + 1 == cs.len() && *c == 'ה' && cs.len() > 2;
        mid.push_str(&regex::escape(&c.to_string()));
        if last_h {
            mid.push('?');
        }
        if i == 0 && matches!(c, 'ש' | 'ס' | 'צ' | 'ז') {
            mid.push_str("[תטד]?");
        }
        mid.push_str("[וי]*");
    }
    format!("{before}{mid}{after}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rsearch::norm_w;

    fn finds(typed: &str, w: &str) -> bool {
        same(&of_query(&norm_w(typed)), &norm_w(w))
    }

    #[test]
    fn forms_of_one_root_are_found() {
        for (typed, words) in [
            ("להדליק", "הדלקה מדליקין דולק נדלק תדליק הדליקו והדלקת"),
            ("לתרום", "תורם תרומה תרם יתרום תרומות"),
            ("עשה", "עשו עשיתי יעשה עושים מעשה נעשה"),
            ("נרות", "נר הנר בנרות מנורה"),
            ("חיוב", "חייב חובה חיובים מחויב"),
            ("תורה", "תורות התורה"),
            ("קום", "קם יקום קמים קמה"),
            ("השתמש", "שימוש משתמש ישתמשו"),
            ("ברחוב", "רחוב רחובות הרחיב מרחב"),
        ] {
            for w in words.split(' ') {
                assert!(finds(typed, w), "{typed} did not find {w}: {:?}", of_query(&norm_w(typed)));
            }
        }
    }

    #[test]
    fn a_word_typed_is_not_cut_to_two_letters_by_a_guess() {
        // שבת is not ישב, תורה is not יותר, משנה is not שן
        assert!(!finds("שבת", "יושב"));
        assert!(!finds("תורה", "יותר"));
        assert!(!finds("משנה", "שן"));
        assert!(!finds("נרות", "מרת"));
        assert!(!finds("נר", "בתנור") && !finds("נר", "דינר") && !finds("נר", "הנורא"));
        assert!(!finds("לתרום", "יותר") && !finds("לתרום", "התורה"));
        assert!(!finds("כליה", "כולם") && !finds("כליה", "אכילה") && !finds("כליה", "יכולים") && !finds("כליה", "כלי"));
        assert!(!finds("לתרום", "לאלתר") && !finds("לתרום", "לתורה"));
        assert!(finds("עשה", "עושים") && finds("לעשות", "עשיתי") && finds("תורה", "תורות"));
    }

    #[test]
    fn the_dictionarys_pattern_takes_every_word_the_rule_takes() {
        for (typed, words) in [("להדליק", "הדלקה מדליקין שהדליקו"), ("עשה", "עשו עשיתי ושיעשו"), ("השתמש", "שימוש משתמשים")] {
            let roots = of_query(&norm_w(typed));
            let res: Vec<regex::Regex> = roots.iter().map(|r| regex::Regex::new(&format!("^{}$", dict_pattern(r))).unwrap()).collect();
            for w in words.split(' ') {
                let w = norm_w(w);
                assert!(same(&roots, &w));
                assert!(res.iter().any(|r| r.is_match(&w)), "{typed}: no pattern takes {w}");
            }
        }
    }
}
