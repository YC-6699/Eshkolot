//! The reader's library search, word for word as the reader has always matched (reader/src/13-search-engine.js):
//! prefixes, full/defective spelling (מלא/חסר), suffixes, alternatives (א | ב, א או ב), wildcards (* ?),
//! words that must not appear, the distance between the words and their order, and the search for
//! parallels (a pasted passage: `Par`, by its letters). The index (corpus.rs) finds the lines that can match;
//! this decides.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

pub const PREFIXES: &[&str] =
    &["ו", "ה", "ב", "כ", "ל", "מ", "ש", "וה", "וב", "וכ", "ול", "ומ", "וש", "שה", "שב", "שכ", "של", "שמ", "מה", "לה", "כה", "בה", "ושה", "ושב", "ושל", "ומה", "וכש", "כש", "לכש", "ולכש", "דה", "ד", "וד", "ודה", "א"];
/// The endings a word may have (with "סיומות"). They are met in words whose final letters were made plain
/// (`norm_w`), so they are written so: ימ, not ים (written with final letters, as they once were, an ending with
/// one — the plural ־ים, ־ם, ־ן, ־ך — never fitted a word).
pub const SUFFIXES: &[&str] =
    &["ימ", "ות", "ה", "ת", "ו", "י", "כ", "מ", "נ", "נו", "כמ", "כנ", "המ", "הנ", "יה", "יו", "יכ", "ינו", "יכמ", "יהמ", "יהנ", "תי", "תמ", "תנ", "ני", "ית", "יות", "ינ", "א", "יא", "ותיו", "ותיה", "ותינו", "ותיהמ"];

fn len(s: &str) -> usize {
    s.chars().count()
}

/// The reader's normW: niqqud and cantillation out (the maqaf becomes a space), no quotes, no final letters.
pub fn norm_w(w: &str) -> String {
    w.chars()
        .filter_map(|c| match c {
            '\u{05BE}' => Some(' '),
            '\u{0591}'..='\u{05C7}' => None,
            '"' | '\'' | '׳' | '״' | '`' => None,
            'ך' => Some('כ'),
            'ם' => Some('מ'),
            'ן' => Some('נ'),
            'ף' => Some('פ'),
            'ץ' => Some('צ'),
            c => Some(c),
        })
        .collect()
}

/// The reader's looseW: past the first letter, ו and י do not count (מלא/חסר).
pub fn loose_w(w: &str) -> String {
    let mut it = w.chars();
    if len(w) <= 2 {
        return w.to_string();
    }
    let first = it.next().unwrap();
    std::iter::once(first).chain(it.filter(|c| *c != 'ו' && *c != 'י')).collect()
}

/// A word for the search's full/defective spelling (מלא/חסר): ו and י inside it do not count, its first and last
/// letters do (a last ו or י is a letter of the word: כמוהו is not כמה, אליו is not אלי).
pub fn plene_w(w: &str) -> String {
    let n = len(w);
    if n <= 2 {
        return w.to_string();
    }
    w.chars().enumerate().filter(|&(i, c)| i == 0 || i == n - 1 || (c != 'ו' && c != 'י')).map(|(_, c)| c).collect()
}

/// Are two words one word in full or defective spelling? They are the same without the ו and י inside them
/// (`plene_w`), and one has every such letter the other has, at its place: a ו or י may be missing or added, never
/// moved (אהרן is אהרון; נרות is not נורת, which a prefix once made of מנורת).
pub fn plene_same(a: &str, b: &str) -> bool {
    // the letters that count, and after each how many ו and how many י stand
    fn parts(w: &str) -> (Vec<char>, Vec<(u8, u8)>) {
        let n = len(w);
        let mut core = vec![];
        let mut at: Vec<(u8, u8)> = vec![];
        for (i, c) in w.chars().enumerate() {
            if n > 2 && i > 0 && i < n - 1 && (c == 'ו' || c == 'י') {
                if let Some(x) = at.last_mut() {
                    if c == 'ו' {
                        x.0 = x.0.saturating_add(1);
                    } else {
                        x.1 = x.1.saturating_add(1);
                    }
                }
            } else {
                core.push(c);
                at.push((0, 0));
            }
        }
        (core, at)
    }
    let ((ca, ma), (cb, mb)) = (parts(a), parts(b));
    ca == cb && (ma.iter().zip(&mb).all(|(x, y)| x.0 <= y.0 && x.1 <= y.1) || ma.iter().zip(&mb).all(|(x, y)| x.0 >= y.0 && x.1 >= y.1))
}

fn strip_tags(s: &str) -> String {
    tags().replace_all(s, "").into_owned()
}
fn tags() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"<[^>]*>").unwrap())
}
/// footnotes out, as the reader does it: first the notes, then the note marks
fn without_notes(line: &str) -> String {
    static N: OnceLock<Regex> = OnceLock::new();
    static S: OnceLock<Regex> = OnceLock::new();
    let a = N.get_or_init(|| Regex::new(r#"(?s)<i class="footnote">.*?</i>"#).unwrap()).replace_all(line, "");
    S.get_or_init(|| Regex::new(r"(?s)<sup.*?</sup>").unwrap()).replace_all(&a, "").into_owned()
}
fn alt_split() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\s*\|\s*|\s+או\s+").unwrap())
}
/// the reader's word: Hebrew block letters and marks, Latin letters, digits and quotes. The maqaf is no letter of
/// a word: the two words it joins (וַיְהִי־אוֹר) are two words, each found by itself (joined, neither was ever found);
/// nor is the sof pasuq (׃), which ends a sentence, nor the paseq (׀) and the inverted nun, which stand between words
pub fn word_char(c: char) -> bool {
    matches!(c, '\u{0590}'..='\u{05BD}' | '\u{05BF}' | '\u{05C1}' | '\u{05C2}' | '\u{05C4}' | '\u{05C5}' | '\u{05C7}'..='\u{05FF}' | 'a'..='z' | 'A'..='Z' | '0'..='9' | '"' | '\'')
}
/// The words of a line's plain text, as the search counts them, and the sentence each is in (a sentence ends at
/// . : ? ! ;). The one place that says what a word is: the index (corpus.rs) keeps exactly these, by these places.
pub fn words_of(plain: &str) -> (Vec<&str>, Vec<usize>) {
    let mut words: Vec<&str> = vec![];
    let mut sent: Vec<usize> = vec![];
    let mut start: Option<usize> = None;
    let mut sn = 0;
    for (i, c) in plain.char_indices() {
        if word_char(c) {
            if start.is_none() {
                start = Some(i);
            }
            continue;
        }
        if let Some(b) = start.take() {
            words.push(&plain[b..i]);
            sent.push(sn);
        }
        if matches!(c, '.' | ':' | '?' | '!' | ';' | '\u{05C3}') {
            sn += 1;
        }
    }
    if let Some(b) = start {
        words.push(&plain[b..]);
        sent.push(sn);
    }
    (words, sent)
}
/// A line's text as the search reads it: without its tags, and without its notes unless they are asked for.
pub fn plain_of(line: &str, notes: bool) -> String {
    spaces_of(if notes { strip_tags(line) } else { strip_tags(&without_notes(line)) })
}
/// The spaces a book writes by name are spaces: in the Bible a thin one stands beside every paseq and legarmeh
/// (מעשיך &thinsp;׀ ה'), and read as letters it was a word of its own, whose ; ended the sentence, so words on its two
/// sides were never found side by side.
pub fn spaces_of(t: String) -> String {
    if !t.contains('&') {
        return t;
    }
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| Regex::new("&(?:nbsp|thinsp|ensp|emsp|#160|#8201);").unwrap());
    match r.replace_all(&t, " ") {
        std::borrow::Cow::Borrowed(_) => t,
        std::borrow::Cow::Owned(o) => o,
    }
}
fn esc_into(o: &mut String, c: char) {
    match c {
        '&' => o.push_str("&amp;"),
        '<' => o.push_str("&lt;"),
        '>' => o.push_str("&gt;"),
        '"' => o.push_str("&quot;"),
        '\'' => o.push_str("&#39;"),
        c => o.push(c),
    }
}
/// The part of a found word that is marked, as a range of its bytes: the quotation marks around it are not the
/// word. Those that open it, and gershayim that close it, are left out; a geresh at its end is its own (ר', וכו')
/// unless a geresh opened the quotation — this word's own, or `opened`, one of a word before it ('שלום עליכם').
/// A word of such marks alone is marked whole.
pub fn marked_part(w: &str, opened: bool) -> (usize, usize) {
    let quote = |c: char| matches!(c, '"' | '\'' | '׳' | '״');
    let a = w.find(|c: char| !quote(c)).unwrap_or(w.len());
    let opened = opened || w[..a].chars().any(is_geresh);
    let mut b = w.len();
    while let Some(c) = w[a..b].chars().next_back() {
        if quote(c) && (!is_geresh(c) || opened) {
            b -= c.len_utf8();
        } else {
            break;
        }
    }
    if a >= b {
        (0, w.len())
    } else {
        (a, b)
    }
}
fn is_geresh(c: char) -> bool {
    matches!(c, '\'' | '׳')
}
pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        esc_into(&mut o, c);
    }
    o
}

/// A word of a search: its text (alternatives apart by | or או; * = any letters, ? = one letter), and what is
/// allowed on it: prefixes, full or defective spelling, endings.
#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchTerm"))]
pub struct TermIn {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub pre: bool,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub plene: bool,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub suf: bool,
    /// Approximately: a letter or two otherwise (a misprint, a misread scan) still finds it (`=` of the syntax).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub approx: bool,
    /// Other forms of the word's root too, by the grammar's rules (`stem.rs`): the smart search.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub stem: bool,
    /// Forms of the word that are not wanted (the user took them out of the forms found): a line's word that is
    /// one of them is not the word.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub less: Vec<String>,
}

