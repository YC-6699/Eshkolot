//! The library as a source for the user's own AI program (the owner's decision, Dec 24 2026): a program on the
//! user's computer that speaks the Model Context Protocol — Claude's desktop program, and any other that runs a
//! local MCP server — is given tools that search and read the library through this engine, **reading only**.
//! The AI is the user's own (his subscription): the program carries no key and sends nothing anywhere by itself.
//!
//! The parts:
//! - `mcp.rs` — the protocol (JSON-RPC, a line a message), and the tools' list with their descriptions, which is
//!   how the AI knows what it may ask; it needs no engine.
//! - `tools.rs` — what each tool does, over the engine's own search and books.
//! - `period.rs` — a book's period and authors; `place.rs` — a reference as people write it, and the passage it
//!   means; `check.rs` — the references and quotations of a text, checked one by one.
//! - `guide.md` — the guidance the AI reads (the server's instructions, and the tool `eshkolot_guide`).
//! - here: the library's list as the engine keeps it for the tools ([`Library`]), the *host* — the running
//!   program answers the tools on a local socket ([`host_start`]) — and the *bridge* ([`bridge`]): the small
//!   process the AI program starts (`<program> --mcp`), which speaks the protocol on its standard streams and
//!   asks the host for each tool; there is ONE engine on a data folder, so the bridge never opens one itself,
//!   and starts the program (with no window) when it is not running.
//! - `chat/` — the conversation inside the program, by the user's own key: the same tools, asked here.
//! - `install.rs` — writing the server into the AI program's own list of local servers, at the user's click.
//!
//! The library's list: the engine knows the books' text and index, but their names and order are the window's
//! (`lib_scan`, then `corpus_sync`). Each time the window syncs the search's books the list is noted here, and —
//! only while the feature is turned on — kept in `<data>/ai/library.zst`, so the tools answer also when the
//! program was started by the bridge with no window.

pub mod chat;
pub mod check;
pub mod install;
pub mod mcp;
pub mod period;
pub mod place;
pub mod text;
pub mod tools;

use crate::corpus::{Source, SyncArgs};
use anyhow::{anyhow, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

/// The folder of this feature's own files.
pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("ai")
}
/// The feature is turned on (the user connected an AI program, or asked for it in the settings).
pub fn is_on(data_dir: &Path) -> bool {
    dir(data_dir).join("on").exists()
}
pub fn set_on(data_dir: &Path, on: bool) -> Result<()> {
    let d = dir(data_dir);
    if on {
        std::fs::create_dir_all(&d)?;
        std::fs::write(d.join("on"), "1")?;
        note_last(data_dir);
    } else {
        let _ = std::fs::remove_file(d.join("on"));
        unnote(data_dir);
    }
    Ok(())
}
/// The list the window gave last, when there is one, is noted now (the feature, or the chat, was just turned on).
fn note_last(data_dir: &Path) {
    if let Ok(c) = crate::corpus::get(data_dir) {
        if let Some(a) = c.last_list() {
            note(data_dir, &a, true);
        }
    }
}
/// The list is let go, unless the connection or the chat still needs it.
fn unnote(data_dir: &Path) {
    if is_on(data_dir) || chat::ready(data_dir) {
        return;
    }
    let d = dir(data_dir);
    let _ = std::fs::remove_file(d.join("library.zst"));
    let _ = std::fs::remove_file(d.join("library.count"));
    KEPT.get_or_init(Default::default).lock().remove(data_dir);
}

/// A book of the library, as the tools name and read it.
#[derive(Serialize, Deserialize, Clone)]
pub struct Book {
    /// its place in the library, "root/folder/…/name.txt": the name the tools give and take
    pub k: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    /// a pack book: its lasting id in the pack, and the pack's id
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub work: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub pack: String,
    /// the pack's name as the user knows it
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub pool: String,
    /// when it was written (`period::PERIODS`, 0 = not known) and by whom, as the library tells
    #[serde(default, skip_serializing_if = "is_zero")]
    pub era: u8,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    pub src: Source,
}
fn is_zero(n: &u8) -> bool {
    *n == 0
}

