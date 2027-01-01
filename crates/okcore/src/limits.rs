//! Limited books: books their owners let be read freely, and copied and printed only in part (the owner's rule, Dec 31
//! 2026, ONE for every such book, whatever its source). In a day a user may take out of such a book 5% of its words by
//! copying, export, a quote into what he writes, the export of a search's results or a PDF, and print 10% of them on
//! paper, counted apart; never less than 1,000 words a day nor more than 10,000 (on paper double). Reading, searching,
//! notes and the conversation inside the program are free; what goes to an AI program outside (`ai/tools.rs`) is
//! counted as copied.
//!
//! What marks a book: its meta in the pack, `protection` (Otzaria's own list) or `limited`, or its pack's key `limited`
//! ("all", or a JSON list of work ids), so a book or a whole pack is limited where it is built, with no change here.
//!
//! There is one way of counting for all the ways out: the text that goes out, whatever is in it, and the books that may
//! be in it. Every [`GRAM`] words side by side that stand in such a book are its words. They are kept for the day
//! (`<data>/limits.sqlite`), so the same passage taken twice counts once. A text that takes more than is left is refused
//! whole, and nothing of it is counted.

use crate::booktext::SrcIn;
use crate::contract::lenient;
use anyhow::{bail, Result};
use parking_lot::Mutex;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, OnceLock};

/// So many words side by side are a place in the book: fewer are common speech.
const GRAM: usize = 4;

/// How words go out.
#[derive(Deserialize, Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LimitHow"))]
#[serde(rename_all = "lowercase")]
pub enum How {
    /// copied, exported, quoted, a PDF
    Copy,
    /// printed on paper
    Print,
}

/// The words a day of a book of so many.
fn day_max(words: usize, how: How) -> usize {
    match how {
        How::Copy => (words / 20).clamp(1_000, 10_000),
        How::Print => (words / 10).clamp(2_000, 20_000),
    }
}

/// The words side by side of a text, as numbers. Tags, niqqud and signs are no matter, nor a letter or a number alone (the
/// marks of notes and verses, which are shown or not).
fn grams(text: &str) -> (usize, Vec<u32>) {
    let plain = crate::hebnum::strip_all_marks(&crate::hebnum::strip_tags(text));
    let mut words: Vec<u64> = Vec::new();
    let (mut h, mut n, mut digits) = (0xcbf2_9ce4_8422_2325u64, 0usize, true);
    let mut end = |h: &mut u64, n: &mut usize, digits: &mut bool| {
        if *n > 1 && !*digits {
            words.push(*h);
        }
        (*h, *n, *digits) = (0xcbf2_9ce4_8422_2325, 0, true);
    };
    for c in plain.chars() {
        if c.is_alphanumeric() {
            h = (h ^ c as u64).wrapping_mul(0x0100_0000_01b3);
            n += 1;
            digits &= c.is_ascii_digit();
        } else if !matches!(c, '"' | '\'' | '״' | '׳' | '\u{200d}' | '\u{200e}' | '\u{200f}') {
            end(&mut h, &mut n, &mut digits);
        }
    }
    end(&mut h, &mut n, &mut digits);
    let g = words
        .windows(GRAM)
        .map(|w| {
            let x = w.iter().fold(0u64, |a, b| (a.rotate_left(17) ^ b).wrapping_mul(0x9e37_79b9_7f4a_7c15));
            (x >> 32) as u32
        })
        .collect();
    (words.len(), g)
}

/// A limited book, read for the counting.
struct Known {
    words: usize,
    /// sorted
    grams: Vec<u32>,
}

type Books = Vec<((String, i64, u64), Arc<Known>)>;
fn kept() -> &'static Mutex<Books> {
    static K: OnceLock<Mutex<Books>> = OnceLock::new();
    K.get_or_init(Default::default)
}
type Marked = HashMap<String, (String, Arc<HashMap<i64, (String, String)>>)>;
fn marked() -> &'static Mutex<Marked> {
    static M: OnceLock<Mutex<Marked>> = OnceLock::new();
    M.get_or_init(Default::default)
}
pub fn rest() {
    kept().lock().clear();
}

