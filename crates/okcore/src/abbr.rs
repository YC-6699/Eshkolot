//! ראשי תיבות in the smart search (the owner's decision, Dec 23 2026: the dictionary is used as it is).
//!
//! `abbr.tsv` is the dictionary made from the library itself: every abbreviation written in Otzaria's books with
//! its readings, each graded — 3 sure, 2 nearly sure, 1 doubtful — a line an abbreviation:
//! `abbreviation ⇥ flags ⇥ how often it is written ⇥ reading:grade|reading:grade… ⇥ the letters safe before it`
//! (those that, joined before it, still give a word nearly always written with its mark: מ of מב"ד, never ל:
//! לבד — counted in Otzaria; an abbreviation is searched with these only, `alone`). The flags: `n` = its letters are also a number (ט"ז,
//! ק"ו), `p` = it is nearly always written with its mark (the index keeps a word without its marks, so an
//! abbreviation that is also a plain word — א"ל, אל — would find that word).
//!
//! A smart search is asked in other wordings too (`variants`): an abbreviation typed is searched also as its
//! reading, the words side by side (ק"ו → קל וחומר), and words typed that are a reading are searched also as their
//! abbreviation (רבי שמעון בן יוחאי → רשב"י). A sure reading of an abbreviation that is no number is searched by
//! itself; the others are only offered (`sites`), and searched when the user chose them (`QueryIn::open`). What
//! the user took out of the forms found (`TermIn::less`) is not searched. `Corpus::found` joins the lines each
//! wording finds.

use crate::rsearch::{loose_w, norm_w, Gap, QueryIn, TermIn, SMART_GAP};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;

/// An abbreviation of the dictionary.
pub struct Entry {
    /// its letters are a number too
    pub num: bool,
    /// nearly always written with its mark
    pub pure: bool,
    /// how often the library writes it
    pub n: u32,
    /// its readings, the likeliest first, each with its grade (3 sure … 1 doubtful)
    pub reads: Vec<(String, u8)>,
    /// the letters joined before it that are safe: so written, the word nearly always has its mark
    pub pre: Vec<String>,
}

struct Dict {
    abbr: HashMap<String, Entry>,
    /// a reading, its words loose (`key_of_words`) → the abbreviations read so, each with the reading's grade
    rev: HashMap<String, Vec<(String, u8)>>,
}

fn dict() -> &'static Dict {
    static D: OnceLock<Dict> = OnceLock::new();
    D.get_or_init(|| {
        let mut abbr: HashMap<String, Entry> = HashMap::new();
        let mut rev: HashMap<String, Vec<(String, u8)>> = HashMap::new();
        for l in include_str!("abbr.tsv").lines() {
            let mut it = l.split('\t');
            let (Some(k), Some(fl), Some(n), Some(rs)) = (it.next(), it.next(), it.next(), it.next()) else { continue };
            let reads: Vec<(String, u8)> = rs.split('|').filter_map(|r| r.rsplit_once(':')).filter_map(|(t, g)| Some((t.to_string(), g.parse().ok()?))).collect();
            for (t, g) in &reads {
                let e = rev.entry(key_of_words(t.split(' '))).or_default();
                if !e.iter().any(|(a, _)| a == k) {
                    e.push((k.to_string(), *g));
                }
            }
            let pre = it.next().unwrap_or("").split(',').filter(|p| !p.is_empty()).map(str::to_string).collect();
            abbr.insert(k.to_string(), Entry { num: fl.contains('n'), pure: fl.contains('p'), n: n.parse().unwrap_or(0), reads, pre });
        }
        Dict { abbr, rev }
    })
}

/// Words as one key: each without marks and final forms, ו and י past its first letter left out.
fn key_of_words<'a>(ws: impl Iterator<Item = &'a str>) -> String {
    ws.map(|w| loose_w(&norm_w(w))).collect::<Vec<_>>().join(" ")
}

/// A word as the dictionary writes an abbreviation: no niqqud, plain marks. None when it is no abbreviation.
fn as_abbr(w: &str) -> Option<String> {
    let t: String = w
        .trim()
        .chars()
        .filter(|c| !('\u{0591}'..='\u{05C7}').contains(c))
        .map(|c| match c {
            '״' | '”' | '“' | '„' => '"',
            '׳' | '’' | '‘' => '\'',
            c => c,
        })
        .collect();
    let n = t.chars().count();
    let inner = t.chars().enumerate().any(|(i, c)| c == '"' && i > 0 && i + 1 < n);
    (inner || (n > 1 && t.ends_with('\''))).then_some(t)
}

/// The word is written as an abbreviation is: a mark inside it, or a geresh at its end.
pub fn is_abbr(w: &str) -> bool {
    as_abbr(w).is_some()
}