impl Book {
    /// the folders the book is in, without the library's root: "תנ"ך/תורה"
    pub fn folder(&self) -> &str {
        let p = self.k.rsplit_once('/').map(|x| x.0).unwrap_or("");
        p.split_once('/').map(|x| x.1).unwrap_or("")
    }
    pub fn book_src(&self) -> crate::booktext::Src {
        self.src.book_src()
    }
}

/// The library's books in the library's own order, and where each is.
pub struct Library {
    pub books: Vec<Book>,
    pub by_key: HashMap<String, usize>,
    /// by a name as it may be written (`name_key` of the title and of each other name)
    pub by_name: HashMap<String, Vec<usize>>,
    /// not all of the library's books are here (`chat/reach.rs`)
    pub part: bool,
}

/// A book's name as two writings of it meet: no niqqud, no quotes or other marks, one space between words.
pub fn name_key(s: &str) -> String {
    crate::hebnum::norm(s)
}

impl Library {
    fn of(mut books: Vec<Book>) -> Library {
        // the locked books (locks.rs) are not there for the AI: nothing of them can be read
        books.retain(|b| !matches!(&b.src, crate::corpus::Source::Pack { h: Some(h), .. } if crate::locks::is_locked(h)));
        let mut by_key = HashMap::with_capacity(books.len());
        let mut by_name: HashMap<String, Vec<usize>> = HashMap::with_capacity(books.len());
        for (i, b) in books.iter().enumerate() {
            by_key.insert(b.k.clone(), i);
            for n in std::iter::once(&b.title).chain(&b.aliases) {
                let key = name_key(n);
                if !key.is_empty() {
                    let v = by_name.entry(key).or_default();
                    if !v.contains(&i) {
                        v.push(i);
                    }
                }
            }
        }
        Library { books, by_key, by_name, part: false }
    }
    pub fn get(&self, k: &str) -> Option<&Book> {
        self.by_key.get(k).map(|&i| &self.books[i])
    }
}

type Kept = Mutex<HashMap<PathBuf, Arc<Library>>>;
static KEPT: OnceLock<Kept> = OnceLock::new();

/// Nothing was asked for a while (`rest.rs`): the list is given back, and read from its file when asked again.
pub(crate) fn rest() {
    chat::rest();
    if let Some(k) = KEPT.get() {
        // only a list that is also on the disk
        k.lock().retain(|d, _| !dir(d).join("library.zst").exists());
    }
}

