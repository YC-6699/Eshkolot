//! A targum that translates word for word against the words of its verse (the owner's request, Dec 28 2026:
//! Onkelos, and every targum that is truly word for word — not one that expounds, as Yonatan on the Torah).
//!
//! `targum.tsv` is a dictionary made from the targumim themselves (Onkelos and Yonatan on the Prophets, two
//! editions of each, 15,100 verses: which Aramaic word stands where which Hebrew word stands), two tables with an
//! empty line between them, a line a Hebrew word: `word ⇥ Aramaic word + how surely, 1–9 …`; the first by the
//! words without their prefixes, the second by the words as they are. The words are kept as `key` gives them, so
//! two spellings of a word are one. With it and with the letters alike (שמים / שמיא) `align` finds the best way
//! to go along the verse and its targum together; a targum word that translates nothing of the verse stays with
//! no word, and so does a word that is not surely found.
//!
//! Two more dictionaries were made the same way (Dec 29 2026): `ketuvim.tsv`, what the targumim of Proverbs and
//! Chronicles say otherwise than `targum.tsv` (their language is not his), used beside it; and `peshitta.tsv`, the
//! Syriac's own, from the Peshitta on the whole Bible (22,700 verses). A pair met only once or twice in them all is kept
//! as a weak one, believed only beside sure ones.

use std::collections::HashMap;
use std::sync::OnceLock;

type Table = HashMap<&'static str, Vec<(&'static str, u8)>>;
struct Dict {
    stems: Table,
    forms: Table,
}

fn table(t: &'static str) -> Table {
    let line = |l: &'static str| {
        let (w, all) = l.split_once('\t')?;
        let pair = |x: &'static str| Some((x.get(..x.len() - 1)?, x.as_bytes().last()?.wrapping_sub(b'0')));
        Some((w, all.split(' ').filter_map(pair).collect()))
    };
    t.lines().filter_map(line).collect()
}
/// The dictionary of Rav Saadia Gaon's Arabic, made from his own translation of the Torah (5,846 verses).
fn arabic() -> &'static Table {
    static D: OnceLock<Table> = OnceLock::new();
    D.get_or_init(|| table(include_str!("rasag.tsv")))
}
fn both(t: &'static str) -> Dict {
    let (a, b) = t.split_once("\n\n").unwrap_or_default();
    Dict { stems: table(a), forms: table(b) }
}
fn dict() -> &'static Dict {
    static D: OnceLock<Dict> = OnceLock::new();
    D.get_or_init(|| both(include_str!("targum.tsv")))
}
/// What the targumim of Proverbs and Chronicles add to it.
fn ketuvim() -> &'static Dict {
    static D: OnceLock<Dict> = OnceLock::new();
    D.get_or_init(|| both(include_str!("ketuvim.tsv")))
}
fn syriac() -> &'static Dict {
    static D: OnceLock<Dict> = OnceLock::new();
    D.get_or_init(|| both(include_str!("peshitta.tsv")))
}

/// The books that Yonatan ben Uziel translated: the Prophets (the targum on the Torah that bears his name expounds,
/// and is not word for word).
#[rustfmt::skip]
const PROPHETS: [&str; 21] = [
    "יהושע", "שופטים", "שמואל א", "שמואל ב", "מלכים א", "מלכים ב", "ישעיהו", "ירמיהו", "יחזקאל",
    "הושע", "יואל", "עמוס", "עובדיה", "יונה", "מיכה", "נחום", "חבקוק", "צפניה", "חגי", "זכריה", "מלאכי",
];

/// The other books whose targum goes word for word (that of the Psalms, of Job and of the Megillot expounds).
const KETUVIM: [&str; 3] = ["משלי", "דברי הימים א", "דברי הימים ב"];

