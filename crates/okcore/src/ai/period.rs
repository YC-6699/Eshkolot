//! When a book was written, and who wrote it, as the library itself tells: the sources of a subject are shown by
//! their periods, and an author's books are found by the author's name. Nothing is guessed from a book's name: a
//! book the library says nothing of has no period, and is shown last.

use super::{name_key, Book, Library};
use crate::corpus::Source;
use anyhow::{bail, Result};
use std::collections::{HashMap, HashSet};

/// The periods in their order; a book's period (`Book::era`) is its number here, 0 = not known.
pub const PERIODS: [&str; 7] = ["תקופה לא ידועה", "תנ\"ך", "חז\"ל", "גאונים", "ראשונים", "אחרונים", "מחברי זמננו"];
pub const CHAZAL: u8 = 2;

fn of_word(w: &str) -> u8 {
    // a folder's name may be written with either form of the marks
    match w.trim().replace('״', "\"").as_str() {
        "תורה שבכתב" => 1,
        "חז\"ל" | "תנאים" | "אמוראים" => 2,
        "גאונים" => 3,
        "ראשונים" => 4,
        "אחרונים" => 5,
        "מחברי זמננו" => 6,
        _ => 0,
    }
}

/// A period as it is asked for.
fn asked(s: &str) -> Option<u8> {
    let key = name_key(s);
    const SAID: [(&str, u8); 18] = [
        ("תנך", 1),
        ("מקרא", 1),
        ("תורה שבכתב", 1),
        ("חזל", 2),
        ("תנאים", 2),
        ("אמוראים", 2),
        ("תלמוד", 2),
        ("מדרש", 2),
        ("גאונים", 3),
        ("הגאונים", 3),
        ("ראשונים", 4),
        ("הראשונים", 4),
        ("אחרונים", 5),
        ("האחרונים", 5),
        ("מחברי זמננו", 6),
        ("זמננו", 6),
        ("בני זמננו", 6),
        ("אחרוני זמננו", 6),
    ];
    SAID.iter().find(|x| name_key(x.0) == key).map(|x| x.1)
}
/// The periods asked for (`period`), each by its name.
pub fn asked_all(items: &[String]) -> Result<Vec<u8>> {
    items
        .iter()
        .map(|s| match asked(s) {
            Some(p) => Ok(p),
            None => bail!("תקופה לא מוכרת: \"{s}\". האפשרויות: {}", PERIODS[1..].join(", ")),
        })
        .collect()
}

/// The library's own folder of a generation, the innermost: where the owner of the library put a book comes before
/// what its source says of it.
fn of_folder(folder: &str) -> u8 {
    folder.rsplit('/').map(of_word).find(|&e| e > 0).unwrap_or(0)
}
/// A book of which nothing is said, standing in one of the sections of the Sages themselves (a tractate of a private
/// library: "תלמוד בבלי/סדר מועד").
fn of_section(folder: &str) -> u8 {
    let mut parts = folder.split('/');
    let top = parts.next().unwrap_or("");
    let more = parts.count();
    match top {
        "מקרא" if more == 1 && ["/תורה", "/נביאים", "/כתובים"].iter().any(|s| folder.ends_with(s)) => 1,
        "משנה" | "תוספתא" | "תלמוד בבלי" | "תלמוד ירושלמי" if more <= 1 => 2,
        _ => 0,
    }
}

/// Inside the period of the Sages: the Mishna, the Tosefta, the two Talmuds, the midrashim, and what the library
/// keeps elsewhere (the targumim, the Zohar). Elsewhere there is no order but the library's own.
fn section(b: &Book) -> u8 {
    if b.era != CHAZAL {
        return 0;
    }
    match b.folder().split('/').next().unwrap_or("") {
        "משנה" => 0,
        "תוספתא" => 1,
        "תלמוד בבלי" => 2,
        "תלמוד ירושלמי" => 3,
        "מדרשים" | "מדרש" => 4,
        _ => 5,
    }
}
/// A book's place among the periods: (its period, its section). What has no period comes last.
pub fn rank(b: &Book) -> (u8, u8) {
    (if b.era == 0 { u8::MAX } else { b.era }, section(b))
}
pub fn name(b: &Book) -> &'static str {
    PERIODS.get(b.era as usize).copied().unwrap_or(PERIODS[0])
}

