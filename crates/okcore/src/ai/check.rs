//! The references and quotations of a text, checked one by one: is there such a place, and are these its words. What
//! is not there is looked for elsewhere — in the same book, then in the whole library, the early sources first — and
//! told as found there, never as an answer to what was meant.

use super::tools::{link, parsed, place_of};
use super::{period, place, Library};
use crate::bookparse::Parsed;
use anyhow::{bail, Result};
use serde_json::Value;
use std::fmt::Write;
use std::path::Path;
use std::time::{Duration, Instant};

/// References in one call, and how long it may take: the bridge gives a tool a minute.
const MOST: usize = 40;
const TIME: Duration = Duration::from_secs(35);

/// A word of a text as two texts are compared: its letters, and its letters without ו and י inside it (full and
/// defective spelling are the same word).
struct Word {
    w: String,
    bones: String,
    entry: usize,
}
fn words_of(text: &str, entry: usize, out: &mut Vec<Word>) {
    for w in super::chat::said::plain(text).split(' ').filter(|w| !w.is_empty()) {
        let bones: String = w.chars().enumerate().filter(|&(i, c)| i == 0 || !matches!(c, 'ו' | 'י')).map(|x| x.1).collect();
        out.push(Word { w: w.to_string(), bones, entry });
    }
}
/// The words of some lines of a book, without their notes.
fn words_in(p: &Parsed, from: usize, to: usize) -> Vec<Word> {
    let mut v = vec![];
    for i in from..to.min(p.e.len()) {
        if p.e[i].h.is_none() {
            words_of(&super::text::bare(&p.e[i].html), i, &mut v);
        }
    }
    v
}

/// Where in `text` the words of `quote` stand best: (how many words differ, from, to).
fn nearest(quote: &[Word], text: &[Word]) -> (usize, usize, usize) {
    // the distance of the quotation from any run of the text's words (a run may begin and end anywhere)
    let n = quote.len();
    let mut row: Vec<(usize, usize)> = (0..=n).map(|i| (i, 0)).collect();
    let mut best = (n, 0, 0);
    for (j, t) in text.iter().enumerate() {
        let mut diag = row[0];
        row[0] = (0, j + 1);
        for i in 1..=n {
            let same = quote[i - 1].bones == t.bones;
            let up = row[i];
            let step = [(diag.0 + usize::from(!same), diag.1), (up.0 + 1, up.1), (row[i - 1].0 + 1, row[i - 1].1)];
            row[i] = step.into_iter().min_by_key(|x| x.0).unwrap_or(up);
            diag = up;
        }
        if row[n].0 < best.0 {
            best = (row[n].0, row[n].1, j + 1);
        }
    }
    best
}