/// The limited books of a pack: number → (work, title). Read once for a version of the pack.
pub(crate) fn of_pack(pack: &str) -> Result<Arc<HashMap<i64, (String, String)>>> {
    let sig = format!("{:?}#{}", crate::okpack::sig_of(pack), crate::locks::turn());
    if let Some((s, m)) = marked().lock().get(pack) {
        if *s == sig {
            return Ok(m.clone());
        }
    }
    let m = crate::okpack::with_pack(pack, |p| {
        let key: Option<String> = p.conn.prepare("SELECT value FROM pack WHERE key = 'limited'")?.query_map([], |r| r.get(0))?.next().transpose()?;
        let all = key.as_deref().is_some_and(|k| k.trim() == "all");
        let works: HashSet<String> = key.as_deref().and_then(|k| serde_json::from_str(k).ok()).unwrap_or_default();
        let some = "WHERE meta LIKE '%\"protection\"%' OR meta LIKE '%\"limited\"%'";
        let mut st = p.conn.prepare(&format!("SELECT id, work, title, meta FROM book {}", if all || !works.is_empty() { "" } else { some }))?;
        let mut out = HashMap::new();
        for row in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?)))? {
            let (id, work, title, meta) = row?;
            let m: serde_json::Value = meta.and_then(|m| serde_json::from_str(&m).ok()).unwrap_or_default();
            if all || works.contains(&work) || m["protection"].as_i64().unwrap_or(0) > 0 || m["limited"].as_bool() == Some(true) {
                out.insert(id, (work, title));
            }
        }
        Ok(Arc::new(out))
    })?;
    marked().lock().insert(pack.to_string(), (sig, m.clone()));
    Ok(m)
}

fn known(pack: &str, id: i64) -> Result<Arc<Known>> {
    crate::rest::used();
    let key = (format!("{pack}#{:?}", crate::okpack::sig_of(pack)), id, crate::locks::turn());
    if let Some((_, k)) = kept().lock().iter().find(|(k, _)| *k == key) {
        return Ok(k.clone());
    }
    let (words, mut g) = grams(&crate::booktext::text_of_pack_book(pack, id)?);
    g.sort_unstable();
    g.dedup();
    g.shrink_to_fit();
    let k = Arc::new(Known { words, grams: g });
    let mut all = kept().lock();
    if all.len() >= 4 {
        all.remove(0);
    }
    all.push((key, k.clone()));
    Ok(k)
}

fn open(data: &Path) -> Result<Connection> {
    std::fs::create_dir_all(data)?;
    let db = Connection::open(data.join("limits.sqlite"))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS taken(day INTEGER NOT NULL, work TEXT NOT NULL, how TEXT NOT NULL, g BLOB NOT NULL);
         CREATE INDEX IF NOT EXISTS taken_of ON taken(work, how, day);",
    )?;
    Ok(db)
}
fn name(how: How) -> &'static str {
    if how == How::Copy {
        "copy"
    } else {
        "print"
    }
}
/// Today by the computer's clock, as a number.
fn today(db: &Connection) -> Result<i64> {
    Ok(db.query_row("SELECT CAST(julianday(date('now', 'localtime')) AS INTEGER)", [], |r| r.get(0))?)
}
/// What was taken today. (A clock put forward and back gives no new day: what is written of the days to come counts too.)
fn taken(db: &Connection, day: i64, work: &str, how: How) -> Result<HashSet<u32>> {
    let mut st = db.prepare_cached("SELECT g FROM taken WHERE work = ?1 AND how = ?2 AND day >= ?3 AND day <= ?3 + 7")?;
    let mut out = HashSet::new();
    for b in st.query_map(params![work, name(how), day], |r| r.get::<_, Vec<u8>>(0))? {
        out.extend(b?.as_chunks::<4>().0.iter().map(|c| u32::from_le_bytes(*c)));
    }
    Ok(out)
}