/// A translation that goes word for word.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Targum {
    Onkelos,
    /// on the Prophets
    Yonatan,
    /// Rav Saadia Gaon's Arabic; some editions have a line of it and a line that translates it into Hebrew
    Rasag,
    /// the Yerushalmi on the Torah and Neofiti: they translate and expound by turns
    Yerushalmi,
    /// on Proverbs and on Chronicles
    Ketuvim,
    /// the Syriac translation of the Bible, in Hebrew letters
    Peshitta,
}
/// Is a book such a targum, by its name: Onkelos, Rav Saadia Gaon, or Yonatan on the Prophets (the owner's choice, Dec
/// 28 2026: all of them alike, also where he often expounds — there `align` links only the words it surely finds)?
pub(crate) fn word_for_word(title: &str) -> Option<Targum> {
    if ["על אונקלוס", "על תרגום", "ביאור", "פירוש", "הערות", "ליקוטים"].iter().any(|w| title.contains(w)) {
        return None;
    }
    let on = title.split_once("יונתן").map(|(_, on)| on.trim().trim_start_matches("על ").trim());
    let rasag = title.contains("תפסיר") && ["רס", "סעדיה"].iter().any(|w| title.contains(w));
    // (the Paris manuscript quotes the verse in Hebrew and expounds it: it translates nothing word for word)
    let yerushalmi = title.contains("תרגום") && (title.contains("ירושלמי") || title.contains("ניאופיטי")) && !title.contains("פאריס");
    let ketuvim = title.trim().strip_prefix("תרגום ").map(|on| on.trim_start_matches("על ").trim());
    match () {
        _ if title.trim_start().starts_with("פשיטתא") => Some(Targum::Peshitta),
        _ if ketuvim.is_some_and(|on| KETUVIM.contains(&on)) => Some(Targum::Ketuvim),
        _ if title.contains("אונקלוס") => Some(Targum::Onkelos),
        _ if rasag => Some(Targum::Rasag),
        _ if yerushalmi => Some(Targum::Yerushalmi),
        _ if on.is_some_and(|on| PROPHETS.contains(&on)) => Some(Targum::Yonatan),
        _ => None,
    }
}

/// A word as the dictionary keeps it: no final letters, and no ו or י inside it.
fn key(w: &str) -> String {
    // (the Name with a letter before it: דיי is not די)
    if w.chars().count() <= 3 && w.ends_with("יי") {
        return w.to_string();
    }
    let c: Vec<char> = w.chars().map(crate::wordlinks::fin).collect();
    let last = c.len().saturating_sub(1);
    c.iter().enumerate().filter(|&(i, c)| i == 0 || i == last || !matches!(c, 'ו' | 'י')).map(|(_, c)| *c).collect()
}
/// A key without a joined ו and one more prefix.
fn stem<'a>(k: &'a str, prefixes: &str) -> &'a str {
    let long = |s: &str, n: usize| s.chars().count() > n;
    let k = if long(k, 2) { k.strip_prefix('ו').unwrap_or(k) } else { k };
    if long(k, 3) {
        k.strip_prefix(|c| prefixes.contains(c)).unwrap_or(k)
    } else {
        k
    }
}

/// The letters of one word found in the other in their order, as a share of both: 0–1.
fn alike(h: &str, a: &str) -> f32 {
    let (h, a): (Vec<char>, Vec<char>) = (h.chars().collect(), a.chars().collect());
    if h.len().min(a.len()) < 2 {
        return 0.0;
    }
    let mut last = vec![0f32; a.len() + 1];
    for &x in &h {
        let mut row = vec![0f32; a.len() + 1];
        for (j, &y) in a.iter().enumerate() {
            let same = match (x, y) {
                _ if x == y => 1.0,
                // the letters that Aramaic changes: שור / תור, זהב / דהב, ארץ / ארעא
                ('ש', 'ת' | 'ס') | ('ז', 'ד') | ('צ', 'ט' | 'ע') | ('ה', 'א' | 'ת') | ('מ', 'נ') => 0.7,
                _ => 0.0,
            };
            row[j + 1] = row[j].max(last[j + 1]).max(if same > 0.0 { last[j] + same } else { 0.0 });
        }
        last = row;
    }
    2.0 * last[a.len()] / (h.len() + a.len()) as f32
}