/// Which of the words typed are part of a reading the dictionary knows an abbreviation for (the smart search
/// keeps them even when they are joining words: על in אף על פי).
pub fn in_reading(words: &[&str]) -> Vec<bool> {
    let d = dict();
    let mut out = vec![false; words.len()];
    for len in (2..=words.len().min(7)).rev() {
        for i in 0..=words.len() - len {
            if d.rev.get(&key_of_words(words[i..i + len].iter().copied())).is_some_and(|a| a.iter().any(|(k, _)| d.abbr.get(k).is_some_and(|e| e.pure))) {
                out[i..i + len].iter_mut().for_each(|x| *x = true);
            }
        }
    }
    out
}

/// The abbreviation's entry: as it is written, or without the one or two letters joined before it (וכו', שבק"ו).
pub fn lookup(w: &str) -> Option<(String, &'static Entry)> {
    let t = as_abbr(w)?;
    let d = dict();
    if let Some(e) = d.abbr.get(&t) {
        return Some((t, e));
    }
    let cs: Vec<char> = t.chars().collect();
    for cut in 1..=2 {
        if cs.len() < cut + 3 || !cs[..cut].iter().all(|c| "והבכלמשד".contains(*c)) || cs[cut] == '"' {
            continue;
        }
        let rest: String = cs[cut..].iter().collect();
        if let Some(e) = d.abbr.get(&rest) {
            return Some((rest, e));
        }
    }
    None
}

/// The abbreviation as it is searched, with no letter joined before it by rule: the index keeps a word without
/// its marks, so a letter before ב"ד would find לבד and כבד, before מ"ע — שמע. Itself, and with the letters the
/// dictionary counted as safe before it (מב"ד, שאע"פ), as alternatives of one word (`a|b`). None when the
/// dictionary does not know the abbreviation.
pub fn alone(w: &str) -> Option<String> {
    let t = as_abbr(w)?;
    let e = dict().abbr.get(&t)?;
    Some(std::iter::once(t.clone()).chain(e.pre.iter().map(|p| format!("{p}{t}"))).collect::<Vec<_>>().join("|"))
}

/// Another wording a word or a run of words of the search may be searched in.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchAbbr"))]
pub struct Site {
    /// the first of the search's words it stands for, and how many words
    pub at: usize,
    pub n: usize,
    /// the other wording: an abbreviation's reading, or the abbreviation of the words
    pub form: String,
    /// the abbreviation itself, as the dictionary writes it
    pub abbr: String,
    /// `form` is the abbreviation (the words typed are its reading)
    pub short: bool,
    /// how sure the reading is: 3 sure, 2 nearly sure, 1 doubtful
    pub grade: u8,
    /// it is searched: a sure one by itself, another when the user chose it — unless the user took it out
    pub on: bool,
    /// in how many of the lines found (`corpus_hits`)
    pub lines: u32,
}

/// The `mode` of another wording's search: its words are placed by their gaps, and a line is graded as the
/// smart search grades it, so its lines stand among the smart search's own.
pub const MODE: &str = "also";
/// A line found only by another wording comes right after a line as good that has the words as they were typed.
pub const LESS: u8 = 6;

/// At most this many other wordings are searched beside the search itself.
const MAX_ON: usize = 6;

fn same(a: &str, b: &str) -> bool {
    key_of_words(a.split_whitespace()) == key_of_words(b.split_whitespace())
}