/// The window synced the search's books (`corpus_sync`): their list, with the names the last scan gave them.
/// Kept only while the feature is on, or a key of the chat is there (`force`: it is being turned on now).
pub(crate) fn note(data_dir: &Path, a: &SyncArgs, force: bool) {
    if !force && !is_on(data_dir) && !chat::ready(data_dir) {
        return;
    }
    let scan = crate::libscan::latest();
    let named: HashMap<&str, &crate::libscan::Entry> = scan.iter().flat_map(|s| s.iter()).map(|e| (e.path.as_str(), &**e)).collect();
    let mut books: Vec<Book> = a
        .books
        .iter()
        .map(|b| {
            let e = named.get(b.k.as_str());
            let stem = || b.k.rsplit('/').next().unwrap_or("").rsplit_once('.').map(|x| x.0.to_string()).unwrap_or_else(|| b.k.clone());
            Book {
                k: b.k.clone(),
                title: e.map(|e| e.title.clone()).filter(|t| !t.trim().is_empty()).unwrap_or_else(stem),
                aliases: e.map(|e| e.aliases.clone()).unwrap_or_default(),
                work: e.map(|e| e.work.clone()).unwrap_or_default(),
                pack: e.map(|e| e.pack.clone()).unwrap_or_default(),
                pool: String::new(),
                era: 0,
                authors: vec![],
                src: b.src.clone(),
            }
        })
        .collect();
    if books.is_empty() {
        return;
    }
    // in the library's own order: every folder and book at its place among its siblings (the packs' order,
    // which inside a section is the order of the generations); the user's own books after them, as they came
    let order = crate::libscan::pack_order();
    if let Some(o) = &order {
        let key = |b: &Book| -> Vec<(i64, String)> {
            let Some(&ord) = o.books.get(&b.k) else { return vec![(i64::MAX, String::new())] };
            let f = b.folder();
            let mut key = vec![];
            let mut at = 0;
            for seg in f.split('/').filter(|s| !s.is_empty()) {
                at += seg.len() + usize::from(at > 0);
                key.push((o.folders.get(&f[..at]).copied().unwrap_or(i64::MAX - 1), seg.to_string()));
            }
            key.push((ord, b.title.clone()));
            key
        };
        books.sort_by_cached_key(key);
        for b in &mut books {
            if let Some(n) = o.names.get(&b.pack).filter(|n| !n.is_empty()) {
                b.pool = n.clone();
            }
        }
    }
    period::fill(&mut books);
    // written as text and compressed, never kept as a tree of values (a library is tens of thousands of books)
    if let Ok(text) = serde_json::to_vec(&books) {
        if let Ok(small) = zstd::bulk::compress(&text, 3) {
            let d = dir(data_dir);
            let _ = std::fs::create_dir_all(&d);
            let part = d.join("library.zst.part");
            if std::fs::write(&part, small).is_ok() {
                let _ = std::fs::rename(&part, d.join("library.zst"));
                let _ = std::fs::write(d.join("library.count"), books.len().to_string());
            }
        }
    }
    crate::rest::used();
    KEPT.get_or_init(Default::default).lock().insert(data_dir.to_path_buf(), Arc::new(Library::of(books)));
}

/// The list kept in the memory is let go (the tests: it is then read from the disk).
#[cfg(test)]
pub(crate) fn forget(data_dir: &Path) {
    KEPT.get_or_init(Default::default).lock().remove(data_dir);
}

/// How many books the tools know, for the settings: never reads the list itself, which is a whole library's.
pub fn books_count(data_dir: &Path) -> usize {
    if let Some(l) = KEPT.get_or_init(Default::default).lock().get(data_dir) {
        return l.books.len();
    }
    std::fs::read_to_string(dir(data_dir).join("library.count")).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

/// The library's list: the one the window gave in this run, else the one kept on the disk.
pub fn library(data_dir: &Path) -> Result<Arc<Library>> {
    crate::rest::used();
    if let Some(l) = KEPT.get_or_init(Default::default).lock().get(data_dir) {
        return Ok(l.clone());
    }
    let none = || anyhow!("רשימת הספרים של הספרייה עוד לא נשמרה. יש לפתוח את {} פעם אחת (עם החיבור ל־AI מופעל בהגדרות) ולנסות שוב.", app_name());
    let small = std::fs::read(dir(data_dir).join("library.zst")).map_err(|_| none())?;
    let text = zstd::decode_all(&small[..]).map_err(|_| none())?;
    let mut books: Vec<Book> = serde_json::from_slice(&text).map_err(|_| none())?;
    // a list kept by a version that did not note the periods
    if books.iter().all(|b| b.era == 0) {
        period::fill(&mut books);
    }
    let l = Arc::new(Library::of(books));
    KEPT.get_or_init(Default::default).lock().insert(data_dir.to_path_buf(), l.clone());
    Ok(l)
}

/// The program's name in the texts the AI and the user read (the program's own name is defined in app.json; the
/// engine is built without it, so the word is given by whoever starts the host or the bridge).
pub static APP: OnceLock<String> = OnceLock::new();
const APP_NAME: &str = "התוכנה";
pub fn app_name() -> &'static str {
    APP.get().map(|s| s.as_str()).unwrap_or(APP_NAME)
}
/// The scheme of the links that open a place in the program (app.json's `linkScheme`), given the same way.
pub static LINKS: OnceLock<String> = OnceLock::new();
pub fn link_scheme() -> &'static str {
    LINKS.get().map(|s| s.as_str()).unwrap_or("eshkolot")
}

