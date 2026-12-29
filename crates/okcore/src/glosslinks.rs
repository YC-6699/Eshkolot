//! The words of a commentary that a commentary on IT speaks of: מזרחי, גור אריה, שפתי חכמים and the others on Rashi
//! (the owner's rule, Dec 28 2026: they are Rashi's commentators and not the Torah's, so they are linked to Rashi's
//! own words and only to them), and so every commentary on a commentary (מחוקקי יהודה on Ibn Ezra, נתינה לגר on
//! Onkelos).
//!
//! As in `wordlinks.rs` nothing is kept: the words are found at the click, from what both books say on the verse. It
//! is another search than the one in a verse: what is quoted is a piece of a long text, written in another edition's
//! wording (הקב"ה and הקדוש ברוך הוא, a word more or less, a reference in brackets in the middle), often a word of the
//! verse, a stop, and then Rashi's own words (<b>בראשית. אלא מהחדש הזה.</b>), or words with כו' between them. So the
//! opening is taken in pieces, and each is laid along the text (`along`): the words must be there in their order, and
//! enough of them. A passage whose words are not surely there is linked to nothing, or goes on with the one before.
//!
//! Two kinds say it themselves in another way. A targum's commentator writes the verse's words and the targum's after
//! them (<b>שהם, בורלא,</b>; <b>אל עין משפט</b> תרגם אונקלוס <b>למישר פילוג דינא</b>): only the second are looked for
//! (`translated`). And notes by their letters: the text of Ibn Ezra holds the very places of the notes of מחוקקי
//! יהודה (`marks`), so each is linked to the word its mark stands after, and nothing is looked for in its words.

use crate::wordlinks::*;
use anyhow::Result;
use regex::Regex;
use serde::Deserialize;
use std::path::Path;
use std::sync::OnceLock;

/// Words of the opening that follow one another; `etc` = כו' stands before them, not a stop.
#[derive(Debug, PartialEq)]
struct Piece {
    toks: Vec<Tok>,
    etc: bool,
    /// nothing says where the quotation ends: it may end at any of its words
    open: bool,
    /// it may begin with a word or two of the verse that are not in the text
    lead: bool,
}
/// What a passage opens with: its pieces, and whether it is written as an opening (bold): then all of it is quoted;
/// else the quotation ends where the commentator's own words begin, and nothing says where.
#[derive(Debug)]
struct Head {
    pieces: Vec<Piece>,
    bold: bool,
}

/// The text of a line without its notes and without the references in brackets, which each edition has its own.
fn text(html: &str) -> String {
    static REF: OnceLock<Regex> = OnceLock::new();
    re(&REF, r"\([^()<>]{1,80}\)").replace_all(&body(html), " ").into_owned()
}