/// What the words may be apart, from one word of the search to the next: the next stands `lo`..`hi` words after
/// it (1 = right after it; a negative number = before it), as Bar-Ilan's [1:4].
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchGap"))]
pub struct Gap {
    pub lo: i32,
    pub hi: i32,
}

/// The letters of a word that are a pattern (any letters, one letter, one or none, letters in turn).
fn is_pattern(a: &str) -> bool {
    a.contains(['*', '?', '~', '('])
}

/// The number of letters added, missing or other between two words (at most `max`+1 is told).
fn edits(a: &[char], b: &[char], max: usize) -> usize {
    if a.len().abs_diff(b.len()) > max {
        return max + 1;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        let mut low = cur[0];
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != cb)).min(prev[j + 1] + 1).min(cur[j] + 1);
            low = low.min(cur[j + 1]);
        }
        if low > max {
            return max + 1;
        }
        prev = cur;
    }
    prev[b.len()]
}

enum Alt {
    Word {
        a: String,
        core: String,
    },
    /// the pattern, and the same as the index's dictionary reads it (no anchors)
    Pattern(Regex, String),
}

/// One search word with its alternatives, as the reader's makeTermMatcher.
pub struct Term {
    pub alts: Vec<String>,
    m: Vec<Alt>,
    pre: bool,
    plene: bool,
    pub suf: bool,
    pub approx: bool,
    /// the roots the word may be of, when other forms of its root are taken too (`TermIn::stem`)
    roots: Vec<String>,
    /// the forms not wanted (`TermIn::less`), normalised and in their order
    less: Vec<String>,
    /// the word as it was given (`spec`)
    src: TermIn,
    memo: RefCell<HashMap<String, bool>>,
}

impl Term {
    pub fn new(t: &TermIn) -> Term {
        // ראשי תיבות in the smart search: letters that stand for words have no root, spelling or endings of their
        // own (ר"ח is not רוח, כרחו), and one the dictionary knows takes a letter joined before it only in the
        // forms the dictionary knows (`abbr::alone`: ב"ד is not לבד, כבד)
        let own;
        let t = if t.stem && crate::abbr::is_abbr(&t.text) {
            own = match crate::abbr::alone(&t.text) {
                Some(text) => TermIn { text, pre: false, stem: false, suf: false, plene: false, ..t.clone() },
                None => TermIn { stem: false, suf: false, plene: false, ..t.clone() },
            };
            &own
        } else {
            t
        };
        let alts: Vec<String> = alt_split().split(&t.text).map(|x| norm_w(x.trim())).filter(|x| !x.is_empty()).collect();
        let m = alts
            .iter()
            .map(|a| {
                if is_pattern(a) {
                    let mut re = String::new();
                    if t.pre {
                        re.push_str(&format!("(?:{})?", PREFIXES.join("|")));
                    }
                    for c in a.chars() {
                        match c {
                            '*' => re.push_str("[א-ת]*"),
                            '?' => re.push_str("[א-ת]"),
                            '~' => re.push_str("[א-ת]?"),
                            // letters in turn: (ס/ש), and @ = no letter
                            '(' => re.push_str("(?:"),
                            ')' => re.push(')'),
                            '/' => re.push('|'),
                            '@' => {}
                            c => re.push_str(&regex::escape(&c.to_string())),
                        }
                    }
                    if t.suf {
                        re.push_str(&format!("(?:{})?", SUFFIXES.join("|")));
                    }
                    Alt::Pattern(Regex::new(&format!("^{re}$")).unwrap_or_else(|_| Regex::new("^$").unwrap()), re)
                } else {
                    Alt::Word { a: a.clone(), core: if t.plene { plene_w(a) } else { a.clone() } }
                }
            })
            .collect();
        let mut m: Vec<Alt> = m;
        let mut roots: Vec<String> = vec![];
        if t.stem {
            for a in alts.iter().filter(|a| !is_pattern(a)) {
                // the word typed in the plural is sought in the singular too, with the additions (נרות: נר, הנר,
                // בנרו): the additions take endings off the books' words only
                if let Some(one) = crate::stem::singular(a) {
                    m.push(Alt::Word { core: if t.plene { plene_w(&one) } else { one.clone() }, a: one });
                }
                for r in crate::stem::of_query(a) {
                    if !roots.contains(&r) {
                        roots.push(r);
                    }
                }
            }
        }
        let mut less: Vec<String> = t.less.iter().map(|w| norm_w(w.trim())).filter(|w| !w.is_empty()).collect();
        less.sort_unstable();
        less.dedup();
        Term { alts, m, pre: t.pre, plene: t.plene, suf: t.suf, approx: t.approx, roots, less, src: t.clone(), memo: RefCell::new(HashMap::new()) }
    }
    /// The word as it was given: another thread makes its own matcher of it (a matcher keeps what it tested, and
    /// so serves one thread).
    pub fn spec(&self) -> TermIn {
        self.src.clone()
    }
    fn sig(&self) -> String {
        format!("{}|{}{}{}{}{}|{}", self.alts.join("\u{1}"), self.pre as u8, self.plene as u8, self.suf as u8, self.approx as u8, self.src.stem as u8, self.less.join("\u{1}"))
    }
    pub fn has_wildcard(&self) -> bool {
        self.alts.iter().any(|a| is_pattern(a))
    }
    /// Can the index give the lines that have the word? Not for a pattern or an approximate word.
    pub fn indexable(&self) -> bool {
        !self.approx && !self.has_wildcard()
    }
    fn test_alt(&self, alt: &Alt, w: &str) -> bool {
        match alt {
            Alt::Pattern(re, _) => re.is_match(w),
            Alt::Word { a, core } => {
                let wl = len(w);
                // the word, and what is left of it without each prefix (marked)
                let mut cands: Vec<(&str, bool)> = vec![(w, false)];
                if self.pre {
                    for p in PREFIXES {
                        if wl > len(p) + 1 && w.starts_with(p) {
                            cands.push((&w[p.len()..], true));
                        }
                    }
                }
                let ends_ht = a.ends_with('ה') || a.ends_with('ת');
                let a_cut: Option<&str> = if self.suf && ends_ht { a.char_indices().last().map(|(i, _)| &a[..i]) } else { None };
                for (c, after_prefix) in cands {
                    // a ו that begins the word sought stands only at the beginning of a word: after a prefix it is
                    // written twice (הוועד); a single one there is a letter of another word (שב־ועות is not ועת)
                    if after_prefix && a.starts_with('ו') && c.starts_with('ו') && !c.starts_with("וו") {
                        continue;
                    }
                    let cl = len(c);
                    // the word, and the word without each ending (with the ending)
                    let mut forms: Vec<(&str, &str)> = vec![(c, "")];
                    if self.suf {
                        for s in SUFFIXES {
                            if cl > len(s) + 1 && c.ends_with(s) {
                                forms.push((&c[..c.len() - s.len()], s));
                            }
                        }
                    }
                    for (fm, ending) in forms {
                        let same = if self.plene { plene_w(fm) == *core && plene_same(fm, a) } else { fm == a };
                        if same {
                            return true;
                        }
                        if self.approx && self.near(fm, a) {
                            return true;
                        }
                        // a word that ends with ה takes another ending in its place when that begins with ת, ו or
                        // י (חנוכה: חנוכת, חנוכות; שנה: שנים), one that ends with ת the plural's (חטאת: חטאות). Any
                        // ending once fitted, and the cut word by itself: שבת found שב, שבו, שבא, שבהם
                        if let Some(cut) = a_cut {
                            let fits = if a.ends_with('ה') { ending.starts_with(['ת', 'ו', 'י']) } else { ending.starts_with("ות") };
                            if fm == cut && fits {
                                return true;
                            }
                        }
                    }
                }
                false
            }
        }
    }
    /// Patterns (regular expressions over a whole word) that together take every word this term takes, and
    /// maybe others: each word they find in a dictionary is still tested (`test`). None when no pattern says it
    /// (a word sought approximately): then every word of the dictionary is tested.
    pub fn dict_patterns(&self) -> Option<Vec<String>> {
        if self.approx && self.m.iter().any(|m| matches!(m, Alt::Word { .. })) {
            return None;
        }
        let pre = if self.pre { format!("(?:{})?", PREFIXES.join("|")) } else { String::new() };
        let suf = if self.suf { format!("(?:{})?", SUFFIXES.join("|")) } else { String::new() };
        let roots = self.roots.iter().map(|r| crate::stem::dict_pattern(r));
        Some(
            self.m
                .iter()
                .map(|m| match m {
                    Alt::Pattern(_, body) => body.clone(),
                    Alt::Word { a, core } => {
                        // full or defective spelling: ו and י may stand between the letters
                        let mut x = String::new();
                        if self.plene {
                            for (i, c) in core.chars().enumerate() {
                                if i > 0 {
                                    x.push_str("[וי]*");
                                }
                                x.push_str(&regex::escape(&c.to_string()));
                            }
                        } else {
                            x = regex::escape(a);
                        }
                        // with endings, a word that ends with ה or ת is also found without it
                        if self.suf && (a.ends_with('ה') || a.ends_with('ת')) && len(a) > 1 {
                            let cut: String = a.chars().take(len(a) - 1).collect();
                            x = format!("(?:{x}|{})", regex::escape(&cut));
                        }
                        format!("{pre}{x}{suf}")
                    }
                })
                .chain(roots)
                .collect(),
        )
    }
    /// How near a (normalised) word the term takes is to the word typed: 3 = letter for letter, 2 = by the
    /// additions (prefixes, spelling, endings, a pattern), 1 = only another form of its root.
    pub fn grade(&self, w: &str) -> u8 {
        if self.typed(w) {
            3
        } else if self.roots.is_empty() || self.m.iter().any(|alt| self.test_alt(alt, w)) {
            2
        } else {
            1
        }
    }
    /// Is this (normalised) word the word as it was typed (one of the alternatives, letter for letter)?
    pub fn typed(&self, w: &str) -> bool {
        self.alts.iter().any(|a| a == w)
    }
    /// Approximately the word: a letter otherwise in a word of 3 to 6 letters, two in a longer one (never a
    /// word shorter than the one sought by more than that, and a word of one or two letters only as it is).
    fn near(&self, w: &str, a: &str) -> bool {
        let (wa, aa): (Vec<char>, Vec<char>) = (w.chars().collect(), a.chars().collect());
        if aa.len() < 3 {
            return false;
        }
        let max = if aa.len() <= 6 { 1 } else { 2 };
        edits(&wa, &aa, max) <= max
    }
    /// Is this (normalised) word one of the term's forms?
    pub fn test(&self, w: &str) -> bool {
        if let Some(r) = self.memo.borrow().get(w) {
            return *r;
        }
        let r = self.less.binary_search_by(|x| x.as_str().cmp(w)).is_err() && (self.m.iter().any(|alt| self.test_alt(alt, w)) || (!self.roots.is_empty() && crate::stem::same(&self.roots, w)));
        let mut memo = self.memo.borrow_mut();
        if memo.len() < 300_000 {
            memo.insert(w.to_string(), r);
        }
        r
    }
}

