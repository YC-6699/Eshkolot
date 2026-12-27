//! The user's notes and highlights on the books: one thing, a *mark* — words of a book with a colour, a note, or
//! both, and optionally a subject (`topic`).
//!
//! A mark keeps the words it was made on (`quote`), a few letters before and after them (`pre`, `post`), the
//! passage they are in (`i` = its number in the book, `k` = its key when it has one, a verse or a halacha), and
//! the place said in words (`place`). The window finds the words again in the passage when it draws it, and in
//! the whole book when the book changed (`75-mine-marks.ts`); a mark whose words are no longer anywhere is never
//! deleted: it is `lost`, and listed so. A deleted mark stays for thirty days (`gone`), so a deletion can be undone.
use super::{has_all, now, open, plain, writing};
use crate::contract::{lenient, Nothing};
use anyhow::{bail, Result};
use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;

const KEEP_GONE_MS: i64 = 30 * 24 * 3600 * 1000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineMark"))]
pub struct Mark {
    /// its number (0 or absent in a new one)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// the book, by its path in the library
    pub book: String,
    /// the book's title when the mark was made (shown when the book is not in the library now)
    #[serde(default)]
    pub title: String,
    /// the key of the passage (a verse, a halacha), "" when it has none
    #[serde(default)]
    pub k: String,
    /// the passage's number in the book when the mark was made or last found
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub i: i64,
    /// the place in words ("בראשית א, ג")
    #[serde(default)]
    pub place: String,
    /// the words marked, as they were shown
    #[serde(default)]
    pub quote: String,
    /// up to a few tens of letters before them in the passage, and after
    #[serde(default)]
    pub pre: String,
    #[serde(default)]
    pub post: String,
    /// a highlight's colour
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub color: Option<String>,
    /// the note written on the words
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub note: Option<String>,
    /// the subject the user gave it
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub topic: Option<String>,
    /// its words were not found in the book as it is now
    #[serde(default)]
    pub lost: bool,
    /// made, and last changed (ms)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub mt: i64,
}

const COLS: &str = "id, book, title, k, i, place, quote, pre, post, color, note, topic, lost, t, mt";

fn row(r: &Row) -> rusqlite::Result<Mark> {
    Ok(Mark {
        id: r.get(0)?,
        book: r.get(1)?,
        title: r.get(2)?,
        k: r.get(3)?,
        i: r.get(4)?,
        place: r.get(5)?,
        quote: r.get(6)?,
        pre: r.get(7)?,
        post: r.get(8)?,
        color: r.get(9)?,
        note: r.get(10)?,
        topic: r.get(11)?,
        lost: r.get::<_, i64>(12)? != 0,
        t: r.get(13)?,
        mt: r.get(14)?,
    })
}

/// The mark made at this moment (a notebook's item names a mark so).
pub(crate) fn by_moment(db: &Connection, t: i64) -> Result<Option<Mark>> {
    use rusqlite::OptionalExtension;
    Ok(db.query_row(&format!("SELECT {COLS} FROM mark WHERE t = ?1 AND gone IS NULL ORDER BY id LIMIT 1"), [t], row).optional()?)
}

