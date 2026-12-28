//! The words of an answer: its links, which the model knows only by a short sign (`S12`) and so cannot spoil or
//! invent, and its quotations, each looked for in what the tools really gave.

use regex::Regex;
use std::sync::OnceLock;

fn re(cell: &'static OnceLock<Regex>, s: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(s).expect("a fixed pattern"))
}

/// A tool's text as the model gets it: every link of the program becomes its sign, noted in `links`.
pub fn to_signs(text: &str, links: &mut Vec<String>) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| Regex::new(&format!(r"(?:קישור לפתיחה בתוכנה[^:\n]*: )?({}://[^\s)\]<>`]+)", regex::escape(super::super::link_scheme()))).expect("a fixed pattern"));
    r.replace_all(text, |c: &regex::Captures| {
        let u = &c[1];
        let at = links.iter().position(|l| l == u).unwrap_or_else(|| {
            links.push(u.to_string());
            links.len() - 1
        });
        let sign = format!("S{}", at + 1);
        if c[0].len() > u.len() {
            format!("קישור: {sign}")
        } else {
            sign
        }
    })
    .into_owned()
}

/// The answer as the window gets it: the signs are links again; a sign no tool gave leaves only its words.
pub fn to_links(text: &str, links: &[String]) -> String {
    static A: OnceLock<Regex> = OnceLock::new();
    static B: OnceLock<Regex> = OnceLock::new();
    let url = |n: &str| n.parse::<usize>().ok().and_then(|n| links.get(n.wrapping_sub(1)));
    // [words](S12)
    let t = re(&A, r"\[([^\]\n]+)\]\(\s*S(\d+)\s*\)").replace_all(text, |c: &regex::Captures| match url(&c[2]) {
        Some(u) => format!("[{}]({u})", &c[1]),
        None => c[1].to_string(),
    });
    // a sign by itself: (S12), [S12], or a list of them
    re(&B, r"[\[(]\s*S\d+(?:\s*,\s*S\d+)*\s*[\])]")
        .replace_all(&t, |c: &regex::Captures| {
            let all: Vec<String> = c[0].split(|c: char| !c.is_ascii_digit()).filter(|n| !n.is_empty()).filter_map(url).map(|u| format!("[מקור]({u})")).collect();
            all.join(" ")
        })
        .into_owned()
}

/// Letters only, a space between words: how a quotation and its source meet.
pub fn plain(s: &str) -> String {
    let n = crate::hebnum::norm(&s.replace('*', " "));
    n.split(' ').filter(|w| w.chars().any(|c| ('א'..='ת').contains(&c))).collect::<Vec<_>>().join(" ")
}

/// What a tool gave, as quotations are looked for in it: with the notes that stand inside a line, and without them.
pub fn gave(text: &str) -> String {
    static N: OnceLock<Regex> = OnceLock::new();
    let bare = re(&N, r"\[הערה[^\]]*\]").replace_all(text, " ");
    match bare {
        std::borrow::Cow::Borrowed(_) => plain(text),
        std::borrow::Cow::Owned(b) => format!("{} | {}", plain(text), plain(&b)),
    }
}

/// The quotations of the answer (four words and more) that are in none of the texts read (`read`, already
/// [`plain`]): each as it is written in the answer.
pub fn unread(answer: &str, read: &str) -> Vec<String> {
    static Q: OnceLock<Regex> = OnceLock::new();
    static L: OnceLock<Regex> = OnceLock::new();
    static CUT: OnceLock<Regex> = OnceLock::new();
    // a link's address is no text
    let text = re(&L, r"\]\([^)\n]*\)").replace_all(answer, "]").into_owned();
    let mut found: Vec<String> = vec![];
    for line in text.lines() {
        let line = line.trim();
        // the marks stand at the edge of words: the one inside רש"י opens and closes nothing
        let before = found.len();
        for c in re(&Q, r#"(?:^|[\s(\[*_־–-])["“„”]([^\n]+?)["”“](?:$|[\s.,;:!?)\]*_])"#).captures_iter(line) {
            found.push(c[1].to_string());
        }
        // a line of quotation with no marks of its own
        if let Some(q) = line.strip_prefix('>').filter(|_| found.len() == before) {
            found.push(q.to_string());
        }
    }
    found.retain(|q| {
        // what was left out inside a quotation (…, [ … ]) divides it
        re(&CUT, r"\[[^\]]*\]|\([^)]*\)|\.\.\.|…").split(q).map(plain).any(|p| p.split(' ').count() >= 4 && !format!(" {read} ").contains(&format!(" {p} ")))
    });
    found.iter_mut().for_each(|q| *q = q.replace("**", "").trim().to_string());
    found.dedup();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_go_as_signs_and_come_back() {
        let mut links = vec![];
        let t = to_signs("ספר: א\nקישור לפתיחה בתוכנה (להביא גלוי): eshkolot://open?p=a&w=b&l=3\nועוד eshkolot://open?p=a&w=c\nשוב eshkolot://open?p=a&w=b&l=3", &mut links);
        assert_eq!(t, "ספר: א\nקישור: S1\nועוד S2\nשוב S1");
        assert_eq!(links.len(), 2);
        assert_eq!(to_links("ראו [משנה א, א](S1), וגם (S2, S9) ו[דמיון](S7).", &links), "ראו [משנה א, א](eshkolot://open?p=a&w=b&l=3), וגם [מקור](eshkolot://open?p=a&w=c) ודמיון.");
    }

    #[test]
    fn a_quotation_that_was_not_read_is_told() {
        let read = plain("[3] מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בָּעֲרָבִין, מִשָּׁעָה שֶׁהַכֹּהֲנִים\n[4] נכנסים לאכול בתרומתן");
        // with niqqud or without, over two lines, with something left out: it was read
        assert!(unread("כתוב \"מאימתי קורין את שמע בערבין\" ועוד \"משעה שהכהנים נכנסים לאכול... \" (רש\"י שם)", &read).is_empty());
        assert!(unread("> מאימתי קורין את שמע … נכנסים לאכול בתרומתן", &read).is_empty());
        let bad = unread("אמר רש\"י: \"מאימתי קורין את שמע בשחרית\". וגם \"שלום לך\".", &read);
        assert_eq!(bad, ["מאימתי קורין את שמע בשחרית"]);
        assert_eq!(unread("> זה לא נכתב בשום מקום כאן", &read).len(), 1);
    }
}
