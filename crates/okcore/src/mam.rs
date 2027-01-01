//! The Bible's text from MAM (מקרא על פי המסורה), always its newest version (the owner's decision, Dec
//! 2026: one text of the Bible in the program, MAM's, never Otzaria's older copy of it nor another
//! edition). MAM is kept up to date at github.com/bdenckla/MAM-basics; its `MAM-simple` JSON is read
//! here and every verse is written in the very form of MAM's own export for Sefaria (`MAM-for-Sefaria`,
//! `py/mb_sefaria/mam4sef_handlers.py`), which is the form Otzaria's books have: the ketiv `(…)` and the
//! qere `[…]` in `mam-kq` spans, the legarmeh ` <b>׀</b>`, the paseq ` <small>׀</small> ` (with a thin space, U+2009, where MAM writes `&thinsp;`),
//! the open and closed portions, large, small and hung letters.
//!
//! `apply` (`packtool mam <pack> <MAM-simple folder>`) puts the verses into the pack's 39 books of the
//! Bible, after every build, line for line: the books keep Otzaria's chapters and verses (the Sefaria
//! versification, `json-vtrad-sef` where MAM keeps one, else MAM's own, which is the same there), so
//! every line keeps its links, references and divisions. A book whose chapters or verses do not match
//! is left as it is and reported, never changed by half.

use anyhow::{anyhow, bail, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

/// The books: the title the packs give them, MAM-simple's book (OSIS) and its file (book group).
pub const BOOKS: [(&str, &str, &str); 39] = [
    ("בראשית", "Gen", "Gen"),
    ("שמות", "Exod", "Exod"),
    ("ויקרא", "Lev", "Lev"),
    ("במדבר", "Num", "Num"),
    ("דברים", "Deut", "Deut"),
    ("יהושע", "Josh", "Josh"),
    ("שופטים", "Judg", "Judg"),
    ("שמואל א", "1Sam", "1Sam-2Sam"),
    ("שמואל ב", "2Sam", "1Sam-2Sam"),
    ("מלכים א", "1Kgs", "1Kgs-2Kgs"),
    ("מלכים ב", "2Kgs", "1Kgs-2Kgs"),
    ("ישעיהו", "Isa", "Isa"),
    ("ירמיהו", "Jer", "Jer"),
    ("יחזקאל", "Ezek", "Ezek"),
    ("הושע", "Hos", "Hos-Mal"),
    ("יואל", "Joel", "Hos-Mal"),
    ("עמוס", "Amos", "Hos-Mal"),
    ("עובדיה", "Obad", "Hos-Mal"),
    ("יונה", "Jonah", "Hos-Mal"),
    ("מיכה", "Mic", "Hos-Mal"),
    ("נחום", "Nah", "Hos-Mal"),
    ("חבקוק", "Hab", "Hos-Mal"),
    ("צפניה", "Zeph", "Hos-Mal"),
    ("חגי", "Hag", "Hos-Mal"),
    ("זכריה", "Zech", "Hos-Mal"),
    ("מלאכי", "Mal", "Hos-Mal"),
    ("תהילים", "Ps", "Ps"),
    ("משלי", "Prov", "Prov"),
    ("איוב", "Job", "Job"),
    ("שיר השירים", "Song", "Song"),
    ("רות", "Ruth", "Ruth"),
    ("איכה", "Lam", "Lam"),
    ("קהלת", "Eccl", "Eccl"),
    ("אסתר", "Esth", "Esth"),
    ("דניאל", "Dan", "Dan"),
    ("עזרא", "Ezra", "Ezra-Neh"),
    ("נחמיה", "Neh", "Ezra-Neh"),
    ("דברי הימים א", "1Chr", "1Chr-2Chr"),
    ("דברי הימים ב", "2Chr", "1Chr-2Chr"),
];

const NBSP: &str = "&nbsp;";
/// A thin space beside a paseq, the letter itself: written by its name (`&thinsp;`, as MAM's export for Sefaria has it)
/// it was a word of its own in an index made before the engine read such names as spaces, and the words on its two
/// sides were not found side by side.
const THSP: &str = "\u{2009}";
const MAQAF: &str = "\u{05BE}";
const PASOLEG: &str = "\u{05C0}";
const NUN_HAFUKHA: &str = "\u{05C6}";
const METEG: char = '\u{05BD}';

fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '\u{00A0}' => o.push_str(NBSP),
            '\u{2009}' => o.push_str(THSP),
            c => o.push(c),
        }
    }
    o
}