/// One place per word, each word at most `dist` words from the word found next to it (in order, if asked); the
/// places closest together. (Until Dec 2026 the rule was the whole span: `dist` times the gaps between the words,
/// so four words at "20" could stand 56 words from one another.)
pub fn proximity(pos: &[Vec<usize>], dist: usize, order: bool) -> Option<Vec<usize>> {
    let n = pos.len();
    if n == 1 {
        return Some(vec![pos[0][0]]);
    }
    struct Best {
        span: i64,
        pick: Option<Vec<usize>>,
    }
    fn rec(i: usize, picked: &mut Vec<usize>, pos: &[Vec<usize>], dist: usize, order: bool, best: &mut Best) {
        let n = pos.len();
        if best.span == 0 {
            return;
        }
        if i == n {
            let mn = *picked.iter().min().unwrap() as i64;
            let mx = *picked.iter().max().unwrap() as i64;
            let span = mx - mn - (n as i64 - 1);
            let mut by_place = picked.clone();
            by_place.sort_unstable();
            // each word within `dist` words of the word found next to it (words between them), each at its own place
            let near = by_place.windows(2).all(|p| p[1] > p[0] && p[1] - p[0] - 1 <= dist);
            if near && span < best.span {
                best.span = span;
                best.pick = Some(picked.clone());
            }
            return;
        }
        for &p in &pos[i] {
            if order && i > 0 && p <= picked[i - 1] {
                continue;
            }
            if !picked.is_empty() && (p as i64 - picked[0] as i64).unsigned_abs() as usize > (dist + 1) * n {
                continue;
            }
            picked.push(p);
            rec(i + 1, picked, pos, dist, order, best);
            picked.pop();
            if pos[i].len() > 30 && best.pick.is_some() {
                break;
            }
        }
    }
    let mut best = Best { span: i64::MAX, pick: None };
    rec(0, &mut Vec::new(), pos, dist, order, &mut best);
    best.pick
}

/// One place for each word, each at its distance from the word before it (`gaps`, the last one again for the
/// words past them); the places closest together.
pub fn chain(pos: &[Vec<usize>], gaps: &[Gap]) -> Option<Vec<usize>> {
    fn gap(gaps: &[Gap], i: usize) -> Gap {
        gaps.get(i).or(gaps.last()).copied().unwrap_or(Gap { lo: 1, hi: 1 })
    }
    fn rec(i: usize, picked: &mut Vec<usize>, pos: &[Vec<usize>], gaps: &[Gap], cost: i64, best: &mut (i64, Option<Vec<usize>>), work: &mut usize) {
        if i == pos.len() {
            if cost < best.0 {
                *best = (cost, Some(picked.clone()));
            }
            return;
        }
        let g = gap(gaps, i - 1);
        let prev = picked[i - 1] as i64;
        for &p in &pos[i] {
            *work += 1;
            if *work > 200_000 || best.0 == 0 {
                return;
            }
            let d = p as i64 - prev;
            if d == 0 || d < g.lo as i64 || d > g.hi as i64 || picked.contains(&p) {
                continue;
            }
            picked.push(p);
            rec(i + 1, picked, pos, gaps, cost + d.abs() - 1, best, work);
            picked.pop();
        }
    }
    let mut best: (i64, Option<Vec<usize>>) = (i64::MAX, None);
    let mut work = 0;
    for &p in pos.first()? {
        let mut picked = vec![p];
        rec(1, &mut picked, pos, gaps, 0, &mut best, &mut work);
        if best.0 == 0 || work > 200_000 {
            break;
        }
    }
    best.1
}

/// One place for each word, anywhere in the line, each its own place.
fn anywhere(pos: &[Vec<usize>]) -> Option<Vec<usize>> {
    let mut picked: Vec<usize> = vec![];
    for ps in pos {
        picked.push(*ps.iter().find(|p| !picked.contains(p))?);
    }
    Some(picked)
}

/// One place for each word, all in one sentence (`sent`: the sentence of the word at a place), the first such sentence.
fn in_one_sentence(pos: &[Vec<usize>], sent: &dyn Fn(usize) -> usize) -> Option<Vec<usize>> {
    let mut ids: Vec<usize> = pos.first()?.iter().map(|&p| sent(p)).collect();
    ids.dedup();
    'next: for s in ids {
        let mut picked: Vec<usize> = vec![];
        for ps in pos {
            match ps.iter().find(|&&p| sent(p) == s && !picked.contains(&p)) {
                Some(&p) => picked.push(p),
                None => continue 'next,
            }
        }
        return Some(picked);
    }
    None
}

/// A search in the books, as the search form makes it.
#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SearchQuery"))]
pub struct QueryIn {
    /// 'par' = lines like the passage `par` (parallels); any other = the words of `terms`.
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub terms: Vec<TermIn>,
    /// Words that must not be in the line.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<String>"))]
    pub not: String,
    /// All the words within so many words of each other ([`proximity`]).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<usize>"))]
    pub dist: usize,
    /// The words in the order they were typed.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub order: bool,
    /// The lines' notes are searched too.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub notes: bool,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<String>"))]
    pub par: String,
    /// Words that must not be in the line, each with its own additions (the syntax's -word).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<TermIn>>"))]
    pub nots: Vec<TermIn>,
    /// From each word to the next, how far apart (the syntax's [1:4]); none = by `dist` and `order`.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<Gap>>"))]
    pub gaps: Vec<Gap>,
    /// The headings are searched too (a heading is found as a line is).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub heads: bool,
    /// 'sent' = all the words in one sentence, 'line' = anywhere in the line, in any order; '' = by the gaps.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<String>"))]
    pub range: String,
    /// The smart search: not every word must be found (`smart_need`), the words stand near one another in the
    /// line (`SMART_GAP`), and a line answers better the more of the words it has, the nearer each is to the word
    /// typed (`Term::grade`) and the closer they stand (`Search::relevance_smart`).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub smart: bool,
    /// The smart search: what each word weighs (a rare word more than a common one), so the word left out is the
    /// common one. The engine fills it from the index (`Corpus::found`); without it the words weigh alike.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<u8>>"))]
    pub weights: Vec<u8>,
    /// The smart search: only lines that have every word. The engine searches so first, and adds the lines that
    /// lack a word only where these are few (`SMART_PLENTY`, `Corpus::found`).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub whole: bool,
    /// The smart search: other wordings of the words that the user chose to search too — a reading of an
    /// abbreviation typed, or the abbreviation of words typed (`abbr.rs`; the sure ones are searched by themselves).
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub open: Vec<String>,
}

/// The place of a word of the search that the line does not have (the smart search).
pub const MISSING: usize = usize::MAX;
/// The smart search: how many words may stand between two words found next to each other.
pub const SMART_GAP: usize = 30;
/// With this many lines that have every word of a smart search, lines that lack a word are not added.
pub const SMART_PLENTY: u64 = 200;
/// The smart search: how many of `n` words a line must have. One or two words: both; up to five: all but one;
/// more: all but two.
pub fn smart_need(n: usize) -> usize {
    match n {
        0..=2 => n,
        3..=5 => n - 1,
        _ => n - 2,
    }
}

/// The smart search's weights of the words, from the number of lines each stands in: the commonest word weighs
/// 1, a word in half as many lines 2, a quarter 3 … up to 6 (and 1 for a word no line has).
pub fn smart_weights(lines: &[u64]) -> Vec<u8> {
    let most = lines.iter().copied().max().unwrap_or(0);
    lines.iter().map(|&n| if n == 0 { 1 } else { (1.0 + ((most + 1) as f64 / (n + 1) as f64).log2().round()).clamp(1.0, 6.0) as u8 }).collect()
}