// ---------------------------------------------------------------- the host: the running program answers the tools

/// Where the host listens, for the bridge: `<data>/ai/host.json`.
#[derive(Serialize, Deserialize)]
struct HostAt {
    port: u16,
    /// only who can read the user's own data folder can ask
    token: String,
    pid: u32,
}

/// A token nobody can guess, from the system's own randomness (the standard library seeds its hashers with it).
fn token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut s = String::new();
    for _ in 0..4 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(std::process::id() as u64);
        s.push_str(&format!("{:016x}", h.finish()));
    }
    s
}

/// When a tool was last asked for (seconds since the host started): a program started only to answer tools closes
/// itself when nobody asked for a long while.
static LAST_ASK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static T0: OnceLock<std::time::Instant> = OnceLock::new();
pub fn idle_secs() -> u64 {
    let now = T0.get_or_init(std::time::Instant::now).elapsed().as_secs();
    now.saturating_sub(LAST_ASK.load(std::sync::atomic::Ordering::Relaxed))
}
fn asked() {
    let now = T0.get_or_init(std::time::Instant::now).elapsed().as_secs();
    LAST_ASK.store(now, std::sync::atomic::Ordering::Relaxed);
}

/// The running program begins to answer the tools: a socket of this computer only, on a port the system chose,
/// noted with its token in `<data>/ai/host.json`. A request is a line `{token, tool, args}`, the answer a line
/// `{ok, text}`. Only the tools of `tools.rs` are served: every one of them only reads.
pub fn host_start(data_dir: &Path) -> Result<()> {
    static ONCE: std::sync::Once = std::sync::Once::new();
    let mut res = Ok(());
    ONCE.call_once(|| res = host_begin(data_dir));
    res
}

fn host_begin(data_dir: &Path) -> Result<()> {
    let data_dir = data_dir.to_path_buf();
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    let at = HostAt { port: listener.local_addr()?.port(), token: token(), pid: std::process::id() };
    let d = dir(&data_dir);
    std::fs::create_dir_all(&d)?;
    std::fs::write(d.join("host.json"), serde_json::to_vec(&at)?)?;
    asked();
    let token = at.token;
    std::thread::Builder::new().name("ai-host".into()).spawn(move || {
        for conn in listener.incoming() {
            let Ok(conn) = conn else { continue };
            let (data_dir, token) = (data_dir.clone(), token.clone());
            let _ = std::thread::Builder::new().name("ai-ask".into()).spawn(move || {
                let _ = serve(&data_dir, &token, conn);
            });
        }
    })?;
    Ok(())
}

/// The program closes: the note of where it listened goes with it, unless another program wrote its own since.
pub fn host_end(data_dir: &Path) {
    let file = dir(data_dir).join("host.json");
    let ours = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<HostAt>(&b).ok()).is_some_and(|h| h.pid == std::process::id());
    if ours {
        let _ = std::fs::remove_file(file);
    }
}

/// What is answered while the user has the connection turned off.
fn off_text() -> String {
    format!("החיבור של {0} לתוכנות AI כבוי. מפעילים אותו בהגדרות של {0}.", app_name())
}

#[derive(Deserialize)]
struct Ask {
    token: String,
    tool: String,
    #[serde(default)]
    args: serde_json::Value,
}