fn span(class: &str, inner: &str) -> String {
    format!("<span class=\"{class}\">{inner}</span>")
}

fn samekh() -> String {
    format!("{NBSP}{}{}", span("mam-spi-samekh", "{ס}"), NBSP.repeat(8))
}

fn pe() -> String {
    format!("{NBSP}{}<br>", span("mam-spi-pe", "{פ}"))
}

fn is_letter(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c)
}

/// The meteg marks after a silluq that is followed by a meteg (1 Kings 7:37, Job 4:12) are left out, as
/// MAM's own export does: `letters` are the word's letters with one meteg after the silluq's letter.
fn drop_post_silluq_metegs(text: &str, letters: &str) -> Result<String> {
    let at = letters.chars().position(|c| c == METEG).ok_or_else(|| anyhow!("silluq-before-meteg without its silluq"))?;
    if at == 0 {
        bail!("silluq-before-meteg: the silluq precedes the first letter");
    }
    let silluq = at - 1;
    let mut out = String::new();
    let mut i: isize = -1;
    for c in text.chars() {
        if is_letter(c) {
            i += 1;
        }
        if c != METEG || i <= silluq as isize {
            out.push(c);
        }
    }
    Ok(out)
}

/// One element of MAM-simple and everything inside it, as MAM's export for Sefaria writes it. An element
/// this code does not know is an error: the book is then left as it was.
fn render(n: &Value) -> Result<String> {
    let ty = n["type"].as_str().unwrap_or("");
    let class = n["class"].as_str();
    let kids = n["contents"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let inner = || -> Result<String> {
        if let Some(t) = n["text"].as_str() {
            return Ok(esc(t));
        }
        let mut s = String::new();
        for k in kids {
            s.push_str(&render(k)?);
        }
        Ok(s)
    };
    Ok(match (ty, class) {
        ("verse", None) => {
            let mut s = inner()?;
            match n["ends-with-sampe"].as_str() {
                None => {}
                Some("samekh2" | "samekh3") => s.push_str(&samekh()),
                Some("pe2" | "pe3") => s.push_str(&pe()),
                Some(x) => bail!("unknown ends-with-sampe {x}"),
            }
            s
        }
        ("text", None) => inner()?,
        ("silluq-before-meteg", None) => esc(&drop_post_silluq_metegs(n["text"].as_str().unwrap_or(""), n["letters-with-silluq"].as_str().unwrap_or(""))?),
        ("good-ending", None) | ("cant-alef", None) | ("cant-bet", None) | ("sdt-note", None) => String::new(),
        ("letter-small", None) => format!("<small>{}</small>", inner()?),
        ("letter-large", None) => format!("<big>{}</big>", inner()?),
        ("letter-hung", None) => format!("<sup>{}</sup>", inner()?),
        ("kq-k-velo-q", None) | ("kq-k", None) => span("mam-kq-k", &format!("({})", inner()?)),
        ("kq-q-velo-k", None) | ("kq-q", None) => span("mam-kq-q", &format!("[{}]", inner()?)),
        ("kq-k-velo-q-maq", None) => span("k-velo-q-maq", MAQAF),
        ("kq", None | Some("sep-maqaf")) => {
            if kids.len() != 2 {
                bail!("a ketiv/qere of {} parts", kids.len());
            }
            let sep = if class.is_some() { MAQAF } else { " " };
            span("mam-kq", &format!("{}{sep}{}", render(&kids[0])?, render(&kids[1])?))
        }
        ("kq-trivial", None) => span("mam-kq-trivial", &inner()?),
        ("cant-combined", None) | ("cant-all-three", None) | ("slh-word", None) | ("sdt-target", None) => inner()?,
        ("scrdfftar", None) => {
            let mut s = String::new();
            for k in kids.iter().filter(|k| k["type"] == "sdt-target") {
                s.push_str(&render(k)?);
            }
            s
        }
        ("spi-samekh2" | "spi-samekh3", None) => samekh(),
        ("spi-samekh3", Some("nu10-invnun-neighbor")) => NBSP.to_string(),
        ("spi-pe2" | "spi-pe3", None) => pe(),
        ("spi-invnun", None) => span("mam-spi-invnun", NUN_HAFUKHA),
        ("spi-invnun", Some("including-trailing-space")) => format!("{}{NBSP}", span("mam-spi-invnun", NUN_HAFUKHA)),
        ("shirah-space", None) => NBSP.repeat(8),
        ("lp-legarmeih", None) => format!("{THSP}<b>{PASOLEG}</b>"),
        ("lp-paseq", None) => format!("{THSP}<small>{PASOLEG}</small>{THSP}"),
        ("implicit-maqaf", None) => span("mam-implicit-maqaf", MAQAF),
        (t, c) => bail!("unknown MAM element {t}{}", c.map(|c| format!(" ({c})")).unwrap_or_default()),
    })
}

/// A verse as the line of the book has it after its number (trailing spaces dropped, as the export does).
pub fn render_verse(v: &Value) -> Result<String> {
    Ok(render(v)?.trim_end_matches([' ', '\t']).to_string())
}

/// The verses of one book: chapters, each its verses in order (`[chapter][verse]`, from 0).
pub type Book = Vec<Vec<String>>;

/// Where a verse of ours stands in MAM's own versification: MAM's chapter and verse, and whether ours is
/// all of it (a verse MAM does not have, Joshua 21:36–37, has none).
pub type Src = Option<((usize, usize), bool)>;

fn walk(n: &Value, out: &mut HashMap<String, Book>, srcs: &mut HashMap<String, Vec<Vec<Src>>>, err: &mut Vec<String>) {
    match n {
        Value::Array(a) => a.iter().for_each(|x| walk(x, out, srcs, err)),
        Value::Object(_) if n["type"] == "verse" => {
            let id = n["osisID"].as_str().unwrap_or("");
            let p: Vec<&str> = id.split('.').collect();
            let (Some(b), Some(c), Some(v)) = (p.first(), p.get(1).and_then(|c| c.parse::<usize>().ok()), p.get(2).and_then(|v| v.parse::<usize>().ok())) else {
                err.push(format!("{id}: no chapter and verse"));
                return;
            };
            let book = out.entry(b.to_string()).or_default();
            let src = srcs.entry(b.to_string()).or_default();
            while book.len() < c {
                book.push(vec![]);
            }
            while src.len() < c {
                src.push(vec![]);
            }
            let mam_id = n["osisID-of-MAM-src"].as_str().unwrap_or(id);
            let q: Vec<&str> = mam_id.split('.').collect();
            src[c - 1].push(match (n["contents-corresponds-to"].as_str(), q.get(1).and_then(|c| c.parse().ok()), q.get(2).and_then(|v| v.parse().ok())) {
                (Some("no verse in MAM"), _, _) | (_, None, _) | (_, _, None) => None,
                (k, Some(mc), Some(mv)) => Some(((mc, mv), k != Some("less than a full verse in MAM"))),
            });
            let ch = &mut book[c - 1];
            if ch.len() + 1 != v {
                err.push(format!("{id}: out of order"));
            }
            match render_verse(n) {
                Ok(t) => ch.push(t),
                Err(e) => {
                    err.push(format!("{id}: {e}"));
                    ch.push(String::new());
                }
            }
        }
        Value::Object(_) => {
            if let Some(c) = n.get("contents") {
                walk(c, out, srcs, err);
            }
        }
        _ => {}
    }
}

/// Every book of MAM-simple (the folder that holds `json-vtrad-mam` and `json-vtrad-sef`), in the
/// Sefaria versification: a book group's `json-vtrad-sef` file where there is one, else MAM's own.
/// Books with an element this code cannot write are in the second answer (book → errors).
pub fn read(dir: &Path) -> Result<(HashMap<String, Book>, HashMap<String, Vec<String>>)> {
    read_with_src(dir).map(|(b, e, _)| (b, e))
}

/// As `read`, with where each verse stands in MAM's own versification.
#[allow(clippy::type_complexity)]
pub fn read_with_src(dir: &Path) -> Result<(HashMap<String, Book>, HashMap<String, Vec<String>>, HashMap<String, Vec<Vec<Src>>>)> {
    let mut groups: Vec<&str> = BOOKS.iter().map(|b| b.2).collect();
    groups.dedup();
    let mut books = HashMap::new();
    let mut srcs = HashMap::new();
    let mut errs: HashMap<String, Vec<String>> = HashMap::new();
    for g in groups {
        let sef = dir.join("json-vtrad-sef").join(format!("{g}.json"));
        let f = if sef.is_file() { sef } else { dir.join("json-vtrad-mam").join(format!("{g}.json")) };
        let text = std::fs::read_to_string(&f).map_err(|e| anyhow!("{}: {e}", f.display()))?;
        let v: Value = serde_json::from_str(&text).map_err(|e| anyhow!("{}: {e}", f.display()))?;
        let mut err = vec![];
        let mut out = HashMap::new();
        walk(&v["contents"], &mut out, &mut srcs, &mut err);
        for e in err {
            let b = e.split('.').next().unwrap_or("").to_string();
            errs.entry(b).or_default().push(e);
        }
        books.extend(out);
    }
    Ok((books, errs, srcs))
}

/// The book's lines with MAM's verses in place of its own, when its chapters and verses are MAM's
/// (Err says where they part). A verse line is `(number) text`; its number is kept.
pub fn replace_lines(lines: &[String], book: &Book) -> Result<Vec<String>> {
    let mut out = Vec::with_capacity(lines.len());
    let (mut ch, mut vs) = (0usize, 0usize);
    for l in lines {
        if l.starts_with("<h2") {
            ch += 1;
            vs = 0;
            out.push(l.clone());
            continue;
        }
        let num = l.strip_prefix('(').and_then(|r| r.split_once(") ")).map(|(n, _)| n).filter(|n| n.chars().count() <= 4 && crate::hebnum::gem(n).is_some());
        let Some(num) = num else {
            out.push(l.clone());
            continue;
        };
        if ch == 0 {
            bail!("a verse before the first chapter");
        }
        vs += 1;
        if crate::hebnum::gem(num) != Some(vs as u32) {
            bail!("chapter {ch}: verse {num} where verse {vs} was expected");
        }
        let v = book.get(ch - 1).and_then(|c| c.get(vs - 1)).ok_or_else(|| anyhow!("chapter {ch} verse {vs} is not in MAM"))?;
        if v.is_empty() {
            bail!("chapter {ch} verse {vs}: MAM's verse could not be written");
        }
        out.push(format!("({num}) {v}"));
    }
    // every chapter and verse of MAM must have found its line
    if ch != book.len() {
        bail!("{ch} chapters, MAM has {}", book.len());
    }
    let mut c = 0;
    let mut n = 0;
    for l in &out {
        if l.starts_with("<h2") {
            if c > 0 && n != book[c - 1].len() {
                bail!("chapter {c}: {n} verses, MAM has {}", book[c - 1].len());
            }
            c += 1;
            n = 0;
        } else if l.starts_with('(') && c > 0 {
            n += 1;
        }
    }
    if c > 0 && n != book[c - 1].len() {
        bail!("chapter {c}: {n} verses, MAM has {}", book[c - 1].len());
    }
    Ok(out)
}

/// Puts MAM's verses into the pack's books of the Bible (work `<prefix>:תנ״ך/<תורה|נביאים|כתובים>/<title>`),
/// in place: `{replaced, unchanged, lines_changed, failed: [{book, reason}], missing: [titles]}`.
pub fn apply(pack: &Path, dir: &Path) -> Result<Value> {
    let (mut books, errs, srcs) = read_with_src(dir)?;
    // what MAM keeps beside the text (mamplus.rs), when MAM-parsed plus is beside MAM-simple
    let mut extras = match dir.parent() {
        Some(root) => crate::mamplus::Extras::load(root)?,
        None => None,
    };
    let mut aliyot: HashMap<String, Vec<(usize, usize, Value)>> = HashMap::new();
    if let Some(x) = extras.as_mut() {
        for (title, osis, _) in BOOKS {
            let (Some(book), Some(src)) = (books.get_mut(osis), srcs.get(osis)) else { continue };
            for (c, ch) in book.iter_mut().enumerate() {
                let mut no = 0;
                for (v, html) in ch.iter_mut().enumerate() {
                    if osis == "Josh" && c + 1 == 21 && (v + 1 == 36 || v + 1 == 37) && html.trim() == "—" {
                        *html = JOSH_21_36_37[v - 35].to_string();
                        continue;
                    }
                    let Some(Some((mam, whole))) = src.get(c).and_then(|s| s.get(v)) else { continue };
                    let d = x.verse(osis, title, c + 1, v + 1, *mam, *whole, html, &mut no);
                    *html = d.html;
                    if let Some(a) = d.aliyah {
                        aliyot.entry(osis.to_string()).or_default().push((c + 1, v + 1, a));
                    }
                }
            }
            // MAM's note on the two verses of Joshua 21:36–37 stands at the start of its verse 36 (our 38):
            // it goes after the two verses themselves
            if osis == "Josh" {
                if let Some(ch) = book.get_mut(20) {
                    if ch.len() > 37 && ch[35].starts_with('[') && ch[37].starts_with("<sup class=\"footnote-marker\">") {
                        if let Some(e) = ch[37].find("</i>") {
                            let note = ch[37][..e + 4].to_string();
                            ch[37] = ch[37][e + 4..].to_string();
                            ch[36].push_str(&note);
                        }
                    }
                }
            }
        }
    }
    let p = pack.to_string_lossy().to_string();
    let all = crate::okpack::books_like(&p, "%:תנ״ך/%")?;
    let (mut replaced, mut unchanged, mut lines_changed) = (0, 0, 0usize);
    let (mut failed, mut missing) = (vec![], vec![]);
    for (title, osis, _) in BOOKS {
        let works: Vec<&String> = all
            .iter()
            .filter(|(_, w, _, _)| {
                let parts: Vec<&str> = w.split_once(':').map(|x| x.1).unwrap_or("").split('/').collect();
                parts.len() == 3 && parts[0] == "תנ״ך" && ["תורה", "נביאים", "כתובים"].contains(&parts[1]) && parts[2] == title
            })
            .map(|(_, w, _, _)| w)
            .collect();
        if works.is_empty() {
            missing.push(json!(title));
            continue;
        }
        if let Some(e) = errs.get(osis) {
            failed.push(json!({ "book": title, "reason": e.join("; ") }));
            continue;
        }
        let Some(book) = books.get(osis) else {
            failed.push(json!({ "book": title, "reason": "not in MAM" }));
            continue;
        };
        for w in works {
            let mut why = None;
            let mut n = 0usize;
            crate::okpack::rewrite_book(pack, w, |lines, _| match replace_lines(lines, book) {
                Ok(new) => {
                    let changed: std::collections::HashSet<usize> = (0..new.len()).filter(|&i| new[i] != lines[i]).collect();
                    n = changed.len();
                    if changed.is_empty() {
                        return Ok(None);
                    }
                    Ok(Some(crate::fixes::Applied { map: (0..lines.len()).map(Some).collect(), lines: new, changed, pieces: Default::default() }))
                }
                Err(e) => {
                    why = Some(e.to_string());
                    Ok(None)
                }
            })?;
            if why.is_none() {
                if let Some(a) = aliyot.get(osis) {
                    let lines = crate::okpack::book_by_work(&p, w)?.map(|(id, _)| crate::okpack::book_text(&p, id)).transpose()?.unwrap_or_default();
                    let at = verse_lines(&lines.split('\n').map(String::from).collect::<Vec<_>>());
                    let marks: Vec<(usize, Value)> = a.iter().filter_map(|(c, v, x)| at.get(&(*c, *v)).map(|l| (*l, x.clone()))).collect();
                    crate::okpack::set_extra(pack, w, "alt_toc", &crate::mamplus::portions(&marks))?;
                }
            }
            match why {
                Some(r) => failed.push(json!({ "book": title, "reason": r })),
                None if n == 0 => unchanged += 1,
                None => {
                    replaced += 1;
                    lines_changed += n;
                }
            }
        }
    }
    if replaced > 0 {
        crate::okpack::refresh_books_hash(pack)?;
    }
    let extras = extras.map(|x| json!({ "report": x.report, "choices_left": x.choices_left() })).unwrap_or(Value::Null);
    Ok(json!({ "replaced": replaced, "unchanged": unchanged, "lines_changed": lines_changed, "failed": failed, "missing": missing, "extras": extras }))
}

/// Joshua 21:36–37, which MAM (as the Aleppo Codex) does not have and the printed editions do: shown in
/// brackets as "in some texts" (the owner's decision, Dec 2026), pointed without accents, in the words of
/// the parallel verses (1 Chronicles 6:63–64) and of Joshua's own list around them, as MAM points them.
const JOSH_21_36_37: [&str; 2] = ["[<small>(במקצת נוסחאות:)</small> וּמִמַּטֵּה רְאוּבֵן אֶת־בֶּצֶר וְאֶת־מִגְרָשֶׁהָ וְאֶת־יַהְצָה וְאֶת־מִגְרָשֶׁהָ׃", "אֶת־קְדֵמוֹת וְאֶת־מִגְרָשֶׁהָ וְאֶת־מֵיפַעַת וְאֶת־מִגְרָשֶׁהָ עָרִים אַרְבַּע׃]"];

/// The line of every verse of a book: (chapter, verse) → line index.
fn verse_lines(lines: &[String]) -> HashMap<(usize, usize), usize> {
    let (mut ch, mut vs) = (0, 0);
    let mut out = HashMap::new();
    for (i, l) in lines.iter().enumerate() {
        if l.starts_with("<h2") {
            ch += 1;
            vs = 0;
        } else if l.starts_with('(') && ch > 0 {
            vs += 1;
            out.insert((ch, vs), i);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verses_are_written_as_mam_exports_them() {
        let v = json!({"type": "verse", "osisID": "Gen.1.5", "ends-with-sampe": "pe2", "contents": [
            {"type": "text", "text": "א"}, {"type": "lp-paseq"}, {"type": "text", "text": "ב "},
            {"type": "kq", "contents": [{"type": "kq-k", "text": "כ"}, {"type": "kq-q", "text": "ק"}]},
            {"type": "text", "text": " ג"}, {"type": "lp-legarmeih"}, {"type": "text", "text": " "},
            {"type": "slh-word", "contents": [{"type": "letter-large", "text": "ד"}, {"type": "text", "text": "ה"}]},
            {"type": "implicit-maqaf"}, {"type": "scrdfftar", "contents": [{"type": "sdt-target", "text": "ו"}, {"type": "sdt-note", "text": "x"}]}
        ]});
        assert_eq!(
            render_verse(&v).unwrap(),
            "א\u{2009}<small>׀</small>\u{2009}ב <span class=\"mam-kq\"><span class=\"mam-kq-k\">(כ)</span> <span class=\"mam-kq-q\">[ק]</span></span> ג\u{2009}<b>׀</b> <big>ד</big>ה<span class=\"mam-implicit-maqaf\">־</span>ו&nbsp;<span class=\"mam-spi-pe\">{פ}</span><br>"
        );
        assert!(render_verse(&json!({"type": "verse", "contents": [{"type": "new-kind"}]})).is_err());
    }

    #[test]
    fn a_meteg_after_silluq_is_dropped() {
        assert_eq!(drop_post_silluq_metegs("אֽבֽג", "אֽבג").unwrap(), "אֽבג");
    }

    #[test]
    fn lines_are_replaced_only_when_the_verses_match() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let lines = s(&["<h1>ס</h1>", "<h2>פרק א</h2>", "(א) ישן", "(ב) ישן", "<h2>פרק ב</h2>", "(א) ישן"]);
        let book = vec![s(&["חדש א", "חדש ב"]), s(&["חדש ג"])];
        assert_eq!(replace_lines(&lines, &book).unwrap(), s(&["<h1>ס</h1>", "<h2>פרק א</h2>", "(א) חדש א", "(ב) חדש ב", "<h2>פרק ב</h2>", "(א) חדש ג"]));
        assert!(replace_lines(&lines, &vec![s(&["א"]), s(&["ג"])]).is_err());
        assert!(replace_lines(&lines, &vec![s(&["א", "ב", "ג"]), s(&["ג"])]).is_err());
        assert!(replace_lines(&lines, &vec![s(&["א", "ב"])]).is_err());
    }
}