/// What a pack tells of its books: number → (period, authors).
fn of_pack(path: &str) -> Result<HashMap<i64, (u8, Vec<String>)>> {
    crate::okpack::with_pack(path, |p| {
        let mut st = p.conn.prepare("SELECT id, authors, CASE WHEN json_valid(meta) THEN json_extract(meta, '$.generations') END FROM book")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?)))?;
        let list = |s: Option<String>| -> Vec<String> {
            let s = s.unwrap_or_default();
            // (a list, or one name as it is)
            serde_json::from_str::<Vec<String>>(&s).unwrap_or_else(|_| if s.is_empty() || s.starts_with('[') { vec![] } else { vec![s] })
        };
        let mut out = HashMap::new();
        for row in rows {
            let (id, authors, gens) = row?;
            let era = list(gens).iter().map(|g| of_word(g)).filter(|&e| e > 0).min().unwrap_or(0);
            let authors: Vec<String> = list(authors).into_iter().map(|a| a.trim().to_string()).filter(|a| !a.is_empty()).collect();
            if era > 0 || !authors.is_empty() {
                out.insert(id, (era, authors));
            }
        }
        Ok(out)
    })
}

/// Every book's period and authors, written into the list the tools use.
pub fn fill(books: &mut [Book]) {
    let mut packs: HashMap<String, HashMap<i64, (u8, Vec<String>)>> = HashMap::new();
    for b in books.iter_mut() {
        let mut said = 0;
        if let Source::Pack { pack, id, .. } = &b.src {
            if !packs.contains_key(pack) {
                // a pack that cannot be read now tells nothing, and its folders still do
                packs.insert(pack.clone(), of_pack(pack).unwrap_or_default());
            }
            if let Some((era, authors)) = packs.get_mut(pack).and_then(|p| p.remove(id)) {
                (said, b.authors) = (era, authors);
            }
        }
        b.era = match of_folder(b.folder()) {
            0 if said > 0 => said,
            0 => of_section(b.folder()),
            e => e,
        };
    }
    // a book of which nothing is said, by the books of its very name when they are all of one period (a book of the
    // user's own folders, a private library's copy)
    let mut by_name: HashMap<String, Option<u8>> = HashMap::new();
    for b in books.iter().filter(|b| b.era > 0) {
        by_name.entry(name_key(&b.title)).and_modify(|e| *e = e.filter(|x| *x == b.era)).or_insert(Some(b.era));
    }
    for b in books.iter_mut().filter(|b| b.era == 0) {
        b.era = by_name.get(&name_key(&b.title)).copied().flatten().unwrap_or(0);
    }
}

// ---------------------------------------------------------------- the authors

/// The words of a person's name as names are compared: no titles, and no "the" before an acronym (הרמב"ם).
fn words(s: &str) -> Vec<String> {
    const TITLES: [&str; 14] = ["רבי", "רבינו", "רבנו", "הרב", "רב", "ר", "הגאון", "מרן", "מהר", "הקדוש", "זצל", "זל", "בר", "בן"];
    let titles: Vec<String> = TITLES.iter().map(|t| name_key(t)).collect();
    name_key(s).split(' ').filter(|w| !w.is_empty() && !titles.iter().any(|t| t == w)).map(bare).collect()
}
fn bare(w: &str) -> String {
    match w.strip_prefix('ה') {
        Some(r) if r.chars().count() >= 3 => r.to_string(),
        _ => w.to_string(),
    }
}

/// The authors a name means, and how they were found.
pub struct Authors {
    /// the names, as the library writes them
    pub names: Vec<String>,
    /// they were found by a book called so ("בעל החפץ חיים"): its name
    pub by_book: Option<String>,
    /// nothing was found: names that share a word with it
    pub close: Vec<String>,
}