/// The smart search's places: `pos` = where each word of the search stands in the line (none for a word the line
/// lacks) → one place for each word found, `MISSING` for the others. The words found stand in one stretch of the
/// line (no more than `SMART_GAP` words between neighbours); of the stretches, the one whose words weigh most,
/// and in it the places closest together.
pub fn place_smart(pos: &[Vec<usize>], need: usize, weights: &[u8]) -> Option<Vec<usize>> {
    let n = pos.len();
    let wt = |i: usize| -> u32 {
        if weights.len() == n {
            weights[i].max(1) as u32
        } else {
            1
        }
    };
    let mut ev: Vec<(usize, usize)> = pos.iter().enumerate().flat_map(|(i, ps)| ps.iter().map(move |&p| (p, i))).collect();
    if ev.is_empty() {
        return None;
    }
    ev.sort_unstable();
    // the best stretch: (its words' weight, how many words, where it begins and ends among `ev`)
    let mut best: Option<(u32, usize, usize, usize)> = None;
    let mut a = 0;
    for b in 1..=ev.len() {
        if b < ev.len() && ev[b].0 - ev[b - 1].0 <= SMART_GAP + 1 {
            continue;
        }
        let mut has = vec![false; n];
        for e in &ev[a..b] {
            has[e.1] = true;
        }
        let cnt = has.iter().filter(|x| **x).count();
        let w: u32 = (0..n).filter(|&i| has[i]).map(wt).sum();
        if cnt >= need && best.is_none_or(|x| (w, cnt) > (x.0, x.1)) {
            best = Some((w, cnt, a, b));
        }
        a = b;
    }
    let (_, cnt, a, b) = best?;
    let ev = &ev[a..b];
    // the shortest run of the stretch that has all its words
    let mut have = vec![0usize; n];
    let mut kinds = 0;
    let mut run = (0, ev.len() - 1);
    let mut l = 0;
    for r in 0..ev.len() {
        have[ev[r].1] += 1;
        if have[ev[r].1] == 1 {
            kinds += 1;
        }
        while kinds == cnt {
            if ev[r].0 - ev[l].0 < ev[run.1].0 - ev[run.0].0 {
                run = (l, r);
            }
            have[ev[l].1] -= 1;
            if have[ev[l].1] == 0 {
                kinds -= 1;
            }
            l += 1;
        }
    }
    // a place for each word, each its own (two words of the search may be one word of the line: one of them has it)
    let mut hit = vec![MISSING; n];
    let mut taken: Vec<usize> = vec![];
    for &(p, i) in &ev[run.0..=run.1] {
        if hit[i] == MISSING && !taken.contains(&p) {
            hit[i] = p;
            taken.push(p);
        }
    }
    (taken.len() >= need).then_some(hit)
}

/// A search, ready to test lines.
pub struct Search {
    pub q: QueryIn,
    pub terms: Vec<Term>,
    not: Vec<Term>,
    /// parallels: the passage's words (normalised), and the matcher made of them
    pub par_words: Vec<String>,
    par: Option<Par>,
    nw: RefCell<HashMap<String, String>>,
}

/// The reader's idxWords for a pasted passage: Hebrew letters only, words of two letters or more.
fn idx_words(plain: &str) -> Vec<String> {
    let clean: String = plain
        .chars()
        .filter_map(|c| match c {
            '\u{05BE}' => Some(' '),
            '\u{0591}'..='\u{05C7}' => None,
            '"' | '\'' | '׳' | '״' | '`' => None,
            c => Some(c),
        })
        .collect();
    clean.split(|c: char| !('א'..='ת').contains(&c)).filter(|w| len(w) >= 2).map(str::to_string).collect()
}

pub struct Hit {
    pub snip: String,
    pub score: usize,
    /// The word found for each word of the search, in their order (empty: the line lacks that word, the smart
    /// search); for parallels, the words found.
    pub words: Vec<String>,
    /// How well the line answers the search, for sorting by relevance: the words as they were typed (not only
    /// by their additions) and close together score higher; for parallels, the passage's words in it, a rare one more.
    pub rel: u32,
}

/// The search for parallels, by letters ("seed and extend"): the passage and the line are written as their
/// letters only (no niqqud, no final forms, ו and י past a word's first letter left out, no spaces, so a word
/// split or joined otherwise still matches); a pair of neighbouring words that both share (a seed) is extended
/// letter by letter to each side for as long as the two texts go on alike, a letter added, missing or another
/// costing a point (`extend`). Pieces found so, in the passage's order and near one another in the line, are one
/// parallel (`Par::chain`): a passage quoted without some of its words is found too. The line is a parallel when it
/// holds enough letters (`need`); and, besides, a line that has all the passage's words near one another
/// (`Par::all_words`), for words remembered and not quoted. A parallel of rare words answers better than one of
/// common phrases (`weights`).
struct Par {
    /// the passage's words, loose (`loose_w`)
    words: Vec<String>,
    /// its letters, and where each word begins in them
    letters: Vec<char>,
    rev: Vec<char>,
    start: Vec<usize>,
    /// the runs of words that may begin a match, by their first two words → (where the run begins in the
    /// passage, its number of words)
    seeds: HashMap<(String, String), Vec<(usize, usize)>>,
    /// every two neighbouring words of the passage → where they stand in it: in a line that a seed begins, the other
    /// pieces it shares with the passage are found by these too
    pairs: HashMap<(String, String), Vec<usize>>,
    /// what each word of the passage weighs (a rare word more than a common one); empty: alike
    weights: Vec<u8>,
    need: i32,
}

/// A piece the line shares with the passage: its letters in the line and in the passage (from, to), its score, and
/// whether a seed stands in it (a piece of very common words alone makes no parallel).
#[derive(Clone, Copy)]
struct Piece {
    line: (usize, usize),
    pass: (usize, usize),
    score: i32,
    seed: bool,
}

/// Parallels: how many letters of the line may stand between two pieces of one parallel (some twenty words), and
/// what each such break costs.
const PAR_BREAK: usize = 80;
const PAR_JOIN: i32 = 2;
/// Parallels: a line that has all the passage's words, though not one after the other, is found when they stand
/// within this many words.
pub const PAR_NEAR: usize = 100;

/// Whether a word that begins at the letter `at` stands, half of it or more, in the letters of `piece` (a piece may
/// go on a letter or two into the next word, when they happen to be alike).
fn half_in(at: usize, w: &str, piece: (usize, usize)) -> bool {
    let n = w.chars().count();
    let both = (at + n).min(piece.1).saturating_sub(at.max(piece.0));
    n > 0 && both * 2 >= n
}

/// Of the places of several words in a line (`pos`, each word's in order), the shortest stretch that holds one of
/// each: from which place to which.
pub fn shortest_with_all(pos: &[Vec<usize>]) -> Option<(usize, usize)> {
    let mut cur = vec![0usize; pos.len()];
    let mut best: Option<(usize, usize)> = None;
    loop {
        let (mut lo, mut hi, mut who) = (usize::MAX, 0, 0);
        for (i, p) in pos.iter().enumerate() {
            let Some(&x) = p.get(cur[i]) else { return best };
            if x < lo {
                (lo, who) = (x, i);
            }
            hi = hi.max(x);
        }
        if lo == usize::MAX {
            return None;
        }
        if best.is_none_or(|(a, b)| hi - lo < b - a) {
            best = Some((lo, hi));
        }
        cur[who] += 1;
    }
}

/// letters and where each word begins
fn letters_of(words: &[String]) -> (Vec<char>, Vec<usize>) {
    let mut l = vec![];
    let mut st = vec![];
    for w in words {
        st.push(l.len());
        l.extend(w.chars());
    }
    (l, st)
}

/// How far `b` goes on as `a` from their beginnings: the best score of an alignment of a beginning of each
/// (a letter alike +1, another letter, one added or one missing −1; at most 3 letters out of step), stopping
/// once it falls 5 below the best; and the letters of each that it took.
fn extend(a: &[char], b: &[char]) -> (i32, usize, usize) {
    const W: usize = 3;
    const X: i32 = 5;
    const NEG: i32 = i32::MIN / 2;
    let width = 2 * W + 1;
    // row i, place d: the cell (i, j = i + d - W)
    let mut prev = vec![NEG; width];
    for (d, c) in prev.iter_mut().enumerate() {
        if d >= W && d - W <= b.len() {
            *c = -((d - W) as i32);
        }
    }
    let (mut best, mut bi, mut bj) = (0, 0, 0);
    for i in 1..=a.len() {
        let mut cur = vec![NEG; width];
        let mut row = NEG;
        for d in 0..width {
            let Some(j) = (i + d).checked_sub(W) else { continue };
            if j > b.len() {
                continue;
            }
            let mut h = if j == 0 { -(i as i32) } else { NEG };
            if j >= 1 && prev[d] > NEG {
                h = h.max(prev[d] + if a[i - 1] == b[j - 1] { 1 } else { -1 });
            }
            if d + 1 < width && prev[d + 1] > NEG {
                h = h.max(prev[d + 1] - 1);
            }
            if d >= 1 && j >= 1 && cur[d - 1] > NEG {
                h = h.max(cur[d - 1] - 1);
            }
            cur[d] = h;
            row = row.max(h);
            if h > best {
                (best, bi, bj) = (h, i, j);
            }
        }
        if row < best - X {
            break;
        }
        prev = cur;
    }
    (best, bi, bj)
}