struct Word {
    key: String,
    stem: String,
}
fn word(w: &str, prefixes: &str) -> Word {
    let key = key(w);
    let stem = stem(&key, prefixes).to_string();
    Word { key, stem }
}

/// A word of the Arabic: `stem` without the letters joined before it and the article (the dictionary's own form),
/// `key` the same without its long vowels, by which it is alike to a Hebrew word (סלאם / שלום).
fn arabic_word(w: &str) -> Word {
    let c: Vec<char> = w.chars().map(crate::wordlinks::fin).collect();
    let s: String = c.iter().collect();
    let long = |s: &str, n: usize| s.chars().count() > n;
    if s.ends_with("אללה") || s == "ללה" {
        return Word { key: "אללה".into(), stem: "אללה".into() };
    }
    let s = if long(&s, 3) { s.strip_prefix(['ו', 'פ']).unwrap_or(&s) } else { &s };
    let article = ["באל", "כאל", "אל", "לל"].iter().find_map(|p| s.strip_prefix(p).filter(|r| long(r, 1)));
    let s = article.unwrap_or(if long(s, 3) { s.strip_prefix(['ב', 'ל', 'כ']).unwrap_or(s) } else { s });
    let last = s.chars().count().saturating_sub(1);
    let key = s.chars().enumerate().filter(|&(i, c)| i == 0 || i == last || !matches!(c, 'א' | 'ו' | 'י')).map(|(_, c)| c).collect();
    Word { key, stem: s.to_string() }
}

/// The language a line is written in.
#[derive(Clone, Copy, PartialEq)]
enum Tongue {
    Aramaic,
    /// the Aramaic of Proverbs and Chronicles
    Ketuvim,
    Syriac,
    Arabic,
    Hebrew,
}

/// How surely one word translates the other: 0–1.
fn score(t: Tongue, h: &Word, a: &Word) -> f32 {
    let of = |t: &Table, x: &str, y: &str| t.get(x).and_then(|v| v.iter().find(|p| p.0 == y)).map_or(0.0, |p| p.1 as f32 / 9.0);
    if t == Tongue::Arabic {
        let letters = alike(&h.stem, &a.key);
        let letters = if letters < 0.7 { 0.0 } else { (letters - 0.45) / 0.55 * 0.8 };
        return 1.0 - (1.0 - of(arabic(), &h.stem, &a.stem)) * (1.0 - letters);
    }
    let d = if t == Tongue::Syriac { syriac() } else { dict() };
    let letters = alike(&h.stem, &a.stem).max(alike(&h.key, &a.key));
    // (Syriac letters alone say less: נמות is not מבית)
    let least = if t == Tongue::Syriac { 0.72 } else { 0.6 };
    let letters = if letters < least { 0.0 } else { (letters - 0.45) / 0.55 * 0.9 };
    // the Name (and אלהים, which the targum gives by it), however either of them writes it
    if matches!(a.key.as_str(), "יי" | "דיי" | "ויי" | "ביי" | "מיי" | "ליי") && (h.stem == "אלהמ" || h.key.ends_with("הה") && h.key.contains('י')) {
        return 1.0;
    }
    let (mut form, mut stem) = (of(&d.forms, &h.key, &a.key), of(&d.stems, &h.stem, &a.stem));
    if t == Tongue::Ketuvim {
        let own = ketuvim();
        (form, stem) = (form.max(of(&own.forms, &h.key, &a.key)), stem.max(of(&own.stems, &h.stem, &a.stem)));
    }
    1.0 - (1.0 - form) * (1.0 - stem) * (1.0 - letters)
}