fn serve(data_dir: &Path, token: &str, conn: std::net::TcpStream) -> Result<()> {
    let mut out = conn.try_clone()?;
    for line in BufReader::new(conn).lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let answer = match serde_json::from_str::<Ask>(&line) {
            // turned off while the program runs: from that moment nothing of the library is answered
            Ok(a) if a.token == token && !is_on(data_dir) => serde_json::json!({ "ok": false, "text": off_text() }),
            Ok(a) if a.token == token => {
                asked();
                // a tool that fails, or panics, answers so: the socket's thread goes on
                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| tools::call(data_dir, &a.tool, &a.args))) {
                    Ok(Ok(text)) => serde_json::json!({ "ok": true, "text": text }),
                    Ok(Err(e)) => serde_json::json!({ "ok": false, "text": format!("{e:#}") }),
                    Err(_) => serde_json::json!({ "ok": false, "text": "הכלי נכשל בגלל תקלה פנימית" }),
                }
            }
            // a wrong token: nothing is said of the library, and the connection ends
            _ => return Ok(()),
        };
        out.write_all(answer.to_string().as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

// ---------------------------------------------------------------- the bridge: the process the AI program starts

/// An installation is under way: the installer leaves the file `<data>/ai/updating` for as long as it replaces the
/// program (apply-name.mjs). One that was stopped in the middle leaves it there, so an old one says nothing.
fn updating(data_dir: &Path) -> bool {
    let at = std::fs::metadata(dir(data_dir).join("updating")).and_then(|m| m.modified());
    at.is_ok_and(|t| t.elapsed().is_ok_and(|d| d < std::time::Duration::from_secs(180)))
}

/// Asks the host for a tool. `start`: starts the program (with no window) when no host answers; it is then
/// waited for. It says `false` when there is no program to start any more (it was uninstalled): told at once.
fn ask_host(data_dir: &Path, tool: &str, args: &serde_json::Value, start: &dyn Fn() -> bool) -> Result<String> {
    ask_host_for(data_dir, tool, args, start, ANSWER_WITHIN)
}

/// A tool that did not answer by then is told so, with what to do: the AI program itself gives up a little later
/// (some after two minutes), and then says nothing of why.
const ANSWER_WITHIN: std::time::Duration = std::time::Duration::from_secs(60);

fn ask_host_for(data_dir: &Path, tool: &str, args: &serde_json::Value, start: &dyn Fn() -> bool, within: std::time::Duration) -> Result<String> {
    let once = || -> Result<String> {
        let at: HostAt = serde_json::from_slice(&std::fs::read(dir(data_dir).join("host.json"))?)?;
        let conn = std::net::TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], at.port)), std::time::Duration::from_secs(2))?;
        conn.set_read_timeout(Some(within))?;
        let mut out = conn.try_clone()?;
        out.write_all(serde_json::json!({ "token": at.token, "tool": tool, "args": args }).to_string().as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
        let mut line = String::new();
        if let Err(e) = BufReader::new(conn).read_line(&mut line) {
            // the host is there and took the request, and is still at it: asking again would only add to its work
            if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) {
                return Ok(format!("{FAILED}הכלי לא סיים תוך {} שניות, והבקשה נעצרה. אפשר לנסות פעם אחת בקשה קטנה יותר (פחות שורות, או חיפוש מצומצם יותר); אם גם היא לא נענית, יש לומר זאת למשתמש.", within.as_secs()));
            }
            return Err(e.into());
        }
        let v: serde_json::Value = serde_json::from_str(&line)?;
        let text = v["text"].as_str().unwrap_or("").to_string();
        // a tool's own failure is its answer (the AI reads why); only a host that did not answer is tried again
        if v["ok"].as_bool() == Some(true) {
            Ok(text)
        } else {
            Ok(format!("{FAILED}{text}"))
        }
    };
    if let Ok(t) = once() {
        return Ok(t);
    }
    let t0 = std::time::Instant::now();
    let mut started: Option<std::time::Instant> = None;
    while t0.elapsed() < std::time::Duration::from_secs(90) {
        // never while the program's file is being replaced; and once more when the one started did not come up (the
        // installer closed it). A start beside a running program does nothing.
        if !updating(data_dir) && started.is_none_or(|t| t.elapsed() > std::time::Duration::from_secs(20)) {
            if !start() {
                return Err(anyhow!("{} אינה מותקנת במחשב הזה.", app_name()));
            }
            started = Some(std::time::Instant::now());
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        if let Ok(t) = once() {
            return Ok(t);
        }
    }
    Err(anyhow!("{} אינה עונה. יש לפתוח אותה ולנסות שוב.", app_name()))
}