impl Par {
    fn new(words: &[String]) -> Par {
        let words: Vec<String> = words.iter().map(|w| loose_w(w)).collect();
        let (letters, start) = letters_of(&words);
        let rev = letters.iter().rev().copied().collect();
        // a short passage need not be matched whole: about two thirds of it, and 12 letters (some three words) at most
        let need = ((letters.len() * 3).div_ceil(5)).min(12) as i32;
        let mut p = Par { words, letters, rev, start, seeds: HashMap::new(), pairs: HashMap::new(), weights: vec![], need };
        for i in 0..p.words.len().saturating_sub(1) {
            p.pairs.entry((p.words[i].clone(), p.words[i + 1].clone())).or_default().push(i);
        }
        let all: Vec<(usize, usize)> = (0..p.words.len().saturating_sub(1)).map(|i| (i, 2)).collect();
        p.seeds_from(&all);
        p
    }
    /// The seeds: runs of words of the passage (where it begins, how many words, at least 2).
    fn seeds_from(&mut self, runs: &[(usize, usize)]) {
        self.seeds.clear();
        for &(i, n) in runs {
            if n >= 2 && i + n <= self.words.len() {
                self.seeds.entry((self.words[i].clone(), self.words[i + 1].clone())).or_default().push((i, n));
            }
        }
    }
    /// Whether the line's words from `k` on are the seed's.
    fn seed_at(&self, lw: &[String], k: usize, i: usize, n: usize) -> bool {
        k + n <= lw.len() && (2..n).all(|x| lw[k + x] == self.words[i + x])
    }
    /// The pieces the line shares with the passage, by their places in the line; none when no seed stands in it.
    fn pieces(&self, lw: &[String], ll: &[char], lst: &[usize]) -> Vec<Piece> {
        let pair = |k: usize| (lw[k].clone(), lw[k + 1].clone());
        let n = lw.len().saturating_sub(1);
        let seeds: Vec<bool> = (0..n).map(|k| self.seeds.get(&pair(k)).is_some_and(|at| at.iter().any(|&(i, n)| self.seed_at(lw, k, i, n)))).collect();
        if !seeds.contains(&true) {
            return vec![];
        }
        let lrev: Vec<char> = ll.iter().rev().copied().collect();
        let mut found: Vec<Piece> = vec![];
        for k in 0..n {
            let Some(at) = self.pairs.get(&pair(k)) else { continue };
            let ls = lst[k];
            let inside = found.iter_mut().filter(|p| p.line.0 <= ls && ls < p.line.1);
            let mut known = false;
            for p in inside {
                p.seed |= seeds[k];
                known = true;
            }
            if known {
                continue;
            }
            let mut best: Option<Piece> = None;
            for &i in at {
                let ps = self.start[i];
                let sl: usize = self.words[i..i + 2].iter().map(|w| w.chars().count()).sum();
                let (rs, ra, rb) = extend(&self.letters[ps + sl..], &ll[ls + sl..]);
                let (lsc, la, lb) = extend(&self.rev[self.letters.len() - ps..], &lrev[ll.len() - ls..]);
                let score = sl as i32 + rs + lsc;
                if best.is_none_or(|b| score > b.score) {
                    best = Some(Piece { line: (ls - lb, ls + sl + rb), pass: (ps - la, ps + sl + ra), score, seed: seeds[k] });
                }
            }
            found.extend(best);
        }
        found.sort_by_key(|p| p.line);
        found
    }
    /// The best parallel of the pieces: pieces that follow one another in the passage as in the line, the words
    /// between them left out, added or changed.
    fn chain(&self, ps: &[Piece]) -> Option<Vec<Piece>> {
        // the best chain that ends at each piece: (score, a seed in it, the piece before)
        let mut end: Vec<(i32, bool, Option<usize>)> = vec![];
        for (i, p) in ps.iter().enumerate() {
            let mut b = (p.score, p.seed, None);
            for (j, q) in ps[..i].iter().enumerate() {
                if q.line.1 <= p.line.0 + 2 && p.line.0.saturating_sub(q.line.1) <= PAR_BREAK && q.pass.1 <= p.pass.0 + 2 {
                    let (s, seed) = (end[j].0 + p.score - PAR_JOIN, end[j].1 || p.seed);
                    if (seed, s) > (b.1, b.0) {
                        b = (s, seed, Some(j));
                    }
                }
            }
            end.push(b);
        }
        let last = (0..ps.len()).filter(|&i| end[i].1 && end[i].0 >= self.need).max_by_key(|&i| (end[i].0, std::cmp::Reverse(i)))?;
        let mut out = vec![ps[last]];
        let mut at = last;
        while let Some(j) = end[at].2 {
            out.push(ps[j]);
            at = j;
        }
        out.reverse();
        Some(out)
    }
    fn weight(&self, i: usize) -> u32 {
        self.weights.get(i).copied().unwrap_or(1).max(1) as u32
    }
    /// The places in the line of each of the passage's words, when it has them all near one another in any order, and
    /// how well it answers: always less than the same words quoted.
    fn all_words(&self, lw: &[String]) -> Option<(Vec<Vec<usize>>, u32)> {
        let mut own: Vec<(&String, u32)> = vec![];
        for (i, w) in self.words.iter().enumerate() {
            if !own.iter().any(|x| x.0 == w) {
                own.push((w, self.weight(i)));
            }
        }
        let mut pos: Vec<Vec<usize>> = vec![];
        for (w, _) in &own {
            let at: Vec<usize> = (0..lw.len()).filter(|&k| lw[k] == **w).collect();
            if at.is_empty() {
                return None;
            }
            pos.push(at);
        }
        let (a, b) = shortest_with_all(&pos)?;
        if b - a > PAR_NEAR {
            return None;
        }
        let sum: u32 = own.iter().map(|x| x.1).sum();
        let rel = sum * 3 + sum * 5 * own.len() as u32 / (b - a + 1) as u32;
        for p in &mut pos {
            p.retain(|k| (a..=b).contains(k));
        }
        Some((pos, rel))
    }
    /// The line's words (normalised) that hold a parallel, how many they are and how well the line answers; None
    /// when it has none.
    fn test(&self, nw: &[String]) -> Option<(Vec<usize>, usize, u32)> {
        let lw: Vec<String> = nw.iter().map(|w| loose_w(w)).collect();
        let (ll, lst) = letters_of(&lw);
        let mut left = self.pieces(&lw, &ll, &lst);
        let mut hits: Vec<usize> = vec![];
        let (mut most, mut rel) = (0, 0);
        // (a line may quote the passage more than once)
        while let Some(c) = self.chain(&left) {
            let mut n = 0;
            for (k, w) in lw.iter().enumerate() {
                if c.iter().any(|p| half_in(lst[k], w, p.line)) {
                    n += 1;
                    if !hits.contains(&k) {
                        hits.push(k);
                    }
                }
            }
            let mut r = 0;
            for (i, w) in self.words.iter().enumerate() {
                if c.iter().any(|p| half_in(self.start[i], w, p.pass)) {
                    r += self.weight(i) * 10;
                }
            }
            most = most.max(n);
            rel = rel.max(r.saturating_sub(3 * (c.len() as u32 - 1)));
            left.retain(|p| !c.iter().any(|q| q.line == p.line));
        }
        // a line that has all the words: those the pieces did not reach are marked too, and it answers a little better
        if let Some((pos, r)) = self.all_words(&lw) {
            for p in &pos {
                if !p.iter().any(|k| hits.contains(k)) {
                    hits.extend(p.first());
                }
            }
            most = most.max(pos.len());
            rel = rel.max(r) + (0..self.words.len()).map(|i| self.weight(i)).sum::<u32>();
        }
        if hits.is_empty() {
            return None;
        }
        hits.sort_unstable();
        Some((hits, most, rel))
    }
}