#[derive(PartialEq, Debug)]
enum Told {
    Exact,
    Spelling,
    Near,
    No,
}
/// How a quotation stands in a text, and where. Its parts (…, [ … ]) are looked for each by itself.
fn compare(quote: &str, text: &[Word]) -> (Told, usize, usize) {
    let mut all = (Told::Exact, usize::MAX, 0);
    let mut words = 0;
    for part in parts(quote) {
        words += part.len();
        let (d, from, to) = nearest(&part, text);
        let told = if d == 0 {
            if part.iter().map(|w| &w.w).eq(text[from..to].iter().map(|w| &w.w)) {
                Told::Exact
            } else {
                Told::Spelling
            }
        // a word or two of a short quotation, up to two fifths of a long one
        } else if d * 5 <= part.len() * 2 {
            Told::Near
        } else {
            return (Told::No, 0, 0);
        };
        all.0 = match (all.0, told) {
            (Told::Near, _) | (_, Told::Near) => Told::Near,
            (Told::Spelling, _) | (_, Told::Spelling) => Told::Spelling,
            _ => Told::Exact,
        };
        (all.1, all.2) = (all.1.min(from), all.2.max(to));
    }
    if words == 0 {
        return (Told::No, 0, 0);
    }
    all
}
fn parts(quote: &str) -> Vec<Vec<Word>> {
    let q = quote.replace("...", "…").replace(['[', ']'], "…");
    q.split('…')
        .map(|p| {
            let mut v = vec![];
            words_of(p, 0, &mut v);
            // "וגו'" and "וכו'" say that the text goes on
            v.retain(|w| !matches!(w.w.as_str(), "וגו" | "וכו" | "וגומר" | "וכולי"));
            v
        })
        .filter(|v| !v.is_empty())
        .collect()
}
/// The source's own words at a run of its words: the lines they stand in, cut around them.
fn source_words(p: &Parsed, text: &[Word], from: usize, to: usize) -> String {
    let (Some(a), Some(b)) = (text.get(from), text.get(to.saturating_sub(1))) else { return String::new() };
    let t = (a.entry..=b.entry).filter(|&i| p.e[i].h.is_none()).map(|i| super::text::plain(&p.e[i].html, false)).collect::<Vec<_>>().join(" ");
    super::tools::around(&t, &words_as_written(&t, &a.w), 420)
}
/// The first word of the run as the line writes it, for finding the place to cut at.
fn words_as_written<'a>(t: &'a str, w: &str) -> Vec<&'a str> {
    t.split(' ').filter(|x| super::chat::said::plain(x) == w).take(1).collect()
}

pub fn run(data_dir: &Path, lib: &Library, a: &Value) -> Result<String> {
    let items: Vec<(String, String)> = a["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|x| match x {
            Value::String(s) => (s.trim().to_string(), String::new()),
            x => (x["ref"].as_str().unwrap_or("").trim().to_string(), x["quote"].as_str().unwrap_or("").trim().to_string()),
        })
        .filter(|x| !x.0.is_empty() || !x.1.is_empty())
        .collect();
    if items.is_empty() {
        bail!("חסר הפרמטר items: רשימה של מראי מקומות, כל אחד עם ref (מראה המקום כפי שנכתב) ו־quote (לשון הציטוט, אם יש)");
    }
    let t0 = Instant::now();
    let mut n = [0usize; 5];
    let mut body = String::new();
    let mut done = 0;
    for (i, (r, quote)) in items.iter().take(MOST).enumerate() {
        if t0.elapsed() > TIME {
            break;
        }
        done += 1;
        let (kind, text) = one(data_dir, lib, r, quote);
        n[kind] += 1;
        let _ = writeln!(body, "\n{}. {} {}{}", i + 1, ["✓", "≈", "✗", "?", "•"][kind], if r.is_empty() { "(בלי מראה מקום)" } else { r }, if quote.is_empty() { String::new() } else { format!(" — \"{}\"", super::text::cut(quote, 160)) });
        body.push_str(&text);
    }
    let mut out = format!("נבדקו {done} פריטים: ✓ {} מדויקים · ≈ {} בלשון שונה · ✗ {} שהציטוט אינו שם · ? {} שהמקום לא נמצא · • {} שהמקום קיים ולא נמסר ציטוט להשוואה.\n", n[0], n[1], n[2], n[3], n[4]);
    out.push_str(&body);
    if done < items.len() {
        let _ = writeln!(out, "\nלא נבדקו עוד {} פריטים (מפריט {} ואילך). יש לשלוח אותם בקריאה נוספת.", items.len() - done, done + 1);
    }
    let _ = writeln!(out, "\nהבדיקה היא של הלשון בלבד (בלי ניקוד ופיסוק). אם נכתב שהמקור אומר דבר מסוים, יש לקרוא את המקום ולבדוק שזה מה שנאמר בו.");
    Ok(out)
}