pub fn authors(lib: &Library, asked: &str) -> Authors {
    let mut count: HashMap<&str, u32> = HashMap::new();
    for a in lib.books.iter().flat_map(|b| &b.authors) {
        *count.entry(a).or_default() += 1;
    }
    let want = words(asked);
    let sorted = |mut v: Vec<&str>| -> Vec<String> {
        v.sort_by(|x, y| count[y].cmp(&count[x]).then(x.cmp(y)));
        v.into_iter().map(String::from).collect()
    };
    let mut close: Vec<(usize, &str)> = vec![];
    let mut names: Vec<&str> = vec![];
    for a in count.keys() {
        let have: HashSet<String> = words(a).into_iter().collect();
        let n = want.iter().filter(|w| have.contains(*w)).count();
        if n > 0 && n == want.len() {
            names.push(a);
        } else if n > 0 {
            close.push((n, a));
        }
    }
    if !names.is_empty() {
        return Authors { names: sorted(names), by_book: None, close: vec![] };
    }
    // a person called by his book: the authors of the book of that very name
    let title = name_key(asked);
    let title = title.strip_prefix("בעל ").unwrap_or(&title);
    let book = [title, title.strip_prefix('ה').unwrap_or(title)].iter().find_map(|t| lib.by_name.get(*t)).and_then(|l| l.iter().map(|&i| &lib.books[i]).find(|b| b.authors.len() == 1));
    if let Some(b) = book {
        return Authors { names: b.authors.clone(), by_book: Some(b.title.clone()), close: vec![] };
    }
    close.sort_by(|x, y| y.0.cmp(&x.0).then(count[y.1].cmp(&count[x.1])).then(x.1.cmp(y.1)));
    Authors { names: vec![], by_book: None, close: close.into_iter().take(8).map(|x| x.1.to_string()).collect() }
}

/// The authors, or why there is none: for the tools that take a name of an author.
pub fn authors_or_why(lib: &Library, asked: &str) -> Result<Authors> {
    let a = authors(lib, asked);
    if a.names.is_empty() {
        let close = if a.close.is_empty() { String::new() } else { format!(" שמות קרובים: {}.", a.close.join(" · ")) };
        bail!("לא נמצא בספרייה מחבר בשם \"{asked}\".{close} כדאי לנסות את הכינוי (חיד\"א), את השם הפרטי עם המשפחה, או שם של ספר ידוע שלו. לא לכל ספר בספרייה רשום מחבר.");
    }
    Ok(a)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(k: &str, authors: &[&str]) -> Book {
        let title = k.rsplit('/').next().unwrap().to_string();
        Book { k: format!("ס/{k}"), title, aliases: vec![], work: String::new(), pack: String::new(), pool: String::new(), era: 0, authors: authors.iter().map(|s| s.to_string()).collect(), src: Source::File { p: String::new() } }
    }

    #[test]
    fn a_book_has_the_period_of_its_place() {
        let mut books =
            vec![book("תלמוד בבלי/סדר מועד/שבת", &[]), book("תלמוד בבלי/ראשונים/רש\"י/סדר מועד/רש\"י על שבת", &[]), book("משנה/אחרונים/תפארת ישראל", &[]), book("מקרא/תורה/בראשית", &[]), book("שלי/שבת", &[]), book("שלי/רשימות", &[])];
        fill(&mut books);
        assert_eq!(books.iter().map(|b| b.era).collect::<Vec<_>>(), [2, 4, 5, 1, 2, 0]);
        assert!(rank(&books[5]) > rank(&books[2]) && rank(&books[3]) < rank(&books[0]));
        assert_eq!(asked_all(&["חז\"ל".into(), "הראשונים".into()]).unwrap(), [2, 4]);
        assert!(asked_all(&["אתמול".into()]).is_err());
    }

    #[test]
    fn an_author_is_found_by_any_of_the_names() {
        let lib = Library::of(vec![
            book("א/ברכי יוסף", &["רבי חיים יוסף דוד אזולאי [החיד\"א]"]),
            book("א/שם הגדולים", &["רבי חיים יוסף דוד אזולאי [החיד\"א]"]),
            book("א/חפץ חיים", &["רבי ישראל מאיר הכהן מראדין"]),
            book("א/משנה תורה", &["רבנו משה בן מימון [הרמב\"ם]"]),
        ]);
        let find = |s: &str| authors(&lib, s).names;
        for s in ["החיד\"א", "חיד\"א", "חיים יוסף דוד אזולאי", "ר' חיים אזולאי", "אזולאי"] {
            assert_eq!(find(s), ["רבי חיים יוסף דוד אזולאי [החיד\"א]"], "{s}");
        }
        assert_eq!(find("רמב\"ם"), ["רבנו משה בן מימון [הרמב\"ם]"]);
        // by his book, and said so
        let a = authors(&lib, "בעל החפץ חיים");
        assert_eq!((a.names[0].as_str(), a.by_book.as_deref()), ("רבי ישראל מאיר הכהן מראדין", Some("חפץ חיים")));
        let e = authors_or_why(&lib, "רבי חיים מוולוז'ין").err().unwrap().to_string();
        assert!(e.contains("שמות קרובים: רבי חיים יוסף דוד אזולאי"), "{e}");
    }
}