fn none_if_empty(s: Option<String>) -> Option<String> {
    s.map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfBook {
    pub(crate) book: String,
}

/// The marks of one book, in the order of the book.
pub(crate) fn mine_marks(data: &Path, a: OfBook) -> Result<Vec<Mark>> {
    let db = open(data)?;
    let mut st = db.prepare(&format!("SELECT {COLS} FROM mark WHERE book=?1 AND gone IS NULL ORDER BY i, id"))?;
    let out = st.query_map([&a.book], row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(out)
}

fn put(db: &Connection, m: &Mark, at: i64) -> Result<i64> {
    let (color, note, topic) = (none_if_empty(m.color.clone()), none_if_empty(m.note.clone()), none_if_empty(m.topic.clone()));
    if m.id > 0 {
        let n = db.execute(
            "UPDATE mark SET book=?2, title=?3, k=?4, i=?5, place=?6, quote=?7, pre=?8, post=?9, color=?10, note=?11, topic=?12, lost=?13, mt=?14, gone=NULL WHERE id=?1",
            params![m.id, m.book, m.title, m.k, m.i, m.place, m.quote, m.pre, m.post, color, note, topic, m.lost as i64, at],
        )?;
        if n == 0 {
            bail!("ההערה לא נמצאה");
        }
        return Ok(m.id);
    }
    db.execute(
        "INSERT INTO mark(book, title, k, i, place, quote, pre, post, color, note, topic, lost, t, mt) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
        params![m.book, m.title, m.k, m.i, m.place, m.quote, m.pre, m.post, color, note, topic, m.lost as i64, if m.t > 0 { m.t } else { at }, if m.mt > 0 { m.mt } else { at }],
    )?;
    Ok(db.last_insert_rowid())
}

/// A new mark (no `id`), or one changed → its number. A mark with neither a colour nor a note is nothing: it is
/// deleted (a note closed empty, the owner's rule).
pub(crate) fn mine_mark_put(data: &Path, m: Mark) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    let empty = none_if_empty(m.color.clone()).is_none() && none_if_empty(m.note.clone()).is_none();
    if empty {
        if m.id > 0 {
            db.execute("UPDATE mark SET gone=?2 WHERE id=?1", params![m.id, now()])?;
        }
        return Ok(0);
    }
    if m.book.is_empty() || m.quote.is_empty() {
        bail!("להערה חסר הספר או הטקסט שעליו נכתבה");
    }
    put(&db, &m, now())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct MarkPlaces {
    /// [id, i, lost] of each mark whose place the window found anew, or did not find
    #[cfg_attr(test, ts(type = "[number, number, boolean][]"))]
    rows: Vec<(i64, i64, bool)>,
}

/// The window found marks in another passage than they were kept in (the book changed), or did not find them.
/// Their time of change stays: the user changed nothing.
pub(crate) fn mine_marks_placed(data: &Path, a: MarkPlaces) -> Result<usize> {
    let _g = writing();
    let db = open(data)?;
    let mut n = 0;
    for (id, i, lost) in a.rows {
        n += db.execute("UPDATE mark SET i=?2, lost=?3 WHERE id=?1", params![id, i, lost as i64])?;
    }
    Ok(n)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfId {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// true = bring a deleted one back; not sent = take it out
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    back: Option<bool>,
}

/// Deletes a mark — it stays thirty days and can be brought back (`back`) — → whether it was there.
pub(crate) fn mine_mark_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let at = now();
    db.execute("DELETE FROM mark WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let n = if a.back == Some(true) { db.execute("UPDATE mark SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE mark SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, at])? };
    Ok(n > 0)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FindArgs {
    /// words to find in the notes and in the words they were written on
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    /// `note` = only marks with a note, `hl` = only highlights without one, `lost` = only those whose words were not
    /// found, `none` = no rows (only what the filters need); else all
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
    /// only this colour
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    color: Option<String>,
    /// only this subject
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    topic: Option<String>,
    /// only this book
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    book: Option<String>,
    /// `time` = the newest first; else by book, in the order of the book
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    sort: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineMarksFound"))]
pub(crate) struct Found {
    /// the marks that answer, at most [`MAX_ROWS`]
    rows: Vec<Mark>,
    /// how many answer in all
    total: usize,
    /// every book that has marks (whatever was asked): [path, title, notes, highlights]
    #[cfg_attr(test, ts(type = "[string, string, number, number][]"))]
    books: Vec<(String, String, usize, usize)>,
    /// the colours in use, and the subjects with how many marks each has
    colors: Vec<String>,
    #[cfg_attr(test, ts(type = "[string, number][]"))]
    topics: Vec<(String, usize)>,
}

const MAX_ROWS: usize = 2000;

fn all(db: &Connection) -> Result<Vec<Mark>> {
    let mut st = db.prepare(&format!("SELECT {COLS} FROM mark WHERE gone IS NULL ORDER BY book, i, id"))?;
    let out = st.query_map([], row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(out)
}

/// The list of "ההערות שלי": the marks that answer the question, and what the page's filters need.
pub(crate) fn mine_marks_find(data: &Path, a: FindArgs) -> Result<Found> {
    let db = open(data)?;
    let marks = all(&db)?;
    let mut books: Vec<(String, String, usize, usize)> = vec![];
    let mut colors: Vec<String> = vec![];
    let mut topics: Vec<(String, usize)> = vec![];
    for m in &marks {
        match books.last_mut() {
            Some(b) if b.0 == m.book => {
                b.1.clone_from(&m.title);
                if m.note.is_some() {
                    b.2 += 1
                } else {
                    b.3 += 1
                }
            }
            _ => books.push((m.book.clone(), m.title.clone(), m.note.is_some() as usize, m.note.is_none() as usize)),
        }
        if let Some(c) = &m.color {
            if !colors.contains(c) {
                colors.push(c.clone());
            }
        }
        if let Some(t) = &m.topic {
            match topics.iter_mut().find(|x| &x.0 == t) {
                Some(x) => x.1 += 1,
                None => topics.push((t.clone(), 1)),
            }
        }
    }
    topics.sort();
    let q = plain(a.q.as_deref().unwrap_or(""));
    let words: Vec<&str> = q.split(' ').filter(|w| !w.is_empty()).collect();
    let mut rows: Vec<Mark> = marks
        .into_iter()
        .filter(|m| match a.kind.as_deref() {
            Some("note") => m.note.is_some(),
            Some("hl") => m.note.is_none(),
            Some("lost") => m.lost,
            Some("none") => false,
            _ => true,
        })
        .filter(|m| a.color.as_ref().is_none_or(|c| m.color.as_ref() == Some(c)))
        .filter(|m| a.topic.as_ref().is_none_or(|t| m.topic.as_ref() == Some(t)))
        .filter(|m| a.book.as_ref().is_none_or(|b| &m.book == b))
        .filter(|m| words.is_empty() || has_all(&format!("{} {} {} {}", m.note.as_deref().unwrap_or(""), m.quote, m.topic.as_deref().unwrap_or(""), m.title), &words))
        .collect();
    if a.sort.as_deref() == Some("time") {
        rows.sort_by_key(|m| std::cmp::Reverse(m.mt));
    }
    let total = rows.len();
    rows.truncate(MAX_ROWS);
    Ok(Found { rows, total, books, colors, topics })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct MoveArgs {
    /// the book's path as the marks have it, and its path now
    from: String,
    to: String,
    /// its title now
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    title: Option<String>,
}

/// A book got another path (an attached file became a copy in the program, a folder was renamed): its marks follow.
pub(crate) fn mine_marks_move(data: &Path, a: MoveArgs) -> Result<usize> {
    let _g = writing();
    let db = open(data)?;
    let n = match &a.title {
        Some(t) => db.execute("UPDATE mark SET book=?2, title=?3 WHERE book=?1", params![a.from, a.to, t])?,
        None => db.execute("UPDATE mark SET book=?2 WHERE book=?1", params![a.from, a.to])?,
    };
    // and the books of a folder that was moved
    let (pf, pt) = (format!("{}/", a.from), format!("{}/", a.to));
    let under: Vec<(i64, String)> = db.prepare("SELECT id, book FROM mark WHERE substr(book, 1, ?1) = ?2")?.query_map(params![pf.chars().count() as i64, pf], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    for (id, book) in &under {
        db.execute("UPDATE mark SET book=?2 WHERE id=?1", params![id, format!("{pt}{}", &book[pf.len()..])])?;
    }
    Ok(n + under.len())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct ImportArgs {
    /// marks of an older version (the settings' `notes`), or of a backup
    rows: Vec<Mark>,
    /// replace everything kept by them (a backup loaded), instead of adding those that are not here yet
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    replace: Option<bool>,
}

/// Takes in many marks at once → how many were added. One that is here already (the same book, passage, words,
/// note and colour) is not added again, so taking the same ones in twice changes nothing.
pub(crate) fn mine_marks_import(data: &Path, a: ImportArgs) -> Result<usize> {
    let _g = writing();
    let mut db = open(data)?;
    let tx = db.transaction()?;
    if a.replace == Some(true) {
        tx.execute("DELETE FROM mark", [])?;
    }
    let at = now();
    let mut n = 0;
    for m in &a.rows {
        if m.book.is_empty() || m.quote.is_empty() || (none_if_empty(m.color.clone()).is_none() && none_if_empty(m.note.clone()).is_none()) {
            continue;
        }
        let here: i64 = tx.query_row(
            "SELECT count(*) FROM mark WHERE book=?1 AND k=?2 AND quote=?3 AND ifnull(note,'')=?4 AND ifnull(color,'')=?5 AND gone IS NULL",
            params![m.book, m.k, m.quote, m.note.as_deref().unwrap_or("").trim(), m.color.as_deref().unwrap_or("").trim()],
            |r| r.get(0),
        )?;
        if here == 0 {
            put(&tx, &Mark { id: 0, ..m.clone() }, at)?;
            n += 1;
        }
    }
    tx.commit()?;
    Ok(n)
}

/// The books that have a note or a highlight, by their paths: the window asks for a book's marks only when it is one
/// of them (a view of many texts shows tens of books at once).
pub(crate) fn mine_marks_books(data: &Path, _: Nothing) -> Result<Vec<String>> {
    let db = open(data)?;
    let mut st = db.prepare("SELECT DISTINCT book FROM mark WHERE gone IS NULL")?;
    let rows = st.query_map([], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Every mark, for a backup.
pub(crate) fn mine_marks_all(data: &Path, _: Nothing) -> Result<Vec<Mark>> {
    all(&open(data)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{args, run};
    use serde_json::json;

    fn mark(book: &str, i: i64, quote: &str, note: Option<&str>, color: Option<&str>) -> serde_json::Value {
        json!({ "book": book, "title": book, "k": "", "i": i, "place": "", "quote": quote, "pre": "", "post": "", "note": note, "color": color })
    }

    #[test]
    fn a_mark_is_kept_changed_deleted_and_brought_back() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let id = run(mine_mark_put, d, &mark("א/ספר.txt", 3, "בראשית", Some("הערה ראשונה"), None)).unwrap().as_i64().unwrap();
        assert!(id > 0);
        let hl = run(mine_mark_put, d, &mark("א/ספר.txt", 1, "ב", None, Some("#ffe08a"))).unwrap().as_i64().unwrap();
        // in the order of the book
        let got = mine_marks(d, args(json!({ "book": "א/ספר.txt" }))).unwrap();
        assert_eq!(got.iter().map(|m| m.id).collect::<Vec<_>>(), vec![hl, id]);
        assert_eq!(got[0].quote, "ב"); // one letter is enough
                                       // changed in place
        let mut m = serde_json::to_value(&got[1]).unwrap();
        m["note"] = json!("הערה מתוקנת");
        assert_eq!(run(mine_mark_put, d, &m).unwrap(), json!(id));
        assert_eq!(mine_marks(d, args(json!({ "book": "א/ספר.txt" }))).unwrap()[1].note.as_deref(), Some("הערה מתוקנת"));
        // a note closed empty is deleted; a new empty one is never kept
        m["note"] = json!("  ");
        assert_eq!(run(mine_mark_put, d, &m).unwrap(), json!(0));
        assert_eq!(mine_marks(d, args(json!({ "book": "א/ספר.txt" }))).unwrap().len(), 1);
        assert_eq!(run(mine_mark_put, d, &mark("א/ספר.txt", 1, "ג", None, None)).unwrap(), json!(0));
        // and comes back
        assert_eq!(run(mine_mark_del, d, &json!({ "id": id, "back": true })).unwrap(), json!(true));
        assert_eq!(mine_marks(d, args(json!({ "book": "א/ספר.txt" }))).unwrap().len(), 2);
        assert_eq!(run(mine_mark_del, d, &json!({ "id": hl })).unwrap(), json!(true));
        assert_eq!(run(mine_mark_del, d, &json!({ "id": hl })).unwrap(), json!(false));
    }

    #[test]
    fn the_list_finds_filters_and_counts() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        run(mine_mark_put, d, &mark("א/בראשית.txt", 2, "בְּרֵאשִׁית בָּרָא", Some("עיין רש\"י כאן"), None)).unwrap();
        run(mine_mark_put, d, &mark("א/בראשית.txt", 5, "אור", None, Some("#ffe08a"))).unwrap();
        let mut m = mark("ב/שמות.txt", 1, "ואלה שמות", Some("קושיית הרמב\"ן"), Some("#bfe3ff"));
        m["topic"] = json!("גלות");
        run(mine_mark_put, d, &m).unwrap();
        let f = |a: serde_json::Value| mine_marks_find(d, args(a)).unwrap();
        let all = f(json!({}));
        assert_eq!(all.total, 3);
        assert_eq!(all.books, vec![("א/בראשית.txt".into(), "א/בראשית.txt".into(), 1, 1), ("ב/שמות.txt".into(), "ב/שמות.txt".into(), 1, 0)]);
        assert_eq!(all.topics, vec![("גלות".to_string(), 1)]);
        assert_eq!(all.colors.len(), 2);
        // words of the note, without niqqud or quotation marks; words of the text it was written on
        assert_eq!(f(json!({ "q": "רשי" })).total, 1);
        assert_eq!(f(json!({ "q": "ברא עיין" })).total, 1);
        // the book's name too
        assert_eq!(f(json!({ "q": "שמות" })).total, 1);
        assert_eq!(f(json!({ "q": "בראשית" })).total, 2);
        assert_eq!(f(json!({ "q": "רמבן קושיית" })).total, 1);
        assert_eq!(f(json!({ "q": "אין כזה" })).total, 0);
        assert_eq!(f(json!({ "kind": "hl" })).total, 1);
        assert_eq!(f(json!({ "kind": "note" })).total, 2);
        assert_eq!(f(json!({ "color": "#bfe3ff" })).total, 1);
        assert_eq!(f(json!({ "topic": "גלות" })).rows[0].book, "ב/שמות.txt");
        assert_eq!(f(json!({ "book": "א/בראשית.txt" })).total, 2);
        // only the counts, with no rows; and the marks that lost their place
        let none = f(json!({ "kind": "none" }));
        assert_eq!((none.total, none.books.len(), none.topics.len()), (0, 2, 1));
        assert_eq!(f(json!({ "kind": "lost" })).total, 0);
        assert_eq!(mine_marks_books(d, Nothing {}).unwrap(), vec!["א/בראשית.txt".to_string(), "ב/שמות.txt".to_string()]);
    }

    #[test]
    fn marks_follow_a_book_that_moved_and_an_import_adds_nothing_twice() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        run(mine_mark_put, d, &mark("תיקייה/ספר.docx", 2, "מילה", Some("הערה"), None)).unwrap();
        run(mine_mark_put, d, &mark("תיקייה/פנים/אחר.txt", 2, "מילה", Some("הערה"), None)).unwrap();
        assert_eq!(run(mine_marks_move, d, &json!({ "from": "תיקייה", "to": "ספרים שהוספתי/תיקייה" })).unwrap(), json!(2));
        assert_eq!(mine_marks(d, args(json!({ "book": "ספרים שהוספתי/תיקייה/פנים/אחר.txt" }))).unwrap().len(), 1);
        assert_eq!(run(mine_marks_move, d, &json!({ "from": "ספרים שהוספתי/תיקייה/ספר.docx", "to": "ספרים שהוספתי/ספר.docx", "title": "ספר" })).unwrap(), json!(1));
        let rows = json!({ "rows": [mark("x.txt", 0, "אבג", Some("ישנה"), None), mark("x.txt", 0, "אבג", None, Some("#fff"))] });
        assert_eq!(run(mine_marks_import, d, &rows).unwrap(), json!(2));
        assert_eq!(run(mine_marks_import, d, &rows).unwrap(), json!(0));
        assert_eq!(mine_marks_all(d, Nothing {}).unwrap().len(), 4);
        // the place the window found anew
        let id = mine_marks(d, args(json!({ "book": "x.txt" }))).unwrap()[0].id;
        run(mine_marks_placed, d, &json!({ "rows": [[id, 7, false], [id + 1, -1, true]] })).unwrap();
        let got = mine_marks(d, args(json!({ "book": "x.txt" }))).unwrap();
        assert!(got.iter().any(|m| m.i == 7 && !m.lost) && got.iter().any(|m| m.lost));
    }
}