fn head(html: &str) -> Head {
    static EMPTY: OnceLock<Regex> = OnceLock::new();
    static SIDE: OnceLock<Regex> = OnceLock::new();
    static BOLD: OnceLock<Regex> = OnceLock::new();
    static LEAD: OnceLock<Regex> = OnceLock::new();
    static OWN: OnceLock<Regex> = OnceLock::new();
    static ETC: OnceLock<Regex> = OnceLock::new();
    static NAMED: OnceLock<Regex> = OnceLock::new();
    let h = re(&EMPTY, r"<b>\s*</b>").replace_all(&text(html), " ").into_owned();
    let h = re(&SIDE, r"</b>([\s־.,:]*)<b>").replace_all(&h, "$1").into_owned();
    // what names the place and is no word of it: בד"ה, רש"י, פירש"י, a number in brackets
    let lead = re(&LEAD, r#"^(?:[\s.,:;"״'׳–-]*(?:\[[^\]]{0,12}\]|(?:סוף\s+)?(?:מה\s+ש)?[וב]{0,2}(?:ד["״]ה|א["״]ד|פי?רש["״]י|רש["״]י|די?בור המתחיל|ה["״]ג|מ["״]ש|ג["״]א|פסוק)(?:\s+ז["״]ל)?|(?:ב?אותו )די?בור)(?:[\s.,:]+|$))+"#);
    let clean = |s: &str| lead.replace(s, "").trim_start_matches(|c: char| !('א'..='ת').contains(&c)).to_string();
    let bold = re(&BOLD, r"(?s)^(?:\s|</?(?:small|big|span|i|em|p)\b[^>]*>|\[[^\]<]{1,12}\]|[.,:])*<b>(.*?)</b>").captures(&h);
    let quoted = bold.map(|m| clean(&plain(&m[1]))).filter(|t| !letters(t).is_empty());
    let (t, bold, cut) = match quoted {
        Some(t) => (t, true, false),
        None => {
            let t = clean(&plain(&h));
            // up to where the commentator surely speaks himself
            let own = re(&OWN, r#"\s(?:פי['׳]|פירוש|פירושו|לשון|נ["״]ב|וא["״]ת|ואם תאמר|ק["״]ל|קשה|וקשה|נ["״]ל|ר["״]ל|כלומר|הקשו?|והקשו?)\s"#).find_iter(&t).map(|m| m.start()).find(|&at| letters(&t[..at]).len() >= 2);
            (t[..own.unwrap_or(t.len())].to_string(), false, own.is_some())
        }
    };
    // the commentary's name between the word of the verse and its own words (ויצא פירש"י ז"ל לא היה צריך)
    let t = re(&NAMED, r#"\s(?:פי?ר?["״]?ש["״]?י|ד["״]א|ב?סופו)(?:\s+ז["״]ל)?(?:\s|$)"#).replace_all(&t, " כו' ").into_owned();
    let mut pieces: Vec<Piece> = vec![];
    let etc = re(&ETC, r"(?:^|[\s.,])ו?(?:כו|גו)(?:['׳]|לי['׳]?|לה|מר)?(?:[\s.,:]|$)");
    let parts: Vec<&str> = etc.split(&t).collect();
    for (n, some) in parts.iter().enumerate() {
        let by: Vec<&str> = some.split(['.', ':', ';', '…']).collect();
        for (k, s) in by.iter().enumerate() {
            let mut toks = letters(s);
            // a quotation that כו' ends, or a word or two and a stop, says itself where it ends
            let ended = if k + 1 == by.len() { (n + 1 < parts.len() || cut) && toks.len() <= 12 } else { toks.len() <= 3 };
            toks.truncate(if bold { 30 } else { 14 });
            if !toks.is_empty() {
                pieces.push(Piece { toks, etc: n > 0 && k == 0, open: !bold && !ended, lead: !bold });
            }
        }
        // with nothing to mark them the words after a second כו' are nobody's surely
        if !bold && pieces.len() > 1 {
            break;
        }
    }
    pieces.truncate(6);
    Head { pieces, bold }
}

/// What a passage of a commentary on a targum speaks of: the words of the targum, without those of the verse before them.
fn translated(html: &str) -> Vec<Head> {
    static BOLD: OnceLock<Regex> = OnceLock::new();
    static SAYS: OnceLock<Regex> = OnceLock::new();
    let h = text(html);
    let bold = re(&BOLD, r"(?s)<b>(.*?)</b>");
    let quoted = |toks: Vec<Tok>| Head { pieces: vec![Piece { toks, etc: false, open: false, lead: false }], bold: true };
    // … תרגם אונקלוס <b>…</b>
    let says = re(&SAYS, r#"(?:^|\s)ו?(?:ת["״]א|ת['׳]|תרגו?ם|תרגומו|או?נקלו[סם])[\s.,:'׳]*$"#);
    for m in bold.captures_iter(&h) {
        let (Some(all), Some(own)) = (m.get(0), m.get(1)) else { continue };
        let before = plain(&h[..all.start()]);
        if before.chars().count() > SAID_BY {
            break;
        }
        let toks = letters(&plain(own.as_str()));
        if says.is_match(&before) && !toks.is_empty() {
            return vec![quoted(toks)];
        }
    }
    let first = head(html);
    let own = bold.captures(&h).filter(|m| first.bold && letters(&plain(&h[..m.get(0).map_or(0, |x| x.start())])).is_empty());
    let Some(own) = own else { return vec![first] };
    let parts: Vec<Vec<Tok>> = plain(&own[1]).split([',', '.', ':']).map(letters).filter(|p| !p.is_empty()).collect();
    match parts.len() {
        0 | 1 => vec![first],
        // words of the verse and of the targum by turns
        n if n % 2 == 0 => parts.into_iter().skip(1).step_by(2).map(quoted).collect(),
        _ => parts.into_iter().skip(1).map(quoted).collect(),
    }
}
/// How far into a passage the targum's words may still be what it opens with (letters).
const SAID_BY: usize = 160;

/// By what name the places of a book's notes are marked inside the text they are on.
fn marked_as(title: &str) -> Option<&'static str> {
    [("יהל אור", "Yahel Ohr"), ("קרני אור", "Karnei Ohr")].iter().find(|x| title.contains(x.0)).map(|x| x.1)
}
/// A note's number as it is written, in letters or in digits, with the star of a note added between two.
fn number(s: &str) -> Option<(u32, bool)> {
    let of = |c: char| "אבגדהוזחט".chars().chain("יכלמנסעפצ".chars()).chain("קרשת".chars()).position(|x| x == fin(c)).map(|p| (p as u32 % 9 + 1) * 10u32.pow(p as u32 / 9));
    let n: Option<u32> = if s.starts_with(|c: char| c.is_ascii_digit()) { s.trim_end_matches('*').parse().ok() } else { s.chars().filter(|c| !matches!(c, '*' | '"' | '״' | '\'' | '׳')).map(of).sum() };
    n.filter(|&n| n > 0).map(|n| (n, s.ends_with('*')))
}
/// The places in a line of the text where the notes of a book are marked: a note's number, and the word it is after.
fn marks(html: &str, by: &str) -> Vec<((u32, bool), usize)> {
    static MARK: OnceLock<Regex> = OnceLock::new();
    static NO: OnceLock<Regex> = OnceLock::new();
    let h = text(html);
    let no = re(&NO, r#"data-(?:label|order)="([^"]*)""#);
    let all = re(&MARK, r#"<i data-commentator="([^"]*)"([^>]*)>"#).captures_iter(&h).filter(|m| m[1].contains(by));
    all.filter_map(|m| Some((number(&no.captures(&m[2])?[1])?, letters(&plain(&h[..m.get(0)?.start()])).len().saturating_sub(1)))).collect()
}
/// The number a note begins with: (קיד), [ד], 12).
fn numbered(html: &str) -> Option<(u32, bool)> {
    static NO: OnceLock<Regex> = OnceLock::new();
    number(&re(&NO, r#"^\s*[(\[]?\s*((?:[א-ת]["״]?){1,4}\*?|\d{1,4}\*?)\s*[)\]]"#).captures(&plain(html))?[1])
}

/// Do the words at the head of a passage belong to the commentator himself (ונ"ל, וא"ת)? It then
/// goes on with the one before it; other words that are not found are of another edition of the text, and tell nothing.
fn speaks(html: &str) -> bool {
    static SAYS: OnceLock<Regex> = OnceLock::new();
    let t = plain(&body(html));
    re(&SAYS, r#"^ו?(?:נ["״]ל|א["״]ת|י["״]ל|ק["״]ל|אם תאמר|יש לומר|נראה|קשה|הקשה|עוד|אבל|אמנם|מיהו|אין להקשות|א["״]כ)[\s.,:]"#).is_match(t.trim_start())
}

/// What finding a word is worth: words that are everywhere say little.
fn weight(t: &str) -> i32 {
    if t.chars().count() < 3 || COMMON.contains(&t) {
        1
    } else {
        2
    }
}

/// A line of the commentary commented on: its words, and where a bold word begins (its own openings).
struct Base {
    toks: Vec<Tok>,
    words: Vec<String>,
    opens: Vec<bool>,
}
fn base_of(html: &str) -> Base {
    let h = text(html);
    let toks = letters(&plain(&h));
    let mut opens = vec![false; toks.len()];
    for (at, _) in h.match_indices("<b>") {
        if let Some(o) = opens.get_mut(letters(&plain(&h[..at])).len()) {
            *o = true;
        }
    }
    Base { words: toks.iter().map(|t| t.t.clone()).collect(), toks, opens }
}

#[derive(Clone, Copy)]
struct Cell {
    score: i32,
    /// the first word found and the last, one past it
    s: usize,
    e: usize,
    /// words of the opening found, their weight, and the weight of all that were passed
    got: usize,
    found: i32,
    of: i32,
    /// the first words were passed over as the verse's
    late: bool,
}

/// The places where the words of `d` go along `b[from..]`: every one of them as good as the best. When `open`, the
/// quotation may end anywhere in `d`; when `lead`, its first words may be the verse's and not here.
fn along(d: &[Tok], b: &Base, from: usize, open: bool, lead: bool) -> Vec<Place> {
    let (k, n) = (d.len(), b.words.len());
    if from >= n {
        return vec![];
    }
    let dw: Vec<String> = d.iter().map(|t| t.t.clone()).collect();
    let none = Cell { score: i32::MIN / 2, s: 0, e: 0, got: 0, found: 0, of: 0, late: false };
    let better = |to: &mut Cell, c: Cell| {
        if (c.score, c.found, c.s) > (to.score, to.found, to.s) {
            *to = c;
        }
    };
    let mut rows = vec![vec![none; n + 1]; k + 1];
    for (j, row) in rows.iter_mut().enumerate().take(if lead { LEAD_WORDS.min(k.saturating_sub(3)) + 1 } else { 1 }) {
        for c in &mut row[from..=n] {
            (c.score, c.of, c.late) = (-2 * j as i32, 0, j > 0);
        }
    }
    let mut ends: Vec<Cell> = vec![];
    for j in 0..=k {
        for i in from..=n {
            let c = rows[j][i];
            if c.score <= none.score / 2 {
                continue;
            }
            if c.got > 0 && c.e == i && (j == k || open) {
                // what is left of a marked quotation was not found
                ends.push(c);
            }
            if j == k {
                continue;
            }
            let w = weight(&dw[j]);
            // a word of the quotation that is not here
            better(&mut rows[j + 1][i], Cell { score: c.score - 2 * w, of: c.of + w, ..c });
            if i == n {
                continue;
            }
            // a word here that is not quoted
            if c.got > 0 {
                better(&mut rows[j][i + 1], Cell { score: c.score - 2, ..c });
            }
            let mut found = |v: i32, dj: usize, di: usize| {
                let w: i32 = (j..j + dj).map(|x| weight(&dw[x])).sum();
                let s = if c.got == 0 { i } else { c.s };
                better(&mut rows[j + dj][i + di], Cell { score: c.score + v * w, s, e: i + di, got: c.got + dj, found: c.found + if v >= 3 { w } else { w / 2 }, of: c.of + w, late: c.late });
            };
            if let Some((v, di)) = word_at(&d[j], &b.words, i) {
                found(v, 1, di);
            }
            // an abbreviation here that the quotation writes out
            if b.toks[i].abbr {
                if let Some((v, dj)) = word_at(&b.toks[i], &dw, j).filter(|x| x.1 > 1) {
                    found(v, dj, 1);
                }
            }
        }
    }
    let sure = |c: &Cell| {
        if c.late {
            c.found >= 6 && c.got >= 3 && c.found * 4 >= c.of * 3
        } else if open {
            c.found >= 5 && c.got >= 3 && c.found * 4 >= c.of * 3
        } else if k == 1 {
            // (an abbreviation alone may be the letters of any words)
            c.found >= 2 && c.score >= 6 && !(d[0].abbr && c.e - c.s > 1)
        } else {
            c.found >= 3 && c.found * 5 >= c.of * 3
        }
    };
    ends.retain(sure);
    // a short quotation is likelier the words the commentary itself opens with
    let score = |c: &Cell| c.score + if c.got <= 3 && b.opens[c.s] { 1 } else { 0 };
    let best = ends.iter().map(score).max().unwrap_or(0);
    let mut out: Vec<Place> = vec![];
    for c in ends.iter().filter(|c| score(c) == best) {
        if !out.iter().any(|p| p.s == c.s) {
            out.push(Place { s: c.s, e: c.e - 1, score: best, got: c.got, of: k });
        }
    }
    out
}

/// The words of the verse that a quotation may begin with.
const LEAD_WORDS: usize = 4;
/// The words between two pieces of an opening that are still one place.
const NEAR: usize = 25;

/// Where the opening of a passage stands in `b`.
fn places(h: &Head, b: &Base) -> Vec<Place> {
    let mut out: Vec<Place> = vec![];
    for (n, p) in h.pieces.iter().enumerate() {
        if out.is_empty() {
            // (words nothing marks, that are not here, are the commentator's own; what comes after them too)
            if n > 0 && !h.bold && (h.pieces[n - 1].open || !p.open) {
                break;
            }
            out = along(&p.toks, b, 0, p.open, p.lead);
            continue;
        }
        let mut found = false;
        for q in &mut out {
            let next = along(&p.toks, b, q.e + 1, p.open, false).into_iter().min_by_key(|r| r.s);
            let Some(r) = next else { continue };
            found = true;
            if r.s - q.e <= NEAR && (p.etc || r.s - q.e <= 3) {
                (q.e, q.got) = (r.e, q.got + r.got);
            } else if !p.etc || r.got > q.got {
                // the word of the verse, a stop, and the words spoken of
                (q.s, q.e, q.got) = (r.s, r.e, r.got);
            }
            q.score += r.score;
        }
        if found {
            let best = out.iter().map(|q| q.score).max().unwrap_or(0);
            out.retain(|q| q.score == best);
        } else if h.bold && !p.etc {
            // the first words may be the verse's, further on in the text than the words themselves
            let again = along(&p.toks, b, 0, false, false);
            if again.first().is_some_and(|a| a.got > out[0].got) {
                out = again;
            }
        }
    }
    out
}

/// The paragraphs of one unit of a text (a siman of the Tur), to look in for the opening words of what is said on it.
pub(crate) struct Paras {
    all: Base,
    from: Vec<usize>,
}
impl Paras {
    pub(crate) fn new(lines: &[String]) -> Paras {
        let mut p = Paras { all: Base { toks: vec![], words: vec![], opens: vec![] }, from: vec![] };
        for l in lines {
            let b = base_of(l);
            p.from.push(p.all.words.len());
            p.all.toks.extend(b.toks);
            p.all.words.extend(b.words);
            p.all.opens.extend(b.opens);
        }
        p
    }
}
/// The paragraphs where a passage's opening words surely stand, in their order; none when they are not there.
pub(crate) fn opening_places(html: &str, p: &Paras) -> Vec<usize> {
    let mut v: Vec<usize> = places(&head(html), &p.all).iter().map(|x| p.from.partition_point(|&f| f <= x.s) - 1).collect();
    v.sort_unstable();
    v.dedup();
    v
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GlossLinksArgs"))]
pub(crate) struct Args {
    /// the title of the commentary spoken of: a targum is known by it
    title: String,
    /// the lines of the commentary spoken of: those on the verse, and the others of its chapter
    lines: Vec<LineIn>,
    /// the lines on the verse, by their numbers (`i`)
    at: Vec<usize>,
    /// the commentaries on it, each with its passages on the verse (`on` is not used)
    books: Vec<BookIn>,
}

/// The notes of a book whose places are marked in the text, each on the word before its mark. The verse's marks (`at`)
/// and its notes must be the same ones: the notes on another text of the commentary (Ibn Ezra's short one on Exodus)
/// bear numbers too. Then a note whose mark is on another verse of the chapter is linked to it there.
fn by_marks(b: &BookIn, by: &str, a: &Args, out: &mut BookWords) -> Vec<usize> {
    type Marked = ((u32, bool), usize, usize);
    let of = |own: bool| -> Vec<Marked> { a.lines.iter().filter(|l| a.at.contains(&l.i) == own).flat_map(|l| marks(&l.html, by).into_iter().map(|(no, w)| (no, l.i, w))).collect() };
    let once = |v: &[Marked], no| v.iter().filter(|m| m.0 == no).count() == 1;
    let there = of(true);
    let notes: Vec<_> = b.rows.iter().filter_map(|r| Some((numbered(&r.html)?, r.i))).collect();
    let both = there.iter().filter(|m| notes.iter().any(|n| n.0 == m.0)).count();
    let (few, many) = (there.len().min(notes.len()), there.len().max(notes.len()));
    if few == 0 || both * 10 < few * 9 || both < 4 && both * 10 < many * 9 {
        return vec![];
    }
    let mut far = vec![];
    let rest = if both < notes.len() { of(false) } else { vec![] };
    for (no, c) in notes {
        let here = once(&there, no).then_some(&there).or_else(|| (there.iter().all(|m| m.0 != no) && once(&rest, no)).then_some(&rest));
        if let Some(&(_, i, w)) = here.and_then(|v| v.iter().find(|m| m.0 == no)) {
            out.links.push(WordLink { c, i, s: w, e: w, own: None, part: None });
            if !a.at.contains(&i) {
                far.push(i);
            }
        }
    }
    far
}

/// `gloss_links`: the words of a commentary (Rashi) that each passage of the commentaries on it speaks of; the answer is
/// as that of `word_links`, `i` being a line of the commentary spoken of.
pub(crate) fn gloss_links(_: &Path, a: Args) -> Result<WordLinks> {
    let targum = crate::wordtargum::word_for_word(&a.title).is_some();
    let own: Vec<&LineIn> = a.lines.iter().filter(|l| a.at.contains(&l.i)).collect();
    let each: Vec<Base> = own.iter().map(|l| base_of(&l.html)).collect();
    // the lines of the verse are looked in as one
    let mut from = vec![];
    let mut all = Base { toks: vec![], words: vec![], opens: vec![] };
    for b in each {
        from.push(all.words.len());
        all.toks.extend(b.toks);
        all.words.extend(b.words);
        all.opens.extend(b.opens);
    }
    let mut rest: Option<Vec<(usize, Base)>> = None;
    let mut far: Vec<LineWords> = vec![];
    let mut books = vec![];
    for b in &a.books {
        let mut out = BookWords { links: vec![], words: vec![] };
        let mut at: Vec<(usize, Vec<Place>)> = vec![];
        let mut runs: Vec<Vec<(usize, usize, usize)>> = vec![vec![]; b.rows.len()];
        let mut on = vec![false; b.rows.len()];
        if let Some(by) = marked_as(&b.title) {
            for i in by_marks(b, by, &a, &mut out) {
                if let Some(l) = a.lines.iter().find(|l| l.i == i).filter(|_| !far.iter().any(|x| x.i == i)) {
                    far.push(LineWords { i, words: base_of(&l.html).words });
                }
            }
            books.push(out);
            continue;
        }
        for (n, r) in b.rows.iter().enumerate() {
            if targum {
                at.extend(translated(&r.html).iter().map(|h| (n, places(h, &all))).filter(|x| !x.1.is_empty()));
                on[n] = !at.iter().any(|x| x.0 == n) && speaks(&r.html);
                continue;
            }
            let h = head(&r.html);
            let ps = places(&h, &all);
            if !ps.is_empty() {
                at.push((n, ps));
                continue;
            }
            // words that are, all of them, elsewhere in the chapter and at one place alone
            if let Some(p) = h.pieces.iter().max_by_key(|p| p.toks.len()).filter(|p| h.bold && p.toks.len() >= 3) {
                let rest = rest.get_or_insert_with(|| a.lines.iter().filter(|l| !a.at.contains(&l.i)).map(|l| (l.i, base_of(&l.html))).collect());
                let whole = |x: &Place| x.got == p.toks.len() && x.score >= 3 * p.toks.iter().map(|t| weight(&t.t)).sum::<i32>();
                let hit: Vec<(usize, Place, &Base)> = rest
                    .iter()
                    .filter(|(_, b)| p.toks.iter().filter(|t| b.words.contains(&t.t)).count() * 2 >= p.toks.len())
                    .flat_map(|(i, b)| along(&p.toks, b, 0, false, false).into_iter().filter(whole).map(move |x| (*i, x, b)))
                    .collect();
                if let [(i, x, b)] = hit.as_slice() {
                    runs[n].push((*i, x.s, x.e));
                    if !far.iter().any(|l| l.i == *i) {
                        far.push(LineWords { i: *i, words: b.words.clone() });
                    }
                    continue;
                }
            }
            on[n] = speaks(&r.html);
        }
        for ((n, ps), j) in at.iter().zip(in_order(&at)) {
            for (l, &start) in from.iter().enumerate() {
                let end = from.get(l + 1).copied().unwrap_or(all.words.len());
                let (s, e) = (ps[j].s.max(start), (ps[j].e + 1).min(end));
                if s < e {
                    runs[*n].push((own[l].i, s - start, e - 1 - start));
                }
            }
        }
        for n in 1..runs.len() {
            if on[n] {
                runs[n] = runs[n - 1].clone();
            }
        }
        for (r, runs) in b.rows.iter().zip(runs) {
            out.links.extend(runs.into_iter().map(|(i, s, e)| WordLink { c: r.i, i, s, e, own: None, part: None }));
        }
        books.push(out);
    }
    let ends = from.iter().skip(1).copied().chain([all.words.len()]);
    let mut lines: Vec<LineWords> = own.iter().zip(from.iter().zip(ends)).map(|(l, (&s, e))| LineWords { i: l.i, words: all.words[s..e].to_vec() }).collect();
    lines.extend(far);
    Ok(WordLinks { lines, books })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The words of Rashi that each of `gloss` is linked to, `rashi` being his lines on the verse.
    fn found(rashi: &[&str], gloss: &[&str]) -> Vec<String> {
        found_in("רש\"י על בראשית", rashi, "מזרחי", gloss)
    }
    fn found_in(base: &str, rashi: &[&str], title: &str, gloss: &[&str]) -> Vec<String> {
        let lines: Vec<_> = rashi.iter().enumerate().map(|(i, h)| json!({ "i": i, "html": h })).collect();
        let rows: Vec<_> = gloss.iter().enumerate().map(|(i, h)| json!({ "i": i, "html": h })).collect();
        let at: Vec<usize> = (0..rashi.len()).collect();
        let a = crate::contract::args(json!({ "title": base, "lines": lines, "at": at, "books": [{ "title": title, "rows": rows }] }));
        let r = gloss_links(Path::new(""), a).unwrap();
        (0..gloss.len()).map(|c| r.books[0].links.iter().filter(|l| l.c == c).map(|l| r.lines.iter().find(|x| x.i == l.i).unwrap().words[l.s..=l.e].join(" ")).collect::<Vec<_>>().join(" | ")).collect()
    }

    const FIRST: &str = "<b>בראשית.</b> אָמַר רַבִּי יִצְחָק לֹא הָיָה צָרִיךְ לְהַתְחִיל אֶת הַתּוֹרָה אֶלָּא מֵהַחֹדֶשׁ הַזֶּה לָכֶם (שמות יב, ב), שֶׁהִיא מִצְוָה רִאשׁוֹנָה שֶׁנִּצְטַוּוּ בָּהּ יִשְׂרָאֵל, וּמַה טַּעַם פָּתַח בִּבְרֵאשִׁית";

    #[test]
    fn the_words_of_the_commentary_are_found() {
        let r = found(
            &[FIRST, "<b>בראשית ברא.</b> אין המקרא הזה אומר אלא דרשני"],
            &[
                "<b>בראשית. אלא מהחדש הזה.</b> שאע\"פ שכל הספורים",
                "<b>אמר רבי יצחק.</b> המפרשים מקשים",
                "<b>ומה טעם פתח בבראשית.</b> פירוש",
                "פירש\"י אמר ר' יצחק כו' נהירנא כד הוינא טליא",
                "<b>רש\"י</b> שהיא מצוה ראשונה כו' לשון מהר\"י",
                "<b>אין המקרא הזה אומר וכו'.</b> דקשה ליה",
            ],
        );
        assert_eq!(r, ["אלא מהחדש הזה", "אמר רבי יצחק", "ומה טעם פתח בבראשית", "אמר רבי יצחק", "שהיא מצוה ראשונה", "אין המקרא הזה אומר"]);
    }

    #[test]
    fn what_is_not_surely_there_is_not_linked() {
        let r = found(&[FIRST], &["<b>ובי\"ד למרדן.</b> פירוש", "סליק פרשת בראשית", "<b>אמר רבי יצחק.</b> קשה", "<b>ונ\"ל</b> דהכי קאמר", "וקצת קשה על דבריו שהרי כתב במקום אחר"]);
        assert_eq!(r, ["", "", "אמר רבי יצחק", "אמר רבי יצחק", ""]);
    }

    #[test]
    fn a_place_is_kept_by_the_line_it_is_in() {
        let r = found(&["<b>פרו.</b> לשון פרי", "<b>ורבו.</b> אם לא אמר אלא פרו היה אחד מוליד אחד ולא יותר"], &["פרו לשון פרי כלומר עשו פירות", "<b>ורבו. אם לא אמר אלא פרו.</b> פי'"]);
        assert_eq!(r, ["פרו לשון פרי", "ורבו אם לא אמר אלא פרו"]);
    }

    #[test]
    fn a_commentary_on_a_targum_is_linked_to_the_words_of_the_targum() {
        let onkelos = "(יא) וַהֲוָה כַּד קָרִיב לְמֵיעַל לְמִצְרַיִם וַאֲמַר לְשָׂרַי אִתְּתֵיהּ הָא כְעַן יְדַעִית אֲרֵי אִתְּתָא שַׁפִּירַת חֵיזוּ אָתְּ";
        let r = found_in(
            "תרגום אונקלוס על בראשית",
            &[onkelos],
            "נתינה לגר",
            &["<b>יפת מראה, שפירת חיזו.</b> ולקמן ת' יאיא בחזוא", "<b>ויהי כאשר הקריב, והוה כד קריב, לבוא, למיעל.</b> כדרכו", "<b>הנה נא</b> תרגם אונקלוס <b>הא כען</b>. עיין רמב\"ן", "<b>אל שרי, ואמר לאברם.</b> ט\"ס"],
        );
        assert_eq!(r, ["שפירת חיזו", "והוה כד קריב | למיעל", "הא כען", ""]);
    }

    #[test]
    fn notes_are_linked_by_their_marks_in_the_text() {
        let mark = |n: &str| format!("<i data-commentator=\"Mechokekei Yehudah; Yahel Ohr\" data-label=\"{n}\"></i>");
        let first = format!("<b>ואלה,</b> טעם הוי\"ו{} בעבור שהזכיר (ברא' נ כב){} הזכיר כי אחיו", mark("ד"), mark("ה*"));
        let second = format!("ופרו ורבו{}", mark("טו"));
        let title = "מחוקקי יהודה יהל אור";
        let notes = ["(ד) כי הוי\"ו נוספת", "(ה*) שם", "(ט\"ו) הזכיר כי אחיו"];
        assert_eq!(found_in("אבן עזרא על שמות", &[&first, &second], title, &notes), ["הויו", "שהזכיר", "ורבו"]);
        // the notes on another text, and a text with no marks: nothing is guessed from their words
        assert_eq!(found_in("אבן עזרא על שמות", &[&first, &second], title, &["(א) בעבור שהזכיר הזכיר כי אחיו", "(ד) כן"]), ["", ""]);
        assert_eq!(found_in("אבן עזרא על שמות", &["בעבור שהזכיר הזכיר כי אחיו"], title, &["(א) בעבור שהזכיר הזכיר כי אחיו"]), [""]);
    }
}