impl Search {
    pub fn new(q: QueryIn) -> Result<Search, String> {
        if q.mode == "par" {
            let par_words: Vec<String> = idx_words(&q.par).iter().map(|w| norm_w(w)).collect();
            if par_words.len() < 4 {
                return Err("יש להדביק לפחות 4 מילים".into());
            }
            let par = Some(Par::new(&par_words));
            return Ok(Search { q, terms: vec![], not: vec![], par_words, par, nw: Default::default() });
        }
        let terms: Vec<Term> = q.terms.iter().filter(|t| !t.text.trim().is_empty()).map(Term::new).collect();
        if terms.is_empty() {
            return Err("לא הוקלדו מילים".into());
        }
        let mut not: Vec<Term> = q.not.split_whitespace().map(|w| Term::new(&TermIn { text: w.into(), pre: true, plene: true, suf: true, approx: false, stem: false, less: vec![] })).collect();
        not.extend(q.nots.iter().filter(|t| !t.text.trim().is_empty()).map(Term::new));
        Ok(Search { q, terms, not, par_words: vec![], par: None, nw: Default::default() })
    }
    pub fn is_par(&self) -> bool {
        self.q.mode == "par"
    }
    /// Parallels: the runs of the passage's words that may begin a match, as (first word, number of words).
    /// A pair found in very many lines of the library (אמר רבי, את השמים) begins none by itself: a line sharing
    /// only it with the passage is no parallel; it still counts inside a match that a rarer run began.
    /// `weights`: what each word of the passage weighs (`smart_weights`).
    pub fn par_seeds(&mut self, runs: &[(usize, usize)], weights: &[u8]) {
        if let Some(p) = self.par.as_mut() {
            p.seeds_from(runs);
            p.weights = weights.to_vec();
        }
    }
    fn nw_of(&self, w: &str) -> String {
        if let Some(r) = self.nw.borrow().get(w) {
            return r.clone();
        }
        let r = norm_w(w);
        let mut m = self.nw.borrow_mut();
        if m.len() < 400_000 {
            m.insert(w.to_string(), r.clone());
        }
        r
    }
    /// The reader's test of one line of a book (the line as it is written, with its tags).
    pub fn test_line(&self, line: &str) -> Option<Hit> {
        let plain = plain_of(line, self.q.notes);
        if plain.trim().is_empty() {
            return None;
        }
        let (words, sent) = words_of(&plain);
        let nw: Vec<String> = words.iter().map(|w| self.nw_of(w)).collect();
        let (hit, score, rel): (Vec<usize>, usize, u32) = if let Some(p) = &self.par {
            p.test(&nw)?
        } else {
            let pos: Vec<Vec<usize>> = self.terms.iter().map(|t| (0..nw.len()).filter(|&k| t.test(&nw[k])).collect()).collect();
            if pos.iter().filter(|a| !a.is_empty()).count() < self.need() {
                return None;
            }
            if !self.not.is_empty() && nw.iter().any(|w| self.not.iter().any(|t| t.test(w))) {
                return None;
            }
            let mut hit = self.place(&pos, &|p| sent[p])?;
            // one word: the place it stands as it was typed, when it does (the line is ranked by it)
            if self.terms.len() == 1 {
                let t = &self.terms[0];
                if let Some(&k) = pos[0].iter().find(|&&k| t.typed(&nw[k])).or_else(|| if self.q.smart { pos[0].iter().find(|&&k| t.grade(&nw[k]) == 2) } else { None }) {
                    hit[0] = k;
                }
            }
            let grades: Vec<u8> = hit.iter().zip(&self.terms).map(|(&k, t)| if k == MISSING { 0 } else { t.grade(&nw[k]) }).collect();
            let rel = self.rel_of(&hit, &grades);
            (hit, 0, rel)
        };
        // (the smart search: a word the line lacks has no place; among the words found it is an empty one, so each
        // word found still stands at the place of its word of the search)
        let all = hit;
        let hit: Vec<usize> = all.iter().copied().filter(|&k| k != MISSING).collect();
        let lo = hit.iter().min().unwrap().saturating_sub(12);
        let hi = (hit.iter().max().unwrap() + 13).min(words.len());
        let hs: HashSet<usize> = hit.iter().copied().collect();
        // the words around as they are written, with what stands between them (punctuation, brackets)
        let at = |k: usize| words[k].as_ptr() as usize - plain.as_ptr() as usize;
        let space = |c: char| c.is_whitespace();
        // (the space before may be wider than a byte: a non-breaking space, a thin one)
        let start = if lo == 0 { 0 } else { plain[..at(lo)].char_indices().rev().find(|&(_, c)| space(c)).map(|(p, c)| p + c.len_utf8()).unwrap_or(0) };
        let last = at(hi - 1) + words[hi - 1].len();
        let end = if hi == words.len() { plain.len() } else { plain[last..].find(space).map(|p| last + p).unwrap_or(plain.len()) };
        let mut snip = String::new();
        if lo > 0 {
            snip.push_str("… ");
        }
        // (where a tag stood there may be several spaces: one is written)
        let between = |snip: &mut String, t: &str| {
            let mut was = snip.is_empty() || snip.ends_with(' ');
            for c in t.chars() {
                if c.is_whitespace() {
                    if !was {
                        snip.push(' ');
                    }
                    was = true;
                } else {
                    esc_into(snip, c);
                    was = false;
                }
            }
        };
        let mut cur = start;
        // a mark is open: the word before was found too. Found words that stand side by side are ONE mark, with the
        // space between them, and the quotation marks around a found word stay outside its mark (the owner's wish)
        let mut open = false;
        // a quotation opened by a geresh is still open: the geresh that ends a word then closes it
        let mut quoted = false;
        for k in lo..hi {
            let gap = &plain[cur..at(k)];
            let w = words[k];
            let found = hs.contains(&k);
            quoted = quoted || w.starts_with(is_geresh);
            let (a, b) = if found { marked_part(w, quoted) } else { (0, w.len()) };
            if quoted && w.len() > 1 && w.ends_with(is_geresh) {
                quoted = false;
            }
            let joined = open && found && a == 0 && gap.chars().all(|c| c.is_whitespace() || c == '\u{05BE}');
            if open && !joined {
                snip.push_str("</mark>");
                open = false;
            }
            between(&mut snip, gap);
            if found {
                snip.push_str(&esc(&w[..a]));
                if !open {
                    snip.push_str("<mark>");
                    open = true;
                }
                snip.push_str(&esc(&w[a..b]));
                if b < w.len() {
                    snip.push_str("</mark>");
                    open = false;
                    snip.push_str(&esc(&w[b..]));
                }
            } else {
                snip.push_str(&esc(w));
            }
            cur = at(k) + w.len();
        }
        if open {
            snip.push_str("</mark>");
        }
        between(&mut snip, &plain[cur..end]);
        let kept = snip.trim_end().len();
        snip.truncate(kept);
        // a character the book itself writes as an entity (&amp; &quot;) stays one, not escaped a second time
        if snip.contains("&amp;") {
            static E: OnceLock<Regex> = OnceLock::new();
            let e = E.get_or_init(|| Regex::new(r"&amp;(amp|quot|lt|gt|nbsp|apos|#[0-9]{1,6}|#x[0-9a-fA-F]{1,5});").unwrap());
            if e.is_match(&snip) {
                snip = e.replace_all(&snip, "&$1;").into_owned();
            }
        }
        if hi < words.len() {
            snip.push_str(" …");
        }
        Some(Hit { snip, score, words: all.iter().map(|&k| if k == MISSING { String::new() } else { words[k].to_string() }).collect(), rel })
    }
    /// The places of the search's words in a line, one a word, by the search's rule (their distance and order, the
    /// gaps between them, one sentence, or anywhere in the line): `pos` = the places each word of the search stands
    /// at, `sent` = the sentence of the word at a place. The index's own search (ixfind.rs) decides by this too.
    pub fn place(&self, pos: &[Vec<usize>], sent: &dyn Fn(usize) -> usize) -> Option<Vec<usize>> {
        self.placer().place(pos, sent)
    }
    /// The search's rule alone (several threads may decide by it at once; the search itself keeps what it tested).
    pub fn placer(&self) -> Placer<'_> {
        Placer { q: &self.q }
    }
    /// How well the words found at `hit` answer the search: 0–10 for the words found as they were typed (`exact`
    /// of them), 10 more when they stand side by side (5 when one or two words apart), 2 more in the order typed.
    pub fn relevance(hit: &[usize], exact: usize) -> u32 {
        let n = hit.len().max(1) as u32;
        let (lo, hi) = (*hit.iter().min().unwrap_or(&0), *hit.iter().max().unwrap_or(&0));
        let span = hi - lo + 1 - hit.len().min(hi - lo + 1);
        let near = if span == 0 {
            10
        } else if span <= 2 {
            5
        } else {
            0
        };
        let order = if hit.len() > 1 && hit.windows(2).all(|p| p[0] < p[1]) { 2 } else { 0 };
        exact as u32 * 10 / n + near + order
    }
    /// How many of the search's words a line must have: all of them, but for the smart search (`smart_need`).
    pub fn need(&self) -> usize {
        if self.q.smart && !self.q.whole {
            smart_need(self.terms.len())
        } else {
            self.terms.len()
        }
    }
    /// How well the words found at `hit` (`MISSING` = the line lacks the word) answer the search, `grades` = how
    /// near each word found is to the word typed (`Term::grade`): by the search's kind.
    pub fn rel_of(&self, hit: &[usize], grades: &[u8]) -> u32 {
        self.placer().rel_of(hit, grades)
    }
    /// The smart search's relevance, 0–195: up to 100 for the words found, each by its weight and by how near it
    /// is to the word typed (as typed whole, by the additions nine tenths, another form of the root three); 50
    /// more for a line that has every word as typed or by the additions — so those lines, the results of the
    /// search with additions, always come before a line that lacks a word or has one only by its root —; up to
    /// 40 for how close they stand (side by side 40, a word or two between 30, up to six 20, up to fifteen 10;
    /// half of it with a word found by its root); 5 more in the order typed. A line that lacks a common word
    /// comes before one that lacks a rare word.
    pub fn relevance_smart(hit: &[usize], grades: &[u8], weights: &[u8]) -> u32 {
        let n = hit.len();
        let wt = |i: usize| -> u32 {
            if weights.len() == n {
                weights[i].max(1) as u32
            } else {
                1
            }
        };
        let all: u32 = (0..n).map(wt).sum::<u32>().max(1);
        let mut got = 0u32;
        let mut at: Vec<usize> = vec![];
        for i in 0..n {
            if hit[i] == MISSING {
                continue;
            }
            got += wt(i)
                * match grades.get(i) {
                    Some(3) => 10,
                    Some(2) => 9,
                    _ => 3,
                };
            at.push(hit[i]);
        }
        let found = 100 * got / (all * 10);
        let by_root = (0..n).any(|i| hit[i] != MISSING && grades.get(i).is_none_or(|&g| g < 2));
        let whole = if at.len() == n && !by_root { 50 } else { 0 };
        let (lo, hi) = (*at.iter().min().unwrap_or(&0), *at.iter().max().unwrap_or(&0));
        let span = (hi - lo + 1).saturating_sub(at.len());
        let near = match span {
            _ if at.len() < 2 => 0,
            0 => 40,
            1..=2 => 30,
            3..=6 => 20,
            7..=15 => 10,
            _ => 0,
        } / if by_root { 2 } else { 1 };
        let order = if at.len() > 1 && at.windows(2).all(|p| p[0] < p[1]) { 5 } else { 0 };
        found + whole + near + order
    }
    /// The words that must not be in the line.
    pub fn nots(&self) -> &[Term] {
        &self.not
    }
    /// A word of the search with its additions, as one text (what the index keeps the word's forms by).
    pub fn term_sig(&self, i: usize) -> String {
        self.terms[i].sig()
    }
    pub fn not_sig(&self, i: usize) -> String {
        self.not[i].sig()
    }
}

/// The rule by which a search's words must stand in a line (`Search::place`).
#[derive(Clone, Copy)]
pub struct Placer<'a> {
    q: &'a QueryIn,
}
impl Placer<'_> {
    /// `Search::rel_of`
    pub fn rel_of(&self, hit: &[usize], grades: &[u8]) -> u32 {
        // (another wording of a smart search, `abbr.rs`, is graded as the smart search grades)
        if self.q.smart || self.q.mode == crate::abbr::MODE {
            Search::relevance_smart(hit, grades, &self.q.weights)
        } else {
            Search::relevance(hit, grades.iter().filter(|&&g| g == 3).count())
        }
    }
    pub fn place(&self, pos: &[Vec<usize>], sent: &dyn Fn(usize) -> usize) -> Option<Vec<usize>> {
        match self.q.range.as_str() {
            _ if self.q.smart => place_smart(pos, if self.q.whole { pos.len() } else { smart_need(pos.len()) }, &self.q.weights),
            "sent" => in_one_sentence(pos, sent),
            "line" => anywhere(pos),
            _ if !self.q.gaps.is_empty() => chain(pos, &self.q.gaps),
            _ => proximity(pos, self.q.dist, self.q.order),
        }
    }
}

