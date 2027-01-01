//! A book the user writes as a file of its own (`.eshkolot`, the owner's request, Dec 31 2026): he keeps it where he
//! likes, carries it to another computer, and opens it from outside the program by a double click. The file holds the
//! whole document — the texts, the styles, the page's settings and the pictures — and opens in the editor, unlike a
//! library file (`publish.rs`, `mine_doc_pack`), which has the same extension and is a book to read; the two are told
//! apart by what is inside.
//!
//! The document itself stays in the program's data, as every document, and is *tied* to its file (`doc_out`): after a
//! save the file is written anew (`mine_file_sync`), through `<file>.part`. A file is never written over when it is no
//! longer what the program last wrote or read there: another computer changed it, and then the user chooses. Whichever
//! text he chooses, the other one stays among the document's earlier versions, so nothing written is lost.
//!
//! A document is known by the moment it was made, as in the backups, so a file that comes back is the same document.
//! The file is a zip: `book.json` (what it is), `text.json` (the editor's own form) and `files/<n>` (the pictures).
//! A document written on a limited book goes out as it is kept (`hollow.rs`): the user's words and their places, never
//! the book's text, which is read from the library of the computer it is opened on.
use super::docs::{create, file_put, keep_version, kept_of, plain_of, OfDoc, FILE_MAX};
use super::{easy, hollow, now, open, put_file, writing};
use crate::contract::lenient;
use anyhow::{anyhow, bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

/// the form of the file; a file of a later form is not read by this program
const FORM: u32 = 1;
/// the most a book's text may weigh, opened (a file may come from anyone)
const TEXT_MAX: u64 = 400 * 1024 * 1024;
/// … and its head, the names of its pictures above all
const HEAD_MAX: u64 = 8 * 1024 * 1024;
const HEAD: &str = "book.json";
const TEXT: &str = "text.json";

/// `book.json`
#[derive(Serialize, Deserialize, Clone)]
struct Head {
    form: u32,
    kind: String,
    title: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    base: String,
    t: i64,
    mt: i64,
    /// the pictures: `files/<n>` is the n-th
    #[serde(default)]
    files: Vec<Pic>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Pic {
    name: String,
    mime: String,
}

/// A file as it was read.
struct Book {
    head: Head,
    text: String,
    sig: String,
    /// the file itself, open: its pictures are read from it one by one, as they are needed
    zip: zip::ZipArchive<std::fs::File>,
    /// the pictures that were read already (`ahead`), by their places in `head.files`
    pics: Vec<Vec<u8>>,
}

/// How much of a file's pictures is kept in memory at once.
const AHEAD: usize = 200 * 1024 * 1024;

impl Book {
    /// a picture of the file → None when it is not there, is empty or is too large
    fn pic(&mut self, n: usize) -> Result<Option<Vec<u8>>> {
        if let Some(p) = self.pics.get_mut(n) {
            return Ok(Some(std::mem::take(p)).filter(|p| !p.is_empty()));
        }
        let Ok(f) = self.zip.by_name(&format!("files/{n}")) else { return Ok(None) };
        let mut data = Vec::new();
        f.take(FILE_MAX as u64 + 1).read_to_end(&mut data)?;
        Ok(Some(data).filter(|d| !d.is_empty() && d.len() <= FILE_MAX))
    }
    /// Reads the pictures before the lock of the writes is taken, so a slow disk does not hold up what is being
    /// written; of a file with more than `AHEAD` of them the rest are read one by one as they are kept.
    fn ahead(&mut self) -> Result<()> {
        let (mut all, mut pics) = (0, Vec::new());
        for n in 0..self.head.files.len() {
            if all > AHEAD {
                break;
            }
            let p = self.pic(n)?.unwrap_or_default();
            all += p.len();
            pics.push(p);
        }
        self.pics = pics;
        Ok(())
    }
}

/// The lock of the files themselves. A disk that does not answer (a drive on the network, a folder of a cloud) may hold
/// the one who reads or writes a file for long, and must never hold up the saving of what is written: the lock of the
/// writes (`writing`) is taken only beside the database, inside this one, and never around a file.
fn files() -> MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// a file's sha256, read piece by piece
fn sig_of_file(f: &mut std::fs::File) -> std::io::Result<String> {
    let mut h = Sha256::new();
    std::io::copy(f, &mut h)?;
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
fn sig_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// what a file the user opens holds
enum Found {
    Book(Box<Book>),
    /// a book in the easy form, which an AI program writes (easy.rs), and the file's sha256
    Easy(easy::Easy, String),
    None,
}
fn found(path: &Path) -> Result<Found> {
    if let Some(b) = read(path)? {
        return Ok(Found::Book(Box::new(b)));
    }
    // a library is many times this, and is never read here
    let long = std::fs::metadata(path).map_or(0, |m| m.len());
    if long == 0 || long > TEXT_MAX {
        return Ok(Found::None);
    }
    let mut head = [0u8; 16];
    let n = std::fs::File::open(path).and_then(|mut f| f.read(&mut head)).unwrap_or(0);
    if head[..n].starts_with(b"SQLite format 3") {
        return Ok(Found::None);
    }
    let bytes = std::fs::read(path).with_context(|| format!("הקובץ לא נקרא: {}", path.display()))?;
    Ok(easy::find(&bytes).map_or(Found::None, |e| Found::Easy(e, sig_of(&bytes))))
}

/// The document that was made of this very file of an AI, when it is still here.
fn made_of(db: &Connection, sig: &str) -> Result<Option<i64>> {
    let id: Option<String> = db.query_row("SELECT v FROM kv WHERE k = ?1", [format!("easy:{sig}")], |r| r.get(0)).optional()?;
    let Some(id) = id.and_then(|v| v.parse::<i64>().ok()) else { return Ok(None) };
    Ok(db.query_row("SELECT id FROM doc WHERE id = ?1 AND kind = 'book' AND gone IS NULL", [id], |r| r.get(0)).optional()?)
}
/// A new document of a book an AI wrote. Its file is only read, and the document is not tied to it.
fn make(db: &mut Connection, e: &easy::Easy, sig: &str) -> Result<Opened> {
    if let Some(id) = made_of(db, sig)? {
        let title = db.query_row("SELECT title FROM doc WHERE id = ?1", [id], |r| r.get(0))?;
        return Ok(Opened { id, title, taken: false, notes: Vec::new() });
    }
    let m = easy::read(e);
    let tx = db.transaction()?;
    let id = create(&tx, "book", &m.title, &m.author, "", &m.body)?;
    let mut notes = m.notes;
    for (name, bytes) in m.pics.iter().filter_map(|n| e.pics.get(*n)) {
        if let Err(x) = file_put(&tx, id, name, None, bytes) {
            notes.push(format!("{name}: {x}"));
        }
    }
    tx.execute("INSERT INTO kv(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v", params![format!("easy:{sig}"), id.to_string()])?;
    tx.commit()?;
    Ok(Opened { id, title: m.title, taken: true, notes })
}

/// Reads the file's head and text; `None` = it is no book file (a library file, or anything else).
fn read(path: &Path) -> Result<Option<Book>> {
    let mut f = std::fs::File::open(path).with_context(|| format!("הקובץ לא נקרא: {}", path.display()))?;
    let mut magic = [0u8; 4];
    if f.read_exact(&mut magic).is_err() || &magic != b"PK\x03\x04" {
        return Ok(None);
    }
    f.rewind()?;
    let broken = || anyhow!("הקובץ פגום, ואין אפשרות לפתוח אותו");
    let mut z = zip::ZipArchive::new(f.try_clone()?).map_err(|_| broken())?;
    let entry = |z: &mut zip::ZipArchive<std::fs::File>, name: &str, most: u64| -> Option<String> {
        let mut s = String::new();
        z.by_name(name).ok()?.take(most).read_to_string(&mut s).ok()?;
        Some(s)
    };
    let Some(head) = entry(&mut z, HEAD, HEAD_MAX) else { return Ok(None) };
    let form = serde_json::from_str::<Value>(&head).ok().and_then(|v| v["form"].as_u64()).unwrap_or(0);
    if form > u64::from(FORM) {
        bail!("הקובץ נשמר בגרסה חדשה יותר של התוכנה. עדכנו את התוכנה, ופתחו אותו שוב.");
    }
    let head: Head = serde_json::from_str(&head).map_err(|_| broken())?;
    let mut text = entry(&mut z, TEXT, TEXT_MAX).ok_or_else(broken)?;
    if head.kind != "book" || serde_json::from_str::<Value>(&text).is_err() {
        return Err(broken());
    }
    // a file that holds the text of a limited book all the same is taken without it, as every document
    if let Some(own) = hollow::hollow_text(&text, None) {
        text = own;
    }
    f.rewind()?;
    let sig = sig_of_file(&mut f).with_context(|| format!("הקובץ לא נקרא: {}", path.display()))?;
    Ok(Some(Book { head, text, sig, zip: z, pics: Vec::new() }))
}

/// The document as a file's bytes.
fn pack(db: &Connection, id: i64) -> Result<(i64, Vec<u8>)> {
    let (i, text) = kept_of(db, id)?;
    if i.kind != "book" {
        bail!("רק ספר נשמר כקובץ");
    }
    // the pictures the text shows (a picture taken out of it stays in the program's data, for the earlier versions)
    let mut st = db.prepare("SELECT name, mime, data FROM doc_file WHERE doc = ?1 ORDER BY name")?;
    let pics = st.query_map([id], |r| Ok((Pic { name: r.get(0)?, mime: r.get(1)? }, r.get::<_, Vec<u8>>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let pics: Vec<_> = pics.into_iter().filter(|(p, _)| serde_json::to_string(&p.name).is_ok_and(|n| text.contains(&n))).collect();
    let head = Head { form: FORM, kind: i.kind, title: i.title, author: i.author, base: i.base, t: i.t, mt: i.mt, files: pics.iter().map(|(p, _)| p.clone()).collect() };
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let small = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let as_is = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    z.start_file(HEAD, small)?;
    z.write_all(&serde_json::to_vec(&head)?)?;
    z.start_file(TEXT, small)?;
    z.write_all(text.as_bytes())?;
    for (n, (_, data)) in pics.iter().enumerate() {
        z.start_file(format!("files/{n}"), as_is)?;
        z.write_all(data)?;
    }
    Ok((i.mt, z.finish()?.into_inner()))
}

/* ---------- a document and its file ---------- */

struct Tie {
    path: String,
    /// the file as the program last wrote it or read it: its sha256, and what tells cheaply that it is still that one
    sig: String,
    size: i64,
    at: i64,
    /// the document's `mt` at that moment
    mt: i64,
}

fn tie_of(db: &Connection, id: i64) -> Result<Option<Tie>> {
    Ok(db.query_row("SELECT path, sig, size, at, mt FROM doc_out WHERE doc = ?1", [id], |r| Ok(Tie { path: r.get(0)?, sig: r.get(1)?, size: r.get(2)?, at: r.get(3)?, mt: r.get(4)? })).optional()?)
}

/// the file's weight and the time it was written, 0 when they are not known
fn stamp(path: &Path) -> (i64, i64) {
    let Ok(m) = std::fs::metadata(path) else { return (0, 0) };
    let at = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
    (m.len() as i64, at)
}

fn tie(db: &Connection, id: i64, path: &Path, sig: &str, mt: i64) -> Result<()> {
    let (size, at) = stamp(path);
    let path = path.to_string_lossy();
    // one file, one document
    db.execute("DELETE FROM doc_out WHERE path = ?1 AND doc <> ?2", params![path, id])?;
    db.execute("INSERT OR REPLACE INTO doc_out(doc, path, sig, size, at, mt) VALUES(?1, ?2, ?3, ?4, ?5, ?6)", params![id, path, sig, size, at, mt])?;
    Ok(())
}

/// Writes a book into its file, through `<file>.part` (one left there by a writing that was cut off is written over).
fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut part = path.as_os_str().to_os_string();
    part.push(".part");
    let part = PathBuf::from(part);
    let put = || -> std::io::Result<()> {
        let mut f = std::fs::File::create(&part)?;
        f.write_all(bytes)?;
        f.sync_all()
    };
    if let Err(e) = put() {
        let _ = std::fs::remove_file(&part);
        return Err(e).context("אין אפשרות לכתוב במקום הזה");
    }
    put_file(&part, path)
}

/// Whether a book the user is writing is kept in this file (so nothing else of the program is written over it).
pub(crate) fn is_tied(db: &Connection, path: &str) -> Result<bool> {
    Ok(db.query_row("SELECT count(*) FROM doc_out JOIN doc ON doc.id = doc_out.doc WHERE doc_out.path = ?1 AND doc.gone IS NULL", [path], |r| r.get::<_, i64>(0))? > 0)
}

/// What became of a document's file.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineFile"))]
pub struct FileState {
    pub path: String,
    /// "saved" = written now; "same" = it already holds the text of now; "changed" = the file was changed elsewhere, and
    /// was not written; "missing" = it is not in its place; "error" = it could not be written (`why`)
    #[cfg_attr(test, ts(type = "'saved' | 'same' | 'changed' | 'missing' | 'error'"))]
    pub state: &'static str,
    pub why: String,
}

/// (the caller holds `files`)
fn sync(data: &Path, id: i64) -> Result<Option<FileState>> {
    let db = open(data)?;
    let Some(t) = tie_of(&db, id)? else { return Ok(None) };
    let (i, _) = kept_of(&db, id)?;
    let path = Path::new(&t.path);
    let say = |state, why: String| Ok(Some(FileState { path: t.path.clone(), state, why }));
    if !path.is_file() {
        return say("missing", String::new());
    }
    // the file as it is now; a document that was let go of its file meanwhile stays so
    let note = |sig: &str, mt: i64| -> Result<()> {
        let (size, at) = stamp(path);
        let _g = writing();
        db.execute("UPDATE doc_out SET sig = ?3, size = ?4, at = ?5, mt = ?6 WHERE doc = ?1 AND path = ?2", params![id, t.path, sig, size, at, mt])?;
        Ok(())
    };
    if stamp(path) != (t.size, t.at) {
        match std::fs::File::open(path).and_then(|mut f| sig_of_file(&mut f)) {
            Ok(sig) if sig == t.sig => note(&sig, t.mt)?,
            Ok(_) => return say("changed", String::new()),
            Err(e) => return say("error", format!("הקובץ לא נקרא: {e}")),
        }
    }
    if i.mt == t.mt {
        return say("same", String::new());
    }
    let (mt, bytes) = pack_now(&db, id)?;
    if let Err(e) = write(path, &bytes) {
        return say("error", format!("{e:#}"));
    }
    note(&sig_of(&bytes), mt)?;
    say("saved", String::new())
}
/// `pack`, of a text and pictures of one moment
fn pack_now(db: &Connection, id: i64) -> Result<(i64, Vec<u8>)> {
    let _g = writing();
    pack(db, id)
}

/// The document's file gets the text of now, when it has a file and nobody else changed it → what became of it.
pub(crate) fn mine_file_sync(data: &Path, a: OfDoc) -> Result<Option<FileState>> {
    let _f = files();
    sync(data, a.id)
}

/// Before the program closes: every document that changed since its file was written. A file on a disk that does not
/// answer must not hold the program open, so this waits a few seconds and no more; what was not written is written
/// when the document is opened again.
pub fn sync_all(data: &Path) {
    if !data.join("mine.sqlite").exists() {
        return;
    }
    let data = data.to_path_buf();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let run = || -> Result<()> {
            let _f = files();
            let ids: Vec<i64> = open(&data)?.prepare("SELECT doc.id FROM doc JOIN doc_out ON doc_out.doc = doc.id WHERE doc.gone IS NULL AND doc.mt <> doc_out.mt")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            for id in ids {
                let _ = sync(&data, id);
            }
            Ok(())
        };
        let _ = run();
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(Duration::from_secs(4));
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FileSaveArgs {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    path: String,
}

/// Saves the document as a file at the place the user chose; from now on the file follows the document.
pub(crate) fn mine_file_save(data: &Path, a: FileSaveArgs) -> Result<FileState> {
    let _f = files();
    let (db, path) = (open(data)?, Path::new(&a.path));
    let (mt, bytes) = pack_now(&db, a.id)?;
    write(path, &bytes)?;
    let _g = writing();
    tie(&db, a.id, path, &sig_of(&bytes), mt)?;
    Ok(FileState { path: a.path, state: "saved", why: String::new() })
}

/// The document no longer follows its file (both stay) → whether it had one.
pub(crate) fn mine_file_off(data: &Path, a: OfDoc) -> Result<bool> {
    let _g = writing();
    Ok(open(data)?.execute("DELETE FROM doc_out WHERE doc = ?1", [a.id])? > 0)
}

/* ---------- opening a file ---------- */

/// A book file beside what the program has of it.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineFileLook"))]
pub struct Look {
    /// the document here, 0 when it is not here
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub title: String,
    /// "new" = it is not here; "same"; "file" = only the file changed since the two were the same, "ours" = only the
    /// document here; "both" = each has a text of its own, and the user chooses; "easy" = a book an AI program wrote by
    /// the instructions (easy.rs), of which a new document is made
    #[cfg_attr(test, ts(type = "'new' | 'same' | 'file' | 'ours' | 'both' | 'easy'"))]
    pub state: &'static str,
    /// when the file's text and the one here were last changed
    #[cfg_attr(test, ts(type = "number"))]
    pub mt: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub mine: i64,
}

fn look(db: &Connection, b: &Book) -> Result<Look> {
    let new = |id| Look { id, title: b.head.title.clone(), state: "new", mt: b.head.mt, mine: 0 };
    let had: Option<(i64, bool)> = db.query_row("SELECT id, gone IS NOT NULL FROM doc WHERE kind = 'book' AND t = ?1 ORDER BY gone IS NOT NULL, id LIMIT 1", [b.head.t], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    let id = match had {
        None | Some((_, true)) => return Ok(new(0)),
        Some((id, false)) => id,
    };
    let (i, text) = kept_of(db, id)?;
    let state = if text == b.text && i.title == b.head.title && i.author == b.head.author {
        "same"
    } else {
        match tie_of(db, id)? {
            // an older copy of it (from a backup, a disk on key) is no newer text: the user is asked
            Some(t) if t.mt == i.mt && b.head.mt > i.mt => "file",
            Some(t) if t.sig == b.sig => "ours",
            _ => "both",
        }
    };
    Ok(Look { id, title: b.head.title.clone(), state, mt: b.head.mt, mine: i.mt })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FileLookArgs {
    path: String,
}

/// What a file the user opens is: a book that is written (and how it stands against the one here), or — null — not.
pub(crate) fn mine_file_look(data: &Path, a: FileLookArgs) -> Result<Option<Look>> {
    match found(Path::new(&a.path))? {
        Found::Book(b) => Ok(Some(look(&open(data)?, &b)?)),
        Found::Easy(_, sig) => Ok(Some(Look { id: made_of(&open(data)?, &sig)?.unwrap_or(0), title: String::new(), state: "easy", mt: 0, mine: 0 })),
        Found::None => Ok(None),
    }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FileOpenArgs {
    path: String,
    /// where each has a text of its own: the one that stays the document's, "file" or "ours"
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable, type = "'file' | 'ours' | null"))]
    keep: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineFileOpened"))]
pub struct Opened {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub title: String,
    /// the text of the document here became the file's
    pub taken: bool,
    /// a book an AI wrote: what in its file was not as the instructions say, each with its line
    pub notes: Vec<String>,
}

/// The file's text, name and pictures become the document's.
fn take(db: &Connection, id: i64, b: &mut Book) -> Result<()> {
    let h = &b.head;
    let v: Value = serde_json::from_str(&b.text)?;
    let plain = plain_of(&v);
    db.execute("UPDATE doc SET title = ?2, author = ?3, base = ?4, body = ?5, plain = ?6, mt = ?7, gone = NULL, words = -1, rev = rev + 1 WHERE id = ?1", params![id, h.title.trim(), h.author.trim(), h.base, b.text, plain, h.mt])?;
    for n in 0..b.head.files.len() {
        let Some(data) = b.pic(n)? else { continue };
        let p = &b.head.files[n];
        // under the very name the text calls it by
        db.execute("INSERT OR REPLACE INTO doc_file(doc, name, mime, data) VALUES(?1, ?2, ?3, ?4)", params![id, p.name, p.mime, data])?;
    }
    Ok(())
}

/// Opens a book file: the document it is, here from now on and tied to the file. A text it takes the place of stays
/// among the document's versions, whichever of the two the user chose.
pub(crate) fn mine_file_open(data: &Path, a: FileOpenArgs) -> Result<Opened> {
    let path = Path::new(&a.path);
    let _f = files();
    let mut b = found(path)?;
    if let Found::Book(b) = &mut b {
        b.ahead()?;
    }
    let g = writing();
    let mut db = open(data)?;
    let mut b = match b {
        Found::Book(b) => b,
        Found::Easy(e, sig) => return make(&mut db, &e, &sig),
        Found::None => bail!("הקובץ אינו ספר שנכתב בתוכנה"),
    };
    let tx = db.transaction()?;
    let l = look(&tx, &b)?;
    let title = b.head.title.clone();
    let from_file = match l.state {
        "file" => true,
        "both" => match a.keep.as_deref() {
            Some("file") => true,
            Some("ours") => false,
            _ => bail!("יש לבחור איזה טקסט יישאר"),
        },
        _ => false,
    };
    let (id, taken) = if l.state == "new" {
        // one deleted here comes back, with the file's text
        let gone: Option<(i64, String)> = tx.query_row("SELECT id, body FROM doc WHERE kind = 'book' AND t = ?1 ORDER BY id LIMIT 1", [b.head.t], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let id = match gone {
            Some((id, old)) => {
                if old != b.text && old.len() > 2 {
                    keep_version(&tx, id, now(), "לפני פתיחת הקובץ", &old)?;
                }
                id
            }
            None => {
                tx.execute("INSERT INTO doc(kind, t, mt) VALUES('book', ?1, ?2)", params![b.head.t, b.head.mt])?;
                tx.last_insert_rowid()
            }
        };
        take(&tx, id, &mut b)?;
        (id, true)
    } else if from_file {
        let (_, old) = kept_of(&tx, l.id)?;
        if old != b.text && old.len() > 2 {
            keep_version(&tx, l.id, now(), "לפני פתיחת הקובץ", &old)?;
        }
        take(&tx, l.id, &mut b)?;
        (l.id, true)
    } else {
        if l.state == "both" {
            let (_, ours) = kept_of(&tx, l.id)?;
            if ours != b.text {
                keep_version(&tx, l.id, now(), "הטקסט שהיה בקובץ", &b.text)?;
            }
        }
        (l.id, false)
    };
    let mt: i64 = tx.query_row("SELECT mt FROM doc WHERE id = ?1", [id], |r| r.get(0))?;
    // the text here goes on into the file at the next save: until then the two are not the same (-1)
    tie(&tx, id, path, &b.sig, if taken || l.state == "same" { mt } else { -1 })?;
    tx.commit()?;
    if !taken && l.state != "same" {
        // (a file that is open is not written over in Windows)
        drop((g, b));
        let _ = sync(data, id);
    }
    Ok(Opened { id, title, taken, notes: Vec::new() })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AiGuideArgs {
    /// the file the instructions are written into, chosen by the user; not said = only the text is asked for
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    path: Option<String>,
}
/// The instructions for an AI program, how to make of a Word file a book of the program (easy.rs) → their text.
pub(crate) fn mine_ai_guide(_data: &Path, a: AiGuideArgs) -> Result<String> {
    let text = easy::guide();
    if let Some(path) = a.path.filter(|p| !p.is_empty()) {
        // with the mark that tells Notepad, and an AI's reader, that it is UTF-8
        std::fs::write(&path, format!("\u{feff}{text}")).context("אין אפשרות לכתוב במקום הזה")?;
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::super::docs::{file_put, mine_doc_del, mine_doc_get, mine_doc_put, mine_doc_vers};
    use super::*;
    use crate::contract::{args, run};
    use serde_json::json;

    fn text(s: &str) -> String {
        json!({"v": 1, "styles": {"normal": {"name": "רגיל", "font": "David"}}, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": s}]}, {"type": "image", "attrs": {"src": "a.png"}}
        ]}]}})
        .to_string()
    }
    fn put(d: &Path, id: i64, s: &str) -> i64 {
        std::thread::sleep(Duration::from_millis(3));
        run(mine_doc_put, d, &json!({"id": id, "kind": "book", "title": "ספר", "body": text(s)})).unwrap()["id"].as_i64().unwrap()
    }
    fn body(d: &Path, id: i64) -> String {
        mine_doc_get(d, args(json!({"id": id}))).unwrap().body
    }
    fn state(d: &Path, id: i64) -> &'static str {
        mine_file_sync(d, args(json!({"id": id}))).unwrap().map_or("none", |s| s.state)
    }
    fn vers(d: &Path, id: i64) -> String {
        serde_json::to_string(&mine_doc_vers(d, args(json!({"id": id}))).unwrap()).unwrap()
    }

    #[test]
    fn a_book_goes_in_its_file_from_computer_to_computer() {
        let (one, two, usb) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (a, b) = (one.path(), two.path());
        let path = usb.path().join("ספר.eshkolot").to_string_lossy().to_string();
        let id = put(a, 0, "ראשון");
        file_put(&open(a).unwrap(), id, "a.png", None, b"picture").unwrap();
        file_put(&open(a).unwrap(), id, "gone.png", None, b"not in the text").unwrap();
        assert_eq!(state(a, id), "none");
        mine_file_save(a, args(json!({"id": id, "path": path}))).unwrap();
        assert_eq!(state(a, id), "same");
        // the file follows the document
        let old = usb.path().join("גיבוי.eshkolot").to_string_lossy().to_string();
        std::fs::copy(&path, &old).unwrap();
        put(a, id, "שני");
        assert_eq!(state(a, id), "saved");
        // an older copy of it never takes the place of a newer text unasked
        assert_eq!(mine_file_look(a, args(json!({"path": old}))).unwrap().unwrap().state, "both");
        assert_eq!(state(a, id), "same");

        // another computer: it is not there, and it opens whole
        let l = mine_file_look(b, args(json!({"path": path}))).unwrap().unwrap();
        assert_eq!((l.id, l.state, l.title.as_str()), (0, "new", "ספר"));
        let o = mine_file_open(b, args(json!({"path": path}))).unwrap();
        assert_eq!(body(b, o.id), text("שני"));
        let pics: Vec<String> = open(b).unwrap().prepare("SELECT name FROM doc_file").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(pics, ["a.png"]);
        put(b, o.id, "נכתב במחשב השני");
        assert_eq!(state(b, o.id), "saved");

        // back at the first one, where nothing was written meanwhile: the file is known as changed, and its text is taken
        assert_eq!(state(a, id), "changed");
        assert_eq!(mine_file_look(a, args(json!({"path": path}))).unwrap().unwrap().state, "file");
        assert_eq!(mine_file_open(a, args(json!({"path": path}))).unwrap(), Opened { id, title: "ספר".into(), taken: true, notes: Vec::new() });
        assert_eq!(body(a, id), text("נכתב במחשב השני"));
        assert!(vers(a, id).contains("לפני פתיחת הקובץ"));
        assert_eq!(state(a, id), "same");

        // both were changed: nothing is written over, the user chooses, and the other text is kept
        put(a, id, "כאן");
        put(b, o.id, "שם");
        assert_eq!(state(b, o.id), "saved");
        assert_eq!(state(a, id), "changed");
        assert_eq!(mine_file_look(a, args(json!({"path": path}))).unwrap().unwrap().state, "both");
        assert!(mine_file_open(a, args(json!({"path": path}))).is_err());
        assert_eq!(body(a, id), text("כאן"));
        assert!(!mine_file_open(a, args(json!({"path": path, "keep": "ours"}))).unwrap().taken);
        assert!(vers(a, id).contains("הטקסט שהיה בקובץ"));
        assert_eq!(read(Path::new(&path)).unwrap().unwrap().text, text("כאן"));
        assert_eq!(state(a, id), "same");
    }

    #[test]
    fn a_file_out_of_its_place_a_deleted_book_and_what_is_no_book() {
        let (d, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (d, path) = (d.path(), out.path().join("a.eshkolot"));
        let p = path.to_string_lossy().to_string();
        let id = put(d, 0, "טקסט");
        mine_file_save(d, args(json!({"id": id, "path": p}))).unwrap();
        assert!(is_tied(&open(d).unwrap(), &p).unwrap());
        // the file was moved by the user: it is not made again behind his back, and opened from its new place it is tied there
        let moved = out.path().join("b.eshkolot");
        std::fs::rename(&path, &moved).unwrap();
        put(d, id, "טקסט חדש");
        assert_eq!(state(d, id), "missing");
        assert!(!path.exists());
        let m = moved.to_string_lossy().to_string();
        assert_eq!(mine_file_look(d, args(json!({"path": m}))).unwrap().unwrap().state, "ours");
        mine_file_open(d, args(json!({"path": m}))).unwrap();
        assert_eq!(read(&moved).unwrap().unwrap().text, text("טקסט חדש"));
        // the program closes with a change that did not go out yet
        put(d, id, "אחרון");
        sync_all(d);
        assert_eq!(read(&moved).unwrap().unwrap().text, text("אחרון"));
        // the book was deleted in the program: its file brings it back
        mine_doc_del(d, args(json!({"id": id}))).unwrap();
        assert_eq!(mine_file_open(d, args(json!({"path": m}))).unwrap().id, id);
        assert_eq!(body(d, id), text("אחרון"));
        assert!(mine_file_off(d, args(json!({"id": id}))).unwrap());
        assert_eq!(state(d, id), "none");
        // another file of the same extension
        std::fs::write(&path, b"SQLite format 3\0").unwrap();
        assert!(mine_file_look(d, args(json!({"path": p}))).unwrap().is_none());
        std::fs::write(&path, b"PK\x03\x04 and nothing").unwrap();
        assert!(mine_file_look(d, args(json!({"path": p}))).is_err());
    }
}