/// What a failed tool's text begins with on its way from the host to the bridge.
pub(crate) const FAILED: &str = "\u{1}failed\u{1}";

/// The bridge's own note of each tool asked for, `<data>/ai/calls.log`: when it came (UTC), the tool, how long it
/// took, how many bytes were answered, and whether the answer was handed over to the AI program. So a call that
/// "got no answer" can be told apart: it never came here, or it was answered and lost on its way. Never what was
/// asked or answered. One older file is kept beside it.
fn note_call(data_dir: &Path, at: std::time::SystemTime, tool: &str, ms: u128, bytes: usize, end: &str) {
    const MOST: u64 = 256 * 1024;
    let file = dir(data_dir).join("calls.log");
    if std::fs::metadata(&file).is_ok_and(|m| m.len() > MOST) {
        let _ = std::fs::rename(&file, dir(data_dir).join("calls.old.log"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = f.write_all(format!("{} pid={} {tool} {ms}ms {bytes}B {end}\n", utc(at), std::process::id()).as_bytes());
    }
}
/// A moment as "2026-12-29T15:26:22Z".
fn utc(at: std::time::SystemTime) -> String {
    let secs = at.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, s) = ((secs / 86_400) as i64, secs % 86_400);
    // the civil date of a day's number (Howard Hinnant's algorithm)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", s / 3600, s / 60 % 60, s % 60)
}

/// The bridge: reads the protocol's messages from `input`, a line each, and writes the answers to `output`
/// (the process's standard streams). It ends when the input does.
pub fn bridge(data_dir: &Path, input: impl BufRead, mut output: impl Write, start: &dyn Fn() -> bool) -> Result<()> {
    // the tools asked for in the message at hand, for the note
    let asked = std::cell::RefCell::new(Vec::<(String, &'static str)>::new());
    let call = |tool: &str, args: &serde_json::Value| {
        // turned off in the program's settings: said at once, and no program is started
        if !is_on(data_dir) {
            return Ok(format!("{FAILED}{}", off_text()));
        }
        let res = ask_host(data_dir, tool, args, start);
        let end = if res.as_ref().is_ok_and(|t| !t.starts_with(FAILED)) { "ok" } else { "failed" };
        asked.borrow_mut().push((tool.to_string(), end));
        res
    };
    for line in input.lines() {
        let line = line?;
        // a Windows program may begin what it writes with a byte order mark, which is no part of the message
        let line = line.trim_start_matches('\u{feff}');
        if line.trim().is_empty() {
            continue;
        }
        let (at, t0) = (std::time::SystemTime::now(), std::time::Instant::now());
        if let Some(answer) = mcp::handle(line, &call) {
            let written = output.write_all(answer.as_bytes()).and_then(|_| output.write_all(b"\n")).and_then(|_| output.flush());
            for (tool, end) in asked.borrow_mut().drain(..) {
                note_call(data_dir, at, &tool, t0.elapsed().as_millis(), answer.len(), if written.is_ok() { end } else { "not-delivered" });
            }
            written?;
        }
    }
    Ok(())
}

/// The data folder of the installed program, for the bridge (which is started with no window and no framework):
/// `%APPDATA%\<identifier>`, as the program's own.
pub fn data_dir_of(identifier: &str) -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(identifier))
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support").join(identifier))
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share"))).map(|d| d.join(identifier))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_installation_under_way_is_told_by_a_fresh_note() {
        let d = tempfile::tempdir().unwrap();
        assert!(!updating(d.path()));
        std::fs::create_dir_all(dir(d.path())).unwrap();
        let note = std::fs::File::create(dir(d.path()).join("updating")).unwrap();
        assert!(updating(d.path()));
        // one an installer that was stopped left behind
        note.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(600)).unwrap();
        assert!(!updating(d.path()));
    }

    #[test]
    fn a_byte_order_mark_before_the_first_message_is_no_part_of_it() {
        let d = tempfile::tempdir().unwrap();
        let mut out = Vec::new();
        bridge(d.path(), "\u{feff}{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n".as_bytes(), &mut out, &|| panic!("a ping starts nothing")).unwrap();
        let a: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(a["id"], 1);
        assert!(a["result"].is_object());
    }

    #[test]
    fn a_program_that_was_uninstalled_is_told_at_once() {
        let d = tempfile::tempdir().unwrap();
        let t0 = std::time::Instant::now();
        let e = ask_host(d.path(), "eshkolot_guide", &serde_json::json!({}), &|| false).unwrap_err();
        assert!(e.to_string().contains("אינה מותקנת"));
        assert!(t0.elapsed() < std::time::Duration::from_secs(10));
    }

    #[test]
    fn a_tool_that_does_not_end_is_told_and_not_asked_again() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir(d.path())).unwrap();
        // a host that takes the request and never answers
        let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let at = HostAt { port: l.local_addr().unwrap().port(), token: "x".into(), pid: 0 };
        std::fs::write(dir(d.path()).join("host.json"), serde_json::to_vec(&at).unwrap()).unwrap();
        let t0 = std::time::Instant::now();
        let t = ask_host_for(d.path(), "eshkolot_read", &serde_json::json!({}), &|| panic!("the host is there"), std::time::Duration::from_secs(1)).unwrap();
        assert!(t.starts_with(FAILED) && t.contains("לא סיים"), "{t}");
        assert!(t0.elapsed() < std::time::Duration::from_secs(10));
    }

    #[test]
    fn each_call_is_noted_with_its_time_and_size_and_no_word_of_it() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path();
        std::fs::create_dir_all(dir(data)).unwrap();
        std::fs::write(dir(data).join("on"), "1").unwrap();
        host_begin(data).unwrap();
        let ask = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"eshkolot_guide","arguments":{"q":"סוד"}}}"#;
        let mut out = Vec::new();
        bridge(data, format!("{ask}\n").as_bytes(), &mut out, &|| panic!("the host is there")).unwrap();
        let log = std::fs::read_to_string(dir(data).join("calls.log")).unwrap();
        assert!(log.contains(" eshkolot_guide ") && log.contains(&format!(" {}B ok", out.len() - 1)), "{log}");
        assert!(!log.contains("סוד") && log.lines().count() == 1, "{log}");
        let day = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_798_557_982);
        assert_eq!(utc(day), "2026-12-29T15:26:22Z");
        assert_eq!(utc(std::time::UNIX_EPOCH + std::time::Duration::from_secs(951_782_400)), "2000-02-29T00:00:00Z");
    }

    #[test]
    fn a_host_turned_off_answers_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        std::fs::create_dir_all(dir(data)).unwrap();
        std::fs::write(dir(data).join("on"), "1").unwrap();
        host_begin(data).unwrap();
        let ask = || ask_host(data, "eshkolot_guide", &serde_json::json!({}), &|| panic!("the host is there")).unwrap();
        assert!(!ask().starts_with(FAILED));
        set_on(data, false).unwrap();
        let t = ask();
        assert!(t.starts_with(FAILED) && t.contains("כבוי"), "{t}");
        // the note of where it listens goes when the program closes, and only its own
        let file = dir(data).join("host.json");
        host_end(data);
        assert!(!file.exists());
        std::fs::write(&file, r#"{"port":1,"token":"x","pid":0}"#).unwrap();
        host_end(data);
        assert!(file.exists());
    }
}