/// Every other wording of the smart search's words that the dictionary knows: the readings of each abbreviation
/// typed, and the abbreviation of words typed that are its reading.
pub fn sites(q: &QueryIn) -> Vec<Site> {
    if !q.smart || q.mode == "par" {
        return vec![];
    }
    let terms: Vec<&TermIn> = q.terms.iter().filter(|t| !t.text.trim().is_empty()).collect();
    let chosen = |form: &str| q.open.iter().any(|o| same(o, form));
    let less = |at: usize, form: &str| terms[at].less.iter().any(|o| same(o, form));
    let mut out: Vec<Site> = vec![];
    // an abbreviation typed → its readings
    for (i, t) in terms.iter().enumerate() {
        let Some((k, e)) = lookup(&t.text) else { continue };
        for (r, g) in &e.reads {
            let sure = *g == 3 && !e.num;
            out.push(Site { at: i, n: 1, form: r.clone(), abbr: k.clone(), short: false, grade: *g, on: (sure || chosen(r)) && !less(i, r), lines: 0 });
        }
    }
    // words typed → the abbreviation they are the reading of: the longest run first, a word in one run only
    let d = dict();
    let mut taken = vec![false; terms.len()];
    for len in (2..=terms.len().min(7)).rev() {
        for i in 0..=terms.len() - len {
            if taken[i..i + len].iter().any(|&x| x) || terms[i..i + len].iter().any(|t| as_abbr(&t.text).is_some()) {
                continue;
            }
            let Some(abbrs) = d.rev.get(&key_of_words(terms[i..i + len].iter().map(|t| t.text.trim()))) else { continue };
            let mut any = false;
            // (the one written most first)
            let mut abbrs: Vec<&(String, u8)> = abbrs.iter().collect();
            abbrs.sort_by_key(|(k, _)| std::cmp::Reverse(d.abbr.get(k).map_or(0, |e| e.n)));
            for (k, g) in abbrs {
                // (an abbreviation that is also written as a plain word would find that word; and two that the
                // index keeps as one word — אע"פ, אע"ף — are one)
                let Some(e) = d.abbr.get(k).filter(|e| e.pure) else { continue };
                if out.iter().any(|x| x.short && x.at == i && norm_w(&x.form) == norm_w(k)) {
                    continue;
                }
                // sure: these words are what the abbreviation mostly stands for
                let sure = *g == 3 && !e.num && e.reads.first().is_some_and(|(r, _)| same(r, &terms[i..i + len].iter().map(|t| t.text.trim()).collect::<Vec<_>>().join(" ")));
                out.push(Site { at: i, n: len, form: k.clone(), abbr: k.clone(), short: true, grade: *g, on: (sure || chosen(k)) && !less(i, k), lines: 0 });
                any = true;
            }
            if any {
                taken[i..i + len].iter_mut().for_each(|x| *x = true);
            }
        }
    }
    // (no more than a few are searched: the surest first)
    let mut on: Vec<usize> = (0..out.len()).filter(|&i| out[i].on).collect();
    on.sort_by_key(|&i| std::cmp::Reverse(out[i].grade));
    for &i in on.iter().skip(MAX_ON) {
        out[i].on = false;
    }
    out
}

/// A wording of the search that is searched beside it.
pub struct Variant {
    /// which of `sites` it is
    pub site: usize,
    pub q: QueryIn,
    /// for each word of the search as typed, the words of this wording that stand for it: (the first, how many)
    pub map: Vec<(usize, usize)>,
}