/// One of them: its mark (0 ✓, 1 ≈, 2 ✗, 3 ?, 4 •) and what is told of it.
fn one(data_dir: &Path, lib: &Library, r: &str, quote: &str) -> (usize, String) {
    let mut out = String::new();
    let get = |i: usize| parsed(data_dir, &lib.books[i]);
    let has = !parts(quote).is_empty();
    let at = match place::find(lib, r, &get) {
        Ok(p) => p,
        Err(e) => {
            let _ = writeln!(out, "   {e}");
            if has {
                elsewhere(&mut out, data_dir, lib, quote, None);
            }
            return (3, out);
        }
    };
    let (b, p) = (&lib.books[at.book], &at.parsed);
    let write_at = |out: &mut String, i: usize| {
        let place = place_of(p, i, b);
        let _ = writeln!(out, "   {}{} | book: {} | line: {}", b.title, if place.is_empty() { String::new() } else { format!(", {place}") }, b.k, p.e[i].raw);
        if let Some(u) = link(b, Some(p.e[i].raw)) {
            let _ = writeln!(out, "   קישור לפתיחה בתוכנה (להביא גלוי, בבלוק קוד משלו): {u}");
        }
    };
    if !has {
        write_at(&mut out, at.from);
        let first = (at.from..at.to).find(|&i| p.e[i].h.is_none()).map(|i| super::text::plain(&p.e[i].html, false)).unwrap_or_default();
        let _ = writeln!(out, "   שם: {}", super::text::cut(&first, 300));
        return (4, out);
    }
    // the place itself, and a little after it: a quotation may go on over the page
    let text = words_in(p, at.from, at.to + 2);
    let (told, from, to) = compare(quote, &text);
    let there = text.get(from).is_some_and(|w| w.entry < at.to);
    if there && told != Told::No {
        write_at(&mut out, text[from].entry);
        return match told {
            Told::Exact => (0, out),
            Told::Spelling => {
                let _ = writeln!(out, "   מדויק, בהבדלי כתיב מלא וחסר בלבד. לשון המקור: {}", source_words(p, &text, from, to));
                (0, out)
            }
            _ => {
                let _ = writeln!(out, "   הלשון שונה. לשון המקור: {}", source_words(p, &text, from, to));
                (1, out)
            }
        };
    }
    let _ = writeln!(out, "   המקום קיים ({}{}), אבל הציטוט אינו בו.", b.title, Some(place_of(p, at.from, b)).filter(|s| !s.is_empty()).map(|s| format!(", {s}")).unwrap_or_default());
    // elsewhere in the same book
    let all = words_in(p, 0, p.e.len());
    let (told, from, to) = compare(quote, &all);
    if told != Told::No {
        let _ = writeln!(out, "   נמצא באותו ספר במקום אחר{}:", if told == Told::Near { ", בלשון שונה מעט" } else { "" });
        write_at(&mut out, all[from].entry);
        let _ = writeln!(out, "   לשון המקור: {}", source_words(p, &all, from, to));
    } else {
        elsewhere(&mut out, data_dir, lib, quote, Some(at.book));
    }
    (2, out)
}