/// A word left with no word costs a little, and two words that have nothing to do with one another never meet.
const ALONE: f32 = 0.05;
const LEAST: f32 = 0.08;
/// A pair that needs nothing around it to be believed, and the share of the targum's words in such pairs from which
/// the whole verse is a translation word for word: there a weaker pair is believed for its place, and elsewhere only
/// a fair one right beside a sure one.
const SURE: f32 = 0.35;
const FAIR: f32 = 0.15;
const CLOSE: f32 = 0.75;
/// The share of sure pairs below which a verse of the Peshitta is not taken for a translation of this verse.
const STRANGE: f32 = 0.2;
/// How far from its place in the verse a word may be put by a translation that changes the order of the words.
const MOVED: usize = 6;
/// What a word beside a pair must be worth where the targum expounds by turns.
const SURER: f32 = 0.5;

/// The words of a targum that translate the words of its verse: (word of the verse, word of the targum), in the
/// targum's order. (Onkelos is known to go word for word all along: every verse of his is `CLOSE`.)
pub(crate) fn align(verse: &[String], targum: &[String], of: Targum) -> Vec<(usize, usize)> {
    // a line of Hebrew beside Rav Saadia's own: תרגום: …
    let hebrew = of == Targum::Rasag && targum.first().is_some_and(|w| w == "תרגום");
    let tongue = match of {
        _ if hebrew => Tongue::Hebrew,
        Targum::Rasag => Tongue::Arabic,
        Targum::Ketuvim => Tongue::Ketuvim,
        Targum::Peshitta => Tongue::Syriac,
        _ => Tongue::Aramaic,
    };
    let moves = of == Targum::Peshitta;
    let turns = of == Targum::Yerushalmi;
    let faithful = of == Targum::Onkelos;
    let h: Vec<Word> = verse.iter().map(|w| word(w, "הבכלמש")).collect();
    let a: Vec<Word> = targum.iter().map(|w| if tongue == Tongue::Arabic { arabic_word(w) } else { word(w, "דבכלמ") }).collect();
    let (n, k) = (h.len(), a.len());
    let worth_of = |i: usize, j: usize| match tongue {
        Tongue::Hebrew => crate::wordlinks::hebrew_of(&targum[j], &verse[i]),
        t => score(t, &h[i], &a[j]),
    };
    // the best way through both, from their ends: its worth, and its first step (a word of the verse passed over,
    // a word of the targum, or a pair)
    let mut best = vec![vec![0f32; k + 1]; n + 1];
    let mut step = vec![vec![0u8; k + 1]; n + 1];
    for i in (0..=n).rev() {
        for j in (0..=k).rev() {
            let mut b = (f32::MIN, 0u8);
            if i == n && j == k {
                continue;
            }
            if i < n {
                b = (best[i + 1][j] - ALONE, 1);
            }
            if j < k && best[i][j + 1] - ALONE > b.0 {
                b = (best[i][j + 1] - ALONE, 2);
            }
            if i < n && j < k {
                let s = worth_of(i, j);
                if s > LEAST && best[i + 1][j + 1] + s > b.0 {
                    b = (best[i + 1][j + 1] + s, 3);
                }
            }
            (best[i][j], step[i][j]) = b;
        }
    }
    let mut of: Vec<Option<usize>> = vec![None; k];
    let (mut i, mut j) = (0, 0);
    while i < n || j < k {
        match step[i][j] {
            1 => i += 1,
            2 => j += 1,
            _ => {
                of[j] = Some(i);
                i += 1;
                j += 1;
            }
        }
    }
    let worth: Vec<f32> = of.iter().enumerate().map(|(j, i)| i.map_or(0.0, |i| worth_of(i, j))).collect();
    let sure = worth.iter().filter(|&&s| s >= SURE).count() as f32 / k.max(1) as f32;
    // (a verse of the Peshitta with little of its verse in it is most often another one: the Psalms are numbered
    // otherwise there, without their headings)
    let expounds = turns || moves && sure < STRANGE;
    let close = faithful || sure >= CLOSE;
    if !close {
        // the pair right before it, or right after it
        let beside = |j: usize, i: usize| {
            let at = |j: Option<usize>, i: Option<usize>| j.zip(i).is_some_and(|(j, i)| worth.get(j).is_some_and(|&s| s >= SURE) && of[j] == Some(i));
            // (Arabic has no word for את: the words around it stand side by side)
            let passed = |x: &usize| tongue == Tongue::Arabic && matches!(h[*x].key.as_str(), "את" | "ואת");
            at(j.checked_sub(1), (0..i).rev().find(|x| !passed(x))) || at(Some(j + 1), (i + 1..n).find(|x| !passed(x)))
        };
        let keep = |j: usize, i: usize| worth[j] >= SURE || worth[j] >= FAIR && beside(j, i);
        of = of.iter().enumerate().map(|(j, i)| i.filter(|&i| keep(j, i))).collect();
        if expounds {
            // a word of a long exposition may meet a word of the verse by chance: it is believed only among others
            let near = |j: usize, i: usize| {
                let sure = |x: usize| worth[x] >= SURER && of[x].is_some_and(|y| y != i && y.abs_diff(i) <= 2);
                (j.saturating_sub(2)..k.min(j + 3)).any(|x| x != j && sure(x))
            };
            of = of.iter().enumerate().map(|(j, i)| i.filter(|&i| worth[j] >= SURER && near(j, i))).collect();
        }
    }
    let mut out = joined(&h, &a, &mut of, close);
    if moves && !expounds {
        let found = moved(&out, n, k, worth_of);
        out.extend(found);
    }
    out.sort_unstable_by_key(|p| (p.1, p.0));
    out.dedup();
    out
}