/// A book a text would take more of than is left today.
#[derive(Serialize, Debug, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LimitOver"))]
pub struct Over {
    pub title: String,
    /// the words of the book in the text that were not taken yet today
    pub need: usize,
    pub left: usize,
    pub max: usize,
    #[serde(skip)]
    pub pack: String,
    #[serde(skip)]
    pub id: i64,
}

fn digits(n: usize) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// What the user is told when a text is too much.
pub(crate) fn say(over: &[Over], how: How) -> String {
    let what = if how == How::Copy { "להעתיק או לייצא" } else { "להדפיס" };
    over.iter()
        .map(|o| {
            let left = if o.left == 0 { "המכסה של היום נוצלה".to_string() } else { format!("נשארו היום {} מילים, ובקטע הזה יש {}", digits(o.left), digits(o.need)) };
            let tail = if o.left == 0 { "אפשר להמשיך מחר" } else { "אפשר לבחור קטע קטן יותר" };
            format!("מהספר \"{}\" מותר {what} עד {} מילים ביום. {left}. {tail}.", o.title, digits(o.max))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Two takings at one moment are counted one after the other.
static ONE: Mutex<()> = Mutex::new(());

/// Counts what a text takes of the limited ones of these books, all or nothing; `dry`: only says whether it may.
/// → the books that it takes too much of (nothing was counted then).
pub(crate) fn take(data: &Path, books: &[(String, i64)], text: &str, how: How, dry: bool) -> Result<Vec<Over>> {
    let mut seen = HashSet::new();
    let mut mine = vec![];
    for (pack, id) in books {
        if let Some((work, title)) = of_pack(pack)?.get(id) {
            if seen.insert(work.clone()) {
                mine.push((pack, *id, work.clone(), title.clone()));
            }
        }
    }
    if mine.is_empty() {
        return Ok(vec![]);
    }
    let mut g = grams(text).1;
    g.sort_unstable();
    g.dedup();
    let _one = ONE.lock();
    let mut db = open(data)?;
    let day = today(&db)?;
    let (mut over, mut put) = (vec![], vec![]);
    for (pack, id, work, title) in mine {
        let k = known(pack, id)?;
        let was = taken(&db, day, &work, how)?;
        let new: Vec<u32> = g.iter().copied().filter(|x| !was.contains(x) && k.grams.binary_search(x).is_ok()).collect();
        let max = day_max(k.words, how);
        let left = max.saturating_sub(was.len());
        if new.len() > left {
            over.push(Over { title, need: new.len(), left, max, pack: pack.clone(), id });
        } else if !new.is_empty() {
            put.push((work, new));
        }
    }
    if over.is_empty() && !dry && !put.is_empty() {
        let tx = db.transaction()?;
        tx.execute("DELETE FROM taken WHERE day < ?1", [day])?;
        for (work, new) in put {
            let blob: Vec<u8> = new.iter().flat_map(|x| x.to_le_bytes()).collect();
            tx.execute("INSERT INTO taken(day, work, how, g) VALUES(?1, ?2, ?3, ?4)", params![day, work, name(how), blob])?;
        }
        tx.commit()?;
    }
    Ok(over)
}

/// Does this printer of Windows print on paper? By its port and driver: one that writes a file (PDF, XPS, OneNote, a fax),
/// or that says nothing of itself, does not.
pub fn on_paper(name: &str, port: &str, driver: &str) -> bool {
    let port = port.trim().to_lowercase();
    if port.is_empty() || driver.trim().is_empty() {
        return false;
    }
    // (a port that is a file, or a program's own: the PDF printers)
    if ["portprompt", "file:", "nul", "shrfax", "xps", "pdf", "onenote", "microsoft.office", ".pdf", "redmon", "rpt", "cpw", "bullzip", "novapdf"].iter().any(|p| port.contains(p)) {
        return false;
    }
    let what = format!("{name} {driver}").to_lowercase();
    !["pdf", "xps", "onenote", "document writer", "fax", "image writer", "snagit", "ghostscript", "distiller", "send to", "evernote", "virtual", "docudesk", "printer driver host"].iter().any(|w| what.contains(w))
}

/* ---------- the commands ---------- */

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct LimitBooksArgs {
    packs: Vec<String>,
}
/// The limited books of the packs given: a pack's path → the numbers of its books.
pub(crate) fn limit_books(_: &Path, a: LimitBooksArgs) -> Result<HashMap<String, Vec<i32>>> {
    let mut out = HashMap::new();
    for p in a.packs {
        // (a pack that cannot be read has nothing to copy)
        let Ok(m) = of_pack(&p) else { continue };
        let mut ids: Vec<i32> = m.keys().filter_map(|&i| i32::try_from(i).ok()).collect();
        ids.sort_unstable();
        out.insert(p, ids);
    }
    Ok(out)
}

/// What may be taken of a book today.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LimitState"))]
pub struct State {
    pub words: usize,
    pub copy: usize,
    pub copy_left: usize,
    pub print: usize,
    pub print_left: usize,
}
/// → null: the book is not limited.
pub(crate) fn limit_state(data: &Path, a: SrcIn) -> Result<Option<State>> {
    let Some((pack, id)) = a.own() else { return Ok(None) };
    let m = of_pack(pack)?;
    let Some((work, _)) = m.get(&id) else { return Ok(None) };
    let words = known(pack, id)?.words;
    let db = open(data)?;
    let day = today(&db)?;
    let (copy, print) = (day_max(words, How::Copy), day_max(words, How::Print));
    let left = |max: usize, how| Ok::<_, anyhow::Error>(max.saturating_sub(taken(&db, day, work, how)?.len()));
    Ok(Some(State { words, copy, copy_left: left(copy, How::Copy)?, print, print_left: left(print, How::Print)? }))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct LimitTakeArgs<'a> {
    /// the books that may be in the text
    books: Vec<SrcIn>,
    #[serde(borrow)]
    text: std::borrow::Cow<'a, str>,
    how: How,
    /// only whether it may: nothing is counted
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    dry: Option<bool>,
}
/// Whether the text may go out.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LimitTaken"))]
pub struct Taken {
    pub ok: bool,
    /// what the user is told when it may not
    pub say: String,
    pub over: Vec<Over>,
}
pub(crate) fn limit_take(data: &Path, a: LimitTakeArgs) -> Result<Taken> {
    let books: Vec<(String, i64)> = a.books.iter().filter_map(|b| b.own().map(|(p, i)| (p.to_string(), i))).collect();
    let over = take(data, &books, &a.text, a.how, a.dry == Some(true))?;
    Ok(Taken { ok: over.is_empty(), say: say(&over, a.how), over })
}

/// `take` for a file the engine makes by itself: an error in words when it is too much.
pub(crate) fn must(data: &Path, books: &[(String, i64)], text: &str) -> Result<()> {
    let over = take(data, books, text, How::Copy, false)?;
    if !over.is_empty() {
        bail!("{}", say(&over, How::Copy));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::okpack::{BookIn, PackMeta, Writer};

    /// `n` words, none like another
    fn words(from: usize, n: usize) -> String {
        const L: [char; 22] = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ', 'ק', 'ר', 'ש', 'ת'];
        (from..from + n).map(|i| [L[i % 22], L[i / 22 % 22], L[i / 484 % 22], L[i / 10_648 % 22]].iter().collect::<String>()).collect::<Vec<_>>().join(" ")
    }
    fn pack(path: &Path) {
        let mut w = Writer::create(path, PackMeta { id: "o".into(), version: "1".into(), ..Default::default() }).unwrap();
        for (work, meta, n) in [("a", r#"{"protection":2}"#, 40_000), ("b", "{}", 5_000), ("c", r#"{"limited":true}"#, 5_000)] {
            let lines: Vec<String> = (0..n / 10).map(|i| words(i * 10, 10)).collect();
            w.add(BookIn { work: work.into(), title: format!("ספר {work}"), meta: serde_json::from_str(meta).unwrap(), lines, ..Default::default() }).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn a_day_gives_so_much_of_a_limited_book_and_no_more() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("o.okpack");
        pack(&p);
        let p = p.to_string_lossy().into_owned();
        let m = of_pack(&p).unwrap();
        let id = |w: &str| m.iter().find(|(_, v)| v.0 == w).map(|(k, _)| *k).unwrap();
        assert_eq!(m.len(), 2);
        let (a, c) = (vec![(p.clone(), id("a"))], vec![(p.clone(), id("c"))]);
        let go = |b: &[(String, i64)], t: &str, how, dry| take(d.path(), b, t, how, dry).unwrap();
        // 5% of 40,000
        assert!(go(&a, &words(0, 1_500), How::Copy, true).is_empty(), "asking counts nothing");
        assert!(go(&a, &words(0, 1_500), How::Copy, false).is_empty());
        assert!(go(&a, &words(0, 1_500), How::Copy, false).is_empty(), "the same passage again");
        let o = go(&a, &words(3_000, 1_000), How::Copy, false);
        assert_eq!((o[0].need, o[0].left, o[0].max), (997, 503, 2_000));
        assert!(say(&o, How::Copy).contains("נשארו היום 503 מילים, ובקטע הזה יש 997"), "{}", say(&o, How::Copy));
        assert!(go(&a, &words(3_000, 400), How::Copy, false).is_empty(), "less of it may");
        // paper is counted apart, and twice as much
        assert!(go(&a, &words(0, 4_000), How::Print, false).is_empty());
        assert_eq!(go(&a, &words(5_000, 10), How::Print, false)[0].left, 3);
        // a small book gives a thousand words at least; a text with other words in it counts its own only, with niqqud or without
        let t = format!("אמר המחבר דברים משלו <b>{}</b> ועוד דברים", words(0, 1_000).replace('ב', "בְּ"));
        assert!(go(&c, &t, How::Copy, false).is_empty());
        assert_eq!(limits_left(d.path(), &c[0]), 3);
        // all or nothing: two books in one text
        let both = [a[0].clone(), c[0].clone()];
        assert_eq!(go(&both, &words(4_500, 20), How::Copy, false).len(), 1);
        assert_eq!(limits_left(d.path(), &a[0]), 106);
    }
    fn limits_left(data: &Path, b: &(String, i64)) -> usize {
        limit_state(data, crate::contract::args(serde_json::json!({ "pack": b.0, "id": b.1 }))).unwrap().unwrap().copy_left
    }

    #[test]
    fn a_printer_that_writes_a_file_is_not_paper() {
        assert!(on_paper("HP LaserJet Pro M404", "USB001", "HP Universal Printing PCL 6"));
        assert!(on_paper("Brother", "192.168.1.20", "Brother HL-L2350DW series"));
        assert!(on_paper(r"\\srv\office", "WSD-1234", "Canon Generic Plus UFR II"));
        for (n, p, d) in [
            ("Microsoft Print to PDF", "PORTPROMPT:", "Microsoft Print To PDF"),
            ("המדפסת שלי", "PORTPROMPT:", "Microsoft Print To PDF"),
            ("Microsoft XPS Document Writer", "PORTPROMPT:", "Microsoft XPS Document Writer v4"),
            ("PDFCreator", "pdfcmon", "PDFCreator"),
            ("Adobe PDF", "Documents\\*.pdf", "Adobe PDF Converter"),
            ("OneNote", "nul:", "Send to Microsoft OneNote 16 Driver"),
            ("Fax", "SHRFAX:", "Microsoft Shared Fax Driver"),
            ("HP", "FILE:", "HP Universal Printing PCL 6"),
            ("?", "", ""),
        ] {
            assert!(!on_paper(n, p, d), "{n}");
        }
    }

    #[test]
    fn a_book_with_no_mark_is_free() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("o.okpack");
        pack(&p);
        let p = p.to_string_lossy().into_owned();
        assert!(take(d.path(), &[(p.clone(), 2)], &words(0, 5_000), How::Copy, false).unwrap().is_empty());
        assert!(limit_state(d.path(), crate::contract::args(serde_json::json!({ "pack": p, "id": 2 }))).unwrap().is_none());
    }
}