/// A quotation looked for in the whole library: the earliest places that have it.
fn elsewhere(out: &mut String, data_dir: &Path, lib: &Library, quote: &str, not: Option<usize>) {
    use crate::rsearch::{Gap, QueryIn, TermIn};
    // its longest part, up to seven words of it, side by side (a word left out or added between them is allowed)
    let Some(part) = parts(quote).into_iter().max_by_key(|p| p.len()).filter(|p| p.len() >= 2) else { return };
    let words: Vec<&str> = part.iter().take(7).map(|w| w.w.as_str()).collect();
    let term = |w: &&str| TermIn { text: w.to_string(), pre: false, plene: true, suf: false, approx: false, stem: false, less: vec![] };
    let q = QueryIn { mode: "basic".into(), terms: words.iter().map(term).collect(), gaps: vec![Gap { lo: 1, hi: 2 }; words.len() - 1], ..Default::default() };
    let only = lib.part.then(|| lib.books.iter().map(|b| b.k.clone()).collect());
    let Ok((hits, found)) = crate::corpus::hits_for(data_dir, &q, only) else { return };
    let mut books: Vec<usize> = hits.books.iter().filter_map(|b| lib.by_key.get(&b.k).copied()).filter(|i| Some(*i) != not).collect();
    books.sort_by_key(|&i| (period::rank(&lib.books[i]), i));
    let want: Vec<(String, u32)> = books.iter().take(3).map(|&i| (lib.books[i].k.clone(), 1)).collect();
    let rows = crate::corpus::rows_for(data_dir, &found, &want).unwrap_or_default();
    if rows.is_empty() {
        let _ = writeln!(out, "   הלשון לא נמצאה גם בשאר הספרייה. אפשר לחפש אותה במילים אחרות ב־eshkolot_search.");
        return;
    }
    let _ = writeln!(out, "   הלשון נמצאה בספרייה {}:", if books.len() == 1 { "בספר אחד".to_string() } else { format!("ב־{} ספרים, והמוקדמים שבהם", books.len()) });
    for r in rows {
        let Some(b) = lib.get(&r.k) else { continue };
        let _ = writeln!(out, "   - {}{} ({}) | book: {} | line: {}: {}", b.title, if r.r.is_empty() { String::new() } else { format!(", {}", r.r) }, period::name(b), r.k, r.l, super::text::cut(&super::text::snippet(&r.snip), 220));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_quotation_against_its_source() {
        let text = |s: &str| {
            let mut v = vec![];
            words_of(s, 0, &mut v);
            v
        };
        let src = text("מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בָּעֲרָבִין? מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכוֹל בִּתְרוּמָתָן");
        let told = |q: &str| compare(q, &src).0;
        assert_eq!(told("משעה שהכהנים נכנסים לאכול בתרומתן"), Told::Exact);
        assert_eq!(told("מאימתי קורין את שמע ... נכנסים לאכול וכו'"), Told::Exact);
        assert_eq!(told("מאמתי קורין את שמע בערבין"), Told::Spelling);
        assert_eq!(told("מאימתי קורין את שמע בשחרית משעה שהכהנים"), Told::Near);
        assert_eq!(told("כל ישראל יש להם חלק לעולם הבא"), Told::No);
        // one word that is not there is no quotation "in other words"
        assert_eq!(told("בשחרית"), Told::No);
    }

    #[test]
    fn a_list_is_checked() {
        let tmp = tempfile::tempdir().unwrap();
        let data = crate::ai::tools::tests::library_of(tmp.path());
        let a = json!({ "items": [
            { "ref": "בראשית א, ג", "quote": "ויאמר אלהים יהי אור" },
            { "ref": "בראשית א, א", "quote": "והארץ היתה תהו ובהו" },
            { "ref": "ספר ההלכות סי' א ס\"א", "quote": "מצות נר חנוכה נר אשה וביתו" },
            { "ref": "בראשית א, ב", "quote": "אין מדליקין בשמן שריפה" },
            { "ref": "ספר שאינו פרק ב", "quote": "" },
            "בראשית פ\"ב א",
        ] });
        let t = crate::ai::tools::call(&data, "eshkolot_check_refs", &a).unwrap();
        assert!(t.contains("נבדקו 6 פריטים: ✓ 1 מדויקים · ≈ 1 בלשון שונה · ✗ 2 שהציטוט אינו שם · ? 1 שהמקום לא נמצא · • 1"), "{t}");
        // the verse beside it, in the same book; the source's own words; and a book of the library that has it
        assert!(t.contains("נמצא באותו ספר במקום אחר:\n   בראשית, פרק א | book: ספרים/מקרא/תורה/בראשית.txt | line: 3"), "{t}");
        assert!(t.contains("לשון המקור: (א) מצות נר חנוכה") && t.contains("- ספר ההלכות, סימן ב"), "{t}");
        assert!(crate::ai::tools::call(&data, "eshkolot_check_refs", &json!({})).is_err());
    }
}
