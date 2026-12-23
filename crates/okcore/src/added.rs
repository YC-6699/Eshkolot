//! The books the user added in the program itself ("הוספת ספרים": files chosen there, or dropped on the window).
//!
//! The program keeps a copy of each in `<data>/added`, and that folder is a place of the library like any folder of
//! the user's, so a book added there is listed, opened, converted and searched as every book is. The window has only
//! the file's bytes (a dropped or chosen file comes without its path), so it sends them, part by part (`added_put`);
//! the user's own file is only read, by the window. A file being sent waits in `<data>/added-part` until its last
//! part came, so the library never lists half a book.
//!
//! (Until Dec 2026 the window kept these files inside its own storage, where the engine could not read them: such a
//! book was listed and could not be opened. The window sends the ones it still holds here once.)

use crate::contract::Nothing;
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

pub(crate) fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("added")
}
fn part_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("added-part")
}

/// A name is one name of a file or a folder and nothing else: never a path out of the folder.
fn safe(name: &str) -> Result<&str> {
    let n = name.trim();
    if n.is_empty() || n.starts_with('.') || n.contains(['/', '\\', ':']) || n.chars().any(|c| c.is_control()) {
        bail!("שם הקובץ אינו תקין: {name}");
    }
    Ok(n)
}
/// A place under the folder of the added books, written `folder/folder/name`: every step of it is a [`safe`] name.
pub(crate) fn place(root: &Path, rel: &str) -> Result<PathBuf> {
    let mut p = root.to_path_buf();
    let mut any = false;
    for seg in rel.split('/') {
        p.push(safe(seg)?);
        any = true;
    }
    if !any {
        bail!("שם הקובץ אינו תקין: {rel}");
    }
    Ok(p)
}
/// Where a file waits until it is whole: the same place under the waiting folder, its folders made. (A name made of
/// the steps joined by some letter no name has would need a letter Windows allows in a file's name and a name never
/// has: there is none.)
fn waiting(part_dir: &Path, rel: &str) -> Result<PathBuf> {
    let p = place(part_dir, rel)?;
    if let Some(up) = p.parent() {
        std::fs::create_dir_all(up)?;
    }
    Ok(p)
}
/// The same for a folder, where nothing (`""`) is the folder of the added books itself.
fn folder(root: &Path, rel: &str) -> Result<PathBuf> {
    if rel.trim().is_empty() {
        Ok(root.to_path_buf())
    } else {
        place(root, rel)
    }
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AddedInfo {
    /// the folder of the added books (made when it is not there yet)
    dir: String,
    /// the books in it and in its folders, by their place (`folder/name`)
    files: Vec<AddedFile>,
    /// the folders in it, the empty ones too (`folder/folder`)
    dirs: Vec<String>,
}
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AddedFile {
    name: String,
    #[cfg_attr(test, ts(type = "number"))]
    size: u64,
    /// when the copy was made or replaced (ms)
    #[cfg_attr(test, ts(type = "number"))]
    mtime: u64,
}

/// The folder of the added books and what is in it.
pub(crate) fn added_info(data_dir: &Path, _: Nothing) -> Result<AddedInfo> {
    let d = dir(data_dir);
    std::fs::create_dir_all(&d)?;
    let (mut files, mut dirs) = (vec![], vec![]);
    for e in walkdir::WalkDir::new(&d).min_depth(1).into_iter().flatten() {
        let Ok(rel) = e.path().strip_prefix(&d) else { continue };
        let rel = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
        if e.file_type().is_dir() {
            dirs.push(rel);
        } else if e.file_type().is_file() {
            let m = e.metadata().ok();
            let mtime = m.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            files.push(AddedFile { name: rel, size: m.map(|m| m.len()).unwrap_or(0), mtime });
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    dirs.sort();
    Ok(AddedInfo { dir: d.to_string_lossy().into_owned(), files, dirs })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AddedPutArgs<'a> {
    /// the book's place among the added books: its name, or `folder/name`
    name: String,
    /// this part of the file, as base64 (a book may be a PDF of hundreds of MB: it stays in the request)
    b64: &'a str,
    /// how many bytes of the file were sent before this part (0 begins it)
    #[cfg_attr(test, ts(type = "number"))]
    at: u64,
    /// this is the file's last part: the book is put in its place
    last: bool,
}

/// A part of an added book → how many bytes of it are here now. A book of the same name is replaced by the new one,
/// when its last part came.
pub(crate) fn added_put(data_dir: &Path, a: AddedPutArgs) -> Result<u64> {
    let (pd, d) = (part_dir(data_dir), dir(data_dir));
    let to = place(&d, &a.name)?;
    let bytes = crate::api::b64_decode(a.b64)?;
    let part = waiting(&pd, &a.name)?;
    let have = if a.at == 0 { 0 } else { std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) };
    if have != a.at {
        let _ = std::fs::remove_file(&part);
        bail!("הקובץ {} לא הועבר בשלמותו, נסו להוסיף אותו שוב", a.name);
    }
    let mut f = if a.at == 0 { std::fs::File::create(&part)? } else { std::fs::OpenOptions::new().append(true).open(&part)? };
    f.write_all(&bytes)?;
    f.flush()?;
    drop(f);
    let now = have + bytes.len() as u64;
    if a.last {
        if let Some(up) = to.parent() {
            std::fs::create_dir_all(up)?;
        }
        if std::fs::rename(&part, &to).is_err() {
            // Windows refuses to rename over a file something reads this moment
            std::fs::copy(&part, &to)?;
            let _ = std::fs::remove_file(&part);
        }
    }
    Ok(now)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AddedName {
    /// a book's place (`folder/name`), or a folder's (`folder/folder`)
    name: String,
}

/// Takes an added book, or a folder of them with all it holds, out of the program: the program's own copies are
/// deleted (the user's files were never touched).
pub(crate) fn added_remove(data_dir: &Path, a: AddedName) -> Result<bool> {
    let p = place(&dir(data_dir), &a.name)?;
    Ok(if p.is_dir() { std::fs::remove_dir_all(&p).is_ok() } else { std::fs::remove_file(&p).is_ok() })
}

/// A new, empty folder among the added books (the folders above it are made too).
pub(crate) fn added_mkdir(data_dir: &Path, a: AddedName) -> Result<bool> {
    std::fs::create_dir_all(place(&dir(data_dir), &a.name)?)?;
    Ok(true)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AddedMove {
    /// the book or the folder as it is now (`folder/name`)
    from: String,
    /// the folder it goes into (`""` = the top), under the name `name`
    dir: String,
    name: String,
}

/// Moves or renames a book or a folder among the added books → its new place. Nothing is overwritten.
pub(crate) fn added_move(data_dir: &Path, a: AddedMove) -> Result<String> {
    let d = dir(data_dir);
    let from = place(&d, &a.from)?;
    let into = folder(&d, &a.dir)?;
    let to = into.join(safe(&a.name)?);
    if !from.exists() {
        bail!("{} לא נמצא", a.from);
    }
    if to == from {
        return Ok(a.from);
    }
    if to.exists() {
        bail!("כבר יש שם \"{}\"", a.name);
    }
    if to.starts_with(&from) {
        bail!("אי אפשר להעביר תיקייה לתוך עצמה");
    }
    std::fs::create_dir_all(&into)?;
    std::fs::rename(&from, &to)?;
    Ok(if a.dir.trim().is_empty() { a.name.trim().to_string() } else { format!("{}/{}", a.dir.trim(), a.name.trim()) })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AddedTake {
    /// the file on the computer (only read)
    src: String,
    /// its place among the added books (`folder/name`)
    name: String,
    /// a book that is there under this name is replaced by this file ("update from a new file"); without it the new
    /// book gets a name of its own, "name (2).ext"
    #[serde(default, deserialize_with = "crate::contract::lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    replace: Option<bool>,
}

/// Copies a file of the computer into the added books (the window knows its path: a file chosen in the system's own
/// window, a mirrored book that becomes the program's copy) → the place it got. The copy is made beside its place and
/// renamed when whole, so the library never lists half a book; the user's file is only read.
pub(crate) fn added_take(data_dir: &Path, a: AddedTake) -> Result<String> {
    let d = dir(data_dir);
    let src = Path::new(&a.src);
    if !src.is_file() {
        bail!("הקובץ לא נמצא: {}", a.src);
    }
    let mut rel = a.name.trim().to_string();
    let mut to = place(&d, &rel)?;
    if to.exists() && a.replace != Some(true) {
        let (stem, ext) = match rel.rfind('.') {
            Some(i) if i > rel.rfind('/').map_or(0, |s| s + 1) => (rel[..i].to_string(), rel[i..].to_string()),
            _ => (rel.clone(), String::new()),
        };
        let mut n = 2;
        loop {
            rel = format!("{stem} ({n}){ext}");
            to = place(&d, &rel)?;
            if !to.exists() {
                break;
            }
            n += 1;
        }
    }
    let pd = part_dir(data_dir);
    let part = waiting(&pd, &rel)?;
    if let Err(e) = std::fs::copy(src, &part) {
        let _ = std::fs::remove_file(&part);
        bail!("הקובץ {} לא הועתק: {e}", a.src);
    }
    if let Some(up) = to.parent() {
        std::fs::create_dir_all(up)?;
    }
    if std::fs::rename(&part, &to).is_err() {
        // another drive, or Windows refuses to rename over a file something reads this moment
        std::fs::copy(&part, &to)?;
        let _ = std::fs::remove_file(&part);
    }
    Ok(rel)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::run;
    use serde_json::json;

    fn names(d: &Path) -> Vec<(String, u64)> {
        added_info(d, Nothing {}).unwrap().files.iter().map(|f| (f.name.clone(), f.size)).collect()
    }

    #[test]
    fn a_book_sent_in_parts_is_listed_only_when_whole_and_replaces_one_of_its_name() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        assert!(names(d).is_empty());
        // "ABC" then "DEF": listed only after the last part
        assert_eq!(run(added_put, d, &json!({ "name": "ספר.txt", "b64": "QUJD", "at": 0, "last": false })).unwrap(), json!(3));
        assert!(names(d).is_empty());
        assert_eq!(run(added_put, d, &json!({ "name": "ספר.txt", "b64": "REVG", "at": 3, "last": true })).unwrap(), json!(6));
        assert_eq!(names(d), vec![("ספר.txt".to_string(), 6)]);
        assert_eq!(std::fs::read(dir(d).join("ספר.txt")).unwrap(), b"ABCDEF");
        // the same name again: the new file takes its place
        run(added_put, d, &json!({ "name": "ספר.txt", "b64": "QUJD", "at": 0, "last": true })).unwrap();
        assert_eq!(names(d), vec![("ספר.txt".to_string(), 3)]);
        // a part that does not continue what is here is refused, and the file begun is dropped
        run(added_put, d, &json!({ "name": "אחר.txt", "b64": "QUJD", "at": 0, "last": false })).unwrap();
        assert!(run(added_put, d, &json!({ "name": "אחר.txt", "b64": "QUJD", "at": 7, "last": true })).is_err());
        assert!(!part_dir(d).join("אחר.txt").exists());
        assert_eq!(names(d).len(), 1);
        // removing deletes the program's copy
        assert_eq!(run(added_remove, d, &json!({ "name": "ספר.txt" })).unwrap(), json!(true));
        assert_eq!(run(added_remove, d, &json!({ "name": "ספר.txt" })).unwrap(), json!(false));
        assert!(names(d).is_empty());
    }

    #[test]
    fn a_name_is_never_a_path_out_of_the_folder() {
        let t = tempfile::tempdir().unwrap();
        for bad in ["", "..", "../x.txt", "a/../x.txt", "a\\b.txt", "C:x.txt", ".hidden", "a//b.txt", "/x.txt"] {
            assert!(run(added_put, t.path(), &json!({ "name": bad, "b64": "QUJD", "at": 0, "last": true })).is_err(), "{bad}");
            assert!(run(added_remove, t.path(), &json!({ "name": bad })).is_err(), "{bad}");
            assert!(run(added_mkdir, t.path(), &json!({ "name": bad })).is_err(), "{bad}");
        }
        assert!(!t.path().join("x.txt").exists());
    }

    #[test]
    fn books_live_in_folders_that_are_made_moved_and_removed() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        run(added_put, d, &json!({ "name": "הלכה/שבת/ספר.txt", "b64": "QUJD", "at": 0, "last": true })).unwrap();
        run(added_mkdir, d, &json!({ "name": "ריקה" })).unwrap();
        let info = added_info(d, Nothing {}).unwrap();
        assert_eq!(info.dirs, vec!["הלכה", "הלכה/שבת", "ריקה"]);
        assert_eq!(names(d), vec![("הלכה/שבת/ספר.txt".to_string(), 3)]);
        // a book into another folder, under another name
        assert_eq!(run(added_move, d, &json!({ "from": "הלכה/שבת/ספר.txt", "dir": "ריקה", "name": "חדש.txt" })).unwrap(), json!("ריקה/חדש.txt"));
        // a folder renamed with what it holds; never onto something that is there, never into itself
        assert_eq!(run(added_move, d, &json!({ "from": "ריקה", "dir": "", "name": "מלאה" })).unwrap(), json!("מלאה"));
        assert_eq!(names(d), vec![("מלאה/חדש.txt".to_string(), 3)]);
        assert!(run(added_move, d, &json!({ "from": "מלאה", "dir": "", "name": "הלכה" })).is_err());
        assert!(run(added_move, d, &json!({ "from": "הלכה", "dir": "הלכה/שבת", "name": "הלכה" })).is_err());
        // a folder is removed with its books
        assert_eq!(run(added_remove, d, &json!({ "name": "מלאה" })).unwrap(), json!(true));
        assert!(names(d).is_empty());
    }

    #[test]
    fn a_file_of_the_computer_is_copied_in_and_stays_where_it_was() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("data");
        let src = t.path().join("שלי.txt");
        std::fs::write(&src, "אחת").unwrap();
        let s = src.to_string_lossy().to_string();
        assert_eq!(run(added_take, &d, &json!({ "src": s, "name": "לימוד/שלי.txt" })).unwrap(), json!("לימוד/שלי.txt"));
        // the same name again: a book of its own, unless it is an update of that book
        assert_eq!(run(added_take, &d, &json!({ "src": s, "name": "לימוד/שלי.txt" })).unwrap(), json!("לימוד/שלי (2).txt"));
        std::fs::write(&src, "שתיים").unwrap();
        assert_eq!(run(added_take, &d, &json!({ "src": s, "name": "לימוד/שלי.txt", "replace": true })).unwrap(), json!("לימוד/שלי.txt"));
        assert_eq!(std::fs::read_to_string(dir(&d).join("לימוד/שלי.txt")).unwrap(), "שתיים");
        assert_eq!(std::fs::read_to_string(dir(&d).join("לימוד/שלי (2).txt")).unwrap(), "אחת");
        assert_eq!(std::fs::read_to_string(&src).unwrap(), "שתיים");
        assert!(run(added_take, &d, &json!({ "src": t.path().join("אין.txt").to_string_lossy(), "name": "אין.txt" })).is_err());
        assert!(run(added_take, &d, &json!({ "src": s, "name": "../x.txt" })).is_err());
        assert_eq!(names(&d).len(), 2);
    }
}