/// Words that the translation puts in another order (אשר יהוה אלהיך נתן → דיהב לך מריא אלהך): of the words with no pair
/// of their own on either side, each two that are surely one another's and nobody else's, near the same place.
fn moved(out: &[(usize, usize)], n: usize, k: usize, worth: impl Fn(usize, usize) -> f32) -> Vec<(usize, usize)> {
    let free_h: Vec<usize> = (0..n).filter(|i| !out.iter().any(|p| p.0 == *i)).collect();
    let free_a: Vec<usize> = (0..k).filter(|j| !out.iter().any(|p| p.1 == *j)).collect();
    // where in the verse the words around a word of the translation stand
    let place = |j: usize| out.iter().min_by_key(|p| p.1.abs_diff(j)).map(|p| p.0);
    let near = |i: usize, j: usize| place(j).is_some_and(|at| at.abs_diff(i) <= MOVED);
    let fits = |i: usize, j: usize| near(i, j) && worth(i, j) >= SURER;
    let of_h = |i: usize| free_a.iter().filter(|&&j| fits(i, j)).count();
    let mut found = vec![];
    for &j in &free_a {
        let mut can = free_h.iter().copied().filter(|&i| fits(i, j));
        if let (Some(i), None) = (can.next(), can.next()) {
            if of_h(i) == 1 {
                found.push((i, j));
            }
        }
    }
    found
}

/// Is this word one with the word before it: קדם יי for ליהוה, יומא דין for היום, סחור סחור for סביב?
fn goes_with(h: &[Word], a: &[Word], of: &[Option<usize>], j: usize) -> bool {
    let Some(before) = j.checked_sub(1) else { return false };
    let Some(i) = of[before] else { return false };
    match a[j].key.as_str() {
        // (ליהוה, without the letters a key leaves out)
        "יי" => h[i].key.ends_with("הה"),
        "דנ" => a[before].key == "ימא" && h[i].key == "הימ",
        w => a[before].key == w,
    }
}