pub fn hit_json(k: &str, l: u64, r: &str, h: &Hit) -> Value {
    json!({ "k": k, "l": l, "r": r, "snip": h.snip, "score": h.score, "words": h.words, "rel": h.rel })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(text: &str, pre: bool, plene: bool, suf: bool) -> Term {
        Term::new(&TermIn { text: text.into(), pre, plene, suf, approx: false, stem: false, less: vec![] })
    }

    #[test]
    fn a_space_written_by_name_is_no_word() {
        // Psalms 104, 24, as the book is written
        let line = "(כד) מָֽה־רַבּ֬וּ מַעֲשֶׂ֨יךָ &thinsp;<b>׀</b> יְֽהוָ֗ה כֻּלָּ֣ם&nbsp;בְּחָכְמָ֣ה";
        let plain = plain_of(line, false);
        let (words, sent) = words_of(&plain);
        assert_eq!(words.iter().map(|w| norm_w(w)).collect::<Vec<_>>(), ["כד", "מה", "רבו", "מעשיך", "יהוה", "כלם", "בחכמה"].map(norm_w));
        assert!(sent.iter().all(|s| *s == sent[0]));
        // what is no space stays as it is written
        assert_eq!(spaces_of("א &amp; ב".into()), "א &amp; ב");
    }
    #[test]
    fn words_as_the_reader_matches_them() {
        let x = t("ארץ", true, true, true);
        assert!(x.test(&norm_w("וְהָאָרֶץ")));
        assert!(x.test(&norm_w("ארצות")));
        let y = t("ארץ", false, false, false);
        assert!(!y.test(&norm_w("והארץ")));
        assert!(y.test(&norm_w("ארץ")));
        // מלא/חסר
        let z = t("שלום", false, true, false);
        assert!(z.test(&norm_w("שלם")));
        // alternatives and wildcards
        let a = t("שמים | ארץ", true, true, true);
        assert!(a.test(&norm_w("השמים")) && a.test(&norm_w("לארץ")));
        let w = t("ב*ת", false, false, false);
        assert!(w.test("בית") && w.test("בריתת") && !w.test("בית ו"));
    }

    #[test]
    fn distance_and_order() {
        assert_eq!(proximity(&[vec![0], vec![3]], 5, false), Some(vec![0, 3]));
        assert_eq!(proximity(&[vec![0], vec![30]], 5, false), None);
        assert_eq!(proximity(&[vec![5], vec![1]], 5, true), None);
        assert_eq!(proximity(&[vec![5], vec![1]], 5, false), Some(vec![5, 1]));
    }

    #[test]
    fn every_word_found_is_near_the_one_beside_it() {
        // three words, each `dist` words at most from the next one found: 20 words of distance are not 40
        assert_eq!(proximity(&[vec![0], vec![4], vec![8]], 5, false), Some(vec![0, 4, 8]));
        assert_eq!(proximity(&[vec![0], vec![2], vec![9]], 5, false), None);
        assert_eq!(proximity(&[vec![9], vec![0], vec![2]], 5, false), None);
        assert_eq!(proximity(&[vec![0], vec![20], vec![40], vec![60]], 20, false), Some(vec![0, 20, 40, 60]));
        assert_eq!(proximity(&[vec![0], vec![1], vec![2], vec![40]], 20, false), None);
        // another place of a word answers where the first does not
        assert_eq!(proximity(&[vec![0, 30], vec![33], vec![36]], 5, false), Some(vec![30, 33, 36]));
    }

    #[test]
    fn full_and_defective_spelling_never_moves_a_letter() {
        assert!(plene_same("אהרנ", "אהרונ") && plene_same("שלומ", "שלמ") && plene_same("דויד", "דוד"));
        assert!(!plene_same("נרות", "נורת") && !plene_same("מקומ", "מקימ"));
        let x = t("נרות", true, true, true);
        assert!(x.test(&norm_w("הנרות")) && x.test(&norm_w("נירות")));
        assert!(!x.test(&norm_w("מנורת")) && !x.test(&norm_w("נורת")));
        // an ending in place of the word's own ה or ת, never any ending
        let y = t("שבת", true, true, true);
        assert!(y.test(&norm_w("שבתות")) && y.test(&norm_w("בשבת")));
        assert!(!y.test(&norm_w("שבא")) && !y.test(&norm_w("שבו")) && !y.test(&norm_w("שב")));
        let z = t("חנוכה", true, true, true);
        assert!(z.test(&norm_w("חנוכת")) && z.test(&norm_w("חנוכות")) && !z.test(&norm_w("חנוך")));
    }

    fn smart(words: &[&str]) -> Search {
        let t = |x: &&str| TermIn { text: x.to_string(), pre: true, plene: true, suf: true, approx: false, stem: true, less: vec![] };
        Search::new(QueryIn { mode: "basic".into(), terms: words.iter().map(t).collect(), smart: true, ..Default::default() }).unwrap()
    }

    #[test]
    fn the_smart_search_finds_other_forms_and_does_without_a_word() {
        let s = smart(&["להדליק", "נרות", "חנוכה", "ברחוב"]);
        // every word as typed, side by side
        let found = |h: &Hit| h.words.iter().filter(|w| !w.is_empty()).count();
        let whole = s.test_line("מצוה להדליק נרות חנוכה ברחוב העיר").unwrap();
        assert_eq!((whole.rel, found(&whole)), (195, 4));
        // the singular of a plural typed is the word with an addition; another form of the root is not
        let forms = s.test_line("אי אפשר להדליק נר חנוכה ברחוב העיר").unwrap();
        assert!(forms.rel < whole.rel && forms.rel > 180, "{}", forms.rel);
        let root = s.test_line("מדליקין נרות של חנוכה ברחוב").unwrap();
        assert_eq!(found(&root), 4);
        assert!(root.rel < 150, "{}", root.rel);
        assert!(root.snip.contains("<mark>מדליקין נרות</mark>"), "{}", root.snip);
        // one word of four may be missing: only the words found are marked and counted
        let three = s.test_line("יוצא להדליק נרות חנוכה בחוץ").unwrap();
        assert_eq!(three.words, vec!["להדליק", "נרות", "חנוכה", ""]);
        assert!(three.rel < root.rel.max(150) && three.snip.contains("<mark>להדליק נרות חנוכה</mark>"), "{} {}", three.rel, three.snip);
        // two of four are not enough, and words far apart are not one place
        assert!(s.test_line("להדליק נרות של שבת").is_none());
        let far = format!("להדליק נרות {} חנוכה ברחוב", "מילה ".repeat(SMART_GAP + 2));
        assert!(s.test_line(&far).is_none());
        // a line that has every word comes before any line that lacks one, however its words stand
        let spread = format!("ברחוב {}חנוכה {}להדליק {}נרות", "כך ".repeat(20), "כך ".repeat(20), "כך ".repeat(20));
        assert!(s.test_line(&spread).unwrap().rel >= three.rel);
        // only lines that have every word, when that is asked
        let mut q = s.q.clone();
        q.whole = true;
        let w = Search::new(q).unwrap();
        assert!(w.test_line("יוצא להדליק נרות חנוכה בחוץ").is_none() && w.test_line("מצוה להדליק נרות חנוכה ברחוב העיר").is_some());
        // two words: both are needed
        let two = smart(&["נר", "שבת"]);
        assert!(two.test_line("מדליק נר של חול").is_none() && two.test_line("נר של שבת").is_some());
        // a form the user took out is not the word any more
        let t = |x: &str, less: &[&str]| TermIn { text: x.into(), pre: true, plene: true, suf: true, approx: false, stem: true, less: less.iter().map(|w| w.to_string()).collect() };
        let q = QueryIn { mode: "basic".into(), terms: vec![t("נר", &["מנורה", "הַנֵּרוֹת"]), t("שבת", &[])], smart: true, ..Default::default() };
        let less = Search::new(q).unwrap();
        assert!(two.test_line("מנורה של שבת").is_some() && less.test_line("מנורה של שבת").is_none());
        assert!(less.test_line("הנרות של שבת").is_none() && less.test_line("נרות של שבת").is_some());
    }

    #[test]
    fn the_word_left_out_is_the_common_one() {
        assert_eq!(smart_weights(&[1000, 500, 10, 0]), vec![1, 2, 6, 1]);
        assert_eq!(smart_weights(&[7, 7]), vec![1, 1]);
        // (לספר, ספר, תורה) with the weights of a library where ספר is everywhere
        let lacks_common = Search::relevance_smart(&[MISSING, 4, 5], &[0, 3, 3], &[1, 3, 3]);
        let lacks_rare = Search::relevance_smart(&[3, 4, MISSING], &[3, 3, 0], &[1, 3, 3]);
        assert!(lacks_common > lacks_rare, "{lacks_common} {lacks_rare}");
        // a stretch is chosen by what its words weigh
        assert_eq!(place_smart(&[vec![0, 100], vec![1], vec![101], vec![102]], 3, &[1, 1, 3, 3]), Some(vec![100, MISSING, 101, 102]));
        assert_eq!(place_smart(&[vec![0], vec![1], vec![101]], 3, &[]), None);
    }

    #[test]
    fn relevance_prefers_the_words_as_typed_and_side_by_side() {
        let t = |x: &str| TermIn { text: x.into(), pre: true, plene: true, suf: true, approx: false, stem: false, less: vec![] };
        let s = Search::new(QueryIn { mode: "basic".into(), terms: vec![t("נר"), t("חנוכה")], dist: 5, ..Default::default() }).unwrap();
        let rel = |line: &str| s.test_line(line).unwrap().rel;
        let exact = rel("מצות נר חנוכה איש וביתו");
        assert_eq!(exact, 22);
        assert!(exact > rel("מצות הנר של חנוכה"));
        assert!(rel("מצות הנר של חנוכה") > rel("הנר הזה שאנו מדליקים לכבוד ימי חנוכת"));
        assert!(rel("חנוכה נר") < exact);
    }

    #[test]
    fn found_words_side_by_side_are_one_mark_and_quotation_marks_stay_outside() {
        let t = |x: &str| TermIn { text: x.into(), pre: false, plene: false, suf: false, approx: false, stem: false, less: vec![] };
        let s = Search::new(QueryIn { mode: "basic".into(), terms: vec![t("שלום"), t("עליכם")], dist: 5, ..Default::default() }).unwrap();
        let snip = |line: &str| s.test_line(line).unwrap().snip;
        // side by side: one mark, with the space between them
        assert_eq!(snip("אמר להם שלום עליכם חכמי ישראל"), "אמר להם <mark>שלום עליכם</mark> חכמי ישראל");
        assert_eq!(snip("אמר שלום־עליכם לכולם"), "אמר <mark>שלום־עליכם</mark> לכולם");
        // the quotation marks around them are not marked
        assert_eq!(snip("אומרים \"שלום עליכם\" למלאכים"), "אומרים &quot;<mark>שלום עליכם</mark>&quot; למלאכים");
        assert_eq!(snip("אומרים 'שלום עליכם' למלאכים"), "אומרים &#39;<mark>שלום עליכם</mark>&#39; למלאכים");
        assert_eq!(snip("אומרים \"שלום\" \"עליכם\" למלאכים"), "אומרים &quot;<mark>שלום</mark>&quot; &quot;<mark>עליכם</mark>&quot; למלאכים");
        // apart: a mark each
        assert_eq!(snip("שלום רב עליכם"), "<mark>שלום</mark> רב <mark>עליכם</mark>");
        assert_eq!(snip("שלום, עליכם"), "<mark>שלום</mark>, <mark>עליכם</mark>");
        // the marks that are the word's own stay in its mark: an acronym, a geresh at its end
        assert_eq!(marked_part("רש\"י", false), (0, "רש\"י".len()));
        assert_eq!(marked_part("וכו'", false), (0, "וכו'".len()));
        assert_eq!(marked_part("\"שלום", false), (1, "\"שלום".len()));
        assert_eq!(marked_part("'שלום'", false), (1, "'שלום".len()));
        assert_eq!(marked_part("״עליכם״", false), ("״".len(), "״עליכם".len()));
        assert_eq!(marked_part("\"", false), (0, 1));
        assert_eq!(marked_part("עליכם'", true), (0, "עליכם".len()));
        assert_eq!(snip("אמר ר' שלום עליכם'"), "אמר ר&#39; <mark>שלום עליכם&#39;</mark>");
    }

    #[test]
    fn endings_with_final_letters() {
        let s = Search::new(serde_json::from_value(json!({ "mode": "basic", "terms": [{ "text": "ספר", "pre": false, "plene": false, "suf": true }] })).unwrap()).unwrap();
        for line in ["ספרים רבים", "כתב ספרם", "זה ספרך", "מן ספריהם", "ספרן של צדיקים"] {
            assert!(s.test_line(line).is_some(), "{line}");
        }
        assert!(s.test_line("מספר הימים").is_none());
        // the words between are shown as they are written
        let h = s.test_line("אמר (לו): \"כתוב בספר\", וכתב ספרים.").unwrap();
        assert_eq!(h.snip, "אמר (לו): &quot;כתוב בספר&quot;, וכתב <mark>ספרים</mark>.");
    }

    #[test]
    fn a_line_with_a_snippet() {
        let s = Search::new(QueryIn { mode: "basic".into(), terms: vec![TermIn { text: "ארץ".into(), pre: true, plene: true, suf: true, approx: false, stem: false, less: vec![] }], dist: 5, ..Default::default() }).unwrap();
        let h = s.test_line("בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ<i class=\"footnote\">ארץ</i>").unwrap();
        assert_eq!(h.snip, "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת <mark>הָאָרֶץ</mark>");
        assert!(s.test_line("<i class=\"footnote\">ארץ</i>").is_none());
        // what the book writes as an entity is not escaped again
        assert_eq!(s.test_line("שמים &amp; ארץ &quot;טובה&quot;").unwrap().snip, "שמים &amp; <mark>ארץ</mark> &quot;טובה&quot;");
        // a snippet that begins in the middle of the line begins after a space, whatever space it is: a
        // non-breaking one is two bytes, a thin one three
        for sp in ['\u{a0}', '\u{2004}', '\u{2009}', ' '] {
            let line = (1..=20).map(|i| format!("מילה{i}")).chain(["ארץ".to_string()]).collect::<Vec<_>>().join(&sp.to_string());
            let h = s.test_line(&line).unwrap();
            assert!(h.snip.starts_with("… מילה9 ") && h.snip.ends_with("מילה20 <mark>ארץ</mark>"), "{sp:?}: {}", h.snip);
        }
        let p = Search::new(QueryIn { mode: "par".into(), par: "בראשית ברא אלהים את השמים".into(), ..Default::default() }).unwrap();
        // the score is the number of the line's words in the parallel
        assert_eq!(p.test_line("ובו ציטוט: בראשית ברא אלהים את").unwrap().score, 4);
    }

    #[test]
    fn full_and_defective_spelling_keeps_the_last_letter_and_the_words_beginning() {
        // feedback #18: "כמוהו ועת" with prefixes and מלא/חסר found כמה and שבועות
        let k = t("כמוהו", true, true, false);
        assert!(k.test(&norm_w("כמוהו")) && k.test(&norm_w("וכמהו")));
        assert!(!k.test(&norm_w("כמה")) && !k.test(&norm_w("בכמה")));
        let v = t("ועת", true, true, false);
        assert!(v.test(&norm_w("ועת")) && v.test(&norm_w("שוועת")));
        assert!(!v.test(&norm_w("שבועות")) && !v.test(&norm_w("בועות")) && !v.test(&norm_w("שבועת")));
        // a word that begins with ו, after a prefix: written twice
        assert!(t("ועד", true, true, false).test(&norm_w("הוועד")));
        // inside the word, ו and י still do not count
        assert!(t("אהרון", false, true, false).test(&norm_w("אהרן")));
        assert!(!t("אליו", false, true, false).test(&norm_w("אלי")));
    }

    fn par(passage: &str) -> Search {
        Search::new(QueryIn { mode: "par".into(), par: passage.into(), ..Default::default() }).unwrap()
    }

    #[test]
    fn parallels_by_letters() {
        let p = par("מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן");
        // a pair alike begins it, and it goes on through other spellings (נכנסין, לוכל) and niqqud
        let h = p.test_line("ותנן משעה שהכהנים נכנסין לוכל בתרומתן דהיינו צאת הכוכבים").unwrap();
        assert_eq!(h.words, vec!["משעה", "שהכהנים", "נכנסין", "לוכל", "בתרומתן"]);
        // words joined otherwise
        assert!(p.test_line("קורין את שמע בערבית משעהשהכהנים נכנסים").is_some());
        assert!(p.test_line("מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית").is_some());
        // two words alike are no parallel
        assert!(p.test_line("מאימתי קורין לה כן ולמה").is_none());
        // a seed that the library has in very many lines begins nothing by itself
        let mut q = par("אמר רבי יוחנן משום רבי שמעון בן יוחי");
        q.par_seeds(&[(2, 4)], &[]);
        assert!(q.test_line("אמר רבי יוחנן הלכה כרבי מאיר").is_none());
        let h = q.test_line("והא אמר רבי יוחנן משום רבי שמעון בן יוחי כל העוסק").unwrap();
        assert_eq!(h.score, 8);
        // but counts inside a parallel that a rarer one began
        assert_eq!(h.words.first().map(String::as_str), Some("אמר"));
    }

    #[test]
    fn a_parallel_without_some_of_the_words() {
        let mishna = "הם אמרו שלשה דברים הוו מתונים בדין והעמידו תלמידים הרבה ועשו סיג לתורה";
        // words left out in the middle, and words the line does not have: the pieces are one parallel
        let p = par("הוו מתונים בדין ועשו סיג לתורה");
        let h = p.test_line(mishna).unwrap();
        assert_eq!(h.words, vec!["הוו", "מתונים", "בדין", "ועשו", "סיג", "לתורה"]);
        // pieces in another order are not joined
        let p = par("סיג לתורה גדולה הוו מתונים");
        assert!(p.test_line(mishna).is_none());
        // the words remembered, in another order and not one after the other
        let p = par("תלמידים סיג דין אמרו");
        assert!(p.test_line(mishna).is_none());
        let p = par("סיג תלמידים אמרו דברים");
        let far = p.test_line(mishna).unwrap();
        assert_eq!(far.words, vec!["אמרו", "דברים", "תלמידים", "סיג"]);
        // the same words quoted answer better
        assert!(p.test_line("סיג תלמידים אמרו דברים").unwrap().rel > far.rel);
        // too far apart they are no parallel
        assert!(p.test_line(&format!("אמרו דברים {} תלמידים סיג", "מלה ".repeat(PAR_NEAR + 5))).is_none());
    }

    #[test]
    fn common_phrases_answer_less() {
        let mut p = par("אמר רבי יוחנן משום רבי שמעון תפוח זהב במשכיות כסף");
        p.par_seeds(&[(2, 2), (3, 2), (6, 2), (7, 2), (8, 2)], &[1, 1, 1, 1, 1, 1, 5, 4, 6, 4]);
        let common = p.test_line("כך אמר רבי יוחנן משום רבי שמעון בן יוחי").unwrap();
        let rare = p.test_line("ונאמר תפוח זהב במשכיות כסף דבר דבור על אפניו").unwrap();
        assert!(common.score > rare.score && rare.rel > common.rel);
    }

    #[test]
    fn the_shortest_stretch_of_all_words() {
        assert_eq!(shortest_with_all(&[vec![1, 20], vec![9, 22], vec![24]]), Some((20, 24)));
        assert_eq!(shortest_with_all(&[vec![1], vec![]]), None);
    }

    #[test]
    fn extending_a_seed() {
        let c = |s: &str| s.chars().collect::<Vec<_>>();
        // alike to the end
        assert_eq!(extend(&c("אבגד"), &c("אבגדהו")), (4, 4, 4));
        // a letter missing in the second is one point
        assert_eq!(extend(&c("אבגדהו"), &c("אבדהו")).0, 4);
        // nothing alike: nothing taken
        assert_eq!(extend(&c("אבגד"), &c("זחטי")), (0, 0, 0));
    }
}