/// The other wordings to search (`sites` that are on), each a search of its own: the words of a reading stand
/// side by side in their order, and the other words near them as the smart search asks.
pub fn variants(q: &QueryIn, sites: &[Site]) -> Vec<Variant> {
    let terms: Vec<&TermIn> = q.terms.iter().filter(|t| !t.text.trim().is_empty()).collect();
    let mut out = vec![];
    for (si, s) in sites.iter().enumerate().filter(|(_, s)| s.on) {
        let word = |text: &str, first: bool, plene: bool| TermIn { text: text.to_string(), pre: first, plene, ..Default::default() };
        // (the abbreviation without a letter joined by rule, see `alone`)
        let put: Vec<TermIn> = if s.short { vec![word(&alone(&s.form).unwrap_or_else(|| s.form.clone()), false, false)] } else { s.form.split(' ').enumerate().map(|(j, w)| word(w, j == 0, true)).collect() };
        let mut ts: Vec<TermIn> = vec![];
        let mut map = vec![];
        // (which words of the wording are the reading's: they stand side by side)
        let mut run = vec![];
        for (i, t) in terms.iter().enumerate() {
            if i == s.at {
                map.extend(std::iter::repeat_n((ts.len(), put.len()), s.n));
                run.extend(std::iter::repeat_n(true, put.len()));
                ts.extend(put.iter().cloned());
            } else if i < s.at || i >= s.at + s.n {
                map.push((ts.len(), 1));
                run.push(false);
                ts.push((*t).clone());
            }
        }
        let near = SMART_GAP as i32 + 1;
        let gaps: Vec<Gap> = (1..ts.len()).map(|j| if run[j] && run[j - 1] { Gap { lo: 1, hi: 1 } } else { Gap { lo: -near, hi: near } }).collect();
        let vq = QueryIn { mode: MODE.into(), terms: ts, not: q.not.clone(), nots: q.nots.clone(), notes: q.notes, heads: q.heads, gaps, ..Default::default() };
        out.push(Variant { site: si, q: vq, map });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rsearch::Search;

    fn q(words: &[&str]) -> QueryIn {
        QueryIn { mode: "basic".into(), terms: words.iter().map(|w| TermIn { text: w.to_string(), pre: true, plene: true, suf: true, stem: true, ..Default::default() }).collect(), smart: true, ..Default::default() }
    }

    #[test]
    fn the_dictionary_reads() {
        let d = dict();
        assert!(d.abbr.len() > 10_000, "{}", d.abbr.len());
        let (k, e) = lookup("אע״פ").unwrap();
        assert_eq!(k, "אע\"פ");
        assert!(e.reads.iter().any(|(r, _)| r == "אף על פי"));
        // with a letter joined before it, and a word that is no abbreviation
        assert_eq!(lookup("ואע\"פ").unwrap().0, "אע\"פ");
        assert!(lookup("שלום").is_none());
        assert!(lookup("\"שלום\"").is_none());
    }

    #[test]
    fn a_sure_reading_is_searched_and_a_doubtful_one_only_offered() {
        // אע"פ: one sure reading
        let s = sites(&q(&["אע\"פ", "שחטא"]));
        let sure: Vec<&Site> = s.iter().filter(|x| x.on).collect();
        assert!(sure.iter().any(|x| x.form == "אף על פי" && x.at == 0 && !x.short), "{s:?}");
        // ר"ח: its letters are a number too, and its readings are many: all only offered
        let s = sites(&q(&["ר\"ח"]));
        assert!(s.len() > 2 && s.iter().all(|x| !x.on), "{s:?}");
        // … until the user chooses one
        let mut c = q(&["ר\"ח"]);
        c.open = vec!["רבנו חננאל".into()];
        let s = sites(&c);
        assert_eq!(s.iter().filter(|x| x.on).map(|x| x.form.as_str()).collect::<Vec<_>>(), ["רבנו חננאל"]);
        // and a reading the user took out is not searched
        let mut c = q(&["אע\"פ"]);
        c.terms[0].less = vec!["אף על פי".into()];
        assert!(sites(&c).iter().all(|x| !x.on));
        // only the smart search
        let mut c = q(&["אע\"פ"]);
        c.smart = false;
        assert!(sites(&c).is_empty());
    }

    #[test]
    fn words_that_are_a_reading_find_their_abbreviation() {
        let s = sites(&q(&["אמר", "אף", "על", "פי"]));
        let x = s.iter().find(|x| x.short && x.form == "אע\"פ").unwrap_or_else(|| panic!("{s:?}"));
        assert_eq!((x.at, x.n, x.on), (1, 3, true));
        // an abbreviation that is also a plain word (א"ל, אל) is never searched for its reading
        let s = sites(&q(&["אמר", "ליה"]));
        assert!(s.iter().all(|x| x.form != "א\"ל"), "{s:?}");
    }

    #[test]
    fn an_abbreviation_has_no_root_and_a_reading_keeps_its_joining_words() {
        let t = crate::rsearch::Term::new(&q(&["ר\"ח"]).terms[0]);
        assert!(t.test("רח") && t.test("ורח"));
        assert!(!t.test("רוח") && !t.test("כרחו") && !t.test("רחים"));
        let p = crate::squery::prep_as("אף על פי שחטא על הארץ", true);
        assert_eq!((p.text.as_str(), p.dropped), ("אף על פי שחטא הארץ", vec!["על".to_string()]));
    }

    #[test]
    fn the_wordings_are_searches_of_their_own() {
        let query = q(&["אע\"פ", "שחטא"]);
        let s = sites(&query);
        let v = variants(&query, &s);
        let v = v.iter().find(|v| s[v.site].form == "אף על פי").unwrap();
        assert_eq!(v.q.terms.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(), ["אף", "על", "פי", "שחטא"]);
        assert_eq!(v.map, [(0, 3), (3, 1)]);
        let m = Search::new(v.q.clone()).unwrap();
        let hit = m.test_line("ישראל אף על פי שחטא ישראל הוא").unwrap();
        assert_eq!(hit.words, ["אף", "על", "פי", "שחטא"]);
        // the reading's words stand side by side
        assert!(m.test_line("אף הוא על כן פי שנים שחטא").is_none());
        // the abbreviation for its reading: one word, with a letter before it
        let query = q(&["אף", "על", "פי", "שחטא"]);
        let s = sites(&query);
        let v = variants(&query, &s);
        let v = v.iter().find(|v| s[v.site].short).unwrap();
        assert_eq!(v.map, [(0, 1), (0, 1), (0, 1), (1, 1)]);
        let m = Search::new(v.q.clone()).unwrap();
        assert!(m.test_line("ישראל ואע\"פ שחטא ישראל הוא").is_some());
        // only a letter the dictionary counted as safe before it: ב"ד is never לבד, כבד
        assert!(alone("ב\"ד").unwrap().split('|').any(|x| x == "מב\"ד"));
        assert!(!alone("ב\"ד").unwrap().split('|').any(|x| x == "לב\"ד" || x == "כב\"ד"));
        assert!(!alone("מ\"ע").unwrap().split('|').any(|x| x == "שמ\"ע"));
        assert!(m.test_line("ישראל שחטא ישראל הוא").is_none());
    }
}