/// What stands between two pairs with no pair of its own: as many words on each side, one or two, are one
/// another's in a `close` verse (a rare word that the dictionary does not know); אשר is in the ד of the word after it, אל in its ל; and the
/// words that Onkelos puts before the Name (מן קדם) are of the Name.
fn joined(h: &[Word], a: &[Word], of: &mut [Option<usize>], close: bool) -> Vec<(usize, usize)> {
    let k = of.len();
    let mut j = 0;
    while j < k {
        if of[j].is_some() {
            j += 1;
            continue;
        }
        let end = (j..k).find(|&x| of[x].is_some()).unwrap_or(k);
        // only between two pairs: before the first and after the last there is nothing to hold the words to
        let held = close && j > 0 && end < k;
        let from = j.checked_sub(1).and_then(|x| of[x]).map_or(0, |x| x + 1);
        let to = of.get(end).copied().flatten().unwrap_or(h.len());
        if held && end - j == to - from && end - j <= 2 && h[from..to].iter().all(|w| !matches!(w.key.as_str(), "את" | "ואת")) {
            for x in j..end {
                of[x] = Some(from + x - j);
            }
        } else if end < k && a[end].key == "יי" && (j..end).all(|x| matches!(a[x].key.as_str(), "קדמ" | "מנ")) {
            let name = of[end];
            of[j..end].fill(name);
        } else if goes_with(h, a, of, j) {
            of[j] = of[j - 1];
            j += 1;
            continue;
        }
        if end < k && a[end].key == a[end - 1].key {
            of[end - 1] = of[end];
        }
        j = end;
    }
    let mut out: Vec<(usize, usize)> = of.iter().enumerate().filter_map(|(j, i)| Some(((*i)?, j))).collect();
    for i in 0..h.len().saturating_sub(1) {
        // אשר שלח → דשלח, אל משה → למשה
        let first = match h[i].key.as_str() {
            "אשר" => "ד",
            "אל" => "ל",
            "ואל" => "ול",
            _ => continue,
        };
        if !out.iter().any(|p| p.0 == i) {
            if let Some(&(_, j)) = out.iter().find(|p| p.0 == i + 1 && a[p.1].key.starts_with(first)) {
                out.push((i, j));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn which_targumim_go_word_for_word() {
        let of = ["תרגום אונקלוס על בראשית", "אונקלוס בראשית", "תרגום יונתן על ישעיהו", "תרגום יונתן על שמואל א", "תרגום ותפסיר רס\"ג"].map(word_for_word);
        assert_eq!(of, [Targum::Onkelos, Targum::Onkelos, Targum::Yonatan, Targum::Yonatan, Targum::Rasag].map(Some));
        assert_eq!(["תרגום יונתן על בראשית", "נתינה לגר על אונקלוס", "שרח - ליקוטים מפי רס\"ג והוספות"].map(word_for_word), [None; 3]);
    }
    #[test]
    fn words_added_by_the_targum_are_linked_to_nothing() {
        let w = |s: &str| s.split(' ').map(String::from).collect::<Vec<_>>();
        let (v, t) = (w("ויעל אלהים מעל אברהם"), w("ואסתלק יקרא דיי מעלוהי דאברהם"));
        let pairs: Vec<String> = align(&v, &t, Targum::Yonatan).into_iter().map(|(i, j)| format!("{}={}", v[i], t[j])).collect();
        // (יקרא is the targum's own; and a pair the dictionary does not know, ויעל / ואסתלק, is not guessed)
        assert_eq!(pairs, ["אלהים=דיי", "מעל=מעלוהי", "אברהם=דאברהם"]);
    }
    #[test]
    fn the_translation_of_rav_saadia() {
        let w = |s: &str| s.split(' ').map(String::from).collect::<Vec<_>>();
        let pairs = |v: &str, t: &str| -> Vec<String> {
            let (v, t) = (w(v), w(t));
            align(&v, &t, Targum::Rasag).into_iter().map(|(i, j)| format!("{}={}", v[i], t[j])).collect()
        };
        let v = "ואלה שמות בני ישראל הבאים";
        // both editions, each in its spelling, and the Hebrew line under his words
        assert_eq!(pairs(v, "הדה אסמא בני אסראיל אלדאכלין"), ["ואלה=הדה", "שמות=אסמא", "בני=בני", "ישראל=אסראיל", "הבאים=אלדאכלין"]);
        assert_eq!(pairs(v, "והדה אסמאא בני יסראאיל אלדאכלין"), ["ואלה=והדה", "שמות=אסמאא", "בני=בני", "ישראל=יסראאיל", "הבאים=אלדאכלין"]);
        assert_eq!(pairs(v, "תרגום ואלה שמות בני ישראל הנכנסים"), ["ואלה=ואלה", "שמות=שמות", "בני=בני", "ישראל=ישראל"]);
    }
    #[test]
    fn a_word_of_an_exposition_is_linked_only_among_others() {
        let w = |s: &str| s.split(' ').map(String::from).collect::<Vec<_>>();
        let pairs = |v: &str, t: &str| -> Vec<String> {
            let (v, t) = (w(v), w(t));
            align(&v, &t, Targum::Yerushalmi).into_iter().map(|(i, j)| format!("{}={}", v[i], t[j])).collect()
        };
        // it translates here
        assert_eq!(pairs("ויקרא אלהים לרקיע שמים ויהי ערב", "וקרא ממרא דיי לרקיעא שמיא והוה רמש"), ["ויקרא=וקרא", "אלהים=דיי", "לרקיע=לרקיעא", "שמים=שמיא", "ויהי=והוה", "ערב=רמש"]);
        // and here it tells a story, in which one word is of the verse
        assert!(pairs("שמעון ולוי אחים כלי חמס מכרתיהם", "אמר אבונן מן שרויא הוו כרכא בלבא דילהון כלי דקרבא").is_empty());
        assert_eq!(["תרגום ירושלמי", "תרגום ניאופיטי"].map(word_for_word), [Some(Targum::Yerushalmi); 2]);
        assert_eq!(word_for_word("תרגום ירושלמי - כתב יד פאריס"), None);
    }
    #[test]
    fn the_targum_of_ketuvim_and_the_peshitta() {
        let w = |s: &str| s.split(' ').map(String::from).collect::<Vec<_>>();
        let pairs = |v: &str, t: &str, of: Targum| -> Vec<String> {
            let (v, t) = (w(v), w(t));
            align(&v, &t, of).into_iter().map(|(i, j)| format!("{}={}", v[i], t[j])).collect()
        };
        assert_eq!(["תרגום משלי", "תרגום דברי הימים א"].map(word_for_word), [Some(Targum::Ketuvim); 2]);
        assert_eq!(["פשיטתא - בראשית", "פשיטתא - משלי"].map(word_for_word), [Some(Targum::Peshitta); 2]);
        assert_eq!(["תרגום איוב", "תרגום תהלים"].map(word_for_word), [None; 2]);
        assert_eq!(pairs("עין תלעג לאב", "עינא דמצריא לאב", Targum::Ketuvim), ["עין=עינא", "תלעג=דמצריא", "לאב=לאב"]);
        assert_eq!(pairs("ונקומה ונעלה בית אל", "וקומו נסק לבית איל", Targum::Peshitta), ["ונעלה=נסק", "בית=לבית", "אל=איל"]);
        // its own order of the words: אשר יהוה אלהיך נתן לך → דיהב לך מריא אלהך
        let of = pairs("כי תבא אל הארץ אשר יהוה אלהיך נתן לך", "מא דעאל אנת לארעא דיהב לך מריא אלהך", Targum::Peshitta);
        for p in ["הארץ=לארעא", "יהוה=מריא", "אלהיך=אלהך", "נתן=דיהב", "לך=לך"] {
            assert!(of.iter().any(|x| x == p), "{p}: {of:?}");
        }
        // a verse that is another one there (the Psalms are numbered otherwise): nothing is linked by chance
        let of = pairs("אלהים צבאות השיבנו והאר פניך ונושעה", "גפתא אפקת מן מצרין אובדת עממא ונצבתה", Targum::Peshitta);
        assert!(of.is_empty(), "{of:?}");
    }
}
